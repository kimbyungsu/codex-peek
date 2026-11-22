// [2026-11-22 사용자 지적 '진행 중인데 실시간 검증 배지가 빈칸'] 실시간 검증 배지(진행 단계)는 진행 기록이 '검증 대기시간+5분'보다 오래되면 숨었다 —
// 진행 기록은 단계가 바뀔 때만 새로 적혀, 검증 답이 온 뒤 구현 담당이 45분 넘게 고치면 차례가 진행 중인데 빈칸이었다(2026-11-21 실측 하루 7구간 138분).
// 고침: 작업 단계(작업중·Codex 구현중·검증 답 반영중)는 차례 기록(bridge/enrich-wait.js)이 열려 있고 같은 대화이며 진행 기록이 그 차례 시작 이후일 때 계속 보인다.
// 이 시험은 빌드 산출물(out/extension.js)에서 판정 함수를 그대로 꺼내 실제로 실행한다. 알림 차례의 진행 기록은 tests/notify-anchor.test.js [9].
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const outExt = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); });

const pick = (s, head) => { const s0 = s.indexOf(head); if (s0 < 0) return ""; let i = s.indexOf("{", s0), d = 0; for (; i < s.length; i++) { if (s[i] === "{") d++; else if (s[i] === "}") { d--; if (d === 0) return s.slice(s0, i + 1); } } return ""; };
const line = (s, head) => { const a = s.indexOf(head); return a < 0 ? "" : s.slice(a, s.indexOf("\n", a)); };
const capL = line(outExt, "const LIVE_TURN_CAP_MS = "), phL = line(outExt, "const LIVE_WORK_PHASES = ");
const holds = pick(outExt, "function liveTurnHolds("), live = pick(outExt, "function computeLiveStage("), vholds = pick(outExt, "function liveVerifyState(");

console.log("[1] 꺼내기 — 산출물에 판정 함수와 상수가 있음");
ok(capL && phL && holds && live && vholds, "LIVE_TURN_CAP_MS · LIVE_WORK_PHASES · liveTurnHolds · liveVerifyState · computeLiveStage");

