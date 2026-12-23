"use strict";
/*
 * [D-2026-12-15-cc-warn-flow] Claude 모델 · 강도 경고를 '사용자가 실제로 쓰는 순서'로 끝까지 돌려 본다 — 부품 시험만으로는 놓쳤던 두 실보고(2026-12-15)를 재현한다.
 *  ① 에이전트 활용: 강도 max 로 쓰다 창을 닫고 다시 열면 저장된 xhigh 로 열리는데, 'max 는 저장되지 않는다' 경고는 예전에 한 번 확인했다는 이유로 그 뒤 한 번도 다시 뜨지 않았다.
 *  ② 코덱드라이버: 대화에서 오푸스를 고른 줄이 대화 기록 끝에서 16MB 보다 앞에 있어 못 읽고, 열흘 전 페이블을 고른 기록을 '지금 고른 모델'로 삼아 '설정한 모델은 fable 인데…' 라고 거짓 경고했다.
 * 방식: 확장 산출물(out/extension.js) 전체를 가짜 VS Code 로 띄워(창 열기 = 새로 띄우기) 실제 파일(대화 기록 · 프로젝트 설정 · 경보 기록)에 대고 경고 동기화를 부른다.
 * [D-2026-12-21-cc-change-notice] [4]~[7] 은 '이 창에서 바꾼 순간'을 창 기록 · 공용 설정 파일까지 함께 돌린다 — [4] 는 2026-12-21 09:20 코덱드라이버에서 기록된 순서 그대로.
 */
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..");
const T_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cc_flow_"));
const CLAUDE = path.join(T_HOME, "claude"), PROJECTS = path.join(CLAUDE, "projects", "p");
process.env.CODEX_BRIDGE_HOME = path.join(T_HOME, "bridge"); process.env.CLAUDE_CONFIG_DIR = CLAUDE; delete process.env.CLAUDE_CODE_EFFORT_LEVEL;
const BR = process.env.CODEX_BRIDGE_HOME;
for (const d of [path.join(BR, "active"), PROJECTS]) fs.mkdirSync(d, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) if (f.endsWith(".js")) fs.copyFileSync(path.join(ROOT, "bridge", f), path.join(BR, f));
const OPUS = "claude-opus-5-5", MIN = 60000, DAY = 864e5;
const iso = (t) => new Date(t).toISOString();
const write = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof o === "string" ? o : JSON.stringify(o)); };
write(path.join(CLAUDE, "settings.json"), { model: "opus", modelSettings: { [OPUS]: { effortLevel: "xhigh" } } }); // 공용 값
const mkProj = (name) => { const ws = path.join(T_HOME, name); write(path.join(ws, ".claude", "settings.local.json"), { model: OPUS, modelSettings: { [OPUS]: { effortLevel: "xhigh" } } }); return ws; }; // 이 프로젝트에 고정된 값
// 대화 기록 줄
const human = (ws, t, text) => JSON.stringify({ type: "user", cwd: ws, isSidechain: false, origin: { kind: "human" }, turnOrigin: "human", timestamp: iso(t), message: { role: "user", content: [{ type: "text", text: text || "말" }] } });
const answer = (ws, t, effort, model) => JSON.stringify({ type: "assistant", cwd: ws, isSidechain: false, effort, timestamp: iso(t), message: { role: "assistant", model: model || OPUS, stop_reason: "end_turn", content: [{ type: "text", text: "답" }] } });
const picked = (ws, t, model) => JSON.stringify({ type: "user", cwd: ws, isSidechain: false, rowSource: "local", timestamp: iso(t), message: { role: "user", content: "<local-command-stdout>Set model to `" + model + "`</local-command-stdout>" } });
const conversation = (ws, sid, lines) => { fs.writeFileSync(path.join(PROJECTS, sid + ".jsonl"), lines.join("\n") + "\n"); write(path.join(BR, "active", sid + ".json"), { workspace: ws, claudeSession: sid, ts: iso(Date.now()) }); };
const append = (sid, line) => fs.appendFileSync(path.join(PROJECTS, sid + ".jsonl"), line + "\n");
const driftEvents = (ws, normWs) => { try { return JSON.parse(fs.readFileSync(path.join(BR, "integrity.json"), "utf8")).events.filter((e) => e.kind === "brain-drift" && normWs(e.workspace) === normWs(ws)); } catch { return []; } };
const ackAll = () => { const f = path.join(BR, "integrity.json"); const j = JSON.parse(fs.readFileSync(f, "utf8")); j.events.forEach((e) => { e.ack = true; }); write(f, j); };
// 창을 연다 = 확장을 새로 띄운다(창마다 '켜진 때' · 한 번 띄운 알림 기억이 새로 시작)
const popups = [];
let pinOn = true; // '프로젝트별 고정' 설정(codexBridge.pinClaudeChoicePerProject)
const focus = { focused: true }; // 이 창이 앞에 있는가(떠난 때는 leave 로 알림)
const openWindow = (ws) => {
  const noop = () => {}, cfg = { get: (k, d) => (k === "pinClaudeChoicePerProject" ? pinOn : d), update: async () => {}, inspect: () => undefined };
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === "then" ? undefined : deep()), apply: () => deep() });
  const vs = new Proxy({
    workspace: { workspaceFolders: [{ uri: { fsPath: ws }, name: "w", index: 0 }], getConfiguration: () => cfg, onDidChangeConfiguration: () => ({ dispose: noop }), onDidChangeWorkspaceFolders: () => ({ dispose: noop }) },
    window: { createOutputChannel: () => ({ appendLine: noop, append: noop, show: noop, dispose: noop }), showInformationMessage: async () => undefined, showWarningMessage: async (m) => { popups.push(String(m)); return undefined; }, showErrorMessage: async () => undefined, setStatusBarMessage: () => ({ dispose: noop }), createStatusBarItem: () => deep(), state: focus, onDidChangeWindowState: () => ({ dispose: noop }) },
    env: { language: "ko", appRoot: "", appName: "VS Code" }, version: "1.129.1",
    Uri: { file: (p) => ({ fsPath: p, toString: () => p }), joinPath: (u, ...p) => ({ fsPath: path.join(u.fsPath, ...p) }), parse: (s) => ({ fsPath: s, toString: () => s }) },
    EventEmitter: class { constructor() { this.event = () => ({ dispose: noop }); } fire() {} dispose() {} },
    StatusBarAlignment: { Left: 1, Right: 2 }, ViewColumn: { One: 1 }, ConfigurationTarget: { Global: 1 }, ThemeColor: class {}, MarkdownString: class { constructor(v) { this.value = v; } appendMarkdown() { return this; } },
    extensions: { getExtension: () => undefined, all: [] }, commands: { executeCommand: async () => undefined, registerCommand: () => ({ dispose: noop }) },
  }, { get: (t, k) => (k in t ? t[k] : deep()) });
  const origLoad = Module._load; Module._load = function (req) { return req === "vscode" ? vs : origLoad.apply(this, arguments); };
  try {
    const file = path.join(ROOT, "out", "extension.js");
    const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(fs.readFileSync(file, "utf8") + "\nmodule.exports.__t = { driftLog: (w) => readDriftLogView(w), ack: () => ackIntegrity('all'), sync: (w) => { lastDriftSync = 0; syncBrainDriftFor(w); }, normWs, watchLog: (f) => { ccLogFile = f; refreshSeenClaudeChoices(); ccByLines(); }, tick: () => tickCcChange(), saw: () => seeCcShared(), leave: (t) => { focusStartMs = 1; noteCcLeft(t); }, back: () => { focusStartMs = Date.now(); focusEndMs = null; } };", file);
    return m.exports.__t;
  } finally { Module._load = origLoad; }
};
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log("  ✅ " + m); };
const NOW = Date.now();

