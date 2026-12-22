// ── 화면 골격(메뉴·상단)과 개요 — 설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 2·3, 목업 Main·OverviewAction·Narrow ──
// 아래 render·bind 함수들은 웹뷰 안에서 돈다: extension.ts 가 함수 원문(overviewScript)을 웹뷰 스크립트에 그대로 넣는다.
// 그래서 이 함수들은 웹뷰 전역(T·el·$·decideActs·lblVM·gotoEl·flashNode·markAttn·attnUntil·ATTN_MS·document)과
// 서로만 부르고, 이 파일의 다른 값(상수·가져온 값)은 참조하지 않는다. 시험은 같은 전역을 흉내 내 직접 부른다.
import { VERDICT_CHIPS } from "./ui-theme";

declare function T(ko: string, en: string): string;
declare function el(tag: string, cls?: string | null, text?: string | null): any;
declare function $(id: string): any;
declare function decideActs(d: any): any[];
declare function rulePendingOf(d: any): { n: number; kinds: Array<{ kind: string; n: number }> }; // extension.ts 웹뷰 스크립트(decideActs 바로 뒤) — 수칙서 제안 대기 한 출처
declare function obModel(d: any): any;
declare function vGoInstr(camp: string | null, isNow: boolean): void;
declare function instrWhen(ts: number | null, T: any, now?: number): string; // src/ui-instr.ts(같은 웹뷰에 함수 원문으로 들어감)
declare function instrLine(s: any, past: boolean, T: any): { head: string; tone: string; tail: string[] };
declare function instrCardText(c: any, T: any, when: string): { title: string; judge: string; why: string; foot: string };
declare const vscode: any;
declare function lblVM(vm: string): string;
declare function gotoEl(t: any): void;
declare function flashNode(n: any): void;
declare function markAttn(n: any): void;
declare let attnUntil: number;
declare const ATTN_MS: number;
declare const document: any;
declare const MutationObserver: any;

// 줄 그림 아이콘(목업과 같은 모양 · 글자색을 따른다)
const icon = (body: string, size = 16): string => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
export const UI_ICONS: Record<string, string> = {
  overview: icon('<path d="M2.5 7.2 8 2.5l5.5 4.7V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5zM6.5 13.5v-4h3v4"></path>'),
  verify: icon('<path d="M1.5 8h3l2-5 3 10 2-5h3"></path>'),
  sessions: icon('<path d="M6.6 9.4a2.5 2.5 0 0 0 3.6 0l2.3-2.3a2.5 2.5 0 0 0-3.6-3.6L7.8 4.6M9.4 6.6a2.5 2.5 0 0 0-3.6 0L3.5 8.9a2.5 2.5 0 0 0 3.6 3.6l1.1-1.1"></path>'),
  map: icon('<path d="M1.5 3.5 5.5 2l5 2 4-1.5v10l-4 1.5-5-2-4 1.5zM5.5 2v10M10.5 4v10"></path>'),
  scout: icon('<circle cx="8" cy="8" r="5.5"></circle><circle cx="8" cy="8" r="1.5"></circle><path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15"></path>'), // [정찰 탭 2026-11-15 · UI-REDESIGN §6] 과녁 — 이번 변경이 닿는 곳
  stats: icon('<path d="M2.5 13.5h11M4.5 11V8M8 11V4M11.5 11V6.5"></path>'),
  setup: icon('<path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"></path><circle cx="10" cy="4.5" r="1.5"></circle><circle cx="6" cy="11.5" r="1.5"></circle>'),
  adv: icon('<circle cx="8" cy="8" r="2.5"></circle><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"></path>'),
  folder: icon('<path d="M1.5 4.5a1 1 0 0 1 1-1H6l1.5 1.5h6a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"></path>'),
  globe: icon('<circle cx="8" cy="8" r="6.2"></circle><path d="M1.8 8h12.4M8 1.8c2.1 1.9 2.1 10.5 0 12.4M8 1.8c-2.1 1.9-2.1 10.5 0 12.4"></path>'), // [적용 범위 상자 2026-11-21] 설정 '모든 프로젝트 공통' 표시

  refresh: icon('<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5M13.5 2.5v3h-3"></path>', 14),
  down: icon('<path d="M4 6l4 4 4-4"></path>', 12),
  chev: icon('<path d="M6 3.5 10.5 8 6 12.5"></path>', 14),
};

// ── 웹뷰 함수(원문 그대로 웹뷰에 들어감) ──

export function uiAgo(ts: number): string {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (m < 1) return T("방금", "just now");
  if (m < 60) return T(m + "분 전", m + "m ago");
  const h = Math.round(m / 60);
  if (h < 24) return T(h + "시간 전", h + "h ago");
  const dd = Math.round(h / 24);
  return T(dd + "일 전", dd + "d ago");
}

// 다른 화면의 자리로 이동 — 대상이 있으면 그 자리(접힌 상자는 펼침), 없으면 그 화면으로만
export function uiGoTab(tab: string, sel?: string): void {
  if (sel) {
    const t0 = document.querySelector(sel);
    if (t0) { if (t0.tagName === "DETAILS") t0.open = true; const dp = t0.closest ? t0.closest("details") : null; if (dp) dp.open = true; gotoEl(t0); flashNode(t0); return; }
  }
  const b = document.querySelector('.tabbtn[data-tab="' + tab + '"]'); if (b) b.click();
}

// 상단 줄 — 지금 폴더 이름과 운용·트랙·검증 시점 칩(누르면 검증 설정)
export function renderShellTop(d: any): void {
  const ws = d && d.workspace ? String(d.workspace) : "";
  const name = ws ? (ws.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || ws) : "";
  const wsEl = $("tbWs"); if (wsEl) { wsEl.textContent = name || T("열린 폴더 없음", "no folder open"); wsEl.title = ws; }
  const cc = !!(d && d.contract && d.contract.harnessMode === "codex-codex");
  const md = $("ovMode"); if (md) md.textContent = cc ? "Codex ↔ Codex" : "Claude ↔ Codex";
  const tr = $("tbChipTrack"); if (tr) tr.textContent = d && d.contract && d.contract.scoutMode === "on" ? T("3트랙", "3-track") : T("2트랙", "2-track");
  const vm = d && d.contract ? ((cc ? d.contract.codexVerifyMode : d.contract.verifyMode) || "off") : null;
  const vv = $("tbChipVm"); if (vv) vv.textContent = vm === null ? "–" : (vm === "off" ? T("검증 꺼짐", "verification off") : lblVM(vm) + T(" 검증", " verification"));
}

