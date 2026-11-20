// 지적 처분 관문(2026-08-01) — '판단 없는 자동 수용'으로 왕복이 새는 경로 차단.
// 계약(1차 검증 반영): 같은 캠페인의 열린 지적마다 '마지막 등장(asOfRound) 기준 유효한' 처분 1건이
// 있어야 다음 ask 허용. 수용(fix-fact·fix-gap)·반박(rebut)=근거 12자+ 의무(park만 영수증이 근거).
// 재등장(occurrence)=과거 처분 무효화(재판단 강제). 판독 실패=미발동+경고(침묵 금지). 새 캠페인 미차단.
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
process.env.CODEX_BRIDGE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "fjudge_"));
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const CB = require(path.join(ROOT, "bridge", "codex-bridge.js"));

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log("  ✅ " + label); }
  else { fail++; console.log("  ❌ " + label); }
}
const WS = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews_"));
const CAMP = "cl:sess-1:2026-08-01T00:00:00.000Z";
const seed = (id, title, tag, round) => ({ type: "finding", findingId: id, campaignId: CAMP, round: round || 1, tag: tag || "blocker", titleNorm: title, origin: "baseline", oosId: "", envelopeHash: null, demoted: false, status: "open", closeReason: "", ts: "2026-08-01T00:01:00.000Z" });
const dispo = (id, choice, asOfRound, extra) => ({ type: "disposition", campaignId: CAMP, findingId: id, choice, note: "근거 문자열 — 충분히 길게 적음", backlogId: "", asOfRound, envelopeHash: null, ts: "2026-08-01T00:02:00.000Z", ...(extra || {}) });

console.log("[1] 처분 장부 도우미 — 대조·재처분·무효 레코드·asOfRound 결속");
{
  CL.appendFindingsLedger(WS, [seed("f-aaaa0001", "제목 하나"), seed("f-aaaa0002", "제목 둘", "주의")]);
  ok(CL.undisposedOpenFindings(WS, CAMP, null).length === 2, "처분 전 — 열린 2건 전부 미판단");
  CL.appendFindingsLedger(WS, [dispo("f-aaaa0001", "fix-fact", 1)]);
  const und1 = CL.undisposedOpenFindings(WS, CAMP, null);
  ok(und1.length === 1 && und1[0].id === "f-aaaa0002", "1건 처분(asOfRound=1) → 남은 미판단은 나머지 1건");
  // asOfRound 미결속(legacy·수동 append)=유효 처분 불인정 — 무근거 1회 기록 영구 통과 우회 차단(1차 blocker①)
  CL.appendFindingsLedger(WS, [{ type: "disposition", campaignId: CAMP, findingId: "f-aaaa0002", choice: "fix-gap", note: "n", ts: "t" }]);
  ok(CL.undisposedOpenFindings(WS, CAMP, null).some((o) => o.id === "f-aaaa0002"), "asOfRound 없는 처분=미판단 취급(수동 append 우회 차단)");
  // 무효 choice는 처분으로 안 침(장부 오염이 관문을 조용히 해제하면 안 됨)
  CL.appendFindingsLedger(WS, [{ type: "disposition", campaignId: CAMP, findingId: "f-aaaa0002", choice: "yes", asOfRound: 9, ts: "t" }]);
  ok(CL.undisposedOpenFindings(WS, CAMP, null).some((o) => o.id === "f-aaaa0002"), "무효 choice 레코드=처분 불인정");
  // 재처분=마지막 우선
  CL.appendFindingsLedger(WS, [dispo("f-aaaa0002", "rebut", 1), dispo("f-aaaa0002", "fix-gap", 1)]);
  ok(CL.dispositionsFor(WS, CAMP).get("f-aaaa0002").choice === "fix-gap", "재처분=마지막 기록 우선");
  ok(CL.undisposedOpenFindings(WS, CAMP, null).length === 0, "전부 유효 처분 → 미판단 0");
  ok(CL.fixGapCount === undefined && CL.FIX_GAP_NOTICE_AT === undefined, "fix-gap 계수·고지 임계 상수 제거(FINDING-NATURE 5판 나 — 이름은 기록·표시·지도 수록 자격에만)");
}

console.log("[2] 재등장(occurrence) — 과거 처분 무효화·재판단 강제(1차 blocker① 실행 반례)");
{
  const WS2 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews2r_"));
  CL.appendFindingsLedger(WS2, [seed("f-repeat01", "반복 지적"), dispo("f-repeat01", "fix-gap", 1)]);
  ok(CL.undisposedOpenFindings(WS2, CAMP, null).length === 0, "1라운드 처분 직후=판단 유효");
  // 검증자가 같은 id를 라운드 2에서 재지적 → occurrence 기록(machineFindingsLayer의 실제 레코드 형태)
  CL.appendFindingsLedger(WS2, [{ type: "occurrence", campaignId: CAMP, findingId: "f-repeat01", prevId: "f-repeat01", round: 2, envelopeHash: null, effectiveTag: "blocker", ts: "t" }]);
  const und = CL.undisposedOpenFindings(WS2, CAMP, null);
  ok(und.length === 1 && und[0].id === "f-repeat01", "재등장(round 2) → 과거 처분(asOf 1) 낡음=미판단 복귀");
  ok(CL.findingActivityRound(CL.readFindingsLedger(WS2), CAMP, "f-repeat01") === 2, "활동 라운드=finding·occurrence의 최대 round");
  CL.appendFindingsLedger(WS2, [dispo("f-repeat01", "rebut", 2)]);
  ok(CL.undisposedOpenFindings(WS2, CAMP, null).length === 0, "재판단(asOf 2) → 다시 유효");
}

console.log("[3] 관문 — 미판단이면 거부(왕복 미소모)·판단 완료면 통과");
{
  const WS3 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews2_"));
  CL.appendFindingsLedger(WS3, [seed("f-bbbb0001", "미판단 지적")]);
  const durable = { ok: true, job: { campaignId: CAMP } };
  const g1 = CB.findingDispositionGate(WS3, durable, "ko");
  ok(g1.proceed === false && g1.exitCode === 3, "미판단 1건 → 거부·exit 3(예약 전=왕복 미소모)");
  ok(g1.msg.includes("f-bbbb0001") && g1.msg.includes("finding-judge") && g1.msg.includes("검증을 시작하지 않았습니다"), "거부문=대상 id+해제 명령+미시작 명시(그 자리에서 알려줌)");
  ok(g1.msg.includes("재등장한 지적은 다시 판단"), "거부문에 재등장 재판단 계약 명시");
  const gEn = CB.findingDispositionGate(WS3, durable, "en");
  ok(gEn.proceed === false && gEn.msg.includes("NOT started") && gEn.msg.includes("finding-judge"), "en 거부문 쌍");
  CL.appendFindingsLedger(WS3, [dispo("f-bbbb0001", "rebut", 1)]);
  ok(CB.findingDispositionGate(WS3, durable, "ko").proceed === true, "전부 판단 → 통과");
  // campSnap 인자 우선(1차 blocker② — 호출자 1회 계산 값과 관문이 같은 캠페인을 봄)
  const gSnap = CB.findingDispositionGate(WS3, null, "ko", CAMP);
  ok(gSnap.proceed === true, "campSnap 명시 전달 → durableEnv 없이도 같은 캠페인 판정");
}

