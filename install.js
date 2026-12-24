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
  "user-request.js", // [D-2026-12-16-user-request] 검증 요청에 붙일 사용자 원문(보관 · 고르기 · 글) — 입력 훅 · 선택 답 수집 · codex-bridge 가 require(누락 시 조용히 비활성 — 배포 편입 필수)
  "classify.js", // [RULE-SUPPLY 묶음 2-나-2] 사용자 말 분류 실행(독립·세 자리 후보) — classify 명령이 require
  "curation.js", // [CURATION v3] 독립 큐레이션(입력 집계·제안기·2단 커밋·잠금) — codex-bridge curate·확장이 require
  "reseat.js", // [RULEBOOK-SEATS 3-7] 수칙서 칸 다시 보기(정리 담당 계열 독립 실행) — codex-bridge curate tick·curate reseat 가 require
  "overlap.js", // [D-2026-12-23-overlap-tidy] 겹치는 수칙 계산(질문·판독·승인 초안 — 모델 호출 없음) — reseat·확장이 require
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

// ── 남은 '설치 작업 중' 표시(배포 잠금 .deploy.lock) [조각 다 · D-2026-12-19-interrupted-install] ─────────────────────────────
// 표의 주인 판정과 옮기기는 bridge/map-runtime.js(deployLockHolder · reclaimDeadDeployLock — 지도 · 확장과 같은 회수 권리 사슬)가 한다. 표가 있을 때만 불러온다.
// Windows 는 끝난 프로그램의 번호를 다른 프로그램에 다시 준다 — 살아 있어 보이는 번호는 시간 초과 때 한 번 그 번호의 시작 시각을 묻는다(아래 글은
// src/claude-ghost.ts procQueryScript 와 같다 — tests/deploy-lock.test.js 가 견준다). 표를 만든 때 + 5초보다 늦게 시작했으면 번호 재사용이라 그 표의 주인은 끝났다.
const DEPLOY_RECLAIM_MAX = 5; // 한 번 잡으려 할 때 남은 표를 옮겨 보는 횟수의 상한
function procStartQueryScript(pids) {
  const ids = pids.filter((p) => Number.isSafeInteger(p) && p > 1).join(",");
  return `$ErrorActionPreference='SilentlyContinue';$ProgressPreference='SilentlyContinue';foreach($i in @(${ids})){$p=Get-Process -Id $i -ErrorAction SilentlyContinue;if($p){$t='?';try{$t=$p.StartTime.ToFileTimeUtc()}catch{};"$i $t"}else{"$i -"}}`;
}
// 그 번호의 시작 시각(FILETIME 글자) · 그 번호의 프로그램이 없으면 "-" · 묻지 못했으면 null · Windows 가 아니면 undefined(묻지 않음 — 번호 재사용을 가리지 않는다)
function queryProcStartFt(pid) {
  if (process.platform !== "win32") return undefined;
  try {
    const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const r = cp.spawnSync(ps, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(procStartQueryScript([pid]), "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true, timeout: 20000 });
    const m = new RegExp("^" + pid + " (\\S+)$", "m").exec(String((r && r.stdout) || "").replace(/\r/g, ""));
    if (!m) return null;
    return m[1] === "-" ? "-" : /^\d{6,20}$/.test(m[1]) ? m[1] : null;
  } catch { return null; }
}
const p2i = (n) => (n < 10 ? "0" : "") + n;
const lockWhen = (ms) => { const d = new Date(ms); return Number.isFinite(d.getTime()) ? `${d.getMonth() + 1}월 ${d.getDate()}일 ${p2i(d.getHours())}:${p2i(d.getMinutes())}` : "알 수 없는 때"; };
// 치우고 이어 간 한 줄(설치기 출력 · 끝줄에도 같은 줄) — 설치기는 한국어만 찍는다(읽는 쪽은 설치를 돌리는 Claude)
function deployReclaimLine(MR, h, rc) {
  const w = MR.deployLockWho(h.by);
  return `ℹ️  앞서 일하던 ${w[0]}(프로그램 번호 ${h.pid})${w[1]} 남기고 간 '설치 작업 중' 표시(배포 잠금)를 하네스가 치우고 설치를 이어 갔습니다 — 그 일은 이미 끝나 있었고, 지우지 않고 옆에 보관했습니다: ${rc.to}`
    + (rc.why === "reused" ? " (그 번호는 지금 다른 프로그램이 쓰고 있습니다)" : "");
}
// 남은 표 때문에 시작하지 못했을 때의 한 줄(종료 코드 1 — 종전과 같음). held = 마지막으로 본 남의 표 판정(MR.deployLockHolder 의 답 + blocked · startUnknown)
function deployHeldLine(MR, lockPath, h) {
  const head = "❌ 설치를 시작하지 못했습니다 — ";
  const tail = " 아무 파일도 바꾸지 않았습니다.";
  const who = h.tok ? MR.deployLockWho(h.by) : null; // 표를 읽었으면 누가 · 언제 남긴 표시인지도 적는다(결정 ③ — 구현 검증 1회차 보완)
  if (h.blocked || h.st === "dead" || h.st === "same-pid") {
    const why = !h.blocked ? "치우고 다시 잡는 일을 다섯 번 해 봐도 잡지 못했습니다"
      : h.blocked === "move-failed" ? "다른 프로그램이 그 파일을 열고 있어 다섯 번 해 봐도 옮기지 못했습니다"
        : h.blocked === "reclaim-busy" ? "다른 프로그램이 그 표시를 치우는 중이라 차례를 얻지 못했습니다"
          : h.blocked === "claim-failed" || h.blocked === "claim-tmp" ? "치울 차례를 적는 파일을 만들지 못했습니다(그 폴더의 저장 장치가 파일 연결을 지원하지 않으면 늘 그렇습니다)"
            : h.blocked === "not-dead" ? "그 번호를 그사이 다른 프로그램이 받았습니다"
              : "옮긴 내용을 다시 확인하지 못했습니다(" + h.blocked + ")";
    return head + (who ? `끝난 ${who[0]}(프로그램 번호 ${h.pid})${who[1]} ${lockWhen(h.since)}에 남긴` : `끝난 프로그램(프로그램 번호 ${h.pid})이 남긴`) + ` '설치 작업 중' 표시(배포 잠금 ${lockPath})를 치우려 했지만 ${why}.` + tail + " 잠시 뒤 설치를 다시 돌려 주세요.";
  }
  if (h.st === "alive" && !h.startUnknown) {
    const w = MR.deployLockWho(h.by);
    return head + `'설치 작업 중' 표시(배포 잠금 ${lockPath})를 ${w[0]}(프로그램 번호 ${h.pid} · ${lockWhen(h.since)}부터)${w[1]} 아직 잡고 있습니다.` + tail
      + " 그 프로그램이 끝나면 하네스가 표시를 스스로 치웁니다 — 그 뒤에 설치를 다시 돌려 주세요."
      + (h.by === "extension" ? " 그 VS Code 창이 멈춘 것이면 VS Code 를 완전히 닫았다가 다시 연 뒤 돌려 주세요." : "");
  }
  const why = h.st === "unreadable" ? "표시를 읽지 못했습니다"
    : h.st === "formless" ? "내용이 비어 있거나 알아볼 수 없는 꼴입니다 — 이 판보다 앞선 판이 만들다 멈춘 표시일 수 있습니다"
      : h.st === "unverified" ? `프로그램 번호 ${h.pid} 가 도는지 확인하지 못했습니다`
        : `프로그램 번호 ${h.pid} 가 돌고 있는데, 그 번호의 프로그램이 언제 시작됐는지 알 수 없어 번호를 다른 프로그램이 다시 받은 것인지 가리지 못했습니다`;
  return head + `'설치 작업 중' 표시(배포 잠금 ${lockPath})를 남긴 ` + (who ? `${who[0]}(${lockWhen(h.since)}에 만든 표시)${who[1]}` : "프로그램이") + ` 끝났는지 확인하지 못했습니다(${why}).` + tail
    + " 하네스는 확인하지 못한 표시를 치우지 않습니다 — 그 파일에 적힌 프로그램이 끝났는지 확인한 뒤(내용이 비어 있으면 그 파일을 고친 때 뒤로 설치나 VS Code 창이 일하는 중이 아닌지 확인한 뒤), 파일을 지우지 말고 옆 이름으로 옮기고 설치를 다시 돌려 주세요.";
}
// C-7 9차 → 조각 다: wx 파일 잠금 — 검사기(map-cutover)·확장과 같은 표(".deploy.lock" · 표를 다 쓴 임시 파일을 wx 로 만들어 그 이름에 연결 = 만드는 순간부터 표가 들어 있음 ·
// read-back fence). 남은 표: 끝난 주인(ESRCH) · 이 프로그램 번호의 남은 표는 회수 권리 사슬로 옆으로 옮기고 이어 간다 · 살아 있는 주인은 기다리다 시간 초과 때 Windows 에서
// 시작 시각을 한 번 물어 번호 재사용이면 옮긴다 · 꼴을 모르는 표와 읽지 못한 표는 치우지 않고 무엇이 막는지 알린다. map-runtime 을 불러오지 못하면 종전 판정 그대로.
// opts.queryStartFt = 시작 시각 묻기(시험이 바꿔 끼운다 — 없으면 queryProcStartFt). 반환 {ok, why, line?(남은 표 때문에 못 잡았을 때 찍을 한 줄), notes(치우고 이어 간 줄)}
function withDeployLock(fn, opts) {
  const crypto = require("crypto");
  const o = opts || {};
  const lockPath = path.join(BRIDGE_DIR, ".deploy.lock");
  const token = JSON.stringify({ v: 1, pid: process.pid, rnd: crypto.randomBytes(8).toString("hex"), ts: new Date().toISOString(), by: "installer" });
  const timeoutMs = Math.max(200, Number(process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS || 5000) || 5000);
  let t0 = Date.now();
  let staleWhy = null;
  let MR; // bridge/map-runtime.js — 남은 표를 처음 만났을 때만 불러온다(못 불러오면 null)
  let held = null, tries = 0;
  const notes = [], asked = new Set();
  for (;;) {
    if (Date.now() - t0 > timeoutMs) {
      // 살아 있어 보이는 번호 — 그 번호의 시작 시각을 한 번 묻는다(같은 표에 한 번 · Windows 에서만)
      if (MR && held && held.st === "alive" && held.tok && !asked.has(held.raw) && tries < DEPLOY_RECLAIM_MAX) {
        asked.add(held.raw);
        let ft;
        try { ft = (o.queryStartFt || queryProcStartFt)(held.pid); } catch { ft = null; }
        const re = ft === "-" ? true : MR.deployLockReused(held.tok.tsMs, ft);
        if (re === true) {
          tries++;
          const rc = MR.reclaimDeadDeployLock(lockPath, { expectRaw: held.raw, why: ft === "-" ? "exited" : "reused", by: "installer" });
          if (rc.ok) { if (rc.to) { const line = deployReclaimLine(MR, held, rc); notes.push(line); } held = null; t0 = Date.now(); continue; }
          held = Object.assign({}, held, { blocked: rc.why });
        } else if (re === null && ft !== undefined) held = Object.assign({}, held, { startUnknown: true });
      }
      if (MR && held) return { ok: false, why: "남은 표시", line: deployHeldLine(MR, lockPath, held), notes };
      return { ok: false, why: staleWhy || ("타임아웃(다른 배포/검사 진행 중): " + lockPath + " — 잠시 후 재실행"), notes };
    }
    let locked = false;
    const tmp = lockPath + ".tmp-" + process.pid + "-" + crypto.randomBytes(4).toString("hex");
    try {
      fs.writeFileSync(tmp, token, { flag: "wx" }); // 표를 다 쓴 임시 파일 → 그 이름에 연결(이미 있으면 EEXIST — 빈 잠금이 생기지 않는다 · 보관함 5364ebe0fed01b87)
      try { fs.linkSync(tmp, lockPath); locked = true; } finally { try { fs.unlinkSync(tmp); } catch { /* 무해 — 불러 쓰이지 않는 이름 */ } }
    } catch (e) { if (!e || (e.code !== "EEXIST" && e.code !== "EPERM")) return { ok: false, why: "잠금 오류: " + String((e && e.code) || e), notes }; }
    if (locked) {
      let back = null;
      try { back = fs.readFileSync(lockPath, "utf8"); } catch { back = null; }
      if (back === token) break; // read-back fence — 실패=삭제 없이 재시도(확인-후-삭제 TOCTOU 폐기)
    } else {
      if (MR === undefined) { try { MR = require(path.join(__dirname, "bridge", "map-runtime.js")); } catch { MR = null; } }
      if (MR) {
        const h = MR.deployLockHolder(lockPath, token);
        if (h.st === "mine") break; // 만든 직후의 확인 읽기만 실패했던 자기 표 — 이제 읽혀 내 표임이 확인됐다(그대로 두면 제 표를 남긴 채 시간 초과로 끝난다)
        // 같은 표를 다시 보면 앞서 옮기지 못한 까닭을 이어 간다 — 다섯 번을 다 쓴 뒤 시간 초과까지 기다려도 실패 줄이 그 까닭을 말하게(그 표의 주인이 끝난 것은 이미 봤다)
        held = h.st === "gone" ? held : held && held.blocked && held.raw === h.raw ? Object.assign({}, h, { blocked: held.blocked }) : h;
        if ((h.st === "dead" || h.st === "same-pid") && tries < DEPLOY_RECLAIM_MAX) { // 끝난 주인 · 이 프로그램 번호의 남은 표(이 설치기는 아직 잡지 않았다 — 같은 번호를 쓰던 앞선 프로그램)
          tries++;
          const rc = MR.reclaimDeadDeployLock(lockPath, { expectRaw: h.raw, why: h.st === "dead" ? "exited" : "same-pid", by: "installer" });
          if (rc.ok) { if (rc.to) notes.push(deployReclaimLine(MR, h, rc)); held = null; t0 = Date.now(); continue; }
          held = Object.assign({}, h, { blocked: rc.why });
        }
      } else {
        try { // 판정 도구를 불러오지 못함 — 종전 판정(ESRCH 만 끝남 · 치우지 않음)
          const cur = JSON.parse(fs.readFileSync(lockPath, "utf8"));
          const pid = Number(cur && cur.pid);
          if (Number.isInteger(pid) && pid > 0) {
            try { process.kill(pid, 0); staleWhy = null; }
            catch (ke) { if (ke && ke.code === "ESRCH") staleWhy = "잔존 잠금(" + lockPath + " · pid " + pid + " 사망) — pid 사망을 확인했다면 이 파일을 지우지 말고 옆 이름으로 옮긴 뒤 재실행"; }
          }
        } catch { /* 판독 불가/경합 소멸 — 재시도 */ }
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  let lockLost = false;
  try { fn(); }
  finally {
    let cur = null;
    try { cur = fs.readFileSync(lockPath, "utf8"); } catch { cur = null; }
    lockLost = cur !== token;
    if (!lockLost) { try { fs.unlinkSync(lockPath); } catch { /* 드묾 — 다음 획득자가 이 표를 '끝난 주인의 표'로 옮긴다 */ } }
  }
  return lockLost ? { ok: false, why: "임계구역 중 잠금 파일이 외부에서 변경됨 — 설치 상태 재확인 후 재실행 권장", notes } : { ok: true, why: null, notes };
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
  const notes = []; // [조각 다] 남은 '설치 작업 중' 표시를 치우고 이어 갔으면 그 한 줄 — 끝줄에도 같은 줄을 붙인다(cmdInstall)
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
    for (const n of locked.notes || []) { log(n); notes.push(n); }
    if (!locked.ok) { log(locked.line || ("❌ 배포 잠금 실패: " + locked.why)); process.exit(1); }
    if (stampStuck) { log("❌ 확장이 관리한다는 표식 파일(.bridge-deployed-by.json)을 지우지 못해 실행 파일을 바꾸지 않았습니다 — 그 파일의 권한·잠금을 확인한 뒤 다시 실행하세요."); process.exit(1); }
  }
  log(`✅ 브릿지 파일 ${BRIDGE_SCRIPTS.length}개 → ${BRIDGE_DIR}${dryRun ? "  (미리보기 — 복사 안 함)" : ""}`);
  return notes;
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
  // 확장이 코덱스 대화 기록을 읽어 둔 저장본(rollout-cache/ — 대화 글의 사본)은 어느 폴더에 있든 넣지 않는다(.vscodeignore 의 같은 줄과 같은 규칙).
  // 폴더 이름의 대소문자는 가리지 않는다 — Windows 에서는 이름의 대소문자만 다른 기존 폴더(Rollout-Cache)에 확장이 그대로 저장한다(구현 검증 2회차).
  // 일하는 쪽 폴더를 이 저장소의 out 아래로 지정해 쓰는 배치에서 저장본이 설치된 확장 폴더로 복사되면, 원본과 저장본을 지운 뒤에도 그 사본이 남는다(D-2026-12-13-rollout-resume 구현 검증 1회차).
  // 확장이 치운 Claude 의 낡은 '대화 잡음' 기록의 사본(claude-session-ghosts/ — 대화 번호 · 작업 폴더가 들어 있다)도 같은 규칙으로 넣지 않는다(D-2026-12-13-claude-ghost-sweep).
  // 설치기가 화면 쪽에 다 넣지 못해 맡긴 꾸러미(ext-stage/ · 만들던 임시 폴더 ext-stage.new-…)도 넣지 않는다 — 일하는 쪽 폴더가 out 아래면 꾸러미가 다음 꾸러미와 확장 폴더에 다시 담긴다(D-2026-12-18-install-self-complete).
  const skipDirs = new Set(["rollout-cache", "claude-session-ghosts", "user-requests", "ext-stage"]); // user-requests = 검증 요청에 붙일 사용자 원문(D-2026-12-16-user-request)
  const outRels = walkFiles(path.join(sourceRoot, "out")).filter((p) => !p.endsWith(".map") && !p.split(path.sep).slice(0, -1).some((seg) => skipDirs.has(seg.toLowerCase()) || seg.toLowerCase().startsWith("ext-stage.new-"))); // 폴더 마디만 본다(같은 이름의 파일은 종전대로 넣는다 — 구현 검증 3회차)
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
function buildInstallResult(ext, verify, version, sourceRoot = __dirname, bridgeFiles = BRIDGE_SCRIPTS, nowIso = new Date().toISOString(), stage = null) {
  const files = {};
  for (const f of bridgeFiles) files[f] = sha1OfFile(path.join(sourceRoot, "bridge", f));
  const screen = {};
  for (const rel of screenFileSet(sourceRoot)) { const h = sha1OfFile(path.join(sourceRoot, rel)); if (h) screen[rel] = h; }
  return {
    schema: "install-result-v1", ts: nowIso, version: String(version || ""),
    bridgeFp: bridgeGenerationFp(files),
    ext: { step: ext && ext.state === "updated" ? "updated" : "not-updated", why: (ext && ext.why) || null, verified: verify.state, differ: verify.differ.length, staleBuild: !!(ext && ext.staleBuild) },
    screen: Object.keys(screen).length ? screen : null,
    // [D-2026-12-18-install-self-complete] 화면 쪽을 다 넣지 못해 맡겨 둔 꾸러미의 정보 파일 지문(stageScreenPayload) — 없으면 null. 확장은 이 지문이 맞는 꾸러미로만 마저 넣는다.
    stage: stage && typeof stage.fp === "string" ? { fp: stage.fp } : null,
  };
}
// ── 화면 쪽을 다 넣지 못한 설치의 꾸러미 맡기기(D-2026-12-18-install-self-complete · 조각 나) ─────────────────────────────
// 설치기가 화면 쪽(VS Code 확장 폴더)에 이번 판을 넣지 못했으면, 넣으려던 파일(같은 버전 덮어 넣기와 같은 목록 · 같은 순서)과 이번 설치 파일(.vsix)을
// 일하는 쪽 폴더의 ext-stage 에 맡기고, 꾸러미 정보 파일(stage.json — 판 · 확장 이름 · 설치 시각 · 넣을 순서와 파일별 지문)의 지문을 설치 결과 기록에 적는다.
// 브릿지 확장은 켜질 때와 정기 처리 때 기록과 꾸러미를 대조해 자기 폴더에 마저 넣는다(src/ext-complete.ts) — 같은 판은 파일을 바꿔 넣고, 새 판은 VS Code 의 설치 명령으로 설치 파일을 넣는다.
// 맡기는 경우: 화면 쪽이 이번 판이 아니고(screenBehind) · 확장을 온전히 만든 설치이며(빌드 실패로 남은 판은 맡기지 않는다) · 설치기가 일부러 쓰지 않은 자리(git 작업 폴더)가 아니고 ·
// 넣을 핵심 파일(out/extension.js · package.json)이 이 폴더에 있을 때. 한 칸만 둔다 — 새로 맡길 때는 옆에 새로 만든 뒤 바꿔 끼우고, 화면 쪽까지 들어간 설치는 남은 꾸러미를 치운다.
const EXT_STAGE_DIR = "ext-stage";
const STAGE_SKIP_WHY = new Set(["target-checkout", "no-toolchain", "build-failed", "vsix-missing", "interrupted"]); // 맡기지 않는 까닭(작업 폴더 · 판을 온전히 만들지 못함 · 설치 도중)
function stageWanted(ext, verify) {
  if (!ext || ext.state === "preview" || ext.staleBuild) return false;
  if (!screenBehind(ext, verify)) return false;
  if (ext.state !== "updated") return !STAGE_SKIP_WHY.has(ext.why);
  return true; // 바꿨다고 했는데 견주니 다름(주 대상 · 마지막으로 켜졌던 설치본) — 그 폴더를 쓰는 창이 마저 넣는다
}
// 꾸러미를 만든다(성공하면 { fp } · 실패하면 null — 만들다 실패하면 남은 조각을 지우고 옛 꾸러미도 남기지 않는다: 이번 기록과 묶이지 않은 꾸러미가 남지 않게).
function stageScreenPayload(sourceRoot, version, extensionId, ts, vsixPath, bridgeDir = BRIDGE_DIR) {
  const crypto = require("crypto");
  const entries = sameVersionOverlayEntries(sourceRoot);
  const rels = entries.map((e) => e.targetRel.split(path.sep).join("/"));
  if (rels.length < 2 || rels[rels.length - 1] !== "package.json" || rels[rels.length - 2] !== "out/extension.js") { clearScreenStage(bridgeDir); return null; }
  const finalDir = path.join(bridgeDir, EXT_STAGE_DIR);
  const tmp = path.join(bridgeDir, `${EXT_STAGE_DIR}.new-${process.pid}-${Date.now()}`);
  const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 지우기는 할 수 있는 만큼 */ } };
  try {
    fs.mkdirSync(path.join(tmp, "files"), { recursive: true });
    const list = [];
    entries.forEach((e, i) => {
      const body = fs.readFileSync(path.join(sourceRoot, e.sourceRel));
      const dst = path.join(tmp, "files", e.targetRel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, body);
      if (!body.equals(fs.readFileSync(dst))) throw new Error("stage-copy-check");
      list.push({ rel: rels[i], sha1: crypto.createHash("sha1").update(body).digest("hex"), size: body.length });
    });
    let vsix = null;
    if (vsixPath && fs.existsSync(vsixPath)) {
      const vb = fs.readFileSync(vsixPath);
      const name = path.basename(vsixPath);
      fs.writeFileSync(path.join(tmp, name), vb);
      vsix = { name, sha1: crypto.createHash("sha1").update(vb).digest("hex"), size: vb.length };
    }
    const manifest = Buffer.from(JSON.stringify({ schema: "ext-stage-v1", ts, version: String(version || ""), extensionId: String(extensionId || ""), entries: list, vsix }, null, 1) + "\n", "utf8");
    fs.writeFileSync(path.join(tmp, "stage.json"), manifest);
    rm(finalDir);
    fs.renameSync(tmp, finalDir);
    return { fp: crypto.createHash("sha1").update(manifest).digest("hex") };
  } catch {
    rm(tmp); rm(finalDir);
    return null;
  }
}
function clearScreenStage(bridgeDir = BRIDGE_DIR) { try { fs.rmSync(path.join(bridgeDir, EXT_STAGE_DIR), { recursive: true, force: true }); } catch { /* 없으면 무시 */ } }
// 설치 결과 기록에 묶을 꾸러미(기록을 쓰기 바로 앞에서 부른다 — cmdInstall). 화면 쪽이 이번 판이 아니면(stageWanted) 넣으려던 파일을 맡기고, 아니면 남은 꾸러미를 치운다.
// 꾸러미와 기록은 같은 시각(nowIso) · 같은 판으로 묶는다(기록에는 꾸러미 정보 파일의 지문 — 확장은 그 지문이 맞는 꾸러미로만 넣는다). 맡기지 못하면 null(종전 기록과 같다).
// ext.staged = 맡겼는가 — 끝줄이 '스스로 마저 넣기' 한 줄을 붙일지 정한다.
function stageForRecord(ext, verify, nowIso, sourceRoot = __dirname, bridgeDir = BRIDGE_DIR) {
  let stage = null;
  try { if (stageWanted(ext, verify)) stage = stageScreenPayload(sourceRoot, ext.version, ext.extensionId, nowIso, ext.vsixPath, bridgeDir); else clearScreenStage(bridgeDir); } catch { stage = null; }
  if (ext) ext.staged = !!stage;
  return stage;
}
// 확장을 못 바꾼 이유와 할 일(끝줄용) — 열쇠는 tryInstallVsix 가 돌려주는 why.
const EXT_WHY_TEXT = {
  "no-toolchain": ["확장을 만들 도구도, 함께 온 설치 파일(VSIX)도 없습니다.", "'npm install' 을 먼저 실행한 뒤 설치를 다시 돌려 주세요."],
  "build-failed": ["확장 만들기(빌드)가 실패했고, 남아 있는 설치 파일(VSIX)도 없습니다.", "'npm install' 을 실행한 뒤 설치를 다시 돌려 주세요."],
  "vsix-missing": ["설치할 확장 파일(VSIX)을 찾지 못했습니다.", "'npm install' 을 실행한 뒤 설치를 다시 돌려 주세요."],
  "cli-not-found": ["VS Code 명령(code)을 찾지 못했습니다.", "VS Code 안의 터미널에서 설치를 다시 돌리거나, 환경변수 CODE_CLI 에 code 실행 파일 경로를 넣고 다시 돌려 주세요."],
  "list-unreadable": ["VS Code 에 설치된 확장 목록을 읽지 못했습니다.", "VS Code 를 완전히 닫았다가 다시 연 뒤 설치를 다시 돌려 주세요."],
  "install-failed": ["확장 설치 명령이 실패했습니다.", "위에 나온 오류를 확인한 뒤 설치를 다시 돌려 주세요."],
  // 주 대상이 작업 폴더: '직접 맞춰 주세요'라고만 하지 않는다(사용자 지적 2026-12-12) — 그 폴더에서 무엇을 하는지 적는다. 어느 폴더인지는 끝줄이 따로 적는다. 폴더를 옮기고 다시 돌리라는 길은 적지 않는다
  // (구현 검증 1회차: 확장 폴더를 따로 쓰는 창에서는 다시 돌린 설치가 그 창의 폴더에 넣지 않아, 안내를 따르면 그 창에 확장이 없는 채 설치 완료가 됐다).
  "target-checkout": ["VS Code 가 쓰는 브릿지 확장 폴더가 git 으로 관리하는 작업 폴더(.git 이 있음)라, 고치고 계신 파일을 덮지 않으려고 설치기가 손대지 않았습니다.", "그 작업 폴더에서 이 폴더와 같은 코드를 받은 뒤(예: git pull) 'npm run compile' 을 실행하고, 그 폴더의 확장을 쓰는 VS Code 창을 다시 불러옵니다 — 설치를 다시 돌려도 설치기는 작업 폴더의 파일을 덮지 않습니다."],
};
// ── 사용자에게 보이는 글의 이름과 차례(사용자 지적 2026-12-12: '이 확장'이 어느 확장인지 알 수 없고, '직접 맞춰 주세요'라고만 해 어디서 무엇을 하라는 것인지 빠져 있었다) ──
// 이 하네스의 VS Code 확장은 확장 목록에 보이는 이름을 함께 적는다(package.json 의 displayName — 글에 박아 두지 않는다). 그 이름에 다른 두 제품의 이름이 들어 있어,
// '이 확장'이라고만 쓰면 그 제품들의 확장으로 읽힌다. 할 일은 '어느 폴더(어느 창)에서 · 무엇을 누르거나 실행하고 · 어느 파일을 고르는지'를 차례로 적는다 —
// 설치기가 스스로 할 수 있는 일은 설치기가 하고(installIntoCopyDir), 설치기가 해 봤는데 안 된 일과 사용자가 정해야 하는 일(직접 두신 폴더 · 직접 정하신 설정)에만 적는다.
const EXT_DISPLAY = (() => { try { return String(require(path.join(__dirname, "package.json")).displayName || "").trim(); } catch { return ""; } })();
const BRIDGE_EXT = EXT_DISPLAY ? `브릿지 확장('${EXT_DISPLAY}')` : "브릿지 확장";
const LAST_USED = `VS Code 창이 마지막으로 쓰던 ${BRIDGE_EXT} 폴더`;
const EXT_WHO = `   어느 확장: ${BRIDGE_EXT} — 이 하네스가 VS Code 에 넣는 확장이고, Claude Code 확장이나 Codex 확장과는 다른 것입니다.`;
const KEY_PALETTE = "Ctrl+Shift+P(맥은 Cmd+Shift+P)";
const RELOAD_CMD = "'개발자: 창 다시 로드'(영문 화면: Developer: Reload Window)";
const VSIX_CMD = "'확장: VSIX에서 설치'(영문 화면: Extensions: Install from VSIX)";
const NO_SCREEN_NOTE = "   VS Code 의 브릿지 화면(대시보드)을 쓰지 않는다면 할 일이 없습니다 — 뒤에서 일하는 쪽은 이미 이번 판입니다.";
// 그 폴더를 이번 판으로 바꾸지 못한 까닭과 할 일(순수 — 끝줄이 쓴다). state = alsoUpdateLastActiveCopy 가 돌려준 상태.
// c = { version: 그 폴더의 버전 · skip: 넣어 보지 않은 까닭 · tried: 넣어 봤는데 안 된 까닭 · existing: 이번 버전이 들어갈 자리에 있던 것이나 같은 확장의 다른 폴더 · existingVersion: 그 다른 폴더의 버전 · self: 그 자리에 있던 것이 기록의 그 폴더 자신인가 · thisVersion: 이번 버전 · detail: 그 설치 명령이 낸 글 · vsixPath: 이번 설치가 쓴 설치 파일의 전체 경로 ·
//       src: 설치를 돌린 폴더 · fresh: 그 설치 파일을 이번 설치에서 새로 만들었는가 · staleText: 확장 만들기 실패의 글 · unknownDir: 그 폴더가 어디인지 모른다 }
// 돌려주는 값: { reason: 이유 한 줄 · steps: 할 일의 차례(없으면 빈 목록) · after: 뒷줄을 따로 적을 때의 그 줄 ·
//               rerun: 할 일에 '설치를 다시 실행'이 들어 있는가(끝줄의 단추 주의가 '다시 돌려 주세요'를 붙일지 정한다) · none: 할 일이 없을 때의 한 줄 }
//  · 그 창에 설치 파일(.vsix)을 넣으라는 차례는 그 파일을 이번 설치에서 새로 만들었을 때에만 적는다(구현 검증 12 · 13회차) — 아니면 먼저 새로 만들게 한다(개발용 도구까지 받는 명령으로 · 14회차).
//  · 다시 돌려도 바뀌지 않는 까닭에는 다시 돌리라고 적지 않는다(7 · 8회차) · 확장 폴더 지정을 빼고 돌리라고 적지 않는다(11회차).
function alsoGuide(state, c = {}) {
  const src = c.src || __dirname;
  const v = c.version || "알 수 없음";
  const rerun = `이 폴더(${src})에서 터미널을 열고 node install.js 를 다시 실행합니다.`;
  const reloadThat = `그 폴더의 확장을 쓰는 VS Code 창에서 ${KEY_PALETTE}를 누르고 ${RELOAD_CMD}를 고릅니다.`;
  const stale = c.staleText || "확장 만들기(빌드)가 실패했습니다";
  const retry = { steps: [rerun, "그래도 같으면 VS Code 를 완전히 닫았다가 다시 연 뒤 한 번 더 실행합니다."], rerun: true };
  // 그 창 안에서 설치 파일을 넣는 차례 — 그 창이 쓰는 폴더에 들어간다. 설치기가 해 봤는데 안 됐거나(다른 버전), 사용자가 넣을 폴더를 직접 정해 설치기가 그 밖에 쓰지 않는 경우에만 적는다.
  const viaVsix = { steps: [
    "그 폴더의 확장을 쓰는 VS Code 창을 엽니다(브릿지 대시보드가 옛 판으로 뜨는 창입니다).",
    `그 창에서 ${KEY_PALETTE}를 누르고 ${VSIX_CMD}를 고릅니다.`,
    `파일 고르는 창에서 이 파일을 고릅니다: ${c.vsixPath || path.join(src, "codex-bridge-(버전).vsix")}`,
    `설치가 끝나면 같은 창에서 ${KEY_PALETTE}를 누르고 ${RELOAD_CMD}를 고릅니다.`,
  ], rerun: false };
  // 설치 파일을 이번 설치에서 새로 만들지 못한 경우: 먼저 새로 만든다
  const rebuild = () => ({ steps: [
    `이 폴더(${src})에서 터미널을 열고 npm install --include=dev 를 실행합니다(확장을 만드는 도구까지 받습니다).`,
    "같은 터미널에서 node install.js 를 다시 실행합니다 — 확장의 설치 파일(.vsix)을 새로 만들고, 그 폴더도 다시 다룹니다.",
    "다시 실행한 설치의 끝줄을 확인합니다 — 그 폴더까지 바꿨으면 '설치 완료'가 나오고, 아니면 그 끝줄이 까닭과 다음 차례를 알려 줍니다.",
  ], rerun: true });
  const notFresh = " 지금 폴더의 설치 파일(.vsix)은 이번 설치에서 새로 만든 것이 아니라서, 이번 판으로 만든 것인지 설치기가 확인하지 못했습니다(확인되지 않은 파일을 그 창에 넣으라고 안내하지 않습니다).";
  const byVsix = (reason) => (c.fresh ? Object.assign({ reason }, viaVsix) : Object.assign({ reason: reason + notFresh }, rebuild()));
  // 설치기가 일부러 손대지 않는 자리(직접 두신 작업 폴더 · 연결 · 이름이 설치 꼴이 아닌 폴더): 그 자리의 파일은 그 자리에서 맞춘다 — 어디서 무엇을 하는지 적는다.
  // 그 자리를 옮기거나 지우고 설치를 다시 돌리라는 길은 적지 않는다(구현 검증 1회차: 확장 폴더를 따로 쓰는 창에서는 다시 돌린 설치가 그 창의 폴더에 넣지 않는다).
  const keepOnly = (reason, where) => ({ reason: reason + " 설치를 다시 돌려도 설치기는 그 자리에 쓰지 않습니다.", rerun: false, steps: [
    `${where}에서 이 폴더와 같은 코드로 맞춘 뒤(git 으로 받는 폴더라면 git pull) npm run compile 을 실행합니다.`,
    reloadThat,
  ] });
  switch (state) {
    case "other-version": {
      // 버전이 다르면 설치기가 그 폴더를 쓰던 VS Code 의 설치 명령으로 직접 넣는다(installIntoCopyDir) — 여기는 그것을 해 보지 않았거나(skip) 해 봤는데 안 된(tried) 경우다
      const old = `그 폴더의 확장은 옛 버전(${v})입니다. 버전이 다르면 파일만 바꿔 넣을 수 없어(VS Code 가 확장을 '이름-버전' 폴더와 자기 장부로 관리합니다) 설치기가 그 폴더를 쓰던 VS Code 의 설치 명령으로 이번 버전을 넣으려 했지만, `;
      if (c.tried === "no-cli") return byVsix(old + "그 VS Code 의 명령을 찾지 못했습니다(VS Code 를 옮겼거나 지웠을 수 있습니다 — 그 VS Code 를 더 쓰지 않는다면 할 일이 없습니다).");
      if (c.tried === "command-failed") return byVsix(old + "그 설치 명령이 실패했습니다" + (c.detail ? `(그 명령이 낸 글: ${c.detail})` : "") + ".");
      if (c.tried === "not-landed") return byVsix(old + "설치 명령이 끝난 뒤에도 그 확장 폴더에서 이번 버전을 찾지 못했습니다.");
      if (c.tried === "differs") return Object.assign({ reason: old + "넣은 뒤에 견주니 그 파일이 지금 폴더의 파일과 달랐습니다(쓴 설치 파일이 지금 폴더의 판으로 만든 것이 아닐 수 있습니다)." }, rebuild());
      if (c.tried === "unsure") return Object.assign({ reason: old + "그 확장 폴더나 VS Code 가 그 폴더에 둔 등록 목록(extensions.json)을 읽지 못했습니다(파일이 잠겨 있거나 그 글이 깨져 있을 수 있습니다)." }, retry);
      if (c.tried === "cli-unsure") return Object.assign({ reason: old + "그 VS Code 의 명령을 부를 준비를 하지 못했습니다." }, retry);
      // VS Code 의 등록 목록으로 그 폴더를 확인하지 못해 설치 명령을 부르지 않은 경우: 그 창 안에서 넣는 차례를 적는다 — 창 안에서 넣으면 그 창이 쓰는 프로필과 자리에 들어간다
      if (c.tried === "list-broken") return byVsix(old + "그 확장 폴더의 등록 목록(extensions.json)에 설치기가 받아들일 수 없는 내용이 있습니다(글이 깨졌거나, VS Code 가 쓰는 꼴이 아닌 줄이 있습니다) — 그런 목록으로는 그 설치 명령이 무엇을 기존 설치본으로 보고 바꿀지 설치기가 미리 알 수 없어, 그 명령을 부르지 않았습니다.");
      if (c.tried === "no-list") return byVsix(old + "그 확장 폴더에 VS Code 가 깔린 확장을 적어 두는 등록 목록(extensions.json)이 없습니다 — 그런 폴더에서는 그 설치 명령이 무엇을 기존 설치본으로 보고 바꿀지 설치기가 미리 알 수 없어, 그 명령을 부르지 않았습니다.");
      if (c.tried === "not-registered") return byVsix(old + "그 확장 폴더의 등록 목록(extensions.json)에 이 확장이 적혀 있지 않습니다(그 창이 기본이 아닌 프로필로 이 확장을 쓰고 있을 수 있습니다) — 그 설치 명령은 기본 프로필에 넣기 때문에 그 창의 확장을 바꾸지 못할 수 있어, 설치기가 그 명령을 부르지 않았습니다.");
      // 설치기가 일부러 그 VS Code 의 설치 명령을 부르지 않은 경우(이번 버전이 들어갈 자리에 이미 무엇이 있다 · 같은 확장의 다른 폴더가 있다): 그 명령은 그런 폴더를 지우거나 치울 수 있어,
      // 남겨 둘지는 사용자가 정한다. 안내는 어느 배치에서도 끝나는 길로 적는다 — 남겨 둘 폴더를 먼저 옮겨 두고, 그 창에서 설치 파일을 넣는다(그 창이 쓰는 자리에 들어간다).
      // '그 창을 다시 불러온 뒤 설치를 다시 실행'은 적지 않는다(구현 검증 2회차: 기록이 그대로인 배치에서는 같은 결과가 되풀이됐다).
      const keepFirst = (reason, what) => { const g = byVsix(reason); return Object.assign({}, g, { steps: [`${what} 남겨 두실 것이면, 먼저 VS Code 의 확장 폴더 밖으로 옮기거나 다른 곳에 복사해 둡니다(VS Code 가 확장을 새로 넣을 때 그것을 지울 수 있습니다).`, ...g.steps] }); };
      // 그 자리에 있는 것이 기록의 그 폴더 자신이면 폴더다(설치기가 폴더임을 확인한 자리다). 그 밖에는 폴더일 수도 · 파일일 수도 · 다른 곳으로 이어진 연결일 수도 있다 — 어느 것에도 맞는 말로
      // 적는다(3회차 보완: 파일이 그 자리에 있어도 '폴더가 있습니다'라고 했다).
      const takenWhy = " VS Code 의 설치 명령은 그 자리에 있던 것을 지우고 새로 넣기 때문에, 설치기가 그 명령을 부르지 않았습니다.";
      if (c.tried === "name-taken" && c.self) return keepFirst(`이번 버전이 들어갈 자리(${c.existing || "확장 이름-이번 버전"})에 이미 폴더가 있습니다(기록의 그 폴더 자신입니다 — 이름은 이번 버전인데 안의 내용은 옛 버전 ${v}입니다).${takenWhy}`, "그 자리의 폴더에 따로 두신 파일을");
      if (c.tried === "name-taken") return keepFirst(`이번 버전이 들어갈 자리(${c.existing || "확장 이름-이번 버전"})에 이미 같은 이름의 것이 있습니다(폴더일 수도 파일일 수도 있습니다).${takenWhy}`, "그 자리에 있는 것을(폴더라면 그 안에 따로 두신 파일을)");
      if (c.tried === "other-copy") {
        // 다른 자리를 어디서 알아봤는가에 따라 말이 갈린다: 그 폴더의 정보 파일(같은 확장 폴더에 이 확장의 폴더가 하나 더 있다) · VS Code 의 등록 목록(정보 파일은 없어도 이 확장의 자리로 적혀 있다)
        // 등록 목록으로 알아본 것은 '목록에 그렇게 적혀 있다'는 사실만 적는다 — 적힌 자리에 지금 무엇이 있는지는 설치기가 보지 않았다(4회차 보완: 등록만 남고 폴더가 없어도 폴더가 그대로 있다고 적었다).
        // 목록에 '다르게 적힌 줄'은 다른 자리로 적힌 것일 수도, 기록의 그 폴더가 다른 버전으로 적힌 것일 수도 있다 — 두 경우에 모두 맞는 말로 적고, 적힌 자리와 적힌 버전을 그대로 보여 준다.
        const listed = `(적힌 자리: ${c.existing || "알 수 없음"}${c.existingVersion ? " · 적힌 버전: " + c.existingVersion : ""})`;
        const whereNewer = c.registered ? `VS Code 가 그 확장 폴더에 둔 등록 목록(extensions.json)에 이 확장의 더 새 버전(${c.existingVersion})의 등록이 남아 있습니다${listed}` : `같은 확장 폴더에 더 새 버전(${c.existingVersion})의 폴더(${c.existing})가 이미 있습니다`;
        if (versionOrder(c.existingVersion, c.thisVersion) === 1) return { reason: `그 폴더의 확장은 옛 버전(${v})인데, ${whereNewer} — 설치기는 더 새 버전을 낮추지 않습니다.`, steps: [], rerun: false, none: c.registered ? "더 새 버전의 등록이 남아 있어, 설치기는 낮추지 않았습니다." : "더 새 버전의 폴더가 그대로 있습니다.",
          after: "   그 창이 그 더 새 버전으로 켜지면, 그 확장이 방금 넣은 뒤에서 일하는 쪽의 파일을 자기 버전의 것으로 다시 바꿀 수 있습니다(버전이 낮은 쪽을 새 버전에 맞추는 종전 동작입니다)." };
        const tail = `${c.existing || "이름을 알 수 없음"}${c.existingVersion ? " · 버전 " + c.existingVersion : ""}`;
        const whereOther = c.registered ? `VS Code 가 그 확장 폴더에 둔 등록 목록(extensions.json)에 이 확장이 그 폴더 · 그 버전(${v})과 다르게 적혀 있습니다${listed} — VS Code 는 목록에 적힌 자리를, 그 안의 정보 파일이 없어도 이 확장의 폴더로 봅니다` : `같은 확장 폴더에 이 확장의 폴더가 하나 더 있습니다(${tail})`;
        return keepFirst(`그 폴더의 확장은 옛 버전(${v})인데, ${whereOther}. VS Code 의 설치 명령은 같은 확장의 다른 폴더를 지우거나 치울 것으로 표시하는데, 그 폴더는 실행 중이거나 직접 두신 것일 수 있어 설치기가 그 명령을 부르지 않았습니다.`, c.registered ? `등록 목록에 적힌 그 자리(${c.existing || "알 수 없음"})에 있는 것을` : `그 다른 폴더(${c.existing || "같은 확장의 다른 폴더"})를`);
      }
      if (c.skip === "newer") return { reason: `그 폴더의 확장(버전 ${v})이 지금 설치한 버전보다 새 버전입니다 — 설치기는 더 새 버전을 낮추지 않습니다.`, steps: [], rerun: false, none: "그 폴더에는 더 새 버전이 그대로 있습니다.",
        // 그 창이 켜지면 더 새 버전인 확장이 설치기가 넣은 옛 버전의 실행 파일을 자기 것으로 맞춘다(버전이 낮은 쪽을 맞추는 종전 동작 — src/extension.ts decideManualBridgeSync) — 같은지 모른다고 적지 않고 그 사실을 적는다
        after: "   그 창을 열면 더 새 버전인 그 확장이, 방금 넣은 뒤에서 일하는 쪽의 파일을 자기 버전의 것으로 다시 바꿀 수 있습니다(버전이 낮은 쪽을 새 버전에 맞추는 종전 동작입니다)." };
      if (c.skip === "stale-build") return Object.assign({ reason: `${stale} — 덜 만들어졌을 수 있는 판이라, 그 폴더(옛 버전 ${v})에까지는 넣지 않았습니다.` }, rebuild());
      if (c.skip === "unverified-vsix") return Object.assign({ reason: `그 폴더의 확장은 옛 버전(${v})입니다. 지금 폴더의 설치 파일(.vsix)은 이번 설치에서 새로 만든 것이 아니고 이번 판으로 만든 것인지도 확인되지 않아, 설치기가 그 파일을 그 폴더에까지 넣지 않았습니다.` }, rebuild());
      if (c.skip === "outside") return byVsix(`그 폴더의 확장은 다른 버전(${v})입니다. 확장을 넣을 폴더를 직접 정하신 설치(환경 값 CODEX_BRIDGE_EXTENSIONS_DIR)라, 설치기는 정하신 폴더 밖에 쓰지 않았습니다.`);
      return byVsix(`그 폴더의 확장은 다른 버전(${v})이고, 설치기가 이번 버전을 넣지 못했습니다.`);
    }
    case "outside": return byVsix("확장을 넣을 폴더를 직접 정하신 설치(환경 값 CODEX_BRIDGE_EXTENSIONS_DIR)라 설치기는 정하신 폴더에만 썼습니다. 그 폴더는 정하신 폴더 밖에 있고, 이번 판과 같다고 확인되지 않았습니다.");
    case "protected": return keepOnly("그 폴더는 git 으로 관리하는 작업 폴더(.git 이 있음)입니다 — 고치고 계신 파일을 덮지 않으려고 설치기가 손대지 않았습니다.", "그 작업 폴더");
    case "linked": return keepOnly("그 자리는 다른 폴더로 이어진 연결(바로 가기 폴더)입니다 — 연결 너머의 파일을 덮지 않으려고 설치기가 손대지 않았습니다.", "연결이 가리키는 폴더");
    case "foreign": return keepOnly("그 폴더는 이름이 설치기나 VS Code 가 넣는 꼴(확장 이름-버전)이 아닙니다 — 직접 두신 폴더로 보고 설치기가 손대지 않았습니다.", "그 폴더");
    case "stale-build": return Object.assign({ reason: `${stale} — 덜 만들어졌을 수 있는 파일이라, 그 폴더에까지는 넣지 않았습니다.` }, rebuild());
    case "failed": return Object.assign({ reason: "그 폴더에 이번 판의 파일을 넣지 못했습니다(다른 프로그램이 그 파일을 잡고 있을 수 있습니다)." }, retry);
    default: return Object.assign({ reason: c.unknownDir ? "그 폴더가 어디인지 적어 둔 기록을 읽지 못했습니다(파일이 잠겨 있을 수 있습니다)." : "그 폴더를 읽지 못해 이번 판으로 바꾸지 못했습니다(파일이 잠겨 있을 수 있습니다)." }, retry);
  }
}
// 할 일 줄들을 끝줄의 꼴로(순수): 차례대로 1) 2) 3) · 할 일이 없으면 한 줄
function guideLines(g) {
  if (!g.steps.length) return ["   할 일: 없습니다 — " + (g.none || "설치기가 더 할 일이 없습니다.")];
  return ["   할 일(차례대로):", ...g.steps.map((s, i) => `     ${i + 1}) ${s}`)];
}
// 화면 쪽이 이번 설치의 판이 아닌가 — 못 바꿨거나, 바꿨다고 했지만 견주니 다르다.
function screenBehind(ext, verify) { return !ext || ext.state !== "updated" || (!!verify && verify.state === "differs"); }
// 그때 미리 알릴 것: 창을 다시 열면 덮는 단추가 보일 수 있다 — 이 판보다 앞서 설치된 옛 화면은 설치 결과 기록을 읽지 못해 종전처럼 그 단추('실행부 맞추기')를 낸다.
// 그 단추는 일하는 쪽의 실행 파일을 그 창(화면 쪽)이 가진 파일로 바꾼다 — 어느 쪽이 나중 것인지는 말하지 않는다(같은 번호의 판끼리는 설치기도 모른다 · 구현 검증 2회차 보완).
const DONT_PRESS = "   창을 다시 열었을 때 '실행부 맞추기'나 '화면 쪽 것으로 맞추기' 단추가 보여도 누르지 마세요 — 그 단추는 방금 넣은 실행 파일을 그 창(화면 쪽)이 가진 파일로 바꿉니다. 이번 설치를 마치려면 설치를 다시 돌려 주세요.";
// 다시 돌려도 달라지지 않는 까닭(설치기가 일부러 쓰지 않는 자리 · 설치 명령이 닿지 않는 자리)에서는 '다시 돌려 주세요'를 붙이지 않는다 — 단추 주의만 남긴다
// (구현 검증 8회차: 할 일 줄은 다시 돌려도 바뀌지 않는다고 하는데 두 줄 뒤에서 다시 돌리라고 했다).
const DONT_PRESS_NO_RERUN = DONT_PRESS.replace(" 이번 설치를 마치려면 설치를 다시 돌려 주세요.", "");
const NO_RERUN_WHY = new Set(["target-checkout"]); // 화면 쪽을 이번에 바꾸지 못한 까닭 가운데 그냥 다시 돌려서는 바뀌지 않는 것(그 폴더를 바꾸지 못한 갈래의 단추 주의는 alsoGuide 의 rerun 이 정한다)
// [D-2026-12-18-install-self-complete] 넣으려던 파일을 맡겨 둔 설치(ext.staged)의 끝줄에 더하는 한 줄 — 브릿지 확장이 켜진 창이 스스로 마저 넣는다. 그 창의 확장이
// 이 기능이 들어가기 전의 판이면 스스로 넣지 못하므로, 종전의 할 일은 '못 넣었을 때'의 길로 남긴다 — 그 할 일은 설치를 다시 하는 쪽(Claude 에게 맡겼으면 Claude)이 따르는 순서다.
// 사용자가 할 일은 화면에서 본다: 마저 넣은 뒤의 '창 다시 불러오기' 알림, 못 넣었을 때 창의 대시보드에 남는 '설치가 한쪽만 됐어요' 안내(할 일을 그 안내가 말한다 — install-half.ts).
// 다시 불러올 코드가 바뀌지 않은 설치(확장이 품은 실행 파일만 다름)는 마저 넣어도 '창 다시 불러오기' 알림이 뜨지 않는다 — 그래서 할 일의 기준을 그 알림으로 적지 않는다.
// 글은 사용자가 보는 장면(알림 · 대시보드 · 걸리는 때)으로 적는다 — 처리 순서(맡김 · 꾸러미 · 화면 쪽)로 쓴 글은 '알고리즘 설명 같다'는 지적을 받았다(2026-12-18).
const SELF_COMPLETE_NOTE = `   남은 일은 하네스가 스스로 합니다: 이번 설치는 VS Code 의 ${BRIDGE_EXT}까지는 들어가지 못했지만, 그 확장이 켜진 VS Code 창이 이번 설치 내용으로 확장을 스스로 마저 바꿉니다 — 창이 열려 있으면 보통 1분 안팎(PC 가 바쁘면 더 걸림), VS Code 가 꺼져 있으면 다음에 켤 때. 바꾼 뒤 그 창에 '창 다시 불러오기' 알림이 뜨면, 그 창에서 하던 대화를 마친 뒤 알림이나 대시보드의 '창 다시 불러오기'를 눌러 주세요(다시 불러올 것이 없으면 알림 없이 끝납니다). 하네스가 끝내 바꾸지 못하면 그 창의 대시보드에 '설치가 한쪽만 됐어요' 안내가 남아 무엇을 할지 알려 줍니다 — 아래 할 일은 그때 설치를 다시 하는 쪽(Claude 에게 맡겼으면 Claude)이 따르는 순서입니다.`;
// 맡긴 설치의 단추 주의에는 '이번 설치를 마치려면 설치를 다시 돌려 주세요'를 붙이지 않는다 — 마치는 일은 하네스가 스스로 한다(위 한 줄과 어긋나지 않게).
const dontPressFor = (ext, base) => (ext && ext.staged ? DONT_PRESS_NO_RERUN : base);
// '설치 미완료'로 끝날 때 덧붙일 줄(순수) — 일하는 쪽은 이미 새 판으로 바뀌었으므로, 화면 쪽이 그 판이 아니면 같은 주의가 필요하다(구현 검증 2회차: 미완료 길에는 그 줄이 없었다).
// reclaimed = 남은 '설치 작업 중' 표시를 치우고 이어 간 줄(copyBridge 가 돌려준 것 · 조각 다) — 있으면 맨 앞에 붙는다. 없으면 종전과 같은 줄이다.
function installIncompleteLines(ext, verify, reclaimed) {
  const lines = screenBehind(ext, verify) ? (ext && ext.staged ? [SELF_COMPLETE_NOTE, DONT_PRESS_NO_RERUN] : [DONT_PRESS]) : [];
  return Array.isArray(reclaimed) && reclaimed.length ? [...reclaimed, ...lines] : lines;
}
// 설치 끝줄(순수 — 시험이 직접 부른다). 확장 단계와 점검이 모두 성공으로 돌아온 뒤에만 불린다(실패는 '설치 미완료' 줄이 따로 맡는다).
//  · 화면 쪽을 바꿨고 견준 결과가 같음(또는 견주지 못함) → '설치 완료'
//  · 화면 쪽을 바꿨는데 견주니 다름 · 화면 쪽을 이번에 바꾸지 못함 → '부분 설치'(무엇이 안 됐는지 · 이유 · 할 일)
// reclaimed = 남은 '설치 작업 중' 표시를 치우고 이어 간 줄(조각 다) — 있으면 끝줄 묶음의 첫 줄(맨 앞 빈 줄 바로 뒤)에 붙는다. 없으면 종전과 같은 줄이다.
function installEndLines(ext, verify, claudeNote, reclaimed) {
  const lines = installEndLinesCore(ext, verify, claudeNote);
  return Array.isArray(reclaimed) && reclaimed.length ? [lines[0], ...reclaimed, ...lines.slice(1)] : lines;
}
function installEndLinesCore(ext, verify, claudeNote) {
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
  const dontPress = dontPressFor(ext, NO_RERUN_WHY.has(ext.why) ? DONT_PRESS_NO_RERUN : DONT_PRESS); // 화면 쪽을 이번에 바꾸지 못한 갈래(맨 아래)의 단추 주의(맡긴 설치는 다시 돌리라는 말 없이)
  if (ext.state === "updated" && verify.state !== "differs") {
    const check = verify.state === "same" ? `🔎 설치 확인: 설치된 확장의 파일 ${verify.checked}개가 지금 폴더의 파일과 같습니다.`
      : verify.state === "bridge-same" ? `🔎 설치 확인: 설치된 확장이 품은 실행 파일 ${verify.checked}개는 지금 폴더의 파일과 같습니다. 화면 쪽 파일은 지금 폴더에 만들어 둔 것이 없어 견주지 못했습니다.`
      : "🔎 설치 확인: 확장은 설치했지만, 설치된 확장 폴더를 찾지 못해 파일을 견주지는 못했습니다.";
    const stale = ext.staleBuild ? [`⚠️ ${staleText} — 방금 고친 소스의 내용이 아닐 수 있습니다. 'npm install' 을 실행한 뒤 설치를 다시 돌리는 것을 권합니다.`] : [];
    return ["", check, ...stale, done];
  }
  if (ext.state === "updated") {
    const again = "설치를 다시 돌려 주세요. 그래도 같으면 VS Code 를 완전히 닫았다가 다시 연 뒤 돌려 주세요.";
    // VS Code 창이 마지막으로 쓰던 브릿지 확장 폴더를 이번 판으로 바꾸지 못한 경우(verify.alsoWhy): 어느 폴더인지 · 까닭 · 할 일의 차례를 적는다(alsoGuide — 사용자 지적 2026-12-12).
    // 다른 파일의 수는 실제로 다른 파일이 있을 때만 적는다(구현 검증 6회차). 단추 주의에 '설치를 다시 돌려 주세요'를 붙이는 것은 할 일에 다시 실행이 들어 있을 때뿐이다(7 · 8회차).
    if (verify.alsoWhy) {
      const a = ext.also || {};
      const g = alsoGuide(verify.alsoWhy, { version: a.version, skip: a.skip, tried: a.tried, existing: a.existing, existingVersion: a.existingVersion, registered: !!a.registered, self: !!a.self, thisVersion: ext.version, detail: a.detail, vsixPath: ext.vsixPath, fresh: !!ext.vsixFresh, staleText, unknownDir: !a.target && verify.alsoWhy === "unsure" && !!ext.also });
      const head = verify.differ.length
        ? `화면 쪽(VS Code 확장)은 지금 폴더의 판과 다릅니다(파일 ${verify.differ.length}개).`
        : `${LAST_USED}는 이번 판으로 바꾸지 못했습니다.`;
      // 확장 만들기가 실패한 채 진행한 설치라는 사실은 이유에 함께 적는다(이미 그 글이 들어 있으면 되풀이하지 않는다)
      const staleNote = ext.staleBuild && !g.reason.includes(staleText) ? " " + staleText + "." : "";
      return ["",
        "⚠️ 부분 설치 — 뒤에서 일하는 쪽(브릿지·훅)은 지금 폴더의 판으로 바꿨지만, " + head,
        "   어느 폴더: " + (a.from || a.target || "알 수 없습니다(그 폴더를 적어 둔 위치 기록을 읽지 못했습니다)"),
        EXT_WHO,
        "   이유: " + g.reason + staleNote,
        ...(ext.staged ? [SELF_COMPLETE_NOTE] : []),
        ...guideLines(g),
        ...(g.steps.length ? [NO_SCREEN_NOTE] : []),
        // 실제로 다른 파일이 하나도 없으면 '화면이 다른 판으로 돈다'고 단정하지 않는다 — 설치기가 그 폴더를 바꾸지 않았다는 것까지만 사실이다(구현 검증 7회차: 내용이 같은데 다른 판으로 돈다고 했다).
        g.after ? g.after : verify.differ.length
          ? "   이대로 두면 그 창의 화면은 다른 판으로 돌고, 그 창을 다시 열 때 '설치가 한쪽만 됐다'는 안내가 나올 수 있습니다."
          : "   그 폴더의 확장이 이번 판과 같은지는 설치기가 확인하지 못했습니다 — 다르면 그 창을 다시 열 때 '설치가 한쪽만 됐다'는 안내가 나올 수 있습니다.",
        dontPressFor(ext, g.rerun ? DONT_PRESS : DONT_PRESS_NO_RERUN),
        "   " + claudeNote];
    }
    return ["",
      `⚠️ 부분 설치 — 뒤에서 일하는 쪽(브릿지·훅)은 지금 폴더의 판으로 바꿨지만, 화면 쪽(VS Code 확장)은 지금 폴더의 판과 다릅니다(파일 ${verify.differ.length}개).`,
      "   이유: " + (ext.staleBuild ? staleText + "." : "설치는 끝났지만 설치된 확장의 파일이 지금 폴더의 파일과 다릅니다."),
      ...(ext.staged ? [SELF_COMPLETE_NOTE] : []),
      "   할 일: " + (ext.staleBuild ? "'npm install' 을 실행한 뒤 설치를 다시 돌려 주세요." : again),
      "   이대로 두면 화면은 다른 판으로 돌고, 창을 다시 열 때 '설치가 한쪽만 됐다'는 안내가 나올 수 있습니다.",
      dontPressFor(ext, DONT_PRESS),
      "   " + claudeNote];
  }
  const t = EXT_WHY_TEXT[ext.why] || ["확장 설치를 끝내지 못했습니다.", "설치를 다시 돌려 주세요."];
  return ["",
    "⚠️ 부분 설치 — 뒤에서 일하는 쪽(브릿지·훅)은 지금 폴더의 판으로 바꿨지만, 화면 쪽(VS Code 확장)은 이번에 바꾸지 못했습니다.",
    ...(ext.why === "target-checkout" && ext.target ? ["   어느 폴더: " + ext.target, EXT_WHO] : []),
    "   이유: " + t[0],
    ...(ext.staged ? [SELF_COMPLETE_NOTE] : []),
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
  // 폴더이면(실제로는 옛 버전이 켜진다) 설치기는 그것을 가려내지 못한다 — 이 판단은 VS Code 가 치우려고 표시해 둔 것(.obsolete)을 읽지 않는다(폴더만 본다 · 9회차의 입력 · 보관).
  if (siblingHasThisBuild(parent, extensionId, version, sourceRoot, fsImpl)) return { state: "none" };
  return ownVersion !== null ? found(ownVersion) : { state: "unsure", dir };
}
// 미리보기가 그 설치본에 대해 알릴 한 줄(순수 — 없으면 null). 확장 설치를 할 수 있고(canInstall — 명령을 찾았고 만들 도구나 설치 파일이 있다) 기록의 자리에 설치기가 써도 되는 같은 버전의
// 설치본이 있을 때에만 알린다. 어느 폴더가 '이번 설치가 바꾸는 폴더'가 될지는 미리보기가 짐작하지 않는다 — 규칙을 조건문 그대로 적는다(구현 검증 6 ~ 8회차: 그 폴더를 짐작해 알리던 판은
// 짐작이 실제 설치와 어긋나는 배치가 회차마다 나왔다 — 빈 확장 폴더 · 아직 없는 확장 폴더 · 셸이 정해 둔 확장 폴더). 그 자리가 바로 그 폴더이면 실제 설치는 아무것도 더 하지 않는다.
function previewAlsoLine(canInstall, copy, version) {
  if (!canInstall || !copy || copy.state !== "match" || copy.version !== String(version || "")) return null;
  return `ℹ️  (미리보기) ${LAST_USED}(${copy.dir})가 이번 설치가 바꾸는 폴더와 다른 자리이면, 확장 설치 뒤에 그것도 같은 판으로 맞춥니다(이번 판의 파일로 바꿉니다).`;
}
// 두 버전의 앞뒤(x.y.z 숫자 비교): -1 = a 가 옛 버전 · 0 = 같음 · 1 = a 가 새 버전 · null = 견줄 수 없는 꼴(모르는 것을 옛 버전으로 치지 않는다).
function versionOrder(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10)), pb = String(b).split(".").map((n) => parseInt(n, 10));
  if (pa.length !== 3 || pb.length !== 3 || pa.some((n) => !Number.isFinite(n)) || pb.some((n) => !Number.isFinite(n))) return null;
  for (let i = 0; i < 3; i++) { if (pa[i] < pb[i]) return -1; if (pa[i] > pb[i]) return 1; }
  return 0;
}
// 그 폴더가 이번 판과 같다고 '확인'되는가(읽기만 한다). 확인 = 화면 쪽 파일까지 견줬고(지금 폴더에 out 이 있는데 그 목록을 읽지 못해 실행 파일만 견준 것은 확인이 아니다) 다른 것이 하나도 없다.
// 읽기가 잠깐 실패하면 같은 것을 다르다고 보거나(파일 하나를 못 읽음) 화면 쪽을 빼고 견주게 되므로 세 번까지 견줘 본다 — 읽기 실패는 '다름'이나 '견주지 못함'으로만 나타나므로,
// 확인된 같음이 실패 때문에 생기지는 않는다(구현 검증 11회차: 화면 쪽 목록을 한 번 못 읽은 대조를 그대로 믿어 다른 판을 같다고 적었고, 반대로 한 번 못 읽은 파일 때문에 같은 판을 다르다고 적었다).
function sameBuildConfirmed(src, dir, compareImpl) {
  const outDir = probeSync(() => fs.readdirSync(path.join(src, "out")));
  const expectScreen = !(!outDir.ok && outDir.missing); // 지금 폴더에 out 이 아예 없을 때에만, 화면 쪽 없이 견준 것을 온전한 대조로 본다
  for (let i = 0; i < 3; i++) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    const c = (compareImpl || compareInstalledExtension)(src, dir);
    if (c.checked > 0 && c.differ.length === 0 && (c.screenChecked > 0 || !expectScreen)) return true;
  }
  return false;
}
// ── 그 확장 폴더(parent)에 '이 확장의 다른 자리'가 있는가 — VS Code 의 설치 명령이 기존 설치본을 찾는 세 길을 그대로 살핀다 ──
// VS Code 의 설치 명령은 '같은 확장'의 기존 설치본을 스스로 찾아 지우거나 치울 것으로 표시한다. 찾는 길은 셋이다(이 PC 의 VS Code 1.146 설치 명령 코드를 읽어 확인 · 2026-12-12 3회차):
//  ① 이번 버전이 들어갈 자리의 이름(<게시자.이름>-<버전>) — 그 자리에 있던 것을 지우고 새로 넣는다(targetTakenIn).
//  ② 폴더 안의 정보 파일 — 폴더 이름이 무엇이든 정보 파일이 이 확장이라고 말하면 기존 설치본이다(otherCopiesIn).
//  ③ 그 확장 폴더의 등록 목록(extensions.json) — 이 확장으로 적힌 자리는 정보 파일이 없어져도 기존 설치본이다(registeredCopiesIn).
// 회차마다 이 가운데 하나씩 빠져 있었다(1회차: 이름만 봄 · 2회차: 자신을 뺌 · 3회차: 등록 목록을 보지 않음 · 자신을 연결을 풀어 가림 · 처음 찾은 하나만 돌려줌). 세 길을 모두 살피고,
// 기록의 그 폴더 자신은 '그 확장 폴더 안의 그 이름의 항목' 하나로만 가린다 — 연결을 풀어 견주지 않는다(3회차: 그 폴더를 가리키는 다른 이름의 연결까지 자신으로 빠졌다).

// 두 이름이 같은 항목 이름인가(Windows 는 대소문자를 가리지 않는다)
function sameEntryName(a, b, platform = process.platform) {
  const x = String(a || ""), y = String(b || "");
  if (!x || !y) return false;
  return platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
}
// 그 자리(dir)가 '그 확장 폴더(parent) 바로 아래의 그 이름(selfName)의 항목'인가 — 적힌 글로만 견준다(연결을 풀지 않는다)
function isRecordedEntry(dir, parent, selfName, platform = process.platform) {
  const norm = (p) => { const r = path.resolve(String(p)); return platform === "win32" ? r.toLowerCase() : r; };
  return norm(path.dirname(path.resolve(String(dir)))) === norm(parent) && sameEntryName(path.basename(String(dir)), selfName, platform);
}
// 찾은 자리들 가운데 가장 새 버전의 것 — 없으면 null. 버전을 견줄 수 없는 꼴(빈 글 · 숫자 셋이 아닌 글)인 것은 견줄 수 있는 것에 밀린다(먼저 찾았다고 앞서지 않는다) · 그런 것끼리는 먼저 찾은 것.
function newestCopy(list) {
  const known = (v) => versionOrder(v, v) === 0;
  let best = null;
  for (const c of list || []) {
    if (!best) { best = c; continue; }
    if (known(c.version) && (!known(best.version) || versionOrder(c.version, best.version) === 1)) best = c;
  }
  return best;
}
// ① 이번 버전이 들어갈 자리(<게시자.이름>-<버전> · 그 뒤에 플랫폼 꼬리가 붙은 이름)에 이미 무엇이 있는가 — 폴더든 연결이든 파일이든, 기록의 그 폴더 자신이든.
// VS Code 의 설치 명령은 그 자리에 있던 것을 지우고 새로 넣는다(구현 검증 2026-12-12 2회차: 기록의 그 폴더 자신을 빼고 살펴, 이름은 이번 버전인데 내용은 옛 버전인 폴더와
// 그 이름의 연결이 지워지는 길이 열렸다). 버전 글자가 앞부분만 같은 다른 버전(0.1.1 과 0.1.11)은 치지 않는다. { state: "none" } · { state: "exists", dir } · { state: "unsure" }(목록을 끝내 읽지 못함).
function targetTakenIn(parent, extensionId, version, fsImpl = fs) {
  const base = `${String(extensionId || "")}-${String(version || "")}`.toLowerCase();
  const list = probeSync(() => fsImpl.readdirSync(parent, { withFileTypes: true }));
  if (!list.ok) return { state: "unsure" };
  for (const ent of list.value) {
    const nm = ent.name.toLowerCase();
    if (nm === base || nm.startsWith(base + "-")) return { state: "exists", dir: path.join(parent, ent.name) };
  }
  return { state: "none" };
}
// ② 그 확장 폴더에 정보 파일이 이 확장이라고 말하는 다른 폴더(연결 포함)가 있는가 — 기록의 그 폴더(exceptDir) 자신은 항목 이름으로만 뺀다.
// 그래서 이번 버전의 이름만 보지 않는다(1회차: 이름만 살펴, 이름이 설치 꼴이 아닌 이웃의 작업 폴더가 지워지는 길과 이미 설치된 더 새 버전이 낮춰지는 길이 열렸다).
// 정보 파일이 없는 폴더는 여기서는 넘어간다 — 이름이 이 확장의 꼴이어도(2회차: 이름만으로 다른 설치본으로 봐, 정보 파일도 없는 보관 폴더 때문에 넣지 않았다). 그런 폴더가 등록 목록에
// 이 확장으로 적혀 있는지는 registeredCopiesIn 이 본다.
// 하나를 찾았다고 멈추지 않는다 — 모두 훑어 돌려준다(3회차: 처음 찾은 옛 버전만 돌려줘, 함께 있던 더 새 버전을 놓치고 옛 설치 파일을 넣으라고 안내했다).
// { state: "none", list: [] } · { state: "exists", dir, version, list, unsure }(dir · version = 찾은 것 가운데 가장 새 버전의 것 · list = 찾은 것 모두 · unsure = 읽지 못한 폴더도 있었는가) ·
// { state: "unsure", list: [] }(찾은 것은 없는데 목록이나 어느 폴더의 정보 파일을 끝내 읽지 못했거나 그 글이 깨져 있음 — 모르는 것을 없다고 치지 않는다).
function otherCopiesIn(parent, extensionId, exceptDir, fsImpl = fs, platform = process.platform) {
  const idL = String(extensionId || "").toLowerCase();
  const list = probeSync(() => fsImpl.readdirSync(parent, { withFileTypes: true }));
  if (!list.ok) return { state: "unsure", list: [] };
  const selfName = exceptDir && isRecordedEntry(exceptDir, parent, path.basename(String(exceptDir)), platform) ? path.basename(String(exceptDir)) : "";
  const found = [];
  let unsure = false;
  for (const ent of list.value) {
    if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
    if (selfName && sameEntryName(ent.name, selfName, platform)) continue; // 기록의 그 폴더 자신 — 그 이름의 항목 하나뿐이다(그 폴더를 가리키는 다른 이름의 연결은 다른 자리다)
    const dir = path.join(parent, ent.name);
    const text = probeSync(() => fsImpl.readFileSync(path.join(dir, "package.json"), "utf8"));
    if (!text.ok) { if (!text.missing) unsure = true; continue; }
    let meta = null;
    try { meta = JSON.parse(text.value); } catch { unsure = true; continue; }
    const id = meta && meta.publisher && meta.name ? `${meta.publisher}.${meta.name}`.toLowerCase() : "";
    if (id === idL) found.push({ dir, version: String(meta.version || "") });
  }
  if (found.length) { const top = newestCopy(found); return { state: "exists", dir: top.dir, version: top.version, list: found, unsure }; }
  return unsure ? { state: "unsure", list: [] } : { state: "none", list: [] };
}
// ③ 그 확장 폴더의 등록 목록(extensions.json — VS Code 가 그 폴더에 깔린 확장을 적어 두는 파일)이 기록의 그 폴더를 이 확장의 자리로 적어 두었는가, 다르게 적은 줄이 있는가 — 읽기만 한다.
// VS Code 는 그 목록에 적힌 자리를, 그 안의 정보 파일을 읽지 못해도 적힌 이름 · 버전의 기존 설치본으로 본다 — 같은 버전이면 그 자리를 통째로 지우고 다시 넣는다(3회차: 등록된 뒤에
// 정보 파일만 없어진 작업 폴더가, 설치기에게는 이 확장이 아닌 폴더로 보여 지워지는 길이 열렸다). 그래서 적힌 자리가 지금 어떤 상태인지는 묻지 않는다.
// 읽는 방식은 VS Code 보다 너그럽지 않게 한다(4회차: 전체 위치를 설치기가 풀어 읽다가 VS Code 와 다르게 읽었고 · VS Code 가 무시하거나 통째로 거부하는 목록을 확인으로 쳤고 ·
// 기록의 그 폴더에 적힌 버전을 버렸다):
//  · 목록을 푸는 방식과 줄 하나를 받아들이는 판별식은 VS Code 1.146 의 것을 그대로 옮긴다(validRegistryEntry). 어느 확장의 줄이든 그 판별식을 통과하지 못하는 줄이 하나라도 있으면
//    '모름'이다 — VS Code 는 그런 목록을 통째로 받지 않는다.
//  · 기록의 그 폴더가 '확인'되는 꼴은 하나뿐이다: 폴더 이름만 적은 값(relativeLocation)이 그 폴더의 이름과 같고, 적힌 버전이 그 폴더의 정보 파일 버전과 같다. VS Code 가 스스로 쓰는
//    목록은 이 꼴이다(이 PC 의 실제 목록: 서른일곱 줄 모두). 전체 위치(location)는 풀어 읽지 않는다 — 그 값만 있는 줄 · 그 폴더로 적혔지만 버전이 다른 줄 · 다른 이름으로 적힌 줄은 모두
//    '다르게 적힌 줄'이고, 하나라도 있으면 설치 명령을 부르지 않는다(그 줄에 적힌 버전은 더 새 버전을 살피는 데에 쓴다).
// 돌려주는 값: selfRegistered = 확인되는 꼴의 줄이 있는가 · noList = 목록이 아예 없는가 · list = 다르게 적힌 줄들({ dir: 적힌 자리(풀어 읽지 않은 글 그대로 — 폴더 이름만 적은 값은 그 확장
// 폴더 아래의 경로로) · version: 적힌 버전 · registered: true }).
//  { state: "none", list: [], selfRegistered, noList } · { state: "exists", dir, version, list, selfRegistered }(가장 새 버전으로 적힌 것) ·
//  { state: "unsure", list: [], broken }(목록이 있는데 끝내 읽지 못함 — broken 거짓 · 읽었는데 그 글이 깨져 있거나 목록 꼴이 아니거나 받아들여지지 않는 줄이 있음 — broken 참).
// 다른 자리가 없다는 것만으로는 부르지 않는다(installIntoCopyDir): 목록이 그 확장 폴더에 없으면 VS Code 는 옛 자리(사용자 자료 폴더)의 목록을 가져와 쓰는데 설치기는 그 자리를 모르고,
// 목록에 이 확장이 적혀 있지 않으면 그 창은 기본이 아닌 프로필로 이 확장을 쓰는 것이라 설치 명령(기본 프로필에 넣는다)이 그 창의 확장을 바꾸지 못한다.
function validRegistryEntry(e) {
  // VS Code 1.146 의 판별식 그대로: 물건이고 · 확장 이름이 글자이고(고유 번호는 없거나 글자) · 위치가 { path: 글자, scheme: 글자 } 이거나 빈 글이 아닌 글자이고 ·
  // 폴더 이름만 적은 값은 없거나 글자이고 · 버전이 빈 글이 아닌 글자다
  const isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x) && !(x instanceof RegExp) && !(x instanceof Date);
  if (!isObj(e)) return false;
  const id = e.identifier;
  if (!(!!id && typeof id === "object" && typeof id.id === "string" && (!id.uuid || typeof id.uuid === "string"))) return false;
  const loc = e.location;
  if (!((!!loc && typeof loc.path === "string" && typeof loc.scheme === "string") || (typeof loc === "string" && !!loc))) return false;
  if (!(typeof e.relativeLocation === "undefined" || typeof e.relativeLocation === "string")) return false;
  return !!e.version && typeof e.version === "string";
}
function registeredCopiesIn(parent, extensionId, exceptDir, exceptVersion, fsImpl = fs, platform = process.platform) {
  const idL = String(extensionId || "").toLowerCase();
  const UNSURE = { state: "unsure", list: [], selfRegistered: false, noList: false, broken: false };
  // 읽기는 됐는데 내용이 받아들여지지 않는 것(글이 깨짐 · 목록 꼴이 아님 · 받아들여지지 않는 줄)은 다시 읽어도 같다 — 잠깐의 읽기 실패와 갈라 알린다(broken)
  const BROKEN = { state: "unsure", list: [], selfRegistered: false, noList: false, broken: true };
  const text = probeSync(() => fsImpl.readFileSync(path.join(parent, "extensions.json"), "utf8"));
  if (!text.ok) return text.missing ? { state: "none", list: [], selfRegistered: false, noList: true } : UNSURE;
  let arr = null;
  try { arr = JSON.parse(String(text.value).trim() || "[]"); } catch { return BROKEN; } // 앞뒤 빈칸을 떼고, 빈 글이면 빈 목록 — VS Code 와 같다
  if (!Array.isArray(arr)) return BROKEN;
  const selfName = exceptDir && isRecordedEntry(exceptDir, parent, path.basename(String(exceptDir)), platform) ? path.basename(String(exceptDir)) : "";
  const selfVersion = String(exceptVersion || "");
  const found = [];
  let selfRegistered = false;
  for (const e of arr) {
    if (!validRegistryEntry(e)) return BROKEN;
    if (e.identifier.id.toLowerCase() !== idL) continue;
    const name = typeof e.relativeLocation === "string" && e.relativeLocation ? e.relativeLocation : null;
    if (name !== null && selfName && selfVersion && sameEntryName(name, selfName, platform) && e.version === selfVersion) { selfRegistered = true; continue; } // 확인되는 꼴
    found.push({ dir: name !== null ? path.join(parent, name) : typeof e.location === "string" ? e.location : e.location.path, version: e.version, registered: true });
  }
  if (!found.length) return { state: "none", list: [], selfRegistered, noList: false };
  const top = newestCopy(found);
  return { state: "exists", dir: top.dir, version: top.version, list: found, selfRegistered };
}
// 버전이 다른(옛 버전인) 그 폴더에도 이번 버전을 넣는다 — 사용자 지적(2026-12-12): 필요한 일이면 사용자에게 '그 창에서 직접 넣으라'고 넘기지 말고 설치기가 한다.
// 버전이 다르면 파일을 덮어 넣을 수 없다(VS Code 는 확장을 '이름-버전' 폴더와 자기 장부로 관리한다). 그래서 그 폴더를 띄웠던 VS Code(기록의 실행 파일 · 프로그램 폴더에서 유도한 명령)의
// 설치 명령을 한 번 더 부른다. 주 설치(어느 VS Code 명령을 고르고 그 명령이 어디에 넣는가)는 그대로다 — 기록으로 주 설치를 이끄는 것이 아니라(구현 검증 1 ~ 3회차에 걷어낸 구조)
// 하나를 더 넣는 것이다.
// 지키는 것:
//  · 이번 버전이 들어갈 자리가 비어 있고(targetTakenIn — 기록의 그 폴더 자신이 그 이름이어도 '있다'), 그 확장 폴더에 이 확장이 기록의 그 폴더 하나뿐일 때에만 부른다 — 정보 파일로도(otherCopiesIn)
//    VS Code 의 등록 목록으로도(registeredCopiesIn). 이 확장의 다른 자리가 하나라도 있거나(더 새 버전 · 이름이 설치 꼴이 아닌 작업 폴더 · 그 폴더를 가리키는 다른 이름의 연결 · 등록만 남고 정보 파일이 없어진 폴더)
//    그것을 확인하지 못하면 부르지 않는다. 그리고 그 등록 목록이 기록의 그 폴더를 이 확장의 자리로 적어 둔 것이 확인될 때에만 부른다(목록이 없거나 적혀 있지 않으면 부르지 않는다 — registeredCopiesIn 의 설명).
//    VS Code 의 설치 명령이 무엇을 기존 설치본으로 보고 바꿀지는 그 명령이 정하므로, 그 명령이 찾는 세 길 모두에서 바뀔 수 있는 것이 기록의 그 폴더 하나뿐인 배치에서만 맡긴다
//    (이웃 폴더에는 쓰지 않는다 — 구현 검증 5회차). 그 배치에서 일어나는 일은 버전 올리기다: 이번 버전의 폴더가 새로 생기고, VS Code 가 기록의 옛 버전 폴더를 치울 것으로 표시한다
//    (주 설치의 버전 올리기와 같다 — 그 폴더는 실제 폴더이고 작업 폴더가 아니며 이름이 설치 꼴이다 · lastActiveCopy 의 match).
//  · 버전을 낮추는 선택값(--force)을 주지 않는다 — 위의 확인이 보지 못한 더 새 버전이 등록돼 있으면 VS Code 가 스스로 거절한다.
//  · 넣을 확장 폴더는 그 폴더가 든 폴더 하나이고, 명령 줄이 아니라 환경 값(VSCODE_EXTENSIONS)으로 넘긴다 — 명령 줄에 적은 경로는 셸이 바꿔 읽을 수 있다(2회차). 명령과 설치 파일의 경로도
//    환경 값에 실린다. 그 환경 값을 싣지 못하면 부르지 않는다 — 그 값 없이 불린 명령은 자기 기본 확장 폴더에 넣는다(1회차: 명령을 만드는 순간의 파일 조회가 잠깐 실패하면 그 값이 빠진 채
//    불렸다 — 이미 있는 파일이고 도는 것을 확인한 명령이므로 여기서는 파일이 있는지를 다시 묻지 않고 환경 값 방식으로 고정한다).
//  · 넣은 뒤에는 그 확장 폴더에서 이번 버전의 폴더를 찾아 지금 폴더의 파일과 견준다 — 같다고 확인됐을 때에만 넣었다고 한다(sameBuildConfirmed).
// 돌려주는 값: { ok: true, dir, cli } · { ok: false, why, cli?, existing?, dir?, detail? } — why: "unsure"(그 확장 폴더나 등록 목록을 읽지 못함) · "other-copy"(이 확장의 다른 자리가 있음 — existing · existingVersion: 찾은 것 가운데 가장 새 버전 · registered: 등록 목록에서 찾은 것인가) ·
// "name-taken"(이번 버전이 들어갈 자리에 이미 무엇이 있음 — existing · self: 기록의 그 폴더 자신인가) · "no-list"(그 확장 폴더에 등록 목록이 없음) · "list-broken"(등록 목록의 글이 깨졌거나 받아들여지지 않는 줄이 있음) · "not-registered"(등록 목록에 기록의 그 폴더가 이 확장의 자리로 적혀 있지 않음) · "no-cli"(그 VS Code 의 명령이 없거나 돌지 않음) · "cli-unsure"(넣을 확장 폴더를 그 명령에 넘길 준비를 하지 못함) · "command-failed"(설치 명령이 실패 — detail: 그 명령이 낸 글의 끝부분) ·
// "not-landed"(명령은 끝났는데 그 확장 폴더에 이번 버전이 없음) · "differs"(넣었지만 견주니 다름 — dir: 새로 생긴 폴더).
function installIntoCopyDir(copy, host, vsixPath, extensionId, version, opts = {}) {
  const spawnImpl = opts.spawnSyncImpl || cp.spawnSync, env = opts.env || process.env, src = opts.sourceRoot || __dirname;
  const parent = path.dirname(String(copy.dir));
  const fsI = opts.fsImpl || fs;
  // 세 길을 모두 살핀 뒤에 정한다 — 하나에서 걸렸다고 나머지를 건너뛰지 않는다(부를지 말지와, 안내에 쓸 '가장 새 버전'은 따로 정한다 · 3회차)
  const taken = targetTakenIn(parent, extensionId, version, fsI);
  const others = otherCopiesIn(parent, extensionId, copy.dir, fsI);
  const registered = registeredCopiesIn(parent, extensionId, copy.dir, copy.version, fsI);
  // 이번 버전보다 새 버전이 어느 길에서든 하나라도 보이면 그 사실이 먼저다 — 그 창에 옛 설치 파일을 넣으라고 안내하지 않는다(자리가 차 있거나 옛 버전의 폴더가 함께 있어도)
  const newer = newestCopy([...others.list, ...registered.list].filter((c) => versionOrder(c.version, version) === 1));
  if (newer) return { ok: false, why: "other-copy", existing: newer.dir, existingVersion: newer.version, registered: !!newer.registered };
  if (taken.state === "unsure") return { ok: false, why: "unsure" };
  if (taken.state === "exists") return { ok: false, why: "name-taken", existing: taken.dir, self: isRecordedEntry(taken.dir, parent, path.basename(String(copy.dir))) };
  if (others.state === "exists") return { ok: false, why: "other-copy", existing: others.dir, existingVersion: others.version };
  if (registered.state === "exists") return { ok: false, why: "other-copy", existing: registered.dir, existingVersion: registered.version, registered: true };
  if (others.state === "unsure") return { ok: false, why: "unsure" };
  if (registered.state === "unsure") return { ok: false, why: registered.broken ? "list-broken" : "unsure" }; // 내용이 받아들여지지 않는 목록은 다시 돌려도 같다 — 다시 실행을 안내하지 않는 까닭으로 가른다
  // 다른 자리가 없다는 것만으로는 부르지 않는다 — VS Code 의 등록 목록이 기록의 그 폴더를 이 확장의 자리로 적어 둔 것이 확인돼야 한다. 목록이 없으면 VS Code 가 설치기가 모르는 옛 자리의 목록을
  // 가져와 쓸 수 있고(no-list), 목록에 적혀 있지 않으면 그 창은 기본이 아닌 프로필로 이 확장을 쓰는 것이라 이 명령(기본 프로필에 넣는다)이 그 창의 확장을 바꾸지 못한다(not-registered).
  if (!registered.selfRegistered) return { ok: false, why: registered.noList ? "no-list" : "not-registered" };
  let cli = null;
  for (const tok of recordedCodeClis(host)) { if (isExistingFile(tok) && codeCliWorks(tok, env, spawnImpl)) { cli = tok; break; } }
  if (!cli) return { ok: false, why: "no-cli" };
  const call = codeCall(cli, ["--install-extension", { path: vsixPath }], Object.assign({}, env, { VSCODE_EXTENSIONS: parent }), process.platform, () => true);
  if (!call.env || call.env.VSCODE_EXTENSIONS !== parent) return { ok: false, why: "cli-unsure", cli };
  let r = null;
  try { r = spawnImpl(call.command, codeSpawnOptions(call, 120000)); } catch { r = null; }
  if (!(r && r.status === 0)) return { ok: false, why: "command-failed", cli, detail: String((r && (r.stderr || r.stdout)) || "").replace(/\s+/g, " ").trim().slice(-300) };
  const dir = findInstalledExtensionDir([parent], extensionId, version);
  if (!dir) return { ok: false, why: "not-landed", cli };
  return sameBuildConfirmed(src, dir, opts.compareImpl) ? { ok: true, dir, cli } : { ok: false, why: "differs", cli, dir };
}
// 넣지 못한 까닭의 짧은 글(설치 도중의 알림 줄에 쓴다 — 자세한 까닭과 할 일은 끝줄이 적는다 · alsoGuide)
const COPY_SHORT_WHY = {
  "unsure": "그 확장 폴더나 등록 목록을 읽지 못함", "name-taken": "이번 버전이 들어갈 자리에 이미 같은 이름의 것이 있어 설치 명령을 부르지 않음", "other-copy": "그 확장 폴더에 이 확장의 다른 자리가 있어 설치 명령을 부르지 않음", "newer-there": "그 확장 폴더에 더 새 버전이 이미 있어 낮추지 않음", "newer-listed": "VS Code 의 등록 목록에 더 새 버전이 적혀 있어 낮추지 않음", "no-list": "그 확장 폴더에 VS Code 의 등록 목록이 없어 설치 명령을 부르지 않음", "list-broken": "VS Code 의 등록 목록에 받아들일 수 없는 내용이 있어 설치 명령을 부르지 않음", "not-registered": "VS Code 의 등록 목록에 이 확장이 적혀 있지 않아 설치 명령을 부르지 않음", "listed-differently": "VS Code 의 등록 목록에 이 확장이 그 폴더 · 그 버전과 다르게 적혀 있어 설치 명령을 부르지 않음", "no-cli": "그 폴더를 쓰던 VS Code 의 명령을 찾지 못함",
  "cli-unsure": "그 VS Code 의 명령을 부를 준비를 하지 못함", "command-failed": "그 VS Code 의 설치 명령이 실패함", "not-landed": "설치 명령 뒤에도 그 확장 폴더에 이번 버전이 없음", "differs": "넣은 파일이 지금 폴더의 파일과 다름",
  "newer": "그 폴더의 확장이 더 새 버전이라 낮추지 않음", "stale-build": "확장 만들기(빌드)가 실패한 채 진행한 설치라 넣지 않음", "outside": "확장 폴더를 직접 정하신 설치라 그 밖에는 쓰지 않음",
  "unknown-version": "버전의 앞뒤를 견줄 수 없어 넣지 않음", "unverified-vsix": "설치 파일이 이번 판으로 만든 것인지 확인되지 않아 넣지 않음", "no-means": "넣을 수단이 없음",
};
// 그 폴더도 이번 판으로 바꾼다(확장 단계가 '바꿨다'로 끝난 뒤에만 부른다). 돌려주는 값: null = 할 것이 없다 · { target, state } = 그 폴더에 한 일:
// "updated"(같은 버전이라 덮어 넣었다 · 옛 버전이라 그 VS Code 의 설치 명령으로 이번 버전을 넣었다 — how: "vsix" · target 은 새로 생긴 폴더) · "failed"(덮어 넣지 못했다) ·
// "other-version"(다른 버전인데 이번 버전을 넣지 못했다 — skip: 넣어 보지 않은 까닭 · tried: 넣어 봤는데 안 된 까닭) · "unsure"(읽지 못했다) · "protected"(git 으로 관리하는 작업 폴더라 쓰지 않았다) ·
// "linked"(다른 곳으로 이어진 연결이라 쓰지 않았다) · "foreign"(폴더 이름이 설치된 확장의 꼴이 아니라 쓰지 않았다) · "outside"(직접 정한 확장 폴더 밖이라 쓰지 않았고 같다고 확인되지 않았다) ·
// "stale-build"(확장 만들기가 실패한 채 진행한 설치라 넣지 않았다 — opts.staleBuild: 덜 만들어졌을 수 있는 파일을 다른 폴더에까지 퍼뜨리지 않는다).
// "updated" 가 아닌 것들은 '그 폴더가 이번 판이 아니다(또는 모른다)'라는 뜻이다 — 설치 뒤의 확인(verifyInstalledExtension)이 그 상태를 그대로 받아 '다름'으로 적는다:
// 설치 결과 기록이 '바꿨다 · 같다'가 되지 않아, 그 폴더의 창에 실행 파일을 옛 판으로 되돌리는 단추가 열리지 않는다.
// opts.host = 그 폴더를 적어 둔 기록 · opts.vsixPath = 이번 설치가 쓴 설치 파일 · opts.vsixOk = 그 파일이 이번 판으로 만든 것이라고 설치기가 말할 수 있는가 — 셋 다 갖춰졌을 때에만 옛 버전의 폴더에 이번 버전을 넣어 본다(installIntoCopyDir · 시험은 opts.installImpl 로 바꿔 넣는다).
function alsoUpdateLastActiveCopy(copy, extensionId, version, opts = {}) {
  const log = opts.log || (() => {});
  if (!copy || copy.state === "none") return null;
  if (copy.state === "unsure") {
    log(copy.dir
      ? `ℹ️  ${LAST_USED}(${copy.dir})를 지금 읽지 못해 같은 판으로 맞추지 못했습니다.`
      : `ℹ️  ${BRIDGE_EXT}이 적어 둔 위치 기록을 지금 읽지 못해, ${LAST_USED}를 확인하지 못했습니다.`);
    return { target: copy.dir || null, state: "unsure" };
  }
  if (copy.state === "protected") {
    log(`ℹ️  ${LAST_USED}(${copy.dir})는 git 으로 관리하는 작업 폴더(.git 이 있음)라 설치기가 손대지 않았습니다 — 고치고 계신 파일을 덮지 않습니다.`);
    return { target: copy.dir, state: "protected" };
  }
  if (copy.state === "linked") {
    log(`ℹ️  ${LAST_USED}(${copy.dir})는 다른 폴더로 이어진 연결(바로 가기 폴더)이라 설치기가 손대지 않았습니다 — 연결 너머의 파일을 덮지 않습니다.`);
    return { target: copy.dir, state: "linked" };
  }
  if (copy.state === "foreign") {
    log(`ℹ️  ${LAST_USED}(${copy.dir})는 폴더 이름이 설치기나 VS Code 가 넣는 꼴(확장 이름-버전)이 아니라, 직접 두신 폴더로 보고 설치기가 손대지 않았습니다.`);
    return { target: copy.dir, state: "foreign" };
  }
  if (copy.version !== String(version || "")) {
    // 버전이 다르다 — 옛 버전이면 그 폴더를 쓰던 VS Code 의 설치 명령으로 이번 버전을 넣는다(installIntoCopyDir). 넣어 보지 않는 경우: 직접 정한 확장 폴더 밖(쓰는 곳은 사용자가 정한 폴더뿐 · 10회차) ·
    // 그 폴더가 더 새 버전이거나(낮추지 않는다) 버전의 앞뒤를 견줄 수 없음(모르는 것을 옛 버전으로 치지 않는다) · 확장 만들기가 실패한 채 진행한 설치(덜 만들어졌을 수 있는 판을 퍼뜨리지 않는다) · 기록이나 설치 파일을 받지 못함 ·
    // 그 설치 파일이 이번 판으로 만든 것이라고 설치기가 말할 수 없음(opts.vsixOk 가 아님 — 이번 설치에서 새로 만든 파일일 때에만 참이다 · 구현 검증 12 · 13회차의 규칙: 확인되지 않은 설치 파일을 다른 폴더에 넣지 않는다. 방금 그 파일로 설치한 폴더를 견줘 확인하는 길은 두지 않는다 — 설치기가 '방금 설치한 폴더'로 찾은 것이 주 설치가 실제로 넣은 폴더가 아닐 수 있다 · 2026-12-12 1회차).
    const order = versionOrder(copy.version, version);
    let skip = null, tried = null, existing = null, landed = null, detail = null, existingVersion = null, self = false, registered = false;
    if (copy.state !== "match") skip = "outside";
    else if (order !== -1) skip = order === 1 ? "newer" : "unknown-version";
    else if (opts.staleBuild) skip = "stale-build";
    else if (!opts.host || !opts.vsixPath) skip = "no-means";
    else if (!opts.vsixOk) skip = "unverified-vsix";
    else {
      const r = (opts.installImpl || installIntoCopyDir)(copy, opts.host, opts.vsixPath, extensionId, version, opts);
      if (r && r.ok) {
        log(`✅ ${LAST_USED}(${copy.dir} · 옛 버전 ${copy.version})가 든 확장 폴더에도 이번 버전을 넣었습니다: ${r.dir}`);
        log(`   그 폴더를 쓰던 VS Code 의 설치 명령으로 넣었습니다(명령: ${r.cli}). 그 VS Code 창은 다시 불러와야 새 버전으로 돕니다.`);
        return { target: r.dir, state: "updated", how: "vsix", from: copy.dir, cli: r.cli };
      }
      tried = (r && r.why) || "command-failed";
      existing = (r && r.existing) || null;
      landed = (r && r.dir) || null;
      detail = (r && r.detail) || null;
      existingVersion = (r && r.existingVersion) || null;
      self = !!(r && r.self);
      registered = !!(r && r.registered);
    }
    const newerThere = tried === "other-copy" && versionOrder(existingVersion, version) === 1; // 그 확장 폴더에 더 새 버전이 이미 있어 부르지 않았다
    // 등록 목록으로 알아본 것은 도중 알림에서도 '목록에 그렇게 적혀 있다'고만 말한다 — 적힌 자리에 실제로 무엇이 있는지는 보지 않았다(5회차 보완: 끝줄만 고치고 이 짧은 글은 더 새 버전이 있다고 말했다)
    const short = COPY_SHORT_WHY[newerThere ? (registered ? "newer-listed" : "newer-there") : tried === "other-copy" && registered ? "listed-differently" : tried || skip] || COPY_SHORT_WHY["no-means"];
    log(`ℹ️  ${LAST_USED}(${copy.dir})는 다른 버전(${copy.version || "알 수 없음"})이고, 설치기가 이번 버전을 넣지 못했습니다(${short}).`);
    if (detail) log(`   그 설치 명령이 낸 글: ${detail}`);
    // 넣었지만 견주니 달랐던 경우에는 새로 생긴 그 폴더를 견줄 자리로 돌려준다 — 설치 뒤의 확인이 실제로 다른 파일을 센다(구현 검증 1회차: 옛 폴더를 돌려줘 다른 파일의 수가 어긋났다). from = 기록의 그 폴더.
    return { target: landed || copy.dir, from: copy.dir, state: "other-version", version: copy.version, skip, tried, existing, existingVersion, registered, self, detail };
  }
  if (copy.state === "outside") {
    // 사용자가 확장 폴더를 직접 정한 설치: 그 밖의 자리에는 쓰지 않는다. 읽어서 이번 판과 같음을 '확인'한 경우에만 알릴 것이 없고(sameBuildConfirmed), 아니면 '바꾸지 않았다'로 남긴다.
    if (sameBuildConfirmed(opts.sourceRoot || __dirname, copy.dir, opts.compareImpl)) return null;
    log(`ℹ️  ${LAST_USED}(${copy.dir})는 직접 정하신 확장 폴더 밖에 있어 설치기가 쓰지 않았습니다 — 이번 판과 같다고 확인되지 않았습니다.`);
    return { target: copy.dir, state: "outside" };
  }
  if (opts.staleBuild) {
    log(`ℹ️  확장 만들기(빌드)가 실패한 채 진행한 설치라, ${LAST_USED}(${copy.dir})에는 넣지 않았습니다.`);
    return { target: copy.dir, state: "stale-build" };
  }
  const over = (opts.overlayImpl || overlaySameVersionExtension)(opts.sourceRoot || __dirname, copy.dir, extensionId, version);
  if (!over.ok) {
    log(`ℹ️  ${LAST_USED}(${copy.dir})를 같은 판으로 맞추지 못했습니다: ${over.why}`);
    if (over.backupDir) log(`   복구용 백업: ${over.backupDir}`);
    return { target: copy.dir, state: "failed", why: over.why };
  }
  log(`✅ ${LAST_USED}도 같은 판으로 맞췄습니다(이번 판의 파일로 바꿨습니다): ${copy.dir}`);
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
    log(`ℹ️  VS Code 위치: ${BRIDGE_EXT}이 마지막으로 켜졌을 때 적어 둔 곳을 씁니다(명령: ${picked.cli}).`);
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
  let checkoutTarget = null; // 주 대상이 git 으로 관리하는 작업 폴더라 손대지 않은 경우의 그 폴더
  // [D-2026-12-18-install-self-complete] 화면 쪽 단계가 실패로 끝나도 결과에 싣는다 — 맡길 꾸러미(stageScreenPayload)에 이번 설치 파일을 함께 맡기고,
  // 확장 만들기가 실패한 채 진행한 설치(덜 만들어졌을 수 있는 판)는 맡기지 않는다. 성공 갈래는 종전처럼 extra 로 같은 값을 싣는다.
  let vsixAt = null, buildStale = false;
  const step = (ok, state, why, extra) => Object.assign({ ok, state, why: why || null, extensionId, version, vsixFresh, vsixPath: vsixAt, staleBuild: buildStale }, checkoutTarget ? { target: checkoutTarget } : {}, extra || {});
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
  buildStale = !(b && b.status === 0);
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
  vsixAt = vsixPath;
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
      log(`ℹ️  VS Code 가 쓰는 ${BRIDGE_EXT} 폴더(${target})가 git 으로 관리하는 작업 폴더(.git 이 있음)라 같은 버전 갱신을 하지 않았습니다 — 고치고 계신 파일을 덮지 않습니다.`);
      checkoutTarget = target; // 끝줄이 어느 폴더인지 적는 데 쓴다(step 이 결과에 실어 준다)
      return step(true, "not-updated", "target-checkout");
    }
    if (targetIs === "unsure") {
      log(`ℹ️  VS Code 가 쓰는 ${BRIDGE_EXT} 폴더(${target})가 git 으로 관리하는 작업 폴더인지 확인하지 못해(.git 을 끝내 읽지 못함) 같은 버전 갱신을 하지 않았습니다 — 작업 폴더일 수 있는 자리에는 쓰지 않습니다.`);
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
    const alsoO = alsoUpdateLastActiveCopy(copyOf(picked, target), extensionId, version, { log, staleBuild, host: hostForCopy(picked), vsixPath, vsixOk: vsixFresh });
    return step(true, "updated", null, { how: "overlay", target, codeCli, staleBuild, also: alsoO, vsixPath });
  }
  if (installResult.kind === "installed") {
    log(`✅ 확장 설치: ${vsix}  (code: ${codeCli})`);
    // 방금 설치된 폴더(후보에서 찾는다 — 찾지 못하면 null: 실제로 바꾼 폴더를 모르는 것이다)와 견주어, 마지막으로 켜졌던 설치본이 따로 있으면 그것도 맞춘다
    const alsoV = alsoUpdateLastActiveCopy(copyOf(picked, findInstalledExtensionDir(extensionRootCandidates(codeCli), extensionId, version)), extensionId, version, { log, staleBuild, host: hostForCopy(picked), vsixPath, vsixOk: vsixFresh });
    return step(true, "updated", null, { how: "vsix", codeCli, staleBuild, also: alsoV, vsixPath });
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

  // 3) (검증 통과) 브릿지 파일 복사 — 남은 '설치 작업 중' 표시를 치우고 이어 갔으면 그 줄을 끝줄에도 붙인다(조각 다)
  const reclaimNote = copyBridge(dryRun) || [];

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
  // 확장 단계가 '바꿨다'고 해도 설치된 폴더를 실제로 견준 뒤에 말한다 · 결과는 기록으로 남겨 확장이 켜질 때 읽는다(실패해도 설치를 막지 않는다 — 기록이 없으면 확장은 종전처럼 묻는다)
  // [D-2026-12-18-install-self-complete] 기록 바로 앞에서 화면 쪽이 이번 판이 아니면 넣으려던 파일을 맡긴다(stageForRecord — 확장이 스스로 마저 넣는다). 기록을 못 쓰면 꾸러미도 두지 않는다
  // (기록과 묶이지 않은 꾸러미가 남지 않게). 실제 결과를 쓰지 못했으면 임시 판('끝나기 전에 멈춤')도 남기지 않는다 — 끝까지 간 설치를 멈춘 설치로 알리지 않게(기록이 없으면 확장은
  // 종전처럼 묻는다). 설치 자체는 계속한다.
  const extension = tryInstallVsix(dryRun);
  const extensionOk = extension.ok;
  const extVerify = dryRun ? { state: "unchecked", checked: 0, differ: [], target: null } : verifyInstalledExtension(extension);
  if (!dryRun) {
    let wrote = false;
    const nowIso = new Date().toISOString(), stage = stageForRecord(extension, extVerify, nowIso);
    try { wrote = atomicWrite(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE), JSON.stringify(buildInstallResult(extension, extVerify, extension.version, __dirname, BRIDGE_SCRIPTS, nowIso, stage), null, 1) + "\n"); }
    catch { wrote = false; }
    if (!wrote) { extension.staged = false; clearScreenStage(); }
    if (!wrote) { try { fs.unlinkSync(path.join(BRIDGE_DIR, INSTALL_RESULT_FILE)); } catch { /* 없으면 무시 */ } }
  }
  const doctorOk = dryRun ? true : runDoctor();
  if (!extensionOk || !doctorOk) {
    log("\n❌ 설치 미완료 — 브릿지·훅의 반영 여부와 위 오류를 확인한 뒤 다시 실행하세요.");
    for (const line of installIncompleteLines(extension, extVerify, reclaimNote)) log(line);
    return false;
  }

  // 문안은 hook-setup.ts claudeHookApplyNote와 '같은 규칙'이다(이 파일은 빌드 산출물에 의존하지 않으려고
  // 규칙을 복제하는 기존 관례를 따른다 — OUR_HOOKS·isOurHookCmd와 동일). 두 문장이 갈라지지 않도록
  // 패리티 테스트로 잠근다. 한쪽만 고치면 테스트가 깨진다.
  const claudeNote = claudeHookApplyNote(hooksRegistrationChanged, !!s.existed);
  if (dryRun) log("\n미리보기 끝(쓰기 없음).");
  else for (const line of installEndLines(extension, extVerify, claudeNote, reclaimNote)) log(line);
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
    clearScreenStage(); // [D-2026-12-18-install-self-complete] 그 기록에 묶인 꾸러미도 치운다(기록이 없으면 확장은 꾸러미를 쓰지 않는다 — 남은 사본만 지운다)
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

