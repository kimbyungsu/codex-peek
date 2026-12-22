// 처음 설정(시작 안내) — 사용자 승인 2026-11-08: 시안 A·B · 개요 맨 위에만 · 3트랙 의미 보강 자동 실행 동의는 꼭 할 단계(3트랙 기본 흐름)
// 판정(obModel)·그리기(renderOnboardV2)는 src/ui-onboard.ts · 빌드된 함수를 최소 대역 위에서 실행한다. 기본 묶음 문구는 옛 시험(session-pin ·
// codex-hook-stage · codex-hook-trust-recheck)이 그대로 확인하고, 여기서는 3트랙 묶음 · 그리기 · 개요 연결 · 확장 연결을 본다.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const OB = require(path.join(ROOT, "out", "ui-onboard.js"));
const SH = require(path.join(ROOT, "out", "ui-shell.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const mkEl = (tag) => ({ tag, children: [], style: {}, attrs: {}, textContent: "", className: "", innerHTML: "", appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; } });
let els = {};
const reset = (en) => { els = {}; global.$ = (id) => (els[id] = els[id] || mkEl("div")); global.T = (ko, e) => (en ? e : ko); global.document = { createElement: mkEl }; delete global.scoutName; };
reset();

// 3트랙 켜짐 · 기본 묶음은 다 된 프로젝트(3트랙 단계만 보려고)
const base = { contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "on" }, codexReady: true, linkedId: "v1", linkedSessionInfo: { found: true, lastUsedTs: Date.UTC(2026, 10, 1) }, onboardDismissed: false,
  mapCurrent: { source: "v2" }, mapSetup: { consented: true, building: false, repo: "D:\\r", ws: "d:/w", slot: "ko" },
  scoutArm: { raw: null, eff: "self", hasKey: false, ready: true }, mapMode: { raw: "precision", mode: "precision" },
  enrich: { consentSt: "ok", selfAuto: false, paidMode: "precision" }, mapReadiness: { precision: { ok: true }, economy: { ok: false, reason: "not-probed" }, self: { ok: false, reason: "not-probed" } } };
const step = (m, id) => m.basic.concat(m.scout).find((s) => s.id === id);

console.log("[1] 3트랙 꺼짐 — 3트랙은 단계로 세지 않고 '선택' 안내만");
{
  const m = OB.obModel({ ...base, contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "off" } });
  ok(!m.scoutOn && m.scout.length === 0 && m.total === 2 && m.allDone, "2트랙 · 기본 2단계(세션·검증 켜기) 다 됨 → 끝남(3트랙 미설정은 남은 설정이 아님 · Codex 실행 파일은 참고 단계)");
  const mc = OB.obModel({ ...base, contract: { harnessMode: "codex-codex", codexVerifyMode: "always", scoutMode: "off" }, implementerId: "i1", codexHookReady: true });
  ok(mc.total === 3 && mc.allDone, "Codex↔Codex 는 강제 훅까지 3단계");
  // Codex 1회차 지적 f-cf4e5d6b — 실행 파일 경로를 못 찾아도(PATH 로 씀) 옛 완료 조건(세션·검증 켜기·강제 훅)대로 끝남
  const mp = OB.obModel({ ...base, codexReady: false, contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "off" } });
  ok(mp.allDone && mp.remaining === 0 && step(mp, "ob1").optional === true && step(mp, "ob1").done === false, "PATH 로 Codex 를 쓰는 정상 설정 → 끝남(참고 단계는 세지 않음)");
  reset(); OB.renderOnboardV2({ ...base, codexReady: false, onboardDismissed: true, contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "off" } });
  ok(els.onboard.style.display === "none", "그 상태에서 닫아 두면 숨은 채 그대로(다시 펼쳐지지 않음)");
  reset(); OB.renderOnboardV2({ ...base, codexReady: false, linkedId: null, contract: { harnessMode: "claude-codex", verifyMode: "always", scoutMode: "off" } });
  ok(els.ob1.className === "obstep info" && els.ob1.innerHTML.includes("PATH의 codex로 시도") && els.obCount.textContent === "2개 중 1개 끝남", "남은 설정이 있을 땐 참고 단계로 보임(할 일 색 아님 · 수에 안 셈) — " + els.obCount.textContent);
}