console.log("[4] 관문 — 새 캠페인·앵커 부재·legacy job은 막지 않음(잠금 사고 방지)");
{
  const WS4 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews3_"));
  CL.appendFindingsLedger(WS4, [seed("f-cccc0001", "이전 캠페인 잔여")]);
  ok(CB.findingDispositionGate(WS4, { ok: true, job: { campaignId: "cl:sess-1:2026-08-02T00:00:00.000Z" } }, "ko").proceed === true, "다른(새) 캠페인 job → 이전 캠페인 지적으로 미차단");
  ok(CB.findingDispositionGate(WS4, { ok: true, job: {} }, "ko").proceed === true, "legacy job(campaignId 없음) → 미발동");
  ok(CB.findingDispositionGate(WS4, { ok: false }, "ko").proceed === true, "비정본 env → 미발동");
  ok(CB.campaignSnapFor({ ok: true, job: { campaignId: "campQ" } }) === "campQ" && CB.campaignSnapFor({ ok: false }) === null, "campaignSnapFor=예산 게이트와 같은 산식(내구=job 동결)");
  const savedSid = process.env.CLAUDE_CODE_SESSION_ID;
  delete process.env.CLAUDE_CODE_SESSION_ID;
  ok(CB.findingDispositionGate(WS4, null, "ko").proceed === true, "직접 ask+앵커 부재 → 미발동");
  if (savedSid !== undefined) process.env.CLAUDE_CODE_SESSION_ID = savedSid;
}

console.log("[5] 관문 — 세대 결속·판독 실패 가시화(1차 [주의])");
{
  const WS5 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews4_"));
  CL.appendFindingsLedger(WS5, [{ ...seed("f-dddd0001", "구세대 지적"), envelopeHash: "sha-old" }]);
  ok(CB.findingDispositionGate(WS5, { ok: true, job: { campaignId: CAMP } }, "ko").proceed === true, "동결 세대 불일치 open → 관문 대상 제외");
  // 판독 실패=차단(2026-08-31 되받아침 고리 4회차 확인 — ab-3): 경고만 내고 진행하면 판독 오류 동안 '지적 0' 위장 통과 증명이 생김
  const WS5b = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews4b_"));
  fs.mkdirSync(CL.findingsLedgerFileFor(WS5b), { recursive: true }); // 파일 자리에 디렉터리=EISDIR
  const st = CL.readFindingsLedgerState(WS5b);
  ok(st.readError === true && st.rows.length === 0, "readFindingsLedgerState — EISDIR=readError(빈 장부와 구분)");
  const gErr = CB.findingDispositionGate(WS5b, { ok: true, job: { campaignId: CAMP } }, "ko");
  ok(gErr.proceed === false && gErr.exitCode === 3 && /장부를 읽지 못해/.test(gErr.msg), "판독 실패=검증 시작 차단(경고만 내고 진행 금지 — 위장 통과 차단)");
  const WS5c = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews4c_"));
  ok(CL.readFindingsLedgerState(WS5c).readError === false, "장부 없음(ENOENT)=정상 빈 상태(경고 아님)");
}

console.log("[6] CLI finding-judge — 목록·근거 의무·park 자동 보관함");
{
  const HOME6 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudge5_"));
  const WS6 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews5_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: HOME6, CLAUDE_PROJECT_DIR: WS6 };
  delete env.CODEX_BRIDGE_ASK_JOB_ID;
  const seedJs = `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});
CL.appendFindingsLedger(process.argv[1],[
 {type:"finding",findingId:"f-eeee0001",campaignId:"campX",round:1,tag:"blocker",titleNorm:"고칠 지적",origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"},
 {type:"finding",findingId:"f-eeee0002",campaignId:"campX",round:1,tag:"주의",titleNorm:"보관할 지적",origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"}]);
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(process.argv[1])),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(process.argv[1]),JSON.stringify({campaignId:"campX",count:1,budget:5,updatedAt:"t"}));`;
  const run = (args) => spawnSync(process.execPath, args, { env, encoding: "utf8" });
  const s0 = run(["-e", seedJs, WS6]);
  ok(s0.status === 0, "시딩 스크립트 정상(" + String(s0.stderr || "").slice(0, 80) + ")");
  const BR = path.join(ROOT, "bridge", "codex-bridge.js");
  const list1 = run([BR, "finding-judge"]);
  ok(list1.status === 0 && list1.stdout.includes("f-eeee0001") && list1.stdout.includes("⬜"), "목록 — 미판단 표시");
  const bad = run([BR, "finding-judge", "f-eeee0001", "yes"]);
  ok(bad.status === 2 && /사용법|Usage/.test(bad.stderr), "무효 choice → exit 2·사용법");
  const noEv = run([BR, "finding-judge", "f-eeee0001", "rebut", "--note", "짧음"]);
  ok(noEv.status === 2 && /근거/.test(noEv.stderr), "rebut 근거 12자 미만 → 거부");
  const noteFix = run([BR, "finding-judge", "f-eeee0001", "fix-fact", "--note", "짧다"]);
  ok(noteFix.status === 2 && /근거/.test(noteFix.stderr), "fix-fact도 근거 의무(1차 blocker① — 수용이 싼 기본값이면 무력화)");
  const noteGap = run([BR, "finding-judge", "f-eeee0001", "fix-gap"]);
  ok(noteGap.status === 2, "fix-gap 무근거 → 거부");
  const unknown = run([BR, "finding-judge", "f-zzzz9999", "fix-fact", "--note", "근거 근거 근거 근거 근거"]);
  ok(unknown.status === 2, "열린 지적에 없는 id → exit 2");
  const okFix = run([BR, "finding-judge", "f-eeee0001", "fix-fact", "--note", "검증자 실행 반례로 사실 오류가 증명됨"]);
  ok(okFix.status === 0 && /기록됨|Recorded/.test(okFix.stdout) && /1건|1 unjudged/.test(okFix.stdout), "fix-fact(근거 포함) 기록+남은 미판단 수 표시");
  const okPark = run([BR, "finding-judge", "f-eeee0002", "park"]);
  ok(okPark.status === 0 && /보관함 영수증|backlog receipt/.test(okPark.stdout), "park=note 없이 허용(영수증이 근거) → 자동 등록+결속");
  const backlogChk = run(["-e", `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});const b=CL.readBacklog(process.argv[1]);process.stdout.write(JSON.stringify(b.items.map(x=>({t:x.title,s:x.status}))));`, WS6]);
  ok(backlogChk.stdout.includes("보관할 지적") && backlogChk.stdout.includes("open"), "보관함 실물 존재(open) — 기록만 남고 실물 없는 상태 아님");
  const dispChk = run(["-e", `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});const d=CL.dispositionsFor(process.argv[1],"campX");process.stdout.write(JSON.stringify([...d.values()].map(x=>({c:x.choice,r:x.asOfRound}))));`, WS6]);
  ok(/"r":1/.test(dispChk.stdout), "CLI 기록에 asOfRound 결속(재등장 시 무효화 재료)");
  const list2 = run([BR, "finding-judge"]);
  ok(list2.status === 0 && /전부 판단됨|All judged/.test(list2.stdout), "전부 판단 → 시작 가능 안내");
}

