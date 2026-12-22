// ── 실시간 검증 '회차별 결과' 자료(설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 4 · 목업 Verify) ──
// 지금 지시(캠페인)의 회차 칸을 만든다: 회차마다 판정·지적 수, 고른 회차의 Codex 답 첫 문단·지적 목록(파일 위치·처리)·판정 아래 안내 줄.
// 재료: 캠페인 회차 기록(campaigns/<폴더>.json — 지금 지시·쓴 회차·그 지시를 시작할 때 고정된 상한) · 검증 장부(stats/verdicts.jsonl) ·
// 지적 계보 장부(verify-findings/<폴더>.jsonl — 지적·처리) · 검증 작업 기록(ask-jobs/<id>.json + 답 원문 .out — 7일 보존).
// liveRounds 는 파일을 읽지 않는다(시험이 같은 함수를 직접 부른다). readLiveRounds 가 파일을 읽어 넘긴다.
import * as fs from "fs";
import * as path from "path";
import { effectiveVerdict, findingsByRound, summarizeRound, RecentVerdict } from "./ui-recent";

export type LiveItem = { tag: string; title: string; file: string; line: number | null; state: string; note: string };
export type LiveRound = {
  no: number;
  status: "done" | "running" | "run-failed" | "no-record" | "empty"; // 판정 있음 · 진행 중 · 실행 실패(판정 아님) · 예약됐는데 기록 없음 · 아직 안 씀
  verdict: RecentVerdict;
  outcome: string;            // 실행 실패면 그 사유 이름(timeout 등)
  findings: number; blockers: number; tagsUncertain: boolean;
  summary: string;            // Codex 답의 첫 문단(답 원문이 남아 있을 때)
  items: LiveItem[];          // 지적 목록 — 답 원문의 지적 블록, 없거나 손상이면 장부 제목
  itemsFrom: "answer" | "ledger" | "none";
  listBroken: boolean;        // 답 원문은 있는데 그 안의 지적 목록을 읽을 수 없음(형식 손상·목록 없음) — 지적 수를 확정할 수 없다
                              // (작성부는 손상된 목록을 장부에 일부만 올리지 않으므로 장부가 비어 있어도 '지적 없음'이 아니다)
  tech: string;               // 답 원문의 판정 아래 안내 줄(원문 그대로)
  answer: boolean;            // 답 원문 파일이 남아 있음
  ts: number | null;          // 판정 시각
};
export type LiveRounds = {
  campaignId: string | null;
  startedAt: number | null;   // 그 지시를 시작한 시각(캠페인 id 끝의 시각)
  cap: number | null;         // 그 지시의 회차 상한(0=상한 없음 · null=모름)
  running: { round: number; startedAt: number | null; state: string; selected: number | null } | null;
  rounds: LiveRound[];
  typicalMs: number | null;   // 이 폴더 최근 검증 소요 시간 중앙값(3건 이상일 때)
  verifier: { model: string; effort: string } | null; // 마지막 검증 기록의 모델·강도
  basis?: LiveBasis;          // 횟수를 세는 기준(D-2026-12-15-live-count-basis) — 확장이 붙인다
};
// 검증 횟수를 세는 기준 = 이 대화에서 사람이 마지막으로 보낸 말과, 그 말로 쓴 회차. 살아 있는 횟수는 언제나 이것 하나다(앞 말의 남은 횟수는 더해지지 않음).
// null = 모름(Codex 가 구현 담당이면 말이 아니라 차례 번호로 세므로 없음)
export type LiveBasis = { campaignId: string; saidAt: number; used: number; cap: number } | null; // cap = 그 말의 상한(0=없음 · 아래 칸은 앞 말의 상한일 수 있다)
export type JobHead = { id: string; state: string; workspace: string; campaignId: string; verifyRound: number | null; verifyBudget: number | null; startedAt: number | null; finishedAt: number | null; deadlineAt: number | null; selected: number | null };
export type Answer = { out: string; block: { ok: boolean; findings: any[] } | null };

const ACTIVE = new Set(["queued", "selecting", "running"]);
const TAGS = new Set(["blocker", "주의", "보완", "백로그", "범위확장"]);

export function campaignStartOf(id: string | null): number | null {
  const m = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)$/.exec(String(id || ""));
  const t = m ? Date.parse(m[1]) : NaN;
  return Number.isFinite(t) ? t : null;
}

