/*
 * Project MAP v2 — P2-A2b patch pipeline (설계 정본 docs/MAP-P2-DESIGN.md 사전검증 9차 확정판의 §B·§D·§E·§F·§G).
 * 비활성 계약(§A): 자동 적용 트리거 0 — 진입은 CLI 수동 명령뿐. 권위 marker 없음(guard marker만).
 * 잠금: 비중첩 프로토콜 — nsLock(클레임 전이) → withMapLock(트랜잭션) → nsLock(종결). funlock 미사용.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const CL = require(path.join(__dirname, "contract-lib.js"));
const MR = require(path.join(__dirname, "map-runtime.js"));
const MF = require(path.join(__dirname, "map-freshness.js"));
const PM = MR.PM;

const BRIDGE_DIR = process.env.CODEX_BRIDGE_HOME || path.join(require("os").homedir(), ".codex-bridge");
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");
// [RULE-SUPPLY-REDESIGN 묶음 4-나 · E10] 지도 거래 기록이 기대하는 MAP.md 지문과 맞는 판으로 렌더 — MAP.md 표기를 바꾼 판으로 업데이트되기 전에
// 준비된 거래를 업데이트 뒤 복구·재적용해도 지문이 맞게(새 표기 우선 · 기대 지문이 옛 표기 것이면 옛 표기 · 둘 다 아니면 새 표기=종전처럼 불일치로 드러남).
function renderMapMdForExpected(topo, expectedHash) {
  const a = PM.renderMapMd(topo);
  if (!expectedHash || sha1(a) === expectedHash || typeof PM.renderMapMdLegacy !== "function") return a;
  const b = PM.renderMapMdLegacy(topo);
  return sha1(b) === expectedHash ? b : a;
}
const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const NUL = "\u0000";

// 3분기 판독(P1 계약 승계): absent / ok / invalid / unreadable — 배열·비객체는 invalid.
function readJson3(f) {
  let raw;
  try { raw = fs.readFileSync(f, "utf8"); } catch (e) { return e && e.code === "ENOENT" ? { st: "absent" } : { st: "unreadable" }; }
  try { const d = JSON.parse(raw); if (!d || typeof d !== "object" || Array.isArray(d)) return { st: "invalid" }; return { st: "ok", data: d, raw }; } catch { return { st: "invalid" }; }
}
const fileSha = (f) => { try { return sha1(fs.readFileSync(f, "utf8")); } catch { return null; } };
// 3분기 지문 판독(14차 #3 — ENOENT만 부재, 그 외=unreadable로 표면화)
const fileSha3 = (f) => { try { const raw = fs.readFileSync(f, "utf8"); return { st: "ok", hash: sha1(raw), raw }; } catch (e) { return e && e.code === "ENOENT" ? { st: "absent" } : { st: "unreadable" }; } };
// [4-가-1 ①] 근거 대조 전용 판독 — 파일 시스템이 그 자리의 꼴로 답한 것(없음 ENOENT · 폴더임 EISDIR · 위 마디가 파일임 ENOTDIR)은 '답함'(지금처럼 바뀜으로),
// 그 밖(사용 중 · 권한 · 열린 파일 수 · 입출력 오류 등 — 지금 못 읽음)만 조회 불가. 오류 종류 목록은 '꼴로 답함'의 범주이고 사건별 예외가 아니다.
const FS_SHAPE_ANSWER = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);
const evidenceSha3 = (f) => { try { return { st: "ok", hash: sha1(fs.readFileSync(f, "utf8")) }; } catch (e) { return e && FS_SHAPE_ANSWER.has(e.code) ? { st: "absent" } : { st: "unreadable" }; } };

// ── identity(§B — 1-29) ─────────────────────────────────────────────────────────
// [2단계 묶음 4-가-1 · H-3 최소 방어] git 판독을 세 갈래로: ok(명령이 0 으로 끝남) · no(git 이 돌아 0 아닌 값으로 끝남 — git 이 답한 부재·거부) ·
// uncertain(띄우기 실패 · 시간 초과 · 신호로 끝남 — 답을 못 받음). git 이 답했으면 그 답대로(지금과 같음), 답을 못 받았을 때만 '조회 불가'로 —
// 조회 불가를 '없음'으로 읽어 되돌릴 수 없는 거부·영구 만료·다른 이름공간으로 가지 않게 한다. 띄우는 함수는 시험에서만 바꿔 끼운다(__setGitSpawnForTest).
const GIT_SPAWN_DEFAULT = (repo, args, opts) => spawnSync("git", ["-c", "safe.directory=*", "-C", repo, ...args], { timeout: 3000, windowsHide: true, ...(opts || {}) });
let gitSpawn = GIT_SPAWN_DEFAULT;
function __setGitSpawnForTest(fn) { gitSpawn = typeof fn === "function" ? fn : GIT_SPAWN_DEFAULT; } // 시험 전용 — 제품 경로는 부르지 않음
function gitRun(repo, args, opts) {
  let r;
  try { r = gitSpawn(repo, args, opts); } catch { return { st: "uncertain" }; }
  if (!r || r.error || r.signal || typeof r.status !== "number") return { st: "uncertain" };
  return r.status === 0 ? { st: "ok", out: String(r.stdout || "").trim() } : { st: "no", status: r.status };
}
// gitInfoEx: { st:"ok", info } | { st:"none" }(git 이 HEAD 없음을 답함 — git 아님 · 첫 커밋 전) | { st:"uncertain" }
function gitInfoEx(repo) {
  const g = (args) => gitRun(repo, args, { encoding: "utf8" });
  const h = g(["rev-parse", "HEAD"]);
  if (h.st === "uncertain") return { st: "uncertain" };
  if (h.st !== "ok" || !h.out) return { st: "none" };
  const b = g(["rev-parse", "--abbrev-ref", "HEAD"]);
  const c = g(["rev-parse", "--git-common-dir"]);
  const f = g(["rev-parse", "--show-object-format"]);
  if (b.st === "uncertain" || c.st === "uncertain" || f.st === "uncertain") return { st: "uncertain" };
  const branch = b.st === "ok" ? b.out : null; // git 이 답한 실패는 지금처럼(분리 상태로 읽음)
  const common = c.st === "ok" ? c.out : null;
  const fmt = (f.st === "ok" && f.out) || "sha1";
  return { st: "ok", info: {
    head: h.out, branch: branch === "HEAD" ? null : branch,
    gitCommonReal: common ? realOf(path.isAbsolute(common) ? common : path.join(repo, common)) : null,
    oidFormat: fmt === "sha256" ? "sha256" : "sha1",
    // 조상 검사: true · false(git 이 아니라고 답함 — 지금과 같음) · null(답을 못 받음 = 조회 불가)
    isAncestor: (old) => { const r = gitRun(repo, ["merge-base", "--is-ancestor", old, "HEAD"]); return r.st === "ok" ? true : r.st === "no" ? false : null; },
  } };
}
// [묶음 3-나 U-3] 하네스 전수 스캔 근거(scan)의 파일 사실 — 저장소 안 상대 경로만 · 경로 마디마다 lstat(링크 추종 없음).
// 저장소 뿌리부터 한 마디씩 내려가며 확인한다: 중간 마디가 심볼릭 링크·junction 이면 저장소 밖일 수 있어 '모름'(구현 검증 1판 blocker —
// 마지막 마디만 lstat 하면 상위 junction 을 따라 저장소 밖 파일의 없음/있음으로 칸이 내려가고 올라갔다), 중간 마디가 폴더가 아니면 '모름'.
// 반환 "absent"(그 마디에서 파일 시스템이 직접 ENOENT) | "file"(일반 파일) | "other"(폴더·링크 등) | "unreadable"(링크 경유·경계 이탈 — 모름) |
// "uncertain"([4-가-1] 그 마디를 지금 못 읽음 — 사용 중·권한 등 · 사실 판정 안 함: 적용은 다음에 다시 · 회전 후보는 이번에 건너뜀)
function scanFactOf(repo, rel) {
  if (!PM.isScanEvidenceRef(rel)) return "unreadable";
  const parts = String(rel).split("/");
  let cur = path.resolve(repo);
  for (let i = 0; i < parts.length; i++) {
    cur = path.join(cur, parts[i]);
    let st;
    try { st = fs.lstatSync(cur); } catch (e) { return e && e.code === "ENOENT" ? "absent" : (e && FS_SHAPE_ANSWER.has(e.code)) ? "unreadable" : "uncertain"; } // [4-가-1] 지금 못 읽음(사용 중·권한 등)=uncertain(꼴로 답함과 따로)
    if (st.isSymbolicLink()) return "unreadable"; // 링크·junction 경유=저장소 경계 판정 불가
    if (i < parts.length - 1) { if (!st.isDirectory()) return "unreadable"; continue; }
    return st.isFile() ? "file" : "other";
  }
  return "unreadable";
}
// 근거 커밋 실존: true · false(git 이 없다고 답함 · 꼴이 커밋 번호 아님) · null(답을 못 받음 = 조회 불가 — 4-가-1)
function gitCommitExistsEx(repo, ref) {
  if (!/^[0-9a-f]{40}$|^[0-9a-f]{64}$/i.test(String(ref || ""))) return false;
  const r = gitRun(repo, ["cat-file", "-e", ref + "^{commit}"]);
  return r.st === "ok" ? true : r.st === "no" ? false : null;
}
// git 조회 불가 — 이름공간·기원을 'git 아님'으로 잘못 정하지 않도록 판정을 멈춘다(호출자는 이번 일을 그만두고 다음에 다시 · fail-closed).
class GitUncertainError extends Error { constructor(what) { super("git 조회 불가 — " + what + "(다음에 다시)"); this.code = "GIT_UNCERTAIN"; } }
function canonicalIdentityFor(repo) {
  const phys = realOf(repo);
  const gx = gitInfoEx(repo);
  // [4-가-1] 조회 불가를 'git 아님'으로 읽으면 다른 이름공간(작업 기록 폴더)을 돌려줘 실제 활성 수정 기록을 놓친다 — 이름을 정하지 않는다
  if (gx.st === "uncertain") throw new GitUncertainError("작업 기록 폴더 이름");
  const gi = gx.st === "ok" ? gx.info : null;
  const nsRaw = gi ? phys + NUL + (gi.gitCommonReal || "") + NUL + (gi.branch !== null ? gi.branch : "detached:" + gi.head) : phys + NUL + "nogit";
  return { physKey: phys, nsKey: sha1(nsRaw).slice(0, 16), git: gi };
}
// 작업 폴더 기원: { st:"ok", origin } | { st:"uncertain" }(git 조회 불가 — 4-가-1)
function localOriginForEx(repo, gxIn) {
  const gx = gxIn || gitInfoEx(repo);
  if (gx.st === "uncertain") return { st: "uncertain" };
  const gi = gx.st === "ok" ? gx.info : null;
  return { st: "ok", origin: gi ? { kind: "git", worktreeReal: realOf(repo), gitCommonReal: gi.gitCommonReal || "" } : { kind: "historyless", rootReal: realOf(repo) } };
}
function localOriginFor(repo) {
  const ox = localOriginForEx(repo);
  if (ox.st !== "ok") throw new GitUncertainError("작업 폴더 기원"); // 제안 기록에 틀린 기원을 남기지 않음(나중 대조에서 되돌릴 수 없는 거부가 됨)
  return ox.origin;
}
// [4-가-1 ②] git 조회 불가면 기준을 만들지 않는다(GitUncertainError) — 답을 못 받은 판독이 '이력 없음' 기준으로 저장되면, git 이 다시 답할 때
// 대조(casCheck)가 'historyless basis인데 현재 git'으로 되돌릴 수 없는 거부를 한다(구현 검증 1회차). gxIn=호출자가 이미 읽은 git 판독(같은 판독으로 결속).
function patchBasisFor(repo, topo, gxIn) {
  const gx = gxIn || gitInfoEx(repo);
  if (gx.st === "uncertain") throw new GitUncertainError("패치 기준");
  const gi = gx.st === "ok" ? gx.info : null;
  if (gi) return { kind: "git", ref: gi.branch !== null ? { type: "branch", name: gi.branch } : { type: "detached", head: gi.head }, baseHead: gi.head, oidFormat: gi.oidFormat };
  return { kind: "historyless", basisFp: PM.mapHashOf(topo), inventoryFp: PM.opHashOf(topo.inventory) };
}

// [PERF-UI-RULES-FIXES-2026-10-30 §2 P2] 작업 기록 폴더 이름(nsKey) 기억 — nsKey 는 실제 경로 + git 공용 폴더 + 브랜치(분리 상태면 그 커밋)로만 정해진다
// (canonicalIdentityFor). 그런데 계산마다 git 명령 4번이 들어 화면 계산 1회에 여러 번 반복됐다. git 폴더의 HEAD 파일 내용·수정 시각과
// 그 브랜치 참조 파일·packed-refs 의 수정 시각(없음 포함)을 서명으로 삼아, 서명이 같으면 지난 값을 쓴다 — 첫 커밋(참조 파일 생김)·브랜치 전환·
// 분리 상태 이동·참조 압축은 서명이 바뀌어 다시 계산한다. 그 폴더부터 위로 '.git' 유무의 사슬도 서명에 넣어, 사슬이 바뀌면(git init · 하위 폴더에
// 새 저장소) git 폴더 위치를 다시 묻는다 — 위치는 사슬이 같은 동안 기억하고, HEAD 를 못 읽게 되면 그때도 다시 묻는다. 계산 결과는 실제 상태와
// 맞을 때만 기억한다(git 판독이 잠깐 실패해 나온 대체 이름을 정상 이름처럼 기억하지 않게 — 검증 1판 blocker f-2859bf61). 최신 커밋이 필요한
// 용도(canonicalIdentityFor 의 git 정보·patchBasisFor 등)는 이 기억을 쓰지 않는다.
// [4-가-1] 한 번의 적용·복구·취소 동안 저장소 키를 고정(withNsPinned) — 선점 뒤·정본 잠금 안에서 git 을 다시 묻지 않아, 조회 불가가 선점을 남기는 길을 구조로 없앤다
// (구현 검증 3회차: 되돌리기·만료 기록 자리의 재계산이 연속 실패하면 선점이 남았다). 갈래 이동은 대조(casCheck)가 새로 읽은 git 판독으로 따로 거부한다.
const NS_PIN = new Map(); // 실제 경로 → 고정된 nsKey
const NSKEY_MEMO = new Map(); // 실제 경로 → { chain('.git' 사슬), dirs({gitDir, commonDir}|null), sig, nsKey }
function gitDirsOf(repo) {
  try {
    const r = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "rev-parse", "--absolute-git-dir", "--git-common-dir"], { encoding: "utf8", timeout: 3000, windowsHide: true });
    if (r.status !== 0) return null;
    const [gd, cd] = String(r.stdout || "").split(/\r?\n/).map((s) => s.trim());
    if (!gd) return null;
    return { gitDir: gd, commonDir: cd ? (path.isAbsolute(cd) ? cd : path.join(repo, cd)) : gd };
  } catch { return null; }
}
const statSigOf = (p) => { try { const s = fs.statSync(p, { bigint: true }); return String(s.mtimeNs) + "/" + String(s.size); } catch (e) { return e && e.code === "ENOENT" ? "none" : null; } };
// 짧은 브랜치 이름과 겹칠 수 있는 참조 자리 — git 은 브랜치 이름을 짧게 줄일 때(rev-parse --abbrev-ref) 같은 짧은 이름이 이 자리 중 하나에 있으면
// 'heads/<이름>' 처럼 길게 돌려준다(검증 3판 f-61e02f9a: 기억한 뒤 같은 이름의 태그를 만들면 git 응답이 바뀌었는데 서명은 그대로였다).
// git 참조 해석 규칙(이름 그대로 · refs/ · refs/tags/ · refs/heads/ · refs/remotes/ · refs/remotes/<이름>/HEAD) 가운데 refs/heads/ 를 뺀 자리.
// '이름 그대로' 자리는 작업 트리별 git 폴더와 공용 폴더 둘 다 본다.
function rivalRefPathsOf(dirs, name) {
  const seg = String(name).split("/");
  return [path.join(dirs.gitDir, ...seg), path.join(dirs.commonDir, ...seg), path.join(dirs.commonDir, "refs", ...seg), path.join(dirs.commonDir, "refs", "tags", ...seg), path.join(dirs.commonDir, "refs", "remotes", ...seg), path.join(dirs.commonDir, "refs", "remotes", ...seg, "HEAD")];
}
// 겹치는 참조가 하나도 없나(낱개 파일·압축 참조 모두) — 없으면 git 설정(core.warnAmbiguousRefs)과 무관하게 짧은 이름이 그대로다. 판독 불가=false.
function rivalRefsAbsent(dirs, name) {
  for (const p of rivalRefPathsOf(dirs, name)) { if (statSigOf(p) !== "none") return false; }
  let packed = "";
  try { packed = fs.readFileSync(path.join(dirs.commonDir, "packed-refs"), "utf8"); } catch (e) { if (!(e && e.code === "ENOENT")) return false; }
  const rivals = new Set(["refs/" + name, "refs/tags/" + name, "refs/remotes/" + name, "refs/remotes/" + name + "/HEAD"].map((x) => x.toLowerCase()));
  return !packed.split(/\r?\n/).some((ln) => { if (!ln || ln.startsWith("#") || ln.startsWith("^")) return false; const sp = ln.indexOf(" "); return sp > 0 && rivals.has(ln.slice(sp + 1).trim().toLowerCase()); });
}
function headSigOf(dirs) {
  let head;
  try { head = fs.readFileSync(path.join(dirs.gitDir, "HEAD"), "utf8"); } catch { return null; }
  const hs = statSigOf(path.join(dirs.gitDir, "HEAD"));
  if (hs === null) return null;
  const m = /^ref:\s*(\S+)/.exec(head.trim());
  const refSig = m ? statSigOf(path.join(dirs.commonDir, ...m[1].split("/"))) : "detached";
  const packed = statSigOf(path.join(dirs.commonDir, "packed-refs"));
  const commondir = statSigOf(path.join(dirs.gitDir, "commondir")); // 작업 트리 연결 파일(본 작업 트리=none)
  // 브랜치면 겹칠 수 있는 참조 자리의 있음/없음·수정 시각도 서명에 — 태그·원격 참조가 생기거나 지워지면 서명이 바뀌어 다시 계산
  const rivals = m && m[1].startsWith("refs/heads/") ? rivalRefPathsOf(dirs, m[1].slice("refs/heads/".length)).map(statSigOf) : [];
  if (refSig === null || packed === null || commondir === null || rivals.includes(null)) return null;
  return [dirs.gitDir, dirs.commonDir, head.trim(), hs, refSig, packed, commondir, rivals.join(",")].join("|");
}
// 그 폴더부터 위로 '.git' 의 있음/없음(폴더=d · 파일[worktree 연결]=그 파일의 수정 시각/크기) — git 저장소든 아니든 서명에 넣는다
// (검증 1판 blocker f-d6ca019e: 상위 저장소 안 하위 폴더에 저장소를 새로 만들면 상위 HEAD 가 그대로라 옛 이름을 썼다). 판독 실패=null(기억 안 함).
function dotgitChainSigOf(phys) {
  const parts = [];
  let cur = phys;
  for (let i = 0; i < 64; i++) {
    const p = path.join(cur, ".git");
    let st = null;
    try { st = fs.statSync(p, { bigint: true }); } catch (e) { if (!(e && e.code === "ENOENT")) return null; }
    parts.push(!st ? "0" : st.isDirectory() ? "d" : "f" + String(st.mtimeNs) + "/" + String(st.size));
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return parts.join(",");
}
// 이 브랜치에 커밋이 있나(분리 상태 · 참조 파일 있음 · 압축 참조에 있음) — null=판독 불가
function headBornOf(dirs) {
  let head;
  try { head = fs.readFileSync(path.join(dirs.gitDir, "HEAD"), "utf8").trim(); } catch { return null; }
  const m = /^ref:\s*(\S+)/.exec(head);
  if (!m) return true;
  try { if (fs.statSync(path.join(dirs.commonDir, ...m[1].split("/"))).isFile()) return true; } catch (e) { if (!(e && e.code === "ENOENT")) return null; }
  let packed = "";
  try { packed = fs.readFileSync(path.join(dirs.commonDir, "packed-refs"), "utf8"); } catch (e) { if (!(e && e.code === "ENOENT")) return null; }
  return packed.split(/\r?\n/).some((ln) => !ln.startsWith("#") && !ln.startsWith("^") && ln.trim().endsWith(" " + m[1]));
}
// git 응답(gitInfo)이 파일로 아는 사실과 맞나 — 이름 재료(브랜치 또는 분리 상태의 커밋 · 공용 폴더)를 하나씩 대조(검증 2판 f-562cc877:
// HEAD 판독은 됐는데 브랜치 이름이나 공용 폴더 판독만 잠깐 실패하면 '분리 상태'·'빈 경로'로 들어간 대체 이름이 나왔다).
// HEAD 파일이 refs/heads/<이름> 을 가리키면 그 이름 · 커밋 번호면 분리 상태+같은 커밋 · 그 밖(heads 밖 참조)=판정 안 함(false — 기억 안 함).
// 브랜치는 겹치는 참조가 하나도 없을 때만 기억한다(rivalRefsAbsent — 있으면 git 설정에 따라 짧은 이름이 달라질 수 있어 매번 계산 · 검증 3판 f-61e02f9a).
function identityMatchesFiles(dirs, gi) {
  if (!dirs || !gi) return false;
  let head;
  try { head = fs.readFileSync(path.join(dirs.gitDir, "HEAD"), "utf8").trim(); } catch { return false; }
  const br = /^ref:\s*refs\/heads\/(\S+)$/.exec(head);
  if (br) { if (gi.branch !== br[1] || !rivalRefsAbsent(dirs, br[1])) return false; }
  else if (/^ref:/.test(head)) return false;
  else if (gi.branch !== null || gi.head !== head) return false;
  return !!gi.gitCommonReal && realOf(dirs.commonDir) === gi.gitCommonReal;
}
function nsKeyFor(repo) {
  const phys = realOf(repo);
  { const pin9 = NS_PIN.get(phys); if (pin9) return pin9; } // [4-가-1] 고정 중이면 그 값(새 조회 없음)
  const chain = dotgitChainSigOf(phys);
  let m = NSKEY_MEMO.get(phys);
  if (!m || chain === null || m.chain !== chain) { m = { chain, dirs: /[df]/.test(String(chain)) ? gitDirsOf(repo) : null, sig: null, nsKey: null }; NSKEY_MEMO.set(phys, m); } // '.git' 있음/없음이 바뀜=git 위치를 다시 물음
  const headSig = () => (m.dirs ? headSigOf(m.dirs) : "nogit");
  let sig = chain === null ? null : chain + "|" + headSig();
  if (m.dirs && /\|null$/.test(String(sig))) { m.dirs = gitDirsOf(repo); sig = chain + "|" + headSig(); } // git 폴더가 옮겨지거나 사라짐 — 다시 물음
  if (sig !== null && !/\|null$/.test(sig) && sig === m.sig && m.nsKey) return m.nsKey;
  const id = canonicalIdentityFor(repo);
  const sig2 = chain === null ? null : chain + "|" + headSig();
  // 결과가 실제 상태와 맞을 때만 기억(검증 1판 blocker f-2859bf61: git 판독이 잠깐 실패해 나온 'git 아님' 이름을 정상 이름처럼 기억했다)
  //  · 위쪽에 '.git' 이 없음 → git 아님이어야 함 · 있음 → git 위치를 찾았고, 커밋이 있는 브랜치면 git 정보가 있고 이름 재료가 파일과 맞아야
  //    (identityMatchesFiles — 검증 2판 f-562cc877) · 커밋 전이면 git 정보가 없어야 함
  const hasDotgit = /[df]/.test(String(chain));
  const born = m.dirs ? headBornOf(m.dirs) : null;
  const consistent = !hasDotgit ? (!m.dirs && id.git === null) : (!!m.dirs && born !== null && (born ? identityMatchesFiles(m.dirs, id.git) : id.git === null));
  if (sig !== null && !/\|null$/.test(sig) && sig2 === sig && consistent) { m.sig = sig; m.nsKey = id.nsKey; }
  else { NSKEY_MEMO.delete(phys); } // 계산 사이 바뀜·판독 실패·어긋남=기억 안 함(다음 호출이 처음부터)
  if (NSKEY_MEMO.size > 200) NSKEY_MEMO.delete(NSKEY_MEMO.keys().next().value);
  return id.nsKey;
}

// 고정된 저장소 키가 지금도 맞나 — 정본 잠금 안에서 기억·고정 없이 새로 계산해 대조("ok" | "uncertain" | "moved"). 고정 뒤 잠금 전에 갈래가 바뀌면
// 이전 갈래의 수정 기록을 지금 작업 트리 상태로 옮기거나 마저 적용하지 않게(구현 검증 4회차) — 취소·복구는 '다음에 다시'로 돌려준다.
function nsPinCheck(repo) {
  const pin = NS_PIN.get(realOf(repo));
  if (!pin) return "ok";
  let id;
  try { id = canonicalIdentityFor(repo); } catch (e) { if (e && e.code === "GIT_UNCERTAIN") return "uncertain"; throw e; }
  return id.nsKey === pin ? "ok" : "moved";
}
function withNsPinned(repo, fn) {
  const phys = realOf(repo);
  const ns = nsKeyFor(repo); // 조회 불가면 여기서 멈춤(GitUncertainError — 선점 전 · 내보내기 감싸기가 결과로)
  const prev = NS_PIN.get(phys);
  NS_PIN.set(phys, ns);
  try { return fn(); } finally { if (prev === undefined) NS_PIN.delete(phys); else NS_PIN.set(phys, prev); }
}

// ── 서랍(§B) ─────────────────────────────────────────────────────────────────
function pipeRootFor(repo) { return path.join(BRIDGE_DIR, "map-pipeline", nsKeyFor(repo)); }
function pipeDirFor(repo, mapId) { return path.join(pipeRootFor(repo), mapId); }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function dirsFor(repo, mapId) {
  if (!UUID_RE.test(String(mapId))) throw new Error("mapId가 UUID가 아님(경로 이탈 차단 — 14차 #6): " + String(mapId).slice(0, 40));
  const base = pipeDirFor(repo, mapId);
  return { base, pending: path.join(base, "pending"), wal: path.join(base, "wal"), walComplete: path.join(base, "wal-complete"), walAborted: path.join(base, "wal-aborted"), markers: path.join(base, "markers"), snapshots: path.join(base, "snapshots") };
}
function ensureDirs(repo, mapId) { const d = dirsFor(repo, mapId); for (const k of Object.keys(d)) fs.mkdirSync(d[k], { recursive: true }); return d; }
function listJson(dir) { try { return fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch (e) { if (e && e.code === "ENOENT") return []; throw e; } } // unreadable=예외 전파(fail-closed — 12차 #7)

// 활성 WAL(writer barrier 재료 — §C: topology 부재·손상이라도 nsKey 전체 스캔 가능. 판독 실패=fail-closed).
function activePipelineWalFor(repo) {
  const root = pipeRootFor(repo);
  let mapIds;
  try { mapIds = fs.readdirSync(root); } catch (e) { return e && e.code === "ENOENT" ? { st: "none" } : (e && FS_SHAPE_ANSWER.has(e.code)) ? { st: "unreadable" } : { st: "uncertain" }; } // [4-가-1] 지금 못 읽음=uncertain(손상 아님)
  const found = [];
  for (const m of mapIds) {
    const walDir = path.join(root, m, "wal");
    let items;
    try { items = fs.readdirSync(walDir).filter((f) => f.endsWith(".json")); } catch (e) { if (e && e.code === "ENOENT") continue; return (e && FS_SHAPE_ANSWER.has(e.code)) ? { st: "unreadable" } : { st: "uncertain" }; }
    for (const f of items) found.push({ mapId: m, decisionId: f.replace(/\.json$/, ""), file: path.join(walDir, f) });
  }
  return found.length ? { st: "active", items: found } : { st: "none" };
}

// ── nsLock(§B — 짧은 원자 전이 전용: wx+토큰. P1 funlock 패턴 승계·비중첩) ─────────
function withNsLock(repo, mapId, fn) {
  const d = ensureDirs(repo, mapId);
  const lockFile = path.join(d.base, ".nslock");
  const tok = crypto.randomBytes(8).toString("hex");
  try { fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token: tok }), { flag: "wx" }); } catch {
    // 자동 회수 없음(14차 #4 — 3자 경합의 상호배제 파괴 창을 P1 수준 fencing 없이 열지 않는다).
    // 죽은 잔재는 pipeline-gc(withMapLock 하)가 정리 — 여기서는 거부+경로 안내만(fail-closed).
    return { ok: false, error: "nsLock 점유/잔재(" + lockFile + ") — 잔재면 gc로 정리" };
  }
  const rb = readJson3(lockFile);
  if (!(rb.st === "ok" && rb.data.token === tok)) return { ok: false, error: "nsLock read-back 실패" };
  try { return { ok: true, result: fn() }; }
  finally { try { const h = readJson3(lockFile); if (h.st === "ok" && h.data.token === tok) fs.unlinkSync(lockFile); } catch { /* 무해 */ } }
}

