// ── 모델 · 강도 경고(두뇌 설정 어긋남)가 뜬 때와 사라진 때의 이력 — D-2026-12-23-drift-log ──
// 경고 목록(integrity.json)은 '지금 떠 있는 것'이라 어긋남이 풀리면 그 줄이 지워진다 — 뒤에 '그때 떴었나'를 볼 길이 없었다(사용자 실보고 2026-11-29 13:16).
// 그래서 경고 목록을 맞추는 바로 그 자리에서, 목록에 있는 것과 이 이력을 맞대어 프로젝트마다 경고 하나를 한 줄로 남긴다.
// 여기는 판단만 한다(파일 읽기 · 쓰기는 extension.ts syncBrainDrift · ackIntegrity). 목록을 재료로 삼으므로 어느 창이 올리고 내렸든 줄은 하나다.
import { instrWhen } from "./ui-instr";

type Tr = (ko: string, en: string) => string;
// at = 뜬 때 · ack = '확인함'을 누른 때(0 = 눌렀지만 때를 모름) · until = 목록에서 내려간 때 · blind = 값이 맞아서가 아니라 견줄 값을 알 수 없어 내려감 · again = 같은 경고가 이어서 다시 뜬 횟수
export type DriftRow = { sig: string; ko: string; en: string; at: number; ack?: number; until?: number; blind?: boolean; again?: number };
export type LiveDrift = { sig: string; ko: string; en: string; at: number; ack: boolean };
export const DRIFT_LOG_KEEP = 40;                          // 프로젝트마다 남기는 줄
export const DRIFT_LOG_MS = 30 * 24 * 60 * 60 * 1000;      // 사라진 뒤 남기는 기간
export const DRIFT_REJOIN_MS = 10 * 60 * 1000;             // 사라졌다가 이 안에 같은 경고가 다시 뜨면 새 줄이 아니라 그 줄을 잇는다(깜빡임이 목록을 채워 옛 줄을 밀어내지 않게)

// 지금 목록에 있는 경고(live)에 이력을 맞춘다. 적을 것이 없으면 받은 배열을 그대로 돌려준다(부르는 쪽은 그때 쓰지 않는다)
export function noteDrifts(rows: DriftRow[], live: LiveDrift[], cannotCompare: (sig: string) => boolean, now: number): DriftRow[] {
  const out = rows.map((r) => ({ ...r }));
  let changed = false;
  for (const l of live) {
    const r = out.filter((x) => x.sig === l.sig).pop();
    if (!r || (r.until !== undefined && now - r.until > DRIFT_REJOIN_MS)) {
      out.push({ sig: l.sig, ko: l.ko, en: l.en, at: l.at, ...(l.ack ? { ack: 0 } : {}) });
      changed = true;
      continue;
    }
    // 다시 뜸 = 사라졌다가 곧 다시 떴거나, 확인한 것이 새로 올라옴(창을 다시 열면 확인한 안내도 새로 알린다 — extension.ts popCcNotice)
    if (r.until !== undefined || (r.ack !== undefined && !l.ack)) { delete r.until; delete r.blind; if (!l.ack) delete r.ack; r.again = (r.again || 0) + 1; changed = true; }
    if (l.ack && r.ack === undefined) { r.ack = 0; changed = true; } // 누른 때는 누른 자리에서 적는다(ackDrift) — 여기서 처음 보는 것은 때를 모른다
    if (r.ko !== l.ko || r.en !== l.en) { r.ko = l.ko; r.en = l.en; changed = true; }
  }
  const up = new Set(live.map((l) => l.sig));
  for (const r of out) if (r.until === undefined && !up.has(r.sig)) { r.until = now; if (cannotCompare(r.sig)) r.blind = true; changed = true; }
  const fresh = out.filter((r) => r.until === undefined || now - r.until <= DRIFT_LOG_MS);
  const extra = fresh.length - DRIFT_LOG_KEEP;
  const kept = extra > 0 ? fresh.filter((r, i) => i >= extra || r.until === undefined) : fresh;
  return changed || kept.length !== rows.length ? kept : rows;
}