// 답 원문 파일 = Codex 답 + 하네스가 붙인 안내('---' 다음 '[Claude 처리 안내' 로 시작 · contract-lib formatForClaude).
// 지적 블록은 Codex 답 쪽에서만 읽는다 — 안내 쪽 문안에 표식 비슷한 줄이 있으면 블록 전체가 손상으로 읽힌다.
export function splitAnswer(out: string): { body: string; tech: string } {
  const text = String(out || "").replace(/\r\n?/g, "\n");
  let at = -1;
  const re = /\n---\n\[Claude (처리 안내|handling note)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) at = m.index;
  if (at < 0) return { body: text, tech: "" };
  return { body: text.slice(0, at), tech: text.slice(at + 5).trim() };
}

// 답 원문 → 요약(머리 '# 연결 세션' 줄 다음부터 80자가 찰 때까지 · 제목 한 줄이면 다음 문단까지 · 강조 표시 제거 · 300자) · 판정 아래 안내(원문)
export function answerParts(out: string): { summary: string; tech: string } {
  const { body, tech } = splitAnswer(out);
  const got: string[] = [];
  let len = 0;
  for (const ln of body.split("\n")) {
    const s = ln.trim();
    if (!got.length && /^#\s/.test(s)) continue;
    if (/^\[(지적 목록|Findings)/.test(s)) break;
    if (!s) { if (len >= 80) break; continue; }
    got.push(s); len += s.length;
    if (got.length >= 6) break;
  }
  let summary = got.join(" ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
  if (summary.length > 300) summary = summary.slice(0, 299).trimEnd() + "…";
  return { summary, tech };
}

export type LiveInput = {
  verdictsRaw: string; findings: any[]; ws: string | null; normWs: (p: string) => string; now: number;
  camp: { campaignId: string; count: number; budget: number } | null; // 캠페인 회차 기록(지금 지시)
  jobs: JobHead[];                                                    // 이 폴더 검증 작업 머리
  answerOf: (jobId: string) => Answer | null;                         // 답 원문(고른 지시의 작업만 부른다)
  normTitle: (t: string) => string;                                   // 지적 제목 정규화(장부 titleNorm 과 같은 규칙)
  fallbackCap: number | null;                                         // 지금 설정의 상한(기록이 없을 때만)
  pick?: { campaignId: string; count: number; budget: number } | null; // 사용자가 고른 지난 지시(개요 '지난 지시' 줄 · D-2026-12-22-instruction-end) — 있으면 그 지시의 회차 칸을 만든다
};

export function liveRounds(inp: LiveInput): LiveRounds {
  const empty: LiveRounds = { campaignId: null, startedAt: null, cap: inp.fallbackCap, running: null, rounds: [], typicalMs: null, verifier: null };
  if (!inp.ws) return empty;
  const me = inp.normWs(inp.ws);
  const rows: any[] = [];
  for (const ln of String(inp.verdictsRaw || "").split(/\r?\n/)) {
    if (!ln.trim()) continue;
    let o: any; try { o = JSON.parse(ln); } catch { continue; }
    if (!o || !o.workspace || inp.normWs(String(o.workspace)) !== me) continue;
    const ts = Date.parse(o.ts);
    if (!Number.isFinite(ts) || ts > inp.now) continue;
    rows.push(Object.assign({}, o, { _ts: ts }));
  }
  rows.sort((a, b) => a._ts - b._ts);
  const accepted = rows.filter((o) => (typeof o.outcome === "string" && o.outcome ? o.outcome : "accepted") === "accepted");
  const durs = accepted.slice(-20).map((o) => Number(o.durationMs)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const half = Math.floor(durs.length / 2);
  const typicalMs = durs.length < 3 ? null : durs.length % 2 ? durs[half] : Math.round((durs[half - 1] + durs[half]) / 2); // 중앙값(짝수면 가운데 두 값의 평균)
  const lastM = accepted.slice().reverse().find((o) => typeof o.model === "string" && o.model);
  const verifier = lastM ? { model: String(lastM.model), effort: typeof lastM.effort === "string" ? lastM.effort : "" } : null;

  const jobs = (inp.jobs || []).filter((j) => j && inp.normWs(String(j.workspace || "")) === me);
  const active = jobs.filter((j) => ACTIVE.has(j.state) && j.campaignId && !(j.deadlineAt !== null && j.deadlineAt < inp.now - 60000))
    .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0] || null;
  // 지금 지시 = 진행 중 검증 작업의 지시 → 캠페인 회차 기록의 지시 → 마지막 검증 기록의 지시
  const lastRow = rows.slice().reverse().find((o) => typeof o.campaignId === "string" && o.campaignId);
  const campaignId = inp.pick ? inp.pick.campaignId : active ? active.campaignId : inp.camp ? inp.camp.campaignId : lastRow ? String(lastRow.campaignId) : null;
  if (!campaignId) return Object.assign(empty, { typicalMs, verifier });

  const mine = rows.filter((o) => o.campaignId === campaignId);
  const camp = inp.pick || inp.camp;
  const campOk = !!(camp && camp.campaignId === campaignId);
  const budgetOf = (v: any) => (Number.isInteger(v) && v >= 0 ? v : null);
  const lastMine = mine[mine.length - 1];
  const cap = campOk && budgetOf(camp!.budget) !== null ? budgetOf(camp!.budget) : active && budgetOf(active.verifyBudget) !== null ? budgetOf(active.verifyBudget) : lastMine && budgetOf(lastMine.budget) !== null ? budgetOf(lastMine.budget) : inp.fallbackCap;
  const running = active && active.campaignId === campaignId && Number.isInteger(active.verifyRound) && active.verifyRound! > 0
    ? { round: active.verifyRound!, startedAt: active.startedAt, state: active.state, selected: active.selected } : null;

  const byRound = new Map<number, any>(); // 회차마다 마지막 기록
  for (const o of mine) if (Number.isInteger(o.verifyRound) && o.verifyRound > 0) byRound.set(o.verifyRound, o);
  const counted = campOk && Number.isInteger(camp!.count) ? camp!.count : 0;
  let maxNo = Math.max(counted, running ? running.round : 0, ...[...byRound.keys()], 0);
  if (cap !== null && cap > 0) maxNo = Math.max(maxNo, cap);

  const roundOf = findingsByRound(inp.findings);
  const disp = new Map<string, any>(); // 지적 id@회차 → 그 회차 답을 받고 정한 처리(finding-judge · asOfRound 결속)
  const seenN = new Map<string, number>(); // 지적·저장소 표식 → 그 차례까지의 처분 행 수
  for (const r of Array.isArray(inp.findings) ? inp.findings : []) {
    if (!(r && r.type === "disposition" && r.campaignId === campaignId && r.findingId)) continue;
    // 분류 고침 행은 '지적별' 장부 차례로 판정(회차 칸별이 아님) — 고침이 읽은 뒤 같은 지적·같은 표식에 다른 처분이 끼면 무시.
    // 브릿지 contract-lib relabelApplies·dispositionSeqKey 와 같은 규칙(docs/FINDING-NATURE-2026-11-19.md 5판 · 관문과 같은 처분을 최신으로 봄)
    const sk = String(r.findingId) + "|" + String(r.repoKey || ""), n = seenN.get(sk) || 0; seenN.set(sk, n + 1);
    if (r.relabel === true && !(Number.isInteger(r.relabelOfSeq) && r.relabelOfSeq === n)) continue;
    disp.set(String(r.findingId) + "@" + Number(r.asOfRound), r);
  }
  const doneJobs = new Map<number, JobHead>(); // 회차 → 끝난 검증 작업(같은 회차가 여럿이면 나중에 끝난 것)
  for (const j of jobs) {
    if (j.campaignId !== campaignId || j.state !== "succeeded" || !Number.isInteger(j.verifyRound)) continue;
    const prev = doneJobs.get(j.verifyRound!);
    if (!prev || (j.finishedAt || 0) >= (prev.finishedAt || 0)) doneJobs.set(j.verifyRound!, j);
  }

  const rounds: LiveRound[] = [];
  for (let no = 1; no <= maxNo; no++) {
    const base: LiveRound = { no, status: "empty", verdict: null, outcome: "", findings: 0, blockers: 0, tagsUncertain: false, summary: "", items: [], itemsFrom: "none", listBroken: false, tech: "", answer: false, ts: null };
    const row = byRound.get(no);
    if (running && running.round === no) { rounds.push(Object.assign(base, { status: "running" as const })); continue; }
    if (!row) { rounds.push(Object.assign(base, { status: (no <= counted ? "no-record" : "empty") as LiveRound["status"] })); continue; }
    const outcome = typeof row.outcome === "string" && row.outcome ? row.outcome : "accepted";
    if (outcome !== "accepted") { rounds.push(Object.assign(base, { status: "run-failed" as const, outcome, ts: row._ts })); continue; }
    const list = roundOf(campaignId, no);
    const sum = summarizeRound(list);
    const r: LiveRound = Object.assign(base, { status: "done" as const, verdict: effectiveVerdict(row), findings: sum.findings, blockers: sum.blockers, tagsUncertain: sum.tagsUncertain, ts: row._ts });
    const job = doneJobs.get(no);
    const ans = job ? inp.answerOf(job.id) : null;
    // 처리 = 그 지적 id 의 이 회차 처리. 블록의 id 가 이 회차 장부에 있으면 그 id(다시 나온 지적), 아니면 같은 제목의 장부 지적
    // (새 지적은 하네스가 번호를 매긴다 — Codex 가 스스로 적은 id 는 장부에 없다)
    const idByTitle = new Map<string, string>();
    const ids = new Set<string>();
    for (const f of list) { idByTitle.set(inp.normTitle(f.title), f.findingId); ids.add(f.findingId); }
    const stateOf = (id: string | null) => { const d = id ? disp.get(id + "@" + no) : null; return { state: d ? String(d.choice || "") : "", note: d && typeof d.note === "string" ? d.note : "" }; };
    if (ans) {
      const p = answerParts(ans.out);
      r.answer = true; r.summary = p.summary; r.tech = p.tech;
      if (ans.block && ans.block.ok) {
        r.itemsFrom = "answer";
        r.items = ans.block.findings.map((f: any) => {
          const id = typeof f.id === "string" && ids.has(f.id) ? f.id : idByTitle.get(inp.normTitle(String(f.title || ""))) || null;
          const st = stateOf(id);
          return { tag: TAGS.has(f.tag) ? f.tag : String(f.tag || ""), title: String(f.title || ""), file: typeof f.file === "string" ? f.file : "", line: Number.isInteger(f.line) ? f.line : null, state: st.state, note: st.note };
        });
      } else r.listBroken = true; // 손상·목록 없음·판독기 없음 — 장부가 비어 있어도 '지적 없음'으로 말하지 않는다
    }
    if (r.itemsFrom === "none" && list.length) {
      r.itemsFrom = "ledger";
      r.items = list.map((f) => { const st = stateOf(f.findingId); return { tag: f.tag || "", title: f.title, file: "", line: null, state: st.state, note: st.note }; });
    }
    rounds.push(r);
  }
  return { campaignId, startedAt: campaignStartOf(campaignId), cap, running, rounds, typicalMs, verifier };
}

// ── 파일 읽기(확장 쪽) ──
// 검증 작업 머리는 파일 이름+수정 시각+크기로 기억한다 — 끝난 작업 파일은 다시 열지 않는다(폴더에 수백 개가 7일 쌓인다).
const headCache = new Map<string, { key: string; head: JobHead | null }>();
const ansCache = new Map<string, { key: string; ans: Answer | null }>();
function statKey(f: string): string | null { try { const s = fs.statSync(f); return s.mtimeMs + "|" + s.size; } catch { return null; } }
function num(v: any): number | null { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; }

export function readJobHeads(dir: string): JobHead[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const seen = new Set<string>();
  const out: JobHead[] = [];
  for (const n of names) {
    const m = /^(ask-[0-9a-z-]+)\.json$/i.exec(n); if (!m) continue;
    const f = path.join(dir, n);
    seen.add(f);
    const key = statKey(f); if (key === null) continue;
    const hit = headCache.get(f);
    if (hit && hit.key === key) { if (hit.head) out.push(hit.head); continue; }
    let head: JobHead | null = null;
    try {
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      if (j && j.id === m[1]) {
        const sel = j.selection && Array.isArray(j.selection.selectedIds) ? j.selection.selectedIds.length : null;
        head = { id: m[1], state: String(j.state || ""), workspace: String(j.workspace || ""), campaignId: typeof j.campaignId === "string" ? j.campaignId : "",
          verifyRound: Number.isInteger(j.verifyRound) ? j.verifyRound : null, verifyBudget: Number.isInteger(j.verifyBudget) ? j.verifyBudget : null,
          startedAt: num(j.startedAt), finishedAt: num(j.finishedAt), deadlineAt: num(j.deadlineAt), selected: sel };
      }
    } catch { head = null; } // 쓰는 중이거나 깨진 파일 — 다음 갱신 때 다시 본다(키를 남기지 않음)
    if (head) { headCache.set(f, { key, head }); out.push(head); }
  }
  for (const k of [...headCache.keys()]) if (k.startsWith(dir) && !seen.has(k)) headCache.delete(k);
  return out;
}

export function readAnswer(dir: string, jobId: string, parse: ((t: string) => any) | null): Answer | null {
  const f = path.join(dir, jobId + ".out");
  const key = statKey(f);
  if (key === null) return null;
  const hit = ansCache.get(f);
  if (hit && hit.key === key) return hit.ans;
  let ans: Answer | null = null;
  try {
    const out = fs.readFileSync(f, "utf8");
    let block: Answer["block"] = null;
    // 목록이 아예 없는 답(present=false)도 '읽을 수 없음'으로 둔다 — 지적 수를 모르기는 손상과 같다
    try { const b = parse ? parse(splitAnswer(out).body) : null; block = b ? { ok: !!(b.present && b.ok), findings: b.present && Array.isArray(b.findings) ? b.findings : [] } : null; } catch { block = null; }
    ans = { out, block };
  } catch { ans = null; }
  ansCache.set(f, { key, ans });
  if (ansCache.size > 60) ansCache.delete(ansCache.keys().next().value as string);
  return ans;
}
