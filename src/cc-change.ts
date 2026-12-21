// ── 이 창에서 바꾼 Claude 모델·강도 — 바꾼 순간 알리고, 바꾸지 않았는데 달라지면 알린다(D-2026-12-21-cc-change-notice) ──
// 배경(사용자 2026-12-21 05:06): '계속 내가 원하지 않은 모델이나 추론값으로 대화를 이어나갈 때가 발생' — 바꾼 순간 경고를 띄우되, 같은 경고는 한 창에 한 번만(2026-12-20 12:45).
//  규칙 S-A ~ S-F 와 화면 글의 정본 = docs/CLAUDE-MODEL-EFFORT-WARNING-2026-12-20.md 6-5.
// 종전 방식의 근원 결함: '이 창에서 바꿨는가'를 모든 프로젝트가 함께 쓰는 공용 설정 파일의 변화와 창 포커스로 짐작했다. 그래서 ① 공용 값이 그대로인 바꾸기(max · 이미 저장된 값)는 알 수 없었고
//  ② max 로 가는 길에 Claude Code 가 잠깐 적었다 되돌린 값을 '고른 값'으로 기록했다(실측 2026-12-20 23:56 · 2026-12-21 09:20 코덱드라이버: high → max 를 'high 를 고름'으로 적고 고정)
//  ③ 다른 창의 늦은 저장이 이 창의 선택으로 보일 수 있었다.
// 지금 방식: '이 창에서 바꿨다'는 이 창의 Claude Code 기록 파일에 새로 붙은 요청 줄로 안다(설정 바꾸기 apply_settings · 모델 고름 set_model). 강도 고르기를 닫으면 적용값을 다시 읽는 줄
//  (get_applied_settings)이 붙는다 — 그때가 고르기가 끝난 때다. 값은 그 고르기를 시작하기 전과 끝난 뒤의 공용 값을 견줘 안다(도중 값은 보지 않는다). 기록에는 값이 가려져 있어 쓰지 않는다.
//  실측 Claude Code 2.1.346(줄은 적히는 즉시 파일에 나타난다 · 강도 단계 표시는 같은 고르기의 두 번째 바꾸기부터). 줄의 꼴이 바뀐 판이면 요청 줄을 하나도 못 읽으므로 종전 방식으로 물러선다(src/extension.ts).
// vscode 의존 없음 — 시험(tests/cc-change.test.js)이 out/cc-change.js 를 직접 부른다.
import { normModelKey, diffClaudeChoices, type ClaudeChoices, type EffortDrift, type EffortStart, type EffortTrail, type ReopenEffort } from "./cc-effort";

export const PICK_CLOSE_SETTLE_MS = 800;       // 고르기를 닫은 뒤(적용값 확인 줄) — 공용 파일 저장이 끝나기를 기다리는 시간(실측 저장은 바꾼 줄 뒤 0.1초 안)
export const MODEL_SETTLE_MS = 1500;           // 모델을 고른 뒤 — 대화 기록의 모델 바꿈 줄과 공용 파일 저장을 기다리는 시간
export const PICK_OPEN_MAX_MS = 10000;         // 닫힌 줄이 없을 때(고르기를 열어 둔 채 · 다른 설정) 이만큼 지나면 판단한다
export const OWN_WRITE_MAX_MS = 3000;          // 바꾼 줄 뒤 이만큼 지난 공용 파일의 저장은 이 창의 것으로 보지 않는다(다른 창의 저장일 수 있다)
export const SAID_LEAD_MS = 100;               // 대화 기록의 모델 바꿈 줄은 고른 줄 바로 뒤에 붙는다(실측 0.07 · 0.13초) — 이보다 앞선 줄은 앞서 고른 것이다
export const SAME_PICK_MS = 3000;              // 대화 기록의 줄이 늦게 보여도, 고른 때가 이 안이고 값이 어긋나지 않으면 같은 고름이다
export const CC_CHANGE_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const CC_CHANGE_CAP = 40;
export const LOG_TAIL_MAX_BYTES = 512 * 1024;  // 한 번에 읽는 새 글의 상한 — 넘으면 끝쪽만 읽는다

// ── 창 기록 줄 ──
// model = 모델 고름 · setting = 설정 바꾸기(step = 열어 둔 강도 고르기 안에서 이어 바꾼 것 · flags = 이 대화에만 거는 설정) · read = 적용값 확인(고르기를 닫으면 붙는다)
export type CcLogLine = { t: number; kind: "model" | "setting" | "read"; step?: boolean; flags?: boolean };
// 줄 머리(이 컴퓨터 시각 · 밀리초까지) + 화면 요청 꼴. 사람이 쓴 글 안의 따옴표는 역슬래시로 감싸여 남으므로 요청 이름 자리에 맞지 않는다
const REQ_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3}) \[\w+\] Received message from webview: \{"type":"request"(?:,"[A-Za-z]+":(?:"[^"]*"|null))*,"request":\{"type":"([a-z_]+)"(.*)$/;
// 돌려주는 값: 바꾸기 · 모델 고름 · 적용값 확인 줄 · 그 밖의 화면 요청 줄("other" — 기록의 꼴이 그대로라는 증거) · 요청 줄이 아님(null)
export function ccLogLineOf(line: string): CcLogLine | "other" | null {
  const m = REQ_RE.exec(String(line || ""));
  if (!m) return null;
  const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]).getTime();
  if (!Number.isFinite(t)) return null;
  if (m[8] === "set_model") return { t, kind: "model" };
  if (m[8] === "get_applied_settings") return { t, kind: "read" };
  if (m[8] !== "apply_settings") return "other";
  return { t, kind: "setting", ...(/"isEffortStep":true/.test(m[9]) ? { step: true } : {}), ...(/"flagsOnly":true/.test(m[9]) ? { flags: true } : {}) };
}
// 새로 붙은 글만 읽는 자리 — 켜질 때는 파일 끝에서 시작한다(켜지기 전의 줄은 보지 않음).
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

