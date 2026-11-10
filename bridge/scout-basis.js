/*
 * 정찰 결과의 기준 상태(묶음 C — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §8-4 · 사용자 결정 C-4).
 * 기준은 실행기가 따로 재지 않고 자료 수집기(scope-package)가 만든 것을 쓴다 — 기준 파일을 정한 직후·변경 내용을 읽기 전의
 * 기준 시각·기준 커밋·기준 파일 내용 지문(captureSeedBaseline) + 실제로 읽은 변경 내용에 이름이 나온 파일(diffFiles — 이 파일이 뽑는다).
 * 결과를 받을 때 지금 상태를 그 기준과 비교해 '자료를 모으기 시작한 뒤 손댄 파일'을 센다(보수적 — 되돌린 수정·수집 도중 변경도 손댐):
 *   ① 자료에 든 파일 전부(기준 파일 ∪ 변경 내용에 나온 파일): 지문이 있으면 지금 내용과 대조(다르면 손댐) · 지문이 같아도 기준 시각 뒤 수정이면 손댐 ·
 *      지문이 없으면(변경 내용에만 나온 파일·2MB 초과) 기준 시각 뒤 수정이면 손댐 · 그때 있던 파일이 없어졌거나 없던 파일이 생겼으면 손댐
 *   ② 지금 작업 중인 그 밖의 파일: 기준 시각 뒤 수정(또는 삭제)이면 손댐
 *   ③ 기준 커밋 뒤 새 커밋으로 바뀐 파일: 손댐
 * 기준·이름 목록이 없으면(비-git·옛 수집기) 'unbound', 비교 중 판독 실패면 'unknown' — 추측으로 '바뀜'·'그대로'라 하지 않는다.
 * 표시만 한다 — 아무것도 막지 않는다(C-4).
 */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const HASH_MAX = 2 * 1024 * 1024; // 수집기 지문 예산과 같음(scope-package captureSeedBaseline)

// git 의 따옴표 경로("a\303\251.md" 꼴 — core.quotePath)를 원래 이름으로(C 식 탈출 · 8진 바이트는 UTF-8 로 모음)
function unquoteGitPath(s) {
  const t = String(s || "");
  if (!(t.length >= 2 && t[0] === "\"" && t[t.length - 1] === "\"")) return t;
  const body = t.slice(1, -1);
  const bytes = [];
  const MAP = { n: 10, t: 9, r: 13, b: 8, f: 12, a: 7, v: 11, "\\": 92, "\"": 34 };
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== "\\") { for (const b of Buffer.from(ch, "utf8")) bytes.push(b); continue; }
    const nx = body[i + 1];
    if (/[0-7]/.test(nx || "")) { const oct = body.slice(i + 1, i + 4); bytes.push(parseInt(oct, 8) & 0xff); i += 3; continue; }
    if (nx !== undefined && Object.prototype.hasOwnProperty.call(MAP, nx)) { bytes.push(MAP[nx]); i += 1; continue; }
    bytes.push(92);
  }
  return Buffer.from(bytes).toString("utf8");
}
// 변경 내용(diff 원문)에 이름이 나온 파일 — '+++ b/경로'(없으면 '--- a/경로') · 둘 다 없는 덩어리(이진·권한만)는 'diff --git a/X b/X' 머리에서
function diffFilesOf(diffText) {
  const out = new Set();
  const lines = String(diffText || "").split(/\r?\n/);
  let header = null, got = false;
  const flushHeader = () => {
    if (header && !got) {
      const rest = header.slice("diff --git ".length);
      let p = null;
      if (rest.startsWith("\"")) { const m = /^"a\/((?:[^"\\]|\\.)*)" "b\/((?:[^"\\]|\\.)*)"$/.exec(rest); if (m) p = unquoteGitPath("\"" + m[2] + "\""); }
      else if (rest.startsWith("a/") && (rest.length - 5) % 2 === 0) { const n = (rest.length - 5) / 2; const a = rest.slice(2, 2 + n), b = rest.slice(2 + n + 3); if (a === b && rest.slice(2 + n, 2 + n + 3) === " b/") p = b; }
      if (p) out.add(p.replace(/\\/g, "/"));
    }
    header = null; got = false;
  };
  for (const ln of lines) {
    if (ln.startsWith("diff --git ")) { flushHeader(); header = ln; continue; }
    if (ln.startsWith("+++ ") || ln.startsWith("--- ")) {
      // 이름에 빈칸이 있으면 git 이 줄 끝에 구분 탭을 붙인다('+++ b/a b.js\t' · 따옴표 이름도 '"…"\t') — 따옴표 없는 이름에는 탭이 들어갈 수 없으므로
      // (탭·줄바꿈·제어 문자가 든 이름은 git 이 따옴표로 감쌈) 따옴표 없으면 첫 탭에서 자르고, 따옴표 이름은 끝의 탭만 뗀다(구현 검증 1회차 blocker)
      const v0 = ln.slice(4);
      const v = v0.startsWith("\"") ? v0.replace(/\t$/, "") : v0.split("\t")[0];
      if (v === "/dev/null") continue;
      const raw = unquoteGitPath(v);
      const m = /^[ab]\/(.*)$/.exec(raw);
      if (m) { out.add(m[1].replace(/\\/g, "/")); got = true; }
    }
  }
  flushHeader();
  return [...out];
}

