"use strict";
/*
 * [D-2026-12-22-instruction-end · D-2026-12-22-alert-close-on-success] 지시의 끝 상태가 회차 장부에 남는지 · 실패로 끝난 지시의 경고가 관계없는 판정으로 지워지지 않는지 ·
 * 같은 검사가 다시 성공하면 닫히는지. 실제 장부 함수를 임시 폴더에서 실행한다.
 */
const fs = require("fs"), os = require("os"), path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "instr-end-"));
process.env.CODEX_BRIDGE_HOME = path.join(dir, ".bridge"); process.env.CLAUDE_CODE_SESSION_ID = "S1"; // require 전 — 실제 장부 오염 방지
const CL = require("../bridge/contract-lib.js");
const { flagVerdict, flagEvidence, beginVerifyAttempt } = require("../bridge/codex-bridge.js");
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const ws = path.join(dir, "ws"); fs.mkdirSync(ws, { recursive: true });
const A = "cl:S1:2026-12-22T01:00:00.000Z", B = "cl:S1:2026-12-22T02:00:00.000Z", C = "cl:S2:2026-12-22T03:00:00.000Z";
const recs = () => { const o = []; try { for (const l of fs.readFileSync(CL.campaignHistoryFileFor(ws), "utf8").split("\n")) if (l.trim()) o.push(JSON.parse(l)); } catch {} try { o.push(JSON.parse(fs.readFileSync(CL.campaignFileFor(ws), "utf8"))); } catch {} return o; };
const endOf = (id) => { const r = recs().filter((x) => x.campaignId === id).pop(); return r ? r.end || null : undefined; };
const open = (k) => CL.readIntegrityEvents().filter((e) => !e.ack && e.kind === k);
const verdict = (v, id, round) => flagVerdict("검증: " + v + "\n\n- 내용", ws, "none", undefined, undefined, beginVerifyAttempt(ws, { tracked: true, n: round, budget: 5, campaignId: id }, "integrity", "always"));
const reset = () => { fs.rmSync(CL.INTEGRITY_FILE, { force: true }); fs.rmSync(CL.CAMPAIGN_DIR, { recursive: true, force: true }); };

console.log("[1] 끝 상태 기록");
{
  CL.reserveVerifyCampaign(ws, A, 5); const at = recs()[0].updatedAt;
  ok(CL.finishCampaign(ws, A, "done") === true && endOf(A).state === "done" && recs()[0].updatedAt === at, "정상 종료=done · 마감 시각으로 쓰는 updatedAt 은 그대로");
  CL.reserveVerifyCampaign(ws, A, 5);
  ok(endOf(A) === null && recs()[0].count === 2, "같은 지시에서 검증이 이어지면 끝 상태는 스스로 사라짐");
  CL.finishCampaign(ws, A, "cap-settled", { residualRisk: "next", closeoutId: "co-1" }); CL.reserveVerifyCampaign(ws, B, 5);
  ok(endOf(A).state === "cap-settled" && endOf(A).residualRisk === "next" && endOf(A).armed === false, "다음 지시가 시작돼도 지난 지시의 끝 상태는 남음");
  CL.finishCampaign(ws, "cl:S1:x", "done"); CL.finishCampaign(ws, C, "incomplete", { budget: 5 });
  ok(endOf("cl:S1:x") === undefined && endOf(C).state === "incomplete" && recs().find((r) => r.campaignId === C).count === 0, "검증이 필요 없던 차례는 지시로 치지 않고 · 검증 없이 강제로 끝난 차례는 0회로 남김");
}

console.log("[2] 실패 경고 — 같은 지시의 다음 회차면 사라지고, 실패로 끝난 지시의 것은 관계없는 판정으로 지워지지 않음");
{
  reset(); CL.reserveVerifyCampaign(ws, A, 5);
  verdict("실패", A, 1); ok(open("verdict-nonclean").length === 1 && open("verdict-nonclean")[0].round === 1 && open("verdict-nonclean")[0].campaignId === A, "경고에 지시 번호와 회차가 실림");
  verdict("통과", A, 2); ok(open("verdict-nonclean").length === 0, "같은 지시의 다음 회차 통과=스스로 사라짐");
  verdict("실패", A, 5); CL.finishCampaign(ws, A, "cap-settled", { residualRisk: "ignore" });
  verdict("통과", B, 1); verdict("통과", C, 1);
  ok(open("verdict-nonclean").length === 1 && open("verdict-nonclean")[0].ended.residualRisk === "ignore", "실패로 끝난 지시의 경고는 같은 대화의 뒤 지시 · 다른 대화의 통과로 지워지지 않음");
  reset(); CL.reserveVerifyCampaign(ws, A, 5); verdict("실패", A, 1); verdict("통과", C, 1); verdict("통과", B, 1); const cut = open("verdict-nonclean").length; CL.finishCampaign(ws, A, "done"); verdict("통과", B, 2);
  ok(cut === 1 && open("verdict-nonclean").length === 1 && open("verdict-nonclean")[0].ended.state === "done", "새 말로 넘어간 지시 · 상한 전에 정상 종료한 지시의 실패도 다른 지시의 통과로 지워지지 않음");
  reset(); CL.reserveVerifyCampaign(ws, A, 5); verdict("실패", A, 5); CL.finishCampaign(ws, A, "cap-settled", { residualRisk: "now", armed: true }); CL.reserveVerifyCampaign(ws, B, 5);
  CL.settleReverified(ws, "S1", [A]);
  ok(open("verdict-nonclean").length === 0 && !!endOf(A).consumedAt, "예약된 즉시 재검증이 통과로 소비되면 그 지시의 경고가 닫히고 장부에 남음");
}

console.log("[3] 없는 줄을 인용한 경고 — 다음 답의 인용을 실제로 맞대어 모두 맞으면 닫힘");
{
  reset(); fs.writeFileSync(path.join(ws, "foo.js"), "1\n2\n3\n");
  const cite = (l) => flagEvidence("[foo](foo.js:" + l + ")\n검증: 통과", ws, "none", ws);
  cite(99); const a = open("evidence-mismatch").length; flagEvidence("인용 없음\n검증: 통과", ws, "none", ws); const b = open("evidence-mismatch").length;
  flagEvidence("[foo](foo.js:2) [x](nofile.js:1)\n검증: 통과", ws, "none", ws); const c = open("evidence-mismatch").length; cite("2-90"); const d = open("evidence-mismatch").length; cite("2-3");
  ok(a === 1 && b === 1 && c === 1 && d === 1 && open("evidence-mismatch").length === 0, "인용이 없는 답 · 못 찾은 파일이 섞인 답 · 끝 줄이 파일을 넘는 답으로는 안 닫히고 · 인용을 모두 맞대어 맞으면 닫힘 " + JSON.stringify([a, b, c, d]));
}

try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
