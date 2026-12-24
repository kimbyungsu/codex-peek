// 대시보드 실제 화면 사진 — 빌드된 확장(out/extension.js)을 가짜 VS Code 위에서 띄워 진짜 HTML·스크립트·상태로 렌더링한다.
// 집 폴더·작업 폴더를 임시 폴더로 바꾸고 외부 프로그램 실행을 막으므로 실제 설정·장부·Codex 세션에 닿지 않는다(개발용 · 배포 제외).
// 사용: node scripts/ui-preview.js --tab overview --theme graphite --editor dark --lang ko --w 1280 --h 900 --out shot.png [--fixture f.json] [--ws 작업폴더이름] [--scale 2] [--accent x --contrast high --density compact]
// 견본(fixture) = { contract, state, merge, afterTab, bridgeFiles } — state 는 칸을 통째로 바꾸고 merge 는 그 안의 값만 덧씌운다. bridgeFiles 는 임시 브릿지 홈에 미리 놓을 장부({상대경로: 글} · 글 안의 {{WS}} 는 작업 폴더로 바뀜). 장부로 넣으면 화면 숫자를 확장이 진짜로 계산한다.
const fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..");
const args = {}; for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const opt = { tab: args.tab || "overview", editor: args.editor || "dark", lang: args.lang || "ko", w: Number(args.w || 1280), h: Number(args.h || 900), out: args.out || path.join(os.tmpdir(), "ui-preview.png"), ws: args.ws || "에이전트 활용", scale: Number(args.scale || 1) };

const EDITOR = {
  dark: { cls: "vscode-dark", vars: { foreground: "#cccccc", "editor-background": "#1f1f1f", "sideBar-background": "#181818", "panel-border": "#2b2b2b", descriptionForeground: "#9d9d9d", "charts-blue": "#3794ff", "charts-orange": "#d18616", "charts-red": "#f14c4c", "charts-green": "#89d185", "charts-yellow": "#cca700", "charts-purple": "#b180d7", "button-background": "#0078d4", "button-foreground": "#ffffff", "textLink-foreground": "#4daafc" } },
  light: { cls: "vscode-light", vars: { foreground: "#3b3b3b", "editor-background": "#ffffff", "sideBar-background": "#f8f8f8", "panel-border": "#e5e5e5", descriptionForeground: "#3b3b3b", "charts-blue": "#1a85ff", "charts-orange": "#d18616", "charts-red": "#e51400", "charts-green": "#388a34", "charts-yellow": "#bf8803", "charts-purple": "#652d90", "button-background": "#005fb8", "button-foreground": "#ffffff", "textLink-foreground": "#005fb8" } },
  hc: { cls: "vscode-high-contrast", vars: { foreground: "#ffffff", "editor-background": "#000000", "sideBar-background": "#000000", "panel-border": "#6fc3df", descriptionForeground: "#ffffff", "charts-blue": "#3794ff", "charts-orange": "#d18616", "charts-red": "#f14c4c", "charts-green": "#89d185", "charts-yellow": "#cca700", "charts-purple": "#b180d7", "button-background": "#000000", "button-foreground": "#ffffff", "textLink-foreground": "#21a6ff" } },
  hclight: { cls: "vscode-high-contrast vscode-high-contrast-light", vars: { foreground: "#292929", "editor-background": "#ffffff", "sideBar-background": "#ffffff", "panel-border": "#0f4a85", descriptionForeground: "#292929", "charts-blue": "#1a85ff", "charts-orange": "#d18616", "charts-red": "#e51400", "charts-green": "#388a34", "charts-yellow": "#bf8803", "charts-purple": "#652d90", "button-background": "#0f4a85", "button-foreground": "#ffffff", "textLink-foreground": "#0f4a85" } },
};

// 1) 임시 집·작업 폴더
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-preview-"));
const home = path.join(tmp, "home"), bridge = path.join(home, ".codex-bridge"), ws = path.join(tmp, opt.ws);
fs.mkdirSync(bridge, { recursive: true }); fs.mkdirSync(ws, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) { const p = path.join(ROOT, "bridge", f); if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(bridge, f)); }
process.env.USERPROFILE = home; process.env.HOME = home; process.env.HOMEDRIVE = ""; process.env.HOMEPATH = home; process.env.CODEX_BRIDGE_HOME = bridge;
fs.writeFileSync(path.join(bridge, "language.json"), JSON.stringify({ lang: opt.lang }));
const prefs = {}; for (const k of ["theme", "accent", "contrast", "density"]) if (args[k]) prefs[k] = args[k];
if (Object.keys(prefs).length) fs.writeFileSync(path.join(bridge, "ui-theme.json"), JSON.stringify(prefs));

