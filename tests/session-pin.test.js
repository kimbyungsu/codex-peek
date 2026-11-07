// 세션 칸·시작하기 — 이 창에 연결된 세션이 오래돼도 보이고, 대화 파일이 없으면 '연결됨'이라 하지 않는다(사용자 실보고 2026-11-03 tradegold · 개선 지시 2026-11-04)
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8").replace(/\r\n?/g, "\n");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const pick = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
const mkEl = (tag) => { const o = { tag, children: [], style: {}, attrs: {}, textContent: "", className: "", title: "", innerHTML: "", appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, replaceChildren() { this.children = []; }, addEventListener() {} }; return o; };
const walk = (root) => { const out = []; const w = (x) => { out.push(x.textContent || ""); (x.children || []).forEach(w); }; w(root); return out.join(" | "); };

console.log("[1] 세션 칸 목록(순수 함수 — 산출물에서 꺼내 호출)");
{
  const list = new Function(pick(outSrc, "function sessionListFor(") + "\nreturn sessionListFor;")();
  const roll = Array.from({ length: 58 }, (_, i) => ({ id: "s" + i }));
  const none = new Set();
  const ids = (a) => a.map((r) => r.id);
  // tradegold 상황: 연결 세션이 최근 순 28번째(상위 12 밖)
  const r1 = list(roll, none, ["s27"], 12);
  ok(r1.length === 12 && r1[0].id === "s27", "★연결 세션이 최근 12개 밖이어도 맨 위에 보이고 전체는 12개(tradegold 상황)");
  ok(ids(r1).slice(1).join() === ids(roll).slice(0, 11).join(), "나머지는 최근 순 그대로");
  ok(!ids(roll.slice(0, 12)).includes("s27"), "(대조) 고정 없이 앞 12개만 자르면 연결 세션이 빠짐 — 고치기 전 동작");
  const r2 = list(roll, none, ["s3"], 12);
  ok(r2[0].id === "s3" && ids(r2).filter((x) => x === "s3").length === 1 && r2.length === 12, "연결 세션이 이미 12개 안이면 맨 위로 옮기고 중복 없음");
  const r3 = list(roll, none, ["s40", "s50"], 12);
  ok(r3[0].id === "s40" && r3[1].id === "s50" && r3.length === 12, "검증·구현 세션 둘 다 고정(순서 유지) · 전체 상한 유지");
  ok(list(roll, none, ["s40", "s40"], 12).filter((r) => r.id === "s40").length === 1, "같은 세션을 두 번 넘겨도 한 줄");
  ok(ids(list(roll, none, [null, undefined, ""], 12)).join() === ids(roll.slice(0, 12)).join(), "고정할 세션이 없으면 종전과 같음(최근 12개)");
  ok(list(roll, new Set(["s27"]), ["s27"], 12).every((r) => r.id !== "s27"), "사용자가 숨긴 세션은 고정하지 않음(숨김 존중 — 숨긴 세션 목록에 남음)");
  ok(list(roll, none, ["없는세션"], 12).length === 12 && list(roll, none, ["없는세션"], 12)[0].id === "s0", "목록에 없는 세션 번호는 무시");
  ok(list([{ id: "a" }, { id: "b" }], none, ["b"], 12).map((r) => r.id).join() === "b,a", "세션이 적으면 있는 만큼");
  ok(list(roll, none, ["s30", "s31"], 1).length === 2, "상한보다 고정이 많아도 고정 세션은 빠지지 않음");
  // 대화 파일이 없는 연결 세션(검증 1판 f-a3abc05c): 경고 줄 몫을 비워 전체 12개 · 숨긴 번호는 다시 올리지 않음
  const rowsFor = new Function(pick(outSrc, "function sessionListFor(") + "\n" + pick(outSrc, "function sessionRowsFor(") + "\nreturn sessionRowsFor;")();
  const m1 = rowsFor(roll, none, "지워진세션", null, 12);
  ok(m1.missingLinked === true && m1.rows.length === 11, "★대화 파일 없는 연결 세션: 경고 줄 몫 한 칸을 비움(일반 줄 11 + 경고 줄 1 = 전체 12개)");
  ok(m1.rows[0].id === "s0" && !ids(m1.rows).includes("지워진세션"), "일반 줄은 최근 순이고 경고 줄 번호가 섞이지 않음");
  const m2 = rowsFor(roll, new Set(["지워진세션"]), "지워진세션", null, 12);
  ok(m2.missingLinked === false && m2.rows.length === 12, "★사용자가 숨긴 번호는 대화 파일이 없어도 경고 줄로 다시 올리지 않음(전체 12개)");
  const m3 = rowsFor(roll, none, "s27", null, 12);
  ok(m3.missingLinked === false && m3.rows.length === 12 && m3.rows[0].id === "s27", "대화 파일이 있으면 경고 줄 없이 고정(전체 12개)");
  const m4 = rowsFor(roll, none, "지워진세션", "s40", 12);
  ok(m4.missingLinked === true && m4.rows.length === 11 && m4.rows[0].id === "s40", "구현 세션 고정과 함께여도 경고 줄 포함 전체 12개");
  const m5 = rowsFor(roll, none, null, null, 12);
  ok(m5.missingLinked === false && m5.rows.length === 12, "연결 기록이 없으면 경고 줄 없음(최근 12개)");
}

