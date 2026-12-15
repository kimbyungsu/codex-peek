/*
 * [PERF-UI-RULES-FIXES-2026-10-30 §3] 수칙 후보 1건 승인 뒤 나머지가 숨던 문제(사용자 실보고 ③) + 사용자 결정 D-2(다시 쓴 문안 없는 옛 형식 후보는 원문 그대로 승인 막기)
 *  [1] 후보 세대 선택 — 승인 세대가 있으면 늘 지금 승인 지문(직전 검증 동결과 달라도) · 0세대=gen0 · 승인 없음=종전(undefined)
 *  [2] 승인 뒤 다음 검증 전 — 이월 전엔 '아직 못 옮긴 수' · 이월 뒤 사용자 판단 전 후보가 전부 지금 세대로 보임 · 옛 형식=다시 쓰기 필요 표시
 *  [3] 초안 두 함수·한꺼번에 계획 — 옛 형식은 거부/제외(실패 기록으로 숨기지 않음) · 새 형식은 그대로
 *  [4] 대시보드 — 컴파일 산출물의 수칙서 보기를 실제 실행: 승인 직후에도 상자 보임 · 조정이 막힌 차례=옮기는 중 수 · 카드 그리기=옛 형식은 승인 버튼 없음·이유 줄·안 올림만
 */
const fs = require("fs"), path = require("path"), os = require("os");
const T_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "candgen_home_"));
process.env.CODEX_BRIDGE_HOME = T_HOME;
const ROOT = path.join(__dirname, "..");
for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) if (f.endsWith(".js")) fs.copyFileSync(path.join(ROOT, "bridge", f), path.join(T_HOME, f));
const CL = require(path.join(T_HOME, "contract-lib.js"));
const CB = require(path.join(T_HOME, "codex-bridge.js"));

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const AX = { supportedEnv: ["한 사람이 자기 PC에서 쓰는 도구 — 예: 혼자 쓰는 노트북"], alwaysBlocker: ["되돌릴 수 없는 기록 파괴 — 예: 원본이 백업 없이 지워짐"], outOfScope: ["악의적 공격 — 예: 누군가 파일을 바꿔치기"] };
function writeEnv(ws, extraAb) {
  fs.writeFileSync(path.join(ws, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: AX.supportedEnv, alwaysBlocker: AX.alwaysBlocker.concat(extraAb || []), outOfScope: AX.outOfScope }, null, 1));
  return CL.readVerifyEnvelope(ws).sha1;
}
// 승인 세대 H1 · 직전 검증 동결 H1 · 후보: 새 형식 2(A·B) · 옛 형식 1(C) · 사용자가 안 올린 것 1(D)
function project(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "candgen_" + tag + "_"));
  for (const lg of CL.LANGS) { fs.mkdirSync(path.dirname(CL.contractFileFor(ws, lg)), { recursive: true }); fs.writeFileSync(CL.contractFileFor(ws, lg), "{}"); }
  const H1 = writeEnv(ws);
  if (CL.setEnvelopeHashAllSlots(ws, H1) !== 2) throw new Error("승인 지문 기록 실패");
  CL.writeEnvelopeFreeze(ws, H1, "ask-candgen-1");
  const rk = CL.repoKeyOf(ws);
  const ts = new Date().toISOString();
  const id = (k) => CL.envelopeCandidateId("user-constraint", tag + "|" + k);
  const ids = { A: id("A"), B: id("B"), C: id("C"), D: id("D") };
  const neu = (cid, q, rule) => ({ candidateId: cid, envelopeHash: H1, status: "proposed", kind: "user-constraint", repoKey: rk, title: q, why: "프로젝트 내내 지킬 기준", axis: "alwaysBlocker", submitted: true, fmt: CL.RULE_FMT, rule, bounds: "판정 경계 한 줄", ts });
  if (!CL.appendEnvelopeCandidates(ws, [
    neu(ids.A, "검증 결과를 사람 말로 바꿔 보여 달라고 했어", "구현 담당은 검증 결과를 보고할 때 기술 용어 대신 상황 예시로 설명한다"),
    neu(ids.B, "설정이 날아가면 안 된다고 했어", "구현 담당은 업데이트 뒤에도 사용자가 저장한 설정을 그대로 남긴다"),
    { candidateId: ids.C, envelopeHash: H1, status: "proposed", kind: "user-constraint", origin: "classifier", repoKey: rk, title: "아무런 작업없이 사용량이 한순간에 소모됨", axis: "alwaysBlocker", ts }, // 옛 형식(문안 칸 없음)
    neu(ids.D, "이건 필요 없어", "구현 담당은 필요 없는 일을 하지 않는다"),
  ])) throw new Error("후보 기록 실패");
  CL.appendEnvelopeCandidates(ws, [{ candidateId: ids.D, envelopeHash: H1, status: "declined", by: "user", ts }]);
  return { ws, H1, rk, ids };
}
const liveIds = (cc) => (cc.live || []).map((c) => c.candidateId).sort();

