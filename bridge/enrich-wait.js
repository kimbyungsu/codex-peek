/*
 * 자동 보강 '기다림' 감시(설계 docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §3·§4 — 2026-11-08 사용자 결정 L-1).
 * 실행기가 작업 단계에 닿지 못하고 '기다림'(대기표가 지도와 안 맞음 — 지도 준비가 새 대기표를 써 주기를 기다림)으로 끝나면
 * 그 사실을 멈춤 기록의 시작 단계 칸에 '기다림'으로 남기고, 창이 열려 있고 구현 턴이 없던 시간만 쌓아(구간 합치기)
 * 1시간 + 실행 3번이 되면 노란 경고로 올린다. 이 파일은 판정·계산(순수)과 턴 기록 파일만 맡는다 — 멈춤 기록의
 * 잠금·쓰기·경보는 map-enrich.js 가 이 함수들을 불러 한 잠금 안에서 한다.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const CL = require(path.join(__dirname, "contract-lib.js"));

// 기다림으로 보는 실행 결과(결과 아님 · 1시간 유예). 잠금 같은 즉시 장애는 지금처럼 park 경로가 바로 알린다.
const WAIT_REASONS = new Set(["queue-stale"]);
const PROMOTE_MS = 60 * 60 * 1000; // L-1: 1시간(사용자 결정)
const PROMOTE_RUNS = 3; // L-1: 실행 3번 이상(사용자 결정)
const GAP_CAP_MS = 60 * 1000; // 창의 직전 처리와 이보다 멀면 그 틈은 꺼져 있던 시간(정기 처리 15초의 4배 — 구현 기본값)
const SPAN_CAP = 64; // 합친 구간 목록 상한 — 넘으면 오래된 칸의 길이만 foldedMs 로 접는다

function isWaitResult(result) { return !!(result && result.outcome === "noop" && WAIT_REASONS.has(String(result.reason || ""))); }

// 구간 [s,e] 목록을 겹침·맞닿음 기준으로 합친다(입력 불변 · 시작 순 정렬 결과).
function mergeSpans(spans) {
  const xs = (Array.isArray(spans) ? spans : []).filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] > x[0]).map((x) => [x[0], x[1]]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of xs) { const last = out[out.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else out.push(x); }
  return out;
}
// 구간 [s,e] 에서 빼야 할 구간들(턴 진행)을 뺀 조각들.
function subtractSpans(span, cuts) {
  let pieces = [[span[0], span[1]]];
  for (const c of mergeSpans(cuts)) {
    const next = [];
    for (const p of pieces) {
      if (c[1] <= p[0] || c[0] >= p[1]) { next.push(p); continue; }
      if (c[0] > p[0]) next.push([p[0], c[0]]);
      if (c[1] < p[1]) next.push([c[1], p[1]]);
    }
    pieces = next;
  }
  return pieces.filter((p) => p[1] > p[0]);
}
const spansTotal = (spans) => (spans || []).reduce((n, x) => n + (x[1] - x[0]), 0);

// 창 하나의 정기 처리 한 번이 기다림 기록에 보탤 조각을 계산한다(순수).
// rec: 기다림 기록(sinceMs 필요) · prevTick: 이 창의 직전 처리 시각(창 메모리 — 창을 다시 열면 없음) · now · turns: 턴 진행 구간 [[시작, 끝(진행 중이면 now)]]
// 반환 { add: 보탤 조각들 } — 창의 첫 처리(prevTick 없음)·긴 틈(> GAP_CAP_MS)은 보태지 않는다.
function piecesForTick(rec, prevTick, now, turns) {
  if (!Number.isFinite(prevTick) || !Number.isFinite(now) || now <= prevTick) return { add: [] };
  if (now - prevTick > GAP_CAP_MS) return { add: [] };
  const since = Date.parse((rec && rec.since) || "");
  const from = Number.isFinite(since) ? Math.max(prevTick, since) : prevTick;
  if (now <= from) return { add: [] };
  return { add: subtractSpans([from, now], turns || []) };
}
// 기다림 기록에 조각을 보태고 합친 뒤 상한을 넘는 오래된 칸을 접는다. 반환=새 기록(입력 불변).
function addPieces(rec, pieces) {
  const merged = mergeSpans([].concat(rec.aliveSpans || [], pieces || []));
  let folded = Number(rec.foldedMs) || 0;
  while (merged.length > SPAN_CAP) { const x = merged.shift(); folded += x[1] - x[0]; }
  return { ...rec, aliveSpans: merged, foldedMs: folded, openWaitMs: folded + spansTotal(merged) };
}
function shouldPromote(rec) { return !!(rec && rec.waiting === true && rec.issued !== true && (Number(rec.openWaitMs) || 0) >= PROMOTE_MS && (Number(rec.runs) || 0) >= PROMOTE_RUNS); }

// ── 턴 기록(구현 턴 진행 구간) — 대화 훅이 턴 시작, 턴 끝 훅이 막지 않고 통과시킬 때 끝을 쓴다 ─────────
const TURN_DIR = path.join(CL.BRIDGE_DIR, "turn-state");
const turnFileFor = (ws) => path.join(TURN_DIR, CL.wsKeyFor(ws) + ".json");
function readTurn(ws) {
  try { const o = JSON.parse(fs.readFileSync(turnFileFor(ws), "utf8")); return o && typeof o === "object" ? o : null; } catch { return null; }
}
function writeTurn(ws, o) { try { fs.mkdirSync(TURN_DIR, { recursive: true }); return !!CL.atomicWrite(turnFileFor(ws), JSON.stringify({ schema: "turn-state-v1", ...o })); } catch { return false; } }
// 끝난 턴 구간은 최근 것부터 TURN_KEEP 개까지 recent 에 남긴다 — 정기 처리 사이(15초)에 턴이 여러 번 지나가도 앞 턴까지 빠짐없이 뺀다
// (구현 검증 1회차 f-63406cb5: 마지막 턴 하나만 남겨 15초 안 두 턴이면 앞 턴 시간이 기다림으로 합산됐다 — 6초가 11초).
const TURN_KEEP = 20;
const validSpan = (x) => Array.isArray(x) && x.length === 2 && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] > x[0];
const keepRecent = (xs) => (xs || []).filter(validSpan).slice(-TURN_KEEP);
// 턴 기록은 '누가 시작했나'(owner — "claude:<세션>" · "codex:<세션>")를 함께 남기고, 판독·판정·쓰기를 한 잠금 안에서 한다 —
// 앞 세션의 종료가 그 사이 시작된 다른 세션의 턴을 끝내지 못하게(2026-11-09 Codex 검증 1회차: 역할 확인과 끝 기록 사이에 새 세션이 턴을 시작하면 그 턴이 닫혔음).
// owner 를 주지 않는 호출·owner 없는 옛 기록은 종전처럼 동작한다(호환).
function withTurnLock(ws, fn) {
  try { fs.mkdirSync(TURN_DIR, { recursive: true }); } catch { /* 아래 잠금이 실패 판정 */ }
  const r = CL.withFileLockStrict(turnFileFor(ws) + ".lock", fn);
  return !!(r && r.ok && r.result);
}
// 턴 시작 — 끝 기록 없이 남은 앞 턴(강제 종료·다른 세션 등)은 새 시작 시각까지 진행 중이었던 구간으로 남긴다(그 사이 시계는 멈춰 있었던 쪽 — 설계 §7 '늦는 쪽')
function markTurnStart(ws, nowMs, owner) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  return withTurnLock(ws, () => {
    const cur = readTurn(ws) || {};
    const recent = keepRecent(cur.recent);
    const s0 = Date.parse(cur.start || "");
    if (Number.isFinite(s0) && !cur.end && t > s0) recent.push([s0, t]);
    return writeTurn(ws, { start: new Date(t).toISOString(), end: null, recent: keepRecent(recent), ...(owner ? { owner: String(owner) } : {}) });
  });
}
function markTurnEnd(ws, nowMs, owner) {
  const t = Number.isFinite(nowMs) ? nowMs : Date.now();
  return withTurnLock(ws, () => {
    const cur = readTurn(ws);
    if (!cur || !cur.start || cur.end) return false; // 시작 기록이 없거나 이미 끝남=손대지 않음
    if (owner && cur.owner && cur.owner !== String(owner)) return false; // 다른 세션이 시작한 턴은 끝내지 않음
    const s = Date.parse(cur.start);
    const recent = keepRecent(cur.recent);
    if (Number.isFinite(s) && t > s) recent.push([s, t]);
    return writeTurn(ws, { start: cur.start, end: new Date(t).toISOString(), recent: keepRecent(recent), ...(cur.owner ? { owner: cur.owner } : {}) });
  });
}
// 빼야 할 턴 구간들 — 남겨 둔 끝난 턴 전부 + 진행 중인 턴이면 [시작, now]
function turnCutsFor(ws, nowMs) {
  const cur = readTurn(ws);
  if (!cur) return [];
  const cuts = keepRecent(cur.recent);
  const s = Date.parse(cur.start || "");
  if (Number.isFinite(s) && !cur.end && Number.isFinite(nowMs) && nowMs > s) cuts.push([s, nowMs]);
  else if (Number.isFinite(s) && cur.end && !cuts.some((x) => x[0] === s)) { const e = Date.parse(cur.end); if (Number.isFinite(e) && e > s) cuts.push([s, e]); } // 옛 형식(recent 없음) 호환
  return cuts;
}

