"use strict";
// [Envelope Selector v7 §3] 무부작용 선별 실행기 — 정찰 계층에서 '공급자 해석·격리 exec·사용량 기록'만
// 추출(설계검증 1차 보완: runScout 재사용 금지 — 그 함수는 scope 수집·MAP 기록 부작용 내장).
// 팔 고정=구현 턴과 같은 provider(3차 blocker②⑥): Claude 턴→self(claude)·Codex 턴→codex — 자동 결정·설정
// 없음(교차·외부 API 팔은 v1 제외: 원문이 이미 가 있는 서비스 밖으로 원문 불전송이 경계 그 자체).
// 실행 형태(3차 blocker④): 비동기 spawn — 호출자(worker)가 실행 '중'에도 cancel-intent를 관측하고
// cancel()로 프로세스 트리를 종료할 수 있다(spawnSync 5~8분 블록 금지).
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const CL = require("./contract-lib.js");
// [AFTER-0.1.104-FIXES 설계 A-1] self 팔(Claude)은 도우미 실행기(claude-helper.js)가 맡는다 — 실행 파일 고르기·격리(안전 모드·도구 0·실행 기록
// 안 남김·빈 작업 폴더)·정해진 틀 답. 이 파일은 팔 고정·Codex 팔·페이지 루프만.
const CH = require("./claude-helper.js");

// 팔 결정 — 구현 턴 provider 판독(constraintTurnContext와 같은 env 계보). 교차를 만들 설정 인자는 없다(소스 계약).
function selectorArmForTurn(env) {
  const e = env || process.env;
  if (typeof e.CLAUDE_CODE_SESSION_ID === "string" && e.CLAUDE_CODE_SESSION_ID) return "self";
  if (typeof e.CODEX_THREAD_ID === "string" && e.CODEX_THREAD_ID) return "codex";
  return null; // 판독 불가=선별 불가(호출자가 fail-closed)
}

const SELF_DENY = CH.SELF_DENY;
// Windows 포함 프로세스 트리 종료 — 자식(셔틀 경유 손자 포함)까지. 종료 확인은 호출자 promise 정착으로(정본=claude-helper).
const killTree = CH.killTree;

// 페이지 1회 실행 — 반환 {promise, cancel}. promise는 {ok, output, key, detail, durationMs, cancelled[, runner]}로 정착.
// 격리: self=도우미 실행기(안전 모드·도구 0·기록 안 남김·빈 작업 폴더 · schema 가 있으면 정해진 틀 답) / codex=빈 임시 폴더·read-only·ephemeral(정찰 exec 인자 재사용 · schema 무시).
function runSelectorPage({ arm, prompt, timeoutMs, schema }) {
  if (arm === "self") return CH.runClaudeHelper({ prompt, timeoutMs, schema });
  const t0 = Date.now();
  let child = null, cancelled = false, settled = false;
  const cancel = () => { cancelled = true; if (child && !settled) killTree(child.pid); };
  const promise = new Promise((resolve) => {
    const done = (r) => { if (!settled) { settled = true; resolve({ ...r, durationMs: Date.now() - t0, cancelled }); } };
    let target, args, opts, tmpCwd = null, outFile = null;
    // [2단계 묶음 1-가] 담당 상태 한 곳 — 격리 홈으로 띄워도 계정은 원래 홈(codexProviderKey 기본 홈=아래 realHome 과 같은 해석). 취소는 기록하지 않음.
    let pk9 = "", startedAt9 = null;
    const note9 = (call) => { if (pk9) CL.recordProviderCall(pk9, "selector", Object.assign({ startedAt: startedAt9 || undefined }, call)); };
    try {
      if (arm === "codex") {
        const inv = require("./codex-bridge.js").resolveCodex();
        target = CL.resolveExecutableForSpawn(inv.file, process.env);
        pk9 = CL.codexProviderKey(inv);
        if (!target) { note9({ ok: false, launched: false, cliMissing: true, detail: "codex-not-found" }); return done({ ok: false, key: "cli-missing", detail: "codex-not-found" }); }
        tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "selector-codex-"));
        outFile = path.join(tmpCwd, "selector-out.txt");
        // [3a 확인검증 blocker ab-7] 사용자 config.toml(MCP 포함) 무효화의 정본=격리 홈 — 빈 표 -c 오버라이드는
        // '병합'이라 기존 서버가 enabled로 남는 것이 실측됨(폐기). 임시 CODEX_HOME에 인증 파일만 복사해
        // 설정 파일 자체가 없는 홈에서 실행(MCP 0·기본 설정). 인증 사본은 아래 close에서 홈째 삭제.
        const realHome = (() => {
          let h = process.env.CODEX_HOME || "";
          try { if (!h) h = fs.readFileSync(path.join(CL.BRIDGE_DIR, "codex-home.txt"), "utf8").trim(); } catch { /* 미기록 */ }
          return h || path.join(os.homedir(), ".codex");
        })();
        const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "selector-codex-home-"));
        try { fs.copyFileSync(path.join(realHome, "auth.json"), path.join(tmpHome, "auth.json")); }
        catch { try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch { /* 잔재 무해 */ } try { fs.rmSync(tmpCwd, { recursive: true, force: true }); } catch { /* 잔재 무해 */ } note9({ ok: false, launched: false, configMissing: true, detail: "codex auth.json unreadable" }); return done({ ok: false, key: "auth-missing", detail: "codex auth.json unreadable" }); }
        tmpCwd = tmpCwd; // (가독) cwd=빈 임시 폴더 유지
        args = [...inv.args, ...CL.codexScoutExecArgs(outFile)]; // read-only·--ephemeral·출력 파일 — 정찰 격리 인자 재사용
        opts = { cwd: tmpCwd, env: { ...CL.codexScoutExecEnv(process.env, "selector"), CODEX_HOME: tmpHome }, windowsHide: true, shell: !!inv.shell, stdio: ["pipe", "ignore", "pipe"] };
        opts.__tmpHome = tmpHome;
      } else return done({ ok: false, key: "bad-arm", detail: String(arm) });
    } catch (e) { return done({ ok: false, key: "spawn-prep-failed", detail: String((e && e.message) || e) }); }
    let out = "", err = "";
    startedAt9 = new Date().toISOString();
    try { child = spawn(target, args, opts); } catch (e) { note9({ ok: false, launched: false, spawnErrorCode: e && e.code, detail: String((e && (e.code || e.message)) || e) }); return done({ ok: false, key: "spawn-failed", detail: String((e && e.message) || e) }); }
    const timer = setTimeout(() => { killTree(child.pid); }, Math.max(1000, Number(timeoutMs) || 1000));
    if (child.stdout) child.stdout.on("data", (d) => { out += String(d); });
    if (child.stderr) child.stderr.on("data", (d) => { err += String(d); });
    child.on("error", (e) => { clearTimeout(timer); if (!settled && !cancelled) note9({ ok: false, launched: !!(child && child.pid), spawnErrorCode: e && e.code, detail: String((e && (e.code || e.message)) || e) }); done({ ok: false, key: "spawn-failed", detail: String((e && e.message) || e) }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      let text = out;
      if (outFile) { try { text = fs.readFileSync(outFile, "utf8"); } catch { text = ""; } }
      if (tmpCwd) { try { fs.rmSync(tmpCwd, { recursive: true, force: true }); } catch { /* 임시 잔재 무해 */ } }
      if (opts && opts.__tmpHome) { try { fs.rmSync(opts.__tmpHome, { recursive: true, force: true }); } catch { /* 인증 사본 잔재 — TTL temp 정리 대상 */ } }
      if (cancelled) return done({ ok: false, key: "cancelled", detail: "" });
      const ok9 = code === 0 && !!String(text || "").trim();
      if (!settled) note9({ ok: ok9, launched: true, detail: `exit=${code} ` + String(err || "").slice(-200) });
      if (!ok9) return done({ ok: false, key: "call-failed", detail: `exit=${code} ` + String(err || "").slice(-200) });
      done({ ok: true, output: String(text).trim() });
    });
    try { child.stdin.end(prompt); } catch { /* close 핸들러가 실패 정착 */ }
  });
  return { promise, cancel };
}

