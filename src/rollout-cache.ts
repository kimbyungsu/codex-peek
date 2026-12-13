/*
 * 코덱스 대화 기록(rollout)을 읽은 결과를 창을 다시 열어도 이어 쓰게 한다 — 결정 D-2026-12-13-rollout-resume.
 *
 * 사용자 실보고(2026-12-12): 개발 도중 VS Code 가 자꾸 중단된다. 그 가운데 '창을 열거나 다시 불러온 직후의 긴 멈춤'의 가장 큰 몫이 이것이었다 —
 * 대화 기록을 읽은 결과(src/rollout-scan.ts 의 TailState)는 창이 살아 있는 동안만 기억에 있어서, 창을 다시 열 때마다 연결된 대화 기록을
 * 처음부터 다시 읽었다(이 PC: 1.06GB 를 읽는 데 5.4초 — 그동안 다른 확장이 모두 멈춘다). 쓸수록 파일이 자라고, 자랄수록 더 오래 멈추는 구조였다.
 *
 * 고친 방식: 읽은 결과를 하네스 폴더의 rollout-cache/ 에 파일로 적어 두고, 창이 그 대화 기록을 처음 볼 때 그 파일에서 이어 읽는다.
 *  · 이어 읽어도 되는지는 종전의 확인(rollout-scan.ts advanceTail — 크기가 줄지 않았는가 · 머리 표본과 읽은 자리 직전의 지문이 같은가 · 같은 크기인데
 *    고친 시각이 바뀌지 않았는가)이 그대로 가린다. 저장해 둔 것은 '그 창이 방금 전까지 기억에 들고 있던 것'과 같은 값일 뿐이다.
 *  · 저장해 둔 것을 받아들이는 조건은 엄격하다: 판 번호 · 읽는 규칙의 지문(rolloutCodeMark — 읽는 코드가 바뀌면 스스로 달라진다) · 파일 경로 ·
 *    칸의 이름과 꼴이 지금의 누적 값과 모두 같아야 한다. 하나라도 다르면 버리고 종전처럼 처음부터 읽는다.
 *  · 작은 대화 기록은 저장하지 않는다(ROLLOUT_CACHE_MIN_BYTES — 처음부터 읽어도 눈에 띄지 않고, 글의 사본을 괜히 늘리지 않는다).
 *  · 저장본에는 원본에 이미 있는 내용의 사본(최근 대화의 글 · 모델과 생각 강도의 이력)이 들어 있다. 그래서 원본이 없어진 저장본은 지우고
 *    (사용자가 대화 기록을 영구 삭제할 때 · 정리할 때), 최근에 쓰인 몇 개만 남기며, 확장을 지울 때 모두 지운다. 설치 파일에는 싣지 않는다(.vscodeignore).
 *
 * 이 파일은 vscode 에 기대지 않는다(시험이 그대로 불러 쓴다).
 */
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { TURN_CAP, HARD_MSG_CAP, ANCHOR_MAX, TAIL_MAX } from "./rollout-scan";
import type { TailState, RolloutAcc, StatInfo, ReadSlice } from "./rollout-scan";

export const ROLLOUT_CACHE_V = 1;                           // 저장본의 꼴(이 파일이 적는 방식)의 판 번호
export const ROLLOUT_CACHE_KEEP = 20;                       // 남겨 두는 저장본의 수 — 창 하나가 기억에 들고 있는 수(extension.ts rolloutTails 의 상한)와 같다
export const ROLLOUT_CACHE_MIN_BYTES = 8 * 1024 * 1024;     // 읽은 자리가 이보다 작은 대화 기록은 저장하지 않는다(이 PC 실측: 1초에 약 200MB 를 읽는다 → 0.04초 안쪽)
export const ROLLOUT_SAVE_GAP_MS = 5 * 60 * 1000;           // 바뀐 것이 있어도 이보다 자주 저장하지 않는다 · 저장에 실패했으면 이만큼 지난 뒤 다시 해 본다
                                                            //  (활발히 자라는 대화 기록의 저장본 5.5MB 를 자주 다시 쓰지 않으려고 — 저장 전에 창이 죽어도 다시 읽는 양은 아래 ROLLOUT_SAVE_BYTES 를 넘지 않는다)
export const ROLLOUT_SAVE_BYTES = 16 * 1024 * 1024;         // 다만 읽은 자리가 이만큼 넘게 나아갔으면 바로 저장한다
export const ROLLOUT_TMP_STALE_MS = 10 * 60 * 1000;         // 쓰다 만 임시 파일은 이만큼 지나면 버려진 것으로 본다(다른 창이 지금 쓰고 있는 것을 건드리지 않게)
const HEAD_BYTES = 4096;                                    // 저장본의 머리(판 번호와 원본 경로가 맨 앞에 온다)만 읽을 때의 크기
const CACHE_NAME = /^[0-9a-f]{20}\.json$/;                  // 우리가 쓴 저장본의 이름
const CACHE_TMP_NAME = /^[0-9a-f]{20}\.json\.\d+\.[0-9a-f]+\.tmp$/; // 저장하다가 창이 죽으면 남는 임시 파일의 이름(writeRolloutCache 가 붙이는 꼴)

// 같은 파일을 가리키는 경로인가(Windows 는 경로의 대소문자를 가리지 않는다)
const pathKey = (file: string, platform: string): string => {
  const full = path.resolve(String(file));
  return platform === "win32" ? full.toLowerCase() : full;
};

