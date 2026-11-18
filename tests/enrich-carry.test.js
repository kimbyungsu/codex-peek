/*
 * 자동 보강 묶음 2(2026-10-26 · docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §3): 칸이 모자라 못 보낸 바뀐 파일의 '미처리' 선기록·이어서 처리·
 * '보냄' 확정(완료 직전)·이미 보낸 그대로의 내용 재전송 금지·공정 순서·결정적 정리·표시.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "ecr_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const EP = require("../bridge/enrich-providers.js");
const PM = MR.PM;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
const put = (root, rel, body) => { const f = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const git = (cwd, ...args) => spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", windowsHide: true });
const gitOk = git(os.tmpdir(), "--version").status === 0;
const base = (ws, over) => ({ ws, slot: "ko", mode: "self", readiness: READY, adapters: {}, trigger: "test", ...over });
const EMPTY = { ok: true, result: { schema: "enrich-result-v1", items: [] } };

function setup(tag, opts) {
  const o = opts || {};
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "ecr_" + tag + "_"));
  put(ws, "src/a.js", "// a\nexport const A = 1;\n");
  for (const [rel, body] of Object.entries(o.preFiles || {})) put(ws, rel, body);
  if (o.git) { git(ws, "init", "-q"); git(ws, "add", "-A"); git(ws, "commit", "-q", "-m", "init"); }
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on", mapExcerpt: { files: o.files || 2, charsPerFile: 500 } }));
  MB.grantConsent(ws, "test");
  const r = MR.initTopologyForBootstrap(ws);
  if (r.st !== "created") throw new Error("init 실패: " + r.st);
  if (MB.ensureQueue(ws, PM) !== true) throw new Error("queue");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  return ws;
}
// 담당 흉내: 호출마다 실제로 보낸 발췌 파일(요청문과 같은 선정)을 기록
function recorder(answer) {
  const rec = { calls: 0, sent: [] };
  rec.fn = (ctx) => { rec.calls++; rec.sent.push(EP.excerptFilesFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel)); return typeof answer === "function" ? answer(ctx) : (answer || EMPTY); };
  return rec;
}
const mapIdOf = (ws) => MR.readTopoExFor(ws).topo.mapId;
const carryOf = (ws) => { const r = ME.readEnrichCarry(ws); return r.st === "ok" ? r.data : null; };

console.log("[1] 칸 2개·코드 5개 — 미처리 선기록·이어서 처리·이미 보강됨 수렴");
{
  const ws = setup("drain");
  for (let i = 1; i <= 5; i++) put(ws, "src/f" + i + ".js", "export const F" + i + " = " + i + ";\n");
  const rec = recorder();
  const r1 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const c1 = carryOf(ws);
  ok(r1.outcome === "settled" && rec.calls === 1 && rec.sent[0].length === 2, "1회차: 2개만 보냄(칸 2): " + JSON.stringify(rec.sent[0]));
  ok(c1 && Object.keys(c1.pending).length === 3 && Object.keys(c1.processed).length === 2, "1회차 뒤 미처리 3·보냄 2: " + JSON.stringify(c1 && { p: Object.keys(c1.pending), d: Object.keys(c1.processed) }));
  ok(c1 && Object.values(c1.pending).every((e) => e.rounds === 1), "남은 미처리의 밀린 회차=1");
  ok(ME.carryViewFor(ws, mapIdOf(ws)).pending === 3, "표시용 보기: 미처리 3");
  const r2 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(r2.outcome === "settled" && rec.calls === 2 && rec.sent[1].length === 2, "2회차: 입력 지문이 같아도 미처리가 남아 이어서 호출: " + JSON.stringify(r2));
  const r3 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(r3.outcome === "settled" && rec.calls === 3 && rec.sent[2].length === 1, "3회차: 남은 1개");
  const r4 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(r4.reason === "already-enriched" && rec.calls === 3, "4회차: 미처리 0 → 이미 보강됨(호출 0): " + JSON.stringify(r4));
  const all = rec.sent.flat();
  ok(all.length === 5 && new Set(all).size === 5, "5개를 정확히 한 번씩 보냄(중복 0): " + JSON.stringify(all));
  ok(ME.carryViewFor(ws, mapIdOf(ws)).pending === 0, "표시용 보기: 미처리 0");
  // [2] 이미 보낸 그대로의 내용은 다시 안 보냄 · 고치면 다시 보냄
  put(ws, "src/f2.js", "export const F2 = 22;\n");
  const r5 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 4 && JSON.stringify(rec.sent[3]) === JSON.stringify(["src/f2.js"]), "고친 파일만 다시 보냄(이미 보낸 그대로의 4개는 제외): " + JSON.stringify(rec.sent[3]) + " " + JSON.stringify(r5));
}

console.log("[2] 공정 순서 — 오래 밀린 것 먼저(같은 무리 안)");
{
  const ws = setup("fair");
  for (const n of ["g1", "g2", "g3"]) put(ws, "src/" + n + ".js", "export const " + n.toUpperCase() + " = 1;\n");
  const mid = mapIdOf(ws);
  fs.mkdirSync(path.dirname(ME.carryFileFor(ws)), { recursive: true });
  fs.writeFileSync(ME.carryFileFor(ws), JSON.stringify({ schema: "enrich-carry-v1", mapId: mid, updatedAt: new Date().toISOString(), waiting: false, processed: {}, pending: { "src/g3.js": { fp: "0".repeat(40), rounds: 5, since: "2026-10-01T00:00:00Z" } } }));
  const rec = recorder();
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 1 && rec.sent[0][0] === "src/g3.js", "밀린 회차 5인 g3 가 먼저: " + JSON.stringify(rec.sent[0]));
}

console.log("[3] 자격 없는 미처리만 남음 — 호출 0·대기 표시·기록 유지 · 민감 경로는 미처리에 안 남음");
{
  const ws = setup("wait");
  put(ws, "conf/x.json", "{\"x\":1}\n"); put(ws, "config/secrets.json", "{\"k\":\"v\"}\n");
  const rec = recorder();
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const c = carryOf(ws);
  ok(rec.calls === 0 && r.reason === "input-doc-only", "지도에 없는 설정만 → 호출 0(U-1): " + JSON.stringify(r));
  ok(c && c.pending["conf/x.json"] && c.waiting === true, "미처리 유지·waiting=true");
  ok(c && !c.pending["config/secrets.json"], "민감 경로 후보는 미처리에 남기지 않음(보낼 수 없으므로)");
  ok(ME.carryViewFor(ws, mapIdOf(ws)).waiting === true, "표시용 보기: 기다리는 중");
  const r2 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 0 && r2.reason === "input-doc-only", "다음 실행도 호출 0(무한 호출 없음)");
  put(ws, "src/new.js", "export const N = 1;\n");
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 1 && rec.sent[0].includes("src/new.js") && rec.sent[0].includes("conf/x.json"), "코드 변경이 오면 대기하던 설정도 함께 보냄: " + JSON.stringify(rec.sent[0]));
  ok(carryOf(ws).waiting === false, "보낸 뒤 waiting=false");
}

console.log("[4] 결과 저장 직후 중단(설계 1판 blocker 반례) — 코드 3·칸 2·빈 답: 복구 완료 뒤 남은 1개를 이어서 호출");
{
  const ws = setup("crash");
  for (const n of ["a1", "b1", "c1"]) put(ws, "src/" + n + ".js", "export const X_" + n + " = 1;\n");
  let stagedCarry = null;
  const rec = recorder((ctx) => { stagedCarry = fs.readFileSync(ME.carryFileFor(ws), "utf8"); return EMPTY; });
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const staged = JSON.parse(stagedCarry);
  ok(Object.keys(staged.pending).length === 3 && Object.keys(staged.processed).length === 0, "호출 시점에 후보 3개가 미처리로 먼저 기록돼 있음(선기록)");
  // 결과 저장 직후·확정 전으로 되돌림: 작업=open·시도=applying(결과·보낸 목록 유지) · 기록=선기록 상태
  const jf = ME.jobFileFor(ws);
  const j = JSON.parse(fs.readFileSync(jf, "utf8"));
  const a = j.attempts[j.attempts.length - 1];
  ok(Array.isArray(a.excerptSent) && a.excerptSent.length === 2, "보낸 목록이 결과와 함께 시도에 저장됨(excerptSent 2): " + JSON.stringify(a.excerptSent));
  j.phase = "open"; delete j.finishedAt; delete j.sourceFp;
  a.phase = "applying"; delete a.finishedAt; a.cursor = { nextIndex: 0, rev: 0, appliedPatchIds: [] };
  fs.writeFileSync(jf, JSON.stringify(j));
  fs.writeFileSync(ME.carryFileFor(ws), stagedCarry);
  ok(ME.readEnrichJob(ws).st === "ok", "(전제) 되돌린 작업 기록이 유효");
  const rR = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rR.outcome === "settled" && rec.calls === 1, "복구: 담당 호출 없이 저장된 결과로 완료: " + JSON.stringify(rR));
  const cR = carryOf(ws);
  ok(cR && Object.keys(cR.processed).length === 2 && Object.keys(cR.pending).length === 1, "복구 완료 직전 확정 — 보냄 2·미처리 1");
  const rN = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 2 && rec.sent[1].length === 1 && !rec.sent[0].includes(rec.sent[1][0]) && rN.reason !== "already-enriched", "다음 실행이 남은 1개를 호출(이미 보강됨으로 가려지지 않음): " + JSON.stringify({ rN, sent: rec.sent }));
}

console.log("[5] 결과 저장 뒤 변환 단계 실패(설계 1판 blocker 반례) — 보낸 파일이 확정되지 않아 재시도가 다시 봄");
{
  const ws = setup("convfail");
  put(ws, "src/z.js", "export const Z = 26;\n");
  const nodeId = MR.readTopoExFor(ws).topo.nodes[0].id;
  let sentFile = null;
  const bad = (ctx) => {
    const files = EP.excerptFilesFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel); sentFile = files[0];
    const body = fs.readFileSync(path.join(ws, sentFile), "utf8").split("\n")[0];
    return { ok: true, result: { schema: "enrich-result-v1", items: [{ op: "rewrite_label", targetId: nodeId, payload: { to: { label: 42 } }, evidence: [{ file: sentFile, quote: body }], claims: [{ file: sentFile, quote: body, stance: "support" }] }] } };
  };
  const rec = recorder(bad);
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const j = ME.readEnrichJob(ws).job;
  const last = j.attempts[j.attempts.length - 1];
  ok(r.outcome === "parked" && last.phase === "failed" && last.failureStage === "conversion", "변환 단계 실패로 시도 실패: " + JSON.stringify({ r, stage: last.failureStage, code: last.failureCode }));
  const c = carryOf(ws);
  ok(c && Object.keys(c.processed).length === 0 && c.pending[sentFile], "실패한 시도는 '보냄' 확정 안 함 — 보낸 파일이 미처리에 남음: " + JSON.stringify(c && { d: Object.keys(c.processed), p: Object.keys(c.pending) }));
  const sel = EP.excerptFilesFor(MR.readTopoExFor(ws).topo, [sentFile], null, { screen: () => false });
  ok(sel.includes(sentFile) && ME.answerableInput(ws, MR.readTopoExFor(ws).topo, [sentFile]) === true, "재시도 발췌·호출 자격이 그 파일을 다시 봄");
}

console.log("[6] 대량 무변경 수렴(확인 2판 반례 축소판) — 코드 25·칸 2·매번 빈 답");
{
  const ws = setup("mass");
  for (let i = 1; i <= 25; i++) put(ws, "src/m" + String(i).padStart(2, "0") + ".js", "export const M" + i + " = " + i + ";\n");
  const rec = recorder();
  let last = null, n = 0;
  for (; n < 40; n++) { last = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } })); if (last.reason === "already-enriched") break; }
  const all = rec.sent.flat();
  ok(last.reason === "already-enriched" && rec.calls === 13, "13회 호출 뒤 이미 보강됨으로 수렴: calls=" + rec.calls + " runs=" + (n + 1));
  ok(all.length === 25 && new Set(all).size === 25, "25개 정확히 한 번씩(중복 0)");
  const c = carryOf(ws);
  ok(Object.keys(c.pending).length === 0 && Object.keys(c.processed).length === 25, "미처리 0·보냄 25(지금 바뀐 파일 목록에 있어 정리 안 됨)");
}

console.log("[7] 기록 손상·다른 지도 세대·지운 미처리·선기록 실패");
{
  const ws = setup("dmg");
  put(ws, "src/d1.js", "export const D1 = 1;\n");
  fs.mkdirSync(path.dirname(ME.carryFileFor(ws)), { recursive: true });
  fs.writeFileSync(ME.carryFileFor(ws), "{broken");
  const rec = recorder();
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const broken = fs.readdirSync(path.dirname(ME.carryFileFor(ws))).filter((x) => x.startsWith(path.basename(ME.carryFileFor(ws)) + ".broken-"));
  ok(broken.length === 1 && rec.calls === 1 && carryOf(ws) !== null, "손상 기록=지우지 않고 보존 이름 변경·새 기록으로 계속(호출 진행)");
}
{
  const ws = setup("othermap");
  put(ws, "src/o1.js", "export const O1 = 1;\n");
  fs.mkdirSync(path.dirname(ME.carryFileFor(ws)), { recursive: true });
  fs.writeFileSync(ME.carryFileFor(ws), JSON.stringify({ schema: "enrich-carry-v1", mapId: "00000000-0000-4000-8000-000000000999", updatedAt: "x", waiting: true, processed: { "src/o1.js": { fp: require("crypto").createHash("sha1").update(fs.readFileSync(path.join(ws, "src/o1.js"))).digest("hex"), at: "x" } }, pending: {} }));
  ok(ME.carryViewFor(ws, mapIdOf(ws)) === null, "다른 지도 세대 기록=표시 안 함");
  const rec = recorder();
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 1 && rec.sent[0].includes("src/o1.js"), "다른 지도 세대의 '보냄'은 무시(새 지도에서는 다시 보냄)");
}
{
  const ws = setup("gone");
  for (const n of ["h1", "h2", "h3"]) put(ws, "src/" + n + ".js", "export const " + n.toUpperCase() + " = 1;\n");
  const rec = recorder();
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const p = Object.keys(carryOf(ws).pending);
  ok(p.length === 1, "(전제) 미처리 1: " + JSON.stringify(p));
  fs.rmSync(path.join(ws, p[0]));
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(!carryOf(ws).pending[p[0]], "지운 미처리 파일은 빠짐(결정적 사유): " + JSON.stringify(r));
}
{
  const ws = setup("stagefail");
  put(ws, "src/s1.js", "export const S1 = 1;\n");
  const orig = CL.atomicWrite;
  CL.atomicWrite = (f, data) => (String(f).endsWith(".carry.json") ? false : orig(f, data));
  const rec = recorder();
  let r;
  try { r = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } })); } finally { CL.atomicWrite = orig; }
  ok(rec.calls === 0 && r.outcome === "noop" && r.reason === "carry-write", "미처리 선기록 실패=호출 0(미처리 손실 방지): " + JSON.stringify(r));
}

console.log("[7b] 사진에 있던 미처리 파일 삭제(구현 검증 1판 blocker 반례) — 지운 파일이 칸을 차지해 새 코드를 막지 않음");
{
  const ws = setup("delsnap", { files: 1, preFiles: { "src/c.js": "export const C = 1;\n", "src/z.js": "export const Z = 1;\n" } });
  put(ws, "src/c.js", "export const C = 2;\n"); put(ws, "src/z.js", "export const Z = 2;\n");
  const rec = recorder();
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const p0 = Object.keys(carryOf(ws).pending);
  ok(rec.calls === 1 && rec.sent[0].length === 1 && p0.length === 1, "(전제) 칸 1: 1개 보내고 1개 미처리: " + JSON.stringify({ sent: rec.sent[0], p0 }));
  fs.rmSync(path.join(ws, p0[0]));
  put(ws, "src/b.js", "export const B = 1;\n");
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 2 && JSON.stringify(rec.sent[1]) === JSON.stringify(["src/b.js"]), "지운 미처리 파일은 후보에 다시 들어오지 않고 새 코드 b.js 를 보냄: " + JSON.stringify({ r, sent: rec.sent[1] }));
  const c = carryOf(ws);
  ok(!c.pending[p0[0]] && Object.keys(c.pending).length === 0, "지운 파일은 미처리에 다시 등록되지 않음(gone 재등록 0): " + JSON.stringify(Object.keys(c.pending)));
  const r3 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 2 && r3.outcome === "noop", "그다음은 호출 0(삭제 사실만 남아 있어도 막히거나 반복되지 않음): " + JSON.stringify(r3));
}

console.log("[8] 작업 기록 excerptSent 닫힌 모양");
{
  const ws = setup("schema");
  put(ws, "src/q1.js", "export const Q1 = 1;\n");
  ME.runEnrich(ws, base(ws, { adapters: { self: recorder().fn } }));
  const jf = ME.jobFileFor(ws);
  const j0 = JSON.parse(fs.readFileSync(jf, "utf8"));
  const putJ = (mut) => { const j = JSON.parse(JSON.stringify(j0)); mut(j.attempts[j.attempts.length - 1]); fs.writeFileSync(jf, JSON.stringify(j)); return ME.readEnrichJob(ws).st; };
  ok(putJ(() => {}) === "ok", "정상 excerptSent=유효");
  ok(putJ((a) => { delete a.excerptSent; }) === "ok", "옛 기록(excerptSent 없음)=유효");
  ok(putJ((a) => { a.excerptSent = [{ path: "x", fp: "nothex" }]; }) === "damaged", "지문 이형=손상");
  ok(putJ((a) => { a.excerptSent = [{ path: "x", fp: "gone", extra: 1 }]; }) === "damaged", "미지 키=손상");
  ok(putJ((a) => { a.excerptSent = Array.from({ length: 21 }, (_, i) => ({ path: "p" + i, fp: "gone" })); }) === "damaged", "21개=손상(발췌 상한 20)");
  ok(putJ((a) => { a.excerptSent = [{ path: "x", fp: ["0".repeat(40)] }]; }) === "damaged", "지문이 글자 아닌 목록(배열)=손상(구현 검증 1판 보완)");
  // 기록 파일(carry)도 같은 규칙
  const cf = ME.carryFileFor(ws), c0 = fs.readFileSync(cf, "utf8");
  const putC = (mut) => { const d = JSON.parse(c0); mut(d); fs.writeFileSync(cf, JSON.stringify(d)); return ME.readEnrichCarry(ws).st; };
  ok(putC(() => {}) === "ok", "(기록) 정상=유효");
  ok(putC((d) => { const k = Object.keys(d.processed)[0]; d.processed[k].fp = [d.processed[k].fp]; }) === "damaged", "(기록) 보냄 지문이 배열=손상");
  ok(putC((d) => { d.pending["src/x.js"] = { fp: ["gone"], rounds: 0, since: "x" }; }) === "damaged", "(기록) 미처리 지문이 배열=손상");
  fs.writeFileSync(cf, c0);
  fs.writeFileSync(jf, JSON.stringify(j0));
}

console.log("[9] git — 밀린 파일을 커밋해 기준점이 옮겨져도 잇는다 · 지도 앵커 되돌아감에 이미 보낸 그대로는 다시 안 감(확인 3판 반례)");
if (!gitOk) ok(true, "(git 미설치 — 생략)");
else {
  const ws = setup("git", { git: true });
  const rec = recorder();
  const r0 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 1 && rec.sent[0].includes("src/a.js"), "첫 보강(바뀐 것 없음 → 지도 앵커): " + JSON.stringify({ r0, sent: rec.sent[0] }));
  const r1 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 1 && (r1.reason === "already-enriched" || r1.reason === "already-processed"), "같은 상태=호출 0: " + JSON.stringify(r1));
  put(ws, "src/a.js", "// a v2\nexport const A = 2;\n"); git(ws, "add", "-A"); git(ws, "commit", "-q", "-m", "a2");
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 2 && JSON.stringify(rec.sent[1]) === JSON.stringify(["src/a.js"]), "커밋된 변경(a.js) 보냄");
  const r3 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 2 && r3.outcome === "noop", "기준점 전진·빈 목록·앵커 되돌아감 → 이미 보낸 그대로라 호출 0: " + JSON.stringify(r3));
  // 밀린 파일 커밋
  for (const n of ["k1", "k2", "k3"]) put(ws, "src/" + n + ".js", "export const " + n.toUpperCase() + " = 1;\n");
  git(ws, "add", "-A"); git(ws, "commit", "-q", "-m", "k");
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  const pend = Object.keys(carryOf(ws).pending);
  ok(rec.calls === 3 && rec.sent[2].length === 2 && pend.length === 1, "칸 2: 2개 보내고 1개 미처리(기준점은 전진): " + JSON.stringify({ sent: rec.sent[2], pend }));
  ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 4 && JSON.stringify(rec.sent[3]) === JSON.stringify(pend), "기준점이 옮겨져도 미처리가 다음 실행 후보로 이어짐: " + JSON.stringify(rec.sent[3]));
  const r6 = ME.runEnrich(ws, base(ws, { adapters: { self: rec.fn } }));
  ok(rec.calls === 4 && r6.outcome === "noop", "그다음은 호출 0: " + JSON.stringify(r6));
}

console.log("[10] 화면·정기 점검 배선");
{
  const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  ok(ext.includes("carry: (() => { try { const v9 = typeof ME9.carryViewFor === \"function\"") && ext.includes("safeShowFile(p9)"), "상태 묶음에 미처리 수·예시(화면 표시 안전 규칙)");
  ok(ext.includes("칸이 모자라 아직 못 보낸 파일 ") && ext.includes("다음 정기 점검 때 이어서 보냅니다") && ext.includes("코드 변경이 오면 함께 보냅니다"), "보강 줄 문구(이어서 / 기다리는 중)");
  ok(/cv9 && cv9\.pending > 0 && typeof MB9\.maybeSpawnBootstrap === "function"\) MB9\.maybeSpawnBootstrap\(ws, lang, undefined, "window"\)/.test(ext), "정기 점검: 미처리가 남아 있을 때만 지도 준비 갱신도 건다(실행기와 같은 언어 칸 — PERF §4-6 · 시작 주체=확장 창 — C-5)");
  const priv = fs.readFileSync(path.join(__dirname, "..", "PRIVACY.md"), "utf8");
  ok(priv.includes("*.carry.json") && priv.includes("파일 원문은 저장하지 않음"), "PRIVACY: 보냄·미처리 기록(경로·지문만)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
