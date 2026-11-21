"use strict";
/*
 * [RULEBOOK-SEATS 묶음 다 — 2026-11-21] 칸 다시 보기 — 하네스가 스스로 잘못 앉은 줄을 다시 고르는 길.
 * 설계 docs/RULEBOOK-SEATS-2026-11-21.md 3-7. 격리: 임시 CODEX_BRIDGE_HOME · 담당 호출=가짜 실행기(실제 호출 없음).
 *  ① 대상(본문 지원 환경·결함 아님 줄 + 판단 전 후보 · 언제나 결함 제외 · 한 후보=한 번) · 회사=최근 말 · 0세대=후보만
 *  ② 판독(전량 거부·탈락) · ③ 후보 칸 고침 행=칸 권위(문안·출처·상신 중복 거름 불변 · 재상신이면 상신 칸)
 *  ④ 칸 옮김 후보 → 초안(원래 칸에서 지문으로 찾아 빼고 새 칸 끝에) · 지문 불일치 거부 · 세대 이월/정리 · 한꺼번에·단건 목적지
 *  ⑤ 자동 차례(묶음마다 1회 · 실패 간격) · 수동 명령
 */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "reseat-home-"));
process.env.CODEX_BRIDGE_HOME = HOME;
const ROOT = path.join(__dirname, "..");
const CL = require("../bridge/contract-lib.js");
const RS = require("../bridge/reseat.js");
const CU = require("../bridge/curation.js");
const UW = require("../bridge/user-words.js");
const CB = require("../bridge/codex-bridge.js");
const BRIDGE = path.join(ROOT, "bridge", "codex-bridge.js");
const NL = String.fromCharCode(10);
const sha1 = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");
const fpOf = (t) => sha1(CL.normBacklogTitle(String(t)));
const mk = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
let n = 0, fail = 0;
const queue = [];
const t = (name, fn) => queue.push([name, fn]);
const SUP_JM = "소리 지연과 영상 싱크 작업은 AAD를 같은 방법으로 함께 재서, 차이가 거의 없을 때 끝난 것으로 본다.";
function project(tag, env) {
  const ws = mk("rs-ws-" + tag + "-"), repo = mk("rs-repo-" + tag + "-");
  assert.ok(CL.updateContractPatch(ws, "ko", { scoutRepo: repo }, { tries: 3 }).ok);
  assert.ok(CL.updateContractPatch(ws, "en", { scoutRepo: repo }, { tries: 3 }).ok);
  let H = CL.GEN0_HASH;
  if (env) { const raw = CL.serializeEnvelopeCore(env); fs.writeFileSync(path.join(repo, CL.ENVELOPE_FILE), raw); H = sha1(raw); CL.setEnvelopeHashAllSlots(ws, H); }
  return { ws, repo, rk: CL.repoKeyOf(repo), H };
}
let seq = 0;
function turnNow(P, text, provider) {
  const anc = CL.turnAnchorOf("rs-now", new Date(Date.UTC(2026, 10, 21, 2, 0, ++seq)).toISOString());
  const s = CL.writeConstraintTurnSnapshot(P.ws, anc, text || "다음 단계 진행해 주세요");
  return { ok: true, provider: provider || "claude", sessionId: "rs-now", turnAnchor: anc, sourceHash: s.sourceHash, repoKey: P.rk };
}
function addCand(P, rule, axis) {
  const r = CL.constraintAdd(P.ws, rule, "판정 기준 지속 결정", "", turnNow(P, "기억해: " + rule), { axis, rule, bounds: "이 기준으로 결함 여부를 판정한다", requireRule: true });
  assert.ok(r.ok, JSON.stringify(r));
  return r.candidateId;
}
const ENVB = () => ({ schema: "verify-envelope-v1", supportedEnv: ["혼자 쓰는 PC", SUP_JM], alwaysBlocker: ["되돌리기 실패는 결함"], outOfScope: ["LHDC는 만들지 않는다. 없는 것은 결함이 아니다."] });
const runner = (answer, seen) => ({ prompt, schema }) => { if (seen) { seen.prompt = prompt; seen.schema = schema; seen.n = (seen.n || 0) + 1; } return { promise: Promise.resolve({ ok: true, output: JSON.stringify(typeof answer === "function" ? answer(prompt) : answer) }), cancel() {} }; };
const refFor = (prompt, text) => { const i = prompt.indexOf(text); const head = prompt.lastIndexOf("<<r", i); return prompt.slice(head + 2, prompt.indexOf(" ", head)); };
const latestOf = (P, id) => CL.readEnvelopeCandidates(P.ws).latest.get(id + "@" + P.H);
const rowsOf = (P) => CL.readEnvelopeCandidates(P.ws).rows;

