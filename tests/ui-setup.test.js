// 화면 개편 묶음 5(검증 설정 — docs/UI-REDESIGN-2026-11-07.md §4 · 목업 VerifySetup) — 웹뷰 함수를 빌드 산출물에서 직접 불러 실제로 실행한다.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SU = require(path.join(ROOT, "out", "ui-setup.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const outExt = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); });

// ── 작은 화면 대역(선택자: button.on · button[data-vb] · .클래스 · #아이디) ──
function mkEl(tag) {
  const e = {
    tagName: String(tag).toUpperCase(), className: "", style: {}, children: [], attrs: {}, listeners: {}, parentNode: null, _text: "", id: "", value: "", checked: false, open: false,
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); },
    get parentElement() { return this.parentNode; },
    appendChild(c) { if (c.parentNode) c.parentNode.children.splice(c.parentNode.children.indexOf(c), 1); this.children.push(c); c.parentNode = this; return c; },
    replaceChildren(...k) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ""; k.forEach((c) => this.appendChild(c)); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    fire(k) { (this.listeners[k] || []).forEach((f) => f({ target: this })); },
    get classList() { const self = this; const has = (c) => self.className.split(/\s+/).includes(c); return { contains: has, add: (c) => { if (!has(c)) self.className = (self.className + " " + c).trim(); }, remove: (c) => { self.className = self.className.split(/\s+/).filter((x) => x !== c).join(" "); }, toggle: (c, on) => { if (on === undefined) on = !has(c); if (on) { if (!has(c)) self.className = (self.className + " " + c).trim(); } else self.className = self.className.split(/\s+/).filter((x) => x !== c).join(" "); } }; },
    querySelectorAll(sel) { return all(this).slice(1).filter((c) => match(c, sel)); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  };
  return e;
}
function match(c, sel) {
  let m;
  if ((m = /^button\.(\S+)$/.exec(sel))) return c.tagName === "BUTTON" && c.className.split(/\s+/).includes(m[1]);
  if ((m = /^button\[([\w-]+)\]$/.exec(sel))) return c.tagName === "BUTTON" && m[1] in c.attrs;
  if (sel[0] === ".") return c.className.split(/\s+/).includes(sel.slice(1));
  if (sel[0] === "#") return c.id === sel.slice(1);
  return false;
}
const all = (e, out = []) => { out.push(e); e.children.forEach((c) => all(c, out)); return out; };
const txt = (e) => e.textContent;

