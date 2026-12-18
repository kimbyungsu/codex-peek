"use strict";
/*
 * [RULEBOOK-SEATS 묶음 가·나 — 2026-11-21] 수칙서 넷째 칸 '판정 방법'(judgingMethod · jm-N) · 공용 이름표 · 들어오는 길.
 * 설계 docs/RULEBOOK-SEATS-2026-11-21.md 3-1~3-5·3-8. 격리: 임시 CODEX_BRIDGE_HOME (실제 담당 호출 없음 — 분류 담당은 가짜 실행기).
 */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "seats-home-"));
process.env.CODEX_BRIDGE_HOME = HOME;
const ROOT = path.join(__dirname, "..");
const CL = require("../bridge/contract-lib.js");
const CB = require("../bridge/codex-bridge.js");
const CF = require("../bridge/classify.js");
const UW = require("../bridge/user-words.js");
const RF = require("../bridge/rules-flow.js");
const BRIDGE = path.join(ROOT, "bridge", "codex-bridge.js");
const NL = String.fromCharCode(10);
const sha1 = (s) => crypto.createHash("sha1").update(String(s)).digest("hex");
const mk = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
let n = 0, fail = 0;
const queue = [];
const t = (name, fn) => queue.push([name, fn]);

const JM_LONG = "보내는 시각, 자동 음질처럼 실행 환경을 타는 기능은 바이트 단위로 이전 엔진과 맞지 않아도 결함이 아니다. 상태 변화의 순서, 정한 허용 범위, 실제 지연값으로 판정한다.";
const OOS_LONG = "외부 서버와 연동하는 기능의 오류는 이번 프로젝트 단계에서 다루지 않으므로 결함으로 보지 않는다 — 긴 설명 덧붙임";
function project(tag, env) {
  const ws = mk("seats-ws-" + tag + "-"), repo = mk("seats-repo-" + tag + "-");
  assert.ok(CL.updateContractPatch(ws, "ko", { scoutRepo: repo }, { tries: 3 }).ok);
  assert.ok(CL.updateContractPatch(ws, "en", { scoutRepo: repo }, { tries: 3 }).ok);
  let H = null;
  if (env) { const raw = CL.serializeEnvelopeCore(env); fs.writeFileSync(path.join(repo, CL.ENVELOPE_FILE), raw); H = sha1(raw); CL.setEnvelopeHashAllSlots(ws, H); }
  return { ws, repo, rk: CL.repoKeyOf(repo), H };
}
const ENV4 = { schema: "verify-envelope-v1", supportedEnv: ["혼자 쓰는 로컬 PC"], alwaysBlocker: ["a1"], outOfScope: [OOS_LONG, "네트워크가 끊긴 상태"], judgingMethod: [JM_LONG, "합격 여부는 AAD와 같은 방법으로 함께 재서 판정한다"] };

t("[1] 선택 칸 판독 — 옛 수칙서(키 없음)=빈 칸·지문 그대로 · 형식 오류=손상 · 빈 코어·0세대 지문에는 키 없음", () => {
  const P = project("old", { schema: "verify-envelope-v1", supportedEnv: ["s"], alwaysBlocker: [], outOfScope: ["o"] });
  const ev = CL.readVerifyEnvelope(P.repo);
  assert.strictEqual(ev.st, "ok");
  assert.deepStrictEqual(ev.data.judgingMethod, []);
  assert.strictEqual(ev.sha1, P.H, "파일이 그대로면 승인 지문 그대로");
  for (const bad of [{ judgingMethod: "x" }, { judgingMethod: [""] }, { judgingMethod: [3] }]) {
    const R = project("bad", Object.assign({ schema: "verify-envelope-v1", supportedEnv: [], alwaysBlocker: [], outOfScope: [] }, bad));
    assert.strictEqual(CL.readVerifyEnvelope(R.repo).st, "corrupt", JSON.stringify(bad));
  }
  assert.ok(!("judgingMethod" in CL.emptyEnvelopeCore()), "빈 코어=세 칸(0세대 지문 불변)");
  assert.strictEqual(CL.GEN0_HASH, sha1(CL.serializeEnvelopeCore({ schema: "verify-envelope-v1", supportedEnv: [], alwaysBlocker: [], outOfScope: [] })));
  assert.deepStrictEqual(CL.ENVELOPE_AXES, ["supportedEnv", "alwaysBlocker", "outOfScope", "judgingMethod"]);
  assert.strictEqual(CL.ENVELOPE_ID_PREFIX.judgingMethod, "jm");
});

