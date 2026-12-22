// ── 처음 설정(시작 안내) — 사용자 승인 2026-11-08: 시안 A·B · 개요 맨 위에만 · 3트랙 의미 보강 자동 실행 동의는 꼭 할 단계(3트랙 기본 흐름) ──
// 판정은 obModel 한 곳(순수 함수 · 시험 대상) — 상자 · 개요 제목 · 메뉴 숫자가 같은 판정을 쓴다.
// 기본 묶음(①~④)의 조건과 문구는 옛 화면 코드에서 그대로 옮겼다(기존 시험이 문구를 확인). 3트랙 묶음은 새로 — 지도 · 정찰 담당 · 의미 보강 담당.
// 웹뷰 함수(fn.toString() 으로 주입) — 모듈 상수를 쓰지 않는다.
declare function T(ko: string, en: string): string;
declare function $(id: string): any;
declare function scoutName(k: string): string;

// 한 단계: id(화면 칸) · done · prog(진행 중 — 끝난 것으로 세지 않음) · label(무엇) · head(상태 한마디 — 할 일이면 할 일 색) · rest(설명) · where(옅은 보조) · act(버튼)
export function obModel(d: any): any {
  const cc = !!(d && d.contract && d.contract.harnessMode === "codex-codex");
  const lsi = (d && d.linkedSessionInfo) || null; // 연결 세션의 실제 상태 — 기록만 보고 '연결됨'이라 하지 않는다(2026-11-03)
  const lsiMissing = !!(d && d.linkedId && lsi && lsi.found === false);
  const lsiLast = lsi && lsi.found && lsi.lastUsedTs ? new Date(lsi.lastUsedTs).toLocaleDateString() : "";
  const codexReady = !!(d && d.codexReady);
  const linked = !!(d && d.linkedId) && !lsiMissing && (!cc || (!!d.implementerId && d.implementerId !== d.linkedId));
  const hookReady = !cc || !!(d && d.codexHookReady);
  const vmEff = d && d.contract ? (cc ? d.contract.codexVerifyMode : d.contract.verifyMode) : null; // 현재 운용 모드의 실효 스위치
  const vOn = !!(vmEff && vmEff !== "off");
  const basic: any[] = [];
  // ob1 은 참고 단계(optional) — 실행 파일 경로를 못 찾아도 브릿지가 PATH 의 codex 로 시도하므로 옛 완료 조건(linked && vOn && hookReady)에 없었다.
  // 표시는 하되 끝남·남은 설정 수에 세지 않고 할 일 색도 쓰지 않는다(Codex 1회차 지적 f-cf4e5d6b — PATH 사용자가 영구 미완료가 되던 문제)
  basic.push({ id: "ob1", done: codexReady, optional: true, label: T("Codex 실행 파일", "Codex executable"),
    head: codexReady ? T("Codex 준비됨", "Codex ready") : T("Codex 경로 미고정 — PATH의 codex로 시도", "Codex path not pinned — trying codex on PATH"),
    where: codexReady ? "" : T("openai.chatgpt 확장이 있으면 보통 자동 · standalone CLI면 PATH로 동작(안 뜨면 codexBridge.codexPath 지정)", "usually automatic with the openai.chatgpt extension · standalone CLI works via PATH (set codexBridge.codexPath if not detected)"),
    act: codexReady ? null : { cmd: "openSettings", btn: T("설정 ›", "Settings ›") } });
  basic.push({ id: "ob2", done: linked, label: T("Codex 검증 세션", "Codex verifier session"),
    head: linked ? T("Codex 세션 연결됨", "Codex session linked") + (lsiLast ? T(" · 마지막 사용 ", " · last used ") + lsiLast : "")
      : (lsiMissing ? T("연결된 Codex 세션의 대화 파일을 찾을 수 없음", "The linked Codex session's conversation file was not found") : T("Codex 세션 미연결", "No Codex session linked")),
    where: linked ? "" : (lsiMissing ? T("다른 세션 다시 연결", "link another session") : T("연결할 세션 고르기", "pick a session to link")),
    act: linked ? null : { go: "cands", btn: T("세션·연결 ›", "Sessions ›") } });
  basic.push({ id: "ob3", done: vOn, label: T("검증 켜기", "Turn on verification"),
    head: vOn ? T("검증 켜짐 (", "verify on (") + (vmEff || "off") + ")" : T("검증 꺼짐", "verify off"),
    where: vOn ? "" : T("검증 모드 켜고 저장", "turn on a verify mode and save"),
    act: vOn ? null : { go: "segVerify", btn: T("검증 설정 ›", "Verify setup ›") } });
  if (cc) {
    const pending = d.codexHookReason === "hook-pending";
    basic.push({ id: "ob4", done: hookReady, label: T("Codex 강제 훅", "Codex enforcement hook"),
      head: hookReady ? T("현재 구현 세션에서 Codex 강제 훅 확인됨", "Codex enforcement hook confirmed in the current implementer session")
        : (d.codexHookChecking ? T("Codex 강제 훅 확인 중(최대 90초) — 끝나기 전엔 모든 턴 검증이 보장되지 않음 · 기다린 뒤 질문을 시작하세요", "Checking the Codex enforcement hook (up to 90 s) — verify-every-turn is not guaranteed until it finishes · wait before starting a prompt")
          : (pending ? T("Codex 강제 훅 설치됨 — 확인 전 · ", "Codex enforcement hook installed — not checked yet · ") + String(d.codexHookNote ? T(d.codexHookNote.ko, d.codexHookNote.en) : T("설치 뒤 아직 Codex 구현 차례 없음 · 첫 대화 시작·재개나 질문 때 자동 확인", "no implementer turn since install · checked automatically on the first conversation start, resume or prompt")).replace(/[<>&]/g, "")
            : T("Codex 강제 훅 미확인 — 이 상태에선 모든 턴 검증이 강제되지 않음", "Codex enforcement hook not confirmed — verify-every-turn is not enforced"))),
      where: (hookReady || pending) ? "" : T("Codex 훅 설치·훅 전부 신뢰·창 리로드 → 사용할 대화 시작·재개 시 자동 고정", "install the Codex hooks, trust all of them, reload the window → starting or resuming a conversation auto-pins it"),
      prog: !hookReady && !!d.codexHookChecking,
      act: (hookReady || pending) ? null : { cmd: "installCodexHooks", btn: T("훅 설치 ›", "Install hooks ›") } });
  }
  // 3트랙 — 켜져 있을 때만 단계로 센다(꺼져 있으면 '선택' 안내 한 줄)
  const scoutOn = !!(d && d.contract && d.contract.scoutMode === "on");
  const scout: any[] = [];
  if (scoutOn) {
    const ms = d.mapSetup || null; // 지도 만들기 동의·만드는 중(확장이 지도 준비 상태에서 읽음)
    const src = d.mapCurrent ? d.mapCurrent.source : "none";
    const has = src === "v2" || src === "legacy";
    const mapAct = ms ? { msg: "mapConsentAsk", ws: ms.ws, lang: ms.slot, repo: ms.repo } : { go: "vsMapFold" };
    scout.push(has ? { id: "ob5", done: true, label: T("프로젝트 지도", "Project map"), head: T("있어요", "Ready"), act: null }
      : src === "blocked" || src === "error" ? { id: "ob5", done: false, label: T("프로젝트 지도", "Project map"), head: T("지도를 읽지 못해요", "The map cannot be read"), rest: T("프로젝트 지도 담당 칸에서 상태와 다시 시도를 봐요", "see the status and retry under Project map roles"), act: { go: "vsMapFold", btn: T("프로젝트 지도 담당 ›", "Project map roles ›") } }
      : ms && ms.building ? { id: "ob5", done: false, prog: true, label: T("프로젝트 지도", "Project map"), head: T("만드는 중이에요", "Being created"), rest: T("이 PC 안에서 파일 구조를 훑어 만들어요 — 끝나면 스스로 바뀌어요", "built locally from the file structure — this updates by itself"), act: null }
      : ms && !ms.consented ? { id: "ob5", done: false, label: T("프로젝트 지도", "Project map"), head: T("아직 없어요", "Not created yet"), rest: T("지도 자동 생성에 동의하면 바로 만들어요(이 PC 안에서만 · 외부 전송 없음)", "agree to automatic map creation and it is built right away (on this PC only · nothing sent out)"), act: { ...mapAct, btn: T("동의하고 만들기", "Agree & create") } }
      : ms && ms.draft ? { id: "ob5", done: false, label: T("프로젝트 지도", "Project map"), head: T("지도 초안은 만들어졌는데 아직 쓰지 못하고 있어요", "The map draft exists but cannot be used yet"), rest: T("까닭: " + ms.draft.ko, "why: " + ms.draft.en), act: { go: "vsMapFold", btn: T("프로젝트 지도 담당 ›", "Project map roles ›") } }
      : { id: "ob5", done: false, label: T("프로젝트 지도", "Project map"), head: T("아직 없어요", "Not created yet"), rest: T("지금 만들 수 있어요(이 PC 안에서만 · 외부 전송 없음)", "it can be created now (on this PC only · nothing sent out)"), act: { ...mapAct, btn: T("지금 만들기", "Create now") } });
    const nm = (k: string) => (typeof scoutName === "function" ? scoutName(k) : k);
    const sa = d.scoutArm || null;
    if (!sa) scout.push({ id: "ob6", done: true, label: T("정찰 담당", "Scout"), head: nm("self"), act: null });
    else if (sa.raw && sa.raw !== sa.eff) {
      const noKey = sa.raw === "deepseek" && !sa.hasKey;
      scout.push({ id: "ob6", done: false, label: T("정찰 담당", "Scout"),
        head: noKey ? T(nm("deepseek") + " 키가 없어요", nm("deepseek") + " has no key") : T(nm(sa.raw) + " 준비가 안 됐어요", nm(sa.raw) + " is not ready"),
        rest: T("지금은 " + nm(sa.eff) + "이 대신 맡고 있어요", "for now " + nm(sa.eff) + " stands in"),
        act: noKey ? { go: "dsKey", btn: T("키 등록 ›", "Add key ›") } : { go: "scoutArmRow", btn: T("정찰 담당 ›", "Scout ›") } });
    } else if (sa.ready === false) scout.push({ id: "ob6", done: false, label: T("정찰 담당", "Scout"), head: T(nm(sa.eff) + " 준비 점검이 필요해요", nm(sa.eff) + " needs a readiness check"), rest: "", act: { go: "scoutArmRow", btn: T("정찰 담당 ›", "Scout ›") } });
    else scout.push({ id: "ob6", done: true, label: T("정찰 담당", "Scout"), head: nm(sa.eff), act: null });
    const mode = d.mapMode && d.mapMode.mode ? String(d.mapMode.mode) : "self";
    const mName = mode === "economy" ? T("경제형(DeepSeek)", "Economy (DeepSeek)") : mode === "precision" ? T("정밀형(Codex)", "Precision (Codex)") : mode === "auto" ? T("자동형(DeepSeek+Codex)", "Auto (DeepSeek+Codex)") : T("기본(Claude)", "Default (Claude)");
    const en = d.enrich || null;
    const consented = !!en && (mode === "self" ? !!en.selfAuto : en.paidMode === mode); // 실행기와 같은 동의 판정(map-enrich: self=selfAuto · 그 밖=paidMode 같음)
    const rd = d.mapReadiness && d.mapReadiness[mode];
    const ready = mode === "self" || !!(rd && rd.ok); // 기본(Claude)은 준비 미달로 멈추지 않는다(실행기에 self 준비 보류 없음)
    scout.push(consented && ready ? { id: "ob7", done: true, label: T("의미 보강 담당", "Enrichment"), head: mName + T(" · 자동으로 보강돼요", " · enriches automatically"), act: null }
      : { id: "ob7", done: false, label: T("의미 보강 담당", "Enrichment"),
        head: mName + (consented ? T(" · 담당 준비 점검 전", " · readiness not checked") : T(" · 자동 실행 동의 없음", " · no consent to run automatically")),
        rest: consented ? T("담당 준비 점검을 통과하면 지도가 코드를 따라 보강돼요", "once the readiness check passes, the map follows the code") : T("동의하면 지도가 코드를 따라 자동으로 보강돼요", "agree and the map follows the code automatically"),
        act: { go: "mapModeRow", btn: T("프로젝트 지도 담당 ›", "Project map roles ›") } });
  }
  const all = basic.concat(scout).filter((s) => !s.optional); // 참고 단계는 세지 않음
  const done = all.filter((s) => s.done).length;
  return { cc, scoutOn, basic, scout, done, total: all.length, remaining: all.length - done, allDone: done === all.length, linked, lsiLast };
}