console.log("[7] fix-gap 이 여러 건이어도 'N건째' 안내 없음(FINDING-NATURE 5판 나 — 수확 체감 신호 제거) · 재처분은 지금처럼");
{
  const HOME7 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudge6_"));
  const WS7 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews6_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: HOME7, CLAUDE_PROJECT_DIR: WS7 };
  const seedJs = `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});
const mk=(i)=>({type:"finding",findingId:"f-gap0000"+i,campaignId:"campY",round:1,tag:"주의",titleNorm:"보강 요구 "+i,origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"});
CL.appendFindingsLedger(process.argv[1],[mk(1),mk(2),mk(3)]);
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(process.argv[1])),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(process.argv[1]),JSON.stringify({campaignId:"campY",count:1,budget:5,updatedAt:"t"}));`;
  const run = (args) => spawnSync(process.execPath, args, { env, encoding: "utf8" });
  run(["-e", seedJs, WS7]);
  const BR = path.join(ROOT, "bridge", "codex-bridge.js");
  const N = "--note", LONGN = "틀린 건 아니지만 보강 요구를 받아들임";
  const r1 = run([BR, "finding-judge", "f-gap00001", "fix-gap", N, LONGN]);
  const r2 = run([BR, "finding-judge", "f-gap00002", "fix-gap", N, LONGN]);
  const r3 = run([BR, "finding-judge", "f-gap00003", "fix-gap", N, LONGN]);
  const all = r1.stdout + r2.stdout + r3.stdout;
  ok(r1.status === 0 && r2.status === 0 && r3.status === 0 && /기록됨: f-gap00003 → fix-gap/.test(r3.stdout), "fix-gap 3건 모두 기록(exit 0)");
  ok(!/📈|건째|수확 체감|diminishing|더 자세히' 요구|구현·측정으로/.test(all), "3건째에도 'N건째'·수확 체감·구현으로 옮기라 안내 없음");
  const r4 = run([BR, "finding-judge", "f-gap00001", "rebut", N, "측정으로 반박 — 재현 절차와 결과를 확인함"]);
  ok(r4.status === 0 && /재판단 — 이전 기록 대체/.test(r4.stdout) && !/📈|건째/.test(r4.stdout), "fix-gap→rebut 재처분=지금처럼 이전 기록 대체(안내 없음)");
}

console.log("[8] machineFindingsLayer 캠페인 스냅(1차 blocker②) — 생산자·관문 동일 귀속");
{
  const HOME8 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudge8_"));
  const WS8 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews8_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: HOME8, CLAUDE_PROJECT_DIR: WS8 };
  delete env.CODEX_BRIDGE_ASK_JOB_ID;
  // 캠페인 파일은 '다른' 캠페인을 가리킴 — 스냅 전달이 없으면 지적이 campOther로 귀속돼 관문이 못 봄
  const js = `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});
const CB=require(${JSON.stringify(path.join(ROOT, "bridge", "codex-bridge.js"))});
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(process.argv[1])),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(process.argv[1]),JSON.stringify({campaignId:"campOther",count:1,budget:5,updatedAt:"t"}));
const ans=["[지적 목록 v2]",JSON.stringify({tag:"blocker",title:"스냅 결속 확인용",origin:"baseline",supported:true}),"[지적 목록 끝]","","검증: 실패"].join("\\n");
CB.machineFindingsLayer(ans,process.argv[1],"ko","core","claude-codex","ask-x","campFrozen");
const rows=CL.readFindingsLedger(process.argv[1]).filter(r=>r.type==="finding");
process.stdout.write(JSON.stringify(rows.map(r=>r.campaignId)));`;
  const r = spawnSync(process.execPath, ["-e", js, WS8], { env, encoding: "utf8" });
  ok(r.status === 0 && r.stdout.includes("campFrozen") && !r.stdout.includes("campOther"), "campSnap 전달 → 지적이 동결 캠페인으로 귀속(현재 파일 재판독 아님)" + (r.status !== 0 ? " [" + String(r.stderr).slice(0, 120) + "]" : ""));
}

console.log("[9] 손상 장부 줄 — 판독 무해(관문 오발동·크래시 없음)");
{
  const WS9 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews7_"));
  CL.appendFindingsLedger(WS9, [seed("f-ffff0001", "정상 지적")]);
  fs.appendFileSync(CL.findingsLedgerFileFor(WS9), "{손상된 줄\n");
  const g = CB.findingDispositionGate(WS9, { ok: true, job: { campaignId: CAMP } }, "ko");
  ok(g.proceed === false && g.msg.includes("f-ffff0001"), "손상 줄 무시·정상 지적은 여전히 관문 대상");
}

console.log("[10] 계보 재등장(확인 blocker①) — occurrence가 루트에 기록돼도 열린 자식의 처분이 낡는다");
{
  const WSA = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsA_"));
  // 루트는 닫힘·자식은 열림(검증자 실행 반례 구성): 자식 처분(asOf=2) 후 3라운드 재등장이
  // rootOf 정규화로 {findingId: root, prevId: child}에 기록되는 실제 생산자 형태
  CL.appendFindingsLedger(WSA, [
    seed("f-root0001", "루트 지적", "blocker", 1),
    { type: "close", campaignId: CAMP, findingId: "f-root0001", closeReason: "reclassified", round: 2, envelopeHash: null, ts: "t" },
    seed("f-child001", "자식 지적", "blocker", 2),
    dispo("f-child001", "fix-gap", 2),
  ]);
  ok(CL.undisposedOpenFindings(WSA, CAMP, null).length === 0, "자식 처분(asOf=2) 직후=유효");
  CL.appendFindingsLedger(WSA, [{ type: "occurrence", campaignId: CAMP, findingId: "f-root0001", prevId: "f-child001", round: 3, envelopeHash: null, effectiveTag: "blocker", ts: "t" }]);
  ok(CL.findingActivityRound(CL.readFindingsLedger(WSA), CAMP, "f-child001") === 3, "prevId 인용 occurrence도 자식의 활동으로 집계");
  const undA = CL.undisposedOpenFindings(WSA, CAMP, null);
  ok(undA.length === 1 && undA[0].id === "f-child001", "루트 앞 occurrence에도 열린 자식 처분이 낡음=재판단 복귀(검증자 반례 봉합)");
}

