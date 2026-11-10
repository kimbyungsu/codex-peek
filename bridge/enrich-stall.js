/*
 * 자동 보강 실행 멈춤 감시(묶음 C — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §8 · 사용자 결정 C-1~C-6).
 * 세 경우만 본다(정상 유휴·처리할 일 없음은 보지 않는다 — C-2):
 *   ㄱ hang     시작했는데 안 끝남 — 실행 잠금을 쥔 프로그램이 살아 있는데 그 실행이 시작된 뒤 지켜본 시간 60분(실행 1번이면 충분)
 *   ㄴ unfinished 끝나지 못한 실행 2번 연속 — 저장소별 시작·끝 장부: 새 실행이 시작 기록을 남길 때 앞 실행의 끝 기록이 없으면 1번으로 셈
 *               (프로그램 꺼짐·실행 중 예외 모두 — 예외는 끝 기록 없이 finally 로 잠금만 푼다 · 설계 검증 1회차 f-15ee219f) · 정상 끝이면 0
 *   ㄷ norun    기다리는 중인데 실행이 끊김 — 기다림 기록이 있는데 마지막 실행 뒤 지켜본 시간 30분 동안 새 실행 결과가 없고 지금 도는 실행도 없음
 *               (실행을 정해진 사유로 일부러 미룬 시간은 빼고 — 지금은 보류 작업 재확인 간격 · 호출자가 isDeferred 로 알림)
 * 지켜본 시간 = 어느 창이든 열려 있고 PC가 깨어 있어 정기 처리가 이어진 시간(틈 1분 초과는 빼고 여러 창은 구간 합치기 — 기다림 시계와 같은 방식).
 * 구현 턴 시간은 빼지 않는다(자동 보강은 턴 중에도 5분마다 돈다 — 1시간·3번 기다림 시계와 별개 · 설계 검증 1회차 f-b050bbe1).
 * 시간을 넘으면 '장애 확정'이 아니라 '점검이 필요한 비정상 가능성' 경고(C-6). 경보는 사건마다 한 번 · 풀리면 스스로 닫는다.
 * 쉬는 중(그 작업 폴더에 진행 중인 구현 턴 없음)이면 경보 대신 '미룸'으로 두고(대시보드에만 보임) 다음 구현 턴 시작 때 경보로 올린다(C-1).
 * 기록: 저장소마다 상태 파일 하나(map-enrich/stall-<저장소>.json — 시작·끝 실행 번호와 시각 · 끝나지 못한 실행 · 지켜본 구간 · 띄움·미룸).
 *   ㄱ·ㄴ은 저장소의 실행(잠금·장부가 저장소마다 하나)이라 저장소에 하나, ㄷ은 기다림 기록이 (저장소 × 작업 폴더)마다라 작업 폴더별로 따로 둔다
 *   (norunBy[작업 폴더 열쇠] — 같은 저장소를 보는 다른 창의 정기 처리가 이 폴더의 감시를 지우지 않게 · 구현 검증 1회차 blocker).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const CL = require(path.join(__dirname, "contract-lib.js"));
const EW = require(path.join(__dirname, "enrich-wait.js"));

const HANG_MS = 60 * 60 * 1000; // ㄱ — C-6(경고가 프로그램을 끝내지 않으니 넉넉히)
const NORUN_MS = 30 * 60 * 1000; // ㄷ — C-6(정상 확인 주기 5분이면 기회 6번)
const UNFINISHED_N = 2; // ㄴ — 한 번만으로는 경고하지 않음(PC 꺼짐인지 오류인지 구분하지 못함)
const UNFINISHED_KEEP = 10;
const SPAN_CAP = 64;
const ENRICH_DIR = path.join(CL.BRIDGE_DIR, "map-enrich");
const rk = (repo) => CL.repoKeyForStats(repo);
const labelKey = (label) => crypto.createHash("sha1").update(CL.normWs(String(label || ""))).digest("hex").slice(0, 12); // map-enrich labelKeyOf 와 같은 식
const stallFileFor = (repo) => path.join(ENRICH_DIR, "stall-" + rk(repo) + ".json");
const runLockFor = (repo) => path.join(ENRICH_DIR, rk(repo) + ".run.funlock"); // map-enrich acquireEnrichRunLock 과 같은 경로
const sameWs = (a, b) => { try { return CL.normWs(String(a || "")) === CL.normWs(String(b || "")); } catch { return false; } };
const KINDS = { hang: "hang", unf: "unfinished", norun: "norun" };

// ── 상태 파일 ──
function readState(repo) {
  try { const o = JSON.parse(fs.readFileSync(stallFileFor(repo), "utf8")); if (o && typeof o === "object" && o.schema === "enrich-stall-v1") return o; } catch { /* 없음·손상=빈 상태(감시용 캐시 — 사용자 자료 아님) */ }
  return { schema: "enrich-stall-v1" };
}
function writeState(repo, s) { try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); return !!CL.atomicWrite(stallFileFor(repo), JSON.stringify({ ...s, schema: "enrich-stall-v1" })); } catch { return false; } }
// 판독·판정·쓰기를 한 잠금 안에서(실행기·여러 창·질문 훅이 같은 파일을 만짐). fn(s) → { state?, ret } — state 를 주면 쓴다.
// 잠금을 쥔 프로그램이 끝났으면(창 다시 불러오기·강제 종료 — sup-5) 멈춤 기록 잠금과 같은 회수 권리 사슬로 스스로 풀고 한 번 다시 잡는다
// (map-runtime withReclaimableLock — 지우지 않고 옆으로 옮김 · 구현 검증 1회차 blocker: 엄격 잠금만 쓰면 죽은 잠금 하나로 감시가 영구 정지).
function withState(repo, fn) {
  try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); } catch { /* 아래 잠금이 실패로 알림 */ }
  const MR = require(path.join(__dirname, "map-runtime.js"));
  const r = MR.withReclaimableLock(stallFileFor(repo) + ".lock", () => {
    const out = fn(readState(repo)) || {};
    if (out.state) writeState(repo, out.state);
    return out.ret;
  }, repo, { ko: "자동 보강 실행 멈춤 감시 기록 잠금", en: "auto-enrich stall-watch lock" });
  return r && r.ok ? r.result : undefined;
}
// ㄷ 항목은 작업 폴더별(norunBy[labelKey]) — 옛 모양(저장소에 하나 · s.norun)은 읽을 때 버린다(띄웠던 경보는 닫음 — 다음 처리가 새로 셈)
const norunOf = (s, label) => (s && s.norunBy && typeof s.norunBy === "object" && s.norunBy[labelKey(label)]) || null;
function withNorun(st, label, item) {
  const by = { ...(st.norunBy && typeof st.norunBy === "object" ? st.norunBy : {}) };
  if (item) by[labelKey(label)] = item; else delete by[labelKey(label)];
  const nx = { ...st, norunBy: by };
  if (!Object.keys(by).length) delete nx.norunBy;
  return nx;
}
function dropLegacyNorun(repo, s, st) { if (s.norun) { if (s.norun.issued) closeAlert(repo, KINDS.norun, s.norun); delete st.norun; } }

