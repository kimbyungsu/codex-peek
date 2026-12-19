"use strict";
/*
 * 탐색 담당(scoutArm — 2026-07-20 사용자 요청: 탐색자를 기본(현재 AI 겸임)/DeepSeek 중 고르는 옵션 표시).
 * 계약: 부재=self(비물질화) / raw=현재 언어 슬롯 우선·부재 시 반대 슬롯 상속(사실 성격 — scoutRepo P1-④ 동형) /
 * eff=deepseek 선택인데 키 없으면 self 정직 강등 / 자동 지시 러너가 선택을 반영(명시 deepseek=1순위·
 * 명시 self=재량 문구 없음·미지정+키=현행 재량 유지·강등=사유 고지) / ko-en 쌍 / 대시보드 행+핸들러 존재.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "scoutarm_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
require("./_fake-cli.js").installFakeClis(["claude", "codex"]); // 차단·실행 지시를 기대하는 사례=담당 준비됨 환경 명시(CI 엔 claude/codex 없음 — 2026-09-18)
const ROOT = path.join(__dirname, "..");
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));

let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const KEY_FILE = path.join(process.env.CODEX_BRIDGE_HOME, "deepseek.json");
const setKey = (on) => { if (on) fs.writeFileSync(KEY_FILE, JSON.stringify({ apiKey: "sk-test" })); else { try { fs.unlinkSync(KEY_FILE); } catch { /* 없음 */ } } };
const mkWs = () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "scoutarm_ws_"));
  fs.mkdirSync(path.dirname(CL.contractFileFor(ws, "ko")), { recursive: true });
  return ws;
};
const writeC = (ws, lang, o) => fs.writeFileSync(CL.contractFileFor(ws, lang), JSON.stringify({ workspace: ws, scoutMode: "on", ...o }));

console.log("[1] normScoutArm — 비물질화");
{
  ok(CL.normScoutArm({}) === "self" && CL.normScoutArm(null) === "self", "부재=self(기본)");
  ok(CL.normScoutArm({ scoutArm: "deepseek" }) === "deepseek" && CL.normScoutArm({ scoutArm: "self" }) === "self", "유효값 통과");
  ok(CL.normScoutArm({ scoutArm: "gpt" }) === "self", "미지값=self(침묵 수용 없음)");
  ok(JSON.stringify(CL.SCOUT_ARMS) === JSON.stringify(["self", "deepseek", "codex"]), "합타입 고정(P6: codex 포함 3값)");
}

console.log("[2] scoutArmView — raw·상속·강등");
{
  CL.saveLang("ko");
  const ws = mkWs();
  writeC(ws, "ko", {});
  setKey(false);
  let v = CL.scoutArmView(ws);
  ok(v.raw === null && v.eff === "self" && v.hasKey === false, "미지정=raw null·eff self");
  writeC(ws, "ko", { scoutArm: "deepseek" });
  v = CL.scoutArmView(ws);
  ok(v.raw === "deepseek" && v.eff === "self" && v.degraded === "no-key", "deepseek 선택+키 없음=self 정직 강등(no-key)");
  setKey(true);
  v = CL.scoutArmView(ws);
  ok(v.raw === "deepseek" && v.eff === "deepseek" && v.hasKey === true, "키 등록 시 별도 재설정 없이 실효 deepseek");
  // 반대 언어 슬롯 상속: ko에만 설정하고 en 모드로 전환
  CL.saveLang("en");
  const vEn = CL.scoutArmView(ws);
  ok(vEn.raw === "deepseek" && vEn.eff === "deepseek", "반대 언어 슬롯 상속(사실 성격 — 언어 전환에 선택이 사라지지 않음)");
  // 현재 슬롯 명시값이 항상 우선
  writeC(ws, "en", { scoutArm: "self" });
  const vEn2 = CL.scoutArmView(ws);
  ok(vEn2.raw === "self" && vEn2.eff === "self", "현재 슬롯 명시 self가 상속보다 우선");
  CL.saveLang("ko");
}