export function uiVerdictChip(v: string | null): any {
  const map: Record<string, string[]> = { "pass": ["pass", "통과", "pass"], "pass-notes": ["notes", "보완", "notes"], "inconclusive": ["inconc", "보류", "hold"], "fail": ["fail", "실패", "fail"] };
  const m = v && map[v] ? map[v] : ["none", "표지 없음", "no verdict"];
  return el("span", "ovchip " + m[0], T(m[1], m[2]));
}

// 개요 전체 — 맨 위 한 줄 상태 · 정할 것 카드 · 검증(지금 지시 · 지난 지시) · 이 프로젝트
export function renderOverviewV2(d: any): void {
  const acts = decideActs(d);
  let tot = 0; acts.forEach((a: any) => { tot += a.n; });
  // [처음 설정 2026-11-08] 남은 처음 설정 수 — 시작 안내와 같은 판정(obModel) · 다 끝났으면 0
  let obLeft = 0; try { if (typeof obModel === "function") { const om = obModel(d); obLeft = om && !om.allDone ? om.remaining : 0; } } catch (e) { obLeft = 0; }
  const cc = !!(d.contract && d.contract.harnessMode === "codex-codex");
  const vm = d.contract ? ((cc ? d.contract.codexVerifyMode : d.contract.verifyMode) || "off") : null;
  const capSet = d.contract ? Number(cc ? d.contract.codexVerifyBudget : d.contract.verifyBudget) : NaN;
  const live = d.live && d.live.key !== "done" ? d.live : null; // 끝난 검증은 진행 상태가 아니다(마지막 검증 줄로)
  // 회차 번호의 분모 = 그 회차가 속한 지시의 상한(첫 검증 때 확정 · 검증 화면과 같은 값) — 검증 도중 설정에서 상한을 바꾸면 메뉴 2/5 · 검증 화면 2/3 으로 갈렸다(D-2026-12-15-live-count-basis)
  const lrCap = d.liveRounds && d.liveRounds.cap !== null && d.liveRounds.cap !== undefined ? Number(d.liveRounds.cap) : NaN;
  const cap = live && live.round > 0 && Number.isFinite(lrCap) ? lrCap : capSet;
  const run = liveRunning(live);
  // 읽기 전용 요약(화면 읽기 도구용 · 옛 칸 이름 유지)
  const sv = $("ovVerify"); if (sv) sv.textContent = run ? (live.round > 0 ? T("진행 중 · 회차 ", "running · round ") + live.round : T("진행 중", "running")) : (live ? String(live.label || live.key) : (vm === null ? "–" : (vm === "off" ? T("꺼짐", "off") : T("대기 · ", "idle · ") + lblVM(vm))));
  const sd = $("ovDecide"); if (sd) sd.textContent = String(tot);
  const nb = $("ovNavBadge"); if (nb) { nb.textContent = String(tot + obLeft); nb.style.display = tot + obLeft ? "" : "none"; } // 메뉴 숫자=정할 것+남은 처음 설정(다른 화면에서도 보임)
  // 검증 배지: '회차 N/상한' — 상한은 계약의 실효 숫자(0=무제한이면 분모 생략) · 끝난 검증에는 붙이지 않는다
  const vb = $("vNavBadge"); if (vb) { if (live) { const b0 = d.liveRounds && d.liveRounds.basis ? d.liveRounds.basis : null; // 일하는 중이고 아직 회차 표시가 없으면 마지막 말로 쓴 횟수(0/5)를 보인다 — '준비'만으로는 다시 세기 시작했는지 알 수 없었다(D-2026-12-15-live-count-basis)
    vb.textContent = live.round > 0 ? T("회차 ", "rd ") + String(live.round) + (Number.isFinite(cap) && cap >= 1 ? "/" + cap : "") : (live.key === "selecting" ? T("선별", "sel") : live.key === "claude" && b0 !== null ? T("회차 ", "rd ") + (Number(b0.used) || 0) + (b0.cap >= 1 ? "/" + b0.cap : "") : T("준비", "prep")); vb.style.display = ""; } else vb.style.display = "none"; }
  // [정찰 탭 2026-11-15 · UI-REDESIGN §6-1] 정찰 결과 2번 연속 없음 — 정찰 탭 경고 상자와 같은 사실(3트랙일 때만 · 사유를 남긴 건너뛰기는 실행기가 세지 않음)
  const sb = $("scNavBadge"); if (sb) { const sm = d && d.contract && d.contract.scoutMode === "on" && d.scoutAuto ? Number(d.scoutAuto.consecutiveMiss) || 0 : 0; sb.textContent = String(sm); sb.style.display = sm >= 2 ? "" : "none"; }
  ovHeadline(d, vm, cap, live, tot, obLeft);
  ovCards(d, acts);
  renderInstrAlerts(d);
  ovInstrRows(d);
  ovProjectRows(d);
  ovMovedRules(d);
  ovMemoryBody(d);
}

// 실제로 일이 돌고 있는 단계인가 — 확장의 computeLiveStage 가 돌려주는 값 중 작업·선별·요청·생성·반영만(끝남·판단 대기·상한 마감·미완은 아님)
export function liveRunning(live: any): boolean {
  return !!live && ["claude", "selecting", "codex-req", "codex-gen", "rejudge"].indexOf(live.key) >= 0;
}

