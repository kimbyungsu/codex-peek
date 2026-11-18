// 화면 개편 묶음 6(설정 — docs/UI-REDESIGN-2026-11-07.md §4 · 목업 Appearance) — 탭 전환 함수를 빌드 산출물에서 직접 불러 실제로 실행한다.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const UA = require(path.join(ROOT, "out", "ui-adv.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const outExt = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); });

function mkEl(tag) {
  const e = {
    tagName: String(tag).toUpperCase(), className: "", children: [], attrs: {}, listeners: {}, parentNode: null, id: "", focused: false,
    get parentElement() { return this.parentNode; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    fire(k, ev) { (this.listeners[k] || []).forEach((f) => f(ev || {})); },
    focus() { this.focused = true; },
    get classList() { const self = this; const has = (c) => self.className.split(/\s+/).includes(c); return { contains: has, toggle: (c, on) => { if (on === undefined) on = !has(c); self.className = on ? (has(c) ? self.className : (self.className + " " + c).trim()) : self.className.split(/\s+/).filter((x) => x !== c).join(" "); } }; },
    querySelectorAll(sel) { const out = []; const walk = (n) => n.children.forEach((c) => { if ((sel === ".advpane" && c.className.split(/\s+/).includes("advpane")) || (sel === "[data-advtab]" && "data-advtab" in c.attrs)) out.push(c); walk(c); }); walk(this); return out; },
    closest(sel) { for (let n = this; n; n = n.parentNode) if (sel === ".advpane" && n.className.split(/\s+/).includes("advpane")) return n; return null; },
  };
  return e;
}
const NAMES = ["screen", "model", "base", "timeout", "lang"];
function stage() {
  const tab = mkEl("section"); tab.id = "tab-adv";
  const bar = mkEl("div"); tab.appendChild(bar);
  const btn = {}, pane = {};
  NAMES.forEach((n, i) => { const b = mkEl("button"); b.attrs["data-advtab"] = n; b.className = "advtab" + (i ? "" : " on"); bar.appendChild(b); btn[n] = b; });
  NAMES.forEach((n, i) => { const p = mkEl("div"); p.className = "advpane" + (i ? "" : " on"); p.attrs["data-pane"] = n; if (i) p.attrs.hidden = ""; tab.appendChild(p); pane[n] = p; });
  const inner = mkEl("input"); pane.timeout.appendChild(inner);
  global.$ = (id) => (id === "tab-adv" ? tab : null);
  global.document = {};
  return { tab, btn, pane, inner };
}
const shown = (s) => NAMES.filter((n) => s.pane[n].classList.contains("on") && s.pane[n].getAttribute("hidden") === null);

console.log("[1] 설정 안의 탭 — 하나만 보이고, 버튼 표시가 같이 바뀜");
{
  const s = stage();
  UA.advPane("model");
  ok(shown(s).join() === "model" && ["screen", "base", "timeout", "lang"].every((n) => s.pane[n].getAttribute("hidden") === ""), "모델 탭만 보임(나머지는 hidden)");
  ok(s.btn.model.classList.contains("on") && s.btn.model.getAttribute("aria-selected") === "true" && s.btn.model.getAttribute("tabindex") === "0" && s.btn.screen.getAttribute("aria-selected") === "false" && s.btn.screen.getAttribute("tabindex") === "-1", "탭 버튼 켜짐·화면 읽기 표시");
  UA.advPane("없는 탭");
  ok(shown(s).join() === "screen" && s.tab.__pane === "screen", "모르는 이름이면 '화면'");
  UA.advPane("lang");
  ok(s.tab.__pane === "lang", "고른 탭을 기억(설정 메뉴를 다시 열면 그 탭)");
}

console.log("[2] 다른 화면에서 설정 안의 자리로 — 그 자리가 든 탭을 먼저 연다");
{
  const s = stage();
  UA.advReveal(s.inner);
  ok(shown(s).join() === "timeout", "대기시간 칸으로 가면 대기시간 탭이 열림");
  UA.advPane("screen"); UA.advReveal(s.pane.screen);
  ok(shown(s).join() === "screen", "이미 열린 탭이면 그대로");
  UA.advReveal(null); UA.advReveal({});
  ok(shown(s).join() === "screen", "설정 밖·이상한 대상은 아무것도 안 함");
}

console.log("[3] 탭 버튼 누름 · 좌우 화살표 — 한 번만 건다");
{
  const s = stage();
  s.tab.__pane = "base";
  UA.bindAdvOnce(); UA.bindAdvOnce();
  ok(shown(s).join() === "base" && s.btn.model.listeners.click.length === 1, "처음엔 기억한 탭 · 두 번 걸리지 않음");
  s.btn.lang.fire("click");
  ok(shown(s).join() === "lang", "누르면 그 탭");
  let prevented = 0;
  s.btn.lang.fire("keydown", { key: "ArrowRight", preventDefault() { prevented++; } });
  ok(shown(s).join() === "screen" && s.btn.screen.focused && prevented === 1, "오른쪽 화살표=다음 탭(끝에서 처음으로) · 초점 이동");
  s.btn.screen.fire("keydown", { key: "ArrowLeft" });
  ok(shown(s).join() === "lang", "왼쪽 화살표=이전 탭(처음에서 끝으로)");
  s.btn.lang.fire("keydown", { key: "Enter" });
  ok(shown(s).join() === "lang", "다른 키는 무시");
}

console.log("[4] 웹뷰에 넣는 함수 원문 — 이 파일 밖 값 참조 없음");
{
  const script = UA.advScript();
  ok(!/ui_\w+_1|require\(|exports\./.test(script), "가져온 모듈 참조 없음");
  const fns = new Function(script + "\nreturn { advPane };")();
  const s = stage(); fns.advPane("base");
  ok(shown(s).join() === "base", "원문만으로 실행해도 같은 결과");
  const inOrder = (parts) => { let at = -1; for (const p of parts) { const i = src.indexOf(p, at + 1); if (i <= at) return false; at = i; } return true; };
  ok(inOrder(["  ${setupScript()}\n", "  ${advScript()}\n", "  bindSetupOnce();\n", "  bindAdvOnce();\n"]) && inOrder(["  ${uiSetupCss()}\n", "  ${uiAdvCss()}\n", "</style></head>"]), "extension.ts 가 함수 원문·CSS 를 넣고 한 번 건다");
}

console.log("[5] 화면 배치 — 탭 다섯 · 칸은 옛 것 그대로 제자리 탭에");
{
  const a = src.indexOf('<section id="tab-adv" class="tab-panel">'), b = src.indexOf("</main>", a);
  const v = src.slice(a, b);
  const tabs = [...v.matchAll(/data-advtab="(\w+)"[^>]*>\$\{t\("([^"]+)", "([^"]+)"\)\}/g)].map((m) => m[1] + ":" + m[2] + ":" + m[3]);
  ok(tabs.join("|") === "screen:화면:Appearance|model:모델:Models|base:검증 원칙:Verify principles|timeout:대기시간:Timeout|lang:언어:Language", "탭 다섯(한글·영문) " + tabs.join("|"));
  const paneOf = (id) => { const p = v.indexOf('id="' + id + '"'); const i = v.lastIndexOf('<div class="advpane', p); const m = /data-pane="(\w+)"/.exec(v.slice(i, i + 80)); return p > 0 && m ? m[1] : null; };
  const want = { screen: ["themeGrid", "accentGrid", "contrastSeg", "densitySeg", "obReopen2"], model: ["brainTitle", "mCur", "mModel", "segReason", "saveModel", "modelInheritance", "dsKey", "dsSave", "dsClear", "dsState", "scModel", "scSeg", "scSave", "scClear"], base: ["baseDetails", "baseGlobalWarn", "bTransmit", "bVerify", "bRejudge", "bScout", "bScoutFmt", "saveB", "resetB"], timeout: ["vtMin", "saveVT", "savedVT"], lang: ["langKo", "langEn"] };
  for (const [p, ids] of Object.entries(want)) ok(ids.every((id) => paneOf(id) === p), "'" + p + "' 탭 칸 " + ids.filter((id) => paneOf(id) !== p).join(","));
  ok((v.match(/<div class="advpane on"/g) || []).length === 1 && /<div class="advpane on" data-pane="screen" role="tabpanel">/.test(v) && (v.match(/role="tabpanel" hidden>/g) || []).length === 4, "처음엔 '화면' 탭만 보임");
  ok(/<details class="card baseline" id="baseDetails" style="margin-top:0" open>/.test(v), "단계별 기본 원칙은 자기 탭에서 펼친 채");
  ok(/<div class="advprevbox" aria-hidden="true">/.test(v) && /\$\{t\("미리보기 \(예시\)", "Preview \(example\)"\)\}/.test(v) && !/<button[^>]*>\$\{t\("다시 시도"/.test(v), "미리보기는 예시라 읽기 도구에서 숨김 · 누를 수 있는 버튼 없음");
  for (const t of ["누르면 바로 적용되고 저장돼요.", "도우미 모델·키", "코덱스 두뇌 설정", "검증 대기시간", "Claude Code 두뇌 관리 카드 제거", "전역 언어 — UI·주입 지침·규칙 슬롯의 언어"]) ok(v.includes(t), "옛 글 보존 — " + t);
  ok(src.includes("검증 설정의 <b>Claude·Codex 규칙</b>은") && src.includes("검증 설정의 <b>Codex 구현·검증 규칙</b>은") && !src.includes("위 <b>Claude·Codex 규칙</b>은"), "단계별 기본 원칙 경고=실제 자리(검증 설정)");
}

console.log("[5-2] 칸 안 제목 간격 — 맨 위 제목만 붙이고, 두 번째 제목('도우미 모델·키')은 구역 간격");
{
  const css = UA.uiAdvCss();
  const rules = [...css.matchAll(/#tab-adv \.advpane > \.sec([^{]*)\{([^}]*)\}/g)].map((m) => ({ sel: m[1], body: m[2] }));
  ok(rules.length === 1 && rules[0].sel === ":first-child" && /margin-top:4px/.test(rules[0].body), "좁은 위 여백은 칸의 첫 제목에만 " + JSON.stringify(rules));
  // 모델 탭: 첫 자식=두뇌 제목 · 두뇌 카드 뒤 두 번째 제목=도우미 모델·키(첫 자식이 아니라 좁은 여백 규칙 밖)
  const a = src.indexOf('<div class="advpane" data-pane="model"'), b = src.indexOf('<div class="advpane" data-pane="base"', a);
  const mp = src.slice(a, b);
  const body = mp.slice(mp.indexOf(">") + 1);
  const firstTag = /^\s*<(\w+)[^>]*class="([^"]*)"/.exec(body);
  const heads = [...mp.matchAll(/<h2 class="sec[^"]*">/g)].map((m) => m.index);
  ok(!!firstTag && firstTag[1] === "h2" && /\bsec\b/.test(firstTag[2]) && /^\s*<h2[^>]*>\s*<span id="brainTitle">/.test(body), "모델 탭 첫 자식=두뇌 제목(좁은 여백)");
  ok(heads.length === 2 && mp.slice(heads[1], heads[1] + 120).includes('t("도우미 모델·키"') && mp.indexOf('class="mcard"') < heads[1], "두 번째 제목=도우미 모델·키 · 두뇌 카드 뒤(구역 간격을 받음)");
  ok(/h2\.sec,summary\.sec\{[^}]*margin:28px 0 10px/.test(fs.readFileSync(path.join(ROOT, "src", "ui-theme.ts"), "utf8")), "구역 제목 기본 간격(위 28px)이 살아 있음");
}

console.log("[6] 설정 안의 자리로 가는 길 — 점프·'등록하러 가기'·'설정 열기'");
{
  const i = outExt.indexOf("  function gotoEl(t){"), j = outExt.indexOf("\n  }\n", i);
  const order = [];
  const gotoEl = new Function("document", "advReveal", outExt.slice(i, j + 4) + "\nreturn gotoEl;")({ querySelector: () => null }, (t) => order.push("reveal:" + t.id));
  const t = mkEl("div"); t.id = "vtMin"; t.closest = () => null; t.scrollIntoView = () => order.push("scroll");
  gotoEl(t);
  ok(order.join() === "reveal:vtMin,scroll", "점프=그 자리가 든 탭을 먼저 연 뒤 스크롤");
  ok(src.includes('postMessage({ type: "switchTab", tab: "adv", sub: "model" })') && /if \(ev\.data\.tab === "adv" && ev\.data\.sub && typeof advPane === "function"\) advPane\(String\(ev\.data\.sub\)\);/.test(src), "3트랙 알림 '등록하러 가기'=설정의 모델 탭(키 칸)");
  ok(/const t=document\.querySelector\('\.tabbtn\[data-tab=\\"adv\\"\]'\); if\(t\) t\.click\(\); if \(typeof advPane === "function"\) advPane\("model"\);/.test(src), "지도 담당 줄 '⚙️ 설정 열기'=설정의 모델 탭");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