console.log("[2] 3트랙 켜짐 — 프로젝트 지도 단계");
{
  const has = OB.obModel(base);
  ok(has.scoutOn && has.total === 5 && has.allDone, "지도 있음 · 탐색·보강 준비 됨 → 5단계 다 끝남");
  const noC = OB.obModel({ ...base, mapCurrent: { source: "none" }, mapSetup: { ...base.mapSetup, consented: false } });
  const s5 = step(noC, "ob5");
  ok(!s5.done && s5.head === "아직 없어요" && s5.act && s5.act.msg === "mapConsentAsk" && s5.act.ws === "d:/w" && s5.act.lang === "ko" && s5.act.repo === "D:\\r" && s5.act.btn === "동의하고 만들기", "지도 없음 · 동의 없음 → '동의하고 만들기'(보이던 프로젝트·언어·저장소를 함께)");
  ok(noC.remaining === 1 && !noC.allDone, "남은 설정 1");
  const okC = step(OB.obModel({ ...base, mapCurrent: { source: "none" } }), "ob5");
  ok(!okC.done && okC.act.msg === "mapConsentAsk" && okC.act.btn === "지금 만들기", "지도 없음 · 동의 있음 → '지금 만들기'");
  const bld = step(OB.obModel({ ...base, mapCurrent: { source: "none" }, mapSetup: { ...base.mapSetup, building: true } }), "ob5");
  ok(!bld.done && bld.prog === true && !bld.act, "만드는 중 → 진행 중(끝으로 세지 않음 · 버튼 없음)");
  const blk = step(OB.obModel({ ...base, mapCurrent: { source: "blocked" } }), "ob5");
  ok(!blk.done && blk.act && blk.act.go === "vsMapFold" && blk.act.btn === "프로젝트 지도 담당 ›" && /프로젝트 지도 담당 칸에서/.test(blk.rest), "지도를 못 읽음 → 프로젝트 지도 담당으로(단추 이름도 — 정찰 탭 '나')");
  const leg = step(OB.obModel({ ...base, mapCurrent: { source: "legacy" } }), "ob5");
  ok(leg.done, "옛 형식 지도도 '있음'");
  const noSetup = step(OB.obModel({ ...base, mapCurrent: { source: "none" }, mapSetup: null }), "ob5");
  ok(!noSetup.done && noSetup.act && noSetup.act.go === "vsMapFold" && !noSetup.act.msg, "동의 판독 자료가 없으면(옛 확장) 지도 담당으로만 보냄");
}

console.log("[3] 3트랙 켜짐 — 탐색 담당 단계");
{
  global.scoutName = (k) => ({ self: "기본 정찰(Claude)", deepseek: "DeepSeek 정찰", codex: "Codex 정찰" })[k] || k;
  const dk = step(OB.obModel({ ...base, scoutArm: { raw: "deepseek", eff: "self", hasKey: false, ready: true } }), "ob6");
  ok(!dk.done && dk.head === "DeepSeek 정찰 키가 없어요" && /기본 정찰\(Claude\)이 대신/.test(dk.rest) && dk.act.go === "dsKey", "DeepSeek 을 골랐는데 키 없음 → '키 등록'(설정 → 모델의 키 칸)");
  const cx = step(OB.obModel({ ...base, scoutArm: { raw: "codex", eff: "self", hasKey: false, ready: true } }), "ob6");
  ok(!cx.done && /Codex 정찰 준비가 안 됐어요/.test(cx.head) && cx.act.go === "scoutArmRow" && cx.act.btn === "정찰 담당 ›" && cx.label === "정찰 담당", "고른 담당이 대신 맡겨짐(키 말고 다른 이유) → 정찰 담당 줄(단추 '정찰 담당 ›' — 정찰 탭 '나'에서 '지도 담당 ›'과 나눔)");
  const nr = step(OB.obModel({ ...base, scoutArm: { raw: "codex", eff: "codex", hasKey: false, ready: false } }), "ob6");
  ok(!nr.done && /준비 점검이 필요해요/.test(nr.head) && nr.act.go === "scoutArmRow" && nr.act.btn === "정찰 담당 ›", "준비 안 됨 → 준비 점검(정찰 담당 줄)");
  const fine = step(OB.obModel({ ...base, scoutArm: { raw: "deepseek", eff: "deepseek", hasKey: true, ready: true } }), "ob6");
  ok(fine.done && fine.head === "DeepSeek 정찰", "고른 담당이 그대로 맡고 준비됨 → 끝남");
  delete global.scoutName;
}