console.log("[1] max 로 쓰다가 창을 다시 여는 순서(에이전트 활용 실보고)");
{
  const ws = mkProj("agent"), SID = "flow-max-1";
  conversation(ws, SID, [human(ws, NOW - 30 * MIN), answer(ws, NOW - 29 * MIN, "max")]);
  // 이틀 전에 한 번 떴고 사용자가 확인한 'max 는 저장되지 않는 값' 경고가 기록에 남아 있다
  write(path.join(BR, "integrity.json"), { events: [{ id: "old", ack: true, ts: iso(NOW - 2 * DAY), workspace: ws, kind: "brain-drift", severity: "warning", sig: "cc-effort-reopen:" + OPUS + ":max!xhigh", detail: "old" }] });
  const w1 = openWindow(ws); popups.length = 0; w1.sync(ws);
  let ev = driftEvents(ws, w1.normWs);
  ok(ev.some((e) => !e.ack && /max/.test(e.detailKo) && /xhigh/.test(e.detailKo) && /저장되지 않는 값/.test(e.detailKo)) && popups.some((p) => /max/.test(p) && /xhigh/.test(p)),
    "★창을 열자 바로 새 경고(지난 답 max → 이 창은 저장된 xhigh)가 목록과 알림으로 뜸 — 예전에 확인한 것과 무관 " + JSON.stringify(ev.map((e) => [e.sig, e.ack])));
  append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 1, "max")); // 사용자가 max 를 다시 고르고 대화
  w1.sync(ws); ev = driftEvents(ws, w1.normWs);
  ok(ev.length === 1 && !ev[0].ack && ev[0].sig.startsWith("cc-effort-max:") && /창을 다시 열면/.test(ev[0].detailKo) && /xhigh/.test(ev[0].detailKo), "★max 로 첫 답이 나오면 같은 안내의 글이 'max 는 저장되지 않는 값 · 다시 열면 xhigh'로 바뀜 — 새 경고를 따로 올리지 않음(2026-12-20 '한 창에서 한 번')");
  ackAll();
  const w2 = openWindow(ws); popups.length = 0; w2.sync(ws);
  ev = driftEvents(ws, w2.normWs);
  const again = ev.length === 1 && !ev[0].ack && ev[0].sig.startsWith("cc-effort-max:") && popups.length === 1;
  ackAll(); w2.sync(ws); const quiet = driftEvents(ws, w2.normWs).every((e) => e.ack) && popups.length === 1; // 같은 창에서는 확인한 안내가 되살아나지 않음
  append(SID, human(ws, Date.now() + 10)); append(SID, answer(ws, Date.now() + 11, "max")); w2.sync(ws); // [2026-12-20 사용자 실보고 '처음 한 번, 잠시 뒤 또 한 번'] 확인한 뒤 max 로 첫 답이 나옴
  ev = driftEvents(ws, w2.normWs);
  ok(ev.length === 1 && ev[0].ack === true && /창을 다시 열면/.test(ev[0].detailKo) && popups.length === 1, "★다시 연 직후 안내를 확인한 뒤 max 로 답이 나와도 다시 뜨지 않음 — 확인 표시가 남고 글만 '다시 열면 돌아갈 수 있어요'로 바뀜(한 창에서 한 번) " + JSON.stringify(ev.map((e) => [e.sig, e.ack])));
  const w3 = openWindow(ws); popups.length = 0; w3.sync(ws); ev = driftEvents(ws, w3.normWs); // 확인만 하고 말을 보내지 않은 채 창을 닫았다가 다시 엶
  ok(again && quiet && ev.length === 1 && !ev[0].ack && popups.length === 1, "★다음에 또 다시 열어도 다시 뜸 — max 로 답한 뒤에도 · 확인만 하고 답 없이 닫았다 열어도 목록과 알림 모두(확인은 그 창의 안내만 닫음)");
}

