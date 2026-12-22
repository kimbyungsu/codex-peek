// ── 경보 종류의 이름표(D-2026-12-22-alert-close-on-success) ──
// 경보 띠(웹뷰)와 상태 표시줄(확장)이 같은 표로 세고 이름을 붙인다 — 종전에는 두 곳이 따로 세어, 새 종류가 '근거 의심'이나 '검증 미완'으로 잘못 세어졌다.
// alertGroups 는 웹뷰에 함수 원문 그대로 들어간다(alertKindsScript) — 이 파일의 다른 값을 참조하지 않는다.
// 닫히는 길(close): "check" = 그 일이 실제로 다시 성공하면 하네스가 닫음 · "state" = 그 상태가 풀려야 사라짐('확인함'으로 닫히지 않음) ·
// "ack" = 되짚을 성공이 없어 사람이 '확인함'으로 닫음. 종류마다 어느 자리가 닫는지는 tests/alert-kinds.test.js 가 짚는다.

export type AlertGroup = {
  key: string; sev: "error" | "warning"; n: number; ids: string[];
  close: "check" | "state" | "ack";
  ko: string; en: string;       // 경보 띠 머리 · 상태 표시줄 풀이에 쓰는 글(건수 포함)
  barKo: string; barEn: string; // 상태 표시줄 이름(갈래가 하나일 때)
};

