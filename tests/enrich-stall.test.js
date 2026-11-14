// 묶음 C — 실행 멈춤 감시(ㄱ 시작했는데 안 끝남 · ㄴ 끝나지 못한 실행 2번 연속 · ㄷ 기다리는 중인데 실행이 끊김)·쉬는 중 미룸·
// 시간 초과로 끊긴 호출의 자동 재시도 1회·정찰 결과의 기준 상태 비교(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §8 · 사용자 결정 C-1~C-7).
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const cp = require("child_process");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const home = fs.mkdtempSync(path.join(os.tmpdir(), "enrstall_home_"));
process.env.CODEX_BRIDGE_HOME = home; // require 전에 — 모듈 상수가 require 시점에 고정됨
const ROOT = path.join(__dirname, "..");
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const EW = require(path.join(ROOT, "bridge", "enrich-wait.js"));
const ME = require(path.join(ROOT, "bridge", "map-enrich.js"));
const ES = require(path.join(ROOT, "bridge", "enrich-stall.js"));
const SB = require(path.join(ROOT, "bridge", "scout-basis.js"));
const MIN = 60 * 1000;

const mkRepo = (n) => fs.mkdtempSync(path.join(os.tmpdir(), "enrstall_" + n + "_"));
const events = () => CL.readIntegrityEvents() || [];
const stallAlerts = (ws, kind) => events().filter((e) => e && !e.ack && e.kind === "enrich-parked" && e.stopScope === "stall" && (!kind || e.stallKind === kind) && CL.normWs(String(e.workspace || "")) === CL.normWs(ws));
function writeLock(repo, pid, runId) { fs.mkdirSync(ES.ENRICH_DIR, { recursive: true }); fs.writeFileSync(ES.runLockFor(repo), JSON.stringify({ pid, token: "t", runId })); }
function dropLock(repo) { try { fs.unlinkSync(ES.runLockFor(repo)); } catch { /* 없음 */ } }
function writeState(repo, s) { fs.mkdirSync(ES.ENRICH_DIR, { recursive: true }); fs.writeFileSync(ES.stallFileFor(repo), JSON.stringify({ schema: "enrich-stall-v1", ...s })); }
function writeWait(repo, ws, rec) {
  const f = path.join(ME.ENRICH_DIR, "stop-" + ME.repoKeyFor(repo) + "-" + ME.labelKeyOf(ws) + ".json");
  fs.mkdirSync(ME.ENRICH_DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ schema: "enrich-stop-v2", reason: "queue-stale", ws, mark: "none", scope: "start", issued: false, waiting: true, runs: 2, aliveSpans: [], foldedMs: 0, openWaitMs: 0, ...rec }));
}
const DEAD_PID = 2147483646; // 살아 있을 수 없는 번호(ESRCH)
const NR = (repo, ws) => ES.norunOf(ES.readState(repo), ws); // ㄷ 항목은 작업 폴더별(norunBy)
const LK = (ws) => crypto.createHash("sha1").update(CL.normWs(String(ws))).digest("hex").slice(0, 12);

console.log("[1] 지켜본 시간 조각·합치기 · 실행 잠금 판독");
{
  ok(ES.HANG_MS === 60 * MIN && ES.NORUN_MS === 30 * MIN && ES.UNFINISHED_N === 2, "기준 시간=사용자 결정 C-6(ㄱ 60분 · ㄷ 30분) · ㄴ 2번 연속");
  ok(ES.pieceOf(undefined, 1000, 0) === null && ES.pieceOf(0, 2 * MIN, 0) === null, "창의 첫 처리·1분 넘는 틈(꺼짐·잠듦)=보태지 않음");
  ok(JSON.stringify(ES.pieceOf(1000, 16000, 0)) === "[1000,16000]" && JSON.stringify(ES.pieceOf(1000, 16000, 5000)) === "[5000,16000]", "15초 처리=조각 · 시작점이 그 뒤면 거기부터");
  const it = ES.addPiece(ES.addPiece({ spans: [] }, [0, 15000]), [7000, 22000]);
  ok(it.ms === 22000 && it.spans.length === 1, "여러 창의 겹친 시간은 한 번만(구간 합치기)");
  const r = mkRepo("lk");
  ok(ES.runLockState(r).held === false, "잠금 없음");
  writeLock(r, process.pid, "run-a");
  const a = ES.runLockState(r);
  ok(a.held && a.alive === true && a.runId === "run-a", "살아 있는 실행(이 프로그램 번호)");
  writeLock(r, DEAD_PID, "run-b");
  ok(ES.runLockState(r).alive === false, "사라진 실행(번호 없음)");
  fs.writeFileSync(ES.runLockFor(r), "{조각");
  ok(ES.runLockState(r).held === true && ES.runLockState(r).alive === null, "쓰는 중·손상=모름(단정하지 않음)");
}