function git(repo, args) {
  const r = spawnSync("git", ["-c", "safe.directory=" + String(repo).replace(/\\/g, "/"), "-C", repo, ...args], { encoding: "utf8", timeout: 15000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 && !r.error ? String(r.stdout || "") : null;
}
function sha1File(abs) { return crypto.createHash("sha1").update(fs.readFileSync(abs)).digest("hex"); }

// 결과를 받을 때(또는 같은 턴 검증 요청 때) — 반환 { st:"ok", files:[손댄 파일] } | { st:"unbound" } | { st:"unknown" }
function changedSinceBasis(target, basis) {
  try {
    if (!basis || typeof basis !== "object" || typeof basis.basisTs !== "string" || !Array.isArray(basis.diffFiles) || !Array.isArray(basis.seeds) || !/^[0-9a-f]{7,40}$/i.test(String(basis.head || "")) || /^0+$/.test(String(basis.head))) return { st: "unbound" };
    const basisMs = Date.parse(basis.basisTs);
    if (!Number.isFinite(basisMs)) return { st: "unbound" };
    const hashes = basis.seedHashes && typeof basis.seedHashes === "object" ? basis.seedHashes : {};
    const missingAt = new Set(Array.isArray(basis.seedMissing) ? basis.seedMissing.map(String) : []);
    const touched = new Set();
    const norm = (p) => String(p || "").replace(/\\/g, "/");
    // ①
    const inputs = new Set([...basis.seeds.map(norm), ...basis.diffFiles.map(norm)].filter(Boolean));
    for (const rel of inputs) {
      const abs = path.join(target, rel);
      let st0 = null;
      try { st0 = fs.statSync(abs); } catch (e) { if (e && e.code === "ENOENT") { if (!missingAt.has(rel)) touched.add(rel); continue; } return { st: "unknown" }; }
      if (missingAt.has(rel)) { touched.add(rel); continue; } // 그때 없던 파일이 생김
      if (st0.isDirectory()) continue;
      if (st0.mtimeMs > basisMs) { touched.add(rel); continue; } // 지문이 같아도 기준 뒤 수정=손댐(보수)
      const h = typeof hashes[rel] === "string" ? hashes[rel] : null;
      if (h && st0.size <= HASH_MAX) { let now = null; try { now = sha1File(abs); } catch { return { st: "unknown" }; } if (now !== h) touched.add(rel); }
    }
    // ②
    const stz = git(target, ["status", "--porcelain", "-z", "-uall"]);
    if (stz === null) return { st: "unknown" };
    const toks = stz.split("\0");
    for (let i = 0; i < toks.length; i++) {
      const tk = toks[i]; if (!tk || tk.length < 4) continue;
      const code = tk.slice(0, 2), rel = norm(tk.slice(3));
      if (/[RC]/.test(code)) i++;
      if (inputs.has(rel) || touched.has(rel) || /\/$/.test(rel)) continue;
      if (/D/.test(code)) { touched.add(rel); continue; }
      try { if (fs.statSync(path.join(target, rel)).mtimeMs > basisMs) touched.add(rel); } catch { touched.add(rel); }
    }
    // ③
    const headNow = (git(target, ["rev-parse", "HEAD"]) || "").trim();
    if (!headNow) return { st: "unknown" };
    if (!headNow.startsWith(String(basis.head)) && !String(basis.head).startsWith(headNow)) {
      const d = git(target, ["diff", "--name-only", "-z", String(basis.head), headNow]);
      if (d === null) return { st: "unknown" }; // 기준 커밋을 못 읽음(이력 재작성 등) — 추측하지 않음
      for (const rel of d.split("\0").filter(Boolean)) touched.add(norm(rel));
    }
    return { st: "ok", files: [...touched].sort() };
  } catch { return { st: "unknown" }; }
}

module.exports = { unquoteGitPath, diffFilesOf, changedSinceBasis, HASH_MAX };
