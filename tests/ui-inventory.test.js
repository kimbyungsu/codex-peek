// 화면 개편 정보 보존(docs/UI-REDESIGN-2026-11-07.md §3-4) — 개편 전 화면에 이름 붙은 칸이 하나라도 사라지면 실패한다.
// 칸 목록(ui-ids.json)은 개편 시작 때 한 번 뜬 고정 자료다. 칸을 일부러 없애려면 이 시험에 이유를 적고 목록에서 뺀다.
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const fixed = JSON.parse(fs.readFileSync(path.join(__dirname, "ui-ids.json"), "utf8"));

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };

const a = src.indexOf('<aside class="sidebar">');
const b = src.indexOf("</main>", a);
ok(a > 0 && b > a, "화면 마크업 구간을 찾음");
const seg = src.slice(a, b);
const now = new Set([...seg.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]));

console.log("[1] 개편 전 칸이 전부 남아 있다");
let total = 0;
for (const [screen, ids] of Object.entries(fixed)) {
  const lost = ids.filter((id) => !now.has(id));
  total += ids.length;
  ok(lost.length === 0, `${screen} ${ids.length}칸 유지${lost.length ? " — 사라짐: " + lost.join(", ") : ""}`);
}
ok(total === 251, "고정 목록은 251칸");

console.log("[2] 목록 자체가 망가지지 않았다");
{
  const all = Object.values(fixed).flat();
  ok(new Set(all).size === all.length, "같은 칸이 두 번 적히지 않음");
  ok(all.every((id) => /^[A-Za-z0-9_-]+$/.test(id)), "칸 이름 모양이 정상");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