// 저장본의 열쇠 — 그 대화 기록이 '어느 대화의 것인가'. 파일 이름에 든 대화의 번호(이름의 첫 UUID)이고, 번호가 없는 이름이면 파일 이름 전체다(소문자로).
// 번호를 뽑는 규칙은 확장이 세션 목록을 만들 때의 규칙(extension.ts recentRollouts — 파일 이름에서 처음 맞는 UUID)과 같아야 한다: 화면의 영구 삭제는 그 목록의 번호를 넘기고,
// 그 번호로 계산한 이름이 저장본의 이름과 같아야 바로 지울 수 있다(구현 검증 6번째 판정 — 마지막 UUID 로 뽑았더니 번호가 둘 든 이름에서 두 규칙이 어긋났다).
// 경로가 아니라 대화로 묶는다(구현 검증 5번째 판정): 같은 원본을 다른 경로 표기로 읽어도 저장본은 하나뿐이고, 영구 삭제는 대화의 번호만으로 그 이름을 바로 계산해 지운다
// — 저장본의 머리에 무엇이 적혀 있든(손상됐든) 그 대화의 사본이 남지 않는다. 종전에는 이름이 경로 글자의 지문이라 표기마다 따로 생겼고, 지울 때 머리를 믿어야 했다.
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
export function rolloutCacheKey(file: string): string {
  // 파일 이름은 이 운영체제의 규칙으로 뗀다(path.basename) — 확장의 세션 목록이 보는 이름(운영체제가 돌려준 it.name)과 같은 글자여야 번호가 어긋나지 않는다.
  // 손으로 역슬래시를 구분 글자로 다뤘더니, 역슬래시가 파일 이름의 글자일 수 있는 운영체제(macOS · Linux)에서 목록과 다른 번호를 뽑았다(구현 검증 7번째 판정).
  const base = path.basename(String(file)).toLowerCase();
  const id = UUID_RE.exec(base);
  return id ? id[0] : base;
}
const cacheNameOfKey = (key: string): string => crypto.createHash("sha1").update("rollout:" + String(key).toLowerCase()).digest("hex").slice(0, 20) + ".json";
// 그 대화 기록의 저장본 파일 — 이름은 열쇠(대화의 번호)의 지문
export function rolloutCacheFile(dir: string, file: string): string { return path.join(dir, cacheNameOfKey(rolloutCacheKey(file))); }
// 대화의 번호만 알 때의 저장본 파일(영구 삭제) — 그 번호가 이름에 든 대화 기록의 저장본과 같은 이름이다
export function rolloutCacheFileOfId(dir: string, id: string): string { return path.join(dir, cacheNameOfKey(String(id))); }

// 읽는 규칙의 지문 — 누적 값을 만드는 코드가 달라지면 이 값이 달라져서, 옛 규칙으로 읽어 둔 저장본이 스스로 걸러진다(사람이 번호를 올리는 것에 기대지 않는다).
// 재료: 읽는 모듈(rollout-scan)과 이 모듈의 실행 파일 글 전체 + 부른 쪽이 넘기는 판별 함수들의 글(확장의 isInjected · normWs — 누적 값이 기대는 나머지 전부).
// 제 코드를 읽지 못하면 null — 부른 쪽은 저장본을 읽지도 쓰지도 않는다(지문 없이 믿지 않는다).
export function rolloutCodeMark(fnTexts: string[], codeFiles: string[] = [path.join(__dirname, "rollout-scan.js"), path.join(__dirname, "rollout-cache.js")], fsImpl: Pick<typeof fs, "readFileSync"> = fs): string | null {
  try {
    const h = crypto.createHash("sha1");
    for (const f of codeFiles) { h.update(fsImpl.readFileSync(f)); h.update("\0"); }
    for (const t of fnTexts) { h.update(String(t)); h.update("\0"); }
    return h.digest("hex").slice(0, 16);
  } catch { return null; }
}

// 저장본을 쓴다 — 임시 파일에 다 쓴 뒤 이름만 바꾼다(읽는 쪽은 옛 것이나 새 것만 보고, 반쯤 쓰인 것은 보지 못한다).
//  · 본인만 읽고 쓰는 권한으로 쓴다(폴더도) — 대화 글의 사본을 원본 대화 기록보다 넓게 열어 두지 않는다(권한을 따로 두지 않는 Windows 에서는 폴더의 권한을 따른다).
//  · 이름을 바꾸지 못하면(다른 창이 그 순간 읽고 있을 때 등) 기다리며 다시 해 보지 않고 물러난다 — 저장은 급하지 않고, 기다림은 다른 확장까지 붙잡는다.
//    부른 쪽이 실패로 적어 두고 한동안 뒤에 다시 한다(tailSaveAction).
// 돌려주는 값: 썼으면 true.
type WriteFs = Pick<typeof fs, "mkdirSync" | "writeFileSync" | "renameSync" | "unlinkSync">;
export function writeRolloutCache(cacheFile: string, text: string, fsImpl: WriteFs = fs): boolean {
  const tmp = `${cacheFile}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`; // CACHE_TMP_NAME 의 꼴 — 남으면 정리가 알아보고 지운다
  try {
    fsImpl.mkdirSync(path.dirname(cacheFile), { recursive: true, mode: 0o700 });
    fsImpl.writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
    fsImpl.renameSync(tmp, cacheFile);
    return true;
  } catch { /* 폴더를 만들지 못함 · 쓰지 못함 · 이름을 바꾸지 못함 */ }
  try { fsImpl.unlinkSync(tmp); } catch { /* 임시 파일이 없었거나 지우지 못함 — 남으면 정리가 지운다 */ }
  return false;
}