console.log("[1] 후보 세대 선택 — 승인 세대가 있으면 늘 지금 승인 지문");
{
  const P = project("opts");
  const o1 = CB.candidatesGenOptsFor(P.ws);
  ok(o1 && o1.gen === P.H1, "동결=승인일 때 승인 지문(종전과 같은 값)");
  const H2 = writeEnv(P.ws, ["사용자가 승인한 새 수칙 — 예: 하나 올림"]);
  CL.setEnvelopeHashAllSlots(P.ws, H2);
  const o2 = CB.candidatesGenOptsFor(P.ws);
  ok(o2 && o2.gen === H2, "★검증 사이 승인 도장(동결 H1 ≠ 승인 H2) → 지금 승인 지문 H2");
  const ws0 = fs.mkdtempSync(path.join(os.tmpdir(), "candgen_g0_"));
  for (const lg of CL.LANGS) { fs.mkdirSync(path.dirname(CL.contractFileFor(ws0, lg)), { recursive: true }); fs.writeFileSync(CL.contractFileFor(ws0, lg), "{}"); }
  const o0 = CB.candidatesGenOptsFor(ws0);
  ok(o0 && o0.gen0 === true, "0세대(수칙서 파일·승인 모두 없음)=gen0");
  writeEnv(ws0);
  ok(CB.candidatesGenOptsFor(ws0) === undefined, "승인 안 된 수칙서 파일만 있음=종전(undefined)");
}

console.log("[2] 승인 뒤 다음 검증 전 — 이월 전엔 못 옮긴 수 · 이월 뒤 전부 지금 세대로");
{
  const P = project("carry");
  const c0 = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  ok(c0.gen === P.H1 && JSON.stringify(liveIds(c0)) === JSON.stringify([P.ids.A, P.ids.B, P.ids.C].sort()) && c0.carryPending === 0, "(전제) 승인 전: A·B·C 대기 · D(안 올림) 제외 · 못 옮긴 수 0");
  const cOld = c0.live.find((c) => c.candidateId === P.ids.C), cNew = c0.live.find((c) => c.candidateId === P.ids.A);
  ok(cOld && cOld.needsRewrite === true && cNew && cNew.needsRewrite === undefined && cNew.ruleFmt === true, "옛 형식 C=다시 쓰기 필요 표시 · 새 형식 A=표시 없음");
  // 사용자가 다른 후보를 승인해 수칙서가 H2 로 바뀜(다음 검증 전 — 동결은 H1 그대로)
  const H2 = writeEnv(P.ws, ["사용자가 승인한 새 수칙 — 예: 하나 올림"]);
  CL.setEnvelopeHashAllSlots(P.ws, H2);
  const frozenOnly = CB.computeEnvelopeCandidatesFor(P.ws); // 종전 기준(동결) — 대시보드가 쓰던 값
  ok(frozenOnly.gen === P.H1 && frozenOnly.gen !== H2, "(전제) 동결 기준 계산은 H1 — 승인 H2 와 어긋나 종전 화면은 상자 전체를 숨겼다");
  const c1 = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  ok(c1.gen === H2 && c1.live.length === 0 && c1.carryPending === 3, "이월 전: 지금 세대 H2 · 목록 0 · 아직 못 옮긴 수 3(A·B·C — 안 올린 D 제외)");
  CL.reconcileMemoryCandidates(P.ws, P.ws, H2);
  const c2 = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  ok(c2.gen === H2 && JSON.stringify(liveIds(c2)) === JSON.stringify([P.ids.A, P.ids.B, P.ids.C].sort()) && c2.carryPending === 0, "★이월 뒤: 남은 후보 A·B·C 가 지금 세대로 모두 보임 · 못 옮긴 수 0");
  ok(c2.live.find((c) => c.candidateId === P.ids.C).needsRewrite === true, "이월 뒤에도 옛 형식 표시 유지");
  const lat = CL.readEnvelopeCandidates(P.ws).latest;
  ok(!lat.has(P.ids.D + "@" + H2), "사용자가 안 올린 D 는 이월되지 않음");
  CL.reconcileMemoryCandidates(P.ws, P.ws, H2);
  const c3 = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  ok(c3.live.length === 3 && c3.carryPending === 0, "조정 재실행=멱등(중복 없음)");
}

