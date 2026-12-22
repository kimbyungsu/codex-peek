#!/usr/bin/env node
"use strict";
// Codex↔Codex 구현 역할 라이프사이클 훅. Codex 공식 SessionStart/UserPromptSubmit/PostToolUse/Stop 이벤트를 받아
// Claude 훅과 같은 계약·검증·3트랙 원칙을 적용한다. 다른 운용 모드/다른 역할 세션에서는 즉시 무동작.
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const crypto = require("crypto");
// Comparable across hook processes and captured by Node before this module (or any cleanup/config
// I/O) runs. It closes ordering gaps even if an older process is delayed during module startup.
const HOOK_STARTED_AT = require("perf_hooks").performance.timeOrigin;
const {
  BRIDGE_DIR, loadContract, loadLang, implementerRuleBlocks, buildVerifyDirective, buildScoutDirective, appendIntegrityEvent, readIntegrityEvents, supersedeIntegrity,
  registerCodexImplementer, codexImplementerSnapshot, codexRoleRevision, writeCodexActive, readCodexActive, atomicWrite, writePhase, resolveScoutRepo, scoutMapStatus,
  scoutHealthLine, maybeCleanupState, configWs, readImplementerRecordLocked, durableProofGate, readCodexTurnStrict, contractReadState,
  patchContractFields, activeAskJobFor, phaseBusy, contractLockIssue, withRoleLock, implementerRecordOf, validLinksShape, scoutArmView,
  verifyCampaignProgress, effectiveVerifyBudget, writeConstraintTurnSnapshot, finishCampaign, settleReverified,
  wsKeyFor, previewGateDecision, implementerEnvelopeInject, constraintRepoKeyFor, readResidual, addResidual, removeResidualItems, residualPending, judgeRequiredPending,
  implementerEnvelopeInjectParts, codexStaticParts, codexDeliveryPlan, codexDeliveryStatusLine, readCodexDirectiveReset, recordCodexDirective, applyClaudeTurnBudget, buildVerifyDirectiveSlim, claudeStaticBlock, normCodexVerifyProfile,
  effectiveRuleCheck, ruleCheckSame, ruleCheckRecord, ruleCheckFp8, ruleCheckVerdict, ruleCheckInstruction, appendRuleCheckRow, writeCodexRuleCheck, latestRuleCheckRow,
} = require("./contract-lib.js");
const { capHandoffInstruction, capHandoffContext, lastCodexAssistantText, stopCloseoutCheck } = require("./verify-cap-handoff.js");

const TURN_DIR = path.join(BRIDGE_DIR, "codex-turns");
const ATTEMPT_DIR = path.join(BRIDGE_DIR, "codex-verify-attempts");
// [4b-2 §4-③] Codex PreToolUse 실측 표식·미호출 불신 플래그 — '미호출=중단'의 재료.
// marker=세션별(PreToolUse가 실제 발화했다는 증거) / distrust=ws별(사후 훅이 사전 표식 없이 관측된 실측 —
// Codex가 새 훅(PreToolUse)을 신뢰 미승인 등으로 안 부르는 상태). distrust는 PreToolUse 실측 시 자동 해제.
const PRETOOL_DIR = path.join(BRIDGE_DIR, "codex-pretool");
const PRETOOL_ATTEMPT_DIR = path.join(BRIDGE_DIR, "codex-pretool-attempts"); // [작업 전 관문 미호출 중단 · 2026-10-09 실사고] 차례당 중단 안내 횟수(무한 반복 차단)
// 표식=호출별 파일(sid+tool_use_id — 2차 확인검증 blocker: 턴 결속만으로는 같은 턴의 두 번째 호출에서 사전
// 관문 누락이 가려짐). id 미제공 플랫폼=세션 공용 파일로 축퇴하되 아래 '소비' 규칙이 호출 짝(사전 1회=사후
// 1회)을 여전히 강제한다.
function pretoolMarkerFile(sid, toolUseId) { return path.join(PRETOOL_DIR, safe(sid) + (toolUseId ? "-" + safe(String(toolUseId)) : "") + ".json"); }
function pretoolDistrustFileFor(ws) { return path.join(PRETOOL_DIR, "distrust-" + wsKeyFor(ws) + ".json"); }
// 사후 훅의 표식 관측: '이 호출(tool_use_id)·이 턴' 표식을 대조하고 성공 시 소비(삭제) — 표식 하나가 정확히
// 사후 하나만 보증(과거 호출·과거 턴 표식의 재사용 불가). 반환 true=사전 관문 실측 확인.
function pretoolObserveMarker(sid, j) {
  const f = pretoolMarkerFile(sid, String((j && j.tool_use_id) || ""));
  const mk = read(f);
  if (!mk || String(mk.turnId || "") !== String((j && j.turn_id) || "")) return false;
  try { fs.rmSync(f, { force: true }); } catch { /* 소비 실패=다음 관측이 재사용 위험 — 파일 시스템 오류는 국소 */ }
  return true;
}
const SCOUT_ATTEMPT_DIR = path.join(BRIDGE_DIR, "codex-scout-attempts");
const MAX_VERIFY_ATTEMPTS = 3, MAX_SCOUT_ATTEMPTS = 2, MAX_PRETOOL_HALT_BLOCKS = 1;
function safe(s) { return String(s || "").replace(/[^0-9a-zA-Z._-]/g, "_"); }
function stateFile(dir, sid) { return path.join(dir, safe(sid) + ".json"); }
function read(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }
function save(file, obj) { return atomicWrite(file, JSON.stringify(obj)); }
function t(ko, en) { return loadLang() === "en" ? en : ko; }
function jsonOut(obj) { process.stdout.write(JSON.stringify(obj)); }
function context(eventName, text) { if (text) jsonOut({ hookSpecificOutput: { hookEventName: eventName, additionalContext: text } }); }
// [§4-B Codex 구현자 쪽] 출력이 실제로 나간 뒤(stdout 콜백)에만 after(전달 기록) — 출력 실패=기록 없음=다음 턴 전문(Claude 훅 finalize와 같은 순서).
function contextThen(eventName, text, after) {
  if (!text) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext: text } }), (err) => { if (!err && typeof after === "function") { try { after(); } catch { /* 기록 실패=다음 턴 전문 */ } } });
}
// [2026-10-09 실사고 — 사용량 보호] 종료를 막으면 모델이 한 번 더 응답한다(매번 대화 전체를 다시 읽는 비용). 관문마다 따로 상한을 두면
// 새 관문·오류 경로가 생길 때마다 빠진다(실사고=상한 없는 중단 안내 126회) — 종료 막기 출구(block) 하나에 공통 안전장치를 둔다:
// 같은 차례에서 '그 사이 작업 없이 같은 사유'로 막는 반복은 MAX_IDLE_STOP_REPEATS 번까지만(첫 막기 포함 최대 1+그 수),
// 차례당 막기 총수는 MAX_STOP_BLOCKS_PER_TURN 번까지만. 상한에서는 막지 않고 이 차례를 미완으로 기록하고 빨간 경보를 남긴다
// (검증 통과로 바꾸지 않음 — 검증 관문의 기존 반복 상한과 같은 처리). '작업'=사후 훅이 기록한 마지막 도구 사용 시각(종료 때는 안 바뀜).
// 기록 실패는 막기를 유지한다(정상 저장장치 전제 — 일시적 쓰기 실패가 검증 없는 종료로 새지 않게): 횟수를 못 적었거나, 상한인데 경보를 못 남겼으면 이번엔 막고
// 다음 종료에서 다시 판단한다. 순서가 핵심(검증 2회차 blocker): '상한 도달'은 경보가 남은 뒤에만 함께 확정하고(capped·alerted 동시), 막기를 푸는 것도 그 뒤뿐이다 —
// 그래서 '경보 없이 종료가 풀린 상태'가 생기지 않아 앞 차례 경보를 다음 차례에 되살릴 장치가 필요 없다(훅 프로세스가 도중에 죽어 풀린 종료는 이 안전장치가 푼 것이 아니다).
// 경보 중복 방지: 차례 결속 식별자(세션·차례·첫 막기 시각)를 경보 장부(최근 50건만 보존)와 별도의 '보낸 경보' 표식 파일(식별자당 1개 · 절삭 없음) 양쪽에서 확인한다.
// 드문 예외: 경보를 장부에 쓴 직후 보낸 경보 표식을 쓰기 전에 훅이 중단되고, 같은 차례의 다음 종료 전에 다른 경보 50건이 쌓이면 같은 경보가 한 번 더 보일 수 있다 — 이미 확인한 사건이 새 경보로 다시 보이는 표시 문제이며 사용량·검증 판정·기록 귀속에는 영향 없음(검증 3회차 [주의] 수용).
const STOP_GUARD_DIR = path.join(BRIDGE_DIR, "codex-stop-guard");
const STOP_ALARM_SENT_DIR = path.join(BRIDGE_DIR, "codex-stop-alarms"); // 보낸 경보 표식(식별자당 파일 1개 — 장부 절삭과 무관한 중복 판정 근거)
const MAX_IDLE_STOP_REPEATS = 2, MAX_STOP_BLOCKS_PER_TURN = 40, STOP_GUARD_NO_TURN_RESET_MS = 30 * 60 * 1000;
let stopGuardCtx = null; // Stop 처리 중에만 { sid, ws, turnKey }
function stopActionStamp(sid) { const s = read(stateFile(TURN_DIR, sid)); return s && typeof s === "object" ? String(Number(s.lastActionAt) || 0) + ":" + String(s.turnId || "") : null; }
function stopCapAlarmId(sid, rec) { return "stop-block-loop-cap:" + crypto.createHash("sha1").update([String(sid), String(rec.turnKey || ""), String(rec.firstAt || 0)].join("|")).digest("hex").slice(0, 20); }
function stopAlarmSentFile(id) { return path.join(STOP_ALARM_SENT_DIR, safe(id) + ".json"); }
// 반환 true=경보가 남아 있음(이번에 남겼거나 이미 보냄)
function stopCapAlarm(sid, rec) {
  const id = stopCapAlarmId(sid, rec);
  if (fs.existsSync(stopAlarmSentFile(id))) return true;
  try { if (readIntegrityEvents().some((e) => e && e.id === id)) { try { fs.mkdirSync(STOP_ALARM_SENT_DIR, { recursive: true }); save(stopAlarmSentFile(id), { id, ts: new Date().toISOString() }); } catch { /* 표식 실패=장부가 근거 */ } return true; } } catch { /* 판독 실패=기록 시도 */ }
  let ok = false;
  try { ok = appendIntegrityEvent({ id, ts: new Date().toISOString(), session: sid, workspace: typeof rec.ws === "string" ? rec.ws : "", ...(rec.turnKey ? { campaignId: "cc:" + sid + ":" + rec.turnKey } : {}), kind: "stop-block-loop-cap", severity: "error", detail: t(rec.capKo, rec.capEn || rec.capKo), detailKo: rec.capKo, detailEn: rec.capEn || rec.capKo }) === true; } catch { ok = false; }
  if (ok) { try { fs.mkdirSync(STOP_ALARM_SENT_DIR, { recursive: true }); save(stopAlarmSentFile(id), { id, ts: new Date().toISOString() }); } catch { /* 표식 실패=차례 기록(alerted)·장부가 근거 */ } }
  return ok;
}
function stopGuardAllows(g, reason) {
  const f = stateFile(STOP_GUARD_DIR, g.sid);
  const now = Date.now(), key = String(g.turnKey || "");
  let o = read(f);
  if (!o || typeof o !== "object" || o.turnKey !== key || (!key && now - (Number(o.at) || 0) > STOP_GUARD_NO_TURN_RESET_MS)) o = { turnKey: key, firstAt: now, ws: typeof g.ws === "string" ? g.ws : "", total: 0, idle: 0, lastAct: null, lastReason: "", capped: false, alerted: false };
  const act = stopActionStamp(g.sid);
  const rh = crypto.createHash("sha1").update(String(reason)).digest("hex");
  o.idle = (Number(o.total) > 0 && o.lastAct === act && o.lastReason === rh) ? (Number(o.idle) || 0) + 1 : 0;
  o.total = (Number(o.total) || 0) + 1; o.lastAct = act; o.lastReason = rh; o.at = now;
  const over = o.idle > MAX_IDLE_STOP_REPEATS || o.total > MAX_STOP_BLOCKS_PER_TURN;
  let saved = false;
  try { fs.mkdirSync(STOP_GUARD_DIR, { recursive: true }); saved = save(f, o) === true; } catch { saved = false; }
  if (!saved) return true; // 횟수 기록 실패=막기 유지
  if (!over) return true;
  if (!o.alerted) {
    const whyKo = o.total > MAX_STOP_BLOCKS_PER_TURN ? `이 차례 종료 막기 ${MAX_STOP_BLOCKS_PER_TURN}회 초과` : `그 사이 작업 없이 같은 사유로 ${o.idle + 1}회 연속`;
    const whyEn = o.total > MAX_STOP_BLOCKS_PER_TURN ? `more than ${MAX_STOP_BLOCKS_PER_TURN} stop blocks this turn` : `${o.idle + 1} in a row with the same reason and no work in between`;
    const last = String(reason).replace(/\s+/g, " ").slice(0, 160);
    const capKo = `종료 막기 반복 상한(${whyKo}) — 사용량 보호를 위해 이번 종료부터는 막지 않았습니다. 이 차례 결과는 미완입니다(검증 통과 아님). 마지막으로 막은 사유: ${last}`;
    const capEn = `Stop-block repeat limit (${whyEn}) — to protect usage, stops are no longer blocked this turn. This turn's result is incomplete (not a verification pass). Last block reason: ${last}`;
    if (!stopCapAlarm(g.sid, { turnKey: o.turnKey, firstAt: o.firstAt, ws: o.ws, capKo, capEn })) return true; // 경보를 못 남김=막기 유지(상한 미확정 — 다음 종료가 다시 판단)
    o.capped = true; o.alerted = true;
    try { save(f, o); } catch { /* 표식 저장 실패=다음 판단이 보낸 경보 표식·장부로 중복 없이 확인 */ }
  }
  try { writePhase("incomplete", { session: g.sid, workspace: g.ws }); } catch { /* 표시 전용 */ }
  if (key && g.ws) { try { finishCampaign(g.ws, "cc:" + g.sid + ":" + key, "incomplete", { why: "stop-loop" }); } catch { /* 표시 전용 */ } }
  return false;
}
// 최외곽 처리부 판단(전처리 미지 예외) — Stop 이면 막기 사유(internal-error)를, 아니면 null. 같은 차례 반복은 공통 안전장치가 상한(안전장치 자체 실패=막기 유지).
// 시험이 직접 부르도록 함수로 분리(훅 실행 경로에서만 쓰임).
function preDispatchStopBlock(buf, e) {
  let p9 = {}; try { p9 = JSON.parse(buf) || {}; } catch { p9 = {}; }
  if (String((p9 && p9.hook_event_name) || "") !== "Stop") return null;
  try { process.stderr.write("codex-hook Stop pre-dispatch error: " + String((e && e.stack) || e) + "\n"); } catch { /* 진단 실패 무해 */ }
  let msg = "Stop 판정 내부 오류(internal-error) — 잠시 후 종료를 다시 시도하세요.";
  try { msg = t("Stop 판정 내부 오류(internal-error) — 잠시 후 종료를 다시 시도하세요.", "Internal error while judging Stop (internal-error) — retry stopping shortly."); } catch { /* 언어 판독 실패=ko 고정 */ }
  let allow = true;
  try { const sid9 = String(p9.session_id || process.env.CODEX_THREAD_ID || ""); if (sid9) allow = stopGuardAllows({ sid: sid9, ws: typeof p9.cwd === "string" ? p9.cwd : "", turnKey: String(p9.turn_id || "") }, msg); } catch { allow = true; }
  return allow ? msg : null;
}
function block(reason) {
  if (stopGuardCtx) { let ok = true; try { ok = stopGuardAllows(stopGuardCtx, reason); } catch { ok = true; } if (!ok) return; }
  stopBlocked = true; // [AUTO-LIVENESS §3-3] 실제로 막은 종료는 턴 끝이 아니다(턴 끝 기록 판단 재료)
  jsonOut({ decision: "block", reason });
}
let stopBlocked = false, implStop = false; // [AUTO-LIVENESS §3-3] 이 Stop 이 구현 담당의 것인지(역할 확인 통과) · 실제로 막았는지 — 둘 다 거짓/참일 때만 턴 끝 기록