// 저장본의 꼴: 첫 줄 = 머리(한 줄 — 판 번호 · 원본 경로 · 봉인) · 그 뒤 = 몸(읽는 규칙의 지문 · 읽은 자리 · 표본 · 조각 · 누적 값).
//  · 머리는 HEAD_BYTES 안에 들어야 한다 — 넘으면 저장본을 만들지 않는다(null). 그래야 어느 저장본이든 머리만 읽어 '어느 대화 기록의 것인지'를 언제나 알 수 있다
//    (구현 검증 3회차: 원본 경로가 아주 길어 머리 읽기를 넘친 저장본은 원본이 없어져도 누구 것인지 몰라 지워지지 않았다).
//  · 봉인 = 판 번호 · 원본 경로 · 몸 글 전체의 지문. 우리가 쓴 그대로가 아니면(한 글자라도 달라졌으면) 받지 않는다 — 칸 하나만 달라진 저장본이 칸별 확인을
//    통과하는 경우를 하나씩 막는 대신 통째로 막는다(구현 검증 2 · 3회차: 조각만 바뀐 것 · 읽은 자리만 0 인 것). 칸별 확인은 그 뒤에 그대로 남긴다.
//    봉인까지 다시 계산해 넣은 저장본은 일부러 꾸민 것이고(우리 저장기는 만들지 않는다) 이 확인이 막으려는 대상이 아니다.
const sealOf = (file: string, body: string): string => crypto.createHash("sha1").update(String(ROLLOUT_CACHE_V) + "\0" + file + "\0" + body).digest("hex");
// 머리 = 판 번호 · 원본 경로 · 머리의 자기 지문(판 번호 · 경로 · 봉인 칸의 지문) · 봉인. 자기 지문은 머리만 읽는 쪽(정리 · 번호로 찾기)이 몸을 읽지 않고도 '머리의 경로가 우리가 쓴 그대로인가'를
// 가리게 한다 — 봉인은 몸까지 읽어야 확인되므로 머리만 읽는 쪽은 경로가 바뀐 것을 알 수 없었다(구현 검증 6번째 판정: 같은 번호의 대화 기록이 두 폴더에 있을 때 머리의 경로가
// 다른 쪽으로 바뀌면 이름 대조도 통과해, 원본이 없어진 사본을 정리가 남겼다).
const headSumOf = (file: string, seal: string): string => crypto.createHash("sha1").update(String(ROLLOUT_CACHE_V) + "\0" + file + "\0" + seal).digest("hex").slice(0, 16);
const headOf = (file: string, seal: string): string => JSON.stringify({ v: ROLLOUT_CACHE_V, file, head: headSumOf(file, seal), seal });
// 그 경로의 대화 기록이 저장본을 가질 수 있는가 — 머리(줄바꿈 포함)가 HEAD_BYTES 안에 드는가. 봉인은 언제나 40글자라 몸을 만들기 전에 정확히 알 수 있다
// (구현 검증 4회차: 넉넉히 잡은 여유분 때문에 실제로는 들어가는 경로까지 저장을 포기했다).
export function cacheHeadFits(file: string): boolean { return Buffer.byteLength(headOf(String(file), "0".repeat(40)), "utf8") + 1 <= HEAD_BYTES; }
export function composeCache(file: string, body: string): string | null {
  if (!cacheHeadFits(file)) return null;
  return headOf(String(file), sealOf(String(file), body)) + "\n" + body;
}
// 읽은 결과를 글로 — 머리에 들어가지 않을 만큼 긴 경로의 대화 기록은 저장본을 만들지 않는다(null · 누적 값을 글로 바꾸는 수고를 하기 전에 그만둔다)
export function serializeTail(file: string, mark: string, st: TailState<RolloutAcc>): string | null {
  if (!cacheHeadFits(file)) return null;
  const acc: Record<string, unknown> = {};
  const src = st.acc as unknown as Record<string, unknown>;
  for (const k of Object.keys(src)) {
    const v = src[k];
    acc[k] = v instanceof Map ? { __map: [...v.entries()] } : v instanceof Set ? { __set: [...v.values()] } : v;
  }
  return composeCache(String(file), JSON.stringify({ mark: String(mark), offset: st.offset, mtimeMs: st.mtimeMs, anchor: st.anchor, tail: st.tail, carry: st.carry.toString("base64"), acc }));
}

