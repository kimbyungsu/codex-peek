/*
 * 설치가 한쪽만 됐는지 스스로 알기(순수 판정 — 테스트 대상). 결정 D-2026-12-05-install-truth.
 *
 * 이 프로그램은 두 곳에 들어간다 — 뒤에서 실제로 일하는 쪽(홈의 .codex-bridge)과 화면 쪽(이 확장 폴더).
 * 종전에는 두 곳이 어긋났을 때 '어느 쪽이 나중 것인지'를 하네스가 몰라 내부 용어로 사용자에게 물었고,
 * 단추는 한 방향(확장이 품은 것으로 일하는 쪽을 덮음)뿐이라 방금 설치한 새 판을 옛 판으로 되돌릴 수 있었다(2026-11-29).
 *
 * 설치기(install.js)가 남기는 설치 결과 기록(install-result.json)이 그 빈자리를 메운다:
 *  · bridgeFp — 그 설치가 일하는 쪽에 넣은 세대(설치 기록 deploy-manifest.json 의 파일별 지문 표에서 만든 값). 지금 깔린 세대와 같을 때만 이 기록으로 말한다.
 *  · ext      — 그 설치가 화면 쪽을 바꿨는지(못 바꿨으면 이유) · 설치된 폴더를 견준 결과.
 *  · screen   — 그 설치가 화면 쪽에 넣으려던 파일의 지문. 확장은 자기 폴더의 파일과 견주어 '화면 쪽만 다른 판'도 알아챈다(종전에는 경보가 없었다).
 *
 * 이 파일은 판정과 글만 맡는다. 파일 읽기·경보 기록은 src/extension.ts(installHalfNow · finishBridgeDriftEvents)가 한다.
 */

export type InstallResult = {
  schema: string; ts: string; version: string; bridgeFp: string;
  ext: { step: "updated" | "not-updated"; why: string | null; verified: string; differ: number; staleBuild: boolean };
  screen: Record<string, string> | null;
  // [D-2026-12-18-install-self-complete] 화면 쪽을 다 넣지 못한 설치가 맡겨 둔 꾸러미(일하는 쪽의 ext-stage) — 그 꾸러미 정보 파일(stage.json)의 지문. 없으면 null(옛 기록 · 맡기지 않음).
  stage: { fp: string } | null;
};

// 설치 결과 기록의 꼴 검사 — 어긋나면 null(기록이 없는 것으로 본다 = 종전처럼 묻는다). 화면 쪽 파일 이름은 확장 폴더의 out/ 바로 아래만 받는다
// (그 이름으로 확장 폴더의 파일을 읽으므로, 폴더 밖을 가리키는 이름은 받지 않는다).
export function parseInstallResult(raw: unknown): InstallResult | null {
  const o = raw as any;
  if (!o || typeof o !== "object" || o.schema !== "install-result-v1") return null;
  if (typeof o.ts !== "string" || !Number.isFinite(Date.parse(o.ts))) return null;
  if (typeof o.version !== "string" || typeof o.bridgeFp !== "string" || !o.bridgeFp) return null;
  const e = o.ext;
  if (!e || typeof e !== "object" || (e.step !== "updated" && e.step !== "not-updated")) return null;
  let screen: Record<string, string> | null = null;
  if (o.screen !== null && o.screen !== undefined) {
    if (typeof o.screen !== "object" || Array.isArray(o.screen)) return null;
    screen = {};
    for (const k of Object.keys(o.screen)) {
      if (typeof o.screen[k] !== "string" || !/^out\/[A-Za-z0-9._-]+\.js$/.test(k)) return null;
      screen[k] = o.screen[k];
    }
    if (!Object.keys(screen).length) screen = null;
  }
  // 맡긴 꾸러미의 지문 — 꼴이 어긋나면 꾸러미가 없는 것으로 본다(기록 전체를 버리지 않는다 — 한쪽만 설치됨 판정은 종전대로 이 기록으로 한다).
  const stage = o.stage && typeof o.stage === "object" && typeof o.stage.fp === "string" && /^[0-9a-f]{40}$/.test(o.stage.fp) ? { fp: o.stage.fp } : null;
  return {
    schema: o.schema, ts: o.ts, version: o.version, bridgeFp: o.bridgeFp,
    ext: { step: e.step, why: typeof e.why === "string" ? e.why : null, verified: typeof e.verified === "string" ? e.verified : "unchecked", differ: Number.isFinite(e.differ) ? Number(e.differ) : 0, staleBuild: !!e.staleBuild },
    screen,
    stage,
  };
}

