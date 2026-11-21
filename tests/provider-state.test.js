"use strict";
/*
 * [2단계 묶음 1-가 · docs/AUTO-NEED-STATE-2026-11-21.md 3-1] 담당 상태 한 곳 시험.
 * 기록 규칙 — 일시 거절 간격 5→10→20→40→60→60분 · 어느 기능이든 성공=회복·간격 처음 · 설정 문제=다음 시도 시각 없음 ·
 *   같은 묶음(앞 실패 전에 이미 띄운 호출)의 실패는 간격을 올리지 않음 · 마지막 성공보다 먼저 시작한 실패는 버림 ·
 *   띄우기만 확인(버전 확인)=설정 문제만 풂(일시 거절은 못 풂) · 비밀값 가림·300자 · 칸 상한 32 · 손상 파일 · 잠금 실패에도 던지지 않음.
 * 실패 성질 분류(범주 규칙 · 담당이 남긴 문구 무관) · 칸 열쇠(실행 환경마다 · 홈이 다르면 다른 칸 · 키 없음=none 칸).
 * 배선 — 가짜 Codex 로 정찰 호출·정밀형 점검(기능이 달라도 같은 칸 · 다른 기능 성공이 회복) · 실행 파일 없음=설정 문제 ·
 *   가짜 도우미 Claude(성공·실패·명령줄 없음) · 나머지 호출 자리는 소스 확인.
 * 격리: 임시 CODEX_BRIDGE_HOME · 빈 PATH · 가짜 실행 파일(node 스크립트) — 실제 모델 호출 없음.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "pstate-home-"));
process.env.CODEX_BRIDGE_HOME = HOME;
delete process.env.CODEX_HOME;
delete process.env.CODEX_BIN;
delete process.env.DEEPSEEK_API_KEY;
const ROOT = path.join(__dirname, "..");
const CL = require("../bridge/contract-lib.js");

let n = 0;
const pending = [];
const t = (name, fn) => { pending.push([name, fn]); };
const reset = () => { try { fs.unlinkSync(CL.PROVIDER_STATE_FILE); } catch { /* 없음 */ } };
const slotOf = (key) => { const st = CL.readProviderState(); return st && st.slots ? st.slots[key] : undefined; };
const T0 = Date.parse("2026-11-21T10:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const MIN = 60000;
const K = CL.providerSlotKey("codex", "aaaa1111bbbb2222cccc");

t("[1] 일시 거절 간격 — 5·10·20·40·60·60분 · 성공하면 회복·간격 처음 · 다시 실패하면 5분부터", () => {
  reset();
  const want = [5, 10, 20, 40, 60, 60];
  let now = T0;
  for (let i = 0; i < want.length; i++) {
    now += 90 * MIN; // 앞 실패 뒤에 시작한 호출(같은 묶음 아님)
    const r = CL.recordProviderOutcome(K, "scout", false, "transient", "exit=1", { now, startedAt: iso(now - 1000) });
    assert.deepStrictEqual(r, { ok: true });
    const s = slotOf(K);
    assert.strictEqual(s.state, "transient");
    assert.strictEqual(s.failStreak, i + 1);
    assert.strictEqual(Date.parse(s.nextTryAt) - now, want[i] * MIN, (i + 1) + "번째 간격");
  }
  now += MIN;
  CL.recordProviderOutcome(K, "enrich", true, null, "", { now, startedAt: iso(now - 500) });
  const ok = slotOf(K);
  assert.strictEqual(ok.state, "ok"); assert.strictEqual(ok.failStreak, 0); assert.strictEqual(ok.nextTryAt, null);
  assert.strictEqual(ok.lastOkFeature, "enrich", "다른 기능의 성공이 회복");
  assert.strictEqual(ok.since, iso(now));
  now += 10 * MIN;
  CL.recordProviderOutcome(K, "scout", false, "transient", "exit=1", { now, startedAt: iso(now - 1000) });
  assert.strictEqual(slotOf(K).failStreak, 1); assert.strictEqual(Date.parse(slotOf(K).nextTryAt) - now, 5 * MIN);
});

t("[2] 보기 — 다음 시도 시각 전엔 기다림 · 시각이 되면 기다림 아님 · 기록 없음=unknown", () => {
  reset();
  assert.deepStrictEqual(CL.providerSlotView(K, T0), { state: "unknown", waiting: false });
  CL.recordProviderOutcome(K, "scout", false, "transient", "exit=1", { now: T0, startedAt: iso(T0 - 1) });
  assert.strictEqual(CL.providerSlotView(K, T0 + 4 * MIN).waiting, true);
  assert.strictEqual(CL.providerSlotView(K, T0 + 5 * MIN).waiting, false);
  const v = CL.providerSlotView(K, T0 + 4 * MIN);
  assert.strictEqual(v.state, "transient"); assert.strictEqual(v.lastFailFeature, "scout"); assert.strictEqual(v.failStreak, 1);
});

t("[3] 같은 묶음 — 앞 실패보다 먼저 시작한 호출의 실패는 간격을 올리지 않고 다음 시도 시각도 그대로", () => {
  reset();
  CL.recordProviderOutcome(K, "scout", false, "transient", "a", { now: T0, startedAt: iso(T0 - 1000) });
  const first = slotOf(K).nextTryAt;
  CL.recordProviderOutcome(K, "enrich", false, "transient", "b", { now: T0 + 2000, startedAt: iso(T0 - 500) });
  const s = slotOf(K);
  assert.strictEqual(s.failStreak, 1, "같은 묶음=간격 그대로");
  assert.strictEqual(s.nextTryAt, first, "다음 시도 시각 그대로");
  assert.strictEqual(s.lastFailFeature, "enrich", "마지막 실패 정보는 갱신");
  const later = T0 + 10 * MIN;
  CL.recordProviderOutcome(K, "scout", false, "transient", "c", { now: later, startedAt: iso(later - 1000) });
  assert.strictEqual(slotOf(K).failStreak, 2); assert.strictEqual(Date.parse(slotOf(K).nextTryAt) - later, 10 * MIN);
});

t("[4] 늦게 끝난 옛 실패 — 마지막 성공보다 먼저 시작한 실패는 버림 · 앞 실패보다 먼저 시작한 성공은 그대로 회복", () => {
  reset();
  CL.recordProviderOutcome(K, "verify", true, null, "", { now: T0, startedAt: iso(T0 - 60000) });
  const r = CL.recordProviderOutcome(K, "scout", false, "transient", "late", { now: T0 + 5000, startedAt: iso(T0 - 30000) });
  assert.deepStrictEqual(r, { ok: true, ignored: "stale-loser" });
  assert.strictEqual(slotOf(K).state, "ok");
  CL.recordProviderOutcome(K, "scout", false, "transient", "x", { now: T0 + 10 * MIN, startedAt: iso(T0 + 10 * MIN - 1000) });
  CL.recordProviderOutcome(K, "enrich", true, null, "", { now: T0 + 11 * MIN, startedAt: iso(T0 + 9 * MIN) });
  assert.strictEqual(slotOf(K).state, "ok", "실제 답을 받은 성공은 시작 시각과 무관하게 회복");
});

t("[5] 설정 문제 — 다음 시도 시각 없음·간격 0 · 띄우기만 확인(버전)은 설정 문제를 풀고 일시 거절은 못 풂", () => {
  reset();
  CL.recordProviderOutcome(K, "readiness", false, "config", "cli-not-found", { now: T0, fp: "fp-1" });
  let s = slotOf(K);
  assert.strictEqual(s.state, "config"); assert.strictEqual(s.nextTryAt, null); assert.strictEqual(s.failStreak, 0); assert.strictEqual(s.fp, "fp-1");
  assert.strictEqual(CL.providerSlotView(K, T0 + MIN).waiting, false, "설정 문제는 기다림이 아니라 사람 몫");
  CL.recordProviderOutcome(K, "readiness", true, null, "", { now: T0 + MIN, evidence: "launch" });
  s = slotOf(K);
  assert.strictEqual(s.state, "ok"); assert.strictEqual(s.lastLaunchOkFeature, "readiness"); assert.strictEqual(s.lastOkAt, undefined, "실제 호출 성공 시각은 남기지 않음");
  CL.recordProviderOutcome(K, "scout", false, "transient", "limit", { now: T0 + 2 * MIN, startedAt: iso(T0 + 2 * MIN - 10) });
  const r = CL.recordProviderOutcome(K, "readiness", true, null, "", { now: T0 + 3 * MIN, evidence: "launch" });
  assert.deepStrictEqual(r, { ok: true, ignored: "kept-transient" });
  assert.strictEqual(slotOf(K).state, "transient", "버전 확인은 거절 중인지 모름 — 일시 거절 유지");
  CL.recordProviderOutcome(K, "scout", false, "config", "gone", { now: T0 + 20 * MIN });
  assert.strictEqual(slotOf(K).failStreak, 0, "설정 문제로 바뀌면 간격 수는 0");
  assert.strictEqual(slotOf(K).nextTryAt, null);
});

t("[6] 실패 성질 분류 — 실행 파일·키 없음·띄우기 자체 실패=설정 문제 · 띄운 뒤 실패=일시 거절(문구 무관)", () => {
  const c = CL.classifyProviderFailure;
  assert.strictEqual(c({ cliMissing: true }), "config");
  assert.strictEqual(c({ configMissing: true, launched: true }), "config");
  assert.strictEqual(c({ launched: false, spawnErrorCode: "ENOENT" }), "config");
  assert.strictEqual(c({ launched: false, spawnErrorCode: "EACCES" }), "config");
  assert.strictEqual(c({ launched: false, spawnErrorCode: "EFTYPE" }), "config", "실행 파일 형식 아님(Windows)");
  assert.strictEqual(c({ launched: true, spawnErrorCode: "ETIMEDOUT" }), "transient");
  assert.strictEqual(c({ launched: false, spawnErrorCode: "ENOBUFS" }), "transient");
  assert.strictEqual(c({ launched: true, detail: "You've hit your usage limit" }), "transient");
  assert.strictEqual(c({ launched: true, detail: "전혀 다른 문장" }), "transient");
  assert.strictEqual(c({}), "transient");
  assert.strictEqual(c(null), "transient");
});

t("[7] 비밀값 가림 — 토큰·이메일·긴 덩어리는 가리고 제어 문자는 공백 · 300자 · 기록에도 가린 문장만", () => {
  const raw = "Authorization: Bearer abc.def\nsk-1234567890abcdef user a.b@example.com " + "f".repeat(40) + "\u0007 end";
  const r = CL.redactProviderDetail(raw);
  assert.ok(!r.includes("sk-1234567890abcdef") && !r.includes("abc.def") && !r.includes("a.b@example.com") && !r.includes("f".repeat(40)), r);
  assert.ok(r.includes("[가림]") && r.endsWith("end") && !/[\u0000-\u001f]/.test(r));
  assert.strictEqual(CL.redactProviderDetail("가".repeat(500)).length, 300);
  reset();
  CL.recordProviderOutcome(K, "scout", false, "transient", raw, { now: T0 });
  assert.strictEqual(slotOf(K).failDetail, r);
  assert.ok(!fs.readFileSync(CL.PROVIDER_STATE_FILE, "utf8").includes("sk-1234567890abcdef"));
  // [구현 검증 2회차 blocker · ab-7] 앞머리 없는 짧은 키도 '실제로 쓴 값'이면 꼴·길이와 무관하게 가림
  const short = "k9Zq2";
  assert.ok(!CL.redactProviderDetail("401 invalid key " + short + " given", [short]).includes(short));
  // [구현 검증 3회차 blocker] 길이 조건 없음 — 3자·1자 키도 실제로 쓴 값이면 가림
  assert.ok(!CL.redactProviderDetail("bad key Qz7 here", ["Qz7"]).includes("Qz7"));
  assert.ok(!CL.redactProviderDetail("key=X;", ["X"]).includes("X"));
  assert.strictEqual(CL.redactProviderDetail("그대로", ["", null, undefined]), "그대로", "빈 값은 무시");
  reset();
  CL.recordProviderCall(K, "scout", { ok: false, launched: true, detail: "HTTP 401 body: key=" + short + " bad", secrets: [short] });
  assert.ok(!fs.readFileSync(CL.PROVIDER_STATE_FILE, "utf8").includes(short), "기록 파일에 키 원문 없음");
  assert.ok(slotOf(K).failDetail.includes("[가림]"));
});

t("[8] 칸 열쇠 — 실행 환경마다(홈이 다르면 다른 칸) · 경로 대소문자 무관 · 키 없음=none 칸 · 모르는 종류 거부", () => {
  const inv = { file: "C:/x/codex.exe", args: [] };
  assert.strictEqual(CL.codexProviderKey(inv, "C:/h1"), CL.codexProviderKey({ file: "c:\\X\\codex.exe", args: [] }, "c:\\H1"));
  assert.notStrictEqual(CL.codexProviderKey(inv, "C:/h1"), CL.codexProviderKey(inv, "C:/h2"));
  assert.notStrictEqual(CL.codexProviderKey(inv, "C:/h1"), CL.codexProviderKey({ file: process.execPath, args: ["a.js"] }, "C:/h1"));
  assert.ok(/^codex\|[0-9a-f]{16}$/.test(CL.codexProviderKey(inv)));
  process.env.CODEX_HOME = "C:/h9";
  try { assert.strictEqual(CL.codexProviderKey(inv), CL.codexProviderKey(inv, "C:/h9"), "기본 홈=CODEX_HOME"); } finally { delete process.env.CODEX_HOME; }
  assert.strictEqual(CL.claudeHelperProviderKey(null), "claude-helper|none");
  assert.notStrictEqual(CL.claudeHelperProviderKey({ file: "C:/c/claude.exe", args: [] }, { CLAUDE_CONFIG_DIR: "C:/a" }), CL.claudeHelperProviderKey({ file: "C:/c/claude.exe", args: [] }, { CLAUDE_CONFIG_DIR: "C:/b" }));
  const e0 = CL.economyProviderKey();
  assert.deepStrictEqual(e0, { key: "economy:deepseek|none", keyMissing: true, secrets: [] });
  process.env.DEEPSEEK_API_KEY = "sk-test-aaaaaaaaaaaaaaaa";
  try {
    const e1 = CL.economyProviderKey();
    assert.strictEqual(e1.keyMissing, false); assert.ok(/^economy:deepseek\|[0-9a-f]{16}$/.test(e1.key));
    process.env.DEEPSEEK_API_KEY = "sk-test-bbbbbbbbbbbbbbbb";
    assert.notStrictEqual(CL.economyProviderKey().key, e1.key, "다른 계정 키=다른 칸");
  } finally { delete process.env.DEEPSEEK_API_KEY; }
  // [구현 검증 2회차 blocker] PATH 이름 'codex' 는 PATH 마다 실제 파일이 다를 수 있다 — 칸은 찾은 파일에 묶임
  const dA = fs.mkdtempSync(path.join(os.tmpdir(), "pstate-pa-")), dB = fs.mkdtempSync(path.join(os.tmpdir(), "pstate-pb-"));
  const exe = process.platform === "win32" ? "codex.cmd" : "codex";
  for (const d of [dA, dB]) { fs.writeFileSync(path.join(d, exe), process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n"); if (process.platform !== "win32") fs.chmodSync(path.join(d, exe), 0o755); }
  const envOf = (d) => ({ PATH: d, Path: d, PATHEXT: process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD" });
  const bare = { file: "codex", args: [] };
  assert.notStrictEqual(CL.codexProviderKey(bare, "C:/h1", envOf(dA)), CL.codexProviderKey(bare, "C:/h1", envOf(dB)), "PATH 가 가리키는 실행 파일이 다르면 다른 칸");
  assert.strictEqual(CL.codexProviderKey(bare, "C:/h1", envOf(dA)), CL.codexProviderKey({ file: path.join(dA, exe), args: [] }, "C:/h1", envOf(dB)), "이름으로 찾은 파일=그 경로를 직접 준 것과 같은 칸");
  assert.strictEqual(CL.providerExecIdentity("codex", envOf(EMPTY_DIR)), "codex", "못 찾으면 이름 그대로(설정 문제 칸)");
  assert.strictEqual(CL.providerSlotKey("bogus", "x"), "");
  assert.deepStrictEqual(CL.recordProviderOutcome("bogus|x", "scout", true), { ok: false, reason: "bad-key" });
  assert.deepStrictEqual(CL.recordProviderOutcome("codex", "scout", true), { ok: false, reason: "bad-key" });
});

t("[9] 손상 파일=새로 시작 · 칸 상한 32(오래된 칸부터) · 잠금이 막혀도 던지지 않고 실패만 돌려줌", () => {
  reset();
  fs.writeFileSync(CL.PROVIDER_STATE_FILE, "{not json");
  assert.strictEqual(CL.readProviderState(), null);
  assert.strictEqual(CL.providerSlotView(K).damaged, true);
  assert.deepStrictEqual(CL.recordProviderOutcome(K, "scout", true, null, "", { now: T0 }), { ok: true });
  assert.deepStrictEqual(Object.keys(CL.readProviderState().slots), [K]);
  reset();
  for (let i = 0; i < 33; i++) CL.recordProviderOutcome(CL.providerSlotKey("codex", "k" + String(i).padStart(3, "0")), "scout", true, null, "", { now: T0 + i * 1000 });
  const keys = Object.keys(CL.readProviderState().slots);
  assert.strictEqual(keys.length, 32);
  assert.ok(!keys.includes(CL.providerSlotKey("codex", "k000")) && keys.includes(CL.providerSlotKey("codex", "k032")), "가장 오래된 칸이 빠짐");
  const lock = CL.PROVIDER_STATE_FILE + ".lock";
  fs.writeFileSync(lock, process.pid + "-held");
  try {
    let r;
    assert.doesNotThrow(() => { r = CL.recordProviderCall(K, "scout", { ok: true }); });
    assert.strictEqual(r.ok, false); assert.ok(/lock/.test(String(r.reason)), String(r.reason));
  } finally { try { fs.unlinkSync(lock); } catch { /* 없음 */ } }
});

// ── 배선 — 가짜 Codex(node 스크립트) ──
const FIX = fs.mkdtempSync(path.join(os.tmpdir(), "pstate-fix-"));
const FAKE_CODEX = path.join(FIX, "fake-codex.js");
fs.writeFileSync(FAKE_CODEX, [
  "const fs = require('fs');",
  "const a = process.argv.slice(2); const i = a.indexOf('-o'); const mode = process.env.FAKE_CODEX_MODE || 'ok';",
  "let input = ''; process.stdin.on('data', (d) => { input += d; }); process.stdin.on('end', () => {",
  "  if (mode === 'ok') { if (i >= 0) fs.writeFileSync(a[i + 1], 'ready map'); process.exit(0); }",
  "  if (mode === 'limit') { process.stderr.write(\"You've hit your usage limit. Try again at 8:26 AM.\"); process.exit(1); }",
  "  if (mode === 'other') { process.stderr.write('something else entirely'); process.exit(2); }",
  "  process.exit(0);",
  "});",
].join("\n"));
const EMPTY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "pstate-nopath-"));
const withEnv = (vars, fn) => {
  const saved = {}; for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] === null) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
};

t("[10] 배선 — 정찰(Codex) 성공·사용 한도·다른 문구 실패가 한 칸에 · 정밀형 점검 성공이 회복 · 실행 파일 없음=설정 문제", () => {
  reset();
  const SP = require("../bridge/scout-providers.js");
  const MP = require("../bridge/map-probe.js");
  const CB = require("../bridge/codex-bridge.js");
  withEnv({ CODEX_BIN: FAKE_CODEX }, () => {
    const inv = CB.resolveCodex();
    const key = CL.codexProviderKey(inv);
    withEnv({ FAKE_CODEX_MODE: "ok" }, () => assert.strictEqual(SP.PROVIDERS.codex.invoke({ preface: "", md: "m" }).ok, true));
    assert.strictEqual(slotOf(key).state, "ok"); assert.strictEqual(slotOf(key).lastOkFeature, "scout");
    withEnv({ FAKE_CODEX_MODE: "limit" }, () => assert.strictEqual(SP.PROVIDERS.codex.invoke({ preface: "", md: "m" }).ok, false));
    let s = slotOf(key);
    assert.strictEqual(s.state, "transient"); assert.strictEqual(s.failStreak, 1); assert.ok(s.failDetail.includes("usage limit"), s.failDetail);
    withEnv({ FAKE_CODEX_MODE: "other" }, () => SP.PROVIDERS.codex.invoke({ preface: "", md: "m" }));
    s = slotOf(key);
    assert.strictEqual(s.state, "transient", "문구가 달라도 같은 범주"); assert.strictEqual(s.failKind, "transient");
    withEnv({ FAKE_CODEX_MODE: "ok" }, () => assert.strictEqual(MP.probePrecision({ inv }).rec.ok, true));
    s = slotOf(key);
    assert.strictEqual(s.state, "ok", "다른 기능(정밀형 점검)의 성공이 같은 칸을 회복"); assert.strictEqual(s.lastOkFeature, "readiness"); assert.strictEqual(s.nextTryAt, null);
  });
  const ghost = { file: path.join(FIX, "nope", "codex.exe"), args: [] };
  assert.strictEqual(MP.probePrecision({ inv: ghost }).rec.ok, false);
  const g = slotOf(CL.codexProviderKey(ghost));
  assert.strictEqual(g.state, "config"); assert.strictEqual(g.failDetail, "cli-not-found"); assert.strictEqual(g.nextTryAt, null);
  // [구현 검증 2회차 blocker] 파일은 있는데 실행 전에 실패(Windows=실행 파일 형식 아님 · POSIX=권한 없음) → 설정 문제(일시 거절 아님)
  const notExec = path.join(FIX, "not-exec.txt"); fs.writeFileSync(notExec, "x"); if (process.platform !== "win32") fs.chmodSync(notExec, 0o644);
  const bad = { file: notExec, args: [] };
  assert.strictEqual(MP.probePrecision({ inv: bad }).rec.ok, false);
  assert.strictEqual(slotOf(CL.codexProviderKey(bad)).state, "config", "실행 전 실패 종류를 넘김 — " + JSON.stringify(slotOf(CL.codexProviderKey(bad))));
  // 버전 확인 점검: 못 고른 까닭이 설정 문제일 때만 설정 문제 칸 · 기능 확인 시간 초과·취소는 남기지 않음
  assert.strictEqual(MP.selfWhyIsConfig("cli-not-found: claude-not-found"), true);
  assert.strictEqual(MP.selfWhyIsConfig("claude-too-old: PATH=2.0.1"), true);
  assert.strictEqual(MP.selfWhyIsConfig("claude-shell-only"), true);
  assert.strictEqual(MP.selfWhyIsConfig("call-failed: capability-timeout"), false);
  assert.strictEqual(MP.selfWhyIsConfig("cancelled"), false);
  withEnv({ CODEX_BIN: null, PATH: EMPTY_DIR, Path: EMPTY_DIR }, () => {
    const inv0 = CB.resolveCodex();
    assert.strictEqual(SP.PROVIDERS.codex.preflight().ok, false);
    assert.strictEqual(slotOf(CL.codexProviderKey(inv0)).state, "config", "정찰 사전 점검의 실행 파일 없음=설정 문제");
  });
});

// ── 배선 — 가짜 도우미 Claude ──
const FAKE_CLAUDE = path.join(FIX, "fake-claude.js");
const NEW_HELP = ["--output-format", "--safe-mode", "--tools", "--strict-mcp-config", "--no-session-persistence", "--json-schema", "--setting-sources", "--disallowedTools", "--model"];
fs.writeFileSync(FAKE_CLAUDE, [
  "const args = process.argv.slice(2);",
  "const say = () => { process.stdout.write('Usage: claude [options]\\n' + " + JSON.stringify(NEW_HELP.map((f) => "  " + f + " <x>").join("\n") + "\n") + "); process.exit(0); };",
  "if (args.includes('--help')) { const ms = Number(process.env.FAKE_HELP_SLEEP || 0); if (ms) setTimeout(say, ms); else say(); return; }",
  "if (args.includes('--version')) { process.stdout.write('2.1.296 (Claude Code)\\n'); process.exit(0); }",
  "let input = ''; process.stdin.on('data', (d) => { input += d; }); process.stdin.on('end', () => {",
  "  const mode = process.env.FAKE_MODE || 'ok'; const mi = args.indexOf('--model'); const model = mi >= 0 ? args[mi + 1] : '';",
  "  const refusal = () => { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, subtype: 'success', stop_reason: 'refusal', modelUsage: { [model || 'fake-default']: {} }, result: 'flagged' })); process.exit(1); };",
  "  if (mode === 'exit1') { process.stdout.write(JSON.stringify({ type: 'result', is_error: true, subtype: 'error_during_execution' })); process.exit(1); }",
  "  if (mode === 'refuse-all') return refusal();",
  "  if (mode === 'refuse-nomodel' && !model) return refusal();",
  "  if (mode === 'refuse-then-exit1') { if (!model) return refusal(); process.stdout.write(JSON.stringify({ type: 'result', is_error: true, subtype: 'error_during_execution' })); process.exit(1); }",
  "  if (mode === 'refuse-then-empty') { if (!model) return refusal(); process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: '' })); process.exit(0); }",
  "  if (mode === 'empty') { process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: '' })); process.exit(0); }",
  "  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result: 'answer', modelUsage: { [model || 'fake-default']: {} } }));",
  "});",
].join("\n"));

t("[11] 배선 — 도우미 Claude: 성공=회복(기능 이름) · 비정상 종료=일시 거절 · 명령줄 없음=none 칸 설정 문제", () => {
  reset();
  const CH = require("../bridge/claude-helper.js");
  const env = { PATH: EMPTY_DIR, Path: EMPTY_DIR, PATHEXT: process.env.PATHEXT || "", SystemRoot: process.env.SystemRoot || "", TEMP: os.tmpdir(), TMP: os.tmpdir(), CODEX_BRIDGE_CLAUDE_BIN: FAKE_CLAUDE };
  const key = CL.claudeHelperProviderKey({ file: process.execPath, args: [FAKE_CLAUDE] }, env);
  const r1 = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env, flow: "scout" });
  assert.strictEqual(r1.ok, true, JSON.stringify(r1));
  assert.strictEqual(slotOf(key).state, "ok"); assert.strictEqual(slotOf(key).lastOkFeature, "scout");
  const r2 = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: Object.assign({}, env, { FAKE_MODE: "exit1" }), flow: "enrich" });
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(slotOf(key).state, "transient"); assert.strictEqual(slotOf(key).lastFailFeature, "enrich");
  const env0 = { PATH: EMPTY_DIR, Path: EMPTY_DIR, PATHEXT: process.env.PATHEXT || "", SystemRoot: process.env.SystemRoot || "", TEMP: os.tmpdir(), TMP: os.tmpdir() };
  const r3 = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: env0 });
  assert.strictEqual(r3.ok, false); assert.strictEqual(r3.key, "cli-missing");
  const none = slotOf("claude-helper|none");
  assert.strictEqual(none.state, "config"); assert.strictEqual(none.lastFailFeature, "helper"); assert.ok(none.failDetail.startsWith("cli-missing"));
});

