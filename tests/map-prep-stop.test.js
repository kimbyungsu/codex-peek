"use strict";
/*
 * 지도 준비 잠금 겹침과 멈춤 표시 — 2026-11-08 실사고 반례 잠금.
 * 자동 보강이 지도를 쓰는 2초 사이에 지도 준비(map-bootstrap) 자식이 같은 지도 잠금을 기다리다(한도 약 0.6초) 시간이 다 돼 '실패'로 남았고,
 * 부모가 failed 를 무조건 정지(1차 #5)로 다뤄 대기표가 7주 동안 갱신되지 않았다 → 자동 보강 실행기는 5분마다 '낡은 대기표(queue-stale)'로 그냥 끝남.
 * 대시보드에는 이 상태를 보여 주는 곳이 없었다.
 * 고친 것: 잠금 겹침 실패=errorKind "lock-busy"(옛 기록은 고정 머리말로 알아봄) → 부모가 1분 뒤 스스로 다시 · 자동 자식이 넘겨받음 · 연속 10번이면 사람 몫.
 * 사람 몫 멈춤은 가벼운 판정(bootstrapRunStop)으로 화면 네 곳(정할 것 · 개요 지도 줄 · 검증 설정 지도 담당 · 지도 화면 0회 이유)에 보이고 '다시 시도' 버튼이 수동 복구와 같은 명령을 띄운다.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "mapprep_home_"));
process.env.CODEX_BRIDGE_HOME = home; // require 전에 — 모듈 상수가 require 시점에 고정됨
const ROOT = path.join(__dirname, "..");
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const MB = require(path.join(ROOT, "bridge", "map-bootstrap.js"));
const MR = require(path.join(ROOT, "bridge", "map-runtime.js"));
const MBpath = path.join(ROOT, "bridge", "map-bootstrap.js");

function mkRepo(name) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), "mapprep_" + name + "_"));
  fs.mkdirSync(path.join(r, "src"));
  fs.writeFileSync(path.join(r, "src", "a.js"), "module.exports = 1;\n");
  return r;
}
function setScoutOn(ws) {
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
}
function rs(repo) { try { return JSON.parse(fs.readFileSync(MB.rsFileFor(repo), "utf8")); } catch { return null; } }
function putRs(repo, o) { fs.mkdirSync(MB.RUN_DIR, { recursive: true }); fs.writeFileSync(MB.rsFileFor(repo), JSON.stringify({ pid: 1, runId: "r0", repo, ...o })); }
const ago = (ms) => new Date(Date.now() - ms).toISOString();
async function waitRs(repo, pred, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) { const x = rs(repo); if (pred(x)) return x; await sleep(50); }
  return null;
}
// 지도가 있고 대기표가 없는(=낡은) 저장소 — 지도 준비 '보강 대기표 맞추기(ensure)' 대상
function readyRepo(name) {
  const ws = mkRepo(name);
  setScoutOn(ws); MB.grantConsent(ws, "test");
  if (MR.runCli(ws, "init") !== 0) throw new Error("init");
  try { fs.unlinkSync(MB.queueFileFor(ws)); } catch { /* 없음 */ }
  return ws;
}

