/*
 * 자동 보강 묶음 4(2026-10-29 · docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §5): 보류 화면 3줄 —
 *  ① 지금 상태(사유·마지막 시도·같은 결과 연속 관찰) ② 다음 자동 계기(실행기 자기치유 규칙과 동형) ③ 지금 하실 일(다시 시도는 근거가 있을 때만 권함).
 *  · 확장 판정 함수(enrichNextAuto·enrichInputSince·enrichSameFailureStreak·enrichTodoKind)는 컴파일 산출물에서 꺼내 실제로 실행한다.
 *  · 실행기: 시도를 만들 때 입력 지문 · 사람 몫 보류 확인에서 parkSeen 기록(같은 값이면 쓰기 없음) · 다시 시도 뒤 parkSeen 없음 · 형식 검사.
 *  · 화면: 세 줄 문구 함수(enrichParkLines)와 '0회인 이유'(zeroReason)를 산출물에서 꺼내 실제로 호출한다.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "epv_home_"));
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
const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
const put = (root, rel, body) => { const f = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const base = (ws, over) => ({ ws, slot: "ko", mode: "self", readiness: READY, adapters: {}, trigger: "test", ...over });

const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
// 중괄호 짝으로 함수 본문을 잘라 낸다(기존 시험과 같은 방식)
const pick = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
const tbl = (src, head, close) => { const s0 = src.indexOf(head); return s0 < 0 ? "" : src.slice(s0, src.indexOf(close, s0) + close.length); };

// ── 확장 판정 함수(모듈 상수 AUTO_REPROBE_REASONS 함께) ──
const bA = outSrc.indexOf("const AUTO_REPROBE_REASONS");
const eA = outSrc.indexOf("function enrichHumanActionState(", bA);
const F = (bA > 0 && eA > bA) ? new Function("var exports={};\n" + outSrc.slice(bA, eA) + "\nreturn { enrichHumanActionNeeded, enrichNextAuto, enrichInputSince, enrichSameFailureStreak, enrichTodoKind, enrichCallReopen };")() : null;

console.log("[0] 추출 전제");
ok(!!F && typeof F.enrichNextAuto === "function" && typeof F.enrichTodoKind === "function", "컴파일 산출물에서 판정 함수 4개+사람 몫 판정을 상수와 함께 추출");

console.log("[1] 다음 자동 계기 × 사람 몫 × 지금 하실 일 — 실행기 자기치유 규칙과 같은 결론(표 대조)");
const att = (stage, gen, extra) => [{ attemptId: 0, failureStage: stage, failureCode: stage === "call" ? "process-failed" : "schema-invalid", consentGen: gen === undefined ? 1 : gen, ...(extra || {}) }];
const P = (reason, over) => ({ phase: "parked", parkedReason: reason, mode: "self", attempts: att("validation"), ...(over || {}) });
const CASES = [
  // [이름, job, readiness, consent, 기대 nextAuto, 기대 사람 몫, 기대 할 일]
  ["문서만 바뀜", P("input-doc-only"), {}, null, "code-change", null, "wait"],
  ["답을 기다리는 사이 파일이 바뀜", P("source-changed"), {}, null, "next-check", null, "wait"],
  ["정밀형 미준비 → 지금 준비됨", P("precision-not-ready"), { precision: { ok: true } }, null, "next-check", null, "wait"],
  ["정밀형 미준비 → 설정 바뀜(자동 재점검 열림)", P("precision-not-ready"), { precision: { ok: false, reason: "config-changed", autoReprobe: true } }, null, "after-reprobe", null, "wait"],
  ["경제형 미준비 → 점검 판이 바뀜(자동 재점검 열림)", P("economy-not-ready"), { economy: { ok: false, reason: "probe-ver-changed", autoReprobe: true } }, null, "after-reprobe", null, "wait"],
  // 검증 1판 blocker f-623bc901: 사유가 자동 재점검 대상이어도 예약이 상한에 막혔거나(false) 표시가 없으면(옛 자료) 스스로 재점검하지 않는다 → 사람 점검
  ["정밀형 미준비 → 설정 바뀜·자동 재점검 막힘", P("precision-not-ready"), { precision: { ok: false, reason: "config-changed", autoReprobe: false } }, null, "none", "probe", "probe"],
  ["정밀형 미준비 → 설정 바뀜·열림 표시 없음(옛 자료)", P("precision-not-ready"), { precision: { ok: false, reason: "config-changed" } }, null, "none", "probe", "probe"],
  ["정밀형 미준비 → 점검 실패", P("precision-not-ready"), { precision: { ok: false, reason: "probe-failed" } }, null, "none", "probe", "probe"],
  ["자동형 미준비(하위 담당 미준비)", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" } }, null, "none", "probe", "probe"],
  // 자동형=두 하위 담당이 다 준비돼야 준비됨 — 미준비 하위 담당이 전부 자동 재점검 사유면 확장이 스스로 재점검(maybeAutoReprobe 대상=자동형의 두 담당)
  ["자동형 미준비 → 경제형 설정 바뀜(열림)·정밀형 준비됨", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" }, economy: { ok: false, reason: "config-changed", autoReprobe: true }, precision: { ok: true } }, null, "after-reprobe", null, "wait"],
  ["자동형 미준비 → 두 하위 담당 모두 열린 자동 재점검", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" }, economy: { ok: false, reason: "probe-ver-changed", autoReprobe: true }, precision: { ok: false, reason: "config-changed", autoReprobe: true } }, null, "after-reprobe", null, "wait"],
  ["자동형 미준비 → 경제형 열림·정밀형 막힘", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" }, economy: { ok: false, reason: "config-changed", autoReprobe: true }, precision: { ok: false, reason: "config-changed", autoReprobe: false } }, null, "none", "probe", "probe"],
  ["자동형 미준비 → 경제형 설정 바뀜(막힘)·정밀형 준비됨", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" }, economy: { ok: false, reason: "config-changed", autoReprobe: false }, precision: { ok: true } }, null, "none", "probe", "probe"],
  ["자동형 미준비 → 경제형 설정 바뀜(열림)·정밀형 점검 실패", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" }, economy: { ok: false, reason: "config-changed", autoReprobe: true }, precision: { ok: false, reason: "probe-failed" } }, null, "none", "probe", "probe"],
  ["자동형 미준비 → 정밀형 준비 상태 모름", P("auto-not-ready"), { auto: { ok: false, reason: "economy-not-ready" }, economy: { ok: false, reason: "config-changed", autoReprobe: true } }, null, "none", "probe", "probe"],
  ["정밀형 미준비 → 준비 상태 모름", P("precision-not-ready"), {}, null, "none", "probe", "probe"],
  ["정밀형 실패+답 거부(검사)+재시도 미사용", P("precision-failed"), {}, null, "auto-retry-once", null, "wait"],
  ["경제형 실패+답 거부(형식)+재시도 미사용", P("economy-failed", { attempts: att("response") }), {}, null, "auto-retry-once", null, "wait"],
  ["둘 다 실패+답 거부(변환)+재시도 미사용", P("both-failed", { attempts: att("conversion") }), {}, null, "auto-retry-once", null, "wait"],
  ["정밀형 실패+답 거부+재시도 사용함", P("precision-failed", { retryFrom: 1 }), {}, null, "none", "action", "retry-unknown"],
  ["정밀형 실패+호출 단계", P("precision-failed", { attempts: att("call") }), {}, null, "none", "action", "retry-check-env"],
  ["동의 세대 바뀜+더 새로운 동의 있음", P("consent-stale", { mode: "precision", attempts: att("validation", 5) }), {}, { st: "ok", grant: { paidMode: "precision", gen: 6 } }, "next-check", null, "wait"],
  ["동의 세대 바뀜+새 동의 없음(예외: 사람의 새 동의를 기다림)", P("consent-stale", { mode: "precision", attempts: att("validation", 5) }), {}, { st: "ok", grant: null }, "new-consent", "action", "consent"],
  ["동의 세대 바뀜+다른 담당 동의만 있음", P("consent-stale", { mode: "precision", attempts: att("validation", 5) }), {}, { st: "ok", grant: { paidMode: "economy", gen: 9 } }, "new-consent", "action", "consent"],
  ["동의 없음(예외: 동의 안내 행이 맡음)", P("no-consent"), {}, null, "none", null, "consent"],
  ["기본 담당 실패(자동 재시도 대상 아님)", P("self-failed"), {}, null, "none", "action", "retry-unknown"],
  ["교체 실패", P("rotation-failed"), {}, null, "none", "action", "retry-unknown"],
  ["실행 방법 없음", P("adapter-missing:codex"), {}, null, "none", "action", "retry-unknown"],
  ["모르는 사유", P("brand-new-future-reason"), {}, null, "none", "action", "retry-unknown"],
];
const AUTOS = new Set(["code-change", "next-check", "after-reprobe", "auto-retry-once"]);
const EXC = new Set(["동의 없음(예외: 동의 안내 행이 맡음)"]); // 자동 재개도 아니고 사람 몫도 null 인 유일한 예외(기대값으로 따로)
for (const [nm, job, rd, cons, eNa, eHa, eTd] of CASES) {
  if (!F) break;
  const na = F.enrichNextAuto(job, rd, cons);
  const ha = F.enrichHumanActionNeeded(job, rd, cons);
  const td = F.enrichTodoKind(job, na, ha, F.enrichInputSince(job));
  ok(na === eNa && ha === eHa && td === eTd, nm + " → " + [na, ha, td].join(" / ") + " (기대 " + [eNa, eHa, eTd].join(" / ") + ")");
  if (!EXC.has(nm)) ok(AUTOS.has(na) === (ha === null), "  모순 없음: 사람 입력 없는 자동 재개 ⇔ 사람 몫 아님 (" + nm + ")");
  ok((td === "wait") === AUTOS.has(na), "  '할 일 없음'은 자동 재개가 있을 때만 (" + nm + ")");
}
if (F) {
  ok(F.enrichNextAuto({ phase: "open" }, {}, null) === "none" && F.enrichNextAuto(null, {}, null) === "none", "보류가 아니면 다음 자동 계기 없음");
  ok(F.enrichTodoKind({ phase: "done" }, "none", null, "unknown") === "wait", "보류가 아니면 할 일 없음");
  // 할 일 갈래 — 입력 관찰에 따라
  const sf = P("self-failed");
  ok(F.enrichTodoKind(sf, "none", "action", "changed") === "retry-changed", "마지막 실패 뒤 바뀜 → 다시 시도 권함");
  ok(F.enrichTodoKind(sf, "none", "action", "same") === "retry-same", "그대로 → 고친 뒤 권함");
  ok(F.enrichTodoKind(sf, "none", "action", "unknown") === "retry-unknown", "모름 → 호출 1회 안내");
  ok(F.enrichTodoKind(P("self-failed", { attempts: att("call") }), "none", "action", "changed") === "retry-check-env", "호출 단계 실패는 입력이 바뀌었어도 환경 확인이 먼저");
}

console.log("[1-⑤ 2026-12-20] 담당 호출 실패 보류 — 그 담당 칸의 지금 상태로(실행기 callFailureCandidate · enrichProviderSlotState 와 같은 결론)");
if (F) {
  const jc = P("precision-failed", { attempts: att("call", 1, { provider: "precision" }) });
  const chk = (job, ps, eNa, eHa) => { const na = F.enrichNextAuto(job, {}, null, ps); const ha = F.enrichHumanActionNeeded(job, {}, null, ps); const td = F.enrichTodoKind(job, na, ha, F.enrichInputSince(job)); return na === eNa && ha === eHa && (td === "wait") === (ha === null); };
  ok(chk(jc, "ok", "call-retry-once", null) && chk(jc, "unknown", "call-retry-once", null), "받을 수 있음(ok · 기록 없음) → 다음 확인 때 한 번 · 사람 몫 아님 · 할 일 없음");
  ok(chk(jc, "transient", "provider-recovery", null), "거절 중(transient) → 다른 기능이 성공한 뒤 한 번 · 사람 몫 아님");
  ok(chk(jc, "config", "none", "action") && chk(jc, undefined, "none", "action"), "설정 문제 · 칸을 못 읽음 → 사람 몫(증명 못 하면 사람 쪽)");
  const auto1 = { ...jc, resumes: [{ kind: "auto-retry", at: "2026-12-20T00:00:00.000Z", fromAttempts: 0 }] };
  const man1 = { ...jc, resumes: [{ kind: "manual", at: "2026-12-20T00:00:00.000Z", fromAttempts: 0 }] };
  ok(chk(auto1, "ok", "none", "action") && chk(man1, "ok", "call-retry-once", null), "자동으로 한 번 다시 연 뒤 → 사람 몫 · 사람이 다시 연 뒤 → 다시 한 번 자동 기회");
  const same = [jc, auto1, man1, P("precision-failed"), P("precision-not-ready", { attempts: att("call", 1, { provider: "precision" }) })].every((job) => ["ok", "unknown", "transient", "config"].every((ps) => {
    const c = ME.callFailureCandidate(job); const runner = c ? (ps === "ok" || ps === "unknown" ? "reopen-now" : ps === "transient" ? "wait-recovery" : null) : null;
    return F.enrichCallReopen(job, ps) === runner;
  }));
  ok(same, "★동형 계약: 화면 판정(enrichCallReopen)과 실행기 후보 판정(callFailureCandidate + 담당 칸 상태)이 같은 결론");
}

console.log("[1b] 자동 재점검 '실제로 열림' 표시(enrichAnnotateAutoReprobe) — 지금 고른 방식의 점검 대상 ∧ 예약 장부가 막지 않음");
{
  const AN = new Function("var exports={};\n" + tbl(outSrc, "const AUTO_REPROBE_REASONS", ";") + "\n" + pick(outSrc, "function enrichAnnotateAutoReprobe(") + "\nreturn enrichAnnotateAutoReprobe;")();
  const mk = () => ({ self: { ok: true }, economy: { ok: false, reason: "config-changed" }, precision: { ok: false, reason: "probe-failed" }, auto: { ok: false, reason: "economy-not-ready" } });
  const r1 = mk(); AN(r1, new Set(["self", "economy", "precision"]), () => "open");
  ok(r1.economy.autoReprobe === true && r1.precision.autoReprobe === undefined && r1.self.autoReprobe === undefined && r1.auto.autoReprobe === undefined, "자동 재점검 사유인 미준비 칸에만 표시(준비됨·다른 사유·자동형 칸은 그대로)");
  const r2 = mk(); AN(r2, new Set(["self"]), () => "open");
  ok(r2.economy.autoReprobe === false, "지금 고른 방식의 점검 대상이 아니면 열림 아님(재점검이 돌지 않음)");
  const r3 = mk(); AN(r3, new Set(["self", "economy"]), () => "blocked");
  ok(r3.economy.autoReprobe === false, "예약 장부가 막으면(상한) 열림 아님");
  const r4 = mk(); AN(r4, new Set(["self", "economy"]), () => null);
  ok(r4.economy.autoReprobe === false, "판독 수단 없음(구 배포본)=열림 아님(증명 불가)");
  const r5 = mk(); AN(r5, new Set(["self", "economy"]), () => { throw new Error("x"); });
  ok(r5.economy.autoReprobe === false, "판독 예외=열림 아님");
  AN(null, new Set(), () => "open"); ok(true, "준비 뷰 없음=무동작(예외 없음)");
  if (F) {
    const job = P("economy-not-ready");
    const ro = mk(); AN(ro, new Set(["self", "economy"]), () => "open");
    const rb = mk(); AN(rb, new Set(["self", "economy"]), () => "blocked");
    ok(F.enrichNextAuto(job, ro, null) === "after-reprobe" && F.enrichHumanActionNeeded(job, ro, null) === null, "표시를 거친 뒤 판정: 열림 → 재점검 통과 뒤 · 사람 몫 아님");
    ok(F.enrichNextAuto(job, rb, null) === "none" && F.enrichHumanActionNeeded(job, rb, null) === "probe", "표시를 거친 뒤 판정: 막힘 → 없음 · 사람 점검(검증 1판 반례)");
  }
  const ext9 = ext.slice(ext.indexOf("function runStateUpkeep("), ext.indexOf("function computeState(")); // [PERF §2 P3] 준비 상태 보기는 정기 처리로 옮김(화면 계산은 up.rvSnap 사용)
  ok(/mapReadiness: \(rvSnap = up\.rvSnap\)/.test(ext), "화면 계산은 같은 차례 정기 처리의 준비 상태 보기를 씀(재계산 없음)");
  ok(/maybeAutoReprobe\(ws, rv9\); annotateAutoReprobe\(ws, rv9\); return rv9;/.test(ext9), "상태 계산: 자동 재점검 시도 뒤 같은 준비 뷰에 표시(판정·화면이 같은 스냅샷)");
  ok(/const key = autoReprobeKeyOf\(k, CLs\);/.test(ext) && /CLs\.autoReprobeState\(autoReprobeKeyOf\(k, CLs\)\)/.test(ext), "예약과 표시가 같은 열쇠(담당:지금 설정 지문)를 씀");
}

console.log("[1c] 예약 장부 판독(autoReprobeState) — claimAutoReprobe 와 같은 규칙 · 읽기만");
{
  const K = "precision:fp-test-" + Date.now();
  const W = (rows) => fs.writeFileSync(CL.AUTO_REPROBE_FILE, JSON.stringify(rows));
  const old = new Date(Date.now() - CL.AUTO_REPROBE_TTL_MS - 60000).toISOString();
  const fresh = new Date().toISOString();
  W([]);
  ok(CL.autoReprobeState(K) === "open", "예약 없음 → 열림");
  const before = fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8"); CL.autoReprobeState(K);
  ok(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8") === before, "판독은 장부를 바꾸지 않음(예약을 만들지 않음)");
  W([{ sig: K, ts: old, state: "started", tries: CL.AUTO_REPROBE_MAX_TRIES }]);
  ok(CL.autoReprobeState(K) === "blocked", "완료 표식 없이 상한(" + CL.AUTO_REPROBE_MAX_TRIES + "회)에 닿고 대기 시간 지남 → 막힘");
  ok(CL.claimAutoReprobe(K) === false, "  같은 상태에서 실제 예약도 거부(같은 규칙)");
  W([{ sig: K, ts: old, state: "started", tries: CL.AUTO_REPROBE_MAX_TRIES - 1 }]);
  ok(CL.autoReprobeState(K) === "open", "상한 전 사망 → 열림(승계 가능)");
  ok(CL.claimAutoReprobe(K) === true, "  같은 상태에서 실제 예약도 승계 성공(같은 규칙)");
  W([{ sig: K, ts: fresh, state: "started", tries: CL.AUTO_REPROBE_MAX_TRIES }]);
  ok(CL.autoReprobeState(K) === "open", "진행 중(대기 시간 안) → 열림(끝나면 결과가 반영됨)");
  W([{ sig: K, ts: old, state: "done", tries: 1 }]);
  ok(CL.autoReprobeState(K) === "open", "완료됐지만 증명이 없음 → 열림(재점검 정당)");
  ok(CL.autoReprobeState("") === "blocked" && CL.autoReprobeState(null) === "blocked", "열쇠 이형 → 막힘");
  fs.writeFileSync(CL.AUTO_REPROBE_FILE, "{깨짐");
  ok(CL.autoReprobeState(K) === "open", "장부 파손=빈 장부(claimAutoReprobe 와 같은 판독)");
  W([]);
}

console.log("[2] 마지막 실패 뒤 입력이 바뀌었나(enrichInputSince)");
if (F) {
  const FP1 = "a".repeat(40), FP2 = "b".repeat(40);
  const J = (lastFp, ps) => ({ phase: "parked", parkedReason: "self-failed", attempts: [{ attemptId: 0, sourceFp: "c".repeat(40) }, { attemptId: 1, ...(lastFp ? { sourceFp: lastFp } : {}) }], ...(ps ? { parkSeen: ps } : {}) });
  ok(F.enrichInputSince(J(FP1, null)) === "unknown", "관찰 없음 → 모름");
  ok(F.enrichInputSince(J(FP1, { attemptId: 0, inputFp: FP1, at: "2026-10-29T00:00:00Z" })) === "unknown", "다른 시도 번호의 관찰 → 모름(옛 관찰을 새 시도에 쓰지 않음)");
  ok(F.enrichInputSince(J(null, { attemptId: 1, inputFp: FP1, at: "2026-10-29T00:00:00Z" })) === "unknown", "마지막 시도에 입력 지문 없음(옛 기록) → 모름");
  ok(F.enrichInputSince(J(FP1, { attemptId: 1, inputFp: FP1, at: "2026-10-29T00:00:00Z" })) === "same", "같은 지문 → 그대로");
  ok(F.enrichInputSince(J(FP1, { attemptId: 1, inputFp: FP2, at: "2026-10-29T00:00:00Z" })) === "changed", "다른 지문 → 바뀜");
  ok(F.enrichInputSince({ phase: "open", attempts: [{ attemptId: 0, sourceFp: FP1 }], parkSeen: { attemptId: 0, inputFp: FP2 } }) === "unknown", "보류가 아니면 모름");
}

console.log("[3] 같은 결과 연속 수(enrichSameFailureStreak) — 관찰만");
if (F) {
  const A = (code, stage) => ({ failureCode: code, failureStage: stage });
  ok(F.enrichSameFailureStreak({ attempts: [] }) === 0 && F.enrichSameFailureStreak(null) === 0, "시도 없음 → 0");
  ok(F.enrichSameFailureStreak({ attempts: [{ phase: "done" }] }) === 0, "마지막 시도가 실패가 아님 → 0");
  ok(F.enrichSameFailureStreak({ attempts: [A("schema-invalid", "validation")] }) === 1, "실패 1번 → 1");
  ok(F.enrichSameFailureStreak({ attempts: [A("schema-invalid", "validation"), A("schema-invalid", "validation"), A("schema-invalid", "validation")] }) === 3, "같은 단계·코드 3번 연속 → 3");
  ok(F.enrichSameFailureStreak({ attempts: [A("schema-invalid", "validation"), A("process-failed", "call"), A("schema-invalid", "validation"), A("schema-invalid", "validation")] }) === 2, "중간에 다른 실패가 끼면 거기서 끊김 → 2");
  ok(F.enrichSameFailureStreak({ attempts: [A("evidence-mismatch", "conversion"), A("evidence-mismatch", "validation")] }) === 1, "코드가 같아도 단계가 다르면 다른 결과 → 1");
}

console.log("[4] 실행기 — 시도 생성 때 입력 지문 · 보류 확인에서 parkSeen · 같은 값이면 쓰기 없음 · 다시 시도 뒤 없음 · 형식 검사");
function setup(tag, mode) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "epv_" + tag + "_"));
  put(ws, "src/a.js", "// a\nexport const A = 1;\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  const r = MR.initTopologyForBootstrap(ws);
  if (r.st !== "created") throw new Error("init 실패: " + r.st);
  if (MB.ensureQueue(ws, PM) !== true) throw new Error("queue");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: mode === "self", paidMode: mode === "self" ? null : mode });
  return ws;
}
const jobOf = (ws) => { const r = ME.readEnrichJob(ws); return r.st === "ok" ? r.job : null; };
const FPRE = /^[0-9a-f]{40}$/;
const sleepMs = (ms) => { const t = Date.now() + ms; while (Date.now() < t) { /* 파일 수정 시각 비교용 짧은 대기 */ } };
{
  const ws = setup("self", "self");
  let calls = 0;
  const bad = () => { calls++; return { ok: false, failureKind: "result-invalid", detail: "형식 깨짐" }; };
  // 기본형은 새 작업의 첫 거부 뒤 작업을 열어 둔 채 다음 실행에서 이어 부르고, 두 번째 거부에서 보류한다(기존 규칙 — enrich-prior.test.js [4])
  const r0 = ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  const j0 = jobOf(ws);
  const f0 = j0 && j0.attempts[0];
  ok(calls === 1 && !!f0 && f0.phase === "failed" && typeof f0.sourceFp === "string" && FPRE.test(f0.sourceFp), "실패한 첫 시도에도 그 실행의 입력 지문이 남음(종전엔 답을 저장할 때만): " + JSON.stringify(r0) + " " + (f0 && f0.sourceFp));
  const r1 = ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  const j1 = jobOf(ws);
  const a0 = j1 && j1.attempts[j1.attempts.length - 1];
  ok(r1.outcome === "parked" && r1.reason === "self-failed" && calls === 2 && j1 && j1.phase === "parked", "(전제) 두 번째 거부 → 기본 담당 실패로 보류: " + JSON.stringify(r1));
  ok(!!a0 && a0.attemptId === 1 && a0.phase === "failed" && typeof a0.sourceFp === "string" && FPRE.test(a0.sourceFp), "재개 경로의 실패한 시도에도 입력 지문: " + (a0 && a0.sourceFp));
  ok(!!j1 && j1.parkSeen === undefined, "보류가 막 생긴 실행에서는 관찰 기록 없음(보류 확인 단계에서만 남김)");
  ok(F && F.enrichInputSince(j1) === "unknown" && F.enrichNextAuto(j1, {}, null) === "none", "화면 판정: 아직 확인 전=모름 · 다음 자동 계기 없음");
  // 동형 실증: '없음'이면 실행기도 스스로 다시 부르지 않는다
  const r2 = ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  const j2 = jobOf(ws);
  ok(r2.outcome === "noop" && r2.reason === "parked" && calls === 2, "다음 자동 계기 '없음' ⇔ 실행기도 다시 부르지 않음(호출 2 유지): " + JSON.stringify(r2));
  ok(!!j2 && !!j2.parkSeen && j2.parkSeen.attemptId === a0.attemptId && j2.parkSeen.inputFp === a0.sourceFp && !Number.isNaN(Date.parse(j2.parkSeen.at)) && Object.keys(j2.parkSeen).length === 3, "보류 확인 때 parkSeen{시도 번호·입력 지문·시각} 기록: " + JSON.stringify(j2 && j2.parkSeen));
  ok(F && F.enrichInputSince(j2) === "same" && F.enrichTodoKind(j2, "none", "action", "same") === "retry-same", "화면 판정: 그대로 → '고친 뒤 권함'");
  const raw2 = fs.readFileSync(ME.jobFileFor(ws), "utf8");
  const mt2 = fs.statSync(ME.jobFileFor(ws)).mtimeMs;
  sleepMs(30);
  ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  ok(fs.readFileSync(ME.jobFileFor(ws), "utf8") === raw2 && fs.statSync(ME.jobFileFor(ws)).mtimeMs === mt2, "같은 시도 번호·같은 지문으로 다시 확인하면 쓰기 없음(내용·수정 시각 불변)");
  // 코드가 바뀐 뒤 확인 → 관찰 갱신 → '바뀜'
  put(ws, "src/a.js", "// a\nexport const A = 2;\n");
  const r4 = ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  const j4 = jobOf(ws);
  ok(r4.reason === "parked" && calls === 2, "(전제) 같은 작업은 그대로 보류(자동 재개 없음)");
  ok(!!j4 && j4.parkSeen && j4.parkSeen.inputFp !== a0.sourceFp && FPRE.test(j4.parkSeen.inputFp), "파일이 바뀐 뒤 확인 → 관찰한 입력 지문 갱신");
  ok(F && F.enrichInputSince(j4) === "changed" && F.enrichTodoKind(j4, "none", "action", "changed") === "retry-changed", "화면 판정: 바뀜 → 다시 시도 권함");
  // 다시 시도(사용자 버튼과 같은 갱신) 뒤 관찰 기록 없음
  ME.updateEnrichJob(ws, (jj) => (jj && jj.phase === "parked" ? ME.reopenForRetry(jj, "manual") : null));
  const j5 = jobOf(ws);
  ok(!!j5 && j5.phase === "open" && j5.parkSeen === undefined, "다시 시도로 열면 parkSeen 지움(다음 시도의 판정에 옛 관찰을 쓰지 않음)");
  ok(ME.reopenForRetry({ ...j4, phase: "parked" }, "manual").parkSeen === undefined, "다시 열기 함수 자체가 parkSeen 을 지움");
  // 형식 검사 — 정확 3칸·시도 번호 0 이상 정수·지문 40자·시각
  const good = { ...j4 };
  ok(!ME.validateJob(good), "(전제) 관찰 기록이 있는 정상 작업 기록은 형식 통과");
  const ps = good.parkSeen;
  const BAD = [
    ["칸 4개", { ...ps, extra: 1 }], ["칸 2개", { attemptId: ps.attemptId, inputFp: ps.inputFp }], ["배열", [ps.attemptId, ps.inputFp, ps.at]],
    ["시도 번호 음수", { ...ps, attemptId: -1 }], ["시도 번호 소수", { ...ps, attemptId: 0.5 }], ["시도 번호 문자열", { ...ps, attemptId: "0" }],
    ["지문 이형", { ...ps, inputFp: "xyz" }], ["지문 대문자", { ...ps, inputFp: ps.inputFp.toUpperCase().replace(/[0-9]/g, "A") }],
    ["시각 이형", { ...ps, at: "어제" }], ["null", null],
  ];
  for (const [nm, v] of BAD) ok(ME.validateJob({ ...good, parkSeen: v }) === "parkSeen", "형식 위반=손상(" + nm + ")");
}
{
  // 동형 실증 2: 정밀형 답 거부+재시도 미사용 → '한 번 스스로 다시 물음' ⇔ 실행기도 다음 확인에서 1회 다시 부름 · 그 뒤 '없음' ⇔ 다시 안 부름
  const ws = setup("prec", "precision");
  let calls = 0;
  const bad = () => { calls++; return { ok: false, failureKind: "result-invalid", detail: "형식 깨짐" }; };
  const pb = (over) => base(ws, { mode: "precision", adapters: { precision: bad }, ...(over || {}) });
  const r1 = ME.runEnrich(ws, pb());
  const j1 = jobOf(ws);
  const c1 = calls;
  ok(r1.outcome === "parked" && r1.reason === "precision-failed" && c1 >= 1, "(전제) 정밀형 형식 거부로 보류: " + JSON.stringify(r1) + " 호출 " + c1);
  ok(F && F.enrichNextAuto(j1, {}, null) === "auto-retry-once" && F.enrichHumanActionNeeded(j1, {}, null) === null, "화면 판정: 한 번 스스로 다시 물음 · 사람 몫 아님");
  const r2 = ME.runEnrich(ws, pb());
  const j2 = jobOf(ws);
  ok(calls > c1 && j2 && Number.isInteger(j2.retryFrom), "실행기도 다음 확인에서 스스로 다시 부름(자동 재시도 1회): 호출 " + c1 + "→" + calls + " " + JSON.stringify(r2));
  const c2 = calls;
  ok(j2 && j2.phase === "parked" && F.enrichNextAuto(j2, {}, null) === "none" && F.enrichTodoKind(j2, "none", F.enrichHumanActionNeeded(j2, {}, null), F.enrichInputSince(j2)) === "retry-unknown", "재시도를 쓴 뒤 화면 판정: 없음 · 다시 시도(확인 전)");
  ME.runEnrich(ws, pb());
  ok(calls === c2, "그 뒤 실행기도 다시 부르지 않음(무한 재과금 없음)");
  const j3 = jobOf(ws);
  ok(F && F.enrichSameFailureStreak(j3) >= 2, "같은 단계·같은 실패가 이어진 수가 2 이상으로 관찰됨: " + F.enrichSameFailureStreak(j3));
}

