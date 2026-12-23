#!/usr/bin/env node
// Claude Code Stop 훅: 검증 모드 ON일 때, 이번 턴에 파일을 변경했는데
// Codex 검증(codex-bridge ask)을 안 받았으면 종료를 막고 검증을 강제한다.
// - 검증 모드 OFF → 통과
// - stop_hook_active(이미 한 번 막아 재진입) → 통과(무한루프 방지)
// - 변경 있음 + 브릿지 ask 없음 → block(검증 지시), 그 외 통과
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const crypto = require("crypto");
const { transcriptTailLines, loadContract, BRIDGE, BRIDGE_DIR, atomicWrite, appendIntegrityEvent, supersedeIntegrity, writePhase, maybeCleanupState, loadLang, verifyTimeoutMin, claudeCampaignAnchor, verifyCampaignProgress, finishCampaign, settleReverified, readResidual, addResidual, removeResidualItems, residualPending, judgeRequiredPending, effectiveRuleCheck, ruleCheckSame, ruleCheckRecord, ruleCheckVerdict, ruleCheckInstruction, appendRuleCheckRow, readClaudeAnchorFile, writeClaudeAnchorRuleCheck } = require("./contract-lib.js");
const { capHandoffInstruction, capHandoffContext, lastAssistantText, stopCloseoutCheck } = require("./verify-cap-handoff.js");
try { maybeCleanupState(); } catch { /* 오래된 상태파일 정리는 best-effort — 검증 흐름 방해 금지 */ } // 매 턴 끝(Stop 훅)에 들르되 실제 청소는 하루 1회
const PROOFS_DIR = path.join(BRIDGE_DIR, "proofs");
const ATTEMPTS_DIR = path.join(BRIDGE_DIR, "verify-attempts"); // V4: 한 턴 재검증 강제 횟수(무한정지 방지 바운드)
const MAX_ATTEMPTS = 3; // 한 턴에 검증을 강제(차단)하는 최대 횟수. 그 후엔 무한정지 방지로 종료 허용.

// V2: 도구(Write/Edit) 외 Bash 경유 변경(sed -i·cat>·생성기 등)도 감지하기 위해, git 저장소에서
// '지금 바뀐 파일들'의 최신 수정시각(mtime)을 본다. 키워드/정규식 나열(취약·안티패턴) 대신 실제 변경을 본다.
// 반환: null=비-git/실패(→도구 감지로 폴백), 0=변경 파일 없음, >0=가장 최근에 바뀐 파일의 mtime(ms).
// 삭제(rm·git rm·rm -r)는 파일이 사라져 stat 불가 → 존재하는 가장 가까운 조상 디렉터리 mtime으로 삭제 시각 근사
// (삭제 시 그 디렉터리 mtime이 갱신됨). gitignore된 파일·git status 타임아웃은 잡지 못함(도구 감지로 폴백).
// P1: Project MAP bootstrap 자동 생성물의 검증 트리거 예외(MAP-V2-DESIGN 1-32 원리 선적용 — decision marker는 P2).
// 판정: bootstrap run-state(phase done)의 기록 지문과 현재 파일 sha1이 '정확히 일치'하는 project-map 파일만 제외.
// run-state 부재·지문 불일치(사람 편집)·판독 실패 = 전부 보수적으로 '포함'(자동물을 잘못 제외하는 거짓 음성 금지).
// ⚠릴리스의 dirty-worktree 중단에는 이 예외를 적용하지 않는다(별도 계약 — 자동 생성물도 커밋 전 릴리스 불가가 정상).
function mapAutoExcluded(ws) {
  try { return require("./map-bootstrap.js").mapAutoExcluded(ws); } // 판정 본체는 map-bootstrap(순수 테스트 가능)
  catch { return new Set(); } // 구버전 브릿지(파일 부재) → 예외 없음(전부 포함 — 보수)
}
function gitChangedMaxMtime(ws) {
  let out;
  try {
    const r = cp.spawnSync("git", ["-C", ws, "--no-optional-locks", "-c", "core.quotepath=false", "status", "--porcelain"], {
      encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024 * 64,
    });
    if (!r || r.status !== 0 || typeof r.stdout !== "string") return null; // 비-git/실패 → 폴백
    out = r.stdout;
  } catch {
    return null;
  }
  let excluded = null; // project-map 줄을 만날 때만 lazy 계산(평소 비용 0)
  let max = 0;
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let p = line.slice(3); // "XY " 다음이 경로
    const arrow = p.indexOf(" -> ");
    if (arrow >= 0) p = p.slice(arrow + 4); // 이름변경 "old -> new" → 현재 파일(new)
    const posix = p.replace(/^"|"$/g, "").replace(/\\/g, "/");
    if (posix === "project-map/" || posix.startsWith("project-map/")) {
      if (excluded === null) excluded = mapAutoExcluded(ws);
      // 판정 본체는 map-bootstrap.projectMapMtimeForStatus(순수 테스트 가능): null=전부 자동 생성물(건너뜀),
      // number=비자동물의 mtime 반영값. 구버전 브릿지(함수 부재)면 보수적으로 일반 처리(제외 없음).
      let handled = false;
      try {
        const mb = require("./map-bootstrap.js");
        if (typeof mb.projectMapMtimeForStatus === "function") {
          const m2 = mb.projectMapMtimeForStatus(ws, posix, excluded);
          if (m2 !== undefined) { if (typeof m2 === "number" && m2 > max) max = m2; handled = true; }
        }
      } catch { /* 보수: 일반 처리 */ }
      if (handled) continue;
    }
    const full = path.join(ws, p);
    let m = 0;
    try {
      m = fs.statSync(full).mtimeMs;
    } catch {
      // 삭제로 파일(또는 상위 폴더째 rm -r) 사라짐 → 존재하는 가장 가까운 조상 디렉터리 mtime으로 삭제 시각 근사.
      let d = path.dirname(full);
      for (let i = 0; i < 64; i++) {
        try { m = fs.statSync(d).mtimeMs; break; } catch { /* 더 위로 */ }
        const up = path.dirname(d);
        if (up === d) break; // 루트 도달
        d = up;
      }
    }
    if (m > max) max = m;
  }
  return max;
}

