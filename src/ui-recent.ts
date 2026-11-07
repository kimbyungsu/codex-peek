// ── 개요 '지난 검증 기록' 자료(설계 docs/UI-REDESIGN-2026-11-07.md §4 묶음 3) ──
// 검증 장부(stats/verdicts.jsonl — 검증마다 판정·캠페인·회차)와 지적 계보 장부(verify-findings/<폴더>.jsonl — 회차마다 지적 제목)를
// 캠페인·회차로 묶어, 최근 검증 줄마다 '첫 지적 제목'과 지적 수를 붙인다. 요청문 첫머리를 잘라 보여 주던 옛 줄을 대신한다.
// vscode 의존 없음 — 파일 읽기는 호출측 책임(시험이 같은 함수를 직접 부른다).

export type RecentVerdict = "pass" | "pass-notes" | "inconclusive" | "fail" | null;
export type RecentVerifRow = {
  ts: number;
  verdict: RecentVerdict;     // 실효 판정(기계 판독 정정이 있으면 그 값 — 통계 화면과 같은 권위)
  round: number | null;       // 이 지시 안의 검증 회차
  budget: number | null;      // 그 지시의 회차 상한(0=무제한 · null=모름)
  campaignId: string | null;  // 그 지시(캠페인) — 개요 줄을 누르면 실시간 검증의 그 회차로 간다
  title: string;              // 그 회차의 첫 지적 제목(막는 지적 먼저) — 없으면 빈 문자열
  findings: number;           // 그 회차에 나온 지적 수(처음 나온 것+다시 나온 것)
  blockers: number;           // 그중 막는 지적(blocker)으로 확인된 수
  tagsUncertain: boolean;     // 장부만으로 등급을 알 수 없는 지적이 있음 — 그때는 막는 지적 수를 말하지 않는다
};
export type RecentVerifs = { rows: RecentVerifRow[]; counts: { pass: number; notes: number; hold: number; fail: number; none: number } };

const KNOWN = new Set(["pass", "pass-notes", "inconclusive", "fail"]);
// 첫 지적 제목은 막는 지적부터. '막음 아님'=막는 지적은 아니라고 확인됐지만 등급 이름은 모름 · 모름=맨 뒤
const TAG_RANK: Record<string, number> = { blocker: 0, "주의": 1, "보완": 2, "백로그": 3, "막음 아님": 4 };
const NOT_BLOCKER = "막음 아님";

// verdictsRaw=verdicts.jsonl 전문 · findings=지적 계보 장부 행 배열(이 폴더 것) · 최근 limit 건(오래된 것 → 최근 것 순)
export function recentVerifs(verdictsRaw: string, findings: any[], ws: string | null, normWs: (p: string) => string, now: number, limit = 30): RecentVerifs {
  const empty: RecentVerifs = { rows: [], counts: { pass: 0, notes: 0, hold: 0, fail: 0, none: 0 } };
  if (!ws) return empty; // 폴더 없는 빈 창 — 다른 폴더 기록을 보이지 않는다(통계 화면과 같은 원칙)
  const me = normWs(ws);
  const picked: Array<{ ts: number; o: any; seq: number }> = [];
  let seq = 0;
  for (const ln of String(verdictsRaw || "").split(/\r?\n/)) {
    if (!ln.trim()) continue;
    let o: any; try { o = JSON.parse(ln); } catch { continue; } // 깨진 줄은 건너뜀(여러 창 동시 기록)
    if (!o || !o.workspace || normWs(String(o.workspace)) !== me) continue;
    const ts = Date.parse(o.ts);
    if (!Number.isFinite(ts) || ts > now) continue;
    const outcome = typeof o.outcome === "string" && o.outcome ? o.outcome : "accepted";
    if (outcome !== "accepted") continue; // 실행 실패는 판정이 아니다(통계 화면 판정 축과 같은 기준)
    picked.push({ ts, o, seq: seq++ });
  }
  picked.sort((a, b) => a.ts - b.ts || a.seq - b.seq);
  const last = picked.slice(-Math.max(1, limit));
  const roundOf = findingsByRound(findings);

  const out: RecentVerifs = { rows: [], counts: { pass: 0, notes: 0, hold: 0, fail: 0, none: 0 } };
  for (const { ts, o } of last) {
    const verdict = effectiveVerdict(o);
    const round = Number.isInteger(o.verifyRound) && o.verifyRound > 0 ? o.verifyRound : null;
    const budget = Number.isInteger(o.budget) && o.budget >= 0 ? o.budget : null;
    const campaignId = typeof o.campaignId === "string" && o.campaignId ? o.campaignId : null;
    const sum = summarizeRound(campaignId !== null && round !== null ? roundOf(campaignId, round) : []);
    out.rows.push({ ts, verdict, round, budget, campaignId, title: sum.title, findings: sum.findings, blockers: sum.blockers, tagsUncertain: sum.tagsUncertain });
    if (verdict === "pass") out.counts.pass++;
    else if (verdict === "pass-notes") out.counts.notes++;
    else if (verdict === "inconclusive") out.counts.hold++;
    else if (verdict === "fail") out.counts.fail++;
    else out.counts.none++;
  }
  return out;
}