t("① 대상 — 본문 지원 환경·결함 아님 줄 + 판단 전 후보(칸 무관) · 언제나 결함 줄 제외 · 칸 표시=지금 칸", () => {
  const P = project("in", ENVB());
  const cid = addCand(P, "보내는 시각은 바이트 일치가 아니라 상태 변화 순서와 실제 지연값으로 판정한다", "outOfScope");
  const inp = RS.reseatInput(P.ws, P.repo, {});
  assert.ok(inp.ok, JSON.stringify(inp));
  const kinds = inp.items.map((x) => x.src + ":" + x.axis);
  assert.deepStrictEqual(kinds, ["line:supportedEnv", "line:supportedEnv", "line:outOfScope", "cand:outOfScope"]);
  assert.ok(!inp.items.some((x) => x.axis === "alwaysBlocker"), "언제나 결함 제외");
  assert.strictEqual(inp.items[1].itemFp, fpOf(SUP_JM));
  assert.strictEqual(inp.items[3].candidateId, cid);
  const pr = RS.buildReseatPrompt(inp, "ko");
  assert.ok(pr.includes("judgingMethod = 그 기능을 무엇으로 합격·실패로 가르는지") && pr.includes("<<r2 seat=supportedEnv>> " + SUP_JM), pr);
  assert.ok(RS.reseatSchema(inp).properties.changes.items.properties.seat.enum.includes("judgingMethod"));
});

t("① 회사=정리 담당과 같은 규칙(탐색 담당의 유효 팔) · 0세대=판단 전 후보만(없으면 대상 0)", () => {
  const P = project("prov", ENVB());
  const inp = RS.reseatInput(P.ws, P.repo, {});
  assert.strictEqual(inp.arm, CU.selectorArmForCuration(P.ws, CL.loadContract(P.ws)), "정리 담당 팔");
  assert.ok(["self", "codex", "deepseek"].includes(inp.arm));
  const G = project("g0", null);
  const i0 = RS.reseatInput(G.ws, G.repo, {});
  assert.ok(i0.ok && i0.virtual && i0.items.length === 0, JSON.stringify(i0));
  addCand(G, "0세대 후보 하나 — 바이트가 아니라 지연값으로 판정한다", "outOfScope");
  const i1 = RS.reseatInput(G.ws, G.repo, {});
  assert.ok(i1.items.length === 1 && i1.items[0].src === "cand", JSON.stringify(i1.items));
});

t("② 판독 — 모르는 번호·칸 밖·상한 초과=전량 거부 · 같은 칸·짧은 이유=탈락", () => {
  const inp = { items: [{ ref: "r1", axis: "outOfScope" }, { ref: "r2", axis: "supportedEnv" }] };
  assert.strictEqual(RS.parseReseatOutput("아님", inp).ok, false);
  assert.strictEqual(RS.parseReseatOutput(JSON.stringify({ changes: [{ ref: "r9", seat: "judgingMethod", why: "판정 방법을 정한 줄입니다" }] }), inp).reason, "bad-ref");
  assert.strictEqual(RS.parseReseatOutput(JSON.stringify({ changes: [{ ref: "r1", seat: "core", why: "판정 방법을 정한 줄입니다" }] }), inp).reason, "bad-seat");
  assert.strictEqual(RS.parseReseatOutput(JSON.stringify({ changes: Array.from({ length: RS.RESEAT_MAX_PER_RUN + 1 }, () => ({ ref: "r1", seat: "judgingMethod", why: "판정 방법을 정한 줄입니다" })) }), inp).reason, "too-many");
  const p = RS.parseReseatOutput(JSON.stringify({ changes: [{ ref: "r1", seat: "outOfScope", why: "같은 칸 그대로입니다" }, { ref: "r2", seat: "judgingMethod", why: "짧음" }] }), inp);
  assert.ok(p.ok && p.items.length === 0 && p.dropped.map((d) => d.reason).join(",") === "same-seat,bad-why", JSON.stringify(p));
});