t("[11-2] 도우미 — 기록은 최종 결과로 한 번(거절 뒤 다른 모델 성공=회복 · 빈 답=일시 거절 · 끝까지 거절=기록 안 함 · 기능 확인 시간 초과=기록 안 함) · 비동기도 같음", async () => {
  reset();
  const CH = require("../bridge/claude-helper.js");
  const env = { PATH: EMPTY_DIR, Path: EMPTY_DIR, PATHEXT: process.env.PATHEXT || "", SystemRoot: process.env.SystemRoot || "", TEMP: os.tmpdir(), TMP: os.tmpdir(), CODEX_BRIDGE_CLAUDE_BIN: FAKE_CLAUDE };
  const key = CL.claudeHelperProviderKey({ file: process.execPath, args: [FAKE_CLAUDE] }, env);
  const e = (extra) => Object.assign({}, env, extra);
  // 먼저 일시 거절 상태를 만든 뒤 — 거절(종료 1) → 다른 모델 재시도 성공이면 최종=성공 → 회복
  CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "exit1" }) });
  assert.strictEqual(slotOf(key).state, "transient");
  const rr = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-nomodel" }), flow: "scout" });
  assert.strictEqual(rr.ok, true, JSON.stringify(rr));
  assert.strictEqual(slotOf(key).state, "ok", "거절 뒤 재시도 성공=회복(첫 실행 거절로 남지 않음)");
  // 종료 0 이지만 빈 답 → 결과 실패 → 일시 거절(성공으로 남지 않음)
  const em = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "empty" }), flow: "enrich" });
  assert.strictEqual(em.ok, false);
  assert.strictEqual(slotOf(key).state, "transient", "빈 답=일시 거절"); assert.strictEqual(slotOf(key).lastFailFeature, "enrich");
  // 끝까지 거절(안전장치 — 내용 판단) → 담당 상태 기록 안 함
  const before = JSON.stringify(slotOf(key));
  const ra = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-all" }) });
  assert.strictEqual(ra.ok, false); assert.strictEqual(ra.key, "refused");
  assert.strictEqual(JSON.stringify(slotOf(key)), before, "안전장치 거절은 담당 상태를 바꾸지 않음");
  // [구현 검증 3회차 blocker] 거절 뒤 다시 해 본 실행 자체가 실패(비정상 종료·빈 답)면 반환은 refused 여도 일시 거절로 남김
  CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "ok" }) });
  assert.strictEqual(slotOf(key).state, "ok");
  const rf = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-then-exit1" }), flow: "scout" });
  assert.strictEqual(rf.ok, false); assert.strictEqual(rf.key, "refused"); assert.strictEqual(rf.runner.refusal.retry, "failed", "반환 형식은 그대로");
  assert.strictEqual(slotOf(key).state, "transient", "재시도 실행 장애=일시 거절"); assert.strictEqual(slotOf(key).lastFailFeature, "scout");
  CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "ok" }) });
  const rfe = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-then-empty" }) });
  assert.strictEqual(rfe.ok, false); assert.strictEqual(slotOf(key).state, "transient", "재시도 빈 답=일시 거절");
  // 기능 확인(도움말) 시간 초과 → 하네스 쪽 사정 → 기록 안 함(none 칸도 만들지 않음)
  reset();
  const slow = path.join(FIX, "fake-claude-slow.js"); fs.copyFileSync(FAKE_CLAUDE, slow); // 기능 확인 캐시(실행 파일 지문)를 피하려고 다른 파일
  const ct = CH.runClaudeHelperSync({ prompt: "p", timeoutMs: 1000, env: e({ FAKE_HELP_SLEEP: "5000", CODEX_BRIDGE_CLAUDE_BIN: slow }) });
  assert.strictEqual(ct.ok, false);
  const st = CL.readProviderState();
  assert.ok(!st.slots || Object.keys(st.slots).length === 0, "기능 확인 시간 초과는 기록 없음 — " + JSON.stringify(st));
  // 비동기 형태: 거절 뒤 재시도 성공=회복 · 빈 답=일시 거절
  reset();
  const a1 = await CH.runClaudeHelper({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-nomodel" }), flow: "selector" }).promise;
  assert.strictEqual(a1.ok, true); assert.strictEqual(slotOf(key).state, "ok"); assert.strictEqual(slotOf(key).lastOkFeature, "selector");
  const a2 = await CH.runClaudeHelper({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "empty" }) }).promise;
  assert.strictEqual(a2.ok, false); assert.strictEqual(slotOf(key).state, "transient");
  await CH.runClaudeHelper({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "ok" }) }).promise;
  assert.strictEqual(slotOf(key).state, "ok");
  const a3 = await CH.runClaudeHelper({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-then-exit1" }) }).promise;
  assert.strictEqual(a3.ok, false); assert.strictEqual(a3.key, "refused");
  assert.strictEqual(slotOf(key).state, "transient", "비동기도 재시도 실행 장애=일시 거절");
  await CH.runClaudeHelper({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "ok" }) }).promise;
  const a4 = await CH.runClaudeHelper({ prompt: "p", timeoutMs: 30000, env: e({ FAKE_MODE: "refuse-all" }) }).promise;
  assert.strictEqual(a4.ok, false); assert.strictEqual(slotOf(key).state, "ok", "비동기도 끝까지 거절=기록 안 함");
});

