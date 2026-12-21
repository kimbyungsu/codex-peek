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
  // 같은 칸이 되는 다른 표기 — Windows 는 구분자(/ · \)와 대소문자를 가리지 않고, 그 밖의 OS 는 대소문자만 가리지 않는다(역슬래시는 경로 구분자가 아니다 · Ubuntu CI 2026-12-18)
  const W8 = process.platform === "win32";
  assert.strictEqual(CL.codexProviderKey(inv, "C:/h1"), CL.codexProviderKey({ file: W8 ? "c:\\X\\codex.exe" : "c:/X/codex.exe", args: [] }, W8 ? "c:\\H1" : "c:/H1"));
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
  // 원래 값을 모두 먼저 저장한 뒤 바꾼다(Windows 는 PATH·Path 가 같은 변수라, 하나씩 저장·변경하면 둘째 이름이 바뀐 값을 저장해 복원 뒤에도 남았다)
  const saved = {}; for (const k of Object.keys(vars)) saved[k] = process.env[k];
  for (const k of Object.keys(vars)) { if (vars[k] === null) delete process.env[k]; else process.env[k] = vars[k]; }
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
  assert.ok(ep.includes('CL.recordProviderCall(ek9.key, "enrich"') && count(ep, 'CL.recordProviderCall(pk9, "enrich"') === 2 && count(ep, 'CL.recordProviderCall(CL.codexProviderKey(inv), "enrich-adjudicate"') === 2 && ep.includes('flow: "enrich"'), "보강 경제형·정밀형·충돌 판정·도우미");
  assert.ok(rd("selector-runner.js").includes('CL.recordProviderCall(pk9, "selector"'), "서고 선별 Codex 팔");
  assert.ok(rd("curation.js").includes('CL.recordProviderCall(ek9.key, "curation"'), "정리 담당 경제형");
  const ch = rd("claude-helper.js");
  assert.strictEqual(count(ch, "noteHelperResult(inv9, base, flow, startedAt9, r, note9)"), 2, "도우미 두 실행 함수 — 결과를 돌려주는 자리(fin)에서만 기록");
  assert.strictEqual(count(ch, "noteHelperResult("), 3, "정의 1 + 두 fin — 실행 사이 기록 없음(잠금 대기가 재시도 시간을 먹지 않음)");
  assert.ok(!ch.includes("deepseek") && !ch.includes("loadContract"), "도우미 실행기에 교차 담당·설정 판독 경로 없음(기존 계약 유지)");
});

// ── [2단계 묶음 1-나-1 · AUTO-NEED-STATE 3-1 '읽는 곳' · 3-2 준비 점검] ──
t("[13] 칸 열쇠 — 스크립트 진입점을 node 로 띄우든 VS Code 실행기로 띄우든 같은 칸(1-나 조사: 훅=node · 확장이 띄운 실행기=Code.exe)", () => {
  const js = path.join(HOME, "codex-entry.js");
  // 실행기 경로는 그 OS 의 꼴로 쓴다 — 리눅스에서는 역슬래시가 경로 구분자가 아니라 Windows 꼴 경로의 이름(node.exe · Code.exe)을 가려내지 못한다(Ubuntu CI 2026-12-18 · 제품은 그 OS 의 경로만 받는다)
  const P13 = (win, posix) => (process.platform === "win32" ? win : posix);
  const viaNode = CL.codexProviderKey({ file: P13("C:\\Program Files\\nodejs\\node.exe", "/usr/local/bin/node"), args: [js] });
  const viaCode = CL.codexProviderKey({ file: P13("C:\\Users\\x\\VSCode\\Code.exe", "/usr/share/code/code"), args: [js] });
  const viaSelf = CL.codexProviderKey({ file: process.execPath, args: [js] });
  assert.strictEqual(viaNode, viaCode, "node 와 Code.exe 실행기가 같은 칸");
  assert.strictEqual(viaNode, viaSelf, "지금 실행기와도 같은 칸");
  assert.notStrictEqual(viaNode, CL.codexProviderKey({ file: P13("C:\\tools\\codex.exe", "/opt/tools/codex"), args: [] }), "다른 실행 파일=다른 칸");
  assert.notStrictEqual(CL.codexProviderKey({ file: P13("C:\\tools\\node.exe", "/opt/tools/node"), args: ["exec"] }), viaNode, "스크립트가 아닌 인자는 그대로(실행 파일 이름이 node 여도)");
  const h1 = CL.claudeHelperProviderKey({ file: P13("C:\\Program Files\\nodejs\\node.exe", "/usr/local/bin/node"), args: [path.join(HOME, "cli.js")] }, {});
  const h2 = CL.claudeHelperProviderKey({ file: P13("D:\\VSCode\\Code.exe", "/opt/VSCode/code"), args: [path.join(HOME, "cli.js")] }, {});
  assert.strictEqual(h1, h2, "도우미 Claude 도 같은 규칙");
});