console.log("[2] 예전에 고른 모델을 지금 고른 모델로 삼지 않음(코덱드라이버 실보고)");
{
  const filler = (ws) => JSON.stringify({ type: "user", cwd: ws, isSidechain: false, timestamp: iso(NOW - DAY), toolUseResult: "x", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x".repeat(4000) }] } });
  // 실제 순서 그대로: 50일 전 시작한 대화 · 열흘 전 화면에서 페이블을 고른 기록 · 하루 전 대화에서 오푸스를 고름 → 그 뒤 17MB 가 쌓임 → 오푸스로 답함
  const longTalk = (ws, sid) => conversation(ws, sid, [human(ws, NOW - 50 * DAY), picked(ws, NOW - DAY - MIN, OPUS), ...Array.from({ length: 4400 }, () => filler(ws)), human(ws, NOW - 20 * MIN), answer(ws, NOW - 19 * MIN, "max")]);
  const pickRecord = (key, model, ts) => write(path.join(BR, "cc-intent.json"), { byWorkspace: { [key]: { model, ts } }, effortByWorkspace: {} });
  const modelEv = (ws, win) => driftEvents(ws, win.normWs).filter((e) => e.sig.startsWith("cc-model:"));
  const ws = mkProj("codec"), SID = "flow-model-1"; longTalk(ws, SID);
  const key = openWindow(ws).normWs(ws); pickRecord(key, "fable", NOW - 10 * DAY);
  const w = openWindow(ws); w.sync(ws);
  ok(fs.statSync(path.join(PROJECTS, SID + ".jsonl")).size > 16 * 1024 * 1024 && modelEv(ws, w).length === 0, "★오푸스를 고른 줄이 읽는 범위 밖이어도 열흘 전 페이블을 '지금 고른 모델'로 삼지 않음 — 거짓 경고 없음");
  const SID2 = "flow-model-2";
  conversation(ws, SID2, [human(ws, Date.now()), answer(ws, Date.now() + 1, "max")]); // 같은 프로젝트에서 새 대화를 시작
  const w2 = openWindow(ws); w2.sync(ws);
  ok(modelEv(ws, w2).length === 0, "★그 뒤 새 대화를 시작해도 옛 페이블 기록이 되살아나지 않음(대화가 시작되기 전의 선택은 그 대화의 의도가 아님)");
  // 진짜 어긋남은 그대로 알림 — 이 대화에서 화면으로 페이블을 골랐는데 다음 답이 오푸스
  pickRecord(key, "fable", Date.now() + 2); append(SID2, human(ws, Date.now() + 3)); append(SID2, answer(ws, Date.now() + 4, "max"));
  w2.sync(ws);
  ok(modelEv(ws, w2).length === 1 && modelEv(ws, w2)[0].sig.startsWith("cc-model:fable!opus@"), "방금 고른 페이블이 아직 안 먹은 진짜 어긋남은 종전대로 알림");
  // 확인 검증 1회차의 순서: 긴 대화의 첫 판독이 한 번 실패한 뒤 새 대화를 시작함
  const ws3 = mkProj("codec-read-fail"), SID3 = "flow-model-3"; longTalk(ws3, SID3);
  const w3 = openWindow(ws3), key3 = w3.normWs(ws3); pickRecord(key3, "fable", NOW - 10 * DAY);
  const realOpen = fs.openSync; let failed = 0;
  fs.openSync = function (p, ...r) { if (!failed && String(p).endsWith(SID3 + ".jsonl")) { failed++; throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); } return realOpen.call(fs, p, ...r); };
  try { w3.sync(ws3); } finally { fs.openSync = realOpen; }
  const SID4 = "flow-model-4"; conversation(ws3, SID4, [human(ws3, Date.now()), answer(ws3, Date.now() + 1, "max")]);
  w3.sync(ws3);
  ok(failed === 1 && modelEv(ws3, w3).length === 0 && JSON.parse(fs.readFileSync(path.join(BR, "cc-intent.json"), "utf8")).byWorkspace[key3].model === "fable", "★읽기가 한 번 실패한 뒤 새 대화를 시작해도 옛 기록으로 경고하지 않고, 선택 기록도 지우거나 덮지 않음");
}

console.log("[3] 저장된 강도가 어디에도 없는 프로젝트(새 모델을 처음부터 max 로 씀)");
{
  const ws = mkProj("fresh"), SID = "flow-max-none", NEW = "claude-opus-5-9"; // 공용 · 프로젝트 설정 어디에도 이 모델의 강도 칸이 없음
  conversation(ws, SID, [human(ws, NOW - 30 * MIN), answer(ws, NOW - 29 * MIN, "max", NEW)]);
  const w = openWindow(ws); popups.length = 0; w.sync(ws);
  const ev = driftEvents(ws, w.normWs), maxEv = ev.find((e) => e.sig === "cc-effort-max:" + NEW + ":max!-"); // 고정된 모델을 지난 답에 맞춰 고쳤다는 안내(cc-open-fixed)는 따로 함께 뜬다
  ok(maxEv && !maxEv.ack && /max 가 아닌 강도로 열렸을 수 있어요/.test(maxEv.detailKo) && popups.some((p) => /max 가 아닌 강도로 열렸을 수 있어요/.test(p)), "★저장된 강도가 없어도 창을 열면 max 안내가 목록과 알림으로 뜸 " + JSON.stringify(ev.map((e) => e.sig)));
}

// ── 이 창에서 바꾼 순간(D-2026-12-21-cc-change-notice) ── 시각을 시험이 밀며(확장은 Date.now 로 시각을 본다) 창 기록 줄 · 공용 설정 파일 저장 · 0.75초 확인을 실제 순서로 돌린다
const realNow = Date.now.bind(Date); let shift = 0; Date.now = () => realNow() + shift;
const SHARED = path.join(CLAUDE, "settings.json");
const setShared = (opus, at, model) => { write(SHARED, { model: model || "opus", modelSettings: { [OPUS]: { effortLevel: opus } } }); const d = new Date(at === undefined ? Date.now() : at); fs.utimesSync(SHARED, d, d); };
const pad = (n, w = 2) => String(n).padStart(w, "0");
const logTime = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
const newWindowLog = (name) => { const f = path.join(T_HOME, name + ".log"); fs.writeFileSync(f, ""); return { f, req: (t, body) => fs.appendFileSync(f, `${logTime(t)} [info] Received message from webview: {"type":"request","channelId":"c1","requestId":"r1","request":${body}}\n`) }; };
const APPLY = '{"type":"apply_settings","settings":"<object>"}', STEP = '{"type":"apply_settings","settings":"<object>","isEffortStep":true}', CLOSE = '{"type":"get_applied_settings"}', MODEL = '{"type":"set_model","model":"<object>"}', FOCUS = '{"type":"webview_focused"}';
const pinOf = (ws) => JSON.parse(fs.readFileSync(path.join(ws, ".claude", "settings.local.json"), "utf8")).modelSettings[OPUS].effortLevel;
const sigs = (ws, w) => driftEvents(ws, w.normWs).map((e) => e.sig.split("@")[0].replace(OPUS, "opus"));

console.log("[4] 저장된 high 로 다시 열린 창에서 max 로 올림(2026-12-21 09:20 코덱드라이버 실측 순서)");
{
  const ws = mkProj("codec-0920"), SID = "flow-0920", log = newWindowLog("w0920");
  write(path.join(ws, ".claude", "settings.local.json"), { model: OPUS, modelSettings: { [OPUS]: { effortLevel: "high" } } });
  setShared("high", NOW - DAY);
  conversation(ws, SID, [human(ws, Date.now() - 6 * 60 * MIN), answer(ws, Date.now() - 6 * 60 * MIN + 1, "max")]); // 지난밤 마지막 답 = max
  const w = openWindow(ws); w.watchLog(log.f); log.req(Date.now(), FOCUS); popups.length = 0; w.sync(ws);
  shift += 1000; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 5, "high")); shift += 1000; w.sync(ws); // 안내를 지나쳐 보낸 첫 말이 저장된 high 로 나감
  const first = sigs(ws, w);
  ok(popups.length === 1 && /이 창은 이 프로젝트에 고정된 값인 'high'로 열렸을 수 있어요/.test(popups[0]) && first.join() === "cc-effort-change:opus:max>high", "★창을 열 때 한 번 알리고, 첫 답이 high 로 나가면 '직전 답은 max였는데 이번 답은 high' 노란 경고(종전에는 지난밤 잘못 적힌 'high 고름' 기록이 이 경고를 막았다) " + JSON.stringify(first));
  // 09:20:41.410 첫 바꿈(공용 파일에 xhigh) → 42.789 이어 바꿈 = max(공용 파일이 시작 전 high 로) → 42.885 고르기 닫음
  shift += 28000; const t0 = Date.now(); log.req(t0, APPLY); setShared("xhigh", t0 + 60); shift += 750;
  const early = w.tick();
  shift += 700; log.req(t0 + 1379, STEP); setShared("high", t0 + 1436); log.req(t0 + 1475, CLOSE);
  const before = w.tick(); shift += 900; const did = w.tick(); w.sync(ws);
  const ev = driftEvents(ws, w.normWs).filter((e) => e.sig.startsWith("cc-setting-change:")), picks = JSON.parse(fs.readFileSync(path.join(BR, "cc-intent.json"), "utf8"));
  ok(early === false && before === false && did === true && ev.length === 1 && popups.length === 2 && /이 창에서 Claude 설정을 바꾸셨어요/.test(popups[1]) && /'opus-5-5 · high' 이고, max 는 저장되지 않아/.test(popups[1]), "★max 로 올린 순간 창 알림과 노란 경고 — 값을 단정하지 않고 확인할 곳과 저장된 값을 말함(고르는 도중에는 판단하지 않음)");
  ok(pinOf(ws) === "high" && !(picks.effortByWorkspace || {})[w.normWs(ws)] && (picks.changesByWorkspace[w.normWs(ws)] || []).map((c) => c.kind).join() === "setting", "★'high 를 골랐다'고 적거나 고정하지 않음(종전에는 high 로 기록했다)");
  shift += 5000; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 5, "max")); shift += 1000; w.sync(ws);
  const after = sigs(ws, w);
  shift += 5000; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 5, "max")); shift += 1000; w.sync(ws);
  ok(after.length === 0 && sigs(ws, w).length === 0 && popups.length === 2, "★다음 답이 max 로 나가면 바꾼 순간의 경고는 사라지고, max 안내를 따로 다시 띄우지 않음(그 뒤 차례에도) " + JSON.stringify([after, sigs(ws, w)]));
}

