/*
 * [PERF-UI-RULES-FIXES-2026-10-30 §5] 자동 보강 경고 ↔ 카드 '완료' 불일치(사용자 실보고 ⑤)
 *  [1] (가) 죽은 지도 잠금 스스로 풀기 — 보유 프로그램이 끝났으면 옆으로 옮기고(삭제 아님) 이어서 진행 · 정보 등급 기록 · 살아 있는 보유자는 건드리지 않음 · 그새 바뀐 잠금은 원위치
 *  [2] (나) 멈춤 한 건=경보 한 건 — 같은 사유가 이어지면 '확인함' 뒤에도 다시 안 냄 · 사유가 바뀌면 갈아끼움 · 멈춤 아닌 결과로 끝나면 멈춤 상태·미확인 경보를 함께 닫음
 *  [3] 실제 실행(runEnrich) 재현 — 완료된 작업 + 끝난 프로그램이 남긴 지도 잠금 → 스스로 풀고 진행 · 살아 있는 보유자에 막힘 → 경보 1건 · 풀리면 함께 닫힘
 *  [4] (다) 카드·'0회인 이유'가 같은 사실 — 컴파일 산출물의 카드 코드를 가짜 화면 요소로 실제 실행
 *  [5] 구현 검증 1·2판 지적 — 회수 권리 사슬(끼어들기 순서 재현 3가지) · 빈 권리 파일·빈 본 잠금 · 다른 저장소/같은 저장소 다른 작업 폴더 경보 보존 · 실패 대체 경로 ·
 *      경보를 쓰기 전에 꺼져도 다음에 띄움 · 띄운 기록 상한(장부 50건·열쇠 300개)과 무관 · 꺼짐/동의 없음이면 그 작업 폴더의 남은 멈춤 경보 닫기
 *      · 3판: 옮기기 실패 뒤 남의 권리 파일 보존 · 죽은 권리 여러 단계 · 멈춤 기록 잠금(끼어든 알림·정리가 넘김 · 끝난 프로그램의 잠금 회수) · 경보 쓴 직후 꺼짐 뒤 무중복
 * 2026-11-08 계약 변경(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §4-1 · 구현 검증 1회차 f-7fae2850): '할 일 없음'은 작업 단계 도달이 확인된 사유(이미 최신·문서만 바뀜·보류 확인 등)일 때만
 *   멈춤을 정리한다 — 대기표 낡음(기다림)과 이월 기록 쓰기 실패는 정리하지 않는다. 그래서 이 시험의 '할 일 없이 끝남'은 실제 실행기 모양인 { outcome:"noop", reason:"already-enriched" } 로 쓴다
 *   (사유 없는 noop 은 실행기가 만들지 않는 모양 — 종전엔 사유와 무관하게 정리했다). 기다림 쪽 반례는 tests/enrich-wait.test.js 가 잠근다.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "esa_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const crypto = require("crypto");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const PM = MR.PM;
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const LOCK_DIR = path.join(process.env.CODEX_BRIDGE_HOME, "project-map-locks");
const isDead = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { return !!(e && e.code === "ESRCH"); } };
// 끝난 프로그램 번호 — 방금 끝난 자식의 번호는 다른 프로그램이 곧바로 받을 수 있어(전체 시험 3회 간헐 실패 · 프로그램을 계속 띄우면 재현) 아무도 안 쓰는 큰 번호를 먼저 쓴다. 없으면 자식 실행으로 얻는다.
const deadPid = () => { for (let p = 4194300; p > 100000; p -= 4097) if (isDead(p)) return p; try { const r = cp.spawnSync(process.execPath, ["-e", "0"], { windowsHide: true }); if (r && r.pid && isDead(r.pid)) return r.pid; } catch { /* 없음 */ } return 0; };
// 살아 있는 '다른' 프로그램 — 자식 실행이 막히면 부모 프로세스 번호(살아 있음)를 쓴다
const liveOther = (ms) => { try { const c = cp.spawn(process.execPath, ["-e", "setTimeout(function(){}, " + ms + ")"], { windowsHide: true, stdio: "ignore" }); if (c && c.pid) return { pid: c.pid, kill() { try { c.kill(); } catch { /* 무해 */ } } }; } catch { /* 아래로 */ } return { pid: process.ppid, kill() {} }; };
const evs = (kind) => (CL.readIntegrityEvents() || []).filter((e) => e && e.kind === kind);
// 죽은 토큰의 회수 권리 이름 — 실행기와 같은 규칙(잠금 경로 + ".rc-" + 판독 내용의 지문 16자)
const idOf = (x) => crypto.createHash("sha1").update(String(x)).digest("hex").slice(0, 16);
const claimBase = (lp, raw) => lp + ".rc-" + idOf(raw);
const claimsOf = (lp) => fs.readdirSync(LOCK_DIR).filter((f) => f.startsWith(path.basename(lp) + ".rc-"));
const quarOf = (lp) => fs.readdirSync(LOCK_DIR).filter((f) => f.startsWith(path.basename(lp) + ".quarantined."));
const pastSec = () => (Date.now() - MR.RECLAIM_STALE_MS - 5000) / 1000;

console.log("[1] (가) 죽은 지도 잠금 스스로 풀기");
{
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "esa_repo_"));
  const ctx = MR.ctxFor(repo);
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  const pid = deadPid();
  ok(!!pid && isDead(pid), "(전제) 이미 끝난 프로그램 번호 " + pid);
  for (const lp of ctx.LOCKS) fs.writeFileSync(lp, pid + "-dead01");
  const before = evs("map-lock-reclaimed").length;
  const r = MR.withMapLock(repo, () => "잡힘");
  ok(r.ok === true && r.result === "잡힘", "끝난 프로그램이 남긴 잠금이 있어도 스스로 풀고 지도 잠금을 잡음 " + JSON.stringify(r));
  const names = fs.readdirSync(LOCK_DIR);
  const moved = names.filter((f) => f.includes(".quarantined.") && ctx.LOCKS.some((lp) => f.startsWith(path.basename(lp) + ".quarantined.")));
  ok(moved.length === ctx.LOCKS.length && moved.every((f) => fs.readFileSync(path.join(LOCK_DIR, f), "utf8") === pid + "-dead01"), "남은 잠금은 지우지 않고 옆으로 옮김(내용 그대로) — " + moved.length + "개");
  ok(ctx.LOCKS.every((lp) => !fs.existsSync(lp)), "작업이 끝나면 잠금은 평소처럼 놓임");
  ok(ctx.LOCKS.every((lp) => claimsOf(lp).length === 0), "회수가 끝나면 그 죽은 잠금의 회수 권리 파일도 정리됨");
  const rec = evs("map-lock-reclaimed").slice(before);
  ok(rec.length === ctx.LOCKS.length && rec.every((e) => e.severity === "info" && /끝난 프로그램/.test(e.detailKo) && /옆으로 옮김/.test(e.detailKo)), "정리할 때마다 정보 등급 기록 한 줄(배너·상태바 경보 수에는 안 들어감)");
  // 살아 있는 보유자 — 건드리지 않음
  const repo2 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_repo2_"));
  const ctx2 = MR.ctxFor(repo2);
  const live = liveOther(8000);
  try {
    fs.writeFileSync(ctx2.LOCKS[0], live.pid + "-alive1");
    const r2 = MR.withMapLock(repo2, () => "잡힘");
    ok(r2.ok === false && /lock-timeout/.test(String(r2.error)), "살아 있는 보유자(잠깐 겹침)=종전처럼 기다렸다 물러남");
    ok(fs.readFileSync(ctx2.LOCKS[0], "utf8") === live.pid + "-alive1" && quarOf(ctx2.LOCKS[0]).length === 0, "살아 있는 보유자의 잠금은 옮기지 않음");
    const rA = MR.reclaimDeadMapLock(ctx2.LOCKS[0], repo2);
    ok(rA.ok === false && rA.why === "not-dead" && fs.readFileSync(ctx2.LOCKS[0], "utf8") === live.pid + "-alive1" && claimsOf(ctx2.LOCKS[0]).length === 0, "회수 함수를 직접 불러도 살아 있는 보유자의 잠금은 그대로(회수 권리 파일도 안 만듦)");
  } finally { live.kill(); try { fs.unlinkSync(ctx2.LOCKS[0]); } catch { /* 무해 */ } }
  // 이 프로세스 자신이 쥔 잠금 — 건드리지 않음
  const lp3 = path.join(LOCK_DIR, "esa-self.lock");
  fs.writeFileSync(lp3, process.pid + "-self01");
  ok(MR.reclaimDeadMapLock(lp3, repo).ok === false && fs.existsSync(lp3), "이 프로세스 자신의 잠금은 회수 대상 아님");
  fs.unlinkSync(lp3);
  // 그새 다른 잠금으로 바뀐 경우 — 옮긴 파일이 판독한 그 잠금이 아니면 즉시 원위치
  const lp4 = path.join(LOCK_DIR, "esa-race.lock");
  fs.writeFileSync(lp4, deadPid() + "-race01");
  const origRen = fs.renameSync; let first = true;
  fs.renameSync = function (a, b) { const out = origRen.apply(this, arguments); if (first && String(b).includes(".quarantined.")) { first = false; fs.writeFileSync(b, "424242-newlock"); } return out; };
  let r4;
  try { r4 = MR.reclaimDeadMapLock(lp4, repo); } finally { fs.renameSync = origRen; }
  ok(r4 && r4.ok === false && r4.why === "restored" && fs.readFileSync(lp4, "utf8") === "424242-newlock", "옮긴 파일이 판독한 잠금과 다르면(그새 생긴 잠금) 원위치로 되돌림");
  fs.unlinkSync(lp4);
}