t("[14] 호출 전 판단 — 일시 거절·시각 전만 기다림 · 시각이 지나면 부름 · 설정 문제·성공·모르는 칸·판독 실패는 부름(fail-open)", () => {
  reset();
  const now = Date.now();
  CL.recordProviderOutcome(K, "scout", false, "transient", "429", { now: now - 60000 });
  const g1 = CL.providerCallGate(K, now);
  assert.strictEqual(g1.wait, true, "다시 시도 시각 전=기다림");
  assert.ok(typeof g1.nextTryAt === "string" && Date.parse(g1.nextTryAt) > now, "다음 시도 시각을 돌려줌");
  assert.strictEqual(CL.providerCallGate(K, now + 6 * MIN).wait, false, "시각이 지나면 부름");
  assert.strictEqual(CL.providerKindWaiting("codex", now), true, "그 종류에 대기 칸이 있음");
  assert.strictEqual(CL.providerKindWaiting("economy", now), false, "다른 종류는 없음");
  CL.recordProviderOutcome(K, "enrich", true, null, "", { now });
  assert.strictEqual(CL.providerCallGate(K, now + 1000).wait, false, "어느 기능이든 성공=회복 → 부름");
  CL.recordProviderOutcome(K, "scout", false, "config", "cli-not-found", { now: now + 2000 });
  assert.strictEqual(CL.providerCallGate(K, now + 3000).wait, false, "설정 문제는 여기서 막지 않음(각 기능 준비 판정이 다룸)");
  assert.strictEqual(CL.providerCallGate("", now).wait, false, "빈 열쇠=부름");
  assert.strictEqual(CL.providerCallGate(CL.providerSlotKey("codex", "zz"), now).wait, false, "모르는 칸=부름");
  fs.writeFileSync(CL.PROVIDER_STATE_FILE, "{ broken");
  assert.strictEqual(CL.providerCallGate(K, now).wait, false, "판독 실패=부름(fail-open)");
  assert.strictEqual(CL.providerKindWaiting("codex", now), false, "판독 실패=대기 칸 없음으로");
  reset();
});

t("[15] 준비 판정 — 설정 문제 실패만 '점검 실패', 일시 거절·성질 칸 없는 옛 기록은 '담당 일시 거절'(경로로 고를 수 있음) · 성공 이력 보존", () => {
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  const t0 = "2026-11-21T10:00:00.000Z", t1 = "2026-11-21T10:05:00.000Z";
  assert.ok(CL.writeMapReadinessGuarded("precision", { ok: true, probedAt: t0, startedAt: t0, fp: "FP1" }, () => "FP1").ok);
  assert.ok(CL.writeMapReadinessGuarded("precision", { ok: false, probedAt: t1, startedAt: t1, fp: "FP1", detail: "exit=1", failKind: "transient" }, () => "FP1").ok);
  const v1 = CL.mapReadinessView({ precisionFpNow: "FP1" }).precision;
  assert.strictEqual(v1.ok, false); assert.strictEqual(v1.reason, "provider-transient"); assert.strictEqual(v1.routable, true);
  const raw = JSON.parse(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"));
  // [구현 검증 1판 blocker 2] 성공 사실은 남기되(okAt) 그 뒤 일시 거절 표식 — 준비 증거(ok)로는 쓰지 않음
  assert.ok((raw.hist.precision || []).some((h) => h.fp === "FP1" && h.okAt === t0 && h.ok === false && h.failKind === "transient"), "일시 거절은 같은 지문의 성공 사실을 지우지 않음(성공 시각 보존 + 뒤에 일시 거절 표식)");
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.ok(CL.completeAutoReprobe("precision:FP1"), "그 지문의 완료 예약");
  assert.strictEqual(CL.autoReprobeState("precision:FP1"), "open", "같은 지문의 최신이 실패면 완료 예약이 재점검을 막지 않음(이력 보존 뒤에도)");
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.ok(CL.writeMapReadinessGuarded("precision", { ok: false, probedAt: "2026-11-21T10:06:00.000Z", startedAt: "2026-11-21T10:06:00.000Z", fp: "FP1", detail: "x" }, () => "FP1").ok);
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: "FP1" }).precision.reason, "provider-transient", "성질 칸 없는 실패=일시 거절로 읽음");
  const raw2 = JSON.parse(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"));
  assert.ok((raw2.hist.precision || []).some((h) => h.fp === "FP1" && h.okAt === t0 && h.failKind === "transient"), "일시 거절이 두 번 이어져도(직전 기록도 실패) 그 지문의 성공 사실이 남음");
  assert.ok(CL.writeMapReadinessGuarded("precision", { ok: false, probedAt: "2026-11-21T10:07:00.000Z", startedAt: "2026-11-21T10:07:00.000Z", fp: "FP1", detail: "cli-not-found", failKind: "config" }, () => "FP1").ok);
  const v3 = CL.mapReadinessView({ precisionFpNow: "FP1" }).precision;
  assert.strictEqual(v3.reason, "probe-failed"); assert.strictEqual(v3.routable, false, "설정 문제=경로로 고르지 않음(사람 몫)");
  const raw3 = JSON.parse(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"));
  assert.ok(!(raw3.hist.precision || []).some((h) => h.fp === "FP1"), "설정 문제 실패는 그 지문 이력을 대체(종전 규칙)");
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: null }).precision.reason, "config-missing", "지금 지문을 만들 수 없으면 설정 없음");
  const va = CL.mapReadinessView({ precisionFpNow: "FP1" });
  assert.strictEqual(va.auto.routable, false, "자동형 routable=두 담당 모두 routable 일 때만");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
});

