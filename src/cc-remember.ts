// ── Claude 모델·강도를 프로젝트별로 기억(처음 볼 때 자동 기록) ──
// 배경(사용자 결함 보고 2026-11-11): tradegold 창에서 강도를 high 로 고르자, 고정이 없던 코덱드라이버까지 공용 값이 번져 '다시 열면 high 로 바뀜' 경고가 났다.
//  Claude Code 는 패널에서 고른 강도를 모델별 공용 칸 하나에 저장하고, 프로젝트 파일(.claude/settings.local.json) 값만 그것을 이긴다(DECISIONS D-2026-11-04-cc-effort-pin 실측).
//  11-04 설계는 '이 창에서 고른 값'만 프로젝트에 옮겨 적어, 한 번도 고르지 않은 프로젝트는 다른 창의 선택을 따라갔다.
// 사용자 결정(2026-11-11 · 결정 장부 e146e93ba7ecd332 'auto' · 지시 "프로젝트별 호출할 모델과 추론모드 동작을 기억해서 그대로 나오도록"):
//  하네스가 그 프로젝트 창을 볼 때 프로젝트 값이 아직 없으면, 그 프로젝트가 실제로 쓰던 값을 그 프로젝트 값으로 적어 둔다.
// 값의 출처(추측하지 않음 — Codex 설계 검증 1·2회차 지적 반영):
//  강도 = 이 프로젝트 대화의 최근 답 강도. 단 이번 대화에서 강도가 바뀌었고 그 변경이 이 창의 선택이 아니면(다른 창 선택이 번진 흔적) 바뀌기 전 값. max 는 저장 불가라 기억하지 않음.
//  모델 = 이 프로젝트에 기록된 선택(대화 안의 /model · 이 창에서 고른 모델 — 기존 의도 판정 resolveCcIntent 의 command/attributed). 그런 기록이 없으면 지금 공용 모델.
// 쓰기 규칙: 이 창 자신의 작업 폴더 파일에만 · 그 칸이 이미 있으면 쓰지 않음(교체 직전 다시 읽어 확인) · 실제로 쓴 칸만 하네스 소유(풀기 대상)로 기록.
// 보장 범위: 그 칸이 실제로 저장된 뒤부터 그 프로젝트의 다시 열기·새 대화가 그 값으로 시작한다. 대화 기록이 없거나 7일 지난 프로젝트, 판정 불가, 저장 실패는 아직 보호되지 않는다.
// vscode 의존 없음 — 시험(tests/cc-remember.test.js)이 out/cc-remember.js 를 직접 부른다.
import { EffortTrail, EffortPick, SettingsLayer, reopenEffortFor, normModelKey, PERSISTED, renderLike, parseProjectFile, readRaw, projectLocalFile, replaceIfSame, projectPinGitGuard, type PinReplace, type PinRecord, type ChoiceChange, type OpenFix, type OpenFixPart } from "./cc-effort";

export type AutoEffortPlan =
  | { act: "write"; key: string; level: string; basis: "last" | "before-change" }
  | { act: "none"; why: "no-answer" | "stale" | "unknown" | "protected" | "max" };

// 강도 기억 계획(순수). actualMatches = 강도 기록이 바로 최신 답의 것인가(trailMatchesActual — 아니면 침묵).
export function autoEffortPlan(inp: { trail: EffortTrail; actualMatches: boolean; layers: { local: SettingsLayer; project: SettingsLayer; user: SettingsLayer }; envValue?: string; pick: EffortPick | null; nowMs: number; freshMs: number }): AutoEffortPlan {
  const last = inp.trail.last;
  if (!last || !inp.actualMatches) return { act: "none", why: "no-answer" };
  if (inp.nowMs - last.ts >= inp.freshMs) return { act: "none", why: "stale" };
  const reopen = reopenEffortFor(last.model, inp.layers, inp.envValue);
  if (!reopen) return { act: "none", why: "unknown" };          // 환경 변수·상한·못 읽은 파일·별칭 칸 — 단정하지 않음
  if (reopen.source !== "user") return { act: "none", why: "protected" }; // 이미 프로젝트 값이 있음(직접 고른 값 포함)
  const key = normModelKey(last.model);
  if (!/^claude-/.test(key)) return { act: "none", why: "unknown" };
  const c = inp.trail.change;
  const changed = !!c && c.model === last.model && c.to === last.effort && inp.nowMs - c.ts < inp.freshMs;
  // 이 창에서 고른 값이 그 변경을 설명하면 그것은 사용자의 선택(그 경우는 보통 이미 고정됨) — ccEffortDrifts 의 '내 선택' 판정과 같은 식
  const mine = changed && !!inp.pick && normModelKey(inp.pick.model) === normModelKey(c!.model) && inp.pick.effort === c!.to && inp.pick.ts <= c!.ts;
  const level = changed && !mine ? c!.from : last.effort;
  if (!PERSISTED.has(level)) return { act: "none", why: "max" };
  return { act: "write", key, level, basis: changed && !mine ? "before-change" : "last" };
}

export type AutoModelPlan = { act: "write"; model: string; basis: "chosen" | "current" } | { act: "none"; why: "no-answer" | "unknown" | "protected" };

// 모델 기억 계획(순수 · 새 대화에 쓰는 값). hasConversation = 이 프로젝트의 Claude 대화 기록이 있는가(없으면 아무 폴더에나 쓰지 않음).
export function autoModelPlan(inp: { hasConversation: boolean; local: SettingsLayer; project: SettingsLayer; intent: { model: string; source: string } | null; globalModel: string }): AutoModelPlan {
  if (!inp.hasConversation) return { act: "none", why: "no-answer" };
  for (const l of [inp.local, inp.project]) {
    if (l.state === "unreadable") return { act: "none", why: "unknown" };
    if (l.state === "read" && typeof l.json.model === "string" && l.json.model.trim()) return { act: "none", why: "protected" };
  }
  const it = inp.intent;
  if (it && (it.source === "command" || it.source === "attributed") && it.model.trim()) return { act: "write", model: it.model.trim(), basis: "chosen" };
  const g = String(inp.globalModel || "").trim();
  return g ? { act: "write", model: g, basis: "current" } : { act: "none", why: "unknown" };
}