{
  // git 프로젝트의 입력 지문=지금 커밋+바뀐 파일 목록·내용 — 내용이 같아도 커밋만 하면 '달라짐'(화면 문구가 '파일 내용이나 커밋'이라고 말하는 근거)
  const { spawnSync } = require("child_process");
  const git = (cwd, ...args) => spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", windowsHide: true });
  if (git(os.tmpdir(), "--version").status !== 0) ok(true, "(git 없음 — 커밋만 바뀐 경우 시험 생략)");
  else {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "epv_git_"));
    put(ws, "src/a.js", "// a\nexport const A = 1;\n");
    git(ws, "init", "-q"); git(ws, "add", "-A"); git(ws, "commit", "-q", "-m", "init");
    fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
    fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
    MB.grantConsent(ws, "test");
    if (MR.initTopologyForBootstrap(ws).st !== "created" || MB.ensureQueue(ws, PM) !== true) throw new Error("git setup");
    ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
    put(ws, "src/a.js", "// a\nexport const A = 5;\n"); // 커밋 안 한 변경(바뀐 파일 1)
    let calls = 0;
    const bad = () => { calls++; return { ok: false, failureKind: "result-invalid", detail: "형식 깨짐" }; };
    ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
    ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
    ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
    const g1 = jobOf(ws);
    ok(!!g1 && g1.phase === "parked" && F && F.enrichInputSince(g1) === "same", "(전제 git) 보류 확인 뒤 그대로: " + JSON.stringify(g1 && { phase: g1.phase, r: g1.parkedReason, ps: g1.parkSeen }));
    git(ws, "commit", "-q", "--allow-empty", "-m", "empty");
    ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
    const g2 = jobOf(ws);
    ok(!!g2 && g2.phase === "parked" && F && F.enrichInputSince(g2) === "changed" && calls === 2, "git: 파일 내용은 그대로이고 커밋만 생겨도 '달라짐'(호출 없음): " + JSON.stringify(g2 && g2.parkSeen));
  }
}