t("[2] 제안 검사 — 선택 칸 부재 허용 · 번역/예시만 있는 것=거부 · 형식 오류=거부", () => {
  const V = CL.envelopeTargetDef("core").validInner;
  const base = { schema: "verify-envelope-v1", supportedEnv: [], alwaysBlocker: [], outOfScope: [] };
  assert.strictEqual(V(base), true);
  assert.strictEqual(V(Object.assign({}, base, { judgingMethod: ["x"] })), true);
  assert.strictEqual(V(Object.assign({}, base, { judgingMethodEn: ["x"] })), false, "칸 없이 번역만");
  assert.strictEqual(V(Object.assign({}, base, { judgingMethod: [""] })), false);
  assert.strictEqual(V(Object.assign({}, base, { judgingMethod: ["x"], judgingMethodEn: ["a", "b"] })), false, "번역 길이 불일치");
  const noOos = Object.assign({}, base); delete noOos.outOfScope;
  assert.strictEqual(V(noOos), false, "세 칸은 여전히 필수");
});

t("[3] 검증 담당 주입 — 공용 이름표 머리 · 판정 방법 전문(60자 자르기 없음) · 결함 아님 긴 줄=60자+파일 참조 · 빈 판정 방법 칸=머리 없음", () => {
  const P = project("inj", ENV4);
  const ko = CL.envelopeInjectionFor(P.repo, P.H, "ko");
  assert.strictEqual(ko.st, "ok");
  assert.ok(ko.text.includes("· " + CL.rulebookSeatName("judgingMethod", "ko") + " (jm-n) — " + CL.rulebookSeatEffect("judgingMethod", "ko") + ":"), ko.text);
  assert.ok(ko.text.includes("> jm-1: " + JM_LONG), "판정 방법 전문");
  assert.ok(ko.text.includes("> jm-2: 합격 여부는"), ko.text);
  assert.ok(ko.text.includes("> oos-1: " + OOS_LONG.slice(0, 60) + "…") && ko.text.includes(" — 본문: "), "결함 아님 긴 줄=60자+참조");
  for (const ax of ["supportedEnv", "alwaysBlocker", "outOfScope"]) assert.ok(ko.text.includes("· " + CL.rulebookSeatName(ax, "ko") + " (" + CL.ENVELOPE_ID_PREFIX[ax] + "-n) — "), ax);
  assert.deepStrictEqual(ko.axes, { supportedEnv: 1, alwaysBlocker: 1, outOfScope: 2, judgingMethod: 2 });
  const en = CL.envelopeInjectionFor(P.repo, P.H, "en");
  assert.ok(en.text.includes("· Judging method (jm-n) — "), en.text);
  const Q = project("inj0", { schema: "verify-envelope-v1", supportedEnv: ["s"], alwaysBlocker: [], outOfScope: [] });
  const k0 = CL.envelopeInjectionFor(Q.repo, Q.H, "ko");
  assert.ok(!k0.text.includes("(jm-n)") && k0.axes.judgingMethod === 0, "빈 선택 칸=머리 없음");
  assert.ok(k0.text.includes("· " + CL.rulebookSeatName("outOfScope", "ko") + " (oos-n) — "), "빈 필수 칸은 머리 유지(종전)");
});

