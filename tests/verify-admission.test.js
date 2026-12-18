// 거버넌스 증분 2 — 지적 서식 v2·입장 심사·계보 장부 · docs/VERIFY-GOVERNANCE.md §3
// 계약: v1 파서·마커 존치(하위 호환) / v2=신필드(무효 형식=드롭·미기재 취급) / 강등은 '차단 권한'만 —
// 발견은 보존(백로그·장부) / 반전=자동 통과 금지(보류+선택지) / 종결은 round<N 개설분만 / 경계=프로필 공통.
const path = require("path");
const fs = require("fs");
const os = require("os");
const ROOT = path.join(__dirname, "..");
process.env.CODEX_BRIDGE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "vadm_"));
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log("  ✅ " + label); }
  else { fail++; console.log("  ❌ " + label); }
}
const WS = fs.mkdtempSync(path.join(os.tmpdir(), "vadmws_"));

console.log("[1] 서식 v2 파서 — v1 존치·신필드 관용");
{
  const v1 = ["[지적 목록 v1]", JSON.stringify({ tag: "blocker", title: "티" }), "[지적 목록 끝]", "", "검증: 실패"].join("\n");
  const p1 = CL.parseFindingsBlock(v1);
  ok(p1.ok && p1.ver === "v1" && p1.findings[0].origin === undefined, "v1 응답=ver v1·신필드 미부착(완전 하위 호환)");
  const v2 = ["[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "A", origin: "fix-induced", supported: true }),
    JSON.stringify({ tag: "blocker", title: "B", origin: "이상한값", supported: "yes", oosId: "oos-0", id: "f-XYZ" }),
    JSON.stringify({ tag: "주의", title: "C", oosId: "oos-2", abId: "ab-1", prevId: "f-12345678" }),
    "[지적 목록 끝]", "", "검증: 실패"].join("\n");
  const p2 = CL.parseFindingsBlock(v2);
  ok(p2.ok && p2.ver === "v2" && p2.findings.length === 3, "v2 마커 인정(종료 마커는 v1 공유)");
  ok(p2.findings[0].origin === "fix-induced" && p2.findings[0].supported === true, "유효 신필드 파싱");
  ok(p2.findings[1].origin === undefined && p2.findings[1].supported === undefined && p2.findings[1].oosId === undefined && p2.findings[1].id === undefined, "무효 형식(enum 밖·비boolean·oos-0·id 형식 오류)=드롭 — 표기 실수가 강등·면제를 오발동하지 않음");
  ok(p2.findings[2].oosId === "oos-2" && p2.findings[2].abId === "ab-1" && p2.findings[2].prevId === "f-12345678", "oosId·abId·prevId 형식 검증 통과분만 보존");
  const en2 = ["[findings v2]", JSON.stringify({ tag: "blocker", title: "E", origin: "baseline" }), "[findings end]", "", "검증: 실패"].join("\n");
  ok(CL.parseFindingsBlock(en2).ver === "v2", "en v2 마커 쌍");
}

console.log("[2] 계보 장부 — append-only·open/close·캠페인 격리");
{
  const C1 = "camp-A";
  CL.appendFindingsLedger(WS, [
    { type: "round", campaignId: C1, round: 1, roundType: "discovery", verdict: "fail", envelopeHash: null, ts: "t1" },
    { type: "finding", findingId: "f-aaaaaaaa", campaignId: C1, round: 1, tag: "blocker", titleNorm: "티A", origin: "baseline", status: "open", demoted: false, ts: "t1" },
    { type: "finding", findingId: "f-bbbbbbbb", campaignId: C1, round: 1, tag: "보완", titleNorm: "티B", origin: "baseline", status: "open", demoted: false, ts: "t1" },
  ]);
  const opens = CL.openFindingsFor(WS, C1);
  ok(opens.length === 2 && opens.some((o) => o.id === "f-aaaaaaaa"), "open 지적 조회");
  CL.appendFindingsLedger(WS, [{ type: "close", campaignId: C1, findingId: "f-bbbbbbbb", closeReason: "resolved", round: 2, ts: "t2" }]);
  ok(CL.openFindingsFor(WS, C1).length === 1, "close 레코드=open에서 제외");
  ok(CL.openFindingsFor(WS, "camp-B").length === 0, "캠페인 격리(다른 캠페인에 안 새어감)");
}

console.log("[3] roundType 유도 — 직전 round verdict 기준(ask 텍스트 미사용)");
{
  const C = "camp-RT";
  ok(CL.deriveRoundType(WS, C) === "discovery", "무이력=discovery(캠페인 첫 라운드)");
  CL.appendFindingsLedger(WS, [{ type: "round", campaignId: C, round: 1, roundType: "discovery", verdict: "fail", ts: "t" }]);
  ok(CL.deriveRoundType(WS, C) === "fix-verify", "직전 실패=fix-verify");
  CL.appendFindingsLedger(WS, [{ type: "round", campaignId: C, round: 2, roundType: "fix-verify", verdict: "error", ts: "t" }]);
  ok(CL.deriveRoundType(WS, C) === "fix-verify", "직전 error(판정 추출 실패)=fix-verify(확인 라운드 오인 금지 — 4차 설계 보완)");
  CL.appendFindingsLedger(WS, [{ type: "round", campaignId: C, round: 3, roundType: "fix-verify", verdict: "pass-notes", ts: "t" }]);
  ok(CL.deriveRoundType(WS, C) === "confirm", "직전 통과 계열=confirm");
}