{
  // 검증 1판 blocker f-184da6e2 반례: 실패 입력 A → B 관찰('달라짐') → A로 되돌림 → 다음 확인에서 전수 목록 미완료(입력 지문 못 구함)
  // 종전: 옛 관찰이 남아 '달라짐'·다시 시도 권함 · 정정: 지난 관찰을 지워 '모름'
  const ws = setup("nullfp", "self");
  let calls = 0;
  const bad = () => { calls++; return { ok: false, failureKind: "result-invalid", detail: "형식 깨짐" }; };
  ME.runEnrich(ws, base(ws, { adapters: { self: bad } })); ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  put(ws, "src/a.js", "// a\nexport const A = 7;\n");
  ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  const n1 = jobOf(ws);
  ok(!!n1 && n1.phase === "parked" && F && F.enrichInputSince(n1) === "changed", "(전제) B 관찰 → 달라짐: " + JSON.stringify(n1 && n1.parkSeen));
  put(ws, "src/a.js", "// a\nexport const A = 1;\n");
  const orig = MR.collectInventory;
  MR.collectInventory = function () { const r = orig.apply(this, arguments); return r && r.cov ? { ...r, cov: { ...r.cov, scanComplete: false } } : r; };
  let rN = null;
  try { rN = ME.runEnrich(ws, base(ws, { adapters: { self: bad } })); } finally { MR.collectInventory = orig; }
  const n2 = jobOf(ws);
  ok(calls === 2 && !!n2 && n2.phase === "parked", "(전제) 전수 목록 미완료 실행은 호출 없이 보류 유지: " + JSON.stringify(rN));
  ok(!!n2 && n2.parkSeen === undefined && F && F.enrichInputSince(n2) === "unknown" && F.enrichTodoKind(n2, "none", "action", F.enrichInputSince(n2)) === "retry-unknown", "입력 지문을 못 구하면 지난 관찰을 지움 → '모름'(옛 관찰로 다시 시도를 권하지 않음): " + JSON.stringify(n2 && n2.parkSeen));
  ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  const n3 = jobOf(ws);
  ok(!!n3 && n3.parkSeen && F.enrichInputSince(n3) === "same", "다음 정상 확인에서 다시 관찰(A로 되돌린 지금=그대로)");
}

console.log("[5] 화면 — 세 줄 문구 함수(산출물에서 꺼내 실제 호출)");
const webSrc = [tbl(outSrc, "var PARK_REASONS=", "};"), tbl(outSrc, "var FAIL_TEXT=", "};"), tbl(outSrc, "var NEXT_AUTO_TEXT=", "};"), tbl(outSrc, "var NEXT_CHECK_NOTE=", "];"), tbl(outSrc, "var TODO_TEXT=", "};"),
  pick(outSrc, "function failureText("), pick(outSrc, "function failureAdvice("), pick(outSrc, "function parkReasonText("), pick(outSrc, "function nextAutoText("), pick(outSrc, "function enrichParkLines("),
  pick(outSrc, "function enrichSteps("), tbl(outSrc, "var STEP_LABEL=", "};"), pick(outSrc, "function stepLabel("), tbl(outSrc, "var STEP_NUM=", "];"), pick(outSrc, "function stepsText("),
  tbl(outSrc, "var ATTN_MS=", ";"), pick(outSrc, "function markAttn("), tbl(outSrc, "var PARK_SUMMARY=", "};"), pick(outSrc, "function parkSummary("), "const openPanels=new Set();", pick(outSrc, "function keyedDetails(")].join("\n");
const mkWeb = (T) => new Function("T", webSrc + "\nreturn { enrichParkLines, nextAutoText, parkReasonText, failureText, enrichSteps, stepsText, stepLabel, parkSummary };")(T);
const W = mkWeb((ko) => ko);
const WE = mkWeb((ko, en) => en);
{
  const LF = { code: "schema-invalid", stage: "validation" };
  const job = (todo, nextAuto, over) => ({ phase: "parked", parkedReason: "self-failed", nextAuto, todo, streak: 1, inputSince: "unknown", lastFailure: LF, ...(over || {}) });
  ok(W.enrichParkLines({ phase: "parked", parkedReason: "self-failed", lastFailure: LF }, {}, "self") === null, "자료에 새 칸이 없으면 null(호출자가 종전 한 줄 문구로)");
  const L = W.enrichParkLines(job("retry-same", "none", { streak: 3 }), {}, "self");
  ok(!!L && Object.keys(L).join(",") === "state,next,todo,steps", "세 줄(지금 상태·다음 자동 계기·지금 하실 일)+단계 버튼 목록(§4 · D-3)");
  ok(L.state.startsWith(W.parkReasonText("self-failed", null)) && L.state.includes(" · 마지막 시도: " + W.failureText(LF)), "① 지금 상태=멈춘 사유+마지막 시도 결과(종전 문구 재사용)");
  ok(L.state.includes("같은 결과가 3번 연속 관찰됐어요"), "① 같은 결과 3번 연속 → 관찰 문구");
  ok(!W.enrichParkLines(job("retry-same", "none", { streak: 1 }), {}, "self").state.includes("연속 관찰"), "① 1번이면 연속 문구 없음");
  const allTxt = [];
  for (const k of ["code-change", "next-check", "after-reprobe", "auto-retry-once", "new-consent", "none"]) allTxt.push(W.nextAutoText(k));
  ok(!/소용없|무의미|헛수고|pointless|useless/i.test(allTxt.join(" ") + Object.values(L).join(" ")), "판단 문구('소용없다' 등) 없음 — 관찰만");
  ok(W.nextAutoText("code-change").startsWith("코드 파일(또는 지도에 있는 설정 파일)이 바뀌면") && W.nextAutoText("auto-retry-once").includes("자동 재시도 1회"), "② 다음 자동 계기 문구(코드 바뀌면 · 자동 재시도 1회)");
  ok(["code-change", "next-check", "after-reprobe", "auto-retry-once", "new-consent"].every((k) => W.nextAutoText(k).includes("30분마다")) && !W.nextAutoText("none").includes("30분마다"), "② 자동 계기가 있을 때만 '다음 확인' 주기(30분·바로)를 덧붙임");
  ok(W.nextAutoText("next-check").includes("지도 세대가 바뀌면 30분을 기다리지 않고 다음 점검 때(점검은 5분에 한 번까지)") && W.nextAutoText("next-check").includes("준비 점검 직후엔 바로") && !/지도 세대가 바뀌거나 준비 점검 직후엔 바로/.test(W.nextAutoText("next-check")), "② 새 지도 세대는 30분 대기만 건너뛰고 5분 간격 제한은 남음 — '바로'는 준비 점검 직후에만(검증 1판 [보완])");
  ok(W.nextAutoText("none").startsWith("없음 — 이 작업은 스스로 다시 하지 않아요"), "② 없으면 없다고");
  ok(W.nextAutoText("zzz").includes("알 수 없음(zzz)"), "② 모르는 열쇠는 사라지지 않고 그대로 보임");
  const TD = { wait: "지금 하실 일은 없어요", probe: "'🔎 다시 점검'을 눌러 준비 점검을 통과시키면", consent: "자동 보강 동의를 다시 해 주세요", "retry-check-env": "담당 실행 파일·설정·연결을 확인한 뒤", "retry-changed": "마지막 실패 뒤 파일 내용이나 커밋이 달라졌어요", "retry-same": "마지막 실패 뒤 파일 내용·커밋이 그대로예요", "retry-unknown": "담당을 다시 불러요(사용량 소모)" };
  for (const [k, w] of Object.entries(TD)) { const l = W.enrichParkLines(job(k, k === "wait" ? "next-check" : "none"), {}, "self"); ok(l.todo.includes(w), "③ 할 일 '" + k + "' 문구"); }
  ok(W.enrichParkLines(job("retry-same", "none"), {}, "self").todo.includes("파일을 고친 뒤 다시 시도하는 쪽을 권해요") && W.enrichParkLines(job("retry-same", "none"), {}, "self").todo.includes("그대로 둬도 돼요"), "③ 그대로면 '같은 이유로 또 버려질 수 있음 — 고친 뒤 권함'");
  // [§4 (나)(라) · D-3] 단계 목록 = 실제 버튼 이름 순서 · 스스로 다시 시작(할 일 없음)·점검만·동의만이면 '다시 시도' 없음
  {
    const ST = (k, rd, mode, cons) => W.enrichParkLines(job(k, k === "wait" ? "next-check" : "none"), rd || {}, mode || "self", cons).steps.join(",");
    ok(ST("wait") === "" && ST("probe") === "probe" && ST("consent", null, "self", false) === "consent", "단계: 할 일 없음=[] · 점검만=[다시 점검] · 동의만=[동의] — 셋 다 '다시 시도' 없음");
    ok(["retry-check-env", "retry-changed", "retry-same", "retry-unknown"].every((k) => ST(k) === "retry"), "단계: 다시 시도 갈래 4종(기본 담당)=[다시 시도] — '그대로'·'모름'도 눌러야 진행되므로 단계에 있음");
    ok(["retry-check-env", "retry-changed", "retry-same", "retry-unknown"].every((k) => ST(k, { precision: { ok: false, reason: "probe-failed" } }, "precision") === "probe,retry"), "단계: 다시 시도 갈래인데 지금 고른 담당이 미준비=[① 다시 점검, ② 다시 시도]");
    ok(ST("retry-changed", { precision: { ok: true } }, "precision") === "retry" && ST("retry-changed", {}, "precision") === "retry", "단계: 담당이 준비됐거나 준비 자료가 없으면 앞 단계 없음(종전 앞머리 조건과 같음)");
    ok(ST("consent", null, "precision", true) === "" && ST("consent", null, "self", true) === "", "단계: 지금 고른 담당의 동의가 이미 있으면 동의 버튼 없음(다른 담당의 작업 — 이 화면 버튼으로 안 풀림)");
    ok(W.enrichParkLines(job("consent", "new-consent"), {}, "self", false).todo.startsWith("'자동 보강 켜기'를 눌러 자동 보강 동의를 다시 해 주세요") && W.enrichParkLines(job("consent", "new-consent"), {}, "economy", false).todo.startsWith("'동의하고 다시 켜기'를 눌러 자동 보강 동의를 다시 해 주세요"), "동의 문구가 실제 버튼 이름으로 시작(기본 담당·유료 담당)");
    ok(!W.enrichParkLines(job("consent", "new-consent"), {}, "economy", true).todo.startsWith("'"), "동의 버튼이 없으면 버튼 이름도 말하지 않음");
    ok(W.stepsText(["probe", "retry"], "precision") === "① 🔎 다시 점검 → ② 다시 시도 — 다시 시도는 담당을 다시 불러 사용량이 들어요" && W.stepsText(["retry"], "self").startsWith("'다시 시도'") && W.stepsText(["probe"], "precision") === "'🔎 다시 점검' — 통과하면 스스로 다시 시작해요" && W.stepsText(["consent"], "economy") === "'동의하고 다시 켜기' — 동의하면 스스로 다시 시작해요", "개요 문구=단계 이름 순서+첫 단계 결과 한마디");
    ok(!/[가-힣]/.test(WE.stepsText(["probe", "retry"], "precision") + WE.stepsText(["consent"], "self") + WE.stepsText(["probe"], "auto")), "영어 개요 단계 문구에 한글 없음");
    ok(W.parkSummary(["probe", "retry"], {}) === "① 준비 점검을 통과시킨 뒤 ② 다시 시도를 눌러 주세요" && W.parkSummary(["probe"], {}) === "준비 점검을 통과하면 스스로 다시 시작해요" && W.parkSummary(["consent"], {}) === "동의하면 스스로 다시 시작해요" && W.parkSummary([], { nextAuto: "code-change" }).startsWith("지금 하실 일은 없어요 — 코드 파일(또는 지도에 있는 설정 파일)이 바뀌면") && W.parkSummary([], { nextAuto: "zzz" }).endsWith("아래 '자세히'를 보세요"), "한 줄 요약(§6): 단계별 · 스스로 다시 시작이면 다음 자동 계기(긴 주기 설명은 '자세히'에만)");
    ok(!/[가-힣]/.test(WE.parkSummary(["probe", "retry"], {}) + WE.parkSummary(["retry"], { todo: "retry-same" }) + WE.parkSummary([], { nextAuto: "auto-retry-once" })), "영어 요약에 한글 없음");
  }
  {
    const TT = ["wait", "probe", "consent", "retry-check-env", "retry-changed", "retry-same", "retry-unknown"].map((k) => W.enrichParkLines(job(k, "none"), {}, "self").todo).join(" ");
    ok(!/호출 1회|한 번 더 불러요|one provider call|once more/.test(TT), "할 일 문구가 호출 수를 단정하지 않음(자동형은 경제형 실패 뒤 정밀형까지 부를 수 있음 — 검증 1판 [보완])");
    const AT = "2026-10-29T05:07:00.000Z", d0 = new Date(AT), w0 = (d0.getMonth() + 1) + "/" + d0.getDate() + " " + String(d0.getHours()).padStart(2, "0") + ":" + String(d0.getMinutes()).padStart(2, "0");
    ok(W.enrichParkLines(job("retry-changed", "none", { inputSeenAt: AT }), {}, "self").todo.endsWith("(" + w0 + "에 확인한 결과)"), "달라짐에는 확인 시각을 붙임(그 뒤 되돌렸을 수 있음 — 지금 상태와 구분): " + w0);
    ok(W.enrichParkLines(job("retry-same", "none", { inputSeenAt: AT }), {}, "self").todo.endsWith("(" + w0 + "에 확인한 결과)"), "그대로에도 확인 시각을 붙임");
    ok(!W.enrichParkLines(job("retry-unknown", "none", { inputSeenAt: AT }), {}, "self").todo.includes("확인한 결과") && !W.enrichParkLines(job("retry-changed", "none"), {}, "self").todo.includes("확인한 결과") && !W.enrichParkLines(job("retry-changed", "none", { inputSeenAt: "어제" }), {}, "self").todo.includes("확인한 결과"), "모름·시각 없음·시각 이형에는 붙이지 않음");
    ok(!/[가-힣]/.test(WE.enrichParkLines(job("retry-changed", "none", { inputSeenAt: AT }), {}, "self").todo), "영어 확인 시각 문구에 한글 없음");
  }
  const pre = W.enrichParkLines(job("retry-changed", "none"), { precision: { ok: false, reason: "probe-failed" } }, "precision");
  ok(pre.todo.startsWith("① '🔎 다시 점검'으로 준비 점검을 통과시킨 뒤 ② '다시 시도'를 눌러 주세요(점검만으로는 이 보류가 열리지 않아요)") && pre.todo.includes("마지막 실패 뒤 파일 내용이나 커밋이 달라졌어요") && pre.steps.join(",") === "probe,retry", "③ 지금 고른 담당이 미준비면 실제 버튼 이름 순서로 '① 🔎 다시 점검 → ② 다시 시도'(앞머리)+단계 둘");
  ok(!W.enrichParkLines(job("retry-changed", "none"), { precision: { ok: true } }, "precision").todo.startsWith("①"), "③ 담당이 준비돼 있으면 앞머리 없음");
  ok(!W.enrichParkLines(job("retry-changed", "none"), {}, "self").todo.startsWith("①"), "③ 기본 담당(self)은 준비 점검 앞머리 대상 아님(종전 조건 유지)");
  ok(!W.enrichParkLines(job("wait", "next-check"), { precision: { ok: false } }, "precision").todo.startsWith("①"), "③ 다시 시도 갈래가 아니면 앞머리 없음");
  ok(!/위의 🔎 준비 점검|Check readiness above/.test(W.enrichParkLines(job("retry-changed", "none"), { precision: { ok: false } }, "precision").todo + WE.enrichParkLines(job("retry-changed", "none"), { precision: { ok: false } }, "precision").todo), "할 일 문구가 실제 없는 버튼 이름('준비 점검')·위치('위의')를 말하지 않음");
  const nr = W.enrichParkLines({ phase: "parked", parkedReason: "precision-not-ready", nextAuto: "next-check", todo: "wait", streak: 0, lastFailure: null }, { precision: { ok: true } }, "precision");
  ok(nr.state.includes("(지금은 준비돼 있어요)") && !nr.state.includes("다시 시도해 볼 수 있어요"), "① 그 사이 준비됐으면 사실만(다시 시도 권유는 ③ 몫 — '할 일 없음'과 어긋나지 않게)");
  // 영어 — 한글이 섞이지 않음
  for (const k of Object.keys(TD)) { const l = WE.enrichParkLines(job(k, k === "wait" ? "next-check" : "none", { streak: 2 }), { precision: { ok: false } }, "precision"); ok(!/[가-힣]/.test(l.state + l.next + l.todo), "영어 화면에 한글 없음 (" + k + ")"); }
  for (const k of ["code-change", "next-check", "after-reprobe", "auto-retry-once", "new-consent", "none"]) ok(!/[가-힣]/.test(WE.nextAutoText(k)), "영어 다음 자동 계기에 한글 없음 (" + k + ")");
}

