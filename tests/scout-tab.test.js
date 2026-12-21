// 정찰 탭 '가(자리)' — docs/UI-REDESIGN-2026-11-07.md §6 · 승인 목업 https://claude.ai/artifact/UBBVsenJkScCPDAFxz4ppW(1판 3쇄)
// 사용자 지적(2026-11-15): 정찰을 '검증 설정 → 지도 담당' 접힌 칸 맨 아래에 숨겨 두었고, 정찰과 프로젝트 지도는 다른 일인데 한 칸에 묶여 있었다.
// 이 시험은 '자리'만 본다 — 정찰 조각은 정찰 탭(결과가 먼저 · 흐름 설명은 접어서), 정찰 담당 고르기는 검증 설정 '정찰도 함께' 줄,
// 프로젝트 지도 조각(의미 보강 · 대기 선택·복구 · 확정층)은 지도 쪽. 이름 정리('나')는 따로.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const norm = (s) => s.replace(/\r\n?/g, "\n");
const src = norm(fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8"));
const shell = norm(fs.readFileSync(path.join(ROOT, "src", "ui-shell.ts"), "utf8"));
const pages = norm(fs.readFileSync(path.join(ROOT, "src", "ui-pages.ts"), "utf8"));
const setupTs = norm(fs.readFileSync(path.join(ROOT, "src", "ui-setup.ts"), "utf8"));
const outExt = norm(fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8"));

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const between = (a, b, from) => { const i = src.indexOf(a, from || 0), j = src.indexOf(b, i + 1); return i > 0 && j > i ? src.slice(i, j) : ""; };
const inOrder = (hay, ids) => { const pos = ids.map((id) => hay.indexOf(id)); return { good: pos.every((p) => p >= 0) && pos.every((p, i) => i === 0 || p > pos[i - 1]), bad: ids.filter((id, i) => pos[i] < 0 || (i && pos[i] < pos[i - 1])) }; };

console.log("[1] 메뉴 — '프로젝트 지도' 다음 '정찰' · 연속 없음 점");
{
  const aside = between('<aside class="sidebar">', "</aside>");
  const o = inOrder(aside, ['data-tab="map"', 'data-tab="scout"', 'data-tab="stats"']);
  ok(o.good, "메뉴 순서 지도 → 정찰 → 통계 " + o.bad.join(","));
  ok(/data-tab="scout"><span class="sb-ico">\$\{UI_ICONS\.scout\}<\/span><span class="sb-label">\$\{t\("정찰", "Scout"\)\}<\/span><span class="nav-badge" id="scNavBadge" style="display:none"/.test(aside), "정찰 단추=줄 그림 아이콘 · 한글·영문 이름 · 기본 숨은 점");
  ok(/scout: icon\(/.test(shell), "아이콘 정의(src/ui-shell.ts UI_ICONS.scout)");
  ok(/const sb = \$\("scNavBadge"\); if \(sb\) \{ const sm = d && d\.contract && d\.contract\.scoutMode === "on" && d\.scoutAuto \? Number\(d\.scoutAuto\.consecutiveMiss\) \|\| 0 : 0; sb\.textContent = String\(sm\); sb\.style\.display = sm >= 2 \? "" : "none"; \}/.test(shell), "점은 3트랙이고 연속 없음 2번부터(개요 그리기에서 매번)");
}

console.log("[2] 정찰 탭 — 칸 순서(목업 ②: 머리 → 경고 → 최근 정찰 → 정찰 결과 → 3트랙 기여 → 관찰 일지 → 변경 감지 → 흐름 접기)");
{
  const tab = between('<section id="tab-scout" class="tab-panel">', "</section>");
  const o = inOrder(tab, ['<div class="pghead"><h1>${t("정찰", "Scout")}</h1>', 'id="scHead"', 'id="scOff"', 'id="scWarnSlot"', 'id="scRecent"', 'id="scoutBox"', 'id="scoutSignals"', 'id="siProposed"', 'id="siGuard"', 'id="scJournal"', 'id="scSense"', 'id="scFlowFold"', 'id="scFlowBody"']);
  ok(o.good, "정찰 탭 칸 순서 " + o.bad.join(","));
  ok(/id="scTurnOn">\$\{t\("검증 설정에서 켜기 →"/.test(tab) && /id="scGuideOff">\$\{t\("📖 정찰 구조 안내"/.test(tab), "꺼짐 안내 상자의 두 단추");
  const iMap = src.indexOf('<section id="tab-map" class="tab-panel">'), iScout = src.indexOf('<section id="tab-scout" class="tab-panel">'), iStats = src.indexOf('<section id="tab-stats" class="tab-panel">');
  ok(iMap > 0 && iScout > iMap && iStats > iScout, "패널 자리: 지도 → 정찰 → 통계");
  const mapTab = between('<section id="tab-map" class="tab-panel">', "</section>");
  const setupTab = between('<div id="tab-setup" class="tab-panel">', "</div><!-- /tab-setup -->");
  ok(!mapTab.includes('id="scoutSignals"') && !setupTab.includes('id="scoutBox"') && (src.match(/id="scoutSignals"/g) || []).length === 1 && (src.match(/id="scoutBox"/g) || []).length === 1, "3트랙 기여는 지도 탭에서, 정찰 기록 게시판은 검증 설정에서 빠지고 정찰 탭에만");
}

console.log("[3] 검증 설정 — 정찰 담당은 '정찰도 함께' 줄 · 지도 담당 칸은 프로젝트 지도만");
{
  const setupTab = between('<div id="tab-setup" class="tab-panel">', "</div><!-- /tab-setup -->");
  const row = between('id="segScout"', '<section class="vsrules"', src.indexOf('<div id="tab-setup" class="tab-panel">'));
  ok(['id="scoutApiLine"', 'id="scoutArmRow"', 'id="scoutTabLink"'].every((x) => row.includes(x)) && row.includes('<div class="vsscout">'), "DeepSeek 줄·정찰 담당·정찰 탭 이동 단추가 '정찰도 함께' 줄 안(줄 전체 너비 상자)");
  const fold = between('<details id="vsMapFold">', "</details>", src.indexOf('<div id="tab-setup" class="tab-panel">'));
  ok(['id="mapPrepLine"', 'id="mapModeRow"', 'id="intentBox"'].every((x) => fold.includes(x)) && !['id="scoutApiLine"', 'id="scoutArmRow"', 'id="scoutBox"'].some((x) => fold.includes(x)), "지도 담당 칸=지도 준비 멈춤 · 의미 보강 담당 · 대기 선택·복구(정찰 조각 없음)");
  ok(/sm === "on" \? T\("의미 보강 · 자동 보강 다시 시도", "enrichment · auto-enrich retry"\)/.test(setupTs) && !/탐색 담당 · 의미 보강 · 자동 보강 다시 시도/.test(setupTs), "지도 담당 요약에서 '탐색 담당'이 빠짐");
  ok(/\.vsscout\{flex:1 1 100%/.test(setupTs) && setupTab.includes("정찰 기록 — 정찰 탭에서 보기 →"), "정찰 담당 상자는 줄 전체 너비 · 정찰 탭 이동 단추 글");
}

console.log("[4] 프로젝트 지도 탭 — '1. 현재 지도 상태' 안 확정층 상자");
{
  const card1 = between('<h4>${t("1. 현재 지도 상태", "1. Current map state")}</h4>', '<h4>${t("2. 최근 자동 의미 보강"');
  const pS = card1.indexOf('id="mapStableBox"'), pH = card1.indexOf('id="mapCurrentHealth"'), pNext = card1.lastIndexOf('<div class="map-ops-card">');
  const afterBox = pS > 0 ? card1.slice(pS, pNext) : "";
  ok(pH > 0 && pS > pH && pNext > pS && (afterBox.match(/<\/div>/g) || []).length === 2, "확정층 상자는 현재 지도 상태 카드 안(상태 카드 아래 · 카드가 닫히기 전 — 상자 자신과 카드의 닫는 표시 둘뿐)");
}

console.log("[5] 그리기 자리 — 세 덩어리가 탭의 칸별 상자로");
{
  // 첫 덩어리: 흐름 그림·키 안내 → 흐름 접기 · 변경 감지 → 변경 감지 칸 · 구조 안내 버튼 → 탭 머리
  ok(/flowB\.appendChild\(flow\);/.test(src) && /flowB\.appendChild\(life\);/.test(src) && /flowB\.appendChild\(api\);/.test(src) && !/box\.appendChild\((flow|life|api|gb)\)/.test(src), "흐름 그림·수명주기·키 안내 → 흐름 접기 칸(정찰 칸에 붙지 않음)");
  ok(/const env=addF\(envLine,"muted"\)/.test(src) && /addF\(T\("⚡ 실질 효과는 '정찰 실행'에서 나와요/.test(src), "환경 안내·실질 효과 줄 → 흐름 접기 칸");
  ok(/senseB\.appendChild\(el9\);/.test(src) && /senseB\.appendChild\(det\);/.test(src) && /const add=\(txt,cls\)=>\{const el=document\.createElement\("div"\); el\.className=cls\|\|"sbrow"; el\.textContent=txt; senseB\.appendChild\(el\); return el;\}; \/\/ 변경 감지 칸/.test(src), "변경 감지 제목·상태·자세히 → 변경 감지 칸");
  const head = between('// 탭 머리 — 3트랙 · 담당 · 플랜 게이트 칩', "bx.appendChild(ab);");
  ok(head.includes('gb.textContent=T("📖 정찰 구조 자세히 보기 (새탭)"') && head.includes("bx.appendChild(gb);") && head.indexOf("bx.appendChild(gb);") < head.indexOf('ab.textContent=T("⚙ 정찰 담당 바꾸기 → 검증 설정"') && /ab\.addEventListener\("click", function\(\)\{ const t9=\$\("scoutArmRow"\); if\(t9\)\{ gotoEl\(t9\); flashNode\(t9\); \} \}\);/.test(src), "탭 머리: 칩 셋 → [정찰 구조 자세히 보기] → [정찰 담당 바꾸기 → 검증 설정](검증 설정 정찰 담당 줄로)");
  ok(/if\(!on\)\{ box\.style\.display="none"; \["scHead","scRecent","scJournal","scSense","scFlowFold"\]\.forEach\(function\(id\)\{ const e=\$\(id\); if\(e\) e\.style\.display="none"; \}\); \{ const ws9=\$\("scWarnSlot"\); if\(ws9\) ws9\.replaceChildren\(\); \} return; \}/.test(src) && /const off9=\$\("scOff"\); if\(off9\) off9\.style\.display=on\?"none":""; const tl9=\$\("scoutTabLink"\); if\(tl9\) tl9\.style\.display=on\?"":"none";/.test(src), "3트랙 꺼짐: 안내 상자만 · 지난 칸 숨김 · 경고 비움 · 검증 설정의 정찰 탭 이동 단추도 숨김");
  // 둘째 덩어리: 자동 정찰 줄 → 최근 정찰 칸 · 경고 → 탭 맨 위
  ok(/if\(warnSlot9\) warnSlot9\.appendChild\(w\); else sec\.insertBefore\(w, scoutHead9\.nextSibling\);/.test(src) && /const warnSlot9=\$\("scWarnSlot"\), recent9=\$\("scRecent"\);/.test(src), "2번 연속 결과 없음 경고 → 탭 맨 위 경고 자리");
  ok(/if\(warnSlot9\) warnSlot9\.replaceChildren\(\);/.test(src) && /if\(recent9\)\{ recent9\.replaceChildren\(\); recent9\.style\.display="none"; \}/.test(src) && /recent9\.appendChild\(rh9\); recent9\.appendChild\(wrap\); recent9\.style\.display="";/.test(src) && /rh9\.textContent=T\("최근 정찰","Recent scout"\)/.test(src), "자동 정찰 줄 → '최근 정찰' 칸(매번 새로 · 자료 없으면 숨김)");
  // 셋째 덩어리: 일지 카드 → 일지 칸 · 확정층 → 지도 탭 상자
  const jStart = src.indexOf("// [정찰 탭 2026-11-15 · UI-REDESIGN §6-1] 일지 카드는 정찰 탭 일지 칸에"), jEnd = src.indexOf("// ⑥ 고급설정 탭 — DeepSeek 키 상태", jStart);
  const jb = jStart > 0 && jEnd > jStart ? src.slice(jStart, jEnd) : "";
  ok(jb.includes('const jb9=$("scJournal"), stb9=$("mapStableBox");') && jb.includes('if(jb9){ jb9.appendChild(card); jb9.style.display=""; }') && jb.includes("stb9.appendChild(sh9); stb9.appendChild(stab);"), "일지 카드 → 정찰 탭 일지 칸 · 확정층 묶음 → 지도 탭 상자");
  ok(["stab.appendChild(det); // [정찰 탭] 확정층으로", "box9.appendChild(b9); stab.appendChild(box9);", "stab.appendChild(rl);", "stab.appendChild(rb9);", "stab.appendChild(ln); }", "stab.appendChild(wB);", "det.appendChild(pre); stab.appendChild(det);"].every((x) => jb.includes(x)) && !/card\.appendChild\((box9|rl|rb9|wB)\)/.test(jb), "확정 교범 설명 · 지도 전환 카드 · 리로드 안내 · 동결 감시 · 판독 불가 · 확정 장부 → 확정층(표시 조건 그대로)");
  ok(/if\(p\.lane==="trusted"&&!p\.inMap\) btn\(T\("교범에 기록","Export to manual"\),"export",""\);/.test(jb) && jb.indexOf("card.appendChild(row);") > 0, "'교범에 기록' 버튼은 정찰 탭 일지 항목에 그대로(조건 lane trusted && !inMap 그대로)");
  ok(jb.includes("정찰 탭의 관찰 일지는 이 컴퓨터에만 있는 자동 기억이에요") && !src.includes("일지(위 목록)는") && src.includes("상세는 프로젝트 지도 탭 확정층의 📕 설명") && !src.includes("상세는 아래 관찰 일지 카드의 📕 설명"), "옮긴 설명이 새 자리를 말함(일지=정찰 탭 · 📕=지도 탭 확정층)");
  ok(jb.includes("정찰 대상: ") && jb.includes('t1.textContent=T("⚠ 정찰이 보는 곳과 개발이 일어나는 곳이 다른 것 같아요"') && jb.includes("서랍"), "정찰 대상 안내·어긋남 진단·이전 서랍 안내는 일지와 함께 정찰 탭");
}

console.log("[6] 연결 — 개요 정할 것 · 고정 단추 · 상태 표시줄 · 사유 안내");
{
  ok(/acts9\.push\(\{n:1, tab:"scout", el:"#scoutMissWarn", elAlt:"#scWarnSlot", attn:true,\s*label:st9\.notReady\?T\("정찰 멈춤 — 정찰 담당 준비 안 됨"/.test(src) && !/el:"#scoutMissWarn", elAlt:"#vsMapFold"/.test(src), "정찰 결과 연속 없음 → 정찰 탭 맨 위 경고");
  ok(/el:"#intentBox"/.test(src) && /el:"#mapPrepLine", elAlt:"#vsMapFold"/.test(src), "MAP 대기 선택 · 지도 준비 멈춤 연결은 그대로(지도 쪽)");
  ok(/var on9=\$\("scTurnOn"\); if\(on9\) on9\.addEventListener\("click", function\(\)\{ var s9=\$\("segScout"\); if\(s9\)\{ gotoEl\(s9\); flashNode\(s9\); \} \}\);/.test(src) && /var g9=\$\("scGuideOff"\); if\(g9\) g9\.addEventListener\("click", function\(\)\{ vscode\.postMessage\(\{type:"openReconGuide"\}\); \}\);/.test(src) && /var tg9=\$\("scoutTabGo"\); if\(tg9\) tg9\.addEventListener\("click", function\(\)\{ var b9=document\.querySelector\('\.tabbtn\[data-tab="scout"\]'\); if\(b9\) b9\.click\(\); \}\);/.test(src), "고정 단추: 켜기→검증 설정 '정찰도 함께' · 구조 안내 · 정찰 탭 이동");
  ok(src.includes('"번 연달아 결과 없이 끝나 하네스가 스스로 다시 띄우지 않는 중이에요 — 대시보드 정찰 탭에서 다시 시도할 수 있어요"') && src.includes('tE("정찰 멈춤", "scout stopped")') && !src.includes("지도 담당의 정찰 카드에서 확인"), "상태 표시줄 경고가 정찰 탭을 가리킴");
  ok(src.includes("(지금은 준비 안 됨 — 검증 설정 '정찰도 함께 돌릴까요' 줄의 사유 참조)") && !src.includes("정찰 카드의 사유 참조"), "준비 안 됨 사유 안내가 정찰 담당 줄의 새 자리를 가리킴");
}

console.log("[7] 모양 · 빌드 산출물");
{
  ok(/\.schead\{display:flex/.test(pages) && /\.scoff\{/.test(pages) && /\.scfold\{/.test(pages) && /#tab-scout > #scoutBox\{margin-top:0;border-top:0;padding-top:0\}/.test(pages), "정찰 탭 모양 규칙(src/ui-pages.ts)");
  ok(outExt.includes('data-tab="scout"') && outExt.includes('id="tab-scout"') && outExt.includes("warnSlot9") && outExt.includes("mapStableBox"), "빌드 산출물에도 반영");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