// ── [D-2026-12-03-cc-follow] 프로젝트 값이 그 프로젝트 대화의 '마지막 답이 실제로 쓴 값'을 따라간다 ──
// 배경(사용자 실보고 2026-12-03 · 코덱드라이버): 모델을 Fable 로 바꾼 뒤 첫 답이 medium 으로 나가자 '처음 볼 때 기억'이 그 medium 을 프로젝트 값으로 적었다. 사용자가 그 뒤 xhigh 를
//  세 번 다시 골랐지만 하네스는 한 번도 저장하지 못했다 — 선택을 '공용 설정 파일의 값이 바뀌었는가'로만 알아채는데, 공용 값이 이미 xhigh(다른 프로젝트 창의 선택)라 바뀐 것이 없었기 때문이다.
//  그래서 프로젝트 값은 medium 에 머물렀고(한 번 적힌 칸은 '보호'라 다시 보지 않음), 창을 다시 열 때마다 medium 으로 시작했으며, 하네스는 그 어긋남을 알면서 경고만 냈다.
// 근원: '이 프로젝트가 쓰는 값'의 근거를 공용 파일의 변화(여러 창이 덮어쓰는 간접 신호 — 같은 값을 고르면 흔적이 없음)에 두었다. 답마다 모델·강도가 남는 그 프로젝트의 대화 기록이 정본이다.
// 규칙(어느 쪽이 나중인가): 프로젝트 값이 있고 최근 답과 다를 때,
//  · 그 칸이 마지막으로 적힌 때(lastWriteMs — 직접 고른 시각·하네스가 스스로 적은 시각 가운데 늦은 쪽)를 알면, 최근 답이 속한 차례가 그 뒤에 시작됐을 때만(turnAt > lastWriteMs) 고친다.
//    그 전에 시작된 차례의 답이면 손대지 않는다(held) — 방금 고른 값은 그 뒤에 보낸 말부터 쓰이고(고르기 전에 보낸 말의 답은 늦게 와도 옛 값이다),
//    다른 창의 선택이 번진 것을 막으려고 하네스가 지켜 적은 값도 그 차례 동안은 지킨다. 그 뒤에 시작된 차례도 다른 값으로 답했다면 그것이 이 프로젝트가 실제로 쓰는 값이다(write).
//    차례가 언제 시작됐는지 모르면(읽은 범위에 그 사람 말이 없음) 손대지 않는다
//  · 그 칸이 언제 적혔는지 기록이 없으면(이 규칙 전에 적힌 옛 값) 견줄 것이 없으므로 최근 답의 값으로 고친다(write)
//  · 이 창이 켜지기 전의 답(= 다시 연 직후)이어도 같은 규칙으로 고친다(atOpen) — 저장된 값이 지난 답보다 낡았다는 사실은 창을 닫았다 열어도 그대로이고, 고치지 않으면 열 때마다 낡은 값으로 열린다.
//    (처음 낸 판은 '창이 저장된 값으로 열렸을 수 있으니 고치지 않고 알리기만' 했다 → 사용자 실보고 2026-12-04: 설치 뒤 코덱드라이버를 다시 여니 경고만 뜨고 프로젝트 값은 그대로였고
//     모델 표시는 opus 로 돌아가 있었다. 스스로 고칠 수 있는 어긋남을 또 경고로만 넘긴 것이다.)
//    다만 이 창은 고치기 전 값으로 이미 열렸을 수 있으므로 ① 고친 사실과 '창을 다시 불러오면 고친 값으로 열린다'를 바로 알리고 ② 이 창에서 고치기 전 값과 같은 답이 나와도
//    그것으로 프로젝트 값을 되돌리지 않는다(아래 holdStaleSession — 사용자가 그 값을 직접 고른 기록이 생기면 푼다)
//  · 저장할 수 없는 값(max) · 환경 변수·상한·별칭 칸·못 읽은 파일 · 옛 답 · 강도 칸이 최신 답의 것이 아닐 때 · 프로젝트 설정 두 파일(전용·공유)을 통틀어 그 모델의 칸이 꼬리표만 달리 둘 이상일 때(어느 칸이 이 대화의 것인지 모름)는 손대지 않는다
// 프로젝트 값이 아직 없는 경우는 위 '처음 볼 때 기억'(autoEffortPlan)의 몫이다.
// 값이 적힌 뒤에 시작된 차례의 답인가 — 적힌 때를 모르는 옛 값(0)은 견줄 것이 없어 참. 적힌 때는 아는데 차례 시작을 모르면 거짓(손대지 않음)
function answeredAfterWrite(turnAt: number | undefined, lastWriteMs: number): boolean {
  if (lastWriteMs === 0) return true;
  if (!Number.isFinite(lastWriteMs)) return false;
  return typeof turnAt === "number" && Number.isFinite(turnAt) && turnAt > lastWriteMs;
}
// 설정 파일 하나에서 그 모델의 강도 칸 이름들(꼬리표만 다른 이름 포함)
function localEffortCells(local: SettingsLayer, key: string): string[] {
  const ms = local.state === "read" && local.json.modelSettings && typeof local.json.modelSettings === "object" ? local.json.modelSettings as Record<string, any> : {};
  return Object.keys(ms).filter((k) => normModelKey(k) === key && ms[k] && typeof ms[k].effortLevel === "string");
}
// 프로젝트 설정 두 파일(전용·공유)을 통틀어 그 모델의 강도 칸이 서로 다른 이름으로 몇 개인가 — 이름이 둘 이상이면(예: 전용 파일에 [1m] 칸 · 공유 파일에 기본 칸) 어느 칸이 이 대화의 것인지 모른다
function projectEffortCellNames(layers: SettingsLayer[], key: string): string[] {
  const names = new Set<string>();
  for (const l of layers) for (const k of localEffortCells(l, key)) names.add(k);
  return [...names];
}
// atOpen = 그 답이 이 창이 켜지기 전의 것(다시 연 직후에 고치는 경우) · stale-session = 이 창이 켜질 때 고친 칸의 '고치기 전 값'과 같은 답이라 따라가지 않음
export type FollowEffortPlan =
  | { act: "write"; key: string; level: string; from: string; atOpen?: boolean }
  | { act: "none"; why: "no-answer" | "stale" | "unknown" | "user-layer" | "same" | "max" | "held" | "stale-session" };
