// ── Claude 추론 강도 — 실제 답 판독·다시 열 때 값 계산·경고 판정·프로젝트별 고정 ──
// 배경(사용자 실보고 2026-11-03·결정 2026-11-04): 모델별 저장값은 모든 프로젝트가 같이 쓰므로, 다른 프로젝트에서 강도를 고른 뒤 이 창을 다시 열면 강도가 조용히 바뀐다.
// 실측(Claude Code 2.1.295): ① 답 줄의 effort 는 요청에 실어 보낸 값(2.1.212 부터 기록) ② 다시 열 때 프로젝트 전용 설정(.claude/settings.local.json)이 공용 칸을 이긴다(명령줄·패널 재개)
//  ③ 패널 선택은 늘 공용 파일에 저장된다 → 이 창에서 고른 값을 프로젝트 파일에 옮겨 적어야 다시 열어도 유지된다 ④ max 는 저장할 수 없다.
// 여기의 경고(다시 열 때 값과 답의 어긋남)는 판단 재료가 하나라도 불확실하면 침묵한다. '이 창에서 바꿨다'는 사실은 값을 몰라도 알린다 — 그 판단은 cc-change.ts(D-2026-12-21-cc-change-notice).
// vscode 의존 없음 — 시험(tests/cc-effort.test.js)이 out/cc-effort.js 를 직접 부른다.
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";

export type EffortLast = { model: string; effort: string; ts: number };
export type EffortChange = { model: string; from: string; to: string; ts: number; sent?: number; lo?: number; used?: EffortStart }; // lo · used = 아래 EffortRun 과 같은 규칙 · sent = 달라진 첫 답을 부른 말을 보낸 때(그 차례의 첫 답일 때만 앎 — 도중에 달라졌으면 비움)
// turnAt = 마지막 답이 속한 차례가 시작된 때(그 답 앞의 마지막 사람 말 시각) · promptAt = 지금까지 본 마지막 사람 말 시각(이어 읽기용 — 아직 답이 없는 차례일 수 있다).
// 프로젝트 값 따라가기(D-2026-12-03-cc-follow)가 '프로젝트 값이 적힌 때'와 견줘 어느 쪽이 나중인지 본다 — 값이 적힌 뒤에 시작된 차례의 답만 '그 값이 적힌 뒤에 대화가 실제로 쓴 값'이다.
//  (구현 검증 2회차: '그 값으로 답하기 시작한 때'로 견주면 ① 값을 적기 전에 보낸 요청의 늦은 답이 방금 고른 값을 덮고 ② 지켜 적은 값이 같은 값의 답이 이어지는 동안 끝내 풀리지 않는다)
// 읽은 조각 안에 그 차례의 사람 말이 없으면 비운다(모름 — 적힌 때를 아는 칸은 손대지 않는다).
// seen = 모델·강도 짝마다 마지막으로 그렇게 답한 때('<답에 적힌 모델 이름 그대로>|<강도>' → 시각 · 꼬리표만 다른 모델은 다른 강도 칸을 쓸 수 있어 따로 적는다). 마지막 답 하나만 보면 두 확인 사이에 다른 강도로 답했다가 돌아온 것을 놓친다
//  (구현 검증 2회차: 다시 연 직후에 고친 창이 xhigh 로 두 번 답한 뒤 사용자가 medium 으로 돌아갔는데, 다음 확인이 마지막 답 medium 만 보고 '낡은 값으로 도는 창'으로 여겼다)
// [D-2026-12-21-cc-change-notice] prevTurnAt = 마지막 답이 속한 차례 바로 앞에서 답이 나온 차례가 시작된 때 — 답하는 동안 바꾼 것은 다음 차례부터 쓰일 수 있으므로, 바꿈은 '그 뒤에 처음 시작된 차례'가 쓴다
// run = 지금 모델·강도로 답하기 시작한 곳(EffortRun) — 사람 말이 와도 지우지 않는다(뒤 차례에서도 'max 가 이 창의 바꿈 때문인가'를 가림)
// modelChange = 이번 차례에 답하는 모델이 달라진 지점(강도의 change 와 짝 · 다음 사람 말에서 지움 · 꼬리표만 다른 것은 같은 모델)
// answering = 지금 답하는 중인가(사람 말 뒤이거나 도구를 쓰며 이어지는 답) — 답이 끝났거나 · 사용자가 멈췄거나 · 오류로 끝났으면 거짓. 읽은 범위에 근거가 없으면 비움(모름). 하던 답의 도중에 바꾼 강도를 알리는 재료(cc-change.ts midAnswer)
export type EffortTrail = { last: EffortLast | null; change: EffortChange | null; turnAt?: number; promptAt?: number; seen?: Record<string, number>; prevTurnAt?: number; run?: EffortRun; answering?: boolean; modelChange?: { from: string; to: string; ts: number; sent?: number; lo?: number; used?: EffortStart } };
// 한 값(모델·강도)으로 답하기 시작한 곳 — ts = 그 첫 답 · turn = 그 답이 속한 차례가 시작된 때 · mid = 그 차례의 첫 답이 아님(답하는 도중에 달라짐) · by = 무엇이 달라져 시작됐나(읽은 범위의 첫 답이면 없음)
//  lo = 그렇게 달라진 것을 설명할 수 있는 바꿈의 가장 이른 때 = 앞 값으로 답한 마지막 차례가 시작된 때. 말을 보내면 그때의 값으로 답하므로, 그 말을 보내기 전의 바꿈은 앞 값에 이미 쓰였고 보낸 뒤의 바꿈은 아직
//   쓰이지 않았다. 앞 값의 '첫 답이 나온 때'로 잡으면 그 답을 기다리는 동안 바꾼 것을 놓친다(확인 검증 2회차에서 재현: 바꾼 순간 알리고도 다음 답 뒤에 다시 경고). 그 말을 읽지 못했으면 앞 값의 첫 답으로 대신한다
//  used = 앞 값도 바로 그 차례의 도중에 같은 갈래로 시작됐으면 그 시작 — 그때 쓰인 바꿈은 이번 것의 설명이 아니다(가리는 일은 cc-change.ts). 강도가 달라진 것은 change · run 에, 모델이 달라진 것은 modelChange 에만 둔다
export type EffortStart = { model: string; effort: string; ts: number; lo?: number };
export type EffortRun = EffortStart & { turn?: number; mid?: boolean; by?: "effort" | "model"; used?: EffortStart };