t("③ 후보 칸 고침 — 같은 후보 번호의 새 행 · 칸 권위=고친 칸 · 문안·근거·상신 행 그대로 · 고침 뒤 재상신이면 상신 칸 · 한 후보=한 번", async () => {
  const P = project("fix", ENVB());
  const rule = "보내는 시각은 바이트 일치가 아니라 상태 변화 순서와 실제 지연값으로 판정한다";
  const cid = addCand(P, rule, "outOfScope");
  const sub0 = CL.effectiveSubmittedRow(rowsOf(P), cid);
  const rr = await RS.runReseat(P.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refFor(p, rule), seat: "judgingMethod", why: "어떤 기준을 빼고 어떤 기준으로 가를지 정한 줄" }] })) });
  assert.ok(rr.st === "ok" && rr.reseated.length === 1 && rr.moved.length === 0, JSON.stringify(rr));
  const rows = rowsOf(P);
  assert.strictEqual(CL.effectiveCandidateAxis(rows, cid), "judgingMethod");
  const rs = CL.effectiveCandidateReseat(rows, cid);
  assert.ok(rs && rs.from === "outOfScope" && rs.to === "judgingMethod" && rs.why.includes("기준"), JSON.stringify(rs));
  assert.deepStrictEqual(CL.effectiveSubmittedRow(rows, cid), sub0, "상신 행 그대로");
  assert.strictEqual(CL.candidateBodyText(rows, cid, ""), rule, "문안 그대로");
  const fixRow = rows.filter((r) => r.candidateId === cid).pop();
  assert.ok(fixRow.reseat && fixRow.submitted === undefined && fixRow.title, "고침 행=상신 아님(표시용 필드만)");
  assert.deepStrictEqual(CL.effectiveCandidateRule(rows, cid), CL.effectiveCandidateRule(rows.slice(0, -1), cid), "문안 권위 불변");
  // 승인 초안까지 — 고친 칸(판정 방법)으로 본문에 들어감
  const dd = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [cid], removeItems: [], approvedHash: P.H, target: "core" });
  assert.ok(dd.ok, JSON.stringify(dd));
  assert.deepStrictEqual(JSON.parse(CL.readEnvelopeProposal(P.ws, P.repo).proposalText).judgingMethod, [rule]);
  CL.discardEnvelopeProposalRestoring(P.ws);
  assert.strictEqual(latestOf(P, cid).status, "proposed");
  assert.strictEqual(CL.candidateSingleDest({ kind: "user-constraint", axis: CL.effectiveCandidateAxis(rows, cid) }), "core");
  // 대시보드 자료 — 칸·고침 표시
  CL.writeEnvelopeFreeze(P.ws, P.H, "ask-rs-1");
  const live = CB.computeEnvelopeCandidatesFor(P.ws).live.find((c) => c.candidateId === cid);
  assert.ok(live && live.axis === "judgingMethod" && live.reseat && live.reseat.from === "outOfScope", JSON.stringify(live));
  // 한 후보=한 번(다음 실행 대상에서 빠짐)
  assert.ok(!RS.reseatInput(P.ws, P.repo, {}).items.some((x) => x.candidateId === cid));
  // 순수 — 고침 뒤 재상신이면 상신 칸
  const R = [{ candidateId: "x", submitted: true, axis: "outOfScope", ts: "1" }, { candidateId: "x", axis: "judgingMethod", reseat: { from: "outOfScope", to: "judgingMethod" }, ts: "2" }, { candidateId: "x", submitted: true, axis: "supportedEnv", ts: "3" }];
  assert.strictEqual(CL.effectiveCandidateAxis(R, "x"), "supportedEnv");
  assert.strictEqual(CL.effectiveCandidateAxis(R.slice(0, 2), "x"), "judgingMethod");
  assert.strictEqual(CL.effectiveCandidateAxis([R[0], { candidateId: "x", reseat: { to: "nope" } }], "x"), "outOfScope", "모르는 칸=무시");
});

