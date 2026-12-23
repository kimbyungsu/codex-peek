// ── 실시간 검증 화면 — 설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 4, 목업 Verify ──
// 맨 위 상태 → 단계 표시 → 담당 칸 → 회차별 결과(회차를 누르면 그 회차 지적) → 전체 대화·기술 정보 → 기록 6줄.
// 아래 함수들은 웹뷰 안에서 돈다: extension.ts 가 함수 원문(verifyScript)을 웹뷰 스크립트에 그대로 넣는다.
// 그래서 웹뷰 전역(T·el·$·document·vscode)과 개요 함수(uiAgo·uiGoTab·uiVerdictChip·liveRunning)와 서로만 부른다.
// 이 파일의 다른 값(상수·가져온 값)은 참조하지 않는다. 시험은 같은 전역을 흉내 내 직접 부른다.

declare function T(ko: string, en: string): string;
declare function el(tag: string, cls?: string | null, text?: string | null): any;
declare function $(id: string): any;
declare function uiAgo(ts: number): string;
declare function uiGoTab(tab: string, sel?: string): void;
declare function uiVerdictChip(v: string | null): any;
declare function liveRunning(live: any): boolean;
declare const document: any;
declare const vscode: any;
declare const MutationObserver: any;

// ── 웹뷰 함수(원문 그대로 웹뷰에 들어감) ──

export function vDur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 1) return T(r + "초", r + "s");
  return r ? T(m + "분 " + r + "초", m + "m " + r + "s") : T(m + "분", m + "m");
}

export function vCapOf(d: any, lr: any): number | null {
  if (lr && lr.cap !== null && lr.cap !== undefined) return Number(lr.cap);
  const cc = !!(d.contract && d.contract.harnessMode === "codex-codex");
  const c = d.contract ? Number(cc ? d.contract.codexVerifyBudget : d.contract.verifyBudget) : NaN;
  return Number.isFinite(c) && c >= 0 ? c : null;
}

// 맨 위 상태 — 지금 일이 도는 단계면 그 단계를, 아니면 그 상태 그대로(진행 표시는 검증 꺼짐 설정보다 먼저)
export function vHeadline(d: any, live: any, lr: any): void {
  const h = $("vHeadline"), s = $("lsStage"), dot = $("vDot"); if (!h || !s) return;
  const cc = !!(d.contract && d.contract.harnessMode === "codex-codex");
  const vm = (d.contract && (cc ? d.contract.codexVerifyMode : d.contract.verifyMode)) || "off";
  const run = liveRunning(live);
  const cap = vCapOf(d, lr);
  const rn = lr && lr.running ? lr.running.round : live && live.round > 0 ? live.round : 0;
  const rnd = rn > 0 ? T("회차 ", "round ") + rn + (cap !== null && cap >= 1 ? "/" + cap + (rn === cap ? T(" · 마지막 회차", " · last round") : "") : cap === 0 ? T(" · 상한 없음", " · no cap") : "") : "";
  let head: string, tone = "";
  let sub = "", since: number | null = null, tail = "";
  if (run) {
    tone = "prog";
    if (live.key === "claude") head = cc ? T("Codex 구현 담당이 작업하고 있어요", "The Codex implementer is working") : T("구현 담당이 작업하고 있어요", "The implementer is working");
    else if (live.key === "selecting") head = T("검증을 준비하고 있어요", "Preparing verification");
    else if (live.key === "rejudge") head = T("검증 답을 반영하고 있어요", "Applying the verification answer");
    else head = T("Codex가 검증하고 있어요", "Codex is verifying");
    sub = live.key === "selecting" ? T("이번 일에 맞는 보관 수칙을 고르는 중", "Choosing the archived rules that fit this work") : rnd;
    if ((live.key === "codex-req" || live.key === "codex-gen") && lr && lr.running && lr.running.startedAt) {
      since = lr.running.startedAt;
      if (lr.typicalMs) tail = T(" · 보통 " + vDur(lr.typicalMs) + "쯤 걸려요", " · usually about " + vDur(lr.typicalMs));
    }
  } else if (live) {
    tone = live.key === "incomplete" ? "bad" : "act";
    head = live.key === "held" ? T("검증 상한에 닿아 사용자 판단을 기다려요", "Reached the verification cap — waiting for your decision")
      : live.key === "cap-settled" ? T("검증 상한에 닿아 자동 정리로 마쳤어요(통과 아님)", "Reached the verification cap — wrapped up automatically (not a pass)")
      : live.key === "incomplete" ? T("검증이 끝나지 않았어요(검증 미완)", "Verification did not complete (unverified)")
      : String(live.label || live.key);
    sub = rnd;
  } else if (vm === "off") {
    head = T("검증이 꺼져 있어요", "Verification is off");
    sub = T("검증 설정에서 켤 수 있어요. 아래 기록은 지난 검증 것이에요.", "You can turn it on in Verify settings. The records below are from past verifications.");
  } else {
    head = T("지금 진행 중인 검증이 없어요", "No verification is running");
    const rows = d.recentVerifs && Array.isArray(d.recentVerifs.rows) ? d.recentVerifs.rows : [];
    const lastR = rows[rows.length - 1];
    if (!lastR) sub = T("아직 이 폴더의 검증 기록이 없어요.", "No verification in this folder yet.");
    else { const ago = uiAgo(lastR.ts); sub = T(ago === "방금" ? "마지막 검증은 방금 끝났어요." : "마지막 검증은 " + ago + "에 끝났어요.", "The last verification finished " + ago + "."); }
  }
  h.textContent = head;
  if (dot) dot.className = "vdot" + (tone ? " " + tone : "") + (run ? " pulse" : "");
  s.className = "vsub";
  s.__v = { sub, since, tail }; // 경과 시간은 1초마다 다시 쓴다(vTick)
  vTick();
}

