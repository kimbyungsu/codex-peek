#!/usr/bin/env node
"use strict";
/*
 * codex-bridge 한방 설치기 (풀 자동, 크로스플랫폼 node 코어)
 *
 * 하는 일 (상황으로):
 *  - 브릿지 실행파일(bridge/*.js 전체)을 사용자 홈의 운영 폴더로 복사한다.
 *  - Claude Code 설정(settings.json)에 "코덱스 검증 훅" 4개를 끼워 넣는다.
 *    이때 사용자가 이미 쓰던 다른 훅(memento 등)은 절대 건드리지 않고,
 *    우리 옛 훅만 찾아 새 형태로 교체한다(중복 누적 방지·업그레이드).
 *  - 설정을 고치기 전에 항상 타임스탬프 백업을 남긴다.
 *  - 훅이 부를 node 경로를, 셸에서 실제로 실행되는지 시험해 본 뒤
 *    "절대경로 고정"과 "PATH의 node" 중 동작하는 쪽을 자동 선택한다.
 *  - (선택) 확장 VSIX 자동 설치 시도, 끝에 doctor로 상태를 보여준다.
 *
 * 사용법:
 *   node install.js              설치(여러 번 돌려도 안전 = 멱등)
 *   node install.js --dry-run    미리보기(아무것도 쓰지 않음)
 *   node install.js uninstall    제거(우리 훅만 외과적으로 빼고 백업은 보존)
 *   node install.js uninstall --purge   위 + 브릿지 운영 폴더까지 삭제
 *   node install.js status       현재 상태 점검(doctor 위임)
 *   node install.js --help
 *
 * 환경변수(낯선 환경 대응):
 *   CODEX_BRIDGE_HOME  브릿지 운영 폴더            (기본 ~/.codex-bridge)
 *   CLAUDE_CONFIG_DIR  Claude 설정 폴더            (기본 ~/.claude)
 *   CODEX_BRIDGE_NODE  훅이 쓸 node 실행파일       (기본 지금 이 설치기를 돌린 node)
 *   CODE_CLI           VS Code CLI(code) 경로      (미지정 시 PATH의 code → 환경변수/표준위치 자동탐지)
 *                      ※ 포터블/무설치형 VS Code(PATH에 code 없음)도 VSCODE_CWD 등으로 자동탐지. 그래도 못 찾으면 이 변수로 지정.
 *   CODEX_BRIDGE_EXTENSIONS_DIR  비표준 VS Code의 extensions 폴더(같은 버전 안전 갱신용)
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const HOME = os.homedir();
const BRIDGE_DIR = process.env.CODEX_BRIDGE_HOME || path.join(HOME, ".codex-bridge");
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude");
const SETTINGS = path.join(CLAUDE_DIR, "settings.json");
const NODE_BIN = process.env.CODEX_BRIDGE_NODE || process.execPath; // 절대경로 pin 후보
const SRC_BRIDGE = path.join(__dirname, "bridge"); // 레포의 bridge/

// 복사 대상(런타임 전체). contract-lib는 다른 .js가 require하므로 필수.
const BRIDGE_SCRIPTS = [
  "contract-lib.js",
  "verify-cap-handoff.js",
  "codex-bridge.js",
  "ask-job-worker.js",
  "codex-hook.js",
  "codex-plugin-install.js",
  "contract-inject.js",
  "verify-guard.js",
  "codex-guard.js",
  "deepseek-bridge.js",
  "scout-gate.js",
  "project-map.js", // P0.5: Project MAP 순수 코어(out/ 산출물 사본 — scripts/sync-map-core.js가 생성·훅 아님)
  "map-runtime.js", // P0.5: Project MAP 런타임(수집기·draft·CLI 본체 — 훅 아님)
  "map-bootstrap.js", "map-pipeline.js", "map-bindings.js", "map-adapters.js", // P1: 비차단 bootstrap(훅이 lazy require — 훅 아님·detach 자식 실행기)
  "map-freshness.js", "map-reader.js", // P3b: P4 신설분 배포 편입 — map-adapters가 map-reader를 require하므로 누락 시 설치본 어댑터 전체 로드 불능(P3b 설계 A-3 실측 결함 봉합)
  "map-retrieval.js", // 검색 4조각: map-reader가 요청 기준 선별에 require — 누락 시 설치본 v2 동봉 로드 불능
  "map-provenance.js", // 설계 경위 색인·선조회: map-reader 경위 구획+훅 안내+why CLI가 require — 누락 시 동봉·안내 로드 불능
  "map-cutover.js", // P3b 증분 2: cutover 본체+frozen-ledger probe(대시보드 lazy 소비 — 설치본 부재 시 probe 불능)
  "map-probe.js", // P7: readiness probe 실행기(vscode 무관 계층 — 확장이 설치본 사본을 lazy require)
  "map-probe-batch.js", // 자동 재점검 배치 실행기(비동기 자식 — 호스트 무정지·3차 blocker② ab-6)
  "map-router.js", // P8: 결정론 라우터(1-34 표 — 실행기·테스트 공용 순수 계층)
  "map-enrich.js", // P8: 의미 보강 실행기(저장·순수+runEnrich+CLI — 발동 3지점이 spawn하는 표면)
  "map-intent.js", // P9: 정책 충돌 카드 파생 뷰+사용자 선택 선기록(자동 적용/UI 전 바닥 계층)
  "enrich-providers.js", // P8: 보강 어댑터 3종+Verifier 해소 진입점(설치본 자동 발동에서 실존해야 함)
  "enrich-calls.js", // 묶음 1: 호출 횟수·재시도 이력·인용 측정 요약(순수 계산) — 확장 카드가 require
  "enrich-wait.js", // [AUTO-LIVENESS] 자동 보강 기다림 감시(기다림 판정·구간 합치기·턴 기록) — map-enrich.js·확장·훅이 require
  "scout-auto.js", // [AUTO-LIVENESS §5] 정찰 자동 실행(턴 시작 지문·정찰 먼저 판정·백그라운드 정찰·결과 받기·건너뛰기) — codex-bridge·훅 3곳이 require
  "enrich-stall.js", // [묶음 C §8-2] 자동 보강 실행 멈춤 감시(시작했는데 안 끝남·끝나지 못한 실행 연속·기다리는 중 실행 끊김)·쉬는 중 알림 미룸 — map-enrich·확장·질문 훅이 씀
  "scout-basis.js", // [묶음 C §8-4] 정찰 결과의 기준 상태(수집기 기준과 지금 비교 · 변경 내용의 파일 이름) — scope-package·scout-auto 가 씀
  "scout-input.js", // [AUTO-LIVENESS §13 역할 나누기] 정찰 입력 순수 판정(기계 후보 목록 · 새 파일 동반 · 체크섬 목록 판정) — scope-package 가 씀(없으면 칸 없이 지금 꾸러미)
  "scout-effect.js", // [AUTO-LIVENESS §10 묶음 E] 정찰 효과 통계(장부 쓰기·관측·고침 판정·집계·지난 기록 채우기) — scout-auto 결과 받기 · codex-bridge 검증 답 처리 · 확장 정찰 탭이 require
  "enrich-excerpt-cfg.js", // 묶음 3: 발췌 범위 옵션(프리셋·기본값·정규화·계약 뷰) — 실행기·프롬프트·확장 카드가 require
  "evidence-challenge.js", // 근거 재확인(증분 4): codex-bridge가 발송·판정에 require — 누락 시 설치본 로드 불능
  "citation-check.js", // [HARNESS-STRUCTURE-2026-09-11 §B1] 인용 대조(순수 계층) — codex-bridge flagEvidence·evidenceInfoLine이 require(try/catch라 누락 시 조용히 비활성 — 배포 편입 필수)
  "map-rotation.js", // [HARNESS-STRUCTURE §B2 (2)(3)] 지도 칸 회전(사실 전이·교체·보상) — map-enrich 가 lazy require(누락 시 조용히 비활성 — 배포 편입 필수)
  "rules-flow.js", // [HARNESS-STRUCTURE §B3 · D4] 수칙 흐름 4칸 자료(순수 계산) — 확장 개요 패널이 require
  "user-words.js", // [RULE-SUPPLY 묶음 2-나] 사용자 말 수집(선택지 직접 입력 원문·미분류 대기열) — 훅·약속 상신이 require
  "pasted-text.js", // [RULE-SUPPLY-CORRECTION 묶음 5(G)] 붙여 넣은 글 판별(구조 표지) — user-words·약속 상신 원문 대조가 require
  "classify.js", // [RULE-SUPPLY 묶음 2-나-2] 사용자 말 분류 실행(독립·세 자리 후보) — classify 명령이 require
  "curation.js", // [CURATION v3] 독립 큐레이션(입력 집계·제안기·2단 커밋·잠금) — codex-bridge curate·확장이 require
  "reseat.js", // [RULEBOOK-SEATS 3-7] 수칙서 칸 다시 보기(정리 담당 계열 독립 실행) — codex-bridge curate tick·curate reseat 가 require
  "selector-runner.js", // [Envelope Selector 3a] 선별 실행기 — worker·selector-preview가 require(3a 신설분의 배포 편입 누락을 4b에서 봉합)
  "claude-helper.js", // [AFTER-0.1.104-FIXES 설계 A-1] Claude 도우미 실행기 — selector-runner(self 팔)·contract-inject(실행 파일 위치 기록)가 require
  "preview-gate.js", // [4b 이중 배달] PreToolUse 게이트 — 서고 활성 시 preview 영수증까지 변경 도구 차단
  "session-start.js", // [§4-B ① Claude 쪽] SessionStart 훅 — 시작/재개/압축 시 규약 전달 기록 리셋(다음 프롬프트 전문 재전송)
  // ── 정찰(3트랙) 층 이관(2026-09-16 · 사용자 결정): 마켓 설치본만으로 3트랙이 돌도록 scripts/ 정찰 실행층을 배포 모듈로 —
  //    scripts/ 원위치는 얇은 래퍼(레포 사용자 명령 무회귀). 컴파일 코어 3종은 드라이버와 이름이 겹치지 않게 *-core.js(sync-map-core 패리티).
  "scout-providers.js",
  "scope-package.js",
  "scout-store.js",
  "scope-scout-self.js",
  "scope-scout-deepseek.js",
  "scope-scout-codex.js",
  "scope-target.js",
  "scope-gate.js",
  "scope-map.js",
  "scope-ledger-migrate.js",
  "scope-ledger-backfill.js",
  "scope-ledger-note.js",
  "scope-package-core.js", // out/scope-package.js 사본(scripts/sync-map-core.js --write · --check 패리티)
  "scope-ledger-core.js", // out/scope-ledger.js 사본(scripts/sync-map-core.js --write · --check 패리티)
  "ledger-events-core.js", // out/ledger-events.js 사본(scripts/sync-map-core.js --write · --check 패리티)
];

// 우리가 settings.json에 심는 훅. event → {matcher, script}
const OUR_HOOKS = [
  { event: "UserPromptSubmit", matcher: "", script: "contract-inject.js" },
  { event: "PreToolUse", matcher: "Bash", script: "codex-guard.js" },
  { event: "PreToolUse", matcher: "ExitPlanMode", script: "scout-gate.js" }, // ⑥ 지도 preflight — 3트랙 기본 켜짐(실효 scoutGate·2026-07-09 승격, 2트랙은 관측만)·fail-open·관측 로그
  { event: "PreToolUse", matcher: "Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__.*", script: "preview-gate.js" }, // [4b 이중 배달] 서고 활성 시 preview 영수증까지 변경 도구 지속 차단(MCP=이름으로 읽기/쓰기 구분 불가라 보수 전종)
  { event: "Stop", matcher: "", script: "verify-guard.js" },
  { event: "SessionStart", matcher: "", script: "session-start.js" }, // [§4-B ① Claude 쪽] 압축·재개·시작=규약 전달 기록 리셋
];
// "우리 훅"을 식별하는 파일명(경로·따옴표·node표기 무관하게 basename으로 매칭).
const OUR_SCRIPT_NAMES = ["contract-inject.js", "codex-guard.js", "verify-guard.js", "scout-gate.js", "preview-gate.js", "session-start.js"];

// ── 유틸 ──────────────────────────────────────────────
function log(s) { process.stdout.write(s + "\n"); }
function q(s) { return '"' + s + '"'; }
// 훅 명령 경로는 슬래시로 통일 — cmd/bash/node 모두에서 안전(기존 동작 훅과 동일 표기).
function fwd(s) { return String(s).replace(/\\/g, "/"); }

// 동시 읽기 중 손상 방지: tmp 작성 후 rename만(직접쓰기 폴백 없음). 브릿지와 동일 패턴.
function atomicWrite(file, data) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, data, "utf8");
    for (let i = 0; i < 12; i++) {
      try { fs.renameSync(tmp, file); return true; } catch {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } catch { /* best-effort */ }
      }
    }
  } catch { /* mkdir/tmp 실패 */ }
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  return false;
}

// ⚠ 읽기 실패를 전부 null(=없음)로 접으면 안 된다. 권한 오류·잠금인데 부모 폴더 쓰기는 되는 조합에서
// '빈 설정'으로 병합해 사용자 설정을 백업 없이 지운다(검증 blocker 반례). ENOENT만 부재로 인정하고,
// 그 외 오류는 sentinel(READ_ERR)로 올려 호출부가 중단하게 한다.
const READ_ERR = Symbol("read-error");
function readText(file) {
  try { return fs.readFileSync(file, "utf8"); }
  catch (e) { if (e && e.code === "ENOENT") return null; return READ_ERR; }
}

// 셸을 통해 node 토큰이 실제로 실행되는지 시험(훅 러너와 같은 OS 셸 경유 = shell:true).
function shellRunsNode(nodeToken) {
  try {
    const r = cp.spawnSync(nodeToken + ' -e "process.stdout.write(String(6*7))"', {
      shell: true, encoding: "utf8", timeout: 20000,
    });
    return r.status === 0 && String(r.stdout || "").trim() === "42";
  } catch { return false; }
}

// 훅이 쓸 node 토큰 결정: 절대경로(고정)가 셸에서 되면 그걸, 아니면 PATH의 node.
// 둘 다 셸 검증 실패하면 관례형 `node`로 폴백(예시·동작중 설정과 동일 형태) + verified=false 경고.
function resolveNodeToken() {
  const abs = q(fwd(NODE_BIN));
  if (shellRunsNode(abs)) return { token: abs, how: "절대경로 고정(PATH에 node 없어도 동작)", verified: true };
  if (shellRunsNode("node")) return { token: "node", how: "PATH의 node(절대경로는 셸 검증 실패)", verified: true };
  return { token: "node", how: "PATH의 node(셸 검증 실패 — 관례형으로 폴백)", verified: false };
}

let NODE_TOKEN = null; // resolveNodeToken().token (install 시 1회 결정)
function hookCommand(script) {
  return NODE_TOKEN + " " + q(fwd(path.join(BRIDGE_DIR, script)));
}

// 명령 하나가 "우리 훅"인가 — 경로 경계가 있는 스크립트 파일명으로만 매칭(부분문자열 오탐 방지).
// 예: ".../contract-inject.js"는 매칭, "mycontract-inject.js.bak"이나 인자 속 우연 일치는 비매칭.
// 후행 경계엔 셸 구분자(; & | ) , )도 포함 — `node verify-guard.js; echo x` 같은 복합 명령도 식별.
// [4b] 식별 regex를 OUR_SCRIPT_NAMES에서 파생 — 하드코딩 사본이 목록과 갈리면 재설치가 기존 우리 훅을
// 못 알아보고 중복 등록한다(preview-gate 추가 때 실측된 함정: 재설치 비멱등).
const OUR_SCRIPT_RE = new RegExp("(^|[\\\\/\\s\"'])(" + OUR_SCRIPT_NAMES.map((s) => s.replace(/\.js$/, "")).join("|") + ")\\.js(?=$|[\"'\\s;,&|)])");
function isOurHookCmd(cmd) {
  return OUR_SCRIPT_RE.test(String(cmd || ""));
}
// 그룹에서 '우리 hook 엔트리'만 제거. 같은 그룹에 타인 hook이 섞여 있어도 그건 보존.
// group.hooks가 배열이 아니면(예상 못한 형식) 건드리지 않고 그대로 보존(손실 방지).
// 반환 {group|null, removed}. 모든 엔트리가 우리 것이라 비면 group:null(그룹째 정리).
function stripOurFromGroup(group) {
  if (!group || !Array.isArray(group.hooks)) return { group, removed: 0 };
  const entries = group.hooks;
  const kept = entries.filter((h) => !isOurHookCmd(h && h.command));
  const removed = entries.length - kept.length;
  if (kept.length === 0) return { group: null, removed };
  if (removed === 0) return { group, removed: 0 };
  return { group: Object.assign({}, group, { hooks: kept }), removed };
}

// settings.hooks 형식이 병합 가능한지 검사. null=정상, 문자열=중단 사유(손상 방지).
function checkHooksShape(settings) {
  if (settings.hooks === undefined) return null;
  if (typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) return "settings.hooks가 객체가 아닙니다";
  for (const { event } of OUR_HOOKS) {
    if (settings.hooks[event] !== undefined && !Array.isArray(settings.hooks[event]))
      return `settings.hooks.${event} 가 배열이 아닙니다(예상치 못한 형식)`;
  }
  return null;
}

// 설정에 우리 훅 병합: 타인 훅(같은 그룹 내 포함) 보존, 우리 옛 엔트리만 제거 후 새 명령 그룹 추가.
// ⚠ 이벤트 단위로 1회만 정리 — 훅별로 정리하면 같은 이벤트(PreToolUse)에 우리 훅이 2개일 때
// 두 번째 순회가 첫 번째로 추가한 우리 훅을 지운다(scout-gate 추가 때 발견된 함정 — hook-setup.ts와 동일 수정).
function mergeHooks(settings) {
  settings.hooks = (settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks)) ? settings.hooks : {};
  const byEvent = new Map();
  for (const h of OUR_HOOKS) { if (!byEvent.has(h.event)) byEvent.set(h.event, []); byEvent.get(h.event).push(h); }
  for (const [event, ours] of byEvent) {
    const arr = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
    const cleaned = [];
    for (const g of arr) { const { group } = stripOurFromGroup(g); if (group) cleaned.push(group); }
    for (const { matcher, script } of ours) cleaned.push({ matcher, hooks: [{ type: "command", command: hookCommand(script) }] });
    settings.hooks[event] = cleaned;
  }
  return settings;
}

