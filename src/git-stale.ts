/*
 * 정찰 지도 낡음의 git 재료를 뒤에서 받아 두기. 결정 D-2026-12-18-dashboard-weight.
 *
 * 대시보드는 계산할 때마다 '정찰 지도가 지금 작업보다 낡았는가'를 세려고 git 을 네 번 부른다(저장소인가 · 지도의 기준 커밋이 있는가 ·
 * 그 뒤 새 커밋 수 · 작업 중인 파일 목록). 종전에는 그 자리에서 불러 끝날 때까지 확장 실행 쪽(Claude Code 를 포함한 모든 확장이 함께 쓰는
 * 자리)을 붙잡았다. 이제 화면은 가장 최근에 받은 재료를 쓰고, 계산할 때마다(사용자가 누른 새로고침 포함) 다음 재료를 뒤에서 청한다
 * (같은 저장소 · 같은 기준 커밋에 한 번에 하나 — 앞의 조회가 아직 돌고 있으면 겹쳐 돌리지 않고, 그 사이 들어온 청은 표시해 두었다가 앞의 조회가
 * 끝나면 한 번 더 조회한다 · 구현 검증 2회차). 재료가 아직 한 번도 없을 때(창을 연 뒤 처음 ·
 * 기준 커밋이 바뀐 직후)만 종전처럼 그 자리에서 부른다. 그래서 바뀐 뒤 첫 계산만 지난 재료를 쓰고 그다음 계산부터 새 재료를 쓴다(길어야 한 차례 늦음 —
 * 구현 검증 1회차: 처음 판의 '10초 안에는 다시 청하지 않음' 조건이 새로고침 직후의 청을 빠뜨려 두 차례 늦을 수 있었다).
 * 재료를 읽는 규칙(신호 0 · 기준 커밋 소실 · 새 커밋 수 · 작업 중인 파일)은 종전 그대로다.
 * 이 파일은 git 을 직접 부르지 않는다 — 부르는 방법과 시계는 확장이 넘긴다(시험이 그대로 부른다).
 */
export type GitStaleRaw = {
  isGit: boolean;                    // 대상이 git 작업 트리인가
  cat: "ok" | "lost" | "none";       // 지도의 기준 커밋: 있음 · 없어짐(이력 재작성) · 확인 안 함(기준 커밋 없음 · 확인 실패)
  count: number | null;              // 기준 커밋 뒤 새 커밋 수(확인 못 하면 null)
  status: string | null;             // git status --porcelain -z 출력(확인 못 하면 null)
};
export type GitRun = { error: unknown; status: number | null; stdout: string }; // spawnSync 의 꼴(error · status · stdout)

const EMPTY = (): GitStaleRaw => ({ isGit: false, cat: "none", count: null, status: null });

// 그 자리에서 읽기 — 종전 computeScoutMapStaleParts 의 git 호출 순서와 판정을 그대로 옮긴 것.
export function readGitStaleSync(run: (args: string[]) => GitRun, head: string | null): GitStaleRaw {
  const out = EMPTY();
  const a = run(["rev-parse", "--is-inside-work-tree"]);
  out.isGit = !a.error && a.status === 0;
  if (!out.isGit) return out;
  if (head) {
    const ex = run(["cat-file", "-e", head + "^{commit}"]);
    if (!ex.error) {
      if (ex.status !== 0) out.cat = "lost";
      else {
        out.cat = "ok";
        const r = run(["rev-list", "--count", head + "..HEAD"]);
        if (!r.error && r.status === 0) out.count = parseInt(String(r.stdout).trim(), 10) || 0;
      }
    }
  }
  const s = run(["status", "--porcelain", "-z"]);
  if (!s.error && s.status === 0) out.status = String(s.stdout || "");
  return out;
}

