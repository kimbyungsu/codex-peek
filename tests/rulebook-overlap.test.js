"use strict";
/*
 * [D-2026-12-23-overlap-tidy] 겹치는 수칙 함께 정리 — 새 수칙을 승인할 때 겹치거나 반대되는 옛 수칙·제안이 함께 정리되는지.
 * 격리: 임시 CODEX_BRIDGE_HOME · 담당 호출=가짜 실행기(실제 호출 없음).
 *  ① 질문은 이미 도는 '칸 다시 보기' 호출 한 번에 얹힌다(호출 수 그대로) ② 겹침 답 손상=칸 결과는 살고 호출이 늘지 않음 ③ 판독 규칙
 *  ④ 승인 1번=올림+빼기+고침+제안 거두기 · 거둔 제안은 세대가 바뀌어도 되살아나지 않음 ⑤ 취소=모두 원래대로 · 본 것과 달라졌으면 거부
 *  ⑥ 다른 목록의 옛 줄=두 번째 승인 ⑦ 한꺼번에 올리기 ⑧ 화면(켜고 끄기 · 이미 있는 수칙)
 */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
process.env.CODEX_BRIDGE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "overlap-home-"));
const ROOT = path.join(__dirname, "..");
const CL = require("../bridge/contract-lib.js");
const RS = require("../bridge/reseat.js");
const OV = require("../bridge/overlap.js");
const BR = require("../bridge/codex-bridge.js");
const sha1 = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");
const mk = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const queue = []; const t = (name, fn) => queue.push([name, fn]);

const OLD_ARC = "저장 실패를 알리지 않고 넘어가면 결함으로 본다.";
const OLD_FIX = "저장 실패는 결함이고, 화면 글이 영어면 결함으로 본다.";
const NEW = "저장이나 전송이 실패했는데 알리지 않으면 결함으로 본다.";
const TWIN = "저장·전송 실패를 숨기면 결함으로 본다.";
const CORE_OLD = "전송 실패는 알리지 않아도 된다.";
function project(tag, core, arc) {
  const ws = mk("ov-ws-" + tag + "-"), repo = mk("ov-repo-" + tag + "-");
  for (const l of ["ko", "en"]) assert.ok(CL.updateContractPatch(ws, l, { scoutRepo: repo }, { tries: 3 }).ok);
  const raw = CL.serializeEnvelopeCore(Object.assign({ schema: "verify-envelope-v1", supportedEnv: ["혼자 쓰는 PC"], alwaysBlocker: [], outOfScope: [] }, core || {}));
  fs.writeFileSync(path.join(repo, CL.ENVELOPE_FILE), raw); CL.setEnvelopeHashAllSlots(ws, sha1(raw));
  if (arc) { const ra = JSON.stringify({ schema: "verify-envelope-archive-v1", alwaysBlocker: arc }, null, 2) + "\n"; fs.writeFileSync(path.join(repo, CL.ARCHIVE_FILE), ra); for (const l of ["ko", "en"]) assert.ok(CL.updateContractPatch(ws, l, { archiveHash: sha1(ra) }, { tries: 3 }).ok); }
  return { ws, repo, rk: CL.repoKeyOf(repo), H: sha1(raw) };
}
let seq = 0;
function addCand(P, rule) {
  const anc = CL.turnAnchorOf("ov-now", new Date(Date.UTC(2026, 11, 23, 2, 0, ++seq)).toISOString());
  const s = CL.writeConstraintTurnSnapshot(P.ws, anc, "기억해: " + rule);
  const r = CL.constraintAdd(P.ws, rule, "판정 기준 지속 결정", "", { ok: true, provider: "claude", sessionId: "ov-now", turnAnchor: anc, sourceHash: s.sourceHash, repoKey: P.rk }, { axis: "alwaysBlocker", rule, bounds: "이 기준으로 결함 여부를 판정한다", requireRule: true });
  assert.ok(r.ok, JSON.stringify(r)); return r.candidateId;
}
const refOf = (prompt, text) => { const i = prompt.indexOf(">> " + text); const head = prompt.lastIndexOf("<<r", i); return prompt.slice(head + 2, prompt.indexOf(" ", head)); };
const runner = (answer, seen) => ({ prompt, schema }) => { seen.n = (seen.n || 0) + 1; seen.prompt = prompt; seen.schema = schema; return { promise: Promise.resolve({ ok: true, output: JSON.stringify(answer(prompt)) }), cancel() {} }; };
const pair = (p, keep, other, rel, fix) => ({ keep: refOf(p, keep), other: refOf(p, other), rel, fix: fix || "", why: "둘 다 실패를 알리는 일을 말합니다" });
const statusOf = (P, id, gen) => CL.readEnvelopeCandidates(P.ws).latest.get(id + "@" + (gen || P.H));
const arcNow = (P) => CL.readVerifyEnvelopeArchive(P.repo).data.alwaysBlocker;
// 그 언어 설정에서 실제 명령을 돌린 출력(수칙 문안은 사용자 글이라 한글일 수 있어 첫 줄 · 그 제안 줄만 본다)
const cli = (lang, P, ...args) => { CL.saveLang(lang); try { const r = require("child_process").spawnSync(process.execPath, [path.join(ROOT, "bridge", "codex-bridge.js"), ...args], { encoding: "utf8", cwd: P.ws, env: Object.assign({}, process.env, { CLAUDE_PROJECT_DIR: P.ws }) }); return r.stdout + r.stderr; } finally { CL.saveLang("ko"); } };
const cliEn = (P, ...args) => cli("en", P, ...args);
const run = (P, pairs, seen) => RS.runReseat(P.ws, { pageRunner: runner((p) => ({ changes: [], pairs: pairs(p) }), seen || {}) });