// 이번 턴에 '진짜로 성공한 Codex 검증'이 있었는지 = 브릿지(codex-bridge ask)가 성공 시 남긴 proof로 판정.
// 명령 문자열(echo도 통과)이 아니라 실제 성공(status/exit)과 '이번 사용자 발화 이후' 시각을 본다(V1).
// 식별 키 = claudeSession(대화당 유일 UUID, 파일명) + ts(이번 턴). workspace는 게이트에 쓰지 않는다 —
// 브릿지는 cwd 기반, Stop 훅은 훅 env 기반이라 둘이 달라질 수 있어(예: 하위 폴더 실행) 멀쩡한 검증을
// 거짓 차단하기 때문. 대화별 격리는 세션 키가 이미 보장(다른 세션 proof는 파일이 다름). 기록용 workspace는 proof에 남김.
function checkProof(claudeSession, sinceTs) {
  if (!claudeSession) return false;
  if (!Number.isFinite(sinceTs) || sinceTs <= 0) return false; // 턴 경계 확정 못하면 보수적 미인정(1회 차단→재진입 통과)
  const key = claudeSession.replace(/[^0-9a-zA-Z._-]/g, "_");
  let p;
  try {
    p = JSON.parse(fs.readFileSync(path.join(PROOFS_DIR, key + ".json"), "utf8"));
  } catch {
    return false; // proof 없음 = 이번 턴 성공 검증 없음
  }
  if (!p || p.status !== "success" || p.exit !== 0) return false;
  if (!(Number(p.answerChars) > 0)) return false; // 실제 응답이 있었는지(빈 응답·malformed proof 거름) — V1 '응답 존재'
  const pts = Date.parse(p.ts || "");
  if (!Number.isFinite(pts)) return false;
  // [D-2026-12-23-interrupted-verify] 작업(ask-start)으로 받은 검증은 그 작업이 성공으로 끝났을 때만 — 판정을 적고도 답을 건네기 전에 꺼졌거나 실패로 끝난 작업의 증명은 받은 검증이 아니다.
  // 작업 기록이 이미 정리돼 없으면(7일 · clear) 종전대로 인정한다 — 다만 답을 받은 때 도는 작업임을 확인한 증명(시작 시각이 함께 적힘)만. 기록이 있는데 읽지 못하면 성공인지 모르므로 인정하지 않는다(다음 종료 때 다시 본다).
  if (typeof p.askJobId === "string") {
    let state = "unreadable";
    try { state = JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR, "ask-jobs", path.basename(p.askJobId) + ".json"), "utf8")).state; }
    catch (e) { if (e && e.code === "ENOENT" && p.startedAt) state = "succeeded"; }
    if (state !== "succeeded") return false;
  }
  return pts >= sinceTs; // 이번 사용자 발화 + 마지막 변경 이후에 성공한 검증만 인정(이전 턴·변경 전 proof는 거름)
}

// V4: 한 턴 재검증 강제 횟수 관리. 옛 코드는 stop_hook_active면 무조건 통과(1회 리마인더) → 다시 멈추면 바이패스.
// 이제 재진입에서도 검증을 재확인하되, 무한정지 방지로 한 턴 MAX_ATTEMPTS회까지만 차단한다(카운터로 바운드).
function attemptsPath(session) { return path.join(ATTEMPTS_DIR, session.replace(/[^0-9a-zA-Z._-]/g, "_") + ".json"); }
function clearAttempts(session) { if (!session) return; try { fs.unlinkSync(attemptsPath(session)); } catch { /* 없으면 무시 */ } }
// 이번 턴 차단 횟수를 1 올려 반환. turnTs(이번 사용자 발화 시각)가 저장된 것보다 새로우면 이전 턴 카운터로 보고 리셋.
// 반환: 이번 턴 차단 횟수(>=1), 또는 null = 카운터 추적 불가(세션키 없음 또는 저장 실패).
// null이면 호출부가 옛 안전밸브(재진입=통과)로 폴백 → 카운터를 못 믿는 경우에도 무한 차단이 없게 한다.
function bumpAttempts(session, turnTs, progressEpoch) {
  if (!session) return null; // 세션키 없음 → 카운트 불가
  let a = { ts: 0, count: 0 };
  try { a = JSON.parse(fs.readFileSync(attemptsPath(session), "utf8")); } catch { /* 없음=새로 */ }
  // 유효 발화시각이고 저장된 게 이전 턴이면 리셋. turnTs<=0(턴 경계 불명)이면 리셋하지 않고 '누적'해서라도
  // MAX로 바운드한다 — 매번 리셋하면 count가 1에 머물러 MAX에 영영 도달 못 해 무한 차단되기 때문.
  if ((turnTs > 0 && Number(a.ts) < turnTs) || String(a.progressEpoch || "") !== String(progressEpoch || "")) a = { ts: turnTs, count: 0, progressEpoch: String(progressEpoch || "") };
  a.count = (Number(a.count) || 0) + 1;
  if (!atomicWrite(attemptsPath(session), JSON.stringify(a))) return null; // 저장 실패 → 카운터 신뢰 불가
  return a.count;
}

// 시스템이 transcript의 'user' 슬롯에 주입하는 '비-발화' 이벤트를 구조 표식으로 식별한다. 본문 텍스트 매칭(취약:
// 사용자가 같은 문구를 붙여넣으면 오제외, 포맷이 바뀌면 누락)이 아니라 실측한 구조 필드로만 판정한다.
//   - Stop 훅 차단 피드백      : isMeta === true
//   - 대화 압축 요약(이어가기)  : isCompactSummary === true
//   - 백그라운드 작업완료 알림  : origin.kind === "task-notification"  (진짜 사용자 발화엔 origin이 없다)
// 이들이 '마지막 사람 발화'로 잡히면 그 시각이 proof보다 뒤가 돼 checkProof가 영영 false → 무한 차단 +
// turnTs가 밀려 재검증 카운터까지 리셋되던 버그의 원인이었다. (ide_opened_file 등 구조 표식이 없는 주입은
// 실측상 진짜 발화와 구조가 동일해 여기서 못 거른다 — 단 차단마다 누적되진 않아 무한 차단은 만들지 않는다.)
function isInjectedUserEvent(o) {
  if (!o || typeof o !== "object") return false;
  if (o.isMeta === true) return true;
  if (o.isCompactSummary === true) return true;
  if (o.origin && o.origin.kind === "task-notification") return true;
  return false;
}

