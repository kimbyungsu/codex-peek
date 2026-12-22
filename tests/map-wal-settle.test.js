/*
 * 2단계 묶음 4-가-2 ①② 시험 — 쓰다 만 지도 수정(활성 수정 기록)을 자동 실행이 시작할 때 스스로 정리하고 이어 간다:
 *  마저 적용 · 안전한 취소 · 일시 실패=다음에 다시 · 실제 충돌만 멈춤. 부르는 자리는 자동 보강 실행 시작 · 지도 준비 자식의 시작(부모는 그 자식을 띄움).
 * 설계: docs/AUTO-NEED-STATE-2026-11-21.md §5 묶음 4 의 4-가-2.
 */
if (process.argv[2] !== "die") process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "walsettle_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const PM = MR.PM;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");

function mkRepo(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "walsettle_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  return ws;
}
function setScoutOn(ws) { fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true }); fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" })); }
function initTopo(ws) { const r = MR.initTopologyForBootstrap(ws); if (r.st !== "created") throw new Error("init 실패: " + r.st); return MR.readTopoExFor(ws).topo; }
function mkLivePatch(ws, op, fields) {
  const topo = MR.readTopoExFor(ws).topo;
  const idx = MP.decisionIndexFor(ws, topo.mapId);
  const pol = MP.policyStateFor(ws, topo.mapId);
  const { ah } = MP.authorityOf(PM.mapHashOf(topo), idx);
  const base = {
    schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId,
    basis: MP.patchBasisFor(ws, topo), baseMapHash: PM.mapHashOf(topo),
    baseAuthorityHash: ah, baseDecisionContextHash: PM.decisionContextHashOf(ah, pol.pfh),
    baseDirtyFp: "", operation: op, payload: {}, readSet: {}, rationale: "test", evidence: [{ kind: "code", ref: "src/a.js" }],
    ...fields,
  };
  base.readSet = MP.buildReadSetFor(topo, base, { idx, pol, repoRoot: ws, fileHashOf: (ref) => { try { return sha(fs.readFileSync(path.join(ws, ref), "utf8")); } catch { return null; } } });
  return { patch: base, topo };
}
// 근거 파일을 '지금 못 읽게'(그 경로 읽기만 '사용 중' EBUSY 로 실패 — 백신 검사·다른 프로그램이 잡고 있는 경우와 같은 꼴) · 되돌리기
const fsErr = (code, p) => Object.assign(new Error(code + ": test, '" + p + "'"), { code });
const samePath = (a, b) => typeof a === "string" && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const makeUnreadable = (f, code) => { const orig = fs.readFileSync; fs.readFileSync = function (p, ...rest) { if (samePath(p, f)) throw fsErr(code || "EBUSY", p); return orig.call(this, p, ...rest); }; return () => { fs.readFileSync = orig; }; };

// 적용 전 상태의 하다 만 기록(코덱드라이버 11-24 사건과 같은 모양 — 정본 지도를 바꿔 끼우기 전에 끊김)을 만든다:
// 정상 적용 → 완료 기록을 활성 서랍으로 되돌리고 · 결정·표식을 지우고 · 지도와 MAP.md 를 적용 전으로 되돌림
function mkPreApplyWal(ws, tag) {
  const topo0 = MR.readTopoExFor(ws).topo;
  const T0 = fs.readFileSync(path.join(ws, "project-map", "topology.json"), "utf8");
  const M0 = fs.readFileSync(path.join(ws, "project-map", "MAP.md"), "utf8");
  const { patch } = mkLivePatch(ws, "add_condition", { targetId: topo0.nodes[0].id, payload: { condition: "pre-" + tag } });
  MP.proposePatch(ws, patch); MP.classifyPatch(ws, patch.mapId, patch.patchId);
  const ap = MP.applyPatch(ws, patch.mapId, patch.patchId, { preCutover: true });
  if (!ap.ok) throw new Error("(전제) 적용 실패: " + JSON.stringify(ap));
  const d = MP.dirsFor(ws, patch.mapId);
  const did = ap.decisionId;
  fs.renameSync(path.join(d.walComplete, did + ".json"), path.join(d.wal, did + ".json"));
  fs.unlinkSync(path.join(ws, "project-map", "decisions", did + ".json"));
  try { fs.unlinkSync(path.join(d.markers, did + ".json")); } catch { /* 없음 */ }
  fs.writeFileSync(path.join(ws, "project-map", "topology.json"), T0);
  fs.writeFileSync(path.join(ws, "project-map", "MAP.md"), M0);
  return { patch, did, d };
}