function stage(lang, o) {
  o = o || {};
  const byId = {};
  const mk = (id, tag = "div", parent) => { const e = mkEl(tag); e.id = id; byId[id] = e; if (parent) parent.appendChild(e); return e; };
  const tab = mk("tab-setup");
  const seg = (id, attr, vals, on) => { const s = mk(id, "span", tab); vals.forEach((v) => { const b = mkEl("button"); b.attrs[attr] = v; if (v === on) b.className = "on"; s.appendChild(b); }); return s; };
  seg("segVerify", "data-vm", ["off", "code", "plancode", "always"], o.vm || "always");
  seg("segProfile", "data-vp", ["integrity", "core"], o.vp || "core");
  seg("segScout", "data-sm", ["off", "on"], o.sm || "on");
  seg("segInject", "data-im", ["off", "plan", "always"], o.im || "always");
  seg("vbPresets", "data-vb", ["", "2", "3", "5", "0"], null);
  const vb = mk("vBudget", "input", tab); vb.value = o.vb === undefined ? "5" : o.vb;
  const c1 = mk("cClaude", "textarea", tab); c1.value = o.c1 === undefined ? "규칙 하나\n\n규칙 둘\n규칙 셋\n규칙 넷" : o.c1;
  const c2 = mk("cCodex", "textarea", tab); c2.value = o.c2 || "";
  const k1 = mk("ckClaude", "input", tab); k1.checked = o.k1 !== false;
  const k2 = mk("ckCodex", "input", tab); k2.checked = !!o.k2;
  ["vsVmNote", "vsVpNote", "vsCapNote", "vsTrackNote", "vsCapCells", "vsCapBadge", "vsCapHow", "vsImplSum", "vsCodexSum", "vsRbSum", "vsMapSum"].forEach((id) => mk(id, "div", tab));
  const bar = mk("vsSaveBar", "div", tab); bar.className = "vssave";
  const dh = mk("dirtyHint", "div", tab); dh.style.display = "none";
  const timers = [];
  global.T = (ko, en) => (lang === "en" ? en : ko);
  global.$ = (id) => byId[id] || null;
  global.el = (tag, cls, text) => { const e = mkEl(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  global.document = { createElement: mkEl };
  global.setTimeout = (f) => { timers.push(f); return 1; };
  global.rulePendingOf = new Function("T", require("./_rf-prelude.js").pendingPrelude(outExt) + "\nreturn rulePendingOf;")(global.T); // 제안 대기 한 출처(산출물 실물)
  delete global.cardDirtyNow; delete global.cardM;
  return { byId, timers, flush: () => { while (timers.length) timers.shift()(); } };
}
const RF = { core: { st: "ok", count: { total: 19 } }, archive: { count: 2 }, proposals: { pending: 1 } };
const D = (o) => Object.assign({ contract: { harnessMode: "claude-codex", verifyBudget: 5 }, rulesFlow: RF }, o || {});

console.log("[1] 검증 방식 카드 — 고른 값 설명 · 상한 미리보기 · 추천 버튼 켜짐");
{
  let s = stage("ko");
  SU.renderSetupV2(D());
  ok(txt(s.byId.vsVmNote) === "모든 응답에서 보고 전 검증을 받아요." && /좁고 빠르게/.test(txt(s.byId.vsVpNote)) && /이번 변경이 영향을 줄 곳을 찾아요/.test(txt(s.byId.vsTrackNote)), "고른 값마다 한 줄 설명(모든 턴 · 핵심 · 3트랙)");
  ok(txt(s.byId.vsCapNote) === "지금은 한 지시에 5회까지 돌고, 넘으면 더 돌지 않아요." && txt(s.byId.vsCapBadge) === "회차 1/5", "상한 5 설명 · 배지");
  const cells = s.byId.vsCapCells.children;
  ok(cells.length === 5 && txt(cells[4]) === "5회차마지막" && cells[4].children[1].className === "vscl last" && cells[0].children[1].className === "vscl" && txt(cells[0]) === "1회차—" && s.byId.vsCapCells.style.gridTemplateColumns === "repeat(5,minmax(0,1fr))", "미리보기=상한만큼 칸 · 마지막 칸 강조(예시 판정 없음)");
  const pb = s.byId.vbPresets.children;
  ok(pb.map((b) => b.className).join(",") === ",,,on," && pb[0].style.display === "none", "추천 버튼=입력값(5) 켜짐 · Claude↔Codex 에선 'Claude 값 따름' 숨김");
  for (const [vm, want] of [["off", "검증을 강제하지 않아요."], ["code", "파일을 고친 차례에 보고 전 검증을 받아요."], ["plancode", "플랜을 확정하거나 파일을 고친 차례에 검증을 받아요."]]) {
    s = stage("ko", { vm }); SU.renderSetupV2(D());
    ok(txt(s.byId.vsVmNote) === want, "검증 모드 '" + vm + "' 설명");
  }
  s = stage("ko", { vp: "integrity", sm: "off" }); SU.renderSetupV2(D());
  ok(/넓게 찾아요/.test(txt(s.byId.vsVpNote)) && /프로젝트 지도는 쓰지 않아요/.test(txt(s.byId.vsTrackNote)), "무결성 · 2트랙 설명");
  s = stage("ko", { vb: "" }); SU.renderSetupV2(D());
  ok(txt(s.byId.vsCapNote) === "횟수 제한 없이 돌아요(기본값)." && s.byId.vbPresets.children[4].className === "on" && txt(s.byId.vsCapBadge) === "회차 1 · 상한 없음" && s.byId.vsCapCells.children.length === 3 && txt(s.byId.vsCapCells.children[2]) === "3회차… 계속", "Claude↔Codex 빈칸=무제한(무제한 버튼 켜짐 · 3칸 + 계속)");
  s = stage("ko", { vb: "" }); SU.renderSetupV2(D({ contract: { harnessMode: "codex-codex", verifyBudget: 3 } }));
  ok(/^Claude ↔ Codex 값을 따라요\. 지금은 한 지시에 3회까지예요\.$/.test(txt(s.byId.vsCapNote)) && s.byId.vbPresets.children[0].className === "on" && s.byId.vbPresets.children[0].style.display === "" && s.byId.vbPresets.children[4].className === "" && s.byId.vsCapCells.children.length === 3, "Codex↔Codex 빈칸='Claude 값 따름'(그 값 3으로 미리보기)");
  s = stage("ko", { vb: "0" }); SU.renderSetupV2(D({ contract: { harnessMode: "codex-codex", verifyBudget: 3 } }));
  ok(txt(s.byId.vsCapNote) === "이 운용 방식만 횟수 제한 없이 돌아요." && s.byId.vbPresets.children[4].className === "on" && s.byId.vbPresets.children[0].className === "", "Codex↔Codex 0=이 방식만 무제한");
  s = stage("ko", { vb: "25" }); SU.renderSetupV2(D());
  ok(s.byId.vsCapCells.children.length === 11 && /25회차까지/.test(txt(s.byId.vsCapCells.children[10])) && s.byId.vbPresets.children.every((b) => b.className === ""), "상한이 크면 10칸+'… N회차까지' · 추천값 아니면 켜진 버튼 없음");
  s = stage("en"); SU.renderSetupV2(D());
  ok(txt(s.byId.vsVmNote) === "Every reply is verified before reporting." && txt(s.byId.vsCapBadge) === "round 1/5", "영문");
  // 바꾼 내용이 있는 동안 바깥에서 운용이 바뀌면 카드는 원래 방식에 묶인다(옛 카드 상태기 renderedMode · 저장도 그쪽) — 요약도 그 방식을 따른다(1회차 검증 지적)
  s = stage("ko", { vb: "" }); global.cardM = { renderedMode: () => "claude-codex", saving: () => false };
  SU.renderSetupV2(D({ contract: { harnessMode: "codex-codex", verifyBudget: 5 } }));
  ok(txt(s.byId.vsCapNote) === "횟수 제한 없이 돌아요(기본값)." && s.byId.vbPresets.children[0].style.display === "none" && s.byId.vbPresets.children[4].className === "on" && txt(s.byId.vsCapBadge) === "회차 1 · 상한 없음", "★Claude↔Codex 에 묶인 빈칸 초안=무제한(바깥 운용이 Codex↔Codex 여도)");
  s = stage("ko", { vb: "" }); global.cardM = { renderedMode: () => "codex-codex", saving: () => false };
  SU.renderSetupV2(D({ contract: { harnessMode: "claude-codex", verifyBudget: 5 } }));
  ok(/^Claude ↔ Codex 값을 따라요\. 지금은 한 지시에 5회까지예요\.$/.test(txt(s.byId.vsCapNote)) && s.byId.vbPresets.children[0].className === "on" && txt(s.byId.vsCapBadge) === "회차 1/5", "★Codex↔Codex 에 묶인 빈칸 초안='Claude 값 따름'(바깥 운용이 Claude↔Codex 여도)");
  s = stage("ko", { vb: "" }); global.cardM = { renderedMode: () => null, saving: () => false };
  SU.renderSetupV2(D({ contract: { harnessMode: "codex-codex", verifyBudget: 5 } }));
  ok(s.byId.vbPresets.children[0].className === "on", "카드를 아직 안 그렸으면 지금 운용으로");
  s = stage("ko", { vb: "" }); global.cardM = { renderedMode: () => { throw new Error("초기화 전"); } };
  SU.renderSetupV2(D({ contract: { harnessMode: "codex-codex", verifyBudget: 5 } }));
  ok(s.byId.vbPresets.children[0].className === "on", "상태기 예외면 지금 운용으로(화면을 죽이지 않음)");
  delete global.cardM;
  ok(src.includes("var renderedMode = null; // 카드가 렌더된 모드 슬롯(저장·라벨의 권위)") && src.includes("renderedMode: function(){ return renderedMode; },"), "(전제) 옛 카드 상태기가 renderedMode 를 내놓음");
}

console.log("[2] 규칙과 수칙 줄 요약 — 접힌 채로 보이는 한 줄");
{
  let s = stage("ko");
  SU.renderSetupV2(D());
  ok(txt(s.byId.vsImplSum) === "4줄 · 답마다 준수 표시 · 항상 넣음", "구현 규칙=빈 줄 빼고 4줄 · 준수 표시 · 넣는 시점 " + txt(s.byId.vsImplSum));
  ok(txt(s.byId.vsCodexSum) === "비어 있음 · 기본 검증 원칙만 붙어요", "Codex 규칙 비었을 때");
  ok(txt(s.byId.vsRbSum) === "항상 적용 19 · 관련될 때 2 · 제안 대기 0" && txt(s.byId.vsMapSum) === "의미 보강 · 자동 보강 다시 시도", "수칙서 수 · 지도 담당(3트랙 — 정찰 담당은 '정찰도 함께' 줄로 옮겨 요약에서 빠짐 · UI-REDESIGN §6-1) · 후보 목록이 없으면 제안 대기 0(정리 담당 수 1을 쓰지 않음)");
  // [2026-11-22 사용자 지적] 제안 대기=후보 상자의 판단 대기 전체 — 사용자 말 후보 10건이 있으면 정리 담당 수(0)와 무관하게 그 수(종전: 정리 담당만 세어 0)
  { const s2 = stage("ko"); const cands = Array.from({ length: 10 }, () => ({ kind: "user-constraint", status: "proposed" })).concat([{ kind: "curator" }, { kind: "user-constraint", status: "adopted" }, { kind: "reseat", status: "declined" }]);
    SU.renderSetupV2(D({ rulesFlow: Object.assign({}, RF, { proposals: { pending: 0, max: 6 } }), envelope: { cands } }));
    ok(txt(s2.byId.vsRbSum) === "항상 적용 19 · 관련될 때 2 · 제안 대기 11", "★제안 대기=판단 대기 후보 전체(사용자 말 10 + 상태 없는 정리 담당 1 · 승인 대기·안 올림은 빼고) — 정리 담당 수 0 이어도 " + txt(s2.byId.vsRbSum)); }
  s = stage("ko", { c1: "", k1: false, im: "plan", c2: "가\n나", k2: true, sm: "off" });
  SU.renderSetupV2(D({ rulesFlow: { core: { st: "none" }, proposals: { pending: 0 } }, envelope: { gen0: true, cands: [{ kind: "user-constraint", status: "proposed" }, { kind: "user-constraint" }] } }));
  ok(txt(s.byId.vsImplSum) === "비어 있음 · 준수 표시 안 함 · 플랜 모드 때만" && txt(s.byId.vsCodexSum) === "2줄 · 검증 답에 준수 표시 · 검증 때마다 붙어요" && txt(s.byId.vsRbSum) === "승인된 수칙서 없음 · 제안 대기 2" && txt(s.byId.vsMapSum) === "3트랙일 때만 써요", "빈 규칙 · Codex 2줄 · 수칙서 없음 · 2트랙");
  s = stage("ko"); SU.renderSetupV2(D({ rulesFlow: null }));
  ok(txt(s.byId.vsRbSum) === "–", "수칙서 자료가 없으면 지어내지 않음");
  // [D-2026-12-19-vibe-rules] 바이브코딩 추천 규칙 체크를 켜면 줄 수 바로 뒤에 붙는다(승인 시안) — 꺼져 있으면 위 줄들 그대로
  s = stage("ko"); s.byId.ckVibe = { checked: true }; SU.renderSetupV2(D());
  ok(txt(s.byId.vsImplSum) === "4줄 + 바이브코딩 추천 · 답마다 준수 표시 · 항상 넣음", "바이브코딩 추천 켬 — " + txt(s.byId.vsImplSum));
  s = stage("en"); s.byId.ckVibe = { checked: true }; SU.renderSetupV2(D());
  ok(txt(s.byId.vsImplSum) === "4 lines + vibe-coding recommended · per-reply compliance check · always injected", "영문 — " + txt(s.byId.vsImplSum));
  // [D-2026-12-19-vibe-rules 후속] 핵심 지침 줄 — '얼마나 넓게 볼까요'가 핵심이고 '언제 검증할까요'가 꺼짐이 아니면 접힌 요약과 펼친 칸의 '매 차례 점검표' 줄에 보인다(승인 시안 · 글은 브릿지가 준 것)
  const CLb = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const GD = { coreImpl: { ko: CLb.CORE_RULES.ko.implementer, en: CLb.CORE_RULES.en.implementer }, vibeText: { ko: CLb.vibeRuleText("ko"), en: CLb.vibeRuleText("en") } };
  s = stage("ko", { c1: "가\n나\n다" }); s.byId.ckVibe = { checked: true }; s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(txt(s.byId.vsImplSum) === "3줄 + 바이브코딩 추천 + 핵심 지침 2줄 · 답마다 준수 표시 · 항상 넣음" && txt(s.byId.ckCompose) === "매 차례 점검표 6줄 = 이 칸 3줄 + 바이브코딩 추천 1줄 + 핵심 지침 2줄(검증 설정 '얼마나 넓게 볼까요'에서 핵심을 고르면 자동으로 붙음)", "핵심 켬 — 승인 시안 그대로: " + txt(s.byId.vsImplSum) + " / " + txt(s.byId.ckCompose));
  s = stage("en", { c1: "a\nb\nc" }); s.byId.ckVibe = { checked: true }; s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(txt(s.byId.vsImplSum) === "3 lines + vibe-coding recommended + 2 core guideline lines · per-reply compliance check · always injected" && txt(s.byId.ckCompose) === "Checklist each turn: 6 lines = 3 from this box + 1 vibe-coding recommended + 2 core guidelines (added automatically when 'Core' is chosen in How widely to look)", "영문 승인 시안 — " + txt(s.byId.ckCompose));
  s = stage("ko", { vp: "integrity" }); s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(txt(s.byId.vsImplSum) === "4줄 · 답마다 준수 표시 · 항상 넣음" && txt(s.byId.ckCompose) === "매 차례 점검표 4줄 = 이 칸 4줄", "무결성이면 핵심 지침 없음 — " + txt(s.byId.ckCompose));
  s = stage("ko", { vm: "off" }); s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(!txt(s.byId.vsImplSum).includes("핵심 지침") && !txt(s.byId.ckCompose).includes("핵심 지침"), "언제 검증할까요가 꺼짐이면 핵심 지침 없음");
  s = stage("ko", { im: "plan" }); s.byId.ckVibe = { checked: true }; s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(txt(s.byId.ckCompose) === "매 차례 점검표 2줄 = 핵심 지침 2줄(검증 설정 '얼마나 넓게 볼까요'에서 핵심을 고르면 자동으로 붙음) · 플랜 모드 때는 7줄 = 이 칸 4줄 + 바이브코딩 추천 1줄 + 핵심 지침 2줄", "플랜 모드 — 매 차례는 핵심 지침만 · 플랜 때 전체 · " + txt(s.byId.ckCompose));
  s = stage("ko", { k1: false }); s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(txt(s.byId.ckCompose) === "매 차례 점검표 2줄 = 핵심 지침 2줄(검증 설정 '얼마나 넓게 볼까요'에서 핵심을 고르면 자동으로 붙음) · 이 칸 규칙은 점검 줄 없이 넣기만 해요", "체크리스트 강제 끔 — 칸 규칙은 점검 없이 · " + txt(s.byId.ckCompose));
  s = stage("ko", { c1: "", vm: "off" }); s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
  ok(txt(s.byId.ckCompose) === "매 차례 점검표 없음", "줄이 하나도 없으면 — " + txt(s.byId.ckCompose));
  // [구현 확인 1회차 지적①] 칸에 바이브 지침 글과 핵심 지침 한 줄을 직접 적어 두면 브릿지는 그 둘을 한 번만 싣는다 — 화면 줄 수도 브릿지 계산과 같아야 한다
  { const dupLines = ["가", "나", "다", CLb.vibeRuleText("ko"), CLb.CORE_RULES.ko.implementer[0]];
    s = stage("ko", { c1: dupLines.join("\n") }); s.byId.ckVibe = { checked: true }; s.byId.ckCompose = mkEl("div"); SU.renderSetupV2(D(GD));
    const bridgeN = CLb.implementerRuleSets({ claude: dupLines, claudeChecklist: true, claudeInjectMode: "always", claudeVibe: true, verifyMode: "always", verifyProfile: "core" }, "claude", "normal").checked.length;
    ok(bridgeN === 6 && txt(s.byId.vsImplSum) === "5줄 + 핵심 지침 1줄 · 답마다 준수 표시 · 항상 넣음" && txt(s.byId.ckCompose) === "매 차례 점검표 6줄 = 이 칸 5줄 + 핵심 지침 1줄(검증 설정 '얼마나 넓게 볼까요'에서 핵심을 고르면 자동으로 붙음)", "칸에 같은 줄 — 브릿지 " + bridgeN + "줄과 같게: " + txt(s.byId.vsImplSum) + " / " + txt(s.byId.ckCompose)); }
}

console.log("[3] 저장 띠 — 바꾼 내용·저장 중일 때만 주황 띠와 버튼");
{
  let s = stage("ko");
  SU.renderSetupV2(D());
  ok(s.byId.vsSaveBar.className === "vssave" && s.byId.vsSaveBar.getAttribute("data-dirty") === "0", "바꾼 것 없음=조용한 줄");
  global.cardDirtyNow = () => true;
  SU.sSaveBar();
  ok(s.byId.vsSaveBar.className === "vssave dirty" && s.byId.vsSaveBar.getAttribute("data-dirty") === "1", "초안 있음(규칙 글·세그·상한 — 옛 판정 cardDirtyNow)=주황 띠");
  global.cardDirtyNow = () => false; global.cardM = { saving: () => true };
  SU.sSaveBar();
  ok(s.byId.vsSaveBar.className === "vssave dirty", "저장 중에도 띠 유지(버튼은 옛 처리대로 잠김)");
  delete global.cardDirtyNow; delete global.cardM;
  s.byId.dirtyHint.style.display = "";
  SU.sSaveBar();
  ok(s.byId.vsSaveBar.className === "vssave dirty", "옛 판정 함수가 없으면 옛 '바뀜' 표시로 판단");
  global.cardDirtyNow = () => { throw new Error("초기화 전"); };
  s.byId.dirtyHint.style.display = "none";
  SU.sSaveBar();
  ok(s.byId.vsSaveBar.className === "vssave", "판정 함수 예외는 조용히(화면 전체를 죽이지 않음)");
  delete global.cardDirtyNow;
}

console.log("[4] 화면 안 클릭·입력 뒤 다시 그림(옛 처리 함수가 먼저 돈 다음)");
{
  const s = stage("ko");
  SU.renderSetupV2(D());
  SU.bindSetupOnce();
  SU.bindSetupOnce();
  ok(s.byId["tab-setup"].listeners.click.length === 1 && s.byId["tab-setup"].listeners.input.length === 1, "한 번만 걸림");
  s.byId.cClaude.value = "하나";
  s.byId["tab-setup"].fire("input");
  ok(txt(s.byId.vsImplSum).startsWith("4줄"), "곧바로가 아니라 옛 처리 다음 차례에 그림");
  s.flush();
  ok(txt(s.byId.vsImplSum).startsWith("1줄"), "입력 뒤 요약 갱신");
  s.byId.segVerify.children[3].className = ""; s.byId.segVerify.children[1].className = "on";
  global.cardDirtyNow = () => true;
  s.byId["tab-setup"].fire("click"); s.flush();
  ok(txt(s.byId.vsVmNote) === "파일을 고친 차례에 보고 전 검증을 받아요." && s.byId.vsSaveBar.className === "vssave dirty", "버튼 클릭 뒤 설명·저장 띠 갱신");
  delete global.cardDirtyNow;
}

console.log("[5] 웹뷰에 넣는 함수 원문 — 이 파일 밖 값 참조 없음");
{
  const script = SU.setupScript();
  ok(!/ui_\w+_1|require\(|exports\./.test(script), "가져온 모듈 참조 없음");
  const fns = new Function(script + "\nreturn { renderSetupV2, sSaveBar };")();
  const s = stage("ko");
  fns.renderSetupV2(D());
  ok(txt(s.byId.vsImplSum) === "4줄 · 답마다 준수 표시 · 항상 넣음", "원문만으로 실행해도 같은 결과");
  const inOrder = (parts) => { let at = -1; for (const p of parts) { const i = src.indexOf(p, at + 1); if (i <= at) return false; at = i; } return true; };
  ok(inOrder(["  ${verifyScript()}\n", "  ${setupScript()}\n", "  bindVerifyOnce();\n", "  bindSetupOnce();\n"]) && inOrder(["  ${uiVerifyCss()}\n", "  ${uiSetupCss()}\n", "</style></head>"]) && src.includes("safe(function(){ renderSetupV2(d); });"), "extension.ts 가 함수 원문·CSS 를 넣고 갱신마다 부름");
  const a = src.indexOf("    safe(function(){ renderSetupV2(d); });"), b = src.indexOf("if (!segTouched.vm){ curVM=appVM; highlightSeg(");
  ok(a > b && b > 0, "요약은 세그 표시·상한 값이 갱신된 다음에 그림(같은 갱신 안 순서)");
}

console.log("[6] 화면 배치 — 목업 순서 · 옛 칸·설명 그대로");
{
  const a = src.indexOf('<div id="tab-setup" class="tab-panel">'), b = src.indexOf("</div><!-- /tab-setup -->", a);
  const v = src.slice(a, b);
  const order = ["modeClaude", "modeCodex", "cardHold", "segVerify", "segProfile", "vbPresets", "vBudget", "vBudgetNote", "vsCapPrev", "segScout", "scoutApiLine", "scoutArmRow", "scoutTabLink", "slotNote", "vsImplFold", "implRulesTitle", "cClaude", "ckClaude", "segInject", "vsCodexFold", "cCodex", "ckCodex", "vsRulebookFold", "envCard", "uwCard", "vsMapFold", "mapPrepLine", "mapModeRow", "intentBox", "vsGlanceFold", "stageBox", "fmSection", "rulesMap", "scoutFlow", "dirtyHint", "vsSaveBar", "revertC", "saveC", "savedAt"];
  const pos = order.map((id) => v.indexOf('id="' + id + '"'));
  ok(pos.every((p) => p > 0) && pos.every((p, i) => i === 0 || p > pos[i - 1]), "순서=제목·운용 → 검증 방식 4줄 → 규칙과 수칙 5줄 → 저장 띠 " + order.filter((id, i) => pos[i] < 0 || (i && pos[i] < pos[i - 1])).join(","));
  const inFold = (fold, id) => { const i = v.indexOf('<details id="' + fold + '">'), j = v.indexOf("    </details>\n", i); const p = v.indexOf('id="' + id + '"'); return i > 0 && p > i && p < j; };
  ok(["cClaude", "segInject", "movedRulesFold", "implRulesTo", "implRulesDesc", "planModeHelp"].every((id) => inFold("vsImplFold", id)) && inFold("vsCodexFold", "cCodex") && ["envCard", "uwCard"].every((id) => inFold("vsRulebookFold", id)) && ["mapPrepLine", "mapModeRow", "intentBox"].every((id) => inFold("vsMapFold", id)) && ["stageBox", "fmSection", "dirtyHint"].every((id) => inFold("vsGlanceFold", id)), "규칙·수칙서·지도 담당·한눈에 보기는 줄을 눌러 펼침");
  // [정찰 탭 2026-11-15 · docs/UI-REDESIGN-2026-11-07.md §6-1] 지도 담당 칸은 프로젝트 지도 것만 — 정찰 담당은 '정찰도 함께 돌릴까요' 줄 안, 정찰 기록(scoutBox)은 정찰 탭
  {
    const rowA = v.indexOf('id="segScout"'), rowB = v.indexOf('<section class="vsrules"', rowA);
    const inScoutRow = (id) => { const p = v.indexOf('id="' + id + '"'); return rowA > 0 && p > rowA && p < rowB; };
    ok(["scoutApiLine", "scoutArmRow", "scoutTabLink"].every(inScoutRow) && !["scoutApiLine", "scoutArmRow", "scoutBox"].some((id) => inFold("vsMapFold", id)) && !v.includes('id="scoutBox"'), "정찰 담당·DeepSeek 줄·정찰 탭 이동은 '정찰도 함께' 줄 안 · 지도 담당 칸과 검증 설정에 정찰 기록 없음");
  }
  for (const t of ["관련 호출부·경합·회귀·문서까지 넓게 탐색", "핵심의 비차단 지적 세 갈래", "ⓘ 전환하면 언제부터 적용되나", "ⓘ 상한에 걸리면 어떻게 되나", "클릭=자동 입력 — 직접 숫자를 적어도 돼요", "정찰(3트랙) = 4단계 흐름", "마지막 회차", "검증 모드 — <b>언제</b>", "검증 왕복 상한 — 한 번의 지시", "트랙 — 구현·검증 흐름에"]) ok(v.includes(t), "옛 설명 보존 — " + t);
  ok(/id="verifyDesc"/.test(v) && /id="planConfirmHelp"/.test(v), "검증 설명·플랜 확정 도움말(자세히 안)");
  ok(v.includes("각 단계에 들어가는 문구는 설정 화면의 '단계별 기본 원칙'에서 편집해요") && !v.includes("아래 '단계별 기본 원칙'에서 편집해요"), "단계별 기본 원칙 안내=실제 자리(설정 화면)");
  ok(/<button type="button" data-vb="">\$\{t\("Claude 값 따름"/.test(v) && /data-vb="2"/.test(v) && /data-vb="3"/.test(v) && /data-vb="5"/.test(v) && /data-vb="0"/.test(v), "추천 버튼 다섯(빈칸='Claude 값 따름')");
}

console.log("[7] 접힌 줄 안의 자리로 이동하면 그 줄을 먼저 펼침");
{
  const i = outExt.indexOf("  function gotoEl(t){"), j = outExt.indexOf("\n  }\n", i);
  const gotoEl = new Function("document", outExt.slice(i, j + 4) + "\nreturn gotoEl;")({ querySelector: () => null });
  const tab = mkEl("div"); tab.id = "tab-setup"; tab.className = "tab-panel active";
  const det = mkEl("details"); tab.appendChild(det);
  const inner = mkEl("div"); det.appendChild(inner);
  let scrolled = 0; inner.scrollIntoView = () => { scrolled++; }; inner.closest = () => tab;
  gotoEl(inner);
  ok(det.open === true && scrolled === 1, "닫힌 상자를 열고 그 자리로");
  ok(src.includes('const fm = $("fmSection"); if (fm) gotoEl(fm);') && !/\$\("fmSection"\); if \(fm\) fm\.scrollIntoView/.test(src), "저장 성공 뒤 '한눈에 보기' 도안으로 갈 때도 접힌 줄을 펼침(1회차 검증 지적)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