// 2) 가짜 vscode · 외부 실행 차단
let webviewHtml = "", onMessage = null; const posted = []; const commands = {};
const webview = { get html() { return webviewHtml; }, set html(v) { webviewHtml = v; }, cspSource: "'self'", postMessage(m) { posted.push(m); return Promise.resolve(true); }, onDidReceiveMessage(cb) { onMessage = cb; return { dispose() {} }; }, asWebviewUri: (u) => u };
const panel = { webview, reveal() {}, dispose() {}, onDidDispose() { return { dispose() {} }; }, onDidChangeViewState() { return { dispose() {} }; }, visible: true, active: true, viewColumn: 1 };
const uri = (p) => ({ fsPath: p, path: p, scheme: "file", toString: () => p });
const over = {
  "workspace.workspaceFolders": [{ uri: uri(ws), name: path.basename(ws), index: 0 }],
  "workspace.getConfiguration": () => ({ get: (k, d) => d, update: () => Promise.resolve(), has: () => false, inspect: () => undefined }),
  "workspace.getWorkspaceFolder": () => ({ uri: uri(ws), name: path.basename(ws), index: 0 }),
  "env.language": opt.lang, "env.appName": "Visual Studio Code", "env.appRoot": tmp, "env.uiKind": 1, "version": "1.129.1",
  "window.createWebviewPanel": () => panel,
  "window.state": { focused: false }, "window.activeTextEditor": undefined, "window.visibleTextEditors": [], "window.terminals": [],
  "window.showInformationMessage": () => Promise.resolve(undefined), "window.showWarningMessage": () => Promise.resolve(undefined), "window.showErrorMessage": () => Promise.resolve(undefined), "window.showQuickPick": () => Promise.resolve(undefined), "window.showInputBox": () => Promise.resolve(undefined),
  "commands.registerCommand": (id, cb) => { commands[id] = cb; return { dispose() {} }; },
  "commands.executeCommand": () => Promise.resolve(undefined), "commands.getCommands": () => Promise.resolve([]),
  "extensions.getExtension": () => undefined, "extensions.all": [],
  "Uri.file": uri, "Uri.joinPath": (b, ...p) => uri(path.join(b.fsPath, ...p)), "Uri.parse": (s) => uri(s),
  "ViewColumn": { Beside: -2, Active: -1, One: 1, Two: 2 }, "StatusBarAlignment": { Left: 1, Right: 2 }, "ConfigurationTarget": { Global: 1, Workspace: 2 },
};
function stub(name) {
  const f = function () {};
  return new Proxy(f, {
    get(t, k) {
      if (k === "then") return undefined;
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (typeof k === "symbol") return undefined;
      const full = name ? name + "." + k : k;
      if (Object.prototype.hasOwnProperty.call(over, full)) return over[full];
      return stub(full);
    },
    apply() { return stub(name + "()"); },
    construct() { return stub("new " + name); },
    set() { return true; },
  });
}
const vscodeStub = stub("");
const noProc = { status: 1, stdout: "", stderr: "", pid: 0, error: new Error("preview: 외부 실행 막음"), on() { return this; }, once() { return this; }, kill() {}, unref() {}, stdin: { write() {}, end() {} } };
const cpStub = Object.assign({}, require("child_process"), {
  spawn: () => Object.assign({}, noProc, { stdout: { on() {}, setEncoding() {} }, stderr: { on() {}, setEncoding() {} } }),
  spawnSync: () => noProc, execSync: () => { throw new Error("preview: 외부 실행 막음"); }, execFileSync: () => { throw new Error("preview: 외부 실행 막음"); },
  exec: (c, o, cb) => { const f = typeof o === "function" ? o : cb; if (f) f(new Error("preview: 외부 실행 막음"), "", ""); return noProc; },
  execFile: (c, a, o, cb) => { const f = [a, o, cb].find((x) => typeof x === "function"); if (f) f(new Error("preview: 외부 실행 막음"), "", ""); return noProc; },
  fork: () => noProc,
});
const loadOrig = Module._load;
Module._load = function (req, parent, isMain) { if (req === "vscode") return vscodeStub; if (req === "child_process") return cpStub; return loadOrig.call(this, req, parent, isMain); };
process.on("uncaughtException", (e) => { console.error("예외(무시):", e && e.message); });
process.on("unhandledRejection", () => {});

// 3) 프로젝트 설정(계약) — 주어지면 작업 폴더 계약 파일로 저장
const fixture = args.fixture ? JSON.parse(fs.readFileSync(args.fixture, "utf8")) : {};
if (fixture.contract) { try { const CL = require(path.join(bridge, "contract-lib.js")); const f = CL.contractFileFor(ws, opt.lang); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(fixture.contract)); } catch (e) { console.error("계약 준비 실패:", e.message); } }

