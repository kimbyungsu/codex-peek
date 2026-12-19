// 설치 결과를 사실대로 적기(D-2026-12-05-install-truth) — 설치기(install.js) 도우미의 순수 판단. 사용자 지적 2026-11-30 · 12-05:
// 설치가 화면 쪽(VS Code 확장)에 들어가지 않았는데도 끝줄이 '설치 완료'였고, 그 뒤 창을 열면 하네스가 '어느 쪽이 나중인지 모른다'고 물었다(실사고 2026-11-27 · 11-29).
// 실제 설치기를 돌리는 확인은 tests/install.test.js [10] · 확장이 켜질 때의 판정은 tests/install-half.test.js.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const INSTALL = path.join(__dirname, "..", "install.js");
const I = require(INSTALL);
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");

console.log("[1] 화면 쪽 파일 목록 · 설치된 폴더 견주기 · 설치 결과 기록 · 끝줄");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbtest_truth_"));
  const srcRoot = path.join(tmp, "src"), extDir = path.join(tmp, "ext");
  const put = (root, rel, body) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  // 지금 폴더(설치기 폴더) 흉내: 화면 쪽 2개 + 실리지 않는 것들 · 실행 파일 2개
  put(srcRoot, "out/extension.js", "E2"); put(srcRoot, "out/ui.js", "U2");
  put(srcRoot, "out/extension.js.map", "m"); put(srcRoot, "out/smoke_x.js", "s"); put(srcRoot, "out/a.test.js", "t"); put(srcRoot, "out/work/deep.js", "d"); put(srcRoot, "out/note.txt", "n");
  put(srcRoot, "bridge/a.js", "A2"); put(srcRoot, "bridge/b.js", "B2");
  ok(JSON.stringify(I.screenFileSet(srcRoot)) === JSON.stringify(["out/extension.js", "out/ui.js"]), "화면 쪽 파일 = out/ 맨 위의 컴파일 산출물만(지도 파일 · 스모크 · 시험 · 아래 폴더 · 다른 꼴은 뺌 — 설치 파일에 실리는 것과 같은 규칙)");
  ok(I.screenFileSet(path.join(tmp, "nowhere")).length === 0, "out/ 이 없으면 빈 목록");
  // 설치된 확장 폴더 흉내
  const BR = ["a.js", "b.js"];
  put(extDir, "out/extension.js", "E2"); put(extDir, "out/ui.js", "U2"); put(extDir, "bridge/a.js", "A2"); put(extDir, "bridge/b.js", "B2");
  const same = I.compareInstalledExtension(srcRoot, extDir, BR);
  ok(same.checked === 4 && same.differ.length === 0 && same.screenChecked === 2, "설치된 확장 폴더를 화면 쪽 파일과 확장이 품은 실행 파일까지 견줌(4개 모두 같음 · 그중 화면 쪽 2개)");
  // 지금 폴더에 화면 쪽 파일이 없는 경우(받아만 두고 만들지 않은 소스 · out 은 저장소에 올리지 않는다): 설치된 확장의 화면 쪽이 옛 판이어도 견줄 것이 없다 — '같다'고 하지 않는다
  const bare = path.join(tmp, "bare"); put(bare, "bridge/a.js", "A2"); put(bare, "bridge/b.js", "B2");
  const bareCmp = I.compareInstalledExtension(bare, extDir, BR);
  ok(bareCmp.differ.length === 0 && bareCmp.checked === 2 && bareCmp.screenChecked === 0, "★지금 폴더에 화면 쪽 파일이 없으면 실행 파일만 견준 것(화면 쪽 견준 수 0)");
  // 설치기가 실제로 쓰는 견주기(실행 파일 목록 전부): 깨끗이 받아 온 소스(화면 쪽 파일 없음)에서 설치된 확장의 화면 쪽이 옛 판이어도 '같다'가 아니라 '실행 파일만 같음'
  const cleanSrc = path.join(tmp, "clean"), oldExt = path.join(tmp, "oldext");
  for (const f of I.BRIDGE_SCRIPTS) { put(cleanSrc, "bridge/" + f, "B:" + f); put(oldExt, "bridge/" + f, "B:" + f); }
  put(oldExt, "out/extension.js", "옛 화면");
  const vClean = I.verifyInstalledExtension({ ok: true, state: "updated", how: "overlay", target: oldExt }, cleanSrc);
  ok(vClean.state === "bridge-same" && vClean.checked === I.BRIDGE_SCRIPTS.length && vClean.screenChecked === 0 && vClean.differ.length === 0, "★★화면 쪽을 한 파일도 견주지 못했으면 '같다'가 아니라 '실행 파일만 같음'(구현 검증 1회차의 입력 — 설치된 확장의 화면 쪽은 옛 판)");
  put(cleanSrc, "out/extension.js", "새 화면");
  const vDiff = I.verifyInstalledExtension({ ok: true, state: "updated", how: "overlay", target: oldExt }, cleanSrc);
  put(oldExt, "out/extension.js", "새 화면");
  const vSame = I.verifyInstalledExtension({ ok: true, state: "updated", how: "overlay", target: oldExt }, cleanSrc);
  ok(vDiff.state === "differs" && vDiff.differ.join() === "out/extension.js" && vSame.state === "same" && vSame.screenChecked === 1, "화면 쪽 파일이 있으면 견주어 다름 · 같음을 가림");
  put(extDir, "out/ui.js", "U1"); fs.unlinkSync(path.join(extDir, "bridge", "b.js"));
  const diff = I.compareInstalledExtension(srcRoot, extDir, BR);
  ok(diff.differ.join() === "out/ui.js,bridge/b.js", "★내용이 다른 파일과 없는 파일을 모두 '다름'으로 셈");
  // 견주기는 '바꿨다'고 한 경우에만 · 폴더를 못 찾으면 견주지 못함
  ok(I.verifyInstalledExtension({ ok: true, state: "not-updated", why: "cli-not-found" }, srcRoot).state === "unchecked" && I.verifyInstalledExtension({ ok: true, state: "not-updated", why: "install-failed", target: extDir }, srcRoot).state === "unchecked", "화면 쪽을 못 바꾼 경우는 견주지 않음(대상 폴더를 알고 있어도 — 견준 것으로 적지 않는다)");
  ok(I.verifyInstalledExtension({ ok: true, state: "updated", how: "vsix" }, srcRoot).state === "unchecked", "설치된 폴더를 찾지 못하면 '견주지 못함'(같다고도 다르다고도 하지 않음)");
  put(extDir, "out/ui.js", "U2"); put(extDir, "bridge/b.js", "B2");
  // (verifyInstalledExtension 은 설치기의 실제 실행 파일 목록으로 견주므로, 흉내 폴더에서는 목록을 받는 compareInstalledExtension 으로 같은 판단을 확인했다)
  // 설치 결과 기록
  const r1 = I.buildInstallResult({ ok: true, state: "not-updated", why: "cli-not-found" }, { state: "unchecked", checked: 0, differ: [], target: null }, "0.1.110", srcRoot, BR, "2026-12-05T00:00:00.000Z");
  ok(r1.schema === "install-result-v1" && r1.version === "0.1.110" && r1.ts === "2026-12-05T00:00:00.000Z" && r1.ext.step === "not-updated" && r1.ext.why === "cli-not-found" && r1.ext.verified === "unchecked", "기록: 이 설치가 화면 쪽을 못 바꿨다는 것과 이유");
  ok(r1.bridgeFp === I.bridgeGenerationFp({ "a.js": sha1("A2"), "b.js": sha1("B2") }) && JSON.stringify(r1.screen) === JSON.stringify({ "out/extension.js": sha1("E2"), "out/ui.js": sha1("U2") }), "★기록: 일하는 쪽에 넣은 세대 값(설치 기록의 지문 표와 같은 식) · 화면 쪽에 넣으려던 파일의 지문");
  const r2 = I.buildInstallResult({ ok: true, state: "updated", staleBuild: true }, { state: "differs", checked: 4, differ: ["out/ui.js"], target: extDir }, "0.1.110", srcRoot, BR);
  ok(r2.ext.step === "updated" && r2.ext.why === null && r2.ext.verified === "differs" && r2.ext.differ === 1 && r2.ext.staleBuild === true, "기록: 바꿨지만 견주니 달랐다는 것(남아 있던 파일로 설치)");
  ok(I.buildInstallResult({ ok: true, state: "updated" }, { state: "same", checked: 2, differ: [], target: extDir }, "0.1.110", path.join(tmp, "nowhere"), BR).screen === null, "화면 쪽 파일이 없는 설치 묶음이면 화면 쪽 지문은 비움");
  // 끝줄
  const note = "(훅 안내)";
  const done = I.installEndLines({ ok: true, state: "updated" }, { state: "same", checked: 94, differ: [], target: extDir }, note).join("\n");
  ok(/설치 확인: 설치된 확장의 파일 94개가 지금 폴더의 파일과 같습니다/.test(done) && /\n설치 완료\. VS Code에서 'Developer: Reload Window'/.test(done) && done.endsWith(note) && !/부분 설치/.test(done), "★화면 쪽까지 바꾸고 견주어 같을 때만 '설치 완료'(견준 수를 함께)");
  const unk = I.installEndLines({ ok: true, state: "updated" }, { state: "unchecked", checked: 0, differ: [], target: null }, note).join("\n");
  ok(/설치된 확장 폴더를 찾지 못해 파일을 견주지는 못했습니다/.test(unk) && /설치 완료\./.test(unk), "바꿨지만 견주지 못했으면 그 사실을 적고 '설치 완료'");
  const staleOk = I.installEndLines({ ok: true, state: "updated", staleBuild: true, how: "vsix" }, { state: "same", checked: 94, differ: [], target: extDir }, note).join("\n");
  ok(/빌드\)가 실패해, 전에 만들어 둔 설치 파일\(VSIX\)로 설치했습니다 — 방금 고친 소스의 내용이 아닐 수 있습니다/.test(staleOk) && /설치 완료\./.test(staleOk) && !/빌드\)가 실패해/.test(done), "★빌드가 실패해 전에 만들어 둔 파일로 설치했으면, 두 곳이 같아도 그 사실을 끝줄에 적음(빌드가 성공한 설치에는 없음)");
  const bsame = I.installEndLines({ ok: true, state: "updated" }, { state: "bridge-same", checked: 64, differ: [], target: extDir, screenChecked: 0 }, note).join("\n");
  ok(/확장이 품은 실행 파일 64개는 지금 폴더의 파일과 같습니다\. 화면 쪽 파일은 지금 폴더에 만들어 둔 것이 없어 견주지 못했습니다/.test(bsame) && !/설치된 확장의 파일 64개가 지금 폴더의 파일과 같습니다/.test(bsame) && /설치 완료\./.test(bsame), "★★화면 쪽을 한 파일도 견주지 못했으면 '모두 같다'고 적지 않음 — 실행 파일만 같다는 것과 화면 쪽은 견주지 못했다는 것을 적음(구현 검증 1회차 지적)");
  const staleOv = I.installEndLines({ ok: true, state: "updated", staleBuild: true, how: "overlay" }, { state: "same", checked: 94, differ: [], target: extDir, screenChecked: 30 }, note).join("\n");
  const staleVx = I.installEndLines({ ok: true, state: "updated", staleBuild: true, how: "vsix" }, { state: "same", checked: 94, differ: [], target: extDir, screenChecked: 30 }, note).join("\n");
  ok(/지금 폴더에 있던 파일을 그대로 넣었습니다/.test(staleOv) && !/설치 파일\(VSIX\)로 설치했습니다/.test(staleOv) && /전에 만들어 둔 설치 파일\(VSIX\)로 설치했습니다/.test(staleVx) && !/그대로 넣었습니다/.test(staleVx), "빌드가 실패했을 때 무엇을 넣었는지는 길에 맞게 적음(같은 버전 덮어 넣기 = 지금 폴더의 파일 · 설치 명령 = 전에 만든 설치 파일)");
  const part = I.installEndLines({ ok: true, state: "not-updated", why: "cli-not-found" }, { state: "unchecked", checked: 0, differ: [], target: null }, note).join("\n");
  ok(/단추가 보여도 누르지 마세요 — 그 단추는 방금 넣은 실행 파일을 그 창\(화면 쪽\)이 가진 파일로 바꿉니다\. 이번 설치를 마치려면 설치를 다시 돌려 주세요/.test(part) && !/누르지 마세요/.test(done) && !/옛 판으로 되돌아/.test(part), "★화면 쪽을 못 바꾼 설치의 끝줄은 '창을 다시 열었을 때 덮는 단추를 누르지 말라'고 미리 알림(이 판보다 앞선 옛 화면은 설치 결과 기록을 읽지 못해 그 단추를 낼 수 있다 — 구현 검증 1회차 지적)");
  ok(/⚠️ 부분 설치/.test(part) && /화면 쪽\(VS Code 확장\)은 이번에 바꾸지 못했습니다/.test(part) && /이유: VS Code 명령\(code\)을 찾지 못했습니다/.test(part) && /할 일: VS Code 안의 터미널에서/.test(part) && !/설치 완료/.test(part) && part.includes(note), "★★화면 쪽을 못 바꿨으면 '설치 완료'라고 하지 않음 — 부분 설치 · 이유 · 할 일(훅 안내는 그대로 붙음)");
  for (const k of Object.keys(I.EXT_WHY_TEXT)) {
    const t = I.installEndLines({ ok: true, state: "not-updated", why: k }, { state: "unchecked", checked: 0, differ: [], target: null }, note).join("\n");
    if (!(t.includes("이유: " + I.EXT_WHY_TEXT[k][0]) && t.includes("할 일: " + I.EXT_WHY_TEXT[k][1]) && !/설치 완료/.test(t))) ok(false, "이유 '" + k + "'의 끝줄이 어긋남");
  }
  ok(/확장 설치를 끝내지 못했습니다/.test(I.installEndLines({ ok: true, state: "not-updated", why: "모르는-이유" }, { state: "unchecked", checked: 0, differ: [], target: null }, note).join("\n")), "모르는 이유여도 '설치 완료'가 아니라 부분 설치");
  // '설치 미완료'로 끝나는 길에도 같은 주의가 필요하다 — 일하는 쪽은 이미 새 판으로 바뀌었다(구현 검증 2회차: 덮어 넣을 폴더를 못 찾음 · 덮어 넣기 실패 · 화면 쪽을 못 바꾼 뒤 점검 실패)
  const none0 = { state: "unchecked", checked: 0, differ: [], target: null, screenChecked: 0 };
  ok(["target-not-found", "overlay-failed", "cli-not-found"].every((w) => I.installIncompleteLines({ ok: w === "cli-not-found", state: "not-updated", why: w }, none0).join("\n") === I.DONT_PRESS) && I.installIncompleteLines({ ok: true, state: "updated" }, { state: "differs", checked: 4, differ: ["out/ui.js"], target: extDir, screenChecked: 2 })[0] === I.DONT_PRESS, "★★설치 미완료로 끝나도 화면 쪽이 이번 판이 아니면 '덮는 단추를 누르지 말라'를 적음(폴더를 못 찾음 · 덮어 넣기 실패 · 화면 쪽을 못 바꾼 뒤 점검 실패 · 견주니 다름)");
  ok(I.DONT_PRESS === "   창을 다시 열었을 때 '실행부 맞추기'나 '화면 쪽 것으로 맞추기' 단추가 보여도 누르지 마세요 — 그 단추는 방금 넣은 실행 파일을 그 창(화면 쪽)이 가진 파일로 바꿉니다. 이번 설치를 마치려면 설치를 다시 돌려 주세요.", "주의 문장은 단추가 하는 일(방향)만 말하고 어느 쪽이 옛 판인지 단정하지 않음(문장 전체를 그대로 확인 — 사용자 확인을 받는 글)");
  ok(I.installIncompleteLines({ ok: true, state: "updated" }, { state: "same", checked: 94, differ: [], target: extDir, screenChecked: 30 }).length === 0 && I.screenBehind({ state: "updated" }, { state: "bridge-same" }) === false && I.screenBehind({ state: "preview" }, none0) === true, "화면 쪽까지 바꾼 뒤 점검만 실패한 경우에는 그 주의를 적지 않음");
  const dif = I.installEndLines({ ok: true, state: "updated", staleBuild: true }, { state: "differs", checked: 94, differ: ["out/ui.js", "bridge/a.js"], target: extDir }, note).join("\n");
  ok(/⚠️ 부분 설치/.test(dif) && /지금 폴더의 판과 다릅니다\(파일 2개\)/.test(dif) && /빌드\)가 실패해, 전에 만들어 둔 설치 파일\(VSIX\)로 설치했습니다\./.test(dif) && /누르지 마세요/.test(dif) && /'npm install' 을 실행한 뒤/.test(dif) && !/설치 완료/.test(dif), "★바꿨다고 했지만 견주니 다르면(빌드 실패 뒤 남은 파일로 설치) '설치 완료'가 아님");
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("[1-2] (실행) 설치가 도중에 끊겨도 — 표식은 실행 파일보다 먼저 거두고 · 덮어 넣는 파일은 비지 않는다");
{
  const cp = require("child_process");
  // 실행 파일을 복사하는 도중 설치기가 끝난 경우(두 번째 파일에서 끊김): 그때 이미 표식은 없어야 한다 — 남아 있으면 확장이 방금 넣은 파일을 묻지 않고 자기 사본으로 덮는다
  const sbx = fs.mkdtempSync(path.join(os.tmpdir(), "cbtest_stamp_"));
  const home = path.join(sbx, ".codex-bridge"); fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, ".bridge-deployed-by.json"), JSON.stringify({ version: "0.1.110" }));
  const first = I.BRIDGE_SCRIPTS[0];
  fs.writeFileSync(path.join(home, first), "옛 실행 파일");
  const code = "const fs=require('fs');const I=require(process.argv[1]);let n=0;const real=fs.copyFileSync;fs.copyFileSync=function(){if(++n===2)throw new Error('cut');return real.apply(fs,arguments);};try{I.copyBridge(false);process.exit(0);}catch(e){process.exit(7);}";
  const rc = cp.spawnSync(process.execPath, ["-e", code, INSTALL], { encoding: "utf8", timeout: 60000, env: Object.assign({}, process.env, { CODEX_BRIDGE_HOME: home, CLAUDE_CONFIG_DIR: path.join(sbx, ".claude") }) });
  const copied = fs.readFileSync(path.join(home, first), "utf8") !== "옛 실행 파일";
  ok(rc.status === 7 && copied && !fs.existsSync(path.join(home, ".bridge-deployed-by.json")) && !fs.existsSync(path.join(home, "install-result.json")), "★★(실행) 실행 파일을 복사하다 끊겨도 표식은 이미 거둬져 있음(첫 파일은 새 판 · 표식 없음 — 구현 검증 2회차: 표식이 남으면 확장이 새 파일을 경보 없이 덮었다)");
  fs.rmSync(sbx, { recursive: true, force: true });
  // 같은 버전 덮어 넣기: 임시 파일에 완성한 뒤 바꿔 넣는다 — 바꿔 넣기가 실패해도(또는 그 앞에서 끊겨도) 대상 파일은 비지 않고 옛 내용 그대로
  const ov = fs.mkdtempSync(path.join(os.tmpdir(), "cbtest_overlay_"));
  const sRoot = path.join(ov, "src"), tDir = path.join(ov, "ext");
  const meta = (v) => JSON.stringify({ publisher: "p", name: "n", version: v });
  const putf = (root, rel, body) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  putf(sRoot, "package.json", meta("1.0.0")); putf(sRoot, "out/extension.js", "새 진입"); putf(sRoot, "out/install-half.js", "새 모듈"); putf(sRoot, "bridge/codex-bridge.js", "새 실행");
  putf(tDir, "package.json", meta("1.0.0")); putf(tDir, "out/extension.js", "옛 진입"); putf(tDir, "bridge/codex-bridge.js", "옛 실행");
  const realRename = fs.renameSync;
  let entryTries = 0; // 진입 파일을 바꿔 넣으려 한 횟수 — 넣을 때 한 번뿐이어야 한다(되돌린다며 다시 건드리면 2)
  fs.renameSync = function (a, b) { if (String(b).endsWith(path.join("out", "extension.js"))) { entryTries++; throw new Error("바꿔 넣기 실패(주입)"); } return realRename.apply(fs, arguments); };
  // 되돌리는 동안 대상 폴더의 파일에 '직접 복사'가 한 번이라도 일어나는지 본다(직접 복사는 도중에 끝나면 빈 파일을 남길 수 있다 — 구현 검증 3회차)
  const realCopy = fs.copyFileSync; const directInto = [];
  fs.copyFileSync = function (a, b) { if (path.resolve(String(b)).startsWith(path.resolve(tDir) + path.sep)) directInto.push(String(b)); return realCopy.apply(fs, arguments); };
  let rFail = null; try { rFail = I.overlaySameVersionExtension(sRoot, tDir, "p.n", "1.0.0", path.join(ov, "bak")); } finally { fs.renameSync = realRename; fs.copyFileSync = realCopy; }
  ok(entryTries === 1, "★★(실행) 바꿔 넣지 못한 진입 파일은 되돌릴 목록에 넣지 않음 — 그 파일을 건드린 것은 넣으려던 한 번뿐(구현 검증 3회차: 실패한 파일까지 되돌린다며 다시 썼다)");
  ok(directInto.length === 0, "★★(실행) 바꿔 넣기가 실패해 되돌릴 때도 대상 폴더의 파일에 직접 복사하지 않음 — 실패한 진입 파일은 건드리지 않고(옛 내용 그대로), 먼저 바꾼 파일은 바꿔 넣기로 되돌림");
  const left = (d) => fs.readdirSync(d).filter((n) => n.includes(".cb-new-"));
  ok(rFail && rFail.ok === false && fs.readFileSync(path.join(tDir, "out", "extension.js"), "utf8") === "옛 진입" && !fs.existsSync(path.join(tDir, "out", "install-half.js")) && fs.readFileSync(path.join(tDir, "bridge", "codex-bridge.js"), "utf8") === "옛 실행" && left(path.join(tDir, "out")).length === 0, "★★(실행) 진입 파일을 바꿔 넣지 못해도 진입 파일은 비지 않고 옛 내용 그대로 · 먼저 넣은 파일은 되돌림 · 임시 파일 없음(구현 검증 2회차: 직접 쓰면 0바이트 진입 파일이 남았다)");
  const rOk = I.overlaySameVersionExtension(sRoot, tDir, "p.n", "1.0.0", path.join(ov, "bak"));
  ok(rOk.ok === true && fs.readFileSync(path.join(tDir, "out", "extension.js"), "utf8") === "새 진입" && fs.readFileSync(path.join(tDir, "out", "install-half.js"), "utf8") === "새 모듈" && fs.readFileSync(path.join(tDir, "bridge", "codex-bridge.js"), "utf8") === "새 실행" && left(path.join(tDir, "out")).length === 0 && left(path.join(tDir, "bridge")).length === 0, "(실행) 덮어 넣기가 끝나면 모든 파일이 새 내용이고 임시 파일이 남지 않음");
  const ovSrc = fs.readFileSync(INSTALL, "utf8"); const ovFn = ovSrc.slice(ovSrc.indexOf("function overlaySameVersionExtension("), ovSrc.indexOf("\n// ── 설치 결과를 사실대로 적기"));
  const rfFn = ovSrc.slice(ovSrc.indexOf("function replaceFileWhole("), ovSrc.indexOf("function overlaySameVersionExtension("));
  ok(!/fs\.writeFileSync\(dst, payload\)/.test(ovFn) && !/fs\.copyFileSync\(bak, dst\)/.test(ovFn) && /replaceFileWhole\(dst, payload, targetRel\);\s*\/\/[^\n]*\n\s*if \(had\) existed\.push\(\{ dst, bak \}\); else created\.push\(dst\);/.test(ovFn) && /replaceFileWhole\(dst, fs\.readFileSync\(bak\), path\.basename\(dst\)\)/.test(ovFn) && /fs\.writeFileSync\(tmp, payload\);\s*if \(!payload\.equals\(fs\.readFileSync\(tmp\)\)\) throw[^\n]*\n\s*fs\.renameSync\(tmp, dst\);/.test(rfFn), "덮어 넣기와 되돌리기 모두 대상에 직접 쓰지 않음 — 임시 파일에 쓰고 대조한 뒤 바꿔 넣고, 되돌릴 목록에는 바꿔 넣은 파일만");
  fs.rmSync(ov, { recursive: true, force: true });
}

