// ── vscode:uninstall 훅 — 확장이 '완전 제거'된 뒤(다음 VS Code 재시작 시점) VS Code가 이 스크립트를 실행한다 ──
// vscode API 없음(순수 node·UI 불가). 원칙: '확장이 설치한 것만' 정리한다(표식 기반) —
//  · hooks-installed-by-extension 표식이 있으면: settings.json에서 우리 훅 4개만 제거(타인 훅 보존·백업 생성).
//  · .bridge-deployed-by.json(확장 자동배치 stamp)이 있으면: 브릿지 스크립트 5개+stamp 삭제.
//  · 표식이 없으면(레포 install.js 설치) 아무것도 안 건드림 — CLI 하네스는 install.js uninstall이 담당.
//  · 사용자 데이터(links.json·contracts/·stats/·proofs/ 등)는 항상 보존 — 완전 삭제는 PRIVACY 안내대로 폴더 삭제.
//  · 확장이 코덱스 대화 기록을 읽어 둔 저장본(rollout-cache/ — 대화 글의 사본 · 확장만 쓰고 읽는다)은 표식과 무관하게 지운다:
//    사용자가 만든 데이터가 아니라 확장의 작업 파일이고, 확장이 없어진 뒤에 대화 글의 사본이 남아 있을 까닭이 없다(D-2026-12-13-rollout-resume).
//  · 검증 요청에 붙이려고 보관한 사용자 원문(user-requests/ · 30일)은 브릿지 스크립트까지 지울 때만 함께 지운다(D-2026-12-16-user-request).
//  · 확장이 치운 Claude 의 낡은 '대화 잡음' 기록의 사본(claude-session-ghosts/ — 대화 번호 · 작업 폴더가 들어 있다)도 같은 까닭으로 지운다(D-2026-12-13-claude-ghost-sweep).
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { removeHooks, BRIDGE_SCRIPTS } from "./hook-setup";
import { removeRolloutCache } from "./rollout-cache";
import { removeGhostBackups, removeOwnSessionMarks } from "./claude-ghost";

// 검증 요청에 붙이려고 보관한 사용자 원문(30일) — 실행 파일까지 지우는 제거에서만 함께 지운다(청소할 코드가 없어져 기한 없이 남지 않게 · 저장소 설치기로 계속 쓰는 사람의 기록은 건드리지 않는다). 우리가 쓴 이름의 파일만, 폴더는 비었을 때만.
export function removeUserRequests(dir: string): void {
  try {
    for (const n of fs.readdirSync(dir)) if (/^[0-9a-f]{16}-[A-Za-z0-9_-]+-(?:msg|qa|link)-[0-9a-f]{16}\.json$/.test(n)) { try { fs.unlinkSync(path.join(dir, n)); } catch { /* 남은 것은 PRIVACY 안내대로 폴더 삭제로 */ } }
    if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
  } catch { /* 폴더 없음 */ }
}

