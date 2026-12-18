// 덜 된 설치를 스스로 마저 넣기(D-2026-12-18-install-self-complete · 조각 나 · 앞 결정 D-2026-12-10-self-execute).
// 사용자 결정(2026-12-18 · [U1218-150515] 뒤 질문 창 '진행하고 마친 뒤 함께 푸시'): 설치기가 화면 쪽(VS Code 확장 폴더)에 다 넣지 못한 설치는 확장이 스스로 마저 넣고,
// 사용자에게는 '창 다시 불러오기' 단추만 남긴다.
// ① 꾸러미 정보 파일의 꼴(out/ext-complete.js) ② 마저 넣을지 · 어떻게 ③ 같은 판 넣기(임시 폴더에서 실제 파일로) ④ 설치기가 꾸러미를 맡기는 조건 · 만들기 · 치우기 · 기록의 지문
// ⑤ 끝줄 ⑥ 끝까지 — 설치기가 맡기고 기록한 것을 확장의 실제 함수(out/extension.js 에서 뽑음)가 읽어 넣고 · 경보를 거두고 · 새 판은 VS Code 설치 명령으로 넣는지 ⑦ 배선.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const C = require(path.join(ROOT, "out", "ext-complete.js"));
const H = require(path.join(ROOT, "out", "install-half.js"));
const I = require(path.join(ROOT, "install.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const sha1 = (b) => crypto.createHash("sha1").update(b).digest("hex");
const ID = "kimbyungsu.codex-bridge", VER = "0.1.110", OLD = "0.1.109", TS = "2026-12-17T07:00:00.000Z"; // 설치한 때 — 지난 시각(새 판을 넣은 뒤 기록의 시각이 '지금'으로 옮겨지는지 견준다)
const H40 = "a".repeat(40), FPB = "b".repeat(40);
const man = (o) => Object.assign({ schema: "ext-stage-v1", ts: TS, version: VER, extensionId: ID, entries: [{ rel: "out/a.js", sha1: H40, size: 1 }, { rel: "out/extension.js", sha1: H40, size: 1 }, { rel: "package.json", sha1: H40, size: 1 }], vsix: null }, o || {});
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 없음 */ } };
const fsIo = () => ({
  read: (p) => fs.readFileSync(p), sha1: (b) => sha1(b), exists: (p) => fs.existsSync(p),
  isSymlink: (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } },
  realpath: (p) => fs.realpathSync(p), mkdirp: (p) => { fs.mkdirSync(p, { recursive: true }); }, write: (p, b) => fs.writeFileSync(p, b),
  rename: (a, b) => fs.renameSync(a, b), unlink: (p) => fs.unlinkSync(p), copy: (a, b) => fs.copyFileSync(a, b),
  join: (...ps) => path.join(...ps), dirname: (p) => path.dirname(p), sep: path.sep,
});
const put = (root, files) => { for (const rel of Object.keys(files)) { const p = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, files[rel]); } };
const txt = (root, rel) => { try { return fs.readFileSync(path.join(root, ...rel.split("/")), "utf8"); } catch { return null; } };
const pkg = (ver, extra) => JSON.stringify(Object.assign({ publisher: "kimbyungsu", name: "codex-bridge", version: ver }, extra || {}), null, "\t") + "\n";

