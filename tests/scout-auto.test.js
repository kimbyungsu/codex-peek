/*
 * 정찰 자동 실행(묶음 B — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §5 · bridge/scout-auto.js) 시험.
 * 실제 AI 호출 없음 — 임시 git 저장소·임시 브릿지 홈에서 실행기 띄우기(spawnJob)·실행 함수(runScout)를 주입하거나,
 * 실제로 띄우는 경우는 알 수 없는 담당(즉시 실패)만 쓴다.
 * [1] 지문·변경 판정(코드·설정만 · 문서만=제외 · project-map/=제외 · 내용 그대로 커밋만=제외 · 커밋된 코드 변경=포함 · 새 파일 포함)
 * [2] 정찰이 필요한 턴(3트랙 · 최신 아님 · 비-git=판정 불가 · 2트랙=없음 · 최신이면 없음)
 * [3] 관문: 정찰 먼저 → 진행 중 → 결과 대기 → 상한(결과 못 받음=결과 없음 1번)
 * [4] 결과 받기(전달=연속 0) · 실패(결과 없음) · 2번 연속 · 죽은 실행기·시작 못 한 작업=실패 판정
 * [5] 건너뛰기(사유 4~200자 · 결과 없음에 안 셈 · 검증 요청 한 줄) · 시작된 정찰은 건너뛸 수 없음
 * [6] 준비 안 됨=막지 않고 결과 없음 1번 · [7] 검증 증명 결속(정찰 단계 마감 전에 시작한 검증=불인정)
 * [8] Stop 훅 실제 실행(검증 꺼짐이어도 정찰 단계가 열려 있으면 막음 · 닫히면 통과) · [9] ask-start 실제 실행(정찰 먼저=검증 시작 안 함)
 * [10] 실제 실행기 띄우기(분리 프로세스가 작업 기록을 끝까지 씀) · [11] 안내 문구 · [12] 배선(훅·명령·배포 목록·확장 화면)
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
require("./_fake-cli.js").installFakeClis(["claude", "codex"]); // 담당 준비됨 환경 명시(CI 엔 claude/codex 없음)
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "scout-auto-home-"));
process.env.CODEX_BRIDGE_HOME = tmpHome;
const ROOT = path.join(__dirname, "..");
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const SA = require(path.join(ROOT, "bridge", "scout-auto.js"));
const store = require(path.join(ROOT, "scripts", "scout-store.js"));
CL.saveLang("ko");

const git = (repo, args) => cp.spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true });
function mkRepo() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), "scout-auto-repo-"));
  git(r, ["init", "-q"]); git(r, ["config", "user.email", "t@t"]); git(r, ["config", "user.name", "t"]); git(r, ["config", "core.autocrlf", "false"]);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 1;\n");
  fs.writeFileSync(path.join(r, "README.md"), "# 설명\n");
  git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "init"]);
  return r;
}
function writeContract(ws, obj) { const f = CL.contractFileFor(ws, "ko"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj)); }
let seq = 0;
const newCtx = (sid) => ({ provider: "claude", sessionId: sid || "sess-a", turnAnchor: "anc" + (++seq) });
const noSpawn = { spawnJob: () => {} };
// 결과 없음 2번 뒤에는 하네스가 스스로 띄우지 않는다(D-2026-12-21-scout-last-stage) — 그 뒤에 띄우는 장면이 필요한 시험은 '정찰 설정이 바뀐' 상태로 부른다
const changed = () => ({ ...noSpawn, marks: { arm: "self", set: "set" + (++seq), inst: "" } });

console.log("[1] 지문·변경 판정");
const repo = mkRepo();
writeContract(repo, { scoutMode: "on" });
{
  let ctx = newCtx();
  ok(SA.markTurnStart(repo, ctx) === true && !!SA.readTurn(ctx) && !!SA.readTurn(ctx).fp, "턴 시작 → 지문 기록(3트랙)");
  { const tf0 = SA.turnFileFor(ctx.provider, ctx.sessionId); const t0 = JSON.parse(fs.readFileSync(tf0, "utf8")); fs.writeFileSync(tf0, JSON.stringify({ ...t0, startAt: "2000-01-01T00:00:00.000Z", holds: 2 }));
    ok(SA.markTurnStart(repo, ctx) === true && SA.readTurn(ctx).startAt === "2000-01-01T00:00:00.000Z" && SA.readTurn(ctx).holds === 2, "같은 앵커(알림으로 이어진 턴) → 기존 기록 유지(덮어쓰지 않음)");
    fs.writeFileSync(tf0, JSON.stringify(t0)); }
  let n = SA.needScout(repo, ctx);
  ok(n.need === false && n.why === "no-code-change", "변경 없음 → 정찰 불필요");
  fs.writeFileSync(path.join(repo, "README.md"), "# 설명 바뀜\n");
  n = SA.needScout(repo, ctx);
  ok(n.need === false && n.why === "no-code-change", "문서만 바뀜 → 정찰 불필요(L-3)");
  fs.mkdirSync(path.join(repo, "project-map"), { recursive: true });
  fs.writeFileSync(path.join(repo, "project-map", "topology.json"), "{}");
  n = SA.needScout(repo, ctx);
  ok(n.need === false, "하네스가 만드는 project-map/ 파일만 바뀜 → 정찰 불필요");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.writeFileSync(path.join(repo, "src", "new.ts"), "export const x = 1;\n");
  n = SA.needScout(repo, ctx);
  ok(n.need === true && n.changed.includes("src/new.ts") && !n.changed.includes("README.md"), "새 코드 파일(추적 전) → 정찰 필요 · 바뀐 목록엔 코드만");
  fs.writeFileSync(path.join(repo, "cfg.json"), "{\"a\":1}\n");
  ok(SA.needScout(repo, ctx).changed.includes("cfg.json"), "설정 파일도 코드·설정 범위");
  // 정리: 모두 커밋
  git(repo, ["add", "-A"]); git(repo, ["commit", "-q", "-m", "c2"]);
  // 턴 전부터 바뀌어 있던 파일을 이번 턴에 내용 그대로 커밋만 한 경우
  fs.writeFileSync(path.join(repo, "a.js"), "module.exports = 2;\n");
  ctx = newCtx();
  SA.markTurnStart(repo, ctx);
  git(repo, ["commit", "-q", "-am", "commit only"]);
  n = SA.needScout(repo, ctx);
  ok(n.need === false, "턴 전부터 바뀐 파일을 내용 그대로 커밋만 → 이번 턴의 변경 아님");
  // 이번 턴에 코드를 고치고 커밋
  ctx = newCtx();
  SA.markTurnStart(repo, ctx);
  fs.writeFileSync(path.join(repo, "a.js"), "module.exports = 3;\n");
  git(repo, ["commit", "-q", "-am", "code change"]);
  n = SA.needScout(repo, ctx);
  ok(n.need === true && n.changed.includes("a.js"), "이번 턴에 코드를 고치고 커밋 → 정찰 필요(커밋 사이 변경 포함)");
  // 턴 전에 지운 코드 파일의 삭제만 이번 턴에 커밋(구현 검증 1회차 blocker ⑤)
  fs.unlinkSync(path.join(repo, "cfg.json"));
  ctx = newCtx();
  SA.markTurnStart(repo, ctx);
  git(repo, ["commit", "-q", "-am", "delete only"]);
  n = SA.needScout(repo, ctx);
  ok(n.need === false, "턴 전에 지운 파일의 삭제만 커밋 → 이번 턴의 변경 아님");
  // 첫 커밋(턴 시작 때 HEAD 없음) — 턴 전에 만든 파일을 그대로 첫 커밋
  const fresh0 = fs.mkdtempSync(path.join(os.tmpdir(), "scout-auto-first-"));
  git(fresh0, ["init", "-q"]); git(fresh0, ["config", "user.email", "t@t"]); git(fresh0, ["config", "user.name", "t"]); git(fresh0, ["config", "core.autocrlf", "false"]);
  fs.writeFileSync(path.join(fresh0, "main.js"), "console.log(1);\n");
  writeContract(fresh0, { scoutMode: "on" });
  const cF = newCtx("sess-first");
  SA.markTurnStart(fresh0, cF);
  ok(SA.readTurn(cF).fp && SA.readTurn(cF).fp.head === "", "(준비) 턴 시작 때 HEAD 없음");
  git(fresh0, ["add", "-A"]); git(fresh0, ["commit", "-q", "-m", "first"]);
  ok(SA.needScout(fresh0, cF).need === false, "턴 전에 만든 파일을 그대로 첫 커밋 → 이번 턴의 변경 아님");
  const cF2 = newCtx("sess-first");
  SA.markTurnStart(fresh0, cF2);
  fs.writeFileSync(path.join(fresh0, "main.js"), "console.log(2);\n");
  ok(SA.needScout(fresh0, cF2).need === true, "(대조) 그다음 턴에 고치면 변경");
}

console.log("[2] 정찰이 필요한 턴의 나머지 조건");
{
  const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), "scout-auto-nongit-"));
  writeContract(nonGit, { scoutMode: "on" });
  const ctx = newCtx("sess-ng");
  SA.markTurnStart(nonGit, ctx);
  ok(SA.readTurn(ctx) && SA.readTurn(ctx).fp === null && SA.needScout(nonGit, ctx).why === "no-fingerprint", "비-git 대상 → 지문 없음 → 자동 정찰 안 함(정직 한계)");
  const two = mkRepo(); writeContract(two, { scoutMode: "off" });
  const c2 = newCtx("sess-two");
  ok(SA.markTurnStart(two, c2) === false && SA.readTurn(c2) === null, "2트랙 → 턴 기록조차 안 함(비용 0)");
  ok(SA.needScout(two, c2).why === "two-track", "2트랙 → 정찰 불필요");
  // 최신 정찰 결과가 있으면 불필요
  const fr = mkRepo(); writeContract(fr, { scoutMode: "on" });
  const c3 = newCtx("sess-fr");
  SA.markTurnStart(fr, c3);
  fs.writeFileSync(path.join(fr, "a.js"), "module.exports = 9;\n");
  ok(SA.needScout(fr, c3).need === true, "(대조) 지도 없음 + 코드 변경 → 필요");
  const head = String(git(fr, ["rev-parse", "HEAD"]).stdout).trim();
  store.saveMap(fr, "self", "# 지도\n① 직접 영향 후보\n- **[high] `a.js`** — 메모", { seedFiles: [], head, basisTs: new Date(Date.now() + 60000).toISOString() });
  const st = CL.scoutMapStatus(fr);
  ok(st.state === "fresh" && SA.needScout(fr, c3).why === "fresh", "직접 돌려 둔 최신 정찰 결과 → 정찰 불필요(§5-1 · 목업 '이미 지금 상태에 맞는 턴')");
  ok(SA.needScout(repo, { provider: "claude", sessionId: "sess-a", turnAnchor: "other" }).why === "no-turn", "다른 턴의 앵커 → 기록 없음 취급(막지 않음)");
}

console.log("[3] 관문: 정찰 먼저 → 진행 중 → 결과 대기 → 상한");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const ctx = newCtx("sess-g");
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 5;\n");
  let spawned = 0;
  const deps = { spawnJob: () => { spawned++; } };
  let g = SA.gate(r, ctx, "ask-start", deps);
  ok(g.action === "hold" && /^\[정찰 먼저\]/.test(g.text) && /검증을 보내기 전에/.test(g.text) && /scout wait scout-[a-z0-9]+-[0-9a-f]{8}/.test(g.text) && /a\.js/.test(g.text) && spawned === 1, "검증 요청 순간: 검증 대신 정찰 시작 + 대기 명령 + 바뀐 파일 이름");
  ok(/scout skip --reason/.test(g.text) && /아무것도 막지 않습니다/.test(g.text) && /1\/3/.test(g.text), "건너뛰기 안내·결과 내용으로 안 막음·안내 횟수 1/3");
  const jobId = g.jobId;
  ok(SA.readTurn(ctx).jobId === jobId && SA.readTurn(ctx).holds === 1 && !SA.readTurn(ctx).stage, "턴 기록: 작업 번호·막은 횟수 1·단계 열림");
  g = SA.gate(r, ctx, "stop", deps);
  ok(g.action === "hold" && /^\[정찰 진행 중\]/.test(g.text) && /검증이 켜져 있으면 검증을 요청하고, 아니면 답을 끝내세요/.test(g.text) && spawned === 1, "턴 끝: 같은 작업 진행 중 → 다시 띄우지 않고 기다리라는 안내(검증 꺼짐·켜짐 분기)");
  const jf = SA.jobFileFor(jobId);
  const j0 = JSON.parse(fs.readFileSync(jf, "utf8"));
  fs.writeFileSync(jf, JSON.stringify({ ...j0, state: "succeeded", finishedAt: new Date().toISOString(), result: { highCount: 1, items: [{ path: "a.js", note: "메모" }], savedNote: "" } }));
  g = SA.gate(r, ctx, "ask-start", deps);
  ok(g.action === "hold" && /^\[정찰 결과 대기\]/.test(g.text) && /3\/3/.test(g.text), "결과는 나왔는데 안 받음 → 받으라는 안내(3/3)");
  g = SA.gate(r, ctx, "ask-start", deps);
  ok(g.action === "pass" && /결과 못 받음/.test(g.notice) && /\[정찰 결과 없음\]/.test(g.note) && /결과를 받지 않음/.test(g.note), "상한 넘음 → 통과 + '결과 못 받음' 안내 + 검증 요청 한 줄");
  ok(SA.readTurn(ctx).stage.by === "cap" && SA.readStats(r).consecutiveMiss === 1 && SA.readStats(r).recent[0].kind === "cap", "단계 마감=상한 · 결과 없음 1번");
  g = SA.gate(r, ctx, "stop", deps);
  ok(g.action === "pass" && SA.readStats(r).consecutiveMiss === 1, "마감된 턴 → 다시 막지 않고 두 번 세지 않음");
  // 상한으로 닫힌 뒤 늦게 결과를 받음 — 구현 담당이 결과를 받았으므로 연속 횟수 0(구현 검증 1회차 blocker ③)
  const w = SA.cmdWait(jobId);
  ok(w.code === 0 && /^\[정찰 결과 · 참고용\]/.test(w.out) && !/정찰 단계가 끝났습니다/.test(w.out), "상한 뒤 늦게 받은 결과도 보여 줌(단계는 이미 닫힘 — 마감 알림 없음)");
  const s9 = SA.readStats(r);
  ok(s9.consecutiveMiss === 0 && s9.lastDelivered && s9.lastDelivered.highCount === 1 && s9.recent[0].kind === "delivered" && s9.recent[0].late === true && SA.readTurn(ctx).stage.by === "cap", "늦게 받음 → 연속 결과 없음 0 · 마지막 전달 기록(턴의 마감 사유는 상한 그대로)");
  SA.cmdWait(jobId);
  ok(SA.readStats(r).recent.filter((x) => x.kind === "delivered").length === 1, "같은 결과를 다시 받아도 한 번만 셈");
  ok(SA.gate(r, ctx, "ask-start", deps).note === "", "상한 뒤 늦게 받은 턴 → 검증 요청에 '결과를 받지 않음' 안내 없음(구현 검증 2회차 보완)");
}

console.log("[3c] 받음 집계 — 중간에 끊겼다가 다시 받음 · 다음 턴에 받음(구현 검증 2회차 f-c23f1aec)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const fail2 = () => { SA.recordOutcome(r, { ts: new Date().toISOString(), kind: "failed", reason: "x" }); SA.recordOutcome(r, { ts: new Date().toISOString(), kind: "failed", reason: "y" }); };
  const okJob = (ctx) => { SA.markTurnStart(r, ctx); fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n"); const g = SA.gate(r, ctx, "stop", changed()); const jf = SA.jobFileFor(g.jobId); const j0 = JSON.parse(fs.readFileSync(jf, "utf8")); fs.writeFileSync(jf, JSON.stringify({ ...j0, state: "succeeded", finishedAt: new Date().toISOString(), result: { highCount: 2, items: [], savedNote: "" } })); return g.jobId; };
  // 끊김: 턴을 '전달'로 닫은 직후(받음 집계 전) 멈춘 상황 재현
  fail2();
  const c1 = newCtx("sess-3c");
  const j1 = okJob(c1);
  SA.closeStage(c1, "delivered", { jobId: j1, highCount: 2 }, { noRecord: true });
  ok(SA.readStats(r).consecutiveMiss === 2, "(준비) 턴은 닫혔지만 받음 집계 전 — 결과 없음 2번 그대로");
  SA.cmdWait(j1);
  const s1 = SA.readStats(r);
  ok(s1.consecutiveMiss === 0 && s1.lastDelivered && s1.lastDelivered.highCount === 2 && s1.recent[0].kind === "delivered" && !s1.recent[0].late, "다시 받으면 같은 자리에서 한 번 집계(연속 0 · 늦음 표시 없음)");
  SA.cmdWait(j1);
  ok(SA.readStats(r).recent.filter((x) => x.kind === "delivered" && x.jobId === j1).length === 1, "또 받아도 한 번만");
  // 다음 턴: 앞 턴 작업 결과를 새 턴에서 받음
  fail2();
  const c2 = newCtx("sess-3c");
  const j2 = okJob(c2);
  const c3 = newCtx("sess-3c"); SA.markTurnStart(r, c3); // 새 질문 — 턴 기록이 바뀜
  SA.cmdWait(j2);
  const s2 = SA.readStats(r);
  ok(s2.consecutiveMiss === 0 && s2.recent[0].jobId === j2 && s2.recent[0].late === true && SA.readTurn(c3).stage === null, "다음 턴에 받은 앞 턴 결과도 받음으로 셈(연속 0 · 늦음 표시) · 지금 턴 상태는 건드리지 않음");
}

console.log("[3d] 받음 표식 — 개수로 잘리지 않음 · 상한 마감과 엇갈려도 수렴(구현 검증 3회차 f-c23f1aec)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const mkDone = (k) => { const id = "scout-many" + k + "-" + String(10000000 + k).slice(-8); fs.writeFileSync(SA.jobFileFor(id), JSON.stringify({ schema: "scout-auto-job-v1", id, ws: r, target: r, arm: "self", turn: { provider: "claude", sessionId: "sess-many", turnAnchor: "gone" }, state: "succeeded", createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(), result: { highCount: 1, items: [], savedNote: "" } })); return id; };
  const ids = []; for (let k = 0; k < 55; k++) ids.push(mkDone(k));
  for (const id of ids) SA.cmdWait(id);
  SA.recordOutcome(r, { ts: new Date().toISOString(), kind: "failed", reason: "a" }); SA.recordOutcome(r, { ts: new Date().toISOString(), kind: "failed", reason: "b" });
  ok(SA.readStats(r).consecutiveMiss === 2, "(준비) 55개 받은 뒤 실패 2번");
  SA.cmdWait(ids[0]);
  ok(SA.readStats(r).consecutiveMiss === 2 && SA.readStats(r).deliveredJobs.includes(ids[0]), "작업 기록이 남아 있는 첫 작업을 다시 받아도 다시 세지 않음(표식이 개수로 잘리지 않음)");
  fs.unlinkSync(SA.jobFileFor(ids[1]));
  const idNew = mkDone(99);
  SA.cmdWait(idNew);
  ok(!SA.readStats(r).deliveredJobs.includes(ids[1]) && SA.readStats(r).deliveredJobs.includes(ids[2]) && SA.readStats(r).deliveredJobs.includes(idNew), "새 결과를 받을 때 작업 기록이 지워진(7일 지난) 작업의 표식만 정리");
  // 엇갈림: 상한으로 턴을 닫음 → (상한 집계 전) 결과 받기 → 상한 집계
  const c = newCtx("sess-race"); SA.markTurnStart(r, c);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 91;\n");
  const g = SA.gate(r, c, "stop", noSpawn);
  const jf = SA.jobFileFor(g.jobId); const j0 = JSON.parse(fs.readFileSync(jf, "utf8"));
  fs.writeFileSync(jf, JSON.stringify({ ...j0, state: "succeeded", finishedAt: new Date().toISOString(), result: { highCount: 1, items: [], savedNote: "" } }));
  SA.closeStage(c, "cap", { reason: "not-received", jobId: g.jobId }, { noRecord: true });
  SA.cmdWait(g.jobId);
  ok(SA.readStats(r).consecutiveMiss === 0, "(준비) 결과를 받아 연속 0");
  SA.recordOutcome(r, { ts: new Date().toISOString(), kind: "cap", reason: "not-received", jobId: g.jobId });
  ok(SA.readStats(r).consecutiveMiss === 0, "늦게 도착한 상한 집계는 이미 받은 작업이면 결과 없음에 넣지 않음(어느 순서든 같은 결과)");
  SA.recordOutcome(r, { ts: new Date().toISOString(), kind: "cap", reason: "not-received", jobId: "scout-other-12345678" });
  ok(SA.readStats(r).consecutiveMiss === 1, "(대조) 받지 않은 작업의 상한은 결과 없음 1번");
}

console.log("[3b] 시작한 정찰은 지도가 최신이 돼도 마감까지 따라감(구현 검증 1회차 blocker ①)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const ctx = newCtx("sess-fr2");
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 55;\n");
  let g = SA.gate(r, ctx, "ask-start", noSpawn);
  ok(g.action === "hold" && /^\[정찰 먼저\]/.test(g.text), "(준비) 정찰 시작");
  // 정찰이 성공해 지도를 저장한 상황 재현 — 지도가 최신(fresh)이 된다
  const head = String(git(r, ["rev-parse", "HEAD"]).stdout).trim();
  store.saveMap(r, "self", mapText0(), { seedFiles: ["a.js"], head, basisTs: new Date(Date.now() + 60000).toISOString() });
  ok(CL.scoutMapStatus(r).state === "fresh", "(준비) 저장된 지도로 정찰 결과가 최신");
  g = SA.gate(r, ctx, "ask-start", noSpawn);
  ok(g.action === "hold" && /^\[정찰 진행 중\]/.test(g.text) && !SA.readTurn(ctx).stage, "지도가 최신이 돼도 결과를 받기 전엔 관문이 안 풀림");
  const jf = SA.jobFileFor(g.jobId); const j0 = JSON.parse(fs.readFileSync(jf, "utf8"));
  fs.writeFileSync(jf, JSON.stringify({ ...j0, state: "succeeded", finishedAt: new Date().toISOString(), result: { highCount: 1, items: [{ path: "a.js", note: "" }], savedNote: "" } }));
  g = SA.gate(r, ctx, "stop", noSpawn);
  ok(g.action === "hold" && /^\[정찰 결과 대기\]/.test(g.text), "결과가 나왔어도 받기 전엔 턴 끝도 막음");
  ok(SA.cmdWait(j0.id).code === 0 && SA.gate(r, ctx, "ask-start", noSpawn).action === "pass", "받은 뒤에야 통과");
  // 작업 기록이 사라진 경우 — 새로 띄우지 않고 실패로 마감
  const ctx2 = newCtx("sess-fr2");
  SA.markTurnStart(r, ctx2);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 56;\n");
  const tf = SA.turnFileFor("claude", "sess-fr2"); const t0 = JSON.parse(fs.readFileSync(tf, "utf8")); fs.writeFileSync(tf, JSON.stringify({ ...t0, jobId: "scout-gone-00000000" }));
  let spawned = 0;
  g = SA.gate(r, ctx2, "stop", { spawnJob: () => { spawned++; } });
  ok(g.action === "pass" && spawned === 0 && SA.readTurn(ctx2).stage.by === "failed", "시작한 작업 기록이 사라짐 → 다시 띄우지 않고 실패로 마감");
}
function mapText0() { return "① 직접 영향 후보\n\n- **[high] `a.js`** — 메모\n"; }

console.log("[4] 결과 받기 · 실패 · 2번 연속 · 실행기 상태 판정");
const mapText = "diff 요약\n\n① 직접 영향 후보\n\n- **[high] `a.js`** — 내보내는 값 변경\n- **[high] `src/b.ts`** — a.js 를 읽음\n\n② 간접 영향 후보\n\n- **[medium] `c.js`** — 참고\n";
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  // 성공 결과에는 실제 정찰처럼 수집기 기준을 붙인다(기준 없는 새 작업은 '확인할 수 없어요'가 붙음 — [14])
  const realBasis = () => { const c = fs.readFileSync(path.join(r, "a.js")); return { basisTs: new Date(Date.now() + 1000).toISOString(), head: git(r, ["rev-parse", "HEAD"]).stdout.trim(), seeds: ["a.js"], seedHashes: { "a.js": require("crypto").createHash("sha1").update(c).digest("hex") }, seedMissing: [], diffFiles: ["a.js"] }; };
  const run = (ctx, scoutRes, deps) => {
    SA.markTurnStart(r, ctx);
    fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n");
    const g = SA.gate(r, ctx, "stop", deps || noSpawn);
    SA.runJobFile(SA.jobFileFor(g.jobId), { runScout: () => (scoutRes.ok ? { ...scoutRes, basis: realBasis() } : scoutRes) });
    return { g, w: SA.cmdWait(g.jobId) };
  };
  let ctx = newCtx("sess-w");
  let o = run(ctx, { ok: false, provider: "self", error: { key: "call-failed", detail: "boom" } });
  ok(o.w.code === 1 && /^\[정찰 결과 없음\]/.test(o.w.out) && /call-failed/.test(o.w.out), "실행 실패 → 결과 없음 안내(실패 사유)");
  ok(SA.readTurn(ctx).stage.by === "failed" && SA.readStats(r).consecutiveMiss === 1, "실패=단계 마감 + 결과 없음 1번");
  ctx = newCtx("sess-w");
  o = run(ctx, { ok: false, provider: "self", error: { key: "provider-unavailable", detail: "" } });
  ok(SA.readStats(r).consecutiveMiss === 2, "다른 턴에서 또 실패 → 결과 없음 2번 연속(L-4 노란 경고 기준)");
  ctx = newCtx("sess-w");
  o = run(ctx, { ok: true, provider: "self", map: mapText, savedNote: "x.md", pkgChars: 10, mapChars: mapText.length }, changed());
  ok(o.w.code === 0 && /^\[정찰 결과 · 참고용\]/.test(o.w.out) && /영향 높음 2건/.test(o.w.out) && /^- a\.js — 내보내는 값 변경$/m.test(o.w.out) && /^- src\/b\.ts — a\.js 를 읽음$/m.test(o.w.out) && !/c\.js/.test(o.w.out) && !/\*\*|\[high\]/.test(o.w.out.split("\n").slice(1).join("\n")), "결과 받기 → 영향 높음 항목만 전달(보통 항목 제외 · 지도 원문의 굵게·표식 없이)");
  // 실제 정찰 결과 모양(2026-11-09 첫 실측 — 같은 줄에서 나온 두 항목 · 같은 설명의 여러 시험 파일)
  const realItems = [
    { path: "bridge/codex-bridge.js", note: "1. **[high] bridge/codex-bridge.js → bridge/scout-auto.js**" },
    { path: "bridge/scout-auto.js", note: "1. **[high] bridge/codex-bridge.js → bridge/scout-auto.js**" },
    { path: "tests/ask-job.test.js", note: "5. **[high] 자동 정찰과 검증 시작의 경계**" },
    { path: "tests/ask-active.test.js", note: "5. **[high] 자동 정찰과 검증 시작의 경계**" },
    { path: "SHA256SUMS.txt", note: "[high] SHA256SUMS.txt** — 기록된 파일명·해시와 seed ZIP의 실제 지문 대응." },
    { path: "lone.js", note: "" },
  ];
  // 부분 문자열 반례(2026-11-09 Codex 검증 1회차): 'data.js' 를 말하는 줄 아래의 별도 파일 a.js 가 사라지면 안 됨
  ok(JSON.stringify(SA.formatHighItems([{ path: "data.js", note: "1. **[high] data.js 연결 확인**" }, { path: "a.js", note: "1. **[high] data.js 연결 확인**" }])) === JSON.stringify(["- data.js 연결 확인", "- a.js — data.js 연결 확인"]), "설명 속 경로는 경로 전체로만 판정 — data.js 안의 a.js 를 같은 경로로 보지 않음(두 파일 모두 남음)");
  ok(SA.pathIn("src/a.js 확인", "a.js") === false && SA.pathIn("a.js.map 확인", "a.js") === false && SA.pathIn("(a.js) 확인", "a.js") === true && SA.pathIn("a.js. 끝", "a.js") === true && SA.pathIn("x → bridge/scout-auto.js", "bridge/scout-auto.js") === true, "경로 경계: 앞 폴더·뒤 확장자가 붙으면 다른 경로 · 괄호·문장 끝 마침표는 경계");
  // [§13 R-3 · 목업 8판 ④] 기계 후보 판정 줄의 '#번호 경로'·'(목록 밖)' → 경로 뒤 꼬리표(지금까지는 '3 install.js …'처럼 번호가 남았음)
  const tg = SA.formatHighItems([
    { path: "install.js", note: "#3 install.js [high] scout-auto.js 를 새로 만들면 설치 목록 반영" },
    { path: "scout-auto.js", note: "#3 install.js [high] scout-auto.js 를 새로 만들면 설치 목록 반영" },
    { path: "bridge/contract-lib.js", note: "- bridge/contract-lib.js [high] 헬퍼를 부를 가능성 (목록 밖)" },
    { path: "docs/a.md", note: "12 docs/a.md [medium] 문서" },
    { path: "lib/x.js", note: "3 files changed lib/x.js 확인" },
    { path: "y.js", note: "1. **[high] y.js 연결 확인**" },
  ]);
  ok(JSON.stringify(tg) === JSON.stringify(["- install.js (기계 후보 #3) scout-auto.js 를 새로 만들면 설치 목록 반영", "- bridge/contract-lib.js (목록 밖) 헬퍼를 부를 가능성", "- docs/a.md (기계 후보 #12) 문서", "- 3 files changed lib/x.js 확인", "- y.js 연결 확인"]), "번호 → '(기계 후보 #n)' · '(목록 밖)' → 경로 뒤 · 같은 줄에서 나온 다른 경로는 한 줄 · 번호 뒤가 그 경로가 아니면 꼬리표 아님 · 보통 번호 목록은 그대로");
  ok(SA.tagNote("7 src/a.ts 이유 (목록 밖)", "src/a.ts") === "src/a.ts (기계 후보 #7) 이유" && SA.tagNote("이유만 (목록 밖)", "src/a.ts") === "(목록 밖) 이유만", "번호와 목록 밖이 함께면 번호가 이김 · 경로가 글 첫머리에 없으면 꼬리표를 글 앞에");
  // 구현 검증 4회차 반례 — 번호 뒤 경로가 앞부분만 같은 다른 경로(x.js.map)면 x.js 항목에 꼬리표를 붙이지 않음(경로 손상·오귀속 금지)
  const CLx = require(path.join(__dirname, "..", "bridge", "contract-lib.js"));
  const hlx = CLx.extractMapHighlights("① 직접 영향 후보\n- x.js.map [high] 첫 근거\n- #3 x.js.map [high] calls x.js", 30).map((x) => ({ path: x.path, note: x.note }));
  const fx = SA.formatHighItems(hlx);
  ok(!fx.some((l) => /x\.js \(기계 후보 #3\)\.map/.test(l)) && fx.every((l) => !/\(기계 후보 #3\)/.test(l) || /^- x\.js\.map \(기계 후보 #3\)/.test(l)), "★번호 꼬리표는 번호 바로 뒤 낱말이 그 경로와 통째로 같을 때만(x.js.map 안의 x.js 에 붙이지 않음) — " + JSON.stringify(fx));
  ok(SA.tagNote("3 x.js.map calls x.js", "x.js") === "3 x.js.map calls x.js" && SA.tagNote("3 x.js, 이유", "x.js") === "x.js (기계 후보 #3), 이유", "앞부분만 같은 경로는 그대로 · 끝 문장부호는 떼고 비교");
  // 구현 검증 5회차 반례 — '(목록 밖)'·'(not in list)' 꼬리표도 앞부분만 같은 경로 안에 끼우지 않음
  for (const mk of ["(목록 밖)", "(not in list)"]) {
    const hy = CLx.extractMapHighlights("① 직접 영향 후보\n- x.js.map [high] 첫 근거\n- x.js.map [high] calls x.js " + mk, 30).map((x) => ({ path: x.path, note: x.note }));
    const fy = SA.formatHighItems(hy);
    ok(!fy.some((l) => /x\.js \((?:목록 밖|not in list)\)\.map/.test(l)) && fy.some((l) => /^- \((?:목록 밖|not in list)\) x\.js\.map calls x\.js$/.test(l)), "★" + mk + " 꼬리표는 경로 통째 경계에서만 — 아니면 글 앞에 — " + JSON.stringify(fy));
  }
  ok(SA.tagNote("src/a.ts 이유 (목록 밖)", "src/a.ts") === "src/a.ts (목록 밖) 이유" && SA.tagNote("src/a.ts", "src/a.ts") === "src/a.ts", "정상: 경로로 시작하면 경로 바로 뒤 · 꼬리표 없으면 그대로");
  const fl = SA.formatHighItems(realItems);
  ok(JSON.stringify(fl) === JSON.stringify(["- bridge/codex-bridge.js → bridge/scout-auto.js", "- tests/ask-job.test.js · tests/ask-active.test.js — 자동 정찰과 검증 시작의 경계", "- SHA256SUMS.txt — 기록된 파일명·해시와 seed ZIP의 실제 지문 대응.", "- lone.js"]), "실제 결과 모양: 같은 줄 두 항목=한 줄 · 같은 설명=한 줄에 모음 · 경로가 두 번 보이지 않음" + " ← " + JSON.stringify(fl));
  ok(/아무것도 막지 않습니다/.test(o.w.out) && /정찰 단계가 끝났습니다/.test(o.w.out), "결과 내용으로 안 막음 + 단계 마감 알림");
  const s = SA.readStats(r);
  ok(SA.readTurn(ctx).stage.by === "delivered" && s.consecutiveMiss === 0 && s.lastDelivered && s.lastDelivered.highCount === 2, "전달=단계 마감 · 연속 횟수 0으로 · 마지막 전달 기록");
  ok(SA.cmdWait(o.g.jobId).code === 0 && SA.readStats(r).recent.filter((x) => x.kind === "delivered").length === 1, "같은 결과를 다시 받아도 두 번 세지 않음");
  ok(SA.gate(r, ctx, "ask-start", noSpawn).action === "pass" && SA.gate(r, ctx, "ask-start", noSpawn).note === "", "전달된 턴 → 검증 시작 통과(검증 요청에 한 줄 없음 — 기존 지도 동봉이 맡음)");
  // 실행기 상태 판정
  const base = { schema: "scout-auto-job-v1", id: "scout-zz-00000000" };
  ok(SA.jobView({ ...base, state: "running", pid: 2147483000, createdAt: new Date().toISOString() }).state === "failed", "실행 중인데 실행기 프로세스가 없음 → 실패로 판정");
  ok(SA.jobView({ ...base, state: "queued", createdAt: new Date(Date.now() - 5 * 60000).toISOString() }).state === "failed", "시작 기록만 있고 실행기가 안 떠 2분 넘음 → 실패로 판정");
  ok(SA.jobView({ ...base, state: "running", pid: process.pid, createdAt: new Date().toISOString() }).state === "running", "살아 있는 실행기 → 진행 중");
  ok(SA.cmdWait("scout-zz-11111111").code === 2 && SA.cmdWait("../evil").code === 2, "없는 작업·이상한 번호 → 찾지 못함");
}

console.log("[4b] [§13-7] 판정 요약 줄 · 목록 경로 대조 꼬리표(정찰이 쓴 번호·'(목록 밖)' 대신)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  fs.mkdirSync(path.join(r, "src"), { recursive: true }); fs.mkdirSync(path.join(r, "lib"), { recursive: true });
  fs.writeFileSync(path.join(r, "src", "b.ts"), "b\n"); fs.writeFileSync(path.join(r, "c.js"), "c\n"); fs.writeFileSync(path.join(r, "lib", "z.js"), "z\n");
  const map4 = "① 직접 영향 후보\n- #7 src/b.ts [high] 읽는 쪽\n- a.js [high] 씨앗 자신\n- c.js [high] 새로 찾음\n- ghost.js [high] 없는 파일 (목록 밖)\n⑤ 범위 밖\n- #1 lib/z.js — 불필요\n";
  const judge = { listed: 2, confirmed: 1, dropped: 1, unjudged: 0, outOfList: 1 };
  const ctx = newCtx("sess-j");
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n");
  const g = SA.gate(r, ctx, "stop", noSpawn);
  SA.runJobFile(SA.jobFileFor(g.jobId), { runScout: () => ({ ok: true, provider: "self", map: map4, rawStdout: map4, savedNote: "", pkgChars: 1, mapChars: 1, basis: null, listPaths: ["lib/z.js", "src/b.ts"], listSeeds: ["a.js"], judge }) });
  const job = JSON.parse(fs.readFileSync(SA.jobFileFor(g.jobId), "utf8"));
  ok(JSON.stringify(job.result.listPaths) === JSON.stringify(["lib/z.js", "src/b.ts"]) && JSON.stringify(job.result.listSeeds) === JSON.stringify(["a.js"]) && JSON.stringify(job.result.judge) === JSON.stringify(judge), "작업 기록에 목록 경로(목록 줄 순서)·씨앗·판정 수");
  // 씨앗은 수집기 씨앗(listSeeds)에서 — 수집기 기준(basis)이 없어도(비교 실패 등) 씨앗 자신을 '목록 밖'으로 붙이지 않음
  const jb = job;
  const lines = SA.formatHighItems(job.result.items, SA.listTagger(jb));
  ok(JSON.stringify(lines) === JSON.stringify(["- src/b.ts (기계 후보 #2) 읽는 쪽", "- a.js 씨앗 자신", "- c.js (목록 밖) 새로 찾음", "- ghost.js 없는 파일"]),
    "목록에 있으면 목록 순번(정찰이 쓴 #7 아님) · 씨앗은 꼬리표 없음 · 목록 밖은 실제 있는 파일만 · 정찰이 쓴 '(목록 밖)' 글자는 지움 — " + JSON.stringify(lines));
  const w = SA.cmdWait(g.jobId);
  ok(w.code === 0 && /^\[정찰 결과 · 참고용\] .* · 영향 높음 4건 · 기계 후보 2개 중 확인 1 · 뺌 1 · 목록 밖 1$/m.test(w.out), "머리 줄 끝에 판정 요약 — " + w.out.split("\n").find((l) => /정찰 결과/.test(l)));
  ok(/^- src\/b\.ts \(기계 후보 #2\) 읽는 쪽$/m.test(w.out) && /^- c\.js \(목록 밖\) 새로 찾음$/m.test(w.out), "실제 받기 글에도 대조 꼬리표");
  const tg = SA.listTagger(jb);
  ok(JSON.stringify(SA.formatHighItems([{ path: "src/b.ts", note: "공통 설명" }, { path: "c.js", note: "공통 설명" }, { path: "lib/z.js", note: "" }], tg)) === JSON.stringify(["- src/b.ts (기계 후보 #2) · c.js (목록 밖) — 공통 설명", "- lib/z.js (기계 후보 #1)"]), "같은 설명으로 묶인 줄·설명 없는 줄도 경로마다 꼬리표");
  ok(tg("b.ts") === "(기계 후보 #2)" && tg("../c.js") === "" && tg("C:/x/c.js") === "", "폴더 없는 이름은 목록·씨앗 안에서 하나로 풀리면 그 경로 · 저장소 밖 모양은 꼬리표 없음");
  // 되돌림 점검이 찾은 빈틈(2026-11-15) — 저장소 밖에 실제로 있는 파일을 가리켜도 '(목록 밖)'이 아님(저장소 파일이 아니므로)
  const outName = "outside-" + process.pid + "-" + Date.now() + ".js", outAbs = path.join(r, "..", outName);
  fs.writeFileSync(outAbs, "x\n");
  try { ok(tg("../" + outName) === "", "★저장소 밖에 실제로 있는 파일(../" + outName.slice(0, 14) + "…)도 '(목록 밖)' 꼬리표 없음"); } finally { try { fs.unlinkSync(outAbs); } catch { /* 무해 */ } }
  // 구현 검증 2회차 반례 ① — 한 줄에 경로가 여럿이면 경로마다 자기 자리 바로 뒤에 꼬리표
  const CLm = require(path.join(__dirname, "..", "bridge", "contract-lib.js"));
  const hm = CLm.extractMapHighlights("① 직접 영향 후보\n- #2 src/b.ts [high] calls lib/z.js and c.js", 30).map((x) => ({ path: x.path, note: x.note }));
  const fm = SA.formatHighItems(hm, tg);
  ok(JSON.stringify(fm) === JSON.stringify(["- src/b.ts (기계 후보 #2) calls lib/z.js (기계 후보 #1) and c.js (목록 밖)"]), "★한 줄의 경로 셋 모두 자기 자리 뒤에 꼬리표 — " + JSON.stringify(fm));
  // 반례 ② — 씨앗이 상한(2,000)을 넘으면 잘림 표시를 남기고 '(목록 밖)'을 붙이지 않음(뒤쪽 씨앗을 목록 밖으로 오인하지 않게)
  const manySeeds = Array.from({ length: 2000 }, (_, i) => "gen/s" + i + ".js").concat(["c.js"]); // 2,001번째 씨앗 = 실제 있는 c.js
  const g3 = (() => { const c3 = newCtx("sess-j3"); SA.markTurnStart(r, c3); fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n"); return SA.gate(r, c3, "stop", noSpawn); })();
  SA.runJobFile(SA.jobFileFor(g3.jobId), { runScout: () => ({ ok: true, provider: "self", map: map4, rawStdout: map4, savedNote: "", pkgChars: 1, mapChars: 1, basis: null, listPaths: ["lib/z.js", "src/b.ts"], listSeeds: manySeeds, judge }) });
  const job3 = JSON.parse(fs.readFileSync(SA.jobFileFor(g3.jobId), "utf8")); SA.cmdWait(g3.jobId); // 결과를 받아야 다음 차례가 새로 띄운다(못 건넨 결과부터 건넴 — D-2026-12-21-scout-last-stage)
  const tg3 = SA.listTagger(job3);
  ok(job3.result.listSeedsCut === true && job3.result.listSeeds.length === 2000 && tg3("c.js") === "" && tg3("src/b.ts") === "(기계 후보 #2)", "★씨앗 2,001개 → 잘림 표시 · 잘린 뒤쪽 씨앗(c.js)에 '(목록 밖)' 없음 · 목록 꼬리표는 그대로");
  ok(!("listSeedsCut" in job.result), "씨앗이 상한 안이면 잘림 표시 없음");
  // 구현 검증 3회차 반례 — 씨앗이 잘렸으면 폴더 없는 이름만으로 후보 번호를 확정하지 않음(잘린 뒤쪽에 같은 이름이 있을 수 있음)
  const seedsS = Array.from({ length: 2000 }, (_, i) => "gen/s" + i + ".js").concat(["src/shared.ts"]);
  const g4 = (() => { const c4 = newCtx("sess-j4"); SA.markTurnStart(r, c4); fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n"); return SA.gate(r, c4, "stop", noSpawn); })();
  SA.runJobFile(SA.jobFileFor(g4.jobId), { runScout: () => ({ ok: true, provider: "self", map: map4, rawStdout: map4, savedNote: "", pkgChars: 1, mapChars: 1, basis: null, listPaths: ["lib/shared.ts"], listSeeds: seedsS, judge: null }) });
  const tg4 = SA.listTagger(JSON.parse(fs.readFileSync(SA.jobFileFor(g4.jobId), "utf8"))); SA.cmdWait(g4.jobId);
  ok(tg4("shared.ts") === "" && tg4("lib/shared.ts") === "(기계 후보 #1)", "★씨앗이 잘린 결과: 이름만 'shared.ts' 는 꼬리표 없음 · 정확한 목록 경로는 번호 그대로");
  const tg5 = SA.listTagger({ target: r, result: { listPaths: ["lib/shared.ts"], listSeeds: ["a.js"] } });
  ok(tg5("shared.ts") === "(기계 후보 #1)", "정상: 씨앗을 다 알면 이름만으로도 하나로 풀릴 때 번호");
  // 반례 ③ — 깨진 받은 자료 기록은 카드 줄을 그리지 않음(빌드된 확장의 실제 함수로)
  const outExt = fs.readFileSync(path.join(__dirname, "..", "out", "extension.js"), "utf8");
  const s9 = outExt.indexOf("function scoutInputView("), e9 = outExt.indexOf("\nfunction ", s9 + 10);
  const siv = new Function("return (" + outExt.slice(s9, e9) + ");")();
  const good = { diffChars: 100000, sentChars: 20000, cut: true, newFiles: { withBody: 1 }, excluded: { binary: 20, checksum: 1, ignored: 0, toolCache: 0, harnessMap: 1175, sensitive: 0 }, machine: { shown: 20, total: 48 } }; // 실제 기록 모양(뺀 파일 여섯 칸 모두)
  ok(!!siv(good) && siv({ ...good, cut: undefined }) === undefined && siv({ ...good, cut: "true" }) === undefined && siv({ ...good, cut: false }) === undefined && siv({ ...good, sentChars: 200000 }) === undefined && !!siv({ ...good, diffChars: 20000, cut: false }) && siv({ ...good, diffChars: 20000, cut: true }) === undefined,
    "★잘림 표시 누락·문자열·관계 불일치(보낸>전체 · 잘림 표시와 글자 수 관계가 다름)면 줄 없음 · 맞으면 그림");
  ok(SA.listTagger({ ...job, result: { ...job.result, listPaths: undefined } }) === null && SA.listTagger(null) === null, "목록 기록이 없는 작업은 대조 없음(1차 동작 — 정찰이 쓴 표시를 옮김)");
  ok(SA.listTagger({ ...job, result: { ...job.result, listSeeds: undefined } }) === null, "★씨앗을 모르는 작업도 대조 없음 — 씨앗 자신을 '(목록 밖)'으로 잘못 붙이지 않음");
  const g2 = (() => { const c2 = newCtx("sess-j2"); SA.markTurnStart(r, c2); fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n"); return SA.gate(r, c2, "stop", noSpawn); })();
  SA.runJobFile(SA.jobFileFor(g2.jobId), { runScout: () => ({ ok: true, provider: "self", map: map4, rawStdout: map4, savedNote: "", pkgChars: 1, mapChars: 1, basis: null, listPaths: ["lib/z.js"], judge: null }) });
  const job2 = JSON.parse(fs.readFileSync(SA.jobFileFor(g2.jobId), "utf8"));
  ok(!("listPaths" in job2.result) && !("judge" in job2.result), "씨앗 없이 온 목록·판정 없는 결과는 기록 칸 없음(1차 동작)");
  ok(SA.judgeSummary({ listed: 2, confirmed: 2, dropped: 1, unjudged: 0, outOfList: 0 }) === "" && SA.judgeSummary({ listed: 0, confirmed: 0, dropped: 0, unjudged: 0, outOfList: 0 }) === "" && SA.judgeSummary(null) === "" && SA.judgeSummary({ listed: 3, confirmed: 1, dropped: 1, unjudged: 1, outOfList: 0 }) === " · 기계 후보 3개 중 확인 1 · 뺌 1 · 목록 밖 0 · 판정 없음 1", "판정 수가 맞지 않거나 없으면 요약 없음 · 판정 없음이 있으면 덧붙임");
  const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  ok(/row\(T\("받은 자료","Material received"\)/.test(ext) && /row\(T\("정찰 판정","Scout judgment"\)/.test(ext) && /input = scoutInputView\(m0\.input\); judge = scoutJudgeView\(m0\.judge\)/.test(ext), "정찰 카드: '받은 자료'·'정찰 판정' 줄(지도 메타 input·judge 를 모양 확인 뒤)");
}

console.log("[4c] [§13-9 · 목업 9판] 턴 끝 '기계 후보 상위' 묶음 · 정찰 실패·건너뜀 때 대신 전달");
{
  const P = Array.from({ length: 12 }, (_, i) => "src/f" + (i + 1) + ".js");
  const Ls = P.map((p, i) => "#" + (i + 1) + " " + p + " — 근거" + (i + 1));
  ok(JSON.stringify(SA.cleanListLines(P, Ls)) === JSON.stringify(Ls) && SA.cleanListLines(P, Ls.slice(1)) === null && SA.cleanListLines(P, Ls.map((l, i) => i === 3 ? l.replace("#4 ", "#9 ") : l)) === null && SA.cleanListLines([], []) === null, "목록 줄은 경로와 같은 수·같은 번호 순서일 때만(어긋나면 없음)");
  ok(SA.cleanListLines(P, Ls.map((l, i) => i === 2 ? "#3 src/f9.js — 근거9" : l)) === null && SA.cleanListLines(P, Ls.map((l, i) => i === 2 ? "#3 src/f3.jsx — 근거3" : l)) === null && !!SA.cleanListLines(P, Ls.map((l, i) => i === 2 ? "#3 (가림) — 근거3" : l)) && !!SA.cleanListLines(["x y.js"], ["#1 x y.js"]), "★줄에 보인 경로가 그 순번의 목록 경로가 아니면 없음(앞부분만 같은 경로도) · '(가림)'·공백 든 경로·근거 없는 줄은 맞음");
  // 덜기(#2) → 상위 10(#1·#3~#11) → 영향 높음과 같은 경로 빼기(#3 · 폴더 없는 이름 f5.js → src/f5.js)
  const r9 = { listPaths: P, listLines: Ls, listDropped: ["src/f2.js"], listSeeds: ["a.js"] };
  const ms = SA.machineSection(r9, [{ path: "src/f3.js" }, { path: "f5.js" }]);
  ok(JSON.stringify(ms) === JSON.stringify(["#1", "#4", "#6", "#7", "#8", "#9", "#10", "#11"].map((h) => { const n = +h.slice(1); return "- src/f" + n + ".js (기계 후보 #" + n + ") 근거" + n; })), "덜어 낸 상위 10 에서 영향 높음과 같은 경로를 뺌(이름만 적힌 f5.js 도 풀어서) — " + JSON.stringify(ms));
  ok(SA.machineSection({ ...r9, listSeedsCut: true }, [{ path: "f5.js" }]).some((l) => /src\/f5\.js/.test(l)), "씨앗이 잘린 작업은 이름만으로 풀지 않음(f5.js 는 빼지 않음)");
  ok(SA.machineSection({ listPaths: P }, []).length === 0 && SA.machineSection({ ...r9, listLines: Ls.slice(2) }, []).length === 0, "목록 줄 기록이 없거나 어긋난 작업(옛 작업)은 묶음 없음");
  ok(SA.machineLineOf("secrets/key.json", "#4 (가림) — 아는 연결(a.js)", 3) === "- (가림) (기계 후보 #4) 아는 연결(a.js)" && SA.machineLineOf("x y.js", "#2 x y.js", 1) === "- x y.js (기계 후보 #2)", "줄 모양: 민감 경로는 목록처럼 '(가림)' · 공백 든 경로 · 근거 없는 줄");
  const job9 = { id: "scout-m9", ws: os.tmpdir(), target: os.tmpdir(), arm: "self", result: { highCount: 1, items: [{ path: "src/f3.js", note: "src/f3.js [high] 확인" }], savedNote: "", ...r9 } };
  const rt = SA.resultText(job9, false);
  ok(/\n- src\/f3\.js .*확인\n기계 후보 상위 — 정찰이 '필요 없음'으로 뺀 것을 덜고 위에 나온 파일은 뺌\(근거는 기계 목록 그대로\):\n- src\/f1\.js \(기계 후보 #1\) 근거1\n/.test(rt) && /- src\/f11\.js \(기계 후보 #11\) 근거11\n함께 확인할/.test(rt) && !/src\/f12\.js|src\/f2\.js \(/.test(rt), "전달 글: 영향 높음 줄 아래 묶음 머리줄과 줄들 · 뺀 #2 와 상위 10 밖 #12 없음");
  ok(!/기계 후보 상위/.test(SA.resultText({ ...job9, result: { ...job9.result, listLines: undefined } }, false)), "옛 작업(목록 줄 없음)은 지금 글 그대로");
  // 대신 전달 — 목록 출처 셋 · 사유 글 · 나머지 수 · 기록 칸
  const pre = { listPaths: P, listLines: Ls };
  const fa = SA.fallbackNote("x", { pre }, "failed", "timeout");
  ok(fa && fa.text.split("\n")[0] === "[기계 후보 · 참고용] 정찰 결과를 받지 못해(시간 초과) 근거로 뽑은 후보 상위 10개를 판정 없이 보냅니다" && fa.text.split("\n").length === 12 && /\n나머지 2개는 이번 전달에 싣지 않았습니다\. 이 목록의 내용으로는 아무것도 막지 않습니다\.$/.test(fa.text) && JSON.stringify(fa.rec) === JSON.stringify({ fallback: { sent: 10, total: 12 } }), "실행기가 남긴 목록(pre)으로 상위 10 · 나머지 수 · 기록 칸");
  ok(SA.fallbackNote("x", { result: pre }, "cap", "").text.startsWith("[기계 후보 · 참고용] 정찰 결과를 받지 못해(결과를 받지 않은 채 안내 상한에 닿음)") && SA.fallbackNote("x", { pre }, "not-ready", "키 없음").text.startsWith("[기계 후보 · 참고용] 정찰 결과를 받지 못해(정찰 담당 준비 안 됨 — 키 없음)") && SA.fallbackNote("x", { pre }, "skip", "사유").text.startsWith("[기계 후보 · 참고용] 정찰을 건너뛰어 근거로 뽑은 후보 상위 10개"), "끝난 작업 결과의 목록 · 사유 글(상한·준비 안 됨·건너뜀)");
  let calls = [];
  const collect = (t, o) => { calls.push([t, o]); return { meta: { input: { machine: { paths: P.slice(0, 3), lines: Ls.slice(0, 3) } } } }; };
  const fc = SA.fallbackNote("repoX", null, "skip", "사유", { collectPackage: collect });
  ok(fc && calls.length === 1 && calls[0][0] === "repoX" && calls[0][1].noAttach === true && fc.rec.fallback.sent === 3 && !/나머지/.test(fc.text), "목록 기록이 없으면 그 자리에서 모음(관찰 일지 '동봉됨' 없이 · noAttach) · 3개뿐이면 나머지 줄 없음");
  ok(SA.fallbackNote("repoX", null, "skip", "사유", { collectPackage: () => null }) === null && SA.fallbackNote("repoX", null, "skip", "사유", { collectPackage: () => { throw new Error("x"); } }) === null, "모을 수 없거나 목록이 없으면 대신 전달 없음(지금처럼)");
  // 관문: 준비 안 됨 — 처음 마감할 때만 글에 붙고 기록에 fallback
  const rN = mkRepo(); writeContract(rN, { scoutMode: "on", scoutArm: "codex" });
  const cN = newCtx("sess-fb1"); SA.markTurnStart(rN, cN); fs.writeFileSync(path.join(rN, "a.js"), "module.exports = 81;\n");
  const gN = SA.gate(rN, cN, "stop", { spawnJob: () => {}, readiness: { ready: false, reason: "cli-missing", eff: "codex" }, collectPackage: collect });
  ok(/\[정찰 결과 없음\][^\n]*\n\[기계 후보 · 참고용\] 정찰 결과를 받지 못해\(정찰 담당 준비 안 됨 — 명령줄 없음\)/.test(gN.notice) && JSON.stringify(SA.readStats(rN).recent[0].fallback) === JSON.stringify({ sent: 3, total: 3 }) && SA.readTurn(cN).stage.fallback.sent === 3, "준비 안 됨 → 안내 아래 대신 전달 · 기록에 fallback");
  // 구현 검증 3회차 반례 — 턴 끝 훅은 '막기'일 때만 글을 전하므로, 턴 끝에서 대신 전달이 생기면 한 번 막아 보여 준다
  ok(gN.action === "hold" && gN.fallbackHold === true && gN.text.startsWith(gN.notice) && /이 안내로 다시 막지 않습니다/.test(gN.text), "★턴 끝(stop)의 대신 전달은 한 번 막아 글을 보여 줌(안내+목록+다시 안 막는다는 말)");
  const gN2 = SA.gate(rN, cN, "ask-start", { spawnJob: () => {}, readiness: { ready: false, reason: "cli-missing", eff: "codex" }, collectPackage: collect });
  ok(!/기계 후보 · 참고용/.test(String(gN2.notice || "")) && gN2.action === "pass" && SA.gate(rN, cN, "stop", { spawnJob: () => {}, readiness: { ready: false, reason: "cli-missing", eff: "codex" }, collectPackage: collect }).action === "pass", "이미 마감된 턴에는 다시 붙지 않고 턴 끝도 다시 막지 않음");
  // 검증 시작(ask-start)에서 생긴 대신 전달은 막지 않고 안내로(검증 시작은 안내를 화면에 찍음)
  const rA = mkRepo(); writeContract(rA, { scoutMode: "on", scoutArm: "codex" });
  const cA = newCtx("sess-fb1a"); SA.markTurnStart(rA, cA); fs.writeFileSync(path.join(rA, "a.js"), "module.exports = 811;\n");
  const gA = SA.gate(rA, cA, "ask-start", { spawnJob: () => {}, readiness: { ready: false, reason: "cli-missing", eff: "codex" }, collectPackage: collect });
  ok(gA.action === "pass" && /\[기계 후보 · 참고용\]/.test(gA.notice) && !gA.fallbackHold, "검증 시작의 대신 전달은 막지 않고 안내로");
  // 가림 — 목록 줄의 근거 글에 민감 범주 이름이 있으면 꾸러미처럼 생략(구현 검증 3회차 반례 token_CANARY)
  ok(SA.machineLineOf("src/a.js", "#1 src/a.js — 바뀐 이름(token_CANARY, okName)", 0) === "- src/a.js (기계 후보 #1) 바뀐 이름([민감 범주 — 이름 생략], okName)", "★전달 줄도 꾸러미와 같은 가림(근거 글의 민감 범주 이름 생략)");
  const fM = SA.fallbackNote("x", { pre: { listPaths: ["src/a.js"], listLines: ["#1 src/a.js — 바뀐 이름(token_CANARY)"] } }, "failed", "timeout");
  ok(fM && !/token_CANARY/.test(fM.text) && /\[민감 범주 — 이름 생략\]/.test(fM.text), "대신 전달 글도 같은 가림");
  const rtM = SA.resultText({ ...job9, result: { ...job9.result, listPaths: ["src/a.js"], listLines: ["#1 src/a.js — 바뀐 이름(token_CANARY)"], listDropped: [], items: [] } }, false);
  ok(!/token_CANARY/.test(rtM) && /- src\/a\.js \(기계 후보 #1\) 바뀐 이름\(\[민감 범주 — 이름 생략\]\)/.test(rtM), "턴 끝 묶음도 같은 가림");
  // 관문: 실패 — 실행기가 남긴 목록으로
  const rF = mkRepo(); writeContract(rF, { scoutMode: "on" });
  const cF = newCtx("sess-fb2"); SA.markTurnStart(rF, cF); fs.writeFileSync(path.join(rF, "a.js"), "module.exports = 82;\n");
  const g0 = SA.gate(rF, cF, "stop", noSpawn); const jfF = SA.jobFileFor(g0.jobId); const jF = JSON.parse(fs.readFileSync(jfF, "utf8"));
  fs.writeFileSync(jfF, JSON.stringify({ ...jF, state: "failed", finishedAt: new Date().toISOString(), error: { key: "timeout", detail: "" }, pre }));
  const gF = SA.gate(rF, cF, "stop", { ...noSpawn, collectPackage: () => { throw new Error("부르면 안 됨"); } });
  ok(/\n\[기계 후보 · 참고용\] 정찰 결과를 받지 못해\(시간 초과\) 근거로 뽑은 후보 상위 10개/.test(gF.notice) && SA.readStats(rF).recent[0].kind === "failed" && SA.readStats(rF).recent[0].fallback.sent === 10, "실패 → 실행기가 남긴 목록으로 대신 전달(그 자리 수집 없음)");
  // 결과 받기의 실패 — 단계가 열려 있을 때만
  const rW = mkRepo(); writeContract(rW, { scoutMode: "on" });
  const cW = newCtx("sess-fb3"); SA.markTurnStart(rW, cW); fs.writeFileSync(path.join(rW, "a.js"), "module.exports = 83;\n");
  const gW = SA.gate(rW, cW, "stop", noSpawn); const jfW = SA.jobFileFor(gW.jobId); const jW = JSON.parse(fs.readFileSync(jfW, "utf8"));
  fs.writeFileSync(jfW, JSON.stringify({ ...jW, state: "failed", finishedAt: new Date().toISOString(), error: { key: "call-failed", detail: "" }, pre }));
  const w1 = SA.cmdWait(gW.jobId), w2 = SA.cmdWait(gW.jobId);
  ok(w1.code === 1 && /\n\[기계 후보 · 참고용\] 정찰 결과를 받지 못해\(정찰 담당 호출 실패\)/.test(w1.out) && !/기계 후보 · 참고용/.test(w2.out), "결과 받기의 실패 → 처음 마감할 때만 대신 전달(두 번째는 없음)");
  // 실행기: 꾸러미를 모은 직후 목록을 먼저 남기고(실행 중) · 실패해도 남김 · 성공이면 목록 줄·뺀 경로
  const rR = mkRepo(); writeContract(rR, { scoutMode: "on" });
  const cR = newCtx("sess-fb4"); SA.markTurnStart(rR, cR); fs.writeFileSync(path.join(rR, "a.js"), "module.exports = 84;\n");
  const gR = SA.gate(rR, cR, "stop", noSpawn); const jfR = SA.jobFileFor(gR.jobId);
  let mid = null;
  SA.runJobFile(jfR, { runScout: (t, a, o) => { o.onPackage({ meta: { input: { machine: { paths: P, lines: Ls } } } }); mid = JSON.parse(fs.readFileSync(jfR, "utf8")); return { ok: false, error: { key: "call-failed", detail: "x" } }; } });
  const endR = JSON.parse(fs.readFileSync(jfR, "utf8"));
  ok(mid && mid.state === "running" && mid.pre && mid.pre.listPaths.length === 12 && endR.state === "failed" && endR.pre && endR.pre.listLines.length === 12, "실행기: 꾸러미 직후 목록(pre)을 먼저 기록 · 실패로 끝나도 남음");
  const cR2 = newCtx("sess-fb5"); SA.markTurnStart(rR, cR2); fs.writeFileSync(path.join(rR, "a.js"), "module.exports = 85;\n");
  const gR2 = SA.gate(rR, cR2, "stop", noSpawn); const jfR2 = SA.jobFileFor(gR2.jobId);
  SA.runJobFile(jfR2, { runScout: () => ({ ok: true, provider: "self", map: "① 직접\n- src/f3.js [high] 확인", rawStdout: "① 직접\n- src/f3.js [high] 확인", savedNote: "", pkgChars: 1, mapChars: 1, basis: null, listPaths: P, listSeeds: ["a.js"], listLines: Ls, listDropped: ["src/f2.js", "not/in/list.js"], judge: { listed: 12, confirmed: 1, dropped: 1, unjudged: 10, outOfList: 0 } }) });
  const okR = JSON.parse(fs.readFileSync(jfR2, "utf8")).result; SA.cmdWait(gR2.jobId);
  ok(okR.listLines.length === 12 && JSON.stringify(okR.listDropped) === JSON.stringify(["src/f2.js"]), "성공 결과에 목록 줄·뺀 경로(목록에 없는 경로는 버림)");
  ok(!("listLines" in (SA.runJobFile.length >= 0 ? (() => { const cR3 = newCtx("sess-fb6"); SA.markTurnStart(rR, cR3); fs.writeFileSync(path.join(rR, "a.js"), "module.exports = 86;\n"); const g3 = SA.gate(rR, cR3, "stop", noSpawn); const f3 = SA.jobFileFor(g3.jobId); SA.runJobFile(f3, { runScout: () => ({ ok: true, provider: "self", map: "x", rawStdout: "x", savedNote: "", pkgChars: 1, mapChars: 1, basis: null, listPaths: P, listSeeds: ["a.js"], listLines: Ls.slice(1), listDropped: [], judge: null }) }); return JSON.parse(fs.readFileSync(f3, "utf8")).result; })() : {})), "목록 줄이 경로와 어긋나면 기록하지 않음");
  // 건너뛰기 — 실제 저장소에서 그 자리 수집(바뀐 이름을 쓰는 b.js 가 기계 후보 #1)
  const rS = mkRepo(); writeContract(rS, { scoutMode: "on" });
  fs.writeFileSync(path.join(rS, "b.js"), "const v = require('./a').skipTokenName;\n"); git(rS, ["add", "-A"]); git(rS, ["commit", "-q", "-m", "b"]);
  const sidS = "sess-fbskip", ancS = "ancfbs" + (++seq);
  process.env.CLAUDE_CODE_SESSION_ID = sidS;
  fs.mkdirSync(path.join(tmpHome, "active"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "active", sidS + ".json"), JSON.stringify({ claudeSession: sidS, ts: new Date().toISOString(), constraintAnchor: ancS, constraintSourceHash: "h1", workspace: rS }));
  const cS = { provider: "claude", sessionId: sidS, turnAnchor: ancS };
  SA.markTurnStart(rS, cS);
  fs.writeFileSync(path.join(rS, "a.js"), "module.exports.skipTokenName = 1;\n");
  const skS = SA.cmdSkip("이름 하나만 바꿈");
  delete process.env.CLAUDE_CODE_SESSION_ID;
  ok(skS.code === 0 && /^\[정찰 건너뜀\][^\n]*\n\[기계 후보 · 참고용\] 정찰을 건너뛰어 근거로 뽑은 후보 상위 1개를 판정 없이 보냅니다\n- b\.js \(기계 후보 #1\) 바뀐 이름\(skipTokenName\)/.test(skS.out) && SA.readStats(rS).recent[0].fallback.sent === 1, "건너뛰기 → 실제 저장소에서 그 자리 수집으로 대신 전달 · 기록 — " + skS.out.split("\n").slice(1, 3).join(" / "));
  const extS = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  ok(/fbT9=fb9\?Date\.parse\(fb9\.ts\):NaN, fbNew9=!!\(fb9&&fb9\.kind!=="delivered"&&fb9\.fallback&&Number\.isFinite\(fbT9\)&&\(!lt\|\|fbT9>Date\.parse\(lt\.ts\)\)\)/.test(extS) && /T\(" — 기계 후보 "\+fb9\.fallback\.total\+"개를 판정 없이 상위 "\+fb9\.fallback\.sent\+"개만 전달함"/.test(extS) && /if\(jd && !fbNew9\)/.test(extS), "카드: 가장 최근 정찰 턴이 대신 전달이고 마지막 지도보다 새것이면 '정찰 판정' 줄을 그 사실로(목업 9판 ③)");
}

console.log("[5] 건너뛰기");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const sid = "sess-skip";
  const anc = "ancskip" + (++seq);
  process.env.CLAUDE_CODE_SESSION_ID = sid;
  fs.mkdirSync(path.join(tmpHome, "active"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: anc, constraintSourceHash: "h1", workspace: r }));
  const ctx = { provider: "claude", sessionId: sid, turnAnchor: anc };
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "// 주석 한 줄\nmodule.exports = 1;\n");
  const before = SA.readStats(r).consecutiveMiss;
  const shortR = SA.cmdSkip("짧음");
  ok(shortR.code === 2 && SA.readTurn(ctx).stage === null, "4자 미만 사유 → 거부·기록 안 함");
  const sk = SA.cmdSkip("주석 한 줄 수정");
  ok(sk.code === 0 && /^\[정찰 건너뜀\]/.test(sk.out) && SA.readTurn(ctx).stage.by === "skip" && SA.readTurn(ctx).stage.reason === "주석 한 줄 수정", "사유를 남긴 건너뛰기 → 단계 마감");
  ok(SA.readStats(r).consecutiveMiss === before && SA.readStats(r).recent[0].kind === "skip", "건너뛰기는 결과 없음에 안 셈(따로 보임)");
  const g = SA.gate(r, ctx, "ask-start", noSpawn);
  ok(g.action === "pass" && /^\[정찰 건너뜀\]/.test(g.note) && /주석 한 줄 수정/.test(g.note) && /사유가 실제 변경과 맞는지/.test(g.note), "다음 검증 요청에 사유 한 줄(검증 담당이 사유를 봄)");
  // 시작된 정찰은 건너뛸 수 없음
  const anc2 = "ancskip" + (++seq);
  fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: anc2, constraintSourceHash: "h2", workspace: r }));
  const ctx2 = { provider: "claude", sessionId: sid, turnAnchor: anc2 };
  SA.markTurnStart(r, ctx2);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 77;\n");
  SA.gate(r, ctx2, "ask-start", noSpawn);
  const sk2 = SA.cmdSkip("이미 시작된 정찰 건너뛰기 시도");
  ok(sk2.code === 3 && /이미 정찰/.test(sk2.out) && !SA.readTurn(ctx2).stage, "정찰이 이미 시작됐으면 건너뛰기 거부(결과를 받으라고 안내)");
  // 실행했다가 실패한 정찰을 건너뛰기로 바꾸려 함 → 실패로 마감(구현 검증 1회차 blocker ④)
  const jid2 = SA.readTurn(ctx2).jobId; const jf2 = SA.jobFileFor(jid2); const jj2 = JSON.parse(fs.readFileSync(jf2, "utf8"));
  fs.writeFileSync(jf2, JSON.stringify({ ...jj2, state: "failed", finishedAt: new Date().toISOString(), error: { key: "call-failed", detail: "" } }));
  const missBefore = SA.readStats(r).consecutiveMiss;
  const sk3 = SA.cmdSkip("실패한 정찰을 건너뛰기로 바꾸기 시도");
  ok(sk3.code === 3 && /실패로 마감/.test(sk3.out) && SA.readTurn(ctx2).stage.by === "failed" && SA.readStats(r).consecutiveMiss === missBefore + 1, "실패한 정찰은 건너뛰기 거부 → 실패로 마감(결과 없음 1번)");
  delete process.env.CLAUDE_CODE_SESSION_ID;
  ok(SA.cmdSkip("턴 기록 없는 곳에서 실행").code === 3, "턴 문맥이 없으면(구현 대화 밖) 기록하지 않음");
}

console.log("[6] 준비 안 됨");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on", scoutArm: "codex" });
  const ctx = newCtx("sess-nr");
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 8;\n");
  let spawned = 0;
  const g = SA.gate(r, ctx, "stop", { spawnJob: () => { spawned++; }, readiness: { ready: false, reason: "cli-missing", cli: "codex", eff: "codex" } });
  ok(g.action === "pass" && spawned === 0 && /준비되지 않아/.test(g.notice) && /\[정찰 결과 없음\]/.test(g.note), "담당 준비 안 됨 → 막지 않고 정찰 안 띄움 · 안내 + 검증 요청 한 줄");
  ok(SA.readTurn(ctx).stage.by === "not-ready" && SA.readStats(r).consecutiveMiss === 1, "준비 안 됨=결과 없음 1번(L-4)");
}

console.log("[6b] 담당 일시 거절 — 새로 부르지 않음 · '결과 없음'으로 세지 않음 · 대기가 아니면 띄움(이미 띄운 작업 따라가기는 배선 시험 provider-state [18])");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on", scoutArm: "codex" });
  const ctx = newCtx("sess-pw");
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 9;\n");
  let spawned = 0;
  const g = SA.gate(r, ctx, "stop", { spawnJob: () => { spawned++; }, readiness: { ready: true, eff: "codex" }, providerGate: (arm) => ({ wait: arm === "codex", nextTryAt: "2099-01-01T03:04:00.000Z" }) });
  ok(g.action === "pass" && spawned === 0 && /잠시 거절 중/.test(g.notice) && /\[정찰 결과 없음\]/.test(g.note) && /잠시 거절 중이라 부르지 않음/.test(g.note), "담당 일시 거절 → 막지 않고 정찰 안 띄움 · 안내 + 검증 요청 한 줄");
  ok(SA.readTurn(ctx).stage.by === "provider-wait" && SA.readStats(r).consecutiveMiss === 0, "'담당 일시 거절' 갈래로 마감 · 결과 없음으로 세지 않음(한도 중 실패 수 쌓기 없음)");
  const ctx2 = newCtx("sess-pw2");
  SA.markTurnStart(r, ctx2);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 10;\n");
  let spawned2 = 0;
  SA.gate(r, ctx2, "stop", { spawnJob: () => { spawned2++; }, readiness: { ready: true, eff: "codex" }, providerGate: () => ({ wait: false }) });
  ok(spawned2 === 1, "대기가 아니면 지금처럼 띄움");
}

console.log("[7] 검증 증명 결속");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const ctx = newCtx("sess-pf");
  SA.markTurnStart(r, ctx);
  const pf = path.join(tmpHome, "proofs", "sess-pf.json");
  fs.mkdirSync(path.dirname(pf), { recursive: true });
  fs.mkdirSync(path.join(tmpHome, "ask-jobs"), { recursive: true });
  const early = "ask-aaaa1-0123456789", late = "ask-aaaa2-9876543210";
  fs.writeFileSync(path.join(tmpHome, "ask-jobs", early + ".json"), JSON.stringify({ id: early, createdAt: new Date(Date.now() - 60000).toISOString() }));
  fs.writeFileSync(pf, JSON.stringify({ status: "success", jobId: early, ts: new Date().toISOString() }));
  ok(SA.proofPredatesStage(ctx, pf) === false, "정찰 단계가 열린 적 없는 턴 → 결속 조건 없음");
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 4;\n");
  SA.closeStage(ctx, "skip", { reason: "시험용 건너뛰기" });
  ok(SA.proofPredatesStage(ctx, pf) === true, "정찰 단계 마감 전에 시작한 검증 → 이 턴의 증명으로 불인정(§5-2)");
  fs.writeFileSync(path.join(tmpHome, "ask-jobs", late + ".json"), JSON.stringify({ id: late, createdAt: new Date(Date.now() + 60000).toISOString() }));
  fs.writeFileSync(pf, JSON.stringify({ status: "success", jobId: late, ts: new Date(Date.now() + 120000).toISOString() }));
  ok(SA.proofPredatesStage(ctx, pf) === false, "마감 뒤에 시작한 검증 → 인정");
  // Claude 실제 증명 모양(v1 — askJobId · startedAt · 구현 검증 1회차 blocker ②)
  fs.writeFileSync(pf, JSON.stringify({ v: 1, status: "success", askJobId: early, startedAt: new Date(Date.now() - 60000).toISOString(), ts: new Date(Date.now() + 120000).toISOString() }));
  ok(SA.proofPredatesStage(ctx, pf) === true, "v1 증명(askJobId) — 마감 전에 시작했으면 마감 뒤에 끝났어도 불인정(완료 시각으로 대신하지 않음)");
  fs.writeFileSync(pf, JSON.stringify({ v: 1, status: "success", startedAt: new Date(Date.now() + 60000).toISOString(), ts: new Date(Date.now() + 120000).toISOString() }));
  ok(SA.proofPredatesStage(ctx, pf) === false, "직접 ask 증명(startedAt) — 마감 뒤 시작=인정");
  fs.writeFileSync(pf, JSON.stringify({ v: 1, status: "success", ts: new Date(Date.now() + 120000).toISOString() }));
  ok(SA.proofPredatesStage(ctx, pf) === true, "시작 정보 없는 옛 증명 → 정찰 단계가 있었던 턴에선 불인정(다시 검증)");
  // 실제 증명 작성 함수(writeProof v1)를 Claude 내구 작업 환경으로 실행(구현 검증 2회차 f-57446eb8 — 필드를 손으로 만든 시험만으로는 못 잡음)
  {
    const BR = require(path.join(ROOT, "bridge", "codex-bridge.js"));
    const wsP = mkRepo(); writeContract(wsP, { harnessMode: "claude-codex", scoutMode: "on" });
    const jobId = "ask-wpclc-0123456789";
    const createdAt = new Date(Date.now() - 90000).toISOString();
    const jobFile = path.join(tmpHome, "ask-jobs", jobId + ".json");
    fs.writeFileSync(jobFile, JSON.stringify({ schema: "ask-job-v1", id: jobId, state: "running", workspace: wsP, harnessMode: "claude-codex", createdAt }));
    const keep = { f: process.env.CODEX_BRIDGE_JOB_PROMPT_FILE, i: process.env.CODEX_BRIDGE_ASK_JOB_ID, s: process.env.CLAUDE_CODE_SESSION_ID };
    process.env.CLAUDE_CODE_SESSION_ID = "sess-wp";
    process.env.CODEX_BRIDGE_JOB_PROMPT_FILE = jobFile; process.env.CODEX_BRIDGE_ASK_JOB_ID = jobId;
    BR.writeProof("codex-sess", "답변", wsP);
    const p1 = JSON.parse(fs.readFileSync(path.join(tmpHome, "proofs", "sess-wp.json"), "utf8"));
    ok(p1.v === 1 && p1.askJobId === jobId && p1.startedAt === createdAt && !("jobId" in p1), "실제 writeProof(Claude 내구 작업): askJobId=작업 번호 · startedAt=작업 만든 시각(서고 캐시가 읽는 jobId 이름은 안 씀)");
    process.env.CODEX_BRIDGE_ASK_JOB_ID = "ask-wpbad-9999999999"; // 정본 아닌 작업 환경
    BR.writeProof("codex-sess", "답변", wsP);
    const p2 = JSON.parse(fs.readFileSync(path.join(tmpHome, "proofs", "sess-wp.json"), "utf8"));
    ok(p2.askJobId === "ask-wpbad-9999999999" && !("startedAt" in p2), "작업 환경이 정본이 아니면 시작 시각을 쓰지 않고 작업 번호만 남김(직접 ask 의 증명처럼 보이지 않게 — 정찰 단계 있는 턴과 종료 검사 모두 불인정 쪽)");
    delete process.env.CODEX_BRIDGE_JOB_PROMPT_FILE; delete process.env.CODEX_BRIDGE_ASK_JOB_ID;
    BR.writeProof("codex-sess", "답변", wsP);
    const p3 = JSON.parse(fs.readFileSync(path.join(tmpHome, "proofs", "sess-wp.json"), "utf8"));
    ok(!("askJobId" in p3) && typeof p3.startedAt === "string" && Number.isFinite(Date.parse(p3.startedAt)), "직접 ask(작업 환경 없음) → 시작 시각만");
    if (keep.f !== undefined) process.env.CODEX_BRIDGE_JOB_PROMPT_FILE = keep.f; if (keep.i !== undefined) process.env.CODEX_BRIDGE_ASK_JOB_ID = keep.i;
    if (keep.s !== undefined) process.env.CLAUDE_CODE_SESSION_ID = keep.s; else delete process.env.CLAUDE_CODE_SESSION_ID;
    const brSrc = fs.readFileSync(path.join(ROOT, "bridge", "codex-bridge.js"), "utf8");
    ok(/async function cmdAsk\(rest\) \{\n  askStartedAtIso = nowIso\(\);/.test(brSrc), "직접 ask 시작 시각은 cmdAsk 첫 줄에서 잡음");
  }
}

console.log("[8] Stop 훅 실제 실행(verify-guard)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on", verifyMode: "off" });
  const sid = "sess-vg";
  const anc = "ancvg" + (++seq);
  fs.mkdirSync(path.join(tmpHome, "active"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: anc, constraintSourceHash: "h", workspace: r }));
  const ctx = { provider: "claude", sessionId: sid, turnAnchor: anc };
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 6;\n");
  // 실제 정찰을 띄우지 않도록 '살아 있는 실행 중 작업'을 미리 묶어 둔다
  const jid = "scout-vg-0000aaaa";
  fs.mkdirSync(SA.JOBS_DIR, { recursive: true });
  fs.writeFileSync(SA.jobFileFor(jid), JSON.stringify({ schema: "scout-auto-job-v1", id: jid, ws: r, target: r, arm: "self", turn: ctx, state: "running", pid: process.pid, createdAt: new Date().toISOString() }));
  const tf = SA.turnFileFor("claude", sid); const t0 = JSON.parse(fs.readFileSync(tf, "utf8")); fs.writeFileSync(tf, JSON.stringify({ ...t0, jobId: jid }));
  const tx = path.join(tmpHome, "tx.jsonl");
  fs.writeFileSync(tx, JSON.stringify({ type: "user", message: { role: "user", content: "고쳐 줘" }, timestamp: new Date(Date.now() - 1000).toISOString(), sessionId: sid }) + "\n");
  const env = { ...process.env, CODEX_BRIDGE_HOME: tmpHome, CLAUDE_PROJECT_DIR: r, CLAUDE_CODE_SESSION_ID: sid };
  const runVG = () => cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "verify-guard.js")], { input: JSON.stringify({ session_id: sid, transcript_path: tx, cwd: r }), encoding: "utf8", env, windowsHide: true, timeout: 60000 });
  let v = runVG();
  let out = null; try { out = JSON.parse(v.stdout); } catch { out = null; }
  ok(out && out.decision === "block" && /^\[정찰 진행 중\]/.test(out.reason) && /scout wait scout-vg-0000aaaa/.test(out.reason), "검증 꺼짐이어도 정찰 단계가 열려 있으면 턴 끝을 막고 결과 받기 안내(§5-2 Stop 경로)");
  ok(SA.readTurn(ctx).holds === 1, "막은 횟수 1 기록");
  SA.closeStage(ctx, "delivered", { arm: "self", jobId: jid, highCount: 0 });
  v = runVG();
  ok(!/"decision"\s*:\s*"block"/.test(v.stdout || ""), "정찰 단계가 끝난 턴(검증 꺼짐) → 통과");
}

