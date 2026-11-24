/*
 * 담당 선택과 준비 점검의 일원화(2026-08-04 사용자 실보고 봉합):
 *  ① 점검은 '고른 담당'만 호출한다 — 정밀형을 골랐는데 DeepSeek(경제형)까지 불러 잔액 부족 실패가
 *     뜨고 무관한 과금이 나던 문제. self는 무과금이라 항상 함께 본다.
 *  ② 담당을 고르면 그 자리에서 자동으로 점검한다 — "선택했는데 왜 점검을 또 눌러야 하나 · 선택만으로
 *     설정이 끝난 줄 안다"는 이원화 제거. 이미 준비된 담당은 다시 부르지 않는다(불필요 과금 방지).
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");

console.log("[1] 대상 선정 — 고른 담당만(컴파일 산출물 실행)");
{
  const b = outSrc.indexOf("function probeTargetsFor(");
  const e = outSrc.indexOf("\nasync function runMapProbeFromUi", b);
  ok(b > 0 && e > b, "판단 함수 추출 가능");
  // bridgeLib()만 주입해 모드별 대상 집합을 실제로 계산시킨다
  const mk = (mode) => new Function("bridgeLib", outSrc.slice(b, e) + "\nreturn probeTargetsFor;")(() => ({ mapModeView: () => ({ mode }) }))("D:/x");
  ok([...mk("self")].join(",") === "self", "self=self만");
  ok([...mk("precision")].sort().join(",") === "precision,self", "precision=precision(+self) — 경제형 미호출");
  ok([...mk("economy")].sort().join(",") === "economy,self", "economy=economy(+self) — 정밀형 미호출");
  ok([...mk("auto")].sort().join(",") === "economy,precision,self", "auto=둘 다(+self)");
  // 계약 판독 실패=self만(과금 담당을 추측으로 부르지 않음)
  const broken = new Function("bridgeLib", outSrc.slice(b, e) + "\nreturn probeTargetsFor;")(() => { throw new Error("x"); })("D:/x");
  ok([...broken].join(",") === "self", "계약 판독 실패=self만(추측 과금 금지)");
}

console.log("[2] 점검 실행부 — 대상에 없는 담당은 호출 자체를 안 한다");
{
  const fnBeg = ext.indexOf("async function runMapProbeFromUi(ws: string | null, only?: Set<string>, slotLang?: Lang)");
  const fnEnd = ext.indexOf("async function setScoutArmFromUi", fnBeg);
  const blk = fnBeg > 0 && fnEnd > fnBeg ? ext.slice(fnBeg, fnEnd) : "";
  ok(blk.length > 0, "실행부 블록 추출");
  // 3차 blocker② 재판정: 수동 경로는 모달 상시 유지(자동 경로는 별도 실행부 runAutoProbeDetached — [10])
  const iModal = blk.indexOf("점검 진행");
  const iBusy = blk.indexOf("mapProbeBusy = true");
  ok(iModal > 0 && iBusy > iModal, "모달 응답 뒤에만 실행 잠금(취소=실행 0)");
  ok(/const want = only \|\| probeTargetsFor\(ws, slotLang\);/.test(blk), "대상 집합 결정(호출자 지정 우선 · 없으면 넘겨받은 언어 칸의 담당 — §4)");
  ok(/if \(want\.has\("self"\)\) try \{[\s\S]{0,120}probeSelf/.test(blk), "self 게이트");
  ok(/if \(want\.has\("economy"\)\) try \{[\s\S]{0,160}probeEconomy/.test(blk), "economy 게이트(안 고르면 DeepSeek 미호출=과금 0)");
  ok(/if \(want\.has\("precision"\)\) try \{[\s\S]{0,200}probePrecision/.test(blk), "precision 게이트");
  ok(/선택한 담당\(\$\{\[\.\.\.want\]\.join\(", "\)\}\)의 준비 상태를 실제로 점검합니다/.test(blk) && /고르지 않은 담당은 부르지 않아요/.test(blk), "비용 모달이 실제 대상만 밝힌다(ko)");
  ok(/providers you did not choose are not called/.test(blk), "영문 문안 쌍");
}

console.log("[3] 선택=자동 점검(이원화 제거)");
{
  const fnBeg = ext.indexOf("async function setMapModeFromUi(");
  const fnEnd = ext.indexOf("// P8 증분 4 — 자동 보강 발동", fnBeg);
  const blk = fnBeg > 0 && fnEnd > fnBeg ? ext.slice(fnBeg, fnEnd) : "";
  ok(blk.length > 0, "선택 처리부 블록 추출");
  ok(/await runMapProbeFromUi\(ws, new Set\(pending\), lang\)/.test(blk), "선택 저장 직후 자동 점검 호출(저장한 언어 칸으로 — §4)");
  ok(/const pending = need\.filter\(\(k\) => !\(rv && rv\[k\] && rv\[k\]\.ok\)\)/.test(blk), "이미 준비된 담당은 제외(불필요 과금 방지)");
  ok(/const need = mode === "auto" \? \["economy", "precision"\] : \[mode\];/.test(blk), "auto는 두 담당·그 외는 고른 담당만");
  const iSave = blk.indexOf("patchContractRetryExt(ws, lang, { mapMode: mode })");
  const iProbe = blk.indexOf("runMapProbeFromUi(ws, new Set(pending), lang)");
  ok(iSave > 0 && iProbe > iSave, "저장 성공 뒤에 점검(저장 실패면 점검 안 함)");
  ok(/catch \{ \/\* 점검 실패는 선택 저장을 되돌리지 않는다/.test(blk), "점검 실패가 선택을 되돌리지 않음(정직 표시는 카드가 담당)");
  // 사용자 실보고: 이미 준비된 담당을 고르면 아무 반응이 없어 '된 건지 안 된 건지' 구분 불가였다
  ok(/else vscode\.window\.showInformationMessage/.test(blk) && /이미 준비돼 있어요 — 새로 점검하지 않았습니다/.test(blk), "점검이 불필요한 경우에도 결과를 말한다(무반응 금지·ko)");
  ok(/is already ready — no new check was run/.test(blk), "영문 문안 쌍");
}

console.log("[3-1] auto도 선택 가능 — '고르면 점검' 흐름에 도달한다(확인 검증 blocker)");
{
  ok(/mk\("auto", T\("자동형","Auto"\), autoOk\?T\("준비됨","ready"\):reasonT\(autoRd\|\|\{reason:"not-probed"\}\), false,/.test(ext), "auto 버튼 비활성 인자=false(경제형·정밀형과 같은 규칙)");
  ok(/고르면 아직 준비 안 된 담당을 그 자리에서 점검해요/.test(ext) && /choosing it checks whichever provider is not ready yet/.test(ext), "안내가 '고르면 점검'을 밝힘(ko/en)");
  ok(!/자동형은 경제형·정밀형이 모두 준비돼야 선택할 수 있어요/.test(ext), "구 '선택 불가' 문구 잔재 0");
  // 클릭 핸들러가 비활성일 때만 무시하므로, dis=false면 setMapMode 메시지가 실제로 나간다
  ok(/b\.addEventListener\("click", function\(\)\{ if\(dis\) return;/.test(ext), "비활성 시에만 클릭 무시(활성=선택 메시지 전송)");
}

console.log("[3-2] 수동 '다시 점검'은 미준비 담당만 — 준비된 유료 담당 재호출 금지(확인 검증 보완)");
{
  const b = outSrc.indexOf("function pendingTargetsFor(");
  const e = outSrc.indexOf("\nasync function runMapProbeFromUi", b);
  ok(b > 0 && e > b, "대상 축소 함수 추출 가능");
  const mkFn = (mode, rv) => new Function("bridgeLib", "precisionFpNowExt", "selfFpNowExt",
    outSrc.slice(outSrc.indexOf("function probeTargetsFor("), outSrc.indexOf("\nasync function runMapProbeFromUi")) + "\nreturn pendingTargetsFor;")
    (() => ({ mapModeView: () => ({ mode }), mapReadinessView: () => rv }), () => null, () => null)("D:/x");
  ok([...mkFn("auto", { self: { ok: true }, economy: { ok: true }, precision: { ok: false } })].join(",") === "precision", "auto·정밀형만 미준비=정밀형만 재호출");
  ok([...mkFn("auto", { self: { ok: true }, economy: { ok: false }, precision: { ok: false } })].sort().join(",") === "economy,precision", "둘 다 미준비=둘 다");
  ok([...mkFn("auto", { self: { ok: true }, economy: { ok: true }, precision: { ok: true } })].sort().join(",") === "economy,precision,self", "전부 준비=명시 재확인으로 전체");
  ok([...mkFn("precision", { self: { ok: true }, economy: { ok: false }, precision: { ok: true } })].sort().join(",") === "precision,self", "고르지 않은 담당은 애초에 대상 밖(경제형 미준비 무관)");
  ok(/runMapProbeFromUi\(wsP, pendingTargetsFor\(wsP, lgP\), lgP\)/.test(ext), "버튼이 축소 대상을 실제로 넘김(버튼이 확인한 언어 칸의 대상 — §4)");
}

console.log("[4] 버튼은 '다시 점검'으로 — 선택만으로 끝난 줄 아는 오해 제거");
{
  ok(/pb\.textContent=T\("🔎 다시 점검","🔎 Re-check"\)/.test(ext), "버튼 이름=다시 점검");
  ok(/담당을 고르면 그 담당은 자동으로 점검돼요/.test(ext) && /Choosing a provider checks it automatically/.test(ext), "설명이 자동 점검을 먼저 밝힘(ko/en)");
  ok(!/자동 실행은 없어요\(이 버튼만\)/.test(ext), "구 문구('자동 실행 없음') 잔재 0");
  ok(/고른 담당만 실제로 호출합니다/.test(ext), "고른 담당만 호출한다는 사실 명시");
}

console.log("[6] 지문=내용 기반(2026-08-12) — 같은 내용 재기록이 거짓 '설정 변경'을 못 낸다(기능 실행)");
{
  const os = require("os");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "fp_home_"));
  process.env.CODEX_BRIDGE_HOME = home;
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const scFile = path.join(home, "scout-codex.json");
  const binFile = path.join(home, "codex-bin.txt");
  fs.writeFileSync(scFile, '{"model":"gpt-5"}'); fs.writeFileSync(binFile, "C:/codex.exe");
  const inv = { file: "C:/codex.exe", args: [] };
  const fp1 = CL.precisionExecFp(inv);
  // 같은 내용 재기록+mtime 강제 전진(설치기·경로 재확인 재현) — 지문 불변이어야 반복 보류가 사라진다
  fs.writeFileSync(scFile, '{"model":"gpt-5"}'); fs.writeFileSync(binFile, "C:/codex.exe");
  const past = new Date(Date.now() + 5000);
  fs.utimesSync(scFile, past, past); fs.utimesSync(binFile, past, past);
  const fp2 = CL.precisionExecFp(inv);
  ok(fp1 === fp2, "같은 내용 재기록(mtime 전진)=지문 불변(거짓 '설정 변경' 소멸)");
  fs.writeFileSync(scFile, '{"model":"gpt-5-mini"}');
  const fp3 = CL.precisionExecFp(inv);
  ok(fp3 !== fp1, "내용이 실제로 바뀌면 지문 변경(재점검 요구는 그대로 정확)");
  const lib = fs.readFileSync(path.join(ROOT, "bridge", "contract-lib.js"), "utf8");
  ok(!lib.includes("mtimeSig"), "mtime 서명 잔재 0(economy·precision 모두 contentSig)");
}

console.log("[7] 지문 변경=자동 재점검(fp당 1회) — 사람 클릭 반복 제거 배선");
{
  const b = ext.indexOf("function maybeAutoReprobe(");
  const e = ext.indexOf("\nasync function runMapProbeFromUi", b) > 0 ? ext.indexOf("\nasync function runMapProbeFromUi", b) : ext.indexOf("\nfunction ", b + 10);
  const fn = b > 0 ? ext.slice(b, e) : "";
  ok(fn.length > 0, "maybeAutoReprobe 존재");
  // [2단계 묶음 1-나 · AUTO-NEED-STATE 3-2] 자동 대상=설정 변경·계약 개정 + 담당 일시 거절 + 고른 담당의 점검 기록 없음(지금 지문이 있을 때만) —
  // [1-나-2] 설정 문제 실패(probe-failed)·도우미 지금 지문 없음(config-missing)은 '다시 보기' 계기(간격=예약 장부 다시 보기 시각 · 화면 사람 몫 판정은 그대로) · 유료 담당은 담당 칸이 일시 거절·시각 전이면 미룸
  ok(fn.includes('const AUTO = new Set(["config-changed", "probe-ver-changed", "provider-transient", "not-probed"]);'), "자동 대상=설정 변경·계약 개정·담당 일시 거절·점검 기록 없음");
  ok(fn.includes('const RECHECK9 = (k: string, rs: string): boolean => rs === "probe-failed" || (k === "self" && rs === "config-missing");') && fn.includes("if (!AUTO.has(rs9) && !RECHECK9(k, rs9)) return false;"), "[1-나-2] 설정 문제 실패·도우미 지문 없음=다시 보기 계기(경제형 키 없음은 아님)");
  ok(/e9\.reason === "not-probed" && !fpOk9\(k\)/.test(fn) && /!\/:null\$\/\.test\(autoReprobeKeyOf\(k, CLs\)\)/.test(fn), "점검 기록 없음은 지금 설정 지문을 만들 수 있을 때만(키·명령줄 없음=점검할 것 없음)");
  ok(/return !waiting9\(k\);/.test(fn) && /CLs\.providerCallGate\(key\)\.wait === true/.test(fn) && /k === "precision" \? CLs\.codexProviderKey\(codexInvForProbe\(\)\) : CLs\.economyProviderKey\(\)\.key/.test(fn) && /if \(k === "self"\) return false;/.test(fn), "유료 담당은 담당 칸이 일시 거절·다시 시도 시각 전이면 재점검도 미룸(담당 상태 한 곳)");
  ok(fn.includes("triedRecently(key)"), "창 내 빠른 경로 — 상태 계산마다 잠금 파일을 두드리지 않음");
  // 8차 blocker: 창 지도는 시한부(10분) — 무기한이면 증명 축출·세대 리셋 뒤 claim의 done 만료 경로를 영원히 차단
  ok(/const autoReprobeTried = new Map<string, number>\(\)/.test(ext) && /AUTO_RETRIED_TTL_MS = 10 \* 60 \* 1000/.test(ext) && /if \(Date\.now\(\) >= t\) \{ autoReprobeTried\.delete\(key\); return false; \}/.test(ext), "지도 항목=시한부(만료 후 전역 장부가 재판정 — 잠금 접촉 키당 10분 1회 유계)");
  // 3차 blocker①: 예약 키=담당별 지문(need 조합 키는 창마다 조합이 달라 같은 유료 담당이 중복 실행됐다)
  // 묶음 4: 열쇠 만들기를 autoReprobeKeyOf 로 뺐다(예약 상태 표시 annotateAutoReprobe 와 같은 열쇠) — 담당별(k+':'+fp) 뜻은 그대로
  ok(/for \(const k of need0\) \{\s*\n\s*const key = autoReprobeKeyOf\(k, CLs\);/.test(fn) && /function autoReprobeKeyOf\(k: string, CLs: any\): string \{\s*\n\s*return k \+ ":" \+/.test(ext), "예약 키=담당별(k+':'+fp) — 조합 문자열 키 폐기");
  ok(!/\.join\("\|"\)/.test(fn), "need 조합 키 잔재 0");
  const iClaim = fn.indexOf("CLs.claimAutoReprobe(key, out9)");
  const iRun = fn.indexOf("runAutoProbeDetached(ws, need, keys, reasons9, claimIds)");
  ok(iClaim > 0 && iRun > iClaim, "전역 예약 성공 후에만 자동 실행(예약이 실행보다 먼저)");
  ok(/if \(c === true\) \{ autoReprobeTried\.set\(key, Date\.now\(\) \+ AUTO_RETRIED_TTL_MS\); need\.push\(k\); keys\.push\(key\); claimIds\.push\(typeof out9\.claimId === "string" \? out9\.claimId : ""\); \}[^\n]*\n\s*else if \(c === false\) autoReprobeTried\.set\(key, Date\.now\(\) \+ AUTO_RETRIED_TTL_MS\);/.test(fn) && fn.includes("else if (out9.retryAt) {"), "true=실행·false=확정 거부만 시한부 기록 — null(잠금 일시 불가)은 다음 틱 재시도(영구 억제 금지) · [1-나-2] 설정 문제 다시 보기 시각 전이면 그 시각까지만");
  ok(fn.includes('typeof CLs.claimAutoReprobe !== "function"'), "구 배포본(예약 함수 없음)=자동 진입 자체를 안 함(기존 수동 경로 무회귀)");
  ok(fn.includes("probeTargetsFor(ws)") && iRun > 0, "고른 담당의 필요분만 재점검");
  ok(/maybeAutoReprobe\(ws, rv9\); annotateAutoReprobe\(ws, rv9\); return rv9;/.test(ext), "computeState 결속 — 상태 계산 때 자동 발동(묶음 4: 같은 준비 뷰에 '실제로 열림' 표시가 뒤따름)");
}

console.log("[8] 전역 예약 장부 — 담당별 fp당 1회·2단계(started/done)·사망 승계(기능 실행·3차 blocker①③)");
{
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js")); // [6]의 tmp 홈 재사용
  const home = process.env.CODEX_BRIDGE_HOME;
  ok(CL.claimAutoReprobe("precision:fpA") === true, "첫 예약=실행 권한(started)");
  // 4차 blocker①·[보완]: 진행 중(TTL 이내)은 '영구 거부(false)'가 아니라 '일시 양보(null)' — false면 호출자가
  // 창 Set에 굳혀, 실행 주체가 죽고 TTL이 지나도 그 창은 claim을 다시 두드리지 않아 승계가 영원히 안 일어난다.
  ok(CL.claimAutoReprobe("precision:fpA") === null, "진행 중(TTL 이내)=일시 양보(null) — 중복 실행 0·TTL 후 승계 길 유지");
  const key = require.resolve(path.join(ROOT, "bridge", "contract-lib.js"));
  delete require.cache[key];
  const CL2 = require(path.join(ROOT, "bridge", "contract-lib.js")); // 두 번째 창 재현(독립 모듈 인스턴스 — 검증자 반례 구도)
  ok(CL2.claimAutoReprobe("precision:fpA") === null, "다른 창(독립 인스턴스)도 진행 중엔 일시 양보 — 같은 담당 중복 과금 0");
  ok(CL2.claimAutoReprobe("economy:fpE") === true, "다른 담당 키=독립 예약(창 A precision·창 B economy 공존)");
  ok(CL2.completeAutoReprobe("precision:fpA") === true, "done 확정 기록");
  // 7차: done의 거부는 '증명(readiness) 생존' 조건부 — 이 tmp 홈에는 fpA 증명이 없으므로 만료 재개가 정확
  // (증명 생존 시 거부·복원과의 결합은 [11]에서 검증)
  ok(CL2.claimAutoReprobe("precision:fpA") === true, "done인데 증명 소실=만료 재개(B-C-B 순환 영구 잠금 금지)");
  // 3차 blocker③: 실행 주체 사망 재현 — started가 TTL을 넘기면 승계 허용(사람 클릭 없는 복귀), 시도 상한으로 과금 유계
  const lf = path.join(home, "auto-reprobe.json");
  const stale = (tries) => [{ sig: "precision:fpDead", ts: new Date(Date.now() - 11 * 60 * 1000).toISOString(), state: "started", tries }];
  fs.writeFileSync(lf, JSON.stringify(stale(1)));
  ok(CL2.claimAutoReprobe("precision:fpDead") === true, "TTL 경과 started=사망 승계(자동 복귀 — 사람 클릭 0)");
  fs.writeFileSync(lf, JSON.stringify(stale(3)));
  ok(CL2.claimAutoReprobe("precision:fpDead") === false, "시도 상한 도달=거부(반복 사망 병리의 과금 상한)");
  // 3차 blocker③ 후단: 죽은 잠금(ESRCH 확정) 격리 후 재시도 — 영구 억제 금지
  const deadPid = (() => { const r = require("child_process").spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true }); return r.pid; })();
  fs.writeFileSync(lf + ".lock", deadPid + "-zzzzzz");
  ok(CL2.claimAutoReprobe("economy:fpE2") === true, "죽은 보유자 잠금=격리 후 예약 성공(수동 삭제 불필요)");
  ok(fs.readdirSync(home).some((f) => f.startsWith("auto-reprobe.json.lock.dead-")), "죽은 잠금은 삭제가 아닌 격리(증거 보존)");
  ok(CL2.claimAutoReprobe("") === false && CL2.claimAutoReprobe(null) === false, "빈 서명=예약 거부(fail-closed)");
}

console.log("[9] 실행·증명 결속 — 지문과 실행 인자는 같은 스냅샷(A→B→A 오결속 차단·재검증 blocker②)");
{
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const home = process.env.CODEX_BRIDGE_HOME;
  const scFile = path.join(home, "scout-codex.json");
  const inv = { file: "C:/codex.exe", args: [] };
  fs.writeFileSync(scFile, '{"model":"model-a"}');
  const snap = CL.readPrecisionConfigSnapshot();
  const fpA = CL.precisionExecFpFrom(inv, snap);
  fs.writeFileSync(scFile, '{"model":"model-b"}'); // 실행 직전 다른 창이 설정 교체(경합 재현)
  const argsS = CL.codexScoutExecArgsFromSnapshot(snap, "OUT").join(" ");
  ok(argsS.includes("model=model-a") && !argsS.includes("model-b"), "실행 인자=스냅샷(디스크가 B여도 A로 실행 — 지문과 같은 판독)");
  ok(CL.precisionExecFp(inv) !== fpA, "신선 판독은 B를 정직 반영(기록 시점 재대조가 불일치 기록을 폐기)");
  fs.writeFileSync(scFile, '{"model":"model-a"}');
  ok(CL.precisionExecFp(inv) === fpA, "A 복귀=지문 동일 — 실제 실행도 스냅샷(A) 인자였으므로 기록 유효가 '정확'");
  // economy도 같은 결속: 지문은 스냅샷에서, 자식(capability)에는 같은 원문을 env로 전달
  const dsFile = path.join(home, "deepseek.json");
  fs.writeFileSync(dsFile, '{"apiKey":"k-a"}');
  const snapE = CL.readEconomySnapshot();
  const fpEA = CL.economyConfigFpFrom(snapE);
  fs.writeFileSync(dsFile, '{"apiKey":"k-b"}');
  ok(CL.economyConfigFpFrom(snapE) === fpEA && CL.economyConfigFp() !== fpEA, "economy 지문도 스냅샷 고정(신선 판독은 변경 정직 반영)");
  const mp = fs.readFileSync(path.join(ROOT, "bridge", "map-probe.js"), "utf8");
  ok(/readPrecisionConfigSnapshot\(\)/.test(mp) && /precisionExecFpFrom\(inv, snapP\)/.test(mp) && /codexScoutExecArgsFromSnapshot\(snapP, outF\)/.test(mp) && !/CL\.codexScoutExecArgs\(outF\)/.test(mp), "probePrecision=스냅샷 경유(실행 직전 재판독 잔재 0)");
  ok(/readEconomySnapshot\(\)/.test(mp) && /economyConfigFpFrom\(snapE\)/.test(mp) && /\[CL\.DS_SNAPSHOT_ENV\]/.test(mp), "probeEconomy=스냅샷 지문+자식에 같은 원문 주입");
  const db = fs.readFileSync(path.join(ROOT, "bridge", "deepseek-bridge.js"), "utf8");
  ok(/CODEX_PEEK_DS_SNAPSHOT/.test(db) && /snap !== undefined/.test(db), "deepseek-bridge가 스냅샷 env를 존중(있으면 파일 재판독 안 함)");
}

console.log("[10] 자동 실행=비동기 자식(호스트 무정지·3차 blocker② ab-6) — 배치 실행기 기능 실행+배선");
{
  // 기능 실행: 배치 실행기를 실제 자식으로 돌려(가짜 claude) 기록·JSON 응답까지 확인
  const home = process.env.CODEX_BRIDGE_HOME;
  const fake = path.join(home, "fake-claude.js");
  fs.writeFileSync(fake, 'console.log("9.9.9 (fake)");');
  const rb = require("child_process").spawnSync(process.execPath, [path.join(ROOT, "bridge", "map-probe-batch.js")],
    { input: JSON.stringify({ targets: ["self"], claudeCmd: process.execPath, claudeArgs: [fake], shell: false }), encoding: "utf8", windowsHide: true, env: { ...process.env, CODEX_BRIDGE_HOME: home } });
  let rj = null; try { rj = JSON.parse(rb.stdout); } catch { rj = null; }
  ok(rb.status === 0 && rj && rj.self && rj.self.ok === true && rj.self.ver === "9.9.9 (fake)", "배치 실행기 자식 실행 — self 점검+ver 반환: " + String(rb.stdout).slice(0, 80));
  let rd = null; try { rd = JSON.parse(fs.readFileSync(path.join(home, "map-readiness.json"), "utf8")); } catch { rd = null; }
  ok(!!(rd && rd.self && rd.self.ok === true), "기록은 자식 안(map-probe)에서 담당별 즉시 — 부모 사망과 무관하게 정직");
  const rb2 = require("child_process").spawnSync(process.execPath, [path.join(ROOT, "bridge", "map-probe-batch.js")],
    { input: "not-json", encoding: "utf8", windowsHide: true, env: { ...process.env, CODEX_BRIDGE_HOME: home } });
  ok(rb2.status === 2, "파손 입력=exit 2(정직 실패 — 완료 표식 경로로 못 감)");
  // 배선: 자동 경로는 확장 호스트에서 동기 probe를 돌리지 않는다
  const b = ext.indexOf("function runAutoProbeDetached(");
  const e = ext.indexOf("\nasync function runMapProbeFromUi", b);
  const fn = b > 0 && e > b ? ext.slice(b, e) : "";
  ok(fn.length > 0, "자동 실행부 존재(수동 경로와 분리)");
  ok(/spawn\(process\.execPath, \[runner\], \{ windowsHide: true, stdio: \["pipe", "pipe", "ignore"\]/.test(fn) && !fn.includes("spawnSync") && !/MP\.probe/.test(fn), "비동기 자식 spawn — 호스트에서 동기 probe 0(ab-6)");
  // 4차 blocker①②: 완료 확정은 배치 exit 0이 아니라 '담당별 정산' — 기록 남은 키만 done, 미기록은 창 Set 회수
  ok(fn.includes("autoProbeSettlement(need, keys, code, r)") && /for \(const key of st\.complete\)[\s\S]{0,300}completeAutoReprobe\(key, cidOf\(key\)\)/.test(fn), "정산 결과의 complete만 done 확정(전 키 일괄 확정 폐기) · [1-나-2] 이 실행의 예약 번호로");
  // 6차 blocker: 완료 '장부 기록' 실패(잠금 경합 등)=Set 회수 — done 기록 성공(true)만 창 Set 유지
  ok(/done9 = !!\(CLs && CLs\.completeAutoReprobe && CLs\.completeAutoReprobe\(key, cidOf\(key\)\)\); \} catch \{ done9 = false; \}\s*\n\s*if \(!done9\) autoReprobeTried\.delete\(key\);/.test(fn), "완료 기록 실패·예외=창 Set 회수(장부 started와 Set의 불일치 고착 금지)");
  ok(/for \(const key of st\.release\) autoReprobeTried\.delete\(key\);/.test(fn) && fn.includes('child.on("error", () => { clearTimeout(killer); releaseAll(); finish(); })'), "미기록·크래시=창 Set 회수 — 단일 창도 TTL 승계 수령(영구 고착 금지)");
  ok(fn.includes("if (code !== 0 || !r) return;"), "크래시·킬·파손 응답=완료 표식 없음(예약 TTL 승계로 자동 복귀)");
  ok(/setTimeout\(\(\) => \{ try \{ child\.kill\(\); \} catch \{[^}]*\} \}, 6 \* 60 \* 1000\)/.test(fn), "자식 킬 타이머 6분(행 방지 — 예약 TTL 10분보다 짧게)");
  ok(fn.includes("mapProbeBusy = true") && fn.includes("const finish = () => { if (!done) { done = true; mapProbeBusy = false; } }"), "수동 점검과 겹침 방지(단일-flight) — 종료 시 해제");
  ok(fn.includes("준비 점검을 자동으로 다시 했어요") && fn.includes("Readiness was re-checked automatically"), "자동 실행 결과 알림(과금 투명성·ko/en)");
  ok(fn.includes('const QUIET9 = new Set(["provider-transient", "not-probed", "probe-failed", "config-missing"]);') && fn.includes('const quiet9 = need.every((k) => { const rs = reasons ? reasons[k] : ""; const e = r ? r[k] : null; return QUIET9.has(rs) && !(e && e.ok && e.write && e.write.ok); });') && fn.includes("if (!quiet9) vscode.window.showInformationMessage(") && fn.includes('if (!quiet9) maybeSpawnEnrichExt(ws, "probe");'), "[1-나·1-나-2] 일시 거절·기록 없음·설정 문제 다시 보기로 다시 했는데 여전히 실패뿐이면 알리지 않고 보강도 다시 띄우지 않음(바뀐 것 없음) — 설정 변경 계기·성공은 알림");
  ok(/for \(const key of st\.transient\) \{ try \{ if \(CLs && CLs\.settleAutoReprobeTransient\) CLs\.settleAutoReprobeTransient\(key, cidOf\(key\)\); \}/.test(fn) && fn.includes("const cidOf = (key: string): string | undefined =>") && ext.includes("runAutoProbeDetached(ws, need, keys, reasons9, claimIds);"), "[1-나] 일시 거절로 끝난 재점검=예약 지움(완료로 닫지 않음 · 시도 상한에 안 셈)");
  ok(fn.includes('maybeSpawnEnrichExt(ws, "probe")'), "수동 경로와 동일한 후속(자동 보강 발동 ⓑ)");
  ok(fn.includes("if (!fs.existsSync(runner)) { releaseAll(); finish(); return; }"), "구 설치본(실행기 부재)=자동 양보+창 Set 회수(수동 경로 그대로)");
  // 배포 목록 두 정본(install.js·hook-setup.ts) 모두에 실행기 편입 — 설치본 부재로 자동이 조용히 죽는 것 방지
  ok(fs.readFileSync(path.join(ROOT, "install.js"), "utf8").includes('"map-probe-batch.js"'), "install.js 배포 목록 편입");
  ok(fs.readFileSync(path.join(ROOT, "src", "hook-setup.ts"), "utf8").includes('"map-probe-batch.js"'), "hook-setup.ts 배포 목록 편입(확장 배포 경로)");
}

console.log("[10b] 정산 기능 실행 — 저장 실패=done 금지·창 회수·지문 결속(4차 blocker①②+5차 blocker 반례)");
{
  const b = outSrc.indexOf("function autoProbeSettlement(");
  const e = outSrc.indexOf("\nfunction runAutoProbeDetached", b);
  ok(b > 0 && e > b, "정산 함수 추출 가능(컴파일 산출물)");
  const fnS = new Function(outSrc.slice(b, e) + "\nreturn autoProbeSettlement;")();
  // 4차 반례 원형: exit 0인데 readiness 저장 실패(lock-timeout) — done으로 굳으면 자동 복귀 영구 차단
  const s1 = fnS(["precision"], ["precision:P"], 0, { precision: { ok: true, fp: "P", write: { ok: false, reason: "lock-timeout" } } });
  ok(s1.complete.length === 0 && s1.release.join() === "precision:P", "저장 실패=예약 미확정+창 Set 회수(TTL 승계로 자동 복귀 유지)");
  const s2 = fnS(["precision"], ["precision:P"], 0, { precision: { ok: false, detail: "x", fp: "P", failKind: "config", write: { ok: true } } });
  ok(s2.recheck.join() === "precision:P" && s2.complete.length === 0 && s2.release.length === 0 && s2.transient.length === 0, "[1-나-2] 설정 문제 실패 '기록'(지문 일치)=다시 보기 시각을 단 완료(반복은 그 간격으로만 — 무한 반복 없음)");
  const s2m = fnS(["precision"], ["precision:P"], 0, { precision: { ok: false, detail: "x", fp: "Q", failKind: "config", write: { ok: true } } });
  ok(s2m.release.join() === "precision:P" && s2m.recheck.length === 0, "[1-나-2] 다른 지문의 설정 문제 실패=회수(그 열쇠를 닫지 않음)");
  // [2단계 묶음 1-나 · 3-2] 일시 거절(성질 칸 없음=옛 실행기 포함)로 끝난 점검은 완료로 닫지 않는다 — 예약을 지워 담당 회복·다시 시도 시각에 다시
  const s2t = fnS(["precision"], ["precision:P"], 0, { precision: { ok: false, detail: "x", fp: "P", failKind: "transient", write: { ok: true } } });
  ok(s2t.complete.length === 0 && s2t.release.length === 0 && s2t.transient.join() === "precision:P", "[1-나] 일시 거절 실패 기록=transient(완료 아님 · 예약 지움 대상)");
  const s2n = fnS(["precision"], ["precision:P"], 0, { precision: { ok: false, detail: "x", fp: "P", write: { ok: true } } });
  ok(s2n.transient.join() === "precision:P" && s2n.complete.length === 0, "[1-나] 성질 칸 없는 실패=일시 거절로 읽음(옛 '점검 실패'가 영구로 남지 않게)");
  // [구현 검증 1판 blocker 1] 도우미 버전 확인 실패=지문 없음 · 이 실행이 기록한 일시 거절이면 transient(예약 지움) — 완료 확정은 여전히 지문 일치만
  const s2u = fnS(["self"], ["self:SX"], 0, { self: { ok: false, fp: null, failKind: "transient", detail: "ETIMEDOUT", write: { ok: true } } });
  ok(s2u.transient.join() === "self:SX" && s2u.complete.length === 0 && s2u.release.length === 0, "[1-나] 지문 없는 일시 거절 기록=transient(release 아님)");
  const s2v = fnS(["self"], ["self:SX"], 0, { self: { ok: false, fp: null, failKind: "config", write: { ok: true } } });
  ok(s2v.recheck.join() === "self:SX" && s2v.transient.length === 0 && s2v.release.length === 0, "[1-나-2] 지문 없는 설정 문제 실패(도우미 못 고름 등)=다시 보기 시각을 단 완료(죽은 실행 상한에 안 셈)");
  const s2k = fnS(["self"], ["self:null"], 0, { self: { ok: true, fp: "SY", write: { ok: true } } });
  ok(s2k.transient.join() === "self:null" && s2k.complete.length === 0 && s2k.release.length === 0, "[1-나-2] 지문 없음 열쇠로 잡은 점검이 성공=예약 지움(끝난 실행을 started 로 남기지 않음 — 창 여럿에서 상한에 막히지 않게)");
  const s2w = fnS(["self"], ["self:SX"], 0, { self: { ok: false, fp: null, failKind: "transient", write: { ok: false, reason: "lock" } } });
  ok(s2w.release.join() === "self:SX", "[1-나] 기록 실패면 지문 없는 일시 거절도 회수(기록 실존이 전제)");
  const s2x = fnS(["self"], ["self:SX"], 0, { self: { ok: false, fp: null, write: { ok: true } } });
  ok(s2x.release.join() === "self:SX", "[1-나] 성질 칸 없는 지문 없는 실패(옛 실행기)=종전대로 회수");
  // 5차 blocker 반례 원형: 부모 예약 키=fpB인데 자식이 판독한 설정은 fpC(예약~자식 판독 사이 교체) —
  // 다른 지문의 성공으로 B 키를 done으로 굳히면 설정이 B로 복귀했을 때 자동 재점검이 다시 영구 고착
  const s2b = fnS(["precision"], ["precision:fpB"], 0, { precision: { ok: true, fp: "fpC", write: { ok: true } } });
  ok(s2b.complete.length === 0 && s2b.release.join() === "precision:fpB", "자식 실제 지문≠예약 키=미확정+회수(다른 설정의 성공이 원래 키를 못 잠금)");
  const s2c = fnS(["precision"], ["precision:fpB"], 0, { precision: { ok: true, write: { ok: true } } });
  ok(s2c.complete.length === 0 && s2c.release.join() === "precision:fpB", "지문 미반환(구 배치 실행기)=확정 금지(결속 증거 없이 영구화 안 함)");
  const s3 = fnS(["economy"], ["economy:E"], 0, { economy: { skipped: true } });
  ok(s3.complete.length === 0 && s3.release.join() === "economy:E", "설정 없음(건너뜀)=확정 안 함 — 설정이 되돌아오면 TTL·시도 상한 안에서 재점검");
  const s4 = fnS(["self", "precision"], ["self:S", "precision:P"], 1, null);
  ok(s4.complete.length === 0 && s4.release.length === 2, "크래시·킬(exit≠0)=전 키 회수(단일 창도 TTL 승계 수령)");
  const s5 = fnS(["precision"], ["precision:P"], 0, null);
  ok(s5.complete.length === 0 && s5.release.join() === "precision:P", "파손 응답(JSON 불가)=회수");
  // 배치 실행기가 결속 재료(실제 점검·저장 지문)를 실제로 반환하는지 — 세 담당 모두
  const mb = fs.readFileSync(path.join(ROOT, "bridge", "map-probe-batch.js"), "utf8");
  ok((mb.match(/fp: r\.rec\.fp/g) || []).length === 3, "배치 응답에 rec.fp 동봉(self·economy·precision — 부모 정산의 결속 재료)");
}

console.log("[11] 지문별 증명 보존·복원+done 만료 — B→C→B 정상 순환 영구 차단 소멸(7차 blocker 반례·기능 실행)");
{
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const home = process.env.CODEX_BRIDGE_HOME;
  const rf = path.join(home, "map-readiness.json");
  try { fs.unlinkSync(rf); } catch { /* 초기화 */ }
  ok(CL.writeMapReadinessGuarded("precision", { ok: true, probedAt: "2026-01-01T00:00:00.000Z", fp: "fpB" }, () => "fpB").ok === true, "B 성공 기록");
  ok(CL.claimAutoReprobe("precision:fpB") === true && CL.completeAutoReprobe("precision:fpB") === true, "B 예약·완료(done)");
  ok(CL.claimAutoReprobe("precision:fpB") === false, "done+증명 생존=거부(불필요 재과금 0)");
  ok(CL.writeMapReadinessGuarded("precision", { ok: true, probedAt: "2026-01-02T00:00:00.000Z", fp: "fpC" }, () => "fpC").ok === true, "C 성공 기록(최신 교체)");
  const vB = CL.mapReadinessView({ precisionFpNow: "fpB" }).precision;
  ok(vB.ok === true && vB.restored === true, "B 복귀=이력 복원으로 즉시 준비됨(재점검·재과금 0 — 검증자 반례 3~5단계 소멸)");
  ok(CL.mapReadinessView({ precisionFpNow: "fpC" }).precision.ok === true, "C(최신)도 준비됨");
  ok(CL.mapReadinessView({ precisionFpNow: "fpD" }).precision.ok === false && CL.mapReadinessView({ precisionFpNow: "fpD" }).precision.reason === "config-changed", "미점검 지문 D=config-changed 유지(복원 남용 없음)");
  // 같은 지문의 최신 실패가 이력의 옛 성공을 대체 — 실패를 성공으로 되살리지 않음
  ok(CL.writeMapReadinessGuarded("precision", { ok: false, probedAt: "2026-01-03T00:01:00.000Z", startedAt: "2026-01-03T00:00:00.000Z", fp: "fpB", detail: "x" }, () => "fpB").ok === true, "B 최신 실패 기록(최신 증거 우선)");
  const vB2 = CL.mapReadinessView({ precisionFpNow: "fpB" }).precision;
  // [2단계 묶음 1-나] 성질 칸 없는 실패=일시 거절 → '담당 일시 거절'(준비됨 아님 · 경로로는 고를 수 있음). 옛 성공이 실패를 가리지 않는 성질은 그대로(ok=false)
  ok(vB2.ok === false && vB2.reason === "provider-transient" && vB2.transient === true && vB2.routable === true, "B=담당 일시 거절(이력의 옛 성공이 실패를 가리지 않음 · 경로는 담당 상태가 정함)");
  const vC2 = CL.mapReadinessView({ precisionFpNow: "fpC" }).precision;
  ok(vC2.ok === true && vC2.restored === true, "C 증명은 이력에서 생존(실패 기록이 타 지문 증명을 안 죽임)");
  // 증명 소실(이력 밀림·세대 리셋 재현) — done은 만료 재개(영구 잠금 금지·재점검은 실제 소실 사건 전제라 유계)
  const rd = JSON.parse(fs.readFileSync(rf, "utf8")); delete rd.hist; rd.precision = { ok: true, probedAt: "2026-01-04T00:00:00.000Z", fp: "fpZ" }; fs.writeFileSync(rf, JSON.stringify(rd));
  ok(CL.claimAutoReprobe("precision:fpB") === true, "done인데 증명 소실=만료 재개(사람 클릭 없는 복귀 유지)");
}

