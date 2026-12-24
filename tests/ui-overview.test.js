// 화면 개편 묶음 2·3(메뉴·상단·개요 — docs/UI-REDESIGN-2026-11-07.md) — 계산 함수와 웹뷰 함수를 빌드 산출물에서 직접 불러 실제로 실행한다.
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
const UR = require(path.join(ROOT, "out", "ui-recent.js"));
const US = require(path.join(ROOT, "out", "ui-shell.js"));
const UI = require(path.join(ROOT, "out", "ui-instr.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const outExt = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); });

const normWs = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const now = Date.parse("2026-11-07T12:00:00Z");
const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
const line = (o) => JSON.stringify(o);

console.log("[1] 지난 검증 기록 계산 — 검증 장부 × 지적 계보 장부");
{
  const ws = "D:\\work\\proj";
  const rows = [
    line({ ts: iso(50), workspace: "d:/work/proj", outcome: "accepted", verdict: "fail", campaignId: "c1", verifyRound: 1, budget: 5 }),
    line({ ts: iso(40), workspace: "D:\\work\\proj\\", outcome: "accepted", verdict: "fail", campaignId: "c1", verifyRound: 2, budget: 5 }),
    line({ ts: iso(35), workspace: "d:/other", outcome: "accepted", verdict: "pass", campaignId: "x", verifyRound: 1 }),
    line({ ts: iso(30), workspace: "d:/work/proj", outcome: "run-error", verdict: "fail", campaignId: "c1", verifyRound: 3 }),
    "{깨진 줄",
    line({ ts: iso(20), workspace: "d:/work/proj", verdict: "pass-notes", machineEffective: "fail", campaignId: "c2", verifyRound: 1, budget: 0 }),
    line({ ts: iso(10), workspace: "d:/work/proj", outcome: "accepted", verdict: "pass", campaignId: "c1", verifyRound: 3, budget: 5 }),
    line({ ts: iso(-60), workspace: "d:/work/proj", outcome: "accepted", verdict: "pass", campaignId: "c9", verifyRound: 1 }),
    line({ ts: iso(5), workspace: "d:/work/proj", outcome: "accepted", verdict: "weird", campaignId: "c3", verifyRound: 1 }),
  ].join("\n");
  const findings = [
    { type: "finding", findingId: "f-a", campaignId: "c1", round: 1, tag: "보완", title: "문구가 어긋남" },
    { type: "finding", findingId: "f-b", campaignId: "c1", round: 1, tag: "blocker", title: "설정이 사라짐" },
    { type: "occurrence", findingId: "f-b", campaignId: "c1", round: 2, effectiveTag: "blocker" },
    { type: "finding", findingId: "f-c", campaignId: "c2", round: 1, tag: "백로그", title: "범위 밖 제안" },
    { type: "finding", findingId: "f-d", campaignId: "c2", round: 1, tag: "주의", title: "키가 기록에 남음" },
    { type: "close", findingId: "f-b", campaignId: "c1", round: 3 },
  ];
  const r = UR.recentVerifs(rows, findings, ws, normWs, now, 30);
  ok(r.rows.length === 5, `이 폴더·정상 판정·현재 이전 기록만 5건(다른 폴더·실행 실패·미래 시각·깨진 줄 제외) — ${r.rows.length}`);
  ok(r.rows.map((x) => x.ts).every((t, i, a) => i === 0 || t >= a[i - 1]), "오래된 것 → 최근 것 순");
  const [r1, r2, r3, r4, r5] = r.rows;
  ok(r1.verdict === "fail" && r1.title === "설정이 사라짐" && r1.findings === 2 && r1.blockers === 1, "1회차: 막는 지적 제목이 먼저 · 지적 2 · 막음 1");
  ok(r2.verdict === "fail" && r2.title === "설정이 사라짐" && r2.findings === 1 && r2.blockers === 1, "2회차: 앞 회차 지적이 다시 나온 것도 세고 제목은 처음 기록에서");
  ok(r3.verdict === "fail" && r3.title === "키가 기록에 남음" && r3.findings === 2 && r3.blockers === 0 && r3.budget === 0, "기계 판독 정정(실효 판정)이 우선 · 막음 없으면 주의 > 보완 > 백로그 순 · 상한 0(무제한) 보존");
  ok(r4.verdict === "pass" && r4.title === "" && r4.findings === 0 && r4.round === 3, "지적 없는 통과는 제목 비움(종결 기록은 지적으로 세지 않음)");
  ok(r5.verdict === null, "모르는 판정은 '표지 없음'");
  ok(JSON.stringify(r.counts) === JSON.stringify({ pass: 1, notes: 0, hold: 0, fail: 3, none: 1 }), "합계가 줄과 같음 " + JSON.stringify(r.counts));
  ok(UR.recentVerifs(rows, findings, null, normWs, now).rows.length === 0, "폴더 없는 창은 아무 기록도 보이지 않음");
  // 고치다 만 지적을 새 제목으로 다시 냄(prevId 만 인용) — 장부 작성부는 새 지적+앞 지적의 계보 줄을 함께 쓴다(bridge/codex-bridge.js 의 occurrence 기록)
  const lin = [
    line({ ts: iso(9), workspace: "d:/work/proj", verdict: "fail", campaignId: "cL", verifyRound: 1 }),
    line({ ts: iso(8), workspace: "d:/work/proj", verdict: "fail", campaignId: "cL", verifyRound: 2 }),
    line({ ts: iso(7), workspace: "d:/work/proj", verdict: "fail", campaignId: "cL", verifyRound: 3 }),
  ].join("\n");
  const linF = [
    { type: "finding", findingId: "f-root", campaignId: "cL", round: 1, tag: "blocker", title: "뿌리 지적" },
    { type: "finding", findingId: "f-kid", campaignId: "cL", round: 2, tag: "blocker", prevId: "f-root", title: "다시 쓴 지적" },
    { type: "occurrence", findingId: "f-root", prevId: "f-root", subjectId: "f-root", subjectIds: ["f-root"], campaignId: "cL", round: 2, effectiveTag: "blocker" },
    { type: "finding", findingId: "f-new", campaignId: "cL", round: 3, tag: "보완", title: "새 보완" },
    { type: "occurrence", findingId: "f-root", prevId: "f-kid", subjectId: "f-kid", subjectIds: ["f-kid", "f-root"], campaignId: "cL", round: 3, effectiveTag: "blocker" },
  ];
  const rl = UR.recentVerifs(lin, linF, ws, normWs, now, 30).rows;
  ok(rl[1].findings === 1 && rl[1].blockers === 1 && rl[1].title === "다시 쓴 지적", "미완 수정(새 제목)=한 건 — 새 지적과 계보 줄을 두 번 세지 않음 " + JSON.stringify(rl[1]));
  ok(rl[2].findings === 3 && rl[2].blockers === 2 && rl[2].title === "다시 쓴 지적", "한 줄에 여러 지적이 인용되면 각각 셈(subjectIds) · 막는 지적 제목 먼저 " + JSON.stringify(rl[2]));
  // 한 줄에 묶인 지적들의 등급 — 그 줄의 effectiveTag 는 첫 인용 대상(subjectId)의 것뿐(작성부 occAdd 가 첫 레코드를 보존) · 나머지는 지적마다 이력으로
  const two = [1, 2, 3].map((n) => line({ ts: iso(20 - n), workspace: "d:/work/proj", verdict: "fail", campaignId: "cM", verifyRound: n })).join("\n");
  const baseM = [
    { type: "finding", findingId: "f-a", campaignId: "cM", round: 1, tag: "blocker", title: "원 지적 A" },
    { type: "finding", findingId: "f-b", campaignId: "cM", round: 2, tag: "blocker", prevId: "f-a", title: "자식 지적 B" },
    { type: "occurrence", findingId: "f-a", subjectId: "f-a", subjectIds: ["f-a"], campaignId: "cM", round: 2, effectiveTag: "blocker" },
    { type: "close", findingId: "f-a", campaignId: "cM", round: 3, closeReason: "reclassified" },
  ];
  const ordA = UR.recentVerifs(two, baseM.concat([{ type: "occurrence", findingId: "f-a", subjectId: "f-a", subjectIds: ["f-a", "f-b"], campaignId: "cM", round: 3, effectiveTag: "보완" }]), ws, normWs, now, 30).rows[2];
  const ordB = UR.recentVerifs(two, baseM.concat([{ type: "occurrence", findingId: "f-a", subjectId: "f-b", subjectIds: ["f-b", "f-a"], campaignId: "cM", round: 3, effectiveTag: "blocker" }]), ws, normWs, now, 30).rows[2];
  ok(ordA.findings === 2 && ordA.blockers === 1 && ordA.title === "자식 지적 B" && !ordA.tagsUncertain, "원 지적=보완 재분류가 먼저 묶여도 막는 지적 1건·그 제목 " + JSON.stringify(ordA));
  ok(ordB.findings === 2 && ordB.blockers === 1 && ordB.title === "자식 지적 B" && !ordB.tagsUncertain, "막는 지적이 먼저 묶여도 재분류된 원 지적은 막는 지적이 아님 " + JSON.stringify(ordB));
  const unk = UR.recentVerifs(two, [
    { type: "finding", findingId: "f-c", campaignId: "cM", round: 1, tag: "보완", title: "보완 지적" },
    { type: "finding", findingId: "f-d", campaignId: "cM", round: 1, tag: "blocker", title: "막는 지적" },
    { type: "occurrence", findingId: "f-d", subjectId: "f-d", subjectIds: ["f-d", "f-c"], campaignId: "cM", round: 2, effectiveTag: "blocker" },
    { type: "close", findingId: "f-c", campaignId: "cM", round: 2, closeReason: "reclassified" },
  ], ws, normWs, now, 30).rows[1];
  ok(unk.findings === 2 && unk.blockers === 1 && unk.tagsUncertain === true, "막는 지적이 아니던 지적이 재분류됐는데 새 등급 기록이 없으면 '모름'으로 둠(지어내지 않음) " + JSON.stringify(unk));
  // 미완 수정의 계보 줄(대상=원 지적 · effectiveTag=새 지적 등급)은 원 지적의 등급 이력이 아님 — 다음 회차에 둘을 다시 인용해도 제출 순서와 무관
  const three = [1, 2, 3].map((n) => line({ ts: iso(30 - n), workspace: "d:/work/proj", verdict: "fail", campaignId: "cN", verifyRound: n })).join("\n");
  const baseN = [
    { type: "finding", findingId: "f-a", campaignId: "cN", round: 1, tag: "blocker", title: "막는 지적 A" },
    { type: "finding", findingId: "f-b", campaignId: "cN", round: 2, tag: "보완", prevId: "f-a", title: "보완 지적 B" },
    { type: "finding", findingId: "f-c", campaignId: "cN", round: 2, tag: "blocker", title: "따로 막는 지적 C" },
    { type: "occurrence", findingId: "f-a", prevId: "f-a", subjectId: "f-a", subjectIds: ["f-a"], campaignId: "cN", round: 2, effectiveTag: "보완" },
  ];
  const linBA = UR.recentVerifs(three, baseN.concat([{ type: "occurrence", findingId: "f-a", prevId: "f-a", subjectId: "f-b", subjectIds: ["f-b", "f-a"], campaignId: "cN", round: 3, effectiveTag: "보완" }]), ws, normWs, now, 30).rows;
  const linAB = UR.recentVerifs(three, baseN.concat([{ type: "occurrence", findingId: "f-a", prevId: "f-a", subjectId: "f-a", subjectIds: ["f-a", "f-b"], campaignId: "cN", round: 3, effectiveTag: "blocker" }]), ws, normWs, now, 30).rows;
  ok(linBA[1].findings === 2 && linBA[1].blockers === 1 && linBA[1].title === "따로 막는 지적 C", "계보 줄이 있는 회차=새 지적 B(보완)+C(막음) " + JSON.stringify(linBA[1]));
  ok(linBA[2].findings === 2 && linBA[2].blockers === 1 && linBA[2].title === "막는 지적 A" && !linBA[2].tagsUncertain, "B→A 순으로 다시 인용돼도 원 지적 A 는 막는 지적 그대로 " + JSON.stringify(linBA[2]));
  ok(linAB[2].findings === 2 && linAB[2].blockers === 1 && linAB[2].title === "막는 지적 A" && !linAB[2].tagsUncertain, "A→B 순도 같은 결과 " + JSON.stringify(linAB[2]));
  const many = Array.from({ length: 45 }, (_, i) => line({ ts: iso(100 - i), workspace: ws, verdict: "pass", campaignId: "m" + i, verifyRound: 1 })).join("\n");
  const rm = UR.recentVerifs(many, [], ws, normWs, now, 30);
  ok(rm.rows.length === 30 && rm.rows[29].ts === now - 56 * 60000, "최근 30건만(가장 최근 것이 끝)");
}

// ── 웹뷰 함수 실행용 작은 화면 대역 ──
function mkEl(tag) {
  const e = {
    tagName: String(tag).toUpperCase(), className: "", style: {}, children: [], attrs: {}, listeners: {}, parentNode: null, _text: "", _html: null, id: "", type: "", title: "",
    get childNodes() { return this.children; },
    get firstChild() { return this.children[0] || null; },
    get nextSibling() { if (!this.parentNode) return null; const s = this.parentNode.children; return s[s.indexOf(this) + 1] || null; },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); },
    set innerHTML(v) { this._html = String(v); },
    get innerHTML() { return this._html || ""; },
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; },
    insertBefore(c, ref) { if (c.parentNode) c.parentNode.removeChild(c); const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); c.parentNode = this; return c; },
    replaceChildren(...k) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ""; k.forEach((c) => this.appendChild(c)); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    click() { (this.listeners.click || []).forEach((f) => f()); },
    get classList() { const self = this; return { contains: (c) => self.className.split(/\s+/).includes(c), add: (c) => { if (!self.classList.contains(c)) self.className = (self.className + " " + c).trim(); }, remove: (c) => { self.className = self.className.split(/\s+/).filter((x) => x !== c).join(" "); }, toggle: (c, on) => { (on ? self.classList.add : self.classList.remove)(c); } }; },
  };
  return e;
}
const all = (e, out = []) => { out.push(e); e.children.forEach((c) => all(c, out)); return out; };
function stage(lang) {
  const byId = {};
  const mk = (id, tag = "div", parent) => { const e = mkEl(tag); e.id = id; byId[id] = e; if (parent) parent.appendChild(e); return e; };
  const main = mk("shell", "main");
  mk("instrAlerts", "div", main); mk("integrityBanner", "div", main); mk("bridgeStaleBanner", "div", main); mk("bannerHome", "span", main);
  byId.instrAlerts.style.display = "none"; byId.integrityBanner.style.display = "none"; byId.bridgeStaleBanner.style.display = "none";
  const ov = mk("tab-overview", "div", main); ov.className = "tab-panel active";
  ["ovHeadline", "ovSubline", "ovVerify", "ovDecide"].forEach((id) => mk(id, "div", ov));
  const sec = mk("ovCardsSec", "section", ov); mk("ovActionEmpty", "div", sec); mk("ovActionList", "div", sec);
  ["ovNow", "ovPast", "ovRecent", "ovMapRow", "ovMap", "ovRulesSum", "ovMemSum", "ovBacklogSum", "movedRulesSum", "movedRulesList", "ovMemory", "ovRecentAll", "ovBacklogRow"].forEach((id) => mk(id, "div", ov));
  const bar = mk("ovMapBar", "span", ov); bar.appendChild(mkEl("i"));
  mk("movedRulesFold", "details", ov);
  ["ovNavBadge", "vNavBadge", "scNavBadge", "tbWs", "ovMode", "tbChipTrack", "tbChipVm", "tbChip"].forEach((id) => mk(id, "span", main));
  const T = (ko, en) => (lang === "en" ? en : ko);
  const b3 = outExt.indexOf("function decideActs(d){"), e3 = outExt.indexOf("function renderOverview(d){", b3), s3 = outExt.indexOf("function scoutStop9(d){"), st9 = outExt.slice(s3, outExt.indexOf("function when9(iso){", s3)); // 정찰 멈춤 판정은 정찰 탭과 같은 함수
  const { decideActs, rulePendingOf } = new Function("T", st9 + outExt.slice(b3, e3) + "\nreturn { decideActs, rulePendingOf };")(T); // 제안 대기 한 출처(합산 함수 바로 뒤 · 같은 범위)
  const lv = outExt.slice(outExt.indexOf("function lblVM(vm){"), outExt.indexOf("\n", outExt.indexOf("function lblVM(vm){")));
  const lblVM = new Function("T", lv + "\nreturn lblVM;")(T);
  const moves = [];
  Object.assign(global, {
    instrWhen: UI.instrWhen, instrLine: UI.instrLine, instrCardText: UI.instrCardText, vGoInstr: (c, isNow) => moves.push(["instr", c, isNow]), vscode: { postMessage: (m) => moves.push(["post", m]) },
    T, lblVM, decideActs, rulePendingOf, $: (id) => byId[id] || null,
    el: (tag, cls, text) => { const e = mkEl(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; },
    gotoEl: (t) => moves.push(["goto", t && t.id]), flashNode: (t) => moves.push(["flash", t && t.id]), markAttn() {}, attnUntil: 0, ATTN_MS: 6000,
    document: { createElement: mkEl, querySelector: (q) => (q[0] === "#" ? byId[q.slice(1)] || null : null), querySelectorAll: () => [] },
  });
  return { byId, moves };
}
const R0 = { rows: [], counts: { pass: 0, notes: 0, hold: 0, fail: 0, none: 0 } };
const base = (o) => Object.assign({ contract: { harnessMode: "claude-codex", verifyMode: "always", verifyBudget: 5, scoutMode: "off" }, live: null, integrity: [], backlog: null, recentVerifs: R0, decisions: null, envelope: null, enrich: null, usedMemory: null, rulesFlow: null, mapCurrent: null }, o || {});
const txt = (e) => e.textContent;

console.log("[2] 맨 위 한 줄 — 지금 상태(지난 기록과 분리)");
{
  let s = stage("ko");
  const rv = { rows: [{ ts: Date.now() - 3 * 60000, verdict: "fail", round: 1, budget: 5, title: "옛 실패", findings: 1, blockers: 1 }], counts: { pass: 0, notes: 0, hold: 0, fail: 1, none: 0 } };
  US.renderOverviewV2(base({ recentVerifs: rv }));
  ok(txt(s.byId.ovHeadline) === "지금 조치할 것이 없어요" && txt(s.byId.ovSubline) === "마지막 검증은 3분 전에 끝났어요.", "평상시: 지난 실패가 있어도 맨 위는 지금 조치할 것만(설계 §3-3)");
  ok(s.byId.ovCardsSec.style.display === "none", "정할 것·경보가 없으면 카드 칸은 자리를 차지하지 않음");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: { harnessMode: "claude-codex", verifyMode: "off", verifyBudget: 5 } }));
  ok(txt(s.byId.ovHeadline) === "검증이 꺼져 있어요" && /검증 없이 돌아가요/.test(txt(s.byId.ovSubline)), "검증 꺼짐");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: { harnessMode: "claude-codex", verifyMode: "off", verifyBudget: 5 }, live: { key: "codex-gen", round: 2 } }));
  ok(txt(s.byId.ovHeadline) === "지금 조치할 것이 없어요" && txt(s.byId.ovSubline) === "Codex가 검증하고 있어요 · 회차 2/5" && s.byId.ovSubline.className === "ovsub prog", "진행 표시는 검증 꺼짐 설정보다 먼저(파란 줄)");
  ok(txt(s.byId.vNavBadge) === "회차 2/5" && s.byId.vNavBadge.style.display === "", "메뉴 배지=회차 N/상한");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: { harnessMode: "codex-codex", verifyMode: "always", codexVerifyMode: "always", verifyBudget: 5, codexVerifyBudget: 0 }, live: { key: "codex-gen", round: 3 } }));
  ok(txt(s.byId.ovSubline) === "Codex가 검증하고 있어요 · 회차 3" && txt(s.byId.vNavBadge) === "회차 3", "무제한(0)이면 분모 생략 · Codex↔Codex 는 그 칸의 상한");
  // 확장이 넘겨주는 진행 상태에는 끝남·판단 대기·상한 마감·미완도 있다(computeLiveStage) — 일이 돌 때만 파란 '진행 중'
  for (const [key, want, cls] of [["done", "아직 검증 기록이 없어요.", "ovsub"], ["held", "검증 상한에 닿아 사용자 판단을 기다려요 · 회차 5/5", "ovsub"], ["cap-settled", "검증 상한에 닿아 자동 정리로 마쳤어요(통과 아님) · 회차 5/5", "ovsub"], ["incomplete", "검증이 끝나지 않았어요(검증 미완) · 회차 5/5", "ovsub bad"], ["claude", "구현 담당이 작업하고 있어요 · 회차 5/5", "ovsub prog"], ["rejudge", "검증 답을 반영하고 있어요 · 회차 5/5", "ovsub prog"], ["codex-req", "Codex가 검증하고 있어요 · 회차 5/5", "ovsub prog"]]) {
    const s9 = stage("ko");
    US.renderOverviewV2(base({ live: { key, round: 5, label: "라벨" } }));
    ok(txt(s9.byId.ovSubline) === want && s9.byId.ovSubline.className === cls, "진행 상태 '" + key + "' → " + txt(s9.byId.ovSubline) + " (" + s9.byId.ovSubline.className + ")");
  }
  { const s9 = stage("ko"); US.renderOverviewV2(base({ live: { key: "done", round: 3 } })); ok(s9.byId.vNavBadge.style.display === "none" && txt(s9.byId.ovVerify) === "대기 · 모든 턴", "끝난 검증에는 회차 배지를 붙이지 않고 대기로 봄"); }
  { const s9 = stage("ko"); US.renderOverviewV2(base({ contract: { harnessMode: "claude-codex", verifyMode: "off", verifyBudget: 5 }, live: { key: "held", round: 5 } })); ok(txt(s9.byId.ovHeadline) === "검증이 꺼져 있어요" && /판단을 기다려요/.test(txt(s9.byId.ovSubline)), "검증 꺼짐+판단 대기=꺼짐 제목에 그 상태 줄"); }
  s = stage("ko");
  US.renderOverviewV2(base({ live: { key: "selecting", round: 0 } }));
  ok(/수칙 고르는 중$/.test(txt(s.byId.ovSubline)) && txt(s.byId.vNavBadge) === "선별", "회차 예약 전 단계는 회차를 쓰지 않음");
  s = stage("ko");
  US.renderOverviewV2(base({ live: { key: "claude", round: 0 }, liveRounds: { basis: { saidAt: 1, used: 0, cap: 5 } } }));
  ok(txt(s.byId.vNavBadge) === "회차 0/5", "★새 말로 다시 세기 시작했으면 메뉴 배지도 0/5(종전 '준비'만으로는 알 수 없었음 · D-2026-12-15-live-count-basis)");
  s = stage("ko");
  US.renderOverviewV2(base({ live: { key: "codex-gen", round: 2 }, liveRounds: { cap: 3, basis: { saidAt: 1, used: 2, cap: 3 } } }));
  ok(txt(s.byId.vNavBadge) === "회차 2/3" && /회차 2\/3$/.test(txt(s.byId.ovSubline)), "★검증 도중 설정의 상한을 3에서 5로 바꿔도 도는 회차의 분모는 그 지시의 3(검증 화면과 같음 · 검증 2회차) " + txt(s.byId.ovSubline));
}