t("④ 칸 옮김 — 승인 줄은 칸 옮김 후보 · 초안=원래 칸에서 지문으로 빼고 새 칸 끝에(문안 그대로) · 지문 불일치 거부 · 서고 거부 · 한꺼번에=본문 전용", async () => {
  const P = project("mv", ENVB());
  const rr = await RS.runReseat(P.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refFor(p, SUP_JM), seat: "judgingMethod", why: "무엇과 비교해 완성을 판정할지 정한 줄" }] })) });
  assert.ok(rr.st === "ok" && rr.moved.length === 1, JSON.stringify(rr));
  const id = rr.moved[0];
  const c = latestOf(P, id);
  assert.ok(c && c.kind === "reseat" && c.fromAxis === "supportedEnv" && c.toAxis === "judgingMethod" && c.itemFp === fpOf(SUP_JM) && c.title === SUP_JM && c.status === "proposed", JSON.stringify(c));
  assert.strictEqual(CL.candidateSingleDest({ kind: "reseat" }), "core");
  const plan = CL.candidateBatchPlan({ live: [{ candidateId: id, kind: "reseat" }], ids: [id], gen0: false });
  assert.ok(plan.take.length === 0 && plan.excluded[0].why === "axis-core-only", JSON.stringify(plan));
  const bad = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [id], removeItems: [], approvedHash: P.H, target: "archive" });
  assert.ok(!bad.ok && bad.error.includes("본문으로만"), JSON.stringify(bad));
  const d = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [id], removeItems: [], approvedHash: P.H, target: "core" });
  assert.ok(d.ok && d.adds === 1 && d.removes === 1, JSON.stringify(d));
  const prop = JSON.parse(CL.readEnvelopeProposal(P.ws, P.repo).proposalText);
  assert.deepStrictEqual(prop.supportedEnv, ["혼자 쓰는 PC"]);
  assert.deepStrictEqual(prop.judgingMethod, [SUP_JM]);
  assert.deepStrictEqual(prop.outOfScope, ENVB().outOfScope);
  assert.ok(CL.envelopeTargetDef("core").validInner(prop));
  CL.discardEnvelopeProposalRestoring(P.ws);
  // 승인 창 취소(복원) 뒤 다시 승인 — 복원 행이 칸 옮김 정보를 안 실어도 그 후보의 칸 옮김 행에서 찾는다
  assert.strictEqual(latestOf(P, id).status, "proposed");
  const d2 = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [id], removeItems: [], approvedHash: P.H, target: "core" });
  assert.ok(d2.ok && d2.removes === 1, "취소 뒤 재승인 " + JSON.stringify(d2));
  CL.discardEnvelopeProposalRestoring(P.ws);
  // 지문 불일치(그사이 줄이 바뀜) → 거부
  const Q = project("mv2", ENVB());
  const rq = await RS.runReseat(Q.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refFor(p, SUP_JM), seat: "judgingMethod", why: "무엇과 비교해 완성을 판정할지 정한 줄" }] })) });
  const idQ = rq.moved[0];
  CL.appendEnvelopeCandidates(Q.ws, [Object.assign({}, latestOf(Q, idQ), { itemFp: "0".repeat(40), ts: new Date().toISOString() })]);
  const dq = CL.draftEnvelopeRevision(Q.ws, Q.repo, { addCandidateIds: [idQ], removeItems: [], approvedHash: Q.H, target: "core" });
  assert.ok(!dq.ok && dq.error.includes("옮길 줄이 그사이 바뀌었거나"), JSON.stringify(dq));
  // 대시보드 자료 — 칸 옮김 필드
  CL.writeEnvelopeFreeze(P.ws, P.H, "ask-rs-2");
  const lv = CB.computeEnvelopeCandidatesFor(P.ws).live.find((x) => x.candidateId === id);
  assert.ok(lv && lv.kind === "reseat" && lv.operation === "move" && lv.fromAxis === "supportedEnv" && lv.toAxis === "judgingMethod" && lv.why.includes("판정"), JSON.stringify(lv));
});

t("④ 세대 이월 — 다른 변경 승인 뒤 원래 줄이 남아 있으면 이월 · 빠졌으면 정리(대상 줄 변경)", async () => {
  const P = project("cf", ENVB());
  const rr = await RS.runReseat(P.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refFor(p, SUP_JM), seat: "judgingMethod", why: "무엇과 비교해 완성을 판정할지 정한 줄" }] })) });
  const id = rr.moved[0];
  // 새 세대 A — 같은 줄이 남음(결함 아님 칸에 한 줄 추가)
  const envA = ENVB(); envA.outOfScope.push("새 결함 아님 줄");
  const rawA = CL.serializeEnvelopeCore(envA); fs.writeFileSync(path.join(P.repo, CL.ENVELOPE_FILE), rawA); const HA = sha1(rawA); CL.setEnvelopeHashAllSlots(P.ws, HA);
  CL.reconcileMemoryCandidates(P.ws, P.repo, HA);
  const cA = CL.readEnvelopeCandidates(P.ws).latest.get(id + "@" + HA);
  assert.ok(cA && cA.status === "proposed" && cA.kind === "reseat" && cA.fromAxis === "supportedEnv" && cA.itemFp === fpOf(SUP_JM), JSON.stringify(cA));
  // 새 세대 B — 그 줄이 빠짐
  const envB = ENVB(); envB.supportedEnv = ["혼자 쓰는 PC"];
  const rawB = CL.serializeEnvelopeCore(envB); fs.writeFileSync(path.join(P.repo, CL.ENVELOPE_FILE), rawB); const HB = sha1(rawB); CL.setEnvelopeHashAllSlots(P.ws, HB);
  CL.reconcileMemoryCandidates(P.ws, P.repo, HB);
  const cB = CL.readEnvelopeCandidates(P.ws).latest.get(id + "@" + HB);
  assert.ok(cB && cB.status === "declined" && String(cB.note || "").includes("옮길 줄이"), JSON.stringify(cB));
});