// 사람 쪽 줄의 공통 조건 — 도구 결과·안내문·요약·작업 알림·곁가지가 아닌 user 줄. 옛 판에는 origin 칸이 없어 '없음'도 사람으로 본다.
function humanRowBase(o: any): boolean {
  if (!o || o.type !== "user" || o.isSidechain || o.isMeta || o.isCompactSummary || o.toolUseResult !== undefined) return false;
  return !(o.origin && o.origin.kind !== "human");
}
// 사람이 실제로 보낸 말인가 — 도구 결과·안내문·요약·작업 알림·곁가지는 차례를 넘기지 않는다('이번 차례에 강도가 달라진 지점'을 지우는 경계 · 종전 판정 그대로).
export function isHumanPrompt(o: any): boolean {
  if (!humanRowBase(o)) return false;
  const c = o.message && o.message.content;
  return typeof c === "string" ? c.length > 0 : Array.isArray(c) && c.some((b: any) => b && b.type === "text");
}
// 사람이 새 차례를 연 줄인가 — 따라가기가 견주는 '차례가 시작된 때'의 근거(D-2026-12-03-cc-follow). 위 판정보다 좁고(스스로 적힌 줄 제외) 넓다(글 없는 말 포함):
//  · Claude Code 가 스스로 적는 줄은 사람 말이 아니다 — 중단 안내('[Request interrupted …]') · 내부 명령 줄과 그 출력 · 훅 글. 요즘 판(실측 2.1.325~2.1.332)은 차례를 여는 줄에 turnOrigin 을,
//    스스로 적은 줄에 rowSource 를 남긴다(사람 말: turnOrigin="human" · origin.kind="human" · rowSource 없음 / 중단 안내·명령 줄: rowSource 있음 · turnOrigin 없음). 글귀가 아니라 이 칸으로 가른다.
//    (구현 검증 3회차: 중단 안내가 사람 말로 세어져, 그 뒤 작업 알림이 부른 답이 방금 고른 값을 덮을 수 있었다)
//  · 글 없이 그림·파일만 보낸 말도 사람이 연 차례다(구현 검증 3회차: 그런 차례를 놓쳐 따라가기가 한 차례 늦었다)
//  · 이 칸들이 없는 옛 판의 줄은 종전 판정 그대로(가를 근거가 없다)
export function startsHumanTurn(o: any): boolean {
  if (!humanRowBase(o)) return false;
  const c = o.message && o.message.content;
  const said = typeof c === "string" ? c.length > 0 : Array.isArray(c) && c.some((b: any) => b && b.type !== "tool_result");
  if (!said) return false;
  if (typeof o.turnOrigin === "string") return o.turnOrigin === "human";
  if (o.origin && o.origin.kind === "human") return true;
  return o.rowSource === undefined;
}

// 대화 기록 조각에서 '마지막 답의 강도'와 '이번 차례에 강도가 달라진 지점'을 찾는다. 증분 판독이라 앞 조각의 결과(prev)를 이어받는다.
// ★달라진 지점은 다음 사람 말에서 지운다(사용자 실보고 2026-11-07): 지우지 않으면 며칠 전 한 번 바꾼 기록이 '직전 답'이라는 문구로 창을 다시 열 때마다 되살아난다.
//  대화 파일 하나가 한 세션이고 작업 폴더는 차례 중에도 바뀌므로, 사람 말은 폴더와 무관하게 차례 경계로 본다.
// 곁가지 답·합성 답·다른 폴더 답·강도 칸 없는 답은 건너뛴다(칸이 없는 판이면 침묵으로 수렴).
export function parseEffortTrail(text: string, ws: string, normWs: (p: string) => string, prev?: EffortTrail | null): EffortTrail {
  const want = normWs(ws);
  let last = prev ? prev.last : null;
  let change = prev ? prev.change : null;
  let turnAt = prev && typeof prev.turnAt === "number" && Number.isFinite(prev.turnAt) ? prev.turnAt : undefined;
  let promptAt = prev && typeof prev.promptAt === "number" && Number.isFinite(prev.promptAt) ? prev.promptAt : undefined;
  let seen: Record<string, number> | undefined = prev && prev.seen ? { ...prev.seen } : undefined;
  let prevTurnAt = prev && typeof prev.prevTurnAt === "number" ? prev.prevTurnAt : undefined;
  let run = prev && prev.run ? prev.run : undefined;
  let modelChange = prev && prev.modelChange ? prev.modelChange : undefined;
  let answering = prev ? prev.answering : undefined;
  for (const s of String(text).split(/\r?\n/)) {
    if (!s || s[0] !== "{") continue;
    // 빠른 사전 필터 — 도구 결과 줄은 풀어 보지 않는다. 칸 이름 꼴('"toolUseResult":')로 찾는다: 글 속의 따옴표는 줄 안에서 \" 로 적히므로 이 꼴은 칸 이름일 때만 나온다
    //  (구현 검증 3회차: 따옴표까지만 찾으면 본문이 toolUseResult 한 낱말인 사람 말이 도구 결과로 걸러졌다)
    const maybeUser = s.indexOf('"type":"user"') >= 0 && s.indexOf('"toolUseResult":') < 0;
    // 합성 답(오류로 끝난 자리)은 강도 칸이 없지만 '답이 끝났다'는 근거라 풀어 본다
    if (!maybeUser && (s.indexOf('"type":"assistant"') < 0 || (s.indexOf('"effort":"') < 0 && s.indexOf('"model":"<synthetic>"') < 0))) continue;
    let o: any;
    try { o = JSON.parse(s); } catch { continue; } // 조각 경계로 잘린 줄
    if (o && o.type === "user") {
      if (isHumanPrompt(o)) { change = null; modelChange = undefined; }
      if (o.interruptedByCancel !== undefined && !o.isSidechain) answering = false; // 사용자가 멈춘 자리(Claude Code 가 스스로 적는 줄의 칸 — 글귀로 가르지 않는다)
      if (startsHumanTurn(o)) { answering = true; const pt = Date.parse(o.timestamp || ""); promptAt = Number.isFinite(pt) ? pt : undefined; } // 시각을 못 읽은 사람 말 = 그 차례의 시작을 모름(앞 차례의 시각을 물려 쓰지 않는다)
      continue;
    }
    if (!o || o.type !== "assistant" || o.isSidechain) continue;
    { const stop = o.message && o.message.stop_reason; answering = stop === undefined || stop === null || stop === "tool_use"; } // 도구를 부르고 이어 가는 답만 '답하는 중'(그 밖의 끝 이유는 답이 끝난 것)
    if (normWs(String(o.cwd || "")) !== want) continue;
    const model = o.message && o.message.model;
    if (typeof model !== "string" || !model || model === "<synthetic>") continue;
    if (typeof o.effort !== "string" || !o.effort) continue;
    const t = Date.parse(o.timestamp || "");
    const ts = Number.isFinite(t) ? t : 0;
    const firstOfTurn = turnAt !== promptAt, lastTurn = turnAt; // 새 차례의 첫 답인가 · 앞 답이 속한 차례가 시작된 때
    if (firstOfTurn) prevTurnAt = lastTurn; // 앞 차례의 시작을 남긴다(모르면 비움)
    if (!last || last.model !== model || last.effort !== o.effort) {
      const was = run, by = !last ? undefined : normModelKey(last.model) !== normModelKey(model) ? "model" as const : "effort" as const;
      run = { model, effort: o.effort, ts, ...(promptAt !== undefined ? { turn: promptAt } : {}), ...(firstOfTurn ? {} : { mid: true }) };
      if (by) { run.by = by; run.lo = lastTurn !== undefined ? lastTurn : was ? was.ts : 0; }
      const used = by && was && was.mid && was.by === by && was.turn === lastTurn ? { used: { model: was.model, effort: was.effort, ts: was.ts, ...(was.lo !== undefined ? { lo: was.lo } : {}) } } : {}, lo = run.lo !== undefined ? { lo: run.lo } : {}, sent = firstOfTurn && promptAt !== undefined ? { sent: promptAt } : {};
      if (by === "effort") Object.assign(run, used);
      if (last && last.model === model) change = { model, from: last.effort, to: o.effort, ts, ...sent, ...lo, ...used };
      else if (last) change = null; // 모델이 바뀌면 강도 비교 기준도 새로 시작(모델 어긋남은 별도 경고가 맡음)
      if (last && by === "model") modelChange = { from: last.model, to: model, ts, ...sent, ...lo, ...used };
    }
    last = { model, effort: o.effort, ts };
    (seen || (seen = {}))[model + "|" + o.effort] = ts;
    turnAt = promptAt; // 이 답이 속한 차례의 시작 — 읽은 범위 안에 그 사람 말이 없으면 비어 있다
  }
  const out: EffortTrail = { last, change };
  if (turnAt !== undefined) out.turnAt = turnAt;
  if (promptAt !== undefined) out.promptAt = promptAt;
  if (seen) out.seen = seen;
  if (prevTurnAt !== undefined) out.prevTurnAt = prevTurnAt;
  if (run) out.run = run;
  if (modelChange) out.modelChange = modelChange;
  if (answering !== undefined) out.answering = answering;
  return out;
}