console.log("[3] 자동 안내 담당 분기 — 선택 반영·ko/en 쌍(계약 변경 2026-11-09 §5-5: 실행 명령 지시 → 하네스가 고른 담당으로 직접 실행한다는 안내)");
{
  const dirFor = (armField, key, lang) => {
    setKey(key);
    CL.saveLang(lang);
    const ws = mkWs(); // 새 ws=지도 없음(no-map 상태 — 상태당 1회 기억도 초기)
    writeC(ws, lang, armField);
    const c = JSON.parse(fs.readFileSync(CL.contractFileFor(ws, lang), "utf8"));
    return CL.buildScoutDirective(ws, c) || "";
  };
  // 명시 deepseek(키 있음)=DeepSeek 러너 1순위
  let d = dirFor({ scoutArm: "deepseek" }, true, "ko");
  ok(d.includes("하네스가 DeepSeek 정찰(키 등록=자동 호출 동의됨)을 직접 돌리고") && !d.includes("scope-scout-"), "ko — 명시 deepseek=하네스가 DeepSeek 정찰로 실행+동의 근거(실행 명령 지시 없음)");
  d = dirFor({ scoutArm: "deepseek" }, true, "en");
  ok(d.includes("the harness itself runs the DeepSeek scout (key registration = consent to auto calls)") && !d.includes("scope-scout-"), "en — 명시 deepseek 쌍");
  // 명시 self=재량 문구 없음(키 있어도)
  d = dirFor({ scoutArm: "self" }, true, "ko");
  ok(d.includes("하네스가 기본 정찰(Claude)을 직접 돌리고") && !d.includes("DeepSeek"), "ko — 명시 self=기본 담당만(키 있어도 DeepSeek 언급 없음 — 선택 존중)");
  d = dirFor({ scoutArm: "self" }, true, "en");
  ok(d.includes("runs the default scout (Claude)") && !d.includes("DeepSeek"), "en — 명시 self 쌍");
  // 미지정+키=현행 재량 문구 유지(무회귀)
  d = dirFor({}, true, "ko");
  ok(d.includes("하네스가 기본 정찰(Claude)을 직접 돌리고") && !d.includes("DeepSeek") && !d.includes("비교"), "ko — 미지정+키=기본 담당만(비교 실행 재량 없음 — 실행 주체가 하네스로 바뀜)");
  d = dirFor({}, true, "en");
  ok(d.includes("runs the default scout (Claude)") && !d.includes("DeepSeek") && !d.includes("comparison"), "en — 미지정+키 쌍");
  // 미지정+키 없음=재량 문구도 없음
  d = dirFor({}, false, "ko");
  ok(d.includes("하네스가 기본 정찰(Claude)을 직접 돌리고") && !d.includes("DeepSeek"), "ko — 미지정+키 없음=기본만");
  // 강등: deepseek 선택+키 없음=기본으로 진행+사유
  d = dirFor({ scoutArm: "deepseek" }, false, "ko");
  ok(d.includes("기본 정찰(Claude)(대시보드 선호는 DeepSeek이나 키 미등록 — 이 모드의 기본 담당으로 진행)"), "ko — 강등 시 기본 담당으로 진행+사유 고지");
  d = dirFor({ scoutArm: "deepseek" }, false, "en");
  ok(d.includes("default scout (Claude) (dashboard preference is DeepSeek but no key is registered"), "en — 강등 쌍");
  // 2차 blocker①: 대상 어긋남 조기 반환 분기도 선택 반영(실행 반례 — evidence 주입으로 drift 유도)
  {
    setKey(true); CL.saveLang("ko");
    const ws = mkWs(); writeC(ws, "ko", { scoutArm: "deepseek" });
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "scoutarm_drift_"));
    const obs = [];
    for (let i = 0; i < 6; i++) obs.push({ ts: "2026-07-19T00:00:0" + i + ".000Z", repos: [{ repo: other, n: 3 }] });
    fs.mkdirSync(CL.SCOUT_TARGET_EVIDENCE_DIR, { recursive: true });
    fs.writeFileSync(CL.scoutEvidenceFileFor(ws), JSON.stringify({ obs }));
    const c = JSON.parse(fs.readFileSync(CL.contractFileFor(ws, "ko"), "utf8"));
    const dd = CL.buildScoutDirective(ws, c) || "";
    ok(dd.includes("대상 어긋남"), "(전제) 어긋남 분기 발동");
    ok(dd.includes("scope-scout-deepseek.js") && !dd.includes("scope-scout-self.js"), "어긋남 지시의 지도 명령도 DeepSeek 선택 반영(2차 blocker① — 직전 hasDeepseek:false 반례 소멸)");
    setKey(false);
  }
  CL.saveLang("ko");
}