const LATIN1 = /^[\u0000-\u00ff]*$/;
const plainObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
// 누적 값의 칸마다 '제 꼴인가'를 보고 되돌린 값을 준다(아니면 BAD) — 칸의 겉 꼴(묶음인가 · 목록인가)만이 아니라 안에 든 것의 꼴까지 본다(구현 검증 1회차:
// 지금 차례 칸에 글이 든 저장본을 받으면 그 뒤에 이어 읽는 사용자 말의 귀속이 달라졌고, 차례 수가 대화 목록과 동떨어진 저장본은 읽는 규칙의 덜어 내기를 끝나지 않게 할 수 있었다).
// 누적 값에 칸이 늘면 이 표가 컴파일에서 걸린다(Record<keyof RolloutAcc, …>) — 표를 고치지 않은 채 칸만 늘릴 수 없다.
const BAD = Symbol("bad");
type Restore = (v: unknown) => unknown;
const strRec = (keys: readonly string[]): Restore => (v) => (plainObj(v) && Object.keys(v).length === keys.length && keys.every((k) => typeof v[k] === "string") ? v : BAD); // 글 칸만 있는 작은 기록(칸 이름까지 정확히)
const listOf = (item: Restore): Restore => (v) => (Array.isArray(v) && v.every((e) => item(e) !== BAD) ? v : BAD);
const mapOf = (item: Restore): Restore => (v) => {
  const list = plainObj(v) && Object.keys(v).length === 1 ? v.__map : null;
  if (!Array.isArray(list) || !list.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === "string" && item(e[1]) !== BAD)) return BAD;
  const m = new Map(list as [string, unknown][]);
  return m.size === list.length ? m : BAD; // 같은 열쇠가 두 번 나오는 묶음은 우리가 쓴 것이 아니다
};
const strSet: Restore = (v) => {
  const list = plainObj(v) && Object.keys(v).length === 1 ? v.__set : null;
  if (!Array.isArray(list) || !list.every((e) => typeof e === "string")) return BAD;
  const set = new Set(list as string[]);
  return set.size === list.length ? set : BAD;
};
const ofType = (t: "string" | "boolean"): Restore => (v) => (typeof v === t ? v : BAD);
const orNull = (item: Restore): Restore => (v) => (v === null ? null : item(v));
const META = strRec(["model", "effort", "ts"]);                     // MetaVal
const TURN = strRec(["turnId", "ts"]);                              // TurnSignal
const PROMPT = strRec(["turnId", "ts", "model", "effort"]);         // PromptSignal
const MSG: Restore = (v) => (plainObj(v) && Object.keys(v).length === 2 && (v.role === "user" || v.role === "assistant") && typeof v.text === "string" ? v : BAD);
const ACC_SHAPE: Record<keyof RolloutAcc, Restore> = {
  msgs: listOf(MSG),
  userTurns: (v) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : BAD),
  firstUser: orNull(ofType("string")),
  turnsDropped: ofType("boolean"),
  firstTurnInnerDropped: ofType("boolean"),
  models: strSet,
  byCwd: mapOf(META),
  metaHistory: listOf(strRec(["cwd", "model", "effort", "ts"])),    // MetaPoint
  last: META,
  selectedByCwd: mapOf(META),
  selectedLast: META,
  turnByCwd: mapOf(TURN),
  turnAtByCwd: mapOf(TURN),
  lastTurn: TURN,
  promptByCwd: mapOf(PROMPT),
  lastPrompt: PROMPT,
  activeTurn: orNull(strRec(["cwd", "turnId", "ts", "model", "effort"])),
  sessionSource: ofType("string"),
  threadSource: ofType("string"),
};
// 글을 읽은 결과로 — 받아들일 수 없으면 null(부른 쪽은 종전처럼 처음부터 읽는다).
// 받아들이는 조건: 판 번호 · 읽는 규칙의 지문 · 원본 경로가 같고 · 읽은 자리와 지문 칸이 제 꼴이고 · 누적 값의 칸 이름이 지금의 것과 정확히 같으며 칸마다 안쪽까지 제 꼴이고(ACC_SHAPE) ·
// 표본과 조각의 길이 · 대화 목록과 사용자 차례 수가 읽는 규칙이 만드는 값 그대로다:
//  · 머리 표본은 ANCHOR_MAX 바이트 · 직전 지문은 TAIL_MAX 바이트(읽은 자리가 그보다 작으면 읽은 만큼). 짧거나 빈 표본을 받으면 '지금의 파일과 맞는가'(tailMatchesFile)가
//    아무것도 견주지 않고 맞다고 하게 된다(구현 검증 2회차). 파일이 ANCHOR_MAX 보다 작을 때 처음 읽힌 대화 기록은 머리 표본이 짧아 여기서 걸러진다 — 한 번 처음부터 읽고 나면 제 길이가 된다.
//  · 대화 목록은 상한(HARD_MSG_CAP) 이하 · 차례 수는 상한(TURN_CAP) 이하이고 대화 목록의 사용자 말 수와 같다. 읽는 규칙은 글을 하나씩 넣고 그때마다 넘친 하나만 던다:
//    맨 앞 차례를 통째로 덜 때에는 차례 수도 함께 줄이고, 한 차례 안에서 덜 때에는 답만 던다(사용자 말은 남긴다). 그래서 둘은 언제나 같다(구현 검증 2회차 — 1회차 뒤에
//    '하나 많은 값도 받는다'로 넓혔던 것은 읽는 규칙을 잘못 읽은 것이었다: 그런 저장본을 받으면 이어 읽을 때 정상 차례 하나가 일찍 덜렸다).
export function parseTail(text: string, file: string, mark: string, initAcc: () => RolloutAcc, platform: string = process.platform): TailState<RolloutAcc> | null {
  const nl = text.indexOf("\n");
  if (nl <= 0) return null;
  const headText = text.slice(0, nl), body = text.slice(nl + 1);
  if (Buffer.byteLength(headText, "utf8") + 1 > HEAD_BYTES) return null; // 머리만 읽어서는 누구 것인지 알 수 없는 저장본 — 우리 저장기는 만들지 않는다
  let h: unknown;
  try { h = JSON.parse(headText); } catch { return null; }
  if (!plainObj(h) || h.v !== ROLLOUT_CACHE_V || typeof h.file !== "string" || typeof h.head !== "string" || typeof h.seal !== "string") return null;
  if (pathKey(h.file, platform) !== pathKey(file, platform)) return null;
  // 글 전체가 우리 저장기가 그 경로와 몸으로 쓰는 글과 한 글자도 다르지 않아야 한다. 봉인의 '값'만 견주면 머리의 겉모습만 바꾼 것(줄 끝을 다르게 · 빈칸을 넣음 ·
  // 칸을 덧붙임)이 풀었을 때 같은 값이라 통과한다(구현 검증 4회차) — 그래서 머리 글자까지 통째로 견준다(봉인도 이 안에서 함께 확인된다).
  if (composeCache(h.file, body) !== text) return null;
  let o: unknown;
  try { o = JSON.parse(body); } catch { return null; }
  if (!plainObj(o) || !mark || o.mark !== mark) return null;
  const { offset, mtimeMs, anchor, tail, carry: carryText, acc: saved } = o;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) return null;
  if (typeof mtimeMs !== "number" || !Number.isFinite(mtimeMs)) return null;
  if (typeof anchor !== "string" || typeof tail !== "string" || typeof carryText !== "string") return null;
  if (anchor.length !== Math.min(ANCHOR_MAX, offset) || tail.length !== Math.min(TAIL_MAX, offset)) return null; // 표본은 정해진 길이다(짧거나 빈 표본은 아무것도 견주지 못한다)
  if (!LATIN1.test(anchor) || !LATIN1.test(tail)) return null; // 표본은 바이트를 한 글자씩 옮긴 것이다
  if (!plainObj(saved)) return null;
  const fresh = initAcc() as unknown as Record<string, unknown>;
  const keys = Object.keys(fresh);
  if (keys.length !== Object.keys(ACC_SHAPE).length || !keys.every((k) => Object.prototype.hasOwnProperty.call(ACC_SHAPE, k))) return null; // 표가 지금의 누적 값과 같은 칸을 말하는가
  if (Object.keys(saved).length !== keys.length || !keys.every((k) => Object.prototype.hasOwnProperty.call(saved, k))) return null;
  for (const k of keys) {
    const got = ACC_SHAPE[k as keyof RolloutAcc](saved[k]);
    if (got === BAD) return null;
    fresh[k] = got;
  }
  const acc = fresh as unknown as RolloutAcc;
  const users = acc.msgs.filter((m) => m.role === "user").length;
  if (acc.msgs.length > HARD_MSG_CAP || acc.userTurns > TURN_CAP || acc.userTurns !== users) return null;
  const carry = Buffer.from(carryText, "base64");
  if (carry.toString("base64") !== carryText) return null; // 덜 끝난 줄의 조각이 글자 하나라도 달라졌으면 이어 붙일 수 없다
  if (carry.length > offset || carry.includes(10)) return null; // 조각은 읽은 것의 끝부분이고(더 길 수 없다) 줄바꿈이 들어 있지 않다(조각이 파일과 맞는지는 tailMatchesFile 이 본다)
  return { offset, carry, anchor, tail, mtimeMs, acc };
}