t("[4] 판정 방법 규칙 문장 — 줄 없으면 없음 · 뜻은 두 프로필 공통 · 기계 표기는 핵심만 · 핵심 한정 문구와 합쳐 예산 안", () => {
  assert.strictEqual(CL.envelopeJmQualifier("ko", "core", 0), "");
  assert.strictEqual(CL.envelopeJmQualifier("ko", "integrity", 0), "");
  for (const lg of ["ko", "en"]) {
    const core = CL.envelopeJmQualifier(lg, "core", 2), integ = CL.envelopeJmQualifier(lg, "integrity", 2);
    assert.ok(core.includes("jmId") && core.includes("supported"), lg + " core: " + core);
    assert.ok(!integ.includes("jmId") && integ.length > 0, lg + " integrity: " + integ);
    assert.ok(core.startsWith(integ), "핵심=공통 뜻+기계 표기");
    const total = CL.envelopeCoreQualifier(lg).length + 1 + core.length;
    assert.ok(total <= CL.FIXED_PROSE_CAPS.baseQual[lg], lg + " " + total + " ≤ " + CL.FIXED_PROSE_CAPS.baseQual[lg]);
  }
  const src = fs.readFileSync(BRIDGE, "utf8");
  assert.ok(src.includes("envelopeJmQualifier(lang, profile, evi.axes ? evi.axes.judgingMethod : 0)"), "검증 요청 조립에 결선");
});

t("[5] 구현 담당 짧은 목록 — 판정 방법 전문 · 결함 아님 60자 · 공용 이름", () => {
  const P = project("impl", ENV4);
  const ep = CL.implementerEnvelopeInjectParts(P.ws, CL.loadContract(P.ws, "ko"), "ko", "", "");
  assert.ok(ep.scope.includes("> jm-1: " + JM_LONG), ep.scope);
  assert.ok(ep.scope.includes("[수칙 인지 — " + CL.rulebookSeatName("judgingMethod", "ko") + " 전문"), ep.scope);
  assert.ok(ep.scope.includes("> oos-1: " + OOS_LONG.slice(0, 60) + "…"));
  assert.ok(ep.scope.includes("[수칙 인지 — " + CL.rulebookSeatName("supportedEnv", "ko") + " 짧은 목록"));
  assert.ok(!ep.ab.includes("jm-1"), "매 턴 ab 경로에는 없음");
});

t("[6] 지적 판독 — jmId 형식 유효만 보존", () => {
  const blk = ["[지적 목록 v2]", JSON.stringify({ tag: "blocker", title: "가", jmId: "jm-2", supported: true, origin: "baseline" }), JSON.stringify({ tag: "blocker", title: "나", jmId: "jm-0", origin: "baseline" }), JSON.stringify({ tag: "blocker", title: "다", jmId: "oos-1", origin: "baseline" }), "[지적 목록 끝]", "", "검증: 실패"].join(NL);
  const p = CL.parseFindingsBlock(blk);
  assert.ok(p.ok, JSON.stringify(p));
  assert.strictEqual(p.findings[0].jmId, "jm-2");
  assert.strictEqual(p.findings[1].jmId, undefined);
  assert.strictEqual(p.findings[2].jmId, undefined);
});

