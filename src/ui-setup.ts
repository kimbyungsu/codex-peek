// ── 검증 설정 화면 — 설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 5, 목업 VerifySetup ──
// 제목·운용 방식 → 검증 방식 카드 4줄(언제 검증 · 얼마나 넓게 · 몇 번까지 · 정찰도 함께) → 규칙과 수칙 5줄(눌러서 펼침) → 바꾼 내용이 있을 때 저장 띠.
// 입력 칸과 저장·되돌리기·운용 전환 동작은 옛 화면 것을 그대로 쓴다(이 파일은 쓰기 경로가 없다). 화면에 보이는 초안 값
// (켜진 버튼·입력 값·체크)을 읽어 요약 문구·상한 미리보기·저장 띠만 그린다.
// 아래 함수들은 웹뷰 안에서 돈다: extension.ts 가 함수 원문(setupScript)을 웹뷰 스크립트에 그대로 넣는다.
// 그래서 웹뷰 전역(T·$·el·document·cardDirtyNow·cardM)과 서로만 부른다. 시험은 같은 전역을 흉내 내 직접 부른다.

declare function T(ko: string, en: string): string;
declare function el(tag: string, cls?: string | null, text?: string | null): any;
declare function $(id: string): any;
declare function rulePendingOf(d: any): { n: number; kinds: Array<{ kind: string; n: number }> }; // extension.ts 웹뷰 스크립트(decideActs 바로 뒤) — 수칙서 제안 대기(판단 대기 후보) 한 출처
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
  put("vsVpNote", vp === "integrity" ? T("관련 호출부·겹침·되돌림·문서까지 넓게 찾아요. 배포 전에 한 번 넓게 볼 때 좋아요. 빠뜨린 게 전혀 없다는 보증은 아니에요.", "Searches widely — call sites, overlaps, regressions, docs. Good for one wide look before release. Not a guarantee that nothing was missed.")
    : vp === "core" ? T("요청하신 기능이 되는 데까지 만들고, 그 요구가 되는지만 좁고 빠르게 검증해요(기본값). 검증하려고 임의로 가정한 상황은 막지 않고 적어 둬요. 지침은 체크리스트로 등록돼 매번 확인해요.", "Builds until the feature you asked for works and verifies narrowly and quickly whether it does (default). Situations assumed only for the verification are noted, not blocking. The guidelines are registered as a checklist and checked every time.") : "");
  const sm = sOn("segScout", "data-sm");
  put("vsTrackNote", sm === "on" ? T("구현·검증에 정찰을 더해 이번 변경이 영향을 줄 곳을 찾아요. 운용 방식과 상관없이 같은 값이에요.", "Adds recon to implement·verify to find where this change has impact. Same value in both modes.")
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

// [D-2026-12-19-vibe-rules 후속] 한 차례의 점검표 구성 — 브릿지 implementerRuleSets 와 같은 갈래(구현 확인 1회차 지적①: 칸에 같은 줄이 있으면 바이브 · 핵심 지침을 한 번만).
// lines=이 칸 규칙 줄(앞뒤 빈칸 뺀 원문 · normRules 와 같음) · ck=체크리스트 강제 · gate=이 차례에 칸을 넣는가(넣는 시점) · vbOn=바이브 체크 · vibeTxt=바이브 지침 글 · coreL=붙을 핵심 지침 글(안 붙으면 빈 배열).
export function sParts(lines: string[], ck: boolean, gate: boolean, vbOn: boolean, vibeTxt: string, coreL: string[]): { box: number; vibe: number; core: number } {
  const own = gate ? lines : [];
  const vibe = vbOn && gate && !!vibeTxt && !own.includes(vibeTxt) ? 1 : 0;
  const listed = ck ? own.concat(vibe ? [vibeTxt] : []) : [];
  return { box: ck ? own.length : 0, vibe: ck ? vibe : 0, core: coreL.filter((x) => !listed.includes(x)).length };
}

// [D-2026-12-19-vibe-rules 후속] 펼친 규칙 칸의 '매 차례 점검표' 줄(승인 시안) — 접힌 요약과 같은 화면 값으로 쓴다. p=보통 차례 구성(sParts) · pp=넣는 시점이 '플랜 모드'일 때
// 플랜 차례 구성(아니면 null) · injectOnly=체크리스트 강제를 꺼서 이 칸 규칙이 점검 줄 없이 들어가는가. 핵심 지침 설명 괄호는 처음 나올 때 한 번만 붙인다.
export function sCompose(p: { box: number; vibe: number; core: number }, pp: { box: number; vibe: number; core: number } | null, injectOnly: boolean): string {
  const seg = (q: { box: number; vibe: number; core: number }, note: boolean): string => {
    const a: string[] = [];
    if (q.box) a.push(T("이 칸 " + q.box + "줄", q.box + " from this box"));
    if (q.vibe) a.push(T("바이브코딩 추천 1줄", "1 vibe-coding recommended"));
    if (q.core) a.push(T("핵심 지침 " + q.core + "줄", q.core + " core guideline" + (q.core > 1 ? "s" : "")) + (note ? T("(검증 설정 '얼마나 넓게 볼까요'에서 핵심을 고르면 자동으로 붙음)", " (added automatically when 'Core' is chosen in How widely to look)") : ""));
    return a.join(" + ");
  };
  const n = p.box + p.vibe + p.core;
  let s = n ? T("매 차례 점검표 " + n + "줄 = ", "Checklist each turn: " + n + " line" + (n > 1 ? "s" : "") + " = ") + seg(p, true) : T("매 차례 점검표 없음", "No checklist each turn");
  if (pp && (pp.box || pp.vibe)) { const m = pp.box + pp.vibe + pp.core; s += T(" · 플랜 모드 때는 " + m + "줄 = ", " · in plan mode: " + m + " line" + (m > 1 ? "s" : "") + " = ") + seg(pp, !p.core); }
  if (injectOnly) s += T(" · 이 칸 규칙은 점검 줄 없이 넣기만 해요", " · this box's rules are injected without a check line");
  return s;
}

// 규칙과 수칙 5줄의 요약(접힌 채로 보이는 한 줄)
export function sRules(d: any): void {
  const put = (id: string, s: string) => { const e = $(id); if (e) e.textContent = s; };
  const n1 = sLines("cClaude"), ck1 = !!($("ckClaude") && $("ckClaude").checked), im = sOn("segInject", "data-im");
  // [D-2026-12-19-vibe-rules 후속] 화면이 실제 점검표를 다 말하지 않던 결함(사용자 지적 12-19)을 막는다 — 브릿지와 같은 갈래(sParts)로 센다:
  // 핵심 지침은 '얼마나 넓게 볼까요'가 핵심이고 '언제 검증할까요'가 꺼짐이 아닐 때 붙고(coreRulesFor), 칸에 같은 줄이 있으면 바이브 · 핵심 지침은 한 번만(구현 확인 1회차 지적①).
  // 글은 브릿지가 준 것만 쓴다(d.vibeText · d.coreImpl — 화면은 글을 짓지 않음).
  const ta1 = $("cClaude"), lines1: string[] = String((ta1 && ta1.value) || "").split(/\r?\n/).map((x: string) => x.trim()).filter(Boolean);
  const vibeTxt1 = d && d.vibeText ? T(d.vibeText.ko, d.vibeText.en) : "";
  const vp1 = sOn("segProfile", "data-vp"), vm1 = sOn("segVerify", "data-vm");
  const coreAll1: string[] = vp1 === "core" && !!vm1 && vm1 !== "off" && d && d.coreImpl ? ((T("ko", "en") === "en" ? d.coreImpl.en : d.coreImpl.ko) || []) : [];
  const vb1 = !!($("ckVibe") && $("ckVibe").checked) && !(vibeTxt1 && lines1.includes(vibeTxt1)); // [D-2026-12-19-vibe-rules] 바이브코딩 추천 규칙을 함께 넣는가(승인 시안: 줄 수 바로 뒤 · 칸에 같은 줄이 있으면 더 붙지 않음)
  const pN1 = sParts(lines1, ck1, im === "always", vb1, vibeTxt1, coreAll1), pP1 = im === "plan" ? sParts(lines1, ck1, true, vb1, vibeTxt1, coreAll1) : null;
  put("vsImplSum", (n1 ? T(n1 + "줄", n1 + " line" + (n1 > 1 ? "s" : "")) : T("비어 있음", "empty"))
    + (vb1 ? T(" + 바이브코딩 추천", " + vibe-coding recommended") : "")
    + (pN1.core ? T(" + 핵심 지침 " + pN1.core + "줄", " + " + pN1.core + " core guideline line" + (pN1.core > 1 ? "s" : "")) : "")
    + " · " + (ck1 ? T("답마다 준수 표시", "per-reply compliance check") : T("준수 표시 안 함", "no compliance check"))
    + " · " + (im === "always" ? T("항상 넣음", "always injected") : im === "plan" ? T("플랜 모드 때만", "plan mode only") : im === "off" ? T("안 넣음", "not injected") : "–"));
  put("ckCompose", sCompose(pN1, pP1, !ck1 && im !== "off" && (lines1.length > 0 || vb1)));
  const n2 = sLines("cCodex"), ck2 = !!($("ckCodex") && $("ckCodex").checked);
  put("vsCodexSum", n2 ? T(n2 + "줄", n2 + " line" + (n2 > 1 ? "s" : "")) + (ck2 ? T(" · 검증 답에 준수 표시", " · compliance check in answers") : "") + T(" · 검증 때마다 붙어요", " · attached to every verification")
    : T("비어 있음 · 기본 검증 원칙만 붙어요", "empty · only the baseline verification principles"));
  const rf = d && d.rulesFlow;
  const core = rf && rf.core, arch = rf && rf.archive;
  const pn = rulePendingOf(d).n; // [2026-11-22] 제안 대기=후보 상자와 같은 판단 대기 수(개요 '정할 것'과 같은 함수 · 정리 담당만 세던 rulesFlow.proposals.pending 대신)
  put("vsRbSum", !rf ? "–" : !core || core.st !== "ok" ? T("승인된 수칙서 없음", "no approved rulebook") + (pn ? T(" · 제안 대기 " + pn, " · " + pn + " pending") : "")
    : T("항상 적용 ", "always ") + (core.count && Number.isFinite(core.count.total) ? core.count.total : "?") + T(" · 관련될 때 ", " · when relevant ") + (arch && Number.isFinite(arch.count) ? arch.count : 0) + T(" · 제안 대기 ", " · pending ") + pn);
  const sm = sOn("segScout", "data-sm");
  const stop = !!(d && d.mapPrep); // 지도 준비 멈춤 — 접혀 있어도 요약 줄에서 보이게(할 일 색)
  put("vsMapSum", (stop ? T("지도 준비 멈춤 — 펼쳐서 다시 시도 · ", "map preparation stopped — expand to retry · ") : "")
    + (sm === "on" ? T("의미 보강 · 자동 보강 다시 시도", "enrichment · auto-enrich retry") : T("3트랙일 때만 써요", "used in 3-track only"))); // [정찰 탭 2026-11-15 · UI-REDESIGN §6-1] 정찰 담당은 '정찰도 함께 돌릴까요' 줄 아래로 옮김
  const ms = $("vsMapSum"); if (ms && ms.classList) ms.classList.toggle("act", stop);
}

// [지도 준비 멈춤 — 2026-11-08 실사고] 지도 담당 줄 맨 위 — 자동 지도 준비가 사람 손 없이는 다시 돌지 않으면 무엇이 멈췄고 그 결과가 무엇인지,
// 그리고 수동 복구와 같은 '다시 시도' 버튼. 상태 이름은 브릿지 판정(bootstrapRunStop)의 것 · 버튼은 보이던 프로젝트·언어 칸·저장소를 함께 보낸다.
export function sMapPrep(d: any): void {
  const box = $("mapPrepLine"); if (!box) return;
  const mp = d && d.mapPrep;
  if (!mp) { box.style.display = "none"; box.replaceChildren(); return; }
  const when = (() => { const t = new Date(mp.since || ""); return isNaN(t.getTime()) ? "" : (t.getMonth() + 1) + "/" + t.getDate() + " " + String(t.getHours()).padStart(2, "0") + ":" + String(t.getMinutes()).padStart(2, "0"); })();
  const what = mp.state === "bootstrap-failed" ? T("지도 준비가 실패로 멈췄어요", "Map preparation stopped on a failure")
    : mp.state === "bootstrap-blocked" ? T("지도 파일 형식 문제로 지도 준비가 멈췄어요", "Map preparation stopped on a map file format problem")
    : mp.state === "state-lock-blocked" ? T("지도 준비 잠금이 남아 멈췄어요", "Map preparation stopped on a leftover lock")
    : T("지도 준비 상태 기록을 읽지 못해 멈췄어요", "Map preparation stopped — its state record could not be read");
  box.replaceChildren();
  const head = el("div", "mphead", what + (when ? T(" (" + when + "부터)", " (since " + when + ")") : ""));
  const why = el("div", "mpwhy", T("그동안 자동 보강은 새 지도를 받지 못해 돌지 않아요 — 코드를 고쳐도 지도에 반영되지 않아요.", "Meanwhile auto-enrichment gets no new map and does not run — code changes are not reflected in the map."));
  box.appendChild(head); box.appendChild(why);
  if (mp.error) box.appendChild(el("div", "mperr", T("기록된 사유: ", "Recorded reason: ") + mp.error));
  const b = el("button", null, T("지도 준비 다시 시도", "Retry map preparation"));
  b.type = "button";
  b.title = T("명령줄 수동 복구(scope-map … bootstrap)와 같은 명령을 실행해요 — 외부 호출 없음. 끝나면 결과나 다음 할 일을 알림으로 보여 줘요.", "Runs the same command as the manual CLI recovery (scope-map … bootstrap) — no external calls. Shows the result or the next step as a notification.");
  b.addEventListener("click", () => { b.disabled = true; vscode.postMessage({ type: "mapPrepRetry", ws: mp.ws, lang: mp.slot, repo: mp.repo }); });
  box.appendChild(b);
  box.style.display = "";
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
  sMapPrep(d);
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

const WEBVIEW_FNS = [sOn, sLines, sCodexCard, sCap, sCard, sParts, sCompose, sRules, sMapPrep, sSaveBar, renderSetupV2, bindSetupOnce];
export function setupScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }

declare function cardDirtyNow(): boolean;
declare const cardM: any;
declare const vscode: any;

// ── 검증 설정 CSS(테마 규칙 뒤에 붙어 앞 규칙을 덮는다) ──
export function uiSetupCss(): string {
  return `
  /* ── 검증 설정(src/ui-setup.ts) ── */
  .vshead{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 32px;margin:4px 0 22px}
  .vshead h1{margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.01em;color:var(--u-fg)}
  .vshead .vssub{margin:6px 0 0;color:var(--u-fg2)}
  #tab-setup .setup-modes{margin:0}
  /* 지도 준비 멈춤(sMapPrep) — 할 일 색 띠 · 요약 줄도 할 일 색 */
  #vsMapSum.act{color:var(--u-act)}
  .mpline{margin:2px 0 10px;padding:10px 12px;border:1px solid var(--u-act-line,var(--u-line));border-left:3px solid var(--u-act);border-radius:6px;background:var(--u-act-bg,transparent)}
  .mpline .mphead{font-weight:600;color:var(--u-act)}
  .mpline .mpwhy{margin:4px 0 0;color:var(--u-fg)}
  .mpline .mperr{margin:4px 0 0;color:var(--u-fg2);font-size:12px;overflow-wrap:anywhere}
  .mpline button{margin-top:8px}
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
  .vsscout{flex:1 1 100%;min-width:0;margin:-4px 0 0}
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