// 강도 기록이 바로 그 '최신 답'의 것인가 — 최신 답에 강도 칸이 없으면 옛 값으로 표시·경고하지 않는다(모르면 침묵)
export function trailMatchesActual(trail: EffortTrail, actual: { model: string; ts: number } | null): boolean {
  return !!actual && !!trail.last && trail.last.model === actual.model && trail.last.ts === actual.ts;
}

export const PERSISTED = new Set(["low", "medium", "high", "xhigh"]); // 설정 파일에 저장할 수 있는 값(max 는 세션 한정 — 넣어도 무시됨, 실측)
export const normModelKey = (m: string): string => String(m || "").trim().toLowerCase().replace(/\[[^\]]*\]$/, "");

export type SettingsLayer = { state: "absent" | "read" | "unreadable"; json: any };
export function readSettingsLayer(file: string): SettingsLayer {
  let raw: string;
  try { raw = fs.readFileSync(file, "utf8"); } catch (e: any) { return { state: e && e.code === "ENOENT" ? "absent" : "unreadable", json: null }; }
  try {
    const json = JSON.parse(raw.replace(/^﻿/, ""));
    return json && typeof json === "object" && !Array.isArray(json) ? { state: "read", json } : { state: "unreadable", json: null };
  } catch { return { state: "unreadable", json: null }; }
}

// 이 모델의 대화를 다시 열면 고를 강도. 순서는 Claude Code 2.1.295 판독·실험과 같다: 프로젝트 로컬 → 프로젝트 공유 → 사용자 모델별 칸(각 층은 모델별 칸 먼저, 프로젝트 층만 맨 위 칸도 인정).
// 알 수 없으면 null(=비교하지 않음): 환경 변수 지정·강도 상한 설정·못 읽은 파일·별칭 칸·사용자 칸 없음.
// none = 모든 층을 읽었는데 이 모델의 저장된 강도가 어디에도 없음(Claude Code 의 기본 강도로 열린다) · unknown = 알 수 없음(위)
export type ReopenEffort = { state: "known"; level: string; source: "local" | "project" | "user" } | { state: "none" } | { state: "unknown" };
export function reopenEffortFor(model: string, layers: { local: SettingsLayer; project: SettingsLayer; user: SettingsLayer }, envValue?: string): { level: string; source: "local" | "project" | "user" } | null {
  const r = reopenEffortState(model, layers, envValue);
  return r.state === "known" ? { level: r.level, source: r.source } : null;
}
export function reopenEffortState(model: string, layers: { local: SettingsLayer; project: SettingsLayer; user: SettingsLayer }, envValue?: string): ReopenEffort {
  if (envValue) return { state: "unknown" };
  const order: Array<["local" | "project" | "user", SettingsLayer]> = [["local", layers.local], ["project", layers.project], ["user", layers.user]];
  const want = normModelKey(model);
  for (const [, l] of order) {
    if (l.state === "unreadable") return { state: "unknown" };
    if (l.state !== "read") continue;
    if (l.json.env && l.json.env.CLAUDE_CODE_EFFORT_LEVEL) return { state: "unknown" };
    if (l.json.maxEffortLevel !== undefined) return { state: "unknown" };
    for (const v of Object.values((l.json.modelSettings || {}) as Record<string, any>)) if (v && v.maxEffortLevel !== undefined) return { state: "unknown" };
  }
  for (const [name, l] of order) {
    if (l.state !== "read") continue;
    const ms = (l.json.modelSettings || {}) as Record<string, any>;
    for (const k of Object.keys(ms)) if (!/^claude-/i.test(k)) return { state: "unknown" }; // 'opus' 같은 별칭 칸은 어느 모델을 뜻하는지 여기서 단정하지 않는다
    for (const k of Object.keys(ms)) {
      if (normModelKey(k) !== want) continue;
      const v = ms[k] && ms[k].effortLevel;
      if (typeof v === "string" && PERSISTED.has(v)) return { state: "known", level: v, source: name };
    }
    if (name !== "user" && typeof l.json.effortLevel === "string" && PERSISTED.has(l.json.effortLevel)) return { state: "known", level: l.json.effortLevel, source: name };
  }
  return { state: "none" };
}