console.log("[4] 입장 심사 규칙 0~4 — 순수 함수");
{
  const B = (x) => Object.assign({ tag: "blocker", title: "티" }, x);
  const noOpen = new Set();
  // 규칙 0(1차 blocker① 반영): 면제=승인 세대의 '유효' 불변식 인덱스 정확 인용만
  let r = CL.judgeAdmission([B({ abId: "ab-1", origin: "baseline", supported: false, oosId: "oos-1" })], "confirm", noOpen, 3, 5);
  ok(r.keptBlockers === 1 && r.demotedBlockers === 0 && r.receipts[0].key === "ab-exempt", "규칙 0: 유효 abId 지목=면제 최우선(범위·신규성 심사보다 앞)");
  r = CL.judgeAdmission([B({ abId: "ab-999", origin: "baseline", supported: false, oosId: "oos-1" })], "discovery", noOpen, 3, 5);
  ok(r.demotedBlockers === 1 && r.receipts.some((x) => x.key === "ab-invalid") && r.receipts.some((x) => x.key === "out-of-scope"), "규칙 0: 무효 인덱스(ab-999>5)=면제 미발동 영수증+다른 규칙 계속 평가(형식만 맞는 인용의 만능 면제 차단)");
  r = CL.judgeAdmission([B({ abId: "ab-1", origin: "baseline" })], "confirm", noOpen, 3, null);
  ok(!r.receipts.some((x) => x.key === "ab-exempt") && r.keptBlockers === 1 && r.demotedBlockers === 0, "규칙 0: 세대 불일치(abCount null — 참조 무시 상태)=면제 미발동(면제 영수증 없음 · 늦은 지적 강등 폐지로 막음 그대로 — D-2026-12-18-no-late-demotion)");
  // 규칙 1: incomplete-fix=면제 — prevId는 영수증만
  r = CL.judgeAdmission([B({ origin: "incomplete-fix", prevId: "f-aaaaaaaa" })], "confirm", new Set(["f-aaaaaaaa"]), 3);
  ok(r.keptBlockers === 1 && r.receipts[0].key === "lineage-bound", "규칙 1: 미완 수정+유효 prevId=유지·계보 결속 영수증");
  r = CL.judgeAdmission([B({ origin: "incomplete-fix", prevId: "f-99999999" })], "confirm", noOpen, 3);
  ok(r.keptBlockers === 1 && r.receipts[0].key === "lineage-unproven", "규칙 1: prevId 불일치=강등 아님·[계보 미증명] 영수증(형식 오류가 해소 둔갑 금지 — 설계 2차 blocker②)");
  // 규칙 2: 범위 밖 — 유효 인덱스 정확 인용만
  r = CL.judgeAdmission([B({ supported: false, oosId: "oos-2", origin: "baseline" })], "discovery", noOpen, 3);
  ok(r.demotedBlockers === 1 && r.items[0].demotedTo === "백로그" && r.receipts[0].key === "out-of-scope", "규칙 2: supported:false+유효 oosId=백로그 강등");
  r = CL.judgeAdmission([B({ supported: false, oosId: "oos-9", origin: "fix-induced" })], "discovery", noOpen, 3);
  ok(r.keptBlockers === 1, "규칙 2: 무효 인덱스(oos-9>3)=미발동(발견은 유지 — 결정론 대조)");
  r = CL.judgeAdmission([B({ supported: false, oosId: "oos-1", origin: "baseline" })], "discovery", noOpen, null);
  ok(r.keptBlockers === 1, "규칙 2: 경계 비활성(oosCount null)=미발동");
  // 옛 규칙 3(후속 라운드 신규 강등) — 2026-12-18 폐지(D-2026-12-18-no-late-demotion): 늦게 처음 나왔다는 이유만으로는 낮추지 않는다
  r = CL.judgeAdmission([B({ origin: "baseline" })], "fix-verify", noOpen, 3);
  ok(r.keptBlockers === 1 && r.demotedBlockers === 0 && r.receipts.length === 0, "옛 규칙 3 폐지: 후속 라운드 신규 blocker(origin baseline)=막음 그대로 · 강등 영수증 없음");
  r = CL.judgeAdmission([B({ origin: "fix-induced" })], "fix-verify", noOpen, 3);
  ok(r.keptBlockers === 1, "후속 라운드 fix-induced=막음 그대로");
  r = CL.judgeAdmission([B({ id: "f-aaaaaaaa", origin: "baseline" })], "fix-verify", new Set(["f-aaaaaaaa"]), 3);
  ok(r.keptBlockers === 1, "열린 id 인용=재지적 — 막음 그대로");
  r = CL.judgeAdmission([B({ origin: "baseline" })], "discovery", noOpen, 3);
  ok(r.keptBlockers === 1, "discovery(1차)=강등 없음");
  // 옛 규칙 4(확인 라운드=수정 유발만) — 같은 결정으로 폐지: 통과 뒤 회차의 새 막음도 그대로
  r = CL.judgeAdmission([B({ origin: "new-evidence" })], "confirm", noOpen, 3);
  ok(r.keptBlockers === 1 && r.demotedBlockers === 0 && r.receipts.length === 0, "옛 규칙 4 폐지: 확인 라운드 신규(new-evidence)=막음 그대로 · 강등 영수증 없음");
  r = CL.judgeAdmission([B({ origin: "fix-induced" })], "confirm", noOpen, 3);
  ok(r.keptBlockers === 1, "확인 라운드 fix-induced=막음 그대로");
  // 비차단=무심사
  r = CL.judgeAdmission([{ tag: "보완", title: "노트", supported: false, oosId: "oos-1" }], "confirm", noOpen, 3);
  ok(!r.items[0].demotedTo && r.receipts.length === 0, "비차단 태그=심사 대상 아님(차단 권한만 제한 — §1 원칙)");
}

