/*
 * 덜 된 설치를 스스로 마저 넣기(조각 나). 결정 D-2026-12-18-install-self-complete · 앞 결정 D-2026-12-10-self-execute(조각 나의 방향) · D-2026-12-14-own-code-stale(창 다시 불러오기 단추).
 *
 * 설치기는 뒤에서 일하는 쪽(홈의 .codex-bridge)에는 새 판을 넣었는데 화면 쪽(VS Code 의 확장 폴더)에는 넣지 못하면, 넣으려던 파일을 일하는 쪽의 ext-stage 폴더에
 * 맡겨 두고 설치 결과 기록(install-result.json)에 그 꾸러미 정보 파일(stage.json)의 지문을 적는다(install.js stageForRecord · stageScreenPayload). 브릿지 확장은 켜질 때와
 * 정기 처리 때 기록과 꾸러미를 대조해, 설치기가 '화면 쪽에 들어가지 않았다'(또는 '견주니 다름')고 적은 설치만 자기 폴더에 마저 넣는다.
 *  · 같은 판 — 확장 폴더가 꾸러미와 다르면(stageDiffers — 꾸러미에 든 파일 전부 · package.json 은 VS Code 가 덧붙인 관리 칸을 빼고) 꾸러미의 파일을 적힌 순서(코드 → 진입 파일
 *    → package.json 맨 끝 · 설치기의 같은 버전 덮어 넣기와 같은 순서)로 바꿔 끼운다. 바꾸기 전 파일을 보관하고 새 내용을 모두 임시 파일로 먼저 써 대조한 뒤에만 이름을 바꿔
 *    끼운다 — 자리를 쓰는 단계(보관 · 임시 파일)에서 실패하면(저장 공간 부족 등) 확장 폴더의 파일은 하나도 바뀌지 않는다. 끼우는 도중 실패하면 바꾼 파일을 되돌린다.
 *    넣기를 마치면 '창 다시 불러오기'는 자기 코드 판 어긋남 장치가 package.json 이 바뀐 것을 보고 띄운다 — 따로 알리지 않는다.
 *  · 새 판(화면 쪽이 그 설치보다 옛 버전) — 꾸러미의 설치 파일(.vsix)을 VS Code 의 설치 명령으로 넣는다(버전마다 다른 폴더와 VS Code 의 장부는 VS Code 가 관리한다 — 파일만 바꿔 넣을 수 없다).
 * 하지 않는 경우: 개발 모드 · 시험 모드 · 확장 폴더가 git 작업 폴더이거나 연결이거나 그런지 확인하지 못함 · 폴더 이름이 '확장 이름-그 버전'(VS Code 의 플랫폼 꼬리만 허용) 꼴이 아님 ·
 * 그 뒤에 일하는 쪽이 다른 세대로 바뀜 · 꾸러미가 그 기록의 것이 아님 · 다른 확장의 꾸러미 · 파일 지문이 다름 · 넣을 자리가 확장 폴더 밖 ·
 * 설치기가 '화면 쪽까지 들어갔다'고 적은 설치(그 뒤에 달라진 것은 사람이 바꾼 것일 수 있다 — 종전처럼 묻는다).
 * 이 파일은 판정과 넣기만 맡는다(읽기 · 쓰기는 넘겨받은 io 로 — 시험이 그대로 부른다). 부르는 때 · 잠금 · 경보는 src/extension.ts(maybeCompleteScreenSide)가 한다.
 */
import { InstallResult, verLt } from "./install-half";

export const EXT_STAGE_DIR = "ext-stage";          // 일하는 쪽 폴더 안의 꾸러미 자리(install.js 와 같은 이름)
export const EXT_STAGE_FILES = "files";            // 꾸러미 안에서 넣을 파일들이 놓이는 폴더(넣을 자리와 같은 이름으로)
export const EXT_STAGE_MANIFEST = "stage.json";    // 꾸러미 정보 파일

export type StageEntry = { rel: string; sha1: string; size: number };
export type StageManifest = { schema: "ext-stage-v1"; ts: string; version: string; extensionId: string; entries: StageEntry[]; vsix: { name: string; sha1: string; size: number } | null };

// 넣을 자리의 이름 — 확장 폴더 안의 상대 경로만 받는다(빈 마디 · '.' · '..' · 드라이브 · 맨 앞 '/' · 역슬래시 · 제어 문자 거부).
export function stageRelOk(rel: unknown): rel is string {
  if (typeof rel !== "string" || !rel || rel.length > 300) return false;
  if (/[\\:\u0000-\u001f]/.test(rel) || rel.startsWith("/")) return false;
  return rel.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..");
}