console.log("[2] ㄴ 끝나지 못한 실행 — 시작·끝 장부 · 2번 연속 · 정상 끝이면 0 · 끝 기록 뒤 잠금만 남은 실행은 안 셈");
{
  const r = mkRepo("u"), ws = path.join(os.tmpdir(), "enrstall_ws_u");
  EW.markTurnStart(ws, Date.now() - 1000); // 진행 중인 턴(바로 경보)
  ES.noteRunStart(r, "A", ws); ES.noteRunEnd(r, "A");
  ok(ES.noteRunStart(r, "B", ws) === 0, "정상 끝 뒤 새 시작=끝나지 못한 실행 0");
  ok(ES.noteRunStart(r, "C", ws) === 1 && stallAlerts(ws, "unfinished").length === 0, "B 가 끝 기록 없이 끝남(예외·꺼짐)=1번 · 한 번만으로는 경고 없음");
  ok(ES.noteRunStart(r, "D", ws) === 2 && stallAlerts(ws, "unfinished").length === 1, "C 도 끝나지 못함=2번 연속 → 경보 한 번");
  ok(/2번 연속 끝나지 못했습니다/.test(String(stallAlerts(ws, "unfinished")[0].detailKo)) && /확인이 필요할 수 있어요/.test(String(stallAlerts(ws, "unfinished")[0].detailKo)), "경보 문구=비정상 가능성(장애 확정 아님)");
  ES.noteRunStart(r, "E", ws);
  ok(stallAlerts(ws, "unfinished").length === 1, "3번째도 같은 사건=경보를 더 띄우지 않음");
  ok(ES.stallView(r, ws).unfinished && ES.stallView(r, ws).unfinished.issued === true, "대시보드 보기에 나옴");
  ES.noteRunEnd(r, "E");
  ok(stallAlerts(ws, "unfinished").length === 0 && ES.readState(r).unfinished.length === 0 && !ES.stallView(r, ws), "정상 끝=0 · 경보 닫힘 · 보기에서 사라짐");
  // 끝 기록을 남긴 뒤 잠금만 남기고 사라진 실행(끝 기록 있음)은 안 셈
  ES.noteRunStart(r, "F", ws); ES.noteRunEnd(r, "F"); writeLock(r, DEAD_PID, "F");
  ok(ES.noteRunStart(r, "G", ws) === 0, "끝 기록 뒤 잠금만 남은 실행=끝나지 못한 실행 아님");
  // 쉬는 중=미룸 → 다음 턴 시작 때 경보
  const r2 = mkRepo("u2"), ws2 = path.join(os.tmpdir(), "enrstall_ws_u2");
  ES.noteRunStart(r2, "a", ws2); ES.noteRunStart(r2, "b", ws2); ES.noteRunStart(r2, "c", ws2);
  ok(stallAlerts(ws2).length === 0 && ES.stallView(r2, ws2).unfinished.due === true, "쉬는 중=경보 없이 미룸(대시보드에만)");
  EW.markTurnStart(ws2, Date.now() - 1000);
  ES.tickStall(r2, ws2, NaN, Date.now());
  ok(stallAlerts(ws2, "unfinished").length === 1 && ES.stallView(r2, ws2).unfinished.issued === true, "구현 턴이 진행 중이면 창의 정기 처리가 미뤄 둔 경보를 올림");
}

console.log("[3] ㄱ 시작했는데 안 끝남 — 살아 있는 실행 · 지켜본 시간 60분(턴은 빼지 않음) · 한 번만 · 끝나면 닫힘");
{
  const r = mkRepo("h"), ws = path.join(os.tmpdir(), "enrstall_ws_h");
  const t0 = Date.now() - 2 * 60 * MIN;
  ES.noteRunStart(r, "H1", ws, t0);
  writeLock(r, process.pid, "H1");
  EW.markTurnStart(ws, t0); // 턴이 내내 진행 중이어도 ㄱ 시간은 쌓임
  ES.tickStall(r, ws, t0 + 60 * 1000, t0 + 75 * 1000);
  let h = ES.readState(r).hang;
  ok(h && h.runId === "H1" && h.ms === 15000, "15초 처리=15초 쌓임(구현 턴 시간은 빼지 않음)");
  ES.tickStall(r, ws, t0 + 75 * 1000, t0 + 5 * MIN);
  ok(ES.readState(r).hang.ms === 15000, "1분 넘는 틈(창 닫힘·PC 잠듦)=쌓지 않음");
  writeState(r, { ...ES.readState(r), hang: { ...ES.readState(r).hang, spans: [[t0, t0 + ES.HANG_MS - 5000]], foldedMs: 0, ms: ES.HANG_MS - 5000 } });
  ok(stallAlerts(ws, "hang").length === 0, "60분 전=경보 없음");
  ES.tickStall(r, ws, t0 + ES.HANG_MS - 5000, t0 + ES.HANG_MS + 5000);
  ok(stallAlerts(ws, "hang").length === 1 && /60분 넘게 끝나지 않고 있습니다/.test(String(stallAlerts(ws, "hang")[0].detailKo)) && /긴 AI 호출이면 정상일 수도/.test(String(stallAlerts(ws, "hang")[0].detailKo)), "60분 넘음=경보 한 번 · 비정상 가능성 문구");
  ES.tickStall(r, ws, t0 + ES.HANG_MS + 5000, t0 + ES.HANG_MS + 20000);
  ok(stallAlerts(ws, "hang").length === 1, "이어지는 처리=다시 띄우지 않음");
  dropLock(r);
  ES.tickStall(r, ws, t0 + ES.HANG_MS + 20000, t0 + ES.HANG_MS + 35000);
  ok(stallAlerts(ws, "hang").length === 0 && !ES.readState(r).hang, "실행이 끝나 잠금이 풀림=경보 닫힘");
  // 정상 끝 기록이 이 실행의 ㄱ도 닫음
  writeLock(r, process.pid, "H2"); ES.noteRunStart(r, "H2", ws, t0);
  writeState(r, { ...ES.readState(r), hang: { id: "H2", runId: "H2", since: new Date(t0).toISOString(), ws, spans: [[t0, t0 + ES.HANG_MS]], foldedMs: 0, ms: ES.HANG_MS, issued: false, due: false } });
  ES.tickStall(r, ws, t0 + ES.HANG_MS, t0 + ES.HANG_MS + 10000);
  ok(stallAlerts(ws, "hang").length === 1, "H2 경보");
  ES.noteRunEnd(r, "H2"); dropLock(r);
  ok(stallAlerts(ws, "hang").length === 0 && !ES.readState(r).hang, "실행기의 정상 끝 기록=경보 닫힘");
}