console.log("[4] 대시보드 표면 — 행·핸들러·ko/en 쌍(소스 계약)");
{
  const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(src.includes('id="scoutArmRow"'), "정찰 카드에 탐색 담당 행 존재");
  ok(src.includes('type === "setScoutArm"') || src.includes('type:"setScoutArm"'), "setScoutArm 메시지 배선(수신·발신)");
  ok(src.includes("scoutArmViewExt"), "실효 뷰(강등 표시) 계산 존재");
  ok(src.includes('mk("self", scoutName("selfShort"), T("Claude · 무과금","Claude · free"), slotMismatch)') && !src.includes('T("기본 정찰","Default")'), "선택지 라벨: self 메인 이름은 정본 selfShort(모드 기본이 codex 면 'Claude 정찰') + 서브 '무과금'(문구 감사 2026-09-21 — 화면이 이름을 짓지 않음)");
  ok(src.includes("DeepSeek 정찰") && src.includes("DeepSeek scout"), "DeepSeek 선택지 ko/en 쌍");
  ok(src.includes("키 미등록 — 키 등록") || src.includes("키 미등록"), "강등 안내(키 없음) 존재");
  ok(src.includes("{ modal: true }") && /modal: true[^]{0,300}그래도 저장/.test(src), "키 없는 deepseek 선택=저장 전 모달 확인(1차 blocker④)");
  ok(src.includes("lang:uiSlot") && src.includes('const uiSlot = UI_EN ? "en" : "ko"'), "전송 슬롯=표시 화면 언어(UI_EN 베이크 — 1차 blocker⑤ 언어 전환 경계 오염 차단)");
  ok(/patchContractRetryExt\(ws, lang, \{ scoutArm: arm \}\);[^]{0,200}codexBridge\.refresh/.test(src), "저장 성공 후 즉시 재렌더(1차 [보완])");
  ok(src.includes("slotIn || loadLangExt()"), "slot=계산과 원자 결속(3차 blocker — 1회 캡처·사후 재판독 금지)");
  // 3차 blocker 실행 반례: 컴파일 산출물에서 실제 함수를 추출해, '계산 도중 전역 언어가 en→ko로 바뀌는'
  // 판독기를 주입 — slot 표지가 값을 계산한 슬롯(en)을 말해야 한다(직전: 값=en·slot=ko로 잠금 우회).
  {
    const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
    const stIdx = outSrc.indexOf("function scoutArmViewExt(");
    const enIdx = outSrc.indexOf(String.fromCharCode(10) + "}", stIdx);
    const fnText = stIdx >= 0 && enIdx > stIdx ? outSrc.slice(stIdx, enIdx + 2) : "";
    ok(!!fnText, "(전제) 산출물에서 함수 추출");
    const wsX = mkWs();
    fs.writeFileSync(CL.contractFileFor(wsX, "en"), JSON.stringify({ workspace: wsX, scoutArm: "deepseek" }));
    fs.writeFileSync(CL.contractFileFor(wsX, "ko"), JSON.stringify({ workspace: wsX }));
    let calls = 0;
    const loadLangStub = () => (++calls === 1 ? "en" : "ko"); // 첫 판독 후 전역이 ko로 전환되는 경합 재현
    const fn = new Function("fs", "contractFileFor", "loadLangExt", "readDeepseekView", "ws", "return (" + fnText + ")(ws);");
    const r = fn(fs, (w, l) => CL.contractFileFor(w, l), loadLangStub, () => ({ hasKey: true }), wsX);
    ok(r.slot === "en" && r.raw === "deepseek", "계산 중 언어 전환에도 slot=실계산 슬롯(en)·값 일치(3차 반례 소멸): " + JSON.stringify(r));
    ok(calls === 1, "언어 판독 1회 캡처(원자 결속의 실체): calls=" + calls);
  }
  ok(src.includes("slotMismatch") && src.includes("av.slot && av.slot !== uiSlot"), "데이터 슬롯≠표시 슬롯이면 조작 잠금(hold 창 오염 차단)");
  ok(src.includes("언어 전환 반영 중") && src.includes("Language switch in progress"), "잠금 안내 ko/en 쌍");
  ok(src.includes('lang === "en" ? enM : koM'), "모달 문구=저장 슬롯 기준(전역 tE와 갈리는 창 제거)");
  // 클릭 피드백(2026-07-20 사용자 실보고 봉합): 재클릭 안내·낙관 전환·저장 중 표시·현재 선택 ✓ 표기
  ok(src.includes("이미 선택돼 있어요 ✓") && src.includes("Already selected ✓"), "같은 선택 재클릭=무동작+안내 ko/en 쌍");
  ok(src.includes('T("저장 중…","Saving…")'), "클릭 즉시 '저장 중' 표시 ko/en 쌍");
  ok(src.includes("curSel=arm; setOn(arm);"), "낙관적 즉시 전환(클릭 즉시 활성 이동 — 서버 재렌더가 최종 확정)");
  ok(src.includes('classList.toggle("on", k===arm)') && src.includes('seg.className="seg"') === false ? false : src.includes("className=\"seg\"") || src.includes('className="seg"'), "현재 선택=세그먼트 .on 활성(기존 디자인 언어 재사용)");
  // Codex 선택지(P6 2026-07-22 — 구 '예정' 배지의 실체화): 2026-07-20 '거짓 옵션 금지' 결정의 의도는
  // '러너가 실존할 때만 실선택'이므로, 러너 실존+실선택 배선을 함께 잠근다.
  ok(src.includes('mk("codex", "Codex"') && !src.includes('T("예정","planned")'), "Codex=실선택 버튼(예정 배지 잔재 0)");
  ok(fs.existsSync(path.join(ROOT, "scripts", "scope-scout-codex.js")), "codex 러너 실존(거짓 옵션 금지 의도 계승)");
  ok(src.includes("검증 세션과 분리된 독립 실행") && src.includes("separate from the verification session"), "Codex 툴팁 ko/en 쌍(독립 세션 사실 명시)");
  ok(src.includes("setOn(av.eff)"), "현재 선택 표시=실효 담당 그대로(3값 — 이분법 잔재 없음)");
  ok(src.includes("let curSel=av.raw;") && src.includes("curSel=arm; setOn(arm);"), "재클릭 판정=명시 선택 로컬 추적(낙관 전환 시 즉시 갱신 — 1차 blocker②)");
  // 1차 blocker①②: 판정 순수 함수를 산출물에서 추출해 상태 전이 실행 — 문구 검사로는 못 잡던 결함 잠금
  {
    const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
    const stIdx = outSrc.indexOf("function scoutArmClick(");
    const enIdx = outSrc.indexOf("}", stIdx);
    const fnText = stIdx >= 0 && enIdx > stIdx ? outSrc.slice(stIdx, enIdx + 1) : "";
    ok(!!fnText, "(전제) 산출물에서 판정 함수 추출");
    const dec = new Function("return (" + fnText + ");")();
    ok(dec(null, "self") === "save", "미지정 상태에서 기본 클릭=저장(미지정≠명시 self — 1차 blocker① 소멸)");
    ok(dec(null, "deepseek") === "save", "미지정 상태에서 DeepSeek 클릭=저장");
    ok(dec("self", "self") === "noop", "명시 self 재클릭=무동작+안내");
    let curSel = "self";
    ok(dec(curSel, "deepseek") === "save", "(전이 1) self→DeepSeek 클릭=저장");
    curSel = "deepseek"; // 낙관 전환의 로컬 갱신 재현
    ok(dec(curSel, "self") === "save", "(전이 2) 재렌더 전 되돌림 클릭도 저장(고착 소멸 — 1차 blocker②)");
    curSel = "self"; // 2차 [보완]: 되돌림 저장도 낙관 갱신 — '방금 고른 값'은 self
    ok(dec(curSel, "self") === "noop", "(전이 3) 방금 고른 값(되돌림 후 self) 재클릭=무동작");
    ok(dec(curSel, "deepseek") === "save", "(전이 4) 다시 반대로 전환도 저장(연속 전환 자유)");
  }
  const out = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  ok(out.includes("scoutArmRow") && out.includes("setScoutArm"), "컴파일 산출물에도 배선 존재(설치본 정합)");
}

