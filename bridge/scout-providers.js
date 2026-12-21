/*
 * P5 — 탐색 provider 공통 인터페이스(2026-07-22). 정본 SCOUT-TRACK.md는 레포 밖 로컬 문서라 HANDOFF 요지 기준:
 * "runScout→typed ScoutResult·self typed adapter[1-26]·deepseek probe[1-8]" + 1-26 부기(기본 정찰=Claude
 * 무과금·scoutArm은 '러너 선호' 한정 — P7 provider mode와 통합 금지·'키 없으면 강등' 규칙 P7 재사용 금지).
 *
 * 계약:
 * - 러너 2종(scope-scout-self/deepseek)의 공통 파이프라인(수집→렌더→호출→비용 장부→게시판 보관→관측 장부→
 *   지도 반환)을 여기로 추출 — 러너는 얇은 껍데기가 되고, P6(Codex Scout)은 어댑터 하나로 꽂힌다.
 - ScoutResult(형식화 — 아래 @typedef가 정본): 성공/실패 합타입. error.key ∈ not-git | provider-unavailable |
 *   call-failed (열거 — 러너·후속 소비층의 분기 재료. '빈 지도'는 provider별 기존 의미 보존: self=call-failed로
 *   invoke가 보고·deepseek=빈 stdout도 그대로 진행이 구 러너 동작이라 공통층이 새 실패를 신설하지 않는다).
 * - probe(가벼운 도달성 점검 — 지도 요청 아님): self=Claude CLI 존재 확인 / deepseek=bridge ping(키 없으면
 *   정직한 실패 반환 — 게이트 아님) / codex=codex --version(브릿지 resolveCodex 해석 재사용 — P6에서 실체화).
 * - 동작 보존: 기존 러너의 stdout(지도 본문)·stderr(보관/usage 알림)·exit 의미·장부 기록은 러너 껍데기가
 *   ScoutResult로부터 동일하게 재구성한다(바이트 수준 메시지 보존이 테스트 대상).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { collectPackage } = require("./scope-package.js");
const { saveMap, markLive, clearLive } = require("./scout-store.js");
const CL = require(path.join(__dirname, "contract-lib.js"));
const CH = require(path.join(__dirname, "claude-helper.js")); // [AFTER-0.1.104-FIXES 설계 A-2] self 팔=Claude 도우미 실행기(지금 쓰는 Claude Code·안전 모드·도구 0·기록 안 남김)
const { renderPackageMarkdown } = require(path.join(__dirname, "scope-package-core.js"));

/**
 * typed ScoutResult — 판별 합타입(discriminant: ok). scripts/ 계층은 tsc 대상이 아니므로(레포 구조 계약)
 * 형식의 실효 강제는 ①이 JSDoc 정본 ②runScout의 런타임 경계(어댑터 예외·오형식을 전부 ScoutFailure로
 * 정규화 — 반쪽 형태·프로세스 예외로 이탈 금지) ③tests/scout-providers.test.js의 경계 실행 단언, 세 겹이다.
 *
 * @typedef {Object} ScoutSuccess
 * @property {true} ok
 * @property {string} provider - "self" | "deepseek" | (P6) "codex"
 * @property {string} map - 지도 본문(트림 — 빈 문자열 허용: 구 deepseek 러너 동작 보존)
 * @property {{in:number,out:number,model:(string|null)}|null} usage - 토큰 실측(없거나 오형식이면 null — 정직 강등)
 * @property {number} pkgChars - 전송 꾸러미 문자수(preface 포함 — 구 러너와 동일 산식)
 * @property {number} mapChars - 수신 문자수(deepseek=비트림 원문 길이 — 구 러너 보존)
 * @property {string} savedNote - 게시판 보관 md 경로("" = 실패, saveErr 참조)
 * @property {string} saveErr - 보관 실패 사유(성공 시 "")
 * @property {""|"ok"|"failed"} ledgerNote - 관측 장부 ⑥ 적재 결과(""=제안 없음·"failed"=append 실패 — 실제 반환값 기반)
 * @property {string} stderrPass - provider가 통과 전달한 stderr(딥시크 usage/안내 — 러너가 그대로 재출력)
 * @property {string|null} rawStdout - 비트림 원문(딥시크 — 최종 stdout 바이트 보존용)
 *
 * @typedef {Object} ScoutFailure
 * @property {false} ok
 * @property {string} provider
 * @property {{key:("not-git"|"provider-unavailable"|"call-failed"),detail:string,timedOut?:boolean}} error - timedOut=담당이 일을 시작했지만 시간 상한에 닿음(실행기가 화면의 까닭을 '시간 초과'로 가른다)
 * @property {string} [stderrPass]
 *
 * @typedef {ScoutSuccess|ScoutFailure} ScoutResult
 *
 * @typedef {Object} ScoutProvider - 어댑터 계약(P6 Codex가 이 형태로 꽂힌다)
 * @property {string} id
 * @property {boolean} billed
 * @property {boolean} [handlesOutFile] - --out을 어댑터가 직접 처리(deepseek=브릿지 위임)
 * @property {() => boolean} available
 * @property {() => {ok:boolean,key?:string,detail?:string}} probe - 가벼운 도달성 점검(지도 요청 아님)
 * @property {(inp:{preface:string,md:string,lang:string,repo:string,outFile:(string|null)}) => ({ok:true,map:string,usage?:({in:number,out:number,model?:(string|null)}|null),stderrPass?:string,rawStdout?:string}|{ok:false,key?:("provider-unavailable"|"call-failed"),detail?:string,timedOut?:boolean,stderrPass?:string})} invoke - 실패 key는 열거 한정(그 외는 runScout가 call-failed로 정규화·detail은 문자열화)
 */