t("[13] 배선 — 정리 담당 경제형: 칸 열쇠와 실행기가 같은 설정 판독(뒤에 파일이 바뀌어도 그 판독 계정) · 실패 문장의 키 값 가림", async () => {
  reset();
  const CU = require("../bridge/curation.js");
  const stub = path.join(FIX, "ds-stub.js"), seen = path.join(FIX, "ds-seen.json");
  fs.writeFileSync(stub, [
    "const fs = require('fs');",
    "const snap = process.env.CODEX_PEEK_DS_SNAPSHOT; let key = ''; try { key = JSON.parse(snap).apiKey; } catch {}",
    "fs.writeFileSync(" + JSON.stringify(seen) + ", JSON.stringify({ snap: snap === undefined ? null : snap }));",
    "process.stdin.resume(); process.stdin.on('end', () => { process.stderr.write('HTTP 401 Unauthorized: key ' + key + ' is invalid'); process.exit(1); });",
  ].join("\n"));
  const dsFile = path.join(HOME, "deepseek.json");
  fs.writeFileSync(dsFile, JSON.stringify({ apiKey: "keyA7" }));
  const keyA = CL.economyProviderKey().key;
  fs.writeFileSync(dsFile, JSON.stringify({ apiKey: "keyB8" }));
  const keyB = CL.economyProviderKey().key;
  assert.notStrictEqual(keyA, keyB);
  fs.writeFileSync(dsFile, JSON.stringify({ apiKey: "keyA7" }));
  const r = await withEnv({ CODEX_BRIDGE_DEEPSEEK_BRIDGE: stub }, () => {
    const h = CU.runCurationDeepseekPage({ prompt: "p", timeoutMs: 20000 });
    fs.writeFileSync(dsFile, JSON.stringify({ apiKey: "keyB8" })); // 부모가 칸 열쇠를 정한 뒤 파일이 바뀜(다른 창의 설정 저장)
    return h.promise;
  });
  assert.strictEqual(r.ok, false);
  assert.ok(JSON.parse(JSON.parse(fs.readFileSync(seen, "utf8")).snap).apiKey === "keyA7", "실행기는 부모가 읽은 설정(계정 A)으로 돎");
  assert.strictEqual(slotOf(keyA).state, "transient", "결과는 계정 A 칸");
  assert.strictEqual(slotOf(keyB), undefined, "계정 B 칸에 남지 않음");
  assert.ok(!fs.readFileSync(CL.PROVIDER_STATE_FILE, "utf8").includes("keyA7"), "짧은 키 원문이 기록에 없음");
  try { fs.unlinkSync(dsFile); } catch { /* 없음 */ }
});