export function followEffortPlan(inp: { trail: EffortTrail; actualMatches: boolean; layers: { local: SettingsLayer; project: SettingsLayer; user: SettingsLayer }; envValue?: string; lastWriteMs: number; nowMs: number; freshMs: number; openedAtMs: number }): FollowEffortPlan {
  const last = inp.trail.last;
  if (!last || !inp.actualMatches) return { act: "none", why: "no-answer" };
  if (inp.nowMs - last.ts >= inp.freshMs) return { act: "none", why: "stale" };
  const reopen = reopenEffortFor(last.model, inp.layers, inp.envValue);
  if (!reopen) return { act: "none", why: "unknown" };
  if (reopen.source === "user") return { act: "none", why: "user-layer" };
  if (reopen.level === last.effort) return { act: "none", why: "same" };
  const key = normModelKey(last.model);
  if (!/^claude-/.test(key)) return { act: "none", why: "unknown" };
  // 꼬리표만 다른 칸이 둘 이상이면 어느 칸이 이 대화의 것인지 알 수 없다 — 한 칸을 고치다 사용자가 따로 저장한 다른 칸의 값을 지우지 않는다(구현 검증 2회차).
  // 두 칸이 전용 파일과 공유 파일에 나뉘어 있어도 같다(구현 검증 3회차: 전용 [1m]=low · 공유 기본=xhigh 에서 기본 이름의 답으로 전용 [1m] 칸을 덮었다)
  if (projectEffortCellNames([inp.layers.local, inp.layers.project], key).length > 1) return { act: "none", why: "unknown" };
  if (!PERSISTED.has(last.effort)) return { act: "none", why: "max" };
  if (!answeredAfterWrite(inp.trail.turnAt, inp.lastWriteMs)) return { act: "none", why: "held" };
  return { act: "write", key, level: last.effort, from: reopen.level, ...(last.ts >= inp.openedAtMs ? {} : { atOpen: true }) };
}
// 모델도 같은 규칙 — 프로젝트 파일의 모델 값(새 대화가 쓰는 값)이 최근 답의 모델과 다르면 최근 답의 모델로 고친다. 그 칸이 적힌 뒤에 시작된 차례의 답일 때만(적힌 때를 모르는 옛 값은 그대로 고침).
// 이름 체계가 달라 같은지 알 수 없으면(별칭 ↔ 정식 이름이고 같은 계열) 손대지 않는다. 프로젝트 설정 두 파일 가운데 하나라도 읽지 못하면 손대지 않는다(구현 검증 2회차 — 앞 파일에서 값을 찾았어도).
export type FollowModelPlan = { act: "write"; model: string; from: string; atOpen?: boolean } | { act: "none"; why: "no-answer" | "stale" | "unknown" | "user-layer" | "same" | "held" | "stale-session" };
export function followModelPlan(inp: { trail: EffortTrail; actualMatches: boolean; local: SettingsLayer; project: SettingsLayer; lastWriteMs: number; familyOf: (m: string) => string; nowMs: number; freshMs: number; openedAtMs: number }): FollowModelPlan {
  const last = inp.trail.last;
  if (!last || !inp.actualMatches) return { act: "none", why: "no-answer" };
  if (inp.nowMs - last.ts >= inp.freshMs) return { act: "none", why: "stale" };
  if (inp.local.state === "unreadable" || inp.project.state === "unreadable") return { act: "none", why: "unknown" };
  let cur = "";
  for (const l of [inp.local, inp.project]) {
    if (l.state === "read" && typeof l.json.model === "string" && l.json.model.trim()) { cur = l.json.model.trim(); break; }
  }
  if (!cur) return { act: "none", why: "user-layer" };
  if (!/^claude-/i.test(last.model)) return { act: "none", why: "unknown" };
  if (/^claude-/i.test(cur)) { if (normModelKey(cur) === normModelKey(last.model)) return { act: "none", why: "same" }; }
  else {
    const fa = inp.familyOf(cur), fb = inp.familyOf(last.model);
    if (!fa || !fb) return { act: "none", why: "unknown" };
    if (fa === fb) return { act: "none", why: "same" };
  }
  if (!answeredAfterWrite(inp.trail.turnAt, inp.lastWriteMs)) return { act: "none", why: "held" };
  return { act: "write", model: last.model.trim(), from: cur, ...(last.ts >= inp.openedAtMs ? {} : { atOpen: true }) }; // 대화 기록에 적힌 이름 그대로(꼬리표가 있으면 그대로 둔다)
}
// ── 다시 연 직후에 고친 뒤 — 고칠 때 이미 열려 있던 창은 고치기 전 값으로 돌고 있을 수 있다 ──
// Claude Code 는 창이 켜질 때 저장된 값을 읽고, 켜진 뒤에 파일이 바뀌어도 이미 열린 대화는 그대로다(D-2026-11-04 실측). 그래서 다시 연 직후에 프로젝트 값을 고쳐도
// 그 창의 답은 '고치기 전 값'으로 나갈 수 있다. 그 답을 그대로 따라가면 방금 고친 값을 낡은 값으로 되돌리게 되므로, 고친 칸마다 그 칸의 고치기 전 값을 고정 기록(PinRecord.openFix)에
// 적어 두고 '고치기 전 값으로 돌던 창이 낸, 고치기 전 값과 같은 답'으로는 프로젝트 값을 되돌리지 않는다. 기억은 칸마다 따로다(고친 때 · 그 뒤에 처음 켜진 창이 켜진 때를 칸마다 가진다).
//  · 어느 답이 그런 창의 답인가: 그 칸을 고친 뒤에 처음 켜진 창이 켜진 때(until)보다 앞선 답. 아직 그런 창이 없으면(고칠 때 열려 있던 창만 있음) 모든 답.
//    고친 뒤에 켜진 창은 고친 값을 읽고 열리므로, 그 창이 켜진 뒤의 답은 믿는다(그 답이 고치기 전 값과 같아도 사용자가 고른 것이다).
//  · 기억을 푸는 때: 사용자가 고친 뒤에 그 칸을 직접 골랐을 때(고정 기록의 그 칸 이름 그대로 · 풀기는 전부) · 그 모델이 고치기 전 값이 아닌 강도로 답했을 때(그 대화는 더는
//    낡은 강도로 돌고 있지 않다) · 고친 뒤에 켜진 창에서 답이 나왔을 때(그 뒤의 답은 모두 고친 값으로 열린 대화의 것).
//    모델 칸은 '다른 모델로 답했다'로는 풀지 않는다 — 이어서 하던 대화는 제 모델로 답하지만 그 창의 새 대화는 여전히 고치기 전 모델로 시작할 수 있다.
// (구현 검증 1회차: 창마다 따로 기억했더니 ① 낡은 값으로 답한 뒤 창을 다시 불러오면 새 창이 그 답을 보고 되돌림 ② 꼬리표만 다른 칸([1m])을 지운 선택이 기본 칸의 기억까지 풂)
// 모델 이름 둘이 같은 모델인가 — 정식 이름끼리는 꼬리표를 떼고, 별칭이 섞이면 계열로(계열을 모르면 같다고 하지 않는다)
function sameModelName(a: string, b: string, familyOf: (m: string) => string): boolean {
  if (/^claude-/i.test(a) && /^claude-/i.test(b)) return normModelKey(a) === normModelKey(b);
  const fa = familyOf(a), fb = familyOf(b);
  return !!fa && !!fb && fa === fb;
}
// 그 모델이 at 뒤에 stale 이 아닌 강도로 답한 적이 있는가 — 마지막 답만이 아니라 그 사이의 답도 본다(판독이 이어 적는 seen · 구현 검증 2회차: 두 확인 사이에 다른 강도로 답했다가 돌아온 경우).
// 이름이 정확히 같은 모델의 답만 본다(exact = 기억에 적어 둔 '그 고침이 따른 답의 모델 이름') — 꼬리표만 다른 모델([1m])은 다른 강도 칸을 쓸 수 있어, 그 답은 이 칸의 창이 낡았는지를
// 말해 주지 않는다(구현 검증 3회차: [1m] 모델의 xhigh 답이 기본 모델 칸의 기억을 풀었다). 이름을 적어 두지 않은 기억은 꼬리표를 떼고 견준다
function answeredOtherEffortSince(trail: EffortTrail, exact: string | undefined, key: string, stale: string, at: number): boolean {
  const mine = (model: string): boolean => (exact !== undefined ? model === exact : normModelKey(model) === key);
  const last = trail.last;
  if (last && last.ts > at && mine(last.model) && last.effort !== stale) return true;
  const seen = trail.seen || {};
  return Object.keys(seen).some((k) => { const i = k.lastIndexOf("|"); return i > 0 && mine(k.slice(0, i)) && k.slice(i + 1) !== stale && seen[k] > at; });
}
// 그 답이 '그 칸을 고칠 때 이미 열려 있던 창의 답'일 수 있는가 — 믿기 시작하는 때(until)가 아직 없으면 모든 답, 있으면 그 전에 시작된 차례의 답(turnAt = 그 답이 속한 차례가 시작된 때 · 모르면 0).
// 답이 온 때가 아니라 차례가 시작된 때로 가른다 — 모델을 고르기 전에 보낸 말의 답은 늦게 와도 고르기 전의 모델로 나간다(구현 검증 4회차: 그 늦은 답이 고른 뒤의 답으로 저장됐다)
const fromStaleWindow = (p: OpenFixPart, turnAt: number): boolean => p.until === undefined || !(turnAt >= p.until);
// 이번에 '다시 연 직후에 고친 칸'을 기억에 더한다 — prev = 지금 살아 있는 기억(openFixNow 로 가른 것) · cell = 강도를 적은 칸의 정확한 이름 · answeredModel = 그 고침이 따른 답의 모델 이름 그대로.
// 같은 칸의 기억이 이미 있고 이 창이 그때 이미 열려 있었으면(until 없음) 고치기 전 값은 처음 것 그대로 두고 지키는 값만 새 값으로 바꾼다 — 이 창이 쓰는 값은 처음의 고치기 전 값이다.
// 그 밖에는 새로 적는다(고치기 전 값 = 방금 고치기 직전의 값 = 이 창이 켜질 때 읽었을 값 · 같은 모델의 다른 이름 칸의 기억은 갈아 끼운다). 다른 칸의 기억은 건드리지 않는다
export function openFixWith(prev: OpenFix | undefined, e: FollowEffortPlan, m: FollowModelPlan, cell: string | undefined, nowMs: number, answeredModel?: string): OpenFix | undefined {
  let parts: OpenFixPart[] = prev ? [...prev] : [];
  const put = (part: OpenFixPart): void => {
    const mine = parts.find((p) => p.cell === part.cell && p.until === undefined);
    if (mine) { parts = parts.map((p) => (p === mine ? { ...mine, to: part.to } : p)); return; }
    parts = parts.filter((p) => p.cell !== part.cell && !(part.key !== undefined && p.key === part.key));
    parts.push(part);
  };
  if (e.act === "write" && e.atOpen && cell) put({ cell: "e:" + cell, key: e.key, ...(answeredModel ? { model: answeredModel } : {}), stale: e.from, to: e.level, at: nowMs });
  if (m.act === "write" && m.atOpen) put({ cell: "model", stale: m.from, to: m.model, at: nowMs });
  return parts.length ? parts : undefined;
}
// 살아 있는 기억이 지키는 칸을 하네스가 스스로 다시 적으면(창이 켜진 뒤의 답을 따라 — 막히지 않은 답이다) 그 칸의 기억은 거둔다: 지키던 고침이 새 값으로 바뀌었다.
// 남겨 두면 프로젝트 값이 나중에 우연히 처음 고친 값으로 돌아왔을 때 옛 기억이 되살아나 그 뒤의 정상 변경을 막는다(구현 검증 5회차: [1m] 모델이 high → xhigh → medium 으로 바꿨는데 medium 이 막혔다)
export function supersedeOpenFix(prev: OpenFix | undefined, e: FollowEffortPlan, m: FollowModelPlan, cell: string | undefined): OpenFix | undefined {
  if (!prev) return prev;
  const rest = prev.filter((p) => !((e.act === "write" && !!cell && p.cell === "e:" + cell) || (m.act === "write" && p.cell === "model")));
  return rest.length ? rest : undefined;
}
// 따라가기의 '뒤의 기록 쓰기'가 실패한 뒤의 뒷정리 — cur = 지금 기록 · planned = 그때 남은 앞 기록 · done = 쓰려던 뒤 기록. 돌려주는 값 = 적을 기록(없으면 null = 고칠 것 없음).
// 지금 기록이 앞 기록 그대로면 뒤 기록으로 바꾼다. 그사이 다른 칸이 바뀌었으면(직접 고름 · 처음 볼 때 기억) 통째로 덮지도, 통째로 포기하지도 않고, 앞 기록이 미리 적어 둔 것 가운데
// 뒤 기록에는 없는 것만 거둔다 — 쓸 칸의 소유(풀기가 지워도 되는 칸의 목록) · 적은 때 · 다시 연 직후에 고칠 칸의 기억. 그 칸을 그사이 누가 '실제로' 다시 적었으면 그 칸의 소유는
// 손대지 않는다(새로 생긴 소유다). 실제로 적었다는 근거 = 하네스가 스스로 적은 때가 달라짐(쓰지 못하면 뒤 기록이 거둔다) · 또는 직접 고른 때가 달라졌고 그 고정이 실패로 끝나지 않음
// (직접 고정은 쓰기가 거절돼도 고른 때를 남기고 실패 이유를 적는다). 근거가 없으면 소유를 거둔다 — 풀기가 하네스가 쓰지 않은 값을 지우는 쪽보다, 쓴 값을 하나 남기는 쪽이 안전하다.
// (구현 검증 5회차: 통째로 포기했더니 쓰지 못한 칸의 소유가 남아 '풀기'가 사용자가 저장한 값까지 지웠다 · 6회차: 고른 때가 달라진 것만으로 '다시 적었다'고 보아, 그 직접 고정도 거절된 경우에 같은 일이 났다)
export function settleFailedPost(cur: PinRecord | undefined, planned: PinRecord, done: PinRecord): PinRecord | null {
  if (!cur) return null;
  if (JSON.stringify(cur) === JSON.stringify(planned)) return done;
  const autoOf = (r: PinRecord, k: string): number | undefined => (r.auto || {})[k], pickOf = (r: PinRecord, k: string): number | undefined => (r.picks || {})[k];
  const rewritten = (k: string): boolean => autoOf(cur, k) !== autoOf(planned, k) || (pickOf(cur, k) !== pickOf(planned, k) && !cur.error);
  const out: PinRecord = { ...cur, efforts: [...(cur.efforts || [])] };
  let changed = false;
  for (const k of planned.efforts || []) {
    if (!(done.efforts || []).includes(k) && out.efforts.includes(k) && !rewritten("e:" + k)) { out.efforts = out.efforts.filter((x) => x !== k); changed = true; }
  }
  if (planned.model && !done.model && out.model && !rewritten("model")) { delete out.model; changed = true; }
  const pa = planned.auto || {}, da = done.auto || {};
  for (const k of Object.keys(pa)) {
    if (pa[k] === da[k] || (cur.auto || {})[k] !== pa[k]) continue;
    const a = { ...(out.auto || {}) };
    if (da[k] === undefined) delete a[k]; else a[k] = da[k];
    out.auto = a; changed = true;
  }
  if (out.auto && !Object.keys(out.auto).length) delete out.auto;
  const idOf = (p: OpenFixPart): string => p.cell + "|" + p.at;
  const kept = new Set((Array.isArray(done.openFix) ? done.openFix : []).map(idOf));
  const added = new Set((Array.isArray(planned.openFix) ? planned.openFix : []).map(idOf).filter((id) => !kept.has(id)));
  if (added.size && Array.isArray(out.openFix)) {
    const rest = out.openFix.filter((p) => !added.has(idOf(p)));
    if (rest.length !== out.openFix.length) { if (rest.length) out.openFix = rest; else delete out.openFix; changed = true; }
  }
  return changed ? out : null;
}
// 지금 살아 있는 기억과, 기록을 고쳐 적어야 하는지 — lastAnyTs = 이 프로젝트 대화의 마지막 답 시각(강도 칸이 없는 답 포함) · openedAtMs = 이 창이 켜진 때 ·
// modelCmd = 이 대화에서 사용자가 모델을 고른 마지막 기록(Claude Code 가 스스로 적은 모델 선택 줄 · 없으면 비움) — 공용 설정 값이 이미 그 모델이면 고정 기록에는 고른 흔적이 남지 않는다
export type ModelCmdAt = { model: string; ts: number };
export type OpenFixState = { fix: OpenFix | undefined; changed: boolean };
export function openFixNow(rec: PinRecord | undefined, trail: EffortTrail, lastAnyTs: number, openedAtMs: number, modelCmd?: ModelCmdAt | null, familyOf?: (m: string) => string): OpenFixState {
  const raw = rec ? rec.openFix : undefined;
  if (raw === undefined) return { fix: undefined, changed: false };
  if (!rec || rec.released || !Array.isArray(raw)) return { fix: undefined, changed: true }; // 풀어 둔 프로젝트는 기억을 쓰지 않는다 · 알 수 없는 꼴은 버린다
  const picks = rec.picks || {};
  const pickedAfter = (k: string, at: number): boolean => typeof picks[k] === "number" && picks[k] > at;
  // 모델 선택 줄은 이름을 역따옴표로 싸서 적는다(실측 2026-11-29 'Set model to `claude-fable-5-2`') — 싸개를 떼고 견준다
  const cmdModel = modelCmd ? String(modelCmd.model).replace(/^[`'"\s]+|[`'"\s]+$/g, "") : "";
  let changed = raw.length === 0;
  const out: OpenFixPart[] = [];
  for (const part of raw) {
    if (!part || typeof part.cell !== "string" || typeof part.stale !== "string" || !Number.isFinite(part.at)) { changed = true; continue; }
    let until = part.until === undefined && openedAtMs > part.at ? openedAtMs : part.until; // 이 칸을 고친 뒤에 처음 켜진 창
    // 모델 칸: 사용자가 고친 뒤에 이 대화에서 '고치기 전 모델'을 일부러 고른 기록이 있으면, 그 줄의 때부터의 답은 믿는다(공용 값이 이미 그 모델이라 고정 기록에 고른 흔적이 없는 경우 · 구현 검증 2회차).
    //  기억을 그 자리에서 지우지는 않는다 — 고르기 전에 나온 답은 여전히 낡은 창의 답이다(구현 검증 3회차: 지웠더니 새 답이 오기도 전에, 고르기 전의 다른 판 답이 저장됐다)
    const chosenAt = part.cell === "model" && !!modelCmd && Number.isFinite(modelCmd.ts) && modelCmd.ts > part.at && !!familyOf && sameModelName(cmdModel, part.stale, familyOf) ? modelCmd.ts : undefined;
    if (chosenAt !== undefined && (until === undefined || chosenAt < until)) until = chosenAt;
    const picked = pickedAfter("*", part.at) || pickedAfter(part.cell, part.at); // 직접 고정은 고른 이름 그대로의 칸에 적는다 — 꼬리표만 다른 칸의 선택은 다른 칸의 일
    const movedOn = part.key !== undefined && answeredOtherEffortSince(trail, part.model, part.key, part.stale, part.at); // 고친 뒤에 다른 강도로 답한 적이 있으면 그 대화는 낡은 강도에 묶여 있지 않다
    // 믿기 시작한 때부터 '새로 시작된 차례'의 답이 왔을 때 푼다(마지막 사람 말이 그때 이후이고, 그 말 뒤에 답이 있음) — 그 전에 보낸 말의 늦은 답으로는 풀지 않는다
    const trusted = until !== undefined && typeof trail.promptAt === "number" && trail.promptAt >= until && lastAnyTs >= trail.promptAt;
    if (picked || movedOn || trusted) { changed = true; continue; }
    if (until !== part.until) changed = true;
    out.push(until === undefined ? part : { ...part, until });
  }
  return { fix: out.length ? out : undefined, changed };
}
// 고치기 전 값으로 돌던 창의 답이 고친 칸의 '고치기 전 값'과 같으면, 그 값으로 되돌리려는 계획은 버린다(나머지 계획은 그대로).
// 그 고침이 프로젝트에 그대로 있을 때만이다(계획의 '지금 값' = 기억의 '고쳐 적은 값') — 파일을 고치지 못했거나 그 뒤에 값이 달라졌으면 지킬 고침이 없으므로 막지 않는다
// (구현 검증 3회차: 파일 쓰기가 거절되고 기억을 거두는 기록 쓰기까지 실패하면, 고친 적 없는 값의 기억이 그 뒤의 정상 저장을 막았다)
export function holdStaleSession(fix: OpenFix | undefined, e: FollowEffortPlan, m: FollowModelPlan, turnAt: number, familyOf: (m: string) => string): { e: FollowEffortPlan; m: FollowModelPlan } {
  const parts = fix || [];
  const ew = e.act === "write" ? e : null, mw = m.act === "write" ? m : null;
  const holdE = !!ew && parts.some((p) => p.key !== undefined && p.key === ew.key && p.stale === ew.level && (p.to === undefined || p.to === ew.from) && fromStaleWindow(p, turnAt));
  const holdM = !!mw && parts.some((p) => p.cell === "model" && sameModelName(mw.model, p.stale, familyOf) && (p.to === undefined || sameModelName(mw.from, p.to, familyOf)) && fromStaleWindow(p, turnAt));
  return { e: holdE ? { act: "none", why: "stale-session" } : e, m: holdM ? { act: "none", why: "stale-session" } : m };
}
// 그 칸이 마지막으로 적힌 때 — 직접 고른 시각(picks)과 하네스가 스스로 적은 시각(auto) 가운데 늦은 쪽. 강도 칸은 꼬리표만 다른 이름도 같은 모델로 본다. 기록이 없으면 0(= 언제 적혔는지 모르는 옛 값)
export function lastWriteFor(rec: PinRecord | undefined, cell: "model" | { effortOf: string }): number {
  if (!rec) return 0;
  let t = 0;
  for (const m of [rec.picks, rec.auto]) {
    if (!m) continue;
    for (const k of Object.keys(m)) {
      const v = m[k];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      const hit = cell === "model" ? k === "model" : k.startsWith("e:") && normModelKey(k.slice(2)) === normModelKey(cell.effortOf);
      if (hit && v > t) t = v;
    }
  }
  return t;
}
// 하네스가 스스로 적은 칸에 적은 때를 남긴다(직접 고른 시각 picks 는 건드리지 않음)
export function stampAuto(rec: PinRecord, change: ChoiceChange, ts: number): PinRecord {
  if (!Number.isFinite(ts)) return rec;
  const auto: Record<string, number> = { ...(rec.auto || {}) };
  if (change.model) auto.model = ts;
  for (const k of Object.keys(change.efforts)) if (change.efforts[k]) auto["e:" + k] = ts;
  return { ...rec, auto };
}
// 따라가기가 쓸 변경 — 쓰는 곳은 늘 프로젝트 전용 파일이고, 칸 이름은 프로젝트 설정 두 파일(전용·공유)에 이미 있는 그 모델의 칸 이름 그대로(없으면 정식 이름).
// 전용 파일에 꼬리표가 붙은 칸이 있으면 그 칸을 고쳐야 다시 열 때 값이 바뀌고, 공유 파일에만 그 칸이 있으면 전용 파일에도 같은 이름으로 적어야 한다 —
// 다른 이름으로 적으면 이름이 둘이 되어 다음 고침을 스스로 막는다(구현 검증 4회차: 공유 파일의 [1m] 칸을 따라가며 전용 파일에 기본 이름 칸을 새로 만들었다)
export function followChange(e: FollowEffortPlan, m: FollowModelPlan, local: SettingsLayer, project?: SettingsLayer): ChoiceChange | null {
  const change: ChoiceChange = { efforts: {} };
  let any = false;
  if (e.act === "write") {
    const names = projectEffortCellNames(project ? [local, project] : [local], e.key); // 계획 단계에서 둘 이상이면 이미 '손대지 않음' — 여기 오면 없거나 하나
    change.efforts[names.length === 1 ? names[0] : e.key] = e.level; any = true;
  }
  if (m.act === "write") { change.model = m.model; any = true; }
  return any ? change : null;
}
// ★잠금을 못 잡아 대기 칸에 미뤄 둔 직접 선택과 따라가기의 순서는 여기서 다루지 않는다(알고 둔 한계 — DECISIONS D-2026-12-03-cc-follow).
//  미뤄 둔 옛 선택이 뒤늦게 옮겨지면 그사이 따라가기가 적은 값을 덮을 수 있다(고정 기록 잠금이 1초 넘게 잡힌 채 창이 포커스를 잃고, 그사이 사용자가 다시 고른 값으로 답이 나간 경우).
//  그 뒤 사람 말의 답이 오면 따라가기가 다시 맞추고, 그 전에 창을 닫으면 다음에 열 때 '보내기 전에 확인' 알림이 말한다.
//  '낡은 대기 선택 버리기'를 세 번 넣어 봤으나(구현 검증 4·5·6회차) 그때마다 직접 선택이 해야 할 다른 일 — 다른 이름의 칸에 적기 · 전용 칸을 새로 만들기·지우기 · 모델 이름 바꾸기 —
//  까지 버리는 구멍이 새로 나와 걷어냈다. 대기 칸의 선택은 '값'만이 아니라 '어느 파일의 어느 칸이 그 값을 정하는가'까지 바꾸므로, 값이 같아 보인다는 이유로 버릴 수 없다.
//  고른 시각의 근거를 다시 짤 때(대기 칸이 남은 동안 다시 고른 값을 읽지 못하는 종전 동작과 함께) 본다.
// 계획의 신원(무엇을 무엇으로) — 잠금 안에서 다시 세운 계획이 같은 것인지 견주고, 쓰지 못한 계획을 잠깐 되풀이하지 않는 데 쓴다(followRetryDue)
export function followPlanSig(e: FollowEffortPlan, m: FollowModelPlan): string {
  return (e.act === "write" ? "e:" + e.key + "=" + e.from + ">" + e.level : "e-") + "|" + (m.act === "write" ? "m:" + m.from + ">" + m.model : "m-");
}
// 쓰지 못한 계획을 언제 다시 해 볼 것인가 — 성공한 고침은 표식을 남기지 않는다(고친 뒤에는 값이 같아 계획이 사라진다). 그래야 같은 창에서 나중에 다시 필요해진 같은 고침이 막히지 않는다(구현 검증 2회차).
// 실패한 계획만 적어 두고 retryMs 가 지나면 다시 해 본다(파일이 잠깐 바빴던 경우 · git 이 관리하는 파일처럼 계속 안 되는 경우는 1분에 한 번만)
export type FollowFail = { sig: string; at: number };
export function followRetryDue(fail: FollowFail | undefined, sig: string, nowMs: number, retryMs: number): boolean {
  return !fail || fail.sig !== sig || !(nowMs - fail.at < retryMs);
}


export type CellOutcome = "written" | "skipped-existing";
export type AutoWant = { effort?: { key: string; level: string }; model?: string };

// 칸이 없을 때만 넣는다 — 이미 있으면(같은 모델의 다른 표기 칸 · 프로젝트 맨 위 effortLevel 포함) 건너뜀. 다른 항목은 건드리지 않는다.
export function mergeIfAbsent(raw: string | null, want: AutoWant): { ok: true; text: string; changed: boolean; effort?: CellOutcome; model?: CellOutcome } | { ok: false; why: "unreadable" } {
  const j = parseProjectFile(raw);
  if (!j) return { ok: false, why: "unreadable" };
  const out: { effort?: CellOutcome; model?: CellOutcome } = {};
  let changed = false;
  if (want.effort) {
    const ms = j.modelSettings && typeof j.modelSettings === "object" ? j.modelSettings : null;
    const has = (typeof j.effortLevel === "string" && j.effortLevel) || (ms && Object.keys(ms).some((k) => normModelKey(k) === want.effort!.key && ms[k] && typeof ms[k].effortLevel === "string" && ms[k].effortLevel));
    if (has) out.effort = "skipped-existing";
    else {
      if (!ms) j.modelSettings = {};
      j.modelSettings[want.effort.key] = { ...(j.modelSettings[want.effort.key] || {}), effortLevel: want.effort.level };
      out.effort = "written"; changed = true;
    }
  }
  if (want.model) {
    if (typeof j.model === "string" && j.model.trim()) out.model = "skipped-existing";
    else { j.model = want.model; out.model = "written"; changed = true; }
  }
  return { ok: true, text: changed ? renderLike(raw, j) : (raw || ""), changed, ...out };
}

// 이 작업 폴더의 프로젝트 파일에 '없을 때만' 쓴다. 결과는 칸마다 written / skipped-existing, 또는 실패(이유). 실제로 쓴 칸만 호출자가 소유로 기록한다.
// recheck(want) = 쓰기 직전마다 설정 세 층(로컬·공유·사용자)을 다시 읽어 계획을 다시 세우고 '여전히 쓸 칸'만 돌려준다 — 판단 뒤(git 확인 중 등)
// 공유 프로젝트 파일에 사용자가 값을 넣었거나 상한·별칭 칸이 생겼으면 그 칸은 쓰지 않는다(로컬 값이 공유 값을 가리지 않게 · 구현 검증 1회차 f-6ea9f454).
export function applyAutoRemember(ws: string, want: AutoWant, replace: PinReplace = replaceIfSame, guard: (ws: string) => { ok: boolean; why?: string } = projectPinGitGuard, recheck?: (w: AutoWant) => AutoWant): { ok: true; effort?: CellOutcome; model?: CellOutcome } | { ok: false; why: string } {
  const file = projectLocalFile(ws);
  // 다시 판단해 빠진 칸은 '쓰지 않음'(skipped-existing — 소유 기록 안 함)으로 돌려준다
  const dropped = (w: AutoWant, m: { effort?: CellOutcome; model?: CellOutcome }) => ({ effort: want.effort ? (w.effort ? m.effort : "skipped-existing" as CellOutcome) : undefined, model: want.model ? (w.model ? m.model : "skipped-existing" as CellOutcome) : undefined });
  const first = readRaw(file);
  if (!first) return { ok: false, why: "unreadable" };
  const w0 = recheck ? recheck(want) : want;
  const m0 = mergeIfAbsent(first.raw, w0);
  if (!m0.ok) return { ok: false, why: m0.why };
  if (!m0.changed) return { ok: true, ...dropped(w0, m0) };
  const g = guard(ws); // 오래 걸릴 수 있는 git 확인을 먼저 끝내고, 합치기는 그 뒤 최신 내용으로
  if (!g.ok) return { ok: false, why: g.why || "guard" };
  for (let i = 0; i < 3; i++) {
    const cur = readRaw(file);
    if (!cur) return { ok: false, why: "unreadable" };
    const w = recheck ? recheck(want) : want;
    const m = mergeIfAbsent(cur.raw, w);
    if (!m.ok) return { ok: false, why: m.why };
    if (!m.changed) return { ok: true, ...dropped(w, m) };
    const r = replace(file, cur.raw, m.text);
    if (r === "ok") return { ok: true, ...dropped(w, m) };
    if (r === "failed") return { ok: false, why: "write-failed" };
  }
  return { ok: false, why: "busy" }; // 계속 바뀌면 덮어쓰지 않는다
}

// 같은 계획을 되풀이해 쓰지 않게 — 작업 폴더별 마지막 시도 표식
export function autoPlanSig(e: AutoEffortPlan, m: AutoModelPlan): string {
  return (e.act === "write" ? "e:" + e.key + "=" + e.level : "e-") + "|" + (m.act === "write" ? "m:" + m.model : "m-");
}

// ── 직접 선택·풀기의 순서(구현 검증 f-6d10e2a8) ──
// 잠금을 못 잡아 대기한 선택은 늦게 옮겨진다. 그사이 같은 폴더·같은 칸에 더 늦은 선택(다른 창)이나 풀기가 끝났으면 옛 선택으로 덮지 않는다.
// 시각은 '사용자가 고른 시각'(선택 = 공용 설정 파일이 바뀐 시각 · 풀기 = 잠금 안에서 프로젝트 파일의 풀기를 마친 시각 — 그보다 먼저 고른 대기 선택은 풀기에 밀림) — 옮겨 적은 시각이 아니라서, 두 창이 모두 대기했다가 거꾸로 옮겨져도 늦게 고른 쪽이 남는다.
// 자동 기억은 이 시각을 남기지 않는다(직접 고른 값이 자동 기억보다 우선 · 자동 기억은 시각을 그대로 넘김).
export function pickCells(change: ChoiceChange): string[] {
  return [...(change.model !== undefined ? ["model"] : []), ...Object.keys(change.efforts).map((k) => "e:" + k)];
}
export function isStalePick(rec: PinRecord | undefined, change: ChoiceChange, choiceTs: number): boolean {
  const p = rec && rec.picks;
  if (!p || !Number.isFinite(choiceTs)) return false;
  const all = typeof p["*"] === "number" ? p["*"] : 0;
  return pickCells(change).some((c) => Math.max(all, typeof p[c] === "number" ? p[c] : 0) > choiceTs);
}
export function stampPick(rec: PinRecord, change: ChoiceChange, choiceTs: number): PinRecord {
  if (!Number.isFinite(choiceTs)) return rec;
  const picks = { ...(rec.picks || {}) };
  for (const c of pickCells(change)) picks[c] = Math.max(typeof picks[c] === "number" ? picks[c] : 0, choiceTs);
  return { ...rec, picks };
}