t("[7] 입장 심사 — 면제는 supported:true 명시만 · 부재=효과 없음 · false=강등 · 무효 번호 · 세대 없음 · 되받아친 계보는 2b 가 먼저", () => {
  const J = (fs9, roundType, rebutted, jm) => CL.judgeAdmission(fs9, roundType || "confirm", new Set(), 2, 1, rebutted || new Map(), jm === undefined ? 2 : jm);
  const a = J([{ tag: "blocker", title: "기준 위반", jmId: "jm-1", supported: true, origin: "baseline" }]);
  assert.strictEqual(a.keptBlockers, 1); assert.strictEqual(a.items[0].receiptKey, "jm-exempt");
  assert.ok(a.receipts.some((r) => r.key === "jm-exempt" && r.detail === "jm-1"));
  const b = J([{ tag: "blocker", title: "방향 미기재", jmId: "jm-1", origin: "baseline" }]);
  assert.ok(b.items[0].receiptKey === undefined && !b.receipts.some((r) => r.key === "jm-exempt" || r.key === "out-of-criterion") && b.keptBlockers === 1, "supported 부재=jm 효과 없음(면제도 강등도 아님 · 늦은 지적 강등 폐지 뒤로 막음 그대로 — D-2026-12-18-no-late-demotion)");
  const c = J([{ tag: "blocker", title: "빼기로 한 기준만", jmId: "jm-2", supported: false, origin: "baseline" }], "discovery");
  assert.strictEqual(c.items[0].demotedTo, "백로그"); assert.strictEqual(c.items[0].receiptKey, "out-of-criterion");
  const d = J([{ tag: "blocker", title: "무효 번호", jmId: "jm-9", supported: true, origin: "baseline" }], "discovery");
  assert.ok(d.receipts.some((r) => r.key === "jm-invalid") && d.keptBlockers === 1 && d.items[0].receiptKey !== "jm-exempt");
  const e = J([{ tag: "blocker", title: "세대 없음", jmId: "jm-1", supported: false, origin: "baseline" }], "discovery", null, null);
  assert.strictEqual(e.demotedBlockers, 0, "jmCount=null → jm 규칙 미발동");
  const rb = new Map([["f-aaaaaaaa", { oosId: "jm-1", restores: 0, titleNorm: CL.normBacklogTitle("되받아친 지적") }]]);
  const f = J([{ tag: "blocker", title: "되받아친 지적", jmId: "jm-1", supported: true, origin: "baseline", prevId: "f-aaaaaaaa" }], "discovery", rb);
  assert.strictEqual(f.items[0].receiptKey, "contest-unproven", "반증 없는 재소환은 jm 면제보다 먼저 강등");
  const g = J([{ tag: "blocker", title: "되받아친 지적", jmId: "jm-1", supported: true, origin: "boundary-contest", prevId: "f-aaaaaaaa", contest: "범위 안에서도 상태 변화 순서가 실제로 어긋나는 경로가 있다" }], "discovery", rb);
  assert.strictEqual(g.items[0].receiptKey, "contest-restored");
  const rare = new Map([["f-aaaaaaaa", { oosId: "rare", restores: 0, titleNorm: CL.normBacklogTitle("되받아친 지적") }]]); // [D-2026-12-15-core-finish-first] 드문 가정으로 닫은 것만 예외
  const k = J([{ tag: "blocker", title: "되받아친 지적", jmId: "jm-1", supported: true, origin: "baseline", prevId: "f-aaaaaaaa" }], "discovery", rare);
  assert.strictEqual(k.items[0].receiptKey, "jm-exempt", "드문 가정으로 닫은 지적도 승인한 판정 방법 위반이면 blocker 로 남는다");
  const h = J([{ tag: "blocker", title: "ab 와 jm", abId: "ab-1", jmId: "jm-2", supported: false, origin: "baseline" }], "discovery");
  assert.strictEqual(h.items[0].receiptKey, "ab-exempt", "ab 면제(규칙 0)가 먼저 — 종전 순서");
});

t("[8] 처분 유효성 — jm 되받아침도 대응 닫힘 행이 있어야 판단됨", () => {
  const C = "camp-x";
  const rec = { type: "disposition", campaignId: C, findingId: "f-bbbbbbbb", choice: "rebut", jmId: "jm-1", asOfRound: 9 };
  assert.strictEqual(CL.dispositionValid([rec], C, rec), false, "닫힘 행 없음");
  assert.strictEqual(CL.dispositionValid([{ type: "close", campaignId: C, findingId: "f-bbbbbbbb", closeReason: "implementer-oos", jmId: "jm-2" }, rec], C, rec), false, "다른 번호");
  assert.strictEqual(CL.dispositionValid([{ type: "close", campaignId: C, findingId: "f-bbbbbbbb", closeReason: "implementer-oos", jmId: "jm-1" }, rec], C, rec), true);
});