t("① 겹침 질문은 칸 다시 보기 호출 한 번에 함께 · 같은 것은 다시 부르지 않음 · 물을 것이 없으면 종전 글 그대로", async () => {
  const P = project("one", null, [OLD_ARC]);
  const inp0 = RS.reseatInput(P.ws, P.repo, {});
  const none = OV.overlapMaterial(P.ws, P.repo, null, inp0.items);
  assert.ok(none.ask === false && RS.buildReseatPrompt(inp0, "ko", none) === RS.buildReseatPrompt(inp0, "ko"), "제안이 없으면 글자 하나 다르지 않음");
  const id = addCand(P, NEW), seen = {};
  const r = await run(P, (p) => [pair(p, NEW, OLD_ARC, "contained")], seen);
  assert.ok(r.st === "ok" && r.pairs.length === 1 && seen.n === 1, JSON.stringify(r));
  assert.ok(seen.prompt.includes("[할 일 1 — 칸]") && seen.prompt.includes("[할 일 2 — 겹침]") && seen.prompt.includes(" approved new overlap-only>> " + OLD_ARC), seen.prompt);
  assert.ok(seen.schema.required.includes("pairs"));
  assert.strictEqual((await run(P, () => [], seen)).st, "seen"); assert.strictEqual(seen.n, 1, "호출 수 그대로");
  const pl = OV.overlapView(P.ws, P.repo).byId.get(id);
  assert.ok(!pl.pending && pl.lines.length === 1 && pl.lines[0].text === OLD_ARC && pl.dest === "archive", JSON.stringify(pl));
});

t("② 겹침 답이 손상되면 겹침만 버림 — 칸 결과는 그대로 · 이 때문에 다시 부르지 않음 · 카드에는 못 본 것으로 남음", async () => {
  const P = project("bad", null, [OLD_ARC]); const id = addCand(P, NEW), seen = {};
  const r = await RS.runReseat(P.ws, { pageRunner: runner((p) => ({ changes: [{ ref: refOf(p, NEW), seat: "judgingMethod", why: "어떤 기준으로 가를지 정한 줄입니다" }], pairs: [{ keep: "r99", other: "r1", rel: "contained", fix: "", why: "" }] }), seen) });
  assert.ok(r.st === "ok" && r.reseated.length === 1 && r.pairsFail === "bad-ref", JSON.stringify(r));
  assert.strictEqual((await run(P, () => [], seen)).st, "seen"); assert.strictEqual(seen.n, 1);
  const pl = OV.overlapView(P.ws, P.repo).byId.get(id);
  assert.ok(pl.pending && pl.failReason && !pl.lines.length, JSON.stringify(pl));
});