console.log("[2] (나) 멈춤 한 건=경보 한 건 · 풀리면 함께 닫힘");
{
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "esa_srepo_"));
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "esa_sws_"));
  const openL = (w) => (CL.readIntegrityEvents() || []).filter((e) => e && !e.ack && e.kind === "enrich-parked" && e.workspace && CL.normWs(e.workspace) === CL.normWs(w));
  const open = () => openL(ws);
  const all = () => evs("enrich-parked").filter((e) => e.workspace && CL.normWs(e.workspace) === CL.normWs(ws));
  ME.notifyEnrichParked(ws, "map-lock", repo);
  ok(open().length === 1 && ME.readEnrichStop(repo, ws) && ME.readEnrichStop(repo, ws).reason === "map-lock" && ME.readEnrichStop(repo, ws).issued === true, "첫 멈춤=경보 1건 + 멈춤 상태 기록('띄움' 표시)");
  ME.notifyEnrichParked(ws, "map-lock", repo);
  ok(open().length === 1 && all().length === 1, "같은 멈춤이 이어지면 다시 내지 않음");
  CL.ackIntegrityEvents(open().map((e) => e.id));
  ok(open().length === 0, "(전제) '확인함'으로 경보를 닫음");
  ME.notifyEnrichParked(ws, "map-lock", repo);
  ok(open().length === 0 && all().length === 1, "★확인한 뒤에도 같은 멈춤이 이어지는 동안은 다시 내지 않음(종전엔 5분 뒤 다시 떴다)");
  ME.notifyEnrichParked(ws, "queue-damaged", repo);
  ok(open().length === 1 && ME.readEnrichStop(repo, ws).reason === "queue-damaged", "사유가 바뀌면 새 경보(종전처럼 갈아끼움)");
  const J = (phase, configWs) => ({ st: "ok", job: { phase, configWs } });
  ok(ME.settleEnrichStop(repo, { ws }, { outcome: "parked", reason: "map-lock" }, J("done")) === false && open().length === 1, "멈춤으로 끝난 실행=그대로 둠");
  ok(ME.settleEnrichStop(repo, { ws }, { outcome: "busy" }, J("done")) === false && open().length === 1, "다른 실행과 겹쳐 물러난 실행(busy)=그대로 둠");
  ok(ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "already-enriched" }, { st: "damaged" }) === false && open().length === 1, "작업 기록을 못 읽으면 풀렸다고 단정하지 않음");
  // 작업이 보류여도 이 실행은 시작 단계를 지나왔다 — 시작 단계 칸(지금 queue-damaged)은 정리하고, 작업 단계 칸(보류)은 그대로(카드도 보류를 보임)
  ME.notifyEnrichParked(ws, "precision-failed", repo, "job");
  const openJ2 = () => open().filter((e) => e.stopScope === "job"), openS2 = () => open().filter((e) => e.stopScope === "start");
  ok(openJ2().length === 1 && openS2().length === 1, "(전제) 같은 작업 폴더에 시작 단계 경보·작업 단계(보류) 경보가 칸별로 하나씩 — 서로 갈아끼우지 않음");
  ok(ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "parked" }, J("parked")) === true && openS2().length === 0 && ME.readEnrichStop(repo, ws) === null && openJ2().length === 1 && !!ME.readEnrichStop(repo, ws, "job"), "★작업이 보류여도 시작 단계 멈춤은 정리(경보 닫힘) · 보류(작업 단계) 기록·경보는 그대로");
  ok(ME.settleEnrichStop(repo, { ws }, { outcome: "noop", reason: "already-enriched" }, J("done")) === true && open().length === 0 && ME.readEnrichStop(repo, ws, "job") === null, "★멈춤 아닌 결과로 끝나고 작업도 보류가 아니면 작업 단계 칸까지 지우고 경보를 닫음");
  // 작업에 적힌 작업 폴더(configWs)가 이 실행의 작업 폴더와 다를 때 — 그 이름표의 '작업 단계' 멈춤만 함께 닫고, '시작 단계' 멈춤은 그 작업 폴더 몫으로 남긴다
  const wsJ = fs.mkdtempSync(path.join(os.tmpdir(), "esa_swsJ_")), wsS = fs.mkdtempSync(path.join(os.tmpdir(), "esa_swsS_"));
  ME.notifyEnrichParked(wsJ, "precision-failed", repo, "job");
  ME.notifyEnrichParked(wsS, "map-lock", repo, "start");
  ok(ME.settleEnrichStop(repo, { ws: "d:/다른/폴더" }, { outcome: "noop", reason: "already-enriched" }, J("done", wsJ)) === true && openL(wsJ).length === 0 && ME.readEnrichStop(repo, wsJ, "job") === null, "★작업에 적힌 작업 폴더의 '작업 단계' 멈춤은 작업이 정상으로 끝나면 함께 닫힘");
  ok(ME.settleEnrichStop(repo, { ws: "d:/다른/폴더" }, { outcome: "noop", reason: "already-enriched" }, J("done", wsS)) === false && openL(wsS).length === 1 && !!ME.readEnrichStop(repo, wsS), "★다른 작업 폴더의 '시작 단계' 멈춤(지도 잠금 등)은 그 작업 폴더 몫 — 건드리지 않음(검증 2판 f-ffc869db)");
  ME.notifyEnrichParked(ws, "map-lock", repo);
  ok(open().length === 1, "풀린 뒤의 멈춤은 새 사건=경보 1건");
  ok(ME.settleEnrichStop(repo, { ws }, { outcome: "applied" }, { st: "absent" }) === true && open().length === 0, "적용으로 끝난 실행도 닫음");
  // 저장소를 모르는 옛 호출은 종전 동작 그대로(미확인 같은 사유만 억제)
  const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_sws2_"));
  ME.notifyEnrichParked(ws2, "x-reason"); ME.notifyEnrichParked(ws2, "x-reason");
  ok(evs("enrich-parked").filter((e) => CL.normWs(e.workspace) === CL.normWs(ws2)).length === 1, "저장소 없이 부르는 옛 호출=종전 중복 억제 그대로");
  const src = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  ok((src.match(/notifyEnrichParked\(String\([^\n]*?\), (?:reason|"input-doc-only"), repo, (?:"(?:start|job)"|slot9)\)/g) || []).length === 3 && /let slot9 = "start";[^\n]*\n[^\n]*jr9\.job\.phase === "parked" && \(jobMut \|\| String\(jr9\.job\.parkedReason \|\| ""\) === String\(reason\)\)\) slot9 = "job";/.test(src) && /settleEnrichStop\(repo, o, result\);[^\n]*\n\s*appendP10Terminals\(repo, p10, result\);/.test(src), "실행기의 멈춤 알림 세 곳이 저장소·칸을 넘기고(기본 보류 처리는 작업을 보류로 저장했거나 같은 사유로 보류된 작업이면 작업 단계 칸 — 8판), 실행 본체가 끝난 직후 멈춤 풀기를 부름");
  // 같은 사유라도 그 사이 새 시도(자동 재시도 등)가 있었으면 새 사건 — 실제 동작은 enrich-visibility [3-1a](확인 뒤 자동 재시도 실패=새 경보)가 실행으로 확인
  ok(/const reasonHead = \(x\) => String\(x \|\| ""\)\.split\(":"\)\[0\];/.test(src) && /const same = !!\(cur && cur\.mark === mark && cur\.sid && \(ensureJob \? reasonHead\(cur\.reason\) === reasonHead\(reason\) : cur\.reason === reason\)\);/.test(src) &&/if \(same && cur\.issued\) return "quiet";/.test(src) && /const w = withStopLock\(repo, wsLbl, \(\) => \{/.test(src) && /stopOncePrefix\(repo, wsLbl, slot\) \+ rec\.sid, \{ supersedeSameKindWs: true, repoKey: rk, sticky: true, match: alertMatchFor\(slot\) \}/.test(src) && /const stopOncePrefix = \(repo, label, scope\) => "enrich-parked:" \+ repoKeyFor\(repo\) \+ ":" \+ labelKeyOf\(label \|\| repo\) \+ ":" \+ slotOf\(scope\) \+ ":";/.test(src) && /writeEnrichStop\(repo, wsLbl, \{ \.\.\.rec, issued: true \}\)/.test(src), "같은 사건 판정=사유+작업 진행 표식 · 경보는 '저장소+이름표+칸+사건 번호' 열쇠로 한 번만 · 같은 칸 경보끼리만 갈아끼움 · 띄움 여부는 멈춤 기록이 정본");
  ok(!/closeEnrichAlerts\(repo, o\.ws \|\| repo\)/.test(src) && !/CL\.supersedeIntegrity\(null, "enrich-parked", String\(o\.ws \|\| repo\)\)/.test(src), "완주 지점은 경보를 직접 닫지 않음 — 바로 뒤 칸별 정리가 맡음(작업 폴더 이름만·칸 구분 없이 닫지 않음 — 1·8판)");
}

console.log("[3] 실제 실행 재현 — 완료된 작업 + 남은 지도 잠금");
{
  const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
  const put = (root, rel, body) => { const f = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "esa_run_"));
  put(ws, "src/a.js", "// a\nexport const A = 1;\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  const ir = MR.initTopologyForBootstrap(ws);
  ok(ir.st === "created" && MB.ensureQueue(ws, PM) === true, "(전제) 임시 프로젝트 지도·대기표 준비");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  const EMPTY = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [] } });
  const run = () => ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: EMPTY }, trigger: "test" });
  const repoB0 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_runB0_"));
  const openR = (r) => (CL.readIntegrityEvents() || []).filter((e) => e && !e.ack && e.kind === "enrich-parked" && e.repoKey === ME.repoKeyFor(r));
  ME.notifyEnrichParked(ws, "map-lock", repoB0); // 같은 작업 폴더 이름표 · 다른 저장소(정찰 대상을 바꾼 경우와 같은 모양)
  const r0 = run();
  const j0 = ME.readEnrichJob(ws);
  ok(j0.st === "ok" && j0.job.phase === "done", "(전제) 첫 실행으로 작업 완료: " + JSON.stringify(r0));
  ok(openR(repoB0).length === 1 && !!ME.readEnrichStop(repoB0, ws), "★실제 완주(" + r0.outcome + ")의 경보 닫기가 같은 작업 폴더의 다른 저장소 경보·멈춤 상태를 건드리지 않음(검증 1판 blocker f-83cb2d17)");
  // 이 저장소(A) 경보 + 저장소 표식 없는 옛 경보만 센다(B0 경보는 같은 이름표라도 제외)
  const open = () => (CL.readIntegrityEvents() || []).filter((e) => e && !e.ack && e.kind === "enrich-parked" && e.workspace && CL.normWs(e.workspace) === CL.normWs(ws) && (!e.repoKey || e.repoKey === ME.repoKeyFor(ws)));
  // 사용자 사고 재현: 끝난 프로그램이 이 저장소의 지도 잠금을 남김
  const ctx = MR.ctxFor(ws);
  const pid = deadPid();
  for (const lp of ctx.LOCKS) fs.writeFileSync(lp, pid + "-crash1");
  const r1 = run();
  ok(r1.outcome !== "parked" && open().length === 0 && ctx.LOCKS.every((lp) => !fs.existsSync(lp)), "★완료된 작업 + 끝난 프로그램의 잠금 → 스스로 풀고 진행(멈춤 경보 없음): " + JSON.stringify(r1));
  // 살아 있는 보유자에 막힘 → 경보 1건 · 이어지면 그대로 · 풀리면 함께 닫힘
  const live = liveOther(30000);
  try {
    fs.writeFileSync(ctx.LOCKS[0], live.pid + "-busy01");
    const r2 = run();
    ok(r2.outcome === "parked" && r2.reason === "map-lock" && open().length === 1 && ME.readEnrichStop(ws, ws) && ME.readEnrichStop(ws, ws).reason === "map-lock", "살아 있는 보유자에 막힘=멈춤 경보 1건 + 멈춤 상태: " + JSON.stringify(r2));
    CL.ackIntegrityEvents(open().map((e) => e.id));
    run();
    ok(open().length === 0, "★'확인함' 뒤 같은 원인으로 또 막혀도 경보가 다시 뜨지 않음");
  } finally { live.kill(); try { fs.unlinkSync(ctx.LOCKS[0]); } catch { /* 무해 */ } }
  ME.notifyEnrichParked(ws, "map-lock", ws); // 같은 멈춤이라 새로 안 냄
  CL.supersedeIntegrity(null, "enrich-parked", ws, { repoKey: ME.repoKeyFor(ws) }); // 이 저장소 경보만 걷어 내고 옛 형식 경보로 바꿔 둔다(B0 경보는 남김)
  CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: ws, kind: "enrich-parked", severity: "warning", detailKo: "지도 자동 보강이 멈췄습니다(사유: map-lock)", detail: "x" });
  ok(open().length === 1, "(전제) 확인 안 한 멈춤 경보 1건이 떠 있음(설치 전 옛 형식 — 사용자 화면과 같은 모양)");
  const r3 = run();
  ok(r3.outcome !== "parked" && open().length === 0 && ME.readEnrichStop(ws, ws) === null, "★원인이 풀린 다음 실행이 할 일 없이 끝나도 멈춤 경보·멈춤 상태가 함께 닫힘(종전엔 완주 때만): " + JSON.stringify(r3));
  ok(openR(repoB0).length === 1 && !!ME.readEnrichStop(repoB0, ws), "★A 의 실제 실행이 할 일 없이 끝나도(noop) B0 의 경보·멈춤 상태는 그대로(검증 1판 재현 순서)");
  ME.notifyEnrichParked(ws, "map-lock", repoB0);
  ok(openR(repoB0).length === 1 && evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(repoB0)).length === 1, "B0 가 다시 알려도 중복 없이 1건(같은 사건 · 사라지지도 않음)");
}