// 일하는 쪽의 '세대'를 한 값으로 — install.js bridgeGenerationFp 와 같은 식(시험이 두 식을 같은 입력으로 견준다).
// 이름의 대소문자는 가리지 않는다(설치 기록의 표를 찾을 때와 같은 규칙 — src/extension.ts maniTable). 확장이 두 벌이 같다고 보고 설치 기록을 자기가 아는 철자로 다시 쓰면
// 내용은 그대로인데 이름의 대소문자만 달라질 수 있다 — 글자 그대로 넣으면 그때부터 다른 세대로 읽혀, 그 뒤에 화면 쪽이 달라져도 알리지 못한다(구현 검증 7회차).
export function bridgeGenerationFp(files: Record<string, unknown>, sha1: (s: string) => string): string {
  const rows = Object.keys(files || {}).map((k) => k.toLowerCase() + ":" + String(files[k]) + "\n").sort();
  return sha1(rows.join(""));
}

// x.y.z 숫자 비교 — 해석할 수 없으면 false(말하지 않는 쪽). src/extension.ts versionLt 와 같은 규칙.
export function verLt(a: string, b: string): boolean {
  const pa = String(a).split(".").map((n) => parseInt(n, 10)), pb = String(b).split(".").map((n) => parseInt(n, 10));
  if (pa.length !== 3 || pb.length !== 3 || pa.some((n) => !Number.isFinite(n)) || pb.some((n) => !Number.isFinite(n))) return false;
  for (let i = 0; i < 3; i++) { if (pa[i] < pb[i]) return true; if (pa[i] > pb[i]) return false; }
  return false;
}

// 설치가 한쪽만 됐는가.
//  known — 그 설치가 화면 쪽을 바꾸지 못했다고(또는 견주니 달랐다고) 스스로 적어 둔 경우. 이때는 그 설치를 마저 넣는 것이 답이다(하네스가 맡긴 파일로 스스로 · 못 하면 Claude 에게 다시 설치를 맡김) — 덮는 단추는 답이 아니다.
//  older — 화면 쪽이 그 설치보다 옛 버전인 경우(같은 버전이면 파일을 견준 수로 가린다).
//  unsure — 판정에 필요한 기록이 '있는데 이번에는 읽히지 않은' 경우, 또는 파일 몇 개가 읽히지 않았는데 읽힌 것은 모두 같은 경우. 같다고도 다르다고도 하지 않는다 — 부르는 쪽은 경보를 건드리지 않는다.
//  partial — 파일 몇 개가 읽히지 않았지만 읽힌 것만으로 이미 한쪽만 설치됨인 경우(다른 파일의 이름과 수는 적어도 이만큼). 부르는 쪽은 덮는 단추가 없는 그 경보(act = reinstall)가 있게만 한다.
export type HalfState =
  | { state: "none" }
  | { state: "unsure" }
  | { state: "half"; known: boolean; older: boolean; why: string | null; ts: string; recVersion: string; extVersion: string; diff: number; screenNames: string[]; bundleNames: string[]; partial: boolean; staged: boolean };
// staged = 그 설치가 화면 쪽에 넣으려던 파일을 맡겨 두었는가(기록의 stage) — 확장이 그 설치를 아직 살피지 못한 차례(첫 기록 읽기 실패 등)에 경보의 할 일을 가르는 데 쓴다(screenSelfMode).