t("③ 판독 — 승인된 수칙끼리·이미 본 짝·옛 형식 앞세움·고침 문안 이상=탈락 · 반대되는 말은 늘 제안이 앞", () => {
  const L = (ref, isNew) => ({ ref, t: "line", key: "l:" + ref, text: "수칙 " + ref, isNew }), C = (ref, isNew, old) => ({ ref, t: "cand", key: "c:" + ref, text: "제안 " + ref, isNew, needsRewrite: !!old });
  const items = [L("r1", false), L("r2", true), C("r3", true), C("r4", false), C("r5", true, true)];
  const p = (keep, other, rel, fix) => ({ keep, other, rel, fix: fix || "", why: "같은 상황을 두고 하는 말입니다" });
  const r = OV.parsePairs([p("r1", "r2", "contained"), p("r4", "r1", "contained"), p("r5", "r1", "contained"), p("r3", "r1", "partial", "제안 r3"), p("r2", "r3", "conflict")], items);
  assert.ok(r.ok && r.dropped.map((d) => d.reason).join(",") === "line-line,both-seen,keep-not-approvable,bad-fix", JSON.stringify(r));
  assert.deepStrictEqual(r.pairs.map((x) => [x.keep, x.other, x.rel]), [["c:r3", "l:r2", "conflict"]]);
  assert.strictEqual(OV.parsePairs([p("r3", "r1", "same")], items).ok, false);
});

t("④ 승인 1번 — 새 수칙 올림 + 옛 수칙 빼기·고치기 + 같은 제안 거두기 · 거둔 제안은 수칙서가 바뀌거나 옛 수칙서로 되돌아가도 되살아나지 않음", async () => {
  const P = project("tidy", null, [OLD_ARC, OLD_FIX, "다른 수칙은 그대로 있어야 한다."]);
  const twin = addCand(P, TWIN), id = addCand(P, NEW), FIXED = "화면 글이 영어면 결함으로 본다.";
  await run(P, (p) => [pair(p, NEW, OLD_ARC, "contained"), pair(p, NEW, OLD_FIX, "partial", FIXED), pair(p, NEW, TWIN, "contained")]);
  const pl = OV.overlapView(P.ws, P.repo).byId.get(id);
  const listed = (gen) => BR.computeEnvelopeCandidatesFor(P.ws, { gen }).live.some((c) => c.candidateId === twin); assert.ok(listed(P.H), "정리 전에는 목록에 있음");
  const d = OV.draftWithOverlap(P.ws, P.repo, id, { fp: pl.fp, approvedHash: P.H });
  assert.ok(d.ok && d.adds === 1 && d.removes === 1 && d.replaces === 1 && d.closes === 1 && d.rest === null, JSON.stringify(d));
  assert.deepStrictEqual(arcNow(P), [OLD_ARC, OLD_FIX, "다른 수칙은 그대로 있어야 한다."], "승인 전에는 아무것도 안 바뀜");
  assert.ok(CL.applyEnvelopeTransition(P.ws, P.repo, "ko", null).ok);
  assert.deepStrictEqual(arcNow(P), [FIXED, "다른 수칙은 그대로 있어야 한다.", NEW]);
  const a = statusOf(P, id), b = statusOf(P, twin);
  assert.ok(a.status === "adopted" && a.applied && b.status === "declined" && b.mergedInto === id && !CL.userDeclinedCandidate(CL.readEnvelopeCandidates(P.ws).rows, twin), JSON.stringify([a, b]));
  const row = (lang) => cli(lang, P, "envelope-candidate", "list").split("\n").find((l) => l.startsWith(twin)) || "";
  assert.ok(row("ko").endsWith("승인한 수칙과 겹쳐 함께 거둠 " + id) && row("en").endsWith("cleared together: overlaps the approved rule " + id) && !/[가-힣]/.test(row("en")), row("ko") + row("en"));
  const coreOf = (x) => CL.serializeEnvelopeCore({ schema: "verify-envelope-v1", supportedEnv: ["혼자 쓰는 PC", x], alwaysBlocker: [], outOfScope: [] }), raw = coreOf("윈도우"), old = coreOf("예전 줄");
  CL.appendEnvelopeCandidates(P.ws, [Object.assign({}, CL.readEnvelopeCandidates(P.ws).rows.find((r) => r.candidateId === twin && r.status === "proposed"), { envelopeHash: sha1(old) }), b]); // 옛 수칙서 때의 판단 전 행이 남아 있는 장부
  fs.writeFileSync(path.join(P.repo, CL.ENVELOPE_FILE), raw); CL.setEnvelopeHashAllSlots(P.ws, sha1(raw));
  CL.reconcileMemoryCandidates(P.ws, P.repo, sha1(raw));
  assert.strictEqual(statusOf(P, twin, sha1(raw)), undefined, "합쳐진 제안은 이월하지 않음");
  fs.writeFileSync(path.join(P.repo, CL.ENVELOPE_FILE), old); CL.setEnvelopeHashAllSlots(P.ws, sha1(old)); // 옛 수칙서와 글자까지 같은 내용으로 되돌아감
  CL.reconcileMemoryCandidates(P.ws, P.repo, sha1(old));
  const back = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [twin], approvedHash: sha1(old), target: "archive" });
  assert.ok(statusOf(P, twin, sha1(old)).status === "proposed" && !back.ok && back.error.includes("합쳐져") && !/[가-힣]/.test(back.errorEn), JSON.stringify(back));
  const said = cliEn(P, "envelope-candidate", "draft", twin).split("\n").find((l) => l.startsWith("draft failed")) || ""; assert.ok(said.includes(back.errorEn) && !/[가-힣]/.test(said), said);
  assert.ok(!OV.collect(P.ws, P.repo).cands.some((c) => c.candidateId === twin) && !listed(sha1(old)), "목록에도 다시 안 보임");
});