t("[16] 자동 재점검 예약 — 일시 거절 정산은 예약을 지움(시도 상한에 안 셈) · 다른 예약은 그대로", () => {
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.strictEqual(CL.claimAutoReprobe("precision:FPX"), true);
  assert.strictEqual(CL.claimAutoReprobe("economy:FPY"), true);
  assert.strictEqual(CL.settleAutoReprobeTransient("precision:FPX"), true);
  const led = JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8"));
  assert.ok(!led.some((e) => e.sig === "precision:FPX"), "일시 거절 정산=예약 지움");
  assert.ok(led.some((e) => e.sig === "economy:FPY" && e.state === "started"), "다른 예약 무관");
  assert.strictEqual(CL.claimAutoReprobe("precision:FPX"), true, "다음 계기에 다시 예약(시도 1부터)");
  assert.strictEqual(JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8")).find((e) => e.sig === "precision:FPX").tries, 1);
  assert.strictEqual(CL.settleAutoReprobeTransient("nope:Z"), true, "없는 예약=할 일 없음");
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
});

t("[17] 준비 점검 기록에 실패 성질 — 실행 파일 없음=설정 문제 · 띄운 뒤 비정상 종료=일시 거절", () => {
  const MP = require("../bridge/map-probe.js");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  const miss = MP.probePrecision({ inv: { file: path.join(HOME, "no-such-codex.exe"), args: [] }, prompt: "p" });
  assert.strictEqual(miss.rec.ok, false); assert.strictEqual(miss.rec.failKind, "config");
  const bad = path.join(HOME, "codex-exit2.js"); fs.writeFileSync(bad, "process.exit(2);");
  const r2 = MP.probePrecision({ inv: { file: process.execPath, args: [bad] }, prompt: "p" });
  assert.strictEqual(r2.rec.ok, false); assert.strictEqual(r2.rec.failKind, "transient");
  const mpb = fs.readFileSync(path.join(ROOT, "bridge", "map-probe-batch.js"), "utf8");
  assert.strictEqual(mpb.split("...(r.rec.failKind ? { failKind: r.rec.failKind } : {})").length - 1, 3, "묶음 실행기가 세 담당의 성질을 넘김(확장 정산 재료)");
  // [구현 검증 1판 blocker 3] 점검이 기록한 담당 칸 열쇠를 돌려줌 — 자동 재점검이 그 칸의 다시 시도 시각으로 간격을 잡는 재료
  assert.strictEqual(r2.providerKey, CL.codexProviderKey({ file: process.execPath, args: [bad] }, null, process.env), "기록한 칸 열쇠 반환");
  assert.strictEqual(CL.providerCallGate(r2.providerKey).wait, true, "그 칸이 일시 거절 · 다시 시도 시각 전(점검 실패가 칸에 기록됨)");
  assert.strictEqual(typeof miss.providerKey, "string"); assert.strictEqual(CL.providerCallGate(miss.providerKey).wait, false, "설정 문제 칸은 기다림 아님");
  assert.strictEqual(mpb.split("...(r.providerKey ? { providerKey: r.providerKey } : {})").length - 1, 3, "묶음 실행기가 세 담당의 칸 열쇠를 넘김");
  assert.strictEqual(mpb.split("...(r.rec.startedAt ? { startedAt: r.rec.startedAt } : {})").length - 1, 3, "묶음 실행기가 세 담당의 점검 시작 시각을 넘김(정산 전 회복 판단 재료 · 2판 blocker)");
  assert.ok(typeof r2.rec.startedAt === "string" && CL.providerSlotView(r2.providerKey).lastFailAt >= r2.rec.startedAt, "칸의 실패 시각이 점검 시작 시각 뒤(이 점검의 사건으로 판별 가능)");
  reset();
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
});

t("[18] 읽는 쪽 배선 — 정찰 관문 · 보강 호출 직전 · 검증 대기 첫 요청 · 실행 진입부 routable", () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, "bridge", f), "utf8");
  const sa = rd("scout-auto.js");
  assert.ok(/if \(!turn\.jobId && !carry\) \{\s*\n\s*const pg = providerWaitFor\(arm, deps\);/.test(sa), "정찰: 아직 띄운 작업이 없을 때만 판단(띄운 작업 · 앞서 띄워 넘겨받은 작업은 끝까지 따라감)");
  assert.ok(sa.includes('closeStage(ctx, "provider-wait"') && sa.includes('const MISS_KINDS = ["failed", "not-ready", "cap"];'), "정찰: '담당 일시 거절' 갈래로 마감 · 결과 없음으로 세지 않음");
  const me = rd("map-enrich.js");
  const iGate = me.indexOf("const pg9 = env.humanRetry ? null : enrichProviderGate(o, provider);"), iMk = me.indexOf("const mk = fencedUpdateEnrichJob(repo, env.fence, (j) => {\n    if (!j || j.phase !== \"open\") return null;\n    attemptId = j.attempts.length;");
  assert.ok(iGate > 0 && iMk > iGate, "보강: 시도 기록을 만들기 전에 판단(시도·보류 없이 다음 실행이 다시 판단)");
  assert.ok(me.includes('return { outcome: "noop", reason: "provider-waiting", provider, nextTryAt: pg9.nextTryAt || null };'), "보강: 기다림 결과=noop provider-waiting");
  assert.ok(me.includes('const readiness = { selfReady: rv.self.routable === true, economyReady: rv.economy.routable === true, precisionReady: rv.precision.routable === true, autoReady: rv.auto.routable === true };'), "보강: 실행 진입부 준비=routable(일시 거절이 '준비 안 됨' 보류를 만들지 않음)");
  assert.ok(me.includes('if (triggerKind === "initial") { const vg9 = verifierCallGate(o); if (vg9 && vg9.wait) continue; }'), "검증 대기: 자동 첫 요청만 판단(사람 다시 시도·새 연결은 막지 않음)");
  assert.ok(/const vg9 = verifierCallGate\(o\); if \(vg9 && vg9\.wait\) \{ if \(!priorDeferred\)/.test(me), "보강 적용 중 첫 판정 요청도 판단");
  assert.ok(me.includes('"provider-waiting"]; // provider-waiting=[2단계 묶음 1-나]'), "검증 대기 이유 목록에 provider-waiting");
});

t("[19] 보강 기다림 결과는 멈춤 경보를 닫지도 키우지도 않음(기다림 시계·작업 단계 도달 아님)", () => {
  const EW = require("../bridge/enrich-wait.js");
  const r = { outcome: "noop", reason: "provider-waiting" };
  assert.strictEqual(EW.isWaitResult(r), false, "대기표 기다림 시계 아님");
  assert.strictEqual(EW.reachedJobStage(r), false, "작업 단계 도달로 세지 않음(경보 정리 근거 아님)");
});