// 우리 훅 엔트리만 외과적으로 제거(uninstall). 타인 hook은 같은 그룹에 있어도 보존. 빈 그룹/이벤트는 정리.
function removeHooks(settings) {
  if (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) return { settings, removed: 0 };
  let removed = 0;
  for (const { event } of OUR_HOOKS) {
    const arr = settings.hooks[event];
    if (!Array.isArray(arr)) continue;
    const cleaned = [];
    for (const g of arr) { const r = stripOurFromGroup(g); removed += r.removed; if (r.group) cleaned.push(r.group); }
    if (cleaned.length) settings.hooks[event] = cleaned; else delete settings.hooks[event];
  }
  return { settings, removed };
}

function backupSettings() {
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const bak = `${SETTINGS}.bak.${ts}`;
  fs.copyFileSync(SETTINGS, bak);
  return bak;
}

// settings.json을 안전하게 읽는다. {ok, settings, raw, existed}
// 파싱 실패 시 ok=false → 호출부는 절대 덮어쓰지 않는다(손상 방지).
function readSettingsSafe() {
  const raw = readText(SETTINGS);
  if (raw === READ_ERR) return { ok: false, settings: null, raw: null, existed: true, kind: "unreadable", err: "파일을 읽을 수 없음(권한·잠금) — 덮어쓰지 않음" };
  if (raw === null) return { ok: true, settings: {}, raw: null, existed: false };
  if (raw.trim() === "") return { ok: true, settings: {}, raw, existed: true }; // 빈 파일 = {} 취급(백업은 함)
  try {
    const parsed = JSON.parse(raw);
    // JSON 최상위가 객체가 아니면(배열·숫자 등) 병합 불가 — 손상으로 간주(덮어쓰지 않음).
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, settings: null, raw, existed: true, kind: "corrupt", err: "최상위가 JSON 객체가 아님" };
    }
    return { ok: true, settings: parsed, raw, existed: true };
  } catch (e) { return { ok: false, settings: null, raw, existed: true, kind: "corrupt", err: e.message }; }
}

function withDeployLock(fn) { // C-7 9차: wx 파일 잠금 — 검사기(map-cutover)·확장과 동일 프로토콜(".deploy.lock"·wx 원자 생성=신원 동시·read-back fence·자동 탈환 없음[contract-lock v10 결론]). 반환 {ok, why}
  const crypto = require("crypto");
  const lockPath = path.join(BRIDGE_DIR, ".deploy.lock");
  const token = JSON.stringify({ v: 1, pid: process.pid, rnd: crypto.randomBytes(8).toString("hex"), ts: new Date().toISOString() });
  const timeoutMs = Math.max(200, Number(process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS || 5000) || 5000);
  const t0 = Date.now();
  let staleWhy = null;
  for (;;) {
    if (Date.now() - t0 > timeoutMs) return { ok: false, why: staleWhy || ("타임아웃(다른 배포/검사 진행 중): " + lockPath + " — 잠시 후 재실행") };
    let locked = false;
    try { fs.writeFileSync(lockPath, token, { flag: "wx" }); locked = true; }
    catch (e) { if (!e || (e.code !== "EEXIST" && e.code !== "EPERM")) return { ok: false, why: "잠금 오류: " + String((e && e.code) || e) }; }
    if (locked) {
      let back = null;
      try { back = fs.readFileSync(lockPath, "utf8"); } catch { back = null; }
      if (back === token) break; // read-back fence — 실패=삭제 없이 재시도(확인-후-삭제 TOCTOU 폐기)
    } else {
      try {
        const cur = JSON.parse(fs.readFileSync(lockPath, "utf8"));
        const pid = Number(cur && cur.pid);
        if (Number.isInteger(pid) && pid > 0) {
          try { process.kill(pid, 0); staleWhy = null; }
          catch (ke) { if (ke && ke.code === "ESRCH") staleWhy = "잔존 잠금(" + lockPath + " · pid " + pid + " 사망) — pid 사망을 확인했다면 이 파일을 삭제 후 재실행"; }
        }
      } catch { /* 판독 불가/경합 소멸 — 재시도 */ }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  let lockLost = false;
  try { fn(); }
  finally {
    let cur = null;
    try { cur = fs.readFileSync(lockPath, "utf8"); } catch { cur = null; }
    lockLost = cur !== token;
    if (!lockLost) { try { fs.unlinkSync(lockPath); } catch { /* 드묾 — 다음 획득자에게 stale 안내 */ } }
  }
  return lockLost ? { ok: false, why: "임계구역 중 잠금 파일이 외부에서 변경됨 — 설치 상태 재확인 후 재실행 권장" } : { ok: true, why: null };
}

// ── 명령들 ────────────────────────────────────────────
function copyBridge(dryRun) {
  for (const f of BRIDGE_SCRIPTS) {
    const src = path.join(SRC_BRIDGE, f);
    if (!fs.existsSync(src)) {
      log(`❌ 원본 브릿지 파일이 없습니다: ${src}`);
      log("   (설치기는 레포의 bridge/ 옆에서 실행해야 합니다)");
      process.exit(1);
    }
  }
  if (!dryRun) {
    fs.mkdirSync(BRIDGE_DIR, { recursive: true });
    let stampStuck = false;
    const locked = withDeployLock(() => { // 6차 blocker: 복사+manifest를 검사기와 상호 배제(검사 도중 교체 경합 소멸)
    // 확장 자동배치 stamp 제거 = '수동(레포) 설치 모드' 표시 — 확장이 개발자의 최신 수동본을 옛 번들본으로 덮지 않게 한다(src/extension.ts deployBridgeRuntime 대칭).
    // 실행 파일을 하나라도 바꾸기 '전에' 거둔다(구현 검증 2회차): 복사 도중 설치기가 강제로 끝나 표식이 남으면, 남은 잠금이 치워진 뒤 확장이 그 표식을 보고
    // 방금 넣은 실행 파일을 묻지 않고 자기 사본으로 덮는다(경보도 없다). 표식을 거두지 못했으면 아무 파일도 바꾸지 않고 멈춘다.
    try { fs.unlinkSync(path.join(BRIDGE_DIR, ".bridge-deployed-by.json")); } catch { /* 없으면 무시 — 남아 있는지는 바로 아래에서 본다 */ }
    if (fs.existsSync(path.join(BRIDGE_DIR, ".bridge-deployed-by.json"))) { stampStuck = true; return; }
    for (const f of BRIDGE_SCRIPTS) fs.copyFileSync(path.join(SRC_BRIDGE, f), path.join(BRIDGE_DIR, f));
    { // C-7(B2): 배포 manifest — 이 설치가 하나의 세대임을 파일별 지문으로 증명(설치본 실행 cutover의 전수 검사 기준)
      // 5차 blocker: 지문은 복사 '원본'(레포 bridge/) 바이트에서 계산 — 목적지 재판독 금지. 대조↔기록 사이 다른
      // 배포자가 설치본을 교체하는 경합에서 혼합 세대가 정상 manifest로 승인되는 창을 제거한다(경합 시
      // manifest≠디스크 → cutover 전수 대조가 fail-closed로 거부 — 승인이 아니라 거부로 떨어지는 방향).
      const crypto = require("crypto");
      const files = {};
      for (const f of BRIDGE_SCRIPTS) files[f] = crypto.createHash("sha1").update(fs.readFileSync(path.join(SRC_BRIDGE, f))).digest("hex");
      // version: 이 배포 세대의 패키지 버전 — 확장 활성화가 '무수정 설치기 배포본+구세대'를 판별해 마켓 업데이트 때
      // 안전 자동 동기화하는 기준(혼합 설치 드리프트 고착 봉합 2026-08-12). 판독 실패=빈값(자동 동기화 없음 — fail-safe).
      let mVer = ""; try { mVer = String(JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8")).version || ""); } catch { mVer = ""; }
      fs.writeFileSync(path.join(BRIDGE_DIR, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: mVer, ts: new Date().toISOString(), files }, null, 1));
      // 설치 결과 기록의 '임시 판'(D-2026-12-05-install-truth) — 일하는 쪽에 새 세대를 넣은 바로 이 자리에서 '화면 쪽은 아직'이라고 적어 둔다.
      // 설치기가 여기서 끊기면(강제 종료 · 멈춤) 다음에 창이 켜질 때 확장이 '설치가 한쪽만 됐다(끝나기 전에 멈춤)'를 안다. 끝까지 가면 cmdInstall 이 실제 결과로 바꿔 쓴다.
      // 쓰지 못했으면 앞선 설치의 기록을 지운다 — 일하는 쪽이 같은 내용이면 세대 값이 같아, 남은 옛 기록이 이번 설치의 것으로 읽힐 수 있다.
      const provisional = buildInstallResult({ state: "not-updated", why: "interrupted" }, { state: "unchecked", checked: 0, differ: [], target: null }, mVer);
      if (!atomicWrite(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE), JSON.stringify(provisional, null, 1) + "\n")) { try { fs.unlinkSync(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE)); } catch { /* 없으면 무시 */ } }
    }
    });
    if (!locked.ok) { log("❌ 배포 잠금 실패: " + locked.why); process.exit(1); }
    if (stampStuck) { log("❌ 확장이 관리한다는 표식 파일(.bridge-deployed-by.json)을 지우지 못해 실행 파일을 바꾸지 않았습니다 — 그 파일의 권한·잠금을 확인한 뒤 다시 실행하세요."); process.exit(1); }
  }
  log(`✅ 브릿지 파일 ${BRIDGE_SCRIPTS.length}개 → ${BRIDGE_DIR}${dryRun ? "  (미리보기 — 복사 안 함)" : ""}`);
}

// .vsix 후보 중 '우리 확장(codex-bridge-*)'만 골라 최신 버전을 고른다(순수함수 = 테스트 가능).
//  - codex-bridge- 접두로 거르지 않으면 잔재 codex-peek-*.vsix가 사전순으로 뽑히는 버그.
//  - 문자열 정렬은 0.1.9를 0.1.18보다 뒤로 봐 최신을 못 고른다 → semver 숫자 비교.
//  - preferVersion(package.json version) 정확 일치 파일이 있으면 그걸 최우선.
function pickVsix(files, preferVersion) {
  const ours = (files || []).filter((f) => /^codex-bridge-.*\.vsix$/i.test(f));
  if (!ours.length) return null;
  if (preferVersion) { const exact = `codex-bridge-${preferVersion}.vsix`; if (ours.includes(exact)) return exact; }
  const ver = (f) => { const m = f.match(/^codex-bridge-(\d+)\.(\d+)\.(\d+)/); return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0]; };
  return ours.slice().sort((a, b) => {
    const va = ver(a), vb = ver(b);
    for (let i = 0; i < 3; i++) if (va[i] !== vb[i]) return va[i] - vb[i];
    return a < b ? -1 : a > b ? 1 : 0; // 동률이면 이름순(안정)
  }).pop();
}
// '현재 package.json 버전과 정확히 일치하는 vsix'만 인정한다(순수함수 = 테스트 가능).
//  - 설치는 항상 새로 빌드하므로(tryInstallVsix 참고), 이 함수는 '방금 빌드한 현재 버전 vsix'를 집거나,
//    빌드 실패 시 폴백으로 기존 현재 버전 vsix를 찾는 데 쓴다. pickVsix의 '최신으로 폴백'을 그대로 쓰면 버전
//    올린 뒤 옛 vsix를 잡는 사고가 나므로, 파일명이 codex-bridge-(현재버전).vsix와 정확히 일치할 때만 인정한다.
//  - version이 비면(메타 못 읽음) 폴백 동작 유지(pickVsix 결과 그대로) — 하위호환.
function currentVsix(files, version) {
  const picked = pickVsix(files, version);
  if (!picked) return null;
  if (version && picked !== `codex-bridge-${version}.vsix`) return null;
  return picked;
}
// code 설치 명령 문자열 조립(순수함수). ⚠ bare 명령(code)을 따옴표로 감싸면 Windows cmd에서 PATHEXT(.cmd)
// 해석이 깨져 9009로 실패한다(재현 확인). 그래서 경로/공백 있는 실행파일만 따옴표, bare 이름은 그대로.
// vsix 경로는 공백 있어도 되게 항상 따옴표.
function buildInstallCmd(codeCli, vsixPath, platform = process.platform, isFileImpl = isExistingFile) {
  return codeCall(codeCli, ["--install-extension", { path: vsixPath }, "--force"], process.env, platform, isFileImpl).command;
}
// code 를 셸로 부르는 명령 글자와 환경(순수 — 파일이 있는지 보는 일만 isFileImpl 로 받는다). 두 방식이 있고 한 번의 부름에서 둘을 섞지 않는다.
//  · 종전 방식(커밋된 판과 글자 그대로 같은 명령 글 · 환경에 아무것도 더하지 않는다 — env 는 null): 명령을 명령 줄에 적는다(구분자나 빈칸이 있으면 큰따옴표로 묶고 슬래시로 통일 ·
//    이름만 있으면 그대로 — 따옴표로 감싸면 Windows 에서 확장자(.cmd) 해석이 깨진다). 경로 인자도 큰따옴표로 묶어 명령 줄에 적는다. 이름만 있는 명령(PATH 에서 찾는 code · 셸 별칭)과
//    '있는 파일을 가리키지 않는 글'(사용자가 CODE_CLI 에 환경 값 이름을 써서 적은 명령처럼 셸이 풀어야 뜻이 생기는 글)에 쓴다.
//  · 환경 값 방식: 명령이 '실제로 있는 파일을 가리키는 경로'일 때 쓴다. 그 경로와 경로 인자(설치 파일)를 환경 값에 실어 넘기고, 명령 줄에는 그 환경 값의 이름과 고정된 인자만 적는다 —
//    명령 줄에 경로 글자가 하나도 없다. 명령 줄은 셸을 거친다: Windows 의 셸은 큰따옴표 안에서도 퍼센트로 둘러싼 이름을 환경 값으로 바꾸고, 그 밖의 셸은 큰따옴표 안의 달러 ·
//    역따옴표 · 역슬래시를 따로 읽는다 — 있는 파일의 경로에 그런 글자가 있으면 적힌 것과 다른 파일을 부르거나 있는 명령을 찾지 못한다. 환경 값에 실린 글은 셸이 한 번 바꿔 넣을 뿐
//    다시 읽지 않는다. Windows 의 경로는 종전처럼 슬래시로 통일해 싣고, 그 밖의 운영체제는 적힌 그대로 싣는다.
// 구현 검증의 경과: 3회차 — 경로의 글자를 검사해 거르는 방식이 퍼센트 하나가 든 멀쩡한 경로를 버렸고 연결을 푼 실제 경로는 검사하지 못했다. 4회차 — 모든 경로 꼴의 명령을 환경 값에
// 실었더니 사용자가 환경 값 이름을 써서 적은 CODE_CLI 를 셸이 풀지 못했고, 명령 경로만 환경 값에 싣고 설치 파일 경로는 명령 줄에 남겨 새 환경 값이 그 경로의 해석을 바꿨다.
// parts = 인자들: 글자(고정 인자) 또는 { path }(경로 인자 — 지금은 설치 파일 하나뿐이다).
const CODE_CLI_ENV = "CODEX_BRIDGE_CODE_CLI";
const VSIX_ENV = "CODEX_BRIDGE_VSIX";
function isExistingFile(p) { try { return fs.statSync(String(p)).isFile(); } catch { return false; } }
function codeCall(codeCli, parts, baseEnv = process.env, platform = process.platform, isFileImpl = isExistingFile) {
  const s = String(codeCli);
  if (!/[\\/]/.test(s) || !isFileImpl(s)) {
    const codeTok = /[\\/\s]/.test(s) ? q(fwd(s)) : s;
    return { command: [codeTok, ...parts.map((p) => (typeof p === "string" ? p : q(fwd(p.path))))].join(" "), env: null };
  }
  const ref = (name) => (platform === "win32" ? `"%${name}%"` : `"$${name}"`);
  const val = (p) => (platform === "win32" ? fwd(p) : String(p));
  const env = Object.assign({}, baseEnv, { [CODE_CLI_ENV]: val(s) });
  const args = parts.map((p) => { if (typeof p === "string") return p; env[VSIX_ENV] = val(p.path); return ref(VSIX_ENV); });
  return { command: [ref(CODE_CLI_ENV), ...args].join(" "), env };
}
// 그 부름의 선택값(순수) — 환경은 환경 값 방식일 때만 넣는다(종전 방식은 커밋된 판과 같은 선택값이다).
function codeSpawnOptions(call, timeout) {
  const o = { shell: true, encoding: "utf8", timeout };
  if (call && call.env) o.env = call.env;
  return o;
}
// `code --list-extensions --show-versions`의 한 줄(`publisher.name@1.2.3`)에서
// 우리 확장의 현재 버전만 안전하게 뽑는다. 같은 버전을 실행 중인 채 `--force`로
// 덮으면 VS Code가 기존 폴더부터 지운 뒤 재시작 요구로 멈출 수 있으므로 사전 확인에 쓴다.
function installedExtensionVersionFromList(output, extensionId) {
  const wanted = String(extensionId || "").trim().toLowerCase();
  if (!wanted) return null;
  for (const raw of String(output || "").split(/\r?\n/)) {
    const line = raw.trim();
    const at = line.lastIndexOf("@");
    if (at <= 0) continue;
    if (line.slice(0, at).toLowerCase() === wanted) return line.slice(at + 1).trim() || null;
  }
  return null;
}
function installedExtensionState(codeCli, extensionId, spawnSyncImpl = cp.spawnSync) {
  const call = codeCall(codeCli, ["--list-extensions", "--show-versions"]);
  try {
    const r = spawnSyncImpl(call.command, codeSpawnOptions(call, 30000));
    if (!r || r.status !== 0) return { ok: false, version: null };
    return { ok: true, version: installedExtensionVersionFromList(r.stdout, extensionId) };
  } catch {
    return { ok: false, version: null };
  }
}

