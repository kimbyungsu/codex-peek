// ── 검증 설정 화면 — 설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 5, 목업 VerifySetup ──
// 제목·운용 방식 → 검증 방식 카드 4줄(언제 검증 · 얼마나 넓게 · 몇 번까지 · 정찰도 함께) → 규칙과 수칙 5줄(눌러서 펼침) → 바꾼 내용이 있을 때 저장 띠.
// 입력 칸과 저장·되돌리기·운용 전환 동작은 옛 화면 것을 그대로 쓴다(이 파일은 쓰기 경로가 없다). 화면에 보이는 초안 값
// (켜진 버튼·입력 값·체크)을 읽어 요약 문구·상한 미리보기·저장 띠만 그린다.
// 아래 함수들은 웹뷰 안에서 돈다: extension.ts 가 함수 원문(setupScript)을 웹뷰 스크립트에 그대로 넣는다.
// 그래서 웹뷰 전역(T·$·el·document·cardDirtyNow·cardM)과 서로만 부른다. 시험은 같은 전역을 흉내 내 직접 부른다.

declare function T(ko: string, en: string): string;
declare function el(tag: string, cls?: string | null, text?: string | null): any;
declare function $(id: string): any;
declare const document: any;

// ── 웹뷰 함수(원문 그대로 웹뷰에 들어감) ──

// 세그 버튼 묶음에서 지금 켜진 값(초안)
export function sOn(segId: string, attr: string): string | null {
  const s = $(segId); if (!s) return null;
  const b = s.querySelector("button.on");
  return b ? b.getAttribute(attr) : null;
}

export function sLines(id: string): number {
  const t = $(id); if (!t) return 0;
  return String(t.value || "").split(/\r?\n/).filter((x: string) => x.trim()).length;
}

// 카드가 그려진 운용 방식 — 바꾼 내용이 있는 동안 바깥에서 운용이 바뀌어도 카드는 원래 방식에 묶여 있고(저장도 그쪽),
// 요약·미리보기도 그 방식을 따른다(옛 카드 상태기 cardM.renderedMode — 아직 없으면 지금 운용)
export function sCodexCard(d: any): boolean {
  try {
    if (typeof cardM !== "undefined" && cardM && typeof cardM.renderedMode === "function") {
      const m = cardM.renderedMode();
      if (m === "codex-codex" || m === "claude-codex") return m === "codex-codex";
    }
  } catch (e) { /* 초기화 전 — 지금 운용으로 */ }
  return !!(d && d.contract && d.contract.harnessMode === "codex-codex");
}

// 상한 초안 — 빈칸은 Claude↔Codex 면 무제한, Codex↔Codex 면 'Claude 값 따름'
export function sCap(d: any): { raw: string; n: number; inherit: boolean } {
  const cc = sCodexCard(d);
  const v = $("vBudget");
  const raw = v ? String(v.value || "").trim() : "";
  if (raw === "" && cc) {
    const base = d && d.contract ? Number(d.contract.verifyBudget) : NaN;
    return { raw, n: Number.isInteger(base) && base > 0 ? base : 0, inherit: true };
  }
  const n = Number(raw);
  return { raw, n: Number.isInteger(n) && n > 0 ? n : 0, inherit: false };
}