// 자기 팔(1-26): 사용자의 Claude Code 기본 모델 1회 호출 — 추가 과금 없음. 꾸러미'만' 근거(도구 전면 차단 —
// DeepSeek 팔과 같은 입력 조건: 공정성 계약 D2).
const SELF_DENY = CH.SELF_DENY; // [설계 A-2] 도구 차단 목록 정본=claude-helper(옛 방식 인자에서 씀)

/** @type {Record<string, ScoutProvider>} */
const PROVIDERS = {
  self: {
    id: "self",
    billed: false, // 1-26: 무과금(구독 Claude 재사용)
    available: () => true,
    preflight: () => (CH.candidateList(process.env).length ? { ok: true } : { ok: false, detail: "cli-not-found" }), // [묶음 (다)] spawn 없이 실존만 · [설계 A-2] 후보=지금 대화의 Claude Code·기록 파일·PATH
    probe: () => { // [설계 A-2] 도우미 실행기와 같은 고르기 — 판·방식(새/옛)을 보고 · 최소 격리도 못 갖추면 준비 안 됨
      const rz = CH.resolveClaudeHelperSync(process.env, Date.now() + 45000);
      if (!rz.ok) return { ok: false, key: "cli-missing", detail: rz.key === "claude-too-old" ? "claude-too-old " + String(rz.detail || "") : String(rz.detail || rz.key) };
      return { ok: true, detail: (rz.version || "?") + " (" + rz.tier + ")" };
    },
    invoke: ({ preface, md, onCallStart, onCallStarted }) => {
      // [설계 A-2] 도우미 실행기 동기 형태 — 지금 쓰는 Claude Code·안전 모드(사용자 지침·훅·MCP 끔)·도구 0·실행 기록 안 남김·빈 임시 폴더 ·
      // 옛 판뿐이면 최소 격리(MCP 끔·사용자 설정 안 읽음)일 때만 · 정찰 보고서(글)는 그대로 받는다(틀 없음 · 판독 무변경).
      const r = CH.runClaudeHelperSync({ prompt: preface + md, timeoutMs: 8 * 60 * 1000, env: process.env, flow: "scout",
        beforeSpawn: () => { if (typeof onCallStart === "function") onCallStart(); },
        afterSpawn: () => { if (typeof onCallStarted === "function") onCallStarted(); } });
      // [A-2 · A4] 옛 방식·너무 오래됨 경보 — 세션 앵커로 확인된 프로젝트에만(anchoredClaudeWs — 작업 폴더 폴백 없음 · 구현 검증 A-2 확인 판 ab-1). 확인 불가면 건너뜀.
      try { const ws9 = CL.anchoredClaudeWs(); if (ws9) CH.reportHelperTier(ws9, r); } catch { /* 경보 실패=호출 결과 무영향 */ }
      const helper = { runner: r.runner, ok: !!r.ok, key: r.ok ? "" : String(r.key || ""), started: !!r.started }; // runScout 가 호출 번호로 실행 방식 기록(A5)
      if (!r.ok) return { ok: false, key: "call-failed", detail: (r.key === "claude-too-old" || r.key === "cli-missing" || r.key === "claude-shell-only" || r.key === "refused" ? r.key + " " : "") + String(r.detail || ""), timedOut: r.key === "call-failed" && /^timeout\b/.test(String(r.detail || "")), charsOut: 0, helper }; // 'timeout …' 은 도우미 실행기가 시간 상한에 닿았을 때 스스로 적는 말
      // usage=null 유지(결과 봉투의 토큰 수는 아직 읽지 않음 — §6-12 후속)
      return { ok: true, map: String(r.output).trim(), usage: null, stderrPass: "", helper };
    },
  },
  deepseek: {
    id: "deepseek",
    billed: true,
    handlesOutFile: true, // --out은 브릿지가 직접 씀(구 러너 계약 보존 — 공통층 이중 쓰기 금지)
    available: () => true, // 키 유무는 probe/invoke가 정직 보고(게이트 아님 — 1-26 부기: '키 없으면 강등' 규칙의 P7 재사용 금지)
    probe: () => {
      const bridge = path.join(__dirname, "deepseek-bridge.js");
      const r = spawnSync(process.execPath, [bridge, "ping"], { encoding: "utf8", timeout: 45000, windowsHide: true });
      return r.error || r.status !== 0 ? { ok: false, key: "probe-failed", detail: ((r.error && r.error.message) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200) } : { ok: true, detail: String(r.stdout || r.stderr || "").trim().slice(0, 80) };
    },
    invoke: ({ md, outFile, repo }) => {
      const bridge = path.join(__dirname, "deepseek-bridge.js"); // repo 정본 직접 실행(설치본 드리프트 회피 — 기존 계약)
      const args = [bridge, "map"];
      if (outFile) args.push("--out", outFile);
      const usageContext = JSON.stringify({ repoKey: CL.repoKeyForStats(repo), flow: "map-scout", runId: null, jobKey: null, jobRunId: null });
      // [2단계 묶음 1-가] 담당 상태 한 곳 — 설정 1회 판독으로 칸 열쇠와 자식 설정을 함께(같은 계정) · 키 없음=설정 문제 · 실패 문장의 키 값은 가림
      const ek9 = CL.economyCallContext(process.env); const startedAt9 = new Date().toISOString();
      const r = spawnSync(process.execPath, args, { input: md, encoding: "utf8", timeout: 5 * 60 * 1000, windowsHide: true, env: { ...ek9.env, CODEX_BRIDGE_USAGE_CONTEXT: usageContext } });
      const stderrPass = String(r.stderr || ""); // usage/오류 안내 통과 전달(키 원문은 브릿지가 애초에 안 찍음)
      CL.recordProviderCall(ek9.key, "scout", { ok: !r.error && r.status === 0, launched: true, configMissing: !!(ek9.keyMissing || ek9.unreadable), detail: ((r.error && (r.error.code || r.error.message)) || `exit=${r.status}`) + " " + stderrPass.slice(-200), startedAt: startedAt9, secrets: ek9.secrets });
      if (!r.error && r.status === 0) { try { CL.noteReadinessFromCall("economy", ek9.fp, () => CL.economyConfigFp(), "scout", startedAt9); } catch { /* 증거 기록 실패=정찰 결과 무영향 */ } } // [1-나-2] 실제 호출 성공=준비 증거(같은 지문 최신 실패일 때만)
      if (r.error || r.status !== 0) return { ok: false, key: "call-failed", detail: (r.error && r.error.message) || `exit=${r.status}`, timedOut: !!(r.error && r.error.code === "ETIMEDOUT"), stderrPass };
      const um = stderrPass.match(/\[usage\] in=(\d+) out=(\d+)(?: \((.+?)\))?/);
      return { ok: true, map: String(r.stdout || "").trim(), usage: um ? { in: Number(um[1]), out: Number(um[2]), model: um[3] || null } : null, stderrPass, rawStdout: String(r.stdout || "") };
    },
  },
  // Codex 정찰(P6 2026-07-22 — 구 '예정' 소켓의 실체): 검증 세션과 분리된 독립 codex exec 1회.
  // 실행 해석은 브릿지 정본 resolveCodex 재사용(CODEX_BIN→codex-bin.txt 핀→PATH — 중복 구현 금지).
  codex: {
    id: "codex",
    billed: true, // Codex 플랜 사용량 소모(토큰 단가 청구형은 아님 — 정직 표기. 검증 축과 같은 계정을 쓴다)
    available: () => true, // 검증 축이 이미 codex 실행파일에 의존 — 별도 가용성 게이트 없음(실패=정직 보고)
    preflight: () => { // [묶음 (다)] 실행 파일 실존만(spawn 없음)
      let inv; try { inv = require(path.join(__dirname, "codex-bridge.js")).resolveCodex(); } catch { return { ok: false, detail: "bridge-load" }; }
      const f = inv && inv.file ? String(inv.file) : "codex";
      if (CL.cliOnPath(f, process.env)) return { ok: true };
      CL.recordProviderCall(CL.codexProviderKey(inv), "scout", { ok: false, launched: false, cliMissing: true, detail: "cli-not-found" }); // [2단계 묶음 1-가] 설정 문제(실행 파일 없음)
      return { ok: false, detail: "cli-not-found" }; // 절대 경로도 파일+실행 가능 검사(2판 blocker)
    },
    probe: () => {
      let inv;
      try { inv = require(path.join(__dirname, "codex-bridge.js")).resolveCodex(); }
      catch (e) { return { ok: false, key: "probe-failed", detail: "bridge-load: " + ((e && e.message) || "") }; }
      const target = CL.resolveExecutableForSpawn(inv.file, process.env);
      if (!target) return { ok: false, key: "probe-failed", detail: "cli-not-found" };
      const r = spawnSync(target, [...inv.args, "--version"], { encoding: "utf8", timeout: 30000, windowsHide: true, shell: !!inv.shell });
      return r.error || r.status !== 0 ? { ok: false, key: "probe-failed", detail: (r.error && r.error.message) || `exit=${r.status}` } : { ok: true, detail: String(r.stdout || "").trim().slice(0, 60) };
    },
    invoke: ({ preface, md, onCallStart, onCallStarted }) => {
      // 독립 세션 계약: resume이 아닌 새 codex exec 1회 + cwd=빈 임시 폴더 —
      // ①꾸러미'만' 근거(빈 폴더로 저장소 탐색 억제 — 단 read-only 샌드박스는 절대경로 '읽기'를 물리
      //   차단하진 못한다: 정직 한계, preface의 codex 각주(탐색 금지 지시)로 보강. 통신은 read-only가 차단)
      // ②검증 세션 오링크 방지의 정본은 --ephemeral(rollout 무잔재 — 아래 인자 주석)·cwd=임시 폴더는 부차 방어.
      let inv;
      try { inv = require(path.join(__dirname, "codex-bridge.js")).resolveCodex(); }
      catch (e) { return { ok: false, key: "call-failed", detail: "bridge-load: " + ((e && e.message) || "") }; }
      const target = CL.resolveExecutableForSpawn(inv.file, process.env);
      const pk9 = CL.codexProviderKey(inv); // [2단계 묶음 1-가] 담당 상태 한 곳
      if (!target) { CL.recordProviderCall(pk9, "scout", { ok: false, launched: false, cliMissing: true, detail: "cli-not-found" }); return { ok: false, key: "call-failed", detail: "cli-not-found" }; }
      const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "scout-codex-"));
      const outFile = path.join(tmpCwd, "map-out.txt");
      const startedAt9 = new Date().toISOString();
      try {
        // 인자 조립=공용 빌더 CL.codexScoutExecArgs (P7 — 준비 점검(probe)과 실제 정찰이 같은 조립을 쓰는
        // 계약: 설계검증 2차 blocker '준비 오판' 차단). 내용은 종전과 동일:
        // --sandbox read-only 강제(P6 1차 blocker① — preface 사실 문장과 실행 일치)·--ephemeral(P6 2차
        // blocker② — rollout 무잔재로 검증 세션 오링크 원천 차단·구버전 codex면 실패=정직 보고)·
        // 정찰 전용 두뇌 설정 -c 오버라이드(P6b — scoutCodexArgs, 빈 값=codex 기본).
        if (typeof onCallStart === "function") onCallStart();
        const r = spawnSync(target, [...inv.args, ...CL.codexScoutExecArgs(outFile)], {
          input: preface + md,
          cwd: tmpCwd,
          env: CL.codexScoutExecEnv(process.env, "scout"), // 도구 실행 표식 — 훅의 세션 출처 판정이 ephemeral을 unknown으로 차단하는 경로 봉합
          stdio: ["pipe", "ignore", "pipe"],
          encoding: "utf8",
          timeout: 8 * 60 * 1000, // self 팔과 동일 상한
          windowsHide: true,
          shell: !!inv.shell,
          maxBuffer: 1024 * 1024 * 64,
        });
        if (Number.isSafeInteger(r.pid) && r.pid > 0 && typeof onCallStarted === "function") onCallStarted();
        let map = "";
        try { map = fs.readFileSync(outFile, "utf8").trim(); } catch { /* 아래 실패 판정으로 */ }
        const ok9 = !r.error && r.status === 0 && !!map;
        CL.recordProviderCall(pk9, "scout", { ok: ok9, launched: Number.isSafeInteger(r.pid) && r.pid > 0, spawnErrorCode: r.error && r.error.code, detail: ((r.error && (r.error.code || r.error.message)) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200), startedAt: startedAt9 });
        if (!ok9) return { ok: false, key: "call-failed", detail: ((r.error && r.error.message) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-300), timedOut: !!(r.error && r.error.code === "ETIMEDOUT"), charsOut: map.length };
        // codex exec은 토큰 실측을 안 내놓는다 → usage null(정직 — self 팔과 동일 규약·문자수만 장부에)
        return { ok: true, map, usage: null, stderrPass: "" };
      } finally { try { fs.rmSync(tmpCwd, { recursive: true, force: true }); } catch { /* 임시 잔재 — 무해 */ } }
    },
  },
};