// ── 파일 판독기(§E fail-closed) ──────────────────────────────────────────────────
// P4 증분 3(reader 검증 blocker②): '디렉터리 raw 캡처'와 '파싱·검증'을 분리 — 공용 reader가 map lock 안에서는
// 바이트 캡처만 하고 파싱·검증·해시는 잠금 밖에서 하도록. 기존 For 함수는 캡처+FromCapture 조합(단일 정본 —
// 3카피 금지·오류 메시지 동일).
function captureDirRaw(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { return { st: e && e.code === "ENOENT" ? "absent" : "error" }; }
  // [PERF §2 P1] 같은 파일은 한 번만 읽기(CL.readUtf8Memo — 열쇠가 같으면 내용이 같음). 돌려주는 모양은 종전 그대로 + 열쇠(key — 파생 기억용 · null=기억 안 함)
  return { st: "ok", files: names.map((name) => { const m = CL.readUtf8Memo(path.join(dir, name)); return m.st === "ok" ? { name, st: "ok", raw: m.raw, key: m.key } : { name, st: "unreadable" }; }) };
}
// [PERF §2 P1] 결정 파일 형식 검사 기억 — 이름+열쇠가 같으면 내용이 같으므로 validateDecisionAny 를 다시 하지 않는다(해석은 매번 새로).
const DECISION_VERDICT_MEMO = new Map(); // 이름 → { key, errs }
function decisionIndexFromCapture(cap, mapId) {
  if (cap.st === "absent") return { st: "none" };
  if (cap.st !== "ok") return { st: "error", transient: true, error: "decisions/ 판독 실패" }; // [4-가-1] 서랍 지금 못 읽음=일시(손상과 나눔)
  const files = cap.files.filter((f) => f.name.endsWith(".json") && !f.name.includes(path.sep) && !f.name.startsWith("legacy"));
  if (!files.length) return { st: "none" };
  const projections = [];
  for (const f of files) {
    let d = null;
    if (f.st !== "ok") return { st: "error", transient: true, error: "decision 파일 판독 불가(" + f.name + ")" }; // [4-가-1] 지금 못 읽음=일시(손상 아님)
    try { d = JSON.parse(f.raw); } catch { d = null; }
    if (d === null) return { st: "error", error: "decision 파일 손상(" + f.name + ")" }; // 조용한 skip 금지(§C-3)
    const vk = f.key ? f.name + "|" + f.key : null;
    const vh = vk ? DECISION_VERDICT_MEMO.get(f.name) : null;
    const errs = vh && vh.key === vk ? vh.errs : PM.validateDecisionAny(d); // P4 dual reader — v2/v3 판독(신규 기록은 v3만)
    if (vk && !(vh && vh.key === vk)) { DECISION_VERDICT_MEMO.set(f.name, { key: vk, errs }); if (DECISION_VERDICT_MEMO.size > 50000) DECISION_VERDICT_MEMO.delete(DECISION_VERDICT_MEMO.keys().next().value); }
    if (errs.length) return { st: "error", error: "decision 스키마 위반(" + f.name + "): " + errs[0] };
    if (f.name !== d.decisionId + ".json") return { st: "error", error: "파일명≠decisionId(" + f.name + ")" };
    if (d.mapId !== mapId) continue; // 타 세대 — 색인 불참(파일명·스키마는 유효)
    if (PM.isPolicyOpV2(d.patch.operation)) continue; // 정책 op — 색인 제외(파일은 존재)
    projections.push(PM.adpOf(d));
  }
  return projections.length ? { st: "ok", projections } : { st: "none" };
}
function decisionIndexFor(repo, mapId) {
  return decisionIndexFromCapture(captureDirRaw(path.join(repo, "project-map", "decisions")), mapId);
}
function policyStateFromCapture(cap, mapId) {
  if (cap.st === "absent") return { st: "ok", policies: [], revocations: [], frontier: [], pfh: PM.policyFrontierHashOf([], []) }; // 부재도 frontier·pfh 완전체(빈 frontier 명시 주입 계약)
  if (cap.st !== "ok") return { st: "error", transient: true, error: "policies/ 판독 실패" }; // [4-가-1] 서랍 지금 못 읽음=일시
  const policies = [], revocations = [];
  for (const fc of cap.files) {
    const f = fc.name;
    let r = null;
    if (fc.st !== "ok") return { st: "error", transient: true, error: "정책 파일 판독 불가(" + f + ")" }; // [4-가-1] 지금 못 읽음=일시(손상 아님)
    try { r = { data: JSON.parse(fc.raw), raw: fc.raw }; } catch { r = null; }
    if (r === null) return { st: "error", error: "정책 파일 손상(" + f + ")" };
    if (f.endsWith(".revoke.json")) {
      const errs = PM.validatePolicyRevocation(r.data);
      if (errs.length) return { st: "error", error: "revocation 위반(" + f + "): " + errs[0] };
      if (f !== r.data.revocationId + ".revoke.json") return { st: "error", error: "파일명≠revocationId(" + f + ")" };
      revocations.push({ rec: r.data, fp: sha1(r.raw) });
    } else if (f.endsWith(".json")) {
      const errs = PM.validateIntentPolicy(r.data);
      if (errs.length) return { st: "error", error: "정책 위반(" + f + "): " + errs[0] };
      if (f !== r.data.policyId + ".json") return { st: "error", error: "파일명≠policyId(" + f + ")" };
      if (r.data.mapId === mapId) policies.push({ rec: r.data, fp: sha1(r.raw) });
    }
  }
  const frontier = PM.effectivePolicyFrontier(policies.map((x) => x.rec), revocations.map((x) => x.rec));
  const pfh = PM.policyFrontierHashOf(policies.map((x) => x.rec), revocations.map((x) => x.rec));
  return { st: "ok", policies, revocations, frontier, pfh };
}
function policyStateFor(repo, mapId) {
  return policyStateFromCapture(captureDirRaw(path.join(repo, "project-map", "policies")), mapId);
}
// authority 문맥(§E): decision 색인은 디스크, mapHash는 호출자의 동일 스냅샷 — 혼합 금지.
function authorityOf(mapHash, idx) {
  const dih = idx.st === "ok" ? PM.decisionIndexHashOf(idx.projections.map(PM.adpHashOf)) : PM.decisionIndexHashOf([]);
  return { dih, ah: PM.authorityHashOf(mapHash, dih) };
}

// ── read-set 재계산기(§D — 제안·대조 공용: 대조=재생성 비교가 결정론) ─────────────────
const entityHashOf = (ent) => sha1(PM.canonicalJsonOf(ent));
// P9 정책 위임의 의미 경계. policyId/fp만 맞는다고 다른 종류의 제안을 대신 승인할 수는 없다.
// scopeTarget은 사용자가 확정한 entity/subgraph 집합이다. 명시 대상·생성물·payload의 직접 변경 참조와,
// topology가 주어지면 순수 적용 미리보기의 실제 changedIds까지 합친다. 비-project 정책은 그 전부가 승인
// 범위 안일 때만 쓸 수 있다.
function policyInvolvedIdsForPatch(patch, topo) {
  const pl = patch && patch.payload || {};
  const ids = new Set(PM.targetIdsOfPatch(patch));
  const newNodes = Array.isArray(pl.newNodes) ? pl.newNodes : [];
  const newEdges = Array.isArray(pl.newEdges) ? pl.newEdges : [];
  for (const ent of [pl.node, pl.edge, ...newNodes, ...newEdges]) {
    if (ent && typeof ent.id === "string") ids.add(ent.id);
  }
  if (patch.operation === "merge_node") {
    for (const absorbed of Array.isArray(pl.absorbed) ? pl.absorbed : []) {
      for (const key of ["rerouteEdgesTo", "anchorsTo", "evidenceTo"]) {
        if (absorbed && typeof absorbed[key] === "string") ids.add(absorbed[key]);
      }
    }
  }
  if (patch.operation === "split_node") {
    for (const reroute of Array.isArray(pl.edgeReroute) ? pl.edgeReroute : []) {
      if (reroute && typeof reroute.edgeId === "string") ids.add(reroute.edgeId);
    }
  }
  if (topo) {
    try {
      const effect = PM.applyOperationV2(topo, patch);
      if (!effect || effect.errors.length || !effect.topo) return { ok: false, reason: "effect-unavailable", ids };
      for (const id of effect.changedIds || []) if (typeof id === "string") ids.add(id);
    } catch {
      return { ok: false, reason: "effect-unavailable", ids };
    }
  }
  return { ok: true, ids };
}
function policyAppliesToPatch(policy, patch, disposition, topo) {
  if (!policy || !patch || PM.isPolicyOpV2(patch.operation)) return { ok: false, reason: "policy-or-patch" };
  const pe = policy.predicateExpr || {};
  const cm = policy.chosenMeaning;
  if (pe.version !== 1 || pe.kind !== "op-class" || typeof pe.opClass !== "string"
    || Object.keys(pe).sort().join(",") !== "kind,opClass,version") return { ok: false, reason: "predicate-unsupported" };
  if (!cm || typeof cm !== "object" || Array.isArray(cm) || cm.version !== 1 || cm.disposition !== disposition || cm.opClass !== pe.opClass)
    return { ok: false, reason: "meaning-mismatch" };
  const op = String(patch.operation || "");
  if (!(op === pe.opClass || op.startsWith(pe.opClass + "_"))) return { ok: false, reason: "op-class" };
  const involvement = policyInvolvedIdsForPatch(patch, topo);
  if (!involvement.ok) return { ok: false, reason: involvement.reason };
  const involved = involvement.ids;
  if ((policy.exclusions || []).some((id) => involved.has(id))) return { ok: false, reason: "excluded" };
  if (policy.scope !== "project") {
    const allowed = new Set(policy.scopeTarget || []);
    if ([...involved].some((id) => !allowed.has(id))) return { ok: false, reason: "scope" };
  }
  return { ok: true };
}
function buildReadSetFor(topo, patch, ctx) {
  // ctx: { idx: DecisionIndexState, pol: policyState, fileHashOf(ref)→hash|null, fileHash3Of?(ref)→{st,hash} }
  // [4-가-1] fileHash3Of 가 있으면(판정 경로) '못 읽음'을 '없음'과 나눠 따로 모은다 — 잠깐 못 읽은 근거를 '바뀜'으로 판정하지 않게(만든 묶음 값은 지금과 같음)
  const rs = {};
  const uncertain9 = [];
  const hashOfRef9 = (ref) => {
    if (typeof ctx.fileHash3Of !== "function") return ctx.fileHashOf(ref);
    const r = ctx.fileHash3Of(ref);
    if (r && r.st === "ok") return r.hash;
    if (!r || r.st !== "absent") uncertain9.push(ref);
    return null;
  };
  const op = patch.operation;
  const rules = PM.READSET_RULES[op];
  const pl = patch.payload || {};
  const find = (id) => (topo.nodes || []).find((x) => x.id === id) || (topo.edges || []).find((x) => x.id === id) || null;
  // T 대상(12차 #1): 생성 op는 '읽는' 기존 entity가 T — add_edge=from/to(§D 표 명문).
  const readTargetIds = (() => {
    if (op === "add_edge") { const e = pl.edge || {}; return [e.from, e.to].filter((id) => find(id)); }
    return PM.targetIdsOfPatch(patch).filter((id) => find(id));
  })();
  if (rules.T === "required") rs.targets = [...new Set(readTargetIds)].sort().map((id) => ({ id, contentHash: entityHashOf(find(id)) }));
  if (rules.E !== "forbidden") {
    const refs = new Set();
    for (const e of patch.evidence || []) refs.add(e.ref);
    for (const t of (patch.readSet && patch.readSet.files) || []) refs.add(t.ref);
    if (op === "add_anchor" && pl.anchor && pl.anchor.path) refs.add(pl.anchor.path); // anchor 파일 자체(12차 #1)
    if (op === "widen" && pl.additions && Array.isArray(pl.additions.anchors)) for (const a of pl.additions.anchors) if (a && a.path) refs.add(a.path);
    // P4(설계 v8 ⑤): 대상·생성·분할·병합 결과 node의 '모든' anchor를 read-set에 포함 — anchor 기준선 지문의
    // 유일 출처(CAS가 검증한 지문만 기준선이 될 수 있게 set_state/rewrite_label/merge/add 계열까지 확장).
    const addNodeAnchors = (nd) => { for (const a of (nd && nd.anchors) || []) if (a && a.path) refs.add(a.path); };
    for (const id of readTargetIds) addNodeAnchors(find(id));
    if (op === "add_node") addNodeAnchors(pl.node);
    if (op === "split_node") for (const nn of pl.newNodes || []) addNodeAnchors(nn);
    if (op === "merge_node") { addNodeAnchors(find(pl.survivorId)); for (const ab of pl.absorbed || []) { if (ab && ab.anchorsTo) addNodeAnchors(find(ab.anchorsTo)); if (ab && ab.evidenceTo) addNodeAnchors(find(ab.evidenceTo)); } } // 1차 blocker③: 외부 destination node의 기존 anchor 포함
    rs.files = [...refs].sort().map((ref) => ({ ref, contentHash: hashOfRef9(ref) || sha1("__missing__" + ref) }));
    if (!rs.files.length) delete rs.files;
  }
  if (rules.A === "required") {
    const keys = [];
    const adjOf = (nodeId) => sha1(JSON.stringify((topo.edges || []).filter((e) => e.from === nodeId || e.to === nodeId).map((e) => e.id).sort()));
    if (op === "add_edge") { const e = pl.edge || {}; keys.push({ key: "adj:" + e.from, hash: adjOf(e.from) }, { key: "adj:" + e.to, hash: adjOf(e.to) }); }
    else if (op === "change_relation") { const tr = find(patch.targetId); if (tr) keys.push({ key: "endpoints:" + patch.targetId, hash: sha1(JSON.stringify([entityHashOf(find(tr.from) || {}), entityHashOf(find(tr.to) || {})])) }); }
    else if (op === "split_node" || op === "tombstone_candidate") keys.push({ key: "adj:" + patch.targetId, hash: adjOf(patch.targetId) });
    else if (op === "split_edge") { const tr = find(patch.targetId); if (tr) keys.push({ key: "endpoints:" + patch.targetId, hash: sha1(JSON.stringify([tr.from, tr.to])) }); }
    else if (op === "merge_node") for (const id of patch.targetIds || []) keys.push({ key: "adj:" + id, hash: adjOf(id) });
    else if (op === "merge_edge") { for (const id of patch.targetIds || []) { const tr = find(id); if (tr) keys.push({ key: "parallel:" + id, hash: sha1(JSON.stringify((topo.edges || []).filter((e) => (e.from === tr.from && e.to === tr.to)).map((e) => e.id).sort())) }); } }
    else if (op === "supersede") { const succ = find(pl.successorId); keys.push({ key: "successor:" + pl.successorId, hash: succ ? entityHashOf(succ) : sha1("__absent__") }, { key: "adj:" + patch.targetId, hash: adjOf(patch.targetId) }); }
    if (keys.length) rs.adjacency = keys.sort((a, b) => (a.key < b.key ? -1 : 1));
  }
  if (rules.N === "required") {
    const negs = [];
    const absent = (key) => ({ kind: "absent", key, fingerprint: sha1("absent:" + key + ":" + String(!find(key.split(":").pop()))) });
    const dirInvOf = (rel) => { try { const dir = path.isAbsolute(rel) ? rel : path.join(ctx.repoRoot || "", rel); return sha1(JSON.stringify(fs.readdirSync(dir).sort())); } catch (e) { if (typeof ctx.fileHash3Of === "function" && !(e && FS_SHAPE_ANSWER.has(e.code))) uncertain9.push("dir:" + rel); return sha1("__nodir__" + rel); } };
    if (op === "add_node") {
      negs.push(absent("node:" + ((pl.node || {}).id || "")));
      for (const an of ((pl.node || {}).anchors || [])) negs.push({ kind: "dir-inventory", key: "dir:" + path.dirname(an.path), fingerprint: dirInvOf(path.dirname(an.path)) }); // §D: anchors 디렉터리 인벤토리
    }
    else if (op === "add_edge") { const e = pl.edge || {}; negs.push({ kind: "absent", key: "edge-sig:" + e.from + ">" + e.to + ":" + e.relation, fingerprint: sha1(JSON.stringify((topo.edges || []).some((x) => x.from === e.from && x.to === e.to && x.relation === e.relation))) }); }
    else if (op === "split_node") for (const n of pl.newNodes || []) negs.push(absent("node:" + n.id));
    else if (op === "split_edge") for (const e of pl.newEdges || []) negs.push(absent("edge:" + e.id));
    else if (op === "change_relation") { const tr = find(patch.targetId) || {}; negs.push({ kind: "absent", key: "edge-sig:" + tr.from + ">" + tr.to + ":" + pl.to, fingerprint: sha1(JSON.stringify((topo.edges || []).some((x) => x.id !== patch.targetId && x.from === tr.from && x.to === tr.to && x.relation === pl.to))) }); }
    else if (op === "tombstone_candidate" || op === "widen" || op === "narrow") {
      negs.push({ kind: "range", key: "entity:" + patch.targetId, fingerprint: entityHashOf(find(patch.targetId) || {}) });
      if (op === "widen" && pl.additions && Array.isArray(pl.additions.anchors)) for (const an of pl.additions.anchors) negs.push({ kind: "dir-inventory", key: "dir:" + path.dirname(an.path), fingerprint: dirInvOf(path.dirname(an.path)) });
    }
    else if (op === "supersede") { const tr = find(patch.targetId) || {}; negs.push({ kind: "absent", key: "supersede-rel:" + patch.targetId + ">" + pl.successorId, fingerprint: sha1(JSON.stringify((topo.edges || []).some((x) => x.relation === "supersedes" && x.from === pl.successorId && x.to === patch.targetId))) }); void tr; }
    else if (op === "create_intent_policy") negs.push({ kind: "absent", key: "policy:" + ((pl.policy || {}).policyId || ""), fingerprint: sha1(JSON.stringify(((ctx.pol || {}).policies || []).some((x) => x.rec.policyId === (pl.policy || {}).policyId))) });
    // canonical 정렬은 검증기(validateReadSetShape)와 동일한 kind\0key 복합키 — key 단독 정렬은 kind가 섞이는
    // op(add_node의 absent+dir-inventory 등)에서 'N 형식 위반'을 유발하던 잠복 결함(P4 증분 1 테스트가 노출).
    const negKeyOf = (x) => x.kind + "\u0000" + x.key;
    // canonical 중복 제거(2차 [보완]②): 같은 디렉터리에 anchor가 여러 개인 add_node/widen은 동일 dir-inventory
    // 항목을 중복 생성했고 검증기는 중복 key를 거부한다 — 유효 patch가 자기 read-set 때문에 거부되던 결함.
    const negSeen = new Set();
    const negUniq = negs.filter((x) => { const k = negKeyOf(x); if (negSeen.has(k)) return false; negSeen.add(k); return true; });
    if (negUniq.length) rs.negative = negUniq.sort((a, b) => (negKeyOf(a) < negKeyOf(b) ? -1 : 1));
  }
  if (rules.X === "required") {
    const involved = new Set([...PM.targetIdsOfPatch(patch)]);
    if (op === "supersede") involved.add(pl.successorId);
    if (op === "add_edge") { const e = pl.edge || {}; involved.add(e.from); involved.add(e.to); }
    if (op === "change_relation") { const tr = find(patch.targetId); if (tr) { involved.add(tr.from); involved.add(tr.to); } } // endpoints(12차 #1)
    const projs = ctx.idx.st === "ok" ? ctx.idx.projections : [];
    rs.decisionIndex = [...involved].sort().map((id) => ({ id, indexFp: sha1(JSON.stringify(projs.filter((p2) => p2.targetIds.includes(id)).map(PM.adpHashOf).sort())) }));
  }
  // P 조건부(◐ — 12차 #1): ②b 승격 판정과 동형(대상·생성물 잠금 or scope·opClass 일치 정책 존재)이면 생성.
  const pNeeded = (() => {
    if (rules.P !== "conditional") return false;
    const created = [pl.node, pl.edge, ...(pl.newNodes || []), ...(pl.newEdges || [])].filter(Boolean);
    const lockRef = [...readTargetIds.map(find), ...created].some((e) => e && (e.decisionLocks || []).some((l) => l.kind === "policy-ref"));
    if (lockRef) return true;
    const involved0 = new Set([...PM.targetIdsOfPatch(patch), ...created.map((e) => e.id)]);
    return (ctx.pol.frontier || []).some((pol2) => {
      if ((pol2.exclusions || []).some((x) => involved0.has(x))) return false;
      if (pol2.scope !== "project" && !(pol2.scopeTarget || []).some((id) => involved0.has(id))) return false;
      const pe = pol2.predicateExpr || {};
      return pe.version === 1 && pe.kind === "op-class" && typeof pe.opClass === "string" && (pe.opClass === op || op.startsWith(pe.opClass + "_"));
    });
  })();
  if (rules.P === "required" || pNeeded || (patch.readSet && patch.readSet.policies)) {
    const pol = ctx.pol;
    const refs = [];
    const wanted = new Set([...(patch.targetPolicyIds || []), ...(patch.targetPolicyId ? [patch.targetPolicyId] : [])]);
    if (pNeeded) { // 적용 판정된 정책의 policyFp도 결속(§D refs 계약 — 13차 #7)
      const involved0 = new Set([...PM.targetIdsOfPatch(patch), ...[pl.node, pl.edge, ...(pl.newNodes || []), ...(pl.newEdges || [])].filter(Boolean).map((e) => e.id)]);
      for (const pol2 of ctx.pol.frontier || []) {
        if ((pol2.exclusions || []).some((x) => involved0.has(x))) continue;
        if (pol2.scope !== "project" && !(pol2.scopeTarget || []).some((id) => involved0.has(id))) continue;
        const pe = pol2.predicateExpr || {};
        if (pe.version === 1 && pe.kind === "op-class" && typeof pe.opClass === "string" && (pe.opClass === op || op.startsWith(pe.opClass + "_"))) wanted.add(pol2.policyId);
      }
    }
    for (const x of (pol.policies || [])) if (wanted.has(x.rec.policyId) || (patch.readSet && (patch.readSet.policies || { refs: [] }).refs.some((r) => r.policyId === x.rec.policyId))) refs.push({ policyId: x.rec.policyId, policyFp: x.fp });
    rs.policies = { refs: refs.sort((a, b) => (a.policyId < b.policyId ? -1 : 1)), frontierHash: pol.pfh };
    if (wanted.size) rs.policies.revocationAbsent = [...wanted].sort().filter((id) => !(pol.revocations || []).some((r) => r.rec.targetPolicyId === id));
    if (rs.policies.revocationAbsent && !rs.policies.revocationAbsent.length) delete rs.policies.revocationAbsent;
  }
  if (uncertain9.length) Object.defineProperty(rs, "uncertainRefs", { value: uncertain9.slice(), enumerable: false }); // 비교·직렬화에 안 들어감
  return rs;
}
// read-set 대조(§D CAS 재검사): 제안의 readSet과 현재 재계산의 카테고리별 canonical 비교.
function readSetIntact(topo, patch, ctx) {
  const now = buildReadSetFor(topo, patch, ctx);
  const cats = ["targets", "files", "adjacency", "negative", "decisionIndex", "policies"];
  const bad = [];
  for (const c of cats) {
    const want = patch.readSet[c];
    if (want === undefined) continue;
    if (PM.canonicalJsonOf(want) !== PM.canonicalJsonOf(now[c] === undefined ? null : now[c])) bad.push(c);
  }
  const unc = Array.isArray(now.uncertainRefs) ? now.uncertainRefs : [];
  return { intact: bad.length === 0 && unc.length === 0, broken: bad, ...(unc.length ? { uncertain: unc } : {}) }; // [4-가-1] 못 읽은 근거=조회 불가(파손 아님)
}

