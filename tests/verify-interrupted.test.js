"use strict";
/*
 * [D-2026-12-23-interrupted-verify] 검증이 도중에 꺼졌을 때의 뒷정리.
 *  (가) 강제로 꺼진 검증이 남긴 '검증 중' 표시(ask-active) · 검증 대화 사용 표시(session-lease) · 작업 기록(ask-jobs)을 다음 검증이 스스로 치우고 이어 간다.
 *       앞 검증의 Codex 가 아직 돌고 있거나(고아) 끝났는지 묻지 못하면 치우지 않는다.
 *  (나) 판정을 적기 전에 꺼진 검증은 '검증 받음'(proofs)으로 남지 않고, 끝까지 마치지 못한 작업의 증명은 종료 검사가 인정하지 않는다.
 * 실제 프로세스를 띄웠다 강제로 끈다(가짜 Codex · 임시 홈).
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const CLI = path.join(ROOT, "bridge", "codex-bridge.js");
const GUARD = path.join(ROOT, "bridge", "verify-guard.js");
const H = fs.mkdtempSync(path.join(os.tmpdir(), "vint_"));
const WS = path.join(H, "ws"); fs.mkdirSync(WS);
process.env.CODEX_BRIDGE_HOME = H;
const CL = require("../bridge/contract-lib.js");

const SID = "sess-vint-01", UUID = "42345678-1234-4123-8123-123456789abc", TS = "2026-12-23T01:00:00.000Z";
const w = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
w(path.join(H, "active", SID + ".json"), { claudeSession: SID, workspace: WS, ts: TS });
w(path.join(H, "contracts", CL.wsKeyFor(WS) + ".json"), { workspace: WS, verifyMode: "always", verifyProfile: "core", verifyBudget: 0 });
const ROLLOUT = path.join(H, "codex-home", "sessions", "2026", "12", "23", "rollout-2026-12-23T01-00-00-" + UUID + ".jsonl");
w(ROLLOUT, JSON.stringify({ type: "session_meta", payload: { id: UUID, cwd: WS } }) + "\n");
const CODEX_PID = path.join(H, "codex.pid"), FAKE = path.join(H, "fake-codex.js"), KILLER = path.join(H, "kill-at-verdict.js");
// 가짜 Codex — hang: 답 없이 계속 돎 · hang-done: 기록에는 답을 끝냈다고 적고 계속 돎 · settle: 답하기 직전에 제 작업이 실패로 정리됨 · 그 밖: 바로 답함
w(FAKE, `const fs=require("fs");process.stdin.resume();const m=process.env.FAKE_CODEX_MODE||"";
if(m.startsWith("hang")){if(m==="hang-done")fs.appendFileSync(${JSON.stringify(ROLLOUT)},JSON.stringify({timestamp:new Date().toISOString(),type:"event_msg",payload:{type:"task_complete",last_agent_message:"검증: 통과"}})+"\\n");
fs.writeFileSync(${JSON.stringify(CODEX_PID)},String(process.pid));setInterval(()=>{},1000);}
else{if(m==="settle"){const f=process.env.CODEX_BRIDGE_JOB_PROMPT_FILE;fs.writeFileSync(f,JSON.stringify({...JSON.parse(fs.readFileSync(f,"utf8")),state:"failed"}));}const i=process.argv.indexOf("-o");fs.writeFileSync(process.argv[i+1],"[지적 목록 v1]\\n[지적 목록 끝]\\n검증: 통과");process.stdout.write(JSON.stringify({type:"thread.started",thread_id:${JSON.stringify(UUID)}})+"\\n");process.exit(0);}`);
// 답을 받은 뒤 판정을 장부에 적는 순간 이 프로그램을 강제로 끈다(메모리 부족 · 사용자의 멈춤과 같은 끊김)
w(KILLER, `const fs=require("fs"),o=fs.appendFileSync;fs.appendFileSync=function(f,...a){if(/verdicts\\.jsonl$/.test(String(f)))process.kill(process.pid,"SIGKILL");return o.call(fs,f,...a);};`);

const env = { ...process.env, CLAUDE_CODE_SESSION_ID: SID, CLAUDE_PROJECT_DIR: WS, CODEX_BIN: FAKE, CODEX_HOME: path.join(H, "codex-home") };
for (const k of ["CODEX_BRIDGE_JOB_PROMPT_FILE", "CODEX_BRIDGE_ASK_JOB_ID", "CODEX_BRIDGE_WORKER_BRIDGE", "CODEX_BRIDGE_VERIFY_DEADLINE_AT", "NODE_OPTIONS"]) delete env[k];
const run = (args, more) => cp.spawnSync(process.execPath, [CLI, ...args], { cwd: WS, encoding: "utf8", env: { ...env, ...(more || {}) }, timeout: 90000, windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, what) => { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await sleep(100); } throw new Error("기다리다 못 봄: " + what); };
const kill = async (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* 이미 끝남 */ } await until(() => !alive(pid), "끝난 프로그램 " + pid); };
const codexPid = () => until(() => { try { return Number(fs.readFileSync(CODEX_PID, "utf8")) || 0; } catch { return 0; } }, "가짜 Codex");
const PROOF = path.join(H, "proofs", SID + ".json");
const proof = () => { try { return JSON.parse(fs.readFileSync(PROOF, "utf8")); } catch { return null; } };
const verdicts = () => { try { return fs.readFileSync(path.join(H, "stats", "verdicts.jsonl"), "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
const jobs = () => { try { return fs.readdirSync(path.join(H, "ask-jobs")).filter((n) => /^ask-.*\.json$/.test(n) && !n.includes("checkpoint")).map((n) => JSON.parse(fs.readFileSync(path.join(H, "ask-jobs", n), "utf8"))); } catch { return []; } };
// 직접 ask 를 띄워 가짜 Codex 가 도는 동안의 번호 둘(검증 실행 · Codex)을 얻는다
const hang = async (mode) => {
  try { fs.unlinkSync(CODEX_PID); } catch { /* 처음 */ }
  cp.spawn(process.execPath, [CLI, "ask", "멈출 검증 " + mode + Date.now()], { cwd: WS, env: { ...env, FAKE_CODEX_MODE: mode }, stdio: "ignore", windowsHide: true });
  const codex = await codexPid();
  return { codex, bridge: CL.readAskActive(WS).pid };
};
// 종료 검사 — 이번 말 뒤에 받은 검증이 있는지(차단이면 true)
const stopBlocks = () => {
  const tx = path.join(H, "tx.jsonl"), old = new Date(Date.now() - 3600e3).toISOString();
  w(tx, [{ type: "user", sessionId: SID, timestamp: old, message: { content: [{ type: "text", text: "해줘" }] } }, { type: "assistant", sessionId: SID, timestamp: old, message: { content: [{ type: "tool_use", name: "Write", input: {} }] } }].map((x) => JSON.stringify(x)).join("\n"));
  const r = cp.spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ transcript_path: tx, cwd: WS, session_id: SID, stop_hook_active: false }), encoding: "utf8", env, timeout: 60000, windowsHide: true });
  return /"decision":"block"/.test(r.stdout || "");
};

