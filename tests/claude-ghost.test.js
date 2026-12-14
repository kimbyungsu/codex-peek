"use strict";
/*
 * Claude 의 낡은 '대화 잡음' 기록 치우기(src/claude-ghost.ts) — 결정 D-2026-12-13-claude-ghost-sweep.
 * 사용자 실보고(2026-12-13): 코덱드라이버 창에서 Claude 대화를 열 때마다 '다른 곳에서 열려 있음 … Open here anyway' 가 떴고 창을 닫았다 열어도 그대로였다.
 *  원인 = 전날 끝난 Claude 프로그램의 기록이 남았고, 그 번호를 다음 날 VS Code 보조 프로그램이 다시 받았다(Claude Code 는 Windows 에서 시작 시각을 견주지 않음).
 * 보는 것: 기록 읽기 · 주인이 없다는 판단(끝남 / 번호 재사용)과 모르면 두기 · 프로그램 시작 시각 묻기(실제 PowerShell 한 번) ·
 *          한 번 둘러보기가 옮길 것만 옮기고 사본을 남기는가 · 사본 정리 · 확장이 그렇게 이어 붙어 있는가.
 * ※ out/ 은 npm test 의 tsc 단계 산출물. 새로 쓴 시험이라 함수당 8개 이하.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const G = require(path.join(ROOT, "out", "claude-ghost.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const DOM = "win32:desktop-test";
const rec = (pid, o = {}) => JSON.stringify({ pid, sessionId: "s-" + pid, cwd: "D:/p", startedAt: 1797066138218, procStart: "134416249182920511", pidDomain: DOM, status: "idle", ...o });

console.log("── 기록 하나 읽기(parseSessionRecord)");
{
  const r = G.parseSessionRecord("20220.json", rec(20220));
  ok(r && r.pid === 20220 && r.sessionId === "s-20220" && r.token === "134416249182920511" && r.domain === DOM, "보통 기록 — 번호·대화·시작 시각·컴퓨터 표시를 읽음");
  const r2 = G.parseSessionRecord("20220.json", rec(20220, { procStartFt: "134416249182920999" }));
  ok(r2 && r2.token === "134416249182920999", "시작 시각 칸이 둘이면 Claude Code 와 같은 순서(procStartFt 먼저)");
  ok(G.parseSessionRecord("20220.json", "{not json") === null, "글이 깨진 기록은 판단하지 않음(null)");
  ok(G.parseSessionRecord("abc.json", rec(20220)) === null, "이름이 번호가 아닌 파일은 대상 아님");
  ok(G.parseSessionRecord("20220.json", rec(30000)) === null, "파일 이름의 번호와 안의 번호가 다르면 판단하지 않음");
  ok(G.parseSessionRecord("20220.json", JSON.stringify({ pid: 20220 })) === null, "대화 번호가 없는 기록은 판단하지 않음");
  const r3 = G.parseSessionRecord("20220.json", rec(20220, { procStart: "12:00" }));
  ok(r3 && r3.token === null, "시작 시각이 숫자 꼴이 아니면 '모름'(null)");
}

console.log("── 이 컴퓨터 표시(ownPidDomain)");
ok(G.ownPidDomain("win32", "DESKTOP-T8FPTM6") === "win32:desktop-t8fptm6", "Claude Code 와 같은 꼴(플랫폼:소문자 컴퓨터 이름)");

console.log("── 주인이 없는가(ghostVerdict)");
{
  const r = G.parseSessionRecord("20220.json", rec(20220));
  const T = "134416249182920511";
  ok(G.ghostVerdict(G.parseSessionRecord("20220.json", rec(20220, { pidDomain: "win32:other-pc" })), { running: false, startFt: null }, DOM) === "foreign", "다른 컴퓨터 표시가 붙은 기록은 건드리지 않음");
  ok(G.ghostVerdict(r, undefined, DOM) === "unknown", "프로그램 정보가 없으면 모름");
  ok(G.ghostVerdict(r, { running: "unknown", startFt: null }, DOM) === "unknown", "돌고 있는지 확인이 거부되면 모름");
  ok(G.ghostVerdict(r, { running: false, startFt: null }, DOM) === "dead", "그 번호의 프로그램이 없으면 끝난 기록");
  ok(G.ghostVerdict(r, { running: true, startFt: T }, DOM) === "live", "시작 시각이 같으면 살아 있는 주인");
  ok(G.ghostVerdict(r, { running: true, startFt: String(BigInt(T) + 30_000_000n) }, DOM) === "reused", "시작 시각이 3초 다르면 번호를 다른 프로그램이 다시 받은 것");
  ok(G.ghostVerdict(r, { running: true, startFt: String(BigInt(T) + 10_000_000n) }, DOM) === "live", "1초 차이는 같은 프로그램으로 봄(허용 2초)");
  ok(G.ghostVerdict(G.parseSessionRecord("20220.json", rec(20220, { procStart: undefined })), { running: true, startFt: T }, DOM) === "unknown", "기록에 시작 시각이 없으면 돌고 있는 번호는 모름");
}

console.log("── 프로그램 시작 시각 묻기(procQueryScript · encodedPsCommand · parseProcQuery)");
{
  const m = G.parseProcQuery("100 134416249182920511\r\n200 ?\n300 -\n400 1344\nnoise line\n", [100, 200, 300]);
  ok(m.get(100) && m.get(100).running === true && m.get(100).startFt === "134416249182920511", "시작 시각 줄 → 돌고 있음 + 시작 시각");
  ok(m.get(200) && m.get(200).running === true && m.get(200).startFt === null, "시작 시각을 못 읽은 줄('?') → 돌고 있음 + 모름");
  ok(m.get(300) && m.get(300).running === false, "없는 번호('-') → 돌지 않음");
  ok(!m.has(400), "묻지 않은 번호의 줄은 버림");
  const s = G.procQueryScript([100, -5, 1, 200]);
  ok(/@\(100,200\)/.test(s) && !/-5|,1,/.test(s), "물을 번호에서 맞지 않는 값(음수 · 0·1)은 뺌");
  ok(Buffer.from(G.encodedPsCommand("a'b\"c$d"), "base64").toString("utf16le") === "a'b\"c$d", "PowerShell 에 넘기는 글은 따옴표를 거치지 않는 꼴(UTF-16LE base64)");
  if (process.platform === "win32") {
    const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const asked = [process.pid, 99999999];
    const out = execFileSync(ps, ["-NoProfile", "-NonInteractive", "-EncodedCommand", G.encodedPsCommand(G.procQueryScript(asked))], { windowsHide: true, timeout: 60000 }).toString();
    const q = G.parseProcQuery(out, asked);
    const me = q.get(process.pid);
    // 이 시험 프로그램의 시작 시각을 Node 쪽에서도 어림한다(지금 − 돈 시간) — 같은 단위(1601년부터 100나노초)로 바꿔 몇 초 안인지 본다
    const approxFt = (BigInt(Math.round(Date.now() - process.uptime() * 1000)) + 11644473600000n) * 10000n;
    const diff = me && me.startFt ? BigInt(me.startFt) - approxFt : null;
    ok(me && me.running === true && diff !== null && (diff < 0n ? -diff : diff) < 50_000_000n, "실제 PowerShell: 이 시험 프로그램의 시작 시각이 Node 가 아는 시작 시각과 5초 안(단위·기준 시각이 맞음)");
    ok(q.get(99999999) && q.get(99999999).running === false, "실제 PowerShell: 없는 번호는 '돌지 않음'");
  } else console.log("  (Windows 가 아니라 실제 PowerShell 확인은 건너뜀)");
}

console.log("── 한 번 둘러보기(sweepClaudeGhosts)");
(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "cghost_"));
  const S = path.join(base, "sessions"), B = path.join(base, "backup");
  fs.mkdirSync(S);
  const NOW = new Date(2026, 11, 13, 17, 20, 5).getTime();
  const SELF = { pid: 4242 }; // 이 확장 실행 쪽 노릇(번호)
  const SELF_FT = String((BigInt(NOW - 7_200_000) + 11644473600000n) * 10000n); // Windows 가 알려 줄 그 시작 시각
  const withSelf = (m) => { m.set(SELF.pid, { running: true, startFt: SELF_FT }); return m; }; // 둘러보기는 자기 번호의 시작 시각도 함께 묻는다
  const put = (pid, o) => fs.writeFileSync(path.join(S, pid + ".json"), rec(pid, o));
  const T = "134416249182920511";
  put(101);                                   // 끝난 프로그램의 기록
  put(102);                                   // 번호를 다른 프로그램이 다시 받음
  put(103);                                   // 살아 있는 주인
  put(104);                                   // 시작 시각을 묻지 못함
  put(105, { pidDomain: "win32:other-pc" });  // 다른 컴퓨터 표시
  fs.writeFileSync(path.join(S, "106.json"), "{broken"); // 깨진 기록
  const running = { 101: false, 102: true, 103: true, 104: true, 105: false };
  const asked = [];
  const res = await G.sweepClaudeGhosts({
    sessionsDir: S, backupDir: B, ownDomain: DOM, self: SELF, now: () => NOW,
    isRunning: (pid) => running[pid],
    queryStarts: async (pids) => { asked.push(...pids); return withSelf(new Map([[102, { running: true, startFt: String(BigInt(T) + 864_000_000_000n) }], [103, { running: true, startFt: T }]])); },
  });
  const left = fs.readdirSync(S).sort();
  const backups = fs.existsSync(B) ? fs.readdirSync(B).sort() : [];
  ok(!left.includes("101.json") && backups.includes(G.backupName(NOW, 101)) && fs.readFileSync(path.join(B, G.backupName(NOW, 101)), "utf8") === rec(101), "끝난 프로그램의 기록은 옮김(사본이 원래 글 그대로)");
  ok(!left.includes("102.json") && res.moved.some((m) => m.pid === 102 && m.verdict === "reused"), "번호를 다시 받은 프로그램(시작 시각이 하루 다름)의 기록도 옮김");
  ok(left.includes("103.json") && left.includes("104.json"), "살아 있는 주인의 기록 · 시작 시각을 묻지 못한 기록은 그대로");
  ok(left.includes("105.json") && left.includes("106.json") && !asked.includes(105), "다른 컴퓨터 표시 · 깨진 기록은 그대로(다른 컴퓨터 것은 묻지도 않음)");

  // [구현 검증 1회차 차단 1의 입력] 판단한 뒤 같은 번호를 받은 새 Claude 가 살아 있는 기록(v1)을 쓰고, 우리가 떼어 낸 직후 또 한 번(v2) 쓴 경우 —
  // 떼어 낸 것(v1)이 판단 때와 달라 되돌리려는데 원래 자리에 더 새것(v2)이 있으므로 그것을 덮지 않고 떼어 낸 것만 버린다. 살아 있는 기록이 지워지지 않는다.
  const S2 = path.join(base, "s2"), B2 = path.join(base, "b2");
  fs.mkdirSync(S2);
  fs.writeFileSync(path.join(S2, "201.json"), rec(201));
  const v1 = rec(201, { status: "busy", procStart: "134417000000000000" }), v2 = rec(201, { status: "idle", procStart: "134417000000000000" });
  let reads = 0;
  const fsx = { ...fs,
    readFileSync: (p, e) => { const v = fs.readFileSync(p, e); if (String(p).endsWith(path.sep + "201.json") && ++reads === 1) fs.writeFileSync(p, v1); return v; },
    renameSync: (a, b) => { fs.renameSync(a, b); if (String(a).endsWith(path.sep + "201.json")) fs.writeFileSync(a, v2); },
  };
  const r2 = await G.sweepClaudeGhosts({ sessionsDir: S2, backupDir: B2, ownDomain: DOM, self: SELF, now: () => NOW, isRunning: () => false, queryStarts: async () => withSelf(new Map()), fsImpl: fsx });
  ok(fs.readFileSync(path.join(S2, "201.json"), "utf8") === v2 && fs.readdirSync(S2).length === 1 && r2.moved.length === 0 && (!fs.existsSync(B2) || fs.readdirSync(B2).length === 0), "판단 뒤에 새로 쓰인 살아 있는 기록은 지우지 않음 — 더 새것이 그 자리에 그대로 · 떼어 낸 것도 남기지 않음 · 사본 없음");

  // 낡은 기록을 떼어 낸 바로 뒤 새 Claude 가 같은 이름으로 기록을 쓴 경우 — 떼어 낸 것은 판단 때와 같으니 사본으로 거두고, 새 기록은 건드리지 않는다
  const S6 = path.join(base, "s6"), B6 = path.join(base, "b6");
  fs.mkdirSync(S6);
  fs.writeFileSync(path.join(S6, "601.json"), rec(601));
  const live6 = rec(601, { procStart: "134417000000000000" });
  const fs6 = { ...fs, renameSync: (a, b) => { fs.renameSync(a, b); if (String(a).endsWith(path.sep + "601.json")) fs.writeFileSync(a, live6); } };
  await G.sweepClaudeGhosts({ sessionsDir: S6, backupDir: B6, ownDomain: DOM, self: SELF, now: () => NOW, isRunning: () => false, queryStarts: async () => withSelf(new Map()), fsImpl: fs6 });
  ok(fs.readFileSync(path.join(S6, "601.json"), "utf8") === live6 && fs.readFileSync(path.join(B6, G.backupName(NOW, 601)), "utf8") === rec(601) && fs.readdirSync(S6).length === 1, "떼어 낸 뒤에 새로 쓰인 기록은 그대로 · 떼어 낸 낡은 기록은 사본으로");

  // 사본을 쓰지 못하면(쓰기 거부) 떼어 낸 기록을 원래 자리에 되돌린다 — 사본 없이 지우는 일이 없다
  const S3 = path.join(base, "s3"), B3 = path.join(base, "b3");
  fs.mkdirSync(S3); fs.mkdirSync(B3);
  fs.writeFileSync(path.join(S3, "301.json"), rec(301));
  const fs3 = { ...fs, writeFileSync: (p, d, o) => { if (String(p).startsWith(B3) && /\.json$/.test(String(p))) { const e = new Error("denied"); e.code = "EACCES"; throw e; } return fs.writeFileSync(p, d, o); } };
  const r3 = await G.sweepClaudeGhosts({ sessionsDir: S3, backupDir: B3, ownDomain: DOM, self: SELF, now: () => NOW, isRunning: () => false, queryStarts: async () => withSelf(new Map()), fsImpl: fs3 });
  ok(fs.readFileSync(path.join(S3, "301.json"), "utf8") === rec(301) && fs.readdirSync(S3).length === 1 && r3.moved.length === 0 && fs.readdirSync(B3).length === 0, "사본을 쓰지 못하면 원래 기록을 제자리에 되돌림(떼어 낸 것도 · 잠금 표지도 남기지 않음)");

  // [구현 검증 2 · 3 · 5회차 차단 ①] 다른 창이 지금 옮기는 중(살아 있는 그 창의 표지가 기록 폴더에 있음)이면 이 창은 옮기지 않고 물러난다 — 두 창의 떼어 내기 · 되돌리기가 겹치지 않는다.
  // 표지는 기록 폴더 안에 있으므로 하네스 폴더(사본 폴더)가 서로 다른 실행 환경이어도 같은 표지를 본다(5회차 입력: 사본 폴더 B8 은 비어 있고 다른 환경의 표지는 기록 폴더에만 있음)
  const S8 = path.join(base, "s8"), B8 = path.join(base, "b8");
  fs.mkdirSync(S8); fs.mkdirSync(B8);
  fs.writeFileSync(path.join(S8, "801.json"), rec(801));
  const otherFt = String((BigInt(NOW - 3_600_000) + 11644473600000n) * 10000n);
  const otherHolder = G.holderName({ pid: 99999, startFt: otherFt });
  fs.writeFileSync(path.join(S8, otherHolder), "");
  const r8 = await G.sweepClaudeGhosts({ sessionsDir: S8, backupDir: B8, ownDomain: DOM, self: SELF, now: () => NOW + 1000, isRunning: (pid) => pid === 99999, queryStarts: async () => withSelf(new Map([[99999, { running: true, startFt: otherFt }]])) });
  const S9 = path.join(base, "s9x"), B9 = path.join(base, "b9x");
  fs.mkdirSync(S9);
  fs.writeFileSync(path.join(S9, "901.json"), rec(901));
  const r9 = await G.sweepClaudeGhosts({ sessionsDir: S9, backupDir: B9, ownDomain: DOM, self: SELF, now: () => NOW, isRunning: () => false, queryStarts: async () => new Map() });
  ok(r8.locked === true && r8.moved.length === 0 && fs.readFileSync(path.join(S8, "801.json"), "utf8") === rec(801) && fs.readdirSync(S8).sort().join(",") === [otherHolder, "801.json"].sort().join(",") && fs.readdirSync(B8).length === 0
    && r9.locked === true && r9.moved.length === 0 && fs.existsSync(path.join(S9, "901.json")) && !fs.existsSync(B9),
    "기록 폴더에 살아 있는 다른 창의 표지가 있으면(하네스 폴더가 달라도) · 자기 시작 시각을 묻지 못하면(표지를 만들 수 없음) 기다리지 않고 물러남(기록 · 남의 표지 그대로)");

  console.log("── 잠금 표지의 주인이 끝났나(holderGone)");
  {
    const h = { pid: 99999, startFt: otherFt };
    ok(G.holderGone(h, { running: false, startFt: null }, SELF.pid) === true, "그 번호의 프로그램이 없으면 끝난 표지");
    ok(G.holderGone(h, { running: true, startFt: otherFt }, SELF.pid) === false, "시작 시각이 같으면 살아 있는 표지(멈춰 있어도 빼앗지 않음)");
    ok(G.holderGone(h, { running: true, startFt: String(BigInt(otherFt) + 10_000n) }, SELF.pid) === true, "시작 시각이 1밀리초라도 다르면 번호를 다른 프로그램이 다시 받은 것 — 끝난 표지(같은 출처의 값이라 어림 허용 없음)");
    ok(G.holderGone(h, { running: "unknown", startFt: null }, SELF.pid) === false && G.holderGone(h, undefined, SELF.pid) === false && G.holderGone(h, { running: true, startFt: null }, SELF.pid) === false, "확인이 거부됨 · 정보 없음 · 시작 시각 모름은 살아 있는 것으로 봄(물러남)");
    ok(G.holderGone({ pid: SELF.pid, startFt: SELF_FT }, { running: true, startFt: SELF_FT }, SELF.pid) === true, "이 프로그램 번호의 표지(훑기 전부터 있던 것)는 앞서 끊긴 것");
  }

  console.log("── 창 사이 잠금(withHolderLock)");
  {
    const D = path.join(base, "lockdir");
    fs.mkdirSync(D);
    let inner = null, ran = false;
    const SELF_H = { pid: SELF.pid, startFt: SELF_FT };
    const r = G.withHolderLock(D, SELF_H, new Set(), () => { ran = true; inner = G.withHolderLock(D, { pid: 77777, startFt: "134417000000000000" }, new Set(), () => "second"); return "first"; });
    ok(r.ok && r.result === "first" && ran && inner && inner.ok === false && fs.readdirSync(D).length === 0, "자기 표지를 만들고 · 일하고 · 거둠 — 그동안 들어오려는 다른 쪽은 이 표지를 보고 물러남(자기 표지도 거둠)");
    const live = G.holderName({ pid: 99999, startFt: otherFt });
    fs.writeFileSync(path.join(D, live), "");
    const r2 = G.withHolderLock(D, SELF_H, new Set(), () => "x");
    ok(r2.ok === false && fs.readdirSync(D).join(",") === live, "살아 있거나 모르는 다른 표지가 있으면 물러나고 남의 표지는 건드리지 않음");
    const r3 = G.withHolderLock(D, SELF_H, new Set([live]), () => "after-gone");
    ok(r3.ok && r3.result === "after-gone" && fs.readdirSync(D).length === 0, "주인이 끝난 표지는 지우고 들어감");
  }

  console.log("── 도중에 끊긴 옮기기의 뒷정리(recoverTakes)");
  {
    // [구현 검증 2회차 차단 ②의 입력] 같은 번호의 떼어 낸 것이 둘 남음 — 먼저 떼어 낸 낡은 기록과 나중에 떼어 낸 살아 있는 기록 · 원래 자리는 빔.
    // 목록 순서와 상관없이 나중에 떼어 낸 것(그 자리에 있던 가장 새 글)을 되돌리고, 먼저 떼어 낸 것은 사본으로 거둔다.
    const S7 = path.join(base, "s7"), B7 = path.join(base, "b7");
    fs.mkdirSync(S7);
    const live = rec(701, { procStart: "134417000000000000", status: "busy" });
    const tLive = G.takeName(701, NOW - 60_000), tOld = G.takeName(701, NOW - 120_000);
    fs.writeFileSync(path.join(S7, tLive), live);
    fs.writeFileSync(path.join(S7, tOld), rec(701));
    const n7 = G.recoverTakes(S7, B7, NOW);
    ok(n7 === 2 && fs.readFileSync(path.join(S7, "701.json"), "utf8") === live && fs.readdirSync(S7).length === 1 && fs.readFileSync(path.join(B7, G.backupName(NOW, 701)), "utf8") === rec(701), "같은 번호의 떼어 낸 것이 둘이면 나중 것(살아 있는 기록)을 되돌리고 먼저 것(낡은 기록)은 사본으로");
    const S9 = path.join(base, "s9"), B9 = path.join(base, "b9");
    fs.mkdirSync(S9);
    fs.writeFileSync(path.join(S9, "702.json"), rec(702, { status: "busy" }));
    const t702 = G.takeName(702, NOW - 60_000);
    fs.writeFileSync(path.join(S9, t702), rec(702));
    G.recoverTakes(S9, B9, NOW);
    ok(fs.readFileSync(path.join(S9, "702.json"), "utf8") === rec(702, { status: "busy" }) && !fs.existsSync(path.join(S9, t702)) && fs.readFileSync(path.join(B9, G.backupName(NOW, 702)), "utf8") === rec(702), "원래 자리에 파일이 있으면 그것을 덮지 않고 떼어 낸 것은 사본으로 거둠");
    // [구현 검증 2회차 보완 ⑥] 거두면서 사본을 더해도 최근 20개를 넘기지 않는다
    const S10 = path.join(base, "s10"), B10 = path.join(base, "b10");
    fs.mkdirSync(S10); fs.mkdirSync(B10);
    for (let i = 0; i < 20; i++) fs.writeFileSync(path.join(B10, G.backupName(NOW - (30 - i) * 86_400_000, 1000 + i)), "x");
    fs.writeFileSync(path.join(S10, "703.json"), rec(703, { status: "busy" }));
    fs.writeFileSync(path.join(S10, G.takeName(703, NOW - 60_000)), rec(703));
    G.recoverTakes(S10, B10, NOW);
    const b10 = fs.readdirSync(B10).sort();
    ok(b10.length === 20 && b10[b10.length - 1] === G.backupName(NOW, 703), "사본을 더하면 가장 오래된 것부터 정리해 20개를 유지");
  }

  console.log("── 사본 정리(pruneGhostBackups)");
  const B5 = path.join(base, "b5");
  fs.mkdirSync(B5);
  for (const n of ["20261201-100000-1.json", "20261202-100000-2.json", "20261203-100000-3.json", "notes.txt"]) fs.writeFileSync(path.join(B5, n), "x");
  const removed = G.pruneGhostBackups(B5, 2);
  const rest = fs.readdirSync(B5).sort();
  ok(removed === 1 && rest.join(",") === "20261202-100000-2.json,20261203-100000-3.json,notes.txt", "최근 것만 남기고 가장 오래된 사본만 지움 · 우리 이름이 아닌 파일은 그대로");
  ok(G.pruneGhostBackups(path.join(base, "no-such-dir"), 2) === 0, "사본 폴더가 없으면 아무것도 하지 않음");
  ok(G.GHOST_KEEP === 20, "남겨 두는 사본은 최근 20개");

  console.log("── 확장에 이어 붙은 모양(extension.ts)");
  const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  ok(/async function sweepClaudeGhostsNow\(\)[\s\S]{0,200}process\.platform !== "win32" \|\| ghostSweepRunning\) return;/.test(src), "Windows 에서만 · 한 번에 하나만 돈다");
  ok(/path\.join\(claudeHome\(\), "sessions"\)/.test(src) && /path\.join\(BRIDGE_DIR, "claude-session-ghosts"\)/.test(src), "Claude 설정 폴더의 기록을 보고, 사본은 하네스 폴더에 둔다");
  ok(/e\.code === "ESRCH" \? false : "unknown"/.test(src), "돌고 있는지 확인이 거부되면(ESRCH 가 아님) '모름'으로 넘긴다");
  ok(/"-EncodedCommand", encodedPsCommand\(procQueryScript\(pids\)\)/.test(src) && /windowsHide: true, timeout: 20000/.test(src), "시작 시각은 PowerShell 을 뒤에서(창 없이 · 시간 제한) 묻는다");
  ok(/const ghostFirst = setTimeout\(\(\) => \{ void sweepClaudeGhostsNow\(\); \}, 2000\);/.test(src) && /const ghostEvery = setInterval\(\(\) => \{ void sweepClaudeGhostsNow\(\); \}, GHOST_SWEEP_EVERY_MS\);/.test(src), "창이 켜지고 2초 뒤 한 번, 그 뒤 10분마다");
  ok(/clearTimeout\(ghostFirst\); clearInterval\(ghostEvery\);/.test(src), "창이 닫힐 때 두 시계를 거둔다");

  console.log("── 사본이 밖으로 나가지 않고 확장을 지울 때 함께 지워짐(설치 파일 · 저장소 · 같은 버전 덮어 넣기 · 제거)");
  {
    const { minimatch } = require("minimatch");
    const ign = fs.readFileSync(path.join(ROOT, ".vscodeignore"), "utf8").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#") && !s.startsWith("!"));
    const dropped = (f) => ign.some((i) => minimatch(f, i, { dot: true }));
    ok(dropped("codex-plugin/codex-peek/local-runtime/claude-session-ghosts/20261213-172005-20220.json") && dropped("out/x/Claude-Session-Ghosts/20261213-172005-20220.json") && !dropped("out/claude-ghost.js"), "설치 파일 제외 규칙: 어느 폴더에 있든 · 이름의 대소문자와 무관하게 빠지고 실행 파일(claude-ghost.js)은 실림");
    ok(fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8").split(/\r?\n/).includes("claude-session-ghosts/"), "저장소의 무시 규칙에도 있음");
    const I = require(path.join(ROOT, "install.js"));
    const ov = fs.mkdtempSync(path.join(os.tmpdir(), "cghost_ov_"));
    for (const f of ["out/extension.js", "out/claude-ghost.js", "out/local/claude-session-ghosts/20261213-172005-20220.json", "out/x/Claude-Session-Ghosts/20261213-172005-20220.json", "package.json"]) { fs.mkdirSync(path.dirname(path.join(ov, f)), { recursive: true }); fs.writeFileSync(path.join(ov, f), "x"); }
    const ents = I.sameVersionOverlayEntries(ov).map((e) => e.sourceRel.split(path.sep).join("/"));
    ok(ents.includes("out/claude-ghost.js") && !ents.some((e) => /claude-session-ghosts\//i.test(e)), "같은 버전 덮어 넣기: 일하는 쪽 폴더가 저장소의 out 아래에 있어도 사본은 확장 폴더로 복사하지 않음(대소문자 무관)");
    fs.rmSync(ov, { recursive: true, force: true });
    const U = require(path.join(ROOT, "out", "uninstall.js"));
    const bd = fs.mkdtempSync(path.join(os.tmpdir(), "cghost_un_"));
    const gd = path.join(bd, "claude-session-ghosts");
    fs.mkdirSync(gd);
    fs.writeFileSync(path.join(gd, "20261213-172005-20220.json"), rec(20220));
    U.doUninstall(bd, path.join(bd, "claude-home"));
    const gone1 = !fs.existsSync(gd);
    fs.mkdirSync(gd);
    fs.writeFileSync(path.join(gd, "20261213-172005-20221.json"), rec(20221));
    fs.writeFileSync(path.join(gd, "my-note.txt"), "keep");
    U.doUninstall(bd, path.join(bd, "claude-home"));
    ok(gone1 && fs.readdirSync(gd).join(",") === "my-note.txt", "확장을 지우면 사본을 지우고 빈 폴더도 거둠 · 우리 이름이 아닌 파일이 든 폴더는 그 파일과 함께 남김");
    // [확인 검증 1회차의 입력] 같은 Claude 폴더를 쓰는 다른 설치본의 창이 지금 옮기는 중(살아 있는 표지)이면 그 표지를 지우지 않는다 · 끊긴 옮기기의 떼어 낸 것도 건드리지 않는다
    // (남은 창이 잠금 안에서 거둔다) · 하네스가 기억해 둔 Claude 폴더(claude-home.txt)도 본다. Windows 의 프로그램 번호는 4의 배수라 999999 번은 있을 수 없다(끝난 주인).
    const sd = path.join(bd, "claude-home", "sessions");
    fs.mkdirSync(sd, { recursive: true });
    const deadH = G.holderName({ pid: 999999, startFt: "134417000000000000" }), liveH = G.holderName({ pid: process.pid, startFt: "134417000000000001" });
    const take555 = G.takeName(555, NOW - 60_000);
    fs.writeFileSync(path.join(sd, deadH), ""); fs.writeFileSync(path.join(sd, liveH), "");
    fs.writeFileSync(path.join(sd, take555), rec(555));
    fs.writeFileSync(path.join(sd, "777.json"), rec(777));
    const pinnedHome = path.join(bd, "other-claude"), sd2 = path.join(pinnedHome, "sessions");
    fs.mkdirSync(sd2, { recursive: true });
    fs.writeFileSync(path.join(sd2, deadH), "");
    fs.writeFileSync(path.join(bd, "claude-home.txt"), pinnedHome);
    U.doUninstall(bd, path.join(bd, "claude-home"));
    ok(fs.readdirSync(sd).sort().join(",") === [liveH, take555, "777.json"].sort().join(",") && fs.readdirSync(sd2).length === 0,
      "확장을 지우면 주인이 끝난 표지만 지움(살아 있는 표지 · 끊긴 옮기기의 떼어 낸 것 · 다른 기록은 그대로) · 하네스가 기억한 Claude 폴더도 봄");
    fs.rmSync(bd, { recursive: true, force: true });
  }

  try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
  console.log(`\nclaude-ghost: ${pass} 통과, ${fail} 실패`);
  if (fail) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