console.log("[4] 3트랙 켜짐 — 의미 보강 담당(자동 실행 동의는 꼭 할 단계 · 동의 판정은 실행기와 같음)");
{
  const noConsent = step(OB.obModel({ ...base, enrich: { consentSt: "ok", selfAuto: false, paidMode: null } }), "ob7");
  ok(!noConsent.done && /정밀형\(Codex\) · 자동 실행 동의 없음/.test(noConsent.head) && noConsent.act.go === "mapModeRow" && noConsent.act.btn === "프로젝트 지도 담당 ›", "정밀형 · 동의 없음 → 남은 설정(프로젝트 지도 담당)");
  const other = step(OB.obModel({ ...base, enrich: { consentSt: "ok", selfAuto: false, paidMode: "economy" } }), "ob7");
  ok(!other.done, "다른 방식에 대한 동의는 이 방식의 동의가 아님(실행기 판정 paidMode===mode)");
  const notReady = step(OB.obModel({ ...base, mapReadiness: { precision: { ok: false, reason: "not-probed" } } }), "ob7");
  ok(!notReady.done && /담당 준비 점검 전/.test(notReady.head), "동의 있음 · 준비 점검 전 → 남은 설정");
  const selfOk = step(OB.obModel({ ...base, mapMode: { raw: null, mode: "self" }, enrich: { consentSt: "ok", selfAuto: true, paidMode: null } }), "ob7");
  ok(selfOk.done && /기본\(Claude\)/.test(selfOk.head), "기본(Claude) · 자동 실행 동의 → 끝남(기본은 준비 점검으로 멈추지 않음)");
  const selfNo = step(OB.obModel({ ...base, mapMode: { raw: null, mode: "self" }, enrich: { consentSt: "ok", selfAuto: false, paidMode: "precision" } }), "ob7");
  ok(!selfNo.done, "기본(Claude) · 자기 동의 없음 → 남은 설정");
  const noEnrich = step(OB.obModel({ ...base, enrich: null }), "ob7");
  ok(!noEnrich.done, "자동 보강 자료를 못 읽으면 끝남으로 세지 않음");
  const all = OB.obModel({ ...base, mapCurrent: { source: "none" }, mapSetup: { ...base.mapSetup, consented: false }, scoutArm: { raw: "deepseek", eff: "self", hasKey: false, ready: true }, enrich: { consentSt: "ok", selfAuto: false, paidMode: null }, linkedId: null, contract: { ...base.contract, verifyMode: "off" } });
  ok(all.total === 5 && all.done === 0 && all.remaining === 5, "시안 A 상황 → 5개 중 0개 끝남 · 남은 5");
}