t("⑤ 자동 차례 — 정리 제안을 부르지 않는 차례에 1회 · 같은 묶음 다시 안 돎 · 실패=간격 뒤 재시도 · 수동 명령(--force)", async () => {
  const P = project("auto", ENVB());
  const seen = {};
  const run1 = runner({ changes: [] }, seen);
  const r1 = await RS.runReseat(P.ws, { pageRunner: run1, trigger: "auto" });
  assert.ok(r1.st === "ok" && seen.n === 1, JSON.stringify(r1));
  const r2 = await RS.runReseat(P.ws, { pageRunner: run1, trigger: "auto" });
  assert.ok(r2.st === "seen" && seen.n === 1, "같은 묶음 다시 안 돎 " + JSON.stringify(r2));
  const r3 = await RS.runReseat(P.ws, { pageRunner: run1, force: true });
  assert.ok(r3.st === "ok" && seen.n === 2, "수동 --force=다시");
  // 실패 간격
  const Q = project("fail", ENVB());
  const failRun = () => ({ promise: Promise.resolve({ ok: false, key: "exit-1" }), cancel() {} });
  const f1 = await RS.runReseat(Q.ws, { pageRunner: failRun, trigger: "auto" });
  assert.strictEqual(f1.st, "call-failed");
  const f2 = await RS.runReseat(Q.ws, { pageRunner: runner({ changes: [] }), trigger: "auto" });
  assert.strictEqual(f2.st, "seen"); // reseatNeed 가 recent-failure 로 need=false → runReseat 는 seen 경로(사유=recent-failure)
  assert.strictEqual(f2.reason, "recent-failure");
  // 자동 차례 결선 — 정리 제안 tick 자식이 정리를 부르지 않는 차례(기준 미달·같은 신호)에(소스) · 분류 담당 모듈은 칸 다시 보기를 부르지 않음 · CLI
  const src = fs.readFileSync(BRIDGE, "utf8");
  assert.ok(src.includes('if (j && (j.reason === "below-threshold" || j.reason === "same-tick")) {') && src.includes('rs9 = await require("./reseat.js").runReseat(ws, { trigger: "auto", lang: loadLang(), contract: c,'));
  assert.ok(!/reseat/i.test(fs.readFileSync(path.join(ROOT, "bridge", "classify.js"), "utf8")), "분류 담당 모듈 무접촉(2026-10-10 결정 — 결과 장부만)");
  // 정리 제안 tick 자식 실행(실제 명령) — 기준 미달 차례에 칸 다시 보기가 돈다(이미 본 묶음이면 seen)
  const T9 = project("tick", ENVB());
  const fake0 = path.join(mk("rs-fake0-"), "fake-runner.js"); // 실제 담당 호출 없음(가짜 실행기)
  fs.writeFileSync(fake0, "module.exports.runSelectorPage = () => ({ promise: Promise.resolve({ ok: true, output: JSON.stringify({ changes: [] }) }), cancel() {} });");
  const tk = cp.spawnSync(process.execPath, [BRIDGE, "curate", "tick", "--json"], { encoding: "utf8", cwd: T9.ws, env: Object.assign({}, process.env, { CODEX_BRIDGE_HOME: HOME, CLAUDE_PROJECT_DIR: T9.ws, CODEX_BRIDGE_SELECTOR_RUNNER: fake0 }) });
  const tkj = JSON.parse(tk.stdout.trim().split(NL).pop());
  assert.ok(tkj.st === "no-run" && tkj.judge && tkj.judge.reason === "below-threshold" && tkj.reseat, JSON.stringify(tkj));
  const fake = path.join(mk("rs-fake-"), "fake-runner.js");
  fs.writeFileSync(fake, "module.exports.runSelectorPage = () => ({ promise: Promise.resolve({ ok: true, output: JSON.stringify({ changes: [] }) }), cancel() {} });");
  const cli = cp.spawnSync(process.execPath, [BRIDGE, "curate", "reseat", "--json"], { encoding: "utf8", cwd: P.ws, env: Object.assign({}, process.env, { CODEX_BRIDGE_HOME: HOME, CLAUDE_PROJECT_DIR: P.ws, CODEX_BRIDGE_SELECTOR_RUNNER: fake }) });
  assert.strictEqual(cli.status, 0, cli.stdout + cli.stderr);
  assert.strictEqual(JSON.parse(cli.stdout.trim().split(NL).pop()).st, "seen");
  const cli2 = cp.spawnSync(process.execPath, [BRIDGE, "curate", "reseat", "--force"], { encoding: "utf8", cwd: P.ws, env: Object.assign({}, process.env, { CODEX_BRIDGE_HOME: HOME, CLAUDE_PROJECT_DIR: P.ws, CODEX_BRIDGE_SELECTOR_RUNNER: fake }) });
  assert.ok(cli2.status === 0 && cli2.stdout.includes("[수칙서 칸 다시 보기] ok"), cli2.stdout + cli2.stderr);
});