// 검증 방식 카드 — 고른 값마다 한 줄 설명 · 상한 미리보기 · 추천 버튼 켜짐
export function sCard(d: any): void {
  const cc = sCodexCard(d);
  const put = (id: string, s: string) => { const e = $(id); if (e) e.textContent = s; };
  const vm = sOn("segVerify", "data-vm");
  put("vsVmNote", vm === "off" ? T("검증을 강제하지 않아요.", "Verification is not forced.")
    : vm === "code" ? T("파일을 고친 차례에 보고 전 검증을 받아요.", "Turns that change files are verified before reporting.")
    : vm === "plancode" ? T("플랜을 확정하거나 파일을 고친 차례에 검증을 받아요.", "Turns that confirm a plan or change files are verified.")
    : vm === "always" ? T("모든 응답에서 보고 전 검증을 받아요.", "Every reply is verified before reporting.") : "");
  const vp = sOn("segProfile", "data-vp");
  put("vsVpNote", vp === "integrity" ? T("관련 호출부·겹침·되돌림·문서까지 넓게 찾아요. 빠뜨린 게 전혀 없다는 보증은 아니에요.", "Searches widely — call sites, overlaps, regressions, docs. Not a guarantee that nothing was missed.")
    : vp === "core" ? T("선언한 요구와 직접 영향 중심으로 좁고 빠르게 봐요. 범위 밖 위험은 남을 수 있어요.", "Looks narrowly and quickly at the stated requirements and direct impact. Out-of-scope risk may remain.") : "");
  const sm = sOn("segScout", "data-sm");
  put("vsTrackNote", sm === "on" ? T("구현·검증에 정찰을 더해 영향 지도를 만들어요. 운용 방식과 상관없이 같은 값이에요.", "Adds recon to implement·verify and builds an impact map. Same value in both modes.")
    : sm === "off" ? T("구현과 검증만 돌아요. 프로젝트 지도는 쓰지 않아요. 운용 방식과 상관없이 같은 값이에요.", "Only implement and verify run. No project map. Same value in both modes.") : "");
  const c = sCap(d);
  put("vsCapNote", c.inherit ? T("Claude ↔ Codex 값을 따라요. 지금은 " + (c.n ? "한 지시에 " + c.n + "회까지예요." : "횟수 제한이 없어요."), "Follows the Claude ↔ Codex value — currently " + (c.n ? "up to " + c.n + " per instruction." : "no limit."))
    : c.n ? T("지금은 한 지시에 " + c.n + "회까지 돌고, 넘으면 더 돌지 않아요.", "Up to " + c.n + " per instruction; beyond that it stops.")
    : cc ? T("이 운용 방식만 횟수 제한 없이 돌아요.", "This mode alone runs without a round limit.") : T("횟수 제한 없이 돌아요(기본값).", "No round limit (default)."));
  // 추천 버튼 켜짐 — Claude↔Codex 의 빈칸·0 은 둘 다 무제한, Codex↔Codex 의 빈칸은 'Claude 값 따름'
  const pr = $("vbPresets");
  if (pr) Array.from(pr.querySelectorAll("button[data-vb]")).forEach((b: any) => {
    const v = b.getAttribute("data-vb");
    if (v === "") b.style.display = cc ? "" : "none";
    const on = v === "" ? cc && c.raw === "" : v === "0" ? (c.raw === "0" || (!cc && c.raw === "")) : c.raw === v;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  // 미리보기 — 실시간 검증의 회차 칸이 이 상한으로 어떻게 보이는지(칸 수만 · 예시 판정 없음)
  const cells = $("vsCapCells"), badge = $("vsCapBadge"), how = $("vsCapHow");
  if (cells) {
    cells.replaceChildren();
    const k = c.n ? Math.min(c.n, 10) : 3;
    cells.style.gridTemplateColumns = "repeat(" + Math.max(k, 5) + ",minmax(0,1fr))";
    for (let i = 1; i <= k; i++) {
      const cell = el("span", "vscell");
      cell.appendChild(el("span", "vscn", T(i + "회차", "Round " + i)));
      cell.appendChild(el("span", "vscl" + (c.n && i === c.n ? " last" : ""), c.n && i === c.n ? T("마지막", "last") : !c.n && i === k ? T("… 계속", "… more") : "—"));
      cells.appendChild(cell);
    }
    if (c.n > 10) cells.appendChild(el("span", "vscmore", T("… " + c.n + "회차까지", "… up to round " + c.n)));
  }
  if (badge) badge.textContent = c.n ? T("회차 1/" + c.n, "round 1/" + c.n) : T("회차 1 · 상한 없음", "round 1 · no cap");
  if (how) how.textContent = c.n ? T("상한에 닿으면 마지막 지적을 수용·반박·보관으로 정리하고, 구현 담당이 정할 수 없는 것만 질문으로 올려요. 이렇게 끝나면 '통과'가 아니라 '상한 도달'로 표시돼요.", "At the cap, the last findings are sorted into accept · rebut · park, and only what the implementer cannot decide is asked. It ends as 'cap reached', not 'pass'.")
    : T("횟수로 멈추지 않아요. 다음 지시가 오면 회차를 처음부터 다시 세요.", "It never stops on a count. The count restarts with the next instruction.");
}

// 규칙과 수칙 5줄의 요약(접힌 채로 보이는 한 줄)
export function sRules(d: any): void {
  const put = (id: string, s: string) => { const e = $(id); if (e) e.textContent = s; };
  const n1 = sLines("cClaude"), ck1 = !!($("ckClaude") && $("ckClaude").checked), im = sOn("segInject", "data-im");
  put("vsImplSum", (n1 ? T(n1 + "줄", n1 + " line" + (n1 > 1 ? "s" : "")) : T("비어 있음", "empty"))
    + " · " + (ck1 ? T("답마다 준수 표시", "per-reply compliance check") : T("준수 표시 안 함", "no compliance check"))
    + " · " + (im === "always" ? T("항상 넣음", "always injected") : im === "plan" ? T("플랜 모드 때만", "plan mode only") : im === "off" ? T("안 넣음", "not injected") : "–"));
  const n2 = sLines("cCodex"), ck2 = !!($("ckCodex") && $("ckCodex").checked);
  put("vsCodexSum", n2 ? T(n2 + "줄", n2 + " line" + (n2 > 1 ? "s" : "")) + (ck2 ? T(" · 검증 답에 준수 표시", " · compliance check in answers") : "") + T(" · 검증 때마다 붙어요", " · attached to every verification")
    : T("비어 있음 · 기본 검증 원칙만 붙어요", "empty · only the baseline verification principles"));
  const rf = d && d.rulesFlow;
  const core = rf && rf.core, arch = rf && rf.archive, prop = rf && rf.proposals;
  put("vsRbSum", !rf ? "–" : !core || core.st !== "ok" ? T("승인된 수칙서 없음", "no approved rulebook") + (prop && prop.pending ? T(" · 제안 대기 " + prop.pending, " · " + prop.pending + " pending") : "")
    : T("항상 적용 ", "always ") + (core.count && Number.isFinite(core.count.total) ? core.count.total : "?") + T(" · 관련될 때 ", " · when relevant ") + (arch && Number.isFinite(arch.count) ? arch.count : 0) + T(" · 제안 대기 ", " · pending ") + (prop && Number.isFinite(prop.pending) ? prop.pending : 0));
  const sm = sOn("segScout", "data-sm");
  put("vsMapSum", sm === "on" ? T("탐색 담당 · 의미 보강 · 자동 보강 다시 시도", "scout · enrichment · auto-enrich retry") : T("3트랙일 때만 써요", "used in 3-track only"));
}

// 저장 띠 — 바꾼 내용(초안)이 있거나 저장 중일 때만 주황 띠와 버튼. 평소엔 저장 안내 한 줄만
export function sSaveBar(): void {
  const bar = $("vsSaveBar"); if (!bar) return;
  let dirty = false, saving = false;
  try { dirty = typeof cardDirtyNow === "function" ? !!cardDirtyNow() : false; } catch (e) { dirty = false; }
  try { saving = typeof cardM !== "undefined" && cardM && typeof cardM.saving === "function" ? !!cardM.saving() : false; } catch (e) { saving = false; }
  if (!dirty && !saving) { const dh = $("dirtyHint"); dirty = !!dh && dh.style.display !== "none"; }
  bar.className = "vssave" + (dirty || saving ? " dirty" : "");
  bar.setAttribute("data-dirty", dirty || saving ? "1" : "0");
}

export function renderSetupV2(d: any): void {
  const tab = $("tab-setup"); if (tab) tab.__d = d;
  sCard(d);
  sRules(d);
  sSaveBar();
}

// 화면 안 클릭·입력 뒤(옛 처리 함수가 먼저 돈 다음) 요약과 저장 띠를 다시 그린다 — 쓰기 경로는 옛 함수 그대로
export function bindSetupOnce(): void {
  const tab = $("tab-setup"); if (!tab || tab.__sb) return;
  tab.__sb = true;
  const again = () => setTimeout(() => { const d = tab.__d; if (d) { sCard(d); sRules(d); } sSaveBar(); }, 0);
  tab.addEventListener("click", again);
  tab.addEventListener("input", again);
  tab.addEventListener("change", again);
}

const WEBVIEW_FNS = [sOn, sLines, sCodexCard, sCap, sCard, sRules, sSaveBar, renderSetupV2, bindSetupOnce];
export function setupScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }

declare function cardDirtyNow(): boolean;
declare const cardM: any;

// ── 검증 설정 CSS(테마 규칙 뒤에 붙어 앞 규칙을 덮는다) ──
export function uiSetupCss(): string {
  return `
  /* ── 검증 설정(src/ui-setup.ts) ── */
  .vshead{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 32px;margin:4px 0 22px}
  .vshead h1{margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.01em;color:var(--u-fg)}
  .vshead .vssub{margin:6px 0 0;color:var(--u-fg2)}
  #tab-setup .setup-modes{margin:0}
  #tab-setup .modebar{display:inline-flex;gap:0;padding:2px;border:1px solid var(--u-line);border-radius:7px;background:var(--u-surface)}
  #tab-setup .modebar .ml{display:none}
  #tab-setup .modebar .modebtn{flex:none;white-space:nowrap;height:28px;padding:0 12px;border:0;border-radius:5px;background:transparent;color:var(--u-fg2);font-weight:500}
  #tab-setup .modebar .modebtn.on,#tab-setup .modebar .modebtn.active{background:var(--u-raised);color:var(--u-fg)}
  #tab-setup #tbTrack{display:none !important} /* 같은 값이 '정찰도 함께 돌릴까요' 줄에 있다(묶음 5) — 칸과 이동 처리는 남김 */
  #tab-setup #cardHold{margin:-10px 0 14px}
  .vscard{border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);overflow:hidden;margin:0 0 24px}
  .vsrow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 24px;padding:14px 16px;border-top:1px solid var(--u-line)}
  .vsrow:first-child{border-top:0}
  .vsl{flex:1 1 240px;min-width:0}
  .vst{font-size:14px;line-height:20px;font-weight:600;color:var(--u-fg)}
  .vsn{margin-top:2px;font-size:12px;line-height:18px;color:var(--u-fg2)}
  .vsc{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
  .vscard .seg,#vbPresets{display:inline-flex;flex-wrap:wrap;gap:0;padding:2px;border:1px solid var(--u-line);border-radius:7px;background:var(--u-bg);margin:0}
  .vscard .seg button,#vbPresets button{height:28px;padding:0 11px;border:0;border-radius:5px;background:transparent;color:var(--u-fg2);font-weight:500;line-height:28px}
  .vscard .seg button small{display:none}
  .vscard .seg button.on,#vbPresets button.on{background:var(--u-raised);color:var(--u-fg)}
  .vscard .vsbudget{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--u-fg2)}
  .vscard #vBudget{width:64px;height:28px;box-sizing:border-box}
  .vscard #vBudgetNote{flex:1 1 100%;margin-top:-4px;font-size:12px}
  .vsmore{flex:1 1 100%;margin:-6px 0 0}
  .vsmore > summary{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--u-link);cursor:pointer;list-style:none}
  .vsmore > summary::-webkit-details-marker{display:none}
  .vsmore > summary::before{content:none}
  .vsmore[open] > summary{margin-bottom:6px}
  .vsprev{flex:1 1 100%;padding:10px 12px;border:1px solid var(--u-line);border-radius:7px;background:var(--u-bg)}
  .vsprevh{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 16px;margin-bottom:8px;font-size:12px;color:var(--u-fg3)}
  .vsbadge{padding:0 6px;border-radius:9px;background:var(--u-prog-bg);border:1px solid var(--u-prog-line);color:var(--u-prog);font-size:12px}
  .vscells{display:grid;gap:6px}
  .vscell{display:block;min-width:0;padding:5px 8px;box-sizing:border-box;border:1px solid var(--u-line);border-radius:6px}
  .vscn{display:block;font-size:12px;color:var(--u-fg2)}
  .vscl{display:block;margin-top:2px;font-size:12px;color:var(--u-fg3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .vscl.last{color:var(--u-act)}
  .vscmore{grid-column:1 / -1;font-size:12px;color:var(--u-fg3)}
  .vshow{margin-top:8px;font-size:12px;color:var(--u-fg3)}
  .vsrules h2{margin:0 0 10px;font-size:14px;font-weight:600;color:var(--u-fg)}
  .vsrules #slotNote{margin:0 0 10px}
  .vsrules .vreclist > details > .card{margin:0 14px 14px}
  .vssave{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;margin:20px 0 8px;padding:0;font-size:12px;color:var(--u-fg3)}
  .vssave .vssmsg,.vssave .vssbtns{display:none}
  .vssave.dirty{position:sticky;bottom:8px;z-index:5;padding:10px 14px;border:1px solid var(--u-act-line);border-radius:8px;background:var(--u-act-bg);color:var(--u-fg);font-size:13px}
  .vssave.dirty .vssmsg{display:inline}
  .vssave.dirty .vssbtns{display:flex;gap:8px}
  .vssave #savedAt{flex:1 1 100%;font-size:12px}
  .vssave.dirty #savedAt{flex:1 1 100%}
  `;
}