export type EffortPick = { model: string; effort: string; ts: number; win?: string }; // win = 고른 창의 표식(그 창이 켜질 때 만드는 값)
export type EffortDrift = { sig: string; ko: string; en: string; popup?: boolean }; // popup = 창 알림으로도 한 번 띄움(다시 연 직후 · 이 창에서 방금 바꾼 순간 — src/extension.ts popCcNotice)
// 다시 연 직후의 어긋남을 알리는 글 — 경고 줄과 창이 켜질 때 한 번 띄우는 알림이 같은 글을 쓴다
export function openedDifferentText(lastEffort: string, saved: string): { ko: string; en: string } {
  return {
    ko: `Claude: 이 프로젝트의 지난 답은 강도 '${lastEffort}'였는데, 저장된 값은 '${saved}'예요. 이 창이 '${saved}'로 열렸을 수 있으니, 보내기 전에 모델 버튼에서 강도를 확인하세요.`,
    en: `Claude: this project's last answer used effort '${lastEffort}', but the saved value is '${saved}'. This window may have opened with '${saved}' — check the effort on the model button before you send.`,
  };
}
// 지난 답이 max 였던 프로젝트를 다시 열었을 때의 글(D-2026-12-15-cc-warn-flow) — max 는 어느 설정 파일에도 저장되지 않아 이 창은 저장된 값으로 열린다. 다시 고르기 전에는 max 로 이어지지 않는다
// saved 가 비면 저장된 강도가 어디에도 없는 프로젝트 — 어느 강도로 열릴지는 말하지 않고 'max 가 아닌 강도'라고만 한다
const maxBackTo = (saved: string, projectValue: boolean): { ko: string; en: string } => !saved ? { ko: "max 가 아닌 강도", en: "an effort other than 'max'" }
  : { ko: `${projectValue ? "이 프로젝트에 고정된 값" : "저장된 값"}인 '${saved}'`, en: `${projectValue ? "the value pinned to this project" : "the saved value"}, '${saved}'` };