t("[20] 설정 순환(B 성공 → B 일시 거절 → C 성공 → B 복귀)에도 B 의 최신 실패가 우선 — 옛 성공이 준비 증거로 되살아나지 않음(구현 검증 1판 blocker 2)", () => {
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  const w = (rec, fp) => assert.ok(CL.writeMapReadinessGuarded("precision", rec, () => fp).ok);
  w({ ok: true, probedAt: "2026-11-21T11:00:00.000Z", startedAt: "2026-11-21T11:00:00.000Z", fp: "B" }, "B");
  w({ ok: false, probedAt: "2026-11-21T11:05:00.000Z", startedAt: "2026-11-21T11:05:00.000Z", fp: "B", detail: "exit=1", failKind: "transient" }, "B");
  w({ ok: true, probedAt: "2026-11-21T11:10:00.000Z", startedAt: "2026-11-21T11:10:00.000Z", fp: "C" }, "C");
  const vB = CL.mapReadinessView({ precisionFpNow: "B" }).precision;
  assert.strictEqual(vB.ok, false, "B 복귀=준비됨 아님");
  assert.strictEqual(vB.reason, "provider-transient"); assert.strictEqual(vB.routable, true, "B 의 마지막 사건(일시 거절) 그대로 — 경로로는 고를 수 있음");
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: "C" }).precision.ok, true, "C(최신 성공)는 준비됨");
  assert.ok(CL.completeAutoReprobe("precision:B"));
  assert.strictEqual(CL.autoReprobeState("precision:B"), "open", "B 의 완료 예약이 있어도 증명 아님(재점검 열림)");
  assert.ok(CL.completeAutoReprobe("precision:C"));
  assert.strictEqual(CL.autoReprobeState("precision:C"), "blocked", "C 는 증명 살아 있음(대조군)");
  // 실패 기록이 최신인 채로 다른 지문의 실패가 와도 같음(다른 갈래 — 최신 레코드가 실패)
  w({ ok: false, probedAt: "2026-11-21T11:15:00.000Z", startedAt: "2026-11-21T11:15:00.000Z", fp: "C", detail: "exit=1", failKind: "transient" }, "C");
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: "B" }).precision.reason, "provider-transient", "최신이 다른 지문의 실패여도 B 는 일시 거절로 복원(준비됨 아님)");
  // B 의 새 성공은 표식을 지움 → 그 뒤 다른 지문으로 갔다 와도 준비됨으로 복원
  w({ ok: true, probedAt: "2026-11-21T11:20:00.000Z", startedAt: "2026-11-21T11:20:00.000Z", fp: "B" }, "B");
  w({ ok: true, probedAt: "2026-11-21T11:25:00.000Z", startedAt: "2026-11-21T11:25:00.000Z", fp: "D" }, "D");
  const vB2 = CL.mapReadinessView({ precisionFpNow: "B" }).precision;
  assert.strictEqual(vB2.ok, true); assert.strictEqual(vB2.restored, true, "새 성공 뒤엔 종전처럼 즉시 복원(재과금 0)");
  // 표식이 생기기 전 규칙으로 쓰인 기록(최신=B 일시 거절인데 이력엔 B 성공 그대로)도 증명 아님 — 같은 지문 최신 실패 방어선
  w({ ok: false, probedAt: "2026-11-21T11:30:00.000Z", startedAt: "2026-11-21T11:30:00.000Z", fp: "B", detail: "exit=1", failKind: "transient" }, "B");
  const rawL = JSON.parse(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"));
  rawL.hist.precision = (rawL.hist.precision || []).map((h) => (h.fp === "B" ? { ok: true, fp: "B", probedAt: h.okAt || h.probedAt } : h));
  fs.writeFileSync(CL.MAP_READINESS_FILE, JSON.stringify(rawL));
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.ok(CL.completeAutoReprobe("precision:B"));
  assert.strictEqual(CL.autoReprobeState("precision:B"), "open", "옛 모양 이력의 B 성공도 최신 B 실패 앞에선 증명 아님");
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: "B" }).precision.reason, "provider-transient", "화면도 같은 판정");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
});