console.log("[4.5] roundType 세대 필터 — 비활성 기록이 활성 심사를 오염하지 않음(1차 blocker④)");
{
  const C = "camp-GEN";
  CL.appendFindingsLedger(WS, [
    { type: "round", campaignId: C, round: 1, roundType: "discovery", verdict: "fail", envelopeHash: null, ts: "t" },
    { type: "round", campaignId: C, round: 2, roundType: "fix-verify", verdict: "pass", envelopeHash: null, ts: "t" },
  ]);
  ok(CL.deriveRoundType(WS, C, "a".repeat(40)) === "discovery", "비활성(null) 라운드 2개 뒤 승인 세대 첫 라운드=discovery(1차 일괄 라운드 보장 — baseline 강등 오염 차단)");
  ok(CL.deriveRoundType(WS, C, null) === "confirm", "같은 세대(null)끼리는 정상 유도");
  ok(CL.deriveRoundType(WS, C) === "confirm", "gen 미전달=기존 전체(하위 호환)");
  // 2차 미완수정④: open 조회도 세대 필터
  CL.appendFindingsLedger(WS, [
    { type: "finding", findingId: "f-gen00001", campaignId: C, round: 1, tag: "blocker", titleNorm: "구세대", envelopeHash: null, status: "open", ts: "t" },
    { type: "finding", findingId: "f-gen00002", campaignId: C, round: 1, tag: "blocker", titleNorm: "신세대", envelopeHash: "b".repeat(40), status: "open", ts: "t" },
  ]);
  const gOpen = CL.openFindingsFor(WS, C, "b".repeat(40));
  ok(gOpen.length === 1 && gOpen[0].id === "f-gen00002", "open 조회 세대 필터 — 구세대 id가 새 세대 재지적으로 인정 불가(신규성 심사 우회 차단)");
  ok(CL.openFindingsFor(WS, C).length === 2, "gen 미전달=전체(통계 하위 호환)");
  // 3차 미완수정②: id=세대 결속·close도 세대 결속
  ok(CL.newFindingId("c", "g1", 1, "같은제목", 1) !== CL.newFindingId("c", "g2", 1, "같은제목", 1), "findingId=세대 포함(세대별 회차 재시작에도 교차 세대 충돌 없음 — f-9b363396 실증 반례)");
  CL.appendFindingsLedger(WS, [{ type: "close", campaignId: C, findingId: "f-gen00002", closeReason: "resolved", round: 2, envelopeHash: null, ts: "t" }]);
  ok(CL.openFindingsFor(WS, C, "b".repeat(40)).length === 1, "다른 세대(null)의 close는 이 세대 finding을 닫지 못함");
  CL.appendFindingsLedger(WS, [{ type: "close", campaignId: C, findingId: "f-gen00002", closeReason: "resolved", round: 2, envelopeHash: "b".repeat(40), ts: "t" }]);
  ok(CL.openFindingsFor(WS, C, "b".repeat(40)).length === 0, "같은 세대의 close만 유효");
  // 4차 미완수정②: 구형 무세대 close=전 세대 적용(하위 호환 — 종결된 finding 재open 금지)
  CL.appendFindingsLedger(WS, [
    { type: "finding", findingId: "f-gen00003", campaignId: C, round: 1, tag: "blocker", titleNorm: "구close대상", envelopeHash: "c".repeat(40), status: "open", ts: "t" },
    { type: "close", campaignId: C, findingId: "f-gen00003", closeReason: "resolved", round: 2, ts: "t" },
  ]);
  ok(CL.openFindingsFor(WS, C, "c".repeat(40)).length === 0, "envelopeHash 필드 없는 구형 close=전 세대 적용(업그레이드가 정상 종결을 재open하지 않음 — 4차 미완수정②)");
  // 5차 미완수정②: 같은 id가 복수 세대에 존재(과도기 충돌)하면 legacy close=모호 → open 유지
  CL.appendFindingsLedger(WS, [
    { type: "finding", findingId: "f-dup00001", campaignId: C, round: 1, tag: "blocker", titleNorm: "중복1", envelopeHash: "d".repeat(40), status: "open", ts: "t" },
    { type: "finding", findingId: "f-dup00001", campaignId: C, round: 1, tag: "blocker", titleNorm: "중복1", envelopeHash: "e".repeat(40), status: "open", ts: "t" },
    { type: "close", campaignId: C, findingId: "f-dup00001", closeReason: "resolved", round: 2, ts: "t" },
  ]);
  ok(CL.openFindingsFor(WS, C, "d".repeat(40)).length === 1 && CL.openFindingsFor(WS, C, "e".repeat(40)).length === 1, "복수 세대 동일 id의 legacy close=어느 세대 종결인지 모호 → 양쪽 open 유지(침묵 종결 금지 — 5차 미완수정②)");
}

