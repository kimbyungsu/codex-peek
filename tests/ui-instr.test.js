"use strict";
/*
 * [D-2026-12-22-instruction-end] 개요 '검증' 칸과 '실패로 끝난 지시' 카드의 계산(src/ui-instr.ts) — 빌드 산출물의 함수를 직접 부른다.
 * 핵심: 통과로 단정하지 않는 것(끝 상태 기록 없음 · 통과 뒤 확인 못 한 수정 · 끝나기 전에 새 말) · 경보가 어느 지시의 것인지 · 카드와 경보 띠가 갈리는 곳.
 */
const path = require("path");
const UI = require(path.join(__dirname, "..", "out", "ui-instr.js"));
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const T = (ko) => ko, now = Date.parse("2026-12-22T12:00:00Z"), WS = "d:/work/proj";
const normWs = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const iso = (m) => new Date(now - m * 60000).toISOString();
const id = (m, s) => "cl:" + (s || "S1") + ":" + iso(m);
const V = (c, round, verdict, m, o) => JSON.stringify(Object.assign({ ts: iso(m), workspace: "D:\\work\\proj", outcome: "accepted", verdict, campaignId: c, verifyRound: round, budget: 5 }, o || {}));
const rec = (c, count, end, o) => Object.assign({ schema: "vcamp-1", campaignId: c, count, budget: 5, startedAt: c.split(":").slice(2).join(":"), updatedAt: iso(1), ...(end ? { end } : {}) }, o || {});
const rowsOf = (lines, records) => UI.instrRows({ verdictsRaw: lines.join("\n") + "\n{깨진 줄", ws: WS, normWs, now, records: records || [] });
const view = (o) => UI.instrView(Object.assign({ rows: [], endSince: null, closeouts: [], alerts: [], basis: null, run: null, working: false }, o));

console.log("[1] 장부 → 지시 목록");
{
  const a = id(200), b = id(100);
  const r = rowsOf([V(a, 1, "fail", 190), V(a, 2, "pass", 180), V(b, 1, "fail", 95), V(b, 2, "fail", 90, { outcome: "run-error" }), V(b, 3, "pass-notes", 85), V(id(50), 1, "pass", 45, { workspace: "d:/other" })],
    [rec(a, 2, { state: "done", ts: iso(179) }), rec(b, 3)]);
  ok(r.rows.map((x) => x.campaignId).join() === [b, a].join() && r.endSince === now - 179 * 60000, "이 폴더 것만 · 최근에 시작한 것부터 · 끝 상태를 적기 시작한 때");
  ok(JSON.stringify(r.rows[0].rounds.map((x) => x.verdict)) === JSON.stringify(["fail", null, "pass-notes"]) && r.rows[0].last === "pass-notes" && r.rows[0].used === 3, "회차마다 실제 판정 · 실행 실패 회차는 판정 없음");
  const e = rowsOf([], [rec(id(30), 0, { state: "incomplete", ts: iso(29) }), rec(id(20), 0)]);
  ok(e.rows.length === 1 && e.rows[0].used === 0 && e.rows[0].end.state === "incomplete", "검증 없이 강제로 끝난 차례는 지시로 보이고 · 0회 예약뿐인 줄은 안 보임");
}

