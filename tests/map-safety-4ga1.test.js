/*
 * 2단계 묶음 4-가-1 안전 판정 시험 — 자동 복구·회수가 잘못 지우거나 영구 만료하지 않게:
 *  ① 근거 파일 '못 읽음'은 '바뀜'이 아니다(조회 불가) ② git 이 답을 못 하면 '없음'으로 읽지 않는다(조회 불가 — git 이 답한 부재는 지금 그대로)
 *  ③ 복구 결과 행의 성질 칸(일시 · 실제 충돌) ④ 프로그램이 부르는 복구는 정본 두 파일의 임시 꼴만 정리 ⑤ 소비자는 조회 불가를 재시도로.
 * 설계: docs/AUTO-NEED-STATE-2026-11-21.md §5 묶음 4 의 4-가-1.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "safety4ga1_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
Error.stackTraceLimit = 60; // 바꿔 끼운 git 이 호출 사슬(정본 잠금 안 등)을 끝까지 보게
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const PM = MR.PM;
const ROOT = path.join(__dirname, "..");

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
const REAL_SPAWN = (repo, args, opts) => spawnSync("git", ["-c", "safe.directory=*", "-C", repo, ...args], { timeout: 3000, windowsHide: true, ...(opts || {}) });
// git 띄우기 바꿔 끼우기: match(args) 가 참인 명령만 res 로 답하고 나머지는 실제 git
const stubGit = (match, res) => MP.__setGitSpawnForTest((repo, args, opts) => (match(args) ? res : REAL_SPAWN(repo, args, opts)));
const NO_ANSWER = { error: Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" }), status: null, signal: "SIGTERM" };
const any = () => true;

function mkRepo(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "safety4ga1_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  return ws;
}
function setScoutOn(ws) { fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true }); fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" })); }
function initTopo(ws) { const r = MR.initTopologyForBootstrap(ws); if (r.st !== "created") throw new Error("init 실패: " + r.st); return MR.readTopoExFor(ws).topo; }
function mkLivePatch(ws, op, fields) {
  const topo = MR.readTopoExFor(ws).topo;
  const idx = MP.decisionIndexFor(ws, topo.mapId);
  const pol = MP.policyStateFor(ws, topo.mapId);
  const { ah } = MP.authorityOf(PM.mapHashOf(topo), idx);
  const base = {
    schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId,
    basis: MP.patchBasisFor(ws, topo), baseMapHash: PM.mapHashOf(topo),
    baseAuthorityHash: ah, baseDecisionContextHash: PM.decisionContextHashOf(ah, pol.pfh),
    baseDirtyFp: "", operation: op, payload: {}, readSet: {}, rationale: "test", evidence: [{ kind: "code", ref: "src/a.js" }],
    ...fields,
  };
  base.readSet = MP.buildReadSetFor(topo, base, { idx, pol, repoRoot: ws, fileHashOf: (ref) => { try { return sha(fs.readFileSync(path.join(ws, ref), "utf8")); } catch { return null; } } });
  return { patch: base, topo };
}
const readPending = (ws, mapId, pid) => JSON.parse(fs.readFileSync(path.join(MP.dirsFor(ws, mapId).pending, pid + ".json"), "utf8"));
// 근거 파일을 '지금 못 읽게'(그 경로 읽기만 '사용 중' EBUSY 로 실패 — 백신 검사·다른 프로그램이 잡고 있는 경우와 같은 꼴) · 되돌리기
const fsErr = (code, p) => Object.assign(new Error(code + ": test, '" + p + "'"), { code });
const samePath = (a, b) => typeof a === "string" && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const makeUnreadable = (f, code) => { const orig = fs.readFileSync; fs.readFileSync = function (p, ...rest) { if (samePath(p, f)) throw fsErr(code || "EBUSY", p); return orig.call(this, p, ...rest); }; return () => { fs.readFileSync = orig; }; };
const makeDirUnlistable = (d, code) => { const orig = fs.readdirSync; fs.readdirSync = function (p, ...rest) { if (samePath(p, d)) throw fsErr(code || "EACCES", p); return orig.call(this, p, ...rest); }; return () => { fs.readdirSync = orig; }; };

// 적용 전 상태의 하다 만 기록(코덱드라이버 11-24 사건과 같은 모양 — 정본 지도를 바꿔 끼우기 전에 끊김)을 만든다:
// 정상 적용 → 완료 기록을 활성 서랍으로 되돌리고 · 결정·표식을 지우고 · 지도와 MAP.md 를 적용 전으로 되돌림
function mkPreApplyWal(ws, tag) {
  const topo0 = MR.readTopoExFor(ws).topo;
  const T0 = fs.readFileSync(path.join(ws, "project-map", "topology.json"), "utf8");
  const M0 = fs.readFileSync(path.join(ws, "project-map", "MAP.md"), "utf8");
  const { patch } = mkLivePatch(ws, "add_condition", { targetId: topo0.nodes[0].id, payload: { condition: "pre-" + tag } });
  MP.proposePatch(ws, patch); MP.classifyPatch(ws, patch.mapId, patch.patchId);
  const ap = MP.applyPatch(ws, patch.mapId, patch.patchId, { preCutover: true });
  if (!ap.ok) throw new Error("(전제) 적용 실패: " + JSON.stringify(ap));
  const d = MP.dirsFor(ws, patch.mapId);
  const did = ap.decisionId;
  fs.renameSync(path.join(d.walComplete, did + ".json"), path.join(d.wal, did + ".json"));
  fs.unlinkSync(path.join(ws, "project-map", "decisions", did + ".json"));
  try { fs.unlinkSync(path.join(d.markers, did + ".json")); } catch { /* 없음 */ }
  fs.writeFileSync(path.join(ws, "project-map", "topology.json"), T0);
  fs.writeFileSync(path.join(ws, "project-map", "MAP.md"), M0);
  return { patch, did, d };
}