// 꾸러미 정보 파일의 꼴 검사 — 어긋나면 null(꾸러미가 없는 것으로 본다 = 마저 넣지 않는다).
// 넣는 순서의 약속도 여기서 본다: 진입 파일(out/extension.js)과 package.json 이 있고, package.json 이 맨 끝 · 진입 파일이 그 바로 앞이다(설치기의 같은 버전 덮어 넣기와 같은 순서).
export function parseStageManifest(raw: unknown): StageManifest | null {
  const o = raw as any;
  if (!o || typeof o !== "object" || o.schema !== "ext-stage-v1") return null;
  if (typeof o.ts !== "string" || !Number.isFinite(Date.parse(o.ts)) || typeof o.version !== "string" || !o.version || typeof o.extensionId !== "string" || !o.extensionId) return null;
  if (!Array.isArray(o.entries) || o.entries.length < 2 || o.entries.length > 5000) return null;
  const entries: StageEntry[] = [];
  const seen = new Set<string>();
  for (const e of o.entries) {
    if (!e || typeof e !== "object" || !stageRelOk(e.rel) || typeof e.sha1 !== "string" || !/^[0-9a-f]{40}$/.test(e.sha1) || !Number.isInteger(e.size) || e.size < 0) return null;
    const k = e.rel.toLowerCase();
    if (seen.has(k)) return null;
    seen.add(k);
    entries.push({ rel: e.rel, sha1: e.sha1, size: e.size });
  }
  if (entries[entries.length - 1].rel !== "package.json" || entries[entries.length - 2].rel !== "out/extension.js") return null;
  let vsix: StageManifest["vsix"] = null;
  if (o.vsix !== null && o.vsix !== undefined) {
    const v = o.vsix;
    if (!v || typeof v !== "object" || typeof v.name !== "string" || !/^[A-Za-z0-9._-]+\.vsix$/.test(v.name) || typeof v.sha1 !== "string" || !/^[0-9a-f]{40}$/.test(v.sha1) || !Number.isInteger(v.size) || v.size < 0) return null;
    vsix = { name: v.name, sha1: v.sha1, size: v.size };
  }
  return { schema: "ext-stage-v1", ts: o.ts, version: o.version, extensionId: o.extensionId, entries, vsix };
}

// 확장 폴더 이름이 VS Code 가 넣는 꼴인가 — '확장 이름-그 확장의 버전' 그대로이거나 그 뒤에 VS Code 의 플랫폼 꼬리(예: -win32-x64)만 붙은 것.
// 확장 이름 뒤에 다른 글자가 붙은 폴더(보관해 둔 사본 등)는 사람이 둔 폴더로 보고 쓰지 않는다(구현 검증 1회차 — 확장 이름 뒤 하이픈까지만 봐서 보관 폴더에도 덮어썼다).
const PLATFORM_TAIL = /^-(?:(?:win32|linux|alpine|darwin)-(?:x64|arm64|armhf|ia32)|web|universal)$/;
export function installFolderNameOk(folderName: string, extensionId: string, extVersion: string): boolean {
  if (!extensionId || !extVersion) return false;
  const base = (extensionId + "-" + extVersion).toLowerCase(), name = String(folderName || "").toLowerCase();
  return name === base || (name.startsWith(base) && PLATFORM_TAIL.test(name.slice(base.length)));
}

// 확장 폴더가 꾸러미와 다른가(같은 판일 때) — 꾸러미에 적힌 파일마다 크기와 지문으로 견준다. package.json 은 VS Code 가 덧붙인 관리 칸(__metadata)을 빼고 내용으로 견준다
// (확장 정보 파일만 바뀐 설치도 마저 넣는다 — 구현 검증 1회차: 화면 코드와 실행 파일만 견주어 놓쳤다). 없는 파일은 다른 것 · 읽지 못하면 null(가리지 못함 — 부르는 쪽이 다음에 다시 본다).
// only = 견줄 파일만 고른다(없으면 전부). 새 판이 들어갔는지 볼 때는 VSIX_SAME_REL 로 — 설치 파일(.vsix)에 바이트 그대로 실리는 파일만.
export function stageDiffers(io: { read: (p: string) => Buffer; sha1: (b: Buffer) => string; join: (...parts: string[]) => string }, stageFilesDir: string, manifest: StageManifest, targetDir: string, only?: (rel: string) => boolean): boolean | null {
  const strip = (o: any): string => { const c = Object.assign({}, o); delete c.__metadata; return JSON.stringify(c); };
  for (const e of manifest.entries) {
    if (only && !only(e.rel)) continue;
    let cur: Buffer;
    try { cur = io.read(io.join(targetDir, ...e.rel.split("/"))); } catch (err: any) { if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) return true; return null; }
    if (e.rel === "package.json") {
      let want: any;
      try { want = JSON.parse(io.read(io.join(stageFilesDir, "package.json")).toString("utf8")); } catch { return null; }
      let have: any;
      try { have = JSON.parse(cur.toString("utf8")); } catch { return true; } // 깨진 정보 파일은 다른 것
      if (!have || typeof have !== "object" || strip(want) !== strip(have)) return true;
      continue;
    }
    if (cur.length !== e.size || io.sha1(cur) !== e.sha1) return true;
  }
  return false;
}

