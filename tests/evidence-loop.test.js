"use strict";
/*
 * [D-2026-12-23-citation-scan] 근거 재확인이 실제로 시작되고 풀리는가 — 부품이 아니라 끝까지.
 *  사고: 부품 시험은 모두 통과했는데 실제로는 2026-11-10 부터 재확인이 한 번도 시작되지 않았고(증명에 칸이 늘었는데 checkpoint 규칙이 몰랐음),
 *  12-12 부터는 의심조차 생기지 않았다(검증 모델이 인용 적는 꼴을 바꿈). 그래서 진짜 ask-start 로 의심 → 재확인 → 풀림까지 돈다(가짜 Codex · 임시 홈).
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const CLI = path.join(ROOT, "bridge", "codex-bridge.js");
const H = fs.mkdtempSync(path.join(os.tmpdir(), "evloop_"));
const WS = path.join(H, "대화 폴더"), REPO = path.join(H, "repo"); fs.mkdirSync(WS); fs.mkdirSync(path.join(REPO, "src"), { recursive: true });
process.env.CODEX_BRIDGE_HOME = H;
process.env.CODEX_HOME = path.join(H, "codex-home");
const CL = require("../bridge/contract-lib.js");
const CB = require("../bridge/codex-bridge.js");
const CC = require("../bridge/citation-check.js");
const ECH = require("../bridge/evidence-challenge.js");

const SID = "sess-evloop-01", UUID = "52345678-1234-4123-8123-123456789abc";
const w = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const body = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}_${i} = "${tag} 줄 ${i} 의 내용 ${(i * 7919) % 1000}";`).join("\n");
w(path.join(REPO, "src", "alpha.js"), body("alpha", 40));
w(path.join(H, "active", SID + ".json"), { claudeSession: SID, workspace: WS, ts: new Date().toISOString() });
w(path.join(H, "contracts", CL.wsKeyFor(WS) + ".json"), { workspace: WS, verifyMode: "always", verifyProfile: "core", verifyBudget: 0, scoutRepo: REPO }); // 연 폴더와 검토하는 저장소가 다른 프로젝트
const ROLLOUT = path.join(process.env.CODEX_HOME, "sessions", "2026", "12", "23", "rollout-2026-12-23T01-00-00-" + UUID + ".jsonl");
w(ROLLOUT, JSON.stringify({ type: "session_meta", payload: { id: UUID, cwd: WS } }) + "\n");
const CALLS = path.join(H, "calls.jsonl"), PID = path.join(H, "codex.pid"), FAKE = path.join(H, "fake-codex.js");
// 가짜 Codex — 검증 요청에는 저장소 기준 경로를 역따옴표로 인용해 답하고(읽은 흔적은 남기지 않음), 재확인 요청에는 지정된 바이트를 읽어 돌려준다. FAKE_CODEX_MODE: hang=재확인 도중 멈춤 · child=재확인을 넘겨받은 아래 프로그램이 멈춤 · fail=재확인 호출 실패 · wrong=다른 내용으로 답함 · half=이름이 half 인 파일만 다른 내용으로 답함 / FAKE_CITE=인용할 경로 · FAKE_IN=명령에 적은 글 · FAKE_OUT=명령 결과
w(FAKE, `const fs=require("fs");const p=fs.readFileSync(0,"utf8"),a=process.argv.slice(2),re=p.includes("[근거 재확인]");
fs.appendFileSync(${JSON.stringify(CALLS)},JSON.stringify({re,args:a})+"\\n");
if(re&&process.env.FAKE_CODEX_MODE==="hang"){fs.writeFileSync(${JSON.stringify(PID)},String(process.pid));setInterval(()=>{},1000);}
else if(re&&process.env.FAKE_CODEX_MODE==="child"){const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)","--",...a],{detached:true,stdio:"ignore"});fs.writeFileSync(${JSON.stringify(PID)},String(c.pid));setInterval(()=>{},1000);}
else if(re&&process.env.FAKE_CODEX_MODE==="fail")process.exit(1);
else{let out="\`"+(process.env.FAKE_CITE||"src/alpha.js")+":3~6, 9\` 의 처리가 맞습니다.\\n\\n[지적 목록 v1]\\n[지적 목록 끝]\\n검증: 통과";
if(re)out=[...p.matchAll(/^- (\\S+) (\\S+) (.+) offset=(\\d+) length=(\\d+)$/gm)].map(m=>"CH "+m[1]+" "+m[2]+" "+(process.env.FAKE_CODEX_MODE==="wrong"||(process.env.FAKE_CODEX_MODE==="half"&&/half/i.test(m[3]))?Buffer.from("틀린 답"):fs.readFileSync(m[3]).subarray(+m[4],+m[4]+ +m[5])).toString("base64")).join("\\n");
const L=(o)=>JSON.stringify({timestamp:new Date().toISOString(),type:"response_item",payload:o})+"\\n";
fs.appendFileSync(${JSON.stringify(ROLLOUT)},L({type:"message",role:"user",content:[{type:"input_text",text:"요청"}]})+L({type:"custom_tool_call",name:"exec",call_id:"c1",input:process.env.FAKE_IN||"await go(1)"})+L({type:"custom_tool_call_output",call_id:"c1",output:"Script completed\\nOutput:\\n"+(process.env.FAKE_OUT||"42")}));
fs.writeFileSync(a[a.indexOf("-o")+1],out);process.stdout.write(JSON.stringify({type:"thread.started",thread_id:${JSON.stringify(UUID)}})+"\\n");}`);
const env = { ...process.env, CLAUDE_CODE_SESSION_ID: SID, CLAUDE_PROJECT_DIR: WS, CODEX_BIN: FAKE };
for (const k of ["CODEX_BRIDGE_JOB_PROMPT_FILE", "CODEX_BRIDGE_ASK_JOB_ID", "CODEX_BRIDGE_WORKER_BRIDGE", "CODEX_BRIDGE_VERIFY_DEADLINE_AT", "NODE_OPTIONS"]) delete env[k];
const run = (args, more) => cp.spawnSync(process.execPath, [CLI, ...args], { cwd: WS, encoding: "utf8", env: { ...env, ...(more || {}) }, timeout: 90000, windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await sleep(100); } throw new Error("기다리다 못 봄: " + what); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const kill = async (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* 이미 끝남 */ } await until(() => !alive(pid), "끝난 프로그램 " + pid); };
const job = (id) => JSON.parse(fs.readFileSync(path.join(H, "ask-jobs", id + ".json"), "utf8"));
const calls = () => fs.readFileSync(CALLS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

let n = 0, bad = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log(`  ✅ [${n}] ${name}`); } catch (e) { bad++; console.log(`  ❌ ${name}\n     ${String(e && e.stack || e).split("\n").slice(0, 8).join("\n     ")}`); } };
(async () => {
  await t("인용 자리는 감싸는 기호 · 이음표 · 쉼표와 상관없이 읽고, 웹 주소 · 시각 · 숫자 묶음은 읽지 않는다", () => {
    const read = (s) => CC.scanCitations(s).map((c) => c.file + "@" + c.line + (c.ranged ? "-" + c.end : "")).join(" ");
    const cases = {
      "(a/b.js:3-9)": "a/b.js@3-9", "`a/b.js:3~9`에서": "a/b.js@3-9", "`a/b.ts:43–60, 201–224, 7`, `c.js:2`": "a/b.ts@43-60 a/b.ts@201-224 a/b.ts@7 c.js@2", "근거:a/b.js:5 확인": "a/b.js@5",
      "[b](/D:/a/b.js:5)": "/D:/a/b.js@5", "`D:/새 폴더/a b.md:8`": "D:/새 폴더/a b.md@8", "(app/[id]/page.tsx:3)": "app/[id]/page.tsx@3", "[a.js:7](x)": "a.js@7", "b.js:3, 30개": "b.js@3",
      "https://h.com/x/(app(v2))/it's/a/b.js:450 와 (https://h.com/a.js:12)와 c.js:4": "c.js@4", "(app/(group)/page.tsx:3)": "app/(group)/page.tsx@3",
      "https://h.com/a.js:12 http://h.com:80 1.2:5 10.0.0.1:80 3:00 `x.js:12px`": "",
    };
    for (const [s, want] of Object.entries(cases)) assert.strictEqual(read(s), want, s);
  });

  await t("저장소 기준으로 적은 인용은 실행 폴더가 달라도 풀고, 두 폴더에 서로 다른 같은 이름이 있거나 폴더가 맞지 않으면 풀지 않는다", () => {
    const at = (raw) => { const f = CB.resolveCitedPath(raw, [WS, WS, REPO]); return f ? path.relative(H, f).replace(/\\/g, "/") : null; };
    assert.strictEqual(at("src/alpha.js"), "repo/src/alpha.js"); assert.strictEqual(at("alpha.js"), "repo/src/alpha.js", "이름만 적은 인용");
    assert.strictEqual(at("other/alpha.js"), null, "이름만 같은 다른 폴더의 파일로 풀지 않는다");
    w(path.join(WS, "README.md"), "a"); w(path.join(REPO, "README.md"), "b\nc"); assert.strictEqual(at("README.md"), null, "어느 쪽인지 모름");
    assert.strictEqual(CB.checkCitedEvidence("`src/alpha.js:99~120` 와 `README.md:2`", [WS, REPO]).length, 1, "없는 줄은 저장소의 진짜 파일로 알아본다");
  });

  await t("읽은 흔적이 없는 인용이면 답을 받은 뒤 같은 대화에 읽기 전용으로 한 번 되물어, 맞으면 의심이 풀린다", async () => {
    const s = run(["ask-start", "--allow-new", "되물을 검증"]); assert.strictEqual(s.status, 0, s.stderr);
    const id = JSON.parse(s.stdout).jobId, r = run(["ask-wait", id]);
    assert.ok(r.status === 0 && /검증: 통과/.test(r.stdout), r.stdout + r.stderr);
    assert.ok(/\[읽기 흔적\] 확인 0\/1/.test(r.stdout), "답 끝에 읽은 흔적 수가 나온다: " + r.stdout.slice(-400));
    const c = calls(); assert.deepStrictEqual(c.map((x) => x.re), [false, true], "검증 한 번 뒤 되묻기 한 번");
    const a = c[1].args, sb = a.indexOf("--sandbox"); assert.ok(sb >= 0 && a[sb + 1] === "read-only" && sb < a.indexOf("resume") && a.includes(UUID), "같은 대화 · 읽기 전용: " + a.join(" "));
    const recs = ECH.listChallenges(WS); assert.ok(recs.length === 1 && recs[0].state === "resolved" && recs[0].files.length === 1, JSON.stringify(recs));
    assert.ok(CL.readIntegrityEvents().filter((e) => e.kind === "evidence-unseen").every((e) => e.ack === true), "의심이 닫힌다");
    assert.strictEqual(job(id).state, "succeeded");
  });

  await t("되묻는 도중에 모두 꺼져도 이미 받은 검증은 성공으로 남고 답을 그대로 돌려준다", async () => {
    w(path.join(REPO, "src", "alpha.js"), body("alpha2", 40)); // 파일이 바뀌어 새로 되물음
    const s = run(["ask-start", "되묻다 꺼질 검증"], { FAKE_CODEX_MODE: "hang" }); assert.strictEqual(s.status, 0, s.stderr);
    const id = JSON.parse(s.stdout).jobId, codex = await until(() => { try { return Number(fs.readFileSync(PID, "utf8")) || 0; } catch { return 0; } }, "되묻는 Codex");
    const worker = job(id).workerPid, bridge = CL.readAskActive(WS).pid;
    assert.strictEqual(job(id).state, "running");
    await kill(worker); await kill(bridge); await kill(codex);
    const r = run(["ask-wait", id]);
    assert.ok(r.status === 0 && /검증: 통과/.test(r.stdout) && !/도중에 꺼/.test(r.stderr), r.status + r.stdout + r.stderr);
    const j = job(id); assert.ok(j.state === "succeeded" && j.exitCode === 0 && j.checkpointRecovered === true && !j.interrupted, JSON.stringify({ state: j.state, exitCode: j.exitCode }));
  });

  await t("되묻는 도중 꺼진 의심은 바로 다음 되묻기를 막지 않는다 — 같은 파일을 다시 물어 풀고, 옛 의심은 새 의심이 대신한다", async () => {
    const open = () => CL.readIntegrityEvents().filter((e) => e.kind === "evidence-unseen" && !e.ack), old = open(); assert.strictEqual(old.length, 1, "앞 시험에서 꺼진 되묻기의 의심이 열려 있다");
    const rec = ECH.listChallenges(WS).find((c) => c.eventId === old[0].id); assert.strictEqual(rec.state, "dispatched");
    const before = calls().length, s = run(["ask-start", "이어서 받는 검증"]); assert.strictEqual(s.status, 0, s.stderr);
    const r = run(["ask-wait", JSON.parse(s.stdout).jobId]); assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(calls().slice(before).map((x) => x.re), [false, true], "다시 되묻는다");
    assert.strictEqual(open().length, 0, "열린 의심이 남지 않는다"); assert.strictEqual(ECH.readChallenge(WS, rec.challengeId).state, "outcome-unknown", "꺼진 되묻기는 닫힌다");
  });

  const asked = (q, more) => { const b = calls().length, s = run(["ask-start", q], more); assert.strictEqual(s.status, 0, s.stderr); const r = run(["ask-wait", JSON.parse(s.stdout).jobId]); assert.strictEqual(r.status, 0, r.stderr); return calls().slice(b).filter((x) => x.re).length; };
  await t("인용한 줄이 명령 결과에 나왔으면 읽은 것이고, 확인한 파일은 내용이 바뀔 때까지 다시 묻지 않는다 — 명령에 직접 적은 줄은 읽은 것이 아니다", () => {
    const line = (tag) => body(tag, 40).split("\n")[4]; // 인용한 3~6줄 안
    w(path.join(REPO, "src", "alpha.js"), body("read1", 40));
    assert.strictEqual(asked("스스로 만든 도우미로 읽은 검증", { FAKE_IN: "await readAll(files)", FAKE_OUT: "[5] " + line("read1") }), 0, "명령의 모양과 상관없이 읽은 것");
    assert.strictEqual(asked("앞에서 읽은 파일을 다시 댄 검증"), 0, "내용이 그대로다");
    w(path.join(REPO, "src", "wide.js"), body("wide", 200));
    assert.strictEqual(asked("넓은 범위를 인용한 검증", { FAKE_CITE: "src/wide.js:1~200` `src/wide.js", FAKE_OUT: body("wide", 200).split("\n")[194] }), 0, "인용한 줄은 많아도 모두 본다");
    w(path.join(REPO, "src", "alpha.js"), body("read2", 40));
    assert.strictEqual(asked("줄을 스스로 찍어 낸 검증", { FAKE_IN: "print('" + line("read2") + "')", FAKE_OUT: line("read2") }), 1, "내용이 바뀌었고, 읽은 흔적이 아니다");
  });

  await t("확인한 파일과 처음 보는 파일을 함께 대면 처음 보는 파일만 묻는다", () => {
    w(path.join(REPO, "src", "beta.js"), body("beta", 40));
    assert.strictEqual(asked("두 파일을 댄 검증", { FAKE_CITE: "src/alpha.js:3` `src/beta.js" }), 1);
    const names = ECH.listChallenges(WS).map((c) => c.files.map((f) => path.basename(f.path).toLowerCase())).filter((l) => l.includes("beta.js"));
    assert.deepStrictEqual(names, [["beta.js"]]);
  });

  await t("폴더가 다른 같은 이름의 파일은 다른 파일이다 — 앞 의심이 새 되묻기를 막지 않고, 새 의심이 앞 의심을 대신 닫지도 않는다", async () => {
    const ask = (q, more) => { const s = run(["ask-start", q], more); assert.strictEqual(s.status, 0, s.stderr); const r = run(["ask-wait", JSON.parse(s.stdout).jobId]); assert.strictEqual(r.status, 0, r.stderr); };
    for (const [mode, state] of [["fail", "outcome-unknown"], ["wrong", "failed"]]) { // 묻지 못함 · 물었는데 틀림
      w(path.join(REPO, "src", "alpha.js"), body("src_" + mode, 40)); w(path.join(REPO, "lib", "alpha.js"), body("lib_" + mode, 40));
      ask("앞 의심 " + mode, { FAKE_CODEX_MODE: mode });
      const kept = ECH.listChallenges(WS).filter((c) => c.state === state && !CL.readIntegrityEvents().find((e) => e.id === c.eventId).ack); assert.strictEqual(kept.length, 1, mode);
      const before = calls().length; ask("다른 폴더 " + mode, { FAKE_CITE: "lib/alpha.js" });
      assert.deepStrictEqual(calls().slice(before).map((x) => x.re), [false, true], mode + ": lib/alpha.js 를 되묻는다");
      assert.ok(!CL.readIntegrityEvents().find((e) => e.id === kept[0].eventId).ack, mode + ": src/alpha.js 의 의심은 그대로 열려 있다");
    }
  });

  await t("여럿 가운데 하나를 못 맞힌 되묻기가 열려 있어도 내용이 바뀐 파일은 다시 묻고, 내용이 그대로인 못 맞힌 파일은 거듭 묻지 않는다", () => {
    const both = { FAKE_CITE: "src/good.js:3` `src/half.js" };
    w(path.join(REPO, "src", "good.js"), body("good1", 40)); w(path.join(REPO, "src", "half.js"), body("half1", 40));
    assert.strictEqual(asked("하나만 맞힐 검증", { ...both, FAKE_CODEX_MODE: "half" }), 1);
    assert.strictEqual(asked("그대로인 두 파일", both), 0, "맞힌 파일은 확인됐고 못 맞힌 파일은 이미 물었다");
    w(path.join(REPO, "src", "good.js"), body("good2", 40));
    assert.strictEqual(asked("맞혔던 파일이 바뀜", { FAKE_CITE: "src/good.js" }), 1);
    w(path.join(REPO, "src", "half.js"), body("half2", 40));
    assert.strictEqual(asked("못 맞혔던 파일이 바뀜", { FAKE_CITE: "src/half.js" }), 1);
  });

  await t("되묻기는 정해 둔 시간까지만 기다린다 — 넘으면 남은 Codex 까지 끄고, Codex 의 고장으로 적지 않는다", async () => {
    let limit = 0; w(path.join(REPO, "src", "gamma.js"), body("gamma", 40));
    const ch = ECH.freezeChallenge({ eventId: "ev-limit", ws: WS, execCwd: WS, roots: [REPO], files: [path.join(REPO, "src", "gamma.js")], exposedTexts: [""], verifierSession: UUID, mode: "claude-codex", lang: "ko", campaignId: "c", askId: "a" }); assert.ok(ECH.writeChallenge(ch));
    const r = CB.maybeDispatchChallenge({ ws: WS, codexSession: UUID, challengeId: ch.challengeId, runCodexFn: (a, p, ms) => { limit = ms; return { answer: "", error: Object.assign(new Error("x"), { code: "ETIMEDOUT" }) }; } });
    assert.ok(limit === CB.RECHECK_MAX_MS && r.outcome === "outcome-unknown", JSON.stringify({ limit, r }));
    const state = JSON.stringify(CL.readProviderState()); Object.assign(process.env, { CODEX_BIN: FAKE, FAKE_CODEX_MODE: "child" });
    try { const x = CB.runCodex(["resume", UUID], "[근거 재확인] 멈출 되묻기", 2500); assert.strictEqual(x.error && x.error.code, "ETIMEDOUT"); } finally { delete process.env.CODEX_BIN; delete process.env.FAKE_CODEX_MODE; }
    const left = Number(fs.readFileSync(PID, "utf8")); assert.ok(left > 0); await until(() => !alive(left), "아래에서 돌던 프로그램도 꺼졌다"); // 리눅스는 꺼진 프로그램이 정리될 때까지 몇 ms 동안 번호가 남는다(살아남으면 끝내 실패)
    assert.strictEqual(JSON.stringify(CL.readProviderState()), state, "담당 상태 그대로");
  });

  fs.rmSync(H, { recursive: true, force: true });
  console.log(`\n결과: ${n} 통과 / ${bad} 실패`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error("  ❌ " + (e && e.stack || e)); process.exit(1); });