export function openedMaxText(saved: string, projectValue: boolean): { ko: string; en: string } {
  const b = maxBackTo(saved, projectValue);
  return {
    ko: `Claude: 이 프로젝트의 지난 답은 강도 'max'였어요. max 는 저장되지 않는 값이라 이 창은 ${b.ko}로 열렸을 수 있어요. max 로 이어 가려면 보내기 전에 모델 버튼에서 다시 고르세요.`,
    en: `Claude: this project's last answer used effort 'max'. 'max' can't be saved, so this window may have opened with ${b.en}. To continue with 'max', pick it again on the model button before you send.`,
  };
}
// 지금 대화가 max 일 때(이 창에서 답이 나온 뒤) — 저장된 값이 있으면 종전 글 그대로
export function reopenMaxText(saved: string, projectValue: boolean): { ko: string; en: string } {
  const b = maxBackTo(saved, projectValue);
  return {
    ko: `Claude: 지금 대화의 강도 'max'는 저장되지 않는 값이라, 창을 다시 열면 ${b.ko}로 돌아갈 수 있어요.`,
    en: `Claude: this conversation's 'max' effort can't be saved, so reopening the window may return it to ${b.en}.`,
  };
}
// 다시 연 직후 저장된 값을 지난 답에 맞춰 고쳤을 때의 글 — 창에 한 번 띄우는 알림과 경고 줄이 같은 글을 쓴다(D-2026-12-03-cc-follow · 사용자 실보고 2026-12-04).
// 무엇을 무엇으로 고쳤는지(parts — pinNoticeParts 의 조각 글) · 이 창은 고치기 전 값으로 열렸을 수 있다는 것 · 다시 불러오면 고친 값으로 열린다는 것을 말한다
export function openFixedText(parts: { ko: string[]; en: string[] }): { ko: string; en: string } {
  return {
    ko: `Claude: 이 프로젝트에 저장된 값이 지난 답과 달라서, 지난 답에 맞춰 고쳤어요(${parts.ko.join(" · ")}). 이 창은 고치기 전 값으로 열렸을 수 있어요 — 창을 다시 불러오면 고친 값으로 열립니다.`,
    en: `Claude: this project's saved values differed from its last answer, so they were corrected to match it (${parts.en.join(" · ")}). This window may have opened with the old values — reload the window to open with the corrected ones.`,
  };
}
// 이 창에서 답이 나온 뒤에도 저장된 값과 답이 다를 때의 글(다시 열면 바뀔 수 있다)
export function reopenDifferentText(cur: string, saved: string, projectValue: boolean): { ko: string; en: string } {
  return {
    ko: `Claude: 이 대화의 최근 답은 강도 '${cur}'인데 ${projectValue ? "이 프로젝트에 고정된 값" : "저장된 값"}은 '${saved}'예요. 지금 대화는 그대로지만 창을 다시 열면 '${saved}'로 바뀔 수 있어요. 유지하려면 이 창에서 강도를 다시 고르세요(같은 값은 저장되지 않으니 다른 값을 골랐다가 되돌리세요).`,
    en: `Claude: the latest answer used effort '${cur}', but ${projectValue ? "the value pinned to this project" : "the saved value"} is '${saved}'. This conversation stays as it is, but reopening the window may change it to '${saved}'. To keep it, pick the effort again in this window (the same value isn't saved, so pick another value and switch back).`,
  };
}
// 경고 판정(순수) — 최근 답 강도 ≠ 다시 열 때 값. 이 창에서 바꾼 것 · 바꾸지 않았는데 달라진 것은 cc-change.ts 가 맡는다(D-2026-12-21-cc-change-notice).
// noSavedEffort = 저장된 강도가 어디에도 없음을 확인함(모르는 것과 다름) — max 로 쓰는 프로젝트는 이때도 다시 열면 max 가 이어지지 않으므로 알린다(확인 검증 1회차 · D-2026-12-15-cc-warn-flow)
// pendingPick = 이 프로젝트에서 직접 고르고 그 뒤 차례의 답이 아직 없는 강도(cc-change.ts pendingEffortPick) — 그 값이 다시 열 때 값이면 어긋남은 '바꾸셨어요' 경고가 이미 말한다
// quietMax = 지금 max 는 이 창에서 고른 순간 이미 알린 것(cc-change.ts maxFromHere) — 그 글이 'max 는 저장되지 않는다'와 저장된 값을 말했으므로 답이 나온 뒤의 안내를 새로 올리지 않는다(한 창에서 한 번)
// told = 이 창에서 값을 모르는 바꿈을 알리는 중 — 그 글이 저장된 값과 다시 열 때를 이미 말하므로 답이 나온 뒤의 안내(다른 강도도)를 새로 올리지 않는다. 다음 답이 나온 뒤에도 다르면 그때 올린다
// listed = 이미 올라 있는 경고의 이름들 — 바로 그 안내가 올라 있으면 위의 경우에도 그대로 둔다(내렸다가 다시 올리면 확인한 안내가 또 뜬다)
export function ccEffortDrifts(inp: { trail: EffortTrail; reopen: { level: string; source: string } | null; pendingPick: EffortPick | null; nowMs: number; freshMs: number; openedAtMs?: number; noSavedEffort?: boolean; quietMax?: boolean; told?: boolean; listed?: string[] }): EffortDrift[] {
  const { trail, reopen, nowMs, freshMs } = inp;
  const last = trail.last;
  if (!last || nowMs - last.ts >= freshMs) return []; // 옛 답은 비교하지 않는다(모델 경고와 같은 신선도)
  const p = inp.pendingPick;
  if (p && reopen && normModelKey(p.model) === normModelKey(last.model) && p.effort === reopen.level) return []; // 방금 직접 고른 값 — 따로 말한다
  // [D-2026-12-03-cc-follow] 이 창이 켜진 뒤 아직 답이 없을 때(= 다시 연 직후)의 어긋남은 '앞으로 바뀔 수 있다'가 아니라 '이 창이 저장된 값으로 열렸을 수 있다'가 사실이다 —
  //  첫 말을 보내기 전에 확인하라고 말한다(사용자 실보고 2026-12-03: 다시 여니 medium 으로 시작했는데, 다른 값으로 답이 나간 뒤에야 알았다)
  // max 도 여기서 말한다(D-2026-12-15-cc-warn-flow · 사용자 실보고 2026-12-15): 전에는 max 를 빼고 '다시 열면 돌아갈 수 있어요'만 냈는데, 한 번 확인하면 다시 뜨지 않아 창을 다시 열 때마다
  //  저장된 값으로 열리는데도 아무 안내가 없었다.
  const atOpen = typeof inp.openedAtMs === "number" && Number.isFinite(inp.openedAtMs) && last.ts < inp.openedAtMs;
  // [사용자 판단 2026-12-20 '한 창에서 한 번' · 2026-12-21 05:06 '모든 강도에'] 다시 연 직후의 안내와 첫 답 뒤의 안내는 같은 사실이라 경고 하나로 둔다 — 글만 단계에 맞게 바뀌고(기록의 글을 그
  //  자리에서 고침 · 확인 표시는 그대로) 확인하면 그 창을 닫을 때까지 다시 뜨지 않는다. 새 창은 다시 연 직후의 알림이 같은 경고를 새로 올린다(popCcNotice). 모델이나 저장된 값이 바뀌면 이름이 달라져
  //  그 값의 안내가 한 번. (종전에는 두 단계가 다른 경고라 앞 경고를 확인해도 첫 답 뒤 새 경고로 다시 떴다 — max 는 12-20, 나머지 강도는 12-21 에 합쳤다)
  const here = !!reopen && reopen.source !== "user", popup = atOpen ? { popup: true } : {};
  const already = (sig: string, said: boolean | undefined): boolean => !!said && !atOpen && !(inp.listed || []).includes(sig);
  if (last.effort === "max") {
    if (!(reopen || inp.noSavedEffort)) return [];
    const lv = reopen ? reopen.level : "", t = atOpen ? openedMaxText(lv, here) : reopenMaxText(lv, here), sig = `cc-effort-max:${normModelKey(last.model)}:max!${lv || "-"}`;
    return already(sig, inp.told || inp.quietMax) ? [] : [{ sig, ko: t.ko, en: t.en, ...popup }];
  }
  if (!reopen || reopen.level === last.effort) return [];
  const t = atOpen ? openedDifferentText(last.effort, reopen.level) : reopenDifferentText(last.effort, reopen.level, here), sig = `cc-effort-diff:${normModelKey(last.model)}:${last.effort}!${reopen.level}`;
  return already(sig, inp.told) ? [] : [{ sig, ko: t.ko, en: t.en, ...popup }];
}