export function vTick(): void {
  const s = $("lsStage"); if (!s || !s.__v) return;
  const v = s.__v;
  const el9 = v.since ? T(vDur(Date.now() - v.since) + "째", vDur(Date.now() - v.since) + " so far") : "";
  s.textContent = [v.sub, el9].filter(Boolean).join(" · ") + (v.tail || "");
}

// 단계 표시 — 구현 작업 → 수칙 고르기 → Codex 검증 → 답 반영. 지금 단계만 파란색, 지난 단계는 확인 표시
export function vSteps(d: any, live: any, lr: any): void {
  const cc = !!(d.contract && d.contract.harnessMode === "codex-codex");
  const run = liveRunning(live);
  const cur = !run ? -1 : live.key === "claude" ? 0 : live.key === "selecting" ? 1 : live.key === "rejudge" ? 3 : 2;
  const sel = lr && lr.running && lr.running.selected !== null && lr.running.selected !== undefined ? lr.running.selected : null;
  const vf = lr && lr.verifier ? lr.verifier.model + (lr.verifier.effort ? " · " + lr.verifier.effort : "") : "";
  const steps = [
    { id: "lsClaude", lbl: cc ? T("Codex 구현", "Codex implements") : T("Claude 작업", "Claude works"), sub: T("파일 수정 · 검증 요청", "edits files · asks to verify") },
    { id: "vStepSel", lbl: T("수칙 고르기", "Pick rules"), sub: sel !== null ? T("보관 수칙 " + sel + "건 함께 보냄", sel + " archived rule(s) sent along") : cur === 1 ? T("보관 수칙 고르는 중", "choosing archived rules") : T("이번 일에 맞는 보관 수칙", "archived rules that fit the work") },
    { id: "lsCodex", lbl: T("Codex 검증", "Codex verifies"), sub: vf || T("검증 모델", "verifier model") },
    { id: "lsArrow", lbl: T("답 반영", "Apply the answer"), sub: T("수정 또는 근거로 반박", "fix, or rebut with evidence") },
  ];
  steps.forEach((st, i) => {
    const li = $(st.id); if (!li) return;
    li.className = "vstep" + (cur < 0 ? "" : i < cur ? " done" : i === cur ? " cur" : "");
    if (i === cur) li.setAttribute("aria-current", "step"); else li.setAttribute("aria-current", "false");
    const k = li.__k || (li.__k = { lbl: li.querySelector(".vsl"), sub: li.querySelector(".vss") });
    if (k.lbl) k.lbl.textContent = st.lbl;
    if (k.sub) k.sub.textContent = st.sub;
  });
}

