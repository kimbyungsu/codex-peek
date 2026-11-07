// 화면 개편 정보 보존 — 다섯 화면 글자 대조(docs/UI-REDESIGN-2026-11-07.md §3-4 · §4 묶음 7)
// 검증 설정 · 세션·연결 · 프로젝트 지도 · 검증 통계 · 설정 화면의 이름·설명 글자(한글과 영문 짝)를 묶음 7 때 한 번 떠서
// 고정했다(ui-info.json). 하나라도 사라지거나 다른 화면으로 옮겨 가면 실패한다. 글자를 일부러 바꾸거나 없애려면
// 이 시험에 이유를 적고 목록을 고친다.
// - 마크업: 화면 구역(tab-<이름> 부터 다음 화면 전까지)의 ${t("한글", "영문")} — 그 화면 안에 있어야 한다.
// - 스크립트: 그 화면을 채우는 코드 구간(시작 표식~끝 표식)과 새 파일의 T("한글", "영문") — 그 구간 안에 있어야 한다.
// - 영문 짝이 식(이어 붙이기 등)인 글자는 한글만 본다(목록에 null).
// 스크립트가 채우는 숫자·상태 값과 줄 구성은 이 시험이 아니라 각 화면 기능 시험이 본다.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const fixed = JSON.parse(fs.readFileSync(path.join(__dirname, "ui-info.json"), "utf8"));

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };

const HANGUL = /[가-힣]/;
function lits(s, fn) {
  const head = fn === "t" ? "\\$\\{t\\(\\s*" : "(?<![A-Za-z0-9_$.])T\\(\\s*";
  const re = new RegExp(head + '"((?:[^"\\\\]|\\\\.)*)"(?:\\s*,\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*\\))?', "g");
  const out = [];
  for (const m of s.matchAll(re)) if (HANGUL.test(m[1])) out.push([m[1], m[2] === undefined ? null : m[2]]);
  return out;
}
const key = (p) => p[0] + "\u0000" + (p[1] === null ? "" : p[1]);
// 지금 소스에 그 짝이 있는가 — 고정 목록의 영문이 null 이면 한글만 맞으면 된다
const has = (now, p) => now.some((q) => q[0] === p[0] && (p[1] === null || q[1] === p[1]));
const count = (s, m) => s.split(m).length - 1;

console.log("[1] 화면 마크업 — 글자가 제 화면에 남아 있다");
const regions = {};
for (const [k, v] of Object.entries(fixed.markup)) {
  const i = src.indexOf(v.from), j = i < 0 ? -1 : src.indexOf(v.to, i + v.from.length);
  ok(count(src, v.from) === 1 && j > i, `${v.name}: 화면 구역을 찾음(${v.from} ~ ${v.to})`);
  regions[k] = j > i ? lits(src.slice(i, j), "t") : [];
}
for (const [k, v] of Object.entries(fixed.markup)) {
  const lost = v.texts.filter((p) => !has(regions[k], p));
  const moved = lost.filter((p) => Object.entries(regions).some(([k2, r]) => k2 !== k && has(r, p)));
  const gone = lost.filter((p) => !moved.includes(p));
  const show = (arr) => arr.slice(0, 5).map((p) => `「${p[0].slice(0, 40)}」${p[1] === null ? "" : "/「" + p[1].slice(0, 30) + "」"}`).join(", ");
  ok(lost.length === 0, `${v.name} ${v.texts.length}개 유지${gone.length ? " — 사라짐 " + gone.length + ": " + show(gone) : ""}${moved.length ? " — 다른 화면으로 옮겨 감 " + moved.length + ": " + show(moved) : ""}`);
}

console.log("[2] 화면을 채우는 스크립트 — 글자가 제 구간에 남아 있다");
for (const [k, list] of Object.entries(fixed.script)) {
  for (const s of list) {
    let now = [], where;
    if (s.file) {
      where = s.file;
      const f = path.join(ROOT, s.file);
      ok(fs.existsSync(f), `${k}: ${s.file} 있음`);
      if (fs.existsSync(f)) now = lits(fs.readFileSync(f, "utf8"), "T");
    } else {
      where = s.from.slice(0, 40);
      const i = src.indexOf(s.from), j = i < 0 ? -1 : src.indexOf(s.to, i + s.from.length);
      ok(count(src, s.from) === 1 && j > i, `${k}: 구간 표식을 찾음(${where} ~ ${s.to.slice(0, 30)})`);
      if (j > i) now = lits(src.slice(i, j), "T");
    }
    const lost = s.texts.filter((p) => !has(now, p));
    ok(lost.length === 0, `${k} · ${where}: ${s.texts.length}개 유지${lost.length ? " — 사라짐: " + lost.slice(0, 5).map((p) => "「" + p[0].slice(0, 40) + "」").join(", ") : ""}`);
  }
}

console.log("[3] 목록 자체가 망가지지 않았다");
{
  const markupAll = Object.values(fixed.markup).flatMap((v) => v.texts);
  const scriptAll = Object.values(fixed.script).flatMap((l) => l.flatMap((s) => s.texts));
  ok(markupAll.length === 313, `마크업 목록은 313개(지금 ${markupAll.length})`);
  ok(scriptAll.length === 209, `스크립트 목록은 209개(지금 ${scriptAll.length})`);
  ok(Object.keys(fixed.markup).join(",") === "verifySetup,sessions,map,stats,settings", "다섯 화면 모두 목록에 있음");
  ok([...markupAll, ...scriptAll].every((p) => Array.isArray(p) && p.length === 2 && HANGUL.test(p[0]) && (p[1] === null || typeof p[1] === "string")), "항목 모양이 [한글, 영문|null]");
  const dupIn = (arr) => new Set(arr.map(key)).size !== arr.length;
  ok(!Object.values(fixed.markup).some((v) => dupIn(v.texts)) && !Object.values(fixed.script).some((l) => l.some((s) => dupIn(s.texts))), "한 화면·한 구간 안에 같은 항목이 두 번 없음");
  const en = [...markupAll, ...scriptAll].filter((p) => p[1] !== null).length;
  ok(en >= 500, `영문 짝까지 고정한 항목 ${en}개(500개 이상)`);
}

console.log("[4] 대조 방식이 실제로 잡는다(이 시험 안의 작은 표본)");
{
  const sample = '<div id="tab-a">${t("가나다", "ABC")} ${t("라마바", "DEF")}</div><div id="tab-b">${t("사아자", "GHI")}</div>';
  const a = lits(sample.slice(0, sample.indexOf('<div id="tab-b">')), "t"), b = lits(sample.slice(sample.indexOf('<div id="tab-b">')), "t");
  ok(has(a, ["가나다", "ABC"]) && !has(a, ["사아자", "GHI"]) && has(b, ["사아자", "GHI"]), "화면 구역마다 따로 읽음");
  ok(!has(a, ["가나다", "XYZ"]) && has(a, ["가나다", null]), "영문이 바뀌면 잡고, 영문 null 이면 한글만 봄");
  ok(lits('T("숨긴 세션 "+n+"개", "Show "+n)', "T")[0][1] === null && lits('xT("가", "a")', "T").length === 0, "식으로 된 영문은 null · 다른 이름 뒤 T( 는 안 읽음");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
