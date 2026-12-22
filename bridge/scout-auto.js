/*
 * 정찰 자동 실행(묶음 B — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §5 · 사용자 결정 L-2·L-3·L-4).
 *
 * 무엇을 하나: 코드·설정 파일이 바뀐 턴에서 정찰 결과(영향지도)가 최신이 아니면, 하네스가 지금 고른 정찰 담당으로
 * 정찰을 직접 시작하고(백그라운드 작업), 구현 담당이 그 결과를 받기 전에는 검증 시작(ask-start)·턴 종료(Stop)를 잠시 막는다.
 *  - 정찰 담당이 받는 자료는 지금과 같은 꾸러미뿐이다(D2 — 구현 담당의 글은 넣지 않는다). 실행은 scout-providers.js runScout 그대로.
 *  - 결과 내용으로는 아무것도 막지 않는다(D3) — 막는 것은 '결과를 받았는가'뿐이고, 같은 턴에서 막는 횟수에 상한이 있다(ab-6).
 *  - 정찰 단계는 넷 중 하나로 끝난다: ① 결과 전달(delivered) ② 사유를 남긴 건너뛰기(skip) ③ 준비 안 됨·실행 실패(not-ready·failed)
 *    ④ 막힘 상한(cap). ②~④는 결과 없이 단계를 끝내고, ③④는 '결과 없음'으로 센다(2번 연속이면 대시보드 노란 경고 — L-4).
 *  - 검증 의무는 그대로다 — 정찰 단계가 끝나도 기존 검증 관문(verify-guard·codex-hook)이 그대로 판정한다.
 *  - 마지막 단계(D-2026-12-21-scout-last-stage): 결과 없음이 2번 연달아면 하네스가 스스로 다시 띄우기를 멈추고 사람의 '다시 시도'(대시보드 정찰 탭)로 넘긴다. 멈춘 뒤에는 무언가 바뀌었을 때
 *    (정찰 담당·정찰 설정 · 담당이 준비됨 · 하네스 새로 설치)만 한 번씩 스스로 다시 띄운다. 멈춘 동안의 차례는 정찰 없이 간다(기계 후보 목록만 판정 없이 대신 전달).
 *
 * 파일(모두 브릿지 홈 scout-auto/ 아래):
 *  - turn-<담당>-<세션>.json : 이번 턴의 시작 지문(정찰 대상 저장소의 HEAD + 작업트리 변경 파일 지문)·정찰 단계 상태·막은 횟수.
 *  - stats-<대상 키>.json     : 대상 저장소별 '결과 없음' 연속 횟수·마지막 전달·최근 기록 20개 · 못 받은 정찰(open)과 멈춘 때(stopAt) · 아직 건네지 않은 정찰(pending)(대시보드가 읽음).
 *  - jobs/<id>.json           : 정찰 작업 1건(대기·실행 중·성공·실패 · 결과의 '영향 높음' 항목).
 *
 * 비-git 대상은 변경을 판정하지 못하므로 자동 정찰을 하지 않는다(기존 안내만 — 정직 한계).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cp = require("child_process");
const CL = require(path.join(__dirname, "contract-lib.js"));

const DIR = path.join(CL.BRIDGE_DIR, "scout-auto");
const JOBS_DIR = path.join(DIR, "jobs");
const LIST_SEEDS_MAX = 2000;     // [§13-7] 작업 기록에 남기는 씨앗 경로 상한 — 넘으면 잘림 표시(listSeedsCut)를 남기고 '(목록 밖)' 꼬리표를 쓰지 않음
const HOLD_CAP = 3;              // 같은 턴에서 검증 시작·턴 종료를 막는 최대 횟수 — 넘으면 '결과 못 받음'으로 단계를 끝내고 통과(무한 잠금 방지)
const RECENT_KEEP = 20;          // 대상별 최근 기록 개수
const JOB_RUN_MAX_MS = 15 * 60 * 1000; // 정찰 실행 상한(실행 함수 자체 상한 8분 + 꾸러미 수집 여유) — 넘으면 실패로 본다
const JOB_QUEUE_MAX_MS = 2 * 60 * 1000; // 시작 기록만 있고 실행기가 자기 번호를 못 남긴 채 이만큼 지나면 실패로 본다
const WAIT_SLICE_MS = 45000;     // 결과 기다리기 한 번의 최대 시간(검증 대기와 같은 간격)
const HASH_FILE_MAX = 512 * 1024;      // 내용 지문을 뜨는 파일 크기 상한(넘으면 크기·수정 시각)
const HASH_TOTAL_MAX = 32 * 1024 * 1024; // 한 번의 지문에서 읽는 총량 상한
const DIRTY_MAX = 3000;          // 작업트리 변경 파일 상한(넘으면 앞부분만 — 넘쳤다는 표시를 남김)
const MISS_KINDS = ["failed", "not-ready", "cap"];
const MISS_STOP = 2;             // 결과 없음이 이만큼 연달아면 스스로 다시 띄우기를 멈춘다 — 노란 경고가 뜨는 때와 같은 때(사용자 결정 2026-12-20)
const MISS_SHOW = 3;             // 멈춤 경고의 '최근' 줄에 남기는 결과 없음 수
const CARRY_TURNS = 2;           // 같은 정찰의 결과를 받으라고 하는 차례 수 — 넘으면 그만(결과는 게시판에 남는다)
const CODE_KINDS = ["code", "test", "config"]; // 지도 모듈의 기존 분류(project-map.js CODE_EVIDENCE_KINDS)와 같은 범위

const safe = (s) => String(s || "").replace(/[^0-9a-zA-Z._-]/g, "_").slice(0, 80);
const nowIso = () => new Date().toISOString();
const en = () => CL.loadLang() === "en";
const T = (ko, enT) => (en() ? enT : ko);
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } }
function turnFileFor(provider, sessionId) { return path.join(DIR, "turn-" + safe(provider) + "-" + safe(sessionId) + ".json"); }
function statsFileFor(target) { return path.join(DIR, "stats-" + CL.wsKeyFor(target) + ".json"); }
function jobFileFor(id) { return /^scout-[a-z0-9]+-[0-9a-f]{8}$/.test(String(id || "")) ? path.join(JOBS_DIR, id + ".json") : ""; }
function withLock(f, fn) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch { /* 아래 잠금이 실패 판정 */ } return CL.withFileLockStrict(f + ".lock", fn); }
// 오래된 기록 정리(PRIVACY 표 'scout-auto/' — 작업 기록 7일 · 턴 기록 30일). 새 턴·새 작업을 만들 때 한 프로세스에 한 번만 · 실패=무해.
const JOB_KEEP_MS = 7 * 24 * 3600 * 1000, TURN_KEEP_MS = 30 * 24 * 3600 * 1000;
let pruned = false;
function pruneOld() {
  if (pruned) return; pruned = true;
  const sweep = (dir, re, keep) => { let names = []; try { names = fs.readdirSync(dir); } catch { return; } const now = Date.now(); for (const n of names) { if (!re.test(n)) continue; try { const p = path.join(dir, n); if (now - fs.statSync(p).mtimeMs > keep) fs.unlinkSync(p); } catch { /* 무해 */ } } };
  sweep(JOBS_DIR, /^scout-[a-z0-9]+-[0-9a-f]{8}\.json$/, JOB_KEEP_MS);
  sweep(DIR, /^turn-.+\.json(\.lock)?$/, TURN_KEEP_MS);
}