console.log("[2-나] 검증 1판 보완 f-3a49ef82 — 조정이 정리할 후보는 '못 옮긴 수'로 세지 않음(조정과 같은 판단 한 벌)");
{
  const P = project("plan");
  const ts = new Date().toISOString();
  const E = CL.envelopeCandidateId("resolved-blocker", "plan|E"), F = CL.envelopeCandidateId("user-constraint", "plan|F");
  const ruleF = "구현 담당은 이미 등재된 문안과 같은 규칙을 다시 올리지 않는다";
  CL.appendEnvelopeCandidates(P.ws, [
    { candidateId: E, envelopeHash: P.H1, status: "proposed", kind: "resolved-blocker", repoKey: P.rk, title: "해소된 지적 계보", findingId: "f-x", ts }, // 자동 상신 폐지 종류 — 조정이 정리
    { candidateId: F, envelopeHash: P.H1, status: "proposed", kind: "user-constraint", repoKey: P.rk, title: "같은 말을 했어", axis: "alwaysBlocker", submitted: true, fmt: CL.RULE_FMT, rule: ruleF, bounds: "x", ts }, // 문안이 새 수칙서에 이미 있음 — 조정이 정리
  ]);
  const H2 = writeEnv(P.ws, [ruleF]);
  CL.setEnvelopeHashAllSlots(P.ws, H2);
  const plan = CL.memoryCandidatePlan(P.ws, P.ws, H2);
  ok(plan.some((r) => r.candidateId === E && r.status === "declined") && plan.some((r) => r.candidateId === F && r.status === "declined"), "(전제) 조정 계획에서 E·F 는 정리(declined)");
  ok(CL.readEnvelopeCandidates(P.ws).rows.length === 7, "계획은 읽기만(장부 줄 수 그대로)");
  const c1 = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  ok(c1.carryPending === 3, "★이월 전 못 옮긴 수=3(A·B·C) — 정리될 E·F 는 세지 않음 (" + c1.carryPending + ")");
  CL.reconcileMemoryCandidates(P.ws, P.ws, H2);
  const c2 = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  ok(c2.carryPending === 0 && JSON.stringify(liveIds(c2)) === JSON.stringify([P.ids.A, P.ids.B, P.ids.C].sort()), "조정 뒤: A·B·C 만 보이고 못 옮긴 수 0(E·F 는 정리됨)");
}