console.log("[12] 창 지도 시한부+done 만료 결합 — 증명 축출 후 복귀도 사람 클릭 0(8차 blocker 반례·maybeAutoReprobe 실행)");
{
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
  // 과거에 자동 점검을 '완료'한 지문(fpEv)인데 증명은 소실된 상황(이력 밀림·세대 리셋과 동형)
  ok(CL.claimAutoReprobe("precision:fpEv") === true && CL.completeAutoReprobe("precision:fpEv") === true, "fpEv 예약·완료(done — 증명은 없음)");
  const b = outSrc.indexOf("const autoReprobeTried");
  const e = outSrc.indexOf("\nfunction autoProbeSettlement");
  ok(b > 0 && e > b, "창 지도+판단 함수 추출 가능(컴파일 산출물)");
  const runs = [];
  const mk = new Function("bridgeLib", "probeTargetsFor", "precisionFpNowExt", "selfFpNowExt", "runAutoProbeDetached",
    "let mapProbeBusy=false;\n" + outSrc.slice(b, e) + "\nreturn { maybeAutoReprobe, autoReprobeTried };");
  const envX = mk(() => CL, () => new Set(["precision"]), () => "fpEv", () => null, (ws, need, keys) => { runs.push(keys.join()); });
  const rv = { precision: { ok: false, reason: "config-changed" } };
  // 검증자 반례 구도: 같은 창 지도에 과거 완료 항목이 남아 있음(구현이 무기한이면 여기서 영구 차단)
  envX.autoReprobeTried.set("precision:fpEv", Date.now() + 10 * 60 * 1000);
  envX.maybeAutoReprobe("D:/x", rv);
  ok(runs.length === 0, "항목 유효 기간 내=소음 차단(잠금 무접촉·중복 과금 0)");
  envX.autoReprobeTried.set("precision:fpEv", Date.now() - 1); // 시한 경과 재현
  envX.maybeAutoReprobe("D:/x", rv);
  ok(runs.length === 1 && runs[0] === "precision:fpEv", "시한 경과=전역 장부 재판정 → done+증명 소실=만료 재개·자동 실행(사람 클릭 0 — 8차 반례 소멸)");
  ok(Number(envX.autoReprobeTried.get("precision:fpEv")) > Date.now(), "재실행 후 지도 재기록(다음 10분 소음 차단 복원)");
}