// rec = 설치 결과 기록(없으면 null) · bridgeFpNow = 지금 설치 기록(deploy-manifest.json)의 세대(없으면 null)
// screenNames = 화면 쪽 파일 가운데 그 설치와 다른 것의 이름(기록에 화면 쪽 지문이 없어 견주지 못했으면 null)
// bundleNames = 확장이 품은 실행 파일 가운데 '그 설치가 일하는 쪽에 넣은 것'(설치 기록의 파일별 지문)과 다른 것의 이름.
//   일하는 쪽의 지금 파일과 견준 것이 아니다 — 일하는 쪽에서 파일 하나가 빠졌을 뿐인데 그 수를 근거로 삼으면, 그 설치와 똑같은 화면을 '다른 판'이라고 알리게 된다(구현 검증 4회차).
export function installHalfState(rec: InstallResult | null, bridgeFpNow: string | null, extVersion: string, screenNames: string[] | null, bundleNames: string[]): HalfState {
  if (!rec || !bridgeFpNow || rec.bridgeFp !== bridgeFpNow) return { state: "none" }; // 기록이 없거나, 그 뒤에 일하는 쪽이 다른 세대로 바뀌었다 — 그 기록으로 말하지 않는다
  const known = rec.ext.step === "not-updated" || rec.ext.verified === "differs";
  const why = rec.ext.step === "not-updated" ? rec.ext.why : (rec.ext.verified === "differs" ? "differs" : null);
  const sn = screenNames || [], bn = bundleNames || [];
  const diff = sn.length + bn.length;
  const staged = !!rec.stage;
  if (verLt(extVersion, rec.version)) return { state: "half", known, older: true, why, ts: rec.ts, recVersion: rec.version, extVersion, diff, screenNames: sn, bundleNames: bn, partial: false, staged };
  if (rec.version !== extVersion) return { state: "none" };                           // 확장이 그 설치보다 새 버전(종전 판정 — 버전이 낮은 쪽을 맞춤 — 이 맡는다)이거나 버전을 견줄 수 없는 꼴 — 말하지 않는다
  if (diff === 0) return { state: "none" };                                           // 같은 버전이고 견준 파일이 모두 같다 — 어긋남 없음
  return { state: "half", known, older: false, why, ts: rec.ts, recVersion: rec.version, extVersion, diff, screenNames: sn, bundleNames: bn, partial: false, staged };
}

// 못 바꾼 이유(짧게) — 열쇠는 install.js tryInstallVsix 가 돌려주는 why · 'differs' = 설치는 됐지만 견주니 달랐음
// 할 일은 이유가 아니라 하네스의 처지로 정한다(아래 SelfMode · 2026-12-18 사용자 지적): 사용자는 설치기를 돌릴 수 없다 — 이 PC 에서 설치기는 Claude 가 돌리고,
// 사용자가 할 수 있는 것은 창 다시 불러오기 · VS Code 다시 열기 · Claude 에게 말하기뿐이다. 그래서 '설치를 한 번 더 돌려 주세요'를 쓰지 않는다.
const WHY_KO: Record<string, string> = {
  "cli-not-found": "VS Code 명령을 찾지 못함",
  "list-unreadable": "설치된 확장 목록을 읽지 못함",
  "install-failed": "확장 설치 명령이 실패함",
  "no-toolchain": "확장 파일을 만들 도구가 없었음",
  "build-failed": "확장 파일 만들기가 실패함",
  "vsix-missing": "설치할 확장 파일이 없었음",
  "target-not-found": "설치된 확장 폴더를 찾지 못함",
  "overlay-failed": "확장 폴더에 파일을 넣지 못함",
  "target-checkout": "설치기가 넣으려던 확장 폴더가 git 으로 관리하는 작업 폴더(.git 이 있음)라, 고치고 계신 파일을 덮지 않으려고 설치기가 손대지 않음",
  "differs": "설치된 확장의 파일이 설치하려던 판과 달랐음",
  "interrupted": "설치가 끝나기 전에 멈춤", // 설치기가 일하는 쪽에 새 판을 넣은 뒤 화면 쪽 단계를 마치기 전에 끝난 경우(임시 기록이 그대로 남음)
};
const WHY_EN: Record<string, string> = {
  "cli-not-found": "the VS Code command was not found",
  "list-unreadable": "the installed-extension list could not be read",
  "install-failed": "the extension install command failed",
  "no-toolchain": "no tools were available to build the extension file",
  "build-failed": "building the extension file failed",
  "vsix-missing": "there was no extension file to install",
  "target-not-found": "the installed extension folder was not found",
  "overlay-failed": "files could not be written into the extension folder",
  "target-checkout": "the extension folder the installer was going to update is a git working folder (it has .git), so the installer left it alone to avoid overwriting files you are editing",
  "differs": "the installed extension's files differed from the build being installed",
  "interrupted": "the installer stopped before it finished",
};
const WHY_DEFAULT_KO = "이유가 기록되지 않음";
const WHY_DEFAULT_EN = "no reason was recorded";