// ── 실행 잠금 — 살아 있는 실행인가 ──
// { held:false } 잠금 없음 · { held:true, alive:true|false, runId, pid, lockAt } · { held:true, alive:null } 읽지 못함(쓰는 중·손상 — 단정하지 않음)
function runLockState(repo) {
  let raw;
  try { raw = fs.readFileSync(runLockFor(repo), "utf8"); } catch (e) { return e && e.code === "ENOENT" ? { held: false } : { held: true, alive: null }; }
  let o = null; try { o = JSON.parse(raw); } catch { o = null; }
  if (!o || !Number.isSafeInteger(o.pid) || o.pid <= 0) return { held: true, alive: null };
  let alive = true;
  try { process.kill(o.pid, 0); } catch (e) { alive = !(e && e.code === "ESRCH"); } // 사망 확정은 ESRCH 만(EPERM=있음)
  let lockAt = NaN; try { lockAt = fs.statSync(runLockFor(repo)).mtimeMs; } catch { /* 시각 모름 */ }
  return { held: true, alive, pid: o.pid, runId: typeof o.runId === "string" ? o.runId : "", lockAt };
}

// ── 지켜본 시간(구간 합치기 — 턴은 빼지 않음) ──
function pieceOf(prevTick, nowMs, fromMs) {
  if (!Number.isFinite(prevTick) || !Number.isFinite(nowMs) || nowMs <= prevTick || nowMs - prevTick > EW.GAP_CAP_MS) return null; // 창의 첫 처리·긴 틈(꺼짐·잠듦)=보태지 않음
  const f = Math.max(prevTick, Number.isFinite(fromMs) ? fromMs : prevTick);
  return nowMs > f ? [f, nowMs] : null;
}
function addPiece(item, p) {
  if (!p) return item;
  const merged = EW.mergeSpans([].concat(item.spans || [], [p]));
  let folded = Number(item.foldedMs) || 0;
  while (merged.length > SPAN_CAP) { const x = merged.shift(); folded += x[1] - x[0]; }
  return { ...item, spans: merged, foldedMs: folded, ms: folded + EW.spansTotal(merged) };
}