console.log("[13] 일시 거절 정산 뒤 간격=담당 칸(다시 시도 시각·먼저 회복) · 종류 대기 칸 없으면 열쇠 해석 생략(구현 검증 1판 blocker 3 · maybeAutoReprobe 실행)");
{
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const b = outSrc.indexOf("const autoReprobeTried");
  const e = outSrc.indexOf("\nfunction autoProbeSettlement");
  const runs = [];
  let slotWait = true, kindWait = true, keyCalls = 0;
  const kinds = [];
  const fake = Object.assign({}, CL, {
    providerKindWaiting: (kind) => { kinds.push(kind); return kindWait; },
    providerCallGate: (k) => ((k === "codex|slotA" || k === "claude-helper|slotH") && slotWait ? { wait: true, nextTryAt: new Date(Date.now() + 5 * 60000).toISOString() } : { wait: false, state: "ok" }),
    codexProviderKey: () => { keyCalls++; return "codex|slotA"; },
    claimAutoReprobe: () => true,
  });
  const mk = new Function("bridgeLib", "probeTargetsFor", "precisionFpNowExt", "selfFpNowExt", "runAutoProbeDetached", "codexInvForProbe",
    "let mapProbeBusy=false;\n" + outSrc.slice(b, e) + "\nreturn { maybeAutoReprobe, autoReprobeTried, paceTransientReprobe, reprobeSlotOf };");
  const envP = mk(() => fake, () => new Set(["precision"]), () => "fpT", () => "SX", (ws, need, keys) => { runs.push(keys.join()); }, () => ({ file: "codex" }));
  const rvP = { precision: { ok: false, reason: "provider-transient" } };
  // 재점검 실행 직후 = 창 Set 10분 항목이 있는 상태
  envP.autoReprobeTried.set("precision:fpT", Date.now() + 10 * 60000);
  envP.paceTransientReprobe("precision:fpT", { precision: { ok: false, fp: "fpT", failKind: "transient", providerKey: "codex|slotA", write: { ok: true } } }, fake);
  ok(!envP.autoReprobeTried.has("precision:fpT") && envP.reprobeSlotOf.get("precision:fpT") === "codex|slotA", "칸이 대기면 창 10분 항목을 풀고 그 칸을 기억");
  envP.maybeAutoReprobe("D:/x", rvP);
  ok(runs.length === 0, "칸의 다시 시도 시각 전=미룸");
  slotWait = false; // 다시 시도 시각이 지났거나 다른 기능이 먼저 회복시킴
  envP.maybeAutoReprobe("D:/x", rvP);
  ok(runs.length === 1 && runs[0] === "precision:fpT", "칸이 더는 대기가 아니면 바로 재점검(10분을 기다리지 않음)");
  // 종류 대기 칸이 하나도 없으면 열쇠 해석을 하지 않음
  envP.reprobeSlotOf.clear(); envP.autoReprobeTried.clear(); kindWait = false; keyCalls = 0;
  envP.maybeAutoReprobe("D:/x", rvP);
  ok(keyCalls === 0 && kinds.at(-1) === "codex", "그 종류 대기 칸 없음=실행 파일 해석 생략");
  // 종류 대기 칸이 있으면(기억한 칸 없음) 열쇠를 풀어 그 칸을 봄
  kindWait = true; slotWait = true; envP.autoReprobeTried.clear(); const n0 = runs.length;
  envP.maybeAutoReprobe("D:/x", rvP);
  ok(keyCalls === 1 && runs.length === n0, "종류 대기 칸 있음=열쇠 해석 후 그 칸이 대기면 미룸");
  // 칸 기록이 없는 실패(도우미 고르기 시간 초과 등)=창 10분 소음 차단 유지
  envP.autoReprobeTried.set("precision:fpT", Date.now() + 10 * 60000);
  envP.paceTransientReprobe("precision:fpT", { precision: { ok: false, fp: "fpT", failKind: "transient", write: { ok: true } } }, fake);
  ok(envP.autoReprobeTried.has("precision:fpT"), "칸 열쇠 없음=창 10분 항목 유지(빠른 반복 방지)");
  // [구현 검증 2판 blocker] 정산 전에 담당이 회복(칸 ok · 이 점검 시작 뒤 성공)=칸이 간격을 맡음 → 10분 항목 해제 · 바로 재점검
  const st0 = new Date(Date.now() - 60000).toISOString();
  let slotView = { state: "ok", waiting: false, lastOkAt: new Date().toISOString(), lastFailAt: null };
  const fakeR = Object.assign({}, fake, { providerSlotView: () => slotView });
  slotWait = false; envP.reprobeSlotOf.clear(); envP.autoReprobeTried.clear();
  envP.autoReprobeTried.set("precision:fpT", Date.now() + 10 * 60000);
  envP.paceTransientReprobe("precision:fpT", { precision: { ok: false, fp: "fpT", failKind: "transient", providerKey: "codex|slotA", startedAt: st0, write: { ok: true } } }, fakeR);
  ok(!envP.autoReprobeTried.has("precision:fpT") && envP.reprobeSlotOf.get("precision:fpT") === "codex|slotA", "정산 전 회복(이 점검 뒤 성공)=10분 항목 해제");
  const n1 = runs.length; kindWait = false;
  envP.maybeAutoReprobe("D:/x", rvP);
  ok(runs.length === n1 + 1, "다음 상태 계산에서 바로 재점검");
  // 칸에 이 점검 뒤 사건이 없음(칸 기록 유실)=10분 유지
  slotView = { state: "ok", waiting: false, lastOkAt: new Date(Date.now() - 3600000).toISOString(), lastFailAt: new Date(Date.now() - 3600000).toISOString() };
  envP.reprobeSlotOf.clear(); envP.autoReprobeTried.clear();
  envP.autoReprobeTried.set("precision:fpT", Date.now() + 10 * 60000);
  envP.paceTransientReprobe("precision:fpT", { precision: { ok: false, fp: "fpT", failKind: "transient", providerKey: "codex|slotA", startedAt: st0, write: { ok: true } } }, fakeR);
  ok(envP.autoReprobeTried.has("precision:fpT") && !envP.reprobeSlotOf.has("precision:fpT"), "칸에 이 점검 뒤 사건 없음=10분 항목 유지");
  // 점검 시작 시각이 없으면(옛 실행기) 회복 판단 안 함=10분 유지
  slotView = { state: "ok", waiting: false, lastOkAt: new Date().toISOString(), lastFailAt: null };
  envP.paceTransientReprobe("precision:fpT", { precision: { ok: false, fp: "fpT", failKind: "transient", providerKey: "codex|slotA", write: { ok: true } } }, fakeR);
  ok(envP.autoReprobeTried.has("precision:fpT"), "시작 시각 없음=10분 유지");
  envP.autoReprobeTried.clear(); kindWait = true; slotWait = true;
  // 도우미: 칸 열쇠 계산이 무거워 기억한 칸만 봄
  const runsS = [];
  const envS = mk(() => fake, () => new Set(["self"]), () => "fpT", () => "SX", (ws, need, keys) => { runsS.push(keys.join()); }, () => ({ file: "codex" }));
  slotWait = true; kindWait = true;
  envS.autoReprobeTried.set("self:SX", Date.now() + 10 * 60000);
  envS.paceTransientReprobe("self:SX", { self: { ok: false, fp: null, failKind: "transient", providerKey: "claude-helper|slotH", write: { ok: true } } }, fake);
  envS.maybeAutoReprobe("D:/x", { self: { ok: false, reason: "provider-transient" } });
  ok(runsS.length === 0 && kinds.at(-1) === "claude-helper", "도우미: 기억한 칸이 대기면 미룸");
  slotWait = false;
  envS.maybeAutoReprobe("D:/x", { self: { ok: false, reason: "provider-transient" } });
  ok(runsS.length === 1 && runsS[0] === "self:SX", "도우미: 칸이 풀리면 바로 재점검");
}