// ── 지문: 정찰 대상 저장소의 HEAD + 작업트리 변경 파일(추적 안 하는 새 파일 포함) 각각의 지문 ──
function git(target, args) {
  const sd = "safe.directory=" + String(target).replace(/\\/g, "/");
  return cp.spawnSync("git", ["-c", sd, "-c", "core.quotepath=false", "-C", target, "--no-optional-locks", ...args], { encoding: "utf8", timeout: 10000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}
function fileSig(abs, budget) {
  let st; try { st = fs.statSync(abs); } catch { return "del"; }
  if (!st.isFile()) return "dir";
  if (st.size <= HASH_FILE_MAX && budget.left >= st.size) {
    try { budget.left -= st.size; return "h:" + crypto.createHash("sha1").update(fs.readFileSync(abs)).digest("hex"); } catch { /* 아래 */ }
  }
  return "s:" + st.size + ":" + Math.floor(st.mtimeMs);
}
function repoFingerprint(target) {
  const s = git(target, ["status", "--porcelain", "-z", "-uall"]);
  if (!s || s.error || s.status !== 0 || typeof s.stdout !== "string") return null; // 비-git·실패=판정 불가
  const h = git(target, ["rev-parse", "--verify", "-q", "HEAD"]);
  const head = h && h.status === 0 ? String(h.stdout).trim() : "";
  const toks = s.stdout.split("\0");
  const dirty = {};
  let n = 0, capped = false;
  const budget = { left: HASH_TOTAL_MAX };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (!t || t.length < 4) continue;
    const xy = t.slice(0, 2), rel = t.slice(3).replace(/\\/g, "/");
    if (/[RC]/.test(xy)) i++; // 이름 바꿈·복사는 다음 토큰이 원래 이름
    if (n >= DIRTY_MAX) { capped = true; break; }
    dirty[rel] = fileSig(path.join(target, rel), budget);
    n++;
  }
  return { head, dirty, capped };
}
// 시작 지문 이후 바뀐 파일(상대 경로). null=판정 불가.
function changedSince(start, target) {
  if (!start || typeof start !== "object" || !start.dirty) return null;
  const now = repoFingerprint(target);
  if (!now) return null;
  const changed = new Set();
  const budget = { left: HASH_TOTAL_MAX };
  const headMoved = !!(now.head && start.head !== now.head); // 첫 커밋(턴 시작 때 HEAD 없음)도 '커밋이 생김'
  // 턴 전부터 바뀌어 있던 파일(새 파일·수정·삭제)을 이번 턴에 그 상태 그대로 커밋만 한 경우는 '이번 턴의 변경'이 아니다 —
  // 시작 지문과 지금 파일 상태가 같으면 제외(내용 지문 h: · 큰 파일 크기·시각 s: · 삭제 del 모두 같은 규칙)
  const committedAsIs = (rel) => headMoved && Object.prototype.hasOwnProperty.call(start.dirty, rel) && !Object.prototype.hasOwnProperty.call(now.dirty, rel)
    && start.dirty[rel] !== "dir" && fileSig(path.join(target, rel), budget) === start.dirty[rel];
  for (const rel of new Set([...Object.keys(start.dirty), ...Object.keys(now.dirty)])) {
    if (start.dirty[rel] === now.dirty[rel]) continue;
    if (committedAsIs(rel)) continue;
    changed.add(rel);
  }
  if (headMoved) {
    const d = start.head ? git(target, ["diff", "--name-only", "-z", start.head, now.head]) : git(target, ["ls-tree", "-r", "--name-only", "-z", now.head]); // 첫 커밋=그 커밋에 든 파일 전부가 비교 대상
    if (d && d.status === 0) { for (const rel of String(d.stdout).split("\0").filter(Boolean).map((x) => x.replace(/\\/g, "/"))) { if (!committedAsIs(rel)) changed.add(rel); } }
    else changed.add(":head-unreadable"); // 기준 커밋을 못 읽음(이력 재작성 등) — 변경 있음으로 본다(보수)
  }
  return [...changed];
}
let kindOf = null;
function codeChanges(rels) {
  if (!kindOf) { try { kindOf = require(path.join(__dirname, "map-enrich.js")).evidenceKindOf; } catch { kindOf = () => "code"; } } // 분류기를 못 읽으면 보수(코드로 봄)
  return rels.filter((rel) => rel === ":head-unreadable" || (!/^project-map\//.test(rel) && CODE_KINDS.includes(kindOf(rel)))); // project-map/=하네스가 만드는 지도 파일(코드 변경 아님)
}

// ── 턴 기록 ──
function targetFor(ws, c) { try { return CL.resolveScoutRepo(ws, c).repo; } catch { return ws; } }
// 턴 시작(질문 훅): 같은 턴(같은 앵커 — 알림으로 이어진 턴)이면 그대로 두고, 새 턴이면 지문을 새로 뜬다. 3트랙이 아니면 아무것도 안 한다.
function markTurnStart(ws, ctx, c) {
  if (!ctx || !ctx.provider || !ctx.sessionId || !ctx.turnAnchor) return false;
  let cc = c; if (!cc) { try { cc = CL.loadContract(ws); } catch { return false; } }
  if (!cc || cc.scoutMode !== "on") return false;
  const f = turnFileFor(ctx.provider, ctx.sessionId);
  const prev = readJson(f);
  if (prev && prev.turnAnchor === String(ctx.turnAnchor)) return true;
  pruneOld();
  const target = targetFor(ws, cc);
  const fp = repoFingerprint(target);
  const rec = { schema: "scout-turn-v1", provider: ctx.provider, sessionId: ctx.sessionId, ws, turnAnchor: String(ctx.turnAnchor), startAt: nowIso(), target, fp, stage: null, holds: 0, jobId: null };
  const r = withLock(f, () => CL.atomicWrite(f, JSON.stringify(rec)));
  return !!(r && r.ok && r.result);
}
function readTurn(ctx) {
  if (!ctx || !ctx.provider || !ctx.sessionId) return null;
  const t = readJson(turnFileFor(ctx.provider, ctx.sessionId));
  if (!t || t.schema !== "scout-turn-v1") return null;
  if (ctx.turnAnchor && t.turnAnchor !== String(ctx.turnAnchor)) return null; // 다른 턴의 기록
  return t;
}
function updateTurn(ctx, fn) {
  if (!ctx || !ctx.provider || !ctx.sessionId) return { ok: false, turn: null }; // 턴에 속하지 않은 정찰(사용자가 누른 다시 시도)
  const f = turnFileFor(ctx.provider, ctx.sessionId);
  const r = withLock(f, () => {
    const t = readJson(f);
    if (!t || t.schema !== "scout-turn-v1" || (ctx.turnAnchor && t.turnAnchor !== String(ctx.turnAnchor))) return { ok: false, turn: t };
    const out = fn(t);
    if (out === null) return { ok: false, turn: t };
    if (!CL.atomicWrite(f, JSON.stringify(out))) return { ok: false, turn: t };
    return { ok: true, turn: out };
  });
  return r && r.ok ? r.result : { ok: false, turn: null };
}

// ── 대상별 기록(결과 없음 연속 횟수 · 마지막 전달 · 최근 20개) ──
function readStats(target) {
  const s = readJson(statsFileFor(target));
  return s && s.schema === "scout-auto-stats-v1" ? s : { schema: "scout-auto-stats-v1", consecutiveMiss: 0, lastDelivered: null, recent: [] };
}
const missCount = (s) => Math.max(0, Number(s && s.consecutiveMiss) || 0);
// marks = 그 정찰을 띄운(또는 띄우려던) 때의 담당 · 정찰 설정 · 하네스 판(marksOf) — 없으면 지금 것으로
function recordOutcome(target, rec, marks) {
  const f = statsFileFor(target);
  const r = withLock(f, () => {
    const s = readStats(target);
    const recent = Array.isArray(s.recent) ? s.recent : [];
    // 이미 '받음'으로 센 작업의 상한·실패 집계는 결과 없음에 넣지 않는다 — 상한 마감과 결과 받기가 엇갈려 어느 쪽이 먼저 기록돼도 같은 결과로 수렴(3회차 f-c23f1aec ②)
    const gotIt = !!(rec.jobId && Array.isArray(s.deliveredJobs) && s.deliveredJobs.includes(rec.jobId));
    // 한 정찰은 한 번만 센다 — 실행기와 관문이 둘 다 적거나, 못 받은 결과를 다음 차례가 넘겨받아 또 못 받아도 첫 줄에 대신 전달한 수만 보탠다
    const seen = rec.jobId ? recent.findIndex((x) => x && x.jobId === rec.jobId && x.kind !== "delivered") : -1;
    s.recent = seen >= 0 ? recent.map((x, i) => (i === seen && rec.fallback ? { ...x, fallback: rec.fallback } : x)) : [rec, ...recent].slice(0, RECENT_KEEP);
    // refused = 담당이 다른 기능도 거절하는 중이라 실패함(사용 한도 등) — 정찰 탓이 아니므로 세지 않는다
    if (MISS_KINDS.includes(rec.kind) && rec.refused !== true && !gotIt && seen < 0) {
      s.consecutiveMiss = missCount(s) + 1;
      s.misses = [{ ts: rec.ts, kind: rec.kind, reason: rec.reason || null, arm: rec.arm || null }, ...(Array.isArray(s.misses) ? s.misses : [])].slice(0, MISS_SHOW);
      if (s.consecutiveMiss >= MISS_STOP && !s.stopAt) s.stopAt = rec.ts;
    }
    if (rec.by === "button" && rec.kind === "failed") s.retryFailAt = rec.ts; // 사용자가 누른 다시 시도도 결과 없이 끝남(결과가 나올 때까지 경고에 남는다)
    if (rec.kind !== "skip" && !gotIt && seen < 0) s.open = openAfter(s.open, rec, marks);
    if (s.pending && rec.jobId && s.pending.jobId === rec.jobId) { // 결과가 아직 나올 수 있는 것은 '받지 않고 차례가 끝남'뿐 — 다음 차례에 한 번 더 건네 본다
      const n = (Number(s.pending.turns) || 0) + 1;
      s.pending = rec.kind === "cap" && n < CARRY_TURNS ? { ...s.pending, turns: n } : null;
    }
    s.target = target;
    return CL.atomicWrite(f, JSON.stringify(s));
  });
  return !!(r && r.ok && r.result);
}
// 결과를 냈다(건넸거나 · 사용자가 누른 다시 시도가 결과를 냄) — 멈춤과 못 받은 정찰을 모두 지우고 처음 단계로
function clearMisses(s) { s.consecutiveMiss = 0; for (const k of ["open", "stopAt", "misses", "retryFailAt", "touchedAt"]) delete s[k]; }
// '결과를 받음'은 정찰 작업 단위로 한 번만 센다 — 대상별 기록 안의 받은 작업 목록이 멱등 표식이다.
// 턴 상태와 무관(다음 턴에 받아도 · 중간에 끊겼다가 다시 받아도 같은 자리에서 한 번 — 구현 검증 2회차 f-c23f1aec).
// 목록은 개수로 자르지 않고 '작업 기록이 아직 있는 것'만 남긴다 — 작업 기록(7일)이 있는 동안은 다시 받을 수 있으므로 표식도 그만큼 살아 있어야 한다(3회차 f-c23f1aec ①).
function liveDelivered(list) { return (Array.isArray(list) ? list : []).filter((id) => { const jf = jobFileFor(id); return !!jf && fs.existsSync(jf); }); }
function recordDelivered(target, rec) {
  const f = statsFileFor(target);
  const r = withLock(f, () => {
    const s = readStats(target);
    const done = liveDelivered(s.deliveredJobs);
    if (rec.jobId && done.includes(rec.jobId)) return "dup";
    s.deliveredJobs = [...done, rec.jobId].filter(Boolean);
    s.recent = [rec, ...(Array.isArray(s.recent) ? s.recent : [])].slice(0, RECENT_KEEP);
    clearMisses(s);
    if (s.pending && s.pending.jobId === rec.jobId) s.pending = null;
    s.lastDelivered = { ts: rec.ts, arm: rec.arm || null, highCount: Number(rec.highCount) || 0 };
    s.target = target;
    return CL.atomicWrite(f, JSON.stringify(s)) ? "ok" : "fail";
  });
  return r && r.ok ? r.result : "fail";
}
function wasDelivered(target, jobId) { const s = readStats(target); return !!(jobId && Array.isArray(s.deliveredJobs) && s.deliveredJobs.includes(jobId)); }
// 정찰 단계 마감(한 번만) — 처음 닫은 호출만 대상별 기록을 남긴다(opt.noRecord=기록은 호출자가 따로 — 결과 받음 · 멈춘 동안의 차례 / opt.marks=그 정찰을 띄운 때의 값).
function closeStage(ctx, by, extra, opt) {
  const at = nowIso();
  let first = false;
  const u = updateTurn(ctx, (t) => { if (t.stage) return null; first = true; return { ...t, stage: { by, at, ...(t.carry ? { carry: true } : {}), ...(extra || {}) } }; });
  if (!u.ok || !first) return { ok: false, turn: u.turn };
  if (!(opt && opt.noRecord)) { try { recordOutcome(u.turn.target, { ts: at, kind: by, ...(extra || {}) }, opt && opt.marks); } catch { /* 기록 실패=화면 숫자만 늦음 */ } }
  return { ok: true, turn: u.turn };
}

// ── 마지막 단계(D-2026-12-21-scout-last-stage · 사용자 결정 2026-12-20) ──
// 결과를 받지 못한 정찰은 '해야 할 일'로 남는다(stats 의 open). 하네스는 풀렸을 수 있는 일이 생겼을 때만 다시 띄운다 — 지난 시간은 까닭이 되지 않는다.
//  · 한 번 없었을 때: 코드가 바뀐 차례(지금처럼) · 그 담당이 다른 기능에서 다시 답을 냄 · 아래의 바뀜
//  · 멈춘 뒤(MISS_STOP): 정찰 담당이나 정찰 설정이 바뀜 · 담당이 준비됨 · 하네스를 새로 설치함 — 이때만, 바뀐 뒤 한 번씩만(그 정찰도 결과가 없으면 그때의 값이 새 기준이 된다)
const sha12 = (x) => crypto.createHash("sha1").update(String(x)).digest("hex").slice(0, 12);
const kindOfArm = (arm) => (arm === "codex" ? "codex" : arm === "deepseek" ? "economy" : arm === "self" ? "claude-helper" : "");
function installMark() { // 하네스를 새로 설치하면 달라지는 값 — 깔린 파일들의 지문과 설치 프로그램을 돌린 때(없으면 빈 값=견주지 않음)
  const m = readJson(path.join(CL.BRIDGE_DIR, "deploy-manifest.json")), i = readJson(path.join(CL.BRIDGE_DIR, "install-result.json"));
  return (m && m.files ? sha12(String(m.version || "") + JSON.stringify(m.files)) : "") + (i && i.ts ? "|" + i.ts : "");
}
// 지금의 담당 · 정찰 설정(그 담당의 모델·키 설정과 정찰 지침) · 하네스 판 — 내용이 아니라 지문만 남긴다
function marksOf(arm) {
  let set = "";
  try { set = sha12((arm === "codex" ? JSON.stringify(CL.readScoutCodexPrefs()) : arm === "deepseek" ? String(CL.economyConfigFp() || "") : "") + "|" + CL.LANGS.map((l) => CL.loadScoutBaseline(l).text).join("|")); } catch { set = ""; }
  return { arm, set, inst: installMark() };
}
// 담당이 잠시 거절 중이라 부르지 않은 것은 해 본 것이 아니므로 앞의 기준을 그대로 둔다(바뀐 것을 아직 써 보지 않았는데 쓴 것으로 치지 않게)
function openAfter(prev, rec, marks) {
  if (rec.kind === "provider-wait" && prev) return prev;
  const m = marks || marksOf(rec.arm || "self");
  return { at: m.at || rec.ts, kind: rec.kind, arm: m.arm || rec.arm || null, set: m.set || "", inst: m.inst || "" };
}
// 그 담당이 다른 기능에서 마지막으로 답을 낸 때(ms) — 같은 종류의 칸 가운데 지금 정상인 칸만(실행 파일을 찾지 않고 작은 기록 하나만 본다 · 없으면 0)
function providerOkAt(arm) {
  const kind = kindOfArm(arm), st = kind ? CL.readProviderState() : null; let last = 0;
  for (const [k, v] of Object.entries((st && st.slots) || {})) if (CL.providerKindOf(k) === kind && v && v.state === "ok") last = Math.max(last, Date.parse(v.lastOkAt || "") || 0);
  return last;
}
// 그 담당이 지금 다른 기능도 거절하고 있는가 — 가장 최근에 바뀐 칸이 '일시 거절'이고, 마지막 성공 뒤에 실패한 기능 가운데 정찰이 아닌 것이 있다(그 뒤 정찰이 또 실패해도 그 사실은 남는다). 담당이 남긴 글귀는 해석하지 않는다(AUTO-NEED-STATE §7 ①)
function providerRefusing(arm) {
  const kind = kindOfArm(arm), st = kind ? CL.readProviderState() : null; let top = null;
  for (const [k, v] of Object.entries((st && st.slots) || {})) if (CL.providerKindOf(k) === kind && v && (!top || String(v.updatedAt || "") > String(top.updatedAt || ""))) top = v;
  return !!top && top.state === "transient" && (Array.isArray(top.failFeatures) ? top.failFeatures : [top.lastFailFeature]).some((x) => !!x && x !== "scout");
}
// 풀렸을 수 있는 일이 생겼는가(순수) — '' 이면 없음. now = { marks, ready, okAt }
function healSignal(s, now) {
  const o = s && s.open && typeof s.open === "object" ? s.open : null, stopped = missCount(s) >= MISS_STOP; // o.nr = 못 받은 뒤에 담당이 준비되지 않은 것을 본 적이 있음
  if (!o) return stopped ? "install" : ""; // 이 규칙이 없던 판이 남긴 연속 기록 — 새로 깔린 것이므로 한 번 다시 해 본다
  const at = Date.parse(o.at || "") || 0, m = now.marks || {};
  if ((Date.parse(s.touchedAt || "") || 0) > at) return "settings"; // 정찰을 껐다 켬
  if (o.arm && m.arm && o.arm !== m.arm) return "arm";
  if (o.set && m.set && o.set !== m.set) return "settings";
  if (o.inst && m.inst && o.inst !== m.inst) return "install";
  if (o.kind === "not-ready" || o.nr === true) { if (now.ready) return "ready"; if (o.kind === "not-ready") return ""; }
  return !stopped && now.okAt > at ? "recovered" : "";
}
function healNow(target, s, rd, deps) {
  if (!(s && s.open) && missCount(s) < MISS_STOP) return ""; // 못 받은 정찰이 없음(평소 비용 0)
  const arm = rd.eff || "self";
  if (rd.ready === false) noteNotReady(target);
  try { return healSignal(s, { ready: rd.ready !== false, marks: deps && deps.marks ? deps.marks : marksOf(arm), okAt: deps && Number.isFinite(deps.okAt) ? deps.okAt : providerOkAt(arm) }); } catch { return ""; }
}
function readinessOf(ws, c, deps) { try { return deps && deps.readiness ? deps.readiness : CL.scoutArmReadiness(ws, c); } catch { return { ready: true, eff: (CL.scoutArmView(ws, c) || {}).eff || "self" }; } } // deps.readiness=시험 주입(실행기 띄우기 주입 spawnJob 과 같은 방식)
// 하네스가 스스로 다시 띄우기를 멈춘 상태인가 — 계획 확정 관문 · 차례 시작 안내가 '정찰을 돌리라'고 하지 않게(null=아님)
function stopOf(target) { const s = readStats(target), n = missCount(s); return n >= MISS_STOP ? { n, since: s.stopAt || null } : null; }
// 못 받은 정찰이 있는데 지금 담당이 준비되지 않은 것을 봤다(관문 · 대시보드 · 상태 표시줄) — 실패로 멈춘 뒤라도 담당이 다시 준비되면 '준비됐을 때'로 한 번 다시 띄울 수 있게 남긴다(세지는 않음 · 한 번만 적음)
function noteNotReady(target) {
  const s0 = readStats(target);
  if (s0.open ? s0.open.kind === "not-ready" || s0.open.nr === true : missCount(s0) < MISS_STOP) return false;
  const f = statsFileFor(target);
  const r = withLock(f, () => { const s = readStats(target); s.open = s.open ? { ...s.open, nr: true } : openAfter(null, { ts: nowIso(), kind: "not-ready", arm: null }); return CL.atomicWrite(f, JSON.stringify(s)); });
  return !!(r && r.ok && r.result);
}
// 정찰을 껐다가 다시 켬(대시보드) — 못 받은 정찰이 있으면 설정이 바뀐 것으로 친다
function noteTouched(target) {
  const f = statsFileFor(target);
  if (!fs.existsSync(f)) return false;
  const r = withLock(f, () => { const s = readStats(target); if (!s.open && missCount(s) < MISS_STOP) return false; s.touchedAt = nowIso(); return CL.atomicWrite(f, JSON.stringify(s)); });
  return !!(r && r.ok && r.result);
}
// 사용자가 누른 다시 시도가 결과를 냄 — 화면 약속대로 멈춤을 바로 풀고, 결과는 다음 기회에 구현 담당에게 건넨다(pending 그대로 — 이미 나와 있던 결과를 다시 쓸 때도 받으라고 한 차례 수는 이어서 센다)
function recordFound(target, jobId) {
  const f = statsFileFor(target);
  const r = withLock(f, () => { const s = readStats(target); clearMisses(s); s.pending = (s.deliveredJobs || []).includes(jobId) ? null : s.pending && s.pending.jobId === jobId ? s.pending : { jobId, by: "button", at: nowIso(), turns: 0 }; s.target = target; return CL.atomicWrite(f, JSON.stringify(s)); });
  return !!(r && r.ok && r.result);
}

// ── 정찰 작업 ──
function pidAlive(pid) { if (!Number.isSafeInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === "EPERM"); } }
function readJob(id) { const f = jobFileFor(id); if (!f) return null; const j = readJson(f); return j && j.schema === "scout-auto-job-v1" ? j : null; }
// 실제 상태: 실행기가 죽었거나 상한을 넘긴 작업은 실패로 본다(기록은 바꾸지 않고 판정만).
function jobView(j) {
  if (!j) return null;
  if (j.state === "succeeded" || j.state === "failed") return j;
  const age = Date.now() - (Date.parse(j.createdAt || "") || 0);
  if (j.state === "running") {
    if (Number.isSafeInteger(j.pid) && !pidAlive(j.pid)) return { ...j, state: "failed", error: { key: "runner-gone", detail: "" } };
    if (age > JOB_RUN_MAX_MS) return { ...j, state: "failed", error: { key: "timeout", detail: "" } };
    return j;
  }
  if (age > JOB_QUEUE_MAX_MS) return { ...j, state: "failed", error: { key: "runner-not-started", detail: "" } };
  return j;
}
const newJobId = () => "scout-" + Date.now().toString(36) + "-" + crypto.randomBytes(4).toString("hex");
// opt: id · by("button"=사용자가 누른 다시 시도) · bg(기다리는 차례가 없는 정찰 — 결과 없이 끝나면 실행기가 스스로 센다) · marks(띄운 때의 담당 · 설정 · 판)
function startJob(turn, arm, deps, opt) {
  const o = opt || {}, id = o.id || newJobId();
  const job = { schema: "scout-auto-job-v1", id, ws: turn.ws, target: turn.target, arm, turn: { provider: turn.provider, sessionId: turn.sessionId, turnAnchor: turn.turnAnchor }, state: "queued", createdAt: nowIso(), ...(o.by ? { by: o.by } : {}), ...(o.bg ? { bg: true } : {}), ...(o.marks ? { marks: o.marks } : {}) };
  try { fs.mkdirSync(JOBS_DIR, { recursive: true }); } catch { /* 아래 쓰기가 판정 */ }
  pruneOld();
  if (!CL.atomicWrite(jobFileFor(id), JSON.stringify(job))) return null;
  const spawnFn = deps && typeof deps.spawnJob === "function" ? deps.spawnJob : (file) => {
    const ch = cp.spawn(process.execPath, [__filename, "--run-job", file], { detached: true, stdio: "ignore", windowsHide: true, env: process.env });
    ch.unref();
  };
  try { spawnFn(jobFileFor(id)); } catch (e) {
    CL.atomicWrite(jobFileFor(id), JSON.stringify({ ...job, state: "failed", finishedAt: nowIso(), error: { key: "spawn-failed", detail: String((e && e.message) || e).slice(0, 200) } }));
  }
  return job;
}
const isRunning = (v) => !!v && (v.state === "queued" || v.state === "running");
// 아직 건네지 않은 정찰(대상마다 하나 — stats 의 pending): 도는 중이거나 결과가 나온 것만 돌려준다. 띄운 차례가 끊기거나 실행기가 사라져 아무도 마감하지 않은 실패는 여기서 '결과 없음'으로 센다
function pendingOf(target) {
  const s = readStats(target), id = s.pending && s.pending.jobId, v = id ? jobView(readJob(id)) : null;
  if (!v || wasDelivered(target, id)) return null;
  if (v.state !== "failed") return v;
  recordOutcome(target, missOf(v, nowIso()), v.marks && { ...v.marks, at: v.finishedAt });
  return null;
}
// 실패한 정찰 한 줄(대상별 기록에 적는 꼴)
function missOf(job, ts) {
  const e = job.error || {};
  return { ts, kind: "failed", arm: job.arm, reason: String(e.key || "failed"), jobId: job.id, ...(e.refused ? { refused: true } : {}), ...(job.by ? { by: job.by } : {}) };
}
// 정찰 하나를 띄운다 — 같은 대상에 도는 정찰이나 아직 건네지 않은 결과가 있으면 새로 띄우지 않고 그 정찰을 돌려준다({ follow }). 누가 띄우든(차례 · 뒤에서 · 사용자가 누른 다시 시도) 못 건넨 결과를 잃지 않게 여기 한 곳에서 지킨다
function launch(turn, arm, deps, o) {
  const f = statsFileFor(turn.target), id = newJobId();
  const r = withLock(f, () => {
    const s = readStats(turn.target), v = s.pending && s.pending.jobId ? jobView(readJob(s.pending.jobId)) : null;
    if (v && v.state !== "failed" && !(s.deliveredJobs || []).includes(v.id)) return v;
    s.pending = { jobId: id, by: o.by || "auto", at: nowIso(), turns: 0 }; s.target = turn.target;
    CL.atomicWrite(f, JSON.stringify(s)); return null;
  });
  if (r && r.ok && r.result) return { follow: r.result };
  const job = startJob(turn, arm, deps, { ...o, id });
  return job ? { job } : null;
}
// 실행기 본체(백그라운드 프로세스) — 같은 실행 함수(runScout)·같은 담당·같은 꾸러미.
function runJobFile(file, deps) {
  const j = readJson(file);
  if (!j || j.schema !== "scout-auto-job-v1" || j.state !== "queued") return false;
  const startedAt = nowIso();
  CL.atomicWrite(file, JSON.stringify({ ...j, state: "running", pid: process.pid, startedAt }));
  let refusing = false; try { refusing = deps && typeof deps.refusing === "boolean" ? deps.refusing : providerRefusing(j.arm); } catch { refusing = false; } // 부르기 전에 본다
  // [§13-9] 꾸러미를 모은 직후 기계 후보 목록(경로·줄)을 작업 기록에 먼저 남긴다 — 정찰이 시간 초과·끊김으로 끝나도 대신 전달이 쓴다
  let pre = null;
  const onPackage = (pkg) => {
    const m = pkg && pkg.meta && pkg.meta.input && pkg.meta.input.machine;
    const lines = m ? cleanListLines(m.paths, m.lines) : null;
    if (!lines) return;
    pre = { listPaths: m.paths.slice(0, 50).map(String), listLines: lines.slice(0, 50) };
    CL.atomicWrite(file, JSON.stringify({ ...j, state: "running", pid: process.pid, startedAt, pre }));
  };
  let res;
  try { res = (deps && deps.runScout ? deps.runScout : require(path.join(__dirname, "scout-providers.js")).runScout)(j.target, j.arm, { onPackage }); }
  catch (e) { res = { ok: false, error: { key: "call-failed", detail: "threw: " + String((e && e.message) || e) } }; }
  const base = { ...j, state: "running", pid: process.pid, ...(pre ? { pre } : {}) };
  if (res && res.ok === true && (j.by !== "button" || String(res.savedNote || ""))) { // 사용자가 누른 다시 시도는 게시판에 결과가 떠야 '결과가 나옴'이다(보관하지 못했으면 아래에서 결과 없음으로)
    let hl = []; try { hl = CL.extractMapHighlights(res.rawStdout != null ? res.rawStdout : res.map, 30) || []; } catch { hl = []; }
    const items = hl.filter((x) => x && typeof x.path === "string").slice(0, 12).map((x) => ({ path: String(x.path), note: String(x.note || "").slice(0, 240) }));
    // [묶음 C §8-4] 수집기가 만든 기준을 결과에 묶음(받을 때 '그 뒤 손댄 파일' 비교) — 수집기가 기준을 못 남겼어도(비-git·판독 실패) basis:null 로 칸을 남겨
    // 기준 기능이 생기기 전의 옛 작업(칸 없음 — 표시 없음)과 구별한다(null=확인할 수 없어요 · 구현 검증 1회차 blocker)
    const basis = res.basis && typeof res.basis === "object" ? res.basis : null;
    // [§13-7] 기계 후보 목록 경로(목록 줄 순서)와 정찰 판정 수 — 턴 끝 전달의 목록 대조 꼬리표·판정 요약 줄 재료(목록이 없던 실행은 칸 없음 — 1차 동작)
    // 씨앗(listSeeds — 수집기 씨앗 그대로)은 꼬리표를 붙이지 않는 쪽 — 모르면 목록 대조를 쓰지 않는다(씨앗을 '목록 밖'으로 잘못 붙이지 않게).
    // 씨앗이 상한(LIST_SEEDS_MAX)을 넘으면 잘렸다는 표시(listSeedsCut)를 남기고, 그때는 '(목록 밖)'을 붙이지 않는다(잘린 뒤쪽 씨앗을 목록 밖으로 오인 — 구현 검증 2회차)
    const listPaths = Array.isArray(res.listPaths) && res.listPaths.length ? res.listPaths.slice(0, 50).map(String) : null;
    const seeds0 = listPaths && Array.isArray(res.listSeeds) ? res.listSeeds : null;
    const listSeeds = seeds0 ? seeds0.slice(0, LIST_SEEDS_MAX).map(String) : null;
    const judge = validJudge(res.judge);
    // [§13-9] '기계 후보 상위' 묶음 재료 — 목록 줄(경로와 같은 수·순서일 때만)과 정찰이 ⑤ 에만 적어 뺀 목록 경로
    const listLines = listPaths && listSeeds ? cleanListLines(listPaths, Array.isArray(res.listLines) ? res.listLines.slice(0, 50) : null) : null;
    const listDropped = listLines && Array.isArray(res.listDropped) ? res.listDropped.map(String).filter((p) => listPaths.includes(p)) : null;
    // [§10 묶음 E] 효과 통계 재료 — 씨앗(바뀐 파일 안/밖)과 꾸러미를 모은 순간의 이미 아는 상대 파일(없으면 칸 없음 → '확인 불가') · 받은 자료 요약
    const seedsAll = Array.isArray(res.listSeeds) ? res.listSeeds : null;
    const effect = seedsAll ? { seeds: seedsAll.slice(0, LIST_SEEDS_MAX).map(String), ...(seedsAll.length > LIST_SEEDS_MAX ? { seedsCut: true } : {}), ...(Array.isArray(res.knownPartners) ? { known: res.knownPartners.slice(0, 500).map(String), ...(res.knownTruncated ? { knownTruncated: true } : {}) } : {}) } : null;
    const inputSummary = res.inputSummary && typeof res.inputSummary === "object" ? res.inputSummary : null;
    CL.atomicWrite(file, JSON.stringify({ ...base, state: "succeeded", finishedAt: nowIso(), result: { highCount: hl.length, items, savedNote: String(res.savedNote || ""), pkgChars: Number(res.pkgChars) || 0, mapChars: Number(res.mapChars) || 0, basis, ...(listPaths && listSeeds ? { listPaths, listSeeds, ...(seeds0.length > LIST_SEEDS_MAX ? { listSeedsCut: true } : {}) } : {}), ...(listLines ? { listLines } : {}), ...(listDropped ? { listDropped } : {}), ...(judge ? { judge } : {}), ...(effect ? { effect } : {}), ...(inputSummary ? { input: inputSummary } : {}) } }));
    if (j.by === "button") { try { recordFound(j.target, j.id); } catch { /* 기록 실패=다음 기회에 건넬 때 풀린다 */ } }
    return true;
  }
  const er = res && res.ok === true ? { key: "save-failed", detail: String(res.saveErr || "") } : res && res.error ? res.error : { key: "call-failed", detail: "" };
  // 시간 초과는 담당이 일을 시작한 것이라 '호출 실패'와 가른다(화면의 까닭 · 거절로 빼지 않음)
  const key = er.timedOut === true ? "timeout" : String(er.key || "call-failed");
  const done = { ...base, state: "failed", finishedAt: nowIso(), error: { key, detail: String(er.detail || "").slice(0, 300), ...(refusing && key === "call-failed" ? { refused: true } : {}) } };
  CL.atomicWrite(file, JSON.stringify(done));
  if (j.bg) { try { recordOutcome(j.target, missOf(done, done.finishedAt), j.marks && { ...j.marks, at: done.finishedAt }); } catch { /* 기록 실패=다음 기회에 pendingOf 가 센다 */ } }
  return false;
}
// 사용자가 누른 '다시 시도'(대시보드 정찰 탭 — 하네스가 스스로 다시 띄우기를 멈춘 뒤) — 확장이 따로 띄운 이 프로세스가 그 자리에서 정찰을 한 번 돌린다(담당의 대기 시각은 보지 않는다 — 사람이 누름).
// 이미 결과가 나와 있는데 아직 건네기 전이면(스스로 띄운 정찰이 끝난 뒤 · 결과를 받지 않고 끝난 차례 뒤) 새로 돌리지 않고 그 결과로 멈춤을 푼다 — 결과는 다음 차례에 구현 담당에게 건넨다.
// 종료 코드: 0=결과 나옴 · 1=결과 없이 끝남 · 3=돌리지 않음(2트랙 · 화면이 보이던 대상과 다름) · 4=담당 준비 안 됨 · 5=이미 도는 중 · 6=이미 나와 있던 결과로 풀림
function runRetry(ws, shownRepo, deps) {
  let c = null; try { c = CL.loadContract(ws); } catch { c = null; }
  if (!c || c.scoutMode !== "on") return 3;
  const target = targetFor(ws, c);
  if (shownRepo && CL.normWs(shownRepo) !== CL.normWs(target)) return 3;
  const rd = readinessOf(ws, c, deps), arm = rd.eff || "self";
  if (!rd.ready) return 4;
  pendingOf(target); // 아무도 마감하지 않은 앞 실패부터 센다
  const l = launch({ ws, target, provider: null, sessionId: null, turnAnchor: null }, arm, { spawnJob: () => {} }, { by: "button", bg: true, marks: marksOf(arm) });
  if (!l) return 1;
  if (l.job) return runJobFile(jobFileFor(l.job.id), deps) ? 0 : 1;
  if (isRunning(l.follow)) return 5;
  if (!(l.follow.result && l.follow.result.savedNote)) return 0; // 게시판에는 저장하지 못한 결과 — 화면이 새 결과가 없는 것을 보고 그렇게 말한다(멈춤은 건넨 뒤에 풀린다)
  try { recordFound(target, l.follow.id); } catch { /* 기록 실패=건넬 때 풀린다 */ }
  return 6;
}

// ── 판정 ──
function statusWords(st) {
  const s = st && st.state;
  if (s === "no-map") return T("이 프로젝트에 정찰 결과가 아직 없음", "this project has no scout result yet");
  if (s === "stale") return T("마지막 정찰 뒤 변경 신호 " + st.staleCount + "건", st.staleCount + " change signal(s) since the last scout");
  if (s === "invalid") return T("마지막 정찰 결과의 형식을 알아볼 수 없음", "the last scout result has an unrecognizable format");
  if (s === "legacy-no-seeds") return T("마지막 정찰 결과가 옛 형식이라 최신인지 판정 불가", "the last scout result is in an old format, so freshness cannot be judged");
  return T("최신인지 전부 확인하지 못함", "freshness could not be fully confirmed");
}
// 이번 턴에 정찰이 필요한가 — 3트랙 · 이번 턴 기록 있음 · 단계 열림 · 정찰 결과가 최신 아님 · 이번 턴에 코드·설정 파일이 바뀜.
// 그 밖에 둘(D-2026-12-21-scout-last-stage): carry = 앞서 띄운 정찰이 아직 건네지지 않음 — 새로 띄우지 않고 그것부터 받는다(그 정찰의 결과는 다음 정찰이 되풀이하지 않으므로 버리지 않는다). 받은 뒤에는
// 이 턴이 처음 상태로 돌아가, 이 턴에 바꾼 코드는 그것대로 정찰한다 · heal = 이번 턴에 코드는 안 바뀌었지만 앞에서 못 받은 정찰이 있고 풀렸을 수 있는 일이 생김(뒤에서 띄우기만 하고 이 턴은 기다리게 하지 않는다)
function needScout(ws, ctx, c, deps) {
  let cc = c; if (!cc) { try { cc = CL.loadContract(ws); } catch { return { need: false, why: "contract" }; } }
  if (!cc || cc.scoutMode !== "on") return { need: false, why: "two-track" };
  const turn = readTurn(ctx);
  if (!turn) return { need: false, why: "no-turn" };
  if (turn.stage) return { need: false, why: "closed", turn };
  // 이미 시작한 정찰은 신선도·변경과 상관없이 마감(결과 전달·실패·상한)까지 따라간다 — 정찰이 성공하면 지도가 저장돼 'fresh' 가 되므로,
  // 신선도를 먼저 보면 결과를 받기도 전에 관문이 풀린다(구현 검증 1회차 blocker ①)
  if (turn.jobId) return { need: true, turn, contract: cc, started: true, changed: [], status: null };
  if (!turn.fp) return { need: false, why: "no-fingerprint", turn }; // 비-git 등 — 판정 불가(자동 정찰 안 함)
  let st = null; try { st = CL.scoutMapStatus(turn.target); } catch { st = null; }
  const pend = pendingOf(turn.target), fresh = !st || st.state === "fresh";
  if (fresh && !pend) return { need: false, why: "fresh", turn };
  const rels = changedSince(turn.fp, turn.target);
  if (!rels) return { need: false, why: "unreadable", turn };
  const code = codeChanges(rels);
  if (code.length) return { need: true, turn, status: st, changed: code, contract: cc, ...(pend ? { carry: pend } : {}) };
  if (pend) { // 코드를 바꾸지 않은 턴은 기다리게 하지 않는다 — 앞 턴에 띄운 정찰의 결과가 나와 있을 때만 건넨다(이 턴이 시작된 뒤에 띄운 것은 다음 턴에)
    const before = (Date.parse(pend.createdAt || "") || 0) < (Date.parse(turn.startAt || "") || 0);
    return pend.state === "succeeded" && before ? { need: true, turn, contract: cc, carry: pend, changed: [], status: st } : { need: false, why: "pending", turn };
  }
  const rd = readinessOf(ws, cc, deps), heal = healNow(turn.target, readStats(turn.target), rd, deps);
  return heal ? { need: true, turn, status: st, changed: [], contract: cc, heal } : { need: false, why: "no-code-change", turn };
}
function cmd(tail) { return CL.bridgeCmd("codex-bridge.js", tail); }
function armLabel(ws, c, arm) { try { return CL.scoutArmLabel(arm, CL.scoutArmView(ws, c).defaultArm, CL.loadLang()); } catch { return String(arm); } }
function changedList(rels) { const shown = rels.filter((r) => r !== ":head-unreadable").slice(0, 4); const more = rels.length - shown.length; return shown.join(" · ") + (more > 0 ? T(" 외 " + more + "개", " and " + more + " more") : ""); }
function holdTail(where, holds, carry) {
  if (carry) return "\n" + T("정찰 결과의 내용으로는 아무것도 막지 않습니다. (이번 턴 정찰 안내 " + holds + "/" + HOLD_CAP + " — 넘으면 통과)", "Nothing is blocked by the scout result's content. (scout notice " + holds + "/" + HOLD_CAP + " this turn — beyond it, passed)"); // 앞서 띄운 정찰의 결과를 건네는 것 — 이번 턴의 변경을 두고 건너뛸지 고르는 자리가 아니다
  return "\n" + T("사소한 변경이면: " + cmd('scout skip --reason "<한 줄 사유>"') + " (사유는 대시보드와 검증 담당에게 보임). 정찰 결과의 내용으로는 아무것도 막지 않습니다. (이번 턴 정찰 안내 " + holds + "/" + HOLD_CAP + " — 넘으면 '결과 못 받음'으로 세고 통과)",
    "If the change is trivial: " + cmd('scout skip --reason "<one-line reason>"') + " (the reason is shown on the dashboard and to the verifier). Nothing is blocked by the scout result's content. (scout notice " + holds + "/" + HOLD_CAP + " this turn — beyond it, counted as 'result not received' and passed)");
}
function afterWord(where) { return where === "ask-start" ? T("다시 검증을 요청하세요", "request verification again") : T("검증이 켜져 있으면 검증을 요청하고, 아니면 답을 끝내세요", "request verification if it is on, otherwise finish the reply"); }
/**
 * 검증 시작(ask-start)·턴 종료(Stop)에서 부른다. 반환 {action:"pass"|"hold", text?, note?}.
 *  - hold: 그 자리에서 멈추고 text 를 구현 담당에게 보여 준다(정찰 시작·진행 중·결과 대기).
 *  - pass + note: 결과 없이 정찰 단계를 끝냈거나(준비 안 됨·실패·상한) 건너뛴 턴 — 검증 요청에 실을 한 줄.
 */
// 넘겨받은 정찰이 끝났다(건넸거나 · failed=결과 없이 끝남) — 이 턴의 정찰 단계는 닫지 않고 처음 상태로 돌린다. 이 턴에 바꾼 코드가 있으면 다음 관문이 그 변경을 그것대로 정찰한다
function endCarry(ctx, job, failed) {
  if (failed) { try { recordOutcome(job.target, missOf(job, nowIso()), job.marks && { ...job.marks, at: job.finishedAt }); } catch { /* 다음 기회에 pendingOf 가 센다 */ } }
  return updateTurn(ctx, (t) => (t.carry && t.jobId === job.id && !t.stage ? { ...t, jobId: null, carry: false, holds: 0 } : null)).ok;
}
// 실패한 정찰로 이 턴의 정찰 단계를 닫는다 — 띄운 때의 값(marks)과 끝난 때를 함께 남겨 '그 뒤 무언가 바뀌었는가'를 견줄 수 있게
function closeFailed(ctx, job, fb) {
  const m = missOf(job, "");
  return closeStage(ctx, "failed", { arm: m.arm, reason: m.reason, jobId: m.jobId, ...(m.refused ? { refused: true } : {}), ...(m.by ? { by: m.by } : {}), ...(fb ? fb.rec : {}) }, { marks: job.marks && { ...job.marks, at: job.finishedAt } });
}
function countedWord(job) {
  return job.error && job.error.refused ? T("정찰 담당이 다른 기능의 요청도 거절하는 중이라 '결과 없음'으로 세지 않습니다.", "The scout provider is refusing other requests too, so this is not counted as 'no result'.") : T("'결과 없음' 1번으로 셉니다.", "Counted as one 'no result'.");
}
// [§13-9] 턴 끝(Stop)에서 대신 전달이 생기면 한 번 막아 보여 준다 — 턴 끝 훅은 '막기'일 때만 글을 구현 담당에게 전하므로(구현 검증 3회차: 안내만 돌려주면
// 글은 버려지는데 기록은 '전달함'이 됨). 정찰 단계는 이미 이 호출이 닫았으므로 다음 턴 끝에서는 다시 막지 않는다(한 번뿐). 검증 시작(ask-start)은 안내를 화면에 찍으므로 그대로.
function fbOut(where, cl, fb, o) {
  if (where !== "stop" || !(cl && cl.ok) || !fb) return o;
  return { ...o, action: "hold", fallbackHold: true, text: o.notice + "\n" + T("(정찰 단계는 끝났습니다 — 위 기계 후보를 참고해 확인한 뒤 검증을 요청하거나(검증이 켜져 있으면) 답을 끝내세요. 이 안내로 다시 막지 않습니다.)", "(The scout stage is closed — check the machine candidates above, then request verification (if it is on) or finish the reply. This notice will not block again.)") };
}
// [2단계 묶음 1-나] 정찰 담당 칸의 호출 전 판단 — 실제 호출 자리(scout-providers)와 같은 해석으로 칸 열쇠를 만든다. 그 종류의 대기 칸이 없으면 해석을 건너뜀(평소 비용 0).
// deps.providerGate=시험 주입(arm → { wait, nextTryAt }). 판단 실패=부른다(fail-open).
function providerWaitFor(arm, deps) {
  if (deps && typeof deps.providerGate === "function") { try { return deps.providerGate(arm) || { wait: false }; } catch { return { wait: false }; } }
  const kind = kindOfArm(arm);
  if (!kind || !CL.providerKindWaiting(kind)) return { wait: false };
  let key = "";
  try {
    if (kind === "codex") key = CL.codexProviderKey(require(path.join(__dirname, "codex-bridge.js")).resolveCodex());
    else if (kind === "economy") key = CL.economyProviderKey().key;
    else { const rz = require(path.join(__dirname, "claude-helper.js")).resolveClaudeHelperSync(process.env, Date.now() + 20000); key = rz && rz.ok && rz.inv ? CL.claudeHelperProviderKey(rz.inv, process.env) : ""; }
  } catch { key = ""; }
  return key ? CL.providerCallGate(key) : { wait: false };
}
function gate(ws, ctx, where, deps) {
  const n = needScout(ws, ctx, deps && deps.contract, deps);
  if (!n.need) {
    const t = n.turn;
    return { action: "pass", note: t && t.stage ? stageNote(t) : "" };
  }
  const turn = n.turn, c = n.contract;
  const rd = readinessOf(ws, c, deps);
  const arm = rd.eff || "self";
  let carry = n.carry || null; // 앞서 띄운 정찰을 이 턴이 넘겨받음 — 새로 띄우지 않고 결과를 받을 때까지 따라간다
  if (n.heal) { // 뒤에서 한 번 다시 띄운다 — 이 턴은 코드를 바꾸지 않았으므로 기다리게 하지 않고, 결과는 다음 기회에 건넨다. 띄울 수 없는 때(준비 안 됨 · 담당이 거절 중)는 아무것도 적지 않고 다음 기회를 본다
    if (rd.ready && !(providerWaitFor(arm, deps) || {}).wait) { try { launch(turn, arm, deps, { bg: true, marks: deps && deps.marks ? deps.marks : marksOf(arm) }); } catch { /* 다음 기회에 */ } }
    return { action: "pass", note: "" };
  }
  if (!turn.jobId && !carry) {
    const s0 = readStats(turn.target);
    if (missCount(s0) >= MISS_STOP && !healNow(turn.target, s0, rd, deps)) { // 마지막 단계 — 스스로 띄우지 않는다
      const nn = missCount(s0), fb = fallbackNote(turn.target, null, "stopped", String(nn), deps);
      const cl = closeStage(ctx, "stopped", { arm, reason: String(nn), ...(fb ? fb.rec : {}) }, { noRecord: true }); // 띄우지 않았으므로 '결과 없음'으로 세지 않는다
      const t2 = (cl.turn && cl.turn.stage) ? cl.turn : { ...turn, stage: { by: "stopped", reason: String(nn), arm } };
      return fbOut(where, cl, fb, { action: "pass", note: stageNote(t2), notice: T("[정찰 결과 없음] 정찰이 " + nn + "번 연달아 결과 없이 끝나 하네스가 스스로 다시 띄우기를 멈춘 상태입니다 — 이번 턴은 정찰 없이 이어갑니다. 다시 돌리기는 사용자가 대시보드 정찰 탭에서 합니다(대신 실행하지 마세요).", "[No scout result] The scout ended without a result " + nn + " times in a row, so the harness has stopped starting it by itself — continuing this turn without it. The user reruns it from the dashboard's Scout tab (do not run it for them).") + (cl.ok && fb ? "\n" + fb.text : "") });
    }
  }
  if (!turn.jobId && !carry && !rd.ready) {
    const why = rd.reason === "no-key" ? T("키 없음", "no key") : T("명령줄 없음", "CLI not found");
    const fb = fallbackNote(turn.target, null, "not-ready", why, deps); // [§13-9] 대신 전달(정찰 단계를 이 자리에서 처음 마감할 때만 글에 붙음)
    const cl = closeStage(ctx, "not-ready", { arm, reason: why, ...(fb ? fb.rec : {}) });
    const t2 = (cl.turn && cl.turn.stage) ? cl.turn : { ...turn, stage: { by: "not-ready", reason: why, arm } };
    return fbOut(where, cl, fb, { action: "pass", note: stageNote(t2), notice: T("[정찰 결과 없음] 정찰 담당(" + armLabel(ws, c, arm) + ")이 준비되지 않아(" + why + ") 이번 턴은 정찰하지 못했습니다 — 대시보드에서 담당을 바꾸거나 준비해 주세요. '결과 없음' 1번으로 셉니다.", "[No scout result] The scout (" + armLabel(ws, c, arm) + ") is not ready (" + why + "), so this turn was not scouted — switch or prepare it on the dashboard. Counted as one 'no result'.") + (cl.ok && fb ? "\n" + fb.text : "") });
  }
  // [2단계 묶음 1-나 · AUTO-NEED-STATE 3-1 '읽는 곳'] 정찰 담당이 일시 거절 중(다시 시도 시각 전)이면 이번 턴은 새로 부르지 않는다 —
  // 이미 띄운 작업은 아래에서 끝까지 따라간다. '결과 없음'으로 세지 않는다(MISS_KINDS 밖 — 담당 한도 중 실패 수 쌓기 없음).
  if (!turn.jobId && !carry) {
    const pg = providerWaitFor(arm, deps);
    if (pg && pg.wait) {
      const hm = hmOf(pg.nextTryAt);
      const why = T("담당 일시 거절 · 다음 시도 " + hm, "provider briefly refusing · next try " + hm);
      const fb = fallbackNote(turn.target, null, "provider-wait", why, deps);
      const cl = closeStage(ctx, "provider-wait", { arm, reason: why, nextTryAt: pg.nextTryAt || null, ...(fb ? fb.rec : {}) });
      const t2 = (cl.turn && cl.turn.stage) ? cl.turn : { ...turn, stage: { by: "provider-wait", reason: why, arm } };
      return fbOut(where, cl, fb, { action: "pass", note: stageNote(t2), notice: T("[정찰 결과 없음] 정찰 담당(" + armLabel(ws, c, arm) + ")이 잠시 거절 중이라(다음 시도 " + hm + ") 이번 턴은 정찰을 부르지 않았습니다 — 그 시각 뒤 다음 기회에 하네스가 다시 부릅니다. '결과 없음'으로 세지 않습니다.", "[No scout result] The scout (" + armLabel(ws, c, arm) + ") is briefly refusing (next try " + hm + "), so it was not called this turn — the harness calls it again at the next opportunity after that time. Not counted as 'no result'.") + (cl.ok && fb ? "\n" + fb.text : "") });
    }
  }
  let job = turn.jobId ? jobView(readJob(turn.jobId)) : carry;
  if (n.started && !job) job = { id: String(turn.jobId), arm, state: "failed", error: { key: "job-record-missing" } }; // 시작한 작업 기록이 사라짐 — 새로 띄우지 않고 실패로 마감
  if (job && job.state === "failed" && turn.carry) return endCarry(ctx, job, true) ? gate(ws, ctx, where, deps) : { action: "pass", note: "" }; // 넘겨받은 정찰이 결과 없이 끝남 — 센 뒤 이 턴을 처음 상태로 돌려 다시 판단한다(턴 기록을 고치지 못했으면 막지 않고 다음 관문에)
  if (job && job.state === "failed") {
    const why = String((job.error && job.error.key) || "failed");
    const fb = fallbackNote(turn.target, job, "failed", why, deps); // [§13-9] 대신 전달
    const cl = closeFailed(ctx, job, fb);
    const t2 = (cl.turn && cl.turn.stage) ? cl.turn : { ...turn, stage: { by: "failed", reason: why, arm: job.arm } };
    return fbOut(where, cl, fb, { action: "pass", note: stageNote(t2), notice: T("[정찰 결과 없음] 정찰(" + job.id + ")이 실패했습니다(" + why + ") — 이번 턴은 정찰 없이 이어갑니다. ", "[No scout result] The scout (" + job.id + ") failed (" + why + ") — continuing this turn without it. ") + countedWord(job) + (cl.ok && fb ? "\n" + fb.text : "") });
  }
  if ((Number(turn.holds) || 0) >= HOLD_CAP) {
    const fb = fallbackNote(turn.target, job, "cap", "", deps); // [§13-9] 대신 전달(실행 중인 작업이면 실행기가 먼저 남긴 목록)
    const cl = closeStage(ctx, "cap", { arm, reason: "not-received", ...(job ? { jobId: job.id } : {}), ...(fb ? fb.rec : {}) }, { marks: job && job.marks });
    const t2 = (cl.turn && cl.turn.stage) ? cl.turn : { ...turn, stage: { by: "cap", reason: "not-received", arm } };
    return fbOut(where, cl, fb, { action: "pass", note: stageNote(t2), notice: T("[정찰 결과 못 받음] 이번 턴 정찰 안내 상한(" + HOLD_CAP + "번)에 닿아 정찰 결과 없이 통과합니다 — '결과 없음' 1번으로 셉니다.", "[Scout result not received] This turn reached the scout notice limit (" + HOLD_CAP + "), so it passes without the result — counted as one 'no result'.") + (cl.ok && fb ? "\n" + fb.text : "") });
  }
  let j2 = job;
  if (!j2) { const l = launch(turn, arm, deps, { marks: deps && deps.marks ? deps.marks : marksOf(arm) }); if (l && l.follow) job = carry = l.follow; j2 = l ? l.job || l.follow : null; } // 그사이 다른 창이나 단추가 띄웠으면 그것을 따라간다
  if (!j2) return { action: "pass", note: "" }; // 작업 기록조차 못 씀(디스크) — 막지 않는다(fail-open · 다음 기회에 다시)
  const u = updateTurn(ctx, (t) => (t.stage ? null : { ...t, jobId: j2.id, holds: (Number(t.holds) || 0) + 1, ...(carry ? { carry: true } : {}) }));
  const holds = u.ok && u.turn ? u.turn.holds : (Number(turn.holds) || 0) + 1;
  const label = armLabel(ws, c, j2.arm || arm);
  const waitCmd = cmd("scout wait " + j2.id);
  let head;
  if (!job) {
    head = T("[정찰 먼저] 이번 턴에 코드·설정 파일이 바뀌었고(" + changedList(n.changed) + ") 정찰 결과가 최신이 아니라(" + statusWords(n.status) + "), " + (where === "ask-start" ? "검증을 보내기 전에" : "턴을 끝내기 전에") + " 하네스가 " + label + "을 시작했습니다(검증 세션과 분리된 별도 실행 · 정해진 꾸러미만 근거 · 보통 몇 분).\n결과 받기: " + waitCmd + " — 받은 뒤 '영향 높음' 항목을 확인하고 " + afterWord(where) + ".",
      "[Scout first] Code/config files changed this turn (" + changedList(n.changed) + ") and the scout result is not current (" + statusWords(n.status) + "), so " + (where === "ask-start" ? "before sending verification" : "before ending the turn") + " the harness started the " + label + " (a separate run, apart from the verifier session · grounded only in the fixed package · usually a few minutes).\nGet the result: " + waitCmd + " — then check the high-impact items and " + afterWord(where) + ".");
  } else if (job.state === "succeeded") {
    head = T("[정찰 결과 대기] 하네스가 " + (carry || turn.carry ? "앞서 " : "") + "시작한 정찰(" + job.id + ") 결과가 나왔습니다 — " + waitCmd + " 로 받아 '영향 높음' 항목을 확인한 뒤 " + afterWord(where) + ".",
      "[Scout result waiting] The " + (carry || turn.carry ? "earlier " : "") + "harness scout (" + job.id + ") has finished — get it with " + waitCmd + ", check the high-impact items, then " + afterWord(where) + ".");
  } else {
    head = T("[정찰 진행 중] 하네스가 시작한 정찰(" + job.id + ")이 아직 돌고 있습니다 — " + waitCmd + " 로 결과를 받은 뒤 " + afterWord(where) + ".",
      "[Scout running] The harness scout (" + job.id + ") is still running — get the result with " + waitCmd + ", then " + afterWord(where) + ".");
  }
  return { action: "hold", text: head + holdTail(where, holds, !!carry || turn.carry === true), jobId: j2.id };
}
// [묶음 C §8-4 · C-4] 받은 정찰 결과가 어느 상태의 자료로 만들어졌나 — 수집기 기준(결과에 묶인 basis)과 지금을 비교해 그 뒤 손댄 코드·설정 파일을 센다.
// 반환 { st:"ok", files, at } | { st:"unknown", at }(비교 실패·수집기가 기준을 못 남김 — 추측하지 않음) | { st:"unbound" }(기준 칸이 없는 옛 작업 — 표시 없음)
function basisDrift(job) {
  const res = job && job.result && typeof job.result === "object" ? job.result : null;
  if (!res || !Object.prototype.hasOwnProperty.call(res, "basis")) return { st: "unbound" }; // 기준 기능 전의 옛 작업
  const b = res.basis;
  if (!b || typeof b !== "object") return { st: "unknown", at: null }; // 새 작업인데 수집기가 기준·이름 목록을 못 남김(비-git·판독 실패)
  let r; try { r = require(path.join(__dirname, "scout-basis.js")).changedSinceBasis(job.target, b); } catch { r = { st: "unknown" }; }
  if (r.st === "ok") r = { st: "ok", files: codeChanges(r.files) };
  else r = { st: "unknown" }; // 기준이 있는데 모양이 쓸 수 없음(기준 커밋 없음 등)도 '확인할 수 없어요' — '그대로'로 숨기지 않음
  return { ...r, at: typeof b.basisTs === "string" ? b.basisTs : null };
}
const hmOf = (iso) => { const t = new Date(String(iso || "")); return isNaN(t.getTime()) ? "?" : String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"); };
// 구현 담당에게 주는 결과 앞줄(where="result") · 같은 턴 검증 요청 줄(where="verify") — 손댄 파일이 없으면 빈 문자열(검증은 막지 않음)
function basisLine(d, where) {
  if (!d || d.st === "unbound" || (d.st === "ok" && !d.files.length)) return "";
  if (d.st !== "ok") return where === "verify"
    ? T("[정찰 기준] 이번 턴 정찰 결과의 자료를 모은 상태를 확인할 수 없음(비교 실패) — 참고용 그대로.", "[Scout basis] Could not check the state this turn's scout result was collected from (comparison failed) — still advisory.")
    : T("이 결과의 자료를 모은 상태를 확인할 수 없어요(비교 실패) — 검증은 그대로 진행돼요.", "Could not check the state this result's material was collected from (comparison failed) — verification proceeds as usual.");
  const hm = hmOf(d.at), n = d.files.length, list = changedList(d.files);
  return where === "verify"
    ? T("[정찰 기준] 이번 턴 정찰 결과는 " + hm + "에 모으기 시작한 자료로 만듦 — 그 뒤 손댄 코드·설정 파일 " + n + "개(" + list + ")", "[Scout basis] This turn's scout result was built from material collected starting " + hm + " — " + n + " code/config file(s) touched since (" + list + ")")
    : T("이 결과는 " + hm + "에 모으기 시작한 자료로 만들었어요 — 그 뒤 손댄 코드·설정 파일 " + n + "개: " + list + " (검증은 그대로 진행돼요)", "This result was built from material collected starting " + hm + " — " + n + " code/config file(s) touched since: " + list + " (verification proceeds as usual)");
}
// 검증 요청에 실을 한 줄(건너뜀 사유·결과 없음 사정 · [묶음 C] 받은 결과의 자료 기준 뒤 손댄 파일) — 결과를 받았고 그 뒤 손댄 코드가 없으면 빈 문자열.
function stageNote(turn) {
  const s = turn && turn.stage;
  if (!s) return "";
  if (s.by === "delivered") { if (!s.jobId) return ""; try { return basisLine(basisDrift(jobView(readJob(String(s.jobId)))), "verify"); } catch { return ""; } }
  if (s.by === "cap" && turn.jobId && wasDelivered(turn.target, turn.jobId)) return ""; // 상한 뒤 늦게 받은 결과 — '받지 않음' 안내를 붙이지 않음(구현 검증 2회차 보완)
  const at = String(s.at || "").replace("T", " ").slice(0, 16);
  if (s.by === "skip") return T("[정찰 건너뜀] 이번 턴은 코드가 바뀌었지만 구현 담당이 정찰을 건너뛰었습니다 — 사유: \"" + String(s.reason || "") + "\"(" + at + " UTC). 정찰 결과 없이 검증합니다 — 사유가 실제 변경과 맞는지도 봐 주세요.",
    "[Scout skipped] Code changed this turn but the implementer skipped the scout — reason: \"" + String(s.reason || "") + "\" (" + at + " UTC). Verifying without a scout result — please also check whether the reason fits the actual change.");
  if (s.by === "stopped") return T("[정찰 결과 없음] 이번 턴은 코드가 바뀌었지만 정찰 결과가 없습니다(정찰이 " + s.reason + "번 연달아 결과 없이 끝나 하네스가 스스로 다시 띄우기를 멈춘 상태). 정찰 결과 없이 검증합니다.",
    "[No scout result] Code changed this turn but there is no scout result (the scout ended without a result " + s.reason + " times in a row, so the harness has stopped starting it by itself). Verifying without a scout result.");
  const why = s.by === "not-ready" ? T("정찰 담당 준비 안 됨", "scout not ready") : s.by === "failed" ? T("정찰 실행 실패", "scout run failed") : s.by === "provider-wait" ? T("정찰 담당이 잠시 거절 중이라 부르지 않음", "the scout is briefly refusing, so it was not called") : T("구현 담당이 결과를 받지 않음", "the implementer did not receive the result");
  return T("[정찰 결과 없음] 이번 턴은 코드가 바뀌었지만 정찰 결과가 없습니다(" + why + (s.reason ? " · " + s.reason : "") + "). 정찰 결과 없이 검증합니다.",
    "[No scout result] Code changed this turn but there is no scout result (" + why + (s.reason ? " · " + s.reason : "") + "). Verifying without a scout result.");
}
// 검증 증명 결속: 정찰 단계가 끝나기 전에 시작한 검증이면 true(그 증명은 이 턴에서 인정하지 않는다 — §5-2).
function proofPredatesStage(ctx, proofFile) {
  const t = readTurn(ctx);
  if (!t || !t.stage || !t.stage.at) return false;
  if (t.stage.carry === true) return false; // 앞서 띄운 정찰의 결과를 넘겨받은 것 — 이 턴의 변경을 본 정찰이 아니므로 이미 받은 검증을 물리지 않는다(결과를 보고 코드를 고치면 그 고침이 검증을 낡게 한다)
  const stageAt = Date.parse(t.stage.at);
  if (!Number.isFinite(stageAt)) return false;
  const p = readJson(proofFile);
  if (!p) return false;
  // 시작 시각 = 증명이 가리키는 검증 작업의 만든 시각(jobId — Codex↔Codex v2 · askJobId — Claude v1) 또는 증명에 적힌 시작 시각(직접 ask).
  // 완료 시각(ts)으로 대신하지 않는다 — 정찰 마감 전에 시작해 마감 뒤에 끝난 검증이 통과로 새는 길(구현 검증 1회차 blocker ②).
  // 시작 정보가 없는 증명(옛 형식)은 정찰 단계가 있었던 턴에서는 인정하지 않는다(다시 검증 — 안전한 쪽).
  let startedAt = NaN;
  const jid = typeof p.jobId === "string" ? p.jobId : typeof p.askJobId === "string" ? p.askJobId : "";
  if (/^ask-[a-z0-9]+-[0-9a-f]{10}$/.test(jid)) {
    const aj = readJson(path.join(CL.BRIDGE_DIR, "ask-jobs", jid + ".json"));
    if (aj && typeof aj.createdAt === "string") startedAt = Date.parse(aj.createdAt);
  }
  if (!Number.isFinite(startedAt) && typeof p.startedAt === "string") startedAt = Date.parse(p.startedAt);
  if (!Number.isFinite(startedAt)) return true;
  return startedAt < stageAt;
}

// ── 명령(codex-bridge.js scout …) ──
// 영향 높음 항목을 읽기 좋게 — 지도 줄 원문의 번호·굵게·백틱·[high] 표식을 걷어 내고, 설명에 경로가 이미 들어 있으면 경로를 따로 붙이지 않는다.
// 같은 지도 줄에서 나온 항목(같은 문장)은 한 줄로, 설명만 같은 여러 파일은 한 줄에 모은다(2026-11-09 실측: 경로가 한 줄에 두 번 보임).
function cleanNote(note) {
  return String(note || "").replace(/\*\*|`/g, "").replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").replace(/\[(?:high|medium|low)\]\s*/gi, "").replace(/\s+/g, " ").replace(/^[\s—–:·-]+|[\s—–:·-]+$/g, "").trim();
}
// 설명에 그 경로가 '경로 전체'로 들어 있는가 — 부분 문자열 비교는 'data.js' 안의 'a.js'·'src/a.js' 안의 'a.js'를 같은 경로로 봐 다른 파일을 지웠다(2026-11-09 Codex 검증 1회차)
function pathIn(note, p) {
  const esc = String(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|[^A-Za-z0-9_./\\\\-])" + esc + "(?=$|[^A-Za-z0-9_./\\\\-]|\\.(?=$|[^A-Za-z0-9_]))").test(String(note || ""));
}
// [§13 R-3 · 목업 8판 ④] 정찰이 기계 후보 판정 줄에 쓴 '#번호 경로 …' 와 '(목록 밖)' 표시를 경로 바로 뒤 꼬리표로 옮긴다 —
// 지금까지는 cleanNote 뒤에 '3 install.js …' 처럼 번호만 남아 보였다(목업 검증 실측). 번호는 그 번호 바로 뒤가 이 항목의 경로일 때만 꼬리표로 본다
// (보통 번호 목록 '1.'·'1)' 은 cleanNote 가 이미 지움 — 숫자로 시작하는 다른 글을 꼬리표로 오인하지 않게).
const OUT_OF_LIST_ONE = /\((?:목록 밖|not in list)\)/i;
const OUT_OF_LIST_ALL = /\s*\((?:목록 밖|not in list)\)\s*/gi;
// tagFor(경로) — [§13-7] 목록 경로 대조로 정한 꼬리표('' = 붙이지 않음). 없으면(목록 기록이 없는 작업) 정찰이 쓴 표시를 옮기는 1차 동작.
function tagNote(n, p, tagFor) {
  let s = String(n || ""), tag = "";
  // 번호 바로 뒤 '낱말 하나'가 이 항목의 경로와 통째로 같을 때만 — 앞부분만 같은 다른 경로(x.js.map 의 x.js)에 꼬리표를 붙여 경로를 깨뜨리지 않게(구현 검증 4회차)
  const m = /^#?(\d{1,3})\s+(\S+)(.*)$/.exec(s);
  const numbered = !!(m && m[2].replace(/[.,;:]+$/, "") === p);
  if (numbered) s = m[2] + m[3];
  const saidOut = OUT_OF_LIST_ONE.test(s);
  if (saidOut) s = s.replace(OUT_OF_LIST_ALL, " ").replace(/\s+/g, " ").trim();
  if (typeof tagFor === "function") {
    try { tag = String(tagFor(p) || ""); } catch { tag = ""; }
    if (!tag) return s;
    // 목록 대조 꼬리표는 그 경로가 글에 나온 자리(경로 통째 경계) 바로 뒤에 — 한 줄에 경로가 여럿이면 경로마다 자기 자리에(구현 검증 2회차)
    const at = insertTagAfter(s, p, tag);
    return at !== null ? at : tag + " " + s;
  }
  if (numbered) tag = T("(기계 후보 #" + m[1] + ")", "(machine candidate #" + m[1] + ")");
  if (saidOut && !tag) tag = T("(목록 밖)", "(not in list)");
  if (!tag) return s;
  // 꼬리표를 경로 바로 뒤에 붙이는 것은 글이 '그 경로 통째'로 시작할 때만 — 앞부분만 같은 다른 경로(x.js.map 의 x.js) 안에 끼우지 않는다(구현 검증 5회차: 목록 밖 꼬리표도 같은 경계)
  const startsWithPath = s.startsWith(p) && (s.length === p.length || /[^A-Za-z0-9_./\\-]/.test(s[p.length]));
  return startsWithPath ? p + " " + tag + s.slice(p.length) : tag + " " + s;
}
// 글 s 안에서 경로 p 가 경로 통째로 나온 첫 자리(pathIn 과 같은 경계) 바로 뒤에 꼬리표를 끼운다 — 못 찾으면 null
function insertTagAfter(s, p, tag) {
  const esc = String(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp("(^|[^A-Za-z0-9_./\\\\-])(" + esc + ")(?=$|[^A-Za-z0-9_./\\\\-]|\\.(?=$|[^A-Za-z0-9_]))").exec(String(s || ""));
  if (!m) return null;
  const at = m.index + m[1].length + m[2].length;
  return s.slice(0, at) + " " + tag + s.slice(at);
}
function formatHighItems(items, tagFor) {
  const out = [], seen = new Map(), groups = new Map();
  const tagOf = (p) => { if (typeof tagFor !== "function") return ""; try { return String(tagFor(p) || ""); } catch { return ""; } };
  const withTag = (p) => { const t = tagOf(p); return t ? p + " " + t : p; };
  for (const x of Array.isArray(items) ? items : []) {
    const p = String((x && x.path) || ""); if (!p) continue;
    const n = cleanNote(x.note);
    if (n && pathIn(n, p)) {
      if (!seen.has(n)) { const o = { k: n, line: "- " + tagNote(n, p, tagFor) }; seen.set(n, o); out.push(o); continue; }
      // 같은 줄에서 나온 다음 경로 — 목록 대조가 있으면 그 경로 자리 바로 뒤에도 꼬리표(줄은 하나 그대로)
      const o = seen.get(n), t = tagOf(p);
      if (o && o.line && t) { const r2 = insertTagAfter(o.line.slice(2), p, t); if (r2 !== null) o.line = "- " + r2; }
      continue;
    }
    if (!n) { if (!seen.has(p)) { const o = { k: p, line: "- " + withTag(p) }; seen.set(p, o); out.push(o); } continue; }
    if (!groups.has(n)) { const g = { k: n, paths: [] }; groups.set(n, g); out.push(g); }
    const g = groups.get(n); if (!g.paths.includes(p)) g.paths.push(p);
  }
  return out.map((o) => o.line || ("- " + o.paths.map(withTag).join(" · ") + " — " + o.k));
}
// [§13-7] 정찰 판정 수 — 작업 기록·지도 메타에서 읽을 때 모양 확인(모두 0 이상 정수 · 합이 맞음). 아니면 null(요약 없음).
function validJudge(j) {
  if (!j || typeof j !== "object") return null;
  const ks = ["listed", "confirmed", "dropped", "unjudged", "outOfList"];
  if (!ks.every((k) => Number.isInteger(j[k]) && j[k] >= 0)) return null;
  if (j.listed < 1 || j.confirmed + j.dropped + j.unjudged !== j.listed) return null;
  const o = {}; for (const k of ks) o[k] = j[k]; return o;
}
function judgeSummary(j) {
  const v = validJudge(j); if (!v) return "";
  return T(" · 기계 후보 " + v.listed + "개 중 확인 " + v.confirmed + " · 뺌 " + v.dropped + " · 목록 밖 " + v.outOfList + (v.unjudged ? " · 판정 없음 " + v.unjudged : ""),
    " · of " + v.listed + " machine candidates: check " + v.confirmed + " · dropped " + v.dropped + " · not in list " + v.outOfList + (v.unjudged ? " · unjudged " + v.unjudged : ""));
}
// [§13-7] 목록 경로 대조 꼬리표 — 목록에 있으면 '(기계 후보 #순번)'(목록 줄 순번 · 정찰이 쓴 번호가 아님) · 씨앗이면 없음 ·
// 목록·씨앗이 아니고 저장소에 실제로 있는 파일이면 '(목록 밖)' · 그 밖(없는 경로·저장소 밖 모양)은 없음.
// 폴더 없는 이름은 목록·씨앗 안에서 하나로만 풀릴 때 그 경로로 본다(판정 세기 judgeMachineList 와 같은 규칙). 목록 기록이 없으면 null(1차 동작).
function listTagger(job) {
  const r = (job && job.result) || {};
  const list = Array.isArray(r.listPaths) ? r.listPaths.map(String).filter(Boolean) : [];
  if (!list.length || !Array.isArray(r.listSeeds)) return null; // 씨앗을 모르면 대조하지 않음(씨앗 자신을 '목록 밖'으로 붙이지 않게)
  const lk = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
  const seeds = r.listSeeds.map(String);
  const idx = new Map(); list.forEach((p, i) => { const k = lk(p); if (!idx.has(k)) idx.set(k, i + 1); });
  const seedSet = new Set(seeds.map(lk));
  const byBase = new Map();
  for (const p of [...list, ...seeds]) { const k = lk(p), b = k.split("/").pop(); if (!byBase.has(b)) byBase.set(b, new Set()); byBase.get(b).add(k); }
  const repo = job && typeof job.target === "string" ? job.target : "";
  return (p) => {
    let k = lk(p);
    // 폴더 없는 이름의 '하나뿐' 판정은 씨앗 전체를 알 때만 — 씨앗이 잘렸으면 잘린 뒤쪽에 같은 이름이 있을 수 있어 이름만으로 후보를 확정하지 않는다
    // (정확한 목록 경로의 번호는 그대로 · 구현 검증 3회차: 목록 lib/shared.ts · 2,001번째 씨앗 src/shared.ts · 답 'shared.ts' → 판정은 미정인데 꼬리표는 #1)
    if (!k.includes("/") && r.listSeedsCut !== true) { const s = byBase.get(k); if (s && s.size === 1) k = [...s][0]; }
    if (idx.has(k)) return T("(기계 후보 #" + idx.get(k) + ")", "(machine candidate #" + idx.get(k) + ")");
    if (seedSet.has(k) || r.listSeedsCut === true) return ""; // 씨앗 목록이 잘렸으면 목록·씨앗 밖을 확정할 수 없음 — 목록 밖 꼬리표 없음
    const rel = String(p || "").replace(/\\/g, "/").replace(/^\.\//, "");
    if (!repo || !rel || /^[\/~]|:|(^|\/)\.\.(\/|$)/.test(rel)) return "";
    try { return fs.statSync(path.join(repo, rel)).isFile() ? T("(목록 밖)", "(not in list)") : ""; } catch { return ""; }
  };
}
// ── [§13-9] 기계 후보 목록 줄 — 턴 끝 전달의 '기계 후보 상위' 묶음 · 정찰 실패·건너뜀 때 대신 전달 ──
const MACHINE_SEND = 10; // 사용자 결정(목업 9판): 정상 턴의 덜어 낸 상위 10 · 실패·건너뜀 때 상위 10
// 목록 줄은 목록 경로와 같은 수·같은 순서일 때만 쓴다(어긋나면 없음 — 다른 후보의 근거를 붙이지 않게)
function cleanListLines(paths, lines) {
  if (!Array.isArray(paths) || !Array.isArray(lines) || !paths.length || lines.length !== paths.length) return null;
  const out = lines.map((l) => String(l == null ? "" : l).slice(0, 400));
  // 번호뿐 아니라 줄에 보인 경로가 그 순번의 목록 경로(민감 경로는 '(가림)')인지까지 — 다른 후보의 근거가 붙지 않게(실제 정찰이 짚은 곳 · 2026-11-15)
  const fits = (l, i) => { const h = "#" + (i + 1) + " "; if (!l.startsWith(h)) return false; const rest = l.slice(h.length), p = String(paths[i]);
    const at = (s) => rest.startsWith(s) && (rest.length === s.length || rest.startsWith(s + " — ")); return at(p) || at("(가림)"); };
  return out.every(fits) ? out : null;
}
// 꾸러미 렌더(scope-package-core renderPackageMarkdown 의 maskText)와 같은 가림 — 경로처럼 생긴 3글자 이상 조각이 민감 범주면 이름을 생략한다
// (목록 줄은 렌더 전 원문이라 근거 글의 바뀐 이름 등에 민감 범주 이름이 남을 수 있음 — 구현 검증 3회차). 판정 모듈이 없으면 근거 글을 싣지 않는다(fail-closed).
function maskLike(s) {
  let isSens = null; try { isSens = require(path.join(__dirname, "scope-package-core.js")).isSensitivePath; } catch { isSens = null; }
  if (typeof isSens !== "function") return null;
  return String(s || "").replace(/[A-Za-z0-9_.\\/-]{3,}/g, (t) => (isSens(t) ? "[민감 범주 — 이름 생략]" : t));
}
// '#n 경로 — 근거' → '- 경로 (기계 후보 #n) 근거' (경로 칸은 목록 줄에 보인 그대로 — 민감 경로는 '(가림)' · 줄 전체에 꾸러미와 같은 가림)
function machineLineOf(listPath, line, i) {
  const n = i + 1, rest = String(line).slice(("#" + n + " ").length);
  const shown = rest.startsWith(String(listPath)) ? String(listPath) : rest.startsWith("(가림)") ? "(가림)" : (rest.split(" — ")[0] || rest);
  const why = rest.slice(shown.length).replace(/^ — /, "").trim();
  const tag = T("(기계 후보 #" + n + ")", "(machine candidate #" + n + ")");
  const masked = maskLike(shown + " " + tag + (why ? " " + why : ""));
  return "- " + (masked !== null ? masked : (maskLike(shown) || "(가림)") + " " + tag);
}
const lkey = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
// 정상 턴: 목록 순서에서 정찰이 ⑤ 에만 적어 뺀 것을 덜고 → 상위 10 → 위 영향 높음 항목(전달된 것)과 같은 경로는 뺀다
// (영향 높음 항목의 폴더 없는 이름은 목록·씨앗 안에서 하나로 풀릴 때 그 경로 — 씨앗이 잘렸으면 풀지 않음 · listTagger 와 같은 규칙)
function machineSection(r, items) {
  const L = Array.isArray(r.listPaths) ? r.listPaths : null, lines = L ? cleanListLines(L, r.listLines) : null;
  if (!lines) return [];
  const drop = new Set((Array.isArray(r.listDropped) ? r.listDropped : []).map(lkey));
  const seeds = Array.isArray(r.listSeeds) ? r.listSeeds : [];
  const byBase = new Map();
  for (const p of [...L, ...seeds]) { const k = lkey(p), b = k.split("/").pop(); if (!byBase.has(b)) byBase.set(b, new Set()); byBase.get(b).add(k); }
  const hi = new Set();
  for (const x of Array.isArray(items) ? items : []) { let k = lkey(x && x.path); if (!k.includes("/") && r.listSeedsCut !== true) { const s = byBase.get(k); if (s && s.size === 1) k = [...s][0]; } hi.add(k); }
  const out = []; let taken = 0;
  for (let i = 0; i < L.length && taken < MACHINE_SEND; i++) {
    if (drop.has(lkey(L[i]))) continue;
    taken++;
    if (hi.has(lkey(L[i]))) continue;
    out.push(machineLineOf(L[i], lines[i], i));
  }
  return out;
}
// 정찰 실패·건너뜀 때 대신 보낼 목록 — 실행기가 남긴 목록(pre) → 끝난 작업 결과의 목록 → 없으면 그 자리에서 꾸러미를 모아 목록만(관찰 일지에 '동봉됨'을 적지 않음)
function fallbackList(target, job, deps) {
  const from = (o) => { const lines = o ? cleanListLines(o.listPaths, o.listLines) : null; return lines ? { paths: o.listPaths, lines } : null; };
  let fl = job ? (from(job.pre) || from(job.result)) : null;
  if (!fl && target) {
    try {
      const collect = deps && typeof deps.collectPackage === "function" ? deps.collectPackage : require(path.join(__dirname, "scope-package.js")).collectPackage;
      const pkg = collect(target, { noAttach: true });
      const m = pkg && pkg.meta && pkg.meta.input && pkg.meta.input.machine;
      if (m) fl = from({ listPaths: m.paths, listLines: m.lines });
    } catch { fl = null; }
  }
  return fl;
}
const FB_WHY = { timeout: ["시간 초과", "timed out"], "runner-gone": ["실행이 도중에 끊김", "the run stopped midway"], "runner-not-started": ["실행이 시작되지 않음", "the run never started"],
  "spawn-failed": ["실행을 띄우지 못함", "the run could not be launched"], "call-failed": ["정찰 담당 호출 실패", "the call to the scout failed"], "job-record-missing": ["작업 기록이 사라짐", "the job record went missing"],
  "provider-unavailable": ["정찰 담당을 쓸 수 없음", "the scout is unavailable"], "not-git": ["변경 기록(git)이 없는 폴더", "the folder has no change history (git)"] };
// 대신 전달 글과 마감 기록 칸 — 목록이 없으면 null(지금처럼 아무것도 안 붙음)
function fallbackNote(target, job, kind, reason, deps) {
  const fl = fallbackList(target, job, deps);
  if (!fl) return null;
  const n = Math.min(MACHINE_SEND, fl.lines.length), rest = fl.lines.length - n;
  const w = Object.prototype.hasOwnProperty.call(FB_WHY, String(reason || "")) ? FB_WHY[reason] : null;
  const whyKo = kind === "stopped" ? "정찰이 " + reason + "번 연달아 결과 없이 끝나 하네스가 스스로 다시 띄우기를 멈춘 상태" : kind === "not-ready" ? "정찰 담당 준비 안 됨" + (reason ? " — " + reason : "") : kind === "cap" ? "결과를 받지 않은 채 안내 상한에 닿음" : w ? w[0] : String(reason || "실패");
  const whyEn = kind === "stopped" ? "the scout ended without a result " + reason + " times in a row, so the harness has stopped starting it by itself" : kind === "not-ready" ? "the scout is not ready" + (reason ? " — " + reason : "") : kind === "cap" ? "the notice limit was reached without receiving the result" : w ? w[1] : String(reason || "failed");
  const head = kind === "skip"
    ? T("[기계 후보 · 참고용] 정찰을 건너뛰어 근거로 뽑은 후보 상위 " + n + "개를 판정 없이 보냅니다", "[Machine candidates · advisory] The scout was skipped, so here are the top " + n + " evidence-based candidates, unjudged")
    : T("[기계 후보 · 참고용] 정찰 결과를 받지 못해(" + whyKo + ") 근거로 뽑은 후보 상위 " + n + "개를 판정 없이 보냅니다", "[Machine candidates · advisory] The scout result was not received (" + whyEn + "), so here are the top " + n + " evidence-based candidates, unjudged");
  const body = fl.lines.slice(0, n).map((l, i) => machineLineOf(fl.paths[i], l, i));
  const tail = (rest > 0 ? T("나머지 " + rest + "개는 이번 전달에 싣지 않았습니다. ", "The other " + rest + " are not included in this delivery. ") : "") + T("이 목록의 내용으로는 아무것도 막지 않습니다.", "Nothing is blocked by this list's content.");
  return { text: head + "\n" + body.join("\n") + "\n" + tail, rec: { fallback: { sent: n, total: fl.lines.length } } };
}
function resultText(job, closedNow) {
  const r = job.result || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const lines = formatHighItems(items, listTagger(job));
  // [§13-9 · 목업 9판 ④] 영향 높음 줄 아래 '기계 후보 상위' 묶음 — 목록 줄 기록이 없는 작업(옛 작업)은 없음
  const ms = machineSection(r, items);
  const mBlock = ms.length ? T("기계 후보 상위 — 정찰이 '필요 없음'으로 뺀 것을 덜고 위에 나온 파일은 뺌(근거는 기계 목록 그대로):", "Top machine candidates — minus those the scout marked not needed and files already listed above (reasons as in the machine list):") + "\n" + ms.join("\n") + "\n" : "";
  const label = (() => { try { const c = CL.loadContract(job.ws); return armLabel(job.ws, c, job.arm); } catch { return String(job.arm); } })();
  const more = (Number(r.highCount) || 0) > items.length ? T("(그 밖 " + (r.highCount - items.length) + "건은 전체 보고서에)", "(" + (r.highCount - items.length) + " more in the full report)") : "";
  const js = judgeSummary(r.judge); // [§13-7 · 목업 8판 ④] 판정 요약 — 판정 기록이 없으면 빈 글(지금 그대로)
  return T("[정찰 결과 · 참고용] " + label + " · 영향 높음 " + (Number(r.highCount) || 0) + "건" + js + "\n" + (lines.length ? lines.join("\n") + "\n" : "") + more + (more ? "\n" : "") + mBlock + "함께 확인할 시험·문서·지도 연결 제안은 대시보드 정찰 탭의 최신 정찰 결과에 있습니다" + (r.savedNote ? "(파일: " + r.savedNote + ")" : "") + ". 이 결과의 내용으로는 아무것도 막지 않습니다." + (closedNow ? "\n이번 턴의 정찰 단계가 끝났습니다 — 이제 검증을 요청하거나(검증이 켜져 있으면) 답을 끝낼 수 있습니다." : ""),
    "[Scout result · advisory] " + label + " · " + (Number(r.highCount) || 0) + " high-impact item(s)" + js + "\n" + (lines.length ? lines.join("\n") + "\n" : "") + more + (more ? "\n" : "") + mBlock + "Tests, docs and map-link suggestions to check are in the latest scout result on the dashboard's Scout tab" + (r.savedNote ? " (file: " + r.savedNote + ")" : "") + ". Nothing is blocked by this result's content." + (closedNow ? "\nThis turn's scout stage is closed — you can now request verification (if it is on) or finish the reply." : ""));
}
// 결과를 기다려 보여 준다. [D-2026-12-21-scout-last-stage] '건넸다'는 기록(단계 마감 · 받음 집계)은 결과가 화면에 다 쓰인 뒤에 남긴다 — 먼저 적으면 보여 주기가 실패해도 건넨 것이 되어 경고가 사라진다
// (AUTO-NEED-STATE §3-3). defer=true 면 그 기록을 commit 으로 돌려주고 부르는 쪽(cli)이 다 쓴 뒤에 부른다. 쓰기가 실패하면 기록이 없어 다음 기회에 다시 건넨다
function cmdWait(id, defer) {
  let j = jobView(readJob(id));
  if (!j) return { code: 2, out: T("정찰 작업을 찾을 수 없습니다: ", "Scout job not found: ") + id };
  const until = Date.now() + WAIT_SLICE_MS;
  while ((j.state === "queued" || j.state === "running") && Date.now() < until) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); } catch { /* 즉시 재조회 */ }
    j = jobView(readJob(id)) || j;
  }
  // 그 정찰을 띄운 턴 — 앞서 띄운 정찰을 지금 턴이 넘겨받았으면(관문이 그 번호를 이 턴에 적어 둠) 지금 턴을 닫는다
  const cur = currentCtx(), curT = cur ? readTurn(cur) : null;
  const ctx = curT && curT.jobId === j.id ? cur : (j.turn || {});
  if (j.state === "succeeded") {
    const hc = Number((j.result || {}).highCount) || 0;
    const t9 = readTurn(ctx), open9 = !!t9 && !t9.stage, carried = open9 && t9.carry === true && t9.jobId === j.id;
    const bd = basisDrift(j); // [묶음 C §8-4] 받을 때 — 자료를 모으기 시작한 뒤 손댄 코드·설정 파일(표시만)
    const bdRec = bd.st === "ok" ? { basisChanged: bd.files.length } : bd.st === "unknown" ? { basisUnknown: true } : {};
    const bl = basisLine(bd, "result");
    const commit = () => {
      // 그 작업의 턴이 아직 열려 있으면 '전달'로 닫고(기록은 아래 한 곳에서), 받은 사실은 작업 단위로 한 번만 센다 —
      // 상한·실패로 이미 닫혔거나 다음 턴에 받아도 '구현 담당이 결과를 받음'이므로 연속 결과 없음을 0으로(구현 검증 1·2회차 f-c23f1aec)
      // 앞서 띄운 정찰을 넘겨받은 턴은 닫지 않고 처음 상태로 돌린다(endCarry)
      const cl = carried ? { ok: endCarry(ctx, j, false) } : closeStage(ctx, "delivered", { arm: j.arm, jobId: j.id, highCount: hc }, { noRecord: true });
      const late = !carried && !cl.ok && !(cl.turn && cl.turn.stage && cl.turn.stage.by === "delivered" && cl.turn.stage.jobId === j.id);
      let rd = "fail";
      try { rd = recordDelivered(j.target, { ts: nowIso(), kind: "delivered", arm: j.arm, jobId: j.id, highCount: hc, ...bdRec, ...(late ? { late: true } : {}) }); } catch { /* 기록 실패=다시 받으면 같은 자리에서 다시 셈 */ }
      // [§10 묶음 E] 정찰 효과 표본 — 처음 받을 때 한 번(그 전에 열린 표본 관측·닫기 · 지난 기록 채우기 첫 시작). 실패는 결과 전달을 막지 않음.
      if (rd === "ok") { try { require(path.join(__dirname, "scout-effect.js")).recordDelivered(j.target, j); } catch { /* 효과 통계는 덤 */ } }
    };
    const out = (bl ? bl + "\n" : "") + resultText(j, open9 && !carried) + (carried ? T("\n앞서 띄운 정찰의 결과입니다 — 이제 검증을 요청하거나(검증이 켜져 있으면) 답을 끝낼 수 있습니다. 이번 턴에 바꾼 코드가 있으면 그 변경의 정찰이 이어서 돌 수 있습니다.", "\nThis is the result of an earlier scout — you can now request verification (if it is on) or finish the reply. If code changed this turn, a scout for that change may follow.") : "");
    if (defer) return { code: 0, out, commit };
    commit();
    return { code: 0, out };
  }
  if (j.state === "failed") {
    const why = String((j.error && j.error.key) || "failed");
    // [§13-9] 정찰 단계가 아직 열려 있을 때만 대신 전달을 만든다(이미 닫혔으면 닫은 자리에서 보냈음 — 두 번 보내지 않고 수집도 하지 않음)
    const t0 = readTurn(ctx);
    if (t0 && !t0.stage && t0.carry && t0.jobId === j.id) { // 넘겨받은 정찰이 실패 — 이 턴의 단계는 닫지 않는다
      endCarry(ctx, j, true);
      return { code: 1, out: T("[정찰 결과 없음] 앞서 띄운 정찰(" + j.id + ")이 실패했습니다(" + why + "). ", "[No scout result] The earlier scout (" + j.id + ") failed (" + why + "). ") + countedWord(j) + T(" 이제 검증을 요청하거나(검증이 켜져 있으면) 답을 끝내세요.", " Now request verification (if it is on) or finish the reply.") };
    }
    const fb = t0 && !t0.stage ? fallbackNote(j.target, j, "failed", why) : null;
    const cl = closeFailed(ctx, j, fb);
    return { code: 1, out: T("[정찰 결과 없음] 정찰(" + j.id + ")이 실패했습니다(" + why + (j.error && j.error.detail ? " — " + String(j.error.detail).slice(0, 160) : "") + "). 이번 턴은 정찰 없이 이어갑니다 — ",
      "[No scout result] The scout (" + j.id + ") failed (" + why + (j.error && j.error.detail ? " — " + String(j.error.detail).slice(0, 160) : "") + "). Continuing this turn without it — ") + countedWord(j) + (cl.ok && fb ? "\n" + fb.text : "") };
  }
  return { code: 0, out: JSON.stringify({ jobId: j.id, state: j.state, next: cmd("scout wait " + j.id) }, null, 2) };
}
function currentCtx() {
  try { const r = CL.constraintTurnContext(); if (r && r.ok) return { provider: r.provider, sessionId: r.sessionId, turnAnchor: r.turnAnchor }; } catch { /* 아래 */ }
  return null;
}
function cmdSkip(reason) {
  const rs = String(reason || "").replace(/\s+/g, " ").trim();
  if (rs.length < 4 || rs.length > 200) return { code: 2, out: T("사유를 4~200자로 적어 주세요: scout skip --reason \"<한 줄 사유>\"", "Give a 4–200 character reason: scout skip --reason \"<one-line reason>\"") };
  const ctx = currentCtx();
  if (!ctx) return { code: 3, out: T("이번 턴 기록을 찾지 못했습니다(구현 대화 밖에서 실행했거나 질문 훅이 기록하지 못함) — 건너뛰기를 기록하지 않았습니다.", "No record of this turn was found (run outside the implementer conversation, or the prompt hook could not record it) — the skip was not recorded.") };
  const t = readTurn(ctx);
  if (!t) return { code: 3, out: T("이번 턴의 정찰 기록이 없습니다(3트랙이 아니거나 질문 훅이 기록하지 못함) — 건너뛸 정찰 단계가 없습니다.", "There is no scout record for this turn (not 3-track, or the prompt hook could not record it) — no scout stage to skip.") };
  if (t.stage) return { code: 0, out: T("이번 턴의 정찰 단계는 이미 끝났습니다(" + t.stage.by + ") — 건너뛰기를 따로 기록하지 않았습니다.", "This turn's scout stage is already closed (" + t.stage.by + ") — no skip recorded.") };
  let job = t.jobId ? jobView(readJob(t.jobId)) : null;
  if (job && job.state === "failed" && t.carry && endCarry(ctx, job, true)) job = null; // 넘겨받은 정찰의 실패는 따로 세고, 이 턴의 변경은 아래에서 건너뛴다
  // 실행 이력이 있는 정찰은 건너뛰기로 바꿀 수 없다 — 실패했으면 실패로 마감(결과 없음 1번 · 구현 검증 1회차 blocker ④)
  if (job && job.state === "failed") {
    const why = String((job.error && job.error.key) || "failed");
    const fb = fallbackNote(t.target, job, "failed", why); // [§13-9] 대신 전달(위에서 단계가 열려 있음을 확인함)
    const cl = closeFailed(ctx, job, fb);
    return { code: 3, out: T("이번 턴의 정찰(" + job.id + ")은 이미 실행됐다가 실패했습니다(" + why + ") — 건너뛰기 대신 실패로 마감했습니다('결과 없음' 1번).", "This turn's scout (" + job.id + ") already ran and failed (" + why + ") — closed as a failure instead of a skip (one 'no result').") + (cl.ok && fb ? "\n" + fb.text : "") };
  }
  if (job) return { code: 3, out: T("이미 정찰(" + job.id + ")이 시작됐습니다 — " + cmd("scout wait " + job.id) + " 로 결과를 받아 주세요(시작된 정찰은 건너뛸 수 없습니다).", "A scout (" + job.id + ") has already started — get its result with " + cmd("scout wait " + job.id) + " (a started scout cannot be skipped).") };
  const fb = fallbackNote(t.target, null, "skip", rs); // [§13-9] 건너뛴 턴에도 기계 후보 상위 10 을 판정 없이(그 자리에서 목록만 모음 — 관찰 일지 '동봉됨' 없음)
  const cl = closeStage(ctx, "skip", { reason: rs, ...(fb ? fb.rec : {}) });
  if (!cl.ok) return { code: 1, out: T("건너뛰기를 기록하지 못했습니다(잠금·디스크) — 다시 시도하세요.", "Could not record the skip (lock/disk) — retry.") };
  return { code: 0, out: T("[정찰 건너뜀] 기록했습니다 — 사유 \"" + rs + "\"는 정찰 카드와 다음 검증 요청에 실립니다(결과 없음 횟수에는 넣지 않음).", "[Scout skipped] Recorded — the reason \"" + rs + "\" goes on the scout card and into the next verification request (not counted as 'no result').") + (fb ? "\n" + fb.text : "") };
}
function cmdStatus() {
  const ctx = currentCtx();
  const t = ctx ? readTurn(ctx) : null;
  const target = t ? t.target : null;
  return { code: 0, out: JSON.stringify({ turn: t ? { turnAnchor: t.turnAnchor, startAt: t.startAt, target: t.target, stage: t.stage, holds: t.holds, jobId: t.jobId } : null, job: t && t.jobId ? jobView(readJob(t.jobId)) : null, stats: target ? readStats(target) : null }, null, 2) };
}
function cli(rest) {
  const sub = rest[0] || "";
  let r;
  if (sub === "wait") r = cmdWait(rest[1] || "", true);
  else if (sub === "skip") { const i = rest.indexOf("--reason"); r = cmdSkip(i >= 0 ? rest.slice(i + 1).join(" ") : ""); }
  else if (sub === "status") r = cmdStatus();
  else r = { code: 2, out: T("사용법: scout wait <작업 id> | scout skip --reason \"<한 줄 사유>\" | scout status", "Usage: scout wait <job id> | scout skip --reason \"<one-line reason>\" | scout status") };
  process.exitCode = r.code;
  // 다 쓰인 것을 확인한 뒤에만 '건넸다'고 적는다 — 쓰다가 끊기면(받는 쪽이 먼저 닫힘 등) 적지 않고 다음 기회에 다시 건넨다
  if (r.commit) process.stdout.on("error", () => { /* 아래 콜백이 같은 오류를 받는다 — 여기서는 프로그램이 죽지 않게만 */ });
  process.stdout.write(r.out + "\n", (err) => { if (!err && r.commit) r.commit(); });
}

module.exports = { MISS_STOP, marksOf, healSignal, providerRefusing, stopOf, noteTouched, noteNotReady, recordFound, pendingOf, launch, runRetry, DIR, JOBS_DIR, HOLD_CAP, MISS_KINDS, cleanNote, pathIn, tagNote, formatHighItems, validJudge, judgeSummary, listTagger, resultText, MACHINE_SEND, cleanListLines, machineLineOf, machineSection, fallbackList, fallbackNote, turnFileFor, statsFileFor, jobFileFor, repoFingerprint, changedSince, codeChanges, markTurnStart, readTurn, readStats, recordOutcome, recordDelivered, wasDelivered, closeStage, readJob, jobView, startJob, runJobFile, needScout, gate, stageNote, proofPredatesStage, cmdWait, cmdSkip, cli };

if (require.main === module && process.argv[2] === "--run-job") {
  try { runJobFile(process.argv[3] || ""); } catch { /* 실행기 실패=작업 기록이 시간 상한으로 실패 판정 */ }
} else if (require.main === module && process.argv[2] === "--retry") {
  let code = 1; try { code = runRetry(process.argv[3] || "", process.argv[4] || ""); } catch { code = 1; }
  process.exitCode = code;
}
