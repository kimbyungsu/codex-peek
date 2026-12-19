/*
 * 남은 '설치 작업 중' 표시(배포 잠금 .deploy.lock)를 사용자에게 알리는 글 — 결정 D-2026-12-19-interrupted-install(조각 다).
 *
 * 설치기 · VS Code 창의 브릿지 확장 · 프로젝트 지도 전환 점검은 일하는 쪽 파일을 바꾸는 동안 이 표시를 둔다. 그 프로그램이 일하다 끝나면 표시가 남고,
 * 남아 있는 동안 화면 쪽과 뒤에서 일하는 쪽을 맞추는 일(켜질 때의 배치 · 덜 된 설치 마저 넣기 · 맞추기 단추)이 멈춘다.
 * 하네스는 표시를 남긴 프로그램이 끝난 것이 확인되면 스스로 치운다(src/extension.ts deployLockCheck · bridge/map-runtime.js reclaimDeadDeployLock).
 * 치우지 못한 채 10분이 넘으면 대시보드에 무엇이 막고 있는지 알리고, 맞추기 단추가 실패하면 누가 잡고 있는지 알린다 — 그 글을 여기서 만든다.
 *
 * 사용자가 할 수 있는 것은 창 다시 불러오기 · VS Code 닫았다 열기 · 대시보드 단추 · Claude 대화에 적기뿐이다(설치기와 터미널 명령은 Claude 가 돌린다 — 2026-12-18 사용자 지적).
 * 그래서 글의 할 일은 그 셋 가운데 하나다. 이 파일은 vscode 에 기대지 않는다(시험이 그대로 불러 쓴다).
 */
import { ASK_CLAUDE_KO, ASK_CLAUDE_EN, whenText } from "./install-half";

// 치우지 못한 까닭(경고 구분 값의 갈래 · 글의 갈래)
//  installer · extension · other = 그 번호의 프로그램이 아직 돌고 있다(같은 프로그램 — 시작 시각으로 확인했거나, 묻지 않는 곳)
//  formless = 표의 꼴을 알 수 없다(빈 파일 · 조각 — 이 판 이전의 프로그램이 만들다 멈춘 것일 수 있다) · unreadable = 표를 읽지 못한다
//  start-unknown = 번호는 살아 있는데 그 프로그램이 언제 시작됐는지 알 수 없다(번호 재사용인지 가리지 못함) · unverified = 그 번호가 도는지 확인하지 못한다
//  move-blocked = 주인은 끝났는데 다른 프로그램이 그 파일을 열고 있어 옮기지 못한다 · claim-blocked = 주인은 끝났는데 치울 차례를 잡지 못한다
export type DeployLockCase = "installer" | "extension" | "other" | "formless" | "unreadable" | "start-unknown" | "unverified" | "move-blocked" | "claim-blocked";
export type DeployLockView = { case: DeployLockCase; pid: number | null; by: string | null; since: string | null }; // since = 표를 만든 때(꼴을 모르면 파일 고친 때 · ISO)

// 누가 남겼나(표의 by) — 이름 · 뒤에 붙는 글자(이/가) · 영문. bridge/map-runtime.js 의 DEPLOY_LOCK_WHO 와 같은 세 이름이다(tests/deploy-lock.test.js 가 견준다).
export const DEPLOY_LOCK_WHO: Record<string, [string, string, string]> = {
  installer: ["설치기", "가", "the installer"],
  extension: ["VS Code 창의 브릿지 확장", "이", "a VS Code window's bridge extension"],
  "map-cutover": ["프로젝트 지도 전환 점검", "이", "the project map switch check"],
};
const WHO_UNKNOWN: [string, string, string] = ["그 표시를 남긴 프로그램", "이", "the program that left it"];
export function deployLockWho(by: string | null): [string, string, string] { return (by && DEPLOY_LOCK_WHO[by]) || WHO_UNKNOWN; }

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const PAUSED_KO = "그동안 화면 쪽과 뒤에서 일하는 쪽을 맞추는 일이 멈춰 있어요.";
const PAUSED_EN = "meanwhile, keeping the screen side and the working side in step is paused.";

// 치우지 못한 까닭(주인이 살아 있는 세 갈래 말고) — '…해 하네스가 치우지 않았어요' 앞에 들어간다
function reasonOf(v: DeployLockView): [string, string] {
  const w = deployLockWho(v.by), pid = v.pid === null ? "?" : String(v.pid);
  switch (v.case) {
    case "unreadable": return ["표시를 읽지 못해", "the mark could not be read"];
    case "start-unknown": return [`${w[0]}(프로그램 번호 ${pid})${w[1]} 아직 도는 것인지, 그 번호를 다른 프로그램이 다시 받은 것인지 알 수 없어`, `it could not tell whether ${w[2]} (process ${pid}) is still running or that process number now belongs to a different program`];
    case "unverified": return [`${w[0]}(프로그램 번호 ${pid})${w[1]} 아직 도는지 확인하지 못해`, `it could not check whether ${w[2]} (process ${pid}) is still running`];
    case "move-blocked": return ["그 표시를 남긴 프로그램은 끝났지만 다른 프로그램이 그 표시를 열고 있어 옮기지 못해", "the program that left it has ended, but another program has the mark open, so it could not be moved"];
    case "claim-blocked": return ["그 표시를 남긴 프로그램은 끝났지만 치울 차례를 잡지 못해", "the program that left it has ended, but the harness could not take its turn to clear it"];
    default: return ["어느 프로그램이 남긴 것인지 확인하지 못해", "it could not tell which program left it"];
  }
}
const ALIVE: ReadonlySet<DeployLockCase> = new Set<DeployLockCase>(["installer", "extension", "other"]);