// ── 쉬는 중 = 그 작업 폴더에 진행 중인 구현 턴이 없음(C-1) ──
function resting(ws) { try { const t = EW.readTurn(ws); return !(t && t.start && !t.end); } catch { return true; } }

// ── 경보 ──
const hhmm = (iso) => { const t = new Date(typeof iso === "number" ? iso : String(iso || "")); return isNaN(t.getTime()) ? "?" : (t.getMonth() + 1) + "/" + t.getDate() + " " + String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"); };
function texts(kind, item, st) {
  if (kind === "hang") return {
    ko: `지도 자동 보강 실행이 60분 넘게 끝나지 않고 있습니다(${hhmm(item.since)} 시작 · 실행 프로그램은 살아 있음) — 확인이 필요할 수 있어요. 긴 AI 호출이면 정상일 수도 있습니다. 대시보드의 '자동 보강' 줄에서 확인하세요.`,
    en: `A map auto-enrichment run has not finished for over 60 minutes (started ${hhmm(item.since)} · the run is still alive) — it may need a check. A long AI call can also be normal. See the 'Auto-enrich' line in the dashboard.` };
  if (kind === "unfinished") { const rs = (st.unfinished || []).slice(-UNFINISHED_N).map((x) => hhmm(x.at)).join(" · "); return {
    ko: `지도 자동 보강 실행이 ${UNFINISHED_N}번 연속 끝나지 못했습니다(${rs} 시작한 실행이 끝 기록 없이 끝남 — 오류나 프로그램 꺼짐) — 확인이 필요할 수 있어요. 대시보드의 '자동 보강' 줄에서 확인하세요.`,
    en: `Map auto-enrichment runs failed to finish ${UNFINISHED_N} times in a row (runs started ${rs} ended without a finish record — an error or the program closing) — it may need a check. See the 'Auto-enrich' line in the dashboard.` }; }
  return {
    ko: `기다리는 중인데 지도 자동 보강 실행이 30분 넘게 이어지지 않습니다(마지막 실행 ${hhmm(item.lastAt)}) — 확인이 필요할 수 있어요. 대시보드의 '자동 보강' 줄에서 확인하세요.`,
    en: `Auto-enrichment is waiting but no new run has followed for over 30 minutes (last run ${hhmm(item.lastAt)}) — it may need a check. See the 'Auto-enrich' line in the dashboard.` };
}
const onceKeyOf = (repo, label, kind, id) => "enrich-stall:" + rk(repo) + ":" + labelKey(label) + ":" + kind + ":" + id;
const matchKind = (kind) => (e) => e && e.stopScope === "stall" && e.stallKind === kind;
function issueAlert(repo, kind, item, st) {
  const t = texts(kind, item, st);
  const ev = { ts: new Date().toISOString(), workspace: item.ws, kind: "enrich-parked", severity: "warning", detailKo: t.ko, detailEn: t.en, detail: t.ko,
    id: "enrich-stall-" + rk(repo) + "-" + labelKey(item.ws) + "-" + kind + "-" + item.id, repoKey: rk(repo), stopScope: "stall", stallKind: kind };
  try {
    const r = CL.appendIntegrityEventOnce(ev, onceKeyOf(repo, item.ws, kind, item.id), { supersedeSameKindWs: true, repoKey: rk(repo), sticky: true, match: matchKind(kind) });
    return r === true || r === "skipped";
  } catch { return false; }
}
function closeAlert(repo, kind, item) {
  if (!item || !item.ws) return;
  try { CL.supersedeIntegrity(null, "enrich-parked", String(item.ws), { repoKey: rk(repo), match: matchKind(kind) }); } catch { /* 무해 */ }
  try { CL.clearIntegrityOnce("enrich-stall:" + rk(repo) + ":" + labelKey(item.ws) + ":" + kind + ":"); } catch { /* 무해 — 다음 사건은 새 번호 */ }
}
// 조건이 찬 항목: 쉬는 중이면 미룸, 아니면 경보(실패=다음 처리에서 다시)
function promote(repo, kind, item, st) {
  if (item.issued) return item;
  if (resting(item.ws)) return item.due ? item : { ...item, due: true };
  return issueAlert(repo, kind, item, st) ? { ...item, issued: true, due: false } : item;
}

// ── ㄴ 시작·끝 장부(실행기 — 실행 잠금 안이라 시작·끝이 순서대로 쌓인다) ──
function noteRunStart(repo, runId, ws, nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  const label = String(ws || repo);
  return withState(repo, (s) => {
    const unf = Array.isArray(s.unfinished) ? s.unfinished.slice() : [];
    const ls = s.lastStart, le = s.lastEnd;
    if (ls && ls.runId && !(le && le.runId === ls.runId)) unf.push({ runId: String(ls.runId), at: String(ls.at || ""), ws: String(ls.ws || label) });
    const st = { ...s, lastStart: { runId: String(runId), at: new Date(t).toISOString(), ws: label }, unfinished: unf.slice(-UNFINISHED_KEEP) };
    if (st.unfinished.length >= UNFINISHED_N) {
      const base = st.unf && st.unf.id ? st.unf : { id: String(runId), ws: label, issued: false, due: false, at: new Date(t).toISOString() };
      st.unf = promote(repo, KINDS.unf, base, st);
    }
    return { state: st, ret: st.unfinished.length };
  });
}
function noteRunEnd(repo, runId, nowMs) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  return withState(repo, (s) => {
    const st = { ...s, lastEnd: { runId: String(runId), at: new Date(t).toISOString() }, unfinished: [] };
    if (s.unf) { if (s.unf.issued) closeAlert(repo, KINDS.unf, s.unf); delete st.unf; }
    if (s.hang && s.hang.runId === String(runId)) { if (s.hang.issued) closeAlert(repo, KINDS.hang, s.hang); delete st.hang; }
    return { state: st, ret: true };
  });
}