console.log("[8a] [§13-9] Stop 훅 실제 실행 — 실패한 정찰의 대신 전달이 '막기'로 구현 담당에게 감(구현 검증 3회차 반례)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on", verifyMode: "off" });
  const sid = "sess-vgfb", anc = "ancvgfb" + (++seq);
  fs.mkdirSync(path.join(tmpHome, "active"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: anc, constraintSourceHash: "h", workspace: r }));
  const ctx = { provider: "claude", sessionId: sid, turnAnchor: anc };
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 66;\n");
  // 실행기가 꾸러미 직후 목록을 남긴 뒤 시간 초과로 실패한 작업
  const jid = "scout-vgfb-0000bbbb";
  fs.mkdirSync(SA.JOBS_DIR, { recursive: true });
  fs.writeFileSync(SA.jobFileFor(jid), JSON.stringify({ schema: "scout-auto-job-v1", id: jid, ws: r, target: r, arm: "self", turn: ctx, state: "failed", createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(), error: { key: "timeout", detail: "" }, pre: { listPaths: ["lib/one.js"], listLines: ["#1 lib/one.js — 바뀐 이름(alphaName)"] } }));
  const tf = SA.turnFileFor("claude", sid); const t0 = JSON.parse(fs.readFileSync(tf, "utf8")); fs.writeFileSync(tf, JSON.stringify({ ...t0, jobId: jid }));
  const tx = path.join(tmpHome, "txfb.jsonl");
  fs.writeFileSync(tx, JSON.stringify({ type: "user", message: { role: "user", content: "고쳐 줘" }, timestamp: new Date(Date.now() - 1000).toISOString(), sessionId: sid }) + "\n");
  const env = { ...process.env, CODEX_BRIDGE_HOME: tmpHome, CLAUDE_PROJECT_DIR: r, CLAUDE_CODE_SESSION_ID: sid };
  const runVG = () => cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "verify-guard.js")], { input: JSON.stringify({ session_id: sid, transcript_path: tx, cwd: r }), encoding: "utf8", env, windowsHide: true, timeout: 60000 });
  let v = runVG(); let out = null; try { out = JSON.parse(v.stdout); } catch { out = null; }
  ok(out && out.decision === "block" && /^\[정찰 결과 없음\]/.test(out.reason) && /\n\[기계 후보 · 참고용\] 정찰 결과를 받지 못해\(시간 초과\) 근거로 뽑은 후보 상위 1개를 판정 없이 보냅니다\n- lib\/one\.js \(기계 후보 #1\) 바뀐 이름\(alphaName\)/.test(out.reason), "★실제 Claude 턴 끝 훅: 대신 전달 글이 막기 이유로 구현 담당에게 감");
  ok(SA.readStats(r).recent[0].fallback && SA.readStats(r).recent[0].fallback.sent === 1, "기록의 '전달함'과 실제 전달이 같음");
  v = runVG();
  ok(!/"decision"\s*:\s*"block"/.test(v.stdout || ""), "다음 턴 끝은 다시 막지 않음(단계 마감됨 · 검증 꺼짐)");
}

console.log("[8b] Stop 훅 실제 실행 — 정찰 단계 마감 전에 시작한 검증은 통과 증명으로 인정하지 않음(§5-2)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on", verifyMode: "always" });
  const sid = "sess-vgp";
  const anc = "ancvgp" + (++seq);
  fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: anc, constraintSourceHash: "h", workspace: r }));
  const ctx = { provider: "claude", sessionId: sid, turnAnchor: anc };
  const tx = path.join(tmpHome, "tx-vgp.jsonl");
  fs.writeFileSync(tx, JSON.stringify({ type: "user", message: { role: "user", content: "고쳐 줘" }, timestamp: new Date(Date.now() - 5000).toISOString(), sessionId: sid }) + "\n");
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 21;\n");
  SA.closeStage(ctx, "skip", { reason: "시험용 건너뛰기" }); // 정찰 단계 마감 시각 = 지금
  const askEarly = "ask-vgp01-0123456789", askLate = "ask-vgp02-9876543210";
  fs.mkdirSync(path.join(tmpHome, "ask-jobs"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "ask-jobs", askEarly + ".json"), JSON.stringify({ id: askEarly, state: "succeeded", createdAt: new Date(Date.now() - 3000).toISOString() }));
  fs.writeFileSync(path.join(tmpHome, "ask-jobs", askLate + ".json"), JSON.stringify({ id: askLate, state: "succeeded", createdAt: new Date(Date.now() + 30000).toISOString() }));
  const proof = (jobId) => fs.writeFileSync(path.join(tmpHome, "proofs", sid + ".json"), JSON.stringify({ v: 1, status: "success", exit: 0, answerChars: 120, ts: new Date(Date.now() + 60000).toISOString(), askJobId: jobId, startedAt: JSON.parse(fs.readFileSync(path.join(tmpHome, "ask-jobs", jobId + ".json"), "utf8")).createdAt })); // 실제 v1 증명 모양
  const env = { ...process.env, CODEX_BRIDGE_HOME: tmpHome, CLAUDE_PROJECT_DIR: r, CLAUDE_CODE_SESSION_ID: sid };
  const runVG = () => cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "verify-guard.js")], { input: JSON.stringify({ session_id: sid, transcript_path: tx, cwd: r }), encoding: "utf8", env, windowsHide: true, timeout: 60000 });
  proof(askLate);
  let v = runVG();
  ok(!/"decision"\s*:\s*"block"/.test(v.stdout || ""), "(대조) 정찰 단계 마감 뒤 시작한 검증의 통과 증명 → 통과" + (/"decision"/.test(v.stdout || "") ? " ← " + String(v.stdout).slice(0, 160) : ""));
  try { fs.rmSync(path.join(tmpHome, "verify-attempts"), { recursive: true, force: true }); } catch { /* */ }
  proof(askEarly);
  v = runVG();
  let out = null; try { out = JSON.parse(v.stdout); } catch { out = null; }
  ok(out && out.decision === "block" && /검증 모드:always/.test(out.reason), "정찰 단계 마감 전에 시작한 검증의 증명 → 이 턴의 통과로 인정 안 함(다시 검증하라는 기존 안내)");
}