console.log("[5] 그리기");
{
  reset();
  const d = { ...base, mapCurrent: { source: "none" }, mapSetup: { consented: false, building: false, repo: 'D:\\a"b<c>', ws: 'd:/w"x', slot: "ko" }, enrich: { consentSt: "ok", selfAuto: false, paidMode: null } };
  OB.renderOnboardV2(d);
  ok(els.onboard.className === "onboard incomplete" && els.onboard.style.display === "" && els.obSteps.style.display === "" && els.obDone.style.display === "none", "남은 설정이 있으면 상자와 단계표");
  ok(els.obTitle.textContent === "처음 설정" && els.obCount.textContent === "5개 중 3개 끝남" && els.obBar.style.width === "60%", "제목 · 진행 숫자 · 막대(" + els.obCount.textContent + " · " + els.obBar.style.width + ")");
  ok(els.ob5.style.display === "" && els.ob6.style.display === "" && els.ob7.style.display === "" && els.obOpt.style.display === "none" && els.obG2Tag.textContent === "켜져 있음", "3트랙 켜짐 → 3트랙 단계 보임 · 선택 안내 숨김");
  const h5 = els.ob5.innerHTML;
  ok(/obstep todo/.test(els.ob5.className) && h5.includes('data-msg="mapConsentAsk"') && h5.includes('data-ws="d:/w&quot;x"') && h5.includes('data-repo="D:\\a&quot;b&lt;c&gt;"') && h5.includes('data-lang="ko"'), "지도 버튼 — 확장 처리 메시지 · 값은 속성 안전하게(따옴표·꺾쇠)");
  ok(/obstep done/.test(els.ob1.className) && els.ob4.style.display === "none", "끝난 단계는 끝남 표시 · Codex↔Codex 가 아니면 강제 훅 줄 숨김");
  reset(); global.scoutName = () => '<img src=x onerror="1">';
  OB.renderOnboardV2({ ...base, scoutArm: { raw: "deepseek", eff: "self", hasKey: false, ready: true } });
  ok(!els.ob6.innerHTML.includes("<img") && els.ob6.innerHTML.includes("&lt;img"), "브릿지에서 온 이름도 글자로만 넣음");
  delete global.scoutName;
  reset();
  OB.renderOnboardV2({ ...base, contract: { ...base.contract, scoutMode: "off" }, linkedId: null });
  ok(els.ob5.style.display === "none" && els.ob6.style.display === "none" && els.ob7.style.display === "none" && els.obOpt.style.display === "" && els.obG2Tag.textContent === "꺼져 있음 · 선택", "3트랙 꺼짐 → 3트랙 단계 숨김 · '선택' 안내");
  reset();
  OB.renderOnboardV2(base);
  ok(els.onboard.className === "onboard complete" && els.obTitle.textContent === "준비 끝 ✓" && els.obSteps.style.display === "none" && els.obClose.style.display === "" && els.obProg.style.display === "none", "다 끝났고 아직 안 닫음 → '준비 끝 ✓' 한 줄과 닫기");
  reset();
  OB.renderOnboardV2({ ...base, onboardDismissed: true });
  ok(els.onboard.style.display === "none" && els.obMain.style.display === "none" && els.obReopen.style.display === "none", "다 끝났고 닫음 → 상자 전체 숨김(다시 보기는 설정 → 화면)");
  reset(true);
  OB.renderOnboardV2({ ...base, linkedId: null });
  ok(els.obTitle.textContent === "Getting started" && els.obCount.textContent === "4 of 5 done", "영문 — " + els.obCount.textContent);
}

console.log("[6] 개요 제목과 메뉴 숫자 — 같은 판정(obModel)");
{
  reset();
  els.ovHeadline = mkEl("h1"); els.ovSubline = mkEl("p");
  SH.ovHeadline({ contract: { scoutMode: "on" } }, "always", 5, null, 1, 5);
  ok(els.ovHeadline.textContent === "처음 설정이 5개 남았어요" && els.ovSubline.textContent === "끝내면 매 턴 자동 검증과 프로젝트 지도 자동 보강이 돌아요. 정할 것도 1건 있어요.", "남은 설정이 있으면 제목이 먼저 말함 — " + els.ovSubline.textContent);
  SH.ovHeadline({ contract: { scoutMode: "off" } }, "always", 5, null, 0, 2);
  ok(els.ovHeadline.textContent === "처음 설정이 2개 남았어요" && els.ovSubline.textContent === "끝내면 매 턴 자동 검증이 돌아요.", "2트랙 부제");
  SH.ovHeadline({ contract: { scoutMode: "on" } }, "always", 5, null, 2, 0);
  ok(els.ovHeadline.textContent === "정할 것이 2건 있어요", "다 끝났으면 종전 제목");
  SH.ovHeadline({ contract: { scoutMode: "on" } }, "always", 5, { key: "codex-gen", round: 2 }, 0, 3);
  ok(els.ovHeadline.textContent === "처음 설정이 3개 남았어요" && /Codex가 검증하고 있어요/.test(els.ovSubline.textContent), "진행 중이면 부제는 진행 표시(설계 §3-3 · 제목은 남은 설정)");
  const shSrc = fs.readFileSync(path.join(ROOT, "src", "ui-shell.ts"), "utf8");
  ok(/const om = obModel\(d\); obLeft = om && !om\.allDone \? om\.remaining : 0;/.test(shSrc) && /nb\.textContent = String\(tot \+ obLeft\); nb\.style\.display = tot \+ obLeft \? "" : "none";/.test(shSrc) && /ovHeadline\(d, vm, cap, live, tot, obLeft\);/.test(shSrc), "메뉴 '개요' 숫자=정할 것+남은 설정 · 제목에 같은 수");
}