console.log("[10b] 변형③(3회차 blocker) — id+다른 prevId 동시 제출로 자식이 두 필드에서 사라지는 경로");
{
  const WSB0 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsAb_"));
  // 검증자 실행 반례의 결과 형태: occurrence {findingId: root, prevId: root} — 자식은 subjectId에만 남는다
  CL.appendFindingsLedger(WSB0, [
    seed("f-child001", "자식 지적", "blocker", 2),
    dispo("f-child001", "fix-gap", 2),
    { type: "occurrence", campaignId: CAMP, findingId: "f-root0001", prevId: "f-root0001", subjectId: "f-child001", round: 3, envelopeHash: null, effectiveTag: "blocker", ts: "t" },
  ]);
  ok(CL.findingActivityRound(CL.readFindingsLedger(WSB0), CAMP, "f-child001") === 3, "subjectId 축도 자식 활동으로 집계(prevId·findingId 모두 루트여도)");
  const undB = CL.undisposedOpenFindings(WSB0, CAMP, null);
  ok(undB.length === 1 && undB[0].id === "f-child001", "변형③에서도 자식 처분이 낡음=재판단 복귀");
}

console.log("[10c] 생산자 e2e — 실제 machineFindingsLayer가 subjectId를 기록하는지(변형③ 원천 봉합)");
{
  const WSC0 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsAc_"));
  const SHA = "a".repeat(40); // env-freeze-v1은 40자리 16진만 인정(형식 미달=동결 무효)
  const ROOTID = "f-aaaa1111", CHILDID = "f-bbbb2222"; // 응답 인용 id는 f-+hex8 형식 검증을 통과해야 함
  // 루트 닫힘·자식 열림(자식 finding행 prevId=root — rootOf가 root로 정규화되는 실제 조건)
  CL.appendFindingsLedger(WSC0, [
    { type: "finding", findingId: ROOTID, campaignId: "campE2E", round: 1, tag: "blocker", titleNorm: "루트 지적", origin: "baseline", oosId: "", envelopeHash: SHA, demoted: false, status: "open", closeReason: "", ts: "t" },
    { type: "close", campaignId: "campE2E", findingId: ROOTID, closeReason: "reclassified", round: 1, envelopeHash: SHA, ts: "t" },
    { type: "round", campaignId: "campE2E", round: 1, roundType: "initial", verdict: "fail", envelopeHash: SHA, ts: "t" },
    { type: "finding", findingId: CHILDID, campaignId: "campE2E", round: 1, tag: "blocker", titleNorm: "자식 지적", origin: "baseline", oosId: "", prevId: ROOTID, envelopeHash: SHA, demoted: false, status: "open", closeReason: "", ts: "t" },
    { type: "disposition", campaignId: "campE2E", findingId: CHILDID, choice: "fix-gap", note: "보강 요구 수용 사유를 기록함", backlogId: "", asOfRound: 1, envelopeHash: null, ts: "t" },
  ]);
  const savedJid = process.env.CODEX_BRIDGE_ASK_JOB_ID;
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e2e-0001";
  ok(CL.writeEnvelopeFreeze(WSC0, SHA, "ask-e2e-0001") === true && CL.readFrozenEnvelope(WSC0) === SHA, "동결 기록·판독 성립(형식 유효 40-hex)");
  // 재지적: id=자식 + 계보용 prevId=루트(다른 값) — 변형③의 실제 제출 형태
  const ans = ["[지적 목록 v2]", JSON.stringify({ tag: "blocker", title: "자식 지적", origin: "incomplete-fix", supported: true, id: CHILDID, prevId: ROOTID }), "[지적 목록 끝]", "", "검증: 실패"].join("\n");
  CB.machineFindingsLayer(ans, WSC0, "ko", "core", "claude-codex", "ask-x2", "campE2E");
  if (savedJid === undefined) delete process.env.CODEX_BRIDGE_ASK_JOB_ID; else process.env.CODEX_BRIDGE_ASK_JOB_ID = savedJid;
  const occ = CL.readFindingsLedger(WSC0).filter((r) => r.type === "occurrence");
  ok(occ.length === 1 && occ[0].findingId === ROOTID && occ[0].subjectId === CHILDID, "생산자가 인용 자식을 subjectId로 보존(" + JSON.stringify(occ.map((o) => ({ f: o.findingId, p: o.prevId, s: o.subjectId }))) + ")");
  const undC = CL.undisposedOpenFindings(WSC0, "campE2E", SHA);
  ok(undC.some((o) => o.id === CHILDID), "재등장 후 자식 처분 무효화=관문 재차단(검증자 반례 원천 봉합)");
}