console.log("[5] 이 창에서 강도를 바꿈 — 값을 아는 바꿈과, 고르다 멈춘 뒤 max");
{
  const ws = mkProj("pick-known"), SID = "flow-pick", log = newWindowLog("wpick");
  setShared("xhigh", Date.now() - 5000);
  const w = openWindow(ws); w.watchLog(log.f); log.req(Date.now(), FOCUS); popups.length = 0; w.tick();
  shift += 1000; conversation(ws, SID, [human(ws, Date.now()), answer(ws, Date.now() + 5, "xhigh")]); shift += 1000; w.sync(ws);
  const t1 = Date.now(); log.req(t1, APPLY); setShared("high", t1 + 60); log.req(t1 + 900, CLOSE); shift += 1800; const did = w.tick(); w.sync(ws);
  const ev = driftEvents(ws, w.normWs);
  ok(did && ev.length === 1 && ev[0].sig === `cc-effort-pick:${OPUS}:xhigh>high@${t1}` && ev[0].detailKo === popups[0] && popups.length === 1 && /이 창에서 강도를 'xhigh' → 'high' 로 바꾸셨어요\. 다음 답부터 'high' 가 적용되고, 이 프로젝트에도 저장했어요/.test(popups[0]) && pinOf(ws) === "high", "★바꾼 순간 창 알림과 노란 경고 하나 — 무엇에서 무엇으로 · 이 프로젝트에 저장도 됨(다시 열면 바뀐다는 경고는 겹쳐 뜨지 않음)");
  ackAll(); shift += 2000; w.sync(ws);
  const kept = driftEvents(ws, w.normWs);
  shift += 5000; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 5, "high")); shift += 1000; w.sync(ws);
  ok(kept.length === 1 && kept[0].ack && sigs(ws, w).length === 0 && popups.length === 1, "★확인하면 다시 뜨지 않고, 다음 답이 그 값으로 나가면 사라짐(과다 경고 없음)");
  // 고르기를 열어 둔 채 low 에서 10초 넘게 멈췄다가(그사이 low 로 고정) 이어서 max 로 감
  const t2 = Date.now(); log.req(t2, APPLY); setShared("low", t2 + 60); shift += 750; const wait = w.tick(); shift += 10000; const paused = w.tick(); w.sync(ws); const pausedPin = pinOf(ws);
  const t3 = Date.now(); log.req(t3, STEP); setShared("high", t3 + 60); log.req(t3 + 700, CLOSE); shift += 1700; const back = w.tick(); w.sync(ws);
  ok(wait === false && paused && pausedPin === "low" && back && pinOf(ws) === "high" && sigs(ws, w).join() === "cc-setting-change:" + t3, "★고르다 멈춘 사이 고정했던 도중 값(low)은 max 로 이어 가면 고르기 전 값(high)으로 되돌리고, 값을 모르는 바꿈으로 알림 " + JSON.stringify([pausedPin, pinOf(ws), sigs(ws, w)]));
  // [D-2026-12-21-cc-mid-answer] 하던 답의 도중에 max 로 올림(2026-12-21 09:20 코덱드라이버 실측 — 하던 답은 앞 값 high 로 끝까지 갔다) → 바꾼 순간의 알림과 노란 경고가 그 사실을 함께 말하고, 그 답이 끝나면 노란 경고에서는 그 줄만 빠진다
  const step = (ts, stop) => { const o = JSON.parse(answer(ws, ts, "high")); o.message.stop_reason = stop; return JSON.stringify(o); }, MID = /지금 하고 있는 답은 바꾸기 전 값으로 끝날 수 있어요\. 바꾼 값은 보통 다음에 보내시는 말부터 적용돼요\.$/;
  shift += 5000; append(SID, human(ws, Date.now())); append(SID, step(Date.now() + 5, "tool_use")); shift += 1000; w.sync(ws); popups.length = 0;
  const t4 = Date.now(); log.req(t4, APPLY); log.req(t4 + 700, CLOSE); shift += 1700; w.tick(); w.sync(ws); const busy = driftEvents(ws, w.normWs).filter((e) => e.sig === "cc-setting-change:" + t4);
  append(SID, step(Date.now(), "end_turn")); shift += 2000; w.sync(ws); const done = driftEvents(ws, w.normWs).filter((e) => e.sig === "cc-setting-change:" + t4);
  ok(popups.length === 1 && MID.test(popups[0]) && busy.length === 1 && MID.test(busy[0].detailKo) && done.length === 1 && !MID.test(done[0].detailKo) && done[0].id === busy[0].id, "★하던 답의 도중에 바꾸면 알림과 노란 경고가 '하던 답은 앞 값으로 끝날 수 있다'를 함께 말하고, 답이 끝나면 그 줄만 빠짐 " + JSON.stringify([popups.length, busy.length, done.length]));
}

console.log("[6] 이 창에서 모델을 바꿈");
{
  const ws = mkProj("pick-model"), SID = "flow-pick-model", FABLE = "claude-fable-5-2";
  setShared("xhigh");
  const w = openWindow(ws); popups.length = 0;
  shift += 1000; conversation(ws, SID, [human(ws, Date.now()), answer(ws, Date.now() + 5, "xhigh")]); shift += 1000; w.sync(ws);
  append(SID, picked(ws, Date.now(), FABLE)); shift += 1000; w.sync(ws);
  const ev = driftEvents(ws, w.normWs);
  ok(ev.length === 1 && ev[0].sig.startsWith(`cc-model-pick:${OPUS}>${FABLE}@`) && popups.length === 1 && /이 창에서 모델을 'opus-5-5' → 'fable-5-2' 로 바꾸셨어요\. 다음 답부터 'fable-5-2' 가 적용돼요/.test(popups[0]), "★바꾼 순간 '바꾸셨어요 · 다음 답부터 적용' 하나(종전의 '고른 모델이 아직 안 먹었을 수 있어요 — 다시 선택'은 말하지 않음)");
  shift += 5000; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 5, "xhigh", FABLE)); shift += 1000; w.sync(ws);
  ok(sigs(ws, w).length === 0 && JSON.parse(fs.readFileSync(path.join(ws, ".claude", "settings.local.json"), "utf8")).model === FABLE && popups.length === 1, "다음 답이 그 모델로 나가면 사라지고 저장된 모델도 따라감(바꾸신 것이므로 따로 알리지 않음)");
  // 창 기록의 모델 고름 줄 — ① 공용 값이 바뀌면 그 값(이 프로젝트에도 저장) ② 이미 저장된 모델이라 공용 값이 그대로면 '설정을 바꾸셨어요' · 대화 기록의 줄이 늦게 붙어도 같은 고름을 두 번 알리지 않음
  const late = (name, model) => {
    const p = mkProj(name), id = "flow-" + name, log = newWindowLog(name);
    setShared("xhigh"); const v = openWindow(p); v.watchLog(log.f); log.req(Date.now(), FOCUS); popups.length = 0; v.tick();
    shift += 1000; conversation(p, id, [human(p, Date.now()), answer(p, Date.now() + 5, "xhigh")]); shift += 1000; v.sync(p);
    const at = Date.now(); log.req(at, MODEL); if (model) setShared("xhigh", at + 60, model); shift += 1600; v.tick(); v.sync(p);
    const first = popups.slice(); append(id, picked(p, at, FABLE)); shift += 1000; v.sync(p);
    return { first, all: popups.slice(), sigs: sigs(p, v), pin: JSON.parse(fs.readFileSync(path.join(p, ".claude", "settings.local.json"), "utf8")).model };
  };
  const a = late("model-known", "fable"), b = late("model-same", "");
  ok(a.first.length === 1 && /'opus-5-5' → 'fable' 로 바꾸셨어요/.test(a.first[0]) && a.all.length === 1 && a.pin === "fable" && b.first.length === 1 && /Claude 설정을 바꾸셨어요/.test(b.first[0]) && b.all.length === 1 && b.sigs.join().startsWith("cc-setting-change:") && b.pin === OPUS, "★값을 알면 '모델을 바꾸셨어요'와 이 프로젝트 저장, 모르면 '설정을 바꾸셨어요' — 어느 쪽이든 창 알림은 한 번 " + JSON.stringify([a.sigs, b.sigs]));
}

