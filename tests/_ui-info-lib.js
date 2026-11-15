"use strict";
// 화면 글자 뽑기 — tests/ui-info.test.js 와 그 목록(ui-info.json)을 뜨는 생성기가 같이 쓴다(뽑는 규칙이 한 곳에만 있게)
// - 마크업: 화면 구역 안 ${t("한글", "영문")} 짝 + t() 밖에 그대로 적힌 한글 글자
// - 화면 코드(대시보드 스크립트 · src/ui-*.ts): 주석을 건너뛰고 따옴표 셋(" ' `)으로 적힌 글자 중 한글이 든 것 전부
//   (글자 안 CSS 주석 /* */ 의 한글은 화면에 안 보이므로 뺀다).
//   바로 뒤에 쉼표 하나만 두고 한글 없는 글자가 오면 그것을 영문 짝으로 본다(T("가", "a") · ["가", "a"] 모양). 아니면 null.
const HANGUL = /[가-힣]/;

// 코드 조각에서 글자(따옴표로 적힌 것)를 차례로 — 주석과 정규식은 건너뛴다
// '/' 가 나눗셈인지 정규식 시작인지는 앞에 온 것으로 가른다: 값(이름 · 숫자 · 글자 · ')' · ']') 뒤면 나눗셈, 연산자 · 여는 괄호 ·
// 키워드(return 등) 뒤면 정규식. 두 예외 — 뒤붙이 증감(n++ / 2)은 값이라 나눗셈, if·while·for·with 의 조건 괄호 ')' 뒤는 문장 시작이라 정규식.
function literals(code) {
  const out = [];
  const n = code.length;
  const parens = []; // 여는 괄호마다 '조건 괄호(if·while·for·with)인가'
  let i = 0, prev = ""; // prev = 앞의 의미 있는 글자(나눗셈 / 정규식 구분) · 조건 괄호가 닫히면 "kw)"
  while (i < n) {
    const c = code[i];
    if (c === "\\") { i += 2; prev = "x"; continue; } // 바깥 템플릿 안의 이스케이프(\` \${ 등)
    if (c === "/" && code[i + 1] === "/") { const e = code.indexOf("\n", i); i = e < 0 ? n : e; continue; }
    if (c === "/" && code[i + 1] === "*") { const e = code.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
    const back = c === "/" ? code.slice(Math.max(0, i - 16), i).trimEnd() : "";
    const postfix = /[\w$)\]]\s*(\+\+|--)$/.test(back);
    if (c === "/" && !postfix && (prev === "" || prev === "kw)" || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /(^|[^\w$.])(return|typeof|case|in|of|void|delete|throw)$/.test(back))) {
      let j = i + 1, cls = false;
      while (j < n && code[j] !== "\n") { const d = code[j]; if (d === "\\") { j += 2; continue; } if (d === "[") cls = true; else if (d === "]") cls = false; else if (d === "/" && !cls) break; j++; }
      i = j + 1; prev = "x"; continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && code[j] !== c) { if (code[j] === "\\") j++; else if (c !== "`" && code[j] === "\n") break; j++; }
      out.push({ text: code.slice(i + 1, j), start: i, end: j + 1 });
      i = j + 1; prev = "x"; continue;
    }
    if (c === "(") parens.push(/(^|[^\w$.])(if|while|for|with)\s*$/.test(code.slice(Math.max(0, i - 12), i)));
    if (c === ")") { prev = parens.pop() ? "kw)" : ")"; i++; continue; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

// 화면 코드의 한글 글자 [한글, 영문|null] — 위치(start)도 함께(시험이 하나씩 지워 보는 데 씀)
function codeTexts(code) {
  const L = literals(code), out = [];
  for (let k = 0; k < L.length; k++) {
    const a = L[k];
    // 글자 안의 /* */ 는 CSS 주석(화면에 안 보임) — 그것을 빼고도 한글이 남아야 화면 글자
    if (!HANGUL.test(a.text.replace(/\/\*[\s\S]*?\*\//g, ""))) continue;
    const b = L[k + 1];
    const en = b && !HANGUL.test(b.text) && /^\s*,\s*$/.test(code.slice(a.end, b.start)) ? b.text : null;
    out.push({ pair: [a.text, en], start: a.start });
  }
  return out;
}

// 마크업 구역의 한글 글자 — ${t("한글", "영문")} 짝(영문이 식이면 null) + t() 밖에 그대로 적힌 한글(HTML 주석 제외)
const T_CALL = /\$\{t\(\s*"((?:[^"\\]|\\.)*)"(?:\s*,\s*"((?:[^"\\]|\\.)*)"\s*\))?/g;
function markupTexts(region0) {
  const out = [];
  // HTML 주석은 먼저 같은 길이의 빈칸으로 — 주석으로 막은 t() 는 화면에 안 나오므로 글자가 아니다(위치는 그대로)
  const region = region0.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  for (const m of region.matchAll(T_CALL)) if (HANGUL.test(m[1])) out.push({ pair: [m[1], m[2] === undefined ? null : m[2]], start: m.index });
  // t() 밖: 태그 사이 글 조각마다(${...} 식 · HTML 주석 · 태그는 경계) 한글이 든 것 — 위치는 원문 그대로(start = 조각 첫 글자)
  let i = 0, piece = "", at = -1;
  const flush = () => { const tx = piece.trim(); if (HANGUL.test(tx)) out.push({ pair: [tx, null], start: at + piece.indexOf(tx), raw: true }); piece = ""; at = -1; };
  while (i < region.length) {
    if (region.startsWith("<!--", i)) { flush(); const e = region.indexOf("-->", i); i = e < 0 ? region.length : e + 3; continue; }
    if (region.startsWith("${", i)) { flush(); let d = 0, j = i + 1; for (; j < region.length; j++) { if (region[j] === "{") d++; else if (region[j] === "}" && --d === 0) break; } i = j + 1; continue; }
    if (region[i] === "<") { flush(); const e = region.indexOf(">", i); i = e < 0 ? region.length : e + 1; continue; }
    if (at < 0) at = i;
    piece += region[i]; i++;
  }
  flush();
  return out;
}

const key = (p) => p[0] + "\u0000" + (p[1] === null ? "\u0001" : p[1]);
// 목록(여러 번 나오면 여러 번)이 지금 글자 안에 그 수만큼 있는가 — 모자란 것 [{pair, need, have}]
function shortfall(fixedPairs, nowPairs) {
  const have = new Map();
  for (const p of nowPairs) have.set(key(p), (have.get(key(p)) || 0) + 1);
  const need = new Map(), first = new Map();
  for (const p of fixedPairs) { need.set(key(p), (need.get(key(p)) || 0) + 1); if (!first.has(key(p))) first.set(key(p), p); }
  const out = [];
  for (const [k, c] of need) if ((have.get(k) || 0) < c) out.push({ pair: first.get(k), need: c, have: have.get(k) || 0 });
  return out;
}

const SCREENS = [
  ["verifySetup", "검증 설정", 'id="tab-setup"', 'id="tab-sessions"'],
  ["sessions", "세션·연결", 'id="tab-sessions"', 'id="tab-map"'],
  ["map", "프로젝트 지도", 'id="tab-map"', 'id="tab-scout"'],
  ["scout", "정찰", 'id="tab-scout"', 'id="tab-stats"'], // 2026-11-15 정찰 탭(docs/UI-REDESIGN-2026-11-07.md §6)
  ["stats", "검증 통계", 'id="tab-stats"', 'id="tab-adv"'],
  ["settings", "설정", 'id="tab-adv"', "</main>"],
];
// 대시보드 화면 스크립트 구간(extension.ts) — 다섯 화면을 포함해 대시보드 전체를 그리는 웹뷰 스크립트
const SCRIPT_FROM = '<script nonce="${nonce}">', SCRIPT_TO = "</script></body></html>";

module.exports = { HANGUL, literals, codeTexts, markupTexts, key, shortfall, SCREENS, SCRIPT_FROM, SCRIPT_TO };
