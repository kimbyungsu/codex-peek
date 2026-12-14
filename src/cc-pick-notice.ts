/*
 * [D-2026-12-14-cc-pick-notice] 같은 모델을 다시 골라도 그 순간 안내한다 — 사용자 결정 5c65a5ad33a1464f(= 고른 순간 안내만 · 고정은 다음 답이 한다).
 *
 * 사정(2026-12-13 코덱드라이버 실보고): Claude Code 의 모델 고르기는 모든 프로젝트가 함께 쓰는 공용 설정 파일에 그 값을 적는다. 하네스는 그 파일의 값이 바뀌는 것으로
 *  고른 순간을 알아채 그 프로젝트 전용 설정에 옮겨 적는데(D-2026-11-04-cc-effort-pin), 다른 프로젝트 창이 이미 같은 모델을 적어 두었으면 바뀌는 것이 없어 알아채지 못한다.
 *  그동안 그 프로젝트 전용 설정에는 옛 모델이 남아, 다음 답이 오기 전에 창을 다시 열면 옛 모델로 열린다(다음 답이 오면 D-2026-12-03-cc-follow 가 맞춘다).
 *  값을 짐작해 바로 고정하는 길(2026-12-13 시도)은 Claude Code 가 저장을 미루는 경우를 틀림없이 가리지 못해 뺐다(D:/codex-peek/_backups/wip-cc-log-pick-2026-12-13).
 * 그래서 고른 '순간'만 이 창의 Claude Code 기록 줄로 알아채고(고른 값은 기록에 가려져 있어 쓰지 않는다), 고정은 하지 않고 안내만 한다.
 *
 * 안내가 말하는 것 — 그 순간의 사실(이 프로젝트의 고정 모델은 지금 X)과, 다른 모델을 골랐다면 그 모델로 대화를 이어 갈 때 하네스가 답을 보고 고정을 맞춘다는 것.
 *  '첫 답에 고정' · '그 전에 다시 열면 옛 모델' 같은 약속은 하지 않는다(아래 pickNoticeText 의 까닭 · 구현 검증 1회차).
 * 안내가 뜨는 때 — 하네스가 답을 보고 고정을 맞출 수 있는 경우만. 다음 답 따라가기(src/cc-remember.ts followModelPlan ·
 *  src/extension.ts maybeFollowCc)가 건너뛰는 경우를 같은 잣대로 거른다:
 *  · 이 창의 Claude Code 기록에 '모델 고름' 줄이 새로 붙고 2초가 지났다 — 공용 값이 바뀐 고르기는 그사이 기존 경로가 고정하고 '고정했어요'를 알리므로
 *    그때는 아래 비교가 '같음'이 된다. 기존 경로가 옮겨 적기를 기다리는 중이면(대기 칸) 그 프로젝트는 안내하지 않는다.
 *  · 프로젝트별 고정이 켜져 있고 · 이 창의 작업 폴더이며 · 풀어 둔 프로젝트가 아니다
 *  · 프로젝트 설정 두 파일(전용 · 공유)을 읽을 수 있고, 그 프로젝트에 고정된 모델 값이 있다(없으면 공용 값을 따르므로 어긋날 것이 없다)
 *  · 그 모델 칸에 '다시 연 직후 고친 기억'이 없다(있으면 따라가기가 그 답을 낡은 창의 답으로 보고 고치지 않을 수 있다 — 그런 기억이 하나라도 있으면 안내하지 않는다)
 *  · 공용 설정의 모델 값을 읽을 수 있고, 그 값이 프로젝트의 고정 모델과 '다르다'고 말할 수 있다(같거나 견줄 수 없으면 안내하지 않는다)
 *  · 그 프로젝트 전용 설정 파일이 git 에 올라가 있지 않다(올라가 있으면 따라가기가 쓰지 않는다) — 기존 검사(projectPinGitGuard)는 제외 목록에 한 줄을 적기도 하므로
 *    부르지 않고, 그 가운데 읽기만 하는 판정을 뒤에서(창을 붙잡지 않게) 따로 한다
 * 고른 시각이 15초보다 오래됐으면(창이 오래 바빴던 경우) 늦은 안내는 하지 않는다. git 판정은 뒤에서 돌므로, 끝난 뒤 안내 직전에 새로 붙은 기록 줄을 한 번 더 읽고
 * 위 조건을 모두 다시 본다(stillNoticeAfterGit). 띄운 뒤에도 10초 동안 1초마다 다시 보고 사실이 아니게 되면 바로 거둔다(keepPickNotice) — 다른 고정 알림이 뜰 때도 거둔다.
 * 기록 줄의 꼴은 Claude Code 2.1.346 실측('Received message from webview: … "request":{"type":"set_model" …'). 꼴이 바뀌면 안내가 뜨지 않을 뿐 다른 동작은 그대로다.
 * 이 파일은 vscode 에 기대지 않는다(시험이 그대로 불러 쓴다).
 */