console.log("[6] 화면 — 사용량 패널 '0회인 이유'(산출물에서 꺼내 실제 호출)");
{
  const zr = pick(outSrc, "var zeroReason=function(prefix){");
  ok(zr.length > 0, "컴파일 산출물에서 '0회인 이유' 함수 추출 가능");
  const mkZ = (d) => new Function("T", "d", webSrc + "\n" + zr + "\nreturn zeroReason;")((ko) => ko, d);
  const OLD = "같은 일을 자동으로 반복하지 않으므로, 정찰 구역의 '다시 시도'를 눌러야 다시 진행돼요";
  const z1 = mkZ({ enrich: { job: { phase: "parked", parkedReason: "input-doc-only", provider: null, nextAuto: "code-change", todo: "wait" } }, mapReadiness: {} })("map-enrich");
  ok(z1.includes("다음 자동 계기: 코드 파일(또는 지도에 있는 설정 파일)이 바뀌면") && !z1.includes(OLD), "스스로 다시 시작하는 사유에 '다시 시도를 눌러야'가 붙지 않음(문서만 바뀜): " + z1);
  const z2 = mkZ({ enrich: { job: { phase: "parked", parkedReason: "precision-failed", provider: "precision", nextAuto: "auto-retry-once", todo: "wait", lastFailure: { code: "schema-invalid", stage: "validation" } } }, mapReadiness: {} })("map-enrich");
  ok(z2.includes("한 번 스스로 다시 물어요(자동 재시도 1회)") && !z2.includes(OLD) && !z2.includes("사용량 소모"), "마지막 시도가 있어도 같은 문구 · 다시 시도 조언은 카드 한 곳에서만: " + z2);
  const z3 = mkZ({ enrich: { job: { phase: "parked", parkedReason: "self-failed", provider: "self", nextAuto: "none", todo: "retry-same" } }, mapReadiness: {} })("map-enrich");
  ok(z3.includes("다음 자동 계기: 없음") && z3.includes("지금 하실 일은 정찰 구역의 자동 보강 줄에 있어요"), "자동 계기가 없으면 없다고 하고 할 일의 위치를 안내");
  const z4 = mkZ({ enrich: { job: { phase: "parked", parkedReason: "self-failed", provider: "self", lastFailure: { code: "schema-invalid", stage: "validation" } } }, mapReadiness: {} })("map-enrich");
  ok(z4.includes(OLD) && z4.includes("사용량 소모"), "자료에 새 칸이 없으면 종전 문구 그대로(방어 경로 무회귀)");
  const z5 = mkZ({ enrich: { job: { phase: "parked", parkedReason: "source-changed", provider: "self", nextAuto: "next-check", todo: "wait" } }, mapReadiness: {} })("map-adjudicate");
  ok(z5.startsWith("이 판정은 자동 보강이 도는 중에만 생겨요.") && z5.includes("다음 확인 때 스스로 다시 시작해요"), "검증 담당 판정 칸도 같은 문구");
}