export function ovHeadline(d: any, vm: string | null, cap: number, live: any, tot: number, obLeft?: number): void {
  const h = $("ovHeadline"), s = $("ovSubline"); if (!h || !s) return;
  const run = liveRunning(live);
  const rnd = live && live.round > 0 ? T(" · 회차 ", " · round ") + live.round + (Number.isFinite(cap) && cap >= 1 ? "/" + cap : "") : "";
  let head: string;
  const ob = Number(obLeft) || 0; // 남은 처음 설정 — 있으면 제목이 먼저 말한다(정할 것은 아래 카드·부제에서)
  if (ob > 0) head = T("처음 설정이 " + ob + "개 남았어요", ob === 1 ? "1 setup step left" : ob + " setup steps left");
  else if (tot > 0) head = T("정할 것이 " + tot + "건 있어요", tot === 1 ? "1 thing needs your call" : tot + " things need your call");
  else if (vm === "off" && !run) head = T("검증이 꺼져 있어요", "Verification is off");
  else head = T("지금 조치할 것이 없어요", "Nothing needs you right now");
  let sub: string, tone = "";
  if (run) { // 진행 표시는 검증 꺼짐 설정보다 먼저(설계 §3-3) — 단계마다 실제로 하는 일을 말한다
    tone = "prog";
    if (live.key === "claude") sub = T("구현 담당이 작업하고 있어요", "The implementer is working") + rnd;
    else if (live.key === "selecting") sub = T("검증을 준비하고 있어요 · 수칙 고르는 중", "Preparing verification · selecting rules");
    else if (live.key === "rejudge") sub = T("검증 답을 반영하고 있어요", "Applying the verification answer") + rnd;
    else sub = T("Codex가 검증하고 있어요", "Codex is verifying") + (rnd || T(" · 준비 중", " · preparing"));
  } else if (live) { // 판단 대기·상한 마감·미완 — 진행이 아니라 그 상태 그대로
    tone = live.key === "incomplete" ? "bad" : "";
    sub = (live.key === "held" ? T("검증 상한에 닿아 사용자 판단을 기다려요", "Reached the verification cap — waiting for your decision")
      : live.key === "cap-settled" ? T("검증 상한에 닿아 자동 정리로 마쳤어요(통과 아님)", "Reached the verification cap — wrapped up automatically (not a pass)")
      : live.key === "incomplete" ? T("검증이 끝나지 않았어요(검증 미완)", "Verification did not complete (unverified)")
      : String(live.label || live.key)) + rnd;
  } else if (ob > 0) sub = (d && d.contract && d.contract.scoutMode === "on" ? T("끝내면 매 턴 자동 검증과 프로젝트 지도 자동 보강이 돌아요.", "Once done, every turn is verified and the project map is enriched automatically.") : T("끝내면 매 턴 자동 검증이 돌아요.", "Once done, every turn is verified automatically."))
    + (tot > 0 ? T(" 정할 것도 " + tot + "건 있어요.", " " + tot + " more to decide.") : "");
  else if (tot > 0) sub = T("아래에서 정하시면 이어서 진행돼요.", "Decide below and work continues.");
  else if (vm === "off") sub = T("이 프로젝트는 지금 검증 없이 돌아가요. 조치할 것도 없어요.", "This project runs without verification right now. Nothing to do.");
  else {
    const rows = d.recentVerifs && Array.isArray(d.recentVerifs.rows) ? d.recentVerifs.rows : [];
    const lastR = rows[rows.length - 1];
    if (!lastR) sub = T("아직 검증 기록이 없어요.", "No verification yet.");
    else { const ago = uiAgo(lastR.ts); sub = T(ago === "방금" ? "마지막 검증은 방금 끝났어요." : "마지막 검증은 " + ago + "에 끝났어요.", "The last verification finished " + ago + "."); }
  }
  h.textContent = head; s.textContent = sub; s.className = "ovsub" + (tone ? " " + tone : "");
}

// 보관함의 묶음으로 갈 때 — 골라 둔 분류가 그 묶음을 가리고 있을 때만 전체 보기로 되돌린다(다른 단추는 고른 분류를 건드리지 않음 · D-2026-12-15-backlog-all-visible ⑥)
export function blReveal(sel: string): void {
  const s = $("backlogSec");
  if (s && s.__blAll && String(sel || "").indexOf("#blGroup") === 0 && !document.querySelector(sel)) s.__blAll();
}