t("⑧ 검증 1회차 지적 — 결함 아님 줄 칸 옮김이 같은 세대 정리에서 살아남음 · 번역·예시 함께 옮김 · 도장 전 고아=복원 · 답하는 사이 바뀐 후보=덮지 않음·새 후보=다음에 다시 봄", async () => {
  const OOSL = "LHDC는 만들지 않는다. 없는 것은 결함이 아니다.";
  // (가) 결함 아님 줄 → 칸 옮김 후보 → 대시보드 조정(같은 세대) 뒤에도 proposed
  const P = project("oosmv", ENVB());
  const rr = await RS.runReseat(P.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refFor(p, OOSL), seat: "judgingMethod", why: "만들지 않는 것과 판정 기준을 함께 정한 줄" }] })) });
  assert.ok(rr.st === "ok" && rr.moved.length === 1, JSON.stringify(rr));
  CL.reconcileMemoryCandidates(P.ws, P.repo, P.H);
  assert.strictEqual(latestOf(P, rr.moved[0]).status, "proposed", "기등재 정리에서 제외");
  // (나) 번역·예시가 있는 수칙서에서 옮기면 새 칸으로 함께 간다(원래 칸 병렬 배열은 길이 유지)
  const envX = ENVB(); envX.supportedEnvEn = ["single local PC", "AAD sync judged together"]; envX.supportedEnvEx = ["예: 내 PC", "예: AAD 와 같이 잼"];
  const Q = project("enx", envX);
  const rq = await RS.runReseat(Q.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refFor(p, SUP_JM), seat: "judgingMethod", why: "무엇과 비교해 완성을 판정할지 정한 줄" }] })) });
  const dq = CL.draftEnvelopeRevision(Q.ws, Q.repo, { addCandidateIds: [rq.moved[0]], removeItems: [], approvedHash: Q.H, target: "core" });
  assert.ok(dq.ok, JSON.stringify(dq));
  const pq = JSON.parse(CL.readEnvelopeProposal(Q.ws, Q.repo).proposalText);
  assert.deepStrictEqual([pq.supportedEnv, pq.supportedEnvEn, pq.supportedEnvEx], [["혼자 쓰는 PC"], ["single local PC"], ["예: 내 PC"]]);
  assert.deepStrictEqual([pq.judgingMethod, pq.judgingMethodEn, pq.judgingMethodEx], [[SUP_JM], ["AAD sync judged together"], ["예: AAD 와 같이 잼"]]);
  assert.ok(CL.envelopeTargetDef("core").validInner(pq));
  // (다) 초안을 그냥 버리면(복원 없이) 채택 고아 — 원래 칸에 있는 동안은 도장 전이라 조정이 proposed 로 복원(결함 아님 줄 — 이미 등재 대조에 걸리는 칸)
  CL.discardEnvelopeProposal(Q.ws);
  const dp = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [rr.moved[0]], removeItems: [], approvedHash: P.H, target: "core" });
  assert.ok(dp.ok, JSON.stringify(dp));
  assert.strictEqual(latestOf(P, rr.moved[0]).status, "adopted");
  CL.discardEnvelopeProposal(P.ws); // 복원 없이 버림 → 채택 고아
  CL.reconcileMemoryCandidates(P.ws, P.repo, P.H);
  assert.strictEqual(latestOf(P, rr.moved[0]).status, "proposed", "도장 전 고아=복원(원래 칸에 그 줄이 남아 있어도)");
  // (라) 답하는 사이 같은 후보가 다른 칸으로 재상신 → 옛 결과로 덮지 않음(input-changed) · 답하는 사이 새 후보 → 다음 실행이 다시 봄
  const R = project("toctou", ENVB());
  const rule = "보내는 시각은 바이트 일치가 아니라 상태 변화 순서와 실제 지연값으로 판정한다";
  const cid = addCand(R, rule, "outOfScope");
  const midRun = ({ prompt }) => {
    CL.appendEnvelopeCandidates(R.ws, [Object.assign({}, latestOf(R, cid), { submitted: true, axis: "supportedEnv", ts: new Date().toISOString() })]); // 그사이 재상신(칸 바뀜)
    addCand(R, "그사이 새로 올라온 다른 후보 — 지연값으로 판정한다", "outOfScope"); // 그사이 새 후보
    return { promise: Promise.resolve({ ok: true, output: JSON.stringify({ changes: [{ ref: refFor(prompt, rule), seat: "judgingMethod", why: "기준을 빼고 정하는 줄" }] }) }), cancel() {} };
  };
  const r1 = await RS.runReseat(R.ws, { pageRunner: midRun });
  assert.ok(r1.st === "ok" && r1.reseated.length === 0 && r1.dropped.some((d) => d.reason === "input-changed"), JSON.stringify(r1));
  assert.strictEqual(CL.effectiveCandidateAxis(rowsOf(R), cid), "supportedEnv", "재상신 칸 유지(옛 결과로 덮지 않음)");
  const seen2 = {};
  const r2 = await RS.runReseat(R.ws, { pageRunner: runner({ changes: [] }, seen2) });
  assert.ok(r2.st === "ok" && seen2.n === 1, "새 후보·바뀐 후보가 있으면 다음 실행이 다시 봄 " + JSON.stringify(r2));
});