console.log("[6b] 화면 — 지도 카드 보강 상태 줄(산출물의 카드 코드를 가짜 화면 요소로 실제 실행)");
{
  const s0 = outSrc.indexOf("// P8 — 자동 보강 상태 줄");
  const e0 = outSrc.indexOf("row.appendChild(st9);", s0);
  ok(s0 > 0 && e0 > s0, "컴파일 산출물에서 카드 코드 구간 추출 가능");
  const seg = outSrc.slice(s0, e0 + "row.appendChild(st9);".length) + "\n}";
  const mkEl = (tag) => { const cls = new Set(), attrs = {}, on = {}; return { tag, children: [], textContent: "", style: {}, className: "", title: "", disabled: false, cls, attrs, on, appendChild(c) { this.children.push(c); return c; }, replaceChildren() { this.children = []; }, addEventListener(t, f) { on[t] = f; }, setAttribute(k, v) { attrs[k] = String(v); }, getAttribute(k) { return k in attrs ? attrs[k] : null; }, classList: { add(c) { cls.add(c); }, remove(c) { cls.delete(c); }, contains(c) { return cls.has(c); }, toggle(c, f) { if (f) cls.add(c); else cls.delete(c); } } }; };
  const doc = { createElement: mkEl, createTextNode: (t) => ({ tag: "#text", textContent: t, children: [] }) };
  const textOf = (n) => (n.textContent || "") + (n.children || []).map(textOf).join("");
  const buttons = (n) => (n.children || []).flatMap((c) => (c.tag === "button" ? [c] : buttons(c)));
  const posted = [];
  const cardDefs = tbl(outSrc, "const cardWs9=", ";") + "\n" + tbl(outSrc, "const cardSlot9=", ";"); // 카드 머리의 '보이던 프로젝트·언어 칸'(검증 4회차 blocker f-4c813a6d) — 산출물 그대로
  ok(cardDefs.includes("d.enrich.ws") && cardDefs.includes("d.enrich.slot"), "카드 머리에서 보이던 프로젝트·언어 칸 정의 추출 가능");
  const runCard = (enrich, mmCur, rd, attnAt) => { const row = mkEl("row"); new Function("T", "d", "mmCur", "row", "document", "vscode", "UI_EN", "attnAt", webSrc + "\nattnUntil=attnAt||0;\n" + cardDefs + "\n" + seg)((ko) => ko, { enrich, mapReadiness: rd || {} }, mmCur, row, doc, { postMessage(m) { posted.push(m); } }, false, attnAt); return row.children[0]; };
  const CS = { phase: "parked", parkedReason: "consent-stale", nextAuto: "new-consent", todo: "consent", streak: 0, inputSince: "unknown", inputSeenAt: null, lastFailure: null, calls: null };
  // 검증 1판 blocker f-90eaf417 반례: 동의를 거둔 뒤 생긴 '동의 세대 바뀜' 보류 — 지금 동의가 없어도 세 줄이 나와야 함
  const a = runCard({ selfAuto: false, paidMode: null, consentSt: "ok", job: CS }, null);
  const ta = textOf(a), lines = a.children.filter((c) => c.tag === "div");
  ok(!ta.includes("꺼짐") && ta.includes("자동 보강: 보류됨") && ta.includes("지금 상태: ") && ta.includes("다음 자동 계기: 자동 보강 동의를 다시 하면 스스로 다시 시작해요") && ta.includes("지금 하실 일: '자동 보강 켜기'를 눌러 자동 보강 동의를 다시 해 주세요"), "동의 없는 '동의 세대 바뀜' 보류도 세 줄(꺼짐으로 덮지 않음): " + ta.slice(0, 160));
  const actOf = (card) => (card.children || []).find((x) => x.getAttribute && x.getAttribute("data-park-actions") === "1"); // §6: 제목 바로 아래 버튼 줄
  const todoLine = actOf(a);
  ok(!!todoLine && buttons(todoLine).map((b) => b.textContent).join("|") === "자동 보강 켜기" && buttons(a).length === 1, "★동의만 하면 되는 보류=제목 아래 버튼 줄에 '자동 보강 켜기' 하나(눌러도 다시 멈추는 '다시 시도'는 숨김 — §4 (라) · §6)");
  ok(buttons(todoLine)[0].className === "" && buttons(todoLine)[0].getAttribute("data-attn") === "enrich-step", "첫 단계 버튼=기본(강조) 모양 · 개요 이동 표지");
  ok(textOf(todoLine).endsWith("동의하면 스스로 다시 시작해요"), "버튼 곁 한 줄 요약(동의)");
  const b = runCard({ selfAuto: false, paidMode: null, consentSt: "ok", job: { ...CS, nextAuto: undefined, todo: undefined } }, null);
  ok(textOf(b).startsWith("자동 보강: 꺼짐"), "대조: 자료에 새 칸이 없으면 종전대로 꺼짐 문구");
  const e = runCard({ selfAuto: false, paidMode: null, consentSt: "ok", job: { ...CS, parkedReason: "self-failed", nextAuto: "none", todo: "retry-same" } }, null);
  ok(textOf(e).startsWith("자동 보강: 꺼짐"), "대조: 동의를 끈 사용자의 다른 보류는 꺼짐 그대로(자동 실행 안내 안 함 — 사람 몫 판정의 옵트인 게이트와 같음)");
  const c = runCard({ selfAuto: true, paidMode: null, consentSt: "ok", job: { ...CS, parkedReason: "self-failed", nextAuto: "none", todo: "retry-changed", streak: 2, lastFailure: { code: "schema-invalid", stage: "validation" }, calls: { line: "호출 2회", citation: "인용 1/1" } }, carry: { pending: 1, sample: ["src/x.js"], waiting: false } }, null);
  const tc = textOf(c);
  // [§6 · 사용자 결정 2026-11-01 '버튼을 맨 위 따로'] 카드=제목 → 버튼 줄(버튼+한 줄 요약) → 접힌 '자세히'(세 줄+기록)
  ok(c.children.length === 3 && textOf(c.children[0]) === "자동 보강: 보류됨" && c.children[1].getAttribute("data-park-actions") === "1" && c.children[2].tag === "details", "★카드 순서: 제목 → 버튼 줄 → 접힌 '자세히'(버튼이 설명 문장 끝에 묻히지 않음): " + c.children.map((x) => x.tag + ":" + textOf(x).slice(0, 10)).join(" / "));
  const det = c.children[2], lc = det.children.filter((x) => x.tag === "div");
  ok(det.children[0].tag === "summary" && det.children[0].textContent.startsWith("자세히") && !det.open, "'자세히'는 처음엔 접혀 있음(열고 닫은 상태는 다시 그려도 유지 — keyedDetails)");
  ok(lc.length === 4 && textOf(lc[0]).startsWith("지금 상태: ") && textOf(lc[1]).startsWith("다음 자동 계기: ") && textOf(lc[2]).startsWith("지금 하실 일: ") && textOf(lc[3]).startsWith("기록: ") && buttons(det).length === 0, "'자세히' 안: 지금 상태 → 다음 자동 계기 → 지금 하실 일 → 기록 · 버튼은 없음(버튼은 위 버튼 줄에만)");
  ok(textOf(lc[0]).includes("같은 결과가 2번 연속 관찰됐어요") && textOf(lc[3]).includes("호출 2회") && textOf(lc[3]).includes("인용 1/1") && textOf(lc[3]).includes("칸이 모자라 아직 못 보낸 파일 1개") && !textOf(lc[0]).includes("호출 2회"), "호출 횟수·인용 측정·밀린 파일은 '기록' 줄에만");
  const ac = actOf(c);
  ok(buttons(ac).map((b) => b.textContent).join("|") === "다시 시도" && textOf(ac).endsWith("누르면 담당을 다시 불러 물어요(사용량이 들어요)") && ac.children[0].tag === "button", "버튼 줄=버튼이 맨 앞 + 한 줄 요약");
  const rb = buttons(c).find((x) => x.textContent === "다시 시도");
  ok(!!rb && rb.className === "", "권할 때(달라짐) '다시 시도'는 기본(강조) 모양");
  const c2 = runCard({ selfAuto: true, paidMode: null, consentSt: "ok", job: { ...CS, parkedReason: "self-failed", nextAuto: "none", todo: "retry-same" } }, null);
  ok(buttons(c2).find((x) => x.textContent === "다시 시도").className === "", "★'그대로'여도 눌러야 진행되면 강조(D-3가 묶음 4의 '권할 때만'을 대체) — 문구는 '같은 이유로 또 버려질 수 있어요' 그대로");
  ok(textOf(c2).includes("같은 이유로 또 버려질 수 있어요"), "그대로일 때의 주의 문구 유지");
  // [§4 (나)(다)(라)(바)] 단계 버튼 — 실제 이름 순서 · 첫 단계만 강조 · 스스로 다시 시작이면 '다시 시도' 없음 · 반짝임
  {
    const P = { ...CS, parkedReason: "precision-failed", nextAuto: "none", todo: "retry-changed", lastFailure: { code: "schema-invalid", stage: "validation" } };
    const two = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: P }, "precision", { precision: { ok: false, reason: "probe-failed" } });
    const tl2 = actOf(two);
    const bs2 = buttons(tl2);
    ok(bs2.map((b) => b.textContent).join("|") === "① 🔎 다시 점검|② 다시 시도" && textOf(tl2).endsWith("① 준비 점검을 통과시킨 뒤 ② 다시 시도를 눌러 주세요") && textOf(two.children[2]).includes("① '🔎 다시 점검'으로 준비 점검을 통과시킨 뒤 ② '다시 시도'를 눌러 주세요"), "★점검 먼저인 보류=제목 아래 버튼 줄에 같은 순서·같은 이름의 버튼 둘 + 요약 · 자세한 문구는 '자세히' 안: " + bs2.map((b) => b.textContent).join("|"));
    ok(bs2[0].className === "" && bs2[1].className === "secondary" && bs2[0].getAttribute("data-attn") === "enrich-step" && bs2[1].getAttribute("data-attn") === null, "첫 단계(다시 점검)만 강조·개요 이동 표지 · 둘째 단계는 보조 모양");
    posted.length = 0; bs2[0].on.click(); bs2[1].on.click();
    ok(posted.map((m) => m.type).join(",") === "runMapProbe,retryEnrich" && bs2[0].textContent === "점검 중…", "① 버튼=준비 점검 실행(위의 '🔎 다시 점검'과 같은 메시지) · ② 버튼=다시 시도");
    ok(bs2[1].title.includes("지난 답에서 제외된 항목의 이유"), "다시 시도 단계 버튼에도 지난 답 제외 이유 안내(종전 그대로)");
    const one = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: P }, "precision", { precision: { ok: true } });
    ok(buttons(one).map((b) => b.textContent).join("|") === "다시 시도" && buttons(one)[0].className === "", "담당이 준비되면 단계 하나(번호 없이 '다시 시도') · 강조");
    for (const [nm, jb, rd9] of [["할 일 없음(문서만 바뀜)", { ...P, parkedReason: "input-doc-only", nextAuto: "code-change", todo: "wait", lastFailure: null }, {}], ["자동 재시도 1회", { ...P, nextAuto: "auto-retry-once", todo: "wait" }, {}], ["점검만", { ...P, parkedReason: "precision-not-ready", todo: "probe", lastFailure: null }, { precision: { ok: false, reason: "probe-failed" } }]]) {
      const cc = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: jb }, "precision", rd9);
      ok(!buttons(cc).some((b) => /다시 시도/.test(b.textContent)), "★스스로 다시 시작하거나 다른 단계만 필요하면 '다시 시도' 없음(" + nm + "): " + buttons(cc).map((b) => b.textContent).join("|"));
    }
    const pr = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: { ...P, parkedReason: "precision-not-ready", todo: "probe", lastFailure: null } }, "precision", { precision: { ok: false, reason: "probe-failed" } });
    ok(buttons(pr).map((b) => b.textContent).join("|") === "🔎 다시 점검" && buttons(pr)[0].className === "", "점검만=그 줄에 '🔎 다시 점검' 하나 · 강조");
    const wq = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", awaitingVerification: 2, job: { ...P, parkedReason: "input-doc-only", nextAuto: "code-change", todo: "wait", lastFailure: null } }, "precision", {});
    ok(buttons(wq).map((b) => b.textContent).join("|") === "확인 대기 다시 시도" && buttons(wq)[0].className === "secondary", "확인 대기 항목이 있으면 보류 중이어도 '확인 대기 다시 시도'는 남음(정기 실행은 저장된 답만 마무리 — 새 확인은 이 버튼으로만)");
    const wq2 = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", awaitingVerification: 2, job: P }, "precision", { precision: { ok: true } });
    ok(buttons(wq2).map((b) => b.textContent).join("|") === "다시 시도", "단계에 다시 시도가 있으면 확인 대기 버튼과 합침(같은 메시지 — 버튼 하나)");
    const pc = runCard({ selfAuto: false, paidMode: null, consentSt: "ok", job: { ...CS, nextAuto: "new-consent", todo: "consent" } }, "economy", {});
    posted.length = 0; buttons(pc)[0].on.click();
    ok(buttons(pc).map((b) => b.textContent).join("|") === "동의하고 다시 켜기" && posted.length === 1 && posted[0].type === "setMapMode" && posted[0].mode === "economy", "★유료 담당의 '동의 다시'=같은 담당 다시 고르기(확인 창·동의 기록) 버튼 — 종전엔 누를 버튼이 없었음");
    const cs2 = runCard({ selfAuto: false, paidMode: "economy", consentSt: "ok", job: { ...CS, nextAuto: "new-consent", todo: "consent" } }, "economy", {});
    ok(buttons(cs2).length === 0 && textOf(cs2).includes("지금 하실 일: 자동 보강 동의를 다시 해 주세요"), "지금 고른 담당의 동의가 이미 있는데 '동의 다시'면 버튼 없이 문구만(다른 담당의 작업)");
    // [§6] 버튼이 없는 보류(스스로 다시 시작)=버튼 줄에 '지금 하실 일은 없어요 — <다음 자동 계기>' 한 줄
    const ar = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: { ...P, nextAuto: "auto-retry-once", todo: "wait" } }, "precision", {});
    ok(buttons(actOf(ar)).length === 0 && textOf(actOf(ar)) === "지금 하실 일은 없어요 — 다음 확인 때 한 번 스스로 다시 물어요(자동 재시도 1회)", "★스스로 다시 시도하는 보류=버튼 없이 한 줄로 '지금 하실 일은 없어요 — 다음 확인 때 한 번 스스로 다시 물어요': " + textOf(actOf(ar)));
    // [2026-12-20 ⑤ · 11-21 승인 시안] 담당 호출 실패 보류에 하네스가 한 번 다시 열 예정이면 할 일 없음 + 강조하지 않은 '지금 다시 시도'(최후 수단)
    for (const [nm, na9, head9] of [["거절 중", "provider-recovery", "지금 하실 일은 없어요 — 담당이 지금 요청을 받지 못하는 상태예요"], ["받을 수 있음", "call-retry-once", "지금 하실 일은 없어요 — 다음 확인 때 한 번 스스로 다시 물어요(담당 호출이 실패한 뒤"]]) {
      const lr = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: { ...P, nextAuto: na9, todo: "wait", lastFailure: { code: "process-failed", stage: "call" } } }, "precision", {});
      const al = actOf(lr), lb = buttons(al);
      posted.length = 0; if (lb[0]) lb[0].on.click();
      ok(lb.length === 1 && lb[0].textContent === "지금 다시 시도" && lb[0].className === "secondary" && lb[0].getAttribute("data-last-resort") === "1" && lb[0].getAttribute("data-attn") === null && textOf(al).startsWith(head9) && textOf(al).endsWith("최후 수단") && posted.length === 1 && posted[0].type === "retryEnrich",
        "★" + nm + " — 할 일 없음 한 줄 + 강조하지 않은 '지금 다시 시도'(최후 수단 · 누르면 다시 시도와 같은 메시지): " + textOf(al).slice(0, 70) + " | " + lb.map((b) => b.textContent + ":" + b.className).join(","));
    }
    const rs = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: { ...P, todo: "retry-same" } }, "precision", { precision: { ok: true } });
    ok(textOf(actOf(rs)).includes("같은 이유로 또 버려질 수 있어요"), "'그대로'면 요약에도 '같은 이유로 또 버려질 수 있어요'(결정에 필요한 주의는 위에)");
    // 반짝임: 개요가 정한 마감 전이면 다시 그린 첫 단계 버튼에도 붙고, 마감이 지났으면 안 붙음
    const fl = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: P }, "precision", { precision: { ok: false } }, Date.now() + 5000);
    ok(buttons(fl)[0].classList.contains("attnpulse") && !buttons(fl)[1].classList.contains("attnpulse"), "★개요에서 온 뒤 다시 그려져도 첫 단계 버튼에 반짝임이 이어 붙음(둘째 단계는 아님)");
    const nf = runCard({ selfAuto: false, paidMode: "precision", consentSt: "ok", job: P }, "precision", { precision: { ok: false } }, Date.now() - 1);
    ok(!buttons(nf)[0].classList.contains("attnpulse"), "마감이 지났으면 반짝임 없음");
    // [검증 4회차 blocker f-4c813a6d · ab-1] 카드 버튼은 '보이던 프로젝트'(동의 버튼은 언어 칸까지)를 함께 보낸다 — 누르기 전에 활성 폴더가 바뀌어도 그 프로젝트에만
    const WA = "D:/proj-A";
    posted.length = 0;
    const bA = runCard({ ws: WA, slot: "en", selfAuto: false, paidMode: "precision", consentSt: "ok", job: P }, "precision", { precision: { ok: false } });
    buttons(bA)[0].on.click(); buttons(bA)[1].on.click();
    const pcA = runCard({ ws: WA, slot: "en", selfAuto: false, paidMode: null, consentSt: "ok", job: { ...CS, nextAuto: "new-consent", todo: "consent" } }, "economy", {});
    buttons(pcA)[0].on.click();
    const scA = runCard({ ws: WA, slot: "en", selfAuto: false, paidMode: null, consentSt: "ok", job: CS }, null, {});
    buttons(scA)[0].on.click();
    const qA = runCard({ ws: WA, slot: "en", selfAuto: false, paidMode: "precision", consentSt: "ok", awaitingVerification: 1, job: { ...P, parkedReason: "input-doc-only", nextAuto: "code-change", todo: "wait", lastFailure: null } }, "precision", {});
    buttons(qA)[0].on.click();
    ok(posted.length === 5 && posted.every((m) => m.ws === WA), "★카드의 단계 버튼·확인 대기 버튼이 모두 보이던 프로젝트를 실어 보냄: " + JSON.stringify(posted.map((m) => m.type + "@" + m.ws)));
    ok(posted[2].type === "setMapMode" && posted[2].mode === "economy" && posted[2].lang === "en" && posted[3].type === "grantEnrichSelf" && posted[3].lang === "en", "동의 버튼(유료·기본)은 카드가 동의를 읽은 언어 칸까지 실어 보냄");
    ok(posted.every((m) => m.lang === "en"), "★다시 점검·다시 시도·확인 대기 버튼도 카드의 언어 칸을 실어 보냄(화면 언어가 한국어여도 — 검증 5회차): " + JSON.stringify(posted.map((m) => m.type + ":" + m.lang)));
    const oldA = runCard({ ws: WA, slot: "ko", selfAuto: true, paidMode: null, consentSt: "ok", awaitingVerification: 1, job: { phase: "done", applied: 1, rejected: 0, investigation: 0 } }, null, {});
    posted.length = 0; buttons(oldA)[0].on.click();
    ok(posted.length === 1 && posted[0].type === "retryEnrich" && posted[0].ws === WA, "보류 아닌 확인 대기의 종전 버튼도 보이던 프로젝트를 실어 보냄");
    // [검증 5회차 경로 1] 카드 줄 전체(담당 고르기·위쪽 🔎 다시 점검 포함)를 실제 실행 — 화면이 저장 안 한 입력 때문에 한국어로 남아 있고(UI_EN=false) 카드 자료는 영어 칸이면, 버튼은 카드의 영어 칸을 보냄
    const r0 = outSrc.indexOf('const row=$("mapModeRow"); if(!row) return;');
    const r1 = outSrc.indexOf("row.appendChild(st9);", r0);
    ok(r0 > 0 && r1 > r0, "컴파일 산출물에서 지도 카드 줄 전체 구간 추출 가능");
    const rowSeg = outSrc.slice(r0, r1 + "row.appendChild(st9);".length) + "\n}";
    const runRow = (dd, uiEn) => { const row = mkEl("row"); new Function("T", "d", "document", "vscode", "UI_EN", "$", "safe", "on", webSrc + "\n" + rowSeg)((ko) => ko, dd, doc, { postMessage(m) { posted.push(m); } }, uiEn, () => row, (f) => f(), true); return row; };
    const rowA = runRow({ mapMode: { raw: "economy", mode: "economy" }, mapReadiness: {}, mapExcerpt: null, enrich: { ws: WA, slot: "en", selfAuto: false, paidMode: "economy", consentSt: "ok", job: { phase: "done", applied: 0, rejected: 0, investigation: 0 } } }, false);
    const pick9 = (txt) => buttons(rowA).find((b) => textOf(b).startsWith(txt));
    posted.length = 0; pick9("정밀형").on.click(); pick9("🔎 다시 점검").on.click();
    ok(posted.length === 2 && posted[0].type === "setMapMode" && posted[0].mode === "precision" && posted[0].lang === "en" && posted[0].ws === WA && posted[1].type === "runMapProbe" && posted[1].lang === "en" && posted[1].ws === WA,
      "★카드 위쪽 담당 고르기·🔎 다시 점검=카드가 보여 주는 언어 칸(화면 언어가 한국어로 남아 있어도)·보이던 프로젝트: " + JSON.stringify(posted));
  }
  // [D-2026-12-23-verdict-retry] 확인 대기 — 누르기 전 · 누른 직후 · 끝난 뒤 · 그 뒤(승인된 화면 글 그대로 · 글은 실제 함수가 만든 것)
  {
    const EC = require("../bridge/enrich-calls.js"), NOW = Date.now(), at = (min) => new Date(NOW - min * 60000).toISOString();
    const LAST = { judged: 21, applied: 9, rejected: 4, undecided: 8, overlapped: 0, later: 0, noAnswer: 0 }, PL = { known: true, here: 21, elsewhere: 52, branches: ["main"], samePlace: 0 };
    const DONE = { phase: "done", applied: 1, rejected: 0, investigation: 0 };
    const card = (o, over) => runCard({ selfAuto: true, paidMode: null, consentSt: "ok", job: DONE, verdict: EC.verdictCard({ places: PL, total: 73, asking: null, last: null, press: null, now: NOW, ...o }, "ko"), ...over }, null);
    const btn = (c) => buttons(c).map((b) => b.textContent).join("|");
    const c0 = card({});
    ok(textOf(c0).includes("확인 대기 21건 · 다른 갈래(main)에서 만든 제안 52건은 그 갈래로 돌아가면 이어서 판정해요") && btn(c0) === "확인 대기 다시 시도", "누르기 전 — 지금 갈래 수와 다른 갈래 안내, 단추: " + textOf(c0));
    const c1 = card({ asking: { at: 3, total: 21 } }), c1b = card({ press: { total: 21, queued: false } }), c1c = card({ press: { total: 21, queued: true } });
    ok(textOf(c1).endsWith("Codex에 판정 요청 중 — 3/21") && textOf(c1b).endsWith("Codex에 판정 요청 중 — 0/21") && textOf(c1c).endsWith("먼저 돌고 있는 자동 보강이 끝나면 이어서 판정해요") && [c1, c1b, c1c].every((c) => btn(c) === ""), "누른 직후 — 단추 대신 진행 한 줄(먼저 도는 실행이 있으면 그 사실)");
    ok(textOf(card({ last: { ...LAST, at: at(1) } })).endsWith("판정 끝 — 반영 9건 · 기각 4건 · 판단할 수 없어 넣지 않음 8건"), "끝난 뒤 — 결과 한 줄");
    const d7 = new Date(at(700)), hm = (d7.getMonth() + 1) + "/" + d7.getDate() + " " + String(d7.getHours()).padStart(2, "0") + ":" + String(d7.getMinutes()).padStart(2, "0");
    ok(textOf(card({ last: { ...LAST, at: at(700) } })).endsWith("마지막으로 한 일: " + hm + " · 21건 판정(반영 9 · 기각 4 · 넣지 않음 8)"), "그 뒤 — 언제 무엇을 했는지");
    ok(btn(card({ places: { ...PL, here: 0 } })) === "" && btn(card({}, { selfAuto: false })) === "자동 보강 켜기", "지금 갈래에 판정할 것이 없거나 자동 실행 동의가 없으면 눌러도 할 일이 없는 단추를 두지 않음");
    const pk = card({}, { job: { ...CS, parkedReason: "self-failed", nextAuto: "none", todo: "retry-same" } }), out = pk.children.filter((x) => x.tag !== "details").map(textOf).join("\n");
    ok(out.includes("확인 대기 21건 · 다른 갈래(main)에서 만든 제안 52건"), "보류 중이어도 접힌 칸 밖에서 보임");
    const EN = [EC.verdictCard({ places: { ...PL, samePlace: 1 }, total: 73, last: { ...LAST, overlapped: 1, later: 1, noAnswer: 1, at: at(1) }, now: NOW }, "en"), EC.verdictCard({ places: PL, press: { total: 2, queued: true }, now: NOW }, "en"), EC.verdictCard({ places: PL, last: { ...LAST, at: at(700) }, now: NOW }, "en")];
    ok(!/[가-힣]/.test(JSON.stringify(EN)) && EC.verdictResultText({ noAnswer: 2 }, "ko") === "판정한 것 없음 · Codex 답을 받지 못해 그대로 둔 것 2건" && EC.verdictCard({ places: { known: false, here: 1, elsewhere: 0 }, total: 73 }, "ko").here === 73, "영어 글에 한글 없음 · 답이 없었으면 끝났다고 하지 않음 · 갈래를 모르면 전체 수");
  }
  const dn = runCard({ selfAuto: true, paidMode: null, consentSt: "ok", job: { phase: "done", applied: 2, rejected: 0, investigation: 0, calls: { line: "호출 1회", citation: "" } }, awaitingVerification: 0 }, null);
  ok(dn.children.length === 0 && dn.textContent.startsWith("자동 보강: 완료") && dn.textContent.includes("호출 1회"), "보류가 아니면 종전 한 줄(기록도 같은 줄) — 무회귀");
}

