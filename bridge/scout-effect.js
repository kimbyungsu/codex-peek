"use strict";
// 정찰 효과 통계(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §10 묶음 E) — 장부 쓰기 · 관측 · 고침 판정 닫기 · 집계 · 지난 기록 채우기.
// '정찰이 없었으면 놓쳤을 것'은 잴 수 없으므로 측정 가능한 대리 신호만 센다 — 추가 AI 호출 0, 경로 대조와 파일 지문만.
//  - 표본 = 정찰 결과 전달 1번(T0). 뒤따름 구간 끝 T1 = 같은 저장소의 다음 전달 시각과 T0+3일 중 이른 쪽.
//  - 짚은 곳 = 전달된 '영향 높음' 항목 중 그 순간 실제로 있는 파일. 바뀐 파일(씨앗) 안/밖으로 나눈다.
//  - E-1 이어진 곳 = 짚은 파일 중 구간 안에 ㉠ 구현 담당이 고친 파일 또는 ㉡ 검증 지적이 짚은 파일(고침 판정이 닫힌 표본만).
//  - E-2 검증이 먼저 짚었나 = 검증 시작 시각이 구간 안인 검증의 지적 파일 중 정찰이 미리 짚은 비율(늦게 온 답도 시작 시각으로 붙음).
//  - E-3 새로 찾은 곳 = 짚은 파일 중 꾸러미를 모은 순간 '이미 아는 연결'(씨앗과 지도·관찰 일지로 이어진 파일)에 없던 바뀐 파일 밖 파일.
// 장부: ~/.codex-bridge/stats/scout-effect-<저장소 열쇠>.jsonl(60일 정리 · 잠금 붙은 덧붙이기) — 줄 종류 delivered · findings · observe · closed.
// 화면은 이 장부만 읽어 aggregate() 로 센다(새 계산은 여기 한 곳 · 시험 가능). 이 모듈의 실패는 정찰·검증 흐름을 막지 않는다(호출자가 try).
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cp = require("child_process");
const CL = require("./contract-lib.js");

const SCHEMA = "scout-effect-v1";
const WINDOW_MS = 3 * 24 * 3600 * 1000; // 뒤따름 구간 상한(T0+3일)
const SHOW_DAYS = 30;                    // 화면 집계 기간
const KEEP_DAYS = 60;                    // 장부 보관(appendStatsLocked 정리와 같음)
const HASH_MAX = 2 * 1024 * 1024;        // 2MB 넘는 파일은 내용 지문 대신 크기·수정 시각(작업 파일) · 커밋 내용 비교 안 함
const KNOWN_MAX = 500;                   // 이미 아는 상대 파일 기록 상한(넘으면 knownTruncated — 목록 밖은 '확인 불가')
const SEEDS_MAX = 2000;                  // 씨앗 기록 상한(scout-auto LIST_SEEDS_MAX 와 같음 — 넘으면 안/밖을 확정하지 않음)
const ITEMS_MAX = 12;                    // 전달되는 영향 높음 항목 수(scout-auto 와 같음)
const MIN_SAMPLE = typeof CL.HEALTH_MIN_SAMPLE === "number" ? CL.HEALTH_MIN_SAMPLE : 5;
// 응답 경로(정찰 결과 받기 · 검증 답 처리)의 git 시간 예산 — 합계 3초 · 한 번에 2초. 넘긴 조회는 '모름'(응답을 붙잡지 않음 · 1회차 blocker 2).
// 고침 판정 닫기(git 이력 검색)는 응답 경로에서 하지 않고 떨어진 실행(close-run)으로 — 그쪽은 평소 git 상한.
const RESPONSE_GIT_BUDGET_MS = 3000;
const RESPONSE_GIT_CALL_MS = 2000;
const CLOSE_LOCK_STALE_MS = 10 * 60 * 1000; // 닫기 실행 잠금이 이보다 오래되면 끊긴 실행으로 보고 치움

function ledgerFileFor(repo) { return path.join(CL.STATS_DIR, "scout-effect-" + CL.repoKeyOf(repo) + ".jsonl"); }
function stateFileFor(repo) { return path.join(CL.STATS_DIR, "scout-effect-" + CL.repoKeyOf(repo) + ".state.json"); }
const iso = (ms) => new Date(ms).toISOString();
const msOf = (s) => { const t = Date.parse(String(s || "")); return Number.isFinite(t) ? t : NaN; };