console.log("[4.7] 실행 통합 — machineFindingsLayer 실경로(1차 blocker⑤ · 스팬 교체 소실 복원)");
{
  const CB = require(path.join(ROOT, "bridge", "codex-bridge.js")); // require.main 가드로 CLI 미실행
  const NLc = String.fromCharCode(10);
  const repoE = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexe_"));
  fs.writeFileSync(path.join(repoE, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: ["s1"], alwaysBlocker: ["a1", "a2"], outOfScope: ["o1", "o2"] }));
  const shaE = CL.readVerifyEnvelope(repoE).sha1;
  const wsE = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexws_"));
  CL.updateContractPatch(wsE, "ko", { envelopeHash: shaE, scoutRepo: repoE }, { tries: 3 });
  // E1: 1차(discovery) — v2 실패·blocker 2(baseline) 전부 인정+장부 open 2
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e1"; CL.writeEnvelopeFreeze(wsE, shaE, "ask-e1");
  const r1 = CB.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "실결함 하나", origin: "baseline" }),
    JSON.stringify({ tag: "blocker", title: "실결함 둘", origin: "baseline" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), wsE, "ko", "core", "claude-codex", "ask-e1");
  ok(r1.machine.effective === "fail" && r1.machine.admission && r1.machine.admission.kept === 2 && r1.machine.admission.demoted === 0, "E1: 1차 일괄=전부 인정·실패 유지");
  const open1 = CL.openFindingsFor(wsE, "no-campaign", shaE);
  ok(open1.length === 2, "E1: 장부에 open 2건(신규 발급 id·세대 결속)");
  // E2: 2차(fix-verify) — 재지적 id 인용=유지 · 신규 지적도 유지(늦은 지적 강등 폐지 — D-2026-12-18-no-late-demotion) · 범위 밖 인용 신규=강등+기존 open 불변
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e2"; CL.writeEnvelopeFreeze(wsE, shaE, "ask-e2");
  const r2 = CB.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "실결함 하나 남음", id: open1[0].id, origin: "baseline" }),
    JSON.stringify({ tag: "blocker", title: "새 이론 강화", origin: "baseline" }),
    JSON.stringify({ tag: "blocker", title: "범위 밖 경합 하나", origin: "baseline", supported: false, oosId: "oos-1" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), wsE, "ko", "core", "claude-codex", "ask-e2");
  ok(r2.machine.effective === "fail" && r2.machine.admission.kept === 2 && r2.machine.admission.demoted === 1, "E2: 재지적 유지+신규 지적 유지(늦게 처음 나와도 막음) · 범위 밖 인용만 강등(실패 유지)");
  ok(r2.notice.includes("[입장 심사]") && r2.notice.includes("[장부 자동 등록]"), "E2: 영수증 병기+강등분 백로그 자동 등록(발견 보존)");
  ok(CL.openFindingsFor(wsE, "no-campaign", shaE).length === 3, "E2: 강등 신규=closed(demoted)·기존 open 2건 불변(제목 폴백 제거)+신규 막음 1건 open");
  // E3: 반전 — 전부 범위 강등된 실패=보류 재산출(자동 통과 금지)
  const ws3 = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexw3_"));
  CL.updateContractPatch(ws3, "ko", { envelopeHash: shaE, scoutRepo: repoE }, { tries: 3 });
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e3"; CL.writeEnvelopeFreeze(ws3, shaE, "ask-e3");
  const r3 = CB.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "범위 밖 경합", origin: "baseline", supported: false, oosId: "oos-2" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), ws3, "ko", "core", "claude-codex", "ask-e3");
  ok(r3.machine.effective === "inconclusive" && r3.machine.reasonKey === "scope-demoted" && r3.notice.includes("①범위 밖 수용(종결) ②재심 요청"), "E3: 전부 강등된 실패=정본 '보류'+선택지(자동 통과 금지)");
  // E4: v1 응답+승인=심사 미적용 경고(fail-open)
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e4"; CL.writeEnvelopeFreeze(ws3, shaE, "ask-e4");
  const r4 = CB.machineFindingsLayer(["본문", "[지적 목록 v1]", JSON.stringify({ tag: "blocker", title: "v1 지적" }), "[지적 목록 끝]", "", "검증: 실패"].join(NLc), ws3, "ko", "core", "claude-codex", "ask-e4");
  ok(r4.machine.effective === "fail" && r4.notice.includes("[입장 심사 미적용 — v1 응답"), "E4: 승인+v1=심사 미발동+경고(활성 행렬 fail-open)");
  // E5: 세대 변경(파일 개정 후 재승인 없이) — 참조 무시+blocker 유지
  fs.appendFileSync(path.join(repoE, "verify-envelope.json"), " ");
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e5"; CL.writeEnvelopeFreeze(ws3, shaE, "ask-e5");
  const r5 = CB.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "세대 경합 지적", origin: "fix-induced", supported: false, oosId: "oos-1" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), ws3, "ko", "core", "claude-codex", "ask-e5");
  ok(r5.notice.includes("[경계 세대 변경") && r5.machine.effective === "fail", "E5: 검증 중 파일 변경=경계 참조 무시(강등 미발동·blocker 유지)");
  // E6: 계약 도장 철회 — 파일 정상이어도 도장 없으면 참조 무시(3자 일치 계약)
  const ws6 = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexw6_"));
  const repo6 = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexr6_"));
  fs.writeFileSync(path.join(repo6, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: ["s"], alwaysBlocker: ["a"], outOfScope: ["o"] }));
  const sha6 = CL.readVerifyEnvelope(repo6).sha1;
  CL.updateContractPatch(ws6, "ko", { scoutRepo: repo6 }, { tries: 3 }); // 도장 없음
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e6"; CL.writeEnvelopeFreeze(ws6, sha6, "ask-e6"); // 동결만 존재(철회 상황 재현)
  const r6 = CB.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "철회 후 지적", origin: "fix-induced", supported: false, oosId: "oos-1" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), ws6, "ko", "core", "claude-codex", "ask-e6");
  ok(r6.notice.includes("[경계 세대 변경") && r6.machine.effective === "fail", "E6: 승인 철회(계약 도장 부재)=참조 무시(동결·파일·도장 3자 일치 시에만 심사)");
  // E7 [D-2026-12-18-no-late-demotion]: 앞 검증 통과 뒤 새로 만든 것의 첫 지적=실패 그대로 · 다음 검증의 열린 지적으로 이어짐(옛 규칙이면 보류+백로그)
  const ws7 = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexw7_"));
  CL.updateContractPatch(ws7, "ko", { envelopeHash: shaE, scoutRepo: repoE }, { tries: 3 });
  const run7 = (id9, rows9, verdict9) => { process.env.CODEX_BRIDGE_ASK_JOB_ID = id9; CL.writeEnvelopeFreeze(ws7, shaE, id9); return CB.machineFindingsLayer(["본문", "[지적 목록 v2]", ...rows9.map((x) => JSON.stringify(x)), "[지적 목록 끝]", "", "검증: " + verdict9].join(NLc), ws7, "ko", "core", "claude-codex", id9); };
  run7("ask-e7a", [], "통과"); // 앞 일(답 글 등)의 검증이 통과
  const r7 = run7("ask-e7b", [{ tag: "blocker", title: "새 코드 결함 하나", origin: "baseline" }, { tag: "blocker", title: "새 코드 결함 둘", origin: "new-evidence" }], "실패");
  ok(r7.machine.effective === "fail" && r7.machine.admission.roundType === "confirm" && r7.machine.admission.kept === 2 && r7.machine.admission.demoted === 0 && !r7.notice.includes("[입장 심사]") && CL.openFindingsFor(ws7, "no-campaign", shaE).length === 2, "E7: 통과 뒤 새 일의 첫 지적 둘=막음 그대로 · 보류 아님 · 열린 지적 2");
  const r7c = run7("ask-e7c", [{ tag: "blocker", title: "고치며 처음 본 다른 결함", origin: "baseline" }], "실패");
  ok(r7c.machine.effective === "fail" && r7c.machine.admission.roundType === "fix-verify" && r7c.machine.admission.kept === 1 && r7c.machine.admission.demoted === 0 && CL.openFindingsFor(ws7, "no-campaign", shaE).length === 3, "E7: 실패 뒤 뒤늦게 처음 나온 지적도 막음 그대로(열린 지적 3)");
  delete process.env.CODEX_BRIDGE_ASK_JOB_ID;
}

