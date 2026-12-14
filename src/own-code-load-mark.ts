/*
 * 자기 코드 판 어긋남 감지의 '읽힌 순간' 표식 — 결정 D-2026-12-14-own-code-stale.
 *
 * ★이 모듈은 src/extension.ts 의 첫 번째 import 여야 한다(vscode 보다도 앞). package.json 의 main 은 ./out/extension.js 이고,
 *   TypeScript 는 import 를 적힌 순서대로 require 로 내보내므로, 이 모듈은 Node 가 진입 파일을 읽은 직후 · 다른 자기 모듈을 읽기 전에 돈다.
 *
 * 하는 일 — 이 창이 실제로 실행하는 자기 코드의 내용 지문(sha1)을 남긴다(나중에 디스크의 지금 파일과 견줄 기준):
 *  · 다른 자기 모듈: Node 가 모듈 글을 실행 준비(_compile)에 넘기는 그 순간의 글로 지문을 뜬다. 이 기록은 이 모듈이 도는 때부터 확장 본체의 맨 위 코드가
 *    끝날 때(또는 켜질 때 기준을 뜨는 때 — stopLoadHashing)까지만 켜 두고 바로 끈다. 그 사이에는 이 확장의 모듈 읽기만 일어난다(자바스크립트는 한 줄로 돌고,
 *    모듈 읽기는 기다림 없이 이어서 일어난다). 이 확장 폴더 밖의 파일은 건드리지 않고 넘긴다(받은 값을 그대로 원래 처리에 넘긴다).
 *    (구현 검증 3회차까지: 켜질 때 디스크를 다시 읽어 '읽은 내용'으로 짐작했더니, 잠깐 못 읽거나 읽는 사이에 바뀌는 조합마다 놓치거나 거짓으로 알렸다.)
 *  · 진입 파일(out/extension.js)과 이 모듈 자신: 이미 실행 준비가 끝난 뒤라 위 방법으로는 못 뜬다 — 이 모듈이 돌 때 파일을 읽어 뜬다(ENTRY_AT_LOAD ·
 *    남는 틈: Node 가 진입 파일을 읽은 뒤 이 줄이 돌기 전 수십 ms 사이의 교체).
 *  · at = 이 표식이 돈 때(이 PC 의 시각) — 다른 자기 모듈은 모두 이 뒤에 읽힌다. 자기 package.json 의 고친 시각이 이보다 뒤면 읽기 시작한 뒤에 설치가 끝난 것이다.
 * fs · path · crypto 와 Node 의 module 만 쓴다(vscode 를 부르지 않는다 — 시험이 그대로 읽는다). 실패하면 기록이 없을 뿐 확장은 그대로 켜진다.
 */
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

const normP = (p: unknown): string => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const ROOT_N = normP(path.dirname(__dirname)) + "/";
const sha1Of = (b: Buffer): string => crypto.createHash("sha1").update(b).digest("hex");
const LOADED = new Map<string, string>(); // 확장 폴더 기준 이름(소문자 · '/') → 실행 준비에 넘어간 글의 sha1

function relOf(file: unknown): string | null {
  const n = normP(file);
  if (!n.startsWith(ROOT_N) || !n.endsWith(".js")) return null;
  const rel = n.slice(ROOT_N.length);
  return rel.split("/").includes("node_modules") ? null : rel;
}

// 이 창이 무엇을 읽었는지 알 수 없음(읽기 시작한 뒤에 고쳐진 파일) — 판정 때 바뀐 것으로 본다(실제 지문과 같아질 수 없는 값)
export const UNKNOWN_LOADED = "?";
const MARK_AT = Date.now(); // 가장 먼저 — Node 는 진입 파일과 이 모듈을 이보다 앞에 읽었다

// 진입 파일 · 이 모듈 자신의 '읽힌 순간' 지문 — 이미 실행 준비가 끝난 파일이라 디스크에서 다시 읽는다.
//  · 잠깐 못 읽으면 그 자리에서 다시 읽는다(세 번까지 · 구현 검증 4회차 ①: 한 번 못 읽은 것만으로 영영 감시에서 빠졌다). 세 번 모두 못 읽으면 null(그 파일은 감시하지 않는다).
//  · 고친 시각이 MARK_AT 이후면 Node 가 읽은 뒤에 바뀐 것이라 무엇을 읽었는지 모른다 — UNKNOWN_LOADED(구현 검증 4회차 ②: 새 내용을 기준으로 삼아 놓쳤다).
//    그 경우에는 내용이 같은 재설치였어도 판정 때 바뀐 것으로 본다(설치가 창이 켜지는 순간과 겹친 경우 — 다시 불러오면 풀림).
function markFile(p: string): { ino: number; mtimeMs: number; size: number; sha1: string } | null {
  for (let i = 0; i < 3; i++) {
    try {
      const a = fs.statSync(p);
      const buf = fs.readFileSync(p);
      const b = fs.statSync(p);
      if (a.ino !== b.ino || a.mtimeMs !== b.mtimeMs || a.size !== b.size || !(b.mtimeMs < MARK_AT)) return { ino: b.ino, mtimeMs: b.mtimeMs, size: b.size, sha1: UNKNOWN_LOADED };
      return { ino: b.ino, mtimeMs: b.mtimeMs, size: b.size, sha1: sha1Of(buf) };
    } catch { /* 잠깐 못 읽음 — 다시 */ }
  }
  return null;
}

const entry = markFile(path.join(__dirname, "extension.js"));
export const ENTRY_AT_LOAD: { ino: number; mtimeMs: number; size: number; sha1: string; at: number } | null = entry ? { ...entry, at: MARK_AT } : null;
{ const self = markFile(__filename); const r = relOf(__filename); if (self && r) LOADED.set(r, self.sha1); }

let hookOn = false;
let unhook: (() => void) | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const NodeModule: any = require("module");
  const proto = NodeModule && NodeModule.prototype;
  const orig = proto && proto._compile;
  if (typeof orig === "function") {
    const wrapped = function (this: unknown, content: unknown, filename: unknown): unknown {
      if (hookOn) { try { const r = relOf(filename); if (r) LOADED.set(r, sha1Of(Buffer.from(String(content), "utf8"))); } catch { /* 기록 실패 무해 */ } }
      return orig.apply(this, arguments as any);
    };
    proto._compile = wrapped;
    hookOn = true;
    unhook = () => { hookOn = false; if (proto._compile === wrapped) proto._compile = orig; };
    // 본체의 맨 위 코드가 끝나거나 도중에 오류로 멈추면(모듈 읽기는 기다림 없이 이어지므로 그 뒤에야 돈다) 바로 끈다 — 끄기를 부르는 곳까지 못 가도 원래 처리로 돌아온다(구현 검증 4회차 보완)
    const later = (): void => { stopLoadHashing(); };
    if (typeof queueMicrotask === "function") queueMicrotask(later); else void Promise.resolve().then(later);
  }
} catch { hookOn = false; unhook = null; }

// 기록을 끈다 — 확장 본체의 맨 위 코드 끝과 켜질 때 기준을 뜨는 때에 부른다(두 번 불러도 무해).
export function stopLoadHashing(): void { try { if (unhook) unhook(); } catch { /* 무해 */ } unhook = null; hookOn = false; }
// 그 모듈이 읽힐 때 실행 준비에 넘어간 글의 지문(없으면 null — 기록이 꺼진 뒤에 읽혔거나 기록에 실패함)
export function loadedHashOf(rel: string): string | null { return LOADED.get(rel) || null; }