// alert = 대시보드 경고(10분 넘게 치우지 못했을 때 · 모든 창에 하나) · press = '화면 쪽 것으로 맞추기' 단추가 실패했는데 표시가 아직 잡혀 있을 때의 알림
export function deployLockTexts(v: DeployLockView): { alertKo: string; alertEn: string; pressKo: string; pressEn: string } {
  const when = v.since ? whenText(v.since) : null;
  const sinceKo = when ? `${when.ko}부터` : "얼마 전부터", sinceEn = when ? `since ${when.en}` : "for a while";
  const w = deployLockWho(v.by), pid = v.pid === null ? "?" : String(v.pid);
  const askEn = cap(ASK_CLAUDE_EN);
  if (ALIVE.has(v.case)) {
    const head = `'설치 작업 중' 표시가 ${sinceKo} 남아 있어요. ${w[0]}(프로그램 번호 ${pid})${w[1]} 아직 돌고 있어서 하네스가 치우지 않았어요 — ${PAUSED_KO}`;
    const headEn = `An 'install in progress' mark has been there ${sinceEn}. ${cap(w[2])} (process ${pid}) is still running, so the harness has not cleared it — ${PAUSED_EN}`;
    const pressHead = `맞추지 못했어요 — '설치 작업 중' 표시를 ${w[0]}(프로그램 번호 ${pid})${w[1]} 아직 잡고 있어요. 그 프로그램이 끝나면 하네스가 표시를 치우고 이어서 맞춰요.`;
    const pressHeadEn = `Could not align — ${w[2]} (process ${pid}) still holds the 'install in progress' mark. When it ends, the harness clears the mark and carries on.`;
    if (v.case === "extension") return {
      alertKo: `${head} 그 창이 멈춘 것 같으면 VS Code 를 완전히 닫았다가 다시 열어 주세요 — 열면 하네스가 표시를 치우고 이어서 맞춰요.`,
      alertEn: `${headEn} If that window seems stuck, fully close and reopen VS Code — when it opens, the harness clears the mark and carries on.`,
      pressKo: `${pressHead} 그 창이 멈춘 것 같으면 VS Code 를 완전히 닫았다가 다시 열어 주세요.`,
      pressEn: `${pressHeadEn} If that window seems stuck, fully close and reopen VS Code.`,
    };
    if (v.case === "installer") return {
      alertKo: `${head} 설치기가 끝나면 하네스가 표시를 스스로 치우고 이어서 맞춰요. Claude 가 지금 설치를 돌리고 있지 않은데도 이 안내가 남아 있으면 ${ASK_CLAUDE_KO}.`,
      alertEn: `${headEn} When the installer ends, the harness clears the mark by itself and carries on. If Claude is not running an install now and this notice stays, ${ASK_CLAUDE_EN}.`,
      pressKo: pressHead,
      pressEn: pressHeadEn,
    };
    return {
      alertKo: `${head} 그 프로그램이 끝나면 하네스가 표시를 스스로 치우고 이어서 맞춰요. 이 안내가 계속 남아 있으면 ${ASK_CLAUDE_KO}.`,
      alertEn: `${headEn} When that program ends, the harness clears the mark by itself and carries on. If this notice stays, ${ASK_CLAUDE_EN}.`,
      pressKo: pressHead,
      pressEn: pressHeadEn,
    };
  }
  const [rKo, rEn] = reasonOf(v);
  return {
    alertKo: `'설치 작업 중' 표시가 ${sinceKo} 남아 있는데, ${rKo} 하네스가 치우지 않았어요. ${PAUSED_KO} ${ASK_CLAUDE_KO} — 설치기가 표시를 다시 살펴 치우거나, 치울 수 없으면 무엇이 막고 있는지 알려 줘요.`,
    alertEn: `An 'install in progress' mark has been there ${sinceEn}, but the harness has not cleared it because ${rEn}. ${cap(PAUSED_EN)} ${askEn} — the installer checks the mark again and either clears it or says what is blocking it.`,
    pressKo: `맞추지 못했어요 — '설치 작업 중' 표시가 남아 있는데, ${rKo} 하네스가 치우지 않았어요. ${ASK_CLAUDE_KO}.`,
    pressEn: `Could not align — an 'install in progress' mark is still there, but the harness has not cleared it because ${rEn}. ${askEn}.`,
  };
}
