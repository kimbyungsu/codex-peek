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
  fs.writeFileSync(THEME_FILE, JSON.stringify(good));
  onMessage({ type: "saveUiTheme", theme: "없는것", accent: "default", contrast: "normal", density: "comfy" });
  ok(JSON.parse(fs.readFileSync(THEME_FILE, "utf8")).theme === "linen", "모르는 테마 저장 요청은 파일을 안 바꿈");
  onMessage({ type: "saveUiTheme", theme: "colorful", accent: "default", contrast: "normal", density: "comfy" });
  ok(JSON.parse(fs.readFileSync(THEME_FILE, "utf8")).theme === "linen", "옛 이름 저장 요청도 거부");
  const next = { theme: "midnight", accent: "teal", contrast: "normal", density: "comfy" };
  onMessage({ type: "saveUiTheme", ...next, junk: "버림" });
  const saved = JSON.parse(fs.readFileSync(THEME_FILE, "utf8"));
  ok(JSON.stringify(saved) === JSON.stringify(next), "정상 저장 — 네 칸만 파일에 남음");
  ok(JSON.stringify(stateNow().uiPrefs) === JSON.stringify(next), "저장 값이 다음 상태에 실림(다른 창 동기화 재료)");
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
}

console.log("[5] 글자 대비 4.5:1 — 실제 쓰는 조합");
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
  const dark = UT.UI_THEMES.filter((t) => t.scheme === "dark"), light = UT.UI_THEMES.filter((t) => t.scheme === "light");
  for (const t of [...dark, ...light]) pairs(t.id, t.tokens);
  ok(n === 220, `고정 테마 네 개 조합 ${n}개 계산`);
  // VS Code 따라가기 — 기본 제공 테마 여덟 개(값은 VS Code 1.129.1 설치본의 테마 파일과 기본값에서 확인)로 CSS 와 같은 비율을 계산
  const M = UT.VSCODE_MIX, L = UT.VSCODE_MIX_LIGHT;
  const vsTokens = (e) => {
    const isLight = e.kind === "light";
    const tok = { side: e.side, bg: e.bg, fg: e.fg, link: e.link, acc: e.hc ? e.fg : e.btn, "acc-fg": e.hc ? e.bg : e.btnfg };
    for (const k of ["surface", "hover", "raised", "line", "line2"]) tok[k] = mix(e.fg, M[k], e.bg);
    tok.fg2 = mix(e.fg, isLight ? L.fg2 : M.fg2, e.bg); tok.fg3 = mix(e.fg, isLight ? L.fg3 : M.fg3, e.bg);
    const ink = isLight ? "#000000" : e.fg, pct = isLight ? L : M;
    tok.prog = mix(e.blue, pct.prog, ink); tok.act = mix(e.orange, pct.act, ink); tok.bad = mix(e.red, pct.bad, ink);
    for (const [k, c] of [["prog", e.blue], ["act", e.orange], ["bad", e.red]]) { tok[k + "-bg"] = mix(c, isLight ? L.tintBg : M.tintBg, e.bg); tok[k + "-line"] = mix(c, M.tintLine, e.bg); }
    return tok;
  };
  const EDITORS = {
    "Dark 2026": { kind: "dark", fg: "#bfbfbf", bg: "#121314", side: "#191a1b", link: "#48a0c7", btn: "#297aa0", btnfg: "#ffffff", blue: "#57a3f8", orange: "#cd861a", red: "#ef8773" },
    "Light 2026": { kind: "light", fg: "#202020", bg: "#ffffff", side: "#fafafd", link: "#0069cc", btn: "#0069cc", btnfg: "#ffffff", blue: "#1a5cff", orange: "#d18616", red: "#ad0707" },
    "Dark Modern": { kind: "dark", fg: "#cccccc", bg: "#1f1f1f", side: "#181818", link: "#4daafc", btn: "#0078d4", btnfg: "#ffffff", blue: "#3794ff", orange: "#d18616", red: "#f14c4c" },
    "Dark+": { kind: "dark", fg: "#cccccc", bg: "#1e1e1e", side: "#252526", link: "#3794ff", btn: "#0e639c", btnfg: "#ffffff", blue: "#3794ff", orange: "#d18616", red: "#f14c4c" },
    "Light Modern": { kind: "light", fg: "#3b3b3b", bg: "#ffffff", side: "#f8f8f8", link: "#005fb8", btn: "#005fb8", btnfg: "#ffffff", blue: "#1a85ff", orange: "#d18616", red: "#e51400" },
    "Light+": { kind: "light", fg: "#616161", bg: "#ffffff", side: "#f3f3f3", link: "#006ab1", btn: "#007acc", btnfg: "#ffffff", blue: "#1a85ff", orange: "#d18616", red: "#e51400" },
    "High Contrast": { kind: "dark", hc: true, fg: "#ffffff", bg: "#000000", side: "#000000", link: "#21a6ff", btn: "#000000", btnfg: "#ffffff", blue: "#3794ff", orange: "#d18616", red: "#f14c4c" },
    "High Contrast Light": { kind: "light", hc: true, fg: "#292929", bg: "#ffffff", side: "#ffffff", link: "#0f4a85", btn: "#0f4a85", btnfg: "#ffffff", blue: "#1a85ff", orange: "#d18616", red: "#e51400" },
  };
  const before = n;
  for (const [name, e] of Object.entries(EDITORS)) { const tok = vsTokens(e); pairs("VS Code " + name, tok); }
  ok(n - before === 440, `VS Code 기본 테마 여덟 조합 ${n - before}개 계산`);
  // 강조색 — 테마 글자 배경 위 링크·버튼
  for (const a of UT.UI_ACCENTS) {
    if (!a.dark || !a.light) continue;
    for (const t of [...dark, ...light]) {
      const v = t.scheme === "dark" ? a.dark : a.light, o = t.tokens;
      const acc = v.acc === "var(--u-fg)" ? o.fg : v.acc, link = v.link === "var(--u-fg)" ? o.fg : v.link;
      check(`${t.id}+${a.id}`, "버튼 글자", v.fg, acc);
      for (const s of ["bg", "surface", "hover"]) check(`${t.id}+${a.id}`, "링크/" + s, link, o[s]);
    }
    for (const [name, e] of Object.entries(EDITORS)) {
      const v = e.kind === "dark" ? a.dark : a.light, o = vsTokens(e);
      const acc = v.acc === "var(--u-fg)" ? o.fg : v.acc, link = v.link === "var(--u-fg)" ? o.fg : v.link;
      check(`VS Code ${name}+${a.id}`, "버튼 글자", v.fg, acc);
      for (const s of ["bg", "surface", "hover"]) check(`VS Code ${name}+${a.id}`, "링크/" + s, link, o[s]);
    }
  }
  for (const [k, c] of Object.entries(UT.VERDICT_CHIPS)) check("칩", k, c.fg, c.bg);
  ok(fails.length === 0, `전체 ${n}조합 최저 ${worst.toFixed(2)}:1 (${worstName})${fails.length ? " — 미달 " + fails.length + "건: " + fails.slice(0, 8).join(" | ") : ""}`);
  // CSS 쪽 비율이 위 계산 값과 같은지(값만 맞고 CSS 가 다른 일을 막는다)
  const css = UT.uiThemeCss();
  ok(css.includes(`--u-fg3:color-mix(in srgb,var(--cap-fg) ${M.fg3}%,var(--cap-bg))`) && css.includes(`--u-fg3:color-mix(in srgb,var(--cap-fg) ${L.fg3}%,var(--cap-bg))`), "보조 글자 비율이 CSS 에 그대로 실림");
  ok(css.includes(`--u-bad-bg:color-mix(in srgb,var(--cap-red) ${L.tintBg}%,var(--cap-bg))`) && css.includes(`--u-act:color-mix(in srgb,var(--cap-orange) ${L.act}%,#000)`) && css.includes(`--u-act:color-mix(in srgb,var(--cap-orange) ${M.act}%,var(--cap-fg))`), "상태 색 비율이 CSS 에 그대로 실림");
  ok(css.includes("body.vscode-light .app.t-vscode,body.vscode-high-contrast-light .app.t-vscode{"), "밝은·고대비 밝은 편집기 모두 밝은 쪽 값을 씀");
  ok(css.includes("body.vscode-high-contrast .app.t-vscode.a-default,body.vscode-high-contrast .thsw.t-vscode{--u-acc:var(--cap-fg);--u-acc-fg:var(--cap-bg)}"), "고대비 기본 강조색은 버튼을 글자색·바탕색으로 뒤집음(버튼 배경이 검정이어도 보임)");
  ok(!/body\.vscode-high-contrast \.app\.t-vscode\{[^}]*--u-acc:/.test(css) && css.includes("body.vscode-high-contrast .app.t-vscode{--u-acc0:var(--cap-fg)}"), "고대비에서도 고른 강조색이 이김(기본 강조색 규칙만 뒤집음)");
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
  ok(src.includes("@media (prefers-reduced-motion: reduce){.attnpulse{animation:none}}") && src.includes(".onboard.incomplete{animation:none}"), "움직임 줄이기 설정 유지");
}