console.log("[2] 끝 상태 — 통과로 단정하지 않음");
{
  const stateOf = (verdicts, end, more) => { const c = id(100); const o = more || {}; const r = rowsOf(verdicts.map((v, i) => V(c, i + 1, v, 90 - i)).concat(o.lines || []), [rec(c, verdicts.length, end)].concat(o.records || [])); const w = view(Object.assign({ rows: r.rows, endSince: o.endSince === undefined ? r.endSince : o.endSince }, o.in)); return [w.now].concat(w.past).find((x) => x && x.campaignId === c); };
  const E = (state, x) => Object.assign({ state, ts: iso(80) }, x || {});
  ok(stateOf(["fail", "pass"], E("done")).state === "pass" && stateOf(["fail"], E("done")).state === "fail-done" && stateOf(["inconclusive"], E("done")).state === "hold-done", "정상 종료 — 마지막 판정이 통과일 때만 '통과로 끝남'");
  ok(stateOf(["fail", "fail", "fail", "fail", "fail"], E("cap-settled")).state === "fail-cap" && stateOf(["fail"], E("incomplete")).state === "fail-stop" && stateOf(["pass"], E("incomplete")).state === "pass-unchecked", "상한 마감 · 검증 없이 멈춤 · 통과 뒤 수정분을 확인 못 하고 끝남을 가림");
  ok(stateOf(["pass"], null).state === "unrecorded" && UI.instrLine(stateOf(["pass"], null), true, T).tail.includes("끝 상태 기록 없음"), "끝 상태 기록이 없으면 '끝 상태 기록 없음'(통과로 끝났다고 하지 않음)");
  const later = id(40); const more = { lines: [V(later, 1, "pass", 35)], records: [rec(later, 1, { state: "done", ts: iso(34) })] };
  ok(stateOf(["fail"], null, Object.assign({ endSince: now - 300 * 60000 }, more)).state === "cut" && stateOf(["fail"], null, Object.assign({ in: { closeouts: [{ campaignId: id(100), residualRisk: "next", reason: "x" }] } }, more)).state === "unrecorded", "같은 대화의 뒤 지시가 있으면 '끝나기 전에 새 말로 넘어감' — 기록이 생기기 전의 지시는 마감 기록이 있어도 끝났다고 하지 않음");
  const c0 = id(100), run = stateOf(["fail"], null, { in: { run: { campaignId: c0, round: 2, preparing: false }, working: true } });
  ok(run.state === "running" && run.runRound === 2 && UI.instrLine(run, false, T).head === "진행 중 — 2회차 검증 중", "도는 검증=진행 중");
  const w = stateOf(["fail"], null, { in: { basis: { campaignId: c0, saidAt: now - 100 * 60000, used: 1, cap: 5 }, working: true } });
  ok(w.state === "working" && w.next === 2, "구현 담당이 고치는 중=다음 회차 준비 중");
  ok(stateOf(["fail"], E("cap-settled", { residualRisk: "now", armed: true, consumedAt: iso(10) })).reverified === true, "예약된 즉시 재검증이 뒤에 통과했으면 그 사실도 보임");
}