console.log("[6-1] 두 창 · 새 대화에서의 바꿈(구현 검증 1회차에서 재현된 순서)");
{
  const FABLE = "claude-fable-5-2";
  // ① A 창에서 모델을 고르고 바로 B 창으로 가 다른 모델을 고름 — A 의 판단이 끝나기 전에 공용 값이 B 의 것이 됨
  const p = mkProj("two-windows"), log = newWindowLog("wa"), id = "flow-two";
  setShared("xhigh"); const a = openWindow(p); a.watchLog(log.f); log.req(Date.now(), FOCUS); popups.length = 0; a.tick();
  shift += 1000; conversation(p, id, [human(p, Date.now()), answer(p, Date.now() + 5, "xhigh")]); shift += 1000; a.sync(p);
  const at = Date.now(); log.req(at, MODEL); setShared("xhigh", at + 60, "fable"); append(id, picked(p, at + 50, FABLE)); shift += 500; focus.focused = false; a.leave(Date.now());
  setShared("xhigh", at + 1300, "sonnet"); shift += 1400; a.tick(); a.sync(p); focus.focused = true;
  const pinA = JSON.parse(fs.readFileSync(path.join(p, ".claude", "settings.local.json"), "utf8")).model;
  ok(pinA === OPUS && popups.length === 1 && /'opus-5-5' → 'fable-5-2' 로 바꾸셨어요/.test(popups[0]), "★다른 창에서 고른 모델(sonnet)이 이 프로젝트에 저장되지 않음 — 이 창의 고름(fable)만 알리고, 저장은 다음 답이 맞춤 " + JSON.stringify([pinA, popups.length]));
  // ③ · ④ 답이 아직 없는 새 대화에서 모델을 고르고, 답을 보내기 전에 되돌림 · max 로 올려 확인한 뒤 첫 답이 max 로 나감
  const q = mkProj("first-talk"), lq = newWindowLog("wq"), idq = "flow-first";
  setShared("xhigh"); const v = openWindow(q); v.watchLog(lq.f); lq.req(Date.now(), FOCUS); popups.length = 0; v.tick(); v.sync(q);
  const pickModel = (m) => { const t = Date.now(); lq.req(t, MODEL); setShared("xhigh", t + 60, m); shift += 1700; v.tick(); v.sync(q); };
  shift += 1000; pickModel("fable"); pickModel("opus");
  const two = popups.slice();
  const tm = Date.now(); lq.req(tm, APPLY); lq.req(tm + 700, CLOSE); shift += 1700; v.tick(); v.sync(q); ackAll();
  shift += 1000; conversation(q, idq, [human(q, Date.now()), answer(q, Date.now() + 5, "max")]); shift += 1000; v.sync(q);
  ok(two.length === 2 && /'fable' 로 바꾸셨어요/.test(two[0]) && /'fable' → 'opus' 로 바꾸셨어요/.test(two[1]) && popups.length === 3 && sigs(q, v).length === 0, "★첫 답 전의 모델 고름과 되돌린 고름을 모두 알리고, 확인한 max 안내는 첫 max 답 뒤에 새 경고로 다시 뜨지 않음 " + JSON.stringify([two.length, sigs(q, v)]));
  // 새 대화를 시작해도(그 대화에는 아직 답이 없음) 지난 대화에서 이미 끝난 바꿈이 다시 떠오르지 않음
  shift += 5000; conversation(q, "flow-first-2", [human(q, Date.now())]); v.sync(q);
  ok(sigs(q, v).length === 0 && popups.length === 3, "★새 대화를 시작하자마자(첫 답 전) 지난 바꿈이 다시 떠오르지 않음");
}

console.log("[6-2] 프로젝트별 고정을 꺼 둔 창(구현 검증 1회차에서 재현된 순서)");
{
  pinOn = false;
  const p = mkProj("pin-off"), id = "flow-off", log = newWindowLog("woff"), FABLE = "claude-fable-5-2";
  setShared("xhigh"); const w = openWindow(p); w.watchLog(log.f); log.req(Date.now(), FOCUS); popups.length = 0; w.tick();
  shift += 1000; conversation(p, id, [human(p, Date.now()), answer(p, Date.now() + 5, "xhigh")]); shift += 1000; w.sync(p);
  // ⑤ 답하는 도중 high 를 고름 → 그 답은 xhigh 로 끝나고, 다음에 보낸 말도 xhigh 로 나감(안 먹음)
  append(id, human(p, Date.now())); shift += 1000; const t0 = Date.now(); log.req(t0, APPLY); setShared("high", t0 + 60); log.req(t0 + 600, CLOSE); shift += 1600; w.tick(); w.sync(p);
  const said = popups[0] || ""; append(id, answer(p, Date.now(), "xhigh")); shift += 1000; w.sync(p); const during = sigs(p, w);
  append(id, human(p, Date.now())); append(id, answer(p, Date.now() + 5, "xhigh")); shift += 1000; w.sync(p); const next = driftEvents(p, w.normWs);
  ok(/'xhigh' → 'high' 로 바꾸셨어요\. 다음 답부터 'high' 가 적용돼요 —/.test(said) && during.some((x) => x.startsWith("cc-effort-pick:")) && next.some((e) => /고르신 'high' 와 달리 방금 답은 'xhigh' 로 나갔어요/.test(e.detailKo)), "★답하는 도중에 고른 강도가 다음 답에도 안 먹었으면 알림 · 저장하지 않았으므로 '저장했어요'라고 말하지 않음 " + JSON.stringify([during, next.map((e) => e.sig.split("@")[0])]));
  // ⑥ 이 프로젝트에 정해 둔 모델이 없고, 다른 창이 공용 모델을 바꾼 뒤 이 창을 다시 열어 보낸 말이 그 모델로 나감
  const m = mkProj("pin-off-model"), idm = "flow-off-model"; write(path.join(m, ".claude", "settings.local.json"), {});
  setShared("xhigh", Date.now() - 60000); shift += 1000; conversation(m, idm, [human(m, Date.now()), answer(m, Date.now() + 5, "xhigh")]);
  shift += 5000; setShared("xhigh", undefined, "fable"); shift += 1000;
  const w2 = openWindow(m); w2.sync(m); const open = sigs(m, w2);
  shift += 1000; append(idm, human(m, Date.now())); append(idm, answer(m, Date.now() + 5, "xhigh", FABLE)); shift += 1000; w2.sync(m);
  ok(open.length === 0 && driftEvents(m, w2.normWs).some((e) => /직전 답은 모델 'opus-5-5'였는데 이번 답은 'fable-5-2'예요/.test(e.detailKo)), "★바꾸지 않았는데 다른 모델로 답이 나가면 저장값을 고치지 않는 창에서도 알림 " + JSON.stringify(sigs(m, w2)));
  pinOn = true;
}