// [4b] 페이지 풀 실행 공용 루프 — worker(내구 검증 선별)와 selector-preview(구현자 인지 채널)가 같은 함수를
// 쓴다(실행 규약 분기 금지: 병렬 상한·취소 폴링·예산·한 페이지 실패=전체 실패·유계 drain이 두 경로에서 동일).
// 반환 {st:"ok"|"cancelled"|"selector-timeout"|"selector-page", results, msg?} — results[i]={r,ids}(미정착=null).
async function runSelectorPages(opts) {
  const pages = Array.isArray(opts.pages) ? opts.pages : [];
  const parallel = Math.max(1, Number(opts.parallel) || 1);
  const pageRunner = typeof opts.pageRunner === "function" ? opts.pageRunner : runSelectorPage; // 시험 주입점: 가짜는 '페이지 실행기'만 대체 — 루프(시험 대상)는 항상 실물
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const results = new Array(pages.length).fill(null);
  const running = new Map();
  let next = 0, fail = null, cancelled = false;
  const cancelAll = () => { for (const h of running.values()) { try { h.cancel(); } catch { /* promise가 정착 */ } } };
  while ((next < pages.length || running.size) && !fail && !cancelled) {
    while (next < pages.length && running.size < parallel) {
      const idx = next++;
      const pg = pages[idx];
      const h = pageRunner({ arm: opts.arm, prompt: opts.buildPrompt(pg), timeoutMs: opts.timeoutMs, ...(typeof opts.buildSchema === "function" ? { schema: opts.buildSchema(pg) } : {}) });
      running.set(idx, h);
      h.promise.then((r) => { running.delete(idx); results[idx] = { r, ids: pg.map((it) => it.id) }; });
    }
    await sleep(Math.max(50, Number(opts.pollMs) || 250));
    if (typeof opts.shouldCancel === "function" && opts.shouldCancel()) { cancelled = true; cancelAll(); break; }
    if (Number.isFinite(opts.deadlineAt) && Date.now() > opts.deadlineAt) { fail = { key: "selector-timeout", msg: "selector budget elapsed (verification budget untouched)" }; cancelAll(); break; }
    for (const it of results) if (it && it.r && !it.r.ok && !fail) fail = { key: "selector-page", msg: "selector page failed: " + String(it.r.key || "") + " " + String(it.r.detail || "").slice(0, 200) };
    if (fail) cancelAll();
  }
  { // 회수 drain — 취소/실패 후에도 프로세스 종료가 promise 정착으로 확인될 때까지 유계 대기
    const hardStop = Date.now() + 30000;
    while (running.size && Date.now() < hardStop) await sleep(100);
  }
  if (cancelled) return { st: "cancelled", results };
  if (fail) return { st: fail.key, msg: fail.msg, results };
  return { st: "ok", results };
}

module.exports = { selectorArmForTurn, runSelectorPage, runSelectorPages, killTree, SELF_DENY };