// ── 이 창의 저장인가 ── 공용 설정 파일은 모든 창이 함께 쓰고 누가 적었는지는 남지 않는다. Claude Code 는 고른 즉시(실측 0.1초 안) 적으므로, 이 창의 바꿈 줄 바로 뒤에 적힌 것만 이 창의 저장으로 본다.
//  (확인 검증 2회차에서 재현: 판단할 때의 마지막 값을 쓰면, 고르고 바로 다른 창으로 가서 고른 모델이 이 프로젝트에 저장된다 — 이 창으로 돌아온 뒤에도)
export type CcSharedSeen = { mtimeMs: number; choices: ClaudeChoices }; // 이 창이 본 공용 값(적힌 때 순서)
export function sharedBefore(seen: CcSharedSeen[], t: number): ClaudeChoices { // t 직전에 적혀 있던 값
  let hit = seen[0];
  for (const v of seen) if (v.mtimeMs < t) hit = v;
  return hit ? hit.choices : { model: "", efforts: {} };
}
// 바꾼 줄(t)의 저장으로 볼 수 있는 마지막 때 — nextT = 이 창에서 이어 고른 줄 · leftAt = 그 줄 뒤에 이 창을 처음 떠난 때(떠나지 않았으면 null · 돌아왔어도 떠난 때 그대로)
//  떠난 뒤의 저장은 바로 뒤라도 이 창의 것으로 보지 않는다 — 옮겨 간 창에 강도 조절기가 열려 있으면 한 번 누르는 것으로 창 옮기기와 고르기가 함께 된다(확인 검증 3회차: 0.2초의 여유가 다른 창의 값을 들였다)
export function ownWriteUntil(t: number, nextT: number | null, leftAt: number | null): number {
  return Math.min(t + OWN_WRITE_MAX_MS, nextT === null ? Infinity : nextT - 1, leftAt === null ? Infinity : leftAt);
}
// 이 창의 마지막 바꿈(t)이 끝난 뒤의 공용 값 — 그 뒤에 다른 창이 또 적었으면 그 앞에서 본 이 창의 저장. 못 봤으면 null(모름)
export function ownAfter(seen: CcSharedSeen[], t: number, until: number): CcSharedSeen | null {
  const last = seen[seen.length - 1];
  if (last && last.mtimeMs <= until) return last;
  return seen.filter((v) => v.mtimeMs >= t && v.mtimeMs <= until).pop() || null;
}
// 이 창에서 고른 모델 — 고른 줄마다 따로 본다(잠깐 사이에 다른 모델을 골랐다가 되돌린 것도 고른 것이다). said = 대화 기록의 마지막 모델 바꿈 줄
//  model = 고른 값(대화 기록의 줄 먼저 · 없으면 이 창의 저장 · 둘 다 없으면 빈 글 = 모름) · save = 이 창이 공용 파일에 적은 값(이 프로젝트에도 저장할 값 · null = 기본 모델로 돌림 · 없으면 못 봤거나 확실하지 않음)
//  Claude Code 는 같은 모델을 다시 골라도 파일을 새로 적고, 거절된 고름은 곧 앞 값으로 되돌려 적는다(설치본 2.1.346 의 저장 코드에서 확인) — 되돌린 것은 고른 값으로 쓰지 않는다
export type CcModelOutcome = { ts: number; model: string; said: boolean; save?: string | null };
export function judgeCcModels(i: { lines: CcLogLine[]; seen: CcSharedSeen[]; said: { model: string; ts: number } | null; leftAfter: (t: number) => number | null; familyOf: (m: string) => string }): CcModelOutcome[] {
  return i.lines.map((l, k) => {
    const next = k + 1 < i.lines.length ? i.lines[k + 1].t : null, until = ownWriteUntil(l.t, next, i.leftAfter(l.t));
    const mine = i.seen.filter((v) => v.mtimeMs >= l.t && v.mtimeMs <= until), first = mine[0], before = sharedBefore(i.seen, l.t).model;
    const undone = !!first && first.choices.model !== before && mine.some((v) => v.mtimeMs > first.mtimeMs && v.choices.model === before);
    const saved = first && !undone ? first.choices.model : undefined;
    const said = i.said && i.said.ts >= l.t - SAID_LEAD_MS && (next === null || i.said.ts < next - SAID_LEAD_MS) ? modelIdOf(i.said.model) : "";
    const clash = !!said && !!saved && compareModels(said, saved, i.familyOf) === "diff"; // 대화 기록의 고른 모델과 어긋나는 저장은 이 창의 것이 아니다
    return { ts: l.t, model: said || saved || "", said: !!said, ...(saved !== undefined && !clash ? { save: saved || null } : {}) };
  });
}