console.log("[7] 확장 연결 — 개요에만 · 버튼 처리 · 동의 창 · 자료");
{
  const ov = src.slice(src.indexOf('<div id="tab-overview"'), src.indexOf('<div id="tab-verify"'));
  ok(ov.indexOf('id="onboard"') > ov.indexOf('id="ovHeadline"') && ov.indexOf('id="onboard"') < ov.indexOf('id="ovCardsSec"'), "개요 제목 바로 아래 · 정할 것 카드 위");
  ok(src.split('id="onboard"').length === 2, "시작 안내 칸은 한 곳뿐(전역부에서 뺌)");
  for (const id of ["obReopen", "obMain", "obTitle", "obClose", "obSteps", "ob1", "ob2", "ob3", "ob4", "obDone", "ob5", "ob6", "ob7", "obOpt", "obG2Tag", "obBar", "obCount", "obProg", "obLead"]) if (!ov.includes('id="' + id + '"')) ok(false, "칸 " + id + " 있음");
  ok(true, "옛 칸 이름 10개 유지 + 새 칸");
  ok(src.includes("safe(function(){ renderOnboardV2(d); });") && !src.includes('const ob=$("onboard"); if(!ob) return;'), "화면 코드는 새 함수만 부름(옛 덩어리 없음)");
  ok(/\$\{uiPagesCss\(\)\}\n  \$\{uiOnboardCss\(\)\}\n<\/style><\/head>/.test(src) && /\$\{advScript\(\)\}\n  \$\{onboardScript\(\)\}\n/.test(src) && !src.includes("obpulse"), "CSS·함수 주입 · 옛 깜빡임 규칙 없음");
  ok(/const mg = ev\.target\.closest\("\[data-msg\]"\);\n    if \(mg\) \{ mg\.disabled = true; vscode\.postMessage\(\{type:mg\.getAttribute\("data-msg"\), ws:mg\.getAttribute\("data-ws"\)\|\|undefined, lang:mg\.getAttribute\("data-lang"\)\|\|undefined, repo:mg\.getAttribute\("data-repo"\)\|\|undefined\}\); return; \}/.test(src), "확장 처리 버튼 — 보이던 프로젝트·언어·저장소를 실어 보냄 · 두 번 못 누름");
  ok(/m\?\.type === "mapConsentAsk"\) \{ const wsC = boundCardWs\(m\.ws\); const lgC = wsC \? boundCardSlot\(m\.lang\) : null; if \(wsC && lgC\) startMapFromUi\(wsC, lgC, m\.repo\)/.test(src), "지도 버튼 메시지는 보이던 프로젝트·언어 칸으로만(지도 카드 공통 규칙)");
  const fn = src.slice(src.indexOf("async function startMapFromUi("), src.indexOf("// probe용 codex 실행 해석"));
  ok(fn.length > 200 && /trySpawnMapBootstrap\(ws, grant, slotLang, t9\.repo \|\| undefined\);/.test(fn), "지도 만들기는 보이던 언어 칸으로 · 확인한 저장소일 때만(expectRepo)");
  ok(/function trySpawnMapBootstrap\(ws: string, grantRepos: string\[\], slot\?: Lang, expectRepo\?: string\): any \{/.test(src) && /mb\.parentSignals\(ws, slot\)/.test(src) && /const r9 = mb\.maybeSpawnBootstrap\(ws, slot, expectRepo, "button"\);[^\n]*\n    if \(r9 && r9\.reason === "target-changed"\) vscode\.window\.showWarningMessage/.test(src), "기동 함수가 언어 칸·확인한 저장소(·시작 주체=단추 — C-5)를 지도 준비 판정까지 넘기고, 대상이 바뀌었으면 알림(지도 준비 쪽 결속은 map-prep-stop [7])");
  ok(/const lead = stage === "onboard" \? tE\("정찰 대상 저장소", "The scout target repository"\) : tE\("새로 고른 정찰 대상 저장소", "The newly chosen scout target repository"\);/.test(src), "시작 안내에서 띄우는 동의 창은 '새로 고른' 없이");
  ok(/mapSetup: \(\(\) => \{\n      if \(!ws\) return null;\n      try \{\n        if \(loadContract\(ws\)\.scoutMode !== "on"\) return null;\n        const t9 = mapConsentTargetExt\(ws\);/.test(src) && /pidState\(rsd9\.pid\) !== "dead"/.test(src), "자료 mapSetup — 3트랙에서만 · 3트랙 켤 때와 같은 동의 판독 · 만드는 중=살아 있는 지도 준비");
}

(async () => {
console.log("[8] 지도 버튼 실제 실행 — 동의 창을 기다리는 사이 언어·대상이 바뀌면 아무것도 안 함(Codex 1회차 지적 f-4eb51b23 재현)");
{
  const outJs = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8").replace(/\r\n?/g, "\n");
  const a = outJs.indexOf("async function startMapFromUi(");
  let i = outJs.indexOf("{", a), dep = 0; for (; i < outJs.length; i++) { if (outJs[i] === "{") dep++; else if (outJs[i] === "}" && --dep === 0) break; }
  const body = outJs.slice(a, i + 1);
  ok(a > 0 && body.length > 200, "(전제) 빌드된 함수 꺼냄");
  const norm = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
  // 상황: lang=지금 언어 칸, target[lang]=그 칸의 정찰 대상, consented=동의 여부 · dialog=창이 떠 있는 동안 일어나는 일
  const run = async (o) => {
    const st = { lang: "ko", target: { ko: "A", en: "B" }, consented: { A: false, B: true }, ...o.state };
    const calls = { spawn: [], warn: [], ask: 0, told: 0 };
    const env = {
      mapConsentTargetExt: (ws, lang) => { const r = st.target[lang]; return { repo: r, consented: !!st.consented[r] }; },
      askMapConsentExt: async () => { calls.ask++; if (o.dialog) o.dialog(st); return o.answer !== false; },
      trySpawnMapBootstrap: (ws, grant, slot, expect) => calls.spawn.push({ ws, grant: grant.slice(), slot, expect, repoBySlot: st.target[slot] }),
      tellMapMakeResult: async () => { calls.told++; },
      loadLangExt: () => st.lang, normWs: norm, tE: (ko) => ko,
      vscode: { window: { showWarningMessage: (m) => calls.warn.push(m) }, commands: { executeCommand: () => {} } },
    };
    const f = new Function(...Object.keys(env), body + "\nreturn startMapFromUi;")(...Object.values(env));
    await f("d:/w", o.slot || "ko", o.shown === undefined ? "A" : o.shown);
    return calls;
  };
  const ok1 = await run({});
  ok(ok1.ask === 1 && ok1.spawn.length === 1 && ok1.spawn[0].grant.join() === "A" && ok1.spawn[0].slot === "ko" && ok1.spawn[0].repoBySlot === "A" && ok1.spawn[0].expect === "A", "동의 → 그 저장소에 동의 기록·그 언어 칸·확인한 저장소(A)로만 기동");
  ok(ok1.told === 1, "띄운 뒤 결과를 말하는 함수로 이어짐");
  const lang = await run({ dialog: (st) => { st.lang = "en"; } });
  ok(lang.spawn.length === 0 && lang.warn.length === 1, "창 대기 중 다른 창이 언어를 바꿈 → 기동 0 · 알림(재현: 종전엔 B 기동)");
  const tgt = await run({ dialog: (st) => { st.target.ko = "B"; } });
  ok(tgt.spawn.length === 0 && tgt.warn.length === 1, "창 대기 중 같은 칸의 정찰 대상이 A→B → 기동 0 · 알림");
  const cancel = await run({ answer: false });
  ok(cancel.spawn.length === 0 && cancel.warn.length === 0, "취소 → 아무것도 안 함");
  const has = await run({ state: { consented: { A: true, B: true } } });
  ok(has.ask === 0 && has.spawn.length === 1 && has.spawn[0].grant.length === 0 && has.spawn[0].slot === "ko" && has.spawn[0].expect === "A", "이미 동의 → 창 없이 그 언어 칸·확인한 저장소로 기동(동의 기록 새로 안 함)");
  const moved = await run({ shown: "C" });
  ok(moved.ask === 0 && moved.spawn.length === 0 && moved.warn.length === 1, "화면이 보이던 저장소와 지금 저장소가 다름 → 창도 기동도 없음");
}

console.log("[9] 지금 만들기를 누르면 늘 결과를 말함(tellMapMakeResult 실물 · D-2026-12-22-map-order-ws)");
{
  const outJs = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8").replace(/\r\n?/g, "\n");
  const cut = (h) => { const a = outJs.indexOf(h); let i = outJs.indexOf("{", a), dep = 0; for (; i < outJs.length; i++) { if (outJs[i] === "{") dep++; else if (outJs[i] === "}" && --dep === 0) break; } return outJs.slice(a, i + 1); };
  const body = cut("function mapDraftWhy(") + "\n" + cut("async function tellMapMakeResult(");
  // 상황: v2=지금 정식 지도인가 · up=정기 처리와 같은 함수가 하는 일(true=바꾸고 전환 알림) · aa=전환 판정 · stop=지도 준비 멈춤
  const press = async (o, r) => {
    const st = { v2: !!o.v2 }, said = [], noticed = new Set();
    const env = { MAP_MAKE_WAIT_MS: 3000, normWs: (x) => x, autoCutoverNotified: noticed, path, BRIDGE_DIR: "/b", mapAdapters: () => ({ approvedViewFor: () => ({ source: st.v2 ? "v2" : "legacy" }) }),
      require: (p) => (/map-bootstrap/.test(p) ? { parentSignals: () => ({ rs: { st: "ok", data: { phase: "done", doneAt: new Date().toISOString() } } }), bootstrapRunStop: () => (o.stop ? { state: "bootstrap-failed" } : null) } : { autoCutoverAssess: () => o.aa || { state: "no", key: "no-draft" } }),
      mapCutoverUpkeepUncached: (repo) => { if (o.up) { st.v2 = true; noticed.add(repo); said.push("(전환 알림)"); } }, tE: (ko) => ko, vscode: { window: { showInformationMessage: (m) => said.push(m), showWarningMessage: (m) => said.push(m) } } };
    await new Function(...Object.keys(env), body + "\nreturn tellMapMakeResult;")(...Object.values(env))("w", "r", "ko", r, Date.now() - 1000);
    return said;
  };
  const ready = { spawned: false, reason: "ready" };
  ok((await press({ up: true }, ready)).join() === "(전환 알림)", "★초안이 이미 있으면 그 자리에서 정식 지도로 바꾸고 한 번만 알림(종전: 아무 일도 없어 보임)");
  ok((await press({ v2: true, up: true }, { spawned: true })).join() === "(전환 알림)", "준비 실행이 먼저 정식 지도로 바꿔 두었어도 전환 알림 하나만(같은 말을 두 번 하지 않음)");
  ok((await press({ v2: true }, ready)).join() === "지도가 이미 최신이라 새로 만들 것이 없어요.", "이미 최신이면 그렇다고 말함");
  ok((await press({ aa: { state: "no", key: "unfinished" } }, ready)).join() === "지도 초안은 만들어졌는데 아직 쓰지 못하고 있어요 — 까닭: 끝나지 않은 지도 수정이 남아 있어요", "초안에서 막히면 까닭을 말함");
  ok(/^지도 준비가 멈췄어요/.test((await press({ stop: true }, { spawned: true })).join()) && /스스로 다시 해요/.test((await press({}, { spawned: false, reason: "spawn-failed" })).join()), "만들다 실패하거나 띄우지 못해도 말함");
  const st = step(OB.obModel({ ...base, mapCurrent: { source: "none" }, mapSetup: { ...base.mapSetup, draft: { ko: "초안 파일을 읽을 수 없어요", en: "x" } } }), "ob5");
  ok(st.done === false && st.head === "지도 초안은 만들어졌는데 아직 쓰지 못하고 있어요" && st.rest === "까닭: 초안 파일을 읽을 수 없어요" && st.act.go === "vsMapFold", "처음 설정 상자: 초안에서 멈추면 '아직 없어요' 대신 까닭을 보임");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