// 작업 단계에 닿은 것이 확인된 '할 일 없음' 사유 — 이것과 적용·정리 결과만 멈춤·기다림을 정리한다(구현 검증 1회차 f-7fae2850:
// 이월 기록 쓰기 실패(carry-write)처럼 결과도 확인된 할 일 없음도 아닌 noop 이 기다림 기록과 경보를 닫았다). 그 밖 noop 은 정리도 기다림 기록도 하지 않는다.
const REACHED_NOOP_REASONS = new Set(["already-enriched", "already-processed", "input-doc-only", "parked", "deferred-retry", "legacy-deferred-retry"]);
function reachedJobStage(result) {
  if (!result) return false;
  const oc = String(result.outcome || "");
  if (oc === "applied" || oc === "settled") return true;
  return oc === "noop" && REACHED_NOOP_REASONS.has(String(result.reason || ""));
}
module.exports = { REACHED_NOOP_REASONS, reachedJobStage, TURN_KEEP, WAIT_REASONS, PROMOTE_MS, PROMOTE_RUNS, GAP_CAP_MS, SPAN_CAP, isWaitResult, mergeSpans, subtractSpans, spansTotal, piecesForTick, addPieces, shouldPromote, TURN_DIR, turnFileFor, readTurn, markTurnStart, markTurnEnd, turnCutsFor };