console.log("[8c] Codex 구현 담당 턴 끝 훅 실제 실행(§5-8 — 같은 관문)");
{
  const r = mkRepo();
  fs.mkdirSync(path.dirname(CL.contractFileFor(r, "ko")), { recursive: true });
  fs.writeFileSync(CL.contractFileFor(r, "ko"), JSON.stringify({ workspace: r, harnessMode: "codex-codex", codexVerifyMode: "off", scoutMode: "on" }));
  const sid = "dddddddd-0000-1111-2222-" + String(Date.now()).slice(-12).padStart(12, "0");
  const anc = "turn-cc-" + (++seq);
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "scout-auto-codexhome-")); fs.mkdirSync(path.join(codexHome, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "links.json"), JSON.stringify({ roleRevision: 1, byWorkspace: { [CL.normWs(r)]: { workspace: r, implementerSession: sid, implementerRevision: 1, implementerEventAt: Date.now() - 2000 } } }));
  fs.mkdirSync(path.join(tmpHome, "codex-turns"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "codex-turns", sid + ".json"), JSON.stringify({ schema: "codex-turn-v1", turnId: anc, workspace: r, startedAt: Date.now() - 1000, lastActionAt: 0, modified: false, permissionMode: "default" }));
  fs.mkdirSync(path.join(tmpHome, "codex-active"), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, "codex-active", sid.replace(/[^a-zA-Z0-9_-]/g, "") + ".json"), JSON.stringify({ session: sid, workspace: r, turnId: anc, constraintAnchor: anc, constraintSourceHash: "h" }));
  const ctx = { provider: "codex", sessionId: sid, turnAnchor: anc };
  ok(SA.markTurnStart(r, ctx) === true, "Codex 턴 시작 지문(같은 함수)");
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 31;\n");
  const jid = "scout-cc-0000cccc";
  fs.writeFileSync(SA.jobFileFor(jid), JSON.stringify({ schema: "scout-auto-job-v1", id: jid, ws: r, target: r, arm: "codex", turn: ctx, state: "running", pid: process.pid, createdAt: new Date().toISOString() }));
  const tf = SA.turnFileFor("codex", sid); const t0 = JSON.parse(fs.readFileSync(tf, "utf8")); fs.writeFileSync(tf, JSON.stringify({ ...t0, jobId: jid }));
  const c = cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "codex-hook.js")], { input: JSON.stringify({ hook_event_name: "Stop", session_id: sid, turn_id: anc, cwd: r, permission_mode: "default" }), encoding: "utf8", env: { ...process.env, CODEX_BRIDGE_HOME: tmpHome, CODEX_HOME: codexHome }, windowsHide: true, timeout: 60000 });
  ok(c.status === 0 && /"decision":"block"/.test(c.stdout) && /\[정찰 진행 중\]/.test(c.stdout) && /scout wait scout-cc-0000cccc/.test(c.stdout), "Codex 턴 끝: 정찰 단계가 열려 있으면 막고 결과 받기 안내(검증 꺼짐이어도)" + (/정찰 진행 중/.test(c.stdout) ? "" : " ← " + String(c.stdout).slice(0, 200) + String(c.stderr).slice(0, 200)));
}

