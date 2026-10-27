/*
 * 자동 보강 묶음 3-나(2026-10-27 · docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §4-6·4-7):
 *  (1) U-3 커밋 기록 없는 프로젝트의 지운 파일 칸 — 하네스 전수 스캔 사실(scan 근거·file-scan 표식)로 내리고 다시 생기면 되살림 · 적용기 재확인
 *  (2) U-4 낡은 칸 — 발췌 순서 맨 앞 무리 + 담당에게 가는 지도 목록에 '상태=낡음' 자료 표시(재전송·대리 확인 없음)
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "esf_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MB = require("../bridge/map-bootstrap.js");
const MP = require("../bridge/map-pipeline.js");
const ME = require("../bridge/map-enrich.js");
const EP = require("../bridge/enrich-providers.js");
const MRot = require("../bridge/map-rotation.js");
const PM = MR.PM;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
const put = (root, rel, body) => { const f = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const topoOf = (ws) => MR.readTopoExFor(ws).topo;
const nodeAt = (ws, rel) => (topoOf(ws).nodes || []).find((n) => n && n.entityType === "file" && n.anchors && n.anchors[0] && n.anchors[0].path === rel);
const decOf = (ws, n) => JSON.parse(fs.readFileSync(path.join(ws, "project-map", "decisions", n.provenance.decisionId + ".json"), "utf8"));

// 커밋 기록 없는(폴더만 있는) 프로젝트의 지도
function setupHistoryless(tag, files, opts) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "esf_" + tag + "_"));
  for (const [rel, body] of Object.entries(files)) put(ws, rel, body);
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on", mapExcerpt: { files: (opts && opts.excerptFiles) || 2, charsPerFile: 500 } }));
  MB.grantConsent(ws, "test");
  if (MR.initTopologyForBootstrap(ws).st !== "created") throw new Error("init");
  for (const rel of (opts && opts.fileNodes) || []) addFileNode(ws, rel); // 지도 생성은 module 칸 하나(앵커 묶음)만 만든다 — file 칸은 정규 패치로(큐 만들기 전 — 지도가 바뀌면 큐가 낡는다)
  if (opts && opts.v2) mkV2Authority(ws);
  if (MB.ensureQueue(ws, PM) !== true) throw new Error("queue");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  return ws;
}
function mkV2Authority(ws) {
  const crypto = require("crypto");
  const topo = topoOf(ws), did = crypto.randomUUID(), ts = new Date().toISOString();
  const ao = { cutover: true, decisionRef: did, mapId: topo.mapId, schema: "map-authority-v1", ts };
  const aoText = JSON.stringify(ao, null, 1);
  const receipt = { authorityFileFp: crypto.createHash("sha1").update(aoText).digest("hex"), authorityMode: { from: "legacy", to: "v2" }, authorityObject: ao, decisionId: did, mapId: topo.mapId, schema: "map-cutover-receipt-v1", ts };
  fs.mkdirSync(path.join(ws, "project-map", "authority-history"), { recursive: true });
  fs.writeFileSync(path.join(ws, "project-map", "authority-history", did + ".json"), JSON.stringify(receipt, null, 1), "utf8");
  fs.writeFileSync(path.join(ws, "project-map", "authority.json"), aoText, "utf8");
}
// 하네스 정규 패치로 file 칸 추가(코드 근거 — 결정 기록·근거 지문이 남는 칸)
function addFileNode(ws, rel) {
  const topo = topoOf(ws);
  const node = { id: ME.detFileNodeId(topo.mapId, rel), label: path.basename(rel), entityType: "file", roles: [], state: { lifecycle: "active", implementation: "runtime", confidence: "candidate" }, anchors: [{ kind: "code", path: rel }] };
  const b = MRot.buildHarnessPatch(ws, topo, { operation: "add_node", payload: { node }, rationale: "test add", detectedBy: "git-name-status", evidence: [{ kind: "code", ref: rel }] });
  if (!b.ok) throw new Error("build " + b.error);
  const r = MRot.applyHarnessPatch(ws, b.patch); if (!r.ok) throw new Error("apply " + r.stage + " " + r.error);
  return node.id;
}

console.log("[1] 정본 규칙 — scan 근거 경로 형식·사실 표식 결속·통로 제한");
{
  for (const r of ["src/a.js", "a.js", "deep/x/y.ts"]) ok(PM.isScanEvidenceRef(r) === true, "정상 상대 경로: " + r);
  for (const r of ["", "/abs/a.js", "../a.js", "src/../a.js", "./a.js", "src//a.js", "src\\a.js", "C:a.js", "a\0b", "project-map/topology.json", "project-map", "x".repeat(1001)]) ok(PM.isScanEvidenceRef(r) === false, "거부 경로: " + JSON.stringify(r.slice(0, 30)));
  ok(PM.EVIDENCE_KINDS.includes("scan") && PM.FACT_DETECTED_BY.includes("file-scan") && PM.FACT_EVIDENCE_KIND["file-scan"] === "scan" && PM.FACT_EVIDENCE_KIND["git-name-status"] === "git", "어휘 추가(scan·file-scan)·표식↔근거 결속 표");
  const ws = setupHistoryless("canon", { "src/a.js": "// a\nexport const A = 1;\n" }, { fileNodes: ["src/a.js"] });
  const n = nodeAt(ws, "src/a.js");
  fs.rmSync(path.join(ws, "src", "a.js"));
  const topo = topoOf(ws);
  const mk = (over) => MRot.buildHarnessPatch(ws, topo, { operation: "set_state", targetId: n.id, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: "active" } }, rationale: "file-gone@scan", detectedBy: "file-scan", provider: MRot.SCAN_PROVIDER, evidence: [{ kind: "scan", ref: "src/a.js", note: "t" }], ...(over || {}) });
  const good = mk();
  ok(good.ok === true && good.patch.provider === "harness-scan" && good.patch.detectedBy === "file-scan", "file-scan 표식+scan 근거+lifecycle 내림 → 통과: " + (good.error || ""));
  const errOf = (over) => { const b = mk(over); return b.ok ? "" : b.error; };
  ok(/code\/test\/config|scan 근거는/.test(errOf({ detectedBy: "git-name-status" })), "scan 근거를 git 표식으로 → 거부(표식↔근거 결속): " + errOf({ detectedBy: "git-name-status" }));
  ok(/code\/test\/config|scan 근거는/.test(errOf({ detectedBy: undefined })), "표식 없이 scan 근거 → 거부(모델 출력 경로 차단)");
  ok(/scan 근거는/.test(errOf({ payload: { to: { lifecycle: "deprecated", confidence: "confirmed" }, expect: { lifecycle: "active", confidence: "candidate" } } })), "lifecycle 밖 필드 동반 → 거부");
  ok(/scan 근거는/.test(errOf({ evidence: [{ kind: "scan", ref: "src/a.js" }, { kind: "code", ref: "src/a.js" }] })), "scan 근거에 다른 근거 섞임 → 거부(근거 전부 scan)");
  ok(/scan evidence ref|evidence 항목 불량/.test(errOf({ evidence: [{ kind: "scan", ref: "../a.js" }] })), "scan ref 형식 위반 → 거부");
  ok(/code\/test\/config/.test(errOf({ detectedBy: "file-scan", evidence: [{ kind: "git", ref: "a".repeat(40) }] })), "file-scan 표식에 git 근거 → 거부(결속)");
  const addScan = MRot.buildHarnessPatch(ws, topo, { operation: "add_evidence", targetId: n.id, payload: { evidence: { kind: "scan", ref: "src/a.js" } }, rationale: "x", detectedBy: "file-scan", evidence: [{ kind: "scan", ref: "src/a.js" }] });
  ok(addScan.ok === false, "lifecycle 전이가 아닌 연산(add_evidence)에 scan 근거 → 거부: " + addScan.error);
}

console.log("[2] 적용기 재확인 — 적용 시점 파일 사실·대상 앵커 결속(어긋나면 만료)");
{
  const ws = setupHistoryless("apply", { "src/a.js": "// a\nexport const A = 1;\n", "src/b.js": "// b\nexport const B = 1;\n" }, { fileNodes: ["src/a.js", "src/b.js"] });
  const na = nodeAt(ws, "src/a.js");
  const topo = topoOf(ws);
  const pDep = MRot.buildHarnessPatch(ws, topo, { operation: "set_state", targetId: na.id, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: "active" } }, rationale: "file-gone@scan", detectedBy: "file-scan", provider: MRot.SCAN_PROVIDER, evidence: [{ kind: "scan", ref: "src/a.js" }] });
  const r1 = MRot.applyHarnessPatch(ws, pDep.patch);
  ok(r1.ok === false && /scan 근거 사실 불일치/.test(String(r1.error)) && nodeAt(ws, "src/a.js").state.lifecycle === "active", "파일이 있는데 '없음' 내림 → 적용기 거부·칸 그대로: " + r1.error);
  fs.rmSync(path.join(ws, "src", "b.js"));
  const topo2 = topoOf(ws);
  const pMis = MRot.buildHarnessPatch(ws, topo2, { operation: "set_state", targetId: na.id, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: "active" } }, rationale: "file-gone@scan", detectedBy: "file-scan", provider: MRot.SCAN_PROVIDER, evidence: [{ kind: "scan", ref: "src/b.js" }] });
  const r2 = MRot.applyHarnessPatch(ws, pMis.patch);
  ok(r2.ok === false && /대상 앵커 불일치/.test(String(r2.error)), "근거 경로(지운 b)와 대상 칸 앵커(a)가 다르면 거부: " + r2.error);
  put(ws, "f.txt", "x");
  ok(["unreadable", "absent"].includes(MP.scanFactOf(ws, "f.txt/x.js")) && MP.scanFactOf(ws, "nope.js") === "absent" && MP.scanFactOf(ws, "f.txt") === "file" && MP.scanFactOf(ws, "src") === "other" && MP.scanFactOf(ws, "../x.js") === "unreadable", "파일 사실 판독: 상위가 파일=OS 따라 없음/모름 · 없음 · 일반 파일 · 폴더 · 경계 이탈=모름");
}

console.log("[3] 전수 스캔 사실 통과 — 내림·멱등·되살림·스캔 미완료=아무것도 안 함·정책 제외 폴더의 실존 파일은 그대로");
{
  const ws = setupHistoryless("pass", { "src/a.js": "// a\nexport const A = 1;\n", "src/b.js": "// b\nexport const B = 1;\n", "out/gen.js": "// generated\n" }, { fileNodes: ["src/a.js", "src/b.js", "out/gen.js"] });
  const idGen = nodeAt(ws, "out/gen.js").id;
  const nb = nodeAt(ws, "src/b.js");
  ok(nb && nb.state.lifecycle === "active" && nodeAt(ws, "out/gen.js").id === idGen, "(전제) b 칸·정책 제외 폴더(out/) 파일 칸 활성");
  fs.rmSync(path.join(ws, "src", "b.js"));
  const logs = [];
  const inc = MRot.scanFactPass(ws, { log: (e) => logs.push(e), collect: () => ({ files: [], cov: { scanComplete: false } }) });
  ok(inc.ok === false && inc.scan === "incomplete" && nodeAt(ws, "src/b.js").state.lifecycle === "active" && logs.some((e) => e.reason === "scan-incomplete"), "스캔 미완료 → 아무것도 내리지 않음(모름)");
  const p1 = MRot.scanFactPass(ws, { log: (e) => logs.push(e) });
  const nb1 = nodeAt(ws, "src/b.js");
  ok(p1.ok === true && p1.scan === "complete" && p1.retired.applied.length === 1 && nb1.state.lifecycle === "deprecated", "지운 b 칸 내림(1건): " + JSON.stringify(p1.retired));
  ok(nodeAt(ws, "src/a.js").state.lifecycle === "active" && nodeAt(ws, "out/gen.js").state.lifecycle === "active", "있는 파일(a)·스캔 목록엔 없지만 실존하는 정책 제외 파일(out/gen.js) 칸은 그대로");
  const d1 = decOf(ws, nb1);
  ok(d1.patch.provider === "harness-scan" && d1.patch.detectedBy === "file-scan" && d1.patch.rationale === "file-gone@scan" && d1.patch.evidence.length === 1 && d1.patch.evidence[0].kind === "scan" && d1.patch.evidence[0].ref === "src/b.js", "결정 기록: harness-scan · file-scan · file-gone@scan · scan 근거=src/b.js");
  ok(MRot.harnessDeprecationOf(ws, nb1, topoOf(ws)) && MRot.harnessDeprecationOf(ws, nb1, topoOf(ws)).rationale === "file-gone@scan", "하네스 사실 통로로 판독(되살림 대상)");
  const p2 = MRot.scanFactPass(ws, {});
  ok(p2.ok === true && p2.retired.applied.length === 0 && p2.revived.applied.length === 0, "다시 돌려도 변화 없음(멱등)");
  put(ws, "src/b.js", "// b back\nexport const B = 2;\n");
  const p3 = MRot.scanFactPass(ws, { log: (e) => logs.push(e) });
  const nb3 = nodeAt(ws, "src/b.js");
  ok(p3.revived.applied.length === 1 && nb3.state.lifecycle === "active" && decOf(ws, nb3).patch.rationale === "revived@scan" && decOf(ws, nb3).patch.evidence[0].kind === "scan", "파일이 다시 생기면 되살림(revived@scan · scan 근거)");
  // 꽉 찬 지도의 되살림=미룸(커밋 기록 없음=교체 후보 없음) — 상한을 시험용으로 낮춰 재현
  fs.rmSync(path.join(ws, "src", "b.js"));
  MRot.scanFactPass(ws, {});
  ok(nodeAt(ws, "src/b.js").state.lifecycle === "deprecated", "(전제) 다시 내림");
  put(ws, "src/b.js", "// b again\n");
  const cap0 = PM.MAX_FILE_NODES;
  PM.MAX_FILE_NODES = PM.activeFileNodeCount(topoOf(ws));
  let p4; try { p4 = MRot.scanFactPass(ws, {}); } finally { PM.MAX_FILE_NODES = cap0; }
  ok(p4.ok === true && p4.revived.deferred.length === 1 && p4.revived.deferred[0].reason === "no-candidate" && nodeAt(ws, "src/b.js").state.lifecycle === "deprecated", "꽉 찬 지도면 되살림 미룸(실패 아님): " + JSON.stringify(p4.revived.deferred));
  const p5 = MRot.scanFactPass(ws, {});
  ok(p5.revived.applied.length === 1 && nodeAt(ws, "src/b.js").state.lifecycle === "active", "자리가 나면 다음 통과에서 되살림");
}

console.log("[3b] 링크·junction 경유 경로 — 저장소 밖 파일의 없음/있음으로 칸을 내리거나 올리지 않음(구현 검증 1판 blocker)");
{
  const ws = setupHistoryless("junc", { "src/a.js": "// a\nexport const A = 1;\n" }, { fileNodes: ["src/a.js"] });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "esf_outside_"));
  put(outside, "x.js", "// outside\n");
  let linked = true;
  try { fs.symlinkSync(outside, path.join(ws, "linked"), process.platform === "win32" ? "junction" : "dir"); } catch { linked = false; }
  if (linked) {
    ok(MP.scanFactOf(ws, "linked/x.js") === "unreadable", "상위 마디가 링크·junction 이면 파일이 있어도 '모름'");
    const idL = addFileNode(ws, "linked/x.js");
    fs.rmSync(path.join(outside, "x.js"));
    ok(MP.scanFactOf(ws, "linked/x.js") === "unreadable", "저장소 밖에서 지워져도 '없음'이 아니라 '모름'");
    const p = MRot.scanFactPass(ws, {});
    const nL = (topoOf(ws).nodes || []).find((n) => n && n.id === idL);
    ok(p.scan === "complete" && nL && nL.state.lifecycle === "active" && !p.retired.applied.some((x) => x.id === idL), "링크 경유 칸은 내리지 않음: " + JSON.stringify(p.retired));
    const topo = topoOf(ws);
    const forced = MRot.buildHarnessPatch(ws, topo, { operation: "set_state", targetId: idL, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: "active" } }, rationale: "file-gone@scan", detectedBy: "file-scan", provider: MRot.SCAN_PROVIDER, evidence: [{ kind: "scan", ref: "linked/x.js" }] });
    const rf = MRot.applyHarnessPatch(ws, forced.patch);
    ok(rf.ok === false && /scan 근거 사실 불일치/.test(String(rf.error)), "적용기도 같은 판정으로 거부(링크 경유=모름): " + rf.error);
  } else ok(true, "(링크 생성 불가 환경 — 생략)");
}

console.log("[4] 실행기 배선 — 커밋 기록 없는 프로젝트의 자동 보강 실행 시작에서 지운 파일 칸 내림 · 삭제만이면 호출 0");
{
  const ws = setupHistoryless("run", { "src/a.js": "// a\nexport const A = 1;\n", "src/b.js": "// b\nexport const B = 1;\n" }, { fileNodes: ["src/b.js"] });
  const calls = [];
  const first = ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: (ctx) => { calls.push(1); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; } }, trigger: "test" });
  ok(calls.length === 1, "(전제) 첫 보강 1회: " + JSON.stringify({ outcome: first.outcome, reason: first.reason }));
  fs.rmSync(path.join(ws, "src", "b.js"));
  const r = ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: (ctx) => { calls.push(2); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; } }, trigger: "test" });
  ok(nodeAt(ws, "src/b.js").state.lifecycle === "deprecated" && r.outcome === "noop" && r.reason === "queue-stale", "실행 시작에서 지운 b 칸 내림 → 지도가 바뀌어 이번 실행은 큐 갱신 대기로 끝(git 경로와 같은 흐름): " + JSON.stringify({ outcome: r.outcome, reason: r.reason }));
  ok(MB.ensureQueue(ws, PM) === true, "(전제) 큐 갱신(훅·정기 점검이 하는 일)");
  const r3 = ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: (ctx) => { calls.push(3); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; } }, trigger: "test" });
  ok(calls.length === 1 && nodeAt(ws, "src/b.js").state.lifecycle === "deprecated", "큐 갱신 뒤 실행도 담당 호출 0(바뀐 것이 삭제뿐·남은 칸 파일은 이미 보냄): " + JSON.stringify({ outcome: r3.outcome, reason: r3.reason }));
  const me = fs.readFileSync(path.join(__dirname, "..", "bridge", "map-enrich.js"), "utf8");
  ok(me.includes('} else if (queue.basis && queue.basis.kind === "historyless") {') && me.indexOf("scanFactPass(repo, { log })") < me.indexOf("const lk = MR.withMapLock(repo, () => {"), "실행 시작 통과가 topology 캡처 앞(historyless 큐)");
  const conv = fs.readFileSync(path.join(__dirname, "..", "bridge", "map-enrich.js"), "utf8");
  ok(!/kind:\s*"scan"/.test(conv) && !/detectedBy:\s*"file-scan"/.test(conv), "보강 변환기(map-enrich)는 scan 근거·file-scan 표식을 만들지 않음(모델 출력 통로 차단)");
}

console.log("[4b] 삭제 뒤 큐 재촬영 — 기존 되돌아감 규칙(보낸 적 없는 지도 칸 파일만 · 삭제 자체는 보내지 않음) 뒤 수렴(구현 검증 1판 지적 — 설계 정정)");
{
  const ws = setupHistoryless("del1", { "src/a.js": "// a\nexport const A = 1;\n", "src/b.js": "// b\nexport const B = 1;\n" }, { fileNodes: ["src/a.js", "src/b.js"], excerptFiles: 1 });
  const sent = [];
  const rec = (ctx) => { sent.push(EP.excerptFilesFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel)); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; };
  const run = () => ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: rec }, trigger: "test" });
  run();
  ok(sent.length === 1 && sent[0].length === 1, "(전제) 첫 보강은 칸 1개 — 지도 칸 파일 하나만 보냄: " + JSON.stringify(sent));
  const first = sent[0][0], other = first === "src/a.js" ? "src/b.js" : "src/a.js";
  fs.rmSync(path.join(ws, ...first.split("/")));
  const r2 = run();
  ok(sent.length === 1 && r2.reason === "queue-stale" && nodeAt(ws, first).state.lifecycle === "deprecated", "지운 칸 내림·호출 0(큐 갱신 대기)");
  MB.ensureQueue(ws, PM);
  run();
  ok(sent.length === 2 && JSON.stringify(sent[1]) === JSON.stringify([other]), "큐 재촬영 뒤 '바뀐 것 없음' → 기존 되돌아감 규칙으로 보낸 적 없는 지도 칸 파일(" + other + ")만 — 지운 파일은 안 보냄: " + JSON.stringify(sent[1]));
  const r4 = run();
  ok(sent.length === 2, "그다음은 호출 0(수렴): " + JSON.stringify({ outcome: r4.outcome, reason: r4.reason }));
}

console.log("[5] 낡은 칸(U-4) — 발췌 맨 앞 무리 · '상태=낡음' 자료 표시 · 없으면 종전 바이트");
{
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "esf_stale_"));
  for (const f of ["src/a.js", "src/z.js", "src/n1.js"]) put(repo, f, "// " + f + "\nexport const X = 1;\n");
  const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const fn = (i, p) => ({ id: U(i), label: "n" + i, entityType: "file", roles: [], state: { lifecycle: "active", implementation: "runtime", confidence: "candidate" }, anchors: [{ kind: "code", path: p }] });
  const topo = { nodes: [fn(1, "src/a.js"), fn(2, "src/z.js")], edges: [] };
  const changed = ["src/n1.js", "src/a.js", "src/z.js"];
  const base = EP.excerptSelectionFor(topo, changed, { files: 3, charsPerFile: 500 }, {});
  ok(JSON.stringify(base.files) === JSON.stringify(["src/a.js", "src/z.js", "src/n1.js"]) && base.staleShownN === 0, "(종전) 지도 칸 파일 먼저: " + JSON.stringify(base.files));
  const st = EP.excerptSelectionFor(topo, changed, { files: 3, charsPerFile: 500 }, { stale: new Set([U(2)]) });
  ok(JSON.stringify(st.files) === JSON.stringify(["src/z.js", "src/a.js", "src/n1.js"]) && st.staleShownN === 1, "낡은 칸(z) 파일이 맨 앞 → 그 밖 지도 칸(a) → 나머지: " + JSON.stringify(st.files));
  ok(JSON.stringify(EP.excerptFilesFor(topo, changed, { files: 1, charsPerFile: 500 }, { stale: new Set([U(2)]) })) === JSON.stringify(["src/z.js"]), "칸이 1개면 낡은 칸 파일이 들어감");
  ok(st.nodeLines.some((l) => l.includes(U(2)) && l.includes(" 상태=낡음 ")) && !st.nodeLines.some((l) => l.includes(U(1)) && l.includes("낡음")), "지도 목록: 낡은 칸 줄에만 '상태=낡음'");
  { // [구현 검증 1판 blocker] 지도 조각 상한(40) 밖으로 밀릴 자리의 낡은 칸도 조각 맨 앞에 실리고 파일도 맨 앞
    const big = { nodes: Array.from({ length: 41 }, (_, i) => fn(100 + i, "src/f" + i + ".js")), edges: [] };
    for (let i = 0; i < 41; i++) put(repo, "src/f" + i + ".js", "// f" + i + "\n");
    const ch = big.nodes.map((n) => n.anchors[0].path);
    const sb = EP.excerptSelectionFor(big, ch, { files: 1, charsPerFile: 500 }, { stale: new Set([U(140)]) });
    ok(JSON.stringify(sb.files) === JSON.stringify(["src/f40.js"]) && sb.staleShownN === 1 && sb.nodeLines[0].includes(U(140)), "41칸 중 마지막 칸만 낡음 → 조각 첫 줄·발췌 첫 파일: " + JSON.stringify({ files: sb.files, n: sb.staleShownN }));
    const s0 = EP.excerptSelectionFor(big, ch, { files: 1, charsPerFile: 500 }, {});
    ok(JSON.stringify(s0.files) === JSON.stringify(["src/f0.js"]) && !s0.nodeLines.some((l) => l.includes(U(140))), "(대조) 낡은 칸 없음=종전 조각·순서(마지막 칸은 상한 밖)");
  }
  { // [구현 검증 2판 보완] 조각 밖으로 밀린 낡은 칸의 파일이 첫 무리와 나머지 무리에 중복되지 않음 — 낡은 칸 41개(앞 40개는 발췌 경로 상한 초과) + 새 코드
    const longP = (i) => "src/" + "x".repeat(200) + i + ".js";
    const stale41 = { nodes: [...Array.from({ length: 40 }, (_, i) => fn(300 + i, longP(i))), fn(340, "src/short.js")], edges: [] };
    const ch2 = [...stale41.nodes.map((n) => n.anchors[0].path), "src/new.js"];
    const sd = EP.excerptSelectionFor(stale41, ch2, { files: 2, charsPerFile: 500 }, { stale: new Set(stale41.nodes.map((n) => n.id)) });
    ok(JSON.stringify(sd.files) === JSON.stringify(["src/short.js", "src/new.js"]), "중복 없이 낡은 파일 1개 + 새 코드: " + JSON.stringify(sd.files));
  }
  const fb = EP.excerptSelectionFor(topo, [], { files: 3, charsPerFile: 500 }, { stale: new Set([U(2)]) });
  ok(fb.files[0] === "src/z.js", "앵커 되돌아감에서도 낡은 칸 파일 먼저: " + JSON.stringify(fb.files));
  const p0 = EP.buildEnrichPrompt({ repo, topo, changed, excerptCfg: { files: 3, charsPerFile: 500 } });
  const p0b = EP.buildEnrichPrompt({ repo, topo, changed, excerptCfg: { files: 3, charsPerFile: 500 }, excerptSel: { stale: new Set() } });
  ok(p0 === p0b && !p0.includes("낡음"), "낡은 칸 없음=요청문 종전 바이트");
  const p1 = EP.buildEnrichPrompt({ repo, topo, changed, excerptCfg: { files: 3, charsPerFile: 500 }, excerptSel: { stale: new Set([U(2)]) } });
  const line = p1.split("\n").find((l) => l.startsWith("(지도 상태: 낡음 표시 칸")) || "";
  ok(line === "(지도 상태: 낡음 표시 칸 1 — 그 칸을 만든 근거 파일의 내용이 그 뒤 바뀜)" && !/하라|마라|고쳐|반드시/.test(line), "자료 줄(지시 문구 없음): " + line);
}

console.log("[6] 낡은 칸 판독(실제 지도) — 근거 파일이 바뀐 칸만 · 실행기가 순서·표시에 반영");
{
  const ws = setupHistoryless("stalerun", { "src/a.js": "// a\nexport const A = 1;\n", "src/zz.js": "// zz\nexport const ZZ = 1;\n" }, { excerptFiles: 1, fileNodes: ["src/zz.js"], v2: true });
  const idZ = nodeAt(ws, "src/zz.js").id; // 결정 기록·근거 지문이 남는 칸(근거=zz.js)
  ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: () => ({ ok: true, result: { schema: "enrich-result-v1", items: [] } }) }, trigger: "test" }); // 첫 보강(앵커 되돌아감) 소진
  const s0 = ME.staleNodeIdsFor(ws, topoOf(ws));
  ok(s0 instanceof Set && !s0.has(idZ), "(전제) 근거 파일 그대로=낡음 아님: " + JSON.stringify([...s0]));
  put(ws, "src/zz.js", "// zz edited\nexport const ZZ = 2;\n");
  put(ws, "src/a.js", "// a edited\nexport const A = 2;\n");
  const s1 = ME.staleNodeIdsFor(ws, topoOf(ws));
  ok(s1.has(idZ), "근거 파일(zz)이 바뀐 칸=낡음: " + JSON.stringify([...s1]));
  const seen = [];
  ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: READY, adapters: { self: (ctx) => { seen.push({ files: EP.excerptFilesFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel), prompt: EP.buildEnrichPrompt(ctx) }); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; } }, trigger: "test" });
  ok(seen.length === 1 && JSON.stringify(seen[0].files) === JSON.stringify(["src/zz.js"]), "칸 1개 · 바뀐 a·zz 중 낡은 칸 파일(zz)이 먼저 실림: " + JSON.stringify(seen[0] && seen[0].files));
  ok(seen[0] && seen[0].prompt.includes(idZ + " [") && seen[0].prompt.split("\n").some((l) => l.includes(idZ) && l.includes("상태=낡음")) && seen[0].prompt.includes("(지도 상태: 낡음 표시 칸"), "요청문 지도 목록에 그 칸 '상태=낡음' + 자료 줄");
  const me = fs.readFileSync(path.join(__dirname, "..", "bridge", "map-enrich.js"), "utf8");
  ok(me.includes("noFallback: rawLen9 > 0 && cand.length === 0, stale: stale9 }") && me.includes("noFallback: false, stale: stale9 }") && me.includes("noFallback: sel9.noFallback, stale: sel9.stale }"), "실행기: 판정기 두 곳·이미 처리됨 대조 목록이 같은 낡은 칸 집합");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