let n = 0, bad = 0;
const t = async (name, fn) => {
  try { await fn(); n++; console.log(`  ✅ [${n}] ${name}`); }
  catch (e) { bad++; console.log(`  ❌ ${name}\n     ${String(e && e.stack || e).split("\n").slice(0, 8).join("\n     ")}`); for (const d of ["ask-active", "session-leases"]) fs.rmSync(path.join(H, d), { recursive: true, force: true }); }
};
(async () => {
  { const r = run(["ask", "--allow-new", "첫 검증"]); assert.strictEqual(r.status, 0, r.stderr); assert.ok(proof() && verdicts() === 1, "바탕: 정상 검증은 판정과 증명을 함께 남긴다"); assert.strictEqual(stopBlocks(), false, "바탕: 정상 검증은 종료 검사를 통과한다"); }

  await t("검증과 그 Codex 가 함께 꺼지면 다음 검증이 남은 표시 둘을 스스로 치우고 끝까지 돈다", async () => {
    const p = await hang("hang");
    assert.ok(CL.readSessionLease(UUID), "검증 대화 사용 표시가 있다");
    await kill(p.bridge); await kill(p.codex);
    assert.ok(CL.readAskActive(WS) && CL.readSessionLease(UUID), "꺼진 뒤 표시 둘이 남아 있다");
    const before = verdicts(), r = run(["ask", "이어서 받는 검증"]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(verdicts() === before + 1 && !CL.readAskActive(WS) && !CL.readSessionLease(UUID), "새 검증이 끝까지 돌고 표시가 남지 않는다");
    assert.ok(/치웠습니다/.test(r.stderr) && !/대화 기록에 남아/.test(r.stderr), "무엇을 치웠는지 알린다: " + r.stderr);
  });

  await t("앞 검증의 Codex 가 아직 돌고 있으면 치우지 않고 기다리게 하고, 끝나면 이어 간다 — 기록에 남은 답은 어디 있는지 알린다", async () => {
    const p = await hang("hang-done");
    await kill(p.bridge); await kill(p.codex);
    // 부른 프로그램보다 오래 사는 Codex — Windows 에서는 바로 아래 자식이 함께 꺼지므로(명령 창을 거친 손자 · 다른 운영체제에서 남는다) 같은 명령줄의 프로그램을 따로 띄운다
    fs.unlinkSync(CODEX_PID); cp.spawn(process.execPath, [FAKE, "-o", path.join(H, `codex_bridge_${p.bridge}_1.txt`)], { env: { ...env, FAKE_CODEX_MODE: "hang" }, stdio: "ignore", windowsHide: true });
    p.codex = await codexPid();
    const r = run(["ask", "겹치면 안 되는 검증"]);
    assert.ok(r.status === 3 && CL.readAskActive(WS) && CL.readSessionLease(UUID), "막고 표시를 그대로 둔다: " + r.status + r.stderr);
    assert.ok(r.stderr.includes(String(p.codex)) && !/clear --confirm/.test(r.stderr), "아직 도는 Codex 의 번호를 알리고 손으로 치우라고 하지 않는다: " + r.stderr);
    await kill(p.codex);
    const r2 = run(["ask", "끝난 뒤의 검증"]);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(/대화 기록에 남아/.test(r2.stderr) && r2.stderr.includes(UUID), "앞 검증의 답이 기록에 남은 것을 알린다: " + r2.stderr);
  });

  await t("작업 전체(작업자 · 검증 실행 · Codex)가 꺼지면 ask-start 가 그 작업을 실패로 정리하고 새 검증을 시작한다", async () => {
    try { fs.unlinkSync(CODEX_PID); } catch { /* 없음 */ }
    const s = run(["ask-start", "꺼질 작업"], { FAKE_CODEX_MODE: "hang" });
    assert.strictEqual(s.status, 0, s.stderr);
    const id = JSON.parse(s.stdout).jobId, codex = await codexPid(), bridge = CL.readAskActive(WS).pid, worker = jobs().find((j) => j.id === id).workerPid;
    await kill(worker); await kill(bridge); await kill(codex);
    assert.strictEqual(jobs().find((j) => j.id === id).state, "running", "작업 기록은 도는 중인 채 남는다");
    const s2 = run(["ask-start", "다시 시작"]);
    assert.strictEqual(s2.status, 0, s2.stderr);
    const id2 = JSON.parse(s2.stdout).jobId, r = run(["ask-wait", id2]);
    assert.ok(r.status === 0 && /검증: 통과/.test(r.stdout), r.stdout + r.stderr);
    assert.strictEqual(jobs().find((j) => j.id === id).state, "failed");
    const again = run(["ask-wait", id]);
    assert.ok(again.status !== 0 && /도중에 꺼/.test(again.stderr) && /ask-start/.test(again.stderr), "꺼진 작업을 다시 물으면 까닭과 할 일을 말한다: " + again.stderr);
  });

  await t("판정을 적기 전에 꺼진 검증은 '검증 받음'으로 남지 않고 종료 검사도 막는다", async () => {
    fs.unlinkSync(PROOF);
    const before = verdicts(), r = run(["ask", "판정 직전에 꺼질 검증"], { NODE_OPTIONS: "--require " + JSON.stringify(KILLER.replace(/\\/g, "/")) });
    assert.ok(r.status !== 0 && verdicts() === before, "판정이 적히지 않았다");
    assert.strictEqual(proof(), null, "증명이 없다");
    assert.strictEqual(stopBlocks(), true, "종료 검사가 막는다");
  });

  await t("끝까지 마치지 못한 작업의 증명은 인정하지 않는다 — 작업이 성공으로 끝났거나 작업 기록이 정리됐으면 종전대로", async () => {
    const r = run(["ask", "정상 검증"]); assert.strictEqual(r.status, 0, r.stderr);
    const base = proof(), id = "ask-vint01-aaaaaaaaaa", jf = path.join(H, "ask-jobs", id + ".json"), put = (state) => w(jf, { schema: "ask-job-v1", id, state, workspace: WS });
    w(PROOF, { ...base, askJobId: id });
    for (const st of ["running", "failed"]) { put(st); assert.strictEqual(stopBlocks(), true, st + " 작업의 증명은 인정하지 않는다"); }
    put("succeeded"); assert.strictEqual(stopBlocks(), false, "성공으로 끝난 작업");
    w(jf, "{"); assert.strictEqual(stopBlocks(), true, "작업 기록이 있는데 읽지 못하면 인정하지 않는다");
    fs.unlinkSync(jf); assert.strictEqual(stopBlocks(), false, "작업 기록이 정리된 뒤");
    // 도는 동안 작업이 실패로 정리돼도(작업자가 먼저 꺼진 경우) 증명은 그 작업의 번호를 잃지 않는다 — 직접 ask 의 증명처럼 통과하지 않게
    const s = run(["ask-start", "도중에 정리될 작업"], { FAKE_CODEX_MODE: "settle" }); assert.strictEqual(s.status, 0, s.stderr);
    const jid = JSON.parse(s.stdout).jobId, job = await until(() => { const j = jobs().find((x) => x.id === jid); return j && j.finishedAt ? j : null; }, "작업의 끝");
    assert.strictEqual(proof().askJobId, jid, "증명이 그 작업에 묶여 있다");
    w(path.join(H, "ask-jobs", jid + ".json"), { ...job, state: "failed" }); assert.strictEqual(stopBlocks(), true, "실패로 끝난 작업");
  });

  await t("꺼진 검증의 번호를 다른 프로그램이 다시 받았어도 같은 요청을 그대로 다시 보내면 이어 간다", async () => {
    const p = await hang("hang"), text = "번호가 다시 쓰인 검증", ago = new Date(Date.now() - 3600e3).toISOString();
    await kill(p.bridge); await kill(p.codex);
    // 세 표시의 주인을 이 시험 프로그램(살아 있고 표시보다 늦게 시작함)으로 바꿔 번호 재사용을 만든다
    const put = (f, o) => w(f, { ...JSON.parse(fs.readFileSync(f, "utf8")), ...o });
    put(CL.askActiveFileFor(WS), { pid: process.pid, startedAt: ago }); put(CL.sessionLeaseFileFor(UUID), { ownerPid: process.pid, createdAt: ago });
    const hash = require("crypto").createHash("sha1").update(text).digest("hex").slice(0, 16);
    w(CL.askInflightFileFor(WS, hash), { hash, ts: ago, pid: process.pid, token: "old" });
    const r = run(["ask", text]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!CL.readAskActive(WS) && !CL.readSessionLease(UUID) && !fs.existsSync(CL.askInflightFileFor(WS, hash)), "표시 셋이 남지 않는다");
  });

  await t("주인 판정 — 번호를 다른 프로그램이 다시 받았으면 끝난 것 · 묻지 못했으면 모름 · 명령줄을 읽지 못한 Codex 가 있으면 모름", async () => {
    const dead = cp.spawnSync(process.execPath, ["-e", "0"], { windowsHide: true }).pid, hourAgo = new Date(Date.now() - 3600e3).toISOString(), now = new Date().toISOString();
    const q = CL.queryVerifyProcs([process.pid]);
    assert.ok(q.ok && q.starts.has(process.pid), "이 프로그램이 목록에 있다");
    assert.strictEqual(CL.verifyOwnerState(process.pid, now, q).st, "running");
    assert.strictEqual(CL.verifyOwnerState(process.pid, hourAgo, q).st, "ended", "표시보다 늦게 시작한 프로그램 = 번호 재사용");
    assert.strictEqual(CL.verifyOwnerState(dead, hourAgo, q).st, "ended");
    assert.strictEqual(CL.verifyOwnerState(dead, hourAgo, { ok: false }).st, "unknown");
    assert.strictEqual(CL.verifyOwnerState(dead, hourAgo, { ok: true, starts: new Map(), codexOf: new Map(), hidden: [Date.now()] }).st, "unknown");
    assert.strictEqual(CL.verifyOwnerState(dead, "", q).st, "unknown", "표시에 시각이 없으면 모름");
  });

  fs.rmSync(H, { recursive: true, force: true });
  console.log(`\n결과: ${n} 통과 / ${bad} 실패`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error("  ❌ " + (e && e.stack || e)); process.exit(1); });