console.log("[9] ask-start 실제 실행(정찰 먼저 = 검증 시작 안 함)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on", verifyMode: "always" });
  const sid = "sess-as";
  const anc = "ancas" + (++seq);
  fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: anc, constraintSourceHash: "h", workspace: r }));
  const ctx = { provider: "claude", sessionId: sid, turnAnchor: anc };
  SA.markTurnStart(r, ctx);
  fs.writeFileSync(path.join(r, "a.js"), "module.exports = 11;\n");
  const jid = "scout-as-0000bbbb";
  fs.writeFileSync(SA.jobFileFor(jid), JSON.stringify({ schema: "scout-auto-job-v1", id: jid, ws: r, target: r, arm: "self", turn: ctx, state: "running", pid: process.pid, createdAt: new Date().toISOString() }));
  const tf = SA.turnFileFor("claude", sid); const t0 = JSON.parse(fs.readFileSync(tf, "utf8")); fs.writeFileSync(tf, JSON.stringify({ ...t0, jobId: jid }));
  const jobsBefore = (() => { try { return fs.readdirSync(path.join(tmpHome, "ask-jobs")).length; } catch { return 0; } })();
  const a = cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "codex-bridge.js"), "ask-start", "--allow-new", "[목표] 시험"], { cwd: r, encoding: "utf8", env: { ...process.env, CODEX_BRIDGE_HOME: tmpHome, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_PROJECT_DIR: r }, windowsHide: true, timeout: 60000 });
  const jobsAfter = (() => { try { return fs.readdirSync(path.join(tmpHome, "ask-jobs")).length; } catch { return 0; } })();
  ok(a.status === 3 && /\[정찰 진행 중\]/.test(a.stderr) && /검증은 아직 시작하지 않았습니다/.test(a.stderr), "ask-start: 정찰 단계가 열려 있으면 검증을 시작하지 않고 정찰 안내(exit 3)" + (a.status === 3 ? "" : " ← status " + a.status + " " + String(a.stderr).slice(0, 200)));
  ok(jobsAfter === jobsBefore, "검증 작업 파일이 생기지 않음");
}