console.log("[4.8] 동결-잡 결속 — askId 동등 비교(5차 미완수정① — 벽시계 폐기)");
{
  const CB2 = require(path.join(ROOT, "bridge", "codex-bridge.js"));
  const repoS = fs.mkdtempSync(path.join(os.tmpdir(), "vadmstale_"));
  fs.writeFileSync(path.join(repoS, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: ["s"], alwaysBlocker: ["a"], outOfScope: ["o"] }));
  const shaS = CL.readVerifyEnvelope(repoS).sha1;
  const wsS = fs.mkdtempSync(path.join(os.tmpdir(), "vadmstalews_"));
  CL.updateContractPatch(wsS, "ko", { envelopeHash: shaS, scoutRepo: repoS }, { tries: 3 });
  const mk48 = () => ["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "동결 결속 검증", origin: "baseline", supported: false, oosId: "oos-1" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(String.fromCharCode(10));
  // 다른 ask의 동결 잔존(기록 실패·시계 역행과 무관하게 id 불일치로 차단)
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-this-0001"; CL.writeEnvelopeFreeze(wsS, shaS, "ask-other-9999"); // 타 ask 잔존 재현
  const rS = CB2.machineFindingsLayer(mk48(), wsS, "ko", "core", "claude-codex", "ask-this-0001");
  ok(rS.notice.includes("[경계 동결이 이 검증 잡에 결속되지 않음") && rS.machine.effective === "fail" && !rS.machine.admission, "동결 askId≠잡 id=심사 미발동+경고(시계 역행·기록 실패 어느 경로든 동등 비교가 차단 — 5차)");
  // askId 없는 동결(비내구 경로 잔존)도 미발동
  CL.writeEnvelopeFreeze(wsS, shaS, null); // askId 없는 잔존
  const rS0 = CB2.machineFindingsLayer(mk48(), wsS, "ko", "core", "claude-codex", "ask-this-0001");
  ok(rS0.notice.includes("[경계 동결이 이 검증 잡에 결속되지 않음"), "동결 askId 부재=미발동(비표준 경로 안전 방향)");
  // 정상: id 일치=발동
  CL.writeEnvelopeFreeze(wsS, shaS, "ask-this-0001");
  const rS2 = CB2.machineFindingsLayer(mk48(), wsS, "ko", "core", "claude-codex", "ask-this-0001");
  ok(rS2.machine.admission && rS2.machine.admission.demoted === 1, "(대조) 동결 askId=잡 env id → 심사 정상 발동");
  delete process.env.CODEX_BRIDGE_ASK_JOB_ID;
  CL.writeEnvelopeFreeze(wsS, shaS, null);
  const rS3 = CB2.machineFindingsLayer(mk48(), wsS, "ko", "core", "claude-codex", "ask-this-0001");
  ok(rS3.notice.includes("[경계 동결이 이 검증 잡에 결속되지 않음"), "env 부재(비내구 직접 경로)=엄격 미발동(null-동결 잔존 미검출 창 제거 — 6차)");
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-this-0001";
  const cb48 = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8");
  ok((cb48.match(/process\.env\.CODEX_BRIDGE_ASK_JOB_ID/g) || []).length >= 2 && cb48.includes("fz.askId !== envJid9") && !cb48.includes("fz.ts < jts") && !cb48.includes("String(fz.askId) !== String(askId)"), "조립·후처리가 같은 출처(내구 잡 env)로 결속 — L1-A UUID 오비교 제거(6차 라이브 실증 반영)·벽시계 비교 부재");
}

console.log("[5] 경계 동결 — ask 시작 스냅샷");
{
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "vadmrepo_"));
  fs.writeFileSync(path.join(repo, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: ["a"], alwaysBlocker: ["b"], outOfScope: ["c", "d"] }));
  const sha = CL.readVerifyEnvelope(repo).sha1;
  const wsF = fs.mkdtempSync(path.join(os.tmpdir(), "vadmwsf_"));
  CL.updateContractPatch(wsF, "ko", { envelopeHash: sha }, { tries: 3 });
  ok(CL.freezeEnvelopeForAsk(wsF, repo, "ko") === sha && CL.readFrozenEnvelope(wsF) === sha, "승인 상태=동결 파일에 승인 지문 기록·재판독 일치");
  const wsN = fs.mkdtempSync(path.join(os.tmpdir(), "vadmwsn_"));
  ok(CL.freezeEnvelopeForAsk(wsN, repo, "ko") === null && CL.readFrozenEnvelope(wsN) === null, "미승인=null 동결(심사 미발동 축 — 이전 ask 잔존 덮어쓰기)");
  { // 2차 미완수정②: '삭제 먼저→기록' 순서 — 기록 실패 시 파일 부재=심사 미발동 보장(소스 단언: unlink가 atomicWrite보다 앞)
    const clSrc = fs.readFileSync(path.join(ROOT, "bridge", "contract-lib.js"), "utf8");
    const body = clSrc.slice(clSrc.indexOf("function writeEnvelopeFreeze"), clSrc.indexOf("function readFrozenEnvelope"));
    ok(body.indexOf("fs.unlinkSync(fzF)") < body.indexOf('askId: askJobId || null') && body.includes('hash: null') && body.includes('".stale-"'), "동결=삭제 먼저→기록+삭제 실패 시 2단 무효화(null 덮어쓰기→rename 격리)+askId 동등 결속 기록(3~5차 미완수정①)");
  }
}

