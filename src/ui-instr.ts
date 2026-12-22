// ── 지시(사용자 말 하나마다 새로 세는 검증 묶음) 요약과 '실패로 끝난 지시' 경고 카드 ──
// D-2026-12-22-instruction-end · 시안 2026-11-21(개요 '검증' 칸 · 경고 카드) · 설계 docs/AUTO-NEED-STATE-2026-11-21.md §3-7.
// 재료: 검증 장부(stats/verdicts.jsonl — 회차마다 판정) · 회차 장부(verify-campaigns/<폴더>.json 지금 칸 + .history.jsonl 지난 칸 — 쓴 회차 · 상한 · 끝 상태 end) ·
// 마감 기록(closeouts — 구현 담당이 남은 실패를 어떻게 하기로 했는지와 이유) · 이 폴더의 경보(integrity).
// 계산(instrRows · instrView)은 파일을 읽지 않는다 — 확장이 읽어 넘기고 시험이 같은 함수를 직접 부른다.
// 글을 만드는 함수(instrWhen · instrLine · instrCardText · instrAlertLine)는 번역 함수 T 를 받아 웹뷰(함수 원문을 그대로 넣음)와 상태 표시줄이 함께 쓴다 — 이 파일의 다른 값을 참조하지 않는다.
import { effectiveVerdict, RecentVerdict } from "./ui-recent";
import { campaignStartOf } from "./ui-live";
import { AlertGroup } from "./alert-kinds";

export type InstrRow = {
  campaignId: string; conv: string; start: number;
  used: number; cap: number | null;                         // 쓴 회차 · 그 지시의 상한(0=없음 · null=모름)
  rounds: Array<{ no: number; verdict: RecentVerdict }>;    // 회차마다 실제 판정(null=판정 없음 — 실행 실패 · 예약만 됨)
  last: RecentVerdict; lastRound: number | null; lastTs: number | null;
  end: { state: string; ts: number | null; residualRisk: string; armed: boolean | null; consumed: boolean } | null;
};
// running=검증이 도는 중 · working=구현 담당이 일하는 중 · pass=통과로 끝남 · pass-unchecked=통과 뒤 고친 것을 확인하지 못하고 끝남 ·
// fail-cap=상한을 다 쓰고 실패로 끝남 · fail-stop=검증 없이 멈춤 · fail-done · hold-done=상한 전에 실패 · 보류 판정인 채 끝남 · no-verdict=판정 없이 끝남 ·
// cut=끝나기 전에 새 말로 넘어감 · unrecorded=끝 상태 기록이 없음(이 기록이 생기기 전의 지시 · 도중에 멈춘 차례) — 통과로도 실패로 끝났다고도 단정하지 않는다
export type InstrState = "running" | "working" | "pass" | "pass-unchecked" | "fail-cap" | "fail-stop" | "fail-done" | "hold-done" | "no-verdict" | "cut" | "unrecorded";
export type Instr = {
  campaignId: string; state: InstrState; startedAt: number; at: number | null;
  used: number; cap: number | null; flow: InstrRow["rounds"]; next: number | null; runRound: number | null;
  last: RecentVerdict; lastRound: number | null; reverified: boolean; open: boolean;
};
export type InstrCard = {
  campaignId: string; sev: "error" | "warning"; state: InstrState; used: number; cap: number | null; at: number | null;
  risk: "" | "now" | "next" | "ignore"; armed: boolean; reason: string; ids: string[]; details: string[]; ko: string; en: string;
};
export type InstrView = { now: Instr | null; nowIsCurrent: boolean; working: boolean; past: Instr[]; cards: InstrCard[] };
export type InstrBasis = { campaignId: string; saidAt: number; used: number; cap: number } | null;