async function main() {
  console.log("[1] 잠금 겹침 실패 알아보기");
  {
    ok(MB.failedLockBusy({ phase: "failed", errorKind: "lock-busy" }) === true, "표식(errorKind lock-busy)이 있으면 잠금 겹침");
    ok(MB.failedLockBusy({ phase: "failed", error: "정본 잠금 실패: lock-timeout: C:\\x\\phys-1.lock" }) === true, "표식이 생기기 전 옛 기록(고정 머리말)도 잠금 겹침으로 알아봄 — 지금 이 PC의 codex-peek 기록 모양");
    ok(MB.failedLockBusy({ phase: "failed", error: "정본 잠금 실패: dead-lock-holder: C:\\x.lock" }) === false, "잠금 시간 초과가 아닌 잠금 실패는 아님");
    ok(MB.failedLockBusy({ phase: "failed", error: "topology 판독 실패" }) === false && MB.failedLockBusy({ phase: "failed", error: "큐 기록 실패" }) === false, "다른 실패는 아님(종전처럼 사람 몫)");
    ok(MB.failedLockBusy({ phase: "done", errorKind: "lock-busy" }) === false && MB.failedLockBusy(null) === false, "실패가 아니면 아님");
    ok(MB.lockBusyRetryable({ phase: "failed", errorKind: "lock-busy" }) === true && MB.lockBusyRetryable({ phase: "failed", errorKind: "lock-busy", attempts: 9 }) === true, "상한 전이면 스스로 다시");
    ok(MB.lockBusyRetryable({ phase: "failed", errorKind: "lock-busy", attempts: MB.LOCK_BUSY_MAX_ATTEMPTS }) === false && MB.LOCK_BUSY_MAX_ATTEMPTS === 10, "연속 10번째부터는 사람 몫");
    ok(MB.LOCK_BUSY_RETRY_MS === 60000, "다시 시도 간격 1분");
  }

  console.log("[2] 부모 판정 — 잠금 겹침은 잠시 뒤 스스로 다시, 다른 실패는 종전처럼 정지");
  {
    const ws = readyRepo("gate");
    putRs(ws, { phase: "failed", errorKind: "lock-busy", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(1000), attempts: 1 });
    const r1 = MB.maybeSpawnBootstrap(ws);
    ok(r1.spawned === false && r1.reason === "lock-busy-wait", "방금 겹쳤으면 기다림(자식 안 띄움) — " + r1.reason);
    ok(MB.hookTick(ws) === null, "기다리는 동안 대화 안내 줄 없음(사람 몫 아님)");
    { // 기다리는 순간 정찰 대상이 바뀌었으면 종전 '대상 바뀜' 안내는 그대로 나온다
      const other = readyRepo("gate-other");
      fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on", scoutRepo: other }));
      putRs(other, { phase: "failed", errorKind: "lock-busy", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(1000), attempts: 1 });
      const note = MB.hookTick(ws);
      ok(typeof note === "string" && /정찰 대상이 바뀌었다|scout target changed/i.test(note), "기다림과 대상 바뀜이 겹쳐도 대상 바뀜 안내는 나옴");
      fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
      MB.hookTick(ws); // 대상 기록을 원래로
    }
    putRs(ws, { phase: "failed", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(1000), attempts: 1 });
    ok(MB.maybeSpawnBootstrap(ws).reason === "lock-busy-wait", "옛 기록(표식 없음)도 같은 기다림");
    putRs(ws, { phase: "failed", errorKind: "lock-busy", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(10 * 60 * 1000), attempts: MB.LOCK_BUSY_MAX_ATTEMPTS });
    const rCap = MB.maybeSpawnBootstrap(ws);
    ok(rCap.spawned === false && rCap.reason === "failed", "연속 10번 겹침 → 사람 몫 실패로 정지");
    putRs(ws, { phase: "failed", error: "큐 기록 실패(가정)", doneAt: ago(10 * 60 * 1000) });
    ok(MB.maybeSpawnBootstrap(ws).reason === "failed", "다른 실패는 시간이 지나도 종전처럼 정지(1차 #5)");
    // 1분 지난 잠금 겹침(옛 기록 모양) → 자식을 띄워 대기표를 맞추고 끝남
    putRs(ws, { phase: "failed", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(2 * 60 * 1000), attempts: 1, startedAt: ago(2 * 60 * 1000) });
    const r2 = MB.maybeSpawnBootstrap(ws);
    ok(r2.spawned === true && r2.mode === "ensure", "1분 지난 옛 잠금 겹침 기록 → 스스로 자식 띄움(대기표 맞추기)");
    const done = await waitRs(ws, (x) => x && x.phase === "done", 20000);
    ok(!!done, "자식이 실패 기록을 넘겨받아 끝남(done)");
    ok(!!done && done.attempts === 2, "잠금 겹침 연속 횟수 승계(1→2 · 상한 재료) — " + (done && done.attempts));
    ok(MB.parentSignals(ws).queueSane === true, "대기표가 지금 지도에 맞춰짐 → 자동 보강 실행기가 다시 일할 수 있음");
    ok(MB.maybeSpawnBootstrap(ws).reason === "ready", "다음 판정은 준비 끝(ready)");
  }

  console.log("[3] 자식 선점 — 자동 자식은 잠금 겹침 실패만 넘겨받음");
  {
    const ws = readyRepo("claim");
    putRs(ws, { phase: "failed", error: "큐 기록 실패(가정)", doneAt: ago(10 * 60 * 1000) });
    const before = fs.readFileSync(MB.rsFileFor(ws), "utf8");
    ok(MB.runChild(ws, false) === 3 && fs.readFileSync(MB.rsFileFor(ws), "utf8") === before, "다른 실패는 자동 자식이 못 넘겨받음(종전)");
    putRs(ws, { phase: "failed", errorKind: "lock-busy", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(10 * 60 * 1000), attempts: MB.LOCK_BUSY_MAX_ATTEMPTS });
    ok(MB.runChild(ws, false) === 3, "상한에 닿은 잠금 겹침도 자동 자식은 못 넘겨받음");
    ok(MB.runChild(ws, true) === 0 && rs(ws).phase === "done" && rs(ws).attempts === 1, "수동 실행은 어떤 실패든 넘겨받고 횟수는 1부터");
  }

  console.log("[4] 실제 겹침 재현 — 지도 잠금을 쥔 동안 자식을 띄우면 '잠금 겹침' 실패로 남고, 뒤에 스스로 풀림");
  {
    const ws = readyRepo("real");
    putRs(ws, { phase: "done", doneAt: ago(1000) }); // 앞선 정상 실행
    const child = spawn(process.execPath, [MBpath, "run", ws], { stdio: "ignore", env: process.env });
    const exited = new Promise((r) => child.on("exit", (c) => r(c)));
    const held = MR.withMapLock(ws, () => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000); } catch { /* 무해 */ } return true; }); // 자동 보강이 지도를 쓰는 동안을 흉내(3초)
    ok(held.ok === true, "(전제) 시험이 지도 잠금을 3초 쥠");
    const code = await exited;
    const r = rs(ws);
    ok(code === 1 && r && r.phase === "failed", "자식은 잠금을 못 잡고 실패로 끝남 — 종료 " + code + " · " + (r && r.phase));
    ok(!!r && r.errorKind === "lock-busy" && /^정본 잠금 실패: lock-timeout: /.test(String(r.error)), "실패에 '잠금 겹침' 표식 — " + (r && r.error ? String(r.error).slice(0, 40) : ""));
    ok(MB.maybeSpawnBootstrap(ws).reason === "lock-busy-wait", "부모는 사람 몫으로 정지하지 않고 기다림");
    ok(MB.bootstrapRunStop(ws) === null && MB.bootstrapStatusFor(ws).state === "bootstrap-retrying", "화면 멈춤 판정 없음 · 상태 조회는 '다시 시도 예정'");
    const cur = rs(ws); fs.writeFileSync(MB.rsFileFor(ws), JSON.stringify({ ...cur, doneAt: ago(2 * 60 * 1000) })); // 1분이 지났다고 치고
    const r2 = MB.maybeSpawnBootstrap(ws);
    ok(r2.spawned === true, "1분 뒤 스스로 다시 띄움");
    ok(!!(await waitRs(ws, (x) => x && x.phase === "done", 20000)) && MB.parentSignals(ws).queueSane === true, "두 번째는 잠금이 비어 끝남 · 대기표 맞춰짐");
  }

  console.log("[5] 화면용 멈춤 판정(bootstrapRunStop) — 사람 몫일 때만");
  {
    const ws = readyRepo("stop");
    putRs(ws, { phase: "done", doneAt: ago(1000) });
    ok(MB.bootstrapRunStop(ws) === null, "끝남 → 멈춤 아님");
    putRs(ws, { phase: "failed", errorKind: "lock-busy", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(1000), attempts: 3 });
    ok(MB.bootstrapRunStop(ws) === null, "잠금 겹침(상한 전) → 멈춤 아님(스스로 다시)");
    putRs(ws, { phase: "failed", errorKind: "lock-busy", error: "정본 잠금 실패: lock-timeout: x", doneAt: ago(1000), attempts: 10 });
    ok((MB.bootstrapRunStop(ws) || {}).state === "bootstrap-failed" && MB.bootstrapStatusFor(ws).state === "bootstrap-failed", "잠금 겹침 상한 → 멈춤(실패)");
    putRs(ws, { phase: "failed", error: "큐 기록 실패(가정)", doneAt: ago(1000) });
    const s1 = MB.bootstrapRunStop(ws);
    ok(!!s1 && s1.state === "bootstrap-failed" && s1.rs && s1.rs.error === "큐 기록 실패(가정)", "다른 실패 → 멈춤 + 기록된 사유");
    putRs(ws, { phase: "blocked", reason: "schema-invalid", error: "형식 위반(가정)", doneAt: ago(1000) });
    ok((MB.bootstrapRunStop(ws) || {}).state === "bootstrap-blocked" && MB.bootstrapStatusFor(ws).state !== "bootstrap-blocked", "막힘(지도 있음) → 화면 멈춤 · 상태 조회는 종전처럼 지도 상태로 자세히");
    fs.writeFileSync(MB.rsFileFor(ws), "{broken");
    ok((MB.bootstrapRunStop(ws) || {}).state === "state-invalid", "상태 기록 손상 → 멈춤");
    putRs(ws, { phase: "running", pid: process.pid, doneAt: undefined });
    ok(MB.bootstrapRunStop(ws) === null, "살아 있는 진행 중 → 멈춤 아님");
  }

  console.log("[6] 화면 — 멈춤이 네 자리에 보이고 '다시 시도'가 수동 복구와 같은 명령을 부름");
  {
    const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
    // 확장: 자료 · 버튼 처리 · 실행
    ok(/mapPrep: \(\(\) => \{[\s\S]{0,400}scoutMode !== "on"\) return null;[\s\S]{0,400}bootstrapRunStop[\s\S]{0,600}ws, slot: loadLangExt\(\) \}/.test(src), "화면 자료 mapPrep — 3트랙에서만 · 같은 멈춤 판정 · 보이던 프로젝트·언어 칸 동봉");
    ok(/m\?\.type === "mapPrepRetry"\) \{ const wsP = boundCardWs\(m\.ws\); const lgP = wsP \? boundCardSlot\(m\.lang\) : null; if \(wsP && lgP\) retryMapPrepFromUi\(wsP, lgP, m\.repo\)/.test(src), "'다시 시도' 메시지는 보이던 프로젝트·언어 칸으로만 처리(다른 프로젝트에 안 씀)");
    const fn = src.slice(src.indexOf("function retryMapPrepFromUi("), src.indexOf("// probe용 codex 실행 해석"));
    ok(/normWs\(shownRepo\) !== normWs\(repo9\)/.test(fn) && /return;/.test(fn), "화면이 보이던 저장소와 지금 저장소가 다르면 아무것도 안 함");
    ok(/spawn\(process\.execPath, \[path\.join\(BRIDGE_DIR, "scope-map\.js"\), repo9, "bootstrap"\]/.test(fn) && /mapPrepRetryBusy/.test(fn), "수동 복구와 같은 명령(scope-map <저장소> bootstrap) · 한 번에 하나");
    // 정할 것 · 지도 화면 0회 이유 · 지도 담당 자리
    ok(/if\(d\.mapPrep\) acts9\.push\(\{n:1, tab:"setup", el:"#mapPrepLine", elAlt:"#vsMapFold", attn:true, label:T\("지도 준비 멈춤 — /.test(src), "정할 것 합계에 한 건 · 지도 담당 줄로 이동");
    ok(/if\(d\.mapPrep\) return lead\+T\("지도 준비가 멈춰 자동 보강이 새 지도를 받지 못해요/.test(src), "지도 화면 '0회인 이유'가 멈춤을 먼저 말함");
    const fold = src.slice(src.indexOf('<details id="vsMapFold">'), src.indexOf("</details>", src.indexOf('<details id="vsMapFold">')));
    ok(fold.includes('<div id="mapPrepLine" class="mpline" style="display:none"></div>'), "지도 담당 줄 안에 멈춤 자리");
    // 웹뷰 함수 실제 실행(최소 DOM 대역)
    const els = {};
    const mk = (id) => { const e = { id, style: {}, children: [], textContent: "", className: "", disabled: false, listeners: {}, classList: { set: new Set(), toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
      replaceChildren() { this.children = []; }, appendChild(c) { this.children.push(c); return c; }, addEventListener(k, f) { this.listeners[k] = f; } }; els[id] = e; return e; };
    ["mapPrepLine", "vsMapSum", "vsImplSum", "vsCodexSum", "vsRbSum", "ovMapRow", "ovMap", "ovMapBar", "ovRulesSum"].forEach(mk);
    const posted = [];
    global.$ = (id) => els[id] || null;
    global.T = (ko) => ko;
    global.el = (tag, cls, text) => { const e = mk("_" + Math.random()); e.tag = tag; e.className = cls || ""; e.textContent = text == null ? "" : text; return e; };
    global.document = { querySelector: () => null };
    global.vscode = { postMessage: (m) => posted.push(m) };
    const US = require(path.join(ROOT, "out", "ui-setup.js"));
    const mp = { state: "bootstrap-failed", error: "정본 잠금 실패: lock-timeout: x", since: "2026-09-19T22:02:52.046Z", repo: "D:\\r", ws: "d:/w", slot: "ko" };
    US.sMapPrep({ mapPrep: null });
    ok(els.mapPrepLine.style.display === "none" && els.mapPrepLine.children.length === 0, "멈춤 없으면 자리 숨김");
    US.sMapPrep({ mapPrep: mp });
    const texts = els.mapPrepLine.children.map((c) => c.textContent);
    ok(els.mapPrepLine.style.display === "" && /^지도 준비가 실패로 멈췄어요 \(\d+\/\d+ \d\d:\d\d부터\)$/.test(texts[0]), "무엇이 언제부터 멈췄는지 — " + texts[0]);
    ok(/자동 보강은 새 지도를 받지 못해 돌지 않아요/.test(texts[1]) && texts[2] === "기록된 사유: 정본 잠금 실패: lock-timeout: x", "그 결과(자동 보강이 안 돎)와 기록된 사유");
    const btn = els.mapPrepLine.children[3];
    ok(btn && btn.tag === "button" && btn.textContent === "지도 준비 다시 시도", "다시 시도 버튼");
    btn.listeners.click();
    ok(posted.length === 1 && posted[0].type === "mapPrepRetry" && posted[0].ws === "d:/w" && posted[0].lang === "ko" && posted[0].repo === "D:\\r" && btn.disabled === true, "누르면 보이던 프로젝트·언어 칸·저장소와 함께 보냄 · 두 번 못 누름");
    for (const st of ["bootstrap-blocked", "state-lock-blocked", "state-invalid"]) { US.sMapPrep({ mapPrep: { ...mp, state: st } }); ok(/멈췄어요/.test(els.mapPrepLine.children[0].textContent) && els.mapPrepLine.children.some((c) => c.tag === "button"), st + " 도 멈춤 설명과 버튼"); }
    global.sOn = () => "on"; global.sLines = () => 0;
    global.rulePendingOf = new Function("T", require("./_rf-prelude.js").pendingPrelude() + "\nreturn rulePendingOf;")((ko) => ko); // [2026-11-22] 수칙서 줄 '제안 대기' 한 출처(산출물 실물) — 이 시험은 그 줄을 보지 않지만 sRules 가 부른다
    US.sRules({ mapPrep: mp });
    ok(/^지도 준비 멈춤 — 펼쳐서 다시 시도 · /.test(els.vsMapSum.textContent) && els.vsMapSum.classList.contains("act"), "지도 담당 줄이 접혀 있어도 요약에 멈춤(할 일 색)");
    US.sRules({ mapPrep: null });
    ok(!/지도 준비 멈춤/.test(els.vsMapSum.textContent) && !els.vsMapSum.classList.contains("act"), "멈춤이 풀리면 요약도 원래대로");
    const SH = require(path.join(ROOT, "out", "ui-shell.js"));
    SH.ovProjectRows({ contract: { scoutMode: "on" }, mapPrep: mp, mapCurrent: null });
    ok(/^지도 준비 멈춤 · /.test(els.ovMap.textContent) && /\bact\b/.test(els.ovMap.className), "개요 '이 프로젝트 · 지도' 줄에 멈춤(할 일 색)");
    SH.ovProjectRows({ contract: { scoutMode: "on" }, mapPrep: null, enrich: { humanAction: "retry" }, mapCurrent: null });
    ok(/^자동 보강 멈춤 · /.test(els.ovMap.textContent), "지도 준비 멈춤이 없으면 종전 자동 보강 멈춤 표시 그대로");
  }

  console.log("[7] 확인한 저장소로만 기동(expectRepo) — 동의 뒤 판독 전에 다른 창이 정찰 대상을 A→B 로 바꾸는 순서(Codex 확인 2회차 f-e641e7c2 재현)");
  {
    const ws = mkRepo("ws-exp");
    const A = mkRepo("exp-a"), Bp = mkRepo("exp-b");
    const setTarget = (r) => { fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true }); fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on", scoutRepo: r })); };
    MB.grantConsent(Bp, "test"); // B 에는 예전 동의가 있다(경고 없이 진행되던 조건)
    setTarget(A);
    MB.grantConsent(A, "test"); // A 동의 창 승인 → 동의 기록
    setTarget(Bp); // 바로 그 뒤, 지도 준비가 계약을 읽기 전에 다른 창이 대상을 B 로
    const r = MB.maybeSpawnBootstrap(ws, "ko", A);
    ok(r.spawned === false && r.reason === "target-changed" && CL.normWs(r.repo) === CL.normWs(Bp), "확인한 A 와 지금 대상 B 가 다름 → 기동 안 함(target-changed) — " + r.reason);
    ok(rs(Bp) === null && rs(A) === null, "어느 저장소에도 지도 준비가 시작되지 않음");
    ok(MB.hookTick(ws) !== undefined && MB.maybeSpawnBootstrap(ws, "ko").reason !== "target-changed", "확인 없이 부르는 훅·옛 호출은 종전 그대로(지금 대상 기준)");
    await waitRs(Bp, (x) => !!x && x.phase !== "running", 20000); // 훅이 띄운 B 지도 준비가 끝날 때까지(시험 뒤에 남지 않게)
    setTarget(A);
    const r2 = MB.maybeSpawnBootstrap(ws, "ko", A.toUpperCase().replace(/\\/g, "/"));
    ok(r2.reason !== "target-changed", "같은 저장소를 다른 표기(대소문자·구분자)로 넘겨도 같은 대상으로 봄 — " + (r2.spawned ? "spawned " + r2.mode : r2.reason));
    if (r2.spawned) await waitRs(A, (x) => x && x.phase !== "running", 20000);
  }

  console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* 무해 */ }
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
