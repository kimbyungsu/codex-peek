/*
 * Claude 토큰(최근 28일) 합계를 '큰 대화 기록을 통째로 읽지 않고' 낸다 — 결정 D-2026-12-12-exthost-freeze.
 *
 * 사용자 실보고(2026-12-12): 개발 도중 VS Code 가 자꾸 중단된다. 기록으로 확인한 것 — VS Code 는 모든 확장을 한 줄로 서서 일하는 한 곳(확장 실행 쪽)에서 돌리는데,
 * 이 확장이 대시보드가 보이는 동안 60초마다 최근 28일의 Claude 대화 기록을 fs.readFileSync 로 통째로 읽었다. 대화를 오래 이어 쓰면 그 파일이 수백 MB 가 된다
 * (이 PC: 440MB + 331MB, 창마다). 읽는 동안 다른 확장(Claude Code 포함)이 모두 멈췄고, 통째로 올린 글자가 메모리를 바닥내 확장 실행 쪽이 죽었다(하루 세 번 —
 * 죽을 때마다 진행 중이던 Claude 대화가 끊긴다).
 *
 * 고친 방식:
 *  · 파일을 정해진 크기의 조각으로 읽고(한 번에 메모리에 올리는 것은 조각 하나와 줄 하나), 줄마다 '셀 수 있는 줄인가'를 글자로 바꾸기 전에 가린다.
 *  · 이 일은 확장 실행 쪽의 한 줄 서기가 아니라 따로 도는 일꾼(src/cc-tokens-worker.ts — worker_threads)에서 한다. 확장은 마지막 결과만 들고 있다.
 *  · 값은 종전과 같다 — 줄마다의 판단은 verify-stats.ts 의 누적기(claudeUsageAcc · 종전 sumClaudeUsage 의 본문)가 하고, 고르는 파일과 순서도 종전과 같다.
 *
 * 이 파일은 vscode 에 기대지 않는다(일꾼과 시험이 그대로 불러 쓴다).
 */
import * as fs from "fs";
import * as path from "path";
import { claudeUsageAcc, type ClaudeTokens } from "./verify-stats";

export const CC_TOKEN_CHUNK = 4 * 1024 * 1024; // 한 번에 읽는 조각(4MB)
export const CC_TOKEN_FILES_MAX = 120;         // 최근에 바뀐 대화 기록 몇 개까지 보는가(종전과 같음)
const DAYS_28 = 28 * 24 * 60 * 60 * 1000;

// 작업 폴더의 열쇠 — src/extension.ts normWs 와 같은 식이어야 한다(시험이 두 식을 견준다). 일꾼은 확장의 함수를 부를 수 없어 같은 식을 여기 둔다.
export function normWsKey(p: string): string {
  return path.normalize(p || "").replace(/[\\/]+$/, "").toLowerCase().normalize("NFC");
}

// 이 줄이 셀 수 있는 줄일 수 있는가 — 글자로 바꾸기 전에 바이트로 가린다. 누적기의 사전 필터(글자 'usage' 가 있거나 "type":"user" 꼴이 있다)보다 넓다:
// 그 필터를 통과하는 줄은 모두 여기도 통과한다("type":"user" 꼴에는 "user" 가 들어 있다). 여기서 거른 줄은 누적기도 세지 않는 줄이다.
const N_USAGE = Buffer.from("usage"), N_USER = Buffer.from('"user"');
export function lineMayCount(line: Buffer): boolean {
  return line.length > 0 && (line.indexOf(N_USAGE) >= 0 || line.indexOf(N_USER) >= 0);
}

// 줄 단위로 넘긴다 — read(pos, into) 는 파일의 pos 자리부터 into 에 채우고 읽은 바이트 수를 돌려준다(0 이하 = 끝). 줄바꿈(0x0A)으로 자르고, 조각 경계에 걸친 줄은 이어 붙인다.
// 마지막 줄바꿈 뒤에 남은 것(줄바꿈 없이 끝난 마지막 줄)도 한 줄로 넘긴다 — 통째로 읽어 줄바꿈으로 나누던 종전과 같다.
export function scanLines(read: (pos: number, into: Buffer) => number, onLine: (line: Buffer) => void, chunk = CC_TOKEN_CHUNK): void {
  const buf = Buffer.allocUnsafe(Math.max(1, chunk));
  let pos = 0;
  let carry: Buffer | null = null;
  for (;;) {
    const got = read(pos, buf);
    if (!(got > 0)) break;
    pos += got;
    const view = buf.subarray(0, got);
    let start = 0;
    for (;;) {
      const nl = view.indexOf(10, start);
      if (nl < 0) break;
      let line: Buffer = view.subarray(start, nl);
      if (carry) { line = Buffer.concat([carry, line]); carry = null; }
      start = nl + 1;
      onLine(line);
    }
    if (start < got) {
      const rest = Buffer.from(view.subarray(start)); // 복사 — 다음 읽기가 같은 버퍼를 덮는다
      carry = carry ? Buffer.concat([carry, rest]) : rest;
    }
  }
  if (carry && carry.length) onLine(carry);
}

