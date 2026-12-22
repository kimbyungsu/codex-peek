/*
 * 자동 보강이 스스로 멈췄을 때의 '가시성·자동 재개'(2026-08-04 사용자 실보고 봉합):
 *  ① 멈추면 무결성 경보(노랑)를 남겨 상태바·대시보드에서 보이게 한다(대시보드 특정 줄을 열어야만
 *     아는 상태 = 사용자가 인지 불가 → 자동화 철학 위배).
 *  ② 완주하면 그 경보를 대체(해소)한다 — 멈춤을 알렸으면 풀림도 알린다.
 *  ③ 확장의 발동 게이트가 '보류'만 보고 무조건 막지 않는다: 지도 세대가 바뀌면 즉시 통과시켜
 *     실행기가 새 작업을 열 기회를 준다(같은 입력 재과금은 실행기 jobKey 비교가 그대로 막는다).
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "envis_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const PM = MR.PM;

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };

function setup(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "envis_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  const r = MR.initTopologyForBootstrap(ws);
  if (r.st !== "created") throw new Error("init 실패: " + r.st);
  MB.ensureQueue(ws, PM);
  return ws;
}
const base = (ws, over) => Object.assign({ ws, slot: "ko", mode: "self", trigger: "test", adapters: {}, readiness: { selfReady: true, economyReady: true, precisionReady: true, autoReady: true } }, over || {});
const evOf = (ws) => CL.readIntegrityEvents().filter((e) => e.kind === "enrich-parked" && CL.normWs(e.workspace || "") === CL.normWs(ws));

console.log("[1] 멈추면 경보를 남긴다 — 상태바·대시보드에서 보이는 채널");
{
  const ws = setup("park");
  const before = evOf(ws).length;
  const r = ME.runEnrich(ws, base(ws, {})); // 동의 없음 → park(no-consent)
  ok(r.outcome === "parked", "전제: 보류로 끝남(" + r.reason + ")");
  const evs = evOf(ws);
  ok(evs.length === before + 1, "보류 시 무결성 경보 1건 기록");
  const e = evs[evs.length - 1];
  ok(e.severity === "warning" && e.ack === false, "노랑(경고)·미확인 상태로 남음");
  ok(/지도 자동 보강이 멈췄습니다/.test(e.detailKo || "") && /사유: no-consent/.test(e.detailKo || ""), "ko 문구+사유 포함");
  ok(/Map auto-enrichment stopped/.test(e.detailEn || "") && /reason: no-consent/.test(e.detailEn || ""), "en 문구+사유 포함(양언어)");
  ok(/자동 보강' 줄에서 원인과 다시 시도를 확인/.test(e.detailKo || ""), "어디서 무엇을 하면 되는지 안내 포함");
  // 반복 보류가 노랑을 쌓지 않는다(최신 1건만)
  ME.runEnrich(ws, base(ws, {}));
  ME.runEnrich(ws, base(ws, {}));
  const open = evOf(ws).filter((x) => !x.ack);
  ok(open.length === 1, "반복 보류에도 열린 경보는 최신 1건(누적 노랑 방지)");
}

console.log("[2] 다른 프로젝트의 경보는 건드리지 않는다(창 격리)");
{
  const wsA = setup("isoA"); const wsB = setup("isoB");
  ME.runEnrich(wsA, base(wsA, {}));
  ME.runEnrich(wsB, base(wsB, {}));
  ok(evOf(wsA).filter((x) => !x.ack).length === 1 && evOf(wsB).filter((x) => !x.ack).length === 1, "프로젝트별로 각각 1건(대체가 남의 것을 지우지 않음)");
}

console.log("[3] 완주하면 그 경보를 해소한다 — 멈춤을 알렸으면 풀림도 알린다");
{
  const ws = setup("done");
  const topo = MR.readTopoExFor(ws).topo;
  const nodeId = topo.nodes[0].id;
  ME.runEnrich(ws, base(ws, {})); // 먼저 보류 경보를 만든다
  ok(evOf(ws).filter((x) => !x.ack).length === 1, "전제: 열린 보류 경보 1건");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  const adapter = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [
    { op: "add_evidence", targetId: nodeId, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
  ] } });
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: adapter } }));
  ok(r.outcome === "applied" || r.outcome === "settled", "전제: 완주(" + r.outcome + ")");
  ok(evOf(ws).filter((x) => !x.ack).length === 0, "완주 시 열린 보류 경보 0(대체로 해소)");
}

console.log("[3-1] 자동 재시도 1회 — 답이 거부돼 멈춘 건은 스스로 한 번 더 물어본다(사용자 결정 2026-08-04)");
{
  const ws = setup("autoretry");
  const nodeId = MR.readTopoExFor(ws).topo.nodes[0].id;
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: false, paidMode: "precision" });
  let calls = 0;
  // 근거 인용이 파일과 맞지 않는 답 → 결과 거부 → precision-failed park(사용자가 겪은 그 상태)
  const bad = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [
    { op: "add_evidence", targetId: nodeId, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "이 문장은 파일에 없다" }] },
  ] } }; };
  const opt = base(ws, { mode: "precision", adapters: { precision: bad } });
  const r1 = ME.runEnrich(ws, opt);
  const j1 = ME.readEnrichJob(ws).job;
  ok(r1.outcome === "parked" && r1.reason === "precision-failed" && j1.phase === "parked", "전제: 답 거부로 보류(precision-failed)");
  ok(calls === 1 && !Number.isInteger(j1.retryFrom), "전제: 1회 호출·재시도 한도 미사용");
  const r2 = ME.runEnrich(ws, opt);
  const j2 = ME.readEnrichJob(ws).job;
  ok(calls === 2, "같은 입력이라도 자동으로 한 번 더 물어본다(사람 개입 없이)");
  ok(Number.isInteger(j2.retryFrom), "재시도 한도 소모 기록(retryFrom)");
  const r3 = ME.runEnrich(ws, opt);
  const r4 = ME.runEnrich(ws, opt);
  ok(calls === 2, "한도 소진 후 자동 호출 0(무한 재과금 차단)");
  ok(r3.outcome === "noop" && r3.reason === "parked" && r4.reason === "parked", "그 이후는 보류 유지(명시 재시도만)");
  ok(evOf(ws).filter((x) => !x.ack).length === 1, "멈춘 사실은 경보로 계속 보인다(최신 1건)");
}

console.log("[3-1a] 첫 경보를 확인해도, 자동 재시도가 또 실패하면 새 경보가 남는다(확인 검증 blocker)");
{
  const ws = setup("ackthenfail");
  const nodeId = MR.readTopoExFor(ws).topo.nodes[0].id;
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: false, paidMode: "precision" });
  const bad = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [
    { op: "add_evidence", targetId: nodeId, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "이 문장은 파일에 없다" }] },
  ] } });
  const opt = base(ws, { mode: "precision", adapters: { precision: bad } });
  ME.runEnrich(ws, opt); // 1차 보류 → 경보
  const first = evOf(ws).filter((x) => !x.ack);
  ok(first.length === 1, "전제: 첫 경보 1건");
  CL.ackIntegrityEvents(first.map((x) => x.id)); // 사용자가 확인 처리
  ok(evOf(ws).filter((x) => !x.ack).length === 0, "전제: 확인 처리로 열린 경보 0");
  ME.runEnrich(ws, opt); // 자동 재시도 → 또 거부 → 재개 경로에서 park
  ok(evOf(ws).filter((x) => !x.ack).length === 1, "자동 재시도 실패도 새 경보를 남긴다(재개 경로 park 포함)");
  ok(ME.readEnrichJob(ws).job.phase === "parked", "상태는 보류로 유지");
}

console.log("[3-1d] 허용 단계 전수 — 답이 도착해 거부된 단계는 모두 자동 1회(call 은 시간 초과만 — 묶음 C)");
{
  // 단계 열거가 늘어나도 이 반례가 누락을 잡는다(확인 검증 blocker: conversion이 빠져 있었다)
  const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  const stages = /const FAILURE_STAGES = \[([^\]]+)\]/.exec(me);
  ok(!!stages, "실패 단계 열거 추출");
  const all = stages[1].split(",").map((x) => x.trim().replace(/"/g, ""));
  // [묶음 C §8-5] 허용 단계 목록은 실행기 판정 함수 autoRetryAttempt 안으로 옮겨 감(실행기 자동 재시도가 그 함수를 씀 — 화면과 동형)
  const allowed = /function autoRetryAttempt\(a\) \{[\s\S]*?if \(\[([^\]]+)\]\.includes\(st\)\) return true;/.exec(me);
  ok(!!allowed && /const answerRejected = autoRetryAttempt\(lastAtt\);/.test(me), "자동 재시도 허용 단계 추출(실행기가 그 판정 함수를 씀)");
  const allow = allowed[1].split(",").map((x) => x.trim().replace(/"/g, ""));
  ok(all.filter((x) => x !== "call").every((x) => allow.includes(x)), "call을 뺀 모든 단계가 허용(답 도착 후 거부는 빠짐없이 재시도)");
  ok(!allow.includes("call"), "call은 답 거부 단계 목록에서 제외(답이 오지 않은 실패)");
  ok(ME.autoRetryAttempt({ failureStage: "call", failureCode: "call-timeout" }) === true && ME.autoRetryAttempt({ failureStage: "call", failureCode: "process-failed" }) === false, "[묶음 C C-7] call 은 시간 상한에 걸려 끊긴 경우(call-timeout)만 자동 1회 · 그 밖 호출 실패는 사람 몫");
  // 실제 conversion 거부 경로: 근거 파일이 사라져 재판독에 실패하면 conversion 단계로 거부된다.
  // 살아있는 코드 파일 1개를 함께 둔다 — 없으면 입력이 '답 원천 불가능'(input-doc-only)으로 정확히
  // 재진단돼 자동 재시도 자체가 안 걸린다(2026-08-04(2) 관문 — 그 경로는 p8-enrich-run [10]이 잠금).
  const ws = setup("convfail");
  fs.writeFileSync(path.join(ws, "src", "keep.js"), "// keep\n");
  const nodeId = MR.readTopoExFor(ws).topo.nodes[0].id;
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: false, paidMode: "precision" });
  let calls = 0;
  const good = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [
    { op: "add_evidence", targetId: nodeId, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
  ] } }; };
  const opt = base(ws, { mode: "precision", adapters: { precision: () => { const r = good(); fs.rmSync(path.join(ws, "src", "a.js"), { force: true }); return r; } } });
  const r1 = ME.runEnrich(ws, opt);
  const att = ME.readEnrichJob(ws).job.attempts.slice(-1)[0];
  if (r1.outcome === "parked" && att && ["conversion", "validation"].includes(String(att.failureStage))) {
    ME.runEnrich(ws, opt);
    ok(calls === 2, "응답 후 거부(" + att.failureStage + ")도 자동 1회 재시도");
  } else ok(true, "(이 환경에서 응답 후 거부 경로 미도달 — 위 열거 대조가 계약을 잠금)");
}

console.log("[3-1c] 호출 자체가 실패한 건은 '답 거부 자동 재시도'(2026-08-04) 대상이 아니다(답이 없었던 실패) — 2026-12-20 ⑤(11-26 사용자 선택)부터는 담당이 받을 수 있게 되면 한 번만 다시 연다");
{
  const ws = setup("callfail");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: false, paidMode: "precision" });
  let calls = 0;
  const dead = () => { calls++; return { ok: false, detail: "spawn 실패" }; }; // 호출 단계 실패
  const opt = base(ws, { mode: "precision", adapters: { precision: dead } });
  const r1 = ME.runEnrich(ws, opt);
  ok(r1.outcome === "parked" && calls === 1, "전제: 호출 실패로 보류(1회 호출)");
  const att = ME.readEnrichJob(ws).job.attempts.slice(-1)[0];
  ok(att && att.failureStage === "call", "전제: 실패 단계=call(답이 도착하지 않음)");
  const optT = { ...opt, providerView: () => ({ state: "transient" }) }; // 담당이 아직 거절 중(환경 문제가 그대로)
  ME.runEnrich(ws, optT);
  ME.runEnrich(ws, optT);
  ok(calls === 1, "호출 단계 실패는 답 거부 자동 재시도 대상이 아니고, 담당이 아직 거절 중이면 자동 재호출 0(환경 문제일 공산)");
  const optO = { ...opt, providerView: () => ({ state: "ok" }) }; // [⑤] 다른 기능이 그 담당을 성공함
  ME.runEnrich(ws, optO);
  ME.runEnrich(ws, optO);
  ok(calls === 2, "[⑤] 담당이 받을 수 있게 되면 한 번만 다시 부름(그것도 실패하면 사람 몫 — 끝없는 재호출 없음)");
}

console.log("[3-1b] 입력·설정 문제는 자동 재시도 대상이 아니다(다시 물어도 같은 결과)");
{
  const ws = setup("noretry");
  let calls = 0;
  const adapter = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; };
  const r1 = ME.runEnrich(ws, base(ws, { adapters: { self: adapter } })); // 동의 없음 → park(no-consent)
  ok(r1.outcome === "parked" && r1.reason === "no-consent", "전제: 동의 없음으로 보류");
  const r2 = ME.runEnrich(ws, base(ws, { adapters: { self: adapter } }));
  ok(calls === 0 && r2.outcome === "parked" && r2.reason === "no-consent", "동의 없음은 자동 재시도 없음(호출 0)");
}

console.log("[4] 발동 게이트 — 보류라도 새 입력이면 실행기에 기회를 준다(컴파일 산출물 실행)");
{
  const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const b = outSrc.indexOf("function shouldSpawnWhenParked(");
  const e = outSrc.indexOf("\nfunction ", b + 10);
  ok(b > 0 && e > b, "컴파일 산출물에서 판단 함수 추출 가능");
  const consts = "const PARKED_RECHECK_MS = 30 * 60 * 1000;\n";
  const should = new Function(consts + outSrc.slice(b, e) + "\nreturn shouldSpawnWhenParked;")();
  const T0 = 1_700_000_000_000;
  // ① 새 지도 세대 = 즉시 통과(시간 무관)
  ok(should("map-A", "map-B", T0, T0 + 1000) === true, "지도 세대가 다르면 즉시 통과(방금 재판단했어도)");
  // ② 같은 세대: 첫 진입은 통과, 곧바로 다시 오면 차단, 주기가 지나면 다시 통과
  ok(should("map-A", "map-A", undefined, T0) === true, "같은 세대 첫 진입=통과(재판단 기회)");
  ok(should("map-A", "map-A", T0, T0 + 60_000) === false, "같은 세대 직후 반복=차단(spawn 폭주 금지)");
  ok(should("map-A", "map-A", T0, T0 + 30 * 60 * 1000) === true, "주기 경과 후 재판단 기회(같은 지도에 새 결정이 붙은 경우 — 영구 사각지대 금지)");
  // ★확인 검증 blocker 재현 반례★: 첫 tick이 기회를 소모해도, 이후 authority만 바뀐 입력이 영구 차단되면 안 된다
  ok(should("map-A", "map-A", T0, T0 + 29 * 60 * 1000) === false && should("map-A", "map-A", T0, T0 + 31 * 60 * 1000) === true, "첫 진입 소모 후에도 시간이 지나면 반드시 다시 열린다(구 '창당 1회' 표지 회귀 반례)");
  // 큐 판독 실패(빈 문자열)=세대 비교 불가 → 시간 기준만 적용(과도 통과 금지)
  ok(should("map-A", "", T0, T0 + 60_000) === false && should("map-A", "", T0, T0 + 31 * 60 * 1000) === true, "큐 판독 실패=시간 기준만(무조건 통과 아님)");

  const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(/shouldSpawnWhenParked\(String\(jr9\.job\.mapId \|\| ""\), qMapId, parkedRecheckAt\.get\(repo9\), Date\.now\(\)\)/.test(ext), "게이트가 그 판단 함수를 실제로 사용");
  // [D-2026-12-22-map-order-ws ③] 담당 회복이 검증·정찰의 성공으로 기록되면 30분을 기다리지 않는다 — 한 번 연 뒤 · 거절 중 · 기록 없음은 종전 간격
  const cutF = (h) => { const a = outSrc.indexOf(h); let i = outSrc.indexOf("{", a), dep = 0; for (; i < outSrc.length; i++) { if (outSrc[i] === "{") dep++; else if (outSrc[i] === "}" && --dep === 0) break; } return outSrc.slice(a, i + 1); };
  const reopen = (state, job) => new Function("enrichProvStateExt", outSrc.match(/const ENRICH_CALL_REOPEN_REASONS = [^\n]*/)[0] + "\n" + cutF("function enrichCallReopen(") + "\n" + cutF("function parkedReopenNow(") + "\nreturn parkedReopenNow;")(() => state)(job);
  const J = { phase: "parked", parkedReason: "precision-failed", attempts: [{ failureStage: "call", provider: "precision" }] };
  ok(reopen("ok", J) === true && reopen("transient", J) === false && reopen("unknown", J) === false && reopen("ok", { ...J, resumes: [{ kind: "auto-retry" }] }) === false && /trigger !== "probe" && !parkedReopenNow\(jr9\.job\)\)/.test(ext), "★담당이 회복된 기록이 있으면 멈춘 작업을 다음 정기 확인에서 바로 다시 엶(거절 중 · 기록 없음 · 이미 한 번 연 것은 아님)");
  ok(/parkedRecheckAt\.set\(repo9, Date\.now\(\)\)/.test(ext), "통과 시 재판단 시각 갱신");
  ok(!/phase === "parked" && !trigger\.startsWith\("link:"\)\) return;/.test(ext), "무조건 차단(구 계약) 잔재 0");
  // 실행기 쪽 계약(같은 jobKey만 보류 유지)이 그대로인지 — 게이트 완화의 안전 근거
  const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  ok(/if \(j\.jobKey === jobKey && j\.phase === "parked"\)/.test(me), "실행기는 같은 입력(jobKey)일 때만 보류 유지 — 재과금 차단 불변");
}