// 하네스가 그 설치를 스스로 마저 넣는 처지(D-2026-12-18-install-self-complete) — 경보의 '할 일'을 가른다. 확장(src/extension.ts screenSelfMode)이 알려 준다.
//  completing = 마저 넣는 중이거나, 잠깐 미뤄져 다시 해 볼 차례가 남음 → 하실 일 없음
//  gave-up    = 세 번 해 봐도 못 넣었거나, 맡긴 파일로는 넣을 수 없음 → VS Code 를 닫았다 열면 하네스가 다시 해 봄(그래도 안 되면 Claude 에게)
//  null       = 하네스가 스스로 마저 넣지 않는 설치(맡긴 파일이 없음 — 확장 만들기 실패 등) → Claude 에게 다시 설치를 맡김
export type SelfMode = "completing" | "gave-up" | null;
// 사용자가 Claude 에게 맡기는 말(대화 창에 그대로 적는 글) — 화면의 모든 '다시 설치' 안내가 같은 말을 쓴다
export const ASK_CLAUDE_KO = "Claude 대화에 「하네스 설치를 다시 해 줘」라고 적어 주세요";
export const ASK_CLAUDE_EN = "type “Reinstall the harness” in the Claude chat";
const SELF_ACT_KO = {
  completing: "하네스가 그 설치 내용으로 화면 쪽을 스스로 마저 바꾸는 중이에요 — 하실 일은 없어요. 끝나면 이 안내가 사라지고, 창을 다시 불러와야 하면 '창 다시 불러오기' 알림이 떠요.",
  "gave-up": `하네스가 그 설치 내용으로 화면 쪽을 스스로 마저 바꾸려 했지만 하지 못했어요. VS Code 를 완전히 닫았다가 다시 열어 주세요 — 열면 하네스가 다시 해 봐요. 그래도 이 안내가 다시 나오면 ${ASK_CLAUDE_KO}.`,
};
const SELF_ACT_EN = {
  completing: "The harness is finishing the screen side by itself from that install — nothing for you to do. This alert goes away when it is done, and if the window needs a reload, a 'Reload Window' notice appears.",
  "gave-up": `The harness tried to finish the screen side by itself from that install but could not. Fully close and reopen VS Code — the harness tries again when it opens. If this alert comes back, ${ASK_CLAUDE_EN}.`,
};
const ASK_ACT_KO = `이 설치는 하네스가 스스로 마저 바꿀 수 없어요. ${ASK_CLAUDE_KO} — 다시 한 설치가 화면 쪽까지 들어가면 이 안내가 사라져요.`;
const ASK_ACT_EN = `The harness cannot finish this install by itself. ${ASK_CLAUDE_EN[0].toUpperCase() + ASK_CLAUDE_EN.slice(1)} — this alert goes away once a new install reaches the screen side.`;
// 설치기가 넣으려던 폴더가 git 작업 폴더였던 설치 — 다시 설치해도 설치기는 그 폴더를 덮지 않는다(고치고 계신 파일을 지키려는 것 — 그대로 둔다). 그 폴더를 설치한 판으로 맞추는 일
// (코드를 받고 빌드하기)은 사용자가 직접 할 수 없으므로 Claude 에게 맡기는 말로 적는다(구현 검증 2026-12-18 1회차 · 사용자 결정 [U1218-192917]). 어느 폴더인지는 설치기의 끝줄에 있다
// (install.js EXT_WHY_TEXT 의 같은 열쇠 — 끝줄은 설치를 다시 하는 쪽이 읽는다). 이 경보는 그 설치와 다른 판인 창이면 어느 창에서나 뜬다 — 설치 결과 기록에는 '설치기가 넣으려던 폴더가
// 작업 폴더였다'는 것만 있고 그 폴더가 이 창의 폴더라는 근거는 없다. 그래서 '이 확장이 깔린 폴더'라고 단정하지 않고, 이 폴더를 옮기라고도 하지 않는다(구현 검증 2026-12-12 1회차).
const CHECKOUT_ACT_KO = "Claude 대화에 「브릿지 확장 작업 폴더를 설치한 판으로 맞춰 줘」라고 적어 주세요 — 설치를 다시 해도 설치기는 작업 폴더의 파일을 덮지 않으므로, 그 폴더(설치기의 끝줄에 적혀 있어요)의 코드를 설치한 판으로 맞추고 다시 만드는 일을 Claude 가 해요. 끝나면 그 폴더의 확장을 쓰는 창을 다시 불러오세요.";
const CHECKOUT_ACT_EN = "Type “Update the bridge extension's working folder to the installed build” in the Claude chat — installing again will not overwrite a working folder's files, so Claude brings that folder (named in the installer's closing lines) to the installed build's code and rebuilds it. Then reload the window that uses that folder's extension.";
const SELF_TAG = (self: SelfMode): string => (self === "completing" ? "c" : self === "gave-up" ? "g" : "a");
// 경보 구분 값에서 그 설치의 시각과 할 일 갈래(c = 마저 바꾸는 중 · g = 못 함 · a = Claude 에게)를 읽는다 — 정기 처리가 같은 설치 · 같은 갈래의 경보인지 견줄 때 쓴다.
// 할 일 갈래가 없는 옛 꼴(이 고침 전에 만든 경보)은 갈래가 "" 다(어느 갈래와도 다르다 — 새 글로 바뀐다). 이 꼴이 아니면 null.
export function halfSigKey(sig: unknown): { ts: string; tag: string } | null {
  if (typeof sig !== "string") return null;
  const m = /^install-half:(.+):[ku]:[os]:\d+:[bn]:[0-9a-f]{8}(?::([cga]))?$/.exec(sig);
  return m ? { ts: m[1], tag: m[2] || "" } : null;
}