// ── 프로젝트별 고정 ──
export type ClaudeChoices = { model: string; efforts: Record<string, string> };
export type ChoiceChange = { model?: string | null; efforts: Record<string, string | null> };
// [D-2026-12-02-cc-pick-note] 고른 순간 알림의 '이전 값' — 고르기 직전에 이 프로젝트에 적용돼 있던 값(프로젝트 파일의 그 칸 · 옮겨 적기 전에 읽은 것).
// 강도는 프로젝트 값이 없으면 최근 답이 쓴 값(같은 모델일 때만)으로 대신한다. 모르거나 새 값과 같으면 null(새 값만 말한다 — 지어내지 않음).
// 모델은 프로젝트 파일의 값만 쓴다(답 기록의 정식 이름과 설정의 별칭은 이름 체계가 달라 '바뀜'으로 잘못 보일 수 있음 — 모델 어긋남은 기존 경고가 따로 말한다).
export type PickFrom = { model: string | null; efforts: Record<string, string | null> };
// 프로젝트 파일(로컬 → 공유)에 적혀 있던 그 모델의 강도 — 여기서는 '무엇이 적혀 있었나'만 묻는다. 다시 열 때 값 판독(reopenEffortFor)은 다른 모델의 상한·별칭 칸·환경 변수 지정이
// 하나라도 있으면 통째로 '모름'을 돌려주므로 쓰지 않는다(구현 검증 1회차: 다른 모델에만 상한이 있어도 알고 있는 이전 값이 빠짐). 같은 층에서는 모델별 칸 먼저, 그다음 맨 위 칸.
function projectEffortCell(layers: SettingsLayer[], model: string): string | null {
  const want = normModelKey(model);
  for (const l of layers) {
    if (l.state !== "read") continue;
    const ms = (l.json.modelSettings && typeof l.json.modelSettings === "object" ? l.json.modelSettings : {}) as Record<string, any>;
    // 바뀐 바로 그 칸(같은 이름) 먼저 — 꼬리표만 다른 칸([1m] 과 기본 칸)이 함께 있을 때 다른 칸의 값을 이전 값으로 말하지 않게(구현 검증 2회차). 고정은 그 이름의 칸에 그대로 적는다
    const exact = Object.prototype.hasOwnProperty.call(ms, model) && ms[model] ? ms[model].effortLevel : undefined;
    if (typeof exact === "string" && PERSISTED.has(exact)) return exact;
    for (const k of Object.keys(ms)) {
      if (normModelKey(k) !== want) continue;
      const v = ms[k] && ms[k].effortLevel;
      if (typeof v === "string" && PERSISTED.has(v)) return v;
    }
    if (typeof l.json.effortLevel === "string" && PERSISTED.has(l.json.effortLevel)) return l.json.effortLevel;
  }
  return null;
}
export function pickFromValues(change: ChoiceChange, before: { local: SettingsLayer; project: SettingsLayer }, last: { model: string; effort: string } | null): PickFrom {
  const out: PickFrom = { model: null, efforts: {} };
  if (change.model) {
    for (const l of [before.local, before.project]) {
      if (l.state === "read" && typeof l.json.model === "string" && l.json.model) { if (l.json.model !== change.model) out.model = l.json.model; break; }
    }
  }
  for (const k of Object.keys(change.efforts)) {
    const to = change.efforts[k];
    if (!to) continue;
    const pinned = projectEffortCell([before.local, before.project], k);
    const from = pinned ? pinned : (last && last.effort && normModelKey(last.model) === normModelKey(k) ? last.effort : null);
    out.efforts[k] = from && from !== to ? from : null;
  }
  return out;
}
// 고른 순간 알림의 조각 글 — 이전 값을 알면 '이전 → 새 값', 모르면 종전대로 새 값만
export function pinNoticeParts(change: ChoiceChange, from: PickFrom | null): { ko: string[]; en: string[] } {
  const ko: string[] = [], en: string[] = [];
  if (change.model) {
    const f = from && from.model;
    ko.push(f ? `모델 ${f} → ${change.model}` : `모델 ${change.model}`);
    en.push(f ? `model ${f} → ${change.model}` : `model ${change.model}`);
  }
  for (const k of Object.keys(change.efforts)) {
    const to = change.efforts[k];
    if (!to) continue;
    const name = normModelKey(k).replace(/^claude-/, "");
    const f = from && from.efforts[k];
    ko.push(f ? `${name} 강도 ${f} → ${to}` : `${name} ${to}`);
    en.push(f ? `${name} effort ${f} → ${to}` : `${name} ${to}`);
  }
  return { ko, en };
}
export function readClaudeChoices(json: any): ClaudeChoices {
  const efforts: Record<string, string> = {};
  const ms = json && json.modelSettings && typeof json.modelSettings === "object" ? json.modelSettings : {};
  for (const k of Object.keys(ms)) { const v = ms[k] && ms[k].effortLevel; if (typeof v === "string" && v) efforts[k] = v; }
  return { model: json && typeof json.model === "string" ? json.model : "", efforts };
}
export function diffClaudeChoices(prev: ClaudeChoices, cur: ClaudeChoices): ChoiceChange | null {
  const change: ChoiceChange = { efforts: {} };
  let any = false;
  if (prev.model !== cur.model) { change.model = cur.model || null; any = true; }
  for (const k of new Set([...Object.keys(prev.efforts), ...Object.keys(cur.efforts)])) {
    if (prev.efforts[k] !== cur.efforts[k]) { change.efforts[k] = cur.efforts[k] || null; any = true; }
  }
  return any ? change : null;
}
// 패널 선택은 한 번에 한 항목만 바꾼다 — 여러 항목이 한꺼번에 바뀌어 보이면 다른 창의 선택이 섞였을 수 있어 어느 것이 내 것인지 모른다(검증 재현: B 의 Opus 강도 + A 의 다른 모델 강도)
export function isSingleChoice(change: ChoiceChange): boolean {
  return (change.model !== undefined ? 1 : 0) + Object.keys(change.efforts).length === 1;
}
// 프로젝트 파일에 옮겨 적어도 되는 선택인가 — 모델 경고용 귀속(포커스 뒤 2초 여유)은 창 전환 직후 두 창이 모두 참이 되어 쓰기에 쓸 수 없다(검증 재현: A 포커스 끝 1000·B 시작 1100·변경 1500).
// 그래서 여유 없이 판정한다: 포커스를 잃은 뒤의 변경은 내 것이 아니고, 포커스를 얻은 직후(사람이 고를 수 없는 시간)의 변경도 내 것으로 보지 않는다. 불확실하면 쓰지 않는다.
export function shouldPinChoice(settingsMtimeMs: number, focusStartMs: number | null, focusEndMs: number | null, leadMs = 500): boolean {
  if (typeof focusStartMs !== "number" || !Number.isFinite(focusStartMs) || !Number.isFinite(settingsMtimeMs)) return false;
  if (settingsMtimeMs < focusStartMs + leadMs) return false;
  return typeof focusEndMs === "number" && Number.isFinite(focusEndMs) ? settingsMtimeMs <= focusEndMs : true;
}

// 원문 서식(줄 끝·끝 줄바꿈·BOM·들여쓰기)을 지키며 다시 쓴다. 다른 항목(권한 등)은 건드리지 않는다.
export function renderLike(raw: string | null, obj: any): string {
  const src = raw || "";
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const bom = src.charCodeAt(0) === 0xfeff ? "﻿" : "";
  return bom + JSON.stringify(obj, null, 2).replace(/\n/g, eol) + (raw === null || /\n$/.test(src) ? eol : "");
}
export function parseProjectFile(raw: string | null): any | null {
  if (raw === null) return {};
  try {
    const j = JSON.parse(raw.replace(/^﻿/, ""));
    return j && typeof j === "object" && !Array.isArray(j) ? j : null;
  } catch { return null; }
}
function setModelEffort(j: any, model: string, level: string | null): void {
  if (level) {
    if (!j.modelSettings || typeof j.modelSettings !== "object") j.modelSettings = {};
    j.modelSettings[model] = { ...(j.modelSettings[model] || {}), effortLevel: level };
    return;
  }
  if (!j.modelSettings || !j.modelSettings[model]) return;
  delete j.modelSettings[model].effortLevel;
  if (!Object.keys(j.modelSettings[model]).length) delete j.modelSettings[model];
  if (!Object.keys(j.modelSettings).length) delete j.modelSettings;
}
export function mergeProjectPin(raw: string | null, change: ChoiceChange): { ok: true; text: string; changed: boolean } | { ok: false; why: "unreadable" } {
  const j = parseProjectFile(raw);
  if (!j) return { ok: false, why: "unreadable" };
  const before = JSON.stringify(j);
  if (change.model !== undefined) { if (change.model) j.model = change.model; else delete j.model; }
  for (const k of Object.keys(change.efforts)) setModelEffort(j, k, change.efforts[k]);
  const changed = JSON.stringify(j) !== before;
  return { ok: true, text: changed ? renderLike(raw, j) : (raw || ""), changed };
}
// 고정 풀기 — 하네스가 적은 칸을 지운다(화면에 보이던 그 값). 다른 항목은 건드리지 않는다.
export function removeProjectPin(raw: string | null, rec: PinRecord): { ok: true; text: string; changed: boolean } | { ok: false; why: "unreadable" } {
  const j = parseProjectFile(raw);
  if (!j) return { ok: false, why: "unreadable" };
  const before = JSON.stringify(j);
  if (rec.model) delete j.model;
  for (const k of rec.efforts || []) setModelEffort(j, k, null);
  const changed = JSON.stringify(j) !== before;
  return { ok: true, text: changed ? renderLike(raw, j) : (raw || ""), changed };
}