// ── CAS 판정(§D — 2단: hard boundary → 재검사 신호 → read-set) ─────────────────────
function casCheck(repo, patch, topo, ctx, pendingOrigin) {
  // [4-가-1] git·기원·근거 판독을 답을 못 받으면 'uncertain'(조회 불가) — 호출자는 되돌릴 수 없는 거부·만료 대신 다음에 다시
  const gx = ctx.gitEx || (ctx.git ? { st: "ok", info: ctx.git } : { st: "none" });
  if (gx.st === "uncertain") return { disposition: "uncertain", reason: "git 조회 불가" };
  const ox = localOriginForEx(repo, gx);
  if (ox.st !== "ok") return { disposition: "uncertain", reason: "작업 폴더 기원 조회 불가" };
  const origin = ox.origin;
  if (PM.canonicalJsonOf(origin) !== PM.canonicalJsonOf(pendingOrigin)) return { disposition: "hard-reject", reason: "ExecutionOrigin 불일치(worktree/root 이동)" };
  const gi = gx.st === "ok" ? gx.info : null;
  const b = patch.basis;
  if (b.kind === "git") {
    if (!gi) return { disposition: "hard-reject", reason: "git basis인데 현재 비-git" };
    if (b.ref.type === "branch" && gi.branch !== b.ref.name) return { disposition: "hard-reject", reason: "branch 이탈" };
    if (b.ref.type === "detached" && (gi.branch !== null || gi.head !== b.ref.head)) return { disposition: "hard-reject", reason: "detached identity 이탈" };
    if (gi.head !== b.baseHead) {
      const anc = gi.isAncestor(b.baseHead);
      if (anc === null) return { disposition: "uncertain", reason: "git 조상 조회 불가" };
      if (!anc) return { disposition: "hard-reject", reason: "non-ancestor(reset/rebase — 전진만 재기반)" };
    }
  } else if (gi) return { disposition: "hard-reject", reason: "historyless basis인데 현재 git" };
  // 재검사 신호(불일치=read-set 재검사 진입): head 전진 / 3해시
  const mapHash = PM.mapHashOf(topo);
  const { ah } = authorityOf(mapHash, ctx.idx);
  const dch = PM.decisionContextHashOf(ah, ctx.pol.pfh);
  const invNow = PM.opHashOf(topo.inventory);
  const drift = (b.kind === "git" && gi.head !== b.baseHead)
    || (b.kind === "historyless" && (mapHash !== b.basisFp || invNow !== b.inventoryFp)) // inventoryFp도 신호(12차 #2)
    || patch.baseMapHash !== mapHash || patch.baseAuthorityHash !== ah || patch.baseDecisionContextHash !== dch;
  // read-set은 drift 무관 '항상' 대조(12차 #2 — evidence/anchor 파일만 바뀌는 E 파손은 해시 신호에 안 잡힘)
  const rsChk = readSetIntact(topo, patch, ctx);
  if (rsChk.uncertain) return { disposition: "uncertain", reason: "근거 판독 불가(" + rsChk.uncertain.slice(0, 3).join(",") + ")" }; // [4-가-1] 못 읽음≠바뀜
  if (!rsChk.intact) return { disposition: "stale-expired", broken: rsChk.broken }; // 파손=자동 정리(1-10 ①)
  if (!drift) return { disposition: "proceed", current: { mapHash, ah, dch } };
  return { disposition: "rebase", current: { mapHash, ah, dch } }; // read-set 보존=재기반(base 갱신 후 진행)
}

// 이 제안을 지금 적용하면 기준이 그대로 맞는가 — 적용(applyPatch)과 같은 casCheck 를 쓰기 없이 미리 본다. 판정 담당에게 묻기 전에 써서, 답을 받고 나서야
// '기준이 다름'으로 버리는 일을 막는다(커밋 하나 · 근거 파일 수정 하나로도 기준이 달라진다). pr=제안 기록.
// 반환: "same" | "moved"(새 기준으로 다시 제안해 물어야 함) | "uncertain"(지금 못 읽음 — 다음에 다시).
function pendingStanding(repo, mapId, pr) {
  const rt = MR.readTopoExFor(repo), idx = decisionIndexFor(repo, mapId), pol = policyStateFor(repo, mapId);
  if (rt.st !== "ok" || idx.st === "error" || pol.st !== "ok") return "uncertain";
  const gx = gitInfoEx(repo), at = (ref) => path.isAbsolute(ref) ? ref : path.join(repo, ref);
  const d = casCheck(repo, pr.patch, rt.topo, { idx, pol, gitEx: gx, git: gx.st === "ok" ? gx.info : null, repoRoot: repo, fileHashOf: (ref) => fileSha(at(ref)), fileHash3Of: (ref) => evidenceSha3(at(ref)) }, pr.localOrigin).disposition;
  return d === "proceed" ? "same" : d === "uncertain" ? "uncertain" : "moved";
}

// ── proposal lifecycle(1-21 ③) ────────────────────────────────────────────────
function pendingFileFor(repo, mapId, patchId) { return path.join(dirsFor(repo, mapId).pending, patchId + ".json"); }
function proposePatch(repo, patch) {
  const errs = PM.validatePatchV2(patch);
  if (errs.length) return { ok: false, stage: "schema", errors: errs };
  // [4-가-1] 기원을 잠금 전에 정한다 — git 조회 불가면 틀린 기원을 기록하지 않고 '조회 불가'로 돌려줌(호출자는 다음에 다시)
  const ox7 = localOriginForEx(repo);
  if (ox7.st !== "ok") return { ok: false, stage: "uncertain", reasonCode: "probe-uncertain", errors: ["git 조회 불가 — 작업 폴더 기원(다음에 다시)"] };
  ensureDirs(repo, patch.mapId);
  const w7 = withNsLock(repo, patch.mapId, () => { // 원자 멱등(14차 #7 — 동시 propose의 덮어쓰기 차단)
    const f = pendingFileFor(repo, patch.mapId, patch.patchId);
    if (fs.existsSync(f)) {
      const cur = readJson3(f);
      if (cur.st === "ok" && cur.data.patch && PM.opHashOf(cur.data.patch) === PM.opHashOf(patch)) return { ok: true, idempotent: true };
      return { ok: false, stage: "conflict", errors: ["같은 patchId의 다른 내용 — 멱등 위장 금지"] };
    }
    const rec = { schema: "map-pending-v2", lifecycle: "proposed", patch, localOrigin: ox7.origin, proposedAt: new Date().toISOString() };
    return CL.atomicWrite(f, JSON.stringify(rec, null, 1)) ? { ok: true } : { ok: false, stage: "write", errors: ["pending 기록 실패"] };
  });
  return w7.ok ? w7.result : { ok: false, stage: "lock", errors: [w7.error] };
}
// 기본 분류(§3 표 — 출발점. P2 실경로: auto만 apply 도달)
// [HARNESS-STRUCTURE-2026-09-11 §B2 (5)] 이 표가 지도 patch 분류의 '실제' 정책이다(src/project-map.ts policyTier는 v1 동결 계층·미호출).
// 의도: 소멸·대체 '확정'은 사람/검증자(tombstone_candidate=needs-investigation→사람 결정→파생 set_state, supersede=verifier-resolved),
// 상태 변경(set_state)은 auto이되 강등(active→deprecated 등)은 map-enrich 실행기의 isDemotion→needVerifier 관문이 provider 충돌만 회부한다.
const DEFAULT_CLASSIFICATION = {
  add_node: "auto", add_edge: "auto", set_state: "auto", add_anchor: "auto", add_evidence: "auto", add_condition: "auto",
  change_relation: "verifier-resolved", split_node: "verifier-resolved", split_edge: "verifier-resolved",
  merge_node: "verifier-resolved", merge_edge: "verifier-resolved", widen: "verifier-resolved", narrow: "verifier-resolved",
  supersede: "verifier-resolved", tombstone_candidate: "needs-investigation",
  change_steward: "verifier-resolved", change_authority: "verifier-resolved", rewrite_label: "verifier-resolved", // P9 ⓒ 확정(2026-07-24): 비정책 의미 제안=검증 담당 판정(카드 폐지 — 정책 op만 사용자 선택)
  create_intent_policy: "intent-choice", supersede_intent_policy: "intent-choice", revoke_intent_policy: "intent-choice",
};
function classifyPatch(repo, mapId, patchId) {
  const f = pendingFileFor(repo, mapId, patchId);
  const pr = readJson3(f);
  if (pr.st !== "ok") return { ok: false, error: "pending 판독 실패(" + pr.st + ")" };
  const patch = pr.data.patch;
  const rt = MR.readTopoExFor(repo);
  if (rt.st !== "ok") return { ok: false, error: "topology 판독 실패(" + rt.st + ")" };
  const pol = policyStateFor(repo, mapId);
  if (pol.st !== "ok") return { ok: false, error: pol.error };
  const verdict = PM.semanticValidateV2(rt.topo, patch, { frontier: pol.frontier, policyIds: new Set((pol.policies || []).map((x) => x.rec.policyId)), artifactIds: new Set([...(pol.policies || []).map((x) => x.rec.policyId), ...(pol.revocations || []).map((x) => x.rec.revocationId)]), revokedPolicyIds: new Set((pol.revocations || []).map((x) => x.rec.targetPolicyId)) });
  let classification, lifecycle = "classified";
  if (verdict.disposition === "hard-reject") { classification = "hard-reject"; lifecycle = "expired"; }
  else if (verdict.disposition === "needs-investigation") classification = "needs-investigation";
  else classification = DEFAULT_CLASSIFICATION[patch.operation] || "needs-investigation";
  const wrote = withNsLock(repo, mapId, () => { // nsLock 안 CAS 갱신(12차 #5 — claimed 덮어쓰기 방지)
    const cur = readJson3(f);
    if (cur.st !== "ok") return { ok: false, error: "pending 재판독 실패" };
    if (cur.data.lifecycle === "claimed") return { ok: false, error: "claimed 상태 — classify 불가(진행 중)" };
    if (["resolved", "expired", "resolved-noop"].includes(cur.data.lifecycle)) return { ok: false, error: "종결 상태(" + cur.data.lifecycle + ") — 재분류 금지(재적용 차단: 13차 #6)" };
    // P8(설계 v10): terminal 종결은 기계 판독 expireCode를 같은 원자 쓰기에 동봉(반환 코드는 프로세스
    // 사망으로 유실될 수 있다 — 재시작 복구는 expireCode로만 분기·expireReason은 사람용).
    const rec = { ...cur.data, lifecycle, classification, classifiedAt: new Date().toISOString(), semanticErrors: verdict.errors, ...(lifecycle === "expired" ? { expiredAt: new Date().toISOString(), expireReason: "classify hard-reject: " + (verdict.errors[0] || ""), expireCode: "hard-reject" } : {}) };
    return CL.atomicWrite(f, JSON.stringify(rec, null, 1)) ? { ok: true } : { ok: false, error: "pending 갱신 실패" };
  });
  if (!wrote.ok || !wrote.result.ok) return { ok: false, error: (wrote.result && wrote.result.error) || wrote.error };
  return { ok: true, classification, errors: verdict.errors };
}

// P9 v12 개정 ②(ⓒ 확정 2026-07-24): 기존 '비정책 op+classification=intent-choice' pending을 재분류로 전환 —
// 기본 분류 개정(change_steward/authority→verifier-resolved) 전에 저장된 pending이 영구 잔존하지 않게, 실행기가
// 시작 시 1회 스윕한다. classified만 대상(claimed·종결=classifyPatch가 자체 거부)·정책 op=불가침(사용자 선택 전용).
// 유물 표지 기록(원자·nsLock — 표지 실패의 침묵 금지): classified 상태에만 legacyReclass(+rebasedFrom) 부여.
function markLegacyReclassMark(repo, mapId, patchId, rebasedFrom) {
  const f = path.join(dirsFor(repo, mapId).pending, patchId + ".json");
  const w = withNsLock(repo, mapId, () => {
    const cur = readJson3(f);
    if (cur.st !== "ok" || cur.data.lifecycle !== "classified") return { ok: false, reason: "not-classified" };
    const rec2 = { ...cur.data, legacyReclass: true, reclassifiedAt: new Date().toISOString(), ...(rebasedFrom ? { rebasedFrom } : {}) };
    return CL.atomicWrite(f, JSON.stringify(rec2, null, 1)) ? { ok: true } : { ok: false, reason: "write" };
  });
  return w.ok && w.result && w.result.ok ? { ok: true } : { ok: false, reason: (w.result && w.result.reason) || w.reason || "lock" };
}
function sweepReclassifyNonPolicyIntentChoice(repo, mapId) {
  const out = { scanned: 0, reclassified: 0, errors: 0, resolveIds: [], claimedIds: [] }; // claimedIds: 선점된 채인 제안 — 어차피 전부 읽는 이 자리에서 모아 실행 시작이 남은 선점을 거둔다([4-가-2 ③])
  let names = [];
  try { names = fs.readdirSync(dirsFor(repo, mapId).pending).filter((n) => n.endsWith(".json")); } catch { return out; }
  const rebasedFromSet = new Set(); // 신본이 가리키는 구 유물 — 재소비 제외+만료 재시도(중복 재기반 차단)
  const recs9 = [];
  for (const n of names) {
    const f = path.join(dirsFor(repo, mapId).pending, n);
    let rec; try { rec = JSON.parse(fs.readFileSync(f, "utf8")); } catch { out.errors++; continue; }
    if (rec && typeof rec.rebasedFrom === "string" && rec.rebasedFrom) rebasedFromSet.add(rec.rebasedFrom);
    recs9.push({ f, rec });
  }
  for (const { f, rec } of recs9) {
    if (!rec) continue;
    const pid = rec.patch && rec.patch.patchId;
    // f-253b9008 종결부: 표지 유물이 '어느 지점에서든' cas-stale로 만료돼도 소실시키지 않는다 — 재기반
    // 재소비 대상(expired 원본은 불변·재기반 신본이 계보를 잇는다). 신본이 이미 있으면(rebasedFrom) 제외.
    if (rec.lifecycle === "expired" && rec.expireCode === "cas-stale" && rec.legacyReclass === true && pid && !rebasedFromSet.has(pid)) {
      const op0 = rec.patch && rec.patch.operation;
      if (op0 && !PM.isPolicyOpV2(op0)) out.resolveIds.push(pid);
      continue;
    }
    if (rec.lifecycle === "claimed" && pid) out.claimedIds.push(pid);
    if (rec.lifecycle !== "classified") continue;
    if (pid && rebasedFromSet.has(pid)) { // 신본이 이미 존재하는 구 유물=재소비 금지·만료만 재시도(expire 실패 잔존 회수)
      try { expirePendingPatch(repo, mapId, pid, PM.opHashV2Of ? PM.opHashV2Of(rec.patch) : PM.opHashOf(rec.patch)); } catch { /* 다음 실행 재시도 */ }
      continue;
    }
    const op = rec.patch && rec.patch.operation;
    // 이전 스윕에서 전환됐지만 해소가 미완(inconclusive·일시 실패)으로 잔류한 유물 — 표지로 재소비 대상 유지
    // (표지 없는 verifier-resolved는 정상 job 소관이라 불침).
    if (rec.classification === "verifier-resolved" && rec.legacyReclass === true) { out.resolveIds.push(rec.patch.patchId); continue; }
    if (rec.classification !== "intent-choice") continue;
    if (!op || PM.isPolicyOpV2(op)) continue; // 정책 op=intent-choice 유지(ab-3 — 사용자 승인 증명 불가침)
    out.scanned++;
    const w = withNsLock(repo, mapId, () => {
      const cur = readJson3(f);
      if (cur.st !== "ok" || cur.data.lifecycle !== "classified" || cur.data.classification !== "intent-choice") return { ok: false };
      const rec2 = { ...cur.data, classification: "verifier-resolved", legacyReclass: true, reclassifiedAt: new Date().toISOString() };
      return CL.atomicWrite(f, JSON.stringify(rec2, null, 1)) ? { ok: true } : { ok: false };
    });
    if (w.ok && w.result && w.result.ok) { out.reclassified++; out.resolveIds.push(rec.patch.patchId); }
    else out.errors++;
  }
  return out;
}

// ── P8: pending 종결 진입점(설계 v10 P8-0 ③ — 구 revision 종결 의무의 유일 표면) ─────────
// lifecycle CAS 분기표(설계검증 8~9차): proposed|classified+opHash 일치=expired 전환 / claimed=busy 거부
// (recover-first — 적용 중 pending 불가침·claim~map잠금 사이에 끼어드는 8차 재현 경로 차단) /
// resolved|resolved-noop=already-applied 거부(적용 완료 불변) / 이미 expired=idempotent 성공 /
// 부재·opHash 불일치=conflict 거부(다른 주체 관여 — 직접 삭제로 증명 경계를 우회하지 않는다).
const EXPIRE_REQUEST_CODES = new Set(["superseded", "user-declined", "policy-declined", "deferred-quarantined", "undecided"]); // deferred-quarantined: 자동 보강 확인 대기 장부 격리로 고아가 된 검증 대기 pending 정리(D-2026-09-20)
function expirePendingPatch(repo, mapId, patchId, expectedOpHash, expireCode) {
  const code = expireCode === undefined ? "superseded" : expireCode;
  if (!EXPIRE_REQUEST_CODES.has(code)) return { ok: false, reason: "invalid-code", error: "expireCode 허용값 아님(superseded|user-declined|policy-declined|deferred-quarantined|undecided)" };
  const w = withNsLock(repo, mapId, () => {
    const f = pendingFileFor(repo, mapId, patchId);
    const pr = readJson3(f);
    if (pr.st === "absent") return { ok: false, reason: "conflict", error: "pending 부재" };
    if (pr.st !== "ok") return { ok: false, reason: "conflict", error: "pending 판독 실패(" + pr.st + ")" };
    const rec = pr.data;
    if (rec.lifecycle === "expired") return { ok: true, reason: "idempotent", expireCode: rec.expireCode || null };
    if (rec.lifecycle === "claimed") return { ok: false, reason: "busy", error: "claimed — recover-first(적용 중 pending 불가침)" };
    if (rec.lifecycle === "resolved" || rec.lifecycle === "resolved-noop") return { ok: false, reason: "already-applied", error: "적용 완료 불변" };
    if (!rec.patch || PM.opHashOf(rec.patch) !== expectedOpHash) return { ok: false, reason: "conflict", error: "opHash 불일치(다른 주체 관여)" };
    if (rec.lifecycle !== "proposed" && rec.lifecycle !== "classified") return { ok: false, reason: "conflict", error: "미지 lifecycle(" + String(rec.lifecycle) + ")" };
    const reason = code === "user-declined" ? "사용자가 이번 제안을 거부함(P9)"
      : code === "policy-declined" ? "사용자가 확정한 정책에 따라 거부함(P9)"
        : code === "deferred-quarantined" ? "확인 대기 기록 격리로 정리됨(자동 보강 자기치유 — 다음 실행에서 재제안 가능)"
          : code === "undecided" ? "판정 담당이 판단할 수 없어 지도에 넣지 않음(그 파일이 다시 바뀌면 새로 살펴봄)"
            : "revision superseded(P8 rev 전진)";
    const next = { ...rec, lifecycle: "expired", expiredAt: new Date().toISOString(), expireReason: reason, expireCode: code };
    return CL.atomicWrite(f, JSON.stringify(next, null, 1)) ? { ok: true, reason: "expired" } : { ok: false, reason: "conflict", error: "쓰기 실패" };
  });
  if (!w.ok) return { ok: false, reason: "lock", error: w.error };
  return w.result;
}

// P8(재검증 blocker — terminal 기록 실패 시 rollback도 같은 잠금에 막혀 claimed 잔존): terminal 종결 기록과
// claim 롤백 폴백을 '하나의 nsLock 안'에서 처리+잠금 경합은 bounded 재시도(경합 창은 짧은 파일 RMW라 수 ms —
// 일시 경합은 재시도로 해소·영구 잔재는 어떤 구현도 잠금 없이 쓰면 상호배제가 깨지므로 정직 반환+기존 복구
// 표면[gc·claim 사망 판정] 소관). 반환: {wrote, rolledBack?, error?} — wrote=false여도 rolledBack=true면
// pending은 classified로 복원돼 rev 전진 CAS 대상.
function persistTerminalExpire(repo, mapId, patchId, expireReason, expireCode, claimToken) {
  const sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 대기 실패=즉시 재시도 */ } };
  for (let i = 0; i < 40; i++) { // ~2s(3차 재검증: 500ms는 긴 보유를 못 흡수 — 소진 잔존은 아래 자기 소유 재선점이 자연 회수)
    const tw = withNsLock(repo, mapId, () => {
      const f = pendingFileFor(repo, mapId, patchId);
      const pr = readJson3(f);
      if (pr.st !== "ok") return { wrote: false, error: "pending 판독 실패(" + pr.st + ")" };
      const rec = pr.data;
      // 3차 재검증(소유권 CAS — 기록 '전' 검사): 이 helper의 계약은 '자기 claim의 terminal 전환'뿐 —
      // claimed+자기 pid+token 일치만 expired 전환. 그 외 lifecycle·타 소유 claim은 거부(아무 레코드나
      // expired로 덮는 우회 차단 — expirePendingPatch의 lifecycle 분기표와 역할 분리).
      if (rec.lifecycle !== "claimed") return { wrote: false, error: "소유권/상태 불일치(lifecycle=" + String(rec.lifecycle) + " — claimed 자기 claim만 terminal 전환)" };
      // 4차 재검증: claimToken은 필수 정확 일치 — 빈 토큰이 같은 pid의 다른 claim을 덮는 우회 차단
      if (typeof claimToken !== "string" || !claimToken) return { wrote: false, error: "claimToken 필수(빈 토큰으로 terminal 전환 불가)" };
      if (!rec.claim || rec.claim.pid !== process.pid || rec.claim.token !== claimToken) return { wrote: false, error: "소유권 불일치(타 claim — terminal 전환 거부)" };
      if (CL.atomicWrite(f, JSON.stringify({ ...rec, lifecycle: "expired", expiredAt: new Date().toISOString(), expireReason, ...(expireCode ? { expireCode } : {}) }, null, 1))) return { wrote: true };
      // 기록 실패 — 같은 잠금 안에서 claim 롤백 시도(claimed 잔존 차단)
      const back = { ...rec, lifecycle: "classified" }; delete back.claim;
      return { wrote: false, rolledBack: CL.atomicWrite(f, JSON.stringify(back, null, 1)), error: "expired 쓰기 실패" };
    });
    if (tw.ok) return tw.result;
    sleep(50); // 잠금 경합 — 재시도(일시 경합 흡수)
  }
  return { wrote: false, rolledBack: false, error: "nsLock 경합 지속(잔재 가능 — 자기 소유 claim은 다음 apply 재호출이 재선점 회수·잔재 잠금은 gc 소관)" };
}