// 저장본에서 받은 값이 지금의 그 파일과 맞는가 — 머리 표본 · 읽은 자리 직전의 지문 · 덜 끝난 줄의 조각을 파일에서 직접 읽어 견준다.
// 왜 따로 보나: 읽는 쪽의 확인(rollout-scan.ts advanceTail)은 크기와 고친 시각이 같으면 표본을 보기 전에 '달라진 것 없음'으로 돌아간다. 창이 살아 있는 동안의 기억에는
// 그것으로 충분했지만(그 기억은 이 창이 방금 그 파일을 읽어 만든 것이다), 디스크에서 받은 값은 다른 때 · 다른 창이 만든 것이라 같은 자리에 크기와 고친 시각이 같은
// 다른 내용이 놓였을 수 있다(구현 검증 1회차 — 종전에는 창을 다시 열면 처음부터 읽어서 그 경우에도 지금의 내용이 나왔다).
// 덜 끝난 줄의 조각(carry)도 본다(구현 검증 2회차 — 조각만 비어 있는 저장본을 받으면 그 줄이 끝난 뒤에도 앞부분이 없어 그 글이 통째로 빠졌다):
//  · 조각이 있으면: 파일의 읽은 자리 바로 앞 바이트들과 같아야 하고, 그 앞은 줄바꿈이어야 한다(조각은 줄의 처음부터다 — 파일의 맨 처음이면 앞이 없다).
//  · 조각이 없으면: 읽은 자리 바로 앞이 줄바꿈이어야 한다(줄의 끝까지 읽었다는 뜻이다). 줄바꿈 없이 끝난 온전한 줄을 미리 읽어 둔 드문 상태는 여기서 걸러져 처음부터 읽는다
//    (파일만 보고는 '끝난 줄을 읽은 것'과 '조각을 잃은 것'을 가릴 수 없다 — 틀린 값을 받느니 한 번 더 읽는다).
// 맞지 않거나 확인하지 못하면 false — 부른 쪽은 저장본을 버리고 처음부터 읽는다. 읽는 양은 표본 320바이트와 조각의 길이 · 창마다 대화 기록당 한 번.
export function tailMatchesFile(file: string, st: Pick<TailState<unknown>, "offset" | "anchor" | "tail" | "carry">, statInfo: StatInfo, readSlice: ReadSlice): boolean {
  try {
    const { size } = statInfo(file);
    if (size < st.offset) return false;
    const head = st.anchor ? readSlice(file, 0, st.anchor.length).toString("latin1") : "";
    const mark = st.tail ? readSlice(file, st.offset - st.tail.length, st.offset).toString("latin1") : "";
    if (head !== st.anchor || mark !== st.tail) return false;
    const lineStart = st.offset - st.carry.length; // 덜 끝난 줄이 시작한 자리(조각이 없으면 읽은 자리)
    if (lineStart < 0) return false;
    if (st.carry.length && !readSlice(file, lineStart, st.offset).equals(st.carry)) return false;
    return lineStart === 0 || readSlice(file, lineStart - 1, lineStart)[0] === 10;
  } catch { return false; }
}

