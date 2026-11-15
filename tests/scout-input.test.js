// 정찰 꾸러미 입력 정리(bridge/scout-input.js) — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §9 D-4'·D-4(B 안)·D-7·D-1④
// 순수 함수를 실제 문자열로 돌려 길이 상한·파일 귀속·갈래·번갈아 뽑기·정직 고지를 확인한다.
const path = require("path");
const cp = require("child_process");
const ROOT = path.join(__dirname, "..");
// SCOUT_INPUT_PATH: 되돌림 점검이 진짜 파일 대신 임시 복사본을 망가뜨려 시험할 때만(점검이 끊겨도 진짜 파일이 망가진 채 남지 않게)
const SI = require(process.env.SCOUT_INPUT_PATH || path.join(ROOT, "bridge", "scout-input.js"));
const core = require(path.join(ROOT, "bridge", "scope-package-core.js"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const sec = (file, hunks) => "diff --git a/" + file + " b/" + file + "\nindex 1111111..2222222 100644\n--- a/" + file + "\n+++ b/" + file + "\n" + hunks.map((h, i) => "@@ -" + (i * 10 + 1) + ",3 +" + (i * 10 + 1) + ",4 @@ fn" + i + "()\n" + h).join("\n") + "\n";
const totalOf = (r) => r.digest.length + r.body.length + r.notice.length + 4;

console.log("[1] 구획 나누기");
{
  const t = sec("a.js", ["+x1\n-y1", "+x2"]) + sec("docs/b.md", ["+hello"]) + 'diff --git "a/docs/\\355\\225\\234.md" "b/docs/\\355\\225\\234.md"\nindex 1..2 100644\n--- "a/docs/\\355\\225\\234.md"\n+++ "b/docs/\\355\\225\\234.md"\n@@ -1 +1 @@\n+가\n' + "diff --git a/img.png b/img.png\nindex 1..2 100644\nBinary files a/img.png and b/img.png differ\n";
  const s = SI.splitSections([{ text: t, group: "now" }, { text: sec("c.ts", ["+z"]), group: "committed" }]);
  ok(s.length === 5 && s[0].file === "a.js" && s[0].hunks.length === 2 && s[0].add === 2 && s[0].del === 1, "파일 구획·변경 묶음·늘고 준 줄");
  ok(s[2].file === "docs/한.md", "git 이 따옴표로 감싼 한글 경로를 되돌림");
  ok(s[3].file === "img.png" && s[3].hunks.length === 0, "이진(묶음 없음) 구획도 구획으로 남음");
  ok(s[4].group === "committed" && s[0].group === "now", "작업트리·커밋분 무리 표시");
  ok(s[0].hunks[0].ctx === "fn0()", "변경 묶음 머리줄의 바뀐 자리 글");
}

console.log("[2] 실제 자르기");
{
  const lines = Array.from({ length: 100 }, (_, i) => "+line " + i).join("\n");
  const c1 = SI.cutText(lines, 500);
  ok(!c1.whole && !c1.mid && c1.text.length <= 500 && c1.text.length >= 250, "줄 경계에서 자름(몫 절반 이상)");
  const long = "+" + "x".repeat(5000);
  const c2 = SI.cutText(long, 400);
  ok(c2.mid && c2.text.length === 400, "긴 줄은 몫 위치에서 줄 중간을 자름");
  const emo = "+" + "가😀".repeat(400); // 칸 배치: 1+3k='가' · 2+3k=두 칸 문자 앞 칸 · 3+3k=뒤 칸
  const c3 = SI.cutText(emo, 303); // 303번째 칸 앞(302)이 두 칸 문자의 앞 칸 — 그대로 자르면 반쪽이 남음
  ok(c3.text.length === 302 && !/[\ud800-\udbff]$/.test(c3.text), "두 칸 문자의 앞 칸에서 끊지 않음(한 자 앞에서 자름)");
  ok(SI.cutText("짧음", 300).whole, "몫보다 짧으면 통째로");
}

console.log("[3] 골라 싣기 — 요지·파일 귀속·길이");
{
  // 3-1 요지: 모든 파일 / 너무 많으면 생략 줄
  const many = Array.from({ length: 200 }, (_, i) => sec("src/f" + i + ".js", ["+a" + i])).join("");
  const r = SI.buildSelected({ chunks: [{ text: many, group: "now" }], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r.digest.length <= SI.DIGEST_MAX && /요지 생략 \d+개 파일/.test(r.digest), "요지가 4,000자를 넘으면 생략 줄로 개수를 알림");
  const few = Array.from({ length: 6 }, (_, i) => sec("src/g" + i + ".js", ["+b" + i])).join("");
  const r2 = SI.buildSelected({ chunks: [{ text: few, group: "now" }], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r2.digest.split("\n").length === 6 && /src\/g5\.js/.test(r2.digest), "★바뀐 파일마다 요지 한 줄(본문을 못 받아도 보임)");
  // 3-2 파일 귀속: 무작위 이름 연결로 번갈아 뽑혀도 모든 묶음이 자기 파일 머리줄 아래
  let attribOk = true, lenOk = true, cases = 0;
  for (let t = 0; t < 60; t++) {
    const nf = ri(2, 8), files = [], hits = [];
    for (let f = 0; f < nf; f++) { const hs = []; for (let h = 0; h < ri(1, 5); h++) hs.push("+MARK_f" + f + "_h" + h + "\n+callShared" + ri(0, 3) + "()\n" + "+" + "q".repeat(ri(10, 900))); files.push(sec("src/m" + f + ".js", hs)); }
    for (let k = 0; k < 4; k++) hits.push({ token: "callShared" + k, files: ["lib/other" + k + ".js"] });
    const r3 = SI.buildSelected({ chunks: [{ text: files.join(""), group: "now" }], tokenHits: hits, extractDiffTokens: core.extractDiffTokens, cap: ri(1500, 20000) });
    let cur = null;
    for (const ln of r3.body.split("\n")) {
      const m = /^diff --git a\/src\/m(\d+)\.js/.exec(ln); if (m) { cur = m[1]; continue; }
      const k = /^\+MARK_f(\d+)_h/.exec(ln); if (k && k[1] !== cur) attribOk = false;
    }
    if (totalOf(r3) > r3.summary.chars + 1 || totalOf(r3) > 20000) lenOk = false;
    cases++;
  }
  ok(attribOk, "★번갈아 뽑힌 어떤 순서에서도 묶음이 자기 파일 머리줄 아래(설계 검증 1회차 · " + cases + "가지)");
  // 3-3 길이: 구획 1~400 × 모양(아주 작음·섞임·긴 줄·한글 이모지) × 상한 2만·4만 — 실제 조립 길이 ≤ 상한
  let worst = 0, guardMoved = 0; const shapes = ["tiny", "mixed", "long", "emoji"];
  for (const C of [20000, 40000]) for (const n of [1, 10, 57, 58, 115, 400]) for (const sh of shapes) {
    const parts = [];
    for (let i = 0; i < n; i++) {
      const hs = []; for (let h = 0; h < (sh === "tiny" ? 1 : ri(1, 4)); h++) {
        const body = sh === "long" ? "+" + "x".repeat(ri(800, 60000)) : sh === "emoji" ? "+" + "가😀".repeat(ri(5, 400)) : sh === "tiny" ? "+t" : Array.from({ length: ri(1, 80) }, () => "+" + "a".repeat(ri(0, 120))).join("\n");
        hs.push(body + "\n+nameRef" + (i % 7) + "()");
      }
      parts.push(sec("p/f" + i + ".ts", hs));
    }
    const hits = Array.from({ length: 7 }, (_, k) => ({ token: "nameRef" + k, files: ["x/y" + k + ".ts"] }));
    const r4 = SI.buildSelected({ chunks: [{ text: parts.join(""), group: rnd() < 0.5 ? "now" : "committed" }], tokenHits: hits, extractDiffTokens: core.extractDiffTokens, cap: C });
    const tot = totalOf(r4); worst = Math.max(worst, tot - C); if (tot > C) lenOk = false;
    if (r4.summary.guard) guardMoved++;
  }
  ok(lenOk && worst <= 0, "★요지+본문+고지 합 ≤ 상한(구획 1~400 × 모양 넷 × 2만·4만 · 넘친 최대 " + worst + "자)");
  ok(guardMoved === 0, "★안전장치(조립 뒤 끝 자르기)가 한 번도 움직이지 않음 — 머리줄·고지·잘림 표시 몫까지 미리 계산됨(" + guardMoved + "번)");
}

console.log("[4] 골라 싣기 — 갈래·번갈아 뽑기·정직 고지");
{
  const a = sec("src/a.js", ["+const v = fooBarBaz();"]);
  const b = sec("src/b.js", ["+qux_quux(1);"]);
  const d = sec("docs/d.md", ["+the model json value with that"]);
  const hits = [{ token: "fooBarBaz", files: ["src/other.js"] }, { token: "qux_quux", files: ["src/c.js"] }, { token: "model", files: ["src/z.js"] }, { token: "json", files: ["src/z.js"] }];
  const known = new Map([["src/b.js", new Set(["src/c.js"])]]);
  const r = SI.buildSelected({ chunks: [{ text: a + b + d, group: "now" }], tokenHits: hits, knownPartners: known, extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r.summary.hunks.sent.newLink === 1 && r.summary.hunks.sent.known === 1 && r.summary.hunks.sent.rest === 1, "★갈래: 지도에 없는 이름 결합=① · 아는 연결만=② · 둘 다 없음=③");
  ok(r.summary.selection === "applied" && /^고른 방식 — 지도에 없는 연결 1곳 · 아는 연결 1곳 · 나머지 1곳/.test(r.notice), "고른 방식 고지(자료 줄)");
  ok(!/model|json/.test(r.digest.split("\n")[2] || ""), "★보통 낱말(model·json)은 다른 파일과 잇는 이름으로 세지 않음(이름 모양 거르기)");
  // 번갈아 뽑기: ① 이 많아도 ②·③ 이 굶지 않음(②·③ 묶음도 커서 ① 이 예산을 다 먹으면 들어갈 자리가 없는 조건)
  const lane1 = Array.from({ length: 10 }, (_, i) => sec("src/n" + i + ".js", ["+linkTok" + i + "();\n+" + "w".repeat(1300)])).join("");
  const hits2 = Array.from({ length: 10 }, (_, i) => ({ token: "linkTok" + i, files: ["lib/l" + i + ".js"] }));
  const bBig = sec("src/b.js", ["+qux_quux(1);\n+" + "k".repeat(1300)]), dBig = sec("docs/d.md", ["+the model json value with that\n+" + "m".repeat(1300)]);
  const r2 = SI.buildSelected({ chunks: [{ text: lane1 + bBig + dBig, group: "now" }], tokenHits: hits.concat(hits2), knownPartners: known, extractDiffTokens: core.extractDiffTokens, cap: 7000 });
  ok(r2.summary.hunks.sent.known === 1 && r2.summary.hunks.sent.rest === 1 && r2.summary.hunks.sent.newLink >= 1 && r2.summary.hunks.sent.newLink < 10, "★예산이 모자라도 ②·③ 이 굶지 않음(번갈아 · ① " + r2.summary.hunks.sent.newLink + "곳)");
  // 아는 연결도 있고 지도에 없는 연결도 있는 파일 → ①(정찰의 몫 '지도 밖'이 먼저)
  const e = sec("src/e.js", ["+import { brandNewThing } from './q';"]);
  const r5 = SI.buildSelected({ chunks: [{ text: e, group: "now" }], tokenHits: [{ token: "brandNewThing", files: ["src/q.js"] }], knownPartners: new Map([["src/e.js", new Set(["src/p.js"])]]), extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r5.summary.hunks.sent.newLink === 1 && r5.summary.hunks.sent.known === 0, "★아는 연결이 있어도 지도에 없는 연결이 생기면 ①");
  // 바뀐 파일끼리 새로 생긴 연결(저장소 역참조는 바뀐 파일을 빼고 셈 → 다른 바뀐 구획의 변경 글로 봄)
  const x = sec("src/x.js", ["+export function newHelperFn() {}"]), y = sec("src/y.js", ["+newHelperFn();"]);
  const r6 = SI.buildSelected({ chunks: [{ text: x + y, group: "now" }], tokenHits: [], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r6.summary.hunks.sent.newLink === 2 && r6.summary.selection === "applied", "★바뀐 두 파일 사이에 새로 생긴 연결도 ①(새 파일·새 함수)");
  // 편재 판정은 합친 전체로(설계 검증 3회차): 바뀐 파일 13개가 같은 이름 + 바깥 참조 1개 → 편재 → 연결 아님
  const thirteen = Array.from({ length: 13 }, (_, i) => sec("src/u" + i + ".js", ["+fooBarQux(" + i + ");"])).join("");
  const r7 = SI.buildSelected({ chunks: [{ text: thirteen, group: "now" }], tokenHits: [{ token: "fooBarQux", files: ["lib/ext.js"] }], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r7.summary.hunks.sent.newLink === 0 && r7.summary.selection === "fallback-order", "★바뀐 파일 13개 + 바깥 1개가 쓰는 이름은 편재 — 새 연결 13곳으로 되살아나지 않음");
  // 수집기가 이미 편재로 뺀 이름(droppedTokens) · 부르는 쪽이 편재로 판정한 이름 → 바뀐 파일끼리 나와도 연결 아님
  const r8 = SI.buildSelected({ chunks: [{ text: x + y, group: "now" }], droppedTokens: ["newHelperFn"], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  const r9 = SI.buildSelected({ chunks: [{ text: x + y, group: "now" }], ubiquitousNames: ["newHelperFn"], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r8.summary.hunks.sent.newLink === 0 && r9.summary.hunks.sent.newLink === 0, "★수집기가 편재로 뺀 이름·부르는 쪽이 편재로 판정한 이름은 연결 증거가 아님");
  // 수집기 상위 30개 밖 이름은 부르는 쪽이 찾은 역참조(extraRefs)로 판정
  const r10 = SI.buildSelected({ chunks: [{ text: e, group: "now" }], extraRefs: [{ token: "brandNewThing", files: ["src/q.js"] }], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r10.summary.hunks.sent.newLink === 1, "부르는 쪽이 넘긴 역참조(extraRefs)로 지도에 없는 연결을 판정");
  ok(SI.namesInChunks([{ text: e + x, group: "now" }], core.extractDiffTokens).sort().join() === ["brandNewThing", "newHelperFn"].sort().join(), "역참조를 찾을 이름 목록(코드 이름 모양만 · 중복 없음)");
  // 신호 없음 → 고르지 못함 · 지금 고치는 것 먼저
  const r3 = SI.buildSelected({ chunks: [{ text: sec("old/c1.md", ["+x"]), group: "committed" }, { text: sec("new/w1.md", ["+y"]), group: "now" }], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
  ok(r3.summary.selection === "fallback-order" && /^고르지 못함 — 원래 순서/.test(r3.notice), "★신호가 없으면 '고르지 못함 — 원래 순서'(고른 것처럼 보이지 않게)");
  ok(r3.body.indexOf("new/w1.md") >= 0 && r3.body.indexOf("new/w1.md") < r3.body.indexOf("old/c1.md"), "같은 점수면 지금 고치는 것 먼저(E8)");
  ok(/# \(직전 지도 뒤 커밋분\)/.test(r3.body) && /커밋분/.test(r3.digest), "커밋분 구획 표시(요지·본문)");
}

console.log("[5] 나눠 채우기(§11 B 안)");
{
  let ok1 = true, ok2 = true, ok3 = true, n9 = 0;
  for (const C of [20000, 40000]) for (const n of [1, 10, 57, 58, 115, 417]) for (let t = 0; t < 3; t++) {
    const parts = []; const sizes = [];
    for (let i = 0; i < n; i++) { const s = sec("z/f" + i + ".js", [Array.from({ length: ri(1, 200) }, () => "+" + (rnd() < 0.05 ? "x".repeat(ri(800, 20000)) : "a".repeat(ri(0, 100)))).join("\n")]); parts.push(s); sizes.push(s.length); }
    const r = SI.fillEvenly({ chunks: [{ text: parts.join(""), group: "now" }], cap: C });
    if (r.text.length > C) ok1 = false;
    const heads = (r.text.match(/^diff --git /mg) || []).length;
    const nob = /본문을 못 실은 파일 (\d+)개/.exec(r.text);
    if (heads + (nob ? Number(nob[1]) : 0) !== n) ok2 = false;
    if (r.summary.withBody !== heads) ok3 = false;
    n9++;
  }
  ok(ok1, "★조립 길이 ≤ 상한(" + n9 + "가지)"); ok(ok2, "본문 실은 파일 + 못 실은 개수 = 전체"); ok(ok3, "요약의 본문 실은 수 = 실제 머리줄 수");
}

console.log("[6] 이미 아는 연결(D-7)");
{
  const nodes = [{ id: "n1", anchors: [{ path: "src/a.js" }], state: { lifecycle: "active" } }, { id: "n2", anchors: [{ path: "src/b.js" }], state: { lifecycle: "active" } }, { id: "n3", anchors: [{ path: "src/c.js" }], state: { lifecycle: "active" } }, { id: "n4", anchors: [{ path: "src/dead.js" }], state: { lifecycle: "retired" } }, { id: "n5", anchors: [{ path: "src/far.js" }], state: { lifecycle: "active" } }];
  const edges = [{ from: "n1", to: "n3", relation: "calls", state: { lifecycle: "active", confidence: "candidate" } }, { from: "n1", to: "n2", relation: "imports", state: { lifecycle: "active", confidence: "confirmed" } }, { from: "n1", to: "n4", relation: "calls", state: { lifecycle: "active", confidence: "confirmed" } }, { from: "n3", to: "n5", relation: "calls", state: { lifecycle: "active", confidence: "confirmed" } }, { from: "n2", to: "n3", relation: "mirrors", state: { lifecycle: "retired", confidence: "confirmed" } }];
  const K = SI.knownLinks({ topology: { nodes, edges }, seeds: ["src/a.js", "src/b.js"] });
  const ls = K.text.split("\n");
  ok(K.total === 2 && ls.length === 2, "★바뀐 파일과 닿은 살아 있는 연결만(내려간 칸·연결 · 바뀐 파일과 안 닿은 연결 제외)");
  ok(/src\/a\.js ↔ src\/b\.js \(imports · 확인됨\)/.test(ls[0]), "둘 다 바뀐 파일끼리 → 확인됨 → 후보 순");
  ok(K.partners.get("src/a.js").has("src/c.js") && K.partners.get("src/b.js").has("src/a.js"), "이미 아는 상대 파일 집합(E-3 · D-4' 의 K)");
  const big = { nodes: [{ id: "h", anchors: [{ path: "hub.ts" }], state: { lifecycle: "active" } }].concat(Array.from({ length: 700 }, (_, i) => ({ id: "x" + i, anchors: [{ path: "t/x" + i + ".ts" }], state: { lifecycle: "active" } }))), edges: Array.from({ length: 700 }, (_, i) => ({ from: "x" + i, to: "h", relation: "validates", state: { lifecycle: "active", confidence: "confirmed" } })) };
  const K2 = SI.knownLinks({ topology: big, seeds: ["hub.ts"] });
  ok(K2.shown <= SI.KNOWN_LINES_MAX && K2.text.length <= SI.KNOWN_CHARS_MAX && /… 외 \d+개/.test(K2.text), "★중심 파일(연결 700개)도 40줄·3,000자 안 + '외 n개'");
  ok(K2.knownPartners.length === SI.KNOWN_PARTNERS_MAX && K2.knownTruncated === true, "아는 상대 파일 500개 상한 · 넘으면 knownTruncated");
  const K3 = SI.knownLinks({ topology: null, seeds: ["a.js"], ledgerPairs: [{ a: "a.js", b: "lib/q.js" }] });
  ok(K3.text === "" && K3.hasTopology === false && K3.partners.get("a.js").has("lib/q.js"), "지도가 없으면 목록 없음(지금처럼) · 관찰 일지 짝은 판정 재료로");
  const lp = SI.ledgerPairsOf([{ text: "bridge/x.js 가 src/y.ts 를 읽는다" }, { text: "무관 docs/z.md" }], ["src/y.ts"]);
  ok(lp.length === 1 && lp[0].a === "src/y.ts" && lp[0].b === "bridge/x.js", "관찰 일지 항목에서 바뀐 파일과 짝지은 경로");
}

console.log("[7] 체크섬 목록(D-1④)");
{
  ok(SI.isChecksumList("3f2a9c0b1d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8  codex-peek-0.1.110-installer.zip\nab12cd34ef56ab12cd34ef56ab12cd34  *x.vsix\n"), "★지문+이름 줄만 있으면 체크섬 목록(이름이 아니라 내용 모양)");
  ok(!SI.isChecksumList("# 제목\n3f2a9c0b1d4e5f60718293a4b5c6d7e8  a.zip"), "다른 줄이 섞이면 아님");
  ok(!SI.isChecksumList("") && !SI.isChecksumList("abc def"), "빈 글·짧은 16진은 아님");
}

console.log("[8] 실측 예 — 커밋 029ec53→8166013(파일 10개 · 109,928자)");
{
  const g = (args) => cp.spawnSync("git", ["-C", ROOT, ...args], { encoding: "utf8", maxBuffer: 256 << 20 });
  const d = g(["diff", "029ec53", "8166013"]);
  if (d.status !== 0 || !d.stdout) console.log("  ⏭ 이 환경에 두 커밋이 없어 건너뜀(시험 수에 넣지 않음)");
  else {
    const r = SI.buildSelected({ chunks: [{ text: d.stdout, group: "committed" }], extractDiffTokens: core.extractDiffTokens, cap: 20000 });
    ok(r.digest.split("\n").length === 10, "요지 10줄(파일 전부)");
    ok(/src\/cc-remember\.ts/.test(r.body) && /tests\//.test(r.body) && /src\/extension\.ts/.test(r.body), "★지금 방식에서 0자였던 src·tests 변경이 본문에 들어감");
    ok(totalOf(r) <= 20000, "세 글 합 ≤ 2만(" + totalOf(r) + "자)");
  }
}

console.log("[9] 이름·상태 이력 읽기(§13 R-2)");
{
  const log = [
    "abc1234|1700000000|feat x",
    "M\tbridge/a.js",
    "A\tbridge/new.js",
    "R087\tbridge/old.js\tbridge/renamed.js",
    "C075\tsrc/x.ts\tsrc/y.ts",
    'A\t"docs/\\355\\225\\234.md"',
    "",
    "def5678|1690000000|fix",
    "M\tinstall.js",
  ].join("\n");
  const cs = SI.parseGitLogStatus(log);
  ok(cs.length === 2 && cs[0].hash === "abc1234" && cs[0].ts === 1700000000000 && cs[0].subject === "feat x", "커밋 머리(해시·시각·제목)");
  ok(JSON.stringify(cs[0].files) === JSON.stringify(["bridge/a.js", "bridge/new.js", "bridge/renamed.js", "src/y.ts", "docs/한.md"]), "바뀐 파일 — 이름 바꿈·복사는 새 경로 · 따옴표 한글 경로 되돌림");
  ok(JSON.stringify(cs[0].added) === JSON.stringify(["bridge/new.js", "src/y.ts", "docs/한.md"]), "새로 생긴 파일 = A · 복사(C)의 새 경로 (이름 바꿈 R 은 아님)");
  ok(cs[1].files.length === 1 && cs[1].added.length === 0, "새 파일 없는 커밋");
}

console.log("[10] 새 파일 동반(§13 R-2)");
{
  const ledger = require(path.join(ROOT, "bridge", "scope-ledger-core.js"));
  const C = (subject, added, mod) => ({ subject, files: [...added, ...mod], added });
  const commits = [
    C("f1", ["bridge/n1.js", "gen/same.md"], ["install.js", "src/hook-setup.ts", "package.json", "README.md", "package-lock.json", "out/x.js"]),
    C("f2", ["bridge/n2.js", "gen/same.md"], ["install.js", "src/hook-setup.ts", "package.json", "README.md", "package-lock.json", "out/x.js"]),
    C("f3", ["bridge/n3.js", "gen/same.md"], ["install.js", "src/hook-setup.ts", "package.json", "README.md", "package-lock.json", "out/x.js"]),
    C("f4", ["bridge/n4.js"], ["install.js", "src/hook-setup.ts", "package.json", "package-lock.json", "out/x.js"]),
    C("f5", ["bridge/n5.js"], ["package.json"]),
    C("t1", ["tests/t1.test.js"], ["package.json", "install.js"]),
    C("chore(release): 0.1.2", ["bridge/z.js"], ["install.js"]),
    C("big", ["bridge/big.js"], Array.from({ length: 34 }, (_, i) => "m/f" + i + ".js")),
    C("plain", [], ["install.js", "README.md"]),
  ];
  const r = SI.newFileCoChange(commits, ["bridge/new-thing.js"], { exclude: ["bridge/new-thing.js", "src/hook-setup.ts"], isMechanical: ledger.isMechanicalCommit });
  const g = r[0];
  ok(r.length === 1 && g.folder === "bridge" && g.m === 5, "폴더 bridge 에 새 파일이 생긴 비기계 커밋 m=5(릴리스·34파일 커밋·다른 폴더·새 파일 없는 커밋 제외)");
  ok(JSON.stringify(g.candidates.map((c) => c.file + ":" + c.n)) === JSON.stringify(["package.json:5", "install.js:4", "README.md:3"]), "후보 순서·횟수 — package.json 은 남김 · lock·out/ 생성물 제외 · 씨앗(hook-setup) 제외");
  ok(!g.candidates.some((c) => /^bridge\/n\d/.test(c.file) || c.file === "gen/same.md"), "그 커밋에서 새로 생긴 파일은 동반 후보가 아님(지웠다 다시 만든 파일이 문턱을 넘어도)");
  ok(!g.candidates.some((c) => /package-lock|^out\//.test(c.file)), "생성물(lock·out/)은 문턱(4번)을 넘어도 후보 아님");
  const noMech = SI.newFileCoChange(commits, ["bridge/q.js"], {});
  ok(noMech[0].m === 6, "기계 커밋 판정을 넘기지 않으면 릴리스 커밋이 들어와 m=6(새 파일 커밋 5 + 릴리스 1) · 34파일 커밋은 30개 초과로 여전히 빠짐" + " — m=" + noMech[0].m);
  const many = Array.from({ length: 8 }, (_, i) => C("x" + i, ["lib/a" + i + ".js"], i < 3 ? ["lib/idx.js"] : []));
  const r2 = SI.newFileCoChange(many, ["lib/new.js"], {});
  ok(r2[0].m === 8 && r2[0].candidates.length === 0, "n=3 이어도 2n < m(3/8)이면 후보 아님");
  const wide = Array.from({ length: 4 }, (_, i) => C("w" + i, ["w/a" + i + ".js"], ["k1", "k2", "k3", "k4", "k5", "k6", "k7"].map((k) => k + ".js")));
  ok(SI.newFileCoChange(wide, ["w/n.js"], {})[0].candidates.length === SI.NEWCO_TOP, "폴더마다 상위 " + SI.NEWCO_TOP + "개");
  const root = [C("r1", ["A.md"], ["index.js"]), C("r2", ["B.md"], ["index.js"]), C("r3", ["C.md"], ["index.js"])];
  const r3 = SI.newFileCoChange(root, ["NEW.md", "bridge/zz.js"], {});
  ok(r3.length === 2 && r3[0].folder === "" && r3[0].candidates[0].file === "index.js" && r3[1].folder === "bridge" && r3[1].m === 0, "루트 폴더 · 새 파일 폴더마다 따로(이력 없는 폴더 m=0)");
  ok(SI.GENERATED_RE.test("yarn.lock") && SI.GENERATED_RE.test("a/dist/x.js") && !SI.GENERATED_RE.test("package.json") && !SI.GENERATED_RE.test("src/outline.ts"), "생성물 판정 — package.json·out 으로 시작하는 이름은 생성물 아님");
}

console.log("[11] 기계 후보 목록(§13 R-1)");
{
  const fileList = ["src/A.ts", "lib/K.ts", "lib/n.ts", "lib/t.ts", "install.js", "lib/c.ts", ".env.local"];
  const r = SI.machineCandidates({
    seeds: ["src/A.ts"],
    knownPartners: new Map([["src/a.ts", ["lib/k.ts"]]]),
    tokenHits: [{ token: "fooBar", files: ["lib/K.ts", "lib/n.ts", "gone/x.ts"] }, { token: "BAZ_Q", files: ["lib/n.ts"] }, { token: "qq_x", files: ["lib/t.ts"] }],
    newFileCo: [{ folder: "bridge", m: 5, candidates: [{ file: "install.js", n: 4 }] }],
    coChange: { sparse: false, candidates: [{ file: "lib/c.ts", n: 6 }, { file: "src/A.ts", n: 9 }, { file: ".env.local", n: 3 }] },
    fileList,
    isSensitive: (p) => /\.env/.test(p),
  });
  ok(JSON.stringify(r.items.map((i) => i.path + ":" + i.score)) === JSON.stringify(["lib/K.ts:5", "lib/n.ts:4", "lib/t.ts:2", "install.js:2", "lib/c.ts:1", ".env.local:1"]), "점수 합·순서 · 동점은 먼저 더해진 재료 순(이름 참조 → 새 파일 동반) · 씨앗·저장소에 없는 파일 제외 · 표기는 파일 목록 대소문자");
  ok(r.lines[0] === "#1 lib/K.ts — 아는 연결(A.ts) · 바뀐 이름(fooBar)" && /^#4 install\.js — 새 파일 동반\(bridge\/ 새 파일 커밋 5번 중 4번\)$/.test(r.lines[3]) && /^#5 lib\/c\.ts — 함께 변경\(6회\)$/.test(r.lines[4]), "줄 = #번호 경로 — 근거");
  ok(r.lines[5] === "#6 (가림) — 함께 변경(3회)", "민감 범주 경로는 가림");
  const sp = SI.machineCandidates({ seeds: [], coChange: { sparse: true, candidates: [{ file: "x.js", n: 9 }] } });
  ok(sp.total === 0 && sp.text === "", "표본 부족(sparse) 함께 변경은 쓰지 않음 · 빈 목록");
  const bigFiles = Array.from({ length: 25 }, (_, i) => "deep/" + "d".repeat(150) + "/f" + i + ".js");
  const big = SI.machineCandidates({ seeds: [], tokenHits: [{ token: "t_" + "x".repeat(400), files: bigFiles }] });
  ok(big.shown === SI.MACHINE_CAP && big.overflow === 5 && /\(그 밖 5개 — 점수 낮아 생략\)$/.test(big.text), "상한 " + SI.MACHINE_CAP + "줄 · 넘친 수 고지");
  ok(big.lines.every((l) => l.length <= SI.MACHINE_LINE_MAX), "줄 길이 ≤ " + SI.MACHINE_LINE_MAX);
  ok(big.lines.every((l, i) => l.startsWith("#" + (i + 1) + " " + bigFiles[i] + " — 바뀐 이름(t_")) && JSON.stringify(big.listed) === JSON.stringify(bigFiles.slice(0, 20)), "★경로는 자르지 않고 근거 글만 줄임(설계 검증 — 잘린 경로는 없는 파일) · 실린 경로 목록(listed)");
  const longP = "src/" + "a".repeat(240) + ".ts";
  const lo = SI.machineCandidates({ seeds: [], tokenHits: [{ token: "k_1", files: [longP, "ok/b.ts"] }] });
  ok(lo.shown === 1 && lo.longOmitted === 1 && lo.lines[0] === "#1 ok/b.ts — 바뀐 이름(k_1)" && /\(경로가 너무 길어 뺀 후보 1개\)$/.test(lo.text) && JSON.stringify(lo.listed) === JSON.stringify(["ok/b.ts"]), "'#번호 경로'만으로 상한을 넘는 후보는 번호 없이 빼고 수를 고지");
  const sx = SI.machineCandidates({ seeds: [".env.bak-token-example"], knownPartners: new Map([[".env.bak-token-example", ["src/public.ts"]]]), newFileCo: [{ folder: "secrets", m: 4, candidates: [{ file: "src/reg.ts", n: 3 }] }], isSensitive: (p) => /(^|\/)\.env|(^|\/)secrets$/.test(p) });
  ok(sx.lines[0] === "#1 src/public.ts — 아는 연결((가림))" && sx.lines[1] === "#2 src/reg.ts — 새 파일 동반((가림)/ 새 파일 커밋 4번 중 3번)" && !/\.env|secrets/.test(sx.text), "★근거 글의 씨앗 이름·새 파일 폴더도 민감 범주면 가림(설계 검증 ab-7)");
  const dup = SI.machineCandidates({ seeds: [], tokenHits: ["a1", "a2", "a3", "a4", "a5"].map((t) => ({ token: t + "_n", files: ["z.js"] })) });
  ok(dup.items[0].score === 10 && /바뀐 이름\(a1_n, a2_n, a3_n 외 2\)/.test(dup.lines[0]), "같은 재료 근거는 3개까지 + 외 수");
}

console.log("[12] 정찰 판정 세기(§13-7 judgeMachineList) — 목록 경로 대조 · 정찰이 쓴 '(목록 밖)' 표기는 안 씀");
{
  const list = ["install.js", "src/hook-setup.ts", "bridge/map-cutover.js", "package.json", "docs/README.en.md"];
  const seeds = ["bridge/scout-auto.js", "tests/scout-auto.test.js"];
  const files = new Set(["install.js", "bridge/contract-lib.js", "tests/codex-stop-guard.test.js", "PRIVACY.md", "tests/scout-auto.test.js"]); // 씨앗 파일도 실제로 있음 — 그래도 목록 밖으로 세지 않아야 함
  const exists = (p) => files.has(p);
  const map = [
    "① 직접 영향 후보",
    "- #1 install.js [high] 새 파일 설치 목록",
    "- #2 src/hook-setup.ts [medium] 배포 목록",
    "- bridge/contract-lib.js [high] 헬퍼 공유 (목록 밖)",
    "② 간접 영향 후보",
    "- tests/codex-stop-guard.test.js [low] Stop 훅 시험",
    "- tests/scout-auto.test.js [high] 씨앗 자신",
    "- bridge/ghost.js [low] 없는 파일",
    "③ 테스트",
    "- map-cutover.js [medium] 이름만 적음",
    "④ 문서/설정/UI·함께 고칠 목록",
    "- PRIVACY.md [low] 자동 정찰 설명",
    "⑤ 범위 밖",
    "- #4 package.json — 시험 목록 아님",
    "- #2 src/hook-setup.ts — ①에 이미",
    "⑥ MAP patch 후보",
    "- docs/README.en.md ↔ README.md",
  ].join("\n");
  const j = SI.judgeMachineList(map, { list, seeds, exists });
  ok(j && j.listed === 5 && j.confirmed === 3 && j.dropped === 1 && j.unjudged === 1, "확인 3(경로 · 경로 · 폴더 없는 이름이 목록 안에서 하나로 풀림) · 뺌 1(⑤ 에만) · 판정 없음 1(⑥ 에만 나온 목록 경로는 판정 아님) — " + JSON.stringify(j));
  ok(j.outOfList === 3, "목록 밖 3 = contract-lib.js · codex-stop-guard.test.js · PRIVACY.md (씨앗·없는 파일 제외)");
  ok(JSON.stringify(j.droppedPaths) === JSON.stringify(["package.json"]), "[§13-9] 뺀 목록 경로를 경로로도 돌려줌(⑤ 에만 나온 것 — ①~④ 에도 나온 src/hook-setup.ts 는 아님) — " + JSON.stringify(j.droppedPaths));
  ok(SI.judgeMachineList(map, { list: [], seeds, exists }) === null && SI.judgeMachineList(map, {}) === null, "목록이 없으면 null(카드 줄·요약 없음)");
  // 경계: 앞부분만 같은 다른 경로 · 저장소 밖 언급 줄 · 대소문자
  const m2 = "① 직접\n- install.js.map [high] 다른 파일\n- C:\\outside\\src\\hook-setup.ts [high] 바깥 경로 줄은 줄째 뺌\n- SRC/Hook-Setup.ts? 아니고 src/HOOK-setup.ts [low] 대소문자\n⑤ 범위 밖\n- 없음";
  const j2 = SI.judgeMachineList(m2, { list: ["install.js", "src/hook-setup.ts"], seeds: [], exists: () => true });
  ok(j2.confirmed === 1 && j2.unjudged === 1, "'install.js.map' 은 install.js 확인이 아님 · 대소문자 다른 경로 표기는 확인 — " + JSON.stringify(j2));
  const m3 = "① 직접\n- C:\\outside\\install.js [high]\n- /mnt/c/C++/src/hook-setup.ts [low]\n⑤ 범위 밖\n- 없음";
  const j3 = SI.judgeMachineList(m3, { list: ["install.js", "src/hook-setup.ts"], seeds: [], exists: () => true });
  ok(j3.confirmed === 0 && j3.outOfList === 0, "저장소 밖을 언급한 줄의 경로는 확인·목록 밖 어디에도 세지 않음 — " + JSON.stringify(j3));
  const m4 = "## 지도\n① 직접\n- 파일src/new.ts [low] 붙은 한글\n- ../up/x.ts [low]\n⑤ 범위 밖\n- install.js — 불필요";
  const j4 = SI.judgeMachineList(m4, { list: ["install.js"], seeds: [], exists: (p) => p === "src/new.ts" || p === "up/x.ts" });
  ok(j4.dropped === 1 && j4.outOfList === 1, "앞에 붙은 한글을 떼고 본 경로는 목록 밖 · .. 구획은 거부 — " + JSON.stringify(j4));
  ok(SI.judgeMachineList("판정 표기 없는 자유 글 install.js", { list: ["install.js"], exists: () => true }).unjudged === 1, "① 이 없는 글은 확인 0(실험 채점과 같음)");
  const dupBase = SI.judgeMachineList("① 직접\n- a.ts [high]", { list: ["src/a.ts", "lib/a.ts"], exists: () => true });
  ok(dupBase.confirmed === 0 && dupBase.outOfList === 1, "폴더 없는 이름이 목록 안에서 둘로 풀리면 확인 아님(저장소 맨 위 a.ts 가 있으면 목록 밖) — " + JSON.stringify(dupBase));
  // 되돌림 점검이 찾은 빈틈(2026-11-15) — 각 규칙을 실제로 건드리는 반례
  const lb = SI.judgeMachineList("① 직접\n- scripts/install.js [high] 다른 폴더의 같은 이름", { list: ["install.js"], exists: () => false });
  ok(lb.confirmed === 0, "경로 앞 경계: 'scripts/install.js' 는 맨 위 install.js 확인이 아님 — " + JSON.stringify(lb));
  const so1 = SI.judgeMachineList("① 직접\n- install.js (위치: C:\\old src) [high] 바깥 위치를 함께 말한 줄\n⑤ 범위 밖\n- 없음", { list: ["install.js"], exists: () => true });
  ok(so1.confirmed === 0 && so1.unjudged === 1, "저장소 밖 위치를 함께 언급한 줄은 그 줄의 경로를 세지 않음(줄째 빼기) — " + JSON.stringify(so1));
  const rj = SI.judgeMachineList("① 직접\n- 참고:x.ts [low]\n- y.ts:12 [low]", { list: ["z.js"], exists: () => true });
  ok(rj.outOfList === 1, "콜론이 경로 조각 안에 붙은 '참고:x.ts' 는 세지 않음(바깥 모양 거부 — 실험 채점과 같음) · 줄 번호 표기 'y.ts:12' 는 경로 y.ts 로 셈 — " + JSON.stringify(rj));
  const rj2 = SI.judgeMachineList("① 직접\n- 참고:x.ts [low]", { list: ["z.js"], exists: () => true });
  ok(rj2.outOfList === 0, "콜론 붙은 조각만 있으면 목록 밖 0 — " + JSON.stringify(rj2));
  // 구현 검증 2회차 반례 — 같은 파일의 다른 표기(역슬래시 · 머리 ./)도 판정에 들어감(턴 끝 꼬리표와 같은 정규화)
  const nm1 = SI.judgeMachineList("① 직접\n- src\\a.ts [high] 역슬래시\n⑤ 범위 밖\n- ./lib/b.ts — 불필요", { list: ["src/a.ts", "lib/b.ts"], exists: () => true });
  ok(nm1.confirmed === 1 && nm1.dropped === 1 && nm1.unjudged === 0 && nm1.outOfList === 0, "★'src\\a.ts' 는 확인 · './lib/b.ts' 는 뺌 — " + JSON.stringify(nm1));
  const nm2 = SI.judgeMachineList("① 직접\n- ./src/a.ts [high]\n- x../y.ts? 아님", { list: ["src/a.ts"], exists: () => false });
  ok(nm2.confirmed === 1, "머리 ./ 표기도 확인 — " + JSON.stringify(nm2));
  const bn = SI.judgeMachineList("① 직접\n- x.js [high] 이름만", { list: ["bridge/x.js"], exists: () => true });
  ok(bn.confirmed === 1 && bn.outOfList === 0, "목록 파일을 이름만으로 가리킨 것은 확인이고 목록 밖이 아님(저장소 맨 위에 같은 이름이 있어도) — " + JSON.stringify(bn));
}

console.log("[13] 저장소 밖 언급 줄 빼기(stripOutside) — 실험 채점기에서 글자 그대로 옮김(한 곳)");
{
  const so = SI.stripOutside("a C:\\old src\\a.ts\nkeep src/b.ts\n/mnt/c/C++/src/x\nre /\"decision\"/ ok\n[a.ts](https://x/a.ts)\ntext \\n escape");
  ok(so.removed.length === 3 && /keep src\/b\.ts/.test(so.text) && /re \/"decision"\/ ok/.test(so.text) && /text \\n escape/.test(so.text), "드라이브·절대 경로·주소 줄은 빼고 정규식·이스케이프 줄은 남김 — " + JSON.stringify(so.removed));
  const ab = require("fs").readFileSync(path.join(ROOT, "scripts", "scope-pack-ab.js"), "utf8");
  ok(/const \{ stripOutside \} = SI;/.test(ab) && !/const OUTSIDE_MARK = /.test(ab), "실험 채점기는 공용 모듈의 규칙을 씀(사본 없음)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