const WS = "d:/프로그래밍/에이전트 활용", SID = "sess-1";
const MIN = 60000, NOW = Date.parse("2026-11-21T12:00:00Z");
// 판정 실행기 — 진행 기록(phase)·차례 기록(turn)·검증 대기시간을 넣고 computeLiveStage 결과를 받는다
function run({ phase, turn, vt = 40, turnThrows = false, wsNow = WS, lib = null }) {
  const realNow = Date.now; Date.now = () => NOW;
  try {
    const fakeRequire = (p) => { if (/enrich-wait\.js$/.test(String(p))) return { readTurn: (w) => { if (turnThrows) throw new Error("판독 실패"); return String(w) === WS ? turn : null; } }; throw new Error("unexpected require " + p); };
    const fn = new Function("readPhaseRaw", "dashboardWorkspace", "normWs", "loadLinks", "clampVerifyTimeout", "PHASE_STALE_FLOOR_MS", "linkedRolloutRecentlyWritten", "tE", "require", "path", "BRIDGE_DIR", "bridgeLib",
      capL + "\n" + phL + "\n" + holds + "\n" + vholds + "\n" + live + "\nreturn computeLiveStage;")(
      () => phase || {}, () => wsNow, (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase(),
      () => ({ settings: { verifyTimeoutMin: vt } }), (v) => Number(v) || 8, 15 * MIN, () => false, (ko) => ko, fakeRequire, path, "/bridge", () => lib);
    return fn(null);
  } finally { Date.now = realNow; }
}
const ago = (m) => new Date(NOW - m * MIN).toISOString();
const openTurn = (startMinAgo, owner = "claude:" + SID) => ({ start: ago(startMinAgo), end: null, owner });

console.log("[2] 고친 길 — 작업 단계는 차례가 열려 있는 동안 계속 보임");
{
  const a = run({ phase: { phase: "rejudging", round: 2, session: SID, workspace: WS, ts: ago(60) }, turn: openTurn(120) });
  ok(a && a.key === "rejudge" && a.round === 2, "★검증 답 반영중 · 회차 2 · 60분 지남 · 차례 열림=보임(종전: 45분에 빈칸) " + JSON.stringify(a));
  const b = run({ phase: { phase: "claude-working", round: 0, session: SID, workspace: WS, ts: ago(90) }, turn: openTurn(90) });
  ok(b && b.key === "claude" && b.round === 0, "작업중(준비) · 90분 · 차례 시작과 같은 시각=보임 " + JSON.stringify(b));
  const c = run({ phase: { phase: "codex-implementing", round: 1, session: "cx-9", workspace: WS, ts: ago(80) }, turn: openTurn(100, "codex:cx-9") });
  ok(c && c.key === "claude" && c.round === 1, "Codex 구현중 · Codex 대화의 차례=보임 " + JSON.stringify(c));
}

console.log("[3] 숨는 것이 맞는 경우 — 끝난 차례 · 다른 대화 · 지난 차례의 단계 · 너무 오래됨 · 검증 단계 · 기록 없음");
{
  const P = { phase: "rejudging", round: 2, session: SID, workspace: WS, ts: ago(60) };
  ok(run({ phase: P, turn: { start: ago(120), end: ago(5), owner: "claude:" + SID } }) === null, "차례가 닫혔으면(종료 관문 통과) 숨김");
  ok(run({ phase: P, turn: openTurn(120, "claude:다른-대화") }) === null, "차례 주인이 다른 대화면 숨김");
  ok(run({ phase: P, turn: openTurn(30) }) === null, "진행 기록이 지금 차례 시작보다 앞이면(지난 차례 것) 숨김");
  ok(run({ phase: Object.assign({}, P, { ts: ago(7 * 60) }), turn: openTurn(8 * 60) }) === null, "넉넉한 한도 6시간을 넘으면(강제 종료로 닫힘이 빠진 경우) 숨김");
  ok(run({ phase: Object.assign({}, P, { session: null }), turn: openTurn(120) }) === null, "진행 기록에 대화가 없으면 차례와 맞댈 수 없어 종전 시간 기준(숨김)");
  ok(run({ phase: P, turn: null }) === null && run({ phase: P, turnThrows: true }) === null, "차례 기록이 없거나 못 읽으면 종전 시간 기준(숨김)");
  ok(run({ phase: { phase: "selecting", round: 0, session: SID, workspace: WS, ts: ago(60) }, turn: openTurn(120) }) === null, "검증 단계(선별)는 차례가 열려 있어도 종전 시간 기준(검증 작업은 자기 마감이 있음)");
  ok(run({ phase: { phase: "codex-verifying", round: 3, session: SID, workspace: WS, ts: ago(60) }, turn: openTurn(120) }) === null, "검증 요청 단계도 종전 시간 기준");
  ok(run({ phase: { phase: "done", round: 3, session: SID, workspace: WS, ts: ago(60) }, turn: openTurn(120) }) === null, "끝남 기록은 시간이 지나면 종전대로 숨김(작업 단계 아님)");
  ok(run({ phase: P, turn: openTurn(120), wsNow: "d:/다른 프로젝트" }) === null, "다른 프로젝트 창이면 숨김(창 격리 그대로)");
}

console.log("[4] 바뀌지 않은 것 — 45분 안의 기록은 차례 기록 없이도 보임");
{
  const a = run({ phase: { phase: "rejudging", round: 2, session: SID, workspace: WS, ts: ago(30) }, turn: null });
  ok(a && a.key === "rejudge", "30분 된 반영중=보임(차례 기록 안 읽음)");
  const b = run({ phase: { phase: "selecting", round: 0, session: null, workspace: WS, ts: ago(10) }, turn: null });
  ok(b && b.key === "selecting", "10분 된 선별=보임");
  const c = run({ phase: { phase: "rejudging", round: 2, session: SID, workspace: WS, ts: ago(50) }, turn: null, vt: 60 });
  ok(c && c.key === "rejudge", "검증 대기시간 60분이면 50분 된 기록도 시간 기준으로 보임(65분 기준)");
}

console.log("[5] 배선 — 작업 단계로 돌아가는 기록에 대화를 적음(선별 실패 · 알림 차례)");
{
  const w = fs.readFileSync(path.join(ROOT, "bridge", "ask-job-worker.js"), "utf8");
  ok(w.includes('const implSid9 = (job.constraintCtx && typeof job.constraintCtx.sessionId === "string" && job.constraintCtx.sessionId) || (typeof job.implementerSession === "string" && job.implementerSession) || null;')
    && w.includes('CL0.writePhase("claude-working", { workspace: String(job.workspace || ""), round: 0, session: implSid9 })'), "선별 실패 뒤 작업중 기록=그 검증 작업을 낸 대화(Claude=constraintCtx.sessionId · Codex↔Codex=implementerSession)");
  const ci = fs.readFileSync(path.join(ROOT, "bridge", "contract-inject.js"), "utf8"), ch = fs.readFileSync(path.join(ROOT, "bridge", "codex-hook.js"), "utf8");
  ok(ci.includes('require("./contract-lib.js").noticeTurnPhase(ws, "claude-working", hook.session_id || process.env.CLAUDE_CODE_SESSION_ID || "");')
    && ch.includes('require("./contract-lib.js").noticeTurnPhase(ws, "codex-implementing", sid);'), "알림 차례도 진행 기록을 이 차례 것으로(Claude·Codex 같은 함수)");
  ok(src.includes("if (Date.now() - ts > phaseStaleMs && !liveTurnHolds(ws, p, ts)"), "시간 기준을 넘으면 차례 기록을 본 뒤에만 숨김");
  // 실제 실행: 선별 실패 기록이 대화를 담는지(꺼낸 식을 그대로 평가)
  const expr = w.slice(w.indexOf("const implSid9 = ") + "const implSid9 = ".length, w.indexOf(";", w.indexOf("const implSid9 = ")));
  const ev = (job) => new Function("job", "return " + expr + ";")(job);
  ok(ev({ constraintCtx: { sessionId: "c-1" }, implementerSession: null }) === "c-1" && ev({ constraintCtx: null, implementerSession: "cx-2" }) === "cx-2" && ev({}) === null, "대화 고르기: Claude 대화 → Codex 구현 대화 → 없으면 null");
}

console.log("[6] [검증 1회차 blocker] 검증 경로의 진행 기록 대화=이 검증을 낸 구현 대화(Codex↔Codex 포함)");
{
  const br = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8");
  const wp = br.match(/writePhase\("(codex-verifying|claude-working|rejudging)",[^)]*\)/g) || [];
  ok(wp.length === 7 && wp.every((x) => x.includes("session: phaseSessionFor(ws)")) && !wp.some((x) => x.includes("claudeId()")), "검증 경로 진행 기록 7곳 모두 phaseSessionFor(ws) — Claude 대화 번호만 쓰던 claudeId() 없음 " + wp.length);
  const fnSrc = pick(br, "function phaseSessionFor(ws) {");
  const mk = (env, job, impl) => new Function("process", "readCanonicalEnvJob", "configWs", "implementerId", fnSrc + "\nreturn phaseSessionFor;")({ env }, () => (job ? { ok: true, job } : { ok: false }), () => "ws", () => impl);
  ok(mk({ CODEX_BRIDGE_JOB_PROMPT_FILE: "x" }, { constraintCtx: { sessionId: "cl-1" }, implementerSession: null }, "env-x")("ws") === "cl-1", "내구 작업(Claude)=작업 기록의 Claude 대화");
  ok(mk({ CODEX_BRIDGE_JOB_PROMPT_FILE: "x" }, { constraintCtx: null, implementerSession: "cx-7" }, "")("ws") === "cx-7", "★내구 작업(Codex↔Codex)=작업 기록의 구현 Codex 대화(종전 claudeId()=빈 값)");
  ok(mk({}, null, "cx-env")("ws") === "cx-env" && mk({ CODEX_BRIDGE_JOB_PROMPT_FILE: "x" }, null, "fallback")("ws") === "fallback", "내구 작업이 아니거나 기록을 못 읽으면 implementerId(ws)");
  // 그 값이 화면 판정과 맞물림 — Codex↔Codex 반영중(대화 cx-7)이 60분 지나도 Codex 차례(codex:cx-7)가 열려 있으면 보임
  const a = run({ phase: { phase: "rejudging", round: 2, session: "cx-7", workspace: WS, ts: ago(60) }, turn: openTurn(120, "codex:cx-7") });
  ok(a && a.key === "rejudge" && a.round === 2, "Codex↔Codex 반영중 · 60분 · Codex 차례 열림=보임 " + JSON.stringify(a));
  ok(run({ phase: { phase: "rejudging", round: 2, session: "", workspace: WS, ts: ago(60) }, turn: openTurn(120, "codex:cx-7") }) === null, "(대조) 대화가 빈 값이면 맞댈 수 없어 숨김 — 고치기 전 모습");
  // [검증 2회차 blocker] 검증 단계 진행 기록에 그 작업 번호 — 알림 차례가 그 작업 하나로 '실제로 도는지' 확인(최근 기록 훑기 없음)
  const w = fs.readFileSync(path.join(ROOT, "bridge", "ask-job-worker.js"), "utf8");
  ok(w.includes('CL.writePhase("selecting", { workspace: ws, round: 0, session: null, jobId: String(job.id) })'), "선별 기록=작업 번호");
  ok(br.includes('writePhase("codex-verifying", { round: roundShown, session: phaseSessionFor(ws), workspace: ws, jobId: phaseJobIdFor(ws), deadlineAt: phaseDeadlineFor(ws) })'), "검증 요청 기록=작업 번호(직접 실행이면 null — 앞 번호 승계 안 함)");
  const jSrc = pick(br, "function phaseJobIdFor(ws) {");
  const mkJ = (env, job) => new Function("process", "readCanonicalEnvJob", "configWs", jSrc + "\nreturn phaseJobIdFor;")({ env }, () => (job ? { ok: true, job } : { ok: false }), () => "ws");
  ok(mkJ({ CODEX_BRIDGE_JOB_PROMPT_FILE: "x" }, { id: "ask-abc" })("ws") === "ask-abc" && mkJ({}, { id: "ask-abc" })("ws") === null && mkJ({ CODEX_BRIDGE_JOB_PROMPT_FILE: "x" }, null)("ws") === null, "작업 번호 고르기: 내구 작업=그 번호 · 직접 실행·판독 실패=null");
  const lib = fs.readFileSync(path.join(ROOT, "bridge", "contract-lib.js"), "utf8");
  const vr = pick(lib, "function verifyJobState(ws, cur) {");
  ok(vr && !/readdirSync/.test(vr) && /cur\.jobId/.test(vr) && /INFLIGHT_TTL_MS/.test(vr) && /deadlineAt/.test(vr), "실제 진행 확인=적힌 작업 하나(훑기 없음) · 작업 마감 · 진행 표식 90분 신선도");
}