// 같은 버전의 새 소스를 `code --install-extension --force`로 밀어 넣으면, 실행 중인 VS Code가
// 기존 확장 폴더를 먼저 지운 뒤 재시작 대기 상태에 들어갈 수 있다. 버전 숫자를 억지로 올리지 않고도
// GitHub 설치 묶음을 적용할 수 있도록, 현재 CLI가 실제로 쓰는 extensions 폴더를 좁게 찾은 뒤
// 런타임 파일만 백업·대조하며 덮는다. `.vsixmanifest` 등 VS Code 소유 파일은 건드리지 않는다.
// 그 명령의 VS Code 가 홈 폴더 아래에 쓰는 자료 폴더의 이름(.vscode · .vscode-insiders 등). 제품을 가르는 것은 그 VS Code 자신이 적어 둔 제품 정보다 — 프로그램 폴더의 product.json 에 적힌
// dataFolderName 을 읽는다(명령이 <프로그램 폴더>/bin 아래에 있을 때의 두 자리: resources/app 아래 · macOS 는 명령이 app/bin 아래라 바로 위). 그 파일이 없으면(명령이 프로그램 폴더 밖의
// 대리 파일인 경우 등) 이름으로 가린다: 명령 파일의 이름이나 그 프로그램 폴더의 이름에 insiders 가 있을 때만 Insiders 로 본다 — 그 위의 폴더 이름은 제품과 무관하다(구현 검증 4회차:
// 명령 경로 전체에서 그 글자를 찾아, 상위 폴더 이름에 insiders 가 든 자리의 일반판을 Insiders 로 보고 다른 폴더에서 설치본을 찾았다). 그 파일을 끝내 읽지 못했거나 글이 깨져
// 있어도 이름으로 가린다(이 조각을 넣기 전의 가리기에서 상위 폴더 이름만 뺀 것 — 읽지 못했다고 홈의 자리를 후보에서 빼면 종전에 되던 설치가 멈춘다).
function dataFolderNameFor(codeCli, fsImpl = fs) {
  const cli = path.resolve(String(codeCli));
  const root = path.dirname(path.dirname(cli));
  for (const f of [path.join(root, "resources", "app", "product.json"), path.join(root, "product.json")]) {
    const text = probeSync(() => fsImpl.readFileSync(f, "utf8"));
    if (!text.ok) { if (text.missing) continue; break; }
    let n = null;
    try { n = JSON.parse(text.value).dataFolderName; } catch { n = null; }
    if (typeof n === "string" && /^\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) return n;
    break; // 제품 정보를 끝내 읽지 못했거나 · 글이 깨졌거나 · 그 이름이 없거나 쓸 수 없는 꼴이다 — 이름으로 가린다
  }
  return /insiders/i.test(path.basename(cli)) || /insiders/i.test(path.basename(root)) ? ".vscode-insiders" : ".vscode";
}
function extensionRootCandidates(codeCli, env = process.env, home = HOME, fsImpl = fs) {
  const out = [];
  const add = (p) => { if (p) { const abs = path.resolve(String(p)); if (!out.includes(abs)) out.push(abs); } };
  if (env.CODEX_BRIDGE_EXTENSIONS_DIR) return [path.resolve(String(env.CODEX_BRIDGE_EXTENSIONS_DIR))];
  const cli = String(codeCli || "");
  // bare `code`만으로는 PATH의 어느 설치본을 실행했는지 여기서 증명할 수 없다. 잘못된 다른
  // VS Code를 덮는 것보다 명시 위치를 요구하며 실패하는 편이 안전하다(resolveCodeCli는 정상
  // 자동탐지에서 bare 명령을 실제 실행 파일 절대경로로 바꿔 이 경로에 넘긴다).
  if (!/[\\/]/.test(cli)) return [];
  // 버전을 조회한 바로 그 CLI에서 유도한 포터블 루트를 항상 먼저 쓴다. VSCODE_CWD/PORTABLE은
  // 다른 열린 창의 값일 수 있으므로 여기서 독립 후보로 섞지 않는다(A CLI 확인→B 폴더 갱신 방지).
  add(path.join(path.dirname(path.dirname(path.resolve(cli))), "data", "extensions"));
  add(path.join(home, dataFolderNameFor(cli, fsImpl), "extensions"));
  return out;
}

