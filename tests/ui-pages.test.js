// 세션·지도·통계 머리와 안내 새 탭 테마(docs/UI-REDESIGN-2026-11-07.md §4 묶음 7 · src/ui-pages.ts)
// - 세 화면은 배치를 그대로 두고 다른 화면과 같은 머리(큰 제목+한 줄 설명)만 맞췄다
// - 안내 새 탭 넷은 대시보드에서 고른 테마·강조색·글자 대비·줄 간격을 따른다(테마 틀로 감싸고 색 정의를 덧붙임)
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const P = require(path.join(ROOT, "out", "ui-pages.js"));
const TH = require(path.join(ROOT, "out", "ui-theme.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const count = (s, m) => s.split(m).length - 1;

console.log("[1] 안내 HTML 에 테마를 입힌다(themedGuideHtml)");
{
  const tok = TH.uiTokenCss(), gcss = P.uiGuideCss();
  const html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>body{color:red}</style></head><body><h1>제목</h1><p>본문</p></body></html>';
  const cls = TH.uiAppClass({ theme: "paper", accent: "violet", contrast: "high", density: "compact" });
  const out = P.themedGuideHtml(html, cls);
  const iOld = out.indexOf("body{color:red}"), iTok = out.indexOf(tok), iG = out.indexOf(gcss), iEnd = out.indexOf("</style>");
  ok(iOld >= 0 && iTok > iOld && iG > iTok && iEnd > iG, "색 정의·글자 규칙을 안내 스타일 끝에 덧붙임(앞 규칙을 덮도록 뒤에)");
  ok(count(out, "<style>") === 1 && count(out, "</style>") === 1, "스타일 블록을 새로 만들지 않음(있으면 그 안에)");
  ok(out.includes(`<body><div class="app guide ${cls}"><h1>제목</h1><p>본문</p></div></body>`), "본문 전체를 테마 틀(app guide + 고른 테마 이름표)로 감쌈");
  ok(/class="app guide t-paper a-violet s-light c-high d-compact"/.test(out), "테마·강조색·밝기·대비·줄 간격 이름표가 모두 붙음");
  const out2 = P.themedGuideHtml('<html><head><title>x</title></head><body class="vscode-dark" data-x="1">a</body></html>', "t-auto a-auto");
  ok(out2.includes("<style>" + tok) && out2.includes(gcss + "</style></head>"), "스타일 블록이 없으면 </head> 앞에 새로 넣음");
  ok(out2.includes('<body class="vscode-dark" data-x="1"><div class="app guide t-auto a-auto">a</div></body>'), "body 에 붙은 VS Code 속성은 그대로 둠");
  const bad = P.themedGuideHtml("<html><head></head><body>a</body></html>", 't-x" onload="alert(1)"><script>');
  const m = bad.match(/<div class="app guide ([^"]*)">/);
  ok(!!m && !/[<>="]/.test(m[1]) && !bad.includes("onload=\"") && !bad.includes("<script>"), "테마 이름표에 따옴표·꺾쇠·등호가 섞여도 속성을 깨지 못함");
  const two = P.themedGuideHtml("<html><head></head><body>a<pre></body></pre></body></html>", "t-auto");
  ok(two.endsWith("</div></body></html>"), "틀은 마지막 </body> 앞에서 닫음");
}

console.log("[2] 색 정의를 대시보드와 같이 쓴다");
{
  const tok = TH.uiTokenCss();
  ok(TH.uiThemeCss().includes(tok), "대시보드 테마 CSS 가 같은 색 정의(uiTokenCss)를 그대로 품음");
  ok(/\.app\{[^}]*--vscode-foreground:var\(--u-fg\)/.test(tok) && /--vscode-panel-border:var\(--u-line\)/.test(tok), "틀 안에서 VS Code 색 이름을 테마 색으로 바꿈 — 안내의 옛 스타일이 그대로 테마를 따름");
  for (const c of ["t-paper", "t-graphite", "t-midnight", "t-linen", "a-violet", "c-high"]) ok(tok.includes(".app." + c), `색 정의에 ${c} 규칙이 있음`);
}

console.log("[3] 안내 글자 규칙");
{
  const g = P.uiGuideCss();
  ok(/\.app\.guide h1\{font-size:20px;line-height:28px/.test(g) && /\.app\.guide h2\{font-size:14px;line-height:20px/.test(g) && /\.app\.guide h3\{font-size:13px/.test(g), "제목 20 · 소제목 14 · 작은 제목 13(대시보드 다섯 단계)");
  ok(/\.app\.guide \.card\[style\*="border-top"\],\.app\.guide \.mode\[style\*="border-top"\]\{border-top:1px solid var\(--u-line\) !important\}/.test(g), "카드 윗줄 색띠를 중립 선으로(장식 색 없음 규칙) — .card · .mode 둘 다");
  // 안내 카드 중 윗줄 색띠를 인라인으로 거는 것은 모두 위 규칙의 이름(.card · .mode)이어야 한다 — 새 이름이 생기면 여기서 잡힘
  {
    const guideSrc = ["openReconGuide", "openMapModeGuide", "openRulesFlowGuide", "openScoutHealthReport"].map((f) => { const i = src.indexOf("function " + f + "("); return src.slice(i, src.indexOf("\nfunction ", i + 10)); }).join("\n");
    const tagged = [...guideSrc.matchAll(/class="([^"]*)"\s+style="[^"]*border-top/g)].map((m) => m[1].split(/\s+/)[0]);
    ok(tagged.length >= 4 && tagged.every((c) => c === "card" || c === "mode"), `윗줄 색띠를 거는 안내 칸 ${tagged.length}개가 모두 .card · .mode`);
    // 고정 색(#hex)은 배선도 그림(정찰 구조 안내의 그림) 말고는 위 중립 규칙이 덮는 자리에만 있어야 한다
    const recon = (() => { const i = src.indexOf("function openReconGuide("); return src.slice(i, src.indexOf("\nfunction ", i + 10)); })();
    const others = guideSrc.replace(recon, "");
    const hexUses = [...others.matchAll(/(style="[^"]*\$\{color\}[^"]*"|\.[a-z]+\{[^}]*#[0-9a-fA-F]{6}[^}]*\}|"#[0-9a-fA-F]{6}")/g)].map((m) => m[1]);
    const covered = (u) => /^style="border-top(-color)?:(3px solid )?\$\{color\}"$/.test(u) || /^style="color:\$\{color\}"$/.test(u) || /^\.limits\{/.test(u) || /^"#[0-9a-fA-F]{6}"$/.test(u);
    const rawHex = (others.match(/#[0-9a-fA-F]{6}\b/g) || []).length, seenHex = (hexUses.join(" ").match(/#[0-9a-fA-F]{6}/g) || []).length;
    ok(rawHex === seenHex, `고정 색 ${rawHex}개를 빠짐없이 위 모양으로 읽음(다른 모양으로 박힌 색 없음)`);
    ok(hexUses.length > 0 && hexUses.every(covered),`정찰 구조 밖 안내의 고정 색 ${hexUses.length}곳이 모두 중립 규칙 대상(윗줄 색띠 · 통계 숫자 · 읽는 법 띠 · 그 값)${hexUses.every(covered) ? "" : " — 덮이지 않음: " + hexUses.filter((u) => !covered(u)).slice(0, 3).join(" | ")}`);
  }
  ok(/\.app\.guide \.card \.num\[style\*="color"\]\{color:var\(--u-fg\) !important\}/.test(g) && /\.app\.guide \.limits\{border-left-color:var\(--u-line2\) !important\}/.test(g), "정찰 건강 리포트 통계 숫자 색 · 읽는 법 띠를 중립으로");
  ok(/\.app\.guide a\{color:var\(--u-link\)\}/.test(g), "링크는 테마 링크 색");
  ok(/\.app\.guide\.d-compact\{padding:/.test(g) && /\.app\.guide\.d-compact h2\{margin:/.test(g), "줄 간격 '촘촘'이 안내 틀에도 걸림");
  const rules = g.replace(/\/\*[\s\S]*?\*\//g, "").split("}").map((r) => r.trim()).filter(Boolean).map((r) => r.slice(0, r.indexOf("{")).trim());
  ok(rules.length > 5 && rules.every((s) => s === "html,body" || s.split(",").every((x) => x.trim().startsWith(".app.guide"))), "규칙은 html,body 하나 말고 모두 .app.guide 아래(대시보드로 새지 않음)");
  ok(!src.includes("uiGuideCss("), "대시보드는 안내 글자 규칙을 넣지 않음(extension.ts 직접 호출 없음)");
}

console.log("[4] 안내 새 탭 넷이 모두 테마를 입는다");
{
  const fns = ["openReconGuide", "openMapModeGuide", "openRulesFlowGuide", "openScoutHealthReport"];
  for (const f of fns) {
    const i = src.indexOf("function " + f + "(");
    const j = src.indexOf("\nfunction ", i + 10);
    const body = i >= 0 && j > i ? src.slice(i, j) : "";
    ok(/panel\.webview\.html = themedGuideHtml\(`<!DOCTYPE html>/.test(body) && body.includes("`, uiAppClass(loadUiPrefs()));"), `${f}: 고른 테마로 감싼 HTML 을 넣음`);
  }
  ok(count(src, "themedGuideHtml(") === 4, "themedGuideHtml 은 안내 넷에서만 씀");
  ok(/import \{ uiPagesCss, themedGuideHtml \} from "\.\/ui-pages";/.test(src), "ui-pages 를 가져옴");
}

console.log("[5] 세션·지도·통계 머리");
{
  const R = { sessions: ['id="tab-sessions"', 'id="tab-map"', "Codex 세션 연결", "Codex Session Link"], map: ['id="tab-map"', 'id="tab-stats"', "프로젝트 지도", "Project Map"], stats: ['id="tab-stats"', 'id="tab-adv"', "검증 통계", "Verify Stats"] };
  for (const [k, [a, b, ko, en]] of Object.entries(R)) {
    const i = src.indexOf(a), j = src.indexOf(b, i + 1);
    const head = src.slice(i, j).split("\n").slice(0, 2).join("\n");
    ok(head.includes(`<div class="pghead"><h1>\${t("${ko}", "${en}")}</h1><p class="pgsub"`), `${k}: 화면 첫 줄이 큰 제목+한 줄 설명(한글·영문)`);
    ok(!/<h2[ >]/.test(head), `${k}: 옛 h2 제목이 남지 않음`);
  }
  ok(src.includes('<p class="pgsub" id="cwsLabel">'), "세션 화면 설명 줄은 옛 칸(cwsLabel) 그대로 — 스크립트가 연결 위치를 채움");
  const c = P.uiPagesCss();
  ok(/\.pghead h1\{margin:0;font-size:24px;line-height:32px;font-weight:600/.test(c) && /\.pghead \.pgsub\{[^}]*color:var\(--u-fg2\)/.test(c), "머리 글자: 제목 24/32 · 설명은 보조 글자색");
  // 순서만 본다(묶음 6과 같은 방식 — 화면 CSS 가 하나 더해질 때마다 시험을 고치지 않게 · 2026-11-08 처음 설정 CSS 가 뒤에 붙음)
  const inj = src.indexOf("${uiAdvCss()}\n  ${uiPagesCss()}\n"), endCss = src.indexOf("</style></head>", inj);
  const between = inj > 0 && endCss > inj ? src.slice(inj + "${uiAdvCss()}\n  ${uiPagesCss()}\n".length, endCss) : "x";
  ok(inj > 0 && count(src, "${uiPagesCss()}") === 1 && /^(\s*\$\{ui[A-Za-z]+Css\(\)\}\n)*$/.test(between), "머리 CSS 는 설정 탭 CSS 바로 다음에 한 번 · </style> 까지는 화면 CSS 주입 줄만");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