// ── 판정 도착·되받아침 명령(실행 — 격리 장부) ──
const runCli = (ws, args) => cp.spawnSync(process.execPath, [BRIDGE, ...args], { encoding: "utf8", env: Object.assign({}, process.env, { CODEX_BRIDGE_HOME: HOME, CLAUDE_PROJECT_DIR: ws }), cwd: ws });
const ASK_JOBS = path.join(CL.BRIDGE_DIR, "ask-jobs");
const writeJob = (askId, ws, k) => { fs.mkdirSync(ASK_JOBS, { recursive: true }); fs.writeFileSync(path.join(ASK_JOBS, askId + ".json"), JSON.stringify({ schema: "ask-job-v1", id: askId, state: "done", workspace: ws, createdAt: new Date(Date.UTC(2026, 10, 21, 0, 0, k)).toISOString() })); };
const JMF = [{ id: "jm-1", title: JM_LONG.slice(0, 60) }, { id: "jm-2", title: "합격 여부는 AAD와 같은 방법으로 함께 재서 판정한다" }];
t("[9] 동결·판정 도착·되받아침 — jm 목록 동결/판독 · 빼기로 한 기준=강등+기록 행 jmId · 재료 줄 · --list-oos · rebut --oos jm-n(무효 거부·처분·닫힘) · 재소환 반증", () => {
  const P = project("e2e", ENV4);
  const CAMP = "no-campaign";
  let k = 0;
  const freeze = (askId) => { process.env.CODEX_BRIDGE_ASK_JOB_ID = askId; writeJob(askId, P.ws, ++k); assert.strictEqual(CL.writeEnvelopeFreeze(P.ws, P.H, askId, { oos: [{ id: "oos-1", title: "x" }, { id: "oos-2", title: "y" }], jm: JMF }), true); };
  const verdict = (askId, findings) => CB.machineFindingsLayer(["본문", "[지적 목록 v2]", ...findings.map((f) => JSON.stringify(f)), "[지적 목록 끝]", "", "검증: 실패"].join(NL), P.ws, "ko", "core", "claude-codex", askId);
  freeze("ask-s1");
  assert.deepStrictEqual(CL.readFrozenEnvelopeRec(P.ws).jm, JMF);
  const r1 = verdict("ask-s1", [{ tag: "blocker", title: "바이트가 다르다", jmId: "jm-1", supported: false, origin: "baseline" }, { tag: "blocker", title: "상태 변화 순서가 어긋난다", jmId: "jm-1", supported: true, origin: "baseline" }]);
  assert.ok(r1.notice.includes("판정 방법의 빼기로 한 기준만 근거") && r1.notice.includes("판정 방법 기준 위반"), r1.notice);
  const line = r1.notice.split(NL).find((l) => l.startsWith("[되받아침 재료 — 판정 방법 칸"));
  assert.ok(line && line.includes("jm-1") && line.includes("jm-2") && line.length <= 200, r1.notice);
  const rows = CL.readFindingsLedger(P.ws);
  const dem = rows.find((r) => r.type === "finding" && r.titleNorm === CL.normBacklogTitle("바이트가 다르다"));
  assert.ok(dem && dem.demoted === true && dem.jmId === "jm-1" && dem.oosId === "", JSON.stringify(dem));
  const kept = rows.find((r) => r.type === "finding" && r.titleNorm === CL.normBacklogTitle("상태 변화 순서가 어긋난다"));
  assert.ok(kept && kept.demoted === false && kept.jmId === "jm-1", JSON.stringify(kept));
  const ls = runCli(P.ws, ["finding-judge", "--list-oos"]);
  assert.strictEqual(ls.status, 0, ls.stdout + ls.stderr);
  assert.ok(ls.stdout.includes("판정 방법 칸 2건") && ls.stdout.includes("jm-2  합격 여부는"), ls.stdout);
  const X = kept.findingId;
  const bad = runCli(P.ws, ["finding-judge", X, "rebut", "--oos", "jm-9", "--note", "동결된 판정 방법에 없는 번호로 되받아침", "--campaign", CAMP]);
  assert.notStrictEqual(bad.status, 0, bad.stdout + bad.stderr);
  const ok = runCli(P.ws, ["finding-judge", X, "rebut", "--oos", "jm-1", "--note", "이 지적은 바이트 일치만 근거 — 판정 방법 jm-1 의 빼기로 한 기준", "--campaign", CAMP]);
  assert.strictEqual(ok.status, 0, ok.stdout + ok.stderr);
  const rows2 = CL.readFindingsLedger(P.ws);
  const disp = rows2.find((r) => r.type === "disposition" && r.findingId === X);
  const close = rows2.find((r) => r.type === "close" && r.findingId === X && r.closeReason === "implementer-oos");
  assert.ok(disp && disp.jmId === "jm-1" && !disp.oosId && close && close.jmId === "jm-1" && !close.oosId, JSON.stringify([disp, close]));
  assert.strictEqual(CL.dispositionValid(rows2, CAMP, disp), true);
  assert.deepStrictEqual(CB.implementerRebuttalsFor(P.ws, CAMP, P.H).map((r) => [r.findingId, r.oosId]), [[X, "jm-1"]]);
  freeze("ask-s2");
  const r2 = verdict("ask-s2", [{ tag: "blocker", title: "상태 변화 순서가 어긋난다", jmId: "jm-1", supported: true, origin: "baseline", id: X }]);
  assert.ok(r2.notice.includes("반증(contest 20~300자) 없음"), "반증 없는 재소환=강등 " + r2.notice);
  delete process.env.CODEX_BRIDGE_ASK_JOB_ID;
});