t("⑤ 취소하면 제안 둘 다 판단 대기로 · 화면이 본 계획 · 승인 창이 연 초안과 달라졌거나 이미 등재된 문안이면 아무것도 바꾸지 않음", async () => {
  const P = project("undo", null, [OLD_ARC]); const twin = addCand(P, TWIN), id = addCand(P, NEW);
  await run(P, (p) => [pair(p, NEW, OLD_ARC, "contained"), pair(p, NEW, TWIN, "contained")]);
  const fp = OV.overlapView(P.ws, P.repo).byId.get(id).fp;
  assert.ok(OV.draftWithOverlap(P.ws, P.repo, id, { fp, approvedHash: P.H }).ok);
  assert.ok(CL.discardEnvelopeProposalRestoring(P.ws).ok);
  assert.ok(statusOf(P, id).status === "proposed" && statusOf(P, twin).status === "proposed" && arcNow(P).length === 1);
  const draft = (x) => { assert.ok(CL.draftEnvelopeRevision(P.ws, P.repo, Object.assign({ addCandidateIds: [id], approvedHash: P.H, target: "archive" }, x)).ok); return CL.readEnvelopeProposal(P.ws, P.repo); };
  const shown = draft({}); const head = cliEn(P, "envelope-proposal", "show").split("\n")[0]; assert.ok(shown.noteEn && head.endsWith(shown.noteEn) && !/[가-힣]/.test(head), head); assert.ok(CL.discardEnvelopeProposalRestoring(P.ws, shown.draftId).ok);
  const other = draft({ closeCandidates: [{ candidateId: twin, into: id }] });
  assert.ok(other.newHash === shown.newHash && other.draftId !== shown.draftId, "수칙서 글은 같고 함께 거둘 제안만 다른 초안");
  assert.strictEqual(CL.applyEnvelopeTransition(P.ws, P.repo, "ko", null, shown.draftId).reason, "draft-changed");
  assert.ok(arcNow(P).length === 1 && CL.discardEnvelopeProposalRestoring(P.ws, other.draftId).ok && statusOf(P, twin).status === "proposed");
  CL.appendEnvelopeCandidates(P.ws, [{ candidateId: twin, envelopeHash: P.H, status: "declined", by: "user", ts: new Date().toISOString() }]);
  const r = OV.draftWithOverlap(P.ws, P.repo, id, { fp, approvedHash: P.H });
  assert.ok(!r.ok && r.changed === true && !/[가-힣]/.test(r.errorEn) && CL.readEnvelopeProposal(P.ws, P.repo).st === "absent", JSON.stringify(r));
  const x = OV.overlapView(P.ws, P.repo).col.lines.find((l) => l.target === "archive");
  const dup = "d".repeat(16); CL.appendEnvelopeCandidates(P.ws, [{ candidateId: dup, envelopeHash: P.H, status: "proposed", kind: "rule-manual", policyVersion: 2, repoKey: P.rk, title: "혼자 쓰는 PC", why: "이미 본문에 있는 문안", ts: new Date().toISOString() }]);
  const rd = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [dup], removeItems: [{ axis: x.axis, index: x.index, itemFp: x.itemFp }], approvedHash: P.H, target: "archive", expectedTargetHash: CL.loadContract(P.ws).archiveHash, requireAdds: true });
  assert.ok(!rd.ok && CL.readEnvelopeProposal(P.ws, P.repo).st === "absent", JSON.stringify(rd));
});