import { normModelKey } from "./cc-effort";

export const PICK_SETTLE_MS = 2000;            // 고른 뒤 이만큼 지나 판단한다 — 공용 값이 바뀐 고르기는 그사이 기존 경로(0.75초마다)가 고정한다
export const PICK_MAX_AGE_MS = 15000;          // 이보다 오래된 고르기는 안내하지 않는다(늦은 안내는 헷갈린다)
export const PICK_NOTICE_SHOW_MS = 10000;      // 안내를 상태 줄에 두는 시간 — 그동안에도 사실이 아니게 되면 바로 거둔다(keepPickNotice)
export const LOG_TAIL_MAX_BYTES = 512 * 1024;  // 한 번에 읽는 새 글의 상한 — 넘으면 끝쪽만 읽는다

// 기록 한 줄이 '모델 고름' 화면 요청이면 그 시각(줄 머리의 이 컴퓨터 시각 · 밀리초까지) — 아니면 null.
// 사람이 입력한 글 안에 같은 글자가 있어도 그 안의 따옴표는 역슬래시로 감싸여 남으므로 맞지 않는다.
const PICK_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3}) \[\w+\] Received message from webview: \{.*"request":\{"type":"set_model"[,}]/;
export function pickTimeOf(line: string): number | null {
  const m = PICK_RE.exec(String(line || ""));
  if (!m) return null;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]).getTime();
  return Number.isFinite(t) ? t : null;
}

// 새로 붙은 글만 읽는 자리 — 켜질 때는 파일 끝에서 시작한다(켜지기 전의 고르기는 보지 않음).
// 파일이 줄어들었으면(새로 만들어짐) 처음부터. 끝나지 않은 마지막 줄은 다음 번에 이어 붙인다. 아직 없던 파일이 나중에 생기면 처음부터가 곧 새 글이다.
export type LogTailState = { offset: number; carry: string; started: boolean };
export function newTail(): LogTailState { return { offset: 0, carry: "", started: false }; }
export type TailIo = { size: (file: string) => number | null; read: (file: string, from: number, len: number) => string | null };
export function readNewLines(st: LogTailState, file: string, io: TailIo): string[] {
  const size = io.size(file);
  if (size === null) { if (!st.started) { st.started = true; st.offset = 0; st.carry = ""; } return []; }
  if (!st.started) { st.started = true; st.offset = size; st.carry = ""; return []; }
  if (size < st.offset) { st.offset = 0; st.carry = ""; }
  if (size === st.offset) return [];
  let from = st.offset;
  let jumped = false;
  if (size - from > LOG_TAIL_MAX_BYTES) { from = size - LOG_TAIL_MAX_BYTES; jumped = true; }
  const text = io.read(file, from, size - from);
  if (text === null) return []; // 다음 번에 같은 자리부터 다시
  st.offset = size;
  const all = (jumped ? "" : st.carry) + text;
  const parts = all.split("\n");
  st.carry = parts.pop() || "";
  if (jumped && parts.length) parts.shift(); // 건너뛴 자리의 첫 줄은 중간부터라 버린다
  return parts.map((l) => l.replace(/\r$/, ""));
}