// 새 판이 VS Code 의 설치 명령으로 그 버전 폴더에 들어갔는지 볼 파일 — 설치 파일(.vsix)에 바이트 그대로 실리는 것: 화면 쪽 코드(out 바로 아래의 .js · 진단용 smoke_ 와 .test.js 는
// 설치 파일에서 빠진다 — .vscodeignore · install.js screenFileSet 과 같은 규칙) · 품은 실행 파일(bridge/) · 확장 정보 파일(package.json — 명령 · 설정 선언이 든 파일 · 관리 칸을 빼고 견준다).
// 설명서(readme.md)는 설치 파일을 만드는 도구가 링크를 바꿔 쓰고, 그 밖의 문서 · 그림은 화면 동작과 무관해 보지 않는다. 이 목록은 꾸러미 정보에 적힌 지문으로 견준다 — 설치 결과 기록의
// 화면 쪽 지문은 쓰지 않는다(설치기가 기록을 쓸 때 파일 하나를 잠깐 못 읽으면 그 이름이 기록에서 빠진다 — 구현 검증 2회차).
export function VSIX_SAME_REL(rel: string): boolean {
  if (rel === "package.json") return true;
  if (/^bridge\/[^/]+$/.test(rel)) return true;
  return /^out\/[^/]+\.js$/.test(rel) && !/^out\/smoke_/.test(rel) && !/\.test\.js$/.test(rel);
}

export type CompletePlan = { act: "none"; why: string } | { act: "overlay" | "vsix"; manifest: StageManifest };
const none = (why: string): CompletePlan => ({ act: "none", why });
// 잠깐의 까닭으로 가리지 못한 것(다음에 다시 보면 풀릴 수 있다) — 부르는 쪽이 10분 뒤 다시 해 본다
export const TRANSIENT_WHY = new Set(["checkout-unsure", "linked-unsure", "gen-unsure", "stage-unreadable", "differs-unsure"]);

// 마저 넣을지 · 어떻게 넣을지(순수).
//  production = 정식으로 설치돼 켜졌는가(개발 모드 · 시험 모드는 확장 폴더가 작업 사본이다) · checkout = 확장 폴더에 .git 이 있는가 · linked = 확장 폴더 자체가 다른 곳으로 이어진 연결인가
//  (둘 다 null = 확인하지 못함) · folderName = 확장 폴더의 이름 · rec = 설치 결과 기록 · genOk = 그 기록의 일하는 쪽 세대가 지금 설치 기록의 세대와 같은가(null = 읽지 못함)
//  manifest/manifestFp = 꾸러미 정보 파일과 그 바이트의 지문 · stageUnreadable = 꾸러미 정보 파일이 있는데 이번에 읽히지 않음 · differs = 같은 판일 때 확장 폴더가 꾸러미와 다른가(stageDiffers)
// 설치기가 일부러 쓰지 않는 자리(git 작업 폴더 · 연결 · 이름이 설치 꼴이 아닌 폴더 — install.js lastActiveCopy 의 protected · linked · foreign)에는 확장도 쓰지 않는다.
export function planScreenComplete(i: { production: boolean; checkout: boolean | null; linked: boolean | null; folderName: string; rec: InstallResult | null; genOk: boolean | null; manifest: StageManifest | null; manifestFp: string | null; stageUnreadable: boolean; differs: boolean | null; extensionId: string; extVersion: string }): CompletePlan {
  if (!i.production) return none("not-production");
  if (i.checkout !== false) return none(i.checkout === null ? "checkout-unsure" : "checkout");
  if (i.linked !== false) return none(i.linked === null ? "linked-unsure" : "linked");
  if (!installFolderNameOk(i.folderName, i.extensionId, i.extVersion)) return none("foreign");
  if (!i.rec || !i.rec.stage) return none("no-stage");
  if (i.genOk !== true) return none(i.genOk === null ? "gen-unsure" : "gen-changed"); // 그 뒤에 일하는 쪽이 다른 세대로 바뀌었다 — 그 기록으로 말하지 않는다(한쪽만 설치됨 판정과 같은 규칙)
  if (!(i.rec.ext.step === "not-updated" || i.rec.ext.verified === "differs")) return none("reached"); // 설치기가 '화면 쪽에 들어가지 않았다'(또는 '견주니 다름')고 적은 설치만
  if (i.stageUnreadable) return none("stage-unreadable");
  if (!i.manifest || !i.manifestFp || i.manifestFp !== i.rec.stage.fp) return none("stage-mismatch"); // 그 기록이 맡긴 꾸러미가 아니다(다른 설치의 것 · 바뀜)
  if (i.manifest.ts !== i.rec.ts || i.manifest.version !== i.rec.version) return none("stage-mismatch");
  if (i.manifest.extensionId.toLowerCase() !== String(i.extensionId || "").toLowerCase()) return none("other-extension");
  if (i.rec.version === i.extVersion) return i.differs === true ? { act: "overlay", manifest: i.manifest } : none(i.differs === null ? "differs-unsure" : "same");
  if (verLt(i.extVersion, i.rec.version)) return i.manifest.vsix ? { act: "vsix", manifest: i.manifest } : none("no-vsix");
  return none("version"); // 확장이 그 설치보다 새 버전 · 견줄 수 없는 버전 — 낮추지 않는다
}