console.log("[3] 정할 것 카드 — 합계와 같은 목록 · 경보 띠는 카드 칸 맨 위로");
{
  const s = stage("ko");
  const d = base({ decisions: { open: 2, items: [] }, envelope: { cands: [{ status: "proposed" }] }, integrity: [{ ack: false, severity: "warning", kind: "brain-drift" }], backlog: { caution: 25, cautionDue: 0, backlog: 100 } });
  US.renderOverviewV2(d);
  ok(txt(s.byId.ovHeadline) === "정할 것이 4건 있어요" && txt(s.byId.ovNavBadge) === "4" && txt(s.byId.ovDecide) === "4", "합계=결정 2+수칙 후보 1+미확인 경보 1");
  const cards = s.byId.ovActionList.children.filter((c) => c.tagName === "ARTICLE");
  ok(cards.length === 2, "카드 2장 — 경보는 카드로 다시 그리지 않음(경보 띠가 그 자리) " + cards.length);
  const titles = cards.map((c) => c.children[1].children[0].textContent);
  ok(titles.includes("결정 장부 · 2건") && titles.some((x) => /^수칙서 후보/.test(x)), "카드 제목=합산 항목 이름(여러 건이면 건수) " + titles.join(" | "));
  ok(cards.every((c) => /^ovcard act$/.test(c.className)), "사용자가 정할 일=주황 카드");
  const relax = s.byId.ovActionList.children.find((c) => c.className === "ovrelax");
  ok(relax && /보관함 판단 대기 25건/.test(txt(relax)), "기한 없는 보관함=합계 밖 '여유' 줄");
  // 보관함에서 분류를 골라 두어 '여유' 묶음이 가려져 있음 → 그 단추를 누를 때만 전체 보기로 되돌리고 그 자리로 감(검증 1 · 2회차)
  let shown = 0; s.byId.backlogSec = Object.assign(mkEl("details"), { id: "backlogSec", __blAll: () => { shown++; const g = mkEl("div"); g.id = "blGroupLater"; s.byId.blGroupLater = g; } });
  cards[0].children[2].children[0].click(); const other = shown; s.moves.length = 0; relax.click();
  ok(other === 0 && shown === 1 && JSON.stringify(s.moves[0]) === JSON.stringify(["goto", "blGroupLater"]), "★가려진 묶음으로 가는 단추만 분류를 되돌림 · 다른 카드는 고른 분류 그대로 " + JSON.stringify([other, shown, s.moves]));
  s.byId.integrityBanner.style.display = "";
  US.placeAlertBanners();
  ok(s.byId.ovCardsSec.children.map((c) => c.id).join() === "ovActionEmpty,instrAlerts,integrityBanner,bridgeStaleBanner,ovActionList", "개요에서는 끝난 실패 카드 · 경보 띠 두 개가 제목 아래 카드 칸 맨 위(카드 목록 앞) " + s.byId.ovCardsSec.children.map((c) => c.id).join());
  s.byId["tab-overview"].className = "tab-panel";
  US.placeAlertBanners();
  const main = s.byId.shell.children;
  ok(main.indexOf(s.byId.instrAlerts) === 0 && main.indexOf(s.byId.integrityBanner) === 1 && main.indexOf(s.byId.bridgeStaleBanner) === 2 && main.indexOf(s.byId.bannerHome) === 3, "다른 화면에서는 원래 자리(본문 맨 위·원래 순서)");
  s.byId["tab-overview"].className = "tab-panel active";
  US.placeAlertBanners();
  ok(s.byId.ovCardsSec.style.display === "", "경보 띠만 있어도 카드 칸이 보임");
  // 진행 중 안내(합계 밖)
  const s2 = stage("ko");
  US.renderOverviewV2(base({ integrity: [{ ack: false, severity: "info", kind: "enrich-parked", pending: "running" }] }));
  const pc = s2.byId.ovActionList.children.find((c) => c.attrs["data-enrich-pending"]);
  ok(pc && pc.attrs["data-enrich-pending"] === "running" && /ovcard prog/.test(pc.className) && txt(s2.byId.ovDecide) === "0" && txt(s2.byId.ovHeadline) === "지금 조치할 것이 없어요", "자동 보강 다시 시도 중=파란 안내 카드 · 합계 0");
  // 카드 이동 — 대상 자리로
  const s3 = stage("ko");
  US.renderOverviewV2(base({ decisions: { open: 1, items: [] } }));
  const dsec = mkEl("div"); dsec.id = "decisionsSec"; s3.byId.decisionsSec = dsec;
  s3.byId.ovActionList.children[0].children[2].children[0].click();
  ok(s3.moves.some((m) => m[0] === "goto" && m[1] === "decisionsSec"), "카드 '이동'=그 자리로(결정 장부)");
}

