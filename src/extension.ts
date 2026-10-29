import * as vscode from "vscode";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as crypto from "crypto";
import { spawn, spawnSync } from "child_process";
import { computeVerifyStats, VerifyStats, CodexTokens, parseSessionTokens, ClaudeTokens, sumClaudeUsage, computeProjectStats, ProjectStat, computeScoutCosts, ScoutCosts } from "./verify-stats";
import * as hookSetup from "./hook-setup";
import { localizeIntegrityDetail } from "./integrity-i18n";
import { parseLastModelCommand, parseLastAssistantModel, parseSessionStartTs, resolveCcIntent, modelFamily, shouldAttributeSettingsChange, pruneIntentMap, ageLabel } from "./brain-intent";
import { parseGitLog, suggest as scopeSuggest, ScopeSuggestion } from "./scope-ledger";
import { maskKey, isPlausibleKey, mergeDeepseekConfig } from "./deepseek-config";
import { observeBridgeStale, bridgeWriteStale, FileIdent } from "./bridge-stale";
import { appendApproved, parseApprovedFromMap, normSig } from "./map-ledger";
import { parseEventsJsonl, deriveLedger, computeScoutHealth, promotableConfirm, HEALTH_MIN_SAMPLE, computeAliasCandidates } from "./ledger-events";
import { catchUp, TailState, makeRolloutAcc, headFirstUserMessage, Msg, RolloutAcc, TURN_CAP } from "./rollout-scan";
import { applyAutoPinUpdate, autoPinReplacementReady, autoPinWriteAllowed, chooseImplementerAutoPin, clearImplementerLinkFields, hookActiveTsForGate, resolvePromptProject } from "./implementer-auto-pin";
import { scoutDirectiveText, scoutLedgerNotes } from "./scope-package";
import { firstImplementerMetaFromHistory } from "./implementer-baseline";
import { assessCodexHookHeartbeat, assessCodexHookTrust, CodexHookTrustCache, codexHookTrustRecheckDue, stageCodexHookMiss, CodexHookMissStage } from "./codex-hook-health";
import { collectCurrentMapState, collectMapHistoryState, CurrentMapState, MapAutomationStats, MapUsageStats, RunLockObservation } from "./map-stats";
import { syncClaudeBinFrom } from "./claude-bundle";

const HOME = os.homedir();
// 자체 namespace 폴더. CODEX_BRIDGE_HOME으로 override(확장 호스트≠훅 home 환경 대비 — 브릿지·훅과 동일 규칙).
// ★확장의 모든 자체파일 경로는 이 BRIDGE_DIR 한 곳에서만 파생(override 누락 방지).
const BRIDGE_DIR = process.env.CODEX_BRIDGE_HOME || path.join(HOME, ".codex-bridge");
// [정찰 층 이관 2026-09-16] 사용자에게 보이는 실행 안내는 브릿지 홈 절대 경로(bridge/contract-lib.js bridgeCmd 와 같은 규칙) — 마켓 설치본엔 레포가 없다
const bridgeCmd = (script: string, tail = ""): string => 'node "' + path.join(BRIDGE_DIR, script).replace(/\\/g, "/") + '"' + (tail ? " " + tail : "");
// 런타임 복구 안내 — 설치 출처별(bridge/contract-lib.js runtimeRepairHint 와 같은 규칙): 마켓 설치본엔 install.js 가 없다(3판 blocker 2026-09-17)
function runtimeRepairHint(en: boolean): string {
  let managed = false; try { managed = fs.existsSync(path.join(BRIDGE_DIR, ".bridge-deployed-by.json")); } catch { managed = false; }
  if (managed) return en ? "this runtime is managed by the extension — reload the VS Code window (Developer: Reload Window) so the extension redeploys the bridge; if it keeps failing, reinstall the extension"
    : "확장이 관리하는 설치본입니다 — VS Code 창을 다시 로드(Developer: Reload Window)하면 확장이 브릿지를 다시 배치합니다. 계속 실패하면 확장을 재설치하세요";
  return en ? "this is a repo install — re-run node install.js from the repository" : "레포 설치본입니다 — 저장소에서 node install.js 를 다시 실행하세요";
}
// V11: codex가 실제 쓰는 home. env → 확장이 'codex doctor'로 적어둔 codex-home.txt → ~/.codex 폴백.
// (syncCodexHome이 활성화 때 갱신하므로 let)
const PINNED_HOME = readTextSafe(path.join(BRIDGE_DIR, "codex-home.txt"));
let CODEX_HOME = process.env.CODEX_HOME || (PINNED_HOME && fs.existsSync(PINNED_HOME) ? PINNED_HOME : "") || path.join(HOME, ".codex");
let SESSIONS_DIR = path.join(CODEX_HOME, "sessions");
// Codex 사용자 훅의 위치는 doctor가 확정한 CODEX_HOME에 종속된다. 활성화 초기에 설치·판정을 먼저 시작하지 않도록 공유 gate를 둔다.
let codexHomeReady: Promise<void> = Promise.resolve();
let codexHomeIsReady = false;
const LINKS_FILE = path.join(BRIDGE_DIR, "links.json");
const CONTRACT_FILE = path.join(BRIDGE_DIR, "contract.json"); // 레거시 전역 계약(상속 안 함 · ws=null 저장 폴백만)
const CONTRACTS_DIR = path.join(BRIDGE_DIR, "contracts"); // 프로젝트별 계약
const INTEGRITY_FILE = path.join(BRIDGE_DIR, "integrity.json"); // 무결성 신호(브릿지 기록 → 상태바 빨강·대시보드로 가시화)
// integrity 동시 쓰기 잠금 — bridge/contract-lib.js withIntegrityLock과 동형(P1-②, 감사 2026-07-10: 3주체
// read-modify-write가 겹치면 먼저 추가된 경고가 통째로 유실). 잠금 실패=무잠금 진행(fail-open — 악화 아님).
const INTEGRITY_LOCK = INTEGRITY_FILE + ".lock";
const ROLE_LOCK = LINKS_FILE + ".role.lock";
// v2 — bridge withIntegrityLock과 동형: stale 자동 삭제 없음(이중 진입 TOCTOU — Codex 반례)·토큰 소유권 해제·
// 잔존 시: 보유 pid 사망=즉시, 생존/판독불가=최대 ~600ms 후 무잠금 진행(정상 경합에서의 유실 방지가 목적이지 완전 해결 아님 — 정직 주장 하향).
function withIntegrityLockExt<T>(fn: () => T): T {
  const token = process.pid + "-" + Math.random().toString(36).slice(2, 8);
  let locked = false;
  for (let i = 0; i < 40 && !locked; i++) {
    try { fs.writeFileSync(INTEGRITY_LOCK, token, { flag: "wx" }); locked = true; }
    catch {
      // 보유자 pid 사망 시 대기 없이 즉시 무잠금 진행(degraded) — 잔존 잠금이 렌더당 ~1.2초(2회 호출) 확장 호스트
      // 지연을 만들던 성능 회귀 차단(Codex 반례). 삭제는 안 함(상호 삭제 TOCTOU) — bridge와 동형.
      try { const pid = parseInt(String(fs.readFileSync(INTEGRITY_LOCK, "utf8")).split("-")[0], 10); if (pid) { try { process.kill(pid, 0); } catch { break; } } } catch { /* 판독 불가 — 재시도 */ }
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } catch { /* 즉시 재시도 */ }
    }
  }
  try { return fn(); }
  finally {
    if (locked) { try { if (fs.readFileSync(INTEGRITY_LOCK, "utf8") === token) fs.unlinkSync(INTEGRITY_LOCK); } catch { /* 무해 */ } }
  }
}
const PHASE_FILE = path.join(BRIDGE_DIR, "phase.json"); // 검증 파이프라인 라이브 단계(훅/브릿지 기록 → 상태바·진행 스트립)
const VERDICTS_FILE = path.join(BRIDGE_DIR, "stats", "verdicts.jsonl"); // 검증 통계 누적(append-only, 브릿지가 flagVerdict에서 기록) → 탭2 집계 소스.
const MAP_USAGE_FILE = path.join(BRIDGE_DIR, "stats", "scout-usage.jsonl"); // P10 목적별 외부 호출(60일 원장·28일 화면)
const MAP_AUTOMATION_FILE = path.join(BRIDGE_DIR, "stats", "map-route.jsonl"); // P10 자동 의미 보강 실행·작업 종결(60일 원장·28일 화면)
const PHASE_STALE_FLOOR_MS = 15 * 60 * 1000; // 실제 상한은 dashboard verifyTimeoutMin+5분. 기본값 시에도 과거 15분 무회귀.
// 두뇌 drift '최근 실제값' 신선도(7일). 이보다 오래된 답/세션은 stale로 보고 경고 안 함 — 옛 모델 기록(예: 몇 주 전 다른 모델 사용)이 거짓 drift 내는 것 방지.
// 24h→7일 확장(사용자 결정 2026-07-05): 여러 프로젝트 병행 개발에선 3일+ 텀이 일상이라, 24h는 하루만 쉬어도 모든 프로젝트의
// 즉시 경고를 전멸시키는 과잉 억제였다(실측: 마지막 답 32~34h 시점에 cc·cx 경고 전부 침묵). 원래 차단 대상이던 19일급 옛 기록은 7일 창에서도 여전히 제외.
const DRIFT_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
// 원자적 저장: 임시파일에 쓴 뒤 rename으로만 교체 → 읽는 쪽은 옛/새 파일만 보고 반쪽(손상) 파일은 못 본다
// (다중 창 동시쓰기 손상 방지). ⚠ 직접쓰기 폴백 금지 — Windows에선 대상이 동시 읽기로 잠깐 열려 있으면 rename이
// 실패하는데, 그때 직접쓰기로 폴백하면 그게 반쪽파일 손상의 원인이 된다(검증 확인). rename 짧게 재시도, 끝내
// 실패하면 옛 파일(valid) 유지하고 포기(손상 0 우선). 브릿지 contract-lib.atomicWrite와 동일 규칙.
function atomicWrite(file: string, data: string): boolean {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, data, "utf8");
    for (let i = 0; i < 12; i++) {
      try { fs.renameSync(tmp, file); return true; } catch {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } catch { /* sync backoff best-effort */ }
      }
    }
  } catch { /* mkdir/tmp 쓰기 실패(권한·디스크 등) */ }
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  try { console.error(`[codex-bridge] atomicWrite: 저장 실패(손상 방지로 옛 파일 유지): ${file}`); } catch { /* ignore */ }
  return false;
}
// ── 전역 언어(ko/en) — bridge/contract-lib.js의 loadLang/saveLang과 동일 규칙(같은 language.json 공유) ──
// 언어는 전역 하나(프로젝트/창 바뀌어도 유지). ko 기본 = 기존 사용자 무회귀. 브릿지가 구버전이어도 확장 자체 리더로 동작.
const LANG_FILE = path.join(BRIDGE_DIR, "language.json");
const LANGS = ["ko", "en"] as const;
type Lang = (typeof LANGS)[number];
function loadLangExt(): Lang {
  try {
    const o = JSON.parse(fs.readFileSync(LANG_FILE, "utf8"));
    if (o && (LANGS as readonly string[]).includes(o.lang)) return o.lang as Lang;
  } catch { /* 없음/손상 → ko */ }
  return "ko";
}
function saveLangExt(lang: Lang): boolean {
  if (!(LANGS as readonly string[]).includes(lang)) return false;
  return atomicWrite(LANG_FILE, JSON.stringify({ lang }));
}
// 확장 호스트(상태바·라이브 라벨·무결성 detail 등)용 — 호출 시점 전역 언어. (웹뷰는 생성 시 고정된 T()를 씀.)
function tE(ko: string, en: string): string {
  return loadLangExt() === "en" ? en : ko;
}
// ── 화면 색상 테마(2026-08-08 · 사용자 요청): 두 색감 교차(사이드바·상단바=색A / 본문=색B) 12종 ──
// 기본=다크 그레이 2색. 파스텔 10종은 톤앤톤이 아닌 '어울리는 두 색' 조합. colorful=기존 다색(무테마).
// 파생색(액센트·경계·보조 글자)은 테마별 하드코딩 없이 CSS color-mix로 유도 — 목록이 단일 출처(웹뷰에 JSON 주입).
const UI_THEMES: Array<{ id: string; ko: string; en: string; a: string; b: string; fg: string }> = [
  // 다크: 본문(b)을 한층 더 어둡게 내리고 사이드바(a)를 밝혀 표면 대조를 벌림(대화 상자가 배경에 묻힌다는
  // 실보고 2026-08-08 — 위젯/본문 1.09→1.32배·사이드바/본문 1.80배 실측)
  { id: "dark", ko: "다크 그레이 (기본)", en: "Dark gray (default)", a: "#3a3f48", b: "#0f1013", fg: "#dcdee3" },
  { id: "lavender-pink", ko: "라벤더 · 핑크", en: "Lavender · Pink", a: "#e9e4f5", b: "#ffc3cd", fg: "#3a3440" },
  { id: "mint-cream", ko: "민트 · 크림", en: "Mint · Cream", a: "#cdeedd", b: "#fdf3cf", fg: "#31423a" },
  { id: "sky-peach", ko: "하늘 · 피치", en: "Sky · Peach", a: "#cfe4f7", b: "#ffddc9", fg: "#33404d" },
  { id: "butter-sage", ko: "버터 · 세이지", en: "Butter · Sage", a: "#fbeec0", b: "#d5e8cd", fg: "#45412f" },
  { id: "rose-mist", ko: "로즈 · 안개", en: "Rose · Mist", a: "#f7d3dc", b: "#e2ebf2", fg: "#463640" },
  { id: "lilac-lemon", ko: "라일락 · 레몬", en: "Lilac · Lemon", a: "#e6d7f5", b: "#fbf3c8", fg: "#3e3547" },
  { id: "aqua-coral", ko: "아쿠아 · 코랄", en: "Aqua · Coral", a: "#c8eae8", b: "#ffcdbd", fg: "#31444a" },
  { id: "blush-periwinkle", ko: "블러시 · 페리윙클", en: "Blush · Periwinkle", a: "#fcdce2", b: "#ccd7f5", fg: "#41374a" },
  { id: "sand-seafoam", ko: "모래 · 바다거품", en: "Sand · Seafoam", a: "#f2e3cd", b: "#cfeadf", fg: "#463e30" },
  { id: "grape-honeydew", ko: "포도 · 허니듀", en: "Grape · Honeydew", a: "#ddd0f0", b: "#e2f4d7", fg: "#3b3247" },
  { id: "colorful", ko: "컬러풀", en: "Colorful", a: "", b: "", fg: "" },
];
const UI_THEME_FILE = path.join(BRIDGE_DIR, "ui-theme.json");
function loadUiTheme(): string {
  try {
    const o = JSON.parse(fs.readFileSync(UI_THEME_FILE, "utf8"));
    if (o && UI_THEMES.some((t) => t.id === o.theme)) return String(o.theme);
  } catch { /* 없음/손상 → 기본 */ }
  return "dark"; // 사용자 결정: 기본은 다크 그레이 2색
}
function saveUiThemeExt(id: string): boolean {
  if (!UI_THEMES.some((t) => t.id === id)) return false;
  return atomicWrite(UI_THEME_FILE, JSON.stringify({ theme: id }));
}
// 첫 실행 초기화: language.json이 없으면 VS Code UI 언어로 정해 '저장'까지 한다(auto를 동적으로 계속 해석하지 않고
// 첫 실행 값 고정 — 프로젝트/창 이동 시 예측 가능, Codex 검증 권고). 이미 있으면 손대지 않음.
function ensureLangInitialized(): void {
  try {
    if (fs.existsSync(LANG_FILE)) return;
    const uiLang = String(vscode.env.language || "").toLowerCase();
    saveLangExt(uiLang.startsWith("ko") ? "ko" : "en");
  } catch { /* best-effort — 실패 시 loadLangExt 기본 ko */ }
}

// 프로젝트별 계약 파일. 키=normWs의 sha1 앞16자 — bridge/contract-lib.js의 contractFileFor와 반드시 동일 규칙.
// 언어 슬롯: ko=레거시 <키>.json 그대로(기존 규칙 무회귀·비파괴) / en=<키>.en.json. 브릿지와 동일.
function contractFileFor(ws: string, lang?: Lang): string {
  const key = crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16);
  const l = lang || loadLangExt();
  return path.join(CONTRACTS_DIR, key + (l === "ko" ? "" : "." + l) + ".json");
}
const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

interface Turn {
  user: string | null;
  assistant: string[];
  verdict?: "pass" | "pass-notes" | "fail" | "inconclusive" | null; // 호스트에서 extractVerdict로 계산(대시보드 표시용)
}
interface Candidate {
  id: string;
  when: string;
  snippet: string;
  linked: boolean;
  implementer: boolean;
  verifierSource: "claude" | "shared" | "dedicated" | "";
}
interface BridgeState {
  workspace: string | null;
  linkedId: string | null;
  implementerId: string | null; // Codex↔Codex 모드의 구현 역할 세션(검증 linkedId와 반드시 다름)
  claudeVerifierId: string | null; // C↔C 기본 상속의 원본. 현재 linkedId와 같으면 shared 상태.
  verifierSource: "claude" | "shared" | "dedicated" | "none";
  linkedSnippet: string;
  linkedAt: string | null;
  lastActivity: string | null;
  turns: Turn[];
  turnsTrimmed: boolean;      // 오래된 턴 '통째' 제거로 요청한 recentTurns를 못 채울 때만 true — 조용한 축소 금지(고지)
  turnsStart: number;         // 표시 슬라이스 첫 턴의 '전체 대화 기준' 순번 — 주입 접힘 펼침 키의 창 이동 안정성(3차 blocker)
  turnsInnerTrimmed: boolean; // 화면에 있는 '선두 턴 내부'의 오래된 답변이 생략됐을 때 true — 원인이 다르므로 별도 고지(Codex 반례)
  candidates: Candidate[];
  hiddenCandidates: Candidate[];
  contract: Contract;
  lang: Lang;              // 전역 언어(ko/en)
  uiTheme: string;         // 화면 색상 테마 id(전역 ui-theme.json — 기본 "dark")
  otherSlotRules: boolean; // 반대 언어 슬롯에만 규칙 있음(빈칸 안내)
  baseDirective: { verifyBaseline: string; transmit: string; rejudge: string; overridden: boolean; profile: string; editable: boolean }; // profile: 표시 중 문안의 실효 프로필. editable=false는 구런타임의 core 표시(코드 고정 폴백)뿐 — 편집 개방(2026-08-05) 후 정상 경로는 항상 편집 가능
  baseReadOk: boolean; // 기본 원칙(+3트랙 정찰) 오버라이드 파일 판독 신뢰(부재=정상) — false면 웹뷰가 canonical fill·잠금 해제 보류(7차 지적 2)
  scoutPrompt: { baseline: string; overridden: boolean; directive: string; notes: string[]; version: string } | null; // §6-11 — 3트랙에서만(null=2트랙/판독 불가)
  // P-12 v2.4: 보관함(범위 밖 제안+판단 대기 [주의]) 읽기 전용 가시화 — 처분은 CLI(backlog done|dismiss). null=무폴더/구 런타임.
  backlog: { caution: number; cautionDue: number; later?: number; backlog: number; corrupt: number; readError: boolean; wsKey?: string; items: Array<{ id: string; tag: string; title: string; file: string; seenCount: number; ageDays: number; due: boolean }> } | null; // readError: 판독 실패(ENOENT 외) — '비어 있음' 위장 금지(2026-07-18 확인 판정 [보완] 소화)
  challenges: { open: number; cleared: number; kept: number; counts: Record<string, number>; items: Array<{ id: string; state: string; files: number; resolvedFiles: number; ageMin: number; cleared: boolean; matchedAll: boolean; warnOpen: boolean; eventId: string }>; ndEventIds: string[] } | null; // 재확인(증분 4b) — cleared=실제 ack 조건(전 파일 일치)·null=구 설치본/부재
  movedRules: { count: number; items: Array<{ id: string; ko: string; en: string; hooks: string[] }> }; // [§4-B ③] 훅으로 옮긴 하네스 문장 장부(DIRECTIVE_MOVED)
  usedMemory: { ts: string; items: Array<{ path: string; note: string }>; couplings: number; omitted: boolean; selOver: { count: number; bytesTotal: number; itemsMax: number; bytesMax: number } | null } | null; // selOver=[§7 4-2b] 직전 검증의 서고 선별 정상 범위 초과(전량 동봉) — 서고 카드 표기 재료
  decisions: { open: number; items: Array<{ id: string; question: string; kind: string; origin: string; ts: string; block: string }> } | null; // [§7 4-2b] 결정 장부(사용자 답 대기) — 읽기 전용·답은 CLI decisions choose|delegate. null=무폴더/구 런타임
  curation: { lastItems: Array<{ id: string; title: string; op: string; status: string }>; lastTs: string; lastOutcome: string; lastReason: string; lastTrigger: string; runs: number; proposedTotal: number; adopted: number; declined: number; adoptRate: number; pending: number; running: boolean; archiveSize: number; selOverCount: number; unusedCount: number; unusedDays: number; campaignsSince: number; maxPerRun: number; maxPending: number; tickK: number } | null; // [CURATION v3 §3 E·F] 정리 제안 요약·측정(수칙 카드 1줄) — null=무폴더/구 런타임
  // [RULE-SUPPLY 묶음 2-나-2 2단계] 사용자 말 분류 — 분류하지 못한 말·요약(bridge/classify.js userWordsView · 판독 불가 칸=null) · [RULE-SUPPLY-CORRECTION 묶음 1] 옛 규칙 칸·결정 기록 자리 제안은 없앰
  // [RULE-SUPPLY 묶음 3 §4] 검증 상한 마감 기록(bridge/verify-cap-handoff.js closeoutView · 판독 불가=readError)
  closeouts: { readError: boolean; total: number; truncated: boolean; items: Array<{ id: string; ts: string; host: string; round: { count: number; budget: number } | null; residualRisk: string; needsUserDecision: boolean; decisionCount: number; alertKind: string; verdict: string | null; counts: { accepted: number; rebutted: number; parked: number } | null; text: string }> } | null;
  userWords: { wsKey: string; repoKey: string; summary: any; results?: { boundary: any[]; emphasis: any[]; style: any[] } | null; held: Array<{ id: string; source: string; reason: string; ts: string; text: string; canRequeue: boolean }> | null } | null;
  // [HARNESS-STRUCTURE §B3 · D4] 수칙 흐름 4칸(개요 패널 카드) — bridge/rules-flow.js rulesFlowFor(ws) 그대로(판독 실패=null → 카드가 '자료 없음'으로)
  rulesFlow: { core: { st: string; count: { supportedEnv: number; alwaysBlocker: number; outOfScope: number; total: number }; injectedChars: number }; archive: { state: string; count: number; max: number; selectCap: { items: number; bytes: number }; lastSelection: { ts: string; selectedCount: number; askId: string } | null }; proposals: { pending: number; max: number; nextCheck: { tickK: number; tickCount: number; unusedDays: number; lastTickTs: string } }; curator: { lastTs: string; lastOutcome: string; lastReason: string; lastTrigger: string; running: boolean; metrics: { adoptRate: number; proposedTotal: number; adopted: number; declined: number; archiveSize: number; selOverCount: number; unusedCount: number }; lastItems: Array<{ id: string; title: string; op: string; status: string }> } } | null;
  ruleCheck: { host: "claude" | "codex"; checklist: boolean; rules: string[]; rulesFp: string; summary: { turns: number; older: number; counts: Array<{ n: number; complies: number; violated: number; na: number; missing: number }>; lastTs: string } } | null; // [RULE-COMPLIANCE §3 D] 규칙 자가점검 장부 요약(관찰 자료 — 판정·합산 아님). null=무폴더/구 런타임 // [UI 개편 2차] 직전 검증에 실린 지도 동봉 스냅샷(브릿지 stats/attach.jsonl 최신 1건). null=기록 없음/구 브릿지
  baseAvailable: boolean;
  permissionMode: string;
  codexReady: boolean;
  onboardDismissed: boolean;
  modelCurrent: string;   // 연결 세션 rollout 마지막 turn_context의 모델 (보기)
  effortCurrent: string;  // 〃 생각강도 코드(low/medium/high)
  implementerModelCurrent: string;
  implementerEffortCurrent: string;
  implementerActualAge: string;
  codexHookReady: boolean;
  codexHookReason: CodexHookHealth["reason"];
  codexHookChecking: boolean; // 첫 신뢰 확인 진행 중(단계표 '확인 중' 문구)
  codexHookNote: { ko: string; en: string } | null; // [설계 B] 확인 전 한 줄(온보딩 4단계)
  modelPref: string;      // 저장된 선택 모델 ("" = 코덱스 기본값)
  reasoningPref: string;  // 저장된 선택 생각강도 ("" = 기본)
  modelPrefInherited: boolean; // C↔C 전용 pref가 없어 Claude 모드 검증 두뇌 설정을 상속 중
  knownModels: string[];  // 이 세션이 써본 모델들(캐시 없을 때 폴백 추천)
  availModels: AvailModel[]; // 계정 캐시(models_cache.json)의 모델·모델별 생각강도 — 하드코딩 대신 계정 실제 목록
  modelsCacheNote: string;   // 계정 캐시 못 읽을 때 사용자에게 보여줄 이유("" = 정상)
  sessionDiag: { home: string; source: string; sessionsDir: string; sessionsExists: boolean; codexBin: string } | null; // 세션 후보 0개일 때만 진단(지금 어디를 보는지·codex·출처). null=세션 있음(정상)
  integrity: IntegrityEvent[]; // 무결성 신호(검증 미완 등) — 미확인 error는 상태바 빨강 + 대시보드 경보
  live: LiveStage | null;      // 검증 파이프라인 라이브 단계(없으면 대기) — 상태바·진행 스트립
  verifyTimeoutMin: number;    // 검증(codex) 대기시간(분) — 저장값 또는 기본 8. 브릿지 verifyTimeoutMin과 같은 규칙.
  verifyStats: VerifyStats;    // 탭2 검증 통계(기간별 분포·전환·히트맵) — verify-stats.ts computeVerifyStats 결과
  codexTokens: CodexTokens | null; // 연결 코덱스 세션 누적 토큰(없으면 null) — 검증 비용 카드
  implementerTokens: CodexTokens | null; // Codex↔Codex 구현 세션 누적 토큰. Claude↔Codex에서는 null.
  claudeTokens: ClaudeTokens;      // 이 폴더 클로드 대화기록 28일 토큰 + 턴수 — 작업 비용(코덱스 검증 비용과 분리)
  projectStats: Record<string, ProjectStat>; // 프로젝트별 비교(3c) — 모든 폴더 28일 검증 분포(전체 group-by, 이 폴더 통계와 별개)
  scope: ScopeState | null; // 범위 장부(L0) 후보 — scoutMode=on(3트랙)일 때만 계산(advisory·로컬 git만·외부전송 0). null=2트랙
  scoutMaps: ScoutMapsView | null; // 영향지도 게시판 — 러너가 브릿지 홈 scouts/에 보관한 지도 목록+최신 본문(3트랙에서만). null=2트랙
  scoutMapStale: number | null;    // 낡은 지도 배지 — 지도 이후 변경 신호 수(seed 변경+새 커밋+작업트리 — 브릿지 scoutMapStatus 정합·판단 불가면 null·경고 아님)
  scoutLive: { arm: string; startedAt: string } | null; // 지도 생성중(러너 실행 동안만 — TTL로 잔존 걸러냄)
  deepseek: { hasKey: boolean; masked: string; model: string }; // 고급설정 탭 표시용 — 키 원문은 절대 웹뷰로 안 보냄(마스킹만)
  scoutCodex: { model: string; reasoning: string }; // 고급설정 탭 — Codex 정찰 두뇌 설정(P6b·전역·비밀 아님)
  // 사용량 카드에서 기록에 모델이 없을 때 보여줄 값(2026-07-28 사용자 요청): 담당별로 **실행이 쓰는 설정값**.
  // 이 담당들은 매번 고르는 게 아니라 이 값으로 고정돼 돌기 때문에, 화면도 '고정됩니다'로 밝힌다.
  // 빈 문자열 = 그 담당의 기본값(우리가 아무것도 지정하지 않음) — 화면에서 '기본값으로 고정'으로 표기한다.
  scoutModelNow: { claude: string; codex: string; deepseek: string };
  mapMode: { raw: string | null; mode: string } | null; // P7 — 의미 보강 담당(3트랙에서만·null=2트랙/ws 없음). raw=명시 선택·mode=표시값(부재=self)
  mapExcerpt: any | null; // 묶음 3(D3) — 발췌 범위 옵션 뷰(bridge/enrich-excerpt-cfg.js mapExcerptView 산출: raw·eff·source·presetKey + 프리셋·범위 상수). 3트랙에서만·null=2트랙/ws 없음/구 설치본
  mapReadiness: any | null; // P7 — readiness 뷰(contract-lib mapReadinessView 산출·precision 지문은 호스트 주입)
  enrich: any | null; // P8 — 자동 보강 상태(동의·장부 요약 — 표시 전용·정본은 실행기 장부)
  intent: any | null; // P9 — 정책 충돌 선택·조사 정보·손상 복구(3트랙에서만)
  provenance: any | null; // 경위 v2 2차 — 왜-이렇게-됐나 색인 자동 등재 목록·유효 거부 표식(트랙 무관·표시 전용)
  mapCurrent: CurrentMapState | null; // P10 증분 2 — 현재 지도 건강도와 재사용한 P9 판단 스냅샷
  mapAutomation: MapAutomationStats | null; // P10 증분 3 — 실제 저장소의 최근 28일 자동 의미 보강
  mapUsage: MapUsageStats | null; // P10 증분 3 — 목적·공급자별 외부 호출과 사용량
  mapStatsRead: { usage: "ok" | "absent" | "unreadable"; automation: "ok" | "absent" | "unreadable" } | null; // 원장 부재와 판독 실패를 0건으로 혼동하지 않음
  scoutTarget: { repo: string; differs: boolean; invalid: boolean; configured: boolean; inherited: boolean; drift: { repo: string; sample: number; agree: number } | null } | null; // P1 정찰 대상 + 어긋남 자기진단(2026-07-10). null=2트랙
  scoutGate: { eff: string; raw: string | null } | null; // 실효 플랜 게이트(표시 전용 — 3트랙에서만, 계약에 저장 안 함). null=2트랙/ws 없음
  bridgeStale: { stale: boolean; changed: string[] } | null; // 이 창이 캐시한 브릿지 모듈이 디스크 판보다 오래됐는가(D-2026-09-19-bridge-stale-banner) — stale 이면 화면 판독은 재로드 전까지 불확실
  scoutNames: ScoutNames; // 정찰 담당 표시명 묶음(배포 브릿지 scoutArmNames 정본 · 한/영 동시) — 화면은 이름을 짓지 않고 여기서 고른다(문구 감사 2026-09-21)
  scoutArm: { raw: string | null; eff: "self" | "deepseek" | "codex"; hasKey: boolean; slot?: string; defaultArm?: "self" | "codex"; ready?: boolean; reason?: string | null; noKeyArm?: "self" | "codex"; noKeyReady?: boolean } | null; // noKeyArm/noKeyReady=키 없을 때 실행될 담당과 그 담당의 준비 상태(5판 blocker — 키 있는 DeepSeek 의 ready 로 키 없는 담당을 보장하지 않게) // defaultArm/ready/reason=묶음 (다) 모드 기본·정찰 준비 // 탐색 담당(2026-07-20·P6 codex 추가) — raw=명시 선택(반대 언어 슬롯 상속·null=미지정), eff=실효(deepseek는 키 없으면 self 강등·codex는 강등 없음), slot=계산 언어. null=2트랙/ws 없음
  mapLedger: MapLedgerView | null; // MAP 장부(stable 2층) — 대기 제안·승인/기각 이력·확정층 요약(3트랙에서만). null=2트랙
  // 두뇌설정(Claude settings.json·Codex pref) drift는 state로 노출하지 않는다 — syncBrainDriftFor가 integrity로 직접 동기화(상태바/배너).
  brainActual: { cc: string; cx: string; scout: string }; // 두뇌 '실제 답'(대화 기록 실측) 표시 문구 — 경고 아닌 평시 정보(피커 표시 결함 실사고 2026-07-08). 기록 없으면 '기록 없음' 문구. scout=마지막 정찰 실행(비용 장부 lastTs — 감사 일치 2026-07-10)
  hasTestsDir: boolean; // 표준 테스트 폴더(tests|test) '감지' 여부 — 성격 프로필용(미감지≠없음, 관행 밖은 못 봄)
  envelope: { label: string; btn: string | null; btn2: string | null; btn3?: string; repo: string; tone: string; lang: Lang; proposal?: string; gen?: string; axes?: Record<string, string[]>; wsKey?: string; arc?: { state: string; count: number; max: number }; cands?: Array<{ id: string; kind: string; n: number; title: string; status: string; gen: string; wsKey: string }>; rules?: Array<{ target: string; targetHash: string; axis: string; index: number; itemFp: string; text: string; tag: string; emph?: { n: number; last: string } }>; signals?: Array<{ kind: string; n: number; title: string }>; ride?: string; gen0?: boolean } | null; // gen0=[RULE-SUPPLY 묶음 1] 수칙서 0세대(파일·승인 모두 없음) 카드 · 거버넌스 증분 1(2차 배치 정정) — 검증 경계(수칙서). 최상위=2트랙 기본 프로젝트 포함·lang=렌더 슬롯 결속. null=부재/ws 없음. arc=[4a] 서고(2층) 현황
}

function normWs(p: string): string {
  // NFC: 환경별 유니코드 폼(NFC/NFD) 차이로 같은 경로가 다른 키 되는 것 방지. 브릿지·확장 3카피 '동일 규칙'이어야 함.
  return path.normalize(p || "").replace(/[\\/]+$/, "").toLowerCase().normalize("NFC");
}



// '지금 Claude가 실제 도는 폴더'(훅이 active.json에 기록). 대시보드/상태바는 VS Code 첫 폴더가 아니라
// 이걸 우선해, 보여주는 세션이 검증이 실제 가는 세션과 일치하게 한다. 없으면 VS Code 폴더로 폴백.
function activeWorkspace(): string | null {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR,"active.json"), "utf8"));
    // 신선도 가드: 오래된 active(지난 작업/다른 세션 잔재)는 무시하고 VS Code 폴더로 폴백.
    // 6시간 = 한 작업 세션 동안 유효로 보는 보수적 기본값.
    const ts = o && o.ts ? Date.parse(o.ts) : NaN;
    const fresh = Number.isFinite(ts) && Date.now() - ts < 6 * 60 * 60 * 1000;
    if (fresh && o && typeof o.workspace === "string" && o.workspace.trim()) return o.workspace;
  } catch {
    /* ignore */
  }
  return null;
}

// 지금 Claude가 플랜 모드인지(훅이 active.json에 기록한 permissionMode). 오래된 값은 무시(6h).
function activePermissionMode(ws: string | null): string {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR,"active.json"), "utf8"));
    const ts = o && o.ts ? Date.parse(o.ts) : NaN;
    const fresh = Number.isFinite(ts) && Date.now() - ts < 6 * 60 * 60 * 1000;
    // 이 창의 워크스페이스와 active 기록이 같을 때만 — 다른 창의 플랜 상태가 새어 보이지 않게(창 격리).
    if (fresh && ws && o && typeof o.workspace === "string" && normWs(o.workspace) === normWs(ws) && typeof o.permissionMode === "string") {
      return o.permissionMode;
    }
  } catch {
    /* ignore */
  }
  return "";
}

// 이 대시보드 창이 다룰 워크스페이스. 핵심: 창마다 '자기 폴더'를 봐서 여러 VS Code 창이 안 섞이게 한다.
// 멀티루트(한 창에 폴더 여러 개)일 때만, 활성 Claude 폴더가 이 창의 폴더 중 하나면 그걸 고른다.
function dashboardWorkspace(): string | null {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  if (!folders.length) return null; // 폴더 없는 빈 창 = 프로젝트 없음 → 아무것도 안 봄(전역 active 누수 차단)
  const active = activeWorkspace();
  if (active && folders.some((f) => normWs(f) === normWs(active))) return active;
  return folders[0];
}

function loadLinks(): { bySession: Record<string, any>; byWorkspace: Record<string, any>; modelPrefs: Record<string, any>; codexCodexModelPrefs: Record<string, any>; settings: Record<string, any>; autoNewFailed: Record<string, any> } {
  try {
    const o = JSON.parse(fs.readFileSync(LINKS_FILE, "utf8"));
    // modelPrefs/settings를 보존해야 대시보드가 저장값(모델·생각강도·검증 대기시간)을 다시 읽어 표시한다.
    // autoNewFailed = 자동 새 세션 생성이 막힌 폴더(연속 실패 폭증방지) — session-missing 안내를 '시도' vs '멈춤'으로 분기하는 데 쓴다.
    return { bySession: o.bySession || {}, byWorkspace: o.byWorkspace || {}, modelPrefs: o.modelPrefs || {}, codexCodexModelPrefs: o.codexCodexModelPrefs || {}, settings: o.settings || {}, autoNewFailed: o.autoNewFailed || {} };
  } catch {
    return { bySession: {}, byWorkspace: {}, modelPrefs: {}, codexCodexModelPrefs: {}, settings: {}, autoNewFailed: {} };
  }
}

type VerifyMode = "off" | "code" | "plancode" | "always";
const VERIFY_MODES: VerifyMode[] = ["off", "code", "plancode", "always"];
function normVerifyMode(o: any): VerifyMode {
  if (o && VERIFY_MODES.includes(o.verifyMode)) return o.verifyMode;
  if (o && o.verify === true) return "code"; // 레거시 verify:true → code 마이그레이션
  return "off";
}
// C-C 슬롯 검증 스위치(모드별 분리 2026-07-15) — bridge/contract-lib.js normCodexVerifyMode와 동형(스키마 정합).
// 부재 시 normVerifyMode(o) '전체' 재사용(원시 o.verifyMode 폴백 금지 — verify:true→code 레거시 호환 보존).
type VerifyProfile = "integrity" | "core";
const VERIFY_PROFILES: VerifyProfile[] = ["integrity", "core"];
// P-12: 검증 강도 프로필 — 부재=integrity(무회귀), C-C 부재 시 CL-C 상속(bridge/contract-lib.js와 동일 규칙).
function normVerifyProfile(o: any): VerifyProfile {
  if (o && VERIFY_PROFILES.includes(o.verifyProfile)) return o.verifyProfile;
  return "integrity";
}
function normCodexVerifyProfile(o: any): VerifyProfile {
  if (o && VERIFY_PROFILES.includes(o.codexVerifyProfile)) return o.codexVerifyProfile;
  return normVerifyProfile(o);
}
function normCodexVerifyMode(o: any): VerifyMode {
  if (o && VERIFY_MODES.includes(o.codexVerifyMode)) return o.codexVerifyMode;
  return normVerifyMode(o);
}
// P-12 2b: 왕복 예산 — bridge/contract-lib.js normVerifyBudget/normCodexVerifyBudget와 동형(스키마 정합).
// 1 이상 정수=상한, 그 외=0(무제한·무회귀). C-C는 '부재'만 상속 — 명시 0='이 슬롯만 무제한'(B3).
function normVerifyBudget(o: any): number {
  const v = o && o.verifyBudget;
  return (typeof v === "number" && Number.isInteger(v) && v >= 1) ? v : 0;
}
function normCodexVerifyBudget(o: any): number {
  const v = o && o.codexVerifyBudget;
  if (typeof v === "number" && Number.isInteger(v) && v >= 1) return v;
  if (v === 0) return 0; // 명시 무제한(상속 차단)
  return normVerifyBudget(o);
}
function withRoleLockExt<T>(fn: () => T): T | null {
  const token=process.pid+"-"+Math.random().toString(36).slice(2,8);let locked=false;
  for(let i=0;i<200&&!locked;i++){
    try{fs.writeFileSync(ROLE_LOCK,token,{flag:"wx"});locked=true;}
    catch{
      // 죽은 보유자여도 자동 삭제하지 않는다. stale 토큰을 읽은 뒤 다른 창이 새 잠금을 잡는 ABA 경합에서
      // 그 새 잠금을 삭제할 수 있으므로 역할 변경은 fail-closed하고 사용자에게 재시도를 요구한다.
      try{Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);}catch{/* retry */}
    }
  }
  if(!locked)return null;
  try{return fn();}finally{try{if(fs.readFileSync(ROLE_LOCK,"utf8")===token)fs.unlinkSync(ROLE_LOCK);}catch{/* harmless */}}
}

type HarnessMode = "claude-codex" | "codex-codex";
const HARNESS_MODES: HarnessMode[] = ["claude-codex", "codex-codex"];
function normHarnessMode(o: any): HarnessMode {
  return o && HARNESS_MODES.includes(o.harnessMode) ? o.harnessMode : "claude-codex";
}

// 사용자 계약(Claude 행동규칙) 주입 시점. off=주입 안 함 / plan=Claude Code 플랜 모드일 때만 / always=매 턴.
// 코드모드 없음(코드 변경은 사후 신호라 턴 시작 주입 불가 — verify-guard가 Stop에서 판정). 기본 always=무회귀.
type InjectMode = "off" | "plan" | "always";
const INJECT_MODES: InjectMode[] = ["off", "plan", "always"];
function normInjectMode(o: any): InjectMode {
  if (o && INJECT_MODES.includes(o.claudeInjectMode)) return o.claudeInjectMode;
  return "always";
}

// 트랙: off=2트랙(구현↔검증, 기본) / on=3트랙(탐색 leg — 범위 장부 advisory, SCOPE-LEDGER.md).
// 프로젝트별 계약 파일에 저장(검증 모드와 동일 철학: 프로젝트별 분리·고정). 브릿지 contract-lib과 normalize 동형.
type ScoutMode = "off" | "on";
const SCOUT_MODES: ScoutMode[] = ["off", "on"];
function normScoutMode(o: any): ScoutMode {
  if (o && SCOUT_MODES.includes(o.scoutMode)) return o.scoutMode;
  return "off"; // 기본=2트랙(무회귀)
}

interface Contract {
  harnessMode: HarnessMode;
  claude: string[];
  codex: string[];
  codexImplementer: string[];
  codexVerifier: string[];
  claudeChecklist: boolean;
  codexChecklist: boolean;
  codexImplementerChecklist: boolean;
  codexVerifierChecklist: boolean;
  verifyMode: VerifyMode; // CL-C 슬롯 검증 스위치(레거시 필드명 유지 — 무회귀)
  codexVerifyMode: VerifyMode; // C-C 슬롯 검증 스위치(모드별 분리 2026-07-15 — 부재 시 verifyMode 상속)
  verifyProfile: VerifyProfile; // P-12: CL-C 슬롯 검증 강도(부재=integrity)
  codexVerifyProfile: VerifyProfile; // P-12: C-C 슬롯(부재 시 verifyProfile 상속)
  verifyBudget: number; // P-12 2b: CL-C 왕복 예산(0=무제한)
  codexVerifyBudget: number; // P-12 2b: C-C 슬롯(부재=CL-C 상속)
  codexVerifyBudgetRawVal: number | null; // 상속 '표시'용 raw-presence — null=부재(상속), 0=명시 무제한, n=명시 상한(저장 경로 미포함 · 1차 B3)
  claudeInjectMode: InjectMode;
  codexInjectMode: InjectMode;
  scoutMode: ScoutMode;
  scoutRepo?: string; // 정찰 대상 레포(P1 — 세션 폴더≠개발 레포 해소). 빈 값/부재=ws 그대로.
  scoutArm?: "self" | "deepseek" | "codex"; // 탐색 담당 선호(2026-07-20·P6 codex) — self=기본(현재 AI 겸임)/deepseek/codex. 부재=self(비물질화).
  // ⚠ 대시보드 저장 페이로드는 이 필드를 만들지 않는다 — saveContract의 보존 병합(keep)이 CLI 설정값을 지킨다.
  // [P-9] 자동 전환 provenance — 훅만 기록·대시보드는 표시 전용(저장 페이로드·exact patch 허용목록에 절대 미포함).
  modeSwitch?: { by: string; from: string; to: string; at: string; session: string; reverted?: string };
}

// 정찰 대상 해석 — ⚠ bridge/contract-lib.js resolveScoutRepo와 반드시 동일 규칙(3카피 규약 — 어긋나면 확장 카드와
// 훅·러너가 서로 다른 서랍을 본다. tests/scout-target.test.js 패리티 단언이 고정). 검증·연결·계약 앵커는 불변.
function scoutTargetFor(ws: string): { repo: string; source: string } {
  try {
    let raw = loadContract(ws).scoutRepo || "";
    let source = "contract";
    if (!raw) {
      // 반대 언어 슬롯 폴백(P1-④) — scoutRepo는 언어 내용이 아니라 사실(개발 레포 위치). 현재 슬롯 명시값 우선,
      // 비었을 때만 반대 슬롯을 빌림. bridge resolveScoutRepo와 동형(3카피 규약 — scout-target 패리티가 고정).
      try {
        const other: Lang = loadLangExt() === "en" ? "ko" : "en";
        const oo = JSON.parse(fs.readFileSync(contractFileFor(ws, other), "utf8"));
        if (oo && typeof oo.scoutRepo === "string" && oo.scoutRepo.trim()) { raw = oo.scoutRepo.trim(); source = "contract-other-lang"; }
      } catch { /* 반대 슬롯 없음 */ }
    }
    if (!raw) return { repo: ws, source: "ws" };
    if (!path.isAbsolute(raw)) return { repo: ws, source: "ws-fallback-invalid" }; // 상대경로 금지 — contract-lib과 동일 규칙
    const abs = path.resolve(raw);
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) return { repo: abs, source };
    return { repo: ws, source: "ws-fallback-invalid" };
  } catch { return { repo: ws, source: "ws" }; }
}

// 정찰 대상 어긋남 자기진단 — bridge/contract-lib.js detectScoutTargetDrift와 동일 규칙(동형 규약 — 어긋나면
// 지시 채널과 대시보드가 다른 답을 말한다. tests/scout-drift.test.js 소스 계약이 고정). 증거는 브릿지가 검증
// 인용에서 수집한 파일을 읽기만 한다(수집 시 git root 검증됨 — 여기선 실존만 재확인).
const DRIFT_MIN_OBS = 3, DRIFT_SHARE = 0.7;
function scoutEvidenceFileExt(ws: string): string {
  return path.join(BRIDGE_DIR, "scout-target-evidence", crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16) + ".json");
}
function detectScoutTargetDriftExt(target: string, ws: string): { drift: boolean; repo?: string; sample?: number; agree?: number } {
  try {
    const o = JSON.parse(fs.readFileSync(scoutEvidenceFileExt(ws), "utf8"));
    const obs = (o && Array.isArray(o.obs) ? o.obs : []).filter((x: any) => x && Array.isArray(x.repos) && x.repos.length)
      .filter((x: any) => { // 유일한 최다 레포가 있는 관측만(동률=모호 → 제외 — 정본 동형, Codex 반례 2026-07-10)
        const s2 = x.repos.slice().sort((a: any, b: any) => ((b && b.n) | 0) - ((a && a.n) | 0));
        return s2.length === 1 || ((s2[0] && s2[0].n) | 0) > ((s2[1] && s2[1].n) | 0);
      });
    if (obs.length < DRIFT_MIN_OBS) return { drift: false };
    const tally = new Map<string, { n: number; display: string }>();
    for (const ob of obs) {
      const top = ob.repos.slice().sort((a: any, b: any) => ((b && b.n) | 0) - ((a && a.n) | 0))[0];
      if (!top || typeof top.repo !== "string" || !top.repo) continue;
      const k = normWs(top.repo);
      const cur = tally.get(k) || { n: 0, display: top.repo };
      cur.n++; tally.set(k, cur);
    }
    let bestK: string | null = null; let best: { n: number; display: string } | null = null;
    for (const [k, v] of tally) if (!best || v.n > best.n) { bestK = k; best = v; }
    if (!best || best.n / obs.length < DRIFT_SHARE) return { drift: false };
    // git 정체성 비교(정본 동형 — Codex 반례: 대상=worktree 하위 폴더/모노레포 중첩 저장소 오탐):
    // 대상의 git root와 같으면 일치, 대상 저장소 '안'의 중첩 저장소면 자동 교정 금지.
    let tRoot: string | null = null;
    try {
      const rg = require("child_process").spawnSync("git", ["-c", "safe.directory=*", "-C", target, "rev-parse", "--show-toplevel"], { encoding: "utf8", timeout: 3000, windowsHide: true });
      tRoot = rg.status === 0 && String(rg.stdout).trim() ? String(rg.stdout).trim() : null;
    } catch { tRoot = null; }
    if (bestK === normWs(target) || (tRoot && bestK === normWs(tRoot))) return { drift: false };
    if (tRoot && bestK && (bestK + path.sep).startsWith(normWs(tRoot) + path.sep)) return { drift: false };
    try { if (!fs.existsSync(best.display) || !fs.statSync(best.display).isDirectory()) return { drift: false }; } catch { return { drift: false }; }
    return { drift: true, repo: best.display, sample: obs.length, agree: best.n };
  } catch { return { drift: false }; }
}

function loadContract(ws?: string | null, lang?: Lang): Contract {
  const read = (p: string): any | null => {
    try {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {
      return null;
    }
  };
  // 계약은 프로젝트 전용 — 실제 ws는 그 프로젝트 파일만 읽는다(★전역 상속 없음★, 없으면 빈 계약·주입 0).
  // ws=null(폴더 없는 창)만 레거시 전역(CONTRACT_FILE)을 '그 창의 저장소'로 읽음(saveContract(null)과 대칭 — '저장했는데 사라짐' 방지). 프로젝트엔 절대 상속 안 됨(프로젝트는 항상 ws 있음).
  // lang: 언어 슬롯(ko=레거시 파일). 미지정 시 전역 언어.
  const o = (ws ? read(contractFileFor(ws, lang)) : read(CONTRACT_FILE)) ?? {};
  return {
    harnessMode: normHarnessMode(o),
    claude: Array.isArray(o.claude) ? o.claude : [],
    codex: Array.isArray(o.codex) ? o.codex : [],
    codexImplementer: Array.isArray(o.codexImplementer) ? o.codexImplementer : [],
    codexVerifier: Array.isArray(o.codexVerifier) ? o.codexVerifier : (Array.isArray(o.codex) ? o.codex : []),
    claudeChecklist: o.claudeChecklist !== false,
    codexChecklist: o.codexChecklist !== false,
    codexImplementerChecklist: o.codexImplementerChecklist !== false,
    codexVerifierChecklist: o.codexVerifierChecklist !== false,
    verifyMode: normVerifyMode(o),
    codexVerifyMode: normCodexVerifyMode(o),
    verifyProfile: normVerifyProfile(o),
    codexVerifyProfile: normCodexVerifyProfile(o),
    verifyBudget: normVerifyBudget(o),
    codexVerifyBudget: normCodexVerifyBudget(o),
    codexVerifyBudgetRawVal: (typeof o.codexVerifyBudget === "number" && Number.isInteger(o.codexVerifyBudget) && o.codexVerifyBudget >= 0) ? o.codexVerifyBudget : null,
    claudeInjectMode: normInjectMode(o),
    codexInjectMode: o && INJECT_MODES.includes(o.codexInjectMode) ? o.codexInjectMode : "always",
    scoutMode: normScoutMode(o),
    scoutRepo: typeof o.scoutRepo === "string" ? o.scoutRepo.trim() : "",
    scoutArm: o && (o.scoutArm === "self" || o.scoutArm === "deepseek" || o.scoutArm === "codex") ? o.scoutArm : undefined, // raw 보존(부재=미지정 — 실효 계산은 scoutArmViewExt·P6 codex 포함)
    // [P-9] 표시 전용 통과(훅이 기록한 자동 전환 provenance) — 검증된 형태만, 저장 경로엔 절대 미포함
    modeSwitch: o && o.modeSwitch && typeof o.modeSwitch === "object" && !Array.isArray(o.modeSwitch)
      ? { by: String(o.modeSwitch.by || ""), from: String(o.modeSwitch.from || ""), to: String(o.modeSwitch.to || ""), at: String(o.modeSwitch.at || ""), session: String(o.modeSwitch.session || ""), reverted: String(o.modeSwitch.reverted || "") }
      : undefined,
  };
}

// 실효 플랜 게이트 — bridge/contract-lib.js normScoutGate와 반드시 동일 규칙(동형 규약 — 어긋나면 훅과 대시보드가
// 다른 답을 말한다. tests/scout-gate.test.js 소스 계약이 고정): ①scoutMode≠on→off(2트랙 무회귀) ②3트랙 명시값 존중
// ③3트랙 미설정→plan(2026-07-09 기본 승격 — 재실측 70.5%>60%). ⚠ Contract 스키마에는 넣지 않는다: saveContract가
// 기본값을 파일에 실값으로 굳히면 '사용자가 명시한 적 없는 plan'이 명시값이 돼 이후 기본 변경이 안 먹는다(보존 병합만).
function effectiveScoutGate(ws: string): { eff: "off" | "plan"; raw: "off" | "plan" | null } {
  let o: any = {};
  try { o = JSON.parse(fs.readFileSync(contractFileFor(ws, loadLangExt()), "utf8")) || {}; } catch { /* 계약 없음 — 기본 규칙만 */ }
  const raw: "off" | "plan" | null = o.scoutGate === "off" || o.scoutGate === "plan" ? o.scoutGate : null;
  if (normScoutMode(o) !== "on") return { eff: "off", raw };
  return { eff: raw ?? "plan", raw };
}

// 정찰 대상 지정(대시보드 원클릭·전환 모달 공용) — scripts/scope-target.js set과 동일 효과: 현재 언어 슬롯의
// 프로젝트 계약 파일에 scoutRepo만 보존 병합(⚠ saveContract 재사용 금지 — 대시보드 저장 페이로드는 scoutRepo를
// 모르는 스키마라 섞으면 오염, Codex 설계검증 2026-07-10). 반대 슬롯이 다른 값이면 고지(언어 슬롯 분리 원칙).
// 탐색 담당 실효 뷰(2026-07-20) — ⚠ bridge/contract-lib.js scoutArmView와 동일 규칙(어긋나면 카드와 지시 문구가
// 다른 답을 말함): raw=현재 슬롯 명시값 우선·부재 시 반대 언어 슬롯 상속(사실 성격 — scoutRepo P1-④ 동형)·
// 그래도 없으면 null(미지정=기본). eff=deepseek 선택인데 키 없으면 self로 정직 강등.
// 정찰 담당 표시명(문구 감사 2026-09-21 · D-2026-09-21-scout-wording-mode-default): 이름은 배포 브릿지 정본
// (contract-lib scoutArmNames — Claude 담당(self)은 모드 기본이면 '기본 정찰(Claude)', 아니면 'Claude 정찰')에서만 받는다.
// 구 설치본(함수 부재)이면 담당 id 그대로 — 두 곳에서 이름을 짓지 않는다(어긋남 방지).
type ScoutNameSet = { self: string; deepseek: string; codex: string; selfShort: string; defaultText: string; selfText: string; codexText: string; deepseekText: string }; // *Text=이름+비용 구절(실효 담당 안내용)
type ScoutNames = { defaultArm: "self" | "codex"; noKeyArm: "self" | "codex"; noKeyReady: boolean; ko: ScoutNameSet; en: ScoutNameSet } | null; // noKeyArm/noKeyReady=정찰 on/off 무관한 상시 판정(도장 검증 1판 blocker: 2트랙 고급설정 안내가 준비 점검 없이 동작을 단정)
function scoutNamesExt(ws: string | null): ScoutNames {
  if (!ws) return null;
  let defaultArm: "self" | "codex" = "self";
  try { defaultArm = loadContract(ws).harnessMode === "codex-codex" ? "codex" : "self"; } catch { defaultArm = "self"; }
  // 키 없을 때 실행될 담당과 그 준비 상태는 정찰 on/off 와 무관하게 같은 계산(scoutArmViewExt)에서 — 2트랙에서도 열리는 고급설정 안내가 같은 판정을 쓴다
  let noKeyArm: "self" | "codex" = defaultArm, noKeyReady = true;
  try { const v = scoutArmViewExt(ws); noKeyArm = v.noKeyArm; noKeyReady = v.noKeyReady; } catch { noKeyArm = defaultArm; noKeyReady = true; }
  try { const lib: any = bridgeLib(); if (lib && typeof lib.scoutArmNames === "function") { const n = lib.scoutArmNames(defaultArm); if (n && n.ko && n.en) return { defaultArm, noKeyArm, noKeyReady, ko: n.ko, en: n.en }; } } catch { /* 구 설치본 */ }
  const bare = (): ScoutNameSet => ({ self: "self", deepseek: "deepseek", codex: "codex", selfShort: "self", defaultText: defaultArm, selfText: "self", codexText: "codex", deepseekText: "deepseek" });
  return { defaultArm, noKeyArm, noKeyReady, ko: bare(), en: bare() };
}
function scoutArmTextExt(ws: string | null, arm: "self" | "codex" | "deepseek", lang?: Lang): string { return scoutNameExt(ws, arm === "codex" ? "codexText" : arm === "deepseek" ? "deepseekText" : "selfText", lang); }
function scoutNameExt(ws: string | null, key: keyof ScoutNameSet, lang?: Lang): string {
  const n = scoutNamesExt(ws);
  if (!n) return /Text$/.test(key) ? ((lang || loadLangExt()) === "en" ? "the mode's default scout" : "모드 기본 정찰 담당") : String(key); // 대상 폴더 없음(드묾): 중립 구절
  return ((lang || loadLangExt()) === "en" ? n.en : n.ko)[key];
}
function scoutArmViewExt(ws: string, slotIn?: Lang): { raw: string | null; eff: "self" | "deepseek" | "codex"; hasKey: boolean; slot: Lang; defaultArm: "self" | "codex"; ready: boolean; reason: string | null; noKeyArm: "self" | "codex"; noKeyReady: boolean } {
  const slot: Lang = slotIn || loadLangExt(); // 3차 blocker: 언어 판독 '1회 캡처' — 값과 slot 표지가 같은 판독에서 원자 결속(계산 중 전역 전환에도 표지가 실제 계산 슬롯을 말함)
  const ARMS = ["self", "deepseek", "codex"]; // ⚠ bridge/contract-lib.js SCOUT_ARMS와 동일 목록(P6: codex 추가)
  let raw: string | null = null;
  try { const o = JSON.parse(fs.readFileSync(contractFileFor(ws, slot), "utf8")); if (o && ARMS.includes(o.scoutArm)) raw = o.scoutArm; } catch { /* 미지정 */ }
  if (raw === null) {
    try { const oo = JSON.parse(fs.readFileSync(contractFileFor(ws, slot === "en" ? "ko" : "en"), "utf8")); if (oo && ARMS.includes(oo.scoutArm)) raw = oo.scoutArm; } catch { /* 반대 슬롯 없음 */ }
  }
  const hasKey = readDeepseekView().hasKey;
  // 모드별 기본(묶음 (다) — bridge/contract-lib.js defaultScoutArmFor 와 같은 규칙): Codex↔Codex 는 codex, 그 외 self
  const defaultArm: "self" | "codex" = (() => { try { return loadContract(ws).harnessMode === "codex-codex" ? "codex" : "self"; } catch { return "self"; } })();
  const want = raw === null ? defaultArm : raw;
  const eff = (want === "deepseek" && !hasKey ? defaultArm : want) as "self" | "deepseek" | "codex";
  // 정찰 전용 준비 점검은 배포 브릿지의 정본(scoutArmReadiness)에 위임 — 구버전 브릿지면 '준비됨'으로 두어 양치기 경보를 내지 않는다
  let ready = true, reason: string | null = null;
  try { const lib: any = bridgeLib(); if (lib && typeof lib.scoutArmReadiness === "function") { const r = lib.scoutArmReadiness(ws, loadContract(ws)); ready = r.ready !== false; reason = r.reason || null; } } catch { ready = true; reason = null; }
  // 키 없을 때 실행될 담당과 '그 담당'의 준비 상태(5판 blocker): 키가 없으면 실효와 같으니 위 ready 를 그대로, 키가 있으면(실효가 DeepSeek 일 수 있음) 가정 담당을 따로 점검
  // 규칙=scoutArmView 의 강등 규칙과 동일: 명시 선택이 self/codex 면 그 선택, DeepSeek 선택·미지정이면 모드 기본(키 없는 상태에선 eff 와 같다). 이 함수는 시험이 산출물에서 통째로 추출해 실행하므로 바깥 헬퍼를 부르지 않는다.
  const noKeyArm: "self" | "codex" = raw === "self" || raw === "codex" ? raw : defaultArm;
  let noKeyReady = ready;
  if (hasKey || eff !== noKeyArm) { try { const lib: any = bridgeLib(); noKeyReady = lib && typeof lib.scoutArmReadinessOf === "function" ? lib.scoutArmReadinessOf(noKeyArm, hasKey).ready !== false : true; } catch { noKeyReady = true; } }
  return { raw, eff, hasKey, slot, defaultArm, ready, reason, noKeyArm, noKeyReady };
}
// ── P7: MAP 의미 보강 모드(mapMode)·readiness(정본 MAP-V2-DESIGN 'P7 상세 설계' v4 — 사용자 승인 확정) ──
const MAP_MODES_EXT = ["self", "economy", "precision", "auto"]; // ⚠ contract-lib MAP_MODES와 동일 목록
// 묶음 3(D3): 발췌 범위 옵션 저장 — 프로젝트별 계약(현재 언어 슬롯)의 mapExcerpt 만 exact patch(다른 필드 보존·단일 관문 · ab-2).
// 값 검증은 설치본 bridge/enrich-excerpt-cfg.js 의 저장 관문(parseExcerptInput)이 한다 — 상한 밖·정수 아님=거부(저장 안 함·안내). reset(null)=권장 기본값을 이 슬롯에 명시 저장.
// 저장 슬롯(slotLang)=웹뷰가 표시한 데이터의 슬롯(d.mapExcerpt.slot) — 언어 전환 보류 중(dirty 카드가 옛 언어 HTML 을 유지한 채 새 언어 상태를 받는 창)에도 '보던 값'을 '그 슬롯'에만 쓴다(ab-2).
// 저장 대상 프로젝트=웹뷰가 표시한 프로젝트(상태 mapExcerpt.ws — 확인 검증 2판 blocker ab-1: 멀티루트 창에서 대시보드 대상이 A→B 로 바뀐 뒤 처리 시점의
// dashboardWorkspace() 에 쓰면 A 화면의 초안이 B 에 저장된다). 이 창의 폴더 중 하나일 때만 인정(아니면 null=저장 안 함·안내) · 표식이 없으면(구 웹뷰) 종전대로 대시보드 대상.
function displayedProjectWs(wsIn: unknown): string | null {
  if (typeof wsIn !== "string" || !wsIn) return dashboardWorkspace();
  const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  return folders.some((f) => normWs(f) === normWs(wsIn)) ? wsIn : null;
}
async function setMapExcerptFromUi(ws: string | null, input: { files: unknown; charsPerFile: unknown } | null, slotLang?: Lang): Promise<void> {
  if (!ws) { vscode.window.showWarningMessage(tE("표시하던 프로젝트 폴더가 이 창에 없어 발췌 범위를 저장하지 않았어요 — 창을 갱신한 뒤 다시 저장해 주세요.", "The project folder that was displayed is not in this window, so the excerpt scope was not saved — refresh the window and save again.")); return; }
  const lang: Lang = slotLang || loadLangExt();
  let EX9: any = null;
  try { EX9 = require(path.join(BRIDGE_DIR, "enrich-excerpt-cfg.js")); } catch { EX9 = null; }
  if (!EX9 || typeof EX9.parseExcerptInput !== "function") { vscode.window.showWarningMessage(tE("설치본에 발췌 범위 모듈이 없어요 — 설치를 다시 하고 창을 다시 로드해 주세요.", "The installed bridge lacks the excerpt-scope module — reinstall and reload the window.")); return; }
  let patch: Record<string, unknown>;
  if (input === null) patch = { mapExcerpt: { files: EX9.MAP_EXCERPT_DEFAULT.files, charsPerFile: EX9.MAP_EXCERPT_DEFAULT.charsPerFile } }; // 기본값 복원=권장 기본값을 이 슬롯에 '명시' 저장(검증 1판 blocker: 키 삭제면 반대 언어 슬롯 값이 상속돼 버튼의 약속과 실효값이 갈린다)
  else {
    const r = EX9.parseExcerptInput(input.files, input.charsPerFile);
    if (!r.ok) {
      const why = r.reason === "files-range" ? tE(`파일 수는 ${EX9.EXCERPT_FILES_MIN}~${EX9.EXCERPT_FILES_MAX} 사이여야 해요.`, `File count must be between ${EX9.EXCERPT_FILES_MIN} and ${EX9.EXCERPT_FILES_MAX}.`)
        : r.reason === "chars-range" ? tE(`파일당 글자는 ${EX9.EXCERPT_CHARS_MIN}~${EX9.EXCERPT_CHARS_MAX} 사이여야 해요.`, `Characters per file must be between ${EX9.EXCERPT_CHARS_MIN} and ${EX9.EXCERPT_CHARS_MAX}.`)
        : tE("두 값 모두 정수로 적어 주세요.", "Enter both values as whole numbers.");
      vscode.window.showWarningMessage(tE("발췌 범위를 저장하지 않았어요 — ", "Excerpt scope was not saved — ") + why);
      return;
    }
    patch = { mapExcerpt: r.cfg };
  }
  const pr = await patchContractRetryExt(ws, lang, patch);
  if (!pr.ok) { void offerLockRecoveryExt(pr, () => { void setMapExcerptFromUi(ws, input, lang); }); return; }
  vscode.commands.executeCommand("codexBridge.refresh");
}
async function setMapModeFromUi(ws: string | null, mode: string, slotLang?: Lang): Promise<void> {
  if (!ws) { vscode.window.showWarningMessage(tE("폴더가 열려 있지 않아 설정할 수 없어요.", "No folder is open, so this cannot be set.")); return; }
  if (!MAP_MODES_EXT.includes(mode)) return;
  const lang: Lang = slotLang || loadLangExt();
  // P8 증분 4(설계 v10 P8-2 동의 세대): 유료 모드는 '선택 시점' 모달 고지+grant 기록 — 기존 저장·bootstrap
  // 동의 소급 금지. 거절=저장 안 함(조용한 과금 경로 0). self 선택은 여기서 grant를 만들지 않는다(자동 보강
  // 동의는 별도 selfAuto 1클릭 — 무과금이어도 AI 호출+전송이라 독립 동의).
  if (mode === "economy" || mode === "precision" || mode === "auto") {
    const who = mode === "economy" ? tE("DeepSeek(키 과금)", "DeepSeek (billed by key)") : mode === "precision" ? tE("Codex(계정 사용량)", "Codex (account usage)") : tE("DeepSeek+Codex(라우터가 배정·승격)", "DeepSeek+Codex (router assigns/escalates)");
    const goOn = await vscode.window.showWarningMessage(
      tE(`이 담당을 선택하면 Project MAP '자동 의미 보강'이 ${who}(으)로 백그라운드 실행될 수 있어요 — 지도 초안과 소스 발췌가 해당 서비스로 전송되고 비용이 발생합니다(무엇을 보내는지: PRIVACY.md). 선택=자동 실행 동의로 기록됩니다.`,
         `Selecting this provider lets Project MAP auto-enrichment run in the background via ${who} — the map draft and source excerpts are sent to that service and it costs money (what is sent: PRIVACY.md). Selecting records your consent for automatic runs.`),
      { modal: true }, tE("동의하고 선택", "Consent & select"));
    if (goOn !== tE("동의하고 선택", "Consent & select")) return;
    try {
      const CLe: any = bridgeLib();
      const ME9: any = CLe ? require(path.join(BRIDGE_DIR, "map-enrich.js")) : null;
      if (ME9 && ME9.grantEnrichConsent) {
        const repo9 = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
        const cur9 = ME9.findGrant(ME9.readEnrichConsent(repo9), ws, lang);
        ME9.grantEnrichConsent(repo9, { ws, slot: lang, selfAuto: cur9 ? cur9.selfAuto : false, paidMode: mode });
      }
    } catch { /* grant 실패=실행기가 no-consent park(정직 — 선택 저장은 진행) */ }
  }
  const pr = await patchContractRetryExt(ws, lang, { mapMode: mode });
  if (!pr.ok) { void offerLockRecoveryExt(pr, () => { void setMapModeFromUi(ws, mode, lang); }); return; }
  vscode.commands.executeCommand("codexBridge.refresh");
  // 이원화 제거(사용자 실보고 2026-08-04): "선택했는데 왜 점검을 또 눌러야 하나 — 선택만으로 설정이
  // 끝난 줄 알게 된다". 고른 순간 그 담당만 바로 점검한다(비용 확인은 점검 함수 안의 모달 1회 —
  // 조용한 과금 없음). 이미 준비된 담당은 다시 부르지 않는다(불필요한 과금 방지).
  try {
    const CLr: any = bridgeLib();
    const rv = CLr && CLr.mapReadinessView ? CLr.mapReadinessView({ precisionFpNow: precisionFpNowExt(), selfFpNow: selfFpNowExt() }) : null;
    const need = mode === "auto" ? ["economy", "precision"] : [mode];
    const pending = need.filter((k) => !(rv && rv[k] && rv[k].ok));
    if (pending.length) await runMapProbeFromUi(ws, new Set(pending));
    // 아무 일도 안 일어난 것처럼 보이면 안 된다(사용자 실보고 2026-08-04: "코덱스를 누르면 아무 반응이
    // 없어서 준비가 된 건지 안 된 건지 구분이 안 됨"). 점검이 필요 없었다는 사실도 결과로 말한다.
    else vscode.window.showInformationMessage(tE(`${mode} 담당은 이미 준비돼 있어요 — 새로 점검하지 않았습니다(추가 호출·비용 0).`, `The ${mode} provider is already ready — no new check was run (no extra calls or cost).`));
  } catch { /* 점검 실패는 선택 저장을 되돌리지 않는다 — 카드가 미준비 사유를 그대로 보여준다 */ }
}
// P8 증분 4 — 자동 보강 발동(설계 3지점 중 ⓑ준비 점검 직후·ⓒ관측 tick[ⓐbootstrap 완료 직후 포함 — 큐
// pending 관측이 완료 직후를 커버]): 창당 단일-flight+스로틀. 실행은 설치본 CLI를 detach spawn — 결과는
// 실행기 장부·로그가 정본(확장은 발동만).
let enrichSpawnBusy = false;
// 보류된 작업에 마지막으로 '재판단 기회'를 준 시각(저장소별). 창 수명 한정 메모리 — 창을 다시 열면
// 즉시 한 번 더 준다(재시작은 자연스러운 재평가 시점).
const parkedRecheckAt = new Map<string, number>();
// 보류 상태에서 실행기를 다시 부를지 — 순수 판단(테스트가 수명주기를 실제로 실행해 잠근다).
// ① 큐의 지도 세대가 보류 당시와 다르면 즉시(새 입력 = 새 작업 대상).
// ② 같은 세대라도 주기적으로 한 번씩(같은 지도에 새 결정만 붙어 authorityHash만 바뀐 경우를 영구
//    사각지대로 두지 않기 위함 — 확인 검증 blocker: '창당 1회' 표지는 첫 tick에 소모돼 이후를 막았다).
// 같은 입력의 재과금은 실행기의 jobKey 비교가 그대로 막으므로, 여기서 통과시켜도 유료 호출로 이어지지 않는다.
const PARKED_RECHECK_MS = 30 * 60 * 1000;
export function shouldSpawnWhenParked(jobMapId: string, queueMapId: string, lastAt: number | undefined, now: number): boolean {
  if (String(queueMapId || "") && String(queueMapId) !== String(jobMapId || "")) return true; // 새 지도 세대
  return !(typeof lastAt === "number" && Number.isFinite(lastAt)) || now - lastAt >= PARKED_RECHECK_MS;
}
// [상시 표출 2026-08-16 — 사용자 결정] 사용자가 고른 담당의 자동 보강이 '사람 조치로만' 재개 가능한 보류인지.
// 판정 기준(검증 합의)은 사유 이름이 아니라 **지금 상태에서 사람 입력 없이 도달 가능한 자동 전이의 존재**이며,
// 각 분기는 실행기(map-enrich.js)의 자동 전이 조건과 '동형'이어야 한다(넓으면 사람 몫을 숨기고 좁으면 양치기):
//  · X-not-ready + 준비 회복됨 → ready-heal 자동 재개(조용) / 준비 사유가 자동 재점검 대상
//    (config-changed·probe-ver-changed — maybeAutoReprobe와 같은 집합)이면 재점검이 자동(조용)
//  · 자동 재시도(실행기 AUTO_RETRY_REASONS와 동형): precision/economy/both-failed 3종 한정 + 마지막 실패가
//    '답 거부' 단계(response/validation/conversion — call 제외) + retryFrom 미정수일 때만 자동 전이(조용).
//    self-failed·call 단계 실패는 자동 재시도 대상이 아니므로 사람 몫(R11 blocker① — 넓은 판정이 숨겼다).
//  · consent-stale(실행기 자동 재개와 동형): job 모드에 유효한 '더 새로운' 동의 세대(gen>lastGen)가 있으면
//    다음 진입에서 자동 재개(조용), 없으면 새 동의=사람 몫(R11 blocker② — 자격 선필터가 양방향 오분류).
//  · input-doc-only(코드 오면 자동 재개)·no-consent(자동 실행 대상 아님 — 동의 안내 행이 담당)=조용.
//  · 그 외(준비 미회복·재시도 소진·adapter-missing 등)와 미지 사유는 자동 전이를 증명할 수 없으므로
//    사람 몫으로 표시(조용한 미동작 금지 — 정직 기본값).
// 반환: null=조용(자동 경로 생존) / "probe"=준비 점검·설정 복구 필요 / "action"=화면 조치(다시 시도·동의 등) 필요.
const AUTO_REPROBE_REASONS = new Set(["config-changed", "probe-ver-changed"]);
// 자동 재점검 경로가 '실제로' 살아 있나(묶음 4 — 검증 1판 blocker f-623bc901): 사유가 자동 재점검 대상이고 ∧ 상태 계산이 붙인
// 표시(annotateAutoReprobe — 지금 고른 방식의 점검 대상 ∧ 예약 장부가 막지 않음)가 true. 사유만 보면 시도 상한에 막혀 영영 안 도는 재점검을
// '스스로 다시 함'으로 말하게 된다 — 표시 없음(구 자료·판독 불가)=증명 불가로 사람 몫.
function enrichReprobeAlive(rd: any): boolean {
  return !!rd && AUTO_REPROBE_REASONS.has(String(rd.reason || "")) && rd.autoReprobe === true;
}
// 자동형은 경제형·정밀형이 둘 다 준비돼야 준비됨(mapReadinessView auto) — auto 칸의 사유는 '어느 하위 담당이 미준비'뿐이라
// 그것만 보면 하위 담당의 자동 재점검 경로를 놓친다. maybeAutoReprobe 는 자동형이면 두 담당을 같은 사유 집합으로 재점검하므로,
// 미준비인 하위 담당이 전부 '실제로 열린' 자동 재점검 경로에 있으면 살아 있다(묶음 4 — 하위 담당 판독 불가=증명 불가로 기존 판정 그대로).
function enrichAutoSubsReprobable(readiness: any): boolean {
  const subs = ["economy", "precision"].map((k) => (readiness || {})[k] || null);
  if (subs.some((s) => !s)) return false;
  const bad = subs.filter((s: any) => s.ok !== true);
  return bad.length > 0 && bad.every((s: any) => enrichReprobeAlive(s));
}
export function enrichHumanActionNeeded(job: any, readiness: any, consent: any): string | null {
  if (!job || job.phase !== "parked") return null;
  const p = String(job.parkedReason || "");
  const m = /^(self|economy|precision|auto)-not-ready$/.exec(p);
  if (m) {
    const rd = (readiness || {})[m[1]] || null;
    if (rd && rd.ok === true) return null; // ready-heal 임박(다음 발동에서 자동 재개)
    if (enrichReprobeAlive(rd)) return null; // 자동 재점검 경로 생존(실제로 열린 경우만 — 묶음 4 검증 1판 blocker)
    if (m[1] === "auto" && enrichAutoSubsReprobable(readiness)) return null; // 자동형: 하위 담당의 자동 재점검 경로 생존(묶음 4)
    return "probe";
  }
  const lastA = Array.isArray(job.attempts) && job.attempts.length ? job.attempts[job.attempts.length - 1] : null;
  if (/^(economy|precision|both)-failed$/.test(p)) {
    const answerRejected = !!lastA && ["response", "validation", "conversion"].includes(String(lastA.failureStage || ""));
    return (answerRejected && !Number.isInteger(job.retryFrom)) ? null : "action";
  }
  if (p === "consent-stale") {
    const g = consent && consent.st === "ok" ? consent.grant : null;
    const lastGen = lastA ? lastA.consentGen : 0;
    const eligible = String(job.mode || "") === "self" ? !!(g && g.selfAuto) : !!(g && g.paidMode === job.mode);
    return (eligible && (g as any).gen > lastGen) ? null : "action";
  }
  if (p === "input-doc-only" || p === "no-consent") return null;
  if (p === "source-changed") return null; // 실행기 source-heal(2026-09-18)이 다음 실행에서 스스로 재개 — 이 판정이 그보다 먼저 쓰여 사람 몫으로 남아 있었다(묶음 4 동형 정정)
  return "action"; // self-failed(자동 재시도 대상 아님)·adapter-missing·retry-exhausted 등+미지 사유
}
// [묶음 4 — 설계 §5-1 ②] 다음 자동 계기 — 실행기 자기치유 규칙(map-enrich.js 보류 처리)과 동형. 같은 입력을 쓰는 enrichHumanActionNeeded 와
// 서로 모순 없음(자동 계기가 있으면 사람 몫 아님). 반환 키: code-change | next-check | after-reprobe | auto-retry-once | new-consent | none
export function enrichNextAuto(job: any, readiness: any, consent: any): string {
  if (!job || job.phase !== "parked") return "none";
  const p = String(job.parkedReason || "");
  if (p === "input-doc-only") return "code-change";
  if (p === "source-changed") return "next-check";
  const m = /^(self|economy|precision|auto)-not-ready$/.exec(p);
  if (m) {
    const rd = (readiness || {})[m[1]] || null;
    if (rd && rd.ok === true) return "next-check";
    if (enrichReprobeAlive(rd)) return "after-reprobe";
    if (m[1] === "auto" && enrichAutoSubsReprobable(readiness)) return "after-reprobe";
    return "none";
  }
  const lastA = Array.isArray(job.attempts) && job.attempts.length ? job.attempts[job.attempts.length - 1] : null;
  if (/^(economy|precision|both)-failed$/.test(p)) {
    const answerRejected = !!lastA && ["response", "validation", "conversion"].includes(String(lastA.failureStage || ""));
    return (answerRejected && !Number.isInteger(job.retryFrom)) ? "auto-retry-once" : "none";
  }
  if (p === "consent-stale") {
    const g = consent && consent.st === "ok" ? consent.grant : null;
    const lastGen = lastA ? lastA.consentGen : 0;
    const eligible = String(job.mode || "") === "self" ? !!(g && g.selfAuto) : !!(g && g.paidMode === job.mode);
    return (eligible && (g as any).gen > lastGen) ? "next-check" : "new-consent";
  }
  return "none";
}
// 마지막 실패 뒤 입력이 바뀌었나(설계 §5-2) — 실행기가 보류 확인 때 남긴 관찰(parkSeen)을 마지막 시도 번호·입력 지문과 결속해 읽는다.
// 반환 changed | same | unknown(관찰 전·옛 기록·다른 시도·지문 없음)
export function enrichInputSince(job: any): string {
  if (!job || job.phase !== "parked") return "unknown";
  const lastA = Array.isArray(job.attempts) && job.attempts.length ? job.attempts[job.attempts.length - 1] : null;
  const ps = job.parkSeen;
  if (!lastA || !ps || typeof ps !== "object" || ps.attemptId !== lastA.attemptId) return "unknown";
  if (typeof lastA.sourceFp !== "string" || !lastA.sourceFp || typeof ps.inputFp !== "string" || !ps.inputFp) return "unknown";
  return ps.inputFp === lastA.sourceFp ? "same" : "changed";
}
// 마지막 시도부터 거슬러 같은 단계·같은 실패 코드로 이어진 시도 수(관찰만 — '소용없다' 판단 아님 · 설계 §5-1 ①)
export function enrichSameFailureStreak(job: any): number {
  const at = job && Array.isArray(job.attempts) ? job.attempts : [];
  const last = at.length ? at[at.length - 1] : null;
  if (!last || !last.failureCode) return 0;
  let n = 0;
  for (let i = at.length - 1; i >= 0; i--) { const a = at[i]; if (a && a.failureCode === last.failureCode && (a.failureStage || null) === (last.failureStage || null)) n++; else break; }
  return n;
}
// 지금 하실 일(설계 §5-1 ③) — 자동 계기·사람 조치 판정·입력 관찰로 정한다. 반환 키:
// wait(할 일 없음) | probe(준비 점검) | consent(동의 다시) | retry-check-env(호출 단계 실패) | retry-changed(바뀜 — 권함) | retry-same(그대로) | retry-unknown(모름)
export function enrichTodoKind(job: any, nextAuto: string, humanAction: string | null, inputSince: string): string {
  if (!job || job.phase !== "parked") return "wait";
  if (nextAuto !== "none" && nextAuto !== "new-consent") return "wait";
  if (humanAction === "probe") return "probe";
  const p = String(job.parkedReason || "");
  if (nextAuto === "new-consent" || p === "no-consent") return "consent";
  const lastA = Array.isArray(job.attempts) && job.attempts.length ? job.attempts[job.attempts.length - 1] : null;
  if (lastA && lastA.failureStage === "call") return "retry-check-env";
  if (inputSince === "changed") return "retry-changed";
  if (inputSince === "same") return "retry-same";
  return "retry-unknown";
}
// [R12] 게이트+판정 결속을 한 함수로(실행 가능 계약): 선게이트가 판정을 가리는 순서 결함(R11 확인 blocker —
// consent-stale+현재 grant 부재에서 분류기는 "action"인데 optedIn 선필터가 null로 덮음)을 구조로 봉합.
//  · consent-stale은 '동의 자체'가 쟁점 — 현재 grant 부재는 옵트아웃이 아니라 '새 동의 필요'일 수 있으므로
//    게이트를 적용하지 않고 판정 함수가 job 결속 동의로 직접 판단한다.
//  · 그 외 사유는 옵트인(selfAuto 또는 paidMode 보유) 상태에서만 표시 — 자동 보강을 끈 사용자에게
//    자동 실행 경고를 하지 않는다(no-consent 조용과 같은 철학).
// gCur=현재 작업 폴더 기준 grant(옵트인 판정) / gJob=job 동결 주체(configWs·slot) 기준 grant(consent-stale 판정).
export function enrichHumanActionState(job: any, readiness: any, consentSt: string, gCur: any, gJob: any): string | null {
  const p = job ? String(job.parkedReason || "") : "";
  const optedIn = !!(gCur && (gCur.selfAuto || gCur.paidMode));
  if (!optedIn && p !== "consent-stale") return null;
  return enrichHumanActionNeeded(job, readiness, { st: consentSt, grant: gJob });
}
let enrichSpawnLastAt = 0;
function maybeSpawnEnrichExt(ws: string | null, trigger: string): void {
  try {
    if (!ws || enrichSpawnBusy) return;
    if (Date.now() - enrichSpawnLastAt < 5 * 60 * 1000 && trigger === "tick") return; // tick 스로틀 5분(probe 직후는 즉시)
    if (loadContract(ws).scoutMode !== "on") return;
    const ME9: any = require(path.join(BRIDGE_DIR, "map-enrich.js"));
    const MB9: any = require(path.join(BRIDGE_DIR, "map-bootstrap.js"));
    const repo9 = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
    if (!fs.existsSync(MB9.queueFileFor(repo9))) return; // 큐 없음=발동 대상 아님
    const lang = loadLangExt();
    const mode9 = (bridgeLib() as any).mapModeView(ws).mode;
    // 동의 게이트(spawn 절약)는 '이 창의 판독이 믿을 만할 때'만 — 동의 기록을 못 읽거나(damaged) 이 창이 옛 브릿지 판을 캐시로
    // 읽고 있으면(bridgeStale) 판단을 실행기(설치본 최신 판)에게 넘긴다. 실행기가 손상 장부를 치우고(자기치유) 무동의면 스스로 park 한다.
    const c9 = ME9.readEnrichConsent(repo9);
    const stale9 = bridgeStaleView().stale;
    if (c9.st === "ok" && !stale9) {
      const g9 = ME9.findGrant(c9, ws, lang);
      const eligible = mode9 === "self" ? !!(g9 && g9.selfAuto) : !!(g9 && g9.paidMode === mode9);
      if (!eligible) return; // 동의 없음=발동 안 함(실행기도 park하지만 spawn 자체를 아낌)
    }
    const jr9 = ME9.readEnrichJob(repo9);
    if (jr9.st === "ok" && (jr9.job.phase === "parked" || jr9.job.phase === "done")) { /* done=수렴은 실행기 판정·parked=재시도 버튼만 — 단 done은 소스 변경 재보강 판정이 실행기 소관이라 spawn 허용 */ }
    // parked 차단은 '같은 입력'에만 걸려야 한다(사용자 실보고 2026-08-04 — 자동화 철학 위배):
    // 실행기는 이미 `jobKey가 같을 때만` 보류를 유지하고 새 세대면 새 작업을 연다(map-enrich.js).
    // 그런데 여기서 phase만 보고 무조건 막으면, 새 지도가 나와도 실행기가 그 판단을 할 기회를 못 얻어
    // 자동 보강이 영구히 죽는다(사용자가 눈치채고 '다시 시도'를 누르기 전까지). 그래서 ①큐의 지도
    // 세대가 보류 당시와 다르면 즉시 통과시키고, ②같은 세대라도 창 수명 중 1회는 통과시켜(같은 지도에
    // 새 결정이 붙어 authorityHash만 바뀐 경우) 실행기가 스스로 재판단하게 한다. 같은 입력 반복
    // 재과금은 실행기의 jobKey 비교가 그대로 막는다(비용 계약 불변).
    // probe 직후는 준비 상태가 방금 바뀐 '새 신호'라 보류 재확인 스로틀(30분)을 우회한다(2026-08-12
    // 사용자 실보고 — 미준비 보류가 준비 회복 후에도 최대 30분 남아 보임). 재과금은 실행기 판정이 막는다.
    if (jr9.st === "ok" && jr9.job.phase === "parked" && !trigger.startsWith("link:") && trigger !== "probe") {
      let qMapId = "";
      try { const q = JSON.parse(fs.readFileSync(MB9.queueFileFor(repo9), "utf8")); qMapId = String((q && q.mapId) || ""); } catch { qMapId = ""; }
      if (!shouldSpawnWhenParked(String(jr9.job.mapId || ""), qMapId, parkedRecheckAt.get(repo9), Date.now())) return;
      parkedRecheckAt.set(repo9, Date.now());
    }
    // 묶음 2(설계 §3-5): 칸이 모자라 못 보낸 파일(미처리)이 남아 있으면 지도 준비 갱신도 건다 — 보강이 지도를 바꾼 직후 대기표가 낡아 실행기가 건너뛰는 동안
    // 대화 입력(훅)이 없어도 다음 점검들에서 이어지게. 갱신 함수 자체가 2트랙·실행 중·무동의·대기표 신선이면 아무것도 하지 않는다.
    try { const cv9 = typeof ME9.carryViewFor === "function" ? ME9.carryViewFor(repo9, jr9.st === "ok" ? jr9.job.mapId : null) : null; if (cv9 && cv9.pending > 0 && typeof MB9.maybeSpawnBootstrap === "function") MB9.maybeSpawnBootstrap(ws); } catch { /* 표시·실행과 무관 */ }
    enrichSpawnBusy = true; enrichSpawnLastAt = Date.now();
    const cli = path.join(BRIDGE_DIR, "map-enrich.js");
    const child = spawn(process.execPath, [cli, "run", repo9, "--ws", ws, "--slot", lang, "--trigger", trigger], { stdio: "ignore", detached: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
    child.on("exit", () => { enrichSpawnBusy = false; vscode.commands.executeCommand("codexBridge.refresh"); });
    child.on("error", () => { enrichSpawnBusy = false; });
    child.unref();
  } catch { enrichSpawnBusy = false; }
}
async function grantEnrichSelfFromUi(ws: string | null): Promise<void> {
  if (!ws) return;
  const goOn = await vscode.window.showWarningMessage(
    tE("기본(Claude) 담당의 '자동 의미 보강'을 켭니다 — 지도 초안과 소스 발췌가 쓰시던 Claude CLI를 통해 Claude 서비스로 전송돼요(별도 결제 없음 — 구독 사용량 범위·PRIVACY.md). 새 지도·소스 변경이 관측되면 백그라운드로 실행됩니다.",
       "Turn on automatic semantic enrichment with the default (Claude) provider — the map draft and source excerpts go to Claude via your existing Claude CLI (no extra billing — within your subscription · PRIVACY.md). Runs in the background when a new map or source change is observed."),
    { modal: true }, tE("동의하고 켜기", "Consent & enable"));
  if (goOn !== tE("동의하고 켜기", "Consent & enable")) return;
  try {
    const ME9: any = require(path.join(BRIDGE_DIR, "map-enrich.js"));
    const repo9 = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
    const lang = loadLangExt();
    const cur9 = ME9.findGrant(ME9.readEnrichConsent(repo9), ws, lang);
    ME9.grantEnrichConsent(repo9, { ws, slot: lang, selfAuto: true, paidMode: cur9 ? cur9.paidMode : null });
    maybeSpawnEnrichExt(ws, "consent");
  } catch { /* 실패=상태 행이 무동의 그대로 표시(정직) */ }
  vscode.commands.executeCommand("codexBridge.refresh");
}
async function retryEnrichFromUi(ws: string | null): Promise<void> {
  if (!ws) return;
  try {
    const ME9: any = require(path.join(BRIDGE_DIR, "map-enrich.js"));
    const repo9 = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
    // 재시도=park 해제(open 복원 — 감사 attempt 열 보존) 후 동일 진입점(설계 P8-6)
    // retryFrom=지금까지의 시도 수. 이 앞의 실패는 라우팅 판단에서 빼야 새 호출이 실제로 나간다
    // (구현검증 2차 blocker①: 옛 실패 플래그가 남아 '다시 시도'가 곧바로 같은 보류로 되돌아왔다).
    // 재개 사건(kind manual)도 같은 갱신 안에 남긴다(묶음 1 — 작업 장부가 재시도 이력의 권위). 구 브릿지(헬퍼 없음)는 종전 형태.
    ME9.updateEnrichJob(repo9, (jj: any) => { if (!jj || jj.phase !== "parked") return null; if (typeof ME9.reopenForRetry === "function") return ME9.reopenForRetry(jj, "manual"); const nx = { ...jj, phase: "open", retryFrom: Array.isArray(jj.attempts) ? jj.attempts.length : 0 }; delete nx.finishedAt; delete nx.parkedReason; return nx; });
    enrichSpawnLastAt = 0;
    maybeSpawnEnrichExt(ws, "retry");
  } catch { /* 무해 — 상태 행 유지 */ }
  vscode.commands.executeCommand("codexBridge.refresh");
}
// probe용 codex 실행 해석 — 브릿지 resolveCodex와 '같은 우선순위'(구현검증 1차 blocker③: CODEX_BIN→
// codex-bin.txt pin→(확장 탐지)→PATH — 실제 정찰이 고를 실행 파일과 probe가 같은 것을 봐야 준비 오판이 없다).
// .js 해석은 electronNode 표식(확장의 process.execPath=Electron이라 ELECTRON_RUN_AS_NODE=1로 spawn해야 node로 돎).
function codexInvForProbe(): { file: string; args: string[]; shell: boolean; electronNode: boolean } {
  const wrap = (p: string) => {
    if (/\.js$/i.test(p)) return { file: process.execPath, args: [p], shell: false, electronNode: true };
    if (/\.(cmd|bat)$/i.test(p)) return { file: p, args: [], shell: true, electronNode: false };
    return { file: p, args: [], shell: false, electronNode: false };
  };
  const envBin = (process.env.CODEX_BIN || "").trim();
  if (envBin && fs.existsSync(envBin)) return wrap(envBin);
  try { const pin = fs.readFileSync(path.join(BRIDGE_DIR, "codex-bin.txt"), "utf8").trim(); if (pin && fs.existsSync(pin)) return wrap(pin); } catch { /* 미기록 */ }
  const p = resolveCodexPathForBridge();
  if (p) return wrap(p);
  return { file: "codex", args: [], shell: process.platform === "win32", electronNode: false };
}
function precisionFpNowExt(): string | null {
  try { const CLx: any = bridgeLib(); return CLx && CLx.precisionExecFp ? CLx.precisionExecFp(codexInvForProbe()) : null; } catch { return null; }
}
// self 재대조 재료: Claude CLI 버전 캐시(확장 수명 동안 — probe 시 갱신. 매 상태 푸시 spawn은 과함이라
// 캐시 사용: CLI 교체 감지는 다음 probe·재시작에서 — 정직 한정)와 어댑터 경로 힌트(dev 창=레포 루트).
let cachedClaudeVer: string | null = null;
// out/ 기준 상위=확장 루트. 의미 보강의 기본(Claude) 담당이 실제로 실행하는 어댑터를 가리킨다
// (2026-07-29 사용자 실보고 — 종전엔 정찰용 scripts/scout-providers.js 를 가리켜, 설치본에서 그 파일이
//  없다는 이유만으로 기본 담당이 늘 '점검 실패'로 보였다. 보강 어댑터는 설치본에 함께 배포된다).
// 화면으로 내보내도 되는 파일 표기만 남긴다(옛 기록에 저장된 위험한 값 차단 — 3차 [보완]).
function safeShowFile(v: any): string | null {
  const s0 = String(v == null ? "" : v).replace(/\\/g, "/");
  if (!s0 || s0.length > 260) return null;
  if (/[\x00-\x1f\x7f<>:"|?*]/.test(s0)) return null;
  if (/^([a-zA-Z]:|\/)/.test(s0)) return null;
  if (s0.split("/").includes("..")) return null;
  return s0;
}
function selfAdapterHintExt(): string { return path.join(__dirname, "..", "bridge", "enrich-providers.js"); }
function selfFpNowExt(): string | null {
  try { const CLx: any = bridgeLib(); return CLx && CLx.selfExecFp ? CLx.selfExecFp(cachedClaudeVer, selfAdapterHintExt()) : null; } catch { return null; }
}
let mapProbeBusy = false; // 단일-flight(P6b 계보와 같은 규범 — 겹친 점검 금지)
// 지문 변경 자동 재점검(2026-08-12 사용자 실보고: 업데이트·설치마다 '자동 보강 보류'+수동 다시점검 반복):
// '설정 변경(config-changed)·점검 계약 개정(probe-ver-changed)'은 사람이 판단할 일이 아니라 같은 담당의
// 재점검일 뿐 — 담당별 지문(fp)당 1회, 모달 없이 자동 실행(결과는 알림으로 고지=과금 투명성).
// 최초 미점검·점검 실패·설정 없음은 기존 경로(담당 선택 시 자동 점검·수동 '다시 점검') 유지 — 과금
// 담당을 추측으로 새로 부르지 않는다. '1회'의 정본은 브릿지 전역 예약(claimAutoReprobe — 담당별 키:
// 3차 blocker① need 조합 키는 창마다 조합이 달라 같은 유료 담당이 중복 실행됐다)이고, 실행 완료 시
// completeAutoReprobe로 확정한다(미완 사망=TTL 후 자동 승계 — 3차 blocker③ 영구 억제 금지).
// 아래 지도(Map)는 창 안 빠른 경로(상태 계산 15초마다 잠금 파일을 두드리지 않기 위한 소음 차단)일 뿐
// 권위가 아니다 — 그래서 항목 자체가 시한부(10분)다(8차 blocker f-54cf031a: 무기한 항목은 증명 축출·세대
// 리셋 뒤 claim의 done 만료 경로보다 먼저 차단해, 같은 창이 사람 클릭 없이는 영원히 복귀하지 못했다).
// 만료 후에는 전역 장부(claimAutoReprobe)가 다시 권위로 판정한다 — 잠금 접촉은 키당 10분에 1회로 유계.
const autoReprobeTried = new Map<string, number>(); // key → 항목 만료 시각(ms)
const AUTO_RETRIED_TTL_MS = 10 * 60 * 1000;
function triedRecently(key: string): boolean {
  const t = autoReprobeTried.get(key);
  if (t === undefined) return false;
  if (Date.now() >= t) { autoReprobeTried.delete(key); return false; }
  return true;
}
// 자동 재점검 예약 열쇠(담당:지금 설정 지문) — maybeAutoReprobe 와 예약 상태 표시(annotateAutoReprobe)가 같은 열쇠를 쓴다(묶음 4)
function autoReprobeKeyOf(k: string, CLs: any): string {
  return k + ":" + (k === "precision" ? String(precisionFpNowExt()) : k === "self" ? String(selfFpNowExt()) : String(CLs && CLs.economyConfigFp ? CLs.economyConfigFp() : "eco"));
}
// [묶음 4 — 검증 1판 blocker f-623bc901] 준비 뷰의 미준비 담당 중 자동 재점검 사유인 칸에 '그 재점검이 실제로 열려 있나'(autoReprobe)를 붙인다.
// 열림 = 지금 고른 방식의 점검 대상(probeTargetsFor — maybeAutoReprobe 와 같은 대상) ∧ 예약 장부가 막지 않음(autoReprobeState "open").
// 판정(enrichHumanActionNeeded·enrichNextAuto)은 이 표시가 true 일 때만 '자동 재점검 경로 생존'으로 본다 — 표시 없음·판독 불가=증명 불가(사람 몫).
export function enrichAnnotateAutoReprobe(rv: any, targets: Set<string>, stateOf: (k: string) => string | null): void {
  if (!rv || typeof rv !== "object") return;
  for (const k of ["self", "economy", "precision"]) {
    const e = rv[k];
    if (!e || typeof e !== "object" || e.ok === true || !AUTO_REPROBE_REASONS.has(String(e.reason || ""))) continue;
    let st: string | null = null;
    try { st = targets.has(k) ? stateOf(k) : null; } catch { st = null; }
    e.autoReprobe = st === "open";
  }
}
function annotateAutoReprobe(ws: string | null, rv: any): void {
  try {
    if (!ws || !rv) return;
    const CLs: any = bridgeLib();
    const has = !!(CLs && typeof CLs.autoReprobeState === "function"); // 구 배포본=판독 수단 없음 → 전부 false(증명 불가)
    enrichAnnotateAutoReprobe(rv, probeTargetsFor(ws), (k) => (has ? CLs.autoReprobeState(autoReprobeKeyOf(k, CLs)) : null));
  } catch { /* 표시 실패=표시 없음(판정은 사람 몫 쪽으로) */ }
}
function maybeAutoReprobe(ws: string | null, rv: any): void {
  try {
    if (!ws || !rv || mapProbeBusy) return;
    const AUTO = new Set(["config-changed", "probe-ver-changed"]);
    const need0 = [...probeTargetsFor(ws)].filter((k) => (rv as any)[k] && !(rv as any)[k].ok && AUTO.has(String((rv as any)[k].reason || "")));
    if (!need0.length) return;
    const CLs: any = bridgeLib();
    if (!CLs || typeof CLs.claimAutoReprobe !== "function") return; // 구 배포본=자동 없음(기존 수동 경로 그대로)
    const need: string[] = [], keys: string[] = [];
    for (const k of need0) {
      const key = autoReprobeKeyOf(k, CLs);
      if (triedRecently(key)) continue;
      const c = CLs.claimAutoReprobe(key); // true=획득 / false=확정 거부(done+증명 생존·시도 상한) / null=일시(진행 중[TTL 이내]·잠금 불가)
      if (c === true) { autoReprobeTried.set(key, Date.now() + AUTO_RETRIED_TTL_MS); need.push(k); keys.push(key); }
      else if (c === false) autoReprobeTried.set(key, Date.now() + AUTO_RETRIED_TTL_MS);
      // null이면 지도에 안 넣는다 — 다음 상태 계산에서 재시도(일시 장애가 영구 억제로 굳는 것 금지)
    }
    if (!need.length) return;
    runAutoProbeDetached(ws, need, keys); // 비동기 자식(호스트 무정지) — 성공하면 다음 상태 푸시에서 자동 복귀·실패는 probe-failed로 남아 기존 경로가 안내
  } catch { /* 자동 편의 실패=기존 수동 경로 그대로(기능 저하 없음) */ }
}
// 자동 재점검 실행부(3차 blocker② ab-6): probe는 spawnSync 기반이라 확장 호스트에서 직접 돌리면
// self 20s·economy 150s·precision 120s 동안 UI 전체가 멈춘다 — 자동 경로는 배치 실행기(map-probe-batch.js)를
// '비동기 자식'으로 띄워 무정지. 수동 경로(모달 승인 후 대기)는 기존 동작 그대로 — 사용자가 명시한 대기다.
// 기록(writeMapReadinessGuarded)은 map-probe 내부(자식)에서 일어나므로 자식이 중간에 죽어도 이미 끝난
// 담당의 기록은 정직하게 남는다. 예약 확정(completeAutoReprobe)은 담당별 정산(autoProbeSettlement)이 결정.
// 자동 재점검 정산(4차 blocker①②→5차 blocker 개정 — 순수 판정): 예약 done 확정 조건은
// '기록 실존(write.ok===true)' 그리고 '자식이 실제 점검·저장한 지문(e.fp)이 예약 키와 일치'다.
// 부모가 키를 만든 뒤 자식이 설정을 다시 판독하기까지 설정이 바뀌면(B→C) 자식은 C를 점검·저장하는데,
// 지문 대조 없이 B 키를 done으로 굳히면 설정이 B로 돌아왔을 때 자동 복귀가 다시 영구 고착된다
// (실행·증명 결속 원칙을 예약 완료에도 동일 적용). 실패 '기록'도 지문 일치면 확정 — probe-failed는
// 자동 대상이 아니라 루프 없음. skipped(자식 시점 설정 없음)는 확정하지 않음 — 설정이 되돌아오면
// TTL·시도 상한 안에서 재점검. 저장 실패·크래시·킬·파손 응답=미기록 — 예약은 started로 남고 창 Set에서도
// 회수해, 이 창 포함 어느 창이든 TTL 후 시도 상한 안에서 자동 승계한다.
function autoProbeSettlement(need: string[], keys: string[], code: number | null, r: any): { complete: string[]; release: string[] } {
  const complete: string[] = [], release: string[] = [];
  need.forEach((k, idx) => {
    const e = code === 0 && r ? (r as any)[k] : null;
    const bound = !!(e && e.write && e.write.ok === true && typeof e.fp === "string" && keys[idx] === k + ":" + e.fp);
    (bound ? complete : release).push(keys[idx]);
  });
  return { complete, release };
}
function runAutoProbeDetached(ws: string | null, need: string[], keys: string[]): void {
  const releaseAll = () => { for (const key of keys) autoReprobeTried.delete(key); }; // 실행 미도달=창 Set 회수(TTL 승계를 이 창도 받는다 — 4차 blocker①)
  if (mapProbeBusy) { releaseAll(); return; }
  mapProbeBusy = true; // 수동 점검과 겹침 방지 — 자식 종료 시 해제
  let done = false;
  const finish = () => { if (!done) { done = true; mapProbeBusy = false; } };
  try {
    const CLs: any = bridgeLib();
    const runner = path.join(BRIDGE_DIR, "map-probe-batch.js");
    if (!fs.existsSync(runner)) { releaseAll(); finish(); return; } // 구 설치본=자동 없음(수동 경로 그대로 — 예약은 TTL·시도 상한이 정리)
    const payload = {
      targets: need,
      adapterHint: selfAdapterHintExt(),
      inv: need.includes("precision") ? codexInvForProbe() : null,
      prompt: tE("아무 도구도 쓰지 말고 'ready'라고만 답하라.", "Reply with only 'ready'; use no tools."),
    };
    const child = spawn(process.execPath, [runner], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
    let out = "";
    child.stdout!.on("data", (d: any) => { out += String(d); });
    const killer = setTimeout(() => { try { child.kill(); } catch { /* 무해 */ } }, 6 * 60 * 1000); // 개별 probe 타임아웃 합(≈290s)+여유 — 행 방지(예약 TTL 10분보다 짧게)
    child.on("error", () => { clearTimeout(killer); releaseAll(); finish(); });
    child.on("close", (code: number | null) => {
      clearTimeout(killer); finish();
      try {
        let r: any = null;
        if (code === 0) { try { r = JSON.parse(out); } catch { r = null; } }
        if (r && r.self && "ver" in r.self) cachedClaudeVer = r.self.ver || null; // probeSelf 계약: 실패=null 리셋
        // 담당별 정산(4차 blocker①②): 기록 남은 키만 done 확정, 미기록 키는 창 Set 회수 — 크래시·킬·저장
        // 실패가 '완료'로 굳지 않고, 예약(started)이 TTL 후 자동 승계된다(사람 클릭 불필요).
        const st = autoProbeSettlement(need, keys, code, r);
        for (const key of st.complete) {
          // 완료 '장부 기록'까지 성공해야 창 Set 유지(6차 blocker: 잠금 경합 등으로 done 기록이 실패하면
          // 장부는 started인데 Set만 남아, 설정이 떠났다 이 지문으로 복귀했을 때 이 창의 TTL 재예약이 영구 차단).
          let done9 = false;
          try { done9 = !!(CLs && CLs.completeAutoReprobe && CLs.completeAutoReprobe(key)); } catch { done9 = false; }
          if (!done9) autoReprobeTried.delete(key);
        }
        for (const key of st.release) autoReprobeTried.delete(key);
        if (code !== 0 || !r) return; // 크래시·킬·파손 응답 — 위 정산에서 회수 완료
        const notes = need.map((k) => {
          const e = r ? r[k] : null;
          if (!e) return k + ": ?";
          if (e.skipped) return k + ": " + tE("설정 없음(건너뜀)", "not configured (skipped)");
          return k + ": " + (e.ok && e.write && e.write.ok ? "OK" : String(e.detail || e.err || (e.write && e.write.reason) || tE("실패", "failed")).slice(0, 120));
        });
        vscode.window.showInformationMessage(tE("설정 변경을 감지해 준비 점검을 자동으로 다시 했어요 — ", "Config change detected — readiness was re-checked automatically: ") + notes.join(" · "));
        maybeSpawnEnrichExt(ws, "probe"); // 수동 경로와 동일한 후속(P8 발동 ⓑ — 게이트·동의는 함수 내부)
        vscode.commands.executeCommand("codexBridge.refresh");
      } catch { /* 표시 실패=다음 상태 푸시가 복귀를 보여줌 */ }
    });
    child.stdin!.end(JSON.stringify(payload));
  } catch { releaseAll(); finish(); }
}
// only: 점검할 담당 집합. 미지정=현재 선택된 담당만(사용자 실보고 2026-08-04: 정밀형을 골랐는데
// DeepSeek까지 호출돼 '잔액 부족' 실패가 뜨고 무관한 과금이 났다 — 안 쓰는 담당은 부르지 않는다).
// self는 무과금이라 항상 함께 본다(기본 담당·비교 기준).
function probeTargetsFor(ws: string | null): Set<string> {
  let mode = "self";
  try { const CLm: any = bridgeLib(); if (CLm && CLm.mapModeView && ws) mode = CLm.mapModeView(ws).mode || "self"; } catch { mode = "self"; }
  const t = new Set<string>(["self"]);
  if (mode === "economy") t.add("economy");
  else if (mode === "precision") t.add("precision");
  else if (mode === "auto") { t.add("economy"); t.add("precision"); }
  return t;
}
// 수동 '다시 점검'의 대상: 선택 담당 중 아직 준비 안 된 것만(확인 검증 [보완] — 이미 준비된 유료
// 담당까지 다시 부르면 낭비다). 전부 준비돼 있으면 사용자가 일부러 누른 재확인이므로 전체를 본다.
function pendingTargetsFor(ws: string | null): Set<string> {
  const all = probeTargetsFor(ws);
  try {
    const CLr: any = bridgeLib();
    const rv = CLr && CLr.mapReadinessView ? CLr.mapReadinessView({ precisionFpNow: precisionFpNowExt(), selfFpNow: selfFpNowExt() }) : null;
    if (!rv) return all;
    const pend = new Set([...all].filter((k) => !(rv as any)[k] || !(rv as any)[k].ok));
    return pend.size ? pend : all;
  } catch { return all; }
}
async function runMapProbeFromUi(ws: string | null, only?: Set<string>): Promise<void> {
  if (mapProbeBusy) return;
  const want = only || probeTargetsFor(ws);
  const CLx: any = bridgeLib();
  if (!CLx || !CLx.writeMapReadinessGuarded) { vscode.window.showWarningMessage(tE("브릿지 판이 낮아 준비 점검을 지원하지 않아요 — 재설치 후 다시 시도하세요.", "The deployed bridge is too old for readiness checks — reinstall and retry.")); return; }
  const goOn = await vscode.window.showWarningMessage(
    tE(`선택한 담당(${[...want].join(", ")})의 준비 상태를 실제로 점검합니다 — 고르지 않은 담당은 부르지 않아요. DeepSeek(경제형)은 소형 요청 최대 2회(과금 대상 — 형식 실패 시 교정 재요청 1회 포함), Codex(정밀형)는 계정 사용량 1회를 씁니다(키·설정이 없는 항목은 건너뜀). 진행할까요?`,
       `This checks readiness for the selected provider(s) only (${[...want].join(", ")}) — providers you did not choose are not called. DeepSeek (economy) uses up to 2 small billed requests (incl. one repair retry on format failure); Codex (precision) uses 1 run within your account usage (unconfigured providers are skipped). Proceed?`),
    { modal: true }, tE("점검 진행", "Run checks"));
  if (goOn !== tE("점검 진행", "Run checks")) return;
  mapProbeBusy = true;
  try {
    // 실행부는 vscode 무관 계층(bridge/map-probe.js — 설치본 사본)에 위임(구현검증 2차 blocker④: 테스트가
    // 같은 실행기를 가짜 CODEX_BIN·가짜 claude·스텁 API로 끝까지 실행). 확장은 주입(inv·힌트·Electron env)과
    // 캐시·알림만 담당.
    let MP: any = null;
    try { MP = require(path.join(BRIDGE_DIR, "map-probe.js")); } catch { MP = null; }
    if (!MP) { vscode.window.showWarningMessage(tE("설치본에 준비 점검 실행기(map-probe.js)가 없어요 — 재설치 후 다시 시도하세요.", "The deployed bridge lacks the probe runner (map-probe.js) — reinstall and retry.")); return; }
    const notes: string[] = [];
    const wNote = (w: any) => w.reason === "fp-mismatch" ? tE("설정이 점검 중 바뀜 — 재점검 필요", "config changed during check — re-check") : w.reason === "stale-loser" ? tE("더 최신 점검 결과가 이미 저장돼 있어 이 결과는 반영 안 함", "a newer check result is already stored — this one was not applied") : tE("저장 실패(잠금/쓰기: " + (w.reason || "?") + ") — 잠시 후 재시도", "save failed (lock/write: " + (w.reason || "?") + ") — retry shortly"); // 1차 [보완]: 실패 사유 분리 / 5차 [보완]: stale-loser는 장애가 아니라 정상 폐기
    // self — 무과금. 버전 캐시는 '실패 포함' 그대로 반영(2차 blocker②: 실패 후 이전 캐시가 살아 있으면 옛 성공이 '준비됨'으로 잔존).
    if (want.has("self")) try {
      const rs = MP.probeSelf({ adapterHint: selfAdapterHintExt() });
      cachedClaudeVer = rs.ver; // null이면 null로 리셋 — view 재대조(selfFpNow)도 즉시 미준비로 뒤집힘
      const detS = rs.rec.detail === "adapter-missing" ? tE("보강 어댑터 파일을 찾지 못했어요 — 설치가 온전하지 않을 수 있어요(재설치 후 다시 점검)", "the enrichment adapter file was not found — the install may be incomplete (reinstall, then re-check)") : rs.rec.detail;
      notes.push("self: " + (rs.write.ok ? (rs.rec.ok ? "OK" : detS) : wNote(rs.write)));
    } catch (e: any) { notes.push("self: " + String(e && e.message)); }
    // economy — 과금 최대 2회. Electron→node 전환 env 필수(2차 blocker③ — 실행기는 stdout capability-ok까지 검사).
    if (want.has("economy")) try {
      const re = MP.probeEconomy({ nodeBin: process.execPath, bridgeDir: BRIDGE_DIR, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
      if (re.skipped) notes.push(tE("economy: 설정 없음(키 미등록 — 건너뜀)", "economy: not configured (no key — skipped)"));
      else notes.push("economy: " + (re.rec.ok && re.write.ok ? "OK" : re.write.ok ? "실패(" + re.rec.detail + ")" : wNote(re.write)));
    } catch (e: any) { notes.push("economy: " + String(e && e.message)); }
    // precision — 계정 사용량 1회: 실제 정찰과 동일 조립(공용 빌더는 실행기 내부)·.js 해석이면 Electron→node.
    if (want.has("precision")) try {
      const inv = codexInvForProbe();
      const rp = MP.probePrecision({ inv, prompt: tE("아무 도구도 쓰지 말고 'ready'라고만 답하라.", "Reply with only 'ready'; use no tools."), env: inv.electronNode ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env });
      notes.push("precision: " + (rp.rec.ok && rp.write.ok ? "OK" : rp.write.ok ? "실패(" + rp.rec.detail + ")" : wNote(rp.write)));
    } catch (e: any) { notes.push("precision: " + String(e && e.message)); }
    vscode.window.showInformationMessage(tE("준비 점검 결과 — ", "Readiness check — ") + notes.join(" · "));
  } finally { mapProbeBusy = false; }
  maybeSpawnEnrichExt(ws, "probe"); // P8 발동 ⓑ — 준비 점검 직후(readiness 성립 순간·게이트·동의는 함수 내부)
}
async function setScoutArmFromUi(ws: string | null, arm: "self" | "deepseek" | "codex", slotLang?: Lang): Promise<void> {
  if (!ws) { vscode.window.showWarningMessage(tE("폴더가 열려 있지 않아 설정할 수 없어요.", "No folder is open, so this cannot be set.")); return; }
  const lang: Lang = slotLang || loadLangExt();
  if (arm === "deepseek" && !readDeepseekView().hasKey) {
    // 1차 blocker④: 저장 '전' 모달 확인(계속/취소) — 저장 성공을 선행 확정하는 문구 금지(잠금 실패면 미저장).
    const koM = "DeepSeek 키가 아직 없어요. 지금 저장하면 선호만 기록되고, 키를 등록(⚙️ 고급설정)하기 전까지는 " + scoutNameExt(ws, "defaultText", "ko") + "이 맡아요."; // 모드 기본 담당(문구 감사 2026-09-21 — 'Claude 로 동작' 단정 제거)
    const enM = "No DeepSeek key yet. Saving now records the preference only — " + scoutNameExt(ws, "defaultText", "en") + " runs until you register a key (⚙️ Advanced).";
    const goOn = await vscode.window.showWarningMessage(
      lang === "en" ? enM : koM, // 2차 blocker②: 모달도 저장 슬롯(lang) 기준 — 전역 tE와 갈리는 창 제거
      { modal: true },
      lang === "en" ? "Save anyway" : "그래도 저장");
    if (!goOn) return;
  }
  const prevArm = (() => { try { return scoutArmViewExt(ws, lang).raw; } catch { return null; } })(); // 저장 전 명시 선택(연결 점검은 '새로 고를 때'만)
  const pr = await patchContractRetryExt(ws, lang, { scoutArm: arm });
  if (!pr.ok) { void offerLockRecoveryExt(pr, () => { void setScoutArmFromUi(ws, arm, lang); }); return; }
  vscode.commands.executeCommand("codexBridge.refresh"); // 저장 성공 후 즉시 재렌더(1차 [보완] — 복구 재시도 경유 포함)
  // [2026-10-18 사용자 결정 '고를 때로 옮기기'] DeepSeek 을 새로 고른 순간, 키가 있으면 연결 점검 1회(이미 DeepSeek 이었으면 다시 보내지 않음).
  if (arm === "deepseek" && prevArm !== "deepseek" && readDeepseekView().hasKey) await runDeepseekConnectionCheck();
}

// [2026-10-18 사용자 결정 '고를 때로 옮기기'] DeepSeek 연결 점검 — 배포된 브릿지의 ping 을 실제 실행(전송 1회 · 키 원문은 헤더로만 ·
// PRIVACY 전송 지점). 종전엔 3트랙을 켤 때 담당 선택과 무관하게 돌았다 — 3트랙 초기(2026-07-09 5ed5321)의 'DeepSeek 비교 정찰
// (두 번째 정찰자)' 개념의 흔적이었고, 지금은 탐색 담당에서 DeepSeek 을 고를 때만 부른다. 의미 보강의 DeepSeek 은 고를 때 별도 준비
// 점검(runMapProbeFromUi)이 돈다. 결과는 사실대로 알림 — 성공/실패/실행 불가(선택 저장은 되돌리지 않음).
function runDeepseekConnectionCheck(): Promise<"ok" | "failed" | "no-node" | "error"> {
  return new Promise((done) => {
    let settled = false;
    void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: tE("DeepSeek 연결 점검 중…", "Checking DeepSeek connection…") }, () => new Promise<void>((resolve) => {
      const fin = (r: "ok" | "failed" | "no-node" | "error", show: () => void) => { if (settled) return; settled = true; try { show(); } catch { /* 알림 실패=결과 무영향 */ } resolve(); done(r); };
      const keptKo = " 키는 등록돼 있고 선택은 저장됐어요 — 첫 DeepSeek 정찰 때 실제로 확인됩니다.", keptEn = " The key is registered and the choice is saved — the first DeepSeek scout run will exercise it.";
      try {
        const tok = hookSetup.resolveNodeToken(nodeTokenCandidates());
        if (!tok) { fin("no-node", () => vscode.window.showWarningMessage(tE("연결 점검을 실행할 node를 찾지 못했어요." + keptKo, "Couldn't find node to run the check." + keptEn))); return; }
        const p = spawn(tok.token + " " + JSON.stringify(path.join(BRIDGE_DIR, "deepseek-bridge.js").replace(/\\/g, "/")) + " ping", { shell: true, timeout: 45000 });
        let out = "", err = "";
        p.stdout?.on("data", (d) => { out += d; });
        p.stderr?.on("data", (d) => { err += d; });
        p.on("close", (code) => {
          if (code === 0 && /^ok/m.test(out)) fin("ok", () => vscode.window.showInformationMessage(tE("DeepSeek 연결이 확인됐어요 — 탐색 담당 DeepSeek 이 정상 동작합니다.", "DeepSeek connection verified — the DeepSeek scout is ready.")));
          else fin("failed", () => vscode.window.showWarningMessage(tE("키는 등록돼 있지만 DeepSeek 연결 점검에 실패했어요(" + (err || out || "응답 없음").trim().slice(0, 120) + "). 이대로면 DeepSeek 정찰이 실패할 수 있어요 — 키/네트워크를 확인하거나(⚙️ 고급설정) 다른 탐색 담당을 고르세요.", "The key is registered but the DeepSeek connection check failed (" + (err || out || "no response").trim().slice(0, 120) + "). DeepSeek scout runs may fail as is — check the key/network (⚙️ Advanced) or pick another scout.")));
        });
        p.on("error", () => fin("error", () => vscode.window.showWarningMessage(tE("연결 점검 실행 실패." + keptKo, "Failed to run the check." + keptEn))));
      } catch { fin("error", () => vscode.window.showWarningMessage(tE("연결 점검 실행 실패." + keptKo, "Failed to run the check." + keptEn))); } // 실행 직후 예외도 결과 알림 한 번(1회차 검증 blocker)
    }));
  });
}

async function setScoutTargetFromUi(ws: string | null, repo: string, slotLang?: Lang): Promise<void> {
  if (!ws) { vscode.window.showWarningMessage(tE("폴더가 열려 있지 않아 설정할 수 없어요.", "No folder is open, so this cannot be set.")); return; }
  try {
    const abs = path.resolve(String(repo || "").trim());
    if (!path.isAbsolute(abs) || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      vscode.window.showWarningMessage(tE("정찰 대상 폴더를 찾을 수 없어요: " + abs, "Scout target folder not found: " + abs)); return;
    }
    const lang: Lang = slotLang || loadLangExt(); // 호출측 렌더 슬롯 우선(저장 도중 언어 전환 경계에서 3트랙과 scoutRepo가 다른 슬롯에 갈리는 것 방지 — Codex 반례)
    // [P-9 2차 지적 1] 잠금 없는 keep-병합(손상 시 {} 축소 덮어쓰기 포함)을 exact patch 경유로 교체 —
    // 자동 전환(훅)·대시보드와 같은 계약 잠금·fail-closed에 참여(작성자 일부만 잠그면 lost-update 미방지).
    const pr = await patchContractRetryExt(ws, lang, { scoutRepo: abs });
    if (!pr.ok) {
      void offerLockRecoveryExt(pr, () => { void setScoutTargetFromUi(ws, repo, lang); }); return;
    }
    mapLedgerBump++;
    let otherNote = "";
    try {
      const other: Lang = lang === "ko" ? "en" : "ko";
      let ov = ""; // 반대 슬롯 파일이 없어도 '미설정'으로 취급해 고지(파일 부재=고지 생략이던 구멍 — Codex 반례: 신규 사용자가 가장 알아야 함)
      try { const oo = JSON.parse(fs.readFileSync(contractFileFor(ws, other), "utf8")); ov = typeof oo?.scoutRepo === "string" ? oo.scoutRepo.trim() : ""; } catch { /* 미설정 */ }
      if (ov && normWs(ov) !== normWs(abs)) otherNote = tE(" (ⓘ " + other + " 언어 모드에는 다른 명시값이 있어 그대로 유지: " + ov + ")", " (ⓘ the " + other + "-language mode keeps its own explicit value: " + ov + ")"); // 미설정이면 상속 — 본문 고지가 담당(모순 문구 제거, Codex 반례)
    } catch { /* 고지 실패 무해 */ }
    vscode.window.showInformationMessage(tE("정찰 대상을 지정했어요: " + abs + " — 다음 지도·일지·확인신호부터 이 레포 기준으로 쌓입니다. 기존 일지는 이 폴더 서랍에 보존됩니다(관찰 일지 카드의 안내 참조). ⓘ 다른 언어 모드는 별도 지정이 없으면 이 값을 상속합니다." + otherNote, "Scout target set: " + abs + " — maps, journal and confirms accrue for this repo from now on. The existing journal stays preserved in this folder's drawer (see the note on the journal card). ⓘ The other language mode inherits this value unless it sets its own." + otherNote));
  } catch (e) {
    vscode.window.showErrorMessage(tE("정찰 대상 설정 실패: ", "Failed to set scout target: ") + String((e as Error)?.message || e));
  }
}

// [모드별 검증 스위치 분리 2026-07-15] 계약 저장은 '모드별 exact patch'만 — 정규화된 전체 객체(Contract) 재직렬화 금지.
// 이유: loadContract 결과에는 실효 fallback(codexVerifyMode←verifyMode, codexVerifier←codex)이 실려 있어 통째로 쓰면
// CL-C 저장·모드 전환만으로 C-C 필드가 원시값으로 물질화돼 '명시적 C-C 저장에서만 독립' 계약이 깨진다(설계검증 3차 반례).
// 옛 saveContract(전체 병합 기록)는 이 이유로 제거·봉인(P-1 saveLinks export 제거와 동일 전례).
// 손상 파일은 기록 거부(fail-closed — P-1·P-8 1단 patchContractFields와 동일 규약), 부재(ENOENT)만 신설.
// ws=null(폴더 없는 창)은 레거시 CONTRACT_FILE에 patch(무폴더 회귀 방지 — 설계검증 3차 지적 2).
// [P-9 본체] 계약 파일별 잠금 — 브릿지 withFileLockStrict와 동형 프로토콜(<계약파일>.lock · wx 생성 ·
// 죽은 보유자=실패[수동 삭제 유도] · 보유 중 재시도 15ms×40). 훅(patchContractFields)이 새 계약 작성자가
// 되면서 무잠금 RMW의 lost-update가 실위험 — 양쪽이 같은 잠금 파일을 쓸 때만 의미가 있다(동형 규약).
function withContractLockExt<T>(lockPath: string, fn: () => T): T | false {
  const token = process.pid + "-" + Math.random().toString(36).slice(2, 8);
  let locked = false;
  for (let i = 0; i < 40 && !locked; i++) {
    try { fs.writeFileSync(lockPath, token, { flag: "wx" }); locked = true; }
    catch {
      // 사망 확정은 ESRCH만(4차 지적 3) — EPERM 등은 보유 중일 수 있으니 재시도로 처리(브릿지와 동형)
      try { const pid = parseInt(String(fs.readFileSync(lockPath, "utf8")).split("-")[0], 10); if (pid) { try { process.kill(pid, 0); } catch (ke: any) { if (ke && ke.code === "ESRCH") return false; } } } catch { /* 판독 불가 — 재시도 */ }
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15); } catch { /* 즉시 재시도 */ }
    }
  }
  if (!locked) return false;
  try { return fn(); }
  finally { try { if (fs.readFileSync(lockPath, "utf8") === token) fs.unlinkSync(lockPath); } catch { /* 무해 */ } }
}
// P-12 2b: 웹뷰 예산 입력 파싱 — 0 이상 정수 문자열=그 수(0=명시 무제한·C-C 상속 차단), 그 외(빈값 포함)=
// undefined(JSON 직렬화에서 키 탈락=비물질화 — C-C는 상속 복원, CL-C는 무제한).
function parseBudgetInput(v: unknown): number | undefined {
  const s = typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
  if (!/^\d+$/.test(s)) return undefined;
  const n = parseInt(s, 10);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}
// P-8 2단(v10): 계약 저장은 브릿지 단일 관문 updateContractPatch로 위임(전 작성자 통일 — 확장·훅·CLI·스크립트가
// 같은 코드 1곳). 확장은 tries:1(관문 내부 동기 대기 없음)+아래 patchContractRetryExt의 '비동기' 재시도로
// 호스트 블록 금지(v10). 구런타임(관문 없음)만 종전 로컬 잠금 폴백.
type ContractPatchRes = { ok: boolean; state?: string; lockPath?: string; error?: string };
// 하네스 표현 계층(공용) — 승인 모달과 '내용 보기'(열람) 모달이 같은 본문을 쓴다(두 화면이 다른 내용을
// 보여주는 분기 금지). 축별 고정 해설(프로젝트 무관)+항목 ID+선택 '쉬운 예시'(<axis>Ex — 표시 전용).
function envelopeDetailText(evv: any, en9: boolean): string {
  const axKo: Record<string, string> = { supportedEnv: "① 지원 환경 — 이 도구가 '정상 사용'으로 약속하는 상황들", alwaysBlocker: "② 절대 안 되는 일 — 지원 상황 안에서 하나라도 어기면 무조건 공사 중단(blocker)", outOfScope: "③ 신경 안 씀 — 이런 상황을 전제로 한 지적은 공사 중단이 아니라 메모로 분류" };
  const axEn: Record<string, string> = { supportedEnv: "① Supported use — situations this tool promises to work in", alwaysBlocker: "② Never allowed — any breach within supported use stops the work (blocker)", outOfScope: "③ Not defended — findings assuming these become notes, not stops" };
  const axNoteKo: Record<string, string> = { supportedEnv: "(검증은 이 세계 안의 문제를 잡는 데 집중합니다)", alwaysBlocker: "(늦게 발견돼도, 드물어도 — 여기 걸리면 반드시 고칩니다)", outOfScope: "(승인은 '이런 상황까지는 방어하지 않아도 된다'는 사용자 결정입니다)" };
  const axNoteEn: Record<string, string> = { supportedEnv: "(verification focuses on problems inside this world)", alwaysBlocker: "(however rare or late-found — these always get fixed)", outOfScope: "(approving means: we accept not defending these)" };
  const pre9: Record<string, string> = { supportedEnv: "sup", alwaysBlocker: "ab", outOfScope: "oos" };
  const lines9: string[] = [];
  for (const ax of ["supportedEnv", "alwaysBlocker", "outOfScope"]) {
    lines9.push(en9 ? axEn[ax] : axKo[ax]);
    lines9.push(en9 ? axNoteEn[ax] : axNoteKo[ax]);
    const arr9: string[] = (en9 && evv.dataEn && evv.dataEn[ax]) ? evv.dataEn[ax] : evv.data[ax];
    const exArr9: string[] | null = evv.dataEx && evv.dataEx[ax] ? evv.dataEx[ax] : null;
    arr9.forEach((x: string, i9: number) => {
      lines9.push("  " + pre9[ax] + "-" + (i9 + 1) + ". " + x);
      if (exArr9 && exArr9[i9]) lines9.push("      ↳ " + (en9 ? "e.g." : "예:") + " " + exArr9[i9]);
    });
    lines9.push("");
  }
  return lines9.join(String.fromCharCode(10));
}
// 거버넌스 증분 1(2차 배치 정정 — 구현검증 1차 blocker①②): 검증 경계는 정찰(3트랙)이 아니라 '검증' 계층이다 —
// MAP 카드가 아닌 최상위 뷰 필드로 항상 계산(2트랙 기본 프로젝트에서도 승인 가능). lang=렌더 슬롯 결속(도장도 그 슬롯 계약에).
function readEnvelopeView(ws: string | null): { label: string; btn: string | null; btn2: string | null; btn3?: string; act?: string; driftTarget?: string; repo: string; tone: string; lang: Lang; proposal?: string; candsView?: string; gen?: string; gen0?: boolean; axes?: Record<string, string[]>; wsKey?: string; cands?: Array<{ id: string; kind: string; n: number; title: string; status: string; gen: string; wsKey: string; ts: string; why?: string; op?: string; explain?: { happened: string; ifAdopted: string; ifNot: string; recommend: string } | null }> } | null {
  if (!ws) return null;
  try {
    const CL9: any = require(path.join(BRIDGE_DIR, "contract-lib.js"));
    if (typeof CL9.readVerifyEnvelope !== "function") return null; // 구 런타임 — 표시 없음
    const slot: Lang = loadLangExt();
    const repo9 = scoutTargetFor(ws).repo;
    const evv = CL9.readVerifyEnvelope(repo9);
    let hash9: string | null = null;
    try { hash9 = (CL9.loadContract(ws, slot) || {}).envelopeHash || null; } catch { hash9 = null; }
    // [후보 목록 계산 — 2026-08-21 사용자 실보고로 헬퍼화] 초안 대기 분기에서도 같은 목록을 열람용으로
    // 동봉해야 "채택 하나 눌렀더니 14개가 사라짐" 혼란이 없다(초안=한 번에 하나·나머지는 대기 표시).
    let envSignals9: Array<{ kind: string; n: number; title: string }> = []; // [재편 B §3-1b] 참고 신호(합성) — 후보와 분리 전달
    // [RULE-SUPPLY 묶음 1] genOv=0세대(GEN0) 산출 — 동결 대신 0세대 축으로 계산·결속(승인 세대가 있으면 인자 없이 종전 그대로).
    const candsFor9 = (genOv?: string): Array<{ id: string; kind: string; n: number; title: string; status: string; gen: string; wsKey: string; ts: string; why: string; axis?: string; origin?: string; quoteSource?: string }> | undefined => {
      try { // §7 증분 3 — 소진 보고와 같은 집계(codex-bridge 설치본) 공유. 버튼=기록만(작업 발동 금지 계약)
        const CB9: any = require(path.join(BRIDGE_DIR, "codex-bridge.js"));
        // [기억 권위 A-3] 조정 트리거 ②대시보드 로드 — 해소 blocker 계보→후보 멱등 스캔(중단 복구)
        const genC9: string | null = genOv || hash9 || null;
        try { if (typeof (CL9 as any).reconcileMemoryCandidates === "function" && !bridgeWriteGuard().stale) (CL9 as any).reconcileMemoryCandidates(ws, repo9, genC9); } catch { /* best-effort */ }
        if (typeof CB9.computeEnvelopeCandidatesFor !== "function") return undefined;
        // [검증 1회차 blocker③] 산출 세대=브릿지 단일 규칙(candidatesGenOptsFor — 0세대=GEN0 · 첫 승인 직후·검증 이력 없는 빈 코어 승인=현 승인 지문 · 그 외 종전 동결)
        const opts9 = typeof CB9.candidatesGenOptsFor === "function" ? CB9.candidatesGenOptsFor(ws) : (genOv ? { gen0: true } : undefined);
        const cc9 = opts9 ? CB9.computeEnvelopeCandidatesFor(ws, opts9) : CB9.computeEnvelopeCandidatesFor(ws);
        // 증분 3 재검증 blocker: 산출 세대≠현 승인 해시면 미표시(승인 전이 직후 오귀속 창 차단)
        if ((cc9.gen || null) !== (genC9 || null)) return undefined;
        try { envSignals9 = (cc9.signals || []).map((s: any) => ({ kind: String(s.kind || ""), n: Number(s.n) || 1, title: String((s.titles && s.titles[0]) || "") })); } catch { envSignals9 = []; }
        const lat9 = typeof CL9.readEnvelopeCandidates === "function" ? CL9.readEnvelopeCandidates(ws).latest : new Map();
        // [기억 권위 A-5] 절단 없이 전량 전달(화면 절단은 표시 제한일 뿐)
        const out9 = (cc9.live || []).map((c: any) => ({ id: c.candidateId, kind: c.kind, n: c.n, title: (c.titles && c.titles[0]) || "", status: (lat9.get(c.candidateId + "@" + String(genC9 || "")) || {}).status || "", gen: cc9.gen || "", wsKey: typeof CL9.wsKeyFor === "function" ? String(CL9.wsKeyFor(ws)) : "", ts: String(c.ts || ""), why: String(c.why || ""), axis: String(c.axis || ""), ...(c.fromResult ? { fromResult: true } : {}), ...(c.emph && c.emph.n ? { emph: { n: Number(c.emph.n) || 0, last: String(c.emph.last || "") } } : {}), ...(c.ruleFmt ? { ruleFmt: true, fmt: String(c.fmt || ""), quote: String(c.quote || ""), bounds: String(c.bounds || ""), ...(c.redraftOf ? { redraftOf: String(c.redraftOf) } : {}), ...(c.ruleBroken ? { ruleBroken: true } : {}) } : {}), origin: String(c.origin || ""), quoteSource: String(c.quoteSource || ""), op: String(c.operation || ""), explain: c.explain && typeof c.explain === "object" ? { happened: String(c.explain.happened || ""), ifAdopted: String(c.explain.ifAdopted || ""), ifNot: String(c.explain.ifNot || ""), recommend: String(c.explain.recommend || "") } : null })); // wsKey=원본 프로젝트 내구 키(재재검증 ab-1)·why=user-constraint 상신 근거(§1 보조 줄)·op/explain=정리 제안(curator) 작업 종류·상황 설명 4칸
        return out9.length ? out9 : undefined;
      } catch { return undefined; }
    };
    // [RULE-SUPPLY 묶음 1 §2-3 2] 0세대(수칙서 파일·승인 지문 모두 없음) — 아래 조기 반환(카드 없음) 전에 ①중단된 전이 ②첫 수칙서 초안 승인 대기
    // ③0세대 후보 순으로 확인한다. 셋 다 없으면 종전처럼 카드 없음. 판독 실패=카드 없음(부가 표시 — 검증 흐름과 무관).
    if ((!evv || evv.st === "absent") && !hash9) {
      let g0: any = null;
      try { g0 = typeof CL9.envelopeGenFor === "function" ? CL9.envelopeGenFor(ws, repo9) : null; } catch { g0 = null; }
      if (!g0 || !g0.virtual || !g0.gen) return null;
      const wsKey0 = (() => { try { return typeof CL9.wsKeyFor === "function" ? String(CL9.wsKeyFor(ws)) : ""; } catch { return ""; } })();
      try {
        if (typeof CL9.envelopeTransState === "function" && CL9.envelopeTransState(ws) === "recover-needed")
          return { label: tE("첫 수칙서 승인이 중간에 멈춘 흔적이 있어요 — '전이 복구'를 누르면 승인한 내용으로 마무리됩니다(그 전까지 새 검증 시작이 막혀요)", "The first-rulebook approval was interrupted — press 'Recover' to finish it with the approved content (new verifications are blocked until then)"), btn: tE("전이 복구", "Recover"), btn2: null, repo: repo9, tone: "warn", lang: slot, proposal: "recover", gen0: true };
        const pr0 = typeof CL9.readEnvelopeProposal === "function" ? CL9.readEnvelopeProposal(ws, repo9) : null;
        if (pr0 && pr0.st === "ok") {
          const cp0 = candsFor9(String(g0.gen));
          return { label: tE("🔔 첫 수칙서 초안이 승인을 기다려요 — '초안 확인·승인'을 누르면 담길 내용이 보이고, 승인하면 수칙서가 만들어져 다음 검증부터 적용돼요(그 전까지 아무것도 바뀌지 않아요)", "🔔 The first rulebook draft awaits approval — press 'Review & approve' to see what it holds; approving creates the rulebook and it applies from the next verification (nothing changes before that)"), btn: tE("초안 확인·승인", "Review & approve draft"), btn2: tE("초안 보기", "View draft"), btn3: tE("초안 폐기(아무것도 안 바뀜)", "Discard draft (nothing changes)"), repo: repo9, tone: "warn", lang: slot, proposal: "pending", candsView: "pending-draft", gen0: true, ...(cp0 ? { cands: cp0 } : {}) };
        }
        if (pr0 && pr0.st === "corrupt")
          return { label: tE("첫 수칙서 초안 파일이 손상돼 승인 화면에 올릴 수 없어요 — 초안을 다시 만들어 달라고 요청하세요", "The first rulebook draft file is corrupt and cannot be shown for approval — ask for it to be recreated"), btn: null, btn2: null, repo: repo9, tone: "warn", lang: slot, proposal: "corrupt", gen0: true };
      } catch { /* 초안 표시는 부가 — 아래 후보 카드로 */ }
      const c0 = candsFor9(String(g0.gen));
      if (!c0) return null;
      return { label: tE("아직 수칙서가 없어요 — 아래 제안 중 앞으로도 계속 지킬 기준을 승인하면 첫 수칙서가 만들어지고 다음 검증부터 적용돼요", "No rulebook yet — approve the proposals below that should keep applying; the first rulebook is created and applies from the next verification"), btn: null, btn2: null, repo: repo9, tone: "info", lang: slot, gen: String(g0.gen), gen0: true, wsKey: wsKey0, cands: c0 };
    }
    // [경계 통일 · 검증 2회차 blocker④] 승인 지문이 있는데 파일이 없거나 깨졌으면 그것도 "승인 없이 바뀐 상태" — 같은 카드·같은 버튼
    // (복구=승인본 사본으로 되살림). 승인 지문도 없고 파일도 없으면 도입 전=카드 없음(무변화).
    if (!evv || evv.st === "absent") { if (!hash9) return null; return { label: tE("승인된 수칙 파일이 사라졌어요 — 검증이 시작되지 않아요. '승인 없이 바뀐 내용 보기'에서 마지막 승인 목록으로 복구하세요", "The approved rules file is missing — verification will not start. Use 'View unapproved changes' to restore the last approved list"), btn: tE("승인 없이 바뀐 내용 보기", "View unapproved changes"), act: "envelopeDriftShow", driftTarget: "core", btn2: null, repo: repo9, tone: "warn", lang: slot }; }
    if (evv.st === "corrupt") { if (hash9) return { label: tE("수칙 파일이 깨져 있어 검증이 시작되지 않아요 — '승인 없이 바뀐 내용 보기'에서 마지막 승인 목록으로 복구하세요", "The rules file is unreadable — verification will not start. Use 'View unapproved changes' to restore the last approved list"), btn: tE("승인 없이 바뀐 내용 보기", "View unapproved changes"), act: "envelopeDriftShow", driftTarget: "core", btn2: null, repo: repo9, tone: "warn", lang: slot }; return { label: tE("수칙서 파일이 깨져 있어 적용을 멈췄어요(verify-envelope.json 판독 불가 — 검증엔 주입 안 됨)", "The rulebook file is unreadable — not applied (verify-envelope.json is not injected)"), btn: null, btn2: null, repo: repo9, tone: "warn", lang: slot }; }
    // [자기치유 2026-08-22] 슬롯별 승인 지문 비대칭 정렬: 이 슬롯이 미승인인데 '반대 슬롯' 지문이 현행 파일
    // 전문과 일치하면 같은 문서에 이미 찍힌 도장의 표기 누락 — 양 슬롯 동기(새 권위 부여 아님·지문 불일치면 무동작).
    if (!hash9 && evv.st === "ok") {
      try {
        const other9: Lang = slot === "ko" ? "en" : "ko";
        const oh9 = (CL9.loadContract(ws, other9) || {}).envelopeHash || null;
        if (oh9 && oh9 === evv.sha1 && typeof CL9.setEnvelopeHashAllSlots === "function" && !bridgeWriteGuard().stale && CL9.setEnvelopeHashAllSlots(ws, oh9) === 2) hash9 = oh9; // 2슬롯 성공만 치유 확정(부분=현 슬롯 미기록인데 화면만 적용 표시되는 오표시 금지 — f-71d4c2a8)
      } catch { /* 치유 실패=종전 표시(승인 대기) */ }
    }
    // §7 증분 2: 개정 초안(제안본) 대기 — 원본·주입은 무변이지만 대시보드만 봐도 알 수 있게 강조(사용자 요구 2026-07-24).
    // 중단된 전이(WAL)는 기동 복구가 수렴시키지만, 잔존하면 최우선 표시(경계 없는 검증 시작이 차단된 상태).
    try {
      if (typeof CL9.envelopeTransState === "function" && CL9.envelopeTransState(ws) === "recover-needed")
        return { label: tE("수칙서 승인 전이가 중단된 흔적이 있어요 — '전이 복구'를 누르면 승인 순간의 내용으로 마무리됩니다(그 전까지 새 검증 시작이 차단돼요)", "An interrupted rulebook approval transition exists — press 'Recover' to complete it with the stamped content (new verifications are blocked until then)"), btn: tE("전이 복구", "Recover"), btn2: null, repo: repo9, tone: "warn", lang: slot, proposal: "recover" };
      if (typeof CL9.readEnvelopeProposal === "function") {
        const pr9 = CL9.readEnvelopeProposal(ws, repo9);
        if (pr9 && pr9.st === "ok") {
          const cp9 = candsFor9(); // 초안 대기 중에도 남은 후보 열람(2026-08-21 실보고 — 사라진 게 아님을 표시)
          return { label: tE("🔔 개정 초안이 승인을 기다려요 — 기존 항목은 그대로 있고, 표시하신 올림·빼기만 반영됩니다. 다음 할 일: '초안 확인·승인'을 누르면 바뀌는 것 요약(유지/올림/빼기)이 보이고, 도장 1번으로 적용돼요(그 전까지 수칙서 무변)", "🔔 A revision draft awaits approval — existing items stay; only your marked adds/removals apply. Next: press 'Review & approve' to see the at-a-glance change summary (kept/added/removed), then one stamp applies it (nothing changes before that)") + (pr9.note ? tE(" (메모: ", " (note: ") + pr9.note + ")" : ""), btn: tE("초안 확인·승인", "Review & approve draft"), btn2: tE("초안 보기", "View draft"), btn3: tE("초안 폐기(수칙서 무변)", "Discard draft (rulebook unchanged)"), repo: repo9, tone: "warn", lang: slot, proposal: "pending", candsView: "pending-draft", ...(cp9 ? { cands: cp9 } : {}) }; // btn3=폐기(2026-08-21 실보고) · [4c UX] '다음 할 일'+유지 보장 문구(교체 오해 봉합 — 사용자 실보고 2026-08-25)
        }
        if (pr9 && pr9.st === "corrupt")
          return { label: tE("수칙서 개정 초안 파일이 손상돼 승인 화면에 올릴 수 없어요 — 초안을 다시 작성해 달라고 요청하세요(적용 중인 수칙서는 무사)", "The rulebook draft file is corrupt and cannot be shown for approval — ask for the draft to be rewritten (the active rulebook is intact)"), btn: null, btn2: null, repo: repo9, tone: "warn", lang: slot, proposal: "corrupt" };
      }
    } catch { /* 초안 표시는 부가 — 실패해도 기존 카드 흐름 유지 */ }
    const n9 = [evv.data.supportedEnv.length, evv.data.alwaysBlocker.length, evv.data.outOfScope.length];
    // 2차 blocker①: 절삭 사실은 승인 '전' 상태에서도 숨기지 않는다 — 잘린 내용을 못 본 채 원본 지문을 승인하는 경로 차단(핸들러가 승인 거부).
    const cutNote9 = evv.truncated === true ? tE(" ⚠ 일부 항목이 상한(축 12·항목 200자)을 넘어 잘립니다 — 파일을 줄이기 전에는 승인할 수 없어요.", " ⚠ Some items exceed the caps (12/axis · 200 chars) — approval is blocked until the file is trimmed.") : "";
    if (!hash9) return { label: tE(`승인 대기 — 지원 ${n9[0]}·절대 ${n9[1]}·범위밖 ${n9[2]}항목. 내용을 확인하고 승인하면 다음 검증부터 판정 경계로 적용돼요`, `Awaiting approval — ${n9[0]}/${n9[1]}/${n9[2]} items. Review and approve to apply from the next verification`) + cutNote9, btn: tE("내용 확인·승인", "Review & approve"), btn2: tE("내용 보기", "View details"), repo: repo9, tone: cutNote9 ? "warn" : "info", lang: slot };
    // [경계 통일 2026-08-29] 승인 없이 바뀐 파일=검증 시작 안 함(1층·2층 동일). 버튼 하나 → 창에서 차이를 본 뒤 승인/복구.
    if (hash9 !== evv.sha1) return { label: tE("승인 없이 수칙 파일이 바뀌어 검증이 시작되지 않아요 — 바뀐 내용을 확인한 뒤 승인하거나 마지막 승인 목록으로 복구하세요", "The rules file changed without approval — verification will not start. Review the change, then approve it or restore the last approved list") + cutNote9, btn: tE("승인 없이 바뀐 내용 보기", "View unapproved changes"), act: "envelopeDriftShow", driftTarget: "core", btn2: tE("내용 보기", "View details"), repo: repo9, tone: "warn", lang: slot };
    if (evv.truncated === true) return { label: tE("적용 중 — 단 일부 항목이 상한(축 12·항목 200자) 초과로 절삭돼 초과분은 주입에서 빠져요. 파일을 줄여 재승인 권장", "Active — but some items exceeded the caps (12/axis · 200 chars) and were truncated; trim the file and re-approve"), btn: null, btn2: tE("내용 보기", "View details"), repo: repo9, tone: "warn", lang: slot };
    // 증분 3(§4 대시보드 최소): 이번 캠페인 심사 통계 1줄 — 장부 집계(구 런타임=생략·계산 실패=생략)
    let adm9 = "";
    try {
      // 1차 [주의]② 반영: '이번 캠페인+현재 승인 세대(hash9)'로 한정 — 이전 캠페인·구세대 기록 혼합으로
      // 수치가 부풀어 경계·상한 효과를 오판하는 경로 차단(freeze 세대가 아니라 승인 도장 세대 기준).
      if (typeof CL9.readFindingsLedger === "function" && typeof CL9.campaignFileFor === "function") {
        let camp9 = "no-campaign";
        try { const co9 = JSON.parse(fs.readFileSync(CL9.campaignFileFor(ws), "utf8")); if (co9 && (co9.campaignId || co9.startedAt)) camp9 = String(co9.campaignId || co9.startedAt); } catch { /* 미예약 */ }
        const all9: any[] = CL9.readFindingsLedger(ws);
        const rows9 = all9.filter((r: any) => r && r.type === "finding" && r.campaignId === camp9 && (r.envelopeHash || null) === (hash9 || null));
        if (rows9.length) {
          const dem9 = rows9.filter((r: any) => r.demoted).length;
          const esc9 = all9.filter((r: any) => r && r.type === "escalation" && r.campaignId === camp9 && (r.envelopeHash || null) === (hash9 || null)).length;
          adm9 = ""; void dem9; void esc9; // [2026-08-29 실보고] "인정·강등·승격" 집계는 기계 사정(지적 입장 심사 결과)이라 수칙 카드에 비노출 — 사용자가 수칙 자체가 자동 폐기되는 것으로 오해
        }
      }
    } catch { adm9 = ""; }
    const cands9 = candsFor9(); // 헬퍼 단일 경로(초안 대기 분기와 같은 계산 — 2026-08-21)
    // [재편 B §3-1] 수칙 목록(통합 표시) — 행마다 {target,targetHash,axis,index,itemFp} 결속(§3-2 빼기 TOCTOU
    // 재료·ab-2). itemFp=정규화 문안 sha1(빌더 대조와 동형). 서고 행은 도장 일치(active)일 때만.
    const rules9: Array<{ target: string; targetHash: string; axis: string; index: number; itemFp: string; text: string; tag: string; emph?: { n: number; last: string } }> = [];
    let ride9 = "";
    try {
      const sha1R = (s: string) => crypto.createHash("sha1").update(String(typeof CL9.normBacklogTitle === "function" ? CL9.normBacklogTitle(s) : s), "utf8").digest("hex");
      for (const ax of ["supportedEnv", "alwaysBlocker", "outOfScope"]) (evv.data[ax] || []).forEach((x: string, i: number) => rules9.push({ target: "core", targetHash: String(hash9 || ""), axis: ax, index: i, itemFp: sha1R(x), text: String(x), tag: "always" }));
      const ah9R = (() => { try { return (CL9.loadContract(ws, slot) || {}).archiveHash || null; } catch { return null; } })(); // arc9 IIFE는 아래에 선언 — 도장 일치 판정만 자체 수행(동일 규칙)
      if (ah9R && typeof CL9.readVerifyEnvelopeArchive === "function") {
        const arF9 = CL9.readVerifyEnvelopeArchive(repo9);
        if (arF9 && arF9.st === "ok" && arF9.sha1 === ah9R) arF9.data.alwaysBlocker.forEach((x: string, i: number) => rules9.push({ target: "archive", targetHash: String(arF9.sha1), axis: "alwaysBlocker", index: i, itemFp: sha1R(x), text: String(x), tag: "rel" }));
      }
    } catch { rules9.length = 0; /* 목록 실패=표시 생략(카드 본체 유지) */ }
    try { // [⑥ 묶음 3(C)] 수칙 줄마다 다시 강조 횟수 — 같은 문안 지문(itemFp)에만 붙음(수칙서가 바뀌어도 같은 문장만 · 같은 자리의 다른 문장에는 안 붙음) · 판독 실패=표시 생략
      const CFe9: any = require(path.join(BRIDGE_DIR, "classify.js"));
      const talE9 = typeof CFe9.emphasisTally === "function" && typeof CL9.repoKeyOf === "function" ? CFe9.emphasisTally(ws, CL9.repoKeyOf(repo9)) : null;
      if (talE9) for (const r of rules9) { const e = talE9.byFp[r.itemFp]; if (e && e.n) r.emph = { n: Number(e.n) || 0, last: String(e.last || "") }; }
    } catch { /* 표시 생략 */ }
    try { // "이번 검증에 실린 수칙 N개" — 마지막 검증 판 선별 영수증(미리보기 제외)에서 실측(없으면 생략)
      // [재편 B 1차 blocker⑥ ab-1] 영수증 서랍은 전 프로젝트 합본 — 이 프로젝트(wsKey) 행만 채택.
      // wsKey 미상 행·판독 불가=표시 생략(타 프로젝트 실적 오귀속 금지가 표시보다 우선).
      if (typeof CL9.readSelectorUsage === "function" && typeof CL9.wsKeyFor === "function") {
        const myKey9 = String(CL9.wsKeyFor(ws));
        const us9 = CL9.readSelectorUsage() || [];
        for (let i = us9.length - 1; i >= 0; i--) { const r = us9[i]; if (r && r.purpose !== "preview" && String(r.wsKey || "") === myKey9 && Array.isArray(r.selectedIds)) { ride9 = tE(`지난 검증에서 관련 수칙 ${r.selectedIds.length}개가 함께 실렸어요(영수증 실측)`, `last verification carried ${r.selectedIds.length} relevant rule(s) (from the receipt)`); break; } }
      }
    } catch { ride9 = ""; }
    // [개정 작업대 2026-08-22] 현행 항목을 축별로 동봉(표시·빼기 선택용 — 원문 그대로·index는 파일 순서)
    const axes9: Record<string, string[]> = {};
    try { for (const ax of ["supportedEnv", "alwaysBlocker", "outOfScope"]) axes9[ax] = (evv.data[ax] || []).map((x: string) => String(x)); } catch { /* 표시 생략 */ }
    // [4a] 서고(2층) 현황 — 작업대 목적지 세그·잔여 용량 표시 재료. none=미도입(첫 올림이 서고를 만든다)·
    // active=도장 일치·broken=도장은 있는데 파일 소실/불일치(검증 시작이 차단되는 상태)·stray=도장 없는 파일.
    const arc9 = (() => {
      try {
        if (typeof CL9.readVerifyEnvelopeArchive !== "function") return undefined; // 구 런타임=표시 생략(목적지 세그도 숨김)
        let ah9: string | null = null;
        try { ah9 = (CL9.loadContract(ws, slot) || {}).archiveHash || null; } catch { ah9 = null; }
        const ar9 = CL9.readVerifyEnvelopeArchive(repo9);
        const max9 = Number(CL9.ARCHIVE_ITEM_MAX) || 96;
        if (!ah9) return { state: ar9.st === "absent" ? "none" : "stray", count: 0, max: max9 };
        if (ar9.st !== "ok" || ar9.sha1 !== ah9) return { state: "broken", count: 0, max: max9 };
        return { state: "active", count: ar9.data.alwaysBlocker.length, max: max9 };
      } catch { return undefined; }
    })();
    if (arc9 && arc9.state === "broken") return { label: tE("승인 없이 보관 수칙 파일이 바뀌어 검증이 시작되지 않아요 — 바뀐 내용을 확인한 뒤 승인하거나 마지막 승인 목록으로 복구하세요", "The stored rules file changed without approval — verification will not start. Review the change, then approve it or restore the last approved list"), btn: tE("승인 없이 바뀐 내용 보기", "View unapproved changes"), act: "envelopeDriftShow", driftTarget: "archive", btn2: tE("내용 보기", "View details"), repo: repo9, tone: "warn", lang: slot, gen: hash9 || "", axes: axes9, wsKey: (() => { try { return typeof CL9.wsKeyFor === "function" ? String(CL9.wsKeyFor(ws)) : ""; } catch { return ""; } })(), ...({ arc: arc9 }) };
    return { label: tE(`수칙은 검증마다 자동으로 적용돼요 · 사용자는 목록 변경만 승인해요 — 항상 적용되는 수칙 ${n9[0] + n9[1] + n9[2]}개(전제 ${n9[0]}·금지 ${n9[1]}·제외 ${n9[2]})`, `Rules apply automatically to every verification · you only approve list changes — ${n9[0] + n9[1] + n9[2]} always-applied rules (premise ${n9[0]} · block ${n9[1]} · waived ${n9[2]})`) + adm9, btn: null, btn2: tE("내용 보기", "View details"), repo: repo9, tone: "ok", lang: slot, gen: hash9 || "", axes: axes9, wsKey: (() => { try { return typeof CL9.wsKeyFor === "function" ? String(CL9.wsKeyFor(ws)) : ""; } catch { return ""; } })(), ...(arc9 ? { arc: arc9 } : {}), ...(cands9 ? { cands: cands9 } : {}), ...({ rules: rules9 }), ...(envSignals9.length ? { signals: envSignals9 } : {}), ...(ride9 ? { ride: ride9 } : {}) };
  } catch { return null; }
}
// [4c UX] 초안 승인·열람 모달의 '바뀌는 것 요약' — 전문 벽 대신 유지/올림/빼기를 먼저 보여준다(사용자 실보고
// 2026-08-25: '교체' 문구가 기존 수칙 삭제로 오해됨). 요약 계산 실패=전문만(요약이 승인을 막지 않음).
function draftSummaryDetail(CLA: any, repo: string, pr: any, en: boolean): string {
  let d: any = null;
  try { d = typeof CLA.envelopeDraftDiff === "function" ? CLA.envelopeDraftDiff(repo, pr) : null; } catch { d = null; }
  const lines: string[] = [];
  if (d) {
    const dest = d.target === "archive" ? (en ? "rules applied when relevant" : "관련될 때 적용되는 수칙") : (en ? "rules always applied" : "항상 적용되는 수칙"); // [재편 B] 어휘 — 서고/코어는 내부어
    lines.push(en ? `[What changes — at a glance · destination: ${dest}]` : `[바뀌는 것 — 한눈 요약 · 목적지: ${dest}]`);
    if (d.firstTime) lines.push(en ? `First adoption — a new document is created holding ${d.added.length} item(s).` : `첫 등재 — 문서가 새로 만들어지고 아래 ${d.added.length}항이 담깁니다.`);
    else lines.push(en ? `kept as-is: ${d.kept} · newly added: ${d.added.length} · removed: ${d.removed.length}` : `그대로 유지 ${d.kept}항 · 새로 올림 ${d.added.length}항 · 빼기 ${d.removed.length}항`);
    for (const a of d.added) lines.push("＋ " + a.text);
    for (const r of d.removed) lines.push("－ " + r.text);
    if (!d.removed.length && !d.firstTime) lines.push(en ? "(nothing is removed — every existing item stays)" : "(빼는 항목 없음 — 기존 항목은 전부 그대로예요)");
  }
  // [1차 blocker③] 순서=요약 → note → 전문 — 개정 초안은 note가 항상 있어 note 선행이면 '한눈 요약'이 첫 구조가 못 됨
  const parts: string[] = [];
  if (lines.length) parts.push(lines.join("\n"));
  if (pr.note) parts.push((en ? "[note] " : "[안내] ") + pr.note);
  parts.push((en ? "──── full text (for audit) ────" : "──── 전문(감사용) ────") + "\n" + pr.proposalText);
  return parts.join("\n\n");
}
function patchContractOnceExt(ws: string | null, lang: Lang | undefined, patch: Record<string, unknown>): ContractPatchRes {
  const lib = bridgeLib();
  if (lib && typeof lib.updateContractPatch === "function") {
    try { return lib.updateContractPatch(ws, lang, patch, { tries: 1 }) as ContractPatchRes; }
    catch (e: any) { return { ok: false, state: "exception", error: String(e?.message || e) }; }
  }
  return { ok: patchContractLegacyExt(ws, lang, patch), state: "legacy" }; // 구런타임 폴백(install 이전 창)
}
async function patchContractRetryExt(ws: string | null, lang: Lang | undefined, patch: Record<string, unknown>): Promise<ContractPatchRes> {
  let last: ContractPatchRes = { ok: false };
  for (let i = 0; i < 40; i++) {
    last = patchContractOnceExt(ws, lang, patch);
    if (last.ok) return last;
    if (!(last.state === "alive" || last.state === "absent")) return last; // 말기 상태(dead-valid 등)=복구 사다리로
    await new Promise((r) => setTimeout(r, 15)); // 비동기 재시도 — 이벤트 루프 비블록
  }
  return last;
}
// 잠금 복구 사다리(v10 — 자동 회수 없음·상태별 승인만): dead-valid=1클릭 정리(원문 불변+ESRCH 재확인 후 격리) /
// invalid·owner-unverified=2단 명시 승인(격리 직전 재판정 — 활성이면 중단) / unreadable=격리 금지·조사 안내 /
// alive=재시도 안내. 격리는 삭제가 아니라 <lock>.stale-<ts> 보존(TTL 청소)·성공 시 저장 1회 자동 재시도.
async function offerLockRecoveryExt(res: ContractPatchRes, retry: () => void): Promise<void> {
  const lib = bridgeLib();
  const lp = res.lockPath || "";
  const canQ = !!(lp && lib && typeof lib.quarantineContractLock === "function");
  const retryNote = tE(" 정리되면 저장을 1회 자동 재시도합니다.", " After cleanup the save is retried once automatically.");
  if (res.state === "dead-valid" && canQ) {
    const act = tE("잠금 정리", "Clean up lock");
    const pick = await vscode.window.showWarningMessage(tE(`저장 잠금의 보유 프로세스가 종료된 상태예요(죽은 잠금): ${lp}.`, `The save lock's owner process is no longer running (dead lock): ${lp}.`) + retryNote, act);
    if (pick !== act) return;
    let raw = ""; try { raw = fs.readFileSync(lp, "utf8"); } catch { retry(); return; } // 이미 해제 — 그냥 재시도
    const q = lib.quarantineContractLock(lp, raw); // 내부: 원문 불변+정리 직전 생존 재판정(오탈취 방지)
    if (q?.ok) { retry(); } else vscode.window.showWarningMessage(tE(`잠금 정리를 중단했어요(${q?.reason || "?"}) — 상태가 바뀌었거나 보유자가 살아 있습니다.`, `Lock cleanup aborted (${q?.reason || "?"}) — the state changed or the owner is alive.`) + (q?.dest ? tE(` 격리물 위치: ${q.dest}`, ` Quarantined file: ${q.dest}`) : ""));
    return;
  }
  if ((res.state === "invalid" || res.state === "owner-unverified") && canQ) {
    const why = res.state === "invalid"
      ? tE("잠금 파일 내용이 알 수 없는 형식이에요(활성 저장일 수도 있음)", "The lock file has an unknown format (it may still be an active save)")
      : tE("잠금 보유자의 생존 여부를 확인할 수 없어요(다른 사용자 프로세스일 수 있음)", "The lock owner's liveness cannot be verified (may belong to another user)");
    const c1 = tE("계속", "Continue");
    const p1 = await vscode.window.showWarningMessage(why + tE(` — 자동으로 정리하지 않습니다: ${lp}. 정말 정리하려면 2단계 승인이 필요해요.`, ` — not cleaned automatically: ${lp}. Cleaning requires a two-step approval.`), c1);
    if (p1 !== c1) return;
    const c2 = tE("정리 승인", "Approve cleanup");
    const p2 = await vscode.window.showWarningMessage(tE("정리 직전에 상태를 다시 판정하며, 보유자가 살아 있으면 중단합니다. 격리는 삭제가 아니라 보존 이동(.stale-*)이에요. 진행할까요?", "The state is re-judged right before cleanup and aborted if the owner is alive. Quarantine moves (not deletes) the file to .stale-*. Proceed?"), { modal: true }, c2);
    if (p2 !== c2) return;
    let raw = ""; try { raw = fs.readFileSync(lp, "utf8"); } catch (e: any) { if (e?.code === "ENOENT") { retry(); return; } vscode.window.showErrorMessage(tE("잠금을 읽을 수 없어 격리하지 않았어요 — 권한/디스크 상태를 확인하세요.", "Lock unreadable — not quarantined; check permissions/disk.")); return; }
    const q = lib.quarantineContractLock(lp, raw);
    if (q?.ok) { retry(); } else vscode.window.showWarningMessage(tE(`잠금 정리를 중단했어요(${q?.reason || "?"}).`, `Lock cleanup aborted (${q?.reason || "?"}).`) + (q?.dest ? tE(` 격리물 위치: ${q.dest}`, ` Quarantined file: ${q.dest}`) : ""));
    return;
  }
  if (res.state === "unreadable") {
    vscode.window.showErrorMessage(tE(`잠금 파일 상태를 읽을 수 없어요: ${lp} — 격리하지 않습니다(오탈취 방지). 권한·디스크 상태를 확인한 뒤 다시 저장해 주세요.`, `Lock state unreadable: ${lp} — not quarantined (to avoid hijacking an active save). Check permissions/disk, then save again.`));
    return;
  }
  vscode.window.showErrorMessage(tE("다른 저장이 진행 중이라 이번 저장을 반영하지 못했어요 — 잠시 후 다시 시도해 주세요(기존 설정은 유지).", "Another save is in progress; this one was not applied — try again shortly (existing settings kept).") + (lp ? "" : contractLockHintExt(null, undefined)));
}
// 저장+재시도+사다리 일체형 — 대시보드 저장 지점 공용(성공/실패를 콜백으로 돌려 saveResult 결속 유지).
function patchContractWithRecovery(ws: string | null, lang: Lang | undefined, patch: Record<string, unknown>, done: (ok: boolean) => void): void {
  void patchContractRetryExt(ws, lang, patch).then((res) => {
    if (res.ok) { done(true); return; }
    done(false);
    void offerLockRecoveryExt(res, () => { void patchContractRetryExt(ws, lang, patch).then((r2) => { done(r2.ok); if (!r2.ok) vscode.window.showErrorMessage(tE("정리 후 재시도도 실패했어요 — 잠시 후 다시 저장해 주세요.", "Retry after cleanup also failed — save again shortly.")); }); });
  });
}
function patchContractLegacyExt(ws: string | null, lang: Lang | undefined, patch: Record<string, unknown>): boolean {
  const file = ws ? contractFileFor(ws, lang) : CONTRACT_FILE;
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { /* 잠금 wx가 ENOENT로 헛돌지 않게 */ }
  const r = withContractLockExt(file + ".lock", () => {
    let cur: any = {};
    try {
      cur = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!cur || typeof cur !== "object" || Array.isArray(cur)) return false; // 형식 불명 → 기록 거부
    } catch (e: any) {
      if (!e || e.code !== "ENOENT") return false; // 손상·판독 불가 → 기록 거부(기존 바이트 보존·복구 기회 유지)
      cur = {};
    }
    const stamped: any = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    if (ws) stamped.workspace = ws;
    return atomicWrite(file, JSON.stringify(stamped, null, 2));
  });
  return r === true;
}
function patchContractExt(ws: string | null, lang: Lang | undefined, patch: Record<string, unknown>): boolean {
  return patchContractOnceExt(ws, lang, patch).ok; // 잔존 동기 호출처 호환(신규 지점은 patchContractWithRecovery 사용)
}
// [P-9 3차 지적 3 → 4차 5상태] 계약 잠금 진단 — 해시 파일명이라 '옆의 .lock'만으론 사용자가 못 찾는다.
// 삭제 안내는 dead(ESRCH 확정 사망)에만 — EPERM(타 사용자 프로세스일 수 있음)·토큰 손상·판독 실패에
// 삭제를 권하면 활성 저장의 잠금을 지우도록 오도한다(브릿지 contractLockIssue와 동형 규칙).
function contractLockHintExt(ws: string | null, lang?: Lang): string {
  const lockPath = (ws ? contractFileFor(ws, lang) : CONTRACT_FILE) + ".lock";
  let raw: string;
  try { raw = fs.readFileSync(lockPath, "utf8"); }
  catch (e: any) {
    return e && e.code === "ENOENT"
      ? tE(" (잠금 파일 없음 — 권한/손상 계열일 수 있습니다.)", " (No lock file found — likely permission/corruption.)")
      : tE(` 잠금 파일 상태를 판독할 수 없습니다: ${lockPath} — 임의 삭제하지 말고 잠시 후 재시도하세요.`, ` Lock file state unreadable: ${lockPath} — do not delete it; retry shortly.`);
  }
  const m = /^(\d+)-/.exec(String(raw).trim());
  if (!m) return tE(` 잠금 파일 상태를 판독할 수 없습니다: ${lockPath} — 임의 삭제하지 말고 잠시 후 재시도하세요.`, ` Lock file state unreadable: ${lockPath} — do not delete it; retry shortly.`);
  const pid = parseInt(m[1], 10);
  try { process.kill(pid, 0); return tE(` 다른 저장이 진행 중입니다: ${lockPath} (프로세스 ${pid} 실행 중) — 잠시 후 재시도하세요.`, ` Another save is in progress: ${lockPath} (process ${pid} running) — retry shortly.`); }
  catch (e: any) {
    return e && e.code === "ESRCH"
      ? tE(` 잔존 잠금: ${lockPath} (보유 프로세스 ${pid} 종료 확인됨) — 이 파일을 삭제한 뒤 재시도하세요.`, ` Stale lock: ${lockPath} (owner process ${pid} confirmed gone) — delete this file and retry.`)
      : tE(` 잠금 보유자 확인 불가: ${lockPath} (프로세스 ${pid} — 다른 사용자의 프로세스일 수 있음). 파일을 삭제하지 말고 그 프로세스 종료 후 재시도하세요.`, ` Lock owner unverified: ${lockPath} (process ${pid} — may belong to another user). Do not delete the file; retry after that process ends.`);
  }
}

// '다른 언어 슬롯에만 규칙이 있음' 안내용 — 현재 슬롯이 비었는데 반대 슬롯에 규칙이 있으면 그 사실을 알려
// "언어 바꿨더니 규칙이 사라졌다" 오해를 막는다(Codex 검증 권고). 규칙 유무만 본다(verifyMode 기본값은 무시).
function otherSlotHasRules(ws: string | null, lang?: Lang): boolean {
  if (!ws) return false;
  const cur = lang || loadLangExt(); // 호출자(computeState)의 langSnap과 동일 슬롯(10차 보완 1 — 단일 스냅샷 완결)
  const other: Lang = cur === "ko" ? "en" : "ko";
  try {
    const o = JSON.parse(fs.readFileSync(contractFileFor(ws, other), "utf8"));
    return (Array.isArray(o.claude) && o.claude.length > 0) || (Array.isArray(o.codex) && o.codex.length > 0) ||
      (Array.isArray(o.codexImplementer) && o.codexImplementer.length > 0) || (Array.isArray(o.codexVerifier) && o.codexVerifier.length > 0);
  } catch {
    return false;
  }
}

function workspaceLink(links: ReturnType<typeof loadLinks>, ws: string | null): any | null {
  if (!ws) return null;
  const n = normWs(ws);
  for (const k of Object.keys(links.byWorkspace)) {
    if (normWs(k) === n) return links.byWorkspace[k];
  }
  return null;
}

function findRolloutById(uuid: string): string | undefined {
  let found: string | undefined;
  const walk = (d: string, depth: number) => {
    if (found || depth > 6) return;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      if (found) return;
      const full = path.join(d, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (it.isFile() && it.name.includes(uuid) && it.name.endsWith(".jsonl")) found = full;
    }
  };
  walk(SESSIONS_DIR, 0);
  return found;
}

function recentRollouts(limit: number): Array<{ id: string; file: string; mtime: number }> {
  const out: Array<{ id: string; file: string; mtime: number }> = [];
  const walk = (d: string, depth: number) => {
    if (depth > 6) return;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const full = path.join(d, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (it.isFile() && /^rollout-.*\.jsonl$/.test(it.name)) {
        const m = it.name.match(UUID_RE);
        if (!m) continue;
        let mt = 0;
        try {
          mt = fs.statSync(full).mtimeMs;
        } catch {
          /* ignore */
        }
        out.push({ id: m[1], file: full, mtime: mt });
      }
    }
  };
  walk(SESSIONS_DIR, 0);
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}

const rolloutIdentityMemo = new Map<string, { source: string; threadSource: string }>();
function rolloutSessionIdentity(file: string): { source: string; threadSource: string } | null {
  const hit = rolloutIdentityMemo.get(file);
  if (hit) return hit;
  try {
    const fd = fs.openSync(file, "r");
    try {
      const chunks: Buffer[] = [];
      let pos = 0;
      for (let n = 0; n < 16; n++) { // session_meta 첫 줄이 큰 base_instructions를 포함할 수 있어 최대 1MiB까지 확장
        const buf = Buffer.alloc(64 * 1024);
        const got = fs.readSync(fd, buf, 0, buf.length, pos);
        if (got <= 0) break;
        const part = buf.subarray(0, got), nl = part.indexOf(10);
        chunks.push(nl >= 0 ? part.subarray(0, nl) : part);
        pos += nl >= 0 ? nl : got;
        if (nl >= 0) break;
      }
      const o = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (o?.type !== "session_meta") return null;
      const identity = { source: String(o.payload?.source || ""), threadSource: String(o.payload?.thread_source || "") };
      rolloutIdentityMemo.set(file, identity);
      return identity;
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

function isInjected(t: string): boolean {
  const s = t.trimStart();
  // recommended_plugins: Codex '실행 런타임/호스트 계층'이 끼워 넣는 플러그인 추천 블록(우리 하네스가 보낸 게
  // 아님 — CLI/레지스트리/상위 오케스트레이터 중 어느 부품인지는 rollout만으로 특정 불가). 목록에 없어 사용자
  // 말풍선처럼 노출됐던 실사고(사용자 발견 2026-07-10). 닫는 '>'까지 요구해 <recommended_plugins_custom> 같은
  // 정상 사용자 문자열은 보존(Codex 보완). bridge/codex-bridge.js 필터와 동형 유지.
  // hook_prompt: Stop 훅의 차단 피드백을 Codex가 user message로 기록 — 프롬프트로 오인하면 자동 고정이
  // 세대·waterline을 잘못 전진시킨다(P-6b 실사고 2026-07-14). 속성이 붙으므로 공백/닫는 > 둘 다 경계로.
  return /^<(environment_context|user_instructions|system|recommended_plugins>|hook_prompt[\s>])/i.test(s) || s.startsWith("# AGENTS.md");
}

// ── 판독 캐시 — 상태 계산(computeState)이 워처 폭주(검증 턴마다 브릿지 파일 변경)와 결합해 확장 호스트를 포화시키는 것 방지.
// 실측(2026-07-06): 이 폴더의 Claude 대화기록·연결 Codex rollout이 커지자 상태 계산 1회가 5.2s 동기 블로킹 —
// 브릿지 파일이 5s보다 자주 바뀌는 활성 세션에선 호스트가 상시 포화돼 대시보드가 데이터를 영영 못 받았다(사용자 실측 '아무 반응 없음').
// 전략: 무거운 '파일 전체 판독'은 mtime+size 키 메모(정확 무효화 — 저장 직후 낡은 화면 없음), 28일 집계만 짧은 TTL.
const readCache = new Map<string, { at: number; val: any }>();
function cachedRead<T>(key: string, ttlMs: number, fn: () => T): T {
  const now = Date.now();
  const hit = readCache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.val as T;
  const val = fn();
  readCache.set(key, { at: now, val });
  if (readCache.size > 300) {
    const cut = now - 10 * 60 * 1000;
    for (const [k, v] of readCache) if (v.at < cut) readCache.delete(k);
    // 전부 최근이어도 상한은 지킨다 — mtime+size가 키에 박혀 파일이 자랄 때마다 새 키가 쌓이는 구조라
    // '10분 미만' 항목만으로 300을 넘을 수 있음(교차 감사 지적). 가장 오래된 것부터 절삭.
    if (readCache.size > 300) {
      const byAge = [...readCache.entries()].sort((a, b) => a[1].at - b[1].at);
      for (let i = 0; i < byAge.length - 300; i++) readCache.delete(byAge[i][0]);
    }
  }
  return val;
}
function fileCacheKey(file: string): string {
  try { const st = fs.statSync(file); return file + "|" + st.mtimeMs + "|" + st.size; } catch { return file + "|na"; }
}

// ── rollout 증분 판독(P1-①) — 전량 재파싱(181MB 실측 ~1s) 대신 자란 부분만 병합. 로직은 rollout-scan.ts(테스트 가능).
function statInfoOf(file: string): { size: number; mtimeMs: number } { const st = fs.statSync(file); return { size: st.size, mtimeMs: st.mtimeMs }; }
function readSliceOf(file: string, start: number, end: number): Buffer {
  const fd = fs.openSync(file, "r");
  try {
    const len = Math.max(0, end - start);
    const buf = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) {
      const n = fs.readSync(fd, buf, got, len - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    return got === len ? buf : buf.subarray(0, got);
  } finally { fs.closeSync(fd); }
}
// 통합 tail: 대화+모델 메타를 '한 번의 스캔'으로(소비자별 tail을 따로 들면 같은 파일을 두 번 전량
// 판독 — Codex 실측 190MB에서 904+877ms). cwd별 값(byCwd)을 다 들고 있어 어떤 ws 질의도 추가 스캔 없음.
// 연결 세션은 보통 1~2개라 맵이 작지만, 세션 교체가 쌓이면 무한 성장하므로 상한.
const rolloutTails = new Map<string, TailState<RolloutAcc>>();
const rolloutMk = makeRolloutAcc(isInjected, normWs);
function rolloutAccFor(file: string): RolloutAcc {
  // 반환 acc는 다음 호출에서 제자리 병합되는 살아있는 참조 — 동기 소비 전용(현재 소비처 전부 즉시 slice/순회).
  try {
    const st = catchUp(file, rolloutTails.get(file), rolloutMk.init, rolloutMk.merge, statInfoOf, readSliceOf);
    rolloutTails.set(file, st);
    if (rolloutTails.size > 20) { for (const k of rolloutTails.keys()) { if (k !== file) { rolloutTails.delete(k); break; } } }
    return st.acc;
  } catch {
    rolloutTails.delete(file);
    return rolloutMk.init();
  }
}
function readMessages(file: string): Msg[] {
  return rolloutAccFor(file).msgs;
}

// 주제 추출용: 브릿지(withContract)가 매 ask 앞에 붙이는 지침 보일러플레이트를 걷어내고 '실제 요청 본문'만 남긴다.
// 안 걷으면 상태바/호버/후보 목록의 '주제'가 항상 "[검증 기본 원칙 …" 머리말로 보인다(사용자 실측). 마커가 없으면(비-브릿지
// 세션·일반 대화) 원문 그대로. lastIndexOf = 지침 텍스트 내부에 우연히 같은 문구가 있어도 마지막(실제 구분자)을 취함.
function stripInjectedPreamble(text: string): string {
  for (const marker of ["\n---\n[작업 요청]\n", "\n---\n[Work Request]\n"]) {
    const i = text.lastIndexOf(marker);
    if (i >= 0) return text.slice(i + marker.length);
  }
  return text;
}
// 첫 사용자 메시지는 파일 '머리'에 있고 불변 — 전량 파싱이 후보 목록(12+50개 합산 수백 MB)을 잡아먹던
// 최대 비용 지점(교차 감사 실측 1.6s). 머리 조각(512KB→8MB)에서 찾고, 그래도 미확정이면 통합 누적기의
// firstUser 폴백(절삭 무관 보존 필드 — 8MB 밖 첫 메시지도 유실 없음. 라이브 상위 12파일은 전부 512KB 안).
// 찾은 값은 경로별 영구 메모(이후 stat조차 없음). 못 찾은 경우만 mtime 키 캐시 — 새 세션에 첫 메시지가
// 나중에 붙는 경우를 놓치지 않게.
const snippetMemo = new Map<string, string>();
function firstSnippet(file: string): string {
  const hit = snippetMemo.get(file);
  if (hit !== undefined) return hit;
  return cachedRead("snip|" + fileCacheKey(file), 5 * 60 * 1000, () => {
    let t = headFirstUserMessage(file, isInjected, readSliceOf, statInfoOf);
    if (t === null) t = headFirstUserMessage(file, isInjected, readSliceOf, statInfoOf, 8 * 1024 * 1024); // 희귀: 머리 512KB가 전부 비메시지 기록
    if (t === null) t = rolloutAccFor(file).firstUser ?? ""; // 최후 폴백 — firstUser는 턴 절삭과 무관하게 보존되는 필드(readMessages 폴백은 절삭된 시야라 부정확 — Codex 반례)
    if (t) {
      const out = stripInjectedPreamble(t).replace(/\s+/g, " ").trim().slice(0, 70);
      if (out) { snippetMemo.set(file, out); if (snippetMemo.size > 500) { const k = snippetMemo.keys().next().value; if (k !== undefined) snippetMemo.delete(k); } return out; }
    }
    return tE("(내용 미상)", "(content unknown)");
  });
}

// rollout의 turn_context에서 '현재(마지막) 모델·생각강도'와 '이 세션이 써본 모델 목록'을 뽑는다.
// readMessages는 turn_context를 버리므로 별도 파서 필요(item4 보기). 마지막 turn_context 값 = 현재값.
// ★wsFilter: 한 코덱스 세션이 여러 워크스페이스에 공유될 수 있고(폴더마다 다른 모델/생각강도 pref), turn_context엔
//   그 ask가 돈 폴더(cwd)가 기록된다. wsFilter를 주면 '그 폴더에서 나온 turn'만으로 현재 model/effort를 잡는다 →
//   형제 폴더 ask가 만든 값과 비교돼 거짓 두뇌-drift가 뜨는 것을 막는다. 일치 turn 0개면 model/effort=""(호출측 가드가 경고 억제).
//   단 models(이 세션이 써본 모델 목록·knownModels 표시용)는 필터와 무관하게 전부 모은다.
function sessionModelMeta(file: string, wsFilter?: string | null): { model: string; effort: string; models: string[]; ts: string } {
  // mtime+size 키 메모 — 파일이 바뀌면 즉시 새로 계산(밑은 증분 판독이라 미스여도 자란 부분만 읽음).
  // 키에 verdict 장부 상태 포함 — 아래 귀속 보정의 입력이 바뀌면 캐시도 즉시 무효(감사 지적 2026-07-10).
  return cachedRead("smm|" + (wsFilter ? normWs(wsFilter) : "") + "|" + fileCacheKey(file) + "|" + fileCacheKey(path.join(BRIDGE_DIR, "stats", "verdicts.jsonl")), 5 * 60 * 1000, () => sessionModelMetaUncached(file, wsFilter));
}
// 검증 장부(stats/verdicts.jsonl — 브릿지가 ask마다 '연 폴더' 귀속으로 model·effort·ts를 기록)에서
// 이 ws×이 세션의 최신 실측. 실사고(2026-07-10, 두 감사 일치): rollout turn의 cwd는 'ask가 돈 폴더'라
// 세션 폴더≠작업 폴더면 turn 필터가 전멸해 검증 카드·drift·현재값이 11시간 전 값에 동결됐다 — 장부의
// workspace는 브릿지가 이미 올바르게 귀속한 값이라, 공유 세션(한 codex 세션을 두 프로젝트가 씀 — 실존 3쌍)에서도
// 형제 프로젝트 값이 새지 않는다. cwd 무필터 완화는 그래서 금지(거짓 drift 재발) — 이 장부 병용이 절충.
function verdictActualFor(ws: string, codexSession: string): { model: string; effort: string; ts: string } | null {
  try {
    const raw = fs.readFileSync(path.join(BRIDGE_DIR, "stats", "verdicts.jsonl"), "utf8");
    const want = normWs(ws);
    let best: { model: string; effort: string; ts: string } | null = null;
    for (const ln of raw.split(/\r?\n/)) {
      if (!ln.trim()) continue;
      let o: any; try { o = JSON.parse(ln); } catch { continue; }
      if (!o || !o.model || normWs(String(o.workspace || "")) !== want) continue;
      if (codexSession && String(o.codexSession || "") !== codexSession) continue;
      const cand = { model: String(o.model), effort: String(o.effort || ""), ts: String(o.ts || "") };
      if (!best || (Date.parse(cand.ts) || 0) >= (Date.parse(best.ts) || 0)) best = cand; // 최대 ts 선택 — 줄 순서 가정 없음(Codex 보완)
    }
    return best;
  } catch { return null; }
}
function sessionModelMetaUncached(file: string, wsFilter?: string | null): { model: string; effort: string; models: string[]; ts: string } {
  // 통합 tail(rolloutAccFor)에서 답한다 — 규칙(cwd 필터·마지막 값·models 전체 수집)은 기존 파서와 동형.
  const want = wsFilter ? normWs(wsFilter) : null;
  const acc = rolloutAccFor(file);
  const v = want ? (acc.byCwd.get(want) || { model: "", effort: "", ts: "" }) : acc.last;
  let model = v.model, effort = v.effort, ts = v.ts; // 이 폴더(cwd) 마지막 turn — drift 신선도(파일 mtime보다 엄밀)
  const models = [...acc.models];
  // 귀속 보정(2026-07-10, 두 감사 일치): 이 ws 소유로 기록된 검증 장부 항목이 turn 기반 값보다 새로우면 그걸 채택 —
  // ask가 다른 폴더에서 돌아도(rollout cwd 어긋남) 검증 카드·drift·현재값이 실제 최신을 따라간다.
  // 세 소비처(brainActual·syncBrainDriftFor·modelCurrent)가 전부 이 함수를 지나므로 한 곳 보정으로 함께 해소.
  if (wsFilter) {
    try {
      const m = String(path.basename(file)).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      const vd = verdictActualFor(wsFilter, m ? m[1] : "");
      if (vd && (Date.parse(vd.ts || "") || 0) > (Date.parse(ts || "") || 0)) { model = vd.model; effort = vd.effort || effort; ts = vd.ts; }
    } catch { /* 보정 실패 — turn 기반 값 유지(무회귀) */ }
  }
  return { model, effort, models, ts };
}

// 코덱스가 '계정별'로 서버에서 받아 캐시하는 모델·생각강도 목록(CODEX_HOME/models_cache.json).
// 계정 등급마다 모델/생각강도(xhigh·pro 등)가 달라 하드코딩 불가 → 이 캐시를 읽어 계정 실제 목록을 쓴다.
// (visibility:"hide"=codex-auto-review 같은 내부용 제외)
interface AvailModel { slug: string; name: string; defaultLevel: string; levels: Array<{ effort: string; description: string }>; }
function readModelsCache(): AvailModel[] {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(CODEX_HOME, "models_cache.json"), "utf8"));
    const models: any[] = Array.isArray(o?.models) ? o.models : [];
    return models
      .filter((m) => m && m.slug && m.visibility !== "hide")
      .map((m) => ({
        slug: String(m.slug),
        name: String(m.display_name || m.slug),
        defaultLevel: String(m.default_reasoning_level || ""),
        levels: Array.isArray(m.supported_reasoning_levels)
          ? m.supported_reasoning_levels.filter((x: any) => x && x.effort).map((x: any) => ({ effort: String(x.effort), description: String(x.description || "") }))
          : [],
      }));
  } catch {
    return [];
  }
}

// Codex 답에서 '결론(verdict)'을 보수적으로 분류 — bridge/contract-lib.js의 동명 함수와 로직이 반드시 동일해야 한다(한쪽만 고치지 말 것).
// '첫 줄'이 아니라 '검증'이 든 줄을 모두 훑어 마지막 결론 줄로 판정한다 — codex exec 한 턴은 작업 narration이
// 앞에 깔리고 진짜 결론은 마지막 메시지에 오므로, 첫 줄만 보면 거의 빗나간다(그린불 오작동의 근본 원인).
// 반환(4단계): pass(깨끗한 통과) | pass-notes(통과지만 보완·정정·추가의견 있음) | inconclusive(보류·불가·정보부족=통과 못 함) | fail | null.
function extractVerdict(text: string): "pass" | "pass-notes" | "fail" | "inconclusive" | null {
  if (!text) return null;
  type V = "pass" | "pass-notes" | "fail" | "inconclusive" | null;
  let v: V = null;
  // 분류는 '그 줄이 매칭된 언어의 단어들로만'(교차 오염 방지 — 한국어 판정줄 속 fail-safe·minor 등 우연한 영단어가 오분류 못 내게).
  const ko = (ln: string): V => {
    if (/실패/.test(ln)) return "fail";
    if (/불가|보류|정보\s*부족/.test(ln)) return "inconclusive";
    if (/통과/.test(ln) && /보완|조건부|정정|추가|미세|단서/.test(ln)) return "pass-notes";
    if (/통과/.test(ln)) return "pass";
    return null;
  };
  // 영어: 'Verdict:' 콜론형만 + '콜론 뒤 선언값' 앵커(단어 스캔 금지 — "Verdict: pass - no tests fail"의 뒤쪽 fail이
  // 선언값 pass를 덮어쓰지 못하게. 'Verification passed…' 설명문은 선언으로 안 봄). 브릿지 classifyVerdictEn과 동일.
  const en = (ln: string): V => {
    const m = /^[\s#>*\-]*verdict\s*[:：]\s*(pass(?:ed|es)?|fail(?:ed|s)?|inconclusive)\b(.*)$/i.exec(ln);
    if (!m) return null;
    const declared = m[1].toLowerCase();
    if (declared.startsWith("fail")) return "fail";
    if (declared === "inconclusive") return "inconclusive";
    if (/\bnotes?\b|\bcaveats?\b|\bminor\b|\bconditional\b|\breservations?\b|\bremarks?\b|\bsupplements?\b/i.test(m[2] || "")) return "pass-notes";
    return "pass";
  };
  for (const ln of String(text).split(/\r?\n/)) {
    // '결론 선언 줄'만: 한국어='검증'+콜론/결론어(기존 그대로), 영어='Verdict:' 콜론형(영문 기본지침 형식과 일치).
    // 서두·본문 부연은 배제. KO 우선순위: 실패>보류·불가>통과+보완>통과. 마지막 선언이 이김. 판독은 언어 설정과 무관하게 항상 양언어.
    let r: V = null;
    if (/^[\s#>*\-]*검증\s*(?:[:：]|통과|실패|불가|보류|판단|조건부|보완|정보)/.test(ln)) r = ko(ln);
    else r = en(ln);
    if (r) v = r;
  }
  return v;
}
function toTurns(msgs: Array<{ role: string; text: string }>): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | null = null;
  for (const m of msgs) {
    if (m.role === "user") {
      cur = { user: m.text, assistant: [] };
      turns.push(cur);
    } else {
      if (!cur) {
        cur = { user: null, assistant: [] };
        turns.push(cur);
      }
      cur.assistant.push(m.text);
    }
  }
  for (const t of turns) t.verdict = extractVerdict(t.assistant.join("\n\n")); // 첫 줄 추측 아닌 '마지막 결론'으로 판정
  return turns;
}

// 런타임 브릿지 라이브러리(단일 출처)를 불러 기본 지침 기본값/오버라이드 로직을 재사용한다.
// 확장이 자체 복제하지 않고 ~/.codex-bridge/contract-lib.js 를 그대로 쓴다(드리프트 방지).
// ── 브릿지 판 어긋남(D-2026-09-19-bridge-stale-banner): 이 창이 require 로 캐시한 브릿지 모듈 vs 디스크의 현재 파일 ──
// 배포(deployBridgeRuntime)는 stamp version·드리프트를 검사하지만, 이미 떠 있는 창의 캐시는 아무도 보지 않았다.
const bridgeLoadedIdents = new Map<string, FileIdent>(); // 정규화 경로 → 처음 관측한 지문(=로드된 판)
let bridgeStalePromptedFor = ""; // 같은 변경 묶음에 대해 알림은 1회
function bridgeStaleView(): { stale: boolean; changed: string[] } {
  try {
    const r = observeBridgeStale(Object.keys(require.cache), BRIDGE_DIR, bridgeLoadedIdents, (p) => { try { const s = fs.statSync(p); return { mtimeMs: s.mtimeMs, size: s.size }; } catch { return null; } });
    if (r.stale) { const key = r.changed.join(","); if (bridgeStalePromptedFor !== key) { bridgeStalePromptedFor = key; void promptBridgeReload(r.changed); } }
    return { stale: r.stale, changed: r.changed };
  } catch { return { stale: false, changed: [] }; }
}
// [RULE-SUPPLY-CORRECTION ⑦ 묶음 4(E) · D-c] 옛 코드 쓰기 차단 — 수칙서·후보 장부에 쓰는 화면 동작(승인·한꺼번에 처리·빼기·초안 승인/취소/복구) 직전에
// 이 창이 읽어 둔 브릿지가 설치본과 같은지 대조한다. 다르면 쓰지 않고 창 다시 불러오기를 요구한다(배너·1회 알림만으로는 옛 코드가 계속 쓸 수 있었음).
// 대조=관측 기반(처음 관측 지문) + 모듈이 내보낸 읽힌 순간의 지문(LOADED_IDENT). 판정 자체가 실패하면 막는다(쓰기 안전 우선 — 다시 불러오면 풀림).
// [검증 1회차] 버튼 동작뿐 아니라 화면 갱신 중 쓰기(후보 장부 정리·승인 지문 칸 맞추기)도 옛 판이면 생략한다(읽기만) · 확인 창 뒤의 취소 정리·복구도 쓰기 직전에 다시 대조.
function bridgeWriteGuard(): { stale: boolean; changed: string[] } {
  try {
    const statOf = (p: string): FileIdent | null => { try { const st = fs.statSync(p); return { mtimeMs: st.mtimeMs, size: st.size }; } catch { return null; } };
    const identOf = (p: string): FileIdent | null => { try { const ex: any = (require.cache[p] as any)?.exports; const id = ex && ex.LOADED_IDENT; return id && typeof id.mtimeMs === "number" && typeof id.size === "number" ? { mtimeMs: id.mtimeMs, size: id.size } : null; } catch { return null; } };
    const r = bridgeWriteStale(Object.keys(require.cache), BRIDGE_DIR, bridgeLoadedIdents, statOf, identOf);
    return { stale: r.stale, changed: r.changed };
  } catch { return { stale: true, changed: ["?"] }; }
}
// 쓰기 동작 직전 공통 관문 — 막히면 true(호출자는 아무것도 쓰지 않고 돌아간다) · 안내=다시 불러오기 버튼
function staleWriteBlocked(en: boolean): boolean {
  const g = bridgeWriteGuard();
  if (!g.stale) return false;
  const reload = en ? "Reload now" : "지금 다시 로드";
  void Promise.resolve(vscode.window.showWarningMessage(en
    ? "Not applied — this window is still running an older bridge than the one installed (" + g.changed.slice(0, 3).join(", ") + "). Writing the rulebook or proposals with old code could put items in the wrong place. Reload the window, then try again."
    : "적용하지 않았어요 — 이 창이 설치된 것보다 이전 판의 브릿지 코드를 쓰고 있어요(" + g.changed.slice(0, 3).join(", ") + "). 이전 코드로 수칙서·제안을 쓰면 잘못된 칸에 들어갈 수 있어요. 창을 다시 로드한 뒤 다시 해 주세요.", reload)).then((pick: any) => { if (pick === reload) void vscode.commands.executeCommand("workbench.action.reloadWindow"); }, () => { /* 무해 */ });
  return true;
}
async function promptBridgeReload(changed: string[]): Promise<void> {
  const reload = tE("지금 다시 로드", "Reload now");
  const pick = await vscode.window.showWarningMessage(tE("브릿지 파일이 갱신됐어요 — 이 창은 아직 이전 판으로 읽고 있어요. 창을 다시 로드해야 새 판이 적용돼요 (" + changed.slice(0, 3).join(", ") + ")", "The bridge files were updated — this window is still reading with the previous version. Reload the window to use the new version (" + changed.slice(0, 3).join(", ") + ")"), reload);
  if (pick === reload) void vscode.commands.executeCommand("workbench.action.reloadWindow");
}
function bridgeLib(): any | null {
  try {
    return require(path.join(BRIDGE_DIR,"contract-lib.js"));
  } catch {
    return null;
  }
}
// P3b: MAP 어댑터(배포 사본) lazy require — bridgeLib와 동형 가드. 부재/손상=null(소비처가 공통 (a) 폴백).
function mapAdapters(): any | null {
  try { return require(path.join(BRIDGE_DIR, "map-adapters.js")); } catch { return null; }
}
// 재확인(증분 4b): 근거 재확인 장부(배포 사본) lazy require — 동형 가드. 부재(구 설치본)=null.
function evidenceChallengeLib(): any | null {
  try { return require(path.join(BRIDGE_DIR, "evidence-challenge.js")); } catch { return null; }
}
function mapRuntimeLib(): any | null {
  try { return require(path.join(BRIDGE_DIR, "map-runtime.js")); } catch { return null; }
}
// 공통 (a) 읽기 폴백의 원시 검사 — 전환 표식(marker)·이력(history)의 3상태(구현검증 2차 #3: 판독 오류를
// '부재'로 축소하면 EACCES 등에서 legacy가 재공급됨 — present/unreadable=공급 금지·absent만 legacy).
function cutoverTraceState(repo: string): "present" | "absent" | "unreadable" {
  const st = (p: string): "present" | "absent" | "unreadable" => {
    try {
      const s = fs.statSync(p);
      if (s.isFile()) return "present";
      if (s.isDirectory()) { try { return fs.readdirSync(p).length > 0 ? "present" : "absent"; } catch { return "unreadable"; } }
      return "absent";
    } catch (e) { return (e as NodeJS.ErrnoException)?.code === "ENOENT" ? "absent" : "unreadable"; }
  };
  const a = st(path.join(repo, "project-map", "authority.json"));
  const b = st(path.join(repo, "project-map", "authority-history"));
  if (a === "present" || b === "present") return "present";
  if (a === "unreadable" || b === "unreadable") return "unreadable";
  return "absent";
}
// reasonKey → ko/en 번역(P3b 공통 (f) — 단일 출처=배포 map-reader.reasonTextFor·부재 시 로컬 축약표 폴백·미지 키=원문)
function mapReasonText(key: string | undefined, raw: string | undefined): string {
  try {
    const rtx = require(path.join(BRIDGE_DIR, "map-reader.js")).reasonTextFor;
    if (typeof rtx === "function") return rtx(key, raw, loadLangExt() === "en");
  } catch { /* 구 런타임 — 아래 로컬 표 */ }
  const ko: Record<string, string> = { "history-without-marker": "전환 이력 존재+표식 부재", "authority-unreadable": "전환 표식 판독 불가", "authority-format": "전환 표식 형식 위반", "authority-mapid-mismatch": "전환 표식 세대 불일치", "topology-unreadable": "지도 정본 판독 불가", "topology-invalid": "지도 정본 형식 위반", "receipt-unbound": "전환 영수증 부재/손상", "marker-fp-mismatch": "표식 지문 불일치", "legacy-source-unreadable": "확정층 판독 불가", "bindings-unreadable": "결속 파일 판독 불가", "bindings-stale": "결속 파일 세대 불일치", "map-md-absent": "생성 뷰(MAP.md) 부재", "map-md-unreadable": "생성 뷰(MAP.md) 판독 불가", "entry-text-required": "승격 문구 누락", "active-wal": "적용 중 기록(WAL) 존재", "live-actionref-invalid": "승인 출처 표기 오류", "live-approvedat-invalid": "승인 시각 형식 오류", "live-upsert-failed": "승인 후보 기록 실패", "live-rejected": "승인 후보 기록 거부(상한/손상)", "candidate-lookup-failed": "후보 조회 실패", "binding-target-gone": "결속 대상 소멸(재결속 필요)", "no-evidence": "증거 경로 없음(code/test/config)", "resolved-without-evidence": "종결 제안과 증거 불일치(진단 필요)", "propose-conflict": "제안 충돌", "propose-failed": "제안 기록 실패", "trace-unreadable": "전환 흔적 판독 불가(권한 확인 필요)", "decision-index-unreadable": "결정 색인 판독 불가", "policy-frontier-unreadable": "정책 판독 불가", lock: "잠금 경합", "authority-flap": "권위 세대 변동", "runtime-outdated": "MAP 런타임 낡음(" + runtimeRepairHint(false) + ")" };
  const en: Record<string, string> = { "history-without-marker": "cutover history exists but marker missing", "authority-unreadable": "authority marker unreadable", "authority-format": "authority marker malformed", "authority-mapid-mismatch": "authority marker generation mismatch", "topology-unreadable": "topology unreadable", "topology-invalid": "topology schema violation", "receipt-unbound": "cutover receipt missing/corrupt", "marker-fp-mismatch": "marker fingerprint mismatch", "legacy-source-unreadable": "stable ledger unreadable", "bindings-unreadable": "bindings file unreadable", "bindings-stale": "bindings file from a previous generation", "map-md-absent": "generated view (MAP.md) missing", "map-md-unreadable": "generated view (MAP.md) unreadable", "entry-text-required": "promotion text missing", "active-wal": "active write-ahead log present", "live-actionref-invalid": "approval action tag invalid", "live-approvedat-invalid": "approval timestamp invalid", "live-upsert-failed": "failed to store the approval candidate", "live-rejected": "approval candidate refused (cap/corruption)", "candidate-lookup-failed": "candidate lookup failed", "binding-target-gone": "binding target gone (rebind needed)", "no-evidence": "no evidence paths (code/test/config)", "resolved-without-evidence": "resolved proposal without target evidence (needs diagnosis)", "propose-conflict": "proposal conflict", "propose-failed": "failed to record the proposal", "trace-unreadable": "cutover trace unreadable (check permissions)", "decision-index-unreadable": "decision index unreadable", "policy-frontier-unreadable": "policy frontier unreadable", lock: "lock contention", "authority-flap": "authority generation flapped", "runtime-outdated": "MAP runtime outdated (" + runtimeRepairHint(true) + ")" };
  const enMode = loadLangExt() === "en";
  const table = enMode ? en : ko;
  // en 슬롯 폴백=키(영문 식별자) 우선 — raw(한국어 원문)를 절대 노출하지 않는다(구현검증 2차 #4)
  return (key && table[key]) || (enMode ? (key || "unknown") : (raw || key || "미상"));
}
// [2026-10-19 사용자 실보고] 3트랙을 켤 때마다 '지도 폴더(project-map/)가 만들어집니다' 동의 창이 다시 떴다 — 이 저장소에 이미 영속 동의 표식
// (map-bootstrap consent-<repoKey>.json · 처음 '켜고 계속' 때 기록)이 있으면 다시 묻지 않는다. 판정은 지도 자동 생성 관문과 같은 열쇠 —
// 표식 판독기(hasConsent)와 저장소 해석기(resolveScoutRepo)를 브릿지 정본에서 그대로 쓴다. 판독 실패·구 브릿지·표식 없음=묻는다(안전 쪽).
// 반환 repo=저장하는 언어 칸의 정찰 대상(해석 실패=null) — 창에 보여 주고, 동의하면 바로 이 저장소에만 기록한다(구현 검증 1판 blocker: 결속).
function mapConsentTargetExt(ws: string | null, lang?: Lang): { repo: string | null; consented: boolean } {
  try {
    if (!ws) return { repo: null, consented: false };
    const mb: any = require(path.join(BRIDGE_DIR, "map-bootstrap.js"));
    const cl: any = bridgeLib();
    if (!mb || typeof mb.hasConsent !== "function" || !cl || typeof cl.resolveScoutRepo !== "function") return { repo: null, consented: false };
    const repo = String((cl.resolveScoutRepo(ws, loadContract(ws, lang)) || {}).repo || ws);
    return { repo, consented: mb.hasConsent(repo) === true };
  } catch { return { repo: null, consented: false }; }
}
// 동의 창(MAP-V2 1-23 — 레포에 지도를 만든다는 사전 고지·동의). 지도 폴더가 만들어질 저장소 경로를 보여 준다(무엇에 동의하는지 명확히).
// stage "before-save"=3트랙을 켜는 저장 직전 — 취소=설정 미저장(호출자가 처리) · "after-target"=정찰 대상 확인 단계에서 새로 고른 저장소 —
// '나중에'=3트랙은 켜진 채 그 저장소의 지도 자동 생성만 보류(자동 생성 관문이 동의 없음으로 막고, 다음에 켤 때 다시 묻는다).
async function askMapConsentExt(repo: string | null, stage: "before-save" | "after-target"): Promise<boolean> {
  const where = repo ? tE("(" + repo + ")", "(" + repo + ")") : "";
  if (stage === "before-save") {
    const goBtn = tE("켜고 계속", "Turn on & continue");
    const pick = await vscode.window.showWarningMessage(tE(
      "3트랙(정찰)을 켭니다 — 켜면 이 컴퓨터 안에서 다음이 자동으로 일어납니다:\n\n• 정찰 대상 저장소" + where + " 안에 구조 지도 폴더(project-map/)가 만들어집니다(결정론 파일 스캔 — AI 호출·외부 전송 없음).\n• 지도가 없으면 대화를 막지 않고 백그라운드에서 생성됩니다.\n\n한 번 동의하면 이 저장소에서는 다시 묻지 않아요(정찰 대상을 다른 저장소로 바꾸면 그 저장소에 대해 한 번 더 물어요).\n\n취소하면 설정은 저장되지 않습니다.",
      "Turning on 3-track (recon) — with it on, the following happens on this machine automatically:\n\n• A structure-map folder (project-map/) is created inside the scout target repository" + where + " (deterministic file scan — no AI calls, no network).\n• If no map exists, it is created in the background without blocking your conversation.\n\nOnce you agree, you are not asked again for this repository (if you change the scout target to another repository, you are asked once for that one).\n\nCancel and nothing is saved."),
      { modal: true }, goBtn);
    return pick === goBtn;
  }
  const mkBtn = tE("지도 만들기", "Create the map");
  const pick = await vscode.window.showWarningMessage(tE(
    "새로 고른 정찰 대상 저장소" + where + "에는 아직 지도 폴더 동의가 없어요.\n\n동의하면 이 저장소 안에 구조 지도 폴더(project-map/)가 만들어집니다(결정론 파일 스캔 — AI 호출·외부 전송 없음). 한 번 동의하면 이 저장소에서는 다시 묻지 않아요.\n\n'나중에'를 고르면 3트랙은 켜진 채 이 저장소의 지도 자동 생성만 보류돼요.",
    "The newly chosen scout target repository" + where + " has no map-folder consent yet.\n\nIf you agree, a structure-map folder (project-map/) is created inside this repository (deterministic file scan — no AI calls, no network). Once you agree, you are not asked again for this repository.\n\nChoose 'Later' to keep 3-track on and only hold automatic map creation for this repository."),
    { modal: true }, mkBtn, tE("나중에", "Later"));
  return pick === mkBtn;
}
// P1: Project MAP 비차단 bootstrap 기동 — 배포 런타임(map-bootstrap.js) 경유. 2트랙 게이트는 모듈 내부
// 최선행(scoutMode!=="on"→무동작)이라 여기선 존재·버전만 가드. 부재/구버전=정직한 degraded 고지(조용한 무시 금지).
// 동의 기록(1-23)은 grantRepos — 이번 흐름에서 사용자가 창으로 동의한 저장소 — 에만 남긴다(구현 검증 1판 blocker 2026-10-19: 종전엔 여기서 다시
// 해석한 저장소에 무조건 기록해, 다른 저장소의 옛 동의로 창을 건너뛴 뒤 동의한 적 없는 저장소에 기록이 생길 수 있었다). 빈 문자열=창 승인 당시 저장소를
// 해석하지 못한 경우(구 브릿지 등)라 기동이 해석한 저장소에 기록(종전 동작). 기록이 없는 저장소는 자동 생성 관문(pending-consent)이 그대로 막는다.
function trySpawnMapBootstrap(ws: string, grantRepos: string[]): void {
  try {
    const mb = require(path.join(BRIDGE_DIR, "map-bootstrap.js"));
    if (typeof mb.maybeSpawnBootstrap !== "function") throw new Error("old-runtime");
    if (grantRepos.length && typeof mb.grantConsent === "function") {
      const sig = grantRepos.includes("") && typeof mb.parentSignals === "function" ? mb.parentSignals(ws) : null;
      for (const r of grantRepos) { const target = r || (sig && sig.repo) || ""; if (target) mb.grantConsent(target, "dashboard-toggle"); }
    }
    mb.maybeSpawnBootstrap(ws);
  } catch {
    vscode.window.showWarningMessage(tE("Project MAP 자동 생성 모듈이 아직 배포되지 않았어요(구버전 브릿지) — 브릿지 업데이트 후 다시 켜거나 수동으로: " + bridgeCmd("scope-map.js") + " <저장소> bootstrap. 그 외 3트랙 기능은 정상 동작합니다.", "The Project MAP auto-creation module is not deployed yet (old bridge runtime) — update the bridge and re-enable, or run manually: " + bridgeCmd("scope-map.js") + " <repo> bootstrap. All other 3-track features keep working."));
  }
}
// [구현검증 7차 지적 2 → 8차 지적 3·4 재구성] 기본 원칙/정찰 오버라이드 파일의 strict 판독 — 한 번 읽은 '동일
// 바이트'에서 신뢰(ok)와 데이터(o)를 함께 산출한다(별도 probe·로더의 시차로 '신뢰=참+기본값으로 축소된 데이터'가
// 한 푸시에 결합되던 공백 제거). 신뢰 규칙: 부재(ENOENT)=기본값이 정본(정상) / 파싱 실패·루트 비객체·알려진 필드의
// 비문자열(의미 손상)=불신 — lib(loadBaseDirective/loadScoutBaseline)는 이들을 침묵으로 기본값 축소하므로,
// 불신 동안 웹뷰가 fill·잠금 해제·저장을 보류해 '가짜 기본값'이 사용자 값을 덮는 경로를 차단한다.
function readCanonFile(file: string, fields: string[]): { ok: boolean; o: any } {
  let raw: string;
  try { raw = fs.readFileSync(file, "utf8"); }
  catch (e: any) { return { ok: !!e && e.code === "ENOENT", o: {} }; }
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: false, o: {} };
    for (const f of fields) if (p[f] !== undefined && typeof p[f] !== "string") return { ok: false, o: {} };
    return { ok: true, o: p };
  } catch { return { ok: false, o: {} }; }
}
function loadBaseDirectiveSafe(lang?: Lang, profile?: string): { verifyBaseline: string; transmit: string; rejudge: string; overridden: boolean; readOk: boolean } {
  try {
    const lib = bridgeLib();
    if (lib && typeof lib.loadBaseDirective === "function") {
      // 병합 규칙은 정본(contract-lib loadBaseDirective의 pick)과 동일 — 문자열+trim 비어있지 않으면 오버라이드.
      // 언어는 호출자 스냅샷을 그대로 사용(9차 지적 2 — 파일·기본값·라벨이 같은 슬롯).
      const l: Lang = lang || loadLangExt();
      const file = typeof lib.baseDirectiveFileFor === "function" ? lib.baseDirectiveFileFor(l, profile) : path.join(BRIDGE_DIR, l === "ko" ? "base-directive.json" : `base-directive.${l}.json`);
      const r = readCanonFile(file, ["verifyBaseline", "transmit", "rejudge"]);
      // '수정됨' 배지 비교 기준도 같은 언어 슬롯의 기본값이어야 한다 — en 모드에서 한국어 기본값과 비교하면
      // 오버라이드가 없어도 전부 '수정됨'으로 오탐(Codex 검증 반영). 구 런타임(lang 이전)엔 baseDefaultsFor가 없어 폴백.
      const def = (typeof lib.baseDefaultsFor === "function" ? lib.baseDefaultsFor(l, profile) : lib.BASE_DEFAULTS) || {};
      const pick = (k: "verifyBaseline" | "transmit" | "rejudge") => (typeof r.o[k] === "string" && r.o[k].trim() ? r.o[k] : (def[k] || ""));
      const cur = { verifyBaseline: pick("verifyBaseline"), transmit: pick("transmit"), rejudge: pick("rejudge") };
      const overridden =
        cur.verifyBaseline !== def.verifyBaseline || cur.transmit !== def.transmit || cur.rejudge !== def.rejudge;
      return { ...cur, overridden, readOk: r.ok };
    }
  } catch {
    /* ignore */
  }
  // 런타임 lib 부재 — 저장·복원은 baseAvailable=false가 이미 전면 비활성(판독 축과 별개라 readOk는 참으로 둠)
  return { verifyBaseline: "", transmit: "", rejudge: "", overridden: false, readOk: true };
}

// [8차 지적 4] base 축 상태(기본 원칙·정찰 태도층·판독 신뢰)를 한 곳에서 조립 — strict 단일 판독(readCanonFile)의
// 신뢰와 데이터가 '같은 바이트'에서 나와 같은 푸시에 결속된다(probe/로더 분리 판독의 시차 공백 제거).
function computeBaseState(ws: string | null, contract: Contract, lang: Lang): { baseDirective: BridgeState["baseDirective"]; baseReadOk: boolean; scoutPrompt: BridgeState["scoutPrompt"] } {
  let b = loadBaseDirectiveSafe(lang);
  // P-12(사용자 지시 07-17): 카드는 '실제 주입되는 문안'을 보여준다 — 실효 프로필이 core면 core 캐논을
  // 표시(읽기 전용·편집은 무결성 문안 전용). 구버전 런타임(loadBaseDirective가 profile 미지원)이면
  // integrity 표시 유지(정직 저하 — 오작동 아님).
  let shownProfile = "integrity";
  let coreLocked = false; // 구런타임(프로필 축 이전)의 core 표시만 잠금 — 편집 개방(2026-08-05) 후 정상 경로는 편집 가능
  const effP = contract.harnessMode === "codex-codex" ? contract.codexVerifyProfile : contract.verifyProfile;
  if (effP === "core") {
    try {
      const lib = bridgeLib() as any;
      const supportsProfile = lib && Array.isArray(lib.VERIFY_PROFILES) && typeof lib.loadBaseDirective === "function";
      if (supportsProfile && lib.BASE_PROFILE_AXIS === true) {
        // 편집 개방: core도 전용 슬롯(오버라이드 병합·수정됨 배지·strict 판독)을 무결성과 같은 경로로 사용.
        // 기계 서식(판정 줄·지적 블록)은 코드 고정 상수가 전달 시 항상 동봉되므로 편집이 판독을 깨지 않는다.
        b = loadBaseDirectiveSafe(lang, "core");
        shownProfile = "core";
      } else {
        // capability 확인(구버전 loadBaseDirective(lang)는 2번째 인자를 조용히 무시 — integrity 표시 유지).
        const c = supportsProfile ? lib.loadBaseDirective(lang, "core") : null;
        if (c && typeof c.verifyBaseline === "string" && c.verifyBaseline.trim()) {
          b = { verifyBaseline: c.verifyBaseline, transmit: String(c.transmit || ""), rejudge: String(c.rejudge || ""), overridden: false, readOk: true };
          shownProfile = "core";
          coreLocked = true; // 구런타임 폴백=종전 읽기 전용(정직 저하)
        }
      }
    } catch { /* 구런타임 폴백 — integrity 문안 표시 */ }
  }
  let scoutOk = true;
  let sp: BridgeState["scoutPrompt"] = null;
  try {
    // 무폴더(ws 없음)는 정찰 태도층을 산출하지 않음 — ④칸도 그 창에선 숨김·저장 페이로드 제외(웹뷰 계약과 대칭).
    if (ws) {
      const lib = bridgeLib();
      if (lib && typeof lib.scoutBaselineDefaultFor === "function" && typeof lib.scoutBaselineFileFor === "function") {
        const rs = readCanonFile(lib.scoutBaselineFileFor(lang), ["baseline"]);
        scoutOk = rs.ok;
        const D = String(lib.scoutBaselineDefaultFor(lang) || "");
        const text = typeof rs.o.baseline === "string" && rs.o.baseline.trim() ? rs.o.baseline : D; // lib loadScoutBaseline 병합 규칙 동형
        const notes = scoutLedgerNotes(lang);
        sp = { baseline: text, overridden: text.trim() !== D.trim(), directive: scoutDirectiveText(lang), notes: [notes.header, notes.trusted, notes.reference, notes.disputed], version: String(lib.SCOUT_FORMAT_VERSION || "f1") };
      } else {
        // 구 런타임(helper 부재) — 정찰 정본을 신뢰 판독할 수 없음 = fail-closed(9차 지적 1: true로 두면
        // 3트랙에서 빈 bScout+저장 활성이 전역 기준선 삭제 경로를 재개방).
        scoutOk = false;
      }
    }
  } catch { sp = null; scoutOk = false; }
  // 정찰 파일 신뢰는 3트랙+ws일 때만 base 신뢰에 합성(2트랙·무폴더에선 bScout이 표시·저장 대상 아님)
  const scoutRelevant = !!ws && contract.scoutMode === "on";
  return {
    baseDirective: { verifyBaseline: b.verifyBaseline, transmit: b.transmit, rejudge: b.rejudge, overridden: b.overridden, profile: shownProfile, editable: !coreLocked },
    baseReadOk: b.readOk && (!scoutRelevant || scoutOk),
    scoutPrompt: sp,
  };
}

// P-12 v2.4: 보관함 카드 뷰 계산(순수 함수 — 테스트가 컴파일 산출물에서 추출 실행·의존성 없음).
// ★나이 기준=firstSeen★(구현검증 1차 blocker: lastSeen 기준이면 재발견이 나이를 되감아 40일 묵은 항목이
// D+1로 표시되며 30일 검토 기한을 회피) — firstSeen 부재·무효 시에만 lastSeen fallback.
function computeBacklogView(rawItems: any[], now: number): { caution: number; cautionDue: number; later: number; backlog: number; items: Array<{ id: string; tag: string; title: string; file: string; seenCount: number; ageDays: number; due: boolean; group: "due" | "later" | "backlog" }> } {
  const items = (rawItems || []).filter((i: any) => i && i.status === "open").map((i: any) => {
    const first = Date.parse(String(i.firstSeen || ""));
    const seen = Number.isFinite(first) ? first : Date.parse(String(i.lastSeen || ""));
    const ageDays = Number.isFinite(seen) ? Math.max(0, Math.floor((now - seen) / 86400000)) : 0;
    const seenCount = Number(i.seenCount) || 1;
    const tag = i.tag === "주의" ? "주의" : "백로그";
    const due = ageDays >= 30 || seenCount >= 3;
    // group=개요 어휘와 같은 세 묶음(2026-09-14 실보고: 개요의 '검토 기한 n'·'여유 m'을 눌러 와도 목록에서 어느 항목인지 구별 불가) —
    // 검토 기한(주의+기한)·여유(주의·기한 없음)·백로그(범위 밖 제안 — 개요 합산 밖). 카드는 이 묶음별로 제목을 달아 나열한다.
    const group: "due" | "later" | "backlog" = tag === "주의" ? (due ? "due" : "later") : "backlog";
    return { id: String(i.id), tag, title: String(i.title || ""), file: String(i.file || ""), seenCount, ageDays, due, group };
  }).sort((a, b) => (a.due === b.due ? b.ageDays - a.ageDays : (a.due ? -1 : 1)));
  // cautionDue: 표시 상한(30) 적용 전 전체 기준 — 개요의 '지금 정할 것' 합산은 잘린 목록이 아니라 전량으로 센다.
  // 표시 상한은 묶음마다(각 30) — 한 묶음(예: 오래된 백로그 30건)이 상한을 다 쓰면 다른 묶음(검토 기한 1건)이 목록에서 사라져 개요 버튼의 이동 목표가
  // 없어지던 반례(구현 검증 blocker 2026-09-14). 집계(cautionDue·later·backlog)는 전량 기준 그대로.
  const perGroup = (g: "due" | "later" | "backlog") => items.filter((x) => x.group === g).slice(0, 30);
  return { caution: items.filter((x) => x.tag === "주의").length, cautionDue: items.filter((x) => x.tag === "주의" && x.due).length, later: items.filter((x) => x.group === "later").length, backlog: items.filter((x) => x.tag === "백로그").length, items: [...perGroup("due"), ...perGroup("later"), ...perGroup("backlog")] };
}

// 재확인(증분 4b): 근거 재확인 장부 카드 뷰(순수 함수 — 테스트가 컴파일 산출물에서 추출 실행·의존성 없음).
// 상태 의미: pending=동결됨(발송 전) · dispatched=재확인 요청 발송됨 · resolved=원문 일치(경보 자동 해소) ·
// failed=불일치·무응답(태만 기록·경보 유지) · indeterminate=그 사이 파일 변경(판정 불가·태만 아님) ·
// outcome-unknown=호출 실패·중단(재발송 없음). 표시 전용 — 어떤 판정·게이트에도 쓰지 않는다.
// cleared=경고 자동 해소의 '표시 가능' 조건: 장부(브릿지 eventFullyResolved 공식 — 검증 가능분 전부 일치
// +실검증≥1, skipped는 판정 제외)만으로는
// 부족하다 — 종결 직후 강제 종료·ack 저장 실패면 경고가 아직 남아 있다(확인 검증 blocker 재등장).
// 그래서 미ack 이벤트 id 집합(unacked)과 결속: 일치했어도 그 경고가 미ack면 '반영 대기'로 구분 표시.
function computeChallengeView(recs: any[], now: number, unacked?: Set<string>): { open: number; cleared: number; kept: number; counts: Record<string, number>; items: Array<{ id: string; state: string; files: number; resolvedFiles: number; ageMin: number; cleared: boolean; matchedAll: boolean; warnOpen: boolean; eventId: string }>; ndEventIds: string[] } {
  const un = unacked || new Set<string>();
  const items = (recs || []).filter((r: any) => r && r.challengeId).map((r: any) => {
    const t = Date.parse(String(r.settledAt || r.dispatchedAt || r.createdAt || ""));
    const files = Array.isArray(r.files) ? r.files : [];
    const resolvedFiles = files.filter((f: any) => f && f.status === "resolved").length;
    const matchedAll = String(r.state) === "resolved" && files.length > 0 && resolvedFiles > 0
      && files.every((f: any) => f && (f.status === "resolved" || f.status === "skipped")); // 브릿지 eventFullyResolved와 동일 공식
    const warnOpen = un.has(String(r.eventId || "")); // 그 경고가 '지금도' 열려 있나(수동 ack·소멸 반영)
    return {
      id: String(r.challengeId), state: String(r.state || ""), files: files.length, resolvedFiles,
      ageMin: Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60000)) : 0,
      matchedAll, warnOpen,
      cleared: matchedAll && !warnOpen, // 실제 ack(또는 경고 소멸)와 결속된 해소만
      eventId: String(r.eventId || ""), // 경보(배너)와의 결속 키 — 재확인 불가 표시(보관함 채택 2026-08-11)
    };
  }).sort((a, b) => a.ageMin - b.ageMin);
  const counts: Record<string, number> = {};
  for (const it of items) counts[it.state] = (counts[it.state] || 0) + 1;
  const open = items.filter((x) => x.state === "pending" || x.state === "dispatched").length;
  const cleared = items.filter((x) => x.cleared).length;
  // kept='경고가 실제로 열려 있는' 종결분만(사용자가 수동 확인한 경고를 유지로 과대 표시 금지)
  const kept = items.filter((x) => x.state !== "pending" && x.state !== "dispatched" && !x.cleared && x.warnOpen).length;
  // ndEventIds: 표시 상한(10) 적용 전 전량 기준 — '재확인 불가(no-dispatch)' 경보 표시가 잘린 목록에 안 걸리게
  const ndEventIds = items.filter((x) => x.state === "no-dispatch" && x.eventId).map((x) => x.eventId);
  return { open, cleared, kept, counts, items: items.slice(0, 10), ndEventIds };
}

// 무결성 신호: 브릿지(verify-guard)가 '검증 미완' 등을 integrity.json에 기록 → 여기서 읽어 상태바/대시보드로 가시화.
// 단순 게이트(차단)로 끝내지 않고 사람에게 보이게 하는 채널의 소비자 쪽. 포맷은 contract-lib과 공유.
interface IntegrityEvent { id: string; ts?: string; kind?: string; severity?: string; detail?: string; detailKo?: string; detailEn?: string; ack?: boolean; session?: string; workspace?: string; repoKey?: string; sig?: string }
function readIntegrity(): IntegrityEvent[] {
  try { const d = JSON.parse(fs.readFileSync(INTEGRITY_FILE, "utf8")); return Array.isArray(d.events) ? d.events : []; } catch { return []; }
}
// 창 격리: integrity.json도 모든 창이 공유하는 한 파일이라, 필터 없이 보이면 '다른 창'의 검증 미완/근거의심
// 경보가 내 상태바·대시보드에 새어 보인다(phase와 같은 누수). 이 창 워크스페이스 것만 보여준다(표시 전용 — ack는
// id로 처리하므로 원본 목록은 안 건드림). 모든 appendIntegrityEvent 기록부가 workspace를 넣음.
function readVisibleIntegrity(ws: string | null): IntegrityEvent[] {
  if (!ws) return []; // 폴더 없는 빈 창 → 전역 경보 누수 차단
  // detail은 '기록 시점 언어'로 저장된 데이터 — 표시 소비자(상태바 툴팁·대시보드 배너)가 모두 이 함수를 거치므로,
  // 여기 한 곳에서 현재 언어로 현지화한 '복사본'을 준다(원본 integrity.json은 안 건드림 — ack는 id로 처리라 무관).
  const en = loadLangExt() === "en";
  // [HARNESS-STRUCTURE-2026-09-11 §B1 · ab-1] 저장소 결속 경보(citation-mismatch)는 현재 정찰 저장소 표식과 일치할 때만 보인다 —
  // 같은 폴더에서 정찰 대상이 바뀌면 이전 저장소의 인용 불일치가 새 저장소 화면에 새지 않는다. 표식 계산은 bridge 의 repoKeyOf(단일 산식).
  const rkNow = (() => { try { const CLr: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); return String(CLr.repoKeyOf(scoutTargetFor(ws).repo) || ""); } catch { return ""; } })();
  return readIntegrity()
    .filter((e) => !e.workspace || normWs(e.workspace) === normWs(ws))
    .filter((e) => e.kind !== "citation-mismatch" || (!!rkNow && String(e.repoKey || "") === rkNow))
    .map((e) => ({ ...e, detail: localizeIntegrityDetail(e, en) }));
}

// ── 탭2 검증 통계: verdicts.jsonl(append-only)을 읽어 기간별 분포·전환·히트맵으로 집계 ──
// 순수 집계는 verify-stats.ts의 computeVerifyStats로 분리(extension·테스트가 '같은 함수'를 쓴다 — 미러 복제 제거). 여기선 파일을 읽어 넘기기만 한다.
function readVerifyStats(ws: string | null, now = Date.now()) {
  if (!ws) return computeVerifyStats("", now, ws, normWs); // 폴더 없는 빈 창 → 다른 폴더 통계 누수 차단(readVisibleIntegrity와 같은 정책 — 프로젝트별 원칙)
  let raw = "";
  try { raw = fs.readFileSync(VERDICTS_FILE, "utf8"); } catch { /* 아직 검증 기록 없음 → 빈 통계 */ }
  return computeVerifyStats(raw, now, ws, normWs);
}
// 정찰(3트랙) 비용 판독 — scout-usage.jsonl(러너·ping이 append) → 28일 정찰 방식별 합계. 프로젝트별 원칙 동일.
function readScoutCosts(ws: string | null, now = Date.now()): ScoutCosts {
  if (!ws) return computeScoutCosts("", now, "", normWs);
  let raw = "";
  try { raw = fs.readFileSync(MAP_USAGE_FILE, "utf8"); } catch { /* 아직 기록 없음 */ }
  // P1: 지도 기록의 workspace는 '정찰 대상' — 세션 폴더가 아니라 대상 레포 기준으로 걸러야 실측과 일치
  return computeScoutCosts(raw, now, scoutTargetFor(ws).repo, normWs);
}

// P10 실행 잠금 관찰. 고정 시간으로 중단을 추측하지 않고, 같은 runId의 소유 프로세스가
// 확실히 살아 있거나 ESRCH로 죽은 경우만 구분한다. 권한·플랫폼상 확인 불가는 별도 상태다.
function observeMapRunLock(repoKey: string): RunLockObservation {
  const file = path.join(BRIDGE_DIR, "map-enrich", repoKey + ".run.funlock");
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); }
  catch (e: any) { return { state: e && e.code === "ENOENT" ? "absent" : "unreadable", runId: null }; }
  let lock: any;
  try { lock = JSON.parse(raw); } catch { return { state: "damaged", runId: null }; }
  if (!lock || typeof lock !== "object" || Array.isArray(lock) || !Number.isSafeInteger(lock.pid) || lock.pid <= 0
    || typeof lock.token !== "string" || !lock.token) return { state: "damaged", runId: null };
  const runId = lock.runId == null ? null : String(lock.runId);
  if (runId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(runId))
    return { state: "damaged", runId: null };
  try { process.kill(lock.pid, 0); return { state: "alive", runId }; }
  catch (e: any) { return { state: e && e.code === "ESRCH" ? "dead" : "owner-unverified", runId }; }
}
function ackIntegrity(ids: string[] | "all"): boolean {
  return withIntegrityLockExt(() => {
  const events = readIntegrity();
  const set = ids === "all" ? null : new Set(ids);
  for (const e of events) { if (!set || set.has(e.id)) e.ack = true; }
  return atomicWrite(INTEGRITY_FILE, JSON.stringify({ events }));
  });
}
// 모델 '계열' 판정(modelFamily)은 brain-intent.ts로 이동 — 확장·intent 격자·테스트가 같은 정본을 import(사본 드리프트 방지).
// 두뇌 drift(모델 계열/추론 어긋남)를 integrity 채널에 reconcile → 기존 상태바·배너·확인(ack) 파이프라인 재사용.
// 안정 sig로 같은 drift는 재발행 안 함(확인 후 sig 안 바뀌면 안 다시 뜸), 해소된 미확인 신호는 제거. kind="brain-drift".
function syncBrainDrift(ws: string | null, drifts: { sig: string; detail: string; detailKo?: string; detailEn?: string }[]): void {
  withIntegrityLockExt(() => { // P1-② — read~write 한 임계(브릿지·훅과 겹칠 때 경고 유실 방지)
  if (!ws) return;
  const KIND = "brain-drift";
  const events = readIntegrity() as any[];
  const wsMatch = (e: any) => !e.workspace || normWs(e.workspace) === normWs(ws);
  const curSigs = new Set(drifts.map((d) => d.sig));
  // 이 ws의 brain-drift 중 '현재도 유효한 sig'만 보존(ack·id 유지) → 해소/구식 제거. 타 kind·타 ws는 보존.
  const kept = events.filter((e) => e.kind !== KIND || !wsMatch(e) || curSigs.has(e.sig));
  const present = new Set(kept.filter((e) => e.kind === KIND && wsMatch(e)).map((e) => e.sig));
  for (const d of drifts) {
    if (present.has(d.sig)) continue; // 이미 기록됨(ack 유지) → 재발행 안 함
    kept.push({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ack: false, ts: new Date().toISOString(), session: "", workspace: ws, kind: KIND, severity: "warning", detail: d.detail, detailKo: d.detailKo, detailEn: d.detailEn, sig: d.sig });
  }
  if (kept.length !== events.length || kept.some((e, i) => e !== events[i])) atomicWrite(INTEGRITY_FILE, JSON.stringify({ events: kept.slice(-50) }));
  });
}
let lastDriftSync = 0;
// 두뇌 drift 계산 + integrity 동기화 — computeState(대시보드)·상태바 render() 양쪽에서 호출(대시보드를 안 열어도 상태바에 뜨게).
// 잦은 render에서 트랜스크립트 과다 read를 막기 위해 1.5s throttle. (Claude=모델 어긋남만 / Codex=모델·생각강도)
function syncBrainDriftFor(ws: string | null): void {
  if (!ws) return;
  const now = Date.now();
  if (now - lastDriftSync < 1500) return;
  lastDriftSync = now;
  try {
    // 두뇌 drift는 '의도한 값 vs 최근 실제값' 불일치만 본다. ⚠ Claude의 실제 런타임 '생각강도'는 어디에도 기록되지 않아 비교가 불가능 →
    // Claude는 '모델' 어긋남만 본다(생각강도는 탐지 안 함). 생각강도 비교는 그 값이 rollout에 기록되는 Codex에서만 한다.
    // ★프로젝트별 의도(intent): Claude Code의 /model은 '전역' settings.json에 저장돼, 다른 프로젝트 창의 /model이 이 폴더의
    //  '설정값'을 바꿔버린다(P1=fable·P2=opus 동시 사용 시 P2에 구조적 거짓경고 — 사용자 실측 2026-07-04). 그래서 설정 파일이 아니라
    //  '이 폴더의 현재 대화 자신이 기록한 마지막 /model'을 의도로 삼고, 없으면 '대화 시작 전에 정해져 있던 설정'만 인정한다
    //  (대화 도중 바뀐 전역 설정은 다른 창 소행일 수 있어 비교 skip — 과소경고는 허용, 거짓경고는 불허).
    // ★워크스페이스 격리(cwd 필터): intent·actual 모두 '이 폴더의 같은 대화'에서 읽는다(형제 폴더의 답/선택이 새지 않게).
    const ccT = ws ? currentTranscriptForWs(ws) : null;      // 이 폴더의 현재(또는 최근) 대화 transcript
    let claudeCur = "", cbModel = "";                        // 실제 답 모델 / 이 폴더 기준 '의도한' 모델
    let ccIntentTs = 0;                                      // 그 의도를 '언제 골랐나'(선택 사건 시각 — 경고 신원에 포함)
    if (ccT) {
      const scan = scanCcTranscriptForProject(ccT, ws);      // 논리 프로젝트+명시된 실제 작업 폴더의 /model·실제 답
      claudeCur = scan.actual && Date.now() - scan.actual.ts < DRIFT_FRESH_MS ? scan.actual.model : ""; // 신선한 답만(옛 답 거짓 drift 차단)
      const attr = readCcIntentFor(ws);                      // 이 프로젝트에 '포커스 귀속'된 선택(UI 피커 포함) — cmd와 최신 ts 승리
      let settingsMtime: number | null = null, sessionStart: number | null = null;
      if (!scan.cmd && !attr) {                              // 폴백 재료: '대화 시작 전 설정'인지 판정(후보가 전무할 때만 필요)
        try { settingsMtime = fs.statSync(claudeSettingsFile()).mtimeMs; } catch { settingsMtime = null; }
        try { sessionStart = parseSessionStartTs(readHead(ccT, 65536)); } catch { sessionStart = null; }
      }
      const intent = resolveCcIntent(
        scan.cmd ? scan.cmd.model : null, scan.cmd ? scan.cmd.ts : null,
        attr ? attr.model : null, attr ? attr.ts : null,
        readClaudeSettingsModel(), settingsMtime, sessionStart,
      );
      cbModel = intent ? intent.model : "";                  // 의도 산출 불가 → 빈값 → 아래 cf&&cfc 가드로 비교 skip
      // 선택 사건 시각 = 이긴 후보의 ts(settings 폴백은 파일 mtime — 재선택 없이는 불변이라 안정).
      // ⚠ 원천 값을 절대 가공하지 않는다(정수화 금지 — 검증 blocker): sig는 문자열 전문 비교라, 반올림
      // 등으로 값이 1이라도 달라지면 업데이트 전 확인(ack)한 같은 선택의 경고가 새 사건으로 재발행된다.
      // settings 폴백의 mtimeMs 소수점은 표시 폴백 정규식(@[0-9.]+)이 흡수한다.
      ccIntentTs = !intent ? 0 : intent.source === "command" ? (scan.cmd ? scan.cmd.ts : 0) : intent.source === "attributed" ? (attr ? attr.ts : 0) : (settingsMtime || 0);
    }
    const links = loadLinks();
    const mode = loadContract(ws).harnessMode;
    const pref: any = modelPrefForMode(links, ws, mode).pref;
    const rawLink = workspaceLink(links, ws);
    const link = verifierLinkForMode(rawLink, mode);
    let mModel = "", mEffort = "", iModel = "", iEffort = "", iBaseModel = "", iBaseEffort = "";
    // 연결된 코덱스 rollout의 '이 폴더 마지막 turn'이 오래됐으면(stale) 비교하지 않는다 — 옛 세션의 마지막 모델/생각강도가
    // 거짓 drift를 내는 것 방지(cc의 신선도 정책과 대칭). 신선도는 파일 mtime이 아니라 rollout 내부 turn 시각(sm.ts)으로 판정
    // → 파일이 외부 요인으로 touch돼도 stale 세션이 fresh처럼 보이지 않음. 지금 검증에 쓰는 세션이면 turn이 신선해 정상 비교.
    if (link && link.codexSession) {
      const f = findRolloutById(link.codexSession);
      if (f) {
        const sm = sessionModelMetaForProject(f, ws); // 논리 프로젝트와 계약에 지정된 실제 작업 폴더 중 최신값
        const t = Date.parse(sm.ts || "");
        if (Number.isFinite(t) && Date.now() - t < DRIFT_FRESH_MS) { mModel = sm.model; mEffort = sm.effort; }
      }
    }
    if (rawLink && rawLink.implementerSession) {
      const f = findRolloutById(rawLink.implementerSession);
      if (f) {
        const sm = sessionModelMetaForProject(f, ws), t = Date.parse(sm.ts || "");
        if (Number.isFinite(t) && Date.now() - t < DRIFT_FRESH_MS) { iModel = sm.model; iEffort = sm.effort; }
        let iSignalTs = Number.isFinite(t) ? t : 0;
        const active = codexImplementerActiveMeta(rawLink.implementerSession, ws);
        if (active && (Date.parse(active.ts) || 0) >= iSignalTs) {
          if (active.model) iModel = active.model;
          if (active.effort) iEffort = active.effort;
          iSignalTs = Date.parse(active.ts) || iSignalTs;
        }
        const selected = sessionSelectedMetaForProject(f, ws);
        if (selected && (Date.parse(selected.ts) || 0) >= iSignalTs && Date.now() - (Date.parse(selected.ts) || 0) < DRIFT_FRESH_MS) {
          if (selected.model) iModel = selected.model;
          if (selected.effort) iEffort = selected.effort;
        }
        const first = firstImplementerMetaForProject(rolloutAccFor(f).metaHistory, ws, Date.parse(rawLink.implementerLinkedAt || ""));
        iBaseModel = first.model; iBaseEffort = first.effort;
      }
    }
    // 공식 훅 입력에서 effort가 비어도 첫 실제 구현 응답의 turn_context를 기준선으로 1회 보충한다.
    // 이후에는 절대 덮지 않아 모델·추론강도 변경이 drift로 남는다.
    if (mode === "codex-codex" && rawLink?.implementerSession && ((!rawLink.implementerModel && iBaseModel) || (!rawLink.implementerEffort && iBaseEffort))) {
      if (backfillImplementerBaseline(ws, rawLink.implementerSession, iBaseModel, iBaseEffort)) {
        if (!rawLink.implementerModel) rawLink.implementerModel = iBaseModel;
        if (!rawLink.implementerEffort) rawLink.implementerEffort = iBaseEffort;
      }
    }
    // detailKo/detailEn 동시 저장 — 표시(readVisibleIntegrity)가 '그때그때 현재 언어'를 고른다(기록 시점 언어 고정 방지). detail은 구버전 판독 폴백.
    const bd: { sig: string; detail: string; detailKo: string; detailEn: string }[] = [];
    const bothD = (sig: string, ko: string, en: string) => bd.push({ sig, detail: tE(ko, en), detailKo: ko, detailEn: en });
    // Claude: 별칭(opus)↔정식ID(claude-opus-4-8)는 namespace가 달라 modelFamily 계열로 비교(둘 다 알 때만 → 빈값 오탐 방지).
    const cf = modelFamily(cbModel), cfc = modelFamily(claudeCur);
    // 경고 신원(sig)에 '선택 사건 시각'을 포함(사용자 실측 2026-08-04): 같은 조합(fable!opus)의 확인(ack)된
    // 기록이 남아 있으면 이후 같은 어긋남을 몇 번 다시 골라도 재발행이 억제됐다 — 제3의 모델을 골라 조합이
    // 바뀌어야만 옛 기록이 정리돼 되살아나는 함정. 시각을 넣으면 '모델을 다시 고른' 행위마다 새 사건이 되고,
    // 같은 선택 안에서는 종전대로 확인 후 조용하다(스팸 아님 — 선택 1회당 경고 1회).
    if (cf && cfc && cf !== cfc) bothD(`cc-model:${cf}!${cfc}@${ccIntentTs}`, `Claude: 설정한 모델은 '${cf}'인데 최근 답한 모델은 '${cfc}'예요. 고른 모델이 아직 안 먹었을 수 있어요(앱에서 모델을 다시 선택).`, `Claude: configured model is '${cf}' but the latest answer used '${cfc}'. Your selection may not have taken effect yet (re-select the model in the app).`);
    // Codex: pref와 rollout이 같은 slug 어휘라 정규화 raw 비교(modelFamily는 Claude 계열 전용이라 gpt-*를 ""로 떨궈 영영 못 잡음).
    const xm = (pref.model || "").trim().toLowerCase(), xmc = (mModel || "").trim().toLowerCase();
    if (xm && xmc && xm !== xmc) bothD(`cx-model:${xm}!${xmc}`, `코덱스: 설정한 모델은 '${pref.model}'인데 최근 답한 모델은 '${mModel}'예요. 바꾼 게 다음 답부터 반영될 수 있어요.`, `Codex: configured model is '${pref.model}' but the latest answer used '${mModel}'. The change may apply from the next answer.`);
    if (pref.reasoning && mEffort && pref.reasoning !== mEffort) bothD(`cx-effort:${pref.reasoning}!${mEffort}`, `코덱스: 설정한 생각강도는 '${pref.reasoning}'인데 최근 답은 '${mEffort}'였어요. 바꾼 게 다음 답부터 반영될 수 있어요.`, `Codex: configured reasoning is '${pref.reasoning}' but the latest answer used '${mEffort}'. The change may apply from the next answer.`);
    const ie = String(rawLink?.implementerModel || "").trim().toLowerCase(), ia = String(iModel || "").trim().toLowerCase();
    const ir = String(rawLink?.implementerEffort || "").trim().toLowerCase(), ira = String(iEffort || "").trim().toLowerCase();
    if (mode === "codex-codex" && ie && ia && ie !== ia) bothD(`ci-model:${ie}!${ia}`, `구현 코덱스: 자동 고정 당시 모델은 '${rawLink.implementerModel}'인데 현재 세션 선택은 '${iModel}'이에요. 사용자가 의도한 변경인지 확인하세요.`, `Implementer Codex: the model at automatic pinning was '${rawLink.implementerModel}', but the current session selection is '${iModel}'. Confirm that the user intended this model change.`);
    if (mode === "codex-codex" && ir && ira && ir !== ira) bothD(`ci-effort:${ir}!${ira}`, `구현 코덱스: 자동 고정 당시 생각강도는 '${rawLink.implementerEffort}'인데 현재 세션 선택은 '${iEffort}'예요. 사용자가 의도한 변경인지 확인하세요.`, `Implementer Codex: reasoning at automatic pinning was '${rawLink.implementerEffort}', but the current session selection is '${iEffort}'. Confirm that the user intended this reasoning change.`);
    syncBrainDrift(ws, bd);
  } catch { /* best-effort */ }
}
// 정찰 구조 안내 — 대시보드와 별개 viewType의 '정적' 새탭(사용자 요청 2026-07-08: 색상 카드 구조도+상세 설명).
// enableScripts:false + 좁은 CSP(스크립트 원천 차단 — 안내문에 동적 상태 없음·닫으면 끝·직렬화 불요).
function openReconGuide(): void {
  const panel = vscode.window.createWebviewPanel("codexBridgeReconGuide", tE("정찰 구조 안내", "Recon Structure Guide"), vscode.ViewColumn.Beside, { enableScripts: false });
  const card = (color: string, badge: string, nameKo: string, nameEn: string, rows: [string, string][]) =>
    `<div class="card" style="border-top:3px solid ${color}"><div class="cbadge" style="color:${color}">${badge}</div><h2>${tE(nameKo, nameEn)}</h2>${rows.map(([k, v]) => `<div class="crow"><b>${k}</b><span>${v}</span></div>`).join("")}</div>`;
  panel.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:18px;max-width:980px}
h1{font-size:16px} h2{font-size:13px;margin:6px 0} .sub{color:var(--vscode-descriptionForeground);font-size:12px}
.flow{display:grid;grid-template-columns:1fr 22px 1fr 22px 1fr 22px 1fr;gap:4px;align-items:stretch;margin:14px 0}
.card{background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-panel-border);border-radius:6px;padding:10px;font-size:12px}
.cbadge{font-size:15px} .crow{display:flex;gap:6px;margin:3px 0;font-size:11.5px} .crow b{min-width:52px;color:var(--vscode-descriptionForeground);font-weight:600}
.arrow{align-self:center;text-align:center;color:var(--vscode-descriptionForeground);font-size:15px}
.faq{margin-top:16px;border-top:1px dashed var(--vscode-panel-border);padding-top:10px;font-size:12px}
.faq b{display:block;margin-top:8px}
.vrel{margin-top:14px;padding:10px;border:1px dashed var(--vscode-panel-border);border-radius:6px;font-size:12px}
</style></head><body>
<h1>${tE("정찰(3트랙) — 구조와 흐름", "Recon (3-track) — structure & flow")}</h1>
<div class="sub">${tE("구현↔검증(2트랙)에 더해지는 세 번째 축. 아래 4단계는 왼쪽에서 오른쪽으로 흐르고, 승인 없이도 전부 자동으로 굴러갑니다 — 👤 단계만 '원할 때' 쓰는 선택입니다.", "The third axis added to implement↔verify (2-track). The 4 steps flow left to right and run automatically without approvals — only the 👤 step is optional, used when you want it.")}</div>
<div class="flow">
${card("#3ca89a", "⚙", "변경 감지", "Change sensing", [[tE("무엇", "what"), tE("지금 고치는 파일 + 예전에 같이 바뀌던 파일 힌트", "files you're editing + hints of files that changed together before")],[tE("누가", "who"), tE("기계(확장) — 자동", "machine (extension) — automatic")], [tE("비용", "cost"), tE("0 · LLM 없음 · 전부 로컬", "0 · no LLM · all local")], [tE("저장", "store"), tE("표시만(대시보드)", "display only (dashboard)")]])}
<div class="arrow">→</div>
${card("#9a6cdc", "⚡", "영향지도", "Impact map", [[tE("무엇", "what"), tE("이 변경이 어디까지 번질지 미리보기(확인 목록)", "a preview/checklist of how far the change reaches")], [tE("누가", "who"), tE("정찰 LLM — 직접 또는 자동 지시로 실행", "scout LLM — run directly or via auto-directive")], [tE("비용", "cost"), tE("Claude 정찰=별도 과금 없음(쓰시던 Claude 사용량 범위) · DeepSeek 정찰은 키 등록 시(=동의) · Codex 정찰은 쓰시는 Codex 계정 사용량 범위 — 기본 담당은 모드 따라(클로드-코덱스=Claude · 코덱스-코덱스=Codex)", "Claude scout = no separate billing (within the Claude usage you already have) · DeepSeek scout only with a key (=consent) · Codex scout within your existing Codex account usage — the default follows the mode (Claude↔Codex = Claude · Codex↔Codex = Codex)")], [tE("저장", "store"), tE("보관함(최근 30장) → 영향지도 카드", "archive (last 30) → impact-map card")]])}
<div class="arrow">→</div>
${card("#3ca89a", "⚙", "관찰 일지", "Field journal", [[tE("무엇", "what"), tE("지도의 제안이 검증을 지나며 맞음/틀림으로 자동 분류", "map suggestions auto-classified right/wrong through verification")], [tE("누가", "who"), tE("자동 — 검증 대화에 편승(추가 LLM 호출 0)", "automatic — rides the verify chat (0 extra LLM calls)")], [tE("신분", "states"), tE("미검증 → 검증됨(다음 정찰 자료에 우선 동봉) / 틀림 판명 — 반박 뒤 재확인(사람 1회·검증 2회)이 쌓이면 복권", "unverified → verified (prioritized in future scout packages) / disputed — rehabilitated if re-confirmed after (1 human / 2 verify)")], [tE("개입", "override"), tE("선택: 직접 확인·정정, 고정·차단, 교범 기록", "optional: confirm/correct, pin/ban, manual export")]])}
<div class="arrow">→</div>
${card("#d9a441", "👤", "확정 교범", "Field manual", [[tE("무엇", "what"), tE("도장 찍은 결합만 저장소 문서(docs/MAP.md)로", "only stamped couplings become repo docs (docs/MAP.md)")], [tE("누가", "who"), tE("사람 — 원할 때만(선택)", "human — only when you want (optional)")], [tE("효과", "effect"), tE("다음 정찰·검증의 확정 지식 입력", "trusted input for future recon & verification")], [tE("없으면?", "if absent"), tE("아무 문제 없음 — ①~③은 그대로 자동", "totally fine — ①–③ keep running automatically")]])}
</div>
<div class="vrel">${tE("<b>검증(2트랙)과의 관계</b> — 구현 담당(모드에 따라 Claude 또는 구현 Codex)이 코드를 바꾸면 검증 Codex가 검증합니다(기존 2트랙). 정찰은 그 앞뒤에 붙습니다: 바꾸기 전 ②가 '어디를 확인해야 하나'를 주고, 검증이 끝나면 그 결과가 ③에 자동으로 쌓여 다음 ②가 더 똑똑해집니다. 검증이 지켜야 할 경계(⑤ 수칙서)는 당신의 승인 도장으로만 바뀌고, 코어는 항상·서고는 관련분만 다음 검증에 실립니다.", "<b>Relation to verification (2-track)</b> — the implementer (Claude, or an implementer Codex, depending on the mode) changes code and a verifier Codex verifies it (the existing 2 tracks). Recon wraps around it: before a change, ② tells you what to check; after verification, results accrue into ③ so the next ② gets smarter. The bounds verification must respect (⑤ rulebook) change only with your approval stamp; the core rides along always, the archive only when relevant.")}</div>
<h1 style="margin-top:20px">${tE("전체 배선도 — 무엇이 무엇을 만들고, 사람은 어디서 개입하나", "Full wiring diagram — what produces what, and where humans step in")}</h1>
<div class="sub">${tE("실선=자동 흐름 · 점선=피드백(다음 정찰·검증이 더 똑똑해지는 경로) · ⚙ 자동(AI 없음) · ⚡ AI 호출 · 👤 사람 선택", "solid = automatic flow · dashed = feedback (how the next recon/verification gets smarter) · ⚙ auto (no AI) · ⚡ AI call · 👤 human optional")}</div>
<svg viewBox="0 0 960 500" style="width:100%;max-width:960px;border:1px solid var(--vscode-panel-border);border-radius:8px;background:var(--vscode-editorWidget-background);margin:8px 0" xmlns="http://www.w3.org/2000/svg">
  <defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="currentColor"/></marker></defs>
  <style>text{font-family:inherit;fill:var(--vscode-foreground)} .bx{fill:var(--vscode-editor-background);stroke-width:1.6;rx:8} .t1{font-size:12px;font-weight:700} .t2{font-size:10px;opacity:.8} .lb{font-size:9.5px;opacity:.75} .ln{stroke:var(--vscode-descriptionForeground);stroke-width:1.4;fill:none;color:var(--vscode-descriptionForeground)} .fb{stroke-dasharray:5 4}</style>
  <rect class="bx" x="14" y="30" width="120" height="52" stroke="#7f8c9b"/><text class="t1" x="26" y="50">${tE("👨‍💻 작업", "👨‍💻 Your work")}</text><text class="t2" x="26" y="66">${tE("파일 수정·플랜", "edits · plans")}</text>
  <rect class="bx" x="170" y="30" width="140" height="52" stroke="#3ca89a"/><text class="t1" x="182" y="50">${tE("⚙ ① 변경 감지", "⚙ ① Sensing")}</text><text class="t2" x="182" y="66">${tE("확장이 자동 관찰", "extension watches")}</text>
  <rect class="bx" x="346" y="18" width="160" height="76" stroke="#3ca89a"/><text class="t1" x="358" y="38">${tE("📦 증거 꾸러미", "📦 Evidence pack")}</text><text class="t2" x="358" y="54">${tE("바뀐 내용·참조·과거 힌트", "diff · refs · history hints")}</text><text class="t2" x="358" y="68">${tE("+ 일지 검증분 + 교범", "+ verified journal + manual")}</text><text class="t2" x="358" y="82">${tE("(자동 조립·민감정보 제외)", "(auto-built · secrets excluded)")}</text>
  <rect class="bx" x="542" y="22" width="160" height="68" stroke="#9a6cdc"/><text class="t1" x="554" y="42">${tE("⚡ ② 정찰 AI", "⚡ ② Scout AI")}</text><text class="t2" x="554" y="58">${tE("기본=모드별(Claude/Codex)", "default: per mode")}</text><text class="t2" x="554" y="72">${tE("셋 중 선택 · DeepSeek=키", "any of 3 · DeepSeek: key")}</text>
  <rect class="bx" x="728" y="30" width="120" height="52" stroke="#9a6cdc"/><text class="t1" x="740" y="50">${tE("🗺 영향지도", "🗺 Impact map")}</text><text class="t2" x="740" y="66">${tE("어디까지 번지나", "how far it reaches")}</text>
  <rect class="bx" x="868" y="30" width="72" height="52" stroke="#7f8c9b"/><text class="t1" x="878" y="50">${tE("👁 게시판", "👁 Board")}</text><text class="t2" x="878" y="66">${tE("열람 전용", "read-only")}</text>
  <line class="ln" x1="134" y1="56" x2="166" y2="56" marker-end="url(#ah)"/><line class="ln" x1="310" y1="56" x2="342" y2="56" marker-end="url(#ah)"/><line class="ln" x1="506" y1="56" x2="538" y2="56" marker-end="url(#ah)"/><line class="ln" x1="702" y1="56" x2="724" y2="56" marker-end="url(#ah)"/><line class="ln" x1="848" y1="56" x2="864" y2="56" marker-end="url(#ah)"/>
  <rect class="bx" x="60" y="150" width="250" height="56" stroke="#d97a7a"/><text class="t1" x="72" y="170">${tE("🚧 플랜 게이트", "🚧 Plan gate")}</text><text class="t2" x="72" y="186">${tE("플랜 확정 전 지도 신선도 확인(3트랙 기본 켜짐)", "map freshness before plan exit (3-track default on)")}</text><text class="t2" x="72" y="199">${tE("낡으면 '지도부터' 안내(2회 상한) · 미준비면 통과", "stale: 'map first' (max 2) · passes if scout not ready")}</text>
  <path class="ln" d="M 74 82 C 74 110 80 130 100 150" marker-end="url(#ah)"/>
  <path class="ln fb" d="M 150 150 C 150 122 132 100 120 86" marker-end="url(#ah)"/><text class="lb" x="156" y="120">${tE("낡음 → 정찰 재요청", "stale → re-run recon")}</text>
  <rect class="bx" x="366" y="150" width="230" height="56" stroke="#2f6fb3"/><text class="t1" x="378" y="170">${tE("🔍 Codex 검증 ⚡ (기존 2트랙)", "🔍 Codex verify ⚡ (2-track)")}</text><text class="t2" x="378" y="186">${tE("관련 항목 우선(없으면 기본 동봉+고지)", "relevant first (else default attach + notice)")}</text><text class="t2" x="378" y="199">${tE("통과+실제 파일 인용 → '확인' 신호", "pass + real file citations → 'confirm' signal")}</text>
  <path class="ln" d="M 728 76 L 714 76 L 714 100 L 560 100 L 560 148" marker-end="url(#ah)"/><text class="lb" x="566" y="116">${tE("동봉", "attach")}</text>
  <rect class="bx" x="700" y="116" width="240" height="80" stroke="#c98a2b"/><text class="t1" x="712" y="136">${tE("📜 ⑤ 수칙서(검증 경계) 👤", "📜 ⑤ Rulebook (verify bounds) 👤")}</text><text class="t2" x="712" y="152">${tE("후보: 정정 원문·검증 답·직접 입력·정리 담당", "from corrections·verdicts·manual·curator")}</text><text class="t2" x="712" y="166">${tE("→ 병합 초안 → 👤 승인(코어·서고 두 도장)", "→ merged draft → 👤 approve (2 stamps)")}</text><text class="t2" x="712" y="180">${tE("코어=항상 · 서고=관련분만 → 검증에 동봉", "core: always · archive: relevant → verify")}</text>
  <line class="ln" x1="696" y1="160" x2="600" y2="160" marker-end="url(#ah)"/><text class="lb" x="612" y="156">${tE("수칙 동봉", "rules attach")}</text>
  <line class="ln" x1="600" y1="184" x2="696" y2="184" marker-end="url(#ah)"/><text class="lb" x="606" y="197">${tE("답에서 후보 회수", "harvest candidates")}</text>
  <rect class="bx" x="400" y="226" width="160" height="52" stroke="#7f8c9b"/><text class="t1" x="412" y="246">${tE("🗣 당신의 정정", "🗣 Your correction")}</text><text class="t2" x="412" y="262">${tE("버튼·대행 기록 → 일지", "button · CLI note → journal")}</text><text class="t2" x="412" y="274">${tE("정정 원문 → 수칙서 후보", "quote → rulebook candidate")}</text>
  <line class="ln" x1="480" y1="278" x2="480" y2="296" marker-end="url(#ah)"/>
  <line class="ln" x1="580" y1="206" x2="580" y2="296" marker-end="url(#ah)"/><text class="lb" x="588" y="240">${tE("확인/반박", "confirm/refute")}</text>
  <rect class="bx" x="360" y="300" width="400" height="88" stroke="#3ca89a"/><text class="t1" x="372" y="320">${tE("📔 ③ 관찰 일지 — 자동 기억(이 PC)", "📔 ③ Field journal — auto memory (this PC)")}</text>
  <text class="t2" x="372" y="338">${tE("✚ 제안(지도가 발견) ▶ 동봉(자료에 실림) ✔ 확인(검증이 인정) ✖ 반박(틀림 판명)", "✚ proposed (map) ▶ attached (pack) ✔ confirmed (verify) ✖ disputed")}</text>
  <text class="t2" x="372" y="354">${tE("신분: 미검증(참고) → 검증됨(다음 정찰에 동봉) / 틀림 판명(제외 — 재확인 시 복권)", "states: unverified → verified (feeds scout) / disputed (excluded, may return)")}</text>
  <text class="t2" x="372" y="370">${tE("👤 개입(선택): 직접 확인·정정 / 고정·차단 — 안 눌러도 자동 운용", "👤 optional: confirm/correct / pin/ban — automatic when untouched")}</text>
  <path class="ln" d="M 840 82 L 840 100 L 952 100 L 952 344 L 764 344" marker-end="url(#ah)"/><text class="lb" text-anchor="end" x="946" y="330">${tE("발견을 제안으로", "findings → proposals")}</text>
  <rect class="bx" x="728" y="420" width="220" height="60" stroke="#d9a441"/><text class="t1" x="740" y="440">${tE("📕 ④ 확정 교범 👤", "📕 ④ Field manual 👤")}</text><text class="t2" x="740" y="456">${tE("도장 찍은 항목만 저장소 문서로", "only stamped items → repo doc")}</text><text class="t2" x="740" y="470">${tE("1회 도장·저절로 안 쌓임·수칙서와 별개", "one stamp · never piles up · ≠ rulebook")}</text>
  <path class="ln" d="M 740 388 C 745 400 750 410 760 418" marker-end="url(#ah)"/><text class="lb" x="766" y="404">${tE("👤 도장(선택)", "👤 stamp (optional)")}</text>
  <path class="ln fb" d="M 728 450 L 336 450 L 336 104 L 380 104 L 380 96" marker-end="url(#ah)"/><path class="ln fb" d="M 360 344 L 336 344"/><text class="lb" text-anchor="end" x="330" y="236">${tE("검증된 일지·확정 교범 → 다음 꾸러미", "verified journal · manual → next pack")}</text>
</svg>
<div class="sub">${tE("한눈 요약: 지도(⚡ 1회)가 발견을 내고 → 검증이 그 발견을 채점하고 → 일지가 스스로 기억하고(틀림도 반박 뒤 재확인이 쌓이면 복권) → 확실해진 것만 당신이 도장 찍어 문서로 남깁니다. 수칙서(⑤)는 여러 경로의 후보를 모아 당신의 승인 도장으로만 검증 경계가 됩니다. 사람 개입은 직접 확인·정정, 고정·차단·도장, 수칙 승인, 게이트 스위치와 원할 때의 정찰 태도 편집뿐이며 전부 선택입니다.", "In one line: the map (one ⚡ call) makes findings → verification grades them → the journal remembers by itself (even 'wrong' entries rehabilitate on later re-confirms) → you stamp only what's proven into a doc. The rulebook (⑤) gathers candidates from several routes and becomes verification bounds only with your approval stamp. Human touchpoints—confirm/correct, pin/ban/stamp, rule approval, the gate switch, and optional scout-attitude editing—are all optional.")}</div>
<h1 style="margin-top:20px">${tE("프로젝트 유형별 — 기대할 수 있는 실효성", "By project type — what to realistically expect")}</h1>
<div class="sub">${tE("유형은 구조로 판단하세요(이름이 아니라). '참고 실측'은 이 도구를 만들며 그 유형에서 실제 운용해 확인한 사례입니다.", "Judge by structure, not by name. 'Reference run' notes where this tool was actually operated on that shape during development.")}</div>
<div class="types" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin:12px 0">
${card("#c95f6e", "🕸", "대형 서비스(그물형)", "Large service (web-like)", [[tE("구조", "shape"), tE("수많은 부품이 신경망처럼 얽혀 변경 하나가 멀리 번짐", "many parts intertwined — one change ripples far")], [tE("기대", "expect"), tE("최대 효과 — 번짐 예측(②)·과거 힌트(①)의 가치가 가장 큼", "highest value — ripple preview (②) & history hints (①) shine")], [tE("참고 실측", "reference run"), tE("대형 Python 챗봇 서비스에서 지도 생성·씨앗 추출 확인", "map generation & seeding verified on a large Python chat service")]])}
${card("#5b8dd9", "🧩", "라이브러리·모듈형", "Library / modular", [[tE("구조", "shape"), tE("부품 경계가 뚜렷 — 영향이 대체로 국소적", "clear part boundaries — impact mostly local")], [tE("기대", "expect"), tE("중간~높음 — '한쪽이 쓰고 다른 쪽이 읽는' 파일 짝·사본 동기화 놓침을 잘 잡음", "medium-high — catches writer/reader file pairs & copy-sync misses well")], [tE("참고 실측", "reference run"), tE("이 도구 자신(확장+브릿지+스크립트)이 이 형태로 상시 운용 중", "this tool itself (extension+bridge+scripts) runs on this shape daily")]])}
${card("#3ca89a", "📝", "문서·메모 폴더", "Docs / notes folder", [[tE("구조", "shape"), tE("변경 기록(버전 관리) 없음", "no change history (version control)")], [tE("기대", "expect"), tE("제한적 — 과거 힌트(①) 불가, 최근 수정 기준 지도(②)와 일지(③)만", "limited — no history hints (①); maps from recent edits (②) + journal (③) only")], [tE("참고 실측", "reference run"), tE("메모 폴더에서 무이력 지도 생성 확인", "historyless maps verified on a notes folder")]])}
${card("#d9a441", "🌱", "신생 프로젝트", "Young project", [[tE("구조", "shape"), tE("기록이 아직 얕음", "history still shallow")], [tE("기대", "expect"), tE("점증 — 처음엔 ①이 조용하고(표본 부족) ②③부터 가치, 기록이 쌓일수록 상승", "grows over time — ① quiet at first (few samples); value starts at ②③ and rises as records accrue")], [tE("참고 실측", "reference run"), tE("아직 별도 실증 없음(원리상 위 유형들의 초기 상태와 동일)", "no separate run yet (in principle the early state of the types above)")]])}
</div>
<div class="sub">${tE("공통 한계(정직): 처음 생기는 결합은 어떤 기록에도 없어 못 봅니다 · 실행해봐야 드러나는 동작(타이밍·권한·OS 차이)은 안 담깁니다 · AI 정찰(⚡)을 한 번도 실행하지 않으면 ②③④는 비어 있습니다.", "Honest common limits: first-ever couplings exist in no record and can't be seen · behaviors only running reveals (timing, permissions, OS differences) aren't captured · if AI recon (⚡) never runs, ②③④ stay empty.")}</div>
<div class="faq">
<b>${tE("Q. 내가 일일이 승인해야 하나요?", "Q. Do I have to approve things one by one?")}</b>
${tE("아니요. 적재·승격·강등은 전부 자동입니다. 직접 확인·정정, 확정 교범 내보내기, 고정·차단만 예외적인 선택 개입이고 안 써도 아무것도 멈추지 않습니다.", "No. Accrual, promotion and demotion are fully automatic. Direct confirm/correct, manual export, and pin/ban are exceptional optional controls — skipping them stops nothing.")}
<b>${tE("Q. 언제 비용(LLM 호출)이 나가나요?", "Q. When does an LLM call (cost) happen?")}</b>
${tE("⚡ 표시가 붙은 단계들입니다 — ①영향지도 생성: 담당에 따라 — Claude 정찰은 별도 과금 없이 쓰시던 Claude로 실행되고(Claude 사용량 범위), DeepSeek 정찰은 키를 등록했을 때만, Codex 정찰은 쓰시는 Codex 계정 사용량 범위(기본 담당은 모드 따라 Claude 또는 Codex) ②Codex 검증(기존 2트랙의 본체): 검증을 보낼 때마다 쓰시는 Codex 계정 사용량 범위로 호출됩니다. ⚙ 단계들은 LLM 없이 돌고, 상태바 호버에 '지금 실행 중인 LLM 호출' 여부가 항상 표시됩니다.", "The steps marked ⚡ — ① map generation, by scout: the Claude scout adds no separate billing and runs on the Claude you already use (within your Claude usage); the DeepSeek scout only with a registered key; the Codex scout within your existing Codex account usage (the default scout follows the mode: Claude or Codex) ② Codex verification (the core of 2-track): every verification you send is a call within your existing Codex account usage. ⚙ steps run without LLM, and the status-bar hover always shows whether an LLM call is running.")}
<b>${tE("Q. AI 정찰(⚡)을 한 번도 실행하지 않으면 어떻게 되나요?", "Q. What if the AI recon (⚡) never runs?")}</b>
${tE("①(변경 감지)의 힌트만 동작하고, ②③④는 계속 비어 있습니다 — 이 축의 실질 성과는 AI 정찰 실행에서 나옵니다. 즉 3트랙을 켜기만 하고 정찰을 안 돌리면 얻는 것이 거의 없습니다.", "Only ①'s hints work; ②③④ stay empty — this axis delivers real value through AI recon runs. Turning 3-track on without ever running recon yields very little.")}
<b>${tE("Q. 데이터는 어디로 가나요?", "Q. Where does data go?")}</b>
${tE("전부 이 컴퓨터의 브릿지 홈에 남습니다. 외부로 나가는 경로는 네 갈래 — ⑴ Codex 검증을 보낼 때(2트랙의 기본 동작): 검증 요청문과 자동 동봉(지도 조각[지도 있을 때]·결합 확인 문안[일지 후보 있으면 지도 없어도]·하네스 기본 지침)이 쓰시던 codex CLI를 통해 Codex 서비스로 전달 ⑵ DeepSeek 키 등록 시: ① DeepSeek 정찰 '실행 순간'의 증거 꾸러미(민감 범주 파일은 내용도 이름도 가려짐) ② 탐색 담당을 DeepSeek 으로 새로 고를 때 연결 점검 요청 1회(꾸러미 아님) ③ 3트랙에서 탐색 담당이 DeepSeek일 때 정리 담당 실행 순간의 정리 재료(승인 수칙 문안·보관 서고 전체·장부 집계·결정 질문 — 탐색 담당 선택=동의) ⑶ Claude 정찰 실행 시(클로드-코덱스 모드의 기본 담당): 같은 꾸러미가 쓰시던 Claude CLI를 통해 Claude 서비스로 전달(별도 결제 없음 · Claude 가 정리 담당일 때 — 클로드-코덱스 모드의 2트랙, 또는 3트랙 탐색 담당=Claude — 정리 재료도 같은 경로) ⑷ Codex 정찰 선택·실행 시: 같은 꾸러미가 쓰시던 codex CLI를 통해 Codex 서비스로 전달(검증과 분리된 독립 실행 1회·읽기 전용 강제 — 계정 사용량 범위 · Codex 가 정리 담당일 때 — 코덱스-코덱스 모드의 2트랙, 또는 3트랙 탐색 담당=Codex — 정리 재료도 같은 경로). 상세는 PRIVACY.md.", "Everything stays in the bridge home on this machine. Data leaves via four routes — ⑴ whenever you send a Codex verification (the core of 2-track): the verification request plus its automatic attachments (map slice · coupling check lines · harness base directives) travel through your existing codex CLI to the Codex service ⑵ with a DeepSeek key: ① the evidence package at the moment the DeepSeek scout runs (sensitive-category files excluded by content and by name) ② a single connection check when you newly pick DeepSeek as the scout (not a package) ③ in 3-track when the scout is DeepSeek, the curation material at the moment the curator runs (approved rule wording · the whole archive · ledger aggregates · decision questions — choosing the scout is the consent) ⑶ when the Claude scout runs (the default in Claude↔Codex mode): the same package travels through your existing Claude CLI to the Claude service (no separate billing · when Claude is the curator — 2-track in Claude↔Codex mode, or 3-track with scout = Claude — the curation material takes the same route) ⑷ when the Codex scout is selected and runs: the same package travels through your existing codex CLI to the Codex service (one independent run separate from verification, forced read-only — within your account usage · when Codex is the curator — 2-track in Codex↔Codex mode, or 3-track with scout = Codex — the curation material takes the same route). Details in PRIVACY.md.")}
</div>
</body></html>`;
}

// Project MAP 의미 보강 모드 안내 — 모드 행의 짧은 이름만으로 비용·실패·자동 배정 차이를 추측하게 하지 않는다.
// 정적 설명이므로 정찰 구조 안내와 같은 무스크립트·무전송 새탭이다(열람만으로 준비 점검이나 AI 호출 없음).
function openMapModeGuide(): void {
  // 묶음 1: 사람 없이 이어지는 호출 규칙은 상수(bridge/enrich-calls.js)에서 문장을 만든다 — 숫자를 안내문에 손으로 적지 않는다(규칙이 바뀌면 문구도 따라오게). 구 설치본이면 문장 생략.
  const unattendedRule = (() => { try { const EC9: any = require(path.join(BRIDGE_DIR, "enrich-calls.js")); return String(EC9.unattendedRuleText(loadLangExt()) || ""); } catch { return ""; } })();
  const priorRule = (() => { try { const EC9: any = require(path.join(BRIDGE_DIR, "enrich-calls.js")); return typeof EC9.priorRejectionRuleText === "function" ? String(EC9.priorRejectionRuleText(loadLangExt()) || "") : ""; } catch { return ""; } })(); // 묶음 4: 되묻기 규칙(상수 문장 · 구 설치본이면 생략)
  // 묶음 3: 발췌 범위 옵션 안내 — 프리셋·기본값·상한은 상수(bridge/enrich-excerpt-cfg.js)에서 문장을 만든다(숫자를 손으로 적지 않는다). 구 설치본이면 생략.
  const excerptOptionNote = (() => { try {
    const EX9: any = require(path.join(BRIDGE_DIR, "enrich-excerpt-cfg.js"));
    const en9 = loadLangExt() === "en";
    const presets9 = (EX9.MAP_EXCERPT_PRESETS || []).map((p9: any) => (en9 ? p9.en : p9.ko) + " " + p9.files + "/" + Number(p9.charsPerFile).toLocaleString("en-US")).join(" · ");
    const d9 = EX9.MAP_EXCERPT_DEFAULT;
    return en9
      ? `Each project chooses how many files and how many characters per file the provider receives (Verification settings → provider row → Excerpt scope; presets ${presets9}; default ${d9.files} files / ${d9.charsPerFile} chars; hard ceiling ${EX9.EXCERPT_FILES_MAX} files / ${EX9.EXCERPT_CHARS_MAX} chars). Smaller means cheaper calls and a narrower view; larger means the opposite. The numbers are yours to tune by the citation line on the status card — this is not a benchmark result.`
      : `담당에게 보내는 파일 수와 파일당 글자를 프로젝트마다 고를 수 있어요(검증 설정 → 담당 줄 → 발췌 범위 · 프리셋 ${presets9} · 기본값 ${d9.files}파일/${d9.charsPerFile}자 · 상한 ${EX9.EXCERPT_FILES_MAX}파일/${EX9.EXCERPT_CHARS_MAX}자). 작게 하면 호출이 가볍고 보는 범위가 좁아지고, 크게 하면 그 반대예요. 수치는 벤치 결과가 아니라 현황 카드의 인용 측정을 보고 직접 조정하는 값입니다.`;
  } catch { return ""; } })();
  // [2026-10-18 사용자 결정 '공유+화면 표시'] 모드별로 실제 쓰는 모델의 출처 — 의미 보강 전용 모델 설정은 없다. 열 때 지금 설정 값을 읽어 보여 준다(호출 없음).
  const escG = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
  const scG = readScoutCodexPrefsExt(), dsG = readDeepseekView();
  const modelNoteG = tE(
    `기본(Claude)=모델·추론 강도를 따로 지정하지 않아요 — Claude Code 가 고르는 기본 모델(안전상 거절이면 정해 둔 재시도 모델로 한 번 더) · 경제형(DeepSeek)=DeepSeek 설정의 모델(지금 ${escG(dsG.model)}) · 정밀형(Codex)=고급설정 'Codex 정찰 모델·추론 강도'를 정찰과 함께 써요(지금 ${escG(scG.model || "codex 기본 모델")} · ${escG(scG.reasoning || "codex 기본 추론 강도")} — 여기를 낮추면 Codex 의미 보강도 같이 낮아져요) · 자동형=두 담당이 각자 위 설정을 써요. 어느 방식이든 결과가 부딪치거나 판정이 필요한 항목은 Codex 가 같은 정찰 설정으로 해소 판정해요. 의미 보강 전용 모델 설정은 따로 없어요.`,
    `Default (Claude) = no model or effort is set — Claude Code's default model (one retry with the configured retry model on a safety refusal) · Economy (DeepSeek) = the model in the DeepSeek settings (now ${escG(dsG.model)}) · Precision (Codex) = shares Advanced 'Codex scout model · reasoning effort' with scouting (now ${escG(scG.model || "codex default model")} · ${escG(scG.reasoning || "codex default effort")} — lowering it also lowers Codex enrichment) · Auto = each provider uses its setting above. Whatever the mode, Codex adjudicates conflicting results or items needing a ruling with the same scout setting. There is no separate enrichment model setting.`);
  const panel = vscode.window.createWebviewPanel("codexBridgeMapModeGuide", tE("Project MAP 의미 보강 모드 안내", "Project MAP enrichment modes"), vscode.ViewColumn.Beside, { enableScripts: false });
  const mode = (color: string, titleKo: string, titleEn: string, provider: string, fitKo: string, fitEn: string, behaviorKo: string, behaviorEn: string, costKo: string, costEn: string) => `
    <section class="mode" style="border-top-color:${color}"><h2>${tE(titleKo, titleEn)}</h2><div class="provider">${provider}</div>
      <dl><dt>${tE("이럴 때", "Good fit")}</dt><dd>${tE(fitKo, fitEn)}</dd><dt>${tE("실제 동작", "What happens")}</dt><dd>${tE(behaviorKo, behaviorEn)}</dd><dt>${tE("사용량", "Usage")}</dt><dd>${tE(costKo, costEn)}</dd></dl></section>`;
  panel.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:20px;max-width:940px;line-height:1.45}h1{font-size:18px;margin-bottom:4px}.sub,.note{color:var(--vscode-descriptionForeground);font-size:12px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(205px,1fr));gap:10px;margin:16px 0}.mode{border:1px solid var(--vscode-panel-border);border-top:3px solid;border-radius:7px;padding:12px;background:var(--vscode-editorWidget-background)}h2{font-size:14px;margin:0}.provider{font-size:11px;color:var(--vscode-descriptionForeground);margin:2px 0 9px}dl{margin:0;font-size:12px}dt{font-weight:700;margin-top:7px}dd{margin:1px 0}.flow{border:1px dashed var(--vscode-panel-border);border-radius:7px;padding:12px;margin-top:14px;font-size:12px}.ex{display:grid;grid-template-columns:110px 1fr;gap:5px 10px;margin-top:8px}.ex b{color:var(--vscode-descriptionForeground)}.warn{color:var(--vscode-editorWarning-foreground);font-weight:600}
</style></head><body>
<h1>${tE("의미 보강 담당 — 네 모드는 무엇이 다른가요?", "Semantic enrichment — how do the four modes differ?")}</h1>
<div class="sub">${tE("영향지도를 새로 그리는 '정찰 담당'과는 별개입니다. 이미 있는 Project MAP을 읽고 코드 근거를 더 붙이거나 라벨·관계를 보완할 때 누가 일할지를 고릅니다. 화면을 보는 것만으로는 아무 호출도 일어나지 않습니다.", "This is separate from the scout that draws an impact map. It chooses who enriches an existing Project MAP with code evidence, labels, and relationships. Merely viewing this page makes no call.")}</div>
<div class="grid">
${mode("#3ca89a", "기본", "Default", "Claude", "별도 키나 추가 과금 없이 지금 쓰는 Claude 흐름으로 맡기고 싶을 때", "Use the Claude flow you already have, with no separate key or billing", "준비 상태와 무관하게 Claude가 맡습니다. 실패하면 다른 제공자로 몰래 바꾸지 않고 보류합니다.", "Claude handles it regardless of paid-provider readiness. Failure is parked; there is no silent provider switch.", "쓰시던 Claude 사용량 범위 · 별도 API 키 없음", "Within existing Claude usage · no separate API key")}
${mode("#5b8dd9", "경제형", "Economy", "DeepSeek", "이미 지도에 잡힌 영역을 자주 보강하며 API 비용을 우선 아끼고 싶을 때", "Frequent enrichment in already-mapped areas where API cost matters most", "항상 DeepSeek만 사용합니다. 키·준비 점검이 성립하지 않거나 실행이 실패하면 보류하며 Codex로 자동 전환하지 않습니다.", "Always uses DeepSeek. Missing readiness or a failed run is parked; it never silently switches to Codex.", "등록한 DeepSeek API 사용량 · 키 등록이 사용 동의", "Your DeepSeek API usage · registering a key is consent")}
${mode("#9a6cdc", "정밀형", "Precision", "Codex", "기존 지도 앵커가 잡은 디렉터리 경계 밖처럼 새 구조 경계를 정밀 검토할 때", "Changes outside directories covered by existing map anchors, or other new structural boundaries", "항상 독립 Codex 실행 1회가 맡습니다. 준비되지 않았거나 실패하면 보류하며 다른 제공자로 자동 전환하지 않습니다.", "Always uses one independent Codex run. Missing readiness or failure is parked; it never silently switches providers.", "쓰시는 Codex 계정 사용량 범위", "Within your Codex account usage")}
${mode("#d9a441", "자동형", "Auto", "DeepSeek + Codex", "매번 고르지 않고 지도 상태에 따라 시스템이 비용과 정밀도를 나누게 할 때", "Let the system balance cost and precision without choosing every time", "지도 안쪽 변경은 경제형, 새 경계 변경은 정밀형으로 보냅니다. 경제형 실패 때만 정밀형으로 정확히 한 번 올리고, 둘 다 실패하거나 영역을 판정할 수 없으면 보류합니다.", "Mapped-area changes go to Economy; boundary changes go to Precision. An Economy failure escalates exactly once to Precision; both failures or an unknown area are parked.", "두 제공자의 해당 사용량 · 둘 다 준비돼야 선택 가능", "Usage of both providers · both must be ready")}
</div>
<div class="flow"><b>${tE("상황 예시", "Situation examples")}</b><div class="ex">
<b>${tE("작은 기존 수정", "Small known edit")}</b><span>${tE("기본이면 Claude, 경제형이면 DeepSeek, 정밀형이면 Codex가 그대로 맡습니다. 자동형은 기존 지도 안쪽이면 DeepSeek를 고릅니다.", "Default uses Claude, Economy uses DeepSeek, and Precision uses Codex. Auto chooses DeepSeek when the edit stays inside the mapped area.")}</span>
<b>${tE("지도 경계 밖 파일", "File outside map boundary")}</b><span>${tE("예를 들어 지도 앵커가 src/ 안에만 있는데 루트의 infra/ 파일이 바뀌면, 자동형은 기존 앵커의 부모 디렉터리 경계 밖 변화로 보고 Codex를 고릅니다. src/ 아래 새 하위 폴더는 여전히 지도 안쪽이라 DeepSeek 대상입니다. 명시적으로 고른 기본·경제형·정밀형은 몰래 바뀌지 않습니다.", "For example, if map anchors exist only under src/ and a root-level infra/ file changes, Auto sees it outside the existing anchor-parent boundary and chooses Codex. A new subfolder under src/ is still mapped and goes to DeepSeek. Explicit Default, Economy, and Precision choices never change silently.")}</span>
<b>${tE("실패", "Failure")}</b><span>${tE("명시 모드는 그대로 보류합니다. 자동형만 DeepSeek 실패를 Codex로 한 번 넘깁니다. 무한 재시도나 무단 대체는 없습니다.", "Explicit modes park. Only Auto escalates a DeepSeek failure once to Codex. There is no infinite retry or unauthorized substitution.")}</span>
</div></div>
${unattendedRule ? `<p class="note">${tE("자동 보강 호출 횟수 —", "Auto-enrich call counts —")} ${unattendedRule} ${tE("실제 횟수는 현황 카드의 '이번 작업' 줄에서 봅니다(요금이 아니라 호출 횟수입니다).", "Actual counts appear on the status card's 'This job' line (call counts, not billing).")}</p>` : ""}
${excerptOptionNote ? `<p class="note">${tE("발췌 범위 —", "Excerpt scope —")} ${excerptOptionNote}</p>` : ""}
${priorRule ? `<p class="note">${tE("다시 묻기 —", "Re-asking —")} ${priorRule}</p>` : ""}
<p class="note">${tE("어떤 모델로 도나 —", "Which model runs —")} ${modelNoteG}</p>
<p class="note"><span class="warn">${tE("준비 점검은 실제 호출입니다.", "Readiness checking makes real calls.")}</span> ${tE("모드를 고를 때(확인 창 뒤 · 고른 담당 중 아직 준비 안 된 것만), '🔎 다시 점검'을 누를 때, 고른 담당의 설정이 바뀌어 다시 확인이 필요할 때(자동 · 결과는 알림) DeepSeek 소형 요청 최대 2회(형식 교정 1회 포함)와 Codex 실행 1회를 사용합니다. 모드 선택은 저장될 수 있어도, 준비되지 않은 담당으로 작업을 조용히 강행하지는 않습니다.", "Checks run when you pick a mode (after a confirm dialog · only providers not yet ready), when you press '🔎 Re-check', and automatically when a chosen provider's settings change (result shown as a notification) — up to two small DeepSeek requests (including one format repair) and one Codex run. A mode selection may be saved, but work is never silently forced through an unready provider.")}</p>
</body></html>`;
}

// [2026-10-18 사용자 요청] 수칙 흐름 안내 — '누가 · 어디서(구현 대화/검증 대화/별도 1회 실행/사용자) · 어떤 모델로 판단하고 누가 정하나'와 2·3트랙 차이.
// 정찰 구조 안내와 같은 무스크립트 새탭(enableScripts:false · default-src 'none' — 열람만으로 호출 없음). 지금 이 프로젝트의 회사·모델은 열 때 읽어 굽는다(esc 필수).
// 회사 자료=브릿지 rules-flow.js(정리 담당=실행과 같은 curatorArmView) · 문턱 숫자=같은 자료(손으로 적지 않음 — 구 설치본이면 숫자 생략).
function openRulesFlowGuide(): void {
  const escR = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
  const ws = dashboardWorkspace();
  const rf: any = (() => { try { if (!ws) return null; const RF9: any = require(path.join(BRIDGE_DIR, "rules-flow.js")); return typeof RF9.rulesFlowFor === "function" ? RF9.rulesFlowFor(ws, { lang: loadLangExt() }) : null; } catch { return null; } })();
  const h: any = rf && rf.helpers ? rf.helpers : null;
  const nc: any = rf && rf.proposals ? rf.proposals.nextCheck : null;
  const sc = readScoutCodexPrefsExt(), ds = readDeepseekView();
  const co = (a: string): string => a === "codex" ? "Codex" : a === "deepseek" ? "DeepSeek" : "Claude";
  const model = (a: string): string => a === "codex" ? `${escR(sc.model || tE("codex 기본 모델", "codex default model"))} · ${escR(sc.reasoning || tE("기본 추론 강도", "default effort"))}` : a === "deepseek" ? escR(ds.model) : tE("Claude Code 기본 모델", "Claude Code default model");
  const modeName = (m: string): string => m === "codex-codex" ? tE("코덱스-코덱스", "Codex↔Codex") : tE("클로드-코덱스", "Claude↔Codex");
  const nowLine = h
    ? tE(`지금 이 프로젝트: <b>${h.track === 3 ? "3트랙" : "2트랙"} · ${modeName(h.mode)}</b> — 사용자 말 분류 = <b>말이 나온 대화의 회사</b> · 서고 선별 = <b>그 차례 구현 담당의 회사</b>(이 모드의 구현 담당 = ${co(h.impl)} · Claude → ${model("self")} · Codex → ${model("codex")}) · 정리 담당 = <b>${co(h.curator.arm)}</b>(${model(h.curator.arm)} · ${h.curator.source === "scout" ? "3트랙 탐색 담당 선택을 따름" : "운용 모드를 따름 · 고를 수 없음"})`,
         `This project now: <b>${h.track === 3 ? "3-track" : "2-track"} · ${modeName(h.mode)}</b> — classifying words = <b>the company of the chat the words came from</b> · rule selection = <b>that turn's implementer company</b> (this mode's implementer = ${co(h.impl)} · Claude → ${model("self")} · Codex → ${model("codex")}) · curator = <b>${co(h.curator.arm)}</b> (${model(h.curator.arm)} · ${h.curator.source === "scout" ? "follows the 3-track scout choice" : "follows the run mode · not selectable"})`)
    : tE("지금 이 프로젝트의 회사·모델을 읽지 못했어요 — 대시보드가 열린 프로젝트에서 다시 열거나 창을 다시 로드해 주세요.", "Could not read this project's companies and models — reopen from a dashboard with a project, or reload the window.");
  const th: any = nc && nc.th ? nc.th : null;
  const when2 = nc
    ? tE(`아래 중 하나가 차면 — 검증 묶음 마감 ${escR(nc.tickK)}회(지금 ${escR(nc.tickCount)}회) · ${th ? `같은 범위 밖 항목으로 지적이 ${escR(th.oosRepeat)}번 넘겨짐 · 같은 결함 지적이 ${escR(th.lineage)}회차까지 이어짐 · ` : ""}보관 수칙이 ${escR(nc.unusedDays)}일간 한 번도 안 골라짐${th ? ` · 관련 수칙이 정상 범위를 ${escR(th.selOver)}번 넘음` : ""}. 신호가 없거나 지난번과 같은 신호면 부르지 않아요.`,
         `When any one is met — verify bundles closed ${escR(nc.tickK)} times (now ${escR(nc.tickCount)}) · ${th ? `a finding passed to the same out-of-scope item ${escR(th.oosRepeat)}× · the same defect finding lasting ${escR(th.lineage)} rounds · ` : ""}a stored rule not picked for ${escR(nc.unusedDays)} days${th ? ` · related rules over the normal range ${escR(th.selOver)}×` : ""}. Not called without a signal or with the same signal as last time.`)
    : tE("장부 신호(검증 묶음 마감 누계·반복 지적·안 쓰이는 수칙 등) 중 하나가 차면. 신호가 없거나 지난번과 같은 신호면 부르지 않아요.", "When a ledger signal is met (closed verify bundles, repeated findings, unused rules, …). Not called without a signal or with the same signal as last time.");
  const place = (color: string, icon: string, nameKo: string, nameEn: string, bodyKo: string, bodyEn: string) =>
    `<div class="card" style="border-top:3px solid ${color}"><div class="ic">${icon}</div><h3>${tE(nameKo, nameEn)}</h3><div>${tE(bodyKo, bodyEn)}</div></div>`;
  const row = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
  const panel = vscode.window.createWebviewPanel("codexBridgeRulesFlowGuide", tE("수칙 흐름 안내", "Rules Flow Guide"), vscode.ViewColumn.Beside, { enableScripts: false });
  panel.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:18px;max-width:980px;line-height:1.5}
h1{font-size:16px;margin-bottom:4px} h2{font-size:13.5px;margin:20px 0 6px} h3{font-size:12.5px;margin:4px 0}
.sub{color:var(--vscode-descriptionForeground);font-size:12px}
.now{margin:12px 0;padding:9px 11px;border:1px solid var(--vscode-charts-blue);border-radius:6px;font-size:12px}
.places{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px}
.card{background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-panel-border);border-radius:6px;padding:10px;font-size:12px}
.card .ic{font-size:16px} .card ul{margin:4px 0 0 16px;padding:0}
table{border-collapse:collapse;width:100%;font-size:11.5px;margin-top:6px}
th,td{border:1px solid var(--vscode-panel-border);padding:6px 7px;vertical-align:top;text-align:left}
th{background:var(--vscode-editorWidget-background)}
ol{font-size:12px;padding-left:20px} .note{font-size:12px;color:var(--vscode-descriptionForeground);margin-top:10px}
</style></head><body>
<h1>${tE("수칙 흐름 — 누가 · 어디서 · 어떤 모델로 판단하고, 누가 정하나", "Rules flow — who judges, where, with which model, and who decides")}</h1>
<div class="sub">${tE("수칙서는 검증 대화가 '실패/통과'를 가르는 기준이에요. 기준을 바꾸는 것은 사용자 도장뿐이고, 그 앞의 일(말 분류 · 정리 제안 · 관련분 고르기)은 대화가 아닌 별도 1회 실행이 맡아요. 이 화면은 열기만 해서는 아무것도 호출하지 않아요.", "The rulebook is what the verifier chat uses to decide fail/pass. Only your stamp changes it; the work before that (sorting words · curation proposals · picking relevant rules) is done by separate one-off runs, not chats. Opening this page calls nothing.")}</div>
<div class="now">${nowLine}</div>

<h2>${tE("판단하는 곳은 네 군데", "Four places where judging happens")}</h2>
<div class="places">
${place("#5b8dd9", "🧑", "구현 대화", "Implementer chat",
  "사용자와 함께 일하는 Claude Code 대화(코덱스-코덱스 모드면 구현 Codex 대화). 수칙 쪽에서 <b>직접 하는 판단은 하나</b> — 분류가 넘긴 '판정 기준 후보'를 올릴지/안 올릴지(이유 필수). 승인된 수칙은 알림으로 받을 뿐 판정하지 않아요.",
  "The Claude Code chat you work with (the implementer Codex chat in Codex↔Codex mode). On the rules side it makes <b>one judgment</b> — whether to raise or skip a boundary candidate handed over by the classifier (a reason is required). It receives approved rules as a notice and does not judge with them.")}
${place("#3ca89a", "🔍", "검증 대화", "Verifier chat",
  "대시보드에서 연결한 Codex 검증 세션 — 모델·추론 강도는 검증 두뇌 설정. 승인된 수칙을 판정 기준으로 '실패/통과'를 가려요. 수칙 자체는 바꾸지 않아요.",
  "The Codex verification session linked in the dashboard — model and effort come from the verify brain settings. It decides fail/pass using approved rules as the boundary. It never changes the rules.")}
${place("#9a6cdc", "⚙", "별도 1회 실행", "Separate one-off run",
  `대화가 아닌 한 번짜리 실행이에요. 구현·검증 대화에 끼어들지 않고 그 대화 기록에도 남지 않아요. 실행은 끝나면 사라지고 결과와 사용 기록만 장부에 남아요.<ul><li><b>Claude</b>: 이 PC의 Claude Code 실행 파일을 따로 한 번 부름 — 사용자 지침·훅·연결 도구를 끈 안전 모드 · 도구 없음 · 빈 임시 폴더 · 대화 목록에 안 남김. 모델은 따로 정하지 않아 <b>Claude Code 기본 모델</b>(안전상 거절이면 정해 둔 재시도 모델로 한 번 더). 오래된 Claude Code 판이면 이 장치 일부가 없어 최소한으로만 격리되고 대화 기록이 남을 수 있어요.</li><li><b>Codex</b>: codex 를 읽기 전용 · 기록 안 남김 · 빈 임시 폴더 · 로그인 정보만 옮긴 임시 설정으로 한 번 실행. 모델·추론 강도 = ⚙️ 고급설정 'Codex 정찰 모델·추론 강도'.</li><li><b>DeepSeek</b>(3트랙 정리 담당만): DeepSeek 설정의 모델로 요청 한 번.</li></ul>`,
  `A single run, not a chat. It never joins the implementer/verifier chats and leaves nothing in their history. The run ends and only its result and usage record stay in the ledgers.<ul><li><b>Claude</b>: calls this PC's Claude Code program once more, separately — safe mode with your instructions, hooks and connected tools off · no tools · an empty temp folder · not saved in the chat list. No model is set, so <b>Claude Code's default model</b> answers (one retry with the configured retry model on a safety refusal). With an old Claude Code version some of these guards are missing, so it runs with minimal isolation and a chat record may remain.</li><li><b>Codex</b>: runs codex once — read-only · no session record · an empty temp folder · a temporary setup holding only your sign-in. Model and effort = ⚙️ Advanced 'Codex scout model · reasoning effort'.</li><li><b>DeepSeek</b> (3-track curator only): one request with the model in the DeepSeek settings.</li></ul>`)}
${place("#d9a441", "👤", "사용자", "You",
  "대시보드 제안함에서 승인 또는 안 올림. 수칙서는 이 도장으로만 바뀌어요 — 위 셋 중 누구도 수칙서를 직접 고치지 않아요.",
  "Approve or decline in the dashboard's proposal box. The rulebook changes only with this stamp — none of the three above edits it directly.")}
</div>

<h2>${tE("단계별 — 언제 · 어디서 · 어떤 모델 · 결과는 어디로 · 최종 결정", "Step by step — when · where · which model · where results go · final say")}</h2>
<table>
<tr><th>${tE("단계", "Step")}</th><th>${tE("언제", "When")}</th><th>${tE("누가 · 어디서", "Who · where")}</th><th>${tE("모델", "Model")}</th><th>${tE("결과는 어디로", "Result goes to")}</th><th>${tE("최종 결정", "Final say")}</th></tr>
${row([tE("사용자 말 분류", "Classifying your words"),
  tE("검증 묶음(한 작업의 검증 왕복)이 통과나 상한으로 끝날 때 · 최소 10분 간격", "when a verify bundle (one task's verify round-trips) closes by pass or cap · at least 10 minutes apart"),
  tE("⚙ 별도 1회 실행 — 그 말이 나온 대화와 같은 회사(Claude 대화의 말=Claude · Codex 대화의 말=Codex)", "⚙ separate one-off run — same company as the chat the words came from (Claude chat = Claude · Codex chat = Codex)"),
  tE("Claude=Claude Code 기본 / Codex=고급설정 정찰 모델", "Claude = Claude Code default / Codex = Advanced scout model"),
  tE("판정 기준 후보 → 같은 프로젝트·같은 회사 구현 대화의 다음 차례(원래 대화로만 가지 않음) · 다시 강조 → 구현 대화에 자료로 · 일하는 방식 → 대시보드 알림", "boundary candidates → the next turn of an implementer chat of the same company in this project (not necessarily the original chat) · re-emphasis → material for the implementer · working style → dashboard notice"),
  tE("🧑 구현 대화가 올림/안 올림(두 번 받고도 정하지 않으면 '구현 담당 미처리'로 끝) → 👤 도장", "🧑 implementer raises/skips (two hand-overs without a decision end as 'left undecided') → 👤 stamp")])}
${row([tE("정리 담당", "Curator"), when2,
  tE("⚙ 별도 1회 실행 — <b>2트랙</b>: 운용 모드의 구현 담당 회사(클로드-코덱스=Claude · 코덱스-코덱스=Codex · 고를 수 없음) / <b>3트랙</b>: 탐색 담당 선택(Claude·Codex·DeepSeek)", "⚙ separate one-off run — <b>2-track</b>: the run mode's implementer company (Claude↔Codex = Claude · Codex↔Codex = Codex · not selectable) / <b>3-track</b>: the scout choice (Claude · Codex · DeepSeek)"),
  tE("위와 같음 + DeepSeek=DeepSeek 설정", "as above + DeepSeek = DeepSeek settings"),
  tE("수칙 넣기·빼기 제안 → 제안함(장부만 읽음 · 수칙서는 안 고침)", "add/remove proposals → proposal box (reads ledgers only · never edits the rulebook)"),
  tE("👤 도장", "👤 stamp")])}
${row([tE("서고 선별", "Rule selection"),
  tE("검증 요청마다('관련될 때만 적용되는 수칙' 칸이 비어 있으면 실행 안 함)", "every verify request (not run when the 'apply when relevant' box is empty)"),
  tE("⚙ 별도 1회 실행 — 그 차례 구현 담당과 같은 회사", "⚙ separate one-off run — same company as that turn's implementer"),
  tE("위와 같음", "as above"),
  tE("관련된 수칙만 검증 요청에 함께 보냄(항상 적용분은 고르지 않고 그대로)", "only relevant rules ride the verify request (always-on rules ride as is, unpicked)"),
  tE("판정은 🔍 검증 대화", "🔍 verifier chat judges")])}
${row([tE("판정", "Judging"), tE("검증 요청마다", "every verify request"), tE("🔍 검증 대화", "🔍 verifier chat"), tE("검증 두뇌 설정", "verify brain settings"), tE("실패/통과 → 구현 대화가 지적을 재판단", "fail/pass → the implementer re-judges findings"), tE("수칙은 그대로", "rules unchanged")])}
${row([tE("승인", "Approval"), tE("언제든", "any time"), tE("👤 대시보드 제안함", "👤 dashboard proposal box"), "—", tE("수칙서", "rulebook"), tE("👤 사용자", "👤 you")])}
</table>

<h2>${tE("상황 예시 — 클로드-코덱스 · 2트랙에서 '이건 항상 막아야 해'라고 말했을 때", "Example — saying 'this must always be blocked' in Claude↔Codex · 2-track")}</h2>
<ol>
<li>${tE("말한 순간에는 아무 일도 일어나지 않아요 — 말이 '살펴볼 말'로 모여요.", "Nothing happens at that moment — the words are queued to be looked at.")}</li>
<li>${tE("그 작업의 검증이 통과해 묶음이 끝나면, Claude 대화에서 한 말이므로 Claude Code 를 따로 한 번 부른 별도 실행이 이 말을 '판정 기준 후보'로 분류해요. 지금 대화하던 Claude 대화가 하는 게 아니에요.", "When that task's verification passes and the bundle closes, since the words came from a Claude chat, a separate run that calls Claude Code once more sorts them as a boundary candidate. It is not the Claude chat you were talking to.")}</li>
<li>${tE("다음에 말씀을 보내면, 그 차례의 Claude 구현 대화가 후보를 받아 '올림' 또는 '안 올림(이유)'을 정해요.", "On your next message, that turn's Claude implementer chat receives the candidate and decides raise or skip (with a reason).")}</li>
<li>${tE("올리면 대시보드 제안함에 생기고, 승인을 누르면 수칙서에 들어가요.", "If raised, it appears in the dashboard's proposal box; approving puts it in the rulebook.")}</li>
<li>${tE("그 뒤 검증 요청마다 이 수칙이 검증 대화에 판정 기준으로 실려요.", "From then on it rides every verify request as a judging boundary for the verifier chat.")}</li>
</ol>

<h2>${tE("2트랙과 3트랙 — 무엇이 달라지나", "2-track vs 3-track — what changes")}</h2>
<table>
<tr><th>${tE("항목", "Item")}</th><th>${tE("2트랙", "2-track")}</th><th>${tE("3트랙", "3-track")}</th></tr>
${row([tE("수칙(분류 · 서고 선별 · 승인 · 판정)", "Rules (classify · select · approve · judge)"), tE("돈다", "runs"), tE("똑같이 돈다", "runs the same")])}
${row([tE("정리 담당 회사", "Curator company"), tE("운용 모드의 구현 담당 회사 · 고를 수 없음", "the run mode's implementer company · not selectable"), tE("탐색 담당 선택을 따름(Claude · Codex · DeepSeek)", "follows the scout choice (Claude · Codex · DeepSeek)")])}
${row([tE("지도 · 정찰 · 의미 보강", "Map · recon · enrichment"), tE("자동으로 돌지 않음(화면에도 줄이 없음)", "not run automatically (no rows on screen)"), tE("돈다", "runs")])}
${row([tE("DeepSeek", "DeepSeek"), tE("쓰이지 않음", "not used"), tE("탐색 담당 · 의미 보강에서 고를 때만", "only when picked for scout or enrichment")])}
${row([tE("고급설정 'Codex 정찰 모델·추론 강도'", "Advanced 'Codex scout model · reasoning effort'"), tE("Codex 쪽 수칙 도우미(분류 · 선별 · 정리 담당)가 씀", "used by Codex-side rule helpers (classify · select · curator)"), tE("+ 정찰 · 의미 보강(어느 방식이든 결과가 부딪치거나 판정이 필요하면 Codex 가 해소 판정)", "+ recon · enrichment (whatever the mode, Codex adjudicates conflicting results or items needing a ruling)")])}
</table>
<p class="note">${tE("왜 정리 담당만 트랙에 따라 회사가 바뀌나 — 3트랙에서 정리 담당은 원래 '탐색 담당의 추가 역할'이라 탐색 담당과 같은 회사가 맡아요(고른 Codex 두뇌 설정이나 DeepSeek 을 그대로 씀). 2트랙에는 탐색 담당 줄이 없으므로, 숨은 선택이 답할 회사를 정하지 않게 운용 모드의 구현 담당 회사가 맡아요. Claude 가 맡을 때는 모델·추론 강도를 따로 정할 수 없어요(Claude Code 기본 모델).", "Why only the curator's company depends on the track — in 3-track the curator is originally an extra role of the scout, so the scout's company handles it (reusing the Codex brain settings or DeepSeek you chose). 2-track has no scout row, so the run mode's implementer company handles it instead of a hidden choice. When Claude handles it, model and effort cannot be set separately (Claude Code's default model).")}</p>
</body></html>`;
}

// 정찰 건강 리포트 — 대시보드 포화 대응(사용자 지시 2026-07-09): 관찰 신호의 확장판은 현황에 더 얹지 않고 새탭으로.
// openReconGuide와 같은 안전 패턴(enableScripts:false + default-src 'none' — 스크립트 원천 차단·닫으면 끝)이되,
// 여기는 '동적 데이터'(경로·타임라인 원문)를 HTML에 굽으므로 esc() 이스케이프가 전면 필수(Codex 사전검증 지적).
// 데이터는 열 때 readMapLedgerUncached로 베이크(5초 캐시 우회 — '열 때 기준' 문구를 거짓말로 안 만듦). 새로 열면 최신.
function openScoutHealthReport(ws: string | null): void {
  if (!ws) { vscode.window.showInformationMessage(tE("폴더가 열려 있지 않아 리포트를 만들 수 없어요.", "No folder is open, so the report cannot be built.")); return; }
  let ml: MapLedgerView; let gate: { eff: string; raw: string | null };
  try { ml = readMapLedgerUncached(ws); gate = effectiveScoutGate(ws); }
  catch { vscode.window.showWarningMessage(tE("관찰 일지 판독에 실패했어요 — 잠시 후 다시 시도하세요.", "Failed to read the field journal — try again shortly.")); return; }
  const target = scoutTargetFor(ws).repo;
  const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));
  const h = ml.health;
  const panel = vscode.window.createWebviewPanel("codexBridgeScoutHealth", tE("정찰 건강 리포트", "Scout health report"), vscode.ViewColumn.Beside, { enableScripts: false });
  const stat = (n: number | string, ko: string, en: string, color: string, subKo?: string, subEn?: string) =>
    `<div class="card" style="border-top:3px solid ${color}"><div class="num" style="color:${color}">${esc(n)}</div><div class="lbl">${tE(ko, en)}</div>${subKo ? `<div class="sub2">${tE(subKo, subEn || "")}</div>` : ""}</div>`;
  const small = h.entries < HEALTH_MIN_SAMPLE; // 표본 게이트 — ask 동봉·대시보드 줄과 같은 기준(항목<5면 비율 무주장)
  const cards = small
    ? `<div class="notice">${tE(`관찰 일지가 아직 작아요(항목 ${h.entries}건 &lt; ${HEALTH_MIN_SAMPLE}건) — 비율은 표시하지 않습니다(과신 방지). 지도는 후보 목록으로만 쓰세요. 정찰·검증이 돌수록 이 리포트가 채워집니다.`, `The field journal is still small (${h.entries} item(s) &lt; ${HEALTH_MIN_SAMPLE}) — ratios are withheld to avoid overconfidence. Treat maps as candidate lists only. This report fills in as recon & verification run.`)}</div>`
    : `<div class="grid">
${stat(h.entries, "관찰 항목", "observed items", "#3ca89a", "일지에 쌓인 결합 항목 수(이벤트 반복은 1항목)", "coupling items in the journal (repeated events count once)")}
${stat(`${h.verified}/${h.entries}`, "확인 항목", "confirmed items", "#4a9e57", "자동 검증 또는 직접 맞음 확인으로 검증됨이 된 항목", "items marked verified by automatic verification or a direct human confirm")}
${stat(h.reusedDen >= HEALTH_MIN_SAMPLE ? `${h.reusedNum}/${h.reusedDen}` : "—", "재사용 항목 중 확인 이력", "reused items with a confirm", "#9a6cdc", h.reusedDen >= HEALTH_MIN_SAMPLE ? "지도에 다시 동봉된 항목 중 확인 기록이 있는 것(선후 무주장 · 사람 확인 포함)" : `재사용 표본이 ${HEALTH_MIN_SAMPLE}건 미만이라 보류`, h.reusedDen >= HEALTH_MIN_SAMPLE ? "re-attached items that have a confirm on record (no order claim · incl. human confirms)" : `withheld — fewer than ${HEALTH_MIN_SAMPLE} reused samples`)}
${stat(h.autoDen >= HEALTH_MIN_SAMPLE ? `${h.autoNum}/${h.autoDen}` : "—", "기계 확인 가능 재사용 항목 중 기계 확인", "machine-checkable reused w/ machine confirm", "#5b8def", h.autoDen >= HEALTH_MIN_SAMPLE ? "경로 2개 이상이라 자동 확인이 '원리상 가능'한 항목만 분모(사람 확인은 제외 — 별도 지표)" : `기계 확인 가능 표본이 ${HEALTH_MIN_SAMPLE}건 미만이라 보류`, h.autoDen >= HEALTH_MIN_SAMPLE ? "denominator = items machine-checkable in principle (2+ paths); human confirms excluded (separate metric)" : `withheld — fewer than ${HEALTH_MIN_SAMPLE} machine-checkable samples`)}
${stat(h.disputedEntries, "반박 이력", "disputed", "#d9a441", "명시 반박 표기('결합반박 #id', 기록 전용 포함) + 사람 정정. 실제 틀림 강등은 근거 조건을 통과한 표기만", "explicit refute markers ('결합반박 #id', including record-only markers) + human corrections. Only markers that pass evidence checks demote status")}
${stat(h.rehabilitated, "복권", "rehabilitated", "#4a9e57", "반박 뒤 재확인(사람 1회/서로 다른 ask 2회)으로 신뢰 복귀", "back to trusted after re-confirms (1 human / 2 distinct asks)")}
${h.reinterpreted > 0 ? stat(h.reinterpreted, "재해석 강등", "reinterpreted", "#d9a441", "증거 규칙 v2(2026-07)로 '확인됨'에서 내려온 항목 — 삭제 아님(이력 보존)", "stepped down by the 2026-07 evidence rules — not deleted (history kept)") : ""}
</div>`;
  const gateLine = gate.eff === "plan"
    ? (gate.raw === "plan" ? tE("켜짐(직접 설정)", "on (set by you)") : tE("켜짐(3트랙 기본 — 2026-07-09 승격: 재실측 70.5% &gt; 합격선 60%)", "on (3-track default — promoted 2026-07-09: re-measured 70.5% &gt; the 60% bar)"))
    : tE("꺼짐(직접 끄심)", "off (turned off by you)");
  const tl = ml.timeline.slice(0, 12).map((it) => {
    const when = it.ts ? new Date(it.ts).toLocaleString() : "?";
    return `<tr><td class="ts">${esc(when)}</td><td class="ty">${esc(it.type)}</td><td>${esc(it.text)}</td></tr>`;
  }).join("");
  // [묶음 4-나 · E11] 갈라진 묶음 목록(최대 20묶음 · 묶음당 앞 4문장) — 자동 병합 없음(설계 불변)
  const ag = Array.isArray(ml.aliasGroups) ? ml.aliasGroups : [];
  const aliasBlock = ag.length
    ? `<div class="sub">${tE(`같은 두 파일 사이의 연결(같은 끝점·같은 방향)이 서로 다른 문장으로 따로 쌓인 묶음 ${ag.length}개 — 문장마다 확인·반박이 나뉘어 쌓여 신호가 약하게 보일 수 있어요. 자동으로 합치지 않습니다.`, `${ag.length} group(s) where the same link between two files (same endpoints, same direction) is recorded as different sentences — confirms and refutes accrue per sentence, so the signal can look weaker. They are not merged automatically.`)}</div><table>${ag.slice(0, 20).map((g) => `<tr><td class="ty">${esc(g.n)}${tE("건", "")}</td><td>${g.texts.map((x) => esc(x)).join("<br>")}${g.n > g.texts.length ? `<br><span class="ts">${tE(`… 외 ${g.n - g.texts.length}건`, `… ${g.n - g.texts.length} more`)}</span>` : ""}</td></tr>`).join("")}</table>${ag.length > 20 ? `<div class="sub">${tE(`… 외 ${ag.length - 20}묶음`, `… ${ag.length - 20} more group(s)`)}</div>` : ""}`
    : `<div class="sub">${tE("없음 — 같은 연결이 다른 문장으로 따로 쌓인 묶음이 없어요.", "None — no link is recorded under more than one sentence.")}</div>`;
  panel.webview.html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:18px;max-width:900px}
h1{font-size:16px} h2{font-size:13px;margin:16px 0 6px} .sub{color:var(--vscode-descriptionForeground);font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:10px 0}
.card{background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-panel-border);border-radius:6px;padding:10px}
.num{font-size:20px;font-weight:700} .lbl{font-size:12px;margin-top:2px} .sub2{font-size:10.5px;color:var(--vscode-descriptionForeground);margin-top:4px}
.notice{border:1px dashed var(--vscode-panel-border);border-radius:6px;padding:10px;font-size:12px;margin:10px 0}
table{border-collapse:collapse;width:100%;font-size:11.5px} td{border-bottom:1px solid var(--vscode-panel-border);padding:4px 6px;vertical-align:top}
.ts{white-space:nowrap;color:var(--vscode-descriptionForeground)} .ty{white-space:nowrap;font-weight:600}
.limits{margin-top:14px;padding:10px;border-left:3px solid #d9a441;background:var(--vscode-editorWidget-background);font-size:12px}
</style></head><body>
<h1>${tE("정찰 건강 리포트 — 이 프로젝트의 관찰 신호", "Scout health report — this project's observation signals")}</h1>
<div class="sub">${tE("열 때 기준", "as of opening")}: ${esc(new Date().toLocaleString())} · ${tE("정찰 대상", "scout target")}: ${esc(target)}${normWs(target) !== normWs(ws) ? tE(" (세션 폴더와 다름 — 계약 지정 대상 기준 집계)", " (differs from the session folder — figures accrue for the contract-set target)") : ""}</div>
<div class="sub">${tE("전역 임계값 대신 '이 프로젝트의 관찰 일지'가 신뢰 판단 재료입니다(프로젝트별·advisory — 아무것도 자동 강제하지 않음). 닫았다 다시 열면 최신으로 다시 계산돼요.", "Instead of a global threshold, this project's own field journal is the trust evidence (per-project · advisory — nothing is auto-enforced). Close and reopen for a fresh computation.")}</div>
${cards}
<h2>${tE("플랜 게이트", "Plan gate")}</h2>
<div class="sub">${gateLine} — ${tE("지도가 없거나 낡으면 플랜 확정 전에 먼저 지도를 요청(세션당 2회까지·이후 통과·fail-open). 차단 안내에는 위 관찰 신호가 함께 실립니다 — 전역 수치가 아니라 이 프로젝트의 장부가 근거. 켜고 끄기: " + bridgeCmd("scope-gate.js") + " &lt;프로젝트&gt; on|off (현재 언어 슬롯에만 저장 — 한/영 모드는 별도 설정)", "if the map is missing/stale, a map is requested before plan confirmation (up to 2×/session, then passes · fail-open). The block notice carries the observation signals above — this project's journal is the evidence, not a global number. Toggle: " + bridgeCmd("scope-gate.js") + " &lt;repo&gt; on|off (saved to the current language slot only — ko/en modes are configured separately)")}</div>
<h2>${tE("이 신호는 어디서 생기고 어디에 반영되나 — 관찰 신호의 역할", "Where these signals come from and where they act — the role of observation signals")}</h2>
<div class="grid">
${stat("⚙", "1. 감지 (자동)", "1. Sensing (automatic)", "#3ca89a", "정찰 제안·지도 재동봉·검증 답변의 확인과 명시 반박 표기·당신의 직접 확인/정정이 사건(제안·동봉·확인·반박)으로 잡혀요 — 근거 조건을 통과한 사건만 상태를 올리거나 내려요 · 추가 AI 호출 0", "recon proposals, map re-attachments, confirms and explicit refute markers in verification replies, and your direct confirms/corrections become events — only events that pass evidence checks promote or demote status · zero extra AI calls")}
${stat("📔", "2. 기록 (관찰 일지)", "2. Recording (field journal)", "#3ca89a", "이 프로젝트(정찰 대상) 전용 장부에 덧붙이기만 — 반박 이력도 지우지 않고 보존, 반박 뒤 재확인이 쌓이면 복권", "append-only, per project (scout target) — dispute history is never erased; re-confirms after a dispute can rehabilitate")}
${stat("🩺", "3. 해석 (관찰 신호)", "3. Interpretation (observation signals)", "#9a6cdc", "장부를 항목 단위로 보수 집계 — 위 카드의 수치. 모든 프로젝트에 같은 합격선을 들이대는 전역 임계값이 없어요", "the journal is conservatively counted per item — the cards above. No global threshold that judges every project by the same bar")}
${stat("📤", "4. 반영 (4곳)", "4. Application (4 places)", "#d9a441", "정찰 AI에게 보내는 지도 자료 꼬리 · 플랜 게이트 차단 안내 · 이 리포트(셋은 그 순간 장부에서 새로 계산) · 대시보드 관찰 일지 카드 1줄(몇 초 안의 짧은 캐시로 따라잡음)", "the tail of map material sent to the scout AI · the plan-gate block notice · this report (these three recompute from the journal at that moment) · the one-line dashboard signal (catches up within a few seconds via a short cache)")}
</div>
<div class="notice">${tE("<b>차별점 — 고정값이 아니라 자동으로 따라가는 값</b>: 어떤 프로젝트는 파일이 촘촘히 얽혀 있고 어떤 프로젝트는 독립적이라, 하나의 합격 숫자를 박아두면 어딘가에선 반드시 틀립니다. 그래서 정찰 제안과 검증 답변의 확인·명시 반박 표지가 사건으로 자동 기록되고, 근거 조건을 통과한 사건을 바탕으로 이 프로젝트의 상태와 수치가 다시 계산됩니다. 검증된 항목은 다음 정찰 자료에 자동으로 우선 동봉됩니다. 다만 이 관측치가 스스로 합격선을 바꾸거나 코드·Project MAP을 고치지는 않으며, 플랜 게이트도 숫자 하나로 통과·실패를 정하지 않고 상황 근거로 함께 보여줍니다. 사람의 맞음 확인·틀림 정정·고정·차단은 실제 사정을 더 잘 아는 때에만 쓰는 선택적 예외입니다.", "<b>What makes this different — an automatically tracking value, not a fixed one</b>: some projects are tightly coupled, others independent, so any single hard-coded pass number is wrong somewhere. Recon proposals, confirmations, and explicit refute markers in verification replies are recorded automatically; this project's states and figures are then recomputed from events that pass the relevant evidence checks. Verified items are automatically prioritized in future scout packages. These observations do not tune their own pass threshold or edit code or the Project MAP, and the plan gate presents them as contextual evidence rather than deciding pass/fail from one number. Human confirm/correct/pin/ban actions are optional exceptions for when you know the real situation better.")}</div>
<h2>${tE("갈라진 묶음 — 같은 연결이 다른 문장으로 따로 쌓임", "Split groups — the same link recorded as different sentences")}</h2>
${aliasBlock}
<h2>${tE("최근 사건 흐름(최신 12건)", "Recent events (latest 12)")}</h2>
${tl ? `<table>${tl}</table>` : `<div class="sub">${tE("아직 기록된 사건이 없어요 — 정찰 지도가 결합을 제안하면 자동으로 쌓입니다.", "No events recorded yet — they accrue automatically once scout maps propose couplings.")}</div>`}
${ml.dropped ? `<div class="sub">${tE(`ⓘ 판독 불가 기록 ${ml.dropped}줄은 건너뜀(집계에 안 섞임)`, `ⓘ ${ml.dropped} unreadable record line(s) skipped (not counted)`)}</div>` : ""}
<div class="limits">${tE("<b>읽는 법(한계 고지)</b> — 이 수치는 관측치이고 편향은 양방향일 수 있어요. 검증 답변의 '결합반박 #id' 표지는 자동으로 반박 이력에 기록되며, 그중 실제 두 경로 인용·이번 턴 취급 흔적·요청 ID 조건을 통과한 것만 항목을 '틀림 판명'으로 내립니다. 평문 속 암시는 추측하지 않아 반박 이력이 적게 잡힐 수 있고, 반대로 근거 미충족 표기도 이력 수에는 남습니다. 지도에 실려 검증자에게 노출된 항목은 확인이 잘 잡힙니다(검증이 안 돌면 확인 기회 자체가 없음). '재사용 항목 중 확인 이력'은 선후 인과를 주장하지 않습니다. 지도는 후보 목록이지 안전 보장이 아니에요 — 지도 밖 독립 확인을 유지하세요.", "<b>How to read this (limits)</b> — these are observations and the bias can go both ways. An explicit '결합반박 #id' marker is recorded in dispute history automatically; only markers that also pass the two-path citation, current-turn handling, and request-ID checks demote an item to 'disputed'. Implied refutations in ordinary prose are not guessed, so dispute history may be undercounted, while explicit markers that fail evidence checks still remain in the history count. Items exposed to the verifier via map attachment get confirmed more easily (and without verification runs there is no chance to confirm at all). 'Reused items with a confirm' makes no order/causality claim. Maps are candidate lists, not safety guarantees — keep independent checks beyond the map.")}</div>
</body></html>`;
}

// 두뇌 '실제 답' 평시 정보 문구 — 결정 실험(2026-07-08)의 산물: 앱 UI 두 곳(빠른메뉴 줄 라벨 vs 모델 피커 체크마크)이
// 서로 다르게 보이는 표시 결함이 실측됐고, 그때 사용자가 믿을 정본은 '답변마다 대화 기록에 찍히는 실제 모델'이었다.
// 그 정본을 경고가 아닌 상시 정보로 노출한다(어긋남 판정은 기존 drift 경고가 담당 — 여기는 판정 없이 사실만).
// 소스는 drift 계산과 동일(scanCcTranscript/sessionModelMeta — cwd 필터·증분 캐시)이라 경고와 값이 어긋날 수 없다.
function brainActualTexts(ws: string | null): { cc: string; cx: string; sig: string } {
  const none = tE("기록 없음", "no record");
  let cc = none, cx = none, sig = "|";
  if (!ws) return { cc, cx, sig };
  try {
    const ccT = currentTranscriptForWs(ws);
    const a = ccT ? scanCcTranscriptForProject(ccT, ws).actual : null;
    if (a && a.model) {
      cc = `${modelFamily(a.model) || a.model} · ${ageLabel(Date.now() - a.ts, loadLangExt() === "en")}`;
      sig = a.model + sig;
    }
  } catch { /* best-effort — 정보 표시라 실패는 '기록 없음'으로 */ }
  try {
    const links = loadLinks();
    const link = verifierLinkForMode(workspaceLink(links, ws), loadContract(ws).harnessMode);
    const f = link?.codexSession ? findRolloutById(link.codexSession) : undefined;
    if (f) {
      const sm = sessionModelMetaForProject(f, ws);
      const t = Date.parse(sm.ts || "");
      if (sm.model && Number.isFinite(t)) {
        cx = `${sm.model}${sm.effort ? `(${sm.effort})` : ""} · ${ageLabel(Date.now() - t, loadLangExt() === "en")}`;
        sig = sig + sm.model + "|" + (sm.effort || "");
      }
    }
  } catch { /* best-effort */ }
  return { cc, cx, sig };
}
// 탐색자 카드 '마지막 정찰 실행' 문구 — 비용 장부(scout-usage)의 정찰 방식별 lastTs 기준(지도 30장 프루닝과 무관).
// ping(연결 점검)은 정찰이 아니므로 제외. 3트랙이 아닐 땐 카드 자체가 숨겨져 호출 결과 무의미.
function scoutActualText(ws: string | null): string {
  if (!ws) return "";
  try {
    if (loadContract(ws).scoutMode !== "on") return ""; // 2트랙은 숨은 scout-usage 판독도 하지 않는다(P10 화면 경계).
    const sc = readScoutCosts(ws);
    const en = loadLangExt() === "en";
    let best: { arm: string; ts: number } | null = null;
    for (const [arm, v] of Object.entries(sc.byArm || {})) {
      if (arm === "ping") continue;
      const t = Date.parse((v as { lastTs?: string }).lastTs || "");
      if (Number.isFinite(t) && (!best || t > best.ts)) best = { arm, ts: t };
    }
    if (!best) return en ? "no scout run in the last 28 days" : "최근 28일 정찰 실행 없음";
    const armLabel = scoutNameExt(ws, best.arm === "deepseek" ? "deepseek" : best.arm === "codex" ? "codex" : "self"); // 담당 이름 정본(모드 기본 반영)
    return (en ? "last map: " : "마지막 지도: ") + armLabel + " · " + ageLabel(Date.now() - best.ts, en);
  } catch { return ""; }
}

// '연결된 Codex 세션 없음'을 빨강(error) 무결성 경보로 reconcile한다. brain-drift와 같은 '상태 reconcile' 패턴(sig 없는 단일 kind):
// 연결 없으면 1건 유지(없으면 추가), 연결 생기면 제거. ★다른 빨강(verify-incomplete 등)과 달리 ack로는 안 사라진다 —
// ackHere/배너 '확인함'이 이 kind를 제외하므로, 오직 '연결'(수동 link 또는 자동 새 세션 생성·연결)로만 해소된다.
// 이 함수는 session-missing만 건드린다(타 kind·타 ws 보존) → 기존 빨강의 ack 동작은 그대로.
function syncSessionMissing(ws: string | null): void {
  if (!ws) return;
  try {
    withIntegrityLockExt(() => { // P1-② — read~write 한 임계(경고 유실 방지)
    const KIND = "session-missing";
    const events = readIntegrity() as any[];
    const wsMatch = (e: any) => !e.workspace || normWs(e.workspace) === normWs(ws);
    const links = loadLinks();
    const wl = workspaceLink(links, ws) || {}, mode = loadContract(ws).harnessMode, ccMode = mode === "codex-codex";
    const verifier = verifierLinkForMode(wl, mode);
    const missingImpl = ccMode && !wl.implementerSession;
    const roleConflict = ccMode && !!wl.implementerSession && verifier?.codexSession === wl.implementerSession;
    const hasLink = !!verifier?.codexSession && !missingImpl && !roleConflict; // Codex↔Codex는 두 역할이 모두 있고 서로 달라야 준비됨
    const blocked = !hasLink && !!(links.autoNewFailed || {})[normWs(ws)]; // 자동 새 세션 생성이 막힌 상태(연속 실패 폭증방지) → '시도' 대신 '멈춤' 안내
    const sig = roleConflict ? "session-missing:role-conflict" : missingImpl ? "session-missing:implementer" : blocked ? "session-missing:blocked" : "session-missing:normal";
    // detailKo/detailEn 동시 저장(표시는 readVisibleIntegrity가 현재 언어 선택) — 문구는 integrity-i18n.ts STATIC과 자구 일치 유지.
    const dKo = roleConflict
      ? "Codex↔Codex의 현재 구현 세션과 상속된 검증 세션이 같습니다. 자기검증은 허용하지 않습니다. 기존의 다른 Codex 세션을 전용 검증 세션으로 선택하세요. 새 세션은 자동 생성하지 않습니다."
      : missingImpl
      ? "Codex↔Codex 모드인데 구현 Codex 세션이 아직 자동 고정되지 않았습니다. 훅이 설치·신뢰되고 창 리로드로 반영된 상태에서 이 프로젝트의 Codex 대화를 시작·재개하면 현재 보이는 그 세션을 구현자로 고정하고, SessionStart가 제공되지 않는 경우 첫 프롬프트에서 보조 고정합니다. 수동 구현 연결이나 다른 방으로의 우회 전달은 하지 않습니다."
      : blocked
      ? "현재 연결된 Codex 세션이 없고, 자동 생성이 멈춰 있습니다. 'Codex 세션 연결'에서 수동으로 연결하세요. 계속되면 개발자에게 문의해 주세요."
      : "현재 연결된 Codex 세션이 없습니다. 'Codex 세션 연결'에서 수동으로 연결하거나, 검증을 계속 진행하면 새 세션 생성·연결을 자동으로 시도합니다.";
    const dEn = roleConflict
      ? "The current Codex↔Codex implementer is also the inherited verifier. Self-verification is not allowed. Select a different existing Codex session as the dedicated verifier. No session is created automatically."
      : missingImpl
      ? "Codex↔Codex has not automatically pinned an implementer yet. With the hooks installed, trusted, and applied via a window reload, sending a prompt in this project's visible Codex conversation pins that exact session. There is no manual implementer link or hidden relay to another room."
      : blocked
      ? "No Codex session is linked and auto-creation is paused. Link one manually under 'Codex Session Link'. If this persists, please report it."
      : "No Codex session is linked. Link one manually under 'Codex Session Link', or keep verifying and a new session will be created and linked automatically.";
    const detail = tE(dKo, dEn);
    // 연결 있으면 이 ws의 session-missing 전부 제거. 없으면 '현재 sig + 미확인'만 보존(상태가 정상↔막힘으로 바뀌어 sig가 다르거나 ack된 건 제거 → 아래서 새 detail로 재생성).
    // ★ack된 것·옛 sig를 제거+재생성하므로 (1)외부 ack-all로 ack돼도 (2)정상↔막힘 전환에도 연결 없는 한 항상 '최신 detail의 빨강'이 유지된다('연결로만 해소' + detail 자동 갱신).
    const kept = events.filter((e) => e.kind !== KIND || !wsMatch(e) || (!hasLink && e.sig === sig && !e.ack));
    const present = kept.some((e) => e.kind === KIND && wsMatch(e)); // 살아남은(현재 sig·미확인) session-missing이 있나
    if (!hasLink && !present) {
      kept.push({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ack: false, ts: new Date().toISOString(), session: "", workspace: ws, kind: KIND, severity: "error", detail, detailKo: dKo, detailEn: dEn, sig });
    }
    if (kept.length !== events.length || kept.some((e, i) => e !== events[i])) atomicWrite(INTEGRITY_FILE, JSON.stringify({ events: kept.slice(-50) }));
    });
  } catch { /* best-effort */ }
}
// 무결성 경보 툴팁: 상태바 '바로 위'에 뜨는 '인터랙티브 호버'(MarkdownString+command 링크) — 마우스를 올려 링크 클릭 가능.
// 평범한 문자열 툴팁과 달리 호버 안으로 진입 가능(VS Code #126753 fixed; 상태바 항목에 command가 있어야 마크다운 호버가 뜸 — 충족).
// isTrusted는 우리 두 커맨드로만 좁힌다(임의 command: 링크 실행 방지). $(icon)은 supportThemeIcons로 렌더.
function alertTooltip(headMd: string): vscode.MarkdownString {
  const md = new vscode.MarkdownString(
    headMd + tE(`\n\n---\n\n[$(check) **확인함** — 이 창 경고 읽음](command:codexBridge.ackHere)\n\n[$(dashboard) **대시보드 열기**]`,`\n\n---\n\n[$(check) **Acknowledge** — read this window's alerts](command:codexBridge.ackHere)\n\n[$(dashboard) **Open dashboard**]`) + `(command:codexBridge.openDashboard)`,
  );
  md.isTrusted = { enabledCommands: ["codexBridge.ackHere", "codexBridge.openDashboard"] };
  md.supportThemeIcons = true;
  return md;
}

// 검증 파이프라인 라이브 단계: 훅/브릿지가 phase.json에 기록한 단계 + 코덱스 rollout 성장 + staleness로
// 사용자에게 진행을 보여준다(토큰 스트림 아님, 파일변화 기반). 단계: 대기/Claude작업중/검증요청됨/Codex생성중/반영중/완료/판단대기/미완.
interface LiveStage { key: string; label: string; icon: string; spin: boolean; round: number; color: string }
function readPhaseRaw(): { phase?: string; round?: number; session?: string; workspace?: string; ts?: string } {
  // [4a f-3c20a5da] 이 창 워크스페이스 전용 진행 기록 우선 — 다른 프로젝트의 동시 진행이 전역 파일을 덮어써도
  // 이 창의 라이브 표시(selecting 등)가 소거되지 않는다. ws 파일 부재(구 런타임)=legacy 전역 폴백.
  try {
    const ws = dashboardWorkspace();
    const lib: any = bridgeLib();
    if (ws && lib && typeof lib.phaseFileFor === "function") {
      try { return JSON.parse(fs.readFileSync(String(lib.phaseFileFor(ws)), "utf8")) || {}; } catch { /* legacy 폴백 */ }
    }
  } catch { /* legacy 폴백 */ }
  try { return JSON.parse(fs.readFileSync(PHASE_FILE, "utf8")) || {}; } catch { return {}; }
}
// 연결 세션 rollout이 '최근 쓰인' 상태인가(mtime 최근 N초) → 코덱스가 지금 답을 쓰는 중으로 추정.
// (정확히 size 증가가 아니라 recent-mtime 근사 — 브릿지가 동기로 막혀 있어도 파일 갱신으로 감지하는 게 목적.)
function linkedRolloutRecentlyWritten(linkedId: string | null, withinMs = 12000): boolean {
  if (!linkedId) return false;
  try { const f = findRolloutById(linkedId); if (!f) return false; return Date.now() - fs.statSync(f).mtimeMs < withinMs; } catch { return false; }
}
function computeLiveStage(linkedId: string | null): LiveStage | null {
  const p = readPhaseRaw();
  if (!p.phase) return null;
  // 창 격리: phase.json은 모든 VS Code 창이 공유하는 한 파일이라, 필터 없이 읽으면 '다른 창'의
  // 검증 진행이 이 창에 새어 보인다(대표 UI 신뢰 문제). 이 창의 워크스페이스 것만 보인다.
  // (activePermissionMode의 누수 차단과 같은 normWs 비교 패턴.) 모든 writePhase 기록부가 workspace를 넣음.
  const ws = dashboardWorkspace();
  if (!ws) return null; // 폴더 없는 빈 창 = 프로젝트 없음 → 진행 표시 안 함(전역 누수 차단)
  if (p.workspace && normWs(p.workspace) !== normWs(ws)) return null; // 다른 창의 진행은 숨김
  const ts = Date.parse(p.ts || "");
  const phaseStaleMs = Math.max(PHASE_STALE_FLOOR_MS, clampVerifyTimeout(loadLinks().settings?.verifyTimeoutMin) * 60 * 1000 + 5 * 60 * 1000);
  if (!Number.isFinite(ts) || Date.now() - ts > phaseStaleMs) return null; // 사용자 대기시간 안에는 진행 표시를 stale로 숨기지 않음
  const round = Number(p.round) || 0;
  // color = 상태바 '글자색'(status.color, 임의 ThemeColor 가능). 배경색은 VS Code가 error/warning만 허용하므로
  // 단계별 다색은 글자색으로 표현하고, 빨강 배경은 무결성 경보 전용으로 둔다.
  switch (p.phase) {
    case "claude-working": return { key: "claude", label: tE("Claude 작업중","Claude working"), icon: "$(pencil)", spin: false, round, color: "charts.blue" };
    case "codex-implementing": return { key: "claude", label: tE("Codex 구현중","Codex implementing"), icon: "$(pencil)", spin: false, round, color: "charts.blue" };
    case "codex-verifying":
      return linkedRolloutRecentlyWritten(linkedId)
        ? { key: "codex-gen", label: tE("Codex 생성중","Codex generating"), icon: "$(sync~spin)", spin: true, round, color: "charts.green" }
        : { key: "codex-req", label: tE("코덱스에 검증 요청","verify requested to Codex"), icon: "$(sync~spin)", spin: true, round, color: "charts.yellow" };
    case "selecting": return { key: "selecting", label: tE("서고 수칙 선별중","selecting archive rules"), icon: "$(sync~spin)", spin: true, round, color: "charts.blue" }; // [4a] worker 선별 단계(§3 selecting)
    case "rejudging": return { key: "rejudge", label: tE("검증 답 반영중","applying verify answer"), icon: "$(pencil)", spin: false, round, color: "charts.orange" };
    case "done": return { key: "done", label: tE("검증 완료","verify done"), icon: "$(check)", spin: false, round, color: "charts.green" };
    case "held": return { key: "held", label: tE("검증 상한 · 사용자 판단 대기","verification cap · awaiting user decision"), icon: "$(question)", spin: false, round, color: "charts.yellow" };
    case "cap-settled": return { key: "cap-settled", label: tE("검증 상한 · 자동 정리 완료(통과 아님)","verification cap · triage complete (not a pass)"), icon: "$(checklist)", spin: false, round, color: "charts.yellow" };
    case "incomplete": return { key: "incomplete", label: tE("검증 미완","unverified"), icon: "$(alert)", spin: false, round, color: "charts.red" };
    default: return null;
  }
}

// 연결 코덱스 세션 rollout에서 누적 토큰(마지막 token_count의 total_token_usage)을 읽는다. usage-monitor와 같은 token_count 구조.
// 파일 끝 256KB만 읽어(rollout 끝에 최신 token_count가 있음) 마지막 total_token_usage를 잡는다. 한 세션 누적값 — 그 세션이 여러 폴더를 오갔다면 합산이다(폴더별 정밀 분해는 turn별 delta+cwd 필요, 다음 정밀화).
// rollout 파일 끝 일부(bytes)만 읽어 문자열로 — token_count는 끝 근처라 전체를 안 읽는다(대용량 rollout 대비).
function readTail(file: string, bytes: number): string {
  const fd = fs.openSync(file, "r");
  try {
    const sz = fs.fstatSync(fd).size;
    const start = Math.max(0, sz - bytes);
    const len = Math.min(sz, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    return buf.toString("utf8");
  } finally { fs.closeSync(fd); }
}
// 파일 머리 일부만 — transcript '대화 시작 시각'(첫 timestamp) 산출용(readTail의 대칭).
function readHead(file: string, bytes: number): string {
  const fd = fs.openSync(file, "r");
  try {
    const sz = fs.fstatSync(fd).size;
    const len = Math.min(sz, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, 0);
    return buf.toString("utf8");
  } finally { fs.closeSync(fd); }
}
function readSessionTokens(file: string): CodexTokens | null {
  try {
    let tk = parseSessionTokens(readTail(file, 256 * 1024));
    if (!tk) tk = parseSessionTokens(readTail(file, 2 * 1024 * 1024)); // 끝 256KB에 token_count 없으면(뒤에 큰 메시지가 쌓인 경우) 더 크게 재시도
    return tk;
  } catch { return null; }
}
function computeState(turnsN: number): BridgeState {
  const ws = dashboardWorkspace();
  // 언어 슬롯 단일 스냅샷(구현검증 9차 지적 2): 다른 창이 language.json을 계산 도중 바꾸면 'ko 파일+en 기본값'
  // 같은 슬롯 혼합이 한 푸시에 결합될 수 있다 — 계약·기본 원칙·정찰·lang 필드 전부 같은 캡처를 쓴다.
  const langSnap = loadLangExt();
  syncCodexImplementerAutoPin(ws);
  const links = loadLinks();
  const contract = loadContract(ws, langSnap);
  const rawLink = workspaceLink(links, ws);
  const link = verifierLinkForMode(rawLink, contract.harnessMode);
  const linkedId: string | null = link?.codexSession ?? null;
  const implementerId: string | null = contract.harnessMode === "codex-codex" ? (rawLink?.implementerSession ?? null) : null;
  const hookHealth = codexHookHealth(ws, rawLink);
  const prefState = modelPrefForMode(links, ws, contract.harnessMode);

  let turns: Turn[] = [];
  let turnsTrimmed = false;
  let turnsStart = 0;
  let turnsInnerTrimmed = false;
  let lastActivity: string | null = null;
  let modelMeta: { model: string; effort: string; models: string[] } = { model: "", effort: "", models: [] };
  let codexTokens: CodexTokens | null = null;
  let implementerTokens: CodexTokens | null = null;
  let implementerModelMeta: { model: string; effort: string; models: string[]; ts: string } = { model: "", effort: "", models: [], ts: "" };
  let implementerActualAge = "";
  if (linkedId) {
    const file = findRolloutById(linkedId);
    if (file) {
      const racc = rolloutAccFor(file);
      const allTurns = toTurns(racc.msgs);
      turns = allTurns.slice(-Math.max(1, turnsN));
      turnsStart = Math.max(0, allTurns.length - Math.max(1, turnsN)); // 전체 기준 시작 순번(창이 밀려도 각 턴의 전역 순번은 불변 — 보관 상한 절삭 시에만 이동[기존 고지 배너 케이스])
      // 두 원인을 구분 고지(단일 표지는 원인 오표기·창 찼을 때 침묵 — Codex 반례): ①턴 통째 제거는 요청 창을
      // 못 채울 때만 ②선두 턴 내부 생략은 그 턴이 화면에 있을 때(표시=마지막 N턴이므로 전체≤N일 때 선두가 보임).
      turnsTrimmed = racc.turnsDropped && allTurns.length < Math.max(1, turnsN);
      turnsInnerTrimmed = racc.firstTurnInnerDropped && allTurns.length <= Math.max(1, turnsN);
      modelMeta = sessionModelMetaForProject(file, ws); // 논리 프로젝트+명시된 실제 작업 폴더 기준 — drift 경고와 일관
      codexTokens = readSessionTokens(file); // 연결 세션 누적 토큰(검증 비용 카드)
      try {
        lastActivity = new Date(fs.statSync(file).mtimeMs).toLocaleString();
      } catch {
        /* ignore */
      }
    }
  }
  if (implementerId) {
    const file = findRolloutById(implementerId);
    if (file) {
      implementerTokens = readSessionTokens(file);
      implementerModelMeta = sessionModelMetaForProject(file, ws);
      const actualTs = Date.parse(implementerModelMeta.ts || "");
      if (Number.isFinite(actualTs)) implementerActualAge = ageLabel(Date.now() - actualTs, loadLangExt() === "en");
    }
  }
  const pref: any = prefState.pref;
  const scope = readScopeState(ws);       // 3트랙 변경 감지(내부에서 scoutMode 확인·캐시)
  const scoutMaps = readScoutMaps(ws);    // 3트랙 지도 게시판(읽기 전용)
  const dsView = readDeepseekView();      // 고급설정 표시 + 사용량 카드 '지금 설정' 둘 다 쓰므로 한 번만 읽는다
  const scoutCodexPrefs = readScoutCodexPrefsExt(); // 위와 같은 이유(중복 파일 판독 방지)

  const hid = hiddenSessions();
  const mkCand = (r: { id: string; file: string; mtime: number }): Candidate => ({
    id: r.id,
    when: r.mtime ? new Date(r.mtime).toLocaleString() : "",
    snippet: firstSnippet(r.file),
    linked: r.id === linkedId,
    implementer: r.id === implementerId,
    verifierSource: r.id === linkedId ? String(link?.verifierSource || "") as Candidate["verifierSource"] : "",
  });
  // 전체 스캔 후 '숨김 제외 → 상위 N'. walk()는 limit과 무관하게 이미 전수 순회하므로 limit만 키워도 비용 동일.
  // 이렇게 해야 브릿지(find/ask: 전수→숨김제외→slice)와 일치하고, 오래된 숨김 세션도 복원 목록에 남는다.
  const allRoll = recentRollouts(99999);
  const candidates: Candidate[] = allRoll.filter((r) => !hid.has(r.id)).slice(0, 12).map(mkCand);
  const hiddenCandidates: Candidate[] = allRoll.filter((r) => hid.has(r.id)).slice(0, 50).map(mkCand);

  // 모델·생각강도 옵션은 계정 캐시에서 온다. 못 읽으면 '왜'를 알려줄 진단 문구(빈 문자열=정상).
  const availModels = readModelsCache();
  let modelsCacheNote = "";
  if (!availModels.length) {
    modelsCacheNote = fs.existsSync(path.join(CODEX_HOME, "models_cache.json"))
      ? tE("계정 모델 목록을 읽었지만 표시할 모델이 없어 기본값으로 보여줘요(코덱스 갱신/버전 확인).","Read the account model list but found none to show — falling back to defaults (check Codex update/version).")
      : tE("계정 모델 목록 파일을 못 찾아 기본값으로 보여줘요 — 코덱스가 아직 목록을 안 받았거나 폴더 위치(CODEX_HOME)가 바뀐 경우예요.","Model list file not found — showing defaults. Codex may not have fetched it yet, or CODEX_HOME moved.");
  }

  // 세션 후보가 0개(연결할 세션이 안 뜸)면 '지금 어느 home/sessions를 보는지·codex·출처'를 노출 → 침묵 실패를 자가진단 가능하게.
  let sessionDiag: BridgeState["sessionDiag"] = null;
  if (!candidates.length && !hiddenCandidates.length) {
    let sessionsExists = false;
    try { sessionsExists = fs.existsSync(SESSIONS_DIR); } catch { /* ignore */ }
    const envHome = (process.env.CODEX_HOME || "").trim();
    const fileHome = readTextSafe(path.join(BRIDGE_DIR, "codex-home.txt")).trim();
    const source = envHome && envHome === CODEX_HOME ? tE("환경변수 CODEX_HOME","env CODEX_HOME")
      : fileHome && fileHome === CODEX_HOME ? tE("자동탐지(codex-home.txt)","auto-detected (codex-home.txt)")
      : tE("기본값 ~/.codex","default ~/.codex");
    sessionDiag = { home: CODEX_HOME, source, sessionsDir: SESSIONS_DIR, sessionsExists, codexBin: resolveCodexPathForBridge() || tE("설정·형제확장에서 못 찾음 → PATH의 codex 시도", "not found via setting/sibling extension → trying codex on PATH") };
  }

  // 두뇌 drift를 integrity로 동기화(상태바/배너) — syncBrainDriftFor가 settings/transcript/rollout을 직접 읽어 계산한다.
  // 대시보드(computeState)·상태바 render() 양쪽에서 같은 함수를 호출하므로, 대시보드를 안 열어도 상태바에 drift가 뜬다.
  syncBrainDriftFor(ws);
  syncSessionMissing(ws);
  syncCodexHookHealth(ws);

  // P10 증분 2: 설정된 실제 지도 저장소를 한 번만 해석한다. 다른 대상이
  // 설정되었을 때 대시보드 작업공간을 대신 집계해서는 안 된다.
  const mapActualRepo = (() => {
    if (!ws || contract.scoutMode !== "on") return null;
    try {
      const CL10: any = bridgeLib();
      if (!CL10 || typeof CL10.resolveScoutRepo !== "function") return null;
      const resolved = CL10.resolveScoutRepo(ws, contract);
      return resolved && typeof resolved.repo === "string" && resolved.repo.trim() ? resolved.repo : null;
    } catch { return null; }
  })();
  // 기존 P9 순서와 부작용은 정확히 한 번 유지한다. P10은 이 결과만 재사용하며
  // 향후 통계 화면을 열거나 새로 고친다는 이유로 별도 스윕을 시작하지 않는다.
  let intentState: any | null = null;
  let rvSnap: any | null = null; // mapReadiness 스냅샷 — enrich.humanAction 판정이 같은 푸시의 준비 상태를 봄
  const collectIntentState = () => {
    if (!ws) return null;
    try {
      if (contract.scoutMode !== "on") return null;
      const repo9 = mapActualRepo || ws;
      const MI9: any = require(path.join(BRIDGE_DIR, "map-intent.js"));
      const recovery = MI9.collectRecoveryState(repo9, { ws });
      let dashboard: any = null, sweep: any = null;
      if (recovery && recovery.ok && recovery.topologyState === "ok" && typeof recovery.mapId === "string") {
        sweep = MI9.sweepIntentAuto(repo9, recovery.mapId, { ws });
        dashboard = MI9.collectIntentDashboard(repo9, recovery.mapId);
      }
      return {
        repo: repo9,
        recovery,
        dashboard,
        sweep: sweep ? { ok: !!sweep.ok, outcome: sweep.outcome, scanned: sweep.scanned || 0, applied: sweep.applied || 0, declined: sweep.declined || 0, conflicts: sweep.conflicts || 0, errors: sweep.errors || 0 } : null,
      };
    } catch { return null; }
  };
  const collectMapCurrent = (currentIntent: any | null) => collectCurrentMapState(contract.scoutMode === "on", mapActualRepo, currentIntent, {
    readProjection: (repo) => {
      const MR10: any = require(path.join(BRIDGE_DIR, "map-reader.js"));
      if (!MR10 || typeof MR10.readMapProjection !== "function") throw new Error("map reader unavailable");
      return MR10.readMapProjection(repo);
    },
    deriveFreshness: (repo, projection) => {
      const MR10: any = require(path.join(BRIDGE_DIR, "map-reader.js"));
      if (!MR10 || typeof MR10.deriveFreshness !== "function") throw new Error("freshness reader unavailable");
      return MR10.deriveFreshness(repo, projection);
    },
  });
  // P10 증분 3: 2트랙이면 collectMapHistoryState가 repo key·통계 파일·실행 잠금 수집기를
  // 하나도 호출하지 않는다. 3트랙에서도 actual repo의 익명 키로만 접고 원 경로는 웹뷰에 싣지 않는다.
  let mapHistoryState: ReturnType<typeof collectMapHistoryState> = null;
  const collectMapHistory = () => collectMapHistoryState(contract.scoutMode === "on", mapActualRepo, Date.now(), normWs, {
    repoKeyFor: (repo) => {
      const CL10: any = bridgeLib();
      if (!CL10 || typeof CL10.repoKeyForStats !== "function") throw new Error("stats key unavailable");
      return CL10.repoKeyForStats(repo);
    },
    readUsage: () => fs.readFileSync(MAP_USAGE_FILE, "utf8"),
    readAutomation: () => fs.readFileSync(MAP_AUTOMATION_FILE, "utf8"),
    observeRunLock: (repoKey) => observeMapRunLock(repoKey),
  });

  return {
    workspace: ws,
    linkedId,
    implementerId,
    claudeVerifierId: rawLink?.codexSession ?? null,
    verifierSource: (link?.verifierSource || "none") as BridgeState["verifierSource"],
    linkedSnippet: linkedId ? (candidates.find((c) => c.id === linkedId)?.snippet ?? hiddenCandidates.find((c) => c.id === linkedId)?.snippet ?? "") : "",
    linkedAt: link?.linkedAt ?? null,
    lastActivity,
    turns,
    turnsTrimmed,
    turnsStart,
    turnsInnerTrimmed,
    candidates,
    hiddenCandidates,
    contract,
    lang: langSnap,                      // 전역 언어(ko/en) — 계약·base 축과 같은 스냅샷(9차 지적 2: 슬롯 혼합 차단)
    otherSlotRules: otherSlotHasRules(ws, langSnap), // 반대 언어 슬롯에만 규칙 있음 → '사라진 게 아님' 안내(langSnap 동일 슬롯)
    // base 축(기본 원칙+정찰 태도층) — strict 단일 판독의 신뢰·데이터를 같은 푸시에 결속(8차 지적 4)
    ...computeBaseState(ws, contract, langSnap),
    // P-12 v2.4: 보관함(범위 밖 제안+판단 대기 [주의]) 가시화. '검토 기한' 강조는 표시 전용 휴리스틱(30일 경과 또는 3회 재발견 —
    // 2d의 정식 reviewDue 계약이 동결되면 그 계약으로 대체·이 상수는 캐논/게이트에 미사용).
    backlog: (() => {
      try {
        const lib = bridgeLib();
        if (!ws || !lib || typeof lib.readBacklog !== "function") return null;
        const r = lib.readBacklog(ws);
        return { ...computeBacklogView(r.items || [], Date.now()), corrupt: Number(r.corrupt) || 0, readError: r.readError === true, wsKey: typeof lib.wsKeyFor === "function" ? String(lib.wsKeyFor(ws)) : "" }; // wsKey=행 처리 버튼의 오귀속 방지 결속(2026-08-21)
      } catch { return null; }
    })(),
    // 재확인(증분 4b): 근거 재확인 장부 요약(읽기 전용 표시 — 처분·발송은 브릿지 소관). null=구 설치본/부재.
    challenges: (() => {
      try {
        const ech = evidenceChallengeLib();
        if (!ws || !ech || typeof ech.listChallenges !== "function") return null;
        const unacked = new Set<string>(readIntegrity().filter((e) => e && e.ack !== true && e.id).map((e) => String(e.id)));
        return computeChallengeView(ech.listChallenges(ws), Date.now(), unacked);
      } catch { return null; }
    })(),
    movedRules: (() => {
      // [§4-B ③] 하네스 문장 중 훅이 막아 지시문에서 뺀 것 — 배포된 contract-lib의 장부 상수(코드 소유 데이터)를 그대로 보인다
      try {
        const CLm: any = require(path.join(BRIDGE_DIR, "contract-lib.js"));
        const arr: any[] = Array.isArray(CLm.DIRECTIVE_MOVED) ? CLm.DIRECTIVE_MOVED : [];
        return { count: arr.length, items: arr.map((it: any) => ({ id: String(it?.id || ""), ko: String(it?.ko || ""), en: String(it?.en || ""), hooks: Array.isArray(it?.hooks) ? it.hooks.map((h: any) => String(h)) : [] })) };
      } catch { return { count: 0, items: [] }; }
    })(),
    usedMemory: (() => {
      // [UI 개편 2차] 브릿지 attach 장부(stats/attach.jsonl)의 이 폴더 최신 1건 — 개요 '이번 검증에 실린 기억'
      try {
        if (!ws) return null;
        const raw = fs.readFileSync(path.join(BRIDGE_DIR, "stats", "attach.jsonl"), "utf8");
        const lines = raw.split("\n").filter(Boolean);
        const key = normWs(ws);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const j = JSON.parse(lines[i]);
            if (j && typeof j.ws === "string" && normWs(j.ws) === key) {
              return { ts: String(j.ts || ""), items: Array.isArray(j.items) ? j.items.slice(0, 12).map((x: any) => ({ path: String(x?.path || ""), note: String(x?.note || "") })) : [], couplings: Number(j.couplings || 0), selOver: j.selOver && typeof j.selOver === "object" ? { count: Number(j.selOver.count || 0), bytesTotal: Number(j.selOver.bytesTotal || 0), itemsMax: Number(j.selOver.itemsMax || 0), bytesMax: Number(j.selOver.bytesMax || 0) } : null, omitted: j.omitted === true };
            }
          } catch { /* 깨진 줄은 건너뜀 — 장부 오염이 화면을 막지 않게 */ }
        }
        return null;
      } catch { return null; } // 부재=기록 없음(정상)
    })(),
    decisions: (() => {
      // [§7 4-2b] 결정 장부의 열린 항목 — 개요 '지금 정할 것' 합산+검증 탭 카드(읽기 전용 · 답은 CLI decisions choose|delegate — 장부가 단일 권위).
      try {
        const lib = bridgeLib() as any;
        if (!ws || !lib || typeof lib.readDecisions !== "function") return null;
        const r = lib.readDecisions(ws, (typeof lib.repoKeyNow === "function" && lib.repoKeyNow(ws)) ? { repoKey: lib.repoKeyNow(ws) } : undefined); // [저장소 분할 단일 규칙] 화면의 '지금 정할 것'=현재 정찰 대상 저장소 항목만(ab-1)
        const open: any[] = Array.isArray(r && r.open) ? r.open : [];
        const en = typeof lib.loadLang === "function" && lib.loadLang() === "en";
        const items = open.map((x: any) => ({ // 전량(장부에 상한이 없으므로 화면도 상한 없음 — 조용한 절단은 31번째부터 CLI 전용으로 되돌리는 결함·1회차 blocker)
          id: String(x?.decisionId || ""), question: String(x?.question || ""), kind: String(x?.kind || ""), origin: String(x?.origin || ""), ts: String(x?.ts || ""),
          block: (() => { try { return typeof lib.renderDecisionBlock === "function" ? String(lib.renderDecisionBlock(x, en)) : ""; } catch { return ""; } })(),
        }));
        return { open: open.length, items };
      } catch { return null; }
    })(),
    closeouts: (() => {
      // [RULE-SUPPLY 묶음 3 §4] 검증 상한 마감 기록 — 장부 꼬리 판독만(읽기 전용 · 개요 '지금 정할 것' 합산 없음 — 사용자 판단은 결정 장부가 맡음)
      try { if (!ws) return null; const VH9: any = require(path.join(BRIDGE_DIR, "verify-cap-handoff.js")); return typeof VH9.closeoutView === "function" ? VH9.closeoutView(ws) : null; } catch { return null; }
    })(),
    curation: (() => {
      // [CURATION v3 §3 E·F] 정리 제안 요약·측정 — 장부 판독만(실행 없음). 개요 '지금 정할 것'엔 합산하지 않는다(후보 자체는 기존 '수칙서 후보' 항목이 담당).
      try { if (!ws) return null; const CU9: any = require(path.join(BRIDGE_DIR, "curation.js")); return typeof CU9.curationSummary === "function" ? CU9.curationSummary(ws) : null; } catch { return null; }
    })(),
    userWords: (() => {
      // [RULE-SUPPLY 묶음 2-나-2 2단계] 사용자 말 분류 화면 자료 — 장부 판독만(실행 없음). 규칙 칸·결정 기록 제안은 개요 '지금 정할 것'에 합산(아래 decideActs).
      try { if (!ws) return null; const CF9: any = require(path.join(BRIDGE_DIR, "classify.js")); return typeof CF9.userWordsView === "function" ? CF9.userWordsView(ws) : null; } catch { return null; }
    })(),
    rulesFlow: (() => {
      // [HARNESS-STRUCTURE §B3 · D4] 수칙 흐름 4칸 — 순수 계산 모듈(bridge/rules-flow.js)이 장부·상수를 모아 준다. 개요 '지금 정할 것'엔 합산하지 않는다.
      try { if (!ws) return null; const RF9: any = require(path.join(BRIDGE_DIR, "rules-flow.js")); return typeof RF9.rulesFlowFor === "function" ? RF9.rulesFlowFor(ws, { lang: loadLangExt() }) : null; } catch { return null; }
    })(),
    ruleCheck: (() => {
      // [RULE-COMPLIANCE §3 D] 규칙 자가점검 요약 — 현재 운용 모드의 구현자 규칙(사용자 글 그대로)·체크리스트 옵션·최근 30턴 fold 집계. 개요 '지금 정할 것'엔 합산하지 않는다.
      try {
        const lib = bridgeLib() as any;
        if (!ws || !lib || typeof lib.rulesFpOf !== "function" || typeof lib.ruleCheckSummary !== "function" || typeof lib.normRules !== "function") return null;
        const c9 = lib.loadContract(ws);
        const host: "claude" | "codex" = c9 && c9.harnessMode === "codex-codex" ? "codex" : "claude";
        const rules: string[] = lib.normRules(host === "codex" ? c9.codexImplementer : c9.claude);
        const checklist = host === "codex" ? c9.codexImplementerChecklist !== false : c9.claudeChecklist !== false;
        const rulesFp = String(lib.rulesFpOf(rules));
        return { host, checklist, rules, rulesFp, summary: lib.ruleCheckSummary(ws, host, rulesFp, rules.length, 30) };
      } catch { return null; }
    })(),
    uiTheme: loadUiTheme(),
    baseAvailable: bridgeLib() !== null,
    permissionMode: activePermissionMode(ws),
    codexReady: !!resolveCodexPathForBridge(),
    onboardDismissed: fs.existsSync(path.join(BRIDGE_DIR,"onboard-dismissed")),
    modelCurrent: modelMeta.model,
    effortCurrent: modelMeta.effort,
    implementerModelCurrent: implementerModelMeta.model,
    implementerEffortCurrent: implementerModelMeta.effort,
    implementerActualAge,
    codexHookReady: hookHealth.ready,
    codexHookReason: hookHealth.reason,
    codexHookChecking: codexHookTrustChecking(ws, hookHealth),
    codexHookNote: hookHealth.reason === "hook-pending" ? codexHookPendingLine(hookHealth) : null, // [설계 B] 온보딩 4단계의 '확인 전' 한 줄(설치 시각·연결된 대화 날짜)
    modelPref: typeof pref.model === "string" ? pref.model : "",
    reasoningPref: typeof pref.reasoning === "string" ? pref.reasoning : "",
    modelPrefInherited: prefState.inherited,
    knownModels: modelMeta.models,
    availModels,
    modelsCacheNote,
    sessionDiag,
    // scope·scoutMaps는 낡은 지도 계산이 함께 쓰므로 위에서 상수로 뽑는다(아래 scoutMapStale 참조)
    integrity: readVisibleIntegrity(ws),
    live: computeLiveStage(linkedId),
    verifyTimeoutMin: clampVerifyTimeout(links.settings?.verifyTimeoutMin),
    verifyStats: readVerifyStats(ws), // 탭2 검증 통계(기간별 분포·전환·히트맵) — 이 폴더(ws) 기준
    codexTokens,                      // 연결 코덱스 세션 누적 토큰(검증 비용 카드)
    implementerTokens,
    claudeTokens: readClaudeTokens(ws), // 이 폴더 클로드 작업 토큰(28일) — 코덱스와 분리
    projectStats: readProjectStats(),   // 프로젝트별 비교(전체 폴더 28일)
    scope,                              // 범위 장부 후보(3트랙에서만 — 내부에서 scoutMode 확인·캐시)
    scoutMaps,                          // 영향지도 게시판(3트랙에서만 — 러너가 보관한 지도 읽기 전용)
    scoutMapStale: computeScoutMapStale(ws, scope, scoutMaps), // 낡은 지도 배지 — 최신 지도 생성 후 더 바뀐 seed 파일 수(경고 아님·게시판 표기)
    scoutLive: readScoutLive(ws),       // 지도 생성중 신호(러너 실행 동안만 — 카드 '지금:'과 상태바 라벨)
    scoutTarget: (() => { if (!ws) return null; try { if (loadContract(ws).scoutMode !== "on") return null; const r = scoutTargetFor(ws); const dr = detectScoutTargetDriftExt(r.repo, ws); return { repo: r.repo, differs: normWs(r.repo) !== normWs(ws), invalid: r.source === "ws-fallback-invalid", configured: r.source === "contract" || r.source === "contract-other-lang", inherited: r.source === "contract-other-lang", drift: dr.drift ? { repo: dr.repo as string, sample: dr.sample || 0, agree: dr.agree || 0 } : null }; } catch { return null; } })(),
    scoutGate: (() => { if (!ws) return null; try { if (loadContract(ws).scoutMode !== "on") return null; return effectiveScoutGate(ws); } catch { return null; } })(),
    bridgeStale: bridgeStaleView(), // 브릿지 판 어긋남(창 미로드) — 매 렌더 관측·최초 감지 시 1회 알림
    scoutNames: scoutNamesExt(ws), // 담당 표시명(정찰 on/off 무관 — 고급설정 키 안내 등 상시 표면이 쓴다)
    scoutArm: (() => { if (!ws) return null; try { if (loadContract(ws).scoutMode !== "on") return null; return scoutArmViewExt(ws); } catch { return null; } })(), // slot은 뷰가 계산과 원자 결속해 반환(3차 blocker — 사후 재판독 금지)
    mapMode: (() => { if (!ws) return null; try { if (loadContract(ws).scoutMode !== "on") return null; const CLx: any = bridgeLib(); return CLx && CLx.mapModeView ? CLx.mapModeView(ws) : null; } catch { return null; } })(), // P7 — 3트랙에서만
    mapExcerpt: (() => { if (!ws) return null; try { if (loadContract(ws).scoutMode !== "on") return null; const EX9: any = require(path.join(BRIDGE_DIR, "enrich-excerpt-cfg.js")); const v9 = EX9.mapExcerptView(ws, loadLangExt(), contractFileFor); return { ws, raw: v9.raw, eff: v9.eff, source: v9.source, slot: v9.slot, presetKey: v9.presetKey, presets: EX9.MAP_EXCERPT_PRESETS, bounds: { filesMin: EX9.EXCERPT_FILES_MIN, filesMax: EX9.EXCERPT_FILES_MAX, charsMin: EX9.EXCERPT_CHARS_MIN, charsMax: EX9.EXCERPT_CHARS_MAX }, text: EX9.excerptCfgText(v9.eff, loadLangExt()) }; } catch { return null; } })(), // 묶음 3 — 발췌 범위 옵션(3트랙에서만 · 설치본 모듈이 없으면 null=줄 숨김)
    mapReadiness: (rvSnap = (() => { if (!ws) return null; try { if (loadContract(ws).scoutMode !== "on") return null; const CLx: any = bridgeLib(); const rv9 = CLx && CLx.mapReadinessView ? CLx.mapReadinessView({ precisionFpNow: precisionFpNowExt(), selfFpNow: selfFpNowExt() }) : null; maybeAutoReprobe(ws, rv9); annotateAutoReprobe(ws, rv9); return rv9; } catch { return null; } })()), // P7 — 저장 레코드+현재 지문 재대조(precision·self 지문은 호스트 주입)+지문 변경 자동 재점검(fp당 1회). rvSnap=아래 enrich의 사람 조치 판정이 같은 스냅샷을 쓰도록 보관(재계산 금지)
    enrich: (() => { // P8 증분 4 — 자동 보강 상태(동의·장부 요약)+ⓒ tick 발동
      if (!ws) return null;
      try {
        if (loadContract(ws).scoutMode !== "on") return null;
        const ME9: any = require(path.join(BRIDGE_DIR, "map-enrich.js"));
        const repo9 = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
        const lang9 = loadLangExt();
        const c9 = ME9.readEnrichConsent(repo9);
        const g9 = c9.st === "ok" ? ME9.findGrant(c9, ws, lang9) : null;
        const jr9 = ME9.readEnrichJob(repo9);
        const job9 = jr9.st === "ok" ? jr9.job : null;
        const ds9 = typeof ME9.deferredSummary === "function" ? ME9.deferredSummary(repo9, job9 && job9.mapId ? job9.mapId : undefined) : { st: "ok", awaiting: 0 };
        const counts9 = typeof ME9.enrichOutcomeSummary === "function" ? ME9.enrichOutcomeSummary(job9, ds9) : { applied: 0, rejected: 0, awaiting: ds9.st === "ok" ? (ds9.awaiting || 0) : null, investigation: 0, otherAwaiting: 0, unattributed: 0 };
        const applied9 = counts9.applied;
        const rejected9 = counts9.rejected;
        const awaiting9 = counts9.awaiting;
        const last9 = job9 && job9.attempts.length ? job9.attempts[job9.attempts.length - 1] : null;
        const investigation9 = counts9.investigation;
        maybeSpawnEnrichExt(ws, "tick"); // 발동 ⓒ(내부 게이트·동의·스로틀·단일-flight)
        // [상시 표출] 사람 조치로만 재개되는 보류를 개요 합산에 올린다(경보 '확인'과 무관하게 상태가 근거·
        // 해소되면 스스로 사라짐). 게이트·판정은 단일 실행 가능 함수 enrichHumanActionState에 결속(R12 —
        // 선게이트가 consent-stale 판정을 가리던 순서 결함 봉합). 입력: 현재 폴더 grant(옵트인)+job 동결
        // 주체(configWs·slot) 기준 grant(consent-stale 세대 판정 — 실행기 ab-1 동형).
        const gJob0 = job9 ? ME9.findGrant(c9, (job9 as any).configWs || ws, (job9 as any).slot || lang9) : null;
        return {
          consentSt: c9.st, selfAuto: !!(g9 && g9.selfAuto), paidMode: g9 ? g9.paidMode : null,
          humanAction: enrichHumanActionState(job9, rvSnap, c9.st, g9, gJob0),
          // 마지막 시도의 실패를 '구조'로만 싣는다(자유 문자열 failReason은 내부 진단용으로 남긴다 —
          // 2026-07-29 설계 상의: 화면에 내부 표현이 새면 안 되고, 호출 실패와 결과 거부는 갈라 보여야 한다).
          job: job9 ? {
            phase: job9.phase, parkedReason: job9.parkedReason || null, provider: last9 ? last9.provider : null,
            // 묶음 4(설계 §5): 보류 화면 3줄 재료 — 다음 자동 계기·지금 하실 일·같은 결과 연속 수·마지막 실패 뒤 입력 변화(실행기 규칙과 동형 판정 · 표시 전용)
            ...(job9.phase === "parked" ? (() => { const cons9 = { st: c9.st, grant: gJob0 }; const na9 = enrichNextAuto(job9, rvSnap, cons9); const in9 = enrichInputSince(job9); return { nextAuto: na9, todo: enrichTodoKind(job9, na9, enrichHumanActionNeeded(job9, rvSnap, cons9), in9), streak: enrichSameFailureStreak(job9), inputSince: in9, inputSeenAt: (in9 !== "unknown" && job9.parkSeen && typeof job9.parkSeen.at === "string") ? job9.parkSeen.at : null }; })() : {}),
            applied: applied9, rejected: rejected9, investigation: investigation9, dropped: (counts9 && counts9.dropped) || 0,
            // 묶음 1(관찰 전용): 호출 횟수·재시도 이력·인용 측정 — 작업 장부만 재료(순수 계산, 구 설치본이면 없음)
            calls: (() => { try { const EC9: any = require(path.join(BRIDGE_DIR, "enrich-calls.js")); const sum9 = EC9.enrichCallSummary(job9); return { line: EC9.callSummaryText(sum9, lang9), citation: EC9.citationText(sum9, lang9) }; } catch { return null; } })(),
            // 옛 기록에 위험한 파일 표기가 이미 저장돼 있을 수 있으므로, 화면으로 내보낼 때 한 번 더 거른다
            // (3차 [보완]: 판독 검증은 옛 기록 호환을 위해 느슨한데, 표시는 느슨하면 안 된다).
            lastFailure: last9 && last9.failureCode
              ? { stage: last9.failureStage || null, code: last9.failureCode, file: safeShowFile(last9.failureFile), provider: last9.provider || null, detail: last9.failureDetail && last9.failureDetail.kind === "file-cap" ? { kind: "file-cap", have: Number(last9.failureDetail.have), cap: Number(last9.failureDetail.cap), active: Number(last9.failureDetail.active) } : (last9.failureDetail && last9.failureDetail.kind === "evidence-mismatch" ? { kind: "evidence-mismatch", matchAfter: last9.failureDetail.matchAfter || null, inExcerpt: last9.failureDetail.inExcerpt === true, fileChanged: last9.failureDetail.fileChanged === true }
                : (last9.failureDetail && last9.failureDetail.kind === "evidence-outside" ? { kind: "evidence-outside", sent: last9.failureDetail.sent === true, excerpt: String(last9.failureDetail.excerpt || "").slice(0, 120) } : null)) } // [§B2 (4)] 상한 실사유(구조만) · 묶음 2: 발췌 밖 인용(구조만 — quoteHead 는 화면에 내보내지 않음)
              // 구형 기록(구조 필드 이전): 자유 문자열은 화면에 내보내지 않되 '사유가 기록돼 있음'은 알린다.
              // 접두가 evidence면 단계만 보수적으로 추정(그 외는 미상 — 추측 금지).
              : (last9 && typeof last9.failReason === "string" && last9.failReason.trim()
                ? { stage: /^\s*evidence(?![A-Za-z0-9_])/i.test(last9.failReason) ? "validation" : null, code: "legacy-unstructured", file: null, provider: last9.provider || null }
                : null),
          } : { phase: jr9.st },
          awaitingVerification: awaiting9,
          previousRunAwaiting: counts9.otherAwaiting || 0,
          unattributedDeferred: counts9.unattributed || 0,
          deferredSt: ds9.st,
          queuePending: (() => { try { const MB9: any = require(path.join(BRIDGE_DIR, "map-bootstrap.js")); return fs.existsSync(MB9.queueFileFor(repo9)); } catch { return false; } })(),
          // 묶음 2(설계 §3-6): 칸이 모자라 아직 못 보낸 파일(미처리) — 수·예시 2개(화면 표시 안전 규칙)·'자격 없어 기다리는 중' 여부
          carry: (() => { try { const v9 = typeof ME9.carryViewFor === "function" ? ME9.carryViewFor(repo9, job9 && job9.mapId ? job9.mapId : null) : null; return v9 ? { pending: v9.pending, sample: (v9.sample || []).map((p9: string) => safeShowFile(p9)).filter(Boolean), waiting: v9.waiting === true } : null; } catch { return null; } })(),
        };
      } catch { return null; }
    })(),
    intent: (intentState = collectIntentState()),
    // [경위 v2 2차] 왜-이렇게-됐나 색인 자동 등재 표면(표시 전용 — 쓰기는 provReject/provRetract 핸들러).
    // 트랙 무관(2트랙의 fix-fact 수확도 대상). 클릭 시 오귀속 방지: repoKey 스냅샷을 함께 실어
    // 핸들러가 현재 대상 재해석과 대조한다(B-3 대상 스냅샷 결속 전례).
    provenance: (() => {
      try {
        if (!ws) return null;
        const MPVs: any = require(path.join(BRIDGE_DIR, "map-provenance.js"));
        const repoPv = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
        const rkPv = String(MPVs.repoKeyFor(repoPv));
        const mPv = MPVs.mergedEntriesFor(repoPv);
        const recsPv = MPVs.readAutoLedger(rkPv);
        const retractedPv = new Set(recsPv.filter((r: any) => r && r.kind === "tombstone-retract").map((r: any) => String(r.targetTombstoneId)));
        const tombsPv = recsPv.filter((r: any) => r && r.kind === "tombstone" && !retractedPv.has(String(r.tombstoneId)));
        const titleBySubject = new Map<string, string>();
        for (const r of recsPv) if (r && (!r.kind || r.kind === "entry") && r.subjectKey && r.title) titleBySubject.set(String(r.subjectKey), String(r.title));
        return {
          repoKey: rkPv,
          humanCount: (mPv.human || []).length, autoTotal: (mPv.auto || []).length, staleCount: Number(mPv.staleCount) || 0,
          auto: (mPv.auto || []).slice(0, 8).map((e: any) => ({
            id: String(e.id), title: String(e.title || "").slice(0, 120), source: String(e.source || ""),
            decision: String(e.decision || "").slice(0, 160), subjectKey: String(e.subjectKey), eventRef: String(e.eventRef || ""), gen: Number(e.gen) || 0,
          })),
          tombstones: tombsPv.slice(-5).reverse().map((r: any) => ({
            tombstoneId: String(r.tombstoneId), scope: String(r.scope), ts: String(r.ts || ""),
            title: titleBySubject.get(String(r.subjectKey)) || String(r.subjectKey).slice(0, 8),
          })),
          tombTotal: tombsPv.length,
        };
      } catch { return null; }
    })(),
    mapCurrent: collectMapCurrent(intentState),
    mapAutomation: (mapHistoryState = collectMapHistory()) ? mapHistoryState.automation : null,
    mapUsage: mapHistoryState ? mapHistoryState.usage : null,
    mapStatsRead: mapHistoryState ? mapHistoryState.readStatus : null,
    mapLedger: readMapLedger(ws),       // MAP 장부(stable 2층) — 대기 제안·승인/기각 이력·확정층 요약(3트랙에서만)
    deepseek: dsView,       // 고급설정 탭 — 키 유무·마스킹(원문 미노출)
    scoutCodex: scoutCodexPrefs, // 고급설정 탭 — Codex 정찰 모델·추론강도(전역·비밀 아님)
    // 담당별 '지금 설정' 모델(사용량 카드 보조 표시). 출처를 실행 경로와 맞춘다:
    //  · Claude 정찰은 별도 `claude -p` 프로세스라 대화창에서 고른 모델이 아니라 **설정 파일의 기본 모델**을 쓴다.
    //  · Codex 정찰은 고급설정의 Codex 정찰 두뇌 설정(비우면 codex 기본값).
    //  · DeepSeek는 고급설정의 모델(기록도 남지만 미기록 회차 대비).
    scoutModelNow: {
      claude: readClaudeSettingsModel(),
      codex: scoutCodexPrefs.model,
      deepseek: dsView.model,
    },
    brainActual: (({ cc, cx }) => ({ cc, cx, scout: scoutActualText(ws) }))(brainActualTexts(ws)), // 두뇌 '실제 답' 정보 문구(히어로) — sig는 상태바 전용이라 제외
    // 표준 테스트 폴더 '감지' 여부(성격 프로필용) — 외부 전송·LLM 없는 가벼운 로컬 판독. '테스트 없음' 단정이 아니라
    // '표준 폴더 미감지'(src/tests·언어별 관행은 못 볼 수 있음 — scope-package 비재귀 한계 고지와 같은 축).
    hasTestsDir: !!ws && (fs.existsSync(path.join(ws, "tests")) || fs.existsSync(path.join(ws, "test"))),
    envelope: readEnvelopeView(ws), // 거버넌스 증분 1 — 검증 경계(정찰·MAP과 무관한 '검증' 계층: 2트랙 포함·매 푸시 신선 계산=승인 후 캐시 지연 없음)
  };
}

// 최신 지도가 '지금 변경 중인 파일들'보다 오래됐는지 — 지도 생성 시각과 seed 파일 수정 시각의 단순 비교(≤8개 stat, 저비용).
// seed 출처: git 프로젝트=지금 작업트리 변경(scope.seeds) / 무이력(비-git)=그 지도가 근거로 삼았던 파일(지도 메타 seedFiles —
// 멀티 세션에서 남의 작업을 내 지도가 덮은 걸로 오인하지 않게 지도 자신의 근거만 검사. Codex 보완).
// advisory 철학(D3): 막거나 경고 승격하지 않고 게시판에 신선도만 정직 표기. 판단 불가(시각 없음 등)면 null=표기 안 함.
// bridge/contract-lib.js scoutMapStatus의 신호 3종과 정합(2026-07-10 — 게이트·자동지시는 새 커밋 때문에 stale이라는데
// 대시보드만 침묵하던 불일치를 Codex가 잡음): ①seed 변경(삭제=변경) ②메타 head 이후 새 커밋 ③seed 밖 dirty(mtime>지도).
function computeScoutMapStale(ws: string | null, scope: ScopeState | null, maps: ScoutMapsView | null): number | null {
  try {
    if (!ws || !maps?.latest?.ts) return null;
    const t = scoutTargetFor(ws).repo; // P1: seed 경로는 정찰 대상 기준(지도가 대상 레포에서 생성됨)
    // seed 기준은 항상 '지도 메타의 seedFiles'(정본 scoutMapStatus 동형) — 현재 작업트리 seeds로 대체하면
    // seedMissing 기준선이 다른 경로 집합에 적용돼 브릿지=fresh·대시보드=stale로 갈릴 수 있음(Codex 반례).
    // 현재 작업트리 변경은 아래 dirty 단계가 담당. scope 인자는 서명 유지용(미사용).
    void scope;
    const seeds = (maps.latest.seedFiles || []).slice(0, 8);
    const mapAt = Date.parse((maps.latest as { basisTs?: string }).basisTs || maps.latest.ts); // basisTs=꾸러미 수집 시점(정본 동형)
    if (!Number.isFinite(mapAt)) return null;
    let n = 0;
    const seedSet = new Set<string>();
    const missingAtMap = new Set(((maps.latest as { seedMissing?: string[] }).seedMissing) || []);
    const hasBaseline = Array.isArray((maps.latest as { seedMissing?: string[] }).seedMissing);
    const seedHashes = ((maps.latest as { seedHashes?: Record<string, string> }).seedHashes) || {};
    for (const s of seeds) {
      try {
        const abs = path.join(t, s);
        seedSet.add(normWs(abs));
        const st0 = fs.statSync(abs);
        if (st0.mtimeMs <= mapAt) continue;
        // 내용 지문 동형(L1-C 정본 정합): mtime만 새것(빌드 touch류)은 변경 아님 — 예산 2MB 이내 전체 해시만.
        if (typeof seedHashes[s] === "string" && st0.size <= 2 * 1024 * 1024) {
          try {
            const hh = require("crypto").createHash("sha1").update(fs.readFileSync(abs)).digest("hex");
            const st1 = fs.statSync(abs);
            if (st1.size === st0.size && st1.mtimeMs === st0.mtimeMs && hh === seedHashes[s]) continue;
          } catch { /* 지문 비교 실패 → 변경으로 취급(보수) */ }
        }
        n++;
      }
      catch { if (hasBaseline && !missingAtMap.has(s)) n++; /* 신형 메타만 '당시 존재 seed 소실'=변경(브릿지 정합 — 구형은 무회귀) */ }
    }
    const sp = (args: string[]) => require("child_process").spawnSync("git", ["-c", "safe.directory=" + String(t).replace(/\\/g, "/"), "-C", t, ...args], { encoding: "utf8", timeout: 3000, windowsHide: true });
    const isGit = (() => { try { const r = sp(["rev-parse", "--is-inside-work-tree"]); return !r.error && r.status === 0; } catch { return false; } })();
    const head = (maps.latest as { head?: string }).head;
    if (isGit && typeof head === "string" && /^[0-9a-f]{7,40}$/i.test(head) && !/^0+$/.test(head)) {
      // 기준 커밋 존재부터(정본 동형 — 이력 재작성이 거짓 fresh로 삼켜지지 않게). 무이력 지도(0000000)는 제외.
      try {
        const ex = sp(["cat-file", "-e", head + "^{commit}"]);
        if (ex.error) { /* 신호 0 */ }
        else if (ex.status !== 0) n++; // historyLost
        else { const r = sp(["rev-list", "--count", head + "..HEAD"]); if (r.status === 0) n += Math.min(parseInt(String(r.stdout).trim(), 10) || 0, 999); }
      } catch { /* 신호 0 */ }
    }
    if (isGit) {
      try {
        const r = sp(["status", "--porcelain", "-z"]);
        if (r.status === 0) {
          const toks = String(r.stdout || "").split("\0");
          let seen = 0;
          for (let i = 0; i < toks.length && seen < 200; i++) {
            const tok = toks[i];
            if (!tok || tok.length < 4) continue;
            seen++;
            const code = tok.slice(0, 2); const rel = tok.slice(3);
            if (/[RC]/.test(code)) i++; // 양쪽 열 다 검사(정본 동형 — worktree rename " R" 반례)
            const abs = path.join(t, rel);
            if (seedSet.has(normWs(abs))) continue;
            if (/D/.test(code)) { n++; continue; }
            try { if (fs.statSync(abs).mtimeMs > mapAt) n++; } catch { n++; }
          }
        }
      } catch { /* 신호 0 */ }
    } else {
      // 비-git 대상: seed 밖 변경 유계 스캔(정본 nonGitChangedSince 동형 — L1-C 사각 해소). 상한 도달·신호 0이면
      // '판단 불가'=null(advisory 배지는 무주장 — 정본의 unknown과 같은 태도).
      const SKIP = new Set([".git", "node_modules", "dist", "build", "vendor", "out", ".vscode", ".idea", "__pycache__", ".venv", "venv"]);
      let seen = 0, changed = 0, files = 0, complete = true;
      const walk = (dir: string, depth: number) => {
        if (changed >= 9 || seen >= 1500) { complete = false; return; }
        let items: fs.Dirent[];
        try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { complete = false; return; }
        for (const it of items) {
          if (changed >= 9 || seen >= 1500) { complete = false; return; }
          seen++;
          const abs = path.join(dir, it.name);
          if (it.isDirectory()) {
            if (depth < 6 && !SKIP.has(it.name) && !it.name.startsWith(".")) walk(abs, depth + 1);
            else if (depth >= 6) complete = false;
            continue;
          }
          if (seedSet.has(normWs(abs))) continue;
          files++;
          try { if (fs.statSync(abs).mtimeMs > mapAt) changed++; } catch { complete = false; } // 판독 실패=전수 확인 실패(정본 동형 — Codex #6)
        }
      };
      walk(t, 0);
      // 삭제 감지(정본 동형): 지도 생성 시 유계 인벤토리가 있고 양쪽 스캔이 완전하면 파일 수 감소=삭제 신호
      const inv = (maps.latest as { nonGitFiles?: { n: number; complete: boolean } }).nonGitFiles;
      if (inv && inv.complete === true && complete && Number.isFinite(inv.n) && files < inv.n) changed += (inv.n - files);
      if (!complete && changed === 0 && n === 0) return null; // 전수 확인 못 했고 신호도 없음 — 무주장
      n += changed;
    }
    return n;
  } catch { return null; }
}

// 검증 대기시간(분) 정규화 — 브릿지 verifyTimeoutMin과 동일 규칙(1~60, 기본 8). 잘못된 값은 기본으로.
const VERIFY_TIMEOUT_DEFAULT = 8;
function clampVerifyTimeout(v: any): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return VERIFY_TIMEOUT_DEFAULT;
  return Math.max(1, Math.min(60, Math.round(n)));
}
function setVerifyTimeout(min: number): boolean {
  const v = clampVerifyTimeout(min);
  return updateLinks((o) => { o.settings = o.settings || {}; o.settings.verifyTimeoutMin = v; });
}

// 숨긴 세션 메타(원본 rollout 안 건드림 — §5.1). ~/.codex-bridge/sessions-meta.json (id→{state}).
const SESSIONS_META = path.join(BRIDGE_DIR,"sessions-meta.json");
function hiddenSessions(): Set<string> {
  try {
    const o = JSON.parse(fs.readFileSync(SESSIONS_META, "utf8"));
    return new Set(Object.keys(o).filter((k) => o[k] && (o[k].state === "hidden" || o[k] === "hidden")));
  } catch {
    return new Set();
  }
}
function setSessionHidden(id: string, hidden: boolean): void {
  let o: any = {};
  try { o = JSON.parse(fs.readFileSync(SESSIONS_META, "utf8")); } catch { o = {}; }
  if (hidden) o[id] = { state: "hidden" };
  else delete o[id];
  try {
    fs.mkdirSync(path.dirname(SESSIONS_META), { recursive: true });
    atomicWrite(SESSIONS_META, JSON.stringify(o, null, 2));
  } catch {
    /* ignore */
  }
}
// links.json 쓰기 단일 관문: 모든 쓰기(연결/해제/모델선택/relink)가 이걸 통과한다. 최신본을 읽어 mutate로
// '내 부분'만 바꾸고, 쓰기 직전 파일이 그새 바뀌었으면(다른 창·브릿지가 저장) 최신본으로 다시 적용해 재시도한다
// (낙관적 동시성). atomicWrite(temp+rename)와 합쳐, 마지막 글쓴이가 남의 변경을 통째로 덮어쓰는 lost-update를
// 크게 줄인다. ⚠ 완전한 lock은 아님 — 재읽기↔쓰기 사이 미세 경쟁 창은 남는다(문서화된 한계).
// P-1: 부재(ENOENT)와 '판독 실패/손상'을 구분 — 손상을 {}로 축소해 덮어쓰면 전체 링크·설정 유실(bridge와 동형).
function readLinksRaw(): string | null | undefined { try { return fs.readFileSync(LINKS_FILE, "utf8"); } catch (e: any) { return (e && e.code === "ENOENT") ? null : undefined; } }
function updateLinks(mutate: (o: any) => void, retries = 4): boolean {
  const parseOr = (raw: string | null | undefined): any => { // null=부재(신규) / undefined·파싱·의미검증 실패=기록 거부
    if (raw === null) return {};
    if (raw === undefined) return undefined;
    // 의미 검증: null·배열·원시값 루트는 파싱 '성공'이라 구문 검사만으론 {}로 축소·덮어쓰기됨(P-1 반례 — bridge와 동형).
    const plain = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
    try { const o = JSON.parse(raw); return (plain(o) && (o.byWorkspace === undefined || plain(o.byWorkspace)) && (o.bySession === undefined || plain(o.bySession))) ? o : undefined; } catch { return undefined; }
  };
  for (let i = 0; i <= retries; i++) {
    const before = readLinksRaw();
    const o = parseOr(before);
    if (o === undefined) return false; // 손상·판독 실패=기록 거부(손상 바이트 보존 — P-1)
    o.bySession = o.bySession || {};
    o.byWorkspace = o.byWorkspace || {};
    mutate(o);
    if (readLinksRaw() !== before) continue; // 그새 누가 저장함 → 최신본으로 재적용(재시도)
    return atomicWrite(LINKS_FILE, JSON.stringify(o, null, 2));
  }
  // 재시도 소진(계속 경합) — 최신본에 한 번 더 적용해 best-effort 저장(드롭보다 나음). 손상은 여기서도 거부.
  const o = parseOr(readLinksRaw());
  if (o === undefined) return false;
  o.bySession = o.bySession || {};
  o.byWorkspace = o.byWorkspace || {};
  mutate(o);
  return atomicWrite(LINKS_FILE, JSON.stringify(o, null, 2));
}

// 연결 해제(삭제 ≠ 해제): '이 워크스페이스'의 링크만 제거(프로젝트별 분리 — 같은 codex 세션을
// 쓰는 타 워크스페이스 링크는 보존). byWorkspace는 키=normWs, bySession은 .workspace로 스코프. 원본은 안 건드림.
function unlinkSession(id: string, ws: string): boolean {
  const n = normWs(ws);
  if (!n) return false;
  return withRoleLockExt(() => updateLinks((o) => {
    for (const k of Object.keys(o.bySession)) if (o.bySession[k]?.codexSession === id && normWs(o.bySession[k].workspace || "") === n) delete o.bySession[k];
    for (const k of Object.keys(o.byWorkspace)) if (normWs(k) === n) {
      const cur=o.byWorkspace[k]; if(!cur)continue;
      if(cur.codexSession===id){delete cur.codexSession;delete cur.linkedAt;}
      if(cur.codexCodexSession===id){delete cur.codexCodexSession;delete cur.codexCodexLinkedAt;}
      if(cur.implementerSession===id){clearImplementerLinkFields(cur);} // 수명주기 ⑸ 공용 정본(출처·턴 힌트 포함 잔존 0)
      if(!cur.codexSession&&!cur.codexCodexSession&&!cur.implementerSession)delete o.byWorkspace[k];
    }
  })) === true;
}
// C↔C의 '연결됨'은 세션 id 두 개만으로 충분하지 않다. 현재 구현 대화의 최신 turn과 같은
// 현재 세션의 실제 lifecycle heartbeat가 있어야 플러그인 Stop 강제가 붙은 것으로 본다. 이 경보는 확인으로
// 숨길 수 없고, 훅이 실제로 실행되거나 C↔C를 끌 때만 해소된다.
// 안내 문구의 훅 이름·개수는 정본(codex-plugin-install CODEX_PEEK_USER_HOOKS)에서 파생 — '네 훅' 식 개수
// 하드코딩은 훅이 늘어나는 릴리스마다 낡는다(실보고 2026-08-26: PreToolUse 추가 후 '훅 4개' 잔존).
const CODEX_PEEK_HOOK_EVENT_NAMES = ((require("../bridge/codex-plugin-install.js") as { CODEX_PEEK_USER_HOOKS: Array<{ event: string }> }).CODEX_PEEK_USER_HOOKS || []).map((h) => h.event);
const CODEX_PEEK_HOOK_NAME_LIST = CODEX_PEEK_HOOK_EVENT_NAMES.join("·");
const CODEX_PEEK_HOOK_COUNT = CODEX_PEEK_HOOK_EVENT_NAMES.length;
// [2026-10-09] 빠진 훅 이름(쉬운 말+원래 이름) — hooks.json 열쇠(PreToolUse) 또는 조회 이름(preToolUse) 모두 받는다
function codexHookEventsKo(evs?: string[]): string {
  const ko: Record<string,string> = { sessionstart: "대화 시작(SessionStart)", userpromptsubmit: "입력 제출(UserPromptSubmit)", pretooluse: "변경 도구 호출 전 관문(PreToolUse)", posttooluse: "변경 도구 호출 뒤(PostToolUse)", stop: "차례 종료(Stop)" };
  const xs = (evs || []).map((e) => ko[String(e).toLowerCase()] || String(e));
  return xs.length ? xs.join("·") : "필요한";
}
function syncCodexHookHealth(ws: string | null): void {
  if (!ws || !codexHomeIsReady) return; // doctor 전의 기본·옛 home으로 거짓 경보/캐시를 만들지 않는다.
  try {
    withIntegrityLockExt(() => {
      const KIND = "codex-hook-missing";
      const events = readIntegrity() as any[];
      const wsMatch = (e: any) => !e.workspace || normWs(e.workspace) === normWs(ws);
      const health = codexHookHealth(ws);
      // [2026-10-11 사용자 결정 '확인 중 표시'] 첫 신뢰 확인이 아직 진행 중(답 없음)=확인 중 — 실패가 아니므로 빨강 대신 노랑으로 띄운다.
      // 아무것도 안 띄우면 상태 표시줄이 정상처럼 보여 사용자가 그 사이 질문을 시작할 수 있다(준비 완료로 승인하지도 않음 · 첫 확인은
      // 이 PC 실측 20~30초·최대 90초). 확인이 끝나면 정상=사라짐, 문제=빨강 경보로 바뀜(같은 종류·다른 표지라 노랑은 자동으로 빠짐).
      const checking = codexHookTrustChecking(ws, health);
      const problem = health.required && !health.ready && health.reason !== "implementer-missing" && health.reason !== "hook-pending"; // [설계 B] 확인 전=경보 아님(온보딩 4단계에 한 줄)
      const sig = checking ? "codex-hook:checking" : `codex-hook:${health.reason}` + (health.stage ? `:${health.stage}` : "");
      // [AFTER-0.1.104-FIXES 설계 B] 날짜 문구(이 PC 시각) · 확인 전=정보 한 줄(행동 요구 없음) · 실패=시각과 흔한 원인 · 구분 불가=지금 문구+이유
      const at9 = codexHookAt;
      const sessKo9 = at9(health.sessionStartedAt, false, false), sessEn9 = at9(health.sessionStartedAt, true, false);
      const pend9 = codexHookPendingLine(health), pendKo9 = pend9.ko, pendEn9 = pend9.en; // (확인 전은 경보 줄을 만들지 않음 — 문구는 문구 사슬 일관성용)
      const failKo9 = `Codex Peek 훅은 모두 신뢰돼 있지만, 연결된 Codex 구현 대화${sessKo9 ? `(${sessKo9} 시작)` : ""}의 마지막 차례(${at9(health.lastTurnAt, false, true) || "시각 미상"})가 훅 설치(${at9(health.hookWriteAt, false, true) || "시각 미상"}) 뒤인데 그 차례에 훅 실행 기록이 없습니다${health.reason === "heartbeat-stale" ? "(이전 차례 기록만 있음)" : ""}. 흔한 원인: ① 훅을 신뢰하기 전에 진행된 차례 ② 설치·신뢰 뒤 창을 다시 불러오기 전이라 Codex가 새 훅을 아직 모름 ③ 그 밖이면 훅 실행 실패. 이 상태에선 모든 턴 검증이 강제되지 않습니다.`;
      const failEn9 = `All Codex Peek hooks are trusted, but the latest turn (${at9(health.lastTurnAt, true, true) || "time unknown"}) of the linked Codex implementer conversation${sessEn9 ? ` (started ${sessEn9})` : ""} came after the hooks were installed (${at9(health.hookWriteAt, true, true) || "time unknown"}) and has no hook run on record${health.reason === "heartbeat-stale" ? " (only an earlier turn has one)" : ""}. Common causes: (1) the turn ran before the hooks were trusted (2) the window was not reloaded after install/trust, so Codex does not know the new hooks yet (3) otherwise the hook failed to run. Verify-every-turn is not enforced in this state.`;
      const whyKo9 = health.stage === "install-time-unknown" ? " 훅 설치 시각을 확인할 수 없어 아직 안 쓴 상태인지 구분하지 못합니다 — 훅 설치(갱신)를 다시 하면 구분됩니다." : health.stage === "turn-time-unreadable" ? " 마지막 차례 시각을 읽지 못해 아직 안 쓴 상태인지 구분하지 못합니다." : "";
      const whyEn9 = health.stage === "install-time-unknown" ? " The hook install time cannot be confirmed, so a not-yet-used state cannot be told apart — reinstalling (updating) the hooks makes it distinguishable." : health.stage === "turn-time-unreadable" ? " The latest turn time cannot be read, so a not-yet-used state cannot be told apart." : "";
      const missFailed9 = (health.reason === "heartbeat-stale" || health.reason === "heartbeat-missing") && health.stage === "failed";
      const dKo = checking
        ? "Codex Peek 훅 신뢰 확인 중입니다(창을 연 직후 20~30초, 최대 90초). 확인이 끝나기 전에는 모든 턴 검증이 보장되지 않습니다 — 끝날 때까지 기다린 뒤 질문을 시작하세요. 정상이면 이 표시는 사라지고, 문제가 있으면 빨간 경보로 바뀝니다."
        : health.reason === "hooks-unverified"
        ? "Codex Peek 훅의 신뢰 상태를 확인하지 못했습니다. 조회 전·시간 초과·app-server 오류를 정상으로 승인하지 않습니다. Codex 실행 상태를 확인하고 Codex 설정 → Hook에서 등록된 훅 전부의 신뢰 여부를 검토하세요."
        : health.reason === "hooks-missing"
        ? `Codex Peek 사용자 훅(hooks.json)에 ${codexHookEventsKo(health.missingEvents)} 훅이 등록돼 있지 않습니다(이전 판으로 설치돼 빠짐 — 신뢰 문제가 아님). 대시보드에서 Codex 훅 설치(갱신)를 누르면 다시 등록되고, 그 뒤 Codex 설정 → Hook에서 새로 생긴 훅을 신뢰한 뒤 창을 리로드하세요. 그 전까지 승인 서고가 켜진 프로젝트의 Codex 구현 작업은 멈춥니다.`
        : health.reason === "hooks-untrusted"
        ? `Codex Peek 사용자 훅(hooks.json)이 등록돼 있지만 ${CODEX_PEEK_HOOK_NAME_LIST} 훅이 모두 신뢰된 실행 상태가 아닙니다(실행 권위는 플러그인 번들이 아니라 이 사용자 훅). Codex 설정 → Hook에서 실행 내용을 검토·신뢰하고 창을 리로드하세요 — 이후 Codex 대화를 시작·재개할 때 구현 연결이 자동 이동합니다.`
        : health.reason === "hook-pending"
        ? pendKo9
        : missFailed9
        ? failKo9
        : health.reason === "heartbeat-stale"
        ? "Codex Peek 훅 전부의 신뢰 상태는 확인됐지만 현재 구현 세션의 최신 턴에서 lifecycle 훅 실행이 확인되지 않았습니다. rollout 보조 감지는 초록 구현 연결만 옮기므로 '모든 턴 검증'을 정상으로 승인하지 않습니다. 사용하려는 Codex 대화를 다시 열거나 프롬프트를 보내 실제 훅 신호를 확인하세요." + whyKo9
        : health.reason === "turn-unverifiable"
        ? "Codex↔Codex 구현 세션의 최신 turn id를 읽지 못해 훅 생존을 검증할 수 없습니다. 비교 불능 상태를 정상으로 승인하지 않습니다. 플러그인·Codex 버전과 Codex 설정 → Hook의 신뢰 상태를 확인하세요."
        : health.reason === "session-missing"
        ? "Codex↔Codex 구현 세션 파일을 찾을 수 없어 훅 생존을 확인할 수 없습니다. 사용하려는 Codex 대화를 시작·재개하거나 프롬프트를 보내면 그 세션으로 구현 연결을 다시 고정합니다. 하네스가 새 세션을 임의 생성하지는 않습니다."
        : "Codex Peek 훅 전부의 신뢰 상태는 확인됐지만 현재 구현 세션에서 실제 lifecycle 훅 실행 기록이 없습니다. rollout 보조 감지는 초록 구현 연결만 옮기므로 '모든 턴 검증'을 정상으로 승인하지 않습니다. 사용하려는 Codex 대화를 다시 열거나 프롬프트를 보내 실제 훅 신호를 확인하세요." + whyKo9;
      const dEn = checking
        ? "Checking the Codex Peek hook trust state (20–30 s right after the window opens, up to 90 s). Until it finishes, verify-every-turn is not guaranteed — wait for it before starting a prompt. If all is well this notice disappears; if not, it turns into a red alert."
        : health.reason === "hooks-unverified"
        ? "The Codex Peek hook trust state could not be verified. Pre-query, timeout, and app-server errors are not approved as healthy. Check Codex and review all registered hooks under Codex Settings → Hooks."
        : health.reason === "hooks-missing"
        ? `The Codex Peek user hooks file (hooks.json) has no ${(health.missingEvents||[]).join("·")||"required"} hook registered (missing from an older install — not a trust issue). Use install (update) Codex hooks in the dashboard to register it, then trust the new hook under Codex Settings → Hooks and reload the window. Until then Codex implementation work halts on projects with an approved archive.`
        : health.reason === "hooks-untrusted"
        ? `The Codex Peek user hooks (hooks.json) are registered, but the ${CODEX_PEEK_HOOK_NAME_LIST} entries are not all trusted and runnable (the runtime authority is these user hooks, not the plugin bundle). Review and trust them under Codex Settings → Hooks and reload the window — afterwards, starting or resuming a Codex conversation automatically moves the implementer link.`
        : health.reason === "hook-pending"
        ? pendEn9
        : missFailed9
        ? failEn9
        : health.reason === "heartbeat-stale"
        ? "All Codex Peek hooks are trusted, but no lifecycle hook ran for the latest turn in the current implementer session. The rollout fallback moves only the green implementer link and does not approve 'verify every turn' as enforced. Reopen the Codex conversation or send a prompt to obtain a real hook signal." + whyEn9
        : health.reason === "turn-unverifiable"
        ? "The latest rollout turn id cannot be read, so implementer-hook liveness is unverifiable and is not approved as healthy. Check the plugin/Codex version and the trust state under Codex Settings → Hooks."
        : health.reason === "session-missing"
        ? "The Codex↔Codex implementer session file is missing, so hook liveness cannot be verified. Send a prompt in the Codex conversation you want to use to pin that session again. The harness does not create a new session on its own."
        : "All Codex Peek hooks are trusted, but no lifecycle execution exists for the current implementer session. The rollout fallback moves only the green implementer link and does not approve 'verify every turn' as enforced. Reopen the Codex conversation or send a prompt to obtain a real hook signal." + whyEn9;
      const kept = events.filter((e) => e.kind !== KIND || !wsMatch(e) || (problem && e.sig === sig && e.detailKo === dKo && !e.ack)); // [설계 B] 문구(시각)가 바뀌면 새 줄로
      const present = kept.some((e) => e.kind === KIND && wsMatch(e));
      if (problem && !present) kept.push({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ack: false, ts: new Date().toISOString(), session: "", workspace: ws, kind: KIND, severity: checking ? "warning" : "error", detail: tE(dKo, dEn), detailKo: dKo, detailEn: dEn, sig });
      if (kept.length !== events.length || kept.some((e, i) => e !== events[i])) atomicWrite(INTEGRITY_FILE, JSON.stringify({ events: kept.slice(-50) }));
    });
  } catch { /* best-effort */ }
}

// 대시보드 프로젝트와 실제 작업 저장소가 다를 수 있다(계약의 scoutRepo가 그 명시적 매핑).
// 역할 연결은 프로젝트에 고정되고 작업 cwd만 달라지는 구조이므로, 두 위치에서 관측된 값 중 최신값을
// 같은 프로젝트의 실제값으로 본다. 임의의 형제 폴더나 세션 전역 최신값은 섞지 않아 프로젝트 격리는 유지한다.
function projectWorkspaceCandidates(ws: string | null): string[] {
  if (!ws) return [];
  const out = [ws];
  try {
    const mapped = String(scoutTargetFor(ws).repo || "").trim();
    if (mapped && !out.some((x) => normWs(x) === normWs(mapped))) out.push(mapped);
  } catch { /* 계약 판독 실패면 논리 프로젝트 폴더만 사용 */ }
  return out;
}
function sessionModelMetaForProject(file: string, ws: string | null): { model: string; effort: string; models: string[]; ts: string } {
  const metas = projectWorkspaceCandidates(ws).map((candidate) => sessionModelMeta(file, candidate));
  let best = metas[0] || { model: "", effort: "", models: [], ts: "" };
  for (const m of metas.slice(1)) {
    if ((Date.parse(m.ts || "") || 0) > (Date.parse(best.ts || "") || 0)) best = m;
  }
  return { ...best, models: [...new Set(metas.flatMap((m) => m.models || []))] };
}
function sessionSelectedMetaForProject(file: string, ws: string | null): { model: string; effort: string; ts: string } {
  if (!ws) return { model: "", effort: "", ts: "" };
  const acc = rolloutAccFor(file);
  const metas = projectWorkspaceCandidates(ws).map((candidate) => acc.selectedByCwd.get(normWs(candidate)) || { model: "", effort: "", ts: "" });
  let best = metas[0] || { model: "", effort: "", ts: "" };
  for (const m of metas.slice(1)) if ((Date.parse(m.ts || "") || 0) > (Date.parse(best.ts || "") || 0)) best = m;
  return best;
}
function sessionTurnSignalForProject(file: string, ws: string | null): { turnId: string; ts: string } {
  if (!ws) return { turnId: "", ts: "" };
  const acc = rolloutAccFor(file);
  const signals = projectWorkspaceCandidates(ws).map((candidate) => acc.turnByCwd.get(normWs(candidate)) || { turnId: "", ts: "" });
  let best = signals[0] || { turnId: "", ts: "" };
  for (const s of signals.slice(1)) if ((Date.parse(s.ts || "") || 0) > (Date.parse(best.ts || "") || 0)) best = s;
  return best;
}
function knownCodexProjectRoots(ws: string): Array<{ project: string; roots: string[] }> {
  const projects = new Map<string, string>();
  projects.set(normWs(ws), ws);
  try {
    const links = loadLinks();
    for (const [k, rec] of Object.entries(links.byWorkspace || {})) {
      const logical = String((rec as any)?.workspace || k || "").trim();
      if (logical) projects.set(normWs(logical), logical);
    }
  } catch { /* current ws remains */ }
  try {
    for (const ent of fs.readdirSync(CONTRACTS_DIR, { withFileTypes: true })) {
      if (!ent.isFile() || !/\.json$/i.test(ent.name)) continue;
      try {
        const saved = JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, ent.name), "utf8"));
        const logical = typeof saved?.workspace === "string" ? saved.workspace.trim() : "";
        if (logical) projects.set(normWs(logical), logical);
      } catch { /* next contract */ }
    }
  } catch { /* no contracts yet */ }
  const out: Array<{ project: string; roots: string[] }> = [];
  for (const logical of projects.values()) {
    const roots = [logical];
    // 소유권 경계는 현재 운용 모드와 무관하다. 같은 저장소를 쓰는 Claude-Codex 프로젝트나 반대 언어 슬롯을
    // 빼면 C-C 프로젝트 하나만 남아 '유일 containment'로 오판한다. 두 언어 슬롯의 유효한 절대 scoutRepo를 모두 포함한다.
    for (const lang of ["ko", "en"] as Lang[]) {
      try {
        const saved = JSON.parse(fs.readFileSync(contractFileFor(logical, lang), "utf8"));
        const raw = typeof saved?.scoutRepo === "string" ? saved.scoutRepo.trim() : "";
        if (!raw || !path.isAbsolute(raw)) continue;
        const abs = path.resolve(raw);
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory() && !roots.some((r) => normWs(r) === normWs(abs))) roots.push(abs);
      } catch { /* absent/invalid language slot */ }
    }
    out.push({ project: logical, roots });
  }
  return out;
}
function pathContains(root: string, child: string): boolean {
  try { const rel = path.relative(path.resolve(root), path.resolve(child)); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); }
  catch { return false; }
}
function sessionPromptSignalForProject(file: string, ws: string | null, projects?: Array<{ project: string; roots: string[] }>): { turnId: string; ts: string; model: string; effort: string } {
  if (!ws) return { turnId: "", ts: "", model: "", effort: "" };
  const acc = rolloutAccFor(file);
  const roots = projects || knownCodexProjectRoots(ws);
  let best = { turnId: "", ts: "", model: "", effort: "" };
  for (const [cwd, signal] of acc.promptByCwd) {
    const owner = resolvePromptProject(cwd, roots, normWs, pathContains);
    if (owner && normWs(owner) === normWs(ws) && (Date.parse(signal.ts || "") || 0) > (Date.parse(best.ts || "") || 0)) best = signal;
  }
  return best;
}

const implementerAutoPinChecked = new Map<string, number>();
// UserPromptSubmit은 권위 경로지만, Codex/VS Code가 신뢰 변경 전부터 살아 있던 대화에서 이벤트를
// 누락하는 경우에도 앱 rollout의 실제 사용자 제출을 보조 증거로 삼아 초록 역할 표시는 옮긴다.
// 이 경로는 heartbeat를 위조하지 않는다. 따라서 Stop 강제 여부 경보는 실제 훅이 실행될 때까지 유지된다.
function syncCodexImplementerAutoPin(ws: string | null): void {
  if (!ws || loadContract(ws).harnessMode !== "codex-codex") return;
  const key = normWs(ws), now = Date.now();
  if (now - (implementerAutoPinChecked.get(key) || 0) < 300) return;
  implementerAutoPinChecked.set(key, now);
  try {
    const before = workspaceLink(loadLinks(), ws) || {};
    const projects = knownCodexProjectRoots(ws);
    let currentPromptTs = "";
    if (before.implementerSession) {
      const currentFile = findRolloutById(String(before.implementerSession));
      if (currentFile) currentPromptTs = sessionPromptSignalForProject(currentFile, ws, projects).ts;
    }
    const linkObservedTs = String(before.implementerLastSeenAt || before.implementerLinkedAt || "");
    const waterline = Date.parse(currentPromptTs || "") || Date.parse(linkObservedTs) || 0;
    const scan: Array<{ id: string; file: string; mtime: number; source: string; threadSource: string }> = [];
    for (const r of recentRollouts(80)) {
      if (waterline && r.mtime + 2000 < waterline) continue;
      const identity = rolloutSessionIdentity(r.file);
      if (!identity || identity.source !== "vscode" || identity.threadSource !== "user") continue; // 큰 exec/subagent rollout은 본문 파싱 전 제외
      scan.push({ ...r, ...identity });
      if (scan.length >= 16) break; // rolloutAcc 캐시(20)보다 작게 유지해 반복 전량 재파싱 thrash 방지
    }
    const candidates = scan.map((r) => {
      const acc = rolloutAccFor(r.file);
      const p = sessionPromptSignalForProject(r.file, ws, projects);
      return { id: r.id, sessionSource: r.source || acc.sessionSource, threadSource: r.threadSource || acc.threadSource, turnId: p.turnId, promptTs: p.ts, model: p.model, effort: p.effort };
    });
    const best = chooseImplementerAutoPin(candidates, [String(before.codexSession || ""), String(before.codexCodexSession || "")]);
    if (!best) return;
    // 경합 위생 게이트(설계 동결 B — 정확성은 브릿지의 동일 턴 합류 예외가 담당): '다른 세션 교체' 후보에만,
    // 훅이 그 프롬프트를 봤으면(codex-active ts≥promptTs) 지연·훅 침묵도 20초 grace 후에만 안전망 가동.
    if (best.id !== String(before.implementerSession || "")) {
      let hookTs: number | null = null;
      // 프로젝트 귀속 결속(1차 B1): 세션 id·workspace가 모두 이 후보·이 프로젝트일 때만 훅 흔적으로 인정 —
      // 같은 세션의 타 프로젝트 heartbeat가 이 프로젝트 안전망을 영구 지연시키는 경로 차단.
      try { hookTs = hookActiveTsForGate(bridgeLib()?.readCodexActive?.(best.id), best.id, ws, normWs); } catch { hookTs = null; }
      if (!autoPinReplacementReady(Date.parse(best.promptTs || "") || 0, hookTs, Date.now())) return;
    }
    withRoleLockExt(() => updateLinks((o) => {
      let curKey = key, cur: any = {};
      for (const k of Object.keys(o.byWorkspace || {})) if (normWs(k) === key) { curKey = k; cur = o.byWorkspace[k] || {}; break; }
      if (best.id === cur.codexSession || best.id === cur.codexCodexSession) return;
      if (!autoPinWriteAllowed(String(before.implementerSession || ""), String(cur.implementerSession || ""), best.promptTs, currentPromptTs, String(cur.implementerLastSeenAt || cur.implementerLinkedAt || ""))) return;
      if (curKey !== key) delete o.byWorkspace[curKey];
      // P-6b: 같은 세션 재관측=관측 갱신만(세대 불변 — 훅 CAS와의 이중 기록원 경합 제거), 다른 세션 교체만 세대 전진.
      const upd = applyAutoPinUpdate(cur, best);
      if (upd.generationAdvanced) o.roleRevision = (Number(o.roleRevision) || 0) + 1;
      const nextRec: any = upd.next;
      nextRec.workspace = ws;
      o.byWorkspace[key] = nextRec;
    }));
  } catch { /* 보조 경로 실패는 실제 훅 경로와 경보 계산을 막지 않음 */ }
}
function firstImplementerMetaForProject(history: any[], ws: string | null, sinceMs: number): { model: string; effort: string; ts: string } {
  if (!ws) return { model: "", effort: "", ts: "" };
  const candidates = projectWorkspaceCandidates(ws)
    .map((candidate) => firstImplementerMetaFromHistory(history, candidate, sinceMs, normWs))
    .filter((m) => m.model || m.effort)
    .sort((a, b) => (Date.parse(a.ts || "") || Number.MAX_SAFE_INTEGER) - (Date.parse(b.ts || "") || Number.MAX_SAFE_INTEGER));
  return candidates[0] || { model: "", effort: "", ts: "" };
}

// UserPromptSubmit 훅은 답변 rollout보다 먼저 현재 세션의 선택 모델·추론강도를 기록한다.
// 구현 역할은 이 앵커가 프로젝트와 세션을 모두 명시하므로, 응답 전에도 기준선 변경 경고를 낼 수 있다.
function codexImplementerActiveMeta(sessionId: string, ws: string | null): { model: string; effort: string; ts: string } | null {
  if (!sessionId || !ws) return null;
  const o = readCodexActiveRecord(sessionId);
  if (!o || normWs(String(o.workspace || "")) !== normWs(ws)) return null;
  const ts = String(o.ts || ""), t = Date.parse(ts);
  if (!Number.isFinite(t) || Date.now() - t >= DRIFT_FRESH_MS) return null;
  return { model: String(o.model || ""), effort: String(o.effort || ""), ts };
}
function readCodexActiveRecord(sessionId: string): any | null {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) return null;
  try {
    const o = JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR, "codex-active", safe + ".json"), "utf8"));
    return o && o.codexSession === sessionId ? o : null;
  } catch { return null; }
}

type CodexHookTrustSnapshot = { queried: boolean; found: boolean; ready: boolean; required: number; trusted: number; untrusted: number; disabled: number; missingEvents: string[]; statuses: string[]; pluginIds: string[]; error: string; checkedAt: number };
const codexHookTrustCache = new CodexHookTrustCache<CodexHookTrustSnapshot>();
function codexHookTrustCwd(ws:string):string {
  const candidates=projectWorkspaceCandidates(ws);
  return candidates.length>1?candidates[candidates.length-1]:ws;
}
function codexHookTrustForWorkspace(ws:string):CodexHookTrustSnapshot|null {
  return codexHookTrustCache.getSnapshot(normWs(codexHookTrustCwd(ws)))||null;
}
type CodexHookHealth = { required: boolean; ready: boolean; missingEvents?: string[]; reason: "not-required" | "healthy" | "implementer-missing" | "hooks-unverified" | "hooks-untrusted" | "hooks-missing" | "session-missing" | "turn-unverifiable" | "heartbeat-missing" | "heartbeat-stale" | "hook-pending"; latestTurnId: string; heartbeatTurnId: string;
  // [설계 B] 훅 기록 없음·옛 기록일 때만 — 갈래(실패/확인 전/구분 불가)·훅 설치(쓰기 시작) 시각·이 프로젝트 마지막 차례 시각·연결된 대화 시작 시각
  stage?: CodexHookMissStage; hookWriteAt?: string; lastTurnAt?: string; sessionStartedAt?: string };
// 첫 신뢰 확인이 진행 중인가(답 기록 없음+조회 진행 중) — 경보 색(노랑)과 대시보드 단계표 문구가 같은 판정을 쓴다. 준비 판정과는 무관(승인 아님).
function codexHookTrustChecking(ws: string | null, health?: CodexHookHealth): boolean {
  if (!ws) return false;
  const h = health || codexHookHealth(ws);
  return h.reason === "hooks-unverified" && !codexHookTrustForWorkspace(ws) && !!codexHookTrustCache.getQuery(normWs(codexHookTrustCwd(ws)));
}
function codexHookHealth(ws: string | null, rawLink?: any): CodexHookHealth {
  if (!ws || loadContract(ws).harnessMode !== "codex-codex") return { required: false, ready: true, reason: "not-required", latestTurnId: "", heartbeatTurnId: "" };
  const snap9=codexHookTrustForWorkspace(ws);
  const trust=assessCodexHookTrust(snap9);
  if(!trust.ready)return { required:true,ready:false,reason:trust.reason==="hooks-untrusted"||trust.reason==="hooks-missing"?trust.reason:"hooks-unverified",...(trust.reason==="hooks-missing"?{missingEvents:Array.isArray((snap9 as any)?.missingEvents)?(snap9 as any).missingEvents.map((x:any)=>String(x)):[]}:{}),latestTurnId:"",heartbeatTurnId:"" };
  const link = rawLink || workspaceLink(loadLinks(), ws);
  const sid = String(link?.implementerSession || "");
  if (!sid) return { required: true, ready: false, reason: "implementer-missing", latestTurnId: "", heartbeatTurnId: "" };
  const file = findRolloutById(sid);
  if (!file) return { required: true, ready: false, reason: "session-missing", latestTurnId: "", heartbeatTurnId: "" };
  const active = readCodexActiveRecord(sid);
  const latest = sessionTurnSignalForProject(file, ws);
  const assessed = assessCodexHookHeartbeat(active, latest.turnId, latest.ts);
  // [AFTER-0.1.104-FIXES 설계 B] 훅 기록이 없거나 옛 차례 것뿐이면 — 훅 설치(쓰기 시작) 시각 T 와 이 프로젝트의 마지막 차례 시각으로 실패/확인 전을 나눈다.
  // T 를 정할 수 없거나 차례 시각을 못 읽으면 지금 규칙 그대로(빨강). 차례 번호를 못 읽는 경우(turn-unverifiable)는 손대지 않는다.
  if (!assessed.ready && (assessed.reason === "heartbeat-missing" || assessed.reason === "heartbeat-stale")) {
    const wt = codexHookWriteTime();
    const any = sessionAnyTurnForProject(file, ws);
    const stage = stageCodexHookMiss({ writeTimeMs: wt.ok && typeof wt.t === "number" ? wt.t : null, turnExists: any.exists, latestTurnTs: any.ts });
    const extra = { stage, hookWriteAt: wt.ok ? wt.iso : "", lastTurnAt: any.ts, sessionStartedAt: rolloutStartedAt(file) };
    return { required: true, ready: false, reason: stage === "pending" ? "hook-pending" : assessed.reason, latestTurnId: latest.turnId, heartbeatTurnId: assessed.heartbeatTurnId, ...extra };
  }
  return { required: true, ready: assessed.ready, reason: assessed.reason, latestTurnId: latest.turnId, heartbeatTurnId: assessed.heartbeatTurnId };
}
// [설계 B] 훅 경보 기준 시각 — 설치기가 지금 훅 항목을 이 Codex 훅 파일에 쓰기 직전 시각(소유 기록 · 옛 기록은 같은 설치의 백업 이름 시각)
function codexHookWriteTime(): { ok: boolean; t?: number; iso?: string } {
  try { return (require("../bridge/codex-plugin-install.js") as { codexPeekHookWriteTime: (m: string, f: string, b: string) => { ok: boolean; t?: number; iso?: string } }).codexPeekHookWriteTime(codexUserHooksOwnerFile(), codexUserHooksFile(), BRIDGE_DIR); }
  catch { return { ok: false }; }
}
// [설계 B] 이 프로젝트에 차례가 있었는가·마지막 차례 시각 — 차례 번호 유무와 무관하게, 앞 차례 시각을 승계하지 않은 기록(turnAtByCwd)으로.
// 어느 후보(프로젝트·매핑 저장소)든 마지막 차례 시각을 못 읽으면 ts=""(판독 불가 — 낮추지 않음 · 구현 검증 B 1회차 blocker).
function sessionAnyTurnForProject(file: string, ws: string | null): { exists: boolean; ts: string } {
  if (!ws) return { exists: false, ts: "" };
  const acc = rolloutAccFor(file);
  let exists = false, unreadable = false, ts = "", best = -Infinity;
  for (const candidate of projectWorkspaceCandidates(ws)) {
    const v = acc.turnAtByCwd.get(normWs(candidate)); if (!v) continue;
    exists = true; const at = Date.parse(v.ts || "");
    if (!Number.isFinite(at)) { unreadable = true; continue; }
    if (at > best) { best = at; ts = v.ts; }
  }
  return { exists, ts: unreadable ? "" : ts };
}
// [설계 B] '확인 전' 한 줄(이 PC 시각) — 온보딩 4단계에 그대로 보인다(경보 줄·집계에는 넣지 않음 · 구현 검증 B 1회차 blocker: 정보 등급 경보는 화면에 안 보임)
function codexHookAt(iso: string | undefined, en: boolean, withTime: boolean): string {
  const x = new Date(String(iso || "")); if (isNaN(x.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = en ? `${x.getMonth() + 1}/${x.getDate()}` : `${x.getMonth() + 1}월 ${x.getDate()}일`;
  return withTime ? `${day} ${pad(x.getHours())}:${pad(x.getMinutes())}` : day;
}
function codexHookPendingLine(h: { hookWriteAt?: string; sessionStartedAt?: string }): { ko: string; en: string } {
  const wKo = codexHookAt(h.hookWriteAt, false, true), wEn = codexHookAt(h.hookWriteAt, true, true);
  const sKo = codexHookAt(h.sessionStartedAt, false, false), sEn = codexHookAt(h.sessionStartedAt, true, false);
  return {
    ko: `훅 설치${wKo ? `(${wKo})` : ""} 뒤 아직 Codex 구현 차례가 없습니다(연결된 대화${sKo ? `: ${sKo} 시작` : ""}) — 첫 Codex 대화 시작·재개나 질문 때 자동으로 확인합니다.`,
    en: `No Codex implementer turn yet since the hooks were installed${wEn ? ` (${wEn})` : ""} (linked conversation${sEn ? `: started ${sEn}` : ""}) — it is checked automatically when a Codex conversation starts, resumes or gets a prompt.`,
  };
}
// [설계 B] 연결된 대화 시작 시각 — 대화 기록 파일 이름(rollout-YYYY-MM-DDTHH-MM-SS-…, 이 PC 시각)에서. 못 읽으면 "".
function rolloutStartedAt(file: string): string {
  const m = /rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(path.basename(String(file || "")));
  if (!m) return "";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return isNaN(d.getTime()) ? "" : d.toISOString();
}

function verifierLinkForMode(raw: any, mode: HarnessMode): any | null {
  if (!raw) return null;
  const dedicated = mode === "codex-codex" && !!raw.codexCodexSession;
  const id = dedicated ? raw.codexCodexSession : raw.codexSession;
  if (!id) return null;
  return {
    ...raw,
    codexSession: id,
    linkedAt: dedicated ? (raw.codexCodexLinkedAt || raw.linkedAt) : raw.linkedAt,
    verifierSource: mode === "codex-codex" ? (dedicated ? "dedicated" : "shared") : "claude",
  };
}

function modelPrefForMode(links: ReturnType<typeof loadLinks>, ws: string | null, mode: HarnessMode): { pref: any; inherited: boolean } {
  const key = normWs(ws || "");
  const own = mode === "codex-codex" ? links.codexCodexModelPrefs[key] : links.modelPrefs[key];
  if (own) return { pref: own, inherited: false };
  return { pref: links.modelPrefs[key] || {}, inherited: mode === "codex-codex" };
}

function backfillImplementerBaseline(ws: string, sessionId: string, model: string, effort: string): boolean {
  if (!ws || !sessionId || (!model && !effort)) return false;
  const n = normWs(ws);
  return withRoleLockExt(() => updateLinks((o) => {
    for (const k of Object.keys(o.byWorkspace || {})) if (normWs(k) === n) {
      const cur = o.byWorkspace[k] || {};
      if (cur.implementerSession !== sessionId) return; // 역할이 바뀐 최신 상태를 옛 rollout이 덮지 않음
      if (!cur.implementerModel && model) cur.implementerModel = model;
      if (!cur.implementerEffort && effort) cur.implementerEffort = effort;
      o.byWorkspace[k] = cur;
      return;
    }
  })) === true;
}

// 영구 삭제: rollout 원본 파일을 지운다(되돌릴 수 없음). 코덱스 내부 state db의 잔여 항목은 코덱스가 정리한다
// (우리가 코덱스 내부 db를 건드리는 건 위험). 삭제된 세션 resume 시 코덱스가 "no rollout found"로 곱게 실패함을
// 런타임 확인(2026-06-20) — 다른 세션·find 스캔은 안 깨짐.
// 성공여부를 반환: 파일 없음=이미 목표달성(true), 삭제 예외(잠김/권한)=false → 호출부가 메타를 함부로 안 지우게.
function purgeRollout(id: string): boolean {
  try {
    const f = findRolloutById(id);
    if (!f) return true;
    fs.unlinkSync(f);
    return true;
  } catch {
    return false;
  }
}
// 이 codex 세션을 가리키는 워크스페이스 키들(영구삭제 전 '몇 개 프로젝트가 쓰는지' 경고용).
function workspacesLinking(id: string): string[] {
  try {
    const o = JSON.parse(fs.readFileSync(LINKS_FILE, "utf8"));
    return Object.keys(o.byWorkspace || {}).filter((k) => o.byWorkspace[k]?.codexSession === id || o.byWorkspace[k]?.codexCodexSession === id || o.byWorkspace[k]?.implementerSession === id);
  } catch {
    return [];
  }
}
// 영구삭제용 전역 해제: 파일이 전역으로 사라지므로 이 세션을 가리키는 '모든' 링크를 제거(타 워크스페이스 dangling 방지).
// (hide의 unlinkSession은 워크스페이스 한정 — delete와 정책이 다름.)
function unlinkSessionEverywhere(id: string): boolean {
  return withRoleLockExt(() => updateLinks((o) => {
    for (const k of Object.keys(o.bySession)) if (o.bySession[k]?.codexSession === id) delete o.bySession[k];
    for (const k of Object.keys(o.byWorkspace)) {
      const cur=o.byWorkspace[k]; if(!cur)continue;
      if(cur.codexSession===id){delete cur.codexSession;delete cur.linkedAt;}
      if(cur.codexCodexSession===id){delete cur.codexCodexSession;delete cur.codexCodexLinkedAt;}
      if(cur.implementerSession===id){clearImplementerLinkFields(cur);} // 수명주기 ⑸ 공용 정본(출처·턴 힌트 포함 잔존 0)
      if(!cur.codexSession&&!cur.codexCodexSession&&!cur.implementerSession)delete o.byWorkspace[k];
    }
  })) === true;
}

// 모델/생각강도 선택 저장(프로젝트별) — links.json modelPrefs[normWs]={model,reasoning}. 빈 값은 항목 삭제(=코덱스 기본값).
// 브릿지(modelArgs)가 이걸 읽어 매 ask마다 -c로 재적용한다(호출별이라 세션에 안 박힘).
function setModelPref(ws: string, mode: HarnessMode, model: string, reasoning: string): boolean {
  const n = normWs(ws);
  if (!n) return false;
  return updateLinks((o) => {
    const bucket = mode === "codex-codex" ? "codexCodexModelPrefs" : "modelPrefs";
    o[bucket] = o[bucket] || {};
    const cur: any = {};
    if (model && model.trim()) cur.model = model.trim();
    if (reasoning && reasoning.trim()) cur.reasoning = reasoning.trim();
    if (Object.keys(cur).length) o[bucket][n] = cur;
    else delete o[bucket][n];
  });
}

function clearCodexCodexModelPref(ws: string): boolean {
  const n = normWs(ws);
  if (!n) return false;
  return updateLinks((o) => { if (o.codexCodexModelPrefs) delete o.codexCodexModelPrefs[n]; });
}

// ── Claude Code 설정 모델 읽기 — Claude 설정 폴더(기본 ~/.claude, 공식 env CLAUDE_CONFIG_DIR로 이전 가능) ──
// 모델 어긋남 경고(cc-model)에만 쓴다. 생각강도(effortLevel/env)는 읽지 않는다 — Claude의 '실제' 런타임 생각강도가
// 어디에도 기록되지 않아 '설정 vs 실제' 비교가 불가능하기 때문(예전 '무효값' 검사는 opus의 max를 오탐해 제거).
// settings.json은 '읽기만' 한다 — 두뇌설정 카드를 없앤 뒤로 이 확장은 사용자의 model/effort를 절대 쓰지 않는다(앱 /model·/effort가 담당).
// 환경 적응(이슈#1의 CODEX_HOME 자동탐지와 '동일하게'): Claude 설정/세션 폴더는 공식 env CLAUDE_CONFIG_DIR로 옮길 수 있다.
//   공식 env-vars 문서상 이 값은 'Config directory' 전체(= settings.json + projects)이며 기본값이 ~/.claude다.
//   ★확장 호스트가 CLAUDE_CONFIG_DIR을 못 볼 수 있어(특히 *nix GUI 실행) env에만 의존하지 않는다 — contract-inject 훅이 Claude
//    프로세스에서 받은 실제 transcript_path로 도출해 적어둔 claude-home.txt(codex-home.txt 대칭)를 신뢰 폴백 소스로 쓴다.
//   해석 순서: env CLAUDE_CONFIG_DIR → claude-home.txt(훅 자동탐지) → ~/.claude. env·훅 둘 다 없으면 ~/.claude(무회귀).
//   못 찾으면 settings 읽기가 ""→cc-model 비교 스킵(조용히 off·오탐 0). 옛 위치 stale을 억지로 읽지 않는다(false drift 회피).
// ★매 호출 재해석(런타임 적응): 확장 시작 뒤 contract-inject 훅이 claude-home.txt를 처음 기록해도 다음 render부터 즉시 반영(reload 불필요).
//   BRIDGE_DIR는 이미 watch되어(links.json과 같은 폴더) claude-home.txt가 써지면 render가 돌고, 아래 reads가 claudeHome()을 새로 읽는다.
//   Codex의 syncCodexHome 런타임 갱신과 같은 목적 — 정적 const였으면 활성화 시점 값에 고정되는 갭(Codex 지적)을 피한다.
function claudeHome(): string {
  const pinned = readTextSafe(path.join(BRIDGE_DIR, "claude-home.txt"));
  return process.env.CLAUDE_CONFIG_DIR || (pinned && fs.existsSync(pinned) ? pinned : "") || path.join(HOME, ".claude");
}
function claudeSettingsFile(): string { return path.join(claudeHome(), "settings.json"); }

function readClaudeSettingsModel(): string {
  try {
    const j = JSON.parse(fs.readFileSync(claudeSettingsFile(), "utf8"));
    return j && typeof j === "object" && typeof j.model === "string" ? j.model : "";
  } catch { return ""; }
}

// Claude 모델은 코덱스 models_cache 같은 목록 소스가 없다. 대신 Claude 설정폴더/projects 트랜스크립트의 assistant
// message.model에서 '실제 쓰인 모델'을 읽는다(codex-usage-monitor와 동일 방식 — 하드코딩 없음·업데이트 자동반영).
// 성능: 최근 수정 파일 일부만, 각 파일의 마지막 128KB(tail)만 읽어 마지막 모델을 뽑는다(전체 동기 파싱 회피).
// 트랜스크립트도 CLAUDE_CONFIG_DIR로 이동되므로 claudeHome()에서 파생(이전 환경에서도 '최근 응답 모델'을 찾는다·매 호출 재해석).
function claudeProjectsDir(): string { return path.join(claudeHome(), "projects"); }
// wsFilter 지정 시: cwd가 그 워크스페이스인 entry의 모델만 본다(Claude 대화기록도 entry마다 cwd 기록).
// → cc-model 어긋남이 '다른 프로젝트의 최근 답'과 비교돼 교차-프로젝트 거짓경고 나는 것을 막는다.
// strict: cwd가 없거나 안 맞으면 배제(sessionModelMeta와 동일 규칙) — 거짓경고 0이 목표라, cwd 없는 entry가 타 프로젝트
//   파일에서 새어드는 누수를 막는다(현재 Claude 기록은 응답 entry 전부 cwd 보유 → 무손실). "<synthetic>"(합성 메시지)은 스킵.
// maxAgeMs 지정 시: 마지막 모델 entry의 timestamp가 그보다 오래됐으면 stale로 보고 빈값 반환
//   (옛 답의 모델이 '최근 답'으로 잡혀 거짓 drift 내는 것 방지). timestamp 없는 entry는 검사 불가라 그대로 인정(과잉 억제 회피).
function lastModelInFile(f: string, wsFilter?: string | null, maxAgeMs?: number): string {
  const want = wsFilter ? normWs(wsFilter) : null;
  const now = Date.now();
  try {
    const size = fs.statSync(f).size;
    const len = Math.min(size, 131072); // 마지막 128KB
    const fd = fs.openSync(f, "r");
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString("utf8").split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const s = lines[i]; if (!s || s[0] !== "{") continue;
      let o: any; try { o = JSON.parse(s); } catch { continue; }
      if (want && normWs((o && o.cwd) || "") !== want) continue; // 이 폴더 entry만(cwd 없거나 불일치 배제=strict)
      const m = o && o.message && o.message.model;
      if (typeof m === "string" && m && m !== "<synthetic>") {
        if (maxAgeMs) { const ts = Date.parse((o && o.timestamp) || ""); if (Number.isFinite(ts) && now - ts > maxAgeMs) return ""; } // 마지막 답이 오래됨 → stale
        return m;
      }
    }
  } catch { /* ignore */ }
  return "";
}
// 세션 id(=transcript 파일명)로 그 대화의 .jsonl 경로를 찾는다 — cc-model 1순위('지금 이 대화'의 실제 모델)용. 못 찾으면 undefined.
function findTranscriptBySession(sid: string): string | undefined {
  const target = sid + ".jsonl";
  let found: string | undefined;
  const walk = (d: string, depth: number) => {
    if (found || depth > 4) return;
    let items: fs.Dirent[];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (found) break;
      const full = path.join(d, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (it.isFile() && it.name === target) found = full;
    }
  };
  try { walk(claudeProjectsDir(), 0); } catch { /* ignore */ }
  return found;
}
// 이 ws의 '현재(또는 가장 최근) 대화' transcript 파일을 찾는다 — cc-model drift의 intent/actual을 '같은 대화'에서 읽기 위한 단일 소스.
// 1순위: 세션별 active(BRIDGE_DIR/active/<sid>.json — 여러 창 동시 사용 대비) + 레거시 active.json 중
//   workspace==ws && 신선(DRIFT_FRESH_MS)한 것들에서 '가장 최근' 세션 → 그 transcript. (기존 전역 active.json 단독 1순위는
//   다른 창이 마지막에 덮어쓰면 이 ws의 현재 대화를 놓쳤다 — 세션별 파일 스캔으로 보강, Codex 보완 수용.)
// 2순위(폴백): 이 ws(cwd)의 최근 답이 있는(신선) 최근 수정 transcript.
function currentTranscriptForWs(ws: string): string | null {
  const want = normWs(ws);
  let bestSid = "", bestTs = 0;
  const consider = (a: any) => {
    if (!a || typeof a.claudeSession !== "string" || !a.claudeSession) return;
    if (normWs(String(a.workspace || "")) !== want) return;
    const ts = Date.parse(a.ts || "");
    if (!Number.isFinite(ts) || Date.now() - ts >= DRIFT_FRESH_MS) return; // stale active로 옛 대화를 읽지 않게
    if (ts > bestTs) { bestTs = ts; bestSid = a.claudeSession; }
  };
  try { consider(JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR, "active.json"), "utf8"))); } catch { /* 없음/파싱 실패 */ }
  try {
    for (const n of fs.readdirSync(path.join(BRIDGE_DIR, "active"))) {
      if (!n.endsWith(".json")) continue;
      try { consider(JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR, "active", n), "utf8"))); } catch { /* 개별 파일 무시 */ }
    }
  } catch { /* active/ 폴더 없음 */ }
  if (bestSid) {
    const cur = findTranscriptBySession(bestSid);
    if (cur) return cur;
  }
  // 폴백: 이 ws의 최근 transcript(마지막 답이 신선한 것만 — lastModelInFile의 cwd strict+신선도 재사용)
  const files: { f: string; m: number }[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 4) return;
    let items: fs.Dirent[];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      const full = path.join(d, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (it.isFile() && it.name.endsWith(".jsonl") && !it.name.startsWith("agent-")) {
        try { files.push({ f: full, m: fs.statSync(full).mtimeMs }); } catch { /* ignore */ }
      }
    }
  };
  try { walk(claudeProjectsDir(), 0); } catch { /* ignore */ }
  files.sort((a, b) => b.m - a.m);
  for (const fl of files.slice(0, 40)) { // bounded: 최근 40개(이 프로젝트 파일이 창 밖으로 밀릴 여지 줄임)
    if (projectWorkspaceCandidates(ws).some((candidate) => lastModelInFile(fl.f, candidate, DRIFT_FRESH_MS))) return fl.f;
  }
  return null;
}
// ── cc-drift용 transcript 증분 스캐너 — 이 대화의 '마지막 /model 확정 기록'과 '마지막 실제 답 모델'을 함께 추적 ──
// 왜 증분인가(실측): 활성 세션 transcript는 100MB+로 자라고 대형 도구 출력이 꼬리를 채워, 고정 꼬리창(4MB·128KB)으로는
// 몇 시간 전 /model이나 직전 답 모델도 창 밖으로 밀린다(과소경고 과다). transcript는 append-only이므로:
// 첫 스캔은 꼬리 INITIAL_BACKFILL만 백필하고, 이후엔 '자란 부분만' 읽어 이전 지식과 병합(새 조각에서 찾으면 갱신, 없으면 유지).
// 한계(정직): 첫 스캔 시점에 이미 백필 창 밖이던 /model은 못 본다 → settings 폴백은 '대화 시작 전 설정'만 인정하므로
// 거짓경고 없이 과소경고로 수렴. 파일 교체/축소(resume 새 파일 등)는 size 감소로 감지해 전체 재백필.
const CC_SCAN_BACKFILL = 16 * 1024 * 1024; // 첫 스캔 백필 꼬리(1회성)
type CcScan = { cmd: { model: string; ts: number } | null; actual: { model: string; ts: number } | null };
type CcScanCache = CcScan & { file: string; workspace: string; size: number };
const ccScanCache = new Map<string, CcScanCache>();
function readRange(file: string, from: number, to: number): string {
  const fd = fs.openSync(file, "r");
  try {
    const len = Math.max(0, to - from);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, from);
    return buf.toString("utf8");
  } finally { fs.closeSync(fd); }
}
// ── 포커스 귀속 상태·기록(cc-intent.json) — 'UI 피커/터미널로 이 창에서 고른 모델'을 프로젝트 단위로 영속 ──
// 각 창의 확장은 자기 포커스 구간만 알면 된다: 설정 변경 시각이 내 포커스 구간 안이면 내 프로젝트의 선택(양쪽 창이
// 같은 변경 이벤트를 받아도 포커스였던 창만 기록 → 자연 배타). 판정 자체는 brain-intent.shouldAttributeSettingsChange(순수).
const CC_INTENT_FILE = path.join(BRIDGE_DIR, "cc-intent.json");
let focusStartMs: number | null = null; // 이 창이 포커스를 얻은 시각(비포커스로 시작했으면 null)
let focusEndMs: number | null = null;   // 포커스를 잃은 시각(null=지금 포커스 중이거나 이력 없음)
let lastSeenSettingsModel = "";         // 직전 관찰한 설정 모델(활성화 시 초기화 — 초기값 자체는 귀속하지 않음)
function readCcIntentFor(ws: string): { model: string; ts: number } | null {
  try {
    const j = JSON.parse(fs.readFileSync(CC_INTENT_FILE, "utf8"));
    const v = j && j.byWorkspace && j.byWorkspace[normWs(ws)];
    if (!(v && typeof v.model === "string" && v.model && typeof v.ts === "number")) return null;
    // TTL을 읽기에서도 적용(쓰기 때만 prune하면 이후 write가 없는 프로젝트의 낡은 귀속이 영구히 의도로 남아
    // 장기 거짓경고가 됨 — Codex 지적). 판정은 pruneIntentMap과 동일 기준(단일 정본) — 만료면 없는 것으로.
    const kept = pruneIntentMap({ v: { model: v.model, ts: v.ts } }, Date.now());
    return kept.v ? { model: kept.v.model, ts: kept.v.ts } : null;
  } catch { return null; }
}
function writeCcIntentFor(ws: string, model: string): void {
  let map: Record<string, { model: string; ts: number }> = {};
  try { const j = JSON.parse(fs.readFileSync(CC_INTENT_FILE, "utf8")); if (j && j.byWorkspace) map = j.byWorkspace; } catch { /* 첫 기록 */ }
  map[normWs(ws)] = { model, ts: Date.now() };
  atomicWrite(CC_INTENT_FILE, JSON.stringify({ byWorkspace: pruneIntentMap(map, Date.now()) })); // 30일 지난 프로젝트 귀속 정리
}
// settings.json 변경 이벤트에서 호출 — 모델이 실제로 바뀌었고 변경 시각이 내 포커스 구간 안이면 이 프로젝트의 선택으로 기록.
function maybeAttributeSettingsChange(): boolean {
  const cur = readClaudeSettingsModel();
  const prev = lastSeenSettingsModel;
  lastSeenSettingsModel = cur; // 귀속 여부와 무관하게 관찰값은 갱신(중복 이벤트 재귀속 방지)
  if (!cur || cur === prev) return false;
  let mtime = Date.now();
  try { mtime = fs.statSync(claudeSettingsFile()).mtimeMs; } catch { /* 이벤트 시각으로 대체 */ }
  const ws = dashboardWorkspace();
  if (!ws) return false; // 폴더 없는 빈 창 — 귀속할 프로젝트가 없음
  if (shouldAttributeSettingsChange(mtime, focusStartMs, focusEndMs, Date.now(), prev, cur)) {
    writeCcIntentFor(ws, cur);
    lastDriftSync = 0; // drift 1.5s throttle 해제 — 다음 render(디바운스 ~0.8s)에서 즉시 재계산 = '전환 몇 초 내 경고' 보장(Codex 지적 수용)
    return true;
  }
  return false;
}

function scanCcTranscript(f: string, ws: string): CcScan {
  try {
    const st = fs.statSync(f);
    const cacheKey = f + "|" + normWs(ws);
    const cached = ccScanCache.get(cacheKey) || null;
    let base = cached && cached.file === f && st.size >= cached.size ? cached : null;
    if (base && st.size === base.size) return { cmd: base.cmd, actual: base.actual }; // 무변화 — 재스캔 없음
    // ★갭 상한(Codex 보완 수용): 오래 잠든 창이 깨어나 델타가 백필 창보다 크면, 건너뛴 구간에 더 새로운 /model·답이
    // 있을 수 있어 '이전 지식'을 최신으로 오인하면 거짓경고가 된다 → 지식을 버리고 꼬리 백필로 재시작(+큰 Buffer 방지 겸용).
    if (base && st.size - base.size > CC_SCAN_BACKFILL) base = null;
    const from = base ? base.size : Math.max(0, st.size - CC_SCAN_BACKFILL);
    const chunk = readRange(f, from, st.size); // 경계에 걸린 첫 줄은 JSON.parse 실패로 자연 skip(파서가 처리)
    const cmd = parseLastModelCommand(chunk, ws, normWs) || (base ? base.cmd : null);       // 새 조각 우선, 없으면 이전 지식(갭 없음 보장 하에서만 유효)
    const actual = parseLastAssistantModel(chunk, ws, normWs) || (base ? base.actual : null);
    ccScanCache.set(cacheKey, { file: f, workspace: normWs(ws), size: st.size, cmd, actual });
    if (ccScanCache.size > 32) ccScanCache.delete(ccScanCache.keys().next().value as string);
    return { cmd, actual };
  } catch { return { cmd: null, actual: null }; }
}

function scanCcTranscriptForProject(f: string, ws: string): CcScan {
  const scans = projectWorkspaceCandidates(ws).map((candidate) => scanCcTranscript(f, candidate));
  const latest = <T extends { ts: number }>(items: Array<T | null>): T | null => {
    let best: T | null = null;
    for (const item of items) if (item && (!best || item.ts >= best.ts)) best = item;
    return best;
  };
  return { cmd: latest(scans.map((s) => s.cmd)), actual: latest(scans.map((s) => s.actual)) };
}

// ── 범위 장부(L0) 상태 — scoutMode=on(3트랙)일 때만, 이 프로젝트 git 이력에서 '함께 변경' 후보를 채굴(SCOPE-LEDGER.md S1 advisory) ──
// 전부 로컬 git 조회(외부 전송 0). seed=지금 작업트리의 변경 파일(git status). 비-git 폴더·git 실패는 정직하게 사유 표시.
// 캐시: ws+HEAD+변경목록이 같으면 재채굴 안 함(렌더마다 git log 300커밋을 다시 읽지 않게).
type ScopeState = { seeds: string[]; suggestion: ScopeSuggestion | null; note: "" | "no-git" | "no-changes" | "error"; checkedAt: string; logCount: number }; // checkedAt/logCount: '지금 뭘 확인했나' 상태 요약용(침묵을 상태로 번역 — 사용자 지적)
let scopeCache: { key: string; val: ScopeState } | null = null;
let lastScopeCheck = 0; // 시간 스로틀 — 렌더 경로에서 동기 git(rev-parse/status)조차 5s에 1회만(Codex 보완: 큰 repo·느린 git 호스트 블로킹 방지)
function runGit(ws: string, args: string[]): { ok: boolean; out: string } {
  try {
    // safe.directory: 소유자 불일치 환경(공유 폴더·다른 계정 소유 저장소)에서 git의 dubious ownership 거부로
    // 범위 장부가 통째로 'no-git' 오판되는 것 방지 — 이 저장소에 한해 신뢰 지시(전역 설정 무접촉).
    const r = require("child_process").spawnSync("git", ["-c", "safe.directory=" + String(ws).replace(/\\/g, "/"), "-C", ws, ...args], { encoding: "utf8", timeout: 15000, windowsHide: true });
    return { ok: r.status === 0 && !r.error, out: String(r.stdout || "") };
  } catch { return { ok: false, out: "" }; }
}
function readScopeState(ws: string | null): ScopeState | null {
  if (!ws) return null;
  try {
    if (loadContract(ws).scoutMode !== "on") return null; // 2트랙(기본) — 계산 자체를 안 함(무회귀·비용 0)
    const t = scoutTargetFor(ws).repo; // P1: 변경 감지·통계는 정찰 대상 기준(세션 폴더가 비-git 부모여도 레포를 봄)
    const now = Date.now();
    // 5s 스로틀 — 단 캐시가 '같은 프로젝트(대상)' 것일 때만 재사용(다른 프로젝트의 후보를 보여주는 오도 차단 — Codex 실패 지적).
    // 시간 내 대상이 다르면 스로틀을 무시하고 새로 계산한다(프로젝트별 분리가 지연보다 우선).
    const sameWs = !!(scopeCache && scopeCache.key.startsWith(normWs(t) + "|"));
    if (now - lastScopeCheck < 5000 && sameWs) return scopeCache!.val;
    lastScopeCheck = now;
    const checkedAt = new Date(now).toISOString(); // 이번 채굴 시각 — 캐시 반환 시엔 원래 값 유지(='최근 채굴')
    const head = runGit(t, ["rev-parse", "HEAD"]);
    if (!head.ok) { return { seeds: [], suggestion: null, note: "no-git", checkedAt, logCount: 0 }; }
    // -z: NUL 구분 — 공백·한글·따옴표 경로가 C-quote로 감싸져 깨지는 것 방지. rename/copy는 "XY new\0old\0" — old 토큰은 소비만.
    const st = runGit(t, ["status", "--porcelain", "-z"]);
    if (!st.ok) return { seeds: [], suggestion: null, note: "error", checkedAt, logCount: 0 }; // 실패를 '변경 없음'으로 오도하지 않음(Codex 지적)
    const toks = st.out.split("\0").filter(Boolean);
    const seeds: string[] = [];
    for (let i = 0; i < toks.length && seeds.length < 8; i++) { // seed 상한 — 대량 변경 시 상위 일부만(후보 폭발 방지)
      const t = toks[i];
      const status = t.slice(0, 2);
      const p = t.slice(3);
      if (/[RC]/.test(status)) i++; // R/C가 어느 자리(index/worktree)에 있든 다음 토큰=옛 경로 — 소비만(Codex 지적: status[0]만 보면 불완전)
      if (p && !/\/$/.test(p)) seeds.push(p);
    }
    const key = `${normWs(t)}|${head.out.trim()}|${seeds.join(",")}`;
    if (scopeCache && scopeCache.key === key) return scopeCache.val;
    let val: ScopeState;
    if (!seeds.length) {
      val = { seeds: [], suggestion: null, note: "no-changes", checkedAt, logCount: 0 }; // 변경 없음 — seed가 없으니 지도도 없음(정직)
    } else {
      const log = runGit(t, ["log", "--no-merges", "--first-parent", "--pretty=format:%H|%ct|%s", "--name-only", "-n", "300"]);
      if (log.ok) {
        const commits = parseGitLog(log.out);
        val = { seeds, suggestion: scopeSuggest(commits, seeds), note: "", checkedAt, logCount: commits.length };
      } else {
        val = { seeds, suggestion: null, note: "error", checkedAt, logCount: 0 };
      }
    }
    scopeCache = { key, val };
    return val;
  } catch { return { seeds: [], suggestion: null, note: "error", checkedAt: new Date().toISOString(), logCount: 0 }; }
}

// ── 영향지도 게시판(3트랙) — 러너(scope-scout-self/-deepseek)가 브릿지 홈 scouts/<wsKey>/에 보관한 지도를 읽는다 ──
// wsKey = sha1(normWs) 앞 16자(계약 키·scripts/scout-store.js와 동일 규칙 — 한쪽만 바꾸면 게시판이 빈다).
// 읽기 전용 표시일 뿐 — 확장은 지도를 생성·전송하지 않는다(생성은 사용자의 수동 스크립트 실행. PRIVACY와 일치).
type ScoutMapItem = { ts: string | null; arm: string; model: string | null; usageIn: number | null; usageOut: number | null };
type ScoutMapsView = { count: number; items: ScoutMapItem[]; latest: { arm: string; ts: string | null; text: string; truncated: boolean; seedFiles: string[]; head?: string; seedMissing?: string[]; basisTs?: string; seedHashes?: Record<string, string>; nonGitFiles?: { n: number; complete: boolean } } | null };
const SCOUT_MAP_TEXT_CAP = 12000; // 웹뷰로 보내는 최신 지도 본문 상한(게시판은 열람용 — 전문은 scouts/ 파일)
let scoutMapsCache: { key: string; at: number; val: ScoutMapsView | null } | null = null;
function readScoutMaps(ws: string | null): ScoutMapsView | null {
  if (!ws) return null;
  try {
    if (loadContract(ws).scoutMode !== "on") return null; // 2트랙 — 게시판 자체를 안 보임(무회귀)
    const t = scoutTargetFor(ws).repo; // P1: 게시판도 정찰 대상 서랍을 읽음
    const now = Date.now();
    if (scoutMapsCache && scoutMapsCache.key === normWs(t) && now - scoutMapsCache.at < 5000) return scoutMapsCache.val;
    const dir = path.join(BRIDGE_DIR, "scouts", crypto.createHash("sha1").update(normWs(t)).digest("hex").slice(0, 16));
    let bases: string[] = [];
    try { bases = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).sort().reverse(); } catch { /* 지도 없음 */ }
    const items: ScoutMapItem[] = bases.slice(0, 5).map((b) => {
      let m: any = {};
      try { m = JSON.parse(fs.readFileSync(path.join(dir, b + ".json"), "utf8")); } catch { /* 메타 없음 — 지도는 그대로 노출 */ }
      return { ts: typeof m.ts === "string" ? m.ts : null, arm: typeof m.arm === "string" ? m.arm : (b.split("-").pop() || "?"), model: typeof m.model === "string" ? m.model : null, usageIn: Number.isFinite(m.usageIn) ? m.usageIn : null, usageOut: Number.isFinite(m.usageOut) ? m.usageOut : null };
    });
    let latest: ScoutMapsView["latest"] = null;
    if (bases.length) {
      try {
        const raw = fs.readFileSync(path.join(dir, bases[0] + ".md"), "utf8");
        let seedFiles: string[] = [];
        let head = "";
        let seedMissing: string[] | undefined;
        let basisTs = "";
        let seedHashes: Record<string, string> | undefined;
        let nonGitFiles: { n: number; complete: boolean } | undefined;
        try {
          const m0 = JSON.parse(fs.readFileSync(path.join(dir, bases[0] + ".json"), "utf8"));
          if (Array.isArray(m0.seedFiles)) seedFiles = m0.seedFiles.filter((s: any) => typeof s === "string");
          if (typeof m0.head === "string") head = m0.head; // 신선도 '새 커밋' 신호 재료(브릿지 정합 2026-07-10)
          if (Array.isArray(m0.seedMissing)) seedMissing = m0.seedMissing.filter((x: any) => typeof x === "string");
          if (typeof m0.basisTs === "string") basisTs = m0.basisTs;
          if (m0.seedHashes && typeof m0.seedHashes === "object") seedHashes = m0.seedHashes;          // 내용 지문(L1-C — 끝단 판독까지 배선: Codex #2)
          if (m0.nonGitFiles && typeof m0.nonGitFiles === "object") nonGitFiles = m0.nonGitFiles;      // 비-git 삭제 감지 기준선(Codex #6)
        } catch { /* 메타 없음 — 낡음 배지만 비활성 */ }
        latest = { arm: items[0]?.arm || "?", ts: items[0]?.ts || null, text: raw.slice(0, SCOUT_MAP_TEXT_CAP), truncated: raw.length > SCOUT_MAP_TEXT_CAP, seedFiles, head, seedMissing, basisTs, seedHashes, nonGitFiles };
      } catch { /* 방금 지워졌을 수 있음 — 목록만 */ }
    }
    const val: ScoutMapsView = { count: bases.length, items, latest };
    scoutMapsCache = { key: normWs(t), at: now, val };
    return val;
  } catch { return null; }
}

// ── MAP 장부 판독(⑤ 역할 전환) — 관측 장부(이벤트→유도)가 1차 재료: 무엇이 쌓였고(제안)·반영됐고(동봉/확인)·
// 정정됐는지(반박/차단)를 타임라인+신분으로 보여준다. 사람 개입(고정/차단/내보내기)은 선택 — 승인 큐 아님.
// 유도·형식은 out(ledger-events·map-ledger) 공유 모듈 — 여기는 파일 읽기+조립만.
type ObservedEntry = {
  sig: string; text: string; status: string; pinned: boolean; lane: string; from: string; lastTs: string;
  rehabilitated?: boolean; // 반박 이후 재확인으로 복권됨 — verified와 구분 표기(왜 반박 수가 있는데 검증됨인지 즉답)
  n: { proposed: number; attached: number; confirmed: number; disputed: number }; // 사건 요약(무엇을 근거로 이 신분인가)
  inMap: boolean; // 확정 장부(MAP.md)에 이미 내보내졌나(중복 내보내기 방지)
};
type LedgerTimelineItem = { ts: string; type: string; text: string; from: string };
type MapLedgerView = {
  entries: ObservedEntry[];        // 최신순 상위 N — 신분 배지·개입 버튼 재료
  totalEntries: number;            // 전체 유도 항목 수 — entries의 화면 12개 상한과 전체 집계 범위를 구분
  timeline: LedgerTimelineItem[];  // 최근 사건 흐름(최신 먼저)
  counts: { verified: number; pinnedOverride: number; reference: number; disputed: number; excluded: number };
  autoEvidence: { machineRecorded: number; promotable: number; unknown: number; humanConfirmed: number }; // 자동 승격 통로 가시화 — '확인 기록'과 실제 승격 재료를 혼동하지 않게
  impact: { proposed: number; attached: number; confirmed: number; disputedEv: number; rehabilitated: number; verifiedEntries: number }; // 3트랙 기여 관찰 신호(이벤트 합계 — 검증 통계 탭 카드 재료)
  health: import("./ledger-events").ScoutHealth; // 프로젝트별 관찰 신호(entry 단위 — 전역 임계값 대체·advisory 전용, 사용자 결정 2026-07-09)
  prevDrawer: { entries: number; trusted: number; migrateCmd: string } | null; // 정찰 대상 전환 시 '이 폴더 자체 서랍'의 잔존 요약 — 침묵 전환이 '데이터 삭제'로 보이던 실사고(2026-07-10) 고지 재료. 전환 없으면 null
  dropped: number;                 // 깨진/미지 이벤트 줄 수(침묵 삼킴 금지 — 정직 표기)
  mapRel: string; mapExists: boolean; mapApproved: number; mapTotalItems: number;
  mapText: string; mapTruncated: boolean;
  // P3b B-1: 확정층 판독 출처·차단 사유 — legacy=기존 그대로 / v2=Project MAP(결속 원문) / blocked=사유만
  mapSource: "legacy" | "v2" | "blocked"; mapBlockedReason: string | null; mapStale: number; mapRetired: number;
  mapFrozenProbe: { state: string; unmigratedTotal: number | null } | null; // P3b B-1 — v2에서만(경보 축=동결 지문·배지 축=미이관 수)
  mapCutoverCard: { n: number; rows: Array<{ sig24: string; text: string; why: string }>; repo: string } | null; // C-7 — legacy+미이관 N>0일 때 원클릭 전환 카드 재료(repo=대상 결속 — 2차 blocker④)
  mapAutoCutoverDone: boolean; // C-7 — 이번 세션 자동 전환 관측(카드의 '리로드 필요' 표시 재료)
  mapAutoCutoverLedger: "present" | "absent" | "unknown"; // 전환 당시 옛 장부 파일 유무 — 카드 문구 분기(모름=강한 문구)
  // [RULE-SUPPLY-REDESIGN 묶음 4-나 · E11] 일지 갈라짐 — 같은 두 파일 사이 연결(같은 끝점·같은 방향)이 서로 다른 문장으로 따로 쌓인 묶음(computeAliasCandidates).
  // 자동 병합은 하지 않는다(설계 불변 — 표면만). n=그 묶음의 항목 수 · texts=앞 4개 문장(160자).
  aliasGroups: Array<{ n: number; texts: string[] }>;
};
const MAP_LEDGER_TEXT_CAP = 8000;
const LEDGER_ENTRIES_CAP_UI = 12;  // 카드에 보이는 항목 상한(전체는 이벤트 파일이 원본)
const LEDGER_TIMELINE_CAP_UI = 20; // 타임라인 상한
let mapLedgerBump = 0; // 개입(고정/차단/내보내기) 직후 캐시 즉시 무효화(키에 포함 — TTL만으론 버튼 반응이 최대 5초 늦음)
function ledgerEventsFileExt(ws: string): string { // contract-lib ledgerEventsFileFor와 동일 규칙(wsKey 3카피 규약). P1: 대상 기준
  return path.join(BRIDGE_DIR, "map-ledger-events", crypto.createHash("sha1").update(normWs(scoutTargetFor(ws).repo)).digest("hex").slice(0, 16) + ".jsonl");
}
function mapLedgerFile(ws: string): string { // CLI mapFile()과 동일 순서. P1: 확정층(MAP.md)은 정찰 대상 레포의 파일
  const t = scoutTargetFor(ws).repo;
  for (const c of ["docs/MAP.md", "MAP.md"]) { if (fs.existsSync(path.join(t, c))) return path.join(t, c); }
  return path.join(t, "docs", "MAP.md");
}
function readMapLedgerUncached(ws: string): MapLedgerView {
  let raw = "";
  try { raw = fs.readFileSync(ledgerEventsFileExt(ws), "utf8"); } catch { /* 장부 아직 없음 */ }
  const parsed = parseEventsJsonl(raw);
  const derived = deriveLedger(parsed.events);
  const mapF = mapLedgerFile(ws);
  let mapMd = ""; let mapExists = false;
  try { mapMd = fs.readFileSync(mapF, "utf8"); mapExists = true; } catch { /* 확정층 아직 없음 */ }
  const mapNow = normSig(mapMd);
  const entries: ObservedEntry[] = derived.slice(0, LEDGER_ENTRIES_CAP_UI).map((e) => ({
    sig: e.sig, text: e.text || e.sig, status: e.status, pinned: e.pinned, lane: e.lane, from: e.from, lastTs: e.lastTs,
    rehabilitated: !!(e as { rehabilitated?: boolean }).rehabilitated,
    n: {
      proposed: e.counts.proposed || 0, attached: e.counts.attached || 0,
      confirmed: (e.counts.confirmed || 0) + (e.counts.user_confirm || 0),
      disputed: (e.counts.refuted || 0) + (e.counts.user_dispute || 0),
    },
    inMap: !!(mapNow && mapNow.includes(e.sig)),
  }));
  const textOf = new Map(derived.map((e) => [e.sig, e.text || e.sig]));
  const timeline: LedgerTimelineItem[] = parsed.events.slice(-LEDGER_TIMELINE_CAP_UI).reverse()
    .map((ev) => ({ ts: ev.ts || "", type: ev.type, text: (textOf.get(ev.sig) || ev.text || ev.sig).slice(0, 90), from: (ev.from || "").slice(0, 80) }));
  const counts = { verified: 0, pinnedOverride: 0, reference: 0, disputed: 0, excluded: 0 };
  const autoEvidence = {
    machineRecorded: parsed.events.filter((e) => e.type === "confirmed").length,
    promotable: parsed.events.filter((e) => promotableConfirm(e) || (e.type === "confirmed" && !e.grade)).length, // 구형 grade 없음 확인도 유도기의 2회 규칙 재료
    unknown: parsed.events.filter((e) => e.type === "confirmed" && e.seen === "unknown").length,
    humanConfirmed: parsed.events.filter((e) => e.type === "user_confirm").length,
  };
  const impact = { proposed: 0, attached: 0, confirmed: 0, disputedEv: 0, rehabilitated: 0, verifiedEntries: 0 };
  for (const e of derived) {
    impact.proposed += e.counts.proposed || 0;
    impact.attached += e.counts.attached || 0;
    impact.confirmed += (e.counts.confirmed || 0) + (e.counts.user_confirm || 0);
    impact.disputedEv += (e.counts.refuted || 0) + (e.counts.user_dispute || 0);
    if ((e as { rehabilitated?: boolean }).rehabilitated) impact.rehabilitated++;
    if (e.status === "verified") impact.verifiedEntries++;
    if (e.status === "verified") counts.verified++;
    else if (e.lane === "trusted") counts.pinnedOverride++; // 검증됨이 아닌데 사람이 고정해 다음 정찰에 넣은 예외
    else if (e.lane === "reference") counts.reference++;
    if (e.status === "disputed") counts.disputed++;
    if (e.status === "banned" || e.status === "superseded" || e.status === "tombstone") counts.excluded++;
  }
  // ── P3b B-1: 확정층 판독을 어댑터 경유로(권위 3분기) — legacy=기존 동치·v2=결속 원문·blocked=사유만.
  // 어댑터 부재(구 런타임)=공통 (a) 읽기 폴백: 전환 흔적 존재=blocked 표시(legacy 데이터 공급 금지)·부재=기존 파싱.
  const targetRepo = scoutTargetFor(ws).repo;
  let mp: { approved: Array<{ text: string; date?: string; from?: string; stale?: boolean; retired?: boolean }>; totalItems: number } = { approved: [], totalItems: 0 };
  let mapSource: "legacy" | "v2" | "blocked" = "legacy";
  let mapBlockedReason: string | null = null;
  let mapStale = 0, mapRetired = 0;
  let mapFrozenProbe: { state: string; unmigratedTotal: number | null } | null = null;
  let mapCutoverCard: { n: number; rows: Array<{ sig24: string; text: string; why: string }>; repo: string } | null = null;

  let mapAutoCutoverDone = false; // 3차 blocker⑤: 이번 세션에서 자동 전환 관측 — 카드에 리로드 필요 표시
  let mapAutoCutoverLedger: "present" | "absent" | "unknown" = "unknown"; // 상황별 문구 재료(모름=강한 문구 유지)
  const MA = mapAdapters();
  if (MA && typeof MA.approvedViewFor === "function") {
    try {
      const av = MA.approvedViewFor(targetRepo);
      if (av.source === "blocked") { mapSource = "blocked"; mapBlockedReason = mapReasonText(av.reasonKey, av.reason); }
      else {
        mapSource = av.source;
        mp = { approved: av.approved, totalItems: av.totalItems };
        if (av.source === "legacy") { // C-7 자동화 계층: 동의할 내용이 없으면 자동 전환·판단 필요(미이관>0)만 원클릭 카드
          try {
            const CO = require(path.join(BRIDGE_DIR, "map-cutover.js"));
            if (typeof CO.autoCutoverAssess === "function") {
              const aa = CO.autoCutoverAssess(targetRepo);
              if (aa.state === "auto") {
                let code9 = -1;
                try { code9 = CO.runCutover(targetRepo, { auto: true, confirmWindowsReloaded: false, confirmUnmigrated: null }); } catch { code9 = -1; }
                if (code9 === 0) { // 2차 blocker③: 성공 즉시 재판독 — 같은 응답(및 캐시)부터 v2 공급(marker 활성 후 legacy 공급 창 제거)
                  // 3차 blocker③: 성공했으면 legacy 공급은 어떤 경우에도 금지 — 재판독 실패·예외·예상 밖 값=blocked 강등(안전 방향)
                  mapSource = "blocked"; mapBlockedReason = mapReasonText("runtime-outdated", undefined);
                  try {
                    const av2 = MA.approvedViewFor(targetRepo);
                    if (av2.source === "v2") { mapSource = "v2"; mapBlockedReason = null; mp = { approved: av2.approved, totalItems: av2.totalItems }; mapStale = av2.approved.filter((a: { stale?: boolean }) => a.stale).length; mapRetired = av2.approved.filter((a: { retired?: boolean }) => a.retired).length; }
                    else if (av2.source === "blocked") { mapBlockedReason = mapReasonText(av2.reasonKey, av2.reason); }
                  } catch { /* blocked 유지 — legacy로 복귀 금지 */ }
                  // 3차 blocker⑤: quiescence 생략 자동 전환의 필수 사후 조치 — 전 창 리로드 고지(ws당 1회 알림+카드 표시 재료)
                  // 이 경로는 고지 파일을 '읽지 않고' 전환 성공만 보고 띄우던 자리 — 상황별 문구를 위해 방금 쓴 고지를 되읽는다(실패=unknown=강한 문구).
                  mapAutoCutoverLedger = typeof CO.autoNoticeLedgerFor === "function" ? CO.autoNoticeLedgerFor(targetRepo) : "unknown";
                  if (!autoCutoverNotified.has(normWs(targetRepo))) {
                    autoCutoverNotified.add(normWs(targetRepo));
                    notifyAutoCutover(mapAutoCutoverLedger);
                    if (typeof CO.ackAutoCutoverNotice === "function") CO.ackAutoCutoverNotice(targetRepo); // 4차 blocker②: 고지 전달됨 — 리로드 후 재고지 방지(세션 내 표시는 Set이 유지)
                  }
                  mapAutoCutoverDone = true;
                }
              }
              else if (aa.state === "card") mapCutoverCard = { n: aa.n, rows: (aa.rows || []).slice(0, 5), repo: targetRepo }; // 2차 blocker④: 대상 결속
            }
          } catch { /* 구 런타임 — 자동화 없음(수동 CLI 존치) */ }
        }
        if (av.source === "v2") { mapStale = av.approved.filter((a: { stale?: boolean }) => a.stale).length; mapRetired = av.approved.filter((a: { retired?: boolean }) => a.retired).length;
          try { const CO = require(path.join(BRIDGE_DIR, "map-cutover.js")); mapFrozenProbe = typeof CO.frozenLedgerProbeFor === "function" ? CO.frozenLedgerProbeFor(targetRepo) : { state: "baseline-unknown", unmigratedTotal: null }; } // 구 런타임/부재=기준선 불명(위장 금지)
          catch { mapFrozenProbe = { state: "baseline-unknown", unmigratedTotal: null }; }
          try { // 4차 blocker②: bootstrap 침묵 자동 전환(별도 자식)은 확장이 처음부터 v2로 관측 — notice 파일이 고지 전달 재료
            const CO = require(path.join(BRIDGE_DIR, "map-cutover.js"));
            const np = typeof CO.autoNoticePendingFor === "function" ? CO.autoNoticePendingFor(targetRepo) : { pending: false, legacyLedger: "unknown" };
            if (np.pending) {
              if (!autoCutoverNotified.has(normWs(targetRepo))) {
                autoCutoverNotified.add(normWs(targetRepo));
                notifyAutoCutover(np.legacyLedger);
              }
              mapAutoCutoverLedger = np.legacyLedger === "present" || np.legacyLedger === "absent" ? np.legacyLedger : "unknown";
              if (typeof CO.ackAutoCutoverNotice === "function") CO.ackAutoCutoverNotice(targetRepo);
            } else if (typeof CO.autoNoticeLedgerFor === "function") {
              // ack 뒤에도 카드 줄은 Set에 따라 남는다(3984는 pending 조건 밖) → 그 줄의 문구도 상황을 유지해야 한다.
              mapAutoCutoverLedger = CO.autoNoticeLedgerFor(targetRepo);
            }
          } catch { /* 구 런타임 — 고지 생략(수동 CLI 완료 문구가 잔여 수단) */ }
          if (autoCutoverNotified.has(normWs(targetRepo))) mapAutoCutoverDone = true; // 세션 내 리로드 줄 유지(리로드하면 Set·pending 모두 소멸=표시 종료)
        }
      }
    } catch { mapSource = "blocked"; mapBlockedReason = mapReasonText("runtime-outdated", undefined); }
  } else if (cutoverTraceState(targetRepo) !== "absent") {
    mapSource = "blocked"; mapBlockedReason = mapReasonText(cutoverTraceState(targetRepo) === "unreadable" ? "trace-unreadable" : "runtime-outdated", undefined); // 전환 흔적 존재/판독 불가+구 런타임 — legacy 공급 금지(공통 (a)·3상태 — 구현검증 2차 #3)
  } else {
    mp = parseApprovedFromMap(mapMd); // 구 런타임·전환 흔적 없음=기존 경로 그대로(무회귀)
  }
  // 서랍 전환 고지 재료(2026-07-10 실사고: scoutRepo 설정 순간 카드가 대상 서랍으로 바뀌며 '신뢰 2→0' —
  // 사용자는 삭제로 오인. 실제로는 이 폴더 자체 서랍에 그대로 보존): 대상≠ws일 때만 이전 서랍을 요약.
  let prevDrawer: { entries: number; trusted: number; migrateCmd: string } | null = null;
  try {
    if (normWs(scoutTargetFor(ws).repo) !== normWs(ws)) {
      const pf = path.join(BRIDGE_DIR, "map-ledger-events", crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16) + ".jsonl");
      let praw = ""; try { praw = fs.readFileSync(pf, "utf8"); } catch { /* 이전 서랍 없음 */ }
      if (praw.trim()) {
        const pd = deriveLedger(parseEventsJsonl(praw).events);
        if (pd.length) prevDrawer = { entries: pd.length, trusted: pd.filter((e) => e.lane === "trusted").length, migrateCmd: bridgeCmd("scope-ledger-migrate.js", `"${ws}" "${scoutTargetFor(ws).repo}" --dry`) }; // 실행 가능한 전체 인수(Codex 지적: 인수 없는 안내는 usage 오류로 끝남)
      }
    }
  } catch { /* 고지 재료 실패 — 카드 본체 불침 */ }
  return {
    entries, totalEntries: derived.length, timeline, counts, autoEvidence, impact, health: computeScoutHealth(derived), dropped: parsed.dropped, prevDrawer,
    mapRel: path.relative(ws, mapF).replace(/\\/g, "/"), mapExists,
    mapApproved: mp.approved.length, mapTotalItems: mp.totalItems,
    // P3b B-1: blocked=원문 미리보기 숨김+사유만(정본 §B — 진단 전용 표시는 P9 위임)
    mapText: mapSource === "blocked" ? "" : mapMd.slice(0, MAP_LEDGER_TEXT_CAP), mapTruncated: mapSource !== "blocked" && mapMd.length > MAP_LEDGER_TEXT_CAP,
    mapSource, mapBlockedReason, mapStale, mapRetired, mapFrozenProbe, mapCutoverCard, mapAutoCutoverDone, mapAutoCutoverLedger,
    aliasGroups: computeAliasCandidates(derived).map((g) => ({ n: g.texts.length, texts: g.texts.slice(0, 4).map((x) => String(x || "").slice(0, 160)) })), // [E11]
  };
}
function readMapLedger(ws: string | null): MapLedgerView | null {
  if (!ws) return null;
  try {
    if (loadContract(ws).scoutMode !== "on") return null; // 2트랙 — 카드 자체를 안 보임(무회귀)
    return cachedRead("mled|" + normWs(ws) + "|" + normWs(scoutTargetFor(ws).repo) + "|" + mapLedgerBump, 5000, () => readMapLedgerUncached(ws)); // 키에 실효 대상 포함 — 언어 슬롯 전환으로 대상이 바뀌면 즉시 새 서랍(Codex 반례)
  } catch { return null; }
}

// ── '지도 생성중' 라이브 신호 판독 — 러너가 탐색자 호출 동안만 scout-live/<wsKey>.json을 남긴다(scripts/scout-store.js).
// TTL 10분: 러너 자체 타임아웃(self 8분)에서 유도한 상한+여유 — 비정상 종료로 파일이 잔존해도 영구 '생성중' 거짓 방지.
const SCOUT_LIVE_TTL_MS = 10 * 60 * 1000;
function readScoutLive(ws: string | null): { arm: string; startedAt: string } | null {
  if (!ws) return null;
  try {
    const f = path.join(BRIDGE_DIR, "scout-live", crypto.createHash("sha1").update(normWs(scoutTargetFor(ws).repo)).digest("hex").slice(0, 16) + ".json"); // P1: 러너가 대상 경로로 신호를 남김
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const at = Date.parse(j.startedAt || "") || 0;
    if (!at || Date.now() - at > SCOUT_LIVE_TTL_MS) return null;
    return { arm: typeof j.arm === "string" ? j.arm : "?", startedAt: j.startedAt };
  } catch { return null; }
}

// ── DeepSeek 설정(고급 탐색 키) — 런타임 홈 deepseek.json. 웹뷰에는 마스킹만, 원문은 절대 안 보냄 ──
const DEEPSEEK_FILE = path.join(BRIDGE_DIR, "deepseek.json");
// ── Codex 정찰 두뇌 설정(P6b — 전역 scout-codex.json·비밀 아님: 모델명·추론강도만) ──
// ⚠ bridge/contract-lib.js readScoutCodexPrefs와 같은 파일·같은 형태(어긋나면 저장한 값이 정찰에 안 먹음).
const SCOUT_CODEX_FILE = path.join(BRIDGE_DIR, "scout-codex.json");
function readScoutCodexPrefsExt(): { model: string; reasoning: string } {
  try {
    const j = JSON.parse(fs.readFileSync(SCOUT_CODEX_FILE, "utf8"));
    return { model: j && typeof j.model === "string" ? j.model.trim() : "", reasoning: j && typeof j.reasoning === "string" ? j.reasoning.trim() : "" };
  } catch { return { model: "", reasoning: "" }; }
}
function readDeepseekRaw(): any { try { return JSON.parse(fs.readFileSync(DEEPSEEK_FILE, "utf8")); } catch { return {}; } }
function readDeepseekView(): { hasKey: boolean; masked: string; model: string } {
  const j = readDeepseekRaw();
  const key = typeof j.apiKey === "string" ? j.apiKey : "";
  return { hasKey: !!key.trim(), masked: maskKey(key), model: typeof j.model === "string" && j.model ? j.model : "deepseek-v4-flash" };
}

// 이 폴더(ws)의 클로드 대화기록에서 최근 28일 토큰을 합한다 — 코덱스 토큰(검증 비용)과 분리한 '작업 비용'. cwd 필터(다른 폴더 제외)·사이드체인 제외는 sumClaudeUsage가 담당. !ws면 빈(프로젝트별 원칙).
// 60s TTL: 28일 통계라 초 단위 신선도가 무의미한데, 대화기록이 커지면 이 집계 혼자 1s+를 먹어(실측 34%)
// 워처 폭주 시 호스트 포화의 주범이 된다. TTL 안에서는 마지막 값 재사용.
function readClaudeTokens(ws: string | null, now = Date.now()): ClaudeTokens {
  return cachedRead("cctok|" + (ws ? normWs(ws) : ""), 60 * 1000, () => readClaudeTokensUncached(ws, now));
}
function readClaudeTokensUncached(ws: string | null, now = Date.now()): ClaudeTokens {
  const acc: ClaudeTokens = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 };
  if (!ws) return acc;
  const files: { f: string; m: number }[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 4) return;
    let items: fs.Dirent[];
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      const full = path.join(d, it.name);
      if (it.isDirectory()) walk(full, depth + 1);
      else if (it.isFile() && it.name.endsWith(".jsonl") && !it.name.startsWith("agent-")) {
        try { files.push({ f: full, m: fs.statSync(full).mtimeMs }); } catch { /* ignore */ }
      }
    }
  };
  try { walk(claudeProjectsDir(), 0); } catch { /* ignore */ }
  const cutoff = now - 28 * 24 * 60 * 60 * 1000;
  const seenReq = new Set<string>(); // 파일 간 공유 — resume/fork로 복사된 줄의 requestId/턴 uuid 중복 합산 방지
  for (const fl of files.sort((a, b) => b.m - a.m).slice(0, 120)) { // 최근 수정 120개로 bounded(다른 프로젝트가 최근목록을 채워 이 폴더 transcript가 밀릴 여지 줄임)
    if (fl.m < cutoff) continue; // 28일 안에 수정된 transcript만(오래된 파일 스캔 회피)
    let raw: string; try { raw = fs.readFileSync(fl.f, "utf8"); } catch { continue; }
    const t = sumClaudeUsage(raw.split(/\n/), now, ws, normWs, seenReq);
    acc.input += t.input; acc.output += t.output; acc.cacheRead += t.cacheRead; acc.cacheCreate += t.cacheCreate; acc.total += t.total; acc.turns += t.turns;
  }
  return acc;
}

// 프로젝트별 비교(3c) — ws 필터 없이 모든 폴더의 28일 검증 분포. '이 폴더 통계'와 별개 섹션. 연 폴더 규칙과 무관(전체 group-by가 목적).
function readProjectStats(now = Date.now()): Record<string, ProjectStat> {
  let raw = "";
  try { raw = fs.readFileSync(VERDICTS_FILE, "utf8"); } catch { /* 아직 검증 기록 없음 */ }
  return computeProjectStats(raw, now, normWs);
}

function relinkVerifier(id: string): boolean {
  const ws = dashboardWorkspace();
  if (!ws) return false;
  const n = normWs(ws);
  const mode = loadContract(ws).harnessMode;
  let conflict=false;
  const result=withRoleLockExt(()=>updateLinks((o) => {
    // Claude verifier를 바꿀 때만 세션별 레거시 링크를 정리한다. C↔C 전용 override는 Claude 링크를 보존한다.
    if (mode !== "codex-codex") for (const k of Object.keys(o.bySession)) {
      if (o.bySession[k] && normWs(o.bySession[k].workspace || "") === n) delete o.bySession[k];
    }
    let prev: any = {};
    for (const k of Object.keys(o.byWorkspace)) {
      if (normWs(k) === n) { prev = o.byWorkspace[k] || {}; if (k !== n) delete o.byWorkspace[k]; }
    }
    // 구현 세션은 현재 대화 훅만 자동 고정한다. 대시보드가 임의로 구현 역할을 바꾸는 경로는 없다.
    if (prev.implementerSession === id) { conflict=true; return; }
    o.byWorkspace[n] = mode === "codex-codex"
      ? { ...prev, codexCodexSession: id, codexCodexLinkedAt: new Date().toISOString(), workspace: ws }
      : { ...prev, codexSession: id, workspace: ws, linkedAt: new Date().toISOString(), via: "ui" };
  }));
  return result===true&&!conflict;
}

function triggerEnrichLinkRetry(ws: string | null, verifierId: string): void {
  if (!ws) return;
  enrichSpawnLastAt = 0;
  maybeSpawnEnrichExt(ws, "link:" + Date.now() + ":" + verifierId);
}

function clearCodexCodexVerifierOverride(): boolean {
  const ws = dashboardWorkspace();
  if (!ws) return false;
  const n = normWs(ws);
  return withRoleLockExt(() => updateLinks((o) => {
    for (const k of Object.keys(o.byWorkspace || {})) if (normWs(k) === n) {
      const cur = o.byWorkspace[k] || {};
      delete cur.codexCodexSession; delete cur.codexCodexLinkedAt;
      o.byWorkspace[k] = cur;
    }
  })) === true;
}

class Dashboard {
  private panel?: vscode.WebviewPanel;
  private intentBusy = false;
  public onChange?: () => void; // 상태바 등 외부 갱신 콜백(예: 무결성 ack 후 상태바 즉시 새로고침 — watcher 지연에 안 기댐)
  constructor(private readonly uri: vscode.Uri, private readonly turnsN: () => number) {}

  // 창 리로드로 복원된 웹뷰 탭 되살리기(activate의 serializer가 호출). 되살림이 없으면 복원 탭은 스크립트/데이터가
  // 없는 영구 빈 화면으로 남는다(사용자 실측 2026-07-06 — "리로드 후 아무 반응 없음"). 이미 산 패널이 있으면 복원 탭은 닫음.

  show(col?: vscode.ViewColumn): void {
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel("codexBridge", "Codex Bridge", col ?? vscode.ViewColumn.Beside, {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.uri],
      });
      this.panel.webview.html = this.html(this.panel.webview);
      this.panel.webview.onDidReceiveMessage((m) => {
        try { // P-8 2단 v10 ⑸: 호스트 전체 예외 복구 — 한 분기의 예외가 조용히 삼켜져 웹뷰가 disabled 고아로 남는 것 방지(catch=고지+재렌더[fill이 재활성])
        // 웹뷰 부팅 핸드셰이크 — 초기 push 유실 방지(양 감사 합의). dirty 결속 리셋은 boot:true(문서 재생성 직후 1회)에만 —
        // ready는 만료·되돌리기·체크리스트 복구 등 '정본 재요청'으로도 재사용되므로 무조건 리셋하면 초안이 있는데
        // clean으로 오인해 보류 중이던 언어 재생성이 초안을 파괴한다(구현검증 3차 지적 1).
        if (m?.type === "ready") { if (m.boot === true) { this.cardDirty = false; this.cardDirtyAt = 0; } this.post(); return; }
        if (m?.type === "cardDirtyState") { this.cardDirty = !!m.dirty; this.cardDirtyAt = Date.now(); return; } // 웹뷰 초안/저장대기 상태 결속(2차 지적 2) — post()의 언어 HTML 재생성 보류 판단에 사용
        if (m?.type === "setLang" && (m.lang === "ko" || m.lang === "en")) {
          // 전역 언어 저장(language.json) — 브릿지·훅·다른 창이 같은 파일을 읽는다(BRIDGE_DIR watch로 자동 재렌더).
          if (!saveLangExt(m.lang)) { vscode.window.showErrorMessage(tE("언어 설정 저장에 실패했어요(파일 잠김/권한?).","Failed to save language setting (file locked/permission?).")); return; }
          this.post();
          vscode.commands.executeCommand("codexBridge.refresh");
        }
        if (m?.type === "setHarnessMode" && (m.mode === "claude-codex" || m.mode === "codex-codex")) {
          const slotLang: Lang | undefined = m.lang === "ko" || m.lang === "en" ? m.lang : undefined;
          // 물질화 계약(2026-07-15): 모드 전환은 harnessMode '단일 필드 patch'만 — 정규화 전체 재저장 금지.
          // (전체 재저장이면 단순 전환만으로 codexVerifyMode 등 fallback 실효값이 원시 필드로 굳는다 — 설계검증 3차)
          // P-8 2단(v10): 비동기 재시도+상태별 복구 사다리 경유(호스트 블록 금지). 실패=기존 모드 유지 고지.
          patchContractWithRecovery(dashboardWorkspace(), slotLang, { harnessMode: m.mode }, (ok) => {
          if (!ok) vscode.window.showErrorMessage(tE("운용 모드 저장 실패 — 기존 모드를 유지합니다.", "Failed to save harness mode — keeping the existing mode."));
          else if(m.mode==="codex-codex") { vscode.window.showInformationMessage(tE("훅 설치·신뢰·창 리로드가 끝난 상태라면, 현재 보이는 Codex 대화를 시작·재개할 때 구현 세션이 자동 고정됩니다. 목록 클릭이 실제 재개 이벤트를 만들지 않는 경우 첫 프롬프트가 보조 고정합니다. 검증 세션은 기본적으로 Claude 모드 연결을 공유하며, 원할 때만 아래에서 전용 검증 세션으로 교체하세요.","Once the hooks are installed, trusted, and the window reloaded, starting or resuming the visible Codex conversation automatically pins it as the implementer. If a list click does not produce a real resume event, the first prompt is the fallback. The verifier shares the Claude-mode link by default; choose a dedicated verifier below only when wanted.")); void (async()=>{await codexHomeReady;await maybeOfferCodexHookSetup(this.uri.fsPath);})(); }
          this.post(); vscode.commands.executeCommand("codexBridge.refresh");
          });
        }
        if (m?.type === "relink" && m.id) {
          if (!relinkVerifier(String(m.id))) { vscode.window.showErrorMessage(tE("검증 연결 저장에 실패했어요. 현재 구현 세션은 검증자로 선택할 수 없으며, 파일 잠금/권한도 확인하세요.","Failed to save the verifier link. The current implementer cannot also be the verifier; check file locks/permissions too.")); return; }
          triggerEnrichLinkRetry(dashboardWorkspace(), String(m.id));
          this.post();
          vscode.commands.executeCommand("codexBridge.refresh");
        }
        if (m?.type === "clearCodexCodexVerifier") {
          if (!clearCodexCodexVerifierOverride()) { vscode.window.showErrorMessage(tE("전용 검증 연결 해제에 실패했어요.","Failed to clear the dedicated verifier.")); return; }
          triggerEnrichLinkRetry(dashboardWorkspace(), "shared");
          this.post(); vscode.commands.executeCommand("codexBridge.refresh");
        }
        if (m?.type === "openReconGuide") openReconGuide(); // 정찰 구조 안내 — 대시보드와 별개의 정적 새탭(스크립트 없음)
        if (m?.type === "openMapModeGuide") openMapModeGuide(); // 의미 보강 모드 안내 — 비용·라우팅·실패 차이를 설명하는 정적 새탭
        if (m?.type === "openRulesFlowGuide") openRulesFlowGuide(); // [2026-10-18] 수칙 흐름 안내 — 누가·어디서·어떤 모델로 판단하나(정적 새탭·호출 없음)
        if (m?.type === "openScoutHealthReport") openScoutHealthReport(dashboardWorkspace()); // 건강 리포트 — 포화 대응 새탭(열 때 베이크·스크립트 없음)
        if (m?.type === "setScoutTarget" && typeof m.repo === "string") setScoutTargetFromUi(dashboardWorkspace(), m.repo, m.lang === "ko" || m.lang === "en" ? m.lang : undefined).then(() => this.post());
        if (m?.type === "setScoutArm" && (m.arm === "self" || m.arm === "deepseek" || m.arm === "codex")) setScoutArmFromUi(dashboardWorkspace(), m.arm, m.lang === "ko" || m.lang === "en" ? m.lang : undefined).then(() => this.post());
        if (m?.type === "reloadWindow") { void vscode.commands.executeCommand("workbench.action.reloadWindow"); return; } // 브릿지 판 어긋남 배너의 [창 다시 로드]
        if (m?.type === "setMapExcerpt") setMapExcerptFromUi(displayedProjectWs(m.ws), m.reset === true ? null : { files: m.files, charsPerFile: m.charsPerFile }, m.lang === "ko" || m.lang === "en" ? m.lang : undefined).then(() => this.post()); // 묶음 3 — 발췌 범위 옵션(저장 대상=웹뷰가 표시한 프로젝트(m.ws) · 검증은 setMapExcerptFromUi 의 저장 관문 · reset=권장 기본값 명시 저장)
        if (m?.type === "setMapMode" && typeof m.mode === "string") setMapModeFromUi(dashboardWorkspace(), m.mode, m.lang === "ko" || m.lang === "en" ? m.lang : undefined).then(() => this.post()); // P7 — 검증은 setMapModeFromUi의 MAP_MODES 화이트리스트
        if (m?.type === "runMapProbe") { const wsP = dashboardWorkspace(); runMapProbeFromUi(wsP, pendingTargetsFor(wsP)).then(() => this.post()); } // 버튼=선택 담당 중 미준비만 재점검(전부 준비면 전체=명시 재확인)·단일-flight는 함수 내부
        if (m?.type === "grantEnrichSelf") grantEnrichSelfFromUi(dashboardWorkspace()).then(() => this.post()); // P8 — self 자동 보강 동의(1클릭·모달 고지)
        if (m?.type === "retryEnrich") retryEnrichFromUi(dashboardWorkspace()).then(() => this.post()); // P8 — parked 재시도(open 복원+동일 진입점)
        // [경계 통일 2026-08-29] 승인 없이 바뀐 수칙 파일 — 창 하나에서 차이(추가/빠짐)를 보고 [이 변경을 승인] 또는 [승인 안 함 — 마지막 승인 목록으로 복구].
        // 확인 없이 지우는 버튼은 없다(사용자 지적). 복구=현재 파일 백업 후 승인본 사본 기록(브릿지 restoreEnvelopeApproved·fail-closed).
        if (m?.type === "envelopeDriftShow" && typeof m.repo === "string" && m.repo && (m.target === "core" || m.target === "archive")) {
          if (m.lang !== "en" && m.lang !== "ko") return;
          const enD = m.lang === "en"; const tgD: "core" | "archive" = m.target; const langD: Lang = m.lang;
          const wsD = dashboardWorkspace(); const tgtD = wsD ? scoutTargetFor(wsD).repo : null; if (!wsD || !tgtD) return;
          if (normWs(tgtD) !== normWs(m.repo)) { vscode.window.showWarningMessage(enD ? "The scout target changed — the card refreshes. Please open it again." : "정찰 대상이 바뀌었어요 — 카드가 갱신됩니다. 다시 열어 주세요."); this.post(); return; }
          let CLD: any = null; try { CLD = require(path.join(BRIDGE_DIR, "contract-lib.js")); } catch { CLD = null; }
          if (!CLD || typeof CLD.envelopeDriftView !== "function" || typeof CLD.restoreEnvelopeApproved !== "function") { vscode.window.showWarningMessage(enD ? "This runtime lacks the drift view — " + runtimeRepairHint(true) + "." : "이 설치본은 바뀐 내용 보기를 지원하지 않아요 — " + runtimeRepairHint(false) + " 후 다시 시도하세요."); return; }
          let dv: any = null; try { dv = CLD.envelopeDriftView(wsD, tgtD, tgD); } catch { dv = null; }
          if (!dv || !dv.ok) { vscode.window.showWarningMessage(enD ? "Cannot read the rules state." : "수칙 상태를 읽을 수 없어요."); this.post(); return; }
          if (!dv.drift) { vscode.window.showInformationMessage(enD ? "The rules file matches the approved copy now — nothing to decide." : "수칙 파일이 지금은 승인본과 같아요 — 정할 것이 없습니다."); this.post(); return; }
          const lines: string[] = [];
          if (!dv.currentReadable) lines.push(enD ? "⚠ the current file is unreadable (corrupt) — only restore is possible" : "⚠ 현재 파일을 읽을 수 없어요(손상) — 복구만 가능합니다");
          else if (dv.currentAbsent) lines.push(enD ? "⚠ the rules file is missing — only restore is possible" : "⚠ 수칙 파일이 없어요 — 복구만 가능합니다");
          if (dv.hasCopy) { lines.push(enD ? `Added ${dv.added.length} · Removed ${dv.removed.length}` : `추가된 줄 ${dv.added.length} · 빠진 줄 ${dv.removed.length}`); for (const a of dv.added) lines.push("+ " + String(a.text)); for (const r of dv.removed) lines.push("− " + String(r.text)); }
          else { lines.push(enD ? "No approved copy is stored (older approval) — showing the current file contents; restore is not available:" : "저장된 승인본 사본이 없어(이전 방식 승인) 현재 파일 내용을 보여드려요 — 복구는 불가, 승인만 가능:"); for (const x of dv.currentItems) lines.push("· " + String(x.text)); }
          const okA = enD ? "Approve this change" : "이 변경을 승인"; const okR = enD ? "Don't approve — restore last approved list" : "승인 안 함 — 마지막 승인 목록으로 복구";
          const btns: string[] = []; if (dv.currentReadable && !dv.currentAbsent) btns.push(okA); if (dv.hasCopy) btns.push(okR); // 부재=승인할 파일이 없음(3회차 보완: 실행 불가 버튼 비노출)
          if (!btns.length) { vscode.window.showWarningMessage(enD ? "Neither approve nor restore is possible — fix verify-envelope*.json by hand." : "승인도 복구도 할 수 없는 상태예요 — 수칙 파일을 손으로 고쳐 주세요.", { modal: true, detail: lines.join("\n") }); return; }
          const msgD = enD ? "Rules changed without approval — verification will not start until you decide." : "승인 없이 바뀐 수칙이에요 — 아래를 확인하고 정할 때까지 검증이 시작되지 않아요.";
          const shaD = String(dv.currentHash || "");
          vscode.window.showInformationMessage(msgD, { modal: true, detail: lines.join("\n") }, ...btns).then((sel) => {
            if (sel === okA) { this.stampEnvelopeCurrent(tgtD, tgD, langD, shaD); return; }
            if (sel !== okR) return;
            if (staleWriteBlocked(enD)) { this.post(); return; } // [⑦ 묶음 4(E) · 검증 1회차] 수칙서 파일 복구 쓰기 직전 옛 코드 대조
            const wsR = dashboardWorkspace(); const tgtR = wsR ? scoutTargetFor(wsR).repo : null;
            if (!wsR || !tgtR || normWs(tgtR) !== normWs(tgtD)) { vscode.window.showWarningMessage(enD ? "The target changed meanwhile — nothing restored." : "그 사이 정찰 대상이 바뀌어 복구하지 않았어요."); this.post(); return; }
            let r: any = null; try { r = CLD.restoreEnvelopeApproved(wsR, tgtR, tgD); } catch { r = null; }
            if (r && r.ok) vscode.window.showInformationMessage((enD ? "Restored the last approved list." : "마지막 승인 목록으로 복구했어요.") + (r.backup ? (enD ? ` A copy of the changed file was kept: ${r.backup}` : ` 바뀌었던 파일 사본: ${r.backup}`) : ""));
            else { const why: Record<string, [string, string]> = { "recover-needed": ["중단된 승인 전이가 남아 있어요 — 먼저 '전이 복구'", "an interrupted approval transition exists — recover it first"], "proposal-pending": ["승인 대기 중인 변경안이 있어요 — 먼저 처리", "a pending draft exists — handle it first"], "no-approved-copy": ["저장된 승인본 사본이 없어요", "no approved copy stored"], "stale-copy": ["저장된 사본이 현재 승인본과 달라요", "stored copy is stale"], "backup-failed": ["바뀐 파일 백업에 실패해 중단했어요(파괴 0)", "backup failed — aborted (nothing overwritten)"], "write-failed": ["파일 쓰기 실패", "write failed"], "verify-failed": ["복구 후 지문이 승인본과 달라요", "post-restore fingerprint mismatch"] }; const k = String((r && r.reason) || "unknown"); const p = why[k] || [k, k]; vscode.window.showWarningMessage((enD ? "Could not restore: " : "복구하지 못했어요: ") + (enD ? p[1] : p[0])); }
            this.post();
          });
          return;
        }
        if (m?.type === "envelopeShow" && typeof m.repo === "string" && m.repo) { // 수칙서 열람 전용 — 승인 후에도 세부내용 재확인·제외 요청 판단 창구(2026-07-22 사용자 지적)
          if (m.lang !== "en" && m.lang !== "ko") return;
          const enV = m.lang === "en";
          const wsV = dashboardWorkspace();
          const tgtV = wsV ? scoutTargetFor(wsV).repo : null;
          if (!tgtV) return;
          if (normWs(tgtV) !== normWs(m.repo)) { vscode.window.showWarningMessage(enV ? "The scout target changed — the card refreshes. Please open it again." : "정찰 대상이 바뀌었어요 — 카드가 갱신됩니다. 다시 열어 주세요."); this.post(); return; } // [주의] 수용: 열람도 대상 재대조(다른 프로젝트 수칙서 침묵 표시=제외 요청 판단 오염 차단 — 승인 핸들러와 동형)
          let evvV: any = null;
          try { const CL9: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); evvV = typeof CL9.readVerifyEnvelope === "function" ? CL9.readVerifyEnvelope(tgtV) : null; } catch { evvV = null; }
          if (!evvV || evvV.st !== "ok") { vscode.window.showWarningMessage(enV ? "Cannot read the rulebook file." : "수칙서 파일을 읽을 수 없어요."); return; }
          const msgV = enV
            ? "Verification envelope — current contents (read-only). This is the currently approved version: add/remove marks in the workbench are NOT reflected here until you build a revision draft and stamp it. To drop or reword an item, tell the implementer its id (e.g., oos-2); the file gets revised and re-proposed for approval."
            : "검증 경계(수칙서) — 현재 내용입니다(열람 전용). 이 창은 현행 승인본이라 작업대의 올림·빼기 표시는 아직 반영되지 않아요 — '개정판 초안 만들기' 후 도장까지 마쳐야 바뀝니다. 빼거나 고치고 싶은 항목이 생기면 번호(예: oos-2)를 구현모델에게 말씀해 주세요 — 파일을 고쳐 다시 승인 요청을 드립니다.";
          vscode.window.showInformationMessage(msgV, { modal: true, detail: envelopeDetailText(evvV, enV) });
          return;
        }
        if (m?.type === "envelopeApprove" && typeof m.repo === "string" && m.repo) { // 거버넌스 증분 1 — 수칙서 승인(지문 도장). 2차 정정: 렌더 언어 슬롯 결속(1차 blocker②)+항목 전문 모달(1차 blocker③)
          if (m.lang !== "en" && m.lang !== "ko") return; // 2차 [보완]: 무효 언어값=기록 없이 거부(ko 강제 금지 — 검증값 계약)
          const apLang: Lang = m.lang; // 카드가 렌더된 슬롯 — 도장도 이 슬롯 계약에(모달 사이 전역 언어 전환 경합 차단)
          if (staleWriteBlocked(apLang === "en")) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          const en9 = apLang === "en";
          const wsE = dashboardWorkspace();
          const tgtE = wsE ? scoutTargetFor(wsE).repo : null;
          if (!tgtE) return;
          if (normWs(tgtE) !== normWs(m.repo)) { vscode.window.showWarningMessage(en9 ? "The scout target changed — the card refreshes. Please confirm again." : "정찰 대상이 바뀌었어요 — 카드가 갱신됩니다. 다시 확인해 주세요."); this.post(); return; }
          let evv: any = null;
          try { const CL9: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); evv = typeof CL9.readVerifyEnvelope === "function" ? CL9.readVerifyEnvelope(tgtE) : null; } catch { evv = null; }
          if (!evv || evv.st !== "ok") { vscode.window.showWarningMessage(en9 ? "Cannot read the rulebook file — approval aborted." : "수칙서 파일을 읽을 수 없어 승인할 수 없어요."); this.post(); return; }
          if (evv.truncated === true) { // 2차 blocker①: 절삭 상태 승인 금지 — 모달에 '전부' 보이지 않는 내용의 원본 지문을 도장 찍는 경로 차단(안전 방향)
            vscode.window.showWarningMessage(en9 ? "Some rulebook items exceed the caps (12 per axis · 200 chars) and are cut off — approval is blocked because the modal cannot show the omitted content. Trim verify-envelope.json, then approve." : "수칙서 항목이 상한(축 12·항목 200자)을 넘어 일부가 잘립니다 — 잘려서 보이지 않는 내용까지 승인할 수는 없어요. verify-envelope.json을 상한 안으로 줄인 뒤 다시 승인해 주세요.");
            this.post(); return;
          }
          const shaAt = String(evv.sha1);
          // 1차 blocker③: 승인 대상은 '개수'가 아니라 '내용' — 전 항목을 ID와 함께 제시(공용 생성기 envelopeDetailText — 열람 모달과 동일 본문).
          const detail9 = envelopeDetailText(evv, en9);
          const okBtn = en9 ? "Reviewed — approve" : "내용을 확인했고 승인합니다";
          const msg9 = en9
            ? "Approve the verification envelope — the items below become the judging boundary for every verification (out-of-scope findings are submitted as notes, not stops). Edits to verify-envelope.json suspend it until re-approval.\n\nDisagree with some items? Do NOT approve — cancel and tell the implementer the item ids (e.g., oos-2) to drop or reword; the file gets revised and re-proposed. Approval is per-document (a stamp on the exact bytes), so there is no partial approval."
            : "검증 경계(수칙서) 승인 — 아래 내용이 앞으로 모든 검증의 판정 경계가 됩니다(범위 밖 지적은 중단 사유가 아니라 메모로 제출). verify-envelope.json을 고치면 재승인 전까지 적용이 멈춥니다.\n\n일부 항목에 동의하지 않으면 승인하지 마세요 — 취소한 뒤 빼거나 고칠 항목 번호(예: oos-2)를 구현모델에게 말씀해 주시면, 파일을 고쳐 다시 승인 요청을 드립니다. 승인은 문서 전체에 도장을 찍는 방식이라 부분 승인은 없습니다.";
          vscode.window.showInformationMessage(msg9, { modal: true, detail: detail9 }, okBtn).then((sel) => {
            if (sel !== okBtn) return;
            const wsNow = dashboardWorkspace();
            const tgtNow = wsNow ? scoutTargetFor(wsNow).repo : null; // 모달 사이 대상 재해석(B-3 전례)
            if (!tgtNow || normWs(tgtNow) !== normWs(tgtE)) { vscode.window.showWarningMessage(en9 ? "The target changed during approval — not approved." : "승인하는 사이 정찰 대상이 바뀌어 승인하지 않았습니다."); this.post(); return; }
            let ev2: any = null;
            try { const CL9: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); ev2 = typeof CL9.readVerifyEnvelope === "function" ? CL9.readVerifyEnvelope(tgtNow) : null; } catch { ev2 = null; }
            if (!ev2 || ev2.st !== "ok" || ev2.sha1 !== shaAt) { vscode.window.showWarningMessage(en9 ? "The rulebook changed while approving — not approved. Please review again." : "승인하는 사이 수칙서 파일이 바뀌어 승인하지 않았습니다 — 내용을 다시 확인해 주세요."); this.post(); return; }
            // [경위 v2 생산자 결속] 승인 사건과 도장을 '같은 잠금 구간'에서 선기록→도장(설계 V2-2 원자
            // 결속 — 잠금 밖 인터리빙으로 사건·도장이 갈라지는 창 제거). 선기록 실패=도장 진행 금지,
            // 도장 실패=사건 잔존(계약의 도장 지문 불일치=수확 미자격이 미완 표지). sourceRefs는 현재
            // 비어 후보 대기(자동 등재는 sourceRefs 결속 사건만 — 점진 보급 구조).
            if (staleWriteBlocked(en9)) { this.post(); return; } // [⑦ 묶음 4(E)] 확인 창 사이 설치가 바뀌었을 수 있음 — 도장 직전 다시 대조
            let bind9: any = null;
            // 도장=양 슬롯 기록(언어 공유 — 2026-08-22 실보고: 슬롯별 지문 분리로 en이 미승인 취급되던 비의도 분리 봉합)
            try { const MPV9: any = require(path.join(BRIDGE_DIR, "map-provenance.js")); bind9 = MPV9.recordApprovalWithStamp(tgtNow, { envelopeHash: shaAt, sourceRefs: [] }, () => { try { const CLS: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); if (typeof CLS.stampEnvelopeAllSlots !== "function") return false; const rS = CLS.stampEnvelopeAllSlots(wsE, tgtNow, shaAt); return !!(rS && rS.ok); } catch { return false; } }); } catch { bind9 = null; } // 도장=WAL 경유 양 슬롯 트랜잭션(부분 기록 영속 금지)·구세대 브릿지=거부 fail-closed(자동 동기화가 세대를 맞춘다)
            if (!bind9 || !bind9.recorded) { vscode.window.showWarningMessage(en9 ? "Failed to record the approval event — approval aborted (no stamp written)." : "승인 사건 기록에 실패해 승인을 중단했어요(도장 미기록 — 다시 시도해 주세요)."); this.post(); return; }
            if (bind9.stamped) vscode.window.showInformationMessage(en9 ? "Rulebook approved — applies from the next verification." : "수칙서 승인됨 — 다음 검증부터 적용됩니다.");
            else vscode.window.showWarningMessage(en9 ? "Failed to store the approval — please try again." : "승인 기록 저장에 실패했어요 — 잠시 후 다시 시도해 주세요.");
            this.post();
          });
          return;
        }
        // [2026-08-29 사용자 결정] 대시보드 직접 입력(넣기 입력칸·ruleAdd)은 제거 — 수칙은 대화에서 한 약속의 포착과 구현 담당의 마감 상신 두 경로로만 제안되고,
        // 사용자는 승인/안 올림/빼기만 한다(자동 적용 체계에 수동 입력칸이 섞이면 "왜 있는지" 설명이 없어 혼란 — 실보고). 브릿지 directRuleCandidate·user-direct kind는 과거 레코드 호환용으로만 남는다.
        // [RULE-SUPPLY-CORRECTION 묶음 1 · §2 D] 옛 규칙 칸·결정 기록 제안의 승인·안 올림 처리기(seatMark)는 없앴다 — 규칙 칸은 사용자가 직접 쓰고,
        // 결정 장부의 출처는 구현 담당 판단뿐이다. 남아 있는 옛 대기 제안은 승인 길이 없어 효력이 생길 수 없다(장부는 그대로 · D-d).
        // [RULE-SUPPLY 묶음 2-나-2 2단계] 분류하지 못한 사용자 말 — 다시 분류(대기열로·재시도 0 · 이 프로젝트 말만) / 버리기(분류 대상에서 제외). 정본=classify.heldWordAction.
        if (m?.type === "heldMark" && typeof m.id === "string" && /^[pc]-[0-9a-f]{16}$/.test(m.id) && (m.action === "requeue" || m.action === "dismiss") && typeof m.wsKey === "string" && m.wsKey) {
          const wsH = dashboardWorkspace(); if (!wsH) return;
          const enH = loadLangExt() === "en";
          try {
            const CLH: any = require(path.join(BRIDGE_DIR, "contract-lib.js"));
            const CFH: any = require(path.join(BRIDGE_DIR, "classify.js"));
            if (String(CLH.wsKeyFor(wsH)) !== m.wsKey) { vscode.window.showWarningMessage(enH ? "The active project changed while this card was open — the list refreshes." : "카드가 떠 있는 사이 활성 프로젝트가 바뀌었어요 — 목록이 갱신됩니다."); this.post(); return; }
            const rH: any = typeof CFH.heldWordAction === "function" ? CFH.heldWordAction(wsH, m.id, m.action) : { ok: false, reason: "runtime" };
            if (rH && rH.ok) vscode.window.showInformationMessage(m.action === "requeue" ? (enH ? "Back in the queue — it is looked at again at the next campaign close." : "다시 대기열에 넣었어요 — 다음 캠페인 마감 때 다시 살펴봐요.") : (enH ? "Removed from classification." : "분류 대상에서 뺐어요."));
            else vscode.window.showWarningMessage((enH ? "Not recorded: " : "기록하지 못했어요: ") + String((rH && rH.reason) || "unknown"));
          } catch { vscode.window.showWarningMessage(enH ? "Not recorded." : "기록하지 못했어요."); }
          this.post(); return;
        }
        if (m?.type === "candMark" && typeof m.id === "string" && /^[0-9a-f]{16}$/.test(m.id) && (m.status === "adopted" || m.status === "declined") && typeof m.gen === "string" && typeof m.wsKey === "string" && m.wsKey) { // §7 증분 3 — 후보 선택 '기록만'(작업 발동 금지·반영은 다음 대화 턴)
          const wsM = dashboardWorkspace(); if (!wsM) return;
          const enM = loadLangExt() === "en";
          if (staleWriteBlocked(enM)) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          try {
            const CLM: any = require(path.join(BRIDGE_DIR, "contract-lib.js"));
            // 재재검증 blocker(ab-1): 카드 원본 프로젝트의 내구 키와 클릭 시점 워크스페이스 재대조 — 멀티루트
            // 창에서 활성 프로젝트가 바뀐 사이 클릭하면(같은 수칙서 해시라 세대 검사는 통과) 타 장부 오귀속.
            if (typeof CLM.wsKeyFor !== "function" || String(CLM.wsKeyFor(wsM)) !== m.wsKey) { vscode.window.showWarningMessage(enM ? "The active project changed while this card was open — the list refreshes; please judge again." : "카드가 떠 있는 사이 활성 프로젝트가 바뀌었어요 — 목록이 갱신됩니다. 다시 판단해 주세요."); this.post(); return; }
            // [RULE-SUPPLY 묶음 1] 0세대(수칙서 파일·승인 지문 모두 없음)=GEN0 축으로 재대조 — 카드와 같은 산출(gen0 옵션)
            let g0M: any = null; try { g0M = typeof CLM.envelopeGenFor === "function" ? CLM.envelopeGenFor(wsM) : null; } catch { g0M = null; }
            const gen0M = !!(g0M && g0M.virtual && g0M.gen);
            // 후보 실존 재검사 — 지금 이 프로젝트·세대의 실후보 목록에 있는 id만 기록(유령 id·낡은 카드 차단)
            let liveM: any = null;
            try { const CBM: any = require(path.join(BRIDGE_DIR, "codex-bridge.js")); const optsM = typeof CBM.candidatesGenOptsFor === "function" ? CBM.candidatesGenOptsFor(wsM) : (gen0M ? { gen0: true } : undefined); const nowC = typeof CBM.computeEnvelopeCandidatesFor === "function" ? CBM.computeEnvelopeCandidatesFor(wsM, optsM) : null; liveM = nowC ? (nowC.live || []).find((c: any) => c.candidateId === m.id) || null : null; if (!liveM) { vscode.window.showWarningMessage(enM ? "That candidate is no longer current — the list refreshes." : "그 후보는 더 이상 유효하지 않아요 — 목록이 갱신됩니다."); this.post(); return; } } catch { this.post(); return; }
            const genM = gen0M ? String(g0M.gen) : ((CLM.loadContract(wsM) || {}).envelopeHash || null);
            // 재검증 blocker: 클릭 시점 재대조 — 후보를 산출한 세대(m.gen)와 지금 승인 세대가 다르면 기록 거부
            // (카드가 떠 있는 사이 재승인된 경우 구세대 판단의 신세대 오귀속 차단).
            if ((m.gen || null) !== (genM || null)) { vscode.window.showWarningMessage(enM ? "The rulebook was re-approved while this card was open — the candidate list refreshes; please judge again." : "카드가 떠 있는 사이 수칙서가 재승인됐어요 — 후보 목록이 갱신됩니다. 다시 판단해 주세요."); this.post(); return; }
            // [기억 권위 A-4·구현검증 1차 blocker④] 해소 blocker 후보의 '채택'은 기록이 아니라 병합 초안 생성
            // (draft 명령의 대시보드 표면 — 기존 '기록만' 계약의 의식적 개정. 효력은 여전히 승인 도장부터).
            if ((m.kind === "resolved-blocker" || m.kind === "user-constraint" || m.kind === "rule-manual" || m.kind === "user-direct" || m.kind === "curator") && m.status === "adopted" && typeof CLM.draftEnvelopeRevision === "function") { // [부품 C §3-3] draftable kinds 공통 — 채택=병합 초안 생성과 결속(재편 A: rule-manual 편입)
              const repoM = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(wsM, loadContract(wsM)) || {}).repo : null) || wsM;
              // [RULE-SUPPLY 묶음 1 §2-3] 0세대 채택 — 목적지: 정리 제안은 작업 종류가 정함(제외 칸 추가=항상 적용 칸·서고 추가=관련될 때),
              // 그 밖의 제안은 사용자가 고른 칸(m.dest — 기본·추천=관련될 때 · REJUDGE P5). 항상=첫 초안에 결속 / 관련될 때=빈 첫 수칙서부터
              // (후보 비결속 — 승인 뒤 같은 후보로 '관련될 때' 초안을 만들어 두 번째 승인 창을 띄운다 · 취소해도 후보는 대기 유지).
              // [RULE-SUPPLY 묶음 2-나-2] 사용자 약속 후보 중 지원 환경·범위 밖 칸(분류 실행이 고른 자리)=수칙서 본문에만 있는 칸 — 목적지는 본문(항상)으로 고정.
              // '관련될 때(서고)'로 보내면 0세대에선 빈 첫 수칙서만 승인되고 2단계가 거부되며, 승인 세대에선 초안 관문이 거부한다. 목적지는 승인 창에 그대로 보인다.
              // 목적지 계산의 정본=contract-lib.candidateSingleDest(순수 — 시험이 실행으로 고정). 옛 설치본(함수 없음)=종전 규칙.
              const axM = String((liveM && liveM.axis) || "");
              const opM = String((liveM && liveM.operation) || "");
              const destOf = (g0: boolean): string => typeof CLM.candidateSingleDest === "function" ? String(CLM.candidateSingleDest({ kind: m.kind, operation: opM, axis: axM, dest: m.dest, gen0: g0 }) || "")
                : (m.kind === "curator" ? (opM === "oos-add" ? "core" : opM === "add" ? "archive" : "") : (g0 && m.dest === "core" ? "core" : "archive"));
              if (gen0M) {
                const dest0: string = destOf(true);
                if (!dest0 || typeof CLM.draftEnvelopeInitial !== "function") { vscode.window.showWarningMessage(enM ? "This proposal cannot be applied before the first rulebook exists." : "이 제안은 첫 수칙서가 생기기 전에는 적용할 수 없어요."); this.post(); return; }
                let d0: any = null;
                try { d0 = dest0 === "core" ? CLM.draftEnvelopeInitial(wsM, repoM, { addCandidateIds: [m.id] }) : CLM.draftEnvelopeInitial(wsM, repoM, { allowEmpty: true }); } catch { d0 = null; }
                if (!d0 || !d0.ok) { vscode.window.showWarningMessage((enM ? "Draft failed: " : "초안 생성 실패: ") + ((d0 && d0.error) || "unknown")); this.post(); return; }
                const repoA0 = scoutTargetFor(wsM).repo;
                if (dest0 === "core") { this.runProposalApprove(repoA0, m.lang, true); return; }
                const idA0 = m.id, kindA0 = m.kind, langA0 = m.lang;
                this.runProposalApprove(repoA0, m.lang, true, {
                  stepNote: enM ? "Step 1 of 2 — the first rulebook is created empty. Right after, a second window adds the proposal you picked to the 'applied when relevant' list." : "1/2단계 — 첫 수칙서를 빈 상태로 먼저 만듭니다. 이어서 고르신 제안을 '관련될 때 적용' 목록에 올리는 두 번째 승인 창이 뜹니다.",
                  after: () => {
                    let g1: any = null; try { g1 = CLM.envelopeGenFor(wsM); } catch { g1 = null; }
                    if (!g1 || g1.virtual || !g1.gen) { this.post(); return; }
                    let d1: any = null;
                    try { d1 = kindA0 === "curator" ? CLM.draftCuratorCandidate(wsM, repoM, idA0, String(g1.gen)) : CLM.draftEnvelopeRevision(wsM, repoM, { addCandidateIds: [idA0], removeItems: [], approvedHash: String(g1.gen), target: "archive" }); } catch { d1 = null; }
                    if (d1 && d1.ok) { this.runProposalApprove(scoutTargetFor(wsM).repo, langA0, true); return; }
                    vscode.window.showWarningMessage((enM ? "The first rulebook was created, but drafting step 2 failed: " : "첫 수칙서는 만들어졌지만 2단계 초안을 만들지 못했어요: ") + ((d1 && d1.error) || "unknown") + (enM ? " — the proposal is still waiting in the list." : " — 제안은 목록에 그대로 남아 있어요."));
                    this.post();
                  },
                });
                return;
              }
              let dr: any = null;
              // [재편 B 1차 blocker①] 목적지=서고 명시(설계 §3-2) — 코어 전용 draftEnvelopeCandidate는 12칸
              // 상한·전량 주입 코어로 오유입하던 결함. 단건 올림도 revision 경로(target archive)로 통일.
              // [CURATION v3 §3 D] 정리 제안(curator)은 후보 행의 작업 종류(add·oos-add·remove)를 읽어 변환 — 다른 kind는 종전 서고 올림 경로 그대로.
              try { dr = m.kind === "curator" ? (typeof CLM.draftCuratorCandidate === "function" ? CLM.draftCuratorCandidate(wsM, repoM, m.id, genM) : { ok: false, error: enM ? "this runtime cannot convert curation proposals — " + runtimeRepairHint(true) : "이 설치본은 정리 제안을 변환할 수 없어요 — " + runtimeRepairHint(false) }) : CLM.draftEnvelopeRevision(wsM, repoM, { addCandidateIds: [m.id], removeItems: [], approvedHash: genM, target: destOf(false) === "core" ? "core" : "archive" }); } catch { dr = null; } // [묶음 2-나-2] 지원 환경·범위 밖 칸 후보=본문
              if (dr && dr.ok && m.approve === true) { this.runProposalApprove(scoutTargetFor(wsM).repo, m.lang, true); return; } // [재편 B §3-2] [승인] 1클릭 — 초안 생성 직후 같은 도장 모달로(취소=복원형 폐기)
              if (dr && dr.ok) vscode.window.showInformationMessage((enM ? "Merge draft created — review it via 'View details' and stamp to apply. Nothing changes until you stamp." : "병합 초안을 만들었어요 — '내용 보기'로 확인 후 도장을 찍어야 적용됩니다(그 전까지는 아무것도 바뀌지 않아요).") + (dr.parallelCopied ? (enM ? " Parallel axes were copied verbatim — please edit translations/examples before stamping." : " 병렬 축은 원문 그대로 복제됐어요 — 도장 전에 번역·예시를 다듬어 주세요.") : ""));
              else vscode.window.showWarningMessage((enM ? "Draft failed: " : "초안 생성 실패: ") + ((dr && dr.error) || "unknown"));
              this.post(); return;
            }
            const okM = typeof CLM.appendEnvelopeCandidates === "function" && CLM.appendEnvelopeCandidates(wsM, [{ candidateId: m.id, envelopeHash: genM, status: m.status, ...(m.status === "declined" ? { by: "user" } : {}), ts: new Date().toISOString(), note: "dashboard-record" }]); // [묶음 2-가] 안 올림=사용자 결정(세대 무관 거절 기억 재료)
            if (okM) vscode.window.showInformationMessage(enM ? "Recorded. Nothing runs from this click — tell the implementer in chat to apply it (a stamp is still required for effect)." : "기록했어요. 이 클릭으로 실행되는 것은 없습니다 — 반영은 대화에서 지시해 주세요(효력은 도장부터).");
            else vscode.window.showWarningMessage(enM ? "Record failed — please try again." : "기록에 실패했어요 — 다시 시도해 주세요.");
          } catch { vscode.window.showWarningMessage(enM ? "Record failed." : "기록에 실패했어요."); }
          this.post(); return;
        }
        // [RULE-SUPPLY 묶음 2-가 · 사용자 결정 2026-10-04] 한꺼번에/골라서 올리기·안 올림 — 고른 제안을 지금 실후보와 재대조한 뒤
        // 올리기=초안 1개(승인 1번 · 0세대 '관련될 때'는 빈 첫 수칙서 뒤 두 번째 승인) / 안 올림=사용자 거절 기록(by:user — 수칙서가 바뀌어도 기억).
        if (m?.type === "candBatch" && Array.isArray(m.ids) && (m.action === "adopt" || m.action === "decline") && typeof m.gen === "string" && typeof m.wsKey === "string" && m.wsKey) {
          const wsB = dashboardWorkspace(); if (!wsB) return;
          const enB = loadLangExt() === "en";
          if (staleWriteBlocked(enB)) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          try {
            const CLB: any = require(path.join(BRIDGE_DIR, "contract-lib.js"));
            const CBB: any = require(path.join(BRIDGE_DIR, "codex-bridge.js"));
            if (typeof CLB.wsKeyFor !== "function" || String(CLB.wsKeyFor(wsB)) !== m.wsKey) { vscode.window.showWarningMessage(enB ? "The active project changed while this card was open — the list refreshes; please choose again." : "카드가 떠 있는 사이 활성 프로젝트가 바뀌었어요 — 목록이 갱신됩니다. 다시 골라 주세요."); this.post(); return; }
            if (typeof CLB.candidateBatchPlan !== "function" || typeof CBB.computeEnvelopeCandidatesFor !== "function") { vscode.window.showWarningMessage(enB ? "This runtime cannot process batches — " + runtimeRepairHint(true) : "이 설치본은 한꺼번에 처리할 수 없어요 — " + runtimeRepairHint(false)); this.post(); return; }
            let g0B: any = null; try { g0B = typeof CLB.envelopeGenFor === "function" ? CLB.envelopeGenFor(wsB) : null; } catch { g0B = null; }
            const gen0B = !!(g0B && g0B.virtual && g0B.gen);
            const genB = gen0B ? String(g0B.gen) : ((CLB.loadContract(wsB) || {}).envelopeHash || null);
            if ((m.gen || null) !== (genB || null)) { vscode.window.showWarningMessage(enB ? "The rulebook was re-approved while this card was open — the list refreshes; please choose again." : "카드가 떠 있는 사이 수칙서가 재승인됐어요 — 목록이 갱신됩니다. 다시 골라 주세요."); this.post(); return; }
            const optsB = typeof CBB.candidatesGenOptsFor === "function" ? CBB.candidatesGenOptsFor(wsB) : (gen0B ? { gen0: true } : undefined);
            const nowB = optsB ? CBB.computeEnvelopeCandidatesFor(wsB, optsB) : CBB.computeEnvelopeCandidatesFor(wsB);
            if ((nowB.gen || null) !== (genB || null)) { vscode.window.showWarningMessage(enB ? "The proposal list is out of date — it refreshes; please choose again." : "제안 목록이 낡았어요 — 갱신됩니다. 다시 골라 주세요."); this.post(); return; }
            const idsB: string[] = [...new Set((m.ids as unknown[]).filter((x): x is string => typeof x === "string" && /^[0-9a-f]{16}$/.test(x)))];
            if (!idsB.length) { this.post(); return; }
            const latB: Map<string, any> = CLB.readEnvelopeCandidates(wsB).latest; // 장부 1회 판독(제안이 제한 없이 쌓이므로 후보마다 재판독 금지)
            const liveB: any[] = (nowB.live || []).filter((c: any) => { const st9 = ((latB.get(c.candidateId + "@" + String(genB || "")) || {}) as any).status; return !st9 || st9 === "proposed"; });
            if (m.action === "decline") {
              const liveIds = new Set(liveB.map((c: any) => c.candidateId));
              const okIds = idsB.filter((id) => liveIds.has(id));
              const tsB = new Date().toISOString();
              const okW = okIds.length && CLB.appendEnvelopeCandidates(wsB, okIds.map((id) => ({ candidateId: id, envelopeHash: genB, status: "declined", by: "user", note: "dashboard-batch", ts: tsB })));
              if (okW) vscode.window.showInformationMessage((enB ? `Declined ${okIds.length} proposal(s) — they won't come back even if the rulebook changes.` : `${okIds.length}건을 안 올림으로 기록했어요 — 수칙서가 바뀌어도 다시 올라오지 않아요.`) + (idsB.length > okIds.length ? (enB ? ` (${idsB.length - okIds.length} no longer current — skipped)` : ` (${idsB.length - okIds.length}건은 이미 처리돼 건너뜀)`) : ""));
              else vscode.window.showWarningMessage(enB ? "Nothing was recorded (no current proposal selected or write failed)." : "기록하지 못했어요(지금 유효한 제안이 없거나 기록 실패).");
              this.post(); return;
            }
            const plan: any = CLB.candidateBatchPlan({ live: liveB.map((c: any) => ({ candidateId: c.candidateId, kind: c.kind, operation: c.operation, axis: c.axis })), ids: idsB, gen0: gen0B, dest: m.dest }); // [묶음 2-나-2] 칸(axis) 동봉 — 지원 환경·범위 밖 칸 제안은 본문 묶음에만
            const exN = (plan.excluded || []).length;
            const exAx = (plan.excluded || []).filter((x: any) => x && x.why === "axis-core-only").length;
            const exNote = exN ? (enB ? `${exN} selected proposal(s) were left out — curation proposals that go to a different place or remove a rule need their own approval; ones no longer current are skipped.` : `고른 것 중 ${exN}건은 이번 묶음에서 빠졌어요 — 다른 칸으로 가거나 수칙을 빼는 정리 제안은 따로 승인하고, 이미 처리된 것은 건너뜁니다.`) + (exAx ? (enB ? ` ${exAx} of them belong to the 'supported environment'/'out of scope' sections, which exist only in the main rulebook — approve those one by one (main rulebook).` : ` 그중 ${exAx}건은 '지원 환경·범위 밖' 칸 제안이라 수칙서 본문에만 들어가요 — 하나씩 [승인]해 주세요.`) : "") : "";
            if (plan.mode === "none") { vscode.window.showWarningMessage((enB ? "Nothing to approve in this selection. " : "이번 선택에는 올릴 제안이 없어요. ") + exNote); this.post(); return; }
            const repoB = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(wsB, loadContract(wsB)) || {}).repo : null) || wsB;
            const tgtB = scoutTargetFor(wsB).repo;
            const takeN = plan.take.length;
            const headNote = (enB ? `Approving ${takeN} proposal(s) together (one approval).` : `제안 ${takeN}건을 한꺼번에 올립니다(승인 1번).`) + (exNote ? " " + exNote : "");
            let dB: any = null;
            if (plan.mode === "archive") { try { dB = CLB.draftEnvelopeRevision(wsB, repoB, { addCandidateIds: plan.take, removeItems: [], approvedHash: genB, target: "archive" }); } catch { dB = null; } }
            else if (plan.mode === "core-initial") { try { dB = CLB.draftEnvelopeInitial(wsB, repoB, { addCandidateIds: plan.take }); } catch { dB = null; } }
            else { try { dB = CLB.draftEnvelopeInitial(wsB, repoB, { allowEmpty: true }); } catch { dB = null; } }
            if (!dB || !dB.ok) { vscode.window.showWarningMessage((enB ? "Draft failed: " : "초안 생성 실패: ") + ((dB && dB.error) || "unknown")); this.post(); return; }
            if (plan.mode !== "empty-then-archive") { this.runProposalApprove(tgtB, m.lang, true, { stepNote: headNote + (dB.skippedDup ? (enB ? ` ${dB.skippedDup} already-registered duplicate(s) were auto-excluded.` : ` 이미 등재된 문안과 겹친 ${dB.skippedDup}건은 자동 제외했어요.`) : "") }); return; }
            const takeB = plan.take.slice(), langB = m.lang;
            this.runProposalApprove(tgtB, m.lang, true, {
              stepNote: headNote + " " + (enB ? "Step 1 of 2 — the first rulebook is created empty; right after, a second window adds the selected proposals to 'applied when relevant'." : "1/2단계 — 첫 수칙서를 빈 상태로 먼저 만들고, 이어서 고른 제안을 '관련될 때 적용' 목록에 올리는 두 번째 승인 창이 뜹니다."),
              after: () => {
                let g1: any = null; try { g1 = CLB.envelopeGenFor(wsB); } catch { g1 = null; }
                if (!g1 || g1.virtual || !g1.gen) { this.post(); return; }
                let d1: any = null; try { d1 = CLB.draftEnvelopeRevision(wsB, repoB, { addCandidateIds: takeB, removeItems: [], approvedHash: String(g1.gen), target: "archive" }); } catch { d1 = null; }
                if (d1 && d1.ok) { this.runProposalApprove(scoutTargetFor(wsB).repo, langB, true); return; }
                vscode.window.showWarningMessage((enB ? "The first rulebook was created, but drafting step 2 failed: " : "첫 수칙서는 만들어졌지만 2단계 초안을 만들지 못했어요: ") + ((d1 && d1.error) || "unknown") + (enB ? " — the proposals are still waiting in the list." : " — 제안은 목록에 그대로 남아 있어요."));
                this.post();
              },
            });
          } catch { vscode.window.showWarningMessage(enB ? "Batch processing failed." : "한꺼번에 처리하지 못했어요."); this.post(); }
          return;
        }
        // [처리 장치 2026-08-21] 보관함 행 처리(기록만 — 장부 상태 변경·작업 발동 없음). wsKey 재대조=오귀속 차단(candMark 계보).
        if (m?.type === "backlogMark" && typeof m.id === "string" && /^[0-9a-f]{16}$/.test(m.id) && (m.status === "done" || m.status === "dismissed") && typeof m.wsKey === "string" && m.wsKey) {
          const wsB = dashboardWorkspace(); if (!wsB) return;
          const enB = loadLangExt() === "en";
          try {
            const libB: any = bridgeLib();
            if (!libB || typeof libB.wsKeyFor !== "function" || String(libB.wsKeyFor(wsB)) !== m.wsKey) { vscode.window.showWarningMessage(enB ? "The active project changed while this list was open — it refreshes; please try again." : "목록이 떠 있는 사이 활성 프로젝트가 바뀌었어요 — 목록이 갱신됩니다. 다시 시도해 주세요."); this.post(); return; }
            const rB = typeof libB.backlogSetStatus === "function" ? libB.backlogSetStatus(wsB, m.id, m.status) : { ok: false, error: "old-runtime" };
            if (rB && rB.ok) vscode.window.showInformationMessage(m.status === "done" ? (enB ? "Closed as resolved — history preserved." : "해결됨으로 닫았어요 — 기록은 보존됩니다.") : (enB ? "Dismissed — history preserved." : "안 하기로 종결했어요 — 기록은 보존됩니다."));
            else vscode.window.showWarningMessage((enB ? "Update failed: " : "처리에 실패했어요: ") + String((rB && rB.error) || "unknown"));
          } catch { vscode.window.showWarningMessage(enB ? "Update failed." : "처리에 실패했어요."); }
          this.post(); return;
        }
        // [경위 v2 2차] 자동 등재 거부(tombstone — 비모달·기록만): repoKey 스냅샷 결속으로 클릭 사이
        // 정찰 대상 전환 시 타 파티션 오귀속 차단(B-3 전례). scope=event(이 기록만)/subject(이 자리 전체).
        if (m?.type === "provReject" && typeof m.subjectKey === "string" && /^[0-9a-f]{40}$/.test(m.subjectKey)
          && (m.scope === "event" || m.scope === "subject") && typeof m.repoKey === "string" && m.repoKey) {
          const wsPv = dashboardWorkspace(); if (!wsPv) return;
          const enPv = loadLangExt() === "en";
          try {
            const MPVh: any = require(path.join(BRIDGE_DIR, "map-provenance.js"));
            const repoH = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(wsPv, loadContract(wsPv)) || {}).repo : null) || wsPv;
            if (String(MPVh.repoKeyFor(repoH)) !== m.repoKey) { vscode.window.showWarningMessage(enPv ? "The scout target changed while this list was open — it refreshes; please try again." : "목록이 떠 있는 사이 정찰 대상이 바뀌었어요 — 목록이 갱신됩니다. 다시 시도해 주세요."); this.post(); return; }
            const rTb = MPVh.appendTombstone(repoH, { subjectKey: m.subjectKey, scope: m.scope,
              ...(m.scope === "event" ? { eventRef: String(m.eventRef || "") } : {}), ...(Number.isInteger(m.gen) ? { gen: m.gen } : {}) });
            if (rTb && rTb.ok) vscode.window.showInformationMessage(enPv ? "Hidden. Nothing else runs — use 'Show again' below to undo." : "숨겼어요. 이 클릭으로 실행되는 다른 일은 없고, 아래 '다시 보이기'로 되돌릴 수 있어요.");
            else vscode.window.showWarningMessage((enPv ? "Hide failed: " : "숨기기에 실패했어요: ") + ((rTb && rTb.reason) || "unknown"));
          } catch { vscode.window.showWarningMessage(enPv ? "Hide failed." : "숨기기에 실패했어요."); }
          this.post(); return;
        }
        if (m?.type === "provRetract" && typeof m.tombstoneId === "string" && /^[0-9a-f-]{36}$/.test(m.tombstoneId)
          && typeof m.repoKey === "string" && m.repoKey) { // [경위 v2 2차] 거부 철회(다시 보이기) — 실존 tombstoneId 결속
          const wsPr = dashboardWorkspace(); if (!wsPr) return;
          const enPr = loadLangExt() === "en";
          try {
            const MPVr: any = require(path.join(BRIDGE_DIR, "map-provenance.js"));
            const repoR = (((bridgeLib() as any) || {}).resolveScoutRepo ? ((bridgeLib() as any).resolveScoutRepo(wsPr, loadContract(wsPr)) || {}).repo : null) || wsPr;
            if (String(MPVr.repoKeyFor(repoR)) !== m.repoKey) { vscode.window.showWarningMessage(enPr ? "The scout target changed while this list was open — it refreshes; please try again." : "목록이 떠 있는 사이 정찰 대상이 바뀌었어요 — 목록이 갱신됩니다. 다시 시도해 주세요."); this.post(); return; }
            const rRt = MPVr.retractTombstone(repoR, m.tombstoneId);
            if (rRt && rRt.ok) vscode.window.showInformationMessage(enPr ? "It will show again." : "다시 보이게 했어요.");
            else vscode.window.showWarningMessage((enPr ? "Undo failed: " : "되돌리기에 실패했어요: ") + ((rRt && rRt.reason) || "unknown"));
          } catch { vscode.window.showWarningMessage(enPr ? "Undo failed." : "되돌리기에 실패했어요."); }
          this.post(); return;
        }
        // [개정 작업대 2026-08-22] 개정판 초안 생성(올림 N+빼기 M → 도장 1번) — strict 인자·gen/wsKey 재대조.
        if (m?.type === "envelopeRevise" && Array.isArray(m.adds) && Array.isArray(m.removes) && typeof m.gen === "string" && m.gen && typeof m.wsKey === "string" && m.wsKey) {
          const wsR9 = dashboardWorkspace(); if (!wsR9) return;
          const enR9 = loadLangExt() === "en";
          if (staleWriteBlocked(enR9)) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          try {
            const CLR: any = require(path.join(BRIDGE_DIR, "contract-lib.js"));
            if (typeof CLR.wsKeyFor !== "function" || String(CLR.wsKeyFor(wsR9)) !== m.wsKey) { vscode.window.showWarningMessage(enR9 ? "The active project changed — the card refreshes; please mark again." : "화면이 떠 있는 사이 활성 프로젝트가 바뀌었어요 — 카드가 갱신됩니다. 다시 표시해 주세요."); this.post(); return; }
            const genNow9 = (CLR.loadContract(wsR9) || {}).envelopeHash || null;
            if ((m.gen || null) !== (genNow9 || null)) { vscode.window.showWarningMessage(enR9 ? "The rulebook was re-approved while marking — selections reset; please mark again." : "표시하는 사이 수칙서가 재승인됐어요 — 선택이 초기화됩니다. 다시 표시해 주세요."); this.post(); return; }
            // [4d 실보고 봉합] 코어 시절 잔재 .slice(0,12)가 13건 이상 올림을 자르고는 '형식 오류'로 위장하던
            // 버그 제거 — 형식 검사는 진짜 형식만, 개수는 서고 상한(96)으로 정직한 문구.
            const adds9 = m.adds.filter((x: any) => typeof x === "string" && /^[0-9a-f]{16}$/.test(x));
            const rem9 = m.removes.filter((r: any) => r && typeof r.axis === "string" && ["supportedEnv", "alwaysBlocker", "outOfScope"].includes(r.axis) && Number.isInteger(r.index) && r.index >= 0).map((r: any) => ({ axis: r.axis, index: r.index, ...(typeof r.itemFp === "string" && /^[0-9a-f]{40}$/.test(r.itemFp) ? { itemFp: r.itemFp } : {}) })); // [재편 B §3-2] 행 지문 동봉 — 빌더가 잠금 안에서 대조(TOCTOU)
            if (adds9.length !== m.adds.length || rem9.length !== m.removes.length) { vscode.window.showWarningMessage(enR9 ? "Invalid selection — the card refreshes." : "선택 형식이 올바르지 않아요 — 카드가 갱신됩니다."); this.post(); return; }
            if (!adds9.length && !rem9.length) { vscode.window.showWarningMessage(enR9 ? "Nothing is marked — mark candidates or removals first." : "표시된 항목이 없어요 — 올림 또는 빼기를 먼저 표시해 주세요."); this.post(); return; }
            if (adds9.length > 96) { vscode.window.showWarningMessage(enR9 ? `Up to 96 items per draft (archive capacity) — ${adds9.length} marked. Unmark some and retry.` : `한 초안에 최대 96건(서고 총 용량)까지 올릴 수 있어요 — 지금 ${adds9.length}건이 표시돼 있습니다. 일부를 해제하고 다시 시도해 주세요.`); this.post(); return; }
            const repoR9 = scoutTargetFor(wsR9).repo;
            // [4d 실보고 봉합] 목적지=자동(사용자 선택 제거): 올림=서고(보관·작업마다 자동 선별)·빼기=현행
            // 수칙서(코어). 두 목적지가 한 초안(도장 1번)에 못 실리므로 혼합 표시는 순서 안내로 갈라 처리.
            if (adds9.length && rem9.length) { vscode.window.showWarningMessage(enR9 ? "Adds go to the archive and removals to the core rulebook — they need separate stamps. Build the adds draft first (removal marks stay), then the removal draft." : "올림(서고행)과 빼기(현행 수칙서)는 도장이 따로 필요해요. 먼저 한 쪽만 담아 주세요 — 올림 초안을 먼저 만들고(빼기 표시는 남아 있어요), 이어서 빼기 초안을 만들면 됩니다."); this.post(); return; }
            const dest9 = adds9.length ? (m.dest === "core" ? "core" : "archive") : (m.dest === "archive" ? "archive" : "core"); // 올림=서고 자동(구 런타임 폴백만 core)·빼기=행 소속 자동 분기(재편 B — 서고 빼기 문 신설)
            let rv9: any = null;
            try { rv9 = typeof CLR.draftEnvelopeRevision === "function" ? CLR.draftEnvelopeRevision(wsR9, repoR9, { addCandidateIds: adds9, removeItems: rem9, approvedHash: m.gen, target: dest9, ...(typeof m.expectedTargetHash === "string" && m.expectedTargetHash ? { expectedTargetHash: m.expectedTargetHash } : {}) }) : { ok: false, error: "old-runtime(" + runtimeRepairHint(false) + ")" }; } catch { rv9 = { ok: false, error: "exception" }; }
            if (rv9 && rv9.ok && m.approve === true) { this.runProposalApprove(repoR9, m.lang, true); return; } // [재편 B §3-2] [빼기] 1클릭 — 초안 생성 직후 같은 도장 모달로(취소=복원형 폐기)
            if (rv9 && rv9.ok) vscode.window.showInformationMessage((enR9 ? `Revision draft created (${rv9.target === "archive" ? "→ archive" : "→ core"} · add ${rv9.adds} · remove ${rv9.removes}). Existing items stay as-is. Next: press 'Review & approve draft' on the rulebook card — you'll see the change summary, then one stamp applies it.` : `개정판 초안을 만들었어요(${rv9.target === "archive" ? "→서고" : "→코어"} · 올림 ${rv9.adds}·빼기 ${rv9.removes}). 기존 항목은 그대로예요. 다음 할 일: 수칙서 카드의 '초안 확인·승인'을 누르면 바뀌는 것 요약이 보이고, 도장 1번으로 적용됩니다.`) + (rv9.skippedDup ? (enR9 ? ` ${rv9.skippedDup} duplicate(s) of already-registered items were auto-excluded (marked as already registered).` : ` 이미 등재된 문안과 겹친 ${rv9.skippedDup}건은 자동 제외했어요(후보 목록에서도 정리됨).`) : "") + (rv9.parallelCopied ? (enR9 ? " Parallel axes copied verbatim — edit translations before stamping." : " 병렬 축은 원문 그대로 복제됐어요 — 도장 전에 번역·예시를 다듬어 주세요.") : "")); // [4e] 중복 자동 제외 정직 보고
            else vscode.window.showWarningMessage((enR9 ? "Draft failed: " : "개정판 생성 실패: ") + String((rv9 && rv9.error) || "unknown"));
          } catch { vscode.window.showWarningMessage(enR9 ? "Draft failed." : "개정판 생성에 실패했어요."); }
          this.post(); return;
        }
        if (m?.type === "proposalDiscard" && typeof m.repo === "string" && m.repo) { // 초안 폐기(2026-08-21 실보고) — 수칙서 무변·채택 후보 복원
          const wsD = dashboardWorkspace(); if (!wsD) return;
          const enD = loadLangExt() === "en";
          if (staleWriteBlocked(enD)) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          const tgtD = scoutTargetFor(wsD).repo;
          if (normWs(tgtD) !== normWs(m.repo)) { vscode.window.showWarningMessage(enD ? "The target changed — the card refreshes." : "정찰 대상이 바뀌었어요 — 카드가 갱신됩니다."); this.post(); return; }
          // [1차 blocker②] 클릭 시점 초안 지문 포착 — 모달이 떠 있는 사이 초안이 바뀌면 무접촉(오폐기 차단)
          let hashD = "";
          try { const CLD0: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); const prD0 = typeof CLD0.readEnvelopeProposal === "function" ? CLD0.readEnvelopeProposal(wsD, tgtD) : null; if (prD0 && prD0.st === "ok") hashD = String(prD0.draftId || prD0.newHash || ""); } catch { hashD = ""; } // [2차 blocker①] 신원 토큰
          if (!hashD) { vscode.window.showWarningMessage(enD ? "Cannot read the draft — the card refreshes." : "초안을 읽을 수 없어요 — 카드가 갱신됩니다."); this.post(); return; }
          const okD = enD ? "Discard draft" : "초안 폐기";
          vscode.window.showInformationMessage(
            enD ? "Discard this revision draft? The active rulebook was never touched and stays as-is. The adopted candidate returns to 'awaiting your call' so you can judge it again later." : "이 개정 초안을 폐기할까요? 적용 중인 수칙서는 애초에 건드린 적이 없어 그대로입니다. 채택했던 후보는 '판단 대기'로 되돌아가 나중에 다시 판단할 수 있어요.",
            { modal: true }, okD).then((sel) => {
            if (sel !== okD) return;
            if (staleWriteBlocked(enD)) { this.post(); return; } // [⑦ 묶음 4(E) · 검증 1회차] 확인 창 사이 설치가 바뀌었을 수 있음 — 초안은 그대로
            let rD: any = null;
            try { const CLD: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); rD = typeof CLD.discardEnvelopeProposalRestoring === "function" ? CLD.discardEnvelopeProposalRestoring(wsD, hashD) : { ok: false, restored: false, reason: "old-runtime" }; } catch { rD = { ok: false, restored: false }; }
            if (rD && rD.ok) vscode.window.showInformationMessage((enD ? "Draft discarded — rulebook unchanged." : "초안을 폐기했어요 — 수칙서는 그대로입니다.") + (rD.restored ? (enD ? " The candidate is back to awaiting your call." : " 후보는 판단 대기로 복원됐어요.") : ""));
            else if (rD && rD.reason === "draft-changed") vscode.window.showWarningMessage(enD ? "The draft changed while this dialog was open — nothing was discarded. The card refreshes." : "확인하는 사이 초안이 바뀌어 아무것도 폐기하지 않았어요 — 카드가 갱신됩니다.");
            else vscode.window.showWarningMessage(enD ? "Discard failed — please try again." : "폐기에 실패했어요 — 다시 시도해 주세요.");
            this.post();
          });
          return;
        }
        if (m?.type === "proposalShow" && typeof m.repo === "string" && m.repo) { // §7 증분 2 — 초안 열람(승인 아님)
          const wsP = dashboardWorkspace(); if (!wsP) return;
          const enP = (m.lang === "en");
          let prP: any = null, CLP9: any = null;
          try { CLP9 = require(path.join(BRIDGE_DIR, "contract-lib.js")); prP = typeof CLP9.readEnvelopeProposal === "function" ? CLP9.readEnvelopeProposal(wsP, m.repo) : null; } catch { prP = null; }
          if (!prP || prP.st !== "ok") { vscode.window.showWarningMessage(enP ? "Cannot read the draft." : "초안을 읽을 수 없어요."); this.post(); return; }
          vscode.window.showInformationMessage(enP ? "Rulebook revision draft (view only — the active rulebook is unchanged)" : "수칙서 개정 초안(열람 전용 — 지금 적용 중인 수칙서는 그대로예요)", { modal: true, detail: draftSummaryDetail(CLP9, m.repo, prP, enP) }, enP ? "Close" : "닫기"); // [기억 권위 A-4] note 경고 동반 · 절단 금지 · [4c UX] 요약 선행(유지/올림/빼기)
          return;
        }
        if (m?.type === "proposalRecover") { // §7 증분 2 — 중단 전이 복구(승인 순간의 내용으로 수렴 — 새 도장 아님)
          const wsR = dashboardWorkspace(); if (!wsR) return;
          const enR = loadLangExt() === "en";
          if (staleWriteBlocked(enR)) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          let rr: any = null;
          try { const CL9: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); rr = typeof CL9.recoverEnvelopeTransition === "function" ? CL9.recoverEnvelopeTransition(wsR) : null; } catch { rr = null; }
          if (rr && rr.st === "recovered") vscode.window.showInformationMessage(enR ? "Transition completed with the stamped content." : "중단됐던 승인 전이를 도장 시점 내용으로 마무리했어요.");
          else if (rr && rr.st === "none") vscode.window.showInformationMessage(enR ? "No interrupted transition." : "중단된 전이가 없습니다.");
          else vscode.window.showWarningMessage((enR ? "Recovery failed: " : "복구 실패: ") + ((rr && (rr.reason || rr.st)) || "unknown") + (enR ? " (the WAL is preserved — old & new full texts inside)" : " (기록 보존 — 구·신 전문이 안에 있어 유실 없음)"));
          this.post(); return;
        }
        if (m?.type === "proposalApprove" && typeof m.repo === "string" && m.repo) { this.runProposalApprove(m.repo, m.lang, false); return; } // §7 증분 2 — 본문은 runProposalApprove(재편 B: 1클릭 체인과 공유)
        if (m?.type === "cutoverConfirm" && typeof m.n === "number" && Number.isInteger(m.n) && m.n > 0 && typeof m.repo === "string" && m.repo) { // C-7 원클릭 전환(미이관 N>0 — informed 동의는 이 모달이 담당)
          const wsC7 = dashboardWorkspace();
          const targetC7 = wsC7 ? scoutTargetFor(wsC7).repo : null;
          if (!targetC7) return;
          if (normWs(targetC7) !== normWs(m.repo)) { // 2차 blocker④: 카드 표시 시점의 대상과 현재 재해석이 다르면 기록 0(B-3 대상 스냅샷 결속 전례)
            vscode.window.showWarningMessage(tE("정찰 대상이 바뀌었어요 — 카드가 갱신됩니다. 다시 확인해 주세요.", "The scout target changed — the card refreshes. Please confirm again."));
            this.post(); return;
          }
          vscode.window.showWarningMessage(
            tE(`Project MAP으로 권위를 전환합니다.\n\n· 옛 확정 교범의 ${m.n}건은 새 화면(v2 뷰)에 나타나지 않게 됩니다(증거층에는 보존).\n· 이 저장소를 여는 모든 VS Code 창을 닫거나 리로드했고, 옛 방식 명령이 실행 중이지 않으며, 전환 완료까지 새로 시작하지 않겠다는 확인이 필요합니다.\n\n전환 후 옛 문서는 동결되고 신규 승인은 Project MAP 경로로만 들어갑니다.`,
               `Switching authority to Project MAP.\n\n· ${m.n} old-ledger row(s) will not appear in the v2 view (kept in the evidence layer).\n· Confirm that every VS Code window opening this repository is closed/reloaded, no old-generation commands are running, and none will be started until cutover completes.\n\nAfter cutover the old document is frozen and new approvals go through Project MAP only.`),
            { modal: true },
            tE("확인했고 전환 진행", "Confirmed — proceed"),
          ).then((btn) => {
            if (!btn) return;
            const targetNow = dashboardWorkspace() ? scoutTargetFor(dashboardWorkspace() as string).repo : null; // 3차 blocker④: callback 시점 재해석(B-3 전례 — 모달 열린 동안 대상 변경=기록 0)
            if (!targetNow || normWs(targetNow) !== normWs(targetC7)) {
              vscode.window.showWarningMessage(tE("정찰 대상이 바뀌었어요 — 전환하지 않았습니다. 카드가 갱신됩니다.", "The scout target changed — nothing was switched. The card refreshes."));
              this.post(); return;
            }
            try {
              const CO = require(path.join(BRIDGE_DIR, "map-cutover.js"));
              const code = CO.runCutover(targetC7, { confirmWindowsReloaded: true, confirmUnmigrated: m.n, auto: false });
              if (code === 0) vscode.window.showInformationMessage(tE("전환 완료 — 모든 VS Code 창을 리로드하세요.", "Cutover complete — reload every VS Code window."));
              else vscode.window.showErrorMessage(tE("전환이 진행되지 않았어요(조건 변동 가능 — 카드가 갱신됩니다). 코드 " + code, "Cutover did not proceed (conditions may have changed — the card refreshes). Code " + code));
            } catch (e: any) { vscode.window.showErrorMessage(tE("전환 실행 실패: ", "Cutover run failed: ") + String(e?.message || e)); }
            this.post();
          });
        }
        if (m?.type === "hideSession" && m.id) {
          const id = String(m.id);
          const ws = dashboardWorkspace();
          const wl = ws ? workspaceLink(loadLinks(), ws) : null;
          const linked = !!ws && (wl?.codexSession === id || wl?.codexCodexSession === id || wl?.implementerSession === id);
          const warn = linked ? tE("이 세션은 지금 이 프로젝트에 연결돼 있습니다. 숨기면 이 프로젝트의 연결만 해제됩니다(다른 프로젝트 연결은 유지).\n\n","This session is linked to this project. Hiding it only unlinks it here (links in other projects are kept).\n\n") : "";
          vscode.window
            .showWarningMessage(warn + tE(`이 Codex 세션을 목록에서 숨길까요?\n`,`Hide this Codex session from the list?\n`) + `(${id.slice(0, 8)}…` + tE(` · 원본 파일은 지우지 않으며 '숨긴 세션 보기'에서 복원 가능)`,` · file is kept; restorable under hidden sessions)`), { modal: true }, tE("숨기기","Hide"))
            .then((pick) => {
              if (pick !== tE("숨기기","Hide")) return;
              if (linked && ws && !unlinkSession(id, ws)) { vscode.window.showErrorMessage(tE("연결 해제 저장에 실패했어요(파일 잠김/권한?). 숨김을 보류합니다.","Failed to save the unlink (file locked/permission?). Hide postponed.")); return; }
              setSessionHidden(id, true);
              this.post();
              vscode.commands.executeCommand("codexBridge.refresh");
            });
        }
        if (m?.type === "restoreSession" && m.id) {
          setSessionHidden(String(m.id), false);
          this.post();
        }
        if (m?.type === "purgeSession" && m.id) {
          const id = String(m.id);
          const others = workspacesLinking(id); // 이 세션을 연결한 모든 프로젝트(파일은 전역 자원)
          const warn = others.length > 1
            ? tE(`이 세션은 ${others.length}개 프로젝트에서 연결해 쓰고 있어요. 삭제하면 그 프로젝트들에서도 사라집니다.\n\n`,`This session is linked in ${others.length} projects. Deleting removes it from those too.\n\n`)
            : others.length === 1
              ? tE("이 세션은 한 프로젝트에 연결돼 있어요. 삭제하면 그 연결도 해제됩니다.\n\n","This session is linked in one project. Deleting also unlinks it.\n\n")
              : "";
          vscode.window
            .showWarningMessage(warn + tE(`이 Codex 세션을 영구 삭제할까요?\n`,`Permanently delete this Codex session?\n`) + `(${id.slice(0, 8)}…` + tE(` · 대화 원본 파일이 지워지며 되돌릴 수 없습니다)`,` · the conversation file is removed; this cannot be undone)`), { modal: true }, tE("영구 삭제","Delete permanently"))
            .then((pick) => {
              if (pick !== tE("영구 삭제","Delete permanently")) return;
              if (!purgeRollout(id)) { // 삭제 실패(잠김/권한) → 메타 그대로 두고 알림(거짓 삭제 방지)
                vscode.window.showErrorMessage(tE("세션 파일을 삭제하지 못했어요(파일 잠김/권한?). 목록은 그대로 둡니다.","Could not delete the session file (locked/permission?). The list is unchanged."));
                return;
              }
              // 파일이 전역 삭제됐으니 모든 워크스페이스 링크 제거(dangling 방지). 파일은 이미 사라졌으므로
              // 링크 정리 저장이 실패해도 되돌릴 수 없다 → 경고만 하고 진행(남은 링크는 resume 시 곱게 실패).
              if (!unlinkSessionEverywhere(id)) vscode.window.showWarningMessage(tE("세션은 삭제됐지만 연결 기록 정리에 실패했어요(파일 잠김/권한?). 남은 연결은 다음에 정리됩니다.","Session deleted, but link records could not be cleaned (locked/permission?). Remaining links will be cleaned later."));
              setSessionHidden(id, false); // 사라진 세션의 숨김 메타 정리
              this.post();
              vscode.commands.executeCommand("codexBridge.refresh");
            });
        }
        if (m?.type === "saveModelPref") {
          const ws = dashboardWorkspace() || "";
          const mode = loadContract(ws).harnessMode;
          const ok = setModelPref(ws, mode, String(m.model || ""), String(m.reasoning || ""));
          if (!ok) vscode.window.showErrorMessage(tE("두뇌 설정 저장 실패 — 파일이 잠겨 있거나 접근이 막혔어요. 잠시 후 다시 저장해 주세요.","Failed to save brain settings — file locked or inaccessible. Try again shortly."));
          if (ok) lastDriftSync = 0; // 저장 직후 최근 실제 답과 즉시 재비교
          this.post();
          if (ok) this.onChange?.(); // 상태바도 watcher/디바운스를 기다리지 않고 같은 실제값으로 즉시 경고
          this.panel?.webview.postMessage({ type: "saveResult", target: "model", ok });
        }
        if (m?.type === "clearCodexCodexModelPref") {
          const ok = clearCodexCodexModelPref(dashboardWorkspace() || "");
          if (!ok) vscode.window.showErrorMessage(tE("Claude 모드 두뇌 설정 상속 복원에 실패했어요.","Failed to restore inherited Claude-mode brain settings."));
          if (ok) lastDriftSync = 0;
          this.post();
        }
        if (m?.type === "saveVerifyTimeout") {
          const ok = setVerifyTimeout(Number(m.min));
          if (!ok) vscode.window.showErrorMessage(tE("검증 대기시간 저장 실패 — 파일이 잠겨 있거나 접근이 막혔어요. 잠시 후 다시 시도해 주세요.","Failed to save verify timeout — file locked or inaccessible. Try again shortly."));
          this.post();
          this.panel?.webview.postMessage({ type: "saveResult", target: "timeout", ok });
        }
        if (m?.type === "saveChecklist") {
          // P-8 1단: 체크박스 토글=즉시 저장 — 계약을 새로 읽어 '그 필드만' 병합(재읽기-병합).
          // 프로젝트별·언어별 독립(2026-07-15 사용자 요구): 창마다 자신의 dashboardWorkspace()·파일=(프로젝트×언어).
          // (갱신 2026-07-16 · P-9 본체) patch 경로에 파일별 잠금 도입 — 종전 '잠금이 없어 진짜 동시 저장(읽기-읽기 겹침)은
          // 서로 다른 필드끼리도 유실될 수 있다'던 1단 한계는 해소(2단 잠금 축 선반영). 필드는 '저장된 운용모드' 기준.
          const slotLang: Lang | undefined = m.lang === "ko" || m.lang === "en" ? m.lang : undefined;
          const wsCk = dashboardWorkspace();
          const box = m.box === "codex" ? "codex" : "claude";
          const modeCk = normHarnessMode(loadContract(wsCk, slotLang));
          // 모드 결속(Codex 반례 2026-07-15): 모드는 클릭 즉시 저장되지만 웹뷰 화면은 다음 state까지 옛 모드
          // 체크박스를 보여준다 — 그 사이 토글되면 '보던 모드'와 '저장된 모드'가 달라 잘못된 필드에 기록될 수
          // 있으므로, 웹뷰가 렌더 중이던 모드를 동봉하고 불일치면 기록 거부(fail-closed) 후 재렌더로 화면 정합.
          const renderedMode = m.mode === "codex-codex" || m.mode === "claude-codex" ? m.mode : null;
          const reqId = typeof m.reqId === "string" && m.reqId ? m.reqId : null;
          if (!renderedMode || renderedMode !== modeCk) { // 모드 누락·불일치 모두 거부 — fail-closed(Codex 3차 반례: null 통과 금지)
            this.post(); // 화면을 저장된 모드로 재정렬 — 사용자는 새 모드 기준으로 다시 토글
            this.panel?.webview.postMessage({ type: "saveResult", target: "checklist", box, field: null, lang: slotLang || null, mode: modeCk, ok: false, staleMode: true, reqId }); // v10 ⑸: mode 결속 — 웹뷰는 렌더 모드 일치 시에만 인라인 표시
            return;
          }
          const field = modeCk === "codex-codex"
            ? (box === "codex" ? "codexVerifierChecklist" : "codexImplementerChecklist")
            : (box === "codex" ? "codexChecklist" : "claudeChecklist");
          // P-8 2단 v10(1차 B4): 체크박스도 관문 경유 — 비동기 재시도(호스트 비블록)+무폴더 창 CONTRACT_FILE 폴백
          // (기존 patchContractFields 직행은 ws 필수+관문 내부 동기 40×15ms 대기였음)+실패 시 상태별 복구 사다리.
          void (async () => {
            try {
              const res = await patchContractRetryExt(wsCk, slotLang, { [field]: !!m.value });
              if (!res.ok) {
                vscode.window.showErrorMessage(tE("체크리스트 설정 저장 실패 — 파일이 잠겨 있거나 손상됐어요(기존 계약은 보존됨).","Failed to save the checklist setting — file locked or corrupted (existing contract preserved)."));
                void offerLockRecoveryExt(res, () => { void patchContractRetryExt(wsCk, slotLang, { [field]: !!m.value }).then(() => this.post()); });
              }
              this.post();
              this.panel?.webview.postMessage({ type: "saveResult", target: "checklist", box, field, lang: slotLang || null, mode: modeCk, ok: res.ok, reqId }); // v10 ⑸: mode 결속
            } catch (e: any) { // 1차 B6: 비동기 분기 자체 예외 복구 — saveResult 실패 응답+정본 재렌더(120초 만료 잔류 방지)
              vscode.window.showErrorMessage(tE("체크리스트 저장 처리 중 오류 — 화면을 정본 상태로 재정렬합니다.","Checklist save errored — re-aligning to canonical state.") + ` (${String(e?.message || e).slice(0, 80)})`);
              try { this.post(); this.panel?.webview.postMessage({ type: "saveResult", target: "checklist", box, field, lang: slotLang || null, mode: modeCk, ok: false, reqId }); } catch { /* 15s poll 복구 */ }
            }
          })();
        }
        if (m?.type === "saveContract") {
          // lang = 웹뷰가 '화면에 렌더했던 언어'(보던 슬롯) — 저장 도중 전역 언어가 바뀌었어도 보던 슬롯에 저장(오염 방지).
          const slotLang: Lang | undefined = m.lang === "ko" || m.lang === "en" ? m.lang : undefined;
          // 저장 전 상태 — 3트랙 동의·안내는 '꺼짐→켜짐 전환'에만(2026-07-09 실측: 켜진 상태의 매 저장마다 안내·점검이 나가
          // 장부에 중복 기록 — 전환 게이트로 교정 · 켤 때의 DeepSeek 연결 점검은 2026-10-18 탐색 담당 선택으로 옮김).
          const prevScoutOn = (() => { try { return loadContract(dashboardWorkspace(), slotLang).scoutMode === "on"; } catch { return false; } })();
          const wantScoutOn = m.scoutModeTouched ? normScoutMode({ scoutMode: m.scoutMode }) === "on" : prevScoutOn; // v10 dirty 제한 — 미변경이면 전환 아님(동의 모달·ping 미발동)
          void (async () => {
          // P1 informed consent(MAP-V2-DESIGN 1-23 — 설계검증: 동의가 자동 생성보다 앞서야 함): off→on 전환은
          // 저장 전에 계속/취소 모달. 취소=설정 미저장+기동 0(사후 토스트는 동의가 아님).
          // [2026-10-19] 동의 창은 이 저장소의 첫 동의에만(표식이 있으면 다시 묻지 않음 — mapConsentTargetExt). 다른 저장소로 바꾸면 그 저장소는 새로 묻는다.
          // grantRepos=이번 흐름에서 사용자가 창으로 동의한 저장소 — 지도 생성 시작 때 이 저장소들에만 동의를 기록한다(구현 검증 1판 blocker: 결속).
          const grantRepos: string[] = [];
          const consentT = wantScoutOn && !prevScoutOn ? mapConsentTargetExt(dashboardWorkspace(), slotLang) : null;
          if (consentT && !consentT.consented) {
            const okConsent = await askMapConsentExt(consentT.repo, "before-save");
            if (!okConsent) {
              vscode.window.showInformationMessage(tE("취소됨 — 설정은 저장되지 않았습니다.", "Cancelled — settings were not saved."));
              this.panel?.webview.postMessage({ type: "saveResult", target: "contract", ok: false, reqId: typeof m.reqId === "string" ? m.reqId : null });
              return;
            }
            grantRepos.push(consentT.repo || ""); // 빈 문자열=저장소 해석 실패(구 브릿지 등) — 기동 쪽이 해석한 저장소에 기록(종전 동작)
          }
          // 물질화 계약(2026-07-15): 일반 저장도 '보던 모드(m.harnessMode=웹뷰 renderedMode)'의 슬롯 필드만
          // exact patch — harnessMode는 포함하지 않는다(외부/자동 전환을 되돌리지 않음 · 전환은 setHarnessMode 전용).
          // 공용 허용목록은 scoutMode뿐(체크리스트=즉시 저장 소유, scoutRepo/scoutGate=타 작성자 소유 보존).
          const mode = normHarnessMode({ harnessMode: m.harnessMode || loadContract(dashboardWorkspace(), slotLang).harnessMode });
          // P-8 2단 v10(구현검증 1차 B1): 전 필드 touched-gated — '바뀐 필드만' patch(체크리스트 제외는 1단 그대로).
          // 낡은 창 A의 미변경 화면값이 창 B가 방금 저장한 다른 필드를 되돌리는 lost-update를 구조 차단
          // (프로필·예산의 기존 굳힘 금지 규약을 규칙·주입·검증·정찰 모드까지 확장 — v10 정본 '전체저장[dirty 필드만]').
          const patch: Record<string, unknown> = mode === "codex-codex" ? {
            ...(m.claudeRulesTouched ? { codexImplementer: Array.isArray(m.claude) ? m.claude : [] } : {}),
            ...(m.codexRulesTouched ? { codexVerifier: Array.isArray(m.codex) ? m.codex : [] } : {}),
            // P-8 1단: 체크리스트 필드는 큰 저장에서 제외 — 즉시 저장(saveChecklist)이 유일 작성 경로.
            ...(m.injectModeTouched ? { codexInjectMode: normInjectMode({ claudeInjectMode: m.claudeInjectMode }) } : {}),
            // C-C 검증 스위치의 유일 물질화 지점(명시적 C-C 계약 저장·변경 시) — 이후 CL-C verifyMode와 독립.
            ...(m.verifyModeTouched ? { codexVerifyMode: normVerifyMode({ verifyMode: m.verifyMode }) } : {}),
            // P-12 굳힘 금지(계약 ⓐ): 사용자가 프로필을 실제로 바꾼 저장에만 기록 — 상속 실효값이
            // 원시 필드로 물질화되면 이후 CL-C 변경이 C-C로 상속되지 않는 회귀(구현검증 1차 지적 2).
            ...(m.verifyProfileTouched ? { codexVerifyProfile: normVerifyProfile({ verifyProfile: m.verifyProfile }) } : {}),
            // P-12 2b: 예산도 명시 변경만(굳힘 금지). C-C는 0=명시 무제한 저장(1차 B3), 빈값=키 삭제(상속 복원).
            ...(m.verifyBudgetTouched ? { codexVerifyBudget: parseBudgetInput(m.verifyBudget) } : {}),
            ...(m.scoutModeTouched ? { scoutMode: normScoutMode({ scoutMode: m.scoutMode }) } : {}),
          } : {
            ...(m.claudeRulesTouched ? { claude: Array.isArray(m.claude) ? m.claude : [] } : {}),
            ...(m.codexRulesTouched ? { codex: Array.isArray(m.codex) ? m.codex : [] } : {}),
            ...(m.injectModeTouched ? { claudeInjectMode: normInjectMode({ claudeInjectMode: m.claudeInjectMode }) } : {}), // 체크리스트 제외 — 위 주석과 동일(P-8 1단)
            ...(m.verifyModeTouched ? { verifyMode: normVerifyMode({ verifyMode: m.verifyMode }) } : {}),
            ...(m.verifyProfileTouched ? { verifyProfile: normVerifyProfile({ verifyProfile: m.verifyProfile }) } : {}), // P-12: 명시 변경만(굳힘 금지)
            ...(m.verifyBudgetTouched ? { verifyBudget: (() => { const n = parseBudgetInput(m.verifyBudget); return n !== undefined && n >= 1 ? n : undefined; })() } : {}), // P-12 2b: CL-C는 0≡부재(무제한)라 유한값만 저장·그 외=키 삭제
            ...(m.scoutModeTouched ? { scoutMode: normScoutMode({ scoutMode: m.scoutMode }) } : {}),
          };
          // P-8 2단(v10): 비동기 재시도 후 실패 상태별 복구 사다리(자동 회수 없음 — 승인만). 사다리 재시도 성공 시 재렌더.
          const okRes = await patchContractRetryExt(dashboardWorkspace(), slotLang, patch);
          const ok = okRes.ok;
          if (!ok) {
            vscode.window.showErrorMessage(tE("설정 저장 실패 — 기존 설정은 그대로 유지됩니다.","Failed to save settings — existing settings are kept."));
            void offerLockRecoveryExt(okRes, () => { void patchContractRetryExt(dashboardWorkspace(), slotLang, patch).then((r2) => { if (r2.ok) { this.post(); vscode.commands.executeCommand("codexBridge.refresh"); } }); });
          }
          // 3트랙을 켠 직후 안내(2026-07-09 사용자 요청에서 시작 · 2026-10-18 개정): 정찰 담당·준비 상태만 알리고 아무것도 호출하지 않는다.
          //  DeepSeek 연결 점검은 탐색 담당에서 DeepSeek 을 고를 때로 옮겼다(아래 블록 머리말).
          // ⚠ 문구 정직성: 실측(D5)상 '키 없음=효과 미비'가 아니라 '정찰 미실행=효과 미비'가 사실 — 안내문은 그 사실 기준.
          if (ok && wantScoutOn && !prevScoutOn) {
            // 대상 확인 스텝(2026-07-10 구조 해법 — 발원지 차단): 세션 폴더가 git이 아니고 대상 미지정이면,
            // '정찰이 이 폴더만 본다'는 사실을 켜는 순간에 확인시키고 원클릭 지정 경로를 준다(고지-only 아님).
            // P1: MAP 기동은 이 스텝 완료 후(await 직렬화 — 새 대상을 고르기 전에 이전 폴더에 MAP 생성 방지).
            await (async () => {
              const ws2 = dashboardWorkspace();
              if (!ws2) return;
              const modalLang: Lang = slotLang || loadLangExt(); // 방금 저장한 슬롯과 동일 기준(경계 갈림 방지 — Codex 반례)
              const hasRepoSet = (() => { try { return !!String(JSON.parse(fs.readFileSync(contractFileFor(ws2, modalLang), "utf8"))?.scoutRepo || "").trim(); } catch { return false; } })();
              // .git 폴더 존재가 아니라 rev-parse로 판독 — 하위 폴더를 연 진짜 git을 '기록 없음'으로 오보하거나
              // 빈 .git을 정상으로 오인하던 실사고 계열(scope-target.js와 동일 정본 — Codex 반례 2026-07-10)
              const wsIsGit = (() => { try { return require("child_process").spawnSync("git", ["-c", "safe.directory=*", "-C", ws2, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 3000, windowsHide: true }).status === 0; } catch { return false; } })();
              if (hasRepoSet || wsIsGit) return;
              const pickBtn = tE("다른 폴더 지정…", "Choose another folder…");
              const pick = await vscode.window.showWarningMessage(tE(
                "정찰 대상 확인 — 이 폴더(" + ws2 + ")는 변경 기록(git)이 없어요.\n\n실제 개발이 다른 폴더(git 저장소)에서 이뤄진다면 그 폴더를 정찰 대상으로 지정해야 지도·일지·확인신호가 그 개발을 따라갑니다. 이 폴더에서 문서 작업만 한다면 그대로 두셔도 돼요(나중에 어긋남이 감지되면 설정 카드가 뜹니다).",
                "Confirm scout target — this folder (" + ws2 + ") has no change history (git).\n\nIf development actually happens in another folder (a git repo), set it as the scout target so maps, journal and confirms follow that work. If you only edit documents here, leaving it is fine (a setup card appears later if a mismatch is detected)."),
                { modal: true }, pickBtn, tE("이 폴더 그대로", "Keep this folder"));
              if (pick === pickBtn) {
                const sel = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: tE("정찰 대상으로 지정", "Set as scout target") });
                if (sel && sel[0]) {
                  const chosen = path.resolve(String(sel[0].fsPath || "").trim()); // setScoutTargetFromUi 가 저장하는 값과 같은 형태
                  await setScoutTargetFromUi(ws2, chosen, modalLang); this.post();
                  // [구현 검증 1판 blocker] 새로 고른 대상의 지도 폴더 동의 — 이번 흐름에서 이미 창으로 동의했으면 그 동의는 '정찰 대상 저장소'에 대한 것이고
                  // 사용자가 지금 대상을 직접 골랐으므로 새 대상에도 기록(종전 동작). 다른 저장소의 옛 동의로 창을 건너뛰었으면 새 대상에 대해 따로 묻는다.
                  // [구현 검증 2판 blocker] 다시 읽은 대상이 사용자가 직접 고른 경로와 같을 때만 — 저장과 재판독 사이 다른 창이 대상을 바꿨거나 저장이 실패했으면
                  // 아무것도 넣지 않는다(그 저장소는 자동 생성 관문이 동의 없음으로 막는다).
                  const nt = mapConsentTargetExt(ws2, modalLang);
                  if (nt.repo && normWs(nt.repo) === normWs(chosen) && !nt.consented) {
                    if (grantRepos.length) grantRepos.push(nt.repo);
                    else if (await askMapConsentExt(nt.repo, "after-target")) grantRepos.push(nt.repo);
                  }
                }
              }
            })().catch(() => { /* 확인 스텝 실패가 저장 흐름을 못 막음 */ });
            { const wsB = dashboardWorkspace(); if (wsB) trySpawnMapBootstrap(wsB, grantRepos); } // P1: consent+대상 확정 후 비차단 기동(2트랙 게이트는 모듈 내부 최선행) · 동의 기록=이번 흐름에서 동의한 저장소만
            // [2026-10-18 사용자 결정 '고를 때로 옮기기'] 켤 때의 DeepSeek 연결 점검(키 있을 때 ping)과 '비교용 두 번째 정찰만 잠김' 모달을 없앴다 —
            // 3트랙 초기(2026-07-09 5ed5321)의 'DeepSeek 비교 정찰(두 번째 정찰자)' 개념이 남은 것으로, DeepSeek 을 탐색 담당·의미 보강 담당에서
            // '고르면 쓰는' 지금 구조(07-20 f016212 · 07-23 07b4fba·a9a21e2 · 08-04 3a9ae24)에서는 담당 선택과 무관하게 DeepSeek 을 불렀다.
            // 연결 점검은 탐색 담당에서 DeepSeek 을 고를 때(runDeepseekConnectionCheck)로 옮겼다. 켤 때는 호출 없이 정찰 담당·준비 상태만 알린다
            // (모드 기본 담당 이름·실효 담당 — 문구 감사 2026-09-21 규칙 유지).
            const wsK = dashboardWorkspace();
            const armK = wsK ? scoutArmViewExt(wsK) : null;
            const effK: "self" | "deepseek" | "codex" = armK ? armK.eff : "self"; // 실제로 정찰을 맡을 담당(DeepSeek 을 골랐어도 키가 없으면 모드 기본)
            const nrKo = armK && armK.ready === false ? "(지금은 준비 안 됨 — 정찰 카드의 사유 참조)" : "", nrEn = armK && armK.ready === false ? " (not ready right now — see the reason on the recon card)" : "";
            const dsNoKey = !!(armK && armK.raw === "deepseek" && !armK.hasKey); // DeepSeek 을 골라 뒀는데 키가 없는 경우만 키 안내
            const goK = tE("등록하러 가기", "Register key");
            void vscode.window.showInformationMessage(tE(
              "3트랙(정찰)이 켜졌어요 — 정찰은 " + scoutArmTextExt(wsK, effK, "ko") + "이 맡아요" + nrKo + "." + (dsNoKey ? " 탐색 담당이 DeepSeek 으로 골라져 있지만 키가 없어 대신 맡고 있어요(⚙️ 고급설정에서 등록)." : "") + " 정찰이 한 번도 실행되지 않으면 3트랙의 효과가 미비할 수 있어요 — 상세는 정찰 카드의 '정찰 구조 자세히 보기 (새탭)'.",
              "3-track (recon) is on — recon is handled by " + scoutArmTextExt(wsK, effK, "en") + nrEn + "." + (dsNoKey ? " DeepSeek is selected as the scout but no key is registered, so it stands in (register in ⚙️ Advanced)." : "") + " If recon never actually runs, 3-track delivers little — see 'Recon structure in detail (new tab)' on the recon card."),
              ...(dsNoKey ? [goK] : [])).then((pick) => { if (pick === goK) this.panel?.webview.postMessage({ type: "switchTab", tab: "adv" }); });
          }
          this.post();
          // reqId 결속(2026-07-15): 계약 저장 응답만 웹뷰 cardMachine의 pending을 끝낸다(타 저장 응답의 조기 해제 차단).
          this.panel?.webview.postMessage({ type: "saveResult", target: "contract", ok, reqId: typeof m.reqId === "string" ? m.reqId : null });
          })().catch((e: any) => { // P-8 2단 v10(1차 B6): 분리 실행 비동기 저장의 예외도 복구 — 실패 응답+정본 재렌더(웹뷰 120초 잔류 방지)
            vscode.window.showErrorMessage(tE("설정 저장 처리 중 오류 — 화면을 정본 상태로 재정렬합니다(설정 파일은 훼손되지 않음).","Settings save errored — re-aligning to canonical state (settings files untouched).") + ` (${String(e?.message || e).slice(0, 80)})`);
            try { this.post(); this.panel?.webview.postMessage({ type: "saveResult", target: "contract", ok: false, reqId: typeof m.reqId === "string" ? m.reqId : null }); } catch { /* 15s poll 복구 */ }
          });
        }
        if (m?.type === "intentAct") {
          const finishIntentRequest = () => { try { this.panel?.webview.postMessage({ type: "intentDone" }); } catch { /* 다음 state 렌더가 해제 */ } };
          if (this.intentBusy) { vscode.window.showInformationMessage(tE("MAP 선택/복구 작업이 이미 진행 중이에요.", "A MAP choice/recovery action is already running.")); finishIntentRequest(); return; }
          const ws = dashboardWorkspace();
          let repo: string;
          try {
            if (!ws || loadContract(ws).scoutMode !== "on") { finishIntentRequest(); return; }
            const CL9: any = bridgeLib();
            repo = (CL9 && CL9.resolveScoutRepo ? (CL9.resolveScoutRepo(ws, loadContract(ws)) || {}).repo : null) || ws;
          } catch { finishIntentRequest(); return; }
          if (m.repo && normWs(String(m.repo)) !== normWs(repo)) { vscode.window.showWarningMessage(tE("대상 폴더가 바뀌어 작업을 중단했어요. 새 화면에서 다시 눌러 주세요.", "The target folder changed. Use the refreshed card and try again.")); this.post(); finishIntentRequest(); return; }
          this.intentBusy = true;
          void (async () => {
            try {
              const MI9: any = require(path.join(BRIDGE_DIR, "map-intent.js"));
              const act = String(m.act || "");
              if (act === "conflict-apply" || act === "conflict-decline") {
                const mapId = String(m.mapId || ""), cardId = String(m.cardId || ""), conflictKey = String(m.conflictKey || "");
                const cards = MI9.collectPolicyConflictCards(repo, mapId, { cardIdFor: (key: string) => key === conflictKey ? cardId : crypto.randomUUID() });
                const card = cards && cards.ok ? cards.cards.find((x: any) => x.cardId === cardId && x.conflictKey === conflictKey) : null;
                if (!card) { vscode.window.showWarningMessage(tE("정책 충돌 상태가 이미 달라졌어요. 최신 목록으로 다시 확인해 주세요.", "The policy conflict has changed. Review the refreshed list.")); return; }
                let inheritancePolicyId = card.headPolicyIds[0];
                if (card.policies.length > 1) {
                  const picked = await vscode.window.showQuickPick<{ label: string; description: string; detail: string; policyId: string }>(card.policies.map((p: any) => ({
                    label: String(p.predicateDescription || p.policyId),
                    description: p.scope === "project" ? tE("프로젝트 전체 기준", "project-wide basis") : tE("선택 범위 기준", "scoped basis"),
                    detail: tE("이 정책의 적용 범위와 예외를 새 정책에 이어 씁니다.", "The new policy inherits this policy's scope and exclusions."),
                    policyId: p.policyId,
                  })), { title: tE("새 정책이 이어받을 범위를 고르세요", "Choose the scope basis for the new policy"), placeHolder: tE("뜻은 방금 누른 적용/거부로 정해지고, 여기서는 범위만 고릅니다.", "Your apply/decline choice sets the meaning; this selects only its scope.") });
                  if (!picked) return;
                  inheritancePolicyId = picked.policyId;
                }
                const decision = act === "conflict-apply" ? "apply" : "decline";
                const confirmLabel = decision === "apply" ? tE("적용으로 정리", "Resolve as apply") : tE("거부로 정리", "Resolve as decline");
                const yes = await vscode.window.showWarningMessage(tE(
                  "서로 반대인 정책을 새 정책 하나로 정리합니다.\n\n달라지는 것: project-map/policies/에 선택 결과가 공유 기록되고, 이 뜻과 맞는 MAP 대기 변경이 자동으로 이어집니다.\n유지되는 것: 기존 정책·선택 이력은 삭제하지 않고 교체 관계로 남습니다.",
                  "This replaces conflicting policies with one new policy.\n\nChanges: your choice is shared under project-map/policies/, and matching pending MAP changes continue automatically.\nUnchanged: old policies and choice history remain as superseded records."),
                  { modal: true }, confirmLabel);
                if (yes !== confirmLabel) return;
                const recorded = MI9.recordPolicyConflictChoice(repo, mapId, { card, decision, inheritancePolicyId }, { ws });
                if (!recorded.ok) { vscode.window.showErrorMessage(tE("정책 선택을 안전하게 기록하지 못했어요: ", "Could not safely record the policy choice: ") + String(recorded.reason || recorded.error || "unknown")); return; }
                const resumed = MI9.resumePolicyConflictChoice(repo, mapId, cardId, { ws });
                if (!resumed.ok) { vscode.window.showWarningMessage(tE("선택은 보존됐지만 자동 마무리가 멈췄어요: ", "The choice was saved, but automatic completion stopped: ") + String(resumed.reason || resumed.detail || "unknown")); return; }
                const sweep = MI9.sweepIntentAuto(repo, mapId, { ws });
                if (sweep.ok) vscode.window.showInformationMessage(tE("정책 충돌을 정리했고, 맞는 대기 변경까지 자동으로 확인했습니다.", "Policy conflict resolved; matching pending changes were checked automatically."));
                else vscode.window.showWarningMessage(tE("정책은 정리됐지만 일부 대기 변경은 확인이 더 필요해요(화면에 남겨 둡니다).", "The policy was resolved, but some pending changes need attention and remain visible."));
                return;
              }
              if (act === "conflict-retry") {
                const retried = MI9.resumePolicyConflictChoice(repo, String(m.mapId || ""), String(m.cardId || ""), { ws, explicitRetry: true });
                if (retried.ok) vscode.window.showInformationMessage(tE("보류된 정책 선택을 안전하게 다시 진행했습니다.", "Safely retried the parked policy choice."));
                else vscode.window.showWarningMessage(tE("정책 선택을 다시 진행하지 않았습니다: ", "The parked policy choice was not retried: ") + String(retried.detail || retried.reason));
                return;
              }
              if (act === "delegation-retry") {
                const retried = MI9.retryDelegation(repo, String(m.mapId || ""), String(m.oldPatchId || ""), { ws });
                if (retried.ok) vscode.window.showInformationMessage(tE("보류된 정책 위임을 명시적으로 다시 진행했습니다.", "Explicitly retried the parked policy delegation."));
                else vscode.window.showWarningMessage(tE("정책 위임을 다시 진행하지 않았습니다: ", "The parked policy delegation was not retried: ") + String(retried.detail || retried.reason));
                return;
              }
              if (act === "recovery-prepare") {
                const mapId = String(m.mapId || "");
                const made = MI9.prepareTopologyRecovery(repo, mapId, { ws });
                if (!made.ok) { vscode.window.showErrorMessage(tE("복구본을 만들지 못했어요: ", "Could not create a recovery copy: ") + String(made.detail || made.reason)); return; }
                vscode.window.showInformationMessage(tE("복구본을 별도 파일로 만들었습니다. 손상 원본은 아직 바꾸지 않았습니다 — 내용을 확인한 뒤 '복구본으로 교체'를 눌러 주세요.", "A separate recovery copy was created. The damaged original is unchanged—review it, then choose 'Replace with recovery copy'."));
                return;
              }
              if (act === "recovery-confirm") {
                const mapId = String(m.mapId || "");
                const yesLabel = tE("백업 후 교체", "Back up and replace");
                const yes = await vscode.window.showWarningMessage(tE(
                  "복구본을 현재 구조 지도로 교체할까요?\n\n달라지는 것: topology.json이 검증된 복구본으로 바뀝니다.\n유지되는 것: 지금의 손상 파일은 topology.corrupt-<시각>.json으로 먼저 보존되며 삭제되지 않습니다.",
                  "Replace the current structure map with the recovery copy?\n\nChanges: topology.json becomes the validated recovery copy.\nUnchanged: the damaged file is first preserved as topology.corrupt-<time>.json and is not deleted."),
                  { modal: true }, yesLabel);
                if (yes !== yesLabel) return;
                const done = MI9.confirmTopologyRecovery(repo, mapId, {
                  recoveredHash: String(m.hash || ""), planId: String(m.planId || ""), nonce: String(m.nonce || ""),
                }, { ws });
                if (done.ok) vscode.window.showInformationMessage(tE("구조 지도를 복구했습니다. 손상 원본 백업: ", "Structure map recovered. Damaged original backup: ") + String(done.backup));
                else vscode.window.showErrorMessage(tE("교체하지 못했습니다. 원본은 유지됩니다: ", "Replacement failed; the original remains: ") + String(done.detail || done.reason));
                return;
              }
              if (act === "recovery-lock") {
                const mapId = String(m.mapId || "");
                const yesLabel = tE("사망 잠금 회수", "Recover dead lock");
                const yes = await vscode.window.showWarningMessage(tE("종료된 작업이 남긴 MAP 잠금만 회수합니다. 살아 있는 작업·판독할 수 없는 잠금은 건드리지 않습니다.", "Recover only a MAP lock left by a dead process. Live or unreadable locks are left untouched."), { modal: true }, yesLabel);
                if (yes !== yesLabel) return;
                const rec = MI9.recoverDeadPipelineLock(repo, mapId, { ws });
                if (rec.ok) vscode.window.showInformationMessage(tE("종료된 작업의 MAP 잠금을 회수했습니다.", "Recovered the MAP lock left by the dead process."));
                else vscode.window.showWarningMessage(tE("잠금을 회수하지 않았습니다: ", "The lock was not recovered: ") + String(rec.state || rec.reason));
              }
            } catch (e: any) {
              vscode.window.showErrorMessage(tE("MAP 선택/복구 처리 중 오류가 났어요: ", "MAP choice/recovery failed: ") + String(e?.message || e).slice(0, 120));
            } finally {
              this.intentBusy = false;
              this.post();
              finishIntentRequest();
            }
          })();
          return;
        }
        if (m?.type === "ledgerAct" && m.sig) {
          // MAP 장부 개입(⑤ 역할 전환) — 승인 큐가 아니라 선택적 예외: 직접 확인/정정과 고정/차단(+해제)은 관측 장부 이벤트로,
          // 내보내기는 확정 장부(MAP.md) 명시 기록으로. sig 기준이라 목록 갱신·번호 밀림 오작동이 원천적으로 없다.
          // 이벤트 적재는 배포 런타임(contract-lib)의 appendLedgerEvent 재사용 — 형식 단일 출처(복사 없음).
          const ws = dashboardWorkspace();
          if (!ws) return;
          const act = String(m.act || "");
          const lib = bridgeLib();
          if (typeof lib?.appendLedgerEvent !== "function") { vscode.window.showErrorMessage(tE("브릿지 런타임이 낡아 장부 개입을 기록할 수 없어요 — " + runtimeRepairHint(false) + ".", "Bridge runtime is outdated for ledger actions — " + runtimeRepairHint(true) + ".")); return; }
          const cur = readMapLedgerUncached(ws);
          const item = cur.entries.find((p) => p.sig === String(m.sig));
          if (!item) { vscode.window.showWarningMessage(tE("그 항목을 장부에서 찾지 못했어요 — 목록을 새로고침합니다.","Could not find that entry in the ledger — refreshing.")); mapLedgerBump++; this.post(); return; }
          const record = (type: string, fromNote: string, failMsg?: string): boolean => {
            // failMsg: 경로별 정확한 사실 고지 — export처럼 '이미 다른 파일은 변경된 뒤'의 실패는 기본 문구("아무것도
            // 반영 안 됨")가 거짓이 되므로 호출부가 실제 상태를 말하는 문구를 넘긴다(Codex 반례 반영).
            const okA = lib.appendLedgerEvent(scoutTargetFor(ws).repo, { ts: new Date().toISOString(), type, sig: item.sig, text: item.text, from: fromNote }) === true; // P1: 대상 장부에 기록
            if (!okA) vscode.window.showErrorMessage(failMsg || tE("장부 기록에 실패했어요(권한/디스크?) — 아무것도 반영되지 않았습니다.","Failed to write the ledger (permission/disk?) — nothing was applied."));
            return okA;
          };
          const done = () => { mapLedgerBump++; this.post(); };
          if (act === "confirm" || act === "dispute") {
            const positive = act === "confirm";
            const actionLabel = positive ? tE("맞음 확인","Confirm") : tE("틀림 정정","Correct");
            const prompt = positive
              ? tE(`이 지식이 맞다고 직접 확인할까요? 즉시 '검증됨'이 되어 다음 정찰 자료에 우선 동봉됩니다. 자동 운용을 위해 누를 필요는 없습니다.\n\n"${item.text}"`,`Confirm that this knowledge is correct? It immediately becomes 'verified' and is prioritized in future scout packages. This is not required for automatic operation.\n\n"${item.text}"`)
              : tE(`이 지식이 틀렸다고 직접 정정할까요? '맞는 결합 후보'에서는 빠지고, 재실수 방지를 위한 '틀림 판명' 경고로만 제한적으로 남습니다. 이후 새 근거로 다시 확인되면 복권될 수 있습니다. 완전히 숨기려면 차단을 사용하세요.\n\n"${item.text}"`,`Correct this knowledge as wrong? It leaves the valid-coupling candidates and remains only as a limited 'known wrong' warning to prevent repeated mistakes. Later evidence can rehabilitate it. Use Ban to hide it completely from scout packages.\n\n"${item.text}"`);
            vscode.window.showWarningMessage(prompt, { modal: true }, actionLabel).then((pick) => {
              if (pick !== actionLabel) return;
              if (record(positive ? "user_confirm" : "user_dispute", positive ? tE("대시보드 직접 확인","dashboard direct confirm") : tE("대시보드 직접 정정","dashboard direct correction"))) done();
            });
            return;
          }
          if (act === "pin" || act === "unpin" || act === "unban") {
            // 가역·장부 내부 기록만 → 모달 없이 즉시(작업 흐름 방해 최소화)
            if (record(act === "pin" ? "pinned" : act === "unpin" ? "unpinned" : "unbanned", tE("대시보드 개입","dashboard action"))) done();
            return;
          }
          if (act === "ban") {
            vscode.window.showWarningMessage(tE(`이 지식을 차단할까요? 탐색 자료에서 제외됩니다(기록은 지워지지 않고 남습니다 — 해제 가능).\n\n"${item.text}"`,`Ban this knowledge? It will be excluded from scout packages (the record is kept, not deleted — reversible).\n\n"${item.text}"`), { modal: true }, tE("차단","Ban")).then((pick) => {
              if (pick !== tE("차단","Ban")) return;
              if (record("banned", tE("대시보드 차단","dashboard ban"))) done();
            });
            return;
          }
          if (act === "export") {
            if (item.lane !== "trusted") { vscode.window.showWarningMessage(tE("내보내기는 신뢰 차선(검증됨/고정) 항목만 가능해요.","Only trusted-lane entries (verified/pinned) can be exported.")); return; }
            // ── P3b B-3: 대상 스냅샷 결속(모달 전 캡처 — 모달 중 정찰 대상 전환의 교차 프로젝트 혼입 차단)
            const targetSnap = scoutTargetFor(ws).repo;
            const MAx = mapAdapters();
            const authSnap = (() => { try { return MAx ? require(path.join(BRIDGE_DIR, "map-bindings.js")).authorityStateFor(targetSnap) : null; } catch { return null; } })();
            const isV2 = !!authSnap && authSnap.st === "v2";
            if (authSnap && authSnap.st === "blocked") { vscode.window.showErrorMessage(tE("권위 판독 차단(" + mapReasonText(authSnap.reasonKey, authSnap.reason) + ") — 내보내기를 기록하지 않았습니다.","Authority blocked (" + mapReasonText(authSnap.reasonKey, authSnap.reason) + ") — nothing was exported.")); return; }
            if (!authSnap && cutoverTraceState(targetSnap) !== "absent") { vscode.window.showErrorMessage(tE("전환 여부를 확인할 수 없거나 전환된 프로젝트인데 MAP 런타임이 낡았어요 — " + runtimeRepairHint(false) + "(아무것도 기록되지 않았습니다).", "Cutover state is present/unreadable but the MAP runtime is outdated — " + runtimeRepairHint(true) + " (nothing was written).")); return; }
            if (!isV2 && item.inMap) { vscode.window.showInformationMessage(tE("이미 확정 장부에 같은 문구가 있어요 — 중복 기록하지 않았습니다.","The stable ledger already contains this text — no duplicate written.")); return; }
            const modalMsg = isV2
              ? tE(`이 지식을 Project MAP(구조 지도)에 승격할까요? 결속 확인 또는 제안 생성이 진행됩니다.\n\n"${item.text}"`,`Promote this knowledge into the Project MAP? It will be bound or proposed.\n\n"${item.text}"`)
              : tE(`이 지식을 확정 장부(${cur.mapRel})에 기록할까요? 저장소 파일이 변경됩니다.\n\n"${item.text}"`,`Export this knowledge to the stable ledger (${cur.mapRel})? A repository file will be modified.\n\n"${item.text}"`);
            vscode.window.showWarningMessage(modalMsg, { modal: true }, tE("내보내기","Export")).then((pick) => {
              if (pick !== tE("내보내기","Export")) return;
              // 대상 불변 재검사(B-3): 모달이 열린 사이 실효 대상이 바뀌면 기록 0
              if (normWs(scoutTargetFor(ws).repo) !== normWs(targetSnap)) { vscode.window.showWarningMessage(tE("정찰 대상이 바뀌어 내보내기를 중단했어요(기록 0) — 다시 시도하세요.","Scout target changed during the dialog — export aborted (nothing written). Try again.")); return; }
              const now = new Date().toISOString();
              const recordTo = (type: string, fromNote: string, failMsg?: string): boolean => { // 스냅샷 대상 고정판 record
                const okA = lib.appendLedgerEvent(targetSnap, { ts: now, type, sig: item.sig, text: item.text, from: fromNote }) === true;
                if (!okA) vscode.window.showErrorMessage(failMsg || tE("장부 기록에 실패했어요(권한/디스크?) — 아무것도 반영되지 않았습니다.","Failed to write the ledger (permission/disk?) — nothing was applied."));
                return okA;
              };
              if (isV2) {
                // 전환 후: promoteEntry(actionRef=export) — 합타입별 고지. exported 이벤트는 승격 도달 시에만.
                let r: { st: string; patchId?: string; candidateFp?: string; reasonKey?: string; reason?: string } | null = null;
                try { r = MAx.promoteEntry(targetSnap, { text: item.text, from: item.from || tE("관측 장부","observed ledger"), approvedAt: now, actionRef: "export" }); } catch { r = null; }
                if (!r) { vscode.window.showErrorMessage(tE("Project MAP 승격 실행 실패(런타임 오류) — 아무것도 기록되지 않았습니다.","Project MAP promotion failed (runtime error) — nothing was written.")); return; }
                if (r.st === "patch") { vscode.window.showInformationMessage(tE("Project MAP 제안 생성(" + String(r.patchId).slice(0, 8) + "…) — classify/apply로 반영됩니다.","Project MAP proposal created (" + String(r.patchId).slice(0, 8) + "…) — classify/apply will land it.")); recordTo("exported", tE("대시보드 내보내기 → Project MAP 제안","dashboard export → Project MAP proposal")); done(); return; }
                if (r.st === "already-applied") { vscode.window.showInformationMessage(tE("이미 Project MAP에 반영된 지식이에요 — 관측 이력만 기록했습니다.","Already applied in the Project MAP — observed event recorded only.")); recordTo("exported", tE("대시보드 내보내기 → 이미 반영됨(Project MAP)","dashboard export → already applied (Project MAP)")); done(); return; } // 구현검증 1차 [보완]: 설계 B-3 — already-applied도 exported 이벤트 기록
                if (r.st === "already-pending") { vscode.window.showInformationMessage(tE("같은 제안이 이미 대기 중이에요(" + String(r.patchId).slice(0, 8) + "…).","The same proposal is already pending (" + String(r.patchId).slice(0, 8) + "…).")); recordTo("exported", tE("대시보드 내보내기 → 기존 제안 합류","dashboard export → joined pending proposal")); done(); return; }
                if (r.st === "needs-binding") { vscode.window.showInformationMessage(tE("Project MAP 결속이 필요해요 — 승인은 안전하게 보관됐고, `binding-confirm " + (r.candidateFp ? String(r.candidateFp).slice(0, 12) + "…" : "<legacy-scan>") + "` 확정 후 다시 내보내면 이어집니다.","Needs a Project MAP binding — your approval is durably stored; confirm with `binding-confirm " + (r.candidateFp ? String(r.candidateFp).slice(0, 12) + "…" : "<legacy-scan>") + "`, then export again to continue.")); done(); return; }
                vscode.window.showErrorMessage(tE("승격 거부(" + mapReasonText(r.reasonKey, r.reason) + ") — 아무것도 기록되지 않았습니다.","Promotion rejected (" + mapReasonText(r.reasonKey, r.reason) + ") — nothing was written."));
                return;
              }
              // legacy — 정본 잠금 안 재판정 후 기록(설계검증 1차 #1: cutover와 같은 잠금으로 직렬화)
              const MRt = mapRuntimeLib();
              if (!MRt || typeof MRt.withMapLock !== "function") { vscode.window.showErrorMessage(tE("MAP 런타임 판독 불가 — 기록을 거부했어요(" + runtimeRepairHint(false) + " 후 재시도).", "MAP runtime unreadable — write refused (" + runtimeRepairHint(true) + ", then retry).")); return; }
              const lkw = MRt.withMapLock(targetSnap, () => {
                try {
                  const a2 = require(path.join(BRIDGE_DIR, "map-bindings.js")).authorityStateFor(targetSnap);
                  if (a2.st !== "legacy") return { wrote: false, why: String(a2.st) };
                } catch { return { wrote: false, why: "authority-unreadable" }; }
                // 스냅샷 대상에서 직접 계산(구현검증 1차 #2 — 잠금 취득 후 가변 ws 재해석 금지: 재검사 직후
                // 대상 전환이 A 잠금 아래 B 파일을 쓰는 교차 프로젝트 TOCTOU 차단. mapLedgerFile과 동일 폴백 순서)
                const f = (() => { for (const c9 of ["docs/MAP.md", "MAP.md"]) { const p9 = path.join(targetSnap, c9); if (fs.existsSync(p9)) return p9; } return path.join(targetSnap, "docs", "MAP.md"); })();
                let md = "";
                try { md = fs.readFileSync(f, "utf8"); } catch { /* 없으면 공유 모듈이 뼈대 생성 */ }
                try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch { /* atomicWrite가 재시도 */ }
                if (!atomicWrite(f, appendApproved(md, [{ text: item.text, from: item.from || tE("관측 장부","observed ledger") }], now))) return { wrote: false, why: "write-failed" };
                return { wrote: true };
              });
              if (!lkw.ok) { vscode.window.showErrorMessage(tE("정본 잠금 실패 — 기록을 거부했어요(다시 시도하세요).","Map lock failed — write refused (retry).")); return; }
              if (!lkw.result.wrote) {
                if (lkw.result.why === "write-failed") { vscode.window.showErrorMessage(tE("확정 장부 기록에 실패했어요(파일 잠김/권한?) — 아무것도 변경되지 않았습니다.","Failed to write the stable ledger (locked/permission?) — nothing was changed.")); return; }
                vscode.window.showWarningMessage(tE("기록 직전 권위 상태가 바뀌어(전환 감지: " + lkw.result.why + ") 기록하지 않았어요 — 다시 내보내면 Project MAP 경로로 진행됩니다.","Authority changed right before write (cutover detected: " + lkw.result.why + ") — nothing written. Export again to go through the Project MAP path.")); return;
              }
              recordTo("exported", tE("대시보드 내보내기 → ","dashboard export → ") + cur.mapRel,
                tE("확정 장부 파일에는 기록됐지만 관측 이벤트 적재는 실패했어요(권한/디스크?) — 재내보내기는 확정 장부 중복 대조가 막아줍니다.","Written to the stable ledger file, but recording the observed event failed (permission/disk?) — duplicate export is still prevented by the ledger text match."));
              done();
            });
            return;
          }
        }
        if (m?.type === "saveScoutCodexPrefs") {
          // Codex 정찰 두뇌 설정(P6b) — 전역·비밀 아님(모델명·추론강도만). 둘 다 빈 값=파일 삭제(비물질화=codex 기본).
          const modelC = typeof m.model === "string" ? m.model.trim() : "";
          const reasoningC = typeof m.reasoning === "string" ? m.reasoning.trim() : "";
          let okC = false;
          try {
            if (!modelC && !reasoningC) { try { fs.unlinkSync(SCOUT_CODEX_FILE); okC = true; } catch (e: any) { okC = !!(e && e.code === "ENOENT"); } }
            else okC = atomicWrite(SCOUT_CODEX_FILE, JSON.stringify({ model: modelC, reasoning: reasoningC }, null, 2));
          } catch { okC = false; }
          if (!okC) vscode.window.showErrorMessage(tE("Codex 정찰 설정 저장 실패 — 파일 접근이 막혔어요. 잠시 후 다시 시도하세요.","Failed to save the Codex scout settings — file inaccessible. Try again shortly."));
          this.post();
          this.panel?.webview.postMessage({ type: "saveResult", target: "scoutCodex", ok: okC });
        }
        if (m?.type === "saveDeepseekKey") {
          // 키 저장/삭제 — 원문은 이 핸들러에서 파일로만 가고, 상태(post)로는 마스킹만 나감. 빈 입력=키 삭제(모델·주소 설정은 보존).
          const key = typeof m.key === "string" ? m.key.trim() : "";
          let ok = false;
          try { ok = atomicWrite(DEEPSEEK_FILE, JSON.stringify(mergeDeepseekConfig(readDeepseekRaw(), key), null, 2)); } catch { ok = false; }
          if (!ok) vscode.window.showErrorMessage(tE("DeepSeek 키 저장 실패 — 파일 접근이 막혔어요. 잠시 후 다시 시도하세요.","Failed to save the DeepSeek key — file inaccessible. Try again shortly."));
          else if (key && !isPlausibleKey(key)) vscode.window.showWarningMessage(tE("저장은 됐지만 키 형식이 일반적이지 않아요(sk-…). 오타가 아닌지 확인하세요.","Saved, but the key format looks unusual (sk-…). Double-check for typos."));
          this.post();
          this.panel?.webview.postMessage({ type: "saveResult", target: "deepseek", ok });
        }
        if (m?.type === "saveUiTheme" && typeof m.theme === "string") {
          // 화면 색상 테마 — 전역 파일 저장(모든 창 공유). 웹뷰가 즉시 적용하므로 응답은 state 재푸시로 충분.
          saveUiThemeExt(m.theme);
          this.post();
          return;
        }
        if (m?.type === "saveBase") {
          let ok = false;
          try {
            // lang = 보던 슬롯(계약 저장과 동일 원리). 구 런타임 lib은 2번째 인자를 무시(=기존 동작·무해).
            const slotLang = m.lang === "ko" || m.lang === "en" ? m.lang : undefined;
            // 편집 개방(2026-08-05): 프로필 축 지원 런타임이면 보던 프로필 슬롯에 그대로 저장(core=전용 파일 —
            // 무결성 오버라이드 무침투). 구런타임만 종전 baseLocked 제외 규칙 유지(core 3칸 저장 생략).
            const lib9 = bridgeLib() as any;
            const prof9 = m.profile === "core" ? "core" : "integrity";
            ok = lib9 && lib9.BASE_PROFILE_AXIS === true
              ? lib9?.saveBaseDirective?.({ verifyBaseline: m.verifyBaseline, transmit: m.transmit, rejudge: m.rejudge }, slotLang, prof9) === true
              : (m.baseLocked === true ? true : bridgeLib()?.saveBaseDirective?.({ verifyBaseline: m.verifyBaseline, transmit: m.transmit, rejudge: m.rejudge }, slotLang) === true);
            if (ok && typeof m.scoutBaseline === "string") ok = bridgeLib()?.saveScoutBaseline?.(m.scoutBaseline, slotLang) === true; // ④ 정찰 칸(같은 패널 한 버튼 — 사용자 단순화 요청 2026-07-09)
          } catch {
            ok = false;
          }
          if (!ok) vscode.window.showErrorMessage(tE("단계별 기본 원칙 저장 실패 — 파일이 잠겨 있거나 접근이 막혔어요. 잠시 후 다시 시도해 주세요.","Failed to save stage baselines — file locked or inaccessible. Try again shortly."));
          this.post();
          // reqId 결속(구현검증 4차 지적 1): base 저장 응답도 요청과 대조 — 공유 pendingSave 경합(타 저장이 덮음) 제거.
          this.panel?.webview.postMessage({ type: "saveResult", target: "base", ok, reqId: typeof m.reqId === "string" ? m.reqId : null });
        }
        if (m?.type === "baseEditWarn") {
          // 편집 시작(필드 첫 포커스) 시점 informed-consent 경고. 필드별 다른 메시지(합의된 설계):
          //  - verifyBaseline(검증 기본원칙) → Codex 검증 '꼼꼼함' + 결과 표시 둘 다 정함('표시만 영향' 아님)
          //  - transmit/rejudge(전달/재판단) → Claude의 검증 흐름
          // webview는 포커스를 안 건드림(blur/refocus 없음) → 편집/저장 흐름 보존. 숨겨 강제주입 대신 공개·동의.
          const isVerify = m.field === "verify";
          const isScout = m.field === "scout";
          const msg = isScout
            ? tE("'정찰 기본 원칙'은 정찰 AI가 영향지도를 그릴 때의 태도(자료 밖 추측 금지 등)를 정합니다 — 검증 흐름(전달·재판단)과는 별개예요.\n\n수정하면 이후 지도 기록에 '기본 프롬프트 아님' 서명이 남아, 나중에 명중률을 잴 때 기본 프롬프트 지도와 구분됩니다(자동으로 뭘 빼거나 막지는 않음). 지도 형식(①~⑥·high)은 여기서 못 바꿉니다 — 아래 잠금 구획 참조.\n\n그래도 변경하시겠습니까?","The scout baseline sets the scout AI's attitude when drawing impact maps (no guessing beyond the material, etc.) — separate from the verification flow.\n\nEditing marks later map records as 'non-default prompt' so future hit-rate measurements can keep them apart (nothing is auto-excluded or blocked). The map format (①~⑥ · high) cannot be changed here — see the locked section below.\n\nChange it anyway?")
            : isVerify
            ? tE("'검증 기본원칙'은 Codex가 어떻게 검증할지(파일을 직접 열고·빠뜨리지 말고·범위를 넓혀 보라)를 정합니다.\n\n결론을 쓰는 '형식'(통과/실패 판정 줄·지적 블록)은 코드가 고정해 자동으로 함께 전달되므로 색 표시가 깨질 걱정은 없어요. 다만 원칙을 줄이거나 바꾸면 Codex 검증이 느슨해질 수 있습니다.\n\n그래도 변경하시겠습니까?","The verification baseline defines how Codex verifies (open files, skip nothing, widen scope).\n\nThe verdict FORMAT (pass/fail line, findings block) is code-fixed and always attached automatically, so the dashboard chips cannot break. Weakening the principles can still loosen verification.\n\nChange it anyway?")
            : tE("이 원칙은 Claude가 검증을 주고받고(전달) 결과를 다시 판단하는(재판단) 흐름에 직접 관여합니다.\n\n줄이거나 바꾸면 검증의 완전한 동작을 보장하지 못할 수 있어요.\n\n그래도 변경하시겠습니까?","This principle directly drives how Claude hands off verification (transmission) and re-judges the result.\n\nWeakening it may break the full verification behavior.\n\nChange it anyway?");
          vscode.window.showWarningMessage(msg, { modal: true }, tE("변경","Change")).then((pick) => {
            this.panel?.webview.postMessage({ type: "baseEditWarnResult", field: m.field, ok: pick === tE("변경","Change") });
          });
        }
        if (m?.type === "resetBase") {
          let ok = false;
          try {
            // lang = 보던 슬롯 — 그 언어의 오버라이드만 기본값 복원(다른 언어 오버라이드 보존).
            const slotLang = m.lang === "ko" || m.lang === "en" ? m.lang : undefined;
            const libR = bridgeLib() as any;
            const profR = m.profile === "core" ? "core" : "integrity";
            ok = libR && libR.BASE_PROFILE_AXIS === true
              ? libR?.resetBaseDirective?.(slotLang, profR) === true // 편집 개방: 보던 프로필 슬롯만 복원(다른 프로필 오버라이드 보존)
              : (m.baseLocked === true ? true : bridgeLib()?.resetBaseDirective?.(slotLang) === true);
            // ④ 정찰 칸은 '화면에 보였을 때만' 함께 복원 — 2트랙에선 안 보이는 정찰 설정을 조용히 지우지 않는다(Codex 반례 2026-07-09)
            if (ok && m.scout === true) ok = bridgeLib()?.resetScoutBaseline?.(slotLang) !== false;
          } catch {
            ok = false;
          }
          if (!ok) vscode.window.showErrorMessage(tE("기본값 복원 실패 — 파일이 잠겨 있거나 접근이 막혔어요. 잠시 후 다시 시도해 주세요.","Failed to restore defaults — file locked or inaccessible. Try again shortly."));
          this.post();
          this.panel?.webview.postMessage({ type: "saveResult", target: "base", ok, reqId: typeof m.reqId === "string" ? m.reqId : null });
        }
        if (m?.type === "dismissOnboard") {
          try { fs.mkdirSync(BRIDGE_DIR, { recursive: true }); fs.writeFileSync(path.join(BRIDGE_DIR,"onboard-dismissed"), "1", "utf8"); } catch { /* ignore */ }
          this.post();
        }
        if (m?.type === "showOnboard") {
          try { fs.rmSync(path.join(BRIDGE_DIR,"onboard-dismissed"), { force: true }); } catch { /* ignore */ }
          this.post();
        }
        if (m?.type === "openSettings") {
          vscode.commands.executeCommand("workbench.action.openSettings", "codexBridge.codexPath");
        }
        if (m?.type === "installCodexHooks") {
          void runCodexHookInstallFlow(this.uri.fsPath).then(() => this.post());
        }
        if (m?.type === "syncBridge") {
          // 배너 1클릭 — 사용자가 직접 눌러 실행부를 확장 세대에 맞춤(백업 후 갱신·관리 모드 전환 — 혼합 설치 드리프트 봉합)
          const r9 = forceSyncBridgeRuntime(this.uri.fsPath);
          if (r9.ok) {
            syncBridgeDriftEvents(dashboardWorkspace(), []); // 해소 — 드리프트 경보 자기치유 소거
            vscode.window.showInformationMessage(tE(`실행부를 확장 세대로 맞췄어요(기존본 백업: ${r9.backup}). 창을 한 번 리로드하면 완전히 적용됩니다.`, `Bridge runtime aligned to this extension (previous copy backed up: ${r9.backup}). Reload the window once to fully apply.`));
          } else {
            vscode.window.showErrorMessage(tE("실행부 맞추기 실패 — 파일이 잠겨 있을 수 있어요. 잠시 후 다시 시도해 주세요.", "Runtime sync failed — files may be locked. Try again shortly."));
          }
          this.post(); this.onChange?.();
          return;
        }
        if (m?.type === "ackIntegrity") {
          // 무결성 경보 확인(해제). id 배열이면 그것만, 없으면 전체.
          const ok = ackIntegrity(Array.isArray(m.ids) ? m.ids : "all"); // 빈 배열([])은 그대로 → no-op. 배너가 session-missing만 빼 []를 보낼 때 'all'로 변질돼 전체(다른 빨강 포함)가 ack되던 회귀 방지.
          if (!ok) vscode.window.showErrorMessage(tE("무결성 경보 확인 저장 실패 — 파일이 잠겨 있을 수 있어요. 잠시 후 다시 시도해 주세요.","Failed to save alert acknowledgement — the file may be locked. Try again shortly."));
          this.post();
          this.onChange?.(); // 상태바도 즉시 갱신(watcher 지연/누락에 안 기댐) → 빨강 경보 바로 해제
        }
        if (m?.type === "refresh") this.post();
        } catch (e: any) { // v10 ⑸ — 예외=고지+정본 재렌더(웹뷰 disabled 잔존 복구·값 되돌림 없음: post는 정본 fill만)
          vscode.window.showErrorMessage(tE("대시보드 처리 중 오류가 났어요 — 화면을 정본 상태로 다시 그렸습니다(설정 파일은 훼손되지 않음).", "Dashboard action failed — the view was re-rendered from the canonical state (settings files untouched).") + ` (${String(e?.message || e).slice(0, 120)})`);
          try { this.post(); } catch { /* 재렌더 실패는 다음 15s poll이 복구 */ }
        }
      });
      this.panel.onDidDispose(() => (this.panel = undefined));
      // 재표시 즉시 최신화 — 컨텍스트 미유지 복원 패널이 가려졌다 돌아올 때 15s poll을 기다리지 않게(조사 합의 보강).
      this.panel.onDidChangeViewState((e) => { if (e.webviewPanel.visible) this.post(); });
    } else {
      this.panel.reveal(vscode.ViewColumn.Beside);
    }
    this.post();
  }

  // [재편 B §3-2] 초안 도장 흐름 단일화 — 초안 카드 버튼(기존)과 1클릭 승인·빼기 체인(신규)이 같은
  // 모달·재검사·도장(WAL·candidateRefs fail-closed)을 공유한다. autoDiscardOnCancel=1클릭 체인 전용:
  // 모달 취소가 초안을 남기면 정상 흐름 표면에 기계 상태가 새므로 복원형 폐기로 수렴(§3-4 상태표).
  // [경계 통일 2026-08-29] "이 변경을 승인" — 사용자가 창에서 본 현재 파일 지문(shaAt)에 도장. 모달 사이 대상·파일 재검사(B-3 전례).
  stampEnvelopeCurrent(repoAt: string, target: "core" | "archive", lang: Lang, shaAt: string): void {
    const en9 = lang === "en";
    const wsS = dashboardWorkspace(); const tgtS = wsS ? scoutTargetFor(wsS).repo : null;
    if (!wsS || !tgtS || normWs(tgtS) !== normWs(repoAt)) { vscode.window.showWarningMessage(en9 ? "The target changed during approval — not approved." : "승인하는 사이 정찰 대상이 바뀌어 승인하지 않았습니다."); this.post(); return; }
    let CLS: any = null; try { CLS = require(path.join(BRIDGE_DIR, "contract-lib.js")); } catch { CLS = null; }
    if (!CLS || typeof CLS.stampEnvelopeAllSlots !== "function") { vscode.window.showWarningMessage(en9 ? "This runtime cannot stamp — " + runtimeRepairHint(true) + "." : "이 설치본은 도장을 지원하지 않아요 — " + runtimeRepairHint(false) + " 후 다시 시도하세요."); return; }
    let ev2: any = null; try { ev2 = target === "archive" ? CLS.readVerifyEnvelopeArchive(tgtS) : CLS.readVerifyEnvelope(tgtS); } catch { ev2 = null; }
    if (!ev2 || ev2.st !== "ok" || String(ev2.sha1) !== shaAt) { vscode.window.showWarningMessage(en9 ? "The rules file changed while approving — not approved. Please review again." : "승인하는 사이 수칙 파일이 바뀌어 승인하지 않았습니다 — 다시 확인해 주세요."); this.post(); return; }
    if (target === "core" && ev2.truncated === true) { vscode.window.showWarningMessage(en9 ? "Some items exceed the caps and are cut off — approval is blocked until the file is trimmed." : "일부 항목이 상한을 넘어 잘려요 — 파일을 줄이기 전에는 승인할 수 없어요."); this.post(); return; }
    if (staleWriteBlocked(en9)) { this.post(); return; } // [⑦ 묶음 4(E)] 도장 직전 옛 코드 대조
    let bind9: any = null;
    try { const MPV9: any = require(path.join(BRIDGE_DIR, "map-provenance.js")); bind9 = MPV9.recordApprovalWithStamp(tgtS, { envelopeHash: shaAt, target, sourceRefs: [] }, () => { try { const rS = CLS.stampEnvelopeAllSlots(wsS, tgtS, shaAt, target); return !!(rS && rS.ok); } catch { return false; } }); } catch { bind9 = null; }
    if (!bind9 || !bind9.recorded) { vscode.window.showWarningMessage(en9 ? "Failed to record the approval event — approval aborted (no stamp written)." : "승인 사건 기록에 실패해 승인을 중단했어요(도장 미기록 — 다시 시도해 주세요)."); this.post(); return; }
    if (bind9.stamped) vscode.window.showInformationMessage(en9 ? "Approved — applies from the next verification." : "승인됨 — 다음 검증부터 적용됩니다.");
    else vscode.window.showWarningMessage(en9 ? "Failed to store the approval — please try again." : "승인 기록 저장에 실패했어요 — 잠시 후 다시 시도해 주세요.");
    this.post();
  }
  runProposalApprove(repoMsg: string, langMsg: unknown, autoDiscardOnCancel: boolean, chain?: { stepNote?: string; after?: () => void }): void {
    const m = { repo: repoMsg, lang: langMsg } as { repo: string; lang: unknown };

          const wsA = dashboardWorkspace(); if (!wsA) return;
          const enA = (m.lang === "en");
          if (staleWriteBlocked(enA)) { this.post(); return; } // [⑦ 묶음 4(E)] 옛 코드 쓰기 차단
          const apL: Lang = (m.lang === "en" || m.lang === "ko") ? m.lang : loadLangExt();
          const tgtA = scoutTargetFor(wsA).repo;
          if (normWs(tgtA) !== normWs(m.repo)) { vscode.window.showWarningMessage(enA ? "The scout target changed — the card refreshes. Please open it again." : "정찰 대상이 바뀌었어요 — 카드가 갱신됩니다. 다시 열어 주세요."); this.post(); return; }
          let CLA: any = null, prA: any = null;
          try { CLA = require(path.join(BRIDGE_DIR, "contract-lib.js")); prA = typeof CLA.readEnvelopeProposal === "function" ? CLA.readEnvelopeProposal(wsA, tgtA) : null; } catch { prA = null; }
          if (!prA || prA.st !== "ok" || typeof CLA.applyEnvelopeTransition !== "function") { vscode.window.showWarningMessage(enA ? "Cannot read the draft — approval aborted." : "초안을 읽을 수 없어 승인할 수 없어요."); this.post(); return; }
          const hashAt = String(prA.newHash);
          const draftTokA = String(prA.draftId || prA.newHash); // [2차 blocker①] 폐기 결속=wrapper 신원(legacy=newHash)
          const okA = enA ? "Reviewed — approve & apply" : "확인했고 승인해 적용합니다"; // [재편 B] 어휘 4종(도장→승인)
          // [RULE-SUPPLY 묶음 1 §2-3 4] 첫 도장(0세대 → 첫 수칙서) 판별 — 코어 대상·계약 승인 지문 없음·후보 세대=GEN0
          let firstA = false; try { firstA = prA.target !== "archive" && !((CLA.loadContract(wsA) || {}).envelopeHash) && typeof CLA.GEN0_HASH === "string" && prA.candidateGeneration === CLA.GEN0_HASH; } catch { firstA = false; }
          const msgA = firstA
            ? (enA ? "Approve the first rulebook — it is created with the content below and applies from the next verification (until you approve, nothing changes). Disagree? Cancel — nothing changes." : "첫 수칙서 승인 — 아래 내용으로 수칙서가 새로 만들어지고 다음 검증부터 적용돼요(승인 전까지는 아무것도 바뀌지 않아요). 동의하지 않으면 취소하세요 — 취소해도 아무것도 바뀌지 않아요.")
            : enA
            ? "Approve this rules change — existing rules stay as they are; only the additions/removals in the summary below apply (until you approve, nothing changes). Disagree? Cancel — nothing changes, and you can tell the implementer what to reword."
            : "수칙 변경 승인 — 기존 수칙은 그대로 있고, 아래 요약의 추가·빼기만 반영됩니다(승인 전까지는 아무것도 바뀌지 않아요). 동의하지 않으면 취소하세요 — 취소해도 아무것도 바뀌지 않고, 바꿀 점은 구현 담당에게 말씀하시면 됩니다."; // [재편 B] 어휘 4종(수칙·승인·빼기 — 도장·초안·서고는 내부어)
          // 첫 도장으로 세대가 바뀌면(빈 수칙서가 아니면) 0세대에서 열린 채 남은 지적은 같은 번호로 옮겨지지 않는다 — 조용히 사라지지 않게 승인 전에 보여 준다.
          let gen0NoteA = "";
          try {
            if (firstA && prA.newHash !== CLA.GEN0_HASH && typeof CLA.gen0OpenFindingsInfo === "function") {
              const gi = CLA.gen0OpenFindingsInfo(wsA, tgtA);
              if (gi && gi.open) {
                const L0: string[] = [enA ? `[Findings still open before the first rulebook] ${gi.open} (judged ${gi.judged} · not judged ${gi.unjudged}) — they stay in the record; from the next verification the code is checked again against the new rulebook, so any remaining problem comes back as a new finding.` : `[첫 수칙서 전에 열린 채 남은 지적] ${gi.open}건(판단 완료 ${gi.judged} · 미판단 ${gi.unjudged}) — 기록으로 남고, 다음 검증부터 새 수칙서 기준으로 코드를 다시 보므로 남은 문제는 새 지적으로 다시 나와요.`];
                for (const it of gi.items.slice(0, 10)) L0.push((it.judged ? "· " : "· (" + (enA ? "not judged" : "미판단") + ") ") + "[" + it.tag + "] " + String(it.title || "").slice(0, 80));
                if (gi.items.length > 10) L0.push(enA ? `… and ${gi.items.length - 10} more` : `… 외 ${gi.items.length - 10}건`);
                gen0NoteA = L0.join("\n");
              }
            }
          } catch { gen0NoteA = ""; }
          const detailA = [chain && chain.stepNote ? chain.stepNote : "", draftSummaryDetail(CLA, tgtA, prA, enA), gen0NoteA].filter(Boolean).join("\n\n");
          vscode.window.showInformationMessage(msgA, { modal: true, detail: detailA }, okA).then((sel) => { // [기억 권위 A-4] note 경고 노출·절단 금지(전문은 요약 아래 감사용으로 유지 — 재검증 blocker②) · [4c UX] 요약 선행
            if (sel !== okA) {
              // [재편 B §3-4] 1클릭 체인의 취소=복원형 폐기(초안 잔존 금지 — 복원 실패 시엔 초안 보존이 계약이라 재시도 안내)
              if (autoDiscardOnCancel) {
                if (staleWriteBlocked(enA)) { this.post(); return; } // [⑦ 묶음 4(E) · 검증 1회차] 취소 뒤 자동 정리도 쓰기 — 옛 코드면 초안을 남김(다시 불러온 뒤 정리)
                try { const dR = typeof CLA.discardEnvelopeProposalRestoring === "function" ? CLA.discardEnvelopeProposalRestoring(wsA, draftTokA) : null; // [1차 blocker②→2차] 내가 연 초안 신원(draftId) 결속 — 다른 초안이면 무접촉
                  if (dR && dR.ok) vscode.window.showInformationMessage(enA ? "Cancelled — nothing changed (the proposal went back to the list)." : "취소했어요 — 아무것도 바뀌지 않았고, 제안은 목록으로 돌아갔습니다.");
                  else vscode.window.showWarningMessage(enA ? "Cancel could not fully clean up (" + ((dR && dR.reason) || "unknown") + ") — the draft is kept; use the draft card to retry." : "취소 정리가 완료되지 않았어요(" + ((dR && dR.reason) || "unknown") + ") — 초안은 보존됐고, 초안 카드에서 이어서 처리할 수 있어요."); } catch { /* 보존 우선 — 초안 카드가 복구 표면 */ }
                this.post();
              }
              return;
            }
            if (staleWriteBlocked(enA)) { this.post(); return; } // [⑦ 묶음 4(E)] 확인 창 사이 설치가 바뀌었을 수 있음 — 도장 직전 다시 대조(초안은 그대로 — 다시 불러온 뒤 승인·취소)
            const wsNow2 = dashboardWorkspace(); // 재검증 blocker④(ab-1): 모달 사이 대상 변경=중단(직접 승인 경로 동형)
            const tgtNow2 = wsNow2 ? scoutTargetFor(wsNow2).repo : null;
            if (!tgtNow2 || normWs(tgtNow2) !== normWs(tgtA)) { vscode.window.showWarningMessage(enA ? "The target changed during approval — not applied." : "승인하는 사이 정찰 대상이 바뀌어 적용하지 않았습니다."); this.post(); return; }
            let pr2: any = null;
            try { pr2 = CLA.readEnvelopeProposal(wsA, tgtA); } catch { pr2 = null; }
            if (!pr2 || pr2.st !== "ok" || pr2.newHash !== hashAt) { vscode.window.showWarningMessage(enA ? "The draft changed while approving — not applied. Please review again." : "승인하는 사이 초안이 바뀌어 적용하지 않았습니다 — 다시 확인해 주세요."); this.post(); return; }
            // [경위 v2] 개정 승인 경로도 사건·도장을 같은 잠금 구간에서 선기록→도장(직접 경로 동형 —
            // 선기록 실패=중단·도장 실패=사건 잔존). sourceRefs 빈 배열=후보 대기(수확기 입력 계약 무접촉).
            // [재편 A §2-2] 승인 사건에 target(core|archive)과 후보 계보 candidateRefs{candidateId,titleFp,
            // whyFp?}를 결속 — whyFp는 why 보유 kind(rule-manual·user-constraint)만(legacy=부재가 정상 표식).
            // 전문은 후보 장부가 보존하므로 사건에는 지문만(개인정보 잔존 최소화).
            const targetA = (pr2 && pr2.target === "archive") ? "archive" : "core";
            // [재편 A §2-2 — 1차 검증 blocker② fail-closed] 올림 후보가 있는 초안은 후보별 계보 지문
            // (titleFp 필수·why 보유 kind는 whyFp 필수)이 전부 결속돼야 도장 진행. 하나라도 못 만들면
            // 중단(빈 참조로 도장하는 fail-open 금지). 빼기 전용 초안(후보 0)만 candidateRefs 생략 정당.
            let cRefsA: Array<{ candidateId: string; titleFp: string; whyFp?: string }> = [];
            let refsFailA: string | null = null;
            try {
              const idsA: string[] = [...new Set([pr2.candidateId, ...((pr2.candidateIds as string[] | undefined) || [])].filter(Boolean))] as string[];
              if (idsA.length) {
                if (typeof CLA.readEnvelopeCandidates !== "function") { refsFailA = "old-runtime"; }
                else {
                  // [확인검증 2차 blocker(f-daf2d02f)] 메타는 초안의 후보 세대(candidateGeneration)에 결속 —
                  // 결정적 ID가 세대 무관이라 전 세대 병합은 재상신 후보의 '과거 why' 지문을 현재 도장에
                  // 오결속한다. 같은 세대 안에서는 뒤 행이 덮는다(append-only 최신 우선). 세대 미상=중단.
                  const gen2A = String((pr2 as any).candidateGeneration || ((CLA.loadContract(wsA) || {}) as any).envelopeHash || "");
                  if (!gen2A) { refsFailA = "gen-missing"; }
                  const metaA = new Map<string, { title?: string; why?: string; kind?: string }>();
                  if (!refsFailA) for (const r of (CLA.readEnvelopeCandidates(wsA).rows || [])) {
                    if (!r || !r.candidateId) continue;
                    if (String(r.envelopeHash || "") !== gen2A) continue; // 세대 결속(교차 세대 메타 금지)
                    const m0 = metaA.get(r.candidateId) || {};
                    if (r.title) m0.title = r.title;
                    if (r.why) m0.why = r.why;
                    if (r.kind) m0.kind = r.kind;
                    metaA.set(r.candidateId, m0);
                  }
                  const sha1A = (s: string) => crypto.createHash("sha1").update(String(s), "utf8").digest("hex");
                  if (!refsFailA) for (const id of idsA) {
                    const m0 = metaA.get(id);
                    if (!m0 || !m0.title) { refsFailA = "title-missing"; break; }
                    const ref: { candidateId: string; titleFp: string; whyFp?: string } = { candidateId: id, titleFp: sha1A(m0.title) };
                    const kind0 = String(m0.kind || "");
                    if (kind0 === "rule-manual" || kind0 === "user-constraint") {
                      if (!m0.why) { refsFailA = "why-missing"; break; }
                      ref.whyFp = sha1A(m0.why);
                    } else if (m0.why) ref.whyFp = sha1A(m0.why);
                    cRefsA.push(ref);
                  }
                  if (!refsFailA && cRefsA.length !== idsA.length) refsFailA = "partial";
                }
              }
            } catch { refsFailA = "ledger-read"; }
            if (refsFailA) { vscode.window.showWarningMessage(enA ? "Could not bind the candidate provenance (" + refsFailA + ") — stamp aborted (nothing applied). Try again." : "후보 계보 결속에 실패해(" + refsFailA + ") 도장을 중단했어요 — 아무것도 적용되지 않았습니다. 다시 시도해 주세요."); this.post(); return; }
            let bindA: any = null; let tr: any = null;
            try { const MPVA: any = require(path.join(BRIDGE_DIR, "map-provenance.js")); bindA = MPVA.recordApprovalWithStamp(tgtNow2, { envelopeHash: hashAt, target: targetA, sourceRefs: [], ...(cRefsA.length ? { candidateRefs: cRefsA } : {}) }, () => { try { tr = CLA.applyEnvelopeTransition(wsA, tgtA, apL, null); } catch { tr = null; } return !!(tr && tr.ok); }); } catch { bindA = null; }
            if (!bindA || !bindA.recorded) { vscode.window.showWarningMessage(enA ? "Failed to record the approval event — stamp aborted (nothing applied)." : "승인 사건 기록에 실패해 도장을 중단했어요(아무것도 적용되지 않음 — 다시 시도해 주세요)."); this.post(); return; }
            if (tr && tr.ok && chain && typeof chain.after === "function") { try { chain.after(); } catch { this.post(); } return; } // [RULE-SUPPLY 묶음 1] 1/2단계 성공 → 2단계(두 번째 승인 창)
            if (tr && tr.ok) vscode.window.showInformationMessage(enA ? "Approved — the change applies from the next verification." : "승인 완료 — 다음 검증부터 적용됩니다."); // [재편 B] 어휘 4종
            else vscode.window.showWarningMessage((enA ? "Transition failed: " : "전이 실패: ") + ((tr && tr.reason) || "unknown") + (enA ? " — nothing is half-applied (the WAL/lock keeps it recoverable); try again or press Recover." : " — 반쯤 적용된 상태는 없습니다(기록·잠금이 복구를 보장). 다시 시도하거나 '전이 복구'를 눌러 주세요."));
            this.post();
          });
  }

  post(): void {
    // 언어가 바뀌었으면(이 창 토글이든 다른 창이든 — BRIDGE_DIR watch로 post가 불림) 웹뷰 HTML을 새 언어로 재생성.
    // 정적 라벨은 html() 생성 시 t(ko,en)로 박히므로 재생성이 전환 방법이다(전환은 드묾 — 펼침 상태 리셋 수용).
    // 언어 전환 시 HTML 재생성도 격리 — post()는 어떤 경로에서도 호출자(저장 핸들러 등)의 흐름을 끊지 않는다.
    // ⚠ 보류 조건(구현검증 2차 지적 2): 재생성은 웹뷰 메모리의 미저장 초안(contractDirty·baseDirty)과 저장
    // 대기(cardMachine pending)를 파괴한다 — 이 창의 언어 버튼은 웹뷰 가드가 막지만, '다른 창'의 전역 언어 변경이
    // watcher→post로 들어오는 경로는 호스트만 막을 수 있다. 웹뷰가 결속해 준 dirty 상태가 참이면 재생성을 보류
    // (기존 언어 화면 유지 — 카드 언어 hold와 같은 '보던 슬롯 유지' 계약). 15분 신선도 상한(정확한 의미 — 4차
    // 보완 3): '정상 통신 중인 retained 웹뷰는 유지'가 보장 범위 — dirty=true 동안 매 data 푸시의 심박이
    // cardDirtyAt을 갱신하므로, 15분 이상 결속이 갱신되지 않은 경우(심박 두절 — 웹뷰 사망·통신 두절)에만 fail-open.
    try {
      if (this.panel && this.htmlLang !== loadLangExt()) {
        const dirtyHold = this.cardDirty && Date.now() - this.cardDirtyAt < 15 * 60 * 1000;
        if (!dirtyHold) this.panel.webview.html = this.html(this.panel.webview);
      }
    } catch (e) { console.warn("codex-bridge: dashboard html regen failed", e); }
    // 상태 계산 예외가 호출자(저장 핸들러 등)의 후속 처리 — 특히 saveResult(성공 플래시) — 를 중단시키지 않게 격리.
    // (Codex 지적: 저장 성공 후 post가 던지면 '저장됐는데 피드백 없음' — 사용자에겐 누락으로 보임)
    let state: BridgeState;
    try { state = computeState(this.turnsN()); } catch (e) { console.warn("codex-bridge: state compute failed — dashboard push skipped", e); return; }
    // 전달 실패 관측(fire-and-forget 보완): postMessage가 false(미배달 — 웹뷰 파괴/숨김)를 돌려주면 로그로 남긴다.
    (state as unknown as { postedAt: number }).postedAt = Date.now(); // 신선도 스탬프 — 웹뷰가 '마지막 갱신'을 상시 표시(침묵 실패 가시화, 양 감사 합의)
    if (!this.panel) { console.warn("codex-bridge: dashboard push skipped — no panel (orphan/닫힘)"); return; } // 관측 공백 보완(감사 지적: optional chaining이 이 분기를 삼켰음)
    const sent = this.panel.webview.postMessage({ type: "data", data: state });
    if (sent && typeof (sent as Thenable<boolean>).then === "function") (sent as Thenable<boolean>).then((ok) => { if (!ok) console.warn("codex-bridge: dashboard data post dropped (webview hidden/destroyed)"); });
  }
  private htmlLang: Lang | null = null; // 현재 웹뷰 HTML이 렌더된 언어(재생성 판단)
  private cardDirty = false;   // 웹뷰가 결속해 준 '미저장 초안/저장대기' 상태 — 언어 HTML 재생성 보류 판단(2차 지적 2)
  private cardDirtyAt = 0;     // 결속 신선도(만료 백스톱 — 신호 유실 시 영구 보류 방지)

  private html(webview: vscode.Webview): string {
    // UI 언어: 정적 라벨은 t(ko,en)으로 생성 시 결정, 동적(JS) 라벨은 주입되는 EN 상수+t()로 동일 언어 유지.
    const uiLang = loadLangExt();
    this.htmlLang = uiLang;
    const EN = uiLang === "en";
    const t = (ko: string, en: string): string => (EN ? en : ko);
    const nonce = getNonce();
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="ko"><head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<style>
  body{margin:0;color:var(--vscode-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);
    /* [판정 의미색 고정 2026-08-17 사용자 결정] 통계의 판정 4색은 테마 무관 — body(테마 간접층 밖)에서
       VS Code 원색을 '캡처'해 두면 .app.themed가 charts-* 를 재정의해도 이 값은 원색으로 남는다
       (커스텀 속성은 선언 요소에서 치환된 계산값이 상속됨). 컬러풀과 전 테마가 같은 판정색을 보게 됨.
       빨강을 재정의 안 하는 기존 '위험 신호 원색 유지' 원칙을 통과·보완·보류까지 확장한 것. */
    --chPass:var(--vscode-charts-green,#89d185);--chNotes:var(--vscode-charts-yellow,#d7ba7d);--chHold:var(--vscode-charts-orange,#d18616);--chFail:var(--vscode-charts-red,#f14c4c)}
  .shell{max-width:960px;margin:0 auto;padding:28px 26px 40px}
  .top{display:flex;align-items:center;justify-content:space-between;margin-bottom:22px;padding-bottom:16px;border-bottom:1px solid var(--vscode-panel-border)}
  h1{font-size:20px;font-weight:800;margin:0;display:flex;align-items:center;gap:11px;letter-spacing:.2px}
  h1 .sub{font-size:12px;font-weight:400;color:var(--vscode-descriptionForeground)}
  /* 워드마크: 파랑(Claude)→초록(Codex) 그라데이션 사각 — 이모지 대신 */
  .brand{width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,var(--vscode-charts-blue),var(--vscode-charts-green));flex:none;box-shadow:0 2px 8px color-mix(in srgb,var(--vscode-charts-blue) 32%,transparent)}
  h2{font-size:15.5px;font-weight:800;margin:28px 0 11px;color:var(--vscode-foreground);display:flex;align-items:center;gap:9px;letter-spacing:.2px}
  h2 .sub2,summary.sec .sub2{font-size:11px;font-weight:400;color:var(--vscode-descriptionForeground);letter-spacing:0}
  /* 섹션 헤더: 의미색 틴트 배경 + 두꺼운 좌측 악센트로 또렷하게(파랑=Claude · 초록=Codex/검증 · 보라=공통/기본). */
  h2.sec{--accent:var(--vscode-charts-purple);margin:34px 0 12px;padding:11px 16px;border:1px solid color-mix(in srgb,var(--accent) 28%,var(--vscode-panel-border));border-left:5px solid var(--accent);border-radius:10px;background:color-mix(in srgb,var(--accent) 11%,var(--vscode-sideBar-background));box-shadow:0 1px 2px rgba(0,0,0,.06);flex-wrap:wrap}
  h2.sec.claude{--accent:var(--vscode-charts-blue)}
  h2.sec.codex{--accent:var(--vscode-charts-green)}
  h2.sec.base{--accent:var(--vscode-charts-purple)}
  /* 제목 카드색을 섹션마다 '서로 다르게' — 같은 색이 반복(겹침)되지 않게. 단 한눈에 보기↔단계별 기본원칙만 같은 보라 허용. 차분한 7색(파랑·초록·보라·주황·청록·노랑·로즈). */
  h2.sec.accent-orange{--accent:var(--vscode-charts-orange)}
  h2.sec.accent-yellow{--accent:var(--vscode-charts-yellow,#d7ba7d)}
  h2.sec.accent-teal{--accent:#4ec9b0}
  h2.sec.accent-rose{--accent:#d18fb0}
  h2.sec::before{display:none}
  summary.sec{font-size:15.5px;font-weight:800;color:var(--vscode-foreground);display:flex;align-items:center;gap:9px;letter-spacing:.2px;--accent:#d18fb0;margin:34px 0 12px;padding:11px 16px;border:1px solid color-mix(in srgb,var(--accent) 28%,var(--vscode-panel-border));border-left:5px solid var(--accent);border-radius:10px;background:color-mix(in srgb,var(--accent) 11%,var(--vscode-sideBar-background));box-shadow:0 1px 2px rgba(0,0,0,.06);flex-wrap:wrap;cursor:pointer;list-style:none;user-select:none}
  summary.sec::-webkit-details-marker{display:none}
  details.backlog-fold>summary.sec::after{content:"▸";margin-left:auto;color:var(--vscode-descriptionForeground)}
  details.backlog-fold[open]>summary.sec::after{content:"▾"}
  .hint{font-size:11px;color:var(--vscode-descriptionForeground);margin:4px 0 0 22px;line-height:1.5}
  .hint code{font-family:var(--vscode-editor-font-family);background:var(--vscode-textCodeBlock-background,var(--vscode-panel-border));padding:0 4px;border-radius:3px}
  .hint .ic{cursor:help;border-bottom:1px dotted currentColor;white-space:nowrap}
  /* 규칙 입력 메타 칩(선택·형식·비움) */
  .rulemeta{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}
  .rchip{font-size:10px;color:var(--vscode-descriptionForeground);border:1px solid var(--vscode-panel-border);border-radius:999px;padding:1px 8px;white-space:nowrap}
  .rchip.opt{color:var(--vscode-charts-blue);border-color:var(--vscode-charts-blue);font-weight:700}
  .card{border:1px solid var(--vscode-panel-border);border-radius:10px;padding:16px 18px;background:var(--vscode-sideBar-background);margin-bottom:18px;box-shadow:0 1px 3px rgba(0,0,0,.07)}
  .muted{color:var(--vscode-descriptionForeground);font-size:12px}
  .tabbar{display:flex;align-items:center;gap:3px;margin:4px 0 18px;padding:3px;background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-panel-border);border-radius:10px}
  .langseg{margin-left:auto;display:inline-flex;gap:2px;padding:2px;border:1px solid var(--vscode-panel-border);border-radius:8px}
  .langbtn{background:none;border:none;color:var(--vscode-descriptionForeground);padding:5px 12px;cursor:pointer;font-size:12px;border-radius:6px;font-weight:600}
  .langbtn:hover{color:var(--vscode-foreground)}
  .langbtn.on{color:#fff;background:var(--vscode-charts-purple)}
  .modebar{display:flex;align-items:center;gap:8px;margin:-5px 0 16px;padding:6px;border:1px solid var(--vscode-panel-border);border-radius:10px;background:var(--vscode-sideBar-background)}
  .modebar .ml{font-size:10.5px;color:var(--vscode-descriptionForeground);padding-left:5px}
  .modebtn{flex:1;background:transparent;border:1px solid transparent;color:var(--vscode-descriptionForeground);padding:7px 10px;border-radius:7px;font-weight:650;cursor:pointer}
  .modebtn.on{background:var(--vscode-editor-background);border-color:var(--vscode-charts-blue);color:var(--vscode-foreground)}
  .tabbtn{background:none;border:none;color:var(--vscode-descriptionForeground);padding:8px 18px;cursor:pointer;font-size:13px;border-radius:7px;font-weight:600;display:flex;align-items:center;gap:6px;transition:background .12s}
  .tabbtn:hover{color:var(--vscode-foreground)}
  .tabbtn.active{color:#fff;background:var(--vscode-charts-blue);box-shadow:0 1px 5px color-mix(in srgb,var(--vscode-charts-blue) 45%,transparent)}
  .tab-panel{display:none}
  .tab-panel.active{display:block}
  /* 사이드바 골격(2026-08-07 UI 개편 1차): 기존 탭 이음새(.tabbtn/data-tab) 위에 세로 레일을 씌운다 —
     전환 로직·호스트 switchTab·시험 계약(querySelectorAll(".tabbtn")) 무변경. 콘텐츠 컬럼(.shell)은 그대로. */
  .app{display:grid;grid-template-columns:200px minmax(0,1fr);min-height:100vh}
  .app.rail{grid-template-columns:58px minmax(0,1fr)}
  .sidebar{position:sticky;top:0;align-self:start;height:100vh;overflow-y:auto;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;padding:14px 8px 10px;background:var(--vscode-sideBar-background);border-right:1px solid var(--vscode-panel-border)}
  .sb-brandrow{display:flex;align-items:center;gap:9px;padding:2px 8px 12px;border-bottom:1px solid var(--vscode-panel-border);margin-bottom:6px}
  .sb-brandrow b{font-size:13px;white-space:nowrap}
  .navgroup{font-size:9.5px;color:var(--vscode-descriptionForeground);text-transform:uppercase;letter-spacing:.08em;margin:10px 8px 3px;white-space:nowrap}
  .sidebar .tabbtn{width:100%;justify-content:flex-start;padding:8px 10px;white-space:nowrap;overflow:hidden;box-sizing:border-box}
  .sb-ico{width:18px;text-align:center;flex:none}
  .sb-foot{margin-top:auto;padding-top:8px;border-top:1px solid var(--vscode-panel-border)}
  #sbToggle{width:100%;background:none;border:none;color:var(--vscode-descriptionForeground);padding:6px 10px;border-radius:7px;cursor:pointer;font-size:11px;text-align:left;white-space:nowrap}
  #sbToggle:hover{color:var(--vscode-foreground);background:var(--vscode-editorWidget-background)}
  .app.rail .navgroup,.app.rail .sb-brandrow b,.app.rail .sb-label{display:none}
  /* 색상 테마(12종 · 2026-08-08): 두 색감 교차 — 사이드바·상단바=색A, 본문=색B. colorful=무테마(기존 다색 유지).
     구조 변경 없이 색만 갈아입힌다: 화면 전체가 쓰는 vscode 변수들을 .app.themed 범위에서 재정의(간접층).
     파생값(액센트·경계·보조 글자·입력창)은 테마별 하드코딩 없이 color-mix로 유도. 경고·오류의 빨강 계열은
     어느 테마에서도 원색 유지(위험 신호를 톤에 묻지 않음). */
  .app.themed{
    --tLine:color-mix(in srgb,var(--tFg) 16%,transparent);
    /* 보조 글자: 64%는 파스텔 배너·연한 표면에서 2.9~3.4:1(blocker 실측) — 86%=4표면(본문·사이드바·위젯·경보 배너) 최악 4.73:1 */
    --tMuted:color-mix(in srgb,var(--tFg) 86%,var(--tB));
    --tWidget:color-mix(in srgb,var(--tA) 55%,var(--tB));
    --tField:color-mix(in srgb,var(--tB) 72%,var(--tA));
    /* 액센트는 fg 쪽으로 깊게(12%만 원색) — 25%도 파스텔 6종이 4.5:1 미달(검증 재실측 blocker).
       12%는 12테마 전부에서 최악 5.27:1(aqua-coral · tB/tA 두 표면 대비 모두 포함한 보수 계산)로 AA 여유 통과. */
    --tAccA:color-mix(in srgb,var(--tA) 12%,var(--tFg));
    --tAccB:color-mix(in srgb,var(--tB) 12%,var(--tFg));
    --vscode-foreground:var(--tFg);
    --vscode-editor-background:var(--tB);
    --vscode-sideBar-background:var(--tA);
    --vscode-editorWidget-background:var(--tWidget);
    --vscode-panel-border:var(--tLine);
    --vscode-descriptionForeground:var(--tMuted);
    --vscode-charts-blue:var(--tAccA);
    --vscode-charts-green:var(--tAccB);
    --vscode-charts-purple:var(--tAccA);
    --vscode-charts-orange:var(--tAccB);
    --vscode-charts-yellow:var(--tAccA);
    --vscode-textLink-foreground:var(--tAccA);
    --vscode-focusBorder:var(--tAccA);
    --vscode-input-background:var(--tField);
    --vscode-input-foreground:var(--tFg);
    --vscode-input-border:var(--tLine);
    --vscode-dropdown-background:var(--tField);
    --vscode-dropdown-foreground:var(--tFg);
    --vscode-dropdown-border:var(--tLine);
    --vscode-button-background:var(--tAccA);
    --vscode-button-foreground:var(--tB);
    --vscode-button-secondaryBackground:var(--tWidget);
    --vscode-button-secondaryForeground:var(--tFg);
    --vscode-textCodeBlock-background:var(--tField);
    --vscode-textBlockQuote-background:var(--tField);
    --vscode-inputOption-activeBackground:var(--tWidget);
    color:var(--tFg);background:var(--tB);
  }
  /* '사이드바·상단바=색A' 계약 명시 — 상단바 기본 배경(editorWidget=A/B 혼합)을 A로 직접 결속(검증 blocker) */
  .app.themed .topbar{background:var(--tA)}
  /* 고정 hex 액센트(teal·rose)도 테마 두 색으로 수렴 — colorful에서만 원색 */
  .app.themed h2.sec.accent-teal{--accent:var(--tAccB)}
  .app.themed h2.sec.accent-rose,.app.themed summary.sec{--accent:var(--tAccA)}
  /* 전달 말풍선: 액센트 배경+고정 흰 글자는 다크(밝은 액센트)에서 글자 실종(실보고) — 글자=본문색으로 결속(대비 기측정 ≥5.27:1) */
  .app.themed .umsg{background:var(--tAccA);color:var(--tB)}
  /* 판정 표시(통과·보완·보류·실패)는 어느 테마에서든 컬러풀과 같은 의미색으로(사용자 결정 2026-08-08).
     칩=채움형(고정 색 배경+고정 글자색)이라 테마 표면과 무관하게 대비가 상수로 보장된다(쌍별 실측 ≥4.6:1). */
  .app.themed .vchip.pass{color:#fff;background:#1f7a44;border-color:transparent}
  .app.themed .vchip.notes{color:#1c1c1c;background:#d4a70a;border-color:transparent}
  .app.themed .vchip.inconc{color:#fff;background:#a85715;border-color:transparent}
  .app.themed .vchip.fail{color:#fff;background:#b8321f;border-color:transparent}
  .app.themed .vmsg.pass{border-left-color:#1f7a44}
  .app.themed .vmsg.notes{border-left-color:#d4a70a}
  .app.themed .vmsg.inconc{border-left-color:#a85715}
  .app.themed .vmsg.fail{border-left-color:#b8321f}
  /* 라이브 스트립의 고정 상태색(#3a9·#a73·#58f)도 두 색 파생으로 수렴 — 빨강(incomplete)만 원색 유지 */
  .app.themed .lsarrow.tocodex,.app.themed .lschip.codex-gen,.app.themed .lschip.codex-req,.app.themed .lschip.done{color:var(--tAccB)}
  .app.themed .lsarrow.toclaude,.app.themed .lschip.rejudge{color:var(--tAccA)}
  .app.themed .lschip.claude{color:var(--tAccA)}
  /* 이모지: 원색 유지(무채색은 흐릿하다는 실사용 피드백으로 철회) — 가독성은 활성 알약·배경 대비가 담당 */
  .app.themed .tabbtn.active{color:var(--tB);background:var(--tAccA);box-shadow:none}
  /* 경보 배너: VS Code 다크 값 배경은 파스텔 위에서 '어두운 상자에 어두운 글자'(실보고) — 테마 본문색에
     의미색을 살짝 섞은 밝은 면+의미색 테두리로 재구성. 심각도 구분 유지(사용자 지적 2026-08-10):
     오류(err)=빨강 / 경고(warn·근거의심 등)=주황 — .warn 변형은 더 높은 특이도(네 클래스 선택자)로 기본 .integrity.warn을 확실히 이김. */
  .app.themed .integrity{background:color-mix(in srgb,#d44 9%,var(--tB));border-color:#d44;border-left-color:#d44}
  .app.themed .integrity.warn{background:color-mix(in srgb,#c90 12%,var(--tB));border-color:#b8860b;border-left-color:#b8860b}
  /* 버튼 톤(실보고): 보조 버튼('고급설정 열기'·'다시 점검' 등)은 상자 테두리가 아니라 글자색이 액센트여야 자연스럽다 */
  .app.themed button.secondary{background:transparent;border:1px solid var(--tLine);color:var(--tAccA);font-weight:600}
  .app.themed button.secondary:hover{background:var(--tWidget)}
  /* 언어 세그: 보라 고정칠+흰 글자 → 액센트B 채움+본문색 글자(다크 테마에서 흰 글자 대비 붕괴 방지) */
  .app.themed .langbtn{color:var(--tMuted)}
  .app.themed .langbtn.on{color:var(--tB);background:var(--tAccB)}
  /* 테마 선택 카드(관리 패널) */
  .theme-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:9px;margin-top:8px}
  .thbtn{display:flex;flex-direction:column;align-items:center;gap:5px;background:none;border:1px solid var(--vscode-panel-border);border-radius:9px;padding:8px 6px;cursor:pointer;color:var(--vscode-foreground)}
  .thbtn:hover{border-color:var(--vscode-charts-blue)}
  .thbtn.on{border-color:var(--vscode-charts-blue);box-shadow:0 0 0 1px var(--vscode-charts-blue)}
  .thsw{width:56px;height:30px;border-radius:6px;border:1px solid rgba(0,0,0,.18)}
  .thname{font-size:10px;text-align:center;line-height:1.3}
  .nav-badge{margin-left:auto;min-width:18px;padding:1px 6px;border-radius:999px;background:var(--vscode-charts-orange);color:#fff;font-size:10px;text-align:center;font-weight:700}
  .app.rail .nav-badge{display:none !important}
  .ov-sm{font-size:15px !important;line-height:1.35 !important}
  .ovact{margin:4px 0}
  .ovact.relaxed button{color:var(--vscode-descriptionForeground);font-size:11px}
  .ovline{font-size:12px;padding:3px 0;border-bottom:1px dashed var(--vscode-panel-border)}
  .ovline:last-child{border-bottom:0}
  .app.rail .sidebar .tabbtn{justify-content:center;padding:8px 6px}
  .app.rail #sbToggle{text-align:center}
  .topbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 18px;border-bottom:1px solid var(--vscode-panel-border);background:var(--vscode-editorWidget-background)}
  .topbar .modebar{margin:0;flex:0 1 460px;min-width:260px}
  .trackseg{display:flex;align-items:center;gap:6px;padding:6px;border:1px solid var(--vscode-panel-border);border-radius:10px;background:var(--vscode-sideBar-background);cursor:pointer}
  .trackseg button{background:transparent;border:1px solid transparent;color:var(--vscode-descriptionForeground);padding:6px 10px;border-radius:7px;font-weight:650;cursor:pointer;font-size:12px}
  .trackseg button.on{background:var(--vscode-editor-background);border-color:var(--vscode-charts-green);color:var(--vscode-foreground)}
  @media (max-width:700px){
    .app{grid-template-columns:58px minmax(0,1fr)}
    .navgroup,.sb-brandrow b,.sb-label,#sbToggle{display:none}
    .sidebar .tabbtn{justify-content:center;padding:8px 6px}
    /* 검증 [보완] 반영: modebar 최소폭 260px+레일 58px+패딩이 좁은 창(<약 354px)에서 수평 넘침 → 폭 해제 */
    .topbar{padding:10px 12px}
    .topbar .modebar{min-width:0;flex:1 1 100%}
  }
  .rf-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .rf-cell{padding:8px;border-radius:6px;background:var(--vscode-editorWidget-background);min-width:0}
  .rf-title{font-weight:600;font-size:12px;margin-bottom:3px}
  .rf-body{font-size:12px;white-space:normal;word-break:break-word}
  .rf-body .rf-num{font-weight:700}
  .stat-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin:6px 0 14px}
  .stat-card{border:1px solid var(--vscode-panel-border);border-left:5px solid var(--accent,var(--vscode-charts-blue));border-radius:10px;padding:14px 16px;background:color-mix(in srgb,var(--accent,var(--vscode-charts-blue)) 7%,var(--vscode-editor-background))}
  .stat-card.s-blue{--accent:var(--vscode-charts-blue)}
  .stat-card.s-green{--accent:var(--vscode-charts-green)}
  .stat-card.s-orange{--accent:var(--vscode-charts-orange)}
  .stat-card.s-purple{--accent:var(--vscode-charts-purple)}
  .stat-num{font-size:26px;font-weight:800;color:var(--accent,var(--vscode-charts-blue));line-height:1.1}
  .stat-lbl{font-size:11px;color:var(--vscode-descriptionForeground);margin-top:5px}
  .map-ops-card{margin:10px 0 14px;padding:14px 16px;border:1px solid var(--vscode-panel-border);border-radius:10px;background:var(--vscode-editor-background)}
  .map-ops-card h4{margin:0 0 10px;font-size:13px;color:var(--vscode-foreground)}
  .map-ops-lines{display:flex;flex-direction:column;gap:7px}
  .map-ops-line{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;padding:7px 9px;border-radius:6px;background:var(--vscode-editorWidget-background)}
  .map-ops-line .map-ops-key{font-weight:650;color:var(--vscode-foreground)}
  .map-ops-line .map-ops-val{text-align:right;color:var(--vscode-descriptionForeground);font-variant-numeric:tabular-nums}
  .map-ops-purpose{margin:7px 0 2px;font-size:12px;font-weight:750;color:var(--vscode-foreground)}
  .map-ops-detail{margin:0;padding:7px 9px;border-radius:6px;background:var(--vscode-editorWidget-background)}
  .map-ops-detail summary{cursor:pointer;color:var(--vscode-foreground)}
  .map-ops-detail .muted{margin-top:6px}
  .stat-chart{display:flex;gap:22px;align-items:center;flex-wrap:wrap;margin:10px 0 14px;padding:14px 16px;border:1px solid var(--vscode-panel-border);border-radius:10px;background:var(--vscode-editor-background)}
  .chart-h{font-size:14px;font-weight:800;color:var(--vscode-foreground);margin:4px 0 14px;padding:6px 12px 6px 13px;border-left:4px solid var(--vscode-charts-blue);background:color-mix(in srgb,var(--vscode-charts-blue) 9%,var(--vscode-editorWidget-background));border-radius:0 7px 7px 0;line-height:1.45}
  .chart-h .muted{font-weight:400;font-size:11px}
  .donut-wrap{position:relative;width:140px;height:140px}
  .donut-center{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:800;color:var(--vscode-foreground);pointer-events:none}
  .legend{display:flex;flex-direction:column;gap:7px}
  .leg-item{font-size:12px;color:var(--vscode-descriptionForeground);display:flex;align-items:center;gap:8px}
  .leg-dot{width:11px;height:11px;border-radius:3px;flex:none}
  .leg-item b{color:var(--vscode-foreground);font-variant-numeric:tabular-nums}
  .chart-box.wide{flex:1 1 100%;min-width:240px}
  .trend-bars{display:flex;gap:3px;align-items:flex-end;height:84px;margin-top:4px}
  .tbar{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0}
  .tbar-stack{width:100%;max-width:22px;height:66px;display:flex;flex-direction:column;justify-content:flex-end;background:var(--vscode-editorWidget-background);border-radius:3px;overflow:hidden}
  .tseg{width:100%}
  .tseg.tpass{background:var(--vscode-charts-green)}
  .tseg.tfail{background:var(--vscode-charts-orange)}
  .tbar-lbl{font-size:9px;color:var(--vscode-descriptionForeground);white-space:nowrap}
  .heatmap{display:flex;flex-direction:column;gap:2px;margin-top:4px}
  .heat-row{display:flex;gap:2px;align-items:center}
  .heat-day{font-size:10px;color:var(--vscode-descriptionForeground);width:18px;flex:none;text-align:center}
  .heat-cell{flex:1;aspect-ratio:1;border-radius:2px;min-width:0;border:1px solid color-mix(in srgb,var(--vscode-panel-border) 50%,transparent)}
  .heat-legend{display:flex;align-items:center;gap:4px;margin-top:9px;font-size:10px;color:var(--vscode-descriptionForeground)}
  .heat-legend .hl{width:15px;height:15px;border-radius:3px;border:1px solid color-mix(in srgb,var(--vscode-panel-border) 50%,transparent)}
  .heat-legend .hl-t{margin:0 4px}
  .heat-head{margin-bottom:3px}
  .heat-hh{flex:1;min-width:0;font-size:9px;color:var(--vscode-descriptionForeground);text-align:left;line-height:1}
  #donutLegend{flex:1;min-width:210px}
  .vrow{display:flex;align-items:center;gap:8px;font-size:12px;margin:6px 0}
  .vlbl{width:78px;flex:none;color:var(--vscode-foreground)}
  .vbar{flex:1;height:15px;background:var(--vscode-editorWidget-background);border-radius:4px;overflow:hidden}
  .vbar-fill{display:block;height:100%;border-radius:4px}
  .vnum{width:62px;text-align:right;flex:none;font-variant-numeric:tabular-nums;color:var(--vscode-foreground);font-weight:600;white-space:nowrap}
  .vmiss{margin-top:8px;padding-top:8px;border-top:1px dashed var(--vscode-panel-border)}
  .vmiss-note{flex:1;font-size:11px;color:var(--vscode-descriptionForeground)}
  .vlbl-wide{width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .vnum-wide{width:auto;min-width:86px;padding-left:8px;white-space:nowrap}
  .id{font-family:var(--vscode-editor-font-family);font-size:11px;color:var(--vscode-descriptionForeground);word-break:break-all}
  .role{font-weight:600;font-size:12px;margin:8px 0 3px;color:var(--vscode-descriptionForeground)}
  .text{white-space:pre-wrap;overflow-wrap:anywhere}
  button{color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:0;border-radius:5px;padding:5px 12px;cursor:pointer;font:inherit}
  button.secondary{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
  /* 히어로: Claude ⇄ Codex */
  .hero{display:flex;align-items:stretch;gap:10px;margin-bottom:16px}
  .agent{flex:1;text-align:center;padding:16px 10px;border-radius:11px;border:1px solid var(--vscode-panel-border);background:var(--vscode-editor-background);box-shadow:0 1px 3px rgba(0,0,0,.07)}
  .agent .emo{font-size:30px;line-height:1}
  .agent .nm{font-weight:700;margin-top:6px}
  .agent .ro{font-size:11px;color:var(--vscode-descriptionForeground);margin-top:2px}
  .agent.claude{border-color:var(--vscode-charts-blue);background:color-mix(in srgb,var(--vscode-charts-blue) 6%,var(--vscode-editor-background))}
  .agent.codex{border-color:var(--vscode-charts-green);background:color-mix(in srgb,var(--vscode-charts-green) 6%,var(--vscode-editor-background))}
  .link{flex:0 0 108px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px}
  .link .bar{width:100%;height:3px;border-radius:2px;background:var(--vscode-panel-border)}
  .link .emo{font-size:11px;line-height:1;color:var(--vscode-panel-border)}
  .link .st{font-size:11px;color:var(--vscode-descriptionForeground)}
  .link.on .bar{background:var(--vscode-charts-green)}
  .link.on .emo{color:var(--vscode-charts-green)}
  .link.on .st{color:var(--vscode-charts-green);font-weight:600}
  .link.on.shared .bar{background:var(--vscode-charts-purple)}
  .link.on.shared .emo,.link.on.shared .st{color:var(--vscode-charts-purple)}
  .statusline{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:2px 0 4px;font-size:12px}
  .integrity{border:1px solid var(--vscode-inputValidation-errorBorder,#d44);border-left:4px solid var(--vscode-inputValidation-errorBorder,#d44);background:var(--vscode-inputValidation-errorBackground,rgba(212,68,68,0.12));border-radius:8px;padding:12px 14px;margin:4px 0 14px}
  .integrity.warn{border-color:var(--vscode-inputValidation-warningBorder,#c90);border-left-color:var(--vscode-inputValidation-warningBorder,#c90);background:var(--vscode-inputValidation-warningBackground,rgba(204,153,0,0.12))}
  .integrity .ih{display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:700}
  .integrity ul{margin:8px 0 0;padding-left:18px}
  .integrity li{font-size:12px;margin:3px 0;color:var(--vscode-foreground)}
  .integrity .when{color:var(--vscode-descriptionForeground);font-size:11px}
  .integrity button{cursor:pointer}
  /* 심각도 색점(이모지 대신) — 빨강=검증미완, 주황=근거의심 */
  .sevdot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;vertical-align:middle;flex:none}
  .sevdot.err{background:var(--vscode-charts-red)}
  .sevdot.warn{background:var(--vscode-charts-orange)}
  .sevdot.info{background:var(--vscode-charts-blue,#4a90d9)}
  .livestrip{border:1px solid var(--vscode-panel-border);border-radius:8px;padding:11px 14px;margin:4px 0 14px;background:var(--vscode-sideBar-background)}
  .lsflow{display:flex;align-items:center;justify-content:center;gap:12px}
  .lsbox{padding:5px 12px;border-radius:6px;border:1px solid var(--vscode-panel-border);font-weight:700;font-size:12px;opacity:.5;transition:all .25s}
  .lsbox.on{opacity:1;border-color:var(--vscode-focusBorder);background:var(--vscode-inputOption-activeBackground,rgba(80,140,255,.18))}
  .lsarrow{font-weight:800;letter-spacing:1px;color:var(--vscode-descriptionForeground);min-width:64px;text-align:center}
  .lsarrow.tocodex{color:#3a9}.lsarrow.toclaude{color:#a73}
  .lsstage{text-align:center;margin-top:8px;font-size:12px}
  .lschip{display:inline-block;padding:3px 11px;border-radius:999px;font-weight:600;border:1px solid currentColor}
  .lschip.codex-gen,.lschip.codex-req{color:#3a9}.lschip.rejudge{color:#a73}.lschip.claude{color:#58f}.lschip.incomplete{color:#d44}.lschip.done{color:#3a9}
  .badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid currentColor}
  .pfm{display:inline-flex;gap:4px;align-items:baseline;padding:1px 8px;border-radius:999px;border:1px solid var(--vscode-panel-border);font-size:10.5px;margin:1px 4px 1px 0;white-space:nowrap}
  .pfm b{font-size:11.5px;font-variant-numeric:tabular-nums}
  .pfm.z{opacity:.45}
  .pfm.bad{border-color:var(--vscode-charts-red);color:var(--vscode-charts-red)}
  .pfm.warn{border-color:var(--vscode-charts-orange);color:var(--vscode-charts-orange)}
  .pfm.note{border-color:var(--vscode-charts-yellow,#d7ba7d);color:var(--vscode-charts-yellow,#d7ba7d)}
  .pfm.okc{border-color:var(--vscode-charts-green);color:var(--vscode-charts-green)}
  .hfgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:6px 0 4px}
  .hfcol{border:1px solid var(--vscode-panel-border);border-left:4px solid var(--hfa,var(--vscode-charts-green));border-radius:8px;padding:8px 10px;background:color-mix(in srgb,var(--hfa,var(--vscode-charts-green)) 6%,transparent);font-size:11.5px;line-height:1.5}
  .hfcol.core{--hfa:var(--vscode-charts-orange)}
  .hfcol .hfhead{font-weight:700;color:var(--hfa);margin-bottom:2px}
  .ftag{display:inline-block;padding:0 6px;border-radius:4px;font-size:10px;font-weight:700;border:1px solid currentColor;margin:0 3px 0 6px}
  .ftag.warn{color:var(--vscode-charts-orange)} .ftag.note{color:var(--vscode-charts-yellow,#d7ba7d)} .ftag.bl{color:var(--vscode-descriptionForeground)}
  details.hintfold{margin:3px 0 6px} details.hintfold summary{cursor:pointer;font-size:11px;color:var(--vscode-textLink-foreground);list-style:none;user-select:none}
  details.hintfold summary::before{content:"▸ "} details.hintfold[open] summary::before{content:"▾ "}
  .wschip{display:inline-flex;align-items:center;gap:4px;padding:2px 9px;border-radius:6px;font-size:11px;font-weight:600;border:1px solid var(--vscode-charts-orange);color:var(--vscode-charts-orange)}
  .b-off{color:var(--vscode-descriptionForeground)}
  .b-code{color:var(--vscode-charts-blue)}
  .b-plancode{color:var(--vscode-charts-purple)}
  .b-always{color:var(--vscode-charts-orange)}
  /* 계약 블록: 에이전트 색 구분 */
  .cblock{border-left:3px solid var(--vscode-panel-border);padding-left:10px}
  .cblock.claude{border-left-color:var(--vscode-charts-blue)}
  .cblock.codex{border-left-color:var(--vscode-charts-green)}
  .chead{font-weight:700;font-size:13px;display:flex;align-items:center;gap:6px;margin-bottom:3px}
  textarea{width:100%;box-sizing:border-box;margin-top:4px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-panel-border));border-radius:5px;padding:7px;font-family:var(--vscode-editor-font-family);font-size:12px;resize:vertical}
  select{background:var(--vscode-dropdown-background);color:var(--vscode-dropdown-foreground);border:1px solid var(--vscode-dropdown-border,var(--vscode-panel-border));border-radius:4px;padding:3px 6px;font:inherit}
  .row{display:flex;align-items:center;gap:10px;margin:12px 0 0}
  label.ck{display:flex;align-items:flex-start;gap:6px;font-size:12px;color:var(--vscode-descriptionForeground);margin-top:6px;cursor:pointer}
  label.ck.verify{margin-top:14px;color:var(--vscode-foreground);border-top:1px solid var(--vscode-panel-border);padding-top:12px;align-items:center;flex-wrap:wrap}
  label.ck input{margin-top:2px}
  .cand{display:flex;gap:8px;align-items:flex-start;justify-content:space-between;border:1px solid var(--vscode-panel-border);border-radius:6px;padding:8px 10px;margin-bottom:6px}
  .cand.linked{border-color:var(--vscode-charts-green);background:var(--vscode-editor-background)}
  .cand.linked.shared{border-color:var(--vscode-charts-purple);box-shadow:inset 3px 0 0 var(--vscode-charts-purple)}
  .modeinherit{border-left:3px solid var(--vscode-charts-purple);padding:8px 10px;margin:6px 0 10px;background:var(--vscode-editor-background);border-radius:5px;font-size:12px;line-height:1.55}
  .star{color:var(--vscode-charts-green);font-size:12px;font-weight:600}
  .cacts{display:flex;gap:6px;align-items:center;flex-shrink:0}
  button.del{padding:2px 9px;line-height:1.5;opacity:.75}
  button.del:hover{opacity:1}
  .linklike{background:none;border:none;color:var(--vscode-textLink-foreground);cursor:pointer;padding:6px 0;font-size:12px;text-align:left}
  .linklike:hover{text-decoration:underline}
  #hiddenList{margin-top:4px}
  /* 모노그램 에이전트(이모지 대신) */
  .mono{width:36px;height:36px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;margin:0 auto 2px;color:#fff;letter-spacing:.5px}
  .mono.c{background:var(--vscode-charts-blue)}
  .mono.x{background:var(--vscode-charts-green)}
  .mono.s{background:var(--vscode-charts-purple)} /* 탐색자(3트랙) */
  .agent.scout{border-color:var(--vscode-charts-purple);background:color-mix(in srgb,var(--vscode-charts-purple) 6%,var(--vscode-editor-background));flex:0 0 auto;padding:16px 14px}
  /* 검증 모드 세그먼트 토글 */
  .seg{display:inline-flex;flex-wrap:wrap;max-width:100%;border:1px solid var(--vscode-panel-border);border-radius:7px;overflow:hidden;margin-left:8px;vertical-align:middle}
  .seg button{background:transparent;color:var(--vscode-foreground);border:0;border-right:1px solid var(--vscode-panel-border);padding:5px 11px;font-size:11px;cursor:pointer;border-radius:0;display:inline-flex;flex-direction:column;align-items:center;gap:1px;line-height:1.25}
  .seg button small{font-size:9px;font-weight:400;opacity:.72}
  .seg button:last-child{border-right:0}
  .seg button.on{background:var(--vscode-charts-orange);color:#fff;font-weight:700}
  .seg button.on small{opacity:.92}
  /* MAP 장부(확정 지식층) 카드 — 대기 있음=주황 테두리(눈에 띄게), 없음=초록(안정) */
  .mled{margin-top:10px;border:1px solid var(--vscode-panel-border);border-left:3px solid var(--vscode-charts-orange);border-radius:6px;padding:10px 12px}
  .mled.calm{border-left-color:var(--vscode-charts-green)}
  .mledchips{display:flex;gap:8px;margin:6px 0 8px;flex-wrap:wrap}
  .mchip{display:flex;flex-direction:column;align-items:center;min-width:64px;padding:5px 10px;border-radius:6px;background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-panel-border)}
  .mchip b{font-size:16px;line-height:1.2}
  .mchip span{font-size:10px;opacity:.75}
  .mchip.hot{border-color:var(--vscode-charts-orange)} .mchip.hot b{color:var(--vscode-charts-orange)}
  .mchip.ok b{color:var(--vscode-charts-green)} .mchip.no b{opacity:.65}
  .mlrow{display:flex;align-items:flex-start;gap:8px;padding:7px 0;border-top:1px dashed var(--vscode-panel-border)} /* ⚠ 'mrow'는 기존 설정 카드가 쓰는 전역 클래스 — 반드시 별도 이름(mlrow) */
  .mlrow .mltxt{flex:1;min-width:0} .mlrow .mltxt .t{font-size:12px;word-break:break-all} .mlrow .mltxt .f{font-size:10px;opacity:.6;margin-top:2px}
  .mlrow button{padding:3px 10px;font-size:11px;flex-shrink:0}
  .mlactions{margin:7px 0 9px;padding:8px;border:1px solid var(--vscode-panel-border);border-radius:6px;background:var(--vscode-editorWidget-background)}
  .mlactions .mt{font-size:11px;font-weight:700;margin-bottom:5px}.mlactions .mg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
  .mlactions .ma{font-size:10.5px;line-height:1.4;padding:5px 6px;border-left:2px solid var(--vscode-charts-blue);background:var(--vscode-sideBar-background)}
  .mlactions .ma b{display:block;font-size:11px}.mlactions .mf{font-size:10px;opacity:.72;margin-top:6px}
  @media(max-width:650px){.mlactions .mg{grid-template-columns:1fr}}
  .mhist{font-size:11px;padding:3px 0;word-break:break-all} .mhist .w{opacity:.6;font-size:10px}
  /* 정찰 한눈 도해 — 위쪽 검증 파이프라인과 같은 시각 문법(색 박스+화살표). 첫 화면=그림, 텍스트=접힘 원칙 */
  .rflow{display:flex;align-items:stretch;gap:6px;flex-wrap:wrap;margin:8px 0 6px}
  .rnode{flex:1;min-width:118px;border:1.5px solid var(--vscode-panel-border);border-radius:8px;padding:7px 9px;background:var(--vscode-editorWidget-background)}
  .rnode b{display:block;font-size:12px}
  .rbdg{display:inline-block;font-size:9px;font-weight:700;padding:0 6px;border-radius:7px;border:1px solid;margin:3px 0}
  .rmini{font-size:10.5px;opacity:.8;line-height:1.35}
  .rarw{align-self:center;font-size:10px;opacity:.65;white-space:nowrap}
  .rlife{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:2px 0 8px}
  .rlchip{font-size:10.5px;font-weight:700;border:1px solid var(--vscode-panel-border);border-radius:8px;padding:1px 8px;background:var(--vscode-editorWidget-background);cursor:help} /* ⚠ .rchip은 기존 규칙 메타 칩 전역 클래스 — 반드시 별도 이름(.mrow 충돌과 동일 유형 재발 방지) */
  .rapi{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 10px}
  .rapibox{flex:1;min-width:230px;border:1.5px solid;border-radius:8px;padding:7px 10px;background:var(--vscode-editorWidget-background)}
  .rapibox b{display:block;font-size:11.5px;margin-bottom:2px}
  .rsec{border:1px solid var(--vscode-panel-border);border-radius:8px;padding:8px 11px;margin:10px 0;background:var(--vscode-editorWidget-background)}
  .rsec>details{margin:6px 0}
  .mlb{display:inline-block;padding:1px 7px;border-radius:8px;font-size:10px;font-weight:700;border:1px solid var(--vscode-panel-border);vertical-align:middle}
  .mlb.ok{color:var(--vscode-charts-green);border-color:var(--vscode-charts-green)}
  .mlb.hot{color:var(--vscode-charts-orange);border-color:var(--vscode-charts-orange)}
  .mlb.no{opacity:.6}
  .mcard{border:1px solid var(--vscode-panel-border);border-radius:10px;padding:14px 16px;background:var(--vscode-editor-background);box-shadow:0 1px 3px rgba(0,0,0,.07)}
  .mrow{display:flex;align-items:center;gap:8px;margin-top:10px}
  .mlbl{min-width:60px;color:var(--vscode-descriptionForeground);font-size:12px}
  #mModel,#scModel{flex:1;max-width:280px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-panel-border));border-radius:5px;padding:5px 8px;font:inherit}
  #segReason{margin-left:0}
  .nowbadge{font-size:10px;font-weight:700;padding:1px 8px;border-radius:999px;border:1px solid var(--vscode-charts-purple);color:var(--vscode-charts-purple)}
  /* 온보딩 배너 */
  .onboard{border:1px solid var(--vscode-charts-orange);border-radius:9px;padding:12px 15px;margin:0 0 18px;background:var(--vscode-editor-background)}
  .onboard.complete{border-color:var(--vscode-charts-green)}
  .onboard.incomplete{animation:obpulse 2.4s ease-in-out infinite}
  @keyframes obpulse{0%,100%{box-shadow:0 0 0 0 transparent}50%{box-shadow:0 0 0 3px color-mix(in srgb,var(--vscode-charts-orange) 35%,transparent)}}
  @media (prefers-reduced-motion: reduce){ .onboard.incomplete{animation:none} }
  .obhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:9px}
  #obTitle{font-size:12.5px;font-weight:700}
  .obclose{font-size:10.5px;padding:3px 9px}
  .obstep{font-size:11.5px;margin:7px 0;line-height:1.5;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .obstep .k{font-weight:700}
  .obstep.done{color:var(--vscode-charts-green)}
  .obstep .where{color:var(--vscode-descriptionForeground);font-size:10.5px}
  .obgo{font-size:10px;padding:2px 9px;margin-left:2px}
  .obdone{font-size:12px;font-weight:600;color:var(--vscode-charts-green)}
  .obreopen{font-size:11px;background:none;color:var(--vscode-textLink-foreground);border:0;padding:0;cursor:pointer}
  /* 이동 시 대상 강조 */
  .glow{animation:glowpulse 1.8s ease-out}
  @keyframes glowpulse{0%,28%{box-shadow:0 0 0 3px var(--vscode-charts-orange);border-radius:8px}100%{box-shadow:0 0 0 0 transparent}}
  /* 검증 시 적용되는 지침 요약(수신자별) */
  /* 검증 대화: 사용자=오른쪽 말풍선 / Codex=왼쪽 전폭 카드 */
  .turn{margin-bottom:14px}
  .umsg{margin:0 0 7px auto;max-width:82%;width:fit-content;background:var(--vscode-charts-blue);color:#fff;padding:7px 12px;border-radius:13px 13px 4px 13px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}
  .vmsg{border:1px solid var(--vscode-panel-border);border-left:3px solid var(--vscode-panel-border);border-radius:4px 13px 13px 13px;padding:9px 13px;background:var(--vscode-sideBar-background)}
  .vmsg.pass{border-left-color:var(--vscode-charts-green)}
  .vmsg.notes{border-left-color:var(--vscode-charts-yellow)}
  .vmsg.fail{border-left-color:var(--vscode-charts-red)}
  .vmsg.inconc{border-left-color:var(--vscode-charts-orange)}
  .vhead{display:flex;align-items:center;gap:8px;margin-bottom:5px}
  .vname{font-size:11px;font-weight:600;color:var(--vscode-descriptionForeground)}
  .vchip{font-size:11px;font-weight:700;padding:1px 9px;border-radius:999px;border:1px solid currentColor}
  .vchip.pass{color:var(--vscode-charts-green)}
  .vchip.notes{color:var(--vscode-charts-yellow)}
  .vchip.fail{color:var(--vscode-charts-red)}
  .vchip.inconc{color:var(--vscode-charts-orange)}
  .vbody{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.55}
  .vbody.clip{max-height:170px;overflow:hidden;-webkit-mask-image:linear-gradient(180deg,#000 72%,transparent)}
  .more{margin-top:7px;font-size:11px;color:var(--vscode-textLink-foreground);background:none;border:0;padding:0;cursor:pointer}
  .flash{animation:savedflash 1.3s ease-out}
  @keyframes savedflash{0%,15%{color:var(--vscode-charts-green);font-weight:700}100%{color:var(--vscode-descriptionForeground);font-weight:400}}
  button:active{transform:translateY(1px)}
  /* 한눈에 보기: Claude↔Codex 흐름 지도 */
  .flowmap{margin:8px 0 26px}
  .flow{display:flex;align-items:stretch;gap:0;flex-wrap:wrap}
  .fnode{flex:0 0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border:1px solid var(--vscode-panel-border);border-radius:9px;padding:9px 13px;background:var(--vscode-editor-background);text-align:center;font-size:11.5px;font-weight:600;min-width:72px}
  .fnode small{font-weight:400;color:var(--vscode-descriptionForeground);font-size:10px}
  .fnode.rule{border-style:dashed}
  .fnode.actor.claude{border-color:var(--vscode-charts-blue)}
  .fnode.actor.codex{border-color:var(--vscode-charts-green)}
  .fnode.actor.scout{border-color:var(--vscode-charts-purple)} /* 탐색자(3트랙) — 켜졌을 때만 표시 */
  .fnode .mono{width:26px;height:26px;border-radius:7px;font-size:11px;margin:0 0 1px}
  .farrow{flex:1 1 78px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;min-width:78px;padding:0 5px 10px}
  .farrow .lbl{font-size:10px;line-height:1.35;text-align:center;color:var(--vscode-foreground);margin-bottom:4px}
  .farrow .ln{width:100%;height:0;border-top:2px solid var(--vscode-charts-orange);position:relative}
  .farrow .ln::after{content:"▶";position:absolute;right:-3px;top:-8px;color:var(--vscode-charts-orange);font-size:10px;line-height:1}
  .farrow.off .lbl{color:var(--vscode-descriptionForeground)}
  .farrow.off .ln{border-top-color:var(--vscode-panel-border);border-top-style:dashed}
  .farrow.off .ln::after{color:var(--vscode-panel-border)}
  /* 흐름 지도를 다른 섹션과 같은 카드로 통일 */
  .flowmap.card{margin:0 0 14px;padding:15px 16px}
  /* [2026-10-18] 한눈에 보기 — 줄 머리표(어느 트랙에서 도는 줄인가) + 수칙 줄(누가·어디서·어떤 모델) */
  .fmlane{flex-basis:100%;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11px;font-weight:600;color:var(--vscode-descriptionForeground);margin:0 0 6px}
  .fmlane .tag{font-weight:400;padding:0 7px;border-radius:999px;border:1px solid var(--vscode-panel-border)}
  .rfmap{margin-top:9px;border-top:1px dashed var(--vscode-panel-border);padding-top:9px;overflow-x:auto}
  .rfgrid{display:grid;grid-template-columns:auto minmax(70px,1fr) auto minmax(70px,1fr) auto minmax(56px,1fr) auto;row-gap:8px;align-items:stretch;min-width:600px}
  .fnode.helper{border-style:dashed;border-color:var(--vscode-charts-purple)}
  .fnode.src{font-weight:400}
  .fnode.box{border-color:var(--vscode-charts-yellow,#d7ba7d)}
  .fnode .who{color:var(--vscode-foreground);font-size:10px}
  .rfstack{display:flex;flex-direction:column;align-items:stretch;justify-content:center;gap:3px}
  .rfdown{font-size:10px;text-align:center;color:var(--vscode-charts-yellow,#d7ba7d)}
  .rflegend{font-size:10.5px;line-height:1.5;color:var(--vscode-descriptionForeground);margin-top:8px}
  /* 단계별 기본 원칙 = 사용자 규칙과 구별되는 '고정 기준'(좌측 강조 + 옅은 배경 + 배지) */
  .card.baseline{border-left:3px solid var(--vscode-charts-purple);background:var(--vscode-textBlockQuote-background,var(--vscode-sideBar-background))}
  .fixedbadge{font-size:10px;font-weight:700;padding:2px 8px;border-radius:999px;border:1px solid var(--vscode-charts-purple);color:var(--vscode-charts-purple);margin-left:2px;white-space:nowrap}
  /* 카드 수신자 라벨 */
  .to{font-size:10.5px;font-weight:700;padding:2px 9px;border-radius:999px;border:1px solid currentColor}
  .to.claude{color:var(--vscode-charts-blue)}
  .to.codex{color:var(--vscode-charts-green)}
  /* 검증 토글 직하: '단계별 기본 원칙' 연결 패널 */
  .stagebox{margin-top:13px;border-top:1px dashed var(--vscode-panel-border);padding-top:11px}
  .sbhead{font-size:11px;font-weight:600;margin-bottom:9px}
  .sbrow{font-size:11.5px;margin:7px 0;line-height:1.5;display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
  .sbrow.off{opacity:.42}
  .sbmark{font-weight:700;width:11px;display:inline-block}
  .sbrow.on .sbmark{color:var(--vscode-charts-green)}
  .sbwhy{font-size:10px;color:var(--vscode-descriptionForeground)}
  .who2{font-size:9.5px;font-weight:700;padding:1px 7px;border-radius:999px;border:1px solid currentColor}
  .who2.claude{color:var(--vscode-charts-blue)}
  .who2.codex{color:var(--vscode-charts-green)}
  .dirtyhint{font-size:11px;color:var(--vscode-charts-orange);font-weight:600;margin-top:9px}
  /* 저장 시 바뀐 지점 펄스(배경 깜빡) */
  .flashpulse{animation:flashpulse 1.5s ease-out}
  @keyframes flashpulse{0%,22%{background:var(--vscode-charts-orange);color:#fff;border-radius:5px}100%{background:transparent}}
</style></head>
<body><div class="app" id="appShell">
<aside class="sidebar">
  <div class="sb-brandrow"><span class="brand"></span><b>Codex Bridge</b></div>
  <p class="navgroup">${t("운영", "Operate")}</p>
  <button type="button" class="tabbtn active" data-tab="overview"><span class="sb-ico">🏠</span><span class="sb-label">${t("개요", "Overview")}</span><span class="nav-badge" id="ovNavBadge" style="display:none" title="${t("지금 정할 것 합계 — 기한 없는 보관함 항목은 제외", "decisions needed now — parked items without a review due are excluded")}"></span></button>
  <button type="button" class="tabbtn" data-tab="verify"><span class="sb-ico">🔍</span><span class="sb-label">${t("실시간 검증", "Live Verify")}</span><span class="nav-badge" id="vNavBadge" style="display:none" title="${t("진행 중 검증의 왕복 회차/상한 — 근거 재확인(인용 되묻기) 왕복은 세지 않아요", "current verification round/cap — evidence-recheck exchanges are not counted")}"></span></button>
  <button type="button" class="tabbtn" data-tab="setup"><span class="sb-ico">🎛️</span><span class="sb-label">${t("검증 설정", "Verify Setup")}</span></button>
  <button type="button" class="tabbtn" data-tab="sessions"><span class="sb-ico">🔗</span><span class="sb-label">${t("세션·연결", "Sessions")}</span></button>
  <p class="navgroup">${t("3트랙", "3-track")}</p>
  <button type="button" class="tabbtn" data-tab="map"><span class="sb-ico">🗺️</span><span class="sb-label">Project MAP</span></button>
  <p class="navgroup">${t("분석", "Analytics")}</p>
  <button type="button" class="tabbtn" data-tab="stats"><span class="sb-ico">📊</span><span class="sb-label">${t("검증 통계", "Verify Stats")}</span></button>
  <p class="navgroup">${t("관리", "Manage")}</p>
  <button type="button" class="tabbtn" data-tab="adv"><span class="sb-ico">⚙️</span><span class="sb-label">${t("고급설정", "Advanced")}</span></button>
  <div class="sb-foot"><button type="button" id="sbToggle" title="${t("메뉴 접기/펼치기", "Collapse/expand menu")}">◀ ${t("접기", "Collapse")}</button></div>
</aside>
<div class="maincol">
<header class="topbar">
  <div class="modebar"><span class="ml">${t("운용", "Mode")}</span><button type="button" class="modebtn" id="modeClaude" data-mode="claude-codex">Claude Code ↔ Codex</button><button type="button" class="modebtn" id="modeCodex" data-mode="codex-codex">Codex ↔ Codex</button></div>
  <div class="trackseg" id="tbTrack" style="display:none" title="${t("작업 깊이(적용값) — 누르면 설정 위치로 이동", "Track depth (applied) — click to jump to the setting")}"><span class="ml">${t("깊이", "Depth")}</span><button type="button" data-tbsm="off">${t("2트랙", "2-track")}</button><button type="button" data-tbsm="on">${t("3트랙", "3-track")}</button></div>
  <span class="langseg" title="${t("전역 언어 — UI·주입 지침·규칙 슬롯의 언어(모든 프로젝트 공통)", "Global language — UI · injected directives · rule slots (shared by all projects)")}">
    <button type="button" class="langbtn" id="langKo" data-lang="ko">한국어</button>
    <button type="button" class="langbtn" id="langEn" data-lang="en">English</button>
  </span>
</header>
<main class="shell">
  <div id="modeSwitchNote" class="muted" style="display:none;font-size:11.5px;margin:2px 2px 10px"></div>
  <section class="onboard" id="onboard" style="display:none">
    <button type="button" id="obReopen" class="obreopen" style="display:none">${t("시작하기 다시 보기", "Show Getting Started again")}</button>
    <div id="obMain">
      <div class="obhead"><span id="obTitle">${t("시작하기", "Getting started")}</span><button type="button" id="obClose" class="obclose secondary" style="display:none">${t("끄기 ✕", "Dismiss ✕")}</button></div>
      <div id="obSteps">
        <div class="obstep" id="ob1"></div>
        <div class="obstep" id="ob2"></div>
        <div class="obstep" id="ob3"></div>
        <div class="obstep" id="ob4" style="display:none"></div>
      </div>
      <div id="obDone" class="obdone" style="display:none">${t("준비 끝 ✓ — 이제 매 턴 자동으로 검증됩니다.", "All set ✓ — every turn is now verified automatically.")}</div>
    </div>
  </section>

  <div class="top"><h1><span class="brand"></span>Codex Bridge <span class="sub" id="heroTitle">${t("Claude ⇄ Codex 자동 연결·검증", "Claude ⇄ Codex auto link & verify")}</span></h1><button id="refresh" class="secondary">${t("↻ 새로고침", "↻ Refresh")}</button></div>

  <div id="integrityBanner" class="integrity" style="display:none"></div>
  <div id="bridgeStaleBanner" class="integrity" style="display:none"></div>

  <div id="tab-overview" class="tab-panel active">
  <div class="stat-cards">
    <div class="stat-card s-blue"><div class="stat-num ov-sm" id="ovMode">–</div><div class="stat-lbl">${t("현재 운용", "current mode")}</div></div>
    <div class="stat-card s-green"><div class="stat-num ov-sm" id="ovVerify">–</div><div class="stat-lbl">${t("검증 상태", "verification")}</div></div>
    <div class="stat-card s-purple"><div class="stat-num ov-sm" id="ovMap">–</div><div class="stat-lbl">${t("지도 신선도 (3트랙)", "map freshness (3-track)")}</div></div>
    <div class="stat-card s-orange"><div class="stat-num" id="ovDecide">–</div><div class="stat-lbl">${t("지금 정할 것 (기한 없는 보관함 제외)", "decide now (undue parked excluded)")}</div></div>
  </div>
  <h2 class="sec accent-orange">${t("지금 필요한 행동", "What needs you now")} <span class="sub2">${t("사용자 판단이 필요한 것만 — 비어 있으면 하네스가 알아서 진행 중", "only items that need your judgment — empty means the harness is handling it")}</span></h2>
  <div class="card">
    <div id="ovActionEmpty" class="muted">${t("지금 정할 것이 없어요 ✓", "Nothing to decide right now ✓")}</div>
    <div id="ovActionList"></div>
  </div>
  <h2 class="sec accent-yellow">${t("최근 검증 결과", "Recent verdicts")} <span class="sub2">${t("최근 3건 — 전체 대화는 '실시간 검증' 화면", "last 3 — full history in Live Verify")}</span></h2>
  <div class="card"><div id="ovRecent" class="muted">${t("아직 기록 없음", "no records yet")}</div></div>
  <h2 class="sec base">${t("이번 검증에 실린 기억", "Memory attached to the last verification")} <span class="sub2">${t("검증 요청에 자동 동봉된 지도 조각 — 이 폴더 최신 1건", "map slices auto-attached to the verify request — latest in this folder")}</span></h2>
  <div class="card"><div id="ovMemory" class="muted">${t("아직 기록 없음 — 다음 검증부터 쌓여요", "no records yet — starts with the next verification")}</div></div>
  <h2 class="sec base">${t("수칙 흐름", "Rules flow")} <span class="sub2">${t("항상 4칸 — 항상 적용 · 관련될 때만 · 제안함 · 정리 담당. 승인·편집은 '검증 설정'", "always 4 cells — always-on · when relevant · proposals · curator. Approve/edit in Verify Settings")}</span></h2>
  <div class="card" id="ovRulesFlow">
    <div class="rf-grid">
      <div class="rf-cell" id="rfCore"><div class="rf-title">${t("항상 적용되는 수칙", "Rules always applied")}</div><div class="rf-body muted">–</div></div>
      <div class="rf-cell" id="rfArchive"><div class="rf-title">${t("관련될 때만 적용되는 수칙", "Rules applied when relevant")}</div><div class="rf-body muted">–</div></div>
      <div class="rf-cell" id="rfProposals"><div class="rf-title">${t("제안함", "Proposals")}</div><div class="rf-body muted">–</div></div>
      <div class="rf-cell" id="rfCurator"><div class="rf-title">${t("정리 담당", "Curator")}</div><div class="rf-body muted">–</div></div>
    </div>
    <div class="muted" style="font-size:11px;margin-top:6px"><button type="button" class="secondary" id="rfGoSetup" style="font-size:12px">${t("승인·편집으로 이동", "Go to approve / edit")}</button></div>
  </div>
  </div><!-- /tab-overview -->
  <div id="tab-verify" class="tab-panel">
  <div class="hero">
    <div class="agent claude"><div class="mono c" id="implMono">C</div><div class="nm" id="implName">Claude</div><div class="ro">${t("구현 · implement", "implement")}</div><div class="ro" id="ccActualRo" title="${t("구현 세션 기록의 실제 모델", "actual model from the implementer session log")}"></div></div>
    <div class="link" id="linkViz"><div class="bar"></div><div class="emo" id="linkEmo">●</div><div class="st" id="linkState">${t("연결 없음", "Not linked")}</div></div>
    <div class="agent codex"><div class="mono x">Cx</div><div class="nm">Codex</div><div class="ro">${t("검증 · verify", "verify")}</div><div class="ro" id="cxActualRo" title="${t("연결된 검증 세션 기록의 최근 실제 모델·생각강도", "latest actual model & effort from the linked verify session log")}"></div></div>
    <div class="agent scout" id="heroScout" style="display:none"><div class="mono s">S</div><div class="nm">${t("탐색자", "Scout")}</div><div class="ro">${t("영향지도 · 3트랙", "impact map · 3-track")}</div><div class="ro" id="scoutActualRo" title="${t("마지막 정찰 실행(지도 생성) — 비용 장부 기준(지도 보관 30장 정리와 무관)", "last scout run (map generation) — from the usage ledger (independent of the 30-map archive pruning)")}"></div></div>
  </div>
  <div id="status" class="statusline"></div>
  <div id="freshNote" style="font-size:10px;color:var(--vscode-descriptionForeground);margin:2px 0 4px">${t("데이터 불러오는 중… (몇 초가 지나도 안 바뀌면 이 창을 닫고 상태바에서 다시 여세요)", "Loading… (if this doesn't change within seconds, close this tab and reopen from the status bar)")}</div>

  <div id="liveStrip" class="livestrip" style="display:none">
    <div class="lsflow">
      <span class="lsbox claude" id="lsClaude">Claude</span>
      <span class="lsarrow" id="lsArrow">⟷</span>
      <span class="lsbox codex" id="lsCodex">Codex</span>
    </div>
    <div class="lsstage" id="lsStage"></div>
  </div>

  <h2 class="sec base accent-yellow">${t("Codex 검증 대화", "Codex Verify Conversation")} <span class="sub2">${t("실제 주고받은 내용 — 검증이 진짜 일어났는지 눈으로 확인", "the actual exchange — see for yourself that verification really happened")}</span></h2>
  <div id="conv"></div>
  <details id="chSec" class="backlog-fold" style="display:none">
    <summary class="sec accent-rose">${t("근거 재확인 — 인용 판독 되묻기", "Evidence Recheck — re-asking about cited reads")} <span class="sub2" id="chSummary"></span></summary>
    <div class="card">
      <div class="hint">${t("검증 답이 인용한 파일을 그 검증 기록에서 <b>읽은 흔적으로 확인하지 못하면</b>(노란 '근거 의심' 경고), 브릿지가 같은 검증 세션에 <b>재확인 요청을 최대 1회</b> 보낼 수 있어요(마감 임박·발송할 안전 구간 없음 등이면 안 보냄) — 그 파일의 지정 구간 원문을 되돌려 받아 경고 시점에 봉인해 둔 지문과 대조합니다. <b>전 항목이 일치해야 경고가 자동으로 사라지고</b>, 일부만 일치·불일치·무응답이면 경고가 남아요(검증자가 확인을 놓쳤다는 기록). 그 사이 파일이 바뀌었으면 '판정 불가'로 분류해 억울한 기록을 남기지 않아요. 이 카드는 그 재확인 기록의 열람 전용 — 어떤 판정도 바꾸지 않습니다. 추가 비용: 발송된 경고당 최대 Codex 호출 1회.", "When a cited file <b>shows no read trace</b> in that verification's log (the yellow evidence-suspicion warning), the bridge may send <b>at most one recheck request</b> to the same verifier session (skipped near the deadline or when no safe span can be sent) — asking it to return the raw bytes of a sealed span, compared against the fingerprint frozen at alert time. <b>The warning clears automatically only when every item matches</b>; partial matches, mismatches or no answer keep it (a record that the verifier missed the check). If the file changed in between, it's classed 'indeterminate' — no unfair record. This card is read-only and never changes any verdict. Extra cost: at most one Codex call per dispatched warning.")}</div>
      <div id="chList" style="margin-top:6px"></div>
    </div>
  </details>

  <details id="ruleCheckSec" class="backlog-fold" style="display:none">
    <summary class="sec accent-rose">${t("규칙 자가점검 — 내가 적은 규칙을 구현자가 지켰다고 스스로 적은 기록", "Rule Self-check — what the implementer wrote against your rules")} · <span class="sub2" id="rcSummary"></span></summary>
    <div class="card">
      <div class="hint">${t("체크리스트 옵션이 켜져 있으면 구현자는 답을 끝낼 때 규칙마다 '준수/위반/해당없음+근거' 한 줄을 적어야 합니다(안 적으면 규칙 원문을 다시 받고 돌아감). 하네스는 내용을 판정하지 않고 <b>적었는지만</b> 봅니다 — 아래는 최근 30턴의 자가 기록 집계(위반 표기는 허용·미기재=상한 해제로 끝난 턴). 판단은 사용자 몫입니다.", "With the checklist option on, the implementer must end each reply with one line per rule (complies/violated/n/a + reason); otherwise the rules are resent and the reply is bounced. The harness never judges content — only whether the lines exist. Below: the last 30 turns of self-reports (violated is allowed; missing = turn ended by the repeat cap). Judgment is yours.")}</div>
      <div id="rcList" style="margin-top:6px"></div>
    </div>
  </details>

  <details id="closeoutSec" class="backlog-fold" style="display:none">
    <summary class="sec accent-rose">${t("검증 상한 마감 기록 — 검증 횟수를 다 쓴 작업을 구현 담당이 어떻게 정리했는지", "Verification Cap Closeouts — how the implementer wrapped up work that used every verification round")} · <span class="sub2" id="coSummary"></span></summary>
    <div class="card">
      <div class="hint">${t("검증 횟수를 다 쓰면 구현 담당은 마지막 검증 지적을 <b>고친 것 · 반박해 닫은 것 · 보관함으로 옮긴 것 · 사용자 결정이 필요한 것</b>으로 나눠 이 기록으로 제출해요. 답 화면에는 요약 한 줄만 남고 자세한 내용은 여기 있어요. 이 기록은 <b>검증 통과가 아니에요</b> — 응답을 마칠 때 지금 상태로 다시 검사되고, 제출 뒤 파일이 바뀌거나 보관함·결정 목록이 바뀌면 다시 제출해야 끝나요.", "When every verification round is used, the implementer sorts the last findings into <b>fixed · rebutted and closed · moved to the parking lot · needs your decision</b> and submits this record. The reply shows only a one-line summary; the details are here. This record is <b>not a verification pass</b> — it is checked again against the current state when the reply finishes, and must be resubmitted if files change afterwards or the parking lot / decision list changes.")}</div>
      <div id="coList" style="margin-top:6px"></div>
    </div>
  </details>

  <details id="decisionsSec" class="backlog-fold" style="display:none">
    <summary class="sec accent-rose">${t("결정 장부 — 사용자가 정할 것", "Decision Ledger — for you to decide")} · <span class="sub2" id="dcSummary"></span></summary>
    <div class="card">
      <div class="hint">${t("구현자가 스스로 정할 수 없는 것만 여기 올라와요(제품 방향·위험 감수·범위). 각 항목의 <b>답하기</b> 줄 명령으로 고르거나 '네가 정해라'로 넘기면 다음 검증부터 반영돼요 — 이 카드는 읽기 전용(이 PC 로컬 장부).", "Only what the implementer cannot decide alone lands here (product direction, accepted risk, scope). Answer with the <b>answer</b> command in each item (choose, or delegate); it applies from the next verification — this card is read-only (local ledger).")}</div>
      <div id="dcList" style="margin-top:6px"></div>
    </div>
  </details>

  <details id="backlogSec" class="backlog-fold" style="display:none">
    <summary class="sec accent-rose">${t("검증 확장 제안·판단 대기 — 보관함", "Verification-expansion Proposals & Pending Judgments — parking lot")} <span class="sub2">${t("핵심 프로필 전용", "core profile only")}</span> · <span class="sub2" id="blSummary"></span></summary>
    <div class="card">
      <div class="hint">${t("<b>핵심 프로필 전용</b> — 무결성 프로필 검증에서는 지적이 여기로 유입되지 않아요(자동 등록·기록 규약 모두 핵심 전용 — 직접 명령으로 수동 등록만 가능). 검증이 낸 지적 중 <b>이번 작업 범위를 넘는 제안</b>(새 시나리오 방어·구조 재설계·커버리지 확장 등)이 여기 보관돼요 — 이론적 구멍을 계속 메우는 무한 검증 루프를 끊기 위한 주차장입니다(핵심 프로필 v2.4). <b>보관 항목엔 갚을 의무가 없고</b>, 채택할 때만 작업이 됩니다. 사용자 판단을 기다리도록 승격된 [주의] 항목도 여기에 함께 기록돼요. 즉시 고칠 자명한 보완([보완])은 애초에 여기 들어오지 않아요(그 루프에서 바로 반영). '검토 기한' 표시는 오래됐거나(30일+) 자주 재발견(3회+)된 항목 — 기한이 아니라 '채택 후보로 한번 살펴보라'는 환기예요.", "<b>Core profile only</b> — integrity-profile verifications never feed this parking lot (both auto-record and the recording protocol are core-only; manual CLI registration is the only other way in). Findings that go <b>beyond this work's scope</b> (new scenario hardening, redesign proposals, coverage expansion) are parked here — a parking lot that cuts the endless loop of patching theoretical holes (core profile v2.4). <b>Parked items carry no repayment duty</b>; they become work only when adopted. '[caution]' items escalated to await your judgment are also recorded here. Obvious mechanical notes ([notes]) never land here (they are applied in-loop). 'review due' marks old (30d+) or often-rediscovered (3×+) items — not a deadline, just a nudge to consider adoption.")}</div>
      <div id="blList" style="margin-top:6px"></div>
      <div class="hint">${t("처분은 CLI: <code>" + bridgeCmd("codex-bridge.js") + " backlog done|dismiss &lt;id&gt;</code> · 목록: <code>backlog list</code> · 이 카드는 읽기 전용(이 PC 로컬 장부)", "Dispose via CLI: <code>" + bridgeCmd("codex-bridge.js") + " backlog done|dismiss &lt;id&gt;</code> · list: <code>backlog list</code> · this card is read-only (local ledger of this PC)")}</div>
    </div>
  </details>

  </div><!-- /tab-verify -->
  <div id="tab-setup" class="tab-panel">
  <h2 class="sec claude"><span id="implRulesTitle">${t("Claude 규칙", "Claude Rules")}</span> <span class="to claude" id="implRulesTo">${t("→ Claude에게", "→ to Claude")}</span> <span class="sub2" id="implRulesDesc">${t("Claude가 지킬 행동규칙 — 검증과 별개", "Behavior rules Claude must follow — separate from verification")}</span></h2>
  <details id="movedRulesFold" class="backlog-fold" style="display:none"><summary class="sec" id="movedRulesSum"></summary><div class="card"><div class="hint">${t("이 문장들은 글로 시키지 않습니다 — 종료·판단 관문이 실제로 막고, 그 자리에서 알려줍니다.", "These sentences are no longer given as prose — the stop/judgment gates enforce them and say so on the spot.")}</div><div id="movedRulesList"></div></div></details>
  <div class="card">
    <div class="hint" id="slotNote" style="display:none;border-left:3px solid var(--vscode-charts-purple);padding-left:10px"></div>
    <div class="cblock claude">
      <div class="chead">${t("규칙", "Rules")} <span class="muted" style="font-weight:400">${t("· 기본 원칙 말고, 이 프로젝트에만 필요한 것", "· not the baseline — only what this project needs")}</span></div>
      <textarea id="cClaude" rows="3" placeholder="${t("예) 이 레포에선 ○○ 라이브러리·패턴 쓰지 마라&#10;예) 보고는 기술용어 빼고 예시로 정리해라&#10;예) 플랜 모드로 쓸 때: 영향받는 호출부·마이그레이션 순서를 플랜에 포함해라", "e.g.) Do not use the ○○ library/pattern in this repo&#10;e.g.) Report with examples, not jargon&#10;e.g.) In plan mode: include affected call sites & migration order in the plan")}"></textarea>
      <div class="rulemeta"><span class="rchip opt">${t("선택", "optional")}</span><span class="rchip">${t("⏎ 한 줄 = 규칙 1개", "⏎ one line = one rule")}</span><span class="rchip">${t("∅ 비우면 이 칸의 규칙만 안 붙음", "∅ empty = this box injects nothing")}</span></div>
      <div id="ckLive" role="status" aria-live="polite" style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden"></div>
      <label class="ck"><input type="checkbox" id="ckClaude" disabled> ${t("체크리스트 강제 — 각 규칙마다 [준수/위반+근거] 달게 함", "Enforce checklist — require [complies/violated + reason] per rule")}</label>
      <div class="hint">${t("☑ 켜짐 → 답변 끝에 <code>[계약점검] 1) 준수 — &lt;근거&gt; / 2) 위반 — &lt;근거&gt;</code> 형식으로 규칙별 자가보고를 강제 · ☐ 꺼짐 → 규칙 텍스트만 주입", "☑ on → forces a per-rule self-report block <code>[Contract Check] 1) complies — &lt;reason&gt;</code> at the end of each answer · ☐ off → injects rule text only")}</div>
    </div>
    <label class="ck verify"><span id="injectTimingLabel">${t("넣는 시점 — 이 규칙을 <b>언제</b> Claude에 넣을지", "Injection timing — <b>when</b> to inject these rules into Claude")}</span> <span id="planNow" class="nowbadge" style="display:none"></span>
      <span class="seg" id="segInject">
        <button type="button" data-im="off">${t("꺼짐<small>안 넣음</small>", "Off<small>never</small>")}</button><button type="button" data-im="plan">${t("플랜 모드<small>플랜 때만</small>", "Plan mode<small>plan only</small>")}</button><button type="button" data-im="always">${t("항상<small>매 턴</small>", "Always<small>every turn</small>")}</button>
      </span>
    </label>
    <div class="hint"><span class="ic" id="planModeHelp" title="${t("플랜 모드 = Claude Code에서 shift+Tab으로 켜는 '계획 먼저 세우기' 모드. '플랜 모드'를 고르면 그 모드로 일할 때만 이 규칙이 들어갑니다.", "Plan mode = Claude Code's plan-first mode (shift+Tab). Choosing 'Plan mode' injects these rules only while working in that mode.")}">ⓘ ${t("플랜 모드란?", "What is plan mode?")}</span> · <span class="ic" title="${t("'코드 변경 시'가 없는 이유: 코드 변경은 턴이 끝나야 아는 신호라, 턴 시작에 넣는 이 축에선 못 씁니다. 검증 모드와 무관한 별도 축이에요.", "Why no 'on code change' here: code changes are only known when a turn ends, so a turn-start injection can't use it. This axis is independent of verify mode.")}">ⓘ ${t("'코드 변경 시'가 없는 이유", "Why no 'on code change'?")}</span></div>
  </div>

  <h2 class="sec codex">${t("검증", "Verification")} <span class="to codex">→ Codex</span> <span class="sub2" id="verifyDesc">${t("Codex에게 검증받기 — 끄면 검증만 안 함(Claude 규칙은 별개)", "Get verified by Codex — turning this off only disables verification (Claude rules are separate)")}</span></h2>
  <div class="card">
    <div class="cblock codex">
      <div class="chead">${t("Codex 규칙", "Codex Rules")} <span class="muted" style="font-weight:400">${t("· 기본 검증원칙 말고, 이 프로젝트에서 특히 볼 것 · Codex 검증 때마다 붙음", "· not the baseline — what to focus on in this project · attached to every Codex verification")}</span></div>
      <textarea id="cCodex" rows="3" placeholder="${t("예) 동시성·레이스 컨디션을 중점으로 봐라&#10;예) 결제·정산은 중복 청구·반올림 오차·롤백까지 확인해라&#10;예) 단순 포맷·스타일 지적은 검증에서 빼라", "e.g.) Focus on concurrency & race conditions&#10;e.g.) For payments: check double-charging, rounding, rollback&#10;e.g.) Exclude pure formatting/style nits from verification")}"></textarea>
      <div class="rulemeta"><span class="rchip opt">${t("선택", "optional")}</span><span class="rchip">${t("⏎ 한 줄 = 규칙 1개", "⏎ one line = one rule")}</span><span class="rchip">${t("∅ 비우면 이 칸의 규칙만 안 붙음", "∅ empty = this box injects nothing")}</span></div>
      <label class="ck"><input type="checkbox" id="ckCodex" disabled> ${t("체크리스트 강제 — 검증 답에 규칙별 [준수/위반+근거] 달게 함", "Enforce checklist — require [complies/violated + reason] per rule in verification answers")}</label>
      <div class="hint">${t("☑ 켜짐 → Codex 검증 답에도 규칙별 <code>[계약점검]</code> 자가보고 강제 · ☐ 꺼짐 → 규칙 텍스트만 붙음", "☑ on → Codex answers must include a per-rule <code>[Contract Check]</code> self-report · ☐ off → rule text only")}</div>
    </div>
    <label class="ck verify">${t("검증 모드 — <b>언제</b> Codex 검증→보고를 강제할지", "Verify mode — <b>when</b> to force the Codex verify→report loop")}
      <span class="seg" id="segVerify">
        <button type="button" data-vm="off">${t("꺼짐<small>강제 안 함</small>", "Off<small>not forced</small>")}</button><button type="button" data-vm="code">${t("코드 변경 시<small>편집한 턴</small>", "On code change<small>edited turns</small>")}</button><button type="button" data-vm="plancode">${t("플랜 확정/코드 변경<small>플랜·편집 턴</small>", "Plan confirm/code<small>plan·edit turns</small>")}</button><button type="button" data-vm="always">${t("모든 턴<small>매 응답</small>", "Every turn<small>all replies</small>")}</button>
      </span>
    </label>
    <label class="ck verify">${t("검증 강도 — <b>어떻게</b> 검증할지 (P-12)", "Verify intensity — <b>how</b> to verify (P-12)")}
      <span class="seg" id="segProfile">
        <button type="button" data-vp="integrity">${t("무결성<small>넓게 탐색 (기본)</small>", "Integrity<small>wide search (default)</small>")}</button><button type="button" data-vp="core">${t("핵심<small>직접 영향 중심</small>", "Core<small>direct impact</small>")}</button>
      </span>
    </label>
    <div class="hfgrid">
      <div class="hfcol"><div class="hfhead">${t("무결성 — 기본", "Integrity — default")}</div>${t("관련 호출부·경합·회귀·문서까지 넓게 탐색", "Searches widely across call sites, races, regressions, and docs")}<div class="muted">${t("모든 결함 부재를 보증하지는 않음", "does not guarantee absence of all defects")}</div></div>
      <div class="hfcol core"><div class="hfhead">${t("핵심 — 직접 영향 중심", "Core — direct impact")}</div>${t("선언된 요구·직접 영향 중심으로 좁게·빠르게", "Focuses narrowly and quickly on the declared requirements and their direct impact")}<div class="muted">${t("범위 밖 잔여 위험이 남을 수 있고, 자동수정 차단은 없음 — 기계적 왕복 상한은 아래 '검증 왕복 상한'(기본 무제한)에서 별도 설정", "residual out-of-scope risk may remain, with no auto-fix blocking — a mechanical round-trip cap is available separately via 'Verification round cap' below (unlimited by default)")}</div></div>
    </div>
    <div class="hint">${t("핵심의 비차단 지적 세 갈래(v2.4):", "Core's three non-blocking finding lanes (v2.4):")} <span class="ftag warn">${t("[주의]", "[caution]")}</span>${t("보안·데이터 인접 — 재판단(지금 고침/승격해 보관함)", "security/data-adjacent — re-judged (fix now / escalate & park)")} <span class="ftag note">${t("[보완]", "[notes]")}</span>${t("자명·국소 — 그 루프에서 일괄+확인 1회", "obvious & local — batched in that loop + one confirmation")} <span class="ftag bl">${t("[백로그]", "[backlog]")}</span>${t("범위 밖 제안 — 보관함·갚을 의무 없음", "out-of-scope — parked, no repayment duty")}</div>
    <details class="hintfold"><summary>${t("ⓘ 전환하면 언제부터 적용되나", "ⓘ When does switching take effect")}</summary><div class="hint">${t("프로필·언어 선택은 이후 시작되는 검증(ask)부터 즉시 적용됩니다 — 이미 진행 중인 턴의 주입 지침은 바뀌지 않아 한 턴 안에서 규약이 섞일 수 있으니, 턴 전체 일관성이 필요하면 다음 프롬프트를 보내기 전에 전환하세요. 핵심으로 작업했다면 push·배포 전에 무결성 승격 검증 1회를 권장합니다.", "Profile/language choices apply immediately to verifications (asks) started afterwards — directives already injected into the current turn do not change, so protocols can mix within one turn; switch before your next prompt if you need whole-turn consistency. If you worked in Core, one Integrity escalation verification before push/deploy is recommended.")}</div></details>
    <div class="hint"><span class="ic" id="planConfirmHelp" title="${t("플랜 확정 = 플랜 모드(shift+Tab)에서 세운 계획을 확정·제출하는 그 턴(ExitPlanMode). 플랜 모드 '내내'가 아니라 확정하는 '순간'이에요. '플랜 확정/코드 변경'은 이 플랜 확정 턴이거나 파일을 바꾼 턴에 검증을 강제합니다.", "Plan confirm = the turn that submits the plan (ExitPlanMode) — the moment of confirming, not the whole plan mode. 'Plan confirm/code' forces verification on that turn or on file-changing turns.")}">ⓘ ${t("'플랜 확정'이 뭐야?", "What is 'plan confirm'?")}</span> · <span class="ic" title="${t("검증이 필요한 턴은 선택한 모드가 정해요. 모든 턴=매 답변, 코드 변경 시=파일을 만든/고친 턴, 플랜 확정/코드 변경=플랜을 확정했거나 파일을 고친 턴. 그 턴엔 Codex 검증 결과를 반영해 보고해야 끝낼 수 있어요.", "The selected mode decides which turns require verification. Every turn = all replies; on code change = turns that create/modify files; plan confirm/code = plan-confirm or file-changing turns. Those turns can only finish after reporting with Codex verification.")}">ⓘ ${t("언제 검증되나?", "When is it verified?")}</span></div>
    <label class="ck verify">${t("검증 왕복 상한 — 한 번의 지시(사용자 턴)당 검증을 몇 번까지 돌지", "Verification round cap — how many verify round-trips per instruction (user turn)")}
      <input id="vBudget" type="number" min="0" step="1" style="width:76px" placeholder="${t("무제한", "unlimited")}">
      <span class="muted" id="vBudgetNote" style="font-size:11.5px"></span>
    </label>
    <div class="hint" style="display:flex;gap:4px;flex-wrap:wrap;align-items:center"><span class="pfm">${t("빈값", "empty")} <b>${t("무제한(기본)", "unlimited (default)")}</b></span><span class="pfm">${t("숫자 n", "number n")} <b>${t("지시당 n회까지", "up to n per instruction")}</b></span><span class="pfm note">${t("마지막 회차", "final round")} <b>${t("예고 부착", "notice attached")}</b></span><span class="pfm bad">${t("초과", "beyond cap")} <b>${t("기계적 거부", "mechanically refused")}</b></span></div>
    <div class="hint" id="vbPresets" style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">${t("추천값:", "Suggested:")} <button type="button" data-vb="2">${t("소형 수정 · 2", "small fix · 2")}</button><button type="button" data-vb="3">${t("일상 개발 · 3 (권장)", "daily dev · 3 (recommended)")}</button><button type="button" data-vb="5">${t("대형·복잡 · 5", "large/complex · 5")}</button><button type="button" data-vb="0">${t("무제한 · 0", "unlimited · 0")}</button> <span class="muted">${t("클릭=자동 입력 — 직접 숫자를 적어도 돼요(저장 후 다음 지시부터)", "click to fill — manual entry works too (applies from the next instruction after saving)")}</span></div>
    <div id="envCard" class="hint" style="display:none;margin-top:6px;padding:7px;border:1px solid var(--vscode-widget-border,#555);border-radius:6px"></div>
    <div id="uwCard" class="hint" style="display:none;margin-top:6px;padding:7px;border:1px solid var(--vscode-widget-border,#555);border-radius:6px"></div>
    <details class="hintfold"><summary>${t("ⓘ 상한에 걸리면 어떻게 되나", "ⓘ What happens at the cap")}</summary><div class="hint">${t("마지막 검증 지적만 수용·처리 / 근거 있는 반박 / 영수증 있는 보관함 / 사용자 판단으로 나눕니다. 앞의 세 갈래는 구현 담당이 정리하고, 구현자가 대신 정할 수 없는 선택이 있을 때만 질문 하나로 묶습니다. 질문이 없어 자동 정리돼도 검증 통과는 아닙니다. 저장한 상한 변경은 다음 지시부터 적용되며, 내부 기록이 실패한 왕복은 '미집계'로 표시됩니다(절대 상한 아님 — 무제한일 땐 세지 않고 표시도 없음).", "Only the latest findings are split into accepted-and-handled, evidence-backed rebuttal, receipt-backed parking, or user decision. The implementer closes the first three and asks one combined question only for a choice it cannot make. Automatic triage is still not a verification pass. Saved cap changes apply from the next instruction; rounds with failed bookkeeping are shown as untracked (not an absolute cap — unlimited mode is not counted or shown).")}</div></details>
    <label class="ck verify">${t("트랙 — 구현·검증 흐름에 <b>정찰(영향 미리보기·관찰 일지)</b>을 더할지", "Track — add <b>recon (impact preview · field journal)</b> to the implement·verify flow")}
      <span class="seg" id="segScout">
        <button type="button" data-sm="off">${t("2트랙<small>구현↔검증 (기본)</small>", "2-track<small>implement↔verify (default)</small>")}</button><button type="button" data-sm="on">${t("3트랙<small>+정찰 (관찰)</small>", "3-track<small>+recon (advisory)</small>")}</button>
      </span>
    </label>
    <div class="hint"><span class="ic" title="${t("정찰(3트랙) = 4단계 흐름 — ①변경 감지(기계·AI 없음): 지금 고치는 파일+예전에 같이 바뀌던 파일 힌트 ②영향지도(정찰 AI 호출): 이 변경이 어디까지 번질지 미리보기 ③관찰 일지(자동·추가 LLM 없음): 검증을 지나며 맞은 것/틀린 것이 저절로 쌓임 ④확정 교범(👤 선택): 원할 때만 도장 찍어 저장소 문서로 — 안 써도 ①~③은 자동. 관찰(advisory) 중심 — 단 하나의 예외는 플랜 게이트(3트랙 기본 켜짐): 지도가 없거나 낡으면 플랜 확정 전에 먼저 지도를 요청(세션당 2회까지·이후 통과·언제든 끌 수 있음), 그 외에는 아무것도 막거나 강제하지 않음. 외부로 나가는 경로는 네 갈래 — Codex 검증 시(요청문+자동 동봉이 쓰시던 codex CLI 경유) / DeepSeek 키 등록 시(②의 꾸러미+연결 점검 1회, 키 등록=동의) / Claude 정찰 실행 시(같은 꾸러미가 쓰시던 Claude CLI 경유 — 별도 결제 없음 · 클로드-코덱스 모드의 기본 담당) / Codex 정찰 선택·실행 시(같은 꾸러미가 쓰시던 codex CLI 경유 — 검증과 분리된 독립 실행·계정 사용량 범위). 이 설정은 프로젝트별 저장.", "Recon (3-track) = a 4-step flow — ① change sensing (machine, no AI): files you're editing + hints of files that changed together before ② impact map (scout AI call): preview how far this change reaches ③ field journal (auto, no extra LLM): right/wrong accrues by itself through verification ④ field manual (👤 optional): stamp items into repo docs only when you want — ①–③ run without it. Advisory-centred — the one exception is the plan gate (on by default in 3-track): if the map is missing/stale it asks for a map before plan confirmation (up to 2×/session, then passes · can be turned off anytime); everything else blocks/forces nothing. Data leaves via four routes — whenever a Codex verification is sent (the request plus automatic attachments through your existing codex CLI) / with a DeepSeek key (②'s package plus one connection check; key registration = consent) / when the Claude scout runs (the same package via your existing Claude CLI — no separate billing · the default in Claude↔Codex mode) / when the Codex scout is selected and runs (the same package via your existing codex CLI — one independent run separate from verification, within your account usage). Saved per project.")}">ⓘ ${t("정찰이란? (4단계 흐름)", "What is recon? (the 4-step flow)")}</span></div>
    <div id="scoutApiLine" class="muted" style="display:none;font-size:11.5px;margin:4px 0 0 2px"></div>
    <div id="scoutArmRow" style="display:none;font-size:11.5px;margin:6px 0 0 2px"></div>
    <div id="mapModeRow" style="display:none;font-size:11.5px;margin:6px 0 0 2px"></div>
    <div id="intentBox" class="stagebox" style="display:none"></div>
    <div id="scoutBox" class="stagebox" style="display:none"></div>
    <div class="stagebox" id="stageBox">
      <div class="sbhead" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${t("↑ 위 검증을 켜면 <b>흐름 단계마다 '단계별 기본 원칙'</b>이 적용돼요", "↑ With verification on, the <b>stage baselines</b> apply at each step of the flow")} <span class="badge" id="sbStateBadge" style="margin-left:auto"><span class="muted" style="font-weight:400">${t("지금 검증", "verify now")}</span> <b id="sbState">—</b></span></div>
      <div class="hint" style="margin:2px 0 6px">${t("각 단계에 들어가는 문구는 아래 '단계별 기본 원칙'에서 편집해요", "Edit each step's text below in Stage Baselines")}</div>
      <div class="sbrow" id="sbTransmit"><span class="sbmark"></span><b id="sbTransmitText">${t("① Claude→Codex 넘길 때", "① When Claude hands off to Codex")}</b> ${t("· 전달 원칙", "· transmission principles")} <span class="who2 claude" id="sbImplWho">Claude</span> <span class="sbwhy"></span></div>
      <div class="sbrow" id="sbVerify"><span class="sbmark"></span><b>${t("② Codex가 검증할 때", "② When Codex verifies")}</b> ${t("· 검증 기본원칙 + Codex 규칙", "· verification baseline + Codex rules")} <span class="who2 codex">Codex</span> <span class="sbwhy"></span></div>
      <div class="sbrow" id="sbRejudge"><span class="sbmark"></span><b>${t("③ Codex 답을 되짚을 때", "③ When re-judging Codex's answer")}</b> ${t("· 재판단 원칙", "· re-judgment principles")} <span class="who2 claude" id="sbRejudgeWho">Claude</span> <span class="sbwhy"></span></div>
      <div class="sbrow" id="sbScout" style="display:none"><span class="sbmark"></span><b>${t("④ 정찰이 지도를 그릴 때", "④ When the scout draws a map")}</b> ${t("· 정찰 기본 원칙 (3트랙)", "· scout baseline (3-track)")} <span class="sbwhy"></span></div>
    </div>
  </div>
  <div id="cardHold" class="hint" style="display:none;color:var(--vscode-editorWarning-foreground, var(--vscode-errorForeground))"></div>
  <div class="row"><button id="saveC">${t("저장", "Save")}</button><button id="revertC" type="button" class="secondary" title="${t("저장하지 않은 계약 변경을 버리고 현재 모드의 저장값을 다시 불러옵니다", "Discard unsaved contract edits and reload the saved values for the current mode")}">${t("되돌리기", "Revert")}</button><span id="savedAt" class="muted">${t("· 위 Claude 규칙 · Codex 규칙 · 검증 모드를 함께 저장 (체크리스트 강제는 켜고 끄는 즉시 저장)", "· saves the Claude rules, Codex rules and verify mode together (checklist enforcement saves instantly on toggle)")}</span></div>

  <h2 class="sec accent-teal">${t("한눈에 보기", "At a Glance")} <span class="sub2">${t("누구에게 · 뭐가 · 언제 들어가나 — 지금 저장된 설정 기준 (저장하면 바뀐 곳이 깜빡여요)", "who gets what, and when — based on saved settings (changes flash on save)")}</span></h2>
  <section class="flowmap card" id="fmSection">
    <div class="fmlane">${t("구현·검증", "Implement · verify")} <span class="tag">${t("2·3트랙 공통", "2- and 3-track")}</span></div>
    <div class="flow">
      <div class="fnode rule" id="flowImplRules">${t("Claude<br>규칙", "Claude<br>rules")}</div>
      <div class="farrow" id="faInject"><span class="lbl">${t("넣는 시점", "inject when")}<br><b id="faInjectVal">${t("항상", "always")}</b></span><span class="ln"></span></div>
      <div class="fnode actor claude"><span class="mono c" id="flowImplMono">C</span><span id="flowImplName">Claude</span><small>${t("구현", "implement")}</small></div>
      <div class="farrow off" id="faVerify"><span class="lbl">${t("검증 맡김", "verify when")}<br><b id="faVerifyVal">${t("안 함", "off")}</b></span><span class="ln"></span></div>
      <div class="fnode actor codex"><span class="mono x">Cx</span>Codex<small>${t("검증", "verify")}</small></div>
    </div>
    <!-- 탐색(3트랙) 줄 — 검증 흐름과 별개 축이라 둘째 줄로 분리(일렬로 붙이면 '검증 후 탐색'으로 오독 — 사용자 지적).
         실제 흐름: Claude(하네스)가 증거 봉투를 꾸려 탐색자에게 보내고, 지도가 게시판(과 Claude)으로 돌아온다. -->
    <!-- [2026-10-18 사용자 요청] 수칙 줄 — 2·3트랙 공통. 누가(어느 회사)·어디서(대화/별도 1회 실행/사용자)·어떤 모델로 판단하고 결과가 어디로 가는지.
         회사·모델 글자는 renderRulesMap(d)가 채운다(정리 담당 회사=브릿지 curatorArmView — 실행과 같은 함수). -->
    <div class="rfmap" id="rulesMap">
      <div class="fmlane">${t("수칙", "Rules")} <span class="tag">${t("2·3트랙 공통", "2- and 3-track")}</span> <span class="muted" style="font-weight:400">${t("누가 · 어디서 판단하고 누가 정하나", "who judges where, and who decides")}</span> <button type="button" class="secondary" id="rfmGuide" style="margin-left:auto;font-size:11px;padding:2px 8px">${t("📖 수칙 흐름 자세히 보기 (새탭)", "📖 Rules flow in detail (new tab)")}</button></div>
      <div class="rfgrid">
        <div class="fnode src" style="grid-column:1;grid-row:1">${t("🗣 사용자 말", "🗣 Your words")}<small>${t("대화에서 하신 말", "said in the chat")}</small></div>
        <div class="farrow" style="grid-column:2;grid-row:1" title="${t("검증이 통과하거나 왕복 상한에 닿아 한 묶음이 끝날 때(최소 10분 간격) 모아 둔 말을 살펴봐요.", "When a verification bundle closes (pass or round cap; at least 10 minutes apart) the collected words are looked at.")}"><span class="lbl">${t("검증 묶음이<br><b>끝날 때</b>", "when a verify bundle<br><b>closes</b>")}</span><span class="ln"></span></div>
        <div class="fnode helper" style="grid-column:3;grid-row:1" id="rfmCls" title="${t("구현 대화가 직접 하지 않아요 — 그 말이 나온 대화와 같은 회사의 별도 1회 실행이 성격만 나눠요(어디에도 직접 쓰지 않음).", "Not done by the implementer chat itself — a separate one-off run of the same company as the chat the words came from only sorts them (writes nothing anywhere).")}">${t("⚙ 분류", "⚙ Classify")}<small class="who" id="rfmClsWho">–</small><small id="rfmClsModel"></small></div>
        <div class="farrow" style="grid-column:4;grid-row:1" title="${t("같은 프로젝트에서 같은 회사의 구현 대화가 다음 사용자 차례에 받아요(원래 대화로만 가는 것은 아니에요). 두 번 받고도 판단하지 않으면 '구현 담당 미처리'로 끝나요. '일하는 방식'에 관한 말은 대시보드 알림만, '다시 강조'는 자료로만 가요.", "The implementer chat of the same company in this project receives it on the next user turn (not necessarily the original chat). If it receives it twice without deciding, it ends as 'left undecided'. Words about working style only become a dashboard notice; re-emphasis goes as material only.")}"><span class="lbl">${t("판정 기준 후보만<br><b>다음 차례에</b>", "boundary candidates<br><b>next turn</b>")}</span><span class="ln"></span></div>
        <div class="fnode actor claude" style="grid-column:5;grid-row:1" id="rfmImpl">${t("🧑 구현 대화", "🧑 Implementer chat")}<small>${t("올림 / 안 올림", "raise / skip")}</small><small class="who" id="rfmImplWho">–</small></div>
        <div class="farrow" style="grid-column:6;grid-row:1"><span class="lbl">${t("올린 것만", "raised only")}</span><span class="ln"></span></div>
        <div class="fnode src" style="grid-column:1;grid-row:2">${t("📒 검증 장부", "📒 Verify ledgers")}<small>${t("반복 지적·미사용 수칙", "repeats · unused rules")}</small></div>
        <div class="farrow" style="grid-column:2;grid-row:2" id="rfmCurWhen"><span class="lbl">${t("조건이<br><b>차면</b>", "when conditions<br><b>are met</b>")}</span><span class="ln"></span></div>
        <div class="fnode helper" style="grid-column:3;grid-row:2" id="rfmCur" title="${t("구현 대화·검증 대화가 아니라 별도 1회 실행이에요. 장부만 읽고 수칙 넣기·빼기를 제안할 뿐, 수칙서를 바꾸지 않아요. 신호가 없거나 같은 입력이면 부르지 않아요.", "Not the implementer or verifier chat — a separate one-off run. It reads ledgers only and proposes adding/removing rules; it never changes the rulebook. No signal or the same input = not called.")}">${t("⚙ 정리 담당", "⚙ Curator")}<small class="who" id="rfmCurWho">–</small><small id="rfmCurSrc"></small></div>
        <div class="farrow" style="grid-column:4 / span 3;grid-row:2"><span class="lbl">${t("넣기·빼기<br><b>제안</b>", "add / remove<br><b>proposals</b>")}</span><span class="ln"></span></div>
        <div class="rfstack" style="grid-column:7;grid-row:1 / span 2">
          <div class="fnode box">${t("📥 제안함", "📥 Proposals")}<small>${t("승인 대기", "awaiting you")}</small></div>
          <div class="rfdown">${t("↓ 👤 사용자 도장", "↓ 👤 your stamp")}</div>
          <div class="fnode rule">${t("📘 수칙서", "📘 Rulebook")}<small>${t("사용자만 바꿈", "only you change it")}</small></div>
        </div>
        <div class="fnode rule" style="grid-column:1;grid-row:3">${t("📘 승인된 수칙", "📘 Approved rules")}<small>${t("항상 적용분은 그대로", "always-on ones as is")}</small></div>
        <div class="farrow" style="grid-column:2;grid-row:3"><span class="lbl">${t("검증<br><b>요청마다</b>", "every verify<br><b>request</b>")}</span><span class="ln"></span></div>
        <div class="fnode helper" style="grid-column:3;grid-row:3" id="rfmSel" title="${t("'관련될 때만 적용되는 수칙' 중 이번 작업에 맞는 것만 골라요 — 그 차례 구현 담당과 같은 회사의 별도 1회 실행. 그 칸이 비어 있으면 실행하지 않아요.", "Picks only the 'apply when relevant' rules that fit this work — a separate one-off run of the same company as that turn's implementer. Not run when that box is empty.")}">${t("⚙ 서고 선별", "⚙ Rule selection")}<small class="who" id="rfmSelWho">–</small><small id="rfmSelModel"></small></div>
        <div class="farrow" style="grid-column:4;grid-row:3"><span class="lbl">${t("관련분만<br><b>함께 보냄</b>", "relevant ones<br><b>attached</b>")}</span><span class="ln"></span></div>
        <div class="fnode actor codex" style="grid-column:5;grid-row:3">${t("🔍 검증 대화", "🔍 Verifier chat")}<small>${t("이 기준으로 판정", "judges by them")}</small><small class="who">${t("Codex · 검증 두뇌 설정", "Codex · verify brain")}</small></div>
      </div>
      <div class="rflegend">${t("🧑 대화 = 사람과 주고받는 세션(구현 담당·검증 담당) · ⚙ 별도 1회 실행 = 대화가 아닌 한 번짜리 실행 — 구현·검증 대화에 끼어들지 않고 결과만 장부에 남겨요 · 👤 수칙서는 사용자 도장으로만 바뀌어요 · 구현 대화에도 승인된 수칙이 '알림'으로 가지만 판정은 검증 대화가 해요", "🧑 chat = a session you talk with (implementer, verifier) · ⚙ separate one-off run = not a chat; a single run that never joins the implementer/verifier chats and only leaves results in the ledgers · 👤 the rulebook changes only with your stamp · the implementer chat also receives approved rules as a notice, but the verifier chat does the judging")}</div>
    </div>
    <div class="flow" id="scoutFlow" style="display:none;margin-top:9px;border-top:1px dashed var(--vscode-panel-border);padding-top:9px">
      <div class="fmlane">${t("정찰", "Recon")} <span class="tag">${t("3트랙만", "3-track only")}</span></div>
      <div class="fnode actor claude"><span class="mono c">C</span><span id="scoutImplName">Claude</span><small>${t("증거 봉투 꾸림", "packs evidence")}</small></div>
      <div class="farrow" id="faScout"><span class="lbl">${t("정찰(3트랙)", "recon (3-track)")}<br><b id="faScoutVal">${t("직접/자동 지시 실행 시", "on direct/auto-directive runs")}</b></span><span class="ln"></span></div>
      <div class="fnode actor scout" id="fnScout"><span class="mono s">S</span>${t("정찰자", "Scout")}<small>${t("영향지도 ⚡LLM", "impact map ⚡LLM")}</small></div>
      <div class="farrow"><span class="lbl">${t("지도 반환", "returns map")}<br><b>${t("게시판+Claude", "board + Claude")}</b></span><span class="ln"></span></div>
      <div class="fnode rule">${t("영향지도<br>게시판", "impact-map<br>board")}</div>
    </div>
    <div class="dirtyhint" id="dirtyHint" style="display:none">${t("● 토글을 바꿨어요 — <b>저장</b>해야 실제로 적용됩니다", "● Toggles changed — press <b>Save</b> to actually apply")}</div>
  </section>

  </div><!-- /tab-setup -->
  <div id="tab-sessions" class="tab-panel">
  <h2 class="sec base accent-rose">${t("Codex 세션 연결", "Codex Session Link")} <span class="sub2" id="cwsLabel">${t("첫 발화로 식별", "identified by first message")}</span></h2>
  <div id="verifierInheritance" class="modeinherit" style="display:none"><span id="verifierInheritanceText"></span> <button type="button" id="resetModeVerifier" class="secondary" style="display:none;margin-left:6px">${t("Claude 모드 검증 세션으로 되돌리기", "Return to Claude-mode verifier")}</button></div>
  <div id="cands"></div>
  <div id="hiddenWrap"></div>
  </div><!-- /tab-sessions -->
  <section id="tab-map" class="tab-panel">
  <h2 class="sec accent-teal">Project MAP <span class="sub2">${t("3트랙 지도 운영 현황 — 상태·자동 보강·선택 대기·비용", "3-track map operations — state · auto-enrichment · pending choices · costs")}</span></h2>
  <div class="muted" id="mapPanelOff" style="display:none">${t("2트랙에서는 지도를 쓰지 않아요 — '검증 설정'에서 3트랙을 켜면 여기가 채워져요.", "2-track does not use maps — turn on 3-track in Verify Setup to fill this panel.")}</div>
      <div class="map-ops-card" id="provCard" style="display:none"><!-- 경위 v2 2차 — 트랙 무관(2트랙 수확도 대상)이라 scoutImpact 밖 -->
        <h4>${t("왜-이렇게-됐나 색인 — 자동 등재", "Why-it-became-this index — automatic entries")}</h4>
        <p class="muted">${t("검증에서 확정된 결정이 자동으로 실리는 목록이에요. 참고 표시일 뿐 아무것도 강제하지 않으며, 원문이 바뀌면 스스로 빠집니다. 잘못 실렸으면 숨길 수 있고 언제든 되돌릴 수 있어요.", "Decisions confirmed through verification are listed here automatically. It is reference-only, enforces nothing, and drops out by itself when the source text changes. You can hide wrong entries and undo anytime.")}</p>
        <div id="provAutoRows" class="map-ops-lines"></div>
        <div id="provTombRows" class="map-ops-lines"></div>
      </div>
      <div id="scoutImpact" style="display:none">
        <div id="mapOps">
          <h3 class="chart-h" style="margin-top:12px">${t("Project MAP 운영 현황", "Project MAP operations")}</h3>
          <div class="map-ops-card">
            <h4>${t("1. 현재 지도 상태", "1. Current map state")}</h4>
            <p id="mapCurrentStatus" class="muted"></p>
            <div id="mapCurrentHealth" class="stat-cards">
              <div class="stat-card s-blue"><div class="stat-num" id="mcTotal">–</div><div class="stat-lbl">${t("현재 확인 대상", "items checked now")}</div></div>
              <div class="stat-card s-green"><div class="stat-num" id="mcFresh">–</div><div class="stat-lbl">${t("최신 근거", "current evidence")}</div></div>
              <div class="stat-card s-orange"><div class="stat-num" id="mcStale">–</div><div class="stat-lbl">${t("근거 파일이 바뀌어 갱신 필요", "source files changed — refresh needed")}</div></div>
              <div class="stat-card s-purple"><div class="stat-num" id="mcUnknown">–</div><div class="stat-lbl">${t("현재 확인할 자료 부족", "not enough evidence to check now")}</div></div>
              <div class="stat-card s-orange"><div class="stat-num" id="mcDegraded">–</div><div class="stat-lbl">${t("검증 근거가 맞지 않아 임시 제외", "temporarily excluded because verification evidence does not match")}</div></div>
            </div>
          </div>
          <div class="map-ops-card">
            <h4>${t("2. 최근 자동 의미 보강", "2. Recent automatic semantic enrichment")}</h4>
            <div class="stat-cards">
              <div class="stat-card s-green"><div class="stat-num" id="maCompletion">–</div><div class="stat-lbl">${t("사람 확인 없이 끝난 고유 작업 묶음", "unique job groups finished without human review")}</div></div>
              <div class="stat-card s-blue"><div class="stat-num" id="maJobs">–</div><div class="stat-lbl">${t("고유 작업 묶음", "unique job groups")}</div></div>
              <div class="stat-card s-purple"><div class="stat-num" id="maRuns">–</div><div class="stat-lbl">${t("관찰된 실행", "observed runs")}</div></div>
              <div class="stat-card s-orange"><div class="stat-num" id="maPairs">–</div><div class="stat-lbl">${t("시작·종료 기록이 모두 있는 실행", "runs with both start and terminal records")}</div></div>
            </div>
            <div id="mapAutoStates" class="map-ops-lines"></div>
            <p class="muted">${t("자동 완료 비율은 지도 정확도나 수정 항목 성공률이 아니라, 시작한 고유 작업 묶음이 사람 확인 없이 종결됐는지를 보여줍니다. 종료 기록 없음은 실제 중단 확정이 아니라 마지막 통계 기록이 없다는 뜻입니다.", "The automatic completion ratio is not map accuracy or per-edit success. It shows whether started unique job groups finished without human review. A missing terminal record does not prove interruption; it means the last statistics record is absent.")}</p>
          </div>
          <div class="map-ops-card">
            <h4>${t("3. 현재 선택·복구 대기", "3. Current choices and recovery")}</h4>
            <div class="stat-cards">
              <div class="stat-card s-orange"><div class="stat-num" id="miChoices">–</div><div class="stat-lbl">${t("사용자 선택 대기", "waiting for a user choice")}</div></div>
              <div class="stat-card s-purple"><div class="stat-num" id="miRetry">–</div><div class="stat-lbl">${t("명시 재시도 대기", "waiting for explicit retry")}</div></div>
              <div class="stat-card s-orange"><div class="stat-num" id="miRecovery">–</div><div class="stat-lbl">${t("손상 복구 필요", "corruption recovery needed")}</div></div>
              <div class="stat-card s-blue"><div class="stat-num" id="miInvestigations">–</div><div class="stat-lbl">${t("조사 정보", "investigation notes")}</div></div>
            </div>
            <p class="muted">${t("현재 스냅샷이며 자동 완료 비율의 분자·분모에는 넣지 않습니다.", "This is a current snapshot and is not included in the automatic completion numerator or denominator.")}</p>
          </div>
          <div class="map-ops-card">
            <h4>${t("4. 목적별 외부 호출·사용량", "4. External calls and usage by purpose")}</h4>
            <div id="mapUsageRows" class="map-ops-lines"></div>
          </div>
          <div class="map-ops-card">
            <h4>${t("5. 자료 범위와 한계", "5. Data coverage and limits")}</h4>
            <div id="mapCoverageRows" class="map-ops-lines"></div>
            <p class="muted">${t("화면은 최근 28일, 원장은 60일 보존합니다. 로컬에서 기록에 성공한 사건만 보여주며 서비스 청구서와 다를 수 있습니다. 토큰 합은 실제 토큰을 확인할 수 있었던 호출만 포함합니다.", "The screen covers the last 28 days and the logs are kept for 60 days. Only events successfully recorded locally are shown, so this can differ from a service bill. Token totals include only calls whose real token counts were available.")}</p>
          </div>
        </div>
        <div id="scoutSignals">
          <h3 class="chart-h" style="margin-top:12px">${t("3트랙 기여 — 정찰이 검증에 실제로 보탠 것 (관찰 신호 · 누적)", "3-track contribution — what recon actually fed into verification (observed signals · cumulative)")}</h3>
          <div class="stat-cards">
            <div class="stat-card s-blue"><div class="stat-num" id="siProposed">–</div><div class="stat-lbl">${t("지도가 발견해 기억에 올린 결합", "couplings maps discovered & remembered")}</div></div>
            <div class="stat-card s-orange"><div class="stat-num" id="siAttached">–</div><div class="stat-lbl">${t("다음 지도 자료에 실려 재사용된 횟수", "times re-fed into the next map's material")}</div></div>
            <div class="stat-card s-green"><div class="stat-num" id="siConfirmed">–</div><div class="stat-lbl">${t("검증·사용자가 실제 확인(신뢰 승격 재료)", "actually confirmed by verify/user")}</div></div>
            <div class="stat-card s-purple"><div class="stat-num" id="siGuard">–</div><div class="stat-lbl">${t("틀림 판명(재실수 방지 각주행) · 복권", "judged wrong (mistake guard) · rehabilitated")}</div></div>
          </div>
          <div class="muted" style="font-size:11px">${t("ⓘ 정직 고지: 이건 '2트랙이었다면 놓쳤을 것'의 증명이 아니라, 정찰→검증→기억 루프가 실제로 돌았는지의 관찰 신호예요. '검증 지적이 동봉 지도를 짚었는지' 대조와 '게이트 차단→플랜 수정' 추적은 기록을 새로 심어야 해서 후속입니다.", "ⓘ Honest note: this doesn't prove 'what 2-track would have missed' — it observes whether the recon→verify→memory loop actually ran. Matching verify findings against attached maps, and gate-block→plan-change tracking, need new recording and come later.")}</div>
        </div>
      </div>
  </section>

  <section id="tab-stats" class="tab-panel">
    <h2 class="sec base accent-yellow">${t("검증 통계", "Verify Stats")} <span class="sub2">${t("이 폴더에서 코덱스 검증이 어떻게 흘러왔는지 — 최근 흐름·통과율·막고 풀린 전환", "how Codex verification has gone in this folder — recent flow · pass rate · fail→pass turnarounds")}</span></h2>
    <div id="statsEmpty" class="muted" style="display:none">${t("아직 이 폴더에 검증 기록이 없어요. 검증이 쌓이면 여기에 통계가 보여요.", "No verification records in this folder yet. Stats appear here as verifications accumulate.")}</div>
    <div id="statsBody" class="card" style="display:none">
      <div class="stat-cards">
        <div class="stat-card s-blue"><div class="stat-num" id="st7total">–</div><div class="stat-lbl">${t("최근 7일 검증", "verifications (7d)")}</div></div>
        <div class="stat-card s-green"><div class="stat-num" id="st7pass">–</div><div class="stat-lbl">${t("완전통과율 (7일)", "clean pass rate (7d)")}</div></div>
        <div class="stat-card s-orange"><div class="stat-num" id="st7touch">–</div><div class="stat-lbl">${t("보완이상 비율 (7일)", "notes-or-worse (7d)")}</div></div>
        <div class="stat-card s-purple"><div class="stat-num" id="st7res">–</div><div class="stat-lbl">${t("실패·보류→통과 전환 (7일)", "fail/hold→pass turnarounds (7d)")}</div></div>
      </div>
      <div class="stat-chart">
        <div class="chart-box">
          <h3 class="chart-h">${t("최근 28일 검증 결과 분포", "Verdict distribution (28d)")}</h3>
          <div class="donut-wrap"><svg id="donut" viewBox="0 0 120 120" width="140" height="140" aria-label="${t("검증 결과 분포", "verdict distribution")}"></svg><div id="donutTotal" class="donut-center"></div></div>
        </div>
        <div id="donutLegend" class="legend"></div>
      </div>
      <div class="stat-chart">
        <div class="chart-box wide">
          <h3 class="chart-h">${t("최근 14일 검증 추이", "14-day trend")} <span class="muted">${t("(아래부터 완전통과·통과보완·보류·실패·표지누락 5색, 높이=24시간 구간별 검증량)", "(bottom-up: pass·pass(notes)·hold·fail·no-verdict, height = verifications per 24h window)")}</span></h3>
          <div id="trendBars" class="trend-bars"></div>
        </div>
      </div>
      <div class="stat-chart">
        <div class="chart-box wide">
          <h3 class="chart-h">${t("검증 활동", "Verification activity")} <span class="muted">${t("(최근 4주 · 세로 요일 / 가로 0~23시 · 색이 진할수록 그 시간대 검증이 많음 — 아래 범례)", "(last 4 weeks · rows = weekday, columns = hour 0–23 · darker = more verifications — legend below)")}</span></h3>
          <div id="heat" class="heatmap"></div>
        </div>
      </div>
      <div class="stat-chart">
        <div class="chart-box wide">
          <h3 class="chart-h">${t("연결된 코덱스 세션 토큰", "Linked Codex session tokens")} <span class="muted">${t("(이 검증 대화 세션의 누적 사용량 · 참고)", "(cumulative usage of the linked verify session · reference)")}</span></h3>
          <div id="tokCards" class="stat-cards"></div>
          <p class="muted" id="tokNote"></p>
        </div>
        <div class="chart-box wide">
          <h3 class="chart-h"><span id="workTokenTitle">${t("클로드 작업 토큰", "Claude work tokens")}</span> <span class="muted" id="workTokenSub">${t("(이 폴더 · 최근 28일 · 검증과 별개인 작업 비용)", "(this folder · last 28d · work cost, separate from verification)")}</span></h3>
          <div id="claudeTokCards" class="stat-cards"></div>
          <p class="muted" id="claudeTokNote"></p>
        </div>
      </div>
      <div class="stat-chart">
        <div class="chart-box wide">
          <h3 class="chart-h">${t("모델·추론강도별 검증 토큰", "Verify tokens by model·effort")} <span class="muted">${t("(최근 28일 · 이 검증 1회분 합 · rollout 마지막 턴 기준 근사)", "(28d · per-verification token sums · approx. from last rollout turn)")}</span></h3>
          <div id="byModelBars"></div>
        </div>
        <div class="chart-box wide">
          <h3 class="chart-h">${t("검증모드별", "By verify mode")} <span class="muted">${t("(최근 28일 · 검증을 띄운 모드 플랜/코드/올웨이즈)", "(28d · which mode triggered the verification)")}</span></h3>
          <div id="byModeBars"></div>
        </div>
      </div>
      <div class="stat-chart">
        <div class="chart-box wide">
          <h3 class="chart-h">${t("프로젝트별 검증 비교", "Per-project comparison")} <span class="muted">${t("(최근 28일 · 모든 폴더 · 이 폴더 통계와 별개 · 막대=검증 건수, 완전통과율 병기)", "(28d · all folders · separate from this folder's stats · bar = count, clean-pass % alongside)")}</span></h3>
          <div id="projectBars"></div>
        </div>
      </div>
      <div class="stat-chart">
        <div class="chart-box wide">
          <h3 class="chart-h">${t("검증 강도 프로필 효과", "Verify profile effect")} <span class="muted">${t("(최근 28일 · 실효 판정 기준 · 로컬 관찰 통계(best-effort) — 감사 기록 아님)", "(28d · effective verdicts · local best-effort observation — not an audit log)")}</span></h3>
          <div id="profileEffect"></div>
          <p class="muted" id="escalationHint"></p>
        </div>
      </div>
      <p class="muted" id="statsNote"></p>
    </div>
  </section>
  <section id="tab-adv" class="tab-panel">
    <h2 class="sec accent-teal">${t("화면 색상 테마", "Color Theme")} <span class="sub2">${t("두 색감이 교차하는 12가지 조합 — 전역 설정(모든 프로젝트·창 공통)", "12 two-tone pairings — global (all projects & windows)")}</span></h2>
    <div class="card">
      <div class="hint">${t("기본은 다크 그레이 2색이에요. 파스텔 10종은 서로 어울리는 두 색이 사이드바와 본문에서 교차하고, '컬러풀'은 지금까지의 여러 색 조합 그대로예요. 누르면 바로 적용·저장됩니다.", "Default is two dark grays. The 10 pastels pair two matching colors across the sidebar and body; 'Colorful' keeps the classic multi-color look. Click to apply & save instantly.")}</div>
      <div id="themeGrid" class="theme-grid">${UI_THEMES.map((th) => `<button type="button" class="thbtn" data-theme="${th.id}" title="${EN ? th.en : th.ko}"><span class="thsw" style="background:${th.id === "colorful" ? "linear-gradient(105deg,#4fc1ff 0 25%,#89d185 25% 50%,#d18fb0 50% 75%,#e2c08d 75% 100%)" : `linear-gradient(105deg,${th.a} 0 50%,${th.b} 50% 100%)`}"></span><span class="thname">${EN ? th.en : th.ko}</span></button>`).join("")}</div>
    </div>
    <h2 class="sec base accent-yellow">${t("고급설정", "Advanced Settings")} <span class="sub2">${t("별도 1회 실행 도우미(수칙 분류·서고 선별·정리 담당 · 3트랙의 정찰·의미 보강)가 쓰는 키·모델 — 전역 설정(모든 프로젝트 공통)", "keys & models used by the separate one-off helper runs (rule classification · rule selection · curator · 3-track recon & enrichment) — global (shared by all projects)")}</span></h2>
    <div class="card">
      <div class="chead">${t("DeepSeek API 키", "DeepSeek API key")} <span class="muted" style="font-weight:400">${t("· 3트랙에서 탐색 담당·의미 보강 담당을 DeepSeek 으로 고를 때만 필요(3트랙에서는 정리 담당도 탐색 담당을 따름 · 2트랙에서는 쓰이지 않음) — 키 없이도 변경 감지와 모드 기본 담당(클로드-코덱스=Claude 정찰·별도 과금 없음 / 코덱스-코덱스=Codex 정찰)의 영향지도는 동작해요", "· only needed when you pick DeepSeek as the scout or the enrichment provider in 3-track (in 3-track the curator follows the scout too · never used in 2-track) — change sensing and impact maps by the mode's default scout (Claude↔Codex = Claude scout, no separate billing / Codex↔Codex = Codex scout) work without it")}</span></div>
      <div class="hint">${t("키는 이 컴퓨터의 브릿지 홈(<code>~/.codex-bridge/deepseek.json</code>)에만 저장되고 저장소(GitHub)에는 절대 들어가지 않아요. 자료 꾸러미 전송은 <b>지도 생성이 실행될 때만</b> 일어나요 — 당신이 직접 실행하거나, <b>키 등록=동의 모델</b>에 따라 3트랙 자동 지시를 받은 구현 담당(운용 모드에 따라 Claude 또는 구현 Codex)이 실행(조건: 지도가 없거나 낡았을 때 그 상태에 1회 지시 — 확장·훅 자체는 전송하지 않음). <b>연결 점검</b>(꾸러미 아님 — 접속 확인용 요청 1회)은 탐색 담당을 DeepSeek 으로 새로 고를 때만 보내요. 의미 보강·정리 담당을 DeepSeek 이 맡을 때 보내는 것은 PRIVACY 에 따로 적혀 있어요. 대시보드를 보는 것만으로는 전송 없음. 발동 조건과 전송·제외 내용은 PRIVACY에 명시돼 있어요.", "The key is stored only in this machine's bridge home (<code>~/.codex-bridge/deepseek.json</code>) and never enters the repo (GitHub). The evidence package is sent <b>only when map generation runs</b> — you run it directly, or under the <b>key-registration=consent model</b> the implementer of the current mode (Claude, or an implementer Codex) runs it on the 3-track auto-directive (issued once per missing/stale-map state — the extension/hooks themselves never transmit). The <b>connection check</b> (not a package — a single reachability request) is sent only when you newly pick DeepSeek as the scout. What is sent when DeepSeek handles enrichment or curation is listed separately in PRIVACY. Viewing the dashboard sends nothing. Trigger conditions and what is sent/excluded are documented in PRIVACY.")}</div>
      <div class="row" style="margin-top:8px">
        <input type="password" id="dsKey" placeholder="sk-..." style="flex:1;min-width:220px" autocomplete="off" />
        <button id="dsSave">${t("저장", "Save")}</button>
        <button id="dsClear" class="secondary">${t("키 삭제", "Remove key")}</button>
      </div>
      <div class="hint" id="dsState" style="margin-top:6px"></div>
      <div class="hint" id="dsUse" style="margin-top:4px"></div>
    </div>
    <div class="card">
      <div class="chead">${t("Codex 정찰 모델·추론 강도", "Codex scout model · reasoning effort")} <span class="muted" style="font-weight:400">${t("· Codex 가 맡는 별도 1회 실행 전부에 함께 적용 — 수칙 쪽(2·3트랙): Codex 대화에서 나온 말의 분류 · Codex 차례의 서고 선별 · 정리 담당(코덱스-코덱스 모드의 2트랙, 또는 3트랙에서 탐색 담당=Codex) / 3트랙 쪽: 정찰(탐색 담당=Codex) · 의미 보강(정밀형·자동형의 Codex 쪽 — 판정 단계와 준비 점검 포함 · 기본형·경제형이어도 결과가 부딪치거나 판정이 필요한 항목은 Codex 가 해소 판정). 따로 나뉜 설정은 없어요. 검증 대화의 두뇌 설정과는 별개예요(도우미는 싸게, 검증은 강하게 조합 가능 · 단 여기를 낮추면 위 Codex 도우미가 모두 같이 낮아져요)", "· shared by every separate one-off run Codex does — rules side (2- and 3-track): classifying words from a Codex chat · rule selection on a Codex turn · the curator (2-track in Codex↔Codex mode, or 3-track with scout = Codex) / 3-track side: scouting (scout = Codex) · enrichment (Precision and the Codex side of Auto — incl. the adjudication step and readiness check · even in Default/Economy, Codex adjudicates conflicting results or items needing a ruling). There are no separate settings. Separate from the verifier chat's brain settings (cheap helpers + strong verifier is a valid combo — but lowering this lowers every Codex helper above)")}</span></div>
      <div class="hint">${t("전역 설정(모든 프로젝트 공통)이고 이 컴퓨터의 브릿지 홈(<code>~/.codex-bridge/scout-codex.json</code>)에만 저장돼요 — 비밀값이 아니라 모델 이름과 추론 강도뿐이에요. <b>'기본'=쓰시는 codex 기본값 그대로</b>(아무것도 안 바꿈). 목록은 검증 두뇌 설정과 같은 계정 캐시에서 와요 — 저장해 둔 값이 목록에서 사라져도 '저장된 값' 항목으로 보존돼 조용히 바뀌지 않아요.", "Global (shared by all projects), stored only in this machine's bridge home (<code>~/.codex-bridge/scout-codex.json</code>) — not a secret: just a model name and a reasoning effort. <b>'Default' = your codex defaults as-is</b> (changes nothing). The list comes from the same account cache as the verification brain settings — a saved value missing from the list is kept as a 'saved value' entry, never silently changed.")}</div>
      <div class="mrow" style="margin-top:8px"><span class="mlbl">${t("모델", "Model")}</span>
        <select id="scModel" title="${t("Codex 정찰이 쓸 모델 — 계정에서 받은 목록(비우면 codex 기본값)", "Model the Codex scout uses — list from your account (empty = codex default)")}"></select>
      </div>
      <div class="mrow"><span class="mlbl">${t("추론 강도", "Reasoning")}</span>
        <span id="scSeg" class="seg"></span>
      </div>
      <div class="row" style="margin-top:8px">
        <button id="scSave">${t("저장", "Save")}</button>
        <button id="scClear" class="secondary">${t("초기화", "Reset")}</button>
      </div>
      <div class="hint" id="scState" style="margin-top:6px"></div>
      <div class="hint" id="scUse" style="margin-top:4px"></div>
    </div>
  <details class="card baseline" id="baseDetails" style="margin-top:10px">
    <summary style="cursor:pointer;font-weight:600;font-size:13px">${t("단계별 기본 원칙", "Stage Baselines")} <span class="fixedbadge">${t("고정 기준 · 기본값 내장", "fixed baseline · defaults built-in")}</span> <span class="muted" style="font-weight:400">${t("· 검증 흐름 3단계의 기본값 (필요할 때만 편집)", "· defaults for the 3 verification stages (edit only if needed)")}</span> <span id="baseOv" class="muted" style="font-weight:400"></span></summary>
    <div id="baseGlobalWarn" style="margin:8px 0 0 0;font-size:12px;line-height:1.55;border-left:3px solid var(--vscode-inputValidation-warningBorder,#c90);background:var(--vscode-inputValidation-warningBackground,rgba(204,153,0,0.12));border-radius:6px;padding:9px 12px">${t("⚠ <b>전역 공통값입니다.</b> 위 <b>Claude·Codex 규칙</b>(프로젝트마다 따로 적용)과 달리, 이건 하네스의 기본 동작을 보장하는 <b>전역 기준</b>이라 <b>여기서 고쳐 저장하면 모든 프로젝트에 공통으로 적용</b>됩니다. 평소엔 손댈 필요 없고, 잘못 고쳐도 아래 <b>기본값 복원</b>으로 되돌아갑니다.", "⚠ <b>This is a global value.</b> Unlike the <b>Claude/Codex rules</b> above (per-project), this is the <b>global baseline</b> that guarantees the harness's core behavior — <b>editing and saving here applies to every project</b>. Normally you never need to touch it, and <b>Restore defaults</b> below always brings it back.")}</div>
    <div class="chead" style="margin-top:12px">${t("① 전달 원칙", "① Transmission principles")} <span class="muted" id="baseTransmitTo" style="font-weight:400">${t("→ Claude에게 · Claude가 Codex에 넘길 때 · 검증 ON일 때만", "→ to Claude · when handing off to Codex · only while verify is ON")}</span></div>
    <textarea id="bTransmit" rows="4"></textarea>
    <div class="chead" style="margin-top:12px">${t("② 검증 기본원칙", "② Verification baseline")} <span class="muted" style="font-weight:400">${t("→ Codex에게 · Codex 검증 때마다", "→ to Codex · on every Codex verification")}</span></div>
    <textarea id="bVerify" rows="5"></textarea>
    <div class="chead" style="margin-top:12px">${t("③ 재판단 원칙", "③ Re-judgment principles")} <span class="muted" id="baseRejudgeTo" style="font-weight:400">${t("→ Claude에게 · Codex 답을 되짚을 때 · 검증 ON일 때만", "→ to Claude · when re-judging Codex's answer · only while verify is ON")}</span></div>
    <textarea id="bRejudge" rows="5"></textarea>
    <div id="bScoutWrap" style="display:none">
      <div class="chead" style="margin-top:12px">${t("④ 정찰 기본 원칙", "④ Scout baseline")} <span class="muted" style="font-weight:400">${t("→ 정찰 AI에게 · 지도를 그리기 직전 · 3트랙일 때만 (Claude 정찰·DeepSeek 정찰·Codex 정찰 공통)", "→ to the scout AI · right before drawing a map · 3-track only (all scouts)")}</span> <span id="bScoutOv" class="muted" style="font-weight:400"></span></div>
      <textarea id="bScout" rows="3"></textarea>
      <div class="muted" style="margin-top:2px">${t("수정하면 이후 지도 기록에 '기본 프롬프트 아님' 서명이 남아요 — 나중에 명중률을 잴 때 기본 프롬프트 지도와 섞이지 않게 구분하는 표시입니다(자동으로 뭘 빼거나 막지는 않아요).", "Editing marks later map records as 'non-default prompt' — a marker so future hit-rate measurements can keep them apart from default-prompt maps (nothing is auto-excluded or blocked).")}</div>
      <div class="chead" style="margin-top:8px">${t("④-형식 계약", "④ Format contract")} <span class="fixedbadge">${t("잠금", "locked")}</span> <span class="muted" style="font-weight:400">${t("· 지도의 ①~⑥ 구획·high 표기는 기계가 그대로 읽는 배선이라 수정 불가 — 내용은 공개", "· the map's ①~⑥ sections and 'high' tags are machine-read wiring — not editable, shown for transparency")}</span></div>
      <div id="bScoutFmt" class="muted" style="white-space:pre-wrap;font-size:11px;border:1px dashed var(--vscode-panel-border);padding:6px;border-radius:4px"></div>
    </div>
    <div class="row"><button id="saveB">${t("단계별 기본 원칙 저장", "Save stage baselines")}</button><button id="resetB" class="secondary">${t("기본값 복원", "Restore defaults")}</button><button id="revertB" type="button" class="secondary" title="${t("저장하지 않은 편집을 버리고 저장된 값을 다시 불러옵니다", "Discard unsaved edits and reload the saved values")}">${t("되돌리기", "Revert")}</button><span id="savedB" class="muted"></span></div>
  </details>
  <h2 class="sec base accent-orange"><span id="brainTitle">${t("코덱스 두뇌 설정", "Codex Brain Settings")}</span> <span class="sub2" id="brainSub">${t("이 프로젝트에서 코덱스가 쓰는 모델·생각강도 (진행 중 대화에도 적용)", "model & reasoning effort Codex uses in this project (applies to the ongoing session too)")}</span></h2>
  <div class="mcard">
    <div class="muted">${t("지금 쓰는 값(최근 기록):", "Current values (latest record):")} <b id="mCur">—</b></div>
    <div id="modelInheritance" class="modeinherit" style="display:none"><span id="modelInheritanceText"></span> <button type="button" id="resetModeModel" class="secondary" style="display:none;margin-left:6px">${t("Claude 모드 설정으로 되돌리기", "Return to Claude-mode settings")}</button></div>
    <div id="mCacheWarn" class="hint" style="display:none;margin:6px 0 0 0"></div>
    <!-- 코덱스 모델/생각강도 어긋남 인라인 경고(#mDrift) 제거: 두뇌 drift는 무결성 채널(상태바/배너+확인) 단일 경로로 일원화. (ack 불가·정책상이 중복 해소) -->
    <div class="mrow"><span class="mlbl">${t("모델", "Model")}</span>
      <select id="mModel" title="${t("이 프로젝트에서 코덱스가 쓸 모델 — 계정에서 받은 목록(없으면 기본값)", "Model Codex uses in this project — list comes from your account (default if empty)")}"></select>
    </div>
    <div class="mrow"><span class="mlbl">${t("생각강도", "Reasoning")}</span>
      <span id="segReason" class="seg"></span>
    </div>
    <div class="row" style="margin-top:10px"><button id="saveModel">${t("두뇌 설정 저장", "Save brain settings")}</button><span id="savedModel" class="muted"></span></div>
    <div class="muted" style="margin-top:6px">${t("선택은 <b>다음 코덱스 응답부터</b> 적용 · 비우면 코덱스 기본값 · 코덱스에 말 걸 때마다 자동으로 다시 실어줌", "Applies from the <b>next Codex response</b> · empty = Codex default · re-sent automatically on every Codex call")}</div>
  </div>
  <!-- Claude Code 두뇌 관리 카드 제거: 앱 /model·/effort가 이미 settings.json에 영속하고 모델별 effort도 정확히 다룬다(카드는 중복·충돌·effort표 부정확이었음). 모델 계열/추론 어긋남은 상태바 drift 경고로 표시(computeState의 syncBrainDrift). -->
  <h2 class="sec base accent-teal">${t("검증 대기시간", "Verify Timeout")} <span class="sub2">${t("실제 내구 검증 작업의 deadline — 입력한 시간 그대로 대기 (전역·모든 프로젝트 공통)", "the durable verification job's real deadline — waits exactly the configured duration (global, all projects)")}</span></h2>
  <div class="mcard">
    <div class="mrow"><span class="mlbl">${t("대기시간", "Timeout")}</span>
      <input id="vtMin" type="number" min="1" max="60" step="1" style="width:72px" title="${t("코덱스 검증이 이 시간을 넘기면 실패로 처리합니다. 깊은 추론이 길어지면 늘리세요(1~60분).", "Verification longer than this is treated as failed. Raise it for deep reasoning (1–60 min).")}">
      <span class="muted">${t("분 · 기본 8", "min · default 8")}</span>
    </div>
    <div class="row" style="margin-top:10px"><button id="saveVT">${t("대기시간 저장", "Save timeout")}</button><span id="savedVT" class="muted"></span></div>
    <div class="muted" style="margin-top:6px">${t("코덱스가 답하는 데 이 시간보다 오래 걸리면 검증이 실패로 끝나요. 추론이 8분을 넘는 경우가 있으면 늘려 두세요.", "If Codex takes longer than this, the verification ends as failed. Raise it if reasoning ever exceeds 8 minutes.")}</div>
  </div>
  </section>
</main>
</div>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  // 펼친 Codex 답변 키 모음 — postMessage 재렌더(작업/검증/반영 상태·파일·주기 변화)에도 펼침을 유지한다.
  // 모듈 레벨이라 이 webview가 사는 동안 유지되고, 대시보드를 닫았다 다시 열면 새 webview라 리셋(=기본 접힘).
  const expandedConv = new Set();
  var rulesOpenWeb=false, signalsOpenWeb=false; // [재편 B 실보고 2026-08-28] 수칙 목록·참고 신호 접힘 상태 기억 — 재렌더가 2초 만에 도로 접던 결함(candsMoreOpenWeb 전례)
  var candsMoreOpenWeb=false; // 수칙서 후보 '더 보기' 펼침 기억 — 15초 재렌더가 2초 만에 도로 접던 실보고(2026-08-20) 봉합(expandedConv 전례·웹뷰 수명)
  // [개정 작업대 2026-08-22] 올림·빼기 선택 상태(재렌더 생존·웹뷰 수명) — 승인 세대(gen)에 결속: 세대가
  // 바뀌면 자동 초기화(구세대 선택이 신세대 개정에 오적용되는 경로 차단).
  var wbAdds=new Set(); var wbRemoves=new Set(); var wbGen=""; // wbGen=wsKey+"|"+승인지문 복합키(R2 blocker ab-1 — 같은 지문을 쓰는 타 작업공간으로 선택 이월 차단)
  // 펼친 정찰 구역 패널 키 모음(정찰 흐름·최신 지도) — 매 재렌더가 #scoutBox를 통째 재생성해 details 펼침이
  // 저절로 접히던 실버그(사용자 실측 2026-07-08 — 검증 대화에서 고친 것과 같은 부류)의 동형 해법.
  const openPanels = new Set();
  let intentBusyWeb = false; // P9 선택·복구 단일-flight — 호스트 intentDone 또는 최신 state로 해제
  // 펼친 스크롤 상자의 내부 좌표(키→scrollTop) — 재렌더가 상자를 재생성해도 위치 유지(2026-07-24 실버그·
  // 동류 상자 3곳 공통: 주입 지침·최신 지도·확정 장부[보관함 1cc80d65856b7c41 채택]).
  const foldScroll = new Map();
  function keepInnerScroll(pre, key){
    pre.addEventListener("scroll", function(){ foldScroll.set(key, pre.scrollTop); });
    var sv=foldScroll.get(key);
    if(sv){ requestAnimationFrame(function(){ pre.scrollTop=sv; }); }
  }
  // 보류 사유를 사람 말로 옮긴다(2026-07-28 사용자 지적: 화면에 영문 코드가 그대로 떠서 왜 멈췄는지 알 수 없었다).
  // 실행기는 여기 없는 사유도 만들 수 있으므로(상황에 따라 조립되는 코드 포함) 이 표는 '자주 나오는 사유'만
  // 옮긴 것이다. 모르는 값이 오면 코드를 그대로 보여준다(사라지지 않게).
  // 공급자 이름이 뒤에 붙는 형태(adapter-missing:codex)는 콜론 앞만 보고 옮기고 뒤는 괄호로 남긴다.
  var PARK_REASONS={
    "source-changed": ["답을 기다리는 사이 소스가 바뀌어 잠시 멈췄어요 — 다음 실행에서 스스로 다시 시도해요","the source changed while waiting for the answer, so it paused — it resumes on its own next run"],
    "precision-not-ready": ["정밀형 담당이 아직 준비되지 않았어요","the Precision provider is not ready yet"],
    "economy-not-ready": ["경제형 담당이 아직 준비되지 않았어요","the Economy provider is not ready yet"],
    "auto-not-ready": ["자동형은 두 담당이 모두 준비돼야 하는데 아직이에요","Auto needs both providers ready, and they are not"],
    // '실행이 실패'는 호출이 안 됐다는 뜻으로 읽힌다. 이 사유는 답이 거부된 경우에도 붙으므로
    // 중립적으로 적고, 무슨 일이었는지는 뒤의 '마지막 시도'가 말한다(3차 [보완]).
    "precision-failed": ["정밀형 담당에서 더 진행하지 못했어요","the Precision provider could not proceed"],
    "economy-failed": ["경제형 담당에서 더 진행하지 못했어요","the Economy provider could not proceed"],
    "both-failed": ["두 담당 모두 더 진행하지 못했어요","neither provider could proceed"],
    "corridor-unknown": ["바뀐 자리가 지도의 어느 구역인지 판단할 수 없었어요","the changed area could not be located on the map"],
    "provider-conflict": ["담당들이 낸 결과가 서로 충돌해요","the providers returned conflicting results"],
    "invalid-input": ["입력이 온전하지 않아요","the input was not well-formed"],
    "consent-stale": ["동의 이후 설정이 바뀌어 다시 확인이 필요해요","settings changed after consent, so it needs re-confirmation"],
    "adapter-missing": ["그 담당을 실행할 방법이 없어요","there is no way to run that provider"],
    "adjudicate-unreachable": ["판정을 맡길 자리가 없어요","there is no adjudication path to take"],
    "resolution-out-of-scope": ["돌아온 결정이 이번 범위를 벗어났어요","the returned decision was outside this scope"],
    "retry-exhausted": ["재시도 횟수를 다 썼어요","retries were exhausted"],
    // [HARNESS-STRUCTURE §B2 (3)] 지도 칸 교체 — 콜론 뒤는 단계(no-candidate·build·propose·classify·apply·job-write·no-git)
    "rotation-failed": ["지도가 가득 차 오래된 칸을 내리려 했지만 진행하지 못했어요","the map is full and freeing an old slot did not go through"],
    "rotation-partial": ["오래된 칸을 내렸는데 새 칸이 안 들어와 되돌리려다 멈췄어요 — 다음 실행이 먼저 되돌립니다","an old slot was freed but the new one was rejected, and the revert did not complete — the next run reverts first"],
    "rev-exhausted": ["세대 재시도를 다 썼어요","generation retries were exhausted"],
    "route-loop-guard": ["같은 자리를 맴돌아 멈췄어요","it looped and was stopped"],
    "uncertain-call": ["호출 결과를 확신할 수 없어 멈췄어요","the call outcome was uncertain, so it stopped"],
    "input-doc-only": ["최근 변경이 문서·지도에 없는 설정/결과 파일·도구 산출물뿐이라 보강할 코드 근거가 없어요 — 코드 변경(또는 지도에 있는 설정 파일 변경)이 생기면 자동으로 다시 시작해요","recent changes are only docs, settings/result files not on the map, or tool output, so there is no code evidence to enrich from — it resumes automatically when code (or a settings file already on the map) changes"]
  };
  // 마지막 시도가 왜 실패했는지 — 단계·코드로만 판단한다(자유 문자열은 화면에 오지 않는다).
  // '실행 실패'와 '답은 왔는데 버림'은 사용자가 할 일이 다르므로 문구도 안내도 갈린다.
  var FAIL_TEXT={
    "process-failed": ["담당 호출을 끝내지 못했어요","the provider call did not complete"],
    "empty-output": ["담당이 답을 돌려주지 않았어요","the provider returned nothing"],
    // 담당에 따라 '읽기 실패'와 '형식 불일치'를 한 신호로만 알려주는 경우가 있어, 이 문구는 둘을 함께 담는다(3차 [보완]).
    "parse-invalid": ["답은 돌아왔지만 결과를 읽거나 형식을 맞출 수 없어 버렸어요","an answer came back but could not be read or shaped as required, so it was discarded"],
    "schema-invalid": ["답은 돌아왔지만 필요한 결과 형식을 통과하지 못했어요","an answer came back but did not pass the required result shape"],
    "evidence-mismatch": ["답은 돌아왔지만 근거로 든 인용이 실제 파일과 맞지 않아 버렸어요","an answer came back but its quoted evidence did not match the real file, so it was discarded"],
    "evidence-unreadable": ["답은 돌아왔지만 근거 파일을 읽어 확인하지 못했어요","an answer came back but the evidence file could not be read to verify it"],
    // 묶음 2(사용자 결정 D1): 보낸 발췌 안의 원문만 근거로 인정 — 파일에는 있어도 보낸 범위 밖이거나 보내지 않은 파일이면 그 항목이 빠진다.
    "evidence-outside-excerpt": ["답은 돌아왔지만 인용이 담당에게 보낸 발췌 밖이라 버렸어요(보낸 범위 안의 원문만 근거로 인정)","an answer came back but its quote was outside the excerpts sent to the provider, so it was discarded (only quotes from the sent excerpts count)"],
    "convert-invalid": ["답은 돌아왔지만 지도 변경으로 바꾸는 데 실패했어요","an answer came back but could not be turned into a map change"],
    // 구조 실패 기록(2026-07-29) 이전에 멈춘 작업 — 사유는 작업 기록 파일에만 남아 있다. 자유 문자열을
    // 화면에 그대로 내보내지 않는 원칙은 유지하되, '사유가 있었다'는 사실까지 지우지는 않는다(실사고 반영).
    "legacy-unstructured": ["이전 판에서 멈춘 기록이라 구체 사유가 화면에 남지 않았어요(작업 기록 파일에는 있어요)","this was parked by an older build, so the specific reason is not shown here (it is in the job ledger file)"]
  };
  function failureText(lf){
    if(!lf||!lf.code) return "";
    // [HARNESS-STRUCTURE-2026-09-11 §B2 (4)] 상한 거부는 일반 문구 대신 실사유(활성 칸 수·상한)를 그대로 보인다
    if(lf.detail&&lf.detail.kind==="file-cap") return T("지도 칸이 가득 차 새 파일 칸이 거부됐어요(활성 "+lf.detail.have+">"+lf.detail.cap+" — 자리가 나야 새 파일이 들어가요)","the map is full, so new file entries were rejected (active "+lf.detail.have+">"+lf.detail.cap+" — a slot must free up first)")+(lf.file?" ("+lf.file+")":"");
    // 인용 불일치는 '왜'가 갈린다(보강 후속 묶음 2026-09-18): 편집 중 충돌 / 줄 끝·공백만 다름 / 발췌 밖·지어낸 인용.
    if(lf.detail&&lf.detail.kind==="evidence-mismatch"){
      var f9=lf.file?" ("+lf.file+")":"";
      if(lf.detail.fileChanged) return T("답을 기다리는 사이 인용한 파일이 바뀌어 대조가 어긋났어요 — 편집 중 충돌이라 다음 실행에서 스스로 다시 시도해요","the quoted file changed while waiting for the answer, so the check failed — an edit-in-progress clash; it retries on its own next run")+f9;
      if(lf.detail.matchAfter&&lf.detail.inExcerpt) return T("답은 돌아왔지만 인용이 줄 끝·공백만 원문과 달라 버렸어요(담당이 원문을 살짝 고쳐 적음)","an answer came back but its quote differed from the file only by line endings or spacing, so it was discarded (the provider altered the text slightly)")+f9;
      if(lf.detail.matchAfter) return T("답은 돌아왔지만 담당이 본 발췌 밖을 인용해 버렸어요(파일에는 있지만 보낸 범위 밖)","an answer came back but it quoted beyond the excerpt the provider was given, so it was discarded (in the file, but outside the sent range)")+f9;
      return T("답은 돌아왔지만 인용한 문장이 파일에 없어 버렸어요(지어낸 인용)","an answer came back but the quoted text is not in the file, so it was discarded (fabricated quote)")+f9;
    }
    // 묶음 2: 발췌 밖 인용은 '보낸 파일의 범위 밖'과 '보내지 않은 파일' 두 사유로 나눠 보인다 — 위치 표기(예: 변경 주변 L110–192)를 함께 보인다.
    if(lf.detail&&lf.detail.kind==="evidence-outside"){
      var f8=lf.file?" ("+lf.file+")":"";
      if(lf.detail.sent) return T("답은 돌아왔지만 인용이 보낸 발췌 범위 밖이라 버렸어요(보낸 범위: "+(lf.detail.excerpt||"?")+")","an answer came back but its quote fell outside the excerpt range that was sent (sent range: "+(lf.detail.excerpt||"?")+"), so it was discarded")+f8;
      return T("답은 돌아왔지만 이번에 보내지 않은 파일을 인용해 버렸어요(보낸 파일 안의 원문만 근거로 인정)","an answer came back but it quoted a file that was not sent this round, so it was discarded (only quotes from sent files count)")+f8;
    }
    var hit=FAIL_TEXT[lf.code];
    if(!hit) return T("알 수 없는 실패(","unrecognized failure (")+lf.code+")";
    return T(hit[0],hit[1])+(lf.file?" ("+lf.file+")":"");
  }
  // 다음에 뭘 해야 하는지도 갈래별로 다르다. 다시 시도는 실제 호출이라 사용량이 또 든다 — 반드시 함께 밝힌다.
  function failureAdvice(lf){
    if(!lf||!lf.code) return "";
    // 호출 단계도 프로세스가 뜬 뒤 실패하면 이미 사용량이 들었을 수 있다([주의] 수용 — 비용 오판 방지).
    if(lf.stage==="call") return T(" 담당 실행 파일·설정·연결을 먼저 확인해 주세요(시간 초과나 비정상 종료였을 수도 있어요). 이미 사용량이 들었을 수 있고, 다시 시도하면 또 들 수 있어요."," Check the provider's executable, settings, and connection first (it may also have timed out or exited abnormally). Quota may already have been used, and a retry can use more.");
    return T(" 다시 시도하면 다른 답이 나올 수 있지만 같은 이유로 또 버려질 수도 있고, 그때마다 담당 호출이 한 번 더 나갑니다(사용량 소모)."," A retry may produce a different answer, but it can be discarded for the same reason — and each retry makes another provider call (uses quota).");
  }
  function parkReasonText(raw, readiness){
    var s=String(raw||"").trim();
    if(!s) return T("사유 기록 없음","no reason recorded");
    var i=s.indexOf(":"), head=i>=0?s.slice(0,i):s, tail=i>=0?s.slice(i+1):"";
    var hit=PARK_REASONS[head];
    var base=hit?T(hit[0],hit[1])+(tail?" ("+tail+")":""):s;
    // 멈춘 사유는 '그때'의 사실이다. 그 사이 준비가 끝났으면 지금 상태를 함께 말한다
    // (2026-07-29 실사고: 7/24에 '정밀형 미준비'로 멈춘 문구가, 준비가 끝난 뒤에도 그대로 떠 있었다).
    var m=/^(self|economy|precision|auto)-not-ready$/.exec(head);
    if(m){
      var rd=(readiness||{})[m[1]];
      // 준비됐다는 것과 실제로 호출까지 간다는 것은 다르다(1차 [보완]: 재시도 뒤에도 대기표·잠금·지도
      // 상태 같은 관문이 남는다). 그래서 '다시 시도할 수 있다'까지만 말한다.
      if(rd&&rd.ok===true) base+=T(" (지금은 준비돼 있어요 — 다시 시도해 볼 수 있어요)"," (it is ready now — you can retry)");
    }
    return base;
  }
  // [묶음 4 — 설계 §5-1] 보류 화면 3줄. 판정(다음 자동 계기·지금 하실 일·연속 수)은 확장 함수(enrichNextAuto·enrichTodoKind·
  // enrichSameFailureStreak)가 이미 끝내 실어 보낸다 — 화면은 그 열쇠를 사람 말로만 옮긴다(다시 판단하지 않음 · 테스트가 산출물에서 꺼내 실제 호출).
  var NEXT_AUTO_TEXT={
    "code-change": ["코드 파일(또는 지도에 있는 설정 파일)이 바뀌면 다음 확인 때 스스로 다시 시작해요","when a code file (or a settings file on the map) changes, it restarts on its own at the next check"],
    "next-check": ["다음 확인 때 스스로 다시 시작해요","it restarts on its own at the next check"],
    "after-reprobe": ["설정이 바뀌어 준비 점검을 스스로 다시 하고, 통과하면 다시 시작해요","the settings changed, so the readiness check re-runs on its own and it restarts once that passes"],
    "auto-retry-once": ["다음 확인 때 한 번 스스로 다시 물어요(자동 재시도 1회)","it asks once more on its own at the next check (one automatic retry)"],
    "new-consent": ["자동 보강 동의를 다시 하면 스스로 다시 시작해요","it restarts on its own once auto-enrich consent is given again"],
    "none": ["없음 — 이 작업은 스스로 다시 하지 않아요(지도가 다른 일로 바뀌면 그때 새 작업으로 다시 봐요)","none — this job does not restart on its own (if the map changes for another reason, it is looked at again as a new job)"]
  };
  // '다음 확인'의 실제 주기 — 확장의 보류 재확인(shouldSpawnWhenParked · PARKED_RECHECK_MS 30분 · 새 지도 세대=즉시 · 준비 점검 직후=스로틀 우회)과 같은 사실
  // 검증 1판 [보완] f-5c37d8ab: 새 지도 세대는 30분 대기만 건너뛰고 정기 점검의 5분 간격 제한(maybeSpawnEnrichExt tick)은 그대로 — '바로'는 준비 점검 직후에만
  var NEXT_CHECK_NOTE=[" (다음 확인=보류 중에는 창이 열려 있으면 30분마다 · 지도 세대가 바뀌면 30분을 기다리지 않고 다음 점검 때(점검은 5분에 한 번까지) · 준비 점검 직후엔 바로)"," (next check = every 30 minutes while parked and the window is open · when the map generation changes, at the next check without the 30-minute wait (checks run at most once every 5 minutes) · right after a readiness check)"];
  var TODO_TEXT={
    "wait": ["지금 하실 일은 없어요 — 위 '다음 자동 계기'에서 스스로 다시 시작해요","nothing to do right now — it restarts on its own at the trigger above"],
    "probe": ["🔎 준비 점검을 통과시키면 스스로 다시 시작해요","pass 🔎 Check readiness and it restarts on its own"],
    "consent": ["자동 보강 동의를 다시 해 주세요","give auto-enrich consent again"],
    "retry-check-env": ["담당 실행 파일·설정·연결을 확인한 뒤 '다시 시도'를 눌러 주세요(이미 사용량이 들었을 수 있어요)","check the provider's executable, settings, and connection, then press Retry (quota may already have been used)"],
    // 바뀜/그대로의 근거=실행기 입력 지문(git 프로젝트: 지금 커밋+바뀐 파일 목록·내용 · 커밋 기록 없음: 프로젝트 파일 내용) — 내용이 같아도 커밋만 하면 '달라짐'이라 '파일 내용이나 커밋'으로 말한다
    // 검증 1판 [보완] f-b6ae8d35: 자동형은 다시 시도 한 번에 경제형 실패 뒤 정밀형까지 부를 수 있어 호출 수를 단정하지 않는다
    "retry-changed": ["마지막 실패 뒤 파일 내용이나 커밋이 달라졌어요 — '다시 시도'하면 지금 상태로 다시 물어요(담당을 다시 불러 사용량이 들어요)","file contents or commits changed after the last failure — Retry asks again with the current state (it calls the provider again, which uses quota)"],
    "retry-same": ["마지막 실패 뒤 파일 내용·커밋이 그대로예요 — 지금 다시 시도하면 같은 이유로 또 버려질 수 있어요. 파일을 고친 뒤 다시 시도하는 쪽을 권해요(그대로 둬도 돼요)","file contents and commits are unchanged since the last failure — retrying now can be discarded for the same reason. Retrying after fixing the files is recommended (leaving it as is is fine too)"],
    "retry-unknown": ["'다시 시도'는 담당을 다시 불러요(사용량 소모) — 마지막 실패 뒤 파일 내용이나 커밋이 달라졌는지는 지금 확인되지 않았어요","Retry calls the provider again (uses quota) — whether file contents or commits changed after the last failure is not confirmed right now"]
  };
  function nextAutoText(k){
    var h=NEXT_AUTO_TEXT[k];
    if(!h) return T("알 수 없음(","unknown (")+String(k)+")";
    return T(h[0],h[1])+(k!=="none"?T(NEXT_CHECK_NOTE[0],NEXT_CHECK_NOTE[1]):"");
  }
  // 반환 null=자료에 새 칸이 없음(호출자가 종전 한 줄 문구로) · 그 밖 {state,next,todo,emphasize}
  function enrichParkLines(job, readiness, modeNow){
    if(!job||typeof job.nextAuto!=="string"||typeof job.todo!=="string") return null;
    var raw=String(job.parkedReason||""), head=raw.split(":")[0];
    // ① 지금 상태 — 멈춘 사유(그때의 사실) · 지금 준비됐으면 그 사실만(다시 시도 권유는 ③ 몫) · 마지막 시도 결과 · 같은 결과 연속 관찰
    var st=parkReasonText(raw, null);
    var m=/^(self|economy|precision|auto)-not-ready$/.exec(head);
    if(m){ var rd=(readiness||{})[m[1]]; if(rd&&rd.ok===true) st+=T(" (지금은 준비돼 있어요)"," (it is ready now)"); }
    if(job.lastFailure) st+=T(" · 마지막 시도: "," · last attempt: ")+failureText(job.lastFailure);
    var n=Number(job.streak)||0;
    if(n>=2) st+=T(" · 같은 결과가 "+n+"번 연속 관찰됐어요"," · the same result was observed "+n+" times in a row");
    // ③ 지금 하실 일 — 다시 시도가 유일한 길인데 지금 고른 담당이 미준비면 점검이 먼저(점검만으로는 이 보류가 열리지 않음)
    var td=TODO_TEXT[job.todo], todo=td?T(td[0],td[1]):T("알 수 없음(","unknown (")+String(job.todo)+")";
    // 달라짐/그대로는 '실행기가 마지막으로 확인한 때'의 관찰 — 그 뒤 되돌렸을 수 있으니 확인 시각을 함께 말한다(검증 1판 blocker f-184da6e2 · 지금 상태와 구분)
    if((job.todo==="retry-changed"||job.todo==="retry-same")&&job.inputSeenAt){ var dt9=new Date(job.inputSeenAt); if(!isNaN(dt9.getTime())){ var w9=(dt9.getMonth()+1)+"/"+dt9.getDate()+" "+String(dt9.getHours()).padStart(2,"0")+":"+String(dt9.getMinutes()).padStart(2,"0"); todo+=T(" ("+w9+"에 확인한 결과)"," (as checked at "+w9+")"); } }
    var emph=job.todo==="retry-changed"||job.todo==="retry-check-env";
    if(/^retry-/.test(job.todo)&&modeNow!=="self"){
      var cr=(readiness||{})[modeNow];
      if(cr&&cr.ok!==true){ todo=T("먼저 위의 🔎 준비 점검을 통과시켜야 해요(점검만으로는 이 보류가 열리지 않아요) — 그다음: ","first pass 🔎 Check readiness above (the check alone does not open this hold) — then: ")+todo; emph=false; }
    }
    return { state: st, next: nextAutoText(job.nextAuto), todo: todo, emphasize: emph };
  }
  function keyedDetails(key, summaryText){ var det=document.createElement("details"); if(openPanels.has(key)) det.open=true; det.addEventListener("toggle", function(){ if(det.open) openPanels.add(key); else openPanels.delete(key); }); var s=document.createElement("summary"); s.textContent=summaryText; det.appendChild(s); return det; }
  // 클릭 점프 가드(2026-07-23 사용자 실보고 ②의 '클릭 직접 경로' 몫): 접기/펼치기 등 클릭 직후 레이아웃
  // 변화(접기로 페이지가 짧아짐 등)로 브라우저가 스크롤을 최상단으로 강제하면, 한 프레임 뒤 '가능한 가장
  // 가까운 좌표'로 복원한다. 판정은 순수 함수(테스트가 산출물에서 추출 실행) — 의도적 최상단 이동은 없음
  // (명시 이동은 전부 smooth scrollIntoView라 한 프레임 안에 0으로 도달하지 않아 가드에 안 걸림).
  function clickJumpRestore(prevY, nowY, maxY){ return (prevY > 50 && nowY < 2) ? Math.min(prevY, Math.max(0, maxY)) : null; }
  // 주입 지침 접기(2026-07-23 사용자 결정 — 판단 검증 3왕복 귀결): 하네스가 매 검증 요청 앞에 붙이는 규약
  // 보일러플레이트(기본원칙·경계·서식 지시 등 수천 자)를 검증 대화 말풍선에서 접힌 칩으로 강등. **표시 전용 —
  // 전송(모델 입력)은 불변**(내부화·경로표시는 감쇠·미이행 위험으로 기각된 판단 이력 참조).
  // 구분자는 '유일 출현'일 때만 경계로 인정한다(1차 검증 blocker① 반영): 본문이 구분자를 인용하면 마지막
  // 출현 방식이, 주입 머리(사용자 계약·경계 등 임의 다줄 문자열 포함)가 인용하면 첫 출현 방식이 각각 오분류
  // — 표시 계층 휴리스틱은 양방향 모두 완전할 수 없다. 그래서 다중 출현=접기 생략(원문 그대로 — 오분류 0의
  // fail-safe·흔한 정상 케이스는 유일 출현). 전송측 공용 경계 프레이밍은 보관함 afdd6850b4ea2030(백로그).
  // 복원 계약: head+marker+body === 원문(펼치면 전체가 보임).
  function splitInjectedHead(text){
    var occ=[];
    ["\\n---\\n[작업 요청]\\n","\\n---\\n[Work Request]\\n"].forEach(function(m){ var i=text.indexOf(m); while(i>=0){ occ.push({i:i,m:m}); i=text.indexOf(m,i+1); } });
    if(occ.length!==1 || occ[0].i<=0) return null; // 애매(다중)·머리 없음 → 접지 않음
    var o=occ[0];
    return { head:text.slice(0,o.i), marker:o.m, body:text.slice(o.i+o.m.length) };
  }
  // 펼침 키=사용자 본문만의 해시(1차 blocker② 반영): convKey는 답변 배열까지 해시라 답변이 자라는 재렌더마다
  // 키가 바뀌어 펼침이 접혔다 — 주입 머리는 사용자 메시지에 속하므로 사용자 본문만으로 안정 키를 만든다.
  function injKeyOf(u){ var s=String(u||""); var h=0; for(var i=0;i<s.length;i++){ h=(h*31+s.charCodeAt(i))|0; } return "inj"+h; }
  function userBubble(t, turnIdx){
    var u=el("div","umsg");
    var sp=splitInjectedHead(t.user||"");
    if(!sp){ u.textContent=t.user; return u; }
    // 키=사용자 본문 해시+'전체 대화 기준' 턴 순번(2차 [보완]+3차 blocker 반영): 같은 요청문 반복 턴의 상태
    // 공유 차단 + 최근 N턴 표시 창이 밀려도 전역 순번은 불변(host가 turnsStart로 전달)이라 펼침 유지. 답변
    // 성장에도 불변(새 턴은 뒤에만 붙음). 예외=보관 상한(4,000메시지) 절삭 시 전역 순번 이동(기존 고지 배너 케이스·희귀).
    var fkey=injKeyOf(t.user)+":"+turnIdx;
    // [§4-B ② 표시 ⓑ] 머리 첫 줄이 '[규약 전달]' 상태 줄이면 접힘 제목에 그대로 병기 — 판정 하단·개요 배지와 같은 문자열(전달 레코드 한 곳 파생)
    var dl9=String(sp.head.split("\\n")[0]||""); if(!(dl9.indexOf("[규약 전달]")===0||dl9.indexOf("[directive delivery]")===0)) dl9="";
    var det=keyedDetails(fkey, T("🔒 하네스 주입 지침 "+sp.head.length+"자 (규약·경계·서식 — 매 검증에 자동 첨부) — 펼쳐서 원문 보기","🔒 harness-injected directives, "+sp.head.length+" chars (rules · boundary · format — auto-attached to every ask) — expand for full text")+(dl9?" · "+dl9:""));
    var pre=document.createElement("pre");
    pre.style.cssText="white-space:pre-wrap;max-height:280px;overflow:auto;font-size:11px;margin:4px 0 0 0";
    pre.textContent=sp.head+sp.marker; // 구분자까지 포함 — '접힘 원문+아래 본문=전송 원문 전체' 복원 계약(바이트 결합 동일)
    // 내부 스크롤 보존(2026-07-24 사용자 실보고: 펼친 지침 안에서 아래로 내려도 계속 맨 위로 강제 이동 —
    // 상태 갱신마다 대화 DOM이 재생성돼 이 상자의 scrollTop이 0으로 리셋되던 실버그. 창 스크롤(keepY)과
    // 같은 원리로, 상자 내부 위치를 fkey로 기억했다가 재렌더 직후 한 프레임 뒤(레이아웃 완료) 복원한다).
    keepInnerScroll(pre, fkey);
    det.appendChild(pre);
    u.appendChild(det);
    var b=document.createElement("div");
    b.textContent=sp.body; // textContent만(HTML 주입 없음 — 기존 지도 본문과 같은 원칙)
    u.appendChild(b);
    return u;
  }
  document.addEventListener("click", function(){
    const y = window.scrollY; if (y < 2) return;
    requestAnimationFrame(function(){
      const r = clickJumpRestore(y, window.scrollY, document.documentElement.scrollHeight - window.innerHeight);
      if (r !== null) window.scrollTo(0, r);
    });
  }, true);
  function convKey(t){ var s=(t.user||"")+"|||"+((t.assistant||[]).join("~")); var h=0; for(var i=0;i<s.length;i++){ h=(h*31+s.charCodeAt(i))|0; } return "c"+h; }
  const $ = (id) => document.getElementById(id);
  // UI 언어(웹뷰 생성 시 고정 — 전환 시 확장이 HTML을 재생성). 동적 문자열은 T(ko,en)으로 정적 라벨과 같은 언어 유지.
  const UI_EN = ${EN};
  function T(ko, en){ return UI_EN ? en : ko; }
  // 실행 안내 = 브릿지 홈 절대 경로(확장·브릿지의 bridgeCmd 와 같은 규칙) — 마켓 설치본엔 레포가 없다(2026-09-16)
  function BC9(f){ return 'node "' + ${JSON.stringify(BRIDGE_DIR.replace(/\\/g, "/"))} + "/" + f + '"'; } // HTML 생성 시 확장이 박는 절대 경로 — 상태·콜백 지역 변수에 의존하지 않음(1판 blocker)
  // P10 화면 계약: Project MAP 운영 카드는 기존 검증 결과·토큰·프로필 뒤에 온다.
  // 템플릿에서는 3트랙 묶음을 한 덩어리로 유지하고, 초기 DOM에서 최종 표시 위치만 확정한다.
  // [UI 개편 2차] scoutImpact 부팅 재배치 제거 — 이제 Project MAP 패널 마크업에 직접 산다(재배치 목적이던 "통계 무기록에도 표시"는 패널 분리로 소멸).
  document.getElementById("refresh").addEventListener("click", () => vscode.postMessage({type:"refresh"}));
  function el(tag, cls, text){ const e=document.createElement(tag); if(cls)e.className=cls; if(text!=null)e.textContent=text; return e; }
  // 폼에서 고른 값(curVM/curIM, 저장 시 전송) vs 저장돼 실제 적용 중인 값(appVM/appIM, 지도·'지금 받는 것'에 표시).
  // 지도/패널은 "저장된 것"만 보여주고(거짓 미리보기 방지), 저장하는 순간 바뀐 곳을 깜빡인다.
  let curVM = "off", curIM = "always", curSM = "off", curVP = "integrity", harnessMode = "claude-codex";
  // P-8 2단 v10(2차 B1): 필드별 '사용자 편집' 플래그 — touched=사용자가 실제로 만졌고(AND) 값이 정본과 다름.
  // 값 비교만으로는 다른 창의 외부 변경(app 갱신)이 로컬 편집으로 오인돼 옛값 되돌림 lost-update가 남는다.
  var segTouched = { vm:false, im:false, sm:false, vp:false, vb:false };
  let appVM = null, appIM = null, appSM = null, appVP = null;
  let appRulesC = null, appRulesX = null; // P-8 2단 v10: 규칙 텍스트 정본 기준선 — '바뀐 필드만' 저장 판정용(dirty 제한)
  let curVB = "", appVB = null; // P-12 2b: 왕복 예산 초안/저장값(문자열 — ""=무제한, 숫자 문자열=상한)
  var scoutNames9 = null; // 정찰 담당 표시명 묶음(호스트가 브릿지 정본 scoutArmNames 로 계산 — 문구 감사 2026-09-21). 화면은 이름을 짓지 않고 표시 언어로 고른다.
  function scoutName(k){ var m = scoutNames9 ? (UI_EN ? scoutNames9.en : scoutNames9.ko) : null; return (m && m[k]) || (k==="defaultText" ? T("모드 기본 정찰 담당","the mode's default scout") : String(k)); }
  function armName(arm){ return scoutName(arm==="deepseek" ? "deepseek" : arm==="codex" ? "codex" : "self"); }
  function armText(arm){ return scoutName(arm==="deepseek" ? "deepseekText" : arm==="codex" ? "codexText" : "selfText"); } // 이름+비용 구절(안내문용)
  function noKeyArm9(av){ if(av && (av.noKeyArm==="self"||av.noKeyArm==="codex")) return av.noKeyArm; if(scoutNames9 && (scoutNames9.noKeyArm==="self"||scoutNames9.noKeyArm==="codex")) return scoutNames9.noKeyArm; var d9 = (scoutNames9 && scoutNames9.defaultArm) || (av && av.defaultArm) || "self"; return av && (av.raw==="self"||av.raw==="codex") ? av.raw : d9; } // 키 없을 때 실제 실행될 담당(정찰 카드 상태 → 상시 상태 → 규칙 폴백 · 4판 blocker)
  function noKeyReady9(av){ if(av && typeof av.noKeyReady==="boolean") return av.noKeyReady; if(scoutNames9 && typeof scoutNames9.noKeyReady==="boolean") return scoutNames9.noKeyReady; return true; } // 그 담당의 준비 상태(5판 blocker: 키 있는 DeepSeek 의 ready 를 빌리지 않음 · 정찰 off 면 상시 상태 · 둘 다 없으면(구 판) 준비로 간주)
  var mxDraft = null; // 묶음 3: 발췌 범위 미저장 초안 {files, chars, slot} — 15초 상태 갱신이 줄을 다시 그려도 입력을 지키고, 저장이 확인되거나(정본=초안) 기본값을 누를 때만 비운다(검증 1판 blocker)
  let appCkC = null, appCkX = null; // 체크박스 '마지막 적용값'(hold 판정용 — 미저장 체크 변경이 언어 전환에 덮이지 않게)
  let curPerm = "";   // 지금 Claude Code 권한 모드(active.json) — plan 게이트 표시용
  let curRS = "";     // 두뇌 설정 폼에서 고른 생각강도("" = 기본). 모델은 입력칸 값 직접 사용.
  let appRS = null, appModel = null;  // 저장돼 적용 중인 두뇌 설정(미저장 편집 보존용 dirty 비교 기준)
  // (Claude 두뇌 카드 관련 webview 변수·헬퍼 제거됨 — 카드 폐기. 어긋남은 상태바 drift 경고로.)
  let AVAIL = [];     // 계정 캐시 모델·모델별 생각강도(서버에서 받은 것 — 하드코딩 아님)
  const RSKO = UI_EN ? {} : {minimal:"최소", low:"낮음", medium:"보통", high:"높음", xhigh:"매우높음", pro:"프로"}; // 표시 라벨(코덱스 카드 전용·없는 값은 원문). Claude 카드는 영문 원값 사용(아래 별도)
  // 선택한 모델이 지원하는 생각강도만 버튼으로(계정·모델별로 다름). 모델 미선택이면 가능한 값 합집합.
  function renderReasonButtons(slug){
    const seg=$("segReason"); if(!seg) return; seg.replaceChildren();
    let levels=[]; const m=AVAIL.find((x)=>x.slug===slug);
    if(m) levels=m.levels;
    else { const u=new Map(); AVAIL.forEach((x)=>x.levels.forEach((l)=>u.set(l.effort,l.description))); levels=[...u].map(([effort,description])=>({effort,description})); }
    const cacheOk = AVAIL.length>0;
    if(!levels.length) levels=["low","medium","high"].map((e)=>({effort:e,description:""})); // 캐시/레벨 전무 폴백
    // 저장된 선택이 목록에 없을 때: 캐시 정상 & 그 모델이 진짜 안 받으면 기본으로 리셋(모델 전환).
    // 그 외(캐시 실패·커스텀/미매칭 모델)엔 저장값을 raw 버튼으로 보존해 절대 잃지 않게 한다.
    if(curRS && !levels.some((l)=>l.effort===curRS)){
      if(cacheOk && m) curRS="";
      else levels=[...levels,{effort:curRS,description:T("저장된 값(현재 목록에 없음)","saved value (not in current list)")}];
    }
    const mk=(rs,label,desc)=>{const b=document.createElement("button");b.setAttribute("data-rs",rs);b.textContent=label;if(desc)b.title=desc;return b;};
    seg.appendChild(mk("",T("기본","default")));
    levels.forEach((l)=> seg.appendChild(mk(l.effort, RSKO[l.effort]||l.effort, l.description)));
    highlightSeg("segReason","data-rs",curRS);
  }
  let shownVM, shownIM, shownPerm, shownSM;   // 마지막으로 그린 상태 — watcher 중복 렌더가 진행 중 깜빡임을 지우지 않게
  function lblIM(im){ return im==="off"?T("꺼짐","off"):im==="plan"?T("플랜 때만","plan only"):T("항상","always"); }
  function lblVM(vm){ return vm==="off"?T("안 함","off"):vm==="code"?T("코드 변경 시","on code change"):vm==="plancode"?T("플랜·코드 시","plan·code"):T("모든 턴","every turn"); }
  function flashNode(n){ if(!n) return; n.classList.remove("flashpulse"); void n.offsetWidth; n.classList.add("flashpulse"); }
  function setStage(node, on, why){ if(!node) return; node.classList.toggle("off", !on); node.classList.toggle("on", on); const m=node.querySelector(".sbmark"); if(m) m.textContent=on?"✓":"✗"; const w=node.querySelector(".sbwhy"); if(w) w.textContent=why; }
  // 저장된 상태(appVM/appIM)로 지도 화살표 + '지금 받는 것'을 그린다. prev와 다른 항목은 깜빡.
  function renderApplied(prevVM, prevIM){
    if(shownVM===appVM && shownIM===appIM && shownPerm===curPerm && shownSM===appSM) return;  // 변화 없으면 DOM 안 건드림 → 진행 중 깜빡임 보존
    shownVM=appVM; shownIM=appIM; shownPerm=curPerm; shownSM=appSM;
    const inj=$("faInject"), ver=$("faVerify");
    if(inj){ inj.className="farrow"+(appIM!=="off"?"":" off"); const v=$("faInjectVal"); if(v) v.textContent=lblIM(appIM); }
    if(ver){ ver.className="farrow"+(appVM!=="off"?"":" off"); const v=$("faVerifyVal"); if(v) v.textContent=lblVM(appVM); }
    // 정찰(3트랙) 둘째 줄 + 상단 히어로 정찰자 카드 — 켜졌을 때만 등장(2트랙=기존 모습 그대로).
    // 검증 흐름과 별개 축이라 별도 줄(일렬이면 '검증 후 정찰' 오독 — 사용자 지적 반영). 라벨은 실행 경로를 정직 표기(직접/자동 지시).
    const son = appSM==="on";
    const sf=$("scoutFlow"); if(sf) sf.style.display = son?"":"none";
    const hs=$("heroScout"); if(hs) hs.style.display = son?"":"none";
    const sv=$("faScoutVal"); if(sv) sv.textContent = son?T("켜짐 · 지도는 직접/자동 지시 실행","on · maps run directly or via auto-directive"):T("꺼짐","off");
    // [UI 개편 1차] 상단바 '작업 깊이' 미러 — 표시 전용(적용값만 반영). 쓰기 경로는 검증 카드 segScout의
    // 초안·저장 상태기계 그대로다(상단 즉시 토글은 초안 보호를 우회하므로 만들지 않는다 — 클릭=설정 위치로 이동).
    { const tb=$("tbTrack"); if(tb){ tb.style.display = appSM===null?"none":""; tb.querySelectorAll("button[data-tbsm]").forEach(function(x){ x.classList.toggle("on", x.getAttribute("data-tbsm")===(son?"on":"off")); }); } }
    // 검증 토글 직하 단계 패널: 검증 ON이면 ①③ 켜짐, ②는 검증할 때. OFF면 ①③ 꺼짐, ②는 수동 ask 때만.
    const von = appVM!=="off";
    const st=$("sbState"); if(st) st.textContent = von ? lblVM(appVM) : T("꺼짐","off");
    { const bg=$("sbStateBadge"); if(bg) bg.style.color = von ? "var(--vscode-charts-green)" : "var(--vscode-descriptionForeground)"; } // 상태 배지 색(켜짐=초록/꺼짐=회색)
    setStage($("sbTransmit"), von, von?T("검증 켜짐 → 적용","verify on → applied"):T("검증 꺼짐 → 안 들어감","verify off → not injected"));
    setStage($("sbVerify"), von, von?T("검증할 때 적용","applied when verifying"):T("자동 검증 없음 (수동 ask 땐 들어감)","no auto verify (still applied on manual ask)"));
    setStage($("sbRejudge"), von, von?T("검증 켜짐 → 적용","verify on → applied"):T("검증 꺼짐 → 안 들어감","verify off → not injected"));
    if(prevIM!=null && prevIM!==appIM){ flashNode(inj); }
    if(prevVM!=null && prevVM!==appVM){ flashNode(ver); flashNode($("sbTransmit")); flashNode($("sbVerify")); flashNode($("sbRejudge")); }
  }
  function highlightSeg(segId, attr, v){ const s=$(segId); if(s) s.querySelectorAll("button").forEach((b)=>b.classList.toggle("on", b.getAttribute(attr)===v)); }
  function markDirty(){ const d=$("dirtyHint"); if(d) d.style.display = ((curVM!==appVM)||(curIM!==appIM)||(curSM!==appSM)||(appVP!==null&&curVP!==appVP)||(appVB!==null&&curVB!==appVB)) ? "" : "none"; try { reportCardDirty(); } catch(e){ /* 선언 전 호출 없음 — 방어 */ } }
  $("segVerify").addEventListener("click", (ev)=>{ if(cardM.saving()) return; const b=ev.target.closest("[data-vm]"); if(b){ curVM=b.getAttribute("data-vm"); segTouched.vm=true; highlightSeg("segVerify","data-vm",curVM); markDirty(); } });
  $("segProfile").addEventListener("click", (ev)=>{ if(cardM.saving()) return; const b=ev.target.closest("[data-vp]"); if(b){ curVP=b.getAttribute("data-vp"); segTouched.vp=true; highlightSeg("segProfile","data-vp",curVP); markDirty(); } });
  // P-12 2b: 예산 입력 — cardMachine 편승(저장 중 편집 무시·초안은 markDirty 축에 합류)
  var vbEl=$("vBudget"); if(vbEl) vbEl.addEventListener("input", function(){ if(cardM.saving()) return; curVB=String(vbEl.value||"").trim(); segTouched.vb=true; markDirty(); });
  try { var rmg=$("rfmGuide"); if(rmg) rmg.addEventListener("click", function(){ vscode.postMessage({type:"openRulesFlowGuide"}); }); } catch(e){ /* 무해 */ }
  try { var rfg=$("rfGoSetup"); if(rfg) rfg.addEventListener("click", function(){ var t0=$("envCard"); if(t0 && t0.style.display!=="none"){ gotoEl(t0); } else { var tb=document.querySelector('.tabbtn[data-tab="setup"]'); if(tb) tb.click(); } }); } catch(e){ /* 무해 */ }
  try { var pr9=$("vbPresets"); if(pr9) pr9.addEventListener("click", function(ev){ var b=ev.target && ev.target.closest ? ev.target.closest("button") : null; if(!b || cardM.saving()) return; var v=b.getAttribute("data-vb"); if(v===null) return; var el=$("vBudget"); if(!el) return; el.value=v; curVB=v; segTouched.vb=true; markDirty(); }); } catch(e9) { /* 버튼 연결 실패는 버튼만 — 초기화 전체를 죽이지 않음 */ } // 상한 추천 버튼(실사고 2026-07-22: safe는 5009행 const라 초기화 구간에서 TDZ ReferenceError → 웹뷰 스크립트 전체 즉사·전 버튼 무반응. 초기화 구간에서는 safe 사용 금지)
  $("segScout").addEventListener("click", (ev)=>{ if(cardM.saving()) return; const b=ev.target.closest("[data-sm]"); if(b){ curSM=b.getAttribute("data-sm"); segTouched.sm=true; highlightSeg("segScout","data-sm",curSM); markDirty(); } });
  $("segInject").addEventListener("click", (ev)=>{ if(cardM.saving()) return; const b=ev.target.closest("[data-im]"); if(b){ curIM=b.getAttribute("data-im"); segTouched.im=true; highlightSeg("segInject","data-im",curIM); markDirty(); } });
  $("segReason").addEventListener("click", (ev)=>{ const b=ev.target.closest("[data-rs]"); if(b){ curRS=b.getAttribute("data-rs"); highlightSeg("segReason","data-rs",curRS); } });
  $("mModel").addEventListener("change", ()=> renderReasonButtons($("mModel").value.trim()));  // 모델 바꾸면 그 모델의 생각강도로 버튼 교체(select=change)
  $("saveModel").addEventListener("click", () => {
    pendingSave = {target:"model"};  // 성공 플래시는 saveResult(ok) 받을 때
    vscode.postMessage({type:"saveModelPref", model: $("mModel").value.trim(), reasoning: curRS});
  });
  $("resetModeModel").addEventListener("click", () => vscode.postMessage({type:"clearCodexCodexModelPref"}));
  $("resetModeVerifier").addEventListener("click", () => vscode.postMessage({type:"clearCodexCodexVerifier"}));
  // (Claude 두뇌 관리 카드 제거됨 — effort 버튼·모델 select 핸들러 삭제. 모델/추론 어긋남은 상태바 drift 경고로.)
  $("saveVT").addEventListener("click", () => {
    let n = parseInt($("vtMin").value, 10);
    if (!Number.isFinite(n)) n = 8;
    n = Math.max(1, Math.min(60, n));  // 1~60분(브릿지와 같은 규칙) — 잘못된 입력은 보정
    $("vtMin").value = n;
    pendingSave = {target:"timeout"};
    vscode.postMessage({type:"saveVerifyTimeout", min: n});
  });
  // scoutArm 클릭 판정(순수 — 테스트가 산출물에서 추출 실행): 재클릭 판정은 '명시 선택(curSel)'과만 비교.
  // 미지정(null)은 어떤 클릭도 저장(명시화 — 미지정과 명시 self는 지시 문구가 다른 별개 상태: 1차 blocker①).
  function scoutArmClick(curSel, arm){ return curSel===arm ? "noop" : "save"; }
  function flashSaved(node, msg){ if(!node) return; node.textContent = msg || T("저장됨 ✓ (다음 턴부터 적용)","Saved ✓ (applies from next turn)"); node.classList.remove("flash"); void node.offsetWidth; node.classList.add("flash"); }
  $("cands").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-relink]");
    if (b) { vscode.postMessage({type:"relink", id:b.getAttribute("data-relink")}); return; }
    const x = ev.target.closest("[data-del]");
    if (x) { vscode.postMessage({type:"hideSession", id:x.getAttribute("data-del")}); return; }
  });
  $("hiddenWrap").addEventListener("click", (ev) => {
    const t = ev.target.closest("#hiddenToggle");
    if (t) { const box=$("hiddenList"); const open=box.style.display==="none"; box.style.display=open?"":"none"; t.textContent = open ? T("숨긴 세션 접기","Hide hidden sessions") : T("숨긴 세션 "+box.children.length+"개 보기", "Show "+box.children.length+" hidden sessions"); return; }
    const r = ev.target.closest("[data-restore]");
    if (r) { vscode.postMessage({type:"restoreSession", id:r.getAttribute("data-restore")}); return; }
    const p = ev.target.closest("[data-purge]");
    if (p) { vscode.postMessage({type:"purgeSession", id:p.getAttribute("data-purge")}); return; }
    const x = ev.target.closest("[data-del]");
    if (x) { vscode.postMessage({type:"hideSession", id:x.getAttribute("data-del")}); return; }
  });
  // [UI 개편 2차 보수] 교차 패널 이동 단일 경로 — 패널 재편 후 대상이 비활성 패널 안이면 scrollIntoView가
  // 조용히 무효(display:none)라, 담는 패널을 먼저 활성화(기존 tabbtn 클릭=단일 전환 경로)한 뒤 스크롤한다.
  function gotoEl(t){
    if(!t) return;
    var p9=t.closest(".tab-panel");
    if(p9 && !p9.classList.contains("active")){ var tb9=document.querySelector('.tabbtn[data-tab="'+p9.id.replace(/^tab-/,"")+'"]'); if(tb9) tb9.click(); }
    t.scrollIntoView({behavior:"smooth",block:"center"});
  }
  // 온보딩: '이동' 버튼=대상 패널 활성화+스크롤+강조, 끄기=기억 dismiss, 다시 보기=복원
  $("onboard").addEventListener("click", (ev) => {
    const g = ev.target.closest("[data-go]");
    if (g) { const t=$(g.getAttribute("data-go")); if(t){ clearTimeout(pendingScroll); gotoEl(t); t.classList.remove("glow"); void t.offsetWidth; t.classList.add("glow"); } return; }
    const c = ev.target.closest("[data-cmd]");
    if (c) { vscode.postMessage({type:c.getAttribute("data-cmd")}); return; }
    if (ev.target.closest("#obClose")) { vscode.postMessage({type:"dismissOnboard"}); return; }
    if (ev.target.closest("#obReopen")) { vscode.postMessage({type:"showOnboard"}); return; }
  });
  let pendingScroll;  // 대기 중 스크롤 타이머(연속 저장 시 취소용)
  let pendingSave = null;  // 저장 요청의 의도(성공 시 어떤 피드백을 줄지) — saveResult(ok) 받을 때 사용
  // '화면에 렌더된 언어' 추적 — 저장은 항상 '보던 슬롯'으로 간다(전역 언어가 그 사이 바뀌어도, 이 창이든 다른 창이든).
  // 편집 중(dirty) 언어가 바뀌면 그 카드는 옛 언어 화면 그대로 '동결'(hold)되고, 저장하면 옛(보던) 슬롯에 저장된다
  // → 한국어 편집분이 영어 칸에 저장되는 슬롯 오염 차단(Codex 검증 반례 반영).
  let renderedLangC = null, renderedLangB = null;
  // P-8 1단: 체크박스는 초안 없이 토글 즉시 저장 — 필드별 단일-flight(응답까지 그 박스만 비활성).
  // ckModeLock: 모드 전환 클릭~다음 state 사이엔 화면 체크박스가 옛 모드 의미라 입력 잠금(잘못된 필드 기록 방지).
  var ckModeLock = false;
  // [P8-CKM-BEGIN] 체크박스 요청 수명 상태기 — 순수(DOM·타이머·전역 참조 없음). tests/p8-checklist.test.js가 이
  // 블록을 그대로 추출·실행해 순서 반례(모드 경합 state→staleMode, 응답 유실→만료→정본 state, 문서 세대 재사용)를
  // 검증한다. 규약: 실패·만료='hold'(재활성·되돌림 금지 — 정본 state만 값·활성화 적용 · Codex 5차 반례 봉합),
  // 불일치 응답='ignore'(해제도 되돌림도 없는 완전 no-op — 새 요청의 single-flight를 못 풂 · Codex 3차 봉합).
  function ckMachine(){
    var pending = null;
    return {
      idle: function(){ return !pending; },
      begin: function(rid, field, lang, timer){ pending = { id: rid, field: field, lang: lang, timer: timer }; },
      // saveResult 소비 — reqId+field(성공 응답에만 실림·있을 때만 대조)+lang 전부 일치해야 요청이 끝난다.
      // 성공이라도 요청 당시의 field·lang이 '소비 시점의 화면'(curField·curLang)과 다르면 commit 금지(Codex 6차
      // 대칭 반례: 옛 모드 저장 성공 응답이 모드 변경을 건너와 옛 값을 새 화면 기준선으로 오염) — 저장 자체는
      // 디스크에 유효하므로 UI만 hold, 정본 state가 새 화면 좌표의 값을 채운다.
      result: function(resp, curField, curLang){
        if (!pending || resp.reqId !== pending.id || (resp.field && resp.field !== pending.field) || (resp.lang || null) !== pending.lang) return { act: "ignore" };
        var pd = pending; pending = null;
        if (!resp.ok || pd.field !== curField || pd.lang !== curLang) return { act: "hold", pd: pd };
        return { act: "commit", pd: pd };
      },
      // 타임아웃 만료 — '그 요청'이 아직 대기 중일 때만 끝낸다(매칭 응답이 먼저 왔으면 ignore).
      expire: function(rid){ if (!pending || pending.id !== rid) return { act: "ignore" }; var pd = pending; pending = null; return { act: "hold", pd: pd }; },
      // 정본 state 도착 — 대기 중엔 화면 불가침(미응답 저장 보호=skip), 아니면 값 적용+활성화 허가(fill).
      state: function(){ return { act: pending ? "skip" : "fill" }; }
    };
  }
  // [P8-CKM-END]
  var ckM = { claude: ckMachine(), codex: ckMachine() };
  // [P9V-CARD-BEGIN] 계약 카드 슬롯·저장 수명 상태기 — 순수(DOM·타이머·전역 참조 없음). tests/verify-split.test.js가
  // 이 블록을 추출·실행해 반례(미저장 초안 전환 잠금, 저장 대기 전환 잠금, 외부 전환 hold, 되돌리기, 불일치 응답
  // ignore, 만료)를 검증한다. 규약(모드별 검증 스위치 분리·P-10 공통 계약 2026-07-15): 카드의 값·라벨·저장 대상은
  // 항상 renderedMode(화면에 렌더된 슬롯) 기준 — 런타임 모드가 외부에서 바뀌어도 미저장 초안·저장 대기가 있으면
  // hold(화면 동결·라벨 옛 슬롯 고정), 전환 차단은 데이터 소실·무단 저장이 없는 유일한 fail-closed 선택.
  function cardMachine(){
    var renderedMode = null; // 카드가 렌더된 모드 슬롯(저장·라벨의 권위)
    var pending = null;      // 계약 저장 단일-flight { id, mode, meta }
    return {
      renderedMode: function(){ return renderedMode; },
      saving: function(){ return !!pending; },
      // 수동 모드 전환 허용 — dirty(미저장 초안)나 계약 저장 대기 중이면 잠금(P-10: 규칙·주입·검증을 한 계약으로)
      canSwitch: function(dirty){ return !dirty && !pending; },
      // 저장 시작 — 대상 슬롯은 renderedMode로 동결(그 사이 런타임 모드가 바뀌어도 보던 슬롯에 저장).
      beginSave: function(rid, meta){ if (pending || renderedMode === null) return null; pending = { id: rid, mode: renderedMode, meta: meta || {} }; return pending; },
      // saveResult 소비 — 계약 저장 응답(reqId 일치)만 pending을 끝낸다. 타 저장·낡은 응답은 완전 no-op(권위 불변)
      result: function(resp){ if (!pending || resp.reqId !== pending.id) return { act: "ignore" }; var pd = pending; pending = null; return { act: resp.ok ? "commit" : "fail", pd: pd }; },
      // 만료(응답 유실 liveness) — 그 요청이 아직 대기 중일 때만 해제(fail 취급 · 정본 state 재요청은 호출자 몫)
      expire: function(rid){ if (!pending || pending.id !== rid) return { act: "ignore" }; var pd = pending; pending = null; return { act: "fail", pd: pd }; },
      // 정본 state 도착 — 외부(파일 편집·자동 전환)에서 모드가 바뀌었는데 dirty||pending이면 hold, 아니면 fill
      state: function(curMode, dirty){
        if (renderedMode === null) { renderedMode = curMode; return { act: "fill", first: true }; }
        if (curMode !== renderedMode && (dirty || !!pending)) return { act: "hold", renderedMode: renderedMode };
        renderedMode = curMode; return { act: "fill", first: false };
      },
      // 명시적 되돌리기 — 저장 대기 중엔 불가. 초안 폐기 후 다음 state가 무조건 fill(현재 모드 슬롯 재적재)
      revert: function(){ if (pending) return { act: "ignore" }; renderedMode = null; return { act: "reload" }; }
    };
  }
  // [P9V-CARD-END]
  var cardM = cardMachine();
  var cardSaveTimer = null;
  var cardStLast = { act: "skip" };  // 이번 state 푸시의 상태기 판정(푸시당 1회 호출 — 라벨 블록에서 판정, 카드 블록이 공유)
  var cardNoticeKind = null;         // "hold"=외부 전환 동결 안내(해소 시 자동 숨김) / "warn"=수동 안내(저장·되돌리기로 숨김)
  function cardNotice(msg, kind){ var n=$("cardHold"); if(!n) return;
    // 동일 안내 재호출(매 상태 푸시의 hold/langhold)은 무변화 — 펄스·스크롤 반복 금지(4차 보완 2: 15초마다 깜빡임).
    var same = cardNoticeKind === (kind || "warn") && n.textContent === msg && n.style.display !== "none";
    n.style.display=""; n.textContent=msg; cardNoticeKind = kind || "warn";
    if (same) return;
    if (cardNoticeKind === "warn") { try { gotoEl(n); } catch(e){ /* 무해 */ } } // 안내로 이동(2차 지적 3) — 다른 패널에서 전환 차단 시에도 숨은 설정 패널을 먼저 활성화(교차 패널 이동 [보완] 완결)
    flashNode(n); }
  function hideCardNotice(){ var n=$("cardHold"); if(n) n.style.display="none"; cardNoticeKind = null; }
  // 저장 대기 중 카드 입력 잠금(구현검증 1차 지적 1): 저장은 클릭 시점 DOM 스냅샷을 보내므로, 응답 전 재편집을
  // 허용하면 성공 응답의 contractDirty 일괄 해제가 그 재편집을 '저장된 것'으로 오인해 다음 state가 덮는다(무음 소실).
  // 봉합=응답(또는 만료)까지 textarea·세그·버튼 잠금 — 체크박스는 별도 즉시 저장 상태기(ckMachine)가 자체 잠금.
  function cardInputLock(on){
    var a=$("cClaude"), b=$("cCodex"); if(a) a.readOnly = on; if(b) b.readOnly = on;
    var s=$("saveC"); if(s) s.disabled = on; var rv=$("revertC"); if(rv) rv.disabled = on;
    var vb=$("vBudget"); if(vb) vb.disabled = on; // P-12 2b(구현검증 1차 B5): 저장 중 예산 입력 잠금 — DOM 값과 저장값 분기 차단
  }
  // 카드 미저장 초안 종합(P-10: 규칙 textarea+세그 초안 — 체크박스는 즉시 저장이라 초안 없음)
  function cardDirtyNow(){
    var seg = (appVM!==null && curVM!==appVM) || (appIM!==null && curIM!==appIM) || (appSM!==null && curSM!==appSM) || (appVP!==null && curVP!==appVP) || (appVB!==null && curVB!==appVB);
    return !!(contractDirty.claude || contractDirty.codex || seg);
  }
  // 초안/저장대기 상태를 호스트에 결속(2차 지적 2) — 다른 창발 언어 변경의 HTML 재생성(초안 파괴)을 호스트가 보류.
  // hb=심박(3차 지적 2): dirty=true 동안 매 data 푸시마다 재전송해 호스트 cardDirtyAt을 신선하게 유지 —
  // 15분 백스톱은 '살아있는 웹뷰의 장시간 편집'이 아니라 '죽은 웹뷰'(초안도 이미 소멸)만 fail-open으로 놓는다.
  var lastReportedDirty = null;
  function reportCardDirty(hb){
    var v = !!(cardDirtyNow() || cardM.saving() || baseM.locked() || baseDirty.verify || baseDirty.transmit || baseDirty.rejudge || baseDirty.scout || baseDraftStash.core || baseDraftStash.int); // stash=프로필별 보관 초안 — 소실 방지 결속(P-12·빈 객체=참 오판 금지)
    if (v === lastReportedDirty && !(hb && v)) return;
    lastReportedDirty = v;
    try { vscode.postMessage({ type: "cardDirtyState", dirty: v }); } catch(e){ /* 유실 시 심박·백스톱이 회복 */ }
  }
  // 저장 페이로드와 동일 정규화(3차 지적 3) — 자기치유 비교는 저장이 실제로 기록한 형태(trim·빈 줄 제거)와 같아야
  // '지각 저장 성공=디스크가 초안을 따라잡음'을 정확히 감지한다(원문 비교면 후행 공백만으로 영구 dirty).
  function normLines(s){ return String(s||"").split("\\n").map(function(x){ return x.trim(); }).filter(Boolean).join("\\n"); }
  // 세대 유일성(Codex 4차): 카운터는 문서 재생성마다 0으로 리셋되므로 단독으론 ko→en→ko 왕복 뒤 옛 응답과
  // 충돌 가능 — HTML 빌드마다 새로 뽑히는 CSP nonce를 문서 세대 접두로 결합해 전역 유일 reqId를 만든다.
  var ckDoc = "${nonce}";
  var ckSeq = 0;
  // 좌표는 '화면에 렌더된 슬롯'(cardM.renderedMode) 기준 — 외부 모드 전환 hold 중 런타임 harnessMode와 갈릴 수 있다.
  function ckExpectedField(box){ var cm = cardM.renderedMode() || harnessMode; return cm === "codex-codex" ? (box === "codex" ? "codexVerifierChecklist" : "codexImplementerChecklist") : (box === "codex" ? "codexChecklist" : "claudeChecklist"); }
  // 응답 유실 liveness(Codex 4차→5차 보수): postMessage는 drop될 수 있다(호스트 data push도 drop 로그를 남김).
  // 만료는 pending만 해제(hold) — 여기서 재활성·옛 기준선 되돌림을 하면 그 사이 모드가 바뀐 화면에 옛 모드 값이
  // 노출된다(Codex 5차 반례). disabled 유지+ready로 정본 state를 요청, 값·활성화는 state 채움만 담당(자기 회복:
  // ready가 유실돼도 pending이 비었으므로 다음 어떤 state 푸시든 채움·재활성한다 — 영구 disabled 경로 없음).
  function ckExpire(box, rid){
    if (ckM[box].expire(rid).act !== "hold") return;
    try { vscode.postMessage({ type: "ready" }); } catch(e){}
  }
  [["ckClaude","claude"],["ckCodex","codex"]].forEach(function(pr){
    var el = $(pr[0]); if(!el) return;
    el.addEventListener("change", function(){
      if (!ckM[pr[1]].idle() || ckModeLock) return;
      el.disabled = true;
      ckSeq++;
      var rid = ckDoc + ":" + ckSeq;
      ckM[pr[1]].begin(rid, ckExpectedField(pr[1]), renderedLangC || null, setTimeout(function(){ ckExpire(pr[1], rid); }, 5000));
      vscode.postMessage({ type: "saveChecklist", box: pr[1], value: el.checked, lang: renderedLangC || undefined, mode: cardM.renderedMode() || harnessMode, reqId: rid });
    });
  });
  $("saveC").addEventListener("click", () => {
    if (cardM.saving()) return;   // single-flight — 응답 전 중복 저장 금지(잠금 권위=cardM)
    clearTimeout(pendingScroll);  // 직전 저장의 대기 스크롤 취소
    const toLines = (s) => s.split("\\n").map((x) => x.trim()).filter(Boolean);
    const imCh = curIM!==appIM, vmCh = curVM!==appVM;  // 도안(넣는 시점/검증 모드)에 영향 주는 변경인가 — 성공 시 펄스용
    ckSeq++; var rid = ckDoc + ":c" + ckSeq;
    var beg = cardM.beginSave(rid, {imCh:imCh, vmCh:vmCh});
    if (!beg) return; // 렌더 전(renderedMode 미확정) — 저장 대상 슬롯을 모름
    cardInputLock(true); // 응답 전 재편집 차단(스냅샷 이후 편집이 성공 응답의 dirty 일괄 해제에 휩쓸리는 무음 소실 봉합)
    reportCardDirty(); // 저장대기 시작 — 호스트 언어 재생성 보류 결속
    // 응답 유실 liveness: 만료(120초 — 3트랙 켜기 모달 등 저장 앞 사용자 결정 시간 포함)면 잠금 해제+정본 state 재요청.
    // 만료 후 늦게 도착한 응답은 reqId 불일치로 ignore(저장 자체는 beg.mode 슬롯에 유효 — 아래 fill의 dirty
    // 자기치유가 '디스크=초안'을 감지해 dirty를 풀므로 전환 잠금이 영구화하지 않는다 · 구현검증 1차 지적 3).
    clearTimeout(cardSaveTimer);
    cardSaveTimer = setTimeout(function(){ if (cardM.expire(rid).act === "fail") { cardInputLock(false); reportCardDirty(); try { vscode.postMessage({type:"ready"}); } catch(e){} } }, 120000);
    // 저장 대상 모드=beg.mode(렌더된 슬롯) — 런타임 harnessMode가 그 사이 바뀌어도 보던 슬롯에 저장(오염 방지).
    // P-8 2단 v10(구현검증 1차 B1): '바뀐 필드만' — 각 필드에 touched(현재 화면값≠마지막 정본 기준선)를 동봉해
    // 호스트가 낡은 창의 미변경 값으로 다른 창의 갱신을 되돌리는 lost-update를 구조 차단(프로필·예산과 동일 규약 확장).
    // touched=사용자 편집(segTouched·contractDirty) AND 값이 정본과 다름(2차 B1) — 외부 창 변경의 app 갱신이
    // 로컬 편집으로 오인되는 것도, 동일값 재클릭의 무의미 물질화(굳힘)도 양쪽 다 차단.
    vscode.postMessage({type:"saveContract", lang: renderedLangC || undefined, harnessMode: beg.mode, reqId: rid,
      claude: toLines($("cClaude").value), claudeRulesTouched: (contractDirty.claude===true && appRulesC!==null && normLines($("cClaude").value)!==normLines(appRulesC)),
      codex: toLines($("cCodex").value), codexRulesTouched: (contractDirty.codex===true && appRulesX!==null && normLines($("cCodex").value)!==normLines(appRulesX)),
      verifyMode: curVM, verifyModeTouched: (segTouched.vm && appVM!==null && curVM!==appVM),
      verifyProfile: curVP, verifyProfileTouched: (segTouched.vp && appVP!==null && curVP!==appVP),
      verifyBudget: curVB, verifyBudgetTouched: (segTouched.vb && appVB!==null && curVB!==appVB), // P-12 2b: 명시 변경만(굳힘 금지·빈값=무제한)
      claudeInjectMode: curIM, injectModeTouched: (segTouched.im && appIM!==null && curIM!==appIM),
      scoutMode: curSM, scoutModeTouched: (segTouched.sm && appSM!==null && curSM!==appSM)}); // 체크리스트는 토글 즉시 저장(P-8 1단) — 버튼 저장에서 제외
    // 성공 플래시·스크롤은 saveResult(ok)에서 (저장 실패 시 거짓 성공 방지)
  });
  $("revertC").addEventListener("click", function(){
    // 명시적 되돌리기(설계 확정 2026-07-15): 초안 폐기+적용값 재적재+dirty 해제 — 이것 없이는 저장을 원치 않는
    // 사용자가 전환 잠금을 풀 수 없다. 저장 응답 대기 중엔 불가(cardM이 거부).
    if (cardM.revert().act !== "reload") { cardNotice(T("저장 응답을 기다리는 중이에요 — 잠시 후 다시 시도하세요.","A save is still in flight — try again shortly.")); return; }
    contractDirty = {};
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch(e){ /* 무해 */ }
    hideCardNotice();
    reportCardDirty(); // 결속 갱신을 ready보다 먼저 — 호스트가 stale true로 보류 유지 중 false 도착 순서 보장(3차 지적 1)
    try { vscode.postMessage({type:"ready"}); } catch(e){ /* state 폴링이 대체 */ }
  });
  $("revertB").addEventListener("click", function(){
    // 기본 원칙 되돌리기(구현검증 2차 지적 3): baseDirty는 저장 성공에만 풀려 '편집 취소' 수단이 없었고,
    // 언어 전환 잠금 안내('저장 또는 되돌리기')가 기본 원칙엔 거짓이 됐다 — 초안 폐기+적용값 재적재로 신설.
    if (baseM.saving()) { cardNotice(T("기본 원칙 저장 응답을 기다리는 중이에요 — 잠시 후 다시 시도하세요.","A stage-baseline save is still in flight — try again shortly.")); return; } // 응답 대기만 잠금 — refillWait(정본 확인 대기)엔 되돌리기가 유일 복구 수단이라 허용(6차 지적 1)
    baseDraftStash = {}; // P-12: '초안 폐기'는 프로필별 보관 초안(stash)도 전부 폐기 — 복귀 시 부활 방지(객체형 유지: null이면 .core 접근이 예외로 재적재를 끊는다 — 검증 blocker ab-2)
    baseDirty = {};
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch(e){ /* 무해 */ }
    hideCardNotice();
    reportCardDirty(); // ready보다 먼저(순서 보장 — 3차 지적 1)
    try { vscode.postMessage({type:"ready"}); } catch(e){ /* state 폴링이 대체 */ }
  });
  // 기본 원칙 저장·복원 전용 single-flight(구현검증 4차 지적 1, 5차 재구성): 공유 pendingSave는 모델·타임아웃·
  // DeepSeek 저장이 덮을 수 있어 revertB 잠금·응답 매칭의 권위가 못 된다 — reqId 결속+입력 잠금+120초 만료.
  // [P9V-BASE-BEGIN] 순수 상태기 — tests/verify-split.test.js가 추출·실행. 핵심 계약(5차 지적 1): 성공(commit)은
  // 잠금을 풀지 않고 refillWait로 넘어가며, '정본 base 값이 화면에 반영되는 fill'에서만 해제(unlock) — 복원 성공
  // 직후 화면에 남은 옛 DOM 값이 '복원됨 ✓' 아래에서 재저장되는 창을 구조적으로 제거한다.
  function baseMachine(){
    var pending = null;      // { id, msg, kind } — 저장(save)/복원(reset) 요청 단일-flight
    var refillWait = false;  // 정본 재렌더 대기 — 성공·만료(결과 불확실) 공통. 이 동안 저장 경로 잠금 유지.
    return {
      saving: function(){ return !!pending; },
      locked: function(){ return !!pending || refillWait; },
      begin: function(rid, msg, kind){ if (pending || refillWait) return null; pending = { id: rid, msg: msg, kind: kind }; return pending; },
      result: function(resp){
        if (!pending || resp.reqId !== pending.id) return { act: "ignore" };
        var pd = pending; pending = null;
        if (!resp.ok) return { act: "fail", pd: pd };
        refillWait = true; return { act: "commit", pd: pd };
      },
      // 만료=결과 불확실(지각 성공이 디스크를 바꿨을 수 있음) — 즉시 해제하면 옛 화면값 재저장 창이 열리므로
      // (6차 지적 1·2) 저장 경로는 계속 잠그고, 정본 fill(다음 상태 푸시)에서만 회복한다. 강제 해제 경로 없음.
      expire: function(rid){ if (!pending || pending.id !== rid) return { act: "ignore" }; var pd = pending; pending = null; refillWait = true; return { act: "uncertain", pd: pd }; },
      fill: function(){ if (!refillWait) return { act: "none" }; refillWait = false; return { act: "unlock" }; }
    };
  }
  // [P9V-BASE-END]
  var baseM = baseMachine();
  var baseSaveTimer = null;
  // P-12: 핵심 프로필 표시 중 여부 — 카드가 core 캐논(실제 주입 문안)을 읽기 전용으로 보여주는 상태.
  // 편집·저장·복원은 무결성 문안 전용이므로 core 표시 중엔 3칸 읽기 전용+버튼 잠금(정찰 ④칸은 프로필 무관).
  var baseCoreView = false;
  var baseEditableNow = true; // 편집 개방: 구런타임 core 폴백만 false
  var baseDraftStash = {}; // 프로필별 미저장 초안 보관함(core/int — 편집 개방으로 양방향 stash)
  function baseInputLock(on){
    ["bVerify","bTransmit","bRejudge"].forEach(function(id){ var e=$(id); if(e) e.readOnly = on || (baseCoreView && !baseEditableNow); });
    var sc=$("bScout"); if(sc) sc.readOnly = on;
    // 버튼은 core 중에도 살아 있다 — 저장·복원이 ④ 정찰 칸에 계속 필요(핵심 중엔 3칸만 저장 대상에서 제외).
    ["saveB","resetB"].forEach(function(id){ var e=$(id); if(e) e.disabled = on; });
    var rv=$("revertB"); if(rv) rv.disabled = baseM.saving(); // 되돌리기는 응답 대기 중에만 잠금 — refillWait의 복구 수단(6차 지적 1)
  }
  function baseBegin(msg, kind){
    var rid = ckDoc + ":b" + (++ckSeq);
    if (!baseM.begin(rid, msg, kind)) return null;
    baseInputLock(true); reportCardDirty();
    clearTimeout(baseSaveTimer);
    baseSaveTimer = setTimeout(function(){
      var ex = baseM.expire(rid);
      if (ex.act !== "uncertain") return;
      // 결과 불확실: 복원(reset) 의도는 초안 폐기가 맞다(지각 성공 시 옛 초안이 '기본값' 위에 재저장되는 오도 차단 —
      // 6차 지적 2). 저장(save) 초안은 보존(지각 성공이면 자기치유가, 실패면 일반 미저장 편집 의미가 담당).
      if (ex.pd && ex.pd.kind === "reset") { baseDirty = {}; try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch(e){ /* 무해 */ } }
      baseInputLock(true); // 저장·복원은 정본 fill까지 잠금 유지, 되돌리기만 열림(baseInputLock이 saving 기준으로 revertB 해제)
      cardNotice(T("저장 결과를 확인하지 못했어요 — 다음 화면 갱신 때 저장된 값으로 정리됩니다. 급하면 '되돌리기'로 다시 불러오세요.","Could not confirm the save — the next refresh will settle to the saved values. Press Revert to reload immediately if needed."));
      reportCardDirty(); try { vscode.postMessage({type:"ready"}); } catch(e){ /* 15초 폴이 대체 */ }
    }, 120000);
    return rid;
  }
  $("saveB").addEventListener("click", () => {
    var rid = baseBegin(null, "save"); if (!rid) return;
    var spVisible = $("bScoutWrap") && $("bScoutWrap").style.display !== "none";
    // P-12: core 표시 중엔 3칸(코드 고정)을 저장 대상에서 제외(baseLocked) — ④ 정찰 칸 저장 통로는 유지.
    if (baseCoreView && !baseEditableNow) cardNotice(T("핵심 프로필 문안(3칸)은 이 런타임에서 코드 고정이라 저장에서 제외됐어요 — 정찰 칸만 저장됩니다.","The core profile text (3 boxes) is code-fixed in this runtime and excluded from this save — only the scout box is saved."));
    vscode.postMessage({type:"saveBase", reqId: rid, lang: renderedLangB || undefined, baseLocked: baseCoreView && !baseEditableNow, profile: baseCoreView ? "core" : "integrity", verifyBaseline:$("bVerify").value, transmit:$("bTransmit").value, rejudge:$("bRejudge").value, scoutBaseline: (spVisible && $("bScout")) ? $("bScout").value : null});
  });
  $("resetB").addEventListener("click", () => {
    var rid = baseBegin(T("기본값으로 복원됨 ✓","Restored to defaults ✓"), "reset"); if (!rid) return;
    if (baseCoreView && !baseEditableNow) cardNotice(T("핵심 프로필 문안(3칸)은 이 런타임에서 코드 고정이라 복원 대상이 아니에요 — 정찰 칸만 복원됩니다.","The core profile text (3 boxes) is code-fixed in this runtime — only the scout box is restored."));
    vscode.postMessage({type:"resetBase", reqId: rid, lang: renderedLangB || undefined, baseLocked: baseCoreView && !baseEditableNow, profile: baseCoreView ? "core" : "integrity", scout: !!($("bScoutWrap") && $("bScoutWrap").style.display !== "none")});
  });
  // 탭 토글(현황 / 검증 통계) — 클릭한 버튼·패널만 active
  document.querySelectorAll(".tabbtn").forEach(function(b){
    b.addEventListener("click", function(){
      var t = b.getAttribute("data-tab");
      document.querySelectorAll(".tabbtn").forEach(function(x){ x.classList.toggle("active", x===b); });
      document.querySelectorAll(".tab-panel").forEach(function(p){ p.classList.toggle("active", p.id===("tab-"+t)); });
    });
  });
  // [UI 개편 2차] 개요 패널 — 전부 기존 상태값 재조립(새 계산·새 메시지 없음). 표시는 textContent만(innerHTML 금지).
  // '사용자 결정 필요'는 사람 판단이 필요한 것만 합산: 미확인 경보·보관함 [주의]·근거 재확인 열린 경고·MAP 대기 선택·수칙서 승인 대기·사람 조치 보강 보류.
  // 합산 구성은 순수 함수 decideActs로 분리 — 테스트가 컴파일 산출물에서 추출해 '합계'까지 실행으로 잠근다(R11 blocker③).
  // [HARNESS-STRUCTURE §B3 · D4] 수칙 흐름 4칸 — 항상 그린다(빈 상태는 '왜 비었는지' 문장). 자료=d.rulesFlow(브릿지 순수 계산). 교차 패널 이동은 gotoEl 단일 경로.
  function rfWhen(ts){ var dt=new Date(ts||""); if(isNaN(dt.getTime())) return ""; return (dt.getMonth()+1)+"/"+dt.getDate()+" "+String(dt.getHours()).padStart(2,"0")+":"+String(dt.getMinutes()).padStart(2,"0"); }
  function rfSet(id, lines, fold){ var c=$(id); if(!c) return; var b=c.querySelector(".rf-body"); if(!b) return; b.replaceChildren(); b.classList.remove("muted");
    (lines||[]).forEach(function(ln){ var d9=el("div","ovline"); if(typeof ln==="string") d9.textContent=ln; else { var n9=el("span","rf-num",String(ln.num)); d9.appendChild(n9); d9.appendChild(document.createTextNode(" "+ln.text)); } b.appendChild(d9); });
    if(fold&&fold.items&&fold.items.length){ var dt=document.createElement("details"); var sm=document.createElement("summary"); sm.style.cssText="cursor:pointer;font-size:11px"; sm.textContent=fold.summary; dt.appendChild(sm);
      fold.items.forEach(function(it){ var li=el("div","ovline muted"); li.style.fontSize="11px"; li.textContent="· "+(it.op?"["+it.op+"] ":"")+(it.title||it.id)+(it.status?" — "+it.status:""); dt.appendChild(li); }); b.appendChild(dt); } }
  // [2026-10-18 사용자 요청] 수칙 도우미(분류·서고 선별·정리 담당)의 '어느 회사의 별도 1회 실행 · 어떤 모델'을 한 곳에서 짓는다.
  // 회사 자료=d.rulesFlow.helpers(브릿지 — 정리 담당은 실행과 같은 curatorArmView) · 모델=Claude 는 지정 없음(Claude Code 기본) / Codex 는 고급설정 정찰 모델 공유 / DeepSeek 은 DeepSeek 설정.
  function rfMarks(host, pairs){ var w=document.createElement("div"); w.style.cssText="margin-top:3px;display:flex;flex-wrap:wrap;gap:2px"; pairs.forEach(function(pr){ var c=document.createElement("span"); c.className="pfm"; c.style.whiteSpace="normal"; var l=document.createElement("span"); l.textContent=pr[0]+" "; c.appendChild(l); var b=document.createElement("b"); b.textContent=pr[1]; c.appendChild(b); w.appendChild(c); }); host.appendChild(w); }
  function rfArmCo(a){ return a==="codex"?"Codex":a==="deepseek"?"DeepSeek":"Claude"; }
  function rfArmModel(a, d){ var sc=d.scoutCodex||{}; if(a==="codex") return (sc.model||T("codex 기본 모델","codex default model"))+" · "+(sc.reasoning||T("기본 추론 강도","default effort")); if(a==="deepseek") return (d.deepseek&&d.deepseek.model)||"DeepSeek"; return T("Claude Code 기본 모델","Claude Code default model"); }
  function rfBothModels(d){ return "Claude → "+rfArmModel("self",d)+" · Codex → "+rfArmModel("codex",d); }
  function rfHelpers(d){ var h=d.rulesFlow&&d.rulesFlow.helpers; if(h) return h; var cc=!!(d.contract&&d.contract.harnessMode==="codex-codex"); return { mode: cc?"codex-codex":"claude-codex", track: (d.contract&&d.contract.scoutMode==="on")?3:2, impl: cc?"codex":"self", curator: null }; } // 구 브릿지=정리 담당 회사 모름(null)
  function rfCuratorSrc(h){ if(!h||!h.curator) return T("어느 회사가 맡는지 읽지 못했어요(창을 다시 로드)","could not read which company handles it (reload the window)");
    if(h.curator.source==="scout") return T("3트랙의 탐색 담당 선택을 따름","follows the 3-track scout choice")+(h.curator.degraded==="no-key"?T(" — DeepSeek 키가 없어 모드 기본이 대신 맡음"," — no DeepSeek key, so the mode default handles it"):"");
    return T("운용 모드("+(h.mode==="codex-codex"?"코덱스-코덱스":"클로드-코덱스")+")를 따름 · 고를 수 없음","follows the run mode ("+(h.mode==="codex-codex"?"Codex↔Codex":"Claude↔Codex")+") · not selectable"); }
  function rfCuratorWho(d){ var h=rfHelpers(d); if(!h.curator) return "⚙ "+T("별도 1회 실행","separate one-off run")+" · "+rfCuratorSrc(h); var a=h.curator.arm; return "⚙ "+T("별도 1회 실행","separate one-off run")+" · "+rfArmCo(a)+" · "+rfArmModel(a,d)+" — "+rfCuratorSrc(h); }
  function rfCuratorWhen(nc){ var th=nc&&nc.th; var parts=[T("검증 묶음 마감 "+nc.tickCount+"/"+nc.tickK+"회","verify bundles closed "+nc.tickCount+"/"+nc.tickK)];
    if(th){ parts.push(T("같은 범위 밖 항목으로 지적이 "+th.oosRepeat+"번 넘겨짐","a finding passed to the same out-of-scope item "+th.oosRepeat+"×")); parts.push(T("같은 결함 지적이 "+th.lineage+"회차까지 이어짐","the same defect finding lasting "+th.lineage+" rounds")); }
    parts.push(T("보관 수칙이 "+nc.unusedDays+"일간 한 번도 안 골라짐","a stored rule not picked for "+nc.unusedDays+" days"));
    if(th) parts.push(T("관련 수칙이 정상 범위를 "+th.selOver+"번 넘음","related rules over the normal range "+th.selOver+"×"));
    return T("언제 도나: ","when it runs: ")+parts.join(T(" · "," · "))+T(" 중 하나(같은 신호면 다시 안 부름)"," — any one (same signal = not called again)")+(nc.lastTickTs?T(" · 마지막 검사 "," · last check ")+rfWhen(nc.lastTickTs):T(" · 아직 검사 없음"," · no check yet")); }
  function renderRulesMap(d){
    var h=rfHelpers(d); var setT=function(id,txt){ var e=$(id); if(e) e.textContent=txt; };
    // [구현 검증 1판 blocker f-6dade34f] 분류 회사=대기 중인 말이 나온 대화의 회사(classify providerOf) · 선별 회사=그 차례 구현 담당 회사 — 운용 모드 값으로 단정하지 않는다
    // (Codex 대화에서 모인 말이 남은 채 클로드-코덱스로 바꾸면 실제 분류는 Codex). 두 회사의 모델을 함께 보인다.
    var bothM=rfBothModels(d);
    setT("rfmClsWho", T("말이 나온 대화와 같은 회사","same company as the chat the words came from")); setT("rfmClsModel", bothM);
    setT("rfmSelWho", T("그 차례 구현 담당과 같은 회사","same company as that turn's implementer")); setT("rfmSelModel", bothM);
    var im=$("rfmImpl"); if(im) im.className="fnode actor "+(h.impl==="codex"?"codex":"claude");
    setT("rfmImplWho", h.impl==="codex"?T("Codex 구현 대화","Codex implementer"):T("Claude 구현 대화","Claude implementer"));
    if(h.curator){ setT("rfmCurWho", rfArmCo(h.curator.arm)+" · "+rfArmModel(h.curator.arm,d)); } else setT("rfmCurWho", T("회사 확인 불가","company unknown"));
    setT("rfmCurSrc", rfCuratorSrc(h));
    var nc=d.rulesFlow&&d.rulesFlow.proposals&&d.rulesFlow.proposals.nextCheck; var cw=$("rfmCurWhen"); if(cw&&nc) cw.title=rfCuratorWhen(nc);
    // 고급설정 두 칸 — '이 프로젝트에서 지금 이 설정을 쓰는 곳'(전역 설정이라 다른 프로젝트는 다를 수 있음)
    var on3=h.track===3, se=(on3&&d.scoutArm)?d.scoutArm.eff:null, mm=(on3&&d.mapMode)?d.mapMode.mode:null, ca=h.curator?h.curator.arm:null;
    var cxU=[], dsU=[];
    if(h.impl==="codex"){ cxU.push(T("사용자 말 분류","classifying your words")); cxU.push(T("서고 선별","rule selection")); }
    else cxU.push(T("Codex 대화가 있을 때의 사용자 말 분류·서고 선별","classification & rule selection for Codex chats, if any")); // 1판 blocker f-6dade34f — Claude 모드여도 Codex 대화의 말·차례면 Codex
    if(ca==="codex") cxU.push(T("정리 담당","curator")); if(ca==="deepseek") dsU.push(T("정리 담당","curator"));
    if(se==="codex") cxU.push(T("정찰(영향지도)","recon (impact map)")); if(se==="deepseek") dsU.push(T("정찰(영향지도)","recon (impact map)"));
    if(mm==="precision"||mm==="auto") cxU.push(T("의미 보강","enrichment")); else if(mm) cxU.push(T("의미 보강 결과의 충돌·해소 판정(필요할 때)","adjudicating conflicting enrichment results (when needed)")); // 1판 blocker f-2e2d7712 — 기본형·경제형이어도 해소 판정은 Codex(map-enrich needVerifier → askVerifierResolution)
    if(mm==="economy"||mm==="auto") dsU.push(T("의미 보강","enrichment"));
    var useTxt=function(arr){ return T("이 프로젝트("+(on3?"3트랙":"2트랙")+" · "+(h.mode==="codex-codex"?"코덱스-코덱스":"클로드-코덱스")+")에서 지금 쓰는 곳: ","Used now in this project ("+(on3?"3-track":"2-track")+" · "+(h.mode==="codex-codex"?"Codex↔Codex":"Claude↔Codex")+"): ")+(arr.length?arr.join(" · "):T("없음 — 다른 프로젝트 설정에 따라 쓰일 수 있어요(전역 설정)","none — other projects may use it (global setting)")); };
    setT("scUse", useTxt(cxU)); setT("dsUse", useTxt(dsU));
  }
  function renderRulesFlow(d){
    var rf=d.rulesFlow; var card=$("ovRulesFlow"); if(!card) return;
    if(!rf){ ["rfCore","rfArchive","rfProposals","rfCurator"].forEach(function(id){ rfSet(id,[T("자료 없음 — 브릿지 장부를 읽지 못했어요(설치본 갱신·폴더 확인)","no data — bridge ledgers unreadable (check install / folder)")]); }); return; }
    var c=rf.core, a=rf.archive, p=rf.proposals, u=rf.curator;
    var coreL=[];
    if(c.st==="absent") coreL.push(T("아직 없음 — 대화에서 생긴 기준 제안이 검증 설정에 올라오면 승인해서 시작해요","none yet — when proposals from the conversation appear in Verify Settings, approve them to start"));
    else { coreL.push({num:c.count.total, text:T("항 (전제 "+c.count.supportedEnv+" · 금지 "+c.count.alwaysBlocker+" · 제외 "+c.count.outOfScope+")","items (env "+c.count.supportedEnv+" · blockers "+c.count.alwaysBlocker+" · out-of-scope "+c.count.outOfScope+")")});
      if(c.st==="ok") coreL.push({num:c.injectedChars, text:T("글자가 검증 요청마다 실려요(비용 근거)","chars ride on every verify request (cost basis)")});
      else coreL.push(T(c.st==="unapproved"?"승인 전이라 아직 실리지 않아요":c.st==="mismatch"?"승인 없이 바뀌어 실리지 않아요 — 검증 설정에서 승인":"파일 손상 — 검증 설정에서 다시 저장", c.st==="unapproved"?"not applied yet — approval pending":c.st==="mismatch"?"changed without approval — not applied; approve in Verify Settings":"file corrupt — re-save in Verify Settings")); }
    rfSet("rfCore", coreL);
    var arcL=[];
    if(a.state==="active"){ if(a.count===0) arcL.push(T("관련될 때만 적용되는 수칙 0항 · 정리 담당이 제안하면 채워집니다","0 items — filled when the curator proposes")); else arcL.push({num:a.count+"/"+a.max, text:T("항 보관 · 검증마다 관련분만 골라 실어요(최대 "+a.selectCap.items+"항 · "+a.selectCap.bytes+"바이트)","stored · only relevant ones ride each verification (max "+a.selectCap.items+" items · "+a.selectCap.bytes+" bytes)")}); }
    else if(a.state==="none") arcL.push(T("관련될 때만 적용되는 수칙 0항 · 정리 담당이 제안하면 채워집니다","0 items — filled when the curator proposes"));
    else if(a.state==="broken") arcL.push(T("승인 없이 보관 수칙 파일이 바뀌어 검증이 시작되지 않아요 — 검증 설정에서 확인","stored rules changed without approval — verification blocked; check Verify Settings"));
    else arcL.push(T("도장 없는 보관 파일 — 검증 설정에서 승인하거나 정리","stored file without approval stamp — approve or clean up in Verify Settings"));
    if(a.lastSelection) arcL.push(T("마지막 선별 "+rfWhen(a.lastSelection.ts)+" · "+a.lastSelection.selectedCount+"항 실림","last selection "+rfWhen(a.lastSelection.ts)+" · "+a.lastSelection.selectedCount+" items rode"));
    else if(a.state==="active"&&a.count>0) arcL.push(T("이 저장소의 선별 기록 아직 없음 — 다음 검증부터","no selection record for this repository yet — from the next verification"));
    rfSet("rfArchive", arcL);
    var prL=[]; var nc=p.nextCheck;
    if(p.pending>0) prL.push({num:p.pending+"/"+p.max, text:T("건 승인 대기 — 승인·안 올림은 검증 설정의 제안함","pending — approve / decline in the proposal box (Verify Settings)")});
    else prL.push(T("지금 제안 없음","no proposals right now"));
    // [2026-10-18] 옛 줄은 K 를 '훅 횟수'로 설명했지만 실제 K=검증 묶음 마감 누계였다(틀린 설명) — 조건 설명은 정리 담당 칸으로 옮기고, 여기는 '어디서 들어오고 누가 넣나'만.
    prL.push(T("들어오는 곳: 사용자 말(구현 대화가 올린 것) · 정리 담당 제안 — 수칙서에 넣는 것은 👤 사용자 도장만","comes from: your words (raised by the implementer chat) · curator proposals — only 👤 your stamp puts them into the rulebook"));
    rfSet("rfProposals", prL);
    var cuL=[];
    cuL.push(rfCuratorWho(d));
    cuL.push(rfCuratorWhen(nc));
    if(u.running) cuL.push(T("정리 제안 실행 중","curation running"));
    if(u.lastTs){ var trg=u.lastTrigger==="auto"?T("자동","auto"):u.lastTrigger==="button"?T("버튼","button"):T("수동","manual"); cuL.push(T("마지막 실행 "+rfWhen(u.lastTs)+" · "+trg+" · "+u.lastOutcome+(u.lastReason?" ("+u.lastReason+")":""),"last run "+rfWhen(u.lastTs)+" · "+trg+" · "+u.lastOutcome+(u.lastReason?" ("+u.lastReason+")":""))); }
    else cuL.push(T("아직 실행 없음 — 위 조건이 차면 스스로 돌아요(신호가 없으면 부르지 않아요)","no run yet — runs by itself when a condition above is met (not called without a signal)"));
    var m=u.metrics||{}; cuL.push(T("측정: 채택률 "+m.adoptRate+"% (제안 "+m.proposedTotal+" · 채택 "+m.adopted+" · 안 올림 "+m.declined+") · 서고 "+m.archiveSize+"항 · 선별 초과 "+m.selOverCount+"회 · 미사용 "+m.unusedCount+"항","measures: adoption "+m.adoptRate+"% (proposed "+m.proposedTotal+" · adopted "+m.adopted+" · declined "+m.declined+") · stored "+m.archiveSize+" · selection over-range "+m.selOverCount+" · unused "+m.unusedCount));
    rfSet("rfCurator", cuL, u.lastItems&&u.lastItems.length?{summary:T("마지막 제안 "+u.lastItems.length+"건 보기","show last "+u.lastItems.length+" proposal(s)"), items:u.lastItems}:(u.lastTs?{summary:T("마지막 실행의 제안 없음","last run produced no proposals"), items:[]}:null));
  }
  function decideActs(d){
    var acts9=[];
    // 근거 재확인 카드의 kept는 미확인 evidence-unseen 경보의 부분집합(같은 eventId 결속) — 별도 가산은
    // 한 사건을 두 결정으로 세는 이중 집계다(검증 blocker 2026-08-07). 경보를 종류로 나눠 각 1회만 센다.
    // [HARNESS-STRUCTURE-2026-09-11 §B1 · D3] 정보 등급(info)은 사람 결정이 아니다 — 읽기 흔적(evidence-unseen=info)은 '지금 정할 것'에 세지 않는다
    // (배너·상태바와 같은 규칙: severity warning/error 만 경보). 옛 warning 등급 항목만 종전대로 센다.
    var integAll9=(d.integrity||[]).filter(function(e){ return e && e.ack!==true && e.severity!=="info"; });
    var ev9=integAll9.filter(function(e){ return e.kind==="evidence-unseen"; }).length;
    var ha9=d.enrich?d.enrich.humanAction:null;
    // [이중 집계 금지 — R11 blocker③] 사람 조치 보류 항목이 표시될 때, 같은 상태를 알리는 미확인
    // enrich-parked 경보는 일반 경보 합산에서 제외(한 사건=한 결정 — evidence-unseen 분리와 같은 규칙).
    // 경보 배너 자체에는 그대로 남는다(확인 채널 유지). d.integrity는 호스트에서 이미 이 작업 폴더로 필터됨.
    var ep9=ha9?integAll9.filter(function(e){ return e.kind==="enrich-parked"; }).length:0;
    var integ9=integAll9.length-ev9-ep9;
    if(integ9) acts9.push({n:integ9, tab:null, label:T("미확인 경보 — 위 경보 배너에서 내용 확인 후 '확인'","unacknowledged alerts — review & ack in the banner above")});
    if(ev9) acts9.push({n:ev9, tab:"verify", el:"#chSec", label:T("근거 재확인 경고 열림 — 배너 '확인' 또는 자동 해소 대기","evidence-recheck warnings open — ack in the banner or await auto-clear")}); // el=근거 재확인 카드 실위치(접힘 상자 — 이동 전면 점검 2026-08-26)
    // 보관함은 '갚을 의무 없음' 주차장 — 전량을 '지금 정할 것'으로 세면 급한 일이 묻힌다(사용자 결정 2026-08-07).
    // 검토 기한(due=30일+ 경과 또는 3회+ 재발견) 항목만 긴급 합산에 넣고, 나머지는 합산 밖 '여유' 줄로만 안내.
    var blDue9=d.backlog&&d.backlog.cautionDue?d.backlog.cautionDue:0;
    if(blDue9) acts9.push({n:blDue9, tab:"verify", el:"#blGroupDue", label:T("보관함 검토 기한 항목(오래됨·자주 재발견)","parked items due for review (old or often rediscovered)")}); // el=보관함 실위치(사용자 실보고 2026-08-20: 탭 전환만으로는 접힌 하단 상자에 못 닿음)
    var ic9=d.mapCurrent&&d.mapCurrent.intent&&Number.isFinite(d.mapCurrent.intent.choicePending)?d.mapCurrent.intent.choicePending:0;
    if(ic9) acts9.push({n:ic9, tab:"setup", el:"#intentBox", label:T("MAP 대기 선택","MAP choices waiting")}); // el=선택 대기 상자 실위치(이동 전면 점검 2026-08-26)
    // [상시 표출 2026-08-16 사용자 결정] 선택한 보강 담당이 사람 조치로만 재개되는 보류 — 경보 '확인'을
    // 눌러도 상태가 남아 있는 한 여기 계속 표시(호스트 판정 enrichHumanActionNeeded — 자동 재개 경로가
    // 살아 있는 보류는 애초에 이 값이 비어 조용).
    // ⚠목적지=검증 설정 탭의 #mapModeRow — '다시 시도'·'🔎 다시 점검' 버튼이 실제로 있는 곳. Project MAP
    //   탭은 통계뿐이라 tab:"map"으로 보내면 조치 지점이 없다(사용자 실보고 2026-08-26: 눌러도 그 자리로 못 감).
    if(ha9) acts9.push({n:1, tab:"setup", el:"#mapModeRow", label:ha9==="probe"
      ?T("자동 보강 멈춤 — 담당 준비 점검이 필요해요","auto-enrichment stalled — the provider needs a readiness check")
      :T("자동 보강 멈춤 — 사람 조치로만 재개돼요(다시 시도 등 · 재호출은 사용량 소모)","auto-enrichment stalled — only human action resumes it (e.g. retry · a re-call uses quota)")});
    if(d.envelope&&d.envelope.btn) acts9.push({n:1, tab:"setup", el:"#envCard", label:T("검증 경계(수칙서) 승인 대기","verify-envelope approval pending")}); // el=수칙서 카드 실위치(2026-08-22 실보고 — 탭 상단 오착지 봉합·보관함 두 줄과 동일 계보)
    // [초인종 2026-08-20 사용자 실보고] 수칙서 후보(판단 대기)가 검증 설정 탭 안에만 있어 존재를 알 길이
    // 없었음 — 개요 합산에 편입+해당 위치로 이동(el=교차 패널 스크롤은 gotoEl 경유 규칙).
    var ec0=d.envelope&&d.envelope.cands?d.envelope.cands.filter(function(c9){return !c9.status||c9.status==="proposed";}).length:0; // proposed=장부 유래 후보의 '판단 대기' 상태(R1 blocker①)
    if(ec0) acts9.push({n:ec0, tab:"setup", el:"[data-cands-box]", label:T("수칙서 후보 — 올릴지 판단 대기(효력은 도장부터)","rulebook candidates awaiting your call (effect only after stamp)")});
    // [§7 4-2b] 결정 장부 — 구현자가 못 정하는 것(제품 방향·위험·범위)만 장부에 오르고, 사용자가 고르거나 "네가 정해라"로 답해야 다음 검증이 이어진다.
    var dc9=d.decisions&&d.decisions.open?d.decisions.open:0;
    if(dc9) acts9.push({n:dc9, tab:"verify", el:"#decisionsSec", label:T("결정 장부 — 사용자 답 대기(고르기 또는 '네가 정해라')","decision ledger — awaiting your answer (choose or delegate)")});
    return acts9;
  }
  function renderOverview(d){
    var set9=function(id,v){ var e=$(id); if(e) e.textContent=v; };
    var cc9 = !!(d.contract && d.contract.harnessMode==="codex-codex");
    set9("ovMode", cc9?"Codex ↔ Codex":"Claude ↔ Codex");
    var vm9 = d.contract ? ((cc9 ? d.contract.codexVerifyMode : d.contract.verifyMode) || "off") : null;
    set9("ovVerify", d.live ? (d.live.round>0 ? T("진행 중 · 회차 ","running · round ")+d.live.round : (d.live.key==="selecting"?T("진행 중 · 서고 선별","running · selecting"):T("진행 중 · 준비","running · prep"))) : (vm9===null?"–":(vm9==="off"?T("꺼짐","off"):T("대기 · ","idle · ")+lblVM(vm9)))); // [4a] round 0=회차 예약 전 단계 — '회차 1' 오표기 금지
    var son9 = !!(d.contract && d.contract.scoutMode==="on");
    var h9 = d.mapCurrent && d.mapCurrent.source==="v2" ? d.mapCurrent.health : null;
    set9("ovMap", !son9 ? T("2트랙 — 지도 없음","2-track — no map") : (h9 ? (h9.fresh+"/"+h9.total+(h9.ratios&&h9.ratios.fresh!==null?" · "+Math.round(h9.ratios.fresh*100)+"%":"")) : T("자료 없음","no data")));
    var acts9=decideActs(d);
    var blDue9=d.backlog&&d.backlog.cautionDue?d.backlog.cautionDue:0;
    var blRest9=Math.max(0,(d.backlog&&d.backlog.caution?d.backlog.caution:0)-blDue9);
    var tot9=0; acts9.forEach(function(a9){ tot9+=a9.n; });
    set9("ovDecide", String(tot9));
    var nb9=$("ovNavBadge"); if(nb9){ nb9.textContent=String(tot9); nb9.style.display=tot9?"":"none"; }
    // 검증 배지: 숫자만 있으면 '미확인 개수'로 오독(사용자 지적 2026-08-07) — '회차 N/상한' 표기로.
    // 상한은 편집용 문자열(appVB: ""=상속·"0"=명시 무제한)이 아니라 계약의 실효 숫자로 — C-C는
    // codexVerifyBudget(부재=CL-C 상속·0=무제한 반영 완료), CL-C는 verifyBudget. 0(무제한)=분모 생략(blocker 반영).
    var cap9 = d.contract ? Number(cc9 ? d.contract.codexVerifyBudget : d.contract.verifyBudget) : NaN;
    var vb9=$("vNavBadge"); if(vb9){ if(d.live){ vb9.textContent=(d.live.round>0 ? T("회차 ","rd ")+String(d.live.round)+((Number.isFinite(cap9)&&cap9>=1)?"/"+cap9:"") : (d.live.key==="selecting"?T("선별","sel"):T("준비","prep"))); vb9.style.display=""; } else { vb9.style.display="none"; } } // [4a] round 0=회차 미표기(선별/준비)
    var listBox9=$("ovActionList"), empty9=$("ovActionEmpty");
    if(listBox9){ listBox9.replaceChildren();
      acts9.forEach(function(a9){
        var row9=el("div","ovact"); var btn9=document.createElement("button"); btn9.type="button"; btn9.className="secondary";
        btn9.textContent=a9.n+" · "+a9.label+(a9.tab?" →":"");
        if(a9.tab) btn9.addEventListener("click", function(){
          if(a9.el){ var t0=document.querySelector(a9.el); if(t0){ if(t0.tagName==="DETAILS") t0.open=true; var dp0=t0.closest?t0.closest("details"):null; if(dp0) dp0.open=true; gotoEl(t0); flashNode(t0); return; } } // 대상 실존 시 정확 위치로+접힌 상자는 펼침(보관함 실보고) — 묶음 제목이면 부모 상자를 열고 그 묶음을 비춤 · 부재면 탭 폴백
          var b9=document.querySelector('.tabbtn[data-tab="'+a9.tab+'"]'); if(b9) b9.click();
        });
        row9.appendChild(btn9); listBox9.appendChild(row9);
      });
      // 기한 없는 보관함 잔여 — 합산 제외 '여유' 줄(눌러서 보관함으로 이동만). 급한 일과 시각적으로 구분.
      if(blRest9){ var rx9=el("div","ovact relaxed"); var rb9=document.createElement("button"); rb9.type="button"; rb9.className="secondary";
        rb9.textContent=T("여유 · ","later · ")+blRest9+T("건 — 보관함 판단 대기(기한 없음 · 위 합산 제외 · 채택할 때만 작업) →"," parked — no deadline · not counted above · work only when adopted →");
        rb9.addEventListener("click", function(){ var t0=document.querySelector("#blGroupLater")||document.querySelector("#backlogSec"); if(t0){ if(t0.tagName==="DETAILS") t0.open=true; var dp0=t0.closest?t0.closest("details"):null; if(dp0) dp0.open=true; gotoEl(t0); flashNode(t0); return; } var b9=document.querySelector('.tabbtn[data-tab="verify"]'); if(b9) b9.click(); }); // 여유 묶음 제목으로(없으면 상자) · 보관함 실위치로(펼침 포함) — 실보고 2026-08-20
        rx9.appendChild(rb9); listBox9.appendChild(rx9); }
    }
    if(empty9) empty9.style.display=acts9.length?"none":"";
    var rec9=$("ovRecent");
    if(rec9){ var lab9={"pass":T("통과","pass"),"pass-notes":T("통과(보완)","pass (notes)"),"fail":T("실패","fail"),"inconclusive":T("보류·표지 없음","hold / no verdict")};
      var vs9=(d.turns||[]).filter(function(t9){ return t9 && t9.verdict; }).slice(-3).reverse();
      rec9.replaceChildren();
      if(!vs9.length){ rec9.textContent=T("아직 기록 없음","no records yet"); }
      else vs9.forEach(function(t9){ var ln9=el("div","ovline"); var u9=String(t9.user||""); var f9=u9.split("\\n")[0]||""; var dl9=(f9.indexOf("[규약 전달]")===0||f9.indexOf("[directive delivery]")===0)?f9:"";
        // [§4-B ② 표시 ⓒ] 개요 배지=같은 상태 줄에서 파생(전문 전송/재전송 없음)
        var badge9=dl9?(" · "+((dl9.indexOf("전문 전송")>=0||dl9.indexOf("full directives sent")>=0)?T("규약 전문 전송","directives resent"):T("규약 재전송 없음","directives not resent"))):"";
        ln9.textContent=(lab9[t9.verdict]||t9.verdict)+" — "+u9.replace(/\s+/g," ").slice(0,80)+badge9; rec9.appendChild(ln9); });
    }
    var mrF=$("movedRulesFold"), mr9=d.movedRules; // [§4-B ③] 훅으로 옮긴 규칙 N개(보기)
    if(mrF){ if(mr9&&mr9.count){ mrF.style.display=""; $("movedRulesSum").textContent=T("훅으로 옮긴 규칙 "+mr9.count+"개(보기)","rules moved to hooks: "+mr9.count+" (show)"); var ml9=$("movedRulesList"); ml9.replaceChildren(); mr9.items.forEach(function(it9){ var ln9=el("div","ovline"); ln9.textContent=T(it9.ko,it9.en)+" — "+it9.hooks.join(" · "); ml9.appendChild(ln9); }); } else mrF.style.display="none"; }
    var mem9=$("ovMemory"), um9=d.usedMemory;
    if(mem9){ mem9.replaceChildren();
      if(!um9) mem9.textContent=T("아직 기록 없음 — 다음 검증부터 쌓여요","no records yet — starts with the next verification");
      else {
        // 기록이 있으면 어느 분기든 '기록 시각'을 먼저 표시 — '직전 검증' 단정 대신 언제의 기록인지 정직화
        // (기록·발송 실패로 이전 행이 최신일 수 있는 잔여 위험 고지 — 검증 [주의] 완결분: omitted·빈 기록 포함).
        var ts9=Date.parse(um9.ts||""); if(Number.isFinite(ts9)){ var ago9=Math.max(0,Math.round((Date.now()-ts9)/60000)); var hd9=el("div","ovline muted"); hd9.textContent=T("마지막 동봉 기록 · ","last attach record · ")+(ago9<60?ago9+T("분 전","m ago"):Math.round(ago9/60)+T("시간 전","h ago")); mem9.appendChild(hd9); }
        if(um9.omitted){ var tx9=el("div","ovline"); tx9.textContent=T("그 검증은 코드와 무관한 요청이라 지도 동봉을 생략했어요(요청 축 게이트).","that verification skipped map attachments — the request wasn't code-related (request-axis gate)."); mem9.appendChild(tx9); }
        else if(!um9.items || !um9.items.length){ var ty9=el("div","ovline"); ty9.textContent=T("그 검증에 실린 지도 조각 없음","no map slices attached in that verification"); mem9.appendChild(ty9); }
        else {
          um9.items.slice(0,6).forEach(function(it9){ var ln9=el("div","ovline"); var p9=String(it9.path||"").split(/[\\\/]/).pop(); ln9.textContent=p9+(it9.note?" — "+String(it9.note).slice(0,80):""); mem9.appendChild(ln9); });
          if(um9.couplings){ var cl9=el("div","ovline muted"); cl9.textContent=T("결합 확인 요청 ","coupling checks: ")+um9.couplings+T("건 동봉"," attached"); mem9.appendChild(cl9); }
        }
      }
    }
  }
  // [색상 테마 2026-08-08] 두 색감 교차 12종 — 적용은 CSS 변수 3개(--tA/--tB/--tFg)+.themed 클래스뿐(간접층).
  // colorful=클래스 제거(기존 다색 그대로). 목록은 호스트 UI_THEMES가 단일 출처(JSON 주입).
  var UI_THEMES = ${JSON.stringify(UI_THEMES)};
  var curTheme = ${JSON.stringify(loadUiTheme())};
  function applyTheme(id){
    var t9=null, dk=null;
    for(var i=0;i<UI_THEMES.length;i++){ if(UI_THEMES[i].id===id) t9=UI_THEMES[i]; if(UI_THEMES[i].id==="dark") dk=UI_THEMES[i]; }
    if(!t9) t9=dk; if(!t9) return;
    var app=$("appShell"); if(!app) return;
    curTheme=t9.id;
    if(t9.id==="colorful"){ app.classList.remove("themed"); app.style.removeProperty("--tA"); app.style.removeProperty("--tB"); app.style.removeProperty("--tFg"); }
    else { app.classList.add("themed"); app.style.setProperty("--tA",t9.a); app.style.setProperty("--tB",t9.b); app.style.setProperty("--tFg",t9.fg); }
    document.querySelectorAll("#themeGrid .thbtn").forEach(function(x){ x.classList.toggle("on", x.getAttribute("data-theme")===t9.id); });
  }
  applyTheme(curTheme); // 부팅 즉시 — 저장된 테마로 시작(깜빡임 방지)
  (function(){ var g=$("themeGrid"); if(!g) return; g.addEventListener("click", function(ev){
    var b=ev.target.closest("[data-theme]"); if(!b) return;
    var id=b.getAttribute("data-theme");
    applyTheme(id); // 즉시 적용(눈으로 확인) 후 저장 — 실패해도 화면은 이미 반영, 다음 푸시가 저장값으로 수렴
    vscode.postMessage({type:"saveUiTheme", theme:id});
  }); })();
  // [UI 개편 1차] 사이드바 접기 — 웹뷰 메모리(언어 재렌더 시 초기화 허용, 파일 영속화는 후속 단계)
  (function(){ var tg=$("sbToggle"); if(!tg) return; tg.addEventListener("click", function(){
    var app=$("appShell"); if(!app) return; var r=app.classList.toggle("rail");
    tg.textContent = r ? "▶" : ("◀ " + T("접기","Collapse"));
  }); })();
  // [UI 개편 1차] 상단바 '작업 깊이' 미러 클릭 — 즉시 토글이 아니라 실제 설정 위치(검증 카드 segScout)로 이동
  // (2차 보수: 교차 패널 이동은 gotoEl 단일 경로 — 패널 활성화 후 스크롤)
  (function(){ var tb=$("tbTrack"); if(!tb) return; tb.addEventListener("click", function(){
    var sg=$("segScout"); if(sg){ gotoEl(sg); flashNode(sg); }
  }); })();
  // 고급설정: DeepSeek 키 저장/삭제 — 원문은 저장 메시지로만 나가고, 표시는 state의 마스킹만.
  $("dsSave").addEventListener("click", ()=>{ const v=$("dsKey").value.trim(); if(!v){ return; } pendingSave={target:"deepseek", msg:T("키 저장됨 ✓","Key saved ✓")}; vscode.postMessage({type:"saveDeepseekKey", key:v}); $("dsKey").value=""; });
  $("dsClear").addEventListener("click", ()=>{ pendingSave={target:"deepseek", msg:T("키 삭제됨 ✓","Key removed ✓")}; vscode.postMessage({type:"saveDeepseekKey", key:""}); $("dsKey").value=""; });
  // Codex 정찰 두뇌 설정(P6b — 2026-07-23 사용자 지적으로 선택형 개편: 검증 두뇌 카드와 같은 계정 캐시
  // 목록의 <select>+강도 버튼. 텍스트 직접 입력 폐기). 계약은 그대로: 현재 저장값 선충전 WYSIWYG(ab-2)·
  // 편집 세대 결속 scGen/scSavedGen(응답 전 새 편집 초안 보호)·단일-flight scBusy/scLock(겹친 요청 차단·
  // 해제=성공/실패 공통). 저장된 값이 목록에 없으면 '저장된 값' 항목으로 보존(조용히 안 바뀜 — 검증 카드 동형).
  let scDirty=false; let scGen=0; let scSavedGen=-1; let scBusy=false; let scCurRS=""; let SCAVAIL=[];
  function scLock(on){ scBusy=on; $("scSave").disabled=on; $("scClear").disabled=on; }
  function scMark(){ scDirty=true; scGen++; }
  // 정찰용 강도 버튼(검증 renderReasonButtons와 동형·상태만 분리 — 검증 카드 경로 무접촉)
  function renderScSeg(slug){
    const seg=$("scSeg"); if(!seg) return; seg.replaceChildren();
    let levels=[]; const m=SCAVAIL.find(function(x){return x.slug===slug;});
    if(m) levels=m.levels;
    else { const u=new Map(); SCAVAIL.forEach(function(x){x.levels.forEach(function(l){u.set(l.effort,l.description);});}); levels=[...u].map(function(kv){return {effort:kv[0],description:kv[1]};}); }
    if(!levels.length) levels=["low","medium","high"].map(function(e){return {effort:e,description:""};}); // 캐시 전무 폴백(검증 카드 동형)
    if(scCurRS && !levels.some(function(l){return l.effort===scCurRS;})) levels=[...levels,{effort:scCurRS,description:T("저장된 값(현재 목록에 없음)","saved value (not in current list)")}];
    const mk=function(rs,label,desc){const b=document.createElement("button");b.setAttribute("data-rs",rs);b.textContent=label;if(desc)b.title=desc;return b;};
    seg.appendChild(mk("",T("기본","default")));
    levels.forEach(function(l){ seg.appendChild(mk(l.effort, RSKO[l.effort]||l.effort, l.description)); });
    highlightSeg("scSeg","data-rs",scCurRS);
  }
  $("scSeg").addEventListener("click", function(ev){ const b=ev.target.closest("[data-rs]"); if(b){ scCurRS=b.getAttribute("data-rs"); highlightSeg("scSeg","data-rs",scCurRS); scMark(); } });
  $("scModel").addEventListener("change", function(){ scMark(); renderScSeg($("scModel").value.trim()); });
  $("scSave").addEventListener("click", ()=>{ if(scBusy) return; pendingSave={target:"scoutCodex", msg:T("저장됨 ✓ (다음 Codex 도우미 실행부터 적용 — 분류·서고 선별·정리 담당·정찰·의미 보강 중 Codex 가 맡는 것)","Saved ✓ (applies from the next Codex helper run — whichever of classification · rule selection · curator · scouting · enrichment Codex handles)")}; scLock(true); scSavedGen=scGen; vscode.postMessage({type:"saveScoutCodexPrefs", model:$("scModel").value.trim(), reasoning:scCurRS}); });
  $("scClear").addEventListener("click", ()=>{ if(scBusy) return; pendingSave={target:"scoutCodex", msg:T("초기화됨 ✓ (codex 기본값으로)","Reset ✓ (back to codex defaults)")}; $("scModel").value=""; scCurRS=""; highlightSeg("scSeg","data-rs",""); scLock(true); scSavedGen=scGen; vscode.postMessage({type:"saveScoutCodexPrefs", model:"", reasoning:""}); });
  // 언어 토글(전역 ko/en) — 저장은 확장이 language.json에(모든 창이 파일 watch로 따라옴). 표시는 state로 되돌아와 확정.
  // 전환 잠금(구현검증 1차 지적 2): 언어 전환은 확장이 webview HTML을 통째로 재생성해 메모리의 초안(contractDirty·
  // baseDirty)과 cardMachine pending이 전부 파괴된다 — 언어 hold가 지킬 수 없는 경로. 미저장 초안·저장 대기 중엔
  // 전환 자체를 차단(모드 전환 잠금과 동일 fail-closed 계약 — 저장/되돌리기 후 전환).
  document.querySelectorAll(".langbtn").forEach(function(b){
    b.addEventListener("click", function(){
      var baseDirtyAny = !!(baseM.locked() || baseDirty.verify || baseDirty.transmit || baseDirty.rejudge || baseDirty.scout || baseDraftStash.core || baseDraftStash.int); // stash 포함(P-12 — 언어 전환이 웹뷰 메모리의 보관 초안을 파괴하는 경로 차단)
      if (cardDirtyNow() || cardM.saving() || baseDirtyAny) {
        cardNotice(T("저장하지 않은 변경(또는 저장 대기)이 있어요 — 언어를 바꾸면 편집 중인 내용이 사라집니다. '저장' 또는 '되돌리기' 후에 전환하세요.","There are unsaved edits (or a save in flight) — switching language would discard them. Save or Revert first."));
        return;
      }
      vscode.postMessage({type:"setLang", lang: b.getAttribute("data-lang")});
    });
  });
  document.querySelectorAll(".modebtn").forEach(function(b){
    b.addEventListener("click", function(){ var m=b.getAttribute("data-mode"); if(m===harnessMode)return;
      // 전환 잠금(설계 확정 2026-07-15·P-10): 카드에 미저장 초안이 있거나 계약 저장 응답 대기 중이면 모드 전환 금지 —
      // 초안이 다른 모드 슬롯에 저장되는 교차 오염의 유일한 fail-closed 차단(자동 확정=무단 저장·폐기=입력 소실).
      if (!cardM.canSwitch(cardDirtyNow())) {
        cardNotice(T("저장하지 않은 계약 변경(또는 저장 대기)이 있어요 — '저장' 또는 '되돌리기' 후에 모드를 전환하세요.","There are unsaved contract edits (or a save in flight) — Save or Revert before switching modes."));
        return;
      }
      // P-8: 모드 전환~다음 state 사이 화면 체크박스는 옛 모드 의미 — 입력 잠금(잘못된 필드 기록 방지, state 도착 시 해제)
      ckModeLock = true; if($("ckClaude")) $("ckClaude").disabled = true; if($("ckCodex")) $("ckCodex").disabled = true;
      vscode.postMessage({type:"setHarnessMode", mode:m, lang:renderedLangC||undefined}); });
  });
  // 탭2 통계 렌더 — 빈 기록이면 안내, 아니면 KPI 카드 + 도넛(28일 분포) + 추이 막대(14일·24h 슬롯) + 히트맵(4주 요일×시간)
  function fmtTok(n){ return n>=1000 ? (n/1000).toFixed(1)+"k" : String(n); }
  function modeLabel(m){ if(m==="(unknown)") return T("(미상)","(unknown)"); return (UI_EN ? {off:"off", code:"on code change", plancode:"plan·code", always:"every turn"} : {off:"꺼짐", code:"코드 변경 시", plancode:"플랜·코드 변경", always:"모든 턴"})[m] || m; } // 검증모드 코드→한국어(미상 등은 원본)
  // 모델별·검증모드별 토큰 막대 — 이름이 외부 데이터(rollout 모델명 등)라 createElement/textContent로만 조립(XSS 안전). 길이=토큰÷최대.
  function renderBars(wrapId, obj, labelFn){
    var wrap = $(wrapId); if(!wrap) return;
    while(wrap.firstChild) wrap.removeChild(wrap.firstChild);
    var entries = Object.keys(obj||{}).map(function(k){ return { k:k, count:obj[k].count, tokens:obj[k].tokens }; });
    entries.sort(function(a,b){ var au=a.k.indexOf("(unknown)")>=0?1:0, bu=b.k.indexOf("(unknown)")>=0?1:0; if(au!==bu) return au-bu; return b.tokens-a.tokens || b.count-a.count; }); // (미상)은 맨 아래(설명은 없이 정렬만)
    if(!entries.length){ var d=document.createElement("div"); d.className="muted"; d.textContent=T("아직 기록이 없어요 — 검증이 더 쌓이면 보여요.","No records yet — they appear as verifications accumulate."); wrap.appendChild(d); return; }
    var maxT=1; entries.forEach(function(e){ if(e.tokens>maxT) maxT=e.tokens; });
    entries.forEach(function(e){
      var row=document.createElement("div"); row.className="vrow";
      var lbl=document.createElement("span"); lbl.className="vlbl vlbl-wide"; lbl.title=e.k; var shown=labelFn ? labelFn(e.k) : e.k; if(shown.indexOf("(unknown)")>=0) shown=shown.split("(unknown)").join(T("(미상)","(unknown)")); lbl.textContent=shown;
      var bar=document.createElement("span"); bar.className="vbar";
      var fill=document.createElement("span"); fill.className="vbar-fill";
      if(e.tokens>0){ fill.style.width=Math.round(e.tokens/maxT*100)+"%"; fill.style.minWidth="3px"; fill.style.background="var(--vscode-charts-blue)"; }
      bar.appendChild(fill);
      var num=document.createElement("b"); num.className="vnum vnum-wide"; num.textContent=fmtTok(e.tokens)+" · "+e.count+T("건","");
      row.appendChild(lbl); row.appendChild(bar); row.appendChild(num); wrap.appendChild(row);
    });
  }
  function renderMapOps(d){
    var root=$("scoutImpact"); if(!root) return;
    var on=!!(d && d.contract && d.contract.scoutMode === "on");
    root.style.display=on?"":"none";
    { var off9=$("mapPanelOff"); if(off9) off9.style.display=on?"none":""; } // MAP 패널 2트랙 안내
    if(!on) return;
    var nf=function(n){ return Number(n||0).toLocaleString(); };
    var set=function(id,v){ var e=$(id); if(e) e.textContent=String(v); };
    var ratioCount=function(n,total,ratio){ return ratio===null ? nf(n) : nf(n)+"/"+nf(total)+" · "+Math.round(ratio*100)+"%"; };
    var addLine=function(box,label,value){
      if(!box) return;
      var row=document.createElement("div"); row.className="map-ops-line";
      var key=document.createElement("span"); key.className="map-ops-key"; key.textContent=label;
      var val=document.createElement("span"); val.className="map-ops-val"; val.textContent=value;
      row.appendChild(key); row.appendChild(val); box.appendChild(row);
    };
    var clear=function(e){ if(e) while(e.firstChild) e.removeChild(e.firstChild); };

    var cur=d.mapCurrent, health=cur&&cur.source==="v2"?cur.health:null, status=$("mapCurrentStatus"), healthBox=$("mapCurrentHealth");
    var sourceText=!cur?T("현재 확인할 자료가 없습니다.","No current data is available.")
      :cur.source==="v2"?T("Project MAP을 읽어 현재 근거 상태를 확인했습니다.","Project MAP was read and its current evidence state was checked.")
      :(cur.source==="none"||cur.source==="legacy")?T("아직 Project MAP 기준으로 전환되지 않았습니다.","This repository has not yet switched to the Project MAP baseline.")
      :cur.source==="blocked"?T("지도를 읽을 수 없어 확인이 필요합니다.","The map could not be read and needs attention.")
      :T("이번 판독에서는 현재 지도 상태를 확인할 수 없습니다.","The current map state could not be determined in this read.");
    if(status) status.textContent=sourceText+(health&&health.total<5?T(" 유효 항목이 5개 미만이라 비율은 숨기고 건수만 표시합니다."," With fewer than 5 valid items, ratios are hidden and only counts are shown."):"");
    if(healthBox) healthBox.style.display=health?"":"none";
    if(health){
      set("mcTotal",nf(health.total));
      set("mcFresh",ratioCount(health.fresh,health.total,health.ratios.fresh));
      set("mcStale",ratioCount(health.stale,health.total,health.ratios.stale));
      set("mcUnknown",ratioCount(health.unknown,health.total,health.ratios.unknown));
      set("mcDegraded",nf(health.degraded));
    }

    var reads=d.mapStatsRead||null, au=d.mapAutomation, auReadable=!!au&&(!reads||reads.automation!=="unreadable");
    set("maCompletion",auReadable?(nf(au.completion.numerator)+"/"+nf(au.completion.denominator)+(au.completion.ratio===null?T(" · 비율은 5건부터"," · ratio from 5 cases"):" · "+Math.round(au.completion.ratio*100)+"%")):(reads&&reads.automation==="unreadable"?T("판독 불가","unreadable"):"–"));
    set("maJobs",auReadable?nf(au.jobs):(reads&&reads.automation==="unreadable"?T("판독 불가","unreadable"):"–"));
    set("maRuns",auReadable?nf(au.observedRuns):(reads&&reads.automation==="unreadable"?T("판독 불가","unreadable"):"–"));
    set("maPairs",auReadable?nf(au.pairedRuns):(reads&&reads.automation==="unreadable"?T("판독 불가","unreadable"):"–"));
    var autoBox=$("mapAutoStates"); clear(autoBox);
    if(reads&&reads.automation==="unreadable") addLine(autoBox,T("최근 기록","Recent records"),T("자동 실행 원장을 읽을 수 없습니다.","The automation log could not be read."));
    else if(!au) addLine(autoBox,T("최근 기록","Recent records"),T("현재 확인할 자료가 없습니다.","No data is available now."));
    else {
      var states=[
        ["applied",T("지도에 반영하고 끝남","applied to the map and finished")],
        ["settled",T("바꿀 것 없이 끝남","finished with nothing to change")],
        ["awaiting",T("확인 대기","waiting for review")],
        ["parked",T("나중 처리로 보관","parked for later")],
        ["provider-failed",T("외부 모델 호출 실패","external model call failed")],
        ["error",T("처리 오류","processing error")],
        ["interrupted",T("소유 프로세스 종료 확인","owner process confirmed stopped")],
        ["running",T("진행 중","running")],
        ["state-unknown",T("실행 상태 확인 불가","run state unavailable")],
        ["terminal-missing",T("종료 기록 없음","terminal record missing")],
        ["busy",T("다른 실행이 처리 중","another run was active")],
        ["noop",T("실행할 일 없음","nothing to run")]
      ];
      var jobParts=[]; states.forEach(function(x){ var n=Number((au.jobsByState||{})[x[0]]||0); if(n) jobParts.push(x[1]+" "+nf(n)); });
      var runParts=[]; states.forEach(function(x){ var n=Number((au.runsByState||{})[x[0]]||0); if(n) runParts.push(x[1]+" "+nf(n)); });
      addLine(autoBox,T("고유 작업의 최신 상태","Latest state of unique jobs"),jobParts.length?jobParts.join(" · "):T("기록 없음","no records"));
      addLine(autoBox,T("실행 상태","Run states"),runParts.length?runParts.join(" · "):T("기록 없음","no records"));
      var reasonLabels={
        "already-enriched":T("이미 최신","already current"), "queue-stale":T("대기표가 교체됨","queue replaced"),
        "parked-existing":T("이미 나중 처리로 보관됨","already parked"), "none":T("추가 사유 없음","no additional reason")
      };
      var reasonParts=[]; Object.keys(au.noopByReason||{}).forEach(function(k){ reasonParts.push((reasonLabels[k]||T("그 밖의 정상 사유","other normal reason"))+" "+nf(au.noopByReason[k])); });
      if(reasonParts.length) addLine(autoBox,T("실행할 일 없음의 사유","Reasons nothing ran"),reasonParts.join(" · "));
    }

    // [경위 v2 2차] 자동 등재 목록·숨김 표식 — 표시 전용, 버튼은 기록만(candMark 계보의 비모달 규약)
    (function(){
      var prov=cur&&cur.provenance?cur.provenance:null;
      var card=$("provCard"); if(!card) return;
      var rowsA=$("provAutoRows"), rowsT=$("provTombRows"); clear(rowsA); clear(rowsT);
      if(!prov||((prov.auto||[]).length===0&&(prov.tombstones||[]).length===0&&!(prov.autoTotal>0))){ card.style.display="none"; return; }
      card.style.display="";
      (prov.auto||[]).forEach(function(e){
        var row=document.createElement("div"); row.className="map-ops-line";
        var tx=document.createElement("span"); tx.textContent="📌 "+e.title+" — "+e.decision+" ("+e.source+")"; row.appendChild(tx);
        var mkB=function(lab,tip,scope){ var b=document.createElement("button"); b.style.cssText="margin-left:4px;font-size:10px"; b.textContent=lab; b.title=tip;
          b.onclick=function(){ vscode.postMessage({type:"provReject", subjectKey:e.subjectKey, scope:scope, eventRef:e.eventRef, gen:e.gen, repoKey:prov.repoKey}); }; row.appendChild(b); };
        mkB(T("이 기록만 숨기기","Hide this entry"),T("이번 사건에서 실린 이 기록만 숨겨요 — 같은 자리에 새 확정이 오면 다시 실립니다.","Hides only this entry from this event — a new confirmation at the same spot will list again."),"event");
        mkB(T("이 자리 전체 숨기기","Hide this spot entirely"),T("이 문서 자리의 자동 등재를 모두 숨겨요 — 아래 '다시 보이기'로 되돌릴 수 있어요.","Hides all automatic entries for this document spot — undo below with 'Show again'."),"subject");
        rowsA.appendChild(row);
      });
      if((prov.autoTotal||0)>(prov.auto||[]).length||prov.staleCount>0||prov.humanCount>0){
        var sm=document.createElement("div"); sm.className="muted"; sm.style.fontSize="11px";
        sm.textContent=T("자동 "+nf(prov.autoTotal||0)+"건"+((prov.autoTotal||0)>(prov.auto||[]).length?" 중 최근 "+nf((prov.auto||[]).length)+"건 표시":"")+" · 사람 확정 "+nf(prov.humanCount||0)+"건 · 원문 변경으로 잠시 빠진 "+nf(prov.staleCount||0)+"건",
          nf(prov.autoTotal||0)+" automatic"+((prov.autoTotal||0)>(prov.auto||[]).length?" (showing latest "+nf((prov.auto||[]).length)+")":"")+" · "+nf(prov.humanCount||0)+" human-confirmed · "+nf(prov.staleCount||0)+" out temporarily (source changed)");
        rowsA.appendChild(sm);
      }
      (prov.tombstones||[]).forEach(function(tb){
        var row=document.createElement("div"); row.className="map-ops-line muted";
        var tx=document.createElement("span"); tx.textContent="🚫 "+tb.title+" — "+(tb.scope==="subject"?T("자리 전체 숨김","spot hidden entirely"):T("한 기록 숨김","one entry hidden")); row.appendChild(tx);
        var b=document.createElement("button"); b.style.cssText="margin-left:4px;font-size:10px"; b.textContent=T("다시 보이기","Show again");
        b.onclick=function(){ vscode.postMessage({type:"provRetract", tombstoneId:tb.tombstoneId, repoKey:prov.repoKey}); }; row.appendChild(b);
        rowsT.appendChild(row);
      });
    })();

    var intent=cur&&cur.intent?cur.intent:null;
    var known=function(v){ return Number.isFinite(v)?nf(v):T("자료 없음","no data"); };
    set("miChoices",intent?known(intent.choicePending):T("자료 없음","no data"));
    set("miRetry",intent?known(intent.retryPending):T("자료 없음","no data"));
    set("miInvestigations",intent?known(intent.investigations):T("자료 없음","no data"));
    set("miRecovery",!intent||intent.recoveryNeeded===null?T("자료 없음","no data"):(intent.recoveryNeeded?T("필요","needed"):T("없음","none")));

    var usage=d.mapUsage, usageReadable=!!usage&&(!reads||reads.usage!=="unreadable"), usageBox=$("mapUsageRows"); clear(usageBox);
    var providers=[["claude","Claude"],["deepseek","DeepSeek"],["codex","Codex"]];
    var usageText=function(c){
      return T(nf(c.calls)+"회 · 실제 토큰 확인 "+nf(c.tokenCoveredCalls)+"/"+nf(c.calls)+"회 · 확인된 입력 "+nf(c.tokenIn)+" / 출력 "+nf(c.tokenOut)+" tok · 토큰 미제공 호출의 입력 "+nf(c.charsWithoutTokensIn)+" / 출력 "+nf(c.charsWithoutTokensOut)+"자",
        nf(c.calls)+" call(s) · real tokens available for "+nf(c.tokenCoveredCalls)+"/"+nf(c.calls)+" · known in "+nf(c.tokenIn)+" / out "+nf(c.tokenOut)+" tok · calls without tokens: in "+nf(c.charsWithoutTokensIn)+" / out "+nf(c.charsWithoutTokensOut)+" chars");
    };
    // 펼침 키의 프로젝트 축(1차 검증 [보완] 수용): 같은 창에서 정찰 대상을 바꾸면 재렌더만 일어나고 상태 모음은
    // 그대로라, 대상 축이 없으면 A에서 펼친 담당이 B에서도 펼쳐진 채로 보인다(다른 프로젝트 숫자를 펼쳐진 줄로
    // 오인). 최근 사건 타임라인과 같은 식별자를 써서 대상별로 분리한다.
    var usageScope=(d.scoutTarget&&d.scoutTarget.repo)||"?";
    var addPurpose=function(title,source,prefix){
      var h=document.createElement("div"); h.className="map-ops-purpose"; h.textContent=title; usageBox.appendChild(h);
      var any=false;
      // 숫자의 뜻을 오해하지 않게 한 줄(2026-07-29 설계 상의 Q6): 담당을 부른 횟수이지 답이 채택된 횟수가 아니다.
      // 실제로 이번 사건에서 '의미 보강 1회'는 났지만 그 답은 근거 검사에서 버려졌다.
      if(prefix==="map-enrich"){
        var nt=document.createElement("div"); nt.className="muted"; nt.style.fontSize="11px";
        nt.textContent=T("이 숫자는 담당을 부른 횟수예요 — 그 답이 채택됐다는 뜻은 아니에요.","This counts provider calls — it does not mean the answers were accepted.");
        usageBox.appendChild(nt);
      }
      providers.forEach(function(p){
        var c=source&&source[prefix?prefix+"|"+p[0]:p[0]]; if(!c) return; any=true;
        // 재렌더에도 펼침 유지(2026-07-28 사용자 실보고: 담당을 펼치면 아주 잠깐 보였다가 곧바로 닫혔다).
        // 원인은 상태 갱신마다 이 구획을 통째로 다시 만들면서 새 details가 기본 접힘으로 태어난 것 —
        // 최신 지도·확정 장부에서 이미 고친 것과 같은 부류라 같은 해법(openPanels 기반 keyedDetails)을 쓴다.
        // 키=대상+목적+담당이라 숫자가 갱신돼도 같은 줄로 이어지고, 접두사가 비는 전역 준비 점검만 고유 이름을 준다.
        var dkey="usage:"+usageScope+"|"+(prefix||"global-readiness")+"|"+p[0];
        var detail=keyedDetails(dkey, p[1]+" — "+usageText(c)); detail.className="map-ops-detail";
        // 기록에 모델 이름이 없으면(Claude·Codex 정찰은 호출이 토큰·모델을 안 돌려줌) **어떤 모델로 도는지**를 알려준다.
        // 사용자 지적 2026-07-28: 이 담당들은 매번 고르는 게 아니라 설정값으로 '고정'돼 도니까,
        // '기록이 없다'로 시작하면 실제 상황을 잘못 전달한다. 그래서 고정 사실을 앞에 두고,
        // 기록에 안 남는 이유는 괄호로 덧붙인다. 지정이 없으면 그 담당의 기본값으로 고정된 것이다.
        var models=document.createElement("div"); models.className="muted";
        if(c.models&&c.models.length) models.textContent=T("기록된 모델: ","Recorded models: ")+c.models.join(", ");
        else {
          var nowM=(d.scoutModelNow||{})[p[0]];
          models.textContent=nowM
            ? T("지금 설정한 모델로 고정됩니다: ","Fixed to the model set right now: ")+nowM+T(" (호출이 모델을 알려주지 않아 기록엔 안 남아요 · 지난 호출은 그때 설정을 따랐어요)"," (the call does not report a model, so records have none · past calls followed the setting at that time)")
            : T("지금은 기본값으로 고정됩니다 (따로 지정 안 함 · 호출이 모델을 알려주지 않아 기록엔 안 남아요 · 지난 호출은 그때 설정을 따랐어요)","Right now it is fixed to the default (nothing specified · the call does not report a model, so records have none · past calls followed the setting at that time)");
        }
        detail.appendChild(models);
        usageBox.appendChild(detail);
      });
      // 0회일 때 '왜 0회인지'를 함께 말한다(2026-07-29 사용자: 숫자만 보고는 이해할 수 없었다).
      // 자동 보강이 시작 전에 멈춰 있으면 그 두 칸은 영영 0회로 남는데, 멈춘 사실은 다른 화면에만 있었다.
      if(!any){
        addLine(usageBox,T("기록","Records"),T("호출 0회","0 calls"));
        var why=zeroReason(prefix);
        if(why) addLine(usageBox,T("0회인 이유","Why zero"),why);
      }
    };
    // 의미 보강·검증 담당 판정이 0회인 이유. 보강이 멈춰 있으면 그 멈춤이 곧 이유다
    // (검증 담당 판정은 보강이 도는 중에만 생기므로 함께 0이 된다).
    var zeroReason=function(prefix){
      if(prefix!=="map-enrich"&&prefix!=="map-adjudicate") return "";
      var en=d.enrich||null, jp=en&&en.job&&en.job.phase;
      var lead=prefix==="map-adjudicate"
        ? T("이 판정은 자동 보강이 도는 중에만 생겨요. ","This adjudication only happens while auto-enrichment runs. ")
        : "";
      if(!en) return lead+T("자동 보강 상태를 읽지 못했어요.","Auto-enrichment state could not be read.");
      if(jp==="damaged"||en.consentSt==="damaged") return lead+((d.bridgeStale&&d.bridgeStale.stale)
        ? T("이 창의 판독기가 이전 판이라 자동 보강 기록을 읽지 못해요 — 창을 다시 로드한 뒤 다시 확인해 주세요.","This window's reader is the previous version and cannot read the auto-enrichment records — reload the window and check again.")
        : T("자동 보강 기록을 읽지 못했어요(손상 여부 확인이 필요해요).","The auto-enrichment records could not be read (check for damage)."));
      // '시작 전'은 담당을 한 번도 부르지 않았을 때만 쓴다(1차 [보완]: 담당 호출 뒤 보류된 경우도 있다).
      if(jp==="parked"){
        var lf=en.job&&en.job.lastFailure;
        // 묶음 4(설계 §5-3): 모든 보류에 '다시 시도를 눌러야'를 붙이면 스스로 다시 시작하는 사유와 어긋난다 — 지도 카드와 같은 '다음 자동 계기' 문구로(자료에 새 칸이 없을 때만 종전 문구)
        var retryNote=(en.job&&typeof en.job.nextAuto==="string")
          ? T(" · 다음 자동 계기: "," · next automatic trigger: ")+nextAutoText(en.job.nextAuto)+T(" — 지금 하실 일은 정찰 구역의 자동 보강 줄에 있어요."," — what to do now is on the auto-enrich line in the recon area.")
          : T(" · 같은 일을 자동으로 반복하지 않으므로, 정찰 구역의 '다시 시도'를 눌러야 다시 진행돼요."," · it never retries on its own — press Retry in the recon area to resume it.");
        // 마지막 시도가 실제로 실패한 경우에는 그 실패를 그대로 말한다(park 사유는 두 경우를 한 이름으로 접는다).
        // 다만 멈춤 사유 자체는 지우지 않고 앞에 남긴다 — 자동형의 '두 담당 모두 실패'가 마지막 하나에
        // 덮여 사라지던 문제(2차 [보완]).
        if(lf) return lead+T("자동 보강이 멈췄어요: ","Auto-enrichment stopped: ")+parkReasonText(en.job.parkedReason, d.mapReadiness)
          +T(" · 마지막 시도: "," · last attempt: ")+failureText(lf)+retryNote+((en.job&&typeof en.job.nextAuto==="string")?"":failureAdvice(lf)); // 새 자료면 다시 시도 조언은 카드의 '지금 하실 일' 한 곳에서만
        var started=!!(en.job&&en.job.provider);
        var head=started
          ? T("자동 보강이 담당 시도가 기록된 뒤 멈췄어요: ","Auto-enrichment stopped after an attempt was recorded: ")
          : T("자동 보강이 담당을 부르기 전에 멈췄어요: ","Auto-enrichment stopped before calling any provider: ");
        return lead+head+parkReasonText(en.job.parkedReason, d.mapReadiness)+retryNote;
      }
      if(jp==="done") return lead+T("자동 보강이 이미 끝난 뒤로 새로 실행할 일이 없었어요.","Auto-enrichment already finished and nothing new needed running.");
      if(jp==="open") return lead+T("자동 보강이 진행 중으로 표시돼 있는데 아직 이 목적의 기록은 없어요.","Auto-enrichment is marked as in progress, but this purpose has no records yet.");
      return lead+T("이 목적으로 담당을 부른 기록이 아직 없어요.","No provider call has been recorded for this purpose yet.");
    };
    if(reads&&reads.usage==="unreadable") addLine(usageBox,T("사용량","Usage"),T("외부 호출 원장을 읽을 수 없습니다.","The external-call log could not be read."));
    else if(usageReadable){
      addPurpose(T("영향지도 생성","Impact-map generation"),usage.byFlowProvider,"map-scout");
      addPurpose(T("전역 준비 점검 (현재 프로젝트 비용과 분리)","Global readiness checks (separate from current-project usage)"),usage.globalReadinessByProvider,"");
      addPurpose(T("의미 보강","Semantic enrichment"),usage.byFlowProvider,"map-enrich");
      addPurpose(T("검증 담당 판정","Verifier adjudication"),usage.byFlowProvider,"map-adjudicate");
    } else addLine(usageBox,T("사용량","Usage"),T("현재 확인할 자료가 없습니다.","No data is available now."));

    var covBox=$("mapCoverageRows"); clear(covBox);
    if(reads&&reads.usage==="unreadable") addLine(covBox,T("외부 호출 원장","External-call log"),T("판독 불가 — 0건으로 해석하지 않음","unreadable — not interpreted as zero records"));
    else if(usageReadable){ var uc=usage.coverage||{};
      addLine(covBox,T("외부 호출 기록","External-call records"),T("새 형식 "+nf(uc.validV2)+" · 구형 귀속 가능 "+nf(uc.legacyAttributed)+" · 구형 프로젝트 미상 "+nf(uc.legacyUnknownProject)+" · 손상·미지 제외 "+nf(uc.excluded)+" · 미래 시각 제외 "+nf(uc.future),
        "new-format "+nf(uc.validV2)+" · attributable legacy "+nf(uc.legacyAttributed)+" · legacy project unknown "+nf(uc.legacyUnknownProject)+" · damaged/unknown excluded "+nf(uc.excluded)+" · future timestamps excluded "+nf(uc.future)));
    }
    if(reads&&reads.automation==="unreadable") addLine(covBox,T("자동 실행 원장","Automation log"),T("판독 불가 — 0건으로 해석하지 않음","unreadable — not interpreted as zero records"));
    else if(auReadable){ var ac=au.coverage||{};
      addLine(covBox,T("자동 실행 기록","Automation records"),T("유효 행 "+nf(ac.validRows)+" · 정상 시작/종료 쌍 "+nf(au.pairedRuns)+" · 시작 누락 "+nf(ac.startMissing)+" · 유효 작업 종결 "+nf(ac.validJobTerminals)+" · 작업 기준선 없음 "+nf(ac.baselineMissing),
        "valid rows "+nf(ac.validRows)+" · paired start/terminal "+nf(au.pairedRuns)+" · missing starts "+nf(ac.startMissing)+" · valid job terminals "+nf(ac.validJobTerminals)+" · missing job baselines "+nf(ac.baselineMissing)));
      addLine(covBox,T("자동 실행 판독 한계","Automation interpretation limits"),T("작업 세대 미상 "+nf(ac.jobGenerationUnknown)+" · 작업 식별 충돌 "+nf(ac.jobIdentityCollision)+" · 실행 상태 확인 불가 "+nf(ac.stateUnknown)+" · 종료 기록 없음 "+nf(ac.terminalMissing)+" · 구형 행 "+nf(ac.legacyRows)+" · 손상·미지 제외 "+nf(ac.excluded)+" · 미래 시각 제외 "+nf(ac.future),
        "unknown job generation "+nf(ac.jobGenerationUnknown)+" · job identity collisions "+nf(ac.jobIdentityCollision)+" · run state unavailable "+nf(ac.stateUnknown)+" · terminal record missing "+nf(ac.terminalMissing)+" · legacy rows "+nf(ac.legacyRows)+" · damaged/unknown excluded "+nf(ac.excluded)+" · future timestamps excluded "+nf(ac.future)));
    }
    if(!usage&&!au&&!reads) addLine(covBox,T("자료 범위","Data coverage"),T("현재 확인할 자료가 없습니다.","No data is available now."));
  }
  function renderStats(vs,mapOn){
    if(!vs) return;
    var emptyEl = $("statsEmpty"), bodyEl = $("statsBody");
    if(!emptyEl || !bodyEl) return;
    emptyEl.style.display=vs.month.total===0?"block":"none";
    bodyEl.style.display=(vs.month.total>0)?"block":"none"; // [UI 개편 2차] mapOn 예외 제거 — P10 카드는 MAP 패널로 분리됨
    if(bodyEl.style.display==="none") return;
    // ② KPI — 통과(보완)을 통과와 분리. 분모 jw = 판정 표지 있는 것만(표지없음 제외)
    var w = vs.week, jw = w.pass + w.passNotes + w.inconclusive + w.fail;
    var pct = function(n,d){ return d>0 ? Math.round(n/d*100)+"%" : "–"; };
    $("st7total").textContent = w.total;
    $("st7pass").textContent = pct(w.pass, jw);                                 // 완전통과율(깨끗한 통과만)
    $("st7touch").textContent = pct(w.passNotes + w.inconclusive + w.fail, jw); // 보완이상 비율(검증이 그냥 통과시키지 않은 비율)
    $("st7res").textContent = vs.resolved7;
    // ③ 도넛(최근 28일, 판정 표지 있는 것만) + 우측 가로막대. 색 계약: 통과=초록/보완=노랑/보류=주황/실패=빨강
    var m = vs.month, R=50, CX=60, CY=60, C=2*Math.PI*R;
    // 판정 4색은 테마 무관 고정(--ch* = body에서 캡처한 원색 — 테마가 charts-*를 액센트로 눌러도 구분 유지)
    var segs = [
      {n:m.pass, c:"var(--chPass)", lbl:T("완전통과","pass")},
      {n:m.passNotes, c:"var(--chNotes)", lbl:T("통과(보완)","pass (notes)")},
      {n:m.inconclusive, c:"var(--chHold)", lbl:T("보류","hold")},
      {n:m.fail, c:"var(--chFail)", lbl:T("실패","fail")}
    ];
    var judged = m.pass + m.passNotes + m.inconclusive + m.fail; // 도넛 분모 = 표지 있는 것만(표지없음 제외)
    var svg="", off=0;
    if(judged>0){
      segs.forEach(function(s){
        if(s.n<=0) return;
        var frac=s.n/judged;
        if(frac>=0.999){ svg += '<circle cx="'+CX+'" cy="'+CY+'" r="'+R+'" fill="none" stroke="'+s.c+'" stroke-width="16"/>'; }
        else { svg += '<circle cx="'+CX+'" cy="'+CY+'" r="'+R+'" fill="none" stroke="'+s.c+'" stroke-width="16" stroke-dasharray="'+(frac*C).toFixed(2)+' '+C.toFixed(2)+'" stroke-dashoffset="'+(-off*C).toFixed(2)+'" transform="rotate(-90 '+CX+' '+CY+')"/>'; }
        off += frac;
      });
    } else { svg = '<circle cx="'+CX+'" cy="'+CY+'" r="'+R+'" fill="none" stroke="var(--vscode-panel-border)" stroke-width="16"/>'; }
    $("donut").innerHTML = svg;
    $("donutTotal").textContent = judged;
    // 우측 가로막대(범례 겸) — 도넛 좌측 쏠림 해소. 길이 = 전체 판정 대비 비율(도넛과 같은 judged 분모, 상대량 아님). 0건은 색 막대 안 그림.
    var bars = segs.map(function(s){
      var wp = judged>0 ? Math.round(s.n/judged*100) : 0;
      var fill = s.n>0 ? 'width:'+wp+'%;min-width:3px;background:'+s.c : 'width:0';
      var pctTxt = judged>0 ? (s.n>0 && wp===0 ? ' · <1%' : ' · '+wp+'%') : ''; // 1건이 0%로 반올림되면 <1%로 정직 표기
      return '<div class="vrow"><span class="leg-dot" style="background:'+s.c+'"></span><span class="vlbl">'+s.lbl+'</span><span class="vbar"><span class="vbar-fill" style="'+fill+'"></span></span><b class="vnum">'+s.n+pctTxt+'</b></div>';
    }).join("");
    if(m.unparsed>0){ // 표지없음 = 판정표지 누락(형식). 도넛/분모서 빼고 따로 설명
      bars += '<div class="vrow vmiss"><span class="leg-dot" style="background:var(--vscode-descriptionForeground)"></span><span class="vlbl">'+T("판정표지 누락","no verdict line")+'</span><span class="vmiss-note">'+T("코덱스가 답은 했지만 \\'통과/실패\\' 결론 줄을 안 적은 답 — 통과율 계산엔 안 넣어요","Codex answered but wrote no verdict line — excluded from pass-rate math")+'</span><b class="vnum">'+m.unparsed+'</b></div>'; }
    $("donutLegend").innerHTML = bars;
    // ④ 추이 막대 — 최근 14일, verdict 5색 세분 스택(아래부터 통과→보완→보류→실패→표지없음). 값은 전부 숫자·내부 상수라 innerHTML 안전
    var d14 = vs.daily14, maxd = 1;
    d14.forEach(function(b){ if(b.total>maxd) maxd=b.total; });
    var sc = [["pass","var(--chPass)"],["passNotes","var(--chNotes)"],["inconclusive","var(--chHold)"],["fail","var(--chFail)"],["unparsed","var(--vscode-descriptionForeground)"]];
    $("trendBars").innerHTML = d14.map(function(b,i){
      var ago=13-i, lbl=ago===0?T("최근","now"):(ago+"d");
      var tt=ago===0?T("최근 24시간","last 24h"):(ago+T("일 전 24시간 구간","d ago, 24h window"));
      var stack = sc.map(function(x){ var h=b[x[0]]?(b[x[0]]/maxd*100):0; return h>0?'<div class="tseg" style="height:'+h.toFixed(1)+'%;background:'+x[1]+'"></div>':""; }).reverse().join("");
      return '<div class="tbar" title="'+tt+T(' · 검증 '+b.total+'건(통과 '+b.pass+'/보완 '+b.passNotes+'/보류 '+b.inconclusive+'/실패 '+b.fail+'/표지없음 '+b.unparsed+')', ' · '+b.total+' verifications (pass '+b.pass+'/notes '+b.passNotes+'/hold '+b.inconclusive+'/fail '+b.fail+'/no-verdict '+b.unparsed+')')+'">'+
        '<div class="tbar-stack">'+stack+'</div><div class="tbar-lbl">'+(ago%2===0?lbl:"")+'</div></div>';
    }).join("");
    // ⑤ 히트맵 — 시간 헤더(0~23, 6시간마다 숫자) + 요일×시간 농도
    var hm = vs.heatmap, maxh=1;
    hm.forEach(function(r){ r.forEach(function(v){ if(v>maxh) maxh=v; }); });
    var days=UI_EN?["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]:["월","화","수","목","금","토","일"];
    // 적음→많음 5단계 색(0=없음, 1~4=비율 구간). usage-monitor식 농도 단계 + 범례로 '뭐가 많은지' 명확히.
    var heatColors=['var(--vscode-editorWidget-background)','color-mix(in srgb,var(--vscode-charts-blue) 22%,var(--vscode-editor-background))','color-mix(in srgb,var(--vscode-charts-blue) 45%,var(--vscode-editor-background))','color-mix(in srgb,var(--vscode-charts-blue) 68%,var(--vscode-editor-background))','color-mix(in srgb,var(--vscode-charts-blue) 92%,var(--vscode-editor-background))'];
    function heatLv(v){ if(v<=0) return 0; var r=v/maxh; return r<=0.25?1:(r<=0.5?2:(r<=0.75?3:4)); }
    var head='<div class="heat-row heat-head"><span class="heat-day"></span>';
    for(var hh=0; hh<24; hh++){ head += '<span class="heat-hh">'+(hh%6===0?hh+T("시",""):"")+'</span>'; }
    head += '</div>';
    var hhtml=head;
    for(var dd=0; dd<7; dd++){
      hhtml += '<div class="heat-row"><span class="heat-day">'+days[dd]+'</span>';
      for(var hx=0; hx<24; hx++){
        var v=hm[dd][hx];
        hhtml += '<span class="heat-cell" style="background:'+heatColors[heatLv(v)]+'" title="'+T(days[dd]+'요일 '+hx+'시 · '+v+'건', days[dd]+' '+hx+':00 · '+v)+'"></span>';
      }
      hhtml += '</div>';
    }
    var leg='<div class="heat-legend"><span class="hl-t">'+T("적음","less")+'</span>';
    for(var li=0; li<5; li++){ leg += '<span class="hl" style="background:'+heatColors[li]+'"></span>'; }
    leg += '<span class="hl-t">'+T("많음","more")+'</span></div>';
    $("heat").innerHTML = hhtml + leg;
    $("statsNote").textContent = T("완전통과=깨끗이 통과 · 통과(보완)=통과지만 보완의견(재판단 적용 잦음) · 보류=판단 보류 · 실패=수정 필요 · 판정표지 누락=코덱스가 답은 했지만 '통과/실패' 결론 줄을 안 적은 경우(통과율 계산에선 빼요). 보완이상 비율=검증이 그냥 통과시키지 않은 비율. 도넛·가로막대=28일, 막대=14일, 히트맵=4주.", "pass = clean pass · pass (notes) = passed with supplements (often re-judged) · hold = no conclusion · fail = fix required · no verdict line = Codex answered without a verdict line (excluded from pass rate). notes-or-worse = share not passed cleanly. Donut/bars = 28d, trend = 14d, heatmap = 4 weeks.");
    renderBars("byModelBars", vs.byModel); // 모델별 28일 토큰(외부 모델명 textContent 안전)
    renderBars("byModeBars", vs.byMode, modeLabel); // 검증모드별 28일 토큰(모드 코드→한국어 라벨)
    // ⑥ P-12 2d — 프로필 효과·승격 안내(전 값 내부 숫자·상수 라벨이라 innerHTML 안전. MIN_SAMPLE=5 미만=표본 부족 정직 표기)
    var bp = vs.byProfile || {}, cg = vs.campaigns28 || {}, oc = vs.outcomes28 || {}, esc = vs.escalation || {};
    var MINS = 5;
    var profLbl = { core: T("핵심","core"), integrity: T("무결성","integrity"), "(unknown)": T("(프로필 미상 — 구 기록)","(unknown — legacy rows)") };
    var rows = Object.keys(bp).map(function(k){
      var b = bp[k];
      var avgDur = b.durationCount>0 ? Math.round(b.durationMsSum/b.durationCount/1000)+T("초","s") : "–";
      var att = (b.attempts||0) > b.count ? (' · '+T("실행 실패 "+((b.attempts||0)-b.count)+"건 포함 시도 "+(b.attempts||0),"attempts "+(b.attempts||0)+" incl. "+((b.attempts||0)-b.count)+" exec-fail")) : ''; // 시도>판정이면 실패 귀속 병기(2차 blocker)
      var chip=function(lbl,val,cls){ var z=(val===0||val==="0")?" z":""; return '<span class="pfm '+(cls||'')+z+'">'+lbl+' <b>'+val+'</b></span>'; };
      return '<div class="vrow"><span class="vlbl">'+(profLbl[k]||k)+'</span><b class="vnum">'+b.count+T("건"," runs")+'</b><span>'
        + chip(T("실효 실패","eff-fail"), b.effFail, "bad") + chip(T("실효 보류","eff-hold"), b.effInconclusive, "warn")
        + chip(T("범위 밖이라 메모로 낮춤","out-of-scope→note"), b.demoted, "note") + chip(T("기계 정정","corrected"), b.corrected, "note")
        + chip(T("평균 소요","avg dur"), avgDur, "") + (att?'<span class="pfm warn">'+att.replace(/^ · /,'')+'</span>':'')
        + '</span></div>';
    }).join("");
    var avgTxt = function(avg, n){ return avg===null ? "–" : (avg.toFixed(1)+T("회","")+(n<MINS?T(" (표본 부족 "+n+"건)"," (low sample "+n+")"):T(" ("+n+"캠페인)"," ("+n+" campaigns)"))); };
    rows += '<div class="vrow"><span class="vlbl">'+T("캠페인당 평균 왕복","avg rounds/campaign")+'</span><span class="muted">'+T("핵심 전용","core-only")+' '+avgTxt(cg.avgRoundsCore, cg.sampleCore)+' · '+T("무결성 전용","integrity-only")+' '+avgTxt(cg.avgRoundsIntegrity, cg.sampleIntegrity)+(cg.mixed?(' · '+T("혼합 "+cg.mixed+"건 제외","mixed "+cg.mixed+" excluded")):"")+'</span></div>';
    if (cg.campaignRows>0) rows += '<div class="vrow"><span class="vlbl">'+T("상한 집계 커버리지","cap coverage")+'</span><span class="muted">'+cg.trackedRows+'/'+cg.campaignRows+T("행 추적"," rows tracked")+(cg.untrackedRows?(' · '+T("미집계 "+cg.untrackedRows+"행 — 평균은 완전 추적 캠페인만","untracked "+cg.untrackedRows+" — averages use fully-tracked campaigns only")):"")+(cg.incompleteCampaigns?(' · '+T("불완전 캠페인 "+cg.incompleteCampaigns,"incomplete "+cg.incompleteCampaigns)):"")+(cg.corruptRounds?(' · '+T("회차 손상 "+cg.corruptRounds,"corrupt rounds "+cg.corruptRounds)):"")+'</span></div>';
    var execFail = (oc.runError||0)+(oc.sessionUnresolved||0)+(oc.proofRejected||0)+(oc.postprocessError||0);
    if (execFail>0) { var xc=function(lbl,v){ return '<span class="pfm bad'+(v?'':' z')+'">'+lbl+' <b>'+(v||0)+'</b></span>'; };
      rows += '<div class="vrow"><span class="vlbl">'+T("실행 실패(판정 없음)","exec failures (no verdict)")+'</span><span>'+xc(T("모델 실행","run"),oc.runError)+xc(T("세션 미결속","unresolved"),oc.sessionUnresolved)+xc(T("증명 거부","proof"),oc.proofRejected)+xc(T("후처리","postprocess"),oc.postprocessError)+'</span></div>'; }
    $("profileEffect").innerHTML = rows || '<p class="muted">'+T("아직 프로필 기록이 있는 검증이 없어요.","No profile-tagged verifications yet.")+'</p>';
    // 승격 안내 — 사실 진술만(2차 B2·4차 B2: 게이트 판정형 표현 금지·정상 판정 무결성 행만 인정·구 기록 병기)
    var hint = "";
    if (esc.lastCoreTs > 0) {
      if (!(esc.lastIntegrityOkTs > esc.lastCoreTs)) {
        var days = Math.floor((Date.now() - (esc.lastIntegrityOkTs || 0)) / 86400000);
        hint = T("최근 핵심 검증 이후 무결성 검증 기록이 없어요(마지막 무결성: "+(esc.lastIntegrityOkTs? days+"일 전":"28일 내 없음")+") — push·배포 전 무결성 승격 검증 1회를 권장해요.","No integrity verification recorded after the latest core verification (last integrity: "+(esc.lastIntegrityOkTs? days+"d ago":"none in 28d")+") — one integrity escalation before push/deploy is recommended.");
      } else {
        hint = T("최근 핵심 검증 이후 무결성 검증 기록이 있어요.","An integrity verification is recorded after the latest core verification.");
      }
      if (esc.legacyRows > 0) hint += " " + T("(프로필 기록이 없는 이전 검증 "+esc.legacyRows+"건은 판단에서 제외)","("+esc.legacyRows+" older rows without profile info are excluded)");
    }
    $("escalationHint").textContent = hint;
  }
  // 토큰 카드 — 연결 코덱스 세션 누적(외부 데이터가 들어와도 안전하게 createElement/textContent로만 조립)
  function renderTokens(tk){
    var wrap = $("tokCards"), note = $("tokNote");
    if(!wrap) return;
    while(wrap.firstChild) wrap.removeChild(wrap.firstChild);
    if(!tk || !tk.total){ if(note) note.textContent = T("연결된 코덱스 세션이 없거나 토큰 기록을 아직 못 읽었어요.","No linked Codex session, or token records could not be read yet."); return; }
    var fmt = function(n){ return n>=1000 ? (n/1000).toFixed(1)+"k" : String(n); };
    [[T("총 토큰","total"),tk.total,"s-blue"],[T("입력","input"),tk.input,"s-green"],[T("출력","output"),tk.output,"s-orange"],[T("캐시 입력(재사용)","cached input (reused)"),tk.cachedInput,"s-purple"]].forEach(function(c){
      var card=document.createElement("div"); card.className="stat-card "+c[2];
      var num=document.createElement("div"); num.className="stat-num"; num.textContent=fmt(c[1]);
      var lbl=document.createElement("div"); lbl.className="stat-lbl"; lbl.textContent=c[0];
      card.appendChild(num); card.appendChild(lbl); wrap.appendChild(card);
    });
    if(note) note.textContent = T("이 폴더에 연결된 코덱스 세션이 지금까지 쓴 누적 토큰. 그 세션이 여러 폴더를 오갔다면 합산값이에요. '입력'에는 캐시 재사용분이 포함돼요(별도 카드는 그중 캐시 몫).","Cumulative tokens used by the Codex session linked to this folder. If the session moved across folders, this is the combined total. 'input' includes cached reuse (the separate card shows the cached share of it).");
  }
  function renderCodexImplementerTokens(tk){
    var wrap=$("claudeTokCards"), note=$("claudeTokNote"); if(!wrap)return;
    while(wrap.firstChild)wrap.removeChild(wrap.firstChild);
    if(!tk||!tk.total){var d=document.createElement("div");d.className="muted";d.textContent=T("연결된 코덱스 구현 세션이 없거나 토큰 기록을 아직 못 읽었어요.","No linked Codex implementer session, or token records could not be read yet.");wrap.appendChild(d);if(note)note.textContent="";return;}
    [[T("총 토큰","total"),tk.total,"s-blue"],[T("입력","input"),tk.input,"s-green"],[T("출력","output"),tk.output,"s-orange"],[T("캐시 입력(재사용)","cached input (reused)"),tk.cachedInput,"s-purple"]].forEach(function(c){
      var card=document.createElement("div");card.className="stat-card "+c[2];var num=document.createElement("div");num.className="stat-num";num.textContent=fmtTok(c[1]);var lbl=document.createElement("div");lbl.className="stat-lbl";lbl.textContent=c[0];card.appendChild(num);card.appendChild(lbl);wrap.appendChild(card);
    });
    if(note)note.textContent=T("이 프로젝트의 구현 역할로 고정된 Codex 세션 누적 토큰입니다. 검증 세션 토큰과 분리해 표시합니다.","Cumulative tokens of the Codex session pinned to the implementer role for this project, shown separately from verifier tokens.");
  }
  // 클로드 작업 토큰 — 이 폴더 28일(코덱스 검증 비용과 분리). 숫자만이라 안전하나 토큰 패턴 통일로 createElement/textContent.
  // 캐시 읽기/생성을 카드로 노출 — '총 토큰' 대부분이 캐시 재사용이라, 안 보이면 총량이 비정상으로 커 보인다(실측 사용자 오해).
  function renderClaudeTokens(ct){
    var wrap = $("claudeTokCards"), note = $("claudeTokNote"); if(!wrap) return;
    while(wrap.firstChild) wrap.removeChild(wrap.firstChild);
    if(!ct || !ct.total){ var d=document.createElement("div"); d.className="muted"; d.textContent=T("이 폴더의 최근 28일 클로드 토큰 기록이 없어요.","No Claude token records for this folder in the last 28 days."); wrap.appendChild(d); if(note) note.textContent=""; return; }
    [[T("사용자 턴수","user turns"),ct.turns,"s-blue",true],[T("총 토큰","total"),ct.total,"s-green",false],[T("입력","input"),ct.input,"s-orange",false],[T("출력","output"),ct.output,"s-purple",false],[T("캐시 읽기(재사용)","cache read (reused)"),ct.cacheRead,"s-blue",false],[T("캐시 생성","cache write"),ct.cacheCreate,"s-green",false]].forEach(function(c){
      var card=document.createElement("div"); card.className="stat-card "+c[2];
      var num=document.createElement("div"); num.className="stat-num"; num.textContent=c[3]?String(c[1]):fmtTok(c[1]); // 턴수는 그대로, 토큰은 k 단위
      var lbl=document.createElement("div"); lbl.className="stat-lbl"; lbl.textContent=c[0];
      card.appendChild(num); card.appendChild(lbl); wrap.appendChild(card);
    });
    if(note) note.textContent = T("턴수는 사용자가 보낸 질문 수예요(도구 왕복·시스템 줄은 안 셈). 총 토큰 = 입력+출력+캐시 — 대부분은 매 응답마다 이전 맥락을 다시 읽는 '캐시 읽기'라 실제 비용 체감보다 커 보여요(캐시는 단가가 훨씬 낮음).","Turns = questions you sent (tool round-trips and system lines are not counted). Total = input + output + cache — mostly 'cache read' (prior context re-read on every response), so it looks larger than the felt cost (cached tokens are much cheaper).");
  }
  // 프로젝트별 비교(3c) — 폴더명(basename)·검증건수 막대·완전통과율 병기. 폴더명은 외부 데이터라 textContent.
  function renderProjects(ps){
    var wrap = $("projectBars"); if(!wrap) return;
    while(wrap.firstChild) wrap.removeChild(wrap.firstChild);
    var rows = Object.keys(ps||{}).map(function(k){ var p=ps[k]; var judged=p.pass+p.passNotes+p.inconclusive+p.fail; return { k:k, count:p.count, judged:judged, passRate: judged? Math.round(p.pass/judged*100):0 }; });
    rows.sort(function(a,b){ return b.count-a.count; });
    if(!rows.length){ var d=document.createElement("div"); d.className="muted"; d.textContent=T("아직 검증 기록이 없어요.","No verification records yet."); wrap.appendChild(d); return; }
    var maxC=1; rows.forEach(function(r){ if(r.count>maxC) maxC=r.count; });
    rows.forEach(function(r){
      var name = String(r.k).replace(/\\\\/g, "/").split("/").filter(Boolean).pop() || r.k; if(name==="(unknown)") name=T("(미상)","(unknown)"); // backslash(Windows)도 slash로 바꿔 폴더명만
      var row=document.createElement("div"); row.className="vrow";
      var lbl=document.createElement("span"); lbl.className="vlbl vlbl-wide"; lbl.title=r.k; lbl.textContent=name;
      var bar=document.createElement("span"); bar.className="vbar";
      var fill=document.createElement("span"); fill.className="vbar-fill"; if(r.count>0){ fill.style.width=Math.round(r.count/maxC*100)+"%"; fill.style.minWidth="3px"; fill.style.background="var(--vscode-charts-green)"; }
      bar.appendChild(fill);
      var num=document.createElement("b"); num.className="vnum vnum-wide"; num.textContent=T(r.count+"건 · 완전통과 "+(r.judged? r.passRate+"%":"–"), r.count+" · clean pass "+(r.judged? r.passRate+"%":"–")); // 판정표지 있는 게 없으면 비율 대신 –
      row.appendChild(lbl); row.appendChild(bar); row.appendChild(num); wrap.appendChild(row);
    });
  }
  // 기본 원칙 편집 '시작'(필드 첫 포커스) 시점 경고 — 필드별 다른 메시지(전달/재판단 vs 검증 기본원칙).
  // ⚠️ textarea 포커스는 절대 안 건드린다: blur()/재focus() 없음. 모달(modal:true)이 편집을 막고 포커스는 자연스럽게 유지되므로,
  // render의 '포커스 중이면 저장값으로 안 덮어씀' 가드(아래)와 충돌하지 않는다 → 편집/저장 보존(0.1.23 blur 버그의 교훈).
  var baseWarned = {}, baseWarnPending = false, baseDirty = {}, contractDirty = {};
  [["bTransmit","transmit"],["bVerify","verify"],["bRejudge","rejudge"],["bScout","scout"]].forEach(function(pr){
    var elx = $(pr[0]); if(!elx) return;
    // 편집 시작 = dirty → 저장 전까지 render가 이 칸을 저장값으로 덮지 않는다(포커스가 잠깐 빠져도 편집 보존). 저장 성공 시 해제.
    elx.addEventListener("input", function(){ baseDirty[pr[1]] = true; reportCardDirty(); });
    elx.addEventListener("focus", function(){
      if(baseWarned[pr[1]] || baseWarnPending) return;
      baseWarnPending = true; // blur 안 함 — 포커스 유지
      vscode.postMessage({type:"baseEditWarn", field:pr[1]});
    });
  });
  [["cClaude","claude"],["cCodex","codex"]].forEach(function(pr){ // 계약 카드도 같은 race → 동일 보호
    var elx = $(pr[0]); if(!elx) return;
    elx.addEventListener("input", function(){ contractDirty[pr[1]] = true; reportCardDirty(); });
  });
  var lastDataAt = 0;
  var safeTop = function(fn){ try{ fn(); }catch(e){} };
  // 45초(15초 폴의 3배) 동안 push가 없으면 '갱신 끊김' 배지 — 낡은 화면이 실값처럼 보이는 것을 차단(양 감사 합의).
  setInterval(function(){ safeTop(function(){
    if (!lastDataAt || Date.now() - lastDataAt < 45000) return;
    var fn=$("freshNote"); if(!fn) return;
    fn.style.color="var(--vscode-errorForeground)";
    fn.textContent = T("⚠ 갱신 끊김(45초+) — 이 화면은 낡았을 수 있어요. 창을 닫고 상태바에서 다시 여세요.","⚠ Updates stopped (45s+) — this view may be stale. Close this tab and reopen from the status bar.");
  }); }, 10000);
  // ready 핸드셰이크(양 감사 합의 2026-07-10): 리스너 '등록 직전' 위치라 등록 직후 첫 매크로태스크에서 전송 —
  // 부팅 refresh(스크립트 꼬리)는 상부 런타임 예외와 함께 죽지만, 이 지점은 스크립트 앞부분이라 생존성이 높다.
  setTimeout(function(){ try { vscode.postMessage({type:"ready", boot:true}); } catch(e){} }, 0); // boot=문서 재생성 직후 1회 — 이때만 호스트 dirty 결속 리셋(3차 지적 1)
  window.addEventListener("message", (ev) => {
    if (ev.data?.type === "intentDone") { intentBusyWeb = false; return; }
    if (ev.data?.type === "baseEditWarnResult") {
      baseWarnPending = false;
      if (ev.data.ok) baseWarned[ev.data.field] = true; // 승인 → 그 필드 재경고 안 함. 포커스/편집값 안 건드림
      return; // 취소면 baseWarned 안 세팅(다음 포커스에 재경고). 포커스/편집값 안 건드림
    }
    if (ev.data?.type === "switchTab" && ev.data.tab) {
      // 확장 → 웹뷰 탭 전환(예: 3트랙 경고의 '등록하러 가기' → 고급설정) — 기존 탭 버튼 클릭과 동일 경로 재사용
      safe(function(){ const btn=document.querySelector('.tabbtn[data-tab="'+ev.data.tab+'"]'); if(btn) btn.click(); });
      return;
    }
    if (ev.data?.type === "saveResult") {
      if (ev.data.target === "checklist") { // P-8 1단 — 상태기 소비(순서 반례는 테스트가 ckMachine을 실행 검증)
        var ckKey = ev.data.box === "codex" ? "codex" : "claude";
        var ckEl = ev.data.box === "codex" ? $("ckCodex") : $("ckClaude");
        // 소비 시점의 화면 좌표를 상태기에 전달 — 성공이라도 그 사이 모드·언어가 바뀌었으면 commit이 아닌 hold.
        var ckR = ckM[ckKey].result(ev.data, ckExpectedField(ckKey), renderedLangC || null);
        if (ckR.act === "ignore") return; // 불일치 응답(낡은 요청·타 언어·이전 문서) — 완전 no-op
        clearTimeout(ckR.pd.timer); // 매칭 응답 도착 — 유실 대비 타이머 해제
        // v10 ⑸ mode 결속(1차 B5 재구성): 조기 반환이 아니라 '상태기 판정 후' commit 조건에 결속 — pending·타이머
        // 정리와 hold 경로(aria-live·ready 재요청)를 그대로 타면서, 호스트 저장 모드≠현재 렌더 모드면 commit만 금지
        // (field 인코딩의 간접 방어에 더한 직접 결속 — 상태기 우회 없음).
        var ckModeOk = !ev.data.mode || ev.data.mode === (cardM.renderedMode() || harnessMode);
        if (ckR.act === "commit" && ckModeOk) {
          // commit=상태기가 '요청 좌표=현재 화면 좌표'까지 보장 — 즉시 재활성·기준선·표시 안전.
          if (ckEl) { if (!ckModeLock) ckEl.disabled = false; if (ckKey === "codex") appCkX = ckEl.checked; else appCkC = ckEl.checked; }
          flashSaved($("savedAt"), T("체크리스트 설정 저장됨 ✓ (즉시 적용)","Checklist setting saved ✓ (applies immediately)"));
          safe(function(){ var lv=$("ckLive"); if(lv) lv.textContent = T("체크리스트 설정 저장됨 — 즉시 적용","Checklist setting saved — applies immediately"); }); // v10 ⑸ aria-live(스크린리더 즉시 고지)
        } else {
          safe(function(){ var lv=$("ckLive"); if(lv) lv.textContent = T("체크리스트 저장이 반영되지 않아 정본 상태를 다시 불러옵니다","Checklist save not applied — reloading canonical state"); }); // v10 ⑸ aria-live
          // hold(실패·거부·화면이 바뀐 성공): 여기서 재활성·기준선을 만지면 옛 좌표 값이 새 화면에 노출된다
          // (Codex 5차·6차 반례) — disabled 유지, ready로 정본 state를 요청해 채움에 위임.
          try { vscode.postMessage({ type: "ready" }); } catch(e){}
        }
        return;
      }
      if (ev.data.target === "contract") {
        // 계약 저장 응답의 유일 권위=cardM(확정 계약 ⑶) — reqId 불일치(낡은 요청·만료 후 지각 응답)는 완전 no-op.
        // pendingSave(전역 공유)는 계약 경로에서 쓰지 않는다(타 저장 응답이 잠금·의도를 덮는 경로 차단).
        var cr = cardM.result(ev.data);
        if (cr.act === "ignore") return;
        clearTimeout(cardSaveTimer);
        cardInputLock(false); // 응답 도착 — 입력 잠금 해제(성공/실패 공통)
        if (cr.act === "fail") { reportCardDirty(); return; } // 실패: 네이티브 에러 토스트가 알림. 초안·dirty 유지(재시도 가능), 잠금만 해제.
        contractDirty = {};
        segTouched = { vm:false, im:false, sm:false, vp:false, vb:false }; // v10(2차 B1): 저장 성공=편집 플래그 정리(저장값이 새 정본 — 다음 외부 갱신 동기화 허용)
        hideCardNotice(); // 저장 완료=hold 해소 경로 — 다음 state가 현재 모드 슬롯을 채움
        reportCardDirty();
        flashSaved($("savedAt"));
        var crm = cr.pd.meta || {};
        if ((crm.imCh || crm.vmCh) && appVM !== null) {  // 넣는시점/검증모드가 바뀐 저장만 도안으로 스크롤+펄스
          clearTimeout(pendingScroll);
          pendingScroll = setTimeout(() => {
            const fm = $("fmSection"); if (fm) fm.scrollIntoView({ behavior: "smooth", block: "center" });
            if (crm.imCh) flashNode($("faInject"));
            if (crm.vmCh) { flashNode($("faVerify")); flashNode($("sbTransmit")); flashNode($("sbVerify")); flashNode($("sbRejudge")); }
          }, 60);
        }
        return;
      }
      if (ev.data.target === "base") {
        // base 전용 single-flight 소비(4차 지적 1) — reqId 불일치(낡은·타 요청)는 완전 no-op(잠금 권위 불변).
        var br = baseM.result(ev.data);
        if (br.act === "ignore") return;
        clearTimeout(baseSaveTimer);
        if (br.act === "fail") { baseInputLock(false); reportCardDirty(); return; } // 실패: 네이티브 에러 토스트. 초안 유지(재시도 가능).
        // 성공(commit): 잠금은 유지 — 정본 base 값이 화면에 채워지는 fill에서만 해제(5차 지적 1: 복원 성공 직후
        // 화면의 옛 값이 '복원됨 ✓' 아래에서 재저장되는 창 제거). ready로 정본 재렌더 요청(7차: 시간 백스톱 없음).
        baseDirty = {}; reportCardDirty();
        flashSaved($("savedB"), br.pd.msg);
        var rvB=$("revertB"); if(rvB) rvB.disabled=false; // refillWait 동안의 복구 수단(강제 해제 백스톱은 6차 지적 1로 제거 — 잠금 회복은 정본 fill·되돌리기만)
        try { vscode.postMessage({type:"ready"}); } catch(e){ /* 15초 폴이 대체 */ }
        return;
      }
      // 저장 성공 피드백은 '확장이 실제 저장에 성공했다고 알려줄 때'만 — 클릭 즉시가 아니라(거짓 성공 방지).
      const ps = pendingSave; pendingSave = null;
      if (ev.data.target === "scoutCodex") scLock(false); // 성공/실패 무관 단일-flight 잠금 해제(실패=dirty 유지 — 초안 보존·3차 blocker)
      if (!ev.data.ok) return; // 실패: 네이티브 에러 토스트가 알린다. 성공 플래시·스크롤은 하지 않음.
      if (ev.data.target === "deepseek") flashSaved($("dsState"), ps && ps.msg);
      else if (ev.data.target === "scoutCodex") { flashSaved($("scState"), ps && ps.msg); if(scSavedGen===scGen) scDirty=false; } // 저장 성공이어도 '그 사이 새 편집 없음'(세대 일치)일 때만 clean — 응답 전 타이핑한 초안 보호(2차 blocker)
      else if (ev.data.target === "model") flashSaved($("savedModel"), T("저장됨 ✓ (다음 코덱스 응답부터 적용)","Saved ✓ (from next Codex response)"));
      else if (ev.data.target === "timeout") flashSaved($("savedVT"), T("저장됨 ✓ (다음 검증부터 적용)","Saved ✓ (from next verification)"));
      return;
    }
    if (ev.data?.type !== "data") return;
    const d = ev.data.data;
    // 스크롤 좌표 선캡처(2026-07-23 사용자 실보고 ②): 아래 구획들이 통째로 비워졌다 다시 채워지는 동안 페이지
    // 높이가 잠깐 줄면 브라우저가 스크롤을 위로 강제(clamp) — '펼침은 유지되는데 화면이 최상단으로 튐'의 실체.
    const keepY = window.scrollY;
    safeTop(function(){
      harnessMode=(d.contract&&d.contract.harnessMode)||"claude-codex"; var cc=harnessMode==="codex-codex";
      scoutNames9 = d.scoutNames || null; // 담당 이름은 매 상태와 함께 갱신(모드 전환 반영)
      // dirty 자기치유(구현검증 2차 지적 1 — hold 판정보다 먼저): 비교 기준은 '카드가 렌더된 슬롯'(renderedMode)의
      // 디스크 값. 만료 후 지각 저장·외부 저장으로 디스크가 초안을 따라잡으면 dirty의 실체가 없으므로 여기서
      // 해제해야 hold(외부 전환+dirty)가 자연 해소된다(fill 내부에만 두면 hold 중 영구 잠금 — 2차 반례).
      // 언어 슬롯이 갈린 동안(lang-hold)은 비교를 건너뜀 — 타 언어 슬롯과의 우연 일치로 옛 슬롯 초안을 놓지 않게.
      if (d.contract && (!renderedLangC || !d.lang || d.lang === renderedLangC)) {
        var rmPre = cardM.renderedMode();
        var ccR = rmPre ? rmPre === "codex-codex" : cc;
        var preC = (ccR?(d.contract.codexImplementer||[]):(d.contract.claude||[])).join("\\n");
        var preX = (ccR?(d.contract.codexVerifier||[]):(d.contract.codex||[])).join("\\n");
        if (contractDirty.claude && $("cClaude") && normLines($("cClaude").value) === normLines(preC)) contractDirty.claude = false;
        if (contractDirty.codex && $("cCodex") && normLines($("cCodex").value) === normLines(preX)) contractDirty.codex = false;
        // 세그 기준선 따라잡기 — 선택값이 렌더 슬롯 디스크 값과 같아지면 appX를 승격(hold 중 fill이 못 하는 갱신).
        var preVM = ccR ? d.contract.codexVerifyMode : d.contract.verifyMode;
        var preIM = ccR ? d.contract.codexInjectMode : d.contract.claudeInjectMode;
        var preSM = d.contract.scoutMode || "off";
        var preVP = (ccR ? d.contract.codexVerifyProfile : d.contract.verifyProfile) || "integrity"; // P-12
        // P-12 2b 표시 규칙(1차 B3): C-C=원시 슬롯 값 그대로(null=""·0="0"=명시 무제한), CL-C=유한값만(무제한="").
        var preVB = ccR ? (d.contract.codexVerifyBudgetRawVal===null ? "" : String(d.contract.codexVerifyBudgetRawVal))
                        : (d.contract.verifyBudget>=1 ? String(d.contract.verifyBudget) : "");
        if (appVM!==null && curVM!==appVM && curVM===preVM) appVM = curVM;
        if (appIM!==null && curIM!==appIM && curIM===preIM) appIM = curIM;
        if (appSM!==null && curSM!==appSM && curSM===preSM) appSM = curSM;
        if (appVP!==null && curVP!==appVP && curVP===preVP) appVP = curVP;
        if (appVB!==null && curVB!==appVB && curVB===preVB) appVB = curVB;
      }
      // 모드 전환 hold 판정(푸시당 1회 — 확정 계약 ⑴): 외부(파일 편집·자동 전환)로 런타임 모드가 바뀌어도
      // 미저장 초안·계약 저장 대기(dirty||pending)면 카드는 renderedMode(옛 슬롯) 화면·라벨 그대로 동결.
      var ckDirtyM = (appCkC!==null && $("ckClaude") && $("ckClaude").checked!==appCkC) || (appCkX!==null && $("ckCodex") && $("ckCodex").checked!==appCkX);
      var draftM = cardDirtyNow() || ckDirtyM || document.activeElement === $("cClaude") || document.activeElement === $("cCodex");
      cardStLast = d.contract ? cardM.state(cc ? "codex-codex" : "claude-codex", !!draftM) : { act: "skip" };
      var holdMode = cardStLast.act === "hold";
      // 표시 계약: hold 중 카드 제목·라벨은 renderedMode(옛 슬롯) 기준 고정 — 새 모드 라벨 아래 옛 값이 보이는 오도 차단.
      var ccCard = holdMode ? cardStLast.renderedMode === "codex-codex" : cc;
      if (holdMode) {
        if($("ckClaude")) $("ckClaude").disabled = true; if($("ckCodex")) $("ckCodex").disabled = true; // 옛 슬롯 값이 새 모드 필드로 저장되는 경로 차단
        var rmL = ccCard ? "Codex-Codex" : "Claude-Codex", cmL = cc ? "Codex-Codex" : "Claude-Codex";
        cardNotice(T("운용 모드가 "+cmL+"로 바뀌었지만, 이 카드는 저장 안 된 "+rmL+" 초안을 편집 중이라 그대로 두었어요. '저장'은 "+rmL+" 슬롯에 저장되고, '되돌리기'는 초안을 버리고 "+cmL+" 값을 불러옵니다.","Harness mode changed to "+cmL+", but this card keeps your unsaved "+rmL+" draft. Save writes to the "+rmL+" slot; Revert discards the draft and loads "+cmL+" values."), "hold");
      } else if (cardNoticeKind === "hold") hideCardNotice(); // 동결 해소(저장·되돌리기·모드 복귀) — hold 안내만 자동 숨김
      var mc=$("modeClaude"),mx=$("modeCodex");if(mc&&mx){mc.classList.toggle("on",!cc);mx.classList.toggle("on",cc);}
      // [P-9] 자동 전환 알림(동결 조건 ⑹ 대시보드 채널): 훅이 남긴 provenance(modeSwitch)가 신선하면(30분)
      // 모드 버튼 바로 아래에 고지 — 사용자가 프롬프트 고지를 놓쳐도 대시보드에서 인지·되돌리기 가능.
      safe(function(){ var msn=$("modeSwitchNote"); if(!msn) return; var msw=d.contract&&d.contract.modeSwitch;
        var age=msw&&msw.at?Date.now()-Date.parse(msw.at):NaN;
        // 신선(30분)+현재 모드가 전환 결과와 일치할 때만 — 사용자가 이미 되돌렸으면(현재 모드≠to) 낡은 안내(2차 지적)
        var freshSw=isFinite(age)&&age>=0&&age<30*60*1000&&msw.to===harnessMode&&!msw.reverted;
        if(freshSw){ var mLbl=function(m){return m==="codex-codex"?"Codex↔Codex":"Claude↔Codex";};
          msn.textContent=T("⚠ 자동 전환됨: ","⚠ Auto-switched: ")+mLbl(msw.from)+" → "+mLbl(msw.to)+T(" · 질문 시작 호스트 기준 · 의도와 다르면 위 버튼으로 되돌리세요"," · prompt-host rule · revert with the buttons above if unintended");
          msn.style.display=""; } else msn.style.display="none"; });
      $("heroTitle").textContent=cc?T("Codex ⇄ Codex 구현·검증","Codex ⇄ Codex implement & verify"):T("Claude ⇄ Codex 자동 연결·검증","Claude ⇄ Codex auto link & verify");
      $("implMono").textContent=cc?"Cx":"C";$("implName").textContent=cc?"Codex":"Claude";$("lsClaude").textContent=cc?T("Codex 구현","Codex implementer"):"Claude";
      $("implRulesTitle").textContent=ccCard?T("Codex 구현 규칙","Codex Implementer Rules"):T("Claude 규칙","Claude Rules");
      $("implRulesTo").textContent=ccCard?T("→ 구현 Codex에게","→ to implementer Codex"):T("→ Claude에게","→ to Claude");
      $("implRulesDesc").textContent=ccCard?T("구현 Codex가 지킬 행동규칙 — 검증 역할과 별개","Behavior rules for the implementer Codex — separate from the verifier role"):T("Claude가 지킬 행동규칙 — 검증과 별개","Behavior rules Claude must follow — separate from verification");
      $("injectTimingLabel").innerHTML=ccCard?T("넣는 시점 — 이 규칙을 <b>언제</b> 구현 Codex에 넣을지","Injection timing — <b>when</b> to inject these rules into the implementer Codex"):T("넣는 시점 — 이 규칙을 <b>언제</b> Claude에 넣을지","Injection timing — <b>when</b> to inject these rules into Claude");
      $("verifyDesc").textContent=ccCard?T("별도 Codex 세션에게 검증받기 — 구현·검증 세션은 서로 달라야 함","Verify through a separate Codex session — implementer and verifier sessions must differ"):T("Codex에게 검증받기 — 끄면 검증만 안 함(Claude 규칙은 별개)","Get verified by Codex — turning this off only disables verification (Claude rules are separate)");
      $("sbTransmitText").textContent=ccCard?T("① 구현 Codex→검증 Codex 넘길 때","① When implementer Codex hands off to verifier Codex"):T("① Claude→Codex 넘길 때","① When Claude hands off to Codex");
      $("sbImplWho").textContent=ccCard?T("구현 Codex","Implementer Codex"):"Claude";$("sbRejudgeWho").textContent=ccCard?T("구현 Codex","Implementer Codex"):"Claude";
      // 흐름도(도안)는 저장된 카드 값(appVM/appIM)을 그리므로 라벨도 카드 슬롯(ccCard) 권위로 통일 —
      // hold 중 '새 모드 라벨+옛 슬롯 값' 혼합 차단(구현검증 1차 지적 4).
      $("flowImplRules").innerHTML=ccCard?T("Codex 구현<br>규칙","Codex implementer<br>rules"):T("Claude<br>규칙","Claude<br>rules");
      $("flowImplMono").textContent=ccCard?"Cx":"C";$("flowImplName").textContent=ccCard?"Codex":"Claude";$("scoutImplName").textContent=ccCard?"Codex":"Claude";
      $("workTokenTitle").textContent=cc?T("코덱스 구현작업 토큰","Codex implementation work tokens"):T("클로드 작업 토큰","Claude work tokens");
      var ph=$("planModeHelp");if(ph)ph.title=ccCard?T("Codex 플랜 모드(permission mode=plan). '플랜 모드'를 고르면 그 모드의 구현 턴에만 규칙을 넣습니다.","Codex plan mode (permission mode=plan). Choosing Plan mode injects these rules only during implementer turns in that mode."):T("플랜 모드 = Claude Code에서 shift+Tab으로 켜는 '계획 먼저 세우기' 모드. '플랜 모드'를 고르면 그 모드로 일할 때만 이 규칙이 들어갑니다.","Plan mode = Claude Code's plan-first mode (shift+Tab). Choosing Plan mode injects these rules only while working in that mode.");
      var pch=$("planConfirmHelp");if(pch)pch.title=ccCard?T("Codex↔Codex에서는 구현 세션이 permission mode=plan인 상태로 응답을 끝내는 Stop 턴을 플랜 게이트로 봅니다. ExitPlanMode 순간을 뜻하지 않습니다.","In Codex↔Codex, the plan gate is the implementer Stop turn while permission mode is plan; it is not an ExitPlanMode event."):T("플랜 확정 = 플랜 모드(shift+Tab)에서 세운 계획을 확정·제출하는 그 턴(ExitPlanMode). 플랜 모드 내내가 아니라 확정 순간입니다.","Plan confirm is the Claude Code turn that submits the plan (ExitPlanMode), not the whole time spent in plan mode.");
      $("workTokenSub").textContent=cc?T("(연결된 구현 세션 누적 · 검증 세션과 분리)","(linked implementer session cumulative · separate from verifier)"):T("(이 폴더 · 최근 28일 · 검증과 별개인 작업 비용)","(this folder · last 28d · work cost, separate from verification)");
      $("baseGlobalWarn").innerHTML=ccCard?T("⚠ <b>전역 공통값입니다.</b> 위 <b>Codex 구현·검증 규칙</b>은 프로젝트·언어·운용 모드별로 분리되지만, 단계별 기본 원칙은 두 운용 모드가 공유합니다.","⚠ <b>This is global.</b> The Codex implementer/verifier rules above are separated by project, language, and harness mode; stage baselines are shared by both harness modes."):T("⚠ <b>전역 공통값입니다.</b> 위 <b>Claude·Codex 규칙</b>은 프로젝트별이지만, 단계별 기본 원칙은 모든 프로젝트에 공통 적용됩니다.","⚠ <b>This is global.</b> The Claude/Codex rules above are per-project, while stage baselines apply to every project.");
      $("baseTransmitTo").textContent=ccCard?T("→ 구현 Codex에게 · 검증 Codex에 넘길 때 · 검증 ON일 때만","→ to implementer Codex · when handing off to verifier Codex · verify ON only"):T("→ Claude에게 · Claude가 Codex에 넘길 때 · 검증 ON일 때만","→ to Claude · when handing off to Codex · verify ON only");
      $("baseRejudgeTo").textContent=ccCard?T("→ 구현 Codex에게 · 검증 답을 되짚을 때 · 검증 ON일 때만","→ to implementer Codex · when re-judging the verifier answer · verify ON only"):T("→ Claude에게 · Codex 답을 되짚을 때 · 검증 ON일 때만","→ to Claude · when re-judging Codex's answer · verify ON only");
      $("savedAt").textContent=ccCard?T("· 위 Codex 구현 규칙 · Codex 검증 규칙 · 검증 모드를 함께 저장 (체크리스트 강제는 즉시 저장)","· saves Codex implementer rules, verifier rules, and verify mode together (checklist saves instantly)"):T("· 위 Claude 규칙 · Codex 규칙 · 검증 모드를 함께 저장 (체크리스트 강제는 즉시 저장)","· saves Claude rules, Codex rules and verify mode together (checklist saves instantly)");
      $("brainTitle").textContent=cc?T("검증 코덱스 두뇌 설정","Verifier Codex Brain Settings"):T("코덱스 두뇌 설정","Codex Brain Settings");
      $("brainSub").textContent=cc?T("검증 역할 세션에 매 호출 적용 · 구현 역할 모델 변경은 별도 경고","applied to verifier calls · implementer model changes are warned separately"):T("이 프로젝트에서 코덱스가 쓰는 모델·생각강도","model & reasoning effort Codex uses in this project");
    });
    // 신선도 스탬프(양 감사 합의 2026-07-10) — '마지막 갱신'을 상시 표시해 침묵 실패(낡은 화면)를 즉시 가시화.
    safeTop(function(){ lastDataAt = Date.now(); var fn=$("freshNote"); if(fn){ fn.style.color=""; fn.textContent = T("마지막 갱신 ","last update ") + new Date(d.postedAt || Date.now()).toLocaleTimeString(); } });
    // 구획 격리(safe): 렌더 구획 하나가 특정 데이터 형상에서 예외를 던져도 아래 구획(특히 연결·대화)이 계속
    // 갱신되게 한다 — '한 구획 예외 → 이후 전 구획 영구 미갱신'이 복원 탭 낡음의 유력 경로(3요원 조사 합의).
    function safe(fn){ try{ fn(); }catch(e){ /* 구획 실패는 그 구획만 — 다음 push에서 재시도됨 */ } } // 함수 선언(호이스팅)으로 교체 — 실사고 2026-07-22: const 화살표는 콜백 앞 분기(switchTab·ckLive·modeSwitchNote)의 호출에서 TDZ ReferenceError(잠재해 있다가 증분 1 삽입으로 정의가 밀리며 표면화). 함수 선언은 스코프 전체 호이스팅이라 정의 순서 무관.
    safe(()=>renderStats(d.verifyStats,!!(d.contract&&d.contract.scoutMode==="on"))); // 검증 기록 0이어도 3트랙 P10 운영 카드는 표시
    safe(()=>renderMapOps(d));                     // P10 현재 지도·자동 실행·선택·목적별 사용량·coverage
    safe(function(){ // 3트랙 기여(관찰 신호) — 일지 이벤트 합계(2026-07-09 사용자 요청 · §6-10 (b) 즉시분)
      const el=$("scoutSignals"); if(!el) return;
      const im=d.mapLedger && d.mapLedger.impact;
      const on = !!(d.contract && d.contract.scoutMode === "on");
      el.style.display = (on && im) ? "" : "none";
      if(!on || !im) return;
      $("siProposed").textContent=String(im.proposed);
      $("siAttached").textContent=String(im.attached);
      $("siConfirmed").textContent=String(im.confirmed);
      $("siGuard").textContent=String(im.disputedEv)+" · "+String(im.rehabilitated);
    });
    safe(()=>renderTokens(d.codexTokens));         // 토큰 카드 갱신(연결 검증 세션 누적)
    safe(()=>{ if(d.contract&&d.contract.harnessMode==="codex-codex")renderCodexImplementerTokens(d.implementerTokens);else renderClaudeTokens(d.claudeTokens); });
    safe(()=>renderProjects(d.projectStats));      // 프로젝트별 비교(전체 폴더 28일)
    curPerm = d.permissionMode || "";   // renderApplied의 plan 게이트 표시에 사용
    // 언어 토글 표시 + '반대 슬롯에만 규칙 있음' 안내(언어 바꿨더니 규칙 사라졌다는 오해 방지)
    // 버튼 선택 표시는 '이 패널이 렌더된 언어'(UI_EN) 기준(3차 지적 4): 호스트가 초안 보호로 HTML 재생성을
    // 보류하는 동안 전역 언어(d.lang)만 바뀐 상태에서 '새 언어 선택+옛 언어 화면' 혼합 표시를 막는다.
    if (d.lang){
      var uiLangNow = UI_EN ? "en" : "ko";
      var lk=$("langKo"), le=$("langEn");
      if (lk && le){ lk.classList.toggle("on", uiLangNow==="ko"); le.classList.toggle("on", uiLangNow==="en"); }
      // 보류 안내: 전역 언어 ≠ 렌더 언어인데 이 패널에 미저장 초안/저장대기가 있으면 이유를 표기(모드 hold 안내가
      // 이미 떠 있으면 그쪽이 우선 — 같은 자리라 겹침 방지). 해소(저장·되돌리기→재생성)는 새 문서라 자동 소멸.
      if (d.lang !== uiLangNow && cardNoticeKind !== "hold") {
        var langHoldNow = !!(cardDirtyNow() || cardM.saving() || baseM.locked() || baseDirty.verify || baseDirty.transmit || baseDirty.rejudge || baseDirty.scout || baseDraftStash.core || baseDraftStash.int); // baseM.locked 포함(5차 지적 2)·stash 포함(P-12)
        if (langHoldNow) cardNotice(T("전역 언어가 바뀌었지만, 이 패널은 저장 안 된 편집 때문에 기존 언어 화면을 유지 중이에요 — '저장' 또는 '되돌리기' 후에 새 언어로 전환됩니다.","The global language changed, but this panel keeps its current language because of unsaved edits — Save or Revert to switch."), "langhold");
        else if (cardNoticeKind === "langhold") hideCardNotice();
      } else if (cardNoticeKind === "langhold" && d.lang === uiLangNow) hideCardNotice();
      var sn=$("slotNote");
      if (sn){
        if (d.otherSlotRules){
          sn.style.display="block";
          sn.textContent = d.lang==="en"
            ? "This project has rules saved in the Korean slot only — the English slot is empty (nothing was lost; switch back to 한국어 to see them)."
            : "이 프로젝트엔 English 슬롯에만 규칙이 있어요 — 한국어 슬롯은 비어 있습니다(사라진 게 아니에요. English로 바꾸면 보입니다).";
        } else sn.style.display="none";
      }
    }
    // 언어 전환 hold: 계약 카드가 편집 중(dirty·포커스)인데 렌더 언어와 전역 언어가 갈리면, 카드 갱신을 통째로
    // 멈춰 '보던 슬롯' 화면을 유지한다(부분 갱신으로 ko 편집분+en 저장값이 섞여 저장되는 혼합 오염 방지).
    // 저장하면 renderedLangC(보던 슬롯)로 저장되고, state 왕복 후 dirty가 풀리며 새 언어 슬롯으로 자연 전환.
    const langChangedC = renderedLangC !== null && d.lang && d.lang !== renderedLangC;
    // '카드에 저장 안 한 변경'은 textarea(dirty·포커스)만이 아니라 세그(curVM/curIM≠app*)·체크박스(appCk*와 다름)도 포함
    // — 세그만 바꾸고 언어 전환→저장 시 en 슬롯에 ko 화면의 모드가 저장되는 잔여 오염 차단(Codex 검증 반례 반영).
    const segDirtyC = (appVM!==null && curVM!==appVM) || (appIM!==null && curIM!==appIM) || (appSM!==null && curSM!==appSM) || (appVP!==null && curVP!==appVP) || (appVB!==null && curVB!==appVB);
    const ckDirtyC = (appCkC!==null && $("ckClaude").checked!==appCkC) || (appCkX!==null && $("ckCodex").checked!==appCkX);
    // 모드 hold(cardStLast — 라벨 블록에서 푸시당 1회 판정)는 언어 hold와 같은 동결 계약: 외부 전환+dirty/저장대기.
    const holdC = (langChangedC && (contractDirty.claude || contractDirty.codex || segDirtyC || ckDirtyC ||
      document.activeElement === $("cClaude") || document.activeElement === $("cCodex"))) || cardStLast.act === "hold";
    safe(function(){
    if (d.contract && !holdC){
      if (d.lang) renderedLangC = d.lang; // 이 푸시로 카드가 이 언어 슬롯 값으로 렌더됨
      const ccMode=d.contract.harnessMode==="codex-codex";
      const inC = (ccMode?(d.contract.codexImplementer||[]):(d.contract.claude||[])).join("\\n");
      const inX = (ccMode?(d.contract.codexVerifier||[]):(d.contract.codex||[])).join("\\n");
      // dirty 자기치유는 라벨 블록(hold 판정 전 — 렌더 슬롯 기준)이 단일 담당(2차 지적 1로 이동 — 이중 로직 금지).
      if (document.activeElement !== $("cClaude") && !contractDirty.claude) $("cClaude").value = inC;
      if (document.activeElement !== $("cCodex") && !contractDirty.codex) $("cCodex").value = inX;
      appRulesC = inC; appRulesX = inX; // v10 dirty 제한 기준선 — 정본 푸시마다 갱신(편집 보존과 무관·비교 전용)
      // P-8 1단: 저장 응답 대기 중(pending)엔 상태 푸시가 체크박스를 되돌리지 못한다(skip) — 증상('저장 전
      // 되돌림')의 구조 제거. 평시(fill)엔 계약 파일이 유일 정본이라 그대로 반영+활성화 — hold(실패·만료)로
      // 비활성 유지된 체크박스도 여기서만 정본 값으로 되살아난다(최초 렌더 전 disabled 해제도 동일 경로).
      ckModeLock = false;
      if (ckM.claude.state().act === "fill") { $("ckClaude").checked = ccMode ? d.contract.codexImplementerChecklist !== false : d.contract.claudeChecklist !== false; appCkC = $("ckClaude").checked; $("ckClaude").disabled = false; }
      if (ckM.codex.state().act === "fill") { $("ckCodex").checked = ccMode ? d.contract.codexVerifierChecklist !== false : d.contract.codexChecklist !== false; appCkX = $("ckCodex").checked; $("ckCodex").disabled = false; }
      const first = (appVM===null);
      // 되돌리기 직후(cardM.revert가 renderedMode를 리셋 → 이번 state가 first)는 초안 폐기 확정 — 저장값으로 강제 동기화.
      const forceSync = cardStLast.first === true && !first;
      const pVM=appVM, pIM=appIM, pSM=appSM, pVP=appVP, pVB=appVB; // pVP/pVB: P-12 — 초안이 상태 푸시에 안 되돌아가게
      appVM = (ccMode ? d.contract.codexVerifyMode : d.contract.verifyMode) || "off"; // 모드별 검증 스위치(분리 2026-07-15)
      appVP = (ccMode ? d.contract.codexVerifyProfile : d.contract.verifyProfile) || "integrity"; // P-12 모드별 프로필(부재=integrity)
      appVB = ccMode ? (d.contract.codexVerifyBudgetRawVal===null ? "" : String(d.contract.codexVerifyBudgetRawVal))
                     : (d.contract.verifyBudget>=1 ? String(d.contract.verifyBudget) : ""); // P-12 2b(1차 B3: C-C 원시값 표시 — 0=명시 무제한)
      appIM = (ccMode ? d.contract.codexInjectMode : d.contract.claudeInjectMode) || "always";
      appSM = d.contract.scoutMode || "off";
      // P-8 2단 v10(2차 B1): '필드별' 동기화 — 사용자가 만진(segTouched) 필드만 편집 보존, 나머지는 정본으로.
      // (종전 묶음 dirty는 한 필드 편집이 전 필드의 외부 갱신 동기화를 막아, 저장 시 옛값 되돌림 lost-update를 만들었음.)
      if (first || forceSync) segTouched = { vm:false, im:false, sm:false, vp:false, vb:false }; // 최초·되돌리기=초안 폐기 확정
      if (segTouched.vm && curVM===appVM) segTouched.vm=false; // 자기치유 — 편집값이 정본과 같아지면 touched 해제(동일값 재기록·물질화 방지)
      if (segTouched.im && curIM===appIM) segTouched.im=false;
      if (segTouched.sm && curSM===appSM) segTouched.sm=false;
      if (segTouched.vp && curVP===appVP) segTouched.vp=false;
      if (segTouched.vb && curVB===appVB) segTouched.vb=false;
      if (!segTouched.vm){ curVM=appVM; highlightSeg("segVerify","data-vm",curVM); }
      if (!segTouched.im){ curIM=appIM; highlightSeg("segInject","data-im",curIM); }
      if (!segTouched.sm){ curSM=appSM; highlightSeg("segScout","data-sm",curSM); }
      if (!segTouched.vp){ curVP=appVP; highlightSeg("segProfile","data-vp",curVP); }
      if (!segTouched.vb){ curVB=appVB; if($("vBudget")&&document.activeElement!==$("vBudget")) $("vBudget").value=curVB; }
      // P-12 2b: 상속·적용 시점 안내(표시 전용 — 저장 경로 미포함). C-C 모드에서 원시 슬롯 값이 없으면 CL-C 상속임을 표기.
      safe(function(){ var ec=$("envCard"); if(!ec) return; var e9=d.envelope; ec.innerHTML=""; if(!e9){ ec.style.display="none"; return; } ec.style.display="block";
        var wbKey0=String(e9.wsKey||"")+"|"+String(e9.gen||""); // 작업공간+세대 복합 결속(R2 blocker ab-1)
        if(e9.gen!==undefined && wbGen!==wbKey0){ wbGen=wbKey0; wbAdds.clear(); wbRemoves.clear(); } // 어느 축이 바뀌어도 초기화
        var h9=document.createElement("div"); h9.style.fontWeight="600"; h9.textContent=(d.lang==="en"?"Rules":"수칙"); ec.appendChild(h9); // [재편 B] 어휘 4종 — 정상 흐름 헤더
        rfMarks(ec, [[T("판정","judged by"), T("🔍 검증 대화","🔍 verifier chat")], [T("바꾸기","changed by"), T("👤 사용자 도장만","👤 your stamp only")], [T("구현 대화엔","to the implementer"), T("알림으로","as a notice")]]); // [2026-10-18] 누가·어디서(긴 설명 대신 표식 — 전체 흐름은 '한눈에 보기' 수칙 줄)
        var s9=document.createElement("div"); if(e9.tone==="warn"){ s9.style.cssText="color:var(--vscode-editorWarning-foreground,#d9a441)"; } else { s9.className="muted"; } s9.textContent=e9.label; ec.appendChild(s9);
        if(d.usedMemory&&d.usedMemory.selOver){ var so9=d.usedMemory.selOver; var ov9=document.createElement("div"); ov9.style.cssText="color:var(--vscode-editorWarning-foreground,#d9a441);font-size:11px;margin-top:2px"; ov9.textContent=T("관련 수칙이 정상 범위("+so9.itemsMax+"항 · "+so9.bytesMax+"바이트)를 넘음 — 최근 검증 "+so9.count+"항 · "+so9.bytesTotal+"바이트 전량 동봉(누락 없음) · 서고 정리 권장","related rules exceed the normal range ("+so9.itemsMax+" items · "+so9.bytesMax+" bytes) — last verification carried "+so9.count+" items · "+so9.bytesTotal+" bytes, all included · consider tidying the archive"); ec.appendChild(ov9); } // [§7 4-2b] 서고 카드 초과 표기(정보 — 경보 아님)
        // [§B3 · D4] 정리 담당 줄·'마지막 정리 결과 보기' 버튼은 개요 패널 '수칙 흐름' 카드(정리 담당 칸 인라인 접기)로 옮겼다 — 설정 탭은 승인·편집만.
        var actT=e9.act?e9.act:(e9.proposal==="recover"?"proposalRecover":e9.proposal==="pending"?"proposalApprove":"envelopeApprove"); // §7 증분 2 — 초안·복구는 별도 채널(도장=사용자 전용 표면)·act=카드가 지정한 행동(승인 없이 바뀐 내용 보기)
        var act2T=e9.proposal==="pending"?"proposalShow":"envelopeShow";
        if(e9.btn){ var ab=document.createElement("button"); ab.style.cssText="margin-top:4px;font-weight:700"; ab.textContent=e9.btn; ab.addEventListener("click", function(){ vscode.postMessage({type:actT, repo: e9.repo, lang: e9.lang, target: String(e9.driftTarget||"")}); }); ec.appendChild(ab); }
        if(e9.btn2){ var vb2=document.createElement("button"); vb2.style.cssText="margin-top:4px;margin-left:4px"; vb2.textContent=e9.btn2; vb2.addEventListener("click", function(){ vscode.postMessage({type:act2T, repo: e9.repo, lang: e9.lang}); }); ec.appendChild(vb2); }
        if(e9.btn3){ var vb3=document.createElement("button"); vb3.className="secondary"; vb3.style.cssText="margin-top:4px;margin-left:4px"; vb3.textContent=e9.btn3; vb3.addEventListener("click", function(){ vscode.postMessage({type:"proposalDiscard", repo: e9.repo, lang: e9.lang}); }); ec.appendChild(vb3); } // 초안 폐기(2026-08-21) — 수칙서 무변·채택 후보는 판단 대기로 복원
        (function(){ var valid9=new Set(); (e9.cands||[]).forEach(function(c9){ if(!c9.status||c9.status==="proposed") valid9.add(c9.id); }); [...wbAdds].forEach(function(id9){ if(!valid9.has(id9)) wbAdds.delete(id9); }); })(); // 가지치기(R2·R3 보완) — 후보가 '전부' 사라진 경우 포함 무조건 실행(외부 처분 경계)
        if(e9.cands && e9.cands.length){ // [재편 B §3-1] 제안함 — 장부 상신(구현 담당 마감 판단·사용자 약속)만. 어휘=제안·승인·안 올림.
          var ch9=document.createElement("div"); ch9.style.cssText="margin-top:8px;font-weight:600"; ch9.setAttribute("data-cands-box","1"); ch9.textContent=T("제안 — "+e9.cands.length+"건 (승인해야만 효력이 생겨요)","Proposals — "+e9.cands.length+" (effective only after you approve)"); ec.appendChild(ch9);
          var chSub9=document.createElement("div"); chSub9.className="muted"; chSub9.style.cssText="font-size:11px;margin-top:2px";
          var viewOnly9=e9.candsView==="pending-draft"; // 초안 대기 중=열람 전용(2026-08-21 실보고)
          chSub9.textContent=viewOnly9
            ?T("남은 제안은 사라진 게 아니에요 — 처리 중인 변경(위)을 먼저 승인하거나 취소하면 이 자리에서 이어집니다.","Remaining proposals are not gone — approve or cancel the pending change above first, then continue here.")
            :T("대화에서 하신 약속을 시스템이 포착한 것과, 구현 담당이 '왜 지킬 규칙인지'와 함께 올린 제안만 여기 옵니다. [승인]을 누르면 바뀌는 내용을 확인한 뒤 승인 1번으로 적용돼요.","Only promises captured from the conversation and proposals from the implementer (with a reason) appear here. Press [Approve] to review the change, then one approval applies it."); ec.appendChild(chSub9);
          if(e9.gen0 && !viewOnly9){ var g0n9=document.createElement("div"); g0n9.className="muted"; g0n9.style.cssText="font-size:11px;margin-top:2px"; g0n9.textContent=T("'관련될 때 적용'은 하는 작업과 관련 있을 때만 검증에 실려요(추천). '항상 적용'은 모든 검증에 실려요. 관련될 때를 고르면 빈 수칙서를 먼저 만들고 승인 창이 한 번 더 떠요.","'When relevant' is included only when the task relates to it (recommended). 'Always' is included in every verification. Choosing 'when relevant' first creates an empty rulebook, so a second approval window follows."); ec.appendChild(g0n9); } // [RULE-SUPPLY 묶음 1 · D6] 칸 선택 안내(상황 설명 — 기술어 없음)
          var more9=null; // 8건 초과=접힘 — '더 보기'로 전량 접근
          var candBatchRefresh9=function(){}; // [묶음 2-가] 고르기 상태 갱신(묶음 막대가 있을 때 아래에서 교체)
          e9.cands.forEach(function(cd, ix9){
            var row9=document.createElement("div"); row9.style.cssText="font-size:12px;margin-top:7px;padding:6px 8px;border-radius:5px;background:var(--vscode-editorWidget-background)";
            var when9=""; if(cd.ts){ var dt9=new Date(cd.ts); if(!isNaN(dt9.getTime())) when9=(dt9.getMonth()+1)+"/"+dt9.getDate(); }
            var axN9=cd.axis==="outOfScope"?T("범위 밖","out of scope"):cd.axis==="supportedEnv"?T("지원 환경","supported environment"):cd.axis==="alwaysBlocker"?T("항상 막을 것","always a defect"):"";
            var coreOnly9=cd.kind==="user-constraint" && (cd.axis==="outOfScope"||cd.axis==="supportedEnv"); // [묶음 2-나-2] 본문에만 있는 칸 — 승인 버튼 하나(본문)
            var kl9=cd.kind==="user-constraint"?(cd.origin==="classifier"
                ?T((when9?when9+" ":"")+"대화에서 하신 말을 분류 담당이 골랐어요"+(axN9?" — 수칙서 '"+axN9+"' 칸":""),"(picked by the classifier from what you said in chat"+(when9?" on "+when9:"")+(axN9?" — rulebook section: "+axN9:"")+")")
                :cd.fromResult?T((when9?when9+" ":"")+"대화에서 하신 말을 분류 담당이 판정 경계로 고르고, 구현 담당이 판단해 올렸어요"+(axN9?" — 수칙서 '"+axN9+"' 칸":""),"(picked as a judgement boundary by the classifier from what you said"+(when9?" on "+when9:"")+", then raised by the implementer"+(axN9?" — rulebook section: "+axN9:"")+")")
                :cd.redraftOf?T((when9?when9+" ":"")+"안 올리신 제안을 말씀대로 구현 담당이 고쳐 다시 올렸어요"+(axN9?" — 수칙서 '"+axN9+"' 칸":""),"(a proposal you declined, rewritten by the implementer as you asked"+(when9?" on "+when9:"")+(axN9?" — rulebook section: "+axN9:"")+")")
                :cd.ruleFmt?T((when9?when9+" ":"")+"대화에서 하신 말을 근거로 구현 담당이 수칙 문안을 써서 올렸어요"+(axN9?" — 수칙서 '"+axN9+"' 칸":""),"(the implementer wrote this rule from what you said in chat"+(when9?" on "+when9:"")+(axN9?" — rulebook section: "+axN9:"")+")")
                :T((when9?when9+" ":"")+"대화에서 직접 말씀하신 약속이에요"+(axN9?" — 수칙서 '"+axN9+"' 칸":""),"(a promise you stated in chat"+(when9?" on "+when9:"")+(axN9?" — rulebook section: "+axN9:"")+")"))
              :cd.kind==="curator"?T("독립 정리 담당이 장부(반복 신호·미사용 수칙·결정)를 읽고 올린 제안이에요 — "+(cd.op==="remove"?"이 수칙 빼기":cd.op==="oos-add"?"제외 칸에 한 줄 추가":"서고에 한 줄 추가"),"proposed by the independent curator from the ledgers — "+(cd.op==="remove"?"remove this rule":cd.op==="oos-add"?"add an out-of-scope line":"add an archive rule"))
              :cd.kind==="rule-manual"?T("구현 담당이 마감 판단에서 '프로젝트를 관통하는 지침'으로 골라 올렸어요","proposed by the implementer at campaign closing as a project-spanning principle")
              :cd.kind==="user-direct"?T("예전 직접 입력 기능으로 올라온 수칙이에요(승인하거나 안 올림)","a rule from the former direct-input feature (approve or drop it)")
              :T((when9?when9+" 검증에서 ":"검증에서 ")+"잡혀 이미 고친 실수예요","caught"+(when9?" in the "+when9+" verification":" in a verification")+" and already fixed");
            var undecided9=!cd.status||cd.status==="proposed";
            var sit9=document.createElement("div"); sit9.textContent=(undecided9?"":"["+(cd.status==="adopted"?T("승인 대기 — 위 카드에서 승인하거나 취소하세요","awaiting approval — approve or cancel in the card above"):cd.status)+"] ")+kl9; row9.appendChild(sit9);
            if(cd.emph && cd.emph.n){ var em9=document.createElement("div"); em9.className="muted"; em9.style.cssText="font-size:11px;margin-top:2px"; var emD9=""; if(cd.emph.last){ var eD9=new Date(cd.emph.last); if(!isNaN(eD9.getTime())) emD9=(eD9.getMonth()+1)+"/"+eD9.getDate(); } em9.textContent=T("다시 강조됨 "+cd.emph.n+"회"+(emD9?"(최근 "+emD9+")":""),"re-emphasised "+cd.emph.n+"×"+(emD9?" (latest "+emD9+")":"")); em9.setAttribute("data-emph","1"); row9.appendChild(em9); } // [⑥ 묶음 3(C)]
            if(undecided9 && !viewOnly9){ var ck9=document.createElement("input"); ck9.type="checkbox"; ck9.setAttribute("data-cand-ck", cd.id); ck9.checked=wbAdds.has(cd.id); ck9.style.cssText="margin-right:6px;vertical-align:middle"; ck9.title=T("한꺼번에 올리거나 안 올릴 제안 고르기","select for approving/declining together"); ck9.onchange=function(){ if(ck9.checked) wbAdds.add(cd.id); else wbAdds.delete(cd.id); candBatchRefresh9(); }; sit9.insertBefore(ck9, sit9.firstChild); } // [묶음 2-가] 고르기 칸(선택 기억=wbAdds — 작업공간·세대가 바뀌면 비움)
            if(cd.title){ var org9=document.createElement("div"); org9.className="muted"; org9.style.cssText="font-size:11px;margin-top:2px"; org9.textContent=T("문안: ","text: ")+cd.title; org9.title=cd.title; if(cd.ruleFmt) org9.setAttribute("data-rule-text","1"); row9.appendChild(org9); }
            else if(cd.ruleBroken){ var rb9=document.createElement("div"); rb9.className="muted"; rb9.style.cssText="font-size:11px;margin-top:2px"; rb9.textContent=T("문안: (수칙 문안 칸이 비었거나 형식이 맞지 않아 승인할 수 없어요)","text: (the rule text field is empty or malformed — cannot be approved)"); row9.appendChild(rb9); }
            if(cd.ruleFmt && cd.quote){ var qb9=document.createElement("div"); qb9.className="muted"; qb9.style.cssText="font-size:11px;margin-top:2px"; qb9.textContent=T("근거: 하신 말 '","basis: your words '")+cd.quote+"'"; qb9.setAttribute("data-rule-basis","1"); row9.appendChild(qb9); } // [④ 묶음 6(H)] 문안 → 근거(하신 말 원문) → 판정 영향 순
            if(cd.ruleFmt && cd.bounds){ var bd9=document.createElement("div"); bd9.className="muted"; bd9.style.cssText="font-size:11px;margin-top:2px"; bd9.textContent=T("판정에 미치는 영향: ","effect on judging: ")+cd.bounds; bd9.setAttribute("data-rule-bounds","1"); row9.appendChild(bd9); }
            if(cd.why){ var why9=document.createElement("div"); why9.className="muted"; why9.style.cssText="font-size:11px;margin-top:2px"; why9.textContent=T("왜: ","why: ")+cd.why; row9.appendChild(why9); } // why 표면 — textContent(작문·마크업 없음)
            if(coreOnly9){ var to9=document.createElement("div"); to9.className="muted"; to9.style.cssText="font-size:11px;margin-top:2px"; to9.textContent=T("어디로: 수칙서 본문 '"+axN9+"' 칸 — 검증 담당이 모든 검증에서 이 기준으로 판정해요(이 칸은 본문에만 있어요)","goes to: main rulebook, '"+axN9+"' section — the verifier judges every verification by it (this section exists only in the main rulebook)"); row9.appendChild(to9); } // [§3-4] 전달처 표시
            else if(cd.kind==="user-constraint" && (cd.origin==="classifier"||cd.fromResult) && cd.axis==="alwaysBlocker"){ var tb9=document.createElement("div"); tb9.className="muted"; tb9.style.cssText="font-size:11px;margin-top:2px"; tb9.textContent=e9.gen0?T("어디로: 수칙서 '항상 막을 것' 칸 — '관련될 때'와 '항상' 중 고르신 쪽으로 들어가 검증 담당이 판정에 써요","goes to: the rulebook 'always a defect' section — into whichever you pick ('when relevant' or 'always'); the verifier judges by it"):T("어디로: 수칙서 '관련될 때' 목록('항상 막을 것' 칸) — 하는 작업과 관련 있을 때 검증 담당이 판정에 써요","goes to: the rulebook 'when relevant' list ('always a defect' section) — the verifier judges by it when the task relates"); row9.appendChild(tb9); } // [검증 1회차 보완] 분류 후보 '항상 막을 것' 칸 전달처
            if(cd.kind==="curator" && cd.explain){ // [CURATION v3 §3 C] 사용자 표현 4요소(있었던 일·올리면·안 올리면·권장) — textContent
              [[T("있었던 일: ","what happened: "),cd.explain.happened],[T("올리면: ","if adopted: "),cd.explain.ifAdopted],[T("안 올리면: ","if not: "),cd.explain.ifNot],[T("권장: ","recommendation: "),cd.explain.recommend]].forEach(function(pr9){ if(!pr9[1]) return; var ex9=document.createElement("div"); ex9.className="muted"; ex9.style.cssText="font-size:11px;margin-top:1px"; ex9.textContent=pr9[0]+pr9[1]; row9.appendChild(ex9); });
            }
            if(undecided9 && !viewOnly9){
              if(cd.ruleBroken){ /* [④] 문안 칸 이상=승인 없음 */ } else if(coreOnly9){ // [묶음 2-나-2] 지원 환경·범위 밖 칸=본문 고정 — '관련될 때' 버튼 없음(목적지는 승인 창에도 그대로 보임)
                var apC9=document.createElement("button"); apC9.style.cssText="margin-top:5px;margin-right:5px;font-size:12px;font-weight:600"; apC9.textContent=T("승인 — 수칙서 본문(항상)","Approve — main rulebook (always)");
                apC9.onclick=function(){ vscode.postMessage({type:"candMark", id: cd.id, kind: cd.kind, status: "adopted", approve: true, dest: "core", gen: cd.gen, wsKey: cd.wsKey, lang: e9.lang}); };
                row9.appendChild(apC9);
              } else if(e9.gen0 && cd.kind!=="curator"){ // [RULE-SUPPLY 묶음 1 · D6] 첫 수칙서 단계 — 칸을 고른다(추천=관련될 때 · REJUDGE P5). 정리 제안은 작업 종류가 칸을 정함
                var apR9=document.createElement("button"); apR9.style.cssText="margin-top:5px;margin-right:5px;font-size:12px;font-weight:600"; apR9.textContent=T("승인 — 관련될 때 적용(추천)","Approve — when relevant (recommended)");
                apR9.onclick=function(){ vscode.postMessage({type:"candMark", id: cd.id, kind: cd.kind, status: "adopted", approve: true, dest: "archive", gen: cd.gen, wsKey: cd.wsKey, lang: e9.lang}); };
                row9.appendChild(apR9);
                var apA9=document.createElement("button"); apA9.style.cssText="margin-top:5px;margin-right:5px;font-size:12px"; apA9.textContent=T("승인 — 항상 적용","Approve — always");
                apA9.onclick=function(){ vscode.postMessage({type:"candMark", id: cd.id, kind: cd.kind, status: "adopted", approve: true, dest: "core", gen: cd.gen, wsKey: cd.wsKey, lang: e9.lang}); };
                row9.appendChild(apA9);
              } else {
              var apb9=document.createElement("button"); apb9.style.cssText="margin-top:5px;margin-right:5px;font-size:12px;font-weight:600"; apb9.textContent=T("승인","Approve");
              apb9.onclick=function(){ vscode.postMessage({type:"candMark", id: cd.id, kind: cd.kind, status: "adopted", approve: true, gen: cd.gen, wsKey: cd.wsKey, lang: e9.lang}); }; // [재편 B §3-2] 1클릭 — 초안 생성+도장 모달(취소=자동 정리)
              row9.appendChild(apb9);
              }
              var deb9=document.createElement("button"); deb9.className="secondary"; deb9.style.cssText="margin-top:5px;margin-right:5px;font-size:12px"; deb9.textContent=T("안 올림","Not this one");
              deb9.onclick=function(){ vscode.postMessage({type:"candMark", id: cd.id, kind: cd.kind, status: "declined", gen: cd.gen, wsKey: cd.wsKey, lang: e9.lang}); };
              row9.appendChild(deb9);
            } // 초안 대기 중=버튼 없음(열람만)
            if(ix9>=8 && !candsMoreOpenWeb){ row9.style.display="none"; row9.setAttribute("data-candmore","1"); more9=more9||0; more9++; }
            ec.appendChild(row9);
          });
          (function(){ // [RULE-SUPPLY 묶음 2-가 · 사용자 결정 2026-10-04] 한꺼번에/골라서 올리기·안 올림 — 승인 1번(초안 1개)·제한 없이 쌓인 제안을 사용자가 처리
            var und9=(e9.cands||[]).filter(function(c9){ return !c9.status||c9.status==="proposed"; });
            if(viewOnly9 || und9.length<2) return;
            var bb9=document.createElement("div"); bb9.style.cssText="margin-top:8px;display:flex;flex-wrap:wrap;gap:5px;align-items:center";
            var allL9=document.createElement("label"); allL9.style.cssText="font-size:12px;margin-right:4px;cursor:pointer"; var allCk9=document.createElement("input"); allCk9.type="checkbox"; allCk9.style.cssText="margin-right:4px;vertical-align:middle"; allL9.appendChild(allCk9); allL9.appendChild(document.createTextNode(T("전체 선택 ("+und9.length+")","Select all ("+und9.length+")"))); bb9.appendChild(allL9);
            var btns9=[];
            var mk9=function(label, primary, onClick){ var b=document.createElement("button"); b.style.cssText="font-size:12px"+(primary?";font-weight:600":""); if(!primary) b.className="secondary"; b.setAttribute("data-label", label); b.onclick=onClick; bb9.appendChild(b); btns9.push(b); return b; };
            var send9=function(action, dest){ var ids=und9.filter(function(c9){ return wbAdds.has(c9.id); }).map(function(c9){ return c9.id; }); if(!ids.length) return; vscode.postMessage({type:"candBatch", ids: ids, action: action, dest: dest||"", gen: String(e9.gen||und9[0].gen||""), wsKey: String(e9.wsKey||und9[0].wsKey||""), lang: e9.lang}); };
            if(e9.gen0){ mk9(T("선택한 것 올리기 — 관련될 때 적용(추천)","Approve selected — when relevant (recommended)"), true, function(){ send9("adopt","archive"); }); mk9(T("선택한 것 올리기 — 항상 적용","Approve selected — always"), false, function(){ send9("adopt","core"); }); }
            else mk9(T("선택한 것 올리기","Approve selected"), true, function(){ send9("adopt",""); });
            mk9(T("선택한 것 안 올림","Decline selected"), false, function(){ send9("decline",""); });
            candBatchRefresh9=function(){ var n9=0; und9.forEach(function(c9){ if(wbAdds.has(c9.id)) n9++; }); btns9.forEach(function(b){ b.textContent=b.getAttribute("data-label")+" ("+n9+")"; b.disabled=!n9; }); allCk9.checked=(n9===und9.length); ec.querySelectorAll("input[data-cand-ck]").forEach(function(x){ x.checked=wbAdds.has(x.getAttribute("data-cand-ck")); }); };
            allCk9.onchange=function(){ und9.forEach(function(c9){ if(allCk9.checked) wbAdds.add(c9.id); else wbAdds.delete(c9.id); }); candBatchRefresh9(); };
            ec.appendChild(bb9); candBatchRefresh9();
          })();
          if(more9){ var mt9=document.createElement("button"); mt9.style.cssText="margin-top:5px;font-size:12px"; mt9.className="secondary"; mt9.textContent=T("더 보기 (+"+more9+")","Show more (+"+more9+")"); mt9.onclick=function(){ candsMoreOpenWeb=true; ec.querySelectorAll("[data-candmore]").forEach(function(el){ el.style.display=""; }); mt9.remove(); }; ec.appendChild(mt9); }
        }
        if(e9.signals && e9.signals.length){ // [재편 B §3-1b] 반복 신호=참고 표시 전용(버튼·처분·판단 의무 없음)
          var sg9=document.createElement("details"); sg9.style.cssText="margin-top:8px;font-size:12px"; sg9.open=signalsOpenWeb; sg9.addEventListener("toggle", function(){ signalsOpenWeb=sg9.open; });
          var sgSum9=document.createElement("summary"); sgSum9.className="muted"; sgSum9.style.cursor="pointer"; sgSum9.textContent=T("반복 신호 "+e9.signals.length+"건 — 참고(처리할 일 아님)","Repetition signals — "+e9.signals.length+" (reference only, nothing to do)"); sg9.appendChild(sgSum9);
          e9.signals.forEach(function(sg){ var ln9=document.createElement("div"); ln9.className="muted"; ln9.style.cssText="font-size:11px;margin-top:3px";
            var sk9=sg.kind==="oos-repeat"?T("치워둔 시나리오가 다시 나옴","a waived scenario reappeared"):sg.kind==="escalation"?T("심사에서 범위를 한 번 넓혀 봐줌","scope expanded once during admission"):sg.kind==="unused-oos"?T("오래 안 쓰인 예외","a long-unused exception"):T("같은 지적이 반복됨","the same finding repeated");
            ln9.textContent="· "+sk9+" ×"+(sg.n||1)+(sg.title?" — "+String(sg.title).slice(0,60):""); ln9.title=String(sg.title||""); sg9.appendChild(ln9); });
          var sgFoot9=document.createElement("div"); sgFoot9.className="muted"; sgFoot9.style.cssText="font-size:11px;margin-top:3px"; sgFoot9.textContent=T("규칙으로 올릴 가치가 있으면 구현 담당이 마감 때 '제안'으로 올립니다.","If worth a rule, the implementer proposes it at campaign closing."); sg9.appendChild(sgFoot9);
          ec.appendChild(sg9);
        }
        if(e9.rules && e9.proposal===undefined){ // rules 빈 배열도 렌더 — 수칙 0개여도 목록 틀(요약 줄)을 보여 상태를 알린다 // [재편 B §3-1] 수칙 목록 — 승인된 것 전부 한 곳(줄마다 빼기·직접 추가 안내). 어휘=수칙·빼기.
          var rl9=document.createElement("details"); rl9.style.cssText="margin-top:10px"; rl9.open=rulesOpenWeb; rl9.addEventListener("toggle", function(){ rulesOpenWeb=rl9.open; });
          var rlN9={always:0, rel:0}; e9.rules.forEach(function(r){ if(r.tag==="always") rlN9.always++; else rlN9.rel++; });
          var rlSum9=document.createElement("summary"); rlSum9.style.cssText="font-weight:600;cursor:pointer"; rlSum9.textContent=T("수칙 "+e9.rules.length+"개","Rules ("+e9.rules.length+")"); rl9.appendChild(rlSum9); // [실보고 2026-08-28] 기계 분류(항상/관련·전제/금지/제외) 비노출 — 사용자에겐 그냥 수칙 N개
          if(e9.ride){ var rd9=document.createElement("div"); rd9.className="muted"; rd9.style.cssText="font-size:11px;margin-top:2px"; rd9.textContent=e9.ride; rl9.appendChild(rd9); } // "이번 검증에 실린 수칙 N개" — 자동 표시(관리 대상 아님)
          if(rlN9.rel>25){ var rw9=document.createElement("div"); rw9.style.cssText="font-size:11px;margin-top:3px;color:var(--vscode-editorWarning-foreground,#d4a017)"; rw9.textContent=T("⚠ 수칙이 많아지면 채점이 무뎌집니다 — 병합·정리를 권장해요.","⚠ Too many rules dull the judging — consider merging/removing."); rl9.appendChild(rw9); } // §3-3 성장 억제(서고 25항 기준)
          e9.rules.forEach(function(r){
            var row=document.createElement("div"); row.style.cssText="font-size:12px;margin-top:5px;padding:5px 8px;border-radius:5px;background:var(--vscode-editorWidget-background);display:flex;align-items:center;gap:6px";
            var tx=document.createElement("span"); tx.style.cssText="flex:1;min-width:0"; tx.textContent=(r.text.length>90?r.text.slice(0,90)+"…":r.text); tx.title=r.text; row.appendChild(tx);
            if(r.emph && r.emph.n){ var emR=document.createElement("span"); emR.className="muted"; emR.style.cssText="flex:none;font-size:11px"; var emRD=""; if(r.emph.last){ var eRD=new Date(r.emph.last); if(!isNaN(eRD.getTime())) emRD=(eRD.getMonth()+1)+"/"+eRD.getDate(); } emR.textContent=T("다시 강조됨 "+r.emph.n+"회"+(emRD?"("+emRD+")":""),"re-emphasised "+r.emph.n+"×"+(emRD?" ("+emRD+")":"")); emR.setAttribute("data-emph","1"); row.appendChild(emR); } // [⑥ 묶음 3(C)] 같은 문안 지문에만
            var rb=document.createElement("button"); rb.className="secondary"; rb.style.cssText="flex:none;font-size:11px"; rb.textContent=T("빼기","Remove");
            rb.onclick=function(){ vscode.postMessage({type:"envelopeRevise", adds:[], removes:[{axis:r.axis, index:r.index, itemFp:r.itemFp}], dest:r.target, expectedTargetHash:String(r.targetHash||""), approve:true, gen:String(e9.gen||""), wsKey:String(e9.wsKey||""), lang:e9.lang}); }; // [재편 B §3-2] 1클릭 빼기 — 소속 자동 분기+행 지문 결속(TOCTOU)·도장 모달(취소=자동 정리)
            row.appendChild(rb); rl9.appendChild(row);
          });
          ec.appendChild(rl9);
          if(e9.arc && (e9.arc.state==="broken"||e9.arc.state==="stray")){ var arcWarn=document.createElement("div"); arcWarn.style.cssText="margin-top:8px;font-size:12px;color:var(--vscode-editorWarning-foreground,#d4a017)"; arcWarn.textContent=e9.arc.state==="broken"?T("⚠ 보관 수칙 파일이 승인 없이 바뀌어 새 검증이 시작되지 않아요 — 위 '승인 없이 바뀐 내용 보기'에서 승인하거나 복구","⚠ the stored rules file changed without approval — new verifications will not start; use 'View unapproved changes' above"):T("⚠ 도장 없는 보관 파일이 있어요 — 정리 전까지 올림이 막힙니다","⚠ an unstamped stored-rules file exists — adds are blocked until it is cleaned"); ec.appendChild(arcWarn); }
        }
      });
      safe(function(){ var uc=$("uwCard"); if(!uc) return; var u9=d.userWords; uc.innerHTML=""; // [RULE-SUPPLY 묶음 2-나-2 2단계] 사용자 말 분류 요약 + 분류하지 못한 말 · [RULE-SUPPLY-CORRECTION 묶음 1] 옛 규칙 칸·결정 기록 제안 없음
        var held9=(u9&&u9.held)||[], sm9=(u9&&u9.summary)||null;
        var res9=(u9&&u9.results)||null; // [RULE-SUPPLY-CORRECTION ⑤] 분류 결과(판정 경계·다시 강조·일하는 방식) — 판독 오류=null
        var resN9=res9?((res9.boundary||[]).length+(res9.emphasis||[]).length+(res9.style||[]).length):0;
        var readErr9=!!u9 && (u9.held===null || !sm9 || sm9.queued===null || (!!sm9.repoKey && u9.results===null)); // [검증 1회차 주의] 판독 실패≠빈 목록 — 숨기지 않고 알린다
        if(!u9 || (!readErr9 && !held9.length && !resN9 && !(sm9&&sm9.queued) && !(sm9&&sm9.lastTs))){ uc.style.display="none"; return; }
        uc.style.display="block";
        var uh=document.createElement("div"); uh.style.fontWeight="600"; uh.textContent=T("사용자 말 분류","Classifying your words"); uc.appendChild(uh);
        var oLab=function(o,r){ return o==="results"?T("결과 냄","results recorded"):o==="proposed"?T("제안 냄","proposed"):o==="none"?T("해당하는 말 없음","nothing relevant"):o==="empty"?T("살펴볼 말 없음","nothing to look at"):o==="locked"?T("다른 실행 중","another run in progress"):o==="input-failed"?(r==="envelope-inactive"?T("수칙서 승인 전이라 대기","waiting — rulebook not approved yet"):T("시작 못 함("+r+")","could not start ("+r+")")):o==="failed"?T("실패 — 말은 남아 있어 다시 시도("+r+")","failed — the words are kept and retried ("+r+")"):o; };
        var sl=document.createElement("div"); sl.className="muted"; sl.style.cssText="font-size:11px;margin-top:2px";
        var lastD9=""; if(sm9&&sm9.lastTs){ var dl9=new Date(sm9.lastTs); if(!isNaN(dl9.getTime())) lastD9=(dl9.getMonth()+1)+"/"+dl9.getDate()+" "+String(dl9.getHours()).padStart(2,"0")+":"+String(dl9.getMinutes()).padStart(2,"0"); }
        sl.textContent=T("살펴볼 말 "+((sm9&&sm9.queued!=null)?sm9.queued:"?")+"건 · 마지막 분류: "+(lastD9?lastD9+" "+oLab(sm9.lastOutcome,sm9.lastReason):"아직 없음"),"words waiting "+((sm9&&sm9.queued!=null)?sm9.queued:"?")+" · last run: "+(lastD9?lastD9+" "+oLab(sm9.lastOutcome,sm9.lastReason):"none yet")); uc.appendChild(sl);
        { rfMarks(uc, [[T("언제","when"), T("검증 묶음이 끝날 때","when a verify bundle closes")], [T("분류","classified by"), T("⚙ 별도 1회 실행 · 말이 나온 대화와 같은 회사(","⚙ separate one-off run · same company as the chat the words came from (")+rfBothModels(d)+T(") — 성격만 나눠요(어디에도 쓰지 않음)",") — only sorts by kind (writes nothing)")], [T("거름","filtered by"), T("🧑 구현 대화가 올림/안 올림","🧑 implementer chat raises/skips")], [T("결정","decided by"), T("👤 위 '수칙' 카드에서 승인","👤 approve in the 'Rules' card above")]]); } // [2026-10-18] 긴 설명 → 흐름 표식(분류 회사=그 말이 나온 대화의 회사 — 모드대로면 구현 담당 회사)
        var sn=document.createElement("div"); sn.className="muted"; sn.style.cssText="font-size:11px;margin-top:2px"; sn.textContent=T("구현 담당이 일하는 방식에 관한 말은 아래에 알리기만 해요 — 적어 두려면 설정 탭의 구현 담당 규칙 칸에 직접 쓰세요.","Words about how the implementer works are only listed below — to keep one, write it into the rule box in the Settings tab yourself."); uc.appendChild(sn);
        if(res9 && resN9){ // [⑤] 분류 결과 — 읽기 전용(승인·쓰기 버튼 없음 · D-a)
          var mkD=function(ts){ if(!ts) return ""; var dd=new Date(ts); return isNaN(dd.getTime())?"":(dd.getMonth()+1)+"/"+dd.getDate(); };
          var tot9=function(k){ var a=(res9[k]||[]).length, c=(sm9&&sm9.results&&typeof sm9.results[k]==="number")?sm9.results[k]:a; return c<a?a:c; }; // [검증 1회차 보완] 전체 건수=요약 집계(목록은 최근 상한까지만)
          var shownLab=function(k){ var a=(res9[k]||[]).length, c=tot9(k); return c>a?T(" (최근 "+a+"건 표시)"," (latest "+a+" shown)"):""; };
          var rsl=document.createElement("div"); rsl.className="muted"; rsl.style.cssText="font-size:11px;margin-top:4px"; rsl.textContent=T("분류 결과: 판정 경계 "+tot9("boundary")+"건(구현 담당 판단 재료) · 다시 강조 "+tot9("emphasis")+"건 · 일하는 방식 "+tot9("style")+"건","Results: judgement boundaries "+tot9("boundary")+" (for the implementer to decide) · re-emphasis "+tot9("emphasis")+" · working style "+tot9("style")); uc.appendChild(rsl);
          var axL=function(a){ return a==="supportedEnv"?T("지원 환경","supported environment"):a==="alwaysBlocker"?T("항상 막을 것","always block"):a==="outOfScope"?T("범위 밖","out of scope"):String(a||""); };
          var addList=function(title, arr, render){ if(!arr||!arr.length) return; var dd=document.createElement("details"); dd.style.cssText="margin-top:6px;font-size:12px"; var su=document.createElement("summary"); su.style.cssText="cursor:pointer"; su.textContent=title; dd.appendChild(su); arr.forEach(function(x){ var r=document.createElement("div"); r.style.cssText="margin-top:5px;padding:5px 8px;border-radius:5px;background:var(--vscode-editorWidget-background)"; render(r,x); dd.appendChild(r); }); uc.appendChild(dd); };
          var line=function(r,cls,txt){ var e=document.createElement("div"); if(cls) e.className=cls; e.style.cssText="font-size:11px;margin-top:2px;white-space:pre-wrap"; e.textContent=txt; r.appendChild(e); };
          var bs9=(sm9&&sm9.boundaryStatus)||null; // [⑤ 2단계] 판정 경계 결과의 구현 담당 판단 상태
          if(bs9){ var bsl=document.createElement("div"); bsl.className="muted"; bsl.style.cssText="font-size:11px;margin-top:2px"; bsl.textContent=T("판정 경계 — 구현 담당 판단 대기 "+bs9.waiting+" · 올림 "+bs9.raised+" · 안 올림 "+bs9.skipped+(bs9.unhandled?" · 구현 담당 미처리 "+bs9.unhandled:"")+(bs9.expired?" · 원문 만료 "+bs9.expired:""),"Judgement boundaries — waiting for the implementer "+bs9.waiting+" · raised "+bs9.raised+" · not raised "+bs9.skipped+(bs9.unhandled?" · left undecided by the implementer "+bs9.unhandled:"")+(bs9.expired?" · original expired "+bs9.expired:"")); uc.appendChild(bsl); }
          var stL=function(x){ return x.status==="raised"?T("구현 담당이 올림 — 위 '수칙' 카드에서 승인하거나 안 올리세요","raised by the implementer — approve or drop it in the 'Rules' card above"):x.status==="skipped"?T("구현 담당이 안 올림"+(x.note?" — 이유: "+x.note:""),"not raised by the implementer"+(x.note?" — reason: "+x.note:"")):x.status==="unhandled"?T("구현 담당이 두 번 넘겨받고도 판단하지 않았어요 — 같은 뜻을 다시 말씀하시면 다시 넘어가요","the implementer received it twice without deciding — saying it again hands it over again"):x.status==="expired"?T("원문 보관 기간(7일)이 지나 올릴 수 없어요 — 올리려면 다시 말씀해 주세요","the original text expired (kept 7 days) — say it again to raise it"):T("구현 담당 판단 대기","waiting for the implementer"); };
          addList(T("판정 경계로 고른 말 "+tot9("boundary")+"건"+shownLab("boundary")+" — 구현 담당이 판단해 올리거나 안 올려요","Picked as judgement boundaries — "+tot9("boundary")+shownLab("boundary")+" (the implementer decides)"), res9.boundary, function(r,x){ line(r,"muted",(mkD(x.ts)?mkD(x.ts)+" · ":"")+T("제안 칸: ","suggested seat: ")+axL(x.seat)+" · "+stL(x)); if(x.resumed) line(r,"muted",T("앞서 판단되지 않았거나 올리지 않은 기준을 다시 말씀하셔서 새로 넘겼어요","you said an earlier undecided or not-raised standard again, so it was passed on anew")); line(r,"","“"+x.quote+"”"); if(x.bounds) line(r,"muted",T("판정에 주는 영향: ","effect on verdicts: ")+x.bounds); });
          addList(T("구현 담당의 일하는 방식에 관한 말 "+tot9("style")+"건"+shownLab("style")+" — 알림만(적어 두려면 규칙 칸에 직접)","About how the implementer works — "+tot9("style")+shownLab("style")+" (notice only — write it into the rule box yourself)"), res9.style, function(r,x){ line(r,"muted",(mkD(x.ts)?mkD(x.ts)+" · ":"")+x.why); line(r,"","“"+x.quote+"”"); });
          addList(T("이미 있는 것을 다시 강조한 말 "+tot9("emphasis")+"건"+shownLab("emphasis"),"Re-emphasis of something already there — "+tot9("emphasis")+shownLab("emphasis")), res9.emphasis, function(r,x){ var tyL9=x.targetType==="core"?T("수칙서 본문 항목","rulebook item"):x.targetType==="archive"?T("수칙서(관련될 때) 항목","rulebook item (when relevant)"):x.targetType==="candidate"?T("확인 대기 중인 제안","proposal awaiting you"):(x.targetType==="declined-candidate"||x.targetType==="declined-seat")?T("안 올리신 제안","a proposal you declined"):x.targetType==="result"?T("앞선 판정 경계 결과","an earlier judgement-boundary result"):x.targetType==="rule"?T("규칙 칸","rule box"):""; line(r,"","“"+x.quote+"”"); if(x.itemText) line(r,"muted",T("같은 뜻","same as")+(tyL9?" ("+tyL9+")":"")+": "+x.itemText); });
        }
        if(readErr9){ var se9=document.createElement("div"); se9.style.cssText="font-size:12px;margin-top:6px;color:var(--vscode-editorWarning-foreground,#d9a441)"; se9.textContent=T("사용자 말 기록을 읽지 못했어요 — 처리할 것이 없다는 뜻이 아니에요. 잠시 후 다시 열어 주세요.","Could not read the user-words record — this does not mean there is nothing to handle. Reopen shortly."); uc.appendChild(se9); }
        if(held9.length){
          var hd=document.createElement("details"); hd.style.cssText="margin-top:8px;font-size:12px";
          var hs=document.createElement("summary"); hs.style.cssText="cursor:pointer;color:var(--vscode-editorWarning-foreground,#d9a441)"; hs.textContent=T("분류하지 못한 사용자 말 "+held9.length+"건","Words that could not be classified — "+held9.length); hd.appendChild(hs);
          var rLab=function(x){ return x==="classify-failed"?T("분류 담당이 세 번 실패했어요","the classifier failed three times"):x==="text-unavailable"?T("원문을 읽을 수 없어요(보관 7일이 지났거나 손상)","the original text is unavailable (kept 7 days, or damaged)"):x==="turn-unknown"?T("어느 대화 차례의 말인지 확인하지 못했어요","could not tell which chat turn it came from"):x==="repo-unknown"?T("어느 프로젝트의 말인지 확인하지 못했어요","could not tell which project it belongs to"):x; };
          held9.forEach(function(w){
            var r=document.createElement("div"); r.style.cssText="margin-top:6px;padding:5px 8px;border-radius:5px;background:var(--vscode-editorWidget-background)";
            var w9=""; if(w.ts){ var dt=new Date(w.ts); if(!isNaN(dt.getTime())) w9=(dt.getMonth()+1)+"/"+dt.getDate(); }
            var hl=document.createElement("div"); hl.className="muted"; hl.style.cssText="font-size:11px"; hl.textContent=(w9?w9+" · ":"")+(w.source==="choice"?T("선택지에 직접 쓴 답","typed into a choice"):T("입력창에 쓴 말","typed in the chat box"))+" · "+rLab(w.reason); r.appendChild(hl);
            if(w.text){ var tx=document.createElement("div"); tx.style.cssText="font-size:11px;margin-top:2px;white-space:pre-wrap;max-height:6em;overflow:auto"; tx.textContent=w.text; r.appendChild(tx); }
            if(w.canRequeue){ var rq=document.createElement("button"); rq.style.cssText="margin-top:4px;margin-right:5px;font-size:11px"; rq.textContent=T("다시 분류","Classify again"); rq.onclick=function(){ vscode.postMessage({type:"heldMark", id: w.id, action:"requeue", wsKey: String(u9.wsKey||"")}); }; r.appendChild(rq); }
            var dm=document.createElement("button"); dm.className="secondary"; dm.style.cssText="margin-top:4px;margin-right:5px;font-size:11px"; dm.textContent=T("버리기","Drop"); dm.onclick=function(){ vscode.postMessage({type:"heldMark", id: w.id, action:"dismiss", wsKey: String(u9.wsKey||"")}); }; r.appendChild(dm);
            hd.appendChild(r);
          });
          uc.appendChild(hd);
        }
      });
      safe(function(){ var n=$("vBudgetNote"); if(!n) return;
        var inh = ccMode && d.contract.codexVerifyBudgetRawVal===null && d.contract.codexVerifyBudget>0;
        n.textContent = (inh?T("CL-C 설정 상속(실효 "+d.contract.codexVerifyBudget+") · ","inherited from CL-C (effective "+d.contract.codexVerifyBudget+") · "):"")
          + (ccMode?T("빈값=상속 · 0=이 슬롯만 무제한 · ","empty=inherit · 0=unlimited for this slot · "):"")
          + T("저장 후 다음 지시(턴)부터","applies from the next instruction (turn) after saving"); });
      renderApplied(first?undefined:pVM, first?undefined:pIM);  // 저장/변경 반영 후 바뀐 축을 깜빡(첫 렌더는 깜빡 없음)
      markDirty();
    }
    });
    safe(function(){ reportCardDirty(true); }); // 자기치유·fill 반영 + 심박(dirty=true면 매 푸시 재전송 — 호스트 신선도 유지)
    // ④ 플랜 라이브표시: 지금 플랜 모드인가(active.json permissionMode)
    const pn = $("planNow");
    if (pn){
      // 배지는 '넣는 시점=플랜 모드'(저장값)일 때만 표시. 텍스트는 지금 Claude Code가 플랜 모드인지 여부만 알림.
      // hold 중엔 새 언어 슬롯 값 대신 화면 기준(appIM)으로 — 카드 동결과 파생 표시의 일관 유지(Codex 보완 반영).
      if((holdC ? appIM : (d.contract && (d.contract.harnessMode==="codex-codex"?d.contract.codexInjectMode:d.contract.claudeInjectMode)))==="plan"){
        pn.style.display="";
        pn.textContent = d.permissionMode==="plan" ? T("지금 플랜 모드예요 ✓","Plan mode is on now ✓") : T("지금은 플랜 모드 아니에요","Not in plan mode right now");
      } else { pn.style.display="none"; }
    }
    // [RULE-COMPLIANCE §3 D] 규칙 자가점검 카드 — 관찰 자료(판정 아님). XSS 안전: createElement/textContent. 개요 합산 없음.
    safe(function(){
      const sec=$("ruleCheckSec"); if(!sec) return;
      const rc=d.ruleCheck;
      if(!rc){ sec.style.display="none"; return; }
      sec.style.display="";
      const sum=$("rcSummary"); const list=$("rcList"); if(!list) return; list.replaceChildren();
      const hostLbl = rc.host==="codex" ? T("구현 Codex","implementer Codex") : "Claude";
      if(!rc.checklist){ if(sum) sum.textContent=T("체크리스트 옵션 꺼짐 — 점검 없음(","checklist option off — no check (")+hostLbl+")"; list.appendChild(el("div","muted", T("검증 설정 탭의 '체크리스트 강제'를 켜면 이 카드가 채워집니다.","Turn on 'Enforce checklist' in the verify settings to populate this card."))); return; }
      if(!rc.rules.length){ if(sum) sum.textContent=T("규칙 없음 — 점검 없음","no rules — no check"); list.appendChild(el("div","muted", T("규칙 칸이 비어 있어요.","The rules box is empty."))); return; }
      if(sum) sum.textContent = hostLbl+" · "+T("최근 ","last ")+rc.summary.turns+T("턴"," turns")+(rc.summary.older?T(" · 이전 규칙 목록 기준 "," · older list: ")+rc.summary.older:"");
      rc.summary.counts.forEach(function(c9,i){
        var row=el("div",""); row.style.margin="5px 0"; row.style.fontSize="12px"; row.style.lineHeight="1.5";
        row.appendChild(el("span","badge b-always", String(c9.n)));
        row.appendChild(el("span",""," "+(rc.rules[i]||"")));
        var meta=el("div","muted", T("준수 ","complies ")+c9.complies+T(" · 위반 "," · violated ")+c9.violated+T(" · 해당없음 "," · n/a ")+c9.na+T(" · 미기재 "," · missing ")+c9.missing); meta.style.fontSize="11px"; row.appendChild(meta);
        list.appendChild(row);
      });
      if(rc.summary.lastTs){ var lt=el("div","muted", T("마지막 기록 ","last record ")+rc.summary.lastTs); lt.style.fontSize="11px"; list.appendChild(lt); }
    });
    // [§7 4-2b] 결정 장부 카드 — 읽기 전용(답은 CLI decisions choose|delegate · 장부 단일 권위). XSS 안전: createElement/textContent.
    safe(function(){
      const sec=$("decisionsSec"); if(!sec) return;
      const dc=d.decisions;
      if(!dc){ sec.style.display="none"; return; } // 무폴더·구 런타임만 숨김 — 빈 장부는 '비어 있음'으로 표시(기능 발견 가능)
      sec.style.display="";
      const sum=$("dcSummary"); if(sum) sum.textContent = dc.open ? T("답 대기 ","awaiting ")+dc.open+T("건"," item(s)") : T("비어 있음 — 구현자가 못 정하는 것이 생기면 여기 올라와요","empty — items appear when the implementer cannot decide alone");
      const list=$("dcList"); if(!list) return; list.replaceChildren();
      dc.items.forEach(function(it){
        var row=el("div",""); row.style.margin="6px 0"; row.style.fontSize="12px"; row.style.lineHeight="1.5";
        row.appendChild(el("span","badge b-always", it.kind||T("결정","decision")));
        row.appendChild(el("span",""," "+it.question));
        var pre=document.createElement("pre"); pre.style.cssText="white-space:pre-wrap;font-size:11px;margin:4px 0 0;padding:6px;border:1px solid var(--vscode-widget-border,#555);border-radius:6px"; pre.textContent=it.block||""; row.appendChild(pre);
        var meta=el("div","muted", it.id+" · "+(it.origin||"")+" · "+(it.ts||"")); meta.style.fontSize="11px"; row.appendChild(meta);
        list.appendChild(row);
      });
    });
    // [RULE-SUPPLY 묶음 3 §4] 검증 상한 마감 기록 카드 — 읽기 전용(제출은 구현 담당의 closing submit · 장부 단일 권위). XSS 안전: createElement/textContent. 개요 합산 없음.
    safe(function(){
      const sec=$("closeoutSec"); if(!sec) return;
      const co=d.closeouts;
      if(!co){ sec.style.display="none"; return; } // 무폴더·구 런타임만 숨김 — 기록 0건은 '아직 없음'으로 표시(기능 발견 가능)
      sec.style.display="";
      const sum=$("coSummary"); const list=$("coList"); if(!list) return; list.replaceChildren();
      if(co.readError){ if(sum) sum.textContent=T("기록을 불러올 수 없음(판독 실패) — 기록 파일의 권한·잠금 상태를 확인하세요","cannot read the records (read failure) — check the record file's permissions/lock state"); return; }
      if(sum) sum.textContent = co.total ? T("최근 ","latest ")+co.items.length+T("건"," shown")+(co.total>co.items.length?T(" · 전체 "," · total ")+co.total+(co.truncated?"+":""):"") : T("아직 없음 — 검증 횟수를 다 쓴 작업이 생기면 여기 남아요","none yet — appears when a task uses every verification round");
      var rrText=function(k){ return k==="now" ? T("검증 못 받은 마지막 수정: 지금 다시 검증해야 함(다음 응답은 그 검증이 통과해야 끝나요)","last unverified edit: must be verified again now (the next reply can finish only after that verification passes)")
        : k==="next" ? T("검증 못 받은 마지막 수정: 다음 작업의 첫 검증에서 함께 확인","last unverified edit: checked together in the next task's first verification")
        : T("검증 못 받은 마지막 수정: 확인할 코드 수정 없음(문구뿐)","last unverified edit: no code change to check (wording only)"); };
      co.items.forEach(function(it){
        var row=el("div",""); row.style.margin="6px 0"; row.style.fontSize="12px"; row.style.lineHeight="1.5";
        row.appendChild(el("span","badge b-always", it.round ? (it.round.count+"/"+it.round.budget) : "?"));
        row.appendChild(el("span",""," "+(it.ts||"")+" · "+(it.host==="codex"?T("구현 Codex","implementer Codex"):"Claude")));
        var c9=it.counts||{accepted:0,rebutted:0,parked:0};
        var ln=el("div","", T("고친 것 ","fixed ")+c9.accepted+T(" · 반박해 닫은 것 "," · rebutted and closed ")+c9.rebutted+T(" · 보관함으로 옮긴 것 "," · moved to the parking lot ")+c9.parked+T(" · 사용자 결정 필요 "," · needs your decision ")+(it.decisionCount||0)+(it.needsUserDecision?T(" (결정 장부에서 답해 주세요)"," (answer in the decision ledger)"):"")); ln.style.fontSize="11px"; row.appendChild(ln);
        var rr=el("div","muted", rrText(it.residualRisk)); rr.style.fontSize="11px"; row.appendChild(rr);
        var fold=document.createElement("details"); var sm=document.createElement("summary"); sm.textContent=T("기록 원문 보기","show the record"); sm.style.fontSize="11px"; fold.appendChild(sm);
        var pre=document.createElement("pre"); pre.style.cssText="white-space:pre-wrap;font-size:11px;margin:4px 0 0;padding:6px;border:1px solid var(--vscode-widget-border,#555);border-radius:6px"; pre.textContent=it.text||""; fold.appendChild(pre); row.appendChild(fold);
        list.appendChild(row);
      });
    });
    // P-12 v2.4: 보관함 카드 — 읽기 전용 가시화. XSS 안전: 전부 createElement/textContent.
    safe(function(){
      const sec=$("backlogSec"); if(!sec) return;
      const bl=d.backlog;
      // 무폴더·구 런타임(bl 산출 불가)만 숨김 — 빈 보관함은 '비어 있음'으로 표시해 기능 발견 가능하게
      // (실사고 2026-07-18: 전부 처분해 열림 0이 되자 카드 자체가 사라져 사용자가 기능을 못 찾음).
      if(!bl){ sec.style.display="none"; return; }
      sec.style.display="";
      const sum=$("blSummary");
      const list=$("blList");
      if(bl.readError){
        // 판독 실패(권한·잠금 등)는 '비어 있음'과 다른 상태 — 위장 표시 금지(확인 판정 [주의] 수용 2026-07-18).
        if(sum) sum.textContent=T("장부를 불러올 수 없음(판독 실패) — 장부 파일의 권한·잠금 상태를 확인하세요","cannot read the ledger (read failure) — check the ledger file's permissions/lock state");
        if(list) list.replaceChildren();
        return;
      }
      if(sum) sum.textContent = (bl.caution+bl.backlog)===0 && !bl.corrupt
        ? T("비어 있음 — 검증에서 범위 밖 제안·판단 대기 항목이 나오면 여기 쌓입니다","empty — out-of-scope proposals and pending judgments will accumulate here")
        : T("열림 ","open ")+(bl.caution+bl.backlog)+T("건 — 검토 기한 "," — review due ")+(bl.cautionDue||0)+T(" · 여유 "," · later ")+(bl.later!==undefined?bl.later:Math.max(0,bl.caution-(bl.cautionDue||0)))+T(" · 백로그 "," · backlog ")+bl.backlog+(bl.corrupt?T(" · 손상 "," · corrupt ")+bl.corrupt+T("줄"," line(s)"):"")+T(" — 개요의 '지금 정할 것'엔 검토 기한만 합산"," — only 'review due' counts in the overview");
      if(!list) return; list.replaceChildren();
      // 세 묶음(개요와 같은 어휘): 검토 기한(오래됨·자주 재발견 — 개요 합산) · 여유(기한 없음 — 합산 밖) · 백로그(범위 밖 제안 — 합산 밖). 개요 버튼은 묶음 제목으로 바로 온다.
      var groups=[
        {key:"due", id:"blGroupDue", title:T("검토 기한 — 오래됐거나 자주 재발견된 '주의' 항목(개요 '지금 정할 것'에 합산)","Review due — old or often rediscovered 'caution' items (counted in the overview)"), total:(bl.cautionDue||0)},
        {key:"later", id:"blGroupLater", title:T("여유 — 기한 없는 '주의' 항목(합산 밖 · 채택할 때만 작업)","Later — 'caution' items without a deadline (not counted · work only when adopted)"), total:(bl.later!==undefined?bl.later:Math.max(0,bl.caution-(bl.cautionDue||0)))},
        {key:"backlog", id:"blGroupBacklog", title:T("백로그 — 범위 밖 제안(합산 밖 · 갚을 의무 없음)","Backlog — out-of-scope proposals (not counted · no obligation)"), total:bl.backlog}
      ];
      groups.forEach(function(gp){
        var its=bl.items.filter(function(it){ return (it.group||(it.tag==="주의"?(it.due?"due":"later"):"backlog"))===gp.key; });
        if(!its.length && !gp.total) return; // 묶음 제목은 전량 집계가 0일 때만 생략(표시 목록이 비어도 집계가 있으면 제목·건수는 남겨 개요 버튼의 목표가 되게)
        var hd=el("div","blgroup",""); hd.id=gp.id; hd.style.cssText="margin:8px 0 2px;font-weight:600;font-size:12px"; hd.textContent=gp.title+" · "+its.length+(gp.total>its.length?T("건(표시 상한 — 전체 "+gp.total+"건)"," shown (of "+gp.total+")"):T("건"," item(s)")); list.appendChild(hd);
        its.forEach(function(it){
        var row=el("div",""); row.style.margin="5px 0"; row.style.fontSize="12px"; row.style.lineHeight="1.5";
        row.appendChild(el("span","badge "+(gp.key==="due"?"b-always":gp.key==="later"?"b-plancode":"b-off"), gp.key==="due"?T("검토 기한","review due"):gp.key==="later"?T("여유","later"):T("백로그","backlog")));
        if(gp.key==="backlog"&&it.due){ var dueB=el("span","badge b-plancode", T("오래됨","old")); dueB.style.marginLeft="4px"; row.appendChild(dueB); }
        var t1=el("span","", " "+it.title); row.appendChild(t1);
        var meta=el("div","muted", (it.file? it.file+" · ":"")+T("재발견 ","seen ")+it.seenCount+T("회","×")+" · D+"+it.ageDays+" · "+it.id);
        meta.style.fontSize="11px"; row.appendChild(meta);
        // [처리 장치 2026-08-21 사용자 실보고] 해결·기각을 화면에서 바로 기록(장부 상태 변경만 — 작업 발동 없음).
        var bm9=function(lab,tip,st){ var b9=el("button","secondary",lab); b9.title=tip; b9.style.cssText="margin:3px 6px 0 0;font-size:11px"; b9.onclick=function(){ vscode.postMessage({type:"backlogMark", id: it.id, status: st, wsKey: bl.wsKey||""}); }; row.appendChild(b9); }; // el 헬퍼 사용(p12 렌더 샌드박스 실행 호환 — document 직접 참조 금지)
        bm9(T("해결됨(장부 닫기)","Resolved (close)"),T("이미 코드·문서로 해소된 항목의 장부를 닫아요 — 기록은 보존되고 목록·기한 알림에서만 빠집니다.","Closes the ledger row for an item already resolved in code/docs — history preserved, removed from the list and due alerts."),"done");
        bm9(T("안 하기로 종결","Won't do (dismiss)"),T("수용 위험·범위 밖 등 '하지 않기로' 정한 항목을 종결해요 — 기록은 보존됩니다.","Dismisses an item you decided not to act on (accepted risk / out of scope) — history preserved."),"dismissed");
        list.appendChild(row);
        });
      });
    });
    // 재확인(증분 4b): 근거 재확인 카드 — 읽기 전용 가시화. XSS 안전: 전부 createElement/textContent.
    safe(function(){
      const sec=$("chSec"); if(!sec) return;
      const ch=d.challenges;
      // 구 설치본(장부 모듈 부재)만 숨김 — 빈 장부는 '비어 있음'으로 표시(기능 발견 가능·보관함 실사고 교훈)
      if(!ch){ sec.style.display="none"; return; }
      sec.style.display="";
      const sum=$("chSummary"); const list=$("chList");
      const total=(ch.items||[]).length? Object.keys(ch.counts||{}).reduce(function(a,k){return a+ch.counts[k];},0) : 0;
      const stLabel=function(it){
        var s=it.state;
        // 접미=그 경고의 '지금' 상태(수동 확인 반영 — 유지로 과대 표시 금지)
        // 닫힘 원인은 단정하지 않는다(확인 검증 보완 — 수동 확인·50건 절단 소멸·구 레코드 모두 warnOpen=false)
        var warn=it.warnOpen?T(" · 경고 유지"," · warning kept"):T(" · 경고 닫힘(현재 열린 경고 없음)"," · warning closed (no open warning)");
        // 2026-08-06 정렬: skipped(범위 밖)는 판정 제외라 해소를 막지 않는다 — 단 '전 항목 일치'로
        // 과대 표시하지 않고 범위 밖 제외 건수를 명시한다(확인 못 한 파일을 확인한 것처럼 보이기 금지).
        var outN=it.files-it.resolvedFiles;
        var scope=outN===0?T("전 항목 일치","all matched"):T("검증 가능분 일치·범위 밖 "+outN+"건 제외","verifiable matched, "+outN+" out-of-scope excluded");
        return s==="resolved"?(it.cleared?T("해소(","cleared (")+scope+T(" — 경고 자동 해소)"," — warning auto-cleared)"):(it.matchedAll?scope+T(" · 해소 반영 대기(다음 검증·답 회수에서 자동 재시도)"," · clearing pending (auto-retried at next verification/retrieval)"):T("실검증 0(전량 범위 밖)","0 verified (all out of scope)")+warn))
          : s==="failed"?T("불일치·무응답","mismatch/no answer")+warn
          : s==="indeterminate"?T("판정 불가(파일 변경)","indeterminate (file changed)")+warn
          : s==="outcome-unknown"?T("결과 미상(호출 실패·중단)","unknown (call failed/interrupted)")+warn
          : s==="no-dispatch"?T("미발송(안전 구간 없음·범위 밖 등)","not sent (no safe span / out of scope etc.)")+warn
          : s==="dispatched"?T("재확인 요청 발송됨","recheck sent")
          : s==="pending"?T("동결됨(발송 전)","frozen (before send)")
          : s;
      };
      if(sum) sum.textContent = total===0
        ? T("비어 있음 — 근거 의심 경고가 뜨면 재확인 기록이 여기 쌓입니다","empty — recheck records accumulate here when an evidence-suspicion warning fires")
        : T("총 ","total ")+total+T("건","")+(ch.cleared?T(" · 해소 "," · cleared ")+ch.cleared:"")+(ch.kept?T(" · 경고 유지 "," · warning kept ")+ch.kept:"")+(ch.open?T(" · 진행 "," · open ")+ch.open:"");
      if(!list) return; list.replaceChildren();
      (ch.items||[]).forEach(function(it){
        var row=el("div",""); row.style.margin="5px 0"; row.style.fontSize="12px"; row.style.lineHeight="1.5";
        row.appendChild(el("span","badge "+(it.cleared?"b-always":(it.state==="failed"?"b-plancode":"b-off")), stLabel(it)));
        var t1=el("span","", " "+T("파일 ","files ")+it.resolvedFiles+"/"+it.files+T(" 일치"," matched"));
        row.appendChild(t1);
        var meta=el("div","muted", it.id+" · "+T("경과 ","age ")+it.ageMin+T("분","m"));
        meta.style.fontSize="11px"; row.appendChild(meta);
        list.appendChild(row);
      });
    });
    // ⑤ 범위 장부 카드(3트랙 advisory) — 저장값 기준 표시. '데이터 없음/비-git/변경 없음'을 추측 없이 정직 표기(필수 안전장치).
    safe(function(){
      const box=$("scoutBox"); if(!box) return;
      const on = (holdC ? appSM : (d.contract && d.contract.scoutMode)) === "on";
      // 세그먼트 바로 아래 DeepSeek 연결 줄(사용자 요청) — 키 등록 여부 + '실제로 동작했다'는 증거(마지막 DeepSeek 정찰 성공 기록).
      // 확장이 직접 신호를 쏘지 않는 원칙 유지 — 표시 근거는 게시판 메타(그 시점 통신 성공의 증거)뿐.
      (function(){
        // [2026-10-18 2트랙 잔류 결함] 연결 상태 줄은 자기 블록 안에서만 끝낸다 — 예전엔 2트랙이면 여기서 함수 전체가 끝나 아래 두 담당 줄(탐색·의미 보강)의
        // 숨김 코드에 닿지 못했다(3트랙에서 보이던 두 줄이 2트랙 저장 뒤에도 남음). 두 담당 줄은 각자 on 을 보고 숨는다.
        safe(function(){
        const api=$("scoutApiLine"); if(!api) return;
        if(!on){ api.style.display="none"; return; }
        api.style.display="";
        api.textContent="";
        { // 상태 배지+메타 칩으로 분해(문장 나열 → 구조 — 2026-07-20 UI 개선)
          const bd=document.createElement("span"); bd.className="pfm "+(d.deepseek&&d.deepseek.hasKey?"okc":"z");
          bd.textContent=(d.deepseek&&d.deepseek.hasKey)?T("DeepSeek 키 등록됨","DeepSeek key registered"):T("DeepSeek 키 없음","No DeepSeek key");
          api.appendChild(bd);
          if(d.deepseek && d.deepseek.hasKey){
            const km=document.createElement("span"); km.className="pfm"; km.textContent=d.deepseek.masked; api.appendChild(km);
            const ds=((d.scoutMaps&&d.scoutMaps.items)||[]).find(x=>x&&x.arm==="deepseek"&&x.ts);
            const tm=document.createElement("span"); tm.className="pfm"+(ds?"":" z");
            tm.textContent=ds?T("⏱ 마지막 통신 ","⏱ last call ")+new Date(ds.ts).toLocaleString():T("이 프로젝트 실행 기록 없음","no runs in this project yet");
            api.appendChild(tm);
          } else {
            const hint2=document.createElement("span"); hint2.className="muted"; hint2.style.fontSize="10.5px";
            { const nr=(d.scoutArm&&d.scoutArm.ready===false)?T("(지금 준비 안 됨)"," (not ready now)"):""; // 실효 담당·준비 상태(4판 blocker: 키 없음=eff 가 실제 담당)
            const ea=d.scoutArm?armText(d.scoutArm.eff):scoutName("defaultText");
            hint2.textContent=T("정찰은 "+ea+"이 맡음"+nr+" — DeepSeek 은 키를 등록하면 담당으로 고를 수 있어요(⚙️ 고급설정)","recon by "+ea+nr+" — register a key to make DeepSeek selectable as a provider (⚙️ Advanced)"); }
            api.appendChild(hint2);
          }
        }
        // 비-git 폴더면 기준을 명시(아래 상태 요약과 일관): 통계만 불가, 지도는 무이력 모드로 가능.
        if(d.scope && d.scope.note==="no-git"){ const ng=document.createElement("span"); ng.className="pfm warn"; ng.style.whiteSpace="normal";
          ng.textContent=T("ⓘ 비-git 폴더 — '같이 바뀌던 파일' 힌트만 불가·지도는 최근 수정 기준","ⓘ non-git folder — only 'changed-together' hints unavailable · maps use recent edits");
          ng.title=T("이 폴더는 변경 기록(버전 관리)이 없어요. 통계 힌트만 제한되고 지도 생성은 정상 동작해요.","This folder has no version-control history. Only the stats hint is limited — map creation works normally.");
          api.appendChild(ng); }
        });
        safe(function(){ // 탐색 담당 선택(2026-07-20 사용자 요청) — .seg 세그먼트(기존 디자인 언어)로 시각화(UX 교훈 3: 말 대신 구조)
          const row=$("scoutArmRow"); if(!row) return;
          const av=d.scoutArm;
          if(!on||!av){ row.style.display="none"; return; }
          row.style.display=""; row.textContent="";
          const uiSlot = UI_EN ? "en" : "ko";
          const slotMismatch = !!(av.slot && av.slot !== uiSlot);
          const lb=document.createElement("span"); lb.className="muted"; lb.textContent=T("탐색 담당(영향지도)","Scout assignment (impact map)");
          row.appendChild(lb);
          const seg=document.createElement("span"); seg.className="seg";
          let curSel=av.raw; // 명시 선택의 로컬 추적(미지정=null — 낙관 전환 시 갱신)
          const note=document.createElement("div"); note.className="muted"; note.style.cssText="margin-top:3px;font-size:10.5px";
          const btns={};
          const setOn=function(arm){ for(const k in btns){ btns[k].classList.toggle("on", k===arm); } };
          const mk=function(arm,label,sub,dis){
            const b=document.createElement("button");
            const t1=document.createTextNode(label); const sm=document.createElement("small"); sm.textContent=sub;
            b.appendChild(t1); b.appendChild(sm);
            b.disabled=!!dis; if(dis) b.style.opacity=".55";
            b.addEventListener("click", function(){
              if(dis) return;
              if(scoutArmClick(curSel, arm)==="noop"){ note.textContent=T("이미 선택돼 있어요 ✓","Already selected ✓"); if(arm==="deepseek"||arm==="codex") note.appendChild(advBtn()); note.classList.remove("flash"); void note.offsetWidth; note.classList.add("flash"); return; } // 재클릭 안내가 바로가기를 지우지 않게 재부착(1차 blocker③)
              curSel=arm; setOn(arm);
              note.textContent=T("저장 중…","Saving…");
              vscode.postMessage({type:"setScoutArm", arm:arm, lang:uiSlot});
            });
            btns[arm]=b; seg.appendChild(b);
          };
          mk("self", scoutName("selfShort"), T("Claude · 무과금","Claude · free"), slotMismatch); // 이름은 정본(selfShort — 모드 기본이 codex 면 'Claude 정찰')
          mk("deepseek", "DeepSeek", av.hasKey?T("키 등록됨","key set"):T("키 필요","key required"), slotMismatch);
          mk("codex", "Codex", av.defaultArm==="codex" ? T("독립 세션 · 모드 기본","own session · mode default") : T("독립 세션","own session"), slotMismatch); // P6(2026-07-22): 구 '예정' 배지의 실체 — 실선택 가능 · 묶음 (다): C-C 모드 기본
          btns.codex.title=T("Codex가 탐색을 맡아요 — 검증 세션과 분리된 독립 실행 1회(쓰시는 Codex 계정 사용량 범위). 선택은 자동 지시의 1순위 러너에 반영돼요.","Codex handles scouting — one independent run, separate from the verification session (uses your existing Codex account). Your choice becomes the auto-directive's first-choice runner.");
          setOn(av.eff);
          row.appendChild(seg);
          // 고급설정 바로가기(2026-07-23 사용자 요청 ③): 딥시크·코덱스 선택 시 '옵션이 고급설정에 있다'는
          // 안내와 함께 한 번에 이동하는 버튼 — 경로 설명만 있고 이동 수단이 없던 공백 해소(탭 버튼 로컬 클릭).
          const advBtn=function(){ const b=document.createElement("button"); b.type="button"; b.className="secondary"; b.style.cssText="margin-left:8px;font-size:11px;padding:2px 8px"; b.textContent=T("⚙️ 고급설정 열기","⚙️ Open Advanced"); b.addEventListener("click", function(){ const t=document.querySelector('.tabbtn[data-tab=\"adv\"]'); if(t) t.click(); }); return b; };
          if(slotMismatch) note.textContent=T("언어 전환 반영 중 — 새 화면에서 다시 조작해 주세요","Language switch in progress — reopen controls on the refreshed screen");
          else if(av.raw==="deepseek"&&!av.hasKey){ note.textContent=T("선호=DeepSeek이나 키 미등록 — 키 등록 전까지 "+armText(av.eff)+"이 맡아요","Preference=DeepSeek but no key — "+armText(av.eff)+" runs until you register one"); note.appendChild(advBtn()); } // 강등 실효(=모드 기본)
          else if(av.raw==="deepseek"){ note.textContent=T("키·모델 옵션은 ⚙️ 고급설정에 있어요(전역)","Key & model options live in ⚙️ Advanced (global)"); note.appendChild(advBtn()); }
          else if(av.raw==="codex"){ note.textContent=T("모델·추론 강도 옵션은 ⚙️ 고급설정에 있어요(전역 — 모든 프로젝트 공통 · '기본'=쓰시는 codex 기본)","Model & reasoning options live in ⚙️ Advanced (global — all projects · 'Default' = your codex defaults)"); note.appendChild(advBtn()); } // P6b: codex 선택 시 고급설정 안내+원클릭 이동
          else if(av.raw===null) note.textContent=T("미지정(기본값) — 선택은 자동 지시의 1순위 러너에 반영돼요","Unset (default) — your choice becomes the auto-directive's first-choice runner");
          else note.textContent="";
          row.appendChild(note);
          if(av.ready===false){ // 묶음 (다): 정찰 담당 준비 안 됨(명령줄/키 없음) — 게이트·자동 지시는 실행을 요구하지 않는다
            const rn=document.createElement("div"); rn.className="integrity"; rn.style.cssText="margin-top:4px;font-size:10.5px";
            rn.textContent = av.reason==="no-key"
              ? T("정찰 담당 준비 안 됨 — DeepSeek 키가 없어요. 키를 등록하거나 다른 담당을 고르세요.","Scout not ready — no DeepSeek key. Register a key or pick another scout.")
              : T("정찰 담당 준비 안 됨 — "+(av.eff==="codex"?"codex":"claude")+" 명령줄을 찾을 수 없어요. 설치하거나 다른 담당을 고르세요(플랜 게이트·자동 지시는 실행을 요구하지 않아요).","Scout not ready — the "+(av.eff==="codex"?"codex":"claude")+" CLI was not found. Install it or pick another scout (the plan gate and auto-directive will not demand a run).");
            row.appendChild(rn);
          }
        });
        safe(function(){ // P7 — 의미 보강 담당(mapMode)+readiness(scoutArm과 별개 축 — 1-26 부기 통합 금지)
          const row=$("mapModeRow"); if(!row) return;
          const mm=d.mapMode; const rd=d.mapReadiness||null;
          if(!on||!mm){ row.style.display="none"; return; }
          row.style.display=""; row.replaceChildren();
          const lb=document.createElement("span"); lb.className="muted";
          lb.textContent=T("의미 보강 담당(Project MAP) — 영향지도 탐색 담당과 별개 · 자동 보강 실행 담당","Semantic-enrichment provider (Project MAP) — separate from the impact-map scout · runs automatic enrichment");
          row.appendChild(lb);
          const seg=document.createElement("span"); seg.className="seg"; seg.style.marginLeft="8px";
          const btns={}; let mmCur=mm.raw; // 재클릭 판정=명시 선택 기준(미지정≠명시 self — scoutArmClick 교훈 동형)
          const note=document.createElement("div"); note.className="muted"; note.style.marginTop="3px";
          const rdOf=function(p){ return (rd&&rd[p])?rd[p]:{ok:false,reason:"not-probed"}; };
          const reasonT=function(r){ if(!r) return ""; const m={"state-damaged":((d.bridgeStale&&d.bridgeStale.stale)?T("이 창의 판독기가 이전 판이라 준비 상태를 읽지 못해요 — 창을 다시 로드한 뒤 다시 확인","this window's reader is the previous version and cannot read the readiness state — reload the window and check again"):T("상태 파일을 읽지 못해요 — 손상 여부 확인·재점검 필요","state file could not be read — check for damage and re-check")),"not-probed":T("준비 점검 전","not checked yet"),"probe-ver-changed":T("점검 계약 개정 — 재점검 필요","check contract changed — re-check"),"probe-failed":T("점검 실패","check failed"),"config-missing":T("설정 없음","not configured"),"config-changed":T("설정 변경됨 — 재점검 필요","config changed — re-check"),"economy-not-ready":T("경제형 미준비","economy not ready"),"precision-not-ready":T("정밀형 미준비","precision not ready")}; return m[r.reason]||r.reason||""; };
          const setOn9=function(){ const cur9=(mmCur===null?"self":mmCur); for(const k in btns) btns[k].classList.toggle("on", k===cur9); };
          const mk=function(mode,label,sub,dis,title){ const b=document.createElement("button"); b.type="button"; b.appendChild(document.createTextNode(label)); const sm=document.createElement("small"); sm.textContent=sub; b.appendChild(sm); b.disabled=!!dis; if(dis) b.style.opacity=".55"; if(title) b.title=title;
            b.addEventListener("click", function(){ if(dis) return; if(mmCur===mode){ note.textContent=T("이미 선택돼 있어요 ✓","Already selected ✓"); return; }
              mmCur=mode; setOn9(); note.textContent=T("저장 중…","Saving…"); vscode.postMessage({type:"setMapMode", mode:mode, lang:(UI_EN?"en":"ko")}); });
            btns[mode]=b; seg.appendChild(b); };
          const rdChip=function(p){ const r=rdOf(p); return r.ok?T("준비됨","ready"):reasonT(r); };
          mk("self", T("기본","Default"), "Claude · "+rdChip("self"), false, T("기본 self 어댑터(무과금) — Project MAP 의미 보강용","Default self adapter (free) — for Project MAP semantic enrichment"));
          mk("economy", T("경제형","Economy"), "DeepSeek · "+rdChip("economy"), false, T("경제형=DeepSeek(키 등록=동의) — 준비 미성립이어도 선택은 저장돼요(조용한 전환 없음·상태 배지로 표시)","Economy=DeepSeek (key=consent) — selection persists even if not ready (no silent switching · shown as a badge)"));
          mk("precision", T("정밀형","Precision"), "Codex · "+rdChip("precision"), false, T("정밀형=Codex(계정 사용량) — 준비 미성립이어도 선택은 저장돼요","Precision=Codex (account usage) — selection persists even if not ready"));
          const autoRd=rd&&rd.auto; const autoOk=!!(autoRd&&autoRd.ok);
          // 사용자 실보고 2026-08-04: auto만 '미준비면 비활성'이라, 고르는 순간 점검되는 새 흐름에
          // 도달할 수 없었다(경제형·정밀형은 미준비여도 선택 가능). 셋을 같은 규칙으로 통일한다 —
          // 선택은 저장되고(조용한 전환 없음), 고르면 부족한 담당을 그 자리에서 점검한다.
          mk("auto", T("자동형","Auto"), autoOk?T("준비됨","ready"):reasonT(autoRd||{reason:"not-probed"}), false, autoOk?T("경제형+정밀형 조합(라우터가 배정·승격)","Economy+precision combo (router assigns/escalates)"):T("자동형=경제형+정밀형 조합 — 고르면 아직 준비 안 된 담당을 그 자리에서 점검해요(현재: ","Auto = economy+precision combo — choosing it checks whichever provider is not ready yet (now: ")+reasonT(autoRd||{reason:"not-probed"})+")");
          setOn9();
          row.appendChild(seg);
          const gb9=document.createElement("button"); gb9.type="button"; gb9.className="secondary"; gb9.style.cssText="margin-left:8px;font-size:11px;padding:2px 8px";
          gb9.textContent=T("📖 모드 자세히 보기 (새탭)","📖 Mode guide (new tab)");
          gb9.title=T("기본·경제형·정밀형·자동형의 담당, 사용량, 실패 시 동작을 상황 예시로 설명합니다. 열람만으로는 호출하지 않아요.","Explains provider, usage, and failure behavior for Default, Economy, Precision, and Auto with examples. Viewing makes no call.");
          gb9.addEventListener("click", function(){ vscode.postMessage({type:"openMapModeGuide"}); });
          row.appendChild(gb9);
          const pb=document.createElement("button"); pb.type="button"; pb.className="secondary"; pb.style.cssText="margin-left:8px;font-size:11px;padding:2px 8px";
          pb.textContent=T("🔎 다시 점검","🔎 Re-check");
          pb.title=T("담당을 고르면 그 담당은 자동으로 점검돼요. 이 버튼은 그 뒤 상태가 바뀌었을 때(프로그램 경로 변경·키 등록 등) 다시 확인하는 용도예요 — 고른 담당만 실제로 호출합니다(경제형=DeepSeek 소형 요청 최대 2회 과금·정밀형=Codex 계정 사용량 1회).","Choosing a provider checks it automatically. Use this to re-check after something changed (program path moved, key registered, …) — only the chosen provider is actually called (economy = up to 2 small billed DeepSeek requests · precision = 1 Codex run within account usage).");
          pb.addEventListener("click", function(){ pb.disabled=true; pb.textContent=T("점검 중…","Checking…"); vscode.postMessage({type:"runMapProbe"}); });
          row.appendChild(pb);
          // 묶음 3(D3) — 발췌 범위(담당에게 보내는 파일 수·파일당 글자): 검증 왕복 상한과 같은 문법(프리셋 버튼=자동 입력 · 직접 숫자 · 저장은 명시 버튼).
          // 값의 정본은 프로젝트별 계약(mapExcerpt) · 표시는 실효값+출처(이 슬롯/반대 언어 슬롯/기본값) · 구 설치본(d.mapExcerpt 없음)이면 줄을 그리지 않는다.
          safe(function(){
            const ex=d.mapExcerpt; if(!ex||!ex.eff) return;
            // 초안 보존(검증 1판 blocker ②): 저장값이 초안과 같아졌으면(저장 확인) 초안을 비우고, 슬롯이 바뀌었으면(다른 슬롯 데이터) 초안을 버린다 — 그 밖엔 갱신이 와도 입력이 유지된다.
            if(mxDraft && (mxDraft.slot!==ex.slot || mxDraft.ws!==ex.ws)) mxDraft=null; // 슬롯·프로젝트가 바뀌면(멀티루트 창의 대상 전환 포함) 다른 곳의 초안은 버린다(ab-1)
            if(mxDraft && ex.raw && String(ex.raw.files)===mxDraft.files && String(ex.raw.charsPerFile)===mxDraft.chars) mxDraft=null;
            const showF = mxDraft ? mxDraft.files : String(ex.eff.files), showC = mxDraft ? mxDraft.chars : String(ex.eff.charsPerFile);
            const xr=document.createElement("div"); xr.className="muted"; xr.style.cssText="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;align-items:center";
            const xl=document.createElement("span"); xl.textContent=T("발췌 범위 — 담당에게 보내는 파일 수와 파일당 글자","Excerpt scope — how many files and how many characters per file go to the provider"); xr.appendChild(xl);
            const fmtN=function(n){ return Number(n).toLocaleString("en-US"); };
            const mkNum=function(id,val,min,max,w){ const i=document.createElement("input"); i.type="number"; i.id=id; i.min=String(min); i.max=String(max); i.step="1"; i.value=String(val); i.style.width=w; i.title=T("범위 "+min+"~"+max,"range "+min+"–"+max); return i; };
            const fi=mkNum("mxFiles", showF, ex.bounds.filesMin, ex.bounds.filesMax, "58px");
            const ci=mkNum("mxChars", showC, ex.bounds.charsMin, ex.bounds.charsMax, "72px");
            const noteDraft=function(){ mxDraft={ files: String(fi.value||"").trim(), chars: String(ci.value||"").trim(), slot: ex.slot, ws: ex.ws }; }; // 편집·프리셋=초안(갱신에도 유지 · 표시한 프로젝트·슬롯에 결속)
            fi.addEventListener("input", noteDraft); ci.addEventListener("input", noteDraft);
            xr.appendChild(fi); xr.appendChild(document.createTextNode(T("파일 ·","files ·"))); xr.appendChild(ci); xr.appendChild(document.createTextNode(T("자/파일","chars/file")));
            const sv=document.createElement("button"); sv.type="button"; sv.className="secondary"; sv.style.cssText="font-size:11px;padding:2px 8px"; sv.textContent=T("저장","Save");
            sv.title=T("이 프로젝트의 표시 중인 언어 슬롯에 저장 — 다음 자동 보강 호출부터 적용돼요. 상한 밖 값은 저장되지 않아요(입력은 남아 있어요).","Saved to this project's displayed language slot — applies from the next auto-enrich call. Out-of-range values are not saved (your input stays).");
            // 저장 슬롯·프로젝트=표시 데이터의 것(검증 1판 blocker ①·확인 2판 blocker ab-1): 언어 전환 보류 중에도, 멀티루트 창의 대상 전환 뒤에도 보던 값을 그 프로젝트·그 슬롯에만 쓴다 · 초안은 저장이 확인될 때(정본=초안) 위에서 비워진다
            sv.addEventListener("click", function(){ noteDraft(); sv.disabled=true; sv.textContent=T("저장 중…","Saving…"); vscode.postMessage({type:"setMapExcerpt", files: fi.value, charsPerFile: ci.value, lang: ex.slot, ws: ex.ws}); });
            xr.appendChild(sv);
            const rs=document.createElement("button"); rs.type="button"; rs.className="secondary"; rs.style.cssText="font-size:11px;padding:2px 8px"; rs.textContent=T("권장 기본값으로","Recommended default");
            rs.title=T("권장 기본값(권장 프리셋)을 이 슬롯에 저장해요 — 반대 언어 슬롯에 다른 값이 있어도 이 슬롯은 권장값이 돼요.","Saves the recommended default (recommended preset) to this slot — it applies here even if the other language slot has a different value.");
            rs.addEventListener("click", function(){ mxDraft=null; rs.disabled=true; vscode.postMessage({type:"setMapExcerpt", reset:true, lang: ex.slot, ws: ex.ws}); });
            xr.appendChild(rs);
            row.appendChild(xr);
            const pr=document.createElement("div"); pr.className="muted"; pr.style.cssText="margin-top:3px;display:flex;gap:4px;flex-wrap:wrap;align-items:center";
            pr.appendChild(document.createTextNode(T("프리셋:","Presets:")));
            (ex.presets||[]).forEach(function(p9){ const b=document.createElement("button"); b.type="button"; b.style.cssText="font-size:11px;padding:1px 7px"; b.textContent=(UI_EN?p9.en:p9.ko)+" · "+p9.files+"/"+fmtN(p9.charsPerFile); b.title=UI_EN?p9.noteEn:p9.noteKo; if(ex.presetKey===p9.key) b.classList.add("on");
              b.addEventListener("click", function(){ fi.value=String(p9.files); ci.value=String(p9.charsPerFile); noteDraft(); }); pr.appendChild(b); });
            const src=ex.source==="own"?T("저장값(이 프로젝트)","saved (this project)"):ex.source==="other"?T("반대 언어 슬롯의 저장값","saved in the other language slot"):T("기본값 — 저장값 없음","default — nothing saved");
            const slotNote=(ex.slot===(UI_EN?"en":"ko"))?"":T(" · 저장 대상: "+ex.slot+" 슬롯(다른 창에서 언어가 바뀜)"," · saves to slot "+ex.slot+" (language changed in another window)");
            const draftNote=mxDraft?T(" · 미저장 입력 있음 — 저장을 눌러야 반영돼요"," · unsaved input — press Save to apply"):"";
            const nt=document.createElement("span"); nt.textContent=T("지금: ","Now: ")+ex.eff.files+T("파일 · ","files · ")+fmtN(ex.eff.charsPerFile)+T("자/파일 ("," chars/file (")+src+")"+slotNote+draftNote+T(" · 프리셋 클릭=자동 입력. 수치는 현황 카드의 인용 측정을 보고 조정하세요."," · preset click fills the fields. Tune the numbers by the citation line on the status card.");
            pr.appendChild(nt);
            row.appendChild(pr);
          });
          // P8 — 자동 보강 상태 줄(동의·장부 표시+동의/재시도 버튼. 정본=실행기 장부 — 표시 전용)
          const en9=d.enrich||null;
          const st9=document.createElement("div"); st9.className="muted"; st9.style.marginTop="4px";
          if(en9){
            const modeNow=(mmCur===null?"self":mmCur);
            const consented=modeNow==="self"?en9.selfAuto:(en9.paidMode===modeNow);
            const jp=en9.job&&en9.job.phase;
            let msg;
            let pl9=null; // 묶음 4(설계 §5-1): 보류 세 줄 — 자료에 새 칸이 있을 때만(없으면 종전 한 줄)
            const staleR9=!!(d.bridgeStale&&d.bridgeStale.stale); // 옛 판독기(창 미로드)면 어떤 장부든 '손상' 단정 금지 — 재로드 뒤 확정
            const staleMsg9=T("자동 보강: 이 창의 판독기가 이전 판이라 기록을 읽지 못해요 — 창을 다시 로드한 뒤 다시 확인해 주세요","Auto-enrich: this window's reader is the previous version and cannot read the records — reload the window and check again");
            if(en9.consentSt==="damaged") msg=staleR9?staleMsg9:T("자동 보강: 동의 기록을 읽지 못해요 — 손상 여부 확인이 필요해요","Auto-enrich: the consent record could not be read — check for damage");
            // 검증 1판 blocker f-90eaf417: '동의 세대 바뀜' 보류는 동의 자체가 쟁점이라 지금 동의가 없어도 '꺼짐'으로 덮지 않는다(사람 몫 판정의 게이트 우회와 같은 규칙 — R12) · 세 줄이 '동의를 다시'를 말한다
            else if(!consented && !(jp==="parked" && en9.job && en9.job.parkedReason==="consent-stale" && typeof en9.job.nextAuto==="string")) msg=T("자동 보강: 꺼짐(이 담당의 자동 실행 동의 없음)","Auto-enrich: off (no consent for this provider)");
            else if(jp==="damaged") msg=(d.bridgeStale&&d.bridgeStale.stale)
              ? T("자동 보강: 이 창의 판독기가 이전 판이라 작업 기록을 읽지 못해요 — 창을 다시 로드한 뒤 다시 확인해 주세요","Auto-enrich: this window's reader is the previous version and cannot read the job ledger — reload the window and check again")
              : T("자동 보강: 작업 기록을 읽지 못해요 — 손상 여부 확인이 필요해요(실행기는 자기 판독으로 계속 시도해요)","Auto-enrich: the job ledger could not be read — check for damage (the runner keeps trying with its own reader)"); // 실행기 spawn 은 damaged 로 막히지 않는다 — 옛 '정지' 문구는 사실이 아니었다(2026-09-19 실사고)
            else if(en9.deferredSt==="damaged") msg=staleR9?staleMsg9:T("자동 보강: 확인 대기 기록을 읽지 못해요 — 손상 여부 확인이 필요해요","Auto-enrich: the verification queue could not be read — check for damage");
            else if(jp==="parked"){ msg=T("자동 보강: 보류됨","Auto-enrich: parked"); pl9=enrichParkLines(en9.job, d.mapReadiness, modeNow);
              if(!pl9){ // 자료에 새 칸이 없을 때(방어) — 종전 한 줄 문구 그대로
              msg=T("자동 보강: 보류됨 — ","Auto-enrich: parked — ")+parkReasonText(en9.job.parkedReason, d.mapReadiness)
              +(en9.job.lastFailure?T(" · 마지막 시도: "," · last attempt: ")+failureText(en9.job.lastFailure)+failureAdvice(en9.job.lastFailure):"");
              // 순서 안내(실사고 2026-08-04): 준비 점검만으로는 이미 보류된 작업이 열리지 않는다 —
              // 선택한 담당이 미준비면 '점검 → 다시 시도' 순서를 그 자리에서 말해 준다.
              var curRd0 = (d.mapReadiness||{})[modeNow];
              if(modeNow!=="self" && curRd0 && curRd0.ok!==true) msg+=T(" · 지금은 선택한 담당이 미준비 상태예요 — 먼저 위의 🔎 준비 점검을 통과시킨 뒤 '다시 시도'를 눌러야 열립니다(점검만으로는 열리지 않아요)."," · the selected provider is currently not ready — first pass 🔎 Check readiness above, then press Retry (the check alone does not resume it).");
              }
            }
            else if(jp==="done") msg=T("자동 보강: 완료 — 적용 ","Auto-enrich: done — applied ")+String(en9.job.applied||0)+T("건 · 확인 대기 "," · awaiting verification ")+String(en9.awaitingVerification||0)+T("건 · 기각 "," · rejected ")+String(en9.job.rejected||0)+T("건 · 조사 대기 "," · investigation ")+String(en9.job.investigation||0)+T("건"," items");
            else if(jp==="open") msg=T("자동 보강: 진행 중","Auto-enrich: in progress");
            else msg=en9.queuePending?T("자동 보강: 대기 중(다음 관측 때 실행)","Auto-enrich: pending (runs on next observation)"):T("자동 보강: 대기 없음","Auto-enrich: nothing queued");
            let rec9=""; // 기록(호출 횟수·인용 측정·밀린 파일·버린 항목 등) — 보류 세 줄일 때는 그 아래 흐린 '기록' 줄로 뺀다(묶음 4 설계 §5-1)
            if(en9.job&&(en9.job.dropped||0)>0) rec9+=T(" · 답 중 결함 항목 "," · defective items dropped ")+String(en9.job.dropped)+T("건은 사유와 함께 버리고 나머지만 썼어요"," (the rest were used)");
            if((en9.previousRunAwaiting||0)>0) rec9+=T(" · 이전 실행 확인 대기 "," · previous-run awaiting ")+String(en9.previousRunAwaiting)+T("건"," items");
            if((en9.unattributedDeferred||0)>0) rec9+=T(" · 구형 기록 귀속 확인 필요 "," · legacy records need attribution ")+String(en9.unattributedDeferred)+T("건"," items");
            // 묶음 2(설계 §3-6): 칸이 모자라 아직 못 보낸 파일
            if(en9.carry&&(en9.carry.pending||0)>0){
              const ex9=(en9.carry.sample||[]).length?T("(예: ","(e.g. ")+en9.carry.sample.join(", ")+")":"";
              rec9+=T(" · 칸이 모자라 아직 못 보낸 파일 "," · files not sent yet for lack of room: ")+String(en9.carry.pending)+T("개","")+ex9
                +(en9.carry.waiting?T(" — 지도에 없는 설정·결과 파일만 남아, 코드 변경이 오면 함께 보냅니다"," — only settings/result files not on the map remain; they go out with the next code change"):T(" — 다음 정기 점검 때 이어서 보냅니다"," — they go out at the next periodic check"));
            }
            // 묶음 1(관찰 전용): 이번 작업의 호출 횟수·재시도 이력 + 마지막 답의 인용 측정(작업 장부 재료 · 요금·상한 표기 없음)
            if(en9.job&&en9.job.calls&&(jp==="parked"||jp==="done"||jp==="open")){
              if(en9.job.calls.line) rec9+=" · "+en9.job.calls.line;
              if(en9.job.calls.citation) rec9+=" · "+en9.job.calls.citation;
            }
            let todoLn9=null; // 보류 세 줄일 때 '다시 시도' 버튼이 붙을 줄(③ 지금 하실 일)
            if(pl9){
              const hd9=document.createElement("div"); hd9.textContent=msg; st9.appendChild(hd9);
              [[T("지금 상태","Now"),pl9.state],[T("다음 자동 계기","Next automatic trigger"),pl9.next],[T("지금 하실 일","What to do now"),pl9.todo]].forEach(function(r9){
                const ln=document.createElement("div"); ln.style.paddingLeft="10px";
                const lb=document.createElement("span"); lb.style.fontWeight="600"; lb.textContent=r9[0]+": "; ln.appendChild(lb);
                ln.appendChild(document.createTextNode(r9[1])); st9.appendChild(ln); todoLn9=ln;
              });
              if(rec9){ const rl=document.createElement("div"); rl.style.cssText="padding-left:10px;opacity:.75;font-size:11px"; rl.textContent=T("기록: ","Records: ")+rec9.replace(/^ · /,""); st9.appendChild(rl); }
            } else st9.textContent=msg+rec9;
            if(!consented&&modeNow==="self"&&en9.consentSt!=="damaged"){
              const cb=document.createElement("button"); cb.type="button"; cb.className="secondary"; cb.style.cssText="margin-left:8px;font-size:11px;padding:2px 8px";
              cb.textContent=T("자동 보강 켜기","Enable auto-enrich");
              cb.addEventListener("click", function(){ cb.disabled=true; vscode.postMessage({type:"grantEnrichSelf"}); });
              (todoLn9||st9).appendChild(cb); // 묶음 4: 세 줄일 때('동의 세대 바뀜')는 '지금 하실 일' 줄 옆

            }
            if(jp==="parked"||(en9.awaitingVerification||0)>0||(en9.previousRunAwaiting||0)>0){
              const rb=document.createElement("button"); rb.type="button"; rb.className=(pl9&&pl9.emphasize)?"":"secondary"; rb.style.cssText="margin-left:8px;font-size:11px;padding:2px 8px"; // 묶음 4: 늘 두되 권할 때만(마지막 실패 뒤 바뀜·호출 단계 실패) 기본 모양으로 강조
              rb.textContent=((en9.awaitingVerification||0)>0||(en9.previousRunAwaiting||0)>0)?T("확인 대기 다시 시도","Retry verification queue"):T("다시 시도","Retry");
              // 묶음 4(사용자 결정 D4-2 ㄱ): 사용자 재시도도 지난 답의 제외 이유(기계 분류)를 붙여 다시 묻는다 — 담당이 무엇을 다시 볼지 안내
              if(jp==="parked"&&en9.job&&en9.job.lastFailure&&["response","validation","conversion"].includes(String(en9.job.lastFailure.stage||""))) rb.title=T("지난 답에서 제외된 항목의 이유(기계 분류)를 붙여 다시 묻습니다 — 파일 내용이나 답의 문장은 다시 보내지 않아요.","Re-asks with the machine classification of what was dropped from the previous answer — no file contents or answer sentences are re-sent.");
              rb.addEventListener("click", function(){ rb.disabled=true; vscode.postMessage({type:"retryEnrich"}); });
              (todoLn9||st9).appendChild(rb);
            }
            row.appendChild(st9);
          }
          // [2026-10-18 사용자 결정 '공유+화면 표시'] 의미 보강 전용 모델 설정은 없다 — 지금 고른 방식이 실제로 쓰는 모델을 보여 준다.
          // Codex=고급설정 'Codex 정찰 모델·추론 강도'(scout-codex.json — 정찰과 공유) · DeepSeek=DeepSeek 설정의 모델 · Claude=모델 지정 없음(Claude Code 기본).
          safe(function(){
            const mdl=document.createElement("div"); mdl.className="muted"; mdl.id="mapModelLine"; mdl.style.marginTop="3px";
            const sc9=d.scoutCodex||{model:"",reasoning:""}; const dsM9=(d.deepseek&&d.deepseek.model)||"deepseek-v4-flash";
            const cx9=T("Codex "+(sc9.model||"codex 기본 모델")+" · 추론 강도 "+(sc9.reasoning||"codex 기본값")+" — ⚙️ 고급설정 'Codex 정찰 모델·추론 강도'를 정찰과 함께 씀","Codex "+(sc9.model||"codex default model")+" · effort "+(sc9.reasoning||"codex default")+" — shares ⚙️ Advanced 'Codex scout model · reasoning effort' with scouting");
            const ds9=T("DeepSeek "+dsM9+" — ⚙️ 고급설정의 DeepSeek 설정","DeepSeek "+dsM9+" — ⚙️ Advanced DeepSeek settings");
            const cl9=T("Claude Code 기본 모델 — 따로 지정하지 않음(안전상 거절이면 정해 둔 재시도 모델로 한 번)","Claude Code's default model — not set separately (one retry with the configured retry model on a safety refusal)");
            const m9=mm.mode;
            const adj9=T(" · 결과가 부딪치거나 판정이 필요하면 Codex "+(sc9.model||"codex 기본 모델")+" · "+(sc9.reasoning||"codex 기본값")+" 가 해소 판정"," · when results conflict or need a ruling, Codex "+(sc9.model||"codex default model")+" · "+(sc9.reasoning||"codex default")+" adjudicates"); // 1판 blocker f-2e2d7712
            mdl.textContent=T("쓰는 모델 — ","Model used — ")+(m9==="economy"?ds9+adj9:m9==="precision"?cx9:m9==="auto"?ds9+T(" · 정밀이 필요하면 "," · when precision is needed: ")+cx9:cl9+adj9);
            row.appendChild(mdl);
          });
          // degraded 배지: 선택한 담당의 readiness가 미성립이면 저장값은 유지한 채 사유만 표시(조용한 전환 금지 — 1-34)
          const cur=mm.mode; const curRd= cur==="auto" ? (autoRd||{ok:false,reason:"not-probed"}) : rdOf(cur);
          if(!curRd.ok && cur!=="self") note.textContent=T("⚠ 선택된 담당("+cur+")이 아직 준비되지 않았어요 — ","⚠ Selected provider ("+cur+") is not ready — ")+reasonT(curRd)+T(" (선택은 그대로 유지·자동 전환 없음)"," (selection kept · no silent switching)");
          else if(mm.raw===null) note.textContent=T("미지정(기본 self) — Project MAP 의미 보강을 누가 맡을지의 선택이에요","Unset (default self) — who performs Project MAP semantic enrichment");
          row.appendChild(note);
        });
      })();
      // P9 — 정책 충돌은 사용자 뜻이 필요한 마지막 경우만 카드로, 조사 항목은 정보만, 복구는 생성/교체 2단으로 표시.
      (function(){
        const ib=$("intentBox"); if(!ib) return;
        const iv=d.intent||null, dv=iv&&iv.dashboard, rv=iv&&iv.recovery;
        const conflicts=(dv&&dv.conflictCards)||[], infos=(dv&&dv.information)||[], policies=(dv&&dv.policies)||[];
        const attention=dv&&dv.attention;
        const show=on&&iv&&(conflicts.length||infos.length||policies.length||(rv&&rv.needed)||(attention&&(attention.parkedChoices||attention.parkedDelegations||attention.damaged)));
        if(!show){ ib.style.display="none"; ib.replaceChildren(); return; }
        ib.style.display=""; ib.replaceChildren();
        const head=document.createElement("div"); head.className="sbhead"; head.textContent=T("Project MAP 대기 선택·복구","Project MAP choices & recovery"); ib.appendChild(head);
        const intro=document.createElement("div"); intro.className="muted"; intro.style.cssText="font-size:11px;margin-bottom:7px";
        intro.textContent=T("대부분은 검증·정책에 따라 자동으로 끝납니다. 여기에는 서로 반대인 정책처럼 사람의 뜻이 꼭 필요한 경우와 복구 작업만 남습니다.","Most work finishes automatically from verification and policy. Only cases that require your meaning—such as opposing policies—and recovery actions appear here."); ib.appendChild(intro);
        // [할 일/끝난 일 분리 2026-08-20 사용자 실보고] '대기' 구획 안의 실적 숫자가 대기 항목처럼 읽힘 —
        // 버튼 있는 항목(선택 카드·복구·보관 주의)이 0이면 "하실 일 없음"을 먼저 명시.
        var actionable0=conflicts.length+((rv&&rv.needed)?1:0)+((attention&&(attention.parkedChoices||attention.parkedDelegations||attention.damaged))?1:0);
        if(!actionable0){ var idle0=document.createElement("div"); idle0.style.cssText="font-size:11.5px;margin-bottom:6px;color:var(--vscode-charts-green,#89d185)"; idle0.textContent=T("✓ 지금 여기서 하실 일은 없습니다 — 아래는 참고 정보예요.","✓ Nothing for you to do here right now — the rest is reference info."); ib.appendChild(idle0); }
        const send=function(msg,btn){ if(intentBusyWeb) return; intentBusyWeb=true; ib.querySelectorAll("button").forEach(function(b){b.disabled=true;}); if(btn)btn.textContent=T("처리 중…","Working…"); vscode.postMessage(Object.assign({type:"intentAct",repo:iv.repo},msg)); };
        // [실적 표시 2026-08-17 사용자 결정] 사문화된 정책 카운터(최초 수립 경로 미제공 — 자동화 설계로
        // 카드 폐기) 대신 결정 장부의 '실제 자동 처리 실적'을 보여준다. 정책 수치는 정책이 생기면만 병기.
        if(dv&&(dv.automation||dv.policySummary)){
          const au=dv.automation||null;
          const ps=document.createElement("div"); ps.className="hint";
          ps.textContent=au
            ?T("✓ 자동으로 끝난 일(참고 — 하실 일 아님): 자동 반영 ","✓ Already finished automatically (reference — nothing to do): auto-applied ")+au.auto+T("건 · 검증 판정 반영 "," · verifier-resolved ")+au.verifierResolved+T("건","")
            :T("현재 재사용 정책 ","Reusable policies: ")+dv.policySummary.activeLeafCount+T("개 · 충돌을 정리해 교체한 정책 "," · conflict-resolving replacements: ")+dv.policySummary.supersedingLeafCount;
          if(au&&dv.policySummary&&dv.policySummary.activeLeafCount>0){
            ps.textContent+=T(" · 재사용 정책 "," · policies: ")+dv.policySummary.activeLeafCount+T("개(교체 ","(replacements ")+dv.policySummary.supersedingLeafCount+")";
          }
          ps.title=T("대기 변경은 검증 근거로 자동 처리됩니다(자동화 설계·2026-07-24 결정). '재사용 정책'은 서로 반대인 정책을 사람이 정리할 때만 생기는 기록이라 정책이 생기면 여기에 함께 표시됩니다.","Pending changes are auto-resolved from verification evidence (automation decision, 2026-07-24). Reusable policies are created only when a person resolves opposing policies; counts appear here once any exist.");
          ib.appendChild(ps);
        }
        conflicts.forEach(function(card){
          const row=document.createElement("div"); row.className="card"; row.style.cssText="margin:8px 0;padding:10px;border-left:3px solid var(--vscode-charts-orange)";
          const title=document.createElement("b"); title.textContent=T("서로 반대인 정책 ","Opposing policies · ")+card.affectedPending.length+T("개 대기 변경에 영향"," pending change(s) affected"); row.appendChild(title);
          const target=document.createElement("div"); target.className="muted"; target.style.marginTop="4px"; target.textContent=T("영향 대상: ","Targets: ")+card.affectedPending.map(function(x){return (x.targetLabels||[]).join(", ")||x.operation;}).join(" · "); row.appendChild(target);
          card.policies.forEach(function(p){ const line=document.createElement("div"); line.style.cssText="font-size:11px;margin-top:4px"; const disp=p.chosenMeaning&&p.chosenMeaning.disposition; line.textContent=(disp==="apply"?T("적용 기준 · ","apply · "):T("거부 기준 · ","decline · "))+String(p.predicateDescription||p.policyId)+" ("+String(p.scope)+")"; row.appendChild(line); });
          const changed=document.createElement("div"); changed.className="muted"; changed.style.cssText="font-size:10.5px;margin-top:6px"; changed.textContent=T("선택하면: 새 공유 정책으로 충돌을 정리하고 맞는 대기 변경을 자동 확인합니다. 기존 정책·이력은 삭제하지 않습니다.","Choosing: creates one shared resolving policy and checks matching pending changes automatically. Existing policies/history are not deleted."); row.appendChild(changed);
          const ba=document.createElement("button"); ba.textContent=T("앞으로 적용","Apply going forward"); ba.style.marginTop="7px"; ba.onclick=function(){send({act:"conflict-apply",mapId:card.mapId,cardId:card.cardId,conflictKey:card.conflictKey},ba);}; row.appendChild(ba);
          const bd=document.createElement("button"); bd.className="secondary"; bd.style.cssText="margin:7px 0 0 5px"; bd.textContent=T("앞으로 거부","Decline going forward"); bd.onclick=function(){send({act:"conflict-decline",mapId:card.mapId,cardId:card.cardId,conflictKey:card.conflictKey},bd);}; row.appendChild(bd);
          ib.appendChild(row);
        });
        // [유계 표시 2026-08-17 사용자 결정] ①payload 힌트 표시(서로 다른 제안이 같은 줄로 보이던 문제 해소)
        // ②의미 지문(fp — 실행 세대 필드 제외)이 같은 재제안만 최신 1건+반복 횟수로 묶기 ③최근 5묶음 외
        // '더 보기' 접기 — 기록은 무손실(표시만 유계). rationale은 툴팁으로 강등(반복 보일러플레이트).
        (function(){
          if(!infos.length) return;
          var groups=[], byFp={};
          infos.forEach(function(info){ var k=String(info.fp||info.patchId); var g=byFp[k]; if(!g){ g={latest:info,count:0}; byFp[k]=g; groups.push(g); } g.count++; if(String(info.classifiedAt||"")>String(g.latest.classifiedAt||"")) g.latest=info; });
          groups.sort(function(a,b){ return String(b.latest.classifiedAt||"").localeCompare(String(a.latest.classifiedAt||"")); });
          var VIS=5;
          var renderInfo=function(g,host){ var info=g.latest; var row=document.createElement("div"); row.className="hint"; row.style.marginTop="7px";
            row.textContent=T("조사 필요(선택 버튼 없음): ","Needs investigation (no action button): ")+String(info.operation)+" · "+((info.targetLabels||[]).join(", ")||String(info.patchId).slice(0,8))+(info.hint?" — "+String(info.hint):"")+(g.count>1?T(" · 같은 제안 반복 ×"," · repeated ×")+g.count:"");
            if(info.rationale) row.title=String(info.rationale);
            host.appendChild(row); };
          groups.slice(0,VIS).forEach(function(g){ renderInfo(g,ib); });
          if(groups.length>VIS){
            var det=keyedDetails("intentInfoMore", T("이전 조사 항목 "+(groups.length-VIS)+"건 더 보기","Show "+(groups.length-VIS)+" older investigation items"));
            det.style.marginTop="7px";
            groups.slice(VIS).forEach(function(g){ renderInfo(g,det); });
            ib.appendChild(det);
          }
        })();
        if(attention&&(attention.parkedChoices||attention.parkedDelegations||attention.damaged)){
          const at=document.createElement("div"); at.className="integrity"; at.style.marginTop="7px"; at.textContent=attention.damaged?T("선택/위임 기록을 읽을 수 없어 자동 마무리가 정지했습니다. 기록 파일을 수동 확인해 주세요.","Choice/delegation records are unreadable; automatic completion stopped. Inspect the record files manually."):T("자동 마무리 보류: 정책 선택 ","Parked automatic completion: choices ")+attention.parkedChoices+T("건 · 위임 "," · delegations ")+attention.parkedDelegations+T("건 — 같은 작업을 반복하지 않고 사람 확인을 기다립니다."," — no repeated retries; awaiting human review."); ib.appendChild(at);
          if(!attention.damaged){
            (attention.parkedChoiceItems||[]).forEach(function(x){ const b=document.createElement("button"); b.className="secondary"; b.style.cssText="margin:6px 5px 0 0;font-size:11px;padding:2px 8px"; b.textContent=T("보류 선택 다시 시도","Retry parked choice"); b.title=String(x.parkedReason||""); b.onclick=function(){send({act:"conflict-retry",mapId:dv.mapId,cardId:x.cardId},b);}; ib.appendChild(b); });
            (attention.parkedDelegationItems||[]).forEach(function(x){ const b=document.createElement("button"); b.className="secondary"; b.style.cssText="margin:6px 5px 0 0;font-size:11px;padding:2px 8px"; b.textContent=T("보류 위임 다시 시도","Retry parked delegation"); b.title=String(x.parkedReason||""); b.onclick=function(){send({act:"delegation-retry",mapId:dv.mapId,oldPatchId:x.oldPatchId},b);}; ib.appendChild(b); });
          }
        }
        if(rv&&rv.needed){
          const rec=document.createElement("div"); rec.className="card"; rec.style.cssText="margin:8px 0 0;padding:10px;border-left:3px solid var(--vscode-charts-red)";
          const rh=document.createElement("b"); rh.textContent=rv.kind==="topology-corruption"?T("구조 지도 복구","Recover structure map"):T("남은 MAP 잠금","Leftover MAP lock"); rec.appendChild(rh);
          if(rv.kind==="topology-corruption"){
            const why=document.createElement("div"); why.className="muted"; why.style.marginTop="4px"; why.textContent=T("현재 topology.json을 정상적으로 읽을 수 없습니다. 복구본 생성은 원본을 바꾸지 않고, 교체는 별도 확인 뒤에만 진행됩니다.","topology.json cannot be read as a valid map. Creating a recovery copy does not alter the original; replacement requires a separate confirmation."); rec.appendChild(why);
            const cands=rv.candidates||[];
            if(!cands.length){ const no=document.createElement("div"); no.className="integrity"; no.style.marginTop="6px"; no.textContent=T("decision·스냅샷·최근 git 이력에서 복구할 지도 세대를 찾지 못했습니다. 새 지도 만들기(bootstrap)가 필요합니다.","No recoverable map generation was found in decisions, snapshots, or recent git history. Bootstrap a new map."); rec.appendChild(no); }
            cands.forEach(function(c){ const line=document.createElement("div"); line.style.cssText="margin-top:7px;font-size:11px"; line.appendChild(document.createTextNode(String(c.mapId).slice(0,8)+"… · "+(c.sources||[]).join(", "))); const b=document.createElement("button"); b.className="secondary"; b.style.cssText="margin-left:7px;font-size:11px;padding:2px 8px"; b.textContent=T("복구본 만들기","Create recovery copy"); b.onclick=function(){send({act:"recovery-prepare",mapId:c.mapId},b);}; line.appendChild(b); rec.appendChild(line); });
            const prepared=rv.prepared||null;
            if(prepared){ const line=document.createElement("div"); line.className="hint"; line.style.marginTop="8px"; line.appendChild(document.createTextNode(T("검증된 복구본과 확인 계획이 준비됨 — 손상 원본은 아직 그대로입니다.","Validated recovery copy and confirmation plan ready — damaged original is still unchanged."))); const b=document.createElement("button"); b.style.cssText="margin-left:7px"; b.textContent=T("복구본으로 교체","Replace with recovery copy"); b.onclick=function(){send({act:"recovery-confirm",mapId:prepared.mapId,hash:prepared.hash,planId:prepared.planId,nonce:prepared.nonce},b);}; line.appendChild(b); rec.appendChild(line); }
          } else {
            const ls=document.createElement("div"); ls.className="muted"; ls.style.marginTop="4px"; ls.textContent=rv.lock.state==="dead"?T("종료된 작업이 남긴 잠금입니다. 사망한 작업임을 다시 확인한 뒤에만 회수합니다.","This lock was left by a dead process and is recovered only after rechecking that fact."):T("잠금 상태: ","Lock state: ")+String(rv.lock.state)+T(" — 살아 있거나 판독 불가한 잠금은 자동 삭제하지 않습니다."," — live or unreadable locks are never auto-deleted."); rec.appendChild(ls);
          }
          const lock=rv.lock;
          if(lock&&lock.state==="dead"){ const b=document.createElement("button"); b.className="secondary"; b.style.marginTop="7px"; b.textContent=T("종료된 작업의 잠금 회수","Recover dead-process lock"); b.onclick=function(){send({act:"recovery-lock",mapId:rv.mapId},b);}; rec.appendChild(b); }
          ib.appendChild(rec);
        }
      })();
      if(!on){ box.style.display="none"; return; }
      box.style.display="";
      while(box.firstChild) box.removeChild(box.firstChild);
      const add=(txt,cls)=>{const el=document.createElement("div"); el.className=cls||"sbrow"; el.textContent=txt; box.appendChild(el); return el;};
      // ── 정찰 한눈 도해(항상 노출 — 2026-07-08 사용자 지적: 좋은 시각물이 접혀 있고 텍스트 벽이 첫 화면을 점령) ──
      // 위쪽 검증 파이프라인 도해와 같은 시각 문법: 색 박스+화살표. 텍스트 상세는 전부 아래 접힘으로 강등.
      safe(function(){
        const sm=d.scoutMaps, ml=d.mapLedger, c=ml&&ml.counts;
        const flow=document.createElement("div"); flow.className="rflow";
        const node=(color,icon,name,badge,line,tip)=>{const n=document.createElement("div"); n.className="rnode"; n.style.borderColor=color; if(tip){n.title=tip; n.style.cursor="help";}
          const t1=document.createElement("b"); t1.textContent=icon+" "+name; t1.style.color=color;
          const b=document.createElement("span"); b.className="rbdg"; b.textContent=badge; b.style.borderColor=color; b.style.color=color;
          const t2=document.createElement("div"); t2.className="rmini"; t2.textContent=line;
          n.appendChild(t1); n.appendChild(b); n.appendChild(t2); flow.appendChild(n); return n;};
        const arw=(label)=>{const a=document.createElement("div"); a.className="rarw"; a.textContent=label+" →"; flow.appendChild(a);};
        node("#3ca89a","⚙",T("변경 감지","Sensing"),T("자동 · AI 없음","auto · no AI"),T("고치는 파일을 지켜봄","watches what you edit"));
        arw(T("파일이 바뀌면","files change"));
        node("#9a6cdc","⚡",T("영향지도","Impact map"),T("AI 1회","1 AI call"),(sm&&sm.count?T("지도 "+sm.count+"장","maps: "+sm.count):T("어디까지 번질지 보고서","'how far it reaches' report")));
        arw(T("검증을 지나며","through verify"));
        node("#3ca89a","⚙",T("관찰 일지","Journal"),T("자동 누적","auto-accrues"),(c&&(c.trusted+c.reference+c.disputed)>0?T("신뢰 "+c.trusted+"·미검증 "+c.reference+"·틀림 "+c.disputed,"✔"+c.trusted+"·?"+c.reference+"·✖"+c.disputed):T("맞은 예측이 지식으로","right predictions become knowledge")));
        arw(T("원할 때만","when you want"));
        node("#d9a441","👤",T("확정 교범","Manual"),T("선택","optional"),(ml&&ml.mapExists?T("도장 "+(ml.mapApproved||0)+"건","stamped: "+(ml.mapApproved||0)):T("도장 찍은 것만 문서로","stamped items → repo doc")),T("확실해진 지식에 도장을 찍어 저장소 문서로 박제 — 팀·다른 PC와 공유되고, 다음 정찰이 확정 사실로 참고. 자동 주입 아님(누른 항목만 1회). 상세는 아래 관찰 일지 카드의 📕 설명","Stamp settled knowledge into a repo doc — shared with teammates/other PCs and treated as fact by future recon. Not auto-injection (only what you click, once). See 📕 in the journal card"));
        box.appendChild(flow);
        // 수명주기 한 줄 — 지식이 언제 신설/승격/교체/폐기되는지(커뮤니티 질문 1: '언제 뭘 반영하나')
        const life=document.createElement("div"); life.className="rlife";
        [["✚",T("신설","new"),T("정찰이 발견하면","scout finds it")],["✔",T("승격","promote"),T("검증이 맞다고 확인하면","verify confirms it")],["↷",T("교체","replace"),T("새 발견이 옛것을 대신하면","newer finding supersedes")],["✖",T("폐기","retire"),T("틀렸다고 판명/차단하면","disputed or banned")]].forEach(function(p){
          const ch=document.createElement("span"); ch.className="rlchip"; ch.textContent=p[0]+" "+p[1];
          ch.title=p[2]; ch.setAttribute("aria-label", p[1]+": "+p[2]); life.appendChild(ch); // title은 hover 한정 — aria-label 병기(접근성 보완)
        });
        const lt=document.createElement("span"); lt.className="muted"; lt.style.fontSize="10.5px";
        lt.textContent=T("— 전부 자동 · 사람 개입(고정/차단/도장)은 선택","— all automatic · human touch (pin/ban/stamp) optional");
        life.appendChild(lt); box.appendChild(life);
        // API 한눈 비교(커뮤니티 질문 2: 'DeepSeek 없인 못 쓰나?') — 두 박스, 답이 첫 줄에.
        const api=document.createElement("div"); api.className="rapi";
        const apiBox=(color,head,lines)=>{const bx=document.createElement("div"); bx.className="rapibox"; bx.style.borderColor=color;
          const h=document.createElement("b"); h.textContent=head; h.style.color=color; bx.appendChild(h);
          lines.forEach(function(s){const dv=document.createElement("div"); dv.className="rmini"; dv.textContent=s; bx.appendChild(dv);});
          api.appendChild(bx); return bx;};
        apiBox("#3ca89a",
          !noKeyReady9(d.scoutArm) ? T("지금 이대로(키 없음) = 정찰 담당 준비 뒤 기본 흐름 동작","As-is (no key) = the default flow works once the scout is ready") : T("지금 이대로(키 없음) = 기본 흐름 전부 동작","As-is (no key) = the entire default flow works"), // 키 없을 때 실행될 담당의 준비 상태 기준(5판 blocker)
          [T("정찰 AI = "+armText(noKeyArm9(d.scoutArm))+(noKeyReady9(d.scoutArm)?"":"(지금 준비 안 됨)"),"scout AI = "+armText(noKeyArm9(d.scoutArm))+(noKeyReady9(d.scoutArm)?"":" (not ready now)")), // 키 없을 때 실제 실행될 담당+그 담당의 준비 상태(4·5판 blocker)
           T("지도·일지·교범·자동 승격 전부 이 상태로 됩니다","maps, journal, manual, auto-promotion — all included")]);
        apiBox("#9a6cdc",
          T("DeepSeek 키를 넣으면(선택) = DeepSeek 을 담당으로 고를 수 있음","Add a DeepSeek key (optional) = DeepSeek becomes selectable"),
          [T("탐색 담당·의미 보강 담당을 DeepSeek 에 맡겨 "+armName(noKeyArm9(d.scoutArm))+" 사용량 절약(키 과금)","hand the scout or enrichment to DeepSeek · saves "+armName(noKeyArm9(d.scoutArm))+" usage (billed to the key)"),
           d.deepseek&&d.deepseek.hasKey?T("현재: 등록됨 — 담당으로 고를 수 있어요","now: registered — selectable as a provider"):T("실측(2026-07)에선 "+armName("self")+"이 더 정확했어요 — 필수 아님","in our 2026-07 test the "+armName("self")+" was more accurate — not required")]);
        box.appendChild(api);
      });
      // (2026-07-09 사용자 지시) '정찰 흐름 펼쳐보기' 접힘 그룹 폐기 — 위 한눈 도해와 내용 중복.
      // 살릴 것만 밖으로: ①환경 안내 1줄(옛 '성격 프로필'을 사람 말로 재작성) ②LLM 필수성 정직 고지(짧게)
      // ③'정찰 구조 자세히 보기' 버튼을 주 버튼으로 승격(경고 모달이 이 버튼을 참조 — 눈에 띄어야 함).
      safe(function(){
        const sc=d.scope;
        // 환경 안내 — "이 폴더에서 정찰이 얼마나 힘을 쓰나"를 한 문장으로(전문용어·괄호 겹침 제거)
        let envLine;
        if(sc && sc.note==="no-git") envLine=T("🏠 이 폴더는 과거 변경 기록이 없어요 — '예전에 같이 바뀌던 파일' 힌트는 못 쓰지만, 지도와 일지는 최근 수정 기준으로 잘 돌아가요.","🏠 This folder has no change history — 'changed-together' hints are unavailable, but maps & the journal work fine from recent edits.");
        else if(sc && typeof sc.logCount==="number" && sc.logCount>=100) envLine=T("🏠 이 폴더는 변경 기록이 풍부해요 — 정찰이 제 성능을 낼 수 있는 환경입니다.","🏠 This folder has a rich change history — recon can perform at full strength here.");
        else envLine=T("🏠 이 폴더는 기록이 아직 얕아요 — 과거 힌트는 조용할 수 있고, 지도부터 가치가 나옵니다.","🏠 This folder's history is still shallow — past hints may stay quiet; maps deliver value first.");
        if(d.hasTestsDir===false) envLine += T(" (tests 폴더가 안 보여서 지도의 '확인할 테스트' 칸은 비어 나올 수 있어요.)"," (No tests/ folder found, so the map's 'tests to check' section may come back empty.)");
        const env=add(envLine,"muted"); env.style.margin="0 0 6px";
        // LLM 필수성 — 한 줄로 압축(정직 고지 유지)
        add(T("⚡ 실질 효과는 '정찰 실행'에서 나와요 — 한 번도 안 돌리면 지도·일지·교범은 비어 있습니다.","⚡ Real value comes from recon actually running — if it never runs, maps/journal/manual stay empty."),"muted");
        // 자세히 보기 — 주 버튼 승격(경고 모달·API 박스가 이 버튼을 참조)
        const gb=document.createElement("button"); gb.style.cssText="margin:8px 0 10px;font-weight:700;padding:7px 16px";
        gb.textContent=T("📖 정찰 구조 자세히 보기 (새탭)","📖 Recon structure in detail (new tab)");
        gb.addEventListener("click", function(){ vscode.postMessage({type:"openReconGuide"}); });
        box.appendChild(gb);
      });
      (function(){ const h=add(T("변경 감지 ⚙ 자동·AI 호출 없음 — 지금 고치는 파일 + 예전에 같이 바뀌곤 했던 파일 힌트","Change sensing ⚙ auto · no AI calls — files you're editing + hints that used to change with them"),"sbhead"); h.style.cssText="border-left:3px solid #3ca89a;padding-left:8px"; })();
      // 탐색 상태 요약 1줄(사용자 지적: 침묵을 상태로 번역) — 지금 무엇이 돌고/안 돌고 있고, 다음 행동이 뭔지.
      (function(){
        const sc=d.scope; let line;
        if(d.scoutLive) line=T("지금: 지도 생성 중… ("+armName(d.scoutLive.arm)+" — 끝나면 아래 게시판에 도착)","Now: generating a map… ("+armName(d.scoutLive.arm)+" — lands on the board below when done)");
        else if(!sc) line=T("지금: 계산 대기 — 3트랙 저장 직후 자동 시작돼요.","Now: pending — starts right after saving 3-track.");
        else if(sc.note==="no-git") line=T("지금: 이 폴더엔 변경 기록(버전 관리)이 없어요 — '같이 바뀌던 파일' 힌트는 계산 불가 · 지도는 최근 수정 파일 기준으로 직접/자동 지시 실행 시 생성돼요.","Now: this folder has no change history (version control) — 'changed-together' hints can't be computed · maps are generated from recent edits on direct/auto-directive runs.");
        else if(sc.note==="error") line=T("지금: 변경 기록을 읽지 못했어요 — 잠시 후 자동 재시도돼요.","Now: couldn't read the change history — retries shortly.");
        else if(sc.note==="no-changes") line=T("지금: 대기 — 작업트리에 변경이 없어요. 파일이 바뀌면 변경 감지가 자동으로 후보를 찾고, 지도는 직접/자동 지시 실행으로 만들어져요.","Now: idle — no working-tree changes. Change sensing finds candidates automatically once files change; maps are made on direct/auto-directive runs.");
        else {
          // 상태 칩+수치 칩으로 분해(5정보 한 문장 나열 → 훑어 읽기 — 2026-07-20 UI 개선)
          const when = sc.checkedAt ? new Date(sc.checkedAt).toLocaleTimeString() : "?";
          const cand = (sc.suggestion && sc.suggestion.candidates) ? sc.suggestion.candidates.length : 0;
          const el9=document.createElement("div");
          const st9=document.createElement("span"); st9.className="pfm okc"; st9.textContent=T("● 변경 감지 동작 중","● change sensing active"); el9.appendChild(st9);
          const c9=function(lbl,val,z){ const c=document.createElement("span"); c.className="pfm"+(z?" z":""); const b=document.createElement("b"); b.textContent=String(val); c.appendChild(document.createTextNode(lbl+" ")); c.appendChild(b); el9.appendChild(c); };
          c9(T("마지막 확인","last check"), when, false);
          c9(T("검토한 과거 변경","past changes reviewed"), sc.logCount, !sc.logCount);
          c9(T("후보","candidates"), cand, !cand);
          const nx9=document.createElement("span"); nx9.className="muted"; nx9.style.fontSize="10.5px";
          nx9.textContent=T("지도는 직접/자동 지시 실행 대기","maps await a direct/auto-directive run");
          el9.appendChild(nx9);
          box.appendChild(el9);
          return;
        }
        const el=add(line,"muted"); el.style.fontWeight="600";
      })();
      // 상세(후보 목록·키 안내·한계 고지)는 접힘으로 — 첫 화면은 위 도해+상태 1줄(2026-07-08 시안성 개편)
      safe(function(){
        const det=keyedDetails("senseDetail", T("자세히 — 후보 목록·키 안내·한계","Details — candidates · key note · limits"));
        const addD=(txt,cls)=>{const el=document.createElement("div"); el.className=cls||"sbrow"; el.textContent=txt; det.appendChild(el); return el;};
        if(d.deepseek && !d.deepseek.hasKey){
          addD(T("ⓘ 키 없이도 변경 감지 + 지도 생성까지 가능해요(지도는 "+armText(noKeyArm9(d.scoutArm))+"이 맡음"+(noKeyReady9(d.scoutArm)?"":" · 지금 준비 안 됨")+") — DeepSeek API 키는 탐색 담당·의미 보강 담당에서 DeepSeek 을 고를 수 있게 할 뿐이에요(⚙️ 고급설정 탭).","ⓘ Without any key you get change sensing plus map generation (maps by "+armText(noKeyArm9(d.scoutArm))+(noKeyReady9(d.scoutArm)?"":" · not ready now")+") — a DeepSeek API key only makes DeepSeek selectable as the scout or enrichment provider (⚙️ Advanced tab)."),"muted"); // 키 없을 때 실행될 담당+준비 상태(4·5판 blocker)
        }
        const sc=d.scope;
        if(!sc){ addD(T("계산 대기 — 3트랙 저장 후 자동 갱신됩니다.","Pending — refreshes automatically after saving 3-track."),"muted"); }
        else if(sc.note==="no-git"){ addD(T("이 폴더엔 변경 기록(버전 관리·git)이 없어서 '예전에 같이 바뀌던 파일' 힌트를 만들 수 없어요.","This folder has no change history (version control / git), so 'changed together before' hints can't be built."),"muted"); }
        else if(sc.note==="no-changes"){ addD(T("지금 작업트리에 변경이 없어요 — 파일을 바꾸면 여기에 후보가 떠요.","No working-tree changes yet — candidates appear once files change."),"muted"); }
        else if(sc.note==="error"||!sc.suggestion){ addD(T("변경 기록을 읽지 못했어요 — 잠시 후 다시 시도돼요.","Couldn't read the change history — will retry shortly."),"muted"); }
        else {
          addD(T("지금 고치는 중: ","Editing now: ")+sc.seeds.join(", "),"muted");
          const s=sc.suggestion;
          if(s.sparse){
            addD(T("데이터 없음 — 이 파일들은 과거에 바뀐 기록이 아직 적어서("+s.seedObservations+"회 < 3) 추측 대신 조용히 있어요. 새로 만든 영역이면 정상이에요.","No data — these files have too few past-change records ("+s.seedObservations+"× < 3), so we stay quiet instead of guessing. Normal for new areas."));
          } else if(!s.candidates.length){
            addD(T("문턱(함께 변경 3회)을 넘는 후보가 없어요.","No candidates above the threshold (co-changed 3×)."));
          } else {
            s.candidates.forEach(c=>{ addD("• "+c.file+"  ("+T("예전에 같이 바뀜 ","changed together before ")+c.n+T("회","×")+")"); });
          }
        }
        addD(T("⚠ 이 장부가 못 보는 것: 처음 생기는 결합·실행해봐야 아는 동작·의미적 연쇄 — 후보가 없다고 영향이 없는 게 아니에요. (이 힌트 자체는 관찰 전용: 막지 않음 — 막는 건 플랜 게이트뿐[영향지도 칸 참조] · 전부 로컬 git, 외부 전송 없음)","⚠ What this ledger cannot see: first-time couplings, behaviors only running reveals, semantic chains — no candidates ≠ no impact. (These hints are advisory: they block nothing — only the plan gate blocks [see the impact-map section] · all local git, nothing sent anywhere)"),"muted");
        box.appendChild(det);
      });
    });
    // ⑤-2 영향지도 게시판(3트랙 LLM 탐색 결과) — 러너가 보관한 지도를 읽기 전용으로 게시(사용자 결정 2026-07-06:
    // AI 역할의 시각적 확인). 확장은 지도를 생성·전송하지 않는다 — 빈 게시판엔 생성 명령을 정직하게 안내.
    safe(function(){
      const box=$("scoutBox"); if(!box || box.style.display==="none") return; // 3트랙 카드가 보일 때만 이어붙임
      const sec=document.createElement("div"); sec.className="rsec"; sec.style.borderLeft="3px solid #9a6cdc"; box.appendChild(sec); // 섹션 카드(디자인 분리 — 2026-07-09 지적 4)
      const add=(txt,cls)=>{const el=document.createElement("div"); el.className=cls||"sbrow"; el.textContent=txt; sec.appendChild(el); return el;};
      (function(){ const h=add(T("영향지도(정찰 보고) ⚡ AI 호출 — 정찰 AI가 보낸 최근 지도","Impact maps (recon reports) ⚡ AI call — recent maps from the scout AI"),"sbhead"); })();
      safe(function(){
        const det=keyedDetails("mapInfo", T("ⓘ 영향지도가 뭐예요?","ⓘ What is an impact map?"));
        const p=document.createElement("div"); p.className="muted";
        p.textContent=T("ⓘ 영향지도 = 지금 바꾸는 것이 어디까지 영향을 주는지 탐색 AI가 정리한 확인 목록(직접·간접 영향 후보, 확인할 테스트, 범위 밖으로 봐도 되는 것). 생성되면 이 게시판에 도착해요.","ⓘ Impact map = a checklist from the scout AI of how far your current change reaches (direct/indirect impact candidates, tests to check, safely out-of-scope). New maps land on this board.");
        det.appendChild(p); sec.appendChild(det);
      });
      // 플랜 게이트 상태 — informed consent(기본 승격 2026-07-09): 지도 없음/낡음이면 플랜 확정 전에 훅이 먼저 지도를
      // 요청한다는 사실을 '지도 게시판'에서 상시 고지. 지도가 0장이어도 보여야 하므로 아래 조기 return보다 앞.
      safe(function(){
        const g=d.scoutGate; if(!g) return;
        const gl=document.createElement("div"); gl.className="muted"; gl.style.margin="2px 0 6px";
        gl.textContent = g.eff==="plan"
          ? (g.raw==="plan"
            ? T("🚧 플랜 게이트: 켜짐(직접 설정) — 지도가 없거나 낡으면 플랜 확정 전에 먼저 지도를 요청해요(세션당 2회까지·이후 통과) · 끄기: " + BC9("scope-gate.js") + " <이 폴더> off","🚧 Plan gate: on (set by you) — if the map is missing/stale, a map is requested before plan confirmation (up to 2×/session, then passes) · turn off: " + BC9("scope-gate.js") + " <this folder> off")
            : T("🚧 플랜 게이트: 켜짐(3트랙 기본) — 지도가 없거나 낡으면 플랜 확정 전에 먼저 지도를 요청해요(세션당 2회까지·이후 통과 · 안내에는 이 프로젝트의 관찰 신호가 함께 실림) · 끄기: " + BC9("scope-gate.js") + " <이 폴더> off","🚧 Plan gate: on (3-track default) — if the map is missing/stale, a map is requested before plan confirmation (up to 2×/session, then passes · the notice carries this project's observation signal) · turn off: " + BC9("scope-gate.js") + " <this folder> off"))
          : T("플랜 게이트: 꺼짐(직접 끄심) — 켜기: " + BC9("scope-gate.js") + " <이 폴더> on","Plan gate: off (turned off by you) — turn on: " + BC9("scope-gate.js") + " <this folder> on");
        sec.appendChild(gl);
      });
      const sm=d.scoutMaps;
      if(!sm || !sm.count){
        const nonGit = d.scope && d.scope.note==="no-git";
        add(nonGit
          ? T("AI 정찰 보고서(영향지도)가 아직 없어요 — 변경 기록이 없는 폴더는 '최근 수정 파일 기준'(전후 비교 없음)으로 지도를 만들어요. 생성은 터미널에서: " + BC9("scope-scout-self.js") + " <이 폴더 경로>. 생성되면 몇 초 뒤 여기 자동으로 떠요.","No AI recon report (impact map) yet — folders without change history build maps from recently modified files (no before/after diff). Generate from a terminal: " + BC9("scope-scout-self.js") + " <this folder>. New maps appear here a few seconds after generation.")
          : T("AI 정찰 보고서(영향지도)가 아직 없어요 — 생성은 터미널에서: " + BC9("scope-scout-self.js") + " <프로젝트경로> ("+armName("self")+" · 별도 과금 없음) 또는 같은 폴더의 scope-scout-deepseek.js ("+armName("deepseek")+") · scope-scout-codex.js ("+armName("codex")+"). 마켓 설치본에도 이 실행 파일이 함께 들어 있어요. 생성되면 몇 초 뒤 여기 자동으로 떠요.","No AI recon report (impact map) yet — generate from a terminal: " + BC9("scope-scout-self.js") + " <repo> ("+armName("self")+" · no separate billing), or scope-scout-deepseek.js ("+armName("deepseek")+") / scope-scout-codex.js ("+armName("codex")+") in the same folder. The marketplace build ships these runners too. New maps appear here a few seconds after generation."),"muted");
        return;
      }
      // 낡은 지도 배지(신선도 — 경고 아님): 최신 지도 생성 이후 지금 변경 중인 파일이 더 바뀌었으면 정직 표기.
      if(typeof d.scoutMapStale==="number" && d.scoutMapStale>0){
        add(T("⏳ 최신 지도 이후 변경 신호 "+d.scoutMapStale+"건(파일 변경·새 커밋·작업트리) — 지도가 지금 상태보다 낡았을 수 있어요(재생성은 아래 명령 그대로).","⏳ "+d.scoutMapStale+" change signal(s) since the latest map (file edits · new commits · working tree) — it may be older than your current state (regenerate with the same command)."),"muted");
      }
      sm.items.forEach(it=>{
        const when = it.ts ? new Date(it.ts).toLocaleString() : "?";
        const usage = (it.usageIn!=null && it.usageOut!=null) ? T(" · 보냄 "," · sent ")+it.usageIn+T("·받음 ","·got ")+it.usageOut+T("토큰"," tokens") : "";
        add("• ["+when+"] "+armName(it.arm)+(it.model?" ("+it.model+")":"")+usage,"muted"); // 담당 이름 정본
      });
      if(sm.latest){
        // 펼침 유지 키는 지도 시각 기반 — 새 지도가 오면 기본 접힘(옛 지도에서 연 상태가 새 지도로 새지 않게 — Codex 보완)
        const det=keyedDetails("map:"+(sm.latest.ts||"?"), T("최신 지도 펼쳐보기 ("+armName(sm.latest.arm)+")","Open latest map ("+armName(sm.latest.arm)+")"));
        const pre=document.createElement("pre");
        pre.style.cssText="white-space:pre-wrap;max-height:340px;overflow:auto;font-size:11px";
        pre.textContent=sm.latest.text + (sm.latest.truncated?T("\\n… (길어서 접힘 — 전문은 브릿지 홈 scouts 폴더 파일)","\\n… (truncated — full text in the bridge home scouts folder)"):""); // ★백슬래시 두 겹 필수: 이 스크립트는 바깥 템플릿 안이라 한 겹이면 HTML 생성 시 실제 개행으로 변환돼 웹뷰 JS 전체가 문법 오류로 죽는다(2026-07-06 실사고 — tests/webview-syntax가 검출)
        keepInnerScroll(pre, "mapPre:"+(sm.latest.ts||"?")); // 내부 스크롤 보존(새 지도=새 키라 자연 리셋)
        det.appendChild(pre); sec.appendChild(det);
      }
      { const impl9 = (d.contract&&d.contract.harnessMode==="codex-codex") ? T("구현 Codex","the implementer Codex") : "Claude"; // 자동 지시 수신자=현재 모드의 구현 담당(문구 감사 2026-09-21 — Claude 단정 제거)
      add(T("ⓘ 이 게시판은 열람 전용(보는 것만으로는 아무것도 전송 안 됨) — 지도 생성·전송은 명령이 실행될 때만: 당신이 직접, 또는 3트랙 자동 지시를 받은 "+impl9+"가(같은 상태엔 1회 지시). 대형·장기 프로젝트를 위해 프로젝트별 최근 30장을 보관.","ⓘ Read-only board (viewing sends nothing) — maps are generated/sent only when the command runs: by you directly, or by "+impl9+" on the 3-track auto-directive (issued once per state). The latest 30 are kept per project for large, long-running work."),"muted"); }
    });
    // ⑤-3 MAP 장부(자동 관측 기억 — 역할 전환 2026-07-07) — 승인 큐가 아니라 관측 패널:
    // 무엇을 봤고(제안)·반영했고(동봉/확인)·정정했는지(반박/차단)를 신분·타임라인으로 보여주고,
    // 사람 개입(고정/차단/내보내기)은 선택. 버튼은 서명(sig)을 그대로 보냄 — 번호 밀림류 오작동 원천 차단.
    safe(function(){
      const box=$("scoutBox"); if(!box || box.style.display==="none") return;
      const ml=d.mapLedger; if(!ml) return;
      const card=document.createElement("div");
      card.className="mled"+(ml.counts.disputed?"":" calm"); // 틀림판명이 쌓이면 주황(살펴볼 것), 평시 초록
      const h=document.createElement("div"); h.className="sbhead";
      h.textContent=T("관찰 일지(자동 기억) ⚙ 추가 LLM 없음 — 개입은 선택","Field journal (auto memory) ⚙ no extra LLM — intervention optional");
      card.appendChild(h);
      const info=document.createElement("div"); info.className="muted";
      info.textContent=T("영향지도의 발견은 자동으로 쌓입니다. 검증자가 일지의 결합을 명시적으로 골라 정확한 근거 파일까지 다룬 강한 확인은 1회, 결합을 고르지 않은 공동 인용은 서로 다른 검증 2회가 모이면 '검증됨'으로 승격되어 다음 정찰 자료에 우선 동봉됩니다. 반박되면 스스로 강등됩니다 — 코드나 Project MAP에 자동 적용됐다는 뜻은 아닙니다. 클릭 없이 굴러가며, 직접 맞음/틀림을 아는 경우의 확인·정정과 고정·차단·교범 기록만 선택 개입입니다.","Impact-map findings accumulate automatically. One strong confirmation—where the verifier explicitly selects a journal coupling and handles its exact evidence paths—or two separate incidental co-citations promote it to 'verified' and prioritize it in future scout packages. A dispute demotes it. This does not mean code or Project MAP was automatically changed. It runs without clicks; confirm/correct, pin/ban, and manual export are optional exceptions when you know better.");
      card.appendChild(info);
      // 정찰 대상 — '상시' 표시(2026-07-10 구조 해법: 미지정=세션 폴더 폴백이 조용히 축을 눈 감기던 실사고 —
      // differs/invalid일 때만 보이던 것을 항상 보이게. 어긋남 의심이면 문구가 아니라 '행동 카드'로).
      if(d.scoutTarget){
        const tg=document.createElement("div"); tg.className="muted";
        tg.textContent = d.scoutTarget.invalid
          ? T("⚠ 계약에 지정된 정찰 대상 폴더를 찾을 수 없어 이 폴더 기준으로 동작 중 — " + BC9("scope-target.js") + " 로 재지정하세요.","⚠ The configured scout target folder was not found — falling back to this folder. Re-set it via " + BC9("scope-target.js") + ".")
          : d.scoutTarget.configured
          ? T("정찰 대상: "+d.scoutTarget.repo+(d.scoutTarget.inherited?" (반대 언어 슬롯에서 상속 — 지도·일지·확인신호가 이 레포 기준)":" (계약 지정 — 지도·일지·확인신호가 이 레포 기준으로 쌓임)"),"Scout target: "+d.scoutTarget.repo+(d.scoutTarget.inherited?" (inherited from the other language slot — maps, journal and confirms accrue for this repo)":" (set in contract — maps, journal and confirms accrue for this repo)"))
          : T("정찰 대상: (미지정 — 이 폴더 기준) 실제 개발이 다른 폴더에서 이뤄지면 지도·일지가 그걸 못 봅니다. 어긋남이 감지되면 아래에 설정 카드가 떠요.","Scout target: (not set — this folder) If development actually happens in another folder, maps & journal won't see it. A setup card appears below when a mismatch is detected.");
        card.appendChild(tg);
      }
      // 서랍 전환 고지(2026-07-10 실사고: '신뢰 2→0'을 삭제로 오인) — 대상 전환 후 이전 서랍이 남아 있으면 상시 안내.
      safe(function(){
        const pv = ml.prevDrawer; if(!pv) return;
        const n=document.createElement("div"); n.className="muted";
        n.textContent = T("ⓘ 이 일지는 '정찰 대상' 서랍입니다 — 이전(이 폴더) 서랍에 "+pv.entries+"건(신뢰 "+pv.trusted+")이 그대로 보존돼 있어요(삭제 아님). ⚠ 이관은 '같은 프로젝트의 과거 기록'일 때만 — 이 폴더 서랍이 다른 작업(문서 등)의 결합이면 옮기면 대상 장부가 오염됩니다. 확인 후: "+pv.migrateCmd+" (미리보기 — 확정은 --dry 제거) · 확정 교범 위치·관찰 신호도 대상 기준으로 바뀐 상태","ⓘ This journal is the scout-target drawer — the previous (this-folder) drawer still holds "+pv.entries+" item(s) ("+pv.trusted+" trusted); nothing was deleted. ⚠ Migrate only if this drawer really is this project's own past record — if it holds couplings from other work (docs etc.), migrating would pollute the target ledger. After checking: "+pv.migrateCmd+" (preview — drop --dry to commit) · the field-manual location and observation signals also follow the target now");
        card.appendChild(n);
      });
      safe(function(){ // 대상 어긋남 자기진단 카드 — 고지가 아니라 원클릭 행동(2026-07-10 구조 해법)
        const dr=d.scoutTarget && d.scoutTarget.drift; if(!dr) return;
        const box2=document.createElement("div");
        box2.style.cssText="margin:6px 0;padding:8px;border:1px solid var(--vscode-inputValidation-warningBorder,#d9a441);border-radius:6px";
        const t1=document.createElement("div"); t1.style.fontWeight="600";
        t1.textContent=T("⚠ 정찰이 보는 곳과 개발이 일어나는 곳이 다른 것 같아요","⚠ Recon seems to be watching a different place than where development happens");
        const t2=document.createElement("div"); t2.className="muted";
        t2.textContent=T("최근 검증 "+dr.sample+"회 중 "+dr.agree+"회가 주로 이 레포의 파일을 인용했어요: "+dr.repo+" — 정찰 대상을 이 레포로 지정하면 지도·일지·확인신호가 실제 개발을 따라갑니다.","In "+dr.agree+" of the last "+dr.sample+" verifications, citations mostly lived under: "+dr.repo+" — set it as the scout target so maps, journal and confirms follow the real development.");
        const b=document.createElement("button"); b.style.cssText="margin-top:6px;font-weight:700";
        b.textContent=T("정찰 대상을 이 레포로 설정","Set scout target to this repo");
        b.addEventListener("click", function(){ vscode.postMessage({type:"setScoutTarget", repo: dr.repo, lang: d.lang}); });
        box2.appendChild(t1); box2.appendChild(t2); box2.appendChild(b); card.appendChild(box2);
      });
      const chips=document.createElement("div"); chips.className="mledchips";
      const chip=(n,label,cls)=>{const c=document.createElement("div");c.className="mchip "+(cls||"");const b=document.createElement("b");b.textContent=String(n);const s=document.createElement("span");s.textContent=label;c.appendChild(b);c.appendChild(s);chips.appendChild(c);};
      chip(ml.counts.verified,T("검증됨","verified"),"ok");
      if(ml.counts.pinnedOverride) chip(ml.counts.pinnedOverride,T("고정 포함","pinned override"),"ok");
      chip(ml.counts.reference,T("미검증(참고)","unverified"),"");
      chip(ml.counts.disputed,T("틀림 판명","disputed"),ml.counts.disputed?"hot":"no");
      if(ml.counts.excluded) chip(ml.counts.excluded,T("제외(차단·대체)","excluded"),"no");
      card.appendChild(chips);
      safe(function(){
        const shown=ml.entries.length, total=Number.isFinite(ml.totalEntries)?ml.totalEntries:shown;
        const line=document.createElement("div"); line.className="muted"; line.style.cssText="font-size:10.5px;margin:3px 0 5px";
        line.textContent=T("목록은 최근 "+shown+"/전체 "+total+"개를 표시합니다. 위 상태 수·관찰 신호·자동 선별은 화면의 12개가 아니라 전체 "+total+"개를 계산합니다.","The list shows the latest "+shown+" of "+total+" items. Status counts, observation signals, and automatic selection use all "+total+" items, not just the 12 shown.");
        card.appendChild(line);
      });
      safe(function(){
        const ae=ml.autoEvidence||{machineRecorded:0,promotable:0,unknown:0,humanConfirmed:0};
        const line=document.createElement("div"); line.className="muted"; line.style.cssText="font-size:10.5px;margin:3px 0 5px";
        line.textContent=T("자동 확인 통로: 기계 확인 기록 "+ae.machineRecorded+" · 승격 가능한 증거 사건 "+ae.promotable+" · 파일 취급 흔적 판정 불가 "+ae.unknown+(ae.humanConfirmed?" · 사람 확인 "+ae.humanConfirmed:""),"Automatic evidence path: machine confirmations "+ae.machineRecorded+" · promotion-eligible evidence events "+ae.promotable+" · file-handling evidence unknown "+ae.unknown+(ae.humanConfirmed?" · human confirmations "+ae.humanConfirmed:""));
        line.title=T("명시적으로 결합을 골라 정확한 경로를 실제로 다룬 강한 확인은 1회, 결합을 고르지 않은 공동 인용과 구형 기록은 서로 다른 실행 2회가 필요합니다. 과거의 '확인 불가' 기록은 소급해 성공으로 바꾸지 않고, 이후의 새 확인 사건으로 승격합니다.","One strong confirmation that explicitly selects a coupling and handles its exact paths is enough; incidental co-citations and legacy records require two separate runs. Historical unknown records are not rewritten as successes; later evidence adds a new confirmation event.");
        card.appendChild(line);
      });
      // 네 선택 개입은 이름만으로 포함/제외와 상태 전이의 차이를 알기 어렵다. 접힌 도움말이나 툴팁이 아니라
      // 실제 결과를 예와 함께 항상 노출한다(자동 흐름이 기본이고 버튼은 예외라는 경계도 같은 자리에서 명시).
      safe(function(){
        const guide=document.createElement("div"); guide.className="mlactions";
        const title=document.createElement("div"); title.className="mt";
        title.textContent=T("선택 버튼을 누르면 — 자동 흐름은 버튼 없이 진행됩니다","What the optional buttons do — automatic flow needs no clicks");
        guide.appendChild(title);
        const grid=document.createElement("div"); grid.className="mg";
        const action=function(label,body){const x=document.createElement("div");x.className="ma";const b=document.createElement("b");b.textContent=label;const s=document.createElement("span");s.textContent=body;x.appendChild(b);x.appendChild(s);grid.appendChild(x);};
        action(T("맞음 확인","Confirm"),T("예: 실제 코드를 봐서 맞다고 앎 → 바로 ‘검증됨’, 다음 정찰 자료에 우선 포함.","Example: you checked the code and know it is right → immediately verified and prioritized in future scout packages."));
        action(T("틀림 정정","Correct"),T("예: 두 파일이 더는 관련 없음을 앎 → 맞는 결합 후보에서 제외하고 재실수 방지용 ‘틀림 판명’ 경고로만 남김. 새 자동 근거가 쌓이면 복권 가능.","Example: you know the files are no longer related → remove it from valid-coupling candidates and keep it only as a 'known wrong' warning. New automatic evidence can rehabilitate it."));
        action(T("고정","Pin"),T("예: 자동 판정과 별개로 꼭 참고해야 함 → 맞음/틀림 딱지는 바꾸지 않고 ‘참고할 결합 후보’ 그룹에 강제로 넣음. 항목 상한 안에서 선별되며 해제 가능.","Example: it must remain a candidate regardless of the automatic verdict → keep its right/wrong status but force it into the candidate pool. It is selected within the package cap and can be unpinned."));
        action(T("차단","Ban"),T("예: 낡거나 위험해 정찰에 아예 보이면 안 됨 → 확인·고정보다 우선해 정찰 자료에서 완전히 제외. 해제 전에는 자동 복귀하지 않음.","Example: it is stale or unsafe and must not appear in recon at all → remove it completely from scout packages ahead of confirms or pins, with no automatic return until unbanned."));
        guide.appendChild(grid);
        const foot=document.createElement("div"); foot.className="mf";
        foot.textContent=T("공통: 네 버튼은 이 PC의 관찰 일지와 다음 정찰 자료 선별만 바꾸며, 코드나 Project MAP을 직접 수정하지 않습니다.","All four affect only this PC's field journal and future scout-package selection; they do not directly edit code or the Project MAP.");
        guide.appendChild(foot); card.appendChild(guide);
      });
      // 프로젝트별 관찰 신호 1줄 — 전역 임계값 대신 '이 폴더의 장부'가 신뢰 판단 재료(advisory·사용자 결정 2026-07-09).
      safe(function(){
        const h=ml.health; if(!h||!h.entries) return;
        const line=document.createElement("div");
        if(h.entries<5){
          line.className="muted";
          line.textContent = T("관찰 신호: 표본 아직 작음(항목 "+h.entries+"건) — 비율 표시는 보류(과신 방지)","Observation signal: sample still small ("+h.entries+" items) — ratios withheld (avoids overconfidence)");
        } else {
          // 6개 지표 문장 나열 → 지표 칩 행(분수는 칩 안 굵은 값) + 편향 주의는 ⓘ 툴팁(2026-07-20 UI 개선)
          const lb9=document.createElement("span"); lb9.className="muted"; lb9.style.marginRight="4px";
          lb9.textContent=T("관찰 신호","Observation signal");
          lb9.title=T("관측치이며 편향은 양방향일 수 있어요 — 명시 반박 표지는 이력에 자동 기록되지만 근거 조건을 통과해야만 틀림 강등·평문 암시는 미집계·지도 동봉 노출은 확인 과대 가능","Observational; bias can go both ways — explicit refute markers enter history automatically but demote only after evidence checks · implied prose is not counted · map-attached exposure may overcount confirms");
          line.appendChild(lb9);
          const chip9=function(lbl,val,cls,tip){ const c9=document.createElement("span"); c9.className="pfm "+(cls||""); const b9=document.createElement("b"); b9.textContent=String(val); c9.appendChild(document.createTextNode(lbl+" ")); c9.appendChild(b9); if(tip) c9.title=tip; line.appendChild(c9); };
          chip9(T("확인","confirmed"), h.verified+"/"+h.entries, "okc");
          if(h.reusedDen>=5) chip9(T("재사용→확인","reused→confirm"), h.reusedNum+"/"+h.reusedDen, "");
          if(h.autoDen>=5) chip9(T("기계 확인","machine confirm"), h.autoNum+"/"+h.autoDen, "");
          if(h.reinterpreted>0) chip9(T("재해석 강등","reinterpreted"), h.reinterpreted, "note");
          chip9(T("반박","disputed"), h.disputedEntries, h.disputedEntries?"warn":"z", T("명시 반박 표지(근거 미충족 기록 포함) + 사람 정정 이력","explicit refute markers (including record-only markers) + human correction history"));
          chip9(T("복권","rehabilitated"), h.rehabilitated, h.rehabilitated?"okc":"z");
          const bi=document.createElement("span"); bi.className="muted"; bi.style.cssText="font-size:10px;cursor:help"; bi.textContent="ⓘ";
          bi.title=lb9.title; line.appendChild(bi);
        }
        // [묶음 4-나 · E11] 갈라진 묶음 수 — 같은 연결이 다른 문장으로 따로 쌓여 확인·반박이 나뉘어 쌓이는 묶음(자동 병합 없음 · 목록은 건강 리포트)
        const ag9=Array.isArray(ml.aliasGroups)?ml.aliasGroups.length:0;
        if(ag9){ const sp9=document.createElement("span"); sp9.className="pfm warn"; const b9=document.createElement("b"); b9.textContent=String(ag9); sp9.appendChild(document.createTextNode(T("갈라진 묶음","split groups")+" ")); sp9.appendChild(b9);
          sp9.title=T("같은 두 파일 사이의 연결이 서로 다른 문장으로 따로 쌓인 묶음 수 — 확인·반박 기록이 문장마다 나뉘어 쌓여요. 자동으로 합치지 않습니다(목록은 건강 리포트).","Groups where the same link between two files is recorded as different sentences — confirms and refutes accrue separately per sentence. They are not merged automatically (list in the health report).");
          line.appendChild(document.createTextNode(" ")); line.appendChild(sp9); }
        card.appendChild(line);
      });
      // 건강 리포트 새탭 — 현황이 포화라 확장판(수치 뜻·게이트·타임라인)은 대시보드에 더 얹지 않고 새탭으로(2026-07-09).
      safe(function(){
        const rb=document.createElement("button"); rb.style.cssText="margin:4px 0 2px";
        rb.textContent=T("🩺 건강 리포트 (새탭) — 신호의 역할·수치의 뜻·게이트·사건 흐름","🩺 Health report (new tab) — role of the signals · what the numbers mean · gate · event flow");
        rb.addEventListener("click", function(){ vscode.postMessage({type:"openScoutHealthReport"}); });
        card.appendChild(rb);
      });
      if(ml.dropped) { const w=document.createElement("div"); w.className="muted"; w.textContent=T("ⓘ 판독 불가 기록 "+ml.dropped+"줄은 건너뜀(집계에 안 섞임)","ⓘ "+ml.dropped+" unreadable record line(s) skipped (not counted)"); card.appendChild(w); }
      // 확정 교범 설명(2026-07-09 지적 5: '이게 뭔지 모르겠다') — 왜 도장을 찍나·차이·자동 주입 아님을 평문으로
      safe(function(){
        const det=keyedDetails("manualInfo", T("📕 '확정 교범'이 뭐예요? — 도장 찍은 지식만 문서로","📕 What is the 'field manual'? — only stamped knowledge becomes a doc"));
        const lines=[
          T("일지(위 목록)는 이 컴퓨터에만 있는 자동 기억이에요. 그중 '이건 확실하다' 싶은 항목에 [교범에 기록] 도장을 찍으면 저장소 문서("+ml.mapRel+")에 한 줄로 박제됩니다.","The journal above is auto-memory on this PC only. Stamp an entry with [Export] and it gets engraved as one line in a repo doc ("+ml.mapRel+")."),
          T("차이점: 일지=이 PC 전용·자동으로 변함 / 교범=저장소와 함께 이동(팀원·다른 PC 공유)·당신이 지우기 전엔 안 변함. 정찰 AI는 다음 지도를 그릴 때 교범을 '확정 사실'로 참고해요.","Difference: journal = this PC only, changes automatically / manual = travels with the repo (teammates, other PCs), never changes unless you edit it. The scout AI treats the manual as settled facts when drawing the next map."),
          T("자동 주입 아니에요: 버튼을 누른 그 항목만, 누른 그 순간 1회 기록됩니다 — 뭔가가 계속 무단으로 쌓이지 않아요. 안 써도 나머지 단계는 그대로 동작합니다.","Not auto-injection: only the entry you click, once, at that moment — nothing keeps piling up on its own. Skip it entirely and everything else still works."),
        ];
        lines.forEach(function(tx){const p=document.createElement("div"); p.className="muted"; p.style.margin="4px 0"; p.textContent=tx; det.appendChild(p);});
        card.appendChild(det);
      });
      if(!ml.entries.length){
        const e=document.createElement("div"); e.className="muted";
        e.textContent=T("장부가 비어 있어요 — 정찰 지도가 '기억할 결합'(⑥)을 제안하면 자동으로 쌓입니다.","The ledger is empty — it fills automatically when scout maps propose section-⑥ couplings.");
        card.appendChild(e);
      }
      const STATUS_LABEL={inferred:[T("추정","inferred"),""],verified:[T("검증됨","verified"),"ok"],disputed:[T("틀림판명","disputed"),"hot"],banned:[T("차단됨","banned"),"no"],superseded:[T("대체됨","superseded"),"no"],tombstone:[T("소멸","gone"),"no"]};
      ml.entries.forEach(p=>{
        const row=document.createElement("div"); row.className="mlrow";
        const tx=document.createElement("div"); tx.className="mltxt";
        const t1=document.createElement("div"); t1.className="t";
        const badge=document.createElement("span"); const sl=STATUS_LABEL[p.status]||[p.status,""];
        badge.className="mlb "+sl[1]; badge.textContent=(p.rehabilitated?T("복권됨","rehabilitated"):sl[0])+(p.pinned?T("·고정","·pinned"):"");
        if(p.rehabilitated) badge.title=T("반박된 적 있으나 그 뒤 재확인이 쌓여 신뢰로 복귀(반박 이력은 사건 수에 남음)","was disputed, later re-confirmed back to trusted (dispute history stays in counts)");
        t1.appendChild(badge); t1.appendChild(document.createTextNode(" "+p.text));
        const t2=document.createElement("div"); t2.className="f";
        t2.textContent=T("제안 "+p.n.proposed+" · 동봉 "+p.n.attached+" · 확인 "+p.n.confirmed+" · 반박 "+p.n.disputed+(p.from?" · 출처: "+p.from:""),"proposed "+p.n.proposed+" · attached "+p.n.attached+" · confirmed "+p.n.confirmed+" · disputed "+p.n.disputed+(p.from?" · from: "+p.from:""));
        tx.appendChild(t1); tx.appendChild(t2); row.appendChild(tx);
        const btn=(label,act,cls,title)=>{const b=document.createElement("button"); if(cls)b.className=cls; b.textContent=label; if(title)b.title=title; b.onclick=function(){ vscode.postMessage({type:"ledgerAct",act:act,sig:p.sig}); }; row.appendChild(b);};
        if(p.status==="banned"){ btn(T("차단 해제","Unban"),"unban","secondary",T("차단만 해제합니다. 그 뒤에는 남아 있는 확인·고정·자동 판정에 따라 다시 선별됩니다.","Removes only the ban; remaining confirmations, pins, and automatic status determine selection again.")); }
        else {
          if(p.status!=="verified") btn(T("맞음 확인","Confirm"),"confirm","secondary",T("선택 개입 — 직접 맞다고 아는 경우 즉시 검증됨으로 올립니다. 자동 운용에 필요하지 않습니다.","Optional — immediately marks this verified when you personally know it is correct. Not required for automatic operation."));
          if(p.status!=="disputed") btn(T("틀림 정정","Correct"),"dispute","secondary",T("선택 개입 — 맞는 결합 후보에서는 제외하고 재실수 방지용 틀림 경고로만 남깁니다. 완전 제외는 차단입니다.","Optional — remove this from valid-coupling candidates and keep it only as a known-wrong warning. Ban removes it completely."));
          btn(p.pinned?T("고정 해제","Unpin"):T("고정","Pin"),p.pinned?"unpin":"pin","secondary",p.pinned?T("강제 후보 지정을 해제합니다. 맞음/틀림 상태는 바뀌지 않습니다.","Removes the forced candidate override; the right/wrong status is unchanged."):T("맞음/틀림 상태는 그대로 두고 정찰이 참고할 결합 후보 그룹에 강제로 넣습니다(꾸러미 항목 상한 안에서 선별).","Forces this into the coupling-candidate pool without changing its right/wrong status (selected within the package cap)."));
          btn(T("차단","Ban"),"ban","secondary",T("확인·고정보다 우선해 다음 정찰 자료에서 계속 제외합니다. 기록은 남고 해제할 수 있습니다.","Excludes this from future scout packages ahead of confirms and pins. The record remains and can be unbanned."));
          if(p.lane==="trusted"&&!p.inMap) btn(T("교범에 기록","Export to manual"),"export","");
        }
        card.appendChild(row);
      });
      if(ml.timeline.length){
        const det=keyedDetails("ledgerTimeline:"+(d.scoutTarget&&d.scoutTarget.repo||ml.mapRel||"?"), T("최근 사건 타임라인 ("+ml.timeline.length+")","Recent events ("+ml.timeline.length+")"));
        const ICON={proposed:"✚",attached:"▶",confirmed:"✔",user_confirm:"✔",refuted:"✖",user_dispute:"✖",pinned:"📌",unpinned:"📌",banned:"🚫",unbanned:"🚫",superseded:"↷",tombstone:"†",exported:"📤"};
        const NAME={proposed:T("정찰 제안","proposed"),attached:T("자료에 동봉","attached to package"),confirmed:T("검증이 확인","verified confirm"),user_confirm:T("사용자 확인","user confirm"),refuted:T("검증이 반박","verify refute"),user_dispute:T("사용자 정정","user dispute"),pinned:T("고정","pinned"),unpinned:T("고정 해제","unpinned"),banned:T("차단","banned"),unbanned:T("차단 해제","unbanned"),superseded:T("대체됨","superseded"),tombstone:T("소멸","gone"),exported:T("장부로 내보냄","exported")};
        ml.timeline.forEach(e=>{const r=document.createElement("div"); r.className="mhist";
          r.textContent=(ICON[e.type]||"·")+" "+(NAME[e.type]||e.type)+" — "+e.text;
          const w=document.createElement("div"); w.className="w";
          w.textContent=(e.ts?new Date(e.ts).toLocaleString():"?")+(e.from?" · "+e.from:"");
          r.appendChild(w); det.appendChild(r);});
        card.appendChild(det);
      }
      if(ml.mapSource==="legacy" && ml.mapCutoverCard){ // C-7 원클릭 전환 카드(미이관 N>0 — 자동 불가 상태만)
        const cc=ml.mapCutoverCard;
        const box9=document.createElement("div");
        box9.style.cssText="margin:6px 0;padding:8px;border:1px solid var(--vscode-charts-purple);border-radius:6px";
        const t1=document.createElement("div"); t1.style.fontWeight="600";
        t1.textContent=T("Project MAP 전환 준비됨 — 확인 "+cc.n+"건","Ready to switch to Project MAP — "+cc.n+" item(s) need your OK");
        const t2=document.createElement("div"); t2.className="muted";
        t2.textContent=T("옛 확정 교범의 "+cc.n+"건이 새 화면에 나타나지 않게 돼요(증거층 보존). 아래 버튼 하나로 확인·전환합니다 — 명령 입력 없음.","In the old ledger, "+cc.n+" row(s) will not appear in the new view (kept in evidence). One click below confirms and switches — no command typing.");
        box9.appendChild(t1); box9.appendChild(t2);
        (cc.rows||[]).forEach(function(r9){ const li=document.createElement("div"); li.className="muted"; li.style.fontSize="10.5px"; li.textContent="· ["+r9.why+"] "+r9.text; box9.appendChild(li); });
        const b9=document.createElement("button"); b9.style.cssText="margin-top:6px;font-weight:700";
        b9.textContent=T("확인하고 전환","Confirm & switch");
        b9.addEventListener("click", function(){ vscode.postMessage({type:"cutoverConfirm", n: cc.n, repo: cc.repo}); }); // 대상 결속(2차 blocker④)
        box9.appendChild(b9); card.appendChild(box9);
      }
      if(ml.mapSource==="v2" && ml.mapAutoCutoverDone){ // C-7: 자동 전환됨 — 필수 리로드 고지(quiescence 생략의 사후 조치)
        const rl=document.createElement("div"); rl.style.cssText="font-size:11px;color:var(--vscode-editorWarning-foreground,#d9a441);font-weight:600";
        rl.textContent=ml.mapAutoCutoverLedger==="absent"
          ? T("Project MAP 전환 완료 — 전환 당시 옛 장부 파일 없음 · 반영하려면 창을 리로드하세요","Project MAP cutover complete — no legacy ledger existed · reload the window to apply")
          : T("Project MAP 자동 전환됨 — 모든 VS Code 창을 리로드하세요","Project MAP switched automatically — reload every VS Code window");
        card.appendChild(rl);
        const rb9=document.createElement("button"); rb9.style.cssText="margin-top:5px;font-weight:700"; // 안내에 실행 동작을 연결(훅 안내·브릿지 배너와 같은 수준)
        rb9.textContent=T("지금 리로드","Reload now");
        rb9.addEventListener("click", function(){ rb9.disabled=true; vscode.postMessage({type:"reloadWindow"}); });
        card.appendChild(rb9);
      }
      if(ml.mapSource==="v2" && ml.mapFrozenProbe){ // P3b B-1 — 동결 감시(경보 축=지문·정보 배지=미이관)
        const pr=ml.mapFrozenProbe;
        const ln=document.createElement("div");
        if(pr.state==="violated"){ ln.className="integrity"; ln.textContent=T("🚨 동결 위반: 이관 소스(구 확정 교범)가 전환 후 변경됨 — 리로드 전 창·구세대 도구의 쓰기로 의심. 변경분은 Project MAP 경로로 다시 승인해야 반영돼요.","🚨 Freeze violation: the migration source (old ledger) changed after cutover — likely a pre-reload window or old tooling. Re-approve changes through Project MAP."); }
        else if(pr.state==="baseline-unknown"){ ln.style.cssText="font-size:11px;color:var(--vscode-editorWarning-foreground,#d9a441)"; ln.textContent=T("⚠ 동결 기준선 불명 — 감시 판정 불가(위장 없이 표시)","⚠ Freeze baseline unknown — probe cannot judge (shown honestly)"); } // 1차 [보완]: 경고 수준 표시(muted 강등 금지)
        else if(pr.state==="ok"){ ln.className="muted"; ln.textContent=T("동결 감시: 정상(이관 소스 무변경)","Freeze probe: ok (migration source unchanged)"); }
        if(ln.textContent){ if(typeof pr.unmigratedTotal==="number" && pr.unmigratedTotal>0) ln.textContent+=T(" · 미표현 "+pr.unmigratedTotal+"행(정보 — v2 뷰 밖·증거층 보존)"," · "+pr.unmigratedTotal+" unmigrated row(s) (info — outside v2 view, kept in evidence layer)"); card.appendChild(ln); }
      }
      if(ml.mapSource==="blocked"){
        // P3b B-1: blocked=원문 숨김+사유만(빈 정상·'없음'으로 위장 금지)
        const wB=document.createElement("div"); wB.style.cssText="font-size:11px;color:var(--vscode-editorWarning-foreground,#d9a441);margin-top:4px";
        wB.textContent=T("⚠ 확정층 판독 불가: ","⚠ Stable layer unreadable: ")+(ml.mapBlockedReason||"");
        card.appendChild(wB);
      } else if(ml.mapExists){
        const srcTag=ml.mapSource==="v2"?T(" · 출처 Project MAP"," · via Project MAP"):"";
        const staleTag=ml.mapSource==="v2"&&(ml.mapStale||ml.mapRetired)?T(" · 낡음 "+ml.mapStale+"·퇴역 "+ml.mapRetired," · stale "+ml.mapStale+" · retired "+ml.mapRetired):"";
        // 재검증 blocker③: 일반 details는 재렌더마다 닫혀 내부 스크롤 복원이 무의미 — keyedDetails로 펼침 유지+내부 좌표 보존을 함께
        const det=keyedDetails("ledger:"+(ml.mapRel||"?"), T("확정 장부 열람 ("+ml.mapRel+" · 승인 "+ml.mapApproved+"건/전체 항목 "+ml.mapTotalItems+"건"+srcTag+staleTag+")","Open ledger ("+ml.mapRel+" · "+ml.mapApproved+" approved / "+ml.mapTotalItems+" items"+srcTag+staleTag+")"));
        const pre=document.createElement("pre"); pre.style.cssText="white-space:pre-wrap;max-height:260px;overflow:auto;font-size:11px";
        const frozenTag=ml.mapSource==="v2"?T("[동결(이관 소스) — 신규 승인은 Project MAP 경로]\\n","[frozen migration source — new approvals go through Project MAP]\\n"):"";
        pre.textContent=frozenTag+ml.mapText+(ml.mapTruncated?T("\\n… (길어서 접힘 — 전문은 파일)","\\n… (truncated — full text in the file)"):""); // ★백슬래시 두 겹 — 웹뷰 JS 개행 지뢰(webview-syntax.test.js 검출)
        keepInnerScroll(pre, "ledgerPre:"+(ml.mapRel||"?")); // 내부 스크롤 보존(장부 파일 단위 키)
        det.appendChild(pre); card.appendChild(det);
      }
      box.appendChild(card);
    });
    // ⑥ 고급설정 탭 — DeepSeek 키 상태(마스킹만 수신·원문 없음). 저장 직후엔 saveResult 플래시가 먼저 보이고,
    // 다음 상태 푸시(post)가 이 최신 상태 문구로 자연 교체한다(둘 다 같은 노드 — 경합 무해).
    safe(function(){
      const st=$("dsState"); if(!st) return;
      st.textContent = d.deepseek && d.deepseek.hasKey
        ? T("등록됨: ","Registered: ") + d.deepseek.masked + T(" · 모델: "," · model: ") + d.deepseek.model
        : T("등록된 키 없음 — 탐색 담당·의미 보강 담당에서 DeepSeek 을 고를 수 없을 뿐이에요. "+((d.contract&&d.contract.scoutMode==="on")?"":"3트랙을 켜면 ")+"변경 감지·지도는 키 없이 동작하며 지도는 "+armText(noKeyArm9(d.scoutArm))+"이 맡아요"+(noKeyReady9(d.scoutArm)?"":"(지금은 준비 안 됨 — "+((d.contract&&d.contract.scoutMode==="on")?"정찰 카드의 사유 참조":"명령줄 설치 필요")+")")+".","No key registered — DeepSeek just can not be picked as the scout or enrichment provider. "+((d.contract&&d.contract.scoutMode==="on")?"":"With 3-track on, ")+"change sensing and maps work without it; maps are made by "+armText(noKeyArm9(d.scoutArm))+(noKeyReady9(d.scoutArm)?"":" (not ready now — "+((d.contract&&d.contract.scoutMode==="on")?"see the recon card":"its CLI is missing")+")")+"."); // 키 없을 때 실행될 담당+그 담당의 준비 상태 — 정찰 off 면 상시 상태(scoutNames)로 같은 판정·'3트랙을 켜면' 조건부(도장 검증 1판 blocker)
    });
    // ⑥-b 고급설정 탭 — Codex 정찰 두뇌 설정(P6b·선택형 개편 2026-07-23): 검증 카드와 같은 계정 캐시로
    // <select>+강도 버튼 재구성. 선충전 WYSIWYG(ab-2)·편집 보존(scDirty — select replaceChildren 리셋 보정
    // prevV는 검증 mModel 동형)·저장값 목록 밖 보존 옵션.
    safe(function(){
      const st=$("scState"); if(!st) return;
      const sc=d.scoutCodex||{};
      SCAVAIL = d.availModels||[];
      const sel=$("scModel");
      const prevV = sel.value; // replaceChildren가 select 값을 ""로 리셋 — 편집 중 복원용 선캡처(검증 카드 동형)
      sel.replaceChildren();
      const addO=function(v,t){ const o=document.createElement("option"); o.value=v; o.textContent=t; sel.appendChild(o); };
      addO("", T("(코덱스 기본값)","(Codex default)"));
      const opts = SCAVAIL.length ? SCAVAIL.map(function(m){return {v:m.slug,t:m.name};}) : (d.knownModels||[]).map(function(s){return {v:s,t:s};});
      opts.forEach(function(o){ addO(o.v, (o.t&&o.t!==o.v)?(o.t+" ("+o.v+")"):o.v); });
      const savedM=sc.model||"";
      if(savedM && !opts.some(function(o){return o.v===savedM;})) addO(savedM, savedM+T(" (저장된 값 · 현재 목록에 없음)"," (saved · not in current list)"));
      // 1차 blocker①(ab-2): 편집 중 값(prevV)도 갱신된 목록에서 탈락하면 보존 옵션으로 추가 — 안 그러면
      // sel.value=prevV가 빈 값으로 귀결돼 다음 저장이 사용자가 고른 모델 대신 빈 모델을 기록한다.
      if(scDirty && prevV && prevV!==savedM && !opts.some(function(o){return o.v===prevV;})) addO(prevV, prevV+T(" (편집 중 값 · 현재 목록에 없음)"," (editing · not in current list)"));
      if(!scDirty){ sel.value=savedM; scCurRS=sc.reasoning||""; }
      else { sel.value=prevV; }
      renderScSeg(sel.value.trim());
      st.textContent = (sc.model||sc.reasoning)
        ? T("현재: ","Current: ") + (sc.model?T("모델=","model=")+sc.model:"") + (sc.model&&sc.reasoning?" · ":"") + (sc.reasoning?T("추론 강도=","reasoning=")+(RSKO[sc.reasoning]||sc.reasoning):"") + T(" (전역 — 모든 프로젝트 공통)"," (global — all projects)")
        : T("미설정 — 쓰시는 codex 기본값 그대로 정찰해요(전역 설정).","Unset — scouts run with your codex defaults as-is (global setting).");
    });
    // 온보딩: 미완료=설명 단계(이동 버튼·은은한 펄스) / 완료=축하+끄기 / 끄고 완료=다시보기 링크만.
    // 미완료(연결 끊김·검증 꺼짐)면 끄기 여부와 무관하게 단계가 다시 보여 '고장'을 숨기지 않음.
    safe(function(){
      const ob=$("onboard"); if(!ob) return;
      const ccMode = !!(d.contract&&d.contract.harnessMode==="codex-codex");
      const codexReady = !!d.codexReady, linked = !!d.linkedId && (!ccMode || (!!d.implementerId && d.implementerId!==d.linkedId));
      const hookReady = !ccMode || !!d.codexHookReady;
      const vmEffOb = d.contract ? (d.contract.harnessMode==="codex-codex" ? d.contract.codexVerifyMode : d.contract.verifyMode) : null; // 현재 운용 모드의 슬롯 스위치(분리 2026-07-15)
      // 온보딩은 '런타임 준비 상태' 단일 권위(구현검증 1차 지적 4) — 연결·훅과 같은 기준(현재 모드의 실효 스위치).
      // hold 중 옛 슬롯 appVM과 현재 모드 연결 상태를 섞던 혼합 제거(카드 화면 기준은 카드·흐름도가 담당).
      const vOn = !!(vmEffOb && vmEffOb!=="off");
      const allDone = linked && vOn && hookReady; // C-C는 현재 구현 세션의 실제 hook heartbeat까지 있어야 준비 완료
      const dismissed = !!d.onboardDismissed;
      ob.style.display = "";
      if (allDone && dismissed){                // 완료 + 사용자가 끔 → 작은 '다시 보기' 링크만
        ob.className = "onboard"; $("obReopen").style.display = ""; $("obMain").style.display = "none";
        return;
      }
      $("obReopen").style.display = "none"; $("obMain").style.display = "";
      ob.className = "onboard " + (allDone ? "complete" : "incomplete");
      $("obTitle").textContent = allDone ? T("준비 끝 ✓","All set ✓") : (ccMode?T("시작하기 — 4가지면 매 턴 자동 검증","Getting started — 4 steps to auto-verify every turn"):T("시작하기 — 3가지면 매 턴 자동 검증","Getting started — 3 steps to auto-verify every turn"));
      $("obClose").style.display = allDone ? "" : "none";
      $("obSteps").style.display = allDone ? "none" : "";
      $("obDone").style.display = allDone ? "" : "none";
      if (!allDone){
        const step=(id,done,text,btn,where)=>{ const e=$(id); if(!e) return;
          e.className="obstep "+(done?"done":"todo");
          let b="";
          if(!done && btn){ if(btn.go) b=' <button type="button" class="obgo secondary" data-go="'+btn.go+'">'+T("이동 ›","Go ›")+'</button>'; else if(btn.cmd) b=' <button type="button" class="obgo secondary" data-cmd="'+btn.cmd+'">'+T("설정 ›","Settings ›")+'</button>'; }
          e.innerHTML='<span class="k">'+(done?"✓":"○")+'</span>'+text+(where?' <span class="where">'+where+'</span>':'')+b; };
        step("ob1", codexReady, codexReady?T("Codex 준비됨","Codex ready"):T("Codex 경로 미고정 — PATH의 codex로 시도","Codex path not pinned — trying codex on PATH"), {cmd:"openSettings"}, codexReady?"":T("openai.chatgpt 확장이 있으면 보통 자동 · standalone CLI면 PATH로 동작(안 뜨면 codexBridge.codexPath 지정)","usually automatic with the openai.chatgpt extension · standalone CLI works via PATH (set codexBridge.codexPath if not detected)"));
        step("ob2", linked, linked?T("Codex 세션 연결됨","Codex session linked"):T("Codex 세션 미연결","No Codex session linked"), {go:"cands"}, linked?"":T("연결할 세션 고르기","pick a session to link"));
        step("ob3", vOn, vOn?(T("검증 켜짐 (","verify on (")+(vmEffOb||"off")+")"):T("검증 꺼짐","verify off"), {go:"segVerify"}, vOn?"":T("검증 모드 켜고 저장","turn on a verify mode and save"));
        const ob4=$("ob4"); if(ob4){ ob4.style.display=ccMode?"":"none"; if(ccMode)step("ob4",hookReady,hookReady?T("현재 구현 세션에서 Codex 강제 훅 확인됨","Codex enforcement hook confirmed in the current implementer session"):(d.codexHookChecking?T("Codex 강제 훅 확인 중(최대 90초) — 끝나기 전엔 모든 턴 검증이 보장되지 않음 · 기다린 뒤 질문을 시작하세요","Checking the Codex enforcement hook (up to 90 s) — verify-every-turn is not guaranteed until it finishes · wait before starting a prompt"):(d.codexHookReason==="hook-pending"?T("Codex 강제 훅 설치됨 — 확인 전 · ","Codex enforcement hook installed — not checked yet · ")+String(d.codexHookNote?T(d.codexHookNote.ko,d.codexHookNote.en):T("설치 뒤 아직 Codex 구현 차례 없음 · 첫 대화 시작·재개나 질문 때 자동 확인","no implementer turn since install · checked automatically on the first conversation start, resume or prompt")).replace(/[<>&]/g,""):T("Codex 강제 훅 미확인 — 이 상태에선 모든 턴 검증이 강제되지 않음","Codex enforcement hook not confirmed — verify-every-turn is not enforced"))),d.codexHookReason==="hook-pending"?null:{cmd:"installCodexHooks"},(hookReady||d.codexHookReason==="hook-pending")?"":T("Codex 훅 설치·훅 전부 신뢰·창 리로드 → 사용할 대화 시작·재개 시 자동 고정","install the Codex hooks, trust all of them, reload the window → starting or resuming a conversation auto-pins it")); }
      }
    });
    // 기본지침도 언어 전환 hold(계약 카드와 동일 원리) — 편집 중 언어가 바뀌면 보던 언어 화면 유지, 저장은 보던 슬롯으로.
    safe(function(){
    const langChangedB = renderedLangB !== null && d.lang && d.lang !== renderedLangB;
    // base dirty 자기치유(5차 부수): 디스크가 초안을 따라잡았으면 dirty 해제. 비교는 trim 동등성 — 저장기
    // (saveBaseDirective/saveScoutBaseline)가 trim 기준으로 기본값 동등성·오버라이드 삭제를 판정하므로
    // 원문 직접 비교면 후행 공백만으로 영구 dirty(6차 지적 3). 언어 슬롯이 갈린 동안은 생략(타 언어 우연 일치 방지).
    // canonical 신뢰 게이트(7차 지적 2): 판독 실패로 위장된 '가짜 기본값'이 자기치유·fill·잠금 해제에 쓰이면
    // 방금 저장한 사용자 값을 화면에서 지우고 재저장까지 유도한다 — 불신 동안 base 반영 전체 보류+안내.
    const baseCanon = d.baseReadOk !== false;
    // 안내 우선순위(8차 지적 5): 모드 hold(P-10)·언어 hold가 판독 안내보다 상위 — 같은 자리라 덮지 않는다.
    if (!baseCanon) { if (cardNoticeKind !== "hold" && cardNoticeKind !== "langhold") cardNotice(T("기본 원칙 쪽 정본을 신뢰할 수 없어 화면 반영·저장을 보류했어요 — 파일 잠금/권한 문제이거나, 브릿지 런타임이 오래된 경우일 수 있어요(브릿지 업데이트 확인 · 입력값은 보존됩니다).","Cannot trust the stage-baseline source — refresh and saving are on hold (your edits are preserved). Check file locks/permissions, or the bridge runtime may be outdated (consider updating)."), "basecanon"); }
    else if (cardNoticeKind === "basecanon") hideCardNotice();
    if (baseCanon && d.baseDirective && (!renderedLangB || !d.lang || d.lang === renderedLangB)) {
      if (baseDirty.verify && $("bVerify") && $("bVerify").value.trim() === (d.baseDirective.verifyBaseline||"").trim()) baseDirty.verify = false;
      if (baseDirty.transmit && $("bTransmit") && $("bTransmit").value.trim() === (d.baseDirective.transmit||"").trim()) baseDirty.transmit = false;
      if (baseDirty.rejudge && $("bRejudge") && $("bRejudge").value.trim() === (d.baseDirective.rejudge||"").trim()) baseDirty.rejudge = false;
      if (baseDirty.scout && $("bScout") && d.scoutPrompt && $("bScout").value.trim() === (d.scoutPrompt.baseline||"").trim()) baseDirty.scout = false;
    }
    // holdB에 저장 대기(baseM.saving) 포함(5차 지적 2): 초안 없이 복원만 대기 중일 때 언어가 바뀌어도, 응답이
    // 소비될 때까지는 base 값이 새 슬롯으로 덮이지 않는다(저장 자체는 요청 시점 renderedLangB 슬롯에 기록됨).
    // 정직 한정(6차 지적 5): 응답 소비 후(refillWait)의 재적재는 '그 시점 전역 언어' 슬롯 기준 — dirty가 이미
    // 해제됐으므로 호스트의 언어 HTML 재생성 보류도 함께 풀려 다음 갱신에서 정적 라벨이 따라온다(과도 상태 1푸시).
    const holdB = langChangedB && (baseM.saving() || baseDirty.verify || baseDirty.transmit || baseDirty.rejudge || baseDirty.scout || baseDraftStash.core || baseDraftStash.int ||
      document.activeElement === $("bVerify") || document.activeElement === $("bTransmit") || document.activeElement === $("bRejudge") || document.activeElement === $("bScout")); // stash 포함(P-12 4결선 — 외부 언어 변경 푸시에서도 core 보관 초안 유지)
    if (d.baseDirective && !holdB && baseCanon){
      var wasCoreView = baseCoreView;
      baseCoreView = d.baseDirective.profile === "core";
      baseEditableNow = d.baseDirective.editable !== false;
      if (wasCoreView !== baseCoreView) {
        // 프로필 전환(편집 개방 일반화): 이전 프로필의 미저장 초안을 보관하고 새 프로필의 보관 초안을 복원 —
        // 종전 단방향(무결성만) stash의 소실 금지 계약을 양방향으로 확장(core도 초안을 가질 수 있다).
        var oldK9 = wasCoreView ? "core" : "int", newK9 = baseCoreView ? "core" : "int";
        if (baseDirty.verify || baseDirty.transmit || baseDirty.rejudge) baseDraftStash[oldK9] = { v: $("bVerify").value, t: $("bTransmit").value, r: $("bRejudge").value, d: { verify: baseDirty.verify, transmit: baseDirty.transmit, rejudge: baseDirty.rejudge } };
        else delete baseDraftStash[oldK9];
        var st9 = baseDraftStash[newK9];
        if (st9) {
          if ($("bVerify")) $("bVerify").value = st9.v; if ($("bTransmit")) $("bTransmit").value = st9.t; if ($("bRejudge")) $("bRejudge").value = st9.r;
          baseDirty.verify = st9.d.verify; baseDirty.transmit = st9.d.transmit; baseDirty.rejudge = st9.d.rejudge;
          delete baseDraftStash[newK9];
        } else { baseDirty.verify = false; baseDirty.transmit = false; baseDirty.rejudge = false; }
        baseInputLock(baseM.saving()); // 프로필 전환 반영(잠금 상태 재계산)
      }
      if (d.lang) renderedLangB = d.lang;
      if ((baseCoreView && !baseEditableNow) || (document.activeElement !== $("bVerify") && !baseDirty.verify)) $("bVerify").value = d.baseDirective.verifyBaseline||"";
      if ((baseCoreView && !baseEditableNow) || (document.activeElement !== $("bTransmit") && !baseDirty.transmit)) $("bTransmit").value = d.baseDirective.transmit||"";
      if ((baseCoreView && !baseEditableNow) || (document.activeElement !== $("bRejudge") && !baseDirty.rejudge)) $("bRejudge").value = d.baseDirective.rejudge||"";
      const ov=$("baseOv"); if(ov) ov.textContent = baseCoreView
        ? (baseEditableNow ? (d.baseDirective.overridden ? T("· 핵심 프로필 (수정됨)","· Core profile (modified)") : T("· 핵심 프로필 (기본값)","· Core profile (defaults)")) : T("· 핵심 프로필 문안 표시 중(이 런타임에선 코드 고정·읽기 전용)","· showing Core profile text (code-fixed · read-only in this runtime)"))
        : (d.baseDirective.overridden ? T("· (수정됨)","· (modified)") : T("· (기본값)","· (defaults)"));
    }
    // ④ 정찰 칸 — 3트랙(저장된 트랙)일 때만 등장. 사용자 단순화 요청(2026-07-09): 트랙에 따라 이 패널이 늘어난다.
    safe(function(){
      const wrap=$("bScoutWrap"), row=$("sbScout"); if(!wrap) return;
      // ④칸 노출은 scoutPrompt '실존'에 결속(8차 지적 1→9차 지적 1): 무폴더·구 런타임·조립 실패에선 산출되지
      // 않아 빈 칸이 되고, 보이면 saveB/resetB 페이로드에 실려(빈 값 저장=오버라이드 삭제) 전역 정찰 기준선을
      // 지울 수 있다 — 표시·저장 대상에서 구조 제외(신뢰 축은 baseReadOk가 별도로 저장을 잠금).
      const on = !!(d.contract && d.contract.scoutMode === "on") && !!d.workspace && !!d.scoutPrompt;
      wrap.style.display = on ? "" : "none";
      if (row) row.style.display = on ? "" : "none";
      // ①~③처럼 ✓ 표시(2026-07-09 사용자 지적: ④만 마크가 빈칸이었음 — setStage 미호출 누락).
      // 이 줄은 3트랙일 때만 보이므로 보이는 순간 = 적용 중(정찰 기본 원칙은 검증 모드와 무관하게 지도 그릴 때 주입).
      if (on) setStage(row, true, T("3트랙 켜짐 → 지도 그릴 때 적용(검증 모드와 무관)","3-track on → applied when maps are drawn (independent of verify mode)"));
      const sp=d.scoutPrompt; if(!sp) return;
      if (!holdB && baseCanon && document.activeElement !== $("bScout") && !baseDirty.scout) $("bScout").value = sp.baseline||"";
      const sov=$("bScoutOv"); if(sov) sov.textContent = sp.overridden ? T("· (수정됨 — 이후 지도는 실측과 비교 불가 표시)","· (modified — later maps marked incomparable to the measurement)") : T("· (기본값)","· (default)");
      const fmt=$("bScoutFmt"); if(fmt) fmt.textContent = "["+T("형식 버전 ","format version ")+sp.version+"]\\n"+sp.directive+"\\n\\n"+(sp.notes||[]).join("\\n");
    });
    // 정본 반영 후에만 성공/만료 잠금(refillWait) 해제(5차 지적 1) — 3트랙이면 정찰 필드(bScout)까지 정본이
    // 확인돼야 한다(scoutPrompt 판독 실패 상태에서 4번째 필드 미확인 채 저장을 열지 않음 — 6차 지적 4).
    // 무폴더 창(d.workspace 없음)은 scoutPrompt가 산출되지 않으므로 예외(7차 지적 1: 전역 3트랙 계약에서
    // 영구 잠금 교착 — bScout 자체가 이 창의 저장 대상이 아님). 판독 불신(baseCanon=false) 동안은 해제 보류.
    const scoutSettled = !(d.contract && d.contract.scoutMode === "on") || !!d.scoutPrompt || !d.workspace;
    if (d.baseDirective && !holdB && scoutSettled && baseCanon) {
      if (baseM.fill().act === "unlock") { baseInputLock(false); reportCardDirty(); }
    }
    // 런타임 라이브러리 없으면 저장/복원이 무효 → 거짓 성공 방지: 버튼 비활성 + 경고(점2 수정).
    // baseM 잠금도 OR(5차 부수) — 저장·재렌더 대기 중 state 푸시가 잠금을 풀어 보이게 하던 표시 회귀 차단.
    // 되돌리기는 응답 대기(saving)에만 잠금 — refillWait의 복구 수단(6차 지적 1).
    // 판독 불신(!baseCanon) 동안 저장·복원도 차단(8차 지적 2): 저장기는 기존 파일을 신뢰 판독 없이 덮거나
    // 삭제하므로, 손상 증거·기존 설정을 잃는 fail-open이 된다 — 안내('저장 보류')와 실동작 일치.
    const baseOk = d.baseAvailable !== false;
    if ($("saveB")) $("saveB").disabled = !baseOk || baseM.locked() || !baseCanon;
    if ($("resetB")) $("resetB").disabled = !baseOk || baseM.locked() || !baseCanon;
    if ($("revertB")) $("revertB").disabled = baseM.saving();
    if (!baseOk){ const ov=$("baseOv"); if(ov) ov.textContent = T("· ⚠ 런타임 라이브러리를 찾을 수 없어 편집 불가","· ⚠ runtime library not found — editing disabled"); const sb=$("savedB"); if(sb) sb.textContent=""; }
    });
    // 히어로 연결 상태 시각화
    const linked = !!d.linkedId && (!(d.contract&&d.contract.harnessMode==="codex-codex") || (!!d.implementerId && d.implementerId!==d.linkedId));
    $("linkViz").className = "link" + (linked ? " on" : "") + (linked&&d.verifierSource==="shared"?" shared":"");
    $("linkEmo").textContent = "●"; // 색은 .link.on .emo가 처리(연결=초록/미연결=회색)
    $("linkState").textContent = linked ? (d.verifierSource==="shared"?T("Claude 모드 검증 공유","Shared Claude-mode verifier"):d.verifierSource==="dedicated"?T("전용 검증 연결","Dedicated verifier"):T("연결됨","Linked")) : T("연결 없음","Not linked");
    // 두뇌 '실제 답' 정보 줄 — 표시 문구는 확장이 완성해 보냄(웹뷰는 그대로 게시). 없어도 렌더는 계속(널 가드).
    var baCc = $("ccActualRo"), baCx = $("cxActualRo"), baSc = $("scoutActualRo"), baD = d.brainActual || {};
    if (baSc) baSc.textContent = baD.scout || "";
    if (baCc) baCc.textContent = d.contract&&d.contract.harnessMode==="codex-codex"
      ? (d.implementerId ? T("실제 답: ","actual: ") + ((d.implementerModelCurrent||T("미상","unknown"))+T(" · 생각강도 "," · reasoning ")+(d.implementerEffortCurrent||T("미상","unknown"))+(d.implementerActualAge?" · "+d.implementerActualAge:"")) : T("구현 세션 미연결","implementer session not linked"))
      : (baD.cc ? T("실제 답: ","actual: ") + baD.cc : "");
    if (baCx) baCx.textContent = baD.cx ? T("실제 답: ","actual: ") + baD.cx : "";
    // statusline: 검증 모드 배지 + 연결 요약
    const st = $("status"); st.replaceChildren();
    const vm = (d.contract && (d.contract.harnessMode==="codex-codex" ? d.contract.codexVerifyMode : d.contract.verifyMode)) || "off"; // 현재 운용 모드의 슬롯 스위치(분리 2026-07-15)
    const vmTxt = (UI_EN ? {off:"verify off", code:"verify on code change", plancode:"verify on plan+code", always:"verify every turn"} : {off:"검증 꺼짐", code:"코드 변경 시 검증", plancode:"플랜+코드 검증", always:"모든 턴 검증"})[vm] || vm;
    st.appendChild(el("span","badge b-"+vm, vmTxt));
    if (d.workspace) st.appendChild(el("span","wschip", d.workspace));
    if (!d.workspace) st.appendChild(el("span","muted",T("· 워크스페이스가 열려있지 않음","· no workspace open")));
    else if (linked) {
      st.appendChild(el("span","muted","· " + (d.linkedSnippet || T("(주제 미상)","(topic unknown)"))));
      st.appendChild(el("span","id", d.linkedId));
    } else {
      st.appendChild(el("span","muted",T("· 아래에서 Codex 세션을 골라 연결 (미연결 시 ask는 보고만)","· pick a Codex session below to link (unlinked ask only reports)")));
    }
    const cws = $("cwsLabel"); if (cws) cws.textContent = d.workspace ? (T("검증 세션 선택 → ","verifier selection → ") + d.workspace + T(" 에 연결","")) : T("열린 워크스페이스 없음","no workspace open");
    safe(function(){
      const cc=d.contract&&d.contract.harnessMode==="codex-codex";
      const vi=$("verifierInheritance"), vt=$("verifierInheritanceText"), vr=$("resetModeVerifier");
      const mi=$("modelInheritance"), mt=$("modelInheritanceText"), mr=$("resetModeModel");
      if(vi){vi.style.display=cc?"":"none";if(cc&&vt){
        if(d.verifierSource==="dedicated")vt.textContent=T("Codex↔Codex 전용 검증 세션을 사용 중입니다. 구현 세션과는 다른 세션입니다.","Using a dedicated Codex↔Codex verifier, distinct from the implementer.");
        else if(d.verifierSource==="shared")vt.textContent=T("Claude Code↔Codex와 동일한 검증 세션을 공유 중입니다(기본값). 원하면 아래에서 다른 기존 세션을 전용 검증자로 선택할 수 있습니다.","Sharing the same verifier as Claude Code↔Codex (default). You may choose another existing session below as a dedicated verifier.");
        else vt.textContent=T("Claude 모드에 검증 세션이 없어 상속할 연결이 없습니다. 아래에서 기존 검증 세션을 선택하세요.","Claude mode has no verifier to inherit. Choose an existing verifier below.");
      }if(vr)vr.style.display=cc&&d.verifierSource==="dedicated"?"":"none";}
      if(mi){mi.style.display=cc?"":"none";if(cc&&mt)mt.textContent=d.modelPrefInherited
        ? T("검증 모델·추론강도는 Claude 모드 설정을 상속 중입니다. 여기서 저장하면 Codex↔Codex 전용 설정으로 분리됩니다.","Verifier model and reasoning inherit the Claude-mode settings. Saving here creates a Codex↔Codex-specific override.")
        : T("Codex↔Codex 전용 검증 모델·추론강도를 사용 중입니다.","Using Codex↔Codex-specific verifier model and reasoning settings.");
      if(mr)mr.style.display=cc&&!d.modelPrefInherited?"":"none";}
    });

    // 브릿지 판 어긋남 배너(D-2026-09-19-bridge-stale-banner): 이 창이 캐시한 브릿지 모듈이 디스크 판보다 오래됐으면
    // 원인과 조치(창 다시 로드)를 화면이 직접 말한다 — 재로드 전의 '기록을 읽지 못함'은 손상 단정이 아니라 판독 불확실.
    safe(function(){
      const bb=$("bridgeStaleBanner"); if(!bb) return;
      const bs=d.bridgeStale||null;
      if(!bs||!bs.stale){ bb.style.display="none"; bb.replaceChildren(); return; }
      bb.replaceChildren(); bb.style.display="";
      const sp=document.createElement("span");
      sp.textContent=T("브릿지가 갱신됐어요 — 이 창은 아직 이전 판으로 읽고 있어요. 지금 보이는 상태(특히 '기록을 읽지 못함')는 창을 다시 로드한 뒤에 확정돼요.","The bridge files were updated — this window is still reading with the previous version. What you see now (especially 'could not read records') is only certain after a reload.")+" ("+(bs.changed||[]).slice(0,3).join(", ")+")";
      bb.appendChild(sp);
      const rb=document.createElement("button"); rb.type="button"; rb.className="secondary"; rb.style.cssText="margin-left:8px;font-size:11px;padding:2px 8px";
      rb.textContent=T("창 다시 로드","Reload window");
      rb.addEventListener("click", function(){ rb.disabled=true; vscode.postMessage({type:"reloadWindow"}); });
      bb.appendChild(rb);
    });

    // 무결성 경보 배너: 미확인 error 이벤트(예: 검증 미완)를 빨강으로 보이고 '확인함'으로 해제.
    safe(function(){
    const ib = $("integrityBanner");
    if (ib) {
      const iev = (d.integrity||[]).filter(function(e){return e && !e.ack && (e.severity==="error"||e.severity==="warning");});
      if (!iev.length) { ib.style.display="none"; ib.replaceChildren(); ib.className="integrity"; }
      else {
        const errEvs = iev.filter(function(e){return e.severity==="error";});
        const nFail = errEvs.filter(function(e){return e.kind==="verdict-nonclean";}).length; // Codex 결론 '실패' = 빨강(대시보드 칩과 일치)
        const nSession = errEvs.filter(function(e){return e.kind==="session-missing";}).length; // 연결 세션 없음 = 빨강(ack 아닌 '연결'로만 해소)
        const nHook = errEvs.filter(function(e){return e.kind==="codex-hook-missing";}).length; // C-C 구현 훅 미작동 = 빨강(heartbeat로만 해소)
        const nIncomplete = errEvs.length - nFail - nSession - nHook; // 검증 미완 — 검증 자체가 안 일어난 미검증 턴(빨강·ack 필요)
        const warnEvs = iev.filter(function(e){return e.severity==="warning";});
        const nVerdict = warnEvs.filter(function(e){return e.kind==="verdict-nonclean";}).length; // 보류·불가(실패는 빨강으로 분리)
        const nMissing = warnEvs.filter(function(e){return e.kind==="verdict-missing";}).length; // 판정 표지 누락(통과 아님과 구분)
        const nDrift = warnEvs.filter(function(e){return e.kind==="brain-drift";}).length; // 두뇌 설정(모델/추론) 어긋남 — 검증과 별개 라벨
        const nMachine = warnEvs.filter(function(e){return e.kind==="machine-verdict";}).length; // P-12 2c 기계 판독 강등·정정 — 판정 계열(근거 의심과 구분)
        const nEnrich = warnEvs.filter(function(e){return e.kind==="enrich-parked"||e.kind==="enrich-quarantined";}).length; // 자동 보강 알림(멈춤·장부 격리) — 근거 의심과 구분
        const nHookChk = warnEvs.filter(function(e){return e.kind==="codex-hook-missing";}).length; // [2026-10-11] 훅 신뢰 첫 확인 중(노랑) — 근거 의심과 구분
        const nClsUnd = warnEvs.filter(function(e){return e.kind==="classify-undecided";}).length; // [⑤ 3단계] 넘겨받은 분류 결과를 판단하지 않은 채 끝난 차례 — 근거 의심과 구분
        const nHelper = warnEvs.filter(function(e){return e.kind==="claude-helper-old";}).length; // [AFTER-0.1.104-FIXES 설계 A-1] 도우미가 쓰는 Claude Code 가 오래됨 — 근거 의심과 구분
        const nEvid = warnEvs.length - nVerdict - nMissing - nDrift - nMachine - nEnrich - nHookChk - nClsUnd - nHelper; // 근거(evidence-*) 계열
        const errParts = [];
        if (nFail) errParts.push(T("검증 실패 "+nFail+"건","verify failed "+nFail)); // 빨강 — Codex 결론이 통과 아님(실패)
        var nSessImpl = errEvs.filter(function(e){return e.kind==="session-missing" && e.sig==="session-missing:implementer";}).length; // [2026-10-09] 구현 세션 고정 전(검증 세션은 있음)을 '세션 없음'으로 뭉뚱그리지 않음
        if (nSession) errParts.push(nSessImpl===nSession ? T("구현 Codex 세션 고정 전 "+nSession+"건","Codex implementer not pinned yet "+nSession) : T("Codex 세션 없음 "+nSession+"건","no Codex session "+nSession)); // 빨강 — 연결된 세션 없음(연결되면 자동 사라짐·확인함으론 안 사라짐)
        if (nHook) errParts.push(T("Codex 구현 훅 미작동 "+nHook+"건","Codex implementer hook inactive "+nHook));
        if (nIncomplete) errParts.push(T("검증 미완 "+nIncomplete+"건","unverified "+nIncomplete)); // 빨강 — 검증 자체가 안 일어남
        const warnParts = [];
        if (nHookChk) warnParts.push(T("Codex 훅 확인 중 — 끝나기 전엔 모든 턴 검증이 보장되지 않음","Checking Codex hooks — verify-every-turn not guaranteed until done")); // 노랑 — 확인이 끝나면 사라지거나 빨강으로 바뀜
        if (nClsUnd) warnParts.push(T("사용자 말 분류 결과 판단 없이 끝난 차례 "+nClsUnd+"건","turn(s) ended without deciding user-words results "+nClsUnd));
        if (nHelper) warnParts.push(T("도우미가 쓰는 Claude Code 오래됨 "+nHelper+"건","helper Claude Code outdated "+nHelper)); // 노랑 — 업데이트하면 다음 실행에서 사라짐 // 노랑 — 다음 사람의 차례에 한 번 더 넘어감
        if (nVerdict) warnParts.push(T("Codex 보류·불가 "+nVerdict+"건","Codex hold/unable "+nVerdict)); // 노랑 — 통과도 실패도 아닌 보류/불가/정보부족
        if (nMissing) warnParts.push(T("판정 표지 없음 "+nMissing+"건","no verdict line "+nMissing)); // 마지막 '검증:' 줄 없음 → 색 표시 빔
        if (nMachine) warnParts.push(T("기계 판독 강등·정정 "+nMachine+"건","machine reading demoted/corrected "+nMachine)); // 지적 블록↔판정 불일치(근거 의심 아님 — 2차 [주의])
        if (nEvid) warnParts.push(T("근거 의심 "+nEvid+"건","evidence doubt "+nEvid)); // 인용 근거가 파일/라인과 안 맞음
        if (nEnrich) warnParts.push(T("자동 보강 알림 "+nEnrich+"건","auto-enrich notices "+nEnrich)); // 멈춤·장부 격리 등(대시보드 '자동 보강' 줄 참조)
        if (nDrift) warnParts.push(T("두뇌 설정 어긋남 "+nDrift+"건","brain setting drift "+nDrift)); // 모델/추론 계열 불일치(설정 미적용 가능 — 검증과 무관)
        const errStr = errParts.join(" · ");
        const warnStr = warnParts.join(" · ");
        ib.replaceChildren();
        ib.className = "integrity" + (errEvs.length ? " err" : " warn"); // 빨강(실패/미완) 있으면 빨강 테두리, 아니면 노랑
        const ih = el("div","ih");
        const head = T("검증 무결성 경보 — ","Verification integrity alert — ") + [errStr, warnStr].filter(Boolean).join(" · "); // 빨강·노랑 라벨을 순서대로(빨강 먼저)
        ih.appendChild(el("span", null, head));
        const ackable = iev.filter(function(e){return e.kind!=="session-missing"&&e.kind!=="codex-hook-missing";}); // 상태형 경보는 실제 복구로만 해소
        if (ackable.length) {
          const ack = el("button","secondary",T("확인함 ✓","Acknowledged ✓"));
          ack.addEventListener("click", function(){ vscode.postMessage({type:"ackIntegrity", ids: ackable.map(function(e){return e.id;})}); }); // 보이는(이 창) ack 가능 경보만 확인 — 다른 창 것 안 지움
          ih.appendChild(ack);
        } else {
          ih.appendChild(el("span","muted",T("원인을 복구하면 사라져요 (확인으론 안 닫혀요)","clears when the underlying problem is fixed (cannot be dismissed)")));
        }
        if (iev.some(function(e){return e.kind==="bridge-drift";})) { // 혼합 설치 드리프트 — 1클릭 복구(백업 후 확장 세대로)
          const sync9 = el("button","secondary",T("실행부 맞추기(백업 후 갱신)","Sync runtime (backup first)"));
          sync9.style.marginLeft = "8px";
          sync9.addEventListener("click", function(){ vscode.postMessage({type:"syncBridge"}); });
          ih.appendChild(sync9);
        }
        if (iev.some(function(e){return e.sig==="session-missing:blocked";})) { // 자동 생성이 멈춤 → GitHub 이슈로 안내(클릭 시 외부 브라우저)
          const gh = el("a","muted",T("🔗 GitHub에 문제 신고","🔗 Report on GitHub"));
          gh.setAttribute("href","https://github.com/kimbyungsu/codex-peek/issues");
          gh.style.marginLeft = "8px";
          ih.appendChild(gh);
        }
        ib.appendChild(ih);
        // 재확인 원천 불가 표시(보관함 채택 2026-08-11): 인용 파일 전부가 검증 범위 밖(no-dispatch)인 근거의심은
        // 자동 해소가 없음을 그 줄에서 바로 알린다 — 같은 상태 푸시의 재확인 뷰(ndEventIds·상한 전 전량)와 결속.
        const nd9 = {}; ((d.challenges && d.challenges.ndEventIds) || []).forEach(function(x){ nd9[x] = true; });
        const ul = el("ul");
        iev.slice(-6).forEach(function(e){
          const li = el("li");
          li.appendChild(el("span","sevdot " + (e.severity==="error"?"err":e.severity==="info"?"info":"warn"))); // info=정보 등급(읽기 흔적 · 경보 아님)
          li.appendChild(document.createTextNode(e.detail || e.kind || T("무결성 신호","integrity signal")));
          if (e.kind === "evidence-unseen" && e.id && nd9[e.id]) li.appendChild(el("span","muted"," — " + T("재확인 불가 항목(인용 파일이 검증 범위 밖이라 자동 해소 없음 · '확인함'으로 정리)","recheck not possible (cited files outside the verifiable scope — no auto-clear · resolve via 'Acknowledged')")));
          if (e.ts) li.appendChild(el("span","when","  ("+new Date(e.ts).toLocaleString()+")"));
          ul.appendChild(li);
        });
        ib.appendChild(ul); ib.style.display="";
      }
    }
    });

    // 검증 진행 스트립: 라이브 단계가 있으면 [Claude]⟷[Codex] 방향+활성 박스+단계칩. (완료/대기면 숨김)
    safe(function(){
    const ls = $("liveStrip");
    if (ls) {
      const lv = d.live;
      if (!lv || lv.key === "done") { ls.style.display="none"; }
      else {
        const toCodex = (lv.key === "codex-req" || lv.key === "codex-gen");
        const toClaude = (lv.key === "rejudge");
        $("lsArrow").textContent = toCodex ? T("▶▶▶ 검증중","▶▶▶ verifying") : toClaude ? T("반영중 ◀◀◀","applying ◀◀◀") : "⟷";
        $("lsArrow").className = "lsarrow " + (toCodex ? "tocodex" : toClaude ? "toclaude" : "");
        $("lsClaude").className = "lsbox claude" + ((lv.key==="claude"||toClaude) ? " on" : "");
        $("lsCodex").className = "lsbox codex" + (toCodex ? " on" : "");
        const sg = $("lsStage"); sg.replaceChildren();
        sg.appendChild(el("span","lschip "+lv.key, lv.label + (lv.round>1 ? T(" · "+lv.round+"라운드"," · round "+lv.round) : "")));
        ls.style.display="";
      }
    }
    });

    const conv = $("conv"); conv.replaceChildren();
    if (!d.linkedId) conv.appendChild(el("div","card muted",T("아직 연결된 Codex 세션이 없어요. 아래에서 세션을 연결하면, 구현↔검증으로 실제 주고받은 대화가 여기에 그대로 표시됩니다(눈으로 검증 확인).","No Codex session linked yet. Link one below and the actual implement↔verify exchange shows here (verify with your own eyes).")));
    else if (!d.turns.length) conv.appendChild(el("div","card muted",T("연결됨 — 아직 주고받은 대화가 없습니다(또는 세션 파일을 못 찾음).","Linked — no exchange yet (or the session file was not found).")));
    else {
      if (d.turnsTrimmed) conv.appendChild(el("div","card muted",T("대화가 매우 길어 오래된 턴 일부가 보관 상한(메시지 4,000개)으로 절삭됐습니다 — 설정한 턴 수보다 적게 보일 수 있고, 보존된 최근 턴은 아래에 전부 표시됩니다.","This conversation is very long, so some oldest turns were dropped by the retention cap (4,000 messages) — fewer turns than configured may appear; everything retained is shown below.")));
      if (d.turnsInnerTrimmed) conv.appendChild(el("div","card muted",T("가장 오래된 표시 턴이 매우 길어, 그 턴 '내부'의 오래된 Codex 답변 일부가 보관 상한으로 생략됐습니다(사용자 메시지와 최신 답변은 보존).","The oldest visible turn is very long, so some of the oldest Codex replies inside that turn were omitted by the retention cap (the user message and latest replies are kept).")));
      d.turns.forEach((t, tIdx9) => {
        const wrap = el("div","turn");
        if (t.user) wrap.appendChild(userBubble(t, (d.turnsStart||0)+tIdx9)); // 주입 지침 접힘 말풍선 — 키의 턴 순번은 '전체 대화 기준'(3차 blocker: 최근 N턴 창이 밀려도 전역 순번 불변 → 펼침 유지)
        let body=null, more=null, ckey=null;
        if (t.assistant.length){
          const txt = t.assistant.join("\\n\\n");
          const vd = t.verdict || null; // 호스트가 extractVerdict로 계산해 넘긴 '마지막 결론'(첫 줄 추측 아님)
          // 4단계: 통과(초록)/통과·보완(노랑)/결론 보류(주황)/실패(빨강). '통과·보완'은 보류와 분리(엄연히 통과).
          const vmap = UI_EN ? {"pass":["pass","verified: pass"],"pass-notes":["notes","pass (notes)"],"inconclusive":["inconc","inconclusive"],"fail":["fail","verify failed"]} : {"pass":["pass","검증 통과"],"pass-notes":["notes","통과·보완"],"inconclusive":["inconc","결론 보류"],"fail":["fail","검증 실패"]};
          const vinfo = vd ? vmap[vd] : null;
          const v = el("div", "vmsg" + (vinfo ? " " + vinfo[0] : ""));
          const head = el("div","vhead");
          head.appendChild(el("span","vname","Codex"));
          if (vinfo) head.appendChild(el("span","vchip " + vinfo[0], vinfo[1]));
          v.appendChild(head);
          ckey = convKey(t); // 내용 기반 안정 키(완료된 답변은 내용 불변 → 재렌더돼도 같은 키로 매칭)
          body = el("div","vbody clip", txt);
          v.appendChild(body);
          more = el("button","more",T("펼치기 ▾","Expand ▾"));
          more.addEventListener("click", () => {
            const clipped = body.classList.toggle("clip");
            more.textContent = clipped ? T("펼치기 ▾","Expand ▾") : T("접기 ▴","Collapse ▴");
            if (clipped) expandedConv.delete(ckey); else expandedConv.add(ckey); // 펼침/접힘을 기억(다시 접기 전까지 유지)
          });
          v.appendChild(more);
          wrap.appendChild(v);
        }
        conv.appendChild(wrap);
        if (body && more && body.scrollHeight <= body.clientHeight + 2){ body.classList.remove("clip"); more.style.display = "none"; }
        else if (body && more && expandedConv.has(ckey)){ body.classList.remove("clip"); more.textContent = T("접기 ▴","Collapse ▴"); } // 사용자가 펼쳐둔 긴 답변은 재렌더 후에도 펼친 채 유지
      });
    }
    const mkRow = (c, hidden) => {
      const row = el("div","cand" + ((c.linked||c.implementer)?" linked":"") + (c.linked&&c.verifierSource==="shared"?" shared":""));
      const left = el("div");
      const idline = el("div","id", c.id + ((c.linked||c.implementer)?"  ":""));
      if (c.implementer) idline.appendChild(el("span","star",T("★구현 · 현재 대화 자동 고정","★implementer · current conversation auto-pinned")));
      if (c.linked) idline.appendChild(el("span","star",c.verifierSource==="shared"?T("★검증 · Claude 모드와 동일","★verifier · same as Claude mode"):c.verifierSource==="dedicated"?T("★전용 검증","★dedicated verifier"):T("★검증","★verifier")));
      left.appendChild(idline);
      left.appendChild(el("div","muted", c.when + " · " + c.snippet));
      row.appendChild(left);
      const acts = el("div","cacts");
      if (hidden){
        const r=el("button","secondary",T("복원","Restore")); r.setAttribute("data-restore", c.id); acts.appendChild(r);
        const p=el("button","secondary del",T("삭제","Delete")); p.title=T("영구 삭제 (대화 파일이 지워지며 되돌릴 수 없음)","Permanently delete (removes the conversation file · irreversible)"); p.setAttribute("data-purge", c.id); acts.appendChild(p);
      } else {
        if (harnessMode==="codex-codex"){
          if(!c.linked&&!c.implementer){const bv=el("button","secondary",T("전용 검증으로 교체","Use as dedicated verifier"));bv.setAttribute("data-relink",c.id);acts.appendChild(bv);}
        } else if (!c.linked){ const b=el("button",null,T("검증 연결","Link verifier")); b.setAttribute("data-relink", c.id); acts.appendChild(b); }
        const x=el("button","secondary del",T("숨김","Hide")); x.title=T("목록에서 숨기기 (원본 파일은 보존 · 복원 가능)","Hide from list (file preserved · restorable)"); x.setAttribute("data-del", c.id); acts.appendChild(x);
      }
      row.appendChild(acts);
      return row;
    };
    const cs = $("cands"); cs.replaceChildren();
    d.candidates.forEach((c) => cs.appendChild(mkRow(c, false)));
    if (!d.candidates.length && d.sessionDiag) {
      const g = d.sessionDiag;
      const box = el("div","card");
      box.style.cssText = "border-left:3px solid var(--vscode-inputValidation-warningBorder,#c90);background:var(--vscode-inputValidation-warningBackground,rgba(204,153,0,0.12));font-size:12px;line-height:1.7";
      box.appendChild(el("div","", T("⚠ 찾은 Codex 세션이 없습니다 — 지금 이 위치를 보고 있어요:","⚠ No Codex sessions found — currently looking at:")));
      const line = (label,val,note) => { const r=el("div"); r.appendChild(el("span","muted",label)); r.appendChild(el("code","",val)); if(note) r.appendChild(el("span","muted"," "+note)); box.appendChild(r); };
      line(T("세션 폴더: ","sessions dir: "), g.sessionsDir, g.sessionsExists ? T("(있음·비어있음)","(exists · empty)") : T("(폴더 없음)","(missing)"));
      line("Codex home: ", g.home, T("(출처: ","(source: ")+g.source+")");
      line(T("codex 실행파일: ","codex binary: "), g.codexBin, "");
      box.appendChild(el("div","muted",T("여기에 당신의 Codex 대화가 없다면, codex가 세션을 다른 곳에 저장하는 것입니다. 터미널에서 'codex doctor'의 CODEX_HOME과 위 경로를 비교해, 다르면 설정 codexBridge.codexPath(또는 환경변수 CODEX_HOME)로 맞춰 주세요.","If your Codex conversations are not here, codex stores sessions elsewhere. Compare CODEX_HOME from codex doctor in a terminal with the path above; if different, set codexBridge.codexPath (or the CODEX_HOME env var).")));
      cs.appendChild(box);
    }
    // 숨긴 세션: 접힌 채로, 개수 토글로 펼침 (원본은 지우지 않음)
    const hw = $("hiddenWrap"); hw.replaceChildren();
    if (d.hiddenCandidates && d.hiddenCandidates.length){
      const n = d.hiddenCandidates.length;
      const tg = el("button","linklike",T("숨긴 세션 "+n+"개 보기","Show "+n+" hidden sessions")); tg.id="hiddenToggle";
      const box = el("div"); box.id="hiddenList"; box.style.display="none";
      d.hiddenCandidates.forEach((c) => box.appendChild(mkRow(c, true)));
      hw.appendChild(tg); hw.appendChild(box);
    }
    // 두뇌 설정(모델·생각강도): 현재값 보기 + 저장된 선택 반영(미저장 편집은 보존). 옵션은 계정 캐시 기반.
    AVAIL = d.availModels || [];
    const cw=$("mCacheWarn"); if(cw){ cw.textContent=d.modelsCacheNote||""; cw.style.display=d.modelsCacheNote?"":"none"; }
    const nameOf=(slug)=>{ const m=AVAIL.find((x)=>x.slug===slug); return m?m.name:(slug||""); };
    const effLabel=(e)=>RSKO[e]||(e||T("미상","unknown"));
    $("mCur").textContent = d.linkedId ? ((nameOf(d.modelCurrent)||T("미상","unknown"))+T(" · 생각강도 "," · reasoning ")+effLabel(d.effortCurrent)) : T("연결된 세션 없음","no linked session");
    // 모델 선택 = <select> 드롭다운(항상 전체 목록). 옛 <input list=datalist>는 입력값으로 후보를 필터해서
    // 저장된 모델이 채워지면 그 모델만 보이는 버그가 있었음 → select로 교체(전체가 늘 보임).
    const sel=$("mModel");
    const prevModelVal = sel.value; // ★ replaceChildren가 select 값을 ""로 리셋하므로, dirty 비교·복원용으로 먼저 보관
    sel.replaceChildren();
    const addOpt=(v,t)=>{ const o=document.createElement("option"); o.value=v; o.textContent=t; sel.appendChild(o); };
    addOpt("", T("(코덱스 기본값)","(Codex default)"));
    const opts = AVAIL.length ? AVAIL.map((m)=>({v:m.slug,t:m.name})) : (d.knownModels||[]).map((s)=>({v:s,t:s}));
    opts.forEach(({v,t})=> addOpt(v, (t&&t!==v) ? (t+" ("+v+")") : v));
    const savedM = d.modelPref||"";
    if(savedM && !opts.some((o)=>o.v===savedM)) addOpt(savedM, savedM+T(" (저장된 값 · 현재 목록에 없음)"," (saved · not in current list)")); // 목록 밖 저장값 보존(조용히 안 바뀌게)
    const firstM=(appModel===null), pRS=appRS, pModel=appModel;
    appRS=d.reasoningPref||""; appModel=d.modelPref||"";
    // dirty 비교는 'replaceChildren 전 값(prevModelVal)'으로 — 안 그러면 select가 ""로 리셋돼 늘 dirty 오판.
    const mDirty=!firstM && ((curRS!==pRS) || (prevModelVal!==(pModel||"")));
    if(firstM || !mDirty){ curRS=appRS; sel.value=appModel; } // 편집 중 아니면 저장값 표시(복원)
    else { sel.value=prevModelVal; } // 편집 중이면 사용자가 고르던 값 되돌림(replaceChildren 리셋 보정)
    renderReasonButtons($("mModel").value.trim());  // 현재 모델 기준 생각강도 버튼(내부에서 curRS 하이라이트/검증)
    const vt=$("vtMin"); if(vt && document.activeElement!==vt) vt.value = d.verifyTimeoutMin || 8; // 편집 중이 아니면 저장값 표시
    // (코덱스 드리프트 인라인 경고 제거됨 — 모델/생각강도 어긋남은 상태바/배너 무결성 경고(brain-drift, 확인 가능)로 일원화. computeState의 syncBrainDriftFor가 cx-model/cx-effort 계산.)
    // (Claude 두뇌 카드 렌더도 제거됨 — 동일하게 상태바 drift(무결성 채널)로 이동.)
    // 스크롤 복원(②의 나머지 반쪽): 재구성이 끝나 높이가 돌아온 시점에 캡처 좌표로 되돌린다. 명시 이동
    // (scrollIntoView smooth)은 비동기 애니메이션이라 이 동기 복원 뒤에도 제 목표로 진행 — 충돌 없음.
    safe(function(){ if (d.uiTheme && d.uiTheme !== curTheme) applyTheme(d.uiTheme); }); // 다른 창의 테마 변경 동기화(같은 전역 파일)
    safe(function(){ renderOverview(d); }); // [UI 개편 2차] 개요 패널 — 같은 상태 푸시 재조립
    safe(function(){ renderRulesFlow(d); }); // [§B3 · D4] 수칙 흐름 4칸(개요)
    safe(function(){ renderRulesMap(d); }); // [2026-10-18] 한눈에 보기 수칙 줄 + 고급설정 '이 프로젝트에서 쓰는 곳'
    safe(function(){ if (Math.abs(window.scrollY - keepY) > 1) window.scrollTo(0, keepY); });
  });
  // 부팅 자가 치유(3요원 조사 합의): 이 화면은 원래 스스로 데이터를 요청하지 않아(push 전용), 초기 post가 어떤 이유로든
  // 유실되면 다음 poll까지 빈/낡은 화면이 남았다. 로드 직후 1회 refresh를 보내 어떤 경로로 살아난 패널이든 즉시 당겨온다.
  vscode.postMessage({type:"refresh"});
</script></body></html>`;
  }
}

function getNonce(): string {
  const p = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let t = "";
  for (let i = 0; i < 32; i++) t += p.charAt(Math.floor(Math.random() * p.length));
  return t;
}

function readTextSafe(f: string): string {
  try {
    return fs.readFileSync(f, "utf8").trim();
  } catch {
    return "";
  }
}

// '사용자가 실제 쓰는 codex' 실행파일 경로를 정한다.
//  1) 설정 codexBridge.codexPath (직접 지정) — 최우선
//  2) 설치된 Codex 제공 확장(openai.chatgpt 등) 내부의 codex 실행파일 — vscode API로 위치 확인
//     (포터블/설치형·버전 폴더 변경에 안 깨짐). 우리 확장(codex-bridge/usage)은 제외.
// 못 찾으면 undefined → 브릿지가 PATH 의 codex 로 폴백.
function resolveCodexPathForBridge(): string | undefined {
  const configured = vscode.workspace.getConfiguration("codexBridge").get<string>("codexPath", "").trim();
  if (configured && fs.existsSync(configured)) return configured;
  const exe = process.platform === "win32" ? "codex.exe" : "codex";
  for (const ext of vscode.extensions.all) {
    const id = ext.id.toLowerCase();
    if (!/chatgpt|codex/.test(id) || /codex-bridge|codex-usage/.test(id)) continue; // 형제 codex만
    const binRoot = path.join(ext.extensionPath, "bin");
    try {
      for (const plat of fs.readdirSync(binRoot)) {
        const cand = path.join(binRoot, plat, exe);
        if (fs.existsSync(cand)) return cand;
      }
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

// 위 결과를 ~/.codex-bridge/codex-bin.txt 에 기록(브릿지 훅이 읽음). 확장 활성화·설정변경마다 갱신.
// → 자동추적: 버전업/포터블↔설치형 전환에도 항상 현재 위치. 못 찾으면 파일을 지워 PATH 폴백.
function syncCodexBin(): void {
  const f = path.join(BRIDGE_DIR,"codex-bin.txt");
  const found = resolveCodexPathForBridge();
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (found) {
      if (readTextSafe(f) !== found) atomicWrite(f, found);
    } else if (fs.existsSync(f)) {
      fs.rmSync(f, { force: true });
    }
  } catch {
    /* ignore */
  }
}

// [도우미 판 따라가기 · 2026-10-17] 이 창에 올라온 Claude Code 확장의 실행 파일 위치를 ~/.codex-bridge/claude-bin.txt 에 기록(도우미 실행기가 읽음).
// 훅 쪽 기록이 판 전환을 따라가지 못해(src/claude-bundle.ts 머리말) 업데이트·되돌리기 뒤 창을 다시 불러오면 여기서 새 위치로 맞춘다.
// 확장 활성화·확장 목록 변경마다. 못 찾으면 기존 기록을 그대로 둔다.
function syncClaudeBin(selfId: string): void {
  try {
    const exts = vscode.extensions.all.map((e) => ({ id: e.id, extensionPath: e.extensionPath, isActive: e.isActive }));
    syncClaudeBinFrom(exts, { file: path.join(BRIDGE_DIR, "claude-bin.txt"), selfId, platform: process.platform, arch: process.arch, exists: (p) => fs.existsSync(p), io: { read: readTextSafe, write: atomicWrite } });
  } catch {
    /* 기록 실패=도우미가 기존 기록·다음 후보로 */
  }
}

// V11: codex가 실제 쓰는 home을 'codex doctor'로 1회 탐지 → codex-home.txt 기록 + 메모리 SESSIONS_DIR 갱신.
// 브릿지(codex-home.txt 읽음)와 대시보드가 같은 세션 폴더를 보게 한다. 못 찾으면(또는 PATH-only codex) 스킵·폴백.
function syncCodexHome(onDone: (changed: boolean) => void): void {
  let done = false;
  const finish = (c: boolean) => { if (done) return; done = true; onDone(c); };
  const codex = resolveCodexPathForBridge();
  // [갭 수정] 설정·형제확장에서 codex를 못 찾아도 PATH의 codex로 doctor 시도(브릿지 resolveCodex의 PATH 폴백과 대칭).
  // → standalone codex CLI(확장 없이 PATH 설치) 사용자도 home(세션폴더)을 자동 탐지한다. PATH에도 없으면 spawn 실패→finish(false).
  const usePath = !codex;
  // .js codex는 node 래핑 필요. 확장은 electron이라 process.execPath가 node가 아님(Code.exe) →
  // ELECTRON_RUN_AS_NODE=1로 electron을 node처럼 띄워 codex.js doctor 실행(VS Code 확장 표준 기법, node PATH 불요).
  const isJs = !usePath && /\.js$/i.test(codex);
  const useShell = usePath || (!isJs && /\.(cmd|bat)$/i.test(codex)); // PATH codex는 win .cmd/PATHEXT 해석 위해 shell 경유
  const file = usePath ? "codex" : (isJs ? process.execPath : codex);
  const args = !usePath && isJs ? [codex, "doctor"] : ["doctor"];
  const opts: any = { windowsHide: true, shell: useShell };
  if (!usePath && isJs) opts.env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  let out = "";
  try {
    const cp = spawn(file, args, opts);
    // [보완] timeout/kill — PATH의 임의 codex doctor가 멈춰도 finish가 불려 렌더가 지연되지 않게(브릿지 detectCodexHome 30초와 대칭).
    const killer = setTimeout(() => { try { cp.kill(); } catch { /* ignore */ } finish(false); }, 30000);
    cp.stdout?.on("data", (d) => (out += d.toString()));
    cp.stderr?.on("data", (d) => (out += d.toString()));
    cp.on("error", () => { clearTimeout(killer); finish(false); });
    cp.on("close", () => {
      clearTimeout(killer);
      if (done) return; // timeout이 먼저 finish(false)했으면 close 본문(파싱·home 기록·watcher 갱신)은 건너뜀(경합 방어 — finish의 done 가드 밖이라 별도 필요)
      // ⚠ 세션찾기 고장 시 1순위 점검: codex 업데이트로 'codex doctor' 출력 형식이 바뀌면 이 파싱이 깨진다.
      const m = out.match(/^\s*CODEX_HOME\s+([^\r\n]+?)\s*\(dir\)\s*$/m);
      const home = m ? m[1].trim() : "";
      let changed = false;
      try {
        if (home && fs.existsSync(home)) {
          const f = path.join(BRIDGE_DIR,"codex-home.txt");
          // 파일이 이미 같거나(=공유 상태 일치) 새로 쓰기 성공한 경우에만 메모리 home 갱신. 쓰기 실패 시
          // 메모리만 새 home으로 바꾸면 확장은 새 home·브릿지는 옛 home을 봐 '확장·브릿지 일치'가 깨진다 → 갱신 보류.
          const persisted = readTextSafe(f) === home || atomicWrite(f, home);
          if (persisted) {
            if (CODEX_HOME !== home) { CODEX_HOME = home; SESSIONS_DIR = path.join(home, "sessions"); changed = true; }
          } else {
            console.error("[codex-bridge] codex-home.txt 기록 실패 — home 갱신 보류(확장·브릿지 일치 유지, 다음 활성화 때 재시도).");
          }
        }
      } catch {
        /* ignore */
      }
      finish(changed);
    });
  } catch {
    finish(false);
  }
}

// ── 마켓 설치 경로: 브릿지 엔진 자동 배치 + 훅 1클릭 설치(설치 → 첫 알림 1클릭 → 완결) ──
// 브릿지 배치 stamp: 확장이 배치했다는 표식. 레포 install.js(수동/개발 흐름)는 이 stamp를 지워 '수동 모드'로 표시 →
// 확장이 개발자의 최신 수동본을 옛 번들본으로 덮지 않는다. stamp가 있으면 확장 버전이 바뀔 때만 재배치(업그레이드).
const BRIDGE_STAMP = path.join(BRIDGE_DIR, ".bridge-deployed-by.json");
const autoCutoverNotified = new Set<string>(); // C-7: 자동 전환 리로드 알림 ws당 1회(세션 메모리 — 리로드하면 초기화되는 게 목적과 정합)
// 자동 전환 안내 — 상황별 문구 + 실행 버튼. 'absent'는 전환 당시 옛 장부 파일이 없었다는 사실만 말하고,
// 어느 쪽도 리로드 면제를 말하지 않는다(장부 유무는 리로드 필요 여부를 판정하는 값이 아님). 모름=강한 문구.
function notifyAutoCutover(ledger: string): void {
  const msg = ledger === "absent"
    ? tE("Project MAP 전환 완료 — 전환 당시 옛 장부 파일은 없었습니다. 전환을 반영하려면 이 저장소를 여는 VS Code 창을 리로드하세요.", "Project MAP cutover complete — no legacy ledger file existed at cutover time. Reload every VS Code window opening this repository to apply it.")
    : tE("Project MAP 자동 전환됨 — 이 저장소를 여는 모든 VS Code 창을 리로드하세요(리로드 전 창의 옛 방식 기록은 권위에 반영되지 않고 동결 감시가 경보합니다).", "Project MAP switched automatically — reload every VS Code window opening this repository (pre-reload windows' old-style writes are non-authoritative and trigger the freeze probe alert).");
  const reload = tE("지금 리로드", "Reload now");
  void vscode.window.showInformationMessage(msg, reload).then((pick) => { if (pick === reload) void vscode.commands.executeCommand("workbench.action.reloadWindow"); });
}
function withDeployLockSync<T>(fn: () => T): T | null { // C-7 9차: wx 파일 잠금 — 검사기(map-cutover)·install.js와 동일 프로토콜(".deploy.lock"·wx 원자 생성=신원 동시·read-back fence·자동 탈환 없음[contract-lock v10 결론]). null=획득 실패/소유권 상실(다음 활성화 재시도 — 소비 측은 검사기 fail-closed가 방어)
  const lockPath = path.join(BRIDGE_DIR, ".deploy.lock");
  const token = JSON.stringify({ v: 1, pid: process.pid, rnd: crypto.randomBytes(8).toString("hex"), ts: new Date().toISOString() });
  try { fs.mkdirSync(BRIDGE_DIR, { recursive: true }); } catch { /* 부모 생성 실패는 아래 wx가 판정 */ }
  const timeoutMs = Math.max(200, Number(process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS || 5000) || 5000);
  const t0 = Date.now();
  for (;;) {
    if (Date.now() - t0 > timeoutMs) return null;
    let locked = false;
    try { fs.writeFileSync(lockPath, token, { flag: "wx" }); locked = true; }
    catch (e: any) { if (!e || (e.code !== "EEXIST" && e.code !== "EPERM")) return null; }
    if (locked) {
      let back: string | null = null;
      try { back = fs.readFileSync(lockPath, "utf8"); } catch { back = null; }
      if (back === token) break; // read-back fence — 실패=삭제 없이 재시도(확인-후-삭제 TOCTOU 폐기)
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  let result: T; let lockLost = false;
  try { result = fn(); }
  finally {
    let cur: string | null = null;
    try { cur = fs.readFileSync(lockPath, "utf8"); } catch { cur = null; }
    lockLost = cur !== token;
    if (!lockLost) { try { fs.unlinkSync(lockPath); } catch { /* 드묾 — 다음 획득자에게 stale 안내 */ } }
  }
  return lockLost ? null : result!;
}
function bundleDriftFiles(src: string): string[] { // 4차 blocker①: 설치본↔번들 sha1 전수 대조(부재/판독 불가=드리프트) — manifest는 이 검증을 통과한 상태에서만 기록
  const bad: string[] = [];
  for (const f of hookSetup.BRIDGE_SCRIPTS) {
    try {
      const cur = crypto.createHash("sha1").update(fs.readFileSync(path.join(BRIDGE_DIR, f))).digest("hex");
      const want = crypto.createHash("sha1").update(fs.readFileSync(path.join(src, f))).digest("hex");
      if (cur !== want) bad.push(f);
    } catch { bad.push(f); }
  }
  return bad;
}
function writeDeployManifest(src: string): void { // install.js와 동일 규약(deploy-manifest-v1) — C-7 배포 세대 전수 대조 기준
  // 5차 blocker: 지문은 배포 '원본'(번들 src) 바이트에서 계산 — 설치본(BRIDGE_DIR) 재판독 금지. 대조↔기록
  // 사이 다른 프로세스가 설치본을 교체하는 경합에서 혼합 결과를 해시해 정상 manifest로 승인하는 창을 제거
  // (경합 시 manifest[번들]≠디스크[교체본] → cutover 전수 대조가 거부 — fail-closed 방향으로 반전).
  try {
    const files: Record<string, string> = {};
    for (const f of hookSetup.BRIDGE_SCRIPTS) files[f] = crypto.createHash("sha1").update(fs.readFileSync(path.join(src, f))).digest("hex");
    // version: 배포 세대 기록(install.js와 동일 규약) — 수동 모드 전환 후에도 '무수정+구세대' 자동 동기화 판정 기준이 남게
    let mVer = ""; try { mVer = String(JSON.parse(fs.readFileSync(path.join(src, "..", "package.json"), "utf8")).version || ""); } catch { mVer = ""; }
    hookSetup.atomicWriteFile(path.join(BRIDGE_DIR, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: mVer, ts: new Date().toISOString(), files }, null, 1));
  } catch { /* 실패=검사 fail-closed가 안내(다음 활성화 재시도) */ }
}
function ensureDeployManifest(src: string): void { if (!fs.existsSync(path.join(BRIDGE_DIR, "deploy-manifest.json"))) writeDeployManifest(src); }
// ── 혼합 설치 세대 불일치 봉합(2026-08-12 실사고 → 사용자 결정: 다중 사용자 하네스로서 재발 금지) ──
// 문제: 레포 설치기(전체 설치 묶음 포함)가 stamp를 지워 '수동 모드'가 되면, 이후 마켓 업데이트가 실행부를
// 영영 안 덮어 '확장=신형·실행부=구형' 고착(다시 점검·다시 시도 전부 무효). 처방 3면:
//  ①설치기가 배포한 그대로(=manifest 전 파일 일치·무수정)이고 그 세대가 확장보다 낮으면 → 자동 동기화(+관리 모드 승격)
//  ②수정 감지·세대 판정 불가면 → 조용한 고착 금지: 가시 경보+배너 1클릭 복구(백업 후 갱신 — 덮어쓰기는 사용자 클릭으로만)
//  ③실행부가 이미 같은 세대면 → 관리 모드로만 승격(다음 업데이트부터 자동)
// 판정은 순수 함수 — 시험이 컴파일 산출물에서 추출 실행한다.
function versionLt(a: string, b: string): boolean { // x.y.z 숫자 비교 — 해석 불가=false(자동 덮기 금지 방향 fail-safe)
  const pa = String(a).split(".").map((n) => parseInt(n, 10)), pb = String(b).split(".").map((n) => parseInt(n, 10));
  if (pa.length !== 3 || pb.length !== 3 || pa.some((n) => !Number.isFinite(n)) || pb.some((n) => !Number.isFinite(n))) return false;
  for (let i = 0; i < 3; i++) { if (pa[i] < pb[i]) return true; if (pa[i] > pb[i]) return false; }
  return false;
}
function decideManualBridgeSync(homeVsBundleDrift: number, homeVsManifestMismatch: number | null, manifestVersion: string | null, extVersion: string): "none" | "auto" | "notice" {
  if (homeVsBundleDrift === 0) return "none"; // 같은 세대 — 덮을 것 없음(호출자가 관리 모드 승격만)
  if (homeVsManifestMismatch === 0 && manifestVersion && versionLt(manifestVersion, extVersion)) return "auto"; // 설치기 배포본 그대로+구세대 → 안전 자동
  return "notice"; // 수정 감지·manifest 부재·개발자의 더 새로운 수동 빌드(세대 역전 포함) → 자동 금지+가시 안내
}
// bridge-drift 경보 동기화 — brain-drift와 같은 자기치유 계약(유효 sig만 보존·해소되면 자동 소거·ack 유지)
function syncBridgeDriftEvents(ws: string | null, drifts: { sig: string; detailKo: string; detailEn: string }[]): void {
  withIntegrityLockExt(() => {
    if (!ws) return;
    const KIND = "bridge-drift";
    const events = readIntegrity() as any[];
    const wsMatch = (e: any) => !e.workspace || normWs(e.workspace) === normWs(ws);
    const curSigs = new Set(drifts.map((d) => d.sig));
    const kept = events.filter((e) => e.kind !== KIND || !wsMatch(e) || curSigs.has(e.sig));
    const present = new Set(kept.filter((e) => e.kind === KIND && wsMatch(e)).map((e) => e.sig));
    for (const d of drifts) {
      if (present.has(d.sig)) continue;
      kept.push({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ack: false, ts: new Date().toISOString(), session: "", workspace: ws, kind: KIND, severity: "warning", detail: tE(d.detailKo, d.detailEn), detailKo: d.detailKo, detailEn: d.detailEn, sig: d.sig });
    }
    if (kept.length !== events.length || kept.some((e, i) => e !== events[i])) atomicWrite(INTEGRITY_FILE, JSON.stringify({ events: kept.slice(-50) }));
  });
}
// 배너 1클릭 복구 — 기존 실행부를 백업 폴더로 옮겨 두고 번들 세대로 전체 배치+관리 모드 전환(이후 자동)
function forceSyncBridgeRuntime(extRoot: string): { ok: boolean; backup: string } {
  try {
    const src = path.join(extRoot, "bridge");
    let ver = ""; try { ver = String(JSON.parse(fs.readFileSync(path.join(extRoot, "package.json"), "utf8")).version || ""); } catch { ver = ""; }
    const lk = withDeployLockSync<{ ok: boolean; backup: string }>(() => {
      const backup = path.join(BRIDGE_DIR, `runtime-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`);
      // 백업은 전제 조건(재검증 blocker②): 존재하는 파일이 하나라도 백업에 실패하면 아무것도 덮지 않고 중단 —
      // '백업 후 갱신' 약속이 문구가 아니라 실행 순서로 보장된다(백업 실패=수정본 소실 위험이므로 fail-closed).
      let backupOk = true;
      try { fs.mkdirSync(backup, { recursive: true }); } catch { backupOk = false; }
      if (backupOk) {
        for (const f of hookSetup.BRIDGE_SCRIPTS) {
          if (!fs.existsSync(path.join(BRIDGE_DIR, f))) continue;      // 원본 없음=백업 대상 아님
          try { fs.copyFileSync(path.join(BRIDGE_DIR, f), path.join(backup, f)); } catch { backupOk = false; break; }
        }
      }
      if (!backupOk) return { ok: false, backup: "" };                 // 덮어쓰기 진입 전 중단(파괴 0)
      let allOk = true;
      for (const f of hookSetup.BRIDGE_SCRIPTS) {
        const body = fs.readFileSync(path.join(src, f), "utf8");
        if (!hookSetup.atomicWriteFile(path.join(BRIDGE_DIR, f), body)) allOk = false;
      }
      if (allOk) { writeDeployManifest(src); if (ver) hookSetup.atomicWriteFile(BRIDGE_STAMP, JSON.stringify({ version: ver, ts: new Date().toISOString() }) + "\n"); }
      return { ok: allOk, backup };
    });
    return lk === null ? { ok: false, backup: "" } : lk;
  } catch { return { ok: false, backup: "" }; }
}
function deployBridgeRuntime(context: vscode.ExtensionContext): boolean {
  try {
    const src = path.join(context.extensionPath, "bridge");
    if (!fs.existsSync(src)) return false; // 번들에 bridge 없음(구버전 vsix) → 아무것도 안 함
    const lk = withDeployLockSync<boolean>(() => { // 6차 blocker: 대조·복사·manifest·stamp 전체를 검사기와 상호 배제
    const ver = String((context.extension.packageJSON as any)?.version || "");
    const absent = hookSetup.BRIDGE_SCRIPTS.filter((f) => !fs.existsSync(path.join(BRIDGE_DIR, f)));
    let stamp: any = null;
    try { stamp = JSON.parse(fs.readFileSync(BRIDGE_STAMP, "utf8")); } catch { /* 없음/깨짐 = 수동 or 최초 */ }
    // 흐름 구분(Codex 실패 반영): ①stamp 있음=확장 관리 모드 → 버전 다르거나 파일 누락 시 전체 재배치.
    // ②stamp 없음+전부 없음=마켓 fresh → 전체 배치+관리 모드 전환. ③stamp 없음+일부만 없음=손상된 수동 설치 →
    //   누락분만 채우고 stamp는 안 씀(수동 모드 유지 — 개발자가 고친 나머지 파일을 번들로 덮지 않음).
    // ④stamp 없음+전부 있음=정상 수동 설치 → 절대 안 덮음.
    let targets: string[];
    let writeStamp: boolean;
    if (stamp) {
      if (absent.length === 0 && stamp.version === ver && bundleDriftFiles(src).length === 0) { ensureDeployManifest(src); return false; } // 4차 blocker①: manifest 보충은 번들 검증 통과 상태에서만 — 같은 버전이라도 드리프트(이전 커밋 세대·변조)면 전체 재배치로 진입해 혼합 세대 정본화 차단
      targets = hookSetup.BRIDGE_SCRIPTS; writeStamp = true;          // 업그레이드/복구/드리프트: 전체 재배치
    } else if (absent.length === hookSetup.BRIDGE_SCRIPTS.length) {
      targets = hookSetup.BRIDGE_SCRIPTS; writeStamp = true;          // 마켓 fresh 설치
    } else {
      // stamp 없음(수동 모드)+일부 또는 전부 존재 — '무조건 존중'과 '누락분만 조용히 보충'은 혼합 설치 드리프트
      // 고착의 원인이었다(실사고 2026-08-12 + 재검증 blocker: 새 파일이 추가되는 업데이트가 판정을 우회해 혼합 세대).
      // 부재·기존 파일을 한 판정으로 통합: 무수정 설치기 배포본+구세대=자동 전체 동기화 / 불일치=경보+부재분만 보충 / 동세대=승격만.
      const wsA = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || null;
      const drift = bundleDriftFiles(src);                             // 부재·판독 불가 포함 전수 대조
      if (drift.length === 0) {
        targets = []; writeStamp = true;                               // 같은 세대 → 관리 모드 승격만(다음 업데이트부터 자동)
        syncBridgeDriftEvents(wsA, []);                                // 잔존 드리프트 경보 자기치유 소거
      } else {
        let mani: any = null; try { mani = JSON.parse(fs.readFileSync(path.join(BRIDGE_DIR, "deploy-manifest.json"), "utf8")); } catch { mani = null; }
        let mismatch: number | null = null;
        if (mani && mani.files && typeof mani.files === "object") {
          mismatch = 0;
          for (const f of hookSetup.BRIDGE_SCRIPTS) {
            if (!fs.existsSync(path.join(BRIDGE_DIR, f))) continue;    // 부재=수정 증거 아님(드리프트로만 집계 — 재배치가 채움)
            const mh = mani.files[f];
            if (typeof mh !== "string") {
              // manifest에 키가 없는 '존재' 파일: 번들과 같으면 무해(새 세대 파일이 이미 채워진 상태).
              // 번들과 '다르면' 출처 불명 — 해시 키가 빠진 손상 manifest의 기존 수정본일 수 있어 수정 증거로
              // 취급한다(자동 덮기 금지 방향 fail-safe — 재확인 blocker: 새 파일 오인 자동 덮어쓰기 반례).
              try {
                const curK = crypto.createHash("sha1").update(fs.readFileSync(path.join(BRIDGE_DIR, f))).digest("hex");
                const wantK = crypto.createHash("sha1").update(fs.readFileSync(path.join(src, f))).digest("hex");
                if (curK !== wantK) mismatch++;
              } catch { mismatch++; }
              continue;
            }
            try { if (crypto.createHash("sha1").update(fs.readFileSync(path.join(BRIDGE_DIR, f))).digest("hex") !== mh) mismatch++; } catch { mismatch++; }
          }
        }
        const decision = decideManualBridgeSync(drift.length, mismatch, mani && typeof mani.version === "string" && mani.version ? mani.version : null, ver);
        if (decision === "auto") {
          targets = hookSetup.BRIDGE_SCRIPTS; writeStamp = true;       // 설치기 배포본 그대로(무수정)+구세대 → 안전 자동 전체 동기화(새 파일 포함)
          syncBridgeDriftEvents(wsA, []);
        } else {
          // 자동 금지(수정 감지·manifest 부재·세대 역전) — 조용한 고착 대신 가시 경보+배너 1클릭 복구 안내.
          // 부재 파일만 보충(기능 회복·기존 파일은 안 덮음 — 종전 '손상 수동 설치' 보충의 안전 부분만 유지).
          syncBridgeDriftEvents(wsA, [{
            sig: `bridge-drift:${ver}:${drift.length}`,
            detailKo: `실행부(브릿지)가 확장과 다른 세대예요(파일 ${drift.length}개) — 직접 설치·수정 이력을 존중해 자동으로 덮지 않았어요. 이 상태로는 지도 점검·자동 보강이 계속 보류될 수 있어요. 배너의 '실행부 맞추기'를 누르면 백업 후 확장 세대로 맞춥니다.`,
            detailEn: `The bridge runtime differs from this extension's generation (${drift.length} file(s)) — not overwritten automatically out of respect for a manual install/edits. Map checks and auto-enrichment may stay parked in this state. Click 'Sync runtime' in the banner to back up and align it.`,
          }]);
          if (absent.length === 0) return false;
          targets = absent; writeStamp = false;
        }
      }
    }
    let allOk = true;
    for (const f of targets) {
      const body = fs.readFileSync(path.join(src, f), "utf8");
      if (!hookSetup.atomicWriteFile(path.join(BRIDGE_DIR, f), body)) allOk = false; // 실행 중 훅과의 충돌 최소화(tmp+rename)
    }
    if (allOk && writeStamp) writeDeployManifest(src); // 4차 blocker①: manifest는 전체 재배치(설치본=번들 보장) 후에만 — 부분 보충(수동 모드) 경로가 혼합 세대를 새 정상으로 정본화하는 것 금지(수동 흐름의 manifest는 install.js 소관)
    // stamp는 '전부 성공'일 때만 — 일부 실패 상태를 최신으로 표시하면 다음 활성화가 스킵해 낡은 런타임이 방치됨(Codex 지적).
    // stamp 쓰기 자체도 실패하면 false 반환(관리 모드 표식 없이 파일만 있는 상태 = 다음 활성화가 '수동'으로 오인 — 드물지만 성공으로 위장하지 않음).
    if (writeStamp && allOk) {
      if (!hookSetup.atomicWriteFile(BRIDGE_STAMP, JSON.stringify({ version: ver, ts: new Date().toISOString() }) + "\n")) return false;
    }
    return allOk;
    });
    return lk === null ? false : lk; // 잠금 실패/타임아웃=이번 활성화 배치 보류(다음 활성화 재시도 — 소비 측은 검사기 fail-closed가 방어)
  } catch { return false; } // best-effort — 배치 실패가 확장 활성화를 막지 않음
}

// 훅이 쓸 node 실행 파일 후보: env → 기존 우리 훅의 토큰(이미 동작 중인 표기 재사용) → PATH의 node(where/which로 절대경로) → 관례형 "node".
// ★확장 호스트 process.execPath는 Code.exe라 후보에 넣지 않는다(Codex 지적).
function nodeTokenCandidates(): Array<string | undefined> {
  const cands: Array<string | undefined> = [process.env.CODEX_BRIDGE_NODE];
  try { // 기존 settings.json에 우리 훅이 하나라도 있으면 그 명령의 node 토큰을 재사용(이미 그 환경에서 동작 중인 표기)
    const s = JSON.parse(fs.readFileSync(claudeSettingsFile(), "utf8"));
    for (const ev of Object.keys(s.hooks || {})) {
      const arr = Array.isArray(s.hooks[ev]) ? s.hooks[ev] : [];
      for (const g of arr) for (const e of (g && Array.isArray(g.hooks) ? g.hooks : [])) {
        if (e && typeof e.command === "string" && hookSetup.isOurHookCmd(e.command)) {
          const m = e.command.match(/^("[^"]+"|\S+)/); if (m) cands.push(m[1]);
        }
      }
    }
  } catch { /* settings 없음/깨짐 → 다음 후보 */ }
  try { // PATH의 node 절대경로(where/which)
    const cmd = process.platform === "win32" ? "where node" : "which node";
    const r = spawn_sync_where(cmd);
    if (r) cands.push(r);
  } catch { /* ignore */ }
  cands.push("node");
  return cands;
}
function spawn_sync_where(cmd: string): string | undefined {
  try {
    const r = require("child_process").spawnSync(cmd, { shell: true, encoding: "utf8", timeout: 15000 });
    const first = String(r.stdout || "").split(/\r?\n/).map((s: string) => s.trim()).filter(Boolean)[0];
    return r.status === 0 && first ? first : undefined;
  } catch { return undefined; }
}

// 훅 설치 흐름(동의 1클릭): 무엇을 바꾸는지·백업 위치·등록될 훅 전체(OUR_HOOKS)를 보여주고, [설치]를 눌러야만 병합한다.
async function runHookInstallFlow(): Promise<void> {
  const settingsFile = claudeSettingsFile();
  let tok = hookSetup.resolveNodeToken(nodeTokenCandidates());
  if (!tok) {
    const input = await vscode.window.showInputBox({
      prompt: tE("훅을 실행할 node 실행 파일 경로를 입력하세요 (예: C:\\Program Files\\nodejs\\node.exe)", "Enter the path to the node executable for hooks (e.g. /usr/local/bin/node)"),
      ignoreFocusOut: true,
    });
    if (!input) return;
    tok = hookSetup.resolveNodeToken([input]);
    if (!tok) { void vscode.window.showErrorMessage(tE("그 경로의 node를 셸에서 실행하지 못했습니다 — 경로를 확인해 주세요.", "Could not run node at that path from a shell — please check the path.")); return; }
  }
  const cmds = hookSetup.OUR_HOOKS.map((h) => "· " + hookSetup.hookCommand(tok!.token, BRIDGE_DIR, h.script)).join("\n");
  // 미리보기는 한 번만 계산해 ko/en이 같은 판정을 쓴다. 'invalid'는 실제 설치가 거부될 입력이므로
  // 적용 안내(언제 반영되나) 대신 중단 예고를 보여준다 — 안내와 실제 결과가 어긋나지 않게(검증 blocker).
  // 미리보기 판정과 '거부 원인'을 한 판독에서 함께 받는다 — 나눠 읽으면 그 사이 잠금이 풀렸다 걸렸다
  // 하면서 미리보기와 원인 안내가 서로 다른 순간을 말한다(검증 [주의] 반영).
  // 'invalid'는 두 종류다 — 읽지 못함 / 내용·형태가 아님. 하나로 뭉개면 권한 문제에 형식 얘기를 한다.
  const pv = hookSetup.previewRegistrationDetailed(settingsFile, BRIDGE_DIR, tok!.token);
  const preview = pv.state;
  const invalidSt = preview === "invalid" ? { kind: pv.kind, code: pv.code } : null;
  const applyNote = (en: boolean) => (preview === "invalid"
    ? (invalidSt && invalidSt.kind === "read"
      ? (en
        ? `Note: the settings file cannot be read (${hookUnreadableReason(invalidSt, true)}), so the install will stop without changing it. Check permissions and file locks.`
        : `참고: 설정 파일을 읽을 수 없어(${hookUnreadableReason(invalidSt, false)}) 파일을 바꾸지 않고 중단됩니다. 권한과 파일 잠금을 확인해 주세요.`)
      : (en ? "Note: the current settings.json is not in a shape this installer can merge, so the install will stop without changing the file." : "참고: 지금 settings.json이 이 설치기가 병합할 수 있는 형태가 아니라, 파일을 바꾸지 않고 중단됩니다."))
    : hookSetup.claudeHookApplyNote({ registrationChanged: preview === "changed", settingsExisted: fs.existsSync(settingsFile) }, en));
  const detail = tE(
    `바꾸는 파일: ${settingsFile}\n(수정 전 같은 폴더에 settings.json.bak.<시각> 백업을 먼저 만듭니다. 기존 다른 훅은 보존됩니다.)\n\n등록되는 훅 ${hookSetup.OUR_HOOKS.length}줄(검증·기록 + 탐색 게이트 + 서고 미리보기 관문 — 게이트는 3트랙 프로젝트에서 기본 켜짐: 지도가 없거나 낡으면 플랜 확정 전 세션당 2회까지 안내 후 통과·오류 시 절대 안 막음·끄기는 scope-gate CLI. 2트랙 프로젝트에선 관측 기록만. 미리보기 관문은 서고 승인 프로젝트에서만 동작):\n${cmds}\n\n${applyNote(false)}`,
    `File to change: ${settingsFile}\n(A settings.json.bak.<time> backup is created first. Other existing hooks are preserved.)\n\nHooks to register (${hookSetup.OUR_HOOKS.length} lines: verification/recording + recon gate + archive-preview gate — the recon gate is on by default in 3-track projects: if the map is missing/stale it prompts before plan confirmation up to 2×/session then passes, never blocks on errors, turn off via the scope-gate CLI. In 2-track projects it only logs observations. The preview gate acts only in projects with an approved rulebook archive):\n${cmds}\n\n${applyNote(true)}`,
  );
  const yes = tE("설치", "Install");
  const pick = await vscode.window.showInformationMessage(tE("Claude Code 검증 훅 설치", "Install Claude Code verification hooks"), { modal: true, detail }, yes);
  if (pick !== yes) return;
  const res = hookSetup.installHooks(settingsFile, BRIDGE_DIR, tok.token);
  if (res.ok) {
    // '확장이 설치했다' 표식 — 확장 제거(vscode:uninstall) 시 이 표식이 있을 때만 훅을 자동 정리(레포 install.js 설치분은 안 건드림).
    try { fs.writeFileSync(path.join(BRIDGE_DIR, "hooks-installed-by-extension"), new Date().toISOString(), "utf8"); } catch { /* best-effort */ }
    // 설치 결과가 알려준 '설정 파일이 원래 있었는지'로 안내를 고른다 — 항상 '새 세션부터'라고 찍으면
    // 파일이 있던 경우(대다수)에 틀린 안내가 된다(2026-07-30 사용자 실사고와 같은 결함).
    const applied = { registrationChanged: res.registrationChanged !== false, settingsExisted: res.settingsExisted !== false };
    void vscode.window.showInformationMessage(tE(`검증 훅 설치 완료 — ${hookSetup.claudeHookApplyNote(applied, false)}${res.backup ? ` (백업: ${res.backup})` : ""}`, `Hooks installed — ${hookSetup.claudeHookApplyNote(applied, true)}${res.backup ? ` (backup: ${res.backup})` : ""}`));
  } else {
    void vscode.window.showErrorMessage(tE(`검증 훅 설치 실패: ${res.reason || "알 수 없는 이유"}`, `Hook install failed: ${res.reason || "unknown reason"}`));
  }
}

// [2026-10-10 사용자 실보고] Codex Peek 플러그인 조회·설치 의존을 없앴다. 실행 권위는 2026-07-13 실측(플러그인에 든 훅은 목록에만 보이고 실행되지 않음 —
// OpenAI Codex 공개 이슈 #16430) 이후 사용자 훅 파일(~/.codex/hooks.json)이고, 지금 플러그인 꾸러미에는 훅이 없다. 그런데 설치·갱신 흐름은 여전히
// 'codex plugin list'를 먼저 요구했고, 그 조회가 실패하면 '플러그인 상태를 확인하지 못했습니다'로 설치·갱신 전체가 멈췄다(사용자 실보고 —
// 실패 원인은 Codex 설정의 플러그인 출처가 확장 업데이트로 사라진 옛 확장 폴더(버전별 폴더)를 가리키기 때문으로 추정 · 조회 명령을 직접 실행해 확인하지는 않음). 이제 흐름은 사용자 훅 파일 상태와 신뢰 조회만 본다(플러그인은 더 설치하지 않음).
type CodexUserHookStatus = { installed: boolean; missing: string[]; unreadable: string | null };
function codexUserHooksFile(): string { return path.join(CODEX_HOME,"hooks.json"); }
function codexUserHooksOwnerFile(): string { return path.join(BRIDGE_DIR,"codex-hooks-installed-by-extension"); }
function codexUserHookStatus(): CodexUserHookStatus {
  const pi=require("../bridge/codex-plugin-install.js") as {detectCodexPeekUserHooks:(f:string,b:string)=>CodexUserHookStatus};
  return pi.detectCodexPeekUserHooks(codexUserHooksFile(),BRIDGE_DIR);
}
function codexUserHooksOwned(): boolean {
  const pi=require("../bridge/codex-plugin-install.js") as {readCodexPeekHookOwner:(f:string,b:string)=>{ok:boolean;present:boolean;hookFiles:string[]};normRoot:(f:string)=>string};
  const owner=pi.readCodexPeekHookOwner(codexUserHooksOwnerFile(),BRIDGE_DIR);
  return owner.ok&&owner.present&&owner.hookFiles.some(f=>pi.normRoot(f)===pi.normRoot(codexUserHooksFile()));
}
function installCodexUserRuntimeHooks(): {ok:boolean;backup?:string;reason?:string} {
  // P-5 확정 원인 ②·③: Codex는 훅을 감지된 기본 셸(Windows선 대개 PowerShell)로 실행하는데, 따옴표 절대경로
  // 토큰("C:\...\node.exe")은 PS에서 문자열 나열=ParserError 즉사(무로그)다. bare node를 첫 후보로 하고
  // cmd·PS 양쪽 실검증(dual)을 통과한 토큰만 hooks.json에 쓴다 — 절대경로 우선이던 옛 후보 순서가 결함.
  const tok=hookSetup.resolveNodeTokenDual(["node",...nodeTokenCandidates()]);
  if(!tok)return {ok:false,reason:tE("PATH의 node가 PowerShell·cmd 양쪽 셸에서 실행되지 않습니다. Codex는 훅을 기본 셸(PowerShell일 수 있음)로 실행하므로, node를 PATH에 등록한 뒤 다시 설치하세요(절대경로 형식은 PowerShell에서 실행되지 않아 쓰지 않습니다).","node on PATH does not run in both PowerShell and cmd. Codex executes hooks with the detected default shell (possibly PowerShell), so add node to PATH and reinstall (a quoted absolute-path command does not run under PowerShell and is not used).")};
  const pi=require("../bridge/codex-plugin-install.js") as {installCodexPeekOwnedUserHooks:(f:string,b:string,n:string,m:string)=>{ok:boolean;backup?:string;reason?:string}};
  return pi.installCodexPeekOwnedUserHooks(codexUserHooksFile(),BRIDGE_DIR,tok.token,codexUserHooksOwnerFile());
}
// ── P-5 UX 계약 ①~④: 훅 설치·신뢰는 '창 리로드 후'에만 이 창의 Codex 실행 코어에 반영된다(장기 실행
// app-server가 설치 이전 설정 스냅샷을 유지 — 확정 원인 ①). 창 로드 시 hooks.json 해시를 세대 기준으로
// 잡고, 이 창에서 훅 파일이 바뀌었거나 신뢰가 '미준비→준비'로 전이한 뒤 ready가 되면 리로드를 권한다.
// 같은 세대엔 1회만 묻는다(계약 ③ — 불필요한 반복 재시작 요구 방지). 리로드 버튼은 직접 실행(계약 ②).
let codexHooksGenAtLoad="";
// 순서 계약(최초 ready 무권고·훅 파일 변경/재신뢰 전이마다 1회 권고·같은 세대 중복 금지·조회 실패 무시)은
// 순수 추적기(bridge/codex-plugin-install.js createCodexHookReloadTracker)가 담당 — 테스트가 같은 팩토리를
// 직접 실행해 잠근다(정규식 잠금만으로는 경합 의미 변화를 못 잡는다는 Codex 지적 반영).
const codexHookReloadTracker=(require("../bridge/codex-plugin-install.js") as {createCodexHookReloadTracker:()=>{observe:(q:boolean,r:boolean,hn:string,hl:string,t:number,u:number)=>{prompt:boolean;gen:string}}}).createCodexHookReloadTracker();
function codexHooksFileHash():string{try{return crypto.createHash("sha1").update(fs.readFileSync(codexUserHooksFile(),"utf8")).digest("hex");}catch{return"";}}
function observeCodexHookTrustForReload(s:CodexHookTrustSnapshot):void{
  const r=codexHookReloadTracker.observe(s.queried,s.ready,codexHooksFileHash(),codexHooksGenAtLoad,s.trusted,s.untrusted);
  if(r.prompt)void promptCodexHookReload();
}
async function promptCodexHookReload():Promise<void>{
  const reload=tE("지금 리로드","Reload now");
  const pick=await vscode.window.showWarningMessage(tE("Codex 훅이 설치·신뢰됐지만, 이 창의 Codex 실행 코어는 그 이전 설정 스냅샷으로 돌고 있어 창을 리로드하기 전까지 훅이 실행되지 않습니다. 'Developer: Reload Window'를 실행하세요.","Codex hooks are installed and trusted, but this window's Codex core still runs the pre-install settings snapshot — hooks will not execute until the window reloads. Run 'Developer: Reload Window'."),reload);
  if(pick===reload)void vscode.commands.executeCommand("workbench.action.reloadWindow");
}
// ── P-5 ⓓ 마이그레이션: 우리 훅인데 명령이 옛 형식(따옴표 절대경로 시작 — PS 기본 셸에서 즉사)이면 교체 제안.
function codexHookMigrationStatus():{needed:boolean;count:number;missingEvents:string[]}{
  const pi=require("../bridge/codex-plugin-install.js") as {detectCodexPeekHookMigration:(f:string,b:string)=>{needed:boolean;count:number;missingEvents?:string[]}};
  try{const r=pi.detectCodexPeekHookMigration(codexUserHooksFile(),BRIDGE_DIR);return{needed:!!r.needed,count:Number(r.count)||0,missingEvents:Array.isArray(r.missingEvents)?r.missingEvents:[]};}catch{return{needed:false,count:0,missingEvents:[]};}
}
async function offerCodexHookMigration(extensionRoot:string,count:number,missingEvents:string[]=[]):Promise<void>{
  // [2026-10-09 실사고] 이전 판 설치에서 빠진 훅(예: 변경 도구 호출 전 관문)=다시 설치로 추가 — 형식 교체와 같은 소유권·재기입 경로(설치기가 다섯 훅 전부 새로 씀)
  if(missingEvents.length&&!count){
    const add=tE("지금 추가","Add now");
    const pick0=await vscode.window.showWarningMessage(tE(`Codex 훅 파일(hooks.json)에 ${codexHookEventsKo(missingEvents)} 훅이 등록돼 있지 않습니다(이전 판으로 설치돼 빠짐). 이 훅이 없으면 승인 서고가 켜진 프로젝트의 Codex 구현 작업이 멈춥니다. [지금 추가]를 누르면 다시 설치하고, 그 뒤 Codex 설정 → Hook에서 새로 생긴 훅을 신뢰한 뒤 창을 리로드하세요.`,`The Codex hooks file (hooks.json) has no ${missingEvents.join("·")} hook registered (missing from an older install). Without it, Codex implementation work halts on projects with an approved archive. Press [Add now] to reinstall, then trust the new hook under Codex Settings → Hooks and reload the window.`),{modal:true},add);
    if(pick0!==add)return;
    if(!codexUserHooksOwned()){void vscode.window.showWarningMessage(tE(`이 훅들은 확장이 설치했다는 소유 표식이 없어 자동으로 바꾸지 않습니다(다른 설치 경로 보호). ${codexUserHooksFile()}에 빠진 훅을 직접 추가하거나 우리 훅을 지운 뒤 다시 설치하세요.`,`These hooks carry no extension ownership marker, so they are not changed automatically (protecting other installs). Add the missing hook to ${codexUserHooksFile()} yourself, or remove our hooks and install again.`));return;}
    const res0=installCodexUserRuntimeHooks();
    if(!res0.ok){void vscode.window.showErrorMessage(tE(`Codex 훅 다시 설치 실패: ${res0.reason||"알 수 없는 이유"}`,`Failed to reinstall Codex hooks: ${res0.reason||"unknown reason"}`));return;}
    void vscode.window.showInformationMessage(tE("Codex 훅을 다시 설치해 빠진 훅을 추가했습니다. Codex 설정 → Hook에서 새로 생긴 훅을 신뢰한 뒤 창을 리로드하세요 — 리로드 전까지 새 훅은 실행되지 않습니다.","Reinstalled the Codex hooks and added the missing one. Trust the new hook under Codex Settings → Hooks and reload the window — it does not run until then."));
    try{const trust=await refreshCodexPeekHookTrust(extensionRoot,dashboardCodexHookTrustCwd(extensionRoot),true);if(!trust.ready)await showCodexHookTrustWarning(trust,extensionRoot);}catch{/* 대시보드 경보가 fail-closed 유지 */}
    return;
  }
  const fix=tE("지금 교체","Update now");
  // [검증 1회차 보완] 옛 명령 형식과 등록 빠짐이 겹치면 두 원인을 함께 안내(교체=다시 설치라 빠진 훅도 함께 추가됨)
  const missKo=missingEvents.length?` 또 ${codexHookEventsKo(missingEvents)} 훅이 등록돼 있지 않습니다(이전 판으로 설치돼 빠짐) — 교체하면 함께 추가됩니다.`:"";
  const missEn=missingEvents.length?` Also, the ${missingEvents.join(", ")} hook(s) are not registered (missing from an older install) — updating adds them too.`:"";
  const pick=await vscode.window.showWarningMessage(tE(`Codex 훅 ${count}개가 옛 명령 형식(따옴표 절대경로)입니다. Windows 기본 셸이 PowerShell이면 이 형식은 조용히 실행 실패합니다(로그 없음). PowerShell·cmd 양쪽에서 실행되는 형식으로 교체하세요 — 교체 후 Codex 설정 → Hook 재신뢰와 창 리로드가 필요합니다.${missKo}`,`${count} Codex hook command(s) use the legacy quoted absolute-path form. When Windows' default shell is PowerShell this form silently fails to run (no log). Update them to a form that runs in both PowerShell and cmd — afterwards re-trust the hooks under Codex Settings → Hooks and reload the window.${missEn}`),fix);
  if(pick!==fix)return;
  if(!codexUserHooksOwned()){
    void vscode.window.showWarningMessage(tE(`이 훅들은 확장이 설치했다는 소유 표식이 없어 자동으로 바꾸지 않습니다(다른 설치 경로 보호). ${codexUserHooksFile()}에서 우리 훅 전부의 command·commandWindows를 node "<브릿지 경로>/codex-hook.js" 형식으로 직접 ${missingEvents.length?`바꾸고, 빠진 ${codexHookEventsKo(missingEvents)} 훅도 같은 형식으로 추가한`:"바꾼"} 뒤 재신뢰·창 리로드하세요.`,`These hooks carry no ownership marker from this extension, so they are not changed automatically (protecting other install paths). In ${codexUserHooksFile()}, change our hooks' command/commandWindows to the form node "<bridge dir>/codex-hook.js"${missingEvents.length?`, add the missing ${missingEvents.join(", ")} hook(s) in the same form`:""}, then re-trust and reload the window.`));
    return;
  }
  const res=installCodexUserRuntimeHooks();
  if(!res.ok){void vscode.window.showErrorMessage(tE(`Codex 훅 명령 교체 실패: ${res.reason||"알 수 없는 이유"}`,`Failed to update Codex hook commands: ${res.reason||"unknown reason"}`));return;}
  void vscode.window.showInformationMessage(tE(`Codex 훅 명령을 교체했습니다${missingEvents.length?`(빠진 ${codexHookEventsKo(missingEvents)} 훅도 추가)`:""}. 명령이 바뀌었으므로 Codex 설정 → Hook에서 훅 전부를 다시 신뢰한 뒤 창을 리로드하세요 — 리로드 전까지 훅은 실행되지 않습니다.`,`Codex hook commands were updated${missingEvents.length?` (the missing ${missingEvents.join(", ")} hook(s) were added too)`:""}. Because the commands changed, re-trust the hooks under Codex Settings → Hooks, then reload the window — hooks do not execute until the reload.`));
  try{const trust=await refreshCodexPeekHookTrust(extensionRoot,dashboardCodexHookTrustCwd(extensionRoot),true);if(!trust.ready)await showCodexHookTrustWarning(trust,extensionRoot);}catch{/* 대시보드 경보가 fail-closed 유지 */}
}
// [2026-10-10 실사고] 기다리는 시간 10초→90초. 이 PC 실측(Codex 기록 판독): 새 Codex 실행 코어는 시작 뒤 첫 응답까지 4~6초, 그 뒤 훅 목록 요청을
// 처리하기 시작할 때까지 다시 16~23초가 걸렸다(시작 때 원격 플러그인 목록 등을 받아 옴) — 10초로는 날마다 수백 번 전부 시간 초과였다.
// 90초는 '그 안에 답하면 바로 끝나는 상한'이다(답이 오면 즉시 끝남 · 확인 주기는 codexHookTrustRecheckDue 가 따로 줄임).
const CODEX_HOOK_TRUST_QUERY_TIMEOUT_MS = 90000;
function queryCodexPeekHookTrust(extensionRoot: string, projectCwd: string): Promise<CodexHookTrustSnapshot> {
  const codex=resolveCodexPathForBridge()||"codex";
  const pi=require("../bridge/codex-plugin-install.js") as {
    buildCodexPluginSpawn:(p:string,a:string[])=>{file:string;args:string[];shell:false;windowsVerbatimArguments:boolean;env:Record<string,string>};
    codexPeekHookTrustState:(o:any,f:string,b:string)=>Omit<CodexHookTrustSnapshot,"queried"|"error"|"checkedAt">;
  };
  return new Promise((resolve)=>{
    let out="",err="",done=false,initialized=false;
    const checkedAt=Date.now();
    const fallback=(why:string):CodexHookTrustSnapshot=>({queried:false,found:false,ready:false,required:CODEX_PEEK_HOOK_COUNT,trusted:0,untrusted:0,disabled:0,missingEvents:[],statuses:[],pluginIds:[],error:why,checkedAt});
    const inv=pi.buildCodexPluginSpawn(codex,["app-server","--stdio"]);
    let c:ReturnType<typeof spawn>;
    const finish=(v:CodexHookTrustSnapshot)=>{if(done)return;done=true;clearTimeout(timer);try{c.stdin?.end();}catch{}try{c.kill();}catch{}resolve(v);};
    const timer=setTimeout(()=>finish(fallback(tE(`Codex hooks/list 응답 시간 초과(${CODEX_HOOK_TRUST_QUERY_TIMEOUT_MS/1000}초)`,`Codex hooks/list timed out (${CODEX_HOOK_TRUST_QUERY_TIMEOUT_MS/1000}s)`))),CODEX_HOOK_TRUST_QUERY_TIMEOUT_MS);
    const send=(o:any)=>{try{c.stdin?.write(JSON.stringify(o)+"\n");}catch(e){finish(fallback(String(e)));}};
    try{c=spawn(inv.file,inv.args,{cwd:extensionRoot,windowsHide:true,shell:false,windowsVerbatimArguments:inv.windowsVerbatimArguments,env:{...process.env,...inv.env}});}catch(e){clearTimeout(timer);resolve(fallback(String(e)));return;}
    c.stderr?.on("data",d=>{if(err.length<32768)err+=d.toString();});
    c.stdout?.on("data",d=>{
      out+=d.toString();
      let nl:number;
      while((nl=out.indexOf("\n"))>=0){
        const line=out.slice(0,nl).trim();out=out.slice(nl+1);if(!line)continue;
        let j:any;try{j=JSON.parse(line);}catch{continue;}
        if(j.id===1&&!initialized){initialized=true;send({method:"initialized"});send({id:2,method:"hooks/list",params:{cwds:[projectCwd]}});}
        else if(j.id===2){
          if(j.error){finish(fallback(JSON.stringify(j.error)));return;}
          const parsed=pi.codexPeekHookTrustState(j.result,codexUserHooksFile(),BRIDGE_DIR);
          finish({...parsed,queried:true,error:"",checkedAt});
          return;
        }
      }
    });
    c.on("error",e=>finish(fallback(String((e as any).message||e))));
    c.on("close",code=>{if(!done)finish(fallback(err||`app-server exit ${code}`));});
    send({id:1,method:"initialize",params:{clientInfo:{name:"codex-peek",title:"Codex Peek",version:String(contextVersionSafe())},capabilities:{experimentalApi:true,requestAttestation:false}}});
  });
}
function contextVersionSafe():string { try{return String(require("../package.json").version||"0.0.0");}catch{return"0.0.0";} }
// 신뢰 상태를 바꾸는 두 파일(Codex 설정 파일=신뢰 기록 · 훅 파일)의 지문 — 바뀌었을 때만 바로 다시 확인한다(크기·수정 시각 · 없음='-').
function codexHookTrustFingerprint():string{
  const one=(f:string)=>{try{const st=fs.statSync(f);return st.size+":"+st.mtimeMs;}catch{return"-";}};
  return one(path.join(CODEX_HOME,"config.toml"))+"|"+one(codexUserHooksFile());
}
function refreshCodexPeekHookTrust(extensionRoot:string,projectCwd:string,force=false):Promise<CodexHookTrustSnapshot>{
  const key=normWs(projectCwd);
  const running=codexHookTrustCache.getQuery(key);if(running)return running;
  const fp=codexHookTrustFingerprint();
  if(!force){
    const snap=codexHookTrustCache.getSnapshot(key);
    if(snap&&!codexHookTrustRecheckDue({snapshot:snap,lastCheckAt:codexHookTrustCache.lastCheckAt(key),now:Date.now(),fingerprint:fp,lastFingerprint:codexHookTrustCache.getFingerprint(key),failures:codexHookTrustCache.failureCount(key)}))return Promise.resolve(snap);
  }
  codexHookTrustCache.markStarted(key,Date.now(),fp);
  const query=queryCodexPeekHookTrust(extensionRoot,projectCwd).then(s=>{codexHookTrustCache.setSnapshot(key,s);codexHookTrustCache.noteResult(key,s.queried===true);observeCodexHookTrustForReload(s);return s;}).finally(()=>{codexHookTrustCache.clearQuery(key);});
  codexHookTrustCache.setQuery(key,query);return query;
}
function dashboardCodexHookTrustCwd(extensionRoot:string):string { const ws=dashboardWorkspace();return ws?codexHookTrustCwd(ws):extensionRoot; }
async function showCodexHookTrustWarning(state:CodexHookTrustSnapshot,extensionRoot?:string):Promise<void>{
  const hooksFile=codexUserHooksFile();
  if(!state.queried){
    // 조회 실패(타임아웃·app-server 오류)는 '훅이 신뢰 안 됨'이라는 사실이 아니다 — 재신뢰로 오도하지 않고
    // 확인 실패로 정직하게 안내한다. 정상 승인도 하지 않는다(fail-closed — 대시보드 경보·ob4가 미확인 유지).
    const retry=tE("다시 확인","Check again");
    const pick=await vscode.window.showWarningMessage(tE(`Codex 훅 신뢰 상태를 확인하지 못했습니다(${state.error||"응답 없음"}). 확인 실패를 정상으로 승인하지 않지만, 훅 설정이 바뀐 것도 아닙니다 — Codex가 실행 중인지 확인한 뒤 다시 확인하세요.`,`Could not verify the Codex hook trust state (${state.error||"no response"}). The failed check is not approved as healthy, but it also does not mean your hooks changed — make sure Codex is running, then check again.`),retry);
    if(pick===retry&&extensionRoot){
      try{const t=await refreshCodexPeekHookTrust(extensionRoot,dashboardCodexHookTrustCwd(extensionRoot),true);
        if(t.ready)void vscode.window.showInformationMessage(tE("설정상 훅 전부의 신뢰가 확인됐습니다. 이 창의 Codex 실행 코어에는 창 리로드 후 반영됩니다(조회는 별도 프로세스라 현재 코어의 실행을 증명하지 않음).","All hooks are confirmed trusted in configuration. This window's Codex core picks them up after a window reload (the query runs in a separate process and does not prove the current core executes them)."));
        else await showCodexHookTrustWarning(t,extensionRoot);}catch{/* 재시도 실패 — 대시보드 경보 유지 */}
    }
    return;
  }
  if(Array.isArray(state.missingEvents)&&state.missingEvents.length){ // [2026-10-09] 등록이 빠진 훅=신뢰 안내가 아니라 다시 설치 안내
    const re=tE("다시 설치","Reinstall");
    const pickM=await vscode.window.showWarningMessage(tE(`Codex 훅 파일(${hooksFile})에 ${codexHookEventsKo(state.missingEvents)} 훅이 등록돼 있지 않습니다(이전 판으로 설치돼 빠짐 — 신뢰 문제가 아님). [다시 설치] 뒤 Codex 설정 → Hook에서 새로 생긴 훅을 신뢰하고 창을 리로드하세요.`,`The Codex hooks file (${hooksFile}) has no ${state.missingEvents.join("·")} hook registered (missing from an older install — not a trust issue). [Reinstall], then trust the new hook under Codex Settings → Hooks and reload the window.`),re);
    if(pickM===re&&extensionRoot)await runCodexHookInstallFlow(extensionRoot);
    return;
  }
  const review=tE("신뢰 방법 보기","Show trust steps");
  const status=state.found
    ? tE(`발견 ${state.required}개 중 신뢰 ${state.trusted}개 · 검토 필요 ${state.untrusted}개`,`found ${state.required}; trusted ${state.trusted}; review required ${state.untrusted}`)
    : tE("Codex Peek 훅 정의를 찾지 못함","Codex Peek hook definitions were not discovered");
  const pick=await vscode.window.showWarningMessage(tE(`Codex 사용자 실행 훅(${hooksFile})이 아직 준비되지 않았습니다(${status}). Codex 설정 → Hook에서 ${CODEX_PEEK_HOOK_NAME_LIST} 훅을 검토하고 신뢰하세요.`,`The Codex user-level runtime hooks (${hooksFile}) are not ready (${status}). In Codex Settings → Hooks, review and trust the ${CODEX_PEEK_HOOK_NAME_LIST} entries.`),review);
  if(pick===review)void vscode.window.showInformationMessage(tE(`Codex 설정 → Hook을 열어 ${hooksFile}에서 온 Codex Peek 명령 전부를 확인한 뒤 신뢰하세요. 플러그인 번들 훅은 일부 Codex 버전에서 목록에만 나타나고 실행되지 않아 사용자 훅을 실행 권위로 사용합니다. 신뢰를 마친 뒤 창을 리로드해야 훅이 실행되며, 이후 시작·재개한 Codex 대화로 구현 연결과 초록 표시가 자동 이동합니다.`,`Open Codex Settings → Hooks, inspect and trust the Codex Peek commands sourced from ${hooksFile}. Some Codex versions list plugin-bundled hooks without executing them, so the user hooks are the runtime authority. After trusting, reload the window so the hooks actually execute; afterwards, starting or resuming a Codex conversation moves the implementer link and green marker automatically.`),{modal:true});
}
async function runCodexHookInstallFlow(extensionRoot: string): Promise<boolean> {
  await codexHomeReady; // 대시보드·명령 팔레트·자동 제안 어느 입구든 실제 CODEX_HOME 확정이 중앙 선행조건이다.
  // P-5 마이그레이션 최선행(Codex 반례 봉합): hooks.json에 옛 형식 우리 훅이 있거나 빠진 훅이 있으면 — 일반 설치 모달(소유권 인수+자동 재기입)에 절대 못 떨어지게 여기서 차단.
  // owned/unowned 분기는 offerCodexHookMigration 내부(무표식=수동 안내만).
  {const mig=codexHookMigrationStatus();if(mig.needed){await offerCodexHookMigration(extensionRoot,mig.count,mig.missingEvents);return false;}}
  // [2026-10-10] 플러그인 조회 없이 사용자 훅 파일 상태만 본다(위 주석). 판독 불가='없음'이 아니다 — 덮어쓰지 않고 알린다.
  const userHooks=codexUserHookStatus();
  if(userHooks.unreadable){void vscode.window.showWarningMessage(tE(`Codex 훅 파일(${codexUserHooksFile()})을 읽지 못했습니다(${userHooks.unreadable}) — 설치 여부를 판정할 수 없어 파일을 바꾸지 않습니다. 파일 권한·내용을 확인해 주세요.`,`Could not read the Codex hooks file (${codexUserHooksFile()}) (${userHooks.unreadable}) — cannot tell whether hooks are installed, so the file was not changed. Check its permissions and content.`));return false;}
  if(userHooks.installed){
    const trust=await refreshCodexPeekHookTrust(extensionRoot,dashboardCodexHookTrustCwd(extensionRoot),true);
    if(trust.ready)void vscode.window.showInformationMessage(tE("Codex 사용자 훅 전부가 등록·신뢰 상태입니다. 이 창에서 방금 설치·신뢰를 바꿨다면 창 리로드 후부터 훅이 실행되고, 이후 시작·재개한 Codex 대화가 구현 세션으로 자동 고정됩니다.","All Codex user hooks are registered and trusted. If you just installed or trusted them in this window, they execute after a window reload; a started or resumed Codex conversation is then auto-pinned as the implementer."));
    else await showCodexHookTrustWarning(trust,extensionRoot);
    return trust.ready;}
  const yes=tE("설치","Install");
  const pick=await vscode.window.showInformationMessage(tE("Codex 구현 훅 설치","Install Codex implementer hooks"),{modal:true,detail:tE(`실행 훅 파일: ${codexUserHooksFile()}\n\n기존 사용자 훅을 보존한 채 우리 lifecycle 명령 전부를 hooks.json에 병합합니다(기존 파일은 먼저 백업). 설치 후 Codex 설정 → Hook에서 훅 전부를 별도로 검토·신뢰하고, 창을 리로드해야 훅이 실행됩니다.`,`Runtime hook file: ${codexUserHooksFile()}\n\nThis merges our lifecycle commands into hooks.json while preserving existing user hooks and backing up the file first. Afterwards, review and trust the hooks separately under Codex Settings → Hooks, then reload the window so they execute.`)},yes);
  if(pick!==yes)return false;
  const installed=installCodexUserRuntimeHooks();
  if(!installed.ok){void vscode.window.showErrorMessage(tE(`Codex 사용자 훅 병합 실패: ${installed.reason||"알 수 없는 이유"}`,`Failed to merge Codex user hooks: ${installed.reason||"unknown reason"}`));return false;}
  const trust=await refreshCodexPeekHookTrust(extensionRoot,dashboardCodexHookTrustCwd(extensionRoot),true);
  if(trust.ready)void vscode.window.showInformationMessage(tE("Codex 구현 훅 설치·신뢰 확인 완료입니다. 창을 리로드해야 이 창의 Codex 실행 코어에 반영되며, 이후 시작·재개한 Codex 대화가 구현 세션으로 자동 고정됩니다.","Codex implementer hooks are installed and trusted. Reload the window so this window's Codex core picks them up; afterwards a started or resumed Codex conversation is auto-pinned as the implementer."));
  else await showCodexHookTrustWarning(trust,extensionRoot);
  return true;
}

// 동시성·중복 계약(auto=창당 1회·명시 진입=항상·실행 중 명시 요청=종료 후 정확히 1회 재실행·조용 실패=auto
// 재시도 허용)은 순수 게이트(createCodexHookOfferGate)가 담당 — 테스트가 같은 팩토리로 순서를 실행 검증.
const codexHookOfferGate=(require("../bridge/codex-plugin-install.js") as {createCodexHookOfferGate:()=>{enter:(a:boolean)=>{act:string};finish:()=>{act:string};silentAutoFail:()=>void}}).createCodexHookOfferGate();
let codexHookOfferQueuedRoot:string|null=null; // 큐에 보존된 명시 요청의 extensionRoot(게이트는 큐 '유무'만 관리)
async function maybeOfferCodexHookSetup(extensionRoot:string,auto=false):Promise<void>{
  const e=codexHookOfferGate.enter(auto);
  if(e.act==="queued"){codexHookOfferQueuedRoot=extensionRoot;return;}
  if(e.act!=="run")return;
  try{await maybeOfferCodexHookSetupBody(extensionRoot,auto);}
  finally{
    const f=codexHookOfferGate.finish();
    if(f.act==="rerun"){const root=codexHookOfferQueuedRoot||extensionRoot;codexHookOfferQueuedRoot=null;await maybeOfferCodexHookSetup(root,false);}
  }
}
async function maybeOfferCodexHookSetupBody(extensionRoot:string,auto:boolean):Promise<void>{
  // 부팅 자동 안내는 Codex가 구현자인 프로젝트(C-C)에서만 의미가 있다 — Claude↔Codex 사용자에게 매 창
  // 로드마다 플러그인 설치를 권하면 소음일 뿐이다(사용자 실보고 2026-08-26: 리로드마다 반복). 명시 진입
  // (C-C 모드 클릭·installCodexHooks 명령)은 auto=false라 그대로 안내한다. 게이트 auto 1회는 되돌려
  // 이후 C-C 전환 시 이 창에서도 안내가 살아 있게 한다.
  if(auto){const ws0=dashboardWorkspace();if(!(ws0&&loadContract(ws0).harnessMode==="codex-codex")){codexHookOfferGate.silentAutoFail();return;}}
  // P-5 마이그레이션 최선행(Codex 반례 봉합): 플러그인 부재·부분 legacy(개수 미달)여도 hooks.json에 옛 형식
  // 우리 훅이 하나라도 있으면 일반 설치 모달(소유권 인수+자동 재기입)보다 먼저 소유권 판정 경로로 보낸다.
  const mig=codexHookMigrationStatus();
  if(mig.needed){await offerCodexHookMigration(extensionRoot,mig.count,mig.missingEvents);return;}
  // [2026-10-10] 플러그인 조회 없이 사용자 훅 파일 상태만 본다(runCodexHookInstallFlow 위 주석 — 플러그인 조회 실패로 매번 멈추던 결함).
  // 판독 불가='없음'이 아니다 — 자동 진입은 조용히 물러나고(대시보드 경보가 표시), 명시 진입은 알린다.
  const uh=codexUserHookStatus();
  if(uh.unreadable){
    if(auto){codexHookOfferGate.silentAutoFail();return;}
    void vscode.window.showWarningMessage(tE(`Codex 훅 파일(${codexUserHooksFile()})을 읽지 못했습니다(${uh.unreadable}) — 설치 여부를 판정할 수 없어 파일을 바꾸지 않습니다. 파일 권한·내용을 확인해 주세요.`,`Could not read the Codex hooks file (${codexUserHooksFile()}) (${uh.unreadable}) — cannot tell whether hooks are installed, so the file was not changed. Check its permissions and content.`));
    return;
  }
  if(uh.installed){
    const trust=await refreshCodexPeekHookTrust(extensionRoot,dashboardCodexHookTrustCwd(extensionRoot),true);
    // 창로드 오경고 방지(P-5): 자동 진입에서 조회 실패(타임아웃·Codex 미실행)는 '미신뢰 사실'이 아니므로
    // 재신뢰로 오도하는 팝업을 띄우지 않는다. fail-closed는 유지 — 대시보드 경보·ob4가 미확인을 계속 표시.
    // 팝업을 안 보여줬으므로 게이트의 auto 1회 소진을 되돌린다(이후 명시 진입·auto 재시도 모두 안내 가능).
    if(!trust.ready){if(auto&&!trust.queried){codexHookOfferGate.silentAutoFail();return;}await showCodexHookTrustWarning(trust,extensionRoot);}
    return;}
  const review=tE("설치 내용 보기","Review & install"),later=tE("나중에","Later");
  const pick=await vscode.window.showInformationMessage(tE("Codex Bridge: Codex↔Codex에서 매 턴 검증을 강제하려면 실제로 실행되는 Codex 사용자 lifecycle 훅(hooks.json)이 필요합니다. 아직 설치되지 않았습니다.","Codex Bridge: enforcing every Codex↔Codex turn requires executable Codex user-level lifecycle hooks (hooks.json). They are not installed yet."),review,later);
  if(pick===review)await runCodexHookInstallFlow(extensionRoot);
}

// 판독 실패 사유를 화면 언어로 만든다 — hook-setup의 unreadable 문장은 한국어라 영문에 그대로 넣으면
// 언어가 섞인다(검증 [보완]). 언어 중립 값(kind·code)만 쓰고 문장은 여기서 만든다.
function hookUnreadableReason(st: { kind?: "read" | "parse" | null; code?: string | null }, en: boolean): string {
  const code = st && st.code ? String(st.code) : "";
  if (st && st.kind === "parse") return en ? "the file content is not valid JSON" : "파일 내용이 올바른 JSON이 아님";
  if (en) return code ? `read failed: ${code}` : "read failed";
  return code ? `읽기 실패: ${code}` : "읽기 실패";
}
// 판독 실패는 두 종류다 — 읽지 못함 / 내용이 JSON이 아님. 둘 다 '훅 미등록'이 아니므로 미등록 안내로
// 흘려보내면 안 된다. kind를 read로만 좁혔다가 parse가 미등록 경로로 새어나간 회귀를 봉합한 자리다.
function hookStatusUnknownMsg(st: { kind?: "read" | "parse" | null; code?: string | null }, en: boolean): string {
  const why = hookUnreadableReason(st, en);
  return en
    ? `Codex Bridge: could not determine hook registration from the Claude Code settings — ${why}`
    : `Codex Bridge: Claude Code 설정을 판독하지 못해 훅 등록 상태를 확인할 수 없습니다 — ${why}`;
}

// 활성화 시: 훅 미등록이면 알림 1회(다시 묻지 않음 선택 가능). 명령 codexBridge.installHooks로 언제든 다시 실행 가능.
const HOOKS_PROMPT_DISMISSED = path.join(BRIDGE_DIR, "hooks-prompt-dismissed");
async function maybeOfferHookSetup(): Promise<void> {
  try {
    const st = hookSetup.detectHooks(claudeSettingsFile());
    if (st.installed) return;
    // 설정을 '읽지 못한' 것과 '훅이 없는' 것은 다르다. 판독 실패에 미등록 안내를 띄우면 사용자가
    // 이미 있는 훅을 다시 설치하려 하고, 설치 모달은 또 형식 문제라고 설명한다(검증 blocker 반례).
    // ⚠ '다시 묻지 않음' 확인보다 앞에 둔다 — 그 표식은 '설치 제안을 그만 보겠다'는 뜻이고,
    //   '설정을 읽지 못한다'는 사실 고지는 성격이 다르다(검증 [주의] 반영).
    if (st.unreadable) {
      void vscode.window.showWarningMessage(tE(hookStatusUnknownMsg(st, false), hookStatusUnknownMsg(st, true)));
      return;
    }
    const total = hookSetup.OUR_HOOKS.length;
    // 부분 미등록(일부는 이미 우리 훅)은 '확장 업데이트로 기대 훅이 늘어난 세대 드리프트'다 — 이미 훅 관리에
    // 동의한 사용자에게 매 창 로드 안내를 반복하는 대신(실보고 2026-08-26), 설치와 같은 병합 루틴으로 조용히
    // 채우고(수정 전 백업 생성·타인 훅 보존 — install.js 재배포의 기존 계약과 동일) 결과만 1회 알린다.
    // 전무(0개 등록)는 최초 설치 동의가 없는 상태이므로 아래 제안 경로를 유지한다.
    if (st.missing.length < total) {
      const tok = hookSetup.resolveNodeToken(nodeTokenCandidates());
      const healed = tok ? hookSetup.installHooks(claudeSettingsFile(), BRIDGE_DIR, tok.token) : null;
      if (healed && healed.ok && hookSetup.detectHooks(claudeSettingsFile()).installed) {
        void vscode.window.showInformationMessage(tE(`Codex Bridge: 확장 업데이트로 추가된 검증 훅 ${st.missing.length}개를 자동 등록했어요(기존 등록 동의의 연장 · 수정 전 백업 생성). 새로 시작하는 Claude Code 세션부터 적용됩니다.`, `Codex Bridge: auto-registered ${st.missing.length} verification hook(s) added by an extension update (extends your existing registration · a backup was made first). Applies from newly started Claude Code sessions.`));
        return;
      }
      // 자가치유 실패는 '설치 제안'이 아니라 '고장 사실 고지'다 — '다시 묻지 않음' 표지(제안 거절 의사)로
      // 막지 않는다(unreadable 고지가 표지보다 앞서는 것과 같은 계보 — 검증 blocker 2026-08-26: 표지가 있으면
      // 미완 등록이 조용히 남는 침묵 유실). 수동 등록 입구를 함께 연다. 문구는 언어 혼합 금지 — ko/en 각자 생성.
      const whyKo = !tok ? "훅을 실행할 node를 찾지 못함" : (healed && !healed.ok ? "설정 병합 실패" : "병합 후에도 등록 미완");
      const whyEn = !tok ? "no usable node executable" : (healed && !healed.ok ? "settings merge failed" : "registration still incomplete after merge");
      const manual = tE("설치 내용 보기", "Review & install");
      const pickHeal = await vscode.window.showWarningMessage(tE(`Codex Bridge: 확장 업데이트로 필요한 검증 훅 ${total}개 중 ${st.missing.length}개가 미등록인데 자동 등록에 실패했습니다(${whyKo}) — 수동 등록이 필요합니다.`, `Codex Bridge: ${st.missing.length} of ${total} required verification hooks are unregistered and auto-registration failed (${whyEn}) — manual registration is needed.`), manual);
      if (pickHeal === manual) await runHookInstallFlow();
      return;
    }
    if (fs.existsSync(HOOKS_PROMPT_DISMISSED)) return;
    const review = tE("설치 내용 보기", "Review & install");
    const never = tE("다시 묻지 않음", "Don't ask again");
    const pick = await vscode.window.showInformationMessage(
      tE(`Codex Bridge: 검증 훅 ${total}개 중 ${st.missing.length}개가 아직 등록되지 않았습니다 — Claude Code가 매 턴 검증을 부르려면 전부 필요합니다.`, `Codex Bridge: ${st.missing.length} of ${total} verification hooks are not registered yet — Claude Code needs all of them to run verification.`),
      review, never,
    );
    if (pick === never) { try { fs.writeFileSync(HOOKS_PROMPT_DISMISSED, new Date().toISOString(), "utf8"); } catch { /* ignore */ } return; }
    if (pick === review) await runHookInstallFlow();
  } catch { /* best-effort — 제안 실패가 활성화를 막지 않음 */ }
}

export function activate(context: vscode.ExtensionContext): void {
  let markCodexHomeReady: (()=>void)|null=null;
  codexHomeIsReady=false;
  codexHomeReady=new Promise<void>((resolve)=>{markCodexHomeReady=resolve;});
  deployBridgeRuntime(context); // 마켓 설치: 번들 브릿지를 ~/.codex-bridge에 자동 배치(레포 수동 설치는 stamp 없음 → 존중)
  syncCodexBin(); // 브릿지가 쓸 codex 경로를 최신 확장 기준으로 기록
  syncClaudeBin(context.extension.id); // 도우미가 쓸 Claude Code 위치를 이 창에 올라온 확장 기준으로 기록
  // 확장 목록이 바뀌면(설치·업데이트·되돌리기) Codex·Claude 위치 기록을 함께 다시 맞춘다(Codex 는 종전 활성화·설정 변경 때만)
  context.subscriptions.push(vscode.extensions.onDidChange(() => { syncCodexBin(); syncClaudeBin(context.extension.id); }));
  ensureLangInitialized(); // 첫 실행: language.json 없으면 VS Code UI 언어로 초기값 저장(이후엔 대시보드 토글이 정본)
  // ★포커스 귀속 초기화: 지금 포커스 상태와 현재 설정 모델을 관찰값으로만 기록(활성화 시점 값 자체는 귀속하지 않음 —
  //   '변경' 이벤트에서만 귀속). 이후 포커스 변화를 추적해 '설정 변경이 내 포커스 구간에서 일어났나'를 판정한다.
  if (vscode.window.state.focused) { focusStartMs = Date.now(); focusEndMs = null; }
  lastSeenSettingsModel = readClaudeSettingsModel();
  context.subscriptions.push(vscode.window.onDidChangeWindowState((e) => {
    if (e.focused) { focusStartMs = Date.now(); focusEndMs = null; }
    else if (focusStartMs !== null && focusEndMs === null) focusEndMs = Date.now();
  }));
  context.subscriptions.push(vscode.commands.registerCommand("codexBridge.installHooks", () => { void runHookInstallFlow(); }));
  context.subscriptions.push(vscode.commands.registerCommand("codexBridge.installCodexHooks", () => { void (async()=>{await codexHomeReady;await runCodexHookInstallFlow(context.extensionUri.fsPath);})(); }));
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("codexBridge.codexPath")) syncCodexBin();
    }),
  );
  // 상한 TURN_CAP: 증분 판독이 보존하는 '완전한 턴' 수 — 초과 표시 요청은 잘린 턴(user:null 합성)을 만들므로 잠금(설정 UI maximum과 동치·수기 편집 방어).
  const turnsN = () => Math.min(TURN_CAP, Math.max(1, vscode.workspace.getConfiguration("codexBridge").get<number>("recentTurns", 5)));
  const dashboard = new Dashboard(context.extensionUri, turnsN);
  // 창 리로드로 복원되는 대시보드 탭 되살리기 — 미등록이면 복원 탭이 스크립트 없는 영구 빈 화면(사용자 실측 2026-07-06).
  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer("codexBridge", {
      deserializeWebviewPanel: async (panel) => {
        // 복원 패널 '입양'은 새 생성 경로와 다른 길이라 잔여 변수(직렬화 시점 옵션·이중 리로드·ext host 재시작
        // 비대칭)가 '낡은 화면' 반복 증상의 온상이었다(양 감사 합의 2026-07-10) — 복원 탭은 즉시 닫고,
        // 검증된 새 생성 경로로 같은 자리(viewColumn)에 다시 연다(재열기=항상 정상이라는 사용자 실측과 동일 보장).
        const col = panel.viewColumn;
        try { panel.dispose(); } catch { /* 이미 닫힘 */ }
        try { dashboard.show(col); } catch (e) {
          vscode.window.showWarningMessage(tE("대시보드 복원에 실패했어요 — 상태바에서 새로 열어주세요.", "Failed to restore the dashboard — open it again from the status bar."));
        }
      },
    }),
    // 정적 새탭 2종도 리로드 후 죽은 탭으로 남지 않게 — 정적 내용이라 재베이크 비용 0(감사 지적 2026-07-10).
    vscode.window.registerWebviewPanelSerializer("codexBridgeReconGuide", {
      deserializeWebviewPanel: async (panel) => { try { panel.dispose(); } catch { /* 무해 */ } try { openReconGuide(); } catch { /* 무해 */ } },
    }),
    vscode.window.registerWebviewPanelSerializer("codexBridgeMapModeGuide", {
      deserializeWebviewPanel: async (panel) => { try { panel.dispose(); } catch { /* 무해 */ } try { openMapModeGuide(); } catch { /* 무해 */ } },
    }),
    vscode.window.registerWebviewPanelSerializer("codexBridgeScoutHealth", {
      // 재베이크 금지(Codex 반례: 스크립트 없는 정적 패널이라 원래 ws를 저장할 수 없어, 그 순간의 활성 폴더로
      // 다시 구우면 다중 루트에서 '다른 프로젝트 리포트'가 됨) — 리포트는 '열 때 기준' 문서이므로 죽은 탭만 정리.
      deserializeWebviewPanel: async (panel) => { try { panel.dispose(); } catch { /* 무해 */ } },
    }),
  );
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 950);
  status.command = "codexBridge.openDashboard"; // 클릭=대시보드. 확인/대시보드 선택은 호버 툴팁의 클릭 링크로(상태바 '바로 위')
  status.name = "Codex Bridge";

  // 검증 진행 '흐름' = [🧑Claude] ▶▶검증중 [🔍Codex] 를 인접한 3개 항목으로 표현. 상태바 항목 1개는 색이 1개뿐이라,
  // 박스별 색을 주려면 항목을 나눠야 한다(우선순위 953>952>951이라 왼→오 인접 배치). 진행 중에만 보이고 평소 숨김.
  // 배경 '채움색'은 VS Code가 error/warning만 허용 → 단계 구분은 '글자색'으로(빨강 배경은 무결성 경보 전용).
  const fClaude = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 953);
  const fArrow = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 952);
  const fCodex = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 951);
  for (const it of [fClaude, fArrow, fCodex]) { it.command = "codexBridge.openDashboard"; it.name = tE("Codex Bridge 검증 진행","Codex Bridge verify progress"); }
  const flowHide = () => { fClaude.hide(); fArrow.hide(); fCodex.hide(); };
  context.subscriptions.push(fClaude, fArrow, fCodex);

  // 무결성 경보: 미확인 동안 '지속 빨강', 확인(ack)하면 사라짐. (새 경보 직후 점멸은 그 반복 setter가 호버를 닫는 부작용이 있어 제거했다 —
  // 아래 pulseIfNew/pulseTimer/lastErrCount는 호환용으로 남았으나 점멸하지 않는다.)
  let lastErrCount = 0;
  let lastRenderKey = ""; // 멱등 가드: 직전 '최종 표시 모델' 키. 같으면 render가 상태바/flow setter를 한 번도 안 불러 $setEntry RPC가 안 나가고 호버가 닫히지 않는다.
  let pulseTimer: NodeJS.Timeout | undefined;
  // pulse(새 경보 직후 500ms 간격 backgroundColor 점멸)는 제거했다 — 그 반복 setter가 render 멱등 가드를 '우회'해 $setEntry RPC를 일으켜,
  // 새 경보가 막 떴을 때 호버를 읽으려 하면 금세 닫히던 원인이었다(Codex 검증). 빨강 배경은 error 분기에서 '단일'로 설정(점멸 없이도 미확인 동안 지속 빨강).
  const pulseIfNew = (count: number) => { lastErrCount = count; };

  const render = () => {
    const ws = dashboardWorkspace();
    const hmode = ws ? loadContract(ws).harnessMode : "claude-codex";
    if (ws && hmode === "codex-codex") {
      syncCodexImplementerAutoPin(ws);
      if(codexHomeIsReady){const beforeTrust=codexHookTrustForWorkspace(ws)?.checkedAt||0;
      void refreshCodexPeekHookTrust(context.extensionUri.fsPath, codexHookTrustCwd(ws)).then((after)=>{if(after.checkedAt!==beforeTrust)scheduleRender();});}
    }
    const rawLink = workspaceLink(loadLinks(), ws);
    const link = verifierLinkForMode(rawLink, hmode);
    const fullyLinked = !!link?.codexSession && (hmode !== "codex-codex" || (!!rawLink?.implementerSession && rawLink.implementerSession !== link.codexSession));
    const file = link?.codexSession ? findRolloutById(link.codexSession) : null;
    const snip = file ? firstSnippet(file) : "";
    // 검증 진행 흐름: 진행 중이면 메인 항목을 숨기고 [🧑Claude] ▶▶검증중 [🔍Codex] 3개 항목으로 단계별(글자)색을 보인다.
    const live = computeLiveStage(link?.codexSession ?? null);
    // 두뇌 drift/세션없음을 상태바 갱신 경로에서도 계산(부수효과 — 항상 수행) → 대시보드를 안 열어도 경고가 상태바에 뜬다. 그 뒤 integrity를 읽는다.
    syncBrainDriftFor(ws);
    syncSessionMissing(ws);
    syncCodexHookHealth(ws);
    const allIg = readVisibleIntegrity(ws);
    const errs = allIg.filter((e) => !e.ack && e.severity === "error");
    const warns = allIg.filter((e) => !e.ack && e.severity === "warning");
    // 우선순위 error > warning > flow: 미확인 경보(빨강/노랑)가 있으면 상태바는 그걸 보인다(무결성 가시화 우선). 진행 flow는 대시보드 스트립엔 계속 보임.
    const flowActive = !!live && !errs.length && !warns.length && ["claude", "codex-req", "codex-gen", "rejudge"].includes(live.key);

    // ★멱등 가드: 상태바/flow에 '실제로 반영될 최종 표시 모델'이 직전과 같으면 setter를 한 번도 호출하지 않는다 → VS Code $setEntry RPC가 안 나가
    // 호버가 닫히지 않는다(render는 BRIDGE_DIR watch·15초 poll로 자주 돌지만 표시가 같으면 무시).
    // ★키는 '입력 상태 전부'가 아니라 '지금 상태바를 잡는 mode의 표시 요소'만 담는다. 예: 경보(error/warning)가 떠 있으면 연결/스니펫/flow는
    //   화면에 안 보이므로 키에서 제외 → 경보 툴팁을 읽는 중 phase.json(live)·링크 변화로 호버가 닫히지 않는다. pulse(별도 타이머)는 키 밖.
    const mode = (flowActive && live) ? "flow" : errs.length ? "error" : warns.length ? "warning" : !ws ? "noWs" : fullyLinked ? "linked" : "unlinked";
    // 탐색(3트랙) 상태 줄 — 상태바만으로 '지금 어떤 흐름이 돌고 탐색 타이밍인지' 판단 가능해야(사용자 요청 2026-07-06).
    // 2트랙이면 빈 문자열(기존 표시 무변화=무회귀). 내부 리더는 전부 5s 캐시 재사용 — 렌더 경로 비용 최소.
    const scoutSb = (() => {
      if (!ws || (mode !== "linked" && mode !== "unlinked")) return "";
      try {
        if (loadContract(ws).scoutMode !== "on") return "";
        const live = readScoutLive(ws);
        if (live) { const armN = scoutNameExt(ws, live.arm === "deepseek" ? "deepseek" : live.arm === "codex" ? "codex" : "self"); return tE(`정찰(3트랙): 지도 생성중… (${armN} · ${new Date(live.startedAt).toLocaleTimeString()} 시작)`, `recon (3-track): generating map… (${armN} · started ${new Date(live.startedAt).toLocaleTimeString()})`); }
        const sc = readScopeState(ws);
        const maps = readScoutMaps(ws);
        const stale = computeScoutMapStale(ws, sc, maps);
        const scout = !sc ? tE("대기", "idle")
          : sc.note === "no-git" ? tE("변경 기록 없음 — 힌트 불가 · 지도는 최근 수정 기준(직접/자동 지시 실행)", "no change history — hints unavailable · maps from recent edits (direct/auto-directive runs)")
          : sc.note === "no-changes" ? tE("대기(변경 없음)", "idle (no changes)")
          : sc.note === "error" ? tE("변경 기록 읽기 실패", "couldn't read change history")
          : tE(`변경 감지 동작 중 — 후보 ${sc.suggestion?.candidates.length ?? 0}개`, `change sensing active — ${sc.suggestion?.candidates.length ?? 0} candidate(s)`);
        const n = maps?.count ?? 0;
        const last = maps?.latest?.ts ? new Date(maps.latest.ts).toLocaleString() : "";
        const mapsTxt = n
          ? tE(` · 지도 ${n}장(마지막 ${last || "?"}${stale ? ` · 이후 파일 ${stale}개 더 바뀜 = 지도 낡음` : ""})`, ` · ${n} map(s) (last ${last || "?"}${stale ? `, ${stale} file(s) changed since = map stale` : ""})`)
          : tE(" · 지도 없음 — 직접/자동 지시 실행으로 생성", " · no maps — generated on direct/auto-directive runs");
        return tE("정찰(3트랙): ", "recon (3-track): ") + scout + mapsTxt;
      } catch { return ""; }
    })();
    // 두뇌 '실제 답' 정보 줄(연결/미연결 툴팁 공용) — 앱 UI 표기가 서로 어긋나도 믿을 정본(대화 기록 실측).
    const ba = (mode === "linked" || mode === "unlinked") ? brainActualTexts(ws) : { cc: "", cx: "", sig: "" };
    let implActual = ba.cc;
    if (hmode === "codex-codex" && rawLink?.implementerSession) { try { const f=findRolloutById(rawLink.implementerSession); if(f){const sm=sessionModelMetaForProject(f,ws);const at=Date.parse(sm.ts||"");implActual=(sm.model||tE("미상","unknown"))+" · "+(sm.effort||tE("미상","unknown"))+(Number.isFinite(at)?" · "+ageLabel(Date.now()-at,loadLangExt()==="en"):"");} } catch { /* 정보 줄만 */ } }
    const baLine = (mode === "linked" || mode === "unlinked")
      ? (hmode === "codex-codex" ? tE(`두뇌 실제 답 — 구현 Codex: ${implActual} · 검증 Codex: ${ba.cx}`, `actual answers — implementer Codex: ${implActual} · verifier Codex: ${ba.cx}`) : tE(`두뇌 실제 답 — Claude: ${ba.cc} · Codex: ${ba.cx}`, `actual answers — Claude: ${ba.cc} · Codex: ${ba.cx}`))
      : "";
    // LLM 호출 여부 상시 줄(사용자 요청 2026-07-08: 대시보드 안 열어도 상태바에서 판단) — '지금 실행 중' live 신호만
    // 말한다(다음 턴 지시·예약까지 단정 금지 — Codex 보완).
    // 게이트(감사 2026-07-09): 3트랙(scoutMode=on)일 때만 라이브를 읽는다 — 2트랙에서 잔존/수동 live 파일이
    // 정찰 문구를 노출하는 비대칭 차단. flow 모드에서도 읽는 이유: 자동 지시 경로(Claude 턴 안 러너 실행)가
    // 정찰의 '주 실행 경로'인데 그 동안 상태바가 flow 3박스로 바뀌어 표시가 전멸하던 실구멍(감사 B-A) — 3박스 툴팁에 병기.
    const scoutOn = !!ws && (() => { try { return loadContract(ws).scoutMode === "on"; } catch { return false; } })();
    const scoutLiveNow = scoutOn && ws && (mode === "linked" || mode === "unlinked" || mode === "flow") ? readScoutLive(ws) : null;
    const scoutLiveArmName = scoutLiveNow ? scoutNameExt(ws, scoutLiveNow.arm === "deepseek" ? "deepseek" : scoutLiveNow.arm === "codex" ? "codex" : "self") : ""; // 담당 이름 정본(모드 기본 반영)
    const llmLine = (mode === "linked" || mode === "unlinked")
      ? (scoutLiveNow
        ? tE(`⚡ LLM 호출 중: 정찰 지도 생성(${scoutLiveArmName})`, `⚡ LLM call in flight: recon map (${scoutLiveArmName})`)
        : scoutOn
        ? tE("지금 실행 중인 LLM 호출 없음 — 변경 감지는 LLM 없이 자동 · 관찰 일지는 추가 LLM 없이 자동 누적", "no LLM call running now — change sensing runs without LLM · the field journal accrues with no extra LLM")
        : tE("지금 실행 중인 LLM 호출 없음", "no LLM call running now")) // 2트랙: 정찰 기능(변경 감지·일지) 설명은 사실이 아니므로 뗌(감사 B-D)
      : "";
    const key = JSON.stringify({
      mode,
      hmode,
      // ★언어도 표시 요소다 — 없으면 언어 전환 후 상태바가 '표시 동일'로 오판돼 갱신을 스킵, 옛 언어 텍스트가 잔존한다(사용자 실측 버그).
      lang: loadLangExt(),
      // error/warning mode: 실제 tooltip 줄은 [...errs,...warns].slice(-4), label은 kind 집합으로 결정 → 그 표시 요소만 담는다.
      alert: (mode === "error" || mode === "warning")
        // 실제 노출 줄에 맞춘다: error 분기 tooltip은 [...errs,...warns].slice(-4), warning 분기 tooltip은 warns.slice(-3).
        ? { l: (mode === "error" ? [...errs, ...warns].slice(-4) : warns.slice(-3)).map((x) => `${x.severity}|${x.kind}|${x.detail || ""}|${x.sig || ""}`),
            ne: errs.length, nw: warns.length,
            ek: errs.map((x) => x.kind).sort().join(","), wk: warns.map((x) => x.kind).sort().join(","),
            blocked: errs.some((x) => x.sig === "session-missing:blocked") }
        : null,
      flow: (mode === "flow" && live) ? `${live.key}|${live.round}|${live.label}|${live.color}` : null,
      link: mode === "linked" ? `${link?.codexSession || ""}|${link?.linkedAt || ""}|${!!file}|${snip}` : null,
      scout: scoutSb || null, // 3트랙 상태·지도 수도 표시 요소 — 빠지면 지도 추가 후 툴팁이 낡은 수를 유지
      // 실제 답은 '모델 정체'만 키에 담는다(sig) — 경과 시간까지 담으면 매분 키가 바뀌어 열려 있는 호버가 분마다 닫힌다
      // (멱등 가드의 존재 이유). 대가: 툴팁의 '분 전' 표기는 다른 상태 변화가 있을 때 갱신(모델이 바뀌면 항상 즉시 갱신).
      ba: ba.sig || null,
      llm: scoutLiveNow ? scoutLiveNow.arm : "none", // LLM 상시 줄+flow 병기의 정찰 라이브 상태 — 켜짐/꺼짐 전환 시 즉시 갱신
    });
    if (key === lastRenderKey) return; // 표시 동일 → status/flow 갱신 전체 skip(불필요 RPC·호버 닫힘 방지)
    lastRenderKey = key;

    if (!ws) {
      status.text = "$(plug) Codex";
      status.tooltip = tE("워크스페이스 없음","no workspace");
      status.backgroundColor = undefined; // 무결성 빨강 등 이전 색 잔존 방지(아래 무결성 분기가 다시 칠할 수 있음)
    } else if (link?.codexSession) {
      // $(telescope) 접미 = 3트랙 탐색 켜짐 신호 — 대시보드를 안 열어도 상태바만으로 인지(툴팁에 상세 흐름).
      // 지도 생성이 실제 도는 동안만 '탐색중' 라벨(회전 아이콘) — 평시엔 아이콘만(거짓 신호 방지: 늑대소년 회피).
      const scoutBusy = scoutSb.includes(tE("지도 생성중…", "generating map…"));
      status.text = `$(link) Codex: ${(snip || link.codexSession).slice(0, 14)}` + (scoutBusy ? " $(sync~spin) " + tE("탐색중", "scouting") + (scoutLiveNow && scoutLiveNow.arm === "deepseek" ? "·DeepSeek" : scoutLiveNow && scoutLiveNow.arm === "codex" ? "·Codex" : "") : scoutSb ? " $(telescope)" : "");
      status.tooltip = new vscode.MarkdownString(
        tE(`**Codex Bridge — 연결됨**\n\n`,`**Codex Bridge — linked**\n\n`) +
          tE(`세션: `,`session: `) + `\`${link.codexSession}\`\n\n` +
          tE(`주제: `,`topic: `) + `${snip || "-"}\n\n` +
          tE(`연결: `,`linked: `) + `${link.linkedAt ? new Date(link.linkedAt).toLocaleString() : "-"}\n\n` +
          (file ? "" : tE("⚠️ 세션 파일을 찾을 수 없음\n\n","⚠️ session file not found\n\n")) +
          (scoutSb ? scoutSb + "\n\n" : "") +
          (baLine ? baLine + "\n\n" : "") +
          (llmLine ? llmLine + "\n\n" : "") +
          tE(`클릭 → 대시보드`,`click → dashboard`),
      );
      status.backgroundColor = file ? undefined : new vscode.ThemeColor("statusBarItem.warningBackground");
    } else {
      status.text = "$(plug) " + tE("Codex: 미연결","Codex: not linked") + (scoutSb.includes(tE("지도 생성중…", "generating map…")) ? " $(sync~spin) " + tE("탐색중", "scouting") + (scoutLiveNow && scoutLiveNow.arm === "deepseek" ? "·DeepSeek" : scoutLiveNow && scoutLiveNow.arm === "codex" ? "·Codex" : "") : scoutSb ? " $(telescope)" : "");
      status.tooltip = tE("연결된 Codex 세션 없음 · 클릭 → 대시보드에서 연결","No linked Codex session · click → link in dashboard") + (scoutSb ? " · " + scoutSb : "") + (baLine ? " · " + baLine : "") + (llmLine ? " · " + llmLine : "");
      status.backgroundColor = undefined;
    }
    if (flowActive && live) {
      if (pulseTimer) { clearInterval(pulseTimer); pulseTimer = undefined; } lastErrCount = 0;
      status.hide(); // 흐름 표시 중엔 메인 1줄 대신 3박스
      const toCodex = live.key === "codex-req" || live.key === "codex-gen";
      const toClaude = live.key === "rejudge";
      const c = new vscode.ThemeColor(live.color);
      fClaude.text = hmode === "codex-codex" ? "$(person) Codex" : "$(person) Claude";
      fClaude.color = (toClaude || live.key === "claude") ? c : undefined; // 활성 쪽만 색
      fCodex.text = "$(search) Codex";
      fCodex.color = toCodex ? c : undefined;
      // 정찰 라이브는 '글자'로 병기(2026-07-09 사용자 정정: 아이콘·툴팁만으론 2트랙의 작업중/검증중 같은 시각 신호가 아님)
      fArrow.text = (toCodex ? "$(arrow-right) " + tE("검증중","verifying") + " $(arrow-right)" : toClaude ? "$(arrow-left) " + tE("반영중","applying") + " $(arrow-left)" : "$(sync~spin) " + tE("작업중","working")) + (live.round > 1 ? ` ·${live.round}R` : "") + (scoutLiveNow ? " $(telescope) " + tE("탐색중","scouting") + (scoutLiveNow.arm === "deepseek" ? "·DeepSeek" : scoutLiveNow.arm === "codex" ? "·Codex" : "") : "");
      fArrow.color = c;
      // LLM 문구는 단계별 사실만(감사 B-B: 전 단계 'Codex 검증' 단정은 claude/rejudge 단계에서 거짓): Codex 호출
      // 단계만 검증 LLM, claude/rejudge는 Claude 작업/반영. 정찰 러너가 이 턴 안에서 돌면(자동 지시 주 경로) 병기(감사 B-A).
      const flowLlm = toCodex
        ? tE(`\n\n⚡ LLM 호출 중: Codex 검증`,`\n\n⚡ LLM call in flight: Codex verification`)
        : toClaude
        ? (hmode === "codex-codex" ? tE(`\n\n구현 Codex가 검증 답을 반영 중`,`\n\nImplementer Codex is applying the verdict`) : tE(`\n\nClaude가 검증 답을 반영 중`,`\n\nClaude is applying the verdict`))
        : (hmode === "codex-codex" ? tE(`\n\n구현 Codex 작업 중`,`\n\nImplementer Codex working`) : tE(`\n\nClaude 작업 중`,`\n\nClaude working`));
      const flowScout = scoutLiveNow
        ? tE(`\n\n⚡ 정찰 지도 생성 중(${scoutLiveArmName}) — 이 턴 안에서 실행`,`\n\n⚡ recon map generating (${scoutLiveArmName}) — running inside this turn`)
        : "";
      fArrow.tooltip = new vscode.MarkdownString(tE(`**검증 진행 — `,`**verify progress — `) + `${live.label}**` + `${live.round ? tE(` (라운드 ${live.round})`,` (round ${live.round})`) : ""}` + flowLlm + flowScout + tE(`\n\n클릭 → 대시보드`,`\n\nclick → dashboard`));
      fClaude.show(); fArrow.show(); fCodex.show();
      return; // 흐름은 미확인 경보(error/warning)가 없을 때만 — 아래 메인/무결성 분기 스킵
    }
    flowHide();
    status.color = undefined; // 메인 항목 글자색 잔존 방지

    // 무결성 경보: error(검증 실패=verdict-nonclean / 검증 미완=verify-incomplete)=빨강 우선. 빨강이 있어도 함께 있는 노랑 건수를 같이 보여 '둘 다' 인지되게 한다.
    if (errs.length) {
      const nFail = errs.filter((e) => e.kind === "verdict-nonclean").length; // Codex 결론 '실패'(빨강·재검증 통과 시 자동 해소)
      const nSession = errs.filter((e) => e.kind === "session-missing").length; // 연결 세션 없음(빨강·연결되면 자동 해소, ack 아님)
      const sessImplOnly = nSession > 0 && errs.filter((e: any) => e.kind === "session-missing" && e.sig === "session-missing:implementer").length === nSession; // [2026-10-09] 구현 세션 고정 전만=다른 이름
      const nHook = errs.filter((e) => e.kind === "codex-hook-missing").length; // C-C 구현 훅 미작동(heartbeat로만 해소)
      const nHandoff = errs.filter((e) => e.kind === "verify-handoff-missing").length; // 상한 뒤 마감 기록 미제출
      const nResidual = errs.filter((e) => e.kind === "verify-residual-now").length; // 마감문 "즉시 재검증" 판단 미이행(다음 턴 종료 차단 중)
      const nIncomplete = errs.length - nFail - nSession - nHook - nHandoff - nResidual; // 검증 미완(검증 자체가 안 일어남·ack 필요)
      const ekinds = [nFail > 0, nSession > 0, nHook > 0, nHandoff > 0, nResidual > 0, nIncomplete > 0].filter(Boolean).length;
      const label = ekinds > 1 ? tE("Codex 검증 문제","Codex verify issues")
                  : nFail ? tE("Codex 검증 실패","Codex verify failed")
                  : nSession ? (sessImplOnly ? tE("구현 Codex 세션 고정 전","Codex implementer not pinned") : tE("Codex 세션 없음","no Codex session"))
                  : nHook ? tE("Codex 구현 훅 미작동","Codex implementer hook inactive")
                  : nHandoff ? tE("검증 상한 마감 누락","verification cap closeout missing")
                  : nResidual ? tE("즉시 재검증 미이행","re-verification pending")
                  : tE("Codex 검증 미완","Codex verify incomplete");
      const warnTail = warns.length ? ` · 🟡${warns.length}` : ""; // 같이 뜬 노랑(두뇌 어긋남·근거 의심 등)도 건수로 노출
      status.text = `$(alert) ${label} ${errs.length}${warnTail}`;
      const lines = [...errs, ...warns].slice(-4).map((e) => `- ${e.severity === "error" ? "🔴" : "🟡"} ${e.detail || e.kind || tE("경보","alert")}`);
      status.tooltip = alertTooltip(
        tE(`**🔴 빨강 ${errs.length}건${warns.length ? " · 🟡 노랑 " + warns.length + "건" : ""}**\n\n`, `**🔴 red ${errs.length}${warns.length ? " · 🟡 yellow " + warns.length : ""}**\n\n`) +
          lines.join("\n\n") +
          (nFail ? tE(`\n\n검증 실패: 고쳐서 다시 검증해 통과하면 빨강이 사라집니다.`,`\n\nVerify failed: fix, re-verify to pass, and the red clears.`) : ``) +
          (nSession ? tE(`\n\nCodex 세션 없음: 'Codex 세션 연결'에서 수동 연결하거나, 검증을 계속 진행하면 자동 연결을 시도해요(연결되면 사라짐 · '확인함'으론 안 닫힘).`,`\n\nNo Codex session: link manually under 'Codex Session Link', or keep verifying for auto-link (clears when linked · cannot be dismissed).`) : ``) +
          (nHook ? tE(`\n\nCodex 구현 훅 미작동: 대시보드에서 Codex 훅을 설치하고 Codex 설정 → Hook에서 훅 전부를 신뢰한 뒤, 사용하려는 Codex 대화를 다시 열거나 프롬프트를 보내 실제 lifecycle heartbeat를 확인하세요. 구현 연결과 초록 표시는 그 대화로 자동 이동합니다. 이 상태에서는 모든 턴 검증이 강제되지 않습니다.`,`\n\nCodex implementer hook inactive: install the Codex hooks from the dashboard, trust all the hooks under Codex Settings → Hooks, then reopen the Codex conversation or send a prompt and confirm a real lifecycle heartbeat. The implementer link and green marker move there automatically. Verify-every-turn is not enforced in this state.`) : ``) +
          (nHandoff ? tE(`\n\n상한 마감 누락: 마지막 검증 지적이 수용·반박·보관함·사용자 판단 중 어디로 갔는지 정리되지 않았습니다. 그냥 지나치면 안 되며, 구현 대화에서 마감 기록을 제출하면 자동으로 사라집니다(자세한 내용은 검증 탭 '검증 상한 마감 기록').`,`\n\nCap closeout missing: the latest verification findings were not assigned to accepted, rebutted, parked, or user-decision lanes. Do not ignore it; it clears automatically after the implementer conversation submits the closeout record (details: 'Verification Cap Closeouts' in the Verify tab).`) : ``) +
          (errs.some((e) => e.sig === "session-missing:blocked") ? tE(`\n\n자동 생성이 멈춰 있어요 — 계속되면 `,`\n\nAuto-creation is paused — if it persists, `) + `[${tE("GitHub에 문제 신고","report on GitHub")}](https://github.com/kimbyungsu/codex-peek/issues)` : ``) +
          (nIncomplete ? tE(`\n\n검증 미완: 이 턴이 '검증 없이' 종료됐을 수 있어요(확인 필요).`,`\n\nUnverified: this turn may have ended WITHOUT verification (needs review).`) : ``),
      );
      status.backgroundColor = new vscode.ThemeColor("statusBarItem.errorBackground");
      pulseIfNew(errs.length);
    } else if (warns.length) {
      // 노랑 경고: verdict-nonclean(보류·불가 — 실패는 빨강으로 분리됨) + verdict-missing(판정 표지 없음) + evidence-*(인용 근거 의심) + brain-drift(두뇌 어긋남). 빨강(실패/미완)보다 약함, 펄스 없음.
      if (pulseTimer) { clearInterval(pulseTimer); pulseTimer = undefined; }
      lastErrCount = 0;
      const nVerdict = warns.filter((e) => e.kind === "verdict-nonclean").length;
      const nMissing = warns.filter((e) => e.kind === "verdict-missing").length; // 표지 누락 — '통과 아님'과 다름
      const nDrift = warns.filter((e) => e.kind === "brain-drift").length; // 두뇌 설정 어긋남 — 검증 근거와 무관(배너와 동일 분리)
      const nMachine = warns.filter((e) => e.kind === "machine-verdict").length; // P-12 2c 기계 판독 강등·정정 — 판정 계열(근거 의심 오분류 방지 — 2차 [주의])
      const nEnrich = warns.filter((e) => e.kind === "enrich-parked" || e.kind === "enrich-quarantined").length; // 자동 보강 알림 — 근거 의심과 구분(배너와 동일 분리)
      const nHookChk = warns.filter((e) => e.kind === "codex-hook-missing").length; // [2026-10-11] 훅 신뢰 첫 확인 중 — 근거 의심과 구분(배너와 동일 분리)
      const nClsUnd = warns.filter((e) => e.kind === "classify-undecided").length; // [⑤ 3단계] 분류 결과 판단 없이 끝난 차례 — 근거 의심과 구분(배너와 동일 분리)
      const nHelper = warns.filter((e) => e.kind === "claude-helper-old").length; // [설계 A-1] 도우미 Claude Code 오래됨 — 근거 의심과 구분(배너와 동일 분리)
      const nEvid = warns.length - nVerdict - nMissing - nDrift - nMachine - nEnrich - nHookChk - nClsUnd - nHelper;
      const kinds = [nVerdict > 0, nMissing > 0, nEvid > 0, nDrift > 0, nMachine > 0, nEnrich > 0, nHookChk > 0, nClsUnd > 0, nHelper > 0].filter(Boolean).length;
      const label = kinds > 1 ? tE("Codex 주의","Codex warnings")
                  : nHookChk ? tE("Codex 훅 확인 중","Checking Codex hooks")
                  : nClsUnd ? tE("분류 결과 판단 누락","User-words results undecided")
                  : nHelper ? tE("도우미 Claude Code 오래됨","Helper Claude Code outdated")
                  : nVerdict ? tE("Codex 보류·불가","Codex hold/unable")
                  : nMissing ? tE("Codex 표지 없음","Codex no verdict line")
                  : nMachine ? tE("기계 판독 강등·정정","machine reading demoted/corrected")
                  : nDrift ? tE("두뇌 설정 어긋남","brain setting drift")
                  : nEnrich ? tE("자동 보강 알림","auto-enrich notice")
                  : tE("Codex 근거 의심","Codex evidence doubt");
      const parts: string[] = [];
      if (nHookChk) parts.push(tE(`훅 확인 중 — 끝나기 전엔 모든 턴 검증 보장 안 됨`,`checking hooks — verify-every-turn not guaranteed yet`));
      if (nClsUnd) parts.push(tE(`분류 결과 판단 없이 끝난 차례 ${nClsUnd}건`,`turns ended without deciding results ${nClsUnd}`));
      if (nHelper) parts.push(tE(`도우미가 쓰는 Claude Code 오래됨 ${nHelper}건`,`helper Claude Code outdated ${nHelper}`));
      if (nVerdict) parts.push(tE(`보류·불가 ${nVerdict}건`,`hold/unable ${nVerdict}`));
      if (nMissing) parts.push(tE(`판정 표지 없음 ${nMissing}건`,`no verdict line ${nMissing}`));
      if (nMachine) parts.push(tE(`기계 판독 강등·정정 ${nMachine}건`,`machine demoted/corrected ${nMachine}`));
      if (nEvid) parts.push(tE(`근거 의심 ${nEvid}건`,`evidence doubt ${nEvid}`));
      if (nDrift) parts.push(tE(`두뇌 설정 어긋남 ${nDrift}건`,`brain drift ${nDrift}`));
      const tipHead = parts.join(" · ");
      status.text = `$(warning) ${label} ${warns.length}`;
      status.tooltip = alertTooltip(
        `**🟡 ${tipHead}**\n\n` +
          warns.slice(-3).map((e) => `- ${e.detail || e.kind || tE("주의","warning")}`).join("\n\n"),
      );
      status.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else {
      // 경보 없음(확인됨/해결) → 펄스 타이머도 정리해야 빨강이 다시 칠해지지 않음(ack 즉시 해제).
      if (pulseTimer) { clearInterval(pulseTimer); pulseTimer = undefined; }
      lastErrCount = 0;
    }
    status.show();
  };

  let debounce: NodeJS.Timeout | undefined;
  const scheduleRender = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      // render(상태바)와 post(대시보드 전송)를 예외 격리 — render 후반부가 던지면 '상태바엔 새 경고가 떴는데
      // 대시보드만 조용히 영구 미갱신'이 된다(사용자 실측 2026-07-07: 두뇌 경고가 상태바에만 뜸). 한쪽 실패가 다른쪽을 못 막게.
      try { render(); } catch (e) { console.warn("codex-bridge: status render failed", e); }
      dashboard.post();
    }, 800);
  };
  dashboard.onChange = render; // 대시보드 변경(예: 무결성 ack) 시 상태바를 즉시 render(디바운스 없이 바로 반영, watcher 비의존)

  const watchers: fs.FSWatcher[] = [];
  try {
    fs.mkdirSync(path.dirname(LINKS_FILE), { recursive: true });
    watchers.push(fs.watch(path.dirname(LINKS_FILE), () => scheduleRender()));
  } catch {
    /* ignore */
  }
  try {
    if (fs.existsSync(SESSIONS_DIR)) watchers.push(fs.watch(SESSIONS_DIR, { recursive: true }, () => scheduleRender()));
  } catch {
    /* ignore */
  }
  // 정찰 라이브 감시: scout-live/ 하위는 BRIDGE_DIR 비재귀 watch가 못 잡음 — '지도 생성중' 등장·해제가 15초 폴에
  // 묶이던 지연 해소(감사 B-E). 폴더는 러너가 만들지만 워처 등록을 위해 선생성(무해).
  try {
    const liveDir = path.join(BRIDGE_DIR, "scout-live");
    fs.mkdirSync(liveDir, { recursive: true });
    watchers.push(fs.watch(liveDir, () => scheduleRender()));
  } catch { /* 감시 실패 → 15초 폴 폴백(기존 동작) */ }
  // 검증 통계 감시: BRIDGE_DIR 비재귀 watch는 하위 stats/를 못 잡으므로 별도. verdicts.jsonl 변경(검증 추가·리텐션) 시 통계 탭 즉시 갱신.
  try {
    const statsDir = path.dirname(VERDICTS_FILE); // BRIDGE_DIR/stats
    fs.mkdirSync(statsDir, { recursive: true });
    watchers.push(fs.watch(statsDir, () => scheduleRender()));
  } catch {
    /* ignore */
  }
  // 두뇌 drift 입력원 감시 ①: Claude settings.json — 앱 /model·/effort가 즉시 다시 쓰므로, 바뀌면 즉시 render로 drift 반영.
  // 상위 폴더(CLAUDE_HOME = CLAUDE_CONFIG_DIR 또는 ~/.claude) 비재귀 watch + 파일명 필터: 원자적 rename 교체에도 견딤(파일 직접 watch는 교체 후 끊긴다). Codex 소스(links/rollout)는 위 watch가 이미 담당.
  // ★포커스 귀속: 모델 값이 실제로 바뀐 변경이 '이 창 포커스 구간'에서 일어났으면 이 프로젝트의 선택으로 기록(cc-intent.json)
  //   → 이 창에선 몇 초 내 즉시 경고(구버전 UX 복원), 타 창엔 영향 없음. 기록 후 render가 새 intent로 재계산.
  try {
    watchers.push(fs.watch(path.dirname(claudeSettingsFile()), (_e, fn) => {
      if (fn && fn !== "settings.json") return;
      try { maybeAttributeSettingsChange(); } catch { /* 귀속 실패가 render를 막지 않음 */ }
      scheduleRender();
    }));
  } catch {
    /* ignore */
  }

  // V11: 활성화 시 codex home 1회 자동탐지 → 세션 폴더 갱신. 폴더가 바뀌었으면 그 폴더도 감시 추가 + 새로고침.
  syncCodexHome((changed) => {
    if (changed) {
      try { if (fs.existsSync(SESSIONS_DIR)) watchers.push(fs.watch(SESSIONS_DIR, { recursive: true }, () => scheduleRender())); } catch { /* ignore */ }
    }
    codexHomeIsReady=true;codexHookTrustCache.reset();
    codexHooksGenAtLoad=codexHooksFileHash(); // 이 창이 로드될 때의 훅 파일 세대 — 리로드 권고 기준(P-5 계약 ③)
    const ready=markCodexHomeReady;markCodexHomeReady=null;ready?.();
    void (async()=>{
      const ws=dashboardWorkspace();
      if(ws&&loadContract(ws).harnessMode==="codex-codex")try{await refreshCodexPeekHookTrust(context.extensionUri.fsPath,codexHookTrustCwd(ws),true);}catch{/* 아래 fail-closed render */}
      scheduleRender();dashboard.post();
      await maybeOfferHookSetup();await maybeOfferCodexHookSetup(context.extensionUri.fsPath,true);
    })(); // 실제 CODEX_HOME 확정·pre-ready 캐시 폐기·강제 조회 뒤 사용자 hooks.json을 판정·제안한다.
  });

  // 두뇌 drift 입력원 감시 ②: 트랜스크립트(CLAUDE_HOME/projects/**/*.jsonl, CLAUDE_CONFIG_DIR일 수 있음)는 응답마다 잦게 append돼 재귀 watch가 과하다 →
  // 15s 주기 폴링으로 '최근 응답 모델' 변화와 drift 해소(적용되면 사라짐)를 따라잡는다. render는 syncBrainDriftFor 1.5s throttle로 비용 한정(폴링 1회=최대 drift 1회).
  // §7 증분 2 — 기동 자가 복구: 중단된 수칙서 승인 전이(WAL 잔존)를 도장 시점 내용으로 수렴(멱등·없으면 no-op).
  // 실패해도 카드 배지+ask 차단이 상태를 가시화하므로 침묵 유실 없음.
  try { const ws0 = dashboardWorkspace(); if (ws0) { const CL0: any = require(path.join(BRIDGE_DIR, "contract-lib.js")); if (typeof CL0.envelopeTransState === "function" && CL0.envelopeTransState(ws0) === "recover-needed" && typeof CL0.recoverEnvelopeTransition === "function") CL0.recoverEnvelopeTransition(ws0); } } catch { /* 기동 차단 금지 */ }
  const driftPoll = setInterval(() => { try { render(); } catch (e) { console.warn("codex-bridge: status render failed", e); } dashboard.post(); }, 15000); // render 예외가 post를 못 막게 격리(위 scheduleRender와 동일 원칙)
  // settings.json은 Claude Code가 원자 교체할 때 Windows fs.watch 이벤트가 실제로 누락될 수 있다. 포커스된 창에서만
  // 작은 설정 파일을 짧게 폴링해 변경을 프로젝트에 귀속하고, 잡힌 경우 즉시 경고를 다시 계산한다.
  // 다른 VS Code 창은 OS 포커스가 없으므로 같은 전역 설정 변경을 자기 프로젝트로 오귀속하지 않는다.
  const settingsPoll = setInterval(() => {
    if (!vscode.window.state.focused) return;
    try { if (maybeAttributeSettingsChange()) scheduleRender(); } catch { /* best-effort */ }
  }, 750);

  context.subscriptions.push(
    status,
    { dispose: () => clearInterval(driftPoll) },
    vscode.commands.registerCommand("codexBridge.openDashboard", () => dashboard.show()),
    // 상태바 '확인함' — 호버 툴팁의 클릭 링크(command:codexBridge.ackHere)에서 호출. 이 창에 보이는 미확인 경보만 읽음 처리.
    // ★ 호출 '시점'에 경보 재읽기(렌더 시점 값 재사용 금지) ★ 이 창 id만(다른 창 보존) ★ 실패 정직 보고 ★ 직후 즉시 갱신.
    vscode.commands.registerCommand("codexBridge.ackHere", () => {
      const unacked = readVisibleIntegrity(dashboardWorkspace()).filter(
        (e) => !e.ack && (e.severity === "error" || e.severity === "warning") && e.kind !== "session-missing" && e.kind !== "codex-hook-missing", // 상태형 경보는 실제 복구로만 해소
      );
      if (!unacked.length) return; // 이미 확인됨/없음(다른 데서 ack) → 무동작
      const ok = ackIntegrity(unacked.map((e) => e.id));
      if (!ok) { vscode.window.showErrorMessage(tE("경고 확인 처리 저장 실패(파일 잠김/권한?) — 잠시 후 다시 시도하세요.","Failed to save acknowledgement (file locked/permission?) — try again shortly.")); return; }
      try { render(); } catch (e) { console.warn("codex-bridge: status render failed", e); }
      dashboard.post();
    }),
    vscode.commands.registerCommand("codexBridge.refresh", () => {
      try { render(); } catch (e) { console.warn("codex-bridge: status render failed", e); }
      dashboard.post();
    }),
    { dispose: () => { watchers.forEach((w) => w.close()); if (debounce) clearTimeout(debounce); if (pulseTimer) clearInterval(pulseTimer); clearInterval(settingsPoll); } },
  );

  render();
}

export function deactivate(): void {}