export type OverlayIo = {
  read: (p: string) => Buffer;              // 못 읽으면 던진다
  sha1: (b: Buffer) => string;
  exists: (p: string) => boolean;
  isSymlink: (p: string) => boolean;
  realpath: (p: string) => string;
  mkdirp: (p: string) => void;
  write: (p: string, b: Buffer) => void;
  rename: (from: string, to: string) => void;
  unlink: (p: string) => void;
  copy: (from: string, to: string) => void;
  join: (...parts: string[]) => string;
  dirname: (p: string) => string;
  sep: string;
};

// 같은 판 마저 넣기. stageFilesDir = 꾸러미의 files 폴더 · targetDir = 이 확장의 폴더 · backupDir = 바꾸기 전 파일을 둘 새 폴더 · pid = 임시 파일 이름에 붙일 값.
// ① 꾸러미의 파일을 모두 읽어 지문을 대조한다 — 하나라도 다르거나 읽히지 않으면 확장 폴더에 아무것도 쓰지 않는다. 확장 폴더의 package.json 이 같은 확장 · 같은 버전이 아니어도.
// ② 넣을 자리를 모두 가린다(확장 폴더 밖 · 연결 파일이면 아무것도 바꾸지 않는다). ③ 바꾸기 전 파일을 보관한다. ④ 새 내용을 모두 같은 폴더의 임시 파일로 써 대조한다.
// ③ · ④ 에서 실패하면(저장 공간 부족 등) 쓴 임시 파일을 지우고 끝낸다 — 확장 폴더의 파일은 하나도 바뀌지 않는다(구현 검증 1회차: 파일마다 쓰고 바꾸다 공간이 모자라면 되돌리기 쓰기도
// 실패해 새 것과 옛 것이 섞여 남았다). ⑤ 적힌 순서대로 이름을 바꿔 끼운다(자리를 더 쓰지 않는다). 끼우는 도중 실패하면 남은 임시 파일부터 지워 자리를 비운 뒤, 바꾼 파일은 보관한 옛
// 내용으로 다시 바꿔 넣고 새로 만든 파일은 지운다(못 되돌린 파일은 새 내용으로 남고 옛 내용은 보관 폴더에 있다).
export function overlayFromStage(io: OverlayIo, stageFilesDir: string, manifest: StageManifest, targetDir: string, backupDir: string, pid: number):
  { ok: true; count: number; backupDir: string } | { ok: false; why: string; touched: boolean; backupDir: string | null } {
  const payloads: Buffer[] = [];
  try {
    for (const e of manifest.entries) {
      const b = io.read(io.join(stageFilesDir, ...e.rel.split("/")));
      if (b.length !== e.size || io.sha1(b) !== e.sha1) return { ok: false, why: "stage-differs:" + e.rel, touched: false, backupDir: null };
      payloads.push(b);
    }
  } catch { return { ok: false, why: "stage-unreadable", touched: false, backupDir: null }; }
  let dstMeta: any = null;
  try {
    if (io.isSymlink(targetDir)) return { ok: false, why: "target-link", touched: false, backupDir: null };
    dstMeta = JSON.parse(io.read(io.join(targetDir, "package.json")).toString("utf8"));
  } catch { return { ok: false, why: "target-meta-unreadable", touched: false, backupDir: null }; }
  const dstId = dstMeta && dstMeta.publisher && dstMeta.name ? `${dstMeta.publisher}.${dstMeta.name}` : "";
  if (dstId.toLowerCase() !== manifest.extensionId.toLowerCase() || String(dstMeta.version || "") !== manifest.version) return { ok: false, why: "target-other", touched: false, backupDir: null };
  type Step = { rel: string; dst: string; tmp: string; bak: string; payload: Buffer; had: boolean };
  const steps: Step[] = [];
  try {
    const rootReal = io.realpath(targetDir);
    manifest.entries.forEach((e, idx) => {
      const dst = io.join(targetDir, ...e.rel.split("/"));
      let payload = payloads[idx];
      if (e.rel === "package.json" && dstMeta && Object.prototype.hasOwnProperty.call(dstMeta, "__metadata")) {
        // VS Code 가 설치할 때 덧붙인 관리 칸은 꾸러미의 package.json 에 없다 — 살려 두어야 VS Code 가 불완전 설치로 보지 않는다(설치기와 같은 규칙).
        const srcMeta = JSON.parse(payload.toString("utf8"));
        payload = Buffer.from(JSON.stringify(Object.assign({}, srcMeta, { __metadata: dstMeta.__metadata }), null, "\t") + "\n", "utf8");
      }
      io.mkdirp(io.dirname(dst));
      const parentReal = io.realpath(io.dirname(dst));
      if (parentReal !== rootReal && !parentReal.startsWith(rootReal + io.sep)) throw new Error("outside:" + e.rel);
      const had = io.exists(dst);
      if (had && io.isSymlink(dst)) throw new Error("link:" + e.rel);
      steps.push({ rel: e.rel, dst, tmp: dst + ".cb-new-" + pid, bak: io.join(backupDir, ...e.rel.split("/")), payload, had });
    });
  } catch (err: any) { return { ok: false, why: String((err && err.message) || err), touched: false, backupDir: null }; }
  try {
    io.mkdirp(backupDir);
    for (const s of steps) if (s.had) { io.mkdirp(io.dirname(s.bak)); io.copy(s.dst, s.bak); }
  } catch (err: any) { return { ok: false, why: "backup-failed:" + String((err && (err.code || err.message)) || err), touched: false, backupDir }; }
  const written: Step[] = [];
  try {
    for (const s of steps) {
      written.push(s); // 쓰기 전에 정리 목록에 넣는다 — 쓰다가 도중에 실패해 반쯤 쓰인 임시 파일도 지운다(구현 검증 2회차 보완)
      io.write(s.tmp, s.payload);
      if (!s.payload.equals(io.read(s.tmp))) throw new Error("copy-check:" + s.rel);
    }
  } catch (err: any) {
    for (const s of written) { try { io.unlink(s.tmp); } catch { /* 없으면 무시 */ } }
    return { ok: false, why: "write-failed:" + String((err && (err.code || err.message)) || err), touched: false, backupDir };
  }
  const replaceWhole = (dst: string, payload: Buffer) => {
    const tmp = dst + ".cb-new-" + pid;
    try {
      io.write(tmp, payload);
      if (!payload.equals(io.read(tmp))) throw new Error("copy-check");
      io.rename(tmp, dst);
    } catch (e) { try { io.unlink(tmp); } catch { /* 없으면 무시 */ } throw e; }
  };
  const done: Step[] = [];
  try {
    for (const s of steps) {
      io.rename(s.tmp, s.dst);
      done.push(s);
      if (!s.payload.equals(io.read(s.dst))) throw new Error("copy-check:" + s.rel);
    }
    return { ok: true, count: steps.length, backupDir };
  } catch (err: any) {
    for (const s of steps) if (!done.includes(s)) { try { io.unlink(s.tmp); } catch { /* 없으면 무시 */ } }
    for (const s of done.slice().reverse()) {
      try { if (s.had) replaceWhole(s.dst, io.read(s.bak)); else io.unlink(s.dst); } catch { /* 되돌리기는 할 수 있는 만큼 */ }
    }
    return { ok: false, why: String((err && err.message) || err), touched: done.length > 0, backupDir };
  }
}