console.log("[2] 배선 — 설치 끝에서 견주고 · 기록하고 · 끝줄을 쓴다");
{
  // 같은 버전 덮어 넣기의 순서: 진입 파일은 다른 파일을 모두 넣은 뒤 마지막(이름표 파일 바로 앞) — 복사 도중 끊겨도 '새 진입 파일이 아직 없는 새 모듈을 부르는' 상태가 되지 않게
  const ovTmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbtest_order_"));
  for (const f of ["out/extension.js", "out/aaa.js", "out/install-half.js", "out/zzz.js", "package.json", "verify-envelope.json"]) { fs.mkdirSync(path.dirname(path.join(ovTmp, f)), { recursive: true }); fs.writeFileSync(path.join(ovTmp, f), "x"); }
  const ents = I.sameVersionOverlayEntries(ovTmp).map((e) => e.targetRel.split(path.sep).join("/"));
  const iE = ents.indexOf("out/extension.js");
  ok(iE > ents.indexOf("out/install-half.js") && iE > ents.indexOf("out/zzz.js") && iE > ents.indexOf("verify-envelope.json") && iE === ents.length - 2 && ents[ents.length - 1] === "package.json" && ents.filter((x) => x === "out/extension.js").length === 1, "★★같은 버전 덮어 넣기에서 진입 파일은 다른 파일을 모두 넣은 뒤 마지막에(이름표 파일 바로 앞 · 한 번만) — 복사 도중 끊겨도 새 진입 파일이 아직 없는 새 모듈을 부르지 않음(구현 검증 1회차 지적)");
  fs.rmSync(ovTmp, { recursive: true, force: true });
  const src = fs.readFileSync(INSTALL, "utf8");
  const b = src.indexOf("function cmdInstall("), e = src.indexOf("\nfunction cmdUninstall(");
  const fn = src.slice(b, e);
  ok(/const extension = tryInstallVsix\(dryRun\);\s*const extensionOk = extension\.ok;/.test(fn) && /const extVerify = dryRun \? \{ state: "unchecked", checked: 0, differ: \[\], target: null \} : verifyInstalledExtension\(extension\);/.test(fn), "확장 단계의 결과를 받아 설치된 폴더를 견줌(미리보기는 견주지 않음)");
  // [D-2026-12-18-install-self-complete] 기록과 같은 블록 안에서 꾸러미를 맡기는 줄이 그 사이에 들어갔다 — 사이의 줄은 그 블록(두 칸 들여쓴 '}')을 넘지 않는다(같은 블록 안이라는 검사는 그대로)
  ok(/if \(!dryRun\) \{\s*let wrote = false;(?:(?!\n  \})[\s\S])*?try \{ wrote = atomicWrite\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\), JSON\.stringify\(buildInstallResult\(extension, extVerify, extension\.version, __dirname, BRIDGE_SCRIPTS, nowIso, stage\), null, 1\) \+ "\\n"\); \}\s*catch \{ wrote = false; \}/.test(fn), "★설치 결과 기록은 실제 설치에서만 쓰고(미리보기 제외) 실패해도 설치를 막지 않음");
  ok(/if \(!wrote\) \{ try \{ fs\.unlinkSync\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\)\); \}/.test(fn), "★실제 결과를 쓰지 못했으면 임시 판도 남기지 않음(끝까지 간 설치를 '멈춘 설치'로 알리지 않게)");
  const cb = src.slice(src.indexOf("function copyBridge("), src.indexOf("\nfunction pickVsix("));
  ok(cb.indexOf('"deploy-manifest.json"') > 0 && cb.indexOf('"deploy-manifest.json"') < cb.indexOf('why: "interrupted"') && cb.indexOf('fs.unlinkSync(path.join(BRIDGE_DIR, ".bridge-deployed-by.json"))') < cb.indexOf('fs.copyFileSync(path.join(SRC_BRIDGE, f)') && cb.split('".bridge-deployed-by.json"').length === 3 && /if \(fs\.existsSync\(path\.join\(BRIDGE_DIR, "\.bridge-deployed-by\.json"\)\)\) \{ stampStuck = true; return; \}/.test(cb) && /const provisional = buildInstallResult\(\{ state: "not-updated", why: "interrupted" \}, \{ state: "unchecked", checked: 0, differ: \[\], target: null \}, mVer\);\s*if \(!atomicWrite\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\), JSON\.stringify\(provisional, null, 1\) \+ "\\n"\)\) \{ try \{ fs\.unlinkSync\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\)\); \}/.test(cb), "★일하는 쪽에 새 세대를 넣는 자리(설치 기록을 쓴 바로 뒤 · 같은 잠금 안)에서 '화면 쪽은 아직'이라는 임시 기록을 남김 — 쓰지 못하면 옛 기록을 지움");
  ok(fn.indexOf("INSTALL_RESULT_FILE") < fn.indexOf("const doctorOk = dryRun ? true : runDoctor();") && /if \(!extensionOk \|\| !doctorOk\) \{\s*log\("\\n❌ 설치 미완료[^\n]*\n\s*for \(const line of installIncompleteLines\(extension, extVerify, reclaimNote\)\) log\(line\);\s*return false;/.test(fn), "기록은 점검 앞에서 쓴다(점검이 실패해도 화면 쪽 사실은 남음) · 확장 단계나 점검이 실패하면 종전대로 '설치 미완료'"); // 기대값 바뀜(조각 다 · 2026-12-19): 남은 '설치 작업 중' 표시를 치우고 이어 간 줄(reclaimNote — copyBridge 가 돌려줌)을 끝줄에도 붙이려고 셋째 인자가 생겼다(없으면 종전과 같은 줄)
  ok(/if \(dryRun\) log\("\\n미리보기 끝\(쓰기 없음\)\."\);\s*else for \(const line of installEndLines\(extension, extVerify, claudeNote, reclaimNote\)\) log\(line\);/.test(fn) && !/설치 완료\. VS Code에서/.test(fn), "★끝줄은 한 곳(installEndLines)에서만 만든다 — 설치 함수에 '설치 완료' 글이 따로 남아 있지 않음"); // 기대값 바뀜(조각 다 · 2026-12-19): 넷째 인자 reclaimNote(치우고 이어 간 줄 — 없으면 종전과 같은 끝줄)
  const un = src.slice(e, src.indexOf("\nfunction cmdHelp("));
  ok(/\} else \{\s*try \{ fs\.unlinkSync\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\)\); \} catch \{[^}]*\}\s*log\(`ℹ️  브릿지 파일은 남겨둡니다/.test(un) && !/ext-fills|EXT_FILLS/.test(src), "제거(실행 파일을 남기는 쪽)는 설치 결과 기록을 지움 — 그 기록은 더는 깔린 설치를 말하지 않는다 · 설치기에 '확장이 채운 파일의 기록'을 다루는 코드가 남아 있지 않음(그 장치를 없앴다)");
  const steps = [...src.matchAll(/return step\((true|false), "(updated|not-updated|preview)"(?:, ("[a-z-]+"|null))?/g)].map((m) => m[1] + ":" + m[2] + ":" + (m[3] || ""));
  ok(steps.length === 14 && steps.filter((x) => x.startsWith("true:updated")).length === 2 && steps.filter((x) => x.startsWith("false:not-updated")).length === 3 && steps.filter((x) => x.startsWith("true:not-updated")).length === 8 && steps.filter((x) => x.startsWith("true:preview")).length === 1, "★확장 단계의 끝 열네 곳이 모두 결과를 돌려줌 — 바꿨다 2(덮어 넣기 · 설치 명령) · 못 바꿨지만 이어감 8(이유 일곱 가지 — 주 대상이 저장소의 작업 사본이라 덮지 않음 포함) · 실패 3(주 대상이 작업 사본인지 끝내 확인하지 못함 포함) · 미리보기 1(" + steps.length + ")");
  ok(!/\n    return true;\n/.test(src.slice(src.indexOf("function tryInstallVsix("), src.indexOf("\nfunction bridgeRuntimeParity("))) && !/\n      return false;\n/.test(src.slice(src.indexOf("function tryInstallVsix("), src.indexOf("\nfunction bridgeRuntimeParity("))), "확장 단계에 '성공/실패만' 돌려주는 옛 끝이 남아 있지 않음");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