type FsLike = Pick<typeof fs, "openSync" | "readSync" | "closeSync" | "readdirSync" | "statSync">;

// 볼 대화 기록 고르기 — 종전 그대로(맨 위 폴더를 읽지 못했을 때만 다르다 — 던진다): projects 폴더를 깊이 4까지 훑어 .jsonl(agent- 로 시작하는 것 제외)을 모으고, 최근에 바뀐 순으로 120개 가운데 28일 안에 바뀐 것.
// 돌려주는 순서(최근에 바뀐 것부터)가 파일 간 중복을 가리는 순서다(먼저 본 파일의 것이 센다 — 종전과 같음).
export function pickTokenFiles(projectsDir: string, now: number, fsImpl: FsLike = fs): string[] {
  return pickTokenFilesDetail(projectsDir, now, fsImpl).files;
}
// 고른 파일과 함께 '고르는 단계에서 보지 못한 것의 수(listFailed)'를 돌려준다 — 안쪽 폴더의 목록을 읽지 못한 것 · 대화 기록 파일의 고친 시각을 조회하지 못한 것.
// 그런 것은 종전처럼 건너뛰되 수를 센다: 건너뛴 것이 있는데 읽은 파일이 하나도 없으면 '볼 파일이 없다'가 아니다(구현 검증 2회차: 하나뿐인 대화 기록의 고친 시각 조회가
// 실패하자 빈 목록이 되어, 일꾼이 성공한 0 을 돌려주고 앞의 맞는 값이 지워졌다). 그 판단은 일꾼이 읽기 실패의 수와 합쳐서 한다.
export interface TokenPick { files: string[]; listFailed: number }
export function pickTokenFilesDetail(projectsDir: string, now: number, fsImpl: FsLike = fs): TokenPick {
  const files: { f: string; m: number }[] = [];
  let listFailed = 0;
  const walk = (d: string, depth: number): void => {
    if (depth > 4) return;
    let items: fs.Dirent[];
    try { items = fsImpl.readdirSync(d, { withFileTypes: true }) as fs.Dirent[]; }
    catch (e) {
      // 맨 위 폴더(projects)가 있는데 읽지 못한 것은 '대화 기록이 없다'가 아니다 — 부른 쪽이 실패로 다루게 그대로 던진다(폴더가 아예 없는 것은 기록이 없는 것이다). 안쪽 폴더는 종전처럼 건너뛴다.
      if (depth === 0 && (e as NodeJS.ErrnoException)?.code !== "ENOENT") throw e;
      if (depth > 0) listFailed++; // 안쪽 폴더의 목록을 읽지 못함 — 건너뛰되 센다
      return;
    }
    for (const it of items) {
      const full = path.join(d, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (it.isFile() && it.name.endsWith(".jsonl") && !it.name.startsWith("agent-")) {
        try { files.push({ f: full, m: fsImpl.statSync(full).mtimeMs }); } catch { listFailed++; /* 고친 시각을 조회하지 못함 — 건너뛰되 센다 */ }
      }
    }
  };
  walk(projectsDir, 0);
  const cutoff = now - DAYS_28;
  return { files: files.sort((a, b) => b.m - a.m).slice(0, CC_TOKEN_FILES_MAX).filter((x) => x.m >= cutoff).map((x) => x.f), listFailed };
}

// 고른 파일들의 합계. 파일 하나를 열지 못하거나 읽다가 실패하면 그 파일은 통째로 건너뛴다(종전: 통째 읽기가 실패하면 건너뜀) — 읽다 만 파일의 줄은 더하지 않고,
// 파일 간 중복을 가리는 집합도 더럽히지 않는다(누적기가 finish 때에만 그 집합에 넣는다).
// 합계와 함께 '끝까지 읽은 파일 수(read) · 열지 못했거나 읽다 실패한 파일 수(failed)'를 돌려준다 — 고른 파일을 하나도 읽지 못한 것(read 0 · failed 1 이상)은 정상적인 0 이 아니다
// (구현 검증 1회차: 두 파일이 잠깐 잠겨 하나도 읽지 못했는데 성공한 0 으로 돌려줘, 앞의 맞는 값을 지우고 화면이 기록이 없다고 적었다). 일부만 읽지 못했으면 종전처럼 나머지를 합한다.
export interface TokenSum { total: ClaudeTokens; read: number; failed: number }
export function sumClaudeUsageFiles(files: string[], now: number, ws: string | null, fsImpl: FsLike = fs, chunk = CC_TOKEN_CHUNK): ClaudeTokens {
  return sumClaudeUsageFilesDetail(files, now, ws, fsImpl, chunk).total;
}
export function sumClaudeUsageFilesDetail(files: string[], now: number, ws: string | null, fsImpl: FsLike = fs, chunk = CC_TOKEN_CHUNK): TokenSum {
  const total: ClaudeTokens = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 };
  let read = 0, failed = 0;
  if (!ws) return { total, read, failed };
  const seen = new Set<string>();
  for (const file of files) {
    let fd: number;
    try { fd = fsImpl.openSync(file, "r"); } catch { failed++; continue; }
    let t: ClaudeTokens | null = null;
    try {
      const acc = claudeUsageAcc(now, ws, normWsKey, seen);
      scanLines((pos, into) => fsImpl.readSync(fd, into, 0, into.length, pos), (line) => { if (lineMayCount(line)) acc.push(line.toString("utf8")); }, chunk);
      t = acc.finish();
    } catch { t = null; }
    finally { try { fsImpl.closeSync(fd); } catch { /* 무해 */ } }
    if (!t) { failed++; continue; }
    read++;
    total.input += t.input; total.output += t.output; total.cacheRead += t.cacheRead; total.cacheCreate += t.cacheCreate; total.total += t.total; total.turns += t.turns;
  }
  return { total, read, failed };
}