function readFirstJsonLine(file, maxBytes = 1024 * 1024) {
  let fd = null;
  try {
    fd = fs.openSync(file, "r");
    const chunks = []; let pos = 0;
    while (pos < maxBytes) {
      const buf = Buffer.alloc(Math.min(64 * 1024, maxBytes - pos));
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      const part = buf.subarray(0, n), nl = part.indexOf(10);
      chunks.push(nl >= 0 ? part.subarray(0, nl) : part);
      pos += nl >= 0 ? nl : n;
      if (nl >= 0) return JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/\r$/, ""));
    }
  } catch { return null; }
  finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ } }
  return null;
}
function codexHome() {
  if (process.env.CODEX_HOME) return process.env.CODEX_HOME;
  try {
    const saved = fs.readFileSync(path.join(BRIDGE_DIR, "codex-home.txt"), "utf8").trim();
    if (saved) return saved;
  } catch { /* default */ }
  return path.join(require("os").homedir(), ".codex");
}
function rolloutForSession(j, sid) {
  const direct = String(j.transcript_path || j.transcriptPath || "");
  if (direct && fs.existsSync(direct)) return direct;
  let found = "";
  const walk = (dir, depth) => {
    if (found || depth > 6) return;
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes:true }); } catch { return; }
    for (const entry of entries) {
      if (found) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile() && entry.name.includes(sid) && entry.name.endsWith(".jsonl")) found = full;
    }
  };
  walk(path.join(codexHome(), "sessions"), 0);
  return found;
}
function isVscodeUserSession(j, sid) {
  const file = rolloutForSession(j, sid); if (!file) return false;
  const meta = readFirstJsonLine(file), p = meta && meta.type === "session_meta" ? (meta.payload || {}) : null;
  return !!p && String(p.id || "") === sid && String(p.source || "") === "vscode" && String(p.thread_source || "") === "user";
}

function effortOf(j, fallback) {
  return j.reasoning_effort || j.effort || j.reasoning || j.collaboration_mode?.settings?.reasoning_effort || fallback || "";
}
function heartbeat(j, ws, sid, eventName, extraFields) {
  const prev = readCodexActive(sid) || {};
  const turnId = j.turn_id || j.turnId || prev.turnId || "";
  // [약속 발화 포착 1단계 blocker①] 턴 스냅샷 결속 필드는 '같은 턴' 안에서만 승계 — 도구 이벤트 heartbeat가
  // 지우면 constraint add가 그 턴의 첫 도구가 아니면 snapshot-missing이 된다(실행 반례). 턴이 바뀌면 폐기
  // (스냅샷 없는 새 턴에 옛 앵커가 살아남아 다른 턴 원문에 오결속되는 것이 더 위험 — fail-closed 방향 유지).
  const keepCap = prev.constraintAnchor && prev.constraintSourceHash && String(prev.turnId || "") === String(turnId)
    ? { constraintAnchor: prev.constraintAnchor, constraintSourceHash: prev.constraintSourceHash, ...(prev.constraintRepoKey ? { constraintRepoKey: prev.constraintRepoKey } : {}) } : {}; // [ab-1] 저장소 결속도 같은 턴 안에서만 승계
  writeCodexActive(sid, ws, {
    source:"codex-hook", hookEvent:eventName, hookVersion:2,
    turnId,
    permissionMode:j.permission_mode || prev.permissionMode || "",
    model:j.model || prev.model || "",
    effort:effortOf(j, prev.effort),
    ...(prev.directive && typeof prev.directive === "object" ? { directive: prev.directive } : {}), // [§4-B Codex 쪽] 규약 전달 기록·리셋은 도구 이벤트 heartbeat가 지우지 않는다
    ...(prev.directiveReset && typeof prev.directiveReset === "object" ? { directiveReset: prev.directiveReset } : {}),
    ...(prev.ruleCheck && typeof prev.ruleCheck === "object" && String(prev.ruleCheck.turnId || "") === String(turnId) ? { ruleCheck: prev.ruleCheck } : {}), // [RULE-COMPLIANCE §3 A] 같은 턴의 점검 앵커 보존·새 턴 폐기
    ...keepCap,
    ...(extraFields || {}),
  });
}
// [§4-B Codex 구현자 쪽 · 규약 1회 전달 2026-09-01] Claude 훅(contract-inject)과 같은 구조 — 정적 지시(검증 규칙·원격·전달 원칙·재판단 규약·수칙 인지 ab
// 전문·설계 경위 안내)는 세션 1회(첫 턴·세션 시작 훅·세대 변경·rollout 압축 감지·기록 판독 불가에만 전문), 매 턴은 명령 줄+진행도+상태 줄. 사용자 글(구현자
// 규칙)과 권위 데이터(정적 블록·수칙 선별 캐시)는 예산 밖, 안내(정찰·부트스트랩)는 매 턴 예산(1,500) 안에서 절단. 반환={text, record} — 기록은 출력 뒤(contextThen).
function implementerContext(j, ws, c, sid, opts) {
  opts = opts || {};
  const parts=[]; const plan=j.permission_mode==="plan";
  const kind=plan?"plan":"normal", rcEff=effectiveRuleCheck(c,"codex",kind); // [RULE-COMPLIANCE §3 A] 유효 설정(주입 훅=종료 훅 같은 함수)
  for(const x of implementerRuleBlocks(c,"codex","Codex Implementer",kind,rcEff.mode==="required"?ruleCheckFp8(rcEff):"")) parts.push(x); // 사용자 글+핵심 지침 — 예산 밖
  const lang=loadLang();
  let provenance=""; try { provenance=String(require("./map-provenance.js").buildProvenanceNotice(ws,c)||""); } catch { provenance=""; } // 설계 경위 안내 — Claude 훅과 동형 결속
  const fixed=[], advisories=[]; let record=null;
  if(c.codexVerifyMode!=="off") {
    const turnId=String(j.turn_id||j.turnId||"");
    const campaignId=turnId ? "cc:"+String(j.session_id||process.env.CODEX_THREAD_ID||"")+":"+turnId : "";
    const profile=normCodexVerifyProfile(c);
    const sp=codexStaticParts(ws,c,lang,{provenance});
    const safeSid=String(sid||"").replace(/[^a-zA-Z0-9_-]/g,"");
    const prev=sid?readCodexActive(sid):null;
    const prevDirective=prev&&prev.directive&&typeof prev.directive==="object"?prev.directive:null;
    const prevReset=safeSid?readCodexDirectiveReset(safeSid,prev):null;
    const dplan=opts.forceFull?Object.assign(codexDeliveryPlan(null,null,sp,""),{reason:String(opts.forceFull)}):codexDeliveryPlan(prevDirective,prevReset,sp,rolloutForSession(j,sid));
    const nowIso=new Date().toISOString();
    if(dplan.mode==="full") parts.push(claudeStaticBlock(sp,lang)); // 정적 지시 전문(권위 — 예산 밖)
    fixed.push(buildVerifyDirectiveSlim(c.codexVerifyMode, lang, profile, verifyCampaignProgress(ws,campaignId,effectiveVerifyBudget(c))));
    const sentAt=dplan.mode==="full"?nowIso:String((prevDirective&&prevDirective.sentAt)||nowIso);
    fixed.push(codexDeliveryStatusLine(dplan,lang,sentAt));
    record={gen:dplan.gen,parts:dplan.parts,sentAt,lastTurnTs:nowIso,reason:dplan.reason};
  } else if(provenance) advisories.push(provenance);
  // [RULE-SUPPLY-CORRECTION 묶음 2(I) · D-e] 사용자 말 후보 '확인 대기' 1줄 주입은 없앴다(대기 표시는 대시보드에만).
  try { const x=buildScoutDirective(ws,c); if(x)advisories.push(x); } catch { /* advisory */ }
  try { const x=require("./map-bootstrap.js").hookTick(ws); if(x)advisories.push(x); } catch { /* advisory */ }
  try { const x=require("./curation.js").curationHookTick(ws,c); if(x)advisories.push(x); } catch { /* advisory — [CURATION v3 §3 A] 판정+detach·검증 무접촉 */ }
  try { require("./classify.js").classifyHookTick(ws,c); } catch { /* [RULE-SUPPLY 묶음 2-나-2] 사용자 말 분류 자동 계기 — 간격·잠금만 보고 detach(판정·실행은 자식)·무고지 */ }
  try { const lr=sid?latestRuleCheckRow(ws,"codex",sid):null; if(lr&&lr.closedBy==="attempt-cap"&&opts.prevTurnId&&String(lr.turnAnchor||"")===String(opts.prevTurnId)) advisories.push(lang==="en"?"[Rule self-check] The previous turn ended without the check block (repeat-block cap released) — the omission is on the ledger.":"[규칙 자가점검] 직전 턴이 점검 블록 없이 끝났습니다(반복 차단 상한 해제) — 미기재로 장부에 남았습니다."); } catch { /* advisory */ } // [RULE-COMPLIANCE §3 C]
  const bt=applyClaudeTurnBudget({fixed,advisories},lang);
  for(const f of fixed)parts.push(f); for(const tx of bt.texts)parts.push(tx);
  if(bt.overflow){ try{process.stderr.write("[Codex Bridge] implementer per-turn fixed pieces exceed the budget ("+bt.fixedLen+")\n");}catch{/* 진단 실패 무해 */} }
  return { text: parts.join("\n\n"), record };
}