// 정할 것 카드 — 판단 대상은 decideActs 와 같은 목록(합계와 카드가 늘 같다)
export function ovCards(d: any, acts: any[]): void {
  const box = $("ovActionList"), empty = $("ovActionEmpty"), sec = $("ovCardsSec"); if (!box) return;
  box.replaceChildren();
  if (empty) empty.style.display = acts.length ? "none" : "";
  const integErr = (d.integrity || []).some((e: any) => e && e.ack !== true && e.severity === "error");
  const ICON: Record<string, string> = {
    bad: '<path d="M8 2.5 14.5 13.5h-13zM8 6.5V10M8 12v.01"></path>',
    pause: '<circle cx="8" cy="8" r="6.2"></circle><path d="M6.4 5.6v4.8M9.6 5.6v4.8"></path>',
    doc: '<path d="M3 2.5h7.5l2.5 2.5v8.5H3zM5.5 7h5M5.5 10h5"></path>',
    info: '<circle cx="8" cy="8" r="6.2"></circle><path d="M8 7.2V11M8 5v.01"></path>',
  };
  const card = (sev: string, ic: string, title: string, desc: string, btnText: string, onClick: () => void, primary: boolean): any => {
    const a = el("article", "ovcard " + sev);
    const i = el("span", "oc-ic"); i.innerHTML = '<svg class="ic" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">' + (ICON[ic] || ICON.info) + "</svg>"; a.appendChild(i);
    const tx = el("div", "oc-text"); tx.appendChild(el("h3", null, title)); if (desc) tx.appendChild(el("p", null, desc)); a.appendChild(tx);
    const bs = el("div", "oc-btns"); const b = el("button", primary ? "" : "secondary", btnText); b.type = "button"; b.addEventListener("click", onClick); bs.appendChild(b); a.appendChild(bs);
    return a;
  };
  acts.forEach((a9: any) => {
    if (!a9.tab) return; // 미확인 경보는 경보 띠 자체가 이 칸 맨 위에 카드로 들어온다(placeAlertBanners) — 같은 경보를 두 번 보이지 않는다
    const lbl = String(a9.label || ""); const k = lbl.indexOf(" — ");
    const own = typeof a9.desc === "string"; // 둘째 줄을 따로 준 카드는 제목 안의 " — "로 나누지 않는다
    const title0 = !own && k >= 0 ? lbl.slice(0, k) : lbl; const desc = own ? a9.desc : k >= 0 ? lbl.slice(k + 3) : "";
    const title = a9.n > 1 ? title0 + T(" · " + a9.n + "건", " · " + a9.n) : title0;
    const isAlert = !a9.tab;
    const sev = isAlert && integErr ? "bad" : "act";
    const ic = isAlert ? (integErr ? "bad" : "info") : (a9.attn ? "pause" : (a9.el === "[data-cands-box]" || a9.el === "#envCard" ? "doc" : "info"));
    box.appendChild(card(sev, ic, title, desc, isAlert ? T("경보 보기", "View alerts") : T("이동", "Go"), () => {
      if (isAlert) { const ib = $("integrityBanner"); if (ib) { gotoEl(ib); flashNode(ib); } return; }
      if (a9.attn) attnUntil = Date.now() + ATTN_MS; // 이 시각까지 다시 그려진 첫 단계 버튼에도 반짝임이 이어 붙는다
      if (a9.el) {
        blReveal(a9.el);
        const t0 = document.querySelector(a9.el) || (a9.elAlt ? document.querySelector(a9.elAlt) : null);
        if (t0) { if (t0.tagName === "DETAILS") t0.open = true; const dp0 = t0.closest ? t0.closest("details") : null; if (dp0) dp0.open = true; gotoEl(t0); if (a9.attn && t0.getAttribute && t0.getAttribute("data-attn")) markAttn(t0); else flashNode(t0); return; }
      }
      uiGoTab(a9.tab);
    }, true));
  });
  // 자동 보강 '진행 중/다시 시도 예정' — 할 일 합산 밖(결과 전에 경고 자리를 비우지 않음)
  const pend = (d.integrity || []).filter((e: any) => e && !e.ack && e.severity === "info" && e.kind === "enrich-parked" && (e.pending === "running" || e.pending === "scheduled"));
  if (pend.length) {
    const running = pend.some((e: any) => e.pending === "running");
    const pc = card("prog", "info", running ? T("자동 보강을 다시 시도하고 있어요", "Auto-enrichment is retrying") : T("자동 보강이 스스로 다시 시도할 예정이에요", "Auto-enrichment will retry on its own"),
      T("결과가 나오면 스스로 바뀌어요. 하실 일은 없고, 위 합계에도 세지 않아요.", "It updates when the result is in. Nothing to do, and it is not counted above."),
      T("보기", "View"), () => uiGoTab("setup", "#mapModeRow"), false);
    pc.setAttribute("data-enrich-pending", running ? "running" : "scheduled");
    box.appendChild(pc);
  }
  // 기한 없는 보관함 — 합산 밖 '여유' 줄
  const due = d.backlog && d.backlog.cautionDue ? d.backlog.cautionDue : 0;
  const rest = Math.max(0, (d.backlog && d.backlog.caution ? d.backlog.caution : 0) - due);
  if (rest) {
    const r = el("button", "ovrelax"); r.type = "button";
    r.textContent = T("여유 · 보관함 판단 대기 " + rest + "건 — 기한 없는 항목은 정할 것에 세지 않아요 ›", "Later · " + rest + " parked item(s) — no deadline, not counted above ›");
    r.addEventListener("click", () => blReveal("#blGroupLater"));
    r.addEventListener("click", () => { const t0 = document.querySelector("#blGroupLater") || document.querySelector("#backlogSec"); if (t0) { if (t0.tagName === "DETAILS") t0.open = true; const dp = t0.closest ? t0.closest("details") : null; if (dp) dp.open = true; gotoEl(t0); flashNode(t0); return; } uiGoTab("verify"); });
    box.appendChild(r);
  }
  syncCardsSec();
}

// '정할 것' 칸은 카드나 경보 띠가 하나라도 보일 때만 자리를 차지한다
export function syncCardsSec(): void {
  const sec = $("ovCardsSec"); if (!sec) return;
  let any = false;
  for (const c of Array.from(sec.children) as any[]) {
    if (c.id === "ovActionEmpty") continue;
    if (c.id === "ovActionList") { if (c.childNodes.length) any = true; continue; }
    if (c.style && c.style.display !== "none") any = true;
  }
  sec.style.display = any ? "" : "none";
}

// 경보 띠 자리 — 개요에서는 제목 아래 '정할 것' 칸 맨 위(목업 OverviewAction), 다른 화면에서는 본문 맨 위(원래 자리 표식 앞)
export function placeAlertBanners(): void {
  const ov = $("tab-overview"), sec = $("ovCardsSec"), home = $("bannerHome"); if (!ov || !sec || !home) return;
  const onOv = ov.classList.contains("active");
  ["instrAlerts", "integrityBanner", "bridgeStaleBanner"].forEach((id) => {
    const b = $(id); if (!b) return;
    if (onOv) { if (b.parentNode !== sec) sec.insertBefore(b, $("ovActionList")); }
    else if (b.parentNode === sec) home.parentNode.insertBefore(b, home); // 원래 순서(끝난 실패 → 경보 → 브릿지) 그대로 표식 앞에
    if (!b.__seen && typeof MutationObserver !== "undefined") { b.__seen = true; new MutationObserver(() => syncCardsSec()).observe(b, { attributes: true, attributeFilter: ["style"] }); } // 경보 띠가 켜지고 꺼질 때 칸 자리도 따라감
  });
  syncCardsSec();
}

