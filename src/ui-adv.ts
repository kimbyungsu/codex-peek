// ── 설정 화면 — 설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 6, 목업 Appearance ──
// 옛 '설정'(고급설정)을 탭 다섯으로 나눈다: 화면 · 모델 · 검증 원칙 · 대기시간 · 언어.
// 칸·입력·저장 동작은 옛 것을 그대로 옮겼다(이 파일은 쓰기 경로가 없다 — 고른 탭만 기억한다).
// 아래 함수들은 웹뷰 안에서 돈다: extension.ts 가 함수 원문(advScript)을 웹뷰 스크립트에 그대로 넣는다.
// 그래서 웹뷰 전역($·document)과 서로만 부른다. 시험은 같은 전역을 흉내 내 직접 부른다.

declare function $(id: string): any;
declare function T(ko: string, en: string): string;
declare const document: any;

// ── 웹뷰 함수(원문 그대로 웹뷰에 들어감) ──

// 설정 안의 탭을 연다 — 모르는 이름이면 '화면'
export function advPane(name: string): void {
  const tab = $("tab-adv"); if (!tab) return;
  const panes: any[] = Array.from(tab.querySelectorAll(".advpane"));
  const names = panes.map((p: any) => p.getAttribute("data-pane"));
  const want = names.indexOf(name) >= 0 ? name : "screen";
  panes.forEach((p: any) => { const on = p.getAttribute("data-pane") === want; p.classList.toggle("on", on); if (on) p.removeAttribute("hidden"); else p.setAttribute("hidden", ""); });
  Array.from(tab.querySelectorAll("[data-advtab]")).forEach((b: any) => {
    const on = b.getAttribute("data-advtab") === want;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    b.setAttribute("tabindex", on ? "0" : "-1");
  });
  tab.__pane = want;
}

// 다른 화면에서 설정 안의 자리로 갈 때 — 그 자리가 든 탭을 먼저 연다(점프 함수 gotoEl 이 부른다)
export function advReveal(t: any): void {
  if (!t || typeof t.closest !== "function") return;
  const p = t.closest(".advpane");
  if (p && !p.classList.contains("on")) advPane(p.getAttribute("data-pane"));
}

// 탭 버튼 누름 · 좌우 화살표로 옆 탭 — 한 번만 건다
export function bindAdvOnce(): void {
  const tab = $("tab-adv"); if (!tab || tab.__ab) return;
  tab.__ab = true;
  const btns: any[] = Array.from(tab.querySelectorAll("[data-advtab]"));
  btns.forEach((b: any, i: number) => {
    b.addEventListener("click", () => advPane(b.getAttribute("data-advtab")));
    b.addEventListener("keydown", (ev: any) => {
      if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
      const n = btns[(i + (ev.key === "ArrowRight" ? 1 : btns.length - 1)) % btns.length];
      advPane(n.getAttribute("data-advtab"));
      if (typeof n.focus === "function") n.focus();
      if (typeof ev.preventDefault === "function") ev.preventDefault();
    });
  });
  advPane(tab.__pane || "screen");
}

// [적용 범위 상자 2026-11-21 사용자 지적] 모델 탭의 '이 프로젝트에만 적용' 상자 끝에 지금 프로젝트(작업 폴더) 이름을 붙인다 —
// 코덱스 두뇌 설정은 프로젝트마다 따로(links.json 의 폴더별 칸), 도우미 모델·키는 모든 프로젝트 공통(브릿지 홈 파일 하나)이라
// 어느 프로젝트의 값인지가 화면에서 보여야 한다. 이름 규칙은 상단 줄(renderShellTop)과 같다.
// [검증 2회차 blocker ab-1] 보여 준 프로젝트를 상자에 적어 두고(data-ws) 저장·되돌리기 버튼이 그 값을 보낸다 — 받는 쪽은 그 프로젝트에만 쓴다.
// [같은 회차 보완] 폴더 없는 창은 프로젝트가 없으니 '열린 프로젝트 없음'으로 알리고 저장 버튼을 끈다(받는 쪽도 저장을 거절).
export function advScope(d: any): void {
  const ws = d && d.workspace ? String(d.workspace) : "";
  const name = ws ? (ws.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || ws) : "";
  const b = $("brainScopeWs"); if (b) b.textContent = name ? " · " + name : "";
  const box = $("brainScope"); if (box) box.setAttribute("data-ws", ws);
  const lbl = $("brainScopeLbl"); if (lbl) lbl.textContent = ws ? T("이 프로젝트에만 적용", "This project only") : T("열린 프로젝트 없음 — 폴더를 연 창에서 정해요", "No project open — set this in a window with a folder open");
  const sv = $("saveModel"); if (sv) sv.disabled = !ws;
}

