/*
 * P7 — readiness probe 실행기(구현검증 2차 blocker④: 확장 핸들러에 갇혀 있으면 테스트가 실행 못 함 →
 * vscode 무관 순수 계층으로 추출. 확장은 실행 해석(inv)·어댑터 힌트·env만 주입하고 모달/알림만 담당).
 * 계약(정본 'P7 상세 설계' v4): 실행 직전 지문 캡처→실행→잠금 안 재확인 기록(guarded — 성공 레코드만 지문
 * 검사·실패 레코드는 상태 기록 자체가 목적). 비용: economy=capability(브릿지가 usage 기록)·precision=
 * codex-probe(여기서 문자수 기록)·self=무과금.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const crypto = require("crypto");
const CL = require(path.join(__dirname, "contract-lib.js"));

function recordReadiness(provider, callId, charsIn, charsOut) {
  try { CL.appendScoutUsage({ schema: "scout-usage-v2", ts: new Date().toISOString(), callId, scope: "global", repoKey: null, flow: "readiness", provider, model: null, tokenIn: null, tokenOut: null, charsIn, charsOut, runId: null, jobKey: null, jobRunId: null }); } catch { /* 비차단 */ }
}

// [도우미 판 따라가기 · 2026-10-17] self 점검이 실행할 Claude — 호출자가 명령을 넘기면(시험의 가짜 CLI) 종전대로 그 이름을 PATH 에서 해석.
// 넘기지 않으면 실제 자기 보강(enrich-providers → claude-helper)과 같은 공통 고르기(덮어쓰기 > 지금 대화 위치 > 확장이 기록한 위치 > PATH ·
// 기능 확인)로 고른 실행 파일. 종전엔 PATH 의 'claude' 를 직접 실행해, 준비 표시가 실제 보강과 다른(명령줄에 남은 옛) 판을 근거로 삼았다
// (2026-10-17 실측: 보강은 2.1.x 를 쓰는데 준비 기록은 '2.0.22'). 고르기 실패=실행하지 않고 그 이유를 실패 사유로(보강과 같은 이름).
// 도우미 실행기를 읽지 못하는 옛 부분 배포면 종전 PATH 경로.
function selfTarget(o) {
  const env = o.env || process.env;
  const viaPath = (cmd, pre, sh) => ({ target: CL.resolveExecutableForSpawn(cmd, env), args: [...(pre || []), "--version"], shell: sh !== undefined ? sh : process.platform === "win32", env, why: "cli-not-found" });
  if (o.claudeCmd) return viaPath(o.claudeCmd, o.claudeArgs, o.shell); // claudeArgs=테스트 주입 프리픽스(가짜 CLI 스크립트 실행용)
  let CH = null; try { CH = require(path.join(__dirname, "claude-helper.js")); } catch { CH = null; }
  if (!CH || typeof CH.resolveClaudeHelperSync !== "function") return viaPath("claude");
  let rz = null;
  try { rz = CH.resolveClaudeHelperSync(env, Date.now() + 45000); } catch (e) { rz = { ok: false, key: "call-failed", detail: String((e && e.message) || e) }; }
  if (!rz || !rz.ok || !rz.inv) {
    const key = rz && rz.key ? String(rz.key) : "cli-missing";
    return { target: null, args: [], shell: false, env, why: (key === "cli-missing" ? "cli-not-found" : key) + (rz && rz.detail ? ": " + String(rz.detail).slice(0, 80) : "") };
  }
  const e2 = CH.helperEnv(env); if (rz.inv.node) e2.ELECTRON_RUN_AS_NODE = "1"; // 스크립트 진입점은 node 로(확장 호스트=Electron)
  return { target: rz.inv.file, args: [...(rz.inv.args || []), "--version"], shell: !!rz.inv.viaShell, env: e2, why: "" };
}