t("[12] 배선 소스 확인 — 담당을 부르는 자리마다 결과 기록이 붙어 있다", () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, "bridge", f), "utf8");
  const count = (s, needle) => s.split(needle).length - 1;
  assert.strictEqual(count(rd("codex-bridge.js"), 'noteCodexProvider(inv, "verify"'), 3, "검증 Codex 호출 두 함수(띄우기 실패 포함 3자리)");
  const sp = rd("scout-providers.js");
  assert.ok(sp.includes('CL.recordProviderCall(ek9.key, "scout"') && count(sp, 'CL.recordProviderCall(pk9, "scout"') === 2 && sp.includes('flow: "scout"'), "정찰 경제형·Codex(실행 파일 없음 포함)·도우미 기능 이름");
  for (const f of ["scout-providers.js", "enrich-providers.js", "curation.js"]) {
    const s = rd(f);
    assert.ok(s.includes("CL.economyCallContext(process.env)") && s.includes("...ek9.env") && s.includes("secrets: ek9.secrets"), f + " — 경제형은 같은 설정 판독(자식 env)·키 값 가림");
    assert.ok(!s.includes("CL.economyProviderKey()"), f + " — 따로 판독하는 칸 열쇠 없음");
  }
  const mp = rd("map-probe.js");
  assert.strictEqual(count(mp, "CL.recordProviderCall("), 4, "준비 점검 세 담당(버전 확인은 띄운 경우·설정 문제 경우 두 자리)"); assert.strictEqual(count(mp, ', "readiness", {'), 4, "준비 점검 기능 이름"); assert.ok(mp.includes('evidence: "launch"'), "버전 확인=띄우기만 확인");
  const ep = rd("enrich-providers.js");
  assert.ok(ep.includes('CL.recordProviderCall(ek9.key, "enrich"') && count(ep, 'CL.recordProviderCall(pk9, "enrich"') === 2 && count(ep, '"enrich-adjudicate"') === 2 && ep.includes('flow: "enrich"'), "보강 경제형·정밀형·충돌 판정·도우미");
  assert.ok(rd("selector-runner.js").includes('CL.recordProviderCall(pk9, "selector"'), "서고 선별 Codex 팔");
  assert.ok(rd("curation.js").includes('CL.recordProviderCall(ek9.key, "curation"'), "정리 담당 경제형");
  const ch = rd("claude-helper.js");
  assert.strictEqual(count(ch, "noteHelperResult(inv9, base, flow, startedAt9, r, note9)"), 2, "도우미 두 실행 함수 — 결과를 돌려주는 자리(fin)에서만 기록");
  assert.strictEqual(count(ch, "noteHelperResult("), 3, "정의 1 + 두 fin — 실행 사이 기록 없음(잠금 대기가 재시도 시간을 먹지 않음)");
  assert.ok(!ch.includes("deepseek") && !ch.includes("loadContract"), "도우미 실행기에 교차 담당·설정 판독 경로 없음(기존 계약 유지)");
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); n++; console.log("  통과 " + name); }
    catch (e) { console.error("  실패 " + name + "\n" + ((e && e.stack) || e)); process.exitCode = 1; }
  }
  console.log(process.exitCode ? "담당 상태 시험 실패" : `담당 상태 시험 ${n}건 통과`);
})();
