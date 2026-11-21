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

console.log("[7] 적용 범위 상자(2026-11-21 사용자 지적) — 코덱스 두뇌 설정=이 프로젝트에만 · 도우미 모델·키=모든 프로젝트 공통");
{
  const a = src.indexOf('<div class="advpane" data-pane="model"'), b = src.indexOf('<div class="advpane" data-pane="base"', a);
  const mp = src.slice(a, b);
  const heads = [...mp.matchAll(/<h2 class="sec[^"]*">[\s\S]*?<\/h2>/g)].map((m) => m[0]);
  const h1 = heads[0] || "", h2 = heads[1] || "";
  // 자리 — 제목 글자 바로 뒤 · 회색 설명 앞(제목이 먼저 읽히고 상자가 그 옆에 붙는다)
  ok(/^<h2[^>]*><span id="brainTitle">\$\{t\("코덱스 두뇌 설정", "Codex Brain Settings"\)\}<\/span> <span class="scopebox proj" id="brainScope" title="\$\{t\("[^"]+", "[^"]+"\)\}">\$\{UI_ICONS\.folder\}<span id="brainScopeLbl">\$\{t\("이 프로젝트에만 적용", "This project only"\)\}<\/span><b id="brainScopeWs"><\/b><\/span> <span class="sub2" id="brainSub">/.test(h1), "두뇌 제목 뒤 '이 프로젝트에만 적용' 상자(폴더 아이콘 · 한글·영문 · 프로젝트 이름 칸) → 그 뒤 회색 설명");
  ok(/^<h2[^>]*>\$\{t\("도우미 모델·키", "Helper models & keys"\)\} <span class="scopebox all" id="helperScope" title="\$\{t\("[^"]+", "[^"]+"\)\}">\$\{UI_ICONS\.globe\}<span>\$\{t\("모든 프로젝트 공통", "Shared by all projects"\)\}<\/span><\/span> <span class="sub2">/.test(h2), "도우미 제목 뒤 '모든 프로젝트 공통' 상자(지구본 아이콘 · 한글·영문) → 그 뒤 회색 설명");
  ok((mp.match(/class="scopebox /g) || []).length === 2 && (src.match(/class="scopebox /g) || []).length === 2, "상자는 모델 탭 두 제목에만(다른 화면에 번지지 않음)");
  // 풀이(마우스를 올리면 보이는 글) — 한글·영문 짝 · 무엇이 번지고 무엇이 안 번지는지 상황으로
  ok(/title="\$\{t\("이 값은 프로젝트\(작업 폴더\)마다 따로 저장돼요\.[^"]*번지지 않아요\.", "Saved separately for each project[^"]*"\)\}"/.test(h1), "두뇌 상자 풀이=프로젝트마다 따로 · 다른 프로젝트로 안 번짐(한글·영문)");
  ok(/title="\$\{t\("이 컴퓨터의 모든 프로젝트 창이 같은 값을 함께 써요\.[^"]*똑같이 적용돼요\.", "Every project window on this computer shares these values\.[^"]*"\)\}"/.test(h2), "도우미 상자 풀이=모든 프로젝트 창이 함께 씀 · 바꾸면 다른 창도 같이(한글·영문)");
  // 같은 뜻을 되풀이하던 회색 꼬리는 뺐고, 정찰 카드 본문의 저장 위치 설명은 그대로
  ok(!/<span class="sub2">[^<]*전역 설정\(모든 프로젝트 공통\)/.test(h2) && !/<span class="sub2">[^<]*global \(shared by all projects\)/.test(h2), "도우미 회색 설명에서 상자와 같은 말(전역 설정·모든 프로젝트 공통) 뺌");
  ok(mp.includes('${t("전역 설정(모든 프로젝트 공통)이고 이 컴퓨터의 브릿지 홈(<code>~/.codex-bridge/scout-codex.json</code>)'), "Codex 정찰 카드 본문의 저장 위치 설명은 그대로");
  // 상자의 뜻이 실제 저장 방식과 맞는다 — 두뇌 설정=폴더별 칸 · 도우미=브릿지 홈 파일 하나(저장 방식이 바뀌면 이 시험이 알린다)
  const bridge = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8").replace(/\r\n?/g, "\n");
  ok(/function modelPrefFor\(links, ws, mode\) \{\n  const key = normWs\(ws\);\n  if \(mode === "codex-codex" && links\.codexCodexModelPrefs && links\.codexCodexModelPrefs\[key\]\) return links\.codexCodexModelPrefs\[key\];\n  return \(links\.modelPrefs && links\.modelPrefs\[key\]\) \|\| \{\};/.test(bridge), "두뇌 설정은 프로젝트 폴더별 칸(modelPrefs[폴더] · 코덱스-코덱스도 폴더별)에서 읽힌다 → '이 프로젝트에만'");
  ok(src.includes('const DEEPSEEK_FILE = path.join(BRIDGE_DIR, "deepseek.json");') && src.includes('const SCOUT_CODEX_FILE = path.join(BRIDGE_DIR, "scout-codex.json");'), "도우미 키·모델은 브릿지 홈 파일 하나씩(deepseek.json · scout-codex.json) → '모든 프로젝트 공통'");
  // 색 — 상태 색(진행·할 일·실패)을 쓰지 않는 중립 상자 · 테두리와 굵은 글자로 눈에 띔
  const css = UA.uiAdvCss();
  const rules = [...css.matchAll(/(#tab-adv \.scopebox[^{]*)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const box = rules.find((r) => r.sel === "#tab-adv .scopebox");
  ok(rules.length === 3 && !!box && /border:1px solid var\(--u-fg3\)/.test(box.body) && /background:var\(--u-raised\)/.test(box.body) && /font-weight:600/.test(box.body) && /color:var\(--u-fg\)/.test(box.body), "상자 모양=중립 테두리·바탕 · 굵은 본문 글자 " + JSON.stringify(rules.map((r) => r.sel)));
  ok(rules.every((r) => !/--u-(act|prog|bad)|vscode-charts|#[0-9a-f]{3,6}\b/i.test(r.body)), "상자 규칙에 상태 색·고정 색 없음");
  ok(/globe: icon\(/.test(fs.readFileSync(path.join(ROOT, "src", "ui-shell.ts"), "utf8")), "지구본 아이콘 정의(src/ui-shell.ts UI_ICONS.globe)");
  // 프로젝트 이름 채우기 — 빌드 산출물 함수와 웹뷰에 넣는 원문 둘 다 실제로 실행(이름 · 보여 준 프로젝트 표식 · 폴더 없음 안내 · 저장 버튼)
  const scopeStage = (hasEl = true) => { const el = { brainScopeWs: { textContent: "옛 값" }, brainScope: { attrs: {}, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } }, brainScopeLbl: { textContent: "옛 글" }, saveModel: { disabled: false } }; global.$ = (id) => (hasEl ? el[id] || null : null); global.T = (ko) => ko; return el; };
  const runAll = (fn, ws, hasEl = true) => { const el = scopeStage(hasEl); fn(ws === undefined ? {} : { workspace: ws }); return el; };
  const runWith = (fn, ws, hasEl = true) => runAll(fn, ws, hasEl).brainScopeWs.textContent;
  ok(runWith(UA.advScope, "d:\\프로그래밍\\코덱드라이버") === " · 코덱드라이버", "윈도 경로 → ' · 코덱드라이버'");
  ok(runWith(UA.advScope, "D:/codex-peek/") === " · codex-peek", "끝 빗금이 있는 경로 → ' · codex-peek'");
  { const e1 = runAll(UA.advScope, "d:\\프로그래밍\\코덱드라이버"); ok(e1.brainScope.getAttribute("data-ws") === "d:\\프로그래밍\\코덱드라이버" && e1.brainScopeLbl.textContent === "이 프로젝트에만 적용" && e1.saveModel.disabled === false, "보여 준 프로젝트를 상자에 적어 둠(저장 버튼이 보냄) · 상자 글 · 저장 켜짐"); }
  { const e0 = runAll(UA.advScope, undefined), e00 = runAll(UA.advScope, ""); ok(e0.brainScopeWs.textContent === "" && e0.brainScope.getAttribute("data-ws") === "" && /^열린 프로젝트 없음 — /.test(e0.brainScopeLbl.textContent) && e0.saveModel.disabled === true && e00.saveModel.disabled === true, "★열린 폴더가 없으면 '열린 프로젝트 없음' 안내 · 저장 버튼 꺼짐(검증 2회차 보완)"); }
  let threw = false; try { runWith(UA.advScope, "D:/x", false); } catch (e) { threw = true; } ok(!threw, "칸이 없는 화면에서도 예외 없음");
  const fns = new Function(UA.advScript() + "\nreturn { advScope };")();
  ok(runWith(fns.advScope, "d:/프로그래밍/에이전트 활용") === " · 에이전트 활용", "웹뷰에 넣는 원문만으로도 같은 결과");
  ok(/safe\(function\(\)\{ renderOverview\(d\); \}\);[^\n]*\n    safe\(function\(\)\{ advScope\(d\); \}\);/.test(src), "자료가 올 때마다 개요 다음에 따로 감싸 부름(한 구획 실패가 다른 구획을 막지 않음)");
  // [검증 2회차 blocker ab-1] 버튼 → 받는 쪽: 화면이 보여 주던 프로젝트에만 저장(멀티루트 창에서 활성 폴더가 바뀐 직후에도) · 폴더 없는 창은 저장 안 함
  ok(/function brainShownWs\(\)\{ const b=\$\("brainScope"\); return b \? String\(b\.getAttribute\("data-ws"\)\|\|""\) : ""; \}/.test(src)
    && src.includes('vscode.postMessage({type:"saveModelPref", model: $("mModel").value.trim(), reasoning: curRS, ws: brainShownWs()});')
    && src.includes('vscode.postMessage({type:"clearCodexCodexModelPref", ws: brainShownWs()})'), "저장·되돌리기 버튼이 보여 주던 프로젝트(data-ws)를 함께 보냄");
  const pick = (s, head) => { const s0 = s.indexOf(head); if (s0 < 0) return ""; let i = s.indexOf("{", s0), dd = 0; for (; i < s.length; i++) { if (s[i] === "{") dd++; else if (s[i] === "}") { dd--; if (dd === 0) return s.slice(s0, i + 1); } } return ""; };
  const hA = outExt.indexOf('if (m?.type === "saveModelPref") {'), hB = outExt.indexOf('if (m?.type === "saveVerifyTimeout")', hA);
  const handler = hA > 0 && hB > hA ? outExt.slice(hA, hB) : "";
  const dp = pick(outExt, "function displayedProjectWs("), bw = pick(outExt, "function boundCardWs("), nw = pick(outExt, "function normWs(");
  ok(handler.length > 0 && dp && bw && nw, "산출물에서 저장·되돌리기 처리와 결속 함수를 꺼냄");
  const runHost = (folders, active, msg) => {
    const log = { warns: [], saved: [], cleared: [], results: [], posts: 0 };
    const vs = { workspace: { workspaceFolders: folders.map((f) => ({ uri: { fsPath: f } })) }, window: { showWarningMessage(x) { log.warns.push(x); }, showErrorMessage(x) { log.warns.push("오류:" + x); } } };
    const B = new Function("vscode", "tE", "path", "dashboardWorkspace", nw + "\n" + dp + "\n" + bw + "\nreturn boundCardWs;")(vs, (ko) => ko, path.win32, () => (folders.length ? active : null));
    const self = { post() { log.posts++; }, onChange() {}, panel: { webview: { postMessage(x) { log.results.push(x); } } } };
    new Function("m", "vscode", "tE", "boundCardWs", "loadContract", "setModelPref", "clearCodexCodexModelPref", "let lastDriftSync = 1;\n" + handler).call(self, msg, vs, (ko) => ko, B, () => ({ harnessMode: "claude-codex" }), (ws, mode, model, rs) => { log.saved.push([ws, model, rs]); return true; }, (ws) => { log.cleared.push(ws); return true; });
    return log;
  };
  { const L1 = runHost(["D:\\Alpha", "D:\\Beta"], "D:\\Beta", { type: "saveModelPref", model: "m-a", reasoning: "high", ws: "D:\\Alpha" });
    ok(L1.saved.length === 1 && L1.saved[0][0] === "D:\\Alpha" && L1.warns.length === 0 && L1.results[0] && L1.results[0].ok === true, "★활성 폴더가 Beta 로 바뀐 뒤에도 Alpha 화면의 저장은 Alpha 에(검증 2회차 반례)"); }
  { const L2 = runHost(["D:\\Alpha"], "D:\\Alpha", { type: "saveModelPref", model: "m", reasoning: "", ws: "D:\\Gone" });
    ok(L2.saved.length === 0 && L2.warns.length === 1 && L2.warns[0].includes("아무것도 바꾸지 않았어요") && L2.results[0] && L2.results[0].ok === false, "보여 주던 프로젝트가 이 창에 없으면 저장 안 함 · 알림 · 실패 결과"); }
  { const L3 = runHost([], null, { type: "saveModelPref", model: "m", reasoning: "", ws: "" });
    ok(L3.saved.length === 0 && L3.warns.length === 1 && L3.warns[0].startsWith("열린 프로젝트 폴더가 없어 두뇌 설정을 저장하지 않았어요") && L3.results[0] && L3.results[0].ok === false, "★폴더 없는 창은 저장 안 함('.' 칸에 쓰지 않음) · 알림 · 실패 결과(검증 2회차 보완)"); }
  // [검증 3회차 blocker ab-2] 첫 자료 전(프로젝트가 아직 상자에 없음) — 빈 값이 활성 폴더의 기존 설정을 지우던 길
  { const L4 = runHost(["D:\\Alpha", "D:\\Beta"], "D:\\Beta", { type: "saveModelPref", model: "", reasoning: "", ws: "" }), L4b = runHost(["D:\\Alpha"], "D:\\Alpha", { type: "saveModelPref", model: "", reasoning: "" });
    ok(L4.saved.length === 0 && L4.warns.length === 1 && L4.warns[0].startsWith("화면이 아직 이 프로젝트를 다 불러오지 않아") && L4.results[0] && L4.results[0].ok === false && L4b.saved.length === 0 && L4b.results[0].ok === false, "★프로젝트가 안 실린 저장(첫 자료 전 · 빈 ws 나 칸 없음)은 활성 폴더에 쓰지 않고 거절(검증 3회차 반례 — Beta 설정이 안 지워짐)"); }
  ok(src.includes('<button id="saveModel" disabled>${t("두뇌 설정 저장", "Save brain settings")}</button>'), "저장 버튼은 처음엔 꺼져 있다가 advScope 가 프로젝트를 적은 뒤 켜짐");
  { const L5 = runHost(["D:\\Alpha", "D:\\Beta"], "D:\\Beta", { type: "clearCodexCodexModelPref", ws: "D:\\Alpha" }), L6 = runHost(["D:\\Alpha"], "D:\\Alpha", { type: "clearCodexCodexModelPref", ws: "D:\\Gone" }), L7 = runHost(["D:\\Alpha"], "D:\\Alpha", { type: "clearCodexCodexModelPref", ws: "" });
    ok(L5.cleared.length === 1 && L5.cleared[0] === "D:\\Alpha" && L6.cleared.length === 0 && L6.posts === 1 && L7.cleared.length === 0 && L7.posts === 1, "되돌리기도 보여 주던 프로젝트에만 · 이 창에 없거나 안 실렸으면 아무것도 안 함"); }
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