// 담당 칸 아래 한 줄 — 작업 폴더 전체 경로 · 연결 세션 주제 · 전체 번호(검증 모드는 상단 칩에 있다)
export function vStatusLine(d: any, linked: boolean): void {
  const st = $("status"); if (!st) return;
  st.replaceChildren();
  if (!d.workspace) { st.appendChild(el("span", "muted", T("열린 폴더가 없어요", "No folder open"))); return; }
  st.appendChild(el("span", null, T("작업 폴더 ", "Folder ")));
  st.appendChild(el("span", "wschip", d.workspace));
  if (linked) {
    st.appendChild(el("span", null, T(" · 연결 세션 주제 “", " · linked session topic “") + (d.linkedSnippet || T("미상", "unknown")) + "” · "));
    st.appendChild(el("span", "id", d.linkedId));
  } else {
    st.appendChild(el("span", "muted", T(" · 아직 연결된 검증 세션이 없어요 — 세션·연결 메뉴에서 연결해요", " · no verify session linked yet — link one under Sessions")));
  }
  const lid = $("vLinkId"); if (lid) lid.textContent = linked && d.linkedId ? "· " + String(d.linkedId).slice(0, 8) + "…" : "";
}

export function vRoundLabel(r: any, cap: number | null): string {
  if (r.status === "running") return T("진행 중", "running") + (cap !== null && cap >= 1 && r.no === cap ? T(" · 마지막", " · last") : "");
  if (r.status === "run-failed") return T("실행 실패", "run failed");
  if (r.status === "no-record") return T("기록 없음", "no record");
  if (r.status === "empty") return "—";
  if (r.listBroken) return T("목록 판독 불가", "list unreadable"); // 지적 수를 모른다 — '지적 없음'으로 말하지 않음
  if (r.blockers > 0 && !r.tagsUncertain) return T("막음 " + r.blockers, r.blockers + " blocking");
  if (r.findings > 0) return T("지적 " + r.findings, r.findings + " finding" + (r.findings > 1 ? "s" : ""));
  return T("지적 없음", "no findings");
}

export function vTagLabel(tag: string): string {
  const m: Record<string, string[]> = { "blocker": ["막음", "blocking"], "주의": ["주의", "caution"], "보완": ["보완", "notes"], "백로그": ["백로그", "backlog"], "범위확장": ["범위 확장", "scope"], "막음 아님": ["막음 아님", "not blocking"] };
  const x = m[tag]; return x ? T(x[0], x[1]) : (tag || T("등급 모름", "unknown"));
}

export function vStateLabel(st: string): string {
  const m: Record<string, string[]> = { "fix-fact": ["고침", "fixed"], "fix-gap": ["고침(보강)", "fixed (enrichment)"], "rebut": ["반박", "rebutted"], "park": ["보관함으로", "parked"], "escalate": ["사용자 결정으로", "to your decision"] };
  const x = m[st]; return x ? T(x[0], x[1]) : "";
}