console.log("[10d] 다자식 동시 재지적(4회차 blocker) — 루트당 1건 유지+subjectIds 전원 보존");
{
  const WSD0 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsAd_"));
  const SHA = "b".repeat(40);
  const ROOTID = "f-aaaa1111", C1 = "f-bbbb2222", C2 = "f-cccc3333";
  CL.appendFindingsLedger(WSD0, [
    { type: "finding", findingId: ROOTID, campaignId: "campMulti", round: 1, tag: "blocker", titleNorm: "루트 지적", origin: "baseline", oosId: "", envelopeHash: SHA, demoted: false, status: "open", closeReason: "", ts: "t" },
    { type: "close", campaignId: "campMulti", findingId: ROOTID, closeReason: "reclassified", round: 1, envelopeHash: SHA, ts: "t" },
    { type: "round", campaignId: "campMulti", round: 1, roundType: "initial", verdict: "fail", envelopeHash: SHA, ts: "t" },
    { type: "finding", findingId: C1, campaignId: "campMulti", round: 1, tag: "blocker", titleNorm: "자식 하나", origin: "baseline", oosId: "", prevId: ROOTID, envelopeHash: SHA, demoted: false, status: "open", closeReason: "", ts: "t" },
    { type: "finding", findingId: C2, campaignId: "campMulti", round: 1, tag: "blocker", titleNorm: "자식 둘", origin: "baseline", oosId: "", prevId: ROOTID, envelopeHash: SHA, demoted: false, status: "open", closeReason: "", ts: "t" },
    { type: "disposition", campaignId: "campMulti", findingId: C1, choice: "fix-gap", note: "보강 요구 수용 사유를 기록함", backlogId: "", asOfRound: 1, envelopeHash: null, ts: "t" },
    { type: "disposition", campaignId: "campMulti", findingId: C2, choice: "fix-gap", note: "보강 요구 수용 사유를 기록함", backlogId: "", asOfRound: 1, envelopeHash: null, ts: "t" },
  ]);
  const savedJid = process.env.CODEX_BRIDGE_ASK_JOB_ID;
  process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-e2e-0002";
  CL.writeEnvelopeFreeze(WSD0, SHA, "ask-e2e-0002");
  const ans = ["[지적 목록 v2]",
    JSON.stringify({ tag: "blocker", title: "자식 하나", origin: "incomplete-fix", supported: true, id: C1, prevId: ROOTID }),
    JSON.stringify({ tag: "blocker", title: "자식 둘", origin: "incomplete-fix", supported: true, id: C2, prevId: ROOTID }),
    "[지적 목록 끝]", "", "검증: 실패"].join("\n");
  CB.machineFindingsLayer(ans, WSD0, "ko", "core", "claude-codex", "ask-x3", "campMulti");
  if (savedJid === undefined) delete process.env.CODEX_BRIDGE_ASK_JOB_ID; else process.env.CODEX_BRIDGE_ASK_JOB_ID = savedJid;
  const occ = CL.readFindingsLedger(WSD0).filter((r) => r.type === "occurrence");
  ok(occ.length === 1, "루트당 occurrence 1건 유지(계보 반복 집계 미부풀 — 레코드 수 " + occ.length + ")");
  ok(occ.length === 1 && Array.isArray(occ[0].subjectIds) && occ[0].subjectIds.includes(C1) && occ[0].subjectIds.includes(C2), "subjectIds에 두 자식 전원 보존(" + JSON.stringify(occ[0] && occ[0].subjectIds) + ")");
  const rowsD = CL.readFindingsLedger(WSD0);
  ok(CL.findingActivityRound(rowsD, "campMulti", C1) === 2 && CL.findingActivityRound(rowsD, "campMulti", C2) === 2, "두 자식 모두 활동 라운드 상승(둘째 자식 소거 반례 봉합)");
  const undD = CL.undisposedOpenFindings(WSD0, "campMulti", SHA);
  ok(undD.some((o) => o.id === C1) && undD.some((o) => o.id === C2), "두 자식 처분 모두 무효화=재판단 강제(검증자 반례 봉합)");
}

console.log("[11] --campaign 결속(확인 blocker②) — 관문 캠페인과 현재 캠페인 파일이 갈려도 해제 가능");
{
  const HOMEB = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgeB_"));
  const WSB = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsB_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: HOMEB, CLAUDE_PROJECT_DIR: WSB };
  const seedJs = `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});
CL.appendFindingsLedger(process.argv[1],[{type:"finding",findingId:"f-frzn0001",campaignId:"campFrozen",round:1,tag:"blocker",titleNorm:"동결 캠페인 지적",origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"}]);
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(process.argv[1])),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(process.argv[1]),JSON.stringify({campaignId:"campOther",count:1,budget:5,updatedAt:"t"}));`;
  const run = (args) => spawnSync(process.execPath, args, { env, encoding: "utf8" });
  run(["-e", seedJs, WSB]);
  const BR = path.join(ROOT, "bridge", "codex-bridge.js");
  const noFlag = run([BR, "finding-judge"]);
  ok(noFlag.status === 0 && /열린 지적 없음/.test(noFlag.stdout) && /--campaign/.test(noFlag.stdout), "캠페인 갈림+무플래그 → 없음이되 --campaign 안내(교착 탈출로 제시)");
  const withFlag = run([BR, "finding-judge", "--campaign", "campFrozen"]);
  ok(withFlag.status === 0 && withFlag.stdout.includes("f-frzn0001"), "--campaign 지정 → 동결 캠페인 목록 조회");
  const rec = run([BR, "finding-judge", "f-frzn0001", "rebut", "--note", "측정으로 반박 — 재현 절차와 결과 확인함", "--campaign", "campFrozen"]);
  ok(rec.status === 0 && /기록됨/.test(rec.stdout), "--campaign 지정 기록 성공(교착 해소)");
  const gateChk = run(["-e", `const CB=require(${JSON.stringify(path.join(ROOT, "bridge", "codex-bridge.js"))});const g=CB.findingDispositionGate(process.argv[1],{ok:true,job:{campaignId:"campFrozen"}},"ko");process.stdout.write(JSON.stringify({p:g.proceed}));`, WSB]);
  ok(gateChk.stdout.includes('"p":true'), "처분 후 동결 캠페인 관문 통과(관문·해제 명령 같은 캠페인)");
  // 관문 거부문 자체가 캠페인 id를 결속해 인쇄하는지(해제 명령을 그대로 복사 가능해야 함)
  const g2 = CB.findingDispositionGate(fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsB2_")), { ok: true, job: { campaignId: CAMP } }, "ko");
  ok(g2.proceed === true || g2.msg.includes(`--campaign "${CAMP}"`), "거부문에 --campaign 결속(전제: 거부 발생 시)");
  const WSB3 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsB3_"));
  CL.appendFindingsLedger(WSB3, [seed("f-gggg0001", "결속 확인")]);
  const g3 = CB.findingDispositionGate(WSB3, { ok: true, job: { campaignId: CAMP } }, "ko");
  ok(g3.proceed === false && g3.msg.includes(`--campaign "${CAMP}"`), "거부문 실측 — 명령·현황 줄에 관문 캠페인 id 인쇄");
}

console.log("[12] 표시·집계=관문과 같은 유효성 계산(확인 [보완]①② — blocker① 동반 수정면)");
{
  const HOMEC = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgeC_"));
  const WSC = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgewsC_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: HOMEC, CLAUDE_PROJECT_DIR: WSC };
  const seedJs = `const CL=require(${JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"))});
CL.appendFindingsLedger(process.argv[1],[
 {type:"finding",findingId:"f-stale001",campaignId:"campZ",round:1,tag:"주의",titleNorm:"낡은 처분 표시 확인",origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"},
 {type:"disposition",campaignId:"campZ",findingId:"f-stale001",choice:"fix-gap",note:"보강 요구를 받아들이는 이유 기록",backlogId:"",asOfRound:1,envelopeHash:null,ts:"t"},
 {type:"occurrence",campaignId:"campZ",findingId:"f-stale001",prevId:"f-stale001",round:2,envelopeHash:null,effectiveTag:"주의",ts:"t"}]);
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(process.argv[1])),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(process.argv[1]),JSON.stringify({campaignId:"campZ",count:1,budget:5,updatedAt:"t"}));`;
  const run = (args) => spawnSync(process.execPath, args, { env, encoding: "utf8" });
  run(["-e", seedJs, WSC]);
  const BR = path.join(ROOT, "bridge", "codex-bridge.js");
  const list = run([BR, "finding-judge"]);
  ok(list.status === 0 && /🔁/.test(list.stdout) && !/✅/.test(list.stdout) && /미판단 1건/.test(list.stdout), "낡은 처분=🔁 재판단 필요 표시(전부 판단됨 오표시 소멸 — 관문과 동일 판정)");
}