// 그 대화 기록의 저장본과, 그 저장본을 쓰다 남은 임시 파일을 모두 지운다(영구 삭제 · 원본이 없어진 것을 알았을 때 · 작아진 대화 기록).
// 임시 파일은 오래됐는지를 가리지 않는다 — 지우려는 대화의 글이 든 것이다(다른 창이 바로 지금 그 임시 파일을 쓰고 있었다면 그 창의 이름 바꾸기가 실패하고 저장하지 못한 것으로 끝난다).
// 돌려주는 값: 지운 파일의 수.
type RemoveFs = Pick<typeof fs, "readdirSync" | "unlinkSync">;
export function removeRolloutCacheFor(dir: string, file: string, fsImpl: RemoveFs = fs): number { return removeCacheByName(dir, path.basename(rolloutCacheFile(dir, file)), fsImpl); }
// 대화의 번호만으로 지운다(영구 삭제) — 원본의 경로를 몰라도 · 머리가 손상됐어도 · 다른 경로 표기로 읽은 창이 썼어도 그 대화의 저장본과 임시 파일은 이 이름뿐이다.
export function removeRolloutCacheOfId(dir: string, id: string, fsImpl: RemoveFs = fs): number { return removeCacheByName(dir, path.basename(rolloutCacheFileOfId(dir, id)), fsImpl); }
function removeCacheByName(dir: string, base: string, fsImpl: RemoveFs): number {
  let removed = 0;
  try { fsImpl.unlinkSync(path.join(dir, base)); removed++; } catch { /* 저장본이 없었다 */ }
  let names: string[] = [];
  try { names = fsImpl.readdirSync(dir); } catch { /* 폴더가 없다 */ }
  for (const n of names) {
    if (!n.startsWith(base + ".") || !CACHE_TMP_NAME.test(n)) continue;
    try { fsImpl.unlinkSync(path.join(dir, n)); removed++; } catch { /* 남으면 정리가 지운다 */ }
  }
  return removed;
}

// 원본 경로가 조건에 맞는 대화 기록의 저장본과 임시 파일을 모두 지운다 — 원본이 이미 없어 경로를 알 수 없을 때(영구 삭제하려는 대화의 번호만 아는 경우) 저장본의 머리에
// 적힌 원본 경로로 찾는다(구현 검증 2회차 — 원본이 먼저 없어진 대화를 영구 삭제하면 쓰다 남은 최근 임시 파일이 다음 정리 때까지 남았다). 돌려주는 값: 지운 파일의 수.
type WhereFs = Pick<typeof fs, "readdirSync" | "unlinkSync" | "openSync" | "readSync" | "closeSync">;
export function removeRolloutCacheWhere(dir: string, match: (sourceFile: string) => boolean, fsImpl: WhereFs = fs): number {
  let names: string[];
  try { names = fsImpl.readdirSync(dir); } catch { return 0; }
  let removed = 0;
  for (const n of names) {
    if (!CACHE_NAME.test(n) && !CACHE_TMP_NAME.test(n)) continue;
    const p = path.join(dir, n);
    const src = cachedSourceOf(p, fsImpl);
    let hit = false;
    try { hit = !!src && match(src); } catch { hit = false; }
    if (hit) { try { fsImpl.unlinkSync(p); removed++; } catch { /* 남으면 정리가 다시 본다 */ } }
  }
  return removed;
}

// 누구 것인지 읽히지 않는 임시 파일(머리가 우리 저장기가 쓰는 글자 그대로가 아니거나 이름과 맞지 않는 것)을 오래됐는지 가리지 않고 지운다 — 영구 삭제의 마지막 그물.
// 영구 삭제는 대화의 번호로 계산한 이름과 머리에 적힌 경로로 그 대화의 파일을 찾아 지우는데, 그 어느 쪽으로도 닿지 않는 임시 파일(이름을 정하는 규칙이 어긋난 경우 · 머리가 손상된 경우)이
// 지운 대화의 글을 든 채 다음 정리(10분 뒤)까지 남는 일이 없게 한다(구현 검증 5 ~ 7번째 판정에서 같은 부류의 입력이 이어졌다). 머리가 온전히 읽히는 임시 파일(다른 창이 다른 대화를
// 쓰는 중인 것)과 열지 못한 파일은 건드리지 않는다. 다른 창이 막 만들어 아직 머리도 쓰지 못한 임시 파일이 지워지면 그 창의 저장이 한 번 실패로 끝나고 뒤에 다시 한다. 돌려주는 값: 지운 수.
export function removeUnattributedTmp(dir: string, fsImpl: WhereFs = fs): number {
  let names: string[];
  try { names = fsImpl.readdirSync(dir); } catch { return 0; }
  let removed = 0;
  for (const n of names) {
    if (!CACHE_TMP_NAME.test(n)) continue;
    const p = path.join(dir, n);
    if (readCacheHead(p, fsImpl).st !== "bad") continue;
    try { fsImpl.unlinkSync(p); removed++; } catch { /* 남으면 정리가 다시 본다 */ }
  }
  return removed;
}