console.log("[4] 검증 칸 — 지금 지시(회차 흐름) · 지난 지시 3줄 · 끝난 실패 카드(시안 2026-11-21 · D-2026-12-22-instruction-end)");
{
  const flow = (...v) => v.map((x, i) => ({ no: i + 1, verdict: x }));
  const I = (o) => Object.assign({ campaignId: "cl:s:2026-12-22T01:00:00.000Z", state: "pass", startedAt: Date.now() - 3600000, at: Date.now() - 10 * 60000, used: 3, cap: 5, flow: flow("fail", "pass-notes", "pass"), next: null, runRound: null, last: "pass", lastRound: 3, reverified: false, open: false }, o || {});
  const V = (o) => Object.assign({ now: I(), nowIsCurrent: true, working: false, past: [], cards: [] }, o || {});
  let s = stage("ko");
  const pastTs = new Date(); pastTs.setDate(pastTs.getDate() - 1); pastTs.setHours(23, 10, 0, 0);
  US.renderOverviewV2(base({ instr: V({ past: [I({ campaignId: "cl:s:p1", state: "fail-cap", used: 5, at: pastTs.getTime(), open: true, last: "fail" }), I({ campaignId: "cl:s:p2", used: 2 })] }) }));
  const box = s.byId.ovNow, cls = (e, c) => all(e).filter((x) => x.classList.contains(c));
  ok(txt(cls(box, "onk")[0]) === "지금 지시" && txt(cls(box, "onh")[0]) === "통과로 끝남 · 3회 사용(상한 5) · 10분 전" && cls(box, "it")[0].className === "it ok", "위 상자=지금 지시 · 끝 상태 · 쓴 회차와 상한 · 언제 " + txt(cls(box, "onh")[0]));
  ok(txt(cls(box, "onflow")[0]) === "1회 실패→2회 보완→3회 통과" && cls(box, "ovchip").map((x) => x.className).join() === "ovchip fail,ovchip notes,ovchip pass", "회차 흐름 칩=실제 판정 " + txt(cls(box, "onflow")[0]));
  const rows = s.byId.ovRecent.children;
  ok(s.byId.ovPast.style.display === "" && rows.length === 2 && rows[0].children.map(txt).join("|") === "실패로 끝남 · 5회 다 씀 · 확인 전|어제 23:10|›" && /^통과로 끝남 · 2회\|/.test(rows[1].children.map(txt).join("|")), "아래 상자=지난 지시마다 한 줄 " + rows.map((r) => r.children.map(txt).join("|")).join(" / "));
  all(box).find((x) => x.tagName === "BUTTON").click(); rows[0].click();
  ok(JSON.stringify(s.moves) === JSON.stringify([["instr", "cl:s:2026-12-22T01:00:00.000Z", true], ["instr", "cl:s:p1", false]]), "'이동'=지금 지시 · 줄=그 지난 지시의 회차별 결과 " + JSON.stringify(s.moves));
  s = stage("ko"); US.renderOverviewV2(base({ instr: V({ now: I({ state: "working", used: 2, flow: flow("fail", "pass-notes"), next: 3 }) }) }));
  ok(txt(cls(s.byId.ovNow, "onflow")[0]) === "1회 실패→2회 보완→3회 준비 중" && cls(s.byId.ovNow, "wait").length === 1 && s.byId.ovPast.style.display === "none", "다음 회차 전=점선 칩 '3회 준비 중' · 지난 지시가 없으면 아래 상자 없음");
  s = stage("ko"); US.renderOverviewV2(base());
  ok(txt(s.byId.ovNow) === "아직 검증 기록이 없어요" && s.byId.ovRecent.children.length === 0, "기록 없음");
  // 끝난 실패 카드 — 구현 담당의 판단과 이유 · 확인함은 그 지시의 경고만 · 합계 1건
  s = stage("ko");
  const card = { campaignId: "cl:s:p1", sev: "error", state: "fail-cap", used: 5, cap: 5, at: pastTs.getTime(), risk: "ignore", armed: false, reason: "남은 지적은 문구 하나", ids: ["e1", "e2"], details: [], ko: "실패로 끝난 지시", en: "instruction ended in failure" };
  US.renderOverviewV2(base({ instr: V({ cards: [card] }), integrity: [{ id: "e1", kind: "verdict-nonclean", severity: "error", ack: false }, { id: "e2", kind: "verify-incomplete", severity: "error", ack: false }] }));
  const a = s.byId.instrAlerts.children[0], bt = all(a).filter((x) => x.tagName === "BUTTON");
  ok(s.byId.instrAlerts.children.length === 1 && txt(a.children[1]) === "지시가 실패로 끝났어요 · 5/5 다 씀 · 어제 23:10구현 담당 판단: 무시 가능 — 이유: 남은 지적은 문구 하나이 경고는 '확인함'을 눌러야 닫혀요 — 다른 지시가 통과해도 남아요." && txt(s.byId.ovHeadline) === "정할 것이 1건 있어요", "카드=끝난 지시 · 판단과 이유 · 닫는 길 · 경보 둘이어도 한 건 " + txt(a.children[1]) + " / " + txt(s.byId.ovHeadline));
  s.moves.length = 0; bt.forEach((b) => b.click());
  ok(bt.map(txt).join() === "이동 ›,확인함 ✓" && JSON.stringify(s.moves) === JSON.stringify([["instr", "cl:s:p1", false], ["post", { type: "ackIntegrity", ids: ["e1", "e2"] }]]), "이동=그 지시 · 확인함=그 지시의 경고만 " + JSON.stringify(s.moves));
}