// 개요 '검증' 칸(시안 2026-11-21 · D-2026-12-22-instruction-end) — 지금 지시(회차 흐름)와 지난 지시 3건. 회차마다의 줄과 막대는 통계 화면에 있다
export function ovInstrRows(d: any): void {
  const box = $("ovNow"), past = $("ovPast"), list = $("ovRecent"); if (!box || !list) return;
  const v = d.instr || null, now = v && v.now ? v.now : null, rows: any[] = v && Array.isArray(v.past) ? v.past : [];
  box.replaceChildren(); list.replaceChildren();
  if (past) past.style.display = rows.length ? "" : "none";
  const go = (camp: string, isNow: boolean) => { if (typeof vGoInstr === "function") vGoInstr(camp, isNow); else uiGoTab("verify", "#vRoundsSec"); };
  if (!now) { box.appendChild(el("p", "onnote", T("아직 검증 기록이 없어요", "No verification yet"))); return; }
  const top = el("div", "ontop"), tx = el("div", "ontx");
  tx.appendChild(el("div", "onk", v.nowIsCurrent ? T("지금 지시", "Current instruction") : T("가장 최근 지시", "Latest instruction")));
  const L = instrLine(now, false, T), h = el("div", "onh");
  h.appendChild(el("b", "it " + L.tone, L.head));
  const ended = now.state !== "running" && now.state !== "working";
  h.appendChild(el("span", null, L.tail.concat(ended && now.at ? [uiAgo(now.at)] : []).map((x: string) => " · " + x).join("")));
  tx.appendChild(h); top.appendChild(tx);
  const b = el("button", "secondary", T("이동 ›", "Go ›")); b.type = "button"; b.addEventListener("click", () => go(now.campaignId, true)); top.appendChild(b);
  box.appendChild(top);
  const flow: any[] = now.flow || [], name: Record<string, string[]> = { "pass": ["pass", "통과", "pass"], "pass-notes": ["notes", "보완", "notes"], "inconclusive": ["inconc", "보류", "hold"], "fail": ["fail", "실패", "fail"] };
  const fl = el("div", "onflow");
  const chip = (cls: string, text: string) => { if (fl.childNodes.length) fl.appendChild(el("span", "onar", "→")); fl.appendChild(el("span", "ovchip " + cls, text)); };
  const cut = Math.max(0, flow.length - 8); // 상한 없음으로 길게 이어진 지시는 최근 8회만(전부는 '이동'으로)
  if (cut) chip("none", T("앞 " + cut + "회", cut + " earlier"));
  flow.slice(cut).forEach((r: any) => { const m = name[r.verdict] || ["none", "판정 없음", "no verdict"]; chip(m[0], T(r.no + "회 " + m[1], r.no + " " + m[2])); });
  if (now.runRound) chip("wait", T(now.runRound + "회 검증 중", now.runRound + " verifying"));
  else if (now.next) chip("wait", T(now.next + "회 준비 중", now.next + " preparing"));
  if (fl.childNodes.length) box.appendChild(fl);
  box.appendChild(el("p", "onnote", T("'이동'은 실시간 검증의 회차별 결과로 갑니다(회차를 누르면 그 회차의 지적과 Codex 답).", "'Go' opens Results by round in Live verification (click a round for its findings and the Codex answer).")));
  rows.forEach((r: any) => {
    const row = el("button", "vrow irow"); row.type = "button";
    const P = instrLine(r, true, T), t = el("span", "vt");
    t.appendChild(el("b", "it " + P.tone, P.head)); t.appendChild(el("span", null, P.tail.map((x: string) => " · " + x).join("")));
    row.appendChild(t); row.appendChild(el("span", "va", instrWhen(r.at || r.startedAt, T))); row.appendChild(el("span", "ig", "›"));
    row.addEventListener("click", () => go(r.campaignId, false));
    list.appendChild(row);
  });
}

// '실패로 끝난 지시' 경고 카드(같은 시안) — 경보 띠 자리 맨 위. '확인함'은 그 지시의 경고만 닫는다. 아직 고칠 수 있는 실패는 종전처럼 경보 띠 줄로 나온다
export function renderInstrAlerts(d: any): void {
  const box = $("instrAlerts"); if (!box) return;
  const cards: any[] = d.instr && Array.isArray(d.instr.cards) ? d.instr.cards : [];
  box.replaceChildren();
  box.style.display = cards.length ? "" : "none";
  cards.slice(0, 5).forEach((c) => {
    const X = instrCardText(c, T, instrWhen(c.at, T));
    const a = el("article", "ovcard " + (c.sev === "error" ? "bad" : "act"));
    const i = el("span", "oc-ic"); i.innerHTML = '<svg class="ic" width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5 14.5 13.5h-13zM8 6.5V10M8 12v.01"></path></svg>'; a.appendChild(i);
    const tx = el("div", "oc-text"); tx.appendChild(el("h3", null, X.title));
    if (X.judge) { const p = el("p", null, T("구현 담당 판단: ", "Implementer's call: ")); p.appendChild(el("b", null, X.judge)); if (X.why) p.appendChild(el("span", null, T(" — 이유: ", " — reason: ") + X.why)); tx.appendChild(p); }
    tx.appendChild(el("p", null, X.foot)); a.appendChild(tx);
    if (c.details && c.details.length) a.title = c.details.join("\n");
    const bs = el("div", "oc-btns");
    const g = el("button", "secondary", T("이동 ›", "Go ›")); g.type = "button"; g.addEventListener("click", () => { if (typeof vGoInstr === "function") vGoInstr(c.campaignId, false); }); bs.appendChild(g);
    const k = el("button", "secondary", T("확인함 ✓", "Acknowledged ✓")); k.type = "button"; k.addEventListener("click", () => vscode.postMessage({ type: "ackIntegrity", ids: c.ids })); bs.appendChild(k);
    a.appendChild(bs); box.appendChild(a);
  });
  if (cards.length > 5) box.appendChild(el("p", "onnote", T("이런 경고가 " + (cards.length - 5) + "건 더 있어요 — 위의 것을 확인하시면 이어서 보여요.", (cards.length - 5) + " more alert(s) like this — acknowledge the ones above to see them.")));
}