// self — claude --version+어댑터 지문 결속. 반환 ver=null이면 호출자는 버전 캐시를 null로 리셋
// (2차 blocker②: 실패 후 이전 캐시가 살아 있으면 view 재대조가 옛 성공을 '준비됨'으로 되살린다).
// [2단계 묶음 1-나 · 구현 검증 1판 blocker 1] 단 rec.failKind "transient"(버전 확인이 잠깐 실패)면 호출자는 캐시를 둔다 — 옛 성공 부활은
// 준비 판정이 막는다(지문 없는 실패는 복원 근거 아님 · 직전 성공 지문 이력에 일시 거절 표식). 지우면 '설정 없음'으로 보이고 재점검 열쇠가 바뀐다.
function probeSelf(opts) {
  const o = opts || {};
  const startedAt = new Date().toISOString(); // 늦은-패자 규칙 입력(4차 [주의] — 실행 전 캡처)
  const t = selfTarget(o);
  const callId = t.target ? crypto.randomUUID() : null;
  const rv = t.target
    ? spawnSync(t.target, t.args, { encoding: "utf8", timeout: 20000, windowsHide: true, shell: t.shell, env: t.env })
    : { error: new Error(t.why || "cli-not-found"), status: null, stdout: "", stderr: "", pid: null };
  if (Number.isSafeInteger(rv.pid) && rv.pid > 0) recordReadiness("claude", callId, 0, String(rv.stdout || "").length);
  const ver = !rv.error && rv.status === 0 ? String(rv.stdout || "").trim().slice(0, 60) : null;
  const fp = ver ? CL.selfExecFp(ver, o.adapterHint) : null;
  const okS = !!ver && fp !== null;
  // [2단계 묶음 1-가] 담당 상태 한 곳 — 버전 확인은 띄우기만 확인하므로 '설정 문제'만 풀고(evidence launch) '일시 거절'은 풀지 못한다.
  // 실행 파일을 못 고른 경우는 그 까닭이 설정 문제(명령줄 없음·너무 오래됨·셸 경유뿐)일 때만 남긴다 — 기능 확인 시간 초과·취소는 하네스 쪽 사정(구현 검증 2회차 blocker).
  let pkS = null; // [1-나 · 구현 검증 1판 blocker 3] 이 점검이 기록한 담당 칸 열쇠 — 자동 재점검이 그 칸의 다시 시도 시각으로 간격을 잡는다
  try {
    const env9 = o.env || process.env;
    const launched9 = Number.isSafeInteger(rv.pid) && rv.pid > 0;
    if (t.target) { pkS = CL.claudeHelperProviderKey({ file: t.target, args: (t.args || []).slice(0, -1) }, env9); CL.recordProviderCall(pkS, "readiness", { ok: !!ver, evidence: "launch", launched: launched9, spawnErrorCode: rv.error && rv.error.code, detail: (rv.error && (rv.error.code || rv.error.message)) || `exit=${rv.status}`, startedAt }); }
    else if (selfWhyIsConfig(t.why)) { pkS = CL.claudeHelperProviderKey(null, env9); CL.recordProviderCall(pkS, "readiness", { ok: false, launched: false, cliMissing: true, detail: t.why || "cli-not-found", startedAt }); }
  } catch { /* 기록 실패=점검 결과 무영향 */ }
  // [2단계 묶음 1-나 · 3-2] 실패 성질 — 실행 파일을 못 고름(설정 까닭)·띄우기 자체 실패·어댑터 없음=설정 문제, 그 밖(비정상 종료·시간 초과·기능 확인 시간 초과 등)=일시 거절
  const fkS = okS ? undefined : !t.target ? (selfWhyIsConfig(t.why) ? "config" : "transient") : !ver ? CL.classifyProviderFailure({ launched: Number.isSafeInteger(rv.pid) && rv.pid > 0, spawnErrorCode: rv.error && rv.error.code }) : "config";
  const rec = { ok: okS, probedAt: new Date().toISOString(), startedAt, fp, cliVer: ver || "", detail: okS ? "" : !ver ? ((rv.error && rv.error.message) || `exit=${rv.status}`) : "adapter-missing", ...(fkS ? { failKind: fkS } : {}) };
  const w = CL.writeMapReadinessGuarded("self", rec, () => CL.selfExecFp(ver, o.adapterHint));
  return { rec, write: w, ver, providerKey: typeof pkS === "string" ? pkS : null };
}
// economy — 브릿지 capability 명령을 node로 실행(호출자가 nodeBin·env 주입 — 확장은 Electron이라
// ELECTRON_RUN_AS_NODE=1을 env에 실어야 한다: 2차 blocker③). 성공=exit 0 '그리고' stdout capability-ok
// (출력 미확인이면 엉뚱한 프로세스의 exit 0이 typed 증명으로 위조될 수 있음 — 2차 blocker③ 후단).
function probeEconomy(opts) {
  const o = opts || {};
  // 스냅샷 결속(재검증 blocker② 일반화): 지문 계산과 자식(capability)이 '같은 설정 원문'을 쓰도록
  // 파일을 1회만 읽어 env로 전달 — 실행 도중 다른 창이 deepseek.json을 바꿔도(A→B→A 포함) 기록된
  // 지문은 실제로 점검한 설정과 항상 같다. env DEEPSEEK_API_KEY 우선순위는 자식에서도 동일하게 유지.
  const snapE = CL.readEconomySnapshot();
  const fpE = CL.economyConfigFpFrom(snapE);
  if (fpE === null) return { skipped: true, reason: "not-configured" };
  const startedAt = new Date().toISOString();
  const rc = spawnSync(o.nodeBin || process.execPath, [path.join(o.bridgeDir || __dirname, "deepseek-bridge.js"), "capability"], { encoding: "utf8", timeout: 150000, windowsHide: true, env: { ...(o.env || process.env), [CL.DS_SNAPSHOT_ENV]: snapE.raw === null ? "" : String(snapE.raw) } });
  const okE = !rc.error && rc.status === 0 && /capability-ok/.test(String(rc.stdout || ""));
  // [2단계 묶음 1-가] 담당 상태 한 곳 — 점검도 실제 호출이라 성공=담당 회복 · 실패=일시 거절(키 없음은 위에서 건너뜀 — 경제형을 안 쓰는 사람에게 설정 문제 칸을 만들지 않음)
  let pkE = null; // [1-나 · 구현 검증 1판 blocker 3] 기록한 담당 칸 열쇠(자동 재점검 간격 재료)
  try { const ek9 = CL.economyProviderKey(snapE); pkE = ek9.key; CL.recordProviderCall(ek9.key, "readiness", { ok: okE, launched: true, configMissing: !!ek9.keyMissing, detail: String(rc.stderr || rc.stdout || ((rc.error && (rc.error.code || rc.error.message)) || "")).trim().slice(-200), startedAt, secrets: ek9.secrets }); } catch { /* 기록 실패=점검 결과 무영향 */ }
  const fkE = okE ? undefined : CL.classifyProviderFailure({ launched: Number.isSafeInteger(rc.pid) && rc.pid > 0, spawnErrorCode: rc.error && rc.error.code }); // [1-나 · 3-2] 키는 있음(위에서 확인) — 띄우기 자체 실패만 설정 문제
  const rec = { ok: okE, probedAt: new Date().toISOString(), startedAt, fp: fpE, detail: okE ? "" : String(rc.stdout || rc.stderr || ((rc.error && rc.error.message) || "")).trim().slice(-160), ...(fkE ? { failKind: fkE } : {}) };
  const w = CL.writeMapReadinessGuarded("economy", rec, () => CL.economyConfigFp());
  return { rec, write: w, providerKey: typeof pkE === "string" ? pkE : null };
}
// precision — 실제 정찰과 동일 조립(공용 빌더)·빈 임시 cwd·소형 프롬프트. 비용은 codex-probe로 문자수 기록.
function probePrecision(opts) {
  const o = opts || {};
  const inv = o.inv;
  // 스냅샷 결속(재검증 blocker②): 지문과 실행 인자를 같은 판독에서 도출 — 실행 직전 다른 창이
  // scout-codex.json을 B로 바꿔도 실제 실행은 스냅샷(A) 인자이므로 'A 지문에 B 실행 성공' 오결속이 없다.
  const snapP = CL.readPrecisionConfigSnapshot();
  const fpP = CL.precisionExecFpFrom(inv, snapP);
  const startedAt = new Date().toISOString();
  const tmpC = fs.mkdtempSync(path.join(os.tmpdir(), "map-probe-"));
  const outF = path.join(tmpC, "probe-out.txt");
  let okP = false, detP = "", inLen = 0, outLen = 0, callId = null, launched = false, errCode = "";
  try {
    const probeIn = o.prompt || "아무 도구도 쓰지 말고 'ready'라고만 답하라.";
    inLen = probeIn.length;
    const target = inv && CL.resolveExecutableForSpawn(inv.file, o.env || process.env);
    callId = target ? crypto.randomUUID() : null;
    const rp = target
      ? spawnSync(target, [...(inv.args || []), ...CL.codexScoutExecArgsFromSnapshot(snapP, outF)], { input: probeIn, cwd: tmpC, encoding: "utf8", timeout: o.timeoutMs || 120000, windowsHide: true, shell: !!inv.shell, stdio: ["pipe", "ignore", "pipe"], env: CL.codexScoutExecEnv(o.env || process.env, "probe") })
      : { error: new Error("cli-not-found"), status: null, stdout: "", stderr: "", pid: null };
    launched = Number.isSafeInteger(rp.pid) && rp.pid > 0;
    errCode = target && rp.error && rp.error.code ? String(rp.error.code) : ""; // 실행 전 실패(권한 없음 등)의 종류 — 담당 상태 분류 재료
    let outTxt = ""; try { outTxt = fs.readFileSync(outF, "utf8").trim(); } catch { /* 실패 판정 */ }
    outLen = outTxt.length;
    okP = !rp.error && rp.status === 0 && !!outTxt;
    detP = okP ? "" : ((rp.error && rp.error.message) || `exit=${rp.status}`) + " " + String(rp.stderr || "").slice(-160);
  } finally { try { fs.rmSync(tmpC, { recursive: true, force: true }); } catch { /* 무해 */ } }
  if (callId && launched) recordReadiness("codex", callId, inLen, outLen);
  // [2단계 묶음 1-가] 담당 상태 한 곳 — 정밀형 점검은 실제 Codex 호출(성공=담당 회복 · 실행 파일 없음=설정 문제 · 그 밖 실패=일시 거절)
  let pkP = null; // [1-나 · 구현 검증 1판 blocker 3] 기록한 담당 칸 열쇠(자동 재점검 간격 재료)
  try { if (inv) { pkP = CL.codexProviderKey(inv, null, o.env || process.env); } if (pkP) CL.recordProviderCall(pkP, "readiness", { ok: okP, launched, cliMissing: !callId, spawnErrorCode: errCode, detail: callId ? detP : "cli-not-found", startedAt }); } catch { /* 기록 실패=점검 결과 무영향 */ }
  const fkP = okP ? undefined : CL.classifyProviderFailure({ launched, spawnErrorCode: errCode, cliMissing: !callId }); // [1-나 · 3-2] 담당 상태 기록과 같은 분류
  const rec = { ok: okP, probedAt: new Date().toISOString(), startedAt, fp: fpP, detail: detP, ...(fkP ? { failKind: fkP } : {}) };
  const w = CL.writeMapReadinessGuarded("precision", rec, () => CL.precisionExecFp(inv));
  return { rec, write: w, providerKey: typeof pkP === "string" ? pkP : null };
}

// [2단계 묶음 1-가] 버전 확인 점검이 실행 파일을 못 고른 까닭이 '설정 문제'인가(명령줄 없음·너무 오래됨·셸 경유뿐) — 그 밖(기능 확인 시간 초과·취소)은 하네스 쪽 사정
function selfWhyIsConfig(why) { return /^(cli-not-found|claude-too-old|claude-shell-only)\b/.test(String(why || "")); }

module.exports = { probeSelf, probeEconomy, probePrecision, selfTarget, selfWhyIsConfig };