function main() {
  console.log("[1] git 판독 세 갈래 — 답함(ok · no)과 답을 못 받음(uncertain)");
  {
    const ws = mkRepo("git3");
    stubGit((a) => a[0] === "rev-parse" && a[1] === "HEAD", NO_ANSWER);
    ok(MP.gitInfoEx(ws).st === "uncertain", "HEAD 조회가 시간 초과 → 조회 불가");
    stubGit((a) => a[0] === "rev-parse" && a[1] === "HEAD", { status: 128, stdout: "", stderr: "fatal: not a git repository" });
    ok(MP.gitInfoEx(ws).st === "none", "git 이 0 아닌 값으로 답함 → 없음(지금과 같음)");
    stubGit((a) => a[0] === "rev-parse" && a[1] === "HEAD", { error: Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" }), status: null });
    ok(MP.gitInfoEx(ws).st === "uncertain", "띄우기 실패 → 조회 불가");
    MP.__setGitSpawnForTest((repo, a, o) => (a[0] === "rev-parse" && a[1] === "HEAD") ? { status: 0, stdout: "a".repeat(40) + "\n" } : (a[1] === "--abbrev-ref" ? NO_ANSWER : REAL_SPAWN(repo, a, o)));
    ok(MP.gitInfoEx(ws).st === "uncertain", "HEAD 는 답했지만 갈래 조회가 답을 못 받음 → 조회 불가(분리 상태로 잘못 읽지 않음)");
    MP.__setGitSpawnForTest((repo, a, o) => (a[0] === "rev-parse" && a[1] === "HEAD") ? { status: 0, stdout: "a".repeat(40) + "\n" } : (a[0] === "rev-parse" ? { status: 0, stdout: a[1] === "--abbrev-ref" ? "main\n" : a[1] === "--git-common-dir" ? ".git\n" : "sha1\n" } : a[0] === "merge-base" ? NO_ANSWER : REAL_SPAWN(repo, a, o)));
    const gx = MP.gitInfoEx(ws);
    ok(gx.st === "ok" && gx.info.isAncestor("b".repeat(40)) === null, "조상 검사가 답을 못 받음 → null(조상 아님으로 읽지 않음)");
    MP.__setGitSpawnForTest((repo, a, o) => (a[0] === "merge-base" ? { status: 1 } : a[0] === "rev-parse" ? { status: 0, stdout: a[1] === "HEAD" ? "a".repeat(40) : a[1] === "--abbrev-ref" ? "main" : a[1] === "--git-common-dir" ? ".git" : "sha1" } : REAL_SPAWN(repo, a, o)));
    ok(MP.gitInfoEx(ws).info.isAncestor("b".repeat(40)) === false, "git 이 조상 아님을 답함 → false(지금과 같음)");
    stubGit((a) => a[0] === "cat-file", NO_ANSWER);
    ok(MP.gitCommitExistsEx(ws, "c".repeat(40)) === null, "근거 커밋 확인이 답을 못 받음 → null(없음으로 읽지 않음)");
    stubGit((a) => a[0] === "cat-file", { status: 128 });
    ok(MP.gitCommitExistsEx(ws, "c".repeat(40)) === false, "git 이 없다고 답함 → false");
    ok(MP.gitCommitExistsEx(ws, "짧음") === false, "커밋 번호 꼴이 아님 → false(지금과 같음)");
    MP.__setGitSpawnForTest(null);
    ok(MP.gitInfoEx(ws).st === "none", "제자리(실제 git) — git 아닌 폴더=없음");
  }

  console.log("[2] 이름공간·기원 — 조회 불가면 'git 아님'으로 정하지 않음(fail-closed)");
  {
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "safety4ga1_ns_")); // 기억에 없는 새 경로
    stubGit(any, NO_ANSWER);
    let threw = null; try { MP.canonicalIdentityFor(fresh); } catch (e) { threw = e; }
    ok(threw && threw.code === "GIT_UNCERTAIN", "작업 기록 폴더 이름 계산이 조회 불가면 예외(다른 이름공간을 돌려주지 않음)");
    const fresh2 = fs.mkdtempSync(path.join(os.tmpdir(), "safety4ga1_ns2_"));
    fs.mkdirSync(path.join(fresh2, ".git")); // 위쪽에 '.git' 이 있어 기억 없이 git 을 물음
    const bar = MR.pipelineBarrier(fresh2);
    ok(bar.blocked === true && bar.reason === "git-uncertain", "관문은 'git 조회 불가'로 막음(수정 기록 막힘과 구분)");
    ok(MP.localOriginForEx(fresh).st === "uncertain", "기원 판독=조회 불가");
    let threw2 = null; try { MP.localOriginFor(fresh); } catch (e) { threw2 = e; }
    ok(threw2 && threw2.code === "GIT_UNCERTAIN", "기원을 기록해야 하는 자리는 예외(틀린 기원을 남기지 않음)");
    MP.__setGitSpawnForTest(null);
    ok(MP.localOriginForEx(fresh).st === "ok" && MP.localOriginForEx(fresh).origin.kind === "historyless", "제자리 — git 아닌 폴더=이력 없음 기원(지금과 같음)");
  }

  console.log("[3] 제안 기록 — 기원 조회 불가면 기록하지 않고 '조회 불가'로 돌려줌");
  {
    const ws = mkRepo("propose"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const { patch } = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "p" } });
    stubGit(any, NO_ANSWER);
    const pr = MP.proposePatch(ws, patch);
    MP.__setGitSpawnForTest(null);
    ok(pr.ok === false && pr.stage === "uncertain" && pr.reasonCode === "probe-uncertain", "제안 기록=조회 불가(stage uncertain)");
    ok(!fs.existsSync(path.join(MP.dirsFor(ws, patch.mapId).pending, patch.patchId + ".json")), "대기 항목을 쓰지 않음");
    ok(MP.proposePatch(ws, patch).ok === true, "제자리 — 다시 하면 기록됨");
  }

  console.log("[4] 적용 — 근거 못 읽음·git 조회 불가는 만료 아님(선점 되돌림 · probe-uncertain) · 확인된 바뀜은 지금처럼 만료");
  {
    const ws = mkRepo("apply"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const ev = path.join(ws, "src", "a.js");
    // (가) 근거 파일 못 읽음
    const p1 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "u1" } }).patch;
    MP.proposePatch(ws, p1); MP.classifyPatch(ws, p1.mapId, p1.patchId);
    const back = makeUnreadable(ev);
    const a1 = MP.applyPatch(ws, p1.mapId, p1.patchId, { preCutover: true });
    back();
    ok(a1.ok === false && a1.reasonCode === "probe-uncertain", "근거 못 읽음 → probe-uncertain(" + (a1.error || "") + ")");
    ok(readPending(ws, p1.mapId, p1.patchId).lifecycle === "classified", "대기 항목은 만료 아님 — 선점 되돌림(분류됨)");
    const a1b = MP.applyPatch(ws, p1.mapId, p1.patchId, { preCutover: true });
    ok(a1b.ok === true, "근거를 다시 읽을 수 있으면 그대로 적용");
    // (나) git 조회 불가
    const p2 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "u2" } }).patch;
    MP.proposePatch(ws, p2); MP.classifyPatch(ws, p2.mapId, p2.patchId);
    stubGit(any, NO_ANSWER);
    const a2 = MP.applyPatch(ws, p2.mapId, p2.patchId, { preCutover: true });
    MP.__setGitSpawnForTest(null);
    ok(a2.ok === false && a2.reasonCode === "probe-uncertain", "git 조회 불가 → probe-uncertain");
    ok(readPending(ws, p2.mapId, p2.patchId).lifecycle === "classified", "대기 항목은 만료 아님");
    // (다) 근거 파일이 정말 사라짐 → 지금처럼 만료(cas-stale)
    const p3 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "u3" } }).patch;
    MP.proposePatch(ws, p3); MP.classifyPatch(ws, p3.mapId, p3.patchId);
    const keep = fs.readFileSync(ev, "utf8"); fs.unlinkSync(ev);
    const a3 = MP.applyPatch(ws, p3.mapId, p3.patchId, { preCutover: true });
    fs.writeFileSync(ev, keep);
    ok(a3.ok === false && a3.reasonCode === "cas-stale" && readPending(ws, p3.mapId, p3.patchId).lifecycle === "expired", "근거 파일 없음(확인된 바뀜) → 지금처럼 만료 cas-stale");
    // (라) 근거 내용이 바뀜 → 지금처럼 만료
    const p4 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "u4" } }).patch;
    MP.proposePatch(ws, p4); MP.classifyPatch(ws, p4.mapId, p4.patchId);
    fs.writeFileSync(ev, keep + "// 바뀜\n");
    const a4 = MP.applyPatch(ws, p4.mapId, p4.patchId, { preCutover: true });
    fs.writeFileSync(ev, keep);
    ok(a4.ok === false && a4.reasonCode === "cas-stale", "근거 내용 바뀜 → 지금처럼 만료 cas-stale");
    // (마) 근거 자리가 폴더로 바뀜 — 파일 시스템이 꼴로 답함(EISDIR) → 지금처럼 만료(조회 불가로 붙잡지 않음)
    const p5 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "u5" } }).patch;
    MP.proposePatch(ws, p5); MP.classifyPatch(ws, p5.mapId, p5.patchId);
    fs.unlinkSync(ev); fs.mkdirSync(ev);
    const a5 = MP.applyPatch(ws, p5.mapId, p5.patchId, { preCutover: true });
    fs.rmdirSync(ev); fs.writeFileSync(ev, keep);
    ok(a5.ok === false && a5.reasonCode === "cas-stale", "근거 자리가 폴더가 됨(꼴로 답함) → 지금처럼 만료 cas-stale");
    // (바) 권한 거부(EACCES)도 지금 못 읽음 → 조회 불가
    const p6 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "u6" } }).patch;
    MP.proposePatch(ws, p6); MP.classifyPatch(ws, p6.mapId, p6.patchId);
    const back6 = makeUnreadable(ev, "EACCES");
    const a6 = MP.applyPatch(ws, p6.mapId, p6.patchId, { preCutover: true });
    back6();
    ok(a6.ok === false && a6.reasonCode === "probe-uncertain" && readPending(ws, p6.mapId, p6.patchId).lifecycle === "classified", "권한 거부 → probe-uncertain · 만료 아님");
  }

  console.log("[4-2] 폴더 목록 근거(새 칸의 고정 자리 폴더) — 목록 못 읽음=조회 불가 · 폴더가 파일로 바뀜=지금처럼 만료");
  {
    const ws = mkRepo("dirinv"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    fs.mkdirSync(path.join(ws, "lib"), { recursive: true });
    fs.writeFileSync(path.join(ws, "lib", "n.js"), "// n\n");
    const MRot = require("../bridge/map-rotation.js");
    const mkAdd = (tag) => {
      const topo = MR.readTopoExFor(ws).topo;
      const node = { id: crypto.randomUUID(), label: "n-" + tag, entityType: "file", roles: [], state: { lifecycle: "active", implementation: "runtime", confidence: "candidate" }, anchors: [{ kind: "code", path: "lib/n.js" }] };
      const b = MRot.buildHarnessPatch(ws, topo, { operation: "add_node", payload: { node }, rationale: "test add " + tag, detectedBy: "git-name-status", evidence: [{ kind: "code", ref: "lib/n.js" }] });
      if (!b.ok) throw new Error("(전제) 만들기 실패: " + b.error);
      const pr = MP.proposePatch(ws, b.patch); if (!pr.ok) throw new Error("(전제) 제안 실패: " + JSON.stringify(pr));
      MP.classifyPatch(ws, b.patch.mapId, b.patch.patchId);
      return b.patch;
    };
    const q1 = mkAdd("d1");
    ok(Array.isArray((q1.readSet || {}).negative) && q1.readSet.negative.some((x) => x.kind === "dir-inventory" && x.key === "dir:lib"), "(전제) 근거 묶음에 폴더 목록 칸(dir:lib)");
    const backD = makeDirUnlistable(path.join(ws, "lib"));
    const d1 = MP.applyPatch(ws, q1.mapId, q1.patchId, { preCutover: true });
    backD();
    ok(d1.ok === false && d1.reasonCode === "probe-uncertain" && readPending(ws, q1.mapId, q1.patchId).lifecycle === "classified", "폴더 목록 못 읽음 → probe-uncertain · 만료 아님(" + (d1.error || "") + ")");
    const q2 = mkAdd("d2");
    const keepN = fs.readFileSync(path.join(ws, "lib", "n.js"), "utf8");
    fs.rmSync(path.join(ws, "lib"), { recursive: true }); fs.writeFileSync(path.join(ws, "lib"), "file");
    const d2 = MP.applyPatch(ws, q2.mapId, q2.patchId, { preCutover: true });
    fs.unlinkSync(path.join(ws, "lib")); fs.mkdirSync(path.join(ws, "lib")); fs.writeFileSync(path.join(ws, "lib", "n.js"), keepN);
    ok(d2.ok === false && d2.reasonCode === "cas-stale", "폴더가 파일로 바뀜(꼴로 답함 ENOTDIR) → 지금처럼 만료 cas-stale");
    const d1b = MP.applyPatch(ws, q1.mapId, q1.patchId, { preCutover: true });
    ok(d1b.ok === true, "목록을 다시 읽을 수 있으면 그대로 적용(" + (d1b.error || "") + ")");
  }

  console.log("[5] 복구 결과 성질 칸 — 적용 전 상태의 하다 만 기록(코덱드라이버 11-24 모양)");
  {
    const ws = mkRepo("recover"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const ev = path.join(ws, "src", "a.js");
    const { patch, did, d } = mkPreApplyWal(ws, "r1");
    ok(MR.pipelineBarrier(ws).blocked === true, "(전제) 관문 막힘 — 활성 수정 기록");
    // (가) 근거 못 읽음 → 일시(취소 권고로 가지 않음)
    const back = makeUnreadable(ev);
    let r = MP.recoverWal(ws, patch.mapId);
    back();
    ok(r.length === 1 && r[0].verdict === "conflict" && r[0].kind === "transient" && fs.existsSync(path.join(d.wal, did + ".json")), "근거 못 읽음 → conflict · kind transient(" + r[0].reason + ") · 기록 그대로");
    // (나) git 조회 불가 → 일시
    stubGit(any, NO_ANSWER);
    r = MP.recoverWal(ws, patch.mapId);
    MP.__setGitSpawnForTest(null);
    ok(r[0].verdict === "conflict" && r[0].kind === "transient", "git 조회 불가 → kind transient(" + r[0].reason + ")");
    // (다) 근거 내용 바뀜 → 지금처럼 근거 파손(stale-expired)
    const keep = fs.readFileSync(ev, "utf8");
    fs.writeFileSync(ev, keep + "// 바뀜\n");
    r = MP.recoverWal(ws, patch.mapId);
    fs.writeFileSync(ev, keep);
    ok(r[0].verdict === "stale-expired" && !r[0].kind, "근거 내용 바뀜 → 지금처럼 stale-expired");
    // (라) 근거 그대로 → 마저 적용 완결
    r = MP.recoverWal(ws, patch.mapId);
    ok(r[0].verdict === "recovered" && MR.pipelineBarrier(ws).blocked === false, "근거 그대로 → recovered · 관문 풀림");
    // (마) 실제 충돌 → kind conflict
    const s2 = mkPreApplyWal(ws, "r2");
    const decFile = path.join(ws, "project-map", "decisions", s2.did + ".json");
    fs.writeFileSync(decFile, "{}"); // 적용 전인데 결정 파일이 있음(변조)
    r = MP.recoverWal(ws, s2.patch.mapId);
    ok(r[0].verdict === "conflict" && r[0].kind === "conflict", "변조 → kind conflict(" + r[0].reason + ")");
    fs.unlinkSync(decFile);
    ok(MP.recoverWal(ws, s2.patch.mapId)[0].verdict === "recovered", "정리");
  }

  console.log("[6] 임시 파일 정리 범위 — 프로그램 복구는 '복구 중인 수정 기록을 선점한 주인'이 정본 두 파일에 쓴 임시 꼴만 · 사람 명령은 지금처럼 넓게");
  {
    const ws = mkRepo("sweep"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const mapId = MR.readTopoExFor(ws).topo.mapId;
    const pm = path.join(ws, "project-map");
    const owner = 999998, stranger = 999999; // 둘 다 끝난 프로그램 번호
    const old = new Date(Date.now() - 3 * 3600000);
    const mk = (n) => { const f = path.join(pm, n); fs.writeFileSync(f, "x"); fs.utimesSync(f, old, old); return f; };
    // (가) 활성 수정 기록 없음 — 주인을 확인할 기록이 없으니 아무것도 지우지 않음
    const fLone = mk("topology.json." + stranger + ".tmp");
    MP.recoverWal(ws, mapId);
    ok(fs.existsSync(fLone), "활성 기록이 없으면 주인 미확인 — 정본 임시 꼴도 남김");
    // (나) 활성 수정 기록 + 그 기록을 선점한 대기 항목의 주인 번호
    const s6 = mkPreApplyWal(ws, "own");
    const pf6 = path.join(s6.d.pending, s6.patch.patchId + ".json");
    const pr6 = JSON.parse(fs.readFileSync(pf6, "utf8"));
    fs.writeFileSync(pf6, JSON.stringify({ ...pr6, lifecycle: "claimed", claim: { pid: owner, token: "t6", claimedAt: new Date().toISOString(), decisionId: s6.did } }, null, 1));
    const fTopo = mk("topology.json." + owner + ".tmp"), fMd = mk("MAP.md." + owner + ".tmp"), fOther = mk("notes." + owner + ".tmp");
    MP.recoverWal(ws, mapId); // 프로그램이 부르는 꼴(선택 없음)
    ok(!fs.existsSync(fTopo) && !fs.existsSync(fMd), "선점 주인이 정본 두 파일에 쓴 오래된 임시 꼴은 정리");
    ok(fs.existsSync(fLone), "다른 프로그램(주인 아님)의 정본 임시 꼴은 남김");
    ok(fs.existsSync(fOther), "그 밖의 '.<숫자>.tmp' 는 남김");
    MP.recoverWal(ws, mapId, { sweep: "broad" }); // 사람 명령 꼴
    ok(!fs.existsSync(fOther) && !fs.existsSync(fLone), "사람 명령은 지금처럼 넓게 정리");
    const src = fs.readFileSync(path.join(ROOT, "bridge", "map-runtime.js"), "utf8");
    ok(src.includes('MP.recoverWal(repo, mapId, { sweep: "broad" })'), "scope-map recover 명령이 넓은 정리를 씀");
  }

  console.log("[7] 소비자 — 조회 불가를 보류·만료 없이 재시도로(코드를 가려 받는 셋 · 복구 결과 소비 자리)");
  {
    const en = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
    const it = fs.readFileSync(path.join(ROOT, "bridge", "map-intent.js"), "utf8");
    ok(en.includes('["lock", "write-failed", "claim-busy", "probe-uncertain"].includes(rc)) return { retry: true, why };'), "보강 적용 — probe-uncertain=재시도");
    ok(en.includes('if (!pr.ok && pr.stage === "uncertain") return { retry: true, why:'), "보강 적용 — 제안 기록 조회 불가=재시도(보류 아님)");
    ok(en.includes('else if (rb.reason !== "uncertain") settleDeferred('), "확인 대기 재기반 — 조회 불가면 낡음으로 닫지 않음");
    ok(/applied\.reasonCode === "write-failed" \|\| applied\.reasonCode === "probe-uncertain"\)/.test(it), "의도 충돌 선택 — probe-uncertain=재시도");
    ok(it.includes('["wal-active", "claim-busy", "lock", "write-failed", "probe-uncertain"].includes(applied.reasonCode)'), "의도 위임 — probe-uncertain=재시도");
    ok(it.includes('if (row.kind === "transient") return { ok: false, action: "retry", retryable: true,') && it.includes('if (row.kind === "transient") return { ok: false, retryable: true, reason: "WAL 복구 일시 실패: "'), "의도 충돌·위임 복구 — 일시=재시도");
    ok(it.includes('recovered.retryable ? { ok: false, reason: "recover-transient", retryable: true') && it.includes('rr.retryable ? { ok: false, reason: "recover-transient", retryable: true'), "의도 충돌·위임 — 일시 복구 결과는 보류 저장 없이 재시도");
    ok(it.includes('if (ownRow && ownRow.kind === "transient") return { ok: false, reason: "parked-retry-transient", retryable: true,'), "의도 위임 사람 재시도 경로 — 일시=막힘 아님");
    ok(en.includes('return park(null, bar.reason === "git-uncertain" ? "git-uncertain" : bar.reason === "pipeline-wal-uncertain" ? "read-uncertain" : "pipeline-wal");') && en.includes('if (r === "git-uncertain" || r === "read-uncertain") return "map-unavailable";'), "보강 시작 관문 — git 조회 불가·서랍 지금 못 읽음은 수정 기록 막힘과 따로");
    const ex = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
    ok(ex.includes('"git-uncertain": ["git 조회가 잠깐 답하지 않아 이번 실행은 멈췄어요 — 다음 실행에서 다시 해요"'), "화면 사유 문구");
  }

  console.log("[8] 작업 기록 정리 — git 조회 불가면 보존 규칙 어느 쪽으로도 지우지 않음");
  {
    const src = fs.readFileSync(path.join(ROOT, "bridge", "map-pipeline.js"), "utf8");
    const a = src.indexOf("function pipelineGcInLock("), b = src.indexOf("\nfunction ", a + 10);
    const body = src.slice(a, b);
    ok(body.includes("if (gxG.st === \"uncertain\") return { ok: true, removed: 0, nsRecovered, deferred: \"git-uncertain\" };"), "조회 불가면 죽은 잠금 회수 뒤 바로 돌아감(지우기 0 — 실제 실행은 [19])");
  }

  console.log("[9] 호출자 실제 실행 — 의도 위임: 적용 때 조회 불가 → 보류 저장 없이 재시도 · 풀리면 완료");
  {
    const MI = require("../bridge/map-intent.js");
    const ws = mkRepo("deleg"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const node = topo.nodes[0];
    const old = mkLivePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: node.label + "-policy" }, expect: { label: node.label } } }).patch;
    MP.proposePatch(ws, PM.canonicalPatchV2(old)); MP.classifyPatch(ws, topo.mapId, old.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, old.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify({ ...rec, classification: "intent-choice" }, null, 1)); }
    const t1 = MR.readTopoExFor(ws).topo;
    const pol = { policyId: crypto.randomUUID(), mapId: t1.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: "같은 라벨 변경에 apply", chosenMeaning: { version: 1, disposition: "apply", opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: PM.structuralHashOf(t1), inventoryFp: PM.opHashOf(t1.inventory) }, active: true };
    const cardId = crypto.randomUUID();
    const pp = mkLivePatch(ws, "create_intent_policy", { payload: { policy: pol }, evidence: undefined, authorizationRefs: [{ kind: "user-choice", ref: cardId }], rationale: "policy" }).patch;
    delete pp.evidence; pp.readSet = MP.buildReadSetFor(t1, pp, { idx: MP.decisionIndexFor(ws, t1.mapId), pol: MP.policyStateFor(ws, t1.mapId), repoRoot: ws, fileHashOf: () => null });
    const ins = MP.proposePatch(ws, PM.canonicalPatchV2(pp)).ok && MP.classifyPatch(ws, t1.mapId, pp.patchId).ok && MP.applyPatch(ws, t1.mapId, pp.patchId, { preCutover: true, resolutionRef: cardId });
    ok(ins && ins.ok, "(전제) 위임 정책 설치");
    MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true, stopAfterPhase: "attempt-recorded" });
    const st1 = MI.resumeDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true, stopAfterPhase: "classified" });
    const att0 = MI.readDelegationRecord(ws, old.patchId).data.attempts[0];
    ok(st1.ok && st1.stopped && readPending(ws, topo.mapId, att0.replacementPatchId).lifecycle === "classified", "(전제) 대체 제안 분류까지");
    stubGit(any, NO_ANSWER);
    const r = MI.resumeDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true });
    MP.__setGitSpawnForTest(null);
    const att1 = MI.readDelegationRecord(ws, old.patchId).data.attempts;
    ok(r.ok === false && r.retryable === true && r.reason === "probe-uncertain", "적용 때 git 조회 불가 → 재시도(" + r.reason + ")");
    ok(att1.length === 1 && att1[0].phase !== "parked" && readPending(ws, topo.mapId, att0.replacementPatchId).lifecycle === "classified", "위임 기록 보류 아님 · 대체 제안 만료 아님");
    const r2 = MI.resumeDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true });
    ok(r2.ok && MI.readDelegationRecord(ws, old.patchId).data.attempts[0].phase === "done", "풀리면 같은 시도로 완료");
  }

  console.log("[10] 호출자 실제 실행 — 의도 충돌 선택: 적용 때 조회 불가 → 보류 저장 없이 재시도 · 풀리면 완료");
  {
    const MI = require("../bridge/map-intent.js");
    const ws = mkRepo("choice"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const mkPol = (disp) => ({ policyId: crypto.randomUUID(), mapId: topo.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: disp === "apply" ? "같은 이름 변경을 적용" : "같은 이름 변경을 거부", chosenMeaning: { version: 1, disposition: disp, opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: sha("old-basis-" + disp), inventoryFp: sha("old-inv-" + disp) }, active: true });
    const a = mkPol("apply"), dcl = mkPol("decline");
    const pdir = path.join(ws, "project-map", "policies"); fs.mkdirSync(pdir, { recursive: true });
    for (const p of [a, dcl]) fs.writeFileSync(path.join(pdir, p.policyId + ".json"), JSON.stringify(p, null, 1));
    const node = topo.nodes[0];
    const ip = mkLivePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: "충돌 대상" }, expect: { label: node.label } }, provider: "self" }).patch;
    MP.proposePatch(ws, ip); MP.classifyPatch(ws, topo.mapId, ip.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, ip.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); rec.classification = "intent-choice"; fs.writeFileSync(f, JSON.stringify(rec, null, 1)); }
    const cardId = crypto.randomUUID();
    const card = MI.collectPolicyConflictCards(ws, topo.mapId, { cardIdFor: () => cardId }).cards[0];
    const picked = MI.recordPolicyConflictChoice(ws, topo.mapId, { card, decision: "apply", inheritancePolicyId: a.policyId });
    const s2 = MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true, stopAfterPhase: "classified" });
    ok(picked && picked.ok && s2.ok && s2.stopped, "(전제) 선택 기록 · 정책 제안 분류까지");
    stubGit(any, NO_ANSWER);
    const r = MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true });
    MP.__setGitSpawnForTest(null);
    const rec1 = MI.readConflictChoices(ws).records[0];
    ok(r.ok === false && r.retryable === true && r.reason === "probe-uncertain", "적용 때 git 조회 불가 → 재시도(" + r.reason + ")");
    ok(rec1.phase !== "parked" && readPending(ws, topo.mapId, picked.record.supersedePatchId).lifecycle === "classified", "선택 기록 보류 아님 · 정책 제안 만료 아님(" + rec1.phase + ")");
    const r2 = MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true });
    ok(r2.ok && MI.readConflictChoices(ws).records[0].phase === "done", "풀리면 같은 선택으로 완료");
  }

  console.log("[11] 호출자 실제 실행 — 파일 상태 회전·확인 대기 적용: 지금의 잠금 실패와 같은 길(실패로 받음 · 만료 없음 · 다음에 다시)");
  {
    const MRot = require("../bridge/map-rotation.js");
    const ws = mkRepo("rot"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    fs.writeFileSync(path.join(ws, "src", "r.js"), "// r\n");
    const topo = MR.readTopoExFor(ws).topo;
    const node = { id: crypto.randomUUID(), label: "r.js", entityType: "file", roles: [], state: { lifecycle: "active", implementation: "runtime", confidence: "candidate" }, anchors: [{ kind: "code", path: "src/r.js" }] };
    const b = MRot.buildHarnessPatch(ws, topo, { operation: "add_node", payload: { node }, rationale: "rot test", detectedBy: "git-name-status", evidence: [{ kind: "code", ref: "src/r.js" }] });
    const back = makeUnreadable(path.join(ws, "src", "r.js"));
    const r = MRot.applyHarnessPatch(ws, b.patch);
    back();
    ok(b.ok && r.ok === false && r.stage === "apply" && /조회 불가/.test(String(r.error)), "회전 적용 — 근거 지금 못 읽음 → 실패로 받음(" + r.error + ")");
    ok(readPending(ws, b.patch.mapId, b.patch.patchId).lifecycle === "classified", "대기 항목 만료 아님(다음 회전에서 다시)");
    const en = fs.readFileSync(path.join(ROOT, "bridge", "map-enrich.js"), "utf8");
    const i0 = en.indexOf("const ap = MP.applyPatch(repo, topo.mapId, patch.patchId, { preCutover: true, verifierResolution: resolution });");
    const blk = en.slice(i0, en.indexOf("const after = deferredSummary(repo, topo.mapId);", i0));
    // 적용 결과 뒤 정산은 '성공·이미 적용'(1) · 'cas-stale' 안의 둘뿐 — 그 밖 코드(잠금 실패·조회 불가)는 아무 갈래에도 안 걸려 대기로 남는다
    const settles = (blk.match(/settleDeferred\(/g) || []).length;
    const beforeStale = blk.slice(0, blk.indexOf('if (ap.reasonCode === "cas-stale")'));
    ok(i0 > 0 && settles === 3 && (beforeStale.match(/settleDeferred\(/g) || []).length === 1 && !/probe-uncertain/.test(blk), "확인 대기 적용 — 모르는 코드(조회 불가 포함)는 정산하지 않고 대기로 남김(지금의 잠금 실패와 같음)");
  }

  console.log("[12] git 근거 커밋 확인 — 답을 못 받음=만료 아님(다음에 다시) · git 이 없다고 답함=지금처럼 만료");
  {
    const MRot = require("../bridge/map-rotation.js");
    const g = (repo, args) => spawnSync("git", ["-c", "safe.directory=*", "-C", repo, ...args], { encoding: "utf8", windowsHide: true });
    const ws = mkRepo("gitev");
    g(ws, ["init", "-q"]); g(ws, ["config", "user.email", "t@t"]); g(ws, ["config", "user.name", "t"]); g(ws, ["config", "commit.gpgsign", "false"]);
    g(ws, ["add", "-A"]); g(ws, ["commit", "-q", "-m", "init"]);
    const head = g(ws, ["rev-parse", "HEAD"]).stdout.trim();
    setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const n0 = topo.nodes[0];
    const b = MRot.buildHarnessPatch(ws, topo, { operation: "set_state", targetId: n0.id, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: n0.state.lifecycle } }, rationale: "file-gone@test", detectedBy: "git-name-status", evidence: [{ kind: "git", ref: head }] });
    ok(b.ok === true, "(전제) git 근거 패치 만들기(" + (b.error || "") + ")");
    if (b.ok) {
      stubGit((a) => a[0] === "cat-file", NO_ANSWER);
      const r = MRot.applyHarnessPatch(ws, b.patch);
      MP.__setGitSpawnForTest(null);
      ok(r.ok === false && /조회 불가/.test(String(r.error)) && readPending(ws, b.patch.mapId, b.patch.patchId).lifecycle === "classified", "근거 커밋 확인이 답을 못 받음 → 실패로 받되 만료 아님(" + r.error + ")");
      stubGit((a) => a[0] === "cat-file", { status: 128, stdout: "", stderr: "fatal: Not a valid object name" });
      const r2 = MP.applyPatch(ws, b.patch.mapId, b.patch.patchId, { preCutover: true });
      MP.__setGitSpawnForTest(null);
      ok(r2.ok === false && r2.reasonCode === "hard-reject" && readPending(ws, b.patch.mapId, b.patch.patchId).lifecycle === "expired", "git 이 없다고 답함 → 지금처럼 만료(hard-reject)");
    }
  }

  console.log("[13] 커밋이 앞으로 나아간 뒤 조상 검사만 답을 못 받음 — 적용·복구 모두 조회 불가(되돌릴 수 없는 거부 아님) · git 이 조상 아님을 답하면 지금처럼 거부");
  {
    const g = (repo, args) => spawnSync("git", ["-c", "safe.directory=*", "-C", repo, ...args], { encoding: "utf8", windowsHide: true });
    const ws = mkRepo("anc");
    g(ws, ["init", "-q"]); g(ws, ["config", "user.email", "t@t"]); g(ws, ["config", "user.name", "t"]); g(ws, ["config", "commit.gpgsign", "false"]);
    g(ws, ["add", "-A"]); g(ws, ["commit", "-q", "-m", "init"]);
    setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    g(ws, ["add", "-A"]); g(ws, ["commit", "-q", "-m", "map"]);
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "anc" } }).patch;
    ok(p.basis && p.basis.kind === "git", "(전제) git 기준 제안");
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    fs.writeFileSync(path.join(ws, "src", "b.js"), "// b\n"); g(ws, ["add", "src/b.js"]); g(ws, ["commit", "-q", "-m", "forward"]);
    stubGit((a) => a[0] === "merge-base", NO_ANSWER);
    const r = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true });
    MP.__setGitSpawnForTest(null);
    ok(r.ok === false && r.reasonCode === "probe-uncertain" && readPending(ws, p.mapId, p.patchId).lifecycle === "classified", "적용 — 조상 검사 답 못 받음 → probe-uncertain · 만료 아님(" + (r.error || "") + ")");
    stubGit((a) => a[0] === "merge-base", { status: 1, stdout: "", stderr: "" });
    const r2 = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true });
    MP.__setGitSpawnForTest(null);
    ok(r2.ok === false && r2.reasonCode === "hard-reject", "git 이 조상 아님을 답함 → 지금처럼 거부(hard-reject)");
    // 복구: 적용 전 상태의 하다 만 기록 → 커밋 전진 → 조상 검사 답 못 받음 → 일시
    const s = mkPreApplyWal(ws, "anc-r");
    fs.writeFileSync(path.join(ws, "src", "c.js"), "// c\n"); g(ws, ["add", "src/c.js"]); g(ws, ["commit", "-q", "-m", "forward2"]);
    stubGit((a) => a[0] === "merge-base", NO_ANSWER);
    const rr = MP.recoverWal(ws, s.patch.mapId);
    MP.__setGitSpawnForTest(null);
    const row = rr.find((x) => x.decisionId === s.did) || rr[0];
    ok(row && row.verdict === "conflict" && row.kind === "transient" && fs.existsSync(path.join(s.d.wal, s.did + ".json")), "복구 — 조상 검사 답 못 받음 → kind transient · 기록 그대로(" + (row && row.reason) + ")");
    const rr2 = MP.recoverWal(ws, s.patch.mapId);
    ok(rr2.some((x) => x.decisionId === s.did && x.verdict === "not-started"), "git 이 답하면(실제 조상 · 기반 전진) 지금처럼 시작 전 판정(취소 뒤 새로)");
  }

  console.log("[14] 호출자 실제 실행 — 자동 보강 실행: 제안 기록·적용 때 조회 불가 → 보류 없이 같은 실행 안에서 다시 해 적용");
  {
    const ME = require("../bridge/map-enrich.js");
    const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
    const mkEnrich = (tag) => {
      const ws = mkRepo(tag); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
      if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
      ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
      return { ws, nodeId: MR.readTopoExFor(ws).topo.nodes[0].id };
    };
    const adapterOf = (nodeId, onCall) => (ctx) => { if (onCall) onCall(); return { ok: true, result: { schema: "enrich-result-v1", items: [
      { op: "add_evidence", targetId: nodeId, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] },
    ] } }; };
    const base = (ws, over) => ({ ws, slot: "ko", mode: "self", readiness: READY, adapters: {}, trigger: "test", retryPauseMs: 0, ...over });
    // (가) 적용 단계: 근거 대조 판독이 처음 두 번 '사용 중'
    {
      const { ws, nodeId } = mkEnrich("enr-apply");
      const ev = path.join(ws, "src", "a.js");
      let armed = false, hits = 0;
      const orig = fs.readFileSync;
      fs.readFileSync = function (p, ...rest) { if (armed && hits < 2 && samePath(p, ev) && /evidenceSha3/.test(new Error().stack || "")) { hits++; throw fsErr("EBUSY", p); } return orig.call(this, p, ...rest); };
      let r;
      try { r = ME.runEnrich(ws, base(ws, { adapters: { self: adapterOf(nodeId, () => { armed = true; }) } })); } finally { fs.readFileSync = orig; }
      ok(hits === 2 && r.outcome === "applied" && r.applied === 1, "적용 때 근거 판독 '사용 중' 2번 → 같은 실행 안에서 다시 해 적용(" + hits + "번 주입 · " + r.outcome + "/" + (r.reason || "") + ")");
      ok(ME.readEnrichJob(ws).job.phase === "done", "작업 끝남(보류 아님)");
    }
    // (나) 제안 기록 단계: 기원 판독의 git 조회가 한 번 답을 못 받음
    {
      const { ws, nodeId } = mkEnrich("enr-propose");
      let armed = false, hits = 0;
      MP.__setGitSpawnForTest((repo, a, o) => { if (armed && hits < 1 && /localOriginForEx/.test(new Error().stack || "") && /proposePatch/.test(new Error().stack || "")) { hits++; return NO_ANSWER; } return REAL_SPAWN(repo, a, o); });
      let r;
      try { r = ME.runEnrich(ws, base(ws, { adapters: { self: adapterOf(nodeId, () => { armed = true; }) } })); } finally { MP.__setGitSpawnForTest(null); }
      ok(hits === 1 && r.outcome === "applied" && r.applied === 1, "제안 기록 때 git 조회 답 못 받음 1번 → 다시 해 적용(" + hits + "번 주입 · " + r.outcome + "/" + (r.reason || "") + ")");
    }
  }

  // 호출 사슬에 특정 함수가 있을 때만 git 이 답을 못 받게(그 밖은 실제 git) — 한 자리만 골라 주입
  const stubGitWhen = (re, max) => { let hits = 0; MP.__setGitSpawnForTest((repo, a, o) => { if ((max === undefined || hits < max) && re.test(new Error().stack || "")) { hits++; return NO_ANSWER; } return REAL_SPAWN(repo, a, o); }); return () => hits; };

  console.log("[15] 패치 기준 — git 조회 불가면 기준을 만들지 않음('이력 없음' 기준이 저장돼 나중에 영구 거부되지 않게) · 만드는 자리는 실패·재시도로 받음");
  {
    const MRot = require("../bridge/map-rotation.js");
    const ws = mkRepo("basis"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    stubGit(any, NO_ANSWER);
    let threw = null; try { MP.patchBasisFor(ws, topo); } catch (e) { threw = e; }
    ok(threw && threw.code === "GIT_UNCERTAIN", "기준 계산=조회 불가 예외(이력 없음 기준을 돌려주지 않음)");
    const b = MRot.buildHarnessPatch(ws, topo, { operation: "set_state", targetId: topo.nodes[0].id, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: topo.nodes[0].state.lifecycle } }, rationale: "x", detectedBy: "git-name-status", evidence: [{ kind: "code", ref: "src/a.js" }] });
    MP.__setGitSpawnForTest(null);
    ok(b.ok === false && b.uncertain === true, "회전의 패치 만들기 — 실패로 받음(다음 실행에서 다시)");
    const pb = MP.patchBasisFor(ws, topo);
    ok(pb && pb.kind === "historyless", "제자리 — git 이 '없음'으로 답하면 지금처럼 이력 없음 기준");
    // 자동 보강 변환: 기준을 처음 한 번 못 만들면 항목을 버리지 않고 같은 실행 안에서 다시 해 적용
    const ME = require("../bridge/map-enrich.js");
    const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
    const we = mkRepo("basis-enr"); setScoutOn(we); MB.grantConsent(we, "test"); initTopo(we);
    if (MB.ensureQueue(we, PM) !== true) throw new Error("(전제) 큐");
    ME.grantEnrichConsent(we, { ws: we, slot: "ko", selfAuto: true, paidMode: null });
    const nid = MR.readTopoExFor(we).topo.nodes[0].id;
    let armed = false;
    const adapter = () => { armed = true; return { ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] }] } }; };
    let hits = 0;
    MP.__setGitSpawnForTest((repo, a, o) => { if (armed && hits < 1 && /patchBasisFor/.test(new Error().stack || "") && /toPatchV2/.test(new Error().stack || "")) { hits++; return NO_ANSWER; } return REAL_SPAWN(repo, a, o); });
    let r;
    try { r = ME.runEnrich(we, { ws: we, slot: "ko", mode: "self", readiness: READY, adapters: { self: adapter }, trigger: "test", retryPauseMs: 0 }); } finally { MP.__setGitSpawnForTest(null); }
    ok(hits === 1 && r.outcome === "applied" && r.applied === 1, "보강 변환 때 기준 조회 불가 1번 → 항목을 버리지 않고 다시 해 적용(" + hits + "번 주입 · " + r.outcome + "/" + (r.reason || "") + ")");
  }

  console.log("[16] 공개 함수 — 저장소 키 계산이 조회 불가로 멈춰도 예외 대신 정해진 실패 결과(호출자의 재시도 분기로)");
  {
    const ws = mkRepo("nsunc"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "ns" } }).patch;
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    const p2 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "ns2" } }).patch;
    // 기억된 저장소 키를 무효로(위쪽 '.git' 사슬이 바뀜) → 다음 계산에서 git 을 물음 → 그 계산만 답을 못 받게
    const dg = path.join(ws, ".git"); fs.mkdirSync(dg);
    const unc = () => stubGitWhen(/canonicalIdentityFor/);
    const call = (f) => { unc(); try { return { v: f() }; } catch (e) { return { e }; } finally { MP.__setGitSpawnForTest(null); } };
    const a1 = call(() => MP.proposePatch(ws, p2));
    ok(!a1.e && a1.v.ok === false && a1.v.stage === "uncertain", "제안 기록 — 예외 아님 · stage uncertain");
    const a2 = call(() => MP.classifyPatch(ws, p.mapId, p.patchId));
    ok(!a2.e && a2.v.ok === false && a2.v.reasonCode === "probe-uncertain", "분류 — probe-uncertain");
    const a3 = call(() => MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }));
    ok(!a3.e && a3.v.ok === false && a3.v.reasonCode === "probe-uncertain", "적용 — probe-uncertain");
    const a4 = call(() => MP.recoverWal(ws, p.mapId));
    ok(!a4.e && Array.isArray(a4.v) && a4.v[0].decisionId === "-" && a4.v[0].kind === "transient", "복구 — 저장소 전체 일시 행");
    const a5 = call(() => MP.abortWal(ws, p.mapId, crypto.randomUUID()));
    ok(!a5.e && a5.v.ok === false, "취소 — 실패 결과");
    const a6 = call(() => MP.expirePendingPatch(ws, p.mapId, p.patchId, PM.opHashOf(p), "superseded"));
    ok(!a6.e && a6.v.ok === false && a6.v.reason === "lock", "만료 요청 — 잠금 실패와 같은 일시 결과");
    const a7 = call(() => MP.pipelineGc(ws, p.mapId));
    ok(!a7.e && a7.v.ok === false, "정리 — 실패 결과");
    fs.rmdirSync(dg);
    ok(MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }).ok === true, "풀리면 그대로 적용(분류됨 그대로였음)");
  }

  console.log("[17] 의도 복구 — 저장소 전체 일시 행('-')과 수정 기록 판독 불가 행도 자기 행으로 찾아 보류 저장 없이 재시도");
  {
    const MI = require("../bridge/map-intent.js");
    // (가) 수정 기록 파일을 지금 못 읽음 → 행 번호가 결정 번호(파일 이름 아님) · 성질 칸 일시
    const wv = mkRepo("walrow"); setScoutOn(wv); MB.grantConsent(wv, "test"); initTopo(wv);
    const sv = mkPreApplyWal(wv, "row");
    const backW = makeUnreadable(path.join(sv.d.wal, sv.did + ".json"));
    const rv = MP.recoverWal(wv, sv.patch.mapId);
    backW();
    ok(rv.length === 1 && rv[0].decisionId === sv.did && rv[0].kind === "transient", "수정 기록 판독 불가 행=결정 번호 · 일시(" + rv[0].decisionId.slice(0, 8) + ")");
    // (나) 의도 충돌 선택·위임 — 복구가 '-' 일시 행만 돌려줄 때
    const ws = mkRepo("dashrow"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const mkPol = (disp) => ({ policyId: crypto.randomUUID(), mapId: topo.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: disp === "apply" ? "같은 이름 변경을 적용" : "같은 이름 변경을 거부", chosenMeaning: { version: 1, disposition: disp, opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: sha("b-" + disp), inventoryFp: sha("i-" + disp) }, active: true });
    const a = mkPol("apply"), dcl = mkPol("decline");
    const pdir = path.join(ws, "project-map", "policies"); fs.mkdirSync(pdir, { recursive: true });
    for (const q of [a, dcl]) fs.writeFileSync(path.join(pdir, q.policyId + ".json"), JSON.stringify(q, null, 1));
    const node = topo.nodes[0];
    const ip = mkLivePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: "행 대상" }, expect: { label: node.label } }, provider: "self" }).patch;
    MP.proposePatch(ws, ip); MP.classifyPatch(ws, topo.mapId, ip.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, ip.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); rec.classification = "intent-choice"; fs.writeFileSync(f, JSON.stringify(rec, null, 1)); }
    const cardId = crypto.randomUUID();
    const card = MI.collectPolicyConflictCards(ws, topo.mapId, { cardIdFor: () => cardId }).cards[0];
    const picked = MI.recordPolicyConflictChoice(ws, topo.mapId, { card, decision: "apply", inheritancePolicyId: a.policyId });
    MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true, stopAfterPhase: "classified" });
    const spf = path.join(MP.dirsFor(ws, topo.mapId).pending, picked.record.supersedePatchId + ".json");
    const spr = JSON.parse(fs.readFileSync(spf, "utf8"));
    const did = picked.record.patchCanonical.payload.policy.createdFromDecision;
    fs.writeFileSync(spf, JSON.stringify({ ...spr, lifecycle: "claimed", claim: { pid: 999997, token: "t17", claimedAt: new Date().toISOString(), decisionId: did } }, null, 1));
    const walF = path.join(MP.dirsFor(ws, topo.mapId).wal, did + ".json"); fs.writeFileSync(walF, "{}");
    const origRW = MP.recoverWal;
    MP.recoverWal = () => [{ decisionId: "-", verdict: "conflict", kind: "transient", reason: "정본 잠금 실패(시험)" }];
    let rc;
    try { rc = MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true }); } finally { MP.recoverWal = origRW; }
    const recC = MI.readConflictChoices(ws).records[0];
    ok(rc.ok === false && rc.retryable === true && recC.phase !== "parked", "의도 충돌 선택 — '-' 일시 행 → 재시도 · 보류 아님(" + rc.reason + " · " + recC.phase + ")");
    fs.unlinkSync(walF);
  }

  console.log("[18] 확인 대기 — 판정 전 재기반에서 기준 조회 불가 → 낡음으로 닫지 않고 대기로 남김");
  {
    const ME = require("../bridge/map-enrich.js");
    const ws = mkRepo("defer"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    { const t0 = MR.readTopoExFor(ws).topo; const q = mkLivePatch(ws, "add_condition", { targetId: t0.nodes[0].id, payload: { condition: "pre" } }).patch; MP.proposePatch(ws, q); MP.classifyPatch(ws, q.mapId, q.patchId); if (!MP.applyPatch(ws, q.mapId, q.patchId, { preCutover: true }).ok) throw new Error("(전제) 결정 하나"); } // 결정 색인이 있어야 문맥 대조가 돈다
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "df" } }).patch;
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    const pf = path.join(MP.dirsFor(ws, p.mapId).pending, p.patchId + ".json");
    const pr = JSON.parse(fs.readFileSync(pf, "utf8"));
    const old = { ...pr.patch, baseDecisionContextHash: sha("다른 문맥") }; // 문맥 지문이 지금과 다름 → 판정 전 재기반 대상
    fs.writeFileSync(pf, JSON.stringify({ ...pr, classification: "verifier-resolved", patch: old }, null, 1));
    const now = new Date().toISOString();
    fs.mkdirSync(path.dirname(ME.deferredFileFor(ws)), { recursive: true });
    fs.writeFileSync(ME.deferredFileFor(ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [{ mapId: p.mapId, patchId: p.patchId, opHash: PM.opHashOf(old), jobKey: sha("job"), attemptId: 0, itemIndex: 0, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1));
    const hits = stubGitWhen(/patchBasisFor/);
    let rr;
    try { rr = ME.retryDeferredResolutions(ws, { ws }, { MP, PM }, MR.readTopoExFor(ws).topo, "initial", ""); } finally { MP.__setGitSpawnForTest(null); }
    const recD = ME.readDeferred(ws).data.records.find((x) => x.patchId === p.patchId);
    ok(hits() >= 1 && recD && recD.phase === "waiting", "판정 전 재기반 조회 불가 → 대기 그대로(" + (recD && recD.phase) + " · 주입 " + hits() + ")");
  }

  console.log("[19] 작업 기록 정리 — git 조회 불가면 아무것도 지우지 않음(완료 영수증 개수 상한 포함) · 답하면 지금처럼");
  {
    const ws = mkRepo("gc"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const mapId = MR.readTopoExFor(ws).topo.mapId;
    const d = MP.ensureDirs(ws, mapId);
    for (let i = 0; i < 21; i++) fs.writeFileSync(path.join(d.walComplete, crypto.randomUUID() + ".json"), JSON.stringify({ decision: { audit: { ts: new Date(Date.now() - (30 - i) * 60000).toISOString() } } }));
    const keep0 = process.env.CODEX_BRIDGE_MAP_GC_KEEP; process.env.CODEX_BRIDGE_MAP_GC_KEEP = "20";
    try {
      const cnt = () => fs.readdirSync(d.walComplete).filter((f) => f.endsWith(".json")).length;
      stubGitWhen(/pipelineGcInLock/);
      const g1 = MP.pipelineGc(ws, mapId);
      MP.__setGitSpawnForTest(null);
      ok(g1.ok === true && g1.deferred === "git-uncertain" && cnt() === 21, "조회 불가 → 지운 것 0(완료 영수증 21 그대로 · " + JSON.stringify(g1) + ")");
      const g2 = MP.pipelineGc(ws, mapId);
      ok(g2.ok === true && cnt() === 20, "답하면 지금처럼 개수 상한 정리(20)");
    } finally { if (keep0 === undefined) delete process.env.CODEX_BRIDGE_MAP_GC_KEEP; else process.env.CODEX_BRIDGE_MAP_GC_KEEP = keep0; }
  }

  console.log("[20] 파일 있음/없음 근거(scan) — 적용 때 지금 못 읽음 → 만료 아님(다음에 다시) · 답하면 지금처럼");
  {
    const MRot = require("../bridge/map-rotation.js");
    const ws = mkRepo("scan"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    fs.writeFileSync(path.join(ws, "src", "s.js"), "// s\n");
    const t0 = MR.readTopoExFor(ws).topo;
    const node = { id: crypto.randomUUID(), label: "s.js", entityType: "file", roles: [], state: { lifecycle: "active", implementation: "runtime", confidence: "candidate" }, anchors: [{ kind: "code", path: "src/s.js" }] };
    const bAdd = MRot.buildHarnessPatch(ws, t0, { operation: "add_node", payload: { node }, rationale: "scan add", detectedBy: "git-name-status", evidence: [{ kind: "code", ref: "src/s.js" }] });
    const ra = bAdd.ok ? MRot.applyHarnessPatch(ws, bAdd.patch) : { ok: false, error: bAdd.error };
    ok(ra.ok === true, "(전제) file 칸 추가(" + (ra.error || "") + ")");
    fs.rmSync(path.join(ws, "src", "s.js"));
    const t1 = MR.readTopoExFor(ws).topo;
    const bDown = MRot.buildHarnessPatch(ws, t1, { operation: "set_state", targetId: node.id, payload: { to: { lifecycle: "deprecated" }, expect: { lifecycle: "active" } }, rationale: "file-gone@scan", detectedBy: "file-scan", provider: MRot.SCAN_PROVIDER, evidence: [{ kind: "scan", ref: "src/s.js", note: "t" }] });
    ok(bDown.ok === true, "(전제) scan 근거 내림 패치(" + (bDown.error || "") + ")");
    if (bDown.ok) {
      const tgt = path.join(ws, "src", "s.js");
      const origL = fs.lstatSync;
      fs.lstatSync = function (p, ...rest) { if (samePath(p, tgt)) throw fsErr("EBUSY", p); return origL.call(this, p, ...rest); };
      let r1;
      try { r1 = MRot.applyHarnessPatch(ws, bDown.patch); } finally { fs.lstatSync = origL; }
      ok(r1.ok === false && /조회 불가/.test(String(r1.error)) && readPending(ws, bDown.patch.mapId, bDown.patch.patchId).lifecycle === "classified", "scan 근거 지금 못 읽음 → 실패로 받되 만료 아님(" + r1.error + ")");
      const r2 = MP.applyPatch(ws, bDown.patch.mapId, bDown.patch.patchId, { preCutover: true });
      ok(r2.ok === true, "답하면(파일 없음) 그대로 적용(" + (r2.error || "") + ")");
    }
  }

  console.log("[21] 의도 쪽 패치 만들기 — 기준 조회 불가면 기록 없이 재시도 결과(예외·보류 아님) · 풀리면 그대로");
  {
    const MI = require("../bridge/map-intent.js");
    // (가) 위임 시도 만들기
    const ws = mkRepo("intent-build"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const node = topo.nodes[0];
    const old = mkLivePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: node.label + "-p" }, expect: { label: node.label } } }).patch;
    MP.proposePatch(ws, PM.canonicalPatchV2(old)); MP.classifyPatch(ws, topo.mapId, old.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, old.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify({ ...rec, classification: "intent-choice" }, null, 1)); }
    const t1 = MR.readTopoExFor(ws).topo;
    const pol = { policyId: crypto.randomUUID(), mapId: t1.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: "같은 라벨 변경에 apply", chosenMeaning: { version: 1, disposition: "apply", opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: PM.structuralHashOf(t1), inventoryFp: PM.opHashOf(t1.inventory) }, active: true };
    const cid = crypto.randomUUID();
    const pp = mkLivePatch(ws, "create_intent_policy", { payload: { policy: pol }, authorizationRefs: [{ kind: "user-choice", ref: cid }], rationale: "policy" }).patch;
    delete pp.evidence; pp.readSet = MP.buildReadSetFor(t1, pp, { idx: MP.decisionIndexFor(ws, t1.mapId), pol: MP.policyStateFor(ws, t1.mapId), repoRoot: ws, fileHashOf: () => null });
    const ins = MP.proposePatch(ws, PM.canonicalPatchV2(pp)).ok && MP.classifyPatch(ws, t1.mapId, pp.patchId).ok && MP.applyPatch(ws, t1.mapId, pp.patchId, { preCutover: true, resolutionRef: cid });
    ok(ins && ins.ok, "(전제) 위임 정책 설치");
    const hits = stubGitWhen(/buildDelegationPatch/);
    let sw = null, swErr = null;
    try { sw = MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true }); } catch (e) { swErr = e; } finally { MP.__setGitSpawnForTest(null); }
    const lr0 = MI.readDelegationRecord(ws, old.patchId);
    ok(!swErr && hits() >= 1 && sw && sw.applied === 0 && sw.errors === 0 && sw.results.some((x) => x.action === "apply" && x.retryable === true && x.reason === "git-uncertain") && !(lr0.st === "ok" && lr0.data.attempts.some((x) => x.phase === "parked")) && readPending(ws, topo.mapId, old.patchId).lifecycle === "classified", "위임 시도 만들기 — 기준 조회 불가 → 예외 없음 · 보류 없음 · 옛 제안 그대로(" + (swErr ? swErr.message : JSON.stringify(sw && { applied: sw.applied, failed: sw.failed })) + ")");
    const sw2 = MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true });
    ok(sw2.ok && sw2.applied === 1, "풀리면 위임 적용");
    // (나) 정책 충돌 선택 기록(정책 교체 패치 만들기)
    const wc = mkRepo("choice-build"); setScoutOn(wc); MB.grantConsent(wc, "test"); initTopo(wc);
    const tc = MR.readTopoExFor(wc).topo;
    const mkPol = (disp) => ({ policyId: crypto.randomUUID(), mapId: tc.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: disp === "apply" ? "같은 이름 변경을 적용" : "같은 이름 변경을 거부", chosenMeaning: { version: 1, disposition: disp, opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: sha("b2-" + disp), inventoryFp: sha("i2-" + disp) }, active: true });
    const pa = mkPol("apply"), pd = mkPol("decline");
    const pdir = path.join(wc, "project-map", "policies"); fs.mkdirSync(pdir, { recursive: true });
    for (const q of [pa, pd]) fs.writeFileSync(path.join(pdir, q.policyId + ".json"), JSON.stringify(q, null, 1));
    const ip = mkLivePatch(wc, "rewrite_label", { targetId: tc.nodes[0].id, payload: { to: { label: "선택 대상" }, expect: { label: tc.nodes[0].label } }, provider: "self" }).patch;
    MP.proposePatch(wc, ip); MP.classifyPatch(wc, tc.mapId, ip.patchId);
    { const f = path.join(MP.dirsFor(wc, tc.mapId).pending, ip.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); rec.classification = "intent-choice"; fs.writeFileSync(f, JSON.stringify(rec, null, 1)); }
    const cardId = crypto.randomUUID();
    const card = MI.collectPolicyConflictCards(wc, tc.mapId, { cardIdFor: () => cardId }).cards[0];
    const h2 = stubGitWhen(/buildSupersedePatch/);
    let rcd = null, rcdErr = null;
    try { rcd = MI.recordPolicyConflictChoice(wc, tc.mapId, { card, decision: "apply", inheritancePolicyId: pa.policyId }); } catch (e) { rcdErr = e; } finally { MP.__setGitSpawnForTest(null); }
    const rch = MI.readConflictChoices(wc);
    ok(!rcdErr && h2() >= 1 && rcd && rcd.ok === false && rcd.retryable === true && (rch.st !== "ok" || rch.records.length === 0), "선택 기록 — 기준 조회 불가 → 기록 없이 재시도 결과(" + (rcdErr ? rcdErr.message : rcd && rcd.reason) + ")");
    const rcd2 = MI.recordPolicyConflictChoice(wc, tc.mapId, { card, decision: "apply", inheritancePolicyId: pa.policyId });
    ok(rcd2 && rcd2.ok === true, "풀리면 선택 기록");
  }

  console.log("[22] 의도 위임 사람 재시도 — 복구 뒤 다시 적용이 조회 불가면 재시도 표지(막힘 아님)");
  {
    const MI = require("../bridge/map-intent.js");
    const ws = mkRepo("deleg-retry"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const node = topo.nodes[0];
    const old = mkLivePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: node.label + "-r" }, expect: { label: node.label } } }).patch;
    MP.proposePatch(ws, PM.canonicalPatchV2(old)); MP.classifyPatch(ws, topo.mapId, old.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, old.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify({ ...rec, classification: "intent-choice" }, null, 1)); }
    const t1 = MR.readTopoExFor(ws).topo;
    const pol = { policyId: crypto.randomUUID(), mapId: t1.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: "같은 라벨 변경에 apply", chosenMeaning: { version: 1, disposition: "apply", opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: PM.structuralHashOf(t1), inventoryFp: PM.opHashOf(t1.inventory) }, active: true };
    const cid = crypto.randomUUID();
    const pp = mkLivePatch(ws, "create_intent_policy", { payload: { policy: pol }, authorizationRefs: [{ kind: "user-choice", ref: cid }], rationale: "policy" }).patch;
    delete pp.evidence; pp.readSet = MP.buildReadSetFor(t1, pp, { idx: MP.decisionIndexFor(ws, t1.mapId), pol: MP.policyStateFor(ws, t1.mapId), repoRoot: ws, fileHashOf: () => null });
    MP.proposePatch(ws, PM.canonicalPatchV2(pp)); MP.classifyPatch(ws, t1.mapId, pp.patchId); MP.applyPatch(ws, t1.mapId, pp.patchId, { preCutover: true, resolutionRef: cid });
    MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true, stopAfterPhase: "attempt-recorded" });
    MI.resumeDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true, stopAfterPhase: "classified" });
    const lf = MI.delegationFileFor(ws, old.patchId);
    const led = JSON.parse(fs.readFileSync(lf, "utf8"));
    const rid = led.attempts[0].replacementPatchId, did = crypto.randomUUID();
    led.attempts[0] = { ...led.attempts[0], phase: "parked", parkedReason: "시험용 보류" };
    fs.writeFileSync(lf, JSON.stringify(led, null, 1));
    const rpf = path.join(MP.dirsFor(ws, topo.mapId).pending, rid + ".json");
    const rpr = JSON.parse(fs.readFileSync(rpf, "utf8"));
    fs.writeFileSync(rpf, JSON.stringify({ ...rpr, lifecycle: "claimed", claim: { pid: 999996, token: "t22", claimedAt: new Date().toISOString(), decisionId: did } }, null, 1));
    // 이 자리의 앞 단계(활성 기록 → 복구 '시작 전' → 취소 → 활성 없음)는 바꿔 끼우고, 다시 적용만 조회 불가로
    const keep = { aw: MP.activePipelineWalFor, rw: MP.recoverWal, ab: MP.abortWal, ap: MP.applyPatch };
    let awN = 0;
    MP.activePipelineWalFor = () => (awN++ === 0 ? { st: "active", items: [{ decisionId: did }] } : { st: "none" });
    MP.recoverWal = () => [{ decisionId: did, verdict: "not-started", reason: "시험" }];
    MP.abortWal = () => ({ ok: true });
    MP.applyPatch = () => ({ ok: false, reasonCode: "probe-uncertain", error: "조회 불가: 시험" });
    let rr = null, rrErr = null;
    try { rr = MI.retryDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true }); } catch (e) { rrErr = e; } finally { Object.assign(MP, { activePipelineWalFor: keep.aw, recoverWal: keep.rw, abortWal: keep.ab, applyPatch: keep.ap }); }
    ok(!rrErr && rr && rr.ok === false && rr.retryable === true && rr.reason === "parked-retry-transient", "다시 적용 조회 불가 → 재시도 표지(" + (rrErr ? rrErr.message : rr && rr.reason) + ")");
    // 취소는 됐는데 그 직후 재확인(활성 수정 기록 열거)만 지금 못 읽음 → 활성으로 보고하지 않고 재시도 표지
    let awM = 0;
    MP.activePipelineWalFor = () => (awM++ === 0 ? { st: "active", items: [{ decisionId: did }] } : { st: "uncertain" });
    MP.recoverWal = () => [{ decisionId: did, verdict: "not-started", reason: "시험" }];
    MP.abortWal = () => ({ ok: true });
    let rr2 = null, rrErr2 = null;
    try { rr2 = MI.retryDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true }); } catch (e) { rrErr2 = e; } finally { Object.assign(MP, { activePipelineWalFor: keep.aw, recoverWal: keep.rw, abortWal: keep.ab, applyPatch: keep.ap }); }
    ok(!rrErr2 && rr2 && rr2.retryable === true && rr2.reason === "parked-retry-transient", "취소 뒤 재확인 지금 못 읽음 → 재시도 표지(활성 수정 기록으로 보고하지 않음 · " + (rrErr2 ? rrErr2.message : rr2 && rr2.reason) + ")");
  }

  // 정본 잠금 안(withCtxLocks)의 저장소 키 계산만 답을 못 받게 — 위쪽에 빈 '.git' 을 두면 기억이 서지 않아 매번 계산한다(git 은 '없음'으로 답해 같은 이름공간)
  const stubInLock = (max) => stubGitWhen(/^(?=[\s\S]*canonicalIdentityFor)(?=[\s\S]*withCtxLocks)/, max);

  console.log("[23] 적용·복구·취소 — 한 번의 실행 동안 저장소 키 고정(선점 전 한 번만 계산 · 선점 뒤·정본 잠금 안에서 다시 묻지 않음) · 선점 뒤 git 이 계속 답을 못 해도 그대로 완료");
  {
    const ws = mkRepo("inlock"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "il" } }).patch;
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    const dg = path.join(ws, ".git"); fs.mkdirSync(dg); // 저장소 키 기억을 끔(매번 계산하게 — git 은 '없음'으로 답해 같은 이름공간)
    let nsCalls = 0; // 저장소 키 계산의 git 조회 — 첫 번째(선점 전 고정)만 답하고 그 뒤는 전부 답을 못 받게
    MP.__setGitSpawnForTest((repo, a, o) => { if (/canonicalIdentityFor/.test(new Error().stack || "") && a[0] === "rev-parse" && a[1] === "HEAD") { nsCalls++; if (nsCalls > 1) return NO_ANSWER; } return REAL_SPAWN(repo, a, o); });
    let r;
    try { r = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }); } finally { MP.__setGitSpawnForTest(null); }
    const pr = readPending(ws, p.mapId, p.patchId);
    ok(r.ok === true && nsCalls === 1 && pr.lifecycle === "resolved", "적용 — 저장소 키 계산 1번(선점 전) · 뒤에서 git 이 답을 못 해도 완료·종결(" + JSON.stringify({ ok: r.ok, rc: r.reasonCode, ns: nsCalls, lc: pr.lifecycle }) + ")");
    const s23 = mkPreApplyWal(ws, "pin");
    nsCalls = 0;
    MP.__setGitSpawnForTest((repo, a, o) => { if (/canonicalIdentityFor/.test(new Error().stack || "") && a[0] === "rev-parse" && a[1] === "HEAD") { nsCalls++; if (nsCalls > 1) return NO_ANSWER; } return REAL_SPAWN(repo, a, o); });
    let rv;
    try { rv = MP.recoverWal(ws, s23.patch.mapId); } finally { MP.__setGitSpawnForTest(null); }
    ok(rv.length === 1 && rv[0].decisionId === "-" && rv[0].kind === "transient" && fs.existsSync(path.join(s23.d.wal, s23.did + ".json")), "복구 — 고정 뒤 잠금 안 재확인이 답을 못 받으면 아무것도 안 하고 일시 행(기록 그대로 · " + rv.map((x) => x.verdict + "/" + (x.kind || "")).join(",") + ")");
    const rv2 = MP.recoverWal(ws, s23.patch.mapId);
    ok(rv2.some((x) => x.decisionId === s23.did && x.verdict === "recovered"), "답하면 마저 적용 완결");
    fs.rmdirSync(dg);
    // 자동 보강: 선점 뒤(적용 함수 안) 저장소 키 계산이 생기면 전부 답을 못 받게 — 고정이 있으면 그런 계산이 없어 그대로 적용
    const ME = require("../bridge/map-enrich.js");
    const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
    const we = mkRepo("inlock-enr"); setScoutOn(we); MB.grantConsent(we, "test"); initTopo(we);
    if (MB.ensureQueue(we, PM) !== true) throw new Error("(전제) 큐");
    ME.grantEnrichConsent(we, { ws: we, slot: "ko", selfAuto: true, paidMode: null });
    const nid = MR.readTopoExFor(we).topo.nodes[0].id;
    let armed = false, h2 = 0;
    const adapter = () => { armed = true; return { ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] }] } }; };
    const dge = path.join(we, ".git"); fs.mkdirSync(dge); // 저장소 키 기억이 서지 않게(매번 계산 — git 은 '없음'으로 답해 같은 이름공간)
    MP.__setGitSpawnForTest((repo, a, o) => { const st = new Error().stack || ""; if (armed && /applyPatchPinned/.test(st) && /canonicalIdentityFor/.test(st)) { h2++; return NO_ANSWER; } return REAL_SPAWN(repo, a, o); });
    let re;
    try { re = ME.runEnrich(we, { ws: we, slot: "ko", mode: "self", readiness: READY, adapters: { self: adapter }, trigger: "test", retryPauseMs: 0 }); } finally { MP.__setGitSpawnForTest(null); fs.rmdirSync(dge); }
    ok(h2 === 0 && re.outcome === "applied" && re.applied === 1, "자동 보강 — 적용 함수 안 저장소 키 재계산 0번 · 그대로 적용(" + h2 + "번 · " + re.outcome + "/" + (re.reason || "") + ")");
  }

  console.log("[24] 복구 — 수정 기록 서랍을 지금 못 읽음 → 예외 대신 저장소 전체 일시 행('-')");
  {
    const ws = mkRepo("waldir"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const s24 = mkPreApplyWal(ws, "dir");
    const back = makeDirUnlistable(s24.d.wal, "EBUSY");
    let rows, err = null;
    try { rows = MP.recoverWal(ws, s24.patch.mapId); } catch (e) { err = e; } finally { back(); }
    ok(!err && Array.isArray(rows) && rows.length === 1 && rows[0].decisionId === "-" && rows[0].kind === "transient", "서랍 판독 불가 → '-' 일시 행(" + (err ? err.message : rows[0].reason) + ")");
    ok(fs.existsSync(path.join(s24.d.wal, s24.did + ".json")) && MP.recoverWal(ws, s24.patch.mapId)[0].verdict === "recovered", "기록 그대로 · 풀리면 마저 적용");
  }

  console.log("[25] 확인 대기 — 판정 전 재기반에서 근거를 지금 못 읽음 → '없음' 지문으로 새 제안을 만들지 않음(옛 제안 만료 없음 · 대기 그대로)");
  {
    const ME = require("../bridge/map-enrich.js");
    const ws = mkRepo("defer-ev"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    { const t0 = MR.readTopoExFor(ws).topo; const q = mkLivePatch(ws, "add_condition", { targetId: t0.nodes[0].id, payload: { condition: "pre" } }).patch; MP.proposePatch(ws, q); MP.classifyPatch(ws, q.mapId, q.patchId); if (!MP.applyPatch(ws, q.mapId, q.patchId, { preCutover: true }).ok) throw new Error("(전제) 결정 하나"); }
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "dfe" } }).patch;
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    const pf = path.join(MP.dirsFor(ws, p.mapId).pending, p.patchId + ".json");
    const pr = JSON.parse(fs.readFileSync(pf, "utf8"));
    const old = { ...pr.patch, baseDecisionContextHash: sha("다른 문맥 2") };
    fs.writeFileSync(pf, JSON.stringify({ ...pr, classification: "verifier-resolved", patch: old }, null, 1));
    const now = new Date().toISOString();
    fs.mkdirSync(path.dirname(ME.deferredFileFor(ws)), { recursive: true });
    fs.writeFileSync(ME.deferredFileFor(ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [{ mapId: p.mapId, patchId: p.patchId, opHash: PM.opHashOf(old), jobKey: sha("job2"), attemptId: 0, itemIndex: 0, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1));
    const back = makeUnreadable(path.join(ws, "src", "a.js"));
    try { ME.retryDeferredResolutions(ws, { ws }, { MP, PM }, MR.readTopoExFor(ws).topo, "initial", ""); } finally { back(); }
    const recs = ME.readDeferred(ws).data.records;
    ok(recs.length === 1 && recs[0].patchId === p.patchId && recs[0].phase === "waiting" && readPending(ws, p.mapId, p.patchId).lifecycle === "classified", "근거 지금 못 읽음 → 옛 제안 그대로 · 대기 그대로(" + recs.map((x) => x.patchId.slice(0, 8) + "/" + x.phase).join(",") + ")");
  }

  console.log("[26] 정책 충돌 선택 — 낡은 정책 제안 정리의 만료 요청이 일시 실패(잠금·조회 불가) → 보류 저장 없이 재시도");
  {
    const MI = require("../bridge/map-intent.js");
    const ws = mkRepo("choice-stale"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const mkPol = (disp, opClass) => ({ policyId: crypto.randomUUID(), mapId: topo.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: opClass || "rewrite_label" }, predicateDescription: disp === "apply" ? "같은 이름 변경을 적용" : "같은 이름 변경을 거부", chosenMeaning: { version: 1, disposition: disp, opClass: opClass || "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: sha("b3-" + disp + (opClass || "")), inventoryFp: sha("i3-" + disp + (opClass || "")) }, active: true });
    const pa = mkPol("apply"), pd = mkPol("decline");
    const pdir = path.join(ws, "project-map", "policies"); fs.mkdirSync(pdir, { recursive: true });
    for (const q of [pa, pd]) fs.writeFileSync(path.join(pdir, q.policyId + ".json"), JSON.stringify(q, null, 1));
    const ip = mkLivePatch(ws, "rewrite_label", { targetId: topo.nodes[0].id, payload: { to: { label: "낡음 대상" }, expect: { label: topo.nodes[0].label } }, provider: "self" }).patch;
    MP.proposePatch(ws, ip); MP.classifyPatch(ws, topo.mapId, ip.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, ip.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); rec.classification = "intent-choice"; fs.writeFileSync(f, JSON.stringify(rec, null, 1)); }
    const cardId = crypto.randomUUID();
    const card = MI.collectPolicyConflictCards(ws, topo.mapId, { cardIdFor: () => cardId }).cards[0];
    MI.recordPolicyConflictChoice(ws, topo.mapId, { card, decision: "apply", inheritancePolicyId: pa.policyId });
    MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true, stopAfterPhase: "classified" });
    const other = mkPol("apply", "add_condition"); fs.writeFileSync(path.join(pdir, other.policyId + ".json"), JSON.stringify(other, null, 1)); // 정책 세대 전진 → 선택이 낡음
    const origEx = MP.expirePendingPatch;
    MP.expirePendingPatch = () => ({ ok: false, reason: "lock", uncertain: true, error: "git 조회 불가(시험)" });
    let r;
    try { r = MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true }); } finally { MP.expirePendingPatch = origEx; }
    const rec = MI.readConflictChoices(ws).records[0];
    ok(r.ok === false && r.retryable === true && rec.phase !== "parked", "만료 요청 일시 실패 → 재시도 · 보류 아님(" + r.reason + " · " + rec.phase + ")");
    const r2 = MI.resumePolicyConflictChoice(ws, topo.mapId, cardId, { preCutover: true });
    ok(r2.ok === false && MI.readConflictChoices(ws).records[0].phase === "stale", "풀리면 지금처럼 낡은 선택으로 종결");
  }

  console.log("[27] 확인 대기 진입·적용 종결 단계 — 저장소 키 조회 불가가 예외로 새지 않음");
  {
    const ME = require("../bridge/map-enrich.js");
    // (가) 확인 대기 처리 진입: 대기 항목 서랍 자리 조회 불가 → 'git-uncertain'(호출자가 시작 단계 멈춤으로)
    const ws = mkRepo("defer-ns"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const now = new Date().toISOString();
    fs.mkdirSync(path.dirname(ME.deferredFileFor(ws)), { recursive: true });
    fs.writeFileSync(ME.deferredFileFor(ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [{ mapId: topo.mapId, patchId: crypto.randomUUID(), opHash: sha("x"), jobKey: sha("job3"), attemptId: 0, itemIndex: 0, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1));
    const dg = path.join(ws, ".git"); fs.mkdirSync(dg);
    stubGitWhen(/canonicalIdentityFor/);
    let rr = null, err = null;
    try { rr = ME.retryDeferredResolutions(ws, { ws }, { MP, PM }, topo, "initial", ""); } catch (e) { err = e; } finally { MP.__setGitSpawnForTest(null); fs.rmdirSync(dg); }
    ok(!err && rr && rr.error === "git-uncertain", "확인 대기 진입 — 예외 없음 · git-uncertain(" + (err ? err.message : rr && rr.error) + ")");
    // (나) 적용 종결 단계: 저장소 키가 고정돼 종결 기록 자리도 같은 값 — 선점 뒤 만료 기록 자리(근거 바뀜)도 git 을 다시 묻지 않음
    const wf = mkRepo("fin-ns"); setScoutOn(wf); MB.grantConsent(wf, "test"); initTopo(wf);
    const tf = MR.readTopoExFor(wf).topo;
    const q2 = mkLivePatch(wf, "add_condition", { targetId: tf.nodes[0].id, payload: { condition: "f2" } }).patch;
    MP.proposePatch(wf, q2); MP.classifyPatch(wf, q2.mapId, q2.patchId);
    const ev27 = path.join(wf, "src", "a.js"); fs.writeFileSync(ev27, "// a 바뀜\n"); // 근거 바뀜 → 만료 기록 자리로
    const dgf = path.join(wf, ".git"); fs.mkdirSync(dgf);
    let n2 = 0;
    MP.__setGitSpawnForTest((repo, a, o) => { if (/canonicalIdentityFor/.test(new Error().stack || "") && a[0] === "rev-parse" && a[1] === "HEAD") { n2++; if (n2 > 1) return NO_ANSWER; } return REAL_SPAWN(repo, a, o); });
    let a2 = null, e2 = null;
    try { a2 = MP.applyPatch(wf, q2.mapId, q2.patchId, { preCutover: true }); } catch (e) { e2 = e; } finally { MP.__setGitSpawnForTest(null); fs.rmdirSync(dgf); }
    const lc27 = readPending(wf, q2.mapId, q2.patchId).lifecycle;
    ok(!e2 && a2 && a2.reasonCode === "cas-stale" && n2 === 1 && lc27 === "expired", "만료 기록 자리 — 저장소 키 계산 1번(선점 전) · 근거 바뀜 만료가 그대로 기록됨(선점 남지 않음 · " + JSON.stringify({ rc: a2 && a2.reasonCode, ns: n2, lc: lc27 }) + ")");
  }

  console.log("[28] 활성 수정 기록 열거 — 서랍을 지금 못 읽음 → 손상(wal-corrupt)이 아니라 일시(적용 probe-uncertain · 관문 '지금 못 읽음' · 자동 보강 시작 단계 멈춤 read-uncertain)");
  {
    const ws = mkRepo("aw-unc"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "aw" } }).patch;
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    const d28 = MP.dirsFor(ws, p.mapId);
    let back = makeDirUnlistable(d28.wal, "EBUSY");
    let r, bar;
    try { r = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }); bar = MR.pipelineBarrier(ws); } finally { back(); }
    ok(r.ok === false && r.reasonCode === "probe-uncertain" && readPending(ws, p.mapId, p.patchId).lifecycle === "classified", "적용 — 서랍 지금 못 읽음 → probe-uncertain · 선점 없음(" + r.reasonCode + ")");
    ok(bar.blocked === true && bar.reason === "pipeline-wal-uncertain", "관문 — '지금 못 읽음'으로 막음(손상과 구분 · " + bar.reason + ")");
    ok(MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }).ok === true, "풀리면 그대로 적용");
    const ME = require("../bridge/map-enrich.js");
    if (MB.ensureQueue(ws, PM) !== true) throw new Error("(전제) 큐");
    ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
    back = makeDirUnlistable(d28.wal, "EBUSY");
    let re;
    try { re = ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: { selfReady: true, economyReady: true, precisionReady: true, autoReady: true }, adapters: {}, trigger: "test", retryPauseMs: 0 }); } finally { back(); }
    ok(re.outcome === "parked" && re.reason === "read-uncertain", "자동 보강 — 시작 단계 멈춤 사유 read-uncertain(수정 기록 막힘 pipeline-wal 과 구분 · " + re.reason + ")");
    const ex = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
    ok(ex.includes('"read-uncertain": ["지도 작업 기록을 잠깐 읽지 못해 이번 실행은 멈췄어요 — 다음 실행에서 다시 해요"'), "화면 사유 문구");
  }

  console.log("[29] 의도 복구 — 복구가 '시작 전' 판정 뒤 취소(abort)가 일시 실패 → 보류 저장 없이 재시도");
  {
    const MI = require("../bridge/map-intent.js");
    const ws = mkRepo("abort-tr"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const node = topo.nodes[0];
    const old = mkLivePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: node.label + "-ab" }, expect: { label: node.label } } }).patch;
    MP.proposePatch(ws, PM.canonicalPatchV2(old)); MP.classifyPatch(ws, topo.mapId, old.patchId);
    { const f = path.join(MP.dirsFor(ws, topo.mapId).pending, old.patchId + ".json"); const rec = JSON.parse(fs.readFileSync(f, "utf8")); fs.writeFileSync(f, JSON.stringify({ ...rec, classification: "intent-choice" }, null, 1)); }
    const t1 = MR.readTopoExFor(ws).topo;
    const pol = { policyId: crypto.randomUUID(), mapId: t1.mapId, scope: "project", predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" }, predicateDescription: "같은 라벨 변경에 apply", chosenMeaning: { version: 1, disposition: "apply", opClass: "rewrite_label" }, createdFromDecision: crypto.randomUUID(), verification: { kind: "historyless", basisFp: PM.structuralHashOf(t1), inventoryFp: PM.opHashOf(t1.inventory) }, active: true };
    const cid = crypto.randomUUID();
    const pp = mkLivePatch(ws, "create_intent_policy", { payload: { policy: pol }, authorizationRefs: [{ kind: "user-choice", ref: cid }], rationale: "policy" }).patch;
    delete pp.evidence; pp.readSet = MP.buildReadSetFor(t1, pp, { idx: MP.decisionIndexFor(ws, t1.mapId), pol: MP.policyStateFor(ws, t1.mapId), repoRoot: ws, fileHashOf: () => null });
    MP.proposePatch(ws, PM.canonicalPatchV2(pp)); MP.classifyPatch(ws, t1.mapId, pp.patchId); MP.applyPatch(ws, t1.mapId, pp.patchId, { preCutover: true, resolutionRef: cid });
    MI.sweepIntentAuto(ws, topo.mapId, { ws, preCutover: true, stopAfterPhase: "attempt-recorded" });
    MI.resumeDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true, stopAfterPhase: "classified" });
    const rid = MI.readDelegationRecord(ws, old.patchId).data.attempts[0].replacementPatchId, did = crypto.randomUUID();
    const rpf = path.join(MP.dirsFor(ws, topo.mapId).pending, rid + ".json");
    const rpr = JSON.parse(fs.readFileSync(rpf, "utf8"));
    fs.writeFileSync(rpf, JSON.stringify({ ...rpr, lifecycle: "claimed", claim: { pid: 999995, token: "t29", claimedAt: new Date().toISOString(), decisionId: did } }, null, 1));
    const walF = path.join(MP.dirsFor(ws, topo.mapId).wal, did + ".json"); fs.writeFileSync(walF, "{}");
    const keep = { rw: MP.recoverWal, ab: MP.abortWal };
    MP.recoverWal = () => [{ decisionId: did, verdict: "not-started", reason: "시험" }];
    MP.abortWal = () => ({ ok: false, transient: true, error: "git 조회 불가(시험)" });
    let r = null, err = null;
    try { r = MI.resumeDelegation(ws, topo.mapId, old.patchId, { ws, preCutover: true }); } catch (e) { err = e; } finally { Object.assign(MP, { recoverWal: keep.rw, abortWal: keep.ab }); fs.unlinkSync(walF); }
    const att = MI.readDelegationRecord(ws, old.patchId).data.attempts;
    ok(!err && r && r.ok === false && r.retryable === true && att[att.length - 1].phase !== "parked", "위임 — 취소 일시 실패 → 재시도 · 보류 아님(" + (err ? err.message : r.reason + " · " + att[att.length - 1].phase) + ")");
    const src = fs.readFileSync(path.join(ROOT, "bridge", "map-pipeline.js"), "utf8");
    ok(src.includes('if (!lk.ok) return { ok: false, transient: true, code: "map-lock", error: "정본 잠금 실패" };') && src.includes('const G_ABORT = guardGitUncertain(abortWal, (m) => ({ ok: false, transient: true, code: "git-uncertain", error: m }));'), "취소 함수 — 잠금 실패·조회 불가에 일시 표지");
  }

  console.log("[30] 취소·복구 — 정본 잠금 안에서 고정 저장소 키 재확인(갈래가 바뀌었거나 답을 못 받으면 아무것도 옮기지 않음) · 취소의 판독·이동 일시 실패=transient");
  {
    const g = (repo, args) => spawnSync("git", ["-c", "safe.directory=*", "-C", repo, ...args], { encoding: "utf8", windowsHide: true });
    const ws = mkRepo("pinchk");
    g(ws, ["init", "-q"]); g(ws, ["config", "user.email", "t@t"]); g(ws, ["config", "user.name", "t"]); g(ws, ["config", "commit.gpgsign", "false"]);
    g(ws, ["add", "-A"]); g(ws, ["commit", "-q", "-m", "init"]);
    setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const s30 = mkPreApplyWal(ws, "pin30");
    const walF = path.join(s30.d.wal, s30.did + ".json");
    // 잠금 안 재확인에서만 '다른 갈래'로 답하게(고정값은 기억에서 — 잠금 전 갈래 전환과 같은 꼴)
    const otherBranch = () => MP.__setGitSpawnForTest((repo, a, o) => (/canonicalIdentityFor/.test(new Error().stack || "") && a[0] === "rev-parse" && a[1] === "--abbrev-ref") ? { status: 0, stdout: "other-branch\n" } : REAL_SPAWN(repo, a, o));
    otherBranch();
    let ab, rv;
    try { ab = MP.abortWal(ws, s30.patch.mapId, s30.did); rv = MP.recoverWal(ws, s30.patch.mapId); } finally { MP.__setGitSpawnForTest(null); }
    ok(ab.ok === false && ab.transient === true && fs.existsSync(walF), "취소 — 잠금 안 재확인에서 갈래가 다름 → 옮기지 않음 · 일시(" + ab.error + ")");
    ok(rv.length === 1 && rv[0].decisionId === "-" && rv[0].kind === "transient" && fs.existsSync(walF), "복구 — 갈래가 다름 → 아무것도 안 함 · 일시 행");
    stubGitWhen(/nsPinCheck/);
    let ab2;
    try { ab2 = MP.abortWal(ws, s30.patch.mapId, s30.did); } finally { MP.__setGitSpawnForTest(null); }
    ok(ab2.ok === false && ab2.transient === true && fs.existsSync(walF), "취소 — 재확인이 답을 못 받음 → 옮기지 않음 · 일시");
    // 취소의 판독·이동 일시 실패
    let back = makeUnreadable(walF);
    let ab3; try { ab3 = MP.abortWal(ws, s30.patch.mapId, s30.did); } finally { back(); }
    ok(ab3.ok === false && ab3.transient === true && fs.existsSync(walF), "취소 — 수정 기록 지금 못 읽음 → 일시(" + ab3.error + ")");
    const origRen = fs.renameSync;
    fs.renameSync = function (a, b, ...rest) { if (samePath(a, walF)) throw fsErr("EBUSY", a); return origRen.call(this, a, b, ...rest); };
    let ab4, e4 = null; try { ab4 = MP.abortWal(ws, s30.patch.mapId, s30.did); } catch (e) { e4 = e; } finally { fs.renameSync = origRen; }
    ok(!e4 && ab4 && ab4.ok === false && ab4.transient === true && fs.existsSync(walF), "취소 — 보관 이동 지금 못 함 → 예외 아님 · 일시(" + (e4 ? e4.message : ab4.error) + ")");
    const backDec = makeDirUnlistable(path.join(ws, "project-map", "decisions"), "EBUSY");
    let ab6; try { ab6 = MP.abortWal(ws, s30.patch.mapId, s30.did); } finally { backDec(); }
    ok(ab6.ok === false && ab6.transient === true && fs.existsSync(walF), "취소 — 결정 색인 지금 못 읽음 → 손상 아님 · 일시(" + ab6.error + ")");
    const ab5 = MP.abortWal(ws, s30.patch.mapId, s30.did);
    ok(ab5.ok === true && !fs.existsSync(walF) && fs.existsSync(path.join(s30.d.walAborted, s30.did + ".json")), "모두 풀리면 지금처럼 취소(보관 서랍으로)");
  }

  console.log("[31] 선점 되돌리기 — 이름공간 잠금이 잠깐 잡혀 있어도 짧게 다시 해 되돌림(선점이 남지 않음)");
  {
    const ws = mkRepo("rbretry"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const p = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "rb" } }).patch;
    MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
    const d31 = MP.dirsFor(ws, p.mapId);
    const lockF = path.join(d31.base, ".nslock");
    // 정본 잠금 안 재검사에서만 서랍을 지금 못 읽게(비종결 실패 → 선점 되돌리기) + 되돌리기의 이름공간 잠금을 처음 3번 다른 실행이 잡은 것처럼
    const origRd = fs.readdirSync, origWr = fs.writeFileSync;
    let busy = 0;
    fs.readdirSync = function (pp, ...rest) { if (samePath(pp, d31.wal) && /withCtxLocks/.test(new Error().stack || "")) throw fsErr("EBUSY", pp); return origRd.call(this, pp, ...rest); };
    fs.writeFileSync = function (pp, data, opt, ...rest) { if (samePath(pp, lockF) && /rollbackClaim/.test(new Error().stack || "") && busy < 3) { busy++; throw fsErr("EEXIST", pp); } return origWr.call(this, pp, data, opt, ...rest); };
    let r;
    try { r = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }); } finally { fs.readdirSync = origRd; fs.writeFileSync = origWr; }
    const pr = readPending(ws, p.mapId, p.patchId);
    ok(busy === 3 && r.ok === false && r.reasonCode === "probe-uncertain" && pr.lifecycle === "classified" && !pr.claim, "되돌리기 잠금 경합 3번 → 다시 해 되돌림(" + JSON.stringify({ busy, rc: r.reasonCode, lc: pr.lifecycle }) + ")");
    ok(MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }).ok === true, "풀리면 그대로 적용");
    // 잠금은 잡았는데 되돌리기 쓰기가 두 번 실패 → 다시 해 되돌림
    const p2 = mkLivePatch(ws, "add_condition", { targetId: topo.nodes[0].id, payload: { condition: "rb2" } }).patch;
    MP.proposePatch(ws, p2); MP.classifyPatch(ws, p2.mapId, p2.patchId);
    const pf2 = path.join(d31.pending, p2.patchId + ".json");
    const origAw = CL.atomicWrite;
    let wfail = 0;
    fs.readdirSync = function (pp, ...rest) { if (samePath(pp, d31.wal) && /withCtxLocks/.test(new Error().stack || "")) throw fsErr("EBUSY", pp); return origRd.call(this, pp, ...rest); };
    CL.atomicWrite = function (file, data) { if (samePath(file, pf2) && /rollbackClaim/.test(new Error().stack || "") && wfail < 2) { wfail++; return false; } return origAw.apply(this, arguments); };
    let r2;
    try { r2 = MP.applyPatch(ws, p2.mapId, p2.patchId, { preCutover: true }); } finally { fs.readdirSync = origRd; CL.atomicWrite = origAw; }
    const pr2 = readPending(ws, p2.mapId, p2.patchId);
    ok(wfail === 2 && r2.reasonCode === "probe-uncertain" && pr2.lifecycle === "classified" && !pr2.claim, "되돌리기 쓰기 실패 2번 → 다시 해 되돌림(" + JSON.stringify({ wfail, lc: pr2.lifecycle }) + ")");
  }

  console.log("[32] 자동 보강 — 작업 커서의 항목이 '선점됨'으로 남으면 다시 분류하지 않고 적용 함수로(기존 재선점) → 같은 실행 안에서 적용");
  {
    const ME = require("../bridge/map-enrich.js");
    const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
    const we = mkRepo("claimed-cur"); setScoutOn(we); MB.grantConsent(we, "test"); initTopo(we);
    if (MB.ensureQueue(we, PM) !== true) throw new Error("(전제) 큐");
    ME.grantEnrichConsent(we, { ws: we, slot: "ko", selfAuto: true, paidMode: null });
    const tw = MR.readTopoExFor(we).topo, nid = tw.nodes[0].id;
    const dw = MP.dirsFor(we, tw.mapId);
    const adapter = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] }] } });
    // 첫 적용 시도: 정본 잠금 안 재검사에서 서랍을 지금 못 읽음(비종결) + 되돌리기 쓰기가 전부 실패 → 선점이 남은 채 같은 실행의 다음 시도로
    const origRd = fs.readdirSync, origAw = CL.atomicWrite, origAp = MP.applyPatch;
    let applies = 0, first = false;
    MP.applyPatch = function (...args) { applies++; first = applies === 1; try { return origAp.apply(this, args); } finally { first = false; } };
    fs.readdirSync = function (pp, ...rest) { if (first && samePath(pp, dw.wal) && /withCtxLocks/.test(new Error().stack || "")) throw fsErr("EBUSY", pp); return origRd.call(this, pp, ...rest); };
    CL.atomicWrite = function (file) { if (first && /rollbackClaim/.test(new Error().stack || "")) return false; return origAw.apply(this, arguments); };
    let re;
    try { re = ME.runEnrich(we, { ws: we, slot: "ko", mode: "self", readiness: READY, adapters: { self: adapter }, trigger: "test", retryPauseMs: 0 }); } finally { MP.applyPatch = origAp; fs.readdirSync = origRd; CL.atomicWrite = origAw; }
    ok(applies >= 2 && re.outcome === "applied" && re.applied === 1, "선점 남은 항목 → 재분류 없이 적용 함수의 자기 선점 재선점으로 적용(" + JSON.stringify({ applies, out: re.outcome, reason: re.reason || "" }) + ")");
  }

  console.log("[33] 적용 — '선점됨' 판정 근거(완료 영수증·표식·결정 파일·혼합 산출물)를 지금 못 읽음 → 충돌 아님 · 일시(probe-uncertain) · 풀리면 지금처럼");
  {
    const ws = mkRepo("claimed-rd"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const topo = MR.readTopoExFor(ws).topo;
    const d33 = MP.dirsFor(ws, topo.mapId);
    const mkClaimedDone = (tag) => {
      const p = mkLivePatch(ws, "add_condition", { targetId: MR.readTopoExFor(ws).topo.nodes[0].id, payload: { condition: tag } }).patch;
      MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
      const ap = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true });
      if (!ap.ok) throw new Error("(전제) 적용 " + JSON.stringify(ap));
      const pf = path.join(d33.pending, p.patchId + ".json");
      const pr = JSON.parse(fs.readFileSync(pf, "utf8"));
      fs.writeFileSync(pf, JSON.stringify({ ...pr, lifecycle: "claimed", claim: { pid: 999994, token: "t33", claimedAt: new Date().toISOString(), decisionId: ap.decisionId } }, null, 1)); // 적용은 끝났는데 종결 기록 전에 끊긴 꼴
      return { p, did: ap.decisionId };
    };
    const a = mkClaimedDone("c1");
    const rcpt = path.join(d33.walComplete, a.did + ".json");
    let back = makeUnreadable(rcpt);
    let r1; try { r1 = MP.applyPatch(ws, a.p.mapId, a.p.patchId, { preCutover: true }); } finally { back(); }
    ok(r1.ok === false && r1.reasonCode === "probe-uncertain" && readPending(ws, a.p.mapId, a.p.patchId).lifecycle === "claimed", "완료 영수증 지금 못 읽음 → 일시 · 그대로(" + r1.error + ")");
    back = makeUnreadable(path.join(d33.markers, a.did + ".json"));
    let r2; try { r2 = MP.applyPatch(ws, a.p.mapId, a.p.patchId, { preCutover: true }); } finally { back(); }
    ok(r2.reasonCode === "probe-uncertain", "표식 지금 못 읽음 → 일시(" + r2.error + ")");
    back = makeUnreadable(path.join(ws, "project-map", "decisions", a.did + ".json"));
    let r3; try { r3 = MP.applyPatch(ws, a.p.mapId, a.p.patchId, { preCutover: true }); } finally { back(); }
    ok(r3.reasonCode === "probe-uncertain", "결정 파일 지금 못 읽음 → 일시(" + r3.error + ")");
    // 이름공간 잠금 안의 대기 항목 재판독만 지금 못 읽음 → 일시(영수증 검사 전 · 사유 코드 있음)
    const pf33 = path.join(d33.pending, a.p.patchId + ".json");
    const origRf = fs.readFileSync;
    fs.readFileSync = function (pp, ...rest) { if (samePath(pp, pf33) && /withNsLock/.test(new Error().stack || "")) throw fsErr("EBUSY", pp); return origRf.call(this, pp, ...rest); };
    let r3b; try { r3b = MP.applyPatch(ws, a.p.mapId, a.p.patchId, { preCutover: true }); } finally { fs.readFileSync = origRf; }
    ok(r3b.ok === false && r3b.reasonCode === "probe-uncertain" && readPending(ws, a.p.mapId, a.p.patchId).lifecycle === "claimed", "잠금 안 대기 항목 재판독 지금 못 읽음 → 일시(" + r3b.error + ")");
    const r4 = MP.applyPatch(ws, a.p.mapId, a.p.patchId, { preCutover: true });
    ok(r4.reasonCode === "already-applied" && r4.supplemented === true && readPending(ws, a.p.mapId, a.p.patchId).lifecycle === "resolved", "풀리면 지금처럼 완료 영수증으로 종결 보충");
    // 혼합 판정: 완료 영수증이 없고 결정 파일을 지금 못 읽음 → 있음/없음 모름 → 일시(충돌 아님)
    const b = mkClaimedDone("c2");
    const keepR = path.join(d33.walComplete, b.did + ".json"), moved = keepR + ".away";
    fs.renameSync(keepR, moved);
    back = makeUnreadable(path.join(ws, "project-map", "decisions", b.did + ".json"));
    let r5; try { r5 = MP.applyPatch(ws, b.p.mapId, b.p.patchId, { preCutover: true }); } finally { back(); }
    ok(r5.ok === false && r5.reasonCode === "probe-uncertain" && readPending(ws, b.p.mapId, b.p.patchId).lifecycle === "claimed", "혼합 판정 산출물 지금 못 읽음 → 일시 · 재선점 안 함(" + r5.error + ")");
    const r6 = MP.applyPatch(ws, b.p.mapId, b.p.patchId, { preCutover: true });
    ok(r6.ok === false && !r6.reasonCode && /혼합/.test(String(r6.error)), "답하면 지금처럼 혼합 상태 충돌(" + r6.error + ")");
    fs.renameSync(moved, keepR);
    ok(MP.applyPatch(ws, b.p.mapId, b.p.patchId, { preCutover: true }).reasonCode === "already-applied", "영수증이 돌아오면 종결 보충");
  }

  console.log("[34] 결정 색인·정책 상태 '지금 못 읽음' 표지를 판정 소비자가 받음 — 적용(선점 되돌림)·복구 t6(일시 행)·유물 재기반(대기 그대로)·보강 변환(재시도)");
  {
    const ME = require("../bridge/map-enrich.js");
    const ws = mkRepo("idxunc"); setScoutOn(ws); MB.grantConsent(ws, "test"); initTopo(ws);
    const decDir = path.join(ws, "project-map", "decisions"), polDir = path.join(ws, "project-map", "policies");
    { const t0 = MR.readTopoExFor(ws).topo; const q = mkLivePatch(ws, "add_condition", { targetId: t0.nodes[0].id, payload: { condition: "pre34" } }).patch; MP.proposePatch(ws, q); MP.classifyPatch(ws, q.mapId, q.patchId); if (!MP.applyPatch(ws, q.mapId, q.patchId, { preCutover: true }).ok) throw new Error("(전제) 결정 하나"); }
    fs.mkdirSync(polDir, { recursive: true });
    const stubDirIn = (dir, re) => { const orig = fs.readdirSync; fs.readdirSync = function (pp, ...rest) { if (samePath(pp, dir) && re.test(new Error().stack || "")) throw fsErr("EBUSY", pp); return orig.call(this, pp, ...rest); }; return () => { fs.readdirSync = orig; }; };
    // (가) 적용 — 정본 잠금 안 결정 색인·정책 상태 지금 못 읽음 → probe-uncertain · 선점 되돌림
    for (const [dir, nm] of [[decDir, "결정 색인"], [polDir, "정책 상태"]]) {
      const t1 = MR.readTopoExFor(ws).topo;
      const p = mkLivePatch(ws, "add_condition", { targetId: t1.nodes[0].id, payload: { condition: "a34-" + nm } }).patch;
      MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
      const back = stubDirIn(dir, /withCtxLocks/);
      let r; try { r = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }); } finally { back(); }
      ok(r.ok === false && r.reasonCode === "probe-uncertain" && readPending(ws, p.mapId, p.patchId).lifecycle === "classified", "적용 — " + nm + " 지금 못 읽음 → 일시 · 선점 되돌림(" + r.error + ")");
      ok(MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true }).ok === true, "적용 — 풀리면 그대로(" + nm + ")");
    }
    // (나) 복구 t6 — 지도는 적용 뒤 · 결정 파일 아직 없음 상태에서 결정 색인 지금 못 읽음 → 일시 행
    {
      const t2 = MR.readTopoExFor(ws).topo;
      const p = mkLivePatch(ws, "add_condition", { targetId: t2.nodes[0].id, payload: { condition: "t6" } }).patch;
      MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
      const ap = MP.applyPatch(ws, p.mapId, p.patchId, { preCutover: true });
      const d34 = MP.dirsFor(ws, p.mapId);
      fs.renameSync(path.join(d34.walComplete, ap.decisionId + ".json"), path.join(d34.wal, ap.decisionId + ".json"));
      fs.unlinkSync(path.join(decDir, ap.decisionId + ".json"));
      try { fs.unlinkSync(path.join(d34.markers, ap.decisionId + ".json")); } catch { /* 없음 */ }
      const back = stubDirIn(decDir, /recoverWalInLock/);
      let rv; try { rv = MP.recoverWal(ws, p.mapId); } finally { back(); }
      const row = rv.find((x) => x.decisionId === ap.decisionId) || rv[0];
      ok(row && row.verdict === "conflict" && row.kind === "transient" && /t6/.test(row.reason), "복구 t6 — 결정 색인 지금 못 읽음 → 일시 행(" + (row && row.reason) + ")");
      const rv2 = MP.recoverWal(ws, p.mapId);
      ok(rv2.some((x) => x.decisionId === ap.decisionId && x.verdict === "recovered"), "복구 — 풀리면 마저 적용");
    }
    // (다) 유물 재기반(판정 전) — 재기반 단계의 결정 색인 지금 못 읽음 → 대기 그대로 · 옛 제안 그대로
    {
      const t3 = MR.readTopoExFor(ws).topo;
      const p = mkLivePatch(ws, "add_condition", { targetId: t3.nodes[0].id, payload: { condition: "rb34" } }).patch;
      MP.proposePatch(ws, p); MP.classifyPatch(ws, p.mapId, p.patchId);
      const pf = path.join(MP.dirsFor(ws, p.mapId).pending, p.patchId + ".json");
      const pr = JSON.parse(fs.readFileSync(pf, "utf8"));
      const old = { ...pr.patch, baseDecisionContextHash: sha("다른 문맥 34") };
      fs.writeFileSync(pf, JSON.stringify({ ...pr, classification: "verifier-resolved", patch: old }, null, 1));
      const now = new Date().toISOString();
      fs.mkdirSync(path.dirname(ME.deferredFileFor(ws)), { recursive: true });
      fs.writeFileSync(ME.deferredFileFor(ws), JSON.stringify({ schema: "enrich-deferred-v1", records: [{ mapId: p.mapId, patchId: p.patchId, opHash: PM.opHashOf(old), jobKey: sha("job34"), attemptId: 0, itemIndex: 0, framing: "resolution", phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] }, null, 1));
      const back = stubDirIn(decDir, /rebaseLegacyPatch/);
      try { ME.retryDeferredResolutions(ws, { ws }, { MP, PM }, MR.readTopoExFor(ws).topo, "initial", ""); } finally { back(); }
      const recs = ME.readDeferred(ws).data.records;
      ok(recs.length === 1 && recs[0].patchId === p.patchId && recs[0].phase === "waiting" && readPending(ws, p.mapId, p.patchId).lifecycle === "classified", "유물 재기반 — 결정 색인 지금 못 읽음 → 대기·옛 제안 그대로(" + recs.map((x) => x.patchId.slice(0, 8) + "/" + x.phase).join(",") + ")");
    }
    // (라) 보강 변환 — 결정 색인 한 번 지금 못 읽음 → 항목을 버리지 않고 다시 해 적용
    {
      const we = mkRepo("idxunc-enr"); setScoutOn(we); MB.grantConsent(we, "test"); initTopo(we);
      if (MB.ensureQueue(we, PM) !== true) throw new Error("(전제) 큐");
      ME.grantEnrichConsent(we, { ws: we, slot: "ko", selfAuto: true, paidMode: null });
      const nid = MR.readTopoExFor(we).topo.nodes[0].id;
      const decW = path.join(we, "project-map", "decisions");
      let hits = 0;
      const orig = fs.readdirSync;
      fs.readdirSync = function (pp, ...rest) { if (hits < 1 && samePath(pp, decW) && /convertItem/.test(new Error().stack || "")) { hits++; throw fsErr("EBUSY", pp); } return orig.call(this, pp, ...rest); };
      const adapter = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: nid, payload: { evidence: { kind: "code", ref: "src/a.js", note: "n1" } }, evidence: [{ file: "src/a.js", quote: "// a" }] }] } });
      let re; try { re = ME.runEnrich(we, { ws: we, slot: "ko", mode: "self", readiness: { selfReady: true, economyReady: true, precisionReady: true, autoReady: true }, adapters: { self: adapter }, trigger: "test", retryPauseMs: 0 }); } finally { fs.readdirSync = orig; }
      ok(hits === 1 && re.outcome === "applied" && re.applied === 1, "보강 변환 — 결정 색인 지금 못 읽음 1번 → 항목 유지 · 다시 해 적용(" + hits + " · " + re.outcome + "/" + (re.reason || "") + ")");
    }
    // (마) 판독기 표지 — 손상(JSON 아님)은 일시 표지 없음(지금처럼)
    fs.writeFileSync(path.join(polDir, crypto.randomUUID() + ".json"), "{깨짐");
    const ps = MP.policyStateFor(ws, MR.readTopoExFor(ws).topo.mapId);
    ok(ps.st === "error" && !ps.transient, "정책 파일 손상 → 일시 표지 없음(지금처럼 손상)");
  }

  MP.__setGitSpawnForTest(null);
  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  if (fail) process.exit(1);
}
main();