// 이 프로젝트 — 지도 · 수칙 · 실린 기억 · 보관함(눌러서 펼치거나 그 화면으로)
export function ovProjectRows(d: any): void {
  const son = !!(d.contract && d.contract.scoutMode === "on");
  const mapRow = $("ovMapRow"), mapTx = $("ovMap"), bar = $("ovMapBar");
  if (mapRow) mapRow.style.display = son ? "" : "none";
  if (mapTx) {
    const h = d.mapCurrent && d.mapCurrent.source === "v2" ? d.mapCurrent.health : null;
    const prepStop = !!d.mapPrep; // 지도 준비 멈춤(2026-11-08 실사고) — 자동 보강이 작업 기록 '끝남'인 채 매번 그냥 끝나는 원인이라 같은 자리에 먼저 말한다
    const stalled = prepStop || !!(d.enrich && d.enrich.humanAction);
    let t = h ? T(h.total + "칸 중 " + h.fresh + "칸 최신", h.fresh + " of " + h.total + " cells fresh") : T("자료 없음 — 지도가 아직 없어요", "No data — no map yet");
    if (prepStop) t = T("지도 준비 멈춤 · ", "map preparation stopped · ") + t;
    else if (stalled) t = T("자동 보강 멈춤 · ", "auto-enrichment stalled · ") + t;
    mapTx.textContent = t; mapTx.className = "ps" + (stalled ? " act" : "");
    if (bar) { const pct = h && h.total > 0 ? Math.round(h.fresh / h.total * 100) : 0; bar.style.visibility = h ? "" : "hidden"; const fill = bar.firstChild; if (fill) fill.style.width = pct + "%"; } // 자리는 남긴다(줄마다 화살표 위치가 같게)
  }
  const rs = $("ovRulesSum");
  if (rs) {
    const rf = d.rulesFlow;
    if (!rf) { rs.textContent = T("자료 없음", "No data"); rs.className = "ps"; }
    else {
      const core = rf.core || {}, arc = rf.archive || {}, pn = rulePendingOf(d).n; // 제안 대기=후보 상자와 같은 판단 대기 수(정리 담당만이 아님)
      const total = core.st === "absent" ? 0 : (core.count && Number.isFinite(core.count.total) ? core.count.total : 0);
      const broken = arc.state === "broken" || core.st === "mismatch" || core.st === "corrupt";
      rs.textContent = broken ? T("수칙 파일 확인 필요 — 펼쳐서 보기", "Rule files need a check — expand")
        : (core.st === "absent" ? T("아직 수칙서 없음", "No rulebook yet") : T("항상 적용 " + total, "always-on " + total))
          + " · " + T("관련될 때 " + (arc.count || 0), "when relevant " + (arc.count || 0)) + " · " + T("제안 대기 " + pn, "pending " + pn);
      rs.className = "ps" + (broken ? " act" : "");
    }
  }
  const ms = $("ovMemSum");
  if (ms) {
    const um = d.usedMemory;
    // 이 기록은 이 폴더의 가장 최근 동봉 기록일 뿐 '마지막 검증'과 같은지 확인하지 않는다 — 펼친 본문처럼 '마지막 동봉 기록'으로만 말한다
    ms.textContent = !um ? T("아직 기록 없음 — 다음 검증부터 쌓여요", "No record yet — starts with the next verification")
      : T("마지막 동봉 기록 · ", "Last attach record · ") + (um.omitted ? T("코드와 무관한 요청이라 지도 동봉 생략", "map attachment skipped (request not code-related)")
        : (!um.items || !um.items.length) ? T("지도 조각 없음", "no map slices")
        : T("지도 조각 " + um.items.length + "개", um.items.length + " map slice(s)") + (um.couplings ? T(" · 결합 확인 " + um.couplings + "건", " · " + um.couplings + " coupling check(s)") : ""));
  }
  const bs = $("ovBacklogSum");
  if (bs) {
    const bl = d.backlog || null;
    const due = bl && bl.cautionDue ? bl.cautionDue : 0;
    bs.textContent = !bl ? T("자료 없음", "No data")
      : T("주의 " + (bl.caution || 0) + " · 백로그 " + (bl.backlog || 0), "caution " + (bl.caution || 0) + " · backlog " + (bl.backlog || 0))
        + (due ? T(" · 검토 기한 " + due + "건", " · " + due + " due for review") : T(" · 기한 없는 항목은 정할 것에 세지 않아요", " · items without a deadline are not counted"));
    bs.className = "ps" + (due ? " act" : "");
  }
}

export function ovMovedRules(d: any): void {
  const f = $("movedRulesFold"), mr = d.movedRules; if (!f) return; // 훅으로 옮긴 규칙 N개(보기)
  if (mr && mr.count) {
    f.style.display = "";
    $("movedRulesSum").textContent = T("훅으로 옮긴 규칙 " + mr.count + "개(보기)", "rules moved to hooks: " + mr.count + " (show)");
    const ml = $("movedRulesList"); ml.replaceChildren();
    mr.items.forEach((it: any) => { const ln = el("div", "ovline"); ln.textContent = T(it.ko, it.en) + " — " + it.hooks.join(" · "); ml.appendChild(ln); });
  } else f.style.display = "none";
}

export function ovMemoryBody(d: any): void {
  const mem = $("ovMemory"), um = d.usedMemory; if (!mem) return;
  mem.replaceChildren();
  if (!um) { mem.textContent = T("아직 기록 없음 — 다음 검증부터 쌓여요", "no records yet — starts with the next verification"); return; }
  // 기록이 있으면 어느 분기든 '기록 시각'을 먼저 — '직전 검증' 단정 대신 언제의 기록인지(기록·발송 실패로 이전 행이 최신일 수 있음)
  const ts = Date.parse(um.ts || ""); if (Number.isFinite(ts)) mem.appendChild(el("div", "ovline muted", T("마지막 동봉 기록 · ", "last attach record · ") + uiAgo(ts)));
  if (um.omitted) mem.appendChild(el("div", "ovline", T("그 검증은 코드와 무관한 요청이라 지도 동봉을 생략했어요(요청 축 게이트).", "that verification skipped map attachments — the request wasn't code-related (request-axis gate).")));
  else if (!um.items || !um.items.length) mem.appendChild(el("div", "ovline", T("그 검증에 실린 지도 조각 없음", "no map slices attached in that verification")));
  else {
    um.items.slice(0, 6).forEach((it: any) => { const p = String(it.path || "").split(/[\\/]/).pop(); mem.appendChild(el("div", "ovline", p + (it.note ? " — " + String(it.note).slice(0, 80) : ""))); });
    if (um.couplings) mem.appendChild(el("div", "ovline muted", T("결합 확인 요청 ", "coupling checks: ") + um.couplings + T("건 동봉", " attached")));
  }
}