t("⑥ 옛 수칙이 '항상' 목록에 있으면 새 수칙이 그 자리를 이어받고, '관련될 때' 목록에 남은 옛 줄은 두 번째 승인으로", async () => {
  const P = project("two", { alwaysBlocker: [CORE_OLD] }, [OLD_ARC]); const id = addCand(P, NEW);
  await run(P, (p) => [pair(p, NEW, CORE_OLD, "conflict"), pair(p, NEW, OLD_ARC, "contained")]);
  const pl = OV.overlapView(P.ws, P.repo).byId.get(id);
  assert.ok(pl.dest === "core" && pl.inherited && pl.rest === 1, JSON.stringify(pl));
  const d = OV.draftWithOverlap(P.ws, P.repo, id, { fp: pl.fp, approvedHash: P.H });
  assert.ok(d.ok && d.rest && d.rest.target === "archive", JSON.stringify(d));
  assert.ok(CL.applyEnvelopeTransition(P.ws, P.repo, "ko", null).ok);
  assert.deepStrictEqual(CL.readVerifyEnvelope(P.repo).data.alwaysBlocker, [NEW]);
  assert.deepStrictEqual(arcNow(P), [OLD_ARC]);
  const d2 = OV.draftOverlapRest(P.ws, P.repo, d.rest);
  assert.ok(d2.ok && CL.applyEnvelopeTransition(P.ws, P.repo, "ko", null).ok, JSON.stringify(d2));
  assert.deepStrictEqual(arcNow(P), []);
});

t("⑦ 한꺼번에 올리기 — 이미 있는 수칙과 같음·옛 줄 정리 필요·서로 반대=따로 · 같은 말은 온전한 쪽만 올리고 나머지는 거둠", () => {
  const pl = (o) => Object.assign({ covered: [], by: [], lines: [], closes: [] }, o);
  const m = new Map([["a", pl({ covered: [{}] })], ["b", pl({ lines: [{}] })], ["c", pl({ closes: [{ candidateId: "d", rel: "conflict" }] })], ["d", pl({ closes: [{ candidateId: "c", rel: "conflict" }] })], ["e", pl({ closes: [{ candidateId: "f", rel: "contained" }, { candidateId: "g", rel: "contained" }] })], ["f", pl({ by: [{ candidateId: "e" }] })], ["h", pl({})]]);
  const r = OV.overlapBatch(m, ["a", "b", "c", "d", "e", "f", "h"]);
  assert.deepStrictEqual(r.take, ["e", "h"]);
  assert.deepStrictEqual(r.close, [{ candidateId: "f", into: "e", rel: "contained" }, { candidateId: "g", into: "e", rel: "contained" }]);
  const off = OV.overlapBatch(m, ["b", "c", "d", "e", "f"], ["b", "c", "d", "e"]); // 카드에서 '함께 정리'를 끈 제안=저만 올라감
  assert.ok(off.take.join() === "b,c,d,e,f" && !off.close.length && !off.excluded.length, JSON.stringify(off));
  assert.deepStrictEqual(r.excluded.map((x) => x.id + ":" + x.why).sort(), ["a:overlap-covered", "b:overlap-lines", "c:overlap-conflict", "d:overlap-conflict"]);
});

