"use strict";
/* 확장이 적어 두는 'VS Code 위치' 기록과 설치기가 그것을 쓰는 길(D-2026-12-10-self-execute 조각 가).
 * 뿌리: 설치기는 VS Code 를 '지금 켜진 VS Code 가 셸에 심어 둔 값'이나 표준 자리에서 찾는다 — 폴더째 쓰는 VS Code 를 그 값이 없는 셸에서 돌리면 찾지 못해
 * 화면 쪽을 건너뛰고 사용자에게 'VS Code 안에서 다시 돌려 주세요'라고 넘겼다(2026-11-27 · 11-29). 그 위치는 확장이 이미 안다.
 * 기록의 두 가지를 다르게 쓴다: VS Code 의 위치 = VS Code 를 찾는 데 · 이 확장이 깔린 폴더 = 마지막으로 켜졌던 설치본도 같은 판으로 맞추는 데(그 폴더로 VS Code 명령을 이끌지는 않는다).
 * 여기서 보는 것: ① 확장 쪽 순수 함수 ② 확장이 켜질 때 적는 함수(산출물에서 뽑아 임시 폴더에서 실행) ③ 설치기가 읽고 · 후보로 넣고 · 고르는 함수
 * ④ 확장을 넣을 폴더는 VS Code 명령이 스스로 정하는 것 · 홈의 자리를 제품 정보로 가리는 것 · 마지막으로 켜졌던 설치본도 맞추는 것 · 설치본을 찾을 때 읽지 못함과 없음을 가르는 것
 * ⑤ code 를 부르는 두 방식(있는 파일의 경로는 환경 값에 실어 · 그 밖의 글은 종전 그대로) ⑥ 그 값이 하나도 없는 셸에서 설치기를 실제로 띄운 미리보기 ⑦ 그 기록이 설치 파일에 실리지 않는 것.
 * 경로를 다루는 순수 함수의 시험은 운영체제 인자에 맞는 경로 규칙(path.win32 · path.posix)으로 견준다 — 어느 운영체제에서 돌려도 같은 결과여야 한다.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const INSTALL = path.join(ROOT, "install.js");
const H = require(path.join(ROOT, "out", "vscode-host.js"));
const I = require(INSTALL);
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
const instSrc = fs.readFileSync(INSTALL, "utf8");
const META = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

let pass = 0, fail = 0;
// 이 PC 에 깔린 VS Code 를 떼어 낼 수 없는 환경(hostBusy — 아래에서 정한다)에서는, 그것을 떼어 낸 환경을 전제하는 묶음(needsBareHost)의 시험을 돌리지 않고 그렇게 알린다(구현 검증 6 · 7회차)
let needsBareHost = false, hostBusy = false;
const ok = (c, m) => { if (needsBareHost && hostBusy) { console.log("  · (건너뜀) 이 PC 의 표준 자리나 PATH 에 있는 VS Code 를 떼어 낼 수 없어 돌리지 않음: " + m.slice(0, 60)); return; } if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const isWin = process.platform === "win32";
const bin = isWin ? "code.cmd" : "code";
const sameP = (a, b) => (isWin ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);
const fwd = (p) => String(p).replace(/\\/g, "/");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cb_host_"));
// 가짜 VS Code 한 벌: <root>/bin/code(.cmd) 가 버전을 찍는다(설치기는 --version 이 되는지로 '쓸 수 있는 code'인지 가린다). log = 받은 환경 값(VSCODE_EXTENSIONS)과 인자를 calls.log 에 한 줄씩 적는다([값] 인자…)
// product = 프로그램 폴더의 제품 정보에 적을 자료 폴더 이름(주지 않으면 제품 정보 파일을 만들지 않는다)
const mkVscode = (name, works = true, log = false, product = null) => {
  const root = path.join(tmp, name);
  fs.mkdirSync(path.join(root, "bin"), { recursive: true });
  fs.mkdirSync(path.join(root, "resources", "app"), { recursive: true });
  fs.mkdirSync(path.join(root, "data", "extensions"), { recursive: true });
  if (product) fs.writeFileSync(path.join(root, "resources", "app", "product.json"), JSON.stringify({ nameShort: "Code", dataFolderName: product }));
  const cli = path.join(root, "bin", bin);
  if (works) {
    const body = isWin
      ? "@echo off\r\n" + (log ? ">>\"%~dp0calls.log\" echo [%VSCODE_EXTENSIONS%] %*\r\n" : "") + "if \"%~1\"==\"--version\" echo 1.0.0\r\nexit /b 0\r\n"
      : "#!/bin/sh\n" + (log ? "echo \"[$VSCODE_EXTENSIONS] $*\" >> \"$(dirname \"$0\")/calls.log\"\n" : "") + "if [ \"$1\" = \"--version\" ]; then echo 1.0.0; fi\nexit 0\n";
    fs.writeFileSync(cli, body);
    if (!isWin) fs.chmodSync(cli, 0o755);
  }
  return { root, cli, exec: path.join(root, isWin ? "Code.exe" : "code"), appRoot: path.join(root, "resources", "app"), extRoot: path.join(root, "data", "extensions"), calls: path.join(root, "bin", "calls.log") };
};
const ID = "kimbyungsu.codex-bridge";
const REAL_ID = META.publisher + "." + META.name, REAL_VER = String(META.version);
const recOf = (v, extRoot, ver = "0.1.110") => ({ execPath: v.exec, appRoot: v.appRoot, extensionPath: path.join(extRoot || v.extRoot, ID + "-" + ver), extensionId: ID, version: ver });
// 이 PC 에 깔린 VS Code 를 시험이 물려받지 않게 한다(구현 검증 6회차: 표준 자리에 VS Code 가 깔린 PC 에서는 설치기가 옳게 그 표준 자리의 것을 고르는데, 시험은 '적어 둔 위치'를 기대해 실패했다).
// Windows 는 표준 자리를 환경 값으로 정하므로 그 값을 빈 폴더로 돌린다. 그 밖의 운영체제는 표준 자리가 고정된 경로라 돌릴 수 없다(그때는 hostBusy).
const noStd = path.join(tmp, "no-std"); fs.mkdirSync(noStd, { recursive: true });
const STD_KEYS = ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"];
// 켜진 VS Code 를 알려 주는 값이 하나도 없는 셸(실사고의 PowerShell 과 같은 꼴)
const bareEnv = (extra) => {
  const e = { ...process.env };
  for (const k of ["CODE_CLI", "VSCODE_CWD", "VSCODE_GIT_ASKPASS_NODE", "CLAUDE_CODE_EXECPATH", "CODEX_BRIDGE_EXTENSIONS_DIR", "VSCODE_PORTABLE", "VSCODE_EXTENSIONS", "CODEX_BRIDGE_CODE_CLI", "CODEX_BRIDGE_VSIX"]) delete e[k];
  if (isWin) {
    for (const k of Object.keys(e)) if (STD_KEYS.some((s) => s.toLowerCase() === k.toLowerCase())) delete e[k];
    for (const s of STD_KEYS) e[s] = noStd;
  }
  return Object.assign(e, extra || {});
};
// 이 시험 프로세스의 환경 값을 잠깐 바꿔 놓고 돌린다(undefined = 지운다) — 끝나면 되돌린다
const withEnv = (vars, fn) => {
  const had = {};
  for (const k of Object.keys(vars)) { had[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally { for (const k of Object.keys(had)) { if (had[k] === undefined) delete process.env[k]; else process.env[k] = had[k]; } }
};
const CLEAN = { VSCODE_EXTENSIONS: undefined, CODEX_BRIDGE_CODE_CLI: undefined, CODEX_BRIDGE_VSIX: undefined, CODEX_BRIDGE_EXTENSIONS_DIR: undefined };
const readLog = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split(/\r?\n/).filter(Boolean) : []);
const sysPath = isWin ? String(process.env.SystemRoot || "C:\\Windows") + "\\System32" : "/usr/bin:/bin";
const emptyBin = path.join(tmp, "emptybin"); fs.mkdirSync(emptyBin, { recursive: true });
const noCodePath = emptyBin + path.delimiter + sysPath;
// 설치기를 실제로 띄우는 시험에는 이 PC 의 PATH 가 필요하다(node 등) — 그 가운데 code 명령이 든 폴더만 뺀다(Windows: VS Code 의 bin 폴더에는 그 명령뿐이다 · 항목은 설치기가 읽는 방식대로
// 앞뒤 빈칸과 따옴표를 떼고 본다 — 구현 검증 7회차: 따옴표로 감싼 항목을 시험만 알아보지 못했다). 떼어 냈는지는 설치기 자신의 찾기 함수로 판정한다.
const normPathItem = (d) => String(d || "").trim().replace(/^"|"$/g, "");
const hasCode = (dir) => { try { return fs.readdirSync(normPathItem(dir)).some((n) => /^code(\.(cmd|exe|bat|com))?$/i.test(n)); } catch { return false; } };
const pcPath = String(process.env.PATH || process.env.Path || "").split(path.delimiter).filter((d) => normPathItem(d));
const restPath = (isWin ? pcPath.filter((d) => !hasCode(d)) : pcPath).join(path.delimiter);
hostBusy = I.standardCodeClis(bareEnv()).some((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || !!I.resolveCommandOnPath("code", { PATH: noCodePath + path.delimiter + restPath, PATHEXT: process.env.PATHEXT }, process.platform, ROOT);
const putExt = (dir, id = ID, ver = "0.1.110") => { const [pub, nm] = id.split("."); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ publisher: pub, name: nm, version: ver })); };
const boom = (code) => { const e = new Error(code); e.code = code; return e; };
const fsWith = (over) => Object.assign({}, fs, over);
// 셸이 환경 값으로 바꿔 읽는 꼴의 이름(Windows = 퍼센트로 둘러싼 이름 · 그 밖 = 달러 이름) — 그 이름의 환경 값을 정해 둔 채로 돌린다
const oddName = (n) => (isWin ? "%" + n + "%" : "$" + n);
// 가짜 code 가 받은 설치 인자의 꼴(Windows 의 대본은 따옴표째 적고 · 그 밖의 대본은 따옴표가 풀린 글을 적는다)
const gotVsix = (p) => (isWin ? "\"" + p + "\"" : p);

console.log("[1] 확장 쪽 — 적을 내용(순수 함수)");
{
  const r = H.buildHostRecord({ execPath: " C:/v/Code.exe ", appRoot: "C:/v/resources/app", extensionPath: "C:/v/data/extensions/x", extensionId: ID, version: "0.1.110" });
  ok(r && r.schema === "vscode-host-v1" && r.execPath === "C:/v/Code.exe" && r.appRoot === "C:/v/resources/app" && r.extensionPath === "C:/v/data/extensions/x" && r.extensionId === ID && r.version === "0.1.110", "★실행 파일 · 프로그램 폴더 · 확장 폴더 · 이름 · 버전을 그대로 적음(앞뒤 빈칸은 떼어 냄)");
  ok(H.buildHostRecord({ execPath: "", appRoot: "", extensionPath: "p", extensionId: ID }) === null, "위치를 하나도 모르면 적지 않음(쓸모없는 기록을 남기지 않음)");
  ok(H.buildHostRecord({ execPath: "e", extensionPath: "", extensionId: ID }) === null && H.buildHostRecord({ execPath: "e", extensionPath: "p", extensionId: "" }) === null, "확장 폴더나 확장 이름을 모르면 적지 않음");
  ok(!!H.buildHostRecord({ appRoot: "a", extensionPath: "p", extensionId: ID }) && !!H.buildHostRecord({ execPath: "e", extensionPath: "p", extensionId: ID }), "실행 파일과 프로그램 폴더 가운데 하나만 알아도 적음");
  const text = H.hostRecordText(r, "2026-12-10T00:00:00.000Z");
  ok(H.sameHostRecord(text, r) && H.sameHostRecord(H.hostRecordText(r, "2027-01-01T00:00:00.000Z"), r), "★적은 시각만 다르면 같은 기록으로 봄(켜질 때마다 고쳐 쓰지 않게)");
  ok(!H.sameHostRecord(text, Object.assign({}, r, { extensionPath: "C:/other" })) && !H.sameHostRecord(text, Object.assign({}, r, { version: "0.1.111" })) && !H.sameHostRecord(text, Object.assign({}, r, { execPath: "C:/w/Code.exe" })) && !H.sameHostRecord(text, Object.assign({}, r, { appRoot: "C:/w/app" })) && !H.sameHostRecord(text, Object.assign({}, r, { extensionId: "someone.else" })), "위치나 이름이나 버전이 하나라도 다르면 다른 기록");
  ok(!H.sameHostRecord("", r) && !H.sameHostRecord(null, r) && !H.sameHostRecord("{깨짐", r) && !H.sameHostRecord("[]", r), "없거나 읽히지 않는 글은 같은 기록이 아님(다시 쓴다)");
  ok(JSON.parse(text).ts === "2026-12-10T00:00:00.000Z" && /\n$/.test(text), "파일에 쓰는 글에는 적은 시각이 붙음(끝은 줄바꿈)");
}

console.log("[2] (실행) 확장이 켜질 때 적는 함수 — 산출물에서 뽑아 임시 폴더에서 돌림");
{
  const pick = (name) => { const b = outSrc.indexOf("function " + name + "("); const e = outSrc.indexOf("\nfunction ", b + 10); if (b < 0 || e < 0) throw new Error("함수를 찾지 못함: " + name); return outSrc.slice(b, e); };
  const home = path.join(tmp, "home2", ".codex-bridge");
  const st = { writes: 0, failWrite: false };
  const fn = new Function("fs", "path", "vscode_host_1", "BRIDGE_DIR", "readTextSafe", "atomicWrite", pick("syncVscodeHost") + "\nreturn syncVscodeHost;")(
    fs, path, H, home,
    (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } },
    (f, data) => { if (st.failWrite) return false; st.writes++; fs.writeFileSync(f, data); return true; });
  const file = path.join(home, "vscode-host.json");
  const host = { execPath: "C:/v/Code.exe", appRoot: "C:/v/resources/app", extensionPath: "C:/v/data/extensions/" + ID + "-0.1.110", extensionId: ID, version: "0.1.110" };
  const r0 = fn({ execPath: "", appRoot: "", extensionPath: "p", extensionId: ID });
  ok(r0 === false && st.writes === 0 && !fs.existsSync(file), "적을 것이 없으면(위치를 모름) 기록 파일을 만들지 않음");
  const r1 = fn(host);
  const t1 = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  ok(r1 === true && st.writes === 1 && JSON.parse(t1).execPath === host.execPath && JSON.parse(t1).extensionPath === host.extensionPath && JSON.parse(t1).schema === "vscode-host-v1", "★★처음 켜지면 일하는 쪽 폴더에 위치 기록을 씀(폴더가 없으면 만들고)");
  const r2 = fn(host);
  ok(r2 === false && st.writes === 1 && fs.readFileSync(file, "utf8") === t1, "★같은 내용이면 다시 쓰지 않음(파일 그대로)");
  const r3 = fn(Object.assign({}, host, { version: "0.1.111", extensionPath: "C:/v/data/extensions/" + ID + "-0.1.111" }));
  ok(r3 === true && st.writes === 2 && JSON.parse(fs.readFileSync(file, "utf8")).version === "0.1.111", "버전이나 확장 폴더가 바뀌면 고쳐 씀(업데이트 뒤의 켜짐)");
  const before = fs.readFileSync(file, "utf8");
  ok(fn({ execPath: "", appRoot: "", extensionPath: "p", extensionId: ID }) === false && fs.readFileSync(file, "utf8") === before, "적을 것이 없으면 있던 기록을 건드리지 않음");
  st.failWrite = true;
  let threw = false, r5 = null;
  try { r5 = fn(Object.assign({}, host, { version: "0.1.112" })); } catch { threw = true; }
  ok(!threw && r5 === false && fs.readFileSync(file, "utf8") === before, "쓰지 못해도 예외를 내지 않음(확장 켜짐을 막지 않는다 — 있던 기록 그대로)");
  ok(/if \(context\.extensionMode === vscode\.ExtensionMode\.Production\)\s+syncVscodeHost\(\{ execPath: process\.execPath, appRoot: vscode\.env\.appRoot, extensionPath: context\.extensionPath, extensionId: context\.extension\.id,/.test(outSrc) && (outSrc.match(/syncVscodeHost\(\{/g) || []).length === 1, "★배선: 정식으로 설치돼 켜진 경우에만 적음 — 개발 모드(작업 사본을 띄운 창)와 시험 모드에서는 부르지 않는다(부르는 곳은 이 한 곳)");
}

console.log("[3] 설치기 — 기록을 읽는 함수(온전한 경로만 받는다)");
{
  const d = path.join(tmp, "read"); fs.mkdirSync(d, { recursive: true });
  const put = (o) => fs.writeFileSync(path.join(d, "vscode-host.json"), typeof o === "string" ? o : JSON.stringify(o));
  const good = { schema: "vscode-host-v1", execPath: "C:\\v\\Code.exe", appRoot: "C:\\v\\resources\\app", extensionPath: "C:\\v\\data\\extensions\\" + ID + "-0.1.110", extensionId: ID, version: "0.1.110", ts: "t" };
  put(good);
  const r = I.readVscodeHost(d, "win32");
  ok(r && r.execPath === good.execPath && r.appRoot === good.appRoot && r.extensionPath === good.extensionPath && r.extensionId === ID && r.version === "0.1.110", "★확장이 쓴 기록을 그대로 읽음");
  ok(I.readVscodeHost(path.join(tmp, "nope"), "win32") === null, "기록이 없으면 null(종전의 다른 후보로 간다)");
  put("{깨짐"); ok(I.readVscodeHost(d, "win32") === null, "깨진 기록은 없는 것과 같음");
  put(Object.assign({}, good, { schema: "other-v9" })); ok(I.readVscodeHost(d, "win32") === null, "다른 종류의 기록은 받지 않음");
  put(Object.assign({}, good, { execPath: "", appRoot: "" })); ok(I.readVscodeHost(d, "win32") === null, "위치가 하나도 없는 기록은 받지 않음");
  put(Object.assign({}, good, { extensionPath: 7 })); ok(I.readVscodeHost(d, "win32") === null, "확장 폴더가 글자가 아닌 기록은 받지 않음");
  put(Object.assign({}, good, { extensionId: "" })); ok(I.readVscodeHost(d, "win32") === null, "누구의 기록인지 모르는 것은 받지 않음");
  // 상대 경로나 드라이브가 빠진 경로는 지금 폴더(지금 드라이브)에 따라 다른 파일을 가리킨다 — 하나라도 그러면 기록 전체를 받지 않는다
  const bad = [{ execPath: "Code.exe", appRoot: "" }, { execPath: "bin\\Code.exe" }, { execPath: "\\v\\Code.exe" }, { execPath: "C:Code.exe" }, { appRoot: "resources\\app" }, { extensionPath: "data\\extensions\\" + ID + "-0.1.110" }, { extensionPath: ID + "-0.1.110" }];
  ok(bad.every((b) => { put(Object.assign({}, good, b)); return I.readVscodeHost(d, "win32") === null; }), "★★상대 경로나 드라이브가 빠진 경로가 하나라도 적힌 기록은 받지 않음(Windows — 실행 파일 · 프로그램 폴더 · 확장 폴더 모두)");
  const goodPosix = { schema: "vscode-host-v1", execPath: "/usr/share/code/code", appRoot: "/usr/share/code/resources/app", extensionPath: "/home/u/.vscode/extensions/" + ID + "-0.1.110", extensionId: ID, version: "0.1.110" };
  put(goodPosix);
  const rp = I.readVscodeHost(d, "linux");
  const badPosix = [{ execPath: "code", appRoot: "" }, { execPath: "./code" }, { appRoot: "resources/app" }, { extensionPath: "extensions/" + ID + "-0.1.110" }];
  ok(rp && rp.execPath === goodPosix.execPath && badPosix.every((b) => { put(Object.assign({}, goodPosix, b)); return I.readVscodeHost(d, "linux") === null; }), "★그 밖의 운영체제에서도 같음(루트부터 적힌 경로만)");
  put(Object.assign({}, good, { execPath: "", appRoot: "C:\\v\\resources\\app" })); ok(!!I.readVscodeHost(d, "win32"), "실행 파일이 비어 있어도 프로그램 폴더가 온전하면 받음(빈 값은 경로 검사 대상이 아님)");
  // 구현 검증 3회차의 입력: 퍼센트 하나가 든 멀쩡한 경로 · 그 밖에 셸이 따로 읽는 글자가 든 경로 — 글자로 거르지 않는다(있는 파일의 경로는 환경 값에 실어 부른다 — [7])
  put(Object.assign({}, good, { execPath: "D:\\100% VS Code\\Code.exe", appRoot: "D:\\100% VS Code\\resources\\app" }));
  const rPct = I.readVscodeHost(d, "win32");
  put(Object.assign({}, good, { execPath: "D:\\vs %NAME% x\\Code.exe", appRoot: "" }));
  const rPct2 = I.readVscodeHost(d, "win32");
  put(Object.assign({}, goodPosix, { execPath: "/opt/vs $NAME x/code", appRoot: "" }));
  const rDol = I.readVscodeHost(d, "linux");
  ok(rPct && rPct.execPath === "D:\\100% VS Code\\Code.exe" && !!rPct2 && !!rDol, "★★퍼센트나 달러가 든 경로의 기록도 받음(구현 검증 3회차: 퍼센트 하나만 있어도 기록 전체를 버려 VS Code 를 찾지 못했다)");
  ok(I.isFullPath("C:\\a", "win32") && I.isFullPath("c:/a", "win32") && I.isFullPath("\\\\srv\\share\\a", "win32") && !I.isFullPath("a\\b", "win32") && !I.isFullPath("\\a", "win32") && !I.isFullPath("C:a", "win32") && !I.isFullPath("", "win32") && I.isFullPath("/a", "linux") && !I.isFullPath("a/b", "linux") && !I.isFullPath("C:\\a", "linux"), "온전한 경로의 뜻: Windows 는 드라이브 글자나 네트워크 자리부터 · 그 밖은 루트부터");
  ok(I.VSCODE_HOST_FILE === H.VSCODE_HOST_FILE && H.VSCODE_HOST_SCHEMA === "vscode-host-v1" && /o\.schema !== "vscode-host-v1"/.test(instSrc), "쓰는 쪽과 읽는 쪽의 파일 이름 · 꼴 이름이 같음");
}

console.log("[4] 설치기 — 기록에서 code 후보를 유도하고 순서에 넣음(운영체제 인자의 경로 규칙으로)");
{
  const W = path.win32, X = path.posix;
  const w = I.recordedCodeClis({ execPath: "C:\\v\\Code.exe", appRoot: "C:\\v\\resources\\app", extensionPath: "p", extensionId: ID }, "win32");
  ok(w.length >= 1 && w.every((c) => /code\.cmd$/.test(c)) && w.includes(W.join("C:\\v", "bin", "code.cmd")), "Windows: 실행 파일 옆의 bin\\code.cmd");
  const l = I.recordedCodeClis({ execPath: "/usr/share/code/code", appRoot: "/usr/share/code/resources/app", extensionPath: "p", extensionId: ID }, "linux");
  ok(l.includes(X.join("/usr/share/code", "bin", "code")) && l.every((c) => !/\\/.test(c)), "Linux: 실행 파일 옆의 bin/code");
  const m = I.recordedCodeClis({ execPath: "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)", appRoot: "/Applications/Visual Studio Code.app/Contents/Resources/app", extensionPath: "p", extensionId: ID }, "darwin");
  ok(m.includes(X.join("/Applications/Visual Studio Code.app/Contents/Resources/app", "bin", "code")), "macOS: 프로그램 폴더 안의 bin/code");
  ok(I.recordedCodeClis(null).length === 0 && I.recordedCodeClis({ execPath: "", appRoot: "" }).length === 0, "기록이 없으면 후보도 없음");
  const onlyExec = I.recordedCodeClis({ execPath: "C:\\v\\Code.exe", appRoot: "", extensionPath: "p", extensionId: ID }, "win32");
  ok(onlyExec.length === 1 && onlyExec[0] === W.join("C:\\v", "bin", "code.cmd"), "실행 파일만 아는 기록: 그 옆의 bin 을 후보로 냄(프로그램 폴더에서 유도한 후보에 기대지 않는다)");
  const onlyApp = I.recordedCodeClis({ execPath: "", appRoot: "/opt/v/resources/app", extensionPath: "p", extensionId: ID }, "linux");
  ok(onlyApp.includes(X.join("/opt/v", "bin", "code")), "프로그램 폴더만 아는 기록: 두 단계 위의 bin 을 후보로 냄");
  const sig = mkVscode("sig"), rec = mkVscode("rec");
  const envP = { VSCODE_CWD: sig.root };                 // 순서를 만든 것과 같은 환경으로 표준 자리를 구한다(다른 환경으로 구하면 견주는 후보가 그 순서에 없을 수 있다 — 구현 검증 2회차의 보완)
  const pri = I.codeCliPriority(envP, recOf(rec));
  const iSig = pri.indexOf(path.join(sig.root, "bin", bin)), iRec = pri.indexOf(path.join(rec.root, "bin", bin)), iPath = pri.indexOf("code");
  const std = I.standardCodeClis(envP);
  ok(iSig >= 0 && iPath > iSig && iRec > iPath && std.length > 0 && std.every((c) => pri.indexOf(c) > iPath && pri.indexOf(c) < iRec), "★★순서: 지금 켜진 VS Code 의 신호 → PATH 의 code → 표준 설치 자리 → 확장이 적어 둔 위치(같은 환경으로 구한 표준 자리 모두가 그 사이에 있음)");
  const legacyOrder = I.codeCliPriority(envP);
  ok(JSON.stringify(pri.slice(0, legacyOrder.length)) === JSON.stringify(legacyOrder) && pri.slice(legacyOrder.length).every((c) => I.recordedCodeClis(recOf(rec)).includes(c)) && pri.length > legacyOrder.length, "★★적어 둔 위치는 종전 후보 전부의 뒤에 덧붙음 — 종전 후보의 순서는 글자 그대로다(종전 후보로 VS Code 를 찾던 셸에서는 이 조각을 넣기 전과 같은 VS Code 를 고른다 · 구현 검증 4회차)");
  ok(JSON.stringify(I.codeCliPriority({ VSCODE_CWD: sig.root })) === JSON.stringify(I.codeCliPriority({ VSCODE_CWD: sig.root }, null)) && I.codeCliPriority({ VSCODE_CWD: sig.root }).indexOf(path.join(rec.root, "bin", bin)) < 0, "기록을 주지 않으면 종전 순서 그대로");
}

needsBareHost = true;
console.log("[5] (실행) 설치기 — 값이 하나도 없는 셸에서 적어 둔 위치로 VS Code 를 고름");
{
  const rec = mkVscode("pick-rec"), other = mkVscode("pick-path"), gone = mkVscode("pick-gone", false), sig = mkVscode("pick-sig");
  const d1 = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath }), recOf(rec));
  ok(d1.cli && sameP(d1.cli, fs.realpathSync(rec.cli)) && d1.source === "record", "★★켜진 VS Code 를 알려 주는 값도 PATH 의 code 도 없는 셸에서, 확장이 적어 둔 위치의 code 를 고름(실사고의 꼴 — 종전에는 못 찾아 화면 쪽을 건너뜀 · 고른 길 = 기록)");
  const pathWithCode = path.dirname(other.cli) + path.delimiter + sysPath;
  const d2 = I.resolveCodeCliDetail(bareEnv({ PATH: pathWithCode, Path: pathWithCode }), recOf(rec));
  ok(d2.cli && sameP(d2.cli, fs.realpathSync(other.cli)) && d2.source === "path", "★★PATH 에 code 가 있으면 종전대로 그것을 고름 — 적어 둔 위치가 있어도(이 조각을 넣기 전과 같은 VS Code · 적어 둔 위치는 종전 후보가 하나도 맞지 않을 때에만 쓴다 · 구현 검증 4회차)");
  const d3 = I.resolveCodeCliDetail(bareEnv({ PATH: pathWithCode, Path: pathWithCode }), recOf(gone));
  ok(d3.cli && sameP(d3.cli, fs.realpathSync(other.cli)) && d3.source === "path", "★적어 둔 위치가 낡았어도(그 자리에 code 가 없음) PATH 에 code 가 있으면 그것을 고름 — 고른 길 = PATH(PATH 가 먼저라 낡은 기록의 자리는 보지도 않는다)");
  const d4 = I.resolveCodeCliDetail(bareEnv({ PATH: pathWithCode, Path: pathWithCode, VSCODE_CWD: sig.root }), recOf(rec));
  ok(d4.cli && sameP(d4.cli, fs.realpathSync(sig.cli)) && d4.source === "signal", "지금 켜진 VS Code 의 신호가 있으면 그것이 먼저(종전 그대로 · 고른 길 = 신호)");
  const d4b = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath, VSCODE_CWD: rec.root }), recOf(rec));
  ok(d4b.cli && sameP(d4b.cli, fs.realpathSync(rec.cli)) && d4b.source === "signal", "신호와 기록이 같은 VS Code 를 가리키면 고른 길은 신호(앞선 길)로 친다");
  const d4c = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath, VSCODE_CWD: path.join(tmp, "gone-signal") }), recOf(rec));
  ok(d4c.cli && sameP(d4c.cli, fs.realpathSync(rec.cli)) && d4c.source === "record", "★신호 값이 있지만 낡았으면(그 자리에 code 가 없음) 기록으로 고르고, 고른 길 = 기록");
  const d5 = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath, CODE_CLI: other.cli }), recOf(rec));
  ok(d5.cli && sameP(d5.cli, fs.realpathSync(other.cli)) && d5.source === "explicit", "사용자가 CODE_CLI 로 직접 정했으면 그것만 봄(적어 둔 위치를 섞지 않음 — 종전 그대로)");
  const d5b = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath, CODE_CLI: rec.cli }), recOf(rec));
  ok(d5b.cli && sameP(d5b.cli, fs.realpathSync(rec.cli)) && d5b.source === "explicit", "★직접 정한 것이 기록과 같은 파일이어도 고른 길은 '직접 정함'(기록으로 골랐다고 하지 않는다)");
  const d6 = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath, CODE_CLI: path.join(tmp, "no-such-code") }), recOf(rec));
  ok(d6.cli === null && d6.source === null, "직접 정한 CODE_CLI 가 돌지 않으면 못 찾은 것(적어 둔 위치로 넘어가지 않음 — 시험과 사용자의 명시를 존중)");
  ok(I.resolveCodeCli(bareEnv({ PATH: noCodePath, Path: noCodePath }), recOf(rec)) === d1.cli && I.resolveCodeCli(bareEnv({ PATH: noCodePath, Path: noCodePath, CODE_CLI: path.join(tmp, "no-such-code") }), recOf(rec)) === null, "종전 이름의 함수는 같은 고르기의 명령만 돌려줌");
  const d7 = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath }), Object.assign(recOf(rec), { appRoot: "" }));
  ok(d7.cli && sameP(d7.cli, fs.realpathSync(rec.cli)), "프로그램 폴더를 모르는 기록(실행 파일만 적힘)으로도 그 VS Code 를 고름");
}

needsBareHost = false;
console.log("[6] 설치기 — 확장을 넣을 폴더는 VS Code 명령이 스스로 정함 · 홈의 자리는 제품 정보로 가림 · 마지막으로 켜졌던 설치본도 같은 판으로 맞춤 · 읽지 못함과 없음을 가름");
{
  const rec = mkVscode("root-rec", true, true);
  const homeDir = path.join(tmp, "home6");
  const vsix = path.join(tmp, "x6.vsix"); fs.writeFileSync(vsix, "x");
  // (실행) 받은 환경 값을 적는 가짜 code 로 목록 조회와 설치를 돌린다 — 설치기는 VS Code 의 확장 폴더 환경 값을 스스로 넣지 않는다
  const a = withEnv(CLEAN, () => I.installVsixWithCli(rec.cli, vsix, ID, "0.1.110", cp.spawnSync));
  const la = readLog(rec.calls);
  ok(a.kind === "installed" && la.length === 2 && la[0] === "[] --list-extensions --show-versions" && la[1] === "[] --install-extension " + gotVsix(isWin ? fwd(vsix) : vsix) + " --force", "★★(실행) 설치기는 목록 조회와 설치에서 VS Code 의 확장 폴더를 정해 주지 않음 — 그 VS Code 명령이 스스로 정한다(구현 검증 3회차: 옛 기록의 폴더를 넣어, 폴더째 쓰는 방식으로 바꾼 VS Code 의 지금 폴더가 비어 있었다 · 받은 인자도 글자 그대로)");
  fs.writeFileSync(rec.calls, "");
  const shellDir = path.join(tmp, "shell-ext-dir"); fs.mkdirSync(shellDir, { recursive: true });
  const b = withEnv(Object.assign({}, CLEAN, { VSCODE_EXTENSIONS: shellDir }), () => I.installVsixWithCli(rec.cli, vsix, ID, "0.1.110", cp.spawnSync));
  const lb = readLog(rec.calls);
  ok(b.kind === "installed" && lb.length === 2 && lb.every((l) => l.startsWith("[" + shellDir + "] ")), "★(실행) 지금 셸이 VS Code 의 확장 폴더를 정해 두었으면 그 값이 그대로 전해짐(설치기가 덮지 않는다 — 구현 검증 2회차의 입력)");
  // 설치본을 찾을 후보: 고른 명령에서 유도한 자리와 홈의 자리 — 홈의 자리는 그 VS Code 의 제품 정보로 가린다
  const stable = mkVscode(path.join("no-insiders", "Stable"), true, false, ".vscode");
  const rs = I.extensionRootCandidates(stable.cli, {}, homeDir);
  ok(rs.length === 2 && rs[0] === path.join(stable.root, "data", "extensions") && rs[1] === path.join(homeDir, ".vscode", "extensions"), "★★상위 폴더 이름에 insiders 가 든 자리의 일반판: 홈의 자리는 일반판의 것(구현 검증 4회차: 명령 경로 전체에서 그 글자를 찾아 Insiders 의 자리에서 설치본을 찾았다)");
  const bareStable = mkVscode(path.join("some-insiders-dir", "Plain"));
  ok(I.dataFolderNameFor(bareStable.cli) === ".vscode" && I.extensionRootCandidates(bareStable.cli, {}, homeDir)[1] === path.join(homeDir, ".vscode", "extensions"), "★제품 정보 파일이 없어도: 명령 파일의 이름과 프로그램 폴더의 이름으로만 가림(그 위의 폴더 이름은 보지 않는다)");
  const ins = mkVscode("ins-by-product", true, false, ".vscode-insiders"), oss = mkVscode("fork-by-product", true, false, ".vscode-oss");
  ok(I.dataFolderNameFor(ins.cli) === ".vscode-insiders" && I.dataFolderNameFor(oss.cli) === ".vscode-oss" && I.extensionRootCandidates(oss.cli, {}, homeDir)[1] === path.join(homeDir, ".vscode-oss", "extensions"), "제품 정보에 적힌 자료 폴더 이름을 그대로 씀(Insiders · 다른 이름을 쓰는 변종)");
  const insRoot = mkVscode("VS Code Insiders");
  ok(I.dataFolderNameFor(insRoot.cli) === ".vscode-insiders" && I.dataFolderNameFor(path.join(tmp, "x", "bin", isWin ? "code-insiders.cmd" : "code-insiders")) === ".vscode-insiders" && I.dataFolderNameFor(path.join(tmp, "x", "bin", bin)) === ".vscode", "제품 정보가 없을 때의 이름 가리기: 프로그램 폴더의 이름이나 명령 파일의 이름에 insiders 가 있으면 Insiders");
  const weird = mkVscode("weird-product", true, false, "../escape");
  ok(I.dataFolderNameFor(weird.cli) === ".vscode", "제품 정보의 그 이름이 쓸 수 없는 꼴이면 이름 가리기로 감(폴더 밖을 가리키는 글을 받지 않는다)");
  const prodFile = path.join(stable.root, "resources", "app", "product.json");
  let pr = 0;
  const unsureFs = fsWith({ readFileSync: (p, o) => { if (p === prodFile) { pr++; throw boom("EBUSY"); } return fs.readFileSync(p, o); } });
  const ru = I.extensionRootCandidates(stable.cli, {}, homeDir, unsureFs);
  const insUnread = mkVscode("ins-unread Insiders", true, false, ".vscode-oss");
  const insProd = path.join(insUnread.root, "resources", "app", "product.json");
  const unsureFs2 = fsWith({ readFileSync: (p, o) => { if (p === insProd) throw boom("EPERM"); return fs.readFileSync(p, o); } });
  ok(I.dataFolderNameFor(stable.cli, unsureFs) === ".vscode" && ru.length === 2 && ru[1] === path.join(homeDir, ".vscode", "extensions") && pr >= 5 && I.dataFolderNameFor(insUnread.cli, unsureFs2) === ".vscode-insiders" && I.dataFolderNameFor(insUnread.cli) === ".vscode-oss", "★제품 정보가 있는데 끝내 읽지 못하면 이름으로 가림 — 홈의 자리를 후보에서 빼지 않는다(종전에 되던 설치가 멈추지 않게 · 다섯 번 해 본 뒤)");
  const brokenProd = mkVscode("broken-product");
  fs.writeFileSync(path.join(brokenProd.root, "resources", "app", "product.json"), "{깨짐");
  ok(I.dataFolderNameFor(brokenProd.cli) === ".vscode", "제품 정보의 글이 깨져 있어도 이름으로 가림");
  const macLike = mkVscode("mac-like-app");            // macOS 의 꼴: 명령이 프로그램 폴더(app)의 bin 아래에 있고 제품 정보는 그 폴더 바로 아래에 있다
  fs.writeFileSync(path.join(macLike.root, "product.json"), JSON.stringify({ dataFolderName: ".vscode-insiders" }));
  ok(I.dataFolderNameFor(macLike.cli) === ".vscode-insiders", "제품 정보의 두 자리를 모두 봄(프로그램 폴더의 resources/app 아래 · 명령의 폴더 바로 위)");
  const roots = I.extensionRootCandidates(rec.cli, {}, homeDir);
  const strayHost = recOf(rec, path.join(tmp, "custom-ext-dir"));
  ok(roots[0] === path.join(rec.root, "data", "extensions") && JSON.stringify(I.extensionRootCandidates(rec.cli, {}, homeDir, fs, strayHost)) === JSON.stringify(roots) && !roots.includes(path.resolve(path.join(tmp, "custom-ext-dir"))), "★★설치본을 찾을 후보는 고른 명령에서 유도한 자리와 홈의 자리뿐 — 기록의 폴더를 섞지 않음(그 폴더로 VS Code 명령을 이끌지 않는다)");
  const goneNames = ["recordedTargetDir", "installTargetRoots", "recordedExtensionsDir", "hostForPicked", "codeSpawnEnv", "shellPlainPath", "cliFromHostRecord", "sameFsPath"];
  ok(goneNames.every((k) => !(k in I)) && !/VSCODE_EXTENSIONS\s*[:=][^=]/.test(instSrc) && !/extensions-dir/.test(instSrc), "설치기에 확장 폴더를 기록에서 정하던 함수와 그 환경 값 · 옵션을 넣는 코드가 남아 있지 않음");
  // ── 마지막으로 켜졌던 설치본(기록에 적힌 그 폴더)을 따로 다뤄야 하는가 — 견주는 것은 '실제로 바꾼 폴더'뿐이다(짐작한 후보가 아니다) ──
  const custom = path.join(tmp, "custom-ext-dir");
  const A = path.join(custom, ID + "-0.1.110");
  putExt(A);
  const inManaged = path.join(rec.extRoot, ID + "-0.1.110"); putExt(inManaged);   // VS Code 명령이 고른 자리(폴더째 쓰는 VS Code 의 data 아래)의 설치본 — 방금 바꾼 폴더 노릇
  const cA = I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", inManaged);
  ok(cA.state === "match" && cA.dir === A && cA.version === "0.1.110", "★★확장 폴더를 따로 정해 띄우는 VS Code: 기록의 설치본이 방금 바꾼 폴더가 아니고 이번 버전이면 따로 다룰 대상(폴더와 버전)");
  // 구현 검증 5회차의 입력 그대로: 폴더째 쓰는 VS Code 의 명령은 data 아래에 설치했고, 창은 홈의 확장 폴더(설치기의 후보에 들어 있는 자리)의 같은 버전 설치본을 쓰고 있었다
  const homeA = path.join(homeDir, ".vscode", "extensions", ID + "-0.1.110"); putExt(homeA);
  const cand = I.extensionRootCandidates(rec.cli, {}, homeDir);
  const cHome = I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: homeA }), ID, "0.1.110", inManaged);
  ok(cand.includes(path.dirname(homeA)) && cHome.state === "match" && cHome.dir === homeA, "★★그 설치본이 설치기의 후보 폴더 안에 있어도, 실제로 바꾼 폴더가 아니면 따로 다룸(구현 검증 5회차: 후보에 들어 있다고 건너뛰어 옛 판으로 남았고 되돌리는 단추가 열렸다)");
  ok(I.lastActiveCopy(recOf(rec), ID, "0.1.110", inManaged).state === "none" && I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", A).state === "none", "방금 바꾼 바로 그 폴더가 그 설치본이면 볼 것이 없음");
  ok(I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", null).state === "match", "방금 바꾼 폴더를 모를 때(찾지 못함)에도 이번 버전의 그 설치본은 따로 다룰 대상");
  const dupInSame = path.join(rec.extRoot, ID + "-0.1.110-dup"); putExt(dupInSame);
  const cDup = I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: dupInSame }), ID, "0.1.110", inManaged);
  ok(cDup.state === "match" && cDup.dir === dupInSame, "이번 버전의 그 설치본이 방금 바꾼 폴더와 같은 확장 폴더에 있어도 다른 폴더이면 따로 다룰 대상(같은 확장 폴더라는 것으로 건너뛰는 것은 다른 버전일 때뿐이다)");
  const noPkg = path.join(tmp, "no-pkg-dir", ID + "-0.1.110"); fs.mkdirSync(noPkg, { recursive: true });
  ok(I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: noPkg }), ID, "0.1.110", inManaged).state === "none", "그 폴더에 확장의 정보 파일이 없으면 볼 것이 없음(확장의 설치본이 아니다)");
  // 다른 버전의 설치본: 같은 확장 폴더를 방금 바꿨으면(버전을 바꾸는 보통의 설치 — 치워질 옛 버전의 폴더) 볼 것이 없고, 다른 확장 폴더면 '다른 버전'으로 알릴 대상
  const oldInSame = path.join(rec.extRoot, ID + "-0.1.100"); putExt(oldInSame, ID, "0.1.100");
  const oldElse = path.join(tmp, "old-ext-dir", ID + "-0.1.100"); putExt(oldElse, ID, "0.1.100");
  const cOldSame = I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: oldInSame }), ID, "0.1.110", inManaged);
  const cOldElse = I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: oldElse }), ID, "0.1.110", inManaged);
  ok(cOldSame.state === "none" && cOldElse.state === "match" && cOldElse.dir === oldElse && cOldElse.version === "0.1.100", "★버전을 바꾸는 보통의 설치(방금 바꾼 폴더와 같은 확장 폴더에 남은 옛 버전의 폴더)는 볼 것이 없음 · 다른 확장 폴더의 옛 버전은 '다른 버전'으로 알릴 대상");
  const checkout = path.join(tmp, "work", "codex-peek"); putExt(checkout);
  ok(I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: checkout }), ID, "0.1.110", inManaged).state === "foreign", "★★기록의 폴더가 설치된 확장의 꼴이 아니면(직접 둔 폴더 · 개발 모드의 작업 사본) 쓰지 않는 자리로 돌려줌 — 덮어 넣기의 대상이 되지 않고(구현 검증 1회차: 작업 사본이 덮어 넣기의 대상이 됐다) 볼 것이 없다고 넘기지도 않는다(8회차: 그렇게 넘겨 그 창에 되돌리는 단추가 열렸다)");
  putExt(path.join(tmp, "only-other", ID + "-other"), "someone.else", "0.1.110");
  ok(I.lastActiveCopy(null, ID, "0.1.110", inManaged).state === "none" && I.lastActiveCopy(recOf(rec, path.join(tmp, "gone-ext-dir")), ID, "0.1.110", inManaged).state === "none" && I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: path.join(tmp, "only-other", ID + "-other") }), ID, "0.1.110", inManaged).state === "none", "기록이 없거나 · 그 폴더가 없거나 · 다른 확장이면 볼 것이 없음");
  // 기록의 폴더 자체가 저장소의 작업 사본이면(이름을 설치 꼴로 지어 확장 폴더에 둔 것 — .git 이 있다) 다루지 않는다
  const gitCopy = path.join(tmp, "git-copy-dir", ID + "-0.1.110"); putExt(gitCopy); fs.mkdirSync(path.join(gitCopy, ".git"), { recursive: true });
  const gitFileCopy = path.join(tmp, "git-copy-dir", ID + "-0.1.110-wt"); putExt(gitFileCopy); fs.writeFileSync(path.join(gitFileCopy, ".git"), "gitdir: elsewhere");
  const gUns = I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", inManaged, { fsImpl: fsWith({ lstatSync: (p) => { if (p === path.join(A, ".git")) throw boom("EACCES"); return fs.lstatSync(p); } }) });
  ok(I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: gitCopy }), ID, "0.1.110", inManaged).state === "protected" && I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: gitFileCopy }), ID, "0.1.110", inManaged).state === "protected" && gUns.state === "unsure" && gUns.dir === A, "★★기록의 폴더 자체가 저장소의 작업 사본이면(.git 폴더나 파일이 있다) 쓰지 않는 자리로 돌려줌 — 이름이 설치 꼴이어도 사용자가 고치는 사본에 쓰지 않고, 볼 것이 없다고 넘기지도 않는다(구현 검증 6회차: 그렇게 넘겨 그 창에 되돌리는 단추가 열렸다) · 작업 사본인지 끝내 확인하지 못하면 '모름'(쓰지 않는다)");
  const brokenCopy = path.join(tmp, "broken-copy-dir", ID + "-0.1.110"); fs.mkdirSync(brokenCopy, { recursive: true }); fs.writeFileSync(path.join(brokenCopy, "package.json"), "{깨짐");
  const u4 = I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: brokenCopy }), ID, "0.1.110", inManaged);
  ok(u4.state === "unsure" && u4.dir === brokenCopy, "그 설치본의 정보 파일이 깨져 있으면 '모름'(무엇인지 모르는 것을 없는 것으로 치지 않는다)");
  let ln = 0;
  const u1 = I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", inManaged, { fsImpl: fsWith({ lstatSync: () => { ln++; throw boom("EPERM"); } }) });
  const u2 = I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", inManaged, { fsImpl: fsWith({ readFileSync: (p, o) => { if (p === path.join(A, "package.json")) throw boom("EBUSY"); return fs.readFileSync(p, o); } }) });
  let ln3 = 0;
  const u3 = I.lastActiveCopy(recOf(rec, custom), ID, "0.1.110", inManaged, { fsImpl: fsWith({ lstatSync: (p) => { if (p === A && ++ln3 < 2) throw boom("EBUSY"); return fs.lstatSync(p); } }) });
  ok(u1.state === "unsure" && u1.dir === A && ln === 5 && u2.state === "unsure" && u3.state === "match" && u3.dir === A && ln3 === 2, "★그 설치본을 끝내 읽지 못하면 '모름' — '없음'이 아니다(다섯 번 해 본다 · 한 번의 실패 뒤에 읽히면 알아봄)");
  const uSame = I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: oldInSame }), ID, "0.1.110", inManaged, { fsImpl: fsWith({ readFileSync: (p, o) => { if (p === path.join(oldInSame, "package.json")) throw boom("EBUSY"); return fs.readFileSync(p, o); } }) });
  ok(uSame.state === "none", "읽지 못했어도 방금 바꾼 폴더와 같은 확장 폴더의 것이면 볼 것이 없음(VS Code 가 치우는 중인 옛 버전의 폴더를 '모름'으로 세지 않는다)");
  const linkDir = path.join(tmp, "only-link", ID + "-0.1.999"); fs.mkdirSync(path.dirname(linkDir), { recursive: true });
  let linked6 = false;
  try { fs.symlinkSync(checkout, linkDir, isWin ? "junction" : "dir"); linked6 = true; } catch { linked6 = false; }
  if (!linked6) console.log("  · (건너뜀) 이 환경에서는 폴더 연결을 만들 수 없어 연결된 폴더의 확인은 돌리지 않음");
  else ok(I.lastActiveCopy(Object.assign(recOf(rec), { extensionPath: linkDir }), ID, "0.1.110", inManaged).state === "linked", "기록의 폴더가 다른 곳으로 이어진 연결이면 쓰지 않는 자리로 돌려줌(연결 너머의 작업 사본을 덮지 않는다 · 볼 것이 없다고 넘기지도 않는다 — 구현 검증 7회차)");
  // ── 그 설치본도 같은 판으로 맞춘다(실제 덮어 넣기 — 이 저장소의 파일로) ──
  const logs = [];
  const log = (l) => logs.push(l);
  const T = path.join(rec.extRoot, REAL_ID + "-" + REAL_VER), A2 = path.join(custom, REAL_ID + "-" + REAL_VER);
  const putReal = (dir, body, ver = REAL_VER) => { putExt(dir, REAL_ID, ver); fs.mkdirSync(path.join(dir, "out"), { recursive: true }); fs.mkdirSync(path.join(dir, "bridge"), { recursive: true }); fs.writeFileSync(path.join(dir, "out", "extension.js"), body); fs.writeFileSync(path.join(dir, "bridge", "codex-bridge.js"), body); };
  putReal(T, "OLD"); putReal(A2, "OLD");
  const realHost = (extPath) => ({ execPath: rec.exec, appRoot: rec.appRoot, extensionPath: extPath, extensionId: REAL_ID, version: REAL_VER });
  ok(I.overlaySameVersionExtension(ROOT, T, REAL_ID, REAL_VER, path.join(tmp, "bak")).ok === true, "(바탕) VS Code 명령이 고른 자리의 설치본을 이 저장소의 판으로 맞춤");
  // 구현 검증 4회차의 입력 그대로: 실제로 켜지는 설치본은 따로 둔 폴더에 옛 내용으로 있고, 설치는 기본 폴더에 들어갔다 → 그것을 그대로 두면 견준 결과는 '같다'가 아니다
  const before = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also: { target: A2, state: "unsure" } }, ROOT);
  const plain = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T }, ROOT);
  ok(plain.state === "same" && before.state === "differs" && before.differ.length > 0 && I.buildInstallResult({ state: "updated", how: "vsix" }, before, REAL_VER, ROOT).ext.verified === "differs", "★★마지막으로 켜졌던 설치본이 이번 판이 아니면 견준 결과는 '다름'이고 설치 결과 기록에도 그렇게 적힘 — '바꿨다 · 같다'가 되지 않아 그 창에 실행 파일을 옛 판으로 되돌리는 단추가 열리지 않는다(구현 검증 4회차)");
  // 방금 설치된 폴더를 찾지 못한 경우(견줄 본 대상이 없음)에도, 그 설치본이 이번 판이 아니면 '다름'이다('견주지 못함'으로 넘기지 않는다)
  const noMain = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: path.join(tmp, "nowhere", "bin", bin), extensionId: REAL_ID, version: REAL_VER, also: { target: A2, state: "other-version" } }, ROOT);
  const noMainNoAlso = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: path.join(tmp, "nowhere", "bin", bin), extensionId: REAL_ID, version: REAL_VER }, ROOT);
  ok(noMain.state === "differs" && noMain.target === null && noMain.differ.length > 0 && noMainNoAlso.state === "unchecked", "★방금 설치된 폴더를 찾지 못했어도 그 설치본이 이번 판이 아니면 견준 결과는 '다름'(그 설치본이 없을 때에만 종전대로 '견주지 못함')");
  const copy2 = I.lastActiveCopy(realHost(A2), REAL_ID, REAL_VER, T, { sourceRoot: ROOT });
  const also = I.alsoUpdateLastActiveCopy(copy2, REAL_ID, REAL_VER, { log, sourceRoot: ROOT });
  const after = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also }, ROOT);
  ok(copy2.state === "match" && also && also.state === "updated" && also.target === A2 && fs.readFileSync(path.join(A2, "out", "extension.js"), "utf8") === fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8") && fs.readFileSync(path.join(also.backupDir, "out", "extension.js"), "utf8") === "OLD" && after.state === "same" && I.buildInstallResult({ state: "updated", how: "vsix" }, after, REAL_VER, ROOT).ext.verified === "same" && logs.some((l) => l.includes("같은 판으로 맞췄습니다") && l.includes(A2)), "★★(실행) 같은 버전이면 그 설치본도 덮어 넣음 — 따로 둔 폴더의 옛 확장이 이번 판이 되고(옛 파일은 보관) 견준 결과가 '같다'가 됨(구현 검증 4회차의 입력에서 이 조각을 넣기 전보다 나빠지던 것)");
  // 구현 검증 5회차의 입력: 맞추지 못했다는 결과는 견준 파일이 같아 보여도 사라지지 않는다 — A2 는 방금 이번 판이 됐으니 화면 쪽 파일과 품은 실행 파일은 같다
  const vOther = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also: { target: A2, state: "other-version" } }, ROOT);
  const vFail = I.verifyInstalledExtension({ state: "updated", how: "overlay", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also: { target: A2, state: "failed" } }, ROOT);
  const vUns = I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also: { target: A2, state: "unsure" } }, ROOT);
  ok([vOther, vFail, vUns].every((v) => v.state === "differs" && v.differ.length === 0) && vOther.alsoWhy === "other-version" && vFail.alsoWhy === "failed" && vUns.alsoWhy === "unsure" && I.buildInstallResult({ state: "updated", how: "vsix" }, vOther, REAL_VER, ROOT).ext.verified === "differs" && I.installEndLines({ state: "updated", how: "overlay" }, vFail, "").some((l) => /부분 설치/.test(l)) && !I.installEndLines({ state: "updated", how: "overlay" }, vFail, "").some((l) => /^설치 완료/.test(l)), "★★그 설치본에 한 일이 '맞췄다'가 아니면(다른 버전 · 덮어 넣기 실패 · 읽지 못함) 견준 파일이 같아도 견준 결과는 '다름'이고 끝줄은 '부분 설치'(구현 검증 5회차: 그 결과가 사라져 '설치 완료'로 끝났다) · 그 까닭은 다른 파일의 수에 넣지 않고 따로 실음(6회차: 다른 파일이 없는데 한 개가 다르다고 했다)");
  // 구현 검증 5회차의 입력: 기록된 설치본(옛 버전) 옆에 이번 버전의 작업 사본이 있다 — 기록에 없는 이웃 폴더에는 쓰지 않는다
  const nbDir = path.join(tmp, "neighbor-ext-dir");
  const nbRec = path.join(nbDir, REAL_ID + "-0.0.9"); putReal(nbRec, "OLD", "0.0.9");
  const nbCheckout = path.join(nbDir, "codex-peek"); putReal(nbCheckout, "LOCAL-EDIT");
  const nbShaped = path.join(nbDir, REAL_ID + "-" + REAL_VER); putReal(nbShaped, "LOCAL-EDIT-2");
  const cNb = I.lastActiveCopy(realHost(nbRec), REAL_ID, REAL_VER, T, { sourceRoot: ROOT });
  const aNb = I.alsoUpdateLastActiveCopy(cNb, REAL_ID, REAL_VER, { log, sourceRoot: ROOT });
  ok(cNb.state === "match" && cNb.dir === nbRec && cNb.version === "0.0.9" && aNb.state === "other-version" && aNb.target === nbRec && fs.readFileSync(path.join(nbCheckout, "bridge", "codex-bridge.js"), "utf8") === "LOCAL-EDIT" && fs.readFileSync(path.join(nbShaped, "bridge", "codex-bridge.js"), "utf8") === "LOCAL-EDIT-2" && fs.readFileSync(path.join(nbRec, "out", "extension.js"), "utf8") === "OLD", "★★기록된 설치본이 옛 버전이고 그 옆에 이번 버전의 다른 폴더(작업 사본 · 이름이 설치 꼴인 것까지)가 있어도 그 이웃에는 쓰지 않음 — 기록된 폴더를 '다른 버전'으로 알릴 뿐(구현 검증 5회차: 이웃의 작업 사본을 골라 사용자가 고친 파일을 덮었다)");
  // 이웃에 이번 판과 같은 이번 버전의 설치본이 있으면(방금 VS Code 명령이 그 확장 폴더에 깔았다 — 실제로 바꾼 폴더를 설치기가 찾지 못한 경우) 기록된 옛 버전의 폴더는 볼 것이 없다(읽어서 확인만 한다)
  const sbDir = path.join(tmp, "sibling-ext-dir");
  const sbRec = path.join(sbDir, REAL_ID + "-0.0.9"); putReal(sbRec, "OLD", "0.0.9");
  const sbNew = path.join(sbDir, REAL_ID + "-" + REAL_VER); putReal(sbNew, "OLD");
  const cSbBefore = I.lastActiveCopy(realHost(sbRec), REAL_ID, REAL_VER, null, { sourceRoot: ROOT });
  const sbOk = I.overlaySameVersionExtension(ROOT, sbNew, REAL_ID, REAL_VER, path.join(tmp, "bak2")).ok;
  const cSbAfter = I.lastActiveCopy(realHost(sbRec), REAL_ID, REAL_VER, null, { sourceRoot: ROOT });
  ok(sbOk && cSbBefore.state === "match" && cSbBefore.version === "0.0.9" && cSbAfter.state === "none" && I.siblingHasThisBuild(sbDir, REAL_ID, REAL_VER, ROOT) === true && I.siblingHasThisBuild(nbDir, REAL_ID, REAL_VER, ROOT) === false && I.siblingHasThisBuild(path.join(tmp, "no-such-dir"), REAL_ID, REAL_VER, ROOT) === false, "★같은 확장 폴더에 이번 판과 같은 이번 버전의 설치본이 있으면 기록된 옛 버전의 폴더를 '다른 판'으로 세지 않음(읽어서 확인 — 이번 판과 다른 이웃이나 이름이 설치 꼴이 아닌 이웃은 치지 않는다)");
  // 이름이 설치 꼴이 아닌 이웃은 이번 판과 같아도 치지 않는다(그 확장 폴더의 '설치본'이 아니다)
  const nsDir = path.join(tmp, "nonshaped-ext-dir");
  const nsRec = path.join(nsDir, REAL_ID + "-0.0.9"); putReal(nsRec, "OLD", "0.0.9");
  const nsPlain = path.join(nsDir, "plain-name"); putReal(nsPlain, "OLD");
  const nsOk = I.overlaySameVersionExtension(ROOT, nsPlain, REAL_ID, REAL_VER, path.join(tmp, "bak3")).ok;
  const cNs = I.lastActiveCopy(realHost(nsRec), REAL_ID, REAL_VER, null, { sourceRoot: ROOT });
  ok(nsOk && I.siblingHasThisBuild(nsDir, REAL_ID, REAL_VER, ROOT) === false && cNs.state === "match" && cNs.version === "0.0.9", "이름이 설치 꼴이 아닌 이웃 폴더는 이번 판과 같은 내용이어도 그 확장 폴더의 설치본으로 치지 않음(기록된 옛 버전의 폴더는 그대로 '다른 버전'으로 알릴 대상)");
  ok(I.alsoUpdateLastActiveCopy({ state: "none" }, REAL_ID, REAL_VER, { log }) === null && I.alsoUpdateLastActiveCopy(null, REAL_ID, REAL_VER, { log }) === null, "볼 것이 없으면 아무것도 하지 않음");
  ok(I.lastActiveCopy(realHost(A2), REAL_ID, REAL_VER, null, { sourceRoot: A2 }).state === "none" && I.lastActiveCopy(realHost(A2), REAL_ID, REAL_VER, null, { sourceRoot: ROOT }).state === "match", "지금 설치를 돌리는 폴더 자체가 그 설치본이면(확장 폴더 안에서 설치기를 돌린 경우) 볼 것이 없음(자기 위에 덮어 넣지 않는다)");
  const called = [];
  const oth = I.alsoUpdateLastActiveCopy({ state: "match", dir: A2, version: "0.0.1" }, REAL_ID, REAL_VER, { log, overlayImpl: () => { called.push(1); return { ok: true }; } });
  const uns = I.alsoUpdateLastActiveCopy({ state: "unsure", dir: A2 }, REAL_ID, REAL_VER, { log, overlayImpl: () => { called.push(1); return { ok: true }; } });
  const fai = I.alsoUpdateLastActiveCopy({ state: "match", dir: A2, version: REAL_VER }, REAL_ID, REAL_VER, { log, overlayImpl: () => ({ ok: false, why: "잠김" }) });
  const stale = I.alsoUpdateLastActiveCopy({ state: "match", dir: A2, version: REAL_VER }, REAL_ID, REAL_VER, { log, staleBuild: true, overlayImpl: () => { called.push(1); return { ok: true }; } });
  const staleOther = I.alsoUpdateLastActiveCopy({ state: "match", dir: A2, version: "0.0.1" }, REAL_ID, REAL_VER, { log, staleBuild: true, overlayImpl: () => { called.push(1); return { ok: true }; } });
  const vStale = I.verifyInstalledExtension({ state: "updated", how: "overlay", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also: stale }, ROOT);
  ok(oth.state === "other-version" && uns.state === "unsure" && fai.state === "failed" && stale.state === "stale-build" && staleOther.state === "other-version" && called.length === 0 && [oth, uns, fai, stale].every((x) => x.target === A2) && vStale.state === "differs", "★다른 버전 · 읽지 못함 · 덮어 넣기 실패 · 확장 만들기가 실패한 채 진행한 설치: 덮어 넣지 않고(또는 못 하고) 그 사실을 돌려줌 — 설치 뒤의 확인이 그 상태를 받아 '다름'으로 적는다(덜 만들어졌을 수 있는 파일을 다른 설치본에까지 퍼뜨리지 않는다)");
  // 미리보기가 그 설치본에 대해 알릴 한 줄(순수): 확장 설치를 할 수 있고 같은 버전의 설치본이 따로 있을 때에만
  const pl = I.previewAlsoLine(true, { state: "match", dir: A2, version: REAL_VER }, REAL_VER);
  ok(typeof pl === "string" && pl.includes("확장 설치 뒤에 그것도 같은 판으로 맞춥니다") && pl.includes(A2) && I.previewAlsoLine(false, { state: "match", dir: A2, version: REAL_VER }, REAL_VER) === null && I.previewAlsoLine(true, { state: "match", dir: A2, version: "0.0.1" }, REAL_VER) === null && I.previewAlsoLine(true, { state: "unsure", dir: A2 }, REAL_VER) === null && I.previewAlsoLine(true, { state: "none" }, REAL_VER) === null && I.previewAlsoLine(true, null, REAL_VER) === null, "★미리보기의 그 한 줄: 확장 설치가 보류될 것이 분명하면(만들 도구도 설치 파일도 없음 · 명령을 못 찾음) 알리지 않음 · 다른 버전이나 모름도 알리지 않음(구현 검증 5회차: 보류와 함께 맞춘다고 예고했다)");
  const bodyAll = instSrc.slice(instSrc.indexOf("function tryInstallVsix("));
  const endAt = bodyAll.indexOf("\nfunction ", 10);
  const body = endAt > 0 ? bodyAll.slice(0, endAt) : bodyAll;
  ok(/const installResult = installVsixWithCli\(codeCli, vsixPath, extensionId, version\);/.test(body) && /const roots = extensionRootCandidates\(codeCli\);/.test(body) && /findInstalledExtensionDir\(extensionRootCandidates\(ext\.codeCli\), ext\.extensionId, ext\.version\)/.test(instSrc), "배선: 목록 조회 · 설치 · 덮어 넣기의 대상 찾기 · 설치 뒤의 확인은 고른 명령만 받음(신호로 찾았을 때와 같은 길 — 기록의 폴더로 이끌지 않는다)");
  ok(/const alsoO = alsoUpdateLastActiveCopy\(copyOf\(picked, target\), extensionId, version, \{ log, staleBuild \}\);\s*return step\(true, "updated", null, \{ how: "overlay", target, codeCli, staleBuild, also: alsoO \}\);/.test(body) && /const alsoV = alsoUpdateLastActiveCopy\(copyOf\(picked, findInstalledExtensionDir\(extensionRootCandidates\(codeCli\), extensionId, version\)\), extensionId, version, \{ log, staleBuild \}\);\s*return step\(true, "updated", null, \{ how: "vsix", codeCli, staleBuild, also: alsoV \}\);/.test(body) && (body.match(/alsoUpdateLastActiveCopy\(/g) || []).length === 2, "★배선: 확장 단계가 '바꿨다'로 끝나는 두 곳(덮어 넣기 · 설치 명령) 모두에서 실제로 바꾼 폴더와 견주어 그 설치본도 맞추고, 그 결과를 설치 뒤의 확인에 넘김");
  ok(/const hostForCopy = \(picked\) => \(picked && picked\.cli && picked\.source !== "explicit" \? host : null\);/.test(body) && /const copyOf = \(picked, mainTarget\) => lastActiveCopy\(hostForCopy\(picked\), extensionId, version, mainTarget \|\| null, \{ noWrite: !!process\.env\.CODEX_BRIDGE_EXTENSIONS_DIR \}\);/.test(body) && /hostRaw\.extensionId\.toLowerCase\(\) === extensionId\.toLowerCase\(\) \? hostRaw : null/.test(body) && /const canInstallDry = !!detected && \(hasLocalPackageToolchain\(__dirname\) \|\| !!cur\);/.test(body) && !("managedExtensionRoots" in I), "★배선: 사용자가 명령을 직접 정한 설치는 그 설치본을 보지 않음(종전과 같은 길) · 확장 폴더를 직접 정한 설치는 그 설치본을 보되 쓰지 않음(구현 검증 10회차: 보지 않아 그 창에 되돌리는 단추가 열렸다) · 이 확장의 이름이 적힌 기록일 때만 씀 · 미리보기는 확장 설치를 할 수 있을 때에만 그 한 줄을 정함 · 후보 폴더로 '다뤄졌다'를 가리던 함수는 남아 있지 않음");
  // 설치본 찾기: 읽지 못함은 없음이 아니다(구현 검증 2회차의 입력 — 두 폴더에 같은 버전이 있고 앞 폴더를 읽는 일만 실패한다)
  const first = path.join(tmp, "first-root");
  const target = path.join(first, ID + "-0.1.110");
  putExt(target);
  const two = [first, rec.extRoot];
  ok(I.findInstalledExtensionDir(two, ID, "0.1.110") === target, "(바탕) 두 후보에 다 있으면 앞 후보의 것을 고름");
  let rd1 = 0;
  const f1 = I.findInstalledExtensionDir(two, ID, "0.1.110", fsWith({ readdirSync: (p, o) => { if (p === first) { rd1++; throw boom("EBUSY"); } return fs.readdirSync(p, o); } }));
  ok(f1 === null && rd1 === 5, "★★앞 후보의 폴더 목록을 끝내 읽지 못하면 '찾지 못함' — 다음 후보의 설치본으로 넘어가지 않음(구현 검증 2회차: 넘어가 다른 설치본을 덮고 '같다'고 했다 · 다섯 번 해 본다)");
  let rd2 = 0;
  const f2 = I.findInstalledExtensionDir(two, ID, "0.1.110", fsWith({ readdirSync: (p, o) => { if (p === first && ++rd2 < 2) throw boom("EBUSY"); return fs.readdirSync(p, o); } }));
  ok(f2 === target && rd2 === 2, "★한 번의 실패 뒤에 읽히면 그 후보의 것을 고름(스스로 다시 해 본다)");
  const fileRoot = path.join(tmp, "root-as-file"); fs.writeFileSync(fileRoot, "x");
  const f3 = I.findInstalledExtensionDir([path.join(tmp, "no-such-root"), fileRoot, rec.extRoot], ID, "0.1.110");
  ok(f3 === inManaged, "없는 후보 · 폴더가 아닌 후보는 종전대로 건너뛰고 다음 후보에서 찾음");
  const f4 = I.findInstalledExtensionDir(two, ID, "0.1.110", fsWith({ readFileSync: (p, o) => { if (p === path.join(target, "package.json")) throw boom("EPERM"); return fs.readFileSync(p, o); } }));
  ok(f4 === null, "★앞 후보 안의 확장 폴더 하나의 정보 파일을 끝내 읽지 못했고 그 후보에서 맞는 것을 찾지 못했으면 '찾지 못함'(그것이 찾는 설치본일 수 있다 — 다음 후보로 넘어가지 않음)");
  const strayOk = path.join(first, "stray-no-package"); fs.mkdirSync(strayOk, { recursive: true });
  const brokenDir = path.join(first, "zz-broken"); fs.mkdirSync(brokenDir, { recursive: true }); fs.writeFileSync(path.join(brokenDir, "package.json"), "{깨짐");
  ok(I.findInstalledExtensionDir(two, ID, "0.1.110") === target, "맞는 것을 찾았으면 같은 후보 안의 읽히지 않는 다른 폴더(정보 파일이 없거나 깨짐)는 상관없음");
  const onlyStray = path.join(tmp, "only-stray"); fs.mkdirSync(path.join(onlyStray, "stray-no-package"), { recursive: true });
  ok(I.findInstalledExtensionDir([onlyStray, rec.extRoot], ID, "0.1.110") === inManaged, "정보 파일이 없는 폴더만 있는 후보는 '없음'으로 보고 다음 후보로 감(확장 폴더가 아닌 것은 모름이 아니다)");
  const onlyBroken = path.join(tmp, "only-broken"); fs.mkdirSync(path.join(onlyBroken, "x"), { recursive: true }); fs.writeFileSync(path.join(onlyBroken, "x", "package.json"), "{깨짐");
  ok(I.findInstalledExtensionDir([onlyBroken, rec.extRoot], ID, "0.1.110") === null, "정보 파일이 깨진 확장 폴더가 있는데 맞는 것을 찾지 못한 후보에서는 멈춤(다음 후보로 넘어가지 않음)");
  let pn = 0;
  const p1 = I.probeSync(() => { pn++; throw boom("EACCES"); }, 3, 1);
  const p2 = I.probeSync(() => { throw boom("ENOENT"); }), p2b = I.probeSync(() => { throw boom("ENOTDIR"); }), p3 = I.probeSync(() => 7);
  ok(p1.ok === false && p1.missing === false && pn === 3 && p2.ok === false && p2.missing === true && p2b.missing === true && p3.ok === true && p3.value === 7, "조회의 답 셋: 됐다(값) · 없다(그 자리에 없다는 답 — 다시 해 보지 않음) · 모른다(다른 이유의 실패가 정한 횟수만큼 이어짐)");
}

needsBareHost = true;
console.log("[7] 설치기 — code 를 부르는 두 방식: 있는 파일을 가리키는 경로는 환경 값에 실어 · 그 밖의 글은 커밋된 판과 글자 그대로");
{
  const E = I.CODE_CLI_ENV, V = I.VSIX_ENV;
  const base = { A: "1" };
  const yes = () => true, no = () => false;
  const INST = (vs) => ["--install-extension", { path: vs }, "--force"];
  // 환경 값 방식(있는 파일): 명령 줄에 경로 글자가 하나도 없다
  const cw = I.codeCall("C:\\v 1\\bin\\code.cmd", INST("C:\\x y\\a.vsix"), base, "win32", yes);
  ok(cw.command === "\"%" + E + "%\" --install-extension \"%" + V + "%\" --force" && cw.env && cw.env !== base && cw.env.A === "1" && cw.env[E] === "C:/v 1/bin/code.cmd" && cw.env[V] === "C:/x y/a.vsix" && Object.keys(cw.env).sort().join(",") === ["A", E, V].sort().join(",") && Object.keys(base).join(",") === "A", "★★Windows · 있는 파일의 경로: 명령 줄에는 환경 값의 이름과 고정된 인자뿐 — 명령 경로와 설치 파일 경로를 받은 환경을 베낀 것에 실음(슬래시로 통일 · 더한 것은 그 둘뿐 · 받은 환경은 그대로 둠)");
  const cx = I.codeCall("/opt/v $x\\y/bin/code", ["--list-extensions", "--show-versions"], base, "linux", yes);
  const cxi = I.codeCall("/opt/v/bin/code", INST("/x $y\\z/a.vsix"), base, "linux", yes);
  ok(cx.command === "\"$" + E + "\" --list-extensions --show-versions" && cx.env[E] === "/opt/v $x\\y/bin/code" && !(V in cx.env) && cxi.command === "\"$" + E + "\" --install-extension \"$" + V + "\" --force" && cxi.env[V] === "/x $y\\z/a.vsix", "★그 밖의 운영체제 · 있는 파일의 경로: 같은 방식 · 경로는 적힌 그대로 실음(역슬래시도 바꾸지 않는다) · 설치 파일이 없는 부름에는 그 환경 값을 더하지 않음");
  // 종전 방식(있는 파일이 아닌 글 · 이름만 있는 명령): 커밋된 판과 같은 명령 글 · 환경에 아무것도 더하지 않는다
  const lw = I.codeCall("C:\\v 1\\bin\\code.cmd", INST("C:\\x y\\a.vsix"), base, "win32", no);
  const lv = I.codeCall("%R4_ROOT%/bin/code.cmd", ["--version"], base, "win32", no);
  const lb = I.codeCall("code", INST("C:\\x\\a.vsix"), base, "win32", yes), lb2 = I.codeCall("code-insiders", ["--list-extensions", "--show-versions"], base, "linux", yes);
  ok(lw.command === "\"C:/v 1/bin/code.cmd\" --install-extension \"C:/x y/a.vsix\" --force" && lw.env === null && lv.command === "\"%R4_ROOT%/bin/code.cmd\" --version" && lv.env === null && lb.command === "code --install-extension \"C:/x/a.vsix\" --force" && lb.env === null && lb2.command === "code-insiders --list-extensions --show-versions" && lb2.env === null, "★★있는 파일을 가리키지 않는 글(사용자가 환경 값 이름을 써서 적은 명령 등)과 이름만 있는 명령: 커밋된 판과 글자 그대로 같은 명령 글 · 환경을 따로 주지 않음(셸이 풀어야 뜻이 생기는 글은 셸에 맡긴다 — 구현 검증 4회차)");
  ok(I.buildInstallCmd("code", "C:\\x\\a.vsix") === "code --install-extension \"C:/x/a.vsix\" --force" && I.buildInstallCmd("C:/Program Files/x/code.cmd", "C:/x.vsix", "win32", no) === "\"C:/Program Files/x/code.cmd\" --install-extension \"C:/x.vsix\" --force" && I.buildInstallCmd("C:/Program Files/x/code.cmd", "C:/x.vsix", "win32", yes) === "\"%" + E + "%\" --install-extension \"%" + V + "%\" --force", "설치 명령의 글도 같은 두 방식");
  const o1 = I.codeSpawnOptions(cw, 30000), o0 = I.codeSpawnOptions(lb, 120000);
  ok(o1.shell === true && o1.encoding === "utf8" && o1.timeout === 30000 && o1.env === cw.env && !("env" in o0) && o0.timeout === 120000 && o0.shell === true, "부르는 선택값: 환경 값 방식일 때만 환경이 붙음(종전 방식은 커밋된 판과 같은 선택값)");
  // 가짜 호출: 있는 파일이면 두 번의 부름 모두 환경 값 방식 · 이름만 있으면 종전 방식
  const spy = (list, out) => (c, o) => { list.push({ c, o }); return /--list-extensions/.test(c) ? { status: 0, stdout: out } : { status: 0, stdout: "ok" }; };
  const fakeDir = path.join(tmp, "fake dir", "bin"); fs.mkdirSync(fakeDir, { recursive: true });
  const fakeCli = path.join(fakeDir, bin); fs.writeFileSync(fakeCli, "x");
  const fakeVsix = path.join(tmp, "fake dir", "new.vsix");
  const calls = [];
  const r1 = withEnv(CLEAN, () => I.installVsixWithCli(fakeCli, fakeVsix, ID, "0.1.111", spy(calls, ID + "@0.1.110")));
  const wantCli = isWin ? fwd(fakeCli) : fakeCli, wantVsix = isWin ? fwd(fakeVsix) : fakeVsix;
  ok(r1.kind === "installed" && calls.length === 2 && calls.every((x) => x.o && x.o.env && x.o.env[E] === wantCli && !x.c.includes("fake dir") && !("VSCODE_EXTENSIONS" in x.o.env)) && !(V in calls[0].o.env) && calls[1].o.env[V] === wantVsix && /--list-extensions --show-versions$/.test(calls[0].c) && /--install-extension/.test(calls[1].c) && r1.command === calls[1].c, "★★있는 파일의 명령: 목록 조회와 설치 둘 다 환경 값 방식(명령 줄에 그 경로들이 없음 · 설치기가 더한 환경 값은 명령 경로와 설치 파일 경로뿐)");
  const calls2 = [];
  const r2 = I.installVsixWithCli("fake-code", "C:\\tmp\\new.vsix", ID, "0.1.111", spy(calls2, ""));
  ok(r2.kind === "installed" && calls2.length === 2 && calls2.every((x) => x.o && !("env" in x.o)) && calls2[0].c === "fake-code --list-extensions --show-versions" && calls2[1].c === "fake-code --install-extension \"C:/tmp/new.vsix\" --force", "이름만 있는 명령이면 두 부름 모두 종전 그대로(글도 선택값도)");
  const calls3 = [];
  const r3 = I.installVsixWithCli(fakeCli, "C:\\tmp\\same.vsix", ID, "0.1.110", spy(calls3, ID + "@0.1.110"));
  ok(r3.kind === "same-version" && calls3.length === 1, "같은 버전이 있으면 목록 조회 뒤 멈춤(설치 명령 0회 — 덮어 넣기로 간다 · 종전 그대로)");
  // (실행) 구현 검증 3회차의 입력들 — 실제 셸로: 셸이 환경 값으로 바꿔 읽는 꼴의 이름이 든 폴더의 VS Code · 퍼센트 하나가 든 폴더의 VS Code · 연결을 풀면 그런 이름이 나오는 VS Code
  const odd = mkVscode("vs " + oddName("CBX_T7") + " code", true, true);
  const envOdd = bareEnv({ PATH: noCodePath, Path: noCodePath, CBX_T7: "EXPANDED" });
  const dOdd = I.resolveCodeCliDetail(envOdd, recOf(odd));
  ok(dOdd.cli && sameP(dOdd.cli, fs.realpathSync(odd.cli)) && dOdd.source === "record", "★★(실행) 셸이 환경 값으로 바꿔 읽는 꼴의 이름이 경로에 든 VS Code 도 기록으로 찾음 — 명령 줄에 적었다면 다른 경로가 불려 찾지 못한다");
  const vsix = path.join(tmp, "x7.vsix"); fs.writeFileSync(vsix, "x");
  const ro = withEnv(Object.assign({}, CLEAN, { CBX_T7: "EXPANDED" }), () => I.installVsixWithCli(odd.cli, vsix, ID, "0.1.110", cp.spawnSync));
  const lo = readLog(odd.calls);
  ok(ro.kind === "installed" && lo.filter((l) => /--list-extensions/.test(l)).length === 1 && lo.filter((l) => /--install-extension/.test(l)).length === 1 && !fs.existsSync(path.join(tmp, "vs EXPANDED code")), "★(실행) 그 VS Code 로 목록 조회와 설치도 실제로 돎(받은 부름이 그 폴더의 기록에 남음 · 바뀐 이름의 폴더는 생기지 않음)");
  const pct = mkVscode("100% vs");
  const dPct = I.resolveCodeCliDetail(bareEnv({ PATH: noCodePath, Path: noCodePath }), recOf(pct));
  ok(dPct.cli && sameP(dPct.cli, fs.realpathSync(pct.cli)) && dPct.source === "record", "★★(실행) 퍼센트 하나가 든 경로의 VS Code 를 기록으로 찾음(구현 검증 3회차: 기록을 버려 찾지 못했다)");
  const realRoot = mkVscode("real " + oddName("CBX_T7") + " root");
  const link = path.join(tmp, "jroot");
  let linked = false;
  try { fs.symlinkSync(realRoot.root, link, isWin ? "junction" : "dir"); linked = true; } catch { linked = false; }
  if (!linked) console.log("  · (건너뜀) 이 환경에서는 폴더 연결을 만들 수 없어 연결을 푼 경로의 확인은 돌리지 않음");
  else {
    const hostJ = { execPath: path.join(link, isWin ? "Code.exe" : "code"), appRoot: path.join(link, "resources", "app"), extensionPath: path.join(link, "data", "extensions", ID + "-0.1.110"), extensionId: ID, version: "0.1.110" };
    const dJ = I.resolveCodeCliDetail(envOdd, hostJ);
    ok(dJ.cli && sameP(dJ.cli, fs.realpathSync(realRoot.cli)) && dJ.source === "record" && String(dJ.cli).includes(oddName("CBX_T7")), "★★(실행) 기록의 경로에는 그런 글자가 없고 연결을 푼 실제 경로에만 있는 VS Code 도 찾음(구현 검증 3회차: 검사한 경로와 셸에 넘긴 경로가 달라 있는 명령을 찾지 못했다)");
  }
  // (실행) 구현 검증 4회차의 입력 — 사용자가 환경 값 이름을 써서 적은 CODE_CLI: 셸이 풀어야 실제 명령이 된다
  const refd = mkVscode("ref-root", true, true);
  const rawCli = oddName("CBX_ROOT") + "/bin/" + bin;
  const envRef = bareEnv({ PATH: noCodePath, Path: noCodePath, CBX_ROOT: refd.root, CODE_CLI: rawCli });
  const dRef = I.resolveCodeCliDetail(envRef, recOf(pct));
  ok(dRef.cli === rawCli && dRef.source === "explicit", "★★(실행) 환경 값 이름을 써서 직접 정한 CODE_CLI 가 종전처럼 돎 — 셸이 그 이름을 풀어 실제 명령을 부른다(구현 검증 4회차: 환경 값에 실어 풀리지 않았다)");
  fs.writeFileSync(refd.calls, ""); // 고를 때의 버전 확인 부름이 남긴 줄을 비운다(아래는 목록 조회와 설치의 두 줄만 본다)
  const rr = withEnv(Object.assign({}, CLEAN, { CBX_ROOT: refd.root }), () => I.installVsixWithCli(rawCli, vsix, ID, "0.1.110", cp.spawnSync));
  const lr = readLog(refd.calls);
  ok(rr.kind === "installed" && lr.length === 2 && lr[0] === "[] --list-extensions --show-versions" && lr[1] === "[] --install-extension " + gotVsix(fwd(vsix)) + " --force", "★(실행) 그 명령으로 목록 조회와 설치도 종전 그대로 돎(받은 인자는 커밋된 판이 넘기던 글)");
  // (실행) 구현 검증 4회차의 입력 — 설치 파일의 경로에 설치기가 쓰는 환경 값의 이름이 폴더 이름으로 들어 있다: 받은 인자가 원래 경로 그대로여야 한다(두 방식 모두)
  const vsixOddDir = path.join(tmp, "fixture", oddName(E)); fs.mkdirSync(vsixOddDir, { recursive: true });
  const vsixOdd = path.join(vsixOddDir, "bundle.vsix"); fs.writeFileSync(vsixOdd, "x");
  const envCli = mkVscode("vsix-odd-env", true, true);
  const re1 = withEnv(CLEAN, () => I.installVsixWithCli(envCli.cli, vsixOdd, ID, "0.1.110", cp.spawnSync));
  const le1 = readLog(envCli.calls);
  ok(re1.kind === "installed" && le1.length === 2 && le1[1] === "[] --install-extension " + gotVsix(isWin ? fwd(vsixOdd) : vsixOdd) + " --force", "★★(실행) 환경 값 방식: 설치 파일 경로에 그 환경 값의 이름이 든 폴더가 있어도 받은 인자는 원래 경로 그대로(구현 검증 4회차: 명령 경로로 바뀌어 전달됐다)");
  const refd2 = mkVscode("ref-root-2", true, true);
  const re2 = withEnv(Object.assign({}, CLEAN, { CBX_ROOT: refd2.root }), () => I.installVsixWithCli(rawCli, vsixOdd, ID, "0.1.110", cp.spawnSync));
  const le2 = readLog(refd2.calls);
  ok(re2.kind === "installed" && le2.length === 2 && le2[1] === "[] --install-extension " + gotVsix(fwd(vsixOdd)) + " --force", "★(실행) 종전 방식: 같은 설치 파일 경로가 커밋된 판과 같이 그대로 전달됨(환경에 아무것도 더하지 않으므로 그 이름이 풀리지 않는다)");
  ok(/const call = codeCall\(tok, \["--version"\], env\);/.test(instSrc) && /const call = codeCall\(codeCli, \["--list-extensions", "--show-versions"\]\);/.test(instSrc) && /const call = codeCall\(codeCli, \["--install-extension", \{ path: vsixPath \}, "--force"\]\);/.test(instSrc), "배선: code 를 부르는 세 곳(돌아가는지 확인 · 목록 조회 · 설치)이 모두 같은 함수로 부름");
}

console.log("[8] (실행) 설치기를 실제로 띄운 미리보기 — 아무것도 쓰지 않음 · 알림은 실제로 기록으로 골랐을 때만");
{
  const rec = mkVscode("dry-rec");
  const inside = path.join(rec.extRoot, REAL_ID + "-" + REAL_VER); putExt(inside, REAL_ID, REAL_VER);
  const outsideRoot = path.join(tmp, "dry-custom");
  const outside = path.join(outsideRoot, REAL_ID + "-" + REAL_VER); putExt(outside, REAL_ID, REAL_VER);
  const outsideOld = path.join(tmp, "dry-custom-old", REAL_ID + "-0.0.1"); putExt(outsideOld, REAL_ID, "0.0.1"); // 이번 버전이 없는 확장 폴더에 옛 버전만 있다
  const bridge = path.join(tmp, "dry-home"); fs.mkdirSync(bridge, { recursive: true });
  const write = (o) => fs.writeFileSync(path.join(bridge, "vscode-host.json"), H.hostRecordText(Object.assign({ schema: "vscode-host-v1" }, o), "2026-12-10T00:00:00.000Z"));
  const recReal = (extPath) => ({ execPath: rec.exec, appRoot: rec.appRoot, extensionPath: extPath, extensionId: REAL_ID, version: REAL_VER });
  write(recReal(inside));
  const run = (extra) => { const r = cp.spawnSync(process.execPath, [INSTALL, "--dry-run"], { cwd: ROOT, env: bareEnv(Object.assign({ CODEX_BRIDGE_HOME: bridge, CLAUDE_CONFIG_DIR: path.join(tmp, "dry-claude"), PATH: noCodePath + path.delimiter + restPath, Path: undefined }, extra || {})), encoding: "utf8", timeout: 120000 }); return { status: r.status, out: String(r.stdout || "") + String(r.stderr || "") }; };
  const chosen = (out) => ((out.split(/\r?\n/).find((l) => /\(미리보기\) 확장 설치에 쓸 VS Code CLI: /.test(l)) || "").replace(/^.*VS Code CLI: /, "").trim());
  const real = fs.realpathSync(rec.cli);
  const canInstall = I.hasLocalPackageToolchain(ROOT) || !!I.currentVsix(fs.readdirSync(ROOT), REAL_VER); // 이 폴더에서 확장 설치를 할 수 있는가(없으면 미리보기가 보류를 알린다)
  const ruleLine = (dir) => "(미리보기) 이 확장이 마지막으로 켜졌던 자리의 설치본(" + dir + ")이 이번 설치가 바꾸는 폴더와 다른 자리이면, 확장 설치 뒤에 그것도 같은 판으로 맞춥니다.";
  const a = run();
  ok(a.status === 0 && sameP(chosen(a.out), real), "★★값이 하나도 없는 셸에서 띄운 설치기가 확장이 적어 둔 VS Code 를 스스로 찾음(종전: 못 찾음 — 사용자에게 다시 돌리라고 함)");
  const noteLine = a.out.split(/\r?\n/).find((l) => /VS Code 위치: 확장이 마지막으로 켜졌을 때 적어 둔 곳을 씁니다\(/.test(l)) || "";
  ok(!!noteLine && noteLine.includes("명령: ") && !/확장 폴더/.test(noteLine) && !/값이 없어/.test(a.out) && a.out.includes(ruleLine(inside)) === canInstall, "그렇게 찾았다는 것을 한 줄로 알림(명령만 적는다) · 마지막으로 켜졌던 설치본에 대해서는 어느 폴더가 이번 설치가 바꾸는 폴더가 될지 짐작하지 않고 규칙을 조건문 그대로 알림(구현 검증 6 ~ 8회차: 짐작이 실제 설치와 어긋났다)");
  ok(fs.readdirSync(bridge).join(",") === "vscode-host.json", "미리보기는 일하는 쪽 폴더에 아무것도 쓰지 않음(기록도 그대로)");
  const b = run({ CODE_CLI: rec.cli });
  ok(b.status === 0 && sameP(chosen(b.out), real) && !/적어 둔 곳을 씁니다/.test(b.out), "★사용자가 같은 파일을 CODE_CLI 로 직접 정한 경우에는 '적어 둔 곳을 쓴다'고 알리지 않음(구현 검증: 알렸다)");
  const c = run({ VSCODE_CWD: path.join(tmp, "gone-signal-8") });
  ok(c.status === 0 && sameP(chosen(c.out), real) && /적어 둔 곳을 씁니다/.test(c.out) && !/값이 없어/.test(c.out), "★신호 값이 있지만 낡은 셸: 기록으로 고르고 그렇게 알림 — '값이 없다'는 틀린 말을 하지 않음(구현 검증)");
  const d = run({ VSCODE_CWD: rec.root });
  ok(d.status === 0 && sameP(chosen(d.out), real) && !/적어 둔 곳을 씁니다/.test(d.out), "신호로 고른 경우에는 알리지 않음(종전과 같은 길)");
  // 마지막으로 켜졌던 설치본이 따로 둔 폴더에 있는 경우: 실제 설치가 그것에 할 일을 미리 알린다(실제 설치와 같은 판정)
  write(recReal(outside));
  const g = run();
  const gLine = ruleLine(outside);
  ok(g.status === 0 && g.out.includes(gLine) === canInstall && (canInstall || /확장 설치는 보류됩니다/.test(g.out)) && fs.readFileSync(path.join(outside, "package.json"), "utf8") === JSON.stringify({ publisher: META.publisher, name: META.name, version: REAL_VER }), "★★따로 둔 폴더의 같은 버전 설치본: 확장 설치를 할 수 있으면 미리보기가 '그 설치본이 이번 설치가 바꾸는 폴더와 다른 자리이면 그것도 같은 판으로 맞춘다'고 알리고, 확장 설치가 보류되는 자리(만들 도구도 설치 파일도 없음)에서는 알리지 않음(구현 검증 5회차 · 아무것도 바꾸지는 않는다)");
  const g2 = run({ VSCODE_CWD: rec.root });
  ok(g2.status === 0 && g2.out.includes(gLine) === canInstall, "신호로 VS Code 를 고른 셸에서도 같음(그 설치본을 맞추는 일은 VS Code 를 어느 길로 찾았는지와 무관하다)");
  const g3 = run({ CODE_CLI: rec.cli }), g4 = run({ CODEX_BRIDGE_EXTENSIONS_DIR: rec.extRoot });
  ok(g3.status === 0 && g4.status === 0 && [g3, g4].every((x) => !/마지막으로 켜졌던 자리의 설치본/.test(x.out)), "★사용자가 명령이나 확장 폴더를 직접 정했으면 미리보기가 그 설치본을 맞춘다고 예고하지 않음(명령을 직접 정하면 기록을 보지 않고 · 확장 폴더를 직접 정하면 그 설치본을 읽어 보되 쓰지 않는다)");
  write(recReal(outsideOld));
  const h = run();
  ok(h.status === 0 && !/마지막으로 켜졌던 자리의 설치본/.test(h.out), "따로 둔 폴더의 다른 버전 설치본: 미리보기는 말하지 않음(실제 설치가 그것을 어떻게 다룰지는 방금 바꾼 폴더가 정해져야 안다 — 모르는 것을 예고하지 않는다)");
  write(Object.assign(recReal(inside), { extensionId: "someone.else" }));
  const e = run();
  ok(e.status === 0 && !sameP(chosen(e.out), real) && !/적어 둔 곳을 씁니다/.test(e.out), "다른 확장의 이름이 적힌 기록은 쓰지 않음");
  write(Object.assign(recReal(inside), { execPath: "Code.exe", appRoot: "" }));
  const f = run();
  ok(f.status === 0 && !/적어 둔 곳을 씁니다/.test(f.out), "상대 경로가 적힌 기록은 쓰지 않음(구현 검증: 지금 폴더의 code 가 골라졌다)");
}

(async () => {
  needsBareHost = false;
  console.log("[9] 그 기록은 설치 파일과 저장소에 실리지 않음(이 PC 안의 위치가 밖으로 나가지 않게)");
  const ign = fs.readFileSync(path.join(ROOT, ".vscodeignore"), "utf8").split(/\r?\n/).map((l) => l.trim());
  const gitIgn = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8").split(/\r?\n/).map((l) => l.trim());
  ok(ign.includes("**/vscode-host.json*") && !ign.some((l) => /^!.*vscode-host/.test(l)), "설치 파일 제외 규칙에 그 이름으로 시작하는 파일이 어느 폴더에 있든 빠지게 적혀 있음(쓰는 도중의 임시 파일까지 · 되살리는 규칙 없음)");
  ok(gitIgn.includes("vscode-host.json*"), "저장소의 무시 규칙에도 그 이름으로 시작하는 파일이 있음");
  // 쓰는 쪽이 만드는 임시 파일의 이름이 그 규칙에 걸리는 꼴인가(기록 파일 이름 뒤에 덧붙인다) — 꼴이 바뀌면 규칙도 같이 봐야 한다
  ok(/const tmp = `\$\{file\}\.\$\{process\.pid\}\.\$\{Math\.random\(\)\.toString\(36\)\.slice\(2\)\}\.tmp`;/.test(outSrc), "쓰는 쪽의 임시 파일 이름은 기록 파일 이름 뒤에 덧붙인 꼴(그 이름으로 시작한다)");
  let vsce = null;
  try { vsce = require("@vscode/vsce"); } catch { vsce = null; }
  if (!vsce) console.log("  · (건너뜀) 설치 파일을 고르는 도구가 이 폴더에 없어 실제 선별은 돌리지 않음");
  else {
    // 구현 검증의 입력: 일하는 쪽 폴더를 저장소 안(허용 목록의 폴더 아래)으로 지정해 그 기록이 거기 놓였다 → 실제 선별 결과에 없어야 한다
    const pkg = path.join(tmp, "pkg");
    fs.mkdirSync(path.join(pkg, "codex-plugin", "codex-peek", "local-runtime"), { recursive: true });
    fs.mkdirSync(path.join(pkg, "out"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "x", publisher: "p", version: "0.0.1", engines: { vscode: "^1.80.0" }, main: "./out/extension.js", activationEvents: ["onStartupFinished"] }));
    fs.writeFileSync(path.join(pkg, "out", "extension.js"), "module.exports={};");
    fs.writeFileSync(path.join(pkg, ".vscodeignore"), fs.readFileSync(path.join(ROOT, ".vscodeignore"), "utf8"));
    fs.writeFileSync(path.join(pkg, "codex-plugin", "codex-peek", "local-runtime", "vscode-host.json"), "{}");
    fs.writeFileSync(path.join(pkg, "codex-plugin", "codex-peek", "local-runtime", "other.json"), "{}");
    fs.writeFileSync(path.join(pkg, "vscode-host.json"), "{}");
    // 구현 검증 2회차의 입력: 쓰다가 끊겨 남은 임시 파일(같은 위치가 들어 있다)
    fs.writeFileSync(path.join(pkg, "codex-plugin", "codex-peek", "local-runtime", "vscode-host.json.1234.abcd.tmp"), "{}");
    fs.writeFileSync(path.join(pkg, "vscode-host.json.5678.efgh.tmp"), "{}");
    try {
      const files = (await vsce.listFiles({ cwd: pkg, packageManager: vsce.PackageManager.None })).map((f) => String(f).replace(/\\/g, "/"));
      ok(!files.some((f) => /(^|\/)vscode-host\.json/.test(f)) && files.includes("codex-plugin/codex-peek/local-runtime/other.json") && files.includes("out/extension.js"), "★★(실행) 실제 선별 결과에 그 기록도, 쓰다 남은 임시 파일도 없음 — 허용 목록의 폴더 아래에 놓여도 · 맨 위에 놓여도(같은 폴더의 다른 파일과 실행 파일은 실림 · 구현 검증: 실렸다)");
    } catch (e) { ok(false, "설치 파일 선별 실행 실패: " + String(e && e.message || e).slice(0, 200)); }
  }
  // ── 아래 다섯 묶음은 줄이기 전의 판(131개)에 없던 시험이다 — 그 뒤의 구현 검증(6회차부터)에서 새로 생긴 동작만 본다. 새로 쓰는 시험은 기능 하나에 여덟 개 이하(사용자 고정 계약) ──
  console.log("[10] 설치기 — 쓰지 않는 자리의 설치본도 설치 결과에 남김(작업 사본 · 직접 둔 폴더 · 연결 · 직접 정한 확장 폴더 밖 · 읽지 못한 위치 기록)");
  {
    const rec = mkVscode("keep-rec");
    const putReal = (dir, body, ver = REAL_VER) => { putExt(dir, REAL_ID, ver); fs.mkdirSync(path.join(dir, "out"), { recursive: true }); fs.mkdirSync(path.join(dir, "bridge"), { recursive: true }); fs.writeFileSync(path.join(dir, "out", "extension.js"), body); fs.writeFileSync(path.join(dir, "bridge", "codex-bridge.js"), body); };
    const realHost = (extPath) => ({ execPath: rec.exec, appRoot: rec.appRoot, extensionPath: extPath, extensionId: REAL_ID, version: REAL_VER });
    const mustNotWrite = () => { throw new Error("부르면 안 됨"); };
    const T = path.join(rec.extRoot, REAL_ID + "-" + REAL_VER); putReal(T, "OLD");
    const tOk = I.overlaySameVersionExtension(ROOT, T, REAL_ID, REAL_VER, path.join(tmp, "keep-bak")).ok;   // 방금 바꾼 폴더 노릇 — 이번 판과 같다
    // 그 설치본에 한 일과, 그것을 받은 설치 뒤의 확인
    const chain = (copy) => { const a = I.alsoUpdateLastActiveCopy(copy, REAL_ID, REAL_VER, { log: () => {}, sourceRoot: ROOT, overlayImpl: mustNotWrite }); return { a, v: I.verifyInstalledExtension({ state: "updated", how: "vsix", codeCli: rec.cli, extensionId: REAL_ID, version: REAL_VER, target: T, also: a }, ROOT) }; };
    const stillOld = (dir) => fs.readFileSync(path.join(dir, "bridge", "codex-bridge.js"), "utf8") === "OLD";
    const G = path.join(tmp, "keep-git", REAL_ID + "-" + REAL_VER); putReal(G, "OLD"); fs.mkdirSync(path.join(G, ".git"), { recursive: true });
    const cG = I.lastActiveCopy(realHost(G), REAL_ID, REAL_VER, T, { sourceRoot: ROOT });
    const rG = chain(cG);
    ok(tOk && cG.state === "protected" && rG.a && rG.a.state === "protected" && rG.a.target === G && stillOld(G) && rG.v.state === "differs" && rG.v.alsoWhy === "protected" && I.buildInstallResult({ state: "updated", how: "vsix" }, rG.v, REAL_VER, ROOT).ext.verified === "differs" && I.previewAlsoLine(true, cG, REAL_VER) === null, "★★(실행) 작업 사본인 설치본(.git 이 있다 · 같은 버전 · 옛 파일): 쓰지 않고 설치 결과는 '다름' — 미리보기도 맞춘다고 예고하지 않음(구현 검증 6회차: 볼 것이 없다고 넘겨 '바꿨다 · 같다'로 적혔고 그 창에 실행 파일을 옛 판으로 되돌리는 단추가 열렸다)");
    const F = path.join(tmp, "keep-plain", "codex-peek-copy"); putReal(F, "OLD");
    const rF = chain(I.lastActiveCopy(realHost(F), REAL_ID, REAL_VER, T, { sourceRoot: ROOT }));
    ok(rF.a && rF.a.state === "foreign" && rF.a.target === F && stillOld(F) && rF.v.state === "differs" && rF.v.alsoWhy === "foreign", "★(실행) 직접 둔 폴더의 설치본(이름이 설치된 확장의 꼴이 아님): 쓰지 않고 설치 결과는 '다름'(이름은 쓰는지를 정할 뿐 알릴 대상인지는 정하지 않는다 — 구현 검증 8회차)");
    const L = path.join(tmp, "keep-link", REAL_ID); fs.mkdirSync(path.dirname(L), { recursive: true });
    let madeLink = false;
    try { fs.symlinkSync(G, L, isWin ? "junction" : "dir"); madeLink = true; } catch { madeLink = false; }
    if (!madeLink) console.log("  · (건너뜀) 이 환경에서는 폴더 연결을 만들 수 없어 연결인 설치본의 확인은 돌리지 않음");
    else {
      const cL = I.lastActiveCopy(realHost(L), REAL_ID, REAL_VER, T, { sourceRoot: ROOT });
      const rL = chain(cL);
      ok(cL.state === "linked" && cL.dir === L && rL.a && rL.a.state === "linked" && stillOld(G) && rL.v.state === "differs" && rL.v.alsoWhy === "linked", "★★(실행) 그 자리가 작업 사본으로 이어진 연결(이름에 버전 꼬리가 없어도): 연결 너머에 쓰지 않고 설치 결과는 '다름'(구현 검증 7 · 8회차: 볼 것이 없다고 넘겨 그 창에 되돌리는 단추가 열렸다)");
    }
    const O = path.join(tmp, "keep-outside", REAL_ID + "-" + REAL_VER); putReal(O, "OLD");
    const cO = I.lastActiveCopy(realHost(O), REAL_ID, REAL_VER, T, { sourceRoot: ROOT, noWrite: true });
    const rO = chain(cO);
    const O2 = path.join(tmp, "keep-outside-same", REAL_ID + "-" + REAL_VER); putReal(O2, "OLD");
    const o2Ok = I.overlaySameVersionExtension(ROOT, O2, REAL_ID, REAL_VER, path.join(tmp, "keep-bak2")).ok;   // 이미 이번 판과 같은 설치본
    const aO2 = I.alsoUpdateLastActiveCopy(I.lastActiveCopy(realHost(O2), REAL_ID, REAL_VER, T, { sourceRoot: ROOT, noWrite: true }), REAL_ID, REAL_VER, { log: () => {}, sourceRoot: ROOT, overlayImpl: mustNotWrite });
    ok(cO.state === "outside" && rO.a && rO.a.state === "outside" && stillOld(O) && rO.v.state === "differs" && rO.v.alsoWhy === "outside" && o2Ok && aO2 === null && I.previewAlsoLine(true, cO, REAL_VER) === null, "★★(실행) 확장 폴더를 직접 정한 설치: 그 밖에 있는 설치본에는 쓰지 않되, 이번 판과 다르면 '다름'으로 남기고 읽어서 같으면 알릴 것이 없음(구현 검증 10회차: 그 설치에서 기록을 통째로 보지 않아 그 창에 되돌리는 단추가 열렸다)");
    // 읽기가 잠깐 실패한 대조를 그대로 믿지 않는다: 화면 쪽 목록을 못 읽어 실행 파일만 견준 대조는 '같음 확인'이 아니고(다시 견준다), 파일 하나를 못 읽어 다르게 나온 대조 뒤에 온전히 같으면 같다
    let n1 = 0, n2 = 0;
    const aPartial = I.alsoUpdateLastActiveCopy(cO, REAL_ID, REAL_VER, { log: () => {}, sourceRoot: ROOT, overlayImpl: mustNotWrite, compareImpl: (s, d) => { n1++; const c = I.compareInstalledExtension(s, d); return n1 === 1 ? { checked: c.checked - c.screenChecked, differ: [], screenChecked: 0 } : c; } });
    const aFlaky = I.alsoUpdateLastActiveCopy(I.lastActiveCopy(realHost(O2), REAL_ID, REAL_VER, T, { sourceRoot: ROOT, noWrite: true }), REAL_ID, REAL_VER, { log: () => {}, sourceRoot: ROOT, overlayImpl: mustNotWrite, compareImpl: (s, d) => { n2++; const c = I.compareInstalledExtension(s, d); return n2 === 1 ? Object.assign({}, c, { differ: ["out/extension.js"] }) : c; } });
    ok(aPartial && aPartial.state === "outside" && n1 === 3 && aFlaky === null && n2 === 2, "★★(실행) 그 읽어서 견주기는 한 번의 읽기 실패에 흔들리지 않음: 화면 쪽을 빼고 견준 첫 대조를 같음으로 믿지 않고 다시 견줘 다름으로 남기며, 한 번 다르게 나온 뒤 온전히 같으면 알릴 것이 없음(구현 검증 11회차: 첫 대조를 그대로 믿어 다른 판을 같다고, 같은 판을 다르다고 적었다)");
    const cU = I.lastActiveCopy({ unreadable: true }, REAL_ID, REAL_VER, T, { sourceRoot: ROOT });
    const rU = chain(cU);
    ok(cU.state === "unsure" && cU.dir === null && rU.a && rU.a.state === "unsure" && rU.a.target === null && rU.v.state === "differs" && rU.v.alsoWhy === "unsure" && rU.v.differ.length === 0, "★위치 기록을 끝내 읽지 못한 설치: 어느 자리인지 모르는 채로 '모름'이고, 견줄 자리가 없어도 설치 결과는 '다름'(구현 검증 9회차)");
  }

  console.log("[11] 설치기 — 위치 기록 읽기(다시 해 보기 · 끝내 읽지 못함)");
  {
    const d = path.join(tmp, "read-retry"); fs.mkdirSync(d, { recursive: true });
    const hostFile = path.join(d, "vscode-host.json");
    const good = { schema: "vscode-host-v1", execPath: "C:\\v\\Code.exe", appRoot: "C:\\v\\resources\\app", extensionPath: "C:\\v\\data\\extensions\\" + ID + "-0.1.110", extensionId: ID, version: "0.1.110", ts: "t" };
    fs.writeFileSync(hostFile, JSON.stringify(good));
    let rdc = 0;
    const rRetry = I.readVscodeHost(d, "win32", fsWith({ readFileSync: (p, o) => { if (p === hostFile && ++rdc < 2) throw boom("EBUSY"); return fs.readFileSync(p, o); } }));
    ok(rRetry && rRetry.extensionPath === good.extensionPath && rdc === 2, "★한 번의 읽기 실패 뒤에 읽히면 그 기록을 받음(구현 검증 9회차: 다시 해 보지 않고 없는 것으로 쳐, 마지막으로 켜졌던 설치본이 결과에서 빠졌다)");
    const rNever = I.readVscodeHost(d, "win32", fsWith({ readFileSync: (p, o) => { if (p === hostFile) throw boom("EACCES"); return fs.readFileSync(p, o); } }));
    ok(rNever && rNever.unreadable === true && I.recordedCodeClis(rNever, "win32").length === 0 && I.readVscodeHost(path.join(tmp, "read-none"), "win32") === null, "★★파일은 있는데 끝내 읽지 못하면 '없음'이 아니라 '읽지 못함'으로 돌려줌 — 그 기록으로는 VS Code 후보를 내지 않음 · 파일이 없으면 종전처럼 '없음'");
  }

  console.log("[12] 설치기 — 같은 버전 덮어 넣기의 주 대상이 저장소의 작업 사본이면 덮지 않음");
  {
    const dGit = path.join(tmp, "co-git"); fs.mkdirSync(path.join(dGit, ".git"), { recursive: true });
    const dFile = path.join(tmp, "co-file"); fs.mkdirSync(dFile, { recursive: true }); fs.writeFileSync(path.join(dFile, ".git"), "gitdir: elsewhere");
    const dPlain = path.join(tmp, "co-plain"); fs.mkdirSync(dPlain, { recursive: true });
    let tries = 0;
    const unsure = I.checkoutState(dPlain, fsWith({ lstatSync: () => { tries++; throw boom("EACCES"); } }));
    ok(I.checkoutState(dGit) === "yes" && I.checkoutState(dFile) === "yes" && I.checkoutState(dPlain) === "no" && unsure === "unsure" && tries === 5, "그 폴더가 저장소의 작업 사본인가의 세 답: 바로 아래에 .git 이 있으면(폴더든 파일이든) 있다 · 없으면 없다 · 다섯 번 해 봐도 읽지 못하면 모름");
    const bodyAll = instSrc.slice(instSrc.indexOf("function tryInstallVsix("));
    const endAt = bodyAll.indexOf("\nfunction ", 10);
    const body = endAt > 0 ? bodyAll.slice(0, endAt) : bodyAll;
    ok(/const targetIs = checkoutState\(target\);\s+if \(targetIs === "yes"\) \{[\s\S]{0,400}?return step\(true, "not-updated", "target-checkout"\);\s+\}\s+if \(targetIs === "unsure"\) \{[\s\S]{0,400}?return step\(false, "not-updated", "overlay-failed"\);\s+\}\s+const over = overlaySameVersionExtension\(__dirname, target, extensionId, version\);/.test(body) && /const host = hostRaw && hostRaw\.unreadable \? hostRaw : /.test(body) && Array.isArray(I.EXT_WHY_TEXT["target-checkout"]) && I.EXT_WHY_TEXT["target-checkout"].length === 2, "★★배선: 주 대상이 작업 사본이면 덮어 넣기를 부르기 전에 부분 설치(까닭 target-checkout)로, 작업 사본인지 끝내 확인하지 못했으면 덮어 넣기 실패로 끝남(구현 검증 7 ~ 9회차: 사용자가 고친 작업 사본의 파일을 덮었다) · 끝내 읽지 못한 위치 기록은 버리지 않고 넘김 · 그 까닭의 끝줄 글이 있음");
  }

  console.log("[13] 설치 끝줄 — 마지막으로 켜졌던 설치본을 맞추지 못했으면 그 까닭과 할 일을 적음");
  {
    const V = (differ, alsoWhy) => ({ state: "differs", checked: 94, differ, target: "T", screenChecked: 30, alsoWhy });
    const end = (ext, verify) => I.installEndLines(ext, verify, "").join("\n");
    const RERUN = "이번 설치를 마치려면 설치를 다시 돌려 주세요";
    const eS = end({ state: "updated", how: "vsix", staleBuild: true }, V([], "stale-build"));
    ok(/부분 설치/.test(eS) && !/파일 \d+개/.test(eS) && eS.includes("마지막으로 켜졌던 자리의 설치본은 이번 판으로 맞추지 못했습니다") && eS.includes("전에 만들어 둔 설치 파일(VSIX)로 설치했습니다 — 그래서 이 확장이 마지막으로 켜졌던 자리의 설치본에는 넣지 않았습니다.") && /npm install/.test(eS) && !eS.includes("화면은 다른 판으로 돌고") && eS.includes("그 설치본이 이번 판과 같은지는 설치기가 확인하지 못했습니다") && eS.includes(RERUN), "★★다른 파일이 하나도 없으면 파일 수를 적지 않고 까닭을 적으며, 화면이 다른 판으로 돈다고 단정하지 않음 — 확장 만들기가 실패한 채 진행한 설치(구현 검증 6 · 7회차)");
    const eP = end({ state: "updated", how: "vsix" }, V([], "protected")), eL = end({ state: "updated", how: "vsix" }, V([], "linked")), eF = end({ state: "updated", how: "vsix" }, V([], "foreign")), eOut = end({ state: "updated", how: "vsix", vsixFresh: true }, V(["out/extension.js"], "outside"));
    const eO = end({ state: "updated", how: "vsix", vsixFresh: true }, V(["out/extension.js", "bridge/a.js"], "other-version"));   // vsixFresh = 이번 설치에서 설치 파일을 새로 만들었다(그때만 그 파일을 넣으라고 안내한다)
    const eT = end({ state: "not-updated", why: "target-checkout" }, { state: "unchecked", checked: 0, differ: [], target: null });
    ok(eP.includes("저장소의 작업 사본(.git 이 있음)이라 이번 설치가 쓰지 않았습니다") && eL.includes("다른 곳으로 이어진 연결이라 이번 설치가 쓰지 않았습니다") && eF.includes("폴더 이름이 설치된 확장의 꼴이 아니라") && eOut.includes("직접 정한 확장 폴더 밖에 있어 이번 설치가 쓰지 않았고") && /파일 2개/.test(eO) && eO.includes("다른 버전이라 이번 설치가 바꾸지 않았습니다") && eO.includes("'확장: VSIX에서 설치'") && eT.includes("VS Code 가 쓰는 확장 폴더가 저장소의 작업 사본(.git 이 있음)이라 설치기가 덮지 않았습니다"), "까닭마다 그 까닭과 할 일을 적음: 작업 사본 · 연결 · 직접 둔 폴더 · 직접 정한 확장 폴더 밖 · 다른 버전(실제로 다른 파일이 있으면 그 수도) · 주 대상이 작업 사본");
    ok([eP, eL, eF, eOut, eO, eT].every((t) => /누르지 마세요/.test(t) && !t.includes(RERUN)) && I.DONT_PRESS.includes(RERUN) && !I.DONT_PRESS_NO_RERUN.includes(RERUN), "★다시 돌려도 바뀌지 않는 까닭에는 단추 주의만 적고 '설치를 다시 돌려 주세요'를 붙이지 않음(구현 검증 7 · 8회차: 할 일 줄은 다시 돌려도 소용없다고 하는데 두 줄 뒤에서 다시 돌리라고 했다)");
    const eN = end({ state: "updated", how: "vsix" }, { state: "differs", checked: 94, differ: ["out/ui.js"], target: "T" });
    const eU = end({ state: "updated", how: "vsix" }, V([], "처음-보는-이름"));
    ok(/파일 1개/.test(eN) && eN.includes("설치는 끝났지만 설치된 확장의 파일이 지금 폴더의 파일과 다릅니다.") && !/마지막으로 켜졌던/.test(eN) && eN.includes(RERUN) && /부분 설치/.test(eU) && !/설치 완료/.test(eU) && eU.includes("읽지 못해 맞추지 못했습니다"), "그 까닭이 없는 보통의 '다름'은 종전 글 그대로 · 모르는 이름의 까닭이어도 '설치 완료'가 아니라 부분 설치");
    // 이번 설치에서 설치 파일을 새로 만들지 못한 설치(만들기 실패 · 만들 도구 없이 전부터 있던 파일을 씀): 그 파일을 그 창에 넣으라고 하지 않는다
    const eOS = end({ state: "updated", how: "overlay", staleBuild: true }, V(["out/extension.js"], "outside")), eVS = end({ state: "updated", how: "vsix", staleBuild: true }, V(["out/a.js"], "other-version")), eOB = end({ state: "updated", how: "overlay" }, V(["out/extension.js"], "outside"));
    ok([eOS, eVS, eOB].every((t) => t.includes("'npm install --include=dev' 를 실행한 뒤 설치를 다시 돌려 주세요") && !t.includes("골라 넣어 주세요") && t.includes("이번 판으로 만든 것인지 설치기가 확인하지 못했습니다") && t.includes(RERUN)) && eOS.includes("직접 정한 확장 폴더 밖에 있어") && eOS.includes("지금 폴더에 있던 파일을 그대로 넣었습니다") && eVS.includes("다른 버전이라 이번 설치가 바꾸지 않았습니다") && eVS.includes("전에 만들어 둔 설치 파일(VSIX)로 설치했습니다") && !eOB.includes("확장 만들기(빌드)가 실패해"), "★★설치 파일을 이번 설치에서 새로 만들지 못했으면(확장 만들기 실패 · 만들 도구가 없어 전부터 있던 파일을 씀) 그 파일을 그 창에 넣으라고 하지 않음 — 먼저 새로 만들어 설치를 돌리라고 하고, 그 파일이 이번 판인지 확인하지 못했다고 밝힘(구현 검증 12 · 13회차: 옛 설치 파일을 유일한 복구 방법으로 안내했고, 그대로 넣으면 그 설치본이 더 옛 판이 됐다) · 그 명령은 개발용 도구까지 받게 적음(14회차: 개발용을 빼고 받는 셸에서는 도구가 받아지지 않아 같은 안내가 되풀이됐다)");
  }

  console.log("[14] 설치기 — 같은 확장 폴더에 이번 판과 같은 이번 버전의 설치본이 있으면, 방금 바꾼 폴더로 찾은 것이 다른 확장 폴더여도 볼 것이 없음");
  {
    const rec = mkVscode("sib-rec");
    const putReal = (dir, body, ver = REAL_VER) => { putExt(dir, REAL_ID, ver); fs.mkdirSync(path.join(dir, "out"), { recursive: true }); fs.mkdirSync(path.join(dir, "bridge"), { recursive: true }); fs.writeFileSync(path.join(dir, "out", "extension.js"), body); fs.writeFileSync(path.join(dir, "bridge", "codex-bridge.js"), body); };
    const realHost = (extPath) => ({ execPath: rec.exec, appRoot: rec.appRoot, extensionPath: extPath, extensionId: REAL_ID, version: REAL_VER });
    // 셸이 확장 폴더를 A 로 정해 둔 설치: VS Code 명령은 A 에 이번 버전을 넣었고(aNew), 설치기는 후보(홈)에 전부터 있던 같은 판 B 를 방금 바꾼 폴더로 찾는다
    const A = path.join(tmp, "sib-shell-dir");
    const aOld = path.join(A, REAL_ID + "-0.0.9"); putReal(aOld, "OLD", "0.0.9");   // 기록의 설치본(옛 버전)
    const aNew = path.join(A, REAL_ID + "-" + REAL_VER); putReal(aNew, "OLD");
    const B = path.join(rec.extRoot, REAL_ID + "-" + REAL_VER); putReal(B, "OLD");
    const okA = I.overlaySameVersionExtension(ROOT, aNew, REAL_ID, REAL_VER, path.join(tmp, "sib-bak-a")).ok;
    const okB = I.overlaySameVersionExtension(ROOT, B, REAL_ID, REAL_VER, path.join(tmp, "sib-bak-b")).ok;
    const c = I.lastActiveCopy(realHost(aOld), REAL_ID, REAL_VER, B, { sourceRoot: ROOT });
    const a = I.alsoUpdateLastActiveCopy(c, REAL_ID, REAL_VER, { log: () => {}, sourceRoot: ROOT, overlayImpl: () => { throw new Error("부르면 안 됨"); } });
    ok(okA && okB && c.state === "none" && a === null, "★★셸이 확장 폴더를 정해 둔 설치의 버전 올리기: 기록의 옛 버전 옆에 방금 깔린 이번 판이 있으면 볼 것이 없음 — 설치기가 방금 바꾼 폴더로 찾은 것이 홈에 전부터 있던 같은 판이어도(구현 검증 10회차: 이웃을 증거로 보는 것을 '방금 바꾼 폴더를 모를 때'로 좁혔더니 이 정상적인 설치가 부분 설치로 바뀌었다)");
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 무해 */ }
  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  if (fail) process.exit(1);
})();