console.log("[6c] 개요 — 자동 보강 멈춤 항목 문구=카드 단계 · 이동 대상=첫 단계 버튼(산출물에서 꺼내 실제 호출)");
{
  const da = pick(outSrc, "function decideActs(");
  ok(da.length > 0, "컴파일 산출물에서 개요 판정 함수 추출 가능");
  const mkDA = (T) => new Function("T", webSrc + "\n" + require("./_rf-prelude.js").pendingPrelude(outSrc) + pick(outSrc, "function scoutStop9(d){") + "\n" + da + "\nreturn decideActs;")(T); // 합산 함수가 부르는 제안 대기 한 출처(산출물 실물)
  const DA = mkDA((ko) => ko), DAE = mkDA((ko, en) => en);
  const P = { phase: "parked", parkedReason: "precision-failed", nextAuto: "none", todo: "retry-changed", streak: 1, inputSince: "changed", lastFailure: { code: "schema-invalid", stage: "validation" } };
  const dOf = (job, rd, raw, ha, ex) => ({ integrity: [], enrich: { humanAction: ha, job, selfAuto: false, paidMode: "precision", ...(ex || {}) }, mapMode: { raw, mode: raw || "self" }, mapReadiness: rd || {} });
  const enrichAct = (acts) => acts.find((a) => a.attn);
  const a1 = enrichAct(DA(dOf(P, { precision: { ok: false, reason: "probe-failed" } }, "precision", "action")));
  ok(!!a1 && a1.label === "자동 보강 멈춤 — 지금 하실 일: ① 🔎 다시 점검 → ② 다시 시도 — 다시 시도는 담당을 다시 불러 사용량이 들어요", "★개요 문구=카드와 같은 단계 이름·순서: " + (a1 && a1.label));
  ok(a1.el === '[data-attn="enrich-step"]' && a1.elAlt === "#mapModeRow" && a1.tab === "setup" && a1.n === 1, "이동 대상=첫 단계 버튼(없으면 설정 줄) · 같은 탭 · 1건");
  const a2 = enrichAct(DA(dOf(P, { precision: { ok: true } }, "precision", "action")));
  ok(a2.label.startsWith("자동 보강 멈춤 — 지금 하실 일: '다시 시도'"), "담당 준비됨=단계 하나: " + a2.label);
  const a3 = enrichAct(DA(dOf({ ...P, parkedReason: "precision-not-ready", todo: "probe", lastFailure: null }, { precision: { ok: false, reason: "probe-failed" } }, "precision", "probe")));
  ok(a3.label === "자동 보강 멈춤 — 지금 하실 일: '🔎 다시 점검' — 통과하면 스스로 다시 시작해요", "점검만=개요도 '🔎 다시 점검'(종전 '담당 준비 점검이 필요해요' 대신 버튼 이름)");
  const a4 = enrichAct(DA(dOf({ ...P, parkedReason: "consent-stale", nextAuto: "new-consent", todo: "consent", lastFailure: null }, {}, "economy", "action", { paidMode: null })));
  ok(a4.label === "자동 보강 멈춤 — 지금 하실 일: '동의하고 다시 켜기' — 동의하면 스스로 다시 시작해요", "동의 다시(유료 담당)=카드와 같은 버튼 이름");
  const a5 = enrichAct(DA(dOf({ ...P, todo: undefined, nextAuto: undefined }, {}, "precision", "action")));
  ok(a5 && a5.label === "자동 보강 멈춤 — 사람 조치로만 재개돼요(다시 시도 등 · 재호출은 사용량 소모)", "자료에 단계 칸이 없으면(방어) 종전 문구");
  ok(!enrichAct(DA(dOf(P, {}, "precision", null))), "사람 몫이 아니면(확장 판정 null) 개요 항목 없음(종전 그대로)");
  ok(!/[가-힣]/.test(enrichAct(DAE(dOf(P, { precision: { ok: false } }, "precision", "action"))).label), "영어 개요 항목에 한글 없음");
  // 클릭 배선 — 마감 시각을 정하고, 첫 단계 버튼이면 반짝임(아니면 종전 깜빡임) · 대체 위치
  { const sh9 = fs.readFileSync(path.join(ROOT, "src", "ui-shell.ts"), "utf8"); ok(sh9.includes("if (a9.attn) attnUntil = Date.now() + ATTN_MS;") && sh9.includes("const t0 = document.querySelector(a9.el) || (a9.elAlt ? document.querySelector(a9.elAlt) : null);") && sh9.includes('if (a9.attn && t0.getAttribute && t0.getAttribute("data-attn")) markAttn(t0); else flashNode(t0);'), "개요 클릭=반짝임 마감 시각 설정 → 첫 단계 버튼으로 이동·반짝임(없으면 설정 줄 깜빡임)"); }
  ok(/var ATTN_MS=6000, attnUntil=0;/.test(ext), "반짝임 유지 6초");
}