type UninstallTestHooks = { onCodexOwnerLock?: () => void };
export function doUninstall(bridgeDir: string, claudeDir: string, _codexHome?: string, testHooks?: UninstallTestHooks): { hooksRemoved: boolean; codexHooksRemoved: boolean; bridgeRemoved: boolean } {
  let hooksRemoved = false, codexHooksRemoved = false, bridgeRemoved = false;
  let hookFlagExists = false, codexHookFlagExists = false, hookCleanupOk = true, codexHookCleanupOk = true;
  try {
    const flag = path.join(bridgeDir, "hooks-installed-by-extension");
    hookFlagExists = fs.existsSync(flag);
    if (hookFlagExists) {
      const r = removeHooks(path.join(claudeDir, "settings.json"));
      hookCleanupOk = r.ok;
      if (r.ok) { hooksRemoved = true; try { fs.unlinkSync(flag); } catch { /* ignore */ } }
      // 실패(깨진 JSON 등)면 표식을 남겨 둔다 — 재설치 시 다시 관리 가능, 파일은 안 건드림(손상 방지)
    }
  } catch { hookCleanupOk = false; /* best-effort — 실패로 취급해 브릿지도 보존 */ }
  try {
    const flag = path.join(bridgeDir, "codex-hooks-installed-by-extension");
    const setup = require("../bridge/codex-plugin-install.js") as {
      withCodexPeekHookOwnerLock:(b:string,fn:()=>any)=>{ok?:boolean;reason?:string};
      removeCodexPeekOwnedUserHooksUnlocked:(m:string,b:string)=>{ok:boolean};
    };
    // Codex 표식 읽기→모든 실제 hooks.json 정리→잔존 확인→브릿지 삭제를 설치와 같은 프로세스 간 잠금 안에서 끝낸다.
    // 여러 VS Code 창의 설치가 중간에 끼어 옛 홈 훅만 남기는 lost-update/dangling 경로를 막는다.
    const locked = setup.withCodexPeekHookOwnerLock(bridgeDir,() => {
      testHooks?.onCodexOwnerLock?.(); // 동시성 회귀 테스트 관찰점. 일반 제거 경로에서는 undefined라 무동작.
      codexHookFlagExists = fs.existsSync(flag);
      if (codexHookFlagExists) {
        const r=setup.removeCodexPeekOwnedUserHooksUnlocked(flag,bridgeDir);
        codexHookCleanupOk=r.ok;if(r.ok)codexHooksRemoved=true;
      }
      const stamp=path.join(bridgeDir,".bridge-deployed-by.json");
      if(fs.existsSync(stamp)&&(!hookFlagExists||hookCleanupOk)&&(!codexHookFlagExists||codexHookCleanupOk)){
        for(const f of BRIDGE_SCRIPTS){try{fs.unlinkSync(path.join(bridgeDir,f));}catch{/* ignore */}}
        try{fs.unlinkSync(stamp);}catch{/* ignore */}
        try{fs.unlinkSync(path.join(bridgeDir,"hooks-prompt-dismissed"));}catch{/* 알림 플래그도 확장 소유물 */}
        bridgeRemoved=true;
        removeUserRequests(path.join(bridgeDir, "user-requests"));
      }
      return{ok:true};
    });
    if(!locked||locked.ok===false)codexHookCleanupOk=false;
  } catch { codexHookCleanupOk = false; }
  // 확장이 읽어 둔 저장본(대화 글의 사본)은 위의 성패 · 표식과 무관하게 지운다 — 우리가 쓴 이름의 파일만, 폴더는 비었을 때만
  try { removeRolloutCache(path.join(bridgeDir, "rollout-cache")); } catch { /* 지우지 못한 것은 PRIVACY 안내대로 폴더 삭제로 */ }
  try { removeGhostBackups(path.join(bridgeDir, "claude-session-ghosts")); } catch { /* 지우지 못한 것은 PRIVACY 안내대로 폴더 삭제로 */ }
  // Claude 기록 폴더에 남은 우리 잠금 표지 가운데 주인이 끝난 것만 — 넘겨받은 Claude 폴더와, 확장이 실제로 쓰던 폴더(훅이 기억해 둔 claude-home.txt — 확장의 claudeHome 과 같은
  // 순서)를 모두 본다(확인 검증 1회차: 환경 변수가 없으면 기억된 폴더를 보지 않아 표지가 남았다). 살아 있는 표지와 끊긴 옮기기의 흔적은 건드리지 않는다(claude-ghost.ts 설명).
  try {
    const dirs = new Set<string>([path.join(claudeDir, "sessions")]);
    try { const pinned = fs.readFileSync(path.join(bridgeDir, "claude-home.txt"), "utf8").trim(); if (pinned && fs.existsSync(pinned)) dirs.add(path.join(pinned, "sessions")); } catch { /* 기억된 폴더 없음 */ }
    const isRunning = (pid: number): boolean | "unknown" => { try { process.kill(pid, 0); return true; } catch (e: any) { return e && e.code === "ESRCH" ? false : "unknown"; } };
    for (const d of dirs) removeOwnSessionMarks(d, isRunning);
  } catch { /* 무해 — 남은 표지는 이름이 숫자로 시작하지 않아 Claude Code 가 읽지 않고, 남은 창이 주인을 견줘 거둔다 */ }
  return { hooksRemoved, codexHooksRemoved, bridgeRemoved };
}

if (require.main === module) {
  const HOME = os.homedir();
  doUninstall(
    process.env.CODEX_BRIDGE_HOME || path.join(HOME, ".codex-bridge"),
    process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude"),
  );
}