// 실효 판정 — 기계 판독 정정이 있으면 그 값(통계 화면과 같은 권위) · 모르는 값은 null
export function effectiveVerdict(o: any): RecentVerdict {
  const raw = String((o && (o.machineEffective || o.verdict)) || "");
  return KNOWN.has(raw) ? (raw as RecentVerdict) : null;
}

export type RoundFinding = { findingId: string; title: string; tag: string | null };
// 한 회차의 지적 목록 요약 — 첫 지적 제목(막는 지적 먼저)·지적 수·막는 지적 수·등급 모름 여부
export function summarizeRound(list: RoundFinding[]): { title: string; findings: number; blockers: number; tagsUncertain: boolean } {
  const first = list.slice().sort((a, b) => (TAG_RANK[String(a.tag)] ?? 9) - (TAG_RANK[String(b.tag)] ?? 9))[0];
  return { title: first ? String(first.title || "").trim() : "", findings: list.length, blockers: list.filter((f) => f.tag === "blocker").length, tagsUncertain: list.some((f) => f.tag === null) };
}

// 지적 계보 장부(이 폴더 것)를 캠페인·회차별 지적 목록으로 — 처음 나온 것+다시 나온 것, 같은 지적은 한 번(등급은 지적마다 그 회차 값)
export function findingsByRound(findings: any[]): (campaignId: string, round: number) => RoundFinding[] {
  const recs = (Array.isArray(findings) ? findings : []).filter((r) => r && typeof r.campaignId === "string" && Number.isFinite(Number(r.round)));
  const idKey = (camp: string, id: string) => camp + "|" + id;
  const roundKey = (r: any) => r.campaignId + "#" + Number(r.round);
  const firstRec = new Map<string, any>();
  for (const r of recs) if (r.type === "finding" && r.findingId) firstRec.set(idKey(r.campaignId, String(r.findingId)), r);

  // 고치다 만 지적을 새 제목으로 다시 내면(prevId 만 인용) 장부 작성부는 그 회차에 새 지적(finding · prevId=P)과 앞 지적의 계보 줄(occurrence ·
  // 대상 P · effectiveTag=새 지적의 등급)을 함께 쓴다 — 같은 제출 한 건이다. 같은 회차에 prevId=P 인 새 지적이 있으면 그 계보 줄은
  // P 의 재등장으로 세지 않고(아래 집계), P 의 등급 이력에도 넣지 않는다(새 지적의 등급이므로).
  const childPrev = new Map<string, Set<string>>();
  for (const r of recs) {
    if (r.type !== "finding" || !r.prevId) continue;
    const k = roundKey(r); const set = childPrev.get(k) || new Set<string>(); set.add(String(r.prevId)); childPrev.set(k, set);
  }

  // 지적별 등급 이력 — 장부 작성부(bridge/codex-bridge.js)는 회차마다 뿌리당 occurrence 한 줄을 쓰고, 그 줄의 effectiveTag 는
  // 첫 인용 대상(subjectId)의 등급뿐이다(occAdd 가 첫 레코드를 보존). 그래서 등급은 지적마다 따로 따라간다:
  // 처음 기록 등급 → 그 지적이 첫 인용 대상이던 회차의 실효 등급 → 재분류 종결(바뀜)·강등 종결(막는 지적 아님).
  // 계보 줄과 같은 지적의 직접 인용이 한 회차에 겹치면 그 줄은 어느 쪽 것인지 장부만으로 가를 수 없어 이력에 넣지 않는다 —
  // 직접 인용으로 등급이 바뀌었다면 작성부가 재분류·강등 종결을 따로 쓰므로 그 변화는 종결 쪽으로 따라간다.
  type Ev = { round: number; set?: string; changed?: boolean; demoted?: boolean };
  const hist = new Map<string, Ev[]>();
  const push = (k: string, e: Ev) => { const a = hist.get(k); if (a) a.push(e); else hist.set(k, [e]); };
  for (const r of recs) {
    const rd = Number(r.round);
    if (r.type === "finding" && r.findingId) push(idKey(r.campaignId, String(r.findingId)), { round: rd, set: String(r.tag || "") });
    else if (r.type === "occurrence" && r.subjectId && r.effectiveTag) {
      const lin = childPrev.get(roundKey(r));
      if (lin && lin.has(String(r.subjectId))) continue; // 미완 수정의 계보 줄 — effectiveTag 는 새 지적의 등급
      push(idKey(r.campaignId, String(r.subjectId)), { round: rd, set: String(r.effectiveTag) });
    }
    else if (r.type === "close" && r.findingId && (r.closeReason === "reclassified" || r.closeReason === "demoted")) push(idKey(r.campaignId, String(r.findingId)), { round: rd, changed: r.closeReason === "reclassified", demoted: r.closeReason === "demoted" });
  }
  const step = (tag: string | null, e: Ev): string | null => e.set !== undefined ? e.set : e.demoted ? NOT_BLOCKER : e.changed ? (tag === "blocker" ? NOT_BLOCKER : null) : tag;
  // 회차 R 에서 이 지적의 등급 — R 이전 이력을 차례로 적용한 뒤, R 의 종결(재분류·강등)만 더한다(R 에서 첫 인용 대상이면 부르는 쪽이 effectiveTag 를 쓴다)
  const tagAt = (camp: string, id: string, R: number): string | null => {
    const ev = (hist.get(idKey(camp, id)) || []).slice().sort((a, b) => a.round - b.round);
    let tag: string | null = null;
    for (const e of ev) if (e.round < R) tag = step(tag, e);
    for (const e of ev) if (e.round === R && e.set === undefined) tag = step(tag, e);
    return tag;
  };

  const byRound = new Map<string, any[]>();
  const add = (k: string, f: any) => { const list = byRound.get(k); if (list) list.push(f); else byRound.set(k, [f]); };
  for (const r of recs) {
    const k = roundKey(r), rd = Number(r.round);
    if (r.type === "finding" && r.findingId) add(k, { findingId: String(r.findingId), title: r.title || r.titleNorm || "", tag: String(r.tag || "") || null });
    else if (r.type === "occurrence" && r.findingId) {
      const lead = String(r.subjectId || r.findingId);
      const subs: any[] = Array.isArray(r.subjectIds) && r.subjectIds.length ? r.subjectIds : [lead]; // 이 회차에 인용된 지적들(뿌리당 한 줄로 모임)
      const skip = childPrev.get(k);
      for (const s0 of subs) {
        const s = String(s0);
        if (skip && skip.has(s)) continue; // 새 지적으로 이미 센 제출의 계보 줄
        const base = firstRec.get(idKey(r.campaignId, s)) || firstRec.get(idKey(r.campaignId, String(r.findingId)));
        const tag = s === lead && r.effectiveTag ? String(r.effectiveTag) : tagAt(r.campaignId, s, rd);
        add(k, { findingId: s, title: base ? (base.title || base.titleNorm || "") : "", tag });
      }
    }
  }

  return (campaignId: string, round: number): RoundFinding[] => {
    const seen = new Set<string>(); const uniq: RoundFinding[] = [];
    for (const f of byRound.get(campaignId + "#" + round) || []) { const id = String(f.findingId || f.title || ""); if (seen.has(id)) continue; seen.add(id); uniq.push(f); }
    return uniq;
  };
}