console.log("[6] 배선 소스 단언 — codex-bridge·캐논·정본");
{
  const cb = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8");
  ok(cb.includes("writeEnvelopeFreeze(wsIn, evi.st === \"ok\" ? evi.sha1 : (gen0x9 ? GEN0_HASH : null), jid9, fx9)") && cb.includes("경계 동결 기록 실패"), "ask 조립=주입에 쓴 지문을 재판독 없이 동결+잡 id 결속+합본 manifest 동결(원자 결속·v7 §2 — extra 인자 확장)+실패 가시화(1차 blocker②·5차 ①) · 0세대=GEN0+virtualGen(RULE-SUPPLY 묶음 1 — 잠금 안 신선 판독 기준)");
  ok(cb.includes('cNow.envelopeHash === frozen'), "후처리=파일 세대+현재 계약 도장까지 동결과 3자 일치 시에만 참조 유효(재승인·철회 경합 차단)");
  ok(cb.includes('if (profile === "core") { out9.v2Static = v2StaticDirective(lang); out9.v2Data = v2DynamicData(wsIn, lang); out9.envText += ') && cb.includes('out9.v2Attached = true; }'), "v2 서식 지시절=core 한정+구조적 표지(무결성=문구 준수 감사 — 머리 다이어트 위임 판정 결속)");
  ok(!cb.includes("opens.slice(0, 50)") && !cb.includes("열린 지적 미표시") && cb.includes("for (const o of opens) L.push"), "열린 지적=상한 없이 전부 주입(2차 미완수정③ — 구현모델 의존 복귀 금지·제목 60자 절단으로 비대 완화)");
  ok(cb.includes("openFindingsFromRows(require(\"./contract-lib.js\").ledgerRowsForRepo(readFindingsLedger(ws), rkV9), currentCampaignIdFor(ws), readFrozenEnvelope(ws))") && cb.includes("openFindingsFromRows(ledgerM(), camp, frozen)"), "주입·심사 양쪽 open 조회=동결 세대 필터(2차 미완수정④)");
  ok(cb.includes("newFindingId(camp, frozen, roundNo, tn, seq)") && cb.includes("newFindingId(camp, null, roundNo, tn, seq)"), "id 생성=세대 결속(3차 미완수정②)");
  ok(cb.includes("const prevTag = (openList.find((o) => o.id === cited) || {}).tag") && cb.includes("else if (f.tag !== prevTag)"), "재제출 종결=태그가 실제로 바뀐 재분류·강등만 — 같은 태그 재제출=open 유지(3차 신규 실행증거 f-63c42134 침묵 소멸 반영)");
  ok(cb.includes("인용 필수(미인용=면제 없음)") && cb.includes("MUST cite \"abId\""), "v2 지시절=abId 인용 필수 계약(2차 미완수정① — 정본 규칙 0 개정과 정합)");
  ok(cb.includes('profile === "core" ? envelopeCoreQualifier(lang) : envelopeIntegrityQualifier(lang)'), "경계=프로필 공통(무결성=재소환 금지+재심 관점 문구 — 사용자 결정 2026-07-22)");
  ok(cb.includes("v2DynamicData(wsIn, lang)") && cb.includes("[열린 지적 — 재지적·미완 수정 보고 시 이 id를 인용하라(미인용=신규 취급)]"), "경계 활성=v2 서식 요구+열린 지적 하네스 직접 주입(구현모델 선별 금지)");
  ok(/judgeAdmission\(parse\.findings, roundType, openIds, oosCount, abCount, rebutted9, jmCount\)/.test(cb), "후처리=입장 심사 발동(v2+동결 승인·abCount 결속 — 1차 blocker①)");
  ok(cb.includes('machine.effective = "inconclusive"; machine.demoted = true; machine.reasonKey = "scope-demoted"') && cb.includes("①범위 밖 수용(종결) ②재심 요청"), "규칙 5: 반전=자동 통과 금지·정본 '보류'+사용자 선택지");
  ok(cb.includes("[입장 심사 미적용 — v1 응답(지시문은 v2 요구) · 통계 기록]"), "활성 행렬: 승인+v1=fail-open+경고 병기");
  ok(cb.includes('verdict: "error", envelopeHash: frozen'), "판정 추출 실패 라운드도 회차 기록(error — 다음 라운드 fix-verify 유도)");
  ok(cb.includes("const effTag = f.demotedTo || f.tag") && cb.includes('" (강등분)"'), "강등분도 [백로그] 자동 등록 경로(발견 보존 — §3.3)");
  ok(cb.includes("evNow.sha1 === frozen") && cb.includes("[경계 세대 변경 — 이번 라운드의 경계 참조(oosId·abId)는 무시됨]"), "동결 세대 재확인 — 검증 중 재승인=참조 무시+경고(4차 설계 blocker①)");
  const qi = CL.envelopeIntegrityQualifier("ko"), qe = CL.envelopeIntegrityQualifier("en");
  ok(qi.includes("blocker로 재소환하지 마라") && qi.includes("경계 자체를 재심") && qe.includes("do NOT resubmit") && qe.includes("audits the boundary itself"), "무결성 문구=부채화 차단+경계 재심([주의] 제출) ko/en");
  ok(CL.machineReasonText({ reasonKey: "scope-demoted" }, false).includes("범위 강등"), "footer 사유 키 scope-demoted 등록");
  const doc = fs.readFileSync(path.join(ROOT, "docs", "VERIFY-GOVERNANCE.md"), "utf8");
  ok(doc.includes("프로필 공통(사용자 결정 2026-07-22") && doc.includes("부채로 되살아나는 경로 차단"), "정본=프로필 공통 결정·부채화 차단·구현 한정 명문");
}