// ── ㄱ·ㄷ 창의 정기 처리(창마다 · 직전 처리 시각은 창 메모리) ──
// opts.isDeferred(): 실행을 정해진 사유로 일부러 미루는 중인가(보류 작업 재확인 간격 등 — 기다림이 있을 때만 부름)
// 이 작업 폴더의 시작 단계 기다림 기록 — 기록 | null(없음·기다림 아님) | undefined(못 읽음 — 단정하지 않음)
function readWait(repo, lbl) {
  try {
    const ME = require(path.join(__dirname, "map-enrich.js"));
    const ex = ME.readEnrichStopEx(repo, lbl, "start");
    return ex.st === "ok" ? (ex.rec.waiting ? ex.rec : null) : (ex.st === "absent" ? null : undefined);
  } catch { return undefined; }
}
function tickStall(repo, label, prevTick, nowMs, opts) {
  try {
    const lbl = String(label || repo);
    const o = opts || {};
    // 잠금 밖 판독은 '할 일이 있나'(빠른 길)와 일부러 미룸 판정에만 쓴다 — 판정(쌓기·띄우기·닫기)은 아래 잠금 안에서 다시 읽은 값으로만
    // (구현 검증 2회차 blocker: 밖에서 읽은 뒤 잠금을 잡기 전에 다른 실행이 시작·반영·끝을 마치면 옛 값으로 풀린 사건의 경보를 띄웠음)
    const lk0 = runLockState(repo);
    const wait0 = readWait(repo, lbl);
    const pre = readState(repo);
    const anyDue = ["hang", "unf"].some((k) => pre[k] && pre[k].due && !pre[k].issued);
    if (!(lk0.held && lk0.alive === true) && !pre.hang && !wait0 && !norunOf(pre, lbl) && !pre.norun && !anyDue) return { touched: false }; // 평소 비용=작은 파일 두세 개 읽기
    // 일부러 미룸 판정은 잠금 밖에서(작업 기록 등 다른 잠금을 쓰는 판정을 감시 잠금 안에서 부르지 않음 — 겹 잠금 없음) · 시간 쌓기에만 쓰고 띄우기에는 쓰지 않는다
    const deferred0 = wait0 && !(lk0.held && lk0.alive !== false) && typeof o.isDeferred === "function" ? !!o.isDeferred() : false;
    if (typeof o._testBeforeLock === "function") o._testBeforeLock(); // 시험 전용 — 잠금 밖 판독과 잠금 사이에 다른 실행이 끼어드는 순서 재현
    return withState(repo, (s) => {
      const lk = runLockState(repo);
      const wait = readWait(repo, lbl);
      const runBusy = lk.held && lk.alive !== false; // 살아 있거나 모름 — ㄷ 시간을 쌓지 않고 ㄷ 경보도 올리지 않음
      const deferred = !!(deferred0 && wait);
      let st = { ...s };
      dropLegacyNorun(repo, s, st);
      // ㄱ
      if (lk.held && lk.alive === true && lk.runId) {
        let h = s.hang && s.hang.runId === lk.runId ? s.hang : null;
        if (!h) {
          if (s.hang && s.hang.issued) closeAlert(repo, KINDS.hang, s.hang);
          const sinceMs = s.lastStart && s.lastStart.runId === lk.runId && Number.isFinite(Date.parse(s.lastStart.at)) ? Date.parse(s.lastStart.at) : lk.lockAt;
          h = { id: lk.runId, runId: lk.runId, since: Number.isFinite(sinceMs) ? new Date(sinceMs).toISOString() : new Date(nowMs).toISOString(), ws: s.lastStart && s.lastStart.runId === lk.runId ? String(s.lastStart.ws || lbl) : lbl, spans: [], foldedMs: 0, ms: 0, issued: false, due: false };
        }
        h = addPiece(h, pieceOf(prevTick, nowMs, Date.parse(h.since)));
        if ((h.ms || 0) >= HANG_MS) h = promote(repo, KINDS.hang, h, st);
        st.hang = h;
      } else if (s.hang && lk.alive !== null) { if (s.hang.issued) closeAlert(repo, KINDS.hang, s.hang); delete st.hang; } // 실행이 끝났거나 사라짐(사라짐은 ㄴ이 다음 시작 때 셈)
      // ㄷ — 이 작업 폴더 것만 보고 바꾼다(다른 폴더의 항목은 그 폴더의 정기 처리 몫)
      const n0 = norunOf(s, lbl);
      if (wait) {
        const key = String(wait.sid) + "|" + String(wait.lastAt || "");
        let n = n0 && n0.key === key ? n0 : null;
        if (!n) {
          if (n0 && n0.issued) closeAlert(repo, KINDS.norun, n0); // 새 실행 결과가 나왔거나 새 기다림 사건 — 앞 경보는 풀림
          n = { id: crypto.createHash("sha1").update(key).digest("hex").slice(0, 12), key, sid: String(wait.sid), lastAt: String(wait.lastAt || ""), waitSince: String(wait.since || ""), ws: lbl, spans: [], foldedMs: 0, ms: 0, issued: false, due: false };
        }
        if (!runBusy && !deferred) n = addPiece(n, pieceOf(prevTick, nowMs, Date.parse(n.lastAt)));
        if ((n.ms || 0) >= NORUN_MS && !runBusy) n = promote(repo, KINDS.norun, n, st); // 지금 실행이 돌면 올리지 않음(그 결과가 곧 이 항목을 닫거나 새로 셈)
        st = withNorun(st, lbl, n);
      } else if (wait === null && n0) { if (n0.issued) closeAlert(repo, KINDS.norun, n0); st = withNorun(st, lbl, null); } // 기다림이 풀림
      // 미뤄 둔 경보 — 진행 중인 턴이 생겼으면 올린다(질문 훅을 놓쳐도)
      if (st.unf && st.unf.due && !st.unf.issued && (st.unfinished || []).length >= UNFINISHED_N) st.unf = promote(repo, KINDS.unf, st.unf, st);
      return { state: st, ret: { touched: true } };
    }) || { touched: false };
  } catch { return { touched: false }; }
}