export const projectLocalFile = (ws: string): string => path.join(ws, ".claude", "settings.local.json");
export const projectSharedFile = (ws: string): string => path.join(ws, ".claude", "settings.json");

// git 프로젝트에서 이 파일이 커밋에 섞이지 않게 한다: 이미 올라가 있으면 쓰지 않고, 무시 대상이 아니면 이 저장소 로컬 제외 목록(.git/info/exclude)에 한 줄 더한다. 판정 불가면 쓰지 않는다.
export function projectPinGitGuard(ws: string, run?: (args: string[]) => { status: number | null; stdout: string }): { ok: true } | { ok: false; why: "tracked" | "git-unknown" | "exclude-failed" } {
  const git = run || ((args: string[]) => {
    const r = spawnSync("git", ["-C", ws, ...args], { encoding: "utf8", timeout: 3000, windowsHide: true });
    return { status: r.error ? null : r.status, stdout: String(r.stdout || "") };
  });
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return fs.existsSync(path.join(ws, ".git")) ? { ok: false, why: "git-unknown" } : { ok: true };
  const rel = ".claude/settings.local.json";
  const tracked = git(["ls-files", "--error-unmatch", "--", rel]);
  if (tracked.status === 0) return { ok: false, why: "tracked" };
  if (tracked.status === null) return { ok: false, why: "git-unknown" };
  const ign = git(["check-ignore", "-q", "--", rel]);
  if (ign.status === 0) return { ok: true };
  if (ign.status !== 1) return { ok: false, why: "git-unknown" };
  const prefix = git(["rev-parse", "--show-prefix"]);
  const ex = git(["rev-parse", "--git-path", "info/exclude"]);
  if (prefix.status !== 0 || ex.status !== 0 || !ex.stdout.trim()) return { ok: false, why: "git-unknown" };
  try {
    const file = path.resolve(ws, ex.stdout.trim());
    let cur = "";
    try { cur = fs.readFileSync(file, "utf8"); } catch (e: any) { if (!e || e.code !== "ENOENT") throw e; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, cur + (cur && !/\n$/.test(cur) ? "\n" : "") + prefix.stdout.trim() + rel + "\n");
    return { ok: true };
  } catch { return { ok: false, why: "exclude-failed" }; }
}