// ── 들어오는 길(묶음 나) ──
let seq = 0;
function say(P, text) {
  const anc = CL.turnAnchorOf("seat-s", new Date(Date.UTC(2026, 10, 21, 0, 0, ++seq)).toISOString());
  const s = CL.writeConstraintTurnSnapshot(P.ws, anc, text);
  assert.ok(s.ok);
  assert.ok(UW.enqueuePrompt(P.ws, { anchor: anc, sourceHash: s.sourceHash, sessionId: "seat-s", repoKey: P.rk, provider: "claude" }).ok);
}
function turnNow(P, text) {
  const anc = CL.turnAnchorOf("seat-now", new Date(Date.UTC(2026, 10, 21, 1, 0, ++seq)).toISOString());
  const s = CL.writeConstraintTurnSnapshot(P.ws, anc, text || "다음 단계 진행해 주세요");
  return { ok: true, provider: "claude", sessionId: "seat-now", turnAnchor: anc, sourceHash: s.sourceHash, repoKey: P.rk };
}
const fakeRunner = (answer) => ({ prompt }) => ({ promise: Promise.resolve({ ok: true, output: JSON.stringify(typeof answer === "function" ? answer(prompt) : answer) }), cancel() {} });
const refOf = (prompt, text) => { const from = prompt.indexOf("<<u1 "); const i = prompt.indexOf(text, from); const head = prompt.lastIndexOf("<<u", i); return prompt.slice(head + 2, prompt.indexOf(" ", head)); };

t("[10] 분류 담당 — 칸 목록·정의·출력 형식에 판정 방법 · 실행 결과 seat=judgingMethod 수용 · 넘기는 안내의 이름·--axis 목록", async () => {
  assert.ok(CF.RULEBOOK_SEATS.includes("judgingMethod"));
  const P = project("cls", { schema: "verify-envelope-v1", supportedEnv: [], alwaysBlocker: [], outOfScope: [] });
  const Q = "타이밍 기능은 바이트 단위 일치가 아니라 상태 전이와 실제 지연값을 검증해야 한다";
  say(P, Q);
  let seenPrompt = "";
  const r = await CF.runClassify(P.ws, { pageRunner: fakeRunner((p) => { seenPrompt = p; return { results: [{ ref: refOf(p, Q), kind: "boundary", seat: "judgingMethod", quote: Q, why: "어떤 기준으로 판정할지 정한 말", bounds: "바이트 차이만으로는 결함 아님 · 상태 전이·지연값이 어긋나면 결함" }] }; }) });
  assert.ok(r.st === "ok" && r.resultIds.length === 1, JSON.stringify(r));
  assert.ok(seenPrompt.includes("judgingMethod(그 기능을 무엇으로 합격·실패로 가르는지") && seenPrompt.includes("supportedEnv|alwaysBlocker|outOfScope|judgingMethod"), "칸 정의·출력 형식");
  const res = CF.readClassifyResults(P.ws).latest.get(r.resultIds[0]);
  assert.strictEqual(res.seat, "judgingMethod");
  const sch = CF.classifySchema({ items: [], refs: {} });
  assert.ok(sch.properties.results.items.properties.seat.enum.includes("judgingMethod"));
  const blk = CF.deliveryBlock([res], "ko");
  assert.ok(blk.includes("판정 방법(judgingMethod)") && blk.includes("--axis supportedEnv|alwaysBlocker|outOfScope|judgingMethod"), blk);
});