// 파일 조회를 해 보고 답을 셋으로 가른다(동기): 됐다 { ok: true, value } · 없다 { ok: false, missing: true }(그 자리에 없다는 답 — ENOENT · ENOTDIR) ·
// 모른다 { ok: false, missing: false }(다른 이유로 실패 — 잠겨 있거나 권한이 없거나). '없다'가 아닌 실패는 잠깐 뒤 다시 해 본다(다섯 번까지 — 잠깐 잠긴 파일은 스스로 넘어간다).
// '모른다'를 '없다'로 뭉개면 읽지 못한 폴더를 건너뛰고 다른 폴더의 설치본을 고르게 된다(구현 검증 2회차: 목록을 물은 폴더를 한 번 읽지 못하자 다른 폴더의 설치본을 덮고 '같다'고 했다).
function probeSync(fn, tries = 5, waitMs = 50) {
  for (let i = 0; i < tries; i++) {
    try { return { ok: true, value: fn() }; }
    catch (e) {
      if (e && (e.code === "ENOENT" || e.code === "ENOTDIR")) return { ok: false, missing: true };
      if (i < tries - 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
  return { ok: false, missing: false };
}
// 후보 폴더들을 차례로 보아 그 확장의 그 버전이 깔린 폴더를 찾는다. 없는 후보는 건너뛴다(종전 그대로). 읽지 못한 후보 — 폴더 목록을 끝내 읽지 못했거나, 그 안의 어느 확장 폴더의
// 정보 파일을 끝내 읽지 못했는데(또는 읽은 글이 깨져 있는데) 그 후보에서 맞는 것을 찾지 못한 경우 — 를 만나면 다음 후보로 넘어가지 않고 '찾지 못함'으로 끝낸다:
// 그 후보에 설치본이 있는지 없는지 모르는 채로 다른 폴더의 설치본을 고르지 않는다. fsImpl = 시험이 실패를 넣어 보는 자리.
function findInstalledExtensionDir(roots, extensionId, version, fsImpl = fs) {
  const wantedId = String(extensionId || "").toLowerCase();
  const wantedVersion = String(version || "");
  for (const root of roots || []) {
    const list = probeSync(() => fsImpl.readdirSync(root, { withFileTypes: true }));
    if (!list.ok) { if (list.missing) continue; return null; }
    let unsure = false;
    const matches = [];
    for (const ent of list.value) {
      if (!ent.isDirectory() || ent.isSymbolicLink()) continue;
      const dir = path.join(root, ent.name);
      const text = probeSync(() => fsImpl.readFileSync(path.join(dir, "package.json"), "utf8"));
      if (!text.ok) { if (!text.missing) unsure = true; continue; }
      let meta;
      try { meta = JSON.parse(text.value); } catch { unsure = true; continue; }
      const id = meta && meta.publisher && meta.name ? `${meta.publisher}.${meta.name}`.toLowerCase() : "";
      if (id !== wantedId || String(meta.version || "") !== wantedVersion) continue;
      matches.push({ dir, exact: ent.name.toLowerCase() === `${wantedId}-${wantedVersion}` });
    }
    matches.sort((a, b) => Number(b.exact) - Number(a.exact) || a.dir.localeCompare(b.dir));
    if (matches.length) return matches[0].dir;
    if (unsure) return null;
  }
  return null;
}

function walkFiles(root, rel = "") {
  const dir = path.join(root, rel);
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const ent of entries) {
    const child = path.join(rel, ent.name);
    if (ent.isDirectory() && !ent.isSymbolicLink()) out.push(...walkFiles(root, child));
    else if (ent.isFile()) out.push(child);
  }
  return out;
}

function sameVersionOverlayEntries(sourceRoot) {
  const pairs = [];
  const add = (sourceRel, targetRel = sourceRel) => {
    if (fs.existsSync(path.join(sourceRoot, sourceRel))) pairs.push({ sourceRel, targetRel });
  };
  // 진입 파일(out/extension.js)은 다른 파일을 모두 넣은 뒤 마지막에(package.json 바로 앞) 넣는다 — 복사 도중 끊기면 '새 진입 파일이 아직 없는 새 모듈을 부르는' 상태가 되어
  // 확장이 아예 켜지지 않는다(구현 검증 지적). 옛 진입 파일은 이미 있는 파일만 부르므로 켜지기는 하고, 설치 결과 기록의 임시 판이 '설치가 끝나기 전에 멈췄다'를 알린다.
  const outRels = walkFiles(path.join(sourceRoot, "out")).filter((p) => !p.endsWith(".map"));
  for (const rel of outRels.filter((p) => p !== "extension.js")) add(path.join("out", rel));
  for (const rel of BRIDGE_SCRIPTS) add(path.join("bridge", rel));
  add(path.join(".agents", "plugins", "marketplace.json"));
  add(path.join("codex-plugin", "codex-peek", ".codex-plugin", "plugin.json"));
  add(path.join("codex-plugin", "codex-peek", "scripts", "codex-hook-launcher.js"));
  add("verify-envelope.json");
  add(path.join("docs", "icon.png"));
  add(path.join("docs", "README.en.md"), "readme.md");
  add("LICENSE", "LICENSE.txt");
  if (outRels.includes("extension.js")) add(path.join("out", "extension.js"));
  add("package.json"); // 활성화 메타는 런타임 파일이 모두 복사된 뒤 마지막에 교체한다.
  return pairs;
}

// 파일 하나를 통째로 바꿔 넣는다 — 같은 폴더의 임시 파일에 쓰고 바이트를 대조한 뒤 대상 이름으로 바꾼다. 대상에 직접 쓰지 않으므로 도중에 끝나도 대상은 옛 내용이거나 새 내용이다
// (빈 파일이 남지 않는다). 실패하면 임시 파일을 지우고 던진다. 같은 버전 덮어 넣기의 '넣기'와 '되돌리기'가 함께 쓴다(구현 검증 2 · 3회차).
function replaceFileWhole(dst, payload, label) {
  const tmp = dst + ".cb-new-" + process.pid;
  try {
    fs.writeFileSync(tmp, payload);
    if (!payload.equals(fs.readFileSync(tmp))) throw new Error(`복사 대조 실패: ${label}`);
    fs.renameSync(tmp, dst);
  } catch (e) { try { fs.unlinkSync(tmp); } catch { /* 없으면 무시 */ } throw e; }
}
function overlaySameVersionExtension(sourceRoot, targetDir, expectedId, expectedVersion, backupParent) {
  let srcMeta, dstMeta;
  try {
    srcMeta = JSON.parse(fs.readFileSync(path.join(sourceRoot, "package.json"), "utf8"));
    dstMeta = JSON.parse(fs.readFileSync(path.join(targetDir, "package.json"), "utf8"));
    if (fs.lstatSync(targetDir).isSymbolicLink()) throw new Error("설치 폴더가 심볼릭 링크임");
  } catch (e) { return { ok: false, why: `메타데이터 판독 실패: ${e.message}` }; }
  const srcId = srcMeta.publisher && srcMeta.name ? `${srcMeta.publisher}.${srcMeta.name}` : "";
  const dstId = dstMeta.publisher && dstMeta.name ? `${dstMeta.publisher}.${dstMeta.name}` : "";
  if (srcId.toLowerCase() !== String(expectedId || "").toLowerCase() || dstId.toLowerCase() !== srcId.toLowerCase()
      || String(srcMeta.version || "") !== String(expectedVersion || "") || String(dstMeta.version || "") !== String(expectedVersion || "")) {
    return { ok: false, why: "확장 ID 또는 버전이 일치하지 않음" };
  }
  const entries = sameVersionOverlayEntries(sourceRoot);
  if (!entries.some((e) => e.targetRel === path.join("out", "extension.js")) || !entries.some((e) => e.targetRel === path.join("bridge", "codex-bridge.js"))) {
    return { ok: false, why: "컴파일된 핵심 파일(out/extension.js 또는 bridge/codex-bridge.js)이 없음" };
  }
  let backupDir;
  try {
    const parent = backupParent || os.tmpdir();
    fs.mkdirSync(parent, { recursive: true });
    backupDir = fs.mkdtempSync(path.join(parent, `codex-bridge-extension-${expectedVersion}-backup-`));
  } catch (e) { return { ok: false, why: `백업 폴더 생성 실패: ${e.message}` }; }
  const existed = [], created = [];
  try {
    const rootReal = fs.realpathSync(targetDir);
    for (const { sourceRel, targetRel } of entries) {
      const src = path.join(sourceRoot, sourceRel);
      const dst = path.join(targetDir, targetRel);
      let payload = fs.readFileSync(src);
      if (targetRel === "package.json" && Object.prototype.hasOwnProperty.call(dstMeta, "__metadata")) {
        // VS Code가 설치 시 덧붙인 관리 메타데이터는 소스 package.json에 없다. 새 확장 메타와
        // 결합해 보존해야 이후 업데이트/진단에서 불완전 설치로 보이지 않는다.
        const mergedMeta = Object.assign({}, srcMeta, { __metadata: dstMeta.__metadata });
        payload = Buffer.from(JSON.stringify(mergedMeta, null, "\t") + "\n", "utf8");
      }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const parentReal = fs.realpathSync(path.dirname(dst));
      if (parentReal !== rootReal && !parentReal.startsWith(rootReal + path.sep)) throw new Error(`설치 폴더 밖 경로 거부: ${targetRel}`);
      const had = fs.existsSync(dst);
      let bak = null;
      if (had) {
        if (fs.lstatSync(dst).isSymbolicLink()) throw new Error(`심볼릭 링크 파일 거부: ${targetRel}`);
        bak = path.join(backupDir, targetRel);
        fs.mkdirSync(path.dirname(bak), { recursive: true });
        fs.copyFileSync(dst, bak);
      }
      // 대상 파일은 같은 폴더의 임시 파일에 완성·대조한 뒤 바꿔 넣는다(구현 검증 2회차) — 대상에 직접 쓰면 '비우기'와 '쓰기' 사이에 설치기가 끝났을 때 0바이트 파일이 남는다
      // (진입 파일이면 확장이 켜지지 않는다). 바꿔 넣기는 파일마다 한 번에 일어나므로, 도중에 끊겨도 각 파일은 옛 것이거나 새 것이다.
      replaceFileWhole(dst, payload, targetRel);
      // 되돌릴 목록에는 '실제로 바꿔 넣은' 파일만 넣는다(구현 검증 3회차) — 바꿔 넣기가 실패한 파일은 옛 내용 그대로이므로 되돌릴 것이 없다(되돌린다며 다시 쓰다 끊기면 오히려 망가진다).
      if (had) existed.push({ dst, bak }); else created.push(dst);
      if (!payload.equals(fs.readFileSync(dst))) throw new Error(`복사 대조 실패: ${targetRel}`);
    }
    return { ok: true, count: entries.length, backupDir };
  } catch (e) {
    for (const dst of created.reverse()) { try { fs.unlinkSync(dst); } catch { /* best-effort rollback */ } }
    // 되돌리기도 바꿔 넣기로 한다 — 대상에 직접 복사하면 되돌리는 도중에 끝났을 때 빈 파일이 남을 수 있다(구현 검증 3회차)
    for (const { dst, bak } of existed.reverse()) { try { replaceFileWhole(dst, fs.readFileSync(bak), path.basename(dst)); } catch { /* best-effort rollback — 못 되돌린 파일은 새 내용으로 남고 보관 폴더에 옛 내용이 있다 */ } }
    return { ok: false, why: e.message, backupDir };
  }
}

// ── 설치 결과를 사실대로 적기(D-2026-12-05-install-truth) ─────────────────────────────────────
// 이 프로그램은 두 곳에 들어간다 — 뒤에서 실제로 일하는 쪽(BRIDGE_DIR 의 BRIDGE_SCRIPTS)과 화면 쪽(VS Code 확장 폴더).
// 종전에는 화면 쪽을 새 판으로 바꾸지 못한 설치도 끝줄이 '설치 완료'였고(확장 단계가 성공으로 돌아옴) 그 사실이 어디에도 남지 않아,
// 다음에 창이 켜질 때 하네스가 '어느 쪽이 나중 것인지 모른다'고 물을 수밖에 없었다(2026-11-27 · 11-29 실사고).
// 그래서 ① 확장 단계가 '바꿨다 / 못 바꿨다(이유)'를 돌려주고 ② 설치된 확장 폴더를 지금 폴더의 파일과 실제로 견주며
// ③ 끝줄과 설치 결과 기록(BRIDGE_DIR/install-result.json)에 그대로 적는다. 확장은 켜질 때 이 기록을 읽어 '설치가 한쪽만 됐다'를 스스로 안다(src/install-half.ts).
const INSTALL_RESULT_FILE = "install-result.json";
function sha1OfFile(file) {
  try { return require("crypto").createHash("sha1").update(fs.readFileSync(file)).digest("hex"); } catch { return null; }
}
// 화면 쪽 파일의 목록 — 설치 파일(VSIX)에 실리는 것과 같은 규칙이다(.vscodeignore: out/ 맨 위의 컴파일 산출물만 · 작업 산출물 제외).
function screenFileSet(root = __dirname) {
  let names = [];
  try { names = fs.readdirSync(path.join(root, "out"), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); } catch { return []; }
  return names.filter((n) => /\.js$/.test(n) && !/^smoke_/.test(n) && !/\.test\.js$/.test(n)).sort().map((n) => "out/" + n);
}
// 일하는 쪽의 '세대'를 한 값으로 — 설치 기록(deploy-manifest.json)의 파일별 지문 표에서 만든다. 확장도 같은 식으로 계산해(src/install-half.ts bridgeGenerationFp)
// 설치 결과 기록이 '지금 깔려 있는 그 세대'의 것인지 가린다(그 뒤에 일하는 쪽이 다른 판으로 바뀌었으면 이 기록은 더는 그 판의 것이 아니다).
// 이름의 대소문자는 가리지 않는다(확장이 설치 기록의 표를 찾을 때와 같은 규칙) — 확장이 두 벌이 같다고 보고 설치 기록을 자기가 아는 철자로 다시 쓰면 내용은 그대로인데
// 이름의 대소문자만 달라질 수 있고, 글자 그대로 넣으면 그때부터 다른 세대로 읽혀 이 기록으로 더는 말하지 못한다(구현 검증 7회차). 줄(이름:지문)을 만든 뒤에 줄을 정렬한다.
function bridgeGenerationFp(files) {
  const rows = Object.keys(files || {}).map((k) => k.toLowerCase() + ":" + String(files[k]) + "\n").sort();
  return require("crypto").createHash("sha1").update(rows.join("")).digest("hex");
}
// 설치된 확장 폴더가 지금 폴더의 판과 같은가 — 화면 쪽 파일과, 확장이 품은 실행 파일(bridge/)을 함께 견준다. 없거나 읽지 못하면 '다름'으로 센다.
function compareInstalledExtension(sourceRoot, targetDir, bridgeFiles = BRIDGE_SCRIPTS) {
  const screen = screenFileSet(sourceRoot);
  const rels = [...screen, ...bridgeFiles.map((f) => "bridge/" + f)];
  const differ = [];
  for (const rel of rels) {
    const a = sha1OfFile(path.join(sourceRoot, rel)), b = sha1OfFile(path.join(targetDir, rel));
    if (!a || !b || a !== b) differ.push(rel);
  }
  return { checked: rels.length, differ, screenChecked: screen.length }; // screenChecked 0 = 지금 폴더에 화면 쪽 파일이 없어(만들어 둔 것이 없음) 화면 쪽은 견주지 못했다
}
// 확장 단계가 '바꿨다'고 한 경우에만 견준다 — 같은 버전 덮어 넣기는 그 대상 폴더를, 설치 명령은 그 CLI 의 확장 폴더에서 방금 설치한 버전을 찾는다.
// 폴더를 찾지 못하면 '견주지 못함'(unchecked)이다 — 같다고도 다르다고도 하지 않는다. 지금 폴더에 화면 쪽 파일이 없으면 확장이 품은 실행 파일만 견준 것이므로
// '같다'(same)가 아니라 '실행 파일만 같음'(bridge-same)이다 — 화면 쪽을 한 파일도 견주지 않고 같다고 하지 않는다(구현 검증 지적).
function verifyInstalledExtension(ext, sourceRoot = __dirname) {
  const none = { state: "unchecked", checked: 0, differ: [], target: null, screenChecked: 0 };
  if (!ext || ext.state !== "updated") return none;
  let target = ext.target || null;
  if (!target && ext.codeCli && ext.extensionId) target = findInstalledExtensionDir(extensionRootCandidates(ext.codeCli), ext.extensionId, ext.version);
  // 이 확장이 마지막으로 켜졌던 설치본이 따로 있으면(ext.also — alsoUpdateLastActiveCopy 가 다룬 것) 그것도 견준다. 그것이 이번 판과 다르거나 맞췄다고 확인되지 않았으면
  // 견준 결과는 '다름'이다 — '바꿨다 · 같다'고 적으면 그 설치본의 창에 방금 넣은 실행 파일을 옛 판으로 되돌리는 단추가 열린다(구현 검증 4회차).
  const also = ext.also && ext.also.target ? compareInstalledExtension(sourceRoot, ext.also.target) : null;
  // 그 설치본에 한 일이 '맞췄다'가 아니면(다른 버전 · 읽지 못함 · 덮어 넣기 실패) 견준 파일이 같아 보여도 '다름'이다 — 견주는 것은 화면 쪽 파일과 품은 실행 파일뿐이라, 버전이 다르거나
  // 그 밖의 파일(확장의 정보 파일 등)을 쓰지 못한 것은 거기서 드러나지 않는다(구현 검증 5회차: 맞추지 못했다는 결과가 사라져 '설치 완료'로 끝났다).
  // 견줄 자리를 모르는 경우(위치 기록을 끝내 읽지 못함 — target 없음)에도 '맞췄다'가 아니면 '다름'이다(구현 검증 9회차).
  const alsoBad = !!(ext.also && ext.also.state !== "updated");
  // 맞추지 못한 까닭은 파일 차이로 세지 않고 따로 싣는다(alsoWhy — 그 설치본에 한 일의 이름). differ 에는 실제로 내용이 다른 파일만 든다
  // (구현 검증 6회차: 까닭을 차이 목록에 한 줄로 넣어, 다른 파일이 하나도 없는데 끝줄이 '파일 1개가 다르다'고 했다).
  const alsoWhy = alsoBad ? String(ext.also.state) : null;
  const alsoDiffer = also ? also.differ : [];
  if (!target) return alsoDiffer.length || alsoBad ? { state: "differs", checked: also ? also.checked : 0, differ: alsoDiffer, target: null, screenChecked: also ? also.screenChecked : 0, alsoWhy } : none;
  const c = compareInstalledExtension(sourceRoot, target);
  const differ = [...c.differ, ...alsoDiffer];
  return { state: differ.length || alsoBad ? "differs" : (c.screenChecked ? "same" : "bridge-same"), checked: c.checked, differ, target, screenChecked: c.screenChecked, alsoWhy };
}
// 설치 결과 기록의 내용(순수 — 시험이 직접 부른다). bridgeFp = 이번에 일하는 쪽에 넣은 세대 · screen = 이번 설치가 화면 쪽에 넣으려던 파일의 지문.
function buildInstallResult(ext, verify, version, sourceRoot = __dirname, bridgeFiles = BRIDGE_SCRIPTS, nowIso = new Date().toISOString()) {
  const files = {};
  for (const f of bridgeFiles) files[f] = sha1OfFile(path.join(sourceRoot, "bridge", f));
  const screen = {};
  for (const rel of screenFileSet(sourceRoot)) { const h = sha1OfFile(path.join(sourceRoot, rel)); if (h) screen[rel] = h; }
  return {
    schema: "install-result-v1", ts: nowIso, version: String(version || ""),
    bridgeFp: bridgeGenerationFp(files),
    ext: { step: ext && ext.state === "updated" ? "updated" : "not-updated", why: (ext && ext.why) || null, verified: verify.state, differ: verify.differ.length, staleBuild: !!(ext && ext.staleBuild) },
    screen: Object.keys(screen).length ? screen : null,
  };
}
// 확장을 못 바꾼 이유와 할 일(끝줄용) — 열쇠는 tryInstallVsix 가 돌려주는 why.
const EXT_WHY_TEXT = {
  "no-toolchain": ["확장을 만들 도구도, 함께 온 설치 파일(VSIX)도 없습니다.", "'npm install' 을 먼저 실행한 뒤 설치를 다시 돌려 주세요."],
  "build-failed": ["확장 만들기(빌드)가 실패했고, 남아 있는 설치 파일(VSIX)도 없습니다.", "'npm install' 을 실행한 뒤 설치를 다시 돌려 주세요."],
  "vsix-missing": ["설치할 확장 파일(VSIX)을 찾지 못했습니다.", "'npm install' 을 실행한 뒤 설치를 다시 돌려 주세요."],
  "cli-not-found": ["VS Code 명령(code)을 찾지 못했습니다.", "VS Code 안의 터미널에서 설치를 다시 돌리거나, 환경변수 CODE_CLI 에 code 실행 파일 경로를 넣고 다시 돌려 주세요."],
  "list-unreadable": ["VS Code 에 설치된 확장 목록을 읽지 못했습니다.", "VS Code 를 완전히 닫았다가 다시 연 뒤 설치를 다시 돌려 주세요."],
  "install-failed": ["확장 설치 명령이 실패했습니다.", "위에 나온 오류를 확인한 뒤 설치를 다시 돌려 주세요."],
  "target-checkout": ["VS Code 가 쓰는 확장 폴더가 저장소의 작업 사본(.git 이 있음)이라 설치기가 덮지 않았습니다.", "그 작업 사본은 직접 맞춰 주세요 — 설치기는 작업 사본의 파일을 덮지 않습니다."],
};
// 이 확장이 마지막으로 켜졌던 설치본을 맞추지 못한 까닭과 할 일(끝줄용) — 열쇠는 alsoUpdateLastActiveCopy 가 돌려주는 state(확장 만들기가 실패한 채 진행한 설치는 끝줄이 따로 적는다).
const ALSO_WHY_TEXT = {
  // 다른 버전: 터미널에서 설치를 다시 돌려도 그 설치본은 바뀌지 않는다(설치 명령은 자기 확장 폴더에만 넣는다 — 구현 검증 7회차: 다시 돌리라고 해 같은 안내가 되풀이됐다). 그 창 안의 설치 명령은 그 창이 쓰는 자리에 넣는다.
  "other-version": ["이 확장이 마지막으로 켜졌던 자리의 설치본은 다른 버전이라 이번 설치가 바꾸지 않았습니다.", "그 설치본을 쓰는 VS Code 창에서 명령 '확장: VSIX에서 설치'로 이 폴더의 설치 파일(.vsix)을 골라 넣어 주세요 — 터미널에서 설치를 다시 돌려도 그 설치본은 바뀌지 않습니다."],
  "protected": ["이 확장이 마지막으로 켜졌던 자리의 설치본은 저장소의 작업 사본(.git 이 있음)이라 이번 설치가 쓰지 않았습니다.", "그 작업 사본은 직접 맞춰 주세요 — 설치기는 작업 사본의 파일을 덮지 않습니다."],
  "linked": ["이 확장이 마지막으로 켜졌던 자리의 설치본은 다른 곳으로 이어진 연결이라 이번 설치가 쓰지 않았습니다.", "그 연결이 가리키는 폴더는 직접 맞춰 주세요 — 설치기는 연결 너머의 파일을 덮지 않습니다."],
  "foreign": ["이 확장이 마지막으로 켜졌던 자리의 설치본은 폴더 이름이 설치된 확장의 꼴이 아니라(직접 둔 폴더로 보고) 이번 설치가 쓰지 않았습니다.", "그 폴더는 직접 맞춰 주세요 — 설치기는 자기가 넣지 않은 폴더의 파일을 덮지 않습니다."],
  // 직접 정한 확장 폴더 밖: 확장 폴더 지정을 빼고 다시 돌리라고 하지 않는다 — 그 폴더가 설치기가 찾는 자리(폴더째 쓰는 자리 · 홈의 자리) 밖이면 지정을 빼는 순간 대상을 찾지 못해
  // 지정과 해제를 오가게 된다(구현 검증 11회차). 그 창 안의 설치 명령은 어느 배치에서도 그 창이 쓰는 자리에 넣는다.
  "outside": ["이 확장이 마지막으로 켜졌던 자리의 설치본은 직접 정한 확장 폴더 밖에 있어 이번 설치가 쓰지 않았고, 이번 판과 같다고 확인되지 않았습니다.", "그 설치본을 쓰는 VS Code 창에서 명령 '확장: VSIX에서 설치'로 이 폴더의 설치 파일(.vsix)을 골라 넣어 주세요."],
  "failed": ["이 확장이 마지막으로 켜졌던 자리의 설치본에 덮어 넣지 못했습니다.", "설치를 다시 돌려 주세요. 그래도 같으면 VS Code 를 완전히 닫았다가 다시 연 뒤 돌려 주세요."],
  "unsure": ["이 확장이 마지막으로 켜졌던 자리의 설치본을 읽지 못해 맞추지 못했습니다.", "설치를 다시 돌려 주세요. 그래도 같으면 VS Code 를 완전히 닫았다가 다시 연 뒤 돌려 주세요."],
};
// 화면 쪽이 이번 설치의 판이 아닌가 — 못 바꿨거나, 바꿨다고 했지만 견주니 다르다.
function screenBehind(ext, verify) { return !ext || ext.state !== "updated" || (!!verify && verify.state === "differs"); }
// 그때 미리 알릴 것: 창을 다시 열면 덮는 단추가 보일 수 있다 — 이 판보다 앞서 설치된 옛 화면은 설치 결과 기록을 읽지 못해 종전처럼 그 단추('실행부 맞추기')를 낸다.
// 그 단추는 일하는 쪽의 실행 파일을 그 창(화면 쪽)이 가진 파일로 바꾼다 — 어느 쪽이 나중 것인지는 말하지 않는다(같은 번호의 판끼리는 설치기도 모른다 · 구현 검증 2회차 보완).
const DONT_PRESS = "   창을 다시 열었을 때 '실행부 맞추기'나 '화면 쪽 것으로 맞추기' 단추가 보여도 누르지 마세요 — 그 단추는 방금 넣은 실행 파일을 그 창(화면 쪽)이 가진 파일로 바꿉니다. 이번 설치를 마치려면 설치를 다시 돌려 주세요.";
// 다시 돌려도 달라지지 않는 까닭(설치기가 일부러 쓰지 않는 자리 · 설치 명령이 닿지 않는 자리)에서는 '다시 돌려 주세요'를 붙이지 않는다 — 단추 주의만 남긴다
// (구현 검증 8회차: 할 일 줄은 다시 돌려도 바뀌지 않는다고 하는데 두 줄 뒤에서 다시 돌리라고 했다).
const DONT_PRESS_NO_RERUN = DONT_PRESS.replace(" 이번 설치를 마치려면 설치를 다시 돌려 주세요.", "");
const NO_RERUN_WHY = new Set(["other-version", "protected", "linked", "foreign", "outside", "target-checkout"]);
// '설치 미완료'로 끝날 때 덧붙일 줄(순수) — 일하는 쪽은 이미 새 판으로 바뀌었으므로, 화면 쪽이 그 판이 아니면 같은 주의가 필요하다(구현 검증 2회차: 미완료 길에는 그 줄이 없었다).
function installIncompleteLines(ext, verify) { return screenBehind(ext, verify) ? [DONT_PRESS] : []; }
// 설치 끝줄(순수 — 시험이 직접 부른다). 확장 단계와 점검이 모두 성공으로 돌아온 뒤에만 불린다(실패는 '설치 미완료' 줄이 따로 맡는다).
//  · 화면 쪽을 바꿨고 견준 결과가 같음(또는 견주지 못함) → '설치 완료'
//  · 화면 쪽을 바꿨는데 견주니 다름 · 화면 쪽을 이번에 바꾸지 못함 → '부분 설치'(무엇이 안 됐는지 · 이유 · 할 일)
function installEndLines(ext, verify, claudeNote) {
  const done = `설치 완료. VS Code에서 'Developer: Reload Window'를 한 번 실행해야 새 확장·Codex 훅 상태가 현재 창에 적용됩니다. ${claudeNote}`;
  // 확장 만들기(빌드)가 실패한 채 진행한 경우 — 무엇을 넣었는지는 길에 따라 다르다: 같은 버전 덮어 넣기는 지금 폴더에 있던 파일을 그대로, 설치 명령은 전에 만들어 둔 설치 파일(VSIX)을 넣는다.
  // 어느 쪽이든 방금 고친 소스로 만든 것이라는 보장이 없다 — 그 사실을 끝줄에 적는다.
  const staleText = ext.how === "overlay" ? "확장 만들기(빌드)가 실패해, 지금 폴더에 있던 파일을 그대로 넣었습니다" : "확장 만들기(빌드)가 실패해, 전에 만들어 둔 설치 파일(VSIX)로 설치했습니다";
  // 화면 쪽이 못 바뀐 설치에서 '덮는 단추를 누르지 말라'를 미리 알릴 수 있는 곳은 이 끝줄뿐이다(구현 검증 지적 — 이 판을 처음 넣다가 화면 쪽이 빠진 경우 · 문장은 DONT_PRESS).
  // 지금 폴더의 설치 파일(.vsix)을 그 창에 넣으라는 안내(다른 버전 · 직접 정한 확장 폴더 밖의 할 일)는 그 파일을 이번 설치에서 새로 만들었을 때에만 한다(ext.vsixFresh). 확장 만들기가
  // 실패해 남은 파일이나, 만들 도구 없이 쓴 전부터 있던 파일은 지금 폴더의 판으로 만든 것인지 설치기가 확인하지 못한다 — 그런 파일을 넣으라고 하지 않고, 먼저 새로 만들어 설치를 돌리라고
  // 한다(구현 검증 12회차: 빌드가 실패해 남은 옛 설치 파일을 유일한 복구 방법으로 안내했다 · 13회차: 만들 도구가 없는 폴더의 옛 설치 파일도 그랬고, 그대로 넣으면 그 설치본이 더 옛 판이 된다).
  // 그 할 일의 명령은 개발용 도구까지 받도록 적는다(--include=dev) — 확장을 만드는 도구(typescript · vsce)는 개발용으로 분류돼 있어, 개발용을 빼고 받게 설정된 셸에서는
  // 그냥 npm install 로는 받아지지 않아 같은 안내가 되풀이된다(14회차).
  const staleVsix = ext.state === "updated" && !ext.vsixFresh && (verify.alsoWhy === "other-version" || verify.alsoWhy === "outside");
  const dontPress = !staleVsix && NO_RERUN_WHY.has(ext.state === "updated" ? verify.alsoWhy : ext.why) ? DONT_PRESS_NO_RERUN : DONT_PRESS;
  if (ext.state === "updated" && verify.state !== "differs") {
    const check = verify.state === "same" ? `🔎 설치 확인: 설치된 확장의 파일 ${verify.checked}개가 지금 폴더의 파일과 같습니다.`
      : verify.state === "bridge-same" ? `🔎 설치 확인: 설치된 확장이 품은 실행 파일 ${verify.checked}개는 지금 폴더의 파일과 같습니다. 화면 쪽 파일은 지금 폴더에 만들어 둔 것이 없어 견주지 못했습니다.`
      : "🔎 설치 확인: 확장은 설치했지만, 설치된 확장 폴더를 찾지 못해 파일을 견주지는 못했습니다.";
    const stale = ext.staleBuild ? [`⚠️ ${staleText} — 방금 고친 소스의 내용이 아닐 수 있습니다. 'npm install' 을 실행한 뒤 설치를 다시 돌리는 것을 권합니다.`] : [];
    return ["", check, ...stale, done];
  }
  if (ext.state === "updated") {
    const again = "설치를 다시 돌려 주세요. 그래도 같으면 VS Code 를 완전히 닫았다가 다시 연 뒤 돌려 주세요.";
    // 이 확장이 마지막으로 켜졌던 설치본을 맞추지 못한 경우(verify.alsoWhy)는 그 까닭을 적는다 — 다른 파일의 수는 실제로 다른 파일이 있을 때만 적는다(구현 검증 6회차).
    const also = verify.alsoWhy ? (verify.alsoWhy === "stale-build"
      ? [staleText + " — 그래서 이 확장이 마지막으로 켜졌던 자리의 설치본에는 넣지 않았습니다.", "'npm install --include=dev' 를 실행한 뒤 설치를 다시 돌려 주세요(확장을 만드는 도구까지 받습니다)."]
      : ALSO_WHY_TEXT[verify.alsoWhy] || ALSO_WHY_TEXT.unsure) : null;
    const head = verify.differ.length || !also
      ? `화면 쪽(VS Code 확장)은 지금 폴더의 판과 다릅니다(파일 ${verify.differ.length}개).`
      : "화면 쪽(VS Code 확장) 가운데 이 확장이 마지막으로 켜졌던 자리의 설치본은 이번 판으로 맞추지 못했습니다.";
    return ["",
      "⚠️ 부분 설치 — 뒤에서 일하는 쪽(브릿지·훅)은 지금 폴더의 판으로 바꿨지만, " + head,
      "   이유: " + (also ? also[0] + (staleVsix && ext.staleBuild ? " " + staleText + "." : "") : ext.staleBuild ? staleText + "." : "설치는 끝났지만 설치된 확장의 파일이 지금 폴더의 파일과 다릅니다."),
      "   할 일: " + (staleVsix ? "'npm install --include=dev' 를 실행한 뒤 설치를 다시 돌려 주세요(확장을 만드는 도구까지 받습니다) — 지금 폴더의 설치 파일(.vsix)은 이번 설치에서 새로 만든 것이 아니라서, 이번 판으로 만든 것인지 설치기가 확인하지 못했습니다(확인되지 않은 파일을 그 창에 넣으라고 안내하지 않습니다)." : also ? also[1] : ext.staleBuild ? "'npm install' 을 실행한 뒤 설치를 다시 돌려 주세요." : again),
      // 실제로 다른 파일이 하나도 없으면 '화면이 다른 판으로 돈다'고 단정하지 않는다 — 설치기가 그 설치본을 맞추지 않았다는 것까지만 사실이다(구현 검증 7회차: 내용이 같은데 다른 판으로 돈다고 했다).
      verify.differ.length || !also
        ? "   이대로 두면 화면은 다른 판으로 돌고, 창을 다시 열 때 '설치가 한쪽만 됐다'는 안내가 나올 수 있습니다."
        : "   그 설치본이 이번 판과 같은지는 설치기가 확인하지 못했습니다 — 다르면 그 창을 다시 열 때 '설치가 한쪽만 됐다'는 안내가 나올 수 있습니다.",
      dontPress,
      "   " + claudeNote];
  }
  const t = EXT_WHY_TEXT[ext.why] || ["확장 설치를 끝내지 못했습니다.", "설치를 다시 돌려 주세요."];
  return ["",
    "⚠️ 부분 설치 — 뒤에서 일하는 쪽(브릿지·훅)은 지금 폴더의 판으로 바꿨지만, 화면 쪽(VS Code 확장)은 이번에 바꾸지 못했습니다.",
    "   이유: " + t[0],
    "   할 일: " + t[1],
    "   화면 쪽이 이미 같은 판이거나 VS Code 확장을 쓰지 않는다면 그대로 써도 됩니다. 다른 판이면 창을 다시 열 때 '설치가 한쪽만 됐다'는 안내가 나올 수 있습니다.",
    dontPress,
    "   " + claudeNote];
}

function hasLocalPackageToolchain(root = __dirname) {
  return fs.existsSync(path.join(root, "node_modules", "typescript", "bin", "tsc"))
    && fs.existsSync(path.join(root, "node_modules", "@vscode", "vsce", "vsce"));
}

// 목록을 읽지 못하면 "미설치"로 추측하지 않는다. 그 추측이 동일 버전 강제 교체로 이어져
// 실행 중인 확장 폴더부터 사라진 실제 사고가 있었으므로, 판독 실패는 설치 보류가 정답이다.
function installVsixWithCli(codeCli, vsixPath, extensionId, version, spawnSyncImpl = cp.spawnSync) {
  const installed = installedExtensionState(codeCli, extensionId, spawnSyncImpl);
  if (!installed.ok) return { kind: "list-unreadable", command: null, result: null };
  if (version && installed.version === version) return { kind: "same-version", command: null, result: null };

  const call = codeCall(codeCli, ["--install-extension", { path: vsixPath }, "--force"]);
  const command = call.command;
  let result;
  try { result = spawnSyncImpl(command, codeSpawnOptions(call, 120000)); }
  catch { result = null; }
  return {
    kind: result && result.status === 0 ? "installed" : "install-failed",
    command,
    result,
  };
}
// 주어진 파일 경로에서 위로 올라가며 'bin/<binName>'을 찾는다(예: …/<root>/data/extensions/…/claude.exe → <root>/bin/code.cmd).
// VS Code 포터블/무설치형은 표준 위치에 없으므로, 실행 중인 도구의 경로에서 설치 루트를 역추적하는 신호로 쓴다.
function findRootUpwards(startPath, binName) {
  let d = path.dirname(String(startPath || ""));
  for (let i = 0; i < 12 && d; i++) {
    const cand = path.join(d, "bin", binName);
    if (fs.existsSync(cand)) return cand;
    const up = path.dirname(d);
    if (up === d) break; // 루트 도달
    d = up;
  }
  return null;
}
// (A) '지금 실행 중인 VS Code'의 code 후보 — VS Code가 심는 환경변수/실행 중 바이너리 경로에서 설치 루트를 역추적.
// ★ "어떤 OS든 3줄 설치"가 깨지던 원인: PATH에 code 없는 포터블 VS Code. 이 신호가 있으면 PATH의 다른 code보다 먼저 써야
//   '사용자가 지금 띄운 그 VS Code'에 확장이 깔린다(여러 VS Code 설치 시 엉뚱한 곳에 설치 방지 — Codex 지적 반영).
function vscodeSignalClis(env) {
  env = env || process.env;
  const bin = process.platform === "win32" ? "code.cmd" : "code";
  const list = [];
  const fromRoot = (root) => { if (root) list.push(path.join(root, "bin", bin)); };
  fromRoot(env.VSCODE_CWD);                                                  // 설치 루트(포터블 포함)
  if (env.VSCODE_GIT_ASKPASS_NODE) fromRoot(path.dirname(env.VSCODE_GIT_ASKPASS_NODE)); // Code 실행파일 → 그 폴더가 루트
  if (env.CLAUDE_CODE_EXECPATH) { const up = findRootUpwards(env.CLAUDE_CODE_EXECPATH, bin); if (up) list.push(up); } // …/<root>/data/…/claude.exe
  return [...new Set(list)];
}
// (A2) 확장이 적어 둔 위치(BRIDGE_DIR/vscode-host.json — src/vscode-host.ts · D-2026-12-10-self-execute 조각 가).
// 확장은 정식으로 설치돼 켜질 때마다 자기를 띄운 VS Code 의 실행 파일 · 프로그램 폴더와 자기가 깔린 폴더를 적어 둔다. (A)의 신호는 'VS Code 가 셸에 심어 둔 값'이라
// VS Code 밖의 셸이나 그 값이 없는 셸(이 저장소의 실사고: PowerShell 에서 돌린 2026-11-27 · 11-29 의 설치)에서는 하나도 없다 — 폴더째 쓰는 VS Code 는 (B)의 표준 자리에도 없어
// 설치기가 화면 쪽을 건너뛰고 'VS Code 안에서 다시 돌려 주세요'라고 사용자에게 넘겼다. 그 위치는 확장이 이미 안다. 적어 둔 것이 있으면 설치기가 스스로 찾는다.
// 꼴이 맞지 않거나 읽히지 않으면 null(없는 것과 같다 — 종전의 다른 후보로 간다). 적힌 위치가 지금도 맞는지는 여기서 보지 않는다 — 쓰는 쪽(resolveCodeCli)이 실제로 돌려 본다.
// ★ 기록의 두 가지를 다르게 쓴다. ① VS Code 의 위치(실행 파일 · 프로그램 폴더) = VS Code 를 찾는 데 쓴다. ② 이 확장이 깔린 폴더 = 그 폴더로 VS Code 명령을 이끌지 않는다 —
//   확장을 어느 폴더에 넣을지는 찾은 VS Code 명령이 스스로 정한다(신호로 찾았을 때와 똑같다). 구현 검증 세 번의 결론: 기록은 '마지막으로 켜졌을 때'의 사진이라, 그 사진의 폴더로
//   VS Code 명령을 이끌면 그 뒤에 바뀐 설정(폴더째 쓰는 방식으로 전환 · 셸의 지정)을 옛 값으로 덮게 되고, 밖에서는 사진이 맞는 경우와 틀린 경우를 가를 수 없다.
//   대신 '마지막으로 켜졌던 설치본도 같은 판으로 맞추는 데' 쓴다(lastActiveCopy · alsoUpdateLastActiveCopy): 그 설치본이 방금 바꾼 폴더가 아니고 이번 버전이면 — 확장 폴더를 따로 정해
//   띄우는 VS Code — 그것도 덮어 넣는다(쓰는 대상은 기록에 적힌 그 폴더 하나뿐이다). VS Code 명령의 선택을 바꾸는 것이 아니라 하나를 더 맞추는 것이라, 사진이 낡았어도 손해가 없다(쓰이지 않는 옛 설치본을 한 번 더 맞출 뿐이다).
//   구현 검증 4회차: 그 설치본을 그대로 두고 기본 폴더에만 설치한 뒤 '바꿨다 · 같다'고 적어, 실제로 켜지는 옛 확장 창에 방금 넣은 실행 파일을 옛 판으로 되돌리는 단추가 열렸다.
const VSCODE_HOST_FILE = "vscode-host.json";
// 온전한 경로인가(드라이브 글자나 네트워크 자리부터 · 그 밖의 운영체제는 루트부터). 상대 경로나 드라이브가 빠진 경로는 지금 폴더(지금 드라이브)에 따라 다른 파일을 가리킨다.
function isFullPath(p, platform = process.platform) {
  const s = String(p || "");
  return platform === "win32" ? (/^[A-Za-z]:[\\/]/.test(s) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(s)) : s.startsWith("/");
}
// 그 운영체제의 경로 규칙(인자로 받은 운영체제의 규칙으로 나누고 잇는다 — 돌고 있는 운영체제와 무관하게 같은 답 · 구현 검증: 이름만 바꾸고 경로는 돌고 있는 쪽 규칙으로 나눴다).
const pathOf = (platform) => (platform === "win32" ? path.win32 : path.posix);
// 돌려주는 값: 기록(읽혔고 온전하다) · null(파일이 없음 · 글이 깨짐 · 다른 종류 · 온전하지 않은 경로) · { unreadable: true }(파일은 있는데 끝내 읽지 못함 — 다섯 번 해 본다).
// '끝내 읽지 못함'을 '없음'으로 치지 않는다 — 기록이 있는데 없다고 보면 이 확장이 마지막으로 켜졌던 설치본을 견주지 않게 되어, 그 창에 방금 넣은 실행 파일을 옛 판으로 되돌리는 단추가 열린다
// (구현 검증 9회차: 다시 해 보지도 않아, 한 번의 읽기 실패로 그렇게 됐다). 읽지 못한 기록은 VS Code 를 찾는 데에는 쓰지 못하고(후보 없음), 설치 결과에는 '확인하지 못함'으로 남는다.
function readVscodeHost(dir = BRIDGE_DIR, platform = process.platform, fsImpl = fs) {
  const text = probeSync(() => fsImpl.readFileSync(path.join(dir, VSCODE_HOST_FILE), "utf8"));
  if (!text.ok) return text.missing ? null : { unreadable: true };
  let o = null;
  try { o = JSON.parse(text.value); } catch { return null; }
  if (!o || typeof o !== "object" || o.schema !== "vscode-host-v1") return null;
  const s = (v) => (typeof v === "string" ? v.trim() : "");
  const rec = { execPath: s(o.execPath), appRoot: s(o.appRoot), extensionPath: s(o.extensionPath), extensionId: s(o.extensionId), version: s(o.version) };
  if ((!rec.execPath && !rec.appRoot) || !rec.extensionPath || !rec.extensionId) return null;
  // 적힌 위치는 모두 온전한 경로여야 한다 — 하나라도 아니면 기록 전체를 받지 않는다(구현 검증: 상대 경로가 적힌 기록에서 지금 폴더의 code 가 후보가 되어 PATH 의 정상 후보보다 먼저 골라졌다).
  if ((rec.execPath && !isFullPath(rec.execPath, platform)) || (rec.appRoot && !isFullPath(rec.appRoot, platform)) || !isFullPath(rec.extensionPath, platform)) return null;
  return rec;
}
// 그 기록에서 유도한 code 후보(순수 — 있는지는 보지 않는다). 실행 파일 옆의 bin(Windows · Linux) · 프로그램 폴더에서 두 단계 위의 bin(Windows · Linux 의 resources/app) ·
// 프로그램 폴더 안의 bin(macOS 의 Contents/Resources/app). (A)와 같은 이름(code · code.cmd)만 본다. 경로는 인자로 받은 운영체제의 규칙으로 나누고 잇는다.
function recordedCodeClis(host, platform = process.platform) {
  if (!host || host.unreadable) return [];
  const P = pathOf(platform);
  const bin = platform === "win32" ? "code.cmd" : "code";
  const list = [];
  if (host.execPath) list.push(P.join(P.dirname(host.execPath), "bin", bin));
  if (host.appRoot) {
    list.push(P.join(P.dirname(P.dirname(host.appRoot)), "bin", bin));
    list.push(P.join(host.appRoot, "bin", bin));
  }
  return [...new Set(list)];
}
// 두 경로가 같은 자리인가(연결을 풀어 견준다 — 풀지 못하면 적힌 글로 견준다 · Windows 는 대소문자를 가리지 않는다).
function sameDirLoose(a, b, platform = process.platform, fsImpl = fs) {
  if (!a || !b) return false;
  const real = (p) => { try { return fsImpl.realpathSync(String(p)); } catch { return path.resolve(String(p)); } };
  const x = real(a), y = real(b);
  return platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
}
// 그 확장 폴더(parent) 안에 이번 버전의 설치본이 있고 그것이 이번 판과 같은가 — 읽기만 한다(아무것도 쓰지 않는다). 폴더 이름이 그 버전의 설치 꼴(<게시자.이름>-<버전>…)이고
// 정보 파일의 이름 · 버전이 맞으며 지금 폴더의 파일과 견주어 다른 것이 없을 때에만 참이다. 읽지 못하면 거짓(모르는 것을 '있다'로 치지 않는다).
function siblingHasThisBuild(parent, extensionId, version, sourceRoot = __dirname, fsImpl = fs) {
  const idL = String(extensionId || "").toLowerCase(), ver = String(version || "");
  const want = `${idL}-${ver}`.toLowerCase();
  const list = probeSync(() => fsImpl.readdirSync(parent, { withFileTypes: true }));
  if (!list.ok) return false;
  for (const ent of list.value) {
    if (!ent.isDirectory() || ent.isSymbolicLink() || !ent.name.toLowerCase().startsWith(want)) continue;
    const d = path.join(parent, ent.name);
    const text = probeSync(() => fsImpl.readFileSync(path.join(d, "package.json"), "utf8"));
    if (!text.ok) continue;
    let meta;
    try { meta = JSON.parse(text.value); } catch { continue; }
    const id = meta && meta.publisher && meta.name ? `${meta.publisher}.${meta.name}`.toLowerCase() : "";
    if (id !== idL || String(meta.version || "") !== ver) continue;
    if (compareInstalledExtension(sourceRoot, d).differ.length === 0) return true;
  }
  return false;
}
// 그 폴더가 저장소의 작업 사본인가 — 바로 아래에 .git 이 있는가(폴더든 파일이든). "yes" · "no" · "unsure"(있는지 끝내 확인하지 못함).
// 설치기는 저장소의 작업 사본을 덮지 않는다 — 같은 버전 덮어 넣기의 주 대상이든 마지막으로 켜졌던 설치본이든(구현 검증 6 ~ 8회차).
function checkoutState(dir, fsImpl = fs) {
  const git = probeSync(() => fsImpl.lstatSync(path.join(dir, ".git")));
  return git.ok ? "yes" : git.missing ? "no" : "unsure";
}
// 이 확장이 마지막으로 켜졌던 설치본(기록의 extensionPath — 그 폴더 하나)을 이번 설치가 따로 다뤄야 하는가. 두 물음을 따로 답한다(구현 검증 8회차 — 앞 회차들은 '쓰지 않는다'와
// '볼 것이 없다'를 한데 묶어, 쓰지 않기로 한 설치본이 결과에서 빠질 때마다 그 창에 방금 넣은 실행 파일을 옛 판으로 되돌리는 단추가 열렸다):
//  ① 그 자리에 이 확장이 따로 있는가(알릴 대상인가) — 폴더 이름 · 작업 사본 · 연결 여부와 상관없이, 그 자리의 정보 파일에 적힌 확장 이름으로 본다(연결이면 연결 너머를 읽는다 — 읽기만).
//  ② 설치기가 거기에 써도 되는가 — 실제 폴더이고(연결이 아님) · 저장소의 작업 사본이 아니고(.git 이 없음) · 폴더 이름이 설치된 확장의 꼴(<게시자.이름>-…)일 때만.
// 세 가지도 섞지 않는다(5회차): 설치기가 짐작한 후보 폴더 · VS Code 명령이 실제로 바꾼 폴더(mainTarget — 모르면 null) · 마지막으로 켜졌던 설치본. 견주는 것은 실제로 바꾼 폴더뿐이다 —
// 후보에 들어 있다는 것만으로 '다뤄졌다'고 보지 않는다.
// 돌려주는 값:
//  · { state: "none" } = 따로 볼 것이 없다 — 기록이 없음 · 그 자리가 방금 바꾼 바로 그 폴더(연결이 그리로 이어져도) · 지금 설치를 돌리는 이 폴더 자체 · 없음 · 폴더도 연결도 아님(파일) ·
//    정보 파일이 없음(연결 너머 포함) · 다른 확장 · 다른 버전이거나 읽지 못했는데 그 확장 폴더가 방금 바꾼 폴더와 같은 확장 폴더임(그 안의 버전 바꾸기는 VS Code 명령이 했다 — 치워질
//    옛 버전의 폴더다) · 다른 버전이거나 읽지 못했는데 같은 확장 폴더에 이번 판과 같은 이번 버전의 설치본이 있음(읽어서 확인만 한다).
//  · { state: "match", dir, version } = 따로 다룰 이 확장의 설치본이고 써도 되는 자리다(그 버전 — 이번 버전이면 덮어 넣을 대상 · 다른 버전이면 '다른 버전'으로 알릴 대상).
//  · { state: "linked" | "protected" | "foreign", dir, version } = 따로 다룰 이 확장의 설치본인데 쓰지 않는 자리다 — 다른 곳으로 이어진 연결 · 저장소의 작업 사본(.git 이 있다) ·
//    폴더 이름이 설치된 확장의 꼴이 아님(설치기나 VS Code 가 넣은 폴더가 아니다). 쓰지 않고 '맞추지 않았다'로 알릴 대상이다(여럿에 해당하면 연결 · 작업 사본 · 이름의 차례로 적는다).
//  · { state: "unsure", dir } = 따로 다뤄야 하는지 모른다(끝내 읽지 못했거나 정보 파일이 깨짐).
// 쓰는 대상이 되는 것은 기록에 적힌 그 폴더 하나뿐이다 — 이웃 폴더는 읽기만 한다(5회차: 같은 확장 폴더를 훑어 이름이 설치 꼴이 아닌 이웃의 작업 사본을 골라 덮었다).
// host = 이 설치가 쓸 기록(사용자가 명령이나 확장 폴더를 직접 정했으면 부르는 쪽이 null 을 준다 — 그때는 기록을 쓰지 않는다).
function lastActiveCopy(host, extensionId, version, mainTarget, opts = {}) {
  const fsImpl = opts.fsImpl || fs, platform = opts.platform || process.platform, sourceRoot = opts.sourceRoot || __dirname;
  if (host && host.unreadable) return { state: "unsure", dir: null }; // 기록이 있는데 끝내 읽지 못했다 — 어느 자리인지 모르는 채로 '모름'이다(없는 것으로 치지 않는다 · 9회차)
  if (!host || !host.extensionPath || !extensionId) return { state: "none" };
  const dir = String(host.extensionPath);
  const idL = String(extensionId).toLowerCase(), ver = String(version || "");
  if (mainTarget && sameDirLoose(dir, mainTarget, platform, fsImpl)) return { state: "none" };
  if (sameDirLoose(dir, sourceRoot, platform, fsImpl)) return { state: "none" }; // 지금 설치를 돌리는 이 폴더 자체가 그 설치본이면(확장 폴더 안에서 설치기를 돌린 경우) 일하는 쪽에 넣는 것이 바로 그 설치본의 파일이다
  const st = probeSync(() => fsImpl.lstatSync(dir));
  if (!st.ok && st.missing) return { state: "none" };
  // 그 자리가 다른 곳으로 이어진 연결이면(Windows 의 폴더 연결 포함 — 연결 자체는 폴더가 아니라고 답한다) 연결 너머에는 쓰지 않는다. 읽기만 해서 이 확장의 설치본인지 본다.
  const isLink = st.ok && st.value.isSymbolicLink();
  if (st.ok && !isLink && !st.value.isDirectory()) return { state: "none" };
  // 그 폴더가 저장소의 작업 사본이면(.git 이 있다) 쓰지 않는다 — 사용자가 고친 파일을 덮지 않는다. 있는지 모르면 '모름'이다.
  let isGit = false;
  if (st.ok) {
    const g = checkoutState(dir, fsImpl);
    if (g === "unsure") return { state: "unsure", dir };
    isGit = g === "yes";
  }
  // 폴더 이름이 설치된 확장의 꼴이 아니면 설치기나 VS Code 가 넣은 폴더가 아니다(직접 둔 폴더) — 쓰지 않는다. 이름은 쓰는지를 정할 뿐, 알릴 대상인지는 정하지 않는다
  // (구현 검증 8회차: 이름이 그 꼴이 아닌 자리를 정보 파일도 보지 않고 볼 것이 없다고 넘겨, 버전 꼬리가 없는 이름의 연결에서 되돌리는 단추가 열렸다).
  const shaped = path.basename(dir).toLowerCase().startsWith(idL + "-");
  // 사용자가 확장 폴더를 직접 정한 설치(opts.noWrite)에서는 그 밖의 자리에 쓰지 않는다 — 쓰는 곳은 사용자가 정한 폴더뿐이다. 그래도 알릴 대상이다(outside — 구현 검증 10회차:
  // 그 설치에서 기록을 통째로 보지 않아, 기록으로 찾은 VS Code 로 다른 폴더에 설치한 뒤 옛 판인 그 설치본의 창에 되돌리는 단추가 열렸다).
  const found = (v) => ({ state: isLink ? "linked" : isGit ? "protected" : !shaped ? "foreign" : opts.noWrite ? "outside" : "match", dir, version: v });
  let ownVersion = null; // 읽어 낸 버전(읽지 못했으면 null)
  if (st.ok) {
    const text = probeSync(() => fsImpl.readFileSync(path.join(dir, "package.json"), "utf8"));
    if (!text.ok && text.missing) return { state: "none" };
    if (text.ok) {
      let meta = null;
      try { meta = JSON.parse(text.value); } catch { meta = null; }
      if (meta) {
        const id = meta.publisher && meta.name ? `${meta.publisher}.${meta.name}`.toLowerCase() : "";
        if (id !== idL) return { state: "none" };
        ownVersion = String(meta.version || "");
      }
    }
  }
  if (ownVersion !== null && ownVersion === ver) return found(ownVersion);
  // 여기부터는 다른 버전이거나 읽지 못한 경우다 — 그 확장 폴더가 이미 이번 판을 갖고 있는지를 본다(쓰지 않는다)
  const parent = path.dirname(dir);
  if (mainTarget && sameDirLoose(parent, path.dirname(mainTarget), platform, fsImpl)) return { state: "none" };
  // 같은 확장 폴더에 이번 판과 같은 이번 버전의 설치본이 있으면 볼 것이 없다(읽어서 확인만 한다) — 방금 바꾼 폴더로 찾은 것(mainTarget)이 다른 확장 폴더여도 그렇다: 셸이 확장 폴더를
  // 정해 둔 설치에서는 VS Code 명령이 이 확장 폴더에 넣었는데 설치기는 후보의 다른 폴더(전부터 있던 같은 판)를 방금 바꾼 폴더로 찾는다(구현 검증 10회차: 9회차 뒤에 이 규칙을
  // '방금 바꾼 폴더를 모를 때'로 좁혔더니, 그 설치의 정상적인 버전 올리기가 부분 설치로 바뀌었다 — 좁힌 것을 거뒀다). 그 대신 남는 한계: 그 이웃이 VS Code 가 지우려고 표시해 둔
  // 폴더이면(실제로는 옛 버전이 켜진다) 설치기는 그것을 가려내지 못한다 — 설치기는 VS Code 의 등록 정보를 읽지 않는다(폴더만 본다 · 9회차의 입력 · 보관).
  if (siblingHasThisBuild(parent, extensionId, version, sourceRoot, fsImpl)) return { state: "none" };
  return ownVersion !== null ? found(ownVersion) : { state: "unsure", dir };
}
// 미리보기가 그 설치본에 대해 알릴 한 줄(순수 — 없으면 null). 확장 설치를 할 수 있고(canInstall — 명령을 찾았고 만들 도구나 설치 파일이 있다) 기록의 자리에 설치기가 써도 되는 같은 버전의
// 설치본이 있을 때에만 알린다. 어느 폴더가 '이번 설치가 바꾸는 폴더'가 될지는 미리보기가 짐작하지 않는다 — 규칙을 조건문 그대로 적는다(구현 검증 6 ~ 8회차: 그 폴더를 짐작해 알리던 판은
// 짐작이 실제 설치와 어긋나는 배치가 회차마다 나왔다 — 빈 확장 폴더 · 아직 없는 확장 폴더 · 셸이 정해 둔 확장 폴더). 그 자리가 바로 그 폴더이면 실제 설치는 아무것도 더 하지 않는다.
function previewAlsoLine(canInstall, copy, version) {
  if (!canInstall || !copy || copy.state !== "match" || copy.version !== String(version || "")) return null;
  return `ℹ️  (미리보기) 이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})이 이번 설치가 바꾸는 폴더와 다른 자리이면, 확장 설치 뒤에 그것도 같은 판으로 맞춥니다.`;
}
// 그 설치본도 같은 판으로 맞춘다(확장 단계가 '바꿨다'로 끝난 뒤에만 부른다). 돌려주는 값: null = 할 것이 없다 · { target, state } = 그 설치본에 한 일:
// "updated"(같은 버전이라 덮어 넣었다) · "failed"(덮어 넣지 못했다) · "other-version"(다른 버전이라 덮어 넣을 수 없다) · "unsure"(읽지 못했다) · "protected"(저장소의 작업 사본이라 쓰지 않았다) · "linked"(다른 곳으로 이어진 연결이라 쓰지 않았다) · "foreign"(폴더 이름이 설치된 확장의 꼴이 아니라 쓰지 않았다) ·
// "stale-build"(확장 만들기가 실패한 채 진행한 설치라 넣지 않았다 — opts.staleBuild: 덜 만들어졌을 수 있는 파일을 다른 설치본에까지 퍼뜨리지 않는다).
// "updated" 가 아닌 것들은 '마지막으로 켜졌던 설치본이 이번 판이 아니다(또는 모른다)'라는 뜻이다 — 설치 뒤의 확인(verifyInstalledExtension)이 그 상태를 그대로 받아 '다름'으로 적는다:
// 설치 결과 기록이 '바꿨다 · 같다'가 되지 않아, 그 설치본의 창에 실행 파일을 옛 판으로 되돌리는 단추가 열리지 않는다.
function alsoUpdateLastActiveCopy(copy, extensionId, version, opts = {}) {
  const log = opts.log || (() => {});
  if (!copy || copy.state === "none") return null;
  if (copy.state === "unsure") {
    log(copy.dir
      ? `ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})을 지금 읽지 못해 같은 판으로 맞추지 못했습니다.`
      : "ℹ️  확장이 적어 둔 위치 기록을 지금 읽지 못해, 이 확장이 마지막으로 켜졌던 자리의 설치본을 확인하지 못했습니다.");
    return { target: copy.dir || null, state: "unsure" };
  }
  if (copy.state === "protected") {
    log(`ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})은 저장소의 작업 사본(.git 이 있음)이라 이번 설치가 쓰지 않았습니다 — 같은 판으로 맞추지 않았습니다.`);
    return { target: copy.dir, state: "protected" };
  }
  if (copy.state === "linked") {
    log(`ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})은 다른 곳으로 이어진 연결이라 이번 설치가 쓰지 않았습니다 — 같은 판으로 맞추지 않았습니다.`);
    return { target: copy.dir, state: "linked" };
  }
  if (copy.state === "foreign") {
    log(`ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})은 폴더 이름이 설치된 확장의 꼴이 아니라(직접 둔 폴더로 보고) 이번 설치가 쓰지 않았습니다 — 같은 판으로 맞추지 않았습니다.`);
    return { target: copy.dir, state: "foreign" };
  }
  if (copy.version !== String(version || "")) {
    log(`ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})은 다른 버전(${copy.version || "알 수 없음"})이라 이번 설치가 바꾸지 않았습니다.`);
    return { target: copy.dir, state: "other-version", version: copy.version };
  }
  if (copy.state === "outside") {
    // 사용자가 확장 폴더를 직접 정한 설치: 그 밖의 자리에는 쓰지 않는다. 읽어서 이번 판과 같음을 '확인'한 경우에만 알릴 것이 없고, 아니면 '맞추지 않았다'로 남긴다.
    // 확인 = 화면 쪽 파일까지 견줬고(지금 폴더에 out 이 있는데 그 목록을 읽지 못해 실행 파일만 견준 것은 확인이 아니다) 다른 것이 하나도 없다. 읽기가 잠깐 실패하면 같은 것을
    // 다르다고 보거나(파일 하나를 못 읽음) 화면 쪽을 빼고 견주게 되므로 세 번까지 견줘 본다 — 읽기 실패는 '다름'이나 '견주지 못함'으로만 나타나므로, 확인된 같음이 실패 때문에
    // 생기지는 않는다(구현 검증 11회차: 화면 쪽 목록을 한 번 못 읽은 대조를 그대로 믿어 다른 판을 같다고 적었고, 반대로 한 번 못 읽은 파일 때문에 같은 판을 다르다고 적었다).
    const src = opts.sourceRoot || __dirname;
    const outDir = probeSync(() => fs.readdirSync(path.join(src, "out")));
    const expectScreen = !(!outDir.ok && outDir.missing); // 지금 폴더에 out 이 아예 없을 때에만, 화면 쪽 없이 견준 것을 온전한 대조로 본다
    for (let i = 0; i < 3; i++) {
      if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      const c = (opts.compareImpl || compareInstalledExtension)(src, copy.dir);
      if (c.checked > 0 && c.differ.length === 0 && (c.screenChecked > 0 || !expectScreen)) return null;
    }
    log(`ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})은 직접 정한 확장 폴더 밖에 있어 이번 설치가 쓰지 않았습니다 — 이번 판과 같다고 확인되지 않았습니다.`);
    return { target: copy.dir, state: "outside" };
  }
  if (opts.staleBuild) {
    log(`ℹ️  확장 만들기(빌드)가 실패한 채 진행한 설치라, 이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})에는 넣지 않았습니다.`);
    return { target: copy.dir, state: "stale-build" };
  }
  const over = (opts.overlayImpl || overlaySameVersionExtension)(opts.sourceRoot || __dirname, copy.dir, extensionId, version);
  if (!over.ok) {
    log(`ℹ️  이 확장이 마지막으로 켜졌던 자리의 설치본(${copy.dir})을 같은 판으로 맞추지 못했습니다: ${over.why}`);
    if (over.backupDir) log(`   복구용 백업: ${over.backupDir}`);
    return { target: copy.dir, state: "failed", why: over.why };
  }
  log(`✅ 이 확장이 마지막으로 켜졌던 자리의 설치본도 같은 판으로 맞췄습니다: ${copy.dir}`);
  log(`   기존 파일 백업: ${over.backupDir}`);
  return { target: copy.dir, state: "updated", backupDir: over.backupDir };
}
// (B) OS 표준 설치 위치 후보(설치형 VS Code / Insiders / Flatpak 등). PATH의 code보다 뒤에 시도.
function standardCodeClis(env = process.env) {
  const isWin = process.platform === "win32";
  const isMac = process.platform === "darwin";
  const bin = isWin ? "code.cmd" : "code";
  const list = [];
  const fromRoot = (root) => { if (root) list.push(path.join(root, "bin", bin)); };
  if (isWin) {
    // 환경변수가 없어도 동작하도록 표준 기본값으로 폴백(LOCALAPPDATA→홈/AppData/Local, ProgramFiles→C:\Program Files).
    const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const progFiles = env.ProgramFiles || "C:\\Program Files";
    const progFiles86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    fromRoot(path.join(localAppData, "Programs", "Microsoft VS Code"));
    fromRoot(path.join(progFiles, "Microsoft VS Code"));
    fromRoot(path.join(progFiles86, "Microsoft VS Code"));
    fromRoot(path.join(localAppData, "Programs", "Microsoft VS Code Insiders"));
  } else if (isMac) {
    list.push("/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code");
    list.push(path.join(os.homedir(), "Applications", "Visual Studio Code.app", "Contents", "Resources", "app", "bin", "code"));
    list.push("/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code");
  } else {
    list.push("/usr/bin/code", "/usr/local/bin/code", "/usr/share/code/bin/code", "/snap/bin/code");
    list.push("/usr/bin/code-insiders", "/snap/bin/code-insiders");                         // Insiders
    list.push("/var/lib/flatpak/exports/bin/com.visualstudio.code");                        // Flatpak(system)
    list.push(path.join(os.homedir(), ".local", "share", "flatpak", "exports", "bin", "com.visualstudio.code")); // Flatpak(user)
  }
  return [...new Set(list)];
}
// 전체 우선순위(순수함수 — 테스트로 잠금): 현재 VS Code 신호 → PATH의 'code' → OS 표준위치 → 확장이 적어 둔 위치.
// (CODE_CLI 명시는 resolveCodeCli에서 이보다 먼저 단락처리.) 'code'는 PATH 해석용 bare 토큰(존재검사 없이 --version으로 확인).
// 확장이 적어 둔 위치(host — 주지 않으면 없는 것)는 맨 뒤다 — 종전 후보(신호 · PATH · 표준 자리)가 하나도 맞지 않을 때에만 쓴다. 종전 후보로 VS Code 를 찾던 셸에서는
// 이 조각을 넣기 전과 똑같은 VS Code 를 고른다(구현 검증 4회차: 기록을 PATH 앞에 두어, PATH 의 명령으로 잘 되던 설치가 기록의 실제 경로로 고르면서 달라졌다).
// 이 확장이 실제로 켜졌던 설치본에 닿는 일은 순서가 아니라 '마지막으로 켜졌던 설치본도 같은 판으로 맞추기'(alsoUpdateLastActiveCopy)가 맡는다 — 어느 VS Code 를 골랐든 그것도 맞춘다.
function codeCliPriority(env, host = null) {
  return [...new Set([...vscodeSignalClis(env), "code", ...standardCodeClis(env), ...recordedCodeClis(host)])];
}
// 하위호환: 신호+표준 후보(‘code’ 제외) — 기존 호출/테스트용.
function candidateCodeClis(env) {
  return [...new Set([...vscodeSignalClis(env), ...standardCodeClis(env)])];
}
// PATH의 bare 명령을 실제 실행 파일에 결속한다. 같은 이름의 다른 VS Code 폴더를 갱신하지
// 않으려면 `--version`을 실행한 대상과 extensions 루트를 유도한 대상이 같은 절대경로여야 한다.
function resolveCommandOnPath(command, env = process.env, platform = process.platform, cwd = process.cwd()) {
  let cmd = String(command || "").trim();
  if (cmd.startsWith('"') && cmd.endsWith('"')) cmd = cmd.slice(1, -1);
  if (!cmd) return null;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  if (/[\\/]/.test(cmd)) {
    try { return fs.statSync(cmd).isFile() ? real(cmd) : null; } catch { return null; }
  }
  const isWin = platform === "win32";
  const pathText = String(env.PATH || env.Path || env.path || "");
  const delim = isWin ? ";" : ":";
  const dirs = [...new Set([...(isWin && cwd ? [cwd] : []), ...pathText.split(delim)]
    .map((p) => String(p || "").trim().replace(/^"|"$/g, "")).filter(Boolean))];
  let suffixes = [""];
  if (isWin && !path.extname(cmd)) {
    const pathext = String(env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").map((x) => x.trim()).filter(Boolean);
    suffixes = [...new Set(["", ...pathext, ...pathext.map((x) => x.toLowerCase())])];
  }
  for (const dir of dirs) for (const suffix of suffixes) {
    const candidate = path.join(dir, cmd + suffix);
    try { if (fs.statSync(candidate).isFile()) return real(candidate); } catch { /* 다음 PATH 후보 */ }
  }
  return null;
}
// 실제로 동작하는 code 실행파일인지 확인(--version 시도). 있는 파일을 가리키는 경로는 환경 값에 실어 부르고(codeCall — 셸이 경로를 바꿔 읽지 못한다), 그 밖의 글(이름만 있는 명령 ·
// 사용자가 환경 값 이름을 써서 적은 CODE_CLI 처럼 셸이 풀어야 하는 글)은 종전 그대로 명령 줄에 적는다.
function codeCliWorks(tok, env = process.env, spawnSyncImpl = cp.spawnSync) {
  if (!tok) return false;
  const call = codeCall(tok, ["--version"], env);
  try { const r = spawnSyncImpl(call.command, { shell: true, encoding: "utf8", timeout: 30000, env: call.env || env }); return !!(r && r.status === 0); }
  catch { return false; }
}
// 쓸 code CLI를 결정: ① CODE_CLI 명시(그대로 신뢰 — 자동탐지 안 함; 테스트가 가짜값으로 자동설치 무력화하는 계약 유지)
// ② codeCliPriority 순서대로 — 현재 VS Code 신호(존재+동작) → PATH 'code'(동작) → OS 표준(존재+동작) → 확장이 적어 둔 위치(존재+동작). 못 찾으면 null.
// host = 확장이 적어 둔 위치(주지 않으면 BRIDGE_DIR 의 기록을 읽는다 · null 을 주면 쓰지 않는다 — 시험이 이 PC 의 실제 기록에 기대지 않게).
// 적힌 위치가 낡았으면(VS Code 를 옮겼거나 지움) 그 후보는 존재+동작 확인에서 떨어지고 다음 후보로 간다.
function resolveCodeCli(env = process.env, host = readVscodeHost()) { return resolveCodeCliDetail(env, host).cli; }
// 같은 고르기 + 어느 길로 골랐는지(source): explicit = 사용자가 CODE_CLI 로 정함 · signal = 지금 켜진 VS Code 의 신호 · record = 확장이 적어 둔 위치 · path = PATH 의 code · standard = 표준 자리.
// 여러 길이 같은 후보를 내면 앞선 길의 것으로 친다(순서대로 고르기 때문이다). 못 찾으면 cli 와 source 모두 null.
function resolveCodeCliDetail(env = process.env, host = readVscodeHost()) {
  if (env.CODE_CLI) {
    const bound = resolveCommandOnPath(env.CODE_CLI, env);
    if (bound && codeCliWorks(bound, env)) return { cli: bound, source: "explicit" };
    return codeCliWorks(env.CODE_CLI, env) ? { cli: env.CODE_CLI, source: "explicit" } : { cli: null, source: null }; // 셸 별칭이면 같은 버전 갱신은 명시 extensions 경로를 요구
  }
  const signals = vscodeSignalClis(env), standard = standardCodeClis(env);
  for (const tok of codeCliPriority(env, host)) {
    const bound = resolveCommandOnPath(tok, env);
    if (bound && codeCliWorks(bound, env)) return { cli: bound, source: signals.includes(tok) ? "signal" : tok === "code" ? "path" : standard.includes(tok) ? "standard" : "record" };
  }
  return { cli: null, source: null };
}
function tryInstallVsix(dryRun) {
  let files = [];
  try { files = fs.readdirSync(__dirname); } catch { /* ignore */ }
  let version = "";
  let extensionId = "";
  try {
    const meta = require(path.join(__dirname, "package.json"));
    version = meta.version || "";
    extensionId = meta.publisher && meta.name ? `${meta.publisher}.${meta.name}` : "";
  } catch { /* ignore */ }
  // 확장이 적어 둔 VS Code 위치(없으면 null). 이 확장의 기록일 때만 쓴다(이름이 다르면 없는 것으로 본다).
  const hostRaw = readVscodeHost();
  // 끝내 읽지 못한 기록({ unreadable })은 그대로 넘긴다 — VS Code 후보는 내지 않고, 마지막으로 켜졌던 설치본은 '확인하지 못함'이 된다(lastActiveCopy).
  const host = hostRaw && hostRaw.unreadable ? hostRaw : (hostRaw && extensionId && hostRaw.extensionId.toLowerCase() === extensionId.toLowerCase() ? hostRaw : null);
  // 확장이 적어 둔 위치로 골랐다는 것을 한 줄로 알린다 — 실제로 그 길로 골랐을 때에만(사용자가 직접 정했거나 신호나 PATH 로 고른 경우에는 찍지 않는다 ·
  // 구현 검증: 고른 파일이 기록과 같기만 하면 찍어, 직접 정한 경우에도 찍혔고 낡은 신호가 있는 셸에서 '값이 없다'고 말했다).
  // 확장을 어느 폴더에 넣을지는 이 기록으로 정하지 않는다 — 찾은 VS Code 명령이 스스로 정한다(신호로 찾았을 때와 같은 길 · 위 (A2) 주석).
  const noteHostCli = (picked) => {
    if (!picked || picked.source !== "record") return;
    log(`ℹ️  VS Code 위치: 확장이 마지막으로 켜졌을 때 적어 둔 곳을 씁니다(명령: ${picked.cli}).`);
  };
  // 이 확장이 마지막으로 켜졌던 설치본을 볼 때 쓸 기록: 사용자가 명령(CODE_CLI)을 직접 정했으면 쓰지 않는다(그 설치는 기록으로 VS Code 를 찾지도 않는다 — 종전과 같은 길이다).
  // 확장 폴더(CODEX_BRIDGE_EXTENSIONS_DIR)를 직접 정한 설치에서는 그 설치본을 보되 쓰지는 않는다(noWrite — 쓰는 곳은 사용자가 정한 폴더뿐 · 구현 검증 10회차).
  const hostForCopy = (picked) => (picked && picked.cli && picked.source !== "explicit" ? host : null);
  const copyOf = (picked, mainTarget) => lastActiveCopy(hostForCopy(picked), extensionId, version, mainTarget || null, { noWrite: !!process.env.CODEX_BRIDGE_EXTENSIONS_DIR });
  // 개발 체크아웃은 현재 소스로 다시 빌드해 stale VSIX를 피한다. GitHub 설치 묶음은 node_modules 없이
  // 배포되므로, 정확한 현재 버전의 동봉 VSIX를 릴리스 산출물로 신뢰해 그대로 사용한다.
  let vsix = null;
  // 이번 설치에서 확장의 설치 파일(.vsix)을 새로 만들었는가(아래의 만들기가 성공한 뒤에 참이 된다). 설치기가 '지금 폴더의 판으로 만든 것'이라고 말할 수 있는 설치 파일은 그것뿐이다 —
  // 만들기가 실패해 남은 파일이나, 만들 도구 없이 쓴 전부터 있던 파일은 그렇게 말할 수 없다. 끝줄이 그 파일을 다른 창에 넣으라고 안내해도 되는지를 이 값으로 정한다(구현 검증 12 · 13회차).
  let vsixFresh = false;
  const step = (ok, state, why, extra) => Object.assign({ ok, state, why: why || null, extensionId, version, vsixFresh }, extra || {});
  if (dryRun) {
    const cur = currentVsix(files, version);
    if (hasLocalPackageToolchain(__dirname)) {
      log("ℹ️  (미리보기) 실제 설치 시 현재 소스로 새로 빌드(npm run package) 후 설치합니다" +
        (cur ? ` (현재 ${cur}가 있어도 최신 보장 위해 재빌드).` : " (현재 버전 VSIX 없음 → 빌드로 생성)."));
    } else if (cur) {
      log(`ℹ️  (미리보기) GitHub 설치 묶음의 미리 빌드된 ${cur}를 사용합니다 (npm install 불필요).`);
    } else {
      log("ℹ️  (미리보기) 빌드 도구와 현재 버전 VSIX가 없어 확장 설치는 보류됩니다. 먼저 'npm install'이 필요합니다.");
    }
    const pickedDry = resolveCodeCliDetail(process.env, host);
    const detected = pickedDry.cli;
    noteHostCli(pickedDry);
    log(detected ? `ℹ️  (미리보기) 확장 설치에 쓸 VS Code CLI: ${detected}` : "ℹ️  (미리보기) VS Code CLI(code)를 못 찾음 — CODE_CLI 지정 또는 수동 설치 필요.");
    // 실제 설치가 '마지막으로 켜졌던 설치본'에 할 일을 미리 알린다 — 확장 설치가 보류될 것이 이미 분명하면(만들 도구도 설치 파일도 없음 · 명령을 못 찾음) 알리지 않고
    // (구현 검증 5회차: 보류와 함께 맞춘다고 예고했다), 기록의 자리에 설치기가 써도 되는 같은 버전의 설치본이 있으면 규칙을 조건문 그대로 알린다. 어느 폴더가 이번 설치가 바꾸는 폴더가
    // 될지는 짐작하지 않는다(null 을 준다 — previewAlsoLine 의 주석). 아무것도 쓰지 않는다.
    const canInstallDry = !!detected && (hasLocalPackageToolchain(__dirname) || !!cur);
    const lineDry = previewAlsoLine(canInstallDry, canInstallDry ? copyOf(pickedDry, null) : null, version);
    if (lineDry) log(lineDry);
    return step(true, "preview");
  }
  let b;
  const bundled = currentVsix(files, version);
  if (!hasLocalPackageToolchain(__dirname) && bundled) {
    log(`ℹ️  GitHub 설치 묶음의 미리 빌드된 ${bundled}를 사용합니다 (npm install 불필요).`);
    b = { status: 0, bundled: true };
  } else if (!hasLocalPackageToolchain(__dirname)) {
    log("ℹ️  확장을 빌드할 도구가 없고 함께 제공된 VSIX도 없습니다. 먼저 'npm install'을 실행하세요.");
    return step(true, "not-updated", "no-toolchain");
  } else {
    log("ℹ️  현재 소스로 확장을 새로 빌드합니다 (npm run package)…");
    try { b = cp.spawnSync("npm run package", { cwd: __dirname, shell: true, encoding: "utf8", timeout: 300000, stdio: "inherit" }); }
    catch { b = null; }
  }
  // npm run package는 성공이든 실패든 clean:vsix로 기존 VSIX를 이미 지웠을 수 있다(예: compile·clean은 됐는데 vsce 실패).
  // 그래서 빌드 결과와 무관하게 디렉터리를 '다시' 읽어 실제 '남아있는' VSIX로만 판단한다(삭제된 파일을 가리키지 않게).
  try { files = fs.readdirSync(__dirname); } catch { /* ignore */ }
  vsix = currentVsix(files, version);
  vsixFresh = !!(vsix && b && b.status === 0 && !b.bundled);
  if (!(b && b.status === 0)) {
    // 빌드 실패(빌드 도구 미설치 / vsce 실패 등): 현재 버전 VSIX가 '실제로' 남아있으면 폴백(경고), 없으면 안내 후 종료.
    if (vsix) log(`⚠️  빌드 실패 — 남아있는 ${vsix}로 설치합니다(최신 소스가 아닐 수 있음). 'npm install' 후 재시도를 권장합니다.`);
    else { log("ℹ️  VSIX 빌드 실패 + 설치할 VSIX 없음(clean:vsix로 삭제됐을 수 있음) — 'npm install' 후 다시 실행하거나 확장을 수동 설치하세요."); return step(true, "not-updated", "build-failed"); }
  }
  if (!vsix) {
    log("ℹ️  확장 VSIX(codex-bridge-*.vsix)를 못 찾음 — 확장은 수동 설치하세요(또는 마켓플레이스).");
    return step(true, "not-updated", "vsix-missing");
  }
  const vsixPath = path.join(__dirname, vsix);
  if (!fs.existsSync(vsixPath)) {
    // 최종 안전장치: 설치 직전 파일이 실제로 있는지 확인(빌드 산출물/폴백 불일치 방어 — 없는 파일로 code 설치 시도 방지).
    log(`ℹ️  설치할 VSIX 파일이 실제로 없습니다(${vsix}) — 'npm install' 후 다시 실행하세요.`);
    return step(true, "not-updated", "vsix-missing");
  }
  const picked = resolveCodeCliDetail(process.env, host);
  const codeCli = picked.cli;
  noteHostCli(picked);
  if (!codeCli) {
    // PATH에도 없고 표준 위치/환경변수 역추적으로도, 확장이 적어 둔 위치로도 못 찾음(이 확장이 한 번도 켜진 적 없는 아주 비표준 포터블 위치 등).
    log("ℹ️  VS Code CLI(code)를 못 찾아 확장 자동 설치를 건너뜁니다.");
    log(`   수동: VS Code에서 '확장: VSIX에서 설치'로 ${vsixPath} 선택`);
    log("   또는 환경변수 CODE_CLI 에 code(.cmd) 실행파일 경로 지정 후 재시도.");
    return step(true, "not-updated", "cli-not-found");
  }
  const staleBuild = !(b && b.status === 0); // 빌드가 실패해 남아 있던 파일로 진행하는 중인가(끝줄의 이유에 쓴다)
  const installResult = installVsixWithCli(codeCli, vsixPath, extensionId, version);
  if (installResult.kind === "list-unreadable") {
    log(`ℹ️  확장 설치 목록을 읽지 못해 자동 설치를 안전하게 보류합니다(${extensionId}).`);
    log("   미설치로 추측해 강제 교체하면 실행 중인 확장 폴더가 먼저 사라질 수 있습니다.");
    log("   VS Code를 완전히 다시 연 뒤 설치기를 재실행하거나 새 버전 VSIX를 수동 설치하세요.");
    return step(true, "not-updated", "list-unreadable"); // 기존 계약: 브릿지·훅 설치는 유지하고 확장만 명시적으로 보류한다(끝줄은 '부분 설치').
  }
  if (installResult.kind === "same-version") {
    const roots = extensionRootCandidates(codeCli);
    const target = findInstalledExtensionDir(roots, extensionId, version);
    if (!target) {
      log(`ℹ️  확장 ${extensionId}@${version}의 실제 설치 폴더를 찾지 못해 같은 버전 갱신을 안전하게 보류합니다.`);
      log(`   확인한 위치: ${roots.join(" · ") || "없음"}`);
      log("   비표준 위치라면 CODEX_BRIDGE_EXTENSIONS_DIR에 extensions 폴더를 지정한 뒤 재실행하세요.");
      return step(false, "not-updated", "target-not-found");
    }
    // 설치기는 저장소의 작업 사본을 덮지 않는다 — 주 대상도 마찬가지다(마지막으로 켜졌던 설치본과 같은 규칙). 종전에는 덮고 옛 파일을 보관했다. 종전에 다른 까닭으로 실패하던 설치가
    // 되기 시작하면 그 덮어 넣기가 사용자가 고친 작업 사본의 파일을 덮는다(구현 검증 7 · 8회차) — 옛 내용이 보관되더라도 덮지 않는 것이 맞다. 일하는 쪽은 이미 바꿨으므로 '부분 설치'로
    // 끝낸다. .git 이 있는지 끝내 확인하지 못한 경우(다섯 번 해 봐도 읽지 못함)에도 덮지 않는다 — 작업 사본일 수 있는 자리에 쓰지 않는다(구현 검증 9회차: 그때는 종전대로 덮게 두어
    // 작업 사본을 덮었다). 그 경우는 덮어 넣기를 하지 못한 것으로 끝낸다(종전의 '덮어 넣기 실패'와 같은 끝 — 설치 미완료 · 다시 돌리면 읽힐 수 있다).
    const targetIs = checkoutState(target);
    if (targetIs === "yes") {
      log(`ℹ️  VS Code 가 쓰는 확장 폴더(${target})가 저장소의 작업 사본(.git 이 있음)이라 같은 버전 갱신을 하지 않았습니다 — 설치기는 작업 사본의 파일을 덮지 않습니다.`);
      return step(true, "not-updated", "target-checkout");
    }
    if (targetIs === "unsure") {
      log(`ℹ️  VS Code 가 쓰는 확장 폴더(${target})가 저장소의 작업 사본인지 확인하지 못해(.git 을 끝내 읽지 못함) 같은 버전 갱신을 하지 않았습니다 — 작업 사본일 수 있는 자리에는 쓰지 않습니다.`);
      return step(false, "not-updated", "overlay-failed");
    }
    const over = overlaySameVersionExtension(__dirname, target, extensionId, version);
    if (!over.ok) {
      log(`ℹ️  같은 버전 안전 갱신을 완료하지 못했습니다: ${over.why}`);
      if (over.backupDir) log(`   복구용 백업: ${over.backupDir}`);
      return step(false, "not-updated", "overlay-failed");
    }
    log(`✅ 같은 버전 안전 갱신: ${extensionId}@${version} 런타임 ${over.count}개 → ${target}`);
    log(`   기존 파일 백업: ${over.backupDir}`);
    log("   VS Code 소유 설치 메타데이터는 보존했습니다. Developer: Reload Window로 새 코드를 불러오세요.");
    // 이 확장이 마지막으로 켜졌던 설치본이 방금 바꾼 것과 다른 자리에 있으면 그것도 같은 판으로 맞춘다(확장 폴더를 따로 정해 띄우는 VS Code — alsoUpdateLastActiveCopy)
    const alsoO = alsoUpdateLastActiveCopy(copyOf(picked, target), extensionId, version, { log, staleBuild });
    return step(true, "updated", null, { how: "overlay", target, codeCli, staleBuild, also: alsoO });
  }
  if (installResult.kind === "installed") {
    log(`✅ 확장 설치: ${vsix}  (code: ${codeCli})`);
    // 방금 설치된 폴더(후보에서 찾는다 — 찾지 못하면 null: 실제로 바꾼 폴더를 모르는 것이다)와 견주어, 마지막으로 켜졌던 설치본이 따로 있으면 그것도 맞춘다
    const alsoV = alsoUpdateLastActiveCopy(copyOf(picked, findInstalledExtensionDir(extensionRootCandidates(codeCli), extensionId, version)), extensionId, version, { log, staleBuild });
    return step(true, "updated", null, { how: "vsix", codeCli, staleBuild, also: alsoV });
  }
  else {
    log(`ℹ️  확장 자동 설치 실패(code: ${codeCli}).`);
    log(`   수동: VS Code에서 '확장: VSIX에서 설치'로 ${vsixPath} 선택`);
    log("   또는 환경변수 CODE_CLI 에 code(.cmd) 실행파일 경로 지정 후 재시도.");
    return step(true, "not-updated", "install-failed");
  }
}

// 레포에서 status를 실행할 때는 "실행 가능"만 보지 말고, 지금 레포의 실행 파일과 실제 훅이 부르는
// 운영 사본이 같은 세대인지 먼저 본다. 사용자가 새 코드를 받은 뒤 창만 리로드하면 옛 확장 묶음이 옛
// 사본을 계속 쓰는 상황을 doctor의 초록처럼 오해하지 않게 한다.
function bridgeRuntimeParity(srcDir = SRC_BRIDGE, liveDir = BRIDGE_DIR, files = BRIDGE_SCRIPTS) {
  const missing = [], changed = [];
  for (const f of files) {
    const src = path.join(srcDir, f), live = path.join(liveDir, f);
    if (!fs.existsSync(src) || !fs.existsSync(live)) { missing.push(f); continue; }
    try { if (!fs.readFileSync(src).equals(fs.readFileSync(live))) changed.push(f); }
    catch { changed.push(f); }
  }
  let manifest = "ok";
  try {
    const m = JSON.parse(fs.readFileSync(path.join(liveDir, "deploy-manifest.json"), "utf8"));
    const got = m && m.schema === "deploy-manifest-v1" && m.files && typeof m.files === "object"
      ? Object.keys(m.files).sort().join(",") : "";
    if (got !== [...files].sort().join(",")) manifest = "set-mismatch";
    else {
      const crypto = require("crypto");
      for (const f of files) {
        const sha = crypto.createHash("sha1").update(fs.readFileSync(path.join(srcDir, f))).digest("hex");
        if (m.files[f] !== sha) { manifest = "source-mismatch"; break; }
      }
    }
  } catch { manifest = "missing-or-corrupt"; }
  return { ok: missing.length === 0 && changed.length === 0 && manifest === "ok", missing, changed, manifest };
}

function runDoctor() {
  const bridge = path.join(BRIDGE_DIR, "codex-bridge.js");
  if (!fs.existsSync(bridge)) { log("❌ 활성 브릿지 미설치 — node install.js 실행 필요"); return false; }
  const parity = bridgeRuntimeParity();
  if (!parity.ok) {
    log("❌ 현재 레포와 활성 브릿지의 실행 세대가 다릅니다 — 창 리로드만으로는 갱신되지 않습니다.");
    if (parity.missing.length) log("   빠진 실행 파일: " + parity.missing.join(", "));
    if (parity.changed.length) log("   내용이 다른 실행 파일: " + parity.changed.join(", "));
    if (parity.manifest !== "ok") log("   배포 목록 상태: " + parity.manifest);
    log("   이 레포에서 node install.js 를 실행한 뒤 다시 status를 확인하세요.");
  } else log("✅ 현재 레포와 활성 브릿지의 실행 세대가 같습니다.");
  log("\n── 설치 점검(doctor) ──");
  let doctorOk = true;
  try {
    const r = cp.spawnSync(process.execPath, [bridge, "doctor"], { encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 * 64 });
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.status !== 0 && r.stderr) process.stdout.write(r.stderr);
    doctorOk = r.status === 0;
  } catch (e) { log("ℹ️  doctor 실행 실패: " + e.message); doctorOk = false; }
  return parity.ok && doctorOk;
}

// 설치 뒤 "언제 적용되나" 안내 — hook-setup.ts claudeHookApplyNote(ko)와 같은 규칙·같은 문장(패리티 테스트로 잠금).
// 실측 근거(Claude Code 2.0.22 cli.js): 설정 파일을 감시하다가 바뀌면 다시 읽는다("Watching for changes in
// setting files …"). 감시 목록은 세션 시작 시 '실제로 존재하는 파일'만 담는다(statSync(...).isFile()).
// 그래서 ①등록 불변=즉시 ②등록 변경+파일 원래 있었음=현재 세션 반영 ③파일을 이번에 새로 만듦=새 세션.
// ⚠ 설치기는 '지금 파일이 있는가'만 알 뿐 '현재 세션 시작 때 있었는가'는 모른다.
// 그래서 ①②는 조건을 먼저 쓰고 두 경우를 함께 밝힌다(단정 후 예외를 덧대면 읽는 순서가 꼬인다 — 검증 지적).
function claudeHookApplyNote(registrationChanged, settingsExisted) {
  if (!registrationChanged) return "Claude 훅은 등록이 그대로입니다. 이 설정 파일을 가지고 시작한 세션이면 새 스크립트가 다음 프롬프트부터 바로 적용되고, 파일이 아예 없던 상태에서 시작한 세션이면 새 세션이 필요합니다.";
  if (settingsExisted) return "Claude 훅 등록이 바뀌었습니다. Claude Code가 설정 파일 변경을 감시하므로, 이 파일을 가지고 시작한 세션이면 재시작 없이 반영되고 파일이 없던 상태에서 시작한 세션이면 새 세션이 필요합니다.";
  return "Claude 훅은 설정 파일을 이번에 새로 만들었습니다. 이미 실행 중인 세션은 그 파일을 감시하고 있지 않으니 새 Claude Code 세션에서 적용됩니다.";
}

function cmdInstall(dryRun) {
  log(`codex-bridge 설치${dryRun ? " (미리보기)" : ""}`);
  log(`  브릿지 폴더 : ${BRIDGE_DIR}`);
  log(`  Claude 설정 : ${SETTINGS}`);

  // 1) node 토큰 결정(셸 실행 검증)
  const nt = resolveNodeToken();
  NODE_TOKEN = nt.token;
  log(`  훅 node     : ${NODE_TOKEN}  [${nt.how}]`);
  if (!nt.verified) {
    log("⚠️  node 실행을 셸에서 확인하지 못했습니다 — 훅이 안 돌 수 있습니다.");
    log("    설치 후 'node \"" + fwd(path.join(BRIDGE_DIR, "codex-bridge.js")) + "\" doctor'로 확인하거나,");
    log("    환경변수 CODEX_BRIDGE_NODE 에 node 실행파일 절대경로를 지정해 다시 실행하세요.");
  }

  // 2) 설정 검증을 '모든 쓰기 전에' — 손상/형식 이상이면 브릿지 복사도 하지 않고 중단(원본 보존).
  const s = readSettingsSafe();
  if (!s.ok) {
    // 중단 사유가 "읽을 수 없음"인지 "JSON 손상"인지 갈라 안내한다 — 권한·잠금인데 JSON을 고치라고
    // 하면 사용자가 멀쩡한 설정을 건드린다(검증 [주의] 반영).
    const unreadable = s.kind === "unreadable";
    log(unreadable
      ? `❌ settings.json을 읽을 수 없습니다 — 자동 병합을 중단했습니다(원본 그대로).`
      : `❌ 기존 settings.json이 올바른 JSON이 아닙니다 — 자동 병합을 중단합니다(손상 방지).`);
    log(`   파일: ${SETTINGS}`);
    log(`   사유: ${s.err}`);
    log(unreadable
      ? `   → 파일 내용 문제가 아닙니다. 권한과 파일 잠금(다른 프로그램이 열고 있는지)을 확인한 뒤 다시 실행하세요.`
      : `   → 수동으로 JSON을 고친 뒤 다시 실행하세요.`);
    process.exit(1);
  }
  const shapeErr = checkHooksShape(s.settings);
  if (shapeErr) {
    log(`❌ settings.json 의 훅 형식이 예상과 달라 중단합니다(손상 방지): ${shapeErr}`);
    log(`   파일: ${SETTINGS} → 해당 항목을 확인한 뒤 다시 실행하세요.`);
    process.exit(1);
  }

  // 3) (검증 통과) 브릿지 파일 복사
  copyBridge(dryRun);

  // 4) 설정 백업 + 훅 병합
  // mergeHooks는 넘긴 설정을 '그 자리에서' 고쳐 돌려준다 — 비교하려면 부르기 전에 원본을 떠 둬야 한다.
  // (병합 후에 비교하면 같은 객체끼리 대는 셈이라 언제나 '불변'으로 나온다. 실행 반례로 잡힌 결함.)
  // 순서만 다른 것은 '변경'이 아니다: mergeHooks가 우리 훅을 떼었다 뒤에 다시 붙이므로 내용이 같아도
  // 위치가 달라질 수 있다. 다만 엔트리는 '통째로' 정규화한다 — command·matcher만 남기면 timeout·async·type
  // 처럼 실행 의미를 바꾸는 필드가 달라져도 같은 것으로 보여 진짜 변경을 놓친다(검증 지적).
  const canonVal = (v) => {
    if (Array.isArray(v)) return "[" + v.map(canonVal).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonVal(v[k])).join(",") + "}";
    return JSON.stringify(v === undefined ? null : v);
  };
  const hooksCanon = (hooks) => {
    if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) return "";
    const out = {};
    for (const ev of Object.keys(hooks).sort()) {
      const arr = Array.isArray(hooks[ev]) ? hooks[ev] : [];
      // 그룹 경계는 유지(matcher는 그룹 속성) · 그룹과 엔트리의 '나열 순서'만 정렬로 흡수.
      out[ev] = arr.map((g) => (g && typeof g === "object" && Array.isArray(g.hooks)
        ? canonVal(Object.assign({}, g, { hooks: g.hooks.map(canonVal).sort() }))
        : canonVal(g))).sort();
    }
    return JSON.stringify(out);
  };
  const hooksBefore = hooksCanon(s.settings && s.settings.hooks);
  const merged = mergeHooks(s.settings);
  const out = JSON.stringify(merged, null, 2) + "\n";
  let hooksRegistrationChanged = true; // 미확정 상태 방어값(dryRun 경로는 이 안내를 출력하지 않는다)
  if (dryRun) {
    log("✅ 훅 병합 미리보기(타인 훅 보존, 우리 훅만 교체):");
    for (const { event, script } of OUR_HOOKS) log(`     ${event} ← ${hookCommand(script)}`);
  } else {
    // 훅 '등록'이 실제로 바뀌었는지 여기서만 알 수 있다. 등록이 그대로면 현재 Claude 세션이 다음
    // 프롬프트부터 새 스크립트를 그대로 읽는다(등록된 명령은 매번 새 프로세스를 띄운다) — 이 사실을
    // 마지막 안내에서 갈라 쓰려고 결과를 남긴다. 항상 '새 세션 필요'라고 적으면 매번 틀린 안내가 된다.
    hooksRegistrationChanged = !s.existed || hooksBefore !== hooksCanon(merged.hooks);
    if (s.existed) { const bak = backupSettings(); log(`🗂  설정 백업: ${bak}`); }
    const ok = atomicWrite(SETTINGS, out);
    if (!ok) { log(`❌ 설정 저장 실패 — 원본은 그대로 보존됨: ${SETTINGS}`); process.exit(1); }
    log("✅ 훅 병합 완료(타인 훅 보존): UserPromptSubmit / PreToolUse:Bash / PreToolUse:ExitPlanMode / PreToolUse:변경도구(preview-gate) / Stop");
  }

  // 5) 확장 + 점검
  const extension = tryInstallVsix(dryRun);
  const extensionOk = extension.ok;
  // 확장 단계가 '바꿨다'고 해도 설치된 폴더를 실제로 견준 뒤에 말한다 · 결과는 기록으로 남겨 확장이 켜질 때 읽는다(실패해도 설치를 막지 않는다 — 기록이 없으면 확장은 종전처럼 묻는다)
  const extVerify = dryRun ? { state: "unchecked", checked: 0, differ: [], target: null } : verifyInstalledExtension(extension);
  if (!dryRun) {
    let wrote = false;
    try { wrote = atomicWrite(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE), JSON.stringify(buildInstallResult(extension, extVerify, extension.version), null, 1) + "\n"); }
    catch { wrote = false; }
    // 실제 결과를 쓰지 못했으면 임시 판('끝나기 전에 멈춤')도 남기지 않는다 — 끝까지 간 설치를 멈춘 설치로 알리지 않게(기록이 없으면 확장은 종전처럼 묻는다). 설치 자체는 계속한다.
    if (!wrote) { try { fs.unlinkSync(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE)); } catch { /* 없으면 무시 */ } }
  }
  const doctorOk = dryRun ? true : runDoctor();
  if (!extensionOk || !doctorOk) {
    log("\n❌ 설치 미완료 — 브릿지·훅의 반영 여부와 위 오류를 확인한 뒤 다시 실행하세요.");
    for (const line of installIncompleteLines(extension, extVerify)) log(line);
    return false;
  }

  // 문안은 hook-setup.ts claudeHookApplyNote와 '같은 규칙'이다(이 파일은 빌드 산출물에 의존하지 않으려고
  // 규칙을 복제하는 기존 관례를 따른다 — OUR_HOOKS·isOurHookCmd와 동일). 두 문장이 갈라지지 않도록
  // 패리티 테스트로 잠근다. 한쪽만 고치면 테스트가 깨진다.
  const claudeNote = claudeHookApplyNote(hooksRegistrationChanged, !!s.existed);
  if (dryRun) log("\n미리보기 끝(쓰기 없음).");
  else for (const line of installEndLines(extension, extVerify, claudeNote)) log(line);
  return true;
}