t("[21] 도우미의 지문 없는 일시 거절 — '설정 없음'으로 바뀌지 않고, 이전 버전을 기억한 다른 창에서도 준비됨으로 되살아나지 않음(구현 검증 1판 blocker 1)", () => {
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.ok(CL.writeMapReadinessGuarded("self", { ok: true, probedAt: "2026-11-21T12:00:00.000Z", startedAt: "2026-11-21T12:00:00.000Z", fp: "SX" }, () => "SX").ok);
  // probeSelf 의 버전 확인 실패(시간 초과·비정상 종료) = fp:null · failKind transient
  assert.ok(CL.writeMapReadinessGuarded("self", { ok: false, probedAt: "2026-11-21T12:05:00.000Z", startedAt: "2026-11-21T12:05:00.000Z", fp: null, cliVer: "", detail: "ETIMEDOUT", failKind: "transient" }, () => null).ok);
  const vNull = CL.mapReadinessView({ selfFpNow: null }).self;
  assert.strictEqual(vNull.reason, "provider-transient", "지금 지문 없음이어도 그 까닭이 이 일시 거절일 수 있어 '설정 없음'으로 바꾸지 않음");
  assert.strictEqual(vNull.routable, true);
  const vOld = CL.mapReadinessView({ selfFpNow: "SX" }).self;
  assert.strictEqual(vOld.ok, false, "이전 버전을 기억한 창=옛 성공으로 준비됨 복원 안 함");
  assert.strictEqual(vOld.reason, "provider-transient");
  assert.ok(CL.completeAutoReprobe("self:SX"));
  assert.strictEqual(CL.autoReprobeState("self:SX"), "open", "그 버전 지문의 완료 예약이 재점검을 막지 않음(직전 성공 지문에 일시 거절 표식)");
  // 다른 버전(SY) 성공이 최신이 된 뒤에도 SX 는 준비됨으로 복원되지 않음
  assert.ok(CL.writeMapReadinessGuarded("self", { ok: true, probedAt: "2026-11-21T12:10:00.000Z", startedAt: "2026-11-21T12:10:00.000Z", fp: "SY" }, () => "SY").ok);
  assert.strictEqual(CL.mapReadinessView({ selfFpNow: "SX" }).self.reason, "provider-transient");
  assert.strictEqual(CL.mapReadinessView({ selfFpNow: "SY" }).self.ok, true);
  // 지문 없는 '설정 문제' 실패(명령줄 없음)는 종전대로 사람 몫
  assert.ok(CL.writeMapReadinessGuarded("self", { ok: false, probedAt: "2026-11-21T12:15:00.000Z", startedAt: "2026-11-21T12:15:00.000Z", fp: null, detail: "cli-not-found", failKind: "config" }, () => null).ok);
  assert.strictEqual(CL.mapReadinessView({ selfFpNow: null }).self.reason, "config-missing");
  const vCfgOld = CL.mapReadinessView({ selfFpNow: "SY" }).self;
  assert.strictEqual(vCfgOld.ok, false, "지문 없는 실패는 '다른 설정의 실패'가 아님 — 옛 성공 복원 근거 아님");
  assert.strictEqual(vCfgOld.reason, "probe-failed");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
});

t("[21b] 최신이 지문 없는 실패면 준비 화면과 완료 예약이 같은 기준 — 이력에 남은 다른 버전의 옛 성공도 증명 아님(구현 검증 2판 blocker)", () => {
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  const w = (rec, fp) => assert.ok(CL.writeMapReadinessGuarded("self", rec, () => fp).ok);
  w({ ok: true, probedAt: "2026-11-21T13:00:00.000Z", startedAt: "2026-11-21T13:00:00.000Z", fp: "C" }, "C");
  w({ ok: true, probedAt: "2026-11-21T13:05:00.000Z", startedAt: "2026-11-21T13:05:00.000Z", fp: "B" }, "B");
  w({ ok: false, probedAt: "2026-11-21T13:10:00.000Z", startedAt: "2026-11-21T13:10:00.000Z", fp: null, detail: "ETIMEDOUT", failKind: "transient" }, null);
  const vC = CL.mapReadinessView({ selfFpNow: "C" }).self;
  assert.strictEqual(vC.ok, false); assert.strictEqual(vC.reason, "provider-transient", "C 를 기억한 창의 화면=미준비(담당 일시 거절)");
  assert.ok(CL.completeAutoReprobe("self:C"));
  assert.strictEqual(CL.autoReprobeState("self:C"), "open", "C 의 완료 예약이 있어도 재점검 열림(화면과 같은 기준)");
  assert.strictEqual(CL.claimAutoReprobe("self:C"), true, "실제 예약도 잡힘");
  // 지문 있는 새 성공이 최신이 되면 종전대로 — 이력의 C 성공은 다시 증명
  w({ ok: true, probedAt: "2026-11-21T13:15:00.000Z", startedAt: "2026-11-21T13:15:00.000Z", fp: "D" }, "D");
  assert.strictEqual(CL.mapReadinessView({ selfFpNow: "C" }).self.ok, true, "D 성공 뒤 C 복귀=준비됨(이력 복원)");
  assert.ok(CL.completeAutoReprobe("self:C"));
  assert.strictEqual(CL.autoReprobeState("self:C"), "blocked", "그때는 증명 살아 있음(화면과 같은 기준)");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
});

t("[22] 확장 배선 — 도우미 일시 거절은 버전 기억 유지(두 경로) · 지문 없는 일시 거절 정산 · 간격=담당 칸", () => {
  const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  assert.ok(ext.includes('if (r && r.self && "ver" in r.self && (r.self.ver || r.self.failKind !== "transient")) cachedClaudeVer = r.self.ver || null;'), "자동 경로: 일시 거절이면 버전 기억 유지");
  assert.ok(ext.includes('if (rs.ver || !rs.rec || rs.rec.failKind !== "transient") cachedClaudeVer = rs.ver;'), "수동 경로: 같은 규칙");
  assert.ok(ext.includes("paceTransientReprobe(key, r, CLs); }"), "일시 거절 정산 뒤 간격을 담당 칸에 맡김");
  assert.ok(/if \(typeof CLs\.providerKindWaiting === "function" && !CLs\.providerKindWaiting\(kind\)\) return false;\s*\n\s*const memo = reprobeSlotOf\.get/.test(ext), "종류 대기 칸이 없으면 열쇠 해석 전에 끝냄");
});