async function main() {
  console.log("[1] 꾸러미 정보 파일의 꼴(parseStageManifest)");
  {
    const p = C.parseStageManifest(man());
    ok(p && p.entries.length === 3 && p.vsix === null && p.extensionId === ID, "바른 꾸러미 정보는 읽음");
    ok(C.parseStageManifest(man({ schema: "x" })) === null && C.parseStageManifest(man({ ts: "언젠가" })) === null && C.parseStageManifest(man({ version: "" })) === null && C.parseStageManifest(man({ extensionId: "" })) === null && C.parseStageManifest(null) === null, "종류 · 때 · 판 · 확장 이름이 어긋나면 없는 것으로 봄");
    const bad = ["../x.js", "out\\a.js", "/abs.js", "C:/x.js", "out//a.js", "./a.js", "out/../../x.js"];
    ok(bad.every((rel) => C.parseStageManifest(man({ entries: [{ rel, sha1: H40, size: 1 }, { rel: "out/extension.js", sha1: H40, size: 1 }, { rel: "package.json", sha1: H40, size: 1 }] })) === null), "★넣을 자리 이름은 확장 폴더 안의 상대 경로만 받음(위로 · 역슬래시 · 절대 · 드라이브 · 빈 마디 · '.' 거부)");
    const ord = (rels) => C.parseStageManifest(man({ entries: rels.map((rel) => ({ rel, sha1: H40, size: 1 })) }));
    ok(ord(["out/a.js", "package.json", "out/extension.js"]) === null && ord(["out/extension.js", "out/a.js", "package.json"]) === null && ord(["package.json", "out/extension.js"]) === null, "★넣는 순서의 약속 — package.json 이 맨 끝 · 진입 파일이 바로 그 앞이 아니면 받지 않음");
    ok(ord(["out/a.js", "OUT/A.js", "out/extension.js", "package.json"]) === null, "같은 자리(대소문자만 다름)가 두 번 나오면 받지 않음");
    ok(C.parseStageManifest(man({ vsix: { name: "codex-bridge-0.1.110.vsix", sha1: H40, size: 5 } })).vsix.size === 5 && C.parseStageManifest(man({ vsix: { name: "../x.vsix", sha1: H40, size: 5 } })) === null && C.parseStageManifest(man({ vsix: { name: "x.zip", sha1: H40, size: 5 } })) === null, "설치 파일 이름은 폴더 없는 .vsix 만 받음");
  }

  console.log("[2] 마저 넣을지 · 어떻게(planScreenComplete)");
  {
    const R = (o) => H.parseInstallResult(Object.assign({ schema: "install-result-v1", ts: TS, version: VER, bridgeFp: "fp1", ext: { step: "not-updated", why: "cli-not-found", verified: "unchecked", differ: 0, staleBuild: false }, screen: { "out/extension.js": "h1" }, stage: { fp: FPB } }, o || {}));
    const M = C.parseStageManifest(man()), MV = C.parseStageManifest(man({ vsix: { name: "codex-bridge-0.1.110.vsix", sha1: H40, size: 5 } }));
    const base = (o) => Object.assign({ production: true, checkout: false, linked: false, folderName: ID + "-" + VER, rec: R(), genOk: true, manifest: M, manifestFp: FPB, stageUnreadable: false, differs: true, extensionId: ID, extVersion: VER }, o || {});
    const why = (o) => C.planScreenComplete(base(o)).why;
    const p1 = C.planScreenComplete(base());
    ok(p1.act === "overlay" && p1.manifest === M && why({ differs: false }) === "same" && why({ differs: null }) === "differs-unsure", "★같은 판 · 설치기가 '화면 쪽에 들어가지 않았다'고 적은 설치 · 그 기록의 꾸러미 · 확장 폴더가 꾸러미와 다름 → 바꿔 넣음(이미 같으면 할 일 없음 · 견주지 못하면 다음에 다시)");
    const old = (o) => base(Object.assign({ folderName: ID + "-" + OLD, extVersion: OLD, differs: null }, o || {}));
    ok(C.planScreenComplete(old({ manifest: MV })).act === "vsix" && C.planScreenComplete(old()).why === "no-vsix", "화면 쪽이 옛 버전이면 설치 파일로(VS Code 설치 명령) — 꾸러미에 설치 파일이 없으면 하지 않음");
    ok(why({ production: false }) === "not-production" && why({ checkout: true }) === "checkout" && why({ checkout: null }) === "checkout-unsure" && why({ linked: true }) === "linked" && why({ linked: null }) === "linked-unsure" && ["codex-peek", "kimbyungsu.codex-bridge2-0.1.110", "kimbyungsu.codex-bridge-backup", "kimbyungsu.codex-bridge-0.1.110-backup", "kimbyungsu.codex-bridge-0.1.109"].every((n) => why({ folderName: n }) === "foreign") && C.planScreenComplete(base({ folderName: ID + "-" + VER + "-win32-x64" })).act === "overlay", "★설치기가 일부러 쓰지 않는 자리에는 확장도 쓰지 않음 — 개발 · 시험 모드 · git 작업 폴더 · 연결(확인 못 함 포함) · 이름이 '확장 이름-그 버전'(VS Code 플랫폼 꼬리만 허용) 꼴이 아닌 폴더(구현 검증 1회차: 확장 이름 뒤 아무 글자나 받았다)");
    ok(why({ rec: R({ ext: { step: "updated", why: null, verified: "same", differ: 0, staleBuild: false } }) }) === "reached" && C.planScreenComplete(base({ rec: R({ ext: { step: "updated", why: null, verified: "differs", differ: 2, staleBuild: false } }) })).act === "overlay" && why({ genOk: false }) === "gen-changed" && why({ genOk: null }) === "gen-unsure", "★설치기가 '화면 쪽까지 들어갔다'고 적은 설치는 하지 않음('견주니 다름'은 함) · 그 뒤에 일하는 쪽이 다른 세대로 바뀌었으면 하지 않음(읽지 못하면 다음에 다시)");
    ok(why({ manifestFp: "c".repeat(40) }) === "stage-mismatch" && why({ manifest: C.parseStageManifest(man({ ts: "2026-12-18T08:00:00.000Z" })) }) === "stage-mismatch" && why({ manifest: C.parseStageManifest(man({ version: OLD })) }) === "stage-mismatch" && why({ rec: R({ stage: null }) }) === "no-stage" && why({ manifest: null }) === "stage-mismatch" && why({ stageUnreadable: true }) === "stage-unreadable", "★그 기록이 맡긴 꾸러미가 아니면(지문 · 시각 · 판이 다름 · 꾸러미 없음) 하지 않음 · 꾸러미 정보를 잠깐 못 읽었으면 다음에 다시");
    ok(why({ manifest: C.parseStageManifest(man({ extensionId: "someone.else" })) }) === "other-extension", "다른 확장의 꾸러미는 넣지 않음");
    ok(why({ extVersion: "0.1.111", folderName: ID + "-0.1.111" }) === "version", "확장이 그 설치보다 새 버전이면 낮추지 않음");
    ok(["checkout-unsure", "linked-unsure", "gen-unsure", "stage-unreadable", "differs-unsure"].every((w) => C.TRANSIENT_WHY.has(w)) && !["checkout", "linked", "foreign", "gen-changed", "reached", "stage-mismatch", "same", "no-vsix"].some((w) => C.TRANSIENT_WHY.has(w)), "잠깐의 까닭(확인 · 읽기를 못 함)만 '다음에 다시'로 가름(구현 검증 1회차)");
  }

  console.log("[3] 같은 판 넣기(overlayFromStage — 임시 폴더의 실제 파일)");
  {
    const mk = (tag, newFiles, oldFiles) => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "cb_ov_" + tag + "_"));
      const stage = path.join(d, "files"), target = path.join(d, "exts", ID + "-" + VER);
      put(stage, newFiles); put(target, oldFiles);
      const entries = Object.keys(newFiles).map((rel) => ({ rel, sha1: sha1(Buffer.from(newFiles[rel])), size: Buffer.byteLength(newFiles[rel]) }));
      return { d, stage, target, manifest: C.parseStageManifest(man({ entries })), bak: path.join(d, "bak") };
    };
    const NEW = { "out/a.js": "새 모듈", "out/b.js": "새로 생긴 모듈", "out/extension.js": "새 진입", "package.json": pkg(VER, { displayName: "새" }) };
    const OLDF = { "out/a.js": "옛 모듈", "out/extension.js": "옛 진입", "package.json": pkg(VER, { displayName: "옛", __metadata: { id: "vsc-id", installedTimestamp: 1 } }) };
    {
      const c = mk("ok", NEW, OLDF);
      const io = fsIo(), order = [];
      io.rename = (a, b) => { order.push(path.relative(c.target, b).split(path.sep).join("/")); fs.renameSync(a, b); };
      const r = C.overlayFromStage(io, c.stage, c.manifest, c.target, c.bak, 4242);
      const pj = JSON.parse(txt(c.target, "package.json"));
      ok(r.ok === true && r.count === 4 && txt(c.target, "out/a.js") === "새 모듈" && txt(c.target, "out/b.js") === "새로 생긴 모듈" && txt(c.target, "out/extension.js") === "새 진입" && pj.displayName === "새" && pj.__metadata && pj.__metadata.id === "vsc-id" && txt(c.bak, "out/extension.js") === "옛 진입" && txt(c.bak, "package.json").includes("옛"), "★넣고 나면 모든 파일이 새 내용 · VS Code 가 덧붙인 관리 칸(__metadata)은 살림 · 바꾸기 전 파일은 보관 폴더에");
      ok(order.join(",") === "out/a.js,out/b.js,out/extension.js,package.json" && fs.readdirSync(path.join(c.target, "out")).every((n) => !n.includes(".cb-new-")), "★넣는 순서 = 꾸러미의 순서(진입 파일은 다른 코드 뒤 · package.json 맨 끝) · 임시 파일이 남지 않음");
      rm(c.d);
    }
    {
      const c = mk("differs", NEW, OLDF);
      fs.writeFileSync(path.join(c.stage, "out", "b.js"), "꾸러미가 바뀜");
      const r = C.overlayFromStage(fsIo(), c.stage, c.manifest, c.target, c.bak, 4242);
      ok(r.ok === false && r.why === "stage-differs:out/b.js" && r.touched === false && txt(c.target, "out/a.js") === "옛 모듈" && !fs.existsSync(path.join(c.target, "out", "b.js")) && !fs.existsSync(c.bak), "★꾸러미 파일 하나라도 기록과 다르면 확장 폴더에 아무것도 쓰지 않음(보관 폴더도 만들지 않음)");
      rm(c.d);
    }
    {
      const c = mk("other", NEW, Object.assign({}, OLDF, { "package.json": pkg(OLD) }));
      const r = C.overlayFromStage(fsIo(), c.stage, c.manifest, c.target, c.bak, 4242);
      ok(r.ok === false && r.why === "target-other" && txt(c.target, "out/a.js") === "옛 모듈", "확장 폴더가 같은 확장 · 같은 버전이 아니면 쓰지 않음");
      rm(c.d);
    }
    {
      const c = mk("rollback", NEW, OLDF);
      const io = fsIo();
      io.rename = (a, b) => { if (b.endsWith("package.json")) { const e = new Error("EBUSY: locked"); e.code = "EBUSY"; throw e; } fs.renameSync(a, b); };
      const r = C.overlayFromStage(io, c.stage, c.manifest, c.target, c.bak, 4242);
      const left = (d) => fs.readdirSync(d).filter((x) => x.includes(".cb-new-"));
      ok(r.ok === false && r.touched === true && txt(c.target, "out/a.js") === "옛 모듈" && txt(c.target, "out/extension.js") === "옛 진입" && !fs.existsSync(path.join(c.target, "out", "b.js")) && JSON.parse(txt(c.target, "package.json")).displayName === "옛" && left(c.target).length === 0 && left(path.join(c.target, "out")).length === 0, "★끼우는 도중 실패하면 바꾼 파일은 옛 내용으로 되돌리고 새로 만든 파일은 지움 · 임시 파일이 남지 않음");
      rm(c.d);
    }
    {
      const c = mk("enospc", NEW, OLDF);
      const io = fsIo(); let n = 0;
      io.write = (p, b) => { if (p.includes(".cb-new-") && ++n === 3) { fs.writeFileSync(p, b.subarray(0, 3)); const e = new Error("ENOSPC: no space left on device"); e.code = "ENOSPC"; throw e; } fs.writeFileSync(p, b); }; // 셋째 임시 파일은 앞 3바이트를 쓰다가 실패(구현 검증 2회차 보완 — 반쯤 쓰인 임시 파일도 지운다)
      const r = C.overlayFromStage(io, c.stage, c.manifest, c.target, c.bak, 4242);
      const left = (d) => fs.readdirSync(d).filter((x) => x.includes(".cb-new-"));
      ok(r.ok === false && r.touched === false && /^write-failed:ENOSPC/.test(r.why) && txt(c.target, "out/a.js") === "옛 모듈" && txt(c.target, "out/extension.js") === "옛 진입" && !fs.existsSync(path.join(c.target, "out", "b.js")) && JSON.parse(txt(c.target, "package.json")).displayName === "옛" && left(c.target).length === 0 && left(path.join(c.target, "out")).length === 0, "★저장 공간이 모자라 새 내용을 다 쓰지 못하면 확장 폴더의 파일은 하나도 바뀌지 않고 쓰던 임시 파일도 남지 않음(구현 검증 1회차: 되돌리기 쓰기도 실패해 섞였다)");
      rm(c.d);
    }
  }

  console.log("[3-2] 확장 폴더가 꾸러미와 다른가(stageDiffers)");
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "cb_diff_"));
    const stage = path.join(d, "files"), target = path.join(d, "t");
    const files = { "out/a.js": "모듈", "out/extension.js": "진입", "package.json": pkg(VER, { displayName: "새" }) };
    put(stage, files); put(target, Object.assign({}, files, { "package.json": pkg(VER, { displayName: "새", __metadata: { id: "x" } }) }));
    const m = C.parseStageManifest(man({ entries: Object.keys(files).map((rel) => ({ rel, sha1: sha1(Buffer.from(files[rel])), size: Buffer.byteLength(files[rel]) })) }));
    const io = fsIo();
    const same = C.stageDiffers(io, stage, m, target);
    fs.writeFileSync(path.join(target, "package.json"), pkg(VER, { displayName: "옛", __metadata: { id: "x" } }));
    const pkgOnly = C.stageDiffers(io, stage, m, target);
    fs.writeFileSync(path.join(target, "package.json"), pkg(VER, { displayName: "새" })); fs.writeFileSync(path.join(target, "out", "a.js"), "다른 모듈");
    const mod = C.stageDiffers(io, stage, m, target);
    fs.writeFileSync(path.join(target, "out", "a.js"), "모듈"); fs.unlinkSync(path.join(target, "out", "extension.js"));
    const gone = C.stageDiffers(io, stage, m, target);
    put(target, { "out/extension.js": "진입" });
    const busy = Object.assign(fsIo(), { read: (p) => { if (p.endsWith("a.js")) { const e = new Error("EBUSY: resource busy or locked"); e.code = "EBUSY"; throw e; } return fs.readFileSync(p); } });
    const unsure = C.stageDiffers(busy, stage, m, target), back = C.stageDiffers(io, stage, m, target);
    ok(same === false && pkgOnly === true && mod === true && gone === true && unsure === null && back === false, "★꾸러미에 든 파일 전부를 견줌 — VS Code 관리 칸만 다르면 같음 · 확장 정보 파일만 달라도 다름(구현 검증 1회차) · 모듈이 다르거나 없으면 다름 · 읽지 못하면 가리지 못함");
    // 새 판이 들어갔는지 볼 때(VSIX_SAME_REL) — 설치 파일에 바이트 그대로 실리는 것만: 설명서 · 진단용 파일 · 하위 폴더는 보지 않고, 확장 정보 파일과 품은 실행 파일은 본다(구현 검증 2회차)
    const f2 = { "out/a.js": "모듈", "out/smoke_x.js": "진단", "out/sub/w.js": "일꾼", "bridge/codex-bridge.js": "실행", "readme.md": "설명", "out/extension.js": "진입", "package.json": pkg(VER, { displayName: "새" }) };
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "cb_diff2_")), s2 = path.join(d2, "files"), t2 = path.join(d2, "t");
    put(s2, f2); put(t2, Object.assign({}, f2, { "readme.md": "링크를 바꿔 쓴 설명", "out/smoke_x.js": "다른 진단", "out/sub/w.js": "다른 일꾼" }));
    const m2 = C.parseStageManifest(man({ entries: Object.keys(f2).map((rel) => ({ rel, sha1: sha1(Buffer.from(f2[rel])), size: Buffer.byteLength(f2[rel]) })) }));
    const v1 = C.stageDiffers(io, s2, m2, t2, C.VSIX_SAME_REL);
    fs.writeFileSync(path.join(t2, "bridge", "codex-bridge.js"), "다른 실행"); const v2 = C.stageDiffers(io, s2, m2, t2, C.VSIX_SAME_REL);
    fs.writeFileSync(path.join(t2, "bridge", "codex-bridge.js"), "실행"); fs.writeFileSync(path.join(t2, "package.json"), pkg(VER)); const v3 = C.stageDiffers(io, s2, m2, t2, C.VSIX_SAME_REL);
    ok(v1 === false && v2 === true && v3 === true && C.stageDiffers(io, s2, m2, t2) === true, "★새 판 확인은 설치 파일에 그대로 실리는 파일만 견줌 — 설명서 · 진단용 · 하위 폴더 차이는 보지 않고, 품은 실행 파일이나 확장 정보 파일이 다르면 다름(같은 판 넣기는 전부를 견줌)");
    rm(d); rm(d2);
  }

  console.log("[4] 설치기 — 꾸러미를 맡기는 조건(stageWanted)");
  {
    const ext = (state, why, o) => Object.assign({ state, why: why || null, staleBuild: false }, o || {});
    const un = { state: "unchecked", checked: 0, differ: [] }, same = { state: "same", checked: 2, differ: [] }, diff = { state: "differs", checked: 2, differ: ["out/a.js"] };
    ok(["cli-not-found", "install-failed", "list-unreadable", "overlay-failed", "target-not-found"].every((w) => I.stageWanted(ext("not-updated", w), un) === true), "★화면 쪽을 이번에 바꾸지 못한 설치(다시 해 볼 만한 까닭)는 맡김");
    ok(["target-checkout", "no-toolchain", "build-failed", "vsix-missing", "interrupted"].every((w) => I.stageWanted(ext("not-updated", w), un) === false), "★작업 폴더라 일부러 쓰지 않음 · 판을 온전히 만들지 못함 · 설치 도중 — 맡기지 않음");
    ok(I.stageWanted(ext("preview"), un) === false && I.stageWanted(ext("not-updated", "cli-not-found", { staleBuild: true }), un) === false && I.stageWanted(null, un) === false, "미리보기 · 확장 만들기가 실패한 채 진행한 설치(덜 만들어졌을 수 있는 판)는 맡기지 않음");
    ok(I.stageWanted(ext("updated"), same) === false && I.stageWanted(ext("updated"), un) === false && I.stageWanted(ext("updated"), diff) === true, "화면 쪽까지 들어가 같다(또는 견주지 못함) → 맡기지 않음 · 바꿨다고 했는데 견주니 다름 → 맡김");
  }

  console.log("[5] 설치기 — 꾸러미 만들기 · 치우기(stageScreenPayload · clearScreenStage)");
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "cb_stage_"));
    const S = path.join(d, "src"), B = path.join(d, "home");
    put(S, { "package.json": pkg(VER), "out/extension.js": "새 진입", "out/a.js": "새 모듈", "out/sub/w.js": "새 일꾼", "bridge/codex-bridge.js": "새 실행", "verify-envelope.json": "{}", "codex-bridge-0.1.110.vsix": "가짜 설치 파일" });
    fs.mkdirSync(B, { recursive: true });
    const st = I.stageScreenPayload(S, VER, ID, TS, path.join(S, "codex-bridge-0.1.110.vsix"), B);
    const dir = path.join(B, I.EXT_STAGE_DIR), raw = fs.readFileSync(path.join(dir, "stage.json"));
    const m = C.parseStageManifest(JSON.parse(raw.toString("utf8")));
    const want = I.sameVersionOverlayEntries(S).map((e) => e.targetRel.split(path.sep).join("/"));
    ok(st && st.fp === sha1(raw) && m && m.ts === TS && m.version === VER && m.extensionId === ID && m.entries.map((e) => e.rel).join(",") === want.join(",") && want.slice(-2).join(",") === "out/extension.js,package.json", "★꾸러미 정보의 지문이 기록에 적힐 값과 같고 · 확장이 그대로 읽으며 · 넣을 목록과 순서가 설치기의 같은 버전 덮어 넣기와 같음");
    ok(m.entries.every((e) => { const b = fs.readFileSync(path.join(dir, "files", ...e.rel.split("/"))); return sha1(b) === e.sha1 && b.length === e.size && b.equals(fs.readFileSync(path.join(S, e.rel === "readme.md" ? "docs/README.en.md" : e.rel))); }) && m.vsix && m.vsix.name === "codex-bridge-0.1.110.vsix" && sha1(fs.readFileSync(path.join(dir, m.vsix.name))) === m.vsix.sha1, "맡긴 파일 하나하나가 원본과 같고 지문 · 크기가 적힌 대로 · 설치 파일도 함께");
    fs.writeFileSync(path.join(dir, "남은-파일.txt"), "앞 꾸러미의 것");
    fs.writeFileSync(path.join(S, "out", "a.js"), "더 새 모듈");
    const st2 = I.stageScreenPayload(S, VER, ID, "2026-12-18T08:00:00.000Z", null, B);
    ok(st2 && st2.fp !== st.fp && !fs.existsSync(path.join(dir, "남은-파일.txt")) && fs.readFileSync(path.join(dir, "files", "out", "a.js"), "utf8") === "더 새 모듈" && !fs.readdirSync(B).some((n) => n.startsWith(I.EXT_STAGE_DIR + ".new-")) && JSON.parse(fs.readFileSync(path.join(dir, "stage.json"), "utf8")).vsix === null, "새로 맡기면 앞 꾸러미를 통째로 바꿈(남은 파일 없음 · 만들던 임시 폴더도 남지 않음)");
    fs.unlinkSync(path.join(S, "out", "extension.js"));
    ok(I.stageScreenPayload(S, VER, ID, TS, null, B) === null && !fs.existsSync(dir), "★진입 파일이 없으면 맡기지 않고 앞 꾸러미도 치움(이번 기록과 묶이지 않은 꾸러미가 남지 않음)");
    I.stageScreenPayload(path.join(d, "없는-폴더"), VER, ID, TS, null, B);
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "stage.json"), "{}");
    I.clearScreenStage(B); let threw = false; try { I.clearScreenStage(B); } catch { threw = true; }
    ok(!fs.existsSync(dir) && !threw, "치우기는 꾸러미 폴더를 지우고 · 없을 때 불러도 탈이 없음");
    put(S, { "out/extension.js": "새 진입" });
    const eA = { state: "not-updated", why: "cli-not-found", version: VER, extensionId: ID, vsixPath: null, staleBuild: false }, eB = { state: "updated", version: VER, extensionId: ID, staleBuild: false };
    const sA = I.stageForRecord(eA, { state: "unchecked", differ: [] }, TS, S, B), hadA = fs.existsSync(path.join(dir, "stage.json"));
    const sB = I.stageForRecord(eB, { state: "same", differ: [] }, TS, S, B);
    ok(sA && sA.fp && eA.staged === true && hadA && sB === null && eB.staged === false && !fs.existsSync(dir), "★기록 바로 앞의 맡기기(stageForRecord): 맡겼으면 지문을 돌려주고 끝줄 표시(staged)를 켬 · 화면 쪽까지 들어간 설치는 남은 꾸러미를 치우고 표시를 끔");
    rm(d);
  }

  console.log("[5-2] 꾸러미가 다시 담기지 않음 — 같은 버전 덮어 넣기 목록 · 설치 파일 · 저장소 · 제거");
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "cb_stage_skip_"));
    put(d, { "package.json": pkg(VER), "out/extension.js": "진입", "out/a.js": "모듈", "out/home/ext-stage/files/out/a.js": "꾸러미 사본", "out/home/Ext-Stage/stage.json": "{}", "out/home/ext-stage.new-1-2/files/x.js": "만들던 꾸러미", "out/home/ext-stage-note/x.js": "이름만 비슷함" });
    const ents = I.sameVersionOverlayEntries(d).map((e) => e.targetRel.split(path.sep).join("/"));
    ok(ents.includes("out/a.js") && ents.includes("out/home/ext-stage-note/x.js") && !ents.some((e) => /ext-stage(\.new-[^/]*)?\//i.test(e)), "★일하는 쪽 폴더가 out 아래여도 꾸러미 · 만들던 임시 폴더는 덮어 넣기 목록(= 다음 꾸러미)에 담기지 않음(대소문자 무관 · 이름만 비슷한 폴더는 그대로)");
    rm(d);
    const { minimatch } = require("minimatch");
    const ign = fs.readFileSync(path.join(ROOT, ".vscodeignore"), "utf8").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#") && !s.startsWith("!"));
    const dropped = (f) => ign.some((i) => minimatch(f, i, { dot: true }));
    const gi = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8").split(/\r?\n/);
    ok(dropped("home/ext-stage/files/out/extension.js") && dropped("home/Ext-Stage/codex-bridge-0.1.110.vsix") && dropped("home/ext-stage.new-1-2/stage.json") && !dropped("out/ext-complete.js") && gi.includes("ext-stage/") && gi.includes("ext-stage.new-*/"), "설치 파일 · 저장소 제외 규칙: 꾸러미는 어느 폴더에 있든 빠지고 확장의 실행 파일(ext-complete.js)은 실림");
    const inst = fs.readFileSync(path.join(ROOT, "install.js"), "utf8"), un = inst.slice(inst.indexOf("function cmdUninstall("), inst.indexOf("\nfunction cmdHelp("));
    ok(/try \{ fs\.unlinkSync\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\)\); \} catch \{[^}]*\}\s*log\([^\n]*\n\s*clearScreenStage\(\);/.test(un), "제거(실행 파일을 남기는 쪽)는 설치 결과 기록을 지운 뒤 그 기록에 묶인 꾸러미도 치움");
  }

  console.log("[6] 설치 결과 기록의 꾸러미 지문(buildInstallResult · parseInstallResult)");
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "cb_rec_"));
    put(d, { "out/extension.js": "x", "bridge/codex-bridge.js": "y" });
    const ext = { state: "not-updated", why: "cli-not-found", staleBuild: false }, v = { state: "unchecked", checked: 0, differ: [] };
    const r0 = I.buildInstallResult(ext, v, VER, d, ["codex-bridge.js"], TS, null), r1 = I.buildInstallResult(ext, v, VER, d, ["codex-bridge.js"], TS, { fp: FPB });
    ok(r0.stage === null && r1.stage.fp === FPB && r1.ts === TS && H.parseInstallResult(JSON.parse(JSON.stringify(r1))).stage.fp === FPB, "맡긴 꾸러미가 있으면 기록에 그 지문 · 없으면 비움 — 확장이 그대로 읽음");
    const bad = H.parseInstallResult(Object.assign(JSON.parse(JSON.stringify(r1)), { stage: { fp: "짧음" } }));
    ok(bad !== null && bad.stage === null && bad.ext.why === "cli-not-found", "꾸러미 지문의 꼴이 어긋나면 꾸러미가 없는 것으로만 봄(기록 전체는 그대로 읽음 — 한쪽만 설치됨 판정은 종전대로)");
    rm(d);
  }

  console.log("[7] 끝줄 — 맡긴 설치는 스스로 마저 넣는다고 알림(installEndLines · installIncompleteLines)");
  {
    const un = { state: "unchecked", checked: 0, differ: [] }, diff = { state: "differs", checked: 2, differ: ["out/a.js"] };
    const at = (lines, s) => lines.findIndex((l) => l.startsWith(s));
    const a = I.installEndLines({ state: "not-updated", why: "cli-not-found", staged: true }, un, "참고"), a0 = I.installEndLines({ state: "not-updated", why: "cli-not-found" }, un, "참고");
    ok(a.includes(I.SELF_COMPLETE_NOTE) && at(a, "   이유:") + 1 === a.indexOf(I.SELF_COMPLETE_NOTE) && a.indexOf(I.SELF_COMPLETE_NOTE) + 1 === at(a, "   할 일:") && !a0.includes(I.SELF_COMPLETE_NOTE) && a0.length + 1 === a.length, "★화면 쪽을 못 바꾼 설치: 맡겼으면 이유 바로 뒤 · 할 일 바로 앞에 한 줄 — 맡기지 않았으면 종전과 같음");
    const b = I.installEndLines({ state: "updated", staged: true }, diff, "참고");
    ok(at(b, "   이유:") + 1 === b.indexOf(I.SELF_COMPLETE_NOTE) && !I.installEndLines({ state: "updated" }, diff, "참고").includes(I.SELF_COMPLETE_NOTE), "바꿨다고 했는데 견주니 다른 설치에도 같은 자리에 한 줄");
    const c = I.installEndLines({ state: "updated", staged: true, also: { state: "failed", target: "C:/x" } }, Object.assign({}, diff, { alsoWhy: "failed" }), "참고");
    ok(at(c, "   이유:") + 1 === c.indexOf(I.SELF_COMPLETE_NOTE) && c.indexOf(I.SELF_COMPLETE_NOTE) < c.findIndex((l) => l.startsWith("   할 일")), "마지막으로 켜졌던 확장 폴더를 못 바꾼 설치에도 이유 뒤 · 할 일 앞에 한 줄");
    const inc = I.installIncompleteLines({ state: "not-updated", why: "overlay-failed", staged: true }, un), inc0 = I.installIncompleteLines({ state: "not-updated", why: "overlay-failed" }, un);
    ok(inc[0] === I.SELF_COMPLETE_NOTE && inc.length === 2 && inc0.length === 1 && !inc0.includes(I.SELF_COMPLETE_NOTE) && I.SELF_COMPLETE_NOTE.includes("'창 다시 불러오기' 알림") && I.SELF_COMPLETE_NOTE.includes("'설치가 한쪽만 됐어요' 안내가 남아") && I.SELF_COMPLETE_NOTE.includes(I.BRIDGE_EXT), "'설치 미완료' 끝에도 같은 한 줄이 단추 주의 앞에 · 할 일은 못 넣었을 때 반드시 보이는 신호('설치가 한쪽만 됐어요' 안내)의 길로 남김 · 어느 확장인지 확장 목록의 이름으로");
    // [2026-12-18 사용자 지적] 처리 순서(맡김 · 꾸러미 · 화면 쪽)로 쓴 글은 '알고리즘 설명 같다' — 사용자가 보는 장면(걸리는 때 · 알림 · 대시보드)으로 적고, 맡긴 설치에는 '다시 돌려 주세요'를 붙이지 않는다
    const dp = (lines) => lines.find((l) => l.includes("누르지 마세요")) || "";
    ok(/보통 1분 안팎\(PC 가 바쁘면 더 걸림\)/.test(I.SELF_COMPLETE_NOTE) && /VS Code 가 꺼져 있으면 다음에 켤 때/.test(I.SELF_COMPLETE_NOTE) && /다시 불러올 것이 없으면 알림 없이 끝납니다/.test(I.SELF_COMPLETE_NOTE) && !/꾸러미|맡겨 두었|하네스 폴더|넣으려던 파일/.test(I.SELF_COMPLETE_NOTE)
      && !dp(a).includes("다시 돌려") && dp(a0).includes("이번 설치를 마치려면 설치를 다시 돌려 주세요") && !dp(b).includes("다시 돌려") && !dp(c).includes("다시 돌려") && !inc[1].includes("다시 돌려") && inc0[0].includes("다시 돌려"), "★남은 일 한 줄은 사용자가 보는 장면으로(걸리는 때 · 알림 · 알림이 없을 수도 있음 · 처리 순서 말 없음) · 맡긴 설치의 단추 주의에는 '설치를 다시 돌려 주세요'가 없음(맡기지 않은 설치는 종전 그대로)");
  }

  console.log("[8] 끝까지 — 설치기가 맡기고 기록한 것을 확장의 실제 함수가 읽어 넣음(out/extension.js 에서 뽑아 임시 폴더에서)");
  {
    const pick = (name) => { const b = outSrc.indexOf("function " + name + "("), e = outSrc.indexOf("\nfunction ", b + 10); if (b < 0 || e < 0) throw new Error("함수를 찾지 못함: " + name); return outSrc.slice(b, e); };
    const bA = outSrc.indexOf("let screenCompleteOn = false;"), bB = outSrc.indexOf("function ownCodeUpkeep(");
    if (bA < 0 || bB < bA) throw new Error("마저 넣기 묶음을 찾지 못함");
    const tailLine = (outSrc.match(/const OWN_PLATFORM_TAIL = [^\n]+\n/) || [""])[0]; // 그 버전 폴더 이름 규칙(옆 버전 폴더 찾기가 씀)
    const BODY = "const sha1Hex = (s) => crypto.createHash(\"sha1\").update(s).digest(\"hex\");\n" + tailLine + ["fileCacheKey", "extFileState", "installHalfNow", "maniTable", "unionNames", "withDeployLockSync", "ownVersionFolderPick"].map(pick).join("\n") + "\n" + outSrc.slice(bA, bB)
      + "\nreturn { run: maybeCompleteScreenSide, claim: claimStageInstall, on: (v) => { screenCompleteOn = v; }, st: () => ({ tries: screenCompleteTries, retry: screenCompleteRetry, busy: screenCompleteBusy }),"
      + " mode: (ts, staged) => screenSelfMode(ts, staged === undefined ? true : staged), dirty: () => screenAlertDirty, resync: () => { screenAlertDirty = false; return resyncInstallHalfAlert(path.dirname(__dirname)); } };"; // 경보 글의 할 일 갈래(2026-12-18 고침) — 정기 처리가 하는 대로(끝까지 맞췄는지를 돌려줌)
    const SCRIPTS = ["codex-bridge.js", "contract-lib.js"];
    const world = (tag, extVer) => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), "cb_self_" + tag + "_"));
      const w = { d, home: path.join(d, "home"), exts: path.join(d, "exts"), S: path.join(d, "src"), tmp: path.join(d, "tmp"), ws: path.join(d, "projA"), events: [], cmds: [], logs: [], onInstall: null };
      w.ext = path.join(w.exts, ID + "-" + extVer);
      for (const p of [w.home, w.tmp]) fs.mkdirSync(p, { recursive: true });
      // 이번 설치의 판(설치기를 돌린 폴더) · 확장 폴더에 깔린 옛 내용
      put(w.S, { "package.json": pkg(VER, { displayName: "새" }), "out/extension.js": "새 진입", "out/a.js": "새 모듈", "bridge/codex-bridge.js": "새 실행", "bridge/contract-lib.js": "새 라이브러리", "codex-bridge-0.1.110.vsix": "가짜 설치 파일" });
      put(w.ext, { "package.json": pkg(extVer, { displayName: "옛", __metadata: { id: "vsc-id" } }), "out/extension.js": "옛 진입", "out/a.js": "옛 모듈", "bridge/codex-bridge.js": "옛 실행", "bridge/contract-lib.js": "옛 라이브러리" });
      // 설치기가 한 일: 일하는 쪽에 새 세대(설치 기록) → 화면 쪽은 못 바꿈 → 꾸러미를 맡기고 설치 결과 기록에 그 지문
      const files = {}; for (const f of SCRIPTS) files[f] = sha1(fs.readFileSync(path.join(w.S, "bridge", f)));
      fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: VER, ts: TS, files }));
      w.install = (extRes) => {
        const v = { state: "unchecked", checked: 0, differ: [], target: null };
        const stage = I.stageForRecord(extRes, v, TS, w.S, w.home); // 설치기의 실제 길(cmdInstall 이 기록 바로 앞에서 부름)
        fs.writeFileSync(path.join(w.home, "install-result.json"), JSON.stringify(I.buildInstallResult(extRes, v, VER, w.S, SCRIPTS, TS, stage), null, 1) + "\n");
        return stage;
      };
      const vscode = { workspace: { get workspaceFolders() { return [{ uri: { fsPath: w.ws } }]; } }, Uri: { file: (p) => ({ fsPath: p }) },
        commands: { executeCommand: (cmd, uri) => { w.cmds.push([cmd, uri && uri.fsPath]); return w.onInstall ? w.onInstall() : Promise.resolve(); } } };
      const hookSetup = { BRIDGE_SCRIPTS: SCRIPTS, atomicWriteFile: (p, body) => { fs.writeFileSync(p, body); return true; } };
      const quiet = { log: (...a) => w.logs.push(a.join(" ")), warn: (...a) => w.logs.push(a.join(" ")) };
      // busy = 한 번만 읽기가 실패할 경로(파일은 그대로 있는데 잠깐 잠김) — 잠깐의 까닭으로 못 한 것을 다시 해 보는지 본다
      // skip = 경로 → 그대로 통과시킬 읽기 횟수(그다음 한 번만 실패 — 배포 잠금 안의 재확인에서만 못 읽는 경우 · 구현 검증 2회차)
      w.busy = new Set(); w.skip = new Map();
      const wfs = Object.create(fs);
      const busyErr = () => { const e = new Error("EBUSY: resource busy or locked"); e.code = "EBUSY"; return e; };
      wfs.readFileSync = (p, ...a) => {
        const k = path.resolve(String(p));
        if (w.busy.has(k)) { w.busy.delete(k); throw busyErr(); }
        if (w.skip.has(k)) { const n = w.skip.get(k); if (n > 0) w.skip.set(k, n - 1); else { w.skip.delete(k); throw busyErr(); } }
        return fs.readFileSync(p, ...a);
      };
      // readIntegrityStrict = 경보 장부 읽기(없음과 읽지 못함을 가름) — w.strictFail 이면 이번에 읽지 못한 것(장부를 통째로 다시 쓰는 쪽이 쓰지 않는지 본다)
      const make = () => new Function("fs", "path", "os", "crypto", "console", "vscode", "hookSetup", "install_half_1", "ext_complete_1", "own_code_stale_1", "BRIDGE_DIR", "OWN_INSTALL_RESULT", "INTEGRITY_FILE", "withIntegrityLockExt", "readIntegrity", "atomicWrite", "normWs", "ownSnap", "ownId", "ownVersion", "__dirname", "tE", "readIntegrityStrict", BODY)(
        wfs, path, { tmpdir: () => w.tmp }, crypto, quiet, vscode, hookSetup, H, C, { OWN_CODE_ENTRY_REL: "out/extension.js" }, w.home, path.join(w.home, "install-result.json"), "INTEGRITY",
        (f) => f(), () => w.events, (_f, json) => { w.events = JSON.parse(json).events; return true; }, (s) => path.normalize(String(s || "")).replace(/[\\/]+$/, "").toLowerCase(), {}, ID, extVer, path.join(w.ext, "out"), (ko) => ko, () => (w.strictFail ? null : w.events));
      w.fns = make();
      w.fns.on(true);
      w.reopen = () => { w.fns = make(); w.fns.on(true); }; // VS Code 를 닫았다 다시 연 창 — 확장의 기억(해 본 횟수 등)이 비어 있다
      w.alerts = () => { w.events = [
        { id: "1", kind: "bridge-drift", sig: "install-half:" + TS + ":k:s:3:n:abcd1234", workspace: w.ws },
        { id: "2", kind: "bridge-drift", sig: "bridge-drift:" + VER + ":1:abcd1234", workspace: w.ws },
        { id: "3", kind: "bridge-drift", sig: "install-half:" + TS + ":k:s:3:n:abcd1234", workspace: path.join(d, "projB") },
        { id: "4", kind: "verify-missing", sig: "install-half:" + TS + ":x", workspace: w.ws }]; };
      w.rec = () => JSON.parse(fs.readFileSync(path.join(w.home, "install-result.json"), "utf8"));
      w.baks = () => fs.readdirSync(w.tmp).filter((n) => n.startsWith("codex-bridge-extension-" + extVer + "-backup-"));
      return w;
    };
    const FULLV = () => ({ "package.json": pkg(VER, { displayName: "새", __metadata: { id: "vsc-new" } }), "out/extension.js": "새 진입", "out/a.js": "새 모듈", "bridge/codex-bridge.js": "새 실행", "bridge/contract-lib.js": "새 라이브러리" }); // 설치 명령이 그 버전 폴더에 넣는 것
    const settle = async (w) => { for (let i = 0; i < 100 && w.fns.st().busy; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 10)); };

    // ⓐ 같은 판 — 넣고 · 그 설치의 경보만 거두고 · 다시 돌아도 되풀이하지 않음
    {
      const w = world("same", VER);
      const st = w.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: path.join(w.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      w.alerts();
      w.fns.run("activate");
      const pj = JSON.parse(txt(w.ext, "package.json"));
      ok(st && w.rec().stage.fp === st.fp && txt(w.ext, "out/extension.js") === "새 진입" && txt(w.ext, "out/a.js") === "새 모듈" && txt(w.ext, "bridge/codex-bridge.js") === "새 실행" && txt(w.ext, "bridge/contract-lib.js") === "새 라이브러리" && pj.displayName === "새" && pj.__metadata.id === "vsc-id", "★★설치기가 화면 쪽을 못 바꾸고 맡긴 꾸러미로 확장이 자기 폴더를 그 설치의 판으로 마저 넣음(관리 칸은 살림)");
      ok(w.events.map((e) => e.id).join(",") === "2,3,4" && w.baks().length === 1 && txt(path.join(w.tmp, w.baks()[0]), "out/extension.js") === "옛 진입", "★그 설치의 '설치를 한 번 더' 경보만 이 창의 작업 폴더에서 거둠(다른 경보 · 다른 작업 폴더의 것은 그대로) · 바꾸기 전 파일은 설치기와 같은 임시 자리에");
      w.fns.run("upkeep"); w.fns.run("upkeep");
      ok(w.baks().length === 1 && w.fns.st().tries === 0 && !w.fns.st().retry, "다시 돌아도 되풀이하지 않음 — 이미 그 설치와 같은 폴더(보관 폴더도 더 생기지 않음)");
      rm(w.d);
    }
    // ⓑ 하지 않는 경우 — 실제 함수로
    {
      const runs = [];
      const tryOne = (tag, prep) => { const w = world(tag, VER); w.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false }); prep(w); w.fns.run("activate"); runs.push(txt(w.ext, "out/extension.js") === "옛 진입"); rm(w.d); };
      tryOne("off", (w) => w.fns.on(false));
      tryOne("git", (w) => fs.mkdirSync(path.join(w.ext, ".git")));
      tryOne("tamper", (w) => fs.appendFileSync(path.join(w.home, I.EXT_STAGE_DIR, "stage.json"), " "));
      tryOne("staged-other", (w) => fs.writeFileSync(path.join(w.home, I.EXT_STAGE_DIR, "files", "out", "a.js"), "바뀐 꾸러미"));
      tryOne("done", (w) => { const r = w.rec(); r.ext = { step: "updated", why: null, verified: "same", differ: 0, staleBuild: false }; fs.writeFileSync(path.join(w.home, "install-result.json"), JSON.stringify(r)); });
      tryOne("checkout-why", (w) => w.install({ state: "not-updated", why: "target-checkout", extensionId: ID, version: VER, vsixPath: null, staleBuild: false }));
      tryOne("linked", (w) => { fs.renameSync(w.ext, w.ext + "-real"); fs.symlinkSync(w.ext + "-real", w.ext, "junction"); }); // 확장 폴더 자체가 다른 폴더로 이어진 연결
      ok(runs.length === 7 && runs.every(Boolean), "★하지 않음 — 켜지지 않은 창 · git 작업 폴더 · 꾸러미 정보가 기록과 다름 · 꾸러미 파일이 바뀜 · 설치기가 '화면 쪽까지 들어갔다'고 적은 설치 · 설치기가 일부러 맡기지 않은 설치 · 확장 폴더가 연결");
    }
    // ⓒ 잠금을 못 잡으면 미뤘다가 10분 뒤 다시 — 같은 지문에서는 세 번까지
    {
      const realNow = Date.now; let off = 0; Date.now = () => realNow() + off;
      const prevT = process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = "200";
      try {
        const w = world("lock", VER);
        w.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        const lockP = path.join(w.home, ".deploy.lock");
        fs.writeFileSync(lockP, "다른 창이 잡은 잠금");
        w.fns.run("activate"); const a1 = w.fns.st();
        w.fns.run("upkeep"); const tries1 = w.fns.st().tries; // 10분이 지나지 않음 — 다시 하지 않음
        fs.unlinkSync(lockP); off += 11 * 60 * 1000; w.fns.run("upkeep");
        const okAfterLock = a1.retry === true && a1.tries === 1 && tries1 === 1 && txt(w.ext, "out/extension.js") === "새 진입";
        const w2 = world("lock3", VER);
        w2.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        const lock2 = path.join(w2.home, ".deploy.lock");
        fs.writeFileSync(lock2, "다른 창이 잡은 잠금");
        for (let i = 0; i < 4; i++) { w2.fns.run("upkeep"); off += 11 * 60 * 1000; }
        const t3 = w2.fns.st().tries;
        fs.unlinkSync(lock2); w2.fns.run("upkeep");
        // 다른 창이 이 꾸러미의 새 판 설치를 맡고 있으면(살아 있는 창 · 10분 안) 같은 판 넣기도 같은 폴더에 쓰지 않고 미룸(구현 검증 1회차)
        const w3 = world("claimed", VER);
        const st3 = w3.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        fs.writeFileSync(path.join(w3.home, I.EXT_STAGE_DIR, "claim.json"), JSON.stringify({ pid: process.ppid, at: Date.now(), fp: st3.fp }));
        w3.fns.run("activate");
        const claimed = w3.fns.st().retry === true && txt(w3.ext, "out/extension.js") === "옛 진입";
        // 꾸러미 정보를 잠깐 못 읽으면 다음에 다시 — 10분 뒤 넣음(구현 검증 1회차: 영구 중단으로 다뤘다)
        const w4 = world("busy-stage", VER);
        w4.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        w4.busy.add(path.resolve(path.join(w4.home, I.EXT_STAGE_DIR, "stage.json")));
        w4.fns.run("activate");
        const busyFirst = w4.fns.st().retry === true && txt(w4.ext, "out/extension.js") === "옛 진입";
        // 배포 잠금 안의 재확인에서만 잠깐 못 읽음 — 같은 판(설치 결과 기록) · 새 판(꾸러미 정보) 모두 그만두지 않고 10분 뒤 다시(구현 검증 2회차)
        const w5 = world("lock-reread", VER);
        w5.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        w5.skip.set(path.resolve(path.join(w5.home, "install-result.json")), 2); // 기록 확인 · 첫 판정의 두 번은 읽히고 잠금 안의 셋째 읽기만 실패
        w5.fns.run("activate");
        const rereadFirst = w5.fns.st().retry === true && txt(w5.ext, "out/extension.js") === "옛 진입";
        const w6 = world("lock-reread-vsix", OLD);
        w6.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w6.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
        w6.onInstall = () => { put(path.join(w6.exts, ID + "-" + VER), FULLV()); return Promise.resolve(); };
        w6.skip.set(path.resolve(path.join(w6.home, I.EXT_STAGE_DIR, "stage.json")), 1); // 첫 판정은 읽히고 잠금 안의 재확인만 실패
        w6.fns.run("activate"); await settle(w6);
        const vsixFirst = w6.fns.st().retry === true && w6.cmds.length === 0;
        off += 11 * 60 * 1000; w4.fns.run("upkeep"); w5.fns.run("upkeep"); w6.fns.run("upkeep"); await settle(w6);
        ok(okAfterLock && t3 === 3 && txt(w2.ext, "out/extension.js") === "옛 진입" && claimed && busyFirst && txt(w4.ext, "out/extension.js") === "새 진입" && rereadFirst && txt(w5.ext, "out/extension.js") === "새 진입" && vsixFirst && w6.cmds.length === 1 && w6.rec().ext.step === "updated", "★배포 잠금을 못 잡거나 · 다른 창이 새 판 설치를 맡고 있거나 · 꾸러미 정보나 기록을 잠깐 못 읽으면(잠금 안의 재확인 포함) 미루고 10분 뒤 다시 해 봄(그 전에는 다시 하지 않음) · 같은 지문에서는 세 번까지만(되풀이로 보관 폴더가 쌓이지 않게)");
        rm(w.d); rm(w2.d); rm(w3.d); rm(w4.d); rm(w5.d); rm(w6.d);
      } finally { Date.now = realNow; if (prevT === undefined) delete process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; else process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = prevT; }
    }
    // ⓓ 새 판(화면 쪽이 옛 버전) — VS Code 설치 명령으로 넣고, 들어간 것을 확인한 뒤에만 기록을 '화면 쪽까지 들어감'으로
    {
      const w = world("vsix", OLD);
      const st = w.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      w.alerts();
      // 그 버전의 폴더가 이미 있는데 진입 파일만 같고 다른 모듈은 옛 것 — 들어간 것으로 치지 않고 설치 명령을 부른다(구현 검증 1회차: 진입 파일 하나로 들어갔다고 적었다)
      const NB = path.join(w.exts, ID + "-" + VER);
      put(NB, Object.assign(FULLV(), { "out/a.js": "옛 모듈" }));
      w.onInstall = () => { put(NB, FULLV()); return Promise.resolve(); };
      w.fns.run("activate"); await settle(w);
      const r = w.rec();
      // 같은 자리의 다른 꼴 셋(구현 검증 2회차) — 설치 결과 기록에서 지문이 빠진 모듈이 옛 것 · 확장 정보 파일만 옛 것(명령 선언 등) · 정확한 이름의 폴더는 없고 보관해 둔 사본(확장 이름-버전-backup)만 있음
      const pre = async (tag, prep) => {
        const x = world(tag, OLD);
        x.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(x.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
        prep(x);
        x.onInstall = () => { put(path.join(x.exts, ID + "-" + VER), FULLV()); return Promise.resolve(); };
        x.fns.run("activate"); await settle(x);
        const done = x.cmds.length === 1 && x.rec().ext.step === "updated";
        rm(x.d); return done;
      };
      const viaRecGap = await pre("vsix-recgap", (x) => { const rr = x.rec(); delete rr.screen["out/a.js"]; fs.writeFileSync(path.join(x.home, "install-result.json"), JSON.stringify(rr, null, 1) + "\n"); put(path.join(x.exts, ID + "-" + VER), Object.assign(FULLV(), { "out/a.js": "옛 모듈" })); });
      const viaPkg = await pre("vsix-pkg", (x) => put(path.join(x.exts, ID + "-" + VER), Object.assign(FULLV(), { "package.json": pkg(VER, { __metadata: { id: "vsc-old" } }) })));
      const viaBackup = await pre("vsix-backup", (x) => put(path.join(x.exts, ID + "-" + VER + "-backup"), FULLV()));
      ok(w.cmds.length === 1 && w.cmds[0][0] === "workbench.extensions.installExtension" && w.cmds[0][1] === path.join(w.home, I.EXT_STAGE_DIR, "codex-bridge-0.1.110.vsix") && r.ext.step === "updated" && r.ext.by === "extension" && Date.parse(r.ts) > Date.parse(TS) && Math.abs(Date.parse(r.ts) - Date.now()) < 60000 && r.stage.fp === st.fp && w.events.map((e) => e.id).join(",") === "2,3,4" && !fs.existsSync(path.join(w.home, I.EXT_STAGE_DIR, "claim.json")) && txt(w.ext, "out/extension.js") === "옛 진입" && viaRecGap && viaPkg && viaBackup, "★★새 판은 맡긴 설치 파일로 VS Code 설치 명령을 한 번 부르고 · 들어간 것을 꾸러미에 적힌 지문(화면 쪽 코드 · 품은 실행 파일 · 확장 정보 파일)으로 확인한 뒤에만 기록을 '화면 쪽까지 들어감'(시각을 지금으로 — 창 다시 불러오기 표시의 근거)으로 · 그 설치의 경보를 거둠 · 지금 폴더는 건드리지 않음 · 그 버전 폴더가 진입 파일만 같거나 · 기록에서 빠진 모듈이 옛 것이거나 · 확장 정보 파일만 옛 것이거나 · 보관 사본만 있으면 들어간 것으로 치지 않음");
      w.fns.run("upkeep"); await settle(w);
      const w2 = world("vsix-miss", OLD);
      w2.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w2.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      w2.onInstall = () => Promise.resolve(); // 명령은 끝났다는데 들어가지 않음
      w2.fns.run("activate"); await settle(w2);
      const w3 = world("vsix-fail", OLD);
      w3.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w3.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      w3.onInstall = () => Promise.reject(new Error("설치 실패"));
      w3.fns.run("activate"); await settle(w3);
      const w4 = world("vsix-throw", OLD);
      w4.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w4.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      w4.onInstall = () => { throw new Error("그 자리에서 실패"); };
      let threw = false; try { w4.fns.run("activate"); } catch { threw = true; } await settle(w4);
      const w6 = world("vsix-busy", OLD);
      w6.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w6.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      w6.busy.add(path.resolve(path.join(w6.home, I.EXT_STAGE_DIR, "codex-bridge-0.1.110.vsix")));
      w6.fns.run("activate"); await settle(w6);
      ok(w6.cmds.length === 0 && w6.fns.st().retry === true && w6.rec().ext.step === "not-updated" && w.cmds.length === 1 && w2.rec().ext.step === "not-updated" && w2.rec().ts === TS && w2.fns.st().retry === true && w3.rec().ext.step === "not-updated" && w3.fns.st().retry === true && !threw && w4.fns.st().busy === false && w4.fns.st().retry === true && [w2, w3, w4, w6].every((x) => !fs.existsSync(path.join(x.home, I.EXT_STAGE_DIR, "claim.json"))), "★넣은 뒤에는 다시 부르지 않음 · 명령이 끝났다는데 그 버전이 없거나 · 명령이 실패하거나 · 그 자리에서 예외를 내거나 · 설치 파일을 잠깐 못 읽으면 기록을 바꾸지 않고 10분 뒤 다시(맡았다는 표는 거두고 '도는 중'도 풀림)");
      // 설치 명령이 도는 동안 새 설치가 기록을 바꿈 — 그 기록은 새 설치의 것이 맞으므로 건드리지 않는다
      const w5 = world("vsix-race", OLD);
      w5.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w5.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      const NEWER = "2026-12-17T09:00:00.000Z";
      w5.onInstall = () => { put(path.join(w5.exts, ID + "-" + VER), FULLV()); const r = w5.rec(); r.ts = NEWER; r.stage = null; fs.writeFileSync(path.join(w5.home, "install-result.json"), JSON.stringify(r, null, 1) + "\n"); return Promise.resolve(); };
      w5.fns.run("activate"); await settle(w5);
      const r5 = w5.rec();
      ok(r5.ts === NEWER && r5.ext.step === "not-updated" && r5.ext.by === undefined && r5.stage === null && w5.fns.st().retry === true, "★설치 명령이 도는 동안 새 설치가 기록을 바꿨으면 그 기록을 고쳐 쓰지 않음(새 설치의 기록이 맞다)");
      rm(w.d); rm(w2.d); rm(w3.d); rm(w4.d); rm(w5.d); rm(w6.d);
    }
    // ⓔ 새 판 설치를 한 창만 — 맡았다는 표(claimStageInstall)
    {
      const w = world("claim", OLD);
      const dir = path.join(w.home, I.EXT_STAGE_DIR); fs.mkdirSync(dir, { recursive: true });
      const put1 = (o) => fs.writeFileSync(path.join(dir, "claim.json"), JSON.stringify(Object.assign({ fp: FPB, at: Date.now() }, o)));
      put1({ pid: process.ppid }); const t1 = w.fns.claim(dir, FPB);
      put1({ pid: 999999999 }); const t2 = w.fns.claim(dir, FPB);
      put1({ pid: process.ppid, at: Date.now() - 11 * 60 * 1000 }); const t3 = w.fns.claim(dir, FPB);
      put1({ pid: process.ppid, fp: "c".repeat(40) }); const t4 = w.fns.claim(dir, FPB);
      ok(t1 === "taken" && t2 === "mine" && t3 === "mine" && t4 === "mine" && JSON.parse(fs.readFileSync(path.join(dir, "claim.json"), "utf8")).pid === process.pid, "★다른 창이 10분 안에 맡았고 살아 있으면 맡지 않음 · 그 창이 없거나 10분이 지났거나 다른 꾸러미의 표면 이 창이 맡음");
      rm(w.d);
    }
    // ⓕ 경보의 할 일 갈래 — 사용자는 설치기를 돌릴 수 없다(2026-12-18 사용자 지적: 할 수 있는 것은 창 다시 불러오기뿐인데 '설치를 한 번 더 돌려 주세요'가 떴다).
    //   하네스가 마저 넣는 중이면 '하실 일 없음' · 세 번 해 봐도 못 했거나 맡긴 파일로 넣을 수 없으면 'VS Code 를 닫았다 열기(그래도면 Claude 에게)' · 마저 넣지 않는 설치면 'Claude 에게'.
    //   처지가 바뀌면 정기 처리가 그 설치의 경보 글을 바꾸고, 한쪽만 설치가 풀리면 거둔다(실제 함수로)
    const halfOf = (w) => w.events.filter((e) => e.kind === "bridge-drift" && String(e.sig).startsWith("install-half:") && e.workspace === w.ws);
    const tagOf = (e) => (H.halfSigKey(e.sig) || {}).tag;
    {
      const realNow = Date.now; let off = 0; Date.now = () => realNow() + off;
      const prevT = process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = "200";
      try {
        // (가) 켜질 때 잠금을 못 잡아 미뤄짐 → '마저 바꾸는 중'(옛 꼴의 경보도 그 글로) → 세 번을 다 쓰면 '못 함'으로 바뀜(새 경보 · 확인 안 함) · 다른 경보는 그대로
        const w = world("mode", VER);
        w.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        w.alerts(); w.events[0].ack = true;
        const lockP = path.join(w.home, ".deploy.lock"); fs.writeFileSync(lockP, "다른 창이 잡은 잠금");
        w.fns.run("activate"); const m1 = w.fns.mode(TS), d1 = w.fns.dirty(); w.fns.resync();
        const h1 = halfOf(w);
        const ok1 = m1 === "completing" && d1 === true && h1.length === 1 && tagOf(h1[0]) === "c" && /하실 일은 없어요/.test(h1[0].detailKo) && h1[0].ack === false && ["2", "3", "4"].every((id) => w.events.some((e) => e.id === id));
        const id1 = h1.length ? h1[0].id : null; w.fns.resync(); const same1 = halfOf(w).length === 1 && halfOf(w)[0].id === id1; // 같은 갈래면 그대로(되풀이로 새 경보를 만들지 않음)
        for (let i = 0; i < 2; i++) { off += 11 * 60 * 1000; w.fns.run("upkeep"); }
        const m2 = w.fns.mode(TS); w.fns.resync(); const h2 = halfOf(w);
        const ok2 = m2 === "gave-up" && w.fns.st().tries === 3 && h2.length === 1 && tagOf(h2[0]) === "g" && h2[0].id !== id1 && /VS Code 를 완전히 닫았다가 다시 열어 주세요/.test(h2[0].detailKo) && h2[0].detailKo.includes(H.ASK_CLAUDE_KO) && !/설치를 (한 번 더|다시) 돌려/.test(h2[0].detailKo);
        // (나) VS Code 를 닫았다 다시 엶 → 하네스가 다시 해 봄(잠금이 풀려 넣음) → 그 경보를 거둠(어느 쪽이 나중인지 모르는 경보 · 다른 작업 폴더의 것은 그대로)
        fs.unlinkSync(lockP); w.reopen(); w.fns.run("activate"); w.fns.resync();
        const ok3 = txt(w.ext, "out/extension.js") === "새 진입" && halfOf(w).length === 0 && ["2", "3"].every((id) => w.events.some((e) => e.id === id));
        ok(ok1 && same1 && ok2 && ok3, "★★켜질 때 잠금을 못 잡아 미뤄지면 '마저 바꾸는 중 — 하실 일 없음'(옛 꼴 경보도 그 글로 · 확인 안 함) · 같은 갈래면 그대로 · 세 번을 다 쓰면 'VS Code 를 닫았다 열기 → 그래도면 Claude 에게'로 바뀜(새 경보) · 다시 열면 다시 해 보고 넣으면 그 경보를 거둠 · 다른 경보는 그대로");
        // (다) 설치 전에 켜져 경보가 없던 창 — 맡긴 파일이 기록과 달라 넣을 수 없으면(한 번 만에 '못 함') 그 경보를 새로 냄 · 이 작업 폴더에 다른 경보가 이미 있으면 내지 않음
        const w2 = world("mode-final", VER);
        w2.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        fs.writeFileSync(path.join(w2.home, I.EXT_STAGE_DIR, "files", "out", "a.js"), "바뀐 꾸러미");
        w2.fns.run("upkeep"); w2.fns.resync();
        const add = halfOf(w2);
        const w3 = world("mode-final-other", VER);
        w3.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        fs.writeFileSync(path.join(w3.home, I.EXT_STAGE_DIR, "files", "out", "a.js"), "바뀐 꾸러미");
        w3.events = [{ id: "p", kind: "bridge-drift", sig: "bridge-drift:" + VER + ":1:abcd1234", workspace: w3.ws }];
        w3.fns.run("upkeep"); w3.fns.resync();
        ok(w2.fns.mode(TS) === "gave-up" && w2.fns.st().retry === false && add.length === 1 && tagOf(add[0]) === "g" && add[0].act === "reinstall" && txt(w2.ext, "out/extension.js") === "옛 진입" && w3.fns.mode(TS) === "gave-up" && halfOf(w3).length === 0 && w3.events.length === 1, "★열려 있던 창에서 맡긴 파일로 넣을 수 없으면(다시 해도 같은 결과) 한 번 만에 '못 함' 경보를 새로 냄 — 끝줄이 '스스로 마저 바꾼다'고 했으니 조용히 있지 않음 · 이 작업 폴더에 다른 경보가 이미 말하고 있으면 내지 않음");
        // (라) 맡기지 않은 설치(확장 만들기 실패) — 남아 있던 '마저 바꾸는 중' 글은 'Claude 에게'로 바뀜 · 경보가 없던 창에는 새로 내지 않음(종전처럼 켜질 때 말함)
        const w4 = world("mode-none", VER);
        const st4 = w4.install({ state: "not-updated", why: "build-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: true });
        const ev4 = H.halfEvent({ state: "half", known: true, older: false, why: "build-failed", ts: TS, recVersion: VER, extVersion: VER, diff: 4, screenNames: [], bundleNames: [], partial: false }, sha1, null, "completing");
        w4.events = [{ id: "c4", kind: "bridge-drift", sig: ev4.sig, workspace: w4.ws, act: "reinstall", detailKo: ev4.detailKo }];
        w4.fns.run("upkeep"); w4.fns.resync(); const h4 = halfOf(w4);
        const w5 = world("mode-none-quiet", VER);
        w5.install({ state: "not-updated", why: "build-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: true });
        w5.fns.run("upkeep"); w5.fns.resync();
        ok(st4 === null && w4.fns.mode(TS) === null && h4.length === 1 && tagOf(h4[0]) === "a" && h4[0].detailKo.includes(H.ASK_CLAUDE_KO) && /스스로 마저 바꿀 수 없어요/.test(h4[0].detailKo) && halfOf(w5).length === 0, "맡기지 않은 설치(확장 만들기 실패)는 하네스가 마저 넣지 않으므로 남아 있던 글을 'Claude 대화에 「하네스 설치를 다시 해 줘」'로 바꿈 · 경보가 없던 창에는 새로 내지 않음(종전처럼 켜질 때)");
        // (바) 켜질 때 첫 기록 읽기만 실패 — 다시 해 볼 차례가 남았으니 맡긴 파일이 있는 설치는 '마저 바꾸는 중'(구현 검증 2026-12-18 1회차: 'Claude 에게'라고 했다)
        const w6 = world("mode-first-read", VER);
        w6.install({ state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false });
        w6.busy.add(path.resolve(path.join(w6.home, "install-result.json")));
        w6.fns.run("activate");
        const firstRead = w6.fns.st().retry === true && w6.fns.st().tries === 1 && w6.fns.mode(TS, true) === "completing" && w6.fns.mode(TS, false) === null && txt(w6.ext, "out/extension.js") === "옛 진입";
        // (사) 경보 글 맞추기를 끝내지 못하면 false — 경보 장부를 못 읽으면 쓰지 않음(다른 기능의 경보를 지우지 않음) · 판정을 가리지 못해도 false(부르는 쪽이 1분 뒤 다시) · 다 읽히면 true
        w6.events = [{ id: "keep", kind: "enrich-consent", sig: "e", workspace: w6.ws }];
        w6.strictFail = true; const s1 = w6.fns.resync(); const untouched = w6.events.length === 1 && w6.events[0].id === "keep";
        w6.strictFail = false; w6.busy.add(path.resolve(path.join(w6.home, "install-result.json"))); const s2 = w6.fns.resync();
        const s3 = w6.fns.resync();
        ok(firstRead && s1 === false && untouched && s2 === false && s3 === true && w6.events.some((e) => e.id === "keep"), "★★켜질 때 첫 기록 읽기만 실패해 다시 해 볼 차례가 남았으면 맡긴 파일이 있는 설치는 '마저 바꾸는 중'(맡긴 파일이 없으면 Claude 에게) · 경보 글 맞추기는 경보 장부를 못 읽으면 쓰지 않고(다른 기능의 경보 그대로) · 판정을 가리지 못해도 끝내지 못한 것으로 알림(1분 뒤 다시) · 다 읽히면 끝냄");
        rm(w.d); rm(w2.d); rm(w3.d); rm(w4.d); rm(w5.d); rm(w6.d);
      } finally { Date.now = realNow; if (prevT === undefined) delete process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; else process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = prevT; }
    }
    // (마) 새 판을 넣는 동안은 '마저 바꾸는 중' · 넣고 기록을 고친 뒤에는 그 창에 경보를 새로 내지 않음(그 창의 할 일은 '창 다시 불러오기')
    {
      const w = world("mode-vsix", OLD);
      w.install({ state: "not-updated", why: "cli-not-found", extensionId: ID, version: VER, vsixPath: path.join(w.S, "codex-bridge-0.1.110.vsix"), staleBuild: false });
      let during = null;
      w.onInstall = () => { during = w.fns.mode(TS); put(path.join(w.exts, ID + "-" + VER), FULLV()); return Promise.resolve(); };
      w.fns.run("activate"); await settle(w);
      const dAfter = w.fns.dirty(); w.fns.resync();
      ok(during === "completing" && w.rec().ext.step === "updated" && dAfter === true && halfOf(w).length === 0, "새 판 설치 명령이 도는 동안은 '마저 바꾸는 중' · 넣은 뒤에는 정기 처리가 글을 맞추되 그 창에 경보를 새로 내지 않음(기록이 '화면 쪽까지 들어감' — 할 일은 창 다시 불러오기)");
      rm(w.d);
    }
  }

  console.log("[9] 배선");
  {
    const act = src.slice(src.indexOf("export function activate("), src.indexOf("export function activate(") + 4000);
    const iCap = act.indexOf("captureOwnCodeAtLoad(context)"), iOn = act.indexOf("screenCompleteOn = context.extensionMode === vscode.ExtensionMode.Production && !!ownId && !!ownVersion && !!ownSnap;"), iRun = act.indexOf("maybeCompleteScreenSide(\"activate\")"), iDep = act.indexOf("deployBridgeRuntime(context);");
    ok(iCap > 0 && iCap < iOn && iOn < iRun && iRun < iDep, "★켜질 때: 자기 코드 지문을 뜬 다음 · 배치 앞에서 — 정식 설치로 켜졌고 '창 다시 불러오기' 장치가 켜진 창만");
    const up = src.slice(src.indexOf("function runStateUpkeep("), src.indexOf("function computeState("));
    ok(up.indexOf("maybeCompleteScreenSide(\"upkeep\")") > 0 && up.indexOf("maybeCompleteScreenSide(\"upkeep\")") < up.indexOf("ownCodeUpkeep(bridgeNow)"), "정기 처리: 자기 코드 판 어긋남 관측보다 먼저(같은 차례에 바뀐 것을 봄)");
    const iRs = up.indexOf("if (screenAlertDirty && Date.now() >= screenAlertRetryAt) {");
    ok(iRs > up.indexOf("maybeCompleteScreenSide(\"upkeep\")") && iRs < up.indexOf("ownCodeUpkeep(bridgeNow)") && (src.match(/resyncInstallHalfAlert\(/g) || []).length === 2
      && /try \{ settled = resyncInstallHalfAlert\(path\.dirname\(__dirname\)\); \}[^\n]*\n\s*if \(!settled\) \{ screenAlertDirty = true; screenAlertRetryAt = Date\.now\(\) \+ SCREEN_ALERT_RETRY_MS; \}/.test(up), "정기 처리: 마저 넣기 바로 뒤에, 처지가 바뀌었을 수 있는 차례에만 그 설치의 경보 글을 맞춤(부르는 곳은 여기 하나) · 끝까지 맞추지 못했으면 표시를 남겨 1분 뒤 다시(구현 검증 2026-12-18 1회차)");
    const fn = src.slice(src.indexOf("function maybeCompleteScreenSide("), src.indexOf("function ownCodeUpkeep("));
    ok(/withDeployLockSync\(\(\) => \{\s*const again = readScreenComplete\(root, stageDir\);[^\n]*\n\s*if \(again\.recUnreadable[^\n]*\n\s*if \(again\.plan\.act !== "overlay"[^\n]*\n\s*if \(stageClaimedByOther\(stageDir, again\.fp\)\) \{ result = "claimed"; return true; \}[^\n]*\n\s*result = overlayFromStage\(/.test(fn) && (fn.match(/overlayFromStage\(/g) || []).length === 1, "★같은 판 넣기는 배포 잠금 안에서 다시 가린 뒤에만(잠깐 못 읽으면 다시 해 봄 · 다른 창이 먼저 마쳤거나 새 설치가 있었으면 하지 않음 · 다른 창의 새 판 설치 표가 살아 있으면 하지 않음)");
    // 그 버전 폴더 이름 규칙이 두 곳에서 같다 — 확장 폴더를 고를 때(src/ext-complete.ts) · 옆 버전 폴더를 찾을 때(src/extension.ts — 시험이 떼어 돌리는 묶음이라 따로 둠)
    const tailOf = (text, name) => { const m = text.match(new RegExp("const " + name + " = (/[^\\n]+/);")); return m ? m[1] : null; };
    const ecSrc = fs.readFileSync(path.join(ROOT, "src", "ext-complete.ts"), "utf8");
    ok(tailOf(ecSrc, "PLATFORM_TAIL") && tailOf(ecSrc, "PLATFORM_TAIL") === tailOf(src, "OWN_PLATFORM_TAIL") && /const hit = ownVersionFolderPick\(names, base\);/.test(src.slice(src.indexOf("function ownNeighborMeta("), src.indexOf("function ownNeighborMeta(") + 900)) && /const hit = ownVersionFolderPick\(names, base\);/.test(src.slice(src.indexOf("function ownNeighborDir("), src.indexOf("function ownNeighborDir(") + 900)), "그 버전 폴더 이름 규칙(확장 이름-버전 · 플랫폼 꼬리만)이 확장 폴더 고르기와 옆 버전 폴더 찾기 두 곳에서 같음(구현 검증 2회차)");
  }

  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.log("  ❌ 시험이 예외로 멈춤: " + ((e && e.stack) || e)); process.exit(1); });