// ── P4-3ⓐ 기준선 기록 훅 재료(설계 v8 — 증분 2·순수 계산) ─────────────────────
// 기준선 지문의 출처(5차 blocker): 'CAS가 방금 검증한 livePatch.readSet.files의 동일 경로 지문'에서만 복사 —
// apply 후 재해시 금지('CAS 직후 외부 편집' 흡수 차단). read-set에 없는 anchor=기준선 미생성(축 unknown 유지).
// missing sentinel 지문도 기준선으로 복사(2차 blocker③ — 부재도 CAS가 검증한 상태: 이후 파일이 생기면
// 지문 불일치=stale로 감지된다. 판정기[P4-3]의 현재 지문은 부재 시 같은 sentinel 규약으로 계산할 계약).
// edge=anchor축 N/A(node만).
function baselineUpdatesFor(patch, decisionId, affectedIds, outTopo) {
  const fpByRef = new Map((((patch || {}).readSet || {}).files || []).map((x) => [x.ref, x.contentHash]));
  const up = {};
  const seenAt = new Date().toISOString();
  for (const id of affectedIds || []) {
    const nd = ((outTopo || {}).nodes || []).find((x) => x && x.id === id);
    if (!nd) continue;
    for (const a of nd.anchors || []) {
      if (!a || !a.path) continue;
      const fp = fpByRef.get(a.path);
      if (!fp) continue; // read-set에 없는 anchor=기준선 미생성(④)
      up["a:" + id + "|" + a.path] = { fp, seenAt, basisDecisionId: decisionId };
    }
  }
  return up;
}

// ── [4-가-2 ③] 남은 선점 거두기 ──────────────────────────────────────────────
// 선점의 주인이 끝났는가 — 번호 이형 · 자기 프로그램(같은 프로그램의 적용은 이름공간 잠금으로 한 줄이라 겹치지 않음) · 그 번호의 프로그램 없음.
const claimOwnerGone = (pid) => !Number.isInteger(pid) || pid === process.pid || (() => { try { process.kill(pid, 0); return false; } catch (e) { return !!(e && e.code === "ESRCH"); } })();
// 완료 영수증 없이 남은 산출물(결정 파일 · 표식 · 정책 파일) — "none" | "present" | "unreadable"(지금 못 읽음 — 있음/없음 모름)
function claimLeftovers(repo, d, rec, cid) {
  if (!cid) return "none";
  let policyFile = { st: "absent" }; // 정책 파일 이름은 patch 에서 결정론으로(20차 #2)
  if (PM.isPolicyOpV2(rec.patch.operation)) {
    const pl = rec.patch.payload || {};
    const name = rec.patch.operation === "revoke_intent_policy" ? ((pl.revocation || {}).revocationId + ".revoke.json") : ((pl.policy || {}).policyId + ".json");
    policyFile = fileSha3(path.join(repo, "project-map", "policies", name));
  }
  const all = [fileSha3(path.join(repo, "project-map", "decisions", cid + ".json")), readJson3(path.join(d.markers, cid + ".json")), policyFile];
  return all.some((x) => x.st === "unreadable") ? "unreadable" : all.some((x) => x.st !== "absent") ? "present" : "none";
}
// 적용하다 끊긴 제안은 '선점됨'으로 남는다. 이 함수는 판정과 쓰기를 적용 함수의 선점과 같은 이름공간 잠금 안에서 한 번에 한다(그 사이 다른 적용이 새 선점을 잡을 수 없음).
// 순서가 핵심이다: 주인이 끝났는지를 맨 먼저 본다 — 끝난 주인은 더 쓰지 못하므로 그 뒤에 읽은 '없음'이 뒤집히지 않는다(거꾸로면 원래 적용이 그 틈에 완료 영수증을 쓰고 끝난 선점을 풀 수 있음).
// 되돌리기는 선점만 풀어 '분류됨'으로 쓰는 한 번의 쓰기다(만료 아님 · 다른 칸 그대로) — 그래서 누가 낸 제안인지 가리지 않아도 안전하고, 쓰기 전에 끊겨도 다음에 다시 찾는다.
// 완료 영수증이 있으면 여기서는 손대지 않고 적용 함수에 보낸다 — 그 선점 갈래가 영수증 · 결정 파일 · 표식을 대조해 종결만 채운다(다시 적용하지 않음).
// 반환 st: "none"(선점됨 아님) · "released"(풀었음 → 분류됨) · "applied"(적용은 끝나 있었음 — 종결 채움) · "wal-active"(활성 수정 기록 — settleActiveWal 몫)
//          "busy"(주인이 살아 있음) · "transient"(지금 못 읽음·못 씀·잠금 — code) · "conflict"(영수증 손상·불일치 · 산출물만 남음 · 선점 기록 손상 — code)
function settleClaim(repo, mapId, patchId) { return withNsPinned(repo, () => settleClaimPinned(repo, mapId, patchId)); }
function settleClaimPinned(repo, mapId, patchId) {
  const d = ensureDirs(repo, mapId), f = pendingFileFor(repo, mapId, patchId);
  const later = (reason, code) => ({ st: "transient", code: code || "read-uncertain", reason });
  const clash = (reason, code) => ({ st: "conflict", code: code || "claim-conflict", reason });
  const judge = () => {
    const pr = readJson3(f);
    if (pr.st === "absent") return { st: "none", lifecycle: null };
    if (pr.st === "unreadable") return later("대기 항목을 지금 못 읽음");
    if (pr.st !== "ok") return clash("대기 항목 손상");
    const rec = pr.data;
    if (rec.lifecycle !== "claimed") return { st: "none", lifecycle: rec.lifecycle };
    const gone = claimOwnerGone(rec.claim && rec.claim.pid); // 맨 먼저
    if (!rec.patch || typeof rec.classification !== "string") return clash("선점 기록에 제안이나 분류 칸이 없음");
    const cid = (rec.claim && rec.claim.decisionId) || null;
    let aborted = false;
    if (cid) {
      const wal = readJson3(path.join(d.wal, cid + ".json"));
      if (wal.st === "unreadable") return later("활성 수정 기록을 지금 못 읽음");
      if (wal.st !== "absent") return { st: "wal-active", reason: "활성 수정 기록 " + cid };
      const receipt = readJson3(path.join(d.walComplete, cid + ".json"));
      if (receipt.st === "unreadable") return later("완료 영수증을 지금 못 읽음");
      if (receipt.st === "invalid") return clash("완료 영수증 손상(" + cid + ")");
      if (receipt.st === "ok") return { st: "receipt" };
      aborted = readJson3(path.join(d.walAborted, cid + ".json")).st === "ok"; // 취소된 수정 = 그 적용은 끝난 것(주인 번호를 다른 프로그램이 다시 쓰고 있어도)
    }
    if (!gone && !aborted) return { st: "busy", reason: "다른 실행이 이 제안을 적용하는 중(프로그램 " + rec.claim.pid + ")" };
    const left = claimLeftovers(repo, d, rec, cid);
    if (left === "unreadable") return later("선점 판정에 쓸 산출물을 지금 못 읽음");
    if (left === "present") return clash("완료 영수증 없이 산출물만 남음(" + cid + ")");
    const back = { ...rec, lifecycle: "classified" }; delete back.claim;
    return CL.atomicWrite(f, JSON.stringify(back, null, 1)) ? { st: "released" } : later("선점을 푸는 쓰기 실패", "job-write");
  };
  for (let i = 0; i < 10; i++) { // 이름공간 잠금은 짧은 쓰기 하나 동안만 잡힌다 — ~0.5초까지 다시
    const w = withNsLock(repo, mapId, judge);
    if (w.ok) {
      if (w.result.st !== "receipt") return w.result;
      const ap = applyPatchPinned(repo, mapId, patchId, { preCutover: true });
      if (ap.reasonCode === "already-applied") return { st: "applied" };
      if (ap.reasonCode === "wal-active") return { st: "wal-active", reason: ap.error };
      if (ap.reasonCode === "lock") return later(ap.error, "map-lock");
      if (ap.reasonCode === "write-failed") return later(ap.error, "job-write");
      if (ap.reasonCode === "probe-uncertain") return later(ap.error);
      return clash(ap.error, ap.reasonCode);
    }
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } catch { /* 바로 다시 */ }
  }
  return later("지도 작업 기록 잠금이 풀리지 않음", "map-lock");
}

