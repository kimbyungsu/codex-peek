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
import { EffortTrail, EffortPick, SettingsLayer, reopenEffortFor, normModelKey, PERSISTED, renderLike, parseProjectFile, readRaw, projectLocalFile, replaceIfSame, projectPinGitGuard, type PinReplace, type PinRecord, type ChoiceChange } from "./cc-effort";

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
