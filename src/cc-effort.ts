// ── Claude 추론 강도 — 실제 답 판독·다시 열 때 값 계산·경고 판정·프로젝트별 고정 ──
// 배경(사용자 실보고 2026-11-03·결정 2026-11-04): 모델별 저장값은 모든 프로젝트가 같이 쓰므로, 다른 프로젝트에서 강도를 고른 뒤 이 창을 다시 열면 강도가 조용히 바뀐다.
// 실측(Claude Code 2.1.295): ① 답 줄의 effort 는 요청에 실어 보낸 값(2.1.212 부터 기록) ② 다시 열 때 프로젝트 전용 설정(.claude/settings.local.json)이 공용 칸을 이긴다(명령줄·패널 재개)
//  ③ 패널 선택은 늘 공용 파일에 저장된다 → 이 창에서 고른 값을 프로젝트 파일에 옮겨 적어야 다시 열어도 유지된다 ④ max 는 저장할 수 없다.
// 원칙: 과소 경고는 허용, 거짓 경고는 불허(판단 재료가 하나라도 불확실하면 침묵). vscode 의존 없음 — 시험(tests/cc-effort.test.js)이 out/cc-effort.js 를 직접 부른다.
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";

export type EffortLast = { model: string; effort: string; ts: number };
export type EffortChange = { model: string; from: string; to: string; ts: number };
export type EffortTrail = { last: EffortLast | null; change: EffortChange | null };

// 사람이 실제로 보낸 말인가 — 도구 결과·안내문·요약·작업 알림·곁가지는 차례를 넘기지 않는다. 옛 판에는 origin 칸이 없어 '없음'도 사람으로 본다.
export function isHumanPrompt(o: any): boolean {
  if (!o || o.type !== "user" || o.isSidechain || o.isMeta || o.isCompactSummary || o.toolUseResult !== undefined) return false;
  if (o.origin && o.origin.kind !== "human") return false;
  const c = o.message && o.message.content;
  return typeof c === "string" ? c.length > 0 : Array.isArray(c) && c.some((b: any) => b && b.type === "text");
}