// ── apply(§B 클레임+§F 트랜잭션) ────────────────────────────────────────────────
function applyPatch(repo, mapId, patchId, opts) { return withNsPinned(repo, () => applyPatchPinned(repo, mapId, patchId, opts)); } // [4-가-1] 저장소 키 고정
function applyPatchPinned(repo, mapId, patchId, opts) {
  const o = opts || {};
  const delegationArg = o.policyDelegation;
  if (delegationArg !== undefined && (!delegationArg || typeof delegationArg !== "object" || Array.isArray(delegationArg)
    || Object.keys(delegationArg).sort().join(",") !== "policyFp,policyId"
    || typeof delegationArg.policyId !== "string" || !UUID_RE.test(delegationArg.policyId)
    || typeof delegationArg.policyFp !== "string" || !/^[0-9a-f]{40}$/.test(delegationArg.policyFp))) {
    return { ok: false, reasonCode: "decision-conflict", error: "policyDelegation은 {policyId(UUID),policyFp(sha1)} 정확 형식이어야" };
  }
  // P3b C-4: 권위 분기 — blocked=플래그 무관 전면 거부(receipt-only 중단 위에 topology 변경 금지·설계검증
  // 2차 #3) / v2=플래그 불요(자동 적용 활성화 1-30) / legacy=기존 --pre-cutover 명시 필수. lazy require —
  // map-bindings가 이 모듈을 top-level require하므로 역방향은 실행 시점만(순환 초기화 회피).
  // P8(설계 v10 P8-0 ④): 반환에 기계 판독 reasonCode 동봉 — 닫힌 열거(일시=wal-active|lock|write-failed|
  // claim-busy / 영구-전진=cas-stale / 영구-park=hard-reject|authority-blocked|wal-corrupt|decision-conflict|
  // semantic-reject|not-classified / 완료=already-applied). 명확히 매핑되지 않는 반환점은 코드 미부여 —
  // 소비자는 미지·미부여=fail-closed park(기존 {ok,error} 문자열 무회귀).
  const auth0 = (() => { try { return require(path.join(__dirname, "map-bindings.js")).authorityStateFor(repo); } catch { return null; } })();
  if (auth0 === null) return { ok: false, reasonCode: "authority-blocked", error: "권위 판독 불가(map-bindings 로드 실패) — 적용 거부(fail-closed)" };
  if (auth0.st === "blocked") return { ok: false, reasonCode: "authority-blocked", error: "권위 상태 blocked(" + (auth0.reasonKey || "") + ": " + auth0.reason + ") — 적용 거부. 전환 중단 상태면 cutover 재실행으로 재개하라" };
  o._authV2 = auth0.st === "v2"; // 기록 필드 분기 재료(아래 decision 조립 — 잠금 안 재검사와 함께 최종 확정)
  if (!o.preCutover && !o._authV2) return { ok: false, error: "--pre-cutover 명시 필수(§A — cutover 전 수동 적용 승인)" };
  const d = ensureDirs(repo, mapId);
  // §B ①′ 사전 검사: 활성 WAL 있으면 claim 자체를 만들지 않음
  const aw = activePipelineWalFor(repo);
  if (aw.st === "uncertain") return { ok: false, reasonCode: "probe-uncertain", error: "WAL 서랍 판독 일시 실패 — 다음에 다시" }; // [4-가-1] 선점 전 — 재시도
  if (aw.st === "unreadable") return { ok: false, reasonCode: "wal-corrupt", error: "WAL 서랍 판독 불가(fail-closed)" };
  if (aw.st === "active") return { ok: false, reasonCode: "wal-active", error: "활성 WAL 존재 — recoverWal 선행: " + aw.items.map((x) => x.decisionId).join(",") };
  // §B ① 클레임(nsLock — 3대 분기)
  // decisionId 발급은 nsLock '안'에서(12차 #5 — preview 경쟁 창 제거). 값은 클레임 결과로 회수.
  const claim = withNsLock(repo, mapId, () => {
    const f = pendingFileFor(repo, mapId, patchId);
    const pr = readJson3(f);
    if (pr.st !== "ok") return { ok: false, ...(pr.st === "unreadable" ? { reasonCode: "probe-uncertain" } : {}), error: "pending 판독 실패(" + pr.st + ")" }; // [4-가-1] 지금 못 읽음=일시(구현 검증 7회차)
    const rec = pr.data;
    if (rec.lifecycle === "resolved" || rec.lifecycle === "resolved-noop") return { ok: false, reasonCode: "already-applied", error: "이미 종결(" + rec.lifecycle + ")" };
    if (rec.lifecycle === "expired") return { ok: false, error: "이미 종결(expired)" }; // 코드 미부여 — 소비자는 pending의 영속 expireCode로 분기(P8 상태표 ⑦)
    if (rec.lifecycle === "claimed") {
      const dead = claimOwnerGone(rec.claim && rec.claim.pid); // [4-가-2 ③] 아래 '없음' 판독보다 먼저 — 그 틈에 원래 적용이 완료 영수증을 쓰고 끝나도 다시 적용하지 않게
      const cid = rec.claim && rec.claim.decisionId;
      if (cid && fs.existsSync(path.join(d.wal, cid + ".json"))) return { ok: false, reasonCode: "wal-active", error: "진행 중(활성 WAL) — recoverWal" }; // ⓐ
      const cw = cid ? readJson3(path.join(d.walComplete, cid + ".json")) : { st: "absent" };
      if (cw.st === "unreadable") return { ok: false, reasonCode: "probe-uncertain", error: "완료 영수증 지금 못 읽음 — 다음에 다시(재선점 안 함)" }; // [4-가-1] 일시(손상과 나눔)
      if (cw.st === "invalid") return { ok: false, error: "완료 영수증 손상/판독 불가 — conflict(재선점 금지·18차 #1)" };
      if (cw.st === "ok") { // ⓑ/ⓑ′ 완료 영수증 — 전체 검증 후 보충 종결·재적용 금지(18차 #1)
        const wErr = validateWalV2(cw.data, cid + ".json");
        if (wErr) return { ok: false, error: "완료 영수증 WAL 위반(" + wErr + ") — conflict" };
        const cwd = cw.data;
        const decFile = path.join(repo, "project-map", "decisions", cid + ".json");
        const D3r = fileSha3(decFile);
        if (D3r.st === "unreadable") return { ok: false, reasonCode: "probe-uncertain", error: "결정 파일 지금 못 읽음 — 다음에 다시" }; // [4-가-1]
        if (D3r.st !== "ok" || D3r.hash !== cwd.expectedDecisionFileAfterHash) return { ok: false, error: "완료 영수증과 decision 파일 불일치/부재 — conflict(수동 확인)" };
        if (cwd.policyArtifact) {
          const pfPath = path.join(repo, "project-map", "policies", cwd.policyArtifact.kind === "intent-policy" ? cwd.policyArtifact.policyId + ".json" : cwd.policyArtifact.revocationId + ".revoke.json");
          const Pf3r = fileSha3(pfPath);
          if (Pf3r.st === "unreadable") return { ok: false, reasonCode: "probe-uncertain", error: "정책 파일 지금 못 읽음 — 다음에 다시" }; // [4-가-1]
          if (Pf3r.st !== "ok" || Pf3r.hash !== cwd.policyArtifact.expectedFileHash) return { ok: false, error: "완료 영수증과 policy 파일 불일치/부재 — conflict(frontier 미반영 종결 차단)" };
        }
        const mkPath = path.join(d.markers, cid + ".json");
        const mk3r = readJson3(mkPath);
        if (mk3r.st === "unreadable") return { ok: false, reasonCode: "probe-uncertain", error: "marker 지금 못 읽음 — 다음에 다시" }; // [4-가-1]
        if (mk3r.st === "invalid") return { ok: false, error: "marker 손상 — conflict" };
        let markerOk = mk3r.st === "ok" && PM.canonicalJsonOf(mk3r.data) === PM.canonicalJsonOf(cwd.expectedMarker);
        if (!markerOk) { // ⓑ′: 파일 재검증을 통과했으므로 marker 보충 — 쓰기 결과 검사(18차 #2)
          if (!CL.atomicWrite(mkPath, JSON.stringify(cwd.expectedMarker, null, 1))) return { ok: false, reasonCode: "write-failed", error: "marker 보충 실패 — 재시도 필요(종결 안 됨)" };
          markerOk = true;
        }
        const wrote = CL.atomicWrite(pendingFileFor(repo, mapId, patchId), JSON.stringify({ ...rec, lifecycle: "resolved", resolvedAt: new Date().toISOString() }, null, 1));
        if (!wrote) return { ok: false, reasonCode: "write-failed", error: "영수증 확인·pending 종결 쓰기 실패 — 재시도 필요(supplemented 아님·18차 #2)" };
        return { ok: false, reasonCode: "already-applied", error: "이미 적용 완료 — 검증 후 보충 종결(재적용 금지)", supplemented: true };
      }
      // [2026-09-17 실사고] 그 claim 의 WAL 이 명시 abort 로 wal-aborted 에 남아 있으면 그 트랜잭션은 끝난 것이다 — pid 가 살아 있어도
      // (실사고에서는 그 pid 가 다른 프로그램에 붙어 있었다 — PID 재사용 가능성) 재선점을 허용한다(아래 내구 산출물 부재 검사를 통과해야).
      // [4-가-2 ③] 살아 있는 주인은 산출물 검사보다 먼저 물러난다 — 지금 쓰고 있는 적용의 결정 파일을 '영수증 없는 산출물'(충돌)로 읽지 않게(거두기 함수와 같은 순서).
      const abortedWal = !!(cid && fs.existsSync(path.join(d.walAborted, cid + ".json")));
      if (!dead && !abortedWal) return { ok: false, reasonCode: "claim-busy", error: "타 프로세스 claim 보유 중" };
      { // 영수증 소실 혼합 상태(19차 #1): wal·wal-complete 모두 부재인데 durable 산출물이 하나라도 있으면
        // pre-WAL 사망이 아니다 — 자동 재선점 금지(topology는 새 decisionId로 재적용 왜곡·정책은 영구 claimed).
        const left = claimLeftovers(repo, d, rec, cid);
        if (left === "unreadable") return { ok: false, reasonCode: "probe-uncertain", error: "선점 판정 산출물 지금 못 읽음 — 다음에 다시(재선점 안 함)" }; // [4-가-1] 혼합 판정 전 — 못 읽음은 있음/없음 모름
        if (left === "present") return { ok: false, error: "영수증 소실·산출물 잔존 혼합 상태 — conflict(수동 확인: decisions/" + cid + ")" };
      }
      // ⓒ pre-WAL 사망 회수(dead 는 맨 위에서 판정)
      // P8(3차 재검증 — terminal 기록 실패 후 claimed 잔존의 자연 회수): 자기 프로세스 소유 claim은 사망과
      // 동일하게 재선점 허용 — 같은 프로세스의 동시 apply는 이 nsLock으로 직렬화되므로 활성 진행과의 경합이
      // 없고, 위의 WAL·완료 영수증·durable 잔존 검사를 이미 통과한 상태(pre-WAL)라 안전.
    }
    const prevOp = rec.patch ? rec.patch.operation : null;
    const prevPl = rec.patch ? (rec.patch.payload || {}) : {};
    const decisionId = prevOp === "revoke_intent_policy" ? (prevPl.revocation || {}).createdFromDecision
      : (prevOp === "create_intent_policy" || prevOp === "supersede_intent_policy") ? (prevPl.policy || {}).createdFromDecision
      : crypto.randomUUID();
    if (!decisionId) return { ok: false, error: "정책 artifact의 createdFromDecision 부재" };
    if (fs.existsSync(path.join(repo, "project-map", "decisions", decisionId + ".json"))) return { ok: false, error: "decisionId 충돌(기존 decision 존재)" };
    const isPolicyOp = PM.isPolicyOpV2(rec.patch.operation);
    if (isPolicyOp) {
      // 정책 op(§A·정본 §3 '사용자 선택의 산물만'): intent-choice 분류+해소 참조(선택 카드/레코드) 필수.
      // P9 전 공개 해소 경로 없음 — 테스트·후속 단계만 opts.resolutionRef 주입.
      if (rec.classification !== "intent-choice") return { ok: false, error: "정책 op는 classification=intent-choice여야(classify 선행)" };
      if (!o.resolutionRef) return { ok: false, error: "정책 op는 해소 참조(resolutionRef) 없이 적용 불가(§A — intent-choice 카드는 P9)" };
      if (!(rec.patch.authorizationRefs || []).some((x) => x.kind === "user-choice" && x.ref === o.resolutionRef)) return { ok: false, error: "resolutionRef가 patch.authorizationRefs(user-choice)와 불일치(선택→정책 귀속 — A1 계약)" };
      if (delegationArg) return { ok: false, reasonCode: "decision-conflict", error: "정책 op 자체를 기존 정책 위임으로 적용할 수 없음(사용자 선택 증명 불가침)" };
    } else if (delegationArg) {
      // P9: 비정책 pending의 원래 분류를 완화하는 것이 아니라, 적용 decision만 기존 정책의 위임으로
      // 새로 기록한다. proposed(미분류)는 허용하지 않아 카드/스윕이 classify를 건너뛰지 못하게 한다.
      if (rec.lifecycle !== "classified" || !["auto", "verifier-resolved", "intent-choice"].includes(rec.classification))
        return { ok: false, reasonCode: "not-classified", error: "정책 위임 적용은 classified 비정책 pending만 허용" };
    } else if (rec.classification === "verifier-resolved" && o.verifierResolution && typeof o.verifierResolution === "object") {
      // P8(설계 v10 P8-4): 예약돼 있던 '해소 레코드 검증기' 자리 — 1-5 결속을 nsLock 안에서 1차 재검증
      // (내용 지문·claims⊆evidence는 map 트랜잭션 안에서 적용 시점 재검증 — 아래 ①vr).
      const vr = o.verifierResolution;
      if (vr.patchId !== patchId) return { ok: false, reasonCode: "decision-conflict", error: "해소 레코드 patchId 불일치(낡은 해소로 다른 patch 적용 금지)" };
      if (vr.opHash !== PM.opHashOf(rec.patch)) return { ok: false, reasonCode: "decision-conflict", error: "해소 레코드 opHash 불일치" };
      if (vr.baseDecisionContextHash !== rec.patch.baseDecisionContextHash) return { ok: false, reasonCode: "decision-conflict", error: "해소 레코드 baseDecisionContextHash 불일치" };
      if (vr.verdict !== "support") return { ok: false, reasonCode: "decision-conflict", error: "해소 verdict=" + String(vr.verdict) + " — support만 적용 가능(reject=폐기·inconclusive=잔류는 호출자 소관)" };
      if (!Array.isArray(vr.claims) || vr.claims.length === 0) return { ok: false, reasonCode: "decision-conflict", error: "해소 claims 부재(1-5 — 내용 결속 없는 판정은 증거가 아니다)" };
      const evRefs = new Set((rec.patch.evidence || []).map((e) => e.ref));
      // 구현검증 1차 blocker①(ab-3): claim은 typed 계약 {file, contentHash, locator, stance} 전 필드 강제 —
      // 필드 누락·이형이 canonical 지문에 실려 '유효한 verifier 판정'으로 확정되는 경로 차단.
      const fpRe = /^[0-9a-f]{40}$/;
      for (const c of vr.claims) {
        if (!c || typeof c !== "object") return { ok: false, reasonCode: "decision-conflict", error: "해소 claim 이형(객체 아님)" };
        if (typeof c.file !== "string" || !c.file) return { ok: false, reasonCode: "decision-conflict", error: "해소 claim file 누락" };
        if (typeof c.contentHash !== "string" || !fpRe.test(c.contentHash)) return { ok: false, reasonCode: "decision-conflict", error: "해소 claim contentHash 이형(sha1 필요)" };
        if (typeof c.locator !== "string" || !c.locator.trim()) return { ok: false, reasonCode: "decision-conflict", error: "해소 claim locator 누락(1-5 — 위치 없는 인용은 결속이 아니다)" };
        if (c.stance !== "support" && c.stance !== "rebut") return { ok: false, reasonCode: "decision-conflict", error: "해소 claim stance 이형(support|rebut)" };
        if (!evRefs.has(c.file)) return { ok: false, reasonCode: "decision-conflict", error: "해소 claim이 patch.evidence 밖 파일 인용(" + c.file + ") — 사전 결속 위반(재제안+재해소 필요)" };
      }
      if (!vr.claims.some((c) => c.stance === "support")) return { ok: false, reasonCode: "decision-conflict", error: "verdict=support인데 지지 claim 0(전부 반박 — 모순 해소 레코드 거부)" };
    } else if (rec.classification !== "auto") {
      // 분류 해소 증거 강제(§A): P2 실경로는 auto+verifier-resolved(P8 해소 레코드 동봉 시)만. intent는 P9.
      return { ok: false, reasonCode: "not-classified", error: "classification=" + String(rec.classification) + " — 해소 증거 없이 적용 불가(§A. classify 선행 필요 여부 확인)" };
    }
    const claimed = { ...rec, lifecycle: "claimed", claim: { pid: process.pid, token: crypto.randomBytes(8).toString("hex"), claimedAt: new Date().toISOString(), decisionId } };
    if (!CL.atomicWrite(f, JSON.stringify(claimed, null, 1))) return { ok: false, reasonCode: "write-failed", error: "claim 기록 실패" };
    return { ok: true, rec: claimed };
  });
  if (!claim.ok) return { ok: false, reasonCode: "lock", error: claim.error };
  if (!claim.result.ok) return { ok: false, ...(claim.result.reasonCode ? { reasonCode: claim.result.reasonCode } : {}), error: claim.result.error, supplemented: claim.result.supplemented };
  const pending = claim.result.rec;
  const decisionId = pending.claim.decisionId;
  const patch = pending.patch;

  const rollbackClaim = () => { try { for (let i9 = 0; i9 < 40; i9++) { const lk9 = withNsLock(repo, mapId, () => { const f = pendingFileFor(repo, mapId, patchId); const pr = readJson3(f); if (pr.st === "ok" && pr.data.claim && pr.data.claim.decisionId === decisionId && pr.data.claim.pid === process.pid && pr.data.claim.token === pending.claim.token) { const back = { ...pr.data, lifecycle: "classified" }; delete back.claim; return CL.atomicWrite(f, JSON.stringify(back, null, 1)) ? true : false; } return true; }); if (lk9.ok && lk9.result !== false) break; try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } catch { /* 즉시 다시 */ } } } catch (e) { if (!(e && e.code === "GIT_UNCERTAIN")) throw e; } }; // [4-가-1] 이름공간 잠금이 잠깐 잡혀 있으면 ~2초 다시(만료 기록 persistTerminalExpire 와 같은 꼴 · 그보다 긴 경합으로 남은 선점=4-가-2 ③ 회수) // [4-가-1] 되돌리기 자체가 조회 불가면 선점이 남음 — 자기·끝난 프로그램 선점은 적용 함수 재선점(ⓒ)이 거둠

  // §B ② withMapLock 트랜잭션(§F-1/F-2)
  let tx;
  try { tx = MR.withMapLock(repo, () => {
    // ⓪ 공통 barrier 재검사(mapLock 안 — 7차 #2·9차 보완①)
    // P3b C-4(구현검증 1차 #1): 권위 상태도 잠금 안 재판정 — 판정~잠금 사이 cutover 전이(어느 방향이든)=중단.
    // blocked=중단(receipt-only 위 topology 변경 금지). 초기 판정과 상이=중단(재실행 시 새 판정으로 진행).
    {
      const authIn = (() => { try { return require(path.join(__dirname, "map-bindings.js")).authorityStateFor(repo); } catch { return null; } })();
      if (authIn === null) return { fail: "권위 판독 불가(잠금 안 재판정) — fail-closed 중단", reasonCode: "authority-blocked" };
      if (authIn.st === "blocked") return { fail: "권위 상태 blocked(잠금 안 재판정 — " + (authIn.reasonKey || "") + ") — 중단. 전환 중단 상태면 cutover 재실행으로 재개하라", reasonCode: "authority-blocked" };
      if ((authIn.st === "v2") !== !!o._authV2) return { fail: "권위 상태가 판정~잠금 사이 변경됨(" + (o._authV2 ? "v2→legacy" : "legacy→v2") + " — cutover 전이) — 재실행하라" };
    }
    const aw2 = activePipelineWalFor(repo);
    if (aw2.st === "uncertain") return { fail: "WAL 서랍 판독 일시 실패 — 다음에 다시", reasonCode: "probe-uncertain" }; // [4-가-1] 비종결 — 선점 되돌림
    if (aw2.st === "unreadable") return { fail: "WAL 서랍 판독 불가", reasonCode: "wal-corrupt" };
    if (aw2.st === "active") return { fail: "활성 WAL 존재(경쟁) — recoverWal 선행", reasonCode: "wal-active" };
    const rt = MR.readTopoExFor(repo);
    if (rt.st !== "ok") return { fail: "topology 판독 실패(" + rt.st + ")" };
    const topo = rt.topo;
    if (topo.mapId !== mapId) return { fail: "mapId 불일치(세대 이탈)" };
    const idx = decisionIndexFor(repo, mapId);
    if (idx.st === "error") return { fail: idx.error, ...(idx.transient ? { reasonCode: "probe-uncertain" } : {}) }; // [4-가-1] 지금 못 읽음=일시(비종결 — 선점 되돌림)
    const pol = policyStateFor(repo, mapId);
    if (pol.st !== "ok") return { fail: pol.error, ...(pol.transient ? { reasonCode: "probe-uncertain" } : {}) };
    const delegationIn = delegationArg || null;
    if (delegationIn) {
      const stored = (pol.policies || []).find((x) => x.rec && x.rec.policyId === delegationIn.policyId);
      const leaf = (pol.frontier || []).some((x) => x && x.policyId === delegationIn.policyId);
      if (!stored || !leaf || stored.fp !== delegationIn.policyFp)
        return { fail: "정책 위임 결속 불일치(유효 leaf·policyFp 재검증 실패)", reasonCode: "decision-conflict" };
      const applicable = policyAppliesToPatch(stored.rec, patch, "apply", topo);
      if (!applicable.ok) return { fail: "정책 위임 의미 불일치(" + applicable.reason + ")", reasonCode: "decision-conflict" };
    }
    const gx9 = gitInfoEx(repo);
    const ctx = { idx, pol, gitEx: gx9, git: gx9.st === "ok" ? gx9.info : null, repoRoot: repo, fileHashOf: (ref) => fileSha(path.isAbsolute(ref) ? ref : path.join(repo, ref)), fileHash3Of: (ref) => evidenceSha3(path.isAbsolute(ref) ? ref : path.join(repo, ref)) };
    // ① CAS
    let cas = casCheck(repo, patch, topo, ctx, pending.localOrigin);
    if (cas.disposition === "uncertain") return { fail: "조회 불가: " + cas.reason + " — 다음에 다시", reasonCode: "probe-uncertain" }; // [4-가-1] 만료 아님(선점 되돌림 · 호출자는 재시도)
    if (cas.disposition === "hard-reject") return { fail: "CAS hard-reject: " + cas.reason, terminal: "expired", reasonCode: "hard-reject", expireCode: "hard-reject" };
    if (cas.disposition === "stale-expired") return { fail: "read-set 파손(" + cas.broken.join(",") + ") — stale-expired", terminal: "expired", reasonCode: "cas-stale", expireCode: "cas-stale" };
    const vrIn = pending.classification === "verifier-resolved" && o.verifierResolution ? o.verifierResolution : null;
    let livePatch = patch;
    if (cas.disposition === "rebase") { // 재기반(12차 #3): base 3해시·basis를 현재로 갱신한 사본으로 진행 — decision·WAL에 신선 기준 기록
      // P8(설계 v10 P8-4): verifier 해소 경로는 CAS rebase 전면 금지 — 검증받지 않은 rebased patch가
      // verifier-resolved로 기록되는 경로 차단(base 불일치=거부·재제안+재해소 요구). terminal 아님(expire는
      // 호출자의 rev 전진 규약 소관 — P2가 임의 종결하지 않는다).
      if (vrIn) return { fail: "verifier 해소 경로 rebase 금지 — base 불일치(재제안+재해소 필요)", reasonCode: "cas-stale" };
      livePatch = { ...patch, basis: patchBasisFor(repo, topo, gx9), baseMapHash: cas.current.mapHash, baseAuthorityHash: cas.current.ah, baseDecisionContextHash: cas.current.dch };
      const ve2 = PM.validatePatchV2(livePatch);
      if (ve2.length) return { fail: "재기반 사본 검증 실패: " + ve2[0] };
    }
    // ①vr(P8 — 적용 시점 claim 지문 재검증·설계 3~5차 ab-3): 해소 후 근거 파일이 바뀐 상태에서 이전 판정이
    // 결속되는 경로를 map 잠금 안 현재 지문 대조로 차단. claims⊆evidence는 claim 단계에서 검증 완료.
    if (vrIn) {
      for (const c of vrIn.claims || []) {
        const r9 = ctx.fileHash3Of(c.file);
        if (r9.st === "unreadable") return { fail: "해소 claim 근거 판독 불가(" + c.file + ") — 다음에 다시", reasonCode: "probe-uncertain" }; // [4-가-1] 못 읽음≠바뀜
        const now9 = r9.st === "ok" ? r9.hash : null;
        if (!now9 || now9 !== c.contentHash) return { fail: "해소 claim 지문 불일치(" + c.file + ") — 근거가 바뀜(재해소 필요)", reasonCode: "decision-conflict" };
      }
    }
    // [§B2 (2)] git 근거=커밋 실존 검사(하네스 사실 통로의 근거 실증 — 파일 근거의 실존 검사와 같은 자리)
    for (const e9 of (livePatch.evidence || [])) {
      if (!e9 || e9.kind !== "git") continue;
      const ce9 = gitCommitExistsEx(repo, e9.ref);
      if (ce9 === null) return { fail: "git 근거 커밋 조회 불가(" + String(e9.ref).slice(0, 12) + ") — 다음에 다시", reasonCode: "probe-uncertain" }; // [4-가-1] 답을 못 받음=만료 아님
      if (!ce9) return { fail: "git 근거 커밋 미실존(" + String(e9.ref).slice(0, 12) + ")", terminal: "expired", reasonCode: "hard-reject", expireCode: "hard-reject" };
    }
    // [묶음 3-나 U-3] scan 근거=적용 잠금 안 파일 사실 재확인(git 근거의 커밋 실존 검사와 같은 자리): 대상은 file 칸·첫 앵커=근거 경로 ·
    // 내림(→deprecated)=지금 없음(ENOENT) · 올림(→active)=지금 일반 파일. 어긋나면 만료(제안 시점 사실이 적용 시점에 성립하지 않음).
    for (const e9 of (livePatch.evidence || [])) {
      if (!e9 || e9.kind !== "scan") continue;
      const to9 = livePatch.payload && livePatch.payload.to ? livePatch.payload.to.lifecycle : null;
      const tgt9 = (topo.nodes || []).find((n) => n && n.id === livePatch.targetId);
      const anchor9 = tgt9 && tgt9.entityType === "file" && Array.isArray(tgt9.anchors) && tgt9.anchors[0] ? String(tgt9.anchors[0].path || "").replace(/\\/g, "/") : null;
      const fact9 = scanFactOf(repo, e9.ref);
      if (fact9 === "uncertain") return { fail: "scan 근거 조회 불가(" + String(e9.ref).slice(0, 80) + ") — 다음에 다시", reasonCode: "probe-uncertain" }; // [4-가-1] 지금 못 읽음=사실 불일치 아님
      const ok9 = anchor9 === e9.ref && ((to9 === "deprecated" && fact9 === "absent") || (to9 === "active" && fact9 === "file"));
      if (!ok9) return { fail: "scan 근거 사실 불일치(" + String(e9.ref).slice(0, 80) + " — 지금 " + fact9 + (anchor9 === e9.ref ? "" : " · 대상 앵커 불일치") + ")", terminal: "expired", reasonCode: "hard-reject", expireCode: "hard-reject" };
    }
    // ② ②b(frontier 주입)
    const verdict = PM.semanticValidateV2(topo, livePatch, { frontier: pol.frontier, policyIds: new Set((pol.policies || []).map((x) => x.rec.policyId)), artifactIds: new Set([...(pol.policies || []).map((x) => x.rec.policyId), ...(pol.revocations || []).map((x) => x.rec.revocationId)]), revokedPolicyIds: new Set((pol.revocations || []).map((x) => x.rec.targetPolicyId)) });
    if (verdict.disposition !== "ok") return { fail: "②b " + verdict.disposition + ": " + verdict.errors[0], terminal: verdict.disposition === "hard-reject" ? "expired" : null, reasonCode: verdict.disposition === "hard-reject" ? "hard-reject" : "semantic-reject", ...(verdict.disposition === "hard-reject" ? { expireCode: "hard-reject" } : {}) };
    // ③ 선계산 일괄(§F ③)
    const isPolicy = PM.isPolicyOpV2(livePatch.operation);
    const mapHashBefore = PM.mapHashOf(topo);
    const mapMdBefore = fileSha(path.join(repo, "project-map", "MAP.md"));
    let outTopo = topo, mapHashAfter = mapHashBefore, mapMdText = null, mapMdAfterHash = mapMdBefore, apChangedIds = [];
    if (!isPolicy) {
      const ap = PM.applyOperationV2(topo, livePatch);
      if (ap.errors.length) return { fail: "적용기: " + ap.errors[0] };
      const ve = PM.validateTopology(ap.topo);
      if (ve.length) return { fail: "출력 topology 스키마 위반: " + ve[0] };
      outTopo = ap.topo;
      apChangedIds = ap.changedIds || []; // P4: 생존 changedIds — provenance 주입·affectedIds의 재료
      mapHashAfter = PM.mapHashOf(outTopo);
      mapMdText = PM.renderMapMd(outTopo);
      mapMdAfterHash = sha1(mapMdText);
    }
    const prospective = idx.st === "ok" ? [...idx.projections] : [];
    // P4(설계 v8): historyless basisFp=structuralHashOf(provenance 제외 — 자기참조 해소·주입 전후 동일값).
    const verification = ctx.git ? { kind: "git", objectFormat: ctx.git.oidFormat, head: ctx.git.head } : { kind: "historyless", basisFp: PM.structuralHashOf(outTopo), inventoryFp: PM.opHashOf(outTopo.inventory) };
    // P4 provenance 주입(설계 v8 순서 ①): 생존 changedIds entity에 {basis, decisionId} — 주입 '후' 재검증·해시.
    let affectedIds = null;
    if (!isPolicy) {
      // 1차 blocker①: affectedIds='생존' changedIds만 — split/merge의 삭제 entity ID를 제외(outTopo 실존 교집합).
      const surviving = new Set([...(outTopo.nodes || []).map((x) => x && x.id), ...(outTopo.edges || []).map((x) => x && x.id)]);
      affectedIds = [...new Set(apChangedIds)].filter((id) => surviving.has(id)).sort();
      for (const cid of affectedIds) {
        const ent = (outTopo.nodes || []).find((x) => x && x.id === cid) || (outTopo.edges || []).find((x) => x && x.id === cid);
        if (ent) ent.provenance = { basis: verification, decisionId };
      }
      const ve3 = PM.validateTopology(outTopo);
      if (ve3.length) return { fail: "provenance 주입 후 topology 스키마 위반: " + ve3[0] };
      mapHashAfter = PM.mapHashOf(outTopo);
      mapMdText = PM.renderMapMd(outTopo);
      mapMdAfterHash = sha1(mapMdText);
    }
    const evidenceFps = (livePatch.evidence || []).map((e) => ({ ref: e.ref, contentHash: ctx.fileHashOf(e.ref) || sha1("__missing__" + e.ref) })).sort((a, b) => (a.ref < b.ref ? -1 : 1));
    // 정책 산출물 선계산(F-2·F-1 정책 동반은 P2 미지원 — 정책은 전용 트랜잭션)
    let policyArtifact = null, pfhAfter, dchAfter;
    if (isPolicy) {
      const pl = livePatch.payload;
      if (patch.operation === "revoke_intent_policy") {
        const rec2 = pl.revocation;
        policyArtifact = { kind: "policy-revocation", revocationId: rec2.revocationId, targetPolicyId: rec2.targetPolicyId, copy: rec2, expectedFileHash: sha1(JSON.stringify(rec2, null, 1)) };
        pfhAfter = PM.policyFrontierHashOf(pol.policies.map((x) => x.rec), [...pol.revocations.map((x) => x.rec), rec2]);
      } else {
        const rec2 = pl.policy;
        policyArtifact = { kind: "intent-policy", policyId: rec2.policyId, copy: rec2, expectedFileHash: sha1(JSON.stringify(rec2, null, 1)), supersedesPolicyIds: rec2.supersedesPolicyIds || [] };
        pfhAfter = PM.policyFrontierHashOf([...pol.policies.map((x) => x.rec), rec2], pol.revocations.map((x) => x.rec));
      }
    } else pfhAfter = pol.pfh;
    const decision = {
      schema: "map-decision-v3", decisionId, mapId, patchId: livePatch.patchId, opHash: PM.opHashOf(livePatch), // P4: 신규 기록=v3만
      ...(isPolicy ? {} : { affectedIds }),
      patch: livePatch,
      // P8(설계 v10 P8-4·삼중 결속 — 4차 보완①): verifier 해소 적용은 기존 decision 스키마의 삼중 결속을
      // 실제로 채운다 — validator 규칙(1차 #6)은 verdictFp==actor.resultFp==resolution.evidenceRef '동일 값':
      // 전부 해소 레코드의 canonical 지문 하나(vrFp)로 통일.
      actor: isPolicy ? { kind: "user-choice", cardId: o.resolutionRef } : vrIn ? { kind: "verifier", resultFp: sha1(PM.canonicalJsonOf(vrIn)) } : delegationIn ? { kind: "user-choice-delegated", policyId: delegationIn.policyId } : { kind: "auto" },
      classification: isPolicy ? "intent-choice" : vrIn ? "verifier-resolved" : "auto",
      ...(vrIn ? { verdictFp: sha1(PM.canonicalJsonOf(vrIn)) } : {}),
      resolution: { outcome: "applied", evidenceRef: isPolicy ? o.resolutionRef : vrIn ? sha1(PM.canonicalJsonOf(vrIn)) : delegationIn ? delegationIn.policyId : "auto" }, ...(o.preCutover ? { preCutover: true } : {}), // P3b C-4: 필드는 --pre-cutover 명시 경로만 기록(v2 무플래그=생략 — validator '부재=cutover 후' 정합·증명 이력 왜곡 차단)
      verification, evidenceFps,
      audit: { ts: new Date().toISOString(), topologyBeforeHash: mapHashBefore, topologyAfterHash: mapHashAfter, mapMdAfterHash: mapMdAfterHash || sha1(""), authorityHashAfter: "", expectedMapHashAfter: mapHashAfter, walRef: "wal/" + decisionId + ".json" },
    };
    const prospIdx = isPolicy ? prospective : [...prospective, PM.adpOf(decision)];
    const dihAfter = PM.decisionIndexHashOf(prospIdx.map(PM.adpHashOf));
    const ahAfter = PM.authorityHashOf(mapHashAfter, dihAfter);
    decision.audit.authorityHashAfter = ahAfter;
    dchAfter = PM.decisionContextHashOf(ahAfter, pfhAfter);
    const decisionText = JSON.stringify(decision, null, 1);
    const decisionFileHash = sha1(decisionText);
    const marker = { decisionId, decisionFileAfterHash: decisionFileHash, policyArtifact: policyArtifact ? { kind: policyArtifact.kind, id: policyArtifact.kind === "intent-policy" ? policyArtifact.policyId : policyArtifact.revocationId, fileAfterHash: policyArtifact.expectedFileHash } : null };
    // ④ 스냅샷(topology op만 — C-6)
    let snapshotRef = null;
    if (!isPolicy) {
      const snapText = JSON.stringify({ mapId, decisionId, topologyBeforeHash: mapHashBefore, basis: livePatch.basis, appliedCountAtSnapshot: prospective.length, topology: JSON.parse(rt.raw ? rt.raw : JSON.stringify(topo)) }, null, 1); // basis=재기반 후(14차 #9)
      const snapFile = path.join(d.snapshots, decisionId + ".json");
      if (!CL.atomicWrite(snapFile, snapText)) return { fail: "스냅샷 기록 실패", reasonCode: "write-failed" };
      snapshotRef = { path: snapFile, contentHash: sha1(snapText) };
    }
    // ⑤ WAL(합타입 — C-4)
    const wal = {
      schema: "map-wal-v2", transactionKind: isPolicy ? "policy" : "topology", localOrigin: pending.localOrigin,
      patch: livePatch, patchId: livePatch.patchId, opHash: decision.opHash, basis: livePatch.basis, readSet: livePatch.readSet,
      inverse: { kind: "recovery", ref: snapshotRef ? snapshotRef.path : "(policy — frontier 기록)", note: "P2 inverse 재료" },
      decision, expectedDecisionFileAfterHash: decisionFileHash,
      baselineDecisionIndexHash: PM.decisionIndexHashOf(prospective.map(PM.adpHashOf)),
      expectedDecisionIndexHashAfter: dihAfter, expectedAuthorityHashAfter: ahAfter,
      expectedMarker: marker,
      ...(isPolicy
        ? { topologyHashInvariant: mapHashBefore, mapMdHashInvariant: mapMdBefore || sha1(""), policyArtifact, baselinePolicyFrontierHash: pol.pfh, expectedPolicyFrontierHashAfter: pfhAfter, expectedDecisionContextHashAfter: dchAfter }
        : { topologyBeforeHash: mapHashBefore, mapMdBeforeHash: mapMdBefore || sha1(""), snapshotRef, expectedTopologyAfterHash: mapHashAfter, expectedMapMdAfterHash: mapMdAfterHash }),
    };
    if (fs.existsSync(path.join(repo, "project-map", "decisions", decisionId + ".json"))) return { fail: "decisionId 충돌(경쟁 — 클레임 후 생성됨)" }; // 정책 createdFromDecision 재확인(12차 #5)
    { const dv = PM.validateDecisionAny(decision); if (dv.length) return { fail: "decision 최종 검증 실패: " + dv[0] }; } // P4: v3 기록 // durable 전 최종 검증(12차 #6)
    const walFile = path.join(d.wal, decisionId + ".json");
    if (!CL.atomicWrite(walFile, JSON.stringify(wal, null, 1))) {
      if (snapshotRef) { try { fs.unlinkSync(snapshotRef.path); } catch { /* gc 승계 */ } } // orphan 즉시 삭제(12차 #6)
      return { fail: "WAL 기록 실패", reasonCode: "write-failed" };
    }
    // ⑥~⑪ 산출물 기록(중단=recoverWal 소관). P8 보완: 직접 쓰기 예외를 구조화 실패로 변환(write-failed·
    // 활성 WAL 유지=recoverWal 소관 — 예외 이탈로 닫힌 반환 계약이 깨지지 않게).
    try {
    const decDir = path.join(repo, "project-map", "decisions");
    fs.mkdirSync(decDir, { recursive: true });
    if (!isPolicy) {
      const topoText = PM.canonicalSerialize(outTopo);
      const tmp = path.join(repo, "project-map", "topology.json." + process.pid + ".tmp");
      fs.writeFileSync(tmp, topoText, "utf8"); fs.renameSync(tmp, path.join(repo, "project-map", "topology.json")); // ⑥
      const tmp2 = path.join(repo, "project-map", "MAP.md." + process.pid + ".tmp");
      fs.writeFileSync(tmp2, mapMdText, "utf8"); fs.renameSync(tmp2, path.join(repo, "project-map", "MAP.md")); // ⑦
    }
    { const t3 = path.join(decDir, decisionId + ".json." + process.pid + ".tmp"); fs.writeFileSync(t3, decisionText, "utf8"); fs.renameSync(t3, path.join(decDir, decisionId + ".json")); } // ⑧(원자 — 12차 #6)
    if (isPolicy) { // ⑨
      const polDir = path.join(repo, "project-map", "policies");
      fs.mkdirSync(polDir, { recursive: true });
      const fname = policyArtifact.kind === "intent-policy" ? policyArtifact.policyId + ".json" : policyArtifact.revocationId + ".revoke.json";
      { const t4 = path.join(polDir, fname + "." + process.pid + ".tmp"); fs.writeFileSync(t4, JSON.stringify(policyArtifact.copy, null, 1), "utf8"); fs.renameSync(t4, path.join(polDir, fname)); }
    }
    if (!CL.atomicWrite(path.join(d.markers, decisionId + ".json"), JSON.stringify(marker, null, 1))) return { fail: "marker 기록 실패 — 활성 WAL 유지(recoverWal이 보충. 산출물은 기록됨 — 성공 위장 금지: 13차 #3)", keepClaim: true, reasonCode: "write-failed" }; // ⑩
    fs.renameSync(walFile, path.join(d.walComplete, decisionId + ".json")); // ⑪
    } catch (e9) { return { fail: "산출물 기록 실패(" + String(e9 && e9.message).slice(0, 80) + ") — 활성 WAL 유지(recoverWal 소관)", keepClaim: true, reasonCode: "write-failed" }; }
    // P4-3ⓐ 기준선 기록(2차 blocker② 봉합): 정본 잠금 '안'(트랜잭션 완결 후)에서 기록 — apply가 정본 잠금으로
    // 직렬화되므로 완료 순서 역전(늦은 과거 쓰기가 최신을 덮음)이 원천 차단된다. 전용 잠금은 reader 캐시(e:)
    // 경합용으로 여전히 사용(map→freshness 단방향 중첩 — 역방향 없음·교착 불가). 실패=apply 성공 불변(축 unknown 유지).
    let freshnessBaseline;
    if (!isPolicy) {
      const up = baselineUpdatesFor(livePatch, decisionId, affectedIds, outTopo);
      // up이 비어도 호출: 상시 자가 수리(저장소 vs provenance 차이)가 이번 topology 전이에서 수행된다(구조 교체 —
      // 재수집 원본은 GC 비대상 영구 정본 decisions/·수리 승인은 이번 apply가 권위 계산에 쓴 색인 스냅샷과
      // ADP 지문 결속: 5차 blocker③).
      const idxByDec = {};
      for (const pr9 of prospIdx) idxByDec[pr9.decisionId] = PM.adpHashOf(pr9);
      try { freshnessBaseline = MF.recordBaselines(repo, mapId, up, { topo: outTopo, decisionsDir: path.join(repo, "project-map", "decisions"), indexByDecision: idxByDec }); }
      catch (e) { freshnessBaseline = { ok: false, wrote: 0, skipped: 0, stale: 0, reason: "exception: " + String(e && e.message).slice(0, 60) }; }
    }
    return { done: true, decisionId, mapHashAfter, authorityHashAfter: ahAfter, freshnessBaseline };
  }); } catch (e) {
    if (!(e && e.code === "GIT_UNCERTAIN")) throw e;
    // [4-가-1] 선점 뒤 정본 잠금 안에서 저장소 키 조회 불가(구현 검증 2회차): 이 결정의 내구 산출물(수정 기록 · 완료 영수증 · 결정 파일)이 하나도 없으면
    // 선점을 되돌려 '분류됨'으로(호출자가 다시 분류·적용할 수 있게) · 하나라도 있으면 그대로 둔다(복구·완료 영수증 보충 소관 — 되돌리면 다시 적용될 수 있음).
    const durable9 = [path.join(d.wal, decisionId + ".json"), path.join(d.walComplete, decisionId + ".json"), path.join(repo, "project-map", "decisions", decisionId + ".json")].some((x) => fs.existsSync(x));
    if (!durable9) rollbackClaim();
    return { ok: false, reasonCode: "probe-uncertain", error: String(e.message || "git 조회 불가") + (durable9 ? " — 내구 산출물이 있어 선점 유지(복구 소관)" : "") };
  }
  if (!tx.ok) { rollbackClaim(); return { ok: false, reasonCode: "lock", error: "정본 잠금 실패: " + (tx.error || "") }; }
  const r = tx.result;
  if (r.fail) {
    if (r.keepClaim) return { ok: false, ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}), error: r.fail }; // 활성 WAL 유지 — claim 롤백도 하지 않음(recoverWal 소관)
    // P8: terminal 종결은 expireCode를 같은 원자 쓰기에 동봉(반환 코드 유실 대비 — 재시작 복구는 이 코드로만
    // 분기). 구현검증 1차 blocker②: 영속 실패(잠금 점유·쓰기 실패)를 무시하면 pending이 claimed로 잔존한 채
    // 호출자만 terminal을 받는다 — 실패 시 claim 롤백(classified 복원)+정직 병기: 소비자가 반환 코드로 rev
    // 전진해도 expire CAS 대상(proposed|classified)이라 규약 정합·재시도도 가능.
    if (r.terminal === "expired") {
      const tw = persistTerminalExpire(repo, mapId, patchId, r.fail, r.expireCode || null, pending.claim.token);
      if (!tw.wrote) return { ok: false, ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}), error: r.fail + " (terminal 기록 실패: " + (tw.error || "") + (tw.rolledBack ? " — claim 롤백됨[classified 복원·rev 전진 CAS 대상]" : " — claim 잔존 가능[gc·claim 사망 판정 소관]") + " · expireCode 미영속)", terminalPersisted: false, claimRolledBack: !!tw.rolledBack };
    }
    else rollbackClaim();
    return { ok: false, ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}), error: r.fail };
  }
  // §B ③ 종결(nsLock — 결과 검사: 17차 #3. durable은 완료됐으므로 실패=finalizePending 미종결로 정직 보고,
  // 재시도는 claimed 분기의 완료 영수증 판정이 보충 종결한다)
  let fin;
  try { fin = withNsLock(repo, mapId, () => { const f = pendingFileFor(repo, mapId, patchId); const pr = readJson3(f); if (pr.st !== "ok") return false; return CL.atomicWrite(f, JSON.stringify({ ...pr.data, lifecycle: "resolved", resolvedAt: new Date().toISOString() }, null, 1)); });
  } catch (e) { if (!(e && e.code === "GIT_UNCERTAIN")) throw e; fin = { ok: false }; } // [4-가-1] 종결 기록 자리 조회 불가=종결 미완(적용은 끝남 · 다음 적용이 완료 영수증으로 보충)
  const finalized = fin.ok && fin.result === true;
  return { ok: true, decisionId: r.decisionId, mapHashAfter: r.mapHashAfter, authorityHashAfter: r.authorityHashAfter, ...(r.freshnessBaseline ? { freshnessBaseline: r.freshnessBaseline } : {}), ...(finalized ? {} : { finalizePending: true, warn: "적용은 완결·pending 종결만 실패 — apply 재호출이 영수증으로 보충 종결" }) };
}