// 담당 흉내 — 늘 같은 제안 하나(근거 파일 첫 줄 인용)를 돌려주는 자동 보강 실행 한 번
function runOne(ws) {
  const nid = MR.readTopoExFor(ws).topo.nodes[0].id; let calls = 0;
  const self = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] }] } }; };
  const r = require("../bridge/map-enrich.js").runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: { selfReady: true, economyReady: true, precisionReady: true, autoReady: true }, adapters: { self }, trigger: "test", retryPauseMs: 0 });
  return { outcome: r.outcome, reason: r.reason, calls };
}
if (process.argv[2] === "die") { // 꺼지는 쪽: 수정 기록을 쓴 뒤 정본 지도를 바꿔 끼우기 직전에 끝난다
  const ws = process.argv[3], orig = fs.renameSync;
  fs.renameSync = function (a, b) { if (path.basename(String(b)) === "topology.json" && MP.activePipelineWalFor(ws).st === "active") process.exit(9); return orig.call(this, a, b); };
  runOne(ws); process.exit(0);
}

function main() {
  console.log("[4-가-2 ①] 시작 관문 자가 복구 — 쓰다 만 지도 수정을 스스로 정리(마저 적용 · 취소 · 다음에 다시 · 실제 충돌)");
  const newProj = (tag) => { const ws = mkRepo(tag); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws); return ws; };
  const blocked = (ws) => MR.pipelineBarrier(ws).blocked;
  {
    const ws = newProj("settle");
    const ev = path.join(ws, "src", "a.js"), keep = fs.readFileSync(ev, "utf8");
    const s1 = mkPreApplyWal(ws, "s1");
    // 일시: 근거를 지금 못 읽음 → 아무것도 바꾸지 않고 다음에 다시
    const back = makeUnreadable(ev);
    let r = MP.settleActiveWal(ws);
    back();
    ok(r.st === "transient" && r.code === "read-uncertain" && !r.actions.length && blocked(ws), "근거 지금 못 읽음 → 다음에 다시 · 기록 그대로(" + r.reason + ")");
    // 그대로 → 마저 적용
    r = MP.settleActiveWal(ws);
    ok(r.st === "clear" && r.actions.length === 1 && r.actions[0].did === "recovered" && !blocked(ws) && fs.existsSync(path.join(s1.d.walComplete, s1.did + ".json")), "근거 그대로 → 마저 적용하고 관문이 풀림");
    // 근거 바뀜 → 안전하게 취소(지도는 적용 전 그대로)
    const s2 = mkPreApplyWal(ws, "s2");
    const T2 = fs.readFileSync(path.join(ws, "project-map", "topology.json"), "utf8");
    fs.writeFileSync(ev, keep + "// 바뀜\n");
    r = MP.settleActiveWal(ws);
    ok(r.st === "clear" && r.actions[0].did === "aborted" && !blocked(ws) && fs.existsSync(path.join(s2.d.walAborted, s2.did + ".json")) && fs.readFileSync(path.join(ws, "project-map", "topology.json"), "utf8") === T2, "근거 바뀜 → 취소하고 관문이 풀림 · 지도는 그대로");
    // 판정과 취소 사이에 다른 실행이 먼저 정산 → 취소 실패를 충돌로 남기지 않고 해소
    fs.writeFileSync(ev, keep);
    const s3 = mkPreApplyWal(ws, "s3");
    fs.writeFileSync(ev, keep + "// 또 바뀜\n");
    const lock0 = MR.withMapLock; let calls = 0;
    MR.withMapLock = (repo, fn) => { if (++calls === 2) fs.renameSync(path.join(s3.d.wal, s3.did + ".json"), path.join(s3.d.walAborted, s3.did + ".json")); return lock0(repo, fn); };
    r = MP.settleActiveWal(ws);
    MR.withMapLock = lock0;
    fs.writeFileSync(ev, keep);
    ok(calls === 2 && r.st === "clear" && !r.actions.length, "다른 실행이 먼저 정산 → 해소로 봄(충돌로 고정하지 않음)");
    // 실제 충돌 → 손대지 않고 멈춤
    const s4 = mkPreApplyWal(ws, "s4");
    fs.writeFileSync(path.join(ws, "project-map", "decisions", s4.did + ".json"), "{}");
    r = MP.settleActiveWal(ws);
    ok(r.st === "conflict" && r.code === "pipeline-wal" && blocked(ws) && fs.existsSync(path.join(s4.d.wal, s4.did + ".json")), "변조 → 실제 충돌 · 기록 그대로(" + r.reason + ")");
    fs.unlinkSync(path.join(ws, "project-map", "decisions", s4.did + ".json"));
    // 앞서 있던 결정 파일이 손상 → 되풀이해도 풀리지 않으므로 일시가 아니라 충돌(1회차 검증 지적)
    const old = path.join(ws, "project-map", "decisions", s1.did + ".json"), oldTxt = fs.readFileSync(old, "utf8");
    fs.writeFileSync(old, "{ 깨짐");
    r = MP.settleActiveWal(ws);
    ok(r.st === "conflict" && r.code === "pipeline-wal" && blocked(ws), "앞선 결정 파일 손상 → 실제 충돌(" + r.reason + ")");
    fs.writeFileSync(old, oldTxt);
    // 중단 사이에 사람이 MAP.md 를 고침 → 덮어쓰지 않고 충돌 · 근거까지 바뀌어도 같음
    const md = path.join(ws, "project-map", "MAP.md"), mdTxt = fs.readFileSync(md, "utf8");
    fs.writeFileSync(md, mdTxt + "사람이 적은 줄\n");
    r = MP.settleActiveWal(ws);
    ok(r.st === "conflict" && /t5x/.test(r.reason) && fs.readFileSync(md, "utf8") === mdTxt + "사람이 적은 줄\n" && blocked(ws), "중단 사이 MAP.md 수동 편집 → 덮어쓰지 않고 충돌(" + r.reason + ")");
    // 줄 끝만 바뀐 문서(git 이 다시 쓴 꼴)는 사람이 고친 글이 아님 → 취소도 마저 적용도 됨
    fs.writeFileSync(md, mdTxt.replace(/\n/g, "\r\n"));
    fs.writeFileSync(ev, keep + "// 세 번째\n");
    r = MP.settleActiveWal(ws);
    fs.writeFileSync(ev, keep);
    const s5 = mkPreApplyWal(ws, "s5");
    fs.writeFileSync(md, fs.readFileSync(md, "utf8").replace(/\r?\n/g, "\r\n"));
    const r5 = MP.settleActiveWal(ws);
    ok(r.st === "clear" && r.actions[0].did === "aborted" && r5.st === "clear" && r5.actions[0].did === "recovered" && r5.actions[0].decisionId === s5.did, "줄 끝만 바뀐 MAP.md → 멈추지 않음(취소 · 마저 적용)");
  }

  console.log("[4-가-2 ②] 자동 보강 실행이 시작할 때 — 정리하고 그대로 이어 감");
  {
    const ME2 = require("../bridge/map-enrich.js");
    const ws = newProj("settle-enr");
    const ev = path.join(ws, "src", "a.js"), keep = fs.readFileSync(ev, "utf8");
    if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
    ME2.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
    const adapter = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [] } });
    const run = () => ME2.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: { selfReady: true, economyReady: true, precisionReady: true, autoReady: true }, adapters: { self: adapter }, trigger: "test", retryPauseMs: 0 });
    const s1 = mkPreApplyWal(ws, "e1");
    const back = makeUnreadable(ev);
    let r = run();
    back();
    ok(r.outcome === "parked" && r.reason === "read-uncertain" && ME2.readEnrichJob(ws).st !== "ok" && blocked(ws), "일시 실패 → '다음 실행에서 다시'로 끝남(보류된 작업 없음)");
    r = run();
    ok(!blocked(ws) && fs.existsSync(path.join(s1.d.walComplete, s1.did + ".json")) && r.reason === "queue-stale", "다음 실행 → 마저 적용 · 지도가 바뀌었으니 대기표 갱신을 기다림(" + r.outcome + "/" + r.reason + ")");
    ok(MB.runChild(ws, false) === 0 && run().outcome === "settled", "지도 준비가 대기표를 갱신한 뒤 보강이 이어져 끝까지 감");
    const row = fs.readFileSync(ME2.ROUTE_LOG, "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter((x) => x.route === "wal-settle").map((x) => x.outcome);
    ok(row.join(",") === "retry-later,settled", "무엇을 했는지 실행 기록에 남음(" + row.join(",") + ")");
    const s2 = mkPreApplyWal(ws, "e2");
    fs.writeFileSync(path.join(ws, "project-map", "decisions", s2.did + ".json"), "{}");
    r = run();
    ok(r.outcome === "parked" && r.reason === "pipeline-wal", "실제 충돌 → 종전처럼 멈춤을 알림");
    fs.writeFileSync(ev, keep);
  }

  console.log("[실제 사고 꼴 — 2026-11-24] 자동 보강이 지도를 쓰기 직전에 프로그램이 꺼지고 그 뒤 근거 파일도 바뀜 → 다음 실행이 사람 없이 이어서 반영");
  {
    const ws = newProj("settle-crash");
    if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
    require("../bridge/map-enrich.js").grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
    const d = require("child_process").spawnSync(process.execPath, [__filename, "die", ws], { encoding: "utf8", env: process.env, windowsHide: true });
    ok(d.status === 9 && MP.activePipelineWalFor(ws).st === "active", "(전제) 실행이 지도를 쓰기 직전에 꺼져 쓰다 만 수정이 남음");
    fs.appendFileSync(path.join(ws, "src", "a.js"), "// 바뀜\n");
    const r = runOne(ws);
    ok(r.outcome === "applied" && r.calls === 0 && !blocked(ws), "다음 실행 → 정리하고 같은 작업을 이어 반영(담당을 다시 부르지 않음 · " + r.outcome + "/" + (r.reason || "") + "/" + r.calls + ")");
  }

  console.log("[4-가-2 ②] 지도 준비 — 자동 보강이 꺼져 있고 대기표가 신선해도 스스로 정리할 자식을 띄움");
  {
    const ws = newProj("settle-boot");
    const ev = path.join(ws, "src", "a.js");
    const s1 = mkPreApplyWal(ws, "b1");
    if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
    const back = makeUnreadable(ev);
    const c1 = MB.runChild(ws, false);
    back();
    ok(c1 === 3 && !fs.existsSync(MB.rsFileFor(ws)) && MB.maybeSpawnBootstrap(ws).reason === "pipeline-recovery-wait" && MB.hookTick(ws) === null, "일시 실패 → 상태 되돌리고 물러남 · 부모는 잠시 기다림 · 사용자에게 시킬 말 없음");
    const rf = MB.recoverFileFor(ws), rec = JSON.parse(fs.readFileSync(rf, "utf8"));
    fs.writeFileSync(rf, JSON.stringify({ ...rec, at: new Date(Date.now() - 2 * MB.LOCK_BUSY_RETRY_MS).toISOString() }));
    const sp = MB.maybeSpawnBootstrap(ws);
    const until = Date.now() + 30000;
    const rsNow = () => { try { return JSON.parse(fs.readFileSync(MB.rsFileFor(ws), "utf8")); } catch { return null; } };
    while (Date.now() < until && !(rsNow() && rsNow().phase !== "running")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    const rs = rsNow();
    ok(sp.spawned === true && sp.mode === "recover" && rs && rs.phase === "done" && rs.walSettled && rs.walSettled[0].decisionId === s1.did && rs.walSettled[0].did === "recovered" && !blocked(ws) && !fs.existsSync(rf), "시간이 되면 실제 자식이 떠서 마저 적용하고 준비까지 끝냄");
    ok(MB.maybeSpawnBootstrap(ws).reason === "ready", "그 뒤 판정은 준비 끝");
  }

  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  if (fail) process.exit(1);
}
main();