console.log("[6-3] 답이 아직 없는 대화 · 금방 되돌린 모델 · 답을 기다리는 동안의 바꿈(구현 검증 2회차에서 재현된 순서)");
{
  const FABLE = "claude-fable-5-2";
  const fresh = (name) => { const p = mkProj(name), log = newWindowLog(name); setShared("xhigh"); const w = openWindow(p); w.watchLog(log.f); log.req(Date.now(), FOCUS); popups.length = 0; w.tick(); w.sync(p); shift += 1000; return { p, log, w, id: "flow-" + name }; };
  const local = (p) => JSON.parse(fs.readFileSync(path.join(p, ".claude", "settings.local.json"), "utf8"));
  // ① A 창에서 고르고 바로 B 창으로 가서 다른 것을 고름 — 대화 기록에 고른 줄이 아직 없는 새 대화. seen = A 가 자기 저장을 그 사이에 봤는가 · back = 판단하기 전에 A 로 돌아옴
  const two = (name, { seen, back, effort }) => {
    const { p, log, w } = fresh(name), at = Date.now();
    log.req(at, effort ? APPLY : MODEL); if (effort) { setShared("high", at + 60); log.req(at + 300, CLOSE); } else setShared("xhigh", at + 60, "fable");
    if (seen) w.saw();
    shift += 400; focus.focused = false; w.leave(Date.now());
    const other = at + (back ? 1200 : 830); if (effort) setShared("low", other); else setShared("xhigh", other, "sonnet");
    shift += back ? 900 : 1300; if (back) { focus.focused = true; w.back(); }
    shift += back ? 700 : 0; w.tick(); w.sync(p); focus.focused = true;
    return { pin: effort ? pinOf(p) : local(p).model, said: popups.join(" / ") };
  };
  const m1 = two("two-new-seen", { seen: true }), m2 = two("two-new-missed", {}), m3 = two("two-new-back", { seen: true, back: true }), e1 = two("two-effort-seen", { seen: true, effort: true }), e2 = two("two-effort-missed", { effort: true });
  { // 옮겨 간 창에 강도 조절기가 열려 있어 한 번 누르는 것으로 창 옮기기와 고르기가 함께 됨 — 이 창에서는 max 를 골라 공용 값이 그대로(확인 검증 3회차에서 재현된 순서)
    const { p, log, w, id } = fresh("two-one-press"), at = Date.now(); log.req(at, APPLY); log.req(at + 300, CLOSE); shift += 400; focus.focused = false; w.leave(Date.now());
    setShared("high", at + 550); shift += 1200; w.tick(); w.sync(p); focus.focused = true; w.back(); ackAll();
    setShared("xhigh"); conversation(p, id, [human(p, Date.now()), answer(p, Date.now() + 5, "max")]); shift += 1000; w.sync(p);
    ok(pinOf(p) === "xhigh" && popups.length === 1 && /설정을 바꾸셨어요/.test(popups[0]) && sigs(p, w).length === 0, "★창을 옮기자마자 다른 창에서 고른 강도(high)도 이 프로젝트에 저장되지 않음 — 이 창의 max 만 알리고, max 답 뒤에 다시 뜨지 않음 " + JSON.stringify([pinOf(p), popups.length, sigs(p, w)]));
  }
  ok(m1.pin === "fable" && m3.pin === "fable" && /→ 'fable' 로 바꾸셨어요/.test(m1.said) && /→ 'fable' 로 바꾸셨어요/.test(m3.said) && m2.pin === OPUS && /설정을 바꾸셨어요/.test(m2.said) && e1.pin === "high" && /'xhigh' → 'high' 로 바꾸셨어요/.test(e1.said) && e2.pin === "xhigh" && /설정을 바꾸셨어요/.test(e2.said) && ![m1, m2, m3, e1, e2].some((x) => /sonnet|low/.test(x.pin + x.said)),
    "★첫 답 전이라도 다른 창에서 고른 값은 이 프로젝트에 저장되지 않음 — 이 창의 저장을 봤으면 그 값 · 못 봤으면 값을 모르는 바꿈으로(이 창으로 돌아온 뒤에도 · 강도도) " + JSON.stringify([m1.pin, m2.pin, m3.pin, e1.pin, e2.pin]));
  // ② 금방 되돌림: 1.2초 만에(한 번에 판단) · 알림을 본 뒤 1.9초 만에(대화 기록의 새 줄은 늦게 붙음) · 고른 모델을 그대로 다시 고름
  const pick = (r, model, talk) => { const t = Date.now(); r.log.req(t, MODEL); setShared("xhigh", t + 60, model); r.w.saw(); if (talk) append(r.id, picked(r.p, t + 80, talk)); return t; };
  const talkStart = (name) => { const r = fresh(name); conversation(r.p, r.id, [human(r.p, Date.now()), answer(r.p, Date.now() + 5, "xhigh")]); shift += 1000; r.w.sync(r.p); popups.length = 0; return r; };
  const q = talkStart("back-quick"); pick(q, "fable"); shift += 1200; pick(q, "opus"); shift += 1600; q.w.tick(); q.w.sync(q.p);
  const quick = popups.slice(), quickPin = local(q.p).model;
  const s = talkStart("back-slow"); pick(s, "fable", FABLE); shift += 1600; s.w.tick(); s.w.sync(s.p); shift += 300; const t2 = pick(s, "opus"); shift += 1600; s.w.tick(); s.w.sync(s.p);
  append(s.id, picked(s.p, t2 + 80, OPUS)); shift += 6000; s.w.sync(s.p);
  ok(quick.length === 1 && /'fable' → 'opus' 로 바꾸셨어요/.test(quick[0]) && quickPin === "opus" && popups.length === 2 && /→ 'fable-5-2' 로 바꾸셨어요/.test(popups[0]) && /'fable-5-2' → 'opus' 로 바꾸셨어요/.test(popups[1]) && local(s.p).model === "opus",
    "★고르고 곧바로 되돌려도 마지막에 고른 모델을 알리고 그 모델을 이 프로젝트에 저장 — 앞서 고른 모델의 줄을 새로 고른 것으로 읽지 않음 " + JSON.stringify([quick.length, quickPin, popups.length, local(s.p).model]));
  const d = talkStart("pick-twice"); pick(d, "fable"); shift += 1600; d.w.tick(); d.w.sync(d.p); const one = sigs(d.p, d.w); shift += 5000; pick(d, "fable"); shift += 1600; d.w.tick(); d.w.sync(d.p);
  ok(one.join().startsWith("cc-model-pick:opus>") && sigs(d.p, d.w).join() === one.join() && popups.length === 1, "★답을 기다리는 모델을 그대로 다시 골라도 '모델을 바꾸셨어요'가 사라지지 않음(새로 알리지도 않음)");
  // 답을 기다리다 바꿨다가 원래 값으로 되돌림 — 판단을 기다리는 사이 먼저 보낸 말의 답이 도착함. sent = 그 말을 바꾼 뒤에 보냈으면(3 · 4회차) 그때의 값(없으면 바꾸기 전에 보냄 = 원래 값) · end = 되돌린 뒤 보낸 말의 답까지 나온 뒤 남은 경고
  const returned = (name, there, home, sent) => {
    const r = talkStart(name), send = () => { append(r.id, human(r.p, Date.now())); r.w.sync(r.p); shift += 500; };
    if (!sent) send();
    there(r, Date.now()); shift += 1800; r.w.tick(); r.w.sync(r.p); shift += 500;
    if (sent) { send(); shift += 6000; }
    home(r, Date.now()); shift += sent ? 1050 : 700; append(r.id, answer(r.p, Date.now(), (sent && sent.effort) || "xhigh", sent && sent.model)); r.w.sync(r.p); shift += 1100; r.w.tick(); r.w.sync(r.p); const kept = sigs(r.p, r.w).join();
    shift += 1000; append(r.id, human(r.p, Date.now())); append(r.id, answer(r.p, Date.now() + 5, "xhigh")); shift += 1000; r.w.sync(r.p);
    return { popped: popups.length, last: popups[popups.length - 1], kept, end: sigs(r.p, r.w).length };
  };
  const eff2 = (level) => (r, t) => { r.log.req(t, APPLY); setShared(level, t + 60); r.w.saw(); r.log.req(t + 600, CLOSE); }, mod2 = (m) => (r, t) => { r.log.req(t, MODEL); setShared("xhigh", t + 60, m); r.w.saw(); };
  const bm = returned("return-model", mod2("fable"), mod2("opus")), be = returned("return-effort", eff2("high"), eff2("xhigh"));
  ok(bm.popped === 2 && /'fable' → 'opus' 로 바꾸셨어요/.test(bm.last) && bm.kept.startsWith("cc-model-pick:") && bm.end === 0 && be.popped === 2 && /'high' → 'xhigh' 로 바꾸셨어요/.test(be.last) && be.kept.startsWith("cc-effort-pick:") && be.end === 0,
    "★답을 기다리다 원래 모델 · 강도로 되돌리면, 먼저 보낸 말의 답이 같은 값으로 먼저 와도 되돌린 것을 알림 — 되돌린 뒤에 보낸 말의 답이 나오면 사라짐 " + JSON.stringify([bm.popped, bm.kept, be.popped, be.kept]));
  const wm = returned("sent-model", mod2("fable"), mod2("opus"), { model: FABLE }), we = returned("sent-effort", eff2("high"), eff2("xhigh"), { effort: "high" });
  ok(wm.popped === 2 && /'fable-5-2' → 'opus' 로 바꾸셨어요/.test(wm.last) && wm.kept.startsWith("cc-model-pick:") && wm.end === 0 && we.popped === 2 && /'high' → 'xhigh' 로 바꾸셨어요/.test(we.last) && we.kept.startsWith("cc-effort-pick:") && we.end === 0,
    "★바꾼 값으로 보낸 말의 답을 기다리다 되돌리고, 판단하기 전에 그 답이 도착해도 되돌린 것을 알림 — '무엇에서'는 그 말을 보낸 값 " + JSON.stringify([wm.popped, wm.last.slice(0, 50), we.popped, we.last.slice(0, 50)]));
  // 되돌리자마자 보낸 말의 답이 판단보다 먼저 옴 — 두 번 다 알리고, 이미 나온 답이라 노란 경고는 남지 않음
  const g = talkStart("return-fast"); mod2("fable")(g, Date.now()); shift += 1800; g.w.tick(); g.w.sync(g.p); shift += 500; mod2("opus")(g, Date.now()); shift += 200; append(g.id, human(g.p, Date.now())); shift += 800; append(g.id, answer(g.p, Date.now(), "xhigh")); g.w.sync(g.p); shift += 700; g.w.tick(); g.w.sync(g.p);
  ok(popups.length === 2 && /'fable' → 'opus' 로 바꾸셨어요/.test(popups[1]) && sigs(g.p, g.w).length === 0, "★되돌리자마자 보낸 말의 답이 먼저 와도 되돌린 것을 알림 " + JSON.stringify([popups.length, sigs(g.p, g.w)]));
  // 긴 답의 도중에 바꿨고 판단하기 전에 답이 이미 그 모델로 나감 — 창 알림은 빠지지 않고, 할 일을 마친 노란 경고는 남지 않음
  const f = talkStart("mid-fast"); append(f.id, human(f.p, Date.now())); append(f.id, answer(f.p, Date.now() + 5, "xhigh")); shift += 1000; f.w.sync(f.p); mod2("fable")(f, Date.now()); shift += 900; append(f.id, answer(f.p, Date.now(), "xhigh", FABLE)); f.w.sync(f.p); const early = sigs(f.p, f.w).length; shift += 900; f.w.tick(); f.w.sync(f.p);
  ok(early === 0 && popups.length === 1 && /→ 'fable' 로 바꾸셨어요/.test(popups[0]) && sigs(f.p, f.w).length === 0, "★판단하기 전에 답이 이미 고른 모델로 나가도 바꾼 순간의 창 알림은 한 번 뜨고, 그사이 '바꾸신 게 아니면 …'이 잠깐 뜨지도 않음 " + JSON.stringify([early, popups.length, sigs(f.p, f.w)]));
  // 다시 연 창의 첫 모델 바꿈(고정을 꺼 둠): 지난 창은 fable 로 답했고 그 뒤 다른 프로젝트가 공용 모델을 opus 로 바꿔 이 창이 opus 로 열림 — 보낸 말의 답을 기다리다 고름(확인 검증 5회차에서 재현된 순서)
  pinOn = false;
  const reopened = (name, model, last) => {
    const p = mkProj(name), log = newWindowLog(name), id = "flow-" + name; write(path.join(p, ".claude", "settings.local.json"), {}); setShared("xhigh", undefined, "opus"); conversation(p, id, [human(p, Date.now()), answer(p, Date.now() + 5, "xhigh", FABLE)]); shift += 60000;
    const w = openWindow(p); w.watchLog(log.f); log.req(Date.now(), FOCUS); w.sync(p); popups.length = 0; shift += 1000; append(id, human(p, Date.now())); w.sync(p); shift += 3000;
    const t = Date.now(); log.req(t, MODEL); setShared("xhigh", t + 60, model); w.saw(); shift += 1600; w.tick(); w.sync(p); const kept = sigs(p, w).join();
    append(id, answer(p, Date.now(), "xhigh")); shift += 1000; w.sync(p); append(id, human(p, Date.now())); append(id, answer(p, Date.now() + 5, "xhigh", last)); shift += 1000; w.sync(p); return { said: popups.slice(), kept, end: sigs(p, w).join() };
  };
  const ro = reopened("reopen-back", "fable", FABLE), rs = reopened("reopen-same", "opus", OPUS); pinOn = true;
  ok(ro.said.length === 1 && /'opus' → 'fable' 로 바꾸셨어요/.test(ro.said[0]) && ro.kept.includes("cc-model-pick:") && ro.end === "" && rs.said.length === 1 && /이 창에서 모델을 'opus' 로 바꾸셨어요/.test(rs.said[0]) && rs.end === "",
    "★다시 연 창에서 처음 고른 모델이 지난 창의 답과 같아도 알림 — '무엇에서'는 이 창이 열린 모델 · 같은 모델이라고 확실하지 않으면 새 모델만 말함 " + JSON.stringify([ro.said.length, ro.kept, ro.end, rs.said.length, rs.end]));
  // max 를 고른 뒤 모델을 바꿈 — max 는 모델을 바꿔도 이어지므로 '강도는 저장된 …'이라 말하지 않음(2026-12-21 13시 사용자 확인에서 본 순서). 강도를 따로 고르지 않은 창이면 말함
  const carry = (name, max) => { const r = talkStart(name); if (max) { r.log.req(Date.now(), APPLY); r.log.req(Date.now() + 600, CLOSE); shift += 1600; r.w.tick(); r.w.sync(r.p); popups.length = 0; } const t = Date.now(); r.log.req(t, MODEL); setShared("xhigh", t + 60, "fable"); r.w.saw(); append(r.id, picked(r.p, t + 80, FABLE)); write(path.join(r.p, ".claude", "settings.local.json"), { model: OPUS, modelSettings: { [OPUS]: { effortLevel: "xhigh" }, [FABLE]: { effortLevel: "high" } } }); shift += 1600; r.w.tick(); r.w.sync(r.p); return popups.slice(); };
  const cm = carry("carry-max", true), cn = carry("carry-none", false);
  ok(cm.length === 1 && /→ 'fable-5-2' 로 바꾸셨어요/.test(cm[0]) && !/강도는/.test(cm[0]) && cn.length === 1 && /\(강도는 이 프로젝트에 저장된 'high'\)/.test(cn[0]), "★이 창에서 강도를 따로 고른 뒤 모델을 바꾸면 강도를 단정하지 않음(그 강도가 이어짐) · 고른 적이 없으면 저장된 강도를 말함 " + JSON.stringify([cm[0], cn[0]].map((x) => String(x).slice(-60))));
  // ③ 새 대화의 첫 답을 기다리는 동안 바꾸고 확인함 → 그 답은 앞 값으로 끝나고, 다음 답은 고른 대로 나감
  const during = (name, change, effort, model) => {
    const { p, log, w, id } = fresh(name); if (!pinOn) write(path.join(p, ".claude", "settings.local.json"), {}); // 고정을 꺼 둔 창 — 이 프로젝트에 따로 정한 값도 없음
    conversation(p, id, [human(p, Date.now())]); w.sync(p);
    shift += 1000; change(log, Date.now()); shift += 1800; w.tick(); w.sync(p); ackAll();
    const fresh2 = () => { w.sync(p); return driftEvents(p, w.normWs).filter((e) => !e.ack).map((e) => e.sig.split("@")[0]).join(); }; // 확인하지 않은(= 새로 뜬) 경고
    append(id, answer(p, Date.now(), "xhigh")); shift += 1000; const late = fresh2();
    append(id, human(p, Date.now())); append(id, answer(p, Date.now() + 5, effort, model)); shift += 1000; const next = fresh2();
    append(id, human(p, Date.now())); append(id, answer(p, Date.now() + 5, effort, model)); shift += 1000;
    return popups.length + ":" + late + next + fresh2();
  };
  const toMax = (log, t) => { log.req(t, APPLY); log.req(t + 700, CLOSE); }, toHigh = (log, t) => { log.req(t, APPLY); setShared("high", t + 60); log.req(t + 700, CLOSE); }, toFable = (log, t) => { log.req(t, MODEL); setShared("xhigh", t + 60, "fable"); };
  const all = () => [during("wait-max-" + pinOn, toMax, "max"), during("wait-high-" + pinOn, toHigh, "high"), during("wait-fable-" + pinOn, toFable, "xhigh", FABLE)];
  const on = all(); pinOn = false; const off = all(); pinOn = true;
  // [D-2026-12-21-cc-mid-answer] 첫 답을 기다리는 새 대화도 답하는 중이다 — 강도 · 설정을 바꾸면 하던 답이 앞 값으로 끝날 수 있다고 함께 말함(모델은 말하지 않음)
  const said = [["mid-max", toMax, "max"], ["mid-high", toHigh, "high"], ["mid-fable", toFable, "xhigh", FABLE]].map(([n, f, e, m]) => { during(n, f, e, m); return / 지금 하고 있는 답은 바꾸기 전 값으로 끝날 수 있어요\. 바꾼 값은 보통 다음에 보내시는 말부터 적용돼요\.$/.test(popups[0]); });
  ok(said.join() === "true,true,false", "★새 대화의 첫 답을 기다리는 동안 강도 · 설정을 바꿔도 그 한 줄이 붙음 " + said.join());
  ok([...on, ...off].every((x) => x === "1:"), "★첫 답을 기다리는 동안 바꾼 것(max · 강도 · 모델)도 바꾼 순간 한 번만 알리고, 고른 대로 다음 답이 나온 뒤 다시 경고하지 않음(프로젝트별 고정을 켜고 끈 창 모두) " + JSON.stringify([on, off]));
}