// 공통 파이프라인 — 러너 2종의 본체. providerId 외 주입(deps)은 테스트 전용(실 AI 호출 없이 조립 검증).
/**
 * @param {string} repo - 정찰 대상 레포 경로
 * @param {string} providerId - PROVIDERS 키("self"|"deepseek"|"codex") 또는 테스트 주입 키
 * @param {{outFile?:(string|null),_providers?:Record<string,ScoutProvider>}} [opts]
 * @returns {ScoutResult}
 */
function runScout(repo, providerId, opts) {
  const o = opts || {};
  const P = (o._providers || PROVIDERS)[providerId];
  if (!P) return { ok: false, provider: providerId, error: { key: "provider-unavailable", detail: "unknown" } };
  // 런타임 경계(검증 1차 blocker①): 어댑터의 available/probe/invoke가 던지거나 오형식을 내도 전부
  // ScoutFailure로 정규화한다 — 반쪽 형태로 파이프라인 진입·프로세스 예외로 이탈 금지(합타입 보장).
  let avail = false;
  try { avail = !!P.available(); } catch { avail = false; }
  if (!avail) {
    let det = "";
    try { det = String(((P.probe() || {}).detail) || ""); } catch { det = "probe-threw"; }
    return { ok: false, provider: providerId, error: { key: "provider-unavailable", detail: det } };
  }
  if (typeof P.preflight === "function") { // [묶음 (다)] 실행 파일 부재=호출을 시작하지 않고 준비 실패로 닫는다(꾸러미 수집·생성중 표시·장부 기록 없음)
    let pf = null; try { pf = P.preflight(); } catch { pf = { ok: false, detail: "preflight-threw" }; }
    if (!pf || pf.ok !== true) return { ok: false, provider: providerId, error: { key: "provider-unavailable", detail: String((pf && pf.detail) || "cli-not-found") } };
  }
  const pkg = collectPackage(repo);
  if (!pkg) return { ok: false, provider: providerId, error: { key: "not-git", detail: "" } };
  // [§13-9] 꾸러미를 모은 직후 — 실행기가 기계 후보 목록을 작업 기록에 먼저 남겨, 정찰이 시간 초과·끊김으로 끝나도 대신 전달에 쓴다(실패해도 실행은 그대로)
  if (typeof o.onPackage === "function") { try { o.onPackage(pkg); } catch { /* 기록 실패=대신 전달이 그 자리에서 다시 모음 */ } }
  const lang = CL.loadLang(); // 지도 '원문' 언어 — 전역 언어(§6-8 후속(c) 계약 유지)
  // 신선도 기준선은 수집기가 seed 확정 직후 캡처한 것을 '전달만'(러너 재조사 금지 — Codex 반례 2026-07-10 계약 유지)
  const baseline = pkg.meta && typeof pkg.meta.basisTs === "string"
    ? { basisTs: pkg.meta.basisTs, ...(Array.isArray(pkg.meta.seedMissing) ? { seedMissing: pkg.meta.seedMissing } : {}), ...(pkg.meta.seedHashes && typeof pkg.meta.seedHashes === "object" ? { seedHashes: pkg.meta.seedHashes } : {}), ...(pkg.meta.nonGitFiles && typeof pkg.meta.nonGitFiles === "object" ? { nonGitFiles: pkg.meta.nonGitFiles } : {}) }
    : {};
  const md = renderPackageMarkdown(pkg, lang);
  const preface = providerId === "self" || providerId === "codex" ? CL.buildScoutPreface(providerId, lang) + "\n\n" : ""; // deepseek preface는 브릿지 buildMapRequest가 같은 슬롯에서 읽음(기존 계약) · codex는 CLI 팔이라 self와 같은 자리에서 주입(P6)
  markLive(repo, providerId); // 상태바 '지도 생성중…' — 호출 동안만
  let call, callId = null, callStarted = false;
  const onCallStart = () => { if (!callId) callId = require("crypto").randomUUID(); };
  const onCallStarted = () => { callStarted = true; };
  try { call = P.invoke({ preface, md, lang, repo, outFile: o.outFile || null, onCallStart, onCallStarted }); }
  catch (e) { call = { ok: false, key: "call-failed", detail: "invoke-threw: " + ((e && e.message) || String(e)) }; } // 경계 정규화(예외→ScoutFailure)
  finally { clearLive(repo); }
  // Claude/Codex CLI를 실제로 시작한 호출은 성공·실패·빈 출력과 무관하게 정확히 한 줄 기록한다.
  // DeepSeek는 자식 브릿지의 실제 API 경계가 repair까지 호출별로 기록하므로 여기서 중복 기록하지 않는다.
  if (callId && callStarted && (providerId === "self" || providerId === "codex")) {
    const u9 = call && call.usage;
    const both9 = u9 && Number.isSafeInteger(u9.in) && u9.in >= 0 && Number.isSafeInteger(u9.out) && u9.out >= 0;
    const out9 = call && typeof call.rawStdout === "string" ? call.rawStdout.length : call && typeof call.map === "string" ? call.map.length : call && Number.isSafeInteger(call.charsOut) ? call.charsOut : 0;
    try { CL.appendScoutUsage({ schema: "scout-usage-v2", ts: new Date().toISOString(), callId, scope: "project", repoKey: CL.repoKeyForStats(repo), flow: "map-scout", provider: providerId === "self" ? "claude" : "codex", model: u9 && typeof u9.model === "string" ? u9.model : null, tokenIn: both9 ? u9.in : null, tokenOut: both9 ? u9.out : null, charsIn: (preface + md).length, charsOut: out9, runId: null, jobKey: null, jobRunId: null }); } catch { /* 비차단 */ }
  }
  // [A-2 · A5] self 담당의 실행 방식·판 — 호출을 시작하지 않은 실패(너무 오래됨 등)도 남긴다(사용량 행이 없을 때는 이 기록만)
  if (providerId === "self" && call && call.helper && typeof call.helper === "object") {
    try { CH.recordHelperRun({ callId: callId || require("crypto").randomUUID(), flow: "map-scout", repoKey: CL.repoKeyForStats(repo), r: { ok: call.helper.ok, key: call.helper.key, started: call.helper.started, runner: call.helper.runner } }); } catch { /* 기록 실패=비차단 */ }
  }
  const sp = call && typeof call.stderrPass === "string" ? call.stderrPass : "";
  if (!call || call.ok !== true) {
    // 실패 결과도 검증(2차 잔여 f-710a3f76): key는 허용 열거로 정규화(미지 키=call-failed)·detail은 문자열화 —
    // 오형식 실패가 ScoutFailure 선언을 깨고 통과하는 경로 차단(합타입 런타임 보장 완결).
    const kRaw = call && typeof call.key === "string" ? call.key : "";
    const key = kRaw === "provider-unavailable" || kRaw === "not-git" || kRaw === "call-failed" ? kRaw : "call-failed";
    const detail = call && typeof call.detail === "string" ? call.detail : call && call.detail != null ? String(call.detail) : "";
    return { ok: false, provider: providerId, error: { key, detail, ...(call && call.timedOut === true ? { timedOut: true } : {}) }, stderrPass: sp };
  }
  // 성공 형태 검증(오형식 어댑터 정규화 — map은 문자열 필수·rawStdout은 주면 문자열): 반쪽 성공으로 진입 금지
  if (typeof call.map !== "string" || (call.rawStdout != null && typeof call.rawStdout !== "string")) {
    return { ok: false, provider: providerId, error: { key: "call-failed", detail: "invalid-adapter-result: " + (typeof call.map !== "string" ? "map" : "rawStdout") }, stderrPass: sp };
  }
  const map = call.map;
  // usage 형태 검증 — in/out이 유한 숫자가 아니면 null로 강등(정직: 오형식을 장부·메타에 싣지 않는다)
  const usage = call.usage && Number.isFinite(call.usage.in) && Number.isFinite(call.usage.out)
    ? { in: call.usage.in, out: call.usage.out, model: typeof call.usage.model === "string" ? call.usage.model : null }
    : null;
  // 추출·문자수는 provider가 원문을 주면 원문 기준(구 deepseek 러너=비트림 r.stdout — 동작 보존), 아니면 트림 지도 기준(self)
  const exSrc = call.rawStdout != null ? call.rawStdout : map;
  // 테스트 주입·구버전 확장점의 미지 provider만 구형 행으로 남긴다. 생산 3종은 위 v2/API 경계를 쓴다.
  if (!callId && !["self", "deepseek", "codex"].includes(providerId)) {
    try { CL.appendScoutUsage({ ts: new Date().toISOString(), workspace: repo, arm: providerId, model: usage ? usage.model : null, usageIn: usage ? usage.in : null, usageOut: usage ? usage.out : null, pkgChars: (preface + md).length, mapChars: exSrc.length }); } catch { /* 무해 */ }
  }
  // --out: 브릿지가 직접 쓰는 팔(deepseek)은 위임 유지, 그 외는 여기서 씀(구 self 러너와 같은 위치·같은 비포획 —
  // 쓰기 실패는 구 러너처럼 그대로 전파되어 러너가 비정상 종료한다. 조용한 삼킴으로 바꾸지 않는다.)
  if (o.outFile && !P.handlesOutFile) fs.writeFileSync(o.outFile, map);
  // 게시판 보관 — 실패는 게시판에만 영향(기존 계약)
  // [§13-7 D-5] 받은 자료 기록과 정찰 판정(기계 후보 목록 경로와 정찰 답 대조) — 지도 메타·작업 기록·정찰 카드·턴 끝 전달의 재료.
  // 판정 모듈이 없거나(부분 배포) 목록이 없으면 판정은 null(카드 줄·요약 없음 — 지금 동작).
  const input = pkg.meta && pkg.meta.input && typeof pkg.meta.input === "object" ? pkg.meta.input : null;
  let judge = null;
  try {
    const listPaths = input && input.machine && Array.isArray(input.machine.paths) ? input.machine.paths : [];
    if (listPaths.length) {
      const SI = require(path.join(__dirname, "scout-input.js"));
      const isFileIn = (rel) => { try { const r = String(rel).replace(/\\/g, "/"); if (!r || /^[\/\\~]|:|(^|\/)\.\.(\/|$)/.test(r)) return false; return fs.statSync(path.join(repo, r)).isFile(); } catch { return false; } };
      judge = SI.judgeMachineList(exSrc, { list: listPaths, seeds: Array.isArray(pkg.seeds) ? pkg.seeds : [], exists: isFileIn });
    }
  } catch { judge = null; }
  // [§13-9] 정찰이 ⑤ 에만 적어 뺀 목록 경로 — 턴 끝 전달의 '기계 후보 상위' 묶음에서 덜어 냄(지도 메타의 judge 에는 수만 남김)
  const listDropped = judge && Array.isArray(judge.droppedPaths) ? judge.droppedPaths.slice() : null;
  if (judge) { const { droppedPaths, ...counts } = judge; judge = counts; }
  let savedNote = "", saveErr = "";
  try {
    const meta = { ...(input ? { input } : {}), ...(judge ? { judge } : {}), ...(usage ? { usageIn: usage.in, usageOut: usage.out, model: usage.model } : {}), ...CL.scoutPromptSignature(lang), highlights: CL.extractMapHighlights(exSrc), mapPatches: CL.extractMapPatches(exSrc), basis: pkg.basisNote || (pkg.historyless ? "" : "git-status"), seedFiles: pkg.seeds, ...baseline, head: (pkg.meta && pkg.meta.head) || "", ...(pkg.meta && pkg.meta.seedRange && typeof pkg.meta.seedRange === "object" ? { seedRange: pkg.meta.seedRange } : {}) }; // [묶음 4 · E8] 씨앗 범위(직전 지도 이후 커밋 포함 여부·폴백 사유)
    savedNote = saveMap(repo, providerId, map, meta);
  } catch (e) { saveErr = (e && e.message) || "save-failed"; }
  // 관측 장부: ⑥(MAP patch) 제안 적재 — 실패가 지도 출력 흐름을 막지 않되(기존 계약), 결과 보고는 실제
  // 반환값 기반(검증 1차 blocker②: appendLedgerEvent는 실패 시 false — 무조건 "ok" 표기 금지).
  let ledgerNote = "";
  try {
    const now = new Date().toISOString();
    let anyFail = false, n = 0;
    for (const t of CL.extractMapPatches(exSrc)) { n++; if (CL.appendLedgerEvent(repo, { ts: now, type: "proposed", sig: CL.ledgerSig(t), text: t, from: providerId + " 지도 " + now }) === false) anyFail = true; }
    ledgerNote = n === 0 ? "" : anyFail ? "failed" : "ok";
  } catch { ledgerNote = "failed"; }
  // [묶음 C §8-4 · C-4] 수집기가 만든 기준(기준 시각·커밋·기준 파일과 지문·변경 내용에 나온 파일)을 결과와 함께 — 정찰 작업 기록에 묶어 받을 때 '그 뒤 손댄 파일'을 센다(실행기는 따로 재지 않음)
  const basis = pkg.meta && typeof pkg.meta.basisTs === "string" && Array.isArray(pkg.meta.diffFiles)
    ? { basisTs: pkg.meta.basisTs, head: String(pkg.meta.head || ""), seeds: Array.isArray(pkg.seeds) ? pkg.seeds.map(String) : [], seedHashes: pkg.meta.seedHashes && typeof pkg.meta.seedHashes === "object" ? pkg.meta.seedHashes : {}, seedMissing: Array.isArray(pkg.meta.seedMissing) ? pkg.meta.seedMissing : [], diffFiles: pkg.meta.diffFiles }
    : null;
  return { ok: true, provider: providerId, map, usage, pkgChars: (preface + md).length, mapChars: exSrc.length, savedNote, saveErr, ledgerNote, stderrPass: sp, rawStdout: call.rawStdout != null ? call.rawStdout : null, basis,
    listPaths: input && input.machine && Array.isArray(input.machine.paths) ? input.machine.paths.slice() : null, listSeeds: Array.isArray(pkg.seeds) ? pkg.seeds.map(String) : null, judge, // [§13-7] 턴 끝 전달의 목록 대조 꼬리표(씨앗은 꼬리표 없음)·판정 요약
    listLines: input && input.machine && Array.isArray(input.machine.lines) ? input.machine.lines.slice() : null, listDropped, // [§13-9] '기계 후보 상위' 묶음 재료
    // [§10 묶음 E] 효과 통계 재료 — 꾸러미를 모은 순간의 이미 아는 상대 파일(없으면 null — '확인 불가')과 받은 자료 요약
    knownPartners: input && Array.isArray(input.knownPartners) ? input.knownPartners.slice() : null, knownTruncated: !!(input && input.knownTruncated),
    inputSummary: input ? { cut: !!input.cut, diffChars: input.diffChars ?? null, sentChars: input.sentChars ?? null } : null };
}

module.exports = { PROVIDERS, runScout, SELF_DENY };