// 저장본을 저장한다 — 원본이 있는 대화 기록의 것만 남는다. 돌려주는 값: "saved" 썼다 · "failed" 쓰지 못했다 · "source-gone" 원본이 없다(저장본을 두지 않는다).
// 원본이 있는지를 쓴 '뒤에' 다시 본다. 영구 삭제는 원본을 먼저 지우고 저장본을 나중에 지운다(extension.ts purgeRollout) — 그래서 다른 창의 영구 삭제가 이 저장과 겹쳐도
// 둘 가운데 하나는 반드시 저장본을 지운다: 이 확인이 원본이 지워진 뒤에 오면 여기서 지우고, 원본이 지워지기 전에 왔으면 영구 삭제의 저장본 지우기가 이 쓰기보다 뒤에 온다.
// (구현 검증 1회차 — 쓰기 전에만 보면, 원본을 확인하고 임시 파일을 쓰는 사이에 다른 창이 영구 삭제를 끝낸 대화의 글이 저장본으로 되살아났다.)
type SaveFs = WriteFs & RemoveFs & Pick<typeof fs, "existsSync">;
export function saveRolloutCacheFor(dir: string, file: string, text: string, fsImpl: SaveFs = fs): "saved" | "failed" | "source-gone" {
  if (!fsImpl.existsSync(file)) return "source-gone";
  if (!writeRolloutCache(rolloutCacheFile(dir, file), text, fsImpl)) return "failed";
  if (fsImpl.existsSync(file)) return "saved";
  removeRolloutCacheFor(dir, file, fsImpl);
  return "source-gone";
}

// 마지막으로 저장한(또는 저장본에서 받은) 자리와 그때(단조 시계). 없으면 '이 대화 기록의 저장본이 없다'는 뜻이다.
// failed = 마지막 저장 시도가 실패했다(offset · mtimeMs 는 그 앞의 저장본 것 그대로 — 저장본이 없었으면 offset 이 -1).
export interface SavedMark { offset: number; mtimeMs: number; at: number; failed?: boolean }
// 지금 무엇을 할 것인가 — "save" 저장 · "drop" 저장본을 지움 · "none" 그대로 둠
//  · 읽은 자리가 작으면(ROLLOUT_CACHE_MIN_BYTES 미만) 저장하지 않는다. 전에 커서 저장해 둔 것이 있으면 지운다(파일이 새로 쓰여 작아진 경우 — 쓸 수 없는 사본이다).
//  · 마지막 저장이 실패했으면 한동안(ROLLOUT_SAVE_GAP_MS) 지난 뒤에만 다시 해 본다(실패가 이어질 때 계산마다 다시 쓰려 들지 않게).
//  · 달라진 것이 없으면 그대로 둔다 · 저장본이 없으면 바로 저장한다(방금 처음부터 읽은 수고를 잃지 않게).
//  · 달라졌으면 한동안 모았다가 저장하되, 읽은 자리가 많이 나아갔거나(ROLLOUT_SAVE_BYTES) 뒤로 갔으면(다시 읽음) 바로 저장한다.
export type TailSaveAction = "save" | "drop" | "none";
export function tailSaveAction(saved: SavedMark | undefined, offset: number, mtimeMs: number, now: number): TailSaveAction {
  if (offset < ROLLOUT_CACHE_MIN_BYTES) return saved && saved.offset >= 0 ? "drop" : "none";
  if (!saved) return "save";
  if (saved.failed) return now - saved.at < ROLLOUT_SAVE_GAP_MS ? "none" : "save";
  if (offset === saved.offset && mtimeMs === saved.mtimeMs) return "none";
  if (offset < saved.offset || offset - saved.offset >= ROLLOUT_SAVE_BYTES) return "save";
  return now - saved.at < ROLLOUT_SAVE_GAP_MS ? "none" : "save";
}

// 저장본의 머리(첫 줄)를 읽는다 — ok = 원본 경로를 알아냄 · bad = 읽었지만 우리가 쓴 머리가 아님(첫 줄이 머리 크기 안에서 끝나지 않거나 · 꼴이 다르거나 · 적힌 경로가 이 파일의 이름과 맞지 않음) · unreadable = 열거나 읽지 못함
type HeadFs = Pick<typeof fs, "openSync" | "readSync" | "closeSync">;
function readCacheHead(cacheFile: string, fsImpl: HeadFs): { st: "ok"; file: string } | { st: "bad" } | { st: "unreadable" } {
  let fd: number;
  try { fd = fsImpl.openSync(cacheFile, "r"); } catch { return { st: "unreadable" }; }
  try {
    const buf = Buffer.allocUnsafe(HEAD_BYTES);
    const n = Math.max(0, fsImpl.readSync(fd, buf, 0, HEAD_BYTES, 0));
    const nl = buf.subarray(0, n).indexOf(10);
    if (nl <= 0) return { st: "bad" };
    const headText = buf.subarray(0, nl).toString("utf8");
    let h: unknown;
    try { h = JSON.parse(headText); } catch { return { st: "bad" }; }
    if (!(plainObj(h) && h.v === ROLLOUT_CACHE_V && typeof h.file === "string" && h.file && typeof h.head === "string" && typeof h.seal === "string" && /^[0-9a-f]{40}$/.test(h.seal))) return { st: "bad" };
    // 머리의 글자가 우리 저장기가 그 경로와 봉인으로 쓰는 머리 그대로여야 한다 — 받는 쪽(parseTail)이 거절하는 머리(다른 판 번호 · 빈 봉인 · 줄 끝을 다르게 · 덧붙인 칸)를
    // 지우는 쪽이 정상으로 보면, 쓸 수 없는 사본이 정리를 지나 남는다(구현 검증 5번째 판정). 머리의 자기 지문도 이 대조 안에서 확인된다(경로가 바뀌었으면 다시 만든 머리의 지문이 다르다).
    if (headOf(h.file, h.seal) !== headText) return { st: "bad" };
    // 저장본의 이름은 그 대화의 열쇠(번호)의 지문이다 — 머리에 적힌 경로로 계산한 이름이 실제 이름(임시 파일이면 그 앞부분)과 다르면 우리가 쓴 그대로가 아니다.
    // 머리의 경로만 다른(있는) 대화로 바뀐 저장본이 '누구 것인가'를 속여 원본 없음 확인을 빠져나가지 못하게 한다(구현 검증 4회차).
    const want = path.basename(rolloutCacheFile(path.dirname(cacheFile), h.file));
    return path.basename(cacheFile).slice(0, want.length) === want ? { st: "ok", file: h.file } : { st: "bad" };
  } catch { return { st: "unreadable" }; }
  finally { try { fsImpl.closeSync(fd); } catch { /* 무해 */ } }
}
// 저장본의 머리만 읽어 그 저장본이 어느 대화 기록의 것인지 알아낸다 — 알 수 없으면 null
export function cachedSourceOf(cacheFile: string, fsImpl: HeadFs = fs): string | null {
  const h = readCacheHead(cacheFile, fsImpl);
  return h.st === "ok" ? h.file : null;
}