// ── 다음 구현 턴 시작 때 미뤄 둔 경보를 올린다(질문 훅 — Claude·Codex) ──
function issueDueAtTurnStart(ws) {
  let c; try { c = CL.loadContract(ws); } catch { return 0; }
  if (!c || CL.normScoutMode(c) !== "on") return 0;
  const repo = ((CL.resolveScoutRepo ? CL.resolveScoutRepo(ws, c) : null) || {}).repo || ws;
  let n = 0;
  try { const ME = require(path.join(__dirname, "map-enrich.js")); if (typeof ME.issueDueWait === "function" && ME.issueDueWait(repo, ws)) n++; } catch { /* 무해 */ }
  const items = (s) => [s.hang, s.unf, norunOf(s, ws)];
  const dueMine = (it) => it && it.due && !it.issued && sameWs(it.ws, ws);
  const pre = readState(repo);
  if (!items(pre).some(dueMine)) return n; // 평소 비용=작은 파일 읽기
  // 미뤄 둔 사이 풀렸을 수 있다(실행이 끝나 잠금이 사라짐 · 기다림이 정리됨 · 새 실행 결과) — 저장된 '미룸'만 보고 올리지 않고
  // 정기 처리와 같은 판정으로 지금 상태를 다시 본다: 풀린 항목은 경보 없이 지우고, 아직 조건이 찬 항목만 경보로 올린다
  // (턴 시작이 기록된 뒤라 쉬는 중이 아님 · 시간은 보태지 않음 · 판독 실패=그대로 미룸 · 구현 검증 1회차 blocker).
  tickStall(repo, ws, NaN, Date.now());
  const post = readState(repo);
  const ip = items(pre), iq = items(post);
  for (let i = 0; i < ip.length; i++) if (dueMine(ip[i]) && iq[i] && iq[i].issued && iq[i].id === ip[i].id) n++;
  return n;
}