let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  let j = {};
  try {
    j = JSON.parse(input);
  } catch {
    process.exit(0);
  }
  // 계약(verifyMode)을 이 턴의 작업 폴더 기준으로 로드 — contract-inject와 동일 해석(프로젝트별).
  const ws = process.env.CLAUDE_PROJECT_DIR || j.cwd || process.cwd();
  // [AUTO-LIVENESS §3-3] 구현 턴 끝 시각 — 이 훅이 턴 종료를 막지 않고 끝날 때만(막으면 턴이 이어짐). 출구가 여러 곳이라 차단 출력 여부를 한 곳에서 보고 종료 때 기록한다.
  {
    let blocked9 = false;
    const w9 = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...rest) => { try { if (/"decision"\s*:\s*"block"/.test(String(chunk))) blocked9 = true; } catch { /* 판정 실패=차단 아님으로 */ } return w9(chunk, ...rest); };
    process.on("exit", () => { if (!blocked9) { try { require("./enrich-wait.js").markTurnEnd(ws, undefined, "claude:" + String(j.session_id || process.env.CLAUDE_CODE_SESSION_ID || "")); } catch { /* 기록 실패=다음 턴 시작이 정리 */ } } });
  }
  let c;
  try {
    c = loadContract(ws);
  } catch {
    process.exit(0);
  }
  if (c.harnessMode === "codex-codex") process.exit(0); // 실행 주체는 Codex Stop 훅. Claude 훅 중복 개입 금지.
  // [RULE-COMPLIANCE §3 B] 검증 모드 off라도 '사용자 규칙 자가점검' 계약은 예외가 없다 — off 모드는 검증·잔여 마커·판단 관문·상한을 보지 않고 자가점검만 본다.
  // (연혁) 2026-09-01 개선 3 경비원 때 off 조기 종료를 제거했고, 2026-09-03 그 경비원은 폐지돼 이 자리는 규칙 자가점검만 남았다.
  // 진행 phase 정리(‘Claude 작업중’ 잔존 방지)는 아래 정상 종료 경로의 writePhase("done")이 그대로 맡는다.
  const verifyOff = c.verifyMode === "off";
  // (옛 코드: 재진입(stop_hook_active)이면 무조건 통과 → '다시 멈추기'로 검증 바이패스 가능했음. V4: 아래 카운터로 바운드.)

  const tp = j.transcript_path;
  if (!tp || !fs.existsSync(tp)) process.exit(0);
  // [RULE-SUPPLY 묶음 2-나 §3-1] 이번 차례의 선택지 직접 입력 답을 이번 앵커에 결속해 기록(커서 이후만·best-effort — 종료 판정과 무관)
  try { const sidUW = process.env.CLAUDE_CODE_SESSION_ID || j.session_id || ""; if (sidUW) require("./user-words.js").captureForActiveTurn(ws, sidUW, tp); } catch { /* best-effort */ }
  // 마지막 '사람' user 메시지 위치 + 그 시각(이번 턴 경계). 도구 결과 user는 제외.
  // sessionId도 같이 줍는다(CLAUDE_CODE_SESSION_ID env가 없을 때 proof 키 폴백).
  // 기록은 수백 MB 가 되므로 끝에서부터 그 메시지가 나올 때까지만 읽는다(scan=읽은 줄에서 그 메시지를 찾았는가).
  let lines, lastUser = -1, lastUserTs = 0, sessionIdFromTx = "";
  const scan = (ls) => {
    lastUser = -1; lastUserTs = 0; sessionIdFromTx = "";
    for (let i = 0; i < ls.length; i++) {
      let o;
      try {
        o = JSON.parse(ls[i]);
      } catch {
        continue;
      }
      if (o.sessionId && !sessionIdFromTx) sessionIdFromTx = o.sessionId;
      // 진짜 사람 발화만 '턴 경계'로 본다. 시스템 주입 이벤트(차단 피드백·작업완료 알림·압축 요약)는 구조 표식으로
      // 제외한다(isInjectedUserEvent — 본문 텍스트가 아니라 구조 필드 기준이라 사용자가 같은 문구를 붙여넣어도 오제외 없음).
      if (o.type === "user" && o.message && !isInjectedUserEvent(o)) {
        const ct = o.message.content;
        const isToolResult = Array.isArray(ct) && ct.some((x) => x && x.type === "tool_result");
        const isHuman = typeof ct === "string" || (Array.isArray(ct) && ct.some((x) => x && x.type === "text"));
        if (isHuman && !isToolResult) {
          lastUser = i;
          const t = Date.parse(o.timestamp || "");
          if (Number.isFinite(t)) lastUserTs = t;
        }
      }
    }
    return lastUser >= 0;
  };
  try { lines = transcriptTailLines(tp, scan); } catch { process.exit(0); }

  // 마지막 사람 발화 이후: 파일 변경(edited)·플랜 확정(planned) + '마지막 변경/플랜 시각'(lastActionTs).
  // 검증 여부는 명령이 아니라 proof로 판정(아래). 검증은 마지막 변경 '이후'여야 '검증=최종상태'가 보장된다.
  let edited = false;
  let planned = false;
  let lastActionTs = 0;
  for (let i = lastUser + 1; i < lines.length; i++) {
    let o;
    try {
      o = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (o.type !== "assistant" || !o.message || !Array.isArray(o.message.content)) continue;
    const ots = Date.parse(o.timestamp || "");
    for (const b of o.message.content) {
      if (!b || b.type !== "tool_use") continue;
      const n = b.name || "";
      const isEdit = /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(n);
      if (isEdit) edited = true;
      if (n === "ExitPlanMode") planned = true; // 플랜 확정 신호(추론 없이 결정적)
      if ((isEdit || n === "ExitPlanMode") && Number.isFinite(ots)) lastActionTs = Math.max(lastActionTs, ots);
    }
  }

  // V2: 실제 작업트리 변경(도구 외 Bash 경유 포함)도 감지. git이면 '이번 턴에 바뀐 파일'의 최신 mtime을 본다.
  // fsChangeTs = 사용자 발화 이후에 바뀐 파일이 있으면 그 최신 시각(없거나 비-git이면 0).
  const gitMax = gitChangedMaxMtime(ws);
  const fsChangeTs = gitMax && gitMax > lastUserTs ? gitMax : 0;
  const editedReal = edited || fsChangeTs > 0; // 도구 편집 또는 파일시스템 변경(Bash 포함)

  // 검증 인정 = '명령을 쳤는가'가 아니라 '브릿지가 실제 Codex 성공 응답을 기록(proof)했는가'(V1).
  // claudeSession은 env 우선(브릿지가 proof 쓸 때 쓰는 값과 동일) → 훅 입력 → transcript 순으로 폴백.
  // proof는 '사용자 발화 + 마지막 변경(도구·Bash 모두)' 이후여야 인정 → 검증 후 또 고치면(rejudge) 재검증 강제.
  const claudeSession = process.env.CLAUDE_CODE_SESSION_ID || j.session_id || sessionIdFromTx || "";
  const sinceTs = Math.max(lastUserTs, lastActionTs, fsChangeTs);
  let verified = checkProof(claudeSession, sinceTs);
  // 재검증 카운터 키: 세션키가 있으면 그것, 없으면 transcript 경로 해시(이 시점 tp는 반드시 존재 — 위에서 검사).
  // → 세션키 결손 환경에서도 카운터가 동작해 MAX로 바운드(stop_hook_active 의존을 최소화).
  const attemptKey = claudeSession || ("tx-" + crypto.createHash("sha1").update(String(tp)).digest("hex").slice(0, 16));

  // 모드별 트리거: always=모든 턴 / plancode=플랜확정 or 변경 / code=변경. (변경=도구 또는 Bash 경유 실제 파일변경)
  const needVerify =
    verifyOff ? false :
    c.verifyMode === "always" ? true :
    c.verifyMode === "plancode" ? (editedReal || planned) :
    editedReal;

  // [잔여 재검증 강제] 직전 캠페인 마감의 "즉시 재검증" 마커가 있으면, 이 턴에 그 캠페인 id를 담은 통과 검증이 결속돼야 종료 —
  // 결속되면 마커·경보를 해소(한 번 소비). 없으면 아래 차단문이 정확한 요청 형식을 알려준다(무한 차단은 기존 카운터로 바운드).
  // 목록형 마커(정본=contract-lib): 항목별로 이 턴의 결속 통과를 찾아 소비 확정 — 남은 항목이 하나라도 있으면 종료 불가.
  // 소비 기록 실패=미소비 취급(fail-closed). 전량 소비돼야 경보 해소.
  let residual = verifyOff ? null : readResidual(ws); // off 모드=잔여 마커 소비·판정 없음(종전 조기 종료와 동일 범위)
  let residualOk = true;
  if (residual) {
    const rp = residualPending(ws, lastUserTs);
    if (rp.consumed.length && !removeResidualItems(ws, rp.consumed.map((x) => x.campaignId))) residualOk = false;
    else { if (rp.items.length) residualOk = false; if (rp.consumed.length) settleReverified(ws, claudeSession, rp.consumed.map((x) => x.campaignId)); } // [D-2026-12-22-alert-close-on-success] 소비가 확정된 지시의 '실패로 끝남' 경고를 닫는다
    if (residualOk) { residual = null; try { supersedeIntegrity(claudeSession, "verify-residual-now", ws); } catch { /* best-effort */ } }
    else residual = { items: rp.items.length ? rp.items : residual.items };
  }
  // [판단 관문 — 장치화 2026-08-30] 구현자 판단이 필요한 판정(전량 강등 보류 등)의 마커가 남아 있으면 판단(round-judge)이 장부에
  // 기록되기 전에는 턴을 끝내지 못한다 — "네가 정하라" 촉구 문장 대신 관문. 검증 불필요 턴도 동일(잔여 마커와 같은 자리).
  const judgePending = verifyOff ? [] : judgeRequiredPending(ws);
  const judgeOk = judgePending.length === 0;
  const lastReply = lastAssistantText(lines, lastUser);
  // [RULE-COMPLIANCE §3 B 2026-09-03] 사용자 규칙 자가점검 — 내용 무해석·구조만. ①현재 계약+턴 종류로 유효 설정(eff)을 다시 계산해 앵커와 대조·원자 교체
  // ②eff required면 마지막 답의 [계약점검 <지문8>] 블록을 규칙 개수·번호·지문으로 검사 ③없으면 규칙 원문을 실어 되돌린다(답 쓰는 순간 재독).
  // 앵커 미상(파일 없음)은 비-plan 간주 금지(주입 모드 off만 disabled) · 마지막 답이 없는 도구만 턴은 대상 아님 · 검증 모드 off라도 적용.
  const anchorObj = readClaudeAnchorFile(claudeSession);
  // [AUTO-LIVENESS §5-2] 정찰 자동 실행 — 이번 턴에 코드·설정이 바뀌었고 정찰 결과가 최신이 아닌데 정찰 단계가 열려 있으면 하네스가 정찰을 시작하고 종료를 막는다
  // (검증 모드와 무관 · 결과 내용으로는 막지 않음 · 같은 턴 상한 뒤 통과). 정찰 단계가 끝나기 전에 시작한 검증은 이 턴의 통과 증명으로 인정하지 않는다.
  if (anchorObj && anchorObj.constraintAnchor && claudeSession) {
    try {
      const SA9 = require("./scout-auto.js");
      const sctx9 = { provider: "claude", sessionId: claudeSession, turnAnchor: String(anchorObj.constraintAnchor) };
      const sg9 = SA9.gate(ws, sctx9, "stop", { contract: c });
      if (sg9 && sg9.action === "hold") { process.stdout.write(JSON.stringify({ decision: "block", reason: sg9.text })); process.exit(0); }
      if (verified && SA9.proofPredatesStage(sctx9, path.join(PROOFS_DIR, claudeSession.replace(/[^0-9a-zA-Z._-]/g, "_") + ".json"))) verified = false;
    } catch { /* 정찰 판정 실패=기존 검증 판정 그대로(fail-open) */ }
  }
  const turnKind = anchorObj ? (anchorObj.permissionMode === "plan" ? "plan" : "normal") : "unknown";
  const eff = effectiveRuleCheck(c, "claude", turnKind, needVerify); // 핵심 지침 줄은 이 차례가 검증 대상일 때만 요구
  const prevRC = anchorObj && anchorObj.ruleCheck && typeof anchorObj.ruleCheck === "object" ? anchorObj.ruleCheck : null;
  let check = { ok: true, why: "", verdict: null };
  if (anchorObj && !ruleCheckSame(prevRC, eff)) {
    writeClaudeAnchorRuleCheck(claudeSession, ruleCheckRecord(eff, (anchorObj && anchorObj.constraintAnchor) || "")); // {mode,rulesFp,rulesN} 한 번에 교체
    if (eff.mode === "required" && lastReply) check = eff.must ? { ok: false, why: "rules-changed", verdict: null } : { ok: true, why: "", verdict: { skipped: "not-needed" } }; // 이번 차례에 적을 줄이 없으면(must 0) 되돌리지 않는다
  } else if (eff.mode === "required" && lastReply) {
    const v = ruleCheckVerdict(lastReply, eff);
    check = v.ok ? { ok: true, why: "", verdict: v } : { ok: false, why: v.reason, verdict: v };
  }
  const checkOk = check.ok;
  const rcTurnAnchor = (anchorObj && (anchorObj.constraintAnchor || anchorObj.ts)) || String(lastUserTs || "");
  // [RULE-SUPPLY-CORRECTION ⑤ 3단계] 분류 결과 판단 관문 — 다른 종료 조건이 모두 통과한 자리에서만(검증 안내가 먼저). 반복 상한·경보는 classify.js 가 소유.
  const classifyGate = () => {
    if (!anchorObj || !anchorObj.constraintAnchor) return null;
    try { return require("./classify.js").classifyStopGate(ws, { turnAnchor: String(anchorObj.constraintAnchor), repoKey: String(anchorObj.constraintRepoKey || ""), provider: "claude", sessionId: claudeSession || "" }, { lang: loadLang() }); } catch { return null; }
  };
  const blockClassify = (cg) => { process.stdout.write(JSON.stringify({ decision: "block", reason: cg.block })); process.exit(0); };
  const recordRuleCheck = (closedBy) => { if (eff.mode !== "required" || !lastReply || (check.verdict && check.verdict.skipped)) return; try { appendRuleCheckRow(ws, { ts: new Date().toISOString(), host: "claude", session: claudeSession || "", turnAnchor: String(rcTurnAnchor), rulesFp: eff.rulesFp, rulesN: eff.rulesN, marks: closedBy === "check" && check.verdict ? check.verdict.marks : [], closedBy }); if (closedBy === "check") supersedeIntegrity(claudeSession, "rule-check-missed", ws, { match: (e) => String(e.session || "") === String(claudeSession || "") }); } catch { /* 가시성 채널 — 종료를 막지 않음 */ } }; // 점검을 지킨 차례가 다시 나오면 같은 대화의 누락 경고를 닫는다(D-2026-12-22-alert-close-on-success)
  const anchor = claudeCampaignAnchor(claudeSession);
  const camp9 = anchor.ok ? String(anchor.campaignId || "") : ""; // 이 지시의 번호 — 끝 상태 기록 · 경보가 같은 번호를 싣는다(D-2026-12-22-instruction-end)
  const endCampaign = (state, extra) => { try { finishCampaign(ws, camp9, state, extra); } catch { /* 표시 전용 */ } };
  // 검증 불필요 또는 검증됨 → 통과 + 이번 턴 재검증 카운터 리셋.
  if ((!needVerify || verified) && residualOk && judgeOk && checkOk) {
    { const cg = classifyGate(); if (cg) blockClassify(cg); }
    recordRuleCheck("check");
    clearAttempts(attemptKey);
    try { writePhase("done", { session: claudeSession, workspace: ws }); } catch { /* 진행표시 best-effort */ } // 턴 정상 종료(완료)
    endCampaign("done");
    process.exit(0);
  }

  // Stop 반복 횟수는 검증 왕복 수가 아니다. 실제 왕복은 모델 호출 직전 캠페인 영수증 N/M이 권위이며,
  // 여기의 안전밸브는 '아무 진행도 없는 같은 상태'에서만 누적한다. 새 예약·실제 수정이 생기면 epoch가 바뀌어 리셋된다.
  const progress = anchor.ok ? verifyCampaignProgress(ws, anchor.campaignId, c.verifyBudget) : { tracked: false, count: 0, budget: c.verifyBudget || 0, source: anchor.reason || "no-anchor" };
  const progressEpoch = crypto.createHash("sha1").update(JSON.stringify({ campaignId: anchor.campaignId || "", count: progress.count || 0, budget: progress.budget || 0, sinceTs, editedReal, planned, checkOk, ruleCheck: [eff.mode, eff.rulesFp || "", eff.rulesN].join("|"), residual: residual ? residual.items.map((x) => x.campaignId).join(",") : "", judge: judgePending.map((x) => x.askId).join(",") })).digest("hex");
  const en = loadLang() === "en"; // 차단 사유는 Claude(모델)가 읽는 지시문 — 전역 언어를 따른다
  const round = progress.tracked && progress.budget >= 1 ? `${progress.count}/${progress.budget}` : (progress.budget === 0 ? (en ? "unlimited" : "무제한") : (en ? "untracked" : "미집계"));
  const capReached = !verifyOff && progress.tracked && progress.budget >= 1 && progress.count >= progress.budget; // off 모드=상한 마감 흐름 없음
  const handoffCtx = capReached ? Object.assign(capHandoffContext(BRIDGE_DIR, ws, anchor.campaignId), { roundCount: progress.count, roundBudget: progress.budget }) : null; // [P10] 마감문 회차 숫자 대조 재료
  // 상한에서는 새 검증 대신 마지막 지적의 네 갈래 마감을 요구한다. 사용자 판단 항목이 있을 때만 held,
  // 처리·반박·보관함으로 모두 닫혔으면 cap-settled다. 어느 쪽도 검증 통과로 위장하지 않는다.
  // [RULE-SUPPLY 묶음 3 §4] 답 본문을 파싱하지 않는다 — 명령(closing submit)으로 제출·결속된 마감 기록을 읽어 ①마지막 변경 뒤 제출인지 ②지금 문맥으로 같은 검사기를 다시 통과하는지 본다.
  const capCloseout = capReached ? stopCloseoutCheck(ws, anchor.campaignId, handoffCtx, sinceTs, en ? "en" : "ko") : null;
  // [2026-12-01] 상한에 닿았어도 이 턴에 결속된 검증이 있으면(마지막 허용 회차에서 검증을 받았고 그 뒤 고친 것이 없음) 마감 기록은 필요 없다.
  // 종전에는 그 상태에서 규칙 자가점검만 어긋나도 '결속된 통과 증명이 없습니다 · 마감 기록 제출'로 안내하고 끝 상태를 '통과 아님'으로 적었다
  // (실사고 2026-11-30: 5/5 통과 뒤 점검 블록 형식 오류 → 없는 사정을 구현 담당이 사용자에게 그대로 전함).
  const verifiedNow = !needVerify || verified;
  const capOpen = capReached && !verifiedNow && !(capCloseout && capCloseout.ok); // 상한인데 결속된 검증도 유효한 마감 기록도 없음(누락 경보·제출 안내는 이때만)
  let residualWriteFailed = false;
  // [RULE-COMPLIANCE] 마감 턴도 규칙 자가점검 · [묶음 3 · 검증 1회차 f-a812cc41] 판단 관문과 AND(이 턴 안에서 round-judge 로 풀 수 있음).
  // 앞 캠페인의 '즉시 재검증' 잔여는 AND 하지 않는다 — 상한 턴은 검증 호출이 거부돼 이 턴에 소비할 수 없고, 막으면 이 캠페인 자신의 잔여 마커까지 못 남긴다.
  // 그 잔여는 목록형 마커로 남아 다음 턴들의 종료를 계속 막는다(종전 계약 — 시험 verify-sequential [3c]).
  if (capReached && capCloseout.ok && checkOk && judgeOk) {
    { const cg = classifyGate(); if (cg) blockClassify(cg); } // 마감 수락(잔여 마커 기록 등) 전에 — 막히면 다음 종료에서 같은 마감을 다시 수락
    let wroteOk = true;
    if (capCloseout.residualRisk === "now") { // 판단을 실행으로 결속: 마커(다음 턴 종료 차단 재료)+노랑 경보 — 기록 실패=마감 미수락(fail-closed·1회차 blocker②)
      const evLines = (handoffCtx && Array.isArray(handoffCtx.evidence) ? handoffCtx.evidence : []).map((e) => `${e.key} ${e.title}`);
      wroteOk = addResidual(ws, { campaignId: String(anchor.campaignId || ""), sourceAsk: (handoffCtx && handoffCtx.source) || "", evidence: evLines, ts: new Date().toISOString() });
      // [2회차 blocker①] 노랑 경보 기록도 성공 조건 — appendIntegrityEvent는 atomicWrite 결과를 반환하므로 반환값을 검사(예외만 잡으면 false를 놓침)
      if (wroteOk) { let evOk = false; try { evOk = appendIntegrityEvent({ ts: new Date().toISOString(), session: claudeSession || "", workspace: ws, campaignId: camp9, kind: "verify-residual-now", severity: "warning",
        detail: `마감 기록 판단 "즉시 재검증" — 다음 턴 첫 검증이 통과할 때까지 완료 보고가 차단됩니다(요청문에 캠페인 id ${anchor.campaignId} 포함).`,
        detailKo: `마감 기록 판단 "즉시 재검증" — 다음 턴 첫 검증이 통과할 때까지 완료 보고가 차단됩니다(요청문에 캠페인 id ${anchor.campaignId} 포함).`,
        detailEn: `Closeout record call "Verify now" — completion reports stay blocked until the next turn's first verification passes (its request must include campaign id ${anchor.campaignId}).` }, { supersedeSameKindWs: true }) === true; } catch { evOk = false; } wroteOk = evOk; }
    }
    if (wroteOk) {
    recordRuleCheck("check");
    clearAttempts(attemptKey);
    try { supersedeIntegrity(claudeSession, "verify-handoff-missing", ws, { match: (e) => !e.campaignId || e.campaignId === camp9 }); } catch { /* best-effort */ } // 다른 지시의 누락은 이 마감으로 풀리지 않는다
    try { writePhase(capCloseout.needsUserDecision ? "held" : "cap-settled", { session: claudeSession, workspace: ws, round: progress.count }); } catch { /* best-effort */ }
    endCampaign(capCloseout.needsUserDecision ? "held" : "cap-settled", { residualRisk: capCloseout.residualRisk, armed: capCloseout.residualRisk === "now", closeoutId: capCloseout.row && capCloseout.row.id });
    process.exit(0);
    }
    residualWriteFailed = true; // 마커를 못 남기면 마감을 수락하지 않는다(아래 차단문이 재출력 요구·카운터로 유한)
  }
  const n = bumpAttempts(attemptKey, lastUserTs, progressEpoch);
  if (n === null) {
    if (j.stop_hook_active) {
      // 상한 인계까지 저장 실패로 조용히 사라지면 사용자는 빨강의 의미도, 다음 선택도 받지 못한다.
      // 무한 차단은 피하되 상한 인계 누락만은 별도 빨강으로 남긴다.
      if (capOpen) {
        const ko = (handoffCtx && handoffCtx.passNoFindings) ? `검증 상한 ${round} 도달 — 마지막 판정은 통과였고 열린 지적도 없지만, 통과 이후의 수정이 검증되지 않은 채 턴이 끝났습니다(잔여 수정=미검증·안내 횟수 기록도 실패). 이 경고는 '확인함'으로 닫습니다.` : `검증 상한 ${round}에 도달했지만 마지막 지적의 수용·반박·보관함·사용자 판단 분류(마감 기록)가 제출되지 않았고, 종료 안내 횟수도 기록하지 못했습니다. 이 빨강은 그냥 지나치면 안 됩니다. 구현 담당이 마감 기록을 제출한 뒤에만 작업을 닫으세요.`;
        const enMsg = (handoffCtx && handoffCtx.passNoFindings) ? `Verification cap ${round} reached — the last verdict passed with no open findings, but edits made after that pass ended the turn unverified (and the stop-reminder count could not be stored). Dismiss this alert with 'Acknowledged'.` : `Verification cap ${round} was reached without the required accept/rebut/park/user-decision closeout record being submitted, and the stop-reminder count could not be stored. Do not ignore this red alert: treat the work as closed only after the implementer submits the closeout record.`;
        try { appendIntegrityEvent({ ts: new Date().toISOString(), session: claudeSession || "", workspace: ws, campaignId: camp9, kind: (handoffCtx && handoffCtx.passNoFindings) ? "verify-incomplete" : "verify-handoff-missing", severity: "error", detail: en ? enMsg : ko, detailKo: ko, detailEn: enMsg }); } catch { /* best-effort */ }
        try { writePhase("incomplete", { session: claudeSession, workspace: ws }); } catch { /* best-effort */ }
        endCampaign("incomplete", { budget: progress.budget });
      }
      process.exit(0); // 저장 실패 등 카운트 불가 + 재진입 → 통과(무한 차단 방지)
    }
  } else if (n > MAX_ATTEMPTS) {
    // [RULE-COMPLIANCE §3 C] 반복 누락 뒤 해제는 조용히 끝나지 않는다 — 장부 '미기재' 행+노랑 경보(같은 종류 재발행 금지)
    if (eff.mode === "required" && !checkOk) {
      recordRuleCheck("attempt-cap");
      try { appendIntegrityEvent({ ts: new Date().toISOString(), session: claudeSession || "", workspace: ws, kind: "rule-check-missed", severity: "warning",
        detail: "이 턴이 규칙 자가점검 블록 없이 끝났습니다(반복 차단 상한 해제) — 장부에 '미기재'로 남았습니다.", detailKo: "이 턴이 규칙 자가점검 블록 없이 끝났습니다(반복 차단 상한 해제) — 장부에 '미기재'로 남았습니다.",
        detailEn: "This turn ended without the rule self-check block (repeat-block cap released) — recorded as 'missing' on the ledger." }, { supersedeSameKindWs: true }); } catch { /* best-effort */ }
      // 자가점검만 실패한 턴(검증·잔여·판단·상한은 모두 정상)은 노랑 1건으로 끝난다 — 거짓 verify-incomplete 빨강 금지(1회차 blocker③)
      if (verifiedNow && residualOk && judgeOk && !residualWriteFailed) { // 상한 여부와 무관 — 결속된 검증이 있으면 자가점검만 남은 턴이다
        { const cg = classifyGate(); if (cg) blockClassify(cg); }
        clearAttempts(attemptKey);
        try { writePhase("done", { session: claudeSession, workspace: ws }); } catch { /* best-effort */ }
        endCampaign("done");
        process.exit(0);
      }
    }
    // 같은 진행 상태에서 충분히 알렸으나 여전히 미검증 → 무한정지 방지로 종료 허용.
    // 단 '침묵'으로 넘기지 않는다: 무결성 이벤트로 기록해 확장이 상태바 빨강 + 대시보드로 사용자에게 보인다(결정2 가시화 1단계).
    process.stderr.write(`[verify-guard] 같은 진행 상태에서 종료 차단 안내가 반복됐으나 검증이 완료되지 않음 — 무한정지 방지로 종료를 허용합니다.\n`);
    if ((residual && !residualOk) || residualWriteFailed) {
      const ids9 = residualWriteFailed ? String(anchor.campaignId || "") : residual.items.map((x) => x.campaignId).join(", ");
      const ko9 = residualWriteFailed ? `"즉시 재검증" 판단(캠페인 ${ids9})의 마커 기록에 실패해 실행 강제를 걸지 못한 채 턴이 끝났습니다 — 디스크를 확인한 뒤 응답을 다시 마치면 제출된 마감 기록으로 저장을 재시도합니다.` : `"즉시 재검증" 판단(캠페인 ${ids9})이 이행되지 않은 채 턴이 끝났습니다 — 다음 턴에도 계속 차단됩니다.`;
      const en9 = residualWriteFailed ? `The "Verify now" marker for campaign ${ids9} could not be written, so enforcement is not armed — check the disk; finishing the reply again retries the write with the submitted closeout record.` : `The "Verify now" call (campaign ${ids9}) was not carried out before the turn ended — it keeps blocking next turns.`;
      try { appendIntegrityEvent({ ts: new Date().toISOString(), session: claudeSession || "", workspace: ws, kind: "verify-residual-now", severity: "error", detail: ko9, detailKo: ko9, detailEn: en9 }, { supersedeSameKindWs: true }); } catch { /* best-effort */ }
      try { writePhase("incomplete", { session: claudeSession, workspace: ws }); } catch { /* best-effort */ }
      endCampaign("incomplete", { budget: progress.budget });
      clearAttempts(attemptKey);
      process.exit(0); // 마커는 유지(소비 없이 사라지지 않음)
    }
    try {
      appendIntegrityEvent({
        ts: new Date().toISOString(),
        session: claudeSession || "",
        workspace: ws,
        campaignId: camp9,
        kind: capOpen ? ((handoffCtx && handoffCtx.passNoFindings) ? "verify-incomplete" : "verify-handoff-missing") : "verify-incomplete", // 통과·지적 0=인계 누락이 아니라 잔여 미검증(보류 계열)
        severity: "error",
        // detailKo/detailEn 동시 저장 — 확장 표시부가 현재 언어를 고름. detail은 구버전 판독 폴백.
        detail: en
          ? (capOpen ? `${(handoffCtx && handoffCtx.passNoFindings) ? `Verification cap ${round} reached — the last verdict passed with no open findings, but edits made after that pass ended the turn unverified. Dismiss this alert with 'Acknowledged'.` : `Verification cap ${round} was reached, but the required accept/rebut/park/user-decision closeout record was not submitted. Do not ignore this red alert: treat the work as closed only after the implementer submits the closeout record.`}` : `Verify mode:${c.verifyMode} — stop reminders repeated without progress, and this turn ended without completed verification (this turn's result is UNVERIFIED).`)
          : (capOpen ? `${(handoffCtx && handoffCtx.passNoFindings) ? `검증 상한 ${round} 도달 — 마지막 판정은 통과였고 열린 지적도 없지만, 통과 이후의 수정이 검증되지 않은 채 턴이 끝났습니다(잔여 수정=미검증). 이 경고는 '확인함'으로 닫습니다.` : `검증 상한 ${round}에 도달했지만 마지막 지적의 수용·반박·보관함·사용자 판단 분류(마감 기록)가 제출되지 않았습니다. 이 빨강은 그냥 지나치면 안 됩니다. 구현 담당이 마감 기록을 제출한 뒤에만 작업을 닫으세요.`}` : `검증 모드:${c.verifyMode} — 진행 변화 없이 종료 차단 안내가 반복된 뒤 검증 미완료 상태로 이 턴이 종료됨(이 턴 결과는 미검증).`),
        detailKo: capOpen ? `${(handoffCtx && handoffCtx.passNoFindings) ? `검증 상한 ${round} 도달 — 마지막 판정은 통과였고 열린 지적도 없지만, 통과 이후의 수정이 검증되지 않은 채 턴이 끝났습니다(잔여 수정=미검증). 이 경고는 '확인함'으로 닫습니다.` : `검증 상한 ${round}에 도달했지만 마지막 지적의 수용·반박·보관함·사용자 판단 분류(마감 기록)가 제출되지 않았습니다. 이 빨강은 그냥 지나치면 안 됩니다. 구현 담당이 마감 기록을 제출한 뒤에만 작업을 닫으세요.`}` : `검증 모드:${c.verifyMode} — 진행 변화 없이 종료 차단 안내가 반복된 뒤 검증 미완료 상태로 이 턴이 종료됨(이 턴 결과는 미검증).`,
        detailEn: capOpen ? `${(handoffCtx && handoffCtx.passNoFindings) ? `Verification cap ${round} reached — the last verdict passed with no open findings, but edits made after that pass ended the turn unverified. Dismiss this alert with 'Acknowledged'.` : `Verification cap ${round} was reached, but the required accept/rebut/park/user-decision closeout record was not submitted. Do not ignore this red alert: treat the work as closed only after the implementer submits the closeout record.`}` : `Verify mode:${c.verifyMode} — stop reminders repeated without progress, and this turn ended without completed verification (this turn's result is UNVERIFIED).`,
      });
    } catch { /* 이벤트 기록 실패는 종료를 막지 않음 */ }
    try { writePhase("incomplete", { session: claudeSession, workspace: ws }); } catch { /* best-effort */ } // 검증 미완 종료
    endCampaign("incomplete", { budget: progress.budget });
    clearAttempts(attemptKey); // 카운터 키와 일치(세션키 없을 때 no-op 방지)
    process.exit(0);
  }
  const waitMin = verifyTimeoutMin(); // 대시보드 전역값 정본 — Claude↔Codex와 Codex↔Codex가 같은 deadline 사용
  const what = en
    ? (planned && !editedReal ? "You confirmed a plan, but" : editedReal ? "You modified files, but" : "In this turn,")
    : (planned && !editedReal ? "플랜을 확정했는데" : editedReal ? "파일을 변경했는데" : "이번 턴에");
  process.stdout.write(
    JSON.stringify({
      decision: "block",
      reason: !judgeOk
        ? (en
          ? `[Judgment gate · actual round ${round}] ${judgePending.length} verdict(s) still need the implementer's judgment before this turn can end: ${judgePending.map((x) => `${x.askId} [${x.reason}]`).join(", ")}. Record it: node "${BRIDGE}" round-judge <askId> <close-oos|re-verify|escalate --decision <id>> --note "..." — escalate (a direction question for the user) needs a decision made first with: node "${BRIDGE}" decisions raise --kind ... (decisions list shows it to the user).`
          : `[판단 관문 · 실제 회차 ${round}] 구현자 판단이 기록되지 않은 판정이 ${judgePending.length}건 있어 이 턴을 끝낼 수 없다: ${judgePending.map((x) => `${x.askId} [${x.reason}]`).join(", ")}. 기록: node "${BRIDGE}" round-judge <askId> <close-oos|re-verify|escalate --decision <id>> --note "근거" — escalate(사용자 방향 질문)는 먼저 node "${BRIDGE}" decisions raise --kind ... 로 결정 장부 항목을 만들어야 한다(사용자는 decisions list 로 본다).`)
        : (capReached && capCloseout && capCloseout.ok && !checkOk) // [RULE-COMPLIANCE] 마감 기록은 맞는데 규칙 자가점검이 없음 — 그것만 요구
        ? ruleCheckInstruction(en ? "en" : "ko", eff, check.verdict, check.why)
        : (!checkOk && verifiedNow && residualOk) // [RULE-COMPLIANCE] 검증은 됐거나 불필요한데 자가점검만 없음(검증 재촉 아님 · 상한에 닿았어도 같음 — 2026-12-01)
        ? ruleCheckInstruction(en ? "en" : "ko", eff, check.verdict, check.why)
        : residualWriteFailed // 마커 기록 실패는 상한 안내보다 우선(마감 기록은 맞게 제출됐고 저장만 실패 — 다시 마치면 같은 기록으로 재시도)
        ? (en ? `[Residual marker/alert write failed] Your closeout called "Verify now" but the marker or the yellow alert could not be written (disk). Your submitted closeout record stays valid — check the disk and finish the reply again so the write is retried (no resubmission needed); the turn is not settled until both the marker and the alert exist.` : `[잔여 재검증 마커 기록 실패] 마감문의 "즉시 재검증" 판단(마커 또는 노랑 경보)을 저장하지 못했다(디스크). 제출한 마감 기록은 그대로 유효하다 — 디스크를 확인하고 응답을 다시 마치면 저장을 재시도한다(다시 제출할 필요 없음). 마커·경보가 남기 전에는 마감이 인정되지 않는다.`)
        : capOpen // 유효한 마감 기록이 있으면 제출 안내 대신 남은 조건(잔여 재검증 등)을 알린다
        ? capHandoffInstruction(en ? "en" : "ko", round, (handoffCtx && handoffCtx.verdict) || "not-pass", handoffCtx, capCloseout && capCloseout.detail) // 실제 판정 전달(2026-08-05 이중 실패 봉합 — 하드코딩 not-pass 폐기)
        : (residual && !residualOk)
        ? (en
          ? `[Residual re-verification pending · actual round ${round}] The previous campaign(s) ${residual.items.map((x) => x.campaignId).join(", ")} closed with the call "Verify now", and those unverified changes have not been verified yet. In this turn start \`node "${BRIDGE}" ask-start --allow-new "[residual re-verification ${residual.items[0].campaignId}] <what to verify>"\` for each pending campaign id — the request text must contain that campaign id verbatim (this binds the pass to the call) — then repeat \`ask-wait <job-id>\` until it passes. Unverified items: ${residual.items.map((x) => `[${x.campaignId}] ${(x.evidence || []).join(" / ") || "(see the closeout)"}`).join(" ‖ ")}`
          : `[잔여 재검증 미이행 · 실제 회차 ${round}] 직전 캠페인 ${residual.items.map((x) => x.campaignId).join(", ")} 마감에서 "즉시 재검증"으로 판단한 미검증분이 아직 검증되지 않았다. 남은 캠페인 id마다 이번 턴에서 \`node "${BRIDGE}" ask-start --allow-new "[잔여 재검증 ${residual.items[0].campaignId}] <무엇을 검증할지>"\` 로 시작하라 — 요청문에 그 캠페인 id 문자열이 그대로 들어가야 통과가 이 판단에 결속된다 — 그리고 \`ask-wait <job-id>\` 를 통과까지 반복하라. 미검증분: ${residual.items.map((x) => `[${x.campaignId}] ${(x.evidence || []).join(" / ") || "(마감문 참조)"}`).join(" ‖ ")}`)
        : en
          ? `[Verify mode:${c.verifyMode} · actual round ${round}] ${what} there is no successful Codex verification response bound to this turn. At most one durable verification may be queued/running: start one via \`node "${BRIDGE}" ask-start --allow-new "<what to verify>"\`, then repeat \`node "${BRIDGE}" ask-wait <job-id>\` while pending. The dashboard verification wait (${waitMin} min) is the actual deadline. After a completed fail or a later edit, finish that job before starting the next round sequentially; stop on pass. A new verifier session is created only when none is linked.`
          : `[검증 모드:${c.verifyMode} · 실제 회차 ${round}] ${what} 이번 턴에 결속된 Codex 통과 증명이 없다. queued/running 내구 검증은 동시에 최대 1개만 둘 수 있다. \`node "${BRIDGE}" ask-start --allow-new "<무엇을 검증할지>"\` 로 시작하고 pending이면 \`node "${BRIDGE}" ask-wait <job-id>\` 를 반복하라. 대시보드 검증 대기시간(${waitMin}분)이 실제 deadline이다. 완료된 실패 또는 이후 수정이 있으면 앞 작업을 끝낸 뒤 다음 회차를 순차적으로 시작하고, 통과하면 멈춰라. 연결이 전혀 없을 때만 새 검증 세션을 만든다.`,
    }),
  );
  process.exit(0);
});