export function alertGroups(list: any[]): AlertGroup[] {
  const E = "error", W = "warning";
  // [키, 등급, 닫히는 길, 종류들, 글(ko), 글(en), 상태 표시줄 이름(ko), (en), 건수를 붙이지 않음]
  const defs: any[][] = [
    ["fail", E, "check", ["verdict-nonclean"], "검증 실패", "verify failed", "Codex 검증 실패", "Codex verify failed"],
    ["session", E, "state", ["session-missing"], "Codex 세션 없음", "no Codex session", "Codex 세션 없음", "no Codex session"],
    ["hook", E, "state", ["codex-hook-missing"], "Codex 구현 훅 미작동", "Codex implementer hook inactive", "Codex 구현 훅 미작동", "Codex implementer hook inactive"],
    ["handoff", E, "check", ["verify-handoff-missing"], "검증 상한 마감 누락", "verification cap closeout missing", "검증 상한 마감 누락", "verification cap closeout missing"],
    ["residual", E, "check", ["verify-residual-now"], "즉시 재검증 미이행", "re-verification pending", "즉시 재검증 미이행", "re-verification pending"],
    ["unresolved", E, "check", ["session-unresolved"], "새 검증 세션 연결 안 됨", "new verifier session not linked", "새 검증 세션 연결 안 됨", "New verifier session not linked"],
    ["incomplete", E, "ack", ["verify-incomplete", "stop-block-loop-cap"], "검증 미완", "unverified", "Codex 검증 미완", "Codex verify incomplete"],
    ["hookChk", W, "state", ["codex-hook-missing"], "Codex 훅 확인 중 — 끝나기 전엔 모든 턴 검증이 보장되지 않음", "Checking Codex hooks — verify-every-turn not guaranteed until done", "Codex 훅 확인 중", "Checking Codex hooks", true],
    ["clsUnd", W, "check", ["classify-undecided"], "사용자 말 분류 결과 판단 없이 끝난 차례", "turn(s) ended without deciding user-words results", "분류 결과 판단 누락", "User-words results undecided"],
    ["clsFail", W, "check", ["classify-failed"], "사용자 말 분류 실패", "user-words classification failed", "사용자 말 분류 실패", "User-words classification failed"],
    ["curFail", W, "check", ["curation-failed"], "수칙 정리 실패", "rule curation failed", "수칙 정리 실패", "Rule curation failed"],
    ["helper", W, "check", ["claude-helper-old"], "도우미가 쓰는 Claude Code 오래됨", "helper Claude Code outdated", "도우미 Claude Code 오래됨", "Helper Claude Code outdated"],
    ["verdict", W, "check", ["verdict-nonclean"], "Codex 보류·불가", "Codex hold/unable", "Codex 보류·불가", "Codex hold/unable"],
    ["residualWait", W, "check", ["verify-residual-now"], "다음 응답에서 다시 검증 예약됨", "re-verification scheduled for the next reply", "다시 검증 예약됨", "Re-verification scheduled"],
    ["ruleChk", W, "check", ["rule-check-missed"], "계약 점검표 없이 끝난 차례", "turn(s) ended without the contract checklist", "계약 점검표 누락", "Contract checklist missing"],
    ["missing", W, "check", ["verdict-missing"], "판정 표지 없음", "no verdict line", "Codex 표지 없음", "Codex no verdict line"],
    ["machine", W, "check", ["machine-verdict"], "기계 판독 강등·정정", "machine reading demoted/corrected", "기계 판독 강등·정정", "machine reading demoted/corrected"],
    ["evid", W, "check", ["evidence-mismatch", "evidence-unseen", "citation-mismatch"], "근거 의심", "evidence doubt", "Codex 근거 의심", "Codex evidence doubt"],
    ["headCap", W, "check", ["head-budget"], "검증 요청 머리글이 상한을 넘음", "verification request header over its limit", "검증 요청 머리글 초과", "Verification header over limit"],
    ["inst", W, "check", ["bridge-drift"], "설치 어긋남", "install mismatch", "설치 어긋남", "Install mismatch"],
    ["lock", W, "state", ["deploy-lock-held"], "설치 작업 중 표시 남음", "install-in-progress mark left", "설치 작업 중 표시 남음", "Install-in-progress mark left"],
    ["enrich", W, "check", ["enrich-parked", "enrich-quarantined"], "자동 보강 알림", "auto-enrich notices", "자동 보강 알림", "auto-enrich notice"],
    ["drift", W, "check", ["brain-drift"], "두뇌 설정 어긋남", "brain setting drift", "두뇌 설정 어긋남", "brain setting drift"],
    ["otherErr", E, "ack", [], "기타 알림", "other alerts", "기타 알림", "Other alerts"],
    ["other", W, "ack", [], "기타 알림", "other alerts", "기타 알림", "Other alerts"],
  ];
  const at: Record<string, any> = {};
  (Array.isArray(list) ? list : []).forEach((e: any) => {
    if (!e || (e.severity !== E && e.severity !== W)) return;
    const hit = defs.filter((x) => x[3].indexOf(e.kind) >= 0);
    // 등급이 다르게 적힌 같은 종류(옛 기록)는 그 종류의 이름을 그대로 쓴다 · 모르는 종류는 '기타 알림'(검증 미완 · 근거 의심으로 세지 않음)
    const d = hit.filter((x) => x[1] === e.severity)[0] || hit[0] || defs.filter((x) => x[0] === (e.severity === E ? "otherErr" : "other"))[0];
    const k = d[0] + "|" + e.severity;
    (at[k] = at[k] || { d, sev: e.severity, list: [] }).list.push(e);
  });
  const out: AlertGroup[] = [];
  [E, W].forEach((sev) => defs.forEach((d) => {
    const g = at[d[0] + "|" + sev]; if (!g) return;
    const n = g.list.length;
    let ko = d[4], en = d[5], barKo = d[6], barEn = d[7];
    if (d[0] === "session" && g.list.every((e: any) => e.sig === "session-missing:implementer")) { ko = "구현 Codex 세션 고정 전"; en = "Codex implementer not pinned yet"; barKo = ko; barEn = "Codex implementer not pinned"; } // 검증 세션은 있음 — '세션 없음'으로 뭉뚱그리지 않는다
    out.push({ key: d[0], sev: sev as "error" | "warning", n, ids: g.list.map((e: any) => String(e.id || "")).filter(Boolean), close: d[2], ko: d[8] ? ko : ko + " " + n + "건", en: d[8] ? en : en + " " + n, barKo, barEn });
  }));
  return out;
}

export function alertKindsScript(): string { return alertGroups.toString(); }