for (const [rel, body] of Object.entries(fixture.bridgeFiles || {})) { const p = path.join(bridge, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, String(body).split("{{WS}}").join(ws.replace(/\\/g, "/"))); }

// 4) 확장 띄우기 → HTML·상태 받기
const ext = require(path.join(ROOT, "out", "extension.js"));
const ctx = { subscriptions: [], extensionUri: uri(ROOT), extensionPath: ROOT, extension: { packageJSON: { version: "preview" } }, globalState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, workspaceState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, globalStorageUri: uri(path.join(tmp, "gs")), storageUri: uri(path.join(tmp, "ws")), asAbsolutePath: (p) => path.join(ROOT, p), environmentVariableCollection: stub("evc") };
ext.activate(ctx);
if (!commands["codexBridge.openDashboard"]) { console.error("대시보드 명령 없음"); process.exit(2); }
commands["codexBridge.openDashboard"]();
if (!webviewHtml) { console.error("HTML 못 받음"); process.exit(2); }
if (onMessage) onMessage({ type: "ready", boot: true });
const dataMsg = posted.filter((m) => m && m.type === "data").pop();
if (!dataMsg) { console.error("상태 못 받음"); process.exit(2); }
const state = Object.assign({}, dataMsg.data, fixture.state || {});
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const mergeInto = (to, from) => { for (const [k, v] of Object.entries(from)) { if (isObj(v) && isObj(to[k])) mergeInto(to[k], v); else to[k] = v; } };
mergeInto(state, fixture.merge || {});
if (fixture.state && fixture.state.contract) state.contract = Object.assign({}, dataMsg.data.contract, fixture.state.contract);

// 5) 사진용 HTML — 스크립트는 진짜 그대로, vscode API 와 편집기 색만 끼운다
const ed = EDITOR[opt.editor] || EDITOR.dark;
const nonce = (webviewHtml.match(/nonce="([^"]+)"/) || [])[1] || "";
const rootVars = Object.entries(ed.vars).map(([k, v]) => `--vscode-${k}:${v}`).join(";") + `;--vscode-font-family:"Segoe UI","Malgun Gothic",sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:Consolas,monospace`;
let html = webviewHtml.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "");
html = html.replace("<head>", `<head><style>html{${rootVars}}*,*::before,*::after{transition:none!important}</style><script nonce="${nonce}">window.__errs=[];window.onerror=function(m,s,l){window.__errs.push(m+" @"+l);};window.acquireVsCodeApi=function(){return{postMessage:function(){},setState:function(){},getState:function(){return null;}};};</script>`);
html = html.replace("<body>", `<body class="${ed.cls}">`);
html = html.replace("</body>", `<script nonce="${nonce}">
window.__state=${JSON.stringify(state).replace(/<\//g, "<\\/")};
window.postMessage({type:"data",data:window.__state},"*");
setTimeout(function(){ var b=document.querySelector('.tabbtn[data-tab="${opt.tab}"]'); if(b) b.click();
  ${fixture.afterTab || ""}
  document.title="OK errs="+window.__errs.length+" "+window.__errs.slice(0,3).join(" | ")+" h="+document.documentElement.scrollHeight+" w="+document.documentElement.scrollWidth; },300);
</script></body>`);
const htmlFile = opt.out.replace(/\.png$/i, "") + ".html";
fs.writeFileSync(htmlFile, html);

// 6) Edge 로 찍기(실행 차단 전에 원본 사용)
const realCp = loadOrig.call(Module, "child_process", module, false);
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const prof = path.join(tmp, "prof");
const url = "file:///" + htmlFile.replace(/\\/g, "/");
const dump = realCp.spawnSync(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--lang=${opt.lang === "en" ? "en-US" : "ko-KR"}`, `--window-size=${opt.w},${opt.h}`, `--user-data-dir=${prof}`, "--virtual-time-budget=4000", "--dump-dom", url], { encoding: "utf8", maxBuffer: 1 << 28, timeout: 60000 });
const title = ((dump.stdout || "").match(/<title>([^<]*)<\/title>/) || [])[1] || "(제목 없음)";
realCp.spawnSync(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--lang=${opt.lang === "en" ? "en-US" : "ko-KR"}`, `--force-device-scale-factor=${opt.scale}`, `--window-size=${opt.w},${opt.h}`, `--user-data-dir=${prof}`, "--virtual-time-budget=4000", `--screenshot=${opt.out}`, url], { timeout: 60000 });
console.log(path.basename(opt.out), opt.tab, title.slice(0, 160), fs.existsSync(opt.out) ? "사진 " + fs.statSync(opt.out).size : "사진 없음");
if (args.keepState) fs.writeFileSync(args.keepState, JSON.stringify(state, null, 1));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(0);