t("⑨ 화면 — 직접 올린 '언제나 결함' 후보에도 칸 효과 한 줄(출처 무관)", () => {
  const nm = (ax) => CL.rulebookSeatName(ax, "ko"), ef = (ax) => CL.rulebookSeatEffect(ax, "ko");
  const ab = { id: "c".repeat(16), kind: "user-constraint", n: 1, title: "원래 설정을 되돌리지 않으면 결함", status: "proposed", gen: "g", wsKey: "wk", ts: "2026-11-21T00:00:00.000Z", why: "판정 기준", axis: "alwaysBlocker", origin: "", quoteSource: "prompt" };
  const r = runEnvCard({ label: "x", gen: "g", wsKey: "wk", lang: "ko", gen0: false, cands: [ab] });
  assert.ok(r.text.includes("('" + nm("alwaysBlocker") + "' 칸) — 하는 작업과 관련 있을 때 검증 담당이 판정에 써요 — " + ef("alwaysBlocker")), r.text);
});

// ── 화면(묶음 라) — 컴파일 산출물의 카드 그리기 조각을 가짜 화면 요소로 실제 실행 ──
const outSrcUi = () => fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
const mkEl = (tag) => { const o = { tag, children: [], style: {}, attrs: {}, textContent: "", className: "", title: "", appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, insertBefore(c) { this.children.unshift(c); }, addEventListener() {}, querySelectorAll() { return []; }, remove() {} }; Object.defineProperty(o, "innerHTML", { set() { o.children = []; }, get() { return ""; } }); return o; };
function runEnvCard(e9) {
  const src = outSrcUi();
  const b = src.indexOf('safe(function(){ var ec=$("envCard");'), e = src.indexOf('safe(function(){ var uc=$("uwCard");', b);
  assert.ok(b > 0 && e > b, "조각 추출");
  const ec = mkEl("div"); const sent = [];
  const body = "var wbGen='', wbAdds=new Set(), wbRemoves=new Set(), candsMoreOpenWeb=false, signalsOpenWeb=false, rulesOpenWeb=false;\n" + src.slice(b, e);
  new Function("document", "$", "T", "d", "vscode", "safe", require("./_rf-prelude.js").RFP + body)({ createElement: mkEl, createTextNode: (x) => ({ tag: "#text", textContent: String(x), children: [] }) }, (id) => (id === "envCard" ? ec : null), (a) => a, { envelope: e9, lang: "ko" }, { postMessage: (m) => sent.push(m) }, (f) => f());
  const all = []; const walk = (x) => { all.push(x); (x.children || []).forEach(walk); }; walk(ec);
  return { all, sent, text: all.map((x) => x.textContent).join(" | ") };
}
t("⑥ 화면 — 칸 옮김 카드(지금 칸/옮기면 효과 · 승인=칸 옮기기 → 본문) · 칸 고침 줄 · '어디로' 줄=칸 효과 한 줄 · 이름=공용 이름표", () => {
  const nm = (ax) => CL.rulebookSeatName(ax, "ko"), ef = (ax) => CL.rulebookSeatEffect(ax, "ko");
  const mv = { id: "a".repeat(16), kind: "reseat", n: 1, title: SUP_JM, status: "proposed", gen: "g", wsKey: "wk", ts: "2026-11-21T00:00:00.000Z", why: "무엇과 비교해 완성을 판정할지 정한 줄", fromAxis: "supportedEnv", toAxis: "judgingMethod", index: 1 };
  const uc = { id: "b".repeat(16), kind: "user-constraint", n: 1, title: "바이트 일치 말고 상태 변화로 판정", status: "proposed", gen: "g", wsKey: "wk", ts: "2026-11-21T00:00:00.000Z", why: "판정 기준", axis: "judgingMethod", fromResult: true, origin: "", quoteSource: "prompt", reseat: { from: "outOfScope", to: "judgingMethod", why: "기준을 빼고 정하는 줄" } };
  const r = runEnvCard({ label: "x", gen: "g", wsKey: "wk", lang: "ko", gen0: false, cands: [mv, uc] });
  assert.ok(r.text.includes("칸 다시 보기 담당(정리 담당 계열)이 수칙서를 다시 보고 올린 제안이에요 — '" + nm("supportedEnv") + "' 2번 줄을 '" + nm("judgingMethod") + "' 칸으로 옮기기"), r.text);
  assert.ok(r.text.includes("문안(그대로): " + SUP_JM) && r.text.includes("이유: 무엇과 비교해"), "칸 옮김 문안·이유");
  assert.ok(r.text.includes("지금 칸: " + nm("supportedEnv") + " — " + ef("supportedEnv")) && r.text.includes("옮기면: " + nm("judgingMethod") + " — " + ef("judgingMethod")), "두 칸의 효과");
  const btn = r.all.find((x) => x.tag === "button" && x.textContent === "승인 — 칸 옮기기");
  assert.ok(btn, "칸 옮김 승인 버튼"); btn.onclick();
  assert.ok(r.sent.some((m) => m.type === "candMark" && m.kind === "reseat" && m.dest === "core" && m.approve === true), JSON.stringify(r.sent));
  assert.ok(r.text.includes("칸 다시 보기 담당이 칸을 다시 봤어요: " + nm("outOfScope") + " → " + nm("judgingMethod") + " · 이유: 기준을 빼고 정하는 줄"), "칸 고침 줄");
  assert.ok(r.text.includes("어디로: 수칙서 본문 '" + nm("judgingMethod") + "' 칸 — " + ef("judgingMethod")), "어디로 줄=칸 효과");
  assert.ok(r.all.filter((x) => x.tag === "button" && /^승인/.test(x.textContent)).length === 2, "카드마다 승인 하나(본문)");
});