const WEBVIEW_FNS = [advPane, advReveal, bindAdvOnce, advScope];
export function advScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }

// ── 설정 CSS(테마 규칙 뒤에 붙어 앞 규칙을 덮는다) ──
export function uiAdvCss(): string {
  return `
  /* ── 설정(src/ui-adv.ts) ── */
  .advhead{margin:4px 0 22px}
  .advhead h1{margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.01em;color:var(--u-fg)}
  .advtabs{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:14px;border-bottom:1px solid var(--u-line)}
  .advtab{height:34px;padding:0;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--u-fg2);font:inherit;cursor:pointer}
  .advtab:hover{color:var(--u-fg);background:transparent}
  .advtab.on{border-bottom-color:var(--u-fg);color:var(--u-fg);font-weight:600}
  .advpane{display:none}
  .advpane.on{display:block}
  .advsub{margin:0 0 18px;color:var(--u-fg2)}
  .advsec{margin:0 0 22px}
  .advsec > h2{margin:0 0 10px;font-size:14px;line-height:20px;font-weight:600;color:var(--u-fg)}
  .advcols{display:flex;flex-wrap:wrap;gap:28px 40px}
  .advleft{flex:1 1 300px;min-width:0}
  .advprev{flex:2 1 420px;min-width:0}
  .advprevbox{border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);overflow:hidden}
  .advprow{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 14px;box-sizing:border-box;border-top:1px solid var(--u-line)}
  .advprow:first-child{border-top:0}
  .advprow .t{flex:1 1 auto;min-width:0;color:var(--u-fg2)}
  .advprow .w{font-size:12px;color:var(--u-fg3)}
  .advprow.prog .t{color:var(--u-prog)}
  .advprow.act{border-top-color:var(--u-act-line);background:var(--u-act-bg)}
  .advprow.act .t,.advprow.bad .t{color:var(--u-fg)}
  .advprow.bad{border-top-color:var(--u-bad-line);background:var(--u-bad-bg)}
  .advprow .dot{display:block;width:8px;height:8px;margin:0 3px;border-radius:50%;background:var(--u-prog)}
  .advprow .ic.act{color:var(--u-act)} .advprow .ic.bad{color:var(--u-bad)}
  .advprow .fakebtn{display:inline-flex;align-items:center;height:28px;padding:0 12px;border-radius:6px;background:var(--u-acc);color:var(--u-acc-fg);font-weight:600}
  .advprow .fakelink{color:var(--u-link);font-weight:600}
  .advprev .hint{margin-top:10px}
  #tab-adv .advpane > .sec:first-child{margin-top:4px} /* 칸 맨 위 제목만 붙인다 — 칸 안 두 번째 제목(모델 탭 '도우미 모델·키')은 다른 구역 제목과 같은 간격(2026-11-16 사용자 지적: 바로 위 카드에 붙음) */
  #tab-adv .card > .chead{display:block} /* 제목과 긴 설명이 한 줄로 흐르게(옛 flex 는 제목을 한 글자 폭으로 꺾었다) */
  /* [적용 범위 상자 2026-11-21] '이 프로젝트에만 적용'·'모든 프로젝트 공통' — 상태 색(진행 파랑·할 일 주황·실패 빨강)은 상태에만 쓰므로 중립 색으로,
     테두리·굵은 글자·서로 다른 아이콘(폴더·지구본)으로 눈에 띄게 한다(docs/UI-REDESIGN-2026-11-07.md 상태 색 규칙) */
  #tab-adv .scopebox{display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;height:22px;padding:0 8px;box-sizing:border-box;border:1px solid var(--u-fg3);border-radius:5px;background:var(--u-raised);color:var(--u-fg);font-size:12px;font-weight:600;line-height:20px;letter-spacing:0;white-space:nowrap}
  #tab-adv .scopebox .ic{width:14px;height:14px;color:var(--u-fg2)}
  #tab-adv .scopebox b{min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:400;color:var(--u-fg2)}
  `;
}