const conversationOf = (id: string): string => String(id || "").split(":").slice(0, 2).join(":");
const time = (v: any): number | null => { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const isPass = (v: RecentVerdict): boolean => v === "pass" || v === "pass-notes";

// 장부 → 지시 목록(최근에 시작한 것부터) · endSince=끝 상태를 적기 시작한 때(이보다 앞선 지시는 끝 상태를 말하지 않는다)
export function instrRows(inp: { verdictsRaw: string; ws: string | null; normWs: (p: string) => string; now: number; records: any[] }): { rows: InstrRow[]; endSince: number | null } {
  if (!inp.ws) return { rows: [], endSince: null };
  const me = inp.normWs(inp.ws);
  const by = new Map<string, any[]>();
  for (const ln of String(inp.verdictsRaw || "").split(/\r?\n/)) {
    if (!ln.trim()) continue;
    let o: any; try { o = JSON.parse(ln); } catch { continue; }
    if (!o || !o.workspace || typeof o.campaignId !== "string" || !o.campaignId || inp.normWs(String(o.workspace)) !== me) continue;
    const ts = time(o.ts);
    if (ts === null || ts > inp.now) continue;
    const list = by.get(o.campaignId);
    if (list) list.push({ o, ts }); else by.set(o.campaignId, [{ o, ts }]);
  }
  const recs = new Map<string, any>(); // 같은 지시가 이력과 지금 칸에 다 있으면 뒤의 것(지금 칸)
  let endSince: number | null = null;
  for (const r of Array.isArray(inp.records) ? inp.records : []) {
    if (!r || r.schema !== "vcamp-1" || typeof r.campaignId !== "string" || !r.campaignId) continue;
    recs.set(r.campaignId, r);
    const e = r.end ? time(r.end.ts) : null;
    if (e !== null && (endSince === null || e < endSince)) endSince = e;
  }
  const rows: InstrRow[] = [];
  for (const id of new Set<string>([...by.keys(), ...recs.keys()])) {
    const rec = recs.get(id) || null;
    const list = (by.get(id) || []).sort((a, b) => a.ts - b.ts);
    const seen = new Map<number, { verdict: RecentVerdict; ts: number }>(); // 회차마다 마지막 기록
    let auto = 0;
    for (const { o, ts } of list) {
      const no = Number.isInteger(o.verifyRound) && o.verifyRound > 0 ? o.verifyRound : auto + 1; // 상한 없음(0)의 옛 줄처럼 회차 번호가 없으면 순서로
      auto = Math.max(auto, no);
      seen.set(no, { verdict: (typeof o.outcome === "string" && o.outcome ? o.outcome : "accepted") === "accepted" ? effectiveVerdict(o) : null, ts });
    }
    const used = Math.max(rec && Number.isInteger(rec.count) ? rec.count : 0, ...[...seen.keys()], 0);
    const start = campaignStartOf(id) ?? (rec ? time(rec.startedAt) : null) ?? (list.length ? list[0].ts : null);
    if (start === null || (!used && !(rec && rec.end))) continue; // 검증을 한 번도 안 했고 강제로 끝난 기록도 없는 줄은 지시로 치지 않는다
    const rounds: InstrRow["rounds"] = [];
    let last: RecentVerdict = null, lastRound: number | null = null;
    for (let no = 1; no <= used; no++) { const v = seen.get(no); rounds.push({ no, verdict: v ? v.verdict : null }); if (v && v.verdict) { last = v.verdict; lastRound = no; } }
    const lastRow = list.length ? list[list.length - 1] : null;
    const budget = [rec ? rec.budget : null, lastRow ? lastRow.o.budget : null].find((v) => Number.isInteger(v) && v >= 0);
    const e = rec && rec.end && typeof rec.end.state === "string" ? rec.end : null;
    rows.push({ campaignId: id, conv: conversationOf(id), start, used, cap: budget === undefined ? null : budget, rounds, last, lastRound, lastTs: lastRow ? lastRow.ts : rec ? time(rec.updatedAt) : null,
      end: e ? { state: e.state, ts: time(e.ts), residualRisk: typeof e.residualRisk === "string" ? e.residualRisk : "", armed: typeof e.armed === "boolean" ? e.armed : null, consumed: !!e.consumedAt } : null });
  }
  rows.sort((a, b) => b.start - a.start);
  return { rows, endSince };
}

export type InstrInput = {
  rows: InstrRow[]; endSince: number | null;
  closeouts: any[];                                                          // 마감 기록(최근 목록 + 미확인 경고가 가리키는 지시의 것 — campaignId · residualRisk · reason · ts)
  alerts: any[];                                                             // 이 폴더에 보이는 경보
  basis: InstrBasis;                                                         // 이 대화에서 마지막으로 보내신 말의 지시(회차 0 이어도)
  run: { campaignId: string; round: number; preparing: boolean } | null;     // 지금 도는 검증(preparing=수칙 고르는 중 · 대기)
  working: boolean;                                                          // 구현 담당 · 검증이 실제로 도는 단계인가(liveRunning)
};
// 끝난 실패를 다루는 경보 — 한 지시에 여럿이어도 카드 한 장으로 묶는다
const CARD_KINDS = new Set(["verdict-nonclean", "verify-incomplete", "verify-handoff-missing", "verify-residual-now", "stop-block-loop-cap"]);

export function instrView(inp: InstrInput): InstrView {
  const rows = inp.rows, basis = inp.basis, run = inp.run;
  const co = new Map<string, any>();
  for (const c of Array.isArray(inp.closeouts) ? inp.closeouts : []) if (c && c.campaignId && !co.has(c.campaignId)) co.set(String(c.campaignId), c); // 최근 순 — 처음 만난 것이 마지막 마감
  const live = (Array.isArray(inp.alerts) ? inp.alerts : []).filter((e) => e && !e.ack && (e.severity === "error" || e.severity === "warning") && typeof e.campaignId === "string" && e.campaignId && CARD_KINDS.has(e.kind));
  const openIds = new Set(live.map((e) => e.campaignId));

  // 지금 지시 = 도는 검증의 지시 → 일하는 중이면 마지막에 보내신 말 → 가장 최근 지시
  const nowId = run ? run.campaignId : inp.working && basis ? basis.campaignId : rows.length ? rows[0].campaignId : null;
  // 그 대화가 뒤의 지시로 넘어갔는가 — 뒤 지시의 검증 기록이나, 이 대화에서 마지막으로 보내신 말로 안다
  const movedOn = (conv: string, start: number): boolean => rows.some((x) => x.conv === conv && x.start > start) || !!(basis && conversationOf(basis.campaignId) === conv && basis.saidAt > start);
  const stateOf = (r: InstrRow): InstrState => {
    if (run && run.campaignId === r.campaignId) return run.preparing ? "working" : "running";
    if (r.campaignId === nowId && inp.working && (basis ? basis.campaignId === r.campaignId : !r.end)) return "working";
    const st = r.end ? r.end.state : ""; // 마감 기록을 냈다는 것만으로는 끝났다고 하지 않는다(제출과 종료 수락은 다르다)
    if (st === "done") return isPass(r.last) ? "pass" : r.last === "fail" ? "fail-done" : r.last === "inconclusive" ? "hold-done" : "no-verdict";
    if (st) return isPass(r.last) ? "pass-unchecked" : st === "incomplete" ? "fail-stop" : "fail-cap"; // 마지막 판정이 통과면 '실패'라 하지 않는다 — 그 뒤 고친 것을 확인하지 못한 것
    return movedOn(r.conv, r.start) && inp.endSince !== null && r.start >= inp.endSince ? "cut" : "unrecorded";
  };
  const make = (r: InstrRow): Instr => {
    const state = stateOf(r), mine = run && run.campaignId === r.campaignId ? run : null;
    const more = !(r.cap !== null && r.cap > 0 && r.used >= r.cap);
    return { campaignId: r.campaignId, state, startedAt: r.start, at: (r.end && r.end.ts) || r.lastTs, used: r.used, cap: r.cap,
      flow: mine ? r.rounds.filter((x) => x.no < mine.round) : r.rounds, runRound: mine && !mine.preparing ? mine.round : null,
      next: state !== "working" ? null : mine ? mine.round : r.used > 0 && !isPass(r.last) && more ? r.used + 1 : null,
      last: r.last, lastRound: r.lastRound, reverified: !!(r.end && r.end.consumed), open: openIds.has(r.campaignId) };
  };
  const nowRow: InstrRow | null = nowId === null ? null : rows.find((r) => r.campaignId === nowId) || {
    campaignId: nowId, conv: conversationOf(nowId), start: (basis && basis.campaignId === nowId ? basis.saidAt : campaignStartOf(nowId)) || 0,
    used: basis && basis.campaignId === nowId ? basis.used : 0, cap: basis && basis.campaignId === nowId ? basis.cap : null, rounds: [], last: null, lastRound: null, lastTs: null, end: null };
  const past = rows.filter((r) => r.campaignId !== nowId).slice(0, 3).map(make);

  const groups = new Map<string, any[]>();
  for (const e of live) { const g = groups.get(e.campaignId); if (g) g.push(e); else groups.set(e.campaignId, [e]); }
  const cards: InstrCard[] = [];
  for (const [id, g] of groups) {
    const r = rows.find((x) => x.campaignId === id) || null, c = co.get(id) || null;
    const ended = g.map((e) => e.ended).find(Boolean) || null, start = r ? r.start : campaignStartOf(id);
    const has = (k: string) => g.some((e) => e.kind === k), onlyVerdict = g.every((e) => e.kind === "verdict-nonclean");
    const st0 = r ? stateOf(r) : null, busy = st0 === "running" || st0 === "working";
    // 판정 경고뿐이고 그 지시가 아직 이어지고 있으면(고치는 중 · 다시 검증 중 · 끝난 기록도 뒤 지시도 없음) 고칠 수 있는 실패 — 카드가 아니라 경보 띠(같은 지시의 다음 회차가 통과하면 스스로 닫힘)
    if (onlyVerdict && (busy || !(ended || (start !== null && movedOn(conversationOf(id), start))))) continue;
    const hold = !g.some((e) => e.severity === "error"); // 보류 판정(노랑)
    const state: InstrState = st0 === "fail-cap" || st0 === "fail-stop" || st0 === "pass-unchecked" || st0 === "fail-done" || st0 === "hold-done" ? st0
      : onlyVerdict && !ended ? "cut" : onlyVerdict && ended.state === "done" ? (hold ? "hold-done" : "fail-done")
      : has("verdict-nonclean") || !(r && isPass(r.last)) ? ((ended ? ended.state === "incomplete" : has("verify-incomplete") || has("stop-block-loop-cap")) ? "fail-stop" : "fail-cap") : "pass-unchecked";
    const risk = [ended && ended.residualRisk, r && r.end && r.end.residualRisk, c && c.residualRisk].find((x) => x === "now" || x === "next" || x === "ignore") || "";
    const armed = [ended && ended.armed, r && r.end && r.end.armed].find((x) => typeof x === "boolean");
    const num = (k: string) => { const v = g.map((e) => e[k]).find((x) => Number.isInteger(x)); return v === undefined ? null : v; };
    const used = r ? r.used : num("round") || 0, cap = r && r.cap !== null ? r.cap : num("budget");
    const times = g.map((e) => time(e.ts)).filter((x): x is number => x !== null);
    const [ko, en] = state === "pass-unchecked" ? ["수정분 확인 없이 끝난 지시", "instruction ended with unchecked edits"] : state === "cut" ? ["통과 전에 넘어간 지시", "instruction left before a pass"]
      : state === "hold-done" ? ["보류로 끝난 지시", "instruction ended on hold"] : ["실패로 끝난 지시", "instruction ended in failure"];
    cards.push({ campaignId: id, sev: g.some((e) => e.severity === "error") ? "error" : "warning", state, used, cap,
      at: (ended && time(ended.ts)) || (r && r.end && r.end.ts) || (times.length ? Math.max(...times) : null),
      risk, armed: armed === undefined ? has("verify-residual-now") : armed, reason: c && typeof c.reason === "string" ? c.reason : "",
      ids: g.map((e) => String(e.id || "")).filter(Boolean), details: g.map((e) => String(e.detail || "")).filter(Boolean), ko, en });
  }
  cards.sort((a, b) => (b.at || 0) - (a.at || 0));
  return { now: nowRow ? make(nowRow) : null, nowIsCurrent: !basis || !nowId || !!run || inp.working || basis.campaignId === nowId, working: inp.working, past, cards };
}

// 상태 표시줄에서 카드를 다른 경보 갈래와 같은 꼴로 센다(카드 한 장 = 한 건 · 되짚을 성공이 없으므로 '확인함'으로 닫음)
export function instrCardGroups(cards: InstrCard[]): AlertGroup[] {
  const at = new Map<string, InstrCard[]>();
  for (const c of cards) { const k = c.sev + "|" + c.ko; const g = at.get(k); if (g) g.push(c); else at.set(k, [c]); }
  return [...at.values()].map((g) => ({ key: "instr-" + g[0].sev + "-" + (g[0].state === "pass-unchecked" ? "unchecked" : g[0].state === "cut" ? "cut" : g[0].state === "hold-done" ? "hold" : "failed"), sev: g[0].sev, n: g.length, ids: g.flatMap((c) => c.ids), close: "ack" as const,
    ko: g[0].ko + " " + g.length + "건", en: g[0].en + " " + g.length, barKo: g[0].ko, barEn: g[0].en })).sort((a, b) => (a.sev === b.sev ? 0 : a.sev === "error" ? -1 : 1));
}

// ── 글(웹뷰 · 상태 표시줄 공용 — T 를 받는다) ──
type Tr = (ko: string, en: string) => string;

export function instrWhen(ts: number | null, T: Tr, now?: number): string {
  if (!ts) return "";
  const x = new Date(ts), n = new Date(now || Date.now()), p = (v: number) => (v < 10 ? "0" : "") + v;
  const hm = p(x.getHours()) + ":" + p(x.getMinutes());
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()) / 86400000);
  return days === 0 ? T("오늘 " + hm, "today " + hm) : days === 1 ? T("어제 " + hm, "yesterday " + hm) : (x.getMonth() + 1) + "/" + x.getDate() + " " + hm;
}