console.log("[3] 초안 두 함수·한꺼번에 계획 — 옛 형식 거부/제외 · 새 형식 그대로");
{
  const P = project("draft");
  const H2 = writeEnv(P.ws, ["사용자가 승인한 새 수칙 — 예: 하나 올림"]);
  CL.setEnvelopeHashAllSlots(P.ws, H2);
  CL.reconcileMemoryCandidates(P.ws, P.ws, H2);
  const cc = CB.computeEnvelopeCandidatesFor(P.ws, CB.candidatesGenOptsFor(P.ws));
  const plan = CL.candidateBatchPlan({ live: cc.live.map((c) => ({ candidateId: c.candidateId, kind: c.kind, operation: c.operation, axis: c.axis, needsRewrite: c.needsRewrite === true })), ids: [P.ids.A, P.ids.B, P.ids.C], gen0: false, dest: "archive" });
  ok(JSON.stringify(plan.take.slice().sort()) === JSON.stringify([P.ids.A, P.ids.B].sort()) && plan.excluded.length === 1 && plan.excluded[0].id === P.ids.C && plan.excluded[0].why === "needs-rewrite", "한꺼번에 계획: 새 형식 A·B 올림 · 옛 형식 C 는 needs-rewrite 로 제외 " + JSON.stringify(plan));
  const dC = CL.draftEnvelopeRevision(P.ws, P.ws, { addCandidateIds: [P.ids.C], removeItems: [], approvedHash: H2, target: "core" });
  ok(!dC.ok && /이전 형식/.test(String(dC.error)) && CL.readEnvelopeProposal(P.ws, P.ws).st === "absent", "★옛 형식 C 묶음 초안=거부·초안 없음");
  const dC2 = CL.draftEnvelopeCandidate(P.ws, P.ws, P.ids.C, H2);
  ok(!dC2.ok && /이전 형식/.test(String(dC2.error)) && CL.readEnvelopeProposal(P.ws, P.ws).st === "absent", "★옛 형식 C 단건 초안(명령줄 경로)=거부");
  ok(CL.readEnvelopeCandidates(P.ws).latest.get(P.ids.C + "@" + H2).status === "proposed", "거부돼도 C 는 대기 그대로(실패 기록으로 목록에서 숨기지 않음)");
  const dAB = CL.draftEnvelopeRevision(P.ws, P.ws, { addCandidateIds: [P.ids.A, P.ids.B], removeItems: [], approvedHash: H2, target: "core" });
  const pr = CL.readEnvelopeProposal(P.ws, P.ws);
  const ab = pr.st === "ok" ? JSON.parse(pr.proposalText).alwaysBlocker : [];
  ok(dAB.ok && ab.includes("구현 담당은 검증 결과를 보고할 때 기술 용어 대신 상황 예시로 설명한다") && !ab.some((x) => x.includes("한순간에 소모됨")), "새 형식 A·B 초안=다시 쓴 문안으로 들어감(옛 원문 없음) " + JSON.stringify(dAB));
}