function gitChangedMaxMtime(ws) {
  try {
    const r = cp.spawnSync("git", ["-c", "safe.directory=*", "-C", ws, "status", "--porcelain"], { encoding:"utf8", timeout:10000, windowsHide:true });
    if (r.status !== 0) return 0;
    let max = 0;
    for (const line of String(r.stdout || "").split(/\r?\n/)) {
      if (!line.trim()) continue;
      let p = line.slice(3); const arrow = p.indexOf(" -> "); if (arrow >= 0) p = p.slice(arrow + 4);
      let f = path.join(ws, p.replace(/^"|"$/g, ""));
      for (let i=0;i<64;i++) {
        try { max = Math.max(max, fs.statSync(f).mtimeMs); break; } catch { const up=path.dirname(f); if(up===f) break; f=up; }
      }
    }
    return max;
  } catch { return 0; }
}
// [작업 전 관문 미호출 중단 · 2026-10-09 실사고] 원인 구분 — 사용자 훅 파일(hooks.json)에 Codex Peek PreToolUse 훅이 '등록조차 안 됨'(이전 판 설치에서 빠짐)인지,
// '등록은 됐는데 이 세션에서 불리지 않음'(신뢰 미승인·Codex 쪽 사정)인지. 판독 실패=모름(등록 여부를 단정하지 않는 문구).
// 실사고: 등록이 빠진 상태를 '신뢰 승인하라'로 안내해, 승인할 대상이 없는데 모델이 사용자에게 승인했는지 묻고 종료 차단이 126회 반복됐다.
function pretoolRegistration() {
  try {
    const st = require("./codex-plugin-install.js").detectCodexPeekUserHooks(path.join(codexHome(), "hooks.json"), BRIDGE_DIR);
    if (!st || st.unreadable) return "unknown";
    return Array.isArray(st.missing) && st.missing.includes("preToolUse") ? "missing" : "registered";
  } catch { return "unknown"; }
}
// 중단 안내 문구(원인별) — 모델에게 '사용자에게 한 번 알리고 이번 차례를 마치라·승인했는지 되묻지 말라'를 함께 준다(재개는 관문 호출 관측으로 자동).
function pretoolHaltText(reg, forStop) {
  const tailKo = forStop ? " 이 내용을 사용자에게 한 번 알리고 이번 차례를 마치세요 — 승인·설치를 했는지 되묻지 마세요(관문 호출이 관측되면 하네스가 알아서 다시 엽니다)." : "";
  const tailEn = forStop ? " Tell the user this once and end this turn — do not ask whether they approved or installed anything (the harness reopens automatically once the gate is observed firing)." : "";
  if (reg === "missing") return t(
    "⛔ 이 프로젝트는 승인 서고가 켜져 있는데, Codex 훅 파일(hooks.json)에 '변경 도구 호출 전 관문(PreToolUse)' 훅이 등록돼 있지 않습니다(이전 판으로 설치돼 빠짐 — 신뢰 승인 문제가 아님). 변경 도구를 실행하기 전 확인을 할 수 없어 이 프로젝트의 Codex 구현 작업을 멈춥니다. 사용자가 할 일: Codex Peek 대시보드에서 Codex 훅 설치(갱신) → Codex 설정 → Hook에서 새로 생긴 PreToolUse 훅 신뢰 → 창 리로드." + tailKo,
    "⛔ The approved archive is active for this project, but the 'pre-tool gate (PreToolUse)' hook is not registered in the Codex hooks file (hooks.json) — it was missing from an older install; this is not a trust-approval issue. Changes cannot be checked before tools run, so Codex implementation work on this project is halted. What the user does: Codex Peek dashboard → install (update) Codex hooks → Codex Settings → Hooks → trust the new PreToolUse hook → reload the window." + tailEn);
  return t(
    "⛔ 승인 서고가 켜져 있는데 변경 도구 호출 전 관문(PreToolUse)이 이 세션에서 불리지 않는 것이 실측됐습니다" + (reg === "registered" ? "(훅 파일에는 등록돼 있음)" : "") + ". 이 프로젝트의 Codex 구현 작업을 멈춥니다. 사용자가 할 일: Codex 설정 → Hook에서 Codex Peek의 PreToolUse 훅이 신뢰 상태인지 확인 → 창 리로드." + tailKo,
    "⛔ The approved archive is active but the pre-tool gate (PreToolUse) was measured as not firing in this session" + (reg === "registered" ? " (it is registered in the hooks file)" : "") + ". Codex implementation work on this project is halted. What the user does: Codex Settings → Hooks → confirm Codex Peek's PreToolUse hook is trusted → reload the window." + tailEn);
}
function bump(dir, sid, turnId, progressEpoch) {
  const f = stateFile(dir, sid); let o = read(f) || { turnId:"", n:0 };
  if (turnId && o.turnId !== turnId) o = { turnId, n:0 };
  if (progressEpoch !== undefined && String(o.progressEpoch || "") !== String(progressEpoch)) o = { turnId, n:0, progressEpoch: String(progressEpoch) };
  o.n = (Number(o.n) || 0) + 1; o.ts = new Date().toISOString();
  return save(f,o) ? o.n : null;
}
function sameImplementer(ws, sid) {
  try {
    const home = process.env.CODEX_BRIDGE_HOME || path.join(require("os").homedir(), ".codex-bridge");
    const o = JSON.parse(fs.readFileSync(path.join(home,"links.json"),"utf8"));
    const norm = (p) => path.normalize(p||"").replace(/[\\/]+$/,"").toLowerCase().normalize("NFC");
    const k = Object.keys(o.byWorkspace||{}).find((x)=>norm(x)===norm(ws));
    return !!k && o.byWorkspace[k].implementerSession === sid;
  } catch { return false; }
}
// [P-9 자동 전환] 이 세션이 이 프로젝트의 '검증자'로 연결돼 있는가 — 전환 前 역할 충돌 사전 판정(설계 ⑵).
// links 판독 실패는 true(충돌 취급) — 불확실한 상태에서 검증자를 구현자로 승격시키는 쪽이 더 위험(fail-closed).
function linkedVerifier(ws, sid) {
  try {
    const home = process.env.CODEX_BRIDGE_HOME || path.join(require("os").homedir(), ".codex-bridge");
    const raw = fs.readFileSync(path.join(home, "links.json"), "utf8");
    const o = JSON.parse(raw);
    const norm = (p) => path.normalize(p||"").replace(/[\\/]+$/,"").toLowerCase().normalize("NFC");
    const k = Object.keys(o.byWorkspace||{}).find((x)=>norm(x)===norm(ws));
    if (!k) return false;
    return o.byWorkspace[k].codexSession === sid || o.byWorkspace[k].codexCodexSession === sid;
  } catch (e) { return !(e && e.code === "ENOENT"); }
}

// [P-9 자동 전환] 세션 출처 4분류(설계 ⑴ 명시 구현 — 구현검증 2차 지적 4): vscode-user만 전환 자격.
// exec(검증자 실행 — 훅 발화가 실측된 사실)·other(CLI 등 확정 비대상)는 침묵, unknown(rollout 미생성·판독
// 불가·id 불일치)은 '실사용자일 수도 있는 판정 불가'라 fail-closed(차단) — 침묵으로 합치면 rollout 생성
// 경합 시 실제 사용자 질문이 무게이트로 새는 우회가 된다.
function classifyPromptSource(j, sid) {
  // [2026-07-28 실측 결함 봉합] 하네스가 스스로 띄운 도구 실행(정찰·준비 점검·의미 보강·해소 질의)은
  // `--ephemeral`이라 rollout(세션 기록)을 남기지 않는다 — 그래서 아래 판정이 항상 unknown이 되고 P-9의
  // fail-closed가 그 프롬프트를 차단해, '지도 재생성 안내를 따라 실행하면 반드시 실패'하는 상태였다
  // (실행 재현: UserPromptSubmit Blocked·빈 산출물). 표식이 있는 프로세스만 exec(확정 비대상)과 동일하게
  // 침묵 처리한다. 표식은 자동 전환 판정 전용이며 검증 통과 증명에는 어떤 영향도 주지 않는다.
  if (String(process.env.CODEX_PEEK_TOOL_EXEC || "").trim()) return "exec";
  const file = rolloutForSession(j, sid);
  if (!file) return "unknown";
  const meta = readFirstJsonLine(file);
  const p = meta && meta.type === "session_meta" ? (meta.payload || {}) : null;
  if (!p || String(p.id || "") !== sid) return "unknown";
  const src = String(p.source || ""), th = String(p.thread_source || "");
  if (src === "vscode" && th === "user") return "vscode-user";
  if (src === "exec" || src === "cli") return "exec";              // 확정 비대상(브릿지 검증 실행·CLI)
  if (src === "vscode" && th && th !== "user") return "other";      // VS Code의 확정 비사용자 스레드
  return "unknown"; // 그 외 전부(출처·스레드 미상/누락 — 예: source=vscode인데 thread_source 누락)는 허용목록 밖 → fail-closed(3차 지적 2)
}
// [P-9 3차 지적 1 → 7차 지적 1] 고정 실패 시 원복 후보 여부 — role-lock-unavailable(역할 전이 진행 중일 수
// 있음·재확인도 같은 잠금이라 불가)만 무조건 원복 금지. ★raced도 원복 후보★: 등록기의 raced에는 '무관
// 프로젝트의 역할 변경(전역 roleRevision 드리프트)'가 섞여 있어(실행 반증 — 로컬 불변인데 raced), 무조건
// 모드 유지하면 C-C 잔존+미고정 프롬프트가 무게이트로 샐 수 있다. 진짜 경합인지 여부는
// revertSwitchIfRoleUnchanged의 로컬 세대 CAS가 원복 '시점'에 판정한다: 로컬 전진=진짜 경합(원복 거부·모드
// 유지 — 새 C-C 턴 게이트 보존), 로컬 불변=전역 드리프트(원복 수행·CL-C 복귀·재전송 안내).
function revertOnPinFailure(reason) { return reason !== "role-lock-unavailable"; }
// [P-9 4차 지적 1] 역할 세대 CAS 원복 — role lock 아래에서 links를 1회 읽어, 전환 시작 시점 스냅샷(expected)
// 에서 구현자 세션·세대가 전진하지 않았을 때만 계약을 원복한다. 전진=새 C-C 턴 관측(모드 유지), 판독 불가=
// 불확실(원복 보류·모드 유지 — 그 상태의 상대 Stop은 role 판독 fail-closed가 차단). role lock→contract lock
// 순서 고정(역순 획득자 없음 — 교착 없음). registerCodexImplementer도 같은 role lock에서 직렬화되므로
// '재확인과 원복' 사이에 다른 등록이 끼어들 수 없다.
function revertSwitchIfRoleUnchanged(ws, lang, sid, expected) {
  try {
    return withRoleLock(() => {
      const home = process.env.CODEX_BRIDGE_HOME || path.join(require("os").homedir(), ".codex-bridge");
      let raw = null;
      try { raw = fs.readFileSync(path.join(home, "links.json"), "utf8"); }
      catch (e) { if (!(e && e.code === "ENOENT")) return { done: false, reason: "role-unreadable" }; }
      let cur = { session: "", revision: 0, eventAt: 0 };
      if (raw !== null) {
        let o; try { o = JSON.parse(raw); } catch { return { done: false, reason: "role-unreadable" }; }
        // 의미 손상(null·배열·원시·{byWorkspace:[]}·현재 ws 레코드 손상)을 빈 상태로 축소하면 손상 중 원복 실행(5·6차 지적 3)
        if (!validLinksShape(o, ws)) return { done: false, reason: "role-unreadable" };
        const rec = implementerRecordOf(o, ws);
        if (rec) cur = { session: rec.session, revision: rec.revision, eventAt: Number(rec.eventAt) || 0 };
      }
      // 비교는 ★현재 프로젝트의 session/revision/eventAt★(6차: 전역 roleRevision 비교는 교차 프로젝트
      // 오거부·이중 판독이라 폐기 / 8차: eventAt도 등록기 raced 조건과 동형으로 비교 — 스냅샷을 늦게 읽은
      // 오래된 훅은 session/revision이 '방금 읽은 최신 상태'와 같아 보여도 currentEventAt>eventStartedAt으로
      // raced가 되는데, 원복이 이를 '불변'으로 오판하면 진행 중인 최신 턴을 CL-C로 원복해 게이트를 해제한다
      // — 실행 반증 수용).
      if (cur.session !== String(expected.session || "") || Number(cur.revision || 0) !== Number(expected.revision || 0)
        || (Number(expected.eventStartedAt || 0) && cur.eventAt > Number(expected.eventStartedAt || 0))) {
        return { done: false, reason: "role-advanced" };
      }
      const ok = patchContractFields(ws, lang, {
        harnessMode: "claude-codex",
        modeSwitch: { by: "codex-hook", from: "claude-codex", to: "claude-codex", at: new Date().toISOString(), session: sid, lang, reverted: "pin-failed" },
      });
      return { done: ok, reason: ok ? "" : "patch-failed" };
    });
  } catch { return { done: false, reason: "role-lock-unavailable" }; }
}