console.log("[10] 실제 실행기 띄우기(분리 프로세스)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const turn = { ws: r, target: r, provider: "claude", sessionId: "sess-sp", turnAnchor: "ancsp" };
  const job = SA.startJob(turn, "bogus-arm");
  let j = null;
  for (let i = 0; i < 100; i++) { j = SA.readJob(job.id); if (j && (j.state === "failed" || j.state === "succeeded")) break; try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } catch { /* */ } }
  ok(j && j.state === "failed" && j.error && j.error.key === "provider-unavailable" && Number.isSafeInteger(j.pid), "분리 프로세스 실행기가 작업 기록을 끝까지 씀(알 수 없는 담당=즉시 실패 · 실행기 번호 기록)");
}

console.log("[11] 턴 시작 안내 문구(§5-5)");
{
  const r = mkRepo(); writeContract(r, { scoutMode: "on" });
  const d = CL.buildScoutDirective(r, CL.loadContract(r)) || "";
  ok(/^\[정찰 자동 실행 안내 · 이 상태에 1회만\]/.test(d) && /검증 요청 직전이나 턴 끝에 하네스가/.test(d) && /직접 실행할 필요 없음/.test(d) && /scout skip --reason/.test(d) && !/갱신하라/.test(d) && !/scope-scout-/.test(d), "ko: '갱신하라' 지시 대신 하네스가 돌린다는 안내 + 건너뛰기 명령(실행 명령 없음)");
  CL.saveLang("en");
  const r2 = mkRepo(); fs.mkdirSync(path.dirname(CL.contractFileFor(r2, "en")), { recursive: true }); fs.writeFileSync(CL.contractFileFor(r2, "en"), JSON.stringify({ scoutMode: "on" }));
  const e = CL.buildScoutDirective(r2, CL.loadContract(r2, "en")) || "";
  ok(/^\[Recon auto-run notice · once per state\]/.test(e) && /the harness itself runs/.test(e) && /scout skip --reason/.test(e), "en 쌍");
  CL.saveLang("ko");
}