// 두 모델 이름이 같은 모델인가 — 다음 답 따라가기(followModelPlan)와 같은 잣대: 정식 이름(claude-…)끼리는 꼬리표([1m] 등)를 떼고 견주고,
// 별칭(opus 등)이 섞이면 계열로 견준다. 계열을 모르거나 이름이 비었으면 '모름'(같다고도 다르다고도 하지 않는다).
export type ModelCompare = "same" | "diff" | "unknown";
export function compareModels(a: string, b: string, familyOf: (m: string) => string): ModelCompare {
  const x = String(a || "").trim(), y = String(b || "").trim();
  if (!x || !y) return "unknown";
  if (/^claude-/i.test(x) && /^claude-/i.test(y)) return normModelKey(x) === normModelKey(y) ? "same" : "diff";
  const fx = familyOf(x), fy = familyOf(y);
  if (!fx || !fy) return "unknown";
  return fx === fy ? "same" : "diff";
}

export type LayerState = "absent" | "read" | "unreadable";
export type PickNoticePlan =
  | { show: true; model: string }
  | { show: false; why: "off" | "no-ws" | "released" | "pending" | "unreadable" | "no-pin" | "held" | "unknown" | "same" };
// 고른 순간 안내를 띄울지(git 판정 전까지) — 위 머리글의 조건을 차례대로. model = 안내가 말하는 '이 프로젝트의 고정 모델'
//  pending = 기존 경로가 그 프로젝트의 옮겨 적기를 기다리는 중(곧 '고정했어요'가 뜬다)
export function planPickNotice(i: {
  enabled: boolean; own: boolean; released: boolean; pending: boolean;
  local: LayerState; project: LayerState; projectModel: string | null;
  heldModel: boolean; shared: LayerState; sharedModel: string;
  familyOf: (m: string) => string;
}): PickNoticePlan {
  if (!i.enabled) return { show: false, why: "off" };
  if (!i.own) return { show: false, why: "no-ws" };
  if (i.released) return { show: false, why: "released" };
  if (i.pending) return { show: false, why: "pending" };
  if (i.local === "unreadable" || i.project === "unreadable") return { show: false, why: "unreadable" };
  const pm = String(i.projectModel || "").trim();
  if (!pm) return { show: false, why: "no-pin" };
  if (i.heldModel) return { show: false, why: "held" };
  if (i.shared !== "read") return { show: false, why: "unknown" };
  const c = compareModels(pm, i.sharedModel, i.familyOf);
  if (c === "same") return { show: false, why: "same" };
  if (c === "unknown") return { show: false, why: "unknown" };
  return { show: true, model: pm };
}