// 저장본 정리 — 우리가 쓴 이름의 파일만 본다:
//  · 쓰다 만 임시 파일은 오래된 것(ROLLOUT_TMP_STALE_MS)만 지운다(저장하다가 창이 죽으면 대화 글이 든 임시 파일이 남는다).
//  · 원본 대화 기록이 없어진 저장본은 지운다(원본의 내용 사본이 원본보다 오래 남지 않게). 원본이 있는지 확인하지 못한 것은 지우지 않는다.
//  · 머리가 우리가 쓴 꼴이 아닌 저장본(옛 꼴 · 깨진 것)은 지운다 — 받아 쓸 수도 없고 누구 것인지도 알 수 없는 사본을 남기지 않는다. 열지 못해 읽지 못한 것은 지우지 않는다.
//  · 남은 것 가운데 최근에 쓰인(고친 시각이 늦은 — 확장은 저장본을 읽어 쓸 때도 그 시각을 지금으로 고친다) keep 개만 남긴다.
// 돌려주는 값: 지운 파일의 수. 폴더가 없거나 읽지 못하면 아무것도 하지 않는다.
type PruneFs = Pick<typeof fs, "readdirSync" | "statSync" | "unlinkSync" | "openSync" | "readSync" | "closeSync">;
export function pruneRolloutCache(dir: string, keep: number = ROLLOUT_CACHE_KEEP, fsImpl: PruneFs = fs, nowMs: number = Date.now()): number {
  let names: string[];
  try { names = fsImpl.readdirSync(dir); } catch { return 0; }
  let removed = 0;
  const alive: { p: string; m: number }[] = [];
  for (const n of names) {
    const p = path.join(dir, n);
    if (CACHE_TMP_NAME.test(n)) {
      try { if (nowMs - fsImpl.statSync(p).mtimeMs > ROLLOUT_TMP_STALE_MS) { fsImpl.unlinkSync(p); removed++; } } catch { /* 그사이 사라졌거나 지우지 못함 — 다음 정리 때 다시 */ }
      continue;
    }
    if (!CACHE_NAME.test(n)) continue;
    const head = readCacheHead(p, fsImpl);
    if (head.st === "bad") { try { fsImpl.unlinkSync(p); removed++; } catch { /* 다음 정리 때 다시 */ } continue; }
    const src = head.st === "ok" ? head.file : null;
    let gone = false;
    if (src) { try { fsImpl.statSync(src); } catch (e) { const code = (e as NodeJS.ErrnoException)?.code; gone = code === "ENOENT" || code === "ENOTDIR"; } } // 없다고 확인된 것만(그 자리에 폴더가 없어진 것 포함)
    if (gone) { try { fsImpl.unlinkSync(p); removed++; } catch { /* 다음 정리 때 다시 */ } continue; }
    try { alive.push({ p, m: fsImpl.statSync(p).mtimeMs }); } catch { /* 그사이 사라짐 */ }
  }
  for (const x of alive.sort((a, b) => b.m - a.m).slice(Math.max(0, keep))) { try { fsImpl.unlinkSync(x.p); removed++; } catch { /* 다음 정리 때 다시 */ } }
  return removed;
}

// 저장본을 모두 지운다(확장을 지울 때) — 우리가 쓴 이름의 파일만 지우고, 폴더는 비었을 때만 지운다(다른 것이 들어 있으면 남긴다).
// 돌려주는 값: 지운 파일의 수.
export function removeRolloutCache(dir: string, fsImpl: Pick<typeof fs, "readdirSync" | "unlinkSync" | "rmdirSync"> = fs): number {
  let names: string[];
  try { names = fsImpl.readdirSync(dir); } catch { return 0; }
  let removed = 0;
  for (const n of names) {
    if (!CACHE_NAME.test(n) && !CACHE_TMP_NAME.test(n)) continue;
    try { fsImpl.unlinkSync(path.join(dir, n)); removed++; } catch { /* 지우지 못한 것은 남는다 */ }
  }
  try { fsImpl.rmdirSync(dir); } catch { /* 비어 있지 않거나 지우지 못함 */ }
  return removed;
}