const p2 = (n: number) => (n < 10 ? "0" : "") + n;
// 설치한 때를 글로 — 이 PC 의 시각으로(경보 글에 박아 두므로 만들 때 한 번만 계산한다)
export function whenText(ts: string): { ko: string; en: string } {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return { ko: "지난", en: "the last" };
  return {
    ko: `${d.getMonth() + 1}월 ${d.getDate()}일 ${p2(d.getHours())}:${p2(d.getMinutes())}`,
    en: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`,
  };
}

export type DriftEvent = { sig: string; detailKo: string; detailEn: string; act: "reinstall" | "sync" };
// 자동으로 맞출 수 없는 차이(묻는 갈래) — names = 확장이 품은 것과 다른 일하는 쪽 파일(없는 파일 포함) · mismatch = 손댄 흔적 수(일하는 쪽 파일 가운데 설치기가 넣은 것도 확장이 스스로 채운 것도 아닌 내용 · 셀 수 없으면 null)
export type DriftAsk = { names: string[]; mismatch: number | null };

// '설치가 한쪽만 됐다'는 글 — 그 설치가 화면 쪽에 들어가지 않았다고 기록이 말해 줄 때(known)는 덮는 단추를 내지 않는다(act = reinstall — 할 일이 덮기가 아니라는 뜻):
// 그 단추는 방금 넣은 실행 파일을 확장이 가진 파일로 바꾼다 — 이번 설치를 마치는 길이 아니다. 할 일은 하네스의 처지(self)로 정한다 — 마저 바꾸는 중이면 하실 일 없음 ·
// 해 봤는데 못 했으면 VS Code 를 닫았다 열기(그래도 안 되면 Claude 에게) · 하네스가 마저 넣지 않는 설치면 Claude 에게 맡기기(작업 폴더였던 설치는 그 폴더를 맞추는 일을 Claude 에게).
// 그 설치가 화면 쪽까지 들어갔다고 적혀 있는데 지금 다른 경우(known 아님)는 어느 쪽이 나중인지 모른다 — 일하는 쪽 파일도 달라 덮는 단추가 쓸모 있을 때(bridgeNames 가 있음)는
// 두 길(Claude 에게 다시 설치를 맡기기 / 화면 쪽 것으로 맞추기)을 함께 적고 단추를 낸다(act = sync). 화면 쪽이 옛 버전인 경우에는 내지 않는다(옛 버전으로 덮는 길을 권하지 않는다).
// 경보를 구분하는 값에는 다른 파일의 '이름'을 넣는다(화면 쪽 코드 · 확장이 품은 실행 파일 · 일하는 쪽 모두) — 확인함을 누른 뒤 다른 파일이 달라지면 수가 같아도 새 경보다(구현 검증: 묻는 경보에만 넣어 이 경보에서 빠졌다).
// 끝에는 할 일 갈래(halfSigKey)를 붙인다 — 갈래가 바뀌면(마저 바꾸는 중 → 못 함) 글이 달라지므로 새 경보다.
export function halfEvent(h: Extract<HalfState, { state: "half" }>, sha1: (s: string) => string, bridgeNames: string[] | null = null, self: SelfMode = null): DriftEvent {
  const w = whenText(h.ts);
  const ko = (h.why && WHY_KO[h.why]) || WHY_DEFAULT_KO, en = (h.why && WHY_EN[h.why]) || WHY_DEFAULT_EN;
  const offer = !!bridgeNames && !h.known && !h.older;
  const names = sha1([...h.screenNames.map((n) => "s:" + n), ...h.bundleNames.map((n) => "e:" + n), ...(bridgeNames || []).map((n) => "b:" + n)].sort().join("\n")).slice(0, 8);
  // 할 일 — 하네스가 마저 넣는 처지가 먼저, 그다음 설치기가 일부러 쓰지 않은 작업 폴더(그 폴더를 맞추는 일을 Claude 에게), 나머지는 Claude 에게 다시 설치를 맡김(known 일 때만 — 아래 두 갈래는 하네스가 마저 넣지 않는 설치다)
  const actKo = self ? SELF_ACT_KO[self] : h.why === "target-checkout" ? CHECKOUT_ACT_KO : ASK_ACT_KO;
  const actEn = self ? SELF_ACT_EN[self] : h.why === "target-checkout" ? CHECKOUT_ACT_EN : ASK_ACT_EN;
  let detailKo: string, detailEn: string;
  if (h.known && !h.older) {
    detailKo = `설치가 한쪽만 됐어요 — ${w.ko} 설치가 뒤에서 일하는 쪽에는 들어갔지만 화면 쪽(이 확장)에는 들어가지 않았어요(이유: ${ko}). 화면 쪽은 그 설치와 다른 판으로 돌고 있어요(다른 파일 ${h.diff}개). ${actKo}`;
    detailEn = `The install reached only one side — the install of ${w.en} went into the working side but not into the screen side (this extension) (reason: ${en}). The screen side is running a different build from that install (${h.diff} file(s) differ). ${actEn}`;
  } else if (h.known) {
    detailKo = `설치가 한쪽만 됐어요 — ${w.ko} 설치(버전 ${h.recVersion})가 뒤에서 일하는 쪽에는 들어갔지만 화면 쪽(이 확장 · 버전 ${h.extVersion})에는 들어가지 않았어요(이유: ${ko}). ${actKo}`;
    detailEn = `The install reached only one side — the install of ${w.en} (version ${h.recVersion}) went into the working side but not into the screen side (this extension, version ${h.extVersion}) (reason: ${en}). ${actEn}`;
  } else if (!h.older) {
    detailKo = `화면 쪽(이 확장)이 ${w.ko}에 설치한 판과 달라요(다른 파일 ${h.diff}개). 그 설치는 화면 쪽까지 들어갔다고 기록돼 있어요 — 그 뒤에 확장이 다른 방법으로 바뀌었거나, 설치가 다른 VS Code 에 들어갔을 수 있어요. 가장 최근에 고친 판을 쓰려면 ${ASK_CLAUDE_KO}.` + (offer ? ` 지금 이 확장이 가진 판을 쓰려면 '화면 쪽 것으로 맞추기'를 누르세요 — 일하는 쪽의 지금 파일은 따로 보관해 두고 바꿉니다.` : "");
    detailEn = `The screen side (this extension) differs from the build installed on ${w.en} (${h.diff} file(s) differ). That install is recorded as having reached the screen side — the extension may have been changed another way since, or the install may have gone into a different VS Code. To use the most recently fixed build, ${ASK_CLAUDE_EN}.` + (offer ? ` To use the build this extension carries, click 'Use the screen side's copy' — the working side's current files are kept in a backup folder first.` : "");
  } else {
    detailKo = `화면 쪽(이 확장 · 버전 ${h.extVersion})이 ${w.ko}에 설치한 판(버전 ${h.recVersion})보다 옛 버전이에요. 설치가 다른 VS Code 에 들어갔을 수 있어요. VS Code 를 완전히 닫았다가 다시 열어 보고, 그래도 같으면 ${ASK_CLAUDE_KO}.`;
    detailEn = `The screen side (this extension, version ${h.extVersion}) is older than the build installed on ${w.en} (version ${h.recVersion}). The install may have gone into a different VS Code. Fully close and reopen VS Code, and if it is still the same, ${ASK_CLAUDE_EN}.`;
  }
  const tag = h.known ? SELF_TAG(self) : "a"; // 글에 쓴 갈래와 같게(아래 두 갈래는 언제나 Claude 에게 맡기는 글)
  return { sig: `install-half:${h.ts}:${h.known ? "k" : "u"}:${h.older ? "o" : "s"}:${h.diff}:${offer ? "b" : "n"}:${names}:${tag}`, detailKo, detailEn, act: offer ? "sync" : "reinstall" };
}

// 어느 쪽이 나중 것인지 알 수 없을 때의 글 — 두 곳이 있다는 것부터 쉬운 말로, 단추가 무엇을 무엇으로 바꾸는지와 지금 파일을 보관한다는 것을 적는다.
// 경보를 구분하는 값에 다른 파일의 '이름'을 넣는다 — 수만 같고 파일이 다르면 다른 경보다(종전에는 수만 보아, 확인함 뒤에 다른 파일이 달라져도 다시 알리지 않았다).
export function plainDriftEvent(ver: string, names: string[], sha1: (s: string) => string): DriftEvent {
  const n = names.length;
  return {
    sig: `bridge-drift:${ver}:${n}:${sha1([...names].sort().join("\n")).slice(0, 8)}`,
    detailKo: `이 프로그램은 두 곳에 들어 있어요(화면 쪽 · 뒤에서 일하는 쪽). 지금 일하는 쪽의 파일 ${n}개가 화면 쪽이 가지고 있는 것과 달라요. 어느 쪽이 나중 것인지 알 수 없어서 자동으로 맞추지 않았어요. 최근에 Claude 가 하네스를 설치했다면 ${ASK_CLAUDE_KO}. 그런 적이 없다면 '화면 쪽 것으로 맞추기'를 누르세요 — 일하는 쪽의 지금 파일은 따로 보관해 두고 바꿉니다. 이대로 두면 지도 점검과 자동 보강이 멈춰 있을 수 있어요.`,
    detailEn: `This tool lives in two places (the screen side and the working side). ${n} file(s) on the working side differ from the copy the screen side carries. It is not known which side is newer, so nothing was overwritten automatically. If Claude recently installed the harness, ${ASK_CLAUDE_EN}. If not, click 'Use the screen side's copy' — the working side's current files are kept in a backup folder first. Map checks and auto-enrichment may stay paused until this is resolved.`,
    act: "sync",
  };
}

// 이번 켜짐에서 남길 경보(없으면 빈 목록 = 남아 있던 같은 종류의 경보를 지운다). self = 그 설치를 하네스가 스스로 마저 넣는 처지(halfEvent 의 할 일을 가른다).
//  · 자동으로 맞출 수 없는 차이가 있고(ask), 설치 결과 기록으로 말할 수 있으며 손댄 흔적이 없으면 → 기록이 '화면 쪽에 들어가지 않았다'고 하면 한쪽만 설치됨(할 일 = 하네스의 처지대로 · 단추 없음),
//    '들어갔다'고 하는데 지금 다르면 그 뒤에 달라진 것(두 길을 함께 적고 단추를 냄)
//  · 그런 차이가 있는데 기록으로 말할 수 없으면(기록 없음 · 손댄 흔적 · 세대가 다름) → 쉬운 말로 묻는다(단추 있음)
//  · 일하는 쪽은 같은데 화면 쪽 파일만 그 설치와 다르면 → 한쪽만 설치됨(종전에는 경보가 없었다)
export function composeDriftEvents(ver: string, ask: DriftAsk | null, half: HalfState, sha1: (s: string) => string, self: SelfMode = null): DriftEvent[] {
  if (ask) {
    if (half.state === "half" && ask.mismatch === 0) return [halfEvent(half, sha1, ask.names, self)];
    return [plainDriftEvent(ver, ask.names, sha1)];
  }
  return half.state === "half" ? [halfEvent(half, sha1, null, self)] : [];
}