console.log("[4] 대시보드 — 컴파일 산출물의 수칙서 보기·카드 그리기 실제 실행");
{
  const Module = require("module");
  const noop = () => {};
  const cfg = { get: (_k, d) => d, update: async () => {}, inspect: () => undefined };
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === "then" ? undefined : deep()), apply: () => deep() });
  const vs = new Proxy({
    workspace: { workspaceFolders: [], getConfiguration: () => cfg, onDidChangeConfiguration: () => ({ dispose: noop }), onDidChangeWorkspaceFolders: () => ({ dispose: noop }) },
    window: { createOutputChannel: () => ({ appendLine: noop, append: noop, show: noop, dispose: noop }), showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined, createStatusBarItem: () => ({ show: noop, hide: noop, dispose: noop }) },
    env: { language: "ko", appRoot: "", appName: "VS Code" }, version: "1.129.1",
    Uri: { file: (p) => ({ fsPath: p, toString: () => p }), joinPath: (u, ...p) => ({ fsPath: path.join(u.fsPath, ...p) }), parse: (s) => ({ fsPath: s, toString: () => s }) },
    EventEmitter: class { constructor() { this.event = () => ({ dispose: noop }); } fire() {} dispose() {} },
    StatusBarAlignment: { Left: 1, Right: 2 }, ViewColumn: { One: 1 }, ConfigurationTarget: { Global: 1 }, ThemeColor: class {}, MarkdownString: class { constructor(v) { this.value = v; } appendMarkdown() { return this; } },
    extensions: { getExtension: () => undefined, all: [] }, commands: { executeCommand: async () => undefined, registerCommand: () => ({ dispose: noop }) },
  }, { get: (t, k) => (k in t ? t[k] : deep()) });
  const origLoad = Module._load;
  Module._load = function (req) { if (req === "vscode") return vs; return origLoad.apply(this, arguments); };
  let X = null;
  const file = path.join(ROOT, "out", "extension.js");
  const outSrc = fs.readFileSync(file, "utf8");
  try {
    const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(outSrc + "\nmodule.exports.__ev = readEnvelopeView;\n", file);
    X = m.exports;
  } catch (e) { ok(false, "컴파일 산출물 불러오기 실패: " + (e && e.message)); }
  Module._load = origLoad;
  if (X) {
    const P = project("dash");
    const H2 = writeEnv(P.ws, ["사용자가 승인한 새 수칙 — 예: 하나 올림"]);
    CL.setEnvelopeHashAllSlots(P.ws, H2);
    // (가) 조정이 막힌 차례(수칙서 작업 잠금 경합) — 목록은 비지만 '옮기는 중' 수를 알림
    const lk = CL.acquireEnvelopeTransLock(P.ws);
    let vBlocked = null;
    try { vBlocked = X.__ev(P.ws); } finally { if (lk && lk.ok) CL.releaseEnvelopeTransLock(P.ws, lk.token); }
    ok(lk && lk.ok && vBlocked && !vBlocked.cands && vBlocked.candsCarry === 3, "조정이 건너뛴 차례=후보 0 이지만 옮기는 중 3 을 화면 데이터로 보냄 " + JSON.stringify(vBlocked && { cands: !!vBlocked.cands, carry: vBlocked.candsCarry }));
    // (나) 다음 차례 — 조정이 옮기고 상자가 그대로 보임
    const v = X.__ev(P.ws);
    const vc = (v && v.cands) || [];
    ok(vc.length === 3 && vc.every((c) => c.gen === H2) && !v.candsCarry, "★승인 직후(다음 검증 전)에도 남은 후보 3건이 지금 세대로 보임 · 옮기는 중 없음");
    const vC = vc.find((c) => c.id === P.ids.C), vA = vc.find((c) => c.id === P.ids.A);
    ok(vC && vC.needsRewrite === true && vA && !vA.needsRewrite, "옛 형식 C 에만 다시 쓰기 필요 표시");
    // (다) 카드 그리기 — 컴파일 산출물의 수칙서 카드 조각 실행
    const mkEl = (tag) => { const o = { tag, children: [], style: {}, attrs: {}, textContent: "", className: "", title: "", appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v2) { this.attrs[k] = v2; }, getAttribute(k) { return this.attrs[k]; }, insertBefore(c) { this.children.unshift(c); }, remove() {}, querySelectorAll() { return []; }, addEventListener() {} }; Object.defineProperty(o, "innerHTML", { set() { o.children = []; }, get() { return ""; } }); return o; };
    const walk = (root) => { const all = []; const w = (x) => { all.push(x); (x.children || []).forEach(w); }; w(root); return all; };
    const b2 = outSrc.indexOf('safe(function(){ var ec=$("envCard");'), e2 = outSrc.indexOf('safe(function(){ var uc=$("uwCard");', b2);
    ok(b2 > 0 && e2 > b2, "(전제) 수칙서 카드 조각을 산출물에서 찾음");
    const body = "var wbGen='', wbAdds=new Set(), wbRemoves=new Set(), candsMoreOpenWeb=false, signalsOpenWeb=false, rulesOpenWeb=false;\n" + outSrc.slice(b2, e2);
    const render = (env) => { const ec = mkEl("div"); new Function("document", "$", "T", "d", "vscode", "safe", require("./_rf-prelude.js").RFP + body)({ createElement: mkEl, createTextNode: (t) => Object.assign(mkEl("#text"), { textContent: String(t) }) }, (id) => (id === "envCard" ? ec : null), (a) => a, { envelope: env }, { postMessage() {} }, (f) => f()); return ec; };
    const ec = render(v);
    const rowOf = (needle) => ec.children.find((r) => walk(r).some((x) => String(x.textContent || "").includes(needle)));
    const rowC = rowOf("한순간에 소모됨"), rowA = rowOf("상황 예시로 설명한다");
    const btns = (r) => walk(r).filter((x) => x.tag === "button").map((x) => x.textContent);
    ok(rowC && walk(rowC).some((x) => x.attrs["data-needs-rewrite"] === "1" && /원문 그대로라/.test(x.textContent) && /다시 써 달라고/.test(x.textContent)), "옛 형식 C 줄: 이유(원문 그대로·다시 써 달라고 하면 고쳐 올림) 표시");
    ok(rowC && JSON.stringify(btns(rowC)) === JSON.stringify(["안 올림"]), "★옛 형식 C 줄: 승인 버튼 없음 · '안 올림'만 " + JSON.stringify(rowC && btns(rowC)));
    ok(rowA && btns(rowA).includes("승인") && btns(rowA).includes("안 올림") && !walk(rowA).some((x) => x.attrs["data-needs-rewrite"]), "새 형식 A 줄: 승인·안 올림 버튼 · 이유 줄 없음");
    const ecB = render(vBlocked);
    const carryEl = walk(ecB).find((x) => x.attrs["data-cands-carry"] === "1");
    ok(carryEl && /3건/.test(carryEl.textContent) && /사라진 게 아니고/.test(carryEl.textContent) && !walk(ecB).some((x) => x.attrs["data-cands-box"]), "조정이 막힌 차례 카드: '옮기는 중 3건 — 사라진 게 아님' 줄(후보 상자 없이도 보임)");
    ok(!walk(ec).some((x) => x.attrs["data-cands-carry"]), "옮길 것이 없으면 그 줄 없음");
    ok(carryEl && /옮기기가 끝나면/.test(carryEl.textContent) && !/다음 화면 갱신/.test(carryEl.textContent), "[검증 1판 보완] 표시 시점을 약속하지 않고 '옮기기가 끝나면'으로 안내");
    // (다-2) [D-2026-12-15-rule-said-date] 하신 말을 단 후보의 날짜 = 그 말을 하신 날 — 수칙서를 승인해 대기 후보가 새 수칙서로 옮겨져도 그대로
    //  (사용자 실보고 2026-12-15: 10월 말 · 11월에 하신 말이 모두 '12/14 대화에서 하신 말을 분류 담당이 판정 경계로 고르고…'로 보였다 — 12/14 는 수칙서 초안을 승인한 날)
    {
      const P2 = project("said"), UWt = require(path.join(T_HOME, "user-words.js")), key = CL.wsKeyFor(P2.ws), crypto = require("crypto");
      const dAgo = (n) => new Date(Date.now() - n * 864e5), md = (d) => (d.getMonth() + 1) + "/" + d.getDate();
      const D1 = dAgo(20), D2 = dAgo(10), D3 = dAgo(9), D4 = dAgo(30);
      const word = (o) => JSON.stringify(Object.assign({ type: "word", repoKey: P2.rk }, o));
      fs.mkdirSync(path.dirname(UWt.userWordsFileFor(P2.ws)), { recursive: true });
      fs.writeFileSync(UWt.userWordsFileFor(P2.ws), [
        word({ id: "p-" + crypto.createHash("sha1").update(key + "|prompt|a1").digest("hex").slice(0, 16), source: "prompt", turnAnchor: "a1", ts: D1.toISOString() }),
        word({ id: "c-2", source: "choice", turnAnchor: "a2", ts: D3.toISOString(), answeredAt: D2.toISOString() }),
        word({ id: "c-3", source: "choice", turnAnchor: "a3", ts: D2.toISOString(), answeredAt: D2.toISOString() }),
        word({ id: "c-4", source: "choice", turnAnchor: "a3", ts: D3.toISOString(), answeredAt: D3.toISOString() }),
        word({ id: "p-w4", source: "prompt", turnAnchor: "a4", ts: D4.toISOString() }),
      ].join("\n") + "\n");
      const cand = (k, rule, o) => Object.assign({ candidateId: CL.envelopeCandidateId("user-constraint", "said|" + k), envelopeHash: P2.H1, status: "proposed", kind: "user-constraint", repoKey: P2.rk, title: "하신 말 " + k, why: "", axis: "alwaysBlocker", submitted: true, fmt: CL.RULE_FMT, rule, bounds: "b", ts: dAgo(5).toISOString() }, o);
      CL.appendEnvelopeCandidates(P2.ws, [
        cand("입력란", "구현 담당은 입력란 규칙을 지킨다", { quoteSource: "earlier-prompt", quoteFromAnchor: "a1", fromResult: "r1" }),
        cand("질문창", "구현 담당은 질문 창 규칙을 지킨다", { quoteSource: "earlier-choice", quoteFromAnchor: "a2" }),
        cand("여러날", "구현 담당은 여러 날 규칙을 지킨다", { quoteSource: "earlier-choice", quoteFromAnchor: "a3" }),
        cand("분류", "구현 담당은 분류 규칙을 지킨다", { origin: "classifier", wordId: "p-w4" }),
        cand("없음", "구현 담당은 장부에 없는 규칙을 지킨다", { quoteSource: "earlier-prompt", quoteFromAnchor: "a9" }),
      ]);
      const H2b = writeEnv(P2.ws, ["사용자가 승인한 새 수칙 — 예: 하나 올림"]); CL.setEnvelopeHashAllSlots(P2.ws, H2b); CL.reconcileMemoryCandidates(P2.ws, P2.ws, H2b); // 승인 → 대기 후보를 새 수칙서로 옮김
      const ecs = render(X.__ev(P2.ws)), today = md(new Date());
      const headOf = (rule) => { const row = ecs.children.find((r) => walk(r).some((x) => String(x.textContent || "").includes(rule))); const h = row && walk(row).find((x) => /하신 말을/.test(String(x.textContent || ""))); return h ? String(h.textContent) : "(줄 없음)"; };
      const hs = { 입력란: headOf("입력란 규칙"), 질문창: headOf("질문 창 규칙"), 여러날: headOf("여러 날 규칙"), 분류: headOf("분류 규칙"), 없음: headOf("장부에 없는 규칙") };
      ok(hs.입력란.startsWith(md(D1) + " 대화에서 하신 말을 분류 담당이 판정 경계로 고르고"), "★입력란에서 하신 말 = 보낸 날로 표시(승인해도 그대로) " + hs.입력란);
      ok(hs.질문창.startsWith(md(D2) + " 대화에서"), "★질문 창에서 답하신 말 = 답한 날로 표시 " + hs.질문창);
      ok(hs.분류.startsWith(md(D4) + " 대화에서"), "분류 담당이 고른 말 = 그 말을 보낸 날 " + hs.분류);
      ok(hs.여러날.startsWith("대화에서") && hs.없음.startsWith("대화에서"), "★하신 날을 하루로 정할 수 없거나 장부에 없으면 날짜를 지어내지 않고 빼고 말함 " + JSON.stringify([hs.여러날, hs.없음]));
      ok(!Object.values(hs).some((h) => h.startsWith(today + " ")), "승인한 날(오늘)을 하신 날로 쓰지 않음");
    }
    // (라) 이 창이 이전 판으로 돌아 조정 쓰기가 막힌 경우 — 옮기기가 저절로 풀리지 않으니 까닭(다시 로드)을 알림 · 마지막에 둔다(설치본 파일을 바꿔 이후 판 어긋남이 남음)
    const PS = project("stale");
    const H2s = writeEnv(PS.ws, ["사용자가 승인한 새 수칙 — 예: 하나 올림"]);
    CL.setEnvelopeHashAllSlots(PS.ws, H2s);
    fs.appendFileSync(path.join(T_HOME, "contract-lib.js"), "\n// 설치본이 바뀐 상황 흉내(이 창은 이전 판을 읽고 있음)\n");
    const vS = X.__ev(PS.ws);
    ok(vS && !vS.cands && vS.candsCarry === 3 && vS.candsCarryWhy === "stale", "이전 판 창=조정 쓰기 차단 → 못 옮긴 수 3 · 까닭 stale " + JSON.stringify(vS && { carry: vS.candsCarry, why: vS.candsCarryWhy }));
    const ecS = render(vS);
    const carryS = walk(ecS).find((x) => x.attrs["data-cands-carry"] === "1");
    ok(carryS && /창을 다시 로드하면/.test(carryS.textContent) && /사라진 게 아니고/.test(carryS.textContent), "그 경우 카드 문구=창을 다시 로드하면 옮겨짐");
  }
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