t("[23] 실제 호출 성공은 준비 증거(경제형만) — 같은 지문의 최신 실패만 성공으로 · 처음 보는 지문·다른 지문·이미 준비됨은 그대로 · 호출 중 설정이 바뀌면 버림 · 정밀형·도우미는 대상 아님(1-나-2 · 3-2 · §7 구현 담당 변경)", () => {
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  const w = (prov, rec, fp) => assert.ok(CL.writeMapReadinessGuarded(prov, rec, () => fp).ok);
  const base = Date.now() + 3600000; // 기록 시각은 실제 지금 시각으로 찍히므로 시험 시각은 그 뒤로(늦게 끝난 옛 실패 규칙에 걸리지 않게)
  const at = (m) => new Date(base + m * 60000).toISOString();
  const rd = () => JSON.parse(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"));
  assert.strictEqual(CL.noteReadinessFromCall("economy", "EX", () => "EX", "scout", at(1)).reason, "not-latest", "기록 없는 지문=점검이 맡음");
  w("economy", { ok: false, probedAt: at(2), startedAt: at(2), fp: "EX", detail: "exit=1", failKind: "transient" }, "EX");
  assert.strictEqual(CL.noteReadinessFromCall("economy", "EY", () => "EY", "scout", at(3)).reason, "not-latest", "다른 지문의 호출 성공은 최신 기록을 덮지 않음");
  assert.strictEqual(CL.noteReadinessFromCall("economy", "EX", () => "EZ", "scout", at(3)).reason, "fp-mismatch", "호출 중 설정이 바뀌면 버림");
  // 정밀형은 같은 지문의 최신 실패여도 대상 아님 — 호출 때 띄운 파일과 지금 파일이 같다는 증명을 하지 않고, 회복은 담당 칸 회복 뒤 자동 재점검(실제 점검)이 맡음
  w("precision", { ok: false, probedAt: at(2), startedAt: at(2), fp: "PX", detail: "exit=1", failKind: "transient" }, "PX");
  const beforeP = fs.readFileSync(CL.MAP_READINESS_FILE, "utf8");
  assert.strictEqual(CL.noteReadinessFromCall("precision", "PX", () => "PX", "scout", at(3)).reason, "skip", "정밀형=대상 아님(같은 지문의 최신 실패여도)");
  assert.strictEqual(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"), beforeP, "정밀형 호출 성공은 준비 기록을 건드리지 않음");
  assert.strictEqual(CL.noteReadinessFromCall("self", "SX", () => "SX", "enrich", at(3)).reason, "skip", "도우미는 대상 아님");
  const r1 = CL.noteReadinessFromCall("economy", "EX", () => "EX", "scout", at(4));
  assert.ok(r1.ok, JSON.stringify(r1));
  assert.strictEqual(rd().economy.ok, true, "같은 지문의 일시 거절 → 실제 호출 성공으로 준비됨");
  assert.strictEqual(rd().economy.via, "call:scout"); assert.strictEqual(rd().economy.startedAt, at(4));
  assert.strictEqual(rd().precision.ok, false, "정밀형 기록은 그대로(실패)");
  const before = fs.readFileSync(CL.MAP_READINESS_FILE, "utf8");
  assert.strictEqual(CL.noteReadinessFromCall("economy", "EX", () => "EX", "enrich", at(5)).reason, "already-ok", "이미 준비됨=쓰지 않음");
  assert.strictEqual(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"), before, "평소 쓰기 0");
  // 설정 문제 실패도 같은 지문의 실제 호출 성공이면 풀림(실행이 됐다는 증거 — 경제형은 실행 파일이 없고 설정 파일·키 지문만)
  w("economy", { ok: false, probedAt: at(6), startedAt: at(6), fp: "EC", detail: "unreadable", failKind: "config" }, "EC");
  assert.ok(CL.noteReadinessFromCall("economy", "EC", () => "EC", "enrich", at(7)).ok);
  assert.strictEqual(rd().economy.ok, true, "설정 문제 실패도 같은 규칙");
  // 잠금 안에서 다시 확인 — 빠른 판단 뒤 최신 기록이 바뀌었으면 쓰지 않음
  w("economy", { ok: false, probedAt: at(8), startedAt: at(8), fp: "EY", detail: "exit=1", failKind: "transient" }, "EY");
  assert.strictEqual(CL.writeMapReadinessGuarded("economy", { ok: true, probedAt: at(9), startedAt: at(4), fp: "EX" }, () => "EX", { onlyIfLatestFp: true }).reason, "not-latest");
  assert.strictEqual(rd().economy.fp, "EY", "다른 지문의 최신 실패 보존");
  // 다른 판(점검 계약 세대)의 파일=건드리지 않음(세대 바뀌면 파일 전체를 새로 시작하므로)
  const raw2 = rd(); raw2.probeVer = -1; fs.writeFileSync(CL.MAP_READINESS_FILE, JSON.stringify(raw2));
  assert.strictEqual(CL.noteReadinessFromCall("economy", "EY", () => "EY", "scout", at(10)).reason, "not-latest");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
});

t("[24] 배선 — 정밀형(Codex) 호출 성공은 준비 기록을 건드리지 않고 담당 칸만 회복(그 뒤 자동 재점검이 지금 파일로 다시 점검) · 실행 인자는 공용 빌더 그대로 · 경제형 자리만 증거 기록(1-나-2 · §7 구현 담당 변경)", () => {
  reset();
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  const SP = require("../bridge/scout-providers.js");
  const MP = require("../bridge/map-probe.js");
  const CB = require("../bridge/codex-bridge.js");
  withEnv({ CODEX_BIN: FAKE_CODEX }, () => {
    const inv = CB.resolveCodex();
    const fp = CL.precisionExecFp(inv);
    const key = CL.codexProviderKey(inv);
    withEnv({ FAKE_CODEX_MODE: "limit" }, () => assert.strictEqual(MP.probePrecision({ inv }).rec.ok, false));
    assert.strictEqual(CL.mapReadinessView({ precisionFpNow: fp }).precision.reason, "provider-transient");
    assert.strictEqual(CL.providerCallGate(key).wait, true, "(전제) 점검의 일시 거절=담당 칸 대기");
    const before = fs.readFileSync(CL.MAP_READINESS_FILE, "utf8");
    withEnv({ FAKE_CODEX_MODE: "ok" }, () => assert.strictEqual(SP.PROVIDERS.codex.invoke({ preface: "", md: "m" }).ok, true));
    assert.strictEqual(fs.readFileSync(CL.MAP_READINESS_FILE, "utf8"), before, "정찰 성공은 준비 기록을 건드리지 않음(띄운 파일=지금 파일 증명을 하지 않음)");
    assert.strictEqual(CL.mapReadinessView({ precisionFpNow: fp }).precision.reason, "provider-transient", "화면은 지금 파일로 다시 점검하기 전까지 담당 일시 거절");
    assert.strictEqual(CL.providerCallGate(key).wait, false, "담당 칸은 회복 — 자동 재점검이 곧바로 돌 조건(map-mode-autoprobe [13])");
    assert.strictEqual(CL.providerKindWaiting("codex"), false, "Codex 종류 대기 칸 없음");
    withEnv({ FAKE_CODEX_MODE: "ok" }, () => assert.strictEqual(MP.probePrecision({ inv }).rec.ok, true));
    assert.strictEqual(CL.mapReadinessView({ precisionFpNow: fp }).precision.ok, true, "다시 점검(지금 파일을 직접 띄움)이 준비됨으로");
  });
  const rd = (f) => fs.readFileSync(path.join(ROOT, "bridge", f), "utf8");
  const sp = rd("scout-providers.js"), ep = rd("enrich-providers.js");
  assert.ok(sp.includes('CL.noteReadinessFromCall("economy", ek9.fp, () => CL.economyConfigFp(), "scout", startedAt9)'), "정찰 경제형=증거 기록");
  assert.ok(ep.includes('CL.noteReadinessFromCall("economy", ek9.fp, () => CL.economyConfigFp(), "enrich", startedAt9)'), "보강 경제형=증거 기록");
  assert.ok(!sp.includes('noteReadinessFromCall("precision"') && !ep.includes('noteReadinessFromCall("precision"'), "정밀형 호출 자리에는 증거 기록 없음");
  assert.ok(sp.includes("[...inv.args, ...CL.codexScoutExecArgs(outFile)]"), "정찰 Codex 실행 인자=공용 빌더 그대로");
  assert.strictEqual(ep.split("[...(inv.args || []), ...CL.codexScoutExecArgs(outF)]").length, 3, "보강·충돌 판정 Codex 실행 인자=공용 빌더 그대로(두 곳)");
  for (const n of ["codexScoutCallPlan", "precisionCallFpNow", "execFileStamp", "execFileIdentity"]) assert.ok(!(n in CL), "걷어낸 실행 파일 대조 함수 없음: " + n);
  withEnv({ DEEPSEEK_API_KEY: "sk-test-not-real-0001" }, () => {
    const ek = CL.economyCallContext(process.env);
    assert.ok(typeof ek.fp === "string" && ek.fp.length > 0, "키가 있으면 호출 문맥에 지문");
    assert.strictEqual(ek.fp, CL.economyConfigFp(), "경제형 호출 문맥의 지문=준비 지문(같은 판독)");
    assert.ok(!String(ek.fp).includes("sk-test-not-real-0001"), "지문에 키 원문 없음");
  });
  assert.strictEqual(CL.economyCallContext(process.env).fp, null, "키 없음=지문 없음(증거 기록 안 함)");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  reset();
});

t("[25] 설정 문제 다시 보기 — 실행 파일이 없던 같은 경로에 생기면 지문은 그대로여도 다시 보기 점검이 풀어 줌 · 그대로면 띄우지 않고 같은 설정 문제(1-나-2 · 3-1)", () => {
  if (process.platform !== "win32") return; // 가짜 실행 파일=.cmd
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  const MP = require("../bridge/map-probe.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pstate-later-"));
  const cmd = path.join(dir, "codex.cmd");
  const inv = { file: cmd, args: [], shell: true };
  const fp0 = CL.precisionExecFp(inv);
  const r1 = MP.probePrecision({ inv, prompt: "p" });
  assert.strictEqual(r1.rec.ok, false); assert.strictEqual(r1.rec.failKind, "config", "실행 파일 없음=설정 문제(띄우지 않음)");
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: fp0 }).precision.reason, "probe-failed");
  const r1b = MP.probePrecision({ inv, prompt: "p" });
  assert.strictEqual(r1b.rec.failKind, "config", "조건이 그대로면 다시 봐도 같은 설정 문제");
  fs.writeFileSync(cmd, '@"' + process.execPath + '" "' + FAKE_CODEX + '" %*\r\n'); // 사람이 같은 경로에 설치
  assert.strictEqual(CL.precisionExecFp(inv), fp0, "지문은 그대로(설정 바뀜 계기로는 못 잡는 경우)");
  const r2 = withEnv({ FAKE_CODEX_MODE: "ok" }, () => MP.probePrecision({ inv, prompt: "p" }));
  assert.strictEqual(r2.rec.ok, true, JSON.stringify(r2.rec));
  assert.strictEqual(CL.mapReadinessView({ precisionFpNow: fp0 }).precision.ok, true, "다시 보기 점검이 풀어 줌");
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  reset();
});