console.log("[3] 카드 — 끝난 실패만 · 판단과 이유");
{
  const c = id(100), r = rowsOf([V(c, 5, "fail", 90)], [rec(c, 5, { state: "cap-settled", ts: iso(80), residualRisk: "ignore", armed: false })]);
  const al = (k, o) => Object.assign({ id: k, kind: "verdict-nonclean", severity: "error", ack: false, campaignId: c, round: 5, ts: iso(85), detail: "d" }, o || {});
  const mk = (alerts, closeouts, more) => view(Object.assign({ rows: r.rows, endSince: r.endSince, alerts, closeouts: closeouts || [] }, more || {}));
  const v = mk([al("a", { ended: { state: "cap-settled", ts: iso(80), residualRisk: "ignore" } }), al("b", { kind: "verify-incomplete" })], [{ campaignId: c, residualRisk: "ignore", reason: "문구 하나" }]);
  ok(v.cards.length === 1 && v.cards[0].ids.join() === "a,b" && v.cards[0].reason === "문구 하나" && v.cards[0].risk === "ignore", "한 지시의 경보 여럿=카드 한 장 · 마감 기록의 판단과 이유");
  const r1 = rowsOf([V(c, 1, "fail", 90)], [rec(c, 1)]), one = (e, more) => view(Object.assign({ rows: r1.rows, endSince: r1.endSince, alerts: [al("a", e)] }, more || {})).cards;
  const busy = { basis: { campaignId: c, saidAt: now - 100 * 60000, used: 1, cap: 5 }, working: true }, next = { basis: { campaignId: id(10), saidAt: now - 10 * 60000, used: 0, cap: 5 }, working: true }, done = { ended: { state: "done", ts: iso(80) } };
  ok(one().length === 0 && one({}, busy).length === 0 && one(done, busy).length === 0, "아직 이어지는 지시의 실패(고치는 중 · 끝난 표시 없음)는 카드가 아니라 경보 띠");
  ok(one(done, next)[0].state === "fail-done" && one(Object.assign({ severity: "warning" }, done), next)[0].state === "hold-done" && one({}, next)[0].state === "cut", "상한 전에 실패 · 보류로 끝난 지시와 새 말로 넘어간 지시도 카드(확인함까지 남음)");
  const text = (o) => UI.instrCardText(Object.assign({ state: "fail-cap", used: 5, cap: 5, risk: "", armed: false, reason: "" }, o), T, "어제 23:10");
  ok(/통과하면 스스로 닫혀요/.test(text({ risk: "now", armed: true }).foot) && /예약이 걸리지 않았어요 — '확인함'으로 닫아요/.test(text({ risk: "now" }).foot), "즉시 재검증 — 예약됐을 때만 '스스로 닫혀요'");
  ok(/자동으로 붙이지는 않아요/.test(text({ risk: "next" }).foot) && text({ risk: "next" }).judge === "다음 지시" && /적지 않은 채 강제로 끝났어요/.test(text({}).foot) && text({}).judge === "" && ["fail-done", "cut"].every((s) => /판단은 없어요.*'확인함'을 눌러야/.test(text({ state: s, used: 1, sev: "error" }).foot)), "다음 지시는 자동으로 붙지 않는다고 말함 · 판단이 없으면 없는 대로");
  const old = view({ alerts: [al("z", { campaignId: "cl:S9:" + iso(9000), kind: "verify-incomplete", round: undefined })] });
  ok(old.cards.length === 1 && old.cards[0].state === "fail-stop", "장부에서 밀려난 옛 지시도 경보만으로 카드가 나옴(경고가 사라지지 않음)");
}

console.log("[4] 경보 띠 줄 글 — 어느 지시의 몇 회차인지");
{
  const c = id(100), e = { kind: "verdict-nonclean", severity: "error", campaignId: c, round: 2 };
  const nowOf = (campaignId, state) => ({ now: { campaignId, state } });
  ok(UI.instrAlertLine(e, nowOf(c, "working"), T) === "지금 지시 2회차가 '검증 실패'예요 — 구현 담당이 고치는 중 · 같은 지시의 다음 회차가 통과하면 스스로 사라져요 · 지금 무시하려면 '확인함'", "시안 글 그대로 " + UI.instrAlertLine(e, nowOf(c, "working"), T));
  ok(/^앞 지시 2회차가 '검증 실패'였어요 — 그 지시의 다음 회차가 통과하면/.test(UI.instrAlertLine(e, nowOf(id(10), "working"), T)) && /^다른 대화의 지시 .* 그 지시의 다음 회차가 통과하면/.test(UI.instrAlertLine(e, nowOf(id(10, "S2"), "working"), T)), "앞 지시 · 다른 대화의 지시를 가리고 · 그 지시의 통과로만 사라진다고 말함");
  ok(UI.instrAlertLine({ kind: "verdict-nonclean", severity: "error" }, nowOf(c, "working"), T) === "", "지시 번호가 없는 옛 경보=원래 글 그대로");
  const s = UI.instrScript();
  const fns = new Function(s + "\nreturn { instrLine, instrCardText, instrWhen };")();
  ok(!/exports\.|require\(|ui_live_1/.test(s) && fns.instrLine({ state: "pass", used: 2, cap: 5 }, true, T).head === "통과로 끝남", "웹뷰에 넣는 함수 원문만으로 실행됨");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