// 한 지시의 상태 글 — head(굵게 · 색 tone) + tail(뒤에 붙는 조각들). past=지난 지시 목록 줄
export function instrLine(s: any, past: boolean, T: Tr): { head: string; tone: string; tail: string[] } {
  const full = s.cap >= 1 && s.used >= s.cap;
  const used = past ? (full && s.state !== "pass" ? T(s.used + "회 다 씀", "all " + s.used + " used") : T(s.used + "회", s.used + (s.used === 1 ? " round" : " rounds")))
    : s.cap >= 1 ? T(s.used + "회 사용(상한 " + s.cap + ")", s.used + " used (cap " + s.cap + ")") : s.cap === 0 ? T(s.used + "회 사용(상한 없음)", s.used + " used (no cap)") : T(s.used + "회 사용", s.used + " used");
  const last = s.last === "pass" ? T("통과", "pass") : s.last === "pass-notes" ? T("통과(보완)", "pass (notes)") : s.last === "fail" ? T("실패", "fail") : s.last === "inconclusive" ? T("보류", "hold") : "";
  const lastTx = last ? T("마지막 판정 " + last, "last verdict " + last) : T("판정 없음", "no verdict");
  let head = "", tone = "", tail: string[] = s.used > 0 ? [used] : [];
  if (s.state === "running") { head = T("진행 중 — " + s.runRound + "회차 검증 중", "In progress — verifying round " + s.runRound); tone = "prog"; tail = s.cap >= 1 ? [T("상한 " + s.cap, "cap " + s.cap)] : []; }
  else if (s.state === "working") { head = T("진행 중", "In progress"); tone = "prog"; if (!s.used) tail = [T("아직 검증 안 함", "not verified yet")]; }
  else if (s.state === "pass") { head = T("통과로 끝남", "Ended with a pass"); tone = "ok"; }
  else if (s.state === "pass-unchecked") { head = T("통과 뒤 수정분 확인 없이 끝남", "Ended with edits made after the pass unchecked"); tone = "act"; }
  else if (s.state === "fail-cap") { head = T("실패로 끝남", "Ended in failure"); tone = "bad"; }
  else if (s.state === "fail-stop") { head = T("실패로 끝남 — 검증 없이 멈춤", "Ended in failure — stopped without verification"); tone = "bad"; }
  else if (s.state === "fail-done") { head = T("실패 판정 뒤 끝남", "Ended after a fail verdict"); tone = "bad"; }
  else if (s.state === "hold-done") { head = T("보류 판정 뒤 끝남", "Ended after a hold verdict"); tone = "act"; }
  else if (s.state === "no-verdict") { head = T("판정 없이 끝남", "Ended without a verdict"); tone = "act"; }
  else if (s.state === "cut") { head = T("끝나기 전에 새 말로 넘어감", "Moved on to a new message before it ended"); tail.unshift(lastTx); }
  else { head = lastTx; tail.push(T("끝 상태 기록 없음", "no end record")); }
  if (s.reverified) tail.push(T("뒤에 다시 검증해 통과", "re-verified later and passed"));
  if (past && s.open) tail.push(T("확인 전", "not acknowledged"));
  return { head, tone, tail };
}