console.log("[4] ㄷ 기다리는 중인데 실행이 끊김 — 마지막 실행 뒤 지켜본 시간 30분 · 도는 실행·일부러 미룬 시간은 빼고 · 새 실행 결과면 닫힘");
{
  const r = mkRepo("n"), ws = path.join(os.tmpdir(), "enrstall_ws_n");
  EW.markTurnStart(ws, Date.now() - 1000);
  const last = Date.now() - 60 * MIN;
  writeWait(r, ws, { sid: "w1", since: new Date(last - 10 * MIN).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-w1" });
  ES.tickStall(r, ws, last + 60 * 1000, last + 75 * 1000);
  ok(NR(r, ws) && NR(r, ws).ms === 15000, "실행이 없으면 마지막 실행 뒤 지켜본 시간이 쌓임");
  ES.tickStall(r, ws, last + 75 * 1000, last + 90 * 1000, { isDeferred: () => true });
  ok(NR(r, ws).ms === 15000, "실행을 일부러 미루는 중(보류 재확인 간격)=쌓지 않음");
  writeLock(r, process.pid, "R1");
  ES.tickStall(r, ws, last + 90 * 1000, last + 105 * 1000);
  ok(NR(r, ws).ms === 15000, "실행이 도는 중=ㄷ 시간을 쌓지 않음(ㄱ 몫)");
  dropLock(r);
  const n0 = NR(r, ws);
  writeState(r, { ...ES.readState(r), hang: undefined, norunBy: { [LK(ws)]: { ...n0, spans: [[last, last + ES.NORUN_MS - 5000]], foldedMs: 0, ms: ES.NORUN_MS - 5000 } } });
  ES.tickStall(r, ws, last + ES.NORUN_MS - 5000, last + ES.NORUN_MS + 5000);
  ok(stallAlerts(ws, "norun").length === 1 && /30분 넘게 이어지지 않습니다/.test(String(stallAlerts(ws, "norun")[0].detailKo)), "30분 넘음=경보 한 번");
  ok(ES.stallView(r, ws).norun && ES.stallView(r, ws).norun.issued, "대시보드 보기에 나옴");
  // 새 실행 결과(기다림이 또 나옴) → 마지막 실행 시각이 바뀌어 앞 경보는 닫히고 새로 셈
  ME.settleEnrichStop(r, { ws }, { outcome: "noop", reason: "queue-stale" });
  ok(stallAlerts(ws, "norun").length === 0 && NR(r, ws) && NR(r, ws).ms === 0, "새 실행 결과=경보 닫힘 · 새로 셈");
  // 기다림이 풀리면 감시 항목도 지움
  ME.settleEnrichStop(r, { ws }, { outcome: "applied", reason: "" });
  ES.tickStall(r, ws, Date.now() - 15000, Date.now());
  ok(!NR(r, ws) && !ES.readState(r).norunBy, "기다림이 풀림=ㄷ 항목 지움");
  // 처리할 일 없음(정상 유휴)=아무것도 안 함
  const r2 = mkRepo("idle"), ws2 = path.join(os.tmpdir(), "enrstall_ws_idle");
  ok(ES.tickStall(r2, ws2, Date.now() - 15000, Date.now()).touched === false && !fs.existsSync(ES.stallFileFor(r2)), "정상 유휴(기다림·도는 실행 없음)=파일도 만들지 않음");
}

console.log("[5] 쉬는 중 미룸 → 다음 구현 턴 시작 때(issueDueAtTurnStart) 경보 · 꺼짐 정리");
{
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "enrstall_ws_d_")); // 저장소=작업 폴더(정찰 대상 따로 없음)
  const f = CL.contractFileFor(ws, "ko"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ scoutMode: "on" }));
  CL.saveLang("ko");
  ES.noteRunStart(ws, "x", ws); ES.noteRunStart(ws, "y", ws); ES.noteRunStart(ws, "z", ws);
  ok(stallAlerts(ws).length === 0 && ES.stallView(ws, ws).unfinished.due === true, "쉬는 중=미룸");
  EW.markTurnStart(ws, Date.now());
  ok(ES.issueDueAtTurnStart(ws) >= 1 && stallAlerts(ws, "unfinished").length === 1, "다음 구현 턴 시작=미뤄 둔 경보를 올림");
  ok(ES.issueDueAtTurnStart(ws) === 0 && stallAlerts(ws, "unfinished").length === 1, "다시 불러도 한 번만");
  ES.settleOff(ws, ws);
  ok(stallAlerts(ws).length === 0 && !ES.stallView(ws, ws), "자동 보강이 꺼짐=감시 항목·경보 닫힘");
  // 다른 작업 폴더 이름표는 건드리지 않음
  const r = mkRepo("o"), wsA = path.join(os.tmpdir(), "enrstall_ws_oa"), wsB = path.join(os.tmpdir(), "enrstall_ws_ob");
  EW.markTurnStart(wsA, Date.now());
  ES.noteRunStart(r, "1", wsA); ES.noteRunStart(r, "2", wsA); ES.noteRunStart(r, "3", wsA);
  ES.settleOff(r, wsB);
  ok(stallAlerts(wsA, "unfinished").length === 1 && !ES.stallView(r, wsB), "다른 작업 폴더의 꺼짐 정리는 이 폴더 경보를 닫지 않음 · 보기도 이름표별");
}

