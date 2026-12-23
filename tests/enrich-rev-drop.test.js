/*
 * 자동 보강 — '같은 항목이 세 번 연달아 낡음'이면 작업 전체를 멈추지 않고 그 항목만 이번 보강에서 빼고 이어 감(사용자 결정 2026-11-27).
 * 근거 파일이 작업 중에 계속 바뀌면(개발 중인 파일을 근거로 댄 항목) 그 항목은 매번 '근거 바뀜'으로 낡아 재변환 상한(2)을 넘는다.
 * 앞에는 작업 전체가 'rev-exhausted'로 보류됐고, '다시 시도'를 눌러도 이미 상한을 넘은 자리에서 다시 시작해 몇 초 만에 또 보류됐다.
 * 이제 그 항목은 다른 항목 단위 제외(변환 결함·칸 상한)와 같은 꼴로 빠지고 나머지 항목이 적용된다. 기록 칸은 늘지 않는다.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "revdrop_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const PM = MR.PM;
const ROOT = path.join(__dirname, "..");

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };

function mkEnrich(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "revdrop_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  if (MR.initTopologyForBootstrap(ws).st !== "created") throw new Error("(전제) 지도");
  if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  return { ws, nid: MR.readTopoExFor(ws).topo.nodes[0].id };
}
// 항목 둘 — 앞 항목(note=stale)은 근거가 계속 바뀌는 항목(적용할 때마다 '근거 바뀜'), 뒤 항목(note=ok)은 정상
const adapterOf = (nid) => () => ({ ok: true, result: { schema: "enrich-result-v1", items: [
  { op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "stale" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
  { op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "ok" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
] } });
const baseOpts = (ws, adapter) => ({ ws, slot: "ko", mode: "self", readiness: READY, adapters: adapter ? { self: adapter } : {}, trigger: "test", retryPauseMs: 0 });
// 앞 항목의 적용만 '근거 바뀜(cas-stale)'으로 — 개발 중인 파일이 적용 사이사이 바뀌는 상황과 같은 결과
function withStaleFirst(ws, fn) {
  const orig = MP.applyPatch;
  let staleHits = 0;
  MP.applyPatch = function (repo, mapId, patchId, opts) {
    try {
      const pr = JSON.parse(fs.readFileSync(path.join(MP.dirsFor(repo, mapId).pending, patchId + ".json"), "utf8"));
      const note = pr && pr.patch && pr.patch.payload && pr.patch.payload.evidence && pr.patch.payload.evidence.note;
      if (note === "stale") { staleHits++; return { ok: false, reasonCode: "cas-stale", error: "시험: 근거 파일이 바뀜" }; }
    } catch { /* 판독 실패=그대로 */ }
    return orig.apply(this, arguments);
  };
  try { return { r: fn(), staleHits: () => staleHits }; } finally { MP.applyPatch = orig; }
}
const evNotes = (ws, nid) => ((MR.readTopoExFor(ws).topo.nodes.find((n) => n.id === nid) || {}).evidence || []).map((e) => e.note);