// 대화 기록 조각에서 '마지막 답의 강도'와 '이번 차례에 강도가 달라진 지점'을 찾는다. 증분 판독이라 앞 조각의 결과(prev)를 이어받는다.
// ★달라진 지점은 다음 사람 말에서 지운다(사용자 실보고 2026-11-07): 지우지 않으면 며칠 전 한 번 바꾼 기록이 '직전 답'이라는 문구로 창을 다시 열 때마다 되살아난다.
//  대화 파일 하나가 한 세션이고 작업 폴더는 차례 중에도 바뀌므로, 사람 말은 폴더와 무관하게 차례 경계로 본다.
// 곁가지 답·합성 답·다른 폴더 답·강도 칸 없는 답은 건너뛴다(칸이 없는 판이면 침묵으로 수렴).
export function parseEffortTrail(text: string, ws: string, normWs: (p: string) => string, prev?: EffortTrail | null): EffortTrail {
  const want = normWs(ws);
  let last = prev ? prev.last : null;
  let change = prev ? prev.change : null;
  for (const s of String(text).split(/\r?\n/)) {
    if (!s || s[0] !== "{") continue;
    const maybeUser = s.indexOf('"type":"user"') >= 0 && s.indexOf('"toolUseResult"') < 0;
    if (!maybeUser && (s.indexOf('"type":"assistant"') < 0 || s.indexOf('"effort":"') < 0)) continue; // 빠른 사전 필터
    let o: any;
    try { o = JSON.parse(s); } catch { continue; } // 조각 경계로 잘린 줄
    if (o && o.type === "user") { if (isHumanPrompt(o)) change = null; continue; }
    if (!o || o.type !== "assistant" || o.isSidechain) continue;
    if (normWs(String(o.cwd || "")) !== want) continue;
    const model = o.message && o.message.model;
    if (typeof model !== "string" || !model || model === "<synthetic>") continue;
    if (typeof o.effort !== "string" || !o.effort) continue;
    const t = Date.parse(o.timestamp || "");
    const ts = Number.isFinite(t) ? t : 0;
    if (last && last.model === model && last.effort !== o.effort) change = { model, from: last.effort, to: o.effort, ts };
    else if (last && last.model !== model) change = null; // 모델이 바뀌면 강도 비교 기준도 새로 시작(모델 어긋남은 별도 경고가 맡음)
    last = { model, effort: o.effort, ts };
  }
  return { last, change };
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
export function reopenEffortFor(model: string, layers: { local: SettingsLayer; project: SettingsLayer; user: SettingsLayer }, envValue?: string): { level: string; source: "local" | "project" | "user" } | null {
  if (envValue) return null;
  const order: Array<["local" | "project" | "user", SettingsLayer]> = [["local", layers.local], ["project", layers.project], ["user", layers.user]];
  const want = normModelKey(model);
  for (const [, l] of order) {
    if (l.state === "unreadable") return null;
    if (l.state !== "read") continue;
    if (l.json.env && l.json.env.CLAUDE_CODE_EFFORT_LEVEL) return null;
    if (l.json.maxEffortLevel !== undefined) return null;
    for (const v of Object.values((l.json.modelSettings || {}) as Record<string, any>)) if (v && v.maxEffortLevel !== undefined) return null;
  }
  for (const [name, l] of order) {
    if (l.state !== "read") continue;
    const ms = (l.json.modelSettings || {}) as Record<string, any>;
    for (const k of Object.keys(ms)) if (!/^claude-/i.test(k)) return null; // 'opus' 같은 별칭 칸은 어느 모델을 뜻하는지 여기서 단정하지 않는다
    for (const k of Object.keys(ms)) {
      if (normModelKey(k) !== want) continue;
      const v = ms[k] && ms[k].effortLevel;
      if (typeof v === "string" && PERSISTED.has(v)) return { level: v, source: name };
    }
    if (name !== "user" && typeof l.json.effortLevel === "string" && PERSISTED.has(l.json.effortLevel)) return { level: l.json.effortLevel, source: name };
  }
  return null;
}

export type EffortPick = { model: string; effort: string; ts: number };
export type EffortDrift = { sig: string; ko: string; en: string };
// 경고 판정(순수). (나) 최근 답 강도 ≠ 다시 열 때 값 → 미리 알림. (다) 직전 답과 강도가 달라짐 → 바뀐 뒤 알림(이 창에서 고른 값·저장 불가라 직접 고를 때만 나오는 max 는 제외).
export function ccEffortDrifts(inp: { trail: EffortTrail; reopen: { level: string; source: string } | null; pick: EffortPick | null; nowMs: number; freshMs: number }): EffortDrift[] {
  const out: EffortDrift[] = [];
  const { trail, reopen, pick, nowMs, freshMs } = inp;
  const last = trail.last;
  if (!last || nowMs - last.ts >= freshMs) return out; // 옛 답은 비교하지 않는다(모델 경고와 같은 신선도)
  // 이 창에서 마지막 답 뒤에 고른 값은 다음 답부터 적용된다 — 방금 직접 고른 값을 경고하지 않는다
  const justPicked = !!pick && !!reopen && normModelKey(pick.model) === normModelKey(last.model) && pick.effort === reopen.level && pick.ts >= last.ts;
  if (reopen && reopen.level !== last.effort && !justPicked) {
    const lv = reopen.level, cur = last.effort, here = reopen.source !== "user";
    const whereKo = here ? "이 프로젝트에 고정된 값" : "저장된 값", whereEn = here ? "the value pinned to this project" : "the saved value";
    const ko = cur === "max"
      ? `Claude: 지금 대화의 강도 'max'는 저장되지 않는 값이라, 창을 다시 열면 ${whereKo}인 '${lv}'로 돌아갈 수 있어요.`
      : `Claude: 이 대화의 최근 답은 강도 '${cur}'인데 ${whereKo}은 '${lv}'예요. 지금 대화는 그대로지만 창을 다시 열면 '${lv}'로 바뀔 수 있어요. 유지하려면 이 창에서 강도를 다시 고르세요(같은 값은 저장되지 않으니 다른 값을 골랐다가 되돌리세요).`;
    const en = cur === "max"
      ? `Claude: this conversation's 'max' effort can't be saved, so reopening the window may return it to ${whereEn}, '${lv}'.`
      : `Claude: the latest answer used effort '${cur}', but ${whereEn} is '${lv}'. This conversation stays as it is, but reopening the window may change it to '${lv}'. To keep it, pick the effort again in this window (the same value isn't saved, so pick another value and switch back).`;
    out.push({ sig: `cc-effort-reopen:${normModelKey(last.model)}:${cur}!${lv}`, ko, en });
  }
  const c = trail.change;
  if (c && c.model === last.model && c.to === last.effort && c.to !== "max" && nowMs - c.ts < freshMs) {
    const mine = !!pick && normModelKey(pick.model) === normModelKey(c.model) && pick.effort === c.to && pick.ts <= c.ts;
    if (!mine) out.push({
      sig: `cc-effort-change:${normModelKey(c.model)}:${c.from}>${c.to}@${c.ts}`,
      ko: `Claude: 직전 답은 강도 '${c.from}'였는데 이번 답은 '${c.to}'예요. 직접 바꾸신 게 아니면 모델 버튼에서 강도를 확인하세요.`,
      en: `Claude: the previous answer used effort '${c.from}', but this one used '${c.to}'. If you didn't change it, check the effort on the model button.`,
    });
  }
  return out;
}

// ── 프로젝트별 고정 ──
export type ClaudeChoices = { model: string; efforts: Record<string, string> };
export type ChoiceChange = { model?: string | null; efforts: Record<string, string | null> };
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
export type PinRecord = { model?: boolean; efforts: string[]; ts: number; error?: string; released?: boolean; picks?: Record<string, number> };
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
