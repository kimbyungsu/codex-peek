"use strict";
/*
 * [D-2026-12-15-cc-warn-flow] Claude 모델 · 강도 경고를 '사용자가 실제로 쓰는 순서'로 끝까지 돌려 본다 — 부품 시험만으로는 놓쳤던 두 실보고(2026-12-15)를 재현한다.
 *  ① 에이전트 활용: 강도 max 로 쓰다 창을 닫고 다시 열면 저장된 xhigh 로 열리는데, 'max 는 저장되지 않는다' 경고는 예전에 한 번 확인했다는 이유로 그 뒤 한 번도 다시 뜨지 않았다.
 *  ② 코덱드라이버: 대화에서 오푸스를 고른 줄이 대화 기록 끝에서 16MB 보다 앞에 있어 못 읽고, 열흘 전 페이블을 고른 기록을 '지금 고른 모델'로 삼아 '설정한 모델은 fable 인데…' 라고 거짓 경고했다.
 * 방식: 확장 산출물(out/extension.js) 전체를 가짜 VS Code 로 띄워(창 열기 = 새로 띄우기) 실제 파일(대화 기록 · 프로젝트 설정 · 경보 기록)에 대고 경고 동기화를 부른다.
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
const openWindow = (ws) => {
  const noop = () => {}, cfg = { get: (_k, d) => d, update: async () => {}, inspect: () => undefined };
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === "then" ? undefined : deep()), apply: () => deep() });
  const vs = new Proxy({
    workspace: { workspaceFolders: [{ uri: { fsPath: ws }, name: "w", index: 0 }], getConfiguration: () => cfg, onDidChangeConfiguration: () => ({ dispose: noop }), onDidChangeWorkspaceFolders: () => ({ dispose: noop }) },
    window: { createOutputChannel: () => ({ appendLine: noop, append: noop, show: noop, dispose: noop }), showInformationMessage: async () => undefined, showWarningMessage: async (m) => { popups.push(String(m)); return undefined; }, showErrorMessage: async () => undefined, setStatusBarMessage: () => ({ dispose: noop }), createStatusBarItem: () => deep(), state: { focused: true }, onDidChangeWindowState: () => ({ dispose: noop }) },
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
    m._compile(fs.readFileSync(file, "utf8") + "\nmodule.exports.__t = { sync: (w) => { lastDriftSync = 0; syncBrainDriftFor(w); }, normWs };", file);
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

console.log("cc-warn-flow: " + n + " passed");