// 상자 그리기 — 끝나고 닫았으면 상자 전체를 숨긴다(다시 보기는 설정 → 화면의 '시작하기 다시 보기')
export function renderOnboardV2(d: any): void {
  const ob = $("onboard"); if (!ob) return;
  const m = obModel(d);
  const esc = (s: any) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const show = (id: string, on: boolean) => { const e = $(id); if (e) e.style.display = on ? "" : "none"; };
  const dismissed = !!(d && d.onboardDismissed);
  if (m.allDone && dismissed) { ob.className = "onboard"; ob.style.display = "none"; show("obReopen", false); show("obMain", false); return; }
  ob.style.display = "";
  show("obReopen", false); show("obMain", true);
  ob.className = "onboard " + (m.allDone ? "complete" : "incomplete");
  const tt = $("obTitle"); if (tt) tt.textContent = m.allDone ? T("준비 끝 ✓", "All set ✓") : T("처음 설정", "Getting started");
  const ld = $("obLead"); if (ld) ld.textContent = m.allDone ? "" : (m.scoutOn ? T("이 프로젝트에서 자동 검증·지도 보강이 돌려면 아래가 필요해요. 끝나면 이 상자는 사라져요.", "Automatic verification and map enrichment need the steps below. This box goes away when they are done.") : T("이 프로젝트에서 자동 검증이 돌려면 아래가 필요해요. 끝나면 이 상자는 사라져요.", "Automatic verification needs the steps below. This box goes away when they are done."));
  const bar = $("obBar"); if (bar) bar.style.width = (m.total ? Math.round(m.done / m.total * 100) : 0) + "%";
  const ct = $("obCount"); if (ct) ct.textContent = T(m.total + "개 중 " + m.done + "개 끝남", m.done + " of " + m.total + " done");
  show("obProg", !m.allDone);
  show("obClose", m.allDone);
  show("obSteps", !m.allDone);
  show("obDone", m.allDone);
  const dn = $("obDone"); if (dn) dn.textContent = T("준비 끝 ✓ — 이제 매 턴 자동으로 검증됩니다.", "All set ✓ — every turn is now verified automatically.") + ((m.allDone && d.linkedId) ? T(" · 연결된 세션 ", " · linked session ") + String(d.linkedId).slice(0, 8) + (m.lsiLast ? T(" · 마지막 사용 ", " · last used ") + m.lsiLast : "") : "");
  if (m.allDone) return;
  const ICON_DONE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
  const ICON_TODO = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/></svg>';
  const ICON_PROG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke-dasharray="3 2.4"/></svg>';
  const row = (s: any) => {
    const e = $(s.id); if (!e) return;
    e.style.display = "";
    e.className = "obstep " + (s.done ? "done" : s.prog ? "prog" : s.optional ? "info" : "todo");
    let b = "";
    if (!s.done && s.act) {
      const a = s.act;
      const attrs = a.go ? ' data-go="' + esc(a.go) + '"' : a.cmd ? ' data-cmd="' + esc(a.cmd) + '"' : a.msg ? ' data-msg="' + esc(a.msg) + '"' + (a.ws ? ' data-ws="' + esc(a.ws) + '"' : "") + (a.lang ? ' data-lang="' + esc(a.lang) + '"' : "") + (a.repo ? ' data-repo="' + esc(a.repo) + '"' : "") : "";
      b = '<button type="button" class="obgo secondary"' + attrs + ">" + esc(a.btn || T("이동 ›", "Go ›")) + "</button>";
    }
    e.innerHTML = '<span class="k">' + (s.done ? ICON_DONE : s.prog ? ICON_PROG : ICON_TODO) + '</span><span class="pl">' + esc(s.label) + '</span><span class="ps"><span class="hd">' + esc(s.head) + "</span>"
      + (s.rest ? " — " + esc(s.rest) : "") + (s.where ? ' <span class="where">— ' + esc(s.where) + "</span>" : "") + "</span>" + (b || "<span></span>");
  };
  m.basic.forEach(row);
  if (!m.cc) show("ob4", false);
  const tag = $("obG2Tag"); if (tag) tag.textContent = m.scoutOn ? T("켜져 있음", "on") : T("꺼져 있음 · 선택", "off · optional");
  ["ob5", "ob6", "ob7"].forEach((id) => show(id, m.scoutOn));
  if (m.scoutOn) m.scout.forEach(row);
  show("obOpt", !m.scoutOn);
}