// [P-9 자동 전환·사례 ②③] 설정=클로드-코덱스인데 질문이 Codex(VS Code 사용자 대화)에서 시작 — 질문 호스트가
// 사용자 의도의 기준점(사용자 결정 2026-07-15). 가드 실패는 block(전환 불가+경고만으로 진행하면 무게이트 턴 —
// 설계 ⓓ fail-closed. Codex가 프롬프트 block을 지원하지 않아 무시하면 현행(무동작)과 동일해 악화는 없음).
function autoSwitchToCodex(j, ws, sid, ev, lang, roleRevision) {
  if (ev !== "UserPromptSubmit") return { ok: false, silent: true }; // '질문 시작'만 기준 — SessionStart·도구·Stop은 물러남 유지
  const source = classifyPromptSource(j, sid);
  if (source === "exec" || source === "other") return { ok: false, silent: true }; // 확정 비대상 — 진행 중 검증 실행 보호
  if (source === "unknown") {
    block(t("이 Codex 대화의 정체(사용자 대화/검증 실행)를 판정할 수 없어 운용 모드를 결정하지 못했습니다(세션 기록 파일 미생성/판독 불가). 잠시 후 프롬프트를 다시 보내거나, 대시보드에서 모드를 직접 전환하세요.",
      "Cannot classify this Codex conversation (user chat vs verification run) — its session record is missing/unreadable, so the harness mode cannot be decided. Resend the prompt shortly, or switch the mode from the dashboard."));
    return { ok: false };
  }
  if (linkedVerifier(ws, sid)) {
    block(t("이 대화는 이 프로젝트의 검증 역할로 연결돼 있어 구현 모드로 전환할 수 없습니다(자기검증 방지). 다른 Codex 대화에서 질문을 시작하거나, 대시보드에서 검증자를 먼저 재배치하세요.",
      "This conversation is linked as this project's verifier and cannot switch to the implementer mode (self-verification guard). Start from another Codex conversation, or relink the verifier from the dashboard first."));
    return { ok: false };
  }
  const job = activeAskJobFor(ws);
  if (job) {
    block(t(`운용 모드가 클로드-코덱스인데 이 질문은 Codex에서 시작됐습니다. 자동 전환하려 했으나 진행 중인 검증 작업(${job.id})이 있어 전환하면 그 검증이 무효가 됩니다. 작업이 끝난 뒤 다시 보내거나, 대시보드에서 모드를 직접 전환하세요.`,
      `The harness mode is Claude-Codex but this prompt started in Codex. Auto-switch was halted because a verification job (${job.id}) is in flight and switching would invalidate it. Resend after it finishes, or switch the mode from the dashboard.`));
    return { ok: false };
  }
  const busy = phaseBusy(ws, ["claude-working", "rejudging", "codex-verifying"], 25 * 60 * 1000); // codex-verifying: 직접 ask 실행 중 표시(구현검증 1차 지적 1)
  if (busy && busy.session && busy.session !== sid) {
    block(t(`운용 모드가 클로드-코덱스인데 이 질문은 Codex에서 시작됐습니다. 자동 전환하려 했으나 Claude 쪽 진행 흔적(${busy.phase})이 최근에 있어 전환하면 그 턴의 게이트가 무장해제됩니다. Claude 턴이 끝난 뒤 다시 보내거나, 대시보드에서 모드를 직접 전환하세요.`,
      `The harness mode is Claude-Codex but this prompt started in Codex. Auto-switch was halted because the Claude side shows recent activity (${busy.phase}); switching would disarm that turn's gate. Resend after the Claude turn ends, or switch the mode from the dashboard.`));
    return { ok: false };
  }
  // 순서(구현검증 2차 지적 2·3): 패치 先 → 고정(pin) 後 → 고정 실패 시 패치 원복.
  // pin 先은 links(implementerSession·revision·전역 roleRevision)를 먼저 바꿔 패치 실패 시 '비 inert'
  // 잔재(configWs 앵커·기존 구현 세션 밀어냄·세대 전진)를 남긴다(실측 반증). 패치 先이면 실패 잔재가
  // 계약 1개 필드뿐이고 원복이 결정론적(잠금 보호 patch 1회). 고정 결과는 onPrompt에 전달해 재사용 —
  // 이중 등록의 세대 이중 전진(같은 sid도 revision 증가 실측)과 사이 경합을 제거.
  // 잠금 진단(3차 지적 3 → 4차 5상태): 삭제 안내는 dead(ESRCH 확정)에만 — EPERM·손상·판독 실패에 삭제를
  // 권하면 활성 저장의 잠금을 지우도록 오도(4차 지적 3 실행 반증).
  const lockHintNow = () => {
    const li = contractLockIssue(ws, lang);
    if (!li) return t(" (잠금 파일 없음 — 권한/손상 계열일 수 있습니다.)", " (No lock file found — likely permission/corruption.)");
    if (li.state === "alive") return t(` 다른 저장이 진행 중입니다: ${li.lockPath} (프로세스 ${li.pid} 실행 중) — 잠시 후 재시도하세요.`, ` Another save is in progress: ${li.lockPath} (process ${li.pid} running) — retry shortly.`);
    if (li.state === "dead") return t(` 잔존 잠금: ${li.lockPath} (보유 프로세스 ${li.pid} 종료 확인됨) — 이 파일을 삭제한 뒤 재시도하세요.`, ` Stale lock: ${li.lockPath} (owner process ${li.pid} confirmed gone) — delete this file and retry.`);
    if (li.state === "owner-unverified") return t(` 잠금 보유자 확인 불가: ${li.lockPath} (프로세스 ${li.pid} — 다른 사용자의 프로세스일 수 있음). 파일을 삭제하지 말고 그 프로세스 종료 후 재시도하세요.`, ` Lock owner unverified: ${li.lockPath} (process ${li.pid} — may belong to another user). Do not delete the file; retry after that process ends.`);
    return t(` 잠금 파일 상태를 판독할 수 없습니다: ${li.lockPath} — 임의 삭제하지 말고 잠시 후 재시도하세요.`, ` Lock file state unreadable: ${li.lockPath} — do not delete it; retry shortly.`);
  };
  // ★스냅샷은 패치 '전'에 확보(5차 지적 1)★ — 패치 후 스냅샷이면 '패치~스냅샷' 사이에 등록한 B가 스냅샷에
  // 이미 반영돼, 이후 원복 CAS가 'B=전환 시작 상태'로 오판하고 원복해 B의 C-C 턴 게이트를 해제한다(실행 반증).
  // 패치 전 스냅샷이면 이 프로젝트의 어떤 후속 등록도 로컬 session/revision/eventAt 차이로 관측된다
  // (원복 CAS는 로컬만 비교 — 6차: 전역 roleRevision 비교는 교차 프로젝트 오판이라 폐기 / 8차: 같은 세션의
  // 더 최신 프롬프트는 eventAt 전진으로 관측).
  const expected = codexImplementerSnapshot(ws, roleRevision, HOOK_STARTED_AT);
  const patched = patchContractFields(ws, lang, {
    harnessMode: "codex-codex",
    modeSwitch: { by: "codex-hook", from: "claude-codex", to: "codex-codex", at: new Date().toISOString(), session: sid, lang },
  });
  if (!patched) {
    block(t("운용 모드 자동 전환에 실패했습니다(계약 파일 기록 불가 — 잠금/권한/손상). 대시보드에서 모드를 직접 전환한 뒤 프롬프트를 다시 보내세요.",
      "Failed to auto-switch the harness mode (contract file not writable — lock/permission/corruption). Switch the mode from the dashboard, then resend the prompt.") + lockHintNow());
    return { ok: false };
  }
  const pinned = pinImplementer(j, ws, sid, expected);
  if (!pinned.ok) {
    if (!revertOnPinFailure(pinned.reason)) {
      // role-lock-unavailable: 역할 전이 진행 중일 수 있고 재확인(CAS)도 같은 잠금이라 불가 — 원복 보류.
      block(t("운용 모드는 코덱스-코덱스로 전환됐지만, 역할 잠금을 얻지 못해 구현 고정 여부를 확정할 수 없습니다(다른 역할 전이 진행 중일 수 있음 — 원복 보류). 잠시 후 프롬프트를 다시 보내거나 대시보드에서 정리하세요.",
        "The harness mode switched to Codex-Codex, but the role lock was unavailable so the pin state is uncertain (another role transition may be in progress — revert withheld). Resend shortly or tidy up from the dashboard."));
      return { ok: false };
    }
    // 원복 '시점'의 역할 세대를 role lock 아래 재확인(CAS) — 실패 반환~원복 사이에 links 복구+타 세션 등록이
    // 끼면 그 새 C-C 턴의 게이트를 지키기 위해 원복하지 않는다(4차 지적 1 실행 반증 봉합).
    const rb = revertSwitchIfRoleUnchanged(ws, lang, sid, expected);
    if (rb.done) {
      block(t("운용 모드 자동 전환을 취소했습니다 — 이 대화를 구현 역할로 고정하지 못했습니다: ", "Harness-mode auto-switch cancelled — this conversation could not be pinned as the implementer: ") + pinned.why);
      return { ok: false };
    }
    const tail = rb.reason === "role-advanced"
      ? t(" 그 사이 더 최신 Codex 프롬프트 또는 다른 대화가 구현 역할을 가져가 모드는 코덱스-코덱스로 유지했습니다 — 그쪽 턴에서 계속하세요.", " Meanwhile a newer Codex prompt or another conversation took the implementer role, so the mode stays Codex-Codex — continue in that turn.")
      : rb.reason === "patch-failed"
      ? t(" ⚠ 모드 원복 기록에 실패했습니다 — 대시보드에서 운용 모드를 확인하세요.", " ⚠ Reverting the mode failed to save — check the harness mode on the dashboard.") + lockHintNow()
      : t(" 역할 상태를 확정할 수 없어 원복을 보류했습니다(모드=코덱스-코덱스 유지). links.json 상태를 확인·복구한 뒤 다시 보내거나 대시보드에서 정리하세요.", " The role state could not be confirmed, so the revert was withheld (mode stays Codex-Codex). Check/repair links.json, then resend or tidy up from the dashboard.");
    block(t("이 대화를 구현 역할로 고정하지 못했습니다: ", "This conversation could not be pinned as the implementer: ") + pinned.why + tail);
    return { ok: false };
  }
  let c2 = null;
  try { c2 = loadContract(ws, lang); } catch { c2 = null; }
  if (!c2 || c2.harnessMode !== "codex-codex") {
    block(t("운용 모드 자동 전환 결과를 확인하지 못했습니다. 대시보드에서 모드를 확인·전환한 뒤 프롬프트를 다시 보내세요.",
      "Could not confirm the auto-switched harness mode. Check/switch the mode from the dashboard, then resend the prompt."));
    return { ok: false };
  }
  const notice = t("[Codex Bridge] 운용 모드 자동 전환: 설정은 클로드-코덱스였지만 이 질문이 Codex에서 시작되어 코덱스-코덱스로 전환했습니다(질문 호스트 기준). 의도와 다르면 대시보드에서 되돌리세요. 이번 턴부터 코덱스-코덱스 규칙·검증 설정이 적용됩니다.",
    "[Codex Bridge] Harness mode auto-switched: the setting was Claude-Codex, but this prompt started in Codex, so it switched to Codex-Codex (prompt host wins). Revert from the dashboard if unintended. Codex-Codex rules and verification apply from this turn.");
  return { ok: true, contract: c2, notice: notice + "\n\n", pinned };
}