t("[11] 후보 길 — constraint add --axis judgingMethod · 목적지 본문 고정 · 서고 거부 · 판정 방법 키 없는 옛 수칙서에 초안 추가", () => {
  const P = project("cand", { schema: "verify-envelope-v1", supportedEnv: [], alwaysBlocker: [], outOfScope: [] });
  const Q = "보내는 시각과 자동 음질은 바이트 일치가 아니라 상태 변화 순서와 실제 지연값으로 판정한다";
  const RB = { rule: Q, bounds: "바이트 차이만으로는 결함 아님 · 상태 변화 순서가 어긋나면 결함", requireRule: true };
  const add = CL.constraintAdd(P.ws, Q, "판정 기준 지속 결정", "", turnNow(P, "기억해: " + Q), Object.assign({ axis: "judgingMethod" }, RB));
  assert.ok(add.ok, JSON.stringify(add));
  const id = add.candidateId;
  assert.strictEqual(CL.effectiveCandidateAxis(CL.readEnvelopeCandidates(P.ws).rows, id), "judgingMethod");
  assert.strictEqual(CL.candidateSingleDest({ kind: "user-constraint", axis: "judgingMethod" }), "core");
  const bad = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [id], removeItems: [], approvedHash: P.H, target: "archive" });
  assert.ok(!bad.ok && bad.error.includes("'판정 방법' 칸이라 수칙서 본문"), JSON.stringify(bad));
  const d = CL.draftEnvelopeRevision(P.ws, P.repo, { addCandidateIds: [id], removeItems: [], approvedHash: P.H, target: "core" });
  assert.ok(d.ok, JSON.stringify(d));
  const prop = JSON.parse(CL.readEnvelopeProposal(P.ws, P.repo).proposalText);
  assert.deepStrictEqual(prop.judgingMethod, [Q]);
  assert.ok(CL.envelopeTargetDef("core").validInner(prop), "초안=제안 검사 통과");
  CL.discardEnvelopeProposal(P.ws);
  assert.strictEqual(CL.constraintAdd(P.ws, Q + " 다시", "x", "", turnNow(P, "기억해: " + Q + " 다시"), { axis: "judgingMethodX" }).reason, "axis-invalid");
});

t("[12] 수칙 흐름 수 세기 · 정리 담당 칸 목록 공용", () => {
  const f = RF.coreFlow({ st: "ok", data: { supportedEnv: ["a"], alwaysBlocker: [], outOfScope: ["b"], judgingMethod: ["c", "d"] } }, { st: "ok", text: "xyz" });
  assert.deepStrictEqual(f.count, { supportedEnv: 1, alwaysBlocker: 0, outOfScope: 1, judgingMethod: 2, total: 4 });
  const cu = fs.readFileSync(path.join(ROOT, "bridge", "curation.js"), "utf8");
  assert.ok(cu.includes("const ENVELOPE_AXES = CL.ENVELOPE_AXES;") && cu.includes("supportedEnv|alwaysBlocker|outOfScope|judgingMethod"), "정리 담당=공용 칸 목록");
  assert.ok(fs.readFileSync(path.join(ROOT, "bridge", "classify.js"), "utf8").includes("const RULEBOOK_SEATS = CL.ENVELOPE_AXES.slice();"));
});