// 한 번만 거는 눌림 처리(상단 칩·이 프로젝트 줄·전체 보기)
export function bindShellOnce(): void {
  const on = (id: string, fn: () => void) => { const e = $(id); if (e && !e.__bound) { e.__bound = true; e.addEventListener("click", fn); } };
  on("tbChip", () => uiGoTab("setup"));
  on("ovRecentAll", () => uiGoTab("verify", "#conv"));
  on("ovMapRow", () => uiGoTab("map"));
  on("ovBacklogRow", () => uiGoTab("verify", "#backlogSec"));
  // 화면을 바꿀 때마다 경보 띠 자리를 다시 정한다(원래 화면 전환 처리가 끝난 다음)
  Array.from(document.querySelectorAll(".tabbtn")).forEach((b: any) => { if (b.__bannerBound) return; b.__bannerBound = true; b.addEventListener("click", () => setTimeout(placeAlertBanners, 0)); });
  placeAlertBanners();
}

const WEBVIEW_FNS = [uiAgo, uiGoTab, renderShellTop, uiVerdictChip, renderOverviewV2, liveRunning, ovHeadline, blReveal, ovCards, syncCardsSec, placeAlertBanners, ovInstrRows, renderInstrAlerts, ovProjectRows, ovMovedRules, ovMemoryBody, bindShellOnce];
export function overviewScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }

