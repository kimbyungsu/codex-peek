// ── 창 아래 상태 표시줄의 경보(D-2026-12-22-alert-close-on-success) ──
// 대시보드의 경보 띠 · 카드와 같은 표(alert-kinds.ts) · 같은 카드(ui-instr.ts)로 세고 이름을 붙인다 — 두 화면이 다른 이름을 말하지 않게.
// '확인함'은 갈래마다 따로 — 한 번 눌러 관계없는 경보까지 읽음으로 만들지 않는다(그 상태가 풀려야 사라지는 갈래에는 붙이지 않는다).
import { alertGroups, AlertGroup } from "./alert-kinds";
import { instrCardGroups, instrCardText, instrWhen, InstrView } from "./ui-instr";

type Tr = (ko: string, en: string) => string;
export type AlertBar = {
  level: "error" | "warning"; n: number; label: string; tail: string; head: string;
  lines: string[]; helps: string[]; blocked: boolean;
  acks: Array<{ key: string; label: string; ids: string[] }>;
};

// 미확인 경보를 갈래로 — 끝난 실패 카드(한 장 = 한 건)가 먼저, 카드에 든 경보는 다시 세지 않는다
function groupsOf(alerts: any[], v: InstrView): AlertGroup[] {
  const inCard = new Set(v.cards.flatMap((c) => c.ids));
  return [...instrCardGroups(v.cards), ...alertGroups(alerts.filter((e) => e && !e.ack && !inCard.has(String(e.id || ""))))];
}

export function alertBar(alerts: any[], v: InstrView, T: Tr, now?: number): AlertBar | null {
  const groups = groupsOf(alerts, v);
  if (!groups.length) return null;
  const errs = groups.filter((g) => g.sev === "error"), warns = groups.filter((g) => g.sev === "warning");
  const sum = (l: AlertGroup[]) => l.reduce((a, g) => a + g.n, 0);
  const nE = sum(errs), nW = sum(warns), main = errs.length ? errs : warns;
  const label = main.length === 1 ? T(main[0].barKo, main[0].barEn) : errs.length ? T("Codex 검증 문제", "Codex verify issues") : T("Codex 주의", "Codex warnings");
  const names = (l: AlertGroup[]) => l.map((g) => T(g.ko, g.en)).join(" · ");
  // 줄은 빨강 먼저 · 같은 등급이면 카드 다음에 새 것부터 — 넷까지
  const inCard = new Set(v.cards.flatMap((c) => c.ids));
  const line = (sev: string) => [
    ...v.cards.filter((c) => c.sev === sev).map((c) => { const x = instrCardText(c, T, instrWhen(c.at, T, now)); return x.title + (x.judge ? T(" — 구현 담당 판단: ", " — implementer's judgment: ") + x.judge : "") + " · " + x.foot; }),
    ...alerts.filter((e) => e && !e.ack && e.severity === sev && !inCard.has(String(e.id || ""))).reverse().map((e) => String(e.detail || e.kind || T("경보", "alert"))),
  ].map((t) => (sev === "error" ? "🔴 " : "🟡 ") + t);
  const all = [...line("error"), ...line("warning")];
  const has = (k: string) => groups.some((g) => g.key === k);
  const helps = [
    has("fail") ? T("검증 실패: 고쳐서 다시 검증해 통과하면 빨강이 사라집니다.", "Verify failed: fix, re-verify to pass, and the red clears.") : "",
    has("session") ? T("Codex 세션 없음: 'Codex 세션 연결'에서 수동 연결하거나, 검증을 계속 진행하면 자동 연결을 시도해요(연결되면 사라짐 · '확인함'으론 안 닫힘).", "No Codex session: link manually under 'Codex Session Link', or keep verifying for auto-link (clears when linked · cannot be dismissed).") : "",
    groups.some((g) => g.key === "hook") ? T("Codex 구현 훅 미작동: 대시보드에서 Codex 훅을 설치하고 Codex 설정 → Hook에서 훅 전부를 신뢰한 뒤, 사용하려는 Codex 대화를 다시 열거나 프롬프트를 보내 실제 lifecycle heartbeat를 확인하세요. 구현 연결과 초록 표시는 그 대화로 자동 이동합니다. 이 상태에서는 모든 턴 검증이 강제되지 않습니다.", "Codex implementer hook inactive: install the Codex hooks from the dashboard, trust all the hooks under Codex Settings → Hooks, then reopen the Codex conversation or send a prompt and confirm a real lifecycle heartbeat. The implementer link and green marker move there automatically. Verify-every-turn is not enforced in this state.") : "",
    has("handoff") ? T("상한 마감 누락: 마지막 검증 지적이 수용·반박·보관함·사용자 판단 중 어디로 갔는지 정리되지 않았습니다. 그냥 지나치면 안 되며, 구현 대화에서 마감 기록을 제출하면 자동으로 사라집니다(자세한 내용은 검증 탭 '검증 상한 마감 기록').", "Cap closeout missing: the latest verification findings were not assigned to accepted, rebutted, parked, or user-decision lanes. Do not ignore it; it clears automatically after the implementer conversation submits the closeout record (details: 'Verification Cap Closeouts' in the Verify tab).") : "",
    has("incomplete") ? T("검증 미완: 이 턴이 '검증 없이' 종료됐을 수 있어요(확인 필요).", "Unverified: this turn may have ended WITHOUT verification (needs review).") : "",
  ].filter(Boolean);
  return {
    level: errs.length ? "error" : "warning", n: errs.length ? nE : nW, label, tail: errs.length && nW ? " · 🟡" + nW : "",
    head: errs.length ? T("🔴 빨강 " + nE + "건" + (nW ? " · 🟡 노랑 " + nW + "건" : ""), "🔴 red " + nE + (nW ? " · 🟡 yellow " + nW : "")) + " — " + names(groups) : "🟡 " + names(warns),
    lines: all.slice(0, 4), helps, blocked: alerts.some((e) => e && !e.ack && e.sig === "session-missing:blocked"),
    acks: groups.filter((g) => g.close !== "state" && g.ids.length).map((g) => ({ key: g.sev + ":" + g.key, label: T(g.ko, g.en), ids: g.ids })),
  };
}