t("⑧ 화면 — 무엇이 빠지고 고쳐지는지 · 함께 정리를 켜면 지문을 보내고 끄면 안 보냄 · 이미 있는 수칙이면 '안 올림'을 앞에", () => {
  const src = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const b = src.indexOf('safe(function(){ var ec=$("envCard");'), e = src.indexOf('safe(function(){ var uc=$("uwCard");', b);
  const mkEl = (tag) => { const o = { tag, children: [], style: {}, attrs: {}, textContent: "", className: "", title: "", appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, insertBefore(c) { this.children.unshift(c); }, addEventListener() {}, querySelectorAll() { return []; }, remove() {} }; Object.defineProperty(o, "innerHTML", { set() { o.children = []; }, get() { return ""; } }); return o; };
  const ec = mkEl("div"), sent = [];
  const card = (id, overlap) => ({ id, kind: "rule-manual", n: 1, title: "제안 " + id[0], status: "proposed", gen: "g", wsKey: "wk", ts: "", why: "까닭", axis: "", overlap: Object.assign({ fp: "f".repeat(40), covered: [], by: [], lines: [], closes: [], inherited: false, rest: 0, pending: false, failReason: "" }, overlap) });
  const env = { label: "x", gen: "g", wsKey: "wk", lang: "ko", gen0: false, cands: [card("a".repeat(16), { lines: [{ action: "drop", rel: "contained", text: OLD_ARC, fix: "", why: "같은 말" }, { action: "fix", rel: "partial", text: OLD_FIX, fix: "고친 글", why: "" }], closes: [{ rel: "contained", text: TWIN, why: "" }] }), card("b".repeat(16), { covered: [{ text: OLD_ARC, why: "이미 담김" }] })] };
  new Function("document", "$", "T", "d", "vscode", "safe", require("./_rf-prelude.js").RFP + "var wbGen='', wbAdds=new Set(), wbRemoves=new Set(), candsMoreOpenWeb=false, signalsOpenWeb=false, rulesOpenWeb=false;\n" + src.slice(b, e))({ createElement: mkEl, createTextNode: (x) => ({ tag: "#text", textContent: String(x), children: [] }) }, (id) => (id === "envCard" ? ec : null), (a) => a, { envelope: env, lang: "ko" }, { postMessage: (m) => sent.push(m) }, (f) => f());
  const all = []; const walk = (x) => { all.push(x); (x.children || []).forEach(walk); }; walk(ec);
  const text = all.map((x) => x.textContent).join(" | ");
  assert.ok(text.includes("승인하면 같은 내용의 옛 수칙이 빠져요: ‘" + OLD_ARC + "’ — 까닭: 같은 말") && text.includes("→ ‘고친 글’") && text.includes("승인하면 같은 내용의 제안이 함께 정리돼요: ‘" + TWIN), text);
  const btns = all.filter((x) => x.tag === "button"), ap = btns.find((x) => x.textContent === "승인"), ck = all.find((x) => x.attrs && x.attrs["data-overlap-ck"]);
  ap.onclick(); ck.checked = false; ck.onchange(); ap.onclick();
  assert.deepStrictEqual(sent.map((m) => m.overlapFp || ""), ["f".repeat(40), ""]);
  const pick = all.find((x) => x.attrs && x.attrs["data-cand-ck"] === "a".repeat(16)); pick.checked = true; pick.onchange(); btns.find((x) => x.attrs["data-label"] === "선택한 것 올리기").onclick();
  assert.deepStrictEqual(sent.pop().overlapOff, ["a".repeat(16)], "한꺼번에 올릴 때도 끈 선택을 보낸다");
  const order = btns.map((x) => x.textContent);
  assert.ok(order.indexOf("안 올림(이미 있는 수칙과 같음)") > 0 && order.indexOf("안 올림(이미 있는 수칙과 같음)") < order.indexOf("그래도 승인") && order.includes("이미 있는 수칙과 같은 제안 1건 안 올림"), order.join(" / "));
});

(async () => {
  let fail = 0;
  for (const [name, fn] of queue) { try { await fn(); console.log("  ✅ " + name); } catch (e) { fail++; console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 5).join("\n     ") : e)); } }
  console.log(`결과: ${queue.length - fail}/${queue.length} 통과`);
  process.exit(fail ? 1 : 0);
})();