// ── 골격·개요 CSS(테마 규칙 뒤에 붙어 앞 규칙을 덮는다) ──
export function uiShellCss(): string {
  const chips = Object.keys(VERDICT_CHIPS).map((k) => `.ovchip.${k}{color:${VERDICT_CHIPS[k].fg};background:${VERDICT_CHIPS[k].bg}}`).join("\n  ");
  return `
  /* ── 골격·개요(src/ui-shell.ts) ── */
  .ic{fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex:none}
  .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
  .sidebar{padding:12px 8px;gap:2px;background:var(--u-side);border-right:1px solid var(--u-line)}
  .sb-brandrow{height:36px;box-sizing:border-box;padding:0 10px;margin-bottom:10px;gap:10px;border-bottom:0}
  .sb-brandrow b{font-size:14px;font-weight:600}
  .brand{width:22px;height:22px;border-radius:6px}
  .sidebar .tabbtn{height:34px;padding:0 10px;gap:10px;border-radius:6px;color:var(--u-fg2);font-weight:400;background:transparent}
  .sidebar .tabbtn:hover{background:var(--u-raised);color:var(--u-fg)}
  .sidebar .tabbtn.active{background:var(--u-raised);color:var(--u-fg);font-weight:500}
  .sb-ico{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}
  .sb-div{height:1px;margin:10px;background:var(--u-line)}
  .sb-foot{border-top-color:var(--u-line)}
  .topbar{min-height:48px;box-sizing:border-box;padding:6px 24px;gap:8px;flex-wrap:nowrap;background:var(--u-bg);border-bottom:1px solid var(--u-line)}
  .tb-ws{display:flex;align-items:center;gap:8px;min-width:0;font-weight:500;color:var(--u-fg)}
  .tb-ws .ic{color:var(--u-fg3)}
  #tbWs{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .tb-gap{flex:1 1 auto}
  #freshNote{font-size:12px;color:var(--u-fg3);margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
  .tb-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;height:28px;padding:0;border:1px solid var(--u-line);border-radius:6px;background:transparent;color:var(--u-fg2)}
  .tb-icon:hover{background:var(--u-raised);color:var(--u-fg)}
  .tb-chip{display:inline-flex;align-items:center;gap:6px;flex:none;height:28px;padding:0 10px;border:1px solid var(--u-line);border-radius:6px;background:transparent;color:var(--u-fg2);font-size:12px;white-space:nowrap}
  .tb-chip:hover{background:var(--u-raised);color:var(--u-fg)}
  .tb-dot{color:var(--u-fg3)}
  .shell{max-width:880px;padding:36px 32px 48px}
  .uirow .langseg{margin-left:0}
  .setup-modes{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 20px}
  .setup-modes .modebar{margin:0;flex:1 1 360px}
  .onboard:not(.complete):not(.incomplete){display:none!important}
  /* 개요 */
  #tab-overview.active{display:flex;flex-direction:column;gap:32px}
  .ovhead h1{margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.01em}
  .ovsub{margin:6px 0 0;font-size:13px;color:var(--u-fg2)}
  .ovsub.prog{color:var(--u-prog)}
  .ovsub.bad{color:var(--u-bad)}
  #ovCardsSec{margin-top:-12px}
  #ovActionEmpty{display:none!important}
  #ovActionList{display:flex;flex-direction:column;gap:10px}
  .ovcard{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:14px 16px;border:1px solid var(--u-act-line);border-radius:8px;background:var(--u-act-bg)}
  .ovcard.bad{border-color:var(--u-bad-line);background:var(--u-bad-bg)}
  .ovcard.prog{border-color:var(--u-prog-line);background:var(--u-prog-bg)}
  .oc-ic{display:inline-flex;color:var(--u-act)}
  .ovcard.bad .oc-ic{color:var(--u-bad)}
  .ovcard.prog .oc-ic{color:var(--u-prog)}
  .oc-text{flex:1 1 320px;min-width:0}
  .oc-text h3{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--u-fg)}
  .oc-text p{margin:2px 0 0;font-size:13px;line-height:20px;color:var(--u-fg2)}
  .oc-btns{display:flex;gap:8px}
  .oc-btns button{height:32px;padding:0 14px;font-weight:500}
  .ovrelax{display:flex;align-items:center;gap:8px;width:100%;padding:4px 2px;border:0;border-radius:6px;background:transparent;color:var(--u-fg2);font-size:12px;text-align:left}
  .ovrelax:hover{background:var(--u-hover);color:var(--u-fg)}
  .ovsechead{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:10px}
  .ovsechead h2,.ovsec > h2{margin:0;font-size:14px;line-height:20px;font-weight:600}
  .ovsec > h2{margin-bottom:10px}
  .linkbtn{padding:0;border:0;background:transparent;color:var(--u-link);font-size:12px}
  .linkbtn:hover{text-decoration:underline;background:transparent}
  .ovbox{border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);overflow:hidden}
  /* 검증 칸(시안 2026-11-21) — 지금 지시 상자 · 지난 지시 상자 */
  #ovNow{padding:14px 16px}
  #ovPast{margin-top:10px}
  .ontop{display:flex;align-items:center;gap:12px}
  .ontx{flex:1 1 auto;min-width:0}
  .ontop button{flex:none;height:32px;padding:0 14px;font-weight:500}
  .onk{font-size:12px;line-height:18px;color:var(--u-fg3)}
  .onh{font-size:16px;line-height:24px;font-weight:600;color:var(--u-fg)}
  .it{font-weight:600}
  .it.ok{color:var(--chPass)} .it.bad{color:var(--u-bad)} .it.act{color:var(--u-act)} .it.prog{color:var(--u-prog)}
  .onflow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}
  .onar{color:var(--u-fg3)}
  .ovchip.wait{color:var(--u-prog);border:1px dashed var(--u-prog-line);box-sizing:border-box}
  .onnote{margin:10px 0 0;font-size:12px;line-height:18px;color:var(--u-fg3)}
  .onnote:first-child{margin-top:0}
  .onpasth{padding:10px 14px;font-size:12px;line-height:18px;color:var(--u-fg3)}
  .vrow.irow{grid-template-columns:minmax(0,1fr) 110px 12px}
  .irow .ig{color:var(--u-fg3);text-align:right}
  #instrAlerts{display:flex;flex-direction:column;gap:10px}
  main > #instrAlerts{margin:4px 0 14px}
  .vrow{display:grid;grid-template-columns:52px minmax(0,1fr) auto 64px;gap:12px;align-items:center;width:100%;min-height:44px;box-sizing:border-box;padding:6px 14px;border:0;border-top:1px solid var(--u-line);border-radius:0;background:transparent;color:var(--u-fg);text-align:left}
  .vrow:hover{background:var(--u-hover)}
  .vrow .vt{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .vrow .vt.quiet{color:var(--u-fg2)}
  .vrow .vm,.vrow .va{font-size:12px;color:var(--u-fg3);white-space:nowrap}
  .vrow .va{text-align:right}
  .ovchip{display:inline-flex;align-items:center;justify-content:center;height:20px;padding:0 8px;border-radius:10px;font-size:12px;font-weight:500;line-height:20px;white-space:nowrap}
  .ovchip.none{color:var(--u-fg2);box-shadow:inset 0 0 0 1px var(--u-line2)}
  ${chips}
  .prow{display:grid;grid-template-columns:120px minmax(0,1fr) auto 16px;gap:12px;align-items:center;width:100%;min-height:44px;box-sizing:border-box;padding:6px 14px;border:0;border-top:1px solid var(--u-line);border-radius:0;background:transparent;color:var(--u-fg);text-align:left;cursor:pointer;list-style:none}
  .ovbox > .prow:first-child,.ovbox > details:first-child > .prow{border-top:0}
  summary.prow::-webkit-details-marker{display:none}
  .prow:hover{background:var(--u-hover)}
  .prow .pl{font-weight:500}
  .prow .ps{min-width:0;color:var(--u-fg2)}
  .prow .ps.act{color:var(--u-act)}
  .prow .chev{display:inline-flex;color:var(--u-fg3);transition:transform .15s}
  details[open] > summary.prow .chev{transform:rotate(90deg)}
  .pbar{display:block;width:72px;height:4px;border-radius:2px;background:var(--u-raised);overflow:hidden}
  .pbar i{display:block;height:100%;width:0;background:var(--u-fg3)}
  .prow-body{padding:14px;border-top:1px solid var(--u-line)}
  .prow-body > .card{margin:0;padding:0;border:0;background:transparent}
  #ovRulesFlow .rf-grid{grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:16px}
  #ovRulesFlow .rf-cell{padding:0;background:transparent}
  #ovMemory .ovline{border-bottom:0;padding:2px 0}
  @media (max-width:700px){
    .topbar{padding:6px 12px}
    #freshNote,.tb-dot,#tbChipTrack,#tbChipVm{display:none}
    .shell{padding:24px 16px 40px}
    .vrow{grid-template-columns:auto minmax(0,1fr);grid-template-areas:"c m" "t t"}
    .vrow > :nth-child(1){grid-area:c}
    /* 개요 지난 지시 줄(.irow) — 위 통계 줄의 두 줄 배치를 쓰지 않는다: 글은 접히고 시각은 둘째 줄, 오른쪽 끝에 '›' */
    .vrow.irow{grid-template-columns:minmax(0,1fr) 12px;grid-template-areas:"t g" "w g"}
    .vrow.irow > :nth-child(1){grid-area:t}
    .vrow.irow .vt{white-space:normal}
    .vrow.irow .va{grid-area:w;text-align:left}
    .vrow.irow .ig{grid-area:g}
    .ontop{flex-wrap:wrap}
    .prow{grid-template-columns:72px minmax(0,1fr) 16px}
    .prow .pbar{display:none}
    .prow .pgap{display:none}
    .sidebar .tabbtn{position:relative}
    .sidebar .nav-badge{position:absolute;top:6px;right:9px;width:8px;height:8px;min-width:0;padding:0;border-radius:50%;font-size:0;line-height:0;box-shadow:none;background:var(--u-act)}
    .sidebar #vNavBadge{background:var(--u-prog)}
  }
`;
}
