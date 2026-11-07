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
  title: string;              // 그 회차의 첫 지적 제목(막는 지적 먼저) — 없으면 빈 문자열
  findings: number;           // 그 회차에 처음 나온 지적 수
  blockers: number;           // 그중 막는 지적(blocker) 수
};
export type RecentVerifs = { rows: RecentVerifRow[]; counts: { pass: number; notes: number; hold: number; fail: number; none: number } };

const KNOWN = new Set(["pass", "pass-notes", "inconclusive", "fail"]);
const TAG_RANK: Record<string, number> = { blocker: 0, "주의": 1, "보완": 2, "백로그": 3 }; // 첫 지적 제목은 막는 지적부터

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
  // 지적 계보: 캠페인+회차 → 그 회차에 나온 지적들 — 처음 나온 지적(finding)과 앞 회차 지적이 다시 나온 것(occurrence) 둘 다.
  // 다시 나온 지적의 제목은 처음 기록(finding)에서, 등급은 그 회차의 실효 등급(effectiveTag)에서 가져온다.
  const firstRec = new Map<string, any>();
  for (const r of Array.isArray(findings) ? findings : []) if (r && r.type === "finding" && typeof r.campaignId === "string" && r.findingId) firstRec.set(r.campaignId + "|" + r.findingId, r);
  // 고치다 만 지적을 새 제목으로 다시 내면(prevId 만 인용) 장부 작성부(bridge/codex-bridge.js)는 그 회차에 새 지적(finding · prevId=P)과
  // 앞 지적의 계보 줄(occurrence · subjectId=P)을 함께 쓴다 — 같은 제출 한 건이므로, 같은 회차에 prevId=P 인 새 지적이 있으면 계보 줄 쪽 P 는 세지 않는다.
  const roundKey = (r: any) => r.campaignId + "#" + Number(r.round);
  const childPrev = new Map<string, Set<string>>();
  for (const r of Array.isArray(findings) ? findings : []) {
    if (!r || r.type !== "finding" || typeof r.campaignId !== "string" || !Number.isFinite(Number(r.round)) || !r.prevId) continue;
    const k = roundKey(r); const set = childPrev.get(k) || new Set<string>(); set.add(String(r.prevId)); childPrev.set(k, set);
  }
  const byRound = new Map<string, any[]>();
  const add = (k: string, f: any) => { const list = byRound.get(k); if (list) list.push(f); else byRound.set(k, [f]); };
  for (const r of Array.isArray(findings) ? findings : []) {
    if (!r || typeof r.campaignId !== "string" || !Number.isFinite(Number(r.round))) continue;
    const k = roundKey(r);
    if (r.type === "finding") add(k, r);
    else if (r.type === "occurrence" && r.findingId) {
      const subs: any[] = Array.isArray(r.subjectIds) && r.subjectIds.length ? r.subjectIds : [r.subjectId || r.findingId]; // 이 회차에 인용된 지적들(뿌리당 한 줄로 모임)
      const skip = childPrev.get(k);
      for (const s0 of subs) {
        const s = String(s0);
        if (skip && skip.has(s)) continue; // 새 지적으로 이미 센 제출의 계보 줄
        const base = firstRec.get(r.campaignId + "|" + s) || firstRec.get(r.campaignId + "|" + r.findingId);
        add(k, { findingId: s, title: base ? (base.title || base.titleNorm) : "", tag: r.effectiveTag || (base ? base.tag : "") });
      }
    }
  }
  const out: RecentVerifs = { rows: [], counts: { pass: 0, notes: 0, hold: 0, fail: 0, none: 0 } };
  for (const { ts, o } of last) {
    const raw = String(o.machineEffective || o.verdict || "");
    const verdict: RecentVerdict = KNOWN.has(raw) ? (raw as RecentVerdict) : null;
    const round = Number.isInteger(o.verifyRound) && o.verifyRound > 0 ? o.verifyRound : null;
    const budget = Number.isInteger(o.budget) && o.budget >= 0 ? o.budget : null;
    const fs9 = (typeof o.campaignId === "string" && round !== null) ? (byRound.get(o.campaignId + "#" + round) || []) : [];
    const seen = new Set<string>(); const uniq: any[] = [];
    for (const f of fs9) { const id = String(f.findingId || f.title || ""); if (seen.has(id)) continue; seen.add(id); uniq.push(f); }
    const blockers = uniq.filter((f) => String(f.tag || "") === "blocker");
    const first = uniq.slice().sort((a, b) => (TAG_RANK[String(a.tag)] ?? 9) - (TAG_RANK[String(b.tag)] ?? 9))[0];
    out.rows.push({ ts, verdict, round, budget, title: first ? String(first.title || first.titleNorm || "").trim() : "", findings: uniq.length, blockers: blockers.length });
    if (verdict === "pass") out.counts.pass++;
    else if (verdict === "pass-notes") out.counts.notes++;
    else if (verdict === "inconclusive") out.counts.hold++;
    else if (verdict === "fail") out.counts.fail++;
    else out.counts.none++;
  }
  return out;
}
