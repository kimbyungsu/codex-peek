// ── 세션·지도·통계 머리와 안내 새 탭 — 설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 7 ──
// 세 화면은 배치를 그대로 두고 다른 화면과 같은 머리(큰 제목+한 줄 설명)만 맞춘다.
// 안내 새 탭(정찰 구조 · 지도 의미 보강 모드 · 수칙 흐름 · 정찰 건강 리포트)은 스크립트 없는 정적 화면이다 —
// 대시보드에서 고른 테마·강조색·글자 대비·줄 간격을 그대로 입힌다: 색 정의(uiTokenCss)는 .app 안에서
// VS Code 색 이름을 테마 색으로 바꿔 주므로, 안내의 옛 스타일(var(--vscode-*))이 그대로 테마를 따른다.
import { uiTokenCss } from "./ui-theme";

export function uiPagesCss(): string {
  return `
  /* ── 세션·지도·통계 머리(src/ui-pages.ts) ── */
  .pghead{margin:4px 0 20px}
  .pghead h1{margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.01em;color:var(--u-fg)}
  .pghead .pgsub{margin:6px 0 0;color:var(--u-fg2);overflow-wrap:anywhere}
  /* ── 정찰 탭(2026-11-15 · docs/UI-REDESIGN-2026-11-07.md §6) — 결과 칸이 먼저, 흐름 설명은 접어서 ── */
  .schead{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 12px}
  .schead .scbtns{flex:1 1 100%}
  .scbtns{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .scoff{padding:12px 14px;border:1px dashed var(--u-line);border-radius:7px;color:var(--u-fg2);overflow-wrap:anywhere}
  .scoff b{color:var(--u-fg)}
  #tab-scout > #scoutBox{margin-top:0;border-top:0;padding-top:0}
  #tab-scout > #scoutSignals{margin:4px 0 12px}
  /* 정찰 효과 — 최근 30일(AUTO-LIVENESS §10-4 · 정찰 탭 목업 1판 3쇄 · 카드 다섯 — 좁으면 자동으로 줄바꿈) */
  #tab-scout > #scEffect{margin:4px 0 12px}
  #scEffect .stat-card.s-teal{--accent:#4ec9b0}
  #scEffect .stat-sub{font-size:11px;color:var(--u-fg2);margin-top:3px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
  #scEffect .stat-lbl{overflow-wrap:anywhere}
  .scfold{margin:12px 0 4px;border:1px solid var(--u-line);border-radius:7px;padding:8px 12px}
  .scfold > summary{cursor:pointer;color:var(--u-fg2)}
  .mapstable .sbhead{margin-bottom:6px}
  `;
}

// 안내 새 탭 글자 규칙 — 대시보드와 같은 다섯 단계(제목 20 · 소제목 14 · 작은 제목 13 · 본문 13 · 보조 12)
export function uiGuideCss(): string {
  return `
  /* ── 안내 새 탭(src/ui-pages.ts) — 대시보드에서 고른 테마를 따른다 ── */
  html,body{margin:0;padding:0;max-width:none}
  .app.guide{min-height:100vh;box-sizing:border-box;padding:18px 24px;font-family:var(--vscode-font-family)}
  .app.guide > *{max-width:980px}
  .app.guide h1{font-size:20px;line-height:28px;font-weight:600;margin:0 0 4px;color:var(--u-fg)}
  .app.guide h2{font-size:14px;line-height:20px;font-weight:600;margin:20px 0 6px;color:var(--u-fg)}
  .app.guide h3{font-size:13px;line-height:20px;font-weight:600;margin:4px 0;color:var(--u-fg)}
  .app.guide .sub,.app.guide .muted,.app.guide small{color:var(--u-fg2);font-size:12px}
  .app.guide a{color:var(--u-link)}
  .app.guide code{color:var(--u-fg2);background:var(--u-raised)}
  .app.guide .card{background:var(--u-surface);border-color:var(--u-line)}
  /* 카드 윗줄 색띠 — VS Code 색 이름이 테마 상태 색(진행 파랑·할 일 주황)으로 바뀌어 뜻이 생기므로 중립 선으로(대시보드와 같은 '장식 색 없음' 규칙).
     안내 카드는 .card(정찰 구조·수칙 흐름·정찰 건강)와 .mode(지도 의미 보강 모드) 두 이름이다. 그림(배선도)의 분류 색은 그대로 */
  .app.guide .card[style*="border-top"],.app.guide .mode[style*="border-top"]{border-top:1px solid var(--u-line) !important}
  /* 정찰 건강 리포트 — 통계 칸 숫자 색과 '읽는 법' 상자 왼쪽 띠는 테마를 모르는 고정 색이다. 대시보드 통계 칸처럼 중립으로 */
  .app.guide .card .num[style*="color"]{color:var(--u-fg) !important}
  .app.guide .limits{border-left-color:var(--u-line2) !important}
  .app.guide table{border-color:var(--u-line)}
  .app.guide th,.app.guide td{border-color:var(--u-line)}
  .app.guide th{color:var(--u-fg2)}
  /* 줄 간격 '촘촘' — 대시보드의 같은 규칙(src/ui-theme.ts d-compact)은 대시보드 칸 이름에 묶여 있어 안내 틀에 따로 둔다 */
  .app.guide.d-compact{padding:12px 18px}
  .app.guide.d-compact h2{margin:14px 0 4px}
  `;
}

// 안내 HTML 한 장에 테마를 입힌다 — 색 정의+글자 규칙을 스타일 끝에 덧붙이고(앞 규칙을 덮음) 본문을 테마 틀로 감싼다
export function themedGuideHtml(html: string, appClass: string): string {
  const style = uiTokenCss() + "\n" + uiGuideCss();
  let out = String(html);
  const iStyle = out.indexOf("</style>");
  if (iStyle >= 0) out = out.slice(0, iStyle) + style + "\n" + out.slice(iStyle);
  else out = out.replace("</head>", "<style>" + style + "</style></head>");
  const cls = String(appClass || "").replace(/[^\w\- ]/g, "");
  out = out.replace(/<body([^>]*)>/, `<body$1><div class="app guide ${cls}">`);
  const iEnd = out.lastIndexOf("</body>");
  if (iEnd >= 0) out = out.slice(0, iEnd) + "</div>" + out.slice(iEnd);
  return out;
}
