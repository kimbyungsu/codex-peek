// 화면 개편 정보 보존 — 다섯 화면 글자 대조(docs/UI-REDESIGN-2026-11-07.md §3-4 · §4 묶음 7)
// 묶음 7 때 지금 소스에서 한 번 떠서 고정했다(ui-info.json). 하나라도 사라지면 실패한다. 글자를 일부러 바꾸거나 없애려면
// 이 시험에 이유를 적고 목록을 고친다. 뽑는 규칙은 tests/_ui-info-lib.js 한 곳에만 있다.
// - 마크업: 다섯 화면(검증 설정 · 세션·연결 · 프로젝트 지도 · 검증 통계 · 설정) 구역마다 ${t("한글", "영문")} 짝과 그대로 적힌 한글 —
//   그 화면 안에 그 수만큼 있어야 한다(같은 글자가 두 번이면 두 번 · 사라짐과 다른 화면으로 옮겨 감을 나눠 알림).
// - 화면 코드: 대시보드 화면 스크립트(extension.ts)와 src/ui-*.ts 에 따옴표로 적힌 한글 글자 전부(주석 제외) — T() 로 감쌌든
//   표·삼항식에 그대로 적혔든 같다. 화면을 그리는 코드 어디에 있어도 되고(파일 사이 이동은 정상), 그 수만큼 있어야 한다.
//   바로 뒤 쉼표 하나 건너 오는 한글 없는 글자를 영문 짝으로 함께 고정한다(영문이 식이면 null 로 고정).
// - 처음 판(손으로 고른 코드 구간만)은 구간 밖 글자를 놓쳤다(Codex 1회차 지적 f-5c3a6035) → 화면 코드 전체로 바꾸고,
//   [4]에서 목록의 모든 항목을 하나씩 지워 이 시험이 잡는지 직접 확인한다.
// 호스트가 계산해 보내는 값(숫자·상태·장부에서 읽은 글)은 화면 코드에 적힌 글자가 아니라 여기서 보지 않는다 — 그 칸(id)은
// ui-inventory 가, 값은 각 화면 기능 시험이 본다.
const fs = require("fs");
const path = require("path");
const L = require("./_ui-info-lib.js");