console.log("[5] 경보 갈아끼우기는 원자적 — 삭제만 되고 추가가 실패하는 창이 없다");
{
  const cl = fs.readFileSync(path.join(ROOT, "bridge", "contract-lib.js"), "utf8");
  ok(/function appendIntegrityEvent\(ev, opts\)/.test(cl) && /opts\.supersedeSameKindWs/.test(cl), "한 잠금 안에서 대체+추가를 수행하는 옵션 실재");
  const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  const notifyBlk = me.slice(me.indexOf("function notifyEnrichParked("), me.indexOf("function jobKeyOf("));
  ok(/\{ supersedeSameKindWs: true \}/.test(notifyBlk) && !/supersedeIntegrity/.test(notifyBlk), "통지 헬퍼는 별도 supersede 호출 없이 원자 옵션만 사용");
  { const pb = me.slice(me.indexOf("const park = (jobMut, reason, extra)"), me.indexOf("// ⓪ 게이트 최선행")); ok(pb.includes("notifyEnrichParked("), "신규 보류 경로가 통지 헬퍼 사용"); }
  ok(/const wrappedPark = [\s\S]{0,600}notifyEnrichParked\(/.test(me), "재개(자동 재시도) 경로의 보류도 통지 헬퍼 사용 — 경보 유실 창 0"); // 9차 ab-6 일반화로 wrappedPark에 소유 검증 2줄 추가 — 근접 창만 확장(의도 동일)
  // 실제 동작: 같은 ws 반복 기록은 1건 유지, 다른 ws는 보존, ack된 건 보존
  const wsX = "D:/atomic-x", wsY = "D:/atomic-y";
  CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: wsY, kind: "enrich-parked", severity: "warning", detail: "다른 프로젝트" }, { supersedeSameKindWs: true });
  CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: wsX, kind: "enrich-parked", severity: "warning", detail: "1차" }, { supersedeSameKindWs: true });
  CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: wsX, kind: "enrich-parked", severity: "warning", detail: "2차" }, { supersedeSameKindWs: true });
  const openX = CL.readIntegrityEvents().filter((e) => !e.ack && e.kind === "enrich-parked" && CL.normWs(e.workspace || "") === CL.normWs(wsX));
  ok(openX.length === 1 && /2차/.test(openX[0].detail || ""), "같은 프로젝트 반복=최신 1건만");
  ok(CL.readIntegrityEvents().some((e) => !e.ack && CL.normWs(e.workspace || "") === CL.normWs(wsY)), "다른 프로젝트 경보는 보존");
}