// ── 고르기가 끝났는가 · 값이 무엇인가 ──
// 판단하지 않은 줄들이 이제 판단할 때가 됐는가 — 마지막 바꿈 뒤에 고르기를 닫은 줄이 있거나(또는 이 대화에만 거는 설정) 닫힌 줄 없이 오래 지났거나. 바꿈이 없으면(확인 줄만) 참(비운다)
export function settleDue(queue: CcLogLine[], nowMs: number): boolean {
  let last: CcLogLine | null = null;
  for (const l of queue) if (l.kind !== "read") last = l;
  if (!last) return true;
  const t = last.t, closed = !!last.flags || queue.some((l) => l.kind === "read" && l.t >= t);
  return nowMs - t >= (last.kind === "model" ? MODEL_SETTLE_MS : closed ? PICK_CLOSE_SETTLE_MS : PICK_OPEN_MAX_MS);
}
// 한 번의 강도 고르기(고르기를 열어 첫 값을 바꾼 때부터) — at = 그 첫 바꿈의 때 · start = 그 전에 적혀 있던 공용 값 · pins = 그 고르기에서 이 프로젝트에 고정하기 전의 값(칸 이름 → 값 · 칸이 없었으면 null)
export type CcPickSession = { at: number; start: ClaudeChoices; pins: Record<string, string | null> };
export type CcSettingOutcome = { kind: "effort"; key: string; level: string } | { kind: "unknown"; undo: Record<string, string | null> }; // undo = 이 프로젝트에 되돌려 적을 강도 칸(null = 칸을 지움)
// 이 창의 설정 바꾸기 줄(한 묶음)이 무엇을 바꿨는가 — 시작하기 전과 끝난 뒤의 공용 강도 칸을 견준다.
//  · 한 칸이 달라졌으면 그 값을 고른 것(effort)
//  · 달라진 것이 없거나(max · 이미 저장된 값 · 다른 설정) 여러 칸이거나 이 창의 것이라 할 수 없는 저장이 섞였으면 값을 모름(unknown)
//    — max 로 가면 Claude Code 가 도중에 적은 값을 시작 전 값으로 되돌리므로 '달라진 것 없음'이 된다. 같은 고르기에서 앞서 도중 값을 고정해 두었으면(고르다 멈춘 경우) 고정하기 전 값으로 되돌린다(undo)
//    — 한 칸이 지워졌으면 기본 강도로 돌린 것이라 이 프로젝트의 그 칸도 지운다(undo 에 null)
// beforeOf(t) = t 직전에 적혀 있던 공용 값 · now · nowMtime = 이 창의 마지막 바꿈 뒤의 공용 값과 그것이 적힌 때(ownAfter — 이 창의 저장을 못 봤으면 지금 값) · leftAt = 마지막 바꿈 뒤에 이 창을 처음 떠난 때(없으면 null)
export function judgeCcSettings(i: { lines: CcLogLine[]; session: CcPickSession | null; beforeOf: (t: number) => ClaudeChoices; now: ClaudeChoices; nowMtime: number; leftAt: number | null }): { session: CcPickSession; ts: number; outcome: CcSettingOutcome } {
  const ts = i.lines[i.lines.length - 1].t;
  let first: CcLogLine | null = null; // 새 고르기의 첫 바꿈(단계 표시가 없는 줄) — 여럿이면 마지막 고르기
  for (const l of i.lines) if (!l.step) first = l;
  const at = first ? first.t : i.lines[0].t, session: CcPickSession = first || !i.session ? { at, start: i.beforeOf(at), pins: {} } : i.session;
  const foreign = i.nowMtime > ownWriteUntil(ts, null, i.leftAt);
  const d = foreign ? null : diffClaudeChoices({ model: "", efforts: session.start.efforts }, { model: "", efforts: i.now.efforts });
  const keys = d ? Object.keys(d.efforts) : [];
  const level = keys.length === 1 ? d!.efforts[keys[0]] : null;
  if (level) return { session, ts, outcome: { kind: "effort", key: keys[0], level } };
  return { session: { at: session.at, start: session.start, pins: {} }, ts, outcome: { kind: "unknown", undo: { ...session.pins, ...(keys.length === 1 ? { [keys[0]]: null } : {}) } } };
}