// 그 프로젝트 전용 설정 파일을 따라가기가 쓸 수 있는가 — projectPinGitGuard 의 판정 가운데 읽기만 하는 부분(제외 목록에 적는 일은 하지 않는다).
//  ok = git 저장소가 아님(.git 도 없음) · 무시 대상 · 아직 무시 대상이 아니어도 제외 목록 자리를 알 수 있음(따라가기가 쓸 때 거기에 한 줄을 적는다)
//  tracked = 이미 git 에 올라가 있음 · unknown = git 을 부를 수 없거나 답이 이상함(따라가기도 이때는 쓰지 않는다)
export type GitRun = (args: string[]) => Promise<{ status: number | null; stdout: string }>;
export async function gitGuardReadOnly(run: GitRun, hasDotGit: () => boolean): Promise<"ok" | "tracked" | "unknown"> {
  const rel = ".claude/settings.local.json";
  const inside = await run(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return hasDotGit() ? "unknown" : "ok";
  const tracked = await run(["ls-files", "--error-unmatch", "--", rel]);
  if (tracked.status === 0) return "tracked";
  if (tracked.status === null) return "unknown";
  const ign = await run(["check-ignore", "-q", "--", rel]);
  if (ign.status === 0) return "ok";
  if (ign.status !== 1) return "unknown";
  const prefix = await run(["rev-parse", "--show-prefix"]);
  const ex = await run(["rev-parse", "--git-path", "info/exclude"]);
  if (prefix.status !== 0 || ex.status !== 0 || !ex.stdout.trim()) return "unknown";
  return "ok";
}

// git 판정이 끝난 뒤 안내 직전에 다시 본다(판정은 뒤에서 돌므로 그사이 바뀐 것) — 더 새 고르기가 있으면 그것이 따로 판단되므로 이 안내는 버린다 ·
// 15초가 지났거나 · 이 창이 앞에 있지 않거나 · 대시보드가 보는 작업 폴더가 바뀌었거나 · 조건을 다시 계산한 결과(풀기 · 기존 경로의 고정 · 파일 변화 등)가
// 안내하지 않음이거나 고정 모델이 달라졌으면 띄우지 않는다(구현 검증 1회차: 판정 중에 고정을 풀어도 옛 모델로 안내 · 다시 고르면 두 번 안내 · 15초 넘어 안내).
export function stillNoticeAfterGit(i: { t: number; nowMs: number; newerPickAt: number | null; focused: boolean; sameWs: boolean; firstModel: string; plan: PickNoticePlan }): boolean {
  if (i.newerPickAt !== null && i.newerPickAt > i.t) return false;
  if (i.nowMs - i.t > PICK_MAX_AGE_MS) return false;
  if (!i.focused || !i.sameWs) return false;
  return i.plan.show === true && i.plan.model === i.firstModel;
}

// 띄워 둔 안내를 그대로 둘지 — 안내가 떠 있는 동안 1초마다 본다. 상태 줄은 뒤에 뜬 짧은 알림(예: '고정했어요' 6초)이 사라지면 아직 시간이 남은
// 앞 알림을 다시 보여 주므로, 고정이 바뀌거나(기존 경로 · 따라가기) 풀렸는데 '지금 고정 모델은 X' 가 다시 보이지 않게 사실이 아니게 되는 즉시 거둔다
// (구현 검증 2회차: 저장이 미뤄진 고르기에서 '고정했어요'가 사라진 뒤 옛 모델 안내가 2.4초 다시 보였다 · 고정을 풀어도 남았다).
export function keepPickNotice(i: { nowMs: number; until: number; sameWs: boolean; shownModel: string; plan: PickNoticePlan }): boolean {
  if (i.nowMs >= i.until || !i.sameWs) return false;
  return i.plan.show === true && i.plan.model === i.shownModel;
}

// 안내 글 — 그 순간의 사실(이 프로젝트의 고정 모델)과 하네스가 할 일만 말한다. 고정 모델 이름은 프로젝트 설정에 적힌 그대로(다른 고정 알림과 같은 표기).
// 고른 값은 모르므로(기록에 가려짐) '다른 모델을 고르셨다면'으로 말한다. '첫 답에 고정' · '그 전에 다시 열면 옛 모델' 같은 약속은 하지 않는다 — 따라가기가
// 직전 답을 늦게 반영하면 첫 답은 보호 규칙에 걸려 다음 답에서 맞춰지고, Claude Code 가 저장을 미룬 고르기는 답보다 먼저 기존 경로가 고정할 수 있다(구현 검증 1회차).
// 한글 조사가 모델 이름의 끝소리에 기대지 않게 썼다.
export function pickNoticeText(model: string): { ko: string; en: string } {
  return {
    ko: `Claude: 이 프로젝트의 고정 모델은 지금 ${model} — 방금 다른 모델을 고르셨다면, 그 모델로 대화를 이어 가면 하네스가 답을 보고 이 프로젝트의 고정을 맞춰요`,
    en: `Claude: this project's pinned model is currently ${model} — if you just picked a different model, keep talking with it and the harness will update this project's pin from the answers`,
  };
}
