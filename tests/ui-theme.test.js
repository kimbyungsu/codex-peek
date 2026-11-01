// 화면 색상 테마(12종 · 2026-08-08) 소스 계약 — 두 색감 교차·기본 다크·colorful=무테마·간접층 재도장.
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };

console.log("[1] 테마 목록 — 12종·중복 없음·기본 다크·컬러풀 포함");
{
  const b = src.indexOf("const UI_THEMES:");
  const e = src.indexOf("];", b);
  const blk = src.slice(b, e);
  const ids = [...blk.matchAll(/id: "([a-z-]+)"/g)].map((m) => m[1]);
  ok(ids.length === 12, "테마 12종 (실측 " + ids.length + ")");
  ok(new Set(ids).size === ids.length, "id 중복 없음");
  ok(ids[0] === "dark" && ids.includes("colorful"), "다크(기본)+컬러풀 포함");
  const hexes = [...blk.matchAll(/[ab]: "(#[0-9a-f]{6})"/g)].map((m) => m[1]);
  ok(hexes.length === 22 && new Set(hexes).size >= 20, "파스텔 10쌍+다크 1쌍의 두 색(a·b) 실재·사실상 전부 상이(톤앤톤 아님)");
  ok(/return "dark"; \/\/ 사용자 결정: 기본은 다크 그레이 2색/.test(src), "저장 없음·손상=다크 기본");
  ok(/if \(o && UI_THEMES\.some\(\(t\) => t\.id === o\.theme\)\)/.test(src), "알 수 없는 id=기본으로 강등(오염 내성)");
}

console.log("[2] 저장·동기화 배선 — 전역 파일·검증 후 저장·푸시 수렴");
{
  ok(src.includes('path.join(BRIDGE_DIR, "ui-theme.json")'), "전역 파일(모든 창 공유·기존 감시 폴더)");
  ok(/if \(!UI_THEMES\.some\(\(t\) => t\.id === id\)\) return false;/.test(src), "저장 전 id 검증(임의 문자열 저장 금지)");
  ok(/m\?\.type === "saveUiTheme" && typeof m\.theme === "string"/.test(src), "저장 메시지 핸들러");
  ok(src.includes("uiTheme: loadUiTheme(),"), "상태 푸시에 테마 동봉");
  ok(src.includes("if (d.uiTheme && d.uiTheme !== curTheme) applyTheme(d.uiTheme);"), "다른 창 변경 동기화(같은 값=무동작)");
}