// 횟수 기준 한 줄(D-2026-12-15-live-count-basis) — 지금 횟수가 어느 말의 것인지, 새 말로 다시 세기 시작했는지를 화면이 스스로 말한다
// 검증이 도는지는 화면 맨 위와 같은 단계(live)로 판단한다 — 작업 번호 없이 직접 돌린 검증은 작업 기록(lr.running)에 없다
export function vBasisText(lr: any, live: any): string {
  const b = lr && lr.basis; if (!b || !b.saidAt) return "";
  const at = (ms: number) => { const x = new Date(ms), same = x.toDateString() === new Date().toDateString(); return x.toLocaleString(T("ko-KR", "en-US"), same ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const now = b.cap >= 1 ? b.used + "/" + b.cap : b.used + T("번 씀", " used");
  const no = lr.running ? lr.running.round : live && (live.key === "codex-req" || live.key === "codex-gen") ? live.round : 0;
  const older = !!(lr.campaignId && lr.startedAt && lr.startedAt < b.saidAt); // 아래 칸이 앞 말의 것
  if (!older) return T("횟수는 마지막에 보내신 말(" + at(b.saidAt) + ")부터 세고 있어요 · 지금 " + now, "Rounds count from your last message (" + at(b.saidAt) + ") · now " + now);
  if (live && live.key === "selecting") return T("지금 준비하는 검증은 앞서 보내신 말(" + at(lr.startedAt) + ")의 것이에요. " + at(b.saidAt) + "에 새로 보내신 말은 지금 " + now + "이고, 다음 검증부터 여기에 더해져요.",
    "The verification being prepared is for your earlier message (" + at(lr.startedAt) + "). Your newer message (" + at(b.saidAt) + ") is at " + now + "; the next verification counts toward it.");
  if (no > 0) return T("지금 도는 검증은 앞서 보내신 말(" + at(lr.startedAt) + ")의 " + no + "회차예요. " + at(b.saidAt) + "에 새로 보내신 말은 지금 " + now + "이고, 다음 검증부터 여기에 더해져요.",
    "The running verification is round " + no + " for your earlier message (" + at(lr.startedAt) + "). Your newer message (" + at(b.saidAt) + ") is at " + now + "; the next verification counts toward it.");
  return T(at(b.saidAt) + "에 새로 보내신 말부터 횟수를 새로 세고 있어요 · 지금 " + now + ". 아래 칸은 앞서 보내신 말(" + at(lr.startedAt) + ")의 결과예요.",
    "Counting restarted from your message at " + at(b.saidAt) + " · now " + now + ". The rounds below belong to your earlier message (" + at(lr.startedAt) + ").");
}

// 회차별 결과 — 칸 수는 그 지시의 상한(상한 없음이면 쓴 만큼). 회차를 누르면 그 회차의 Codex 답 요약·지적·판정 아래 안내 줄
export function vRounds(d: any, lr: any): void {
  const box = $("vRounds"), meta = $("vCampMeta"), capL = $("vCapLink"); if (!box) return;
  const cap0 = vCapOf(d, lr), pick = d && d.pickedRounds ? d.pickedRounds : null; // 고른 지난 지시가 있으면 칸은 그 지시의 것 · 맨 위 상태와 상한 링크는 지금 지시 그대로
  if (pick) lr = pick;
  const rounds: any[] = lr && Array.isArray(lr.rounds) ? lr.rounds : [];
  const cap = pick ? vCapOf(d, lr) : cap0;
  if (capL) capL.textContent = cap0 !== null && cap0 >= 1 ? T("한 지시에 " + cap0 + "회까지 · 바꾸기", "up to " + cap0 + " per instruction · change") : cap0 === 0 ? T("상한 없음 · 바꾸기", "no cap · change") : T("회차 상한 · 바꾸기", "round cap · change");
  if (meta) {
    const st = lr && lr.startedAt ? new Date(lr.startedAt) : null;
    const when = st ? st.toLocaleString(T("ko-KR", "en-US"), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    meta.textContent = !lr || !lr.campaignId ? "" : (pick ? T("고른 지난 지시", "Selected past instruction") : lr.running ? T("지금 지시", "Current instruction") : T("가장 최근 지시", "Latest instruction")) + (when ? T(" · " + when + " 시작", " · started " + when) : "");
    if (pick) { const back = el("button", "linklike", T("지금 지시로 돌아가기", "Back to the current instruction")); back.type = "button"; back.style.marginLeft = "8px"; back.addEventListener("click", () => vscode.postMessage({ type: "pickInstr", id: null })); meta.appendChild(back); }
  }
  const bs = $("vBasis"); if (bs) { const t9 = pick ? "" : vBasisText(lr, d.live && d.live.key !== "done" ? d.live : null); bs.textContent = t9; bs.style.display = t9 ? "" : "none"; }
  box.replaceChildren();
  const pickable = (r: any) => r.status !== "empty";
  const camp = lr && lr.campaignId ? lr.campaignId : "";
  let sel = box.__sel && box.__sel.camp === camp ? box.__sel.no : null;
  if (!rounds.some((r) => r.no === sel && pickable(r))) {
    const withData = rounds.filter((r) => r.status === "done" || r.status === "run-failed" || r.status === "no-record");
    sel = withData.length ? withData[withData.length - 1].no : lr && lr.running ? lr.running.round : null;
  }
  box.__sel = { camp, no: sel };
  box.__lastD = d;
  const n = rounds.length;
  box.style.gridTemplateColumns = n >= 1 && n <= 8 ? "repeat(" + Math.max(n, 5) + ",minmax(0,1fr))" : "repeat(auto-fill,minmax(104px,1fr))"; // 칸이 적어도 한 칸 폭은 5칸 기준
  rounds.forEach((r) => {
    const b = el("button", "vrnd" + (r.no === sel ? " sel" : "") + (r.status === "running" ? " run" : "") + (r.status === "empty" ? " empty" : ""));
    b.type = "button";
    b.setAttribute("aria-pressed", r.no === sel ? "true" : "false");
    b.setAttribute("data-round", String(r.no));
    if (!pickable(r)) b.disabled = true;
    b.appendChild(el("span", "vrn", T(r.no + "회차", "Round " + r.no)));
    const line = el("span", "vrl");
    if (r.status === "done") line.appendChild(uiVerdictChip(r.verdict));
    line.appendChild(el("span", "vrt", vRoundLabel(r, cap)));
    b.appendChild(line);
    if (pickable(r)) b.addEventListener("click", () => { box.__sel = { camp, no: r.no }; vRounds(box.__lastD || d, (box.__lastD || d).liveRounds); });
    box.appendChild(b);
  });
  vRoundDetail(rounds.find((r) => r.no === sel) || null, lr);
}

export function vRoundDetail(r: any, lr: any): void {
  const sum = $("vRoundSum"), items = $("vRoundItems"), tech = $("vTech"); if (!sum || !items) return;
  items.replaceChildren();
  let s: string;
  if (!lr || !lr.campaignId) s = T("아직 이 폴더의 검증 기록이 없어요. 검증이 한 번 돌면 회차마다 여기에 나와요.", "No verification in this folder yet. Once one runs, each round shows here.");
  else if (!r) s = (lr.rounds || []).some((x: any) => x.status !== "empty") ? T("고른 회차가 없어요.", "No round selected.") : T("이 지시에는 검증 기록이 없어요.", "This instruction has no verification record.");
  else if (r.status === "running") s = T("아직 결과가 없어요. Codex 답이 오면 여기에 나와요.", "No result yet. The Codex answer shows here when it arrives.");
  else if (r.status === "run-failed") s = T("이 회차는 검증이 실행되지 못했어요(" + (r.outcome || "실패") + ") — 판정으로 세지 않아요.", "This round could not run (" + (r.outcome || "failed") + ") — not counted as a verdict.");
  else if (r.status === "no-record") s = T("이 회차는 예약됐지만 판정 기록이 없어요.", "This round was reserved but has no verdict record.");
  else if (r.summary) s = r.summary;
  else s = r.answer ? T("답 첫 문단이 비어 있어요 — 전체 대화에서 원문을 볼 수 있어요.", "The answer's first paragraph is empty — see the full conversation.") : T("이 회차의 답 원문 파일을 찾지 못했어요 — 전체 대화에서 원문을 볼 수 있어요.", "This round's answer file was not found — see the full conversation.");
  sum.textContent = s;
  const list: any[] = r && Array.isArray(r.items) ? r.items : [];
  if (r && r.listBroken) items.appendChild(el("div", "vfnote act", T("Codex 답의 지적 목록을 읽지 못했어요(형식 손상 또는 목록 없음) — 지적 수를 확정할 수 없어요. 전체 대화에서 원문을 확인하세요.", "Could not read the findings list in the Codex answer (malformed or missing) — the number of findings is unknown. Check the original in the full conversation.") + (list.length ? T(" 아래는 장부에 남은 제목이에요.", " Below are the titles left in the ledger.") : "")));
  list.forEach((f) => {
    const row = el("div", "vfi");
    const tg = el("span", "vft " + (f.tag === "blocker" ? "bad" : f.tag === "주의" ? "act" : ""), vTagLabel(f.tag));
    row.appendChild(tg);
    const mid = el("div", "vfm");
    mid.appendChild(el("div", "vftitle", f.title));
    if (f.file) mid.appendChild(el("div", "vfw", f.file + (f.line ? ":" + f.line : "")));
    row.appendChild(mid);
    const stv = el("span", "vfs", vStateLabel(f.state));
    if (f.note) stv.title = f.note;
    row.appendChild(stv);
    items.appendChild(row);
  });
  if (r && r.itemsFrom === "ledger" && !r.listBroken) items.appendChild(el("div", "vfnote", T("답 원문 파일이 없어 장부의 제목으로 보여요(파일 위치 없음).", "Shown from the ledger titles because the answer file is not available (no file locations).")));
  if (tech) tech.textContent = r && r.tech ? r.tech : T("이 회차의 판정 아래 안내 줄이 없어요(답 원문 파일 없음 또는 아직 결과 없음).", "No notes below the verdict for this round (no answer file, or no result yet).");
}

// 개요 '지금 지시' · '지난 지시' · 경고 카드의 '이동' → 그 지시의 회차별 결과. 지난 지시는 확장이 그 지시의 칸을 만들어 보낸다(새 검증이 시작되면 스스로 지금 지시로 돌아감)
export function vGoInstr(camp: string | null, isNow: boolean): void {
  const box = $("vRounds"), d = box && box.__lastD;
  const picked = d && d.pickedRounds ? d.pickedRounds.campaignId : null, live = d && d.liveRounds ? d.liveRounds.campaignId : null;
  const want = isNow || camp === live ? null : camp; // 지금 칸과 같은 지시면 고르지 않은 상태로
  if (want !== picked) vscode.postMessage({ type: "pickInstr", id: want });
  uiGoTab("verify", "#vRoundsSec");
}

// 기록 6줄 — 줄마다 내용이 있을 때만 나온다(각 줄은 제 그리기에서 보이고 숨는다). 다 숨으면 '기록' 제목도 숨긴다
export function vSyncRec(): void {
  const sec = $("vRecSec"); if (!sec) return;
  const any = ["chSec", "ruleCheckSec", "closeoutSec", "decisionsSec", "driftSec", "backlogSec"].some((id) => { const e = $(id); return !!e && e.style.display !== "none"; });
  sec.style.display = any ? "" : "none";
}

// 모델 · 강도 경고가 뜬 때와 사라진 때 — 글은 확장이 다 만들어 보낸다(src/drift-log.ts driftLogView)
export function vDriftLog(d: any): void {
  const sec = $("driftSec"), sum = $("dlSummary"), list = $("dlList"), v = d.driftLog; if (!sec || !sum || !list) return;
  sec.style.display = v ? "" : "none";
  if (!v) return;
  sum.textContent = v.summary;
  list.replaceChildren();
  v.items.forEach((it: any) => {
    const row = el("div", "vdl"), head = el("div");
    head.appendChild(el("span", "vdlw" + (it.live ? " on" : ""), it.when));
    if (it.note) head.appendChild(el("span", "muted", " · " + it.note));
    row.appendChild(head); row.appendChild(el("div", "muted", it.text));
    list.appendChild(row);
  });
}

export function renderVerifyV2(d: any): void {
  const live = d.live && d.live.key !== "done" ? d.live : null;
  const lr = d.liveRounds || null;
  vHeadline(d, live, lr);
  vSteps(d, live, lr);
  vRounds(d, lr);
  vDriftLog(d);
  vSyncRec();
}

// 한 번만 거는 눌림 처리(전체 대화·기술 정보·세션 이동·상한 바꾸기)와 1초 경과 시계
export function bindVerifyOnce(): void {
  const on = (id: string, fn: () => void) => { const e = $(id); if (e && !e.__bound) { e.__bound = true; e.addEventListener("click", fn); } };
  on("vConvBtn", () => { const b = $("vConvBox"), k = $("vConvBtn"); if (!b) return; b.open = !b.open; if (k) k.setAttribute("aria-expanded", b.open ? "true" : "false"); });
  on("vTechBtn", () => { const p = $("vTech"), k = $("vTechBtn"); if (!p) return; const show = p.style.display === "none"; p.style.display = show ? "" : "none"; if (k) k.setAttribute("aria-expanded", show ? "true" : "false"); });
  on("vGoSessions", () => uiGoTab("sessions"));
  on("vCapLink", () => uiGoTab("setup", "#vBudget"));
  const cb = $("vConvBox");
  if (cb && !cb.__tg) { cb.__tg = true; cb.addEventListener("toggle", () => { const k = $("vConvBtn"); if (k) k.setAttribute("aria-expanded", cb.open ? "true" : "false"); }); }
  const sec = $("vRecSec");
  if (sec && !sec.__mo && typeof MutationObserver === "function") {
    sec.__mo = new MutationObserver(vSyncRec);
    ["chSec", "ruleCheckSec", "closeoutSec", "decisionsSec", "driftSec", "backlogSec"].forEach((id) => { const e = $(id); if (e) sec.__mo.observe(e, { attributes: true, attributeFilter: ["style"] }); });
  }
  const s = $("lsStage");
  if (s && !s.__tick) s.__tick = setInterval(() => { if (!document.hidden) vTick(); }, 1000);
  vSyncRec();
}

const WEBVIEW_FNS = [vDur, vCapOf, vHeadline, vTick, vSteps, vStatusLine, vRoundLabel, vTagLabel, vStateLabel, vBasisText, vRounds, vRoundDetail, vGoInstr, vSyncRec, vDriftLog, renderVerifyV2, bindVerifyOnce];
export function verifyScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }

// ── 실시간 검증 CSS(테마 규칙 뒤에 붙어 앞 규칙을 덮는다) ──
export function uiVerifyCss(): string {
  return `
  /* ── 실시간 검증(src/ui-verify.ts) ── */
  .vdl{margin:0 0 10px;font-size:12px;line-height:1.5} .vdlw{font-weight:600} .vdlw.on{color:var(--u-act)}
  #tab-verify .vnow{margin:4px 0 18px}
  #tab-verify .vh1{display:flex;align-items:center;gap:12px;margin:0;font-size:24px;line-height:32px;font-weight:600;letter-spacing:-.01em;color:var(--u-fg)}
  .vdot{flex:none;width:10px;height:10px;border-radius:50%;background:var(--u-fg3)}
  .vdot.prog{background:var(--u-prog)} .vdot.act{background:var(--u-act)} .vdot.bad{background:var(--u-bad)}
  .vdot.pulse{animation:vpulse 1.8s ease-out infinite}
  @keyframes vpulse{0%{box-shadow:0 0 0 0 var(--u-prog-line)}70%{box-shadow:0 0 0 8px transparent}100%{box-shadow:0 0 0 0 transparent}}
  @media (prefers-reduced-motion:reduce){.vdot.pulse{animation:none}}
  #tab-verify .vsub{margin:6px 0 0;color:var(--u-fg2)}
  .vsteps{display:flex;flex-wrap:wrap;gap:12px 0;margin:0 0 18px;padding:16px 18px;list-style:none;border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface)}
  .vstep{flex:1 1 150px;min-width:0}
  .vstep:last-child{flex:0 1 150px}
  .vsd{display:flex;align-items:center;gap:8px}
  .vsdot{flex:none;display:flex;align-items:center;justify-content:center;width:20px;height:20px;box-sizing:border-box;border:1px solid var(--u-line2);border-radius:50%;color:var(--u-fg2)}
  .vsln{flex:1 1 auto;height:1px;background:var(--u-line);margin-right:8px}
  .vstep:last-child .vsln{display:none}
  .vstep.done .vsdot{border:0;background:var(--u-raised)}
  .vstep.done .vsdot::after{content:"";width:8px;height:4px;margin-top:-2px;border-left:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg)}
  .vstep.done .vsln{background:var(--u-line2)}
  .vstep.cur .vsdot{border-color:var(--u-prog);background:var(--u-prog-bg)}
  .vstep.cur .vsdot::after{content:"";width:8px;height:8px;border-radius:50%;background:var(--u-prog)}
  .vsl{margin-top:8px;font-weight:500;color:var(--u-fg3)}
  .vstep.done .vsl{color:var(--u-fg2)} .vstep.cur .vsl{color:var(--u-prog)}
  .vss{font-size:12px;line-height:18px;color:var(--u-fg3);overflow-wrap:anywhere}
  .vagents{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin:0 0 24px}
  .vcard{padding:12px 14px;border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);min-width:0}
  .vck{font-size:12px;line-height:18px;color:var(--u-fg3)}
  .vcn{display:flex;align-items:center;gap:8px;font-size:14px;line-height:20px;font-weight:600;color:var(--u-fg)}
  .vcn .mono{display:none} /* 옛 화면의 글자 아바타(C·Cx·S) — 이름 글자와 같은 정보라 목업처럼 감춘다(칸은 남김) */
  .vcr{margin-top:3px;font-size:12px;line-height:18px;color:var(--u-fg2);overflow-wrap:anywhere}
  .vcr:empty{display:none}
  .vagents .link{flex:none;display:inline;width:auto}
  .vagents .link .bar,.vagents .link .emo{display:none} /* 연결 여부는 글자(연결됨·연결 없음)로 말한다 */
  .vagents .link .st,.vagents .link.on .st,.vagents .link.on.shared .st{display:inline;font-size:inherit;font-weight:inherit;color:inherit}
  .vagents .vmono{font-family:var(--vscode-editor-font-family,Consolas,monospace);margin-left:4px}
  .vagents .vmono:empty{display:none}
  #tab-verify .vline{grid-column:1 / -1;margin:0;font-size:12px;line-height:18px;color:var(--u-fg2);overflow-wrap:anywhere;display:block}
  #tab-verify .vline .wschip,#tab-verify .vline .id{font-family:var(--vscode-editor-font-family,Consolas,monospace);background:none;padding:0;border:0;color:var(--u-fg2)}
  .vhrow{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin-bottom:10px}
  .vhrow h2{margin:0;font-size:14px;font-weight:600;color:var(--u-fg)}
  .vhrow .vmeta{flex:1 1 auto;font-size:12px;color:var(--u-fg3)}
  #tab-verify #vBasis{margin:-4px 0 10px;font-size:12px;line-height:18px;overflow-wrap:anywhere}
  .blareas{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 4px}
  .blarea{padding:3px 10px;border:1px solid var(--u-line);border-radius:999px;background:transparent;color:var(--u-fg2);font:inherit;font-size:12px;line-height:18px;cursor:pointer}
  .blarea:hover{background:var(--u-hover)}
  .blarea.on{border-color:var(--u-line2);background:var(--u-raised);color:var(--u-fg);font-weight:600}
  .vrgrid{display:grid;gap:6px}
  .vrnd{min-width:0;height:62px;padding:6px 10px;box-sizing:border-box;border:1px solid var(--u-line);border-radius:8px;background:transparent;color:var(--u-fg);font:inherit;text-align:left;cursor:pointer}
  .vrnd:hover:not(:disabled){background:var(--u-hover)}
  .vrnd.sel{border-color:var(--u-line2);background:var(--u-raised)}
  .vrnd:disabled{cursor:default}
  .vrn{display:block;font-size:12px;line-height:18px;color:var(--u-fg2)}
  .vrl{display:flex;align-items:center;gap:6px;min-width:0;margin-top:2px;font-weight:500;color:var(--u-fg2);white-space:nowrap;overflow:hidden}
  .vrl .vrt{min-width:0;overflow:hidden;text-overflow:ellipsis}
  .vrnd.run .vrl{color:var(--u-prog)} .vrnd.empty .vrl{color:var(--u-fg3)}
  .vrdetail{margin-top:10px;border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);overflow:hidden}
  .vrsum{padding:12px 14px;color:var(--u-fg2);overflow-wrap:anywhere}
  .vfi{display:grid;grid-template-columns:64px minmax(0,1fr) auto;gap:12px;align-items:start;padding:10px 14px;border-top:1px solid var(--u-line)}
  .vft{font-weight:500;color:var(--u-fg2)} .vft.bad{color:var(--u-bad)} .vft.act{color:var(--u-act)}
  .vftitle{overflow-wrap:anywhere}
  .vfw{margin-top:2px;font-family:var(--vscode-editor-font-family,Consolas,monospace);font-size:12px;line-height:18px;color:var(--u-fg3);overflow-wrap:anywhere}
  .vfs{font-size:12px;line-height:18px;color:var(--u-fg2);white-space:nowrap}
  .vfnote{padding:8px 14px;border-top:1px solid var(--u-line);font-size:12px;color:var(--u-fg3)}
  .vfnote.act{color:var(--u-act)}
  .vmore{margin:24px 0}
  .vbtns{display:flex;flex-wrap:wrap;gap:8px}
  .vbtn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid var(--u-line2);border-radius:6px;background:transparent;color:var(--u-fg);font:inherit;font-weight:500;cursor:pointer}
  .vbtn:hover{background:var(--u-raised)}
  .vbtn[aria-expanded="true"] .ic{transform:rotate(180deg)}
  #vConvBox{margin-top:10px} #vConvBox:not([open]){display:none}
  #vConvBox > summary{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}
  .vtech{margin:10px 0 0;padding:12px 14px;border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);font-family:var(--vscode-editor-font-family,Consolas,monospace);font-size:12px;line-height:18px;color:var(--u-fg2);white-space:pre-wrap;overflow-wrap:anywhere;max-height:420px;overflow:auto}
  .vrec h2{margin:0 0 10px;font-size:14px;font-weight:600;color:var(--u-fg)}
  .vreclist{border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);overflow:hidden}
  .vreclist > details{margin:0;border:0;border-top:1px solid var(--u-line);border-radius:0;background:transparent}
  .vreclist > details:first-of-type{border-top:0}
  .vreclist > details > summary{display:grid;grid-template-columns:150px minmax(0,1fr) 16px;gap:12px;align-items:center;min-height:42px;padding:6px 14px;box-sizing:border-box;margin:0;list-style:none;cursor:pointer;font-size:13px;color:var(--u-fg);border:0;background:transparent}
  .vreclist > details > summary::-webkit-details-marker{display:none}
  .vreclist > details > summary::before{content:none}
  .vreclist > details > summary:hover{background:var(--u-hover)}
  .vreclist .vrt9{font-weight:500}
  .vreclist .sub2{font-size:12px;color:var(--u-fg2);min-width:0;overflow-wrap:anywhere}
  .vreclist > details > summary .chev{color:var(--u-fg3);transition:transform .15s}
  .vreclist > details[open] > summary .chev{transform:rotate(90deg)}
  .vreclist > details > .card{margin:0 14px 12px;border:0;background:transparent;padding:0}
  @media (max-width:640px){ .vrgrid{grid-template-columns:repeat(auto-fill,minmax(96px,1fr)) !important} .vfi{grid-template-columns:52px minmax(0,1fr)} .vfs{grid-column:2} .vreclist > details > summary{grid-template-columns:minmax(0,1fr) 16px} .vreclist .sub2{grid-column:1;grid-row:2} }
  `;
}