console.log("[13] 분류 고침(--relabel) — 열린·닫힌 지적의 fix-fact↔fix-gap 이름만 · 관문·회차 불변 · 거절 조건(FINDING-NATURE 5판 라)");
{
  const H13 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudge13_"));
  const W13 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews13_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: H13, CLAUDE_PROJECT_DIR: W13 };
  delete env.CODEX_BRIDGE_ASK_JOB_ID;
  const libJ = JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"));
  const BR = path.join(ROOT, "bridge", "codex-bridge.js");
  const node = (code) => spawnSync(process.execPath, ["-e", code, W13], { env, encoding: "utf8" });
  const cli = (...args) => spawnSync(process.execPath, [BR, "finding-judge", ...args], { env, encoding: "utf8" });
  node(`const CL=require(${libJ});const ws=process.argv[1];
const mk=(id)=>({type:"finding",findingId:id,campaignId:"campR",round:1,tag:"보완",titleNorm:"t "+id,origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"});
CL.appendFindingsLedger(ws,[mk("f-opn00001"),mk("f-cls00001"),mk("f-reb00001"),mk("f-non00001"),mk("f-src00001")]);
CL.appendFindingsLedger(ws,[mk("f-oth00001")],{repoKey:"other-repo-key-0000"});
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(ws)),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(ws),JSON.stringify({campaignId:"campR",count:1,budget:5,updatedAt:"t"}));`);
  const ledger = () => JSON.parse(node(`const CL=require(${libJ});process.stdout.write(JSON.stringify(CL.readFindingsLedger(process.argv[1])))`).stdout || "[]");
  const lastDisp = (id) => ledger().filter((r) => r.type === "disposition" && r.findingId === id).pop();
  const nDisp = () => ledger().filter((r) => r.type === "disposition").length;
  const undisposed = () => node(`const CL=require(${libJ});process.stdout.write(JSON.stringify(CL.undisposedOpenFindings(process.argv[1],"campR",null).map(o=>o.id).sort()))`).stdout;
  const N = "--note", NOTE = "근거를 충분히 길게 적은 메모입니다";
  const p1 = cli("f-opn00001", "fix-gap", N, NOTE), p2 = cli("f-cls00001", "fix-gap", N, NOTE), p3 = cli("f-reb00001", "rebut", N, "측정으로 반박 — 재현 절차와 결과를 확인함");
  ok(p1.status === 0 && p2.status === 0 && p3.status === 0, "(전제) 처분 3건 기록");
  node(`const CL=require(${libJ});CL.appendFindingsLedger(process.argv[1],[{type:"close",campaignId:"campR",findingId:"f-cls00001",closeReason:"resolved",round:2,envelopeHash:null,ts:"t2"}]);`);
  const plain = cli("f-cls00001", "fix-fact", N, NOTE);
  ok(plain.status === 2 && /열린 지적에 f-cls00001가 없습니다/.test(plain.stderr + plain.stdout), "(대조) 닫힌 지적은 일반 재처분으로는 못 고침");
  // 열린 지적 고침 — 이름만 바뀌고 asOfRound·세대·관문 그대로
  const gate0 = undisposed();
  const b1 = lastDisp("f-opn00001");
  const k1 = cli("f-opn00001", "fix-fact", "--relabel", N, "설명이 틀린 것을 보강으로 잘못 고름 — 사실 정정");
  const a1 = lastDisp("f-opn00001");
  ok(k1.status === 0 && /분류 고침: f-opn00001 보강\(fix-gap\) → 사실 정정\(fix-fact\) — 관문·회차 변화 없음/.test(k1.stdout), "열린 지적 고침 출력 한 줄");
  ok(a1.relabel === true && a1.prevChoice === "fix-gap" && a1.choice === "fix-fact" && a1.relabelOfSeq === 1 && /^[0-9a-f]{16}$/.test(String(a1.relabelId)) && a1.asOfRound === b1.asOfRound && a1.envelopeHash === b1.envelopeHash && !("sourceRefs" in a1), "고침 행: relabel · 이전 이름 · 바탕=읽을 때 처분 행 수(relabelOfSeq 1) · 고침 식별자 · asOfRound·세대 그대로 · 근거 위치 없음");
  ok(undisposed() === gate0, "다음 검증 허용 관문(미판단 목록)이 고침 전후 같음");
  // 닫힌 지적 고침
  const k2 = cli("f-cls00001", "fix-fact", "--relabel", N, "닫힌 지적의 이름을 사실 정정으로 바로잡음");
  ok(k2.status === 0 && lastDisp("f-cls00001").choice === "fix-fact" && lastDisp("f-cls00001").relabel === true, "닫힌 지적도 고침");
  // 실시간 검증 처리 표시 — 화면 코드 변경 없이 고친 이름이 보임(같은 asOfRound 의 나중 행)
  const UL = require(path.join(ROOT, "out", "ui-live.js"));
  const vr = JSON.stringify({ ts: new Date(Date.now() - 60000).toISOString(), workspace: W13, campaignId: "campR", verifyRound: 1, verdict: "fail" });
  const lr = UL.liveRounds({ verdictsRaw: vr, findings: ledger(), ws: W13, normWs: (p) => p, now: Date.now(), camp: { campaignId: "campR", count: 1, budget: 5 }, jobs: [], answerOf: () => null, normTitle: (t) => t, fallbackCap: 5 });
  const it1 = lr.rounds[0] && lr.rounds[0].items.find((i) => i.title === "t f-opn00001");
  ok(it1 && it1.state === "fix-fact", "실시간 검증 회차 상세의 처리 표시가 고친 이름(fix-fact)");
  // 거절 — 장부 쓰기 0
  const n0 = nDisp();
  const k3 = cli("f-reb00001", "fix-fact", "--relabel", N, "rebut 처분을 고치려는 시도 — 거절");
  ok(k3.status === 2 && /최신 처분이 rebut/.test(k3.stderr + k3.stdout), "최신 처분이 rebut 이면 거절");
  const k4 = cli("f-non00001", "fix-gap", "--relabel", N, "처분 없는 지적을 고치려는 시도 — 거절");
  ok(k4.status === 2 && /처분이 없습니다/.test(k4.stderr + k4.stdout), "처분이 없는 지적은 거절");
  node(`const CL=require(${libJ});CL.appendFindingsLedger(process.argv[1],[{type:"disposition",campaignId:"campR",findingId:"f-src00001",choice:"fix-fact",note:"근거 위치가 붙은 처분",backlogId:"",asOfRound:1,envelopeHash:null,sourceRefs:[{file:"docs/x.md",anchor:"lines:1-2",contentHash:"h",repoKey:"k"}],ts:"t3"}]);`);
  const n1 = nDisp();
  const k5 = cli("f-src00001", "fix-gap", "--relabel", N, "근거 위치 붙은 처분 고침 시도 — 거절");
  ok(k5.status === 2 && /근거 위치가 붙어/.test(k5.stderr + k5.stdout), "근거 위치가 붙은 처분은 거절(지도 수록 경로 불변)");
  const k6 = cli("f-opn00001", "fix-gap", "--relabel", N, "--source 를 함께 준 고침 — 거절", "--source", "docs/x.md#lines:1-2");
  ok(k6.status === 2, "--source 를 함께 주면 거절");
  const k7 = cli("f-opn00001", "fix-fact", "--relabel", N, "이미 같은 이름인 고침 — 기록 0");
  ok(k7.status === 0 && /바꿀 것 없음/.test(k7.stdout), "이미 같은 이름이면 기록 0");
  const k8 = cli("f-oth00001", "fix-fact", "--relabel", N, "다른 저장소 표식 지적 고침 시도 — 거절");
  ok(k8.status === 2 && /지적이 아닙니다/.test(k8.stderr + k8.stdout), "다른 저장소 표식 지적은 찾지 않음");
  const k9 = cli("f-opn00001", "rebut", "--relabel", N, "rebut 으로 고치려는 시도 — 거절");
  ok(k9.status === 2 && /fix-fact ↔ fix-gap/.test(k9.stderr + k9.stdout), "--relabel 은 fix-fact ↔ fix-gap 사이만");
  const k10 = cli("f-opn00001", "fix-gap", "--relabel", N, "짧음");
  ok(k10.status === 2 && /근거가 필요합니다/.test(k10.stderr + k10.stdout), "근거가 짧으면 거절");
  ok(nDisp() === n1 && n1 === n0 + 1, "거절된 고침은 장부에 한 줄도 쓰지 않음(근거 위치 시험용 직접 기록 1줄만 늘어남)");
}

