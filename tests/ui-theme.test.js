// 화면 테마(docs/UI-REDESIGN-2026-11-07.md) — 값 규칙·저장·웹뷰 적용·글자 대비를 빌드된 코드를 직접 불러 확인한다.
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
const UT = require(path.join(ROOT, "out", "ui-theme.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const themeSrc = fs.readFileSync(path.join(ROOT, "src", "ui-theme.ts"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };

const rgbOf = (h) => { const n = h.replace("#", ""); const f = n.length === 3 ? [...n].map((c) => c + c).join("") : n; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
const hexOf = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const mix = (a, p, b) => { const x = rgbOf(a), y = rgbOf(b); return hexOf(x.map((v, i) => (v * p + y[i] * (100 - p)) / 100)); };
const over = (t, bg) => { const m = String(t).match(/rgba\((\d+),(\d+),(\d+),([.\d]+)\)/); if (!m) return t; const al = Number(m[4]), b = rgbOf(bg); return hexOf([1, 2, 3].map((i, k) => Number(m[i]) * al + b[k] * (1 - al))); };
const lum = (h) => { const c = rgbOf(h).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

console.log("[1] 목록 — 테마 다섯·강조색 다섯·기본값");
{
  ok(UT.UI_THEMES.map((t) => t.id).join() === "vscode,graphite,midnight,paper,linen", "테마 다섯");
  ok(UT.UI_ACCENTS.map((a) => a.id).join() === "default,indigo,teal,violet,mono", "강조색 다섯");
  ok(JSON.stringify(UT.DEFAULT_UI_PREFS) === JSON.stringify({ theme: "vscode", accent: "default", contrast: "normal", density: "comfy" }), "기본=VS Code 따라가기(사용자 결정)");
  ok(UT.UI_THEMES.every((t) => t.ko && t.en && t.noteKo && t.noteEn) && UT.UI_ACCENTS.every((a) => a.ko && a.en), "이름·설명이 한글·영문 모두 있음");
  // 강조색이 상태 색(주황·빨강)이나 판정 칩(초록·노랑)과 헷갈리면 안 된다 — 색상각으로 확인
  const hue = (h) => { const [r, g, b] = rgbOf(h).map((v) => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return -1; const a = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (a * 60 + 360) % 360; };
  let bad = [];
  for (const a of UT.UI_ACCENTS) for (const v of [a.dark, a.light]) { if (!v || !v.acc.startsWith("#")) continue; const x = hue(v.acc); if (x >= 0 && (x < 160 || x > 300)) bad.push(a.id + " " + Math.round(x)); }
  ok(bad.length === 0, "강조색에 빨강·주황·노랑·초록 계열 없음" + (bad.length ? " — " + bad.join(", ") : ""));
}

console.log("[2] 읽기·저장 값 규칙");
{
  const N = UT.normalizeUiPrefs;
  const legacy = { colorful: "vscode", dark: "graphite", "lavender-pink": "paper", "mint-cream": "paper", "sky-peach": "paper", "butter-sage": "paper", "rose-mist": "paper", "lilac-lemon": "paper", "aqua-coral": "paper", "blush-periwinkle": "paper", "sand-seafoam": "paper", "grape-honeydew": "paper" };
  ok(Object.keys(legacy).length === 12 && Object.entries(legacy).every(([o, n]) => N({ theme: o }).theme === n), "옛 테마 12종이 새 테마로 옮겨 읽힘");
  ok(N(null).theme === "vscode" && N([]).theme === "vscode" && N("x").theme === "vscode" && N({ theme: "없는것" }).theme === "vscode" && N({ theme: 3 }).theme === "vscode", "없거나 이상한 값=기본");
  const p = N({ theme: "paper", accent: "없는것", contrast: "x", density: 1 });
  ok(p.theme === "paper" && p.accent === "default" && p.contrast === "normal" && p.density === "comfy", "칸별로 따로 기본값으로 내림(테마 값은 유지)");
  const q = N({ theme: "linen", accent: "teal", contrast: "high", density: "compact", extra: "버림" });
  ok(JSON.stringify(q) === JSON.stringify({ theme: "linen", accent: "teal", contrast: "high", density: "compact" }), "정상 값 그대로·모르는 칸 버림");
  const good = { theme: "paper", accent: "mono", contrast: "high", density: "compact" };
  ok(UT.isValidUiPrefs(good), "정상 저장 요청 통과");
  const badOnes = [null, {}, { ...good, theme: "colorful" }, { ...good, theme: "없는것" }, { ...good, accent: "red" }, { ...good, contrast: "x" }, { ...good, density: undefined }];
  ok(badOnes.every((x) => !UT.isValidUiPrefs(x)), "옛 이름·모르는 값·빠진 칸은 저장 거부");
  ok(UT.UI_PREF_FIELDS.join() === "theme,accent,contrast,density", "저장 칸 네 개");
  ok([["theme", "paper"], ["accent", "teal"], ["contrast", "high"], ["density", "compact"]].every(([f, v]) => UT.isValidUiPref(f, v)), "정상 칸·값 통과");
  const refused = [["theme", "colorful"], ["theme", "없는것"], ["accent", "red"], ["contrast", 1], ["density", null], ["extra", "x"], ["__proto__", {}], ["constructor", "x"], [undefined, "paper"], [3, "paper"]];
  ok(refused.every(([f, v]) => !UT.isValidUiPref(f, v)), "모르는 칸·모르는 값은 거부");
  const C = UT.composeUiPrefs;
  ok(JSON.stringify(C({ theme: "colorful" }, {})) === JSON.stringify({ theme: "vscode", accent: "default", contrast: "normal", density: "comfy" }), "칸 저장값이 없으면 옛 값을 옮겨 읽음");
  ok(JSON.stringify(C({ theme: "paper", accent: "teal" }, { density: "compact" })) === JSON.stringify({ theme: "paper", accent: "teal", contrast: "normal", density: "compact" }), "칸 저장값만 얹고 나머지는 옛 값");
  const odd = C({ theme: "paper", accent: "teal" }, { theme: "colorful", accent: "red", contrast: 1, density: undefined });
  ok(JSON.stringify(odd) === JSON.stringify({ theme: "paper", accent: "teal", contrast: "normal", density: "comfy" }), "칸 저장값이 이상하면 그 칸만 옛 값");
}

// ── 빌드된 확장을 가짜 VS Code 위에서 띄운다(집 폴더는 임시 폴더, 외부 실행 차단) ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-theme-test-"));
const home = path.join(tmp, "home"), bridge = path.join(home, ".codex-bridge"), ws = path.join(tmp, "ws");
fs.mkdirSync(bridge, { recursive: true }); fs.mkdirSync(ws, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) { const p = path.join(ROOT, "bridge", f); if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(bridge, f)); }
process.env.USERPROFILE = home; process.env.HOME = home; process.env.HOMEDRIVE = ""; process.env.HOMEPATH = home; process.env.CODEX_BRIDGE_HOME = bridge;
const THEME_FILE = path.join(bridge, "ui-theme.json");

let html = "", onMessage = null; const posted = []; const commands = {};
const webview = { get html() { return html; }, set html(v) { html = v; }, cspSource: "self", postMessage(m) { posted.push(m); return Promise.resolve(true); }, onDidReceiveMessage(cb) { onMessage = cb; return { dispose() {} }; }, asWebviewUri: (u) => u };
const panel = { webview, reveal() {}, dispose() {}, onDidDispose() { return { dispose() {} }; }, onDidChangeViewState() { return { dispose() {} }; }, visible: true, active: true, viewColumn: 1 };
const uri = (p) => ({ fsPath: p, path: p, scheme: "file", toString: () => p });
const over2 = {
  "workspace.workspaceFolders": [{ uri: uri(ws), name: "ws", index: 0 }],
  "workspace.getConfiguration": () => ({ get: (k, d) => d, update: () => Promise.resolve(), has: () => false, inspect: () => undefined }),
  "workspace.getWorkspaceFolder": () => ({ uri: uri(ws), name: "ws", index: 0 }),
  "env.language": "ko", "env.appName": "Visual Studio Code", "env.appRoot": tmp, "env.uiKind": 1, "version": "1.129.1",
  "window.createWebviewPanel": () => panel, "window.state": { focused: false }, "window.activeTextEditor": undefined, "window.visibleTextEditors": [], "window.terminals": [],
  "window.showInformationMessage": () => Promise.resolve(undefined), "window.showWarningMessage": () => Promise.resolve(undefined), "window.showErrorMessage": () => Promise.resolve(undefined), "window.showQuickPick": () => Promise.resolve(undefined), "window.showInputBox": () => Promise.resolve(undefined),
  "commands.registerCommand": (id, cb) => { commands[id] = cb; return { dispose() {} }; }, "commands.executeCommand": () => Promise.resolve(undefined), "commands.getCommands": () => Promise.resolve([]),
  "extensions.getExtension": () => undefined, "extensions.all": [],
  "Uri.file": uri, "Uri.joinPath": (b, ...p) => uri(path.join(b.fsPath, ...p)), "Uri.parse": (s) => uri(s),
  "ViewColumn": { Beside: -2, Active: -1, One: 1, Two: 2 }, "StatusBarAlignment": { Left: 1, Right: 2 }, "ConfigurationTarget": { Global: 1, Workspace: 2 },
};
const stub = (name) => new Proxy(function () {}, {
  get(t, k) { if (k === "then") return undefined; if (k === Symbol.toPrimitive) return () => ""; if (k === Symbol.iterator) return function* () {}; if (typeof k === "symbol") return undefined; const full = name ? name + "." + k : k; if (Object.prototype.hasOwnProperty.call(over2, full)) return over2[full]; return stub(full); },
  apply() { return stub(name + "()"); }, construct() { return stub("new " + name); }, set() { return true; },
});
const noProc = { status: 1, stdout: "", stderr: "", pid: 0, error: new Error("시험: 외부 실행 막음"), on() { return this; }, once() { return this; }, kill() {}, unref() {}, stdin: { write() {}, end() {} } };
const cpStub = Object.assign({}, require("child_process"), {
  spawn: () => Object.assign({}, noProc, { stdout: { on() {}, setEncoding() {} }, stderr: { on() {}, setEncoding() {} } }), spawnSync: () => noProc,
  execSync: () => { throw new Error("시험: 외부 실행 막음"); }, execFileSync: () => { throw new Error("시험: 외부 실행 막음"); },
  exec: (c, o, cb) => { const f = typeof o === "function" ? o : cb; if (f) f(new Error("막음"), "", ""); return noProc; },
  execFile: (c, a, o, cb) => { const f = [a, o, cb].find((x) => typeof x === "function"); if (f) f(new Error("막음"), "", ""); return noProc; }, fork: () => noProc,
});
const loadOrig = Module._load;
Module._load = function (req, parent, isMain) { if (req === "vscode") return stub(""); if (req === "child_process") return cpStub; return loadOrig.call(this, req, parent, isMain); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); }); process.on("unhandledRejection", () => {});
const ext = require(path.join(ROOT, "out", "extension.js"));
ext.activate({ subscriptions: [], extensionUri: uri(ROOT), extensionPath: ROOT, extension: { packageJSON: { version: "test" } }, globalState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, workspaceState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, globalStorageUri: uri(path.join(tmp, "gs")), storageUri: uri(path.join(tmp, "st")), asAbsolutePath: (p) => path.join(ROOT, p), environmentVariableCollection: stub("evc") });
const stateNow = () => { posted.length = 0; onMessage({ type: "ready", boot: true }); return (posted.filter((x) => x && x.type === "data").pop() || {}).data; };

const prefFile = (f) => path.join(bridge, `ui-pref-${f}.json`);
const prefFiles = () => fs.readdirSync(bridge).filter((n) => n.startsWith("ui-pref-")).sort();
const clearPrefs = () => { for (const n of prefFiles()) fs.rmSync(path.join(bridge, n), { force: true }); };
// 패널은 한 번만 그려지므로, 저장 값을 먼저 써 두고 첫 화면을 받는다([4] 에서 확인)
fs.writeFileSync(THEME_FILE, JSON.stringify({ theme: "paper", accent: "teal", contrast: "high", density: "compact" }));
commands["codexBridge.openDashboard"]();
const firstHtml = html;

console.log("[3] 실제 저장·읽기 — 확장을 띄워 메시지를 보낸다");
{
  ok(!!onMessage && firstHtml.length > 1000, "대시보드 화면을 받음");
  fs.rmSync(THEME_FILE, { force: true });
  ok(JSON.stringify(stateNow().uiPrefs) === JSON.stringify(UT.DEFAULT_UI_PREFS), "파일 없음 → 기본");
  fs.writeFileSync(THEME_FILE, '{"theme":"colorful"}');
  ok(stateNow().uiPrefs.theme === "vscode", "옛 값 colorful → VS Code 따라가기로 읽음");
  ok(fs.readFileSync(THEME_FILE, "utf8") === '{"theme":"colorful"}', "읽기만으로 사용자 파일을 고쳐 쓰지 않음");
  fs.writeFileSync(THEME_FILE, '{"theme":"lavender-pink"}');
  ok(stateNow().uiPrefs.theme === "paper", "옛 파스텔 → Paper");
  fs.writeFileSync(THEME_FILE, "{깨짐");
  ok(stateNow().uiPrefs.theme === "vscode", "깨진 파일 → 기본");
  const good = { theme: "linen", accent: "violet", contrast: "high", density: "compact" };
  const legacyText = JSON.stringify(good);
  clearPrefs(); fs.writeFileSync(THEME_FILE, legacyText);
  ok(JSON.stringify(stateNow().uiPrefs) === legacyText, "옛 파일의 네 칸을 그대로 읽음");
  const bad = [{ field: "theme", value: "없는것" }, { field: "theme", value: "colorful" }, { field: "accent", value: "red" }, { field: "__proto__", value: {} }, { field: "extra", value: "x" }, { theme: "paper", accent: "default", contrast: "normal", density: "comfy" }, {}];
  for (const b of bad) onMessage({ type: "saveUiTheme", ...b });
  ok(prefFiles().length === 0 && fs.readFileSync(THEME_FILE, "utf8") === legacyText, "모르는 칸·값·옛 이름·칸 없는 요청은 아무것도 안 씀");
  // 저장은 읽지 않고 그 칸 파일만 바꾼다 — 읽고 합치는 과정이 있으면 다른 창 저장과 겹칠 때 값이 사라진다
  const seq = [], realRead = fs.readFileSync, realRename = fs.renameSync;
  fs.readFileSync = function (f, ...a) { if (/ui-(theme|pref-)/.test(String(f))) seq.push("read"); return realRead.call(fs, f, ...a); };
  fs.renameSync = function (a, b) { if (/ui-pref-/.test(String(b))) seq.push("write:" + path.basename(String(b))); return realRename.call(fs, a, b); };
  try { onMessage({ type: "saveUiTheme", field: "theme", value: "midnight", junk: "버림" }); } finally { fs.readFileSync = realRead; fs.renameSync = realRename; }
  ok(seq[0] === "write:ui-pref-theme.json", `저장은 설정 파일을 읽기 전에 곧바로 그 칸 파일을 바꿈(첫 동작 ${seq[0]})`);
  ok(seq.filter((x) => x.startsWith("write:")).length === 1, "한 번 저장에 파일 하나만 바뀜");
  ok(prefFiles().join() === "ui-pref-theme.json" && fs.readFileSync(THEME_FILE, "utf8") === legacyText, "옛 파일은 그대로이고 칸 파일 하나만 생김");
  ok(JSON.parse(fs.readFileSync(prefFile("theme"), "utf8")) === "midnight", "칸 파일에 값만 저장");
  ok(JSON.stringify(stateNow().uiPrefs) === JSON.stringify({ ...good, theme: "midnight" }), "저장 값이 다음 상태에 실림(다른 창 동기화 재료)");
  clearPrefs(); fs.writeFileSync(THEME_FILE, '{"theme":"colorful"}');
  onMessage({ type: "saveUiTheme", field: "density", value: "compact" });
  ok(JSON.stringify(stateNow().uiPrefs) === JSON.stringify({ theme: "vscode", accent: "default", contrast: "normal", density: "compact" }) && fs.readFileSync(THEME_FILE, "utf8") === '{"theme":"colorful"}', "옛 값 파일에서 칸을 골라도 옛 파일은 그대로이고 옮긴 값 위에 얹음");
  clearPrefs(); fs.writeFileSync(THEME_FILE, legacyText); fs.writeFileSync(prefFile("accent"), "{깨짐"); fs.writeFileSync(prefFile("density"), '"없는값"');
  ok(JSON.stringify(stateNow().uiPrefs) === legacyText, "칸 파일이 깨졌거나 모르는 값이면 그 칸만 옛 값");
  clearPrefs();
}

console.log("[4] 첫 화면 클래스와 웹뷰 적용 함수가 같은 규칙을 쓴다");
{
  const h = firstHtml;
  ok(h.includes('<div class="app t-paper a-teal s-light c-high d-compact" id="appShell">'), "저장 값이 첫 그림부터 적용(깜빡임 없음)");
  ok(h.indexOf(".app.t-graphite{") > 0 && h.indexOf(".app.t-graphite{") < h.indexOf("</style>"), "테마 규칙이 스타일 안에 있음");
  const st = h.indexOf("function applyUiPrefs(p){"), en = h.indexOf("applyUiPrefs(uiPrefs); // 부팅");
  ok(st > 0 && en > st, "웹뷰 적용 함수를 찾음");
  const themesJson = (h.match(/var UI_THEMES = (\[.*?\]);/) || [])[1];
  ok(!!themesJson && JSON.parse(themesJson).length === 5, "웹뷰에 테마 목록 주입");
  const mkBtn = (attr, val) => ({ attr, val, cls: new Set(), aria: null, getAttribute(a) { return a === attr ? val : null; }, setAttribute(a, v) { if (a === "aria-pressed") this.aria = v; }, classList: { toggle: function (c, on) { on ? this._s.add(c) : this._s.delete(c); }, _s: null } });
  const groups = { "#themeGrid .thbtn": UT.UI_THEMES.map((t) => mkBtn("data-theme", t.id)), "#accentGrid .acbtn": UT.UI_ACCENTS.map((a) => mkBtn("data-accent", a.id)), "#contrastSeg button": ["normal", "high"].map((v) => mkBtn("data-contrast", v)), "#densitySeg button": ["comfy", "compact"].map((v) => mkBtn("data-density", v)) };
  for (const list of Object.values(groups)) for (const b of list) b.classList._s = b.cls;
  const app = { className: "app t-vscode a-default s-dark c-high d-compact sidebar-collapsed", classList: { forEach(cb) { app.className.split(/\s+/).forEach(cb); } } };
  const run = new Function("$", "document", "UI_THEMES", h.slice(st, en) + "\nreturn applyUiPrefs;")((id) => (id === "appShell" ? app : null), { querySelectorAll: (q) => groups[q] || [] }, JSON.parse(themesJson));
  let mismatch = [], combos = 0, wrongOn = [];
  for (const t of UT.UI_THEMES) for (const a of UT.UI_ACCENTS) for (const c of ["normal", "high"]) for (const d of ["comfy", "compact"]) {
    const p = { theme: t.id, accent: a.id, contrast: c, density: d };
    combos++;
    app.className = "app t-graphite a-mono s-light c-high d-compact sidebar-collapsed";
    run(p);
    const got = app.className.split(/\s+/).filter(Boolean).sort().join(" ");
    const want = ["app", "sidebar-collapsed", ...UT.uiAppClass(p).split(" ")].sort().join(" ");
    if (got !== want) mismatch.push(`${JSON.stringify(p)} → ${got}`);
    const onBtns = Object.values(groups).flat().filter((b) => b.cls.has("on")).map((b) => b.val).sort().join();
    if (onBtns !== [t.id, a.id, c, d].sort().join()) wrongOn.push(JSON.stringify(p));
    if (Object.values(groups).flat().some((b) => b.aria !== (b.cls.has("on") ? "true" : "false"))) wrongOn.push("aria " + JSON.stringify(p));
  }
  ok(combos === 100 && mismatch.length === 0, `100조합 모두 첫 화면과 같은 클래스·다른 클래스 보존${mismatch.length ? " — " + mismatch[0] : ""}`);
  ok(wrongOn.length === 0, `고른 칸 표시·aria-pressed 일치${wrongOn.length ? " — " + wrongOn[0] : ""}`);
  // 두 창: 웹뷰의 실제 고르기 함수 → 실제 저장 처리. 동기화 전 B창은 옛 값을 기억한 채 다른 칸을 고른다.
  const ps = h.indexOf("function pickUiPref(ev, attr, field){"), pe = h.indexOf('[["themeGrid","data-theme","theme"]', ps);
  ok(ps > 0 && pe > ps, "웹뷰 고르기 함수를 찾음");
  const windowPick = (remembered) => new Function("applyUiPrefs", "vscode", "uiPrefs", h.slice(ps, pe) + "\nreturn pickUiPref;")(() => {}, { postMessage: (m) => onMessage(m) }, remembered);
  const clickOn = (attr, val) => ({ target: { closest: (q) => (q === "[" + attr + "]" ? { getAttribute: () => val } : null) } });
  const start = { theme: "vscode", accent: "default", contrast: "normal", density: "comfy" };
  clearPrefs(); fs.writeFileSync(THEME_FILE, JSON.stringify(start));
  windowPick({ ...start })(clickOn("data-accent", "teal"), "data-accent", "accent"); // A창
  windowPick({ ...start })(clickOn("data-density", "compact"), "data-density", "density"); // B창 — accent 를 아직 default 로 기억
  ok(JSON.stringify(stateNow().uiPrefs) === JSON.stringify({ ...start, accent: "teal", density: "compact" }), "다른 창에서 저장한 칸이 옛 값으로 되돌아가지 않음");
}

// CSS 규칙을 실제 우선순위대로 풀어 색을 구한다 — 값만 맞고 규칙이 밀려 안 먹는 일을 잡는다.
function parseRules(css) {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, ""); const rules = []; let i = 0, order = 0;
  while (i < s.length) {
    const open = s.indexOf("{", i); if (open < 0) break;
    const head = s.slice(i, open).trim();
    let depth = 1, j = open + 1; while (j < s.length && depth) { if (s[j] === "{") depth++; else if (s[j] === "}") depth--; j++; }
    const body = s.slice(open + 1, j - 1); i = j;
    if (head.startsWith("@")) continue;
    const decls = {}; for (const d of body.split(";")) { const k = d.indexOf(":"); if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim(); }
    rules.push({ sels: head.split(",").map((x) => x.trim()), decls, order: order++ });
  }
  return rules;
}
const SEL = /^(?:body((?:\.[\w-]+)*) )?\.app((?:\.[\w-]+)*)$/;
const classesOf = (x) => (x || "").split(".").filter(Boolean);
function cascade(rules, bodyCls, appCls) {
  const out = {};
  for (const r of rules) for (const sel of r.sels) {
    const m = sel.match(SEL); if (!m) continue;
    const b = classesOf(m[1]), a = classesOf(m[2]);
    if (!b.every((c) => bodyCls.includes(c)) || !a.every((c) => appCls.includes(c))) continue;
    const spec = 1000 * (b.length + a.length + 1) + (sel.startsWith("body") ? 1 : 0);
    for (const [k, v] of Object.entries(r.decls)) { const cur = out[k]; if (!cur || spec > cur.spec || (spec === cur.spec && r.order >= cur.order)) out[k] = { spec, order: r.order, value: v }; }
  }
  return out;
}
function colorOf(expr, vars, caps, seen = []) {
  const x = String(expr).trim();
  if (x.startsWith("#")) return x.length === 4 ? "#" + [...x.slice(1)].map((c) => c + c).join("") : x;
  if (x.startsWith("rgba(")) return x;
  let m = x.match(/^var\((--[\w-]+)\)$/);
  if (m) {
    if (m[1].startsWith("--cap-")) { if (!caps[m[1]]) throw new Error("편집기 값 없음 " + m[1]); return caps[m[1]]; }
    if (seen.includes(m[1])) throw new Error("순환 참조 " + m[1]);
    if (!vars[m[1]]) throw new Error("칸 없음 " + m[1]);
    return colorOf(vars[m[1]].value, vars, caps, [...seen, m[1]]);
  }
  m = x.match(/^color-mix\(in srgb,(.+) (\d+)%,(.+)\)$/);
  if (m) return mix(colorOf(m[1], vars, caps, seen), Number(m[2]), colorOf(m[3], vars, caps, seen));
  throw new Error("못 읽는 값 " + x);
}
const TOKENS = ["side", "bg", "surface", "hover", "raised", "line", "line2", "fg", "fg2", "fg3", "acc", "acc-fg", "link", "prog", "act", "bad", "prog-bg", "prog-line", "act-bg", "act-line", "bad-bg", "bad-line"];
// VS Code 1.129.1 설치본의 테마 파일·기본값에서 확인한 값
const EDITORS = {
  "Dark 2026": { body: ["vscode-dark"], kind: "dark", fg: "#bfbfbf", bg: "#121314", side: "#191a1b", link: "#48a0c7", btn: "#297aa0", btnfg: "#ffffff", blue: "#57a3f8", orange: "#cd861a", red: "#ef8773" },
  "Light 2026": { body: ["vscode-light"], kind: "light", fg: "#202020", bg: "#ffffff", side: "#fafafd", link: "#0069cc", btn: "#0069cc", btnfg: "#ffffff", blue: "#1a5cff", orange: "#d18616", red: "#ad0707" },
  "Dark Modern": { body: ["vscode-dark"], kind: "dark", fg: "#cccccc", bg: "#1f1f1f", side: "#181818", link: "#4daafc", btn: "#0078d4", btnfg: "#ffffff", blue: "#3794ff", orange: "#d18616", red: "#f14c4c" },
  "Dark+": { body: ["vscode-dark"], kind: "dark", fg: "#cccccc", bg: "#1e1e1e", side: "#252526", link: "#3794ff", btn: "#0e639c", btnfg: "#ffffff", blue: "#3794ff", orange: "#d18616", red: "#f14c4c" },
  "Light Modern": { body: ["vscode-light"], kind: "light", fg: "#3b3b3b", bg: "#ffffff", side: "#f8f8f8", link: "#005fb8", btn: "#005fb8", btnfg: "#ffffff", blue: "#1a85ff", orange: "#d18616", red: "#e51400" },
  "Light+": { body: ["vscode-light"], kind: "light", fg: "#616161", bg: "#ffffff", side: "#f3f3f3", link: "#006ab1", btn: "#007acc", btnfg: "#ffffff", blue: "#1a85ff", orange: "#d18616", red: "#e51400" },
  "High Contrast": { body: ["vscode-high-contrast"], kind: "dark", hc: true, fg: "#ffffff", bg: "#000000", side: "#000000", link: "#21a6ff", btn: "#000000", btnfg: "#ffffff", blue: "#3794ff", orange: "#d18616", red: "#f14c4c" },
  "High Contrast Light": { body: ["vscode-high-contrast", "vscode-high-contrast-light"], kind: "light", hc: true, fg: "#292929", bg: "#ffffff", side: "#ffffff", link: "#0f4a85", btn: "#0f4a85", btnfg: "#ffffff", blue: "#1a85ff", orange: "#d18616", red: "#e51400" },
};
const capsOf = (e) => ({ "--cap-fg": e.fg, "--cap-bg": e.bg, "--cap-side": e.side, "--cap-btn": e.btn, "--cap-btnfg": e.btnfg, "--cap-link": e.link, "--cap-blue": e.blue, "--cap-orange": e.orange, "--cap-red": e.red });
const RULES = parseRules(UT.uiThemeCss());
const tokensFor = (editor, prefs) => {
  const e = EDITORS[editor];
  const vars = cascade(RULES, e.body, ["app", ...UT.uiAppClass(prefs).split(" ")]);
  const o = {}; for (const k of TOKENS) o[k] = colorOf("var(--u-" + k + ")", vars, capsOf(e));
  return o;
};
const allContexts = () => {
  const out = [];
  for (const t of UT.UI_THEMES) for (const editor of t.id === "vscode" ? Object.keys(EDITORS) : ["Dark Modern", "Light Modern"]) for (const a of UT.UI_ACCENTS) for (const contrast of ["normal", "high"]) out.push({ t, editor, a, contrast, prefs: { theme: t.id, accent: a.id, contrast, density: "comfy" } });
  return out;
};

console.log("[5] 글자 대비 4.5:1 — 실제 규칙을 풀어 계산");
{
  let n = 0, worst = 99, worstName = ""; const fails = [];
  const check = (t, name, fg, bg) => { n++; const r = cr(fg, bg); if (r < worst) { worst = r; worstName = t + " " + name; } if (r < 4.5) fails.push(`${t} ${name} ${r.toFixed(2)}`); };
  const pairs = (t, o) => {
    for (const s of ["bg", "surface", "side", "hover"]) for (const fg of ["fg", "fg2", "fg3"]) check(t, fg + "/" + s, o[fg], o[s]);
    for (const fg of ["fg", "fg2", "bad", "prog"]) check(t, fg + "/raised", o[fg], o.raised);
    for (const fg of ["bad", "act", "prog", "link"]) check(t, fg + "/hover", o[fg], o.hover);
    for (const s of ["prog", "act", "bad", "link"]) { check(t, s + "/bg", o[s], o.bg); check(t, s + "/surface", o[s], o.surface); }
    for (const base of ["bg", "surface"]) for (const k of ["act", "bad", "prog"]) { const b = over(o[k + "-bg"], o[base]); for (const fg of ["fg", "fg2", k, "link"]) check(t, `${fg}/${k}띠@${base}`, o[fg], b); }
    check(t, "act/배지@raised", o.act, over(o["act-bg"], o.raised));
    check(t, "prog/배지@raised", o.prog, over(o["prog-bg"], o.raised));
    check(t, "버튼 글자", o["acc-fg"], o.acc);
  };
  const ctxs = allContexts();
  ok(ctxs.length === 160, `테마·편집기·강조색·글자 대비 ${ctxs.length}가지`);
  const accWrong = [], highWrong = [];
  for (const c of ctxs) {
    const label = `${c.t.id}/${c.editor}/${c.a.id}/${c.contrast}`, e = EDITORS[c.editor], o = tokensFor(c.editor, c.prefs);
    pairs(label, o);
    // 고른 강조색이 실제로 이기는가
    const light = c.t.scheme === "auto" ? e.kind === "light" : c.t.scheme === "light";
    let want;
    if (c.a.id !== "default") { const v = light ? c.a.light : c.a.dark; want = { acc: v.acc === "var(--u-fg)" ? o.fg : v.acc, fg: v.fg }; }
    else if (c.t.tokens) want = { acc: c.t.tokens.acc, fg: c.t.tokens["acc-fg"] };
    else want = e.hc ? { acc: e.fg, fg: e.bg } : { acc: e.btn, fg: e.btnfg };
    if (o.acc !== want.acc || o["acc-fg"] !== want.fg) accWrong.push(`${label} ${o.acc}/${o["acc-fg"]}≠${want.acc}/${want.fg}`);
    // 글자 대비 높게가 실제로 먹고, 보통보다 약해지지 않는가
    if (c.contrast === "high") {
      const nor = tokensFor(c.editor, { ...c.prefs, contrast: "normal" });
      if (o.fg2 !== o.fg || cr(o.fg3, o.bg) <= cr(nor.fg3, nor.bg) || o.line !== o.line2) highWrong.push(`${label} fg3 ${o.fg3} 보통 ${nor.fg3}`);
    }
  }
  ok(accWrong.length === 0, `고른 강조색이 모든 조합에서 적용됨${accWrong.length ? " — " + accWrong.length + "건: " + accWrong.slice(0, 3).join(" | ") : ""}`);
  ok(highWrong.length === 0, `글자 대비 높게가 모든 조합에서 적용되고 보통보다 진함${highWrong.length ? " — " + highWrong.length + "건: " + highWrong.slice(0, 3).join(" | ") : ""}`);
  for (const [k, c] of Object.entries(UT.VERDICT_CHIPS)) check("칩", k, c.fg, c.bg);
  ok(n === 8804, `글자·배경 ${n}조합 계산`);
  ok(fails.length === 0, `전체 최저 ${worst.toFixed(2)}:1 (${worstName})${fails.length ? " — 미달 " + fails.length + "건: " + fails.slice(0, 8).join(" | ") : ""}`);
  const lightPlus = tokensFor("Light+", UT.DEFAULT_UI_PREFS), darkPlus = tokensFor("Dark+", UT.DEFAULT_UI_PREFS);
  ok(lightPlus.fg3 === mix("#616161", UT.VSCODE_MIX_LIGHT.fg3, "#ffffff") && darkPlus.fg3 === mix("#cccccc", UT.VSCODE_MIX.fg3, "#1e1e1e"), "밝은 편집기·어두운 편집기가 각자의 보조 글자 비율을 씀");
  ok(tokensFor("High Contrast Light", UT.DEFAULT_UI_PREFS).fg3 === mix("#292929", UT.VSCODE_MIX_LIGHT.fg3, "#ffffff"), "밝은 고대비도 밝은 쪽 값을 씀");
}

console.log("[6] 뜻 있는 색 — 판정 칩 고정·상태 색·그래프 색");
{
  const css = UT.uiThemeCss();
  const D = { pass: ["#ffffff", "#1f7a44"], notes: ["#1c1c1c", "#d4a70a"], inconc: ["#ffffff", "#a85715"], fail: ["#ffffff", "#b8321f"] };
  for (const [k, [fg, bg]] of Object.entries(D)) {
    ok(UT.VERDICT_CHIPS[k].fg === fg && UT.VERDICT_CHIPS[k].bg === bg, `판정 칩 ${k} 값이 결정(D-2026-08-09)과 같음`);
    ok(css.includes(`.vchip.${k}{color:${fg};background:${bg};border-color:transparent}`) && css.includes(`.vmsg.${k}{border-left-color:${bg}}`), `판정 칩 ${k} 가 테마 조건 없이 적용`);
  }
  ok(!/\.(t-[a-z]+|s-dark|s-light|c-high)[^{}]*\.v(chip|msg)/.test(css), "테마별로 칩 색을 바꾸는 규칙 없음");
  ok(css.includes("--vscode-charts-green:var(--u-fg2)") && css.includes("--vscode-charts-purple:var(--u-fg3)") && css.includes("--vscode-charts-yellow:var(--u-fg2)"), "초록·보라·노랑 칸은 중립으로 이어짐");
  ok(css.includes("--vscode-charts-blue:var(--u-prog)") && css.includes("--vscode-charts-orange:var(--u-act)") && css.includes("--vscode-charts-red:var(--u-bad)"), "파랑·주황·빨강은 진행·행동·실패로 이어짐");
  ok(css.includes(`--chPass:${UT.CHART_DARK.pass}`) && css.includes(`--chPass:${UT.CHART_LIGHT.pass}`), "고정 테마는 그 밝기의 그래프 색");
  ok(css.includes(`body.vscode-light .app.t-vscode,body.vscode-high-contrast-light .app.t-vscode{--chHold:${UT.CHART_LIGHT.hold}}`), "밝은 편집기의 VS Code 따라가기도 보류 색이 같음");
  const dist = (a, b) => { const x = rgbOf(a), y = rgbOf(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
  for (const [name, c, surfaces] of [["어두운 바탕", UT.CHART_DARK, UT.UI_THEMES.filter((t) => t.scheme === "dark").map((t) => t.tokens.surface)], ["밝은 바탕", UT.CHART_LIGHT, UT.UI_THEMES.filter((t) => t.scheme === "light").map((t) => t.tokens.surface)]]) {
    const v = [c.pass, c.notes, c.hold, c.fail];
    let nearest = 999; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) nearest = Math.min(nearest, dist(v[i], v[j]));
    ok(nearest >= 50, `${name} 판정 4색이 서로 구분됨(가장 가까운 거리 ${Math.round(nearest)})`);
    const low = surfaces.flatMap((s) => v.map((x) => cr(x, s))).reduce((a, b) => Math.min(a, b), 99);
    ok(low >= 3, `${name} 그래프 색이 바탕과 구분됨(최저 ${low.toFixed(2)}:1)`);
  }
  ok(/body\{[^}]*--chPass:var\(--vscode-charts-green,#89d185\);--chNotes:var\(--vscode-charts-yellow,#d7ba7d\);--chHold:var\(--vscode-charts-orange,#d18616\);--chFail:var\(--vscode-charts-red,#f14c4c\)/.test(src), "VS Code 따라가기는 body 에서 뜬 편집기 그래프 색(판정 색 고정 결정 2026-08-17)");
  const rs = src.slice(src.indexOf("function renderStats("), src.indexOf("function renderTokens("));
  ok(rs.length > 100 && ["--chPass", "--chNotes", "--chHold", "--chFail"].every((v) => rs.includes("var(" + v + ")")) && !/var\(--vscode-charts-(green|yellow|orange|red)[,)]/.test(rs), "판정 그래프는 --ch* 만 사용");
  ok(src.includes("@media (prefers-reduced-motion: reduce){.attnpulse{animation:none}}"), "움직임 줄이기 설정 유지");
  // [처음 설정 2026-11-08] 옛 주황 깜빡임(obpulse)을 없앴다 — 시작 안내는 개요 상자 틀로 깜빡이지 않는다(움직임 줄이기 규칙도 필요 없음)
  const obCss = fs.readFileSync(path.join(__dirname, "..", "src", "ui-onboard.ts"), "utf8");
  ok(!src.includes("obpulse") && !/animation/.test(obCss.slice(obCss.indexOf("export function uiOnboardCss"))), "시작 안내 깜빡임 없음");
}

console.log("[7] 옛 테마 잔재·글자 크기 다섯 단계");
{
  ok(!/\.app\.themed|--tAccA|--tWidget|function applyTheme|curTheme/.test(src), "옛 테마 CSS·스크립트 제거");
  ok(!/saveUiThemeExt|loadUiTheme\b/.test(src), "옛 저장·읽기 함수 제거");
  { // 테마 규칙은 옛 스타일 다음(앞 규칙을 덮음), 골격·화면별 규칙은 그 뒤, 그다음 바로 </style> — 화면이 더해져도 순서로만 본다
    const iT = src.indexOf("  ${uiThemeCss()}\n  ${uiShellCss()}\n"), iE = src.indexOf("</style></head>", iT);
    const between = iT > 0 && iE > iT ? src.slice(iT, iE) : "";
    ok(between.length > 0 && /^(  \$\{ui\w+Css\(\)\}\n)+$/.test(between), "새 규칙이 스타일 맨 끝(앞 규칙을 덮음 · 골격·화면별 규칙이 그 뒤)");
  }
  const start = src.indexOf("this.htmlLang = uiLang;"), end = src.indexOf("export function activate(", start);
  ok(start > 0 && end > start, "대시보드 구간을 찾음");
  const dash = src.slice(start, end);
  const STEPS = new Set(["12", "13", "14", "20", "24"]);
  const sizes = [...dash.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g), ...dash.matchAll(/\.fontSize\s*=\s*"(\d+(?:\.\d+)?)px"/g), ...themeSrc.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => m[1]);
  const off = [...new Set(sizes.filter((x) => !STEPS.has(x)))];
  ok(sizes.length > 100 && off.length === 0, `글자 크기 ${sizes.length}곳이 다섯 단계 안${off.length ? " — 벗어남: " + off.join(",") : ""}`);
  ok(!/font-family:\s*['"]?(?!var\()[A-Z]/.test(themeSrc), "테마 규칙이 글꼴을 따로 지정하지 않음(시스템 글꼴 결정)");
  // 옅은 글자를 불투명도로 만들면 대비 계산에서 빠진다 — 옛 규칙은 전부 덮고, 새 규칙도 불투명도를 쓰지 않는다(비활성 버튼만 예외)
  const cssStart = dash.indexOf("<style>"), cssEnd = dash.indexOf("</style>", cssStart);
  ok(cssStart >= 0 && cssEnd > cssStart, "대시보드 스타일 구간을 찾음");
  const oldDim = [...dash.slice(cssStart, cssEnd).matchAll(/([^{};\n]+)\{[^{}]*?\bopacity:\s*(?:0?\.\d+)[^{}]*\}/g)].map((m) => m[1].trim());
  const fixedSel = new Set(parseRules(UT.uiThemeCss()).filter((r) => r.decls.opacity === "1").flatMap((r) => r.sels));
  const undone = oldDim.filter((s) => !fixedSel.has(s));
  ok(oldDim.length >= 14 && undone.length === 0, `옛 불투명도 규칙 ${oldDim.length}곳을 모두 덮음${undone.length ? " — 남음: " + undone.join(", ") : ""}`);
  ok(!/opacity:\s*0?\.\d/.test(UT.uiThemeCss()), "새 규칙은 불투명도로 글자를 옅게 하지 않음");
  ok(parseRules(UT.uiThemeCss()).some((r) => r.sels.includes("code") && r.decls.color === "var(--u-fg2)") && UT.uiThemeCss().includes("--vscode-textCodeBlock-background:var(--u-raised)"), "코드 조각은 진한 바탕 위에서 계산된 글자색(fg2/raised)을 씀");
  const inline = [...dash.matchAll(/[^\n]{0,40}(?:\.style\.opacity\s*=|cssText\s*=\s*"[^"]*opacity:|style="[^"]*opacity:)[^\n]{0,12}/g)].map((m) => m[0]);
  const notDisabled = inline.filter((x) => !/b\.disabled=!!dis; if\(dis\) b\.style\.opacity="\.55"/.test(x));
  ok(inline.length === 2 && notDisabled.length === 0, `글자에 직접 건 불투명도는 비활성 버튼 2곳뿐${notDisabled.length ? " — " + notDisabled.join(" | ") : ""}`);
}

console.log("[8] 테마 고르는 칸 — 한글·영문");
{
  const ko = UT.uiThemeCardsHtml(false), en = UT.uiThemeCardsHtml(true), ako = UT.uiAccentCardsHtml(false), aen = UT.uiAccentCardsHtml(true);
  ok(UT.UI_THEMES.every((t) => ko.includes(`data-theme="${t.id}"`) && en.includes(`data-theme="${t.id}"`)), "테마 칸 다섯이 양쪽 언어에 있음");
  ok(ko.includes("VS Code 따라가기") && ko.includes("기본 · 편집기 색 그대로") && en.includes("Follow VS Code") && en.includes("Default · your editor's colors"), "테마 이름·설명이 언어를 따름");
  ok(!/[가-힣]/.test(en) && !/[가-힣]/.test(aen), "영문 칸에 한글 없음");
  ok(ako.includes("강조") === false && ako.includes("바이올렛") && aen.includes("Violet"), "강조색 이름이 언어를 따름");
  ok(/\.thbtn\.on \.thname::before\{content:"✓ "\}/.test(UT.uiThemeCss()), "고른 테마는 색 말고 체크 표시로도 보임");
  const appearance = src.slice(src.indexOf('${t("화면", "Appearance")}'), src.indexOf('<h2 class="sec base accent-yellow">${t("고급설정", "Advanced Settings")}'));
  ok(appearance.length > 100 && appearance.includes('t("글자 대비", "Text contrast")') && appearance.includes('t("줄 간격", "Spacing")') && appearance.includes('t("강조색", "Accent")'), "화면 칸 글이 t(한글,영문)");
  ok(appearance.includes('id="themeGrid"') && appearance.includes('id="accentGrid"') && appearance.includes('id="contrastSeg"') && appearance.includes('id="densitySeg"'), "고르는 칸 네 곳 존재");
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