console.log("[2] 배선 — 화면 상태 계산");
{
  ok(/const sessionRows = sessionRowsFor\(allRoll, hid, linkedId, implementerId, 12\);/.test(ext) && /const candidates: Candidate\[\] = sessionRows\.rows\.map\(mkCand\);/.test(ext), "세션 칸 목록은 연결·구현 세션을 고정해 만듦");
  ok(!/allRoll\.filter\(\(r\) => !hid\.has\(r\.id\)\)\.slice\(0, 12\)\.map\(mkCand\)/.test(ext), "앞 12개만 자르던 코드 없음");
  ok(/const linkedRoll = linkedId \? allRoll\.find\(\(r\) => r\.id === linkedId\) : undefined;/.test(ext) && /found: !!linkedRoll, lastUsedTs: linkedRoll \? linkedRoll\.mtime : null/.test(ext), "연결 세션의 실제 상태(대화 파일 있음·마지막 사용 시각)를 계산");
  ok(/if \(sessionRows\.missingLinked && linkedId\) candidates\.unshift\(\{ id: linkedId,[^\n]*missing: true \}\);/.test(ext), "대화 파일이 없으면 세션 칸 맨 위에 경고 줄(판정은 목록 계산과 같은 값)");
  ok(/const st9 = \{\n    workspace: ws,\n    linkedId,\n    linkedSessionInfo,/.test(ext), "화면 자료에 연결 세션 상태 포함");
  ok(/const hiddenCandidates: Candidate\[\] = allRoll\.filter\(\(r\) => hid\.has\(r\.id\)\)\.slice\(0, 50\)\.map\(mkCand\);/.test(ext), "숨긴 세션 목록은 그대로");
}

console.log("[3] 시작하기 — 산출물 화면 코드 실제 실행");
{
  // [처음 설정 2026-11-08] 시작 안내는 src/ui-onboard.ts(renderOnboardV2)로 옮김 — 빌드된 그 함수를 같은 대역 위에서 실행(확인 내용은 종전 그대로)
  const OB = require(path.join(ROOT, "out", "ui-onboard.js"));
  ok(typeof OB.renderOnboardV2 === "function" && outSrc.includes("safe(function(){ renderOnboardV2(d); });"), "(전제) 시작 안내 함수 · 화면 코드가 그 함수를 부름");
  const run = (d, en) => {
    const els = {};
    global.$ = (id) => (els[id] = els[id] || mkEl("div"));
    global.T = (ko, e) => (en ? e : ko);
    global.document = { createElement: mkEl };
    OB.renderOnboardV2(d);
    return els;
  };
  const base = { contract: { harnessMode: "claude-codex", verifyMode: "always" }, codexReady: true, linkedId: "019ef940-60b7-7f51-a8a7-ed4b041e3ab7", onboardDismissed: false };
  const TS = Date.UTC(2026, 7, 6, 6, 12, 54);
  const dt = new Date(TS).toLocaleDateString();
  // 다 됨 + 파일 있음
  const a = run({ ...base, linkedSessionInfo: { id: base.linkedId, found: true, lastUsedTs: TS } });
  ok(a.obDone.style.display === "" && a.obDone.textContent.includes("연결된 세션 019ef940") && a.obDone.textContent.includes("마지막 사용 " + dt), "★준비 끝 화면에 연결된 세션과 마지막 사용 날짜 (" + a.obDone.textContent + ")");
  ok(a.onboard.className === "onboard complete", "파일이 있으면 완료 상태(종전)");
  // 대화 파일 없음
  const b = run({ ...base, linkedSessionInfo: { id: base.linkedId, found: false, lastUsedTs: null } });
  ok(b.onboard.className === "onboard incomplete" && b.obSteps.style.display === "" && b.obDone.style.display === "none", "★연결 기록은 있는데 대화 파일이 없으면 '준비 끝'이 아님");
  ok(/obstep todo/.test(b.ob2.className) && b.ob2.innerHTML.includes("연결된 Codex 세션의 대화 파일을 찾을 수 없음") && b.ob2.innerHTML.includes("다른 세션 다시 연결") && b.ob2.innerHTML.includes('data-go="cands"'), "★그 단계에 이유와 세션 칸 이동 버튼 (" + b.ob2.innerHTML.slice(0, 120) + ")");
  // 끈 상태에서도 파일 없으면 다시 보임
  const c = run({ ...base, onboardDismissed: true, linkedSessionInfo: { id: base.linkedId, found: false, lastUsedTs: null } });
  ok(c.obMain.style.display === "" && c.obReopen.style.display === "none", "★시작하기를 꺼 뒀어도 대화 파일이 없으면 다시 펼쳐짐");
  const c2 = run({ ...base, onboardDismissed: true, linkedSessionInfo: { id: base.linkedId, found: true, lastUsedTs: TS } });
  ok(c2.onboard.style.display === "none" && c2.obMain.style.display === "none" && c2.obReopen.style.display === "none", "다 됐고 꺼 뒀으면 상자 전체가 숨음(다시 보기는 설정 → 화면 — 사용자 승인 2026-11-08 '끝나면 사라짐 · 개요에만')");
  // 아직 다 안 됨(검증 꺼짐) + 파일 있음
  const e = run({ ...base, contract: { harnessMode: "claude-codex", verifyMode: "off" }, linkedSessionInfo: { id: base.linkedId, found: true, lastUsedTs: TS } });
  ok(/obstep done/.test(e.ob2.className) && e.ob2.innerHTML.includes("Codex 세션 연결됨 · 마지막 사용 " + dt), "단계표에도 마지막 사용 날짜 (" + e.ob2.innerHTML.slice(0, 90) + ")");
  // 연결 없음
  const f = run({ ...base, linkedId: null, linkedSessionInfo: null });
  ok(f.ob2.innerHTML.includes("Codex 세션 미연결") && f.ob2.innerHTML.includes("연결할 세션 고르기"), "연결 없음=종전 문구");
  // 옛 자료(칸 없음)
  const g = run({ ...base, contract: { harnessMode: "claude-codex", verifyMode: "off" } });
  ok(/obstep done/.test(g.ob2.className) && g.ob2.innerHTML.includes("Codex 세션 연결됨") && !g.ob2.innerHTML.includes("마지막 사용"), "자료에 칸이 없으면 종전대로 '연결됨'(날짜 없음)");
  // Codex↔Codex 조건 유지
  const h = run({ ...base, contract: { harnessMode: "codex-codex", codexVerifyMode: "always" }, implementerId: base.linkedId, codexHookReady: true, linkedSessionInfo: { id: base.linkedId, found: true, lastUsedTs: TS } });
  ok(/obstep todo/.test(h.ob2.className), "Codex↔Codex 에서 구현·검증 세션이 같으면 미연결(종전 조건 유지)");
  // 영어
  const k1 = run({ ...base, linkedSessionInfo: { id: base.linkedId, found: true, lastUsedTs: TS } }, true);
  const k2 = run({ ...base, linkedSessionInfo: { id: base.linkedId, found: false, lastUsedTs: null } }, true);
  ok(!/[가-힣]/.test(k1.obDone.textContent) && k1.obDone.textContent.includes("linked session 019ef940") && !/[가-힣]/.test(k2.ob2.innerHTML), "영어 화면에 한글 없음");
}

console.log("[4] 세션 칸 줄 — 산출물 화면 코드 실제 실행");
{
  const m = outSrc.indexOf("    const mkRow = (c, hidden) => {");
  const n = outSrc.indexOf('    const cs = $("cands"); cs.replaceChildren();', m);
  ok(m > 0 && n > m, "(전제) 줄 만들기 조각 추출");
  const seg = outSrc.slice(m, n);
  const el = (tag, cls, text) => { const e = mkEl(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const mk = (en, mode) => new Function("el", "T", "harnessMode", seg + "\nreturn mkRow;")(el, (ko, e) => (en ? e : ko), mode || "claude-codex");
  const R = mk(false);
  const base = { id: "019ef940", when: "2026. 8. 6.", snippet: "주제", linked: false, implementer: false, verifierSource: "" };
  const t1 = walk(R({ ...base, linked: true }, false));
  ok(t1.includes("★검증") && t1.includes("마지막 사용 2026. 8. 6. · 주제") && t1.includes("숨김"), "★연결 세션 줄=★검증 + 마지막 사용 날짜 (" + t1.slice(0, 90) + ")");
  const t2 = walk(R(base, false));
  ok(t2.includes("2026. 8. 6. · 주제") && !t2.includes("마지막 사용") && t2.includes("검증 연결"), "다른 세션 줄은 종전(날짜·연결 버튼)");
  const rowM = R({ ...base, linked: true, when: "", snippet: "", missing: true }, false);
  const t3 = walk(rowM);
  ok(t3.includes("★검증") && t3.includes("연결된 세션의 대화 파일을 찾을 수 없어요") && !t3.includes("숨김") && !t3.includes("마지막 사용"), "★대화 파일 없는 연결 세션=경고 줄 · 숨김 버튼 없음 (" + t3.slice(0, 100) + ")");
  ok(!/[가-힣]/.test(walk(mk(true)({ ...base, linked: true, when: "8/6/2026", snippet: "topic" }, false))) && !/[가-힣]/.test(walk(mk(true)({ ...base, linked: true, when: "", snippet: "", missing: true }, false))), "영어 화면에 한글 없음");
  const t4 = walk(mk(false, "codex-codex")({ ...base, implementer: true }, false));
  ok(t4.includes("★구현") && t4.includes("마지막 사용 "), "구현 세션 줄도 마지막 사용 날짜");
}

console.log("\n결과: " + pass + " 통과 / " + fail + " 실패");
process.exit(fail ? 1 : 0);