console.log("[7] max 가 아닌 강도도 '한 창에 한 번'(저장된 값을 하네스가 고칠 수 없는 경우 — 프로젝트별 고정 꺼짐)");
{
  pinOn = false;
  const ws = mkProj("once-any"), SID = "flow-once";
  write(path.join(ws, ".claude", "settings.local.json"), { model: OPUS, modelSettings: { [OPUS]: { effortLevel: "high" } } });
  conversation(ws, SID, [human(ws, Date.now() - 5 * MIN), answer(ws, Date.now() - 5 * MIN + 1, "xhigh")]);
  const w = openWindow(ws); popups.length = 0; w.sync(ws);
  const open = driftEvents(ws, w.normWs), popped = popups.length; ackAll();
  shift += 1000; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 5, "xhigh")); shift += 1000; w.sync(ws);
  const ev = driftEvents(ws, w.normWs);
  ok(open.length === 1 && popped === 1 && /이 창이 'high'로 열렸을 수 있으니/.test(open[0].detailKo) && ev.length === 1 && ev[0].id === open[0].id && ev[0].ack && /다시 열면 'high'로 바뀔 수 있어요/.test(ev[0].detailKo) && popups.length === 1, "★열 때 한 번 — 확인한 뒤 첫 답이 나와도 같은 경고의 글만 바뀌고 다시 뜨지 않음(종전에는 첫 답 뒤 다른 경고로 또 떴다)");
  pinOn = true;
}