const WEBVIEW_FNS = [obModel, renderOnboardV2];
export function onboardScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }

// 개요 '이 프로젝트' 줄과 같은 틀(테두리 상자 · 줄 · 할 일 색) — 깜빡임 없음
export function uiOnboardCss(): string {
  return `
  /* ── 처음 설정(src/ui-onboard.ts) ── */
  .onboard{margin:0 0 28px}
  .onboard > #obMain{border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);overflow:hidden}
  .onboard.complete > #obMain{border-color:var(--u-line)}
  .obhead{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 24px;padding:14px 16px 12px}
  .onboard.incomplete .obhead{border-bottom:1px solid var(--u-line)}
  #obTitle{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--u-fg)}
  #obLead{margin:2px 0 0;font-size:13px;color:var(--u-fg2)}
  #obLead:empty{display:none}
  .obprog{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--u-fg2);white-space:nowrap}
  .obprog .pbar i{background:var(--u-prog)}
  .obclose{height:28px;padding:0 12px;font-size:12px}
  .obgroup{display:flex;align-items:center;gap:8px;padding:12px 16px 4px;font-size:12px;color:var(--u-fg2);border-top:1px solid var(--u-line)}
  .obgroup:first-child{border-top:0}
  .obgroup .tag{font-size:11px;padding:0 6px;border-radius:9px;box-shadow:inset 0 0 0 1px var(--u-line2);color:var(--u-fg2)}
  .obstep{display:grid;grid-template-columns:18px 132px minmax(0,1fr) auto;gap:12px;align-items:center;min-height:40px;padding:4px 16px;font-size:13px}
  .obstep .k{display:inline-flex;color:var(--u-fg3)}
  .obstep.todo .k{color:var(--u-act)}
  .obstep.prog .k{color:var(--u-prog)}
  .obstep.done .k{color:var(--u-fg2)}
  .obstep.info .k{color:var(--u-fg3)}
  .obstep.info .ps .hd{color:var(--u-fg2)}
  .obstep .pl{font-weight:500;color:var(--u-fg)}
  .obstep.done .pl,.obstep.done .ps{color:var(--u-fg2);font-weight:400}
  .obstep .ps{min-width:0;color:var(--u-fg);overflow-wrap:anywhere}
  .obstep.todo .ps .hd{color:var(--u-act);font-weight:500}
  .obstep.prog .ps .hd{color:var(--u-prog);font-weight:500}
  .obstep .where{color:var(--u-fg2);font-size:12px}
  .obgo{height:28px;padding:0 12px;font-size:12px;white-space:nowrap}
  .obopt{padding:4px 16px 12px;font-size:12px;color:var(--u-fg2)}
  .obdone{padding:0 16px 14px;font-size:13px;color:var(--u-fg2)}
  @media (max-width:700px){ .obstep{grid-template-columns:18px minmax(0,1fr);row-gap:4px} .obstep .ps{grid-column:2} .obstep .obgo{grid-column:2;justify-self:start} }
  `;
}