// 끝난 실패 카드의 글 — title(굵게) · judge(구현 담당 판단과 이유 · 없으면 빈 글) · foot(이 경고가 어떻게 닫히는지)
export function instrCardText(c: any, T: Tr, when: string): { title: string; judge: string; why: string; foot: string } {
  const n = c.cap >= 1 ? (c.used >= c.cap ? T(c.used + "/" + c.cap + " 다 씀", c.used + "/" + c.cap + " used up") : T(c.used + "/" + c.cap + " 씀", c.used + "/" + c.cap + " used")) : T(c.used + "회 씀", c.used + " used");
  const t0 = c.state === "pass-unchecked" ? T("통과 뒤 수정분을 확인하지 못하고 끝났어요", "The instruction ended with edits made after the pass unchecked")
    : c.state === "fail-stop" ? T("지시가 실패로 끝났어요 — 검증 없이 멈춤", "The instruction ended in failure — stopped without verification")
    : c.state === "hold-done" ? T("지시가 보류 판정인 채 끝났어요", "The instruction ended on a hold verdict")
    : c.state === "cut" ? (c.sev === "error" ? T("검증 실패인 채 새 말로 넘어갔어요", "Moved on to a new message with a failed verification") : T("검증 보류인 채 새 말로 넘어갔어요", "Moved on to a new message with a verification on hold")) : T("지시가 실패로 끝났어요", "The instruction ended in failure");
  const ack = T("이 경고는 '확인함'을 눌러야 닫혀요 — 다른 지시가 통과해도 남아요.", "This alert closes only with 'Acknowledged' — it stays even if another instruction passes.");
  const judge = c.risk === "now" ? T("즉시 재검증", "verify again now") : c.risk === "next" ? T("다음 지시", "with the next instruction") : c.risk === "ignore" ? T("무시 가능", "can be ignored") : "";
  const foot = c.risk === "now" ? (c.armed ? T("다음 턴에 이 지시를 담아 다시 검증해요 — 통과하면 스스로 닫혀요.", "The next turn verifies this instruction again — the alert closes itself when that passes.")
      : T("다른 종료 조건이 남아 다시 검증 예약이 걸리지 않았어요 — '확인함'으로 닫아요.", "Another end condition remained, so no re-verification was scheduled — close this with 'Acknowledged'."))
    : c.risk === "next" ? T("구현 담당은 다음 작업 검증 때 함께 보면 된다고 봤어요 — 하네스가 자동으로 붙이지는 않아요.", "The implementer judged it can be checked with the next task's verification — the harness does not add it automatically.") + " " + ack
    : c.risk === "ignore" ? ack
    : c.state === "fail-done" || c.state === "hold-done" ? T("검증 상한을 다 쓰기 전에 끝나서 구현 담당이 남긴 판단은 없어요.", "It ended before the verification cap was used up, so the implementer left no judgment.") + " " + ack
    : c.state === "cut" ? T("통과하기 전에 새 말이 들어와 구현 담당이 남긴 판단은 없어요.", "A new message came in before it passed, so the implementer left no judgment.") + " " + ack
    : c.state === "fail-cap" ? T("구현 담당이 어떻게 할지 적지 않은 채 강제로 끝났어요(종료 차단이 계속 반복됨) — '확인함'으로 닫아요.", "It was forced to end before the implementer wrote what to do with it (the stop block kept repeating) — close this with 'Acknowledged'.")
    : T("검증 없이 강제로 끝났어요(종료 차단이 계속 반복됨) — '확인함'으로 닫아요.", "It was forced to end without verification (the stop block kept repeating) — close this with 'Acknowledged'.");
  return { title: t0 + " · " + n + (when ? " · " + when : ""), judge, why: judge && c.reason ? c.reason : "", foot };
}