function main() {
  console.log("[1] 새 실행 — 앞 항목이 세 번 연달아 낡음 → 그 항목만 빼고 뒤 항목 적용 · 작업 끝남(보류 아님)");
  {
    const { ws, nid } = mkEnrich("fresh");
    let staleHits = 0;
    const out = withStaleFirst(ws, () => ME.runEnrich(ws, baseOpts(ws, adapterOf(nid))));
    const r = out.r; staleHits = out.staleHits();
    const j = ME.readEnrichJob(ws).job;
    const a = j.attempts[j.attempts.length - 1];
    const drops = a.droppedItems || [];
    ok(r.outcome === "applied" && r.applied === 1, "뒤 항목 적용(" + r.outcome + "/" + (r.reason || "") + " · 적용 " + r.applied + ")");
    ok(j.phase === "done" && !j.parkedReason, "작업 끝남 — 보류 아님(" + j.phase + "/" + (j.parkedReason || "") + ")");
    ok(staleHits === 3, "앞 항목은 세 번(처음 + 재변환 2번) 시도 뒤 뺌(" + staleHits + ")");
    ok(drops.length === 1 && drops[0].index === 0 && drops[0].stage === "convert" && /^rev-exhausted: /.test(drops[0].reason), "제외 기록 1건 — 변환 단계 제외와 같은 꼴 · 사유 rev-exhausted(" + JSON.stringify(drops) + ")");
    ok(evNotes(ws, nid).includes("ok") && !evNotes(ws, nid).includes("stale"), "지도에는 뒤 항목만 반영");
  }

  console.log("[2] 옛 판으로 보류된 작업(rev-exhausted · 재변환 상한을 이미 넘은 자리) → '다시 시도' 한 번 → 그 항목 빼고 끝까지");
  {
    const { ws, nid } = mkEnrich("legacy");
    // 옛 판 상태 만들기: 세 번째 재변환 직전(만료 확인 3번째)에서 실행을 끊고, 작업을 옛 판처럼 rev-exhausted 보류로 적는다
    const origEx = MP.expirePendingPatch;
    let exCalls = 0;
    MP.expirePendingPatch = function () { exCalls++; if (exCalls === 3) return { ok: false, reason: "busy" }; return origEx.apply(this, arguments); };
    let r0;
    try { r0 = withStaleFirst(ws, () => ME.runEnrich(ws, baseOpts(ws, adapterOf(nid)))).r; } finally { MP.expirePendingPatch = origEx; }
    const w0 = ME.updateEnrichJob(ws, (jj) => jj && { ...jj, phase: "parked", parkedReason: "rev-exhausted", finishedAt: new Date().toISOString() });
    const j0 = ME.readEnrichJob(ws).job;
    const c0 = j0.attempts[j0.attempts.length - 1].cursor;
    ok(exCalls === 3 && w0.ok && j0.phase === "parked" && c0 && c0.rev === 2 && c0.super && c0.super.toRev === 3, "(전제) 옛 판 보류 상태 — 재변환 2번째까지 · 세 번째 재변환 대기(" + JSON.stringify({ r0: r0 && r0.reason, rev: c0 && c0.rev, toRev: c0 && c0.super && c0.super.toRev }) + ")");
    // 사람의 '다시 시도'와 같은 열기
    const wr = ME.updateEnrichJob(ws, (jj) => (jj && jj.phase === "parked" ? ME.reopenForRetry(jj, "manual") : null));
    ok(wr.ok && ME.readEnrichJob(ws).job.phase === "open", "(전제) 다시 시도로 열림");
    const out = withStaleFirst(ws, () => ME.runEnrich(ws, baseOpts(ws, adapterOf(nid))));
    const j = ME.readEnrichJob(ws).job;
    const a = j.attempts[j.attempts.length - 1];
    ok(out.r.outcome === "applied" && j.phase === "done" && !j.parkedReason, "다시 시도 → 다시 멈추지 않고 끝까지(" + out.r.outcome + "/" + (out.r.reason || "") + " · " + j.phase + ")");
    ok(out.staleHits() === 0, "이미 상한을 넘은 앞 항목은 다시 적용하지 않고 바로 뺌");
    ok((a.droppedItems || []).some((d) => d.index === 0 && /^rev-exhausted: /.test(d.reason)) && evNotes(ws, nid).includes("ok"), "앞 항목 제외 기록 · 뒤 항목 적용");
  }

  console.log("[4] 항목이 하나뿐이고 그 항목이 상한으로 빠짐 → 답 실패(self-failed)가 아니라 작업 끝남 · 옛 판 보류 재개도 같음");
  {
    const one = (nid) => () => ({ ok: true, result: { schema: "enrich-result-v1", items: [
      { op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "stale" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
    ] } });
    const { ws, nid } = mkEnrich("single");
    const out = withStaleFirst(ws, () => ME.runEnrich(ws, baseOpts(ws, one(nid))));
    const j = ME.readEnrichJob(ws).job;
    const a = j.attempts[j.attempts.length - 1];
    ok(j.phase === "done" && !j.parkedReason && a.phase === "done" && (a.droppedItems || []).length === 1, "새 실행 — 하나뿐인 항목 제외 → 작업 끝남(" + out.r.outcome + "/" + (out.r.reason || "") + " · " + j.phase + "/" + (j.parkedReason || "") + " · 시도 " + a.phase + ")");
    // 옛 판 보류(하나뿐인 항목) → 다시 시도
    const w2 = mkEnrich("single-legacy");
    const origEx = MP.expirePendingPatch;
    let exCalls = 0;
    MP.expirePendingPatch = function () { exCalls++; if (exCalls === 3) return { ok: false, reason: "busy" }; return origEx.apply(this, arguments); };
    try { withStaleFirst(w2.ws, () => ME.runEnrich(w2.ws, baseOpts(w2.ws, one(w2.nid)))); } finally { MP.expirePendingPatch = origEx; }
    ME.updateEnrichJob(w2.ws, (jj) => jj && { ...jj, phase: "parked", parkedReason: "rev-exhausted", finishedAt: new Date().toISOString() });
    ME.updateEnrichJob(w2.ws, (jj) => (jj && jj.phase === "parked" ? ME.reopenForRetry(jj, "manual") : null));
    const out2 = withStaleFirst(w2.ws, () => ME.runEnrich(w2.ws, baseOpts(w2.ws, one(w2.nid))));
    const j2 = ME.readEnrichJob(w2.ws).job;
    const a2 = j2.attempts[j2.attempts.length - 1];
    ok(j2.phase === "done" && a2.phase === "done" && out2.staleHits() === 0, "옛 판 보류 → 다시 시도 → 끝남(답 실패·provider-failed 아님 · " + out2.r.outcome + "/" + (out2.r.reason || "") + " · 시도 " + a2.phase + ")");
  }

  console.log("[5] 다음 요청에 붙는 제외 분류 — rev-exhausted 를 '기타'로 뭉개지 않음");
  {
    const EC = require("../bridge/enrich-calls.js");
    const c = EC.classifyDrop({ index: 0, op: "add_evidence", stage: "convert", reason: "rev-exhausted: 같은 항목이 세 번 연달아 낡음(근거 파일이 계속 바뀜) — 이번 보강에서 뺌" });
    ok(c && c.stage === "convert" && c.kind === "rev-exhausted", "분류=변환 단계 · rev-exhausted(" + JSON.stringify(c) + ")");
    const c2 = EC.classifyDrop({ index: 1, op: "add_evidence", stage: "convert", reason: "convert-invalid: 무엇" });
    ok(c2 && c2.kind === "convert-invalid", "기존 분류 그대로(convert-invalid)");
  }

  console.log("[6] 집계 — 적용 단계에 빠진 항목은 '조사 대기'로 세지 않음(화면 집계 · 완료 기록 · P10 기준선)");
  {
    const { ws, nid } = mkEnrich("count");
    const out = withStaleFirst(ws, () => ME.runEnrich(ws, baseOpts(ws, adapterOf(nid))));
    const j = ME.readEnrichJob(ws).job;
    const sum = ME.enrichOutcomeSummary(j, ME.deferredSummary(ws, j.mapId));
    ok(sum.applied === 1 && sum.dropped === 1 && sum.investigation === 0, "화면 집계 — 적용 1 · 제외 1 · 조사 대기 0(" + JSON.stringify({ applied: sum.applied, dropped: sum.dropped, investigation: sum.investigation, awaiting: sum.awaiting }) + ")");
    ok(out.r.investigationPending === undefined || out.r.investigationPending === 0, "완료 결과의 조사 대기 0(" + out.r.investigationPending + ")");
    const rows = fs.readFileSync(ME.ROUTE_LOG, "utf8").trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.schema === "map-automation-v1" && x.event === "enrich-job-terminal" && x.mapId === j.mapId);
    const last = rows[rows.length - 1];
    ok(last && last.deferredState === "clear", "P10 작업 끝 기록 — 남은 일 없음(clear · " + (last && last.deferredState) + ")");
  }

  console.log("[7] 상한으로 뺀 항목의 확인 대기 행 — 그 자리에서 정리(다음 실행까지 '확인 대기'로 남지 않음)");
  {
    const { ws, nid } = mkEnrich("deferred");
    const origEx = MP.expirePendingPatch;
    let exCalls = 0, wrote = null;
    MP.expirePendingPatch = function (repo, mapId, patchId, opHash) {
      exCalls++;
      const nW = (wrote || []).length;
      if (nW < 3 && !(wrote || []).includes(patchId)) { // 재변환 세대마다(앞 제안 만료 확인 때) 그 세대 제안의 확인 대기 행이 남아 있던 꼴을 만든다 — 세대마다 패치 번호가 다름(같은 번호 두 번 확인은 넣지 않음 — 검증 4회차 고침 뒤 앞 세대 번호도 다시 확인함)
        const j0 = ME.readEnrichJob(repo).job; const a0 = j0.attempts[j0.attempts.length - 1];
        const now = new Date().toISOString();
        const cur = ME.readDeferred(repo).data;
        const rec = { mapId, patchId, opHash, jobKey: j0.jobKey, jobRunId: ME.jobRunIdOf(j0), attemptId: a0.attemptId, itemIndex: 0, framing: "resolution", phase: nW < 2 ? "answered" : "waiting", reason: nW < 2 ? "answered" : "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }; // 검증 3회차 재현 꼴: 앞 두 세대=검증 응답 받음 · 마지막=기다림
        fs.mkdirSync(path.dirname(ME.deferredFileFor(repo)), { recursive: true });
        fs.writeFileSync(ME.deferredFileFor(repo), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, rec] }, null, 1));
        wrote = (wrote || []).concat(patchId);
      }
      return origEx.apply(this, arguments);
    };
    let out;
    try { out = withStaleFirst(ws, () => ME.runEnrich(ws, baseOpts(ws, adapterOf(nid)))); } finally { MP.expirePendingPatch = origEx; }
    const j = ME.readEnrichJob(ws).job;
    const recs = ME.readDeferred(ws).data.records.filter((x) => (wrote || []).includes(x.patchId));
    const sum = ME.enrichOutcomeSummary(j, ME.deferredSummary(ws, j.mapId));
    ok(wrote && wrote.length === 3 && new Set(wrote).size === 3 && recs.length === 3 && recs.every((x) => x.phase === "stale"), "세 세대의 확인 대기 행 모두 정리됨(" + recs.map((x) => x.phase).join(",") + ")");
    ok(j.phase === "done" && sum.awaiting === 0 && sum.investigation === 0, "작업 끝남 · 확인 대기 0 · 조사 대기 0(" + JSON.stringify({ phase: j.phase, awaiting: sum.awaiting, investigation: sum.investigation }) + ")");
    const rows = fs.readFileSync(ME.ROUTE_LOG, "utf8").trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.schema === "map-automation-v1" && x.event === "enrich-job-terminal" && x.mapId === j.mapId);
    ok(rows.length && rows[rows.length - 1].deferredState === "clear", "P10 작업 끝 기록 clear(" + (rows.length && rows[rows.length - 1].deferredState) + ")");
    // 정리 쓰기 실패 → 항목을 빼지 않고 이번 실행만 끝냄(작업 열린 채) → 다음 실행이 정리하고 뺌
    const w8 = mkEnrich("deferred-fail");
    const origEx2 = MP.expirePendingPatch, origAw = CL.atomicWrite;
    let ex2 = 0, armed = true;
    MP.expirePendingPatch = function (repo, mapId, patchId, opHash) {
      ex2++;
      if (ex2 === 3) { const j0 = ME.readEnrichJob(repo).job; const a0 = j0.attempts[j0.attempts.length - 1]; const now = new Date().toISOString(); const cur = ME.readDeferred(repo).data; fs.mkdirSync(path.dirname(ME.deferredFileFor(repo)), { recursive: true }); fs.writeFileSync(ME.deferredFileFor(repo), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId, patchId, opHash, jobKey: j0.jobKey, jobRunId: ME.jobRunIdOf(j0), attemptId: a0.attemptId, itemIndex: 0, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1)); }
      return origEx2.apply(this, arguments);
    };
    CL.atomicWrite = function (file) { if (armed && /settleItemDeferred/.test(new Error().stack || "")) return false; return origAw.apply(this, arguments); };
    let r8;
    try { r8 = withStaleFirst(w8.ws, () => ME.runEnrich(w8.ws, baseOpts(w8.ws, adapterOf(w8.nid)))).r; } finally { MP.expirePendingPatch = origEx2; CL.atomicWrite = origAw; armed = false; }
    const j8 = ME.readEnrichJob(w8.ws).job, a8 = j8.attempts[j8.attempts.length - 1];
    ok(r8.outcome !== "applied" && j8.phase !== "parked" && !(a8.droppedItems || []).length && a8.cursor && a8.cursor.super, "정리 쓰기 실패 → 항목 안 뺌 · 작업 보류 아님(열린 채 · " + r8.outcome + "/" + (r8.reason || "") + " · " + j8.phase + ")");
    // 다음 실행들: 시작 단계가 남은 확인 대기를 먼저 정리하고 끝나면(지금 실행기 규칙) 그다음 실행이 작업을 이어 감 — 사람 조작 없이 두 번 안에
    const outs8 = [];
    for (let k = 0; k < 2 && ME.readEnrichJob(w8.ws).job.phase !== "done"; k++) outs8.push(withStaleFirst(w8.ws, () => ME.runEnrich(w8.ws, baseOpts(w8.ws, adapterOf(w8.nid)))).r.outcome);
    const j8b = ME.readEnrichJob(w8.ws).job;
    const rec8 = ME.readDeferred(w8.ws).data.records;
    ok(j8b.phase === "done" && rec8.every((x) => !["waiting", "calling", "answered", "uncertain"].includes(x.phase)) && (j8b.attempts[j8b.attempts.length - 1].droppedItems || []).length === 1, "다음 자동 실행들이 정리하고 빼고 끝냄 — 사람 조작 없음(" + outs8.join(",") + " · " + j8b.phase + ")");
  }

  console.log("[8] 상한 제외는 '그 항목이 처음부터 없던 것처럼' — 남은 항목이 전부 변환 결함·적용 0이면 종전처럼 답 실패 · 남은 항목이 없으면 끝남(관문 제외가 섞여도 원래 응답 색인 유지)");
  {
    const gateDrop = (nid) => ({ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "no-evidence" } }, evidence: [] });
    const staleItem = (nid) => ({ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "stale" } }, evidence: [{ file: "src/a.js", quote: "// a" }] });
    const badConv = (nid) => ({ op: "rewrite_label", targetId: nid, payload: { to: "문자열(형태 오류)", expect: { label: "x" } }, evidence: [{ file: "src/a.js", quote: "// a" }], claims: [{ file: "src/a.js", quote: "// a", stance: "support" }] });
    // (가) 관문 제외 + 상한 제외 + 변환 결함 · 적용 0 → 상한 항목을 빼고 보면 남은 1건이 변환 결함 → 종전 규칙대로 답 실패
    const m1 = mkEnrich("mix-fail");
    const calls1 = [];
    const ad1 = function () { calls1.push(JSON.stringify(Array.from(arguments))); return { ok: true, result: { schema: "enrich-result-v1", items: [gateDrop(m1.nid), staleItem(m1.nid), badConv(m1.nid)] } }; };
    const o1 = withStaleFirst(m1.ws, () => ME.runEnrich(m1.ws, baseOpts(m1.ws, ad1)));
    const j1 = ME.readEnrichJob(m1.ws).job, a1 = j1.attempts[0];
    const st1 = (a1.droppedItems || []).map((d) => d.index + ":" + d.stage + ":" + String(d.reason || "").split(":")[0]).sort().join(",");
    ok(a1.phase === "failed" && j1.phase !== "done", "남은 항목 전부 변환 결함 → 답 실패(" + o1.r.outcome + "/" + (o1.r.reason || "") + " · 시도 " + a1.phase + " · 작업 " + j1.phase + ")");
    ok(/^0:shape:/.test(st1) && st1.includes("1:convert:rev-exhausted") && st1.includes("2:convert:convert-invalid") && Array.isArray(a1.sourceIdx) && a1.sourceIdx.join(",") === "1,2", "제외 기록=원래 응답 색인(관문 0 · 상한 1 · 변환 결함 2 · sourceIdx 1,2 · " + st1 + ")");
    // (나) 관문 제외 + 상한 제외뿐 → 남은 항목 없음 → 작업 끝남 · 조사 대기 0
    const m2 = mkEnrich("mix-done");
    const ad2 = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [gateDrop(m2.nid), staleItem(m2.nid)] } });
    const o2 = withStaleFirst(m2.ws, () => ME.runEnrich(m2.ws, baseOpts(m2.ws, ad2)));
    const j2 = ME.readEnrichJob(m2.ws).job, a2 = j2.attempts[j2.attempts.length - 1];
    const sum2 = ME.enrichOutcomeSummary(j2, ME.deferredSummary(m2.ws, j2.mapId));
    ok(j2.phase === "done" && a2.phase === "done" && sum2.investigation === 0 && a2.sourceIdx && a2.sourceIdx.join(",") === "1", "관문 제외+상한 제외뿐 → 작업 끝남 · 조사 대기 0(" + o2.r.outcome + " · " + j2.phase + " · 조사 " + sum2.investigation + ")");
  }

  console.log("[9] 확인 대기 정리는 그 항목 자리만 — 다른 항목·다른 시도·다른 실행 세대·다른 작업의 행과 이미 닫힌 행은 그대로");
  {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "revdrop_filter_"));
    const crypto = require("crypto");
    const fp = (s) => crypto.createHash("sha1").update(s).digest("hex");
    const K = fp("job"), R = fp("run"), mapId = crypto.randomUUID(), now = new Date().toISOString();
    const row = (tag, over) => ({ mapId, patchId: crypto.randomUUID(), opHash: fp(tag), jobKey: K, jobRunId: R, attemptId: 0, itemIndex: 0, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now, ...over, _tag: tag });
    const rows = [
      row("t-answered", { phase: "answered", reason: "answered" }), row("t-waiting", {}), row("t-calling", { phase: "calling", callToken: "x", callTrigger: "initial" }),
      row("o-item", { itemIndex: 1 }), row("o-attempt", { attemptId: 1 }), row("o-run", { jobRunId: fp("run2") }), row("o-job", { jobKey: fp("job2") }),
      row("t-settled", { phase: "settled", reason: "settled" }),
    ];
    const tags = new Map(rows.map((r) => [r.patchId, r._tag]));
    fs.mkdirSync(path.dirname(ME.deferredFileFor(ws)), { recursive: true });
    fs.writeFileSync(ME.deferredFileFor(ws), JSON.stringify({ schema: "enrich-deferred-v1", records: rows.map(({ _tag, ...r }) => r) }, null, 1));
    const w = ME.settleItemDeferred(ws, K, R, 0, 0);
    const after = new Map(ME.readDeferred(ws).data.records.map((r) => [tags.get(r.patchId), r.phase]));
    ok(w.ok === true, "(전제) 정리 기록 쓰기 성공");
    ok(["t-answered", "t-waiting", "t-calling"].every((t) => after.get(t) === "stale"), "그 항목 자리의 열린 행(응답 받음·기다림·호출 중)만 낡음(" + ["t-answered", "t-waiting", "t-calling"].map((t) => after.get(t)).join(",") + ")");
    ok(after.get("o-item") === "waiting" && after.get("o-attempt") === "waiting" && after.get("o-run") === "waiting" && after.get("o-job") === "waiting" && after.get("t-settled") === "settled", "다른 항목·시도·실행 세대·작업과 닫힌 행은 그대로(" + ["o-item", "o-attempt", "o-run", "o-job", "t-settled"].map((t) => t + "=" + after.get(t)).join(",") + ")");
    const w2 = ME.settleItemDeferred(ws, K, R, 0, 0);
    ok(w2.ok === true && w2.unchanged === true, "다시 불러도 바꿀 것 없음(쓰기 없음)");
  }

  console.log("[10] 재변환 대기를 적은 직후 강제 종료 → 시작 단계가 같은 항목을 새 번호로 다시 만든 제안(재기반) — 진행 자리가 그 제안도 맞춤(구현 검증 4회차)");
  {
    const crypto = require("crypto");
    // 재변환 대기(super · toRev=K)를 적은 직후 끊긴 상태: K번째 만료 확인에서 '바쁨'으로 실행을 끝냄(시험 [2] 와 같은 장치)
    const cutAt = (tag, K) => {
      const m = mkEnrich(tag);
      const origEx = MP.expirePendingPatch; let n = 0;
      MP.expirePendingPatch = function () { n++; if (n === K) return { ok: false, reason: "busy" }; return origEx.apply(this, arguments); };
      try { withStaleFirst(m.ws, () => ME.runEnrich(m.ws, baseOpts(m.ws, adapterOf(m.nid)))); } finally { MP.expirePendingPatch = origEx; }
      const j = ME.readEnrichJob(m.ws).job, a = j.attempts[j.attempts.length - 1];
      return { ...m, j, a, sup: a.cursor && a.cursor.super };
    };
    // 시작 단계 재기반의 결과 꼴(retryDeferredResolutions → rebaseLegacyPatch + transferDeferredRebase): 같은 항목의 새 번호 제안 + 그 번호로 옮겨 간 확인 대기 행(옛 행=낡음)
    const addRebased = (m, applied) => {
      const dirs = MP.dirsFor(m.ws, m.j.mapId);
      const old = JSON.parse(fs.readFileSync(path.join(dirs.pending, m.sup.fromPatchId + ".json"), "utf8"));
      const newId = crypto.randomUUID(), np = { ...old.patch, patchId: newId };
      fs.writeFileSync(path.join(dirs.pending, newId + ".json"), JSON.stringify({ ...old, patch: np, lifecycle: applied ? "resolved" : "classified", classification: "verifier-resolved" }, null, 1));
      const now = new Date().toISOString(), cur = ME.readDeferred(m.ws).data;
      const base = { mapId: m.j.mapId, jobKey: m.j.jobKey, jobRunId: ME.jobRunIdOf(m.j), attemptId: m.a.attemptId, itemIndex: m.a.cursor.nextIndex, framing: "resolution", retryGeneration: 0, history: [], createdAt: now, updatedAt: now };
      const oldRow = { ...base, patchId: m.sup.fromPatchId, opHash: m.sup.fromOpHash, phase: "stale", reason: "cas-stale" };
      const newRow = { ...base, patchId: newId, opHash: PM.opHashOf(np), rebasedFrom: m.sup.fromPatchId, ...(applied ? { phase: "settled", reason: "settled", terminalOutcome: "applied" } : { phase: "waiting", reason: "cas-stale" }) };
      fs.mkdirSync(path.dirname(ME.deferredFileFor(m.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, oldRow, newRow] }, null, 1));
      return newId;
    };
    const lifecycleOf = (m, id) => JSON.parse(fs.readFileSync(path.join(MP.dirsFor(m.ws, m.j.mapId).pending, id + ".json"), "utf8")).lifecycle;
    const runUntilDone = (m) => { const outs = []; for (let k = 0; k < 3 && ME.readEnrichJob(m.ws).job.phase !== "done"; k++) outs.push(withStaleFirst(m.ws, () => ME.runEnrich(m.ws, baseOpts(m.ws, adapterOf(m.nid)))).r.outcome); return outs; };
    // (가) 상한 자리 · 새 번호 제안이 아직 열림 → 그 제안 만료(따로 노는 제안 없음) · 행 낡음 · 항목 제외 · 작업 끝남
    const m1 = cutAt("rebase-cap-open", 3);
    ok(m1.sup && m1.sup.toRev === 3 && m1.j.phase === "open", "(전제) 세 번째 재변환 대기를 적은 직후 끊김(" + JSON.stringify(m1.sup && { toRev: m1.sup.toRev }) + " · " + m1.j.phase + ")");
    const id1 = addRebased(m1, false);
    const outs1 = runUntilDone(m1);
    const j1 = ME.readEnrichJob(m1.ws).job, a1 = j1.attempts[j1.attempts.length - 1];
    const row1 = ME.readDeferred(m1.ws).data.records.find((x) => x.patchId === id1);
    const sum1 = ME.enrichOutcomeSummary(j1, ME.deferredSummary(m1.ws, j1.mapId));
    ok(j1.phase === "done" && lifecycleOf(m1, id1) === "expired" && row1 && row1.phase === "stale", "새 번호 제안 만료 · 그 행 낡음 · 작업 끝남(" + outs1.join(",") + " · 제안 " + lifecycleOf(m1, id1) + " · 행 " + (row1 && row1.phase) + ")");
    ok((a1.droppedItems || []).some((d) => d.index === 0 && /^rev-exhausted: /.test(d.reason)) && sum1.awaiting === 0 && evNotes(m1.ws, m1.nid).includes("ok") && !evNotes(m1.ws, m1.nid).includes("stale"), "앞 항목 제외 · 뒤 항목 적용 · 확인 대기 0(" + sum1.awaiting + ")");
    // (나) 상한 자리 · 새 번호 제안이 사람의 '확인 대기 다시 시도'로 이미 적용됨 → 그 항목은 적용으로 채움(제외 기록 없음 · 다시 만들지 않음)
    const m2 = cutAt("rebase-cap-applied", 3);
    const id2 = addRebased(m2, true);
    const outs2 = runUntilDone(m2);
    const j2 = ME.readEnrichJob(m2.ws).job, a2 = j2.attempts[j2.attempts.length - 1];
    const sum2 = ME.enrichOutcomeSummary(j2, ME.deferredSummary(m2.ws, j2.mapId));
    ok(j2.phase === "done" && a2.cursor.appliedPatchIds.includes(id2) && !(a2.droppedItems || []).length, "적용된 새 번호 제안=그 항목 적용으로 채움 · 제외 기록 없음(" + outs2.join(",") + " · 적용 " + a2.cursor.appliedPatchIds.length + " · 제외 " + (a2.droppedItems || []).length + ")");
    ok(sum2.applied === 2 && sum2.investigation === 0 && sum2.awaiting === 0, "집계 — 적용 2(채운 항목+뒤 항목) · 조사 대기 0 · 확인 대기 0(" + JSON.stringify({ applied: sum2.applied, inv: sum2.investigation, aw: sum2.awaiting }) + ")");
    // (다) 낮은 세대(두 번째 재변환 대기) · 새 번호 제안 열림 → 그 제안 만료 뒤 재변환(두 번 적용되는 길 없음)
    const m3 = cutAt("rebase-low-open", 2);
    ok(m3.sup && m3.sup.toRev === 2, "(전제) 두 번째 재변환 대기를 적은 직후 끊김(" + (m3.sup && m3.sup.toRev) + ")");
    const id3 = addRebased(m3, false);
    // 끊긴 뒤에는 근거 파일이 더 바뀌지 않음(낡음 주입 없음) → 재변환한 제안이 정상 적용 — 상한 정리가 대신 치워 주지 않는 길
    const outs3 = [];
    for (let k = 0; k < 3 && ME.readEnrichJob(m3.ws).job.phase !== "done"; k++) outs3.push(ME.runEnrich(m3.ws, baseOpts(m3.ws, adapterOf(m3.nid))).outcome);
    const j3 = ME.readEnrichJob(m3.ws).job, a3 = j3.attempts[j3.attempts.length - 1];
    const row3 = ME.readDeferred(m3.ws).data.records.find((x) => x.patchId === id3);
    const sum3 = ME.enrichOutcomeSummary(j3, ME.deferredSummary(m3.ws, j3.mapId));
    ok(j3.phase === "done" && lifecycleOf(m3, id3) === "expired" && !(a3.droppedItems || []).length && evNotes(m3.ws, m3.nid).filter((n) => n === "stale").length === 1, "낮은 세대 — 새 번호 제안 만료 뒤 재변환한 제안이 한 번만 적용(" + outs3.join(",") + " · 제안 " + lifecycleOf(m3, id3) + " · " + j3.phase + " · 지도 반영 " + evNotes(m3.ws, m3.nid).filter((n) => n === "stale").length + ")");
    // 그 행은 그 자리에서 낡음으로 닫힘 — 끝난 작업에 확인 대기로 남지 않고, 다음 실행이 '대체됨' 만료를 '기각'으로 세지도 않음
    ok(row3 && row3.phase === "stale" && row3.terminalOutcome === undefined && sum3.rejected === 0 && sum3.awaiting === 0 && sum3.applied === 2, "만료한 새 번호 제안의 행=낡음 · 적용 2 · 기각 0 · 확인 대기 0(" + JSON.stringify({ phase: row3 && row3.phase, out: row3 && row3.terminalOutcome, applied: sum3.applied, rejected: sum3.rejected, aw: sum3.awaiting }) + ")");

    // 같은 항목 자리에 다른 번호 제안 하나를 임의 상태로 놓기(제안 파일 + 확인 대기 행)
    const putSib = (m, lifecycle, rowOver, pendOver) => {
      const dirs = MP.dirsFor(m.ws, m.j.mapId);
      const old = JSON.parse(fs.readFileSync(path.join(dirs.pending, m.sup.fromPatchId + ".json"), "utf8"));
      const id = crypto.randomUUID(), np = { ...old.patch, patchId: id };
      fs.writeFileSync(path.join(dirs.pending, id + ".json"), JSON.stringify({ ...old, patch: np, lifecycle, classification: "verifier-resolved", ...(pendOver || {}) }, null, 1));
      const now = new Date().toISOString(), cur = ME.readDeferred(m.ws).data;
      const row = { mapId: m.j.mapId, patchId: id, opHash: PM.opHashOf(np), jobKey: m.j.jobKey, jobRunId: ME.jobRunIdOf(m.j), attemptId: m.a.attemptId, itemIndex: m.a.cursor.nextIndex, framing: "resolution", retryGeneration: 0, history: [], createdAt: now, updatedAt: now, phase: "waiting", reason: "cas-stale", ...(rowOver || {}) };
      fs.mkdirSync(path.dirname(ME.deferredFileFor(m.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, row] }, null, 1));
      return id;
    };
    const rowOf = (m, id) => ME.readDeferred(m.ws).data.records.find((x) => x.patchId === id);
    // (라) 연달아 두 번 재기반(옛 번호 → 가운데 번호 → 마지막 번호): 가운데 번호는 행만 낡음으로 닫히고 제안은 열린 채 — 둘 다 만료돼야 함(구현 검증 5회차)
    const m4 = cutAt("rebase-twice", 3);
    const idB = putSib(m4, "classified", { phase: "stale", reason: "cas-stale", rebasedFrom: m4.sup.fromPatchId });
    const idC = putSib(m4, "classified", { phase: "waiting", reason: "cas-stale", rebasedFrom: idB });
    const outs4 = runUntilDone(m4);
    const j4 = ME.readEnrichJob(m4.ws).job, a4 = j4.attempts[j4.attempts.length - 1];
    ok(j4.phase === "done" && lifecycleOf(m4, idB) === "expired" && lifecycleOf(m4, idC) === "expired" && rowOf(m4, idC).phase === "stale" && (a4.droppedItems || []).length === 1, "두 번 재기반 — 가운데·마지막 번호 제안 모두 만료 · 작업 끝남(" + outs4.join(",") + " · 가운데 " + lifecycleOf(m4, idB) + " · 마지막 " + lifecycleOf(m4, idC) + ")");
    // (마) 다른 번호 제안에 끝난 프로그램의 선점이 남음(만료 요청이 '바쁨') → 그것 때문에 작업이 맴돌지 않음 · 행은 닫힘(그 제안은 다시 적용되지 않음 · 남은 선점 거두기는 4-가-2 ③)
    const m5 = cutAt("rebase-claimed", 3);
    const idD = putSib(m5, "claimed", { phase: "waiting", reason: "cas-stale", rebasedFrom: m5.sup.fromPatchId }, { claim: { pid: 999999, token: "dead-claim", decisionId: crypto.randomUUID(), at: new Date().toISOString() } });
    const outs5 = runUntilDone(m5);
    const j5 = ME.readEnrichJob(m5.ws).job, a5 = j5.attempts[j5.attempts.length - 1];
    const sum5 = ME.enrichOutcomeSummary(j5, ME.deferredSummary(m5.ws, j5.mapId));
    ok(j5.phase === "done" && rowOf(m5, idD).phase === "stale" && sum5.awaiting === 0 && (a5.droppedItems || []).length === 1 && evNotes(m5.ws, m5.nid).includes("ok"), "남은 선점이 있어도 맴돌지 않고 끝남 · 그 행 닫힘 · 확인 대기 0(" + outs5.join(",") + " · " + j5.phase + " · 행 " + rowOf(m5, idD).phase + " · 제안 " + lifecycleOf(m5, idD) + ")");
    // (바) 다른 번호 제안의 행 닫기 쓰기가 한 번 실패 → 그 제안은 아직 만료하지 않음(행 먼저) · 작업 열린 채 → 다음 실행이 끝냄 · 없던 기각이 기록되지 않음
    const m6 = cutAt("rebase-rowfail", 2);
    const idE = putSib(m6, "classified", { phase: "waiting", reason: "cas-stale", rebasedFrom: m6.sup.fromPatchId });
    const origAw6 = CL.atomicWrite; let armed6 = true;
    CL.atomicWrite = function (file) { if (armed6 && String(file) === String(ME.deferredFileFor(m6.ws)) && /settleDeferred/.test(new Error().stack || "")) { armed6 = false; return false; } return origAw6.apply(this, arguments); };
    let r6; try { r6 = ME.runEnrich(m6.ws, baseOpts(m6.ws, adapterOf(m6.nid))); } finally { CL.atomicWrite = origAw6; }
    const j6a = ME.readEnrichJob(m6.ws).job;
    ok(armed6 === false && j6a.phase === "open" && lifecycleOf(m6, idE) === "classified" && rowOf(m6, idE).phase === "waiting", "행 닫기 실패 → 제안은 아직 그대로 · 작업 열린 채(" + r6.outcome + "/" + (r6.reason || "") + " · " + j6a.phase + " · 제안 " + lifecycleOf(m6, idE) + " · 행 " + rowOf(m6, idE).phase + ")");
    const outs6 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m6.ws).job.phase !== "done"; k++) outs6.push(ME.runEnrich(m6.ws, baseOpts(m6.ws, adapterOf(m6.nid))).outcome);
    const j6 = ME.readEnrichJob(m6.ws).job;
    const sum6 = ME.enrichOutcomeSummary(j6, ME.deferredSummary(m6.ws, j6.mapId));
    ok(j6.phase === "done" && lifecycleOf(m6, idE) === "expired" && rowOf(m6, idE).phase === "stale" && rowOf(m6, idE).terminalOutcome === undefined && sum6.rejected === 0 && sum6.applied === 2, "다음 실행이 끝냄 — 적용 2 · 기각 0(" + outs6.join(",") + " · " + JSON.stringify({ applied: sum6.applied, rejected: sum6.rejected, row: rowOf(m6, idE).phase }) + ")");
  }

  console.log("[11] 뿌리 막기 — 작업이 '다시 만들기 대기'로 쥔 항목의 확인 대기 행은 시작 단계가 건드리지 않음(다른 번호 제안이 생기지 않음 · 구현 검증 6회차)");
  {
    const crypto = require("crypto");
    const cut = (tag, K) => {
      const m = mkEnrich(tag);
      const origEx = MP.expirePendingPatch; let n = 0;
      MP.expirePendingPatch = function () { n++; if (n === K) return { ok: false, reason: "busy" }; return origEx.apply(this, arguments); };
      try { withStaleFirst(m.ws, () => ME.runEnrich(m.ws, baseOpts(m.ws, adapterOf(m.nid)))); } finally { MP.expirePendingPatch = origEx; }
      const j = ME.readEnrichJob(m.ws).job, a = j.attempts[j.attempts.length - 1];
      return { ...m, j, a, sup: a.cursor && a.cursor.super, pend: MP.dirsFor(m.ws, j.mapId).pending };
    };
    // 진행 자리가 아는 번호(옛 번호)의 제안을 '확인이 필요한 제안'으로 두고, 그 번호의 확인 대기 행(기다림 · 요청 이력 없음)을 놓는다 — 사람의 '확인 대기 다시 시도'가 판정을 요청할 수 있는 꼴
    const ownRow = (m) => {
      const pf = path.join(m.pend, m.sup.fromPatchId + ".json");
      const old = JSON.parse(fs.readFileSync(pf, "utf8"));
      fs.writeFileSync(pf, JSON.stringify({ ...old, lifecycle: "classified", classification: "verifier-resolved" }, null, 1));
      const now = new Date().toISOString(), cur = ME.readDeferred(m.ws).data;
      fs.mkdirSync(path.dirname(ME.deferredFileFor(m.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId: m.j.mapId, patchId: m.sup.fromPatchId, opHash: m.sup.fromOpHash, jobKey: m.j.jobKey, jobRunId: ME.jobRunIdOf(m.j), attemptId: m.a.attemptId, itemIndex: m.a.cursor.nextIndex, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1));
    };
    const rowA = (m) => ME.readDeferred(m.ws).data.records.find((x) => x.patchId === m.sup.fromPatchId);
    const withVerifier = (m, extra) => { let asks = 0; const o = { ...baseOpts(m.ws, adapterOf(m.nid)), trigger: "retry", askVerifier: () => { asks++; return { verdict: "support", claims: [] }; }, ...(extra || {}) }; return { o, asks: () => asks }; };
    // (가) 열린 작업 · 세 번째 재변환 대기 직후 끊김 → 사람의 '확인 대기 다시 시도'
    const m1 = cut("own-open", 3);
    ownRow(m1);
    const before1 = new Set(fs.readdirSync(m1.pend));
    const v1 = withVerifier(m1);
    const r1 = withStaleFirst(m1.ws, () => ME.runEnrich(m1.ws, v1.o)).r;
    const j1 = ME.readEnrichJob(m1.ws).job, a1 = j1.attempts[j1.attempts.length - 1];
    const added1 = fs.readdirSync(m1.pend).filter((f) => !before1.has(f)).length;
    ok(v1.asks() === 0 && added1 === 1, "그 항목은 판정 요청도 다른 번호 제안도 없음(판정 요청 " + v1.asks() + " · 새 제안 파일 " + added1 + " = 뒤 항목 것 하나)");
    ok(j1.phase === "done" && rowA(m1).phase === "stale" && (a1.droppedItems || []).length === 1 && r1.reason !== "deferred-retry", "같은 실행에서 진행 자리가 그 항목을 빼고 끝냄 · 그 행 닫힘(" + r1.outcome + "/" + (r1.reason || "") + " · " + j1.phase + " · 행 " + rowA(m1).phase + ")");
    // (나) 옛 판으로 보류된 작업(다시 시도 전) → 시작 단계가 그 항목의 행을 건드리지 않음(다른 번호 제안이 미리 생기지 않음)
    const m2 = cut("own-parked", 3);
    ownRow(m2);
    ME.updateEnrichJob(m2.ws, (jj) => jj && { ...jj, phase: "parked", parkedReason: "rev-exhausted", finishedAt: new Date().toISOString() });
    const before2 = new Set(fs.readdirSync(m2.pend));
    const v2 = withVerifier(m2);
    const r2 = withStaleFirst(m2.ws, () => ME.runEnrich(m2.ws, v2.o)).r;
    ok(v2.asks() === 0 && fs.readdirSync(m2.pend).filter((f) => !before2.has(f)).length === 0 && rowA(m2).phase === "waiting", "보류된 작업의 그 항목 행도 그대로(판정 요청 " + v2.asks() + " · 행 " + rowA(m2).phase + " · " + r2.outcome + "/" + (r2.reason || "") + ")");
    // 사람의 '다시 시도'(작업 열기) 뒤에는 진행 자리가 그 항목을 빼고 끝까지
    ME.updateEnrichJob(m2.ws, (jj) => (jj && jj.phase === "parked" ? ME.reopenForRetry(jj, "manual") : null));
    const outs2 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m2.ws).job.phase !== "done"; k++) outs2.push(withStaleFirst(m2.ws, () => ME.runEnrich(m2.ws, baseOpts(m2.ws, adapterOf(m2.nid)))).r.outcome);
    ok(ME.readEnrichJob(m2.ws).job.phase === "done" && rowA(m2).phase === "stale", "다시 시도 뒤 끝남 · 그 행 닫힘(" + outs2.join(",") + ")");
    // (다) 다른 항목(이미 지나간 자리)의 확인 대기 행은 종전대로 시작 단계가 처리 — 뿌리 막기는 그 항목 자리만
    const m3 = cut("own-other", 3);
    ownRow(m3);
    const d3 = ME.readDeferred(m3.ws).data;
    fs.writeFileSync(ME.deferredFileFor(m3.ws), JSON.stringify({ ...d3, records: d3.records.map((r) => r.patchId === m3.sup.fromPatchId ? { ...r, itemIndex: m3.a.cursor.nextIndex + 5 } : r) }, null, 1)); // 같은 행을 '다른 항목 자리'로
    const v3 = withVerifier(m3);
    withStaleFirst(m3.ws, () => ME.runEnrich(m3.ws, v3.o));
    ok(v3.asks() === 1, "다른 항목 자리의 행은 종전대로 판정 요청(" + v3.asks() + ")");
    // (라) 이미 있는 다른 번호 제안들(옛 판이 만든 상태): 마지막 번호가 적용으로 닫혀 있어도 가운데 번호는 닫고 만료 · 그 항목은 적용으로 채움
    const m4 = cut("own-legacy-chain", 3);
    const putSib2 = (m, lifecycle, rowOver) => {
      const old = JSON.parse(fs.readFileSync(path.join(m.pend, m.sup.fromPatchId + ".json"), "utf8"));
      const id = crypto.randomUUID(), np = { ...old.patch, patchId: id };
      fs.writeFileSync(path.join(m.pend, id + ".json"), JSON.stringify({ ...old, patch: np, lifecycle, classification: "verifier-resolved" }, null, 1));
      const now = new Date().toISOString(), cur = ME.readDeferred(m.ws).data;
      fs.mkdirSync(path.dirname(ME.deferredFileFor(m.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId: m.j.mapId, patchId: id, opHash: PM.opHashOf(np), jobKey: m.j.jobKey, jobRunId: ME.jobRunIdOf(m.j), attemptId: m.a.attemptId, itemIndex: m.a.cursor.nextIndex, framing: "resolution", retryGeneration: 0, history: [], createdAt: now, updatedAt: now, ...rowOver }] }, null, 1));
      return id;
    };
    const idB = putSib2(m4, "classified", { phase: "stale", reason: "cas-stale" });
    const idC = putSib2(m4, "resolved", { phase: "settled", reason: "settled", terminalOutcome: "applied" });
    const outs4 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m4.ws).job.phase !== "done"; k++) outs4.push(withStaleFirst(m4.ws, () => ME.runEnrich(m4.ws, baseOpts(m4.ws, adapterOf(m4.nid)))).r.outcome);
    const j4 = ME.readEnrichJob(m4.ws).job, a4 = j4.attempts[j4.attempts.length - 1];
    const lcB = JSON.parse(fs.readFileSync(path.join(m4.pend, idB + ".json"), "utf8")).lifecycle;
    ok(j4.phase === "done" && lcB === "expired" && a4.cursor.appliedPatchIds.includes(idC) && !(a4.droppedItems || []).length, "마지막 번호 적용 + 가운데 번호 열림 → 가운데 번호 만료 · 그 항목 적용으로 채움(" + outs4.join(",") + " · 가운데 " + lcB + " · 제외 " + (a4.droppedItems || []).length + ")");
    // (마) 이미 있는 다른 번호 제안의 만료 요청이 한 번 일시 실패(파일을 잠깐 못 읽음) → 다시 해서 만료 · 작업은 끝까지
    const m5 = cut("own-legacy-flaky", 3);
    const idF = putSib2(m5, "classified", { phase: "waiting", reason: "cas-stale" });
    const origEx5 = MP.expirePendingPatch; let flaky = 0;
    MP.expirePendingPatch = function (repo, mapId, patchId) { if (patchId === idF && flaky === 0) { flaky++; return { ok: false, reason: "conflict", error: "pending 판독 실패(unreadable)" }; } return origEx5.apply(this, arguments); };
    const outs5 = [];
    try { for (let k = 0; k < 3 && ME.readEnrichJob(m5.ws).job.phase !== "done"; k++) outs5.push(withStaleFirst(m5.ws, () => ME.runEnrich(m5.ws, baseOpts(m5.ws, adapterOf(m5.nid)))).r.outcome); } finally { MP.expirePendingPatch = origEx5; }
    const lcF = JSON.parse(fs.readFileSync(path.join(m5.pend, idF + ".json"), "utf8")).lifecycle;
    ok(flaky === 1 && ME.readEnrichJob(m5.ws).job.phase === "done" && lcF === "expired", "만료 요청 한 번 일시 실패 → 다시 해서 만료 · 작업 끝남(" + outs5.join(",") + " · 제안 " + lcF + ")");

    // ── 구현 검증 7회차 ──
    const lc = (m, id) => JSON.parse(fs.readFileSync(path.join(m.pend, id + ".json"), "utf8")).lifecycle;
    const rowById = (m, id) => ME.readDeferred(m.ws).data.records.find((x) => x.patchId === id);
    const awaitingOf = (m) => { const j = ME.readEnrichJob(m.ws).job; return ME.enrichOutcomeSummary(j, ME.deferredSummary(m.ws, j.mapId)).awaiting; };
    const runPlain = (m) => { const outs = []; for (let k = 0; k < 3 && ME.readEnrichJob(m.ws).job.phase !== "done"; k++) outs.push(ME.runEnrich(m.ws, baseOpts(m.ws, adapterOf(m.nid))).outcome); return outs; };
    // (바) 다른 번호 제안이 실제로 적용을 마쳤는데(지도·결정·완료 영수증 기록) 제안 종결만 못 쓰고 끊김 → '선점됨'으로 남음 → 그 항목은 뺀 것이 아니라 적용으로 채워야 함
    const m6 = cut("own-claimed-applied", 3);
    const old6 = JSON.parse(fs.readFileSync(path.join(m6.pend, m6.sup.fromPatchId + ".json"), "utf8"));
    const idG = crypto.randomUUID(), np6 = { ...old6.patch, patchId: idG };
    fs.writeFileSync(path.join(m6.pend, idG + ".json"), JSON.stringify({ ...old6, patch: np6 }, null, 1)); // 같은 항목의 다른 번호 제안(실제로 적용할 수 있는 꼴 그대로)
    const origAw6 = CL.atomicWrite; let cutWrite = 0;
    CL.atomicWrite = function (file, body) { if (String(file).endsWith(idG + ".json") && /"lifecycle":\s*"resolved"/.test(String(body))) { cutWrite++; return false; } return origAw6.apply(this, arguments); }; // 적용 끝의 제안 종결 쓰기만 실패(=그 직전에 끊김)
    try { MP.applyPatch(m6.ws, m6.j.mapId, idG, { preCutover: true }); } finally { CL.atomicWrite = origAw6; }
    const pend6 = JSON.parse(fs.readFileSync(path.join(m6.pend, idG + ".json"), "utf8"));
    fs.writeFileSync(path.join(m6.pend, idG + ".json"), JSON.stringify({ ...pend6, classification: "verifier-resolved" }, null, 1)); // 확인이 필요한 제안이었던 꼴(재기반 대상은 늘 이 분류)
    { const now = new Date().toISOString(), cur = ME.readDeferred(m6.ws).data; fs.mkdirSync(path.dirname(ME.deferredFileFor(m6.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m6.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId: m6.j.mapId, patchId: idG, opHash: PM.opHashOf(np6), jobKey: m6.j.jobKey, jobRunId: ME.jobRunIdOf(m6.j), attemptId: m6.a.attemptId, itemIndex: m6.a.cursor.nextIndex, framing: "resolution", phase: "waiting", reason: "cas-stale", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1)); }
    ok(cutWrite >= 1 && pend6.lifecycle === "claimed" && evNotes(m6.ws, m6.nid).filter((n) => n === "stale").length === 1, "(전제) 다른 번호 제안이 지도에 적용됐고 제안은 '선점됨'으로 남음(" + pend6.lifecycle + " · 지도 반영 " + evNotes(m6.ws, m6.nid).filter((n) => n === "stale").length + ")");
    MB.ensureQueue(m6.ws, PM); // 지도가 바뀌었으니 대기표를 지금 지도에 맞춤(평소에는 지도 준비 단계가 함)
    const outs6 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m6.ws).job.phase !== "done"; k++) { const r = ME.runEnrich(m6.ws, baseOpts(m6.ws, adapterOf(m6.nid))); outs6.push(r.outcome + (r.reason ? "/" + r.reason : "")); }
    const j6 = ME.readEnrichJob(m6.ws).job, a6 = j6.attempts[j6.attempts.length - 1];
    ok(j6.phase === "done" && a6.cursor.appliedPatchIds.includes(idG) && !(a6.droppedItems || []).length && lc(m6, idG) === "resolved" && rowById(m6, idG).terminalOutcome === "applied" && awaitingOf(m6) === 0, "적용을 마친 선점 → 그 항목을 적용으로 채움 · 제외 0 · 제안 종결 보충(" + outs6.join(",") + " · 제외 " + (a6.droppedItems || []).length + " · 제안 " + lc(m6, idG) + " · 행 " + rowById(m6, idG).terminalOutcome + ")");
    // (사) 시작 단계가 작업 기록을 한 번 못 읽음 → '재변환 대기 없음'으로 읽지 않고 이번 실행의 확인 대기 처리를 하지 않음(그 항목이 다른 번호로 다시 만들어지지 않음) → 다음 실행이 끝냄
    const m7 = cut("own-unreadable", 3);
    ownRow(m7);
    const jobFile7 = ME.jobFileFor(m7.ws), before7 = new Set(fs.readdirSync(m7.pend));
    const v7 = withVerifier(m7);
    const origRead7 = fs.readFileSync; let miss7 = 0;
    fs.readFileSync = function (p) { if (miss7 === 0 && String(p) === String(jobFile7) && /superPendingSlot/.test(new Error().stack || "")) { miss7++; const e = new Error("EBUSY: 시험"); e.code = "EBUSY"; throw e; } return origRead7.apply(this, arguments); };
    let r7; try { r7 = withStaleFirst(m7.ws, () => ME.runEnrich(m7.ws, v7.o)).r; } finally { fs.readFileSync = origRead7; }
    ok(miss7 === 1 && v7.asks() === 0 && fs.readdirSync(m7.pend).filter((f) => !before7.has(f)).length === 0 && rowA(m7).phase === "waiting" && ME.readEnrichJob(m7.ws).job.phase === "open", "작업 기록을 못 읽은 실행 — 판정 요청 0 · 새 제안 0 · 그 행 그대로 · 작업 열린 채(" + r7.outcome + "/" + (r7.reason || "") + ")");
    const outs7 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m7.ws).job.phase !== "done"; k++) outs7.push(withStaleFirst(m7.ws, () => ME.runEnrich(m7.ws, baseOpts(m7.ws, adapterOf(m7.nid)))).r.outcome);
    ok(ME.readEnrichJob(m7.ws).job.phase === "done" && rowA(m7).phase === "stale", "다음 실행이 끝냄(" + outs7.join(",") + ")");
    // (아) 옛 판이 넘긴 상태 ①: 진행 자리가 아는 번호는 이미 적용 완료 · 다른 번호 제안은 열린 채(행 기다림) → 적용으로 채우되 다른 번호는 닫고 만료 · 끝난 작업에 확인 대기 0
    const m8 = cut("own-self-applied", 3);
    { const pf = path.join(m8.pend, m8.sup.fromPatchId + ".json"); const o8 = JSON.parse(fs.readFileSync(pf, "utf8")); fs.writeFileSync(pf, JSON.stringify({ ...o8, lifecycle: "resolved", resolvedAt: new Date().toISOString() }, null, 1)); }
    const idH = putSib2(m8, "classified", { phase: "waiting", reason: "cas-stale" });
    const outs8 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m8.ws).job.phase !== "done"; k++) outs8.push(withStaleFirst(m8.ws, () => ME.runEnrich(m8.ws, baseOpts(m8.ws, adapterOf(m8.nid)))).r.outcome);
    const j8 = ME.readEnrichJob(m8.ws).job, a8 = j8.attempts[j8.attempts.length - 1];
    ok(j8.phase === "done" && a8.cursor.appliedPatchIds.includes(m8.sup.fromPatchId) && lc(m8, idH) === "expired" && rowById(m8, idH).phase === "stale" && awaitingOf(m8) === 0, "아는 번호가 이미 적용 + 다른 번호 열림 → 다른 번호 닫고 만료 · 확인 대기 0(" + outs8.join(",") + " · 다른 번호 " + lc(m8, idH) + "/" + rowById(m8, idH).phase + " · 확인 대기 " + awaitingOf(m8) + ")");
    // (자) 옛 판이 넘긴 상태 ②: 다른 번호가 적용으로 닫힘 · 아는 번호는 만료됐는데 그 행이 열린 채(응답 받음) → 적용으로 채우고 아는 번호의 행도 닫음 · 확인 대기 0
    const m9 = cut("own-sib-applied-rowopen", 3);
    { const now = new Date().toISOString(), cur = ME.readDeferred(m9.ws).data; fs.mkdirSync(path.dirname(ME.deferredFileFor(m9.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m9.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId: m9.j.mapId, patchId: m9.sup.fromPatchId, opHash: m9.sup.fromOpHash, jobKey: m9.j.jobKey, jobRunId: ME.jobRunIdOf(m9.j), attemptId: m9.a.attemptId, itemIndex: m9.a.cursor.nextIndex, framing: "resolution", phase: "answered", reason: "answered", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1)); }
    const idI = putSib2(m9, "resolved", { phase: "settled", reason: "settled", terminalOutcome: "applied" });
    const outs9 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m9.ws).job.phase !== "done"; k++) outs9.push(withStaleFirst(m9.ws, () => ME.runEnrich(m9.ws, baseOpts(m9.ws, adapterOf(m9.nid)))).r.outcome);
    const j9 = ME.readEnrichJob(m9.ws).job, a9 = j9.attempts[j9.attempts.length - 1];
    ok(j9.phase === "done" && a9.cursor.appliedPatchIds.includes(idI) && rowA(m9).phase === "stale" && awaitingOf(m9) === 0, "다른 번호 적용 + 아는 번호의 행 열림 → 그 행도 닫음 · 확인 대기 0(" + outs9.join(",") + " · 아는 번호 행 " + rowA(m9).phase + " · 확인 대기 " + awaitingOf(m9) + ")");
    // (차) 안전: 적용 전에 끊긴 선점(완료 기록 없음)이고 답 없이도 적용되는 분류(자동)인 다른 번호 제안 → 거두기가 적용 함수에 묻지 않는다(물으면 실제로 적용돼 버림) · 선점만 풀고 만료(4-가-2 ③) · 그 항목은 빠지고 지도는 그대로
    const m10 = cut("own-claimed-auto", 3);
    const old10 = JSON.parse(fs.readFileSync(path.join(m10.pend, m10.sup.fromPatchId + ".json"), "utf8"));
    const idJ = crypto.randomUUID(), np10 = { ...old10.patch, patchId: idJ };
    fs.writeFileSync(path.join(m10.pend, idJ + ".json"), JSON.stringify({ ...old10, patch: np10, lifecycle: "claimed", claim: { pid: 999999, token: "deadclaim00000001", claimedAt: new Date().toISOString(), decisionId: crypto.randomUUID() } }, null, 1));
    { const now = new Date().toISOString(), cur = ME.readDeferred(m10.ws).data; fs.mkdirSync(path.dirname(ME.deferredFileFor(m10.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m10.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId: m10.j.mapId, patchId: idJ, opHash: PM.opHashOf(np10), jobKey: m10.j.jobKey, jobRunId: ME.jobRunIdOf(m10.j), attemptId: m10.a.attemptId, itemIndex: m10.a.cursor.nextIndex, framing: "resolution", phase: "waiting", reason: "cas-stale", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1)); }
    const outs10 = runPlain(m10);
    const j10 = ME.readEnrichJob(m10.ws).job, a10 = j10.attempts[j10.attempts.length - 1];
    ok(old10.classification === "auto" && j10.phase === "done" && !evNotes(m10.ws, m10.nid).includes("stale") && (a10.droppedItems || []).length === 1 && lc(m10, idJ) === "expired", "적용 전 선점(자동 분류)은 적용하지 않고 거둬서 만료 — 지도 그대로 · 그 항목 제외(" + outs10.join(",") + " · 분류 " + old10.classification + " · 지도에 반영 " + evNotes(m10.ws, m10.nid).includes("stale") + " · 제안 " + lc(m10, idJ) + ")");
  }

  console.log("[12] 모르면 정하지 않는다 — 지금 못 읽는 것을 '적용 안 됨·없음'으로 읽어 그 항목을 끝내지 않음(구현 검증 8회차)");
  {
    const crypto = require("crypto");
    const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");
    const cut = (tag, K) => {
      const m = mkEnrich(tag);
      const origEx = MP.expirePendingPatch; let n = 0;
      MP.expirePendingPatch = function () { n++; if (n === K) return { ok: false, reason: "busy" }; return origEx.apply(this, arguments); };
      try { withStaleFirst(m.ws, () => ME.runEnrich(m.ws, baseOpts(m.ws, adapterOf(m.nid)))); } finally { MP.expirePendingPatch = origEx; }
      const j = ME.readEnrichJob(m.ws).job, a = j.attempts[j.attempts.length - 1];
      return { ...m, j, a, sup: a.cursor && a.cursor.super, pend: MP.dirsFor(m.ws, j.mapId).pending };
    };
    const lc = (m, id) => JSON.parse(fs.readFileSync(path.join(m.pend, id + ".json"), "utf8")).lifecycle;
    const addRow = (m, patchId, opHash, over) => { const now = new Date().toISOString(), cur = ME.readDeferred(m.ws).data; fs.mkdirSync(path.dirname(ME.deferredFileFor(m.ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(m.ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [...cur.records, { mapId: m.j.mapId, patchId, opHash, jobKey: m.j.jobKey, jobRunId: ME.jobRunIdOf(m.j), attemptId: m.a.attemptId, itemIndex: m.a.cursor.nextIndex, framing: "resolution", phase: "waiting", reason: "cas-stale", retryGeneration: 0, history: [], createdAt: now, updatedAt: now, ...(over || {}) }] }, null, 1)); };
    // 실제 적용 함수로 적용하되 마지막 '제안 종결' 쓰기만 실패(=그 직전에 끊김) → 지도·완료 영수증은 있고 제안은 선점됨. 그 뒤 '확인이 필요한 제안' 꼴로.
    const applyButCut = (m, patchId) => {
      const origAw = CL.atomicWrite;
      CL.atomicWrite = function (file, body) { if (String(file).endsWith(patchId + ".json") && /"lifecycle":\s*"resolved"/.test(String(body))) return false; return origAw.apply(this, arguments); };
      try { MP.applyPatch(m.ws, m.j.mapId, patchId, { preCutover: true }); } finally { CL.atomicWrite = origAw; }
      const pf = path.join(m.pend, patchId + ".json"), p = JSON.parse(fs.readFileSync(pf, "utf8"));
      fs.writeFileSync(pf, JSON.stringify({ ...p, classification: "verifier-resolved" }, null, 1));
      MB.ensureQueue(m.ws, PM);
      return p.lifecycle;
    };
    const run1 = (m) => { const r = ME.runEnrich(m.ws, baseOpts(m.ws, adapterOf(m.nid))); return r.outcome + (r.reason ? "/" + r.reason : ""); };
    const runMore = (m) => { const outs = []; for (let k = 0; k < 3 && ME.readEnrichJob(m.ws).job.phase !== "done"; k++) outs.push(run1(m)); return outs; };
    // (가) 진행 자리가 아는 번호(옛 번호) 자체가 적용을 마친 뒤 선점으로 남음(옛 판이 넘긴 상태) → 'expire-busy'로 맴돌지 않고 적용으로 채움
    const m1 = cut("self-claimed-applied", 3);
    const lc1 = applyButCut(m1, m1.sup.fromPatchId);
    const outs1 = runMore(m1);
    const j1 = ME.readEnrichJob(m1.ws).job, a1 = j1.attempts[j1.attempts.length - 1];
    ok(lc1 === "claimed" && j1.phase === "done" && a1.cursor.appliedPatchIds.includes(m1.sup.fromPatchId) && !(a1.droppedItems || []).length && !outs1.some((x) => /expire-busy/.test(x)), "아는 번호가 적용을 마친 선점 → 적용으로 채움 · 맴돌지 않음(" + outs1.join(",") + " · 제외 " + (a1.droppedItems || []).length + ")");
    // (나) 다른 번호가 적용을 마친 선점인데 '적용 완료인지' 확인이 지금 안 됨(완료 기록을 잠깐 못 읽음) → 빼지 않고 이번 실행만 멈춤 → 다음 실행이 적용으로 채움
    const m2 = cut("sib-probe-uncertain", 3);
    const old2 = JSON.parse(fs.readFileSync(path.join(m2.pend, m2.sup.fromPatchId + ".json"), "utf8"));
    const idB = crypto.randomUUID(), np2 = { ...old2.patch, patchId: idB };
    fs.writeFileSync(path.join(m2.pend, idB + ".json"), JSON.stringify({ ...old2, patch: np2 }, null, 1));
    applyButCut(m2, idB); addRow(m2, idB, PM.opHashOf(np2));
    const receipt2 = path.join(MP.dirsFor(m2.ws, m2.j.mapId).walComplete, JSON.parse(fs.readFileSync(path.join(m2.pend, idB + ".json"), "utf8")).claim.decisionId + ".json");
    const origRead2 = fs.readFileSync; let unc2 = 0; // 첫 실행 내내 그 완료 기록만 '사용 중'으로 못 읽음
    fs.readFileSync = function (p) { if (String(p) === receipt2) { unc2++; const e = new Error("EBUSY: 시험"); e.code = "EBUSY"; throw e; } return origRead2.apply(this, arguments); };
    let first2; try { first2 = run1(m2); } finally { fs.readFileSync = origRead2; }
    const j2a = ME.readEnrichJob(m2.ws).job, a2a = j2a.attempts[j2a.attempts.length - 1];
    ok(unc2 >= 1 && /read-uncertain/.test(first2) && j2a.phase === "open" && !(a2a.droppedItems || []).length, "확인이 지금 안 됨 → 빼지 않고 이번 실행만 멈춤(" + first2 + " · " + j2a.phase + " · 제외 " + (a2a.droppedItems || []).length + ")");
    const outs2 = runMore(m2);
    const j2 = ME.readEnrichJob(m2.ws).job, a2 = j2.attempts[j2.attempts.length - 1];
    ok(j2.phase === "done" && a2.cursor.appliedPatchIds.includes(idB) && !(a2.droppedItems || []).length, "다음 실행이 적용으로 채움(" + outs2.join(",") + ")");
    // (다) 다른 번호 제안의 만료 요청이 그 실행 내내 '지금 못 읽음' → 그 항목을 빼지 않고 이번 실행만 멈춤 → 다음 실행이 이어 감
    const m3 = cut("sib-expire-unreadable", 3);
    const old3 = JSON.parse(fs.readFileSync(path.join(m3.pend, m3.sup.fromPatchId + ".json"), "utf8"));
    const idC = crypto.randomUUID(), np3 = { ...old3.patch, patchId: idC };
    fs.writeFileSync(path.join(m3.pend, idC + ".json"), JSON.stringify({ ...old3, patch: np3, classification: "verifier-resolved" }, null, 1));
    addRow(m3, idC, PM.opHashOf(np3));
    const origEx3 = MP.expirePendingPatch; let hold3 = true, hits3 = 0;
    MP.expirePendingPatch = function (repo, mapId, patchId) { if (hold3 && patchId === idC) { hits3++; return { ok: false, reason: "conflict", error: "pending 판독 실패(unreadable)" }; } return origEx3.apply(this, arguments); };
    let first3; try { first3 = withStaleFirst(m3.ws, () => ME.runEnrich(m3.ws, baseOpts(m3.ws, adapterOf(m3.nid)))).r; hold3 = false; } finally { MP.expirePendingPatch = origEx3; }
    const j3a = ME.readEnrichJob(m3.ws).job, a3a = j3a.attempts[j3a.attempts.length - 1];
    ok(hits3 === 3 && first3.reason === "read-uncertain" && j3a.phase === "open" && !(a3a.droppedItems || []).length, "세 번 다 못 읽음 → 빼지 않고 이번 실행만 멈춤(" + first3.outcome + "/" + first3.reason + " · 시도 " + hits3 + " · " + j3a.phase + ")");
    const outs3 = []; for (let k = 0; k < 3 && ME.readEnrichJob(m3.ws).job.phase !== "done"; k++) outs3.push(withStaleFirst(m3.ws, () => ME.runEnrich(m3.ws, baseOpts(m3.ws, adapterOf(m3.nid)))).r.outcome);
    ok(ME.readEnrichJob(m3.ws).job.phase === "done" && lc(m3, idC) === "expired", "다음 실행이 이어 감 — 그 제안 만료 · 작업 끝남(" + outs3.join(",") + " · 제안 " + lc(m3, idC) + ")");
    // (라) 둘째 항목(확인이 필요한 항목)이 세 번 연달아 낡는 동안, 마지막 세대에서 작업 기록 재판독이 한 번 실패 → 확인 대기 행이 엉뚱한 자리(0)로 적히지 않음 → 뺀 뒤 확인 대기 0
    const m4 = mkEnrich("idx-fallback");
    const lbl4 = MR.readTopoExFor(m4.ws).topo.nodes.find((n) => n.id === m4.nid).label;
    const ad4 = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [
      { op: "add_evidence", targetId: m4.nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "ok" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
      { op: "rewrite_label", targetId: m4.nid, payload: { to: { label: lbl4 + "-x" }, expect: { label: lbl4 } }, evidence: [{ file: "src/a.js", quote: "// a" }], claims: [{ file: "src/a.js", quote: "// a", stance: "support" }] },
    ] } });
    const askV4 = () => ({ verdict: "support", claims: [{ file: "src/a.js", contentHash: sha1(fs.readFileSync(path.join(m4.ws, "src", "a.js"), "utf8")), locator: "L1", stance: "support" }] });
    const origAp4 = MP.applyPatch, origRead4 = fs.readFileSync; let rl4 = 0, reads4 = 0, miss4 = 0;
    const jobFile4 = ME.jobFileFor(m4.ws);
    MP.applyPatch = function (repo, mapId, patchId) { try { const pr = JSON.parse(origRead4(path.join(MP.dirsFor(repo, mapId).pending, patchId + ".json"), "utf8")); if (pr.patch && pr.patch.operation === "rewrite_label") { rl4++; return { ok: false, reasonCode: "cas-stale", error: "시험: 근거 파일이 바뀜" }; } } catch { /* 그대로 */ } return origAp4.apply(this, arguments); };
    fs.readFileSync = function (p) { if (String(p) === String(jobFile4) && /at readEnrichJob[^\n]*\n\s+at applyOnePatch/.test(new Error().stack || "")) { reads4++; if (reads4 === 3) { miss4++; const e = new Error("EBUSY: 시험"); e.code = "EBUSY"; throw e; } } return origRead4.apply(this, arguments); };
    let r4; try { r4 = ME.runEnrich(m4.ws, { ...baseOpts(m4.ws, ad4), askVerifier: askV4 }); } finally { MP.applyPatch = origAp4; fs.readFileSync = origRead4; }
    const j4 = ME.readEnrichJob(m4.ws).job, a4 = j4.attempts[j4.attempts.length - 1];
    const rows4 = ME.readDeferred(m4.ws).data.records.filter((x) => x.jobKey === j4.jobKey);
    const sum4 = ME.enrichOutcomeSummary(j4, ME.deferredSummary(m4.ws, j4.mapId));
    ok(rl4 === 3 && miss4 === 1 && rows4.length === 3 && rows4.every((x) => x.itemIndex === 1), "(전제) 확인이 필요한 항목이 세 번 낡음 · 재판독 한 번 실패 · 세 세대 행 모두 둘째 항목 자리(" + rl4 + " · " + miss4 + " · 자리 " + rows4.map((x) => x.itemIndex).join(",") + ")");
    ok(j4.phase === "done" && (a4.droppedItems || []).some((d) => /^rev-exhausted: /.test(d.reason)) && rows4.every((x) => x.phase === "stale") && sum4.awaiting === 0 && sum4.applied === 1, "뺀 뒤 확인 대기 0 · 적용 1(" + r4.outcome + " · " + rows4.map((x) => x.phase).join(",") + " · 확인 대기 " + sum4.awaiting + ")");
  }

  console.log("[3] 실행기 — 재변환 상한에서 작업 전체를 보류하지 않음(소스)");
  {
    const src = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
    ok(!src.includes('parkedReason: "rev-exhausted"'), "rev-exhausted 로 작업을 보류하는 자리 없음");
    ok(src.includes('stage: "rev" });') && src.includes('const code = capDrop ? "rotation-no-candidate" : revDrop ? "rev-exhausted"'), "상한 자리=항목 제외(dropItemAtConvert · 사유 코드 rev-exhausted)");
    const ex = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
    ok(ex.includes('"rev-exhausted": ['), "옛 판 보류 사유 문구는 화면에 그대로(이미 보류된 작업 표시용)");
  }

  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  if (fail) process.exit(1);
}
main();