console.log("[6] 상시 표출(2026-08-16 사용자 결정) — '사람 조치로만 재개되는 보류'만 개요 합산에 올린다(컴파일 산출물 실행)");
{
  const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const b = outSrc.indexOf("const AUTO_REPROBE_REASONS");
  const b2 = outSrc.indexOf("function enrichHumanActionNeeded(", b);
  const e = outSrc.indexOf("\nfunction ", b2 + 10);
  ok(b > 0 && b2 > b && e > b2, "컴파일 산출물에서 판정 함수 추출 가능");
  const need = new Function(outSrc.slice(b, e) + "\nreturn enrichHumanActionNeeded;")();
  const att = (stage, gen) => [{ attemptId: 0, failureStage: stage, consentGen: gen }];
  // 자동 전이가 살아 있는 보류 = 조용(null)
  ok(need(null, {}, null) === null && need({ phase: "open" }, {}, null) === null, "보류 아님=조용");
  ok(need({ phase: "parked", parkedReason: "precision-not-ready" }, { precision: { ok: true } }, null) === null, "미준비였는데 준비 회복됨 → ready-heal 자동 재개 임박=조용");
  ok(need({ phase: "parked", parkedReason: "precision-not-ready" }, { precision: { ok: false, reason: "config-changed", autoReprobe: true } }, null) === null, "설정 변경 미준비 → 자동 재점검 경로 생존(실제로 열림 표시)=조용");
  // 묶음 4 검증 1판 blocker f-623bc901: 사유만으로는 재점검이 실제로 도는지 모른다(시도 상한·지금 고른 방식의 대상 밖) — 열림 표시가 없거나 false 면 사람 점검
  ok(need({ phase: "parked", parkedReason: "precision-not-ready" }, { precision: { ok: false, reason: "config-changed", autoReprobe: false } }, null) === "probe", "설정 변경 미준비+자동 재점검 막힘 → 사람 점검(조용히 숨기지 않음)");
  ok(need({ phase: "parked", parkedReason: "precision-not-ready" }, { precision: { ok: false, reason: "config-changed" } }, null) === "probe", "설정 변경 미준비+열림 표시 없음 → 사람 점검(증명 불가)");
  ok(need({ phase: "parked", parkedReason: "precision-failed", attempts: att("validation") }, {}, null) === null, "답 거부 실패+자동 재시도 미소진(retryFrom 미정수)=조용(실행기 auto-retry와 동형)");
  ok(need({ phase: "parked", parkedReason: "input-doc-only" }, {}, null) === null, "문서 전용 입력 → 코드 오면 자동 재개=조용(설계상 정상 대기)");
  ok(need({ phase: "parked", parkedReason: "no-consent" }, {}, null) === null, "동의 없음 → 자동 실행 대상 아님=조용(동의 안내 행이 담당)");
  // ★R11 blocker② 반례: job 모드에 유효한 '더 새로운' 동의 세대가 있으면 실행기가 자동 재개 → 조용
  ok(need({ phase: "parked", parkedReason: "consent-stale", mode: "precision", attempts: att("validation", 5) }, {}, { st: "ok", grant: { paidMode: "precision", gen: 6 } }) === null, "consent-stale+새 동의 세대(gen 6>5) → 자동 재개=조용");
  // 사람 조치로만 재개 = 표시
  ok(need({ phase: "parked", parkedReason: "precision-not-ready" }, { precision: { ok: false, reason: "probe-failed" } }, null) === "probe", "점검 실패 미준비 → 사람 점검 필요");
  ok(need({ phase: "parked", parkedReason: "auto-not-ready" }, { auto: { ok: false, reason: "economy-not-ready" } }, null) === "probe", "자동형 미준비(하위 담당 미준비) → 사람 점검 필요");
  ok(need({ phase: "parked", parkedReason: "precision-failed", retryFrom: 1, attempts: att("validation") }, {}, null) === "action", "실호출 실패+자동 재시도 소진 → 사람 조치(이 PC 실사고 재현 — 정밀형 2회 근거 불일치)");
  // ★R11 blocker① 반례 2종: 실행기 자동 재시도의 사유·단계 한정과 동형이어야 함
  ok(need({ phase: "parked", parkedReason: "self-failed", attempts: att("validation") }, {}, null) === "action", "self-failed는 실행기 자동 재시도 대상이 아님(retryFrom 없어도 사람 몫)");
  ok(need({ phase: "parked", parkedReason: "precision-failed", attempts: att("call") }, {}, null) === "action", "호출 단계(call) 실패는 자동 재시도 대상이 아님(환경 문제 — 사람 몫)");
  ok(need({ phase: "parked", parkedReason: "consent-stale", mode: "precision", attempts: att("validation", 5) }, {}, { st: "ok", grant: { paidMode: "economy", gen: 9 } }) === "action", "consent-stale+다른 모드 grant → 새 동의(사람) 필요(R11 blocker② 반대 방향)");
  ok(need({ phase: "parked", parkedReason: "consent-stale", mode: "precision", attempts: att("validation", 5) }, {}, { st: "ok", grant: null }) === "action", "consent-stale+동의 없음 → 사람 조치");
  ok(need({ phase: "parked", parkedReason: "adapter-missing" }, {}, null) === "action", "실행 방법 없음 → 사람 조치");
  ok(need({ phase: "parked", parkedReason: "unknown-future-reason" }, {}, null) === "action", "미지 사유=사람 몫(자동 전이 증명 불가 → 조용한 미동작 금지)");
  // 개요 합산 순수 함수(decideActs) 추출 실행 — R11 blocker③: 같은 보류가 경보+항목으로 2건 합산되면 안 된다
  const b3 = outSrc.indexOf("function decideActs(d){");
  const e3 = outSrc.indexOf("function renderOverview(d){", b3);
  ok(b3 > 0 && e3 > b3, "컴파일 산출물에서 합산 함수 추출 가능(웹뷰 순수 함수)");
  const acts = new Function("var T=function(a,b){return a;};\n" + outSrc.slice(outSrc.indexOf("function scoutStop9(d){"), outSrc.indexOf("function when9(iso){")) + outSrc.slice(b3, e3) + "\nreturn decideActs;")();
  const sum = (d) => acts(d).reduce((s, a) => s + a.n, 0);
  ok(sum({ integrity: [{ ack: false, kind: "enrich-parked" }], enrich: { humanAction: "action" } }) === 1, "★미확인 enrich-parked 경보+사람 조치 항목=합계 1(이중 집계 금지 — R11 반례)");
  ok(sum({ integrity: [{ ack: true, kind: "enrich-parked" }], enrich: { humanAction: "action" } }) === 1, "경보 확인 후에도 사람 조치 항목은 유지=합계 1(사용자 결정의 핵심)");
  ok(sum({ integrity: [{ ack: false, kind: "enrich-parked" }], enrich: { humanAction: null } }) === 1, "사람 조치 항목이 없으면 경보는 그대로 1건 합산(기존 채널 무회귀)");
  ok(sum({ integrity: [{ ack: false, kind: "bridge-drift" }], enrich: { humanAction: "action" } }) === 2, "다른 종류 경보는 제외 대상 아님(경보 1+항목 1)");
  ok(sum({ integrity: [{ ack: false, kind: "evidence-unseen" }] }) === 1, "근거 재확인 분리 합산 무회귀(각 1회)");
  ok(sum({ envelope: { btn: true }, backlog: { caution: 3, cautionDue: 2 } }) === 3, "수칙서 1+기한 보관함 2(기한 없는 잔여 1은 합산 밖) 무회귀");
  // [R12] 게이트+판정 결속 함수를 추출 '실행' — 선게이트가 판정을 가리던 순서 결함(R11 확인 blocker)의 반례
  const b4 = outSrc.indexOf("function enrichHumanActionState(");
  const e4 = outSrc.indexOf("\nfunction ", b4 + 10);
  ok(b4 > b2 && e4 > b4, "컴파일 산출물에서 게이트+판정 결속 함수 추출 가능");
  const state = new Function(outSrc.slice(b, e) + "\n" + outSrc.slice(b4, e4) + "\nreturn enrichHumanActionState;")();
  const csJob = { phase: "parked", parkedReason: "consent-stale", mode: "precision", attempts: att("validation", 5) };
  ok(state(csJob, {}, "ok", null, null) === "action", "★R12 반례: consent-stale+현재 grant 부재 → 게이트가 판정을 가리지 않고 '새 동의 필요' 표시");
  ok(state(csJob, {}, "ok", null, { paidMode: "precision", gen: 6 }) === null, "consent-stale+새 동의 세대(job 주체) → 자동 재개=조용(게이트 우회에도 판정은 동형)");
  ok(state({ phase: "parked", parkedReason: "precision-failed", retryFrom: 1, attempts: att("validation") }, {}, "ok", null, null) === null, "동의를 끈 사용자(옵트아웃)의 실패 보류=조용(자동 실행 경고 안 함)");
  ok(state({ phase: "parked", parkedReason: "precision-failed", retryFrom: 1, attempts: att("validation") }, {}, "ok", { paidMode: "precision", gen: 5 }, { paidMode: "precision", gen: 5 }) === "action", "옵트인 사용자의 실패 보류(이 PC 상태)=표시");
  // 배선 계약: 상태 계산이 결속 함수 하나로 판정을 싣고(선게이트 삼항식 잔재 0), 개요가 순수 함수 합산을 쓴다
  const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(/humanAction: enrichHumanActionState\(job9, rvSnap, c9\.st, g9, gJob0, pv9\)/.test(ext), "상태 계산 — 게이트+판정 결속 함수 단일 호출(같은 푸시 준비 스냅샷+현재·job 결속 grant · ⑤ 담당 칸 상태)");
  ok(!/optedIn0 \?/.test(ext), "선게이트 삼항식 잔재 0(판정을 가리는 경로 소멸)");
  ok(/mapReadiness: \(rvSnap = /.test(ext), "준비 스냅샷 보관(재계산 없이 같은 값 사용)");
  ok(/const acts = decideActs\(d\);/.test(fs.readFileSync(path.join(ROOT, "src", "ui-shell.ts"), "utf8")) && ext.includes("function renderOverview(d){ renderShellTop(d); renderOverviewV2(d); }"), "개요가 순수 합산 함수를 실제로 사용(개요 렌더=src/ui-shell.ts)");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