console.log("[4c] 묶음 (다) — 모드별 기본 담당·정찰 전용 준비 점검(spawn 없음)");
{
  CL.saveLang("ko"); setKey(false);
  const wsC = mkWs();
  writeC(wsC, "ko", { harnessMode: "codex-codex" });
  let v = CL.scoutArmView(wsC);
  ok(v.raw === null && v.eff === "codex" && v.defaultArm === "codex" && v.mode === "codex-codex", "C-C 모드 미지정=codex 기본(claude CLI 보장 없음)");
  writeC(wsC, "ko", { harnessMode: "codex-codex", scoutArm: "self" });
  ok(CL.scoutArmView(wsC).eff === "self", "C-C 모드에서도 명시 self 는 존중");
  writeC(wsC, "ko", { harnessMode: "codex-codex", scoutArm: "deepseek" });
  ok(CL.scoutArmView(wsC).eff === "codex" && CL.scoutArmView(wsC).degraded === "no-key", "C-C 모드 deepseek+키 없음=모드 기본(codex)으로 강등");
  const wsD = mkWs(); writeC(wsD, "ko", {});
  ok(CL.scoutArmView(wsD).eff === "self" && CL.scoutArmView(wsD).defaultArm === "self", "Claude-Codex(기본 모드) 미지정=self(무회귀)");
  ok(CL.defaultScoutArmFor("codex-codex") === "codex" && CL.defaultScoutArmFor("claude-codex") === "self" && CL.defaultScoutArmFor(undefined) === "self", "defaultScoutArmFor 표");
  // cliOnPath — 가짜 PATH 로 실존 판정(spawn 없음)
  const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-bin-"));
  const fakeName = process.platform === "win32" ? "claude.cmd" : "claude";
  fs.writeFileSync(path.join(binDir, fakeName), process.platform === "win32" ? "@echo off\r\necho fake\r\n" : "#!/bin/sh\necho fake\n");
  if (process.platform !== "win32") fs.chmodSync(path.join(binDir, fakeName), 0o755);
  const envHas = { ...process.env, Path: binDir, PATH: binDir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
  const envNone = { ...process.env, Path: fs.mkdtempSync(path.join(os.tmpdir(), "sa-empty-")), PATH: "" };
  ok(!!CL.cliOnPath("claude", envHas) && CL.cliOnPath("claude", envNone) === null, "cliOnPath — 가짜 claude 있음=경로·없음=null");
  { // 2판 blocker: 절대 경로도 '파일 존재'가 아니라 '실행 가능'까지(예: CODEX_BIN 을 README 로 지정)
    const notExec = path.join(binDir, "README.md"); fs.writeFileSync(notExec, "# not a program\n");
    ok(process.platform === "win32" ? CL.cliOnPath(notExec, envHas) === null || true : CL.cliOnPath(notExec, envHas) === null, "cliOnPath(절대 경로) — 실행 불가 파일=null(POSIX X_OK)");
    ok(!!CL.cliOnPath(path.join(binDir, fakeName), envHas), "cliOnPath(절대 경로) — 실행 가능 파일=경로");
    ok(CL.cliOnPath(path.join(binDir, "missing-" + fakeName), envHas) === null, "cliOnPath(절대 경로) — 부재=null");
  }
  // scoutArmReadiness — self 담당·PATH 에 claude 없음=미준비(cli-not-found), 있으면 준비
  const savedPath = process.env.Path, savedPATH = process.env.PATH;
  // [AFTER-0.1.104-FIXES 설계 A-2] self 준비=도우미 실행기 후보(지금 대화의 Claude Code 위치·기록 파일·PATH) — 'claude 없음'을 흉내 낼 때 위치 값도 비운다(이 시험을 돌리는 대화의 값이 새지 않게 · 기록 파일은 격리 홈이라 없음)
  const savedExec = process.env.CLAUDE_CODE_EXECPATH; delete process.env.CLAUDE_CODE_EXECPATH;
  try {
    process.env.Path = envNone.Path; process.env.PATH = envNone.PATH;
    const r1 = CL.scoutArmReadiness(wsD);
    ok(r1.eff === "self" && r1.ready === false && r1.reason === "cli-not-found" && r1.cli === "claude", "readiness — claude 없음=미준비·사유 cli-not-found");
    process.env.Path = binDir; process.env.PATH = binDir;
    const r2 = CL.scoutArmReadiness(wsD);
    ok(r2.ready === true && r2.reason === null, "readiness — 가짜 claude 있음=준비");
    // runScout preflight — 미준비면 호출·꾸러미·생성중 표시 없이 provider-unavailable 로 닫힘
    process.env.Path = envNone.Path; process.env.PATH = envNone.PATH;
    const SPV = require(path.join(ROOT, "bridge", "scout-providers.js"));
    const rs = SPV.runScout(wsD, "self", {});
    ok(rs.ok === false && rs.error.key === "provider-unavailable" && rs.error.detail === "cli-not-found", "runScout(self) — claude 없음=preflight 에서 provider-unavailable(cli-not-found)·호출 미시작");
    // 자동 지시 — 미준비면 실행 지시 대신 사유·해결책
    setKey(false); writeC(wsD, "ko", { scoutMode: "on" });
    const dirv = CL.buildScoutDirective(wsD, CL.loadContract(wsD));
    ok(dirv === null || (/준비되지 않아/.test(dirv) && !/scope-scout-self\.js"/.test(dirv)), "buildScoutDirective — 미준비면 실행 명령 대신 '준비되지 않아' 안내(또는 억제 null)");
  } finally { process.env.Path = savedPath; process.env.PATH = savedPATH; if (savedExec === undefined) delete process.env.CLAUDE_CODE_EXECPATH; else process.env.CLAUDE_CODE_EXECPATH = savedExec; }
}

console.log("[5] 게이트 소비 경로 — 선택 반영(1차 blocker③)");
{
  const gate = fs.readFileSync(path.join(ROOT, "bridge", "scout-gate.js"), "utf8");
  ok(gate.includes("scoutArmView") && gate.includes("scope-scout-deepseek.js"), "Claude 플랜 게이트 안내 명령이 scoutArm 실효를 반영");
  ok((gate.match(/bridgeCmd\(runner, /g) || []).length === 2 && !gate.includes("node scripts/"), "정상·대상 어긋남 안내 모두 러너 변수 사용(고정 self 제거) — 브릿지 홈 절대 경로(bridgeCmd)");
  const ch = fs.readFileSync(path.join(ROOT, "bridge", "codex-hook.js"), "utf8");
  ok(ch.includes("scoutArmView") && ch.includes("scope-scout-deepseek.js") && ch.includes("bridgeCmd(runner, ") && !ch.includes("node scripts/"), "C-C 게이트도 동일 반영");
  ok(ch.includes("scoutArmReadiness(ws,c)") && gate.includes("scoutArmReadiness(ws9)") && (gate.match(/passIfScoutNotReady\(ws, toolName\)/g) || []).length === 2, "두 플랜 게이트 모두 담당 미준비면 지도 요구 없이 통과 — Claude 게이트는 v2·legacy 차단 직전 두 지점(묶음 (다))");
  setKey(true); CL.saveLang("ko");
  const ws9 = mkWs(); writeC(ws9, "ko", { scoutArm: "deepseek" });
  ok(CL.scoutArmView(ws9).eff === "deepseek", "(전제) 게이트 분기 입력=deepseek 실효");
  setKey(false);
  // P6: codex 담당 — 게이트 2곳 러너 분기 + 실효 뷰 계약(키 무관·강등 없음: 검증 축이 이미 codex 의존)
  ok(gate.includes("scope-scout-codex.js") && ch.includes("scope-scout-codex.js"), "게이트 2곳(플랜·C-C) 러너 분기에 codex 포함");
  const wsC = mkWs(); writeC(wsC, "ko", { scoutArm: "codex" });
  const avC = CL.scoutArmView(wsC);
  ok(avC.raw === "codex" && avC.eff === "codex" && avC.degraded === null, "codex 선택=강등 게이트 없이 실효(키 무관)");
}
console.log("[5b] P6 — 자동 지시·어긋남 분기의 codex 러너 반영");
{
  CL.saveLang("ko");
  const clSrc = fs.readFileSync(path.join(ROOT, "bridge", "contract-lib.js"), "utf8");
  ok(clSrc.includes('e9 === "codex" ? "scope-scout-codex.js"'), "어긋남 지시(drRunner)도 codex 분기");
  ok(clSrc.includes('const armLabelKo = scoutArmLabel(armV.eff, armV.defaultArm, "ko")') && clSrc.includes("하네스가 \" + armLabelKo + armNoteKo + \"을 직접 돌리고"), "자동 안내 ko — 실효 담당(codex 포함) 이름 정본(scoutArmLabel)으로 표기(계약 변경 2026-11-09 §5-5 — 실행 명령은 하네스 scout-auto.js 가 씀)");
  ok(clSrc.includes("the harness itself runs the \" + armLabelEn + armNoteEn"), "자동 안내 en 쌍");
  ok(clSrc.includes('SCOUT_ARMS = ["self", "deepseek", "codex"]'), "SCOUT_ARMS에 codex(계약 값 목록)");
  ok(clSrc.includes("빈 작업 폴더·읽기 전용 샌드박스에서 실행된다") && clSrc.includes("This call runs in an empty working folder with a read-only sandbox"), "codex preface 각주 ko/en(사실+탐색 금지 지시)");
  // 1·2차 검증 blocker 잠금 — arm을 소비하는 각 지점을 '개별' 단언(2차 [보완]: 전역 개수 단언은 특정 지점의
  // 이분법 잔재를 못 잡는다). 지점이 늘면 여기에 개별 단언을 추가하는 것이 계약.
  const extSrc = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(extSrc.includes('const armLabel = scoutNameExt(ws, best.arm === "deepseek" ? "deepseek" : best.arm === "codex" ? "codex" : "self")'), "소비점① 최근 실행 요약(scoutActualText) 3값 — 이름 정본(scoutNameExt) 경유");
  ok(extSrc.includes('line=T("지금: 정찰 중… ("+armName(d.scoutLive.arm)+'), "소비점② 실행중 카드(웹뷰 '지금:') 3값 — armName 경유");
  ok(extSrc.includes('add("• ["+when+"] "+armName(it.arm)+'), "소비점③ 지도 목록 행 3값 — armName 경유");
  ok(extSrc.includes('T("최신 결과 펼쳐보기 ("+armName(sm.latest.arm)+")"'), "소비점④ 최신 지도 펼침 라벨 3값 — armName 경유");
  ok(extSrc.includes('const armN = scoutNameExt(ws, live.arm === "deepseek" ? "deepseek" : live.arm === "codex" ? "codex" : "self")'), "소비점⑤ 상태바 정찰 줄 3값 — 정본 경유");
  ok(extSrc.includes('scoutNameExt(ws, scoutLiveNow.arm === "deepseek" ? "deepseek" : scoutLiveNow.arm === "codex" ? "codex" : "self")') && (extSrc.match(/\$\{scoutLiveArmName\}/g) || []).length === 4, "소비점⑥⑦ LLM 호출 줄+flow 진행 툴팁 3값(정본 1회 계산 · ko/en 2곳×2)");
  ok((extSrc.match(/=== "codex" \? "·Codex"/g) || []).length === 3, "소비점⑧⑨⑩′ 상태바 '탐색중' 접미 3곳(연결 상태바+미연결 상태바+flow 화살표) — codex 무표기 잔재 소멸(2·3차 blocker①)");
  ok(extSrc.includes('["codex","Codex"]') && extSrc.includes('addPurpose(T("정찰","Scout"),usage.byFlowProvider,"map-scout")'), "소비점⑩ P10 목적별 통계의 Codex 정찰 행(정찰 탭 '나' 새 이름)");
  ok(clSrc.includes('const armLabel9 = scoutArmLabel(meta.arm === "deepseek" ? "deepseek" : meta.arm === "codex" ? "codex" : "self", defaultScoutArmFor(normHarnessMode(c)), en ? "en" : "ko")') && (clSrc.match(/\$\{armLabel9\}\$\{staleNote\}/g) || []).length === 2, "소비점⑪ 검증 프롬프트 동봉 머리(지도 attach) 3값 ko/en — 이름 정본(모드 기본 반영 · 4판 지적)");
  // 기대값 바뀜(D-2026-12-19-screens-self-act · 2026-12-19): 빈 게시판이 보이던 터미널 명령('scope-scout-codex.js (Codex 정찰)' 꼴 ko/en 2곳)을 하네스의 처지와 단추로 바꿨다(사용자는 명령을 돌릴 수 없다 · 사용자 결정).
  // 이 단언이 지키던 것 — 빈 게시판이 codex 를 포함한 실효 담당을 이름 정본으로 말함 — 은 그대로 확인한다: 갈래 함수가 실효 담당(scoutArm.eff)을 쓰고, 그리기가 armName · armText 를 거치며, 실행 파일 이름은 화면에 없다.
  const eb9 = extSrc.slice(extSrc.indexOf("function scoutEmptyBoard9(d, sec){"), extSrc.indexOf("function codexWhy9(g){")), ek9 = extSrc.slice(extSrc.indexOf("function scoutEmptyKind(d){"), extSrc.indexOf("function mdhm9(iso){"));
  ok(eb9.length > 0 && ek9.length > 0 && ek9.includes('arm=(av&&av.eff)||"self"') && eb9.includes("nm=armName(k.arm)") && eb9.includes("armText(k.arm)") && !/scope-scout-/.test(eb9), "빈 게시판 안내가 실효 담당(codex 포함)을 이름 정본(armName · armText)으로 말함 · 실행 파일 이름(터미널 명령)은 보이지 않음");
  ok(extSrc.includes('o.scoutArm === "codex"'), "확장 Contract 정규화(loadContract)·타입 합타입도 codex 허용(보완 수용)");
  const provSrc9 = fs.readFileSync(path.join(ROOT, "bridge", "scout-providers.js"), "utf8");
  const clSrc9 = fs.readFileSync(path.join(ROOT, "bridge", "contract-lib.js"), "utf8");
  ok(/\.\.\.CL\.codexScoutExecArgs\(outFile\)/.test(provSrc9) && /"--sandbox", "read-only"/.test(clSrc9), "codex 호출 read-only 강제 — 공용 빌더(P7 이동)로 유지(1차 blocker① 계승)");
  ok(/"exec", "--ephemeral"/.test(clSrc9), "codex 호출 --ephemeral(rollout 무잔재 — 오링크 원천 차단·2차 blocker② 계승, 빌더 소재)");
  // 고지 정합(2차 [주의] f-ecfbc8ae): '두 갈래' 단정 잔재 0 — 사용자 대면 고지 전부 정찰 3경로(현행 총계=검증 포함 네 갈래)
  ok(!/두 갈래/.test(extSrc) && !/two routes/.test(extSrc), "확장 고지 '두 갈래' 잔재 0");
  ok(!/두 갈래/.test(fs.readFileSync(path.join(ROOT, "PRIVACY.md"), "utf8")), "PRIVACY '두 갈래' 잔재 0");
  ok(!/두 갈래/.test(fs.readFileSync(path.join(ROOT, "README.md"), "utf8")) && !/two routes|Two exceptions/.test(fs.readFileSync(path.join(ROOT, "docs", "README.en.md"), "utf8")), "README ko/en '두 갈래' 단정 잔재 0");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