console.log("[6] 시간 초과로 끊긴 호출 — 자동 재시도 1회(실행기·화면 같은 규칙) · 다른 호출 실패는 사람 몫");
{
  const A = (stage, code) => ({ attemptId: 0, phase: "failed", failureStage: stage, failureCode: code, provider: "precision", consentGen: 1 });
  const out = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const pick = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
  const extFn = new Function(pick(out, "function enrichAutoRetryAttempt(") + "\nreturn enrichAutoRetryAttempt;")();
  const cases = [[A("call", "call-timeout"), true], [A("call", "process-failed"), false], [A("response", "parse-invalid"), true], [A("validation", "evidence-mismatch"), true], [A("conversion", "convert-invalid"), true], [null, false], [A("call", undefined), false]];
  ok(cases.every(([a, want]) => ME.autoRetryAttempt(a) === want), "실행기 판정: 시간 초과·답 거부=예 · 그 밖 호출 실패=아니오");
  ok(cases.every(([a]) => ME.autoRetryAttempt(a) === extFn(a)), "화면 판정(enrichAutoRetryAttempt)이 실행기와 같은 결론(동형)");
  const BA = out.indexOf("const AUTO_REPROBE_REASONS"), EA = out.indexOf("function enrichHumanActionState(", BA);
  const F = new Function("var exports={};\n" + out.slice(BA, EA) + "\nreturn { enrichHumanActionNeeded, enrichNextAuto };")();
  const job = (a, extra) => ({ phase: "parked", parkedReason: "precision-failed", mode: "precision", attempts: [a], ...(extra || {}) });
  ok(F.enrichNextAuto(job(A("call", "call-timeout")), {}, null) === "auto-retry-once" && F.enrichHumanActionNeeded(job(A("call", "call-timeout")), {}, null) === null, "시간 초과 첫 보류=다음 확인 때 한 번 스스로 · 사람 몫 아님");
  ok(F.enrichNextAuto(job(A("call", "call-timeout"), { retryFrom: 0 }), {}, null) === "none" && F.enrichHumanActionNeeded(job(A("call", "call-timeout"), { retryFrom: 0 }), {}, null) === "action", "이미 한 번 다시 시도함=사람 몫(한 번만)");
  ok(F.enrichNextAuto(job(A("call", "process-failed")), {}, null) === "none" && F.enrichHumanActionNeeded(job(A("call", "process-failed")), {}, null) === "action", "그 밖 호출 실패(실행 파일·설정·연결)=사람 몫 그대로");
  ok(ME.validateJob && ME.validateJob({ schema: "enrich-job-v1" }) !== undefined, "작업 기록 검사 함수 있음");
  const ep = fs.readFileSync(path.join(ROOT, "bridge", "enrich-providers.js"), "utf8");
  ok((ep.match(/if \(r\.error && r\.error\.code === "ETIMEDOUT"\) return \{ ok: false, failureKind: "call-timeout"/g) || []).length === 2 && !/r\.signal/.test(ep), "경제형·정밀형 호출: 시간 상한 만료 표지(ETIMEDOUT)로만 시간 초과 — 종료 신호로 가르지 않음");
  const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  ok(/failureCode: call && call\.failureKind === "call-timeout" \? "call-timeout" : "process-failed"/.test(me) && /const FAILURE_CODES = \["process-failed", "call-timeout",/.test(me) && /const answerRejected = autoRetryAttempt\(lastAtt\);/.test(me), "시도 기록에 시간 초과를 따로 남김 · 실행기 자동 재시도가 같은 판정 함수를 씀");
  ok(/"call-timeout"/.test(fs.readFileSync(path.join(ROOT, "bridge", "enrich-calls.js"), "utf8").split("\n")[24]), "호출 요약 표시의 실패 종류 목록에도 있음");
}

console.log("[7] 정찰 결과의 기준 상태 — 변경 내용의 파일 이름 · 기준과 지금 비교(되돌린 수정·변경 내용에만 나온 파일·새 커밋)");
{
  ok(SB.unquoteGitPath("\"\\355\\225\\234.md\"") === "한.md" && SB.unquoteGitPath("a/b.js") === "a/b.js" && SB.unquoteGitPath("\"a\\tb\"") === "a\tb", "git 따옴표 경로를 원래 이름으로");
  const diff = ["diff --git a/x.js b/x.js", "--- a/x.js", "+++ b/x.js", "@@ -1 +1 @@", "-1", "+2",
    "diff --git \"a/\\355\\225\\234.md\" \"b/\\355\\225\\234.md\"", "--- \"a/\\355\\225\\234.md\"", "+++ \"b/\\355\\225\\234.md\"",
    "diff --git a/gone.js b/gone.js", "deleted file mode 100644", "--- a/gone.js", "+++ /dev/null",
    "diff --git a/img.png b/img.png", "Binary files a/img.png and b/img.png differ"].join("\n");
  ok(JSON.stringify(SB.diffFilesOf(diff).sort()) === JSON.stringify(["gone.js", "img.png", "x.js", "한.md"].sort()), "변경 내용의 파일 이름: 보통·한글(따옴표)·삭제·이진");
  // 이름에 빈칸이 있으면 git 이 줄 끝에 구분 탭을 붙인다(구현 검증 1회차 blocker — 'a b.js\t' 로 읽어 코드 분류에서 빠졌음)
  const spDiff = ["diff --git a/a b.js b/a b.js", "--- a/a b.js\t", "+++ b/a b.js\t", "@@ -1 +1 @@", "-1", "+2",
    "diff --git \"a/c d\\355\\225\\234.js\" \"b/c d\\355\\225\\234.js\"", "--- \"a/c d\\355\\225\\234.js\"\t", "+++ \"b/c d\\355\\225\\234.js\"\t",
    "diff --git a/e f.png b/e f.png", "Binary files a/e f.png and b/e f.png differ"].join("\n");
  ok(JSON.stringify(SB.diffFilesOf(spDiff).sort()) === JSON.stringify(["a b.js", "c d한.js", "e f.png"].sort()), "빈칸 있는 이름: 줄 끝 구분 탭을 떼고 읽음(따옴표 없음·따옴표·이진 머리)");
  const g = (r, a) => cp.spawnSync("git", ["-C", r, ...a], { encoding: "utf8", windowsHide: true });
  {
    const rs = mkRepo("sp");
    g(rs, ["init", "-q"]); g(rs, ["config", "user.email", "t@t"]); g(rs, ["config", "user.name", "t"]); g(rs, ["config", "core.autocrlf", "false"]);
    fs.writeFileSync(path.join(rs, "a b.js"), "1\n"); g(rs, ["add", "-A"]); g(rs, ["commit", "-q", "-m", "i"]);
    fs.writeFileSync(path.join(rs, "a b.js"), "2\n");
    const real = g(rs, ["diff"]).stdout;
    ok(/\+\+\+ b\/a b\.js\t/.test(real) && JSON.stringify(SB.diffFilesOf(real)) === JSON.stringify(["a b.js"]), "실제 git 변경 내용(줄 끝 탭 있음)에서도 'a b.js'");
  }
  const r = mkRepo("b");
  g(r, ["init", "-q"]); g(r, ["config", "user.email", "t@t"]); g(r, ["config", "user.name", "t"]); g(r, ["config", "core.autocrlf", "false"]);
  for (const [f, c] of [["a.js", "A\n"], ["b.js", "1\n"], ["c.js", "c\n"], ["README.md", "# r\n"]]) fs.writeFileSync(path.join(r, f), c);
  g(r, ["add", "-A"]); g(r, ["commit", "-q", "-m", "i"]);
  const head = g(r, ["rev-parse", "HEAD"]).stdout.trim();
  const past = new Date(Date.now() - 10 * MIN);
  for (const f of ["a.js", "b.js", "c.js", "README.md"]) fs.utimesSync(path.join(r, f), past, past);
  // 수집 당시: a.js 를 B 로 고친 상태(기준 파일 · 지문 B) · c.js 는 목록을 정한 뒤 고쳐져 변경 내용에만 들어감
  fs.writeFileSync(path.join(r, "a.js"), "B\n"); fs.utimesSync(path.join(r, "a.js"), past, past);
  const hB = crypto.createHash("sha1").update("B\n").digest("hex");
  const basisTs = new Date(Date.now() - 5 * MIN).toISOString();
  const basis = { basisTs, head, seeds: ["a.js"], seedHashes: { "a.js": hB }, seedMissing: [], diffFiles: ["a.js", "c.js"] };
  let d = SB.changedSinceBasis(r, basis);
  ok(d.st === "ok" && d.files.length === 0, "수집 뒤 바뀐 것 없음=빈 목록");
  fs.writeFileSync(path.join(r, "a.js"), "B2\n"); fs.utimesSync(path.join(r, "a.js"), past, past); // 수정 시각은 기준 전 그대로인데 내용만 다름
  ok(SB.changedSinceBasis(r, basis).files.includes("a.js"), "수정 시각이 옛날이어도 내용 지문이 다르면 손댐");
  fs.writeFileSync(path.join(r, "a.js"), "B\n"); fs.utimesSync(path.join(r, "a.js"), past, past);
  g(r, ["checkout", "--", "a.js"]); // 기다리는 사이 수정을 되돌림(작업 중 목록·새 커밋 목록에서 빠짐 — 설계 검증 2회차 반례)
  d = SB.changedSinceBasis(r, basis);
  ok(d.st === "ok" && d.files.includes("a.js"), "되돌린 수정도 손댐(지문 B ≠ 지금 A · 수정 시각도 기준 뒤)");
  fs.writeFileSync(path.join(r, "c.js"), "c2\n"); g(r, ["checkout", "--", "c.js"]); // 변경 내용에만 나온 파일을 고쳤다 되돌림(설계 검증 3회차 반례)
  d = SB.changedSinceBasis(r, basis);
  ok(d.st === "ok" && d.files.includes("c.js"), "변경 내용에만 나온 파일을 되돌려도 손댐(수정 시각이 기준 뒤)");
  fs.writeFileSync(path.join(r, "b.js"), "2\n"); // 지금 작업 중인 그 밖의 파일
  d = SB.changedSinceBasis(r, basis);
  ok(d.files.includes("b.js"), "지금 작업 중인 그 밖의 파일(기준 뒤 수정)=손댐");
  g(r, ["add", "-A"]); g(r, ["commit", "-q", "-m", "n"]);
  fs.writeFileSync(path.join(r, "new.js"), "n\n"); g(r, ["add", "new.js"]); g(r, ["commit", "-q", "-m", "n2"]); fs.utimesSync(path.join(r, "new.js"), past, past);
  d = SB.changedSinceBasis(r, basis);
  ok(d.files.includes("new.js"), "기준 커밋 뒤 새 커밋으로 바뀐 파일=손댐");
  ok(SB.changedSinceBasis(r, { ...basis, diffFiles: undefined }).st === "unbound" && SB.changedSinceBasis(r, null).st === "unbound", "이름 목록·기준이 없으면 '묶이지 않음'(옛 작업 — 표시 없음)");
  ok(SB.changedSinceBasis(r, { ...basis, head: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" }).st === "unknown", "기준 커밋을 못 읽음=확인 불가(추측하지 않음)");
  // 실제 수집기가 이름 목록을 남기는가(scope-package → pkg.meta.diffFiles)
  const r2 = mkRepo("pk");
  g(r2, ["init", "-q"]); g(r2, ["config", "user.email", "t@t"]); g(r2, ["config", "user.name", "t"]);
  fs.writeFileSync(path.join(r2, "m.js"), "1\n"); g(r2, ["add", "-A"]); g(r2, ["commit", "-q", "-m", "i"]);
  fs.writeFileSync(path.join(r2, "m.js"), "2\n");
  const pkg = require(path.join(ROOT, "bridge", "scope-package.js")).collectPackage(r2);
  ok(pkg && pkg.meta && Array.isArray(pkg.meta.diffFiles) && pkg.meta.diffFiles.includes("m.js") && typeof pkg.meta.basisTs === "string" && pkg.meta.seedHashes && pkg.meta.seedHashes["m.js"], "수집기: 변경 내용의 파일 이름·기준 시각·지문을 함께 남김");
  const sp = fs.readFileSync(path.join(ROOT, "bridge", "scout-providers.js"), "utf8");
  // [§13-7] 돌려주는 줄 끝에 목록 경로·씨앗·판정 칸이 붙었다(2026-11-15) — 기준(basis)을 결과와 함께 돌려준다는 계약은 그대로
  ok(/const basis = pkg\.meta && typeof pkg\.meta\.basisTs === "string" && Array\.isArray\(pkg\.meta\.diffFiles\)/.test(sp) && /rawStdout: call\.rawStdout != null \? call\.rawStdout : null, basis(?: \};|,\r?\n)/.test(sp), "정찰 실행 함수가 수집기 기준을 결과와 함께 돌려줌(실행기에서 따로 재지 않음)");
}

console.log("[8] 배선(소스 계약)");
{
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
  const me = rd("bridge/map-enrich.js"), ext = rd("src/extension.ts");
  ok(me.indexOf('event: "enrich-start"') < me.indexOf('enrich-stall.js")).noteRunStart(repo, p10RunId') && me.indexOf("appendP10Terminals(repo, p10, result);") < me.indexOf('enrich-stall.js")).noteRunEnd(repo, p10RunId)'), "실행기: 시작 기록 뒤 장부 시작 · 끝 기록 뒤 장부 끝");
  ok(/if \(rest9\) \{ if \(!rec\.due\) writeEnrichStop\(repo, wsLbl, \{ \.\.\.rec, due: true \}\); return "due"; \}/.test(me) && /function issueDueWait\(repo, label\)/.test(me), "1시간·3번 경보도 쉬는 중이면 미룸 · 다음 턴에 올리는 함수");
  ok(/require\("\.\/enrich-stall\.js"\)\.issueDueAtTurnStart\(ws\)/.test(rd("bridge/contract-inject.js")) && /require\("\.\/enrich-stall\.js"\)\.issueDueAtTurnStart\(ws\)/.test(rd("bridge/codex-hook.js")), "질문 훅(Claude·Codex)이 턴 시작 때 미뤄 둔 경보를 올림");
  ok(/ES9\.tickStall\(repo9, ws, prev9, now9, \{ isDeferred: \(\) => enrichRunDeferredNow\(repo9, now9\) \}\)/.test(ext) && /return !shouldSpawnWhenParked\(/.test(ext), "확장 정기 처리: 감시 호출 · 일부러 미룬 시간=보류 재확인 간격(실행 띄우기와 같은 판정)");
  ok(/stall: \(\(\) => \{ try \{ const ES9: any = require\(path\.join\(BRIDGE_DIR, "enrich-stall\.js"\)\); return typeof ES9\.stallView === "function"/.test(ext) && /if\(en9\.stall && consented\) enrichStallBoxes\(en9\.stall\)/.test(ext), "화면 자료·지도 카드 상자(자동 보강이 켜져 있을 때만)");
  ok(/stallItems\(d\.enrich\.stall\)\.forEach\(function\(it\)\{ acts9\.push\(\{n:1, tab:"setup", el:"#enrichStall-"\+it\.kind/.test(ext) && /e\.stopScope==="stall"/.test(ext), "개요 '지금 할 일' 항목 · 같은 사건을 일반 경보 수에서 뺌");
  ok(/\(d\.enrich\.stop\.issued\|\|d\.enrich\.stop\.due\)/.test(ext) && /if\(en9\.stop\.due&&!en9\.stop\.issued\) wl9\.lines\.push\(ENRICH_REST_LINE\(\)\);/.test(ext), "1시간 경고 미룸도 카드·개요에 보임('쉬는 중이라 알림은 다음 대화 때')");
  ok(/\[묶음 C §8-2\] 자동 보강 실행 멈춤 감시/.test(rd("install.js")) && /"enrich-stall\.js", "scout-basis\.js"/.test(rd("src/hook-setup.ts")) && /"enrich-stall\.js", "scout-basis\.js"/.test(rd("bridge/map-cutover.js")), "배포 목록 3곳에 새 파일 둘");
  const priv = rd("PRIVACY.md");
  ok(/stall-<저장소>/.test(priv) && /자료를 모은 상태/.test(priv), "PRIVACY: 멈춤 감시 상태 파일 · 정찰 작업 기록의 자료 기준");
}

console.log("[9] 감시 기록 잠금을 쥔 프로그램이 끝남(창 다시 불러오기·강제 종료) — 스스로 풀고 이어감(구현 검증 1회차 blocker ab-6)");
{
  const r = mkRepo("dl"), ws = path.join(os.tmpdir(), "enrstall_ws_dl");
  fs.mkdirSync(ES.ENRICH_DIR, { recursive: true });
  const lockF = ES.stallFileFor(r) + ".lock";
  fs.writeFileSync(lockF, DEAD_PID + "-deadbe"); // 엄격 잠금 토큰 모양(번호-무작위) · 그 번호의 프로그램은 없음
  ES.noteRunStart(r, "S1", ws);
  ok(ES.readState(r).lastStart && ES.readState(r).lastStart.runId === "S1", "죽은 잠금이 남아 있어도 시작 기록을 남김");
  ok(!fs.existsSync(lockF) && fs.readdirSync(ES.ENRICH_DIR).some((n) => n.startsWith(path.basename(lockF) + ".quarantined.")), "죽은 잠금은 지우지 않고 옆으로 옮김(원문 보존)");
  ES.noteRunEnd(r, "S1");
  ok(ES.readState(r).lastEnd && ES.readState(r).lastEnd.runId === "S1", "끝 기록도 이어서 남김");
  fs.writeFileSync(lockF, process.pid + "-alive0"); // 살아 있는 프로그램(이 시험)의 잠금 — 건드리지 않음
  ES.noteRunStart(r, "S2", ws);
  ok(ES.readState(r).lastStart.runId === "S1" && fs.readFileSync(lockF, "utf8") === process.pid + "-alive0", "살아 있는 프로그램의 잠금은 풀지 않음(이번엔 넘김)");
  fs.unlinkSync(lockF);
}

console.log("[10] 같은 저장소를 보는 다른 작업 폴더의 정기 처리 — 이 폴더의 ㄷ 감시를 지우지 않음(구현 검증 1회차 blocker)");
{
  const r = mkRepo("mw"), wsA = path.join(os.tmpdir(), "enrstall_ws_mwa"), wsB = path.join(os.tmpdir(), "enrstall_ws_mwb");
  EW.markTurnStart(wsA, Date.now() - 1000);
  const last = Date.now() - 60 * MIN;
  writeWait(r, wsA, { sid: "wa", since: new Date(last - MIN).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-wa" });
  ES.tickStall(r, wsA, last + 60 * 1000, last + 75 * 1000);
  ES.tickStall(r, wsB, last + 60 * 1000, last + 75 * 1000); // B 에는 기다림이 없음
  ok(NR(r, wsA) && NR(r, wsA).ms === 15000 && !NR(r, wsB), "B 의 처리가 A 의 항목을 지우지 않음 · B 항목은 만들지 않음");
  ES.tickStall(r, wsA, last + 75 * 1000, last + 90 * 1000);
  ok(NR(r, wsA).ms === 30000, "A 의 시간은 이어서 쌓임(B 처리로 초기화되지 않음)");
  writeLock(r, process.pid, "RB"); // B 가 다른 이유(도는 실행 감시)로 기록을 고쳐 쓰는 처리
  ES.tickStall(r, wsB, last + 90 * 1000, last + 91 * 1000);
  ok(ES.readState(r).hang && NR(r, wsA) && NR(r, wsA).ms === 30000, "B 가 기록을 고쳐 써도 A 의 ㄷ 항목은 그대로");
  dropLock(r); ES.tickStall(r, wsB, NaN, Date.now());
  ok(!ES.readState(r).hang && NR(r, wsA), "실행이 끝나 ㄱ 항목만 지워짐(A 의 ㄷ 항목은 그대로)");
  writeWait(r, wsB, { sid: "wb", since: new Date(last).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-wb" });
  ES.tickStall(r, wsB, last + 90 * 1000, last + 105 * 1000);
  ok(NR(r, wsA).ms === 30000 && NR(r, wsB) && NR(r, wsB).ms === 15000, "두 폴더 모두 기다리면 각자 따로 셈");
  ES.settleOff(r, wsB);
  ok(NR(r, wsA) && !NR(r, wsB), "B 의 꺼짐 정리는 B 항목만 지움");
  // 옛 모양(저장소에 하나 · norun)은 읽을 때 버림
  writeState(r, { ...ES.readState(r), norun: { id: "old", key: "x", ws: wsA, issued: false, due: false, ms: 0 } });
  ES.tickStall(r, wsA, last + 105 * 1000, last + 120 * 1000);
  ok(!ES.readState(r).norun && NR(r, wsA), "옛 모양 항목은 버리고 새 모양으로 셈");
}

console.log("[11] 미뤄 둔 사이 풀린 사건 — 다음 턴 시작 때 경보로 올리지 않음 · 아직 조건이 찬 것만 올림(구현 검증 1회차 blocker)");
{
  const mkWs = (n) => { const w = fs.mkdtempSync(path.join(os.tmpdir(), "enrstall_ws_" + n + "_")); const f = CL.contractFileFor(w, "ko"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ scoutMode: "on" })); return w; };
  const t0 = Date.now() - 2 * 60 * MIN;
  // ㄱ: 쉬는 중 미룸 → 실행이 끝나 잠금이 사라짐 → 정기 처리 전에 질문
  const w1 = mkWs("h1");
  ES.noteRunStart(w1, "Q1", w1, t0); writeLock(w1, process.pid, "Q1");
  writeState(w1, { ...ES.readState(w1), hang: { id: "Q1", runId: "Q1", since: new Date(t0).toISOString(), ws: w1, spans: [[t0, t0 + ES.HANG_MS]], foldedMs: 0, ms: ES.HANG_MS, issued: false, due: false } });
  ES.tickStall(w1, w1, t0 + ES.HANG_MS, t0 + ES.HANG_MS + 5000);
  ok(ES.stallView(w1, w1).hang && ES.stallView(w1, w1).hang.due === true && stallAlerts(w1).length === 0, "ㄱ 쉬는 중=미룸");
  dropLock(w1);
  EW.markTurnStart(w1, Date.now());
  ok(ES.issueDueAtTurnStart(w1) === 0 && stallAlerts(w1, "hang").length === 0 && !ES.readState(w1).hang, "잠금이 사라진 ㄱ=턴 시작 때 경보 없이 지움");
  // ㄱ: 아직 살아 있는 실행이면 올림
  const w2 = mkWs("h2");
  ES.noteRunStart(w2, "Q2", w2, t0); writeLock(w2, process.pid, "Q2");
  writeState(w2, { ...ES.readState(w2), hang: { id: "Q2", runId: "Q2", since: new Date(t0).toISOString(), ws: w2, spans: [[t0, t0 + ES.HANG_MS]], foldedMs: 0, ms: ES.HANG_MS, issued: false, due: true } });
  EW.markTurnStart(w2, Date.now());
  ok(ES.issueDueAtTurnStart(w2) === 1 && stallAlerts(w2, "hang").length === 1, "아직 살아 있는 실행의 ㄱ=턴 시작 때 경보");
  dropLock(w2); ES.tickStall(w2, w2, NaN, Date.now());
  // ㄷ: 쉬는 중 미룸 → 기다림이 정리됨(applied) → 정기 처리 전에 질문
  const w3 = mkWs("n3");
  const last = Date.now() - 60 * MIN;
  writeWait(w3, w3, { sid: "w3", since: new Date(last).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-w3" });
  ES.tickStall(w3, w3, last + 60 * 1000, last + 75 * 1000);
  writeState(w3, { ...ES.readState(w3), norunBy: { [LK(w3)]: { ...NR(w3, w3), spans: [[last, last + ES.NORUN_MS]], foldedMs: 0, ms: ES.NORUN_MS } } });
  ES.tickStall(w3, w3, last + ES.NORUN_MS, last + ES.NORUN_MS + 5000);
  ok(ES.stallView(w3, w3).norun && ES.stallView(w3, w3).norun.due === true && stallAlerts(w3).length === 0, "ㄷ 쉬는 중=미룸");
  ME.settleEnrichStop(w3, { ws: w3 }, { outcome: "applied", reason: "" });
  EW.markTurnStart(w3, Date.now());
  ok(ES.issueDueAtTurnStart(w3) === 0 && stallAlerts(w3, "norun").length === 0 && !NR(w3, w3), "기다림이 정리된 ㄷ=턴 시작 때 경보 없이 지움");
  // ㄷ: 아직 기다리고 실행도 없으면 올림
  const w4 = mkWs("n4");
  writeWait(w4, w4, { sid: "w4", since: new Date(last).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-w4" });
  ES.tickStall(w4, w4, last + 60 * 1000, last + 75 * 1000);
  writeState(w4, { ...ES.readState(w4), norunBy: { [LK(w4)]: { ...NR(w4, w4), spans: [[last, last + ES.NORUN_MS]], foldedMs: 0, ms: ES.NORUN_MS, due: true } } });
  EW.markTurnStart(w4, Date.now());
  ok(ES.issueDueAtTurnStart(w4) >= 1 && stallAlerts(w4, "norun").length === 1, "아직 기다리는 ㄷ=턴 시작 때 경보");
  // ㄷ: 30분이 찼어도 지금 실행이 돌면 올리지 않음(그 결과가 곧 항목을 닫거나 새로 셈) · 실행이 없어지면 올림
  const w5 = mkWs("n5");
  writeWait(w5, w5, { sid: "w5", since: new Date(last).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-w5" });
  ES.tickStall(w5, w5, last + 60 * 1000, last + 75 * 1000);
  writeState(w5, { ...ES.readState(w5), norunBy: { [LK(w5)]: { ...NR(w5, w5), spans: [[last, last + ES.NORUN_MS]], foldedMs: 0, ms: ES.NORUN_MS } } });
  EW.markTurnStart(w5, Date.now());
  writeLock(w5, process.pid, "R5");
  ES.tickStall(w5, w5, NaN, Date.now());
  ok(stallAlerts(w5, "norun").length === 0 && !NR(w5, w5).issued, "지금 실행이 도는 중=ㄷ 경보 안 올림");
  dropLock(w5);
  ES.tickStall(w5, w5, NaN, Date.now());
  ok(stallAlerts(w5, "norun").length === 1, "실행이 없어지면 올림");
}

console.log("[12] 잠금 밖에서 읽은 뒤 잠금을 잡기 전에 다른 실행이 끝까지 마침 — 옛 값으로 경보를 띄우지 않음 · 실행기가 기다림을 정리하면 바로 닫음(구현 검증 2회차 blocker)");
{
  const waitFile = (repo, ws) => path.join(ME.ENRICH_DIR, "stop-" + ME.repoKeyFor(repo) + "-" + ME.labelKeyOf(ws) + ".json");
  const last = Date.now() - 60 * MIN, t0 = Date.now() - 2 * 60 * MIN;
  // ㄷ: 미룬 항목 · 턴 시작 · 판독 뒤 잠금 전에 기다림이 정리되고 실행 잠금도 풀림
  const r1 = mkRepo("rc1"), ws1 = path.join(os.tmpdir(), "enrstall_ws_rc1");
  writeWait(r1, ws1, { sid: "x1", since: new Date(last).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-x1" });
  ES.tickStall(r1, ws1, last + 60 * 1000, last + 75 * 1000);
  writeState(r1, { ...ES.readState(r1), norunBy: { [LK(ws1)]: { ...NR(r1, ws1), spans: [[last, last + ES.NORUN_MS]], foldedMs: 0, ms: ES.NORUN_MS, due: true } } });
  EW.markTurnStart(ws1, Date.now());
  ES.tickStall(r1, ws1, NaN, Date.now(), { _testBeforeLock: () => { writeLock(r1, process.pid, "Z1"); ES.noteRunStart(r1, "Z1", ws1); fs.unlinkSync(waitFile(r1, ws1)); ES.noteRunEnd(r1, "Z1"); dropLock(r1); } });
  ok(stallAlerts(ws1, "norun").length === 0 && !NR(r1, ws1), "ㄷ: 잠금 안에서 다시 읽음 — 정리된 기다림의 미룬 경보를 띄우지 않고 지움");
  // ㄱ: 미룬 항목 · 판독 뒤 잠금 전에 실행이 끝나 잠금이 풀림
  const r2 = mkRepo("rc2"), ws2 = path.join(os.tmpdir(), "enrstall_ws_rc2");
  ES.noteRunStart(r2, "Z2", ws2, t0); writeLock(r2, process.pid, "Z2");
  writeState(r2, { ...ES.readState(r2), hang: { id: "Z2", runId: "Z2", since: new Date(t0).toISOString(), ws: ws2, spans: [[t0, t0 + ES.HANG_MS]], foldedMs: 0, ms: ES.HANG_MS, issued: false, due: true } });
  EW.markTurnStart(ws2, Date.now());
  ES.tickStall(r2, ws2, NaN, Date.now(), { _testBeforeLock: () => dropLock(r2) });
  ok(stallAlerts(ws2, "hang").length === 0 && !ES.readState(r2).hang, "ㄱ: 잠금 안에서 다시 읽음 — 끝난 실행의 미룬 경보를 띄우지 않고 지움");
  // 띄운 ㄷ 경보 → 실행기가 기다림을 정리(applied) → 창의 정기 처리를 기다리지 않고 바로 닫힘(정리 중에 끼어든 처리가 띄운 경보도 이 순서로 닫힘)
  const r3 = mkRepo("rc3"), ws3 = path.join(os.tmpdir(), "enrstall_ws_rc3");
  EW.markTurnStart(ws3, Date.now());
  writeWait(r3, ws3, { sid: "x3", since: new Date(last).toISOString(), lastAt: new Date(last).toISOString(), alertId: "a-x3" });
  ES.tickStall(r3, ws3, last + 60 * 1000, last + 75 * 1000);
  writeState(r3, { ...ES.readState(r3), norunBy: { [LK(ws3)]: { ...NR(r3, ws3), spans: [[last, last + ES.NORUN_MS]], foldedMs: 0, ms: ES.NORUN_MS } } });
  ES.tickStall(r3, ws3, NaN, Date.now());
  ok(stallAlerts(ws3, "norun").length === 1, "ㄷ 경보 띄움");
  ME.settleEnrichStop(r3, { ws: ws3 }, { outcome: "applied", reason: "" });
  ok(stallAlerts(ws3, "norun").length === 0 && !NR(r3, ws3), "실행기가 기다림을 정리하면 그 자리에서 ㄷ 경보 닫힘·항목 지움(정기 처리 없이)");
}

try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* 정리 실패 무해 */ }
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