console.log("[5] 이 프로젝트 — 지도·수칙·실린 기억·보관함");
{
  let s = stage("ko");
  US.renderOverviewV2(base());
  ok(s.byId.ovMapRow.style.display === "none", "2트랙=지도 줄 없음");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "on" }, mapCurrent: { source: "v2", health: { fresh: 12, total: 13 } }, enrich: { humanAction: "action" } }));
  ok(txt(s.byId.ovMap) === "자동 보강 멈춤 · 13칸 중 12칸 최신" && s.byId.ovMap.className === "ps act" && s.byId.ovMapBar.children[0].style.width === "92%" && s.byId.ovMapBar.style.visibility === "", "3트랙=지도 칸 수·최신 비율 막대 · 보강 멈춤이면 주황 글자");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "on" } }));
  ok(/^자료 없음/.test(txt(s.byId.ovMap)) && s.byId.ovMapBar.style.visibility === "hidden", "지도 자료가 없으면 막대 자리만 남김(화살표 위치 고정)");
  s = stage("ko");
  US.renderOverviewV2(base({ rulesFlow: { core: { st: "ok", count: { total: 19 } }, archive: { state: "active", count: 2 }, proposals: { pending: 1 } }, envelope: { cands: [{ kind: "user-constraint", status: "proposed" }, { kind: "user-constraint" }, { kind: "reseat" }, { kind: "curator", status: "adopted" }] }, usedMemory: { ts: new Date().toISOString(), items: [{ path: "a.ts" }], couplings: 3 }, backlog: { caution: 25, cautionDue: 2, backlog: 100 } }));
  ok(txt(s.byId.ovRulesSum) === "항상 적용 19 · 관련될 때 2 · 제안 대기 3", "수칙 요약 — [2026-11-22] 제안 대기=후보 상자의 판단 대기 전체(사용자 말 2 + 칸 다시 보기 1 · 승인 대기 1은 뺌 · 정리 담당 수 1을 쓰지 않음) " + txt(s.byId.ovRulesSum));
  ok(txt(s.byId.ovDecide) === "5" && txt(s.byId.ovNavBadge) === "5", "같은 후보 수가 '정할 것' 합계에도 그대로(판단 대기 3 + 검토 기한 보관함 2 — 한 함수 출처) " + txt(s.byId.ovDecide));
  ok(txt(s.byId.ovMemSum) === "마지막 동봉 기록 · 지도 조각 1개 · 결합 확인 3건", "실린 기억 요약 — 최근 동봉 기록이라고만 말함(마지막 검증과 같다고 단정하지 않음)");
  ok(txt(s.byId.ovBacklogSum) === "주의 25 · 백로그 100 · 검토 기한 2건" && s.byId.ovBacklogSum.className === "ps act", "보관함 요약(검토 기한이 있으면 주황)");
  ok(/마지막 동봉 기록/.test(txt(s.byId.ovMemory)) && /a\.ts/.test(txt(s.byId.ovMemory)), "펼치면 실린 기억 원문 줄");
  s = stage("ko");
  US.renderOverviewV2(base({ rulesFlow: { core: { st: "ok", count: { total: 19 } }, archive: { state: "broken", count: 0 }, proposals: { pending: 0 } } }));
  ok(/수칙 파일 확인 필요/.test(txt(s.byId.ovRulesSum)) && s.byId.ovRulesSum.className === "ps act", "보관 수칙 파일 이상=주황 안내");
}