// '확인함'을 누른 때 — 누른 그 자리에서 적는다(다음 계산까지 미루면 창을 닫았다 다시 연 때가 누른 때로 적힌다)
export function ackDrift(rows: DriftRow[], sig: string, now: number): DriftRow[] {
  const i = rows.map((r) => r.sig === sig && r.until === undefined).lastIndexOf(true);
  return i < 0 ? rows : rows.map((r, k) => (k === i ? { ...r, ack: now } : r));
}

// 이 경고의 두 값을 지금 견줄 수 있는가 — 견줄 값을 몰라 내려간 경고가 '값이 다시 맞았다'로 읽히지 않게 한다.
// have = 이번 계산이 가진 것(최근 Claude 답 · 그 답의 강도 · 다시 열 때 값 · 이 프로젝트에서 고른 모델 · 검증 Codex 의 최근 모델/강도 · 구현 Codex 의 모델/강도)
export type DriftHave = { ccAnswer: boolean; ccEffort: boolean; ccSaved: boolean; ccPick: boolean; cxModel: boolean; cxEffort: boolean; ciModel: boolean; ciEffort: boolean };
export function driftBlind(sig: string, have: DriftHave): boolean {
  const k = sig.slice(0, sig.indexOf(":"));
  if (!k.startsWith("cc-")) return k === "cx-model" ? !have.cxModel : k === "cx-effort" ? !have.cxEffort : k === "ci-model" ? !have.ciModel : !have.ciEffort;
  if (!have.ccAnswer) return true;
  if (k === "cc-model") return !have.ccPick;
  if (k === "cc-effort-max" || k === "cc-effort-diff") return !have.ccEffort || !have.ccSaved; // 최근 답의 강도 ↔ 다시 열 때 값(src/cc-effort.ts ccEffortDrifts)
  return (k === "cc-effort-change" || k === "cc-model-change") && !have.ccEffort;              // 직전 답 ↔ 이번 답(src/cc-change.ts — 강도 기록이 있는 답만 견준다)
}

export type DriftLogView = { readError: boolean; total: number; summary: string; items: Array<{ live: boolean; when: string; note: string; text: string }> };
// 실시간 검증 화면 '기록'의 한 줄 — 새것부터. 글은 여기서 다 만들고 화면은 그대로 붙인다(src/ui-verify.ts vDriftLog)
export function driftLogView(rows: DriftRow[] | null, T: Tr, now: number): DriftLogView {
  if (!rows) return { readError: true, total: 0, summary: T("기록을 불러올 수 없음(판독 실패)", "cannot read the records (read failure)"), items: [] };
  const on = rows.filter((r) => r.until === undefined).length, n = rows.length;
  const items = rows.slice().sort((a, b) => b.at - a.at).map((r) => {
    const up = instrWhen(r.at, T, now), end = r.until === undefined ? "" : instrWhen(r.until, T, now);
    const when = up + T(" 뜸 → ", " shown → ") + (r.until === undefined ? T("아직 떠 있음", "still showing") : r.blind ? end + T(" 사라짐(견줄 값을 알 수 없어서)", " gone (a value to compare is unknown)") : end + T(" 사라짐", " gone"));
    const note = [r.again ? T(`그 사이 ${r.again}번 다시 뜸`, `shown again ${r.again}×`) : "", r.ack === undefined ? "" : T("확인함", "acknowledged") + (r.ack ? " " + instrWhen(r.ack, T, now) : "")].filter(Boolean).join(" · ");
    return { live: r.until === undefined, when, note, text: T(r.ko, r.en) };
  });
  return {
    readError: false, total: n, items,
    summary: !n ? T("아직 없음 — 경고가 뜨면 뜬 때와 사라진 때가 여기 남아요", "none yet — when a warning appears, its start and end are kept here")
      : (on ? T(`지금 ${on}건 떠 있음`, `${on} showing now`) : T("지금 떠 있는 것 없음", "none showing now")) + T(` · 최근 30일 ${n}건`, ` · ${n} in the last 30 days`),
  };
}