function cmdUninstall(purge) {
  log("codex-bridge 제거");
  const s = readSettingsSafe();
  if (!s.ok) {
    const unreadable = s.kind === "unreadable";
    log(unreadable
      ? `❌ settings.json을 읽을 수 없습니다 — 자동 수정 중단(원본 그대로): ${SETTINGS}`
      : `❌ settings.json 파싱 실패 — 자동 수정 중단(손상 방지): ${SETTINGS}`);
    log(unreadable
      ? `   사유: ${s.err} → 파일 내용 문제가 아닙니다. 권한과 파일 잠금을 확인한 뒤 다시 실행하세요.`
      : `   사유: ${s.err} → 수동으로 우리 훅 항목만 지우세요.`);
    process.exit(1);
  }
  const shapeErr = checkHooksShape(s.settings);
  if (shapeErr) {
    log(`❌ settings.json 훅 형식 이상 — 자동 수정 중단(손상 방지): ${shapeErr}`);
    log(`   파일: ${SETTINGS} → 수동으로 우리 훅 항목만 지우세요.`);
    process.exit(1);
  }
  if (s.existed) {
    const { settings, removed } = removeHooks(s.settings);
    if (removed > 0) {
      const bak = backupSettings();
      const ok = atomicWrite(SETTINGS, JSON.stringify(settings, null, 2) + "\n");
      if (!ok) { log(`❌ 설정 저장 실패 — 원본 보존됨: ${SETTINGS}`); process.exit(1); }
      log(`🗂  설정 백업: ${bak}`);
      log(`✅ 우리 훅 ${removed}개 제거(타인 훅 보존).`);
    } else {
      log("ℹ️  제거할 우리 훅이 없습니다(이미 깨끗함).");
    }
  } else {
    log("ℹ️  settings.json이 없어 훅 제거 생략.");
  }
  if (purge) {
    try { fs.rmSync(BRIDGE_DIR, { recursive: true, force: true }); log(`✅ 브릿지 폴더 삭제: ${BRIDGE_DIR}`); }
    catch (e) { log(`ℹ️  브릿지 폴더 삭제 실패: ${e.message}`); }
  } else {
    try { fs.unlinkSync(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE)); } catch { /* 없으면 무시 */ }
    log(`ℹ️  브릿지 파일은 남겨둡니다(${BRIDGE_DIR}). 완전 삭제는 'uninstall --purge'.`);
  }
  // 제거도 설정 파일 '변경'이라 감시가 잡는다. 다만 설치용 단서를 그대로 쓰면 안 된다 — 설정 파일이 없던
  // 상태에서 시작한 세션은 애초에 훅을 로드하지 않았으므로 제거 쪽에서는 오히려 재시작이 불필요하다(검증 반례).
  log("제거 완료. Claude Code가 설정 파일 변경을 감시하므로 그 파일을 가지고 시작한 세션이면 재시작 없이 훅이 빠집니다. (그 파일이 없던 상태에서 시작한 세션은 애초에 훅을 들고 있지 않으니 이미 빠진 상태입니다.)");
}