console.log("[6] 영문 화면 · 상단 줄");
{
  const s = stage("en");
  const rows = [{ ts: Date.now() - 3 * 60000, verdict: "pass-notes", findings: 1, blockers: 0, title: "Wording drift" }];
  US.renderOverviewV2(base({ decisions: { open: 1, items: [] }, recentVerifs: { rows, counts: { pass: 0, notes: 1, hold: 0, fail: 0, none: 0 } }, contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "on" }, mapCurrent: { source: "v2", health: { fresh: 3, total: 4 } }, backlog: { caution: 2, cautionDue: 0, backlog: 1 }, usedMemory: null, rulesFlow: { core: { st: "ok", count: { total: 5 } }, archive: { state: "none" }, proposals: { pending: 0 } } }));
  US.renderShellTop({ workspace: "D:\\프로그래밍\\에이전트 활용", contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "on" } });
  const shown = all(s.byId.shell).map((e) => e._text).join(" ");
  ok(txt(s.byId.ovHeadline) === "1 thing needs your call", "영문 맨 위 줄");
  ok(!/[가-힣]/.test(shown.replace("에이전트 활용", "").replace(/D:\\[^ ]*/, "")), "영문 화면에 한글 문구 없음(폴더 이름 제외)");
  ok(txt(s.byId.tbWs) === "에이전트 활용" && s.byId.tbWs.title === "D:\\프로그래밍\\에이전트 활용" && txt(s.byId.ovMode) === "Claude ↔ Codex" && txt(s.byId.tbChipTrack) === "3-track" && txt(s.byId.tbChipVm) === "every turn verification", "상단 칩=운용·트랙·검증 시점 · 폴더 이름만(전체 경로는 풍선 글)");
  const k = stage("ko");
  US.renderShellTop({ workspace: "/home/u/proj/", contract: { harnessMode: "codex-codex", verifyMode: "always", codexVerifyMode: "off", scoutMode: "off" } });
  ok(txt(k.byId.tbWs) === "proj" && txt(k.byId.ovMode) === "Codex ↔ Codex" && txt(k.byId.tbChipTrack) === "2트랙" && txt(k.byId.tbChipVm) === "검증 꺼짐", "Codex↔Codex 는 그 칸의 검증 시점 · 끝의 / 무시");
}