console.log("[이력] 경고가 뜬 때 · 확인한 때 · 사라진 때가 프로젝트마다 한 줄로 남음(D-2026-12-23-drift-log)");
{
  const ws = mkProj("log-a"), other = mkProj("log-b"), SID = "flow-log", DIR = path.join(BR, "brain-drift-log"), logs = () => fs.readdirSync(DIR).sort().map((f) => fs.readFileSync(path.join(DIR, f), "utf8")).join("\n");
  conversation(ws, SID, [human(ws, Date.now() - 30 * MIN), answer(ws, Date.now() - 29 * MIN, "max")]);
  const w = openWindow(ws); w.sync(ws);
  const a = w.driftLog(ws).items; shift += 2 * MIN; w.ack(); const at = w.driftLog(ws).items[0].note; shift += 3 * 60 * MIN; w.sync(ws); // 누른 뒤 세 시간 동안 다시 계산하지 않음(창을 닫아 둠)
  const b = w.driftLog(ws).items, before = logs(); w.sync(ws); const still = logs() === before;
  ok(a.length === 1 && a[0].live && /뜸 → 아직 떠 있음$/.test(a[0].when) && a[0].note === "" && /max/.test(a[0].text) && b.length === 1 && b[0].live && /^확인함 (오늘|어제) /.test(b[0].note) && b[0].note.slice(-5) === at.slice(-5) && still, "★뜨면 한 줄 · '확인함'을 누르면 누른 그 때가 붙고(세 시간 뒤에 다시 계산해도 그대로) 아직 떠 있음 · 달라진 것이 없으면 파일을 다시 쓰지 않음 " + JSON.stringify(b));
  shift += 3 * MIN; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 1, "xhigh")); shift += 1000; w.sync(ws); // 저장된 값으로 다시 답함
  const c = w.driftLog(ws), c0 = c.items.find((x) => x.text === b[0].text);
  ok(!driftEvents(ws, w.normWs).some((e) => e.sig.startsWith("cc-effort-max:")) && c0 && !c0.live && / 사라짐$/.test(c0.when) && /^확인함 /.test(c0.note), "★경고 목록에서 지워진 뒤에도 뜬 때 · 사라진 때 · 확인한 때가 남음 " + JSON.stringify(c.items));
  const keep = logs(), rename = fs.renameSync; // 목록을 저장하지 못한 차례(다른 프로그램이 잡고 있음) — 화면의 경고가 그대로이므로 이력도 그대로여야 한다
  shift += MIN; append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 1, "max")); shift += 1000;
  fs.renameSync = (from, to) => { if (/integrity\.json$/.test(String(to))) throw Object.assign(new Error("busy"), { code: "EPERM" }); return rename(from, to); };
  try { w.sync(ws); } finally { fs.renameSync = rename; }
  const held = logs() === keep && !driftEvents(ws, w.normWs).some((e) => e.sig.startsWith("cc-effort-max:")); w.sync(ws);
  ok(held && w.driftLog(ws).items.some((x) => x.live && /max/.test(x.text)), "★경고 목록을 저장하지 못한 차례에는 이력도 적지 않고, 저장된 차례에 적음");
  append(SID, human(ws, Date.now())); append(SID, answer(ws, Date.now() + 1)); shift += 1000; w.sync(ws); // 새 답은 있으나 강도가 적히지 않음
  const e = w.driftLog(ws).items, max = e.filter((x) => /다시 뜸/.test(x.note)); // max 로 다시 답해 같은 경고가 이어진 줄
  ok(max.length === 1 && !max[0].live && /사라짐\(견줄 값을 알 수 없어서\)$/.test(max[0].when), "★새 답에 강도가 적히지 않아 내려간 것도 까닭을 적음 " + JSON.stringify(e.map((x) => x.when + " · " + x.note)));
  const total = w.driftLog(ws).total;
  conversation(other, "flow-log-b", [human(other, Date.now() - 5 * MIN), answer(other, Date.now() - 4 * MIN, "max")]);
  const w2 = openWindow(other); w2.sync(other); shift += 8 * DAY; w2.sync(other); // 여드레 동안 답이 없어 견줄 답이 사라짐
  const d = w2.driftLog(other).items.filter((x) => /max/.test(x.text));
  ok(d.length === 1 && /사라짐\(견줄 값을 알 수 없어서\)$/.test(d[0].when) && w2.driftLog(ws).total === total && fs.readdirSync(DIR).filter((f) => !/\.json$/.test(f)).length === 0 && !/log-a/.test(logs()), "★값이 맞아서가 아니라 견줄 답이 없어 내려간 것은 그렇게 적고, 다른 프로젝트의 줄은 섞이지 않음(프로젝트마다 다른 파일 · 폴더 이름은 적지 않음) " + JSON.stringify(d));
}

console.log("cc-warn-flow: " + n + " passed");