function cmdHelp() {
  log([
    "codex-bridge 설치기",
    "",
    "  node install.js              설치(멱등)",
    "  node install.js --dry-run    미리보기(쓰기 없음)",
    "  node install.js uninstall    제거(우리 훅만, 백업 보존)",
    "  node install.js uninstall --purge   위 + 브릿지 폴더 삭제",
    "  node install.js status       상태 점검(doctor)",
    "",
    "환경변수: CODEX_BRIDGE_HOME, CLAUDE_CONFIG_DIR, CODEX_BRIDGE_NODE, CODE_CLI",
  ].join("\n"));
}

// ── 진입점 ────────────────────────────────────────────
// CLI로 직접 실행할 때만 동작. require("./install.js") 시엔 순수함수만 노출(테스트용).
if (require.main === module) {
  const argv = process.argv.slice(2);
  const has = (f) => argv.includes(f);
  const cmd = argv.find((a) => !a.startsWith("-")) || "install";

  if (has("--help") || has("-h") || cmd === "help") cmdHelp();
  else if (cmd === "uninstall") cmdUninstall(has("--purge"));
  else if (cmd === "status" || cmd === "doctor") { if (!runDoctor()) process.exitCode = 1; }
  else if (!cmdInstall(has("--dry-run") || has("-n"))) process.exitCode = 1;
}