console.log("[7] 웹뷰에 들어가는 함수 원문 — 이 파일의 다른 값에 기대지 않음");
{
  const script = US.overviewScript();
  ok(!/exports\.|require\(|ui_theme_1|ui_shell_1|\bVERDICT_CHIPS\b|\bUI_ICONS\b/.test(script), "모듈 값 참조 없음(웹뷰에서 그대로 돎)");
  const names = ["uiAgo", "uiGoTab", "renderShellTop", "uiVerdictChip", "renderOverviewV2", "ovHeadline", "ovCards", "syncCardsSec", "placeAlertBanners", "ovInstrRows", "renderInstrAlerts", "ovProjectRows", "ovMovedRules", "ovMemoryBody", "bindShellOnce"];
  ok(names.every((n) => script.includes("function " + n + "(")), "필요한 함수가 모두 들어감");
  const fns = new Function(script + "\nreturn { " + names.join(", ") + " };")();
  const s = stage("ko");
  fns.renderOverviewV2(base({ decisions: { open: 1, items: [] } }));
  ok(txt(s.byId.ovHeadline) === "정할 것이 1건 있어요", "원문만으로 실행해도 같은 결과");
  // 순서만 본다(뒤 묶음이 화면 하나를 더해도 깨지지 않게): 개요 함수 원문 → 다른 화면 원문 → 한 번만 거는 처리 · 테마 CSS → 골격 CSS → … → </style>
  const inOrder = (parts) => { let at = -1; for (const p of parts) { const i = src.indexOf(p, at + 1); if (i <= at) return false; at = i; } return true; };
  ok(src.includes("function renderOverview(d){ renderShellTop(d); renderOverviewV2(d); }\n  ${overviewScript()}\n") && inOrder(["  ${overviewScript()}\n", "  ${verifyScript()}\n", "  bindShellOnce();\n", "  bindVerifyOnce();\n"]) && inOrder(["  ${uiThemeCss()}\n  ${uiShellCss()}\n", "  ${uiVerifyCss()}\n", "</style></head>"]), "extension.ts 가 함수 원문·골격 CSS 를 넣음(테마 다음 골격 · 다른 화면은 그 뒤)");
}

console.log("[8] 화면 틀 — 메뉴·상단·개요 칸");
{
  const ov = src.slice(src.indexOf('<div id="tab-overview" class="tab-panel active">'), src.indexOf("</div><!-- /tab-overview -->"));
  for (const id of ["ovHeadline", "ovSubline", "ovCardsSec", "ovActionList", "ovNow", "ovPast", "ovRecent", "ovRecentAll", "ovMapRow", "ovMap", "ovMapBar", "ovRulesRow", "ovRulesSum", "ovRulesFlow", "ovMemRow", "ovMemSum", "ovMemory", "ovBacklogRow", "ovBacklogSum", "rfCore", "rfArchive", "rfProposals", "rfCurator", "rfGoSetup"]) ok(ov.includes('id="' + id + '"'), "개요 칸 " + id);
  ok(ov.indexOf('id="ovHeadline"') < ov.indexOf('id="ovCardsSec"') && ov.indexOf('id="ovCardsSec"') < ov.indexOf('id="ovNow"') && ov.indexOf('id="ovNow"') < ov.indexOf('id="ovPast"') && ov.indexOf('id="ovPast"') < ov.indexOf('id="ovMapRow"'), "순서=지금 상태 → 정할 것 → 검증(지금 지시 · 지난 지시) → 이 프로젝트(목업 Main·OverviewAction)");
  ok(/<details id="ovRulesRow">[\s\S]*id="ovRulesFlow"[\s\S]*<\/details>/.test(ov) && /<details id="ovMemRow">[\s\S]*id="ovMemory"[\s\S]*<\/details>/.test(ov), "수칙 4칸·실린 기억 원문은 줄을 눌러 펼침(정보 보존)");
  ok(src.includes('<span id="bannerHome" hidden></span>'), "경보 띠 원래 자리 표식");
  ok(/recentVerifs: readRecentVerifs\(ws\),/.test(src) && /const key = normWs\(ws\) \+ "\|" \+ fileCacheKey\(VERDICTS_FILE\) \+ "\|" \+ \(fFile \? fileCacheKey\(fFile\) : "-"\);\n  return cachedRead\("vl\|" \+ key/.test(src) && /cachedRead\("rv\|" \+ L\.key/.test(src), "상태 자료=두 장부(두 파일이 안 바뀌면 다시 읽지 않음 · 실시간 검증과 같은 판독)");
}

// ── 실제 장부 파일로 확장을 띄워 상태 자료 확인 ──
console.log("[9] 실제 장부 → 상태 자료(가짜 VS Code 위에서 확장 실행)");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-overview-test-"));
  const home = path.join(tmp, "home"), bridge = path.join(home, ".codex-bridge"), ws = path.join(tmp, "ws");
  fs.mkdirSync(path.join(bridge, "stats"), { recursive: true }); fs.mkdirSync(ws, { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) { const p = path.join(ROOT, "bridge", f); if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(bridge, f)); }
  process.env.USERPROFILE = home; process.env.HOME = home; process.env.HOMEDRIVE = ""; process.env.HOMEPATH = home; process.env.CODEX_BRIDGE_HOME = bridge;
  const CL = require(path.join(bridge, "contract-lib.js"));
  const t1 = new Date(Date.now() - 20 * 60000).toISOString(), t2 = new Date(Date.now() - 5 * 60000).toISOString();
  fs.writeFileSync(path.join(bridge, "stats", "verdicts.jsonl"), [
    { ts: t1, workspace: ws, outcome: "accepted", verdict: "fail", campaignId: "cA", verifyRound: 1, budget: 3 },
    { ts: t2, workspace: ws, outcome: "accepted", verdict: "pass", campaignId: "cA", verifyRound: 2, budget: 3 },
    { ts: t2, workspace: path.join(tmp, "other"), outcome: "accepted", verdict: "fail", campaignId: "cB", verifyRound: 1 },
  ].map((o) => JSON.stringify(o)).join("\n") + "\n");
  const ff = CL.findingsLedgerFileFor(ws); fs.mkdirSync(path.dirname(ff), { recursive: true });
  fs.writeFileSync(ff, JSON.stringify({ type: "finding", findingId: "f-1", campaignId: "cA", round: 1, tag: "blocker", title: "실제 장부의 막는 지적" }) + "\n");
  let html = "", onMessage = null; const posted = []; const commands = {};
  const webview = { get html() { return html; }, set html(v) { html = v; }, cspSource: "self", postMessage(m) { posted.push(m); return Promise.resolve(true); }, onDidReceiveMessage(cb) { onMessage = cb; return { dispose() {} }; }, asWebviewUri: (u) => u };
  const panel = { webview, reveal() {}, dispose() {}, onDidDispose() { return { dispose() {} }; }, onDidChangeViewState() { return { dispose() {} }; }, visible: true, active: true, viewColumn: 1 };
  const uri = (p) => ({ fsPath: p, path: p, scheme: "file", toString: () => p });
  const over = {
    "workspace.workspaceFolders": [{ uri: uri(ws), name: "ws", index: 0 }],
    "workspace.getConfiguration": () => ({ get: (k, d) => d, update: () => Promise.resolve(), has: () => false, inspect: () => undefined }),
    "workspace.getWorkspaceFolder": () => ({ uri: uri(ws), name: "ws", index: 0 }),
    "env.language": "ko", "env.appName": "Visual Studio Code", "env.appRoot": tmp, "env.uiKind": 1, "version": "1.129.1",
    "window.createWebviewPanel": () => panel, "window.state": { focused: false }, "window.activeTextEditor": undefined, "window.visibleTextEditors": [], "window.terminals": [],
    "window.showInformationMessage": () => Promise.resolve(undefined), "window.showWarningMessage": () => Promise.resolve(undefined), "window.showErrorMessage": () => Promise.resolve(undefined), "window.showQuickPick": () => Promise.resolve(undefined), "window.showInputBox": () => Promise.resolve(undefined),
    "commands.registerCommand": (id, cb) => { commands[id] = cb; return { dispose() {} }; }, "commands.executeCommand": () => Promise.resolve(undefined), "commands.getCommands": () => Promise.resolve([]),
    "extensions.getExtension": () => undefined, "extensions.all": [],
    "Uri.file": uri, "Uri.joinPath": (b, ...p) => uri(path.join(b.fsPath, ...p)), "Uri.parse": (s) => uri(s),
    "ViewColumn": { Beside: -2, Active: -1, One: 1, Two: 2 }, "StatusBarAlignment": { Left: 1, Right: 2 }, "ConfigurationTarget": { Global: 1, Workspace: 2 },
  };
  const stub = (name) => new Proxy(function () {}, {
    get(t, k) { if (k === "then") return undefined; if (k === Symbol.toPrimitive) return () => ""; if (k === Symbol.iterator) return function* () {}; if (typeof k === "symbol") return undefined; const full = name ? name + "." + k : k; if (Object.prototype.hasOwnProperty.call(over, full)) return over[full]; return stub(full); },
    apply() { return stub(name + "()"); }, construct() { return stub("new " + name); }, set() { return true; },
  });
  const noProc = { status: 1, stdout: "", stderr: "", pid: 0, error: new Error("막음"), on() { return this; }, once() { return this; }, kill() {}, unref() {}, stdin: { write() {}, end() {} } };
  const cpStub = Object.assign({}, require("child_process"), { spawn: () => Object.assign({}, noProc, { stdout: { on() {}, setEncoding() {} }, stderr: { on() {}, setEncoding() {} } }), spawnSync: () => noProc, execSync: () => { throw new Error("막음"); }, execFileSync: () => { throw new Error("막음"); }, exec: (c, o, cb) => { const f = typeof o === "function" ? o : cb; if (f) f(new Error("막음"), "", ""); return noProc; }, execFile: (c, a, o, cb) => { const f = [a, o, cb].find((x) => typeof x === "function"); if (f) f(new Error("막음"), "", ""); return noProc; }, fork: () => noProc });
  const loadOrig = Module._load;
  Module._load = function (req, parent, isMain) { if (req === "vscode") return stub(""); if (req === "child_process") return cpStub; return loadOrig.call(this, req, parent, isMain); };
  process.removeAllListeners("uncaughtException"); process.on("uncaughtException", () => {}); process.on("unhandledRejection", () => {});
  const ext = require(path.join(ROOT, "out", "extension.js"));
  ext.activate({ subscriptions: [], extensionUri: uri(ROOT), extensionPath: ROOT, extension: { packageJSON: { version: "test" } }, globalState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, workspaceState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, globalStorageUri: uri(path.join(tmp, "gs")), storageUri: uri(path.join(tmp, "st")), asAbsolutePath: (p) => path.join(ROOT, p), environmentVariableCollection: stub("evc") });
  commands["codexBridge.openDashboard"]();
  onMessage({ type: "ready", boot: true });
  const st = (posted.filter((m) => m && m.type === "data").pop() || {}).data || {};
  const rv = st.recentVerifs || { rows: [] };
  ok(rv.rows.length === 2 && rv.rows[0].verdict === "fail" && rv.rows[0].title === "실제 장부의 막는 지적" && rv.rows[0].blockers === 1 && rv.rows[1].verdict === "pass", "실제 파일 두 개를 묶어 이 폴더 것만(다른 폴더 제외) " + JSON.stringify(rv.rows.map((r) => r.verdict + ":" + r.title)));
  // [D-2026-12-22-instruction-end] 지시 요약 · 고른 지난 지시 · 상태 표시줄의 '확인함'(갈래만)
  const send = (m) => { onMessage(m); return (posted.filter((x) => x && x.type === "data").pop() || {}).data || {}; };
  ok(st.instr && st.instr.now && st.instr.now.campaignId === "cA" && st.instr.now.flow.map((r) => r.verdict).join() === "fail,pass" && st.instr.now.cap === 3 && st.pickedRounds === null, "실제 장부 → 지금 지시의 회차 흐름 " + JSON.stringify(st.instr && st.instr.now));
  const pk = send({ type: "pickInstr", id: "cA" }).pickedRounds, back = send({ type: "pickInstr", id: null }).pickedRounds;
  ok(pk && pk.campaignId === "cA" && pk.cap === 3 && pk.rounds.filter((r) => r.status === "done").length === 2 && back === null, "지난 지시를 고르면 그 지시의 회차 칸을 보내고 · 돌아가기로 거둠 " + JSON.stringify(pk && [pk.campaignId, pk.cap, pk.rounds.length]));
  fs.writeFileSync(path.join(bridge, "integrity.json"), JSON.stringify({ events: [{ id: "f", kind: "verdict-nonclean", severity: "error", ack: false, workspace: ws, ts: t2, detail: "실패" }, { id: "c", kind: "classify-failed", severity: "warning", ack: false, workspace: ws, ts: t2, detail: "분류" }] }));
  commands["codexBridge.ackHere"]("warning:clsFail");
  const left = JSON.parse(fs.readFileSync(path.join(bridge, "integrity.json"), "utf8")).events.filter((e) => !e.ack).map((e) => e.id);
  ok(left.includes("f") && !left.includes("c"), "상태 표시줄에서 분류 경고만 확인하면 검증 실패 경고는 남음 " + JSON.stringify(left));
  ok(/class="tabbtn active" data-tab="overview"><span class="sb-ico"><svg class="ic"/.test(html) && html.includes('id="tbChip"') && html.includes("function renderOverviewV2(d)"), "실제 화면 HTML 에 새 메뉴·상단 칩·개요 함수");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

console.log("[정찰 탭] 메뉴 점 · 개요 '정할 것' 이동 — 정찰 결과 연속 없음(docs/UI-REDESIGN-2026-11-07.md §6-1 · 실제 실행)");
{
  const on = { harnessMode: "claude-codex", verifyMode: "always", verifyBudget: 5, scoutMode: "on" };
  let s = stage("ko");
  US.renderOverviewV2(base({ contract: on, scoutAuto: { consecutiveMiss: 1, recent: [] } }));
  ok(s.byId.scNavBadge.style.display === "none", "연속 1번이면 메뉴 점 없음");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: on, scoutAuto: { consecutiveMiss: 2, recent: [] } }));
  ok(s.byId.scNavBadge.style.display === "" && s.byId.scNavBadge.textContent === "2", "연속 2번이면 메뉴 '정찰'에 2");
  s = stage("ko");
  US.renderOverviewV2(base({ contract: Object.assign({}, on, { scoutMode: "off" }), scoutAuto: { consecutiveMiss: 3, recent: [] } }));
  ok(s.byId.scNavBadge.style.display === "none", "3트랙이 꺼져 있으면 지난 연속 없음이 남아 있어도 점 없음");
  s = stage("ko");
  const acts = decideActs(base({ contract: on, scoutAuto: { consecutiveMiss: 2, recent: [] } }));
  const sc = acts.filter((a) => a.el === "#scoutMissWarn");
  ok(sc.length === 1 && sc[0].tab === "scout" && sc[0].elAlt === "#scWarnSlot" && sc[0].label === "정찰 멈춤 — 2번 연달아 결과 없음" && sc[0].desc === "정찰 탭에서 다시 시도하거나 정찰 담당을 확인하세요", "개요 정할 것 → 정찰 탭 맨 위 경고 상자 " + JSON.stringify(sc));
  // [D-2026-12-21-scout-last-stage] 카드는 제목 안의 ' — '로 나누지 않고 둘째 줄을 따로 보인다 · 담당이 준비되지 않았으면 다시 시도 대신 담당 설정을 말함
  s = stage("ko");
  US.renderOverviewV2(base({ contract: on, scoutArm: { eff: "codex", ready: false, reason: "cli-not-found" }, scoutAuto: { consecutiveMiss: 2, recent: [] } }));
  const texts = []; (function walk(x) { if (x.textContent) texts.push(x.textContent); (x.children || []).forEach(walk); })(s.byId.ovActionList);
  ok(texts.includes("정찰 멈춤 — 정찰 담당 준비 안 됨") && texts.includes("정찰 탭에서 정찰 담당 설정을 열어 주세요"), "준비 안 됨으로 멈춘 카드 — 제목과 둘째 줄 " + JSON.stringify(texts));
}