console.log("[7] [검증 3·4회차] 검증 단계는 그 검증의 실제 상태로 — 돌고 있음=시간 기준과 무관하게 보임 · 확실히 끝남=시간 안이어도 숨김 · 모름=종전 시간 기준");
{
  // 판단은 알림 차례와 같은 contract-lib verifyJobState(running/ended/unknown) — 여기선 그 결과만 바꿔 화면 판정이 따르는지 본다
  const libOf = (state) => ({ verifyJobState: (w, p) => (String(w) === WS && p ? state : "unknown") });
  const sel = { phase: "selecting", round: 0, session: null, workspace: WS, ts: ago(16), jobId: "ask-live" };
  const a = run({ phase: sel, turn: null, vt: 8, lib: libOf("running") });
  ok(a && a.key === "selecting", "★대기시간 8분(기준 15분)인데 큰 서고 선별이 16분째 · 도는 중=보임(종전: 빈칸) " + JSON.stringify(a));
  ok(run({ phase: sel, turn: null, vt: 8, lib: libOf("ended") }) === null && run({ phase: sel, turn: null, vt: 8, lib: libOf("unknown") }) === null, "끝남=숨김 · 모름=종전 시간 기준(16분>15분 숨김)");
  const ver = { phase: "codex-verifying", round: 2, session: SID, workspace: WS, ts: ago(20), jobId: "ask-live" };
  const b = run({ phase: ver, turn: null, vt: 8, lib: libOf("running") });
  ok(b && b.round === 2 && /codex-/.test(b.key), "검증 도중 대기시간을 40→8분으로 줄여도 그 검증이 도는 동안=보임 " + JSON.stringify(b));
  const direct = { phase: "codex-verifying", round: 1, session: SID, workspace: WS, ts: ago(20), jobId: null, deadlineAt: new Date(NOW + 20 * MIN).toISOString() };
  const d = run({ phase: direct, turn: null, vt: 8, lib: libOf("running") });
  ok(d && /codex-/.test(d.key), "★[4회차 blocker] 작업 번호 없는 직접 실행 검증도 그 실행이 도는 동안=보임 " + JSON.stringify(d));
  const fresh = Object.assign({}, ver, { ts: ago(10) });
  ok(run({ phase: fresh, turn: null, vt: 40, lib: libOf("ended") }) === null, "★[4회차 보완] 10분 된 기록(시간 기준 안)이어도 확실히 끝난 검증이면 숨김");
  const f2 = run({ phase: fresh, turn: null, vt: 40, lib: libOf("unknown") });
  ok(f2 && /codex-/.test(f2.key), "모름은 시간 기준 안이면 종전대로 보임");
  ok(run({ phase: ver, turn: null, vt: 8, lib: null }) === null && run({ phase: ver, turn: null, vt: 8, lib: { verifyJobState() { throw new Error("x"); } } }) === null, "브릿지 함수가 없거나 예외면 종전 시간 기준");
  ok(run({ phase: { phase: "rejudging", round: 2, session: SID, workspace: WS, ts: ago(60), jobId: "ask-live" }, turn: null, lib: libOf("running") }) === null, "작업 단계(반영중)는 이 길을 쓰지 않음(차례 기록으로만)");
  // 실물 결합 — 진짜 contract-lib verifyJobState 로: 격리 폴더에 작업 기록·검증 진행 표식을 두고 화면 판정까지
  const os = require("os"); const H2 = fs.mkdtempSync(path.join(os.tmpdir(), "lbt-")); const prevHome = process.env.CODEX_BRIDGE_HOME; process.env.CODEX_BRIDGE_HOME = H2;
  try {
    const libPath = require.resolve(path.join(ROOT, "bridge", "contract-lib.js")); delete require.cache[libPath];
    const CLx = require(libPath);
    fs.mkdirSync(path.join(H2, "ask-jobs"), { recursive: true });
    const job = (state, deadlineMin, workerPid = process.pid) => fs.writeFileSync(path.join(H2, "ask-jobs", "ask-live.json"), JSON.stringify({ schema: "ask-job-v1", id: "ask-live", workspace: WS, state, workerPid, deadlineAt: new Date(NOW + deadlineMin * MIN).toISOString() }));
    const at = (fn) => { const realNow = Date.now; Date.now = () => NOW; try { return fn(); } finally { Date.now = realNow; } };
    job("selecting", 5); const s1 = at(() => CLx.verifyJobState(WS, sel));
    job("succeeded", 5); const s2 = at(() => CLx.verifyJobState(WS, sel));
    job("running", -1); const s3 = at(() => CLx.verifyJobState(WS, sel));
    job("running", 5, 999999); const s4 = at(() => CLx.verifyJobState(WS, sel));
    job("queued", 5, null); const s5 = at(() => CLx.verifyJobState(WS, sel));
    ok(s1 === "running" && s2 === "ended" && s3 === "ended" && s4 === "ended" && s5 === "unknown", "진짜 verifyJobState(작업 번호): 도는 선별=running · 끝남/마감 지남/작업자 죽음=ended · 작업자 미기록=unknown " + [s1, s2, s3, s4, s5].join(","));
    ok(at(() => CLx.verifyRunningFor(WS, sel)) === false && (job("selecting", 5), at(() => CLx.verifyRunningFor(WS, sel))) === true, "verifyRunningFor=running 일 때만 참(알림 차례가 씀)");
    // 직접 실행: 진행 표식(시작 1분 전 · 이 프로세스) + 진행 기록의 마감
    const act = CLx.claimAskActive(WS, "lbt", "resume");
    const dd = (min) => Object.assign({}, direct, { deadlineAt: new Date(NOW + min * MIN).toISOString() });
    const r1 = at(() => CLx.verifyJobState(WS, dd(10))), r2 = at(() => CLx.verifyJobState(WS, dd(-1)));
    CLx.clearAskActive(WS, act.rec.token);
    const r3 = at(() => CLx.verifyJobState(WS, dd(10))), r4 = at(() => CLx.verifyJobState(WS, Object.assign({}, direct, { deadlineAt: null })));
    ok(r1 === "running" && r2 === "ended" && r3 === "ended" && r4 === "unknown", "진짜 verifyJobState(직접 실행): 표식 살아 있고 마감 전=running · 마감 지남=ended · 표식 없음+마감 적힌 기록=ended · 마감 없는 옛 기록=unknown " + [r1, r2, r3, r4].join(","));
    job("selecting", 5);
    const c = run({ phase: sel, turn: null, vt: 8, lib: CLx });
    job("failed", 5);
    const c2 = run({ phase: Object.assign({}, sel, { ts: ago(3) }), turn: null, vt: 8, lib: CLx });
    ok(c && c.key === "selecting" && c2 === null, "진짜 결합: 16분째 도는 선별=보임 · 3분 된 기록이어도 작업이 실패로 끝났으면=숨김");
    delete require.cache[libPath];
  } finally { if (prevHome === undefined) delete process.env.CODEX_BRIDGE_HOME; else process.env.CODEX_BRIDGE_HOME = prevHome; }
  ok(src.includes('if (vs9 === "ended") return null;') && src.includes('if (Date.now() - ts > phaseStaleMs && !liveTurnHolds(ws, p, ts) && vs9 !== "running") return null;'), "확실히 끝남=바로 숨김 · 시간 기준을 넘으면 차례 기록·검증 상태를 본 뒤에만 숨김");
  const br2 = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8");
  const dSrc = pick(br2, "function phaseDeadlineFor(ws) {");
  const mkD = (jobId, ms) => new Function("phaseJobIdFor", "minimumCallerTimeoutMs", dSrc + "\nreturn phaseDeadlineFor;")(() => jobId, () => ms);
  const realNow = Date.now; Date.now = () => NOW;
  let d1, d2; try { d1 = mkD(null, 40 * MIN)("ws"); d2 = mkD("ask-x", 40 * MIN)("ws"); } finally { Date.now = realNow; }
  ok(d1 === new Date(NOW + 41 * MIN).toISOString() && d2 === null, "직접 실행 마감=시작 때 제한+1분 · 내구 작업=null(작업 기록의 마감을 씀) " + d1);
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