console.log("[3] 적용 계층 — 변수 3개+클래스만·colorful=무테마·경고색 보존");
{
  const b = src.indexOf("function applyTheme(id){");
  const e = src.indexOf("\n  }", b);
  const blk = b > 0 && e > b ? src.slice(b, e) : "";
  ok(blk.length > 0, "applyTheme 존재(호이스팅 함수 선언)");
  ok(blk.includes('app.classList.remove("themed")') && blk.includes('removeProperty("--tA")'), "colorful=클래스·변수 제거(기존 다색 완전 복원)");
  ok(blk.includes('setProperty("--tA"') && blk.includes('setProperty("--tB"') && blk.includes('setProperty("--tFg"'), "적용은 두 색+글자색 변수 3개뿐(파생은 CSS color-mix)");
  ok(src.includes("applyTheme(curTheme); // 부팅 즉시"), "부팅 즉시 적용(깜빡임 방지)");
  const cssB = src.indexOf(".app.themed{");
  const cssE = src.indexOf("}", cssB);
  const css = src.slice(cssB, cssE);
  ok(css.includes("--vscode-charts-blue:var(--tAccA)") && css.includes("--vscode-charts-green:var(--tAccB)"), "액센트도 두 색 파생으로 교차(A/B 번갈아)");
  ok(!css.includes("--vscode-charts-red") && !css.includes("errorForeground") && !css.includes("inputValidation"), "경고·오류 빨강 계열은 재정의 안 함(위험 신호 보존)");
  ok(!src.includes("grayscale(1)"), "이모지 원색 유지(무채색 철회 — 실사용 피드백 2026-08-08)");
  ok(/\.app\.themed \.integrity\{background:color-mix\(in srgb,#d44 9%,var\(--tB\)\)/.test(src), "경보 배너=테마 밝은 면+빨강 테두리(다크 변수 배경의 글자 실종 봉합 — 실보고)");
  // 심각도 색 구분(사용자 지적 2026-08-10): 경고(근거의심 등)=주황 변형 — 더 높은 특이도(네 클래스 선택자)로 기본 .integrity.warn을 확실히 이김
  ok(/\.app\.themed \.integrity\.warn\{background:color-mix\(in srgb,#c90 12%,var\(--tB\)\);border-color:#b8860b/.test(src), "경고 배너=주황 변형(근거의심이 빨강으로 보이던 미완 수정 봉합)");
  ok(/\.app\.themed button\.secondary\{background:var\(--tWidget\);border:1px solid color-mix\(in srgb,var\(--tFg\) 40%,transparent\);[^}]*color:var\(--tAccA\)/.test(src), "보조 버튼=글자색 액센트 유지(실보고) + 위젯 면 배경·글자색 40% 테두리로 평소에도 버튼으로 보임(D-3 · §4 (가))");
  ok(/  button\.secondary\{background:var\(--vscode-button-secondaryBackground\);color:var\(--vscode-button-secondaryForeground\);box-shadow:inset 0 0 0 1px color-mix\(in srgb,var\(--vscode-foreground\) 40%,transparent\)\}/.test(src) && /  button\.secondary:hover\{box-shadow:inset 0 0 0 1px var\(--vscode-focusBorder\)\}/.test(src), "기본 모양(대시보드 색 미적용)의 보조 버튼도 안쪽 테두리로 평소에 버튼으로 보임 · 올리면 초점색(D-3)");
  ok(/\.attnpulse\{outline:2px solid var\(--vscode-charts-orange\);outline-offset:2px;animation:attnpulse 1s ease-in-out infinite\}/.test(src) && /@media \(prefers-reduced-motion: reduce\)\{\.attnpulse\{animation:none\}\}/.test(src), "개요에서 온 첫 단계 버튼 반짝임 모양 · 움직임 줄이기=고정 테두리(§4 (바))");
  ok(/\.app\.themed \.langbtn\.on\{color:var\(--tB\);background:var\(--tAccB\)\}/.test(src), "언어 세그=액센트B 채움+본문색 글자(고정 흰 글자 대비 붕괴 방지)");
  // 검증 반영분(blocker+보완): 상단바=색A 직접 결속·액센트 25% 혼합(AA 대비)·라이브 스트립 고정색 수렴
  ok(src.includes(".app.themed .topbar{background:var(--tA)}"), "상단바=색A 직접 결속(editorWidget 혼합색 대체 — blocker)");
  // 대비는 문자열 존재가 아니라 실측 계산으로 잠근다(검증 blocker 2연: '비율 존재' 검사는 미달을 통과시켰고,
  // tAccA 비율을 tAccB·tMuted에 가정하면 독립 퇴행을 놓친다 — 변수마다 소스에서 따로 추출).
  {
    const tb = src.indexOf("const UI_THEMES:"); const te = src.indexOf("];", tb);
    const defs = [...src.slice(tb, te).matchAll(/id: "([a-z-]+)".*?a: "(#[0-9a-f]{6})", b: "(#[0-9a-f]{6})", fg: "(#[0-9a-f]{6})"/g)];
    const mA = src.match(/--tAccA:color-mix\(in srgb,var\(--tA\) (\d+)%,var\(--tFg\)\)/);
    const mB = src.match(/--tAccB:color-mix\(in srgb,var\(--tB\) (\d+)%,var\(--tFg\)\)/);
    const mMu = src.match(/--tMuted:color-mix\(in srgb,var\(--tFg\) (\d+)%,var\(--tB\)\)/);
    const mWg = src.match(/--tWidget:color-mix\(in srgb,var\(--tA\) (\d+)%,var\(--tB\)\)/);
    const mBan = src.match(/\.app\.themed \.integrity\{background:color-mix\(in srgb,#d44 (\d+)%,var\(--tB\)\)/);
    const mWan = src.match(/\.app\.themed \.integrity\.warn\{background:color-mix\(in srgb,#c90 (\d+)%,var\(--tB\)\)/);
    ok(!!mA && !!mB && !!mMu && !!mWg && !!mBan && !!mWan && defs.length === 11, "변수별 혼합비 독립 추출(가정 금지)+테마 11종");
    const h2c = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const mixc = (c1, c2, p) => c1.map((v, i) => Math.round(v * p / 100 + c2[i] * (100 - p) / 100));
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; const [r, g, b] = c.map(f); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ctr = (c1, c2) => { const a = lum(c1), b = lum(c2); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    const RED = h2c("#dd4444"), AMBER = h2c("#cc9900");
    let worstAcc = Infinity, worstAccName = "", worstMu = Infinity, worstMuName = "";
    for (const d of defs) {
      const A = h2c(d[2]), B = h2c(d[3]), F = h2c(d[4]);
      const accA = mixc(A, F, Number(mA[1])), accB = mixc(B, F, Number(mB[1]));
      const muted = mixc(F, B, Number(mMu[1]));
      const widget = mixc(A, B, Number(mWg[1])), banner = mixc(RED, B, Number(mBan[1])), warnBan = mixc(AMBER, B, Number(mWan[1]));
      for (const v of [ctr(accA, B), ctr(accB, B), ctr(accA, A), ctr(accB, A)]) if (v < worstAcc) { worstAcc = v; worstAccName = d[1]; }
      for (const s of [B, A, widget, banner, warnBan]) { const v = ctr(muted, s); if (v < worstMu) { worstMu = v; worstMuName = d[1]; } }
    }
    ok(worstAcc >= 4.5, `전 테마 액센트 대비 ≥4.5:1 실측(최악 ${worstAccName} ${worstAcc.toFixed(2)}:1 — tA·tB 두 표면)`);
    ok(worstMu >= 4.5, `전 테마 보조 글자 대비 ≥4.5:1 실측(최악 ${worstMuName} ${worstMu.toFixed(2)}:1 — 본문·사이드바·위젯·경보 배너(빨강·주황) 5표면)`);
  }
  ok(/\.app\.themed \.lsarrow\.tocodex[\s\S]{0,200}var\(--tAccB\)/.test(src) && !/\.app\.themed[^}]*#3a9/.test(src), "라이브 스트립 고정 상태색도 두 색 파생 수렴(빨강만 원색 — 보완)");
  // 전달 말풍선·판정 색(실보고 2026-08-08): 말풍선 글자=본문색 결속(고정 #fff 금지), 판정 칩=채움형 고정 쌍(전 테마 동일 의미색)
  ok(src.includes(".app.themed .umsg{background:var(--tAccA);color:var(--tB)}"), "전달 말풍선=액센트 배경+본문색 글자(다크의 흰 글자 실종 봉합)");
  {
    const chips = [...src.matchAll(/\.app\.themed \.vchip\.(pass|notes|inconc|fail)\{color:(#[0-9a-f]{3,6});background:(#[0-9a-f]{6});border-color:transparent\}/g)];
    ok(chips.length === 4, "판정 칩 4종=채움형 고정 쌍(통과·보완·보류·실패 — 전 테마 동일)");
    const h2c6 = (h) => { const x = h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h; return [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)); };
    const lum2 = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; const [r, g, b] = c.map(f); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ctr2 = (c1, c2) => { const a = lum2(c1), b = lum2(c2); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
    let worstChip = Infinity, worstChipName = "";
    for (const m of chips) { const v = ctr2(h2c6(m[2]), h2c6(m[3])); if (v < worstChip) { worstChip = v; worstChipName = m[1]; } }
    ok(worstChip >= 4.5, `판정 칩 글자 대비 ≥4.5:1 실측(최악 ${worstChipName} ${worstChip.toFixed(2)}:1 — 채움형이라 테마 무관 상수)`);
    ok([...src.matchAll(/\.app\.themed \.vmsg\.(pass|notes|inconc|fail)\{border-left-color:#[0-9a-f]{6}\}/g)].length === 4, "답변 상자 좌측 띠도 같은 의미색 4종");
  }
}

console.log("[4] 선택 카드 — 12개 스와치·즉시 적용+저장");
{
  ok(src.includes('id="themeGrid"') && src.includes("UI_THEMES.map((th)"), "관리 패널 스와치 그리드(목록 단일 출처로 생성)");
  ok(src.includes("linear-gradient(105deg,${th.a} 0 50%,${th.b} 50% 100%)"), "스와치=두 색 반반(교차 미리보기)");
  ok(/applyTheme\(id\); \/\/ 즉시 적용[\s\S]{0,200}saveUiTheme/.test(src), "클릭=즉시 적용 후 저장");
}

console.log("[5] 판정 의미색 고정(2026-08-17 사용자 결정) — 통계 판정 4색은 테마 간접층 밖 캡처(전 테마=컬러풀과 동일)");
{
  // 캡처 선언: body(테마 간접층 밖)에서 charts 원색을 --ch*로 치환·상속 — .app.themed의 charts-* 재정의가 못 미침
  ok(/body\{[\s\S]{0,900}--chPass:var\(--vscode-charts-green,#89d185\);--chNotes:var\(--vscode-charts-yellow,#d7ba7d\);--chHold:var\(--vscode-charts-orange,#d18616\);--chFail:var\(--vscode-charts-red,#f14c4c\)\}/.test(src), "body에서 판정 4색 캡처(+폴백)");
  // 테마 블록은 --ch*를 건드리지 않는다(재정의하면 캡처 원칙 붕괴)
  const themedBlk = src.slice(src.indexOf(".app.themed{"), src.indexOf("}", src.indexOf(".app.themed{")) + 1);
  ok(!/--ch(Pass|Notes|Hold|Fail)/.test(themedBlk), ".app.themed는 --ch* 미재정의(캡처 원칙 유지)");
  // 사용처: 분포 도넛·범례와 14일 추이 스택이 캡처 변수만 사용(직접 charts-* 참조 잔재 0)
  const rs = src.slice(src.indexOf("function renderStats("), src.indexOf("function renderTokens("));
  ok(rs.length > 100, "renderStats 블록 추출");
  for (const v of ["--chPass", "--chNotes", "--chHold", "--chFail"]) ok(rs.includes("var(" + v + ")"), "판정 차트가 " + v + " 사용");
  ok(!/var\(--vscode-charts-(green|yellow|orange|red)[,)]/.test(rs), "판정 차트에 charts-* 직접 참조 잔재 0(히트맵 blue는 밀도용이라 대상 아님)");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