// 뒤에서 읽기 — 위와 같은 순서 · 같은 판정(부르는 방법만 기다리지 않는 것).
export async function readGitStaleAsync(run: (args: string[]) => Promise<GitRun>, head: string | null): Promise<GitStaleRaw> {
  const out = EMPTY();
  const a = await run(["rev-parse", "--is-inside-work-tree"]);
  out.isGit = !a.error && a.status === 0;
  if (!out.isGit) return out;
  if (head) {
    const ex = await run(["cat-file", "-e", head + "^{commit}"]);
    if (!ex.error) {
      if (ex.status !== 0) out.cat = "lost";
      else {
        out.cat = "ok";
        const r = await run(["rev-list", "--count", head + "..HEAD"]);
        if (!r.error && r.status === 0) out.count = parseInt(String(r.stdout).trim(), 10) || 0;
      }
    }
  }
  const s = await run(["status", "--porcelain", "-z"]);
  if (!s.error && s.status === 0) out.status = String(s.stdout || "");
  return out;
}

export interface GitStaleDeps {
  runSync: (repo: string, args: string[]) => GitRun;            // 그 자리에서 부르기
  runAsync: (repo: string, args: string[]) => Promise<GitRun>;  // 뒤에서 부르기
  now: () => number;                                            // 단조 시계(ms) — PC 시각 조정에 흔들리지 않게
  keyOf?: (repo: string) => string;                             // 저장소 경로를 기억 열쇠로(확장은 대소문자 · 구분자를 맞춘 경로)
  maxEntries?: number;                                          // 기억해 두는 저장소 · 기준 커밋 조합의 수(기본 16)
}

export function createGitStaleProbe(d: GitStaleDeps) {
  const memo = new Map<string, { at: number; raw: GitStaleRaw }>();
  const busy = new Set<string>();
  // 조회가 도는 동안 들어온 청 — 버리지 않고 표시해 두었다가 그 조회가 끝나면 한 번 더 조회한다(겹쳐 돌리지는 않음).
  // 구현 검증 2회차: 돌고 있는 조회가 새 커밋 수를 먼저 읽은 뒤 새 커밋과 새로고침이 오면, 그 청을 버린 탓에 옛 숫자가 두 차례 남았다.
  const again = new Set<string>();
  const maxEntries = typeof d.maxEntries === "number" && d.maxEntries > 0 ? d.maxEntries : 16;
  const keyFor = (repo: string, head: string | null) => (d.keyOf ? d.keyOf(repo) : repo) + "|" + (head || "-");
  const remember = (key: string, raw: GitStaleRaw) => {
    memo.set(key, { at: d.now(), raw });
    if (memo.size > maxEntries) { // 가장 오래 묵은 것 하나를 뺀다(방금 넣은 것은 빼지 않음)
      let oldK: string | null = null, oldAt = Infinity;
      for (const [k, v] of memo) if (k !== key && v.at < oldAt) { oldAt = v.at; oldK = k; }
      if (oldK !== null) memo.delete(oldK);
    }
  };
  const refresh = (repo: string, head: string | null, key: string): void => {
    if (busy.has(key)) { again.add(key); return; }
    busy.add(key);
    const done = () => { busy.delete(key); if (again.delete(key)) refresh(repo, head, key); }; // 도는 동안 청이 왔으면 바로 한 번 더
    let p: Promise<GitStaleRaw>;
    try { p = readGitStaleAsync((args) => d.runAsync(repo, args), head); } catch { busy.delete(key); again.delete(key); return; } // 시작조차 못 하면 다음 계산에 다시
    p.then((raw) => { remember(key, raw); }, () => { /* 이번 재료는 버리고 다음 차례에 다시 청한다 */ })
      .then(done, done);
  };
  function rawFor(repo: string, head: string | null): GitStaleRaw {
    const key = keyFor(repo, head);
    const hit = memo.get(key);
    if (!hit) {
      const raw = readGitStaleSync((args) => d.runSync(repo, args), head);
      remember(key, raw);
      return raw;
    }
    refresh(repo, head, key); // 계산마다 다음 재료를 뒤에서 청한다(앞의 청이 돌고 있으면 겹치지 않음) — 이번 계산은 받아 둔 재료로
    return hit.raw;
  }
  return { rawFor, busyCount: () => busy.size, size: () => memo.size };
}