// ── 바꿈 기록 ── 이 프로젝트에서 사용자가 바꾼 것(effort = 값을 아는 강도 · setting = 값을 모르는 바꿈 · model = 모델 고름)과 하네스가 답을 따라 저장값을 고친 것(follow · follow-model).
// 하네스 폴더의 cc-intent.json 에 프로젝트별로 남긴다 — 경고 목록이 프로젝트 단위라, 같은 폴더를 연 창들이 같은 기록으로 같은 경고를 계산해야 서로 지우고 올리기를 되풀이하지 않는다(D-2026-12-02-cc-pick-note 한계)
export type CcChangeKind = "effort" | "setting" | "model" | "follow" | "follow-model";
export type CcChange = {
  ts: number; kind: CcChangeKind; win?: string; // win = 바꾼 창(그 창에만 창 알림)
  model?: string; effort?: string; from?: string; // effort = 새 값 · from = 바꾸기 전 값(모르면 없음)
  saved?: boolean; // 고른 강도를 이 프로젝트에 실제로 저장했음(프로젝트별 고정을 꺼 두었거나 저장하지 못했으면 없음)
  done?: boolean; // 그 뒤에 보낸 말의 답이 이미 나왔음(바꾼 순간의 경고가 할 일을 마침) — 새 대화를 시작해도 지난 바꿈이 다시 떠오르지 않게
  answerTs?: number; lo?: number; // 따라 고친 것: 어느 답을 따랐나 · 그 칸이 앞서 적힌 때('그 사이에 바꿨는가'를 볼 범위의 시작)
};
const KINDS = new Set<string>(["effort", "setting", "model", "follow", "follow-model"]);
export function pruneCcChanges(list: unknown, nowMs: number): CcChange[] {
  if (!Array.isArray(list)) return [];
  const kept = list.filter((c: any): c is CcChange => !!c && typeof c === "object" && typeof c.ts === "number" && Number.isFinite(c.ts) && KINDS.has(c.kind) && nowMs - c.ts < CC_CHANGE_KEEP_MS);
  return kept.sort((a, b) => a.ts - b.ts).slice(-CC_CHANGE_CAP);
}
// 그 사이의 바꿈이 '그 모델이 이 강도로 답한 것'을 설명하는가 — 같은 모델의 그 값을 골랐거나 값을 모르는 바꿈이 있었다(다른 값 · 다른 모델을 고른 것은 설명이 아니다)
// used = 앞 값도 같은 차례의 도중에 시작됐으면 그 시작(cc-effort.ts EffortRun) — 거기에 쓰인 바꿈(맞는 것 가운데 가장 이른 것)과 그 앞의 바꿈은 뺀다. 그 답을 기다리는 동안 또 바꾼 것은 남는다
export function changeExplains(list: CcChange[], model: string, effort: string, fromTs: number, toTs: number, used?: EffortStart): boolean {
  const fits = (c: CcChange, m: string, e: string): boolean => c.kind === "setting" || (c.kind === "effort" && c.effort === e && normModelKey(c.model || "") === normModelKey(m));
  const spent = used ? list.find((c) => fits(c, used.model, used.effort) && c.ts >= (typeof used.lo === "number" ? used.lo : fromTs) && c.ts <= used.ts) : undefined;
  return list.some((c) => c.ts >= fromTs && c.ts <= toTs && fits(c, model, effort) && !(spent && c.ts <= spent.ts));
}
const byUser = (c: CcChange): boolean => c.kind === "effort" || c.kind === "setting" || c.kind === "model";
type FamilyOf = (m: string) => string;
// 이 바꿈의 경고가 할 일을 마쳤는가 — 그 뒤에 보낸 말의 답이 나왔거나(그 답이 다른 값이면 아래 ccStrayEffort 가 말한다), 답하는 동안 바꿨고 그 뒤 그 차례의 도중에 답이 고른 값으로 '바뀌었다'.
// 답하는 동안의 답은 이 바꿈보다 먼저 보낸 것일 수 있다 — 고른 값과 같다는 것(원래 값으로 되돌린 경우 · 확인 검증 3회차)이나 값이 달라졌다는 것(앞서 고른 값이 이제 나온 경우)만으로 쓰였다고 보지 않는다.
//  값을 모르는 바꿈은 max 로 바뀐 것만 — max 는 그렇게 고를 때만 나온다(그 차례에 그런 바꿈이 여럿이면 가장 이른 것이 쓰인 것이다)
function answeredChange(c: CcChange, changes: CcChange[], trail: EffortTrail | null, familyOf: FamilyOf): boolean {
  if (c.done) return true;
  const last = trail ? trail.last : null, run = trail ? trail.run : undefined;
  if (!trail || !last) return false;
  if ((typeof trail.turnAt === "number" ? trail.turnAt : last.ts) > c.ts) return true;
  if (!run || run.mid !== true || run.turn !== trail.turnAt || run.ts <= c.ts) return false;
  if (c.kind === "effort") return c.effort === last.effort && normModelKey(c.model || "") === normModelKey(last.model);
  if (c.kind === "model") return compareModels(c.model || "", last.model, familyOf) === "same";
  return last.effort === "max" && !changes.some((x) => x.kind === "setting" && x.ts < c.ts && x.ts >= (trail.turnAt || 0)); // 앞의 것이 '끝남'으로 적힌 뒤에도 같은 판단(확인한 알림이 다시 뜨지 않게)
}
const noFamily: FamilyOf = () => "";
// 마지막 바꿈 가운데 '그 뒤에 보낸 말의 답'이 아직 나오지 않은 것
export function pendingCcChange(changes: CcChange[], trail: EffortTrail | null, familyOf: FamilyOf = noFamily): CcChange | null {
  let p: CcChange | null = null;
  for (const c of changes) if (byUser(c) && (!p || c.ts >= p.ts)) p = c;
  return p && !answeredChange(p, changes, trail, familyOf) ? p : null;
}
// 마지막 답의 모델에서 고른 강도 가운데 '그 뒤에 보낸 말의 답'이 아직 없는 마지막 것 — 그 값이 저장된 값이면, 저장된 값과 지난 답의 어긋남은 바꾼 순간 이미 알린 것이다(그 뒤에 max 로 또 올렸거나 모델을 바꿨어도)
export function pendingEffortPick(changes: CcChange[], trail: EffortTrail | null): CcChange | null {
  const last = trail ? trail.last : null;
  return last ? changes.filter((c) => c.kind === "effort" && normModelKey(c.model || "") === normModelKey(last.model) && !answeredChange(c, changes, trail, noFamily)).pop() || null : null;
}
// 이 대화의 답이 마무리한 바꿈에 '끝남'을 적은 목록(달라진 것이 없으면 받은 목록 그대로) — 강도 · 설정과 모델은 따로 본다(강도가 먼저 쓰였다고 답을 기다리는 모델까지 끝난 것은 아니다).
// 같은 갈래에서 나중 것이 끝났으면 그 앞의 것은 덮인 것이라 함께 끝났다
export function markAnswered(changes: CcChange[], trail: EffortTrail | null, familyOf: FamilyOf): CcChange[] {
  const upTo = (model: boolean): number => changes.reduce((m, c) => (byUser(c) && (c.kind === "model") === model && c.ts > m && answeredChange(c, changes, trail, familyOf) ? c.ts : m), -Infinity);
  const effort = upTo(false), model = upTo(true), ends = (c: CcChange): boolean => byUser(c) && !c.done && c.ts <= (c.kind === "model" ? model : effort);
  return changes.some(ends) ? changes.map((c) => (ends(c) ? { ...c, done: true } : c)) : changes;
}
// 마지막으로 고른 모델 가운데 할 일을 아직 마치지 않은 것(answeredChange 와 같은 판단) — answered = 마지막 답(강도 칸이 없는 옛 판의 답이면 이것의 때만 본다)
export function pendingModelPick(changes: CcChange[], trail: EffortTrail | null, answered: { model: string; ts: number } | null, familyOf: FamilyOf = noFamily): CcChange | null {
  let p: CcChange | null = null;
  for (const c of changes) if (c.kind === "model" && (!p || c.ts >= p.ts)) p = c;
  if (!p || p.done) return null;
  return (trail && trail.last ? answeredChange(p, changes, trail, familyOf) : !!answered && answered.ts > p.ts) ? null : p;
}
// 바꾼 때(at) 바로 앞의 대화 상태 — 판단은 바꾼 뒤 1초 남짓 지나 하므로 그사이에 온 답을 가려 읽는다(확인 검증 3 · 4회차: 그 답을 그대로 읽으면 '무엇에서'가 틀려, 바꾼 것이 없는 줄 알고 알리지 않는다).
//  그 답이 바꾸기 전에 보낸 말의 답이면 그 값이 곧 바꾸기 전의 값이고(보낼 때의 값으로 나가므로), 바꾼 뒤에 달라진 것이면 달라지기 전 값이 바꾸기 전의 값이다. 바꾸기 전에 보낸 말의 답이 없으면 비운다
function stateAt(trail: EffortTrail | null, answered: { model: string; ts: number } | null, at: number | undefined): { trail: EffortTrail | null; answered: { model: string; ts: number } | null } {
  if (typeof at !== "number") return { trail, answered };
  const last = trail ? trail.last : null;
  if (!trail || !last) return { trail, answered: answered && answered.ts < at ? answered : null };
  const turn = trail.turnAt, inTurn = typeof turn === "number" && turn < at, sent = typeof turn !== "number" ? (last.ts < at ? last.ts : undefined) : inTurn ? turn : trail.prevTurnAt;
  if (typeof sent !== "number") return { trail: null, answered: null };
  const before = (s: { from: string; ts: number; sent?: number } | null | undefined, now: string): string => (s && s.ts > at && !(typeof s.sent === "number" && s.sent < at) ? s.from : now);
  const model = before(trail.modelChange, last.model), ts = inTurn ? Math.min(last.ts, at - 1) : sent, run = trail.run && trail.run.ts < at ? { run: trail.run } : {};
  return { trail: { last: { model, effort: before(trail.change, last.effort), ts }, change: null, turnAt: sent, ...run }, answered: { model, ts } };
}
// 바꾸기 직전에 이 창이 쓰던 모델('무엇에서') — 답을 기다리는 앞선 고름이 있으면 그 모델 · 없으면 마지막 답의 모델 · 답이 아직 없으면 창이 열린 값(opened). 모르면 빈 글. at = 바꾼 때(위 stateAt)
// openedAtMs = 이 창이 켜진 때 — 그 전의 고름과 답은 지난 창의 것이라 이 창이 쓰던 모델이라 할 수 없다(확인 검증 5회차: 다른 프로젝트가 공용 모델을 바꾼 뒤 다시 연 창에서, 지난 창의 마지막 답을 앞 값으로 읽어
//  그 모델로 되돌린 것을 '같은 모델'로 여기고 알리지 않았다). 그때는 창이 열린 값을 쓴다
export function modelShownBefore(i: { trail: EffortTrail | null; answered: { model: string; ts: number } | null; changes: CcChange[]; opened: string; at?: number; openedAtMs?: number }): string {
  const since = i.openedAtMs || 0, s = stateAt(i.trail, i.answered, i.at), p = pendingModelPick(i.changes.filter((c) => c.ts >= since), s.trail, s.answered);
  return p ? p.model || "" : s.answered && s.answered.ts >= since ? s.answered.model : i.opened;
}
// 바꾸기 직전에 이 창의 화면에 있던 강도('무엇에서') — 모르면 null(새 값만 말한다 · 지어내지 않음)
//  ① 마지막 답 뒤에 또 바꿨으면 그 값(값을 모르는 바꿈이면 모름 · 모델을 바꿨으면 그 모델의 저장값) ② 이 창에서 나온 답이 있으면 그 답의 강도 ③ 아직 없으면 창이 열린 값(opened)
//  at = 바꾼 때(위 stateAt)
export function effortShownBefore(i: { model: string; trail: EffortTrail | null; openedAtMs: number; changes: CcChange[]; opened: string | null; at?: number }): string | null {
  const trail = stateAt(i.trail, null, i.at).trail, p = pendingCcChange(i.changes.filter((c) => c.ts >= i.openedAtMs), trail); // 지난 창에서 고르고 보내지 않은 것은 이 창의 앞 값이 아니다
  if (p && p.kind === "setting") return null;
  if (p && p.kind === "effort") return normModelKey(p.model || "") === normModelKey(i.model) ? p.effort || null : null;
  const last = trail ? trail.last : null;
  if (!p && last && last.ts >= i.openedAtMs && normModelKey(last.model) === normModelKey(i.model)) return last.effort;
  return i.opened;
}
// 지금 대화의 max 를 이 창에서 고른 순간 이미 알렸는가 — 첫 max 답을 설명하는 바꿈이 있었거나(앞 답이 없는 새 대화면 이 창이 켜진 뒤의 바꿈 = openedAtMs), max 로 답하는 중에 값을 모르는 바꿈을 또 했다
//  (다른 강도를 골랐다가 보내기 전에 다시 max 로 돌아온 경우 — 답은 계속 max 라 새로 시작된 것으로 보이지 않는다)
export function maxFromHere(trail: EffortTrail, changes: CcChange[], openedAtMs: number): boolean {
  const last = trail.last, run = trail.run;
  return !!last && last.effort === "max" && !!run && (changeExplains(changes, last.model, "max", typeof run.lo === "number" ? run.lo : openedAtMs, run.ts, run.used) || changes.some((c) => c.kind === "setting" && c.ts > run.ts && c.ts <= last.ts));
}