function pinImplementer(j, ws, sid, expectedSession) {
  const effort = effortOf(j, "");
  const turnId = j.turn_id || j.turnId || "";
  // withRoleLock은 잠금 실패를 예외로 던진다(구현검증 4차 지적 2 — 예외가 최외곽 방벽에 삼켜지면 프롬프트
  // 이벤트가 차단 없이 통과하는 fail-open). 불확실 사유로 변환해 호출자가 반드시 차단하게 한다.
  let reg;
  try { reg = registerCodexImplementer(ws, sid, j.model || "", effort, expectedSession, turnId); } // turnId=동일 턴 인계 예외 재료(설계 동결 v3~v4 — fallback 선기록과 같은 턴이면 raced 대신 합류)
  catch { reg = { ok: false, reason: "role-lock-unavailable" }; }
  if (!reg.ok) {
    if (reg.reason === "role-lock-unavailable") return {
      ok:false, reason:reg.reason,
      why:t("역할 잠금을 얻지 못해 구현 고정 여부를 확정할 수 없습니다. 잠시 후 프롬프트를 다시 보내세요.", "Could not acquire the role lock, so the implementer pin state is uncertain. Resend the prompt shortly."),
    };
    if (reg.reason === "implementer-raced") return {
      ok:false, reason:reg.reason,
      why:t("세션을 확인하는 동안 더 최신 Codex 프롬프트 또는 다른 대화가 구현 역할을 가져갔습니다. 이 오래된 훅은 최신 연결을 덮지 않았습니다.", "A newer Codex prompt or another conversation became the implementer while this session was checked. This stale hook did not overwrite the latest link."),
    };
    const why = reg.reason === "verifier-conflict"
      ? t("현재 세션은 이미 검증 역할이라 구현 역할에도 연결할 수 없습니다. 구현·검증은 서로 다른 세션이어야 합니다.", "This session is already the verifier and cannot also be the implementer. The two roles require distinct sessions.")
      : (reg.reason === "links-corrupt" || reg.reason === "links-unreadable")
      ? t(`links.json이 ${reg.reason === "links-corrupt" ? "손상" : "판독 불가"} 상태라 유실 방지를 위해 기록하지 않았습니다. 파일을 백업 후 복구(유효한 JSON)하거나 삭제(초기화)한 뒤 새 프롬프트로 다시 고정하세요.`, `links.json is ${reg.reason === "links-corrupt" ? "corrupt" : "unreadable"}, so nothing was written to prevent data loss. Back up and repair the file (valid JSON) or delete it (reset), then re-pin with a new prompt.`)
      : t("현재 대화를 구현 세션으로 자동 고정하지 못했습니다. 링크 파일 쓰기 상태를 확인하세요.", "Could not auto-pin the current conversation as the implementer. Check the link-file write state.");
    return { ok:false, reason:reg.reason, why };
  }
  return { ok:true, turnId };
}
function onSessionStart(j, ws, sid, c, roleRevision) {
  const expectedSession = codexImplementerSnapshot(ws, roleRevision, HOOK_STARTED_AT);
  // originator/environment values can be inherited by an exec verifier. The rollout's immutable
  // session_meta identity is authoritative; if it is not readable yet, fail closed and let the
  // first real user prompt retry after the rollout has appeared.
  if (!isVscodeUserSession(j, sid)) return;
  const pinned = pinImplementer(j, ws, sid, expectedSession);
  if (!pinned.ok) { context("SessionStart", "[Codex Bridge] " + pinned.why); return; }
  heartbeat(j, ws, sid, "SessionStart");
  try { writePhase("codex-implementing", { round:0, session:sid, workspace:ws }); } catch { /* display only */ }
  // 세션 시작 훅=정적 지시 전문(새 세션·재개 — Claude 쪽의 리셋과 같은 역할)·출력 뒤 전달 기록 → 다음 프롬프트부터 명령 줄+상태 줄만
  const ic0 = implementerContext(j, ws, c, sid, { forceFull: "session-start" });
  contextThen("SessionStart", ic0.text, () => recordCodexDirective(sid, ws, ic0.record));
}
function onPrompt(j, ws, sid, c, roleRevision, preface, prePinned) {
  preface = preface || ""; // [P-9] 자동 전환 고지 — 이 턴 주입의 최상단에 붙는다
  const expectedSession = codexImplementerSnapshot(ws, roleRevision, HOOK_STARTED_AT);
  // UserPromptSubmit can also run in CLI/exec sessions. Never let those sessions take the
  // implementer role merely because they carry a prompt or inherited VS Code environment.
  if (!isVscodeUserSession(j, sid)) return;
  // [P-9] 자동 전환이 방금 고정을 마쳤으면 재사용 — 이중 등록은 같은 sid여도 revision·roleRevision을
  // 한 번 더 전진시키고(실측), 두 등록 사이 경합이 raced 과도 상태를 만든다(구현검증 2차 지적 2).
  const pinned = prePinned || pinImplementer(j, ws, sid, expectedSession);
  if (!pinned.ok) { context("UserPromptSubmit", preface + "[Codex Bridge] " + pinned.why); return; }
  // [AUTO-LIVENESS §3-3 · 묶음 A 남은 일] Codex 구현 담당의 턴 시작 — 자동 보강 기다림 시계가 이 턴 동안 멈춘다(Claude 경로 contract-inject 와 같은 함수)
  try { require("./enrich-wait.js").markTurnStart(ws, undefined, "codex:" + String(sid)); } catch { /* 기록 실패=시계가 이 턴을 못 빼는 쪽(최대 한 턴) */ }
  try { require("./enrich-stall.js").issueDueAtTurnStart(ws); } catch { /* 무해 — [묶음 C §8-3 · C-1] 쉬는 동안 미뤄 둔 자동 보강 경보를 다음 구현 턴 시작 때 올림 */ }
  const turnId = pinned.turnId;
  // [약속 발화 포착 §1] Codex 경로 turnAnchor=훅이 이미 가진 turnId. 스냅샷 성공 시에만 anchor 필드 기록(fail-closed).
  let capFields = null;
  // [RULE-SUPPLY-CORRECTION ⑤ 2단계-나 · §2 B] 입력 단위 비-발화 판별(하위 담당 완료 알림 등) — 비-발화면 사용자 말 대기열·분류 결과 전달 없음
  let nonUtter9 = false; try { nonUtter9 = require("./contract-lib.js").isCodexNonUtterancePrompt(j) === true; } catch { nonUtter9 = false; }
  try {
    const ptxt = typeof j.prompt === "string" ? j.prompt : "";
    if (ptxt && turnId && nonUtter9) {
      // [⑤ 2단계-나 · 검증 1회차 blocker] 비-발화(하위 담당 완료 알림)=사람 말 아님 — 원문 스냅샷을 새로 쓰지 않고(같은 턴이면 사람 말 원문을 덮어
      // 지문 대조가 깨짐) 직전 사람 차례의 결속을 그대로 잇는다(Claude 알림 차례와 같음 · 직전 결속이 없으면 결속 없음).
      const prevA9 = readCodexActive(sid) || {};
      if (prevA9.constraintAnchor && prevA9.constraintSourceHash) capFields = { constraintAnchor: String(prevA9.constraintAnchor), constraintSourceHash: String(prevA9.constraintSourceHash), ...(prevA9.constraintRepoKey ? { constraintRepoKey: String(prevA9.constraintRepoKey) } : {}) };
    } else if (ptxt && turnId) {
      // [검증 2·3회차 blocker②] 표식(정찰 대상 지문)은 스냅숏 "이전"에 이 훅의 계약 스냅샷(c)으로 확정 — 스냅숏 뒤에는 계약(반대 언어
      // 슬롯 폴백 포함)을 읽지 않는다. Claude 훅(contract-inject)과 같은 순서.
      let rk9 = ""; try { rk9 = constraintRepoKeyFor(ws, c) || ""; } catch { rk9 = ""; }
      const snap = writeConstraintTurnSnapshot(ws, turnId, ptxt);
      if (snap.ok) capFields = { constraintAnchor: String(turnId), constraintSourceHash: snap.sourceHash, ...(rk9 ? { constraintRepoKey: rk9 } : {}) }; // [ab-1] 원문 시점 정찰 대상 지문
      if (snap.ok && !nonUtter9) { try { require("./user-words.js").enqueuePrompt(ws, { anchor: String(turnId), sourceHash: snap.sourceHash, sessionId: sid, repoKey: rk9, provider: "codex" }); } catch { /* best-effort */ } } // [묶음 2-나 §3-2] 미분류 대기열(선택지 직접 입력 수집은 Claude 경로만 — Codex 대응물 미확인 §8 Q1)
      // [D-2026-12-16-user-request] 검증 요청에 붙일 사용자 원문(30일) — 같은 턴에 말이 또 들어와도 글마다 파일이 따로라 앞말이 남는다
      try { const UR9 = require("./user-request.js"), who9 = { provider: "codex", sessionId: sid, promptId: String(turnId), turnAnchor: String(turnId), repoKey: rk9 }; if (UR9.wanted(c)) UR9.recordCodexInput(ws, { ...who9, text: ptxt, transcriptPath: typeof j.transcript_path === "string" ? j.transcript_path : "" }); else UR9.recordBlank(ws, who9, "off"); } catch { /* 보관 실패=이 말만 검증 요청에서 빠질 수 있다 */ }
    }
  } catch { /* best-effort — 훅 동작 막지 않음 */ }
  // [AUTO-LIVENESS §5-1·5-8] 정찰 자동 실행 — 이번 턴의 시작 지문(Claude 경로 contract-inject 와 같은 함수). 알림으로 이어진 턴(같은 앵커)은 그대로. 3트랙만.
  if (capFields && capFields.constraintAnchor && sid) { try { require("./scout-auto.js").markTurnStart(ws, { provider: "codex", sessionId: sid, turnAnchor: String(capFields.constraintAnchor) }, c); } catch { /* best-effort */ } }
  // [RULE-COMPLIANCE §3 A] 규칙 점검 결정을 첫 앵커 쓰기(heartbeat)에 — 출력 없는 의도적 미주입 턴에도 disabled가 남는다
  const prevTurnId9 = String(((readCodexActive(sid) || {}).turnId) || ""); // 직전 턴 id(미기재 안내 결속 — 최신 장부 행이 아니라 '직전 턴'만)
  const rcRec9 = ruleCheckRecord(effectiveRuleCheck(c, "codex", j.permission_mode === "plan" ? "plan" : "normal"), turnId);
  heartbeat(j, ws, sid, "UserPromptSubmit", Object.assign({}, capFields || {}, { ruleCheck: rcRec9 }));
  // 턴 상태 저장 실패를 무시하면 Stop이 turn-missing으로 차단될 때 원인을 알 수 없다 — 1회 재시도 후에도
  // 실패면 주입 컨텍스트에 고지(구현 검증 1차 지적: 상태 기록 실패의 침묵 금지).
  // [⑤ 2단계-나 · 검증 1회차 blocker] 같은 턴에 입력이 다시 들어오면(하위 담당 완료 알림·작업 중 덧붙인 말) 그 턴의 변경 기록·시작 시각을 지우지 않는다 —
  // 지우면 앞서 바꾼 파일이 '변경 없음'으로 보여 종료 관문의 검증 요구를 건너뛴다. 새 턴이면 종전대로 새로 시작(앞 턴의 종료 관문은 이미 지났다).
  // 같은 턴인데 앞 기록을 못 읽으면 변경이 있었던 것으로 본다(fail-closed).
  const prevTurn9 = read(stateFile(TURN_DIR, sid));
  const prevOk9 = !!(prevTurn9 && typeof prevTurn9 === "object" && prevTurn9.schema === "codex-turn-v1" && String(prevTurn9.turnId || "") === String(turnId) && String(prevTurn9.workspace || "") === String(ws) && Number(prevTurn9.startedAt) > 0 && typeof prevTurn9.modified === "boolean");
  const sameTurnUnread9 = !prevOk9 && prevTurnId9 === String(turnId);
  const turnState = prevOk9
    ? { schema:"codex-turn-v1", turnId, workspace:ws, startedAt:Number(prevTurn9.startedAt), lastActionAt:Number(prevTurn9.lastActionAt)||0, modified:prevTurn9.modified, permissionMode:j.permission_mode||String(prevTurn9.permissionMode||"") }
    : { schema:"codex-turn-v1", turnId, workspace:ws, startedAt:Date.now(), lastActionAt:0, modified:sameTurnUnread9, permissionMode:j.permission_mode||"" };
  const turnSaved = save(stateFile(TURN_DIR,sid), turnState) || save(stateFile(TURN_DIR,sid), turnState);
  if (!nonUtter9) { try { require("./contract-lib.js").humanTurnPhase(ws, "codex-implementing", sid); } catch { /* display only */ } } // 알림 차례는 진행 표시를 0 으로 되돌리지 않음(Claude 와 같음)
  else { try { require("./contract-lib.js").noticeTurnPhase(ws, "codex-implementing", sid); } catch { /* display only */ } } // [2026-11-22] 알림 차례도 진행 기록을 이 차례 것으로(검증 단계 그대로 · 작업 단계 시각·대화만 · 끝난 상태면 구현중 · 회차 유지 — Claude contract-inject 와 같은 함수)
  const ic9 = implementerContext(j, ws, c, sid, { prevTurnId: prevTurnId9 }); let ctx = ic9.text;
  // [4b-2 이중 배달 §4] Codex 구현자 주입 — 코어 ab 전문(상시)+턴 결속 선별 캐시/미리보기 안내.
  // Claude 훅(contract-inject)과 '같은 함수'(implementerEnvelopeInject) — 양 훅 공통 계약·advisory(실패=미주입).
  // [§4-B Codex 쪽] 규약 전달이 있는 턴(검증 모드 on)엔 ab 전문은 정적 블록 소속(세대 결속) — 매 턴은 선별 캐시/미리보기 안내(dyn)만. 검증 off=종전 그대로(ab+dyn).
  try { const ep9 = implementerEnvelopeInjectParts(ws, c, loadLang(), capFields ? capFields.constraintSourceHash : "", capFields ? capFields.constraintAnchor : ""); if (ep9) { const ei9 = ic9.record ? String(ep9.dyn || "").replace(/^\n+/, "") : (ep9.dyn ? ep9.ab + "\n" + ep9.dyn : ep9.ab); if (ei9) ctx += (ctx ? "\n\n" : "") + ei9; } } catch { /* advisory */ }
  try { // [미호출=중단] 턴 시작 시점 고지(강제는 Stop 차단이 담당 — 사람이 이유를 먼저 보게)
    if (typeof c.archiveHash === "string" && c.archiveHash && fs.existsSync(pretoolDistrustFileFor(ws))) ctx += (ctx ? "\n\n" : "") + "[" + t("서고 관문 중단", "archive gate halt") + "] " + pretoolHaltText(pretoolRegistration(), false).replace(/^⛔ /, ""); // [2026-10-09] 원인별 문구(등록 빠짐 vs 불리지 않음)
  } catch { /* 고지 실패 무해 */ }
  // [RULE-SUPPLY-CORRECTION ⑤ 2단계-나] 사용자 말 분류 결과 전달 — 사람의 차례·이 회사(Codex) 결과만 · 전달 기록은 출력 뒤(contextThen)
  let deliverPlan9 = null;
  if (!nonUtter9 && capFields && capFields.constraintRepoKey) {
    try {
      const CF9 = require("./classify.js");
      const dctx9 = { turnAnchor: String(turnId), repoKey: capFields.constraintRepoKey, provider: "codex", sessionId: sid };
      const pl9 = CF9.planDelivery(ws, dctx9);
      if (pl9 && pl9.deliver.length) { const blk9 = CF9.deliveryBlock(pl9.deliver, loadLang()); if (blk9) { ctx += (ctx ? "\n\n" : "") + blk9; deliverPlan9 = { results: pl9.deliver, ctx: dctx9 }; } }
    } catch { deliverPlan9 = null; /* advisory — 다음 사람의 차례에 다시 */ }
  }
  const body = turnSaved ? ctx : t("[Codex Bridge] 턴 상태 기록에 실패했습니다 — 이 턴 종료 시 검증 게이트가 턴 상태 재기록을 요구할 수 있습니다.\n\n","[Codex Bridge] Failed to record the turn state — the verification gate may ask to rewrite it when this turn stops.\n\n") + ctx;
  contextThen("UserPromptSubmit", preface ? preface + body : body, () => {
    recordCodexDirective(sid, ws, ic9.record);
    if (deliverPlan9) { try { require("./classify.js").markResultsDelivered(ws, deliverPlan9.results, deliverPlan9.ctx); } catch { /* 기록 실패=다음 사람의 차례에 다시 */ } }
  }); // [P-9] body가 비어도 전환 고지는 단독 출력 · 전달 기록은 출력 뒤
}
// [4b-2 §4-③] Codex PreToolUse — ①실측 표식 기록+불신 플래그 자동 해제(신뢰 회복=실측) ②Claude와 '같은'
// 게이트 판정(previewGateDecision 공용 — 서고 활성 시 preview 영수증까지 변경 도구 지속 차단·예외=미리보기
// 명령 자체·미도입/스냅샷 부재=무발동). 훅 안 LLM 호출 없음(존재 검사뿐).
function onPreTool(j, ws, sid, c) {
  // 표식=세션별(자기 sid 파일에만 씀 — 사후 훅이 같은 sid+같은 턴으로만 대조). 불신 해제는 '구현자 세션의
  // 실측'만 인정(1차 blocker① — 타 세션의 PreToolUse가 구현 세션이 만든 불신 플래그를 지우는 경로 차단).
  try { save(pretoolMarkerFile(sid, String(j.tool_use_id || "")), { schema: "codex-pretool-v1", ts: Date.now(), turnId: String(j.turn_id || ""), toolUseId: String(j.tool_use_id || "") }); } catch { /* 표식 실패=불신 감지가 보수적으로 남음 */ }
  if (!sameImplementer(ws, sid)) return;
  try { if (fs.existsSync(pretoolDistrustFileFor(ws))) fs.rmSync(pretoolDistrustFileFor(ws), { force: true }); } catch { /* 해제 실패=Stop 안내 유지 */ }
  const act = readCodexActive(sid) || {};
  const d9 = previewGateDecision({
    archiveHash: c.archiveHash,
    turnAnchor: act.constraintAnchor || "",
    snapshotHash: act.constraintSourceHash || "",
    wsKey: wsKeyFor(ws),
    toolName: String(j.tool_name || j.tool || ""),
    command: String((j.tool_input && j.tool_input.command) || ""),
  });
  if (d9 === "block") block(t(
    `⛔ 승인 서고(2층 수칙서) 활성 — 변경 도구를 쓰기 전에 '이번 작업 선별 수칙'을 먼저 받아야 합니다. 실행: node "${path.join(BRIDGE_DIR, "codex-bridge.js")}" selector-preview (그 영수증이 이 턴의 나머지 작업에 대해 이 관문을 엽니다)`,
    `⛔ Approved archive (two-tier rulebook) is active — pull the rules selected for THIS task before changing anything. Run: node "${path.join(BRIDGE_DIR, "codex-bridge.js")}" selector-preview (its receipt opens this gate for the rest of the turn)`));
}
function onTool(j, ws, sid, c) {
  if(!sameImplementer(ws,sid)) return;
  heartbeat(j, ws, sid, "PostToolUse");
  const f=stateFile(TURN_DIR,sid), s=read(f)||{schema:"codex-turn-v1",turnId:j.turn_id||"",workspace:ws,startedAt:Date.now(),lastActionAt:0,modified:false,permissionMode:j.permission_mode||""};
  const name=String(j.tool_name||j.tool||"");
  // PostToolUse에는 사전 스냅샷이 없으므로 Bash/MCP는 보수적으로 변경 가능 신호로 본다. 실제 git dirty만
  // 보다가 같은 턴 commit이나 비-git 쓰기를 놓쳐 검증을 우회하는 것보다 필요 시 한 번 더 검증하는 편이 안전하다.
  if(/^(Bash|apply_patch|Edit|Write|MultiEdit|NotebookEdit)$/i.test(name)||/^mcp__/i.test(name)){
    s.modified=true;s.lastActionAt=Date.now();
    // [4b-2 §4-③ 미호출=중단 감지] 서고 활성인데 '이 세션·이 턴'의 PreToolUse 표식 없이 변경 도구의 사후
    // 훅만 관측됨=사전 관문이 안 불리고 있다는 실측(신규 훅 신뢰 미승인 구간 포함) → ws 불신 플래그 기록.
    // 턴 결속(1차 blocker①): 과거 턴의 표식이 영구 신뢰로 남지 않게 marker.turnId=현재 턴 대조(사전·사후가
    // 같은 유도식 j.turn_id — 플랫폼이 도구 이벤트에 턴 id를 안 실으면 양쪽 다 빈 값으로 세션 결속 축퇴·결정론).
    // Stop이 이 플래그를 보고 승인 서고 활성 Codex 구현 작업을 중단시킨다(ask-start 후퇴 금지 — 설계 §4-③).
    if (typeof c.archiveHash === "string" && c.archiveHash) {
      try {
        // 호출별 대조+소비(pretoolObserveMarker) — 같은 턴의 이전 호출 표식이 뒤 호출의 미호출을 못 가림(2차 확인검증 blocker).
        if (!pretoolObserveMarker(sid, j)) { fs.mkdirSync(PRETOOL_DIR, { recursive: true }); atomicWrite(pretoolDistrustFileFor(ws), JSON.stringify({ schema: "codex-pretool-distrust-v1", ts: new Date().toISOString(), session: sid, tool: name, toolUseId: String(j.tool_use_id || ""), turn: String(j.turn_id || "") })); }
      } catch { /* 기록 실패=다음 관측이 재시도 */ }
    }
  }
  if(!save(f,s))save(f,s); // 저장 실패 침묵 금지 — 1회 재시도(끝내 실패하면 Stop의 정확 판독이 차단으로 잡는다)
}
function scoutGate(j, ws, sid, c, s) {
  if(c.scoutMode!=="on" || j.permission_mode!=="plan") return false;
  let target=ws, st=null;
  try { target=resolveScoutRepo(ws,c).repo; st=scoutMapStatus(target); } catch { return false; }
  if(!st || st.state==="fresh") return false;
  try { if(require("./scout-auto.js").stopOf(target)) return false; } catch { /* 판독 실패=기존 경로 */ } // [D-2026-12-21-scout-last-stage] 연달아 결과가 없어 멈춘 정찰은 여기서도 돌리게 하지 않는다(다시 돌리기는 사용자 몫)
  try { const rd9=require("./contract-lib.js").scoutArmReadiness(ws,c); if(rd9 && !rd9.ready) return false; } catch { /* 판독 실패=기존 경로 */ } // [묶음 (다)] 담당 미준비(명령줄/키 없음)=따라 할 수 없는 지시로 막지 않음
  const n=bump(SCOUT_ATTEMPT_DIR,sid,j.turn_id||s.turnId||""); if(n>MAX_SCOUT_ATTEMPTS)return false;
  let health=""; try{health=scoutHealthLine(target,loadLang()==="en")||"";}catch{}
  let runner="scope-scout-self.js"; try{ const e9=scoutArmView(ws).eff; if(e9==="deepseek") runner="scope-scout-deepseek.js"; else if(e9==="codex") runner="scope-scout-codex.js"; }catch{ /* 판독 실패=기본 */ } // 탐색 담당 선택 반영(scoutArm 1차 blocker③·P6: codex 포함)
  block(t(`플랜 확정 전 3트랙 지도가 ${st.state} 상태입니다. \`${require("./contract-lib.js").bridgeCmd(runner, `"${target}"`)}\`로 공용 지도·일지를 갱신한 뒤 계속하세요. ${health}`, `Before finalizing the plan, the shared 3-track map is ${st.state}. Run \`${require("./contract-lib.js").bridgeCmd(runner, `"${target}"`)}\`, update the shared map/journal, then continue. ${health}`));
  return true;
}
function onStop(j, ws, sid, c) {
  // P-6(설계 v5.1): 역할 판독은 role lock 아래 links 1회 파싱 — sameImplementer의 독립 재판독은 같은 sid로
  // 갔다 돌아온 ABA를 revision과 다른 시점에 읽는 경합이 있어 폐기. 잠금 실패가 훅 최상위 catch(성공 삼킴)로
  // 새면 게이트가 fail-open이므로 여기서 명시 block(fail-closed·재시도 유도).
  let roleRes = null, roleErr = false;
  try { roleRes = readImplementerRecordLocked(ws); } catch { roleErr = true; }
  // 잠금 실패뿐 아니라 links.json 손상·판독 실패도 차단(fail-closed) — 손상을 '구현자 아님'으로 축소하면
  // 검증 없이 통과하는 fail-open이 된다(구현 검증 1차 지적). '파일 없음'만 정상(record=null)으로 조용히 종료.
  if (roleErr || !roleRes || roleRes.ok === false) { block(t(`역할 상태를 판정할 수 없습니다(${roleErr ? "잠금 실패" : (roleRes && roleRes.reason) || "판독 실패"}). links.json 상태를 확인·복구한 뒤 종료를 다시 시도하세요.`, `Cannot judge the role state (${roleErr ? "lock failure" : (roleRes && roleRes.reason) || "read failure"}). Check/repair links.json, then retry stopping.`)); return; }
  const role = roleRes.record;
  if (!role || role.session !== sid) return;
  implStop = true; // [AUTO-LIVENESS §3-3] 구현 담당의 종료 — 막지 않고 끝나면 턴 끝으로 기록(다른 세션의 종료는 구현 턴을 끝내지 않음)
  heartbeat(j, ws, sid, "Stop");
  // 턴 상태도 정확 판독 — 부재·손상 시 startedAt=now 기본값을 만들면 edited=false → needed=false로 durable
  // 게이트를 건너뛰는 fail-open 통로가 된다(구현 검증 1차 지적). 구현 세션의 Stop인데 턴 상태가 없다면
  // 기록 유실·손상이므로 차단하고 재기록을 유도한다.
  const sRes = readCodexTurnStrict(sid, ws);
  if (!sRes.ok) { block(t(`이번 턴 상태를 읽을 수 없습니다(${sRes.reason}). 구현 대화에서 새 프롬프트를 한 번 보내 턴 상태를 재기록한 뒤 이어가세요.`, `Cannot read this turn's state (${sRes.reason}). Send one new prompt in the implementer conversation to rewrite the turn state, then continue.`)); return; }
  const s = sRes.turn;
  // [RULE-SUPPLY-CORRECTION ⑤ 3단계] 분류 결과 판단 관문 — 다른 종료 조건이 모두 통과한 자리에서만(검증 안내가 먼저). 반복 상한·경보는 classify.js 가 소유.
  const clsGate9 = () => { try { return require("./classify.js").classifyStopGate(ws, { turnAnchor: String(j.turn_id || s.turnId || ""), repoKey: String((readCodexActive(sid) || {}).constraintRepoKey || ""), provider: "codex", sessionId: sid }, { lang: loadLang() }); } catch { return null; } };
  // [4b-2 §4-③ 미호출=중단] 서고 활성+불신 플래그=이 프로젝트의 Codex 구현 작업 중단(후퇴 금지) —
  // 재개 조건=Codex 훅 신뢰 승인 후 PreToolUse가 실제 관측되면(onPreTool이 플래그 자동 해제) 재개.
  if (typeof c.archiveHash === "string" && c.archiveHash) {
    let dis9 = false; try { dis9 = fs.existsSync(pretoolDistrustFileFor(ws)); } catch { dis9 = false; }
    // [2026-10-09 실사고 — 같은 차례 종료 차단 126회] 중단 안내는 차례당 MAX_PRETOOL_HALT_BLOCKS 번만 막는다. 그 뒤로는 막지 않고 아래 일반 종료 관문(검증 등)을
    // 그대로 판정한다 — 작업 전 관문이 없으면 도구 실행 자체는 어차피 막을 수 없어, 반복 차단은 모델이 같은 말을 되풀이하며 사용자에게 떠넘기는 일만 만든다.
    // 원인(등록 빠짐 vs 불리지 않음)은 대시보드 Codex 훅 상태 경보가 계속 보여 준다.
    if (dis9) {
      const nP9 = bump(PRETOOL_ATTEMPT_DIR, sid, String(j.turn_id || s.turnId || (s.startedAt ? "t" + s.startedAt : ""))); // 차례 열쇠가 없으면 차례 시작 시각으로(빈 열쇠면 첫 차단 뒤 영영 안 막히는 일 방지)
      if (nP9 !== null && nP9 <= MAX_PRETOOL_HALT_BLOCKS) { block(pretoolHaltText(pretoolRegistration(), true)); return; }
    }
  }
  // [AUTO-LIVENESS §5-2·5-8] 정찰 자동 실행 — Claude 경로(verify-guard)와 같은 판정 함수. 결과 내용으로는 막지 않음 · 같은 턴 상한 뒤 통과.
  const sctx9={provider:"codex",sessionId:sid,turnAnchor:String(((readCodexActive(sid)||{}).constraintAnchor)||"")};
  if(sctx9.turnAnchor){ try{ const sg9=require("./scout-auto.js").gate(ws,sctx9,"stop",{contract:c}); if(sg9&&sg9.action==="hold"){block(sg9.text);return;} }catch{ /* 정찰 판정 실패=기존 판정 그대로 */ } }
  if(scoutGate(j,ws,sid,c,s)) return;
  const gitTs=gitChangedMaxMtime(ws); const edited=!!s.modified || gitTs>Number(s.startedAt||0);
  const planned=j.permission_mode==="plan";
  // [잔여 재검증 강제 2026-08-29] Claude 경로(verify-guard)와 같은 정본 마커 — needed 판정보다 앞(검증 불필요 턴도 잔여 미소비면 종료 불가 · 2회차 blocker②) — 앞 캠페인 마감의 "즉시 재검증"이 결속 통과로 소비되기 전엔 종료 불가.
  const vmCc=c.codexVerifyMode; // C-C 슬롯 스위치(모드별 분리 2026-07-15) — CL-C의 verifyMode와 독립
  const vmOff=vmCc==="off"; // [RULE-COMPLIANCE] off 모드=Claude 경로(verifyOff)와 같은 경계 — 검증·잔여 마커·판단 관문·상한을 보지 않고 자가점검만
  let residual=vmOff?null:readResidual(ws); let residualOk=true;
  if(residual){const rp=residualPending(ws,Number(s.startedAt||0)); if(rp.consumed.length&&!removeResidualItems(ws,rp.consumed.map((x)=>x.campaignId))) residualOk=false; else { if(rp.items.length) residualOk=false; if(rp.consumed.length) settleReverified(ws,sid,rp.consumed.map((x)=>x.campaignId)); } if(residualOk){residual=null;try{supersedeIntegrity(sid,"verify-residual-now",ws);}catch{}} else residual={items:rp.items.length?rp.items:residual.items};}
  const needed=vmCc==="always" || ((vmCc==="code"||vmCc==="plancode")&&edited) || (vmCc==="plancode"&&planned);
  const judgePending=vmOff?[]:judgeRequiredPending(ws); const judgeOk=judgePending.length===0; // [판단 관문 — 장치화 2026-08-30] Claude 경로(verify-guard)와 같은 정본 마커
  const lastReply=lastCodexAssistantText(rolloutForSession(j,sid));
  // [RULE-COMPLIANCE §3 B·F] Claude 경로(verify-guard)와 동형 — 유효 설정 재계산→앵커(codex-active, Stop 진입 heartbeat가 같은 턴 것을 보존) 대조·교체→블록 구조 검사.
  const anchorRC=readCodexActive(sid); const prevRC=anchorRC&&anchorRC.ruleCheck&&typeof anchorRC.ruleCheck==="object"?anchorRC.ruleCheck:null;
  const turnKindRC=s&&typeof s.permissionMode==="string"&&s.permissionMode?(s.permissionMode==="plan"?"plan":"normal"):"unknown";
  const eff=effectiveRuleCheck(c,"codex",turnKindRC,needed); // 핵심 지침 줄은 이 차례가 검증 대상일 때만 요구
  const turnIdRC=String(j.turn_id||s.turnId||"");
  let check={ok:true,why:"",verdict:null};
  if(anchorRC&&!ruleCheckSame(prevRC,eff)){ writeCodexRuleCheck(sid,ws,ruleCheckRecord(eff,turnIdRC)); if(eff.mode==="required"&&lastReply) check=eff.must?{ok:false,why:"rules-changed",verdict:null}:{ok:true,why:"",verdict:{skipped:"not-needed"}}; }
  else if(eff.mode==="required"&&lastReply){ const v=ruleCheckVerdict(lastReply,eff); check=v.ok?{ok:true,why:"",verdict:v}:{ok:false,why:v.reason,verdict:v}; }
  const checkOk=check.ok;
  const recordRuleCheck=(closedBy)=>{ if(eff.mode!=="required"||!lastReply||(check.verdict&&check.verdict.skipped)) return; try{appendRuleCheckRow(ws,{ts:new Date().toISOString(),host:"codex",session:sid,turnAnchor:turnIdRC,rulesFp:eff.rulesFp,rulesN:eff.rulesN,marks:closedBy==="check"&&check.verdict?check.verdict.marks:[],closedBy}); if(closedBy==="check") supersedeIntegrity(sid,"rule-check-missed",ws,{match:(e)=>String(e.session||"")===String(sid||"")});}catch{/* 가시성 채널 */} }; // 점검을 지킨 차례가 다시 나오면 같은 대화의 누락 경고를 닫는다(D-2026-12-22-alert-close-on-success)
  const camp9=(()=>{ const tid=String(j.turn_id||s.turnId||""); return tid?"cc:"+sid+":"+tid:""; })(); // 이 지시의 번호 — 끝 상태 기록 · 경보가 같은 번호를 싣는다(D-2026-12-22-instruction-end)
  const endCampaign=(state,extra)=>{ try{finishCampaign(ws,camp9,state,extra);}catch{/* 표시 전용 */} };
  if(!needed&&residualOk&&judgeOk&&checkOk){ const cg9=clsGate9(); if(cg9){block(cg9.block);return;} recordRuleCheck("check");try{writePhase("done",{session:sid,workspace:ws});}catch{} endCampaign("done"); return;} // 잔여 미소비·자가점검 누락이면 검증 불필요 턴이라도 아래 차단 흐름으로
  // 신선도에서 lastActionAt 제거(P-6 자기무효화 해소) — 검증 결과를 '회수하는' 도구 호출이 proof를 낡게
  // 만들지 않는다. 실제 파일 변경(dirty mtime)과 턴 시작만 본다. 커밋 은닉·회수 정당성은 durableProofGate의
  // HEAD OID·영수증 결속이 담당한다.
  const since=Math.max(Number(s.startedAt||0),gitTs||0);
  let gate=durableProofGate({ws,sid,eventTurnId:String(j.turn_id||""),stateTurnId:String(s.turnId||""),roleRevision:role.revision,since});
  if(gate.ok&&sctx9.turnAnchor){ try{ const pf9=path.join(BRIDGE_DIR,"proofs",String(sid||"_nosession").replace(/[^0-9a-zA-Z._-]/g,"_")+".json"); if(require("./scout-auto.js").proofPredatesStage(sctx9,pf9)) gate={ok:false,reason:"scout-stage-after-proof"}; }catch{ /* 판정 실패=기존 판정 */ } } // [AUTO-LIVENESS §5-2] 정찰 단계 마감 전에 시작한 검증은 인정하지 않음
  // [P-9 후보③ 2026-07-16] 성공 Stop은 done으로 '종결'한다 — 종전 rejudging 기록은 ①다음 프롬프트가 없으면
  // '반영중' 고아 잔존(모드 불일치 없이도) ②자동 전환 가드(phaseBusy)가 정상 완료 직후를 활성 턴으로 오인해
  // 다음 Claude 질문을 최대 25분 오차단(구현검증 1차 지적 2)의 원인. 검증 답 회수~Stop 사이의 '반영중'은
  // cmdAsk가 그대로 기록하므로 표시 흐름은 유지된다.
  if(gate.ok&&residualOk&&judgeOk&&checkOk){ const cg9=clsGate9(); if(cg9){block(cg9.block);return;} recordRuleCheck("check");try{writePhase("done",{session:sid,workspace:ws});}catch{} endCampaign("done"); return;}
  const turnId=String(j.turn_id||s.turnId||"");
  const campaignId=camp9;
  const progress=verifyCampaignProgress(ws,campaignId,effectiveVerifyBudget(c));
  const progressEpoch=crypto.createHash("sha1").update(JSON.stringify({campaignId,count:progress.count||0,budget:progress.budget||0,since,edited,planned,checkOk,ruleCheck:[eff.mode,eff.rulesFp||"",eff.rulesN].join("|"),roleRevision:role.revision,residual:residual?residual.items.map((x)=>x.campaignId).join(","):"",judge:judgePending.map((x)=>x.askId).join(",")})).digest("hex");
  const round=progress.tracked&&progress.budget>=1?`${progress.count}/${progress.budget}`:(progress.budget===0?t("무제한","unlimited"):t("미집계","untracked"));
  const capReached=!vmOff&&progress.tracked&&progress.budget>=1&&progress.count>=progress.budget; // off 모드=상한 마감 흐름 없음
  const handoffCtx=capReached?Object.assign(capHandoffContext(BRIDGE_DIR,ws,campaignId),{roundCount:progress.count,roundBudget:progress.budget}):null; // [P10] 마감문 회차 숫자 대조 재료
  const capCloseout=capReached?stopCloseoutCheck(ws,campaignId,handoffCtx,since,loadLang()==="en"?"en":"ko"):null; // [RULE-SUPPLY 묶음 3 §4] 답 본문 파싱 대신 제출·결속된 마감 기록(마지막 변경 뒤 제출+지금 문맥 재검사)
  const verifiedNow=gate.ok||!needed; // [2026-12-01] 상한에 닿았어도 이 턴에 결속된 검증이 있으면 마감 기록은 필요 없다(verify-guard.js 같은 자리 주석)
  const capOpen=capReached&&!verifiedNow&&!(capCloseout&&capCloseout.ok); // 상한인데 결속된 검증도 유효한 마감 기록도 없음(누락 경보·제출 안내는 이때만)
  let residualWriteFailed=false;
  if(capReached&&capCloseout.ok&&checkOk&&judgeOk){ { const cg9=clsGate9(); if(cg9){block(cg9.block);return;} } // [⑤ 3단계] 마감 수락 전에 · [RULE-COMPLIANCE] 마감 턴도 규칙 자가점검 · [묶음 3 · 검증 1회차 f-a812cc41] 판단 관문과 AND — 앞 캠페인 잔여 재검증은 상한 턴에 소비 불가라 다음 턴으로 이어짐(Claude 경로 주석 참조)
    let wroteOk=true;
    if(capCloseout.residualRisk==="now"){ const evLines=(handoffCtx&&Array.isArray(handoffCtx.evidence)?handoffCtx.evidence:[]).map((e)=>`${e.key} ${e.title}`); wroteOk=addResidual(ws,{campaignId,sourceAsk:(handoffCtx&&handoffCtx.source)||"",evidence:evLines,ts:new Date().toISOString()}); }
    if(wroteOk&&capCloseout.residualRisk==="now"){ const ko=`마감 기록 판단 "즉시 재검증" — 다음 턴 첫 검증이 통과할 때까지 완료 보고가 차단됩니다(요청문에 캠페인 id ${campaignId} 포함).`; const en=`Closeout record call "Verify now" — completion reports stay blocked until the next turn's first verification passes (its request must include campaign id ${campaignId}).`; let evOk=false; try{ evOk=appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,campaignId,kind:"verify-residual-now",severity:"warning",detail:t(ko,en),detailKo:ko,detailEn:en},{supersedeSameKindWs:true})===true; }catch{ evOk=false; } wroteOk=evOk; } // [2회차 blocker①] 노랑 경보 기록도 성공 조건(반환값 검사)
    if(wroteOk){
      recordRuleCheck("check");
      try{supersedeIntegrity(sid,"verify-handoff-missing",ws,{match:(e)=>!e.campaignId||e.campaignId===campaignId});}catch{} // 다른 지시의 누락은 이 마감으로 풀리지 않는다
      try{writePhase(capCloseout.needsUserDecision?"held":"cap-settled",{session:sid,workspace:ws,round:progress.count});}catch{}
      endCampaign(capCloseout.needsUserDecision?"held":"cap-settled",{residualRisk:capCloseout.residualRisk,armed:capCloseout.residualRisk==="now",closeoutId:capCloseout.row&&capCloseout.row.id});
      return;
    }
    residualWriteFailed=true; // 마커 미기록=마감 미수락(fail-closed)
  }
  const n=bump(ATTEMPT_DIR,sid,turnId,progressEpoch);
  if(n===null){
    if(capOpen){
      const ko=(handoffCtx&&handoffCtx.passNoFindings)?`검증 상한 ${round} 도달 — 마지막 판정은 통과였고 열린 지적도 없지만, 통과 이후의 수정이 검증되지 않은 채 턴이 끝났습니다(잔여 수정=미검증). 이 경고는 '확인함'으로 닫습니다.`:`검증 상한 ${round}에 도달했지만 마지막 지적의 수용·반박·보관함·사용자 판단 분류(마감 기록)가 제출되지 않았고, 종료 안내 횟수도 기록하지 못했습니다. 이 빨강은 그냥 지나치면 안 됩니다. 구현 담당이 마감 기록을 제출한 뒤에만 작업을 닫으세요.`;
      const en=(handoffCtx&&handoffCtx.passNoFindings)?`Verification cap ${round} reached — the last verdict passed with no open findings, but edits made after that pass ended the turn unverified. Dismiss this alert with 'Acknowledged'.`:`Verification cap ${round} was reached without the required accept/rebut/park/user-decision closeout record being submitted, and the stop-reminder count could not be stored. Do not ignore this red alert: treat the work as closed only after the implementer submits the closeout record.`;
      try{appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,campaignId,kind:(handoffCtx&&handoffCtx.passNoFindings)?"verify-incomplete":"verify-handoff-missing",severity:"error",detail:t(ko,en),detailKo:ko,detailEn:en});}catch{}
    }
    // [2026-12-01] 되풀이 횟수를 저장하지 못해 더 막지 못하고 내보내는 자리. 결속된 검증이 있고(또는 검증 대상이 아니고) 자가점검만 남은 턴을
    // '검증 미완'으로 적지 않는다 — 반복 상한 해제(아래)와 같은 기록(장부 '미기재' · 노랑 1건)을 남기고 끝 상태는 정상 완료.
    if(verifiedNow&&residualOk&&judgeOk&&!residualWriteFailed){
      { const cg9=clsGate9(); if(cg9){block(cg9.block);return;} } // 반복 상한 해제 갈래와 같은 순서 — 사용자 말 분류 결과의 판단 대기가 남았으면 정상 완료로 적지 않는다(그 관문은 자기 횟수 상한을 따로 가짐)
      if(eff.mode==="required"&&!checkOk){ recordRuleCheck("attempt-cap"); try{appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,kind:"rule-check-missed",severity:"warning",detail:"이 턴이 규칙 자가점검 블록 없이 끝났습니다(되풀이 횟수를 저장하지 못해 안내 없이 종료) — 장부에 '미기재'로 남았습니다.",detailKo:"이 턴이 규칙 자가점검 블록 없이 끝났습니다(되풀이 횟수를 저장하지 못해 안내 없이 종료) — 장부에 '미기재'로 남았습니다.",detailEn:"This turn ended without the rule self-check block (the repeat count could not be stored, so it ended without a reminder) — recorded as 'missing' on the ledger."},{supersedeSameKindWs:true});}catch{} }
      try{writePhase("done",{session:sid,workspace:ws});}catch{} endCampaign("done"); return;
    }
    try{writePhase("incomplete",{session:sid,workspace:ws});}catch{} endCampaign("incomplete",{budget:progress.budget}); return;
  }
  if(n>MAX_VERIFY_ATTEMPTS){
    if(eff.mode==="required"&&!checkOk){ recordRuleCheck("attempt-cap"); try{appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,kind:"rule-check-missed",severity:"warning",detail:"이 턴이 규칙 자가점검 블록 없이 끝났습니다(반복 차단 상한 해제) — 장부에 '미기재'로 남았습니다.",detailKo:"이 턴이 규칙 자가점검 블록 없이 끝났습니다(반복 차단 상한 해제) — 장부에 '미기재'로 남았습니다.",detailEn:"This turn ended without the rule self-check block (repeat-block cap released) — recorded as 'missing' on the ledger."},{supersedeSameKindWs:true});}catch{}
      if(verifiedNow&&residualOk&&judgeOk&&!residualWriteFailed){ const cg9=clsGate9(); if(cg9){block(cg9.block);return;} try{writePhase("done",{session:sid,workspace:ws});}catch{} endCampaign("done"); return; } } // [RULE-COMPLIANCE §3 C] 자가점검만 실패=노랑 1건으로 종료(거짓 빨강 금지)
    if((residual&&!residualOk)||residualWriteFailed){ const ids9=residualWriteFailed?campaignId:residual.items.map((x)=>x.campaignId).join(", "); const ko=residualWriteFailed?`"즉시 재검증" 판단(캠페인 ${ids9})의 마커 기록에 실패해 실행 강제를 걸지 못한 채 턴이 끝났습니다 — 디스크를 확인한 뒤 응답을 다시 마치면 제출된 마감 기록으로 저장을 재시도합니다.`:`"즉시 재검증" 판단(캠페인 ${ids9})이 이행되지 않은 채 턴이 끝났습니다 — 다음 턴에도 계속 차단됩니다.`; const en=residualWriteFailed?`The "Verify now" marker for campaign ${ids9} could not be written, so enforcement is not armed — check the disk; finishing the reply again retries the write with the submitted closeout record.`:`The "Verify now" call (campaign ${ids9}) was not carried out before the turn ended — it keeps blocking next turns.`; try{appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,kind:"verify-residual-now",severity:"error",detail:t(ko,en),detailKo:ko,detailEn:en},{supersedeSameKindWs:true});}catch{} try{writePhase("incomplete",{session:sid,workspace:ws});}catch{} endCampaign("incomplete",{budget:progress.budget}); return; }
    if(capOpen){
      const ko=(handoffCtx&&handoffCtx.passNoFindings)?`검증 상한 ${round} 도달 — 마지막 판정은 통과였고 열린 지적도 없지만, 통과 이후의 수정이 검증되지 않은 채 턴이 끝났습니다(잔여 수정=미검증). 이 경고는 '확인함'으로 닫습니다.`:`검증 상한 ${round}에 도달했지만 마지막 지적의 수용·반박·보관함·사용자 판단 분류(마감 기록)가 제출되지 않았습니다. 이 빨강은 그냥 지나치면 안 됩니다. 구현 담당이 마감 기록을 제출한 뒤에만 작업을 닫으세요.`;
      const en=(handoffCtx&&handoffCtx.passNoFindings)?`Verification cap ${round} reached — the last verdict passed with no open findings, but edits made after that pass ended the turn unverified. Dismiss this alert with 'Acknowledged'.`:`Verification cap ${round} was reached, but the required accept/rebut/park/user-decision closeout record was not submitted. Do not ignore this red alert: treat the work as closed only after the implementer submits the closeout record.`;
      try{appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,campaignId,kind:(handoffCtx&&handoffCtx.passNoFindings)?"verify-incomplete":"verify-handoff-missing",severity:"error",detail:t(ko,en),detailKo:ko,detailEn:en});}catch{}
    } else if(capReached){ // [묶음 3 · 검증 2회차 f-566d1887] 유효한 마감 기록은 있는데 다른 종료 조건(판단 관문 등)으로 반복 차단 상한에 닿음 — '마감 누락'이 아니라 일반 미완 경보(Claude 경로와 같은 종류)
      const sub9=!!(capCloseout&&capCloseout.ok); // [2026-12-01] 마감 기록 없이도 여기 올 수 있다(상한 회차에서 검증이 결속된 턴) — 낸 적 없는 기록을 '제출됐다'고 적지 않는다
      const ko=sub9?`검증 상한 ${round} — 마감 기록은 제출됐지만 판단 관문 등 다른 종료 조건이 처리되지 않은 채 반복 차단 상한으로 이 턴이 끝났습니다(이 턴 결과는 미완).`:`검증 상한 ${round} — 마감 기록이 필요 없는 턴(검증이 결속됐거나 검증 대상이 아님)인데 판단 관문 등 다른 종료 조건이 처리되지 않은 채 반복 차단 상한으로 이 턴이 끝났습니다(이 턴 결과는 미완).`;
      const en=sub9?`Verification cap ${round} — the closeout record was submitted, but another end condition (such as the judgment gate) was left unhandled and this turn ended at the repeat-block limit (this turn's result is incomplete).`:`Verification cap ${round} — this turn needs no closeout record (a verification is bound to it, or it is not subject to verification), but another end condition (such as the judgment gate) was left unhandled and this turn ended at the repeat-block limit (this turn's result is incomplete).`;
      try{appendIntegrityEvent({ts:new Date().toISOString(),session:sid,workspace:ws,campaignId,kind:"verify-incomplete",severity:"error",detail:t(ko,en),detailKo:ko,detailEn:en});}catch{}
    }
    try{writePhase("incomplete",{session:sid,workspace:ws});}catch{} endCampaign("incomplete",{budget:progress.budget}); return;
  }
  if(!judgeOk){block(t(`[판단 관문 · 실제 회차 ${round}] 구현자 판단이 기록되지 않은 판정이 ${judgePending.length}건 있어 이 턴을 끝낼 수 없습니다: ${judgePending.map((x)=>`${x.askId} [${x.reason}]`).join(", ")}. 기록: node "${path.join(BRIDGE_DIR,"codex-bridge.js")}" round-judge <askId> <close-oos|re-verify|escalate --decision <id>> --note "근거" — escalate(사용자 방향 질문)는 먼저 decisions raise 로 결정 장부 항목을 만들어야 합니다.`,`[Judgment gate · actual round ${round}] ${judgePending.length} verdict(s) still need the implementer's judgment: ${judgePending.map((x)=>`${x.askId} [${x.reason}]`).join(", ")}. Record: node "${path.join(BRIDGE_DIR,"codex-bridge.js")}" round-judge <askId> <close-oos|re-verify|escalate --decision <id>> --note "..." — escalate needs a decision made first with decisions raise.`));return;}
  if(capReached&&capCloseout&&capCloseout.ok&&!checkOk){block(ruleCheckInstruction(loadLang()==="en"?"en":"ko",eff,check.verdict,check.why));return;} // [RULE-COMPLIANCE] 마감 기록은 맞는데 자가점검 없음
  if(!checkOk&&verifiedNow&&residualOk){block(ruleCheckInstruction(loadLang()==="en"?"en":"ko",eff,check.verdict,check.why));return;} // [RULE-COMPLIANCE] 검증은 됐거나 불필요한데 자가점검만 없음
  if(residualWriteFailed){block(t(`[잔여 재검증 마커 기록 실패] 마감문의 "즉시 재검증" 판단(마커 또는 노랑 경보)을 저장하지 못했습니다(디스크). 제출한 마감 기록은 그대로 유효합니다 — 디스크를 확인하고 응답을 다시 마치면 저장을 재시도합니다(다시 제출할 필요 없음). 마커·경보가 남기 전에는 마감이 인정되지 않습니다.`,`[Residual marker/alert write failed] Your closeout called "Verify now" but the marker or the yellow alert could not be written (disk). Your submitted closeout record stays valid — check the disk and finish the reply again to retry (no resubmission needed); the turn is not settled until both the marker and the alert exist.`));return;}
  if(capOpen){block(capHandoffInstruction(loadLang()==="en"?"en":"ko",round,gate.reason,handoffCtx,capCloseout&&capCloseout.detail));return;}
  if(residual&&!residualOk){block(t(`[잔여 재검증 미이행 · 실제 회차 ${round}] 직전 캠페인 ${residual.items.map((x)=>x.campaignId).join(", ")} 마감에서 "즉시 재검증"으로 판단한 미검증분이 아직 검증되지 않았습니다. 남은 캠페인 id마다 이번 턴에서 \`node "${path.join(BRIDGE_DIR,"codex-bridge.js")}" ask-start --allow-new "[잔여 재검증 ${residual.items[0].campaignId}] <무엇을 검증할지>"\` 로 시작하세요 — 요청문에 그 캠페인 id 문자열이 그대로 들어가야 통과가 이 판단에 결속됩니다 — 그리고 \`ask-wait <job-id>\` 를 통과까지 반복하세요. 미검증분: ${residual.items.map((x)=>`[${x.campaignId}] ${(x.evidence||[]).join(" / ")||"(마감문 참조)"}`).join(" ‖ ")}`,`[Residual re-verification pending · actual round ${round}] The previous campaign(s) ${residual.items.map((x)=>x.campaignId).join(", ")} closed with the call "Verify now" and those changes are still unverified. For each pending campaign id start \`node "${path.join(BRIDGE_DIR,"codex-bridge.js")}" ask-start --allow-new "[residual re-verification ${residual.items[0].campaignId}] <what to verify>"\` — the request must contain the campaign id verbatim — then repeat \`ask-wait <job-id>\` until it passes. Unverified: ${residual.items.map((x)=>`[${x.campaignId}] ${(x.evidence||[]).join(" / ")||"(see the closeout)"}`).join(" ‖ ")}`));return;}
  block(t(`검증이 필요한 최종 상태인데 이번 턴에 결속된 통과 증명이 없습니다(실제 검증 회차 ${round} · 판정: ${gate.reason}). queued/running 내구 검증은 동시에 최대 1개만 두세요. \`node "${path.join(BRIDGE_DIR,"codex-bridge.js")}" ask-start --allow-new "<검증 요청>"\`으로 시작하고, 반환된 job id로 \`ask-wait <job-id>\`를 pending 동안 반복하세요. 완료된 실패 또는 이후 수정이 있으면 앞 작업을 끝낸 뒤 다음 회차를 순차적으로 시작하고, 통과하면 멈추세요.`, `The final state requires verification but has no pass proof bound to this turn (actual round ${round} · verdict: ${gate.reason}). At most one durable verification may be queued/running. Start it with \`node "${path.join(BRIDGE_DIR,"codex-bridge.js")}" ask-start --allow-new "<verification request>"\`, repeat \`ask-wait <job-id>\` while pending, then after a completed fail or later edit start the next round sequentially only after the prior job ends; stop on pass.`));
}