t("[26] 설정 문제 다시 보기 간격 — 다시 보기 시각 전엔 어느 창도 예약하지 않고 그 시각을 알려 줌 · 시각 뒤엔 시도 1부터 열림 · 증명이 살아 있으면 종전대로 거부(1-나-2)", () => {
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
  assert.ok(CL.markAutoReprobeRecheck("precision:PC"));
  const out = {};
  assert.strictEqual(CL.claimAutoReprobe("precision:PC", out), null, "다시 보기 시각 전=기다림");
  assert.ok(out.retryAt && Date.parse(out.retryAt) > Date.now() + 9 * 60000 && Date.parse(out.retryAt) <= Date.now() + CL.AUTO_REPROBE_RECHECK_MS, "기다릴 시각(10분 뒤)을 알려 줌");
  assert.strictEqual(CL.autoReprobeState("precision:PC"), "open", "막힌 상태가 아님(시간이 지나면 스스로 다시)");
  const led = JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8"));
  led.find((e) => e.sig === "precision:PC").recheckAfter = new Date(Date.now() - 1000).toISOString(); fs.writeFileSync(CL.AUTO_REPROBE_FILE, JSON.stringify(led));
  assert.strictEqual(CL.claimAutoReprobe("precision:PC"), true, "시각 뒤=다시 예약");
  assert.strictEqual(JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8")).find((e) => e.sig === "precision:PC").tries, 1, "끝난 실행이라 죽은 실행 상한에 안 셈");
  assert.ok(CL.writeMapReadinessGuarded("precision", { ok: true, probedAt: "2026-11-24T11:00:00.000Z", fp: "PC" }, () => "PC").ok);
  assert.ok(CL.markAutoReprobeRecheck("precision:PC"));
  assert.strictEqual(CL.claimAutoReprobe("precision:PC"), false, "증명이 살아 있으면 종전대로 거부");
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  try { fs.unlinkSync(CL.MAP_READINESS_FILE); } catch { /* 없음 */ }
});

t("[28] 예약 번호 — 늦게 끝난 앞 창의 정산(지움·완료·다시 보기)이 그 사이 다른 창이 넘겨받은 예약을 건드리지 않음 · 번호 없는 옛 호출은 종전대로(1-나-2 · 구현 검증 1판 blocker)", () => {
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  const K = "self:null";
  const o1 = {}; assert.strictEqual(CL.claimAutoReprobe(K, o1), true); assert.ok(/^[0-9a-f]{12}$/.test(o1.claimId), "예약 번호를 돌려줌");
  const age = () => { const led = JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8")); led.find((e) => e.sig === K).ts = new Date(Date.now() - 11 * 60000).toISOString(); fs.writeFileSync(CL.AUTO_REPROBE_FILE, JSON.stringify(led)); };
  age(); // 앞 창 결과가 늦음(절전 복귀 등) — TTL 이 지나 다른 창이 넘겨받음
  const o2 = {}; assert.strictEqual(CL.claimAutoReprobe(K, o2), true); assert.notStrictEqual(o2.claimId, o1.claimId);
  const entry = () => JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8")).find((e) => e.sig === K);
  assert.strictEqual(CL.settleAutoReprobeTransient(K, o1.claimId), false, "앞 창의 지움=건드리지 않음");
  assert.ok(entry() && entry().state === "started" && entry().claimId === o2.claimId, "둘째 창 예약 그대로");
  assert.strictEqual(CL.completeAutoReprobe(K, o1.claimId), false, "앞 창의 완료=건드리지 않음");
  assert.strictEqual(CL.markAutoReprobeRecheck(K, undefined, o1.claimId), false, "앞 창의 다시 보기=건드리지 않음");
  assert.ok(entry().state === "started" && entry().claimId === o2.claimId && entry().tries === 2);
  assert.strictEqual(CL.claimAutoReprobe(K, {}), null, "셋째 창=둘째 창 진행 중이라 기다림(앞 창 정산이 예약을 지우지 않았으므로)");
  assert.ok(CL.markAutoReprobeRecheck(K, undefined, o2.claimId), "제 번호의 정산은 됨");
  assert.strictEqual(entry().state, "done");
  // [2판 blocker] 새 예약이 먼저 정산돼 지워진 뒤 앞 창의 늦은 정산=되살리지 않음(정상 도우미의 다음 점검을 10분 막지 않게)
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  const p1 = {}; assert.strictEqual(CL.claimAutoReprobe(K, p1), true);
  age();
  const p2 = {}; assert.strictEqual(CL.claimAutoReprobe(K, p2), true);
  assert.ok(CL.settleAutoReprobeTransient(K, p2.claimId), "둘째 창 성공=예약 지움");
  assert.strictEqual(entry(), undefined);
  assert.strictEqual(CL.markAutoReprobeRecheck(K, undefined, p1.claimId), false, "앞 창의 늦은 다시 보기=지워진 예약을 되살리지 않음");
  assert.strictEqual(CL.completeAutoReprobe(K, p1.claimId), false, "앞 창의 늦은 완료=되살리지 않음");
  assert.strictEqual(entry(), undefined, "장부에 그 열쇠 없음 그대로");
  assert.strictEqual(CL.claimAutoReprobe(K, {}), true, "셋째 창=바로 예약(10분 기다리지 않음)");
  // 번호 없는 옛 호출의 완료는 종전대로 재등록
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.ok(CL.completeAutoReprobe("precision:PR"));
  assert.ok(JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8")).some((e) => e.sig === "precision:PR" && e.state === "done"), "옛 호출=밀려난 뒤 완료 재등록(종전)");
  // 번호 없이 부르는 옛 호출=종전대로(바꿈)
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
  assert.strictEqual(CL.claimAutoReprobe("precision:PQ"), true);
  assert.ok(CL.settleAutoReprobeTransient("precision:PQ"));
  assert.ok(!JSON.parse(fs.readFileSync(CL.AUTO_REPROBE_FILE, "utf8")).some((e) => e.sig === "precision:PQ"), "옛 호출=종전대로 지움");
  try { fs.unlinkSync(CL.AUTO_REPROBE_FILE); } catch { /* 없음 */ }
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); n++; console.log("  통과 " + name); }
    catch (e) { console.error("  실패 " + name + "\n" + ((e && e.stack) || e)); process.exitCode = 1; }
  }
  console.log(process.exitCode ? "담당 상태 시험 실패" : `담당 상태 시험 ${n}건 통과`);
})();
