// 정찰 효과 통계(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §10 묶음 E) — 임시 git 저장소에서 시각을 정한 커밋으로 실제 판정을 돌린다.
// 장부·상태 파일은 임시 폴더(o.file · o.stateFile)로 — 실제 ~/.codex-bridge 에는 쓰지 않는다.
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const SE = require(path.join(ROOT, "bridge", "scout-effect.js"));
const norm = (s) => s.replace(/\r\n?/g, "\n");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); });

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "scout-effect-"));
const H = 3600 * 1000, D = 24 * H;
const T0 = Date.parse("2026-11-01T00:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
function mkRepo(opts) {
  const r = path.join(TMP, "r" + (++seq));
  fs.mkdirSync(r, { recursive: true });
  g(r, ["init", "-q"]); g(r, ["config", "user.email", "t@t"]); g(r, ["config", "user.name", "t"]); g(r, ["config", "commit.gpgsign", "false"]);
  if (opts && opts.autocrlf) g(r, ["config", "core.autocrlf", "true"]); else g(r, ["config", "core.autocrlf", "false"]);
  return r;
}
function g(repo, args, env) {
  const r = cp.spawnSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, ...(env || {}) }, windowsHide: true });
  if (r.status !== 0) throw new Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout;
}
function write(repo, rel, text) { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAt(repo, msg, ms, all) {
  if (all !== false) g(repo, ["add", "-A"]);
  const d = iso(ms);
  g(repo, ["commit", "-q", "-m", msg], { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d });
}
function job(id, items, effect, startedMs, finishedMs) {
  return { id, arm: "codex", startedAt: iso(startedMs), finishedAt: iso(finishedMs), result: { items: items.map((p) => ({ path: p, note: "" })), effect, savedNote: path.join(TMP, id + ".md") } };
}
// sync=고침 판정 닫기를 그 자리에서(제품은 떨어진 실행 close-run — [12] 에서 따로 시험)
function ledgerOf(name) { return { file: path.join(TMP, name + ".jsonl"), stateFile: path.join(TMP, name + ".state.json"), noBackfill: true, sync: true }; }
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const gitCount = () => { const c = { n: 0 }; c.fn = (repo, args, asBuf, opts) => { c.n++; return SE.defaultGit(repo, args, asBuf, opts); }; return c; };
// fs 판독 오류 주입(권한·잠김 — 실제 디스크에서 만들기 어려운 오류를 같은 함수 경로로)
function withFsErrors(map, fn) {
  const st0 = fs.statSync, rd0 = fs.readFileSync;
  const hit = (p, kind) => { const k = Object.keys(map).find((x) => String(p).replace(/\\/g, "/").endsWith(x) && map[x].on === kind); return k ? map[k].code : null; };
  fs.statSync = function (p, ...a) { const c = hit(p, "stat"); if (c) { const e = new Error(c); e.code = c; throw e; } return st0.call(fs, p, ...a); };
  fs.readFileSync = function (p, ...a) { const c = hit(p, "read"); if (c) { const e = new Error(c); e.code = c; throw e; } return rd0.call(fs, p, ...a); };
  try { return fn(); } finally { fs.statSync = st0; fs.readFileSync = rd0; }
}
const rowsOf = (o) => SE.readRows("", o);

console.log("[1] 경로 대조 — 저장소 기준 정확한 경로(역슬래시 · 대소문자 · 앞 ./ · 줄 번호 · 저장소 밖 제외)");
{
  const repo = "D:/work/proj";
  const k = (x) => (SE.relPath(x, repo) || {}).k || null;
  ok(k(".\\src\\A.js") === "src/a.js" && k("SRC/a.js") === "src/a.js" && k("./src/a.js") === "src/a.js" && k("src/a.js:12") === "src/a.js" && k("src/a.js:12:3") === "src/a.js", "역슬래시·대소문자·앞 ./·끝 줄 번호를 정리해 같은 열쇠");
  ok(k("D:/work/proj/src/a.js") === "src/a.js" && k("d:\\WORK\\proj\\src\\a.js") === "src/a.js", "저장소 안 절대 경로는 상대로");
  ok(k("D:/other/src/a.js") === null && k("/etc/passwd") === null && k("../x.js") === null && k("src/../../x.js") === null && k("https://x/y.js") === null && k("") === null, "저장소 밖 절대 경로·..·주소·빈 값은 제외");
}

console.log("[2] 이름만 적힌 항목 — 전달 순간의 후보 집합(추적 ∪ 무시 밖 새 파일)에서 하나로 풀릴 때만");
{
  const r = mkRepo();
  write(r, "src/util.js", "u"); write(r, "a/index.js", "1"); write(r, "b/index.js", "2"); write(r, "README.md", "r"); write(r, ".gitignore", "ignored.js\n");
  commitAt(r, "init", T0 - 2 * D);
  write(r, "src/newone.js", "n"); write(r, "ignored.js", "i");
  const idx = SE.candidateIndex(r, (repo, args) => { try { return cp.spawnSync("git", args, { cwd: repo, encoding: "utf8" }).stdout; } catch { return null; } });
  const res = (x) => SE.resolvePath(x, r, idx);
  ok(res("util.js").k === "src/util.js" && res("util.js").resolvedFrom === "util.js", "하나로 풀림(추적 파일)");
  ok(res("newone.js").k === "src/newone.js", "하나로 풀림(커밋 전 새 파일 포함)");
  ok(res("index.js").uncertain === true, "여럿이면 불확실");
  ok(res("nothere.js").uncertain === true && res("ignored.js").uncertain === true, "없거나 무시 대상이면 불확실");
  ok(res("README.md").k === "readme.md" && res("README.md").resolvedFrom === undefined, "저장소 맨 위 파일(하나뿐)");
  ok(res("SRC/UTIL.JS").p === "src/util.js", "폴더가 적힌 경로는 후보 집합의 표기(대소문자)로 — git 조회가 대소문자를 가림");
  // 1회차 blocker 5 — 맨 위 파일이 있어도 같은 이름이 하위 폴더에 또 있으면 하나로 풀리지 않음
  const r2 = mkRepo();
  write(r2, "settings.js", "root"); write(r2, "src/settings.js", "sub"); commitAt(r2, "init", T0 - 2 * D);
  const idx2 = SE.candidateIndex(r2, SE.defaultGit);
  ok(SE.resolvePath("settings.js", r2, idx2).uncertain === true, "settings.js 와 src/settings.js 가 함께 있으면 이름만 적힌 settings.js 는 불확실(맨 위 파일로 확정하지 않음)");
  ok(SE.resolvePath("./settings.js", r2, idx2).uncertain === true && SE.resolvePath("src/settings.js", r2, idx2).k === "src/settings.js", "앞 ./ 만 붙은 이름도 같음 · 폴더가 적히면 그대로");
}

console.log("[3] 전달 기록 — 안/밖 · 이미 아는 연결(저장된 집합으로만) · 실제 있는 파일만 · 같은 작업은 한 번");
{
  const r = mkRepo();
  write(r, "src/a.js", "a1"); write(r, "src/b.js", "b1"); write(r, "src/c.js", "c1");
  commitAt(r, "init", T0 - D);
  const o = ledgerOf("deliv");
  const j = job("scout-aaaa-00000001", ["src/a.js", "src/b.js", "src/c.js", "src/nothere.js", "c.js"], { seeds: ["src/a.js"], known: ["src/c.js"] }, T0 - 3 * 60000, T0 - 60000);
  const r1 = SE.recordDelivered(r, j, { ...o, now: T0 });
  const row = r1.row;
  const by = (p) => row.files.find((f) => f.k === p);
  ok(r1.ok && row.files.length === 3 && !by("src/nothere.js"), "없는 파일은 짚은 곳에서 뺌 · 같은 파일 두 번(c.js 이름만)은 한 번");
  ok(by("src/a.js").in === true && by("src/b.js").in === false && by("src/c.js").in === false, "씨앗이면 안 · 아니면 밖");
  ok(by("src/b.js").known === false && by("src/c.js").known === true && by("src/a.js").known === true, "이미 아는 연결은 꾸러미 때 저장된 집합으로만 판정");
  ok(row.durMs === 2 * 60000 && /^[0-9a-f]{40}$/.test(row.head), "걸린 시간 · 그 순간 HEAD");
  const r2 = SE.recordDelivered(r, j, { ...o, now: T0 + H });
  ok(r2.dup === true && rowsOf(o).filter((x) => x.kind === "delivered").length === 1, "같은 작업을 다시 받아도 한 번");
  // 옛 작업(효과 칸 없음)·잘린 이미 아는 목록
  const o2 = ledgerOf("deliv-old");
  const rr = SE.recordDelivered(r, { id: "scout-aaaa-00000002", arm: "self", startedAt: iso(T0), finishedAt: iso(T0), result: { items: [{ path: "src/b.js" }], listSeeds: ["src/a.js"] } }, { ...o2, now: T0 }).row;
  ok(rr.files[0].in === false && rr.files[0].known === "unknown", "효과 칸 없는 옛 작업 — 안/밖은 옛 씨앗 칸으로 · 이미 아는 연결은 확인 불가");
  const o3 = ledgerOf("deliv-trunc");
  const rt = SE.recordDelivered(r, job("scout-aaaa-00000003", ["src/b.js"], { seeds: ["src/a.js"], known: ["src/c.js"], knownTruncated: true }, T0, T0), { ...o3, now: T0 }).row;
  ok(rt.files[0].known === "unknown" && rt.knownTruncated === true, "이미 아는 목록이 잘렸으면 목록 밖은 확인 불가");
  const o4 = ledgerOf("deliv-cut");
  const rc = SE.recordDelivered(r, job("scout-aaaa-00000004", ["src/b.js"], { seeds: ["src/a.js"], seedsCut: true, known: [] }, T0, T0), { ...o4, now: T0 }).row;
  ok(rc.files[0].in === null, "씨앗 목록이 잘렸으면 안/밖을 확정하지 않음");
  // 1회차 blocker 3 — 전달 순간 작업 파일을 확인 못 하면(권한 오류) 짚은 곳에 넣지 않고 불확실로
  const o5 = ledgerOf("deliv-perm");
  const rp = withFsErrors({ "src/b.js": { on: "stat", code: "EACCES" } }, () => SE.recordDelivered(r, job("scout-aaaa-00000005", ["src/a.js", "src/b.js"], { seeds: [], known: [] }, T0, T0), { ...o5, now: T0 }).row);
  ok(rp.files.length === 1 && rp.files[0].k === "src/a.js" && rp.uncertain === 1, "그 순간 판독 실패 파일은 짚은 곳 밖 · 불확실 1");
  ok(typeof rp.files[0].s === "string" && rp.files[0].s.startsWith("h:"), "올려 둔 내용 지문(한 묶음 조회)");
}

console.log("[4] 고침 판정(㉠) — 구간 경계 · 전달 전 고침을 그대로 커밋 · 부분 스테이징 · 고쳤다 되돌림 · T1 뒤에만 다름");
{
  const r = mkRepo();
  write(r, "src/pre.js", "p0"); write(r, "src/stage.js", "s0"); write(r, "src/later.js", "l0"); write(r, "src/revert.js", "r0"); write(r, "src/after.js", "f0"); write(r, "src/commit.js", "c0"); write(r, "src/same.js", "x0");
  commitAt(r, "init", T0 - D);
  // 전달 전 고침: pre.js 를 고쳐 둔 채(작업 파일) · stage.js 는 s1 을 올려 두고 작업 파일은 s2
  // T0 바로 앞(1초 전) 커밋(내용 l1) 뒤 작업 파일을 l2 로 바꿔 올려 둠 — 전달 지문(l2)과 다른 내용의 커밋이지만 구간 밖(T0 앞)이라 증거가 아님
  write(r, "src/later.js", "l1"); g(r, ["add", "src/later.js"]); commitAt(r, "before-T0", T0 - 1000, false);
  write(r, "src/later.js", "l2"); g(r, ["add", "src/later.js"]);
  write(r, "src/pre.js", "p1");
  write(r, "src/stage.js", "s1"); g(r, ["add", "src/stage.js"]); write(r, "src/stage.js", "s2");
  const o = ledgerOf("fix");
  const items = ["src/pre.js", "src/stage.js", "src/later.js", "src/revert.js", "src/after.js", "src/commit.js", "src/same.js"];
  SE.recordDelivered(r, job("scout-bbbb-00000001", items, { seeds: [], known: [] }, T0 - 60000, T0), { ...o, now: T0 });
  // 구간 안: revert.js 고쳤다가(관측) 되돌림 · commit.js 는 새 내용으로 커밋 · pre.js 는 전달 전 내용 그대로 커밋 · stage.js 는 올려 둔 s1 만 커밋
  write(r, "src/revert.js", "r1");
  SE.observeAndClose(r, { ...o, now: T0 + H });
  write(r, "src/revert.js", "r0");
  write(r, "src/commit.js", "c1"); g(r, ["add", "src/commit.js"]); g(r, ["add", "src/pre.js"]);
  ok(g(r, ["diff", "--cached", "--name-only"]).includes("src/stage.js"), "(전제) 커밋 직전 stage.js 는 전달 전에 올려 둔 s1 이 그대로 올라가 있음");
  commitAt(r, "in-window", T0 + 2 * H, false); // commit.js(c1) · pre.js(p1 — 전달 전 작업 파일 그대로) · stage.js(s1 — 전달 전 올려 둔 것 그대로)
  const oNext = { ...o, now: T0 + 5 * H, nextT0: T0 + 5 * H };
  write(r, "src/same.js", "x0");
  SE.observeAndClose(r, oNext); // 다음 전달 때 — T1 = T0+5h 로 닫힘
  const closed = rowsOf(o).find((x) => x.kind === "closed");
  const has = (arr, p) => (arr || []).includes(p);
  ok(!!closed, "다음 전달 때 앞 표본의 고침 판정이 닫힘");
  ok(has(closed.fixed, "src/commit.js"), "구간 안 커밋에서 내용이 바뀐 파일 = 고침(ⓑ)");
  ok(has(closed.fixed, "src/revert.js"), "고쳤다 되돌린 파일 = 고침(구간 안 관측이 달랐음 · ⓐ)");
  ok(has(closed.notFixed, "src/pre.js"), "전달 전에 고친 작업 파일을 전달 뒤 그대로 커밋 = 안 고침");
  ok(has(closed.notFixed, "src/stage.js"), "전달 전에 올려 둔 내용을 전달 뒤 그대로 커밋 = 안 고침(부분 스테이징)");
  ok(has(closed.notFixed, "src/later.js"), "T0 직전 커밋(전달 지문과 내용이 달라도)은 증거가 아님");
  ok(has(closed.notFixed, "src/same.js") && !has(closed.unknown, "src/same.js"), "바뀐 것 없음 = 안 고침");
  // 3일 끝 · T1 뒤에만 다름 = 확인 불가
  const r2 = mkRepo(); write(r2, "x.js", "0"); commitAt(r2, "init", T0 - D);
  const o2 = ledgerOf("fix-expire");
  SE.recordDelivered(r2, job("scout-bbbb-00000002", ["x.js"], { seeds: [], known: [] }, T0, T0), { ...o2, now: T0 });
  write(r2, "x.js", "1"); commitAt(r2, "after T1", T0 + 3 * D + 12 * H); // 구간 끝(T0+3일) 뒤 커밋 — 증거 아님 · 구간 안 관측 없음
  SE.observeAndClose(r2, { ...o2, now: T0 + 4 * D });
  const c2 = rowsOf(o2).find((x) => x.kind === "closed");
  ok(!!c2 && has(c2.unknown, "x.js"), "3일 뒤 첫 관측에서만 다름 = 확인 불가(구간 끝 뒤 커밋은 고침 증거가 아님)");
  // 구간 안(3일 안) 관측이 있으면 고침
  const r3 = mkRepo(); write(r3, "y.js", "0"); commitAt(r3, "init", T0 - D);
  const o3 = ledgerOf("fix-inwin");
  SE.recordDelivered(r3, job("scout-bbbb-00000003", ["y.js"], { seeds: [], known: [] }, T0, T0), { ...o3, now: T0 });
  write(r3, "y.js", "1");
  SE.observeAndClose(r3, { ...o3, now: T0 + 2 * D });
  ok(!rowsOf(o3).some((x) => x.kind === "closed"), "구간이 끝나기 전에는 닫지 않음(관측만)");
  SE.observeAndClose(r3, { ...o3, now: T0 + 4 * D });
  ok(has(rowsOf(o3).find((x) => x.kind === "closed").fixed, "y.js"), "구간 안 관측이 달랐으면 3일 뒤 닫을 때 고침");
  // 1회차 blocker 3 — 판독 실패를 부재로 보지 않음(가짜 고침 없음)
  const r4 = mkRepo(); write(r4, "p.js", "0"); write(r4, "q.js", "0"); write(r4, "src/k.js", "k"); commitAt(r4, "init", T0 - D);
  const head4 = g(r4, ["rev-parse", "HEAD"]).trim();
  const o4 = ledgerOf("fix-perm");
  SE.recordDelivered(r4, job("scout-bbbb-00000004", ["p.js", "q.js"], { seeds: [], known: [] }, T0, T0), { ...o4, now: T0 });
  withFsErrors({ "/p.js": { on: "stat", code: "EACCES" }, "/q.js": { on: "read", code: "EBUSY" } }, () => {
    ok(SE.workSig(r4, "p.js") === null && SE.workSig(r4, "q.js") === null, "권한 오류(stat)·잠김(읽기)은 'del'·크기 지문이 아니라 모름(null)");
    SE.observeAndClose(r4, { ...o4, now: T0 + H }); // 구간 안 관측 — 두 파일 모두 판독 실패
  });
  ok(!rowsOf(o4).some((x) => x.kind === "observe"), "판독 실패 파일은 관측 줄에 넣지 않음(남길 지문이 없으면 줄 없음)");
  ok(SE.workSig(r4, "nothere.js") === "del" && SE.workSig(r4, "p.js/x") === "del", "확인된 부재(ENOENT · ENOTDIR)만 'del'");
  SE.observeAndClose(r4, { ...o4, now: T0 + 4 * D });
  const c4 = rowsOf(o4).find((x) => x.kind === "closed");
  ok(!!c4 && has(c4.notFixed, "p.js") && has(c4.notFixed, "q.js") && !c4.fixed.length, "실제 변경 없이 판독 오류만 있었으면 고침이 아님(반례: EACCES → fixed 이던 것)");
  ok(SE.blobSig(r4, "", "nothere.js", SE.defaultGit) === "none" && SE.blobSig(r4, head4, "nothere.js", SE.defaultGit) === "del" && SE.blobSig(r4, head4, "src", SE.defaultGit) === "dir", "git 이 '없음'이라 답한 것만 부재(올려 둔 것 없음 none · 그 커밋에 없음 del) · 폴더는 dir");
  ok(SE.blobSig(r4, "", "p.js", () => null) === null && SE.blobSig(r4, head4, "p.js", () => null) === null, "조회 실패는 모름(null — 반례: 실패가 none·del 이던 것)");
  const sigs = SE.blobSigs(r4, [{ rev: head4, p: "p.js" }, { rev: head4, p: "gone.js" }, { rev: "", p: "q.js" }], SE.defaultGit);
  ok(sigs[0] === SE.contentSig("0") && sigs[1] === "del" && sigs[2] === SE.contentSig("0"), "여러 개를 한 묶음으로 조회해도 자리별 지문이 맞음");
  // 커밋 내용 조회 실패는 고침 증거가 아님 · 올려 둔 지문을 모르면 ⓑ 를 쓰지 않음
  write(r4, "p.js", "1"); commitAt(r4, "in-window", T0 + 2 * H);
  const row4 = rowsOf(o4).find((x) => x.kind === "delivered"), f4 = row4.files.find((x) => x.k === "p.js");
  ok(SE.commitEvidence(r4, row4, f4, T0, T0 + D, { git: SE.defaultGit, gitBuf: SE.defaultGit }) === true, "(전제) 구간 안 커밋이 내용을 바꿈 = 고침 증거");
  ok(SE.commitEvidence(r4, row4, f4, T0, T0 + D, { git: SE.defaultGit, gitBuf: () => null }) === false, "커밋 내용 조회가 실패하면 증거가 아님(반례: 조회 실패 → del → 고침 이던 것)");
  ok(SE.commitEvidence(r4, row4, { ...f4, s: null }, T0, T0 + D, { git: SE.defaultGit, gitBuf: SE.defaultGit }) === false, "전달 때 올려 둔 내용을 확인 못 했으면 그 파일의 ⓑ 를 쓰지 않음");
}

console.log("[5] 줄 끝만 다른 내용(core.autocrlf) · 2MB 넘는 파일");
{
  const r = mkRepo({ autocrlf: true });
  write(r, "w.js", "a\nb\n"); commitAt(r, "init", T0 - D);
  write(r, "w.js", "a\r\nb2\r\n"); // 전달 전 고침(작업 파일 CRLF)
  const o = ledgerOf("crlf");
  SE.recordDelivered(r, job("scout-cccc-00000001", ["w.js"], { seeds: [], known: [] }, T0, T0), { ...o, now: T0 });
  commitAt(r, "same content", T0 + H); // 저장소에는 LF 로 — 내용은 전달 순간 작업 파일과 같음
  SE.observeAndClose(r, { ...o, now: T0 + 4 * D });
  const c = rowsOf(o).find((x) => x.kind === "closed");
  ok(c && c.notFixed.includes("w.js"), "줄 끝만 다른 커밋은 고침으로 세지 않음(줄 끝을 맞춘 내용 지문)");
  const big = Buffer.alloc(SE.HASH_MAX + 10, 65);
  const r2 = mkRepo(); fs.writeFileSync(path.join(r2, "big.bin"), big); commitAt(r2, "init", T0 - D);
  const o2 = ledgerOf("big");
  const row = SE.recordDelivered(r2, job("scout-cccc-00000002", ["big.bin"], { seeds: [], known: [] }, T0, T0), { ...o2, now: T0 }).row;
  ok(/^s:/.test(row.files[0].w) && row.files[0].s === "big", "2MB 넘는 파일은 크기·수정 시각 지문 · 올려 둔 내용은 'big'");
  ok(SE.commitEvidence(r2, row, row.files[0], T0, T0 + D, { git: (repo, a) => { throw new Error("부르면 안 됨"); }, gitBuf: null }) === false, "2MB 넘는 파일은 커밋 내용 비교(ⓑ)를 하지 않음");
}

console.log("[6] 집계 — 다섯 칸(안/밖 · 이어진 곳 · 검증 지적 · 새로 찾은 곳) · 늦게 온 검증 답 · 같은 검증 한 번 · 표본 부족");
{
  const r = mkRepo();
  write(r, "src/a.js", "a"); write(r, "src/b.js", "b"); write(r, "src/c.js", "c"); write(r, "src/d.js", "d");
  commitAt(r, "init", T0 - D);
  const o = ledgerOf("agg");
  // 표본 1: a(안) · b(밖·모름 연결 아님=새로) · c(밖·이미 앎) · d(밖·새로)
  SE.recordDelivered(r, job("scout-dddd-00000001", ["src/a.js", "src/b.js", "src/c.js", "src/d.js"], { seeds: ["src/a.js"], known: ["src/c.js"] }, T0 - 60000, T0), { ...o, now: T0 });
  write(r, "src/b.js", "b2"); // b 고침
  SE.recordFindings(r, { askId: "ask-1", startedAt: iso(T0 + 30 * 60000), files: ["src/c.js", "src/x.js", "index.js"] }, { ...o, now: T0 + H });
  SE.recordFindings(r, { askId: "ask-1", startedAt: iso(T0 + 30 * 60000), files: ["src/c.js"] }, { ...o, now: T0 + 2 * H });
  ok(rowsOf(o).filter((x) => x.kind === "findings").length === 1, "같은 검증(askId)은 한 번만 기록");
  // 표본 2(다음 전달) — 표본 1 이 닫힘
  SE.recordDelivered(r, job("scout-dddd-00000002", ["src/d.js"], { seeds: [], known: [] }, T0 + 5 * H, T0 + 5 * H), { ...o, now: T0 + 5 * H });
  let v = SE.aggregate(rowsOf(o), T0 + 6 * H);
  ok(v.samples === 2 && v.pointed === 5 && v.outside === 4, "② 짚은 파일 5개 중 바뀐 파일 밖 4개(열린 표본 포함)");
  // 닫힌 표본 1: a 안·안 고침 · b 밖·고침 · c 밖·검증 지적(㉡) · d 밖·안 고침
  ok(v.e1.den === 4 && v.e1.num === 2 && v.e1.outDen === 3 && v.e1.outNum === 2 && v.e1.inDen === 1 && v.e1.inNum === 0 && v.e1.open === 1, "③ 닫힌 표본만 — 4개 중 2개(밖 2/3 · 안 0/1) · 판정 대기 1번");
  ok(v.e2.den === 2 && v.e2.num === 1 && v.e2.uncertain === 1, "④ 구간 안에 시작한 검증의 지적 2개 중 정찰이 짚은 것 1(이름만 여럿 → 불확실 1)");
  ok(v.e3.den === 2 && v.e3.num === 1, "⑤ 새로 찾은 곳(밖·이미 아는 연결에 없음) b·d 2개 중 이어진 것 1");
  ok(v.tooFew === true && v.minSample === 5, "표본 5번 미만이면 표본 부족");
  // 늦게 온 검증 답 — 표본 1 이 닫힌 뒤 기록돼도 시작 시각으로 표본 1 에 붙음(d 를 짚음)
  SE.recordFindings(r, { askId: "ask-late", startedAt: iso(T0 + 4 * H), files: ["src/d.js"] }, { ...o, now: T0 + 8 * H });
  v = SE.aggregate(rowsOf(o), T0 + 9 * H);
  ok(v.e2.den === 3 && v.e2.num === 2 && v.e1.num === 3 && v.e3.num === 2, "늦게 온 답도 시작 시각의 표본에 더해짐(④ 2/3 · ③ 3 · ⑤ 2)");
  // 구간 밖에 시작한 검증은 세지 않음
  SE.recordFindings(r, { askId: "ask-before", startedAt: iso(T0 - 2 * H), files: ["src/a.js"] }, { ...o, now: T0 + 9 * H });
  ok(SE.aggregate(rowsOf(o), T0 + 9 * H).e2.den === 3, "어느 표본 구간에도 없는 검증 지적은 세지 않음");
  // 30일 밖 표본은 화면 집계에서 빠짐
  ok(SE.aggregate(rowsOf(o), T0 + 40 * D).samples === 0, "30일이 지난 표본은 집계 밖");
  // ⑤ 는 바뀐 파일 밖만 — 안쪽 파일이 '이미 아는 연결 아님'으로 적혀 있어도 세지 않음(집계 규칙 자체)
  const synth = [{ schema: SE.SCHEMA, kind: "delivered", ts: iso(T0), jobId: "s1", files: [{ p: "in.js", k: "in.js", in: true, known: false, w: "h:1" }, { p: "out.js", k: "out.js", in: false, known: false, w: "h:2" }] }, { schema: SE.SCHEMA, kind: "closed", ts: iso(T0 + 4 * D), jobId: "s1", fixed: ["in.js", "out.js"], notFixed: [], unknown: [] }];
  const vs = SE.aggregate(synth, T0 + 5 * D);
  ok(vs.e3.den === 1 && vs.e3.num === 1 && vs.e1.inDen === 1, "⑤ 새로 찾은 곳은 바뀐 파일 밖만 셈");
  // 표본 5번 이상이면 표본 부족 아님
  const rows5 = [];
  for (let i = 0; i < 5; i++) rows5.push({ schema: SE.SCHEMA, kind: "delivered", ts: iso(T0 + i * H), jobId: "j" + i, files: [] });
  ok(SE.aggregate(rows5, T0 + 6 * H).tooFew === false, "표본 5번이면 숫자를 보임");
  // 1회차 blocker 6 — 같은 파일을 짚은 지적이 여럿이면 지적 건수대로(E-2) · E-1 대조는 고유 파일
  const rm = mkRepo(); write(rm, "a.js", "a"); write(rm, "b.js", "b"); commitAt(rm, "init", T0 - D);
  const om = ledgerOf("mult");
  SE.recordDelivered(rm, job("scout-dddd-00000003", ["a.js"], { seeds: [], known: [] }, T0, T0), { ...om, now: T0 });
  const rf = SE.recordFindings(rm, { askId: "ask-mult", startedAt: iso(T0 + H), files: ["a.js", "a.js", "b.js"] }, { ...om, now: T0 + 2 * H }).row;
  ok(rf.items.join() === "a.js,a.js,b.js" && rf.files.length === 2, "지적마다 한 칸(A 2건 · B 1건) · 고유 파일 2");
  const vm = SE.aggregate(rowsOf(om), T0 + 3 * H);
  ok(vm.e2.num === 2 && vm.e2.den === 3, "정찰이 A 만 짚었으면 ④ = 2/3(반례: 1/2 이던 것)");
  // 옛 줄(items 없음)은 고유 파일로 센다
  const old = [{ schema: SE.SCHEMA, kind: "delivered", ts: iso(T0), jobId: "o1", files: [{ p: "a.js", k: "a.js", in: false, known: false, w: "h:1", s: "none" }] }, { schema: SE.SCHEMA, kind: "findings", ts: iso(T0 + H), askId: "ask-old", startedAt: iso(T0 + H), files: [{ p: "a.js", k: "a.js" }, { p: "b.js", k: "b.js" }], uncertain: 0 }];
  ok(SE.aggregate(old, T0 + 2 * H).e2.den === 2, "items 칸 없는 옛 지적 줄도 읽힘");
}

console.log("[7] 장부 — 60일 정리 · 깨진 줄 무시");
{
  const o = ledgerOf("trim");
  fs.writeFileSync(o.file, JSON.stringify({ schema: SE.SCHEMA, kind: "delivered", ts: iso(Date.now() - 61 * D), jobId: "old", files: [] }) + "\n{깨진 줄\n");
  const r = mkRepo(); write(r, "a.js", "a"); commitAt(r, "init", Date.now() - D);
  SE.recordFindings(r, { askId: "ask-trim", startedAt: iso(Date.now()), files: [] }, { ...o, now: Date.now() });
  const rows = rowsOf(o);
  ok(!rows.some((x) => x.jobId === "old") && rows.some((x) => x.askId === "ask-trim"), "60일 넘은 줄은 다음 기록 때 정리 · 깨진 줄은 무시");
}

console.log("[8] 지난 기록 채우기 — 보관함 메타 · 검증 답 원문(하네스 꼬리 앞만 · 손상은 제외 · 다른 저장소 제외) · 기준 시각 · 한 번");
{
  const r = mkRepo();
  write(r, "src/a.js", "a0"); write(r, "src/b.js", "b0"); write(r, "x.js", "x0"); write(r, "project-map/topology.json", JSON.stringify({ nodes: [{ id: "n1", anchors: [{ path: "src/a.js" }] }, { id: "n2", anchors: [{ path: "src/b.js" }] }], edges: [{ from: "n1", to: "n2", relation: "uses" }] }));
  commitAt(r, "init", T0 - D);
  const head = g(r, ["rev-parse", "HEAD"]).trim();
  write(r, "src/b.js", "b1"); commitAt(r, "fix b", T0 + H);
  const o = { ...ledgerOf("bf"), noBackfill: false, sync: true };
  const maps = [{ base: "2026-11-01-map-codex", file: path.join(TMP, "m1.md") }, { base: "2026-11-01-later", file: path.join(TMP, "m2.md") }];
  const metas = { "2026-11-01-map-codex": { ts: iso(T0), arm: "codex", head, seedFiles: ["src/a.js"], highlights: [{ path: "src/a.js" }, { path: "src/b.js" }, { path: "src/gone.js" }, { path: "x.js" }] }, "2026-11-01-later": { ts: iso(T0 + 10 * D), head, seedFiles: [], highlights: [{ path: "src/a.js" }] } };
  const jobsDir = path.join(TMP, "ask-jobs"); fs.mkdirSync(jobsDir, { recursive: true });
  // 작업 기록의 constraintCtx.repoKey = 그 검증이 시작될 때 동결된 정찰 대상(훅 기록값) — 없으면 옛 기록
  const mkAsk = (id, rk, createdMs, out) => { fs.writeFileSync(path.join(jobsDir, id + ".json"), JSON.stringify({ id, workspace: "W1", createdAt: iso(createdMs), ...(rk === undefined ? {} : { constraintCtx: { provider: "claude", sessionId: "s", turnAnchor: "t", sourceHash: "h", repoKey: rk } }) })); fs.writeFileSync(path.join(jobsDir, id + ".out"), out); };
  const block = (rowsTxt) => "답\n[지적 목록 v2]\n" + rowsTxt + "\n[지적 목록 끝]\n";
  const fRow = (file) => JSON.stringify({ tag: "blocker", title: "t", body: "b", file, line: 1, origin: "x", supported: true });
  mkAsk("ask-aaaa-0000000001", CL.repoKeyOf(r), T0 + 30 * 60000, block(fRow("src/b.js")) + "\n---\n[Claude 처리 안내 — 색 라벨]\n[지적 목록 v2]\n{깨진}\n");
  mkAsk("ask-aaaa-0000000002", CL.repoKeyOf(r), T0 + 40 * 60000, "답\n[지적 목록 v2]\n{깨진 json\n[지적 목록 끝]\n");
  mkAsk("ask-aaaa-0000000003", CL.repoKeyOf(path.join(TMP, "elsewhere")), T0 + 50 * 60000, block(fRow("src/a.js"))); // 같은 작업 폴더 W1 이지만 당시 대상은 다른 저장소
  mkAsk("ask-aaaa-0000000004", undefined, T0 + 55 * 60000, block(fRow("src/a.js"))); // 당시 대상 칸 없는 옛 기록 — 지금 계약으로 풀지 않음
  mkAsk("ask-aaaa-0000000005", null, T0 + 56 * 60000, block(fRow("src/a.js"))); // 훅이 대상을 못 적은 기록(null)
  const now = T0 + 5 * D;
  const res = SE.ensureBackfill(r, { ...o, now, listMaps: () => maps, readMeta: (m) => metas[m.base], askJobsDir: jobsDir, git: undefined });
  const rows = rowsOf(o);
  const d1 = rows.find((x) => x.kind === "delivered" && x.jobId === "map:2026-11-01-map-codex");
  ok(!!d1 && d1.backfill === true && d1.files.length === 2 && !d1.files.some((f) => f.k === "src/gone.js"), "보관함 메타로 표본(그 커밋에 있던 파일만 · backfill 표시)");
  ok(!d1.files.some((f) => f.k === "x.js") && d1.uncertain === 1, "이름만 적힌 짚은 곳은 맨 위 파일이 그 커밋에 있어도 불확실(그때 후보 집합을 다시 못 만듦 — 1회차 blocker 5)");
  ok(d1.files.find((f) => f.k === "src/b.js").known === true, "그 커밋의 지도(git 에 추적된 topology)로 이미 아는 연결을 판정");
  const c1 = rows.find((x) => x.kind === "closed" && x.jobId === d1.jobId);
  ok(!!c1 && c1.fixed.includes("src/b.js") && c1.notFixed.includes("src/a.js"), "커밋된 고침만으로 닫음(b 고침 · a 안 고침)");
  ok(!rows.some((x) => x.jobId === "map:2026-11-01-later"), "기준 시각(지금)보다 뒤의 보관함 자료는 채우지 않음");
  const f = rows.filter((x) => x.kind === "findings");
  ok(f.length === 1 && f[0].askId === "ask-aaaa-0000000001" && f[0].files.map((x) => x.k).join() === "src/b.js" && f[0].items.join() === "src/b.js" && f[0].backfill === true, "검증 답 원문 — 하네스 꼬리 앞만 판독 · 손상 목록 제외 · 당시 대상이 이 저장소로 확인된 검증만(다른 저장소·옛 기록·대상 미기록 제외 — 1회차 blocker 1)");
  ok(res && res.samples >= 1 && SE.ensureBackfill(r, { ...o, now }).skipped === "done", "한 번 하면 다시 하지 않음");
  ok(SE.aggregate(rows, now).backfill === true, "화면 집계에 '지난 기록 포함' 표시 재료");
  // 지금 기록이 이미 센 결과(map 칸)는 채우지 않음
  const o2 = { ...ledgerOf("bf2"), noBackfill: false, sync: true };
  fs.writeFileSync(o2.file, JSON.stringify({ schema: SE.SCHEMA, kind: "delivered", ts: iso(T0), jobId: "scout-live-00000001", map: "2026-11-01-map-codex.md", files: [] }) + "\n");
  SE.ensureBackfill(r, { ...o2, now, listMaps: () => maps, readMeta: (m) => metas[m.base], askJobsDir: path.join(TMP, "none") });
  ok(!rowsOf(o2).some((x) => x.jobId === "map:2026-11-01-map-codex"), "지금 기록이 이미 센 보관함 자료는 다시 채우지 않음");
  // 1회차 blocker 4 — 채우는 도중에 같은 결과가 실제로 전달돼도(시작 때 읽은 목록엔 없음) 쓰기 직전 다시 읽어 빼고, 읽을 때도 한 표본으로 접음
  const o3 = { ...ledgerOf("bf3"), noBackfill: false, sync: true };
  let fired = false;
  const midway = (m) => { if (!fired && m.base === "2026-11-01-map-codex") { fired = true; fs.appendFileSync(o3.file, JSON.stringify({ schema: SE.SCHEMA, kind: "delivered", ts: iso(T0 + 60000), jobId: "scout-live-00000002", map: "2026-11-01-map-codex.md", files: [] }) + "\n"); } return metas[m.base]; };
  SE.ensureBackfill(r, { ...o3, now, listMaps: () => maps, readMeta: midway, askJobsDir: path.join(TMP, "none") });
  ok(fired && !rowsOf(o3).some((x) => x.jobId === "map:2026-11-01-map-codex"), "채우기 도중 실제 전달된 같은 결과는 쓰지 않음(반례: 같은 map 이 표본 2개 이던 것)");
  const S9 = SE.SCHEMA;
  const bfRow = { schema: S9, kind: "delivered", ts: iso(T0), jobId: "map:m1", map: "m1.md", files: [], backfill: true };
  const lvRow = { schema: S9, kind: "delivered", ts: iso(T0 + 1000), jobId: "scout-live-00000003", map: "M1.md", files: [] };
  const s1 = SE.samplesOf([bfRow, lvRow]), s2 = SE.samplesOf([lvRow, bfRow]);
  ok(s1.length === 1 && s2.length === 1 && s1[0].row.jobId === "scout-live-00000003" && s2[0].row.jobId === "scout-live-00000003", "그래도 둘 다 적혔으면 읽을 때 한 표본(지금 기록 우선 · 적힌 순서와 무관)");
}

console.log("[9] 꾸러미 — 이미 아는 상대 파일을 꾸러미를 모은 순간 남김 · 지도 판독이 막히면 남기지 않음");
{
  const SPI = require(path.join(ROOT, "bridge", "scope-package.js"))._internal;
  const r = path.join(TMP, "pkg"); fs.mkdirSync(path.join(r, "project-map"), { recursive: true });
  fs.writeFileSync(path.join(r, "project-map", "topology.json"), JSON.stringify({ nodes: [{ id: "n1", anchors: [{ path: "src/a.js" }] }, { id: "n2", anchors: [{ path: "src/B.js" }] }], edges: [{ from: "n1", to: "n2", relation: "uses" }] }));
  const fakeGit = (args) => (args[0] === "ls-files" ? "src/a.js\0src/B.js\0" : "");
  const out = {};
  SPI.machineListFor(r, fakeGit, { seeds: ["src/a.js"], tokenHits: [], coChange: { sparse: true, candidates: [] }, ledger: null, newFiles: [], untrackedKept: [], knownOut: out });
  ok(Array.isArray(out.partners) && out.partners.includes("src/b.js") && !out.truncated, "씨앗과 지도로 이어진 상대 파일(소문자 열쇠)을 남김");
  fs.writeFileSync(path.join(r, "project-map", "topology.json"), "{깨짐");
  const out2 = {};
  SPI.machineListFor(r, fakeGit, { seeds: ["src/a.js"], tokenHits: [], coChange: { sparse: true, candidates: [] }, ledger: null, newFiles: [], untrackedKept: [], knownOut: out2 });
  ok(out2.partners === undefined, "지도가 있는데 못 읽으면 남기지 않음('확인 불가')");
  fs.rmSync(path.join(r, "project-map"), { recursive: true });
  const out3 = {};
  SPI.machineListFor(r, fakeGit, { seeds: ["src/a.js"], tokenHits: [], coChange: { sparse: true, candidates: [] }, ledger: null, newFiles: [], untrackedKept: [], knownOut: out3 });
  ok(Array.isArray(out3.partners) && out3.partners.length === 0, "지도가 없는 저장소는 빈 목록(관찰 일지만 — '확인 불가' 아님)");
}

console.log("[10] 배선 — 결과 받기·검증 답 처리·배포 목록·화면");
{
  const sa = norm(fs.readFileSync(path.join(ROOT, "bridge", "scout-auto.js"), "utf8"));
  ok(/if \(rd === "ok"\) \{ try \{ require\(path\.join\(__dirname, "scout-effect\.js"\)\)\.recordDelivered\(j\.target, j\); \} catch/.test(sa), "결과 받기 — 처음 받을 때(ok)만 전달 표본 · 실패는 전달을 막지 않음");
  ok(/\.\.\.\(effect \? \{ effect \} : \{\}\)/.test(sa) && /known: res\.knownPartners\.slice\(0, 500\)/.test(sa), "작업 기록에 씨앗·이미 아는 상대 파일");
  const cb = norm(fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8"));
  const i = cb.indexOf("[AUTO-LIVENESS §10 묶음 E] 정찰 효과 통계"), seg = cb.slice(i, i + 1600);
  ok(i > 0 && /contractSnap\.scoutMode === "on"/.test(seg) && /pfE9 && pfE9\.ok && startedE9\) SE9\.recordFindings/.test(seg) && /else SE9\.observeAndClose\(repoE9\)/.test(seg) && /\(cjE9 && typeof cjE9\.id === "string" && cjE9\.id\) \|\| askId/.test(seg), "검증 답 처리 — 3트랙만 · 손상 목록이면 관측만 · 내구 작업 번호");
  ok(cb.indexOf("[AUTO-LIVENESS §10 묶음 E] 정찰 효과 통계") > cb.indexOf("flagLedgerConfirms(answer, ws, verifierSession, exec"), "검증 답 처리 묶음 안(관측 장부 확인 신호 뒤)");
  const inst = fs.readFileSync(path.join(ROOT, "install.js"), "utf8"), hs = fs.readFileSync(path.join(ROOT, "src", "hook-setup.ts"), "utf8"), mc = fs.readFileSync(path.join(ROOT, "bridge", "map-cutover.js"), "utf8");
  ok(/"scout-effect\.js"/.test(inst) && /"scout-effect\.js"/.test(hs) && /"scout-effect\.js"/.test(mc), "배포 목록 세 곳에 새 파일");
  const ext = norm(fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8"));
  const a = ext.indexOf('<div id="scEffect"'), b = ext.indexOf('<div id="scoutSignals">');
  ok(a > 0 && b > a && ext.indexOf('<div id="scoutBox"') < a, "정찰 탭 — '정찰 결과' 게시판 다음 · '3트랙 기여' 위(UI-REDESIGN §6-1)");
  ok(["seN", "seOut", "seLink", "seFind", "seNew"].every((id) => ext.slice(a, b).includes('id="' + id + '"')) && /\$\{t\("정찰 효과 — 최근 30일", "Scout effect — last 30 days"\)\}/.test(ext), "카드 다섯 · 제목");
  ok(!ext.includes("'검증 지적이 동봉 지도를 짚었는지' 대조와") && ext.includes("검증 지적이 정찰이 짚은 곳과 이어졌는지는 위 '정찰 효과' 상자가 세요."), "3트랙 기여 정직 고지를 옮겨 간 사실에 맞게");
}

console.log("[11] 화면 그리기 — 실제 그리기 코드를 실행(보통 · 표본 부족 · 지난 기록 · 2트랙)");
{
  const outExt = norm(fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8"));
  const s = outExt.indexOf("safe(function(){ // [AUTO-LIVENESS §10-4 묶음 E]"), e = outExt.indexOf("safe(function(){ // 3트랙 기여", s);
  const body = outExt.slice(s, e).trim();
  ok(s > 0 && e > s, "그리기 코드를 빌드 산출물에서 찾음");
  const els = {}; const el = (id) => (els[id] = els[id] || { id, textContent: "", style: { display: "" } });
  const run = (d, lang) => {
    for (const k of Object.keys(els)) delete els[k];
    const T = (ko, en) => (lang === "en" ? en : ko);
    new Function("d", "$", "T", "safe", body)(d, el, T, (fn) => fn());
    return els;
  };
  const se = { samples: 23, tooFew: false, avgMs: 160000, pointed: 104, outside: 40, uncertain: 2, e1: { num: 55, den: 98, outNum: 9, outDen: 30, inNum: 46, inDen: 62, unknown: 6, open: 1 }, e2: { num: 8, den: 19, uncertain: 0 }, e3: { num: 8, den: 31, knownUnknown: 3 }, backfill: true };
  let x = run({ contract: { scoutMode: "on" }, scoutEffect: se });
  ok(x.scEffect.style.display === "" && x.seN.textContent === "23번" && x.seNSub.textContent === "평균 2분 40초", "① 23번 · 평균 2분 40초");
  ok(x.seOut.textContent === "38%" && x.seOutSub.textContent === "짚은 파일 104개 중 40개 · 불확실 2", "② 38% · 짚은 파일 104개 중 40개 · 불확실");
  ok(x.seLink.textContent === "56%" && x.seLinkSub.textContent === "98개 중 55개 · 밖 30% · 안 74% · 확인 불가 6 · 판정 대기 1번", "③ 56% · 98개 중 55개 · 밖 30% · 안 74% · 확인 불가 · 판정 대기");
  ok(x.seFind.textContent === "42%" && x.seFindSub.textContent === "지적 19건 중 8건", "④ 42% · 지적 19건 중 8건");
  ok(x.seNew.textContent === "26%" && x.seNewSub.textContent === "31개 중 이어진 것 8개 · 확인 불가 3", "⑤ 26% · 31개 중 이어진 것 8개 · 확인 불가");
  ok(x.seBackfill.textContent === " 지난 기록 포함(커밋 기준).", "지난 기록 포함(커밋 기준)");
  x = run({ contract: { scoutMode: "on" }, scoutEffect: { ...se, samples: 3, tooFew: true, backfill: false } });
  ok(x.seN.textContent === "3번" && x.seOut.textContent === "–" && x.seOutSub.textContent === "표본 부족(3번)" && x.seNewSub.textContent === "표본 부족(3번)" && x.seBackfill.textContent === "", "표본 5번 미만이면 비율 대신 '표본 부족(n번)'");
  x = run({ contract: { scoutMode: "on" }, scoutEffect: { ...se, pointed: 0, outside: 0, uncertain: 0, e1: { num: 0, den: 0, outNum: 0, outDen: 0, inNum: 0, inDen: 0, unknown: 0, open: 2 }, e2: { num: 0, den: 0, uncertain: 0 }, e3: { num: 0, den: 0, knownUnknown: 23 } } });
  ok(x.seOut.textContent === "–" && x.seOutSub.textContent === "짚은 파일 없음" && x.seLinkSub.textContent === "고침 판정이 끝난 표본 없음 · 판정 대기 2번" && x.seFindSub.textContent === "정찰 뒤 구간에 시작한 검증의 파일 지적 없음" && x.seNew.textContent === "–" && x.seNewSub.textContent === "셀 수 있는 파일 없음 · 확인 불가 23", "분모가 0이면 '0개 중 0개' 대신 셀 것이 없는 까닭");
  x = run({ contract: { scoutMode: "on" }, scoutEffect: { ...se, e3: { num: 0, den: 0, knownUnknown: 0 } } });
  ok(x.seNewSub.textContent === "이미 아는 연결 밖을 짚은 파일 없음", "⑤ 셀 것도 확인 불가도 없으면 '이미 아는 연결 밖을 짚은 파일 없음'");
  x = run({ contract: { scoutMode: "off" }, scoutEffect: se });
  ok(x.scEffect.style.display === "none", "2트랙이면 상자 숨김");
  x = run({ contract: { scoutMode: "on" }, scoutEffect: null });
  ok(x.scEffect.style.display === "none", "장부를 못 읽으면 상자 숨김");
  x = run({ contract: { scoutMode: "on" }, scoutEffect: se }, "en");
  ok(x.seN.textContent === "23" && x.seLinkSub.textContent.startsWith("55 of 98 · outside 30% · inside 74%") && x.seBackfill.textContent === " Includes past records (commit-based).", "영문 짝");
}

console.log("[12] 응답 경로 — git 조회 수·시간 예산 · 닫기는 떨어진 실행(잠금) · 장부 판독 실패");
{
  // 1회차 blocker 2 — 짚은 파일 12개여도 전달 기록의 git 조회는 최대 5번(후보 집합 2 · 올려 둔 내용 한 묶음 2 · HEAD 1) · 닫기(git 이력)는 응답 경로에서 안 함
  const r = mkRepo();
  const names = Array.from({ length: 12 }, (_, i) => "src/f" + i + ".js");
  for (const n of names) write(r, n, n);
  commitAt(r, "init", T0 - D);
  const o = { ...ledgerOf("resp"), sync: false, noSpawn: true };
  const c1 = gitCount();
  const row = SE.recordDelivered(r, job("scout-gggg-00000001", names, { seeds: [], known: [] }, T0, T0), { ...o, now: T0, git: c1.fn }).row;
  ok(row.files.length === 12 && row.files.every((f) => typeof f.s === "string" && f.s.startsWith("h:")) && c1.n <= 5, "12개 파일 · git 조회 " + c1.n + "번(≤5 — 반례: 파일당 2번씩 27번 이던 것)");
  const c2 = gitCount();
  const th = (repo, a) => { throw new Error("응답 경로에서 git 을 부르면 안 됨: " + a.join(" ")); };
  const r2 = SE.recordDelivered(r, job("scout-gggg-00000002", names.slice(0, 2), { seeds: [], known: [] }, T0 + H, T0 + H), { ...o, now: T0 + H, git: c2.fn });
  ok(r2.ok && !rowsOf(o).some((x) => x.kind === "closed"), "다음 전달 때 앞 표본은 관측만 하고 닫지 않음(닫기는 떨어진 실행)");
  const ob = SE.observeAndClose(r, { ...o, now: T0 + 2 * H, git: th, gitBuf: th });
  ok(ob.due === 1 && ob.closed === 0 && ob.observed === 2, "검증 답 처리 때 열린 표본 두 개 관측(파일만 · git 없이) · 닫을 표본 1번은 떨어진 실행 몫");
  // 떨어진 실행(close-run)과 같은 함수 — 닫기
  const cd = SE.closeDue(r, { ...o, now: T0 + 2 * H });
  ok(cd.closed === 1 && rowsOf(o).filter((x) => x.kind === "closed").length === 1, "닫기 실행이 구간 끝난 표본을 닫음");
  ok(SE.closeDue(r, { ...o, now: T0 + 2 * H }).closed === 0 && rowsOf(o).filter((x) => x.kind === "closed").length === 1, "다시 돌아도 한 표본 한 번");
  // 잠금 — 다른 닫기가 돌고 있으면 건드리지 않음 · 10분 넘은 잠금은 끊긴 실행으로 보고 치움
  const o2 = { ...ledgerOf("resp-lock"), sync: false, noSpawn: true };
  SE.recordDelivered(r, job("scout-gggg-00000003", ["src/f1.js"], { seeds: [], known: [] }, T0, T0), { ...o2, now: T0 });
  fs.writeFileSync(o2.file + ".closing", "");
  ok(SE.closeDue(r, { ...o2, now: T0 + 4 * D }).busy === true && !rowsOf(o2).some((x) => x.kind === "closed"), "잠금이 살아 있으면 닫지 않음(busy)");
  const old = new Date(Date.now() - SE.CLOSE_LOCK_STALE_MS - 60000); fs.utimesSync(o2.file + ".closing", old, old);
  ok(SE.closeDue(r, { ...o2, now: T0 + 4 * D }).closed === 1 && !fs.existsSync(o2.file + ".closing"), "오래된 잠금은 치우고 닫음 · 끝나면 잠금 파일 지움");
  // 시간 예산 — 합계를 넘기면 부르지 않고 모름(null)
  let calls = 0, firstTimeout = null;
  const slow = (repo, args, asBuf, opts) => { calls++; if (firstTimeout === null) firstTimeout = opts && opts.timeout; const until = Date.now() + 150; while (Date.now() < until) { /* 느린 git 흉내 */ } return "x"; };
  const bg = SE.budgetGit(slow, 200, 2000);
  const outs = [bg("r", ["a"]), bg("r", ["b"]), bg("r", ["c"])];
  ok(calls === 1 && outs[0] === "x" && outs[1] === null && outs[2] === null && firstTimeout <= 200, "예산 200ms · 한 번 150ms → 두 번째부터 부르지 않음 · 한 번의 상한도 남은 예산 이하");
  // 1회차 보완 — 장부 판독 실패(부재 아님)는 null: 화면 숨김 · 기록 쓰지 않음
  const oBad = { file: path.join(TMP, "ledger-is-dir"), stateFile: path.join(TMP, "bad.state.json"), noBackfill: true, sync: true };
  fs.mkdirSync(oBad.file, { recursive: true });
  ok(SE.readRows(r, oBad) === null && SE.view(r, oBad) === null, "장부를 못 읽으면 집계 대신 null(상자 숨김 — 반례: 표본 0번으로 보이던 것)");
  ok(SE.recordDelivered(r, job("scout-gggg-00000004", ["src/f1.js"], { seeds: [], known: [] }, T0, T0), { ...oBad, now: T0 }).reason === "unreadable" && SE.recordFindings(r, { askId: "ask-bad", startedAt: iso(T0), files: [] }, { ...oBad, now: T0 }).reason === "unreadable", "못 읽은 장부엔 쓰지 않음(같은 작업인지 모름)");
  ok(Array.isArray(SE.readRows(r, { file: path.join(TMP, "never-made.jsonl") })) && SE.readRows(r, { file: path.join(TMP, "never-made.jsonl") }).length === 0, "장부가 아직 없으면 빈 장부(부재 ≠ 판독 실패)");
  // 배선 — 떨어진 닫기 실행 명령
  const se = norm(fs.readFileSync(path.join(ROOT, "bridge", "scout-effect.js"), "utf8"));
  ok(/sub === "close-run"\) \{ try \{ closeDue\(repo, \{\}\); \}/.test(se) && /\[__filename, "close-run", repo\]/.test(se), "떨어진 닫기 실행(close-run)과 그 띄우기");
}

console.log("[13] 2회차 지적 — 접은 뒤 구간이 바뀐 닫힘 재판정 · 새 파일 목록 조회 실패 · 판독 실패 때 채움 완료 표시 · 화면 다시 세기");
{
  // blocker f-a2b6a6f6 — 지난 기록 A·B 를 채워 A 를 'B 시작까지'로 닫은 뒤, 같은 B 가 더 늦게 실제 전달되면 A 의 구간이 늘어나 옛 닫힘은 무효 → 새 구간으로 다시 판정
  const r = mkRepo();
  write(r, "src/a.js", "a0"); write(r, "src/b.js", "b0"); commitAt(r, "init", T0 - D);
  const head = g(r, ["rev-parse", "HEAD"]).trim();
  const o = { ...ledgerOf("rebind"), noBackfill: false, sync: true };
  const maps = [{ base: "map-A", file: path.join(TMP, "map-A.md") }, { base: "map-B", file: path.join(TMP, "map-B.md") }];
  const metas = { "map-A": { ts: iso(T0), head, seedFiles: [], highlights: [{ path: "src/a.js" }] }, "map-B": { ts: iso(T0 + D), head, seedFiles: [], highlights: [{ path: "src/b.js" }] } };
  SE.ensureBackfill(r, { ...o, now: T0 + D + 5 * H, listMaps: () => maps, readMeta: (m) => metas[m.base], askJobsDir: path.join(TMP, "none") });
  const cA1 = rowsOf(o).filter((x) => x.kind === "closed" && x.jobId === "map:map-A");
  ok(cA1.length === 1 && cA1[0].t1 === iso(T0 + D) && cA1[0].notFixed.includes("src/a.js"), "(전제) A 는 B 시작(T0+1일)까지 구간으로 닫힘 · 닫힘 줄에 구간이 적힘");
  write(r, "src/a.js", "a1"); commitAt(r, "fix a", T0 + D + 12 * H); // 옛 구간 밖 · 새 구간 안
  const jB = { id: "scout-iiii-00000001", arm: "codex", startedAt: iso(T0 + 2 * D), finishedAt: iso(T0 + 2 * D), result: { items: [{ path: "src/b.js" }], effect: { seeds: [], known: [] }, savedNote: path.join(TMP, "map-B.md") } };
  const v0 = SE.aggregate(rowsOf(o), T0 + 2 * D - 1000);
  ok(v0.e1.num === 0, "(전제) 실제 전달 전에는 A 가 안 고침(옛 구간)");
  SE.recordDelivered(r, jB, { ...o, noBackfill: true, now: T0 + 2 * D });
  const sA = SE.samplesOf(rowsOf(o)).find((s) => s.row.jobId === "map:map-A");
  ok(sA && sA.t1 === T0 + 2 * D, "접기로 B 가 지금 기록(T0+2일)이 되어 A 의 구간 끝도 T0+2일");
  const cA2 = rowsOf(o).filter((x) => x.kind === "closed" && x.jobId === "map:map-A");
  ok(cA2.length === 2 && cA2[1].t1 === iso(T0 + 2 * D) && cA2[1].fixed.includes("src/a.js"), "새 구간으로 다시 판정 — 구간 안 커밋(T0+1.5일)이 고침(반례: 옛 닫힘 그대로 0/1 이던 것)");
  const v1 = SE.aggregate(rowsOf(o), T0 + 2 * D + H);
  ok(v1.e1.num === 1 && v1.samples === 2, "집계도 새 구간의 닫힘을 씀(A 이어짐 1 · 표본은 A·B 둘)");
  // 구간이 바뀌었는데 아직 다시 닫지 않았으면 '판정 대기'로(옛 판정을 쓰지 않음)
  const synth = [
    { schema: SE.SCHEMA, kind: "delivered", ts: iso(T0), jobId: "x1", files: [{ p: "a.js", k: "a.js", in: false, known: false, w: "h:1", s: "none" }] },
    { schema: SE.SCHEMA, kind: "closed", ts: iso(T0 + D), jobId: "x1", t0: iso(T0), t1: iso(T0 + D), fixed: ["a.js"], notFixed: [], unknown: [] },
    { schema: SE.SCHEMA, kind: "delivered", ts: iso(T0 + 2 * D), jobId: "x2", files: [] },
  ];
  const vs = SE.aggregate(synth, T0 + 2 * D + H);
  ok(vs.e1.open === 2 && vs.e1.num === 0 && vs.e1.den === 0, "구간(T0~T0+2일)과 다른 닫힘(T0~T0+1일)은 쓰지 않고 판정 대기(x1 · 아직 안 닫힌 x2 — 둘)");
  const matched = [synth[0], { ...synth[1], t1: iso(T0 + 2 * D) }, synth[2]];
  const vm2 = SE.aggregate(matched, T0 + 2 * D + H);
  ok(vm2.e1.open === 1 && vm2.e1.num === 1, "(대조) 구간이 맞는 닫힘은 그대로 씀");
  const legacy = [synth[0], { ...synth[1], t0: undefined, t1: undefined }];
  ok(SE.aggregate(JSON.parse(JSON.stringify(legacy)), T0 + 5 * D).e1.num === 1, "구간 칸 없는 옛 닫힘 줄은 그대로 인정");
  // blocker f-b74bf139 — 커밋 전 새 파일 목록 조회만 실패해도 후보 집합을 쓰지 않음
  const half = (repo, args) => (args.includes("--others") ? null : "settings.js\0");
  ok(SE.candidateIndex("r", half) === null, "새 파일 목록 조회 실패 → 후보 집합 없음");
  ok(SE.resolvePath("settings.js", "r", SE.candidateIndex("r", half)).uncertain === true, "그때 이름만 적힌 settings.js 는 불확실(반례: 추적 settings.js 로 확정 이던 것)");
  const bothOk = (repo, args) => (args.includes("--others") ? "src/settings.js\0" : "settings.js\0");
  ok(SE.resolvePath("settings.js", "r", SE.candidateIndex("r", bothOk)).uncertain === true, "(대조) 두 목록을 다 읽으면 같은 이름 둘 → 불확실");
  const r2 = mkRepo(); write(r2, "settings.js", "x"); commitAt(r2, "init", T0 - D); write(r2, "src/settings.js", "y");
  let calls = 0; const budgetCut = (repo, args, asBuf, opts) => (++calls === 2 ? null : SE.defaultGit(repo, args, asBuf, opts)); // 두 번째(새 파일 목록) 조회가 예산으로 건너뛰어진 경우
  const row2 = SE.recordDelivered(r2, job("scout-iiii-00000002", ["settings.js"], { seeds: [], known: [] }, T0, T0), { ...ledgerOf("half-idx"), now: T0, git: budgetCut }).row;
  ok(row2.files.length === 0 && row2.uncertain === 1, "전달 기록에서도 새 파일 목록을 못 읽으면 이름만 항목은 짚은 곳 밖 · 불확실 1");
  // 보완 f-4f255e6a — 장부를 못 읽어 채우지 못했으면 완료 표시를 남기지 않음
  const oBad = { file: path.join(TMP, "bf-ledger-dir"), stateFile: path.join(TMP, "bf-bad.state.json"), noBackfill: false, sync: true };
  fs.mkdirSync(oBad.file, { recursive: true });
  const b1 = SE.ensureBackfill(r, { ...oBad, now: T0, listMaps: () => [], askJobsDir: path.join(TMP, "none") });
  const st1 = JSON.parse(fs.readFileSync(oBad.stateFile, "utf8"));
  ok(b1.unreadable === true && !st1.backfilledAt, "판독 실패면 상태 파일에 완료 시각 없음");
  ok(SE.ensureBackfill(r, { ...oBad, now: T0 + H, listMaps: () => [], askJobsDir: path.join(TMP, "none") }).skipped !== "done", "다음 기회에 다시 시도(반례: skipped:done 이던 것)");
  fs.rmSync(oBad.file, { recursive: true, force: true });
  const b3 = SE.ensureBackfill(r, { ...oBad, now: T0 + 2 * H, listMaps: () => [], askJobsDir: path.join(TMP, "none") });
  ok(!b3.unreadable && !!JSON.parse(fs.readFileSync(oBad.stateFile, "utf8")).backfilledAt && SE.ensureBackfill(r, { ...oBad, now: T0 + 3 * H }).skipped === "done", "판독이 풀리면 채우고 그때 완료 표시 → 그 뒤는 다시 안 함");
  // 화면 — 장부가 바뀔 때만 다시 셈(느린 로딩 규칙 ① · 패널이 보일 때의 화면 계산 안)
  const ext = norm(fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8"));
  const i = ext.indexOf("function readScoutEffect("), seg = ext.slice(i, i + 1400);
  ok(i > 0 && /SE\.ledgerFileFor\(t\)/.test(seg) && /st\.size \+ ":" \+ st\.mtimeMs/.test(seg) && /scoutEffectCache\.sig === sig/.test(seg) && /SCOUT_EFFECT_REFRESH_MS/.test(seg) && !/SE\.(observe|closeDue|recordDelivered|recordFindings|ensureBackfill|backfill)\(/.test(seg), "화면은 장부 크기·수정 시각이 그대로면 지난 집계를 다시 씀 · 10분마다만 다시 셈 · 화면에서 기록·닫기·채우기를 부르지 않음");
  ok(/if \(val === null\) \{ scoutEffectCache = null; return null; \}/.test(seg) && seg.indexOf("if (val === null)") < seg.indexOf("scoutEffectCache = { key: normWs(t), sig, at: now, val }"), "내용 판독 실패(null)는 기억하지 않고 다음 화면 계산에서 다시 읽음(3회차 보완 — 반례: 10분 동안 상자가 숨겨지던 것)");
  const cs = ext.indexOf("function computeState("), up = ext.indexOf("function runStateUpkeep("), upEnd = ext.indexOf("function computeState(");
  ok(cs > 0 && ext.indexOf("readScoutEffect(ws)", cs) > cs && ext.slice(up, upEnd).indexOf("readScoutEffect(") < 0, "집계는 화면 계산(패널이 보일 때만) 안에서만 · 정기 처리(패널 무관)에는 없음");
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