const ROOT = path.join(__dirname, "..");
const norm = (s) => s.replace(/\r\n?/g, "\n");
const src = norm(fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8"));
const fixed = JSON.parse(fs.readFileSync(path.join(__dirname, "ui-info.json"), "utf8"));

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const count = (s, m) => s.split(m).length - 1;
const show = (arr) => arr.slice(0, 5).map((x) => `「${x.pair[0].slice(0, 40)}」${x.pair[1] === null ? "" : "/「" + x.pair[1].slice(0, 30) + "」"}${x.need > 1 ? ` ${x.have}/${x.need}회` : ""}`).join(", ");

// 화면 구역 · 화면 코드 원본(시험 [4]가 하나씩 지운 사본으로 다시 부른다)
function regionsOf(s) {
  const out = {};
  for (const [k, name, a, b] of L.SCREENS) {
    const i = s.indexOf(a), j = i < 0 ? -1 : s.indexOf(b, i + a.length);
    out[k] = { name, found: count(s, a) === 1 && j > i, i, text: j > i ? s.slice(i, j) : "" };
  }
  return out;
}
function codeSources(s) {
  const a = s.indexOf(L.SCRIPT_FROM), b = a < 0 ? -1 : s.indexOf(L.SCRIPT_TO, a);
  const out = [{ name: "src/extension.ts(대시보드 스크립트)", found: count(s, L.SCRIPT_FROM) === 1 && b > a, text: b > a ? s.slice(a, b) : "" }];
  for (const f of fs.readdirSync(path.join(ROOT, "src")).filter((f) => /^ui-.*\.ts$/.test(f)).sort()) out.push({ name: "src/" + f, found: true, text: norm(fs.readFileSync(path.join(ROOT, "src", f), "utf8")) });
  return out;
}

console.log("[1] 화면 마크업 — 글자가 제 화면에 그 수만큼 남아 있다");
const R = regionsOf(src);
const now = {};
for (const [k, v] of Object.entries(fixed.markup)) {
  ok(R[k] && R[k].found, `${v.name}: 화면 구역을 찾음(${v.from} ~ ${v.to})`);
  now[k] = R[k] ? L.markupTexts(R[k].text).map((x) => x.pair) : [];
}
for (const [k, v] of Object.entries(fixed.markup)) {
  const lost = L.shortfall(v.texts, now[k]);
  const moved = lost.filter((x) => Object.entries(now).some(([k2, r]) => k2 !== k && r.some((p) => L.key(p) === L.key(x.pair))));
  const gone = lost.filter((x) => !moved.includes(x));
  ok(lost.length === 0, `${v.name} ${v.texts.length}개 유지${gone.length ? " — 사라짐 " + gone.length + ": " + show(gone) : ""}${moved.length ? " — 다른 화면으로 옮겨 감 " + moved.length + ": " + show(moved) : ""}`);
}

console.log("[2] 화면 코드 — 화면을 그리는 코드에 적힌 한글 글자가 그 수만큼 남아 있다");
const SRCS = codeSources(src);
ok(SRCS[0].found, `대시보드 스크립트 구간을 찾음(${L.SCRIPT_FROM} ~ ${L.SCRIPT_TO})`);
const codeNow = SRCS.flatMap((s) => L.codeTexts(s.text).map((x) => x.pair));
{
  const lost = L.shortfall(fixed.code.texts, codeNow);
  ok(lost.length === 0, `화면 코드 ${fixed.code.texts.length}개 유지${lost.length ? " — 사라짐 " + lost.length + ": " + show(lost) : ""}`);
  // 새로 생긴 글자는 실패가 아니다(목록에 없을 뿐) — 고정하려면 목록을 다시 뜬다
  const extra = L.shortfall(codeNow, fixed.code.texts).length;
  console.log(`     (참고: 목록에 아직 없는 새 글자 ${extra}종 — 실패 아님)`);
}

console.log("[3] 목록 자체가 망가지지 않았다");
{
  const markupAll = Object.values(fixed.markup).flatMap((v) => v.texts);
  ok(markupAll.length === 326, `마크업 목록은 326개(지금 ${markupAll.length})`);
  ok(fixed.code.texts.length === 1579, `화면 코드 목록은 1579개(지금 ${fixed.code.texts.length})`);
  ok(Object.keys(fixed.markup).join(",") === L.SCREENS.map((x) => x[0]).join(","), "다섯 화면 모두 목록에 있음");
  ok([...markupAll, ...fixed.code.texts].every((p) => Array.isArray(p) && p.length === 2 && L.HANGUL.test(p[0]) && (p[1] === null || typeof p[1] === "string")), "항목 모양이 [한글, 영문|null]");
  const en = [...markupAll, ...fixed.code.texts].filter((p) => p[1] !== null).length;
  ok(en >= 1500, `영문 짝까지 고정한 항목 ${en}개(1500개 이상)`);
  // Codex 1회차 반례 — 손으로 고른 구간 밖에 있어 처음 판이 놓친 화면 글자(세션 설명 줄 · 운용 방식별 두뇌 설정 제목)
  const has = (ko) => fixed.code.texts.some((p) => p[0] === ko && p[1] !== null);
  ok(has("검증 세션 선택 → ") && has("검증 코덱스 두뇌 설정"), "처음 판이 놓친 반례 두 글자가 영문 짝과 함께 목록에 있음");
}

console.log("[4] 목록의 모든 항목은 지우면 이 시험이 잡는다(메모리 사본에서 하나씩 지워 봄)");
{
  // 마크업 — 그 화면 구역에서 그 글자 하나를 지운 사본으로 [1] 대조를 다시
  let mTried = 0, mCaught = 0; const mMiss = [];
  for (const [k, v] of Object.entries(fixed.markup)) {
    const reg = R[k].text, items = L.markupTexts(reg);
    const seen = new Set();
    for (const p of v.texts) {
      const kk = L.key(p); if (seen.has(kk)) continue; seen.add(kk);
      const it = items.find((x) => L.key(x.pair) === kk);
      if (!it) continue; // [1]이 이미 실패로 알림
      let cut;
      if (!it.raw) { const q = reg.indexOf('"', it.start) + 1; cut = reg.slice(0, q) + reg.slice(q + p[0].length); }
      else cut = reg.slice(0, it.start) + " ".repeat(p[0].length) + reg.slice(it.start + p[0].length);
      mTried++;
      if (L.shortfall(v.texts, L.markupTexts(cut).map((x) => x.pair)).some((x) => L.key(x.pair) === kk)) mCaught++; else mMiss.push(p[0]);
    }
  }
  ok(mTried > 300 && mCaught === mTried, `마크업 ${mTried}종을 하나씩 지움 — ${mCaught}종 잡음${mMiss.length ? " · 놓침: " + mMiss.slice(0, 3).join(" | ") : ""}`);
  // 화면 코드 — 그 글자가 처음 나오는 자리 하나를 빈 글자로 바꾼 사본으로 [2] 대조를 다시(그 원본만 다시 뽑음)
  const per = SRCS.map((s) => ({ s, items: L.codeTexts(s.text) }));
  const base = per.map((x) => x.items.map((y) => y.pair));
  let cTried = 0, cCaught = 0; const cMiss = [];
  const seen = new Set();
  for (const p of fixed.code.texts) {
    const kk = L.key(p); if (seen.has(kk)) continue; seen.add(kk);
    const si = per.findIndex((x) => x.items.some((y) => L.key(y.pair) === kk));
    if (si < 0) continue; // [2]가 이미 실패로 알림
    const it = per[si].items.find((y) => L.key(y.pair) === kk), t = per[si].s.text;
    const cut = t.slice(0, it.start + 1) + t.slice(it.start + 1 + p[0].length);
    const all = base.map((b, j) => (j === si ? L.codeTexts(cut).map((y) => y.pair) : b)).flat();
    cTried++;
    if (L.shortfall(fixed.code.texts, all).some((x) => L.key(x.pair) === kk)) cCaught++; else cMiss.push(p[0]);
  }
  ok(cTried > 1000 && cCaught === cTried, `화면 코드 ${cTried}종을 하나씩 지움 — ${cCaught}종 잡음${cMiss.length ? " · 놓침: " + cMiss.slice(0, 3).join(" | ") : ""}`);
  // 같은 글자가 여러 번 나오면 하나만 지워도 잡는다(설정 탭 버튼과 탭 제목의 '대기시간'처럼)
  const dup = Object.entries(fixed.markup).map(([k, v]) => [k, v.texts.find((p, i) => v.texts.findIndex((q) => L.key(q) === L.key(p)) !== i)]).find(([, p]) => p);
  if (dup) {
    const [k, p] = dup, reg = R[k].text, it = L.markupTexts(reg).find((x) => L.key(x.pair) === L.key(p) && !x.raw);
    const q = reg.indexOf('"', it.start) + 1, cut = reg.slice(0, q) + reg.slice(q + p[0].length);
    ok(L.shortfall(fixed.markup[k].texts, L.markupTexts(cut).map((x) => x.pair)).some((x) => L.key(x.pair) === L.key(p)), `두 번 나오는 글자 「${p[0]}」 하나만 지워도 잡음`);
  } else ok(false, "두 번 나오는 마크업 글자를 찾음");
}

console.log("[5] 뽑기 규칙이 실제로 그렇게 읽는다(작은 표본)");
{
  const c = L.codeTexts('x = T("가나", "AB"); /* "주석" */ // "줄주석 다"\n y = ["라마", "CD"]; z = a / b + "바사" + c / d; r = /"아"/g; w = \'자차\'; v = `카타 ${q}`; u = "/* 하 */ CSS";');
  const ks = c.map((x) => x.pair[0]);
  ok(ks.join("|") === "가나|라마|바사|자차|카타 ${q}", "주석은 빼고 따옴표 셋은 모두 읽으며 나눗셈과 정규식을 헷갈리지 않음 — " + ks.join("|"));
  ok(c[0].pair[1] === "AB" && c[1].pair[1] === "CD" && c[2].pair[1] === null, "쉼표 하나 건너 한글 없는 글자 = 영문 짝 · 아니면 null");
  ok(L.codeTexts('s = "/* 설명 */ .a{color:red}";').length === 0, "글자 안 CSS 주석의 한글은 화면 글자가 아님");
  const m = L.markupTexts('<div>${t("가", "A")} 그대로 적은 글 <!-- 주석 글 --><b title="${t("나", "B")}">${x}</b></div>').map((x) => x.pair[0]);
  ok(m.join("|") === "가|나|그대로 적은 글", "마크업: t() 짝과 그대로 적은 한글 · HTML 주석 제외 — " + m.join("|"));
  ok(L.shortfall([["가", "A"], ["가", "A"]], [["가", "A"]]).length === 1 && L.shortfall([["가", null]], [["가", "A"]]).length === 1, "같은 글자는 수까지 · 영문이 식이었던 것이 바뀌면 잡음");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