// ── 화면 글 ── 정본 = 위 문서 6-5(한글 · 영문)
// 값 뒤 조사 — 읽는 소리의 끝에 맞춘다(medium 으로 · high 로 / medium 이 · high 가). 모르는 이름은 받침 없는 쪽
const closedEnd = (v: string): boolean => /(medium|sonnet|[013678])$/i.test(v);
const toKo = (v: string): string => `'${v}' ${closedEnd(v) && !/[178]$/.test(v) ? "으로" : "로"}`;
const isKo = (v: string): string => `'${v}' ${closedEnd(v) ? "이" : "가"}`;
export const modelIdOf = (m: string): string => { const t = String(m || "").trim(); return /^[a-z0-9][\w.:/[\]-]*$/i.test(t) ? t : ""; }; // 모델 이름 꼴이 아니면(설명 글 · 빈 글) 모르는 것으로
export const shortModel = (m: string): string => normModelKey(m).replace(/^claude-/, "");
const two = (n: number): string => String(n).padStart(2, "0");
const whenText = (ts: number, nowMs: number): string => { const d = new Date(ts), hm = `${two(d.getHours())}:${two(d.getMinutes())}`; return d.toDateString() === new Date(nowMs).toDateString() ? hm : `${two(d.getMonth() + 1)}-${two(d.getDate())} ${hm}`; }; // 오늘이 아니면 날짜도
type Text = { ko: string; en: string };
export function pickedEffortText(from: string, to: string, savedHere: boolean): Text { // S-B
  return {
    ko: `Claude: 이 창에서 강도를 ${from ? `'${from}' → ` : ""}${toKo(to)} 바꾸셨어요. 다음 답부터 ${isKo(to)} ${savedHere ? "적용되고, 이 프로젝트에도 저장했어요" : "적용돼요"} — 다른 값으로 나가면 다시 알려 드려요.`,
    en: `Claude: you changed the effort in this window${from ? ` from '${from}'` : ""} to '${to}'. '${to}' applies from the next answer${savedHere ? ", and it's saved for this project" : ""} — if an answer comes out different, you'll be told again.`,
  };
}
export function changedSettingText(ts: number, savedModel: string, saved: ReopenEffort, nowMs: number): Text { // S-C
  const at = whenText(ts, nowMs);
  const known = saved.state === "known", here = known && saved.source !== "user", label = known ? `${shortModel(savedModel)} · ${saved.level}` : "";
  const ko = known ? ` ${here ? "이 프로젝트에 저장된 값" : "저장된 값"}은 '${label}' 이고, max 는 저장되지 않아 창을 다시 열면 이 값으로 열려요.` : saved.state === "none" ? " max 는 저장되지 않아 창을 다시 열면 max 가 아닌 강도로 열려요." : "";
  const en = known ? ` ${here ? "This project's saved value" : "The saved value"} is '${label}'; 'max' can't be saved, so reopening the window starts with this value.` : saved.state === "none" ? " 'max' can't be saved, so reopening the window starts with an effort other than 'max'." : "";
  return {
    ko: `Claude: 이 창에서 Claude 설정을 바꾸셨어요(${at}). 하네스는 바뀐 값을 바로 알 수 없어요 — 모델 버튼에서 지금 모델과 강도를 확인하세요.${ko}`,
    en: `Claude: you changed a Claude setting in this window (${at}). The harness can't see the new value right away — check the model and effort on the model button.${en}`,
  };
}
export function pickedModelText(from: string, to: string, saved: ReopenEffort): Text { // S-D
  const known = saved.state === "known", here = known && saved.source !== "user";
  return {
    ko: `Claude: 이 창에서 모델을 ${from ? `'${from}' → ` : ""}${toKo(to)} 바꾸셨어요. 다음 답부터 ${isKo(to)} 적용돼요${known ? `(강도는 ${here ? "이 프로젝트에 " : ""}저장된 '${saved.level}')` : ""} — 다른 모델로 나가면 다시 알려 드려요.`,
    en: `Claude: you changed the model in this window${from ? ` from '${from}'` : ""} to '${to}'. '${to}' applies from the next answer${known ? ` (effort: ${here ? "this project's " : "the "}saved '${saved.level}')` : ""} — if an answer uses a different model, you'll be told again.`,
  };
}