console.log("[7] 옛 테마 잔재·글자 크기 다섯 단계");
{
  ok(!/\.app\.themed|--tAccA|--tWidget|function applyTheme|curTheme/.test(src), "옛 테마 CSS·스크립트 제거");
  ok(!/saveUiThemeExt|loadUiTheme\b/.test(src), "옛 저장·읽기 함수 제거");
  ok(src.indexOf("${uiThemeCss()}\n</style></head>") > 0, "새 규칙이 스타일 맨 끝(앞 규칙을 덮음)");
  const start = src.indexOf("this.htmlLang = uiLang;"), end = src.indexOf("export function activate(", start);
  ok(start > 0 && end > start, "대시보드 구간을 찾음");
  const dash = src.slice(start, end);
  const STEPS = new Set(["12", "13", "14", "20", "24"]);
  const sizes = [...dash.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g), ...dash.matchAll(/\.fontSize\s*=\s*"(\d+(?:\.\d+)?)px"/g), ...themeSrc.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => m[1]);
  const off = [...new Set(sizes.filter((x) => !STEPS.has(x)))];
  ok(sizes.length > 100 && off.length === 0, `글자 크기 ${sizes.length}곳이 다섯 단계 안${off.length ? " — 벗어남: " + off.join(",") : ""}`);
  ok(!/font-family:\s*['"]?(?!var\()[A-Z]/.test(themeSrc), "테마 규칙이 글꼴을 따로 지정하지 않음(시스템 글꼴 결정)");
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