// ── recoverWal(§G — 전진만·표) ─────────────────────────────────────────────────
// WAL 합타입 공용 검증(16차 #1·#3 — 복구·abort가 같은 신뢰 경계 사용. 예외=오류 문자열로 변환).
function validateWalV2(w, fname) {
  try {
    if (!w || w.schema !== "map-wal-v2" || !w.decision || !w.expectedDecisionFileAfterHash || !w.expectedMarker) return "필수 필드 누락";
    if (w.transactionKind !== "topology" && w.transactionKind !== "policy") return "transactionKind 합타입 위반";
    if (!w.patch || PM.validatePatchV2(w.patch).length) return "patch 사본 위반";
    if ((w.transactionKind === "policy") !== PM.isPolicyOpV2(w.patch.operation)) return "transactionKind↔operation 불일치(17차 #1 — 양방향 동치)";
    { const lo = w.localOrigin; // 합타입 내용 검증(18차 #4)
      const loOk = lo && typeof lo === "object" && ((lo.kind === "git" && typeof lo.worktreeReal === "string" && lo.worktreeReal && typeof lo.gitCommonReal === "string") || (lo.kind === "historyless" && typeof lo.rootReal === "string" && lo.rootReal));
      if (!loOk) return "localOrigin 합타입 위반(C-4)"; }
    { const iv = w.inverse;
      // P2 WAL 스키마는 recovery inverse만 승인(20차 #1): 이 파이프라인의 생산자(applyPatch)는 recovery만
      // 기록한다 — patch inverse를 '허용 키 검사'로 열어두면 실행 불가 payload가 자기완결 WAL로 승인되는
      // 통로가 된다. patch inverse는 미래 생산자가 op별 validator·forward→inverse 허용표와 함께 도입(C-4).
      const ivOk = iv && typeof iv === "object" && iv.kind === "recovery" && typeof iv.ref === "string" && !!iv.ref && typeof iv.note === "string";
      if (!ivOk) return "inverse 합타입 위반(P2=recovery{ref,note}만 — patch inverse는 생산자·validator 동반 도입 전 불허·20차 #1)"; }

    if (PM.validatePatchBasis(w.basis).length) return "basis 위반";
    if (fname !== undefined && fname !== String(w.decision.decisionId) + ".json") return "파일명≠decisionId";
    if (PM.validateDecisionAny(w.decision).length) return "decision 사본 위반"; // P4 dual
    if (w.transactionKind === "topology") {
      if (w.policyArtifact !== undefined && w.policyArtifact !== null) return "topology WAL에 policyArtifact 금지(16차 #1)";
      if (!/^[0-9a-f]{40}$/.test(String(w.topologyBeforeHash)) || !/^[0-9a-f]{40}$/.test(String(w.expectedTopologyAfterHash)) || !/^[0-9a-f]{40}$/.test(String(w.expectedMapMdAfterHash))) return "topology WAL 지문 위반";
      if (!(w.snapshotRef && typeof w.snapshotRef.path === "string" && /^[0-9a-f]{40}$/.test(String(w.snapshotRef.contentHash)))) return "snapshotRef 합타입 위반";
      if (!/^[0-9a-f]{40}$/.test(String(w.mapMdBeforeHash))) return "mapMdBeforeHash 위반";
    } else {
      if (!/^[0-9a-f]{40}$/.test(String(w.topologyHashInvariant)) || !/^[0-9a-f]{40}$/.test(String(w.mapMdHashInvariant))) return "policy WAL invariant 위반";
      if (!w.policyArtifact || typeof w.policyArtifact !== "object") return "policy WAL policyArtifact 필수";
      if (w.snapshotRef !== undefined) return "policy WAL에 snapshotRef 금지(C-4 — 17차 #1)";
      if (!/^[0-9a-f]{40}$/.test(String(w.baselinePolicyFrontierHash)) || !/^[0-9a-f]{40}$/.test(String(w.expectedPolicyFrontierHashAfter)) || !/^[0-9a-f]{40}$/.test(String(w.expectedDecisionContextHashAfter))) return "policy WAL frontier/context 해시 필수(C-4)";
      if (PM.decisionContextHashOf(w.expectedAuthorityHashAfter, w.expectedPolicyFrontierHashAfter) !== w.expectedDecisionContextHashAfter) return "expectedDecisionContextHashAfter 재계산 불일치(DAG 결속 — 17차 #2)";
    }
    // 해시 DAG·audit 결속(17차 #2): top-level expected와 decision audit의 동일성+권위 해시 재계산
    const au = w.decision.audit || {};
    if (w.transactionKind === "topology") {
      if (w.topologyBeforeHash !== au.topologyBeforeHash) return "topologyBeforeHash≠audit(결속 위반)";
      if (w.expectedTopologyAfterHash !== au.topologyAfterHash || au.topologyAfterHash !== au.expectedMapHashAfter) return "expectedTopologyAfterHash≠audit(결속 위반)";
      if (w.expectedMapMdAfterHash !== au.mapMdAfterHash) return "expectedMapMdAfterHash≠audit(결속 위반)";
      if (PM.authorityHashOf(w.expectedTopologyAfterHash, w.expectedDecisionIndexHashAfter) !== w.expectedAuthorityHashAfter) return "expectedAuthorityHashAfter 재계산 불일치(DAG)";
    } else {
      if (w.topologyHashInvariant !== au.topologyBeforeHash || au.topologyBeforeHash !== au.topologyAfterHash) return "policy invariant≠audit(결속 위반)";
      if (w.mapMdHashInvariant !== au.mapMdAfterHash) return "policy mapMdHashInvariant≠audit(결속 위반 — 18차 #3)";
      if (w.expectedDecisionIndexHashAfter !== w.baselineDecisionIndexHash) return "정책 WAL의 DIH 변경(정책은 구조 권위 밖 — 색인 불변이어야: 18차 #3)";
      if (PM.authorityHashOf(w.topologyHashInvariant, w.expectedDecisionIndexHashAfter) !== w.expectedAuthorityHashAfter) return "policy expectedAuthorityHashAfter 재계산 불일치";
    }
    if (w.expectedAuthorityHashAfter !== au.authorityHashAfter) return "expectedAuthorityHashAfter≠audit(결속 위반)";
    if (!/^[0-9a-f]{40}$/.test(String(w.baselineDecisionIndexHash)) || !/^[0-9a-f]{40}$/.test(String(w.expectedDecisionIndexHashAfter)) || !/^[0-9a-f]{40}$/.test(String(w.expectedAuthorityHashAfter))) return "색인 지문 위반";
    if (w.policyArtifact) {
      const pa = w.policyArtifact;
      if (pa.kind !== "intent-policy" && pa.kind !== "policy-revocation") return "policyArtifact kind 위반";
      const wantId = pa.kind === "intent-policy" ? pa.policyId : pa.revocationId;
      if (!UUID_RE.test(String(wantId))) return "policyArtifact id 위반(경로 주입 차단)";
      if (!pa.copy || typeof pa.copy !== "object" || Array.isArray(pa.copy)) return "policyArtifact copy 스키마 위반(해시 전 선검사 — 16차 #1)";
      const src2 = pa.kind === "intent-policy" ? (w.patch.payload || {}).policy : (w.patch.payload || {}).revocation;
      if (PM.canonicalJsonOf(pa.copy) !== PM.canonicalJsonOf(src2)) return "policyArtifact copy≠patch.payload(결속 위반)";
      if (pa.expectedFileHash !== sha1(JSON.stringify(pa.copy, null, 1))) return "policyArtifact.expectedFileHash 재계산 불일치";
    }
    if (PM.canonicalJsonOf(w.patch) !== PM.canonicalJsonOf(w.decision.patch)) return "w.patch≠decision.patch(분리 위조)";
    if (w.patchId !== w.patch.patchId || w.decision.patchId !== w.patch.patchId) return "patchId 삼중 결속 위반";
    if (w.opHash !== PM.opHashOf(w.patch) || w.decision.opHash !== w.opHash) return "opHash 재계산 결속 위반";
    if (PM.canonicalJsonOf(w.basis) !== PM.canonicalJsonOf(w.patch.basis)) return "basis≠patch.basis";
    if (PM.canonicalJsonOf(w.readSet) !== PM.canonicalJsonOf(w.patch.readSet)) return "readSet≠patch.readSet";
    if (w.expectedDecisionFileAfterHash !== sha1(JSON.stringify(w.decision, null, 1))) return "expectedDecisionFileAfterHash 재계산 불일치(거짓 지문)";
    if (w.expectedMarker.decisionId !== w.decision.decisionId || w.expectedMarker.decisionFileAfterHash !== w.expectedDecisionFileAfterHash) return "expectedMarker 결속 위반";
    if (w.policyArtifact) {
      const em = w.expectedMarker.policyArtifact;
      const wantId = w.policyArtifact.kind === "intent-policy" ? w.policyArtifact.policyId : w.policyArtifact.revocationId;
      if (!em || em.kind !== w.policyArtifact.kind || em.id !== wantId || em.fileAfterHash !== w.policyArtifact.expectedFileHash) return "expectedMarker.policyArtifact 결속 위반";
    } else if (w.expectedMarker.policyArtifact !== null) return "비정책 WAL의 marker에 policyArtifact 존재";
    return null;
  } catch (e) { return "WAL 검증 중 예외(" + String(e && e.message).slice(0, 80) + ") — conflict"; }
}
// ── 임시 파일 청소(보강 후속 묶음 2026-09-18) ────────────────────────────────
// 정본 쓰기는 project-map/<이름>.<pid>.tmp 에 쓴 뒤 이름을 바꾼다. 그 사이 실행기가 죽거나 이름 바꾸기가 막히면
// 임시 파일이 남는다(2026-09-17 실사고: topology.json.17696.tmp). 죽은 pid 의 것만 지우고, 살아 있는 pid 는
// 쓰는 중일 수 있어 두되 나이 상한(기본 30분 — pid 재사용 대비)을 넘기면 지운다. 복구(recoverWal) 때 정본 잠금 아래에서 돈다.
const STALE_TMP_RE = /\.(\d+)\.tmp$/;
// [4-가-1 ④] opts.onlyCanonical: 하네스가 쓰는 정본 두 파일(topology.json · MAP.md)의 임시 꼴만 정리 — 프로그램이 부르는 복구용.
// 사람이 부르는 복구 명령(scope-map recover)은 지금처럼 '.<숫자>.tmp' 전부(주인 끝남 또는 오래됨)를 정리한다.
const CANONICAL_TMP_RE = /^(?:topology\.json|MAP\.md)\.(\d+)\.tmp$/;
function sweepStaleTmp(repo, opts = {}) {
  // opts.onlyPids(Set): 그 번호의 프로그램이 쓴 임시 꼴만(복구 중인 수정 기록의 선점 주인 — 소유 확인 · 구현 검증 1회차 [주의])
  const dir = path.join(repo, "project-map");
  const maxAgeMs = Number.isFinite(opts.maxAgeMs) && opts.maxAgeMs >= 0 ? opts.maxAgeMs : 30 * 60000;
  const now = Date.now();
  const removed = [], kept = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return { removed, kept }; }
  for (const n of names) {
    const m = (opts.onlyCanonical ? CANONICAL_TMP_RE : STALE_TMP_RE).exec(n);
    if (!m) continue;
    const pid = Number(m[1]);
    if (opts.onlyPids && !opts.onlyPids.has(pid)) continue;
    const f = path.join(dir, n);
    let age = 0;
    try { age = now - fs.statSync(f).mtimeMs; } catch { continue; }
    const alive = pid === process.pid || (() => { try { process.kill(pid, 0); return true; } catch (e) { return !(e && e.code === "ESRCH"); } })();
    if (alive && age < maxAgeMs) { kept.push(n); continue; }
    try { fs.rmSync(f, { force: true }); removed.push(n); } catch { kept.push(n); }
  }
  return { removed, kept };
}
// [4-가-1 ③] 결과 행에 성질 칸(kind): 충돌·거부 행은 'transient'(잠금·판독·쓰기 실패·git 조회 불가 — 다음에 다시) 또는 'conflict'(형식 위반·변조·순서 위반·
// 외부 유입·재적용 불일치 — 실제 충돌). 자동 경로는 이 칸으로만 판정한다(이유 문장을 대조하지 않음). opts.sweep="broad" 는 사람 명령 전용(④).
function recoverWal(repo, mapId, opts) { return withNsPinned(repo, () => recoverWalPinned(repo, mapId, opts)); } // [4-가-1] 저장소 키 고정
function recoverWalPinned(repo, mapId, opts) {
  const o = opts || {};
  const lk = MR.withMapLock(repo, () => recoverWalInLock(repo, mapId, o));
  if (!lk.ok) return [{ decisionId: "-", verdict: "conflict", kind: "transient", code: "map-lock", reason: "정본 잠금 실패" + (lk.error ? "(" + String(lk.error).slice(0, 120) + ")" : "") }];
  return (lk.result || []).map((r) => (r && (r.verdict === "conflict" || r.verdict === "hard-reject") && !r.kind ? { ...r, kind: "conflict" } : r));
}
// 적용 전(정본 지도=수정 전) 상태의 MAP.md 가 그 지도에서 만든 문서 그대로인가 — 줄 끝만 다른 것(git 이 다시 쓴 파일)은 사람이 고친 글이 아니다.
const mapMdIsViewOf = (m3, topo) => m3.st === "ok" && PM.mapMdMatches(m3.raw.replace(/\r\n/g, "\n"), topo);
function recoverWalInLock(repo, mapId, opts) {
  const o = opts || {};
  { const pv = nsPinCheck(repo); if (pv !== "ok") return [{ decisionId: "-", verdict: "conflict", kind: "transient", ...(pv === "uncertain" ? { code: "git-uncertain" } : {}), reason: pv === "uncertain" ? "git 조회 불가(작업 기록 폴더 재확인) — 다음에 다시" : "작업 갈래가 바뀜(작업 기록 폴더 재확인) — 다음에 다시" }]; } // [4-가-1] 잠금 안 재확인
  const d = ensureDirs(repo, mapId);
  const out = [];
  // [4-가-1 ④] 프로그램 복구는 '그 수정 기록 소유가 확인된' 임시 파일만: 활성 기록마다 그 기록을 선점한 대기 항목의 주인 번호(claim.pid)를 모아,
  // 그 번호로 정본 두 파일(topology.json · MAP.md)에 쓴 임시 꼴만 정리(주인 끝남 또는 오래됨 조건 그대로). 주인을 못 찾은 임시 파일은 남긴다(무해 — 사람 명령이 넓게 정리).
  try {
    let opt9 = {};
    if (o.sweep !== "broad") {
      const walIds9 = new Set(listJson(d.wal).map((x) => x.replace(/\.json$/, "")));
      const owners9 = new Set();
      if (walIds9.size) for (const pf of listJson(d.pending)) { const pr9 = readJson3(path.join(d.pending, pf)); if (pr9.st === "ok" && pr9.data.lifecycle === "claimed" && pr9.data.claim && walIds9.has(pr9.data.claim.decisionId) && Number.isInteger(pr9.data.claim.pid)) owners9.add(pr9.data.claim.pid); }
      opt9 = { onlyCanonical: true, onlyPids: owners9 };
    }
    sweepStaleTmp(repo, opt9);
  } catch { /* 청소 실패는 복구를 막지 않는다 */ }
  let walFiles9;
  try { walFiles9 = listJson(d.wal); } catch (e) { return [{ decisionId: "-", verdict: "conflict", kind: "transient", reason: "WAL 서랍 판독 불가(" + String(e && e.code || "error") + ") — 다음에 다시" }]; } // [4-가-1] 서랍 열거 일시 실패=저장소 전체 일시 행
  for (const f of walFiles9) {
    const wf = path.join(d.wal, f);
    const wr = readJson3(wf);
    if (wr.st !== "ok") { out.push({ decisionId: f.replace(/\.json$/, ""), verdict: "conflict", ...(wr.st === "unreadable" ? { kind: "transient" } : {}), reason: "WAL " + wr.st + "(fail-closed)" }); continue; }
    const w = wr.data;
    const walShapeErr = validateWalV2(w, f);
    if (walShapeErr) { out.push({ decisionId: f.replace(/\.json$/, ""), verdict: "conflict", reason: "WAL 스키마 위반: " + walShapeErr }); continue; }
    const did = w.decision.decisionId;
    if (f !== did + ".json" || PM.validateDecisionAny(w.decision).length) { out.push({ decisionId: f.replace(/\.json$/, ""), verdict: "conflict", reason: "WAL decision 사본 위반(파일명/스키마)" }); continue; } // 경로 주입 차단(12차 #7)
    // 선행 ⓐ hard boundary(항상)
    const gxR = gitInfoEx(repo); // [4-가-1] git·기원 조회 불가=일시(되돌릴 수 없는 거부로 가지 않음)
    if (gxR.st === "uncertain") { out.push({ decisionId: did, verdict: "conflict", kind: "transient", code: "git-uncertain", reason: "git 조회 불가 — 다음에 다시" }); continue; }
    const oxR = localOriginForEx(repo, gxR);
    if (oxR.st !== "ok") { out.push({ decisionId: did, verdict: "conflict", kind: "transient", code: "git-uncertain", reason: "작업 폴더 기원 조회 불가 — 다음에 다시" }); continue; }
    if (PM.canonicalJsonOf(oxR.origin) !== PM.canonicalJsonOf(w.localOrigin)) { out.push({ decisionId: did, verdict: "hard-reject", reason: "localOrigin 불일치(cross-worktree 복구 금지)" }); continue; }
    const gi = gxR.st === "ok" ? gxR.info : null;
    if (w.basis.kind === "git" && gi) { // 상시 hard boundary(13차 #4 — 설계 §G ⓐ)
      if (w.basis.ref.type === "branch" && gi.branch !== w.basis.ref.name) { out.push({ decisionId: did, verdict: "hard-reject", reason: "branch 이탈" }); continue; }
      if (w.basis.ref.type === "detached" && (gi.branch !== null || gi.head !== w.basis.ref.head)) { out.push({ decisionId: did, verdict: "hard-reject", reason: "detached identity 이탈" }); continue; }
      if (gi.head !== w.basis.baseHead) {
        const ancR = gi.isAncestor(w.basis.baseHead);
        if (ancR === null) { out.push({ decisionId: did, verdict: "conflict", kind: "transient", code: "git-uncertain", reason: "git 조상 조회 불가 — 다음에 다시" }); continue; }
        if (!ancR) { out.push({ decisionId: did, verdict: "hard-reject", reason: "non-ancestor(reset/rebase)" }); continue; }
      }
    }
    const rt = MR.readTopoExFor(repo);
    if (rt.st !== "ok") { out.push({ decisionId: did, verdict: "conflict", ...(rt.st === "unreadable" ? { kind: "transient" } : {}), reason: "topology " + rt.st + " — recoverCorruption 안내" }); continue; }
    const T = PM.mapHashOf(rt.topo);
    const M3 = fileSha3(path.join(repo, "project-map", "MAP.md"));
    const decFile = path.join(repo, "project-map", "decisions", did + ".json");
    const D3 = fileSha3(decFile);
    const mkR = readJson3(path.join(d.markers, did + ".json"));
    if (M3.st === "unreadable" || D3.st === "unreadable" || mkR.st === "unreadable") { out.push({ decisionId: did, verdict: "conflict", kind: "transient", reason: "산출물 판독 불가(fail-closed — 14차 #3)" }); continue; }
    if (mkR.st === "invalid") { out.push({ decisionId: did, verdict: "conflict", reason: "산출물 손상(marker 형식 — fail-closed)" }); continue; }
    const M = M3.st === "ok" ? M3.hash : null;
    const D = D3.st === "ok" ? D3.hash : null;
    const K = mkR.st === "ok" ? mkR.data : null;
    const kMatches = K && PM.canonicalJsonOf(K) === PM.canonicalJsonOf(w.expectedMarker); // 전체 합타입 대조(12차 #7)
    const pfFile3 = null; void pfFile3;
    const pol = w.transactionKind === "policy" || w.policyArtifact ? true : false;
    const polFile = w.policyArtifact ? path.join(repo, "project-map", "policies", w.policyArtifact.kind === "intent-policy" ? w.policyArtifact.policyId + ".json" : w.policyArtifact.revocationId + ".revoke.json") : null;
    const Pf3 = polFile ? fileSha3(polFile) : { st: "absent" };
    if (Pf3.st === "unreadable") { out.push({ decisionId: did, verdict: "conflict", kind: "transient", reason: "policy 파일 판독 불가(fail-closed)" }); continue; }
    const Pf = Pf3.st === "ok" ? Pf3.hash : null;
    let topoAfterForBaseline = rt.topo; // t5만 재적용 결과로 교체(그 외 표 상태는 디스크가 이미 후상태)
    const finish = (steps) => {
      try { for (const s of steps) s(); } catch (e) { out.push({ decisionId: did, verdict: "conflict", kind: "transient", reason: "복구 쓰기 실패: " + (e && e.message) }); return; }
      fs.renameSync(wf, path.join(d.walComplete, did + ".json"));
      out.push({ decisionId: did, verdict: "recovered", reason: "roll-forward 완결" });
      // P4-3ⓐ: 복구=그 decisionId를 생성한 apply 전이의 완결 — v3 topology만 기준선 기록(구 v2=주입 gating과
      // 동일 경계). 정본 잠금 안이라 apply 경로와 같은 직렬화·실패해도 복구 결과 불변(축 unknown 유지).
      if (w.transactionKind === "topology" && w.decision.schema === "map-decision-v3") {
        const up9 = baselineUpdatesFor(w.patch, did, w.decision.affectedIds, topoAfterForBaseline);
        // 수리 결속용 색인: writeD 직후의 검증된 색인(정본 잠금 안 — apply 경로의 스냅샷 결속과 동형).
        const idx9 = decisionIndexFor(repo, mapId);
        const idxByDec9 = {};
        if (idx9.st === "ok") for (const pr9 of idx9.projections) idxByDec9[pr9.decisionId] = PM.adpHashOf(pr9);
        try { MF.recordBaselines(repo, mapId, up9, { topo: topoAfterForBaseline, decisionsDir: path.join(repo, "project-map", "decisions"), ...(idx9.st === "ok" ? { indexByDecision: idxByDec9 } : {}) }); }
        catch { /* 예외여도 누락은 상시 자가 수리가 다음 topology 전이에서 재유도 */ }
      }
    };
    const writeD = () => { fs.mkdirSync(path.dirname(decFile), { recursive: true }); const t7 = decFile + "." + process.pid + ".tmp"; fs.writeFileSync(t7, JSON.stringify(w.decision, null, 1), "utf8"); fs.renameSync(t7, decFile); };
    const writeP = () => { if (w.policyArtifact) { const pd = path.join(repo, "project-map", "policies"); fs.mkdirSync(pd, { recursive: true }); const t8 = polFile + "." + process.pid + ".tmp"; fs.writeFileSync(t8, JSON.stringify(w.policyArtifact.copy, null, 1), "utf8"); fs.renameSync(t8, polFile); } };
    const writeK = () => { if (!CL.atomicWrite(path.join(d.markers, did + ".json"), JSON.stringify(w.expectedMarker, null, 1))) throw new Error("marker 기록 실패"); };
    const writeM = () => { const t2 = path.join(repo, "project-map", "MAP.md." + process.pid + ".tmp"); const txt = renderMapMdForExpected(rt.topo, w.expectedMapMdAfterHash); fs.writeFileSync(t2, txt, "utf8"); fs.renameSync(t2, path.join(repo, "project-map", "MAP.md")); };
    if (w.transactionKind === "policy") {
      // 정책 표(p0~p8)
      if (T !== w.topologyHashInvariant) { out.push({ decisionId: did, verdict: "conflict", reason: "p0: topology 불변 조건 위반" }); continue; }
      if (M !== w.mapMdHashInvariant) { out.push({ decisionId: did, verdict: "conflict", reason: "p0: MAP.md 불변 조건 위반" }); continue; }
      if (D && D !== w.expectedDecisionFileAfterHash) { out.push({ decisionId: did, verdict: "conflict", reason: "p1: decision 변조" }); continue; }
      if (Pf && w.policyArtifact && Pf !== w.policyArtifact.expectedFileHash) { out.push({ decisionId: did, verdict: "conflict", reason: "p1: policy 변조" }); continue; }
      if (K && (!D || !Pf)) { out.push({ decisionId: did, verdict: "conflict", reason: "p2: marker 고아" }); continue; }
      if (!D && !Pf && !K) { // p3: frontier read-set 재검사(13차 #2 — 외부 정책 유입 감지)
        const ps3 = policyStateFor(repo, mapId);
        if (ps3.st !== "ok" && ps3.transient) { out.push({ decisionId: did, verdict: "conflict", kind: "transient", reason: "p3: 정책 상태 지금 못 읽음 — 다음에 다시" }); continue; } // [4-가-1]
        if (ps3.st !== "ok" || ps3.pfh !== w.baselinePolicyFrontierHash) { out.push({ decisionId: did, verdict: "conflict", reason: "p3: frontier가 baseline과 다름(외부 유입) — abort 후 새 prepare" }); continue; }
        finish([writeD, writeP, writeK]); continue;
      }
      if (!D && Pf) { out.push({ decisionId: did, verdict: "conflict", reason: "p4: 순서 위반(D 전 Pf)" }); continue; }
      if (D && !Pf) { // p5: baseline F 확인(12차 #7 — 외부 정책 유입 감지)
        const ps5 = policyStateFor(repo, mapId);
        if (ps5.st !== "ok") { out.push({ decisionId: did, verdict: "conflict", ...(ps5.transient ? { kind: "transient" } : {}), reason: "p5: 정책 상태 판독 실패(" + ps5.error + ")" }); continue; } // 지금 못 읽음=일시 · 손상=충돌
        if (ps5.pfh !== w.baselinePolicyFrontierHash) { out.push({ decisionId: did, verdict: "conflict", reason: "p5: frontier가 baseline과 다름(외부 유입) — read-set 재검사 필요(수동)" }); continue; }
        finish([writeP, writeK]); continue;
      }
      if (D && Pf && !K) { finish([writeK]); continue; } // p7
      if (K && !kMatches) { out.push({ decisionId: did, verdict: "conflict", reason: "p2: marker 불일치(합타입 대조 — 13차 #2)" }); continue; }
      finish([]); continue; // p8 complete — 이동 보충
    }
    // topology 표(t1~t14)
    if (D && D !== w.expectedDecisionFileAfterHash) { out.push({ decisionId: did, verdict: "conflict", reason: "t1: decision 변조" }); continue; }
    if (K && (!kMatches || !D || M !== w.expectedMapMdAfterHash)) { out.push({ decisionId: did, verdict: "conflict", reason: "t3: marker 고아/불일치/선행 파손" }); continue; }
    if (T === w.topologyBeforeHash) {
      if (D || K) { out.push({ decisionId: did, verdict: "conflict", reason: "t4: 적용 전 산출물 존재(변조)" }); continue; }
      // t5x: 중단 사이 MAP.md 수동 편집 — t7x 와 같은 규칙(자동 덮어쓰기 금지). 이 수정은 아직 MAP.md 를 쓰지 않았으므로 적용 전 지문·부재·이번 결과·생성 문서 그대로가 아니면 사람이 고친 글이다.
      if (M !== null && M !== w.mapMdBeforeHash && M !== w.expectedMapMdAfterHash && !mapMdIsViewOf(M3, rt.topo)) { out.push({ decisionId: did, verdict: "conflict", reason: "t5x: 중단 사이 MAP 수동 편집 — 덮어쓰지 않음" }); continue; }
      { // t5 전진(12차 #7 — §G ⓑ): basis·read-set 보존이면 ⑥부터 roll-forward(적용기 재실행은 결정론)
        const idx5 = decisionIndexFor(repo, mapId);
        const pol5 = policyStateFor(repo, mapId);
        const bad5 = [idx5, pol5].filter((x) => x.st === "error"); // 지금 못 읽음=일시 · 하나라도 손상이면 충돌(되풀이해도 풀리지 않음)
        if (bad5.length) { const hard5 = bad5.find((x) => !x.transient); out.push({ decisionId: did, verdict: "conflict", ...(hard5 ? {} : { kind: "transient" }), reason: "t5: 상태 판독 실패(" + (hard5 || bad5[0]).error + ")" }); continue; }
        const ctx5 = { idx: idx5, pol: pol5, gitEx: gxR, git: gi, repoRoot: repo, fileHashOf: (ref) => fileSha(path.isAbsolute(ref) ? ref : path.join(repo, ref)), fileHash3Of: (ref) => evidenceSha3(path.isAbsolute(ref) ? ref : path.join(repo, ref)) };
        const cas5 = casCheck(repo, w.patch, rt.topo, ctx5, w.localOrigin);
        if (cas5.disposition === "uncertain") { out.push({ decisionId: did, verdict: "conflict", kind: "transient", reason: "t5: " + cas5.reason + " — 다음에 다시" }); continue; } // [4-가-1] 못 읽음·조회 불가≠근거 파손(취소 권고로 가지 않음)
        if (cas5.disposition === "hard-reject") { out.push({ decisionId: did, verdict: "hard-reject", reason: "t5: " + cas5.reason }); continue; }
        if (cas5.disposition === "stale-expired") { out.push({ decisionId: did, verdict: "stale-expired", reason: "t5: read-set 파손 — abort 권고" }); continue; }
        if (cas5.disposition === "rebase") { out.push({ decisionId: did, verdict: "not-started", reason: "t5: 기반 전진 — WAL expected가 낡음: abort 후 새 prepare" }); continue; }
        const ap5 = PM.applyOperationV2(rt.topo, w.patch);
        // P4: 재적용 결정론 — apply 경로와 동일하게 생존 changedIds에 WAL decision의 {basis, decisionId}를
        // 주입한 뒤 expected와 대조한다. 단 '구 v2 WAL'은 주입 없이 기록된 expected 해시라 주입하면 영구
        // 불일치(1차 blocker② — 업그레이드 직전 중단된 정상 v2 WAL 보존): v3 decision일 때만 주입.
        if (!ap5.errors.length && w.decision && w.decision.schema === "map-decision-v3") {
          for (const cid5 of [...new Set(ap5.changedIds || [])]) {
            const ent5 = (ap5.topo.nodes || []).find((x) => x && x.id === cid5) || (ap5.topo.edges || []).find((x) => x && x.id === cid5);
            if (ent5) ent5.provenance = { basis: w.decision.verification, decisionId: did };
          }
        }
        if (ap5.errors.length || PM.mapHashOf(ap5.topo) !== w.expectedTopologyAfterHash) { out.push({ decisionId: did, verdict: "conflict", reason: "t5: 재적용 결과가 expected와 불일치" }); continue; }
        topoAfterForBaseline = ap5.topo; // P4-3ⓐ: t5의 후상태
        const topoText5 = PM.canonicalSerialize(ap5.topo);
        const tmp5 = path.join(repo, "project-map", "topology.json." + process.pid + ".tmp");
        fs.writeFileSync(tmp5, topoText5, "utf8"); fs.renameSync(tmp5, path.join(repo, "project-map", "topology.json"));
        const md5 = renderMapMdForExpected(ap5.topo, w.expectedMapMdAfterHash); // [E10]
        const tmp6 = path.join(repo, "project-map", "MAP.md." + process.pid + ".tmp");
        fs.writeFileSync(tmp6, md5, "utf8"); fs.renameSync(tmp6, path.join(repo, "project-map", "MAP.md"));
        finish([writeD, writeP, writeK]); continue;
      }
    }
    if (T !== w.expectedTopologyAfterHash) { out.push({ decisionId: did, verdict: "conflict", reason: "t14: 기반 이탈 — recoverCorruption 안내" }); continue; }
    { // t6 선행(14차 #1 — T=after 전체·D 유무 무관): 현재 유효 색인의 '이번 제외분'=baseline 필수
      const idx6 = decisionIndexFor(repo, mapId);
      if (idx6.st === "error") { out.push({ decisionId: did, verdict: "conflict", ...(idx6.transient ? { kind: "transient" } : {}), reason: "t6: 색인 판독 실패" }); continue; } // [4-가-1] 지금 못 읽음=일시
      const curDih = PM.decisionIndexHashOf((idx6.st === "ok" ? idx6.projections : []).filter((x) => x.decisionId !== did).map(PM.adpHashOf));
      if (curDih !== w.baselineDecisionIndexHash) { out.push({ decisionId: did, verdict: "conflict", reason: "t6: 색인 외부 개입(baseline 불일치 — 권위 오염 차단)" }); continue; }
    }
    if (!D) {
      if (M === w.expectedMapMdAfterHash) { finish([writeD, writeK]); continue; } // t8 ①
      if (M === w.mapMdBeforeHash || M === null) { finish([writeM, writeD, writeK]); continue; } // t7 ⓪
      out.push({ decisionId: did, verdict: "conflict", reason: "t7x: 중단 사이 MAP 수동 편집(혼합)" }); continue;
    }
    if (M !== w.expectedMapMdAfterHash) { out.push({ decisionId: did, verdict: "conflict", reason: "t9: D 이후 MAP 혼합" }); continue; }
    if (!K) { finish([writeK]); continue; } // t12 ②
    finish([]); continue; // t13 complete 이동 보충
  }
  return out;
}
function abortWal(repo, mapId, decisionId) { return withNsPinned(repo, () => abortWalPinned(repo, mapId, decisionId)); } // [4-가-1] 저장소 키 고정
function abortWalPinned(repo, mapId, decisionId) {
  const lk = MR.withMapLock(repo, () => abortWalInLock(repo, mapId, decisionId));
  if (!lk.ok) return { ok: false, transient: true, code: "map-lock", error: "정본 잠금 실패" }; // [4-가-1] 일시 표지(소비자는 보류 저장 없이 재시도)
  return lk.result;
}
function abortWalInLock(repo, mapId, decisionId) {
  { const pv = nsPinCheck(repo); if (pv !== "ok") return { ok: false, transient: true, ...(pv === "uncertain" ? { code: "git-uncertain" } : {}), error: pv === "uncertain" ? "git 조회 불가(작업 기록 폴더 재확인) — 다음에 다시" : "작업 갈래가 바뀜(작업 기록 폴더 재확인) — 다음에 다시" }; } // [4-가-1] 잠금 안 재확인
  const d = ensureDirs(repo, mapId);
  const wf = path.join(d.wal, decisionId + ".json");
  const wr = readJson3(wf);
  if (wr.st !== "ok") return { ok: false, ...(wr.st === "unreadable" ? { transient: true } : {}), error: "활성 WAL 없음/판독 불가(" + wr.st + ")" }; // [4-가-1] 지금 못 읽음=일시
  const w = wr.data;
  { const we = validateWalV2(w, decisionId + ".json"); if (we) return { ok: false, error: "WAL 위반(" + we + ") — abort 불가(복구·abort 동일 신뢰 경계: 16차 #3)" }; }
  const rt = MR.readTopoExFor(repo);
  const T = rt.st === "ok" ? PM.mapHashOf(rt.topo) : null;
  if (T === null) return { ok: false, ...(rt.st === "unreadable" ? { transient: true } : {}), error: "topology 판독 불가 — abort 불가(fail-closed)" };
  // 3분기 판독(15차 #3): invalid/unreadable=무조건 거부(ENOENT만 부재 인정)
  const D3 = fileSha3(path.join(repo, "project-map", "decisions", decisionId + ".json"));
  const Pf3 = w.policyArtifact ? fileSha3(path.join(repo, "project-map", "policies", w.policyArtifact.kind === "intent-policy" ? w.policyArtifact.policyId + ".json" : w.policyArtifact.revocationId + ".revoke.json")) : { st: "absent" };
  const M3 = fileSha3(path.join(repo, "project-map", "MAP.md"));
  const mk3 = readJson3(path.join(d.markers, decisionId + ".json"));
  if (D3.st === "unreadable" || Pf3.st === "unreadable" || M3.st === "unreadable" || mk3.st === "unreadable" || mk3.st === "invalid") return { ok: false, ...(mk3.st !== "invalid" ? { transient: true } : {}), error: "산출물 판독 불가/손상 — abort 거부(fail-closed·15차 #3)" };
  const Mab = M3.st === "ok" ? M3.hash : null;
  const preM = w.transactionKind === "policy" ? (Mab === w.mapMdHashInvariant) : (Mab === w.mapMdBeforeHash || Mab === null || mapMdIsViewOf(M3, rt.topo)); // 취소는 MAP.md 를 건드리지 않음 — 줄 끝만 바뀐 생성 문서까지 허용(복구 t5x 와 같은 판정)
  const idxAb = decisionIndexFor(repo, mapId);
  if (idxAb.st === "error" && idxAb.transient) return { ok: false, transient: true, error: "결정 색인 판독 일시 실패 — 다음에 다시" }; // [4-가-1]
  const dihAb = PM.decisionIndexHashOf((idxAb.st === "ok" ? idxAb.projections : []).filter((x) => x.decisionId !== decisionId).map(PM.adpHashOf));
  const pre = (w.transactionKind === "policy" ? (T === w.topologyHashInvariant) : (T === w.topologyBeforeHash)) && preM && idxAb.st !== "error" && dihAb === w.baselineDecisionIndexHash;
  if (!pre || D3.st !== "absent" || Pf3.st !== "absent" || mk3.st !== "absent") return { ok: false, error: "abort 불가 — pre-apply 상태가 아니거나 산출물 존재(§F 조건)" };
  try { fs.renameSync(wf, path.join(d.walAborted, decisionId + ".json")); }
  catch (e) { return { ok: false, ...(e && e.code === "ENOENT" ? {} : { transient: true }), error: "WAL 보관 이동 실패(" + String(e && e.code || "error") + ")" }; } // [4-가-1] 예외 대신 결과(일시면 다음에 다시)
  return { ok: true };
}