// 기록 = 하네스가 프로젝트 파일에 적은 칸 목록. 값은 두지 않는다 — 값은 늘 파일에서 읽으므로 기록과 파일의 값이 어긋날 일이 없다(쓰는 도중 꺼져도 표시·풀기 유지).
// released = 사용자가 대시보드에서 '풀기'를 누른 폴더 — 자동 기억(src/cc-remember.ts)이 다시 적지 않는다(직접 고른 값은 그대로 고정 · 표식 유지 · D-2026-11-11-cc-remember 구현 검증 1회차 f-77b616e1)
// picks = 칸별로 사용자가 고른 시각(강도 'e:<모델 키>' · 모델 'model' · 풀기 '*' = 모든 칸) — 늦게 옮겨지는 옛 선택이 더 늦은 선택·풀기를 덮지 않게(D-2026-11-11-cc-remember · 구현 검증 f-6d10e2a8)
// auto = 하네스가 스스로(처음 볼 때 기억 · 최근 답 따라가기) 그 칸을 적은 때(칸 이름은 picks 와 같은 규칙: 강도 e:<모델 칸> · 모델 model) — 직접 고른 시각(picks)과 따로 둔다(직접 선택의 순서 판정에 섞이지 않게).
// 프로젝트 값 따라가기(D-2026-12-03-cc-follow)가 '그 칸이 마지막으로 적힌 때'를 picks 와 auto 가운데 늦은 쪽으로 본다
// openFix = 다시 연 직후에 지난 답에 맞춰 고친 칸과 그 '고치기 전 값'(D-2026-12-03-cc-follow ③) — 고칠 때 이미 열려 있던 창은 고치기 전 값으로 돌고 있을 수 있어, 그 창이 낸 답으로
//  프로젝트 값을 되돌리지 않는 데 쓴다. 창이 아니라 이 기록에 둔다: 그 창에서 낡은 값으로 답한 뒤 창을 다시 불러와도 그 답은 여전히 '낡은 값으로 돌던 창의 답'이기 때문이다
//  (구현 검증 1회차: 창마다 따로 기억했더니, 다시 불러온 창이 그 답을 보고 방금 고친 값을 되돌렸다).
//  칸마다 따로 적는다(칸 하나 = 기억 하나 · 구현 검증 2회차 준비 중 자체 점검: 한 덩어리로 두었더니 ① 다른 모델의 강도 칸을 새로 고치면 그 칸은 지켜지지 않았고
//  ② 창을 바꿔 가며 두 번 고치면 '어느 창부터 믿는가'가 칸마다 달라야 하는데 하나뿐이었다).
//  cell = 고정 기록 picks 와 같은 칸 이름('model' 또는 'e:<강도 칸의 정확한 이름>') · key = 강도 칸이면 그 모델의 이름(꼬리표 뗀 것) · model = 강도 칸이면 그 고침이 따른 답의 모델 이름 그대로 ·
//  stale = 고치기 전 값 · to = 고쳐 적은 값(이 기억은 프로젝트 값이 그 값인 동안만 효력이 있다 — 고치지 못했거나 그 뒤에 값이 달라졌으면 지킬 고침이 없다) ·
//  at = 고친 때 · until = 이때부터의 답은 믿는다(그 뒤에 처음 켜진 창이 켜진 때 · 모델 칸은 사용자가 대화 안에서 고치기 전 모델을 고른 때도 · 아직 없으면 고칠 때 열려 있던 창만 있는 것)
export type OpenFixPart = { cell: string; key?: string; model?: string; stale: string; to?: string; at: number; until?: number };
export type OpenFix = OpenFixPart[];
export type PinRecord = { model?: boolean; efforts: string[]; ts: number; error?: string; released?: boolean; picks?: Record<string, number>; auto?: Record<string, number>; openFix?: OpenFix };
export function readRaw(file: string): { raw: string | null } | null {
  try { return { raw: fs.readFileSync(file, "utf8") }; } catch (e: any) { return e && e.code === "ENOENT" ? { raw: null } : null; }
}
// 교체: 시간이 걸리는 임시 파일 쓰기를 먼저 끝내고, 교체 바로 전에 다시 읽어 합칠 때 본 내용과 같을 때만 바꾼다.
// 이 파일에는 프로세스 사이에 함께 쓸 잠금이 없다 — Claude Code 자신도 프로세스 안에서만 줄을 세운다(2.1.295 저장 함수 판독). 그래서 다시 읽은 직후~교체 사이의 틈은 닫을 수 없고, 그 폭을 최소로 줄이는 것이 보장 범위다.
export type PinReplace = (file: string, expected: string | null, text: string) => "ok" | "changed" | "failed";
export function replaceIfSame(file: string, expected: string | null, text: string): "ok" | "changed" | "failed" {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  const drop = () => { try { fs.unlinkSync(tmp); } catch { /* 없음 */ } };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, text, "utf8");
    for (let i = 0; i < 12; i++) {
      const now = readRaw(file);
      if (!now) { drop(); return "failed"; }
      if (now.raw !== expected) { drop(); return "changed"; }
      try { fs.renameSync(tmp, file); return "ok"; } catch { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } catch { /* 잠깐 뒤 다시 */ } }
    }
  } catch { /* 아래 실패 */ }
  drop();
  return "failed";
}
function writeMerged(file: string, merge: (raw: string | null) => { ok: true; text: string; changed: boolean } | { ok: false; why: "unreadable" }, replace: PinReplace): { ok: boolean; why?: string } {
  for (let i = 0; i < 3; i++) {
    const cur = readRaw(file);
    if (!cur) return { ok: false, why: "unreadable" };
    const m = merge(cur.raw);
    if (!m.ok) return { ok: false, why: m.why };
    if (!m.changed) return { ok: true };
    const r = replace(file, cur.raw, m.text);
    if (r === "ok") return { ok: true };
    if (r === "failed") return { ok: false, why: "write-failed" };
  }
  return { ok: false, why: "busy" }; // 계속 바뀌면 덮어쓰지 않는다
}
export function applyProjectPin(ws: string, change: ChoiceChange, replace: PinReplace = replaceIfSame, guard: (ws: string) => { ok: boolean; why?: string } = projectPinGitGuard): { ok: boolean; why?: string } {
  const file = projectLocalFile(ws);
  const cur = readRaw(file);
  if (!cur) return { ok: false, why: "unreadable" };
  const m = mergeProjectPin(cur.raw, change);
  if (!m.ok) return { ok: false, why: m.why };
  if (!m.changed) return { ok: true };
  const g = guard(ws); // 오래 걸릴 수 있는 git 확인을 먼저 끝내고, 합치기는 그 뒤 최신 내용으로
  if (!g.ok) return { ok: false, why: g.why };
  return writeMerged(file, (raw) => mergeProjectPin(raw, change), replace);
}
export function clearProjectPin(ws: string, rec: PinRecord, replace: PinReplace = replaceIfSame): { ok: boolean; why?: string } {
  return writeMerged(projectLocalFile(ws), (raw) => removeProjectPin(raw, rec), replace);
}
// 쓰기 전 기록 — 이번에 다루는 칸을 넓게 적어 둔다(도중에 꺼져도 칸이 빠지지 않게)
export function plannedPinRecord(rec: PinRecord | undefined, change: ChoiceChange, nowMs: number): PinRecord {
  const efforts = new Set((rec && rec.efforts) || []);
  for (const k of Object.keys(change.efforts)) efforts.add(k);
  const out: PinRecord = { efforts: [...efforts], ts: nowMs };
  if ((rec && rec.model) || change.model !== undefined) out.model = true;
  if (rec && rec.released) out.released = true;
  if (rec && rec.picks) out.picks = { ...rec.picks };
  if (rec && rec.auto) out.auto = { ...rec.auto };
  if (rec && rec.openFix) out.openFix = rec.openFix;
  return out;
}
// 쓰기 뒤 기록 — 성공이면 지운 칸을 빼고 오류를 지운다. 실패면 이전 칸 그대로 두고 이유만 남긴다.
export function nextPinRecord(rec: PinRecord | undefined, change: ChoiceChange, result: { ok: boolean; why?: string }, nowMs: number): PinRecord {
  const efforts = new Set((rec && rec.efforts) || []);
  const out: PinRecord = { efforts: [], ts: nowMs };
  let model = !!(rec && rec.model);
  if (result.ok) {
    if (change.model !== undefined) model = !!change.model;
    for (const k of Object.keys(change.efforts)) { if (change.efforts[k]) efforts.add(k); else efforts.delete(k); }
  } else out.error = result.why || "unknown";
  out.efforts = [...efforts];
  if (model) out.model = true;
  if (rec && rec.released) out.released = true;
  if (rec && rec.picks) out.picks = { ...rec.picks };
  if (rec && rec.auto) out.auto = { ...rec.auto };
  if (rec && rec.openFix) out.openFix = rec.openFix;
  return out;
}
// 화면 표시용 — 하네스가 적은 칸의 지금 값(파일이 정본)
export function pinnedItems(rec: PinRecord | undefined, layer: SettingsLayer): { model: string; efforts: Record<string, string> } {
  const out = { model: "", efforts: {} as Record<string, string> };
  if (!rec || layer.state !== "read") return out;
  if (rec.model && typeof layer.json.model === "string") out.model = layer.json.model;
  for (const k of rec.efforts || []) {
    const cur = layer.json.modelSettings && layer.json.modelSettings[k] && layer.json.modelSettings[k].effortLevel;
    if (typeof cur === "string") out.efforts[k] = cur;
  }
  return out;
}