console.log("[4] (다) 카드·'0회인 이유'가 같은 사실(산출물 실제 실행)");
{
  const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const pick = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
  const tbl = (src, head, close) => { const s0 = src.indexOf(head); return s0 < 0 ? "" : src.slice(s0, src.indexOf(close, s0) + close.length); };
  const webSrc = [tbl(outSrc, "var PARK_REASONS=", "};"), tbl(outSrc, "var FAIL_TEXT=", "};"), tbl(outSrc, "var NEXT_AUTO_TEXT=", "};"), tbl(outSrc, "var NEXT_CHECK_NOTE=", "];"), tbl(outSrc, "var TODO_TEXT=", "};"),
    pick(outSrc, "function failureText("), pick(outSrc, "function failureAdvice("), pick(outSrc, "function parkReasonText("), pick(outSrc, "function nextAutoText("), pick(outSrc, "function enrichParkLines(")].join("\n");
  const W = new Function("T", webSrc + "\nreturn { parkReasonText };")((ko) => ko);
  const WE = new Function("T", webSrc + "\nreturn { parkReasonText };")((ko, en) => en);
  for (const k of ["map-lock", "pipeline-wal", "git-uncertain", "read-uncertain", "queue-damaged", "topology-absent", "topology-unreadable", "topology-invalid", "job-damaged", "decision-index", "policy-frontier", "consent-damaged", "no-consent", "invalid-mode", "job-write"]) {
    const t = W.parkReasonText(k, {}), te = WE.parkReasonText(k, {});
    ok(t !== k && /[가-힣]/.test(t) && !/[가-힣]/.test(te) && te !== k, "시작 단계 사유를 쉬운 말로(" + k + " → " + t.slice(0, 30) + "…)");
  }
  ok(W.parkReasonText("job-write:lock", {}).startsWith("작업 기록을 쓰지 못했어요"), "꼬리 붙은 사유도 앞부분으로 찾음");
  const s0 = outSrc.indexOf("// P8 — 자동 보강 상태 줄");
  const e0 = outSrc.indexOf("row.appendChild(st9);", s0);
  ok(s0 > 0 && e0 > s0, "(전제) 카드 코드 구간 추출");
  const seg = outSrc.slice(s0, e0 + "row.appendChild(st9);".length) + "\n}";
  const mkEl = (tag) => ({ tag, children: [], textContent: "", style: {}, className: "", title: "", disabled: false, appendChild(c) { this.children.push(c); return c; }, addEventListener() {} });
  const doc = { createElement: mkEl, createTextNode: (t) => ({ tag: "#text", textContent: t, children: [] }) };
  const textOf = (n) => (n.textContent || "") + (n.children || []).map(textOf).join("");
  const runCard = (enrich, T9) => { const row = mkEl("row"); new Function("T", "d", "mmCur", "row", "document", "vscode", webSrc + "\n" + seg)(T9 || ((ko) => ko), { enrich, mapReadiness: {} }, null, row, doc, { postMessage() {} }); return textOf(row); };
  const done = { phase: "done", applied: 3, rejected: 0, investigation: 0, dropped: 0, provider: "self", calls: null, lastFailure: null };
  const base = { consentSt: "ok", selfAuto: true, paidMode: null, humanAction: null, job: done, awaitingVerification: 0, previousRunAwaiting: 0, unattributedDeferred: 0, deferredSt: "ok", queuePending: false, carry: null };
  const tStop = runCard({ ...base, stop: { reason: "map-lock", since: "2026-10-30T11:36:04.000Z" } });
  ok(tStop.includes("자동 보강: 시작하지 못함 — 다른 작업이 지도를 쓰는 중이라") && tStop.includes("원인이 풀리면 이 줄과 경보가 함께 사라져요") && tStop.includes("지난 실행: 완료(적용 3건)") && !tStop.includes("자동 보강: 완료 — 적용"), "★작업은 완료여도 멈춤 상태가 있으면 카드가 '시작하지 못함'+사유+지난 결과(경보와 같은 사실): " + tStop.slice(0, 160));
  const tDone = runCard({ ...base, stop: null });
  ok(tDone.includes("자동 보강: 완료 — 적용 3건") && !tDone.includes("시작하지 못함"), "멈춤 상태가 없으면 종전 '완료' 그대로");
  const tPark = runCard({ ...base, job: { ...done, phase: "parked", parkedReason: "self-failed" }, stop: { reason: "self-failed", since: "" } });
  ok(tPark.includes("자동 보강: 보류됨") && !tPark.includes("시작하지 못함"), "작업이 보류면 종전 보류 화면 그대로(멈춤 상태와 겹쳐 두 번 말하지 않음)");
  const tOpen = runCard({ ...base, job: { ...done, phase: "open" }, stop: { reason: "map-lock", since: "" } });
  ok(tOpen.includes("자동 보강: 진행 중") && !tOpen.includes("시작하지 못함"), "진행 중이면 진행 중(실행이 끝나면 멈춤 상태가 정리됨)");
  // [4-가-2 ⑥] 작업이 열린 채 멈춤 기록이 남았고 도는 실행이 없음 → '진행 중'이 아니라 까닭을 계속 보인다(경보를 '확인함' 해도 카드에 남음)
  const openStop = (stop) => ({ ...base, job: { ...done, phase: "open" }, stop: { since: "2026-12-23T09:00:00.000Z", idle: true, ...stop } });
  const tHeld = runCard(openStop({ reason: "pipeline-wal" })), tHeldE = runCard(openStop({ reason: "pipeline-wal" }), (ko, en) => en);
  ok(tHeld.includes("자동 보강: 이어 가지 못함 — 중간에 끊긴 지도 수정을") && !tHeld.includes("진행 중") && tHeldE.includes("could not continue — it tried to clean up an interrupted map change") && !/[가-힣]/.test(tHeldE), "열린 작업 + 멈춤 기록 + 도는 실행 없음 → 까닭을 보임(한 · 영): " + tHeld.slice(0, 80));
  ok(runCard(openStop({ reason: "queue-stale", waiting: true, runs: 2 })).includes("자동 보강: 대기표 기다림"), "열린 작업이 대기표를 기다리는 것도 '진행 중'으로 가리지 않음");
  const tBoth = runCard({ ...base, job: { ...done, phase: "parked", parkedReason: "retry-exhausted" }, stop: { reason: "pipeline-wal", since: "" } });
  ok(tBoth.includes("자동 보강: 보류됨") && tBoth.split("지금은 실행이 시작도 하지 못해요: 중간에 끊긴 지도 수정을").length === 2, "보류된 작업 + 다른 까닭으로 시작도 못 함 → 보류 화면에 그 까닭도 한 번: " + tBoth.slice(0, 120));
  const exK = W.parkReasonText("retry-exhausted:apply(write-failed): claim 기록 실패", {}), exE = WE.parkReasonText("retry-exhausted:apply(write-failed): claim 기록 실패", {});
  ok(exK.includes("지도에 넣기: 기록을 쓰지 못함 · 기록 원문: claim 기록 실패") && exE === "retries were exhausted (last failure — applying to the map: a record could not be written)" && WE.parkReasonText("retry-exhausted", {}) === "retries were exhausted", "재시도 소진의 마지막 실패를 화면 언어로: " + exK + " / " + exE);
  const zr = pick(outSrc, "var zeroReason=function(prefix){");
  const mkZ = (d) => new Function("T", "d", webSrc + "\n" + zr + "\nreturn zeroReason;")((ko) => ko, d);
  const z1 = mkZ({ enrich: { ...base, stop: { reason: "map-lock", since: "" } }, mapReadiness: {} })("map-enrich");
  ok(z1.startsWith("자동 보강이 다음 실행을 시작하지 못했어요: 다른 작업이 지도를 쓰는 중이라"), "'0회인 이유'도 같은 사실: " + z1.slice(0, 80));
  ok(mkZ({ enrich: openStop({ reason: "pipeline-wal" }), mapReadiness: {} })("map-enrich").startsWith("자동 보강이 하던 작업을 이어 가지 못했어요: 중간에 끊긴 지도 수정을"), "'0회인 이유'도 열린 작업의 멈춤 까닭을 말함");
  const z2 = mkZ({ enrich: { ...base, stop: null }, mapReadiness: {} })("map-enrich");
  ok(z2.includes("이미 끝난 뒤로 새로 실행할 일이 없었어요"), "멈춤 상태가 없으면 종전 문구");
  const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(/stop: \(\(\) => \{ try \{ const st9 = typeof ME9\.readEnrichStop === "function" \? ME9\.readEnrichStop\(repo9, ws\)/.test(ext), "화면 데이터가 실행기의 멈춤 상태를 그대로 싣는다(같은 저장소·같은 작업 폴더 이름표의 기록)");
}

console.log("[5] 구현 검증 1·2판 지적 — 회수 권리 사슬 · 빈 파일 · 경보 귀속 · 경보 쓰기 전 꺼짐 · 상한 · 꺼짐 정리");
{
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "esa_r5_"));
  fs.mkdirSync(LOCK_DIR, { recursive: true });
  const recN = () => evs("map-lock-reclaimed").length;
  // (가-1) A 가 회수 권리를 쥐고 본 잠금을 다시 읽는 순간 — 다른 회수자 R 과 보통 잡기 B 가 끼어든다
  {
    const lp = path.join(LOCK_DIR, "esa-nest.lock");
    const d = deadPid();
    ok(!!d && isDead(d), "(전제) 끝난 프로그램 번호 " + d);
    fs.writeFileSync(lp, d + "-deadN");
    const before = recN();
    const origRead = fs.readFileSync; let n = 0, rIn = null, bIn = null, bRan = false;
    fs.readFileSync = function (p) {
      if (String(p) === lp && ++n === 2) { rIn = MR.reclaimDeadMapLock(lp, repo); bIn = CL.withFileLockStrict(lp, () => { bRan = true; return "B"; }); }
      return origRead.apply(this, arguments);
    };
    let rA;
    try { rA = MR.reclaimDeadMapLock(lp, repo); } finally { fs.readFileSync = origRead; }
    ok(n >= 2 && rIn && rIn.ok === false && rIn.why === "reclaim-busy", "★A 가 회수 권리를 쥔 동안 다른 회수자 R 은 같은 권리를 못 만들어 물러남: " + JSON.stringify(rIn));
    ok(bIn && bIn.ok === false && /dead-lock-holder/.test(String(bIn.error)) && !bRan, "보통 잡기 B 는 죽은 잠금이 그대로라 끼어들지 못함");
    ok(rA && rA.ok === true && !!rA.to && !fs.existsSync(lp) && claimsOf(lp).length === 0 && recN() === before + 1, "A 만 옮기고(정보 기록 1줄) 권리 사슬도 정리: " + JSON.stringify(rA));
  }
  // (가-2) 검증 1판 순서 — A 가 죽은 토큰을 읽고 늦는 사이 R 이 회수하고 B 가 정상으로 잡아 쥐고 있음 → A 는 B 의 잠금을 옮기지 않는다
  {
    const lp = path.join(LOCK_DIR, "esa-late.lock");
    const d = deadPid();
    fs.writeFileSync(lp, d + "-deadL");
    const lv = liveOther(8000);
    try {
      const origRead = fs.readFileSync; let n = 0, rIn = null;
      fs.readFileSync = function (p) {
        const out = origRead.apply(this, arguments);
        if (String(p) === lp && ++n === 1) { rIn = MR.reclaimDeadMapLock(lp, repo); fs.writeFileSync(lp, lv.pid + "-holdB"); }
        return out;
      };
      let rA;
      try { rA = MR.reclaimDeadMapLock(lp, repo); } finally { fs.readFileSync = origRead; }
      ok(rIn && rIn.ok === true && !!rIn.to, "(전제) 먼저 온 회수자 R 이 죽은 잠금을 옮김: " + JSON.stringify(rIn));
      ok(rA && rA.ok === true && rA.why === "changed" && fs.readFileSync(lp, "utf8") === lv.pid + "-holdB" && quarOf(lp).length === 1 && claimsOf(lp).length === 0, "★늦은 A 는 권리를 쥔 뒤 다시 읽고 B 의 살아 있는 잠금을 그대로 둠(옮긴 파일은 R 의 것 1개뿐): " + JSON.stringify(rA));
    } finally { lv.kill(); try { fs.unlinkSync(lp); } catch { /* 무해 */ } }
  }
  // (가-3) 검증 2판 순서 — 회수 도중 꺼진 회수자의 권리 파일을 둘이 동시에 이어받으려 함 → 남의 권리 파일을 옮기는 단계가 없어 B 의 잠금이 옮겨지지 않는다
  {
    const lp = path.join(LOCK_DIR, "esa-takeover.lock");
    const d = deadPid(), dRaw = d + "-deadT";
    fs.writeFileSync(lp, dRaw);
    const base = claimBase(lp, dRaw);
    fs.writeFileSync(base, deadPid() + "-crashedReclaimer");
    const lv = liveOther(8000);
    try {
      const origRead = fs.readFileSync; let n = 0, rIn = null;
      fs.readFileSync = function (p) {
        const out = origRead.apply(this, arguments);
        if (String(p) === base && ++n === 1) { rIn = MR.reclaimDeadMapLock(lp, repo); fs.writeFileSync(lp, lv.pid + "-holdB"); }
        return out;
      };
      let rA;
      try { rA = MR.reclaimDeadMapLock(lp, repo); } finally { fs.readFileSync = origRead; }
      ok(rIn && rIn.ok === true && !!rIn.to, "(전제) R 이 꺼진 회수자의 권리를 다음 단계 권리로 이어받아 죽은 잠금을 옮김: " + JSON.stringify(rIn));
      ok(rA && rA.ok === true && rA.why === "changed" && fs.readFileSync(lp, "utf8") === lv.pid + "-holdB" && quarOf(lp).length === 1 && claimsOf(lp).length === 0, "★A 는 B 의 살아 있는 잠금을 옮기지 않음(두 콜백 동시 실행 없음 · 권리 사슬 정리): " + JSON.stringify(rA));
    } finally { lv.kill(); try { fs.unlinkSync(lp); } catch { /* 무해 */ } }
  }
  // (가-4) 회수 권리 파일 상태별: 살아 있는 회수자=물러남 · 끝난 회수자=다음 단계로 이어받음 · 빈 채 오래됨=이어받음 · 빈 채 방금=물러남
  {
    const mk = (name, claimBody, oldClaim) => { const lp = path.join(LOCK_DIR, name); const raw = deadPid() + "-" + name; fs.writeFileSync(lp, raw); const b = claimBase(lp, raw); fs.writeFileSync(b, claimBody); if (oldClaim) { const t = pastSec(); fs.utimesSync(b, t, t); } return { lp, raw }; };
    const lv = liveOther(8000);
    try {
      const L = mk("esa-claim-live.lock", lv.pid + "-liveReclaimer", true);
      const rL = MR.reclaimDeadMapLock(L.lp, repo);
      ok(rL.ok === false && rL.why === "reclaim-busy" && fs.readFileSync(L.lp, "utf8") === L.raw, "회수 권리를 살아 있는 회수자가 쥐고 있으면 물러남(본 잠금 그대로)");
    } finally { lv.kill(); }
    const D = mk("esa-claim-dead.lock", deadPid() + "-crashed", false);
    const rD = MR.reclaimDeadMapLock(D.lp, repo);
    ok(rD.ok === true && !fs.existsSync(D.lp) && claimsOf(D.lp).length === 0, "회수 권리를 쥔 채 꺼진 회수자 → 다음 단계 권리로 이어받아 회수 · 사슬 정리");
    const BO = mk("esa-claim-blank-old.lock", "", true);
    const rBO = MR.reclaimDeadMapLock(BO.lp, repo);
    ok(rBO.ok === false && rBO.why === "reclaim-busy" && fs.readFileSync(BO.lp, "utf8") === BO.raw, "★빈 권리 파일은 오래돼도 끝난 것으로 보지 않음(쓰는 도중 멈춘 살아 있는 회수자일 수 있음 — 검증 4판 f-85a1c9d2) · 권리는 이제 내용을 다 쓴 뒤 연결로만 생겨 빈 파일이 새로 생기지 않음");
    const BN = mk("esa-claim-blank-new.lock", "", false);
    const rBN = MR.reclaimDeadMapLock(BN.lp, repo);
    ok(rBN.ok === false && rBN.why === "reclaim-busy" && fs.readFileSync(BN.lp, "utf8") === BN.raw, "빈 채 방금 생긴 회수 권리 파일=물러남(지금 쓰는 중일 수 있음 · 다음 실행에서 다시)");
    ok(MR.reclaimDeadMapLock(BN.lp, repo).why === "reclaim-busy", "(같은 상태로 다시 불러도 같은 판단)");
  }
  // (가-5) 본 잠금이 내용 없이 남은 경우: 오래됨=지도 잠금 잡기가 스스로 회수 · 방금=건드리지 않음
  {
    const repoE = fs.mkdtempSync(path.join(os.tmpdir(), "esa_blank_"));
    const ctxE = MR.ctxFor(repoE);
    fs.writeFileSync(ctxE.LOCKS[0], "");
    const t = pastSec(); fs.utimesSync(ctxE.LOCKS[0], t, t);
    const before = recN();
    const rE = MR.withMapLock(repoE, () => "잡힘");
    ok(rE.ok === false && /lock-timeout/.test(String(rE.error)) && fs.readFileSync(ctxE.LOCKS[0], "utf8") === "" && quarOf(ctxE.LOCKS[0]).length === 0 && recN() === before, "★내용 없는 본 잠금은 오래돼도 회수하지 않음(잡는 도중 멈춘 살아 있는 프로그램일 수 있음 — 검증 4판 f-85a1c9d2 · 종전처럼 기다렸다 물러남)");
    try { fs.unlinkSync(ctxE.LOCKS[0]); } catch { /* 무해 */ }
    // 잠금 잡기는 내용을 다 쓴 임시 파일을 연결해 만든다 — 잠금 경로에 배타 생성 후 쓰기를 쓰지 않으므로 '만들었는데 비어 있는' 순간이 없다
    const lpA = path.join(LOCK_DIR, "esa-atomic.lock");
    const origWF = fs.writeFileSync; let wxOnLock = 0, seen = "";
    fs.writeFileSync = function (p, d, o) { if (String(p) === lpA && o && o.flag === "wx") wxOnLock++; return origWF.apply(this, arguments); };
    let rA2;
    try { rA2 = CL.withFileLockStrict(lpA, () => { seen = fs.readFileSync(lpA, "utf8"); return "잡힘"; }); } finally { fs.writeFileSync = origWF; }
    ok(rA2.ok === true && wxOnLock === 0 && /^\d+-[a-z0-9]+$/.test(seen) && !fs.existsSync(lpA) && !fs.readdirSync(LOCK_DIR).some((f) => f.startsWith("esa-atomic.lock.tmp-")), "★잠금 잡기=내용을 다 쓴 임시 파일 연결(잠금 경로에 배타 생성 없음 · 잡힌 순간부터 토큰이 들어 있음 · 임시 파일 정리) " + JSON.stringify({ ok: rA2.ok, wxOnLock, seen, exists: fs.existsSync(lpA), tmp: fs.readdirSync(LOCK_DIR).filter((f) => f.startsWith("esa-atomic")) }));
    // 잠금 이름은 '내용을 다 쓴 임시 파일 연결'로만 생긴다 — 연결이 실패해도 배타 생성 후 쓰기로 내려가지 않는다(검증 5·6판 f-5ca131a7: 대체 경로·연결 지원 추측이 빈 잠금을 다시 만들었다)
    const lpF = path.join(LOCK_DIR, "esa-linkfail.lock");
    const origLinkF = fs.linkSync, origWF2 = fs.writeFileSync; let wxF = 0, failLeft = 1;
    const countWx = function (p, d, o) { if (String(p) === lpF && o && o.flag === "wx") wxF++; return origWF2.apply(this, arguments); };
    fs.linkSync = function (a, b) { if (String(b) === lpF && failLeft > 0) { failLeft--; const e = new Error("EBUSY 흉내 — 첫 연결만 실패"); e.code = "EBUSY"; throw e; } return origLinkF.apply(this, arguments); };
    fs.writeFileSync = countWx;
    let rLF0;
    try { rLF0 = CL.withFileLockStrict(lpF, () => fs.readFileSync(lpF, "utf8")); } finally { fs.linkSync = origLinkF; fs.writeFileSync = origWF2; }
    ok(rLF0 && rLF0.ok === true && /^\d+-[a-z0-9]+$/.test(String(rLF0.result)) && wxF === 0 && !fs.existsSync(lpF), "★첫 연결이 우연히 실패해도 다음 시도에서 연결로 잡힘(배타 생성 0회 · 잡힌 순간부터 토큰)");
    failLeft = 1e9; wxF = 0;
    fs.linkSync = function (a, b) { if (String(b) === lpF) { const e = new Error("ENOTSUP 흉내 — 계속 실패"); e.code = "ENOTSUP"; throw e; } return origLinkF.apply(this, arguments); };
    fs.writeFileSync = countWx;
    let rLF;
    try { rLF = CL.withFileLockStrict(lpF, () => "잡힘"); } finally { fs.linkSync = origLinkF; fs.writeFileSync = origWF2; }
    ok(rLF && rLF.ok === false && /lock-timeout/.test(String(rLF.error)) && wxF === 0 && !fs.existsSync(lpF) && !fs.readdirSync(LOCK_DIR).some((f) => f.startsWith("esa-linkfail.lock.tmp-")), "★연결이 계속 실패하면 '못 잡음 → 시간 초과'로 알릴 뿐 배타 생성으로 내려가지 않음(빈 잠금 없음 · 임시 파일 정리)");
    const rLF2 = CL.withFileLockStrict(lpF, () => "잡힘");
    ok(rLF2.ok === true && rLF2.result === "잡힘" && !fs.existsSync(lpF), "실패 원인이 사라지면 평소처럼 잡힘(판정을 기억해 굳히지 않음)");
    // 하드 링크가 아예 안 되는 동안(특수 저장소 흉내 — 범위 밖 oos-4) — 잠금 잡기는 시간 초과로 알리고 빈 잠금을 만들지 않음 · 회수는 빈 권리 파일을 만들지 않으려 물러난다
    const NL_DIR = fs.mkdtempSync(path.join(LOCK_DIR, "nolink-"));
    const origLink = fs.linkSync;
    fs.linkSync = function () { const e = new Error("EPERM 흉내 — 하드 링크 불가"); e.code = "EPERM"; throw e; };
    let rNL, rNC;
    const lpN2 = path.join(NL_DIR, "esa-nolink.lock");
    const dN2 = deadPid() + "-deadNL";
    try {
      rNL = CL.withFileLockStrict(path.join(NL_DIR, "esa-nolink-acq.lock"), () => "잡힘");
      fs.writeFileSync(lpN2, dN2);
      rNC = MR.reclaimDeadMapLock(lpN2, repo);
    } finally { fs.linkSync = origLink; }
    ok(rNL && rNL.ok === false && /lock-timeout/.test(String(rNL.error)) && !fs.existsSync(path.join(NL_DIR, "esa-nolink-acq.lock")), "하드 링크가 안 되는 동안 잠금 잡기=시간 초과로 알림(빈 잠금을 만들지 않음 · oos-4 특수 저장소의 한계)");
    ok(rNC && rNC.ok === false && rNC.why === "claim-failed" && fs.readFileSync(lpN2, "utf8") === dN2 && fs.readdirSync(NL_DIR).filter((f) => f.includes(".rc-")).length === 0, "하드 링크가 안 되는 동안 회수하지 않음(빈 권리 파일을 만들지 않음 · 종전처럼 멈춤으로 알림)");
    try { fs.unlinkSync(lpN2); } catch { /* 무해 */ }
    const repoF = fs.mkdtempSync(path.join(os.tmpdir(), "esa_blankf_"));
    const ctxF = MR.ctxFor(repoF);
    fs.writeFileSync(ctxF.LOCKS[0], "");
    const rF = MR.withMapLock(repoF, () => "잡힘");
    ok(rF.ok === false && /lock-timeout/.test(String(rF.error)) && fs.existsSync(ctxF.LOCKS[0]) && quarOf(ctxF.LOCKS[0]).length === 0, "방금 생긴 빈 본 잠금은 건드리지 않음(종전처럼 기다렸다 물러남)");
    try { fs.unlinkSync(ctxF.LOCKS[0]); } catch { /* 무해 */ }
  }
  // (가-7) 옮기기를 못 했을 때(일시적 공유 충돌) — 사슬의 남이 만든 권리 파일은 지우지 않고 자기 권리 하나만 놓는다(검증 3판 blocker f-a2f073bf) · 다음 회수가 이어받아 성공
  {
    const lp = path.join(LOCK_DIR, "esa-movefail.lock");
    const dRaw = deadPid() + "-deadMF";
    fs.writeFileSync(lp, dRaw);
    const base = claimBase(lp, dRaw);
    const wRaw = deadPid() + "-crashedW";
    fs.writeFileSync(base, wRaw);
    const lvl1 = base + "-" + idOf(base + "|" + wRaw);
    const origRen = fs.renameSync; let failOnce = true;
    fs.renameSync = function (a, b) { if (failOnce && String(a) === lp) { failOnce = false; const e = new Error("EBUSY 흉내"); e.code = "EBUSY"; throw e; } return origRen.apply(this, arguments); };
    let rF;
    try { rF = MR.reclaimDeadMapLock(lp, repo); } finally { fs.renameSync = origRen; }
    ok(rF && rF.ok === false && rF.why === "move-failed" && fs.readFileSync(lp, "utf8") === dRaw, "(전제) 옮기기 실패 — 죽은 잠금은 그대로: " + JSON.stringify(rF));
    ok(fs.existsSync(base) && fs.readFileSync(base, "utf8") === wRaw && !fs.existsSync(lvl1), "★옮기기를 못 하면 사슬의 남이 만든 권리 파일(앞 단계)은 그대로 두고 자기 권리 파일 하나만 놓음");
    const rOK = MR.reclaimDeadMapLock(lp, repo);
    ok(rOK.ok === true && !!rOK.to && !fs.existsSync(lp) && claimsOf(lp).length === 0, "다음 회수가 같은 단계 권리를 다시 만들어 회수 · 죽은 잠금이 사라진 뒤 사슬 정리: " + JSON.stringify(rOK));
  }
  // (가-8) 회수 도중 꺼진 회수자가 여러 번 쌓여도(죽은 권리 10단계) 깊이 상한 없이 이어받아 회수 · 단계 이름은 고정 길이(검증 3판 blocker f-d67f308a)
  {
    const lp = path.join(LOCK_DIR, "esa-deep.lock");
    const dRaw = deadPid() + "-deadDeep";
    fs.writeFileSync(lp, dRaw);
    const base = claimBase(lp, dRaw);
    let cp = base;
    const names = [];
    for (let k = 0; k < 10; k++) { const raw = deadPid() + "-crashed" + k; fs.writeFileSync(cp, raw); names.push(cp); cp = base + "-" + idOf(cp + "|" + raw); }
    ok(names.every((n) => path.basename(n).length <= path.basename(base).length + 17), "(전제) 죽은 권리 10단계 · 단계 이름 길이 고정(앞 단계 이름+17자 이내)");
    const rDeep = MR.reclaimDeadMapLock(lp, repo);
    ok(rDeep.ok === true && !!rDeep.to && !fs.existsSync(lp) && claimsOf(lp).length === 0, "★죽은 권리가 10단계 쌓여도 영구히 막히지 않고 이어받아 회수 · 사슬 정리: " + JSON.stringify(rDeep));
    const repoD = fs.mkdtempSync(path.join(os.tmpdir(), "esa_deep_"));
    const ctxD = MR.ctxFor(repoD);
    const dRaw2 = deadPid() + "-deadDeep2";
    fs.writeFileSync(ctxD.LOCKS[0], dRaw2);
    const base2 = claimBase(ctxD.LOCKS[0], dRaw2);
    let cp2 = base2;
    for (let k = 0; k < 8; k++) { const raw = deadPid() + "-c" + k; fs.writeFileSync(cp2, raw); cp2 = base2 + "-" + idOf(cp2 + "|" + raw); }
    const rWL = MR.withMapLock(repoD, () => "잡힘");
    ok(rWL.ok === true && rWL.result === "잡힘" && claimsOf(ctxD.LOCKS[0]).length === 0, "실제 지도 잠금 잡기도 죽은 권리 8단계 뒤에서 콜백 실행: " + JSON.stringify(rWL));
    // 종전 걷는 단계 상한(4096)을 넘는 4200단계 — 한 번의 호출이 끝까지 걸어 회수(검증 4판 f-1f1fdb14) · 십여 초 걸려 되돌림 점검의 빠른 모드(ESA_FAST)에서만 건너뜀
    if (!process.env.ESA_FAST) {
    const lpX = path.join(LOCK_DIR, "esa-veryDeep.lock");
    const dX = deadPid(), dRawX = dX + "-deadX";
    fs.writeFileSync(lpX, dRawX);
    const baseX = claimBase(lpX, dRawX);
    let cpX = baseX;
    const dc = deadPid();
    for (let k = 0; k < 4200; k++) { const raw = dc + "-cx" + k; fs.writeFileSync(cpX, raw); cpX = baseX + "-" + idOf(cpX + "|" + raw); }
    const t0 = Date.now();
    const rX = MR.reclaimDeadMapLock(lpX, repo);
    ok(rX.ok === true && !!rX.to && !fs.existsSync(lpX) && claimsOf(lpX).length === 0, "★죽은 권리 4200단계(종전 상한 4096 초과)도 한 번의 호출로 끝까지 걸어 회수 · 사슬 정리(" + (Date.now() - t0) + "ms): " + JSON.stringify(rX));
    }
  }
  // (가-9) 자동 보강 멈춤 기록 잠금을 쥔 프로그램이 끝나 있어도 같은 회수로 풀고 알림이 진행됨(정보 기록에 그 잠금 이름)
  {
    const wsL = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsL_")), rL = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rL_"));
    fs.mkdirSync(path.dirname(ME.stopFileFor(rL, wsL)), { recursive: true });
    fs.writeFileSync(ME.stopFileFor(rL, wsL) + ".lock", deadPid() + "-deadStopLock");
    const before = recN();
    ME.notifyEnrichParked(wsL, "map-lock", rL);
    ok(evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rL)).length === 1 && !!ME.readEnrichStop(rL, wsL) && ME.readEnrichStop(rL, wsL).issued === true && recN() === before + 1 && /자동 보강 멈춤 기록 잠금/.test(evs("map-lock-reclaimed").slice(-1)[0].detailKo) && !fs.existsSync(ME.stopFileFor(rL, wsL) + ".lock"), "★멈춤 기록 잠금이 끝난 프로그램 것으로 남아 있어도 스스로 풀고 알림 진행(정보 기록에 잠금 이름)");
  }
  // (가-6) 되돌릴 때 덮지 않음: 옮긴 사이 다른 프로그램(C)이 새로 잡았으면 C 의 잠금을 덮지 않는다
  {
    const lp5 = path.join(LOCK_DIR, "esa-noclobber.lock");
    fs.writeFileSync(lp5, deadPid() + "-dead5");
    const origRen = fs.renameSync; let first5 = true;
    fs.renameSync = function (a, b) { const out = origRen.apply(this, arguments); if (first5 && String(a) === lp5 && String(b).includes(".quarantined.")) { first5 = false; fs.writeFileSync(b, "424243-liveB"); fs.writeFileSync(lp5, "424244-liveC"); } return out; };
    let r5;
    try { r5 = MR.reclaimDeadMapLock(lp5, repo); } finally { fs.renameSync = origRen; }
    ok(r5 && r5.ok === false && r5.why === "restore-blocked" && fs.readFileSync(lp5, "utf8") === "424244-liveC" && !!r5.to && fs.readFileSync(r5.to, "utf8") === "424243-liveB", "★되돌릴 때 그새 생긴 다른 잠금을 덮지 않음(옮긴 파일은 보고 재료로 남김): " + JSON.stringify(r5));
    try { fs.unlinkSync(lp5); } catch { /* 무해 */ }
  }

  // (나-1) 같은 작업 폴더 이름표 · 다른 저장소 — 서로의 경보를 갈아끼우거나 닫지 않는다(검증 1판 blocker f-83cb2d17 · ab-1)
  const openK = (r) => (CL.readIntegrityEvents() || []).filter((e) => e && !e.ack && e.kind === "enrich-parked" && e.repoKey === ME.repoKeyFor(r));
  const openKL = (r, w) => openK(r).filter((e) => CL.normWs(e.workspace) === CL.normWs(w));
  const ws5 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_ws5_"));
  const rA = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rA_")), rB = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rB_"));
  ME.notifyEnrichParked(ws5, "map-lock", rB);
  ME.notifyEnrichParked(ws5, "map-lock", rA);
  ok(openK(rA).length === 1 && openK(rB).length === 1, "같은 작업 폴더 이름표라도 저장소마다 경보 1건씩(서로 갈아끼우지 않음)");
  ME.notifyEnrichParked(ws5, "queue-damaged", rA);
  ok(openK(rA).length === 1 && openK(rB).length === 1 && openK(rA)[0].detailKo.includes("queue-damaged"), "A 의 사유가 바뀌어 갈아끼워도 B 경보는 그대로");
  ok(ME.settleEnrichStop(rA, { ws: ws5 }, { outcome: "noop", reason: "already-enriched" }, { st: "absent" }) === true && openK(rA).length === 0 && openK(rB).length === 1 && !!ME.readEnrichStop(rB, ws5), "★A 가 할 일 없이 끝나 닫아도 B 의 경보·멈춤 상태는 그대로");
  ME.notifyEnrichParked(ws5, "map-lock", rB);
  ok(openK(rB).length === 1 && evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rB)).length === 1, "B 가 다시 알려도 중복 없이 1건(같은 사건)");
  CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: ws5, kind: "enrich-parked", severity: "warning", detailKo: "지도 자동 보강이 멈췄습니다(사유: map-lock)", detail: "x" });
  ME.settleEnrichStop(rA, { ws: ws5 }, { outcome: "noop", reason: "already-enriched" }, { st: "absent" });
  ok(!(CL.readIntegrityEvents() || []).some((e) => e && !e.ack && e.kind === "enrich-parked" && !e.repoKey && CL.normWs(e.workspace) === CL.normWs(ws5)) && openK(rB).length === 1, "저장소 표식 없는 옛 경보(설치 전 것)는 종전처럼 작업 폴더 기준으로 닫히고, 표식 있는 B 경보는 남음");
  // (나-2) 같은 저장소 · 다른 작업 폴더 두 곳 — 한쪽의 정상 종료가 다른 쪽의 시작 단계 멈춤을 지우지 않는다(검증 2판 f-ffc869db)
  const r9 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_r9_"));
  const w9a = fs.mkdtempSync(path.join(os.tmpdir(), "esa_w9a_")), w9b = fs.mkdtempSync(path.join(os.tmpdir(), "esa_w9b_"));
  ME.notifyEnrichParked(w9a, "map-lock", r9);
  ME.notifyEnrichParked(w9b, "map-lock", r9);
  ok(openKL(r9, w9a).length === 1 && openKL(r9, w9b).length === 1 && !!ME.readEnrichStop(r9, w9a) && !!ME.readEnrichStop(r9, w9b), "같은 저장소라도 작업 폴더마다 멈춤 기록·경보가 따로");
  ME.settleEnrichStop(r9, { ws: w9a }, { outcome: "noop", reason: "already-enriched" }, { st: "absent" });
  ok(openKL(r9, w9a).length === 0 && ME.readEnrichStop(r9, w9a) === null && openKL(r9, w9b).length === 1 && !!ME.readEnrichStop(r9, w9b), "★한 작업 폴더의 정상 종료는 자기 것만 닫음(다른 작업 폴더의 경보·멈춤 상태 그대로)");
  // (나-3) 멈춤 기록을 못 쓰면 경보도 미룬다(기록·경보·카드가 같은 말 · 다음 알림이 다시 판단) — 같은 이름표의 다른 저장소 경보도 그대로(검증 2판 f-ffc869db · 6판 f-37d4a6c8 · 실제 쓰기 실패 흉내)
  const wF = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wF_"));
  const rFa = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rFa_")), rFb = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rFb_"));
  ME.notifyEnrichParked(wF, "map-lock", rFb);
  const origAW = CL.atomicWrite;
  CL.atomicWrite = function (f) { if (/[\\/]stop-[^\\/]*\.json$/.test(String(f))) return false; return origAW.apply(this, arguments); };
  try {
    ME.notifyEnrichParked(wF, "queue-damaged", rFa);
    ME.notifyEnrichParked(wF, "queue-damaged", rFa);
    ok(ME.readEnrichStop(rFa, wF) === null && openKL(rFa, wF).length === 0 && openKL(rFb, wF).length === 1, "★멈춤 기록을 못 쓰는 동안 A 는 경보도 미룸(잠금 밖 대체 발행 없음) · 같은 이름표의 B 경보는 그대로");
  } finally { CL.atomicWrite = origAW; }
  ME.notifyEnrichParked(wF, "queue-damaged", rFa);
  ok(!!ME.readEnrichStop(rFa, wF) && openKL(rFa, wF).length === 1 && openKL(rFa, wF)[0].stopId === ME.readEnrichStop(rFa, wF).sid, "쓰기가 풀린 뒤 다음 알림=기록·경보가 같은 사건으로 함께 생김");
  ME.notifyEnrichParked(wF, "map-lock", rFb);
  ok(openKL(rFb, wF).length === 1 && evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rFb)).length === 1, "B 가 다시 알려도 경보는 그대로 1건(사라지지도 겹치지도 않음)");

  // (나-4) 경보를 쓰기 전에 꺼져도 다음 호출이 띄운다(검증 1판 blocker f-25de740a)
  const ws6 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_ws6_")), r6 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_r6_"));
  const all6 = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(r6));
  const origOnce = CL.appendIntegrityEventOnce;
  CL.appendIntegrityEventOnce = () => { throw new Error("경보 쓰기 직전 꺼짐 흉내"); };
  try { ME.notifyEnrichParked(ws6, "map-lock", r6); } finally { CL.appendIntegrityEventOnce = origOnce; }
  ok(!!ME.readEnrichStop(r6, ws6) && ME.readEnrichStop(r6, ws6).reason === "map-lock" && ME.readEnrichStop(r6, ws6).issued === false && all6().length === 0, "(전제) 멈춤 기록만 남고('띄움' 표시 없음) 경보는 못 씀");
  ME.notifyEnrichParked(ws6, "map-lock", r6);
  ok(all6().length === 1 && openK(r6).length === 1 && ME.readEnrichStop(r6, ws6).issued === true, "★다음 호출이 같은 사건 번호로 경보를 띄우고 '띄움'을 적음(종전 구현은 영영 안 띄움)");
  ME.notifyEnrichParked(ws6, "map-lock", r6);
  ok(all6().length === 1, "이미 띄운 사건은 다시 안 냄");
  // 경보는 썼는데 '띄움' 표시를 쓰기 전에 꺼진 경우 — 열쇠로 이미 띄움을 확인하고 표시만 채움(중복 없음)
  const ws6b = fs.mkdtempSync(path.join(os.tmpdir(), "esa_ws6b_")), r6b = fs.mkdtempSync(path.join(os.tmpdir(), "esa_r6b_"));
  const origAW2 = CL.atomicWrite; let blockIssued = true;
  CL.atomicWrite = function (f, data) { if (blockIssued && /[\\/]stop-[^\\/]*\.json$/.test(String(f)) && /"issued":true/.test(String(data))) return false; return origAW2.apply(this, arguments); };
  try { ME.notifyEnrichParked(ws6b, "map-lock", r6b); } finally { CL.atomicWrite = origAW2; blockIssued = false; }
  ok(openK(r6b).length === 1 && ME.readEnrichStop(r6b, ws6b).issued === false, "(전제) 경보는 떴지만 '띄움' 표시는 못 씀");
  ME.notifyEnrichParked(ws6b, "map-lock", r6b);
  ok(evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(r6b)).length === 1 && ME.readEnrichStop(r6b, ws6b).issued === true, "다음 호출은 열쇠로 '이미 띄움'을 확인하고 표시만 채움(경보 중복 없음)");
  // 새 프로그램으로 확인(검증 1판과 같은 방식) — 경보 쓰기 직전에 프로그램이 실제로 꺼짐
  const ws7 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_ws7_")), r7 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_r7_"));
  const code7 = "const CL=require(" + JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js")) + ");const ME=require(" + JSON.stringify(path.join(ROOT, "bridge", "map-enrich.js")) + ");CL.appendIntegrityEventOnce=function(){process.exit(7)};ME.notifyEnrichParked(" + JSON.stringify(ws7) + ",\"map-lock\"," + JSON.stringify(r7) + ");process.exit(0);";
  let c7 = null;
  try { c7 = cp.spawnSync(process.execPath, ["-e", code7], { env: { ...process.env }, windowsHide: true, encoding: "utf8" }); } catch { c7 = null; }
  if (c7 && c7.status === 7) {
    const all7 = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(r7));
    ok(!!ME.readEnrichStop(r7, ws7) && all7().length === 0, "(새 프로그램) 경보 쓰기 직전에 꺼짐 — 멈춤 기록만 남음");
    ME.notifyEnrichParked(ws7, "map-lock", r7);
    ok(all7().length === 1, "★다시 켠 뒤(다른 프로그램) 같은 통지가 경보를 띄움");
  } else console.log("  (자식 프로그램 실행 불가 환경 — 위의 같은 프로세스 흉내로 확인함)");
  // (나-5) 확인(ack)한 경보가 장부 50건 상한으로 밀려나도 · 띄운 열쇠가 300개 상한으로 밀려나도 같은 사건 동안은 다시 안 뜸(검증 2판 f-c36b902e)
  CL.ackIntegrityEvents(openK(r6).map((e) => e.id));
  for (let i = 0; i < 55; i++) CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: "d:/esa-filler", kind: "esa-filler", severity: "info", detail: "f" + i });
  ok(all6().length === 0, "(전제) 경보 장부 50건 상한으로 확인한 경보가 밀려남");
  ME.notifyEnrichParked(ws6, "map-lock", r6);
  ok(all6().length === 0, "★확인한 경보가 장부에서 밀려나도 같은 사건 동안은 다시 안 뜸");
  for (let i = 0; i < 305; i++) CL.appendIntegrityEventOnce({ ts: new Date(Date.now() + i).toISOString(), workspace: "d:/esa-filler2", kind: "esa-filler2", severity: "info", detail: "g" + i }, "esa-filler2:" + i);
  const onceKeys = () => Object.keys(JSON.parse(fs.readFileSync(path.join(process.env.CODEX_BRIDGE_HOME, "integrity-once.json"), "utf8")));
  ok(onceKeys().length > 300 && onceKeys().some((k) => k.includes(ME.repoKeyFor(r6))) && all6().length === 0, "(전제) 다른 열쇠 305개(경보 305건 동반)가 쌓여도 이 사건의 열쇠는 300개 상한에서 빠져 남음 · 경보는 장부에서 밀려남");
  ME.notifyEnrichParked(ws6, "map-lock", r6);
  ok(all6().length === 0 && openK(r6).length === 0, "★다른 열쇠가 상한을 넘게 쌓여도 같은 사건 동안은 다시 안 뜸(띄움 여부=멈춤 기록 · 이 사건 열쇠는 상한에서 빠짐)");

  // (나-6) 멈춤 기록 전이가 한 줄로 선다 — 알림이 경보를 쓰는 사이 끼어든 다른 알림·꺼짐 정리는 잠금에 막혀 넘기고, 끝난 뒤 기록과 경보가 같은 사건을 가리킨다(검증 3판 blocker f-5e74b812)
  {
    const wsX = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsX_")), rX = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rX_"));
    const openX = () => openKL(rX, wsX);
    const consistent = () => { const st = ME.readEnrichStop(rX, wsX), o = openX(); return !!st && o.length === 1 && o[0].stopId === st.sid && String(o[0].detailKo).includes("(사유: " + st.reason + ")"); };
    const origOnce2 = CL.appendIntegrityEventOnce; let fired = false;
    CL.appendIntegrityEventOnce = function () { const r = origOnce2.apply(this, arguments); if (!fired) { fired = true; ME.notifyEnrichParked(wsX, "map-lock", rX); } return r; }; // 검증 3판 순서: A 가 경보를 쓴 직후 B 의 새 사건
    try { ME.notifyEnrichParked(wsX, "queue-damaged", rX); } finally { CL.appendIntegrityEventOnce = origOnce2; }
    ok(fired && consistent() && ME.readEnrichStop(rX, wsX).reason === "queue-damaged" && ME.readEnrichStop(rX, wsX).issued === true, "★A 가 경보를 쓰는 사이 끼어든 B 의 새 사건 알림은 잠금에 막혀 넘김 — 기록·경보 모두 A 사건(늦은 표시가 남의 사건을 덮지 않음)");
    ME.notifyEnrichParked(wsX, "map-lock", rX);
    ok(consistent() && ME.readEnrichStop(rX, wsX).reason === "map-lock", "B 의 다음 알림은 새 사건으로 기록·경보가 함께 바뀜");
    let fired2 = false;
    CL.appendIntegrityEventOnce = function () { const r = origOnce2.apply(this, arguments); if (!fired2) { fired2 = true; ME.settleEnrichStopOff(rX, wsX, { st: "absent" }); } return r; }; // 검증 3판 순서: 경보를 쓴 직후 꺼짐 정리
    try { ME.notifyEnrichParked(wsX, "queue-damaged", rX); } finally { CL.appendIntegrityEventOnce = origOnce2; }
    ok(fired2 && consistent() && ME.readEnrichStop(rX, wsX).reason === "queue-damaged", "알림 도중 끼어든 꺼짐 정리도 잠금에 막혀 넘김 — 알림이 끝난 상태가 그대로 일관");
    const keysX = () => { try { return Object.keys(JSON.parse(fs.readFileSync(path.join(process.env.CODEX_BRIDGE_HOME, "integrity-once.json"), "utf8"))).filter((k) => k.includes(ME.repoKeyFor(rX))).length; } catch { return 0; } };
    ok(keysX() === 1, "사건이 여러 번 바뀌어도 이 (저장소 × 작업 폴더)의 띄운 열쇠는 지금 사건 1개만 남음(지난 사건 열쇠 정리)");
    ok(ME.settleEnrichStopOff(rX, wsX, { st: "absent" }) === true && openX().length === 0 && ME.readEnrichStop(rX, wsX) === null && keysX() === 0, "그 뒤 꺼짐 정리=기록·경보·열쇠 함께 닫힘(해소된 멈춤이 되살아나지 않음)");
    ME.notifyEnrichParked(wsX, "queue-damaged", rX);
    ok(consistent(), "닫힌 뒤의 멈춤은 새 사건으로 다시 기록·경보");
  }
  // (나-8) 멈춤 기록을 지우지 못하면(쓰기 실패) 경보·열쇠도 그대로 — 기록·경보가 같은 말을 하고 다음 정리가 다시 시도(검증 4판 f-9c4b2e71)
  {
    const wsQ = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsQ_")), rQ = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rQ_"));
    ME.notifyEnrichParked(wsQ, "map-lock", rQ);
    const openQ = () => openKL(rQ, wsQ);
    const origAWq = CL.atomicWrite;
    CL.atomicWrite = function (f, data) { if (/[\\/]stop-[^\\/]*\.json$/.test(String(f)) && /"reason":""/.test(String(data))) return false; return origAWq.apply(this, arguments); };
    let rQ1;
    try { rQ1 = ME.settleEnrichStop(rQ, { ws: wsQ }, { outcome: "noop", reason: "already-enriched" }, { st: "absent" }); } finally { CL.atomicWrite = origAWq; }
    ok(rQ1 === false && openQ().length === 1 && !!ME.readEnrichStop(rQ, wsQ) && ME.readEnrichStop(rQ, wsQ).issued === true, "★기록을 못 지우면 경보도 닫지 않음(기록=멈춤·띄움 · 경보=열림 — 같은 말)");
    ME.notifyEnrichParked(wsQ, "map-lock", rQ);
    ok(openQ().length === 1, "그 사이 같은 사건 알림=조용하지만 경보는 열린 채(누락 없음)");
    ok(ME.settleEnrichStop(rQ, { ws: wsQ }, { outcome: "noop", reason: "already-enriched" }, { st: "absent" }) === true && openQ().length === 0 && ME.readEnrichStop(rQ, wsQ) === null, "다음 정리에서 기록·경보 함께 닫힘");
  }
  // (나-10) 멈춤 기록을 읽지 못하면(읽기가 잠시 막힘) 정리하지 않음 — '못 읽음'을 '없음'으로 보지 않는다(검증 5판 f-e0cceb4f)
  {
    const wsR = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsR_")), rR = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rR_"));
    ME.notifyEnrichParked(wsR, "map-lock", rR);
    const fR = ME.stopFileFor(rR, wsR), openR2 = () => openKL(rR, wsR);
    const busyRead = (fn) => { const o = fs.readFileSync; fs.readFileSync = function (p) { if (String(p) === fR) { const e = new Error("EBUSY 흉내 — 읽기 막힘"); e.code = "EBUSY"; throw e; } return o.apply(this, arguments); }; try { return fn(); } finally { fs.readFileSync = o; } };
    const rR1 = busyRead(() => ME.settleEnrichStopOff(rR, wsR, { st: "absent" }));
    ok(rR1 === false && openR2().length === 1 && !!ME.readEnrichStop(rR, wsR) && ME.readEnrichStop(rR, wsR).issued === true, "★기록을 못 읽는 동안의 정리=아무것도 닫지 않음(기록·경보 그대로)");
    ok(ME.settleEnrichStopOff(rR, wsR, { st: "absent" }) === true && openR2().length === 0 && ME.readEnrichStop(rR, wsR) === null, "읽기가 풀린 뒤 정리=기록·경보 함께 닫힘");
    ME.notifyEnrichParked(wsR, "map-lock", rR);
    CL.ackIntegrityEvents(openR2().map((e) => e.id));
    const before = evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rR)).length;
    const stBefore = fs.readFileSync(fR, "utf8");
    busyRead(() => ME.notifyEnrichParked(wsR, "map-lock", rR));
    ok(fs.readFileSync(fR, "utf8") === stBefore && evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rR)).length === before, "★기록을 못 읽는 동안의 알림=기록도 경보도 바꾸지 않고 미룸(잠금 밖 대체 발행 없음 — 검증 6판 f-37d4a6c8)");
    ME.notifyEnrichParked(wsR, "map-lock", rR);
    ok(evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rR)).length === before && openR2().length === 0, "읽기가 풀린 뒤의 같은 사건 알림=이미 띄우고 확인된 사건이라 조용");
  }
  // (나-11) 손상된 기록(형식이 아님)=잠금 안에서 옆으로 옮겨 보존하고 '없음'으로 이어감
  {
    const wsD = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsD_")), rD = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rD_"));
    ME.notifyEnrichParked(wsD, "map-lock", rD);
    const fD = ME.stopFileFor(rD, wsD);
    fs.writeFileSync(fD, "{깨진 기록");
    ok(ME.readEnrichStopEx(rD, wsD).st === "damaged", "(전제) 손상 기록");
    ME.settleEnrichStopOff(rD, wsD, { st: "absent" });
    ok(fs.readdirSync(path.dirname(fD)).some((f) => f.startsWith(path.basename(fD) + ".broken-")) && openKL(rD, wsD).length === 0 && ME.readEnrichStopEx(rD, wsD).st === "absent", "★손상 기록은 지우지 않고 옆으로 옮긴 뒤 정리(경보 닫힘)");
    ME.notifyEnrichParked(wsD, "map-lock", rD);
    ok(!!ME.readEnrichStop(rD, wsD) && openKL(rD, wsD).length === 1, "그 뒤 멈춤=새 사건으로 기록·경보");
    // 형식이 틀린 기록(사유가 숫자 등) — '정리됨'으로 보지 않고 손상으로 보존(검증 6판 f-8c924b71)
    const wsD2 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsD2_")), rD2 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rD2_"));
    const fD2 = ME.stopFileFor(rD2, wsD2);
    fs.mkdirSync(path.dirname(fD2), { recursive: true });
    const bad = JSON.stringify({ schema: "enrich-stop-v2", reason: 17, sid: "old-incident", issued: true });
    fs.writeFileSync(fD2, bad);
    ok(ME.readEnrichStopEx(rD2, wsD2).st === "damaged", "★사유가 문자열이 아닌 기록=손상(정리된 기록 아님)");
    for (const odd of [{ schema: "enrich-stop-v2", reason: "map-lock" }, { schema: "enrich-stop-v2", reason: "map-lock", sid: "s", mark: "m", issued: "yes" }, { schema: "enrich-stop-v2", reason: null }, []]) {
      fs.writeFileSync(fD2, JSON.stringify(odd));
      ok(ME.readEnrichStopEx(rD2, wsD2).st === "damaged", "필수 칸이 빠지거나 형식이 틀린 기록도 손상: " + JSON.stringify(odd));
    }
    fs.writeFileSync(fD2, JSON.stringify({ schema: "enrich-stop-v2", reason: "", clearedAt: "x" }));
    ok(ME.readEnrichStopEx(rD2, wsD2).st === "absent", "정리할 때 쓰는 모양(사유가 정확히 빈 문자열)만 '정리됨'");
    fs.writeFileSync(fD2, bad);
    ME.notifyEnrichParked(wsD2, "map-lock", rD2);
    const kept = fs.readdirSync(path.dirname(fD2)).filter((f) => f.startsWith(path.basename(fD2) + ".broken-"));
    ok(kept.length === 1 && fs.readFileSync(path.join(path.dirname(fD2), kept[0]), "utf8") === bad && !!ME.readEnrichStop(rD2, wsD2) && ME.readEnrichStop(rD2, wsD2).sid !== "old-incident", "형식이 틀린 기록은 원문 그대로 옆으로 옮겨 보존한 뒤 새 사건 기록");
  }
  // (나-12) 보류를 저장한 직후 첫 경보가 미뤄져도(멈춤 기록 잠금을 다른 프로그램이 쥠 · 기록 쓰기 실패) 이후 실행의 보류 반환 지점에서 띄운다 — 담당 재호출 없이(검증 7판 f-71d6a902)
  {
    const READY7 = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
    const mkRepo = (tag) => { const w = fs.mkdtempSync(path.join(os.tmpdir(), "esa_" + tag + "_")); fs.mkdirSync(path.join(w, "src"), { recursive: true }); fs.writeFileSync(path.join(w, "src", "a.js"), "// a\n"); fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true }); fs.writeFileSync(CL.contractFileFor(w, "ko"), JSON.stringify({ scoutMode: "on" })); MB.grantConsent(w, "test"); MR.initTopologyForBootstrap(w); MB.ensureQueue(w, PM); ME.grantEnrichConsent(w, { ws: w, slot: "ko", selfAuto: false, paidMode: "precision" }); return w; };
    const scenario = (tag, blockFirstNotify) => {
      const w = mkRepo(tag);
      let calls = 0;
      const dead = () => { calls++; return { ok: false, detail: "spawn 실패" }; }; // 호출 단계 실패 — 자동 재시도 대상이 아니라 이후 실행은 보류 반환으로 끝난다
      const run = () => ME.runEnrich(w, { ws: w, slot: "ko", mode: "precision", readiness: READY7, adapters: { precision: dead }, providerView: () => ({ state: "transient" }), trigger: "test" }); // 담당이 아직 거절 중(받을 수 있으면 한 번 다시 여는 것은 p8-enrich-run ⑤)
      const openW = () => openKL(w, w);
      const r1 = blockFirstNotify(w, run);
      ok(r1 && r1.outcome === "parked" && openW().length === 0 && ME.readEnrichStop(w, w, "job") === null && calls === 1, "(전제 " + tag + ") 보류 저장 직후 첫 경보가 미뤄짐: " + JSON.stringify(r1));
      const r2 = run();
      const st2 = ME.readEnrichStop(w, w, "job");
      ok(r2.outcome === "noop" && r2.reason === "parked" && openW().length === 1 && !!st2 && st2.issued === true && st2.scope === "job" && calls === 1, "★(" + tag + ") 다음 실행이 보류 반환 지점에서 그 경보를 띄움 — 기록·경보 같은 사건 · 담당 재호출 없음: " + JSON.stringify(r2));
      CL.ackIntegrityEvents(openW().map((e) => e.id));
      run(); run();
      ok(openW().length === 0 && evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(w)).length === 1 && calls === 1, "(" + tag + ") 확인한 뒤 이어지는 실행=조용(같은 보류 상태 — 다시 안 뜸)");
    };
    scenario("heldLock", (w, run) => { // 다른 프로그램이 멈춤 기록 잠금을 쥔 동안(정상 경합 — 파일 오류 주입 없음)
      const lk = ME.stopFileFor(w, w) + ".lock";
      fs.mkdirSync(path.dirname(lk), { recursive: true });
      const holder = liveOther(20000);
      fs.writeFileSync(lk, holder.pid + "-holdStop");
      try { return run(); } finally { holder.kill(); try { fs.unlinkSync(lk); } catch { /* 무해 */ } }
    });
    scenario("writeFail", (w, run) => { // 멈춤 기록 쓰기 한때 실패
      const o = CL.atomicWrite;
      CL.atomicWrite = function (f) { if (/[\\/]stop-[^\\/]*\.json$/.test(String(f))) return false; return o.apply(this, arguments); };
      try { return run(); } finally { CL.atomicWrite = o; }
    });
    // 같은 보류 상태면 사유 표기가 달라도 같은 사건(보류 저장값 'adapter-missing:<담당>'과 알림 사유 'adapter-missing'처럼 다른 경로) — 확인한 경보가 다시 뜨지 않음
    const wsE = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsE_")), rE = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rE_"));
    ME.notifyEnrichParked(wsE, "adapter-missing", rE, "job");
    CL.ackIntegrityEvents(openKL(rE, wsE).map((e) => e.id));
    ME.notifyEnrichParked(wsE, "adapter-missing:precision", rE, "job", { ensureJob: true });
    ok(evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rE)).length === 1 && openKL(rE, wsE).length === 0, "★보류 반환 지점의 확인은 '같은 보류 상태의 작업 단계 사건'이면 사유 표기가 달라도 조용");
    ME.notifyEnrichParked(wsE, "map-lock", rE, "start");
    ME.notifyEnrichParked(wsE, "adapter-missing:precision", rE, "job", { ensureJob: true });
    const jobEvE = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rE) && e.stopScope === "job");
    ok(jobEvE().length === 1 && jobEvE().every((e) => e.ack) && !!ME.readEnrichStop(rE, wsE, "job") && ME.readEnrichStop(rE, wsE, "job").issued === true && !!ME.readEnrichStop(rE, wsE) && ME.readEnrichStop(rE, wsE).reason === "map-lock" && openKL(rE, wsE).length === 1, "★그사이 시작 단계 멈춤(다른 칸)이 생겨도 보류의 '띄움' 기억은 그대로 — 확인한 보류 경보가 다시 뜨지 않음(시작 단계 경보는 따로 1건)");
    ME.settleEnrichStop(rE, { ws: wsE }, { outcome: "noop", reason: "parked" }, { st: "ok", job: { phase: "parked" } });
    ME.notifyEnrichParked(wsE, "adapter-missing:precision", rE, "job", { ensureJob: true });
    ok(openKL(rE, wsE).length === 0 && jobEvE().length === 1 && ME.readEnrichStop(rE, wsE) === null, "시작 단계 멈춤이 풀린 다음 실행(작업은 여전히 보류)=시작 단계 경보만 닫히고 보류 경보는 다시 안 뜸");
    const src7 = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
    ok((src7.match(/notifyEnrichParked\(String\(j\.configWs \|\| o\.ws \|\| repo\), [^\n]*, repo, "job", \{ ensureJob: true \}\)/g) || []).length === 5, "보류 반환 다섯 곳(문서만 바뀜 보류 2 · 준비 안 됨 · 소스 변경 · 일반 보류)이 모두 확인 호출(8판 f-86ad3d1a)");
    // 처음 작업 실패로 보류 저장 → 경보는 작업 단계 칸 · 확인 뒤 이어지는 실행 조용(검증 8판 f-4b62d908 재현 순서 — 오류·경합 주입 없음)
    {
      const w = mkRepo("firstslot");
      let calls = 0;
      const dead = () => { calls++; return { ok: false, detail: "spawn 실패" }; };
      const run = () => ME.runEnrich(w, { ws: w, slot: "ko", mode: "precision", readiness: READY7, adapters: { precision: dead }, providerView: () => ({ state: "transient" }), trigger: "test" }); // 담당이 아직 거절 중(받을 수 있으면 한 번 다시 여는 것은 p8-enrich-run ⑤)
      const r1 = run();
      const evW = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(w));
      ok(r1.outcome === "parked" && evW().length === 1 && evW()[0].stopScope === "job" && !!ME.readEnrichStop(w, w, "job") && ME.readEnrichStop(w, w) === null, "★처음 작업 실패로 보류를 저장한 경보는 작업 단계 칸(시작 단계 칸 아님)");
      CL.ackIntegrityEvents(evW().map((e) => e.id));
      run(); run();
      ok(evW().length === 1 && evW().every((e) => e.ack) && calls === 1, "★확인한 뒤 이어지는 실행(보류 반환의 확인)=새 경보 없음");
    }
    // 준비가 안 된 보류 — 첫 경보가 미뤄져도 준비 안 된 채 이어지는 실행이 띄움(8판 f-86ad3d1a · 실제 별도 프로그램이 기록 잠금을 쥔 경우와 같은 모양)
    {
      const w = mkRepo("notready");
      const NR = { selfReady: true, economyReady: true, precisionReady: false, autoReady: true };
      const run = () => ME.runEnrich(w, { ws: w, slot: "ko", mode: "precision", readiness: NR, adapters: { precision: () => ({ ok: false }) }, trigger: "test" });
      const lk = ME.stopFileFor(w, w) + ".lock";
      fs.mkdirSync(path.dirname(lk), { recursive: true });
      const holder = liveOther(20000);
      fs.writeFileSync(lk, holder.pid + "-holdStop");
      let r1;
      try { r1 = run(); } finally { holder.kill(); try { fs.unlinkSync(lk); } catch { /* 무해 */ } }
      const evW = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(w));
      const j1 = ME.readEnrichJob(w);
      ok(r1.outcome === "parked" && j1.st === "ok" && j1.job.phase === "parked" && /not-ready/.test(String(j1.job.parkedReason)) && evW().length === 0, "(전제) 준비 안 됨으로 보류 저장 · 첫 경보는 기록 잠금 보유로 미뤄짐: " + JSON.stringify(r1));
      const r2 = run();
      ok(r2.outcome === "noop" && r2.reason === "parked" && evW().length === 1 && evW()[0].stopScope === "job" && ME.readEnrichStop(w, w, "job").issued === true, "★준비가 안 된 채 이어지는 실행(준비 안 됨 조기 반환)이 미뤄진 경보를 띄움: " + JSON.stringify(r2));
      CL.ackIntegrityEvents(evW().map((e) => e.id));
      run();
      ok(evW().length === 1 && evW().every((e) => e.ack), "확인 뒤 이어지는 실행=조용");
    }
    // 보류 사유가 실제로 바뀌는 재진단(정밀 실패 → 문서만 바뀜) 도중 새 경보가 미뤄져도 다음 실행이 새 사유로 띄움(확인 검증 1판 f-72c8e5a1 재현 순서 —
    // 작업 사유 저장 직후~새 멈춤 기록 전 한 번 꺼진 것과 같은 상태를 별도 프로그램의 기록 잠금 보유로 만듦 · 진행 표식은 그대로)
    {
      const w = mkRepo("rediag");
      let calls = 0;
      const badAns = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: "nope", payload: {}, evidence: [{ file: "README.md", quote: "x" }] }] } }; }; // 답이 와서 거부됨(형식은 맞고 근거 불일치)
      const run = () => ME.runEnrich(w, { ws: w, slot: "ko", mode: "precision", readiness: READY7, adapters: { precision: badAns }, trigger: "test" });
      const evW = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(w));
      const r1 = run();
      ok(r1.outcome === "parked" && r1.reason === "precision-failed" && evW().length === 1 && calls === 1, "(전제) 답 거부로 정밀 실패 보류 · 경보 1건: " + JSON.stringify(r1));
      CL.ackIntegrityEvents(evW().map((e) => e.id));
      fs.rmSync(path.join(w, "src", "a.js"), { force: true }); // 바뀐 코드가 사라지고 산출물만 남음(예: 커밋 뒤 배포 파일만 남은 상태)
      ok(MB.ensureQueue(w, PM) === true, "(전제) 큐 다시 작성");
      fs.writeFileSync(path.join(w, "SHA256SUMS.txt"), "sums\n");
      const markBefore = ME.readEnrichStop(w, w, "job").mark;
      const lk = ME.stopFileFor(w, w) + ".lock";
      const holder = liveOther(20000);
      fs.writeFileSync(lk, holder.pid + "-holdStop");
      let r2;
      try { r2 = run(); } finally { holder.kill(); try { fs.unlinkSync(lk); } catch { /* 무해 */ } }
      const st2 = ME.readEnrichStop(w, w, "job");
      ok(r2.outcome === "noop" && ME.readEnrichJob(w).job.parkedReason === "input-doc-only" && st2.reason === "precision-failed" && st2.issued === true && st2.mark === markBefore && evW().filter((e) => !e.ack).length === 0 && calls === 1,
        "(전제) 재진단이 작업 사유만 '문서만 바뀜'으로 바꾸고 새 경보는 미뤄짐 — 멈춤 기록은 옛 사유·띄움 · 진행 표식 그대로: " + JSON.stringify(r2));
      const r3 = run();
      const st3 = ME.readEnrichStop(w, w, "job");
      ok(r3.outcome === "noop" && evW().filter((e) => !e.ack).length === 1 && /input-doc-only/.test(evW().filter((e) => !e.ack)[0].detailKo || "") && st3.reason === "input-doc-only" && st3.issued === true && calls === 1,
        "★사유가 실제로 바뀐 보류는 진행 표식이 같아도 새 사건 — 다음 실행(보류 반환의 확인)이 새 사유 경보를 띄움 · 담당 재호출 없음: " + JSON.stringify(r3));
      run(); run();
      ok(evW().filter((e) => !e.ack).length === 1 && calls === 1, "새 사유 경보는 이어지는 실행에서 늘지 않음");
      CL.ackIntegrityEvents(evW().filter((e) => !e.ack).map((e) => e.id));
      run();
      ok(evW().filter((e) => !e.ack).length === 0 && calls === 1, "확인한 뒤 이어지는 실행=조용");
    }
    // 같은 진행 표식에서 사유 앞부분이 다른 확인=새 사건 · 꼬리 표기만 다른 확인=같은 사건(직접 호출)
    {
      const wsF = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsF_")), rF = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rF_"));
      ME.notifyEnrichParked(wsF, "precision-failed", rF, "job");
      CL.ackIntegrityEvents(openKL(rF, wsF).map((e) => e.id));
      ME.notifyEnrichParked(wsF, "precision-failed:detail", rF, "job", { ensureJob: true });
      ok(openKL(rF, wsF).length === 0, "꼬리 표기만 다른 확인=같은 사건(조용)");
      ME.notifyEnrichParked(wsF, "input-doc-only", rF, "job", { ensureJob: true });
      ok(openKL(rF, wsF).length === 1 && ME.readEnrichStop(rF, wsF, "job").reason === "input-doc-only", "★사유 앞부분이 다른 확인=새 사건(경보 1건 · 기록도 새 사유)");
    }
  }
  // (나-9) 다른 작업 폴더의 '작업 단계' 판단은 멈춤 기록 잠금 안에서 — 잠금을 잡기 직전 끼어든 그 작업 폴더의 새 시작 단계 사건은 건드리지 않음(검증 4판 f-ffc869db 재현 순서)
  {
    const rP = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rP_"));
    const wsPA = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsPA_")), wsPB = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsPB_"));
    ME.notifyEnrichParked(wsPB, "precision-failed", rP, "job");
    ok(!!ME.readEnrichStop(rP, wsPB, "job"), "(전제) B 작업 폴더에 작업 단계 멈춤");
    const lockB = ME.stopFileFor(rP, wsPB) + ".lock";
    const origLinkP = fs.linkSync; let armed = true;
    fs.linkSync = function (a, b) { if (armed && String(b) === lockB) { armed = false; ME.notifyEnrichParked(wsPB, "queue-damaged", rP, "start"); } return origLinkP.apply(this, arguments); };
    try { ME.settleEnrichStop(rP, { ws: wsPA }, { outcome: "noop", reason: "already-enriched" }, { st: "ok", job: { phase: "done", configWs: wsPB } }); } finally { fs.linkSync = origLinkP; }
    const stB = ME.readEnrichStop(rP, wsPB), oB = openKL(rP, wsPB);
    ok(!armed && !!stB && stB.reason === "queue-damaged" && stB.scope === "start" && oB.length === 1 && oB[0].stopId === stB.sid, "★A 의 정상 종료가 잠금을 잡기 직전 B 의 새 시작 단계 사건이 생기면 — 잠금 안 재판단으로 건드리지 않음(기록·경보 남음)");
  }
  // (나-7) 경보를 쓴 직후 '띄움' 표시 전에 꺼진 경우 — 경보 번호(장부)나 열쇠 중 하나만 남아 있어도 다시 내지 않음(검증 3판 f-c36b902e)
  {
    const crashAfterAlert = (w, r) => { const o = CL.appendIntegrityEventOnce; CL.appendIntegrityEventOnce = function () { o.apply(this, arguments); throw new Error("경보 쓴 직후 꺼짐 흉내"); }; try { ME.notifyEnrichParked(w, "map-lock", r); } finally { CL.appendIntegrityEventOnce = o; } };
    const wsY = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsY_")), rY = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rY_"));
    crashAfterAlert(wsY, rY);
    const allY = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rY));
    ok(allY().length === 1 && ME.readEnrichStop(rY, wsY).issued === false && allY()[0].id === ME.readEnrichStop(rY, wsY).alertId, "(전제) 경보는 미리 정한 번호로 떴고 '띄움' 표시는 못 씀");
    CL.ackIntegrityEvents(allY().map((e) => e.id));
    for (let i = 0; i < 305; i++) CL.appendIntegrityEventOnce({ ts: new Date(Date.now() + i).toISOString(), workspace: "d:/esa-filler3", kind: "esa-filler3", severity: "info", detail: "h" + i }, "esa-filler3:" + i);
    ok(Object.keys(JSON.parse(fs.readFileSync(path.join(process.env.CODEX_BRIDGE_HOME, "integrity-once.json"), "utf8"))).some((k) => k.includes(ME.repoKeyFor(rY))) && allY().length === 0, "(전제) 확인 뒤 다른 열쇠 305개(경보 305건 동반)로 이 사건 경보는 장부에서 밀려났지만 이 사건 열쇠는 상한에서 빠져 남음(검증 3판 재현 순서)");
    ME.notifyEnrichParked(wsY, "map-lock", rY);
    ok(allY().length === 0 && ME.readEnrichStop(rY, wsY).issued === true, "★경보 쓴 직후 꺼짐 + 다른 열쇠 305개 — 이 사건 열쇠로 '이미 띄움'을 확인하고 표시만 채움(다시 안 뜸)");
    const wsZ = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsZ_")), rZ = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rZ_"));
    crashAfterAlert(wsZ, rZ);
    const allZ = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rZ));
    CL.ackIntegrityEvents(allZ().map((e) => e.id));
    for (let i = 0; i < 55; i++) CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: "d:/esa-filler4", kind: "esa-filler4", severity: "info", detail: "z" + i });
    ok(allZ().length === 0, "(전제) 다른 경보 55건으로 이 사건의 경보가 장부에서 밀려남(열쇠는 남음)");
    ME.notifyEnrichParked(wsZ, "map-lock", rZ);
    ok(allZ().length === 0 && ME.readEnrichStop(rZ, wsZ).issued === true, "★경보가 장부에서 밀려나도 열쇠로 '이미 띄움'을 확인하고 표시만 채움(다시 안 뜸)");
    // 새 프로그램으로 실제 종료(경보 쓴 직후 프로그램 끝남) — 다시 켠 뒤 다른 열쇠 305개가 쌓여도 다시 안 뜸
    const wsV = fs.mkdtempSync(path.join(os.tmpdir(), "esa_wsV_")), rV = fs.mkdtempSync(path.join(os.tmpdir(), "esa_rV_"));
    const codeV = "const CL=require(" + JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js")) + ");const ME=require(" + JSON.stringify(path.join(ROOT, "bridge", "map-enrich.js")) + ");const o=CL.appendIntegrityEventOnce;CL.appendIntegrityEventOnce=function(){o.apply(this,arguments);process.exit(9)};ME.notifyEnrichParked(" + JSON.stringify(wsV) + ",\"map-lock\"," + JSON.stringify(rV) + ");process.exit(0);";
    let cV = null;
    try { cV = cp.spawnSync(process.execPath, ["-e", codeV], { env: { ...process.env }, windowsHide: true, encoding: "utf8" }); } catch { cV = null; }
    if (cV && cV.status === 9) {
      const allV = () => evs("enrich-parked").filter((e) => e.repoKey === ME.repoKeyFor(rV));
      ok(allV().length === 1 && ME.readEnrichStop(rV, wsV).issued === false && fs.existsSync(ME.stopFileFor(rV, wsV) + ".lock"), "(새 프로그램) 경보 쓴 직후 꺼짐 — 경보 1건 · '띄움' 표시 없음 · 그 프로그램이 쥔 기록 잠금이 남음");
      CL.ackIntegrityEvents(allV().map((e) => e.id));
      for (let i = 0; i < 305; i++) CL.appendIntegrityEventOnce({ ts: new Date(Date.now() + i).toISOString(), workspace: "d:/esa-filler5", kind: "esa-filler5", severity: "info", detail: "v" + i }, "esa-filler5:" + i);
      ME.notifyEnrichParked(wsV, "map-lock", rV);
      ok(allV().filter((e) => !e.ack).length === 0 && ME.readEnrichStop(rV, wsV).issued === true && !fs.existsSync(ME.stopFileFor(rV, wsV) + ".lock"), "★다시 켠 뒤 열쇠 305개가 쌓여도 같은 사건이 다시 뜨지 않음(꺼진 프로그램이 남긴 기록 잠금도 스스로 풂)");
    } else console.log("  (자식 프로그램 실행 불가 환경 — 위의 같은 프로세스 흉내로 확인함)");
  }

  // (다) 꺼짐·동의 없음으로 실행기를 부르지 않는 동안 — 그 작업 폴더의 남은 멈춤 경보만 닫음(검증 1판 [주의] f-40b1e8c3 · 2판 f-ffc869db · 확장 산출물 실제 실행)
  const outSrc5 = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const pick5 = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
  const fnSrc = pick5(outSrc5, "function settleEnrichStopWhenOff(");
  ok(!!fnSrc, "(전제) 확장 산출물에서 꺼짐 정리 함수 추출");
  const mkOff = (lib) => new Function("bridgeLib", "require", "path", "BRIDGE_DIR", fnSrc + "\nreturn settleEnrichStopWhenOff;")(() => lib, require, path, path.join(ROOT, "bridge"));
  const off = mkOff(CL);
  const ws8 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_ws8_"));
  const open8 = () => (CL.readIntegrityEvents() || []).filter((e) => e && !e.ack && e.kind === "enrich-parked" && e.workspace && CL.normWs(e.workspace) === CL.normWs(ws8));
  ME.notifyEnrichParked(ws8, "map-lock", ws8);
  ok(open8().length === 1 && !!ME.readEnrichStop(ws8, ws8), "(전제) 멈춤 경보 1건 + 멈춤 상태");
  off(ws8, {});
  ok(open8().length === 0 && ME.readEnrichStop(ws8, ws8) === null, "★자동 보강 길 꺼짐·동의 없음으로 실행기를 안 부르는 동안 남은 멈춤 경보·상태를 닫음(카드 '꺼짐'과 같은 말)");
  // 같은 대상 저장소를 쓰는 두 작업 폴더 — 꺼진 쪽(w10a) 정리가 켜진 쪽(w10b)의 경보·멈춤 상태를 지우지 않음
  const r10 = fs.mkdtempSync(path.join(os.tmpdir(), "esa_r10_"));
  const w10a = fs.mkdtempSync(path.join(os.tmpdir(), "esa_w10a_")), w10b = fs.mkdtempSync(path.join(os.tmpdir(), "esa_w10b_"));
  ME.notifyEnrichParked(w10a, "map-lock", r10);
  ME.notifyEnrichParked(w10b, "map-lock", r10);
  const off10 = mkOff({ ...CL, resolveScoutRepo: () => ({ repo: r10, source: "test" }) });
  off10(w10a, {});
  ok(openKL(r10, w10a).length === 0 && ME.readEnrichStop(r10, w10a) === null && openKL(r10, w10b).length === 1 && !!ME.readEnrichStop(r10, w10b), "★꺼진 작업 폴더의 정리는 자기 것만(같은 저장소를 쓰는 켜진 작업 폴더의 경보·멈춤 상태 그대로 — 검증 2판 f-ffc869db)");
  // 작업이 '동의 세대 바뀜' 보류면 그대로(카드가 보류 세 줄로 설명) · 다른 보류는 닫음(카드가 '꺼짐')
  ME.notifyEnrichParked(w10a, "consent-stale", r10, "job");
  ok(ME.settleEnrichStopOff(r10, w10a, { st: "ok", job: { phase: "parked", parkedReason: "consent-stale" } }) === false && openKL(r10, w10a).length === 1 && !!ME.readEnrichStop(r10, w10a, "job"), "동의 세대 바뀜 보류의 경보는 꺼짐 정리에서 남김");
  ok(ME.settleEnrichStopOff(r10, w10a, { st: "ok", job: { phase: "parked", parkedReason: "self-failed" } }) === true && openKL(r10, w10a).length === 0 && openKL(r10, w10b).length === 1, "다른 보류의 경보는 꺼짐 정리에서 닫음(그 작업 폴더 것만)");
  const ext5 = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(/if \(loadContract\(ws, lang\)\.scoutMode !== "on"\) \{ settleEnrichStopWhenOff\(ws, loadContract\(ws, lang\)\); return; \}/.test(ext5) && /if \(!eligible\) \{ settleEnrichStopWhenOff\(ws, loadContract\(ws, lang\)\); return; \}/.test(ext5) && /ME9\.settleEnrichStopOff\(repo9, ws\);/.test(ext5), "자동 보강 길 꺼짐·동의 없음 두 곳이 모두 정리를 부르고(실행기 띄우기가 정한 언어 칸의 계약으로 — PERF §4-5), 정리는 이 작업 폴더 이름표만");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