console.log("[좁은 창] 지난 지시 줄 — 글이 접히고 시각은 아래 줄 · '›'는 오른쪽(2026-12-20 ⑥ 첫째의 자리를 새 줄이 이어받음)");
{
  const css = US.uiShellCss();
  const m = css.indexOf("@media (max-width:700px)");
  const narrow = m >= 0 ? css.slice(m) : "";
  ok(narrow && !/\.vrow \.vm\{display:none\}/.test(narrow), "좁은 창에서 통계 줄의 지적 수 칸을 통째로 숨기지 않음");
  ok(/\.vrow\.irow\{grid-template-columns:minmax\(0,1fr\) 12px;grid-template-areas:"t g" "w g"\}/.test(narrow) && /\.vrow\.irow \.vt\{white-space:normal\}/.test(narrow), "첫 줄 = 끝 상태(길면 접힘), 둘째 줄 = 시각");
  // 통계 화면의 막대 줄도 이름이 vrow 다 — 개요 규칙이 .vrow 만으로 걸리면 그 막대가 눌린다(D-2026-12-24-stats-bars)
  const rules = css.split("\n").filter((l) => !l.trim().startsWith("/*") && /\.vrow/.test(l));
  ok(rules.length > 0 && rules.every((l) => !/\.vrow(?!\.irow)/.test(l)), "지난 지시 줄의 규칙은 지난 지시 줄에만 — 통계 화면의 막대 줄에는 걸리지 않음 " + JSON.stringify(rules.filter((l) => /\.vrow(?!\.irow)/.test(l))));
}


console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