console.log("[7] 통합 시나리오 — 1차 일괄→재지적 유지·신규 유지(늦은 지적 강등 폐지)→통과 종결");
{
  const C = "camp-INT";
  // 1차(discovery): blocker 2 제출 — 전부 인정·open
  const r1 = CL.judgeAdmission([
    { tag: "blocker", title: "결함1", origin: "baseline" },
    { tag: "blocker", title: "결함2", origin: "baseline" },
  ], "discovery", new Set(), 3);
  ok(r1.keptBlockers === 2, "1차 일괄=전부 인정");
  CL.appendFindingsLedger(WS, [
    { type: "round", campaignId: C, round: 1, roundType: "discovery", verdict: "fail", ts: "t" },
    { type: "finding", findingId: "f-11111111", campaignId: C, round: 1, tag: "blocker", titleNorm: "결함1", status: "open", ts: "t" },
    { type: "finding", findingId: "f-22222222", campaignId: C, round: 2, tag: "blocker", titleNorm: "결함2", status: "open", ts: "t" },
  ]);
  // 2차(fix-verify): 재지적 유지+신규 지적도 유지(옛 '신규 이론 강등'은 2026-12-18 폐지 — 과잉검증은 핵심 검증 지침 · 되받아침 2b · 횟수 상한이 맡음)
  const opens2 = new Set(CL.openFindingsFor(WS, C).map((o) => o.id));
  const r2 = CL.judgeAdmission([
    { tag: "blocker", title: "결함1 남음", id: "f-11111111", origin: "baseline" },
    { tag: "blocker", title: "새 이론", origin: "baseline" },
  ], CL.deriveRoundType(WS, C), opens2, 3);
  ok(CL.deriveRoundType(WS, C) === "fix-verify" && r2.keptBlockers === 2 && r2.demotedBlockers === 0, "2차: 재지적(id 인용)=유지·신규 지적=유지(늦게 처음 나왔다는 이유로 낮추지 않음 — D-2026-12-18-no-late-demotion)");
  // 통과 라운드: round<N 개설분만 종결(같은 라운드 첫 등장은 open 유지)
  CL.appendFindingsLedger(WS, [
    { type: "round", campaignId: C, round: 2, roundType: "fix-verify", verdict: "pass-notes", ts: "t" },
    { type: "finding", findingId: "f-33333333", campaignId: C, round: 2, tag: "보완", titleNorm: "이번에 첫 등장", status: "open", ts: "t" },
    { type: "close", campaignId: C, findingId: "f-11111111", closeReason: "resolved", round: 2, ts: "t" },
  ]);
  const remain = CL.openFindingsFor(WS, C);
  ok(remain.some((o) => o.id === "f-33333333") && !remain.some((o) => o.id === "f-11111111"), "통과 종결=이전 라운드 개설분만·같은 라운드 첫 등장은 open 유지(계보 소멸 차단 — 4차 설계 blocker②)");
}