// 하던 답의 도중에 강도 · 설정을 바꿨는가(D-2026-12-21-cc-mid-answer) — 말을 보낸 뒤 그 답이 아직 끝나지 않았고, 그 말을 보낸 때가 바꾼 때보다 앞일 때만(근거가 없으면 말하지 않는다).
//  실측 2026-12-21 코덱드라이버: 09:20 에 high → max 로 바꿨는데 하던 답은 11:00 까지 124줄 모두 high 였고 다음 말의 답부터 max 였다. 반대 예도 한 번 있다(12-17 · 대화가 압축된 직후 하던 답이 새 값으로 이어짐) — 그래서 단정하지 않는다.
//  답이 끝나면 이 줄은 빠진다(같은 경고의 글만 바뀐다). 모델 바꿈에는 붙이지 않는다(하던 답이 앞 모델로 이어진 근거가 아직 없다)
export function midAnswer(talk: EffortTrail | null | undefined, ts: number): boolean {
  return !!talk && talk.answering === true && typeof talk.promptAt === "number" && talk.promptAt < ts;
}
const MID_ANSWER: Text = {
  ko: " 지금 하고 있는 답은 바꾸기 전 값으로 끝날 수 있어요. 바꾼 값은 보통 다음에 보내시는 말부터 적용돼요.",
  en: " The answer in progress may finish with the value it started with. The new value usually applies from your next message.",
};

