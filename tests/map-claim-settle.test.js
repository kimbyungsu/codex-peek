/*
 * 2단계 묶음 4-가-2 의 나머지(② 실행 도중 갈래 · ③ 남은 선점 거두기 · ④ 만료 미저장 · ⑤ 실패 사유 · ⑥ 시작 단계 안내) 시험.
 * 적용하다 끊긴 제안은 '선점됨'으로 남는다 — 주인이 끝났으면 하네스가 선점만 풀고(만료 아님), 적용이 끝나 있었으면 종결만 채우고, 모르면 다음에 다시 본다.
 * 설계: docs/AUTO-NEED-STATE-2026-11-21.md §5 묶음 4 의 4-가-2.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "claimsettle_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const PM = MR.PM;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
const DEAD = 999999, READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
const J = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const topoRaw = (ws) => fs.readFileSync(path.join(ws, "project-map", "topology.json"), "utf8");

function mkProj(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "claimsettle_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  if (MR.initTopologyForBootstrap(ws).st !== "created") throw new Error("(전제) 지도");
  if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  const topo = MR.readTopoExFor(ws).topo;
  return { ws, nid: topo.nodes[0].id, label: topo.nodes[0].label, mapId: topo.mapId, d: MP.dirsFor(ws, topo.mapId) };
}
// 명령줄로 낸 것과 같은 제안 하나를 분류까지(어떤 보강 작업도 가리키지 않음)
function mkClassified(m, tag) {
  const topo = MR.readTopoExFor(m.ws).topo, idx = MP.decisionIndexFor(m.ws, topo.mapId), pol = MP.policyStateFor(m.ws, topo.mapId), { ah } = MP.authorityOf(PM.mapHashOf(topo), idx);
  const p = { schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId, basis: MP.patchBasisFor(m.ws, topo), baseMapHash: PM.mapHashOf(topo), baseAuthorityHash: ah, baseDecisionContextHash: PM.decisionContextHashOf(ah, pol.pfh), baseDirtyFp: "",
    operation: "add_condition", targetId: m.nid, payload: { condition: "c-" + tag }, readSet: {}, rationale: "test", evidence: [{ kind: "code", ref: "src/a.js" }] };
  p.readSet = MP.buildReadSetFor(topo, p, { idx, pol, repoRoot: m.ws, fileHashOf: (ref) => { try { return sha(fs.readFileSync(path.join(m.ws, ref), "utf8")); } catch { return null; } } });
  MP.proposePatch(m.ws, p); MP.classifyPatch(m.ws, p.mapId, p.patchId);
  return { patch: p, file: path.join(m.d.pending, p.patchId + ".json") };
}
// 끊긴 적용이 남긴 꼴 — 선점만 쓰고 끝남
const claim = (file, pid, decisionId) => { const r = J(file); const c = { pid, token: "tok-" + crypto.randomUUID().slice(0, 8), claimedAt: new Date().toISOString(), decisionId: decisionId || crypto.randomUUID() }; fs.writeFileSync(file, JSON.stringify({ ...r, lifecycle: "claimed", claim: c }, null, 1)); return c.decisionId; };
// 실제로 적용하되 마지막 '제안 종결' 쓰기만 실패(그 직전에 끊긴 것과 같음) → 지도 · 완료 영수증은 있고 제안은 선점됨(주인=끝난 프로그램)
function applyButCut(m, c) {
  const orig = CL.atomicWrite;
  CL.atomicWrite = function (f, body) { if (path.resolve(String(f)) === path.resolve(c.file) && /"lifecycle":\s*"resolved"/.test(String(body))) return false; return orig.apply(this, arguments); };
  try { MP.applyPatch(m.ws, m.mapId, c.patch.patchId, { preCutover: true }); } finally { CL.atomicWrite = orig; }
  const r = J(c.file); fs.writeFileSync(c.file, JSON.stringify({ ...r, claim: { ...r.claim, pid: DEAD } }, null, 1));
  return path.join(m.d.walComplete, r.claim.decisionId + ".json");
}
// 그 경로만 '사용 중'으로 지금 못 읽게
const holdRead = (f) => { const orig = fs.readFileSync; fs.readFileSync = function (p) { if (String(p) === f) throw Object.assign(new Error("EBUSY: 시험"), { code: "EBUSY" }); return orig.apply(this, arguments); }; return () => { fs.readFileSync = orig; }; };
const item = (m, op) => ({ op, targetId: m.nid, evidence: [{ file: "src/a.js", quote: "// a" }], ...(op === "rewrite_label" ? { payload: { to: { label: m.label + "-x" }, expect: { label: m.label } }, claims: [{ file: "src/a.js", quote: "// a", stance: "support" }] } : { payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } } }) });
const run = (m, over) => ME.runEnrich(m.ws, { ws: m.ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: () => ({ ok: true, result: { schema: "enrich-result-v1", items: [item(m, "add_evidence")] } }) }, trigger: "test", retryPauseMs: 0, ...(over || {}) });
const job = (m) => ME.readEnrichJob(m.ws).job;
const logRows = (route) => fs.readFileSync(ME.ROUTE_LOG, "utf8").trim().split("\n").map((x) => JSON.parse(x)).filter((x) => x.route === route);

function main() {
  console.log("[③] 남은 선점 거두기 — 판정과 쓰기를 한 번에");
  {
    const m = mkProj("unit");
    const a = mkClassified(m, "a"), before = J(a.file);
    claim(a.file, DEAD);
    let r = MP.settleClaim(m.ws, m.mapId, a.patch.patchId);
    ok(r.st === "released" && JSON.stringify(J(a.file)) === JSON.stringify(before), "주인이 끝난 선점 → 선점 전 '분류됨' 그대로(만료 아님 · 다른 칸 그대로)");
    claim(a.file, process.ppid);
    const held = fs.readFileSync(a.file, "utf8");
    r = MP.settleClaim(m.ws, m.mapId, a.patch.patchId);
    ok(r.st === "busy" && fs.readFileSync(a.file, "utf8") === held, "주인이 살아 있음 → 손대지 않음");
    const did = J(a.file).claim.decisionId;
    fs.mkdirSync(m.d.walAborted, { recursive: true }); fs.writeFileSync(path.join(m.d.walAborted, did + ".json"), "{}");
    ok(MP.settleClaim(m.ws, m.mapId, a.patch.patchId).st === "released", "그 적용이 이미 취소됨 → 번호를 다른 프로그램이 다시 쓰고 있어도 풀림");
    const did2 = claim(a.file, DEAD);
    fs.mkdirSync(path.join(m.ws, "project-map", "decisions"), { recursive: true });
    const df = path.join(m.ws, "project-map", "decisions", did2 + ".json"); fs.writeFileSync(df, "{}");
    r = MP.settleClaim(m.ws, m.mapId, a.patch.patchId);
    ok(r.st === "conflict" && r.code === "claim-conflict" && J(a.file).lifecycle === "claimed", "완료 영수증 없이 결정 파일만 남음 → 충돌(풀지 않음)");
    fs.unlinkSync(df);
  }
  {
    const m = mkProj("receipt");
    const b = mkClassified(m, "b"), receipt = applyButCut(m, b), T = topoRaw(m.ws);
    const back = holdRead(receipt);
    let r; try { r = MP.settleClaim(m.ws, m.mapId, b.patch.patchId); } finally { back(); }
    ok(r.st === "transient" && r.code === "read-uncertain" && J(b.file).lifecycle === "claimed", "완료 영수증을 지금 못 읽음 → 다음에 다시(풀지 않음)");
    // 원래 적용이 판정 도중에 완료 영수증을 쓰고 끝남: 영수증이 '없음'으로 읽힌 직후 영수증이 생기고 주인이 끝난 순서
    const away = receipt + ".away"; fs.renameSync(receipt, away);
    let ended = false; const kill0 = process.kill, read0 = fs.readFileSync;
    process.kill = function (pid, sig) { if (pid === DEAD && sig === 0) { if (ended) throw Object.assign(new Error("ESRCH"), { code: "ESRCH" }); return true; } return kill0.apply(this, arguments); };
    fs.readFileSync = function (p) { if (String(p) === receipt && !ended) { ended = true; fs.renameSync(away, receipt); throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); } return read0.apply(this, arguments); };
    let r2, r3; try { r2 = MP.settleClaim(m.ws, m.mapId, b.patch.patchId); fs.renameSync(receipt, away); ended = false; r3 = MP.applyPatch(m.ws, m.mapId, b.patch.patchId, { preCutover: true }); } finally { process.kill = kill0; fs.readFileSync = read0; }
    ok(ended && r2.st === "busy" && !r3.ok && r3.reasonCode === "claim-busy" && J(b.file).lifecycle === "claimed", "판정 도중에 원래 적용이 끝남 → 거두기도 적용 함수도 그 선점을 풀거나 다시 적용하지 않음(" + r2.st + " · " + r3.reasonCode + ")");
    r = MP.settleClaim(m.ws, m.mapId, b.patch.patchId);
    ok(r.st === "applied" && J(b.file).lifecycle === "resolved" && topoRaw(m.ws) === T, "완료 영수증 있음 → 다시 적용하지 않고 종결만 채움(지도 그대로)");
  }

  console.log("[③] 실제 자동 보강 실행이 거둠");
  {
    const m = mkProj("run");
    const c = mkClassified(m, "orphan"); claim(c.file, DEAD);
    const r = run(m);
    ok(r.outcome === "applied" && J(c.file).lifecycle === "classified" && logRows("claim-settle").some((x) => x.reason === "start" && x.outcome === "released"), "어떤 작업도 가리키지 않는 선점 → 실행 시작에서 '분류됨'으로 · 기록에 남음");
    // 받아 둔 판정 답이 있는데 적용하다 끊겨 선점됨 → 다음 실행이 묻지 않고 이어서 적용
    const w = mkProj("answered");
    const lbl = { adapters: { self: () => ({ ok: true, result: { schema: "enrich-result-v1", items: [item(w, "rewrite_label")] } }) } };
    run(w, lbl);
    const askV = () => ({ verdict: "support", claims: [{ file: "src/a.js", contentHash: sha("// a\n"), locator: "L1", stance: "support" }] });
    const ap0 = MP.applyPatch; let pid = null;
    MP.applyPatch = (repo, mapId, patchId) => { pid = patchId; claim(path.join(w.d.pending, patchId + ".json"), DEAD); return { ok: false, reasonCode: "lock", error: "시험: 여기서 끊김" }; };
    try { run(w, { trigger: "retry", askVerifier: askV }); } finally { MP.applyPatch = ap0; }
    const mid = J(path.join(w.d.pending, pid + ".json")).lifecycle;
    const r2 = run(w), row = ME.readDeferred(w.ws).data.records.find((x) => x.patchId === pid);
    ok(mid === "claimed" && r2.outcome === "applied" && row.terminalOutcome === "applied" && MR.readTopoExFor(w.ws).topo.nodes[0].label === w.label + "-x", "받아 둔 답 + 선점됨 → 거둔 뒤 그 답으로 적용(" + r2.outcome + "/" + r2.reason + ")");
  }

  console.log("[② · ④ · ⑤] 적용 도중의 일시 실패 — 정리하고 이어 감 · 저장 안 된 만료로 다시 만들지 않음 · 마지막 실패 문구");
  {
    // 담당이 답하는 사이 쓰다 만 지도 수정이 생김 → 그 자리에서 정리하고 끝까지
    const m = mkProj("midwal");
    const cutWal = () => { const T = topoRaw(m.ws), M = fs.readFileSync(path.join(m.ws, "project-map", "MAP.md"), "utf8"), c = mkClassified(m, "mid"), ap = MP.applyPatch(m.ws, m.mapId, c.patch.patchId, { preCutover: true });
      fs.renameSync(path.join(m.d.walComplete, ap.decisionId + ".json"), path.join(m.d.wal, ap.decisionId + ".json")); fs.unlinkSync(path.join(m.ws, "project-map", "decisions", ap.decisionId + ".json")); fs.unlinkSync(path.join(m.d.markers, ap.decisionId + ".json"));
      fs.writeFileSync(path.join(m.ws, "project-map", "topology.json"), T); fs.writeFileSync(path.join(m.ws, "project-map", "MAP.md"), M); return ap.decisionId; };
    const r = run(m, { adapters: { self: () => { cutWal(); return { ok: true, result: { schema: "enrich-result-v1", items: [item(m, "add_evidence")] } }; } } });
    ok(r.outcome === "applied" && !MR.pipelineBarrier(m.ws).blocked && job(m).phase === "done", "실행 도중 생긴 쓰다 만 수정 → 정리하고 같은 실행이 끝까지(" + r.outcome + "/" + (r.reason || "") + ")");
    // 그 사이 지도가 달라져 정리하지 못하는 실제 충돌 → 작업은 열린 채 · 멈춤 기록이 남고 '확인함'을 눌러도 그대로(카드가 까닭을 계속 보일 재료)
    const q = mkProj("clash");
    const r4 = run(q, { adapters: { self: () => { const T = topoRaw(q.ws), c = mkClassified(q, "clash"), ap = MP.applyPatch(q.ws, q.mapId, c.patch.patchId, { preCutover: true });
      fs.renameSync(path.join(q.d.walComplete, ap.decisionId + ".json"), path.join(q.d.wal, ap.decisionId + ".json"));
      const t9 = JSON.parse(T); t9.nodes[0].label += "-other"; fs.writeFileSync(path.join(q.ws, "project-map", "topology.json"), JSON.stringify(t9, null, 2));
      return { ok: true, result: { schema: "enrich-result-v1", items: [item(q, "add_evidence")] } }; } } });
    CL.ackIntegrityEvents("all");
    const st4 = ME.readEnrichStop(q.ws, q.ws), src9 = fs.readFileSync(path.join(__dirname, "..", "out", "extension.js"), "utf8"), k0 = src9.indexOf("function enrichRunIdle(");
    const idle = new Function(src9.slice(k0, src9.indexOf("}", k0) + 1) + "\nreturn enrichRunIdle;")(), lockNow = () => require("../bridge/enrich-stall.js").runLockState(q.ws);
    ok(r4.reason === "pipeline-wal" && job(q).phase === "open" && st4 && st4.reason === "pipeline-wal" && idle(lockNow()) && !idle({ held: true, alive: true }), "실행 도중 실제 충돌 → 작업은 열린 채 · 멈춤 기록 남음 · 도는 실행 없음(" + r4.outcome + "/" + r4.reason + ")");
    // 만료로 끝났는데 그 기록을 못 씀 → 다시 만들지 않고 이번 실행만 멈춤 → 다음 실행이 같은 제안으로 이어 감
    const n = mkProj("unsaved"), ap0 = MP.applyPatch; let hits = 0;
    MP.applyPatch = () => { hits++; return { ok: false, reasonCode: "cas-stale", error: "시험: 만료 기록을 못 씀", terminalPersisted: false }; };
    let r1; try { r1 = run(n); } finally { MP.applyPatch = ap0; }
    const cur = job(n).attempts[0].cursor;
    ok(r1.outcome === "parked" && r1.reason === "job-write" && hits === 6 && job(n).phase === "open" && cur.rev === 0 && !cur.super, "만료 미저장 → 다시 만들기로 나아가지 않음 · 작업은 열린 채");
    ok(run(n).outcome === "applied" && job(n).attempts[0].cursor.appliedPatchIds[0] === cur.currentPatch.patchId, "다음 실행 → 같은 제안을 적용");
    // 재시도를 다 씀 → 마지막 실패 문구를 작업 기록과 실행 기록에(비밀값 꼴은 가림)
    const x = mkProj("why");
    MP.applyPatch = () => ({ ok: false, reasonCode: "lock", error: "정본 잠금 실패: sk-abcdefghijklmnop" });
    let r3; try { r3 = run(x); } finally { MP.applyPatch = ap0; }
    const why = String(job(x).parkedReason), lg = logRows("park").filter((y) => y.reason === "retry-exhausted").pop();
    ok(r3.reason === "retry-exhausted" && /^retry-exhausted:apply\(lock\): 정본 잠금 실패/.test(why) && !/sk-abc/.test(why) && lg && why.endsWith(lg.detail), "재시도 소진 → 까닭이 남음(" + why + ")");
  }

  console.log("[⑥] 시작 단계 멈춤 경보 — 다음 실행이 스스로 다시 하는 종류는 1시간까지 안내");
  {
    const src = fs.readFileSync(path.join(__dirname, "..", "out", "extension.js"), "utf8");
    const i = src.indexOf("const ENRICH_START_SELF_RETRY"), j = src.indexOf("\n}", src.indexOf("function gateEnrichStartAlert(")) + 2;
    const gate = new Function("exports", src.slice(i, j) + "\nreturn gateEnrichStartAlert;")({});
    const m = mkProj("alert");
    ME.notifyEnrichParked(m.ws, "map-lock", m.ws, "start");
    const e = CL.readIntegrityEvents().filter((x) => x.kind === "enrich-parked" && x.stopScope === "start").pop(), t0 = Date.parse(e.ts), H = 3600000;
    const soft = gate(e, t0 + H - 1, false);
    ok(e.severity === "warning" && soft.severity === "info" && soft.pending === "scheduled" && /다음 실행에서 스스로 다시/.test(soft.detail) && /try again on its own/.test(soft.detailEn), "1시간 안 → 안내(장부의 경보는 그대로)");
    ok(gate(e, t0 + H, false) === e && ["pipeline-wal", "job-damaged", undefined].every((s) => { const v = { ...e, stopReason: s }; return gate(v, t0 + 1, false) === v; }), "1시간이 지났거나 · 스스로 못 푸는 사유 · 사유를 모르는 옛 경보 → 노란 경고 그대로");
  }

  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  if (fail) process.exit(1);
}
main();