module.exports = { readVscodeHost, recordedCodeClis, resolveCodeCliDetail, isFullPath, codeCall, codeSpawnOptions, codeCliWorks, CODE_CLI_ENV, VSIX_ENV, probeSync, dataFolderNameFor, sameDirLoose, siblingHasThisBuild, lastActiveCopy, alsoUpdateLastActiveCopy, previewAlsoLine, checkoutState, DONT_PRESS_NO_RERUN, ALSO_WHY_TEXT, VSCODE_HOST_FILE, copyBridge, pickVsix, currentVsix, buildInstallCmd, installedExtensionVersionFromList, installVsixWithCli, extensionRootCandidates, findInstalledExtensionDir, sameVersionOverlayEntries, overlaySameVersionExtension, hasLocalPackageToolchain, resolveCommandOnPath, resolveCodeCli, candidateCodeClis, findRootUpwards, vscodeSignalClis, standardCodeClis, codeCliPriority, bridgeRuntimeParity, screenFileSet, bridgeGenerationFp, compareInstalledExtension, verifyInstalledExtension, buildInstallResult, installEndLines, installIncompleteLines, screenBehind, DONT_PRESS, EXT_WHY_TEXT, INSTALL_RESULT_FILE, OUR_HOOKS, BRIDGE_SCRIPTS, isOurHookCmd, claudeHookApplyNote }; // 뒤 3개: hook-setup.ts와의 규칙 패리티 테스트용
