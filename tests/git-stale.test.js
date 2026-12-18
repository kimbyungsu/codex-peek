/*
 * [F4 · D-2026-12-18-dashboard-weight] 정찰 지도 낡음의 git 재료를 뒤에서 받아 두기(src/git-stale.ts).
 * 실제 git 을 부르지 않는다 — 부르는 방법과 시계를 시험이 넘긴다.
 */
const G = require("../out/git-stale.js");
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const tick = () => new Promise((r) => setImmediate(r));
const res = (status, stdout) => ({ error: null, status, stdout: stdout || "" });

(async () => {
  console.log("[1] 처음 한 번만 그 자리에서 부르고, 그다음 계산은 받아 둔 재료를 쓰며 뒤에서 다음 재료를 청한다");
  {
    let t = 0; const sync = [], asyncCalls = [];
    const P = G.createGitStaleProbe({
      runSync: (repo, args) => { sync.push(args[0]); return args[0] === "rev-list" ? res(0, "3\n") : args[0] === "status" ? res(0, " M a.js\0") : res(0, "true\n"); },
      runAsync: async (repo, args) => { asyncCalls.push(args[0]); return res(0, ""); },
      now: () => t,
    });
    const r1 = P.rawFor("D:/r", "abc1234");
    ok(sync.join(",") === "rev-parse,cat-file,rev-list,status" && r1.isGit && r1.cat === "ok" && r1.count === 3 && r1.status === " M a.js\0",
      "처음에는 종전 순서 그대로 그 자리에서 네 번 부르고 재료를 해석한다");
    t = 1000;
    const r2 = P.rawFor("D:/r", "abc1234");
    ok(sync.length === 4 && r2 === r1 && P.busyCount() === 1 && asyncCalls[0] === "rev-parse",
      "다음 계산은 그 자리에서 부르지 않고 받아 둔 재료를 쓰며, 다음 재료를 뒤에서 청한다");
  }

  console.log("[2] 새 커밋 뒤 새로고침 → 다음 자동 갱신: 첫 계산만 지난 재료, 그다음 계산은 새 재료(길어야 한 차례 늦음 — 구현 검증 1회차의 재현 순서)");
  {
    let t = 0, syncN = 0, asyncN = 0, count = 0, release = null; let gate = new Promise((r) => (release = r));
    const P = G.createGitStaleProbe({
      runSync: (repo, args) => { syncN++; return args[0] === "rev-list" ? res(0, String(count)) : res(0, "true"); },
      runAsync: async (repo, args) => { asyncN++; await gate; return args[0] === "rev-list" ? res(0, String(count)) : res(0, "true"); },
      now: () => t,
    });
    const r0 = P.rawFor("D:/r", "abc1234");          // 0초 — 처음 계산(그 자리에서)
    count = 1;                                       // 새 커밋 하나
    t = 5000; const r5 = P.rawFor("D:/r", "abc1234");  // 5초 — 사용자가 누른 새로고침
    const r5b = P.rawFor("D:/r", "abc1234");          // 같은 때 한 번 더(앞의 청이 아직 도는 중)
    const inflight = P.busyCount(), asyncBefore = asyncN; // 청 하나만 시작됨(첫 git 호출에서 기다리는 중)
    release(); for (let i = 0; i < 20; i++) await tick();
    t = 17000; const r17 = P.rawFor("D:/r", "abc1234"); // 17초 — 다음 자동 갱신
    ok(r0.count === 0 && r5.count === 0 && r5b.count === 0 && inflight === 1 && asyncBefore === 1,
      "새로고침 때는 지난 재료를 쓰되 새 재료를 뒤에서 청하고, 앞의 청이 도는 동안에는 겹쳐 청하지 않는다");
    ok(r17.count === 1 && syncN === 4, "바로 다음 계산은 새 재료(새 커밋 1건)를 쓴다 — 그 자리에서 다시 부르지 않음");
  }

  console.log("[2-2] 앞의 조회가 커밋 수를 먼저 읽은 뒤 새 커밋과 새로고침이 와도 그 청을 잃지 않는다(구현 검증 2회차의 재현 순서)");
  {
    let count = 0, release = null; const gate = new Promise((r) => (release = r)); let held = false;
    const P = G.createGitStaleProbe({
      runSync: (repo, args) => (args[0] === "rev-list" ? res(0, String(count)) : res(0, "true")),
      runAsync: async (repo, args) => {
        if (args[0] === "rev-list") return res(0, String(count));           // 지금의 커밋 수를 읽고
        if (args[0] === "status" && !held) { held = true; await gate; }   // 첫 조회만 작업 파일 목록에서 잠시 멈춤
        return res(0, "true");
      },
      now: () => 0,
    });
    P.rawFor("D:/r", "abc1234");                    // 처음 계산(그 자리에서 · 0건)
    P.rawFor("D:/r", "abc1234");                    // 자동 갱신 — 뒤에서 조회 시작
    for (let i = 0; i < 10; i++) await tick();      // 그 조회가 커밋 수 0건을 읽고 작업 파일 목록에서 멈춤
    count = 1;                                      // 새 커밋
    const atRefresh = P.rawFor("D:/r", "abc1234");  // 사용자가 누른 새로고침 — 앞의 조회가 아직 도는 중
    release(); for (let i = 0; i < 30; i++) await tick();
    const next = P.rawFor("D:/r", "abc1234");       // 다음 자동 갱신
    ok(atRefresh.count === 0 && next.count === 1, "도는 동안 들어온 청은 앞의 조회가 끝난 뒤 한 번 더 조회되어, 바로 다음 계산이 새 커밋 1건을 쓴다");
  }

  console.log("[3] 재료를 읽는 규칙은 종전 그대로 — 저장소 아님 · 기준 커밋 소실 · 실행 실패는 신호 없음");
  {
    const calls = [];
    const mk = (map) => (args) => { calls.push(args[0]); return map[args[0]] || res(0, ""); };
    const notGit = G.readGitStaleSync(mk({ "rev-parse": res(128, "") }), "abc1234");
    ok(!notGit.isGit && notGit.cat === "none" && notGit.count === null && notGit.status === null && calls.join(",") === "rev-parse",
      "저장소가 아니면 더 부르지 않고 신호 없음");
    const lost = G.readGitStaleSync(mk({ "rev-parse": res(0, "true"), "cat-file": res(1, "") }), "abc1234");
    const failed = G.readGitStaleSync(mk({ "rev-parse": res(0, "true"), "cat-file": { error: new Error("ENOENT"), status: null, stdout: "" }, status: res(128, "") }), "abc1234");
    const lostA = await G.readGitStaleAsync(async (args) => (args[0] === "cat-file" ? res(1, "") : res(0, "true")), "abc1234");
    ok(lost.cat === "lost" && lost.count === null && failed.cat === "none" && failed.status === null && lostA.cat === "lost" && lostA.count === null,
      "기준 커밋이 없어지면 소실 · 확인 실패는 신호 없음 — 뒤에서 읽어도 같은 판정");
  }

  console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();
