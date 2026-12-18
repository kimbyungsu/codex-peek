/*
 * [F4 · D-2026-12-18-dashboard-weight] 대시보드 계산 가볍게 — 바뀌지 않는 기록은 다시 묻지 않고, 같은 차례에 같은 지도 맥락을 두 번 만들지 않는다.
 *  [1~3] 선별 영수증 이름 기억(bridge/contract-lib.js readSelectorUsage · readSelectorReceipt)
 *  [4]   검증 지적 장부 원문 기억(readFindingsLedger) — 덧붙인 행은 다음 판독에 보이고, 돌려준 행을 고쳐도 다음 판독에 섞이지 않음
 *  [5~7] 지도 맥락 넘기기(bridge/map-intent.js sweepIntentAuto 의 keepCtx · collectIntentDashboard 의 opts.ctx)
 * 실제 AI 호출 없음 — 임시 하네스 홈 · 임시 작업 폴더.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "f4dw_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const MI = require("../bridge/map-intent.js");
const PM = MR.PM;

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");

// 선별 영수증 서랍을 읽고 물은 횟수
let reads = 0, stats = 0;
const oRF = fs.readFileSync, oST = fs.statSync;
const inSel = (p) => typeof p === "string" && p.replace(/\\/g, "/").includes("/stats/selector-usage/");
fs.readFileSync = function (p) { if (inSel(p)) reads++; return oRF.apply(this, arguments); };
fs.statSync = function (p) { if (inSel(p)) stats++; return oST.apply(this, arguments); };

console.log("[1] 한 번 온전히 읽힌 선별 영수증은 다시 묻지도 읽지도 않는다");
const names = [
  CL.appendSelectorUsage({ wsKey: "k1", purpose: "preview", n: 1 }),
  CL.appendSelectorUsage({ wsKey: "k1", n: 2, selectedIds: ["arc-1"] }),
  CL.appendSelectorUsage({ wsKey: "k2", n: 3 }),
];
{
  const first = CL.readSelectorUsage();
  reads = 0; stats = 0;
  const second = CL.readSelectorUsage();
  ok(names.every(Boolean) && first.length === 3 && JSON.stringify(first) === JSON.stringify(second) && reads === 0 && stats === 0,
    "두 번째 판독은 같은 결과 — 영수증 파일을 읽은 횟수 0 · 물은 횟수 0");
}

console.log("[2] 쓰는 중(해석되지 않는) 영수증은 기억하지 않고 다음에 다시 읽는다");
{
  const nm = "99999999999999-0000000001-000000-zzzz.json";
  const f = path.join(CL.SELECTOR_USAGE_DIR, nm);
  fs.writeFileSync(f, "{\"wsKey\":\"k3\",");
  const a = CL.readSelectorUsage();
  fs.writeFileSync(f, JSON.stringify({ wsKey: "k3", n: 4 }));
  const b = CL.readSelectorUsage();
  ok(a.length === 3 && b.length === 4 && b[3]._file === nm && b[3].n === 4, "덜 쓰인 영수증은 빠지고, 다 쓰인 뒤에는 목록에 들어온다");
}

console.log("[3] 지워진 영수증(기한 스윕)은 목록과 기억에서 함께 빠진다");
{
  fs.unlinkSync(path.join(CL.SELECTOR_USAGE_DIR, names[0]));
  const c = CL.readSelectorUsage();
  ok(c.length === 3 && !c.some((r) => r._file === names[0]) && CL.readSelectorReceipt(names[0]) === null, "목록에서 빠지고 이름으로 물어도 없다");
}

console.log("[4] 검증 지적 장부 — 덧붙인 행은 다음 판독에 보이고, 돌려준 행을 고쳐도 다음 판독에 섞이지 않는다");
{
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "f4dw_ws_"));
  CL.appendFindingsLedger(ws, [{ type: "finding", id: "f-1", title: "a" }], { repoKey: null });
  const r1 = CL.readFindingsLedger(ws);
  r1[0].title = "부른 쪽이 고친 값";
  CL.appendFindingsLedger(ws, [{ type: "finding", id: "f-2", title: "b" }], { repoKey: null });
  const r2 = CL.readFindingsLedger(ws);
  ok(r1.length === 1 && r2.length === 2 && r2[0].title === "a" && r2[1].id === "f-2", "같은 프로세스에서 덧붙인 행이 바로 보이고, 고친 값은 섞이지 않는다");
}

// ── 지도 준비(tests/p9-intent-auto.test.js 와 같은 꼴) ──
function setup(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "f4dw_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  if (MR.initTopologyForBootstrap(ws).st !== "created") throw new Error("init 실패");
  return { ws, topo: MR.readTopoExFor(ws).topo };
}
function livePatch(ws, op, fields) {
  const topo = MR.readTopoExFor(ws).topo;
  const idx = MP.decisionIndexFor(ws, topo.mapId);
  const pol = MP.policyStateFor(ws, topo.mapId);
  const ah = MP.authorityOf(PM.mapHashOf(topo), idx).ah;
  const p = {
    schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId,
    basis: MP.patchBasisFor(ws, topo), baseMapHash: PM.mapHashOf(topo), baseAuthorityHash: ah,
    baseDecisionContextHash: PM.decisionContextHashOf(ah, pol.pfh), baseDirtyFp: "",
    operation: op, payload: {}, readSet: {}, rationale: "f4", evidence: [{ kind: "code", ref: "src/a.js" }],
    ...(fields || {}),
  };
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  p.readSet = MP.buildReadSetFor(topo, p, { idx, pol, repoRoot: ws, fileHashOf: (ref) => { try { return sha(fs.readFileSync(path.join(ws, ref), "utf8")); } catch { return null; } } });
  return PM.canonicalPatchV2(p);
}
function legacyIntent(ws) {
  const topo = MR.readTopoExFor(ws).topo;
  const node = topo.nodes[0];
  const p = livePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: node.label + "-policy" }, expect: { label: node.label } } });
  MP.proposePatch(ws, p); MP.classifyPatch(ws, topo.mapId, p.patchId);
  const f = path.join(MP.dirsFor(ws, topo.mapId).pending, p.patchId + ".json");
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), classification: "intent-choice" }, null, 1));
  return p;
}
function policy(ws, disposition) {
  const topo = MR.readTopoExFor(ws).topo;
  const pol = {
    policyId: crypto.randomUUID(), mapId: topo.mapId, scope: "project",
    predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" },
    predicateDescription: "같은 라벨 변경에 " + disposition,
    chosenMeaning: { version: 1, disposition, opClass: "rewrite_label" },
    createdFromDecision: crypto.randomUUID(),
    verification: { kind: "historyless", basisFp: PM.structuralHashOf(topo), inventoryFp: PM.opHashOf(topo.inventory) },
    active: true,
  };
  const cardId = crypto.randomUUID();
  const p = livePatch(ws, "create_intent_policy", { payload: { policy: pol }, evidence: undefined, authorizationRefs: [{ kind: "user-choice", ref: cardId }], rationale: "policy" });
  const a = MP.proposePatch(ws, p).ok && MP.classifyPatch(ws, topo.mapId, p.patchId).ok && MP.applyPatch(ws, topo.mapId, p.patchId, { preCutover: true, resolutionRef: cardId });
  if (!a || !a.ok) throw new Error("policy install 실패");
  return pol;
}

console.log("[5] 대기 반영이 지도를 바꾸지 않으면 그 맥락을 화면 계산이 받아 쓰고, 결과는 새로 읽은 것과 같다");
{
  const { ws, topo } = setup("share");
  const keep = {};
  const r = MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true, keepCtx: keep });
  ok(r.ok && keep.ctx && keep.ctx.ok === true && keep.ctx.topo.mapId === topo.mapId && !("ctx" in r), "지도를 바꾸지 않은 반영은 맥락을 넘긴다(결과 글에는 싣지 않음)");
  const pendDir = path.resolve(MP.dirsFor(ws, topo.mapId).pending);
  let dirReads = 0;
  const oRD = fs.readdirSync;
  fs.readdirSync = function (p) { if (path.resolve(String(p)) === pendDir) dirReads++; return oRD.apply(this, arguments); };
  const fixed = () => "card-fixed";
  let shared = null, fresh = null, sharedReads = -1;
  try {
    shared = MI.collectIntentDashboard(ws, topo.mapId, { ctx: keep.ctx, cardIdFor: fixed });
    sharedReads = dirReads;
    fresh = MI.collectIntentDashboard(ws, topo.mapId, { cardIdFor: fixed });
  } finally { fs.readdirSync = oRD; }
  ok(shared && shared.ok && sharedReads === 0 && dirReads > 0 && JSON.stringify(shared) === JSON.stringify(fresh),
    "넘긴 맥락을 쓰면 대기 서랍을 다시 읽지 않고, 화면 재료는 새로 읽은 것과 같다");
}

console.log("[6] 대기 반영이 지도를 바꾸면(정책 적용) 맥락을 넘기지 않는다");
{
  const { ws, topo } = setup("apply");
  legacyIntent(ws); policy(ws, "apply");
  const keep = {};
  const r = MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true, keepCtx: keep });
  ok(r.applied === 1 && keep.ctx === null, "적용이 일어난 차례는 넘기는 맥락이 없다(화면 계산이 새로 읽는다)");
}

console.log("[7] 다른 지도의 맥락을 넘기면 쓰지 않고 새로 읽는다");
{
  const { ws, topo } = setup("other");
  const keep = {};
  MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true, keepCtx: keep });
  const fake = { ...keep.ctx, topo: { ...keep.ctx.topo, mapId: crypto.randomUUID() }, pending: [{ lifecycle: "classified", classification: "needs-investigation", patch: { patchId: "zz" } }] };
  let d = null;
  try { d = MI.collectIntentDashboard(ws, topo.mapId, { ctx: fake, cardIdFor: () => "c" }); } catch { d = null; }
  ok(d && d.ok && d.mapId === topo.mapId && Array.isArray(d.information) && d.information.length === 0, "넘긴 맥락의 지도가 다르면 그 맥락(가짜 조사 항목)을 쓰지 않는다");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