// ── 경로 ──
// 저장소 기준 정확한 경로(역슬래시 · 대소문자 · 앞 ./ 정리 · 저장소 밖 절대 경로 · .. · 주소는 제외). 반환 {p(원래 대소문자), k(비교 열쇠)} | null.
function relPath(raw, repo) {
  let s = String(raw == null ? "" : raw).trim().replace(/^[`'"]+|[`'"]+$/g, "");
  if (!s || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) return null;
  s = s.replace(/\\/g, "/").replace(/:(\d+)(:\d+)?$/, ""); // 끝의 :줄 번호는 경로가 아님
  if (/^[a-zA-Z]:\//.test(s) || s.startsWith("/")) {
    const root = String(repo || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (!root || !(s.toLowerCase() === root.toLowerCase() || s.toLowerCase().startsWith(root.toLowerCase() + "/"))) return null; // 저장소 밖
    s = s.slice(root.length).replace(/^\/+/, "");
  }
  s = s.replace(/^(\.\/)+/, "");
  if (!s || s === "." || /(^|\/)\.\.(\/|$)/.test(s)) return null;
  return { p: s, k: s.toLowerCase() };
}
// 전달 순간의 후보 집합(추적 파일 ∪ 무시 규칙 밖의 커밋 전 새 파일) — 폴더 없이 이름만 적힌 항목을 하나로 풀 때만 쓴다.
function candidateIndex(repo, git) {
  const a = git(repo, ["ls-files", "-z"]), b = git(repo, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (a === null || a === undefined || b === null || b === undefined) return null; // 둘 중 하나라도 못 읽으면(시간 예산으로 건너뛴 것 포함) 후보 집합이 불완전 — 이름만 항목을 하나로 풀지 않음(2회차 blocker)
  const byKey = new Map(), byBase = new Map();
  for (const f of String(a).split("\0").concat(String(b).split("\0"))) {
    if (!f) continue;
    const r = relPath(f, repo); if (!r) continue;
    byKey.set(r.k, r.p);
    const base = r.k.split("/").pop();
    if (!byBase.has(base)) byBase.set(base, new Set());
    byBase.get(base).add(r.k);
  }
  return { byKey, byBase };
}
// 짚은 항목 하나 → {p,k} | {uncertain:true} | null(저장소 밖·형식 밖). 이름만이면 후보 집합 전체에서 하나로 풀릴 때만 —
// 맨 위에 같은 이름 파일이 있어도 하위 폴더에 또 있으면 불확실(1회차 blocker 5 · settings.js 와 src/settings.js).
// 폴더가 적힌 경로는 후보 집합에 있으면 그 표기(대소문자)로 — git 조회가 대소문자를 가리므로.
function resolvePath(raw, repo, idx) {
  const r = relPath(raw, repo);
  if (!r) return null;
  if (r.k.includes("/")) return idx && idx.byKey.has(r.k) ? { p: idx.byKey.get(r.k), k: r.k } : r;
  if (!idx) return { uncertain: true };
  const s = idx.byBase.get(r.k);
  if (!s || s.size !== 1) return { uncertain: true };
  const k = [...s][0];
  return { p: idx.byKey.get(k), k, ...(k !== r.k ? { resolvedFrom: r.p } : {}) };
}

// ── 지문 ── 줄 끝(CRLF/LF)을 맞춘 내용 지문 — 작업 파일·올려 둔 내용·커밋 내용을 같은 방식으로(core.autocrlf 로 줄 끝만 다른 것을 고침으로 세지 않게).
function contentSig(buf) {
  let b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf || ""));
  if (!b.includes(0)) b = Buffer.from(b.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
  return "h:" + crypto.createHash("sha1").update(b).digest("hex");
}
// 작업 파일 지문 — 확인된 부재(ENOENT·ENOTDIR)만 "del" · 그 밖의 판독 실패(권한·잠김 등)는 null(모름 — 관측에서 빼고 고침 증거로 쓰지 않음 · 1회차 blocker 3).
// 내용을 못 읽은 것을 크기 지문으로 바꾸면 전달 때의 내용 지문과 달라 가짜 '고침'이 되므로 그것도 null.
function workSig(repo, p) {
  const abs = path.join(repo, p);
  let st;
  try { st = fs.statSync(abs); } catch (e) { return e && (e.code === "ENOENT" || e.code === "ENOTDIR") ? "del" : null; }
  if (!st.isFile()) return "dir";
  if (st.size <= HASH_MAX) { try { return contentSig(fs.readFileSync(abs)); } catch { return null; } }
  return "s:" + st.size + ":" + Math.floor(st.mtimeMs);
}
// rev:경로 들의 내용 지문(한 번에 — git cat-file --batch-check 한 번 + --batch 한 번). rev="" 이면 올려 둔(스테이징) 내용.
// git 이 '없음(missing)'이라고 답한 것만 부재 — "none"(올려 둔 것 없음) · "del"(그 커밋에 없음) · 파일이 아니면 "dir" · 2MB 초과 "big" ·
// 조회 실패·형식 어긋남은 null(부재와 구별 — 고침 증거로 쓰지 않음 · 1회차 blocker 3). list=[{rev, p}] → 같은 순서의 지문 배열.
function blobSigs(repo, list, gitBuf) {
  const out = list.map(() => null);
  const at = [], specs = [];
  list.forEach((x, i) => { const spec = (x && x.rev ? x.rev : "") + ":" + (x && x.p); if (!x || !x.p || /[\r\n]/.test(spec)) return; at.push(i); specs.push(spec); });
  if (!specs.length) return out;
  const chk = gitBuf(repo, ["cat-file", "--batch-check"], false, { input: specs.join("\n") + "\n" });
  if (chk === null || chk === undefined) return out;
  const lines = String(chk).split("\n");
  const need = []; // [목록 자리, 개체 번호]
  for (let j = 0; j < specs.length; j++) {
    const ln = String(lines[j] == null ? "" : lines[j]).replace(/\r$/, "");
    const i = at[j];
    const m = /^([0-9a-f]{40}|[0-9a-f]{64}) (\S+) (\d+)$/.exec(ln);
    if (m) {
      if (m[2] !== "blob") out[i] = "dir";
      else if (Number(m[3]) > HASH_MAX) out[i] = "big";
      else need.push([i, m[1]]);
    } else if (ln.endsWith(" missing")) out[i] = list[i].rev ? "del" : "none";
    // 그 밖(모호함·빈 줄)=모름(null)
  }
  if (!need.length) return out;
  const raw = gitBuf(repo, ["cat-file", "--batch"], true, { input: need.map((x) => x[1]).join("\n") + "\n" });
  if (raw === null || raw === undefined) return out;
  const b = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), "latin1");
  let pos = 0;
  for (const [i, oid] of need) {
    const nl = b.indexOf(10, pos); if (nl < 0) break;
    const m = /^(\S+) (\S+) (\d+)$/.exec(b.slice(pos, nl).toString("latin1").replace(/\r$/, ""));
    if (!m || m[1] !== oid) break; // 형식이 어긋나면 나머지는 모름
    const n = Number(m[3]);
    if (nl + 1 + n > b.length) break;
    out[i] = contentSig(b.slice(nl + 1, nl + 1 + n));
    pos = nl + 1 + n + 1;
  }
  return out;
}
function blobSig(repo, rev, p, gitBuf) { return blobSigs(repo, [{ rev, p }], gitBuf)[0]; }

// ── git ── opts.input=표준 입력 · opts.timeout=이번 호출 상한(없으면 15초)
function defaultGit(repo, args, asBuffer, opts) {
  try {
    const r = cp.spawnSync("git", ["-c", "core.quotepath=false", ...args], { cwd: repo, encoding: asBuffer ? "buffer" : "utf8", maxBuffer: 1 << 28, timeout: (opts && opts.timeout) || 15000, windowsHide: true, ...(opts && typeof opts.input === "string" ? { input: Buffer.from(opts.input, "utf8") } : {}) }); // 입력은 바이트로(문자열이면 출력 인코딩 'buffer' 로 변환하려다 실패)
    if (r.error || r.status !== 0) return null;
    return r.stdout;
  } catch { return null; }
}
// 합계 시간 예산을 건 git — 예산이 거의 남지 않았으면 부르지 않고 null(모름).
function budgetGit(git, totalMs, callMs) {
  const end = Date.now() + totalMs;
  return (repo, args, asBuffer, opts) => {
    const left = end - Date.now();
    if (left < 100) return null;
    return git(repo, args, asBuffer, { ...(opts || {}), timeout: Math.min(left, callMs) });
  };
}

// ── 장부 ── 부재=빈 장부 · 판독 실패=null(모름 — 화면은 숨기고 기록 쓰기는 하지 않음 · 1회차 보완)
function readRows(repo, o) {
  const f = (o && o.file) || ledgerFileFor(repo);
  let raw = ""; try { raw = fs.readFileSync(f, "utf8"); } catch (e) { return e && e.code === "ENOENT" ? [] : null; }
  const out = [];
  for (const ln of raw.split(/\r?\n/)) { if (!ln.trim()) continue; try { const r = JSON.parse(ln); if (r && r.schema === SCHEMA && typeof r.kind === "string") out.push(r); } catch { /* 깨진 줄 무시 */ } }
  return out;
}
function append(repo, row, o) {
  const f = (o && o.file) || ledgerFileFor(repo);
  return CL.appendStatsLocked(f, { schema: SCHEMA, ...row });
}

// 표본(전달 줄)과 구간 끝 — 같은 jobId 는 처음 것만 · 같은 결과(map = 보관함 원본 이름)는 한 표본이고 지금 기록을 지난 기록보다 앞세운다
// (지난 기록 채우기와 실제 전달이 엇갈려 둘 다 적혀도 읽을 때 하나로 접힘 — 쓰는 순서·경합과 무관 · 1회차 blocker 4). 반환 [{row, t0, t1}] 시각 순.
const mapKeyOf = (m) => (m ? String(m).replace(/\.md$/i, "").toLowerCase() : "");
function samplesOf(rows, extraNextT0) {
  const seen = new Set(), byMap = new Map(), list = [];
  for (const r of rows) {
    if (r.kind !== "delivered" || !r.jobId || seen.has(r.jobId)) continue;
    const t0 = msOf(r.ts); if (!Number.isFinite(t0)) continue;
    seen.add(r.jobId);
    const mk = mapKeyOf(r.map);
    if (mk && byMap.has(mk)) { const prev = byMap.get(mk); if (prev.row.backfill && !r.backfill) { prev.row = r; prev.t0 = t0; } continue; }
    const s = { row: r, t0 }; list.push(s); if (mk) byMap.set(mk, s);
  }
  list.sort((a, b) => a.t0 - b.t0);
  list.forEach((s, i) => {
    const next = i + 1 < list.length ? list[i + 1].t0 : (Number.isFinite(extraNextT0) ? extraNextT0 : Infinity);
    s.t1 = Math.min(s.t0 + WINDOW_MS, next);
  });
  return list;
}
// 닫힘 줄은 판정한 구간(t0·t1)에 묶는다 — 같은 결과 접기 등으로 표본 구간이 바뀌면 그 닫힘은 쓰지 않고 열린 표본으로 다시 판정(2회차 blocker).
// 구간 칸이 없는 옛 닫힘 줄은 그대로 인정. closedMap=jobId → 닫힘 줄들 · closedFor=지금 표본 구간과 맞는 첫 닫힘 줄.
function closedMap(rows) { const m = new Map(); for (const r of rows) if (r.kind === "closed" && r.jobId) { if (!m.has(r.jobId)) m.set(r.jobId, []); m.get(r.jobId).push(r); } return m; }
function closedFor(m, s) {
  const list = m.get(s.row.jobId); if (!list) return null;
  const t0 = iso(s.t0), t1 = Number.isFinite(s.t1) ? iso(s.t1) : "";
  return list.find((r) => (r.t0 === undefined && r.t1 === undefined) || (r.t0 === t0 && r.t1 === t1)) || null;
}
const windowOf = (s) => ({ t0: iso(s.t0), t1: iso(s.t1) });

// ── 관측 · 고침 판정 닫기 ──
// 관측(응답 경로 · 파일만 — git 없음): 열린 표본(닫힌 줄 없음)마다 짚은 파일의 지금 지문을 남긴다(확인 못 한 파일은 뺌).
// 지난 기록에서 온 표본은 전달 순간의 작업 파일 지문이 없으므로(기준 커밋 내용) 관측하지 않는다. 반환 {observed, due}(due=구간 끝이 지나 닫을 표본 수).
// o.nextT0 = 지금 새로 전달되는 표본의 T0(다음 전달 때 — 앞 표본의 T1 이 지금이 됨). o.now(ms) · o.file 은 시험용.
function observe(repo, o) {
  o = o || {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const rows = readRows(repo, o);
  if (rows === null) return { observed: 0, due: 0, unreadable: true };
  const closed = closedMap(rows);
  const open = samplesOf(rows, o.nextT0).filter((s) => !closedFor(closed, s) && Array.isArray(s.row.files) && s.row.files.length);
  let observed = 0, due = 0;
  for (const s of open) {
    if (now >= s.t1) due++;
    if (s.row.backfill) continue;
    const fp = {};
    for (const f of s.row.files) { const w = workSig(repo, f.p); if (typeof w === "string") fp[f.k] = w; }
    if (Object.keys(fp).length && append(repo, { ts: iso(now), kind: "observe", jobId: s.row.jobId, fp }, o)) observed++;
  }
  return { observed, due };
}
// 닫기(git — 응답 경로 밖 · 떨어진 실행 close-run 또는 o.sync): 구간 끝을 지난 열린 표본의 고침 판정을 닫는다.
// 동시에 두 닫기가 돌지 않게 잠금 파일(장부 옆 .closing · 10분 넘으면 끊긴 실행으로 보고 치움) · 덧붙이기 직전 장부를 다시 읽어 한 표본 한 번.
// 한 번 돈 뒤 그 사이 새로 닫을 표본이 생겼으면 다시(최대 3번).
function closeDue(repo, o) {
  o = o || {};
  const lock = ((o && o.file) || ledgerFileFor(repo)) + ".closing";
  let fd = null;
  const take = () => { try { fs.mkdirSync(path.dirname(lock), { recursive: true }); fd = fs.openSync(lock, "wx"); return true; } catch { return false; } };
  if (!take()) {
    let stale = false; try { stale = Date.now() - fs.statSync(lock).mtimeMs > CLOSE_LOCK_STALE_MS; } catch { stale = false; }
    if (stale) { try { fs.unlinkSync(lock); } catch { /* 아래가 판정 */ } }
    if (!stale || !take()) return { closed: 0, busy: true };
  }
  try {
    let total = 0;
    for (let pass = 0; pass < 3; pass++) { const n = closePass(repo, o); total += n; if (!n) break; }
    return { closed: total };
  } finally {
    try { fs.closeSync(fd); } catch { /* 이미 닫힘 */ }
    try { fs.unlinkSync(lock); } catch { /* 다음 실행이 오래된 잠금으로 치움 */ }
  }
}
function closePass(repo, o) {
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const g = { git: o.git || defaultGit, gitBuf: o.gitBuf || o.git || defaultGit };
  const rows = readRows(repo, o);
  if (rows === null) return 0;
  const closed = closedMap(rows);
  const due = samplesOf(rows, o.nextT0).filter((s) => !closedFor(closed, s) && Array.isArray(s.row.files) && s.row.files.length && now >= s.t1);
  let n = 0;
  for (const s of due) {
    let rec;
    if (s.row.backfill) { // 지난 기록 표본 — 커밋된 고침(ⓑ)으로만
      const fixed = [], notFixed = [];
      for (const f of s.row.files) (commitEvidence(repo, s.row, f, s.t0, s.t1, g) ? fixed : notFixed).push(f.k);
      rec = { fixed, notFixed, unknown: [], backfill: true };
    } else {
      const res = judgeFix(repo, s, rows.filter((r) => r.kind === "observe" && r.jobId === s.row.jobId), g);
      rec = { fixed: res.fixed, notFixed: res.notFixed, unknown: res.unknown };
    }
    const again = readRows(repo, o);
    if (again === null || closedFor(closedMap(again), s)) continue; // 같은 구간으로 이미 닫혔으면 건너뜀
    if (append(repo, { ts: iso(now), kind: "closed", jobId: s.row.jobId, ...windowOf(s), ...rec }, o)) n++;
  }
  return n;
}
// 닫을 표본이 있으면 떨어진 실행으로 닫는다(o.sync=그 자리에서 — 시험·CLI · o.noSpawn=띄우지 않음 — 시험).
function closeSoon(repo, o, due) {
  if (o.sync) return closeDue(repo, o);
  if (!(due > 0) || o.noSpawn) return { closed: 0 };
  try {
    const ch = cp.spawn(process.execPath, [__filename, "close-run", repo], { detached: true, stdio: "ignore", windowsHide: true });
    ch.unref();
    return { closed: 0, started: true };
  } catch { return { closed: 0, skipped: "spawn-failed" }; }
}
// 검증 답 처리 등에서 — 관측(파일만) 뒤 닫을 표본이 있으면 떨어진 실행으로 닫기.
function observeAndClose(repo, o) {
  o = o || {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const ob = observe(repo, { ...o, now });
  if (ob.unreadable) return ob;
  const c = closeSoon(repo, { ...o, now }, ob.due) || {};
  return { observed: ob.observed, due: ob.due, closed: Number(c.closed) || 0, ...(c.started ? { closerStarted: true } : {}), ...(c.busy ? { closerBusy: true } : {}) };
}
// ㉠ 고침 판정 — 구간 안 증거가 하나라도 있으면 '고침'(증거는 쌓이기만):
//  ⓐ 구간 안(≤ T1) 관측 중 지문이 전달 지문과 다름(고쳤다 되돌린 경우 포함 · 지운 파일은 'del')
//  ⓑ T0~T1 사이 커밋 중 그 파일의 커밋된 내용 지문이 전달 순간의 작업 파일 지문과도, 올려 둔 내용 지문과도 다름(2MB 초과는 ⓑ 안 씀)
//  증거 없이 T1 뒤 첫 관측만 다르면 '확인 불가'(바뀐 때를 모름) · 그것도 같으면 '안 고침'.
function judgeFix(repo, s, obs, g) {
  const fixed = [], notFixed = [], unknown = [];
  const t0 = s.t0, t1 = s.t1;
  const inWin = obs.filter((r) => { const t = msOf(r.ts); return Number.isFinite(t) && t >= t0 && t <= t1; });
  const after = obs.filter((r) => { const t = msOf(r.ts); return Number.isFinite(t) && t > t1; }).sort((a, b) => msOf(a.ts) - msOf(b.ts));
  for (const f of s.row.files) {
    let ev = inWin.some((r) => r.fp && typeof r.fp[f.k] === "string" && r.fp[f.k] !== f.w);
    if (!ev) ev = commitEvidence(repo, s.row, f, t0, t1, g);
    if (ev) { fixed.push(f.k); continue; }
    const firstAfter = after.find((r) => r.fp && typeof r.fp[f.k] === "string");
    if (firstAfter && firstAfter.fp[f.k] !== f.w) unknown.push(f.k); else notFixed.push(f.k);
  }
  return { fixed, notFixed, unknown };
}
function commitEvidence(repo, row, f, t0, t1, g) {
  if (typeof f.w !== "string" || typeof f.s !== "string") return false; // 전달 순간의 작업·올려 둔 지문을 모르면 ⓑ 를 쓰지 않음(올려 둔 그대로의 커밋을 고침으로 셀 수 있음 · 1회차 blocker 3)
  if (f.w === "big" || /^s:/.test(f.w)) return false; // 2MB 초과 — 커밋 내용 지문 비교 안 함
  const log = g.git(repo, ["log", "--format=%H %ct", "--since=" + iso(t0 - 1000), "HEAD", "--", f.p]);
  if (log === null) return false;
  for (const ln of String(log).split(/\r?\n/)) {
    const m = /^([0-9a-f]{7,40}) (\d+)$/.exec(ln.trim()); if (!m) continue;
    const ct = Number(m[2]) * 1000;
    if (ct < t0 || ct > t1) continue;
    const sig = blobSig(repo, m[1], f.p, g.gitBuf);
    if (sig === null || sig === "big") continue;
    if (sig !== f.w && sig !== f.s) return true;
  }
  return false;
}

// ── 전달 기록(scout-auto 결과 받기 때 · 처음 받을 때 한 번) ──
// job = scout-auto 작업 기록(result.items · result.effect{seeds, seedsCut, known, knownTruncated} · result.listSeeds 옛 칸 · startedAt · finishedAt).
// 응답 경로 — git 은 합계 3초 예산(후보 집합 2번 · 올려 둔 내용 한 묶음 2번 · HEAD 1번 = 짚은 파일 수와 무관하게 최대 5번).
// 그 순간 작업 파일 지문을 확인 못 한 파일은 짚은 곳에 넣지 않고 불확실로 센다 · 올려 둔 내용을 확인 못 하면 s=null(그 파일의 ⓑ 를 쓰지 않음).
function deliveredRowOf(repo, job, o) {
  o = o || {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const gb = budgetGit(o.git || defaultGit, Number.isFinite(o.gitBudgetMs) ? o.gitBudgetMs : RESPONSE_GIT_BUDGET_MS, RESPONSE_GIT_CALL_MS);
  const r = (job && job.result) || {};
  const eff = r.effect && typeof r.effect === "object" ? r.effect : null;
  const seedsRaw = eff && Array.isArray(eff.seeds) ? eff.seeds : Array.isArray(r.listSeeds) ? r.listSeeds : null;
  const seedsCut = eff ? eff.seedsCut === true : r.listSeedsCut === true;
  const seedKeys = seedsRaw ? new Set(seedsRaw.map((x) => (relPath(x, repo) || {}).k).filter(Boolean)) : null;
  const knownKeys = eff && Array.isArray(eff.known) ? new Set(eff.known.map((x) => (relPath(x, repo) || {}).k).filter(Boolean)) : null;
  const knownCut = !!(eff && eff.knownTruncated === true);
  const idx = candidateIndex(repo, gb);
  const cand = [], seenK = new Set(); let uncertain = 0;
  for (const it of (Array.isArray(r.items) ? r.items : []).slice(0, ITEMS_MAX)) {
    const res = resolvePath(it && it.path, repo, idx);
    if (!res) continue;
    if (res.uncertain) { uncertain++; continue; }
    if (seenK.has(res.k)) continue;
    const w = workSig(repo, res.p);
    if (w === "del" || w === "dir") continue; // 짚은 곳 = 그 순간 실제로 있는 파일
    seenK.add(res.k);
    if (w === null) { uncertain++; continue; } // 있는지·내용을 확인 못 함 — 세지 않고 불확실로
    cand.push({ res, w });
  }
  const staged = blobSigs(repo, cand.map((c) => ({ rev: "", p: c.res.p })), gb);
  const files = cand.map((c, i) => {
    const res = c.res;
    const inside = seedKeys ? (seedKeys.has(res.k) ? true : seedsCut ? null : false) : null;
    const known = inside === true ? true : knownKeys ? (knownKeys.has(res.k) ? true : knownCut ? "unknown" : false) : "unknown";
    return { p: res.p, k: res.k, in: inside, known, w: c.w, s: staged[i], ...(res.resolvedFrom ? { from: res.resolvedFrom } : {}) };
  });
  const headOut = gb(repo, ["rev-parse", "--verify", "-q", "HEAD"]);
  const t0 = msOf(job && job.startedAt), t1 = msOf(job && job.finishedAt);
  const input = r.input && typeof r.input === "object" ? { cut: !!r.input.cut, diffChars: r.input.diffChars ?? null, sentChars: r.input.sentChars ?? null } : null;
  return {
    ts: iso(now), kind: "delivered", jobId: String(job && job.id || ""), arm: job && job.arm || null,
    head: headOut === null ? "" : String(headOut).trim(), durMs: Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0 ? t1 - t0 : null,
    pkgChars: Number(r.pkgChars) || null, map: r.savedNote ? path.basename(String(r.savedNote).replace(/^.*?(\S+\.md).*$/, "$1")) : null,
    seeds: seedKeys ? seedKeys.size : null, files, uncertain, ...(input ? { input } : {}), ...(knownCut ? { knownTruncated: true } : {}),
  };
}
// 순서: 열린 표본 관측(파일만) → 전달 줄 → 닫을 표본이 있으면 떨어진 실행으로 닫기(응답 경로에 git 이력 검색 없음 · 1회차 blocker 2).
function recordDelivered(repo, job, o) {
  o = o || {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  if (!job || !job.id) return { ok: false, reason: "no-job" };
  const rows = readRows(repo, o);
  if (rows === null) return { ok: false, reason: "unreadable" }; // 장부를 못 읽으면 같은 작업인지 모름 — 쓰지 않음
  if (rows.some((r) => r.kind === "delivered" && r.jobId === job.id)) return { ok: true, dup: true };
  try { ensureBackfill(repo, { ...o, excludeJobs: [job.id], excludeMap: job.result && job.result.savedNote }); } catch { /* 지난 기록은 덤 — 실패해도 지금 기록은 남김 */ }
  let due = 0; try { due = observe(repo, { ...o, now, nextT0: now }).due; } catch { /* 관측 실패=다음 때 다시 */ }
  const row = deliveredRowOf(repo, job, { ...o, now });
  const ok = append(repo, row, o);
  try { closeSoon(repo, { ...o, now }, due); } catch { /* 다음 때 다시 */ }
  return { ok, row };
}

// ── 검증 지적 기록(codex-bridge 검증 답 처리 때) ──
// 지적 목록 v2 의 file 칸(정규화 · 이름만이면 후보 집합 전체에서 하나로 풀릴 때만). 손상 판독이면 기록하지 않는다(호출자가 parse.ok 확인).
// items = 지적마다 한 칸(같은 파일을 짚은 지적이 여럿이면 여럿 — E-2 는 지적 건수 · 1회차 blocker 6) · files = 고유 파일(E-1 ㉡ 대조용).
function findingFiles(raws, repo, idx) {
  const items = [], files = [], seenK = new Set(); let uncertain = 0;
  for (const raw of raws) {
    const res = resolvePath(raw, repo, idx);
    if (!res) continue;
    if (res.uncertain) { uncertain++; continue; }
    items.push(res.k);
    if (!seenK.has(res.k)) { seenK.add(res.k); files.push({ p: res.p, k: res.k }); }
  }
  return { items, files, uncertain };
}
const hasNameOnly = (raws) => raws.some((x) => !String(x || "").replace(/\\/g, "/").includes("/"));
function recordFindings(repo, f, o) {
  o = o || {};
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  if (!f || !f.askId || !Number.isFinite(msOf(f.startedAt))) return { ok: false, reason: "bad-input" };
  const rows = readRows(repo, o);
  if (rows === null) return { ok: false, reason: "unreadable" };
  if (rows.some((r) => r.kind === "findings" && r.askId === f.askId)) return { ok: true, dup: true };
  try { ensureBackfill(repo, o); } catch { /* 덤 */ }
  try { observeAndClose(repo, { ...o, now }); } catch { /* 다음 때 */ }
  const raws = Array.isArray(f.files) ? f.files : [];
  const idx = hasNameOnly(raws) ? candidateIndex(repo, budgetGit(o.git || defaultGit, RESPONSE_GIT_BUDGET_MS, RESPONSE_GIT_CALL_MS)) : null;
  const ff = findingFiles(raws, repo, idx);
  const row = { ts: iso(now), kind: "findings", askId: String(f.askId), startedAt: String(f.startedAt), items: ff.items, files: ff.files, uncertain: ff.uncertain };
  return { ok: append(repo, row, o), row };
}

// ── 집계(화면) ── rows → 다섯 칸 숫자. 순수 함수.
function aggregate(rows, nowMs, days) {
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const from = now - (days || SHOW_DAYS) * 24 * 3600 * 1000;
  const all = samplesOf(rows);
  const samples = all.filter((s) => s.t0 >= from && s.t0 <= now);
  const closed = closedMap(rows);
  const asks = new Map(); for (const r of rows) if (r.kind === "findings" && r.askId && !asks.has(r.askId)) asks.set(r.askId, r);
  const sampleOfTime = (t) => all.find((s) => t >= s.t0 && t <= s.t1);
  // ㉡ — 표본 구간 안에 시작한 검증의 지적 파일(표본별)
  const findKeys = new Map(); // jobId → Set(k)
  let e2num = 0, e2den = 0, e2uncertain = 0, backfill = false;
  for (const a of asks.values()) {
    const t = msOf(a.startedAt); if (!Number.isFinite(t)) continue;
    const s = sampleOfTime(t); if (!s) continue;
    if (!findKeys.has(s.row.jobId)) findKeys.set(s.row.jobId, new Set());
    for (const f of a.files || []) findKeys.get(s.row.jobId).add(f.k);
    if (s.t0 < from || s.t0 > now) continue;
    const pointed = new Set((s.row.files || []).map((x) => x.k));
    // 지적 건수 기준(같은 파일을 짚은 지적이 둘이면 둘) — items 가 없는 옛 줄은 고유 파일로
    for (const k of (Array.isArray(a.items) ? a.items : (a.files || []).map((x) => x.k))) { e2den++; if (pointed.has(k)) e2num++; }
    e2uncertain += Number(a.uncertain) || 0;
    if (a.backfill) backfill = true;
  }
  let pointed = 0, outside = 0, inUnknown = 0, uncertain = 0, durSum = 0, durN = 0;
  const e1 = { num: 0, den: 0, outNum: 0, outDen: 0, inNum: 0, inDen: 0, unknown: 0, open: 0 };
  const e3 = { num: 0, den: 0, knownUnknown: 0 };
  for (const s of samples) {
    const r = s.row;
    if (r.backfill) backfill = true;
    uncertain += Number(r.uncertain) || 0;
    if (Number.isFinite(r.durMs)) { durSum += r.durMs; durN++; }
    for (const f of r.files || []) { pointed++; if (f.in === false) outside++; else if (f.in !== true) inUnknown++; }
    const c = closedFor(closed, s); // 지금 구간으로 닫힌 판정만(구간이 바뀌었으면 판정 대기)
    if (!c) { e1.open++; continue; }
    if (c.backfill) backfill = true;
    const fx = new Set(c.fixed || []), un = new Set(c.unknown || []), fk = findKeys.get(r.jobId) || new Set();
    for (const f of r.files || []) {
      const linked = fx.has(f.k) || fk.has(f.k);
      if (!linked && un.has(f.k)) { e1.unknown++; continue; }
      e1.den++; if (linked) e1.num++;
      if (f.in === false) { e1.outDen++; if (linked) e1.outNum++; } else if (f.in === true) { e1.inDen++; if (linked) e1.inNum++; }
      if (f.in === false) {
        if (f.known === false) { e3.den++; if (linked) e3.num++; } else if (f.known !== true) e3.knownUnknown++;
      }
    }
  }
  return {
    samples: samples.length, tooFew: samples.length < MIN_SAMPLE, minSample: MIN_SAMPLE, avgMs: durN ? Math.round(durSum / durN) : null,
    pointed, outside, insideUnknown: inUnknown, uncertain, e1, e2: { num: e2num, den: e2den, uncertain: e2uncertain }, e3, backfill,
  };
}
function view(repo, o) {
  o = o || {};
  const rows = readRows(repo, o);
  if (rows === null) return null; // 판독 실패 — 화면 상자 숨김('표본 0번'으로 꾸미지 않음)
  return aggregate(rows, Number.isFinite(o.now) ? o.now : Date.now(), o.days);
}

// ── 지난 기록 채우기(사용자 결정 D-Q4 · 한 번) ── 남은 자료로 표본·지적을 만든다. 줄마다 backfill:true.
//  - 표본: 정찰 결과 보관함(저장소마다 최근 30장)의 메타 — 짚은 곳(highlights 앞 12개) · 씨앗(seedFiles) · 기준 커밋(head). 그 커밋에 있던 파일만.
//    전달 순간의 작업 파일은 알 수 없으므로 지문은 기준 커밋의 내용 · 고침 판정은 커밋된 고침만(ⓑ) — '지난 기록 포함(커밋 기준)'.
//  - 이미 아는 연결: 그때의 지도를 git 에서 다시 만들 수 있을 때만(그 커밋의 project-map/topology.json) · 아니면 '확인 불가'.
//  - 지적: 검증 답 원문(ask-jobs/*.out · 하네스 안내 꼬리 앞까지만 판독) 중 그 검증이 시작될 때 동결된 정찰 대상(작업 기록 constraintCtx.repoKey —
//    훅이 사용자 말을 받은 순간 적은 값)이 이 저장소인 것만. 그 칸이 없는 옛 기록은 당시 대상을 확인할 수 없으므로 채우지 않는다
//    (지금 계약으로 다시 풀면 대상이 바뀐 뒤 남의 장부에 적힌다 · 1회차 blocker 1 · ab-1).
//  - 이름만 적힌 짚은 곳: 그때 후보 집합(커밋 전 새 파일 포함)을 다시 만들 수 없으므로 불확실로 센다(맨 위 파일이라도 — 1회차 blocker 5).
//  - 장부 보관 기간(60일) 안의 것만. 한 번 하면 상태 파일에 적고 다시 하지 않는다.
// 지난 기록 채우기는 git 대조가 많아(보관함 30장 · 검증 원문 수백 개) 결과 받기·검증 처리를 붙잡지 않게 떨어진 실행으로 돌린다(o.sync=그 자리에서 — 시험·CLI).
// 기준 시각(cutoff = 처음 시킨 때)보다 앞의 자료만 채운다 — 그 뒤 것은 지금 기록이 남기므로 두 번 세지 않는다. 시작 표시가 1시간 안이면 다시 띄우지 않는다.
function ensureBackfill(repo, o) {
  o = o || {};
  if (o.noBackfill) return { skipped: "off" };
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const sf = o.stateFile || stateFileFor(repo);
  let st = null; try { st = JSON.parse(fs.readFileSync(sf, "utf8")); } catch { st = null; }
  if (st && st.backfilledAt) return { skipped: "done" };
  if (!o.sync && st && Number.isFinite(msOf(st.startedAt)) && now - msOf(st.startedAt) < 3600 * 1000) return { skipped: "running" };
  const cutoff = st && Number.isFinite(msOf(st.cutoff)) ? msOf(st.cutoff) : now;
  const exMap = o.excludeMap ? path.basename(String(o.excludeMap).replace(/^.*?(\S+\.md).*$/, "$1")) : (st && st.excludeMap) || "";
  try { fs.mkdirSync(path.dirname(sf), { recursive: true }); CL.atomicWrite(sf, JSON.stringify({ schema: SCHEMA, startedAt: iso(now), cutoff: iso(cutoff), excludeMap: exMap })); } catch { /* 아래가 판정 */ }
  if (!o.sync) {
    try {
      const ch = cp.spawn(process.execPath, [__filename, "backfill-run", repo], { detached: true, stdio: "ignore", windowsHide: true });
      ch.unref();
      return { started: true };
    } catch { return { skipped: "spawn-failed" }; }
  }
  const res = backfill(repo, { ...o, now, cutoff, excludeMap: exMap });
  // 장부를 못 읽어 채우지 못했으면 완료 표시를 남기지 않는다(다음 기회에 다시 — 일시 판독 오류가 지난 기록을 영영 막지 않게 · 2회차 보완)
  const done = res && res.unreadable ? {} : { backfilledAt: iso(Number.isFinite(o.now) ? o.now : Date.now()) };
  try { CL.atomicWrite(sf, JSON.stringify({ schema: SCHEMA, startedAt: iso(now), cutoff: iso(cutoff), excludeMap: exMap, ...done, ...res })); } catch { /* 다음에 다시 시도 */ }
  return res;
}
function backfill(repo, o) {
  o = o || {};
  const now = Number.isFinite(o.cutoff) ? o.cutoff : Number.isFinite(o.now) ? o.now : Date.now(); // 기준 시각 앞의 자료만
  const git = o.git || defaultGit, gitBuf = o.gitBuf || o.git || defaultGit;
  const keepFrom = now - KEEP_DAYS * 24 * 3600 * 1000;
  const rows = readRows(repo, o);
  if (rows === null) return { samples: 0, closed: 0, findings: 0, written: 0, unreadable: true };
  const haveJob = new Set(rows.filter((r) => r.kind === "delivered").map((r) => r.jobId));
  const haveMap = new Set(rows.filter((r) => r.kind === "delivered" && r.map).map((r) => String(r.map).replace(/\.md$/, ""))); // 지금 기록이 이미 센 결과
  const exMap = o.excludeMap ? path.basename(String(o.excludeMap).replace(/^.*?(\S+\.md).*$/, "$1")).replace(/\.md$/, "") : "";
  if (exMap) haveMap.add(exMap);
  // 표본
  let maps = [];
  try { maps = (o.listMaps || ((r) => require("./scout-store.js").listMaps(r, 100)))(repo); } catch { maps = []; }
  const metas = [];
  for (const m of maps) {
    if (!m || !m.file || haveMap.has(m.base)) continue;
    let meta = null; try { meta = o.readMeta ? o.readMeta(m) : JSON.parse(fs.readFileSync(String(m.file).replace(/\.md$/, ".json"), "utf8")); } catch { meta = null; }
    const t0 = msOf(meta && meta.ts);
    if (!meta || !Number.isFinite(t0) || t0 < keepFrom || t0 > now) continue;
    const jobId = "map:" + m.base;
    if (haveJob.has(jobId)) continue;
    metas.push({ m, meta, t0, jobId });
  }
  metas.sort((a, b) => a.t0 - b.t0);
  let SI = null; try { SI = require("./scout-input.js"); } catch { SI = null; }
  const newRows = [];
  for (const x of metas) {
    const head = typeof x.meta.head === "string" && /^[0-9a-f]{7,40}$/i.test(x.meta.head) && !/^0+$/.test(x.meta.head) ? x.meta.head : "";
    if (!head) continue; // 기준 커밋이 없으면 그때 파일·커밋 고침을 다시 볼 수 없음
    const seeds = Array.isArray(x.meta.seedFiles) ? x.meta.seedFiles : null;
    const seedKeys = seeds ? new Set(seeds.map((s) => (relPath(s, repo) || {}).k).filter(Boolean)) : null;
    // 이미 아는 연결 — 그 커밋의 지도(추적되는 저장소만)
    let knownKeys = null;
    if (SI && seeds) {
      const topoRaw = git(repo, ["show", head + ":project-map/topology.json"]);
      if (topoRaw !== null) { try { const K = SI.knownLinks({ topology: JSON.parse(topoRaw), seeds, ledgerPairs: [] }); knownKeys = new Set(); for (const set of K.partners.values()) for (const k of set) knownKeys.add(k); } catch { knownKeys = null; } }
    }
    const files = []; let uncertain = 0; const seenK = new Set();
    for (const h of (Array.isArray(x.meta.highlights) ? x.meta.highlights : []).slice(0, ITEMS_MAX)) {
      const r = relPath(h && h.path, repo);
      if (!r) continue;
      if (!r.k.includes("/")) { uncertain++; continue; } // 이름만 — 그때 후보 집합을 다시 못 만들어 하나로 풀 수 없음
      if (seenK.has(r.k)) continue;
      const sig = blobSig(repo, head, r.p, gitBuf);
      if (typeof sig !== "string" || sig === "del" || sig === "dir") continue; // 그때 있던 파일만(조회 실패도 뺌)
      seenK.add(r.k);
      const inside = seedKeys ? seedKeys.has(r.k) : null;
      const known = inside === true ? true : knownKeys ? knownKeys.has(r.k) : "unknown";
      files.push({ p: r.p, k: r.k, in: inside, known, w: sig, s: sig });
    }
    newRows.push({ ts: iso(x.t0), kind: "delivered", jobId: x.jobId, arm: x.meta.arm || null, head, durMs: null, pkgChars: null, map: x.m.base + ".md", seeds: seedKeys ? seedKeys.size : null, files, uncertain, backfill: true });
  }
  // 고침 판정(커밋 기준) — 구간 끝이 지난 표본만
  const allSamples = samplesOf(rows.concat(newRows));
  for (const nr of newRows) {
    const s = allSamples.find((y) => y.row === nr);
    if (!s || !Number.isFinite(s.t1) || s.t1 > now) continue;
    const fixed = [], notFixed = [];
    for (const f of nr.files) (commitEvidence(repo, nr, f, s.t0, s.t1, { git, gitBuf }) ? fixed : notFixed).push(f.k);
    newRows.push({ ts: iso(s.t1), kind: "closed", jobId: nr.jobId, ...windowOf(s), fixed, notFixed, unknown: [], backfill: true });
  }
  // 지적
  const haveAsk = new Set(rows.filter((r) => r.kind === "findings").map((r) => r.askId));
  let nAsk = 0;
  const jobsDir = o.askJobsDir || path.join(CL.BRIDGE_DIR, "ask-jobs");
  let names = []; try { names = fs.readdirSync(jobsDir).filter((f) => /^ask-[a-z0-9]+-[0-9a-f]+\.json$/.test(f)); } catch { names = []; }
  const repoKey = CL.repoKeyOf(repo);
  let idx = null;
  for (const n of names) {
    let job = null; try { job = JSON.parse(fs.readFileSync(path.join(jobsDir, n), "utf8")); } catch { continue; }
    const t = msOf(job && job.createdAt);
    if (!job || !job.id || !Number.isFinite(t) || t < keepFrom || t > now || haveAsk.has(job.id)) continue;
    const frozen = job.constraintCtx && typeof job.constraintCtx.repoKey === "string" ? job.constraintCtx.repoKey : "";
    if (!frozen || frozen !== repoKey) continue; // 당시 대상이 이 저장소로 확인된 검증만(ab-1 — 확인 못 하면 채우지 않음)
    let out = ""; try { out = fs.readFileSync(path.join(jobsDir, n.replace(/\.json$/, ".out")), "utf8"); } catch { continue; }
    const cut = out.search(/\n---\n\[(Claude 처리 안내|Claude handling note)/); // 하네스 안내 꼬리는 지적 목록처럼 보이는 줄이 있어 앞(검증 담당 답)까지만
    const parse = CL.parseFindingsBlock(cut >= 0 ? out.slice(0, cut) : out);
    if (!parse || !parse.ok) continue; // 손상·없음은 기록하지 않음
    const raws = (parse.findings || []).map((x) => x && x.file).filter(Boolean);
    if (hasNameOnly(raws) && idx === null) idx = candidateIndex(repo, git) || false;
    const ff = findingFiles(raws, repo, idx || null);
    newRows.push({ ts: iso(t), kind: "findings", askId: String(job.id), startedAt: String(job.createdAt), items: ff.items, files: ff.files, uncertain: ff.uncertain, backfill: true });
    nAsk++;
  }
  // 쓰기 직전 장부를 다시 읽어 그 사이 지금 기록이 센 결과(같은 map)·같은 검증은 뺀다(읽을 때도 samplesOf 가 한 표본으로 접음 — 겹침을 줄이는 것)
  const fresh = readRows(repo, o);
  if (fresh === null) return { samples: 0, closed: 0, findings: 0, written: 0, unreadable: true };
  const liveMap = new Set(fresh.filter((r) => r.kind === "delivered" && r.map).map((r) => mapKeyOf(r.map)));
  const askNow = new Set(fresh.filter((r) => r.kind === "findings").map((r) => r.askId));
  const dropJob = new Set(newRows.filter((r) => r.kind === "delivered" && liveMap.has(mapKeyOf(r.map))).map((r) => r.jobId));
  const keep = newRows.filter((r) => !((r.kind === "delivered" || r.kind === "closed") && dropJob.has(r.jobId)) && !(r.kind === "findings" && askNow.has(r.askId)));
  keep.sort((a, b) => msOf(a.ts) - msOf(b.ts));
  let written = 0;
  for (const r of keep) if (append(repo, r, o)) written++;
  return { samples: keep.filter((r) => r.kind === "delivered").length, closed: keep.filter((r) => r.kind === "closed").length, findings: keep.filter((r) => r.kind === "findings").length, written };
}

// CLI(점검용): node scout-effect.js view <repo> · backfill <repo>
if (require.main === module) {
  const [sub, repo] = process.argv.slice(2);
  if (!repo) { console.log("사용: " + CL.bridgeCmd("scout-effect.js", "view|backfill <저장소 경로>")); process.exit(2); }
  if (sub === "view") console.log(JSON.stringify(view(repo), null, 1));
  else if (sub === "backfill") console.log(JSON.stringify(ensureBackfill(repo, { sync: true }), null, 1));
  else if (sub === "backfill-run") { try { ensureBackfill(repo, { sync: true }); } catch { /* 다음 기회에 다시 */ } }
  else if (sub === "close-run") { try { closeDue(repo, {}); } catch { /* 다음 관측 때 다시 띄움 */ } }
  else { console.log("모르는 명령: " + sub); process.exit(2); }
}

module.exports = {
  SCHEMA, WINDOW_MS, SHOW_DAYS, HASH_MAX, KNOWN_MAX, SEEDS_MAX, ITEMS_MAX, MIN_SAMPLE, RESPONSE_GIT_BUDGET_MS, RESPONSE_GIT_CALL_MS, CLOSE_LOCK_STALE_MS,
  ledgerFileFor, stateFileFor, relPath, candidateIndex, resolvePath, contentSig, workSig, blobSig, blobSigs, defaultGit, budgetGit,
  readRows, samplesOf, observe, closeDue, observeAndClose, judgeFix, commitEvidence, deliveredRowOf, recordDelivered, recordFindings, findingFiles,
  aggregate, view, ensureBackfill, backfill,
};