t("⑦ 내용 보기·승인 창 본문 — 네 칸 이름+효과 한 줄 · 빈 칸=(없음) · 번호 접두 · 산출물 함수 실제 실행(정본 이름표)", () => {
  const src = outSrcUi();
  const a = src.indexOf("function envelopeDetailText("), b = src.indexOf("function readEnvelopeView(", a);
  assert.ok(a > 0 && b > a, "조각 추출");
  const fn = new Function("bridgeLib", src.slice(a, b) + "\nreturn envelopeDetailText;")(() => CL);
  const txt = fn({ data: { supportedEnv: ["s1"], alwaysBlocker: [], outOfScope: ["o1"], judgingMethod: ["j1"] }, dataEn: {}, dataEx: {} }, false);
  for (const [k, ax] of [["①", "supportedEnv"], ["②", "alwaysBlocker"], ["③", "outOfScope"], ["④", "judgingMethod"]]) assert.ok(txt.includes(k + " " + CL.rulebookSeatName(ax, "ko") + " — " + CL.rulebookSeatEffect(ax, "ko")), ax + ": " + txt);
  assert.ok(txt.includes("  jm-1. j1") && txt.includes("  oos-1. o1") && txt.includes("  (없음)"), txt);
  const en = fn({ data: { supportedEnv: [], alwaysBlocker: [], outOfScope: [], judgingMethod: [] }, dataEn: {}, dataEx: {} }, true);
  assert.ok(en.includes("④ Judging method — ") && en.includes("  (none)"), en);
});

(async () => {
  for (const [name, fn] of queue) {
    n++;
    try { await fn(); console.log(`  ✅ [${n}] ${name}`); }
    catch (e) { fail++; console.log(`  ❌ [${n}] ${name}\n     ${e && e.stack ? e.stack.split(NL).slice(0, 4).join(NL + "     ") : e}`); }
  }
  console.log(`결과: ${n - fail}/${n} 통과`);
  process.exit(fail ? 1 : 0);
})();