console.log("[12] 배선(소스 계약)");
{
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
  const vg = rd("bridge/verify-guard.js"), inj = rd("bridge/contract-inject.js"), ch = rd("bridge/codex-hook.js"), br = rd("bridge/codex-bridge.js"), ext = rd("src/extension.ts");
  ok(/SA9\.gate\(ws, sctx9, "stop", \{ contract: c \}\)/.test(vg) && /SA9\.proofPredatesStage\(sctx9/.test(vg) && /let verified = checkProof/.test(vg), "Claude 턴 끝 훅: 정찰 관문 + 검증 증명 결속");
  ok(vg.indexOf("SA9.gate(") < vg.indexOf("if ((!needVerify || verified) && residualOk && judgeOk && checkOk)"), "정찰 관문이 검증 통과 판정보다 먼저(정찰 결과 확인 → 검증 순서)");
  ok(/scout-auto\.js"\)\.markTurnStart\(ws, \{ provider: "claude", sessionId: sid, turnAnchor: constraintAnchor \}\)/.test(inj), "Claude 질문 훅: 턴 시작 지문");
  ok(/scout-auto\.js"\)\.markTurnStart\(ws, \{ provider: "codex"/.test(ch) && /require\("\.\/scout-auto\.js"\)\.gate\(ws,sctx9,"stop",\{contract:c\}\)/.test(ch) && /scout-stage-after-proof/.test(ch), "Codex 구현 담당 훅: 같은 함수(턴 시작·턴 끝·증명 결속 — §5-8)");
  ok(ch.indexOf('require("./scout-auto.js").gate(ws,sctx9') < ch.indexOf("if(scoutGate(j,ws,sid,c,s)) return;"), "Codex 턴 끝: 자동 정찰 판정이 기존 계획 모드 관문 앞(계획 모드 관문은 그대로)");
  ok(/require\("\.\/scout-auto\.js"\)\.gate\(ws, \{ provider: ctx9\.provider/.test(br) && /case "scout":/.test(br) && br.indexOf('scout-auto.js").gate(ws') < br.indexOf("try { withAskJobLock(ws,()=>{"), "ask-start: 검증 작업을 만들기 전에 정찰 관문 · scout 명령");
  ok(/if \(sg9 && sg9\.note\) req\.prompt = req\.prompt \+ "\\n\\n" \+ sg9\.note;/.test(br), "결과 없이 끝난 정찰 단계의 사정을 검증 요청에 한 줄로");
  const lists = [rd("install.js"), rd("src/hook-setup.ts"), rd("bridge/map-cutover.js")];
  ok(lists.every((s) => s.includes('"scout-auto.js"')), "배포 목록 3곳에 scout-auto.js");
  ok(/function readScoutAutoExt\(ws: string \| null\): ScoutAutoView \| null/.test(ext) && /scoutAuto: \(\(\) => \{ const v = readScoutAutoExt\(ws\);/.test(ext), "확장: 정찰 자동 실행 기록 판독 → 화면 자료");
  ok(/wrap\.id="scoutAutoBox"/.test(ext) && /T\("자동 정찰","Auto scout"\)/.test(ext) && /T\("마지막 정찰","Last scout"\)/.test(ext) && /T\("그 뒤 바뀐 것","Changed since"\)/.test(ext) && /T\("최근 정찰 턴","Recent scout turns"\)/.test(ext) && /T\("결과 없음","No result"\)/.test(ext), "정찰 카드: 목업의 다섯 줄(자동 정찰·마지막 정찰·그 뒤 바뀐 것·최근 정찰 턴·결과 없음)");
  ok(/const stop9=scoutStop9\(d\);/.test(ext) && /scoutStopBox9\(d, stop9, kindTxt, sa\.lastDelivered\?sa\.lastDelivered\.ts:""\)/.test(ext) && /T\("정찰 담당 설정 열기","Open scout settings"\)/.test(ext), "2번 연속 결과 없음: 노란 경고 상자 + 정찰 담당 설정 열기");
  ok(/if\(st9\) acts9\.push\(\{n:1, tab:"scout", el:"#scoutMissWarn", elAlt:"#scWarnSlot"/.test(ext), "개요 '지금 할 일'에 같은 사실(정찰 탭 맨 위 경고 상자로 이동 — UI-REDESIGN §6-1)");
  ok(/const missSb = scoutMiss \?/.test(ext) && /pendSb \+ missSb;/.test(ext) && /\(file && !scoutMiss\) \? undefined/.test(ext), "상태바에도 '정찰 결과 없음 N번'(노랑)");
  ok(!/3트랙 자동 지시를 받은 "\+impl9\+"가/.test(ext) && /정찰 결과가 최신이 아닌 턴에 하네스가\(검증 요청 직전이나 턴 끝/.test(ext), "열람 전용 안내의 '누가 실행' 문장=하네스(§5-9)");
  const priv = rd("PRIVACY.md");
  ok(/자동 정찰\(현재 동작/.test(priv) && /`scout-auto\/`/.test(priv) && /작업 기록은 7일, 턴 기록은 30일/.test(priv) && /JOB_KEEP_MS = 7 \* 24 \* 3600 \* 1000, TURN_KEEP_MS = 30 \* 24 \* 3600 \* 1000/.test(rd("bridge/scout-auto.js")), "PRIVACY: 하네스 실행 · 로컬 기록 표 · 보존 기간이 코드와 같음");
}

console.log("[13] 목업 대조 고침(2026-11-09) — 실패 사유를 말로 · '그 뒤 바뀐 것' 종류별 · 경고 상자를 카드 맨 위로");
{
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
  const ext = rd("src/extension.ts"), out = rd("out/extension.js");
  // ① 실행기·공급자가 남기는 실패 열쇠값이 전부 화면 번역표에 있다 — 새 열쇠값이 생기면 여기서 잡힌다(화면에 내부 값이 새지 않게)
  const keys = new Set();
  for (const f of ["bridge/scout-auto.js", "bridge/scout-providers.js"]) for (const m of rd(f).matchAll(/key: *"([a-z0-9-]+)"/g)) keys.add(m[1]);
  const m9 = /const FAIL_WHY=(\{[\s\S]*?\]\});/.exec(out);
  let table = null; try { table = m9 ? new Function("return " + m9[1])() : null; } catch { table = null; }
  ok(!!table, "화면 번역표(FAIL_WHY)를 빌드 산출물에서 찾음");
  const missing = table ? [...keys].filter((k) => !Object.prototype.hasOwnProperty.call(table, k)) : [...keys];
  ok(keys.size >= 10 && missing.length === 0, "실패 열쇠값 " + keys.size + "종 모두 설명 있음" + (missing.length ? " — 빠짐: " + missing.join(",") : ""));
  ok(!!table && Object.values(table).every((v) => Array.isArray(v) && v.length === 2 && /[가-힣]/.test(v[0]) && !/[가-힣]/.test(v[1])), "설명은 [한글, 영문] 쌍");
  ok(!/결과 없음\(실행 실패"\+\(r\.reason/.test(ext) && /const w9=failWhy\(r\.reason\)/.test(ext) && /return v\?T\(v\[0\],v\[1\]\):"";/.test(ext), "실패 줄은 열쇠값을 그대로 붙이지 않음(모르는 값은 설명 없이 '실행 실패'만)");
  // ② 경고 상자 위치 — 카드 제목 바로 아래(목업의 맨 위 띠) · 개요 이동도 그 상자로
  ok(/const scoutHead9=add\(T\("정찰 결과 — 최근 30장/.test(ext) && /w\.id="scoutMissWarn";/.test(ext) && /if\(warnSlot9\) warnSlot9\.appendChild\(w\); else sec\.insertBefore\(w, scoutHead9\.nextSibling\);/.test(ext) && /<div id="scWarnSlot"><\/div>/.test(ext) && ext.indexOf('id="scWarnSlot"') > ext.indexOf('id="scHead"') && ext.indexOf('id="scWarnSlot"') < ext.indexOf('id="scRecent"') && !/^\s*wrap\.appendChild\(w\);/m.test(ext), "2번 연속 결과 없음 경고가 정찰 탭 맨 위(머리 바로 아래 · 최근 정찰 칸 위 — UI-REDESIGN §6-1)");
  // ③ '그 뒤 바뀐 것' 종류별 표기 — 자료 칸 · 0인 종류 빼기 · '작업트리' 용어 없음
  ok(/scoutMapStaleParts: staleParts,/.test(ext) && /const staleParts = computeScoutMapStaleParts\(ws, scope, scoutMaps\);/.test(ext) && /scoutMapStale: staleParts \? staleParts\.total : null,/.test(ext), "상태 자료: 합계와 종류별 건수를 한 번 계산으로");
  ok(/"지도가 본 파일 "/.test(ext) && /"새 커밋 "/.test(ext) && /"작업 중인 파일 "/.test(ext) && /\.filter\(x=>x\[0\]>0\)/.test(ext) && !/변경 신호 "\+d\.scoutMapStale\+"건\(파일 변경·새 커밋·작업트리\) — 다음에/.test(ext), "카드 줄: 종류별 건수(0인 종류 뺌) · '작업트리' 묶음 표기 없어짐");
  // ④ 종류별 건수 함수를 실제로 실행 — 임시 저장소에서 지도 이후 '지도가 본 파일 1 · 새 커밋 1 · 작업 중인 파일 1'
  const s0 = out.indexOf("function computeScoutMapStaleParts(");
  let i0 = out.indexOf("{", s0), dep = 0, e0 = -1;
  for (; i0 < out.length; i0++) { if (out[i0] === "{") dep++; else if (out[i0] === "}") { dep--; if (dep === 0) { e0 = i0 + 1; break; } } }
  const r9 = mkRepo();
  const head9 = git(r9, ["rev-parse", "HEAD"]).stdout.trim();
  // [F4 · 2026-12-18] 이 함수의 git 재료는 src/git-stale.ts 가 받아 둔다(뒤에서 받기 · 기억은 tests/git-stale.test.js 가 본다). 여기서는 해석 규칙만 보므로
  // 부를 때마다 그 자리에서 읽는 재료 함수를 넣어 준다(확장과 같은 git 인자).
  const GS9 = require(path.join(ROOT, "out", "git-stale.js"));
  const gitRaw9 = (t, head) => GS9.readGitStaleSync((args) => { const r = cp.spawnSync("git", ["-c", "safe.directory=" + String(t).replace(/\\/g, "/"), "-C", t, ...args], { encoding: "utf8", timeout: 3000, windowsHide: true }); return { error: r.error || null, status: typeof r.status === "number" ? r.status : null, stdout: String(r.stdout || "") }; }, head);
  const parts = new Function("require", "path", "fs", "scoutTargetFor", "normWs", "gitStaleRawFor", out.slice(s0, e0) + "\nreturn computeScoutMapStaleParts;")(require, path, fs, () => ({ repo: r9 }), (p) => path.resolve(p).toLowerCase(), gitRaw9);
  const mapsAt = (t) => ({ latest: { ts: new Date(t).toISOString(), head: head9, seedFiles: ["a.js"], seedMissing: [], seedHashes: {} } });
  const t0 = Date.now() - 5000;
  const past = new Date(t0 - 60000); for (const f of ["a.js", "README.md"]) fs.utimesSync(path.join(r9, f), past, past); // 저장소를 방금 만들었으므로 기존 파일을 '지도 이전'으로
  const p0 = parts("ws", null, mapsAt(t0));
  ok(p0 && p0.total === 0 && p0.seed === 0 && p0.commits === 0 && p0.files === 0, "지도 이후 바뀐 것 없음=모두 0 — 실제: " + JSON.stringify(p0));
  fs.writeFileSync(path.join(r9, "README.md"), "# 설명 바뀜\n"); git(r9, ["commit", "-qam", "doc"]);
  fs.writeFileSync(path.join(r9, "a.js"), "module.exports = 2;\n");
  fs.writeFileSync(path.join(r9, "c.js"), "module.exports = 3;\n");
  const p1 = parts("ws", null, mapsAt(t0));
  ok(p1 && p1.seed === 1 && p1.commits === 1 && p1.files === 1 && p1.total === 3, "지도가 본 파일 1 · 새 커밋 1 · 작업 중인 파일 1 = 합계 3(지도가 본 파일은 작업 중 목록에서 두 번 세지 않음) — 실제: " + JSON.stringify(p1));
  ok(p1 && p1.total === p1.seed + p1.commits + p1.files, "합계=세 종류의 합");
  try { fs.rmSync(r9, { recursive: true, force: true }); } catch { /* 정리 실패 무해 */ }
}

console.log("[14] [묶음 C §8-4] 받은 정찰 결과의 기준 상태 — 결과 앞줄 · 받을 때 바뀐 파일 수 · 같은 턴 검증 요청 한 줄(막지 않음)");
{
  const crypto = require("crypto");
  const mk = (sid, changeAfter) => {
    const r = mkRepo(); writeContract(r, { scoutMode: "on" });
    const ctx = newCtx(sid);
    SA.markTurnStart(r, ctx);
    fs.writeFileSync(path.join(r, "a.js"), "module.exports = 7;\n");
    const g = SA.gate(r, ctx, "ask-start", { spawnJob: () => {} });
    const head = git(r, ["rev-parse", "HEAD"]).stdout.trim();
    const past = new Date(Date.now() - 10 * 60000); fs.utimesSync(path.join(r, "a.js"), past, past);
    const basis = { basisTs: new Date(Date.now() - 5 * 60000).toISOString(), head, seeds: ["a.js"], seedHashes: { "a.js": crypto.createHash("sha1").update("module.exports = 7;\n").digest("hex") }, seedMissing: [], diffFiles: ["a.js"] };
    const jf = SA.jobFileFor(g.jobId), j0 = JSON.parse(fs.readFileSync(jf, "utf8"));
    fs.writeFileSync(jf, JSON.stringify({ ...j0, state: "succeeded", finishedAt: new Date().toISOString(), result: { highCount: 1, items: [{ path: "a.js", note: "메모" }], savedNote: "", ...(changeAfter === "unbound" ? {} : changeAfter === "null" ? { basis: null } : changeAfter === "nohead" ? { basis: { ...basis, head: "" } } : { basis }) } }));
    if (changeAfter === true) { fs.writeFileSync(path.join(r, "a.js"), "module.exports = 8;\n"); fs.writeFileSync(path.join(r, "README.md"), "# 바뀜\n"); }
    return { r, ctx, jobId: g.jobId };
  };
  const A = mk("sess-basis-a", true);
  const wA = SA.cmdWait(A.jobId);
  ok(wA.code === 0 && /^이 결과는 \d\d:\d\d에 모으기 시작한 자료로 만들었어요 — 그 뒤 손댄 코드·설정 파일 1개: a\.js \(검증은 그대로 진행돼요\)\n\[정찰 결과 · 참고용\]/.test(wA.out), "받을 때: 결과 앞줄에 '그 뒤 손댄 코드·설정 파일'(문서 README.md 는 세지 않음)");
  ok(SA.readStats(A.r).recent[0].basisChanged === 1, "기록에 받을 때 바뀐 파일 수(대시보드 '받을 때 바뀐 파일 n개')");
  const gA = SA.gate(A.r, A.ctx, "ask-start", { spawnJob: () => {} });
  ok(gA.action === "pass" && /^\[정찰 기준\] 이번 턴 정찰 결과는 \d\d:\d\d에 모으기 시작한 자료로 만듦 — 그 뒤 손댄 코드·설정 파일 1개\(a\.js\)/.test(gA.note), "같은 턴 검증 요청: 통과(막지 않음) + '[정찰 기준]' 한 줄");
  const B = mk("sess-basis-b", false);
  const wB = SA.cmdWait(B.jobId);
  ok(wB.code === 0 && /^\[정찰 결과 · 참고용\]/.test(wB.out) && SA.readStats(B.r).recent[0].basisChanged === 0 && SA.gate(B.r, B.ctx, "ask-start", { spawnJob: () => {} }).note === "", "그 뒤 손댄 코드 없음=앞줄 없음 · 수 0 · 검증 요청 줄 없음");
  const C = mk("sess-basis-c", "unbound");
  const wC = SA.cmdWait(C.jobId);
  ok(wC.code === 0 && /^\[정찰 결과 · 참고용\]/.test(wC.out) && SA.readStats(C.r).recent[0].basisChanged === undefined && !SA.readStats(C.r).recent[0].basisUnknown, "기준을 묶지 않은 옛 작업=표시 없이 지금처럼");
  // 새 작업인데 수집기가 기준을 못 남김(basis:null) · 기준 모양을 쓸 수 없음(기준 커밋 없음) — 옛 작업처럼 숨기지 않고 '확인할 수 없어요'(구현 검증 1회차 blocker)
  for (const [sid, kind] of [["sess-basis-d", "null"], ["sess-basis-e", "nohead"]]) {
    const D = mk(sid, kind);
    const wD = SA.cmdWait(D.jobId);
    ok(wD.code === 0 && /^이 결과의 자료를 모은 상태를 확인할 수 없어요\(비교 실패\) — 검증은 그대로 진행돼요\.\n\[정찰 결과 · 참고용\]/.test(wD.out) && SA.readStats(D.r).recent[0].basisUnknown === true, "새 작업의 기준 " + (kind === "null" ? "수집 실패" : "모양 불량") + "=결과 앞줄 '확인할 수 없어요' · 기록 basisUnknown");
    const gD = SA.gate(D.r, D.ctx, "ask-start", { spawnJob: () => {} });
    ok(gD.action === "pass" && /^\[정찰 기준\] 이번 턴 정찰 결과의 자료를 모은 상태를 확인할 수 없음/.test(gD.note), "같은 턴 검증 요청: 통과(막지 않음) + '확인할 수 없음' 한 줄");
  }
  // 실행기는 기준이 없어도 칸을 남김(basis:null) — 옛 작업(칸 없음)과 구별
  {
    const r = mkRepo(); writeContract(r, { scoutMode: "on" });
    const ctx = newCtx("sess-basis-run");
    SA.markTurnStart(r, ctx);
    fs.writeFileSync(path.join(r, "a.js"), "module.exports = 9;\n");
    const g = SA.gate(r, ctx, "ask-start", { spawnJob: () => {} });
    SA.runJobFile(SA.jobFileFor(g.jobId), { runScout: () => ({ ok: true, map: "지도", rawStdout: "", savedNote: "", pkgChars: 1, mapChars: 1 }) });
    const jr = JSON.parse(fs.readFileSync(SA.jobFileFor(g.jobId), "utf8"));
    ok(jr.state === "succeeded" && Object.prototype.hasOwnProperty.call(jr.result, "basis") && jr.result.basis === null, "실행기: 기준 없음도 basis:null 로 남김");
  }
  const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(/r\.basisChanged>0\?T\(" · 받을 때 바뀐 파일 "\+r\.basisChanged\+"개"/.test(ext) && /basisChanged: r\.basisChanged/.test(ext), "대시보드 '최근 정찰 턴'에 '받을 때 바뀐 파일 n개'");
}

console.log("[15] 마지막 단계 — 연달아 결과가 없으면 스스로 띄우기를 멈추고 사람의 다시 시도로(D-2026-12-21-scout-last-stage)");
{
  const M = (set) => ({ arm: "self", set, inst: "v1" }), FAIL = { ok: false, provider: "self", error: { key: "call-failed", detail: "x" } }, GOOD = { ok: true, provider: "self", map: mapText, savedNote: "x.md", pkgChars: 1, mapChars: mapText.length }, sid = "sess-last";
  process.env.CLAUDE_CODE_SESSION_ID = sid;
  // 한 프로젝트의 차례들 — turn(코드를 바꿨나, 그때의 값)은 새 차례를 열고 턴 끝 관문을 부른다 · end 는 마지막에 띄운 정찰을 끝낸다 · miss 는 띄움 → 실패 → 마감
  const play = () => {
    const r = mkRepo(); writeContract(r, { scoutMode: "on" });
    const p = { r, spawned: [], stats: () => SA.readStats(r), stage: () => SA.readTurn(p.c).stage };
    p.gate = (o) => SA.gate(r, p.c, "stop", { spawnJob: (f) => { p.spawned.push(f); }, marks: M("a"), okAt: 0, collectPackage: () => null, ...o });
    p.turn = (edit, o) => {
      p.c = newCtx(sid); fs.writeFileSync(path.join(tmpHome, "active", sid + ".json"), JSON.stringify({ claudeSession: sid, ts: new Date().toISOString(), constraintAnchor: p.c.turnAnchor, constraintSourceHash: "h1", workspace: r }));
      SA.markTurnStart(r, p.c); if (edit) fs.writeFileSync(path.join(r, "a.js"), "module.exports = " + Math.random() + ";\n"); return p.gate(o);
    };
    p.end = (res, d) => SA.runJobFile(p.spawned[p.spawned.length - 1], { runScout: () => res, refusing: false, ...d });
    p.miss = (o) => { p.turn(true, o); p.end(FAIL); p.gate(o); };
    return p;
  };
  const a = play(); a.miss(); a.miss(); const two = a.stats(), g3 = a.turn(true), after = a.stats();
  ok(a.spawned.length === 2 && two.consecutiveMiss === 2 && two.stopAt === two.misses[0].ts && two.misses.length === 2 && g3.action === "pass" && /2번 연달아 결과 없이 끝나 하네스가 스스로 다시 띄우기를 멈춘 상태/.test(g3.notice) && /^\[정찰 결과 없음\]/.test(g3.note) && a.stage().by === "stopped" && after.consecutiveMiss === 2 && after.recent.length === 2,
    "★두 번 연달아 결과가 없으면 코드가 바뀐 차례에도 스스로 띄우지 않음 — 막지 않고, 더 세지 않고, 검증 요청에 그 사정을 실음");
  const dir = CL.buildScoutDirective(a.r, CL.loadContract(a.r)) || "", pg = cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "scout-gate.js")], { cwd: a.r, input: JSON.stringify({ tool_name: "ExitPlanMode", tool_input: {}, cwd: a.r, session_id: "s-plan" }), encoding: "utf8", windowsHide: true, env: { ...process.env, CODEX_BRIDGE_HOME: tmpHome, CLAUDE_PROJECT_DIR: a.r } });
  ok(/스스로 다시 띄우기를 멈춘 상태라/.test(dir) && !/을 직접 돌리고/.test(dir) && pg.status === 0 && /지도 요구 없이 통과합니다/.test(pg.stderr), "멈춘 동안 차례 시작 안내는 하네스가 돌린다고 말하지 않고, 계획 확정 관문도 정찰을 돌리게 하지 않음 " + JSON.stringify([pg.status, dir.slice(0, 40)]));
  const again = a.turn(true, { marks: M("b") }); a.end(FAIL); a.gate({ marks: M("b") }); a.turn(true, { marks: M("b") });
  ok(again.action === "hold" && a.spawned.length === 3 && a.stats().consecutiveMiss === 3 && a.stats().stopAt === two.stopAt && a.stage().by === "stopped", "★정찰 설정이 바뀌면 한 번 다시 띄우고, 그것도 결과가 없으면 다시 멈춤(멈춘 때는 처음 그대로)");

  const T0 = "2026-12-21T01:00:00.000Z", S = (n, o, x) => ({ consecutiveMiss: n, open: { at: T0, kind: "failed", ...M("a"), ...o }, ...x }), H = (st, o) => SA.healSignal(st, { marks: M("a"), ready: true, okAt: 0, ...o }), later = Date.parse(T0) + 1000, NR = { kind: "not-ready" };
  ok(H(S(1), { okAt: later }) === "recovered" && H(S(2), { okAt: later }) === "" && H(S(1)) === "" && H({ consecutiveMiss: 1 }) === "", "★담당이 다른 기능에서 다시 답을 낸 것은 한 번 없었을 때만 다시 띄울 까닭(멈춘 뒤에는 검증이 차례마다 담당을 부르므로 까닭이 아님)");
  ok(H(S(2), { marks: { ...M("a"), arm: "codex" } }) === "arm" && H(S(2), { marks: M("b") }) === "settings" && H(S(2), { marks: { ...M("a"), inst: "v2" } }) === "install" && H(S(2, {}, { touchedAt: "2026-12-21T02:00:00.000Z" })) === "settings" && H(S(2, NR)) === "ready" && H(S(2, NR), { ready: false }) === "" && H({ consecutiveMiss: 2 }) === "install",
    "멈춘 뒤 다시 띄우는 까닭: 담당 바뀜 · 설정 바뀜(껐다 켬 포함) · 새로 설치 · 담당이 준비됨(규칙이 없던 판의 연속 기록은 한 번)");

  const b = play(); b.turn(true); b.end(FAIL, { refusing: true }); b.gate(); const sb = b.stats(); b.turn(true); b.end({ ...FAIL, error: { ...FAIL.error, timedOut: true } }, { refusing: true }); b.gate();
  // 실제 담당 기록으로: 검증이 거절당한 뒤 정찰도 거듭 실패 — 정찰의 실패가 '다른 기능도 거절당함'을 지우지 않고, 누구든 답을 받으면 풀린다 · 정찰만 실패한 담당은 거절 중이 아니다
  const pk = "claude-helper|scoutlast", call = (feat, good) => CL.recordProviderCall(pk, feat, good ? { ok: true, launched: true } : { ok: false, launched: true, detail: "exit=1" }), rf = []; call("verify", false); rf.push(SA.providerRefusing("self")); call("scout", false); call("scout", false); rf.push(SA.providerRefusing("self")); call("verify", true); rf.push(SA.providerRefusing("self")); call("scout", false); rf.push(SA.providerRefusing("self")); call("scout", true);
  ok(rf.join() === "true,true,false,false", "★담당이 다른 기능도 거절하는가 — 정찰이 거듭 실패해도 그 사실이 남고, 답을 받으면 풀림 " + rf.join());
  ok(sb.consecutiveMiss === 0 && !!sb.open && sb.recent[0].refused === true && b.stats().consecutiveMiss === 1 && b.stats().misses[0].reason === "timeout", "★담당이 다른 기능도 거절하는 중의 실패(사용 한도 등)는 세지 않음 · 시간 초과는 셈");

  // 한 번 없었던 뒤: 코드가 안 바뀐 차례라도 담당이 회복되면 뒤에서 띄우고(그 차례는 기다리게 하지 않음 — 그 차례 안에 끝나도), 결과는 다음 차례에 건넨다
  const c = play(); c.miss(); const idle = c.turn(false), n1 = c.spawned.length, at = Date.now() + 5000, bg = c.turn(false, { okAt: at }), run2 = c.gate({ okAt: at }); c.end(GOOD); const same = c.gate({ okAt: at }), held = c.stats().consecutiveMiss, id = c.stats().pending.jobId, give = c.turn(false), w = SA.cmdWait(id);
  const pf = path.join(tmpHome, "proofs", "sess-last.json"); fs.writeFileSync(pf, JSON.stringify({ v: 1, status: "success", startedAt: new Date(Date.now() - 60000).toISOString(), ts: new Date().toISOString() }));
  ok(idle.action === "pass" && n1 === 1 && bg.action === "pass" && run2.action === "pass" && same.action === "pass" && c.spawned.length === 2 && held === 1 && give.action === "hold" && /^\[정찰 결과 대기\] 하네스가 앞서 시작한/.test(give.text) && w.code === 0 && c.stats().consecutiveMiss === 0 && !c.stats().open && c.gate().action === "pass" && c.stage() === null && SA.proofPredatesStage(c.c, pf) === false,
    "★담당이 회복되면 코드가 안 바뀐 차례에도 뒤에서 한 번 띄우고(그 차례는 도는 동안에도 · 끝난 뒤에도 막지 않음) 다음 차례에 건넴 — 건넨 뒤에야 연속 0 · 그 차례에 이미 받은 검증은 물리지 않음 " + JSON.stringify([n1, c.spawned.length, held, same.action, give.action]));
  // 멈춘 뒤 설정을 한 번 바꿈 → 뒤에서 띄운 정찰이 도는 중이거나 결과를 아직 못 건넨 채 다음 차례가 코드를 고쳐도, 새로 띄우지 않고 그것부터 받는다. 받은 뒤에야 이 차례의 변경을 그것대로 정찰한다
  const x = play(), B = { marks: M("b") }; x.miss(); x.miss(); x.turn(false, B); const third = x.stats().pending.jobId, busy = x.turn(true, B), n3 = x.spawned.length; x.end(GOOD); const stale = x.turn(true, B), n4 = x.spawned.length, got = SA.cmdWait(third), own = x.gate(B);
  ok(n3 === 3 && busy.action === "hold" && /^\[정찰 진행 중\]/.test(busy.text) && busy.jobId === third && stale.action === "hold" && /^\[정찰 결과 대기\]/.test(stale.text) && stale.jobId === third && n4 === 3 && got.code === 0 && /앞서 띄운 정찰의 결과입니다/.test(got.out) && x.stats().consecutiveMiss === 0 && own.action === "hold" && /^\[정찰 먼저\]/.test(own.text) && x.spawned.length === 4,
    "★한 번 바꾼 설정으로 두 번 띄우지 않고 못 건넨 결과도 잃지 않음 — 앞 정찰부터 받고, 그다음에 이 차례에 바꾼 코드를 정찰함 " + JSON.stringify([n3, n4, x.spawned.length]));
  // 실행 실패로 멈춘 뒤 담당이 준비되지 않았다가 다시 준비됨 — 관문이 봤거나(코드가 바뀐 차례) 화면이 봤거나
  const y = play(), NRD = { readiness: { ready: false, reason: "cli-not-found", eff: "self" } }; y.miss(); y.miss(); y.turn(true, NRD); const y2 = y.spawned.length; y.turn(false); const z = play(); z.miss(); z.miss(); const saw = SA.noteNotReady(z.r), z2 = z.stats().consecutiveMiss; z.turn(false);
  ok(y2 === 2 && y.spawned.length === 3 && saw === true && z2 === 2 && z.spawned.length === 3 && SA.noteNotReady(c.r) === false, "★실패로 멈춘 뒤 담당이 준비되지 않았다가 준비되면 한 번 다시 띄움(더 세지 않음 · 못 받은 정찰이 없으면 적지 않음)");

  const d = play(); d.miss(); d.miss(); const rdy = { readiness: { ready: true, eff: "self" } }, bad = SA.runRetry(d.r, d.r, { ...rdy, runScout: () => FAIL }), f = d.stats(), good = SA.runRetry(d.r, d.r, { ...rdy, runScout: () => GOOD }), g = d.stats(), next = d.turn(false);
  ok(bad === 1 && f.consecutiveMiss === 3 && f.retryFailAt === f.misses[0].ts && good === 0 && g.consecutiveMiss === 0 && !g.stopAt && !g.retryFailAt && next.action === "hold" && /^\[정찰 결과 대기\]/.test(next.text), "★사용자가 누른 다시 시도: 실패하면 그 사실이 남고, 결과가 나오면 바로 멈춤이 풀리며 결과는 다음 차례에 구현 담당에게 건넴");
  // 멈춘 뒤 스스로 띄운 정찰이 결과를 냈는데 건네기 전에 다시 시도를 누름
  const q = play(); q.miss(); q.miss(); q.turn(false, { marks: M("b") }); q.end(GOOD); const had = q.stats().pending.jobId, held9 = q.stats().consecutiveMiss; let ran = 0;
  const press = SA.runRetry(q.r, q.r, { ...rdy, runScout: () => { ran++; return FAIL; } }), s9 = q.stats(), nx = q.turn(false);
  ok(held9 === 2 && press === 6 && ran === 0 && s9.consecutiveMiss === 0 && !s9.stopAt && s9.pending.jobId === had && nx.action === "hold" && nx.jobId === had, "★이미 나온 결과를 아직 건네기 전에 다시 시도를 누르면 새로 돌리지 않고 멈춤을 풀며, 그 결과를 다음 차례에 건넴(잃지 않음) " + JSON.stringify([press, ran, nx.action]));
  // 결과를 받지 않고 끝난 차례로 멈춘 뒤 다시 시도로 그 결과를 다시 씀 — 받으라고 한 차례 수는 이어서 세어 두 차례에서 그친다
  const u = play(), capOut = () => { let gg; for (let i = 0; i < 5; i++) { gg = u.gate(); if (gg.action === "pass") break; } return gg; }; u.miss(); u.turn(true); u.end(GOOD); capOut(); const tb9 = u.stats().pending.turns, st9 = !!u.stats().stopAt;
  const p9 = SA.runRetry(u.r, u.r, { ...rdy, runScout: () => FAIL }), ta9 = u.stats().pending.turns, h9 = u.turn(false); capOut(); const t3rd = u.turn(false);
  ok(st9 && tb9 === 1 && p9 === 6 && ta9 === 1 && h9.action === "hold" && t3rd.action === "pass" && u.stats().pending === null, "★다시 시도로 앞 결과를 다시 써도 그 결과를 받으라고 하는 것은 모두 두 차례까지 " + JSON.stringify([tb9, p9, ta9, h9.action, t3rd.action]));
  const e = play(), two9 = mkRepo(); writeContract(two9, { scoutMode: "off" }); SA.launch({ ws: e.r, target: e.r }, "self", { spawnJob: () => {} }, {});
  ok(SA.runRetry(e.r, e.r, rdy) === 5 && SA.runRetry(d.r, "D:/other-repo", rdy) === 3 && SA.runRetry(two9, two9, rdy) === 3 && SA.runRetry(d.r, d.r, { readiness: { ready: false, eff: "codex" } }) === 4, "누르는 사이 정찰이 이미 돌고 있거나 · 대상이 바뀌었거나 · 정찰을 껐거나 · 담당이 준비 안 됐으면 돌리지 않음");

  const h = play(); h.turn(true); h.end(GOOD); const jid = SA.readTurn(h.c).jobId, plan = SA.cmdWait(jid, true), before = [h.stage(), h.stats().lastDelivered];
  const cli = cp.spawnSync(process.execPath, [path.join(ROOT, "bridge", "codex-bridge.js"), "scout", "wait", jid], { cwd: h.r, encoding: "utf8", windowsHide: true, env: { ...process.env, CODEX_BRIDGE_HOME: tmpHome } });
  ok(plan.code === 0 && typeof plan.commit === "function" && before[0] === null && before[1] === null && cli.status === 0 && /^\[정찰 결과 · 참고용\]/m.test(cli.stdout) && /정찰 단계가 끝났습니다/.test(cli.stdout) && h.stage().by === "delivered" && !!h.stats().lastDelivered, "★결과를 다 보여 준 뒤에야 '건넸다'고 적음 — 실제 명령으로 받으면 보여 준 뒤 기록됨");
}

try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch { /* 정리 실패 무해 */ }
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