module.exports = { withDeployLock, procStartQueryScript, readVscodeHost, recordedCodeClis, resolveCodeCliDetail, isFullPath, codeCall, codeSpawnOptions, codeCliWorks, CODE_CLI_ENV, VSIX_ENV, probeSync, dataFolderNameFor, sameDirLoose, siblingHasThisBuild, lastActiveCopy, alsoUpdateLastActiveCopy, previewAlsoLine, checkoutState, DONT_PRESS_NO_RERUN, alsoGuide, guideLines, installIntoCopyDir, otherCopiesIn, registeredCopiesIn, validRegistryEntry, newestCopy, targetTakenIn, versionOrder, sameBuildConfirmed, BRIDGE_EXT, LAST_USED, VSCODE_HOST_FILE, copyBridge, pickVsix, currentVsix, buildInstallCmd, installedExtensionVersionFromList, installVsixWithCli, extensionRootCandidates, findInstalledExtensionDir, sameVersionOverlayEntries, overlaySameVersionExtension, hasLocalPackageToolchain, resolveCommandOnPath, resolveCodeCli, candidateCodeClis, findRootUpwards, vscodeSignalClis, standardCodeClis, codeCliPriority, bridgeRuntimeParity, screenFileSet, bridgeGenerationFp, compareInstalledExtension, verifyInstalledExtension, buildInstallResult, stageWanted, stageScreenPayload, clearScreenStage, stageForRecord, EXT_STAGE_DIR, SELF_COMPLETE_NOTE, installEndLines, installIncompleteLines, screenBehind, DONT_PRESS, EXT_WHY_TEXT, INSTALL_RESULT_FILE, OUR_HOOKS, BRIDGE_SCRIPTS, isOurHookCmd, claudeHookApplyNote }; // 뒤 3개: hook-setup.ts와의 규칙 패리티 테스트용