console.log("[8] 증분 3 — 범위 확장 통로(비차단·캠페인당 승격 1회)");
{
  ok(CL.parseFindingsBlock(["[지적 목록 v2]", JSON.stringify({ tag: "범위확장", title: "확장 요청", abId: "ab-1" }), "[지적 목록 끝]", "", "검증: 통과(보완)"].join(String.fromCharCode(10))).findings[0].tag === "범위확장", "태그 등록(ko — en scope-expansion 동의어)");
  const rE = CL.judgeAdmission([{ tag: "범위확장", title: "유효 확장", abId: "ab-2" }], "confirm", new Set(), 3, 5);
  ok(rE.items[0].escalateCandidate === true && rE.receipts[0].key === "expansion-candidate" && rE.keptBlockers === 0, "유효 abId=승격 후보 마킹(비차단 — blocker 집계 불변·승격 결정은 장부)");
  const rE2 = CL.judgeAdmission([{ tag: "범위확장", title: "무효 확장", abId: "ab-99" }], "discovery", new Set(), 3, 5);
  ok(rE2.items[0].demotedTo === "백로그" && rE2.receipts[0].key === "expansion-unproven", "무효 인덱스=백로그 강등(expansion-unproven 영수증)");
  const rE3 = CL.judgeAdmission([{ tag: "범위확장", title: "미인용 확장" }], "discovery", new Set(), 3, 5);
  ok(rE3.items[0].demotedTo === "백로그", "abId 미인용=백로그(인용 필수 계약과 대칭)");
  // 1차 blocker① 반영: 범위확장만+통과=판정 불변(pass-notes 교정 금지)
  const pJ = CL.parseFindingsBlock(["[지적 목록 v2]", JSON.stringify({ tag: "범위확장", title: "확장만", abId: "ab-1" }), "[지적 목록 끝]", "", "검증: 통과"].join(String.fromCharCode(10)));
  const vJ = CL.judgeMachineVerdict("pass", pJ);
  ok(vJ.effective === "pass" && vJ.corrected === false, "범위확장만 있는 '통과'=통과 유지(비차단·판정 불변 — nonblock 집계 제외)");
  const pJ2 = CL.parseFindingsBlock(["[지적 목록 v2]", JSON.stringify({ tag: "범위확장", title: "확장", abId: "ab-1" }), JSON.stringify({ tag: "보완", title: "노트" }), "[지적 목록 끝]", "", "검증: 통과"].join(String.fromCharCode(10)));
  ok(CL.judgeMachineVerdict("pass", pJ2).effective === "pass-notes", "(대조) 실제 비차단(보완) 동반=기존 상향 정정 유지");
  // 실행: 승격 1회+상한 소진
  const CB3 = require(path.join(ROOT, "bridge", "codex-bridge.js"));
  const repoX = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexp_"));
  fs.writeFileSync(path.join(repoX, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: ["s"], alwaysBlocker: ["a1", "a2"], outOfScope: ["o1"] }));
  const shaX = CL.readVerifyEnvelope(repoX).sha1;
  const wsX = fs.mkdtempSync(path.join(os.tmpdir(), "vadmexpws_"));
  CL.updateContractPatch(wsX, "ko", { envelopeHash: shaX, scoutRepo: repoX }, { tries: 3 });
  const NLc = String.fromCharCode(10);
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-x1"; CL.writeEnvelopeFreeze(wsX, shaX, "ask-x1");
  const rX1 = CB3.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "범위확장", title: "설치 경합도 방어하자", abId: "ab-1" }),
    "[지적 목록 끝]", "", "검증: 통과(보완)"].join(NLc), wsX, "ko", "core", "claude-codex", "ask-x1");
  ok(rX1.notice.includes("[범위 확장 승격]") && rX1.machine.effective === "pass-notes", "유효 확장=승격 영수증·이번 판정 불변(비차단 제출)");
  const openX = CL.openFindingsFor(wsX, "no-campaign", shaX);
  ok(openX.length === 1 && openX[0].tag === "blocker", "승격분=다음 라운드 열린 blocker로 등록(origin new-evidence)");
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-x2"; CL.writeEnvelopeFreeze(wsX, shaX, "ask-x2");
  // 시나리오 정정: X2가 '통과'를 선언하면 동결 규칙(통과=이전 라운드 open 종결)이 승격 blocker를 정당하게
  // 해소한다 — 상한 소진 검증은 '승격분 재지적+실패' 흐름에서 해야 blocker 잔존이 유지된다.
  const rX2 = CB3.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "승격분 아직 미해결", id: openX[0].id, origin: "incomplete-fix", prevId: openX[0].id }),
    JSON.stringify({ tag: "범위확장", title: "두 번째 확장", abId: "ab-2" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), wsX, "ko", "core", "claude-codex", "ask-x2");
  ok(rX2.notice.includes("[범위 확장 상한 소진] 캠페인·승인 세대당") && CL.openFindingsFor(wsX, "no-campaign", shaX).filter((o) => o.tag === "blocker").length === 1, "같은 캠페인 두 번째=상한 소진([주의] 기록·blocker 추가 없음 — 승격분은 재지적으로 잔존)");
  ok(CL.openFindingsFor(wsX, "no-campaign", shaX).some((o) => o.tag === "주의"), "상한 소진분=[주의]로 장부 기록(발견 보존)");
  delete process.env.CODEX_BRIDGE_ASK_JOB_ID;

  console.log("[9] 증분 3 — 원인 분해·재심 재료·라우팅 문구·대시보드");
  const bd = CB3.breakdownNoticeFor(wsX, "ko", { tracked: true, last: true });
  ok(bd.includes("[원인 분해 · 이번 캠페인]") && /범위 확장 1/.test(bd) && /초기 결함 0/.test(bd), "상한 마지막 왕복=원인 분해 1줄 — 승격 1건은 확장 축에만(초기 결함 중복 집계 금지 · 1차 blocker②)");
  ok(CB3.breakdownNoticeFor(wsX, "ko", { tracked: true, last: false }) === "" && CB3.breakdownNoticeFor(wsX, "ko", null) === "", "마지막 왕복 아님·무제한=출력 없음(바이트 동일)");
  // 재심 재료: 강등(oosId) 만들고 integrity 줄 확인
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-x3"; CL.writeEnvelopeFreeze(wsX, shaX, "ask-x3");
  CB3.machineFindingsLayer(["본문", "[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "범위 밖 하나", origin: "fix-induced", supported: false, oosId: "oos-1" }),
    "[지적 목록 끝]", "", "검증: 실패"].join(NLc), wsX, "ko", "core", "claude-codex", "ask-x3");
  const irl = CB3.integrityReviewLine(wsX, "ko", "integrity");
  ok(irl.includes("[경계 재심 재료]") && irl.includes("oos-1 ×1") && irl.includes("사용자 승인"), "무결성=oos별 강등 집계+개정 안내(자동 개정 아님)");
  ok(CB3.integrityReviewLine(wsX, "ko", "core") === "", "core=출력 없음(재심은 무결성 임무)");
  // 1차 [주의]① 반영: 구세대 강등은 신세대 재심 집계에서 제외
  CL.appendFindingsLedger(wsX, [{ type: "finding", findingId: "f-oldgen01", campaignId: "no-campaign", round: 1, tag: "백로그", titleNorm: "구세대 강등", origin: "baseline", oosId: "oos-1", envelopeHash: "0".repeat(40), demoted: true, status: "closed", closeReason: "demoted", ts: "t" }]);
  ok(CB3.integrityReviewLine(wsX, "ko", "integrity").includes("oos-1 ×1") && !CB3.integrityReviewLine(wsX, "ko", "integrity").includes("×2"), "재심 집계=동결 세대 한정(재승인으로 의미 바뀐 구세대 oos 합산 금지)");
  delete process.env.CODEX_BRIDGE_ASK_JOB_ID;
  const cb3 = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8");
  ok(cb3.includes("[범위 확장 통로]") && cb3.includes("[Scope-expansion channel]") && cb3.includes("[MAP 라우팅]") && cb3.includes("fresh 표시 조각만 경계 판정 참고 가능"), "v2 지시절=확장 통로+MAP 라우팅 ko/en(구역 자동화는 P5 이후 — 정본 명문)");
  ok((cb3.match(/breakdownNoticeFor\(ws, langSnap, budgetGate\.res, repoKeySnap9\)/g) || []).length === 1 && (cb3.match(/integrityReviewLine\(ws, langSnap, profileSnap, repoKeySnap9\)/g) || []).length === 1 && (cb3.match(/finishVerifyRun\(/g) || []).length === 3, "분해·재심 병기=공유 꼬리 1곳(세 출력 경로 호출 경유)");
  const ext3 = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(!ext3.includes("이번 캠페인 심사: 인정") && /campaignId === camp9/.test(ext3) && /\(r\.envelopeHash \|\| null\) === \(hash9 \|\| null\)/.test(ext3), "수칙서 카드 통계 줄 비노출(2026-08-29 실보고: 강등=기계 용어) — 집계 한정 규칙(캠페인+세대)은 코드에 유지");
  const doc3 = fs.readFileSync(path.join(ROOT, "docs", "VERIFY-GOVERNANCE.md"), "utf8");
  ok(doc3.includes("상세 동결 2026-07-22") && doc3.includes("캠페인·세대당 1회") && doc3.includes("P5(공용 reader 소비층) 이후 검토"), "정본 §4 상세 동결(승격 계약·MAP 자동화 정직 한정)");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