// 아직 고칠 수 있는 실패 경고(경보 띠 줄)의 글 — 어느 지시의 몇 회차인지와 어떻게 사라지는지. 지시 번호가 없는 옛 경보는 원래 글 그대로(빈 글을 돌려준다)
export function instrAlertLine(e: any, v: any, T: Tr): string {
  if (!e || e.kind !== "verdict-nonclean" || typeof e.campaignId !== "string" || !e.campaignId || !Number.isInteger(e.round)) return "";
  const conv = (id: any) => String(id || "").split(":").slice(0, 2).join(":");
  const now = v && v.now, same = !!now && now.campaignId === e.campaignId, other = !!now && conv(now.campaignId) !== conv(e.campaignId);
  const run = same && (now.state === "running" || now.state === "working");
  const who = same ? T("지금 지시 ", "Current instruction ") : other ? T("다른 대화의 지시 ", "Another conversation's instruction ") : T("앞 지시 ", "Earlier instruction ");
  const vd = e.severity === "error" ? T("검증 실패", "verify failed") : T("결론 보류", "no conclusion");
  const doing = !run ? "" : now.state === "running" ? T(" — 다시 검증하는 중", " — verifying again") : T(" — 구현 담당이 고치는 중", " — the implementer is fixing it");
  const clear = same ? T("같은 지시의 다음 회차가 통과하면 스스로 사라져요", "it clears itself when this instruction's next round passes") : T("그 지시의 다음 회차가 통과하면 스스로 사라져요", "it clears itself when that instruction's next round passes");
  return who + T(e.round + "회차가 '" + vd + "'" + (run ? "예요" : "였어요"), "round " + e.round + (run ? " is '" : " was '") + vd + "'") + doing + (doing ? " · " : " — ") + clear + T(" · 지금 무시하려면 '확인함'", " · to dismiss it now, use 'Acknowledged'");
}

const WEBVIEW_FNS = [instrWhen, instrLine, instrCardText]; // instrAlertLine 은 확장이 경보 글을 만들 때 쓴다
export function instrScript(): string { return WEBVIEW_FNS.map((f) => f.toString()).join("\n"); }