// ── 대시보드 보기(띄웠거나 미룬 항목만 · 그 작업 폴더 것만) ──
function stallView(repo, label) {
  try {
    const s = readState(repo);
    const v = {};
    const mine = (it) => it && (it.issued || it.due) && sameWs(it.ws, label);
    if (mine(s.hang)) v.hang = { since: s.hang.since, ms: Number(s.hang.ms) || 0, issued: !!s.hang.issued, due: !!s.hang.due && !s.hang.issued };
    if (mine(s.unf)) v.unfinished = { runs: (s.unfinished || []).slice(-UNFINISHED_N).map((x) => x.at), lastEndAt: s.lastEnd ? s.lastEnd.at : null, issued: !!s.unf.issued, due: !!s.unf.due && !s.unf.issued };
    const nr = norunOf(s, label);
    if (mine(nr)) v.norun = { lastAt: nr.lastAt, waitSince: nr.waitSince || null, ms: Number(nr.ms) || 0, issued: !!nr.issued, due: !!nr.due && !nr.issued };
    return Object.keys(v).length ? v : null;
  } catch { return null; }
}

// ── 자동 보강이 꺼짐(3트랙 꺼짐·동의 없음) — 그 작업 폴더 이름표의 감시 항목·경보를 닫는다(장부는 그대로) ──
function settleOff(repo, label) {
  return withState(repo, (s) => {
    let st = { ...s };
    dropLegacyNorun(repo, s, st);
    for (const k of ["hang", "unf"]) { const it = s[k]; if (it && sameWs(it.ws, label)) { if (it.issued) closeAlert(repo, KINDS[k], it); delete st[k]; } }
    const nr = norunOf(s, label);
    if (nr) { if (nr.issued) closeAlert(repo, KINDS.norun, nr); st = withNorun(st, label, null); }
    return { state: st, ret: true };
  });
}

module.exports = { HANG_MS, NORUN_MS, UNFINISHED_N, ENRICH_DIR, stallFileFor, runLockFor, readState, norunOf, runLockState, pieceOf, addPiece, resting, noteRunStart, noteRunEnd, tickStall, issueDueAtTurnStart, stallView, settleOff };