function main(raw){
  let j={};try{j=JSON.parse(raw)||{};}catch{return;}
  const sid=j.session_id||process.env.CODEX_THREAD_ID||""; if(!sid)return;
  // Capture before cleanup, config/workspace discovery, and rollout I/O. Each of those can be
  // slow enough for a newer conversation to change the role while this older hook is waiting.
  const roleRevision=codexRoleRevision();
  try{maybeCleanupState();}catch{}
  // 첫 턴에는 cwd로 프로젝트를 정하고 writeCodexActive가 세션별 앵커를 만든다. 이후 실제 작업 폴더가
  // 달라져도 같은 세션은 그 앵커를 우선한다(Claude configWs와 동일한 프로젝트 추적 불변조건).
  const ws=configWs({codexSessionId:sid,cwd:j.cwd||process.cwd()});
  const ev=j.hook_event_name||"";
  if(ev==="Stop") stopGuardCtx={ sid, ws:typeof ws==="string"?ws:"", turnKey:String(j.turn_id||"") }; // 종료 막기 공통 안전장치(사용량 보호) — 이 아래 모든 Stop 막기가 거친다
  // [P-9 자동 전환] 언어 슬롯 1회 스냅샷 — 손상 판정·계약 판독·(전환 시) 패치가 같은 슬롯에 결속(설계 ⓖ,
  // 구현검증 1차 지적 5: 한 슬롯의 손상을 보고 다른 슬롯을 전환하는 어긋남 차단).
  const lang=loadLang();
  // 계약 파일이 '존재하는데 손상'이면 모드 권위를 판정할 수 없다 — loadContract의 기본값 축소로 C-C 훅
  // 전체가 조용히 꺼지는 fail-open 차단(구현 검증 2차 지적 2). 부재(absent)는 legacy 기본값으로 정상 진행.
  // Stop뿐 아니라 '사람이 시작한 질문'(vscode-user UserPromptSubmit)도 차단(1차 지적 3a — Claude 측 손상
  // 차단과 대칭). exec/미상 세션 프롬프트는 침묵 유지: 브릿지가 모는 검증 실행까지 차단하면 손상 복구 중
  // 진행 중 검증이 죽는다.
  if(contractReadState(ws,lang)==="corrupt"){
    if(ev==="Stop")block(t("프로젝트 계약 파일이 손상되어 이번 종료를 판정할 수 없습니다. 대시보드에서 계약을 다시 저장한 뒤 종료를 재시도하세요.","The project contract file is corrupt, so this stop cannot be judged. Re-save the contract from the dashboard, then retry stopping."));
    // 손상 분기도 4분류(3차 지적 2): vscode-user뿐 아니라 unknown(판정 불가 — 실사용자일 수 있음)도 차단.
    // exec/other(확정 비대상)만 침묵 — 손상 복구 중 브릿지가 모는 진행 검증 실행을 죽이지 않기 위함.
    else if(ev==="UserPromptSubmit"){
      const src=classifyPromptSource(j,sid);
      if(src==="vscode-user"||src==="unknown")block(t("프로젝트 계약 파일이 손상되어 운용 모드·검증 설정을 판정할 수 없습니다. 대시보드에서 계약을 다시 저장한 뒤 프롬프트를 다시 보내세요.","The project contract file is corrupt, so the harness mode and verification settings cannot be judged. Re-save the contract from the dashboard, then resend the prompt."));
    }
    return;
  }
  let c;try{c=loadContract(ws,lang);}catch{return;}
  let preface="",prePinned=null;
  if(c.harnessMode!=="codex-codex"){
    const sw=autoSwitchToCodex(j,ws,sid,ev,lang,roleRevision);
    if(!sw.ok)return; // silent(자격 없음) 또는 block/안내 출력 완료 — 물러남 유지
    c=sw.contract; preface=sw.notice; prePinned=sw.pinned||null;
  }
  if(ev==="SessionStart")return onSessionStart(j,ws,sid,c,roleRevision);
  if(ev==="UserPromptSubmit")return onPrompt(j,ws,sid,c,roleRevision,preface,prePinned);
  if(ev==="PreToolUse")return onPreTool(j,ws,sid,c); // [4b-2] 사전 관문(실측 표식+게이트) — 사후(onTool)와 분리
  if(ev==="PostToolUse")return onTool(j,ws,sid,c);
  if(ev==="Stop"){
    // 검증 게이트만은 미지 예외도 성공으로 새면 안 된다(sReal 잔재 ReferenceError 무음 통과 실사고 —
    // 구현 검증 2차 지적 1). 상세는 stderr, 사용자에겐 사유 코드만.
    // [AUTO-LIVENESS §3-3 · 묶음 A 남은 일] Codex 구현 담당도 턴 끝을 기록 — 구현 담당의 종료를 막지 않고 통과시켰을 때만(Claude 경로 verify-guard 와 같은 규칙).
    try{ const r9=onStop(j,ws,sid,c); if(implStop&&!stopBlocked){ try{require("./enrich-wait.js").markTurnEnd(ws,undefined,"codex:"+String(sid));}catch{/* 기록 실패=다음 턴 시작이 정리 */} } return r9; }
    catch(e){try{process.stderr.write("codex-hook Stop internal error: "+String(e&&e.stack||e)+"\n");}catch{/* 진단 실패 무해 */}
      block(t("Stop 판정 내부 오류(internal-error) — 잠시 후 종료를 다시 시도하세요.","Internal error while judging Stop (internal-error) — retry stopping shortly."));return;}
  }
}
// 최외곽 예외 처리 — Stop 이벤트만은 전처리(configWs·계약 판독 등)의 미지 예외도 성공으로 새면 안 된다
// (구현 검증 3차 지적 2: cwd 비문자열 페이로드로 전처리 예외→exit 0 실측). 그 외 이벤트는 기존대로 무해 종료.
// [P-9 4차] 테스트 주입구: 훅 실행(require.main)일 때만 stdin을 구동 — 테스트는 require로 내부 결정 함수
// (역할 세대 CAS 원복 등)를 실행 반례로 검증한다(두 프로세스 경합을 단일 프로세스에서 결정론 재현).
if (require.main !== module) {
  module.exports = { classifyPromptSource, revertOnPinFailure, revertSwitchIfRoleUnchanged, heartbeat, implementerContext, onPreTool, pretoolMarkerFile, pretoolDistrustFileFor, pretoolObserveMarker, PRETOOL_DIR, PRETOOL_ATTEMPT_DIR, MAX_PRETOOL_HALT_BLOCKS, pretoolRegistration, pretoolHaltText, STOP_GUARD_DIR, MAX_IDLE_STOP_REPEATS, MAX_STOP_BLOCKS_PER_TURN, stopGuardAllows, stopCapAlarmId, stopAlarmSentFile, STOP_ALARM_SENT_DIR, preDispatchStopBlock, onStop };
} else {
let buf="";process.stdin.setEncoding("utf8");process.stdin.on("data",d=>buf+=d);process.stdin.on("end",()=>{try{main(buf);}catch(e){
  try{
    const m9=preDispatchStopBlock(buf,e);
    if(m9!==null)jsonOut({decision:"block",reason:m9});
  }catch{/* 마지막 방벽 — 어떤 실패도 훅 프로세스를 비정상 종료시키지 않음 */}
  process.exit(0);
}});process.stdin.on("error",()=>process.exit(0));
}