console.log("[6d] 확장 — 지도 카드 버튼의 대상 프로젝트 결속(검증 4회차 blocker f-4c813a6d · ab-1 · 산출물에서 꺼내 실제 호출)");
{
  const dp = pick(outSrc, "function displayedProjectWs("), bw = pick(outSrc, "function boundCardWs("), nw = pick(outSrc, "function normWs(");
  ok(dp.length > 0 && bw.length > 0 && nw.length > 0, "컴파일 산출물에서 결속 함수 추출 가능");
  const warns = [];
  // 경로 규칙=Windows(path.win32) — 이 시험의 폴더 표기(드라이브 문자·역슬래시)는 Windows 상황이라 어느 운영체제에서 돌려도 같은 규칙으로 본다
  // (리눅스 CI 에서 path.posix 로 돌면 역슬래시를 구분자로 보지 않아 '같은 폴더' 판정이 달라졌다 — 2026-11-02 릴리스 전 리눅스 컨테이너 체인에서 발견)
  const mkB = (folders, active) => new Function("vscode", "tE", "path", "dashboardWorkspace", nw + "\n" + dp + "\n" + bw + "\nreturn boundCardWs;")(
    { workspace: { workspaceFolders: folders.map((f) => ({ uri: { fsPath: f } })) }, window: { showWarningMessage(m) { warns.push(m); } } }, (ko) => ko, path.win32, () => active);
  const B = mkB(["D:\\proj-A", "D:\\proj-B"], "D:\\proj-B");
  ok(B("D:\\proj-A") === "D:\\proj-A" && warns.length === 0, "★활성 폴더가 B로 바뀌었어도 A 카드의 버튼은 A에(이 창에 A가 있으면)");
  ok(B("d:/proj-a/") === "d:/proj-a/" && warns.length === 0, "경로 표기(대소문자·구분자·끝 슬래시)가 달라도 같은 폴더로 인정");
  ok(B("D:\\proj-C") === null && warns.length === 1 && warns[0].includes("아무것도 바꾸지 않았어요"), "★보이던 프로젝트가 이 창에 없으면 아무것도 쓰지 않고 알림(다른 프로젝트에 쓰지 않음)");
  ok(B(undefined) === "D:\\proj-B" && B("") === "D:\\proj-B", "프로젝트를 안 실은 옛 메시지는 종전 그대로 활성 프로젝트(호환)");
  // 받는 쪽 배선 — 네 종류 모두 결속 함수를 거치고, 대상이 없으면 아무것도 하지 않고 화면만 새로 고침
  ok(/if \(m\?\.type === "setMapMode" && typeof m\.mode === "string"\) \{ const wsM = boundCardWs\(m\.ws\); const lgM = wsM \? boundCardSlot\(m\.lang\) : null; if \(wsM && lgM\) setMapModeFromUi\(wsM, m\.mode, lgM\)/.test(ext), "담당 고르기·유료 동의=보이던 프로젝트·보이던 언어 칸(검증 5회차)");
  ok(/if \(m\?\.type === "runMapProbe"\) \{ const wsP = boundCardWs\(m\.ws\); const lgP = wsP \? boundCardSlot\(m\.lang\) : null; if \(wsP && lgP\) runMapProbeFromUi\(wsP, pendingTargetsFor\(wsP, lgP\), lgP\)/.test(ext), "다시 점검=보이던 프로젝트·보이던 언어 칸(확인한 칸을 점검 대상·실행기까지 넘김)");
  ok(/if \(m\?\.type === "grantEnrichSelf"\) \{ const wsG = boundCardWs\(m\.ws\); const lgG = wsG \? boundCardSlot\(m\.lang\) : null; if \(wsG && lgG\) grantEnrichSelfFromUi\(wsG, lgG\)/.test(ext) && /const lang: Lang = slotLang \|\| loadLangExt\(\); \/\/ §4: 카드가 동의를 읽은 언어 칸/.test(ext), "기본 담당 동의=보이던 프로젝트·보이던 언어 칸");
  ok(/if \(m\?\.type === "retryEnrich"\) \{ const wsR = boundCardWs\(m\.ws\); const lgR = wsR \? boundCardSlot\(m\.lang\) : null; if \(wsR && lgR\) retryEnrichFromUi\(wsR, lgR\)/.test(ext), "다시 시도=보이던 프로젝트·보이던 언어 칸(확인한 칸을 저장소 찾기·실행기까지 넘김)");
  // [검증 5회차 blocker f-f70821b9] 언어 칸 결속 도우미 — 산출물에서 꺼내 실제 호출(지금 언어 칸을 바꿔 가며)
  {
    const bsl = pick(outSrc, "function boundCardSlot(");
    ok(bsl.length > 0, "컴파일 산출물에서 언어 칸 결속 함수 추출 가능");
    const warn2 = []; let curLang = "ko";
    const S2 = new Function("vscode", "tE", "loadLangExt", bsl + "\nreturn boundCardSlot;")({ window: { showWarningMessage(m) { warn2.push(m); } } }, (ko) => ko, () => curLang);
    ok(S2("ko") === "ko" && warn2.length === 0, "보이던 칸=지금 칸이면 그 칸으로 처리");
    curLang = "en";
    ok(S2("ko") === null && warn2.length === 1 && warn2[0].includes("아무것도 바꾸지 않았어요"), "★한국어 카드를 본 뒤 다른 창에서 영어로 바뀌었으면 아무것도 쓰지 않고 알림(다른 칸·다른 저장소에 쓰지 않음)");
    ok(S2("en") === "en" && S2(undefined) === "en" && S2("zz") === "en", "같은 칸이면 처리 · 안 실린(옛) 메시지·모르는 값은 종전 그대로 지금 칸");
  }
  ok(/ws, slot: lang9, \/\/ \[§4 · 검증 4회차 blocker f-4c813a6d · ab-1\]/.test(ext), "카드 자료에 보이던 프로젝트·동의를 읽은 언어 칸");
  ok(/vscode\.postMessage\(\{type:"setMapMode", mode:mode, lang:cardSlot9, ws:cardWs9\}\)/.test(ext) && !/type:"setMapMode", mode:mode, lang:\(UI_EN/.test(ext) && /vscode\.postMessage\(\{type:"runMapProbe", ws:cardWs9, lang:cardSlot9\}\); \}\);\r?\n          row\.appendChild\(pb\);/.test(ext), "카드 위쪽의 담당 고르기·🔎 다시 점검도 보이던 프로젝트·카드의 언어 칸을 실어 보냄(화면 언어 아님 — 검증 5회차)");
}
// [확인 검증 1회차 blocker f-f70821b9] 확인한 언어 칸을 끝까지 — 한국어 카드의 버튼이 확인을 통과한 직후 다른 창에서 언어가 영어로 바뀌어도
// 다시 시도·기본 동의·담당 고르기·실행기 띄우기·점검 대상이 모두 한국어 칸의 계약·저장소·담당만 쓴다(검증자 재현 순서 그대로 · 산출물 함수 실제 호출 · 파일 쓰기만 기록 대역)
{
  const fnsSrc = ["function boundCardSlot(", "function maybeSpawnEnrichExt(", "async function retryEnrichFromUi(", "async function grantEnrichSelfFromUi(", "async function setMapModeFromUi(", "function probeTargetsFor("].map((h) => pick(outSrc, h));
  ok(fnsSrc.every((f) => f.length > 0), "컴파일 산출물에서 언어 칸 전달 경로 함수 6개 추출 가능");
  const mk = (opt) => {
    const rec = { langSeq: [], contractLangs: [], modeLangs: [], jobRepos: [], grants: [], spawned: [], patches: [], probes: [], boots: [] };
    let calls = 0; const cur = () => (calls++ === 0 ? "ko" : "en"); // 첫 판독(버튼 확인)=한국어 · 그 뒤 다른 창이 영어로 바꿈
    const repoOf = (lang) => (lang === "ko" ? "D:/repo-KO" : "D:/repo-EN"); // 한국어 계약=저장소 KO · 영어 계약=저장소 EN(정찰 대상을 한 칸에만 정한 흔한 설정)
    const ME9 = { updateEnrichJob(repo) { rec.jobRepos.push(repo); return { ok: true }; }, reopenForRetry: (j) => j, readEnrichConsent: () => ({ st: "ok" }), findGrant: () => ({ selfAuto: true, paidMode: "economy" }), grantEnrichConsent(repo, g) { rec.grants.push({ repo, slot: g.slot }); }, readEnrichJob: () => ({ st: "ok", job: { phase: "open" } }), carryViewFor: () => (opt && opt.carry ? { pending: 1 } : null) };
    const MB9 = { queueFileFor: (r) => r + "/q.json", maybeSpawnBootstrap(ws, slot) { rec.boots.push(slot || "(칸 없음)"); } };
    const env = {
      require: (p) => (/map-enrich\.js$/.test(p) ? ME9 : MB9), path, BRIDGE_DIR: "/b",
      loadLangExt: () => { const l = cur(); rec.langSeq.push(l); return l; },
      loadContract: (ws, lang) => { const L = lang || "en"; rec.contractLangs.push(L); return { scoutMode: "on", target: repoOf(L) }; },
      bridgeLib: () => ({ resolveScoutRepo: (ws, c) => ({ repo: c.target }), mapModeView: (ws, c, l) => { rec.modeLangs.push(l || "en"); return { mode: "self" }; }, mapReadinessView: () => ({ economy: { ok: false } }) }),
      settleEnrichStopWhenOff() {}, fs: { existsSync: () => true, readFileSync: () => "{}" }, bridgeStaleView: () => ({ stale: false }), shouldSpawnWhenParked: () => true, parkedRecheckAt: new Map(),
      child_process_1: { spawn: (exe, args) => { rec.spawned.push(args); return { on() {}, unref() {} }; } }, process,
      vscode: { commands: { executeCommand() {} }, window: { showWarningMessage: async (m, o, b) => b, showInformationMessage() {} } }, tE: (ko) => ko,
      MAP_MODES_EXT: ["self", "economy", "precision", "auto"], patchContractRetryExt: async (ws, lang) => { rec.patches.push(lang); return { ok: true }; }, offerLockRecoveryExt() {},
      runMapProbeFromUi: async (ws, set, lang) => { rec.probes.push(lang); }, precisionFpNowExt: () => null, selfFpNowExt: () => null,
    };
    const names = Object.keys(env);
    const F = new Function(...names, "let enrichSpawnBusy=false, enrichSpawnLastAt=0;\n" + fnsSrc.filter((f, i) => i !== 4).join("\n") + "\nreturn { boundCardSlot, retryEnrichFromUi, grantEnrichSelfFromUi, maybeSpawnEnrichExt, probeTargetsFor };")(...names.map((k) => env[k]));
    const G = new Function(...names, fnsSrc[4] + "\nreturn setMapModeFromUi;")(...names.map((k) => env[k])); // 담당 고르기(뒤따르는 점검은 기록 대역)
    return { rec, F, G };
  };
  const done = (p) => p && typeof p.then === "function" ? p : Promise.resolve();
  const pending = [];
  { // 다시 시도 — 검증자 재현 순서
    const { rec, F } = mk();
    const lg = F.boundCardSlot("ko");
    pending.push(done(F.retryEnrichFromUi("W", lg)).then(() => {
      ok(lg === "ko" && rec.jobRepos.join(",") === "D:/repo-KO" && rec.spawned.length === 1 && rec.spawned[0].includes("D:/repo-KO") && rec.spawned[0][rec.spawned[0].indexOf("--slot") + 1] === "ko",
        "★한국어 카드 '다시 시도' 확인 통과 뒤 다른 창이 영어로 바꿔도 한국어 칸 저장소의 작업만 다시 열고 실행기도 한국어 칸으로(검증자 재현 순서): " + JSON.stringify({ jobs: rec.jobRepos, spawned: rec.spawned }));
      ok(rec.contractLangs.every((l) => l === "ko") && rec.modeLangs.every((l) => l === "ko") && rec.langSeq.length === 1, "확인 뒤에는 전역 언어를 다시 읽지 않음 — 계약·담당 판독이 모두 확인한 칸: " + JSON.stringify(rec));
    }));
  }
  { // 기본 동의 — 확인 창을 기다리는 사이 언어 전환
    const { rec, F } = mk();
    const lg = F.boundCardSlot("ko");
    pending.push(done(F.grantEnrichSelfFromUi("W", lg)).then(() => {
      ok(rec.grants.length === 1 && rec.grants[0].repo === "D:/repo-KO" && rec.grants[0].slot === "ko" && rec.spawned.length === 1 && rec.spawned[0][rec.spawned[0].indexOf("--slot") + 1] === "ko" && rec.contractLangs.every((l) => l === "ko"),
        "★기본 담당 동의=확인 창 사이 언어가 바뀌어도 한국어 칸 저장소·한국어 칸에 기록 · 실행기도 한국어 칸: " + JSON.stringify(rec.grants));
    }));
  }
  { // 담당 고르기(유료 동의)
    const { rec, G } = mk();
    pending.push(done(G("W", "economy", "ko")).then(() => {
      ok(rec.grants.length === 1 && rec.grants[0].repo === "D:/repo-KO" && rec.grants[0].slot === "ko" && rec.patches.join(",") === "ko" && rec.probes.join(",") === "ko" && rec.contractLangs.every((l) => l === "ko"),
        "★담당 고르기·유료 동의=동의 기록 저장소·담당 저장·뒤따르는 점검 모두 한국어 칸: " + JSON.stringify({ grants: rec.grants, patches: rec.patches, probes: rec.probes }));
    }));
  }
  { // 대조 — 언어 칸을 안 실은 옛 호출은 종전 그대로 지금 칸(전역)
    const { rec, F } = mk();
    F.loadLangPrime = F.boundCardSlot(undefined); // 첫 판독 소비(한국어) → 이후 영어
    pending.push(done(F.retryEnrichFromUi("W")).then(() => {
      ok(rec.jobRepos.join(",") === "D:/repo-EN" && rec.spawned[0][rec.spawned[0].indexOf("--slot") + 1] === "en", "대조: 언어 칸 없는 옛 호출은 종전 그대로 지금(영어) 칸");
    }));
  }
  { const { rec, F } = mk(); F.probeTargetsFor("W", "ko"); F.probeTargetsFor("W"); ok(rec.modeLangs.join(",") === "ko,en", "점검 대상=넘겨받은 언어 칸의 담당(없으면 지금 칸)"); }
  { // [확인 검증 2판 f-e8bd81fc] 밀린 파일이 있으면 덧붙는 지도 준비 갱신도 확인한 칸으로(검증자 재현 순서: 확인 통과 뒤 영어로 전환 · 밀린 파일 있음)
    const { rec, F } = mk({ carry: true });
    const lg = F.boundCardSlot("ko");
    pending.push(done(F.retryEnrichFromUi("W", lg)).then(() => {
      ok(rec.boots.join(",") === "ko" && rec.spawned.length === 1 && rec.spawned[0].includes("D:/repo-KO"), "★밀린 파일이 있을 때 덧붙는 지도 준비 갱신도 확인한 한국어 칸으로(주 실행기와 같은 칸·같은 저장소): " + JSON.stringify(rec.boots));
    }));
    const { rec: r2, F: F2 } = mk({ carry: true });
    F2.boundCardSlot(undefined); F2.maybeSpawnEnrichExt("W", "tick");
    ok(r2.boots.join(",") === "en", "대조: 정기 처리(칸 없음)는 종전 그대로 지금 칸으로 지도 준비");
  }
  { // 브릿지 — 지도 준비·실행기 시작 관문이 받은 언어 칸의 계약을 씀(실제 함수 · 임시 폴더 · 한국어 칸만 3트랙)
    const wsS = fs.mkdtempSync(path.join(os.tmpdir(), "epv_slot_"));
    fs.mkdirSync(path.dirname(CL.contractFileFor(wsS, "ko")), { recursive: true });
    fs.writeFileSync(CL.contractFileFor(wsS, "ko"), JSON.stringify({ scoutMode: "on" }));
    fs.writeFileSync(CL.contractFileFor(wsS, "en"), JSON.stringify({ scoutMode: "off" }));
    ok(!!MB.parentSignals(wsS, "ko") && MB.parentSignals(wsS, "en") === null, "★지도 준비: 받은 칸의 계약으로 판단(한국어 칸=3트랙 → 신호 있음 · 영어 칸=2트랙 → 무접촉)");
    ok(MB.maybeSpawnBootstrap(wsS, "en").reason === "two-track", "지도 준비 띄우기도 받은 칸으로(영어 칸=2트랙 → 아무것도 안 함)");
    const rEn = ME.runEnrich(wsS, base(wsS, { slot: "en" })), rKo = ME.runEnrich(wsS, base(wsS, { slot: "ko" }));
    ok(rEn.outcome === "noop" && rEn.reason === "two-track" && !(rKo.outcome === "noop" && rKo.reason === "two-track"), "★실행기 시작 관문: 받은 칸의 계약(영어 칸=2트랙 무동작 · 한국어 칸=3트랙 진행): " + JSON.stringify({ en: rEn, ko: rKo }));
    const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
    ok(me.includes("const mode = CL.mapModeView(ws, undefined, slot).mode;") && ext.includes("MB9.maybeSpawnBootstrap(ws, lang, undefined, \"window\");"), "실행기 담당=받은 칸 · 확장의 지도 준비 보조 호출=확인한 칸");
  }
  // 브릿지 담당 보기 — 언어 칸 선택 인자(실제 함수 · 임시 폴더의 두 언어 계약)
  {
    const wsM = fs.mkdtempSync(path.join(os.tmpdir(), "epv_mm_"));
    fs.mkdirSync(path.dirname(CL.contractFileFor(wsM, "ko")), { recursive: true });
    fs.writeFileSync(CL.contractFileFor(wsM, "ko"), JSON.stringify({ mapMode: "precision" }));
    fs.writeFileSync(CL.contractFileFor(wsM, "en"), JSON.stringify({ mapMode: "economy" }));
    ok(CL.mapModeView(wsM, undefined, "ko").mode === "precision" && CL.mapModeView(wsM, undefined, "en").mode === "economy" && CL.mapModeView(wsM).mode === CL.mapModeView(wsM, undefined, CL.loadLang()).mode, "브릿지 담당 보기: 넘겨받은 언어 칸의 담당을 읽음 · 없으면 지금 칸(종전)");
    fs.unlinkSync(CL.contractFileFor(wsM, "ko"));
    ok(CL.mapModeView(wsM, undefined, "ko").mode === "economy", "넘겨받은 칸에 담당이 없으면 반대 칸으로 이어 읽음(종전 규칙을 그 칸 기준으로)");
  }
  global.__langSlotPending = Promise.all(pending);
}
// [검증 4회차 [보완] f-86e2b407] 반짝임 — 개요를 다시 눌러 마감이 늘면 처음 타이머가 먼저 끄지 않음(가상 시계로 실제 함수 실행)
{
  let now = 0; const timers = [];
  const fakeST = (fn, ms) => { timers.push({ at: now + ms, fn }); };
  const run = (t) => { now = t; for (;;) { timers.sort((a, b) => a.at - b.at); const i = timers.findIndex((x) => x.at <= now); if (i < 0) break; const x = timers.splice(i, 1)[0]; x.fn(); } };
  const MA = new Function("Date", "setTimeout", tbl(outSrc, "var ATTN_MS=", ";") + "\n" + pick(outSrc, "function markAttn(") + "\nreturn { mark: markAttn, set(v){ attnUntil=v; } };")({ now: () => now }, fakeST);
  const cls = new Set(); const node = { classList: { add(c) { cls.add(c); }, remove(c) { cls.delete(c); } } };
  MA.set(6000); MA.mark(node);
  run(5000); MA.set(11000); MA.mark(node); // 5초에 개요를 다시 누름 → 마감 11초
  run(6000);
  ok(cls.has("attnpulse"), "★5초에 다시 누르면 6초가 돼도 반짝임 유지(처음 타이머가 최신 마감을 확인)");
  run(11000);
  ok(!cls.has("attnpulse"), "늘어난 마감(11초)이 지나면 꺼짐");
}

console.log("[6f] 경보 기준(§6 · 사용자 결정 2026-11-01 '할 일 있을 때만 경고' + §6-5 2026-11-02 '두 경우 다 경고 자리에 안내') — 사람 몫이면 경고 · 진행 중/다시 시도 예정이면 경고 자리에 안내(결과 전에 지우지 않음)");
{
  const PT = new Function("return " + tbl(outSrc, "exports.ENRICH_PENDING_TEXT = {", "};").replace(/^exports\.ENRICH_PENDING_TEXT = /, "").replace(/;$/, ""))();
  const gate = new Function("exports", pick(outSrc, "function gateEnrichJobAlert(") + "\nreturn gateEnrichJobAlert;")({ ENRICH_PENDING_TEXT: PT });
  const EV = { id: "x", kind: "enrich-parked", stopScope: "job", severity: "warning", ack: false, detailKo: "지도 자동 보강이 멈췄습니다(사유: precision-failed) — …", detail: "…" };
  const gR = gate(EV, "running", false), gS = gate(EV, "scheduled", false);
  ok(gR.severity === "info" && gR.pending === "running" && gR.detail.startsWith("자동 보강 다시 시도 중 — 결과를 기다리는 중이에요") && /성공하면 이 안내가 사라지고, 실패해 누르실 일이 생기면 노란 경고로 바뀌어요/.test(gR.detail) && EV.severity === "warning" && EV.pending === undefined,
    "★다시 시도가 도는 중=경고 자리 '다시 시도 중 — 결과 기다리는 중' 안내(성공하면 사라짐·실패하면 경고) · 원본은 그대로");
  ok(gS.severity === "info" && gS.pending === "scheduled" && gS.detail.startsWith("자동 보강이 멈췄지만 스스로 다시 시도할 예정이에요 — 지금 하실 일은 없어요"), "★스스로 다시 시도 예정=경고 자리 '다시 시도할 예정 — 하실 일 없음' 안내");
  ok(gate(EV, true, false) === EV && gate(EV, null, false) === EV && gate(EV, false, false) === EV, "사람 몫(true)·판단 못함(null)·그 밖 값=경고 그대로");
  ok(gate({ ...EV, stopScope: "start" }, "running", false).severity === "warning" && gate({ ...EV, ack: true }, "running", false).severity === "warning" && gate({ ...EV, kind: "enrich-quarantined" }, "scheduled", false).severity === "warning" && gate({ ...EV, stopScope: undefined }, "scheduled", false).severity === "warning", "시작 단계 칸·이미 확인함·다른 종류·칸 표시 없는 옛 경보는 손대지 않음");
  ok(!/[가-힣]/.test(gate(EV, "running", true).detail) && !/[가-힣]/.test(gate(EV, "scheduled", true).detail), "영어 문구에 한글 없음");
  // 판정 함수 — 실제 산출물 + 사람 몫 판정 묶음, 저장 판독만 대역
  const hostSrc = [tbl(outSrc, "const AUTO_REPROBE_REASONS =", ";"), pick(outSrc, "function enrichReprobeAlive("), pick(outSrc, "function enrichAutoSubsReprobable("), pick(outSrc, "function enrichAutoRetryAttempt("), tbl(outSrc, "const ENRICH_CALL_REOPEN_REASONS =", ";"), pick(outSrc, "function enrichCallReopen("), pick(outSrc, "function enrichProvStateExt("), pick(outSrc, "function enrichHumanActionNeeded("), pick(outSrc, "function enrichHumanActionState("), pick(outSrc, "function enrichAlertActFromView("), pick(outSrc, "function enrichJobAlertActionable(")].join("\n"); // [2026-12-20 ⑤] 사람 몫 판정이 부르는 담당 호출 실패 판정 · 담당 칸 읽기도 함께
  const mkAct = (st) => new Function("bridgeLib", "loadContract", "require", "path", "BRIDGE_DIR", "loadLangExt", "precisionFpNowExt", "selfFpNowExt", "annotateAutoReprobe", hostSrc + "\nreturn enrichJobAlertActionable;")(
    () => ({ resolveScoutRepo: () => ({ repo: "R" }), mapReadinessView: () => st.rv || {} }), () => ({ scoutMode: st.scout || "on" }),
    () => ({ readEnrichConsent: () => st.consent || { st: "ok" }, readEnrichJob: () => st.jr, findGrant: () => st.grant === undefined ? { selfAuto: false, paidMode: "precision", gen: 1 } : st.grant }), path, "/b", () => "ko", () => null, () => null, () => {});
  const at = (stage, extra) => ({ attemptId: 0, phase: "failed", failureStage: stage, provider: "precision", consentGen: 1, ...(extra || {}) });
  const PF = { phase: "parked", parkedReason: "precision-failed", mode: "precision", slot: "ko", configWs: "W", attempts: [at("validation")] };
  ok(mkAct({ jr: { st: "ok", job: PF } })("W") === "scheduled", "★첫 답 거부 보류(자동 재시도 1회 남음)=스스로 다시 시도 예정 → 'scheduled'(안내) — 코덱드라이버 21:11 상황");
  ok(mkAct({ jr: { st: "ok", job: { ...PF, retryFrom: 1, attempts: [at("validation"), at("validation", { attemptId: 1 })] } } })("W") === true, "★자동 재시도까지 실패(재시도 소진)=사람 몫 → true(경고) — 21:15 상황");
  ok(mkAct({ jr: { st: "ok", job: { ...PF, phase: "open" } } })("W") === "running", "★누른 다시 시도가 도는 중=결과 전 → 'running'(진행 중 안내 · 2026-11-02 코덱드라이버 사용자 실보고: 누르자마자 경고가 사라져 성공처럼 보임)");
  ok(mkAct({ jr: { st: "ok", job: { ...PF, parkedReason: "input-doc-only", attempts: [] } } })("W") === "scheduled" && mkAct({ jr: { st: "ok", job: { ...PF, parkedReason: "source-changed" } } })("W") === "scheduled", "문서만 바뀜(코드 오면 재개)·소스 변경(다음 실행 재개)='scheduled'");
  ok(mkAct({ jr: { st: "ok", job: { ...PF, parkedReason: "adapter-missing:precision" } } })("W") === true && mkAct({ jr: { st: "ok", job: { ...PF, parkedReason: "precision-not-ready" } }, rv: { precision: { ok: false, reason: "probe-failed" } } })("W") === true, "어댑터 없음·준비 안 됨(자동 재점검 경로 없음)=사람 몫 → true");
  ok(mkAct({ jr: { st: "damaged" } })("W") === null && mkAct({ jr: { st: "ok", job: PF }, consent: { st: "damaged" } })("W") === null && mkAct({ jr: { st: "ok", job: PF }, scout: "off" })("W") === null && mkAct({ jr: { st: "ok", job: { ...PF, phase: "done" } } })("W") === null, "작업·동의 기록을 못 읽음·자동 보강 꺼짐·작업 끝남=판단 못함(null → 경고 그대로)");
  // 배선 — 보이는 경보 한 곳(배너·상태바·개요가 모두 거침)에서 판정 적용 · 그 폴더 작업 단계 미확인 경고가 있을 때만 판정
  ok(/if \(e\.kind !== "enrich-parked" \|\| e\.stopScope !== "job" \|\| e\.ack \|\| e\.severity !== "warning"\) return x;\s*if \(act9 === undefined\) act9 = enrichJobAlertActionable\(ws\);[^\n]*\s*return gateEnrichJobAlert\(x, act9, en\);/.test(ext), "보이는 경보(readVisibleIntegrity)에서 판정 적용 — 배너·상태바·개요가 같은 안내/경고를 봄");
  ok((ext.match(/readVisibleIntegrity\(/g) || []).length >= 4 && !/readIntegrity\(\)\s*\.filter\(\(e\) => !e\.ack && e\.kind === "enrich-parked"/.test(ext), "경보 표시 소비자는 보이는 경보 함수를 거침(직접 판독으로 우회하는 표시 없음)");
  // [검증 1판 blocker f-091f7d31] 같은 갱신의 경보는 카드가 이미 계산한 판정으로 — 두 판독 사이에 자동 재점검이 끝나도 경고·카드·개요가 어긋나지 않음
  const fromView = new Function(pick(outSrc, "function enrichAlertActFromView(") + "\nreturn enrichAlertActFromView;")();
  ok(fromView(null) === null && fromView({ consentSt: "damaged" }) === null && fromView({ consentSt: "ok" }) === null && fromView({ consentSt: "ok", job: { phase: "damaged" } }) === null && fromView({ consentSt: "ok", job: { phase: "done" }, humanAction: null }) === null && fromView({ consentSt: "ok", job: { phase: "parked" } }) === null,
    "카드 보기→경보 판정: 보기 없음(3트랙 꺼짐)·동의 못 읽음·작업 보기 없음·작업 기록 못 읽음·작업 끝남·사람 몫 판정 없음=판단 못함(경고 그대로)");
  ok(fromView({ consentSt: "ok", job: { phase: "open" } }) === "running" && fromView({ consentSt: "ok", job: { phase: "parked" }, humanAction: null }) === "scheduled" && fromView({ consentSt: "ok", job: { phase: "parked" }, humanAction: { kind: "retry" } }) === true,
    "카드 보기→경보 판정: 도는 중='running' · 보류인데 사람 몫 아님='scheduled' · 보류+사람 몫=true(경고)");
  ok(fromView({ consentSt: "damaged", job: { phase: "parked" }, humanAction: null }) === null && fromView({ consentSt: "missing", job: { phase: "open" } }) === null,
    "카드에 작업이 보여도 동의 기록을 못 읽으면 판단 못함(경고를 안내로 바꾸지 않음)");
  const hasSt = new Function(hostSrc + "\nreturn enrichHumanActionState;")();
  const PNR = { ...PF, parkedReason: "precision-not-ready", attempts: [] };
  const rvSnapOld = { precision: { ok: false, reason: "config-changed", autoReprobe: true } }; // 정기 처리가 찍은 사진: 자동 재점검 진행 중
  const ha9 = hasSt(PNR, rvSnapOld, "ok", { selfAuto: false, paidMode: "precision", gen: 1 }, { selfAuto: false, paidMode: "precision", gen: 1 });
  const evCard = { consentSt: "ok", job: { phase: "parked" }, humanAction: ha9 };
  const gated = gate(EV, fromView(evCard), false);
  ok(ha9 === null && gated.severity === "info" && gated.pending === "scheduled", "★검증 지적 순서 재현: 카드 사진=자동 재점검 진행 중(사람 몫 없음) → 같은 갱신의 경보도 같은 말(다시 시도 예정 안내) (" + JSON.stringify({ ha9, sev: gated.severity, p: gated.pending }) + ")");
  ok(mkAct({ jr: { st: "ok", job: PNR }, rv: { precision: { ok: false, reason: "probe-failed" } } })("W") === true, "다음 갱신(새 사진=재점검 실패)에는 카드 없는 경로도 같은 판정 함수로 사람 몫=경고");
  ok(/st9\.integrity = readVisibleIntegrity\(ws, enrichAlertActFromView\(st9\.enrich\)\);\s*st9\.instr = readInstrView\(ws, st9\.integrity, [^\n]*\);\s*st9\.integrity = withInstrText\(st9\.integrity, st9\.instr\);\s*return st9;/.test(ext) && /integrity: \[\] as IntegrityEvent\[\],/.test(ext) && !/integrity: readVisibleIntegrity\(ws\)/.test(ext),
    "대시보드 상태: 경보 칸은 객체 완성 뒤 같은 갱신의 카드 판정(st9.enrich)으로 채움 · 경보를 따로 다시 읽는 칸 없음");
  ok(/function readVisibleIntegrity\(ws: string \| null, actIn\?: EnrichAlertAct\)/.test(ext) && /let act9: EnrichAlertAct \| undefined = actIn;/.test(ext), "보이는 경보 함수: 넘겨받은 판정이 있으면 그대로(따로 읽지 않음)");
  { const body9 = pick(outSrc, "function enrichJobAlertActionable("); ok((body9.match(/return enrichAlertActFromView\(/g) || []).length === 4 && !/return (true|false|"running"|"scheduled");/.test(body9), "카드 없는 경로의 판정도 결론은 전부 같은 함수(enrichAlertActFromView)로"); }

  // [§6-5] 화면 세 자리 실제 실행 — 맨 위 경보 띠 · 개요 · 상태바
  const mkEl9 = (tag) => { const o = { tag, children: [], style: {}, attrs: {}, textContent: "", className: "", disabled: false, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, replaceChildren() { this.children = []; }, addEventListener() {}, remove() {} }; return o; };
  const walk9 = (root) => { const out = []; const w = (x) => { out.push(x.textContent || ""); (x.children || []).forEach(w); }; w(root); return out.join(" | "); };
  const findAttr9 = (root, k) => { const out = []; const w = (x) => { if (x.attrs && x.attrs[k] !== undefined) out.push(x); (x.children || []).forEach(w); }; w(root); return out; };
  const iB = outSrc.indexOf('    safe(function(){\n    const ib = $("integrityBanner");');
  const jB = outSrc.indexOf("\n    safe(function(){", iB + 20);
  ok(iB > 0 && jB > iB, "(전제) 경보 띠 조각");
  const runBanner = (integrity, Tf) => {
    const ib = mkEl9("div");
    const el = (tag, cls, text) => { const e = mkEl9(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    new Function("document", "$", "T", "d", "el", "vscode", "safe", "alertGroups", outSrc.slice(iB, jB))({ createElement: mkEl9, createTextNode: (t) => Object.assign(mkEl9("#text"), { textContent: String(t) }) }, (id) => (id === "integrityBanner" ? ib : null), Tf || ((ko) => ko), { integrity }, el, { postMessage() {} }, (f) => f(), require(path.join(ROOT, "out", "alert-kinds.js")).alertGroups);
    return ib;
  };
  const evR = gate(EV, "running", false), evS = gate(EV, "scheduled", false);
  { const ib = runBanner([evR]); const tx = walk9(ib);
    ok(ib.style.display === "" && /note/.test(ib.className) && !/warn|err/.test(ib.className) && /자동 보강 — 다시 시도 중\(결과를 기다리는 중\)/.test(tx) && /결과가 나오면 스스로 바뀌어요/.test(tx) && /자동 보강 다시 시도 중 — 결과를 기다리는 중이에요/.test(tx) && !/확인함/.test(tx),
      "★경보 띠: 다시 시도 중이면 노란 경고 대신 같은 자리에 파란 '다시 시도 중(결과 기다리는 중)' 안내 · 확인함 없음 (" + ib.className + " · " + tx.slice(0, 160) + ")"); }
  { const ib = runBanner([evS]); const tx = walk9(ib);
    ok(/note/.test(ib.className) && /자동 보강 — 스스로 다시 시도할 예정\(지금 하실 일 없음\)/.test(tx), "경보 띠: 스스로 다시 시도 예정이면 '다시 시도할 예정(하실 일 없음)' 안내"); }
  { const ib = runBanner([{ ...EV, ack: true, severity: "info", pending: "running" }]); ok(ib.style.display === "none", "이미 확인한 안내는 띠에 안 나옴"); }
  { const ib = runBanner([gate({ ...EV, ack: true }, "running", false)]); ok(ib.style.display === "none", "확인한 경보는 안내로도 되살아나지 않음"); }
  { const ib = runBanner([EV]); const tx = walk9(ib); ok(/warn/.test(ib.className) && /자동 보강 알림 1건/.test(tx) && /확인함/.test(tx) && findAttr9(ib, "data-enrich-pending").length === 0, "사람 몫(경고 그대로)=노란 경고 띠 · 확인함 있음(종전)"); }
  { const other = { id: "y", kind: "evidence-mismatch", severity: "warning", ack: false, detail: "근거 의심" };
    const ib = runBanner([other, evR]); const tx = walk9(ib); const pl = findAttr9(ib, "data-enrich-pending");
    ok(/warn/.test(ib.className) && /근거 의심 1건/.test(tx) && !/자동 보강 알림/.test(tx) && pl.length === 1 && pl[0].attrs["data-enrich-pending"] === "running", "다른 경고와 함께면 노란 띠는 그 경고만 세고, 진행 중 안내는 같은 목록에 한 줄로 붙음"); }
  { const ib = runBanner([gate(EV, "running", true)], (ko, en) => en); const tx = walk9(ib); ok(/Auto-enrichment — retrying \(waiting for the result\)/.test(tx) && !/[가-힣]/.test(tx.replace(/\([^)]*\d{4}[^)]*\)/g, "")), "영어 화면 경보 띠에 한글 없음"); }
  // 개요 — 할 일 합산 밖 안내 줄
  const US9 = require(path.join(ROOT, "out", "ui-shell.js")); // 개요 렌더=src/ui-shell.ts(웹뷰에 함수 원문 그대로 들어감)
  ok(typeof US9.renderOverviewV2 === "function" && outSrc.includes("function renderOverview(d){ renderShellTop(d); renderOverviewV2(d); }"), "(전제) 개요 함수");
  const runOverview = (integrity) => {
    const els = {}; const $ = (id) => (els[id] = els[id] || mkEl9("div"));
    const el = (tag, cls, text) => { const e = mkEl9(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    Object.assign(global, { document: { createElement: mkEl9, querySelector: () => null, querySelectorAll: () => [] }, $, T: (ko) => ko, el, decideActs: () => [], rulePendingOf: new Function("T", require("./_rf-prelude.js").pendingPrelude(outSrc) + "\nreturn rulePendingOf;")((ko) => ko), gotoEl() {}, flashNode() {}, markAttn() {}, attnUntil: 0, ATTN_MS: 6000, lblVM: (v) => v });
    try { US9.renderOverviewV2({ integrity, contract: null, live: null, backlog: null, turns: [] }); } catch (e) { /* 개요의 다른 칸이 대역 밖일 수 있음 — 할 일 목록은 앞에서 그려짐 */ }
    return els;
  };
  { const els = runOverview([evR]); const box = els.ovActionList; const pl = box ? findAttr9(box, "data-enrich-pending") : [];
    ok(pl.length === 1 && pl[0].attrs["data-enrich-pending"] === "running" && /자동 보강을 다시 시도하고 있어요/.test(walk9(pl[0])) && /하실 일은 없고, 위 합계에도 세지 않아요/.test(walk9(pl[0])) && els.ovDecide && els.ovDecide.textContent === "0",
      "★개요: 다시 시도 중 안내 줄(할 일 합산 0 그대로) (" + (box ? walk9(box).slice(0, 160) : "목록 없음") + ")"); }
  { const els = runOverview([evS]); const pl = els.ovActionList ? findAttr9(els.ovActionList, "data-enrich-pending") : []; ok(pl.length === 1 && pl[0].attrs["data-enrich-pending"] === "scheduled" && /자동 보강이 스스로 다시 시도할 예정이에요/.test(walk9(pl[0])), "개요: 다시 시도 예정 안내 줄"); }
  { const els = runOverview([{ ...evR, ack: true }]); const pl = els.ovActionList ? findAttr9(els.ovActionList, "data-enrich-pending") : []; ok(pl.length === 0, "개요: 확인한 것은 안내 줄 없음"); }
  // 상태바 — 경보가 빠진 자리에 안내(글자·설명 · 표시 요소 키에 포함)
  ok(/const pendKind: "running" \| "scheduled" \| null = /.test(ext) && /pend: \(mode === "linked" \|\| mode === "unlinked"\) \? pendKind : null,/.test(ext), "상태바: 안내 종류를 표시 요소 키에 담음(바뀌면 즉시 갱신)");
  ok((ext.match(/: scoutSb \? " \$\(telescope\)" : ""\) \+ pendSb \+ missSb;/g) || []).length === 2 && /\(pendLine \? pendLine \+ "\\n\\n" : ""\)/.test(ext) && /\(pendLine \? " · " \+ pendLine : ""\)/.test(ext), "상태바: 연결·미연결 둘 다 글자 끝에 '보강 다시 시도 중/예정'(그 뒤 2026-11-09 정찰 결과 없음 표시 missSb) · 설명에 안내 문장");
  ok(/pendKind === "running" \? " \$\(sync~spin\) " \+ tE\("보강 다시 시도 중", "enrich retrying"\) : pendKind === "scheduled" \? " \$\(clock\) " \+ tE\("보강 다시 시도 예정", "enrich retry scheduled"\)/.test(ext), "상태바 글자: 도는 중=회전 표시 '보강 다시 시도 중' · 예정=시계 '보강 다시 시도 예정'");
}

console.log("[7] 배선 — 상태 자료·지도 카드·버튼");
{
  const jobBlk = ext.slice(ext.indexOf("job: job9 ?"), ext.indexOf("awaitingVerification", ext.indexOf("job: job9 ?")));
  ok(/\.\.\.\(job9\.phase === "parked" \? \(\(\) => \{ const cons9 = \{ st: c9\.st, grant: gJob0 \}; const na9 = enrichNextAuto\(job9, rvSnap, cons9, pv9\);/.test(jobBlk) && /const pv9 = enrichProvStateExt\(job9\);[^\n]*\n\s*return \{/.test(ext), "보류일 때만 판정 재료를 싣고, 사람 몫 판정과 같은 준비 스냅샷·동의(job 주체)·담당 칸 상태(⑤)를 씀");
  ok(/todo: enrichTodoKind\(job9, na9, enrichHumanActionNeeded\(job9, rvSnap, cons9, pv9\), in9\), streak: enrichSameFailureStreak\(job9\), inputSince: in9/.test(jobBlk), "할 일·연속 수·입력 변화가 같은 자료에서 계산됨");
  ok(/pl9=enrichParkLines\(en9\.job, d\.mapReadiness, modeNow, consented\);/.test(ext), "지도 카드 보류 줄이 세 줄 함수를 실제로 사용(동의 여부까지 같은 자료)");
  ok(/\[T\("지금 상태","Now"\),pl9\.state\],\[T\("다음 자동 계기","Next automatic trigger"\),pl9\.next\],\[T\("지금 하실 일","What to do now"\),pl9\.todo\]\]/.test(ext), "세 줄 순서: 지금 상태 → 다음 자동 계기 → 지금 하실 일(머리말 한/영)");
  ok(/rl\.textContent=T\("기록: ","Records: "\)\+rec9\.replace/.test(ext) && /opacity:\.75/.test(ext), "호출 횟수·인용 측정·밀린 파일 등은 그 아래 흐린 '기록' 줄로");
  ok(/pl9\.steps\.forEach\(function\(k9,i9\)\{/.test(ext) && /sb\.className=i9===0\?"":"secondary";/.test(ext) && /actLn9\.appendChild\(sb\);/.test(ext) && !/todoLn9/.test(ext), "보류면 단계 버튼을 제목 아래 버튼 줄에 순서대로 · 첫 단계만 강조(§4 · D-3 · §6 '버튼을 맨 위 따로')");
  ok(/if\(jp==="parked"\|\|awaitQ9\)\{ \/\/ 종전 자료/.test(ext) && /st9\.appendChild\(rb\);/.test(ext), "종전 자료(세 줄 칸 없음)·보류 아닌 확인 대기는 종전 버튼 그대로(상태 줄 끝)");
  ok(/else st9\.textContent=msg\+rec9;/.test(ext), "보류가 아니거나 종전 자료면 한 줄 문구 그대로(무회귀)");
  ok(/if\(!pl9\)\{ \/\/ 자료에 새 칸이 없을 때\(방어\)/.test(ext) && /먼저 '🔎 다시 점검'으로 준비 점검을 통과시킨 뒤 '다시 시도'를 눌러야 열립니다/.test(ext), "종전 한 줄 문구는 방어 경로에만 남음(버튼 이름은 실제 이름으로)");
  const me = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
  ok(/"rotationPartial", "parkSeen"\]/.test(me), "작업 기록 칸 목록에 parkSeen");
  ok(/delete nx\.finishedAt; delete nx\.parkedReason; delete nx\.parkSeen;/.test(me), "다시 열 때 parkSeen 삭제");
  ok(/if \(srcFp && \(!ps0 \|\| ps0\.attemptId !== lastAtt\.attemptId \|\| ps0\.inputFp !== srcFp\)\)/.test(me), "값이 달라질 때만 쓰기");
  ok(/else if \(!srcFp && ps0 !== undefined\)/.test(me) && /delete nx\.parkSeen; return nx;/.test(me), "입력 지문을 못 구하면 지난 관찰 지움");
  ok(/source-changed"\) return null; \/\/ 실행기 source-heal/.test(ext), "편집 충돌 보류는 사람 몫이 아님(실행기 자기치유와 동형 정정)");
}

// 비동기 단언([6d] 언어 칸 전달 — 확인 창을 기다리는 함수들)이 끝난 뒤 집계 · 그 안에서 예외가 나면 실패로 셈
(global.__langSlotPending || Promise.resolve()).catch((e) => { fail++; console.log("  ❌ 비동기 단언 예외: " + (e && e.message)); }).then(() => {
  console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
  process.exit(fail ? 1 : 0);
});