// ── [4-가-2 ①] 시작 관문 자가 복구 — 끝나지 않은 수정 기록(활성 WAL)을 자동 실행의 시작에서 스스로 정리한다 ──────────
// 지도마다 recoverWal 한 번: 마저 적용 완결=계속 · 근거 파손(확인된 불일치)·시작 전=취소(abortWal — 적용 전 상태에서만) 뒤 계속 ·
// 일시(잠금·판독·쓰기·git 조회 불가)=다음 실행에서 다시 · 실제 충돌(변조·갈래 이탈·형식 위반)=사람 몫.
// 복구 판정과 취소 사이에 잠금이 풀리므로, 결과는 처리 뒤 '지금 남아 있는 기록'으로만 정한다(다른 실행이 먼저 정산했으면 해소).
// 부르는 자리는 떨어진 실행 안이면서 정본 잠금을 쥐지 않은 곳만(자동 보강 실행 시작 · 지도 준비 자식의 시작 관문) — 안에서 정본 잠금을 잡는다.
// 반환 { st: "clear"|"transient"|"conflict", actions:[{decisionId, did:"recovered"|"aborted", why}] · 남았으면 code(화면·기록의 멈춤 사유와 같은 이름)·reason }
function settleActiveWal(repo) {
  const actions = [], holds = [];
  const out = (st, code, reason) => ({ st, code, reason: String(reason || "").slice(0, 200), actions });
  const aw = activePipelineWalFor(repo);
  if (aw.st === "none") return { st: "clear", actions };
  if (aw.st === "uncertain") return out("transient", "read-uncertain", "수정 기록 서랍을 지금 못 읽음");
  if (aw.st !== "active") return out("conflict", "pipeline-wal", "수정 기록 서랍 판독 불가(" + aw.st + ")");
  for (const mapId of [...new Set(aw.items.map((x) => x.mapId))]) {
    const hold = (decisionId, transient, code, reason) => holds.push({ mapId, decisionId, transient: !!transient, code: transient ? code || "read-uncertain" : "pipeline-wal", reason });
    let rows;
    try { rows = recoverWal(repo, mapId); }
    catch (e) {
      if (e && e.code === "GIT_UNCERTAIN") throw e; // 내보내기 감싸기가 일시(git 조회 불가)로
      hold("-", !!(e && e.code), null, "복구 예외: " + String(e && e.message || e)); // 파일 시스템 오류(code 있음)=일시 · 그 밖=충돌 쪽(되풀이해도 같음)
      continue;
    }
    for (const row of rows) {
      if (row.verdict === "recovered") { actions.push({ decisionId: row.decisionId, did: "recovered", why: row.reason }); continue; }
      if (row.verdict === "stale-expired" || row.verdict === "not-started") {
        const ab = abortWal(repo, mapId, row.decisionId);
        if (ab.ok) actions.push({ decisionId: row.decisionId, did: "aborted", why: row.reason });
        else hold(row.decisionId, ab.transient, ab.code, row.verdict + " 뒤 취소 실패: " + ab.error);
        continue;
      }
      hold(row.decisionId, row.kind === "transient", row.code, row.verdict + ": " + row.reason);
    }
  }
  const after = activePipelineWalFor(repo);
  if (after.st === "none") return { st: "clear", actions };
  if (after.st === "uncertain") return out("transient", "read-uncertain", "수정 기록 서랍을 지금 못 읽음(정리 뒤 재확인)");
  if (after.st !== "active") return out("conflict", "pipeline-wal", "수정 기록 서랍 판독 불가(" + after.st + ")");
  const left = holds.filter((h) => after.items.some((x) => x.mapId === h.mapId && (h.decisionId === "-" || x.decisionId === h.decisionId))); // 이미 정산된 기록의 실패는 세지 않음
  const pick = left.find((h) => !h.transient) || left[0];
  if (pick) return out(pick.transient ? "transient" : "conflict", pick.code, pick.reason);
  return out("transient", "map-lock", "정리하는 사이 다른 실행이 새 수정 기록을 남김");
}