console.log("[14] 설정 문제 다시 보기(1-나-2) — 설정 문제 실패·도우미 지금 지문 없음은 계기 · 경제형 키 없음은 아님 · 다시 보기 시각 전이면 그 시각까지 창이 잠금을 안 두드림(maybeAutoReprobe 실행)");
{
  const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
  const b = outSrc.indexOf("const autoReprobeTried");
  const e = outSrc.indexOf("\nfunction autoProbeSettlement");
  const runs = [], claims = [];
  let claimRet = true, retryAt = null;
  const fake = Object.assign({}, CL, {
    providerKindWaiting: () => false,
    economyConfigFp: () => null,
    claimAutoReprobe: (key, out) => { claims.push(key); if (retryAt && out) out.retryAt = retryAt; return claimRet; },
  });
  const mk = new Function("bridgeLib", "probeTargetsFor", "precisionFpNowExt", "selfFpNowExt", "runAutoProbeDetached", "codexInvForProbe",
    "let mapProbeBusy=false;\n" + outSrc.slice(b, e) + "\nreturn { maybeAutoReprobe, autoReprobeTried };");
  const envOf = (targets, selfFp) => mk(() => fake, () => new Set(targets), () => "fpC", () => selfFp, (ws, need, keys) => { runs.push(keys.join()); }, () => ({ file: "codex" }));
  const eP = envOf(["precision"], "SX");
  eP.maybeAutoReprobe("D:/x", { precision: { ok: false, reason: "probe-failed" } });
  ok(runs.at(-1) === "precision:fpC", "설정 문제 실패=다시 보기 점검(점검이 띄우기 전 조건을 먼저 봄)");
  const eS = envOf(["self"], null);
  eS.maybeAutoReprobe("D:/x", { self: { ok: false, reason: "config-missing" } });
  ok(runs.at(-1) === "self:null", "도우미 지금 지문 없음(버전 모름)=다시 보기 점검 — 버전을 아는 길이 버전 확인 점검뿐");
  const nR = runs.length;
  const eE = envOf(["economy"], "SX");
  eE.maybeAutoReprobe("D:/x", { economy: { ok: false, reason: "config-missing" } });
  ok(runs.length === nR, "경제형 키 없음(config-missing)은 계기 아님 — 점검할 것이 없음");
  // 다시 보기 시각 전: 예약 함수가 기다림(null)+시각을 알려 주면 창 항목을 그 시각까지 — 그 사이 잠금 접촉 0
  claimRet = null; retryAt = new Date(Date.now() + 8 * 60000).toISOString();
  const eW = envOf(["precision"], "SX");
  eW.maybeAutoReprobe("D:/x", { precision: { ok: false, reason: "probe-failed" } });
  ok(eW.autoReprobeTried.get("precision:fpC") === Date.parse(retryAt), "다시 보기 시각까지 창 항목");
  const nC = claims.length;
  eW.maybeAutoReprobe("D:/x", { precision: { ok: false, reason: "probe-failed" } });
  ok(claims.length === nC && runs.length === nR, "그 시각 전엔 예약 장부 잠금을 두드리지 않음·실행 없음");
  // 시각을 알려 주지 않는 일시 불가(잠금 경합 등)는 종전대로 다음 상태 계산에서 다시
  retryAt = null;
  const eN = envOf(["precision"], "SX");
  eN.maybeAutoReprobe("D:/x", { precision: { ok: false, reason: "probe-failed" } });
  ok(!eN.autoReprobeTried.has("precision:fpC"), "시각 없는 일시 불가=창 항목 없음(다음 상태 계산에서 재시도)");
  // [구현 검증 1판 blocker] 예약 번호가 정산까지 — maybeAutoReprobe 가 받은 번호를 실행부에 넘기고, 실행부는 열쇠별 번호를 고름
  const runsC = [];
  const fakeC = Object.assign({}, fake, { claimAutoReprobe: (key, out) => { if (out) out.claimId = "cid-" + key; return true; } });
  const mkC = new Function("bridgeLib", "probeTargetsFor", "precisionFpNowExt", "selfFpNowExt", "runAutoProbeDetached", "codexInvForProbe",
    "let mapProbeBusy=false;\n" + outSrc.slice(b, e) + "\nreturn { maybeAutoReprobe };");
  mkC(() => fakeC, () => new Set(["self", "precision"]), () => "fpC", () => null, (ws, need, keys, rs, cids) => { runsC.push({ keys, cids }); }, () => ({ file: "codex" }))
    .maybeAutoReprobe("D:/x", { self: { ok: false, reason: "config-missing" }, precision: { ok: false, reason: "probe-failed" } });
  ok(runsC.length === 1 && JSON.stringify(runsC[0].cids) === JSON.stringify(runsC[0].keys.map((k) => "cid-" + k)), "얻은 예약 번호를 열쇠 순서대로 실행부에 넘김");
  const bF = outSrc.indexOf("function claimIdFor("); const eF = outSrc.indexOf("\n}", bF);
  const claimIdFor = new Function(outSrc.slice(bF, eF + 2) + "\nreturn claimIdFor;")();
  ok(claimIdFor(["a", "b"], ["c1", "c2"], "b") === "c2" && claimIdFor(["a"], ["c1"], "z") === undefined && claimIdFor(["a"], undefined, "a") === undefined && claimIdFor(["a"], [""], "a") === undefined, "실행부의 열쇠별 예약 번호 고르기(없으면 번호 확인 없는 옛 호출)");
  ok(ext.includes("for (const key of st.recheck) {") && ext.includes('typeof CLs.markAutoReprobeRecheck === "function" ? CLs.markAutoReprobeRecheck(key, undefined, cidOf(key)) : CLs.completeAutoReprobe && CLs.completeAutoReprobe(key, cidOf(key))') && ext.includes("if (ok9) autoReprobeTried.set(key, Date.now() + (Number(CLs && CLs.AUTO_REPROBE_RECHECK_MS) || AUTO_RETRIED_TTL_MS)); else autoReprobeTried.delete(key);"), "설정 문제 정산=다시 보기 시각을 단 완료(옛 실행부면 종전 완료) · 창 항목도 그 시각까지 · 기록 실패면 회수");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