console.log("[14] 분류 고침 겹침(구현 검증 1·2회차 blocker f-3836f0d4 · 화면) — 고침이 읽은 뒤 같은 지적에 다른 처분이 먼저 기록되면 늦게 붙은 고침 행은 무시(처분 판독·지도 수확·처리 표시 같은 규칙 · 바탕=그때의 처분 행 수)");
{
  const H14 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudge14_"));
  const W14 = fs.mkdtempSync(path.join(os.tmpdir(), "fjudgews14_"));
  const env = { ...process.env, CODEX_BRIDGE_HOME: H14, CLAUDE_PROJECT_DIR: W14 };
  delete env.CODEX_BRIDGE_ASK_JOB_ID;
  const libJ = JSON.stringify(path.join(ROOT, "bridge", "contract-lib.js"));
  const mpvJ = JSON.stringify(path.join(ROOT, "bridge", "map-provenance.js"));
  const BR = path.join(ROOT, "bridge", "codex-bridge.js");
  const node = (code) => spawnSync(process.execPath, ["-e", code, W14], { env, encoding: "utf8" });
  const T = (n) => "2026-11-21T00:00:0" + n + ".000Z";
  // 장부 차례 그대로 겹침을 재현: 바탕 처분 → (고침이 바탕을 읽음 = 그때 처분 행 수 n) → 다른 처분이 먼저 기록 → n 을 가리키는 고침 행이 마지막에 붙음
  const seed = node(`const CL=require(${libJ});const ws=process.argv[1];
const mk=(id,round)=>({type:"finding",findingId:id,campaignId:"campQ",round:round||1,tag:"보완",titleNorm:"t "+id,origin:"baseline",oosId:"",envelopeHash:null,demoted:false,status:"open",closeReason:"",ts:"t"});
const d=(id,choice,ts,extra)=>Object.assign({type:"disposition",campaignId:"campQ",findingId:id,choice,note:"근거를 충분히 길게 적은 메모",backlogId:"",asOfRound:1,envelopeHash:null,ts},extra||{});
const rl=(id,choice,prevChoice,seq,ts,extra)=>d(id,choice,ts,Object.assign({relabel:true,prevChoice,relabelOfSeq:seq},extra||{}));
const src={sourceRefs:[{file:"docs/x.md",anchor:"lines:1-2",contentHash:"h",repoKey:"k"}]};
const close=(id)=>({type:"close",campaignId:"campQ",findingId:id,closeReason:"resolved",round:2,envelopeHash:null,ts:"${T(9)}"});
CL.appendFindingsLedger(ws,[mk("f-race0001"),mk("f-race0002"),mk("f-race0003"),mk("f-race0004"),mk("f-race0005"),mk("f-race0006"),mk("f-nots0001"),
 d("f-race0001","fix-gap","${T(1)}"), d("f-race0001","fix-fact","${T(2)}",src), rl("f-race0001","fix-fact","fix-gap",1,"${T(3)}"), close("f-race0001"),
 d("f-race0005","fix-fact","${T(1)}"), d("f-race0005","fix-fact","${T(1)}",src), rl("f-race0005","fix-gap","fix-fact",1,"${T(2)}"), close("f-race0005"),
 d("f-race0004","fix-gap","${T(1)}"), d("f-race0004","fix-fact","${T(2)}",src), rl("f-race0004","fix-gap","fix-fact",2,"${T(3)}"), close("f-race0004"),
 d("f-race0002","fix-gap","${T(1)}"), d("f-race0002","rebut","${T(2)}"), rl("f-race0002","fix-fact","fix-gap",1,"${T(3)}"),
 d("f-race0003","fix-gap","${T(1)}"), rl("f-race0003","fix-fact","fix-gap",1,"${T(2)}"), rl("f-race0003","fix-gap","fix-fact",2,"${T(3)}"), rl("f-race0003","fix-fact","fix-gap",1,"${T(4)}"),
 d("f-race0006","fix-gap","${T(1)}"), d("f-race0006","fix-gap","${T(2)}",{asOfRound:2}), rl("f-race0006","fix-fact","fix-gap",1,"${T(3)}"),
 {type:"disposition",campaignId:"campQ",findingId:"f-nots0001",choice:"fix-gap",note:"기록 시각 없는 옛 처분",backlogId:"",asOfRound:1,envelopeHash:null}]);
const fs=require("fs");fs.mkdirSync(require("path").dirname(CL.campaignFileFor(ws)),{recursive:true});
fs.writeFileSync(CL.campaignFileFor(ws),JSON.stringify({campaignId:"campQ",count:1,budget:5,updatedAt:"t"}));
const rows=CL.readFindingsLedger(ws);const m=CL.dispositionsFromRows(rows,"campQ");const rk=rows.find(r=>r.type==="finding").repoKey;
const MPV=require(${mpvJ});const hv=(id)=>{const h=MPV.harvestFromResolvedFinding(ws,ws,"campQ",id,rk);return h&&(h.reason||(h.ok?"ok":"?"));};
const g=(id)=>{const x=m.get(id);return x?[x.choice,x.ts,!!x.relabel,Array.isArray(x.sourceRefs)]:null;};
process.stdout.write(JSON.stringify({m1:g("f-race0001"),m5:g("f-race0005"),m4:g("f-race0004"),m2:g("f-race0002"),m3:g("f-race0003"),m6:g("f-race0006"),h1:hv("f-race0001"),h5:hv("f-race0005"),h4:hv("f-race0004"),rows}));`);
  let J = null; try { J = JSON.parse(seed.stdout); } catch { J = null; }
  ok(!!J, "(전제) 겹침 장부 구성 " + (J ? "" : seed.stderr.slice(0, 300)));
  if (J) {
    const NOSRC = ["no-source", "disposition", "disposition-stale"];
    ok(J.m1 && J.m1[0] === "fix-fact" && J.m1[3] === true && !J.m1[2], "처분 판독: 읽은 뒤 근거 위치 fix-fact 가 먼저 기록되면 늦은 고침 행은 무시 — 최신=근거 위치 fix-fact");
    ok(!NOSRC.includes(J.h1), "지도 수확: 늦은 고침 행이 수록 자격을 지우지 못함(근거 위치 단계를 지나 다음 단계 판정: " + J.h1 + ")");
    ok(J.m5 && J.m5[0] === "fix-fact" && J.m5[3] === true && !J.m5[2] && !NOSRC.includes(J.h5), "같은 밀리초·같은 이름 두 처분(2회차 반례): 바탕을 가르지 못하던 경우도 늦은 고침 무시 · 수확 자격 유지(" + J.h5 + ")");
    ok(J.m4 && J.m4[2] === true && J.m4[0] === "fix-gap" && J.h4 === "disposition", "(대조) 끼어든 처분이 없는 고침은 판독·수확 모두 적용(규칙이 고침 행을 늘 버리는 게 아님)");
    ok(J.m2 && J.m2[0] === "rebut", "처분 판독: 고침이 읽은 뒤 rebut 이 먼저 기록되면 rebut 이 최신");
    ok(J.m3 && J.m3[0] === "fix-gap" && J.m3[1] === T(3), "고침의 고침: 끼어든 처분이 없는 차례는 적용(fix-gap→fix-fact→fix-gap) · 옛 바탕을 가리킨 마지막 고침은 무시");
    ok(J.m6 && J.m6[0] === "fix-gap" && J.m6[1] === T(2) && !J.m6[2], "다른 회차 처분이 먼저면(1회차 A → 2회차 B → A 를 가리킨 고침) 판독은 B");
    const UL = require(path.join(ROOT, "out", "ui-live.js"));
    const vr = [1, 2].map((rd) => JSON.stringify({ ts: new Date(Date.now() - 60000 + rd).toISOString(), workspace: W14, campaignId: "campQ", verifyRound: rd, verdict: "fail" })).join("\n");
    const lr = UL.liveRounds({ verdictsRaw: vr, findings: J.rows, ws: W14, normWs: (p) => p, now: Date.now(), camp: { campaignId: "campQ", count: 2, budget: 5 }, jobs: [], answerOf: () => null, normTitle: (t) => t, fallbackCap: 5 });
    const st = (id) => { const it = lr.rounds[0] && lr.rounds[0].items.find((i) => i.title === "t " + id); return it ? it.state : null; };
    ok(st("f-race0002") === "rebut" && st("f-race0003") === "fix-gap", "실시간 검증 처리 표시도 같은 규칙(rebut · 고침의 고침 결과)");
    ok(st("f-race0006") === "fix-gap", "처리 표시: 다른 회차 처분이 먼저 기록된 뒤의 늦은 고침은 1회차 칸에도 적용하지 않음(2회차 반례 — 관문과 같은 판정)");
  }
  // 적용 확인(3회차 blocker f-b03609d2): CLI 는 '지금 최신 처분이 이 고침 행(식별자 일치)인가'로 판정 — 같은 밀리초에 끼어든 다른 처분을 성공으로 오인하지 않음
  const dz = (choice, ts, extra) => Object.assign({ type: "disposition", campaignId: "campZ", findingId: "f-land0001", choice, note: "근거", backlogId: "", asOfRound: 1, envelopeHash: null, ts, repoKey: "rk" }, extra || {});
  const TS = "2026-11-21T00:00:05.000Z";
  const collide = [dz("fix-gap", T(1)), dz("fix-gap", TS), dz("fix-fact", TS, { relabel: true, relabelId: "rid-x", prevChoice: "fix-gap", relabelOfSeq: 1 })];
  ok(CL.relabelLanded(collide, "campZ", "f-land0001", "rid-x") === false && CL.dispositionsFromRows(collide, "campZ").get("f-land0001").choice === "fix-gap", "같은 기록 시각의 다른 처분이 먼저 끼면 고침은 무시되고 적용 확인도 '적용 안 됨'(시각 같아도 성공으로 오인 안 함)");
  ok(CL.relabelLanded([dz("fix-gap", T(1)), dz("fix-fact", TS, { relabel: true, relabelId: "rid-y", prevChoice: "fix-gap", relabelOfSeq: 1 })], "campZ", "f-land0001", "rid-y") === true, "(대조) 끼어든 처분이 없으면 적용 확인 '적용됨'");
  const cbSrc = fs.readFileSync(BR, "utf8");
  ok(/relabelId: ridR/.test(cbSrc) && /relabelLanded\(/.test(cbSrc) && !/nowR\.ts !== tsR/.test(cbSrc), "CLI: 고침 행에 식별자 · 적용 확인=relabelLanded(기록 시각 비교 없음)");
  const k = spawnSync(process.execPath, [BR, "finding-judge", "f-nots0001", "fix-fact", "--relabel", "--note", "기록 시각 없는 옛 처분의 이름 고침", "--campaign", "campQ"], { env, encoding: "utf8" });
  const kk = node(`const CL=require(${libJ});const x=CL.dispositionsFromRows(CL.readFindingsLedger(process.argv[1]),"campQ").get("f-nots0001");process.stdout.write(JSON.stringify(x?[x.choice,x.relabel,x.relabelOfSeq]:null));`);
  ok(k.status === 0 && kk.stdout === '["fix-fact",true,1]', "기록 시각 없는 옛 처분도 고침 가능(바탕=처분 행 수 1) " + (k.status === 0 ? "" : (k.stderr + k.stdout).slice(0, 200)));
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