t("[13] 명령줄 초안(envelope-candidate draft) — 판정 방법 후보=본문 초안(대시보드 [승인]과 같은 목적지 함수)", () => {
  const P = project("cli", { schema: "verify-envelope-v1", supportedEnv: [], alwaysBlocker: [], outOfScope: [] });
  const Q = "자동 음질은 바이트 일치가 아니라 상태 변화 순서와 실제 지연값으로 판정한다는 기준";
  const add = CL.constraintAdd(P.ws, Q, "판정 기준 지속 결정", "", turnNow(P, "기억해: " + Q), { axis: "judgingMethod", rule: Q, bounds: "바이트 차이만으로는 결함 아님 · 상태 변화 순서가 어긋나면 결함", requireRule: true });
  assert.ok(add.ok, JSON.stringify(add));
  const r = cp.spawnSync(process.execPath, [BRIDGE, "envelope-candidate", "draft", add.candidateId], { encoding: "utf8", cwd: P.ws, env: Object.assign({}, process.env, { CODEX_BRIDGE_HOME: HOME, CLAUDE_PROJECT_DIR: P.ws }) });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepStrictEqual(JSON.parse(CL.readEnvelopeProposal(P.ws, P.repo).proposalText).judgingMethod, [Q]);
  CL.discardEnvelopeProposal(P.ws);
});

t("[14] 영어 되받아침 재료 줄 — 판정 방법 12칸 번호 전량이 200자 안(뒤 번호 절단 없음)", () => {
  const jm12 = Array.from({ length: 12 }, (_, i) => "판정 방법 줄 " + (i + 1) + " — 제목이 길어서 서른 자 상한을 넘기는 설명 문장");
  const P = project("tail", Object.assign({}, ENV4, { judgingMethod: jm12 }));
  const JF = jm12.map((x, i) => ({ id: "jm-" + (i + 1), title: x.slice(0, 60) }));
  let k = 50;
  for (const lg of ["ko", "en"]) {
    const askId = "ask-tail-" + lg;
    process.env.CODEX_BRIDGE_ASK_JOB_ID = askId; writeJob(askId, P.ws, ++k);
    assert.strictEqual(CL.writeEnvelopeFreeze(P.ws, P.H, askId, { oos: [{ id: "oos-1", title: "x" }], jm: JF }), true);
    const r = CB.machineFindingsLayer(["본문", "[지적 목록 v2]", JSON.stringify({ tag: "blocker", title: "열두 칸 " + lg, origin: "baseline" }), "[지적 목록 끝]", "", lg === "en" ? "Verdict: fail" : "검증: 실패"].join(NL), P.ws, lg, "core", "claude-codex", askId);
    const line = r.notice.split(NL).find((l) => l.startsWith(lg === "en" ? "[rebuttal material — judging-method" : "[되받아침 재료 — 판정 방법"));
    assert.ok(line && line.length <= 200 && line.includes("jm-12") && !line.endsWith("…"), lg + ": " + line);
  }
  delete process.env.CODEX_BRIDGE_ASK_JOB_ID;
});

t("[15] 머리 예산 — 네 칸 꽉 찬 수칙서 · 긴 프로젝트 경로(약 245자)에서도 주입문이 경계 예산 안", () => {
  let base = path.join(os.tmpdir(), "seats-long-");
  while (base.length < 230) base = path.join(base, "긴경로-디렉터리-이름-" + base.length);
  fs.mkdirSync(base, { recursive: true });
  const repo = fs.mkdtempSync(base + path.sep);
  const long = "가".repeat(200);
  const o = { schema: "verify-envelope-v1" }; for (const ax of CL.ENVELOPE_AXES) o[ax] = Array.from({ length: 12 }, () => long);
  const raw = CL.serializeEnvelopeCore(o); fs.writeFileSync(path.join(repo, CL.ENVELOPE_FILE), raw);
  for (const lg of ["ko", "en"]) { const r = CL.envelopeInjectionFor(repo, sha1(raw), lg); assert.ok(r.text.length <= CL.HEAD_BUDGET.envelope, lg + " " + r.text.length + " ≤ " + CL.HEAD_BUDGET.envelope + " (경로 " + repo.length + "자)"); }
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
