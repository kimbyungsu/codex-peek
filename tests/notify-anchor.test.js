"use strict";
/*
 * [HARNESS-STRUCTURE §B2 3차 · 2026-09-12] 배경 작업 완료 알림은 사람의 발화가 아니다 — UserPromptSubmit 훅이 알림 봉투(<task-notification>)로
 * 시작하는 프롬프트를 받으면 같은 세션의 직전 앵커(ts·스냅샷 지문)를 잇고 라이브 라운드를 리셋하지 않는다.
 * 실측 사고(2026-09-12): 긴 시험을 배경에서 돌린 턴에서 알림마다 앵커가 새로 찍혀 캠페인 회차 상한이 매번 0 으로 되돌아가고(같은 세션에 캠페인 6개·전부 1회차),
 * 선별 관문이 알림마다 다시 닫혔으며 화면 라운드가 '준비'에 고착됐다. 격리 CODEX_BRIDGE_HOME 실행 시험.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "na-"));
process.env.CODEX_BRIDGE_HOME = HOME;
const CL = require("../bridge/contract-lib.js");
const INJECT = path.join(__dirname, "..", "bridge", "contract-inject.js");
const A = path.join(HOME, "projA"); fs.mkdirSync(A, { recursive: true });
const SID = "notify-sess-1";
const envBase = Object.assign({}, process.env, { CODEX_BRIDGE_HOME: HOME });
delete envBase.CLAUDE_PROJECT_DIR; delete envBase.CLAUDE_CODE_SESSION_ID;
const anchorFile = path.join(HOME, "active", SID + ".json");
const readAnchor = () => JSON.parse(fs.readFileSync(anchorFile, "utf8"));
const runInject = (prompt, extra) => cp.spawnSync(process.execPath, [INJECT], { input: JSON.stringify(Object.assign({ hook_event_name: "UserPromptSubmit", session_id: SID, cwd: A, prompt, permission_mode: "default" }, extra || {})), cwd: A, encoding: "utf8", timeout: 30000, env: envBase });
const NOTICE = "<task-notification>\n<task-id>bg123</task-id>\n<status>completed</status>\n<summary>Background command \"npm test\" completed (exit code 0)</summary>\n</task-notification>";
let n = 0;
const t = (name, fn) => { n++; fn(); console.log(`  ✅ [${n}] ${name}`); };

t("판별(순수): origin.kind 또는 본문 전체가 <task-notification> 봉투만인 프롬프트만 알림 — 봉투 앞뒤에 사람의 글이 있으면(중간 인용 포함) 발화", () => {
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE }), true);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: "  \n" + NOTICE }), true);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: "x", origin: { kind: "task-notification" } }), true);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: "알림이 이렇게 왔어: " + NOTICE }), false);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: "고쳐줘" }), false);
  assert.strictEqual(CL.isSystemNotificationHook(null), false);
});

t("세션 첫 훅이 알림이면(이을 앵커 없음) 보통 턴으로 앵커를 쓴다", () => {
  const r = runInject(NOTICE);
  assert.strictEqual(r.status, 0, r.stderr);
  const a = readAnchor();
  assert.ok(a.claudeSession === SID && typeof a.ts === "string", "anchor written");
});

let a1 = null;
t("사람의 발화 → 새 앵커(ts·스냅샷 지문 갱신) + 라이브 라운드 0", () => {
  const before = readAnchor();
  const r = runInject("첫 요청입니다");
  assert.strictEqual(r.status, 0, r.stderr);
  a1 = readAnchor();
  assert.ok(a1.ts !== before.ts || a1.constraintAnchor !== before.constraintAnchor, "new turn anchor");
  assert.ok(a1.constraintAnchor && a1.constraintSourceHash, "snapshot bound");
  assert.strictEqual(CL.claudeCampaignAnchor(SID).campaignId, "cl:" + SID + ":" + a1.ts);
});

t("알림 훅 → 같은 세션의 직전 앵커를 잇는다(ts·스냅샷 지문 동일 → 캠페인 키·선별 관문 결속 유지)", () => {
  CL.writePhase("codex-verifying", { round: 3, session: SID, workspace: A }); // 라운드가 진행 중인 화면 상태 재현
  // [2026-11-22] '검증 중' 표시는 그 검증이 실제로 돌 때만 그대로 둔다(contract-lib verifyRunningFor) — 이 시험 프로세스를 검증 실행으로 잡아 실제 상황을 만든다
  const act0 = CL.claimAskActive(A, "na-live", "resume"); assert.ok(act0.claimed, "검증 진행 표식 잡음");
  const r = runInject(NOTICE);
  CL.clearAskActive(A, act0.rec.token);
  assert.strictEqual(r.status, 0, r.stderr);
  const a2 = readAnchor();
  assert.strictEqual(a2.ts, a1.ts, "ts carried");
  assert.strictEqual(a2.constraintAnchor, a1.constraintAnchor, "turn anchor carried");
  assert.strictEqual(a2.constraintSourceHash, a1.constraintSourceHash, "snapshot hash carried (no new snapshot)");
  assert.strictEqual(CL.claudeCampaignAnchor(SID).campaignId, "cl:" + SID + ":" + a1.ts, "campaign id unchanged");
  const ph = JSON.parse(fs.readFileSync(path.join(HOME, "phase.json"), "utf8"));
  assert.strictEqual(ph.round, 3, "live round not reset by a notification");
  assert.strictEqual(ph.phase, "codex-verifying", "phase not reset by a notification");
});

t("알림 뒤 다시 사람의 발화 → 새 앵커·라운드 0(알림이 턴 경계를 대신하지 않는다)", () => {
  const r = runInject("두 번째 요청");
  assert.strictEqual(r.status, 0, r.stderr);
  const a3 = readAnchor();
  assert.ok(a3.ts >= a1.ts && a3.constraintAnchor !== a1.constraintAnchor, "new turn after a real prompt");
  const ph = JSON.parse(fs.readFileSync(path.join(HOME, "phase.json"), "utf8"));
  assert.strictEqual(ph.round, 0);
  assert.strictEqual(ph.phase, "claude-working");
});

t("origin.kind 표식만 있는 입력(본문 봉투 없음)도 알림으로 잇는다", () => {
  const before = readAnchor();
  const r = runInject("Background command finished", { origin: { kind: "task-notification" } });
  assert.strictEqual(r.status, 0, r.stderr);
  const a4 = readAnchor();
  assert.strictEqual(a4.ts, before.ts);
  assert.strictEqual(a4.constraintAnchor, before.constraintAnchor);
});

t("[구현 검증 1판 blocker] 봉투 밖에 사람의 글이 있으면 발화 — 선두 태그만으로 알림 판정 금지", () => {
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: "<task-notification> 이 내용을 설명해줘" }), false);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE + "\n이거 뭐야?" }), false);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE + "\n\n" + NOTICE }), true, "봉투 두 개(연속 알림)는 알림");
  const before = readAnchor();
  const r = runInject("<task-notification> 이 내용을 설명해줘");
  assert.strictEqual(r.status, 0, r.stderr);
  const a = readAnchor();
  assert.notStrictEqual(a.constraintAnchor, before.constraintAnchor, "사람 발화 → 새 앵커");
});

t("transcript 에 같은 원문의 human 레코드가 있으면(사용자가 알림 원문을 통째로 붙여넣음) 발화 — verify-guard 와 같은 구조 표식이 권위", () => {
  const tx = path.join(HOME, "tx-human.jsonl");
  const rec = (origin, text) => JSON.stringify({ type: "user", sessionId: SID, timestamp: new Date().toISOString(), ...(origin ? { origin: { kind: origin } } : {}), message: { role: "user", content: [{ type: "text", text }] } });
  fs.writeFileSync(tx, [rec("human", "앞선 질문"), JSON.stringify({ type: "assistant", message: { content: [] } }), rec("human", NOTICE)].join("\n") + "\n");
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE, transcript_path: tx }), false);
  const before = readAnchor();
  const r = runInject(NOTICE, { transcript_path: tx });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.notStrictEqual(readAnchor().constraintAnchor, before.constraintAnchor, "human 레코드가 있는 봉투 원문=발화 → 새 앵커");
  // 같은 원문이 task-notification 레코드면 알림 · 기록에 없으면(마지막 텍스트 user 가 다른 원문) 봉투 규칙으로 알림
  fs.writeFileSync(tx, [rec("human", "앞선 질문"), rec("task-notification", NOTICE)].join("\n") + "\n");
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE, transcript_path: tx }), true);
  fs.writeFileSync(tx, [rec("human", "앞선 질문")].join("\n") + "\n");
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE, transcript_path: tx }), true);
  assert.strictEqual(CL.isSystemNotificationHook({ prompt: NOTICE, transcript_path: path.join(HOME, "missing.jsonl") }), true, "transcript 없음=봉투 규칙");
  // 꼬리 판독: 큰 파일에서도 마지막 텍스트 user 레코드만 본다(전체 판독 없음)
  const big = path.join(HOME, "tx-big.jsonl");
  const filler = JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "x".repeat(4000) }] } });
  fs.writeFileSync(big, Array.from({ length: 800 }, () => filler).join("\n") + "\n" + rec("human", NOTICE) + "\n");
  const got = CL.lastTextUserRecordOf(big, 64 * 1024);
  assert.ok(got && got.text === NOTICE && got.origin && got.origin.kind === "human", "tail read finds the last text user record");
});

// [2026-11-22 사용자 지적 '진행 중인데 실시간 검증 배지가 빈칸'] 알림 차례도 진행 기록을 이 차례 것으로 — 규칙=contract-lib noticeTurnPhase
t("알림 차례의 진행 기록: 끝난 상태면 작업중(회차 유지) · 작업 단계는 단계·회차 그대로 시각·대화만 새로 · 검증 중은 그대로 · 다른 프로젝트 회차는 쓰지 않음", () => {
  const wsFile = CL.phaseFileFor(A);
  const old = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const seed = (o) => { const s = JSON.stringify(Object.assign({ workspace: A, ts: old }, o)); fs.writeFileSync(wsFile, s); fs.writeFileSync(path.join(HOME, "phase.json"), s); };
  const ph = () => JSON.parse(fs.readFileSync(wsFile, "utf8"));
  // ① 앞 차례가 끝남(회차 2)인데 알림으로 새 차례가 열림 → 작업중 · 회차 2 · 이 대화 · 새 시각(종전: 끝남이 남아 배지 빈칸)
  seed({ phase: "done", round: 2, session: SID });
  let r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  let p = ph(); assert.ok(p.phase === "claude-working" && p.round === 2 && p.session === SID && Date.parse(p.ts) > Date.parse(old) + 3600 * 1000, "끝남 → 작업중(회차 유지) " + JSON.stringify(p));
  // ② 같은 대화의 검증 답 반영중(회차 3)이 오래됨 → 단계·회차 그대로 · 시각만 새로
  seed({ phase: "rejudging", round: 3, session: SID });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "rejudging" && p.round === 3 && p.session === SID && Date.parse(p.ts) > Date.parse(old) + 3600 * 1000, "같은 대화 반영중 유지 · 시각 새로 " + JSON.stringify(p));
  // ②-b [검증 1회차 blocker] 다른 대화가 남긴 반영중 4회차 → 이어 받지 않음(작업중 · 0회차 · 이 대화)
  seed({ phase: "rejudging", round: 4, session: "다른-대화" });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working" && p.round === 0 && p.session === SID, "★다른 대화의 단계·회차를 끌어오지 않음 " + JSON.stringify(p));
  // ③ 검증 요청 중이고 그 검증이 실제로 돎(검증 진행 표식의 실행이 살아 있음) → 그대로(알림이 '검증 중' 표시를 바꾸지 않는 계약 · 시각도 안 바꿈)
  seed({ phase: "codex-verifying", round: 4, session: SID });
  const act = CL.claimAskActive(A, "na-live-2", "resume"); assert.ok(act.claimed);
  r = runInject(NOTICE); CL.clearAskActive(A, act.rec.token); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "codex-verifying" && p.round === 4 && p.ts === old, "돌고 있는 검증 중 그대로 " + JSON.stringify(p));
  // ③-b [검증 1회차 blocker] 검증이 끝났는데 '검증 요청' 기록만 남음(살아 있는 실행 없음) → 작업중(같은 대화라 회차 4 유지)
  seed({ phase: "codex-verifying", round: 4, session: SID });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working" && p.round === 4 && p.session === SID && Date.parse(p.ts) > Date.parse(old) + 3600 * 1000, "★끝난 검증의 남은 기록은 작업중으로 " + JSON.stringify(p));
  // ③-c 선별 중: 진행 기록에 적힌 그 작업(jobId)이 이 프로젝트의 '선별'이고 작업자가 살아 있고 마감 전이면 그대로 · 실패로 끝났거나 마감이 지났으면 작업중
  const jobs = path.join(HOME, "ask-jobs"); fs.mkdirSync(jobs, { recursive: true });
  const jf = path.join(jobs, "ask-na-sel-1.json");
  const future = new Date(Date.now() + 3600 * 1000).toISOString(), past = new Date(Date.now() - 60 * 1000).toISOString();
  fs.writeFileSync(jf, JSON.stringify({ schema: "ask-job-v1", id: "ask-na-sel-1", workspace: A, state: "selecting", workerPid: process.pid, deadlineAt: future }));
  // [검증 2회차 blocker] 다른 프로젝트의 끝난 작업 기록이 더 최근에 9개 있어도 이 프로젝트의 선별을 정확히 본다(전에는 최근 8개만 훑어 놓쳤다)
  const others = Array.from({ length: 9 }, (_, i) => path.join(jobs, "ask-na-other-" + i + ".json"));
  others.forEach((f, i) => fs.writeFileSync(f, JSON.stringify({ schema: "ask-job-v1", id: "ask-na-other-" + i, workspace: path.join(HOME, "projB"), state: "succeeded", workerPid: null })));
  seed({ phase: "selecting", round: 0, session: null, jobId: "ask-na-sel-1" });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "selecting" && p.ts === old, "★작업자가 살아 있는 선별=그대로(다른 프로젝트 최근 기록 9개와 무관) " + JSON.stringify(p));
  others.forEach((f) => fs.unlinkSync(f));
  fs.writeFileSync(jf, JSON.stringify({ schema: "ask-job-v1", id: "ask-na-sel-1", workspace: A, state: "failed", workerPid: process.pid, deadlineAt: future }));
  seed({ phase: "selecting", round: 0, session: null, jobId: "ask-na-sel-1" });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working" && p.session === SID && p.jobId === null, "끝난 선별의 남은 기록=작업중(작업 번호 비움) " + JSON.stringify(p));
  fs.writeFileSync(jf, JSON.stringify({ schema: "ask-job-v1", id: "ask-na-sel-1", workspace: A, state: "selecting", workerPid: process.pid, deadlineAt: past }));
  seed({ phase: "selecting", round: 0, session: null, jobId: "ask-na-sel-1" });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working", "마감이 지난 작업(실행 번호가 살아 있어도)=작업중 " + JSON.stringify(p));
  fs.writeFileSync(jf, JSON.stringify({ schema: "ask-job-v1", id: "ask-na-sel-1", workspace: path.join(HOME, "projB"), state: "selecting", workerPid: process.pid, deadlineAt: future }));
  seed({ phase: "selecting", round: 0, session: null, jobId: "ask-na-sel-1" });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working", "작업 번호가 다른 프로젝트 작업이면(살아 있어도) 이 프로젝트의 선별로 보지 않음 " + JSON.stringify(p));
  fs.unlinkSync(jf);
  // ③-d [검증 2회차 주의] 강제 종료로 남은 진행 표식의 실행 번호가 재사용돼 살아 있어도, 표식이 90분보다 오래됐으면 끝난 검증으로 본다
  fs.mkdirSync(path.join(HOME, "ask-active"), { recursive: true });
  const af = CL.askActiveFileFor(A);
  fs.writeFileSync(af, JSON.stringify({ schema: "ask-active-v1", hash: "h", mode: "resume", startedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(), pid: process.pid, childPid: null, sessionId: null, token: "t" }));
  seed({ phase: "codex-verifying", round: 2, session: SID });
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working" && p.round === 2, "★2시간 된 진행 표식(실행 번호 재사용)=끝난 검증 → 작업중 " + JSON.stringify(p));
  fs.unlinkSync(af);
  // ③-e [검증 2회차 주의] 알림이 기록을 읽은 사이 검증이 새 단계를 적으면 덮지 않는다(같은 프로세스에서 읽기 사이에 새 기록을 끼워 재현)
  {
    seed({ phase: "rejudging", round: 1, session: SID });
    const wsF = CL.phaseFileFor(A), real = fs.readFileSync; let reads = 0;
    fs.readFileSync = function (f, ...rest) { const out = real.call(fs, f, ...rest); if (String(f) === wsF && ++reads === 1) fs.writeFileSync(wsF, JSON.stringify({ phase: "codex-verifying", round: 2, session: SID, workspace: A, ts: new Date().toISOString() })); return out; };
    let res; try { res = CL.noticeTurnPhase(A, "claude-working", SID); } finally { fs.readFileSync = real; }
    p = ph(); assert.ok(res.wrote === false && p.phase === "codex-verifying" && p.round === 2, "★읽은 뒤 새로 적힌 '검증 중 2회'를 옛 '반영중 1회'로 덮지 않음 " + JSON.stringify({ res, p }));
  }
  // ④ 이 프로젝트 진행 파일이 없고 공용 파일에 다른 프로젝트 회차 7 → 회차 0(다른 프로젝트 값 승계 금지)
  fs.unlinkSync(wsFile); fs.writeFileSync(path.join(HOME, "phase.json"), JSON.stringify({ phase: "rejudging", round: 7, session: SID, workspace: path.join(HOME, "projB"), ts: old }));
  r = runInject(NOTICE); assert.strictEqual(r.status, 0, r.stderr);
  p = ph(); assert.ok(p.phase === "claude-working" && p.round === 0 && p.session === SID, "다른 프로젝트 회차 안 씀 " + JSON.stringify(p));
});

console.log(`notify-anchor: ${n} passed`);