// ── 경고 ──
// 이 창에서 바꾼 강도 · 설정(S-B · S-C) — 바꾼 뒤에 보낸 말의 답이 나올 때까지. 창 알림은 바꾼 그 창에서, 이 창이 켜진 뒤의 바꿈에만
// talk = 지금 대화의 흐름(하던 답의 도중에 바꿨는지 · trail 과 따로 받는다: 바꾼 그 순간의 창 알림은 trail 없이 계산한다)
export function ccChangeDrifts(i: { changes: CcChange[]; trail: EffortTrail | null; talk?: EffortTrail | null; openedAtMs: number; nowMs: number; selfWin: string; savedModel: string; reopenOf: (model: string) => ReopenEffort }): EffortDrift[] {
  const p = pendingCcChange(i.changes, i.trail);
  if (!p || p.kind === "model") return []; // 모델을 바꾼 것은 ccModelPick 이 말한다
  const popup = p.win === i.selfWin && p.ts >= i.openedAtMs ? { popup: true } : {}, mid = midAnswer(i.talk, p.ts) ? MID_ANSWER : { ko: "", en: "" };
  if (p.kind === "setting") {
    const t = changedSettingText(p.ts, i.savedModel, i.savedModel ? i.reopenOf(i.savedModel) : { state: "unknown" }, i.nowMs);
    return [{ sig: `cc-setting-change:${p.ts}`, ko: t.ko + mid.ko, en: t.en + mid.en, ...popup }];
  }
  if (!p.model || !p.effort) return [];
  const r = i.reopenOf(p.model);
  const t = pickedEffortText(p.from || "", p.effort, p.saved === true && r.state === "known" && r.source !== "user" && r.level === p.effort); // 저장했다는 말은 실제로 저장했을 때만
  return [{ sig: `cc-effort-pick:${normModelKey(p.model)}:${p.from || "-"}>${p.effort}@${p.ts}`, ko: t.ko + mid.ko, en: t.en + mid.en, ...popup }];
}
// 이 창에서 바꾼 모델(S-D) — 바꿈 기록의 모델 고름으로 말한다(값 = 대화 기록의 모델 바꿈 줄 또는 공용 값 · src/extension.ts 가 남김). pending = 고른 뒤에 보낸 말의 답이 아직 없음
//  (그동안은 '고른 모델이 아직 안 먹었을 수 있어요'라고 말하지 않는다). 답이 아직 없는 새 대화에서 고른 것도, 고른 뒤 답을 보내기 전에 다시 되돌린 것도 바꾼 것이다
// ownEffort = 이 창에서 강도를 따로 골랐거나 지난 답의 강도가 저장된 값과 다름 — 그 강도는 모델을 바꿔도 이어지므로(실측 2026-12-21 13시: max 를 고른 뒤 모델을 세 번 바꿔도 답은 max) '강도는 저장된 …'이라 말하지 않는다
export function ccModelPick(i: { changes: CcChange[]; trail: EffortTrail | null; answered: { model: string; ts: number } | null; openedAtMs: number; selfWin: string; familyOf: (m: string) => string; reopenOf: (model: string) => ReopenEffort; ownEffort?: boolean }): { pending: boolean; drift: EffortDrift | null } {
  const p = pendingModelPick(i.changes, i.trail, i.answered, i.familyOf);
  if (!p) return { pending: false, drift: null };
  if (!p.model || (p.from && compareModels(p.from, p.model, i.familyOf) === "same")) return { pending: true, drift: null }; // 값을 모름('설정을 바꾸셨어요'가 말함) · 쓰던 모델을 다시 고름
  const t = pickedModelText(p.from ? shortModel(p.from) : "", shortModel(p.model), /^claude-/i.test(p.model) && !i.ownEffort ? i.reopenOf(p.model) : { state: "unknown" });
  return { pending: true, drift: { sig: `cc-model-pick:${normModelKey(p.from || "-")}>${normModelKey(p.model)}@${p.ts}`, ko: t.ko, en: t.en, ...(p.win === i.selfWin && p.ts >= i.openedAtMs ? { popup: true } : {}) } };
}
// 바꾸지 않았는데 강도가 달라졌거나, 바꾼 값과 다르게 나갔다(S-E) — 이 차례의 답을 보고 말한다(다음 사람 말이 오면 거둔다). 창 알림은 없다
export function ccStrayEffort(i: { trail: EffortTrail; changes: CcChange[]; nowMs: number; freshMs: number }): EffortDrift | null {
  const { trail, changes } = i, last = trail.last;
  if (!last || i.nowMs - last.ts >= i.freshMs || last.effort === "max") return null; // max 는 직접 고를 때만 나온다
  const same = (m: string | undefined): boolean => !!m && normModelKey(m) === normModelKey(last.model);
  const turnAt = trail.turnAt, now = last.effort;
  const sig = (from: string, at: number): string => `cc-effort-change:${normModelKey(last.model)}:${from}>${now}@${at}`;
  // 하네스가 이 차례의 답에 맞춰 이 프로젝트의 저장값을 고쳤는가(그러면 한 경고에 함께 말한다)
  const f = changes.filter((x) => x.kind === "follow" && same(x.model) && x.effort === now && !!x.from && typeof x.answerTs === "number" && (typeof turnAt === "number" ? x.answerTs >= turnAt : x.answerTs === last.ts)).pop();
  // 이 차례가 쓸 바꿈 = 이 차례의 말을 보내기 전에 마지막으로 바꾼 것 가운데 앞 차례가 시작된 뒤의 것(답하는 동안 바꾼 것도 이 차례부터 쓰인다) — 그 값을 알면 그 값으로 나갔어야 한다.
  // 그 뒤에 하네스가 답을 따라 저장값을 고친 일이 있으면 그 고름은 이미 지난 일이다
  if (typeof turnAt === "number") {
    const asked = changes.filter((c) => (c.kind === "effort" || c.kind === "setting" || c.kind === "follow") && c.ts < turnAt && c.ts >= (trail.prevTurnAt || 0)).pop();
    // 이 차례의 도중에 지금 값으로 바뀌었고 그것이 답하는 동안 또 바꾼 것이면, 보내기 전에 고른 값과 달라도 고른 대로 된 것이다
    const run = trail.run, midway = !!run && run.mid === true && run.turn === turnAt && changeExplains(changes, last.model, now, turnAt, run.ts, run.used);
    if (asked && asked.kind === "effort" && asked.effort && same(asked.model) && asked.effort !== now && !midway) {
      const w = asked.effort;
      return {
        sig: sig(w, turnAt),
        ko: `Claude: 고르신 '${w}' ${closedEnd(w) ? "과" : "와"} 달리 방금 답은 ${toKo(now)} 나갔어요.${f ? ` 이 프로젝트의 저장값도 방금 답에 맞춰 ${toKo(now)} 고쳤어요.` : ""} 모델 버튼에서 확인하세요.`,
        en: `Claude: you picked '${w}', but the last answer used '${now}'.${f ? ` This project's saved value now follows it ('${now}').` : ""} Check the model button.`,
      };
    }
  }
  const c = trail.change && trail.change.model === last.model && trail.change.to === now && i.nowMs - trail.change.ts < i.freshMs ? trail.change : null;
  if (!c && !f) return null;
  const at = c ? c.ts : f!.answerTs!;
  if (changeExplains(changes, last.model, now, c ? (typeof c.lo === "number" ? c.lo : c.ts) : f!.lo || 0, at, c ? c.used : undefined)) return null; // 이 창에서 바꿨다 — 바꾼 순간 이미 알렸다
  if (f) return {
    sig: sig(c ? c.from : f.from!, at),
    ko: `Claude: 방금 답이 이 프로젝트에 저장된 값('${f.from}')과 다른 ${toKo(now)} 나갔어요. 저장값도 방금 답에 맞춰 ${toKo(now)} 고쳤어요. 이 창에서 바꾸지 않으셨다면 모델 버튼에서 확인하세요.`,
    en: `Claude: the last answer used '${now}', not this project's saved '${f.from}'. The saved value now follows it ('${now}'). If you didn't change it in this window, check the model button.`,
  };
  return {
    sig: sig(c!.from, at),
    ko: `Claude: 직전 답은 강도 '${c!.from}'였는데 이번 답은 '${now}'예요. 직접 바꾸신 게 아니면 모델 버튼에서 강도를 확인하세요.`,
    en: `Claude: the previous answer used effort '${c!.from}', but this one used '${now}'. If you didn't change it, check the effort on the model button.`,
  };
}
// 바꾸지 않았는데 다른 모델로 나갔다(S-E 모델) — 직전 답과 다른 모델이거나, 하네스가 저장된 모델을 답에 맞춰 고친 경우. cmdTs = 대화 기록의 마지막 모델 바꿈 줄.
// 그 사이에 이 창에서 모델을 골랐으면 말하지 않는다(바꾼 순간 이미 알렸고, 고른 모델과 다르게 나갔으면 '설정한 모델은 …' 경고가 말한다)
export function ccStrayModel(i: { trail: EffortTrail; changes: CcChange[]; cmdTs: number | null; nowMs: number; freshMs: number }): EffortDrift | null {
  const { trail, changes } = i, last = trail.last, turnAt = trail.turnAt;
  if (!last || i.nowMs - last.ts >= i.freshMs) return null;
  const isLast = (m: string | undefined): boolean => !!m && normModelKey(m) === normModelKey(last.model);
  const c = trail.modelChange && isLast(trail.modelChange.to) && i.nowMs - trail.modelChange.ts < i.freshMs ? trail.modelChange : null;
  const f = changes.filter((x) => x.kind === "follow-model" && isLast(x.model) && !!x.from && typeof x.answerTs === "number" && (typeof turnAt === "number" ? x.answerTs >= turnAt : x.answerTs === last.ts)).pop();
  if (!c && !f) return null;
  const lo = c ? (typeof c.lo === "number" ? c.lo : c.ts) : f!.lo || 0, hi = c ? c.ts : f!.answerTs!;
  // 직전 답의 모델도 같은 차례의 도중에 바뀐 것이면, 거기에 쓰인 고름(가장 이른 것)과 그 대화 기록 줄은 이번 것의 설명이 아니다(강도의 changeExplains 와 같은 규칙)
  const used = c ? c.used : undefined, spent = used ? changes.find((x) => x.kind === "model" && x.ts >= (typeof used.lo === "number" ? used.lo : lo) && x.ts <= used.ts) : undefined;
  const talkFrom = spent ? spent.ts + SAME_PICK_MS : used ? used.ts : -Infinity;
  if (changes.some((x) => x.kind === "model" && x.ts >= lo && x.ts <= hi && !(spent && x.ts <= spent.ts)) || (typeof i.cmdTs === "number" && i.cmdTs >= lo && i.cmdTs <= hi && i.cmdTs > talkFrom)) return null;
  const to = shortModel(last.model), sig = `cc-model-change:${normModelKey(c ? c.from : f!.from!)}>${normModelKey(last.model)}@${hi}`;
  if (f) return { sig, ko: `Claude: 방금 답이 이 프로젝트에 저장된 모델('${shortModel(f.from!)}')과 다른 ${toKo(to)} 나갔어요. 저장값도 방금 답에 맞춰 고쳤어요. 이 창에서 바꾸지 않으셨다면 모델 버튼에서 확인하세요.`, en: `Claude: the last answer used '${to}', not this project's saved model '${shortModel(f.from!)}'. The saved model now follows it. If you didn't change it in this window, check the model button.` };
  const from = shortModel(c!.from);
  return { sig, ko: `Claude: 직전 답은 모델 '${from}'${closedEnd(from) ? "이었는데" : "였는데"} 이번 답은 '${to}'${closedEnd(to) ? "이에요" : "예요"}. 직접 바꾸신 게 아니면 모델 버튼에서 확인하세요.`, en: `Claude: the previous answer used the model '${from}', but this one used '${to}'. If you didn't change it, check the model button.` };
}
