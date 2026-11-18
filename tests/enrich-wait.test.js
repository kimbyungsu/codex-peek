"use strict";
/*
 * 자동 보강 '기다림' 감시 — 2026-11-08 실사고 반례 잠금(설계 docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §3·§4).
 * 실사고: 지도 준비가 멈춰 대기표가 낡은 채 남자 실행기는 5분마다 '대기표 기다림(queue-stale)'으로 끝났고(3,853번), 이 '할 일 없음'이
 * 멈춤 기록·경보를 닫는 신호로 쓰여 9/20~11/8 반영 0이 화면에 '정상'으로 보였다.
 * 고친 것: 기다림은 정리하지 않고 시작 단계 칸에 기다림으로 남김 · 창이 열려 있고 구현 턴이 없던 시간만 구간 합치기로 쌓음 ·
 * 1시간 + 실행 3번이면 경보 한 번 · 작업 단계에 닿은 실행만 정리 · 예정 판정은 즉시 장애·1시간 넘은 기다림이면 경고 · 실행 단위 사유 집계.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const home = fs.mkdtempSync(path.join(os.tmpdir(), "enrwait_home_"));
process.env.CODEX_BRIDGE_HOME = home; // require 전에 — 모듈 상수가 require 시점에 고정됨
const ROOT = path.join(__dirname, "..");
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const EW = require(path.join(ROOT, "bridge", "enrich-wait.js"));
const ME = require(path.join(ROOT, "bridge", "map-enrich.js"));
const MIN = 60 * 1000, HOUR = 60 * MIN;

function mkRepo(name) { const r = fs.mkdtempSync(path.join(os.tmpdir(), "enrwait_" + name + "_")); fs.writeFileSync(path.join(r, "a.js"), "1\n"); return r; }
const startRec = (repo, ws) => ME.readEnrichStopEx(repo, ws, "start");
const events = () => CL.readIntegrityEvents() || [];
const openParked = (ws) => events().filter((e) => e && e.kind === "enrich-parked" && !e.ack && CL.normWs(String(e.workspace || "")) === CL.normWs(ws));
function writeStart(repo, ws, rec) {
  const f = path.join(ME.ENRICH_DIR, "stop-" + ME.repoKeyFor(repo) + "-" + ME.labelKeyOf(ws) + ".json");
  fs.mkdirSync(ME.ENRICH_DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ schema: "enrich-stop-v2", ...rec }));
}

console.log("[1] 계산 — 구간 합치기·조각·접기·승격 조건(설계 검증 예시)");
{
  ok(JSON.stringify(EW.mergeSpans([[0, 15], [7, 22]])) === "[[0,22]]", "겹침 합치기 [0,15]∪[7,22]=[0,22]");
  ok(JSON.stringify(EW.mergeSpans([[7, 22], [0, 30]])) === "[[0,30]]", "순서 무관 [7,22]∪[0,30]=[0,30]");
  ok(JSON.stringify(EW.mergeSpans([[0, 5], [5, 9]])) === "[[0,9]]", "맞닿은 구간도 하나로");
  ok(JSON.stringify(EW.subtractSpans([0, 30], [[5, 10], [20, 25]])) === "[[0,5],[10,20],[25,30]]", "턴 두 번을 빼면 세 칸(설계 §3-3 보완 예)");
  const rec = { since: new Date(1000).toISOString() };
  ok(EW.piecesForTick(rec, undefined, 20000, []).add.length === 0, "창의 첫 처리(직전 처리 없음)는 보태지 않음");
  ok(EW.piecesForTick(rec, 1000, 1000 + EW.GAP_CAP_MS + 1, []).add.length === 0, "직전 처리와 1분 넘게 떨어지면(꺼져 있던 틈) 보태지 않음");
  ok(JSON.stringify(EW.piecesForTick(rec, 0, 15000, []).add) === "[[1000,15000]]", "기다림 기록이 생긴 시각보다 앞은 자름");
  ok(JSON.stringify(EW.piecesForTick(rec, 1000, 16000, [[0, 15000]]).add) === "[[15000,16000]]", "처리 사이에 턴이 끝나면 끝난 뒤 몫만(14·15초 반례 → 1초)");
  // 두 창 시뮬레이션 — 실제 함수(piecesForTick+addPieces)로
  const sim = (ticks) => { let r = { since: new Date(0).toISOString(), aliveSpans: [], foldedMs: 0, openWaitMs: 0 }; const prev = {}; for (const [w, t] of ticks) { r = EW.addPieces(r, EW.piecesForTick(r, prev[w], t * 1000, []).add); prev[w] = t * 1000; } return r.openWaitMs / 1000; };
  ok(sim([["A", 0], ["B", 7], ["B", 22], ["A", 30]]) === 30, "두 창 A00·B07·B22·A30 → 30초(3회차 반례 — 앞쪽을 지우지 않음)");
  ok(sim([["A", 0], ["B", 7], ["A", 15], ["B", 22]]) === 22, "두 창 A00·B07·A15·B22 → 22초(같은 시간 두 번 안 셈)");
  // 9:20 턴 끝 → 9:40 닫음 → 17:00 열기 → 17:40 (15초 처리 · 턴 9:00~9:20)
  { let r = { since: new Date(9 * HOUR).toISOString(), aliveSpans: [], foldedMs: 0, openWaitMs: 0 }; let prev; const turn = [[9 * HOUR, 9 * HOUR + 20 * MIN]];
    for (let t = 9 * HOUR; t <= 9 * HOUR + 40 * MIN; t += 15000) { r = EW.addPieces(r, EW.piecesForTick(r, prev, t, turn).add); prev = t; }
    prev = undefined; // 창을 다시 엶 — 창 메모리 비어 있음
    for (let t = 17 * HOUR; t <= 17 * HOUR + 40 * MIN; t += 15000) { r = EW.addPieces(r, EW.piecesForTick(r, prev, t, turn).add); prev = t; }
    ok(r.openWaitMs === HOUR, "목업 예시 9:20 턴 끝 → 9:40 닫음 → 17:00 열기 → 17:40 = 정확히 1시간(닫힌 7시간 20분 제외 · 열 때 첫 처리는 기준점만)"); }
  const many = []; for (let i = 0; i < EW.SPAN_CAP + 5; i++) many.push([i * 10, i * 10 + 5]);
  const folded = EW.addPieces({ aliveSpans: [], foldedMs: 0 }, many);
  ok(folded.aliveSpans.length === EW.SPAN_CAP && folded.openWaitMs === (EW.SPAN_CAP + 5) * 5, "목록 상한을 넘으면 오래된 칸은 길이만 접어 합계 보존");
  ok(EW.shouldPromote({ waiting: true, openWaitMs: HOUR, runs: 3 }) && !EW.shouldPromote({ waiting: true, openWaitMs: HOUR, runs: 2 }) && !EW.shouldPromote({ waiting: true, openWaitMs: HOUR - 1, runs: 9 }) && !EW.shouldPromote({ waiting: true, openWaitMs: HOUR, runs: 3, issued: true }), "승격=1시간 이상 ∧ 실행 3번 이상 ∧ 아직 안 띄움");
  ok(EW.isWaitResult({ outcome: "noop", reason: "queue-stale" }) && !EW.isWaitResult({ outcome: "noop", reason: "already-enriched" }) && !EW.isWaitResult({ outcome: "applied", reason: "" }), "기다림 판정은 대기표 낡음 noop 만");
}

console.log("[2] 실행기 — 기다림은 정리하지 않고 기록 · 작업 단계에 닿으면 정리");
{
  const repo = mkRepo("a"), ws = path.join(os.tmpdir(), "enrwait_ws_a");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  let s = startRec(repo, ws);
  ok(s.st === "ok" && s.rec.waiting === true && s.rec.runs === 1 && s.rec.reason === "queue-stale" && s.rec.issued === false, "첫 기다림=시작 단계 칸에 기다림 기록(실행 1번 · 경보 없음)");
  ok(openParked(ws).length === 0, "기다림 시작만으로는 경보가 없음(1시간 유예)");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  s = startRec(repo, ws);
  ok(s.st === "ok" && s.rec.runs === 2, "이어지는 기다림=실행 수만 올림");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "already-enriched" });
  ok(startRec(repo, ws).st === "absent", "작업 단계에 닿은 실행(이미 최신)=기다림 정리");
}

console.log("[3] 즉시 장애(지도 잠금) → 기다림으로 바뀌면 잠금 경보는 닫힘");
{
  const repo = mkRepo("b"), ws = path.join(os.tmpdir(), "enrwait_ws_b");
  ME.notifyEnrichParked(ws, "map-lock", repo, "start");
  ok(openParked(ws).length === 1, "지도 잠금 멈춤=바로 경보(종전 그대로)");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  const s = startRec(repo, ws);
  ok(s.st === "ok" && s.rec.waiting === true && s.rec.runs === 1, "잠금이 풀리고 기다림이 되면 새 기다림 기록");
  ok(openParked(ws).length === 0, "풀린 잠금 경보는 닫힘(기다림은 1시간 전이라 경보 없음)");
}

console.log("[4] 1시간 + 실행 3번 → 경보 한 번(중복 없음) · 작업 단계에 닿으면 닫힘");
{
  const repo = mkRepo("c"), ws = path.join(os.tmpdir(), "enrwait_ws_c");
  writeStart(repo, ws, { reason: "queue-stale", since: new Date(Date.now() - 2 * HOUR).toISOString(), ws, mark: "none", sid: "s1", scope: "start", issued: false, alertId: "enrich-parked-x-" + ME.labelKeyOf(ws) + "-start-s1", waiting: true, runs: 2, lastAt: new Date().toISOString(), aliveSpans: [[0, HOUR]], foldedMs: 0, openWaitMs: HOUR });
  EW.markTurnStart(ws, Date.now() - 1000); // [묶음 C §8-3] 진행 중인 구현 턴이 있으면 바로 경보(쉬는 중 미룸은 [4b])
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  let s = startRec(repo, ws);
  ok(s.st === "ok" && s.rec.runs === 3 && s.rec.issued === true, "세 번째 기다림에서 1시간이 차 있으면 경보를 띄우고 '띄움' 기록");
  const op = openParked(ws);
  ok(op.length === 1 && /1시간 넘게 결과 없이/.test(String(op[0].detailKo || "")) && op[0].stopScope === "start", "경보 문구=1시간 넘게 결과 없음 · 시작 단계 칸");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  ok(openParked(ws).length === 1 && startRec(repo, ws).rec.runs === 4, "이어지는 기다림=같은 경보를 다시 띄우지 않음");
  ME.settleEnrichStop(repo, { ws }, { outcome: "applied", reason: "" });
  ok(startRec(repo, ws).st === "absent" && openParked(ws).length === 0, "적용으로 끝나면 기다림 기록과 경보가 함께 닫힘");
  // 1시간 미만이면 3번이 넘어도 경보 없음
  const repo2 = mkRepo("c2"), ws2 = path.join(os.tmpdir(), "enrwait_ws_c2");
  writeStart(repo2, ws2, { reason: "queue-stale", since: new Date().toISOString(), ws: ws2, mark: "none", sid: "s2", scope: "start", issued: false, alertId: "a2", waiting: true, runs: 9, lastAt: new Date().toISOString(), aliveSpans: [], foldedMs: 0, openWaitMs: HOUR - 1000 });
  ME.settleEnrichStop(repo2, { ws: ws2 }, { outcome: "noop", reason: "queue-stale" });
  ok(startRec(repo2, ws2).rec.issued === false && openParked(ws2).length === 0, "창이 열린 시간이 1시간 미만이면 실행이 많아도 경보 없음");
}

console.log("[4b] [묶음 C §8-3 · C-1] 쉬는 중(진행 중인 구현 턴 없음)이면 경보 대신 미룸 → 다음 구현 턴 시작 때 경보");
{
  const repo = mkRepo("r"), ws = path.join(os.tmpdir(), "enrwait_ws_rest");
  const big = { reason: "queue-stale", since: new Date(Date.now() - 2 * HOUR).toISOString(), ws, mark: "none", sid: "r1", scope: "start", issued: false, alertId: "enrich-parked-r-" + ME.labelKeyOf(ws) + "-start-r1", waiting: true, runs: 2, lastAt: new Date().toISOString(), aliveSpans: [[0, HOUR]], foldedMs: 0, openWaitMs: HOUR };
  writeStart(repo, ws, big);
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  let s = startRec(repo, ws);
  ok(s.st === "ok" && s.rec.due === true && s.rec.issued === false && openParked(ws).length === 0, "쉬는 중=경보 없음 · 기록에 미룸(대시보드에만)");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  s = startRec(repo, ws);
  ok(s.rec.due === true && s.rec.runs === 4 && openParked(ws).length === 0, "쉬는 동안 이어지는 기다림=미룸 그대로(경보가 쌓이지 않음)");
  ok(ME.issueDueWait(repo, ws) === true && openParked(ws).length === 1 && startRec(repo, ws).rec.issued === true && !startRec(repo, ws).rec.due, "다음 구현 턴 시작(issueDueWait)=미뤄 둔 경보를 한 번 올림 · 미룸 지움");
  ok(ME.issueDueWait(repo, ws) === false && openParked(ws).length === 1, "두 번째 부름=아무것도 안 함(한 번만)");
  ME.settleEnrichStop(repo, { ws }, { outcome: "applied", reason: "" });
  ok(startRec(repo, ws).st === "absent" && openParked(ws).length === 0, "풀리면 기록과 경보가 함께 닫힘");
  // 미룬 채 풀리면 경보 없이 사라짐
  const repoB = mkRepo("r2"), wsB = path.join(os.tmpdir(), "enrwait_ws_rest2");
  writeStart(repoB, wsB, { ...big, ws: wsB, sid: "r2", alertId: "enrich-parked-r2-" + ME.labelKeyOf(wsB) + "-start-r2" });
  ME.settleEnrichStop(repoB, { ws: wsB }, { outcome: "noop", reason: "queue-stale" });
  ME.settleEnrichStop(repoB, { ws: wsB }, { outcome: "applied", reason: "" });
  ok(startRec(repoB, wsB).st === "absent" && openParked(wsB).length === 0 && ME.issueDueWait(repoB, wsB) === false, "미룬 채 풀림=경보 없이 사라짐 · 다음 턴에도 올릴 것 없음");
  // 쉬는 중 미룸 뒤 구현 턴이 진행 중일 때 다음 실행이 끝나면 그 자리에서 경보(훅을 놓쳐도)
  const repoC = mkRepo("r3"), wsC = path.join(os.tmpdir(), "enrwait_ws_rest3");
  writeStart(repoC, wsC, { ...big, ws: wsC, sid: "r3", alertId: "enrich-parked-r3-" + ME.labelKeyOf(wsC) + "-start-r3" });
  ME.settleEnrichStop(repoC, { ws: wsC }, { outcome: "noop", reason: "queue-stale" });
  EW.markTurnStart(wsC, Date.now() - 1000);
  ME.settleEnrichStop(repoC, { ws: wsC }, { outcome: "noop", reason: "queue-stale" });
  ok(openParked(wsC).length === 1 && startRec(repoC, wsC).rec.issued === true && !startRec(repoC, wsC).rec.due, "턴 진행 중 다음 기다림 실행=미뤄 둔 경보를 올림");
}

console.log("[5] 창 시계(tickEnrichAlive) — 실제 기록에 보탬");
{
  const repo = mkRepo("d"), ws = path.join(os.tmpdir(), "enrwait_ws_d");
  ok(ME.tickEnrichAlive(repo, ws, Date.now() - 15000, Date.now(), []).waiting === false, "기다림 기록이 없으면 아무것도 안 함");
  const now = Date.now();
  writeStart(repo, ws, { reason: "queue-stale", since: new Date(now - 10 * MIN).toISOString(), ws, mark: "none", sid: "s3", scope: "start", issued: false, alertId: "a3", waiting: true, runs: 1, lastAt: new Date(now).toISOString(), aliveSpans: [], foldedMs: 0, openWaitMs: 0 });
  ok(ME.tickEnrichAlive(repo, ws, undefined, now, []).added === 0, "창의 첫 처리=기준점만(보탬 0)");
  ok(ME.tickEnrichAlive(repo, ws, now - 15000, now, []).added === 15000, "15초 처리=15초 보탬");
  ok(ME.tickEnrichAlive(repo, ws, now - 15000, now, [[now - 10000, now]]).added === 5000 && startRec(repo, ws).rec.openWaitMs === 15000, "턴 진행 10초를 빼고 5초만 보탬 · 겹친 구간은 한 번만(합계 15초)");
  ok(ME.tickEnrichAlive(repo, ws, now - 2 * MIN, now, []).added === 0, "1분 넘는 틈=보탬 0");
}

console.log("[6] 턴 기록(대화 훅 시작 · 턴 끝 훅 끝)");
{
  const ws = path.join(os.tmpdir(), "enrwait_ws_turn");
  const t0 = Date.now() - 30000;
  ok(EW.markTurnEnd(ws, t0) === false, "시작 기록이 없으면 끝을 쓰지 않음");
  EW.markTurnStart(ws, t0);
  const c1 = EW.turnCutsFor(ws, t0 + 30000);
  ok(c1.length === 1 && c1[0][0] === t0 && c1[0][1] === t0 + 30000, "진행 중인 턴=[시작, 지금]");
  EW.markTurnEnd(ws, t0 + 20000);
  const c2 = EW.turnCutsFor(ws, t0 + 30000);
  ok(c2.length === 1 && c2[0][1] === t0 + 20000, "끝난 턴=[시작, 끝]");
  ok(EW.markTurnEnd(ws, t0 + 25000) === false, "이미 끝난 턴은 다시 쓰지 않음");
  // 구현 검증 1회차 f-63406cb5: 정기 처리 사이(15초)에 턴이 두 번 — 앞 턴도 빼야 함(기대 6초, 종전 11초)
  const ws2 = path.join(os.tmpdir(), "enrwait_ws_turn2"), b = 1000000;
  EW.markTurnStart(ws2, b + 1000); EW.markTurnEnd(ws2, b + 6000); EW.markTurnStart(ws2, b + 10000); EW.markTurnEnd(ws2, b + 14000);
  const cuts2 = EW.turnCutsFor(ws2, b + 15000);
  const add2 = EW.piecesForTick({ since: new Date(b).toISOString() }, b, b + 15000, cuts2).add;
  ok(cuts2.length === 2 && EW.spansTotal(add2) === 6000, "15초 안 턴 두 번([1,6]·[10,14])을 모두 빼서 6초만 보탬");
  // 끝 기록 없이 새 턴이 시작되면 앞 턴은 새 시작까지 진행 중이었던 구간으로 남음
  const ws3 = path.join(os.tmpdir(), "enrwait_ws_turn3");
  EW.markTurnStart(ws3, b); EW.markTurnStart(ws3, b + 8000);
  const cuts3 = EW.turnCutsFor(ws3, b + 9000);
  ok(cuts3.some((x) => x[0] === b && x[1] === b + 8000) && cuts3.some((x) => x[0] === b + 8000 && x[1] === b + 9000), "끝 기록 없는 앞 턴=[앞 시작, 새 시작] · 지금 턴=[새 시작, 지금]");
  for (let i = 0; i < EW.TURN_KEEP + 5; i++) { EW.markTurnStart(ws3, b + 20000 + i * 10); EW.markTurnEnd(ws3, b + 20005 + i * 10); }
  ok(EW.turnCutsFor(ws3, b + 30000).length === EW.TURN_KEEP, "남겨 두는 끝난 턴은 최근 " + EW.TURN_KEEP + "개까지");
}

console.log("[6b] 정리 조건 — 작업 단계 도달이 확인된 결과만(구현 검증 1회차 f-7fae2850)");
{
  const repo = mkRepo("e"), ws = path.join(os.tmpdir(), "enrwait_ws_e");
  writeStart(repo, ws, { reason: "queue-stale", since: new Date(Date.now() - 2 * HOUR).toISOString(), ws, mark: "none", sid: "s5", scope: "start", issued: false, alertId: "enrich-parked-y-" + ME.labelKeyOf(ws) + "-start-s5", waiting: true, runs: 2, lastAt: new Date().toISOString(), aliveSpans: [[0, HOUR]], foldedMs: 0, openWaitMs: HOUR });
  EW.markTurnStart(ws, Date.now() - 1000); // [묶음 C] 진행 중인 턴=바로 경보
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "queue-stale" });
  ok(openParked(ws).length === 1, "승격된 기다림 경보 1건");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "carry-write" });
  ok(startRec(repo, ws).st === "ok" && openParked(ws).length === 1, "이월 기록 쓰기 실패 noop 은 기다림 기록·경보를 닫지 않음");
  ok(EW.reachedJobStage({ outcome: "noop", reason: "input-doc-only" }) && EW.reachedJobStage({ outcome: "noop", reason: "parked" }) && EW.reachedJobStage({ outcome: "settled" }) && !EW.reachedJobStage({ outcome: "noop", reason: "carry-write" }) && !EW.reachedJobStage({ outcome: "noop", reason: "unknown-new" }), "작업 단계 도달 판정: 문서만 바뀜·보류 확인·정리=예 · 이월 쓰기 실패·모르는 사유=아니오");
  ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "input-doc-only" });
  ok(startRec(repo, ws).st === "absent" && openParked(ws).length === 0, "문서만 바뀜(입력 확인)으로 끝나면 정리");
}

console.log("[7] 턴 끝 훅(verify-guard) — 막지 않고 끝나면 실제로 끝 시각을 남김");
{
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "enrwait_vg_"));
  EW.markTurnStart(ws, Date.now() - 5000);
  const r = spawnSync(process.execPath, [path.join(ROOT, "bridge", "verify-guard.js")], { input: JSON.stringify({ cwd: ws, session_id: "t" }), env: { ...process.env, CODEX_BRIDGE_HOME: home, CLAUDE_PROJECT_DIR: ws }, encoding: "utf8", timeout: 60000 });
  const t = EW.readTurn(ws);
  ok(r.status === 0 && t && t.start && t.end, "기록 경로 없이 통과하는 출구에서도 턴 끝 기록");
  const vg = fs.readFileSync(path.join(ROOT, "bridge", "verify-guard.js"), "utf8");
  ok(vg.includes('"decision"\\s*:\\s*"block"') && vg.includes("if (!blocked9)"), "막는 출력이면 끝을 쓰지 않는 판정이 들어 있음");
  ok(fs.readFileSync(path.join(ROOT, "bridge", "contract-inject.js"), "utf8").includes('require("./enrich-wait.js").markTurnStart(ws, undefined, "claude:" + String(hook.session_id || process.env.CLAUDE_CODE_SESSION_ID || ""))') && vg.includes('markTurnEnd(ws, undefined, "claude:" + String(j.session_id || process.env.CLAUDE_CODE_SESSION_ID || ""))'), "대화 훅이 턴 시작을, 턴 끝 훅이 끝을 기록 — 둘 다 같은 세션 표시(owner)");
}

console.log("[7a] 턴 기록의 시작한 세션 결속 — 다른 세션의 종료는 지금 턴을 끝내지 않음(2026-11-09 Codex 검증 1회차 · 잠금 안에서 판정)");
{
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "enrwait_owner_"));
  const t0 = Date.now() - 10000;
  ok(EW.markTurnStart(ws, t0, "codex:A") === true && EW.readTurn(ws).owner === "codex:A", "세션 A 턴 시작(시작한 세션 기록)");
  ok(EW.markTurnStart(ws, t0 + 2000, "codex:B") === true, "그 사이 세션 B 턴 시작(A 의 끝나지 않은 턴은 구간으로 남음)");
  ok(EW.markTurnEnd(ws, t0 + 3000, "codex:A") === false && !EW.readTurn(ws).end, "세션 A 의 늦은 종료 → B 의 턴을 끝내지 않음");
  const r9 = EW.readTurn(ws);
  ok(r9.recent.some((x) => x[0] === t0 && x[1] === t0 + 2000), "A 의 턴 구간은 B 시작 시각까지로 남아 시계에서 빠짐");
  ok(EW.markTurnEnd(ws, t0 + 4000, "codex:B") === true && EW.readTurn(ws).end && EW.readTurn(ws).owner === "codex:B", "B 자신의 종료 → 끝 기록(시작한 세션 유지)");
  ok(EW.markTurnStart(ws, t0 + 5000, "claude:C") === true && EW.markTurnEnd(ws, t0 + 6000, "codex:C") === false, "다른 구현 담당 종류(Claude↔Codex)의 종료도 남의 턴을 끝내지 않음");
  ok(EW.markTurnEnd(ws, t0 + 7000) === true, "세션 표시 없는 옛 호출은 종전처럼 끝 기록(호환)");
}

console.log("[7b] Codex 구현 담당 훅(codex-hook) — 질문=턴 시작 · 막지 않은 종료=턴 끝 · 막은 종료·다른 세션 종료=끝 아님(2026-11-09 묶음 A 남은 일)");
{
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "enrwait_cx_"));
  const SID = "019f0000-3333-7333-8444-955566677788";
  const rollout = path.join(home, "rollout-enrwait-cx.jsonl");
  fs.writeFileSync(rollout, JSON.stringify({ type: "session_meta", timestamp: new Date(Date.now() - 60000).toISOString(), payload: { id: SID, source: "vscode", thread_source: "user" } }) + "\n", "utf8");
  const CLx = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const setMode = (vm) => CLx.patchContractFields(ws, "ko", { harnessMode: "codex-codex", codexVerifyMode: vm, scoutMode: "off" });
  const env = { ...process.env, CODEX_BRIDGE_HOME: home }; delete env.CLAUDE_PROJECT_DIR;
  const run = (ev, extra, sid) => spawnSync(process.execPath, [path.join(ROOT, "bridge", "codex-hook.js")], { input: JSON.stringify(Object.assign({ hook_event_name: ev, session_id: sid || SID, cwd: ws, transcript_path: rollout }, extra || {})), encoding: "utf8", timeout: 60000, env, windowsHide: true });
  ok(setMode("off"), "(준비) 코덱스-코덱스 · 검증 끔");
  run("UserPromptSubmit", { turn_id: "t-1", prompt: "구현 시작" });
  let t = EW.readTurn(ws);
  ok(t && t.start && !t.end, "구현 담당 질문 → 턴 시작 기록(끝 없음)");
  const s1 = run("Stop", { turn_id: "t-1", permission_mode: "default" });
  t = EW.readTurn(ws);
  ok(!/"decision":"block"/.test(s1.stdout) && t && t.end, "막지 않은 구현 담당 종료 → 턴 끝 기록");
  // 막은 종료 — 검증 켜짐 + 통과 증명 없음
  ok(setMode("always"), "(준비) 검증 켬");
  run("UserPromptSubmit", { turn_id: "t-2", prompt: "계속" });
  const s2 = run("Stop", { turn_id: "t-2", permission_mode: "default" });
  t = EW.readTurn(ws);
  ok(/"decision":"block"/.test(s2.stdout) && t && t.start && !t.end, "막은 종료(검증 필요) → 턴 끝 아님(턴 진행 중 그대로)");
  // 다른 세션의 종료(검증 실행 등) — 구현 턴을 끝내지 않음
  setMode("off");
  const s3 = run("Stop", { turn_id: "x-1", permission_mode: "default" }, "019f0000-4444-7444-8555-966677788899");
  t = EW.readTurn(ws);
  ok(!/"decision":"block"/.test(s3.stdout) && t && !t.end, "구현 담당이 아닌 세션의 종료 → 턴 끝 아님");
  const ch = fs.readFileSync(path.join(ROOT, "bridge", "codex-hook.js"), "utf8");
  ok(ch.includes('if(implStop&&!stopBlocked){ try{require("./enrich-wait.js").markTurnEnd(ws,undefined,"codex:"+String(sid));}') && ch.includes('stopBlocked = true; // [AUTO-LIVENESS') && ch.includes('markTurnStart(ws, undefined, "codex:" + String(sid))'), "배선: 막기 출구 한 곳이 '막음'을 표시하고, 구현 담당 종료만 자기 세션의 턴 끝을 씀");
}

console.log("[8] 통계 — 실행 단위 사유 · 문서만 바뀜 사유 코드");
{
  const MS = require(path.join(ROOT, "out", "map-stats.js"));
  const rk = "a1b2c3d4e5f60718", now = Date.now();
  const rows = [];
  const add = (i, outcome, reasonCode) => { const id = "00000000-0000-4000-8000-" + String(i).padStart(12, "0"); const ts = new Date(now - 1000 * (100 - i)).toISOString();
    const mapId = "c4130966-4c75-41a1-8cd7-c19d5b5e9acd";
    rows.push({ schema: "map-automation-v1", event: "enrich-start", ts, repoKey: rk, runId: id, jobKey: null, jobRunId: null, mapId, mode: "precision", trigger: "tick" });
    rows.push({ schema: "map-automation-v1", event: "enrich-run-terminal", ts, repoKey: rk, runId: id, mapId, mode: "precision", trigger: "tick", outcome, reasonCode, provider: null }); };
  add(1, "noop", "queue-stale"); add(2, "noop", "queue-stale"); add(3, "parked", "map-unavailable"); add(4, "noop", "input-doc-only"); add(5, "noop", "already-enriched");
  const st = MS.computeMapAutomationStats(rows.map((r) => JSON.stringify(r)).join("\n"), now, rk, { state: "absent" });
  ok(st.runReasons["queue-stale"] === 2 && st.runReasons["map-unavailable"] === 1 && st.runReasons["input-doc-only"] === 1 && st.runReasons["already-enriched"] === 1, "실행 단위 사유를 셈(대기표 기다림 2 · 지도 잠금 1 · 문서만 바뀜 1 · 이미 최신 1)");
  ok(Object.keys(st.noopByReason).length === 0, "작업 단위 사유 줄은 종전대로(작업 기록 없는 실행은 안 셈)");
  const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  ok(me.includes('if (r === "input-doc-only") return "input-doc-only";') && me.includes('if (r === "carry-write") return "state-write-failed";'), "실행기 사유 대응: 문서만 바뀜·이월 쓰기 실패가 '사유 모름'으로 떨어지지 않음");
}

console.log("[9] 화면 — 예정 판정·카드·0회인 이유·할 일 (빌드된 확장)");
{
  const ext = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const start = ext.indexOf("function enrichAlertActFromView(");
  let i = ext.indexOf("{", start), depth = 0, end = -1;
  for (; i < ext.length; i++) { if (ext[i] === "{") depth++; else if (ext[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } } }
  const act = new Function(ext.slice(start, end) + "\nreturn enrichAlertActFromView;")();
  const base = { consentSt: "ok", job: { phase: "parked" }, humanAction: null };
  ok(act({ ...base }) === "scheduled", "보류 · 사람 몫 아님 · 앞 단계 멈춤 없음=예정 안내(종전)");
  ok(act({ ...base, stop: { reason: "map-lock" } }) === true, "앞 단계 즉시 장애(잠금)면 예정이 아니라 경고");
  ok(act({ ...base, stop: { reason: "queue-stale", waiting: true, issued: false } }) === "scheduled", "1시간 전 기다림=예정 안내 유지");
  ok(act({ ...base, stop: { reason: "queue-stale", waiting: true, issued: true } }) === true, "1시간 넘은 기다림=경고");
  ok(ext.includes("자동 보강: 대기표 기다림") && ext.includes("1시간 넘게 결과가 없어요") && ext.includes("마지막 반영: "), "지도 카드 기다림 줄(1시간 전 · 1시간 넘음 · 마지막 반영)");
  ok(ext.includes("(en9.job.applied||0)>0?T(\"마지막 반영: \"+lfT9+\" · 적용 \"") && ext.includes("마지막 작업 끝: ") && ext.includes("(반영 0건)"), "반영 0건으로 끝난 작업 시각은 '마지막 반영'이 아니라 '마지막 작업 끝(반영 0건)'(구현 검증 1회차 f-168625ad) · 반영이 있으면 적용 건수도(목업)");
  ok(ext.includes("자동 보강이 지금 '대기표 기다림' 중이에요") && ext.includes("자동 보강 결과 없음 1시간+"), "0회인 이유 · 개요 할 일 항목");
  ok(ext.includes("결과 없이 끝난 실행") && ext.includes("입력을 확인하고 할 일이 없었던 실행") && !ext.includes("대기표가 교체됨"), "통계 줄 나눔 · '대기표가 교체됨' 표기 없어짐");
  ok(ext.includes("enrichAliveTickExt(ws);") && ext.includes("sw9.waiting === true") && ext.includes("MB9.maybeSpawnBootstrap(ws, lang, undefined, \"window\")"), "정기 처리의 기다림 시계·자동 깨우기 배선(시작 주체=확장 창 — C-5)");
}

console.log("[9b] 목업 대조 고침(2026-11-09) — 기다림 줄을 제목+설명 줄로 · 기다림 뒤 지도 준비가 다시 돌았는지 · 원인 줄");
{
  const ext = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  ok(ext.includes("wl9={ warn: en9.stop.issued===true||en9.stop.due===true, lines: [] };") && ext.includes("wb9.className=\"mpline\"; wb9.id=\"enrichWaitWarn\";") && ext.includes("wh9.textContent=msg; wb9.appendChild(wh9);"), "기다림=제목 한 줄 + 설명 줄 · 1시간 넘으면 노란 경고 상자");
  ok(!ext.includes("+T(\" (지도 준비가 새 대기표를 써 주기를 기다려요)\"") && ext.includes("var why9=T(\"지도 준비가 새 대기표를 써 주기를 기다려요\""), "기다리는 대상은 제목 괄호가 아니라 설명 줄로");
  ok(ext.includes("기다림 뒤 지도 준비가 다시 돌았어요(") && ext.includes("지도 준비가 돌고 있어요(") && ext.includes("prep: enrichWaitPrepView(repo9, String(st9.since || \"\"))"), "기다림 뒤 지도 준비가 다시 돌았는지(돌고 있는지) — 화면 자료 배선");
  ok(ext.includes("if(d.mapPrep) wl9.lines.push(T(\"원인: 지도 준비가 멈춰 새 대기표를 못 써요"), "지도 준비가 멈췄으면 원인 줄(버튼은 위 '지도 준비 멈춤' 상자)");
  ok(ext.includes("el:\"#enrichWaitWarn\", elAlt:\"#vsMapFold\""), "개요 '이동'=기다림 경고 상자로");
  ok(ext.includes("T(\" · 대기표 기다림 중\"+(pwT9?\"(\"+pwT9+\"부터)\":\"\")") && ext.includes("끝나고 있어요\"+(pwT9?\"(\"+pwT9+\"부터 결과 없음)\":\"\")"), "보류 줄의 기다림 표기에 시작 시각(목업 3번)");
  // 판독 함수를 실제로 실행 — 가짜 브릿지 폴더의 지도 준비 상태 파일로
  const s0 = ext.indexOf("function enrichWaitPrepView(");
  let i0 = ext.indexOf("{", s0), dep = 0, e0 = -1;
  for (; i0 < ext.length; i0++) { if (ext[i0] === "{") dep++; else if (ext[i0] === "}") { dep--; if (dep === 0) { e0 = i0 + 1; break; } } }
  const br = fs.mkdtempSync(path.join(os.tmpdir(), "enrwait_br_"));
  const rsF = path.join(br, "rs.json");
  fs.writeFileSync(path.join(br, "map-bootstrap.js"), "module.exports={rsFileFor:()=>" + JSON.stringify(rsF) + ",pidState:(p)=>p===4242?\"alive\":\"dead\"};");
  const prepOf = new Function("require", "path", "fs", "BRIDGE_DIR", ext.slice(s0, e0) + "\nreturn enrichWaitPrepView;")(require, path, fs, br);
  const since = "2026-11-08T05:20:00.000Z";
  ok(prepOf("R", since) === null, "상태 파일 없음=없음");
  fs.writeFileSync(rsF, JSON.stringify({ phase: "done", startedAt: "2026-11-08T05:25:00.000Z", doneAt: "2026-11-08T05:26:00.000Z" }));
  const a = prepOf("R", since);
  ok(a && a.at === "2026-11-08T05:25:00.000Z" && a.running === false, "기다림 뒤에 시작해 끝난 지도 준비=다시 돌았음");
  fs.writeFileSync(rsF, JSON.stringify({ phase: "done", startedAt: "2026-11-08T05:10:00.000Z", doneAt: "2026-11-08T05:11:00.000Z" }));
  ok(prepOf("R", since) === null, "기다림 전에 돈 지도 준비는 말하지 않음");
  fs.writeFileSync(rsF, JSON.stringify({ phase: "running", pid: 4242, startedAt: "2026-11-08T05:30:00.000Z" }));
  const b = prepOf("R", since);
  ok(b && b.running === true, "살아 있는 실행=돌고 있음");
  fs.writeFileSync(rsF, JSON.stringify({ phase: "running", pid: 9999, startedAt: "2026-11-08T05:30:00.000Z" }));
  const c = prepOf("R", since);
  ok(c && c.running === false, "죽은 실행은 '돌고 있음'이 아님(시작은 했음)");
  // [AUTO-LIVENESS §8-0 C-5] 시작 주체 — 상태 기록 by(정해진 네 값만 · 옛 기록·모르는 값은 null)
  for (const by of ["hook", "window", "button", "cli"]) { fs.writeFileSync(rsF, JSON.stringify({ phase: "done", startedAt: "2026-11-08T05:25:00.000Z", by })); ok(prepOf("R", since).by === by, "시작 주체 " + by + " 를 그대로 넘김"); }
  fs.writeFileSync(rsF, JSON.stringify({ phase: "done", startedAt: "2026-11-08T05:25:00.000Z", by: "evil<script>" }));
  ok(prepOf("R", since).by === null, "모르는 시작 주체는 null(화면이 '누가'를 말하지 않음)");
  fs.writeFileSync(rsF, JSON.stringify({ phase: "done", startedAt: "2026-11-08T05:25:00.000Z" }));
  ok(prepOf("R", since).by === null, "옛 기록(시작 주체 없음)=null");
  ok(prepOf("R", "") === null && prepOf("R", "x") === null, "기다림 시작 시각을 못 읽으면 없음");
  fs.writeFileSync(rsF, "{깨짐");
  ok(prepOf("R", since) === null, "손상된 상태 파일=없음(화면 줄 생략)");
  try { fs.rmSync(br, { recursive: true, force: true }); } catch { /* 정리 실패 무해 */ }
  // [C-5] 화면 줄 — 누가 깨웠는지(그리기 코드를 실제로 실행)
  {
    const s1 = ext.indexOf("var byW9=");
    const e1 = ext.indexOf("wl9.lines.push(why9);", s1);
    ok(s1 > 0 && e1 > s1, "(전제) 기다림 설명 줄 그리기 코드를 찾음");
    const line = (pr, lang) => new Function("pr9", "prT9", "T", "var why9='W';" + ext.slice(s1, e1) + "\nreturn why9;")(pr, pr ? "05:25" : "", (ko, en) => (lang === "en" ? en : ko));
    ok(line({ by: "hook", running: false }) === "W · 기다림 뒤 하네스가 지도 준비를 깨웠어요(05:25 · 대화 훅)", "대화 훅이 깨움 — 목업 '하네스가 지도 준비를 깨웠어요(시각)'");
    ok(line({ by: "window", running: false }) === "W · 기다림 뒤 하네스가 지도 준비를 깨웠어요(05:25 · 확장 창)", "확장 창의 자동 깨우기");
    ok(line({ by: "button", running: false }) === "W · 기다림 뒤 지도 준비를 단추로 다시 시도했어요(05:25)" && line({ by: "cli", running: false }) === "W · 기다림 뒤 지도 준비를 직접 실행했어요(05:25)", "단추·직접 실행은 하네스가 깨웠다고 하지 않음");
    ok(line({ by: null, running: false }) === "W · 기다림 뒤 지도 준비가 다시 돌았어요(05:25)", "시작 주체 기록이 없으면(옛 기록) 시각만 — 단정하지 않음");
    ok(line({ by: "window", running: true }) === "W · 지도 준비가 돌고 있어요(05:25 시작 · 하네스가 깨움 — 확장 창)" && line({ by: null, running: true }) === "W · 지도 준비가 돌고 있어요(05:25 시작)", "돌고 있을 때도 누가 시작했는지");
    ok(line({ by: "hook", running: false }, "en") === "W · the harness woke map preparation after the wait began (05:25 · chat hook)", "영문 짝");
  }
  // [C-5] 시작 주체를 넘기는 배선(지도 준비 모듈 · 직접 실행 · 단추)
  {
    const mb = fs.readFileSync(path.join(ROOT, "bridge", "map-bootstrap.js"), "utf8").replace(/\r\n?/g, "\n");
    const MB = require(path.join(ROOT, "bridge", "map-bootstrap.js"));
    ok(JSON.stringify(MB.BY_KINDS) === JSON.stringify(["hook", "window", "button", "cli"]), "시작 주체는 네 값");
    ok(/\[__filename, "run", sig\.repo, \.\.\.\(byOf\(by\) \? \["--by", by\] : \[\]\)\]/.test(mb) && /const r = maybeSpawnBootstrap\(ws, undefined, undefined, "hook"\);/.test(mb), "훅 진입=hook · 떨어진 실행에 --by 로 넘김");
    ok(/attempts: 1, \.\.\.\(byOf\(by\) \? \{ by \} : \{\}\) \};/.test(mb) && /const bi = process\.argv\.indexOf\("--by"\); process\.exit\(runChild\(repo, false, bi > 0 \? process\.argv\[bi \+ 1\] : null\)\);/.test(mb), "상태 기록 by 칸 · 명령줄 --by 판독(모르는 값은 byOf 가 버림)");
    const rt = fs.readFileSync(path.join(ROOT, "bridge", "map-runtime.js"), "utf8");
    ok(rt.includes("MB.runChild(repo, true, process.env.CODEX_PEEK_BOOTSTRAP_BY === \"button\" ? \"button\" : \"cli\")"), "직접 실행=cli · 단추가 띄운 실행=button");
    const extS = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
    ok((extS.split("MB9.maybeSpawnBootstrap(ws, lang, undefined, \"window\")").length - 1) === 2 && extS.includes("mb.maybeSpawnBootstrap(ws, slot, expectRepo, \"button\")") && extS.includes("CODEX_PEEK_BOOTSTRAP_BY: \"button\""), "확장: 자동 깨우기 둘=window · 만들기 단추·다시 시도 단추=button");
  }
}

console.log("[10] 배포 목록 세 곳");
{
  const inst = fs.readFileSync(path.join(ROOT, "install.js"), "utf8"), hs = fs.readFileSync(path.join(ROOT, "src", "hook-setup.ts"), "utf8"), mc = fs.readFileSync(path.join(ROOT, "bridge", "map-cutover.js"), "utf8");
  ok(inst.includes('"enrich-wait.js"') && hs.includes('"enrich-wait.js"') && mc.includes('"enrich-wait.js"') && fs.existsSync(path.join(ROOT, "bridge", "enrich-wait.js")), "새 파일이 설치기·훅 설치·자동 전환 점검 목록에 모두 있음");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* 무해 */ }
process.exit(fail ? 1 : 0);