// ── 확장이 들고 있는 '마지막 결과'의 규칙(순수 — 시험이 그대로 부른다) ──
// at = 그 결과를 받은 때(단조 시계) · val = 보여 줄 값 · failed = 마지막 시도가 실패했는가(val 은 그 앞의 성공 값이거나 0) · partial = 읽지 못한 파일이 있던 결과인가.
export const CC_TOK_TTL_MS = 5 * 60 * 1000;         // 온전히 센 결과와 실패는 5분 뒤에 다시 센다(28일 통계라 분 단위 신선도면 충분하다)
export const CC_TOK_PARTIAL_TTL_MS = 60 * 1000;     // 읽지 못한 파일이 있던 결과는 1분 뒤에 다시 센다(종전의 주기 — 잠깐 잠긴 파일 때문에 줄어든 값이 오래 남지 않게)
export interface TokenMemo { at: number; val: ClaudeTokens; failed: boolean; partial: boolean }
const ZERO_TOKENS: ClaudeTokens = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 };
export function validTokens(v: unknown): ClaudeTokens | null {
  if (!v || typeof v !== "object") return null;
  const src = v as Record<string, unknown>, out: Record<string, number> = {};
  for (const k of ["input", "output", "cacheRead", "cacheCreate", "total", "turns"]) { const n = src[k]; if (typeof n !== "number" || !isFinite(n)) return null; out[k] = n; }
  return out as unknown as ClaudeTokens;
}
// 일꾼이 돌려준 것(msg)으로 다음에 들고 있을 결과를 정한다. msg = { ok: true, result, failed: 읽지 못한 파일 수 } · { ok: false } · null(일꾼이 죽었거나 띄우지 못함).
// 성공이면 그 값으로 바꾸고, 실패면 앞의 값을 그대로 둔 채 실패 표시만 한다(앞의 값이 없으면 0 — 화면은 '세지 못했다'고 적는다). 보지 못한 것이 있는데 합계가 0 인 성공도 실패로 다룬다.
export function nextTokenMemo(prev: TokenMemo | undefined, msg: unknown, at: number): TokenMemo {
  const m = msg && typeof msg === "object" ? (msg as { ok?: unknown; result?: unknown; failed?: unknown }) : null;
  const val = m && m.ok === true ? validTokens(m.result) : null;
  const unseen = !!val && typeof m!.failed === "number" && m!.failed > 0; // 보지 못한 파일이 있던 결과인가
  // 보지 못한 것이 있는데 이 폴더의 합계가 0 이면 '기록이 없다'고 확정할 수 없다 — 보지 못한 그 파일이 이 폴더의 기록일 수 있다. 실패로 다뤄 앞의 값을 그대로 두고(앞의 값이 없으면
  // 화면이 '세지 못했다'고 적는다), 읽지 못한 파일이 있던 결과와 같은 주기(1분)로 다시 센다(구현 검증 3회차: 이 폴더의 기록만 조회하지 못하고 다른 폴더의 기록을 읽자, 성공한 0 으로
  // 받아들여 화면이 기록이 없다고 적었다). 합계가 0 이 아니면 종전처럼 나머지의 합계를 보인다.
  if (val && unseen && val.total === 0) return { at, val: prev ? prev.val : { ...ZERO_TOKENS }, failed: true, partial: true };
  if (val) return { at, val, failed: false, partial: unseen };
  return { at, val: prev ? prev.val : { ...ZERO_TOKENS }, failed: true, partial: false };
}
// 다시 셀 때가 됐는가 — 들고 있는 결과가 없거나, 정해진 시간이 지났거나, 지난 시간이 음수(시계가 이상함)면 그렇다.
export function tokenMemoStale(memo: TokenMemo | undefined, now: number): boolean {
  if (!memo) return true;
  const age = now - memo.at;
  return !(age >= 0) || age >= (memo.partial ? CC_TOK_PARTIAL_TTL_MS : CC_TOK_TTL_MS);
}