// ── recoverCorruption(1-18 — 별도 파일·원본 보존) ─────────────────────────────────
function recoverCorruption(repo, mapId) {
  const rt = MR.readTopoExFor(repo);
  // readTopoExFor의 st=ok는 JSON 파싱 성공만 뜻한다. 스키마 위반 JSON도 복구 대상이며,
  // 완전히 유효한 topology일 때만 정상으로 닫는다(P9 recovery-action 진입 계약).
  if (rt.st === "ok" && PM.validateTopology(rt.topo).length === 0) return { ok: false, error: "topology 정상 — 복구 불필요" };
  const d = ensureDirs(repo, mapId);
  let snaps;
  try { snaps = listJson(d.snapshots).map((f) => readJson3(path.join(d.snapshots, f))).filter((r) => r.st === "ok" && r.data.topology && r.data.mapId === mapId && r.data.decisionId).map((r) => r.data); }
  catch { return { ok: false, error: "스냅샷 서랍 판독 불가(fail-closed)" }; }
  snaps.sort((a, b) => (b.appliedCountAtSnapshot - a.appliedCountAtSnapshot) || (a.decisionId < b.decisionId ? 1 : -1)); // 최신=applied 최대·동수 decisionId 사전순 최대
  for (const s of snaps) {
    if (PM.validateTopology(s.topology).length === 0) {
      const out = path.join(repo, "project-map", "topology.recovered.json");
      fs.writeFileSync(out, PM.canonicalSerialize(s.topology), "utf8");
      return { ok: true, source: "snapshot:" + s.decisionId, out, note: "원본 보존 — 적용된 decision을 되돌리는 경로가 아님(수동 확인 후 교체)" };
    }
  }
  { // git 이력 fallback(1-18 ② — '마지막 유효본': 최근 커밋을 유계로 거슬러 첫 유효본. 13차 #9)
    const lg = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "rev-list", "-n", "20", "HEAD", "--", "project-map/topology.json"], { encoding: "utf8", timeout: 5000, windowsHide: true });
    const commits = lg.status === 0 ? String(lg.stdout || "").trim().split(/\r?\n/).filter(Boolean) : [];
    for (const cmt of commits) {
      const r = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "show", cmt + ":project-map/topology.json"], { encoding: "utf8", timeout: 3000, windowsHide: true });
      if (r.status !== 0 || !r.stdout) continue;
      try {
        const cand = JSON.parse(r.stdout);
        if (PM.validateTopology(cand).length === 0 && cand.mapId === mapId) {
          const out2 = path.join(repo, "project-map", "topology.recovered.json");
          fs.writeFileSync(out2, PM.canonicalSerialize(cand), "utf8");
          return { ok: true, source: "git:" + cmt.slice(0, 8), out: out2, note: "원본 보존 — 수동 확인 후 교체" };
        }
      } catch { /* 다음 커밋 */ }
    }
  }
  return { ok: false, error: "유효 스냅샷·git 이력 없음" };
}

// ── gc(§C-5) ────────────────────────────────────────────────────────────────
function pipelineGc(repo, mapId) {
  const lk = MR.withMapLock(repo, () => pipelineGcInLock(repo, mapId)); // 회수자 직렬화(15차 #1 — gc끼리 mapLock)
  if (!lk.ok) return { ok: false, error: "정본 잠금 실패" };
  return lk.result;
}
function pipelineGcInLock(repo, mapId) {
  const d = ensureDirs(repo, mapId);
  // dead .nslock 격리(15차 #1 — withNsLock은 자동 회수를 하지 않으므로 여기가 유일 복구 경로):
  // dead-valid(정상 JSON+죽은 pid)만, 재확인 후 격리 rename(P1 계약 동형 — mapLock이 gc끼리 직렬화하고,
  // claim의 wx는 부재 시에만 성공하므로 격리 후 자연 재개. 활성·손상·판독불가는 불간섭).
  let nsRecovered = 0;
  {
    const lockFile = path.join(d.base, ".nslock");
    const cur = readJson3(lockFile);
    const deadValid = cur.st === "ok" && Number.isInteger(cur.data.pid) && cur.data.pid > 0 && typeof cur.data.token === "string"
      && (() => { try { process.kill(cur.data.pid, 0); return false; } catch (e) { return !!(e && e.code === "ESRCH"); } })();
    if (deadValid) {
      const again = readJson3(lockFile);
      if (again.st === "ok" && again.data.pid === cur.data.pid && again.data.token === cur.data.token) {
        try { fs.renameSync(lockFile, lockFile + ".stale." + crypto.randomBytes(4).toString("hex")); nsRecovered = 1; } catch { /* 경쟁 무해 */ }
      }
    }
  }
  const active = new Set(listJson(d.wal).map((f) => f.replace(/\.json$/, "")));
  const claimed = new Set();
  for (const f of listJson(d.pending)) { const r = readJson3(path.join(d.pending, f)); if (r.st === "ok" && r.data.lifecycle === "claimed" && r.data.claim) claimed.add(r.data.claim.decisionId); }
  let removed = 0;
  const gxG = gitInfoEx(repo);
  // [4-가-1] git 조회 불가면 이번 정리는 죽은 잠금 회수까지만 하고 아무것도 지우지 않는다(표식·완료 영수증·스냅샷·바인딩 — 다음 정리에).
  // 저장소가 git 인지부터 모르는 동안 보존 규칙을 고르지 않는다(구현 검증 1회차: 개수 상한도 이 정리의 한 갈래라 함께 미룸).
  if (gxG.st === "uncertain") return { ok: true, removed: 0, nsRecovered, deferred: "git-uncertain" };
  const gi = gxG.st === "ok" ? gxG.info : null;
  // 보존 상한(19차 #2 — env>기본 클램프·별도 설정 계층 없음. 근거: C-5 '비-git은 개수 상한'·wal-complete 보존 상한 gc)
  const capRaw = Number(process.env.CODEX_BRIDGE_MAP_GC_KEEP || 200);
  const keepCap = Math.min(Math.max(Number.isFinite(capRaw) ? capRaw : 200, 20), 5000);
  const trimOldComplete = (protect) => { // '오래된 순'=WAL 고정 decision.audit.ts 1차·decisionId 동률(20차 #3 — UUID 사전순은 시간이 아님)
    const items = listJson(d.walComplete).map((f2) => {
      const id = f2.replace(/\.json$/, "");
      const r2 = readJson3(path.join(d.walComplete, f2));
      const ts = r2.st === "ok" && r2.data.decision && r2.data.decision.audit ? String(r2.data.decision.audit.ts || "") : "";
      return { id, ts };
    }).filter((x) => !protect.has(x.id)).sort((a2, b2) => (a2.ts + a2.id < b2.ts + b2.id ? -1 : 1));
    const excess = items.length - keepCap;
    for (let i = 0; i < excess; i++) { try { fs.unlinkSync(path.join(d.walComplete, items[i].id + ".json")); removed++; } catch { /* 무해 */ } }
  };
  for (const f of listJson(d.markers)) {
    const did = f.replace(/\.json$/, "");
    if (active.has(did) || claimed.has(did)) continue; // 활성·claimed 참조 보존(§C-5+§B)
    if (gi) { // git: decision 파일이 HEAD에 존재+내용 일치 시 제거
      const rel = "project-map/decisions/" + did + ".json";
      const r = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "cat-file", "-p", "HEAD:" + rel], { encoding: "utf8", timeout: 3000, windowsHide: true });
      const cur = fileSha(path.join(repo, rel));
      if (r.status === 0 && cur && sha1(String(r.stdout)) === cur) { try { fs.unlinkSync(path.join(d.markers, f)); removed++; } catch { /* 무해 */ } }
    }
  }
  // wal-complete 보존 상한(활성·claimed 참조 보존 — 19차 #2·20차 #3 ts 순서)
  const protect = new Set([...active, ...claimed]);
  trimOldComplete(protect);
  // 비-git marker는 complete 정리와 연동: 대응 complete가 정리된(부재) marker만 제거 — complete의 ts 순
  // 상한이 시간 순서를 지배하므로 marker에 별도 시계가 필요 없다(20차 #3).
  if (!gi) {
    const haveComplete = new Set(listJson(d.walComplete).map((f2) => f2.replace(/\.json$/, "")));
    for (const f2 of listJson(d.markers)) {
      const id = f2.replace(/\.json$/, "");
      if (protect.has(id) || haveComplete.has(id)) continue;
      try { fs.unlinkSync(path.join(d.markers, f2)); removed++; } catch { /* 무해 */ }
    }
  }
  // P3a 바인딩 서랍 GC(구현 1차 #2 — lazy require: 로드 순환 회피. 구버전 '파일 부재'만 무시·그 외 예외=진단 표기)
  let bindingsGcError = null;
  try {
    const MBx = require(path.join(__dirname, "map-bindings.js"));
    const rg = MBx.gcBindingsInLock(repo);
    nsRecovered += rg.lockRecovered; removed += rg.removed;
    if (rg.error) bindingsGcError = rg.error; // 서랍 손상 진단(구현 3차 #4)
  } catch (e) {
    const notFound = e && e.code === "MODULE_NOT_FOUND" && String(e.message || "").includes("map-bindings");
    if (!notFound) bindingsGcError = String(e && e.message || e); // 성공 위장 금지(구현 2차 #6)
  }
  // orphan 스냅샷(WAL·complete 미참조) 정리
  const completeRef = new Set(listJson(d.walComplete).map((f) => f.replace(/\.json$/, "")));
  for (const f of listJson(d.snapshots)) {
    const did = f.replace(/\.json$/, "");
    if (!active.has(did) && !claimed.has(did) && !completeRef.has(did)) { try { fs.unlinkSync(path.join(d.snapshots, f)); removed++; } catch { /* 무해 */ } }
  }
  return bindingsGcError ? { ok: false, removed, nsRecovered, bindingsGcError } : { ok: true, removed, nsRecovered }; // exit 계약도 실패로(구현 3차 #4)
}

// ── verify-guard 소비(C-5·§6 1-32): 자동/수동 변경 구분은 '산출물 일치'로만 ───────────────────
// 반환 {mode, excluded}: mode="pipeline"=decisions/가 존재하는 mapId(1-32 판정 — P1 exclude 불사용) /
// "bootstrap-only"=decisions/ 부재(P1 run-state exclude 유지). 모든 실패=포함(빈 집합) — 자동물을 잘못
// 제외하는 거짓 음성 금지. 읽기 전용·잠금 없음(guard는 훅 경로 — 관측이 파이프라인 상태를 바꾸지 않는다).
function guardExcludedFor(repo) {
  const excluded = new Set();
  try {
    const decDir = path.join(repo, "project-map", "decisions");
    let hasDec = false;
    try { hasDec = fs.readdirSync(decDir).some((f) => f.endsWith(".json")); } catch (e) { if (!(e && e.code === "ENOENT")) return { mode: "pipeline", excluded }; } // 판독 불가=1-32 모드의 빈 집합(전부 검증 대상)
    if (!hasDec) return { mode: "bootstrap-only", excluded };
    const rt = MR.readTopoExFor(repo);
    if (rt.st !== "ok") return { mode: "pipeline", excluded };
    const d = dirsFor(repo, rt.topo.mapId);
    const HEX40 = /^[0-9a-f]{40}$/;
    // marker는 정확 합타입 전체 통과 시에만 신뢰(23차 #1 — 1-32 '부분 상태 금지' 불변식): 키 집합 정확 일치·
    // decisionId=UUID+파일명 결속·40hex 지문·policyArtifact=null 또는 {kind 열거형,id UUID,fileAfterHash 40hex}
    // 정확 3키. 위반=이 marker가 가리키는 산출물 전부 검증 대상(fail-open 금지).
    const markerOf = (fname) => {
      const mk = readJson3(path.join(d.markers, fname));
      if (mk.st !== "ok" || !mk.data || typeof mk.data !== "object" || Array.isArray(mk.data)) return null;
      const m = mk.data;
      if (Object.keys(m).sort().join(",") !== "decisionFileAfterHash,decisionId,policyArtifact") return null;
      if (typeof m.decisionId !== "string" || !UUID_RE.test(m.decisionId) || fname !== m.decisionId + ".json") return null;
      if (typeof m.decisionFileAfterHash !== "string" || !HEX40.test(m.decisionFileAfterHash)) return null;
      if (m.policyArtifact !== null) {
        const pa = m.policyArtifact;
        if (!pa || typeof pa !== "object" || Array.isArray(pa)) return null;
        if (Object.keys(pa).sort().join(",") !== "fileAfterHash,id,kind") return null;
        if (pa.kind !== "intent-policy" && pa.kind !== "policy-revocation") return null;
        if (typeof pa.id !== "string" || !UUID_RE.test(pa.id)) return null;
        if (typeof pa.fileAfterHash !== "string" || !HEX40.test(pa.fileAfterHash)) return null;
      }
      return m;
    };
    let latest = null; // topology transaction decision만 후보(23차 #2 — 정책 op은 topology/MAP.md를 쓰지 않는 불변 트랜잭션(F-2)이라 그 감사 지문으로 topology를 귀속하면 수동 변경 세탁 통로가 된다)
    for (const f of listJson(d.markers)) {
      const m = markerOf(f);
      if (m === null) continue; // 합타입 위반=이 marker 산출물 전부 포함(검증 대상)
      const rel = "project-map/decisions/" + m.decisionId + ".json";
      const D3 = fileSha3(path.join(repo, rel));
      if (D3.st !== "ok" || D3.hash !== m.decisionFileAfterHash) continue; // 불일치(수동 편집·혼합)=검증 대상
      excluded.add(rel);
      if (m.policyArtifact) {
        const pa = m.policyArtifact;
        const rel2 = "project-map/policies/" + (pa.kind === "policy-revocation" ? pa.id + ".revoke.json" : pa.id + ".json");
        const P3 = fileSha3(path.join(repo, rel2));
        if (P3.st === "ok" && P3.hash === pa.fileAfterHash) excluded.add(rel2);
      }
      const dj = readJson3(path.join(repo, rel));
      if (dj.st === "ok" && dj.data.audit && typeof dj.data.audit.ts === "string"
        && dj.data.patch && !PM.isPolicyOpV2(dj.data.patch.operation)) { // topology 후보만(audit.ts 최신·동률 decisionId — GC와 동일 키)
        const key = dj.data.audit.ts + m.decisionId;
        if (!latest || key > latest.key) latest = { key, audit: dj.data.audit };
      }
    }
    // topology/MAP.md: 최신 topology decision의 기록 지문과 '둘 다' 정확 일치 시에만 쌍으로 제외(혼합=검증 대상).
    // topologyAfterHash=canonical mapHash(적용기 기록과 동일 함수). MAP.md는 실존 파일 일치 필수 — topology
    // writer는 파일을 항상 생성하므로 부재=삭제됨=검증 대상(부재≠빈 파일, 23차 #3).
    if (latest) {
      let topoOk = false;
      try { topoOk = PM.mapHashOf(rt.topo) === latest.audit.topologyAfterHash; } catch { topoOk = false; }
      const M3 = fileSha3(path.join(repo, "project-map", "MAP.md"));
      if (topoOk && M3.st === "ok" && M3.hash === latest.audit.mapMdAfterHash) { excluded.add("project-map/topology.json"); excluded.add("project-map/MAP.md"); }
    }
  } catch { /* 보수: 포함 */ }
  return { mode: "pipeline", excluded };
}

// ── P3a 확장 — promotion 의미 키 유일성(설계 MAP-P3A-DESIGN.md §E-W·8차 #1·9차 #1·10차 #3) ─────
const PENDING_LIFECYCLES = ["proposed", "classified", "claimed", "resolved", "resolved-noop", "expired"];
// pending 전수 스캔(잠금 없는 판독 — proposeUnique는 nsLock 안에서 호출). '손상'은 fail-closed(10차 #3):
// JSON 실패·schema 불일치·미지 lifecycle·patch 부재/스키마 실패·파일명↔patchId 불일치·claimed인데 claim 불완전.
function findPromotions(repo, mapId, key) {
  const d = dirsFor(repo, mapId);
  let files;
  try { files = listJson(d.pending); } catch { return { st: "error", error: "pending 서랍 판독 불가 — fail-closed" }; }
  const active = [], expired = [], resolved = [];
  for (const f of files) {
    const r = readJson3(path.join(d.pending, f));
    if (r.st !== "ok") return { st: "error", error: "pending 손상(" + f + ": " + r.st + ") — fail-closed" };
    const rec = r.data;
    if (!rec || rec.schema !== "map-pending-v2" || !PENDING_LIFECYCLES.includes(rec.lifecycle) || !rec.patch)
      return { st: "error", error: "pending 형식 위반(" + f + ") — fail-closed(미지 lifecycle 포함)" };
    if (f !== rec.patch.patchId + ".json") return { st: "error", error: "pending 파일명↔patchId 불일치(" + f + ") — fail-closed" };
    if (rec.lifecycle === "claimed" && !(rec.claim && Number.isInteger(rec.claim.pid) && typeof rec.claim.token === "string" && typeof rec.claim.decisionId === "string"))
      return { st: "error", error: "claimed pending의 claim 불완전(" + f + ") — fail-closed" };
    const pt = rec.patch;
    if (PM.validatePatchV2(pt).length) return { st: "error", error: "pending patch 스키마 실패(" + f + ") — fail-closed" };
    const isPromo = pt.mapId === mapId && pt.operation === "add_evidence" && pt.payload && pt.payload.evidence
      && pt.payload.evidence.kind === "ledger" && pt.payload.evidence.ref === key.sig
      && (!key.targetId || pt.targetId === key.targetId);
    if (!isPromo) continue;
    if (rec.lifecycle === "proposed" || rec.lifecycle === "classified" || rec.lifecycle === "claimed") active.push(pt.patchId);
    else if (rec.lifecycle === "expired") expired.push(pt.patchId);
    else resolved.push(pt.patchId);
  }
  return { st: "ok", active: active.sort(), expired: expired.sort(), resolved: resolved.sort() };
}
// 의미 키 검색·검증·수납을 '하나의 nsLock 임계구역'에서(8차 #1 — 검색·기록 분리 경합 봉합).
// semanticKey를 신뢰하지 않는다(9차 #1): buildPatch() 결과에서 키를 재산출해 대조.
function proposeUnique(repo, mapId, semanticKey, buildPatch) {
  ensureDirs(repo, mapId);
  const w = withNsLock(repo, mapId, () => {
    const fp = findPromotions(repo, mapId, semanticKey);
    if (fp.st !== "ok") return { st: "error", reason: fp.error };
    if (fp.active.length > 1) return { st: "conflict", reason: "동일 의미 키 활성 pending 복수(" + fp.active.join(",") + ") — 수동 확인" };
    if (fp.active.length === 1) return { st: "already-pending", patchId: fp.active[0] };
    if (fp.resolved.length) return { st: "resolved-exists", patchId: fp.resolved[0] }; // 구현 1차 #7 — caller의 already-applied 검사가 선행됐으므로 여기 도달=evidence 부재=진단
    let patch;
    try { patch = buildPatch(); } catch (e) { return { st: "error", reason: "buildPatch 예외: " + String(e && e.message || e) }; }
    const errs = PM.validatePatchV2(patch);
    if (errs.length) return { st: "error", reason: "patch 스키마 실패: " + errs[0] };
    if (patch.mapId !== mapId) return { st: "error", reason: "patch.mapId ≠ mapId" };
    if (patch.operation !== "add_evidence") return { st: "error", reason: "promotion은 add_evidence만" };
    const ev = patch.payload && patch.payload.evidence;
    if (!ev || ev.kind !== "ledger") return { st: "error", reason: "payload.evidence.kind=ledger 필수" };
    if (patch.targetId !== semanticKey.targetId || ev.ref !== semanticKey.sig)
      return { st: "error", reason: "patch 재산출 의미 키 ≠ 검색 키(호출부 우회 차단 — 9차 #1)" };
    const f = pendingFileFor(repo, mapId, patch.patchId);
    if (fs.existsSync(f)) {
      const cur = readJson3(f);
      if (!(cur.st === "ok" && cur.data.patch && PM.opHashOf(cur.data.patch) === PM.opHashOf(patch))) return { st: "error", reason: "같은 patchId의 다른 내용 — 멱등 위장 금지" };
      // 같은 내용의 기존 파일 — 활성이면 위 의미 키 검색이 이미 잡았으므로 여기 도달=expired|resolved(5차 #5)
      if (cur.data.lifecycle === "expired") return { st: "retry-required", patchId: patch.patchId }; // 같은 생성 입력=같은 세대 — 입력 갱신 후 재제안
      if (cur.data.lifecycle === "resolved" || cur.data.lifecycle === "resolved-noop") return { st: "resolved-exists", patchId: patch.patchId }; // 소비자가 evidence 실존으로 already-applied/진단 분기
      return { st: "proposed", patchId: patch.patchId, idempotent: true };
    }
    const ox8 = localOriginForEx(repo); // [4-가-1] git 조회 불가면 틀린 기원을 기록하지 않음
    if (ox8.st !== "ok") return { st: "error", reason: "git 조회 불가 — 작업 폴더 기원(다음에 다시)" };
    const rec = { schema: "map-pending-v2", lifecycle: "proposed", patch, localOrigin: ox8.origin, proposedAt: new Date().toISOString() };
    if (!CL.atomicWrite(f, JSON.stringify(rec, null, 1))) return { st: "error", reason: "pending 기록 실패" };
    return { st: "proposed", patchId: patch.patchId, patch }; // 기록한 그 patch를 반환(구현 2차 #2 — 재생성 금지)
  });
  return w.ok ? w.result : { st: "error", reason: w.error };
}

// [4-가-1 ②] 저장소 키(작업 기록 폴더 이름) 계산이 git 조회 불가로 멈추면(GitUncertainError) 공개 함수는 예외 대신 그 함수의 정해진 실패 결과를 돌려준다 —
// 호출자의 재시도 분기를 건너뛰지 않게(구현 검증 1회차). 결과 꼴은 각 함수가 잠금 실패·일시 실패에 쓰던 것(소비자는 지금의 잠금 실패와 같은 길).
// 선점 뒤 예외로 남은 자기 프로그램·끝난 프로그램의 선점은 적용 함수의 기존 재선점 규칙(pre-WAL 회수 ⓒ)이 거둔다.
const guardGitUncertain = (fn, onUnc) => function guardedGitUncertain(...args) {
  try { return fn.apply(this, args); } catch (e) { if (e && e.code === "GIT_UNCERTAIN") return onUnc(String(e.message || "git 조회 불가")); throw e; }
};
// 근거 대조 전용 판독(꼴로 답함=absent · 지금 못 읽음=unreadable)을 제안을 다시 만드는 자리가 같은 경계로 쓰게(구현 검증 2회차)
const evidenceHash3For = (repo, ref) => evidenceSha3(path.isAbsolute(ref) ? ref : path.join(repo, ref));
const G_PROPOSE = guardGitUncertain(proposePatch, (m) => ({ ok: false, stage: "uncertain", reasonCode: "probe-uncertain", errors: [m] }));
const G_CLASSIFY = guardGitUncertain(classifyPatch, (m) => ({ ok: false, reasonCode: "probe-uncertain", error: m }));
const G_APPLY = guardGitUncertain(applyPatch, (m) => ({ ok: false, reasonCode: "probe-uncertain", error: m }));
const G_RECOVER = guardGitUncertain(recoverWal, (m) => [{ decisionId: "-", verdict: "conflict", kind: "transient", code: "git-uncertain", reason: m }]);
const G_ABORT = guardGitUncertain(abortWal, (m) => ({ ok: false, transient: true, code: "git-uncertain", error: m }));
const G_SETTLE = guardGitUncertain(settleActiveWal, (m) => ({ st: "transient", code: "git-uncertain", reason: m, actions: [] }));
const G_CLAIM = guardGitUncertain(settleClaim, (m) => ({ st: "transient", code: "git-uncertain", reason: m }));
const G_GC = guardGitUncertain(pipelineGc, (m) => ({ ok: false, error: m }));
const G_EXPIRE = guardGitUncertain(expirePendingPatch, (m) => ({ ok: false, reason: "lock", uncertain: true, error: m })); // 소비자 모두 'lock'=일시로 받음
const G_UNIQUE = guardGitUncertain(proposeUnique, (m) => ({ st: "error", reason: m }));
const G_RECLASS_MARK = guardGitUncertain(markLegacyReclassMark, () => ({ ok: false, reason: "lock" }));
module.exports = {
  pendingStanding: guardGitUncertain(pendingStanding, () => "uncertain"),
  scanFactOf,
  sweepStaleTmp,
  findPromotions, proposeUnique: G_UNIQUE, expirePendingPatch: G_EXPIRE, persistTerminalExpire, sweepReclassifyNonPolicyIntentChoice, markLegacyReclassMark: G_RECLASS_MARK,
  guardExcludedFor,
  evidenceHash3For,
  canonicalIdentityFor, nsKeyFor, localOriginFor, localOriginForEx, gitInfoEx, gitCommitExistsEx, GitUncertainError, __setGitSpawnForTest, patchBasisFor, pipeRootFor, dirsFor, ensureDirs, baselineUpdatesFor, captureDirRaw, decisionIndexFromCapture, policyStateFromCapture,
  activePipelineWalFor, decisionIndexFor, policyStateFor, authorityOf,
  buildReadSetFor, readSetIntact, casCheck, entityHashOf,
  policyAppliesToPatch,
  proposePatch: G_PROPOSE, classifyPatch: G_CLASSIFY, applyPatch: G_APPLY, recoverWal: G_RECOVER, abortWal: G_ABORT, settleActiveWal: G_SETTLE, settleClaim: G_CLAIM, recoverCorruption, pipelineGc: G_GC, validateWalV2,
  DEFAULT_CLASSIFICATION,
};
