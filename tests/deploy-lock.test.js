"use strict";
// 끊긴 설치가 남긴 '설치 작업 중' 표시(배포 잠금 .deploy.lock)를 하네스가 스스로 거두기 — 결정 D-2026-12-19-interrupted-install(조각 다 · 앞 결정 D-2026-12-10-self-execute).
// 설치기 · VS Code 창의 브릿지 확장 · 프로젝트 지도 전환 점검이 일하다 끝나면 표시가 남아, 그동안 배치 · 덜 된 설치 마저 넣기 · 맞추기 단추 · 설치기가 모두 멈췄다
// (보관함 4e321a9be93d13c5 · c36eac3f0f0775c6 · 5364ebe0fed01b87 · 실사고 2026-11-18 손으로 옮김).
// ① 표 판독(bridge/map-runtime.js parseDeployLockToken) ② 주인 판정(deployLockHolder) ③ 옮기기(reclaimDeadDeployLock — 회수 권리 사슬)
// ④ 번호 재사용 판정(deployLockReused)과 설치기의 시작 시각 물음 글 ⑤ 화면 글(src/deploy-lock-view.ts) ⑥ 확장이 켜질 때 · 정기 처리 · 단추 앞에서 살피고 거두기(out/extension.js 에서 뽑아 임시 폴더에서).
// 설치기 쪽 실제 실행은 tests/install.test.js [11], 지도 전환 점검 쪽은 tests/p3b-cutover.test.js [9차 잠금].
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "cb_dlock_home_")); // 이 파일이 부르는 브릿지 모듈은 이 임시 폴더만 쓴다(실제 홈의 경보 장부에 쓰지 않게)
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const HOME = process.env.CODEX_BRIDGE_HOME;
const MR = require(path.join(ROOT, "bridge", "map-runtime.js"));
const V = require(path.join(ROOT, "out", "deploy-lock-view.js"));
const G = require(path.join(ROOT, "out", "claude-ghost.js"));
const H = require(path.join(ROOT, "out", "install-half.js"));
const C = require(path.join(ROOT, "out", "ext-complete.js"));
const I = require(path.join(ROOT, "install.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const realNow = Date.now;
let off = 0; // 시험 안의 시계(정기 처리의 10분 · 나이 판정을 앞당겨 본다)
Date.now = () => realNow() + off;
const sha1 = (b) => crypto.createHash("sha1").update(b).digest("hex");
const ftOf = (ms) => String((BigInt(Math.floor(ms)) + 11644473600000n) * 10000n); // Windows 의 프로그램 생성 시각 꼴(100나노초 단위)
const dirOf = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), "cb_dlock_" + tag + "_"));
const tokOf = (o) => JSON.stringify(Object.assign({ v: 1, pid: 999999999, rnd: "r" + Math.random().toString(36).slice(2, 10), ts: new Date(realNow()).toISOString(), by: "installer" }, o || {}));
const names = (d) => fs.readdirSync(d);
const moved = (d) => names(d).filter((n) => n.startsWith(".deploy.lock.quarantined."));
const tick = () => new Promise((r) => setTimeout(r, 20));
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* 없음 */ } };
const busy = () => { const e = new Error("EBUSY: resource busy or locked"); e.code = "EBUSY"; return e; };

async function main() {
  console.log("[1] 표 판독(parseDeployLockToken)");
  {
    const p = MR.parseDeployLockToken(JSON.stringify({ v: 1, pid: 4321, rnd: "ab12", ts: "2026-12-19T01:02:03.000Z", by: "extension", extra: 1 }));
    ok(!!p && p.pid === 4321 && p.by === "extension" && p.tsMs === Date.parse("2026-12-19T01:02:03.000Z") && MR.parseDeployLockToken(JSON.stringify({ v: 1, pid: 7, rnd: "x", ts: "2026-12-19T01:02:03.000Z" })).by === null && MR.parseDeployLockToken(JSON.stringify({ v: 1, pid: 7, rnd: "x", ts: "2026-12-19T01:02:03.000Z", by: "누구" })).by === null, "v1 표는 번호 · 만든 때 · 누가를 읽음(다른 칸이 더 있어도 받음 · 누가가 없거나 모르는 이름이면 비움)");
    ok(["", "{\"v\":1,\"pid\":7,", "1234-abcdef", "1234", JSON.stringify({ v: 1, pid: 7, rnd: "x" }), JSON.stringify({ v: 2, pid: 7, rnd: "x", ts: "2026-12-19T01:02:03.000Z" }), JSON.stringify({ v: 1, pid: 0, rnd: "x", ts: "2026-12-19T01:02:03.000Z" }), JSON.stringify({ v: 1, pid: 7, rnd: "", ts: "2026-12-19T01:02:03.000Z" })].every((r) => MR.parseDeployLockToken(r) === null), "빈 글 · 쓰다 만 조각 · '번호-글자' 꼴 · 만든 때 없음 · 다른 판 · 번호 0 · 무작위 글자 없음은 표가 아님(null)");
    ok(MR.parseDeployLockToken(JSON.stringify({ v: 1, pid: 7, rnd: "x", ts: "언젠가" })) === null, "만든 때를 날짜로 읽을 수 없으면 표가 아님");
  }

  console.log("[2] 주인 판정(deployLockHolder)");
  {
    const d = dirOf("holder"), L = path.join(d, ".deploy.lock");
    ok(MR.deployLockHolder(L, null).st === "gone", "파일이 없으면 gone");
    fs.writeFileSync(L, tokOf({ ts: new Date(realNow() - 3600000).toISOString() }));
    const hd = MR.deployLockHolder(L, null);
    ok(hd.st === "dead" && hd.pid === 999999999 && hd.by === "installer" && hd.ageMs >= 3600000 - 2000, "끝난 번호(ESRCH)면 dead — 만든 때로 나이를 셈");
    fs.writeFileSync(L, tokOf({ pid: process.ppid }));
    ok(MR.deployLockHolder(L, null).st === "alive", "살아 있는 다른 번호면 alive");
    const own = tokOf({ pid: process.pid });
    fs.writeFileSync(L, own);
    ok(MR.deployLockHolder(L, null).st === "same-pid" && MR.deployLockHolder(L, own).st === "mine", "이 프로그램 번호인데 지금 쥔 표가 아니면 same-pid · 쥔 표 그대로면 mine");
    const realRead = fs.readFileSync; let tries = 0;
    fs.readFileSync = function (p, ...a) { if (path.resolve(String(p)) === path.resolve(L)) { tries++; throw busy(); } return realRead.call(fs, p, ...a); };
    let hu = null; try { hu = MR.deployLockHolder(L, null); } finally { fs.readFileSync = realRead; }
    ok(hu.st === "unreadable" && tries === 5 && Number.isFinite(hu.ageMs), "없음이 아닌 이유로 다섯 번 모두 읽지 못하면 unreadable(끝난 것으로 보지 않음 · 나이는 파일 고친 때로)");
    rm(d);
  }

  console.log("[3] 옮기기(reclaimDeadDeployLock — 회수 권리 사슬)");
  {
    const lockIn = (tag) => { const d = dirOf(tag); return { d, L: path.join(d, ".deploy.lock") }; };
    const recs = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, "integrity.json"), "utf8")).events.filter((e) => e.kind === "deploy-lock-reclaimed"); } catch { return []; } };
    { // ① 끝난 주인 — 바이트 그대로 옆으로 · 본 자리 비움 · 권리 파일 정리 · 정보 기록 한 줄
      const { d, L } = lockIn("dead"), raw = tokOf({ by: "installer" });
      fs.writeFileSync(L, raw);
      const n0 = recs().length;
      const r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "exited", by: "extension" });
      const q = moved(d), rec = recs().pop();
      ok(r.ok && !!r.to && q.length === 1 && fs.readFileSync(path.join(d, q[0]), "utf8") === raw && !fs.existsSync(L) && !names(d).some((n) => n.includes(".rc-")) && recs().length === n0 + 1 && rec.pid === 999999999 && rec.by === "installer" && rec.clearedBy === "extension" && rec.severity === "info" && rec.movedTo === q[0] && !rec.workspace, "★끝난 주인의 표 — 지우지 않고 바이트 그대로 옆 이름으로 옮김 · 본 자리 비움 · 권리 파일 정리 · 정보 기록 한 줄(번호 · 누가 · 치운 쪽 · 옮긴 이름 · 경보 수에 들지 않는 정보 등급)");
      rm(d);
    }
    { // ② 권리를 쥔 뒤 다시 읽은 글이 다르면(새 표) 손대지 않음
      const { d, L } = lockIn("changed"), raw = tokOf({}), fresh = tokOf({ pid: process.ppid });
      fs.writeFileSync(L, fresh);
      const r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "exited", by: "installer" });
      ok(r.ok && !r.to && r.why === "changed" && fs.readFileSync(L, "utf8") === fresh && moved(d).length === 0, "★판정한 표와 지금 표가 다르면(그새 새 주인) 옮기지 않음");
      rm(d);
    }
    { // ③ 끝났다는 까닭인데 살아 있는 번호면 옮기지 않음
      const { d, L } = lockIn("alive"), raw = tokOf({ pid: process.ppid });
      fs.writeFileSync(L, raw);
      const r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "exited", by: "installer" });
      ok(!r.ok && r.why === "not-dead" && fs.readFileSync(L, "utf8") === raw && moved(d).length === 0 && !names(d).some((n) => n.includes(".rc-")), "끝났다는 까닭(exited)인데 그 번호가 살아 있으면 옮기지 않음(권리 파일도 만들지 않음)");
      rm(d);
    }
    { // ④ 살아 있는 다른 회수자가 권리를 쥐고 있으면 물러남
      const { d, L } = lockIn("busy"), raw = tokOf({});
      fs.writeFileSync(L, raw);
      const claim = L + ".rc-" + sha1(raw).slice(0, 16);
      fs.writeFileSync(claim, process.ppid + "-abcdef");
      const r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "exited", by: "installer" });
      ok(!r.ok && r.why === "reclaim-busy" && fs.readFileSync(L, "utf8") === raw && fs.readFileSync(claim, "utf8") === process.ppid + "-abcdef", "★같은 표를 살아 있는 다른 프로그램이 치우는 중이면(권리 파일) 물러남 — 한 표에 회수자는 하나");
      rm(d);
    }
    { // ⑤ 이름 바꾸기가 잠깐 막히면 다시 — 두 번 막힌 뒤 됨 · 다섯 번 모두 막히면 옮기지 못함(본 표 그대로 · 내 권리만 놓음)
      const realRename = fs.renameSync;
      const tryWith = (fails) => {
        const { d, L } = lockIn("rename" + fails), raw = tokOf({});
        fs.writeFileSync(L, raw);
        let n = 0;
        fs.renameSync = function (a, b) { if (path.resolve(String(a)) === path.resolve(L) && n++ < fails) throw busy(); return realRename.apply(fs, arguments); };
        let r = null; try { r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "exited", by: "installer" }); } finally { fs.renameSync = realRename; }
        const out = { r, lockLeft: fs.existsSync(L) && fs.readFileSync(L, "utf8") === raw, moved: moved(d).length, claims: names(d).filter((x) => x.includes(".rc-")).length, n };
        rm(d); return out;
      };
      const a = tryWith(2), b = tryWith(99);
      ok(a.r.ok && !!a.r.to && a.moved === 1 && !a.lockLeft && a.n === 3 && !b.r.ok && b.r.why === "move-failed" && b.lockLeft && b.moved === 0 && b.claims === 0 && b.n === 5, "★옮기기가 잠깐 막히면 짧게 다시(두 번 막힌 뒤 옮김) · 다섯 번 모두 막히면 '옮기지 못함'(본 표 그대로 · 권리 파일은 내 것만 놓아 남지 않음)");
    }
    { // ⑥ 번호 재사용 판정이면 살아 있는 번호여도 옮김
      const { d, L } = lockIn("reused"), raw = tokOf({ pid: process.ppid });
      fs.writeFileSync(L, raw);
      const r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "reused", by: "extension" });
      const rec = recs().pop();
      ok(r.ok && !!r.to && !fs.existsSync(L) && moved(d).length === 1 && rec.why === "reused" && /그 번호는 지금 다른 프로그램이 쓰고 있어요/.test(rec.detailKo), "번호 재사용(그 번호의 프로그램이 표를 만든 뒤에 시작)으로 판정한 표는 살아 있는 번호여도 옮김 — 정보 기록에 그 사실");
      rm(d);
    }
    { // ⑦ 꼴을 모르는 표는 어떤 까닭으로도 옮기지 않음
      const { d, L } = lockIn("formless");
      fs.writeFileSync(L, "");
      const rs = ["exited", "reused", "same-pid"].map((why) => MR.reclaimDeadDeployLock(L, { expectRaw: "", why, by: "installer" }));
      fs.writeFileSync(L, "{\"v\":1,\"pid\":999999999,");
      const r2 = MR.reclaimDeadDeployLock(L, { expectRaw: "{\"v\":1,\"pid\":999999999,", why: "exited", by: "installer" });
      ok(rs.every((r) => !r.ok && r.why === "formless") && !r2.ok && r2.why === "formless" && fs.existsSync(L) && moved(d).length === 0 && !names(d).some((n) => n.includes(".rc-")), "★빈 표 · 쓰다 만 조각은 어떤 까닭으로도 옮기지 않음(쓰는 도중 멈춘 살아 있는 프로그램일 수 있다)");
      rm(d);
    }
    { // ⑧ 옮긴 이름은 7일 청소의 꼴이 아님
      const { d, L } = lockIn("name"), raw = tokOf({});
      fs.writeFileSync(L, raw);
      const r = MR.reclaimDeadDeployLock(L, { expectRaw: raw, why: "exited", by: "installer" });
      ok(r.ok && /\.deploy\.lock\.quarantined\.[0-9a-f]{8}$/.test(r.to) && !/\.lock\.stale-\d+$/.test(r.to), "옮긴 이름 = .deploy.lock.quarantined.<무작위> — 7일 청소('.lock.stale-<숫자>')에 걸리지 않음(무엇이 남아 있었는지 돌아볼 재료)");
      rm(d);
    }
  }

  console.log("[4] 번호 재사용 판정(deployLockReused) · 설치기의 시작 시각 물음 글");
  {
    const ts = Date.parse("2026-12-19T01:00:00.000Z");
    ok(MR.deployLockReused(ts, ftOf(ts + 5001)) === true && MR.deployLockReused(ts, ftOf(ts + 3600000)) === true, "그 번호의 프로그램이 표를 만든 때 + 5초보다 늦게 시작했으면 번호 재사용(true)");
    ok(MR.deployLockReused(ts, ftOf(ts + 4000)) === false && MR.deployLockReused(ts, ftOf(ts - 3600000)) === false, "만든 때 + 5초 안이나 그 앞에 시작했으면 같은 프로그램(false)");
    ok(MR.deployLockReused(ts, "?") === null && MR.deployLockReused(ts, null) === null && MR.deployLockReused(NaN, ftOf(ts)) === null, "시작 시각을 못 읽었거나 만든 때를 모르면 모름(null)");
    ok(I.procStartQueryScript([4321]) === G.procQueryScript([4321]) && I.procStartQueryScript([1, 4321, 70000]) === G.procQueryScript([1, 4321, 70000]), "설치기가 PowerShell 에 묻는 글이 확장(Claude 기록 치우기)의 물음 글과 같음");
  }

  console.log("[5] 화면 글(deployLockTexts) · 치운 사실의 정보 기록 글");
  {
    const since = "2026-12-19T03:04:00.000Z", w = H.whenText(since);
    const ins = V.deployLockTexts({ case: "installer", pid: 4321, by: "installer", since });
    const ext = V.deployLockTexts({ case: "extension", pid: 4321, by: "extension", since });
    const unk = V.deployLockTexts({ case: "formless", pid: null, by: null, since });
    ok(ins.alertKo.includes("설치기(프로그램 번호 4321)가 아직 돌고 있어서") && ins.alertKo.includes(w.ko + "부터") && ins.alertEn.includes("The installer (process 4321) is still running") && ins.alertEn.includes("since " + w.en)
      && ext.alertKo.includes("VS Code 창의 브릿지 확장(프로그램 번호 4321)이 아직 돌고 있어서") && ext.alertEn.includes("A VS Code window's bridge extension (process 4321)")
      && unk.alertKo.includes("어느 프로그램이 남긴 것인지 확인하지 못해 하네스가 치우지 않았어요") && unk.alertEn.includes("because it could not tell which program left it"), "★설치기 · 확장 · 주인 모름 세 갈래 모두 한글 · 영문이 있고, 누가 · 번호 · 언제부터가 들어감");
    const all = ["installer", "extension", "other", "formless", "unreadable", "start-unknown", "unverified", "move-blocked", "claim-blocked"].map((c) => V.deployLockTexts({ case: c, pid: 4321, by: c === "other" ? "map-cutover" : null, since }));
    ok(all.every((t) => [t.alertKo, t.alertEn, t.pressKo, t.pressEn].every((s) => s && !/\.deploy\.lock|잠금|ESRCH|EPERM|\bpid\b|[A-Za-z]:\\|\/[A-Za-z]/.test(s))), "화면 글(경고 · 단추 실패 아홉 갈래 × 한글 · 영문)에 파일 경로나 안쪽 낱말(잠금 파일 · ESRCH · pid)이 없음");
    ok(ext.alertKo.includes("VS Code 를 완전히 닫았다가 다시 열어 주세요") && ext.pressKo.includes("VS Code 를 완전히 닫았다가 다시 열어 주세요") && unk.alertKo.includes(H.ASK_CLAUDE_KO) && unk.alertEn.includes("Type “Reinstall the harness” in the Claude chat") && ins.alertKo.includes(H.ASK_CLAUDE_KO) && !ins.pressKo.includes("닫았다가") && all.every((t) => !/잠시 뒤 다시/.test(t.pressKo)), "★갈래마다 할 일 — 확장은 'VS Code 를 완전히 닫았다가 다시 열기' · 주인 모름은 Claude 대화에 「하네스 설치를 다시 해 줘」 · 단추 실패 글에 까닭 없는 '잠시 뒤 다시'가 없음");
    const tk = { pid: 4321, by: "installer" };
    const re = MR.deployLockReclaimedText(tk, "reused", ".deploy.lock.quarantined.ab12cd34"), ex = MR.deployLockReclaimedText(tk, "exited", ".deploy.lock.quarantined.ab12cd34");
    ok(re.ko.includes("지우지 않고 옆에 보관했어요(.deploy.lock.quarantined.ab12cd34)") && re.ko.includes("그 번호는 지금 다른 프로그램이 쓰고 있어요") && !ex.ko.includes("다른 프로그램이 쓰고") && ex.en.includes("kept aside, not deleted (.deploy.lock.quarantined.ab12cd34)") && JSON.stringify(MR.DEPLOY_LOCK_WHO) === JSON.stringify(V.DEPLOY_LOCK_WHO), "치운 사실의 정보 기록 글에 '지우지 않고 옆에 보관'과 옮긴 이름(번호 재사용이면 그 사실도) · 누가의 이름 셋이 브릿지와 화면에서 같음");
  }

  console.log("[6] 확장 — 켜질 때 · 정기 처리 · 단추 앞에서 살피고 거두기(out/extension.js 의 실제 함수를 임시 폴더에서)");
  {
    const pick = (name) => { const b = outSrc.indexOf("function " + name + "("), e = outSrc.indexOf("\nfunction ", b + 10); if (b < 0 || e < 0) throw new Error("함수를 찾지 못함: " + name); return outSrc.slice(b, e); };
    const region = (from, to) => { const a = outSrc.indexOf(from), b = outSrc.indexOf(to, a); if (a < 0 || b < a) throw new Error("구간을 찾지 못함: " + from); return outSrc.slice(a, b); };
    const SCREEN = region("let screenCompleteOn = false;", "function ownCodeUpkeep(");
    const LOCKS = region("// ── 끊긴 설치가 남긴 '설치 작업 중' 표시 거두기", "function withDeployLockSync(");
    const tailLine = (outSrc.match(/const OWN_PLATFORM_TAIL = [^\n]+\n/) || [""])[0];
    const BODY = "const sha1Hex = (s) => crypto.createHash(\"sha1\").update(s).digest(\"hex\");\n" + tailLine + ["fileCacheKey", "extFileState", "installHalfNow", "maniTable", "unionNames", "withDeployLockSync", "ownVersionFolderPick"].map(pick).join("\n") + "\n" + SCREEN + "\n" + LOCKS
      + "\nreturn { check: deployLockCheck, press: deployLockPressText, note: noteDeployDeferred, run: maybeCompleteScreenSide, on: (v) => { screenCompleteOn = v; }, st: () => ({ tries: screenCompleteTries, retry: screenCompleteRetry, dirty: screenAlertDirty }) };";
    const ID = "kimbyungsu.codex-bridge", VER = "0.1.110", TS = "2026-12-17T07:00:00.000Z", SCRIPTS = ["codex-bridge.js", "contract-lib.js"];
    const put = (root, files) => { for (const rel of Object.keys(files)) { const p = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, files[rel]); } };
    const txt = (root, rel) => { try { return fs.readFileSync(path.join(root, ...rel.split("/")), "utf8"); } catch { return null; } };
    const pkg = (ver, extra) => JSON.stringify(Object.assign({ publisher: "kimbyungsu", name: "codex-bridge", version: ver }, extra || {}), null, "\t") + "\n";
    // 세계 하나 = 하네스 폴더 · VS Code 확장 폴더 · 설치기를 돌린 폴더(tests/ext-complete.test.js 의 틀과 같은 꼴 — 덜 된 설치 마저 넣기가 실제로 돈다)
    const world = (tag) => {
      const d = dirOf("w_" + tag);
      const w = { d, home: path.join(d, "home"), exts: path.join(d, "exts"), S: path.join(d, "src"), tmp: path.join(d, "tmp"), ws: path.join(d, "projA"), events: [], deploys: [], logs: [], starts: null, stats: 0, reads: 0, strictReads: 0, requires: 0 };
      w.ext = path.join(w.exts, ID + "-" + VER);
      w.lock = path.join(w.home, ".deploy.lock");
      for (const p of [w.home, w.tmp]) fs.mkdirSync(p, { recursive: true });
      put(w.S, { "package.json": pkg(VER, { displayName: "새" }), "out/extension.js": "새 진입", "out/a.js": "새 모듈", "bridge/codex-bridge.js": "새 실행", "bridge/contract-lib.js": "새 라이브러리" });
      put(w.ext, { "package.json": pkg(VER, { displayName: "옛", __metadata: { id: "vsc-id" } }), "out/extension.js": "옛 진입", "out/a.js": "옛 모듈", "bridge/codex-bridge.js": "옛 실행", "bridge/contract-lib.js": "옛 라이브러리" });
      const files = {}; for (const f of SCRIPTS) files[f] = sha1(fs.readFileSync(path.join(w.S, "bridge", f)));
      fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: VER, ts: TS, files }));
      w.install = () => { // 설치기가 화면 쪽을 못 바꾸고 꾸러미를 맡긴 설치(같은 판) — 그 설치의 '설치가 한쪽만 됐어요' 경보도 함께
        const extRes = { state: "not-updated", why: "overlay-failed", extensionId: ID, version: VER, vsixPath: null, staleBuild: false }, v = { state: "unchecked", checked: 0, differ: [], target: null };
        const stage = I.stageForRecord(extRes, v, TS, w.S, w.home);
        fs.writeFileSync(path.join(w.home, "install-result.json"), JSON.stringify(I.buildInstallResult(extRes, v, VER, w.S, SCRIPTS, TS, stage), null, 1) + "\n");
        w.events.push({ id: "half", kind: "bridge-drift", sig: "install-half:" + TS + ":k:s:3:n:abcd1234", workspace: w.ws });
      };
      const wfs = Object.create(fs);
      wfs.statSync = (p, ...a) => { if (path.resolve(String(p)) === path.resolve(w.lock)) w.stats++; return fs.statSync(p, ...a); };
      wfs.readFileSync = (p, ...a) => { w.reads++; return fs.readFileSync(p, ...a); };
      const vscode = { workspace: { get workspaceFolders() { return [{ uri: { fsPath: w.ws } }]; } }, Uri: { file: (p) => ({ fsPath: p }) }, commands: { executeCommand: () => Promise.resolve() } };
      const hookSetup = { BRIDGE_SCRIPTS: SCRIPTS, atomicWriteFile: (p, body) => { fs.writeFileSync(p, body); return true; } };
      const quiet = { log: (...a) => w.logs.push(a.join(" ")), warn: (...a) => w.logs.push(a.join(" ")) };
      const proc = { platform: "win32", pid: process.pid, env: process.env, kill: (a, b) => process.kill(a, b) }; // Windows 의 길(시작 시각 묻기)을 어느 PC 에서나 본다
      const req = (p) => { w.requires++; if (/[\\/]bridge[\\/]map-runtime\.js$/.test(String(p))) return MR; throw new Error("뜻밖의 불러오기: " + p); };
      const starts = (pids) => Promise.resolve(w.starts ? new Map(pids.map((p) => [p, w.starts(p)])) : null);
      w.fns = new Function("fs", "path", "os", "crypto", "console", "vscode", "hookSetup", "install_half_1", "ext_complete_1", "own_code_stale_1", "BRIDGE_DIR", "OWN_INSTALL_RESULT", "INTEGRITY_FILE", "withIntegrityLockExt", "readIntegrity", "atomicWrite", "normWs", "ownSnap", "ownId", "ownVersion", "__dirname", "tE", "readIntegrityStrict", "process", "require", "queryProcStarts", "deployBridgeRuntime", "deploy_lock_view_1", BODY)(
        wfs, path, { tmpdir: () => w.tmp }, crypto, quiet, vscode, hookSetup, H, C, { OWN_CODE_ENTRY_REL: "out/extension.js" }, w.home, path.join(w.home, "install-result.json"), "INTEGRITY",
        (f) => f(), () => w.events, (_f, json) => { w.events = JSON.parse(json).events; return true; }, (s) => path.normalize(String(s || "")).replace(/[\\/]+$/, "").toLowerCase(), {}, ID, VER, path.join(w.ext, "out"), (ko) => ko,
        () => { w.strictReads++; return w.events; }, proc, req, starts, (ctx) => { w.deploys.push(ctx); return true; }, V);
      w.fns.on(true);
      w.held = () => w.events.filter((e) => e.kind === "deploy-lock-held");
      return w;
    };
    const prevT = process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = "200";
    try {
      { // ① 표시가 없으면 파일 정보 하나만 — 아무것도 읽지 않음(켜진 뒤 첫 확인만 앞서 남은 경고를 거두려고 장부를 한 번 읽음)
        off = 0; const w = world("none");
        const a = w.fns.check("activate");
        const s0 = { stats: w.stats, reads: w.reads, strict: w.strictReads };
        const r1 = w.fns.check("upkeep"), r2 = w.fns.check("upkeep");
        ok(a === false && r1 === false && r2 === false && s0.strict === 1 && w.stats - s0.stats === 2 && w.reads === s0.reads && w.strictReads === 1 && w.requires === 0, "★표시가 없으면 정기 처리마다 파일 정보 하나만(읽기 · 판정 도구 불러오기 · 경보 장부 읽기 없음) — 켜질 때 첫 확인만 장부를 한 번 읽음");
        rm(w.d);
      }
      { // ② 켜질 때 끝난 주인의 표시 → 마저 넣기 전에 옮기고, 그 켜짐에서 같은 판 넣기가 끝남
        off = 0; const w = world("activate");
        w.install();
        const dead = tokOf({ by: "installer" });
        fs.writeFileSync(w.lock, dead);
        const left = w.fns.check("activate");
        w.fns.run("activate");
        const q = moved(w.home);
        const act = src.slice(src.indexOf("export function activate("), src.indexOf("export function activate(") + 4000), up = src.slice(src.indexOf("function runStateUpkeep("), src.indexOf("function computeState("));
        const wired = act.indexOf("captureOwnCodeAtLoad(context)") < act.indexOf('deployLockCheck("activate")') && act.indexOf('deployLockCheck("activate")') < act.indexOf('maybeCompleteScreenSide("activate")') && up.indexOf('deployLockCheck("upkeep")') > 0 && up.indexOf('deployLockCheck("upkeep")') < up.indexOf('maybeCompleteScreenSide("upkeep")');
        ok(left === false && q.length === 1 && fs.readFileSync(path.join(w.home, q[0]), "utf8") === dead && !fs.existsSync(w.lock) && txt(w.ext, "out/extension.js") === "새 진입" && !w.events.some((e) => e.id === "half") && wired, "★★켜질 때 끝난 주인(설치기)의 표시를 마저 넣기 전에 옆으로 옮기고, 그 켜짐에서 같은 판 넣기가 끝나 그 설치의 경보가 거둬짐(켜질 때 · 정기 처리 모두 마저 넣기 앞에서 살핌)");
        rm(w.d);
      }
      { // ③ 표시 때문에 세 번을 다 쓴 뒤 주인이 끝남 → 다음 정기 처리가 거두고, 한 번 더 기회를 주어 바로 넣고, 경고를 거둠
        off = 0; const w = world("tries");
        w.install();
        const child = cp.spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], { stdio: "ignore" });
        await new Promise((r) => setTimeout(r, 300));
        fs.writeFileSync(w.lock, tokOf({ pid: child.pid, by: "installer" }));
        w.starts = () => ({ running: true, startFt: ftOf(realNow() - 60000) }); // 그 번호의 프로그램은 표보다 먼저 시작했다 — 같은 프로그램
        w.fns.check("activate"); w.fns.run("activate");
        for (let i = 0; i < 2; i++) { off += 11 * 60 * 1000; w.fns.check("upkeep"); await tick(); w.fns.run("upkeep"); }
        const before = w.fns.st(), heldBefore = w.held().length, oldStill = txt(w.ext, "out/extension.js") === "옛 진입";
        child.kill();
        await new Promise((r) => (child.exitCode !== null || child.signalCode !== null ? r() : child.once("exit", r)));
        for (let i = 0; i < 100; i++) { try { process.kill(child.pid, 0); await tick(); } catch { break; } }
        off += 60 * 1000; // 1분 뒤 — 10분을 기다리지 않는다
        const left = w.fns.check("upkeep");
        w.fns.run("upkeep");
        ok(before.tries === 3 && before.retry === true && oldStill && heldBefore === 1 && left === false && !fs.existsSync(w.lock) && moved(w.home).length === 1 && txt(w.ext, "out/extension.js") === "새 진입" && w.held().length === 0 && !w.events.some((e) => e.id === "half") && w.fns.st().dirty === true, "★★표시 때문에 마저 넣기를 세 번 다 쓴 뒤 주인이 끝나면, 다음 정기 처리가 거두고 · 한 번 더 기회를 주어 10분을 기다리지 않고 넣고 · '설치 작업 중 표시 남음' 경고와 그 설치의 경보를 거둠");
        rm(w.d);
      }
      { // ④ 살아 있는 번호 + 2분 넘음 + 시작 시각이 표보다 늦음 → 다음 차례에 번호 재사용으로 거둠 · 같은 시작이면 그대로
        off = 0; const w = world("reuse"), w2 = world("same");
        fs.writeFileSync(w.lock, tokOf({ pid: process.ppid, by: "extension" }));
        fs.writeFileSync(w2.lock, tokOf({ pid: process.ppid, by: "extension" }));
        w.starts = () => ({ running: true, startFt: ftOf(realNow() + 60000) });
        w2.starts = () => ({ running: true, startFt: ftOf(realNow() - 10000) });
        off += 3 * 60 * 1000;
        const a1 = w.fns.check("upkeep"), b1 = w2.fns.check("upkeep"); await tick();
        const a2 = w.fns.check("upkeep"), b2 = w2.fns.check("upkeep");
        const rec = (() => { try { return JSON.parse(fs.readFileSync(path.join(HOME, "integrity.json"), "utf8")).events.filter((e) => e.kind === "deploy-lock-reclaimed").pop(); } catch { return null; } })();
        ok(a1 === true && a2 === false && moved(w.home).length === 1 && !fs.existsSync(w.lock) && !!rec && rec.why === "reused" && rec.clearedBy === "extension" && b1 === true && b2 === true && fs.existsSync(w2.lock) && moved(w2.home).length === 0, "★살아 있어 보이는 번호가 2분 넘게 잡고 있으면 시작 시각을 뒤에서 묻고, 표를 만든 뒤에 시작한 프로그램이면 다음 차례에 거둠 · 표보다 먼저 시작한 같은 프로그램이면 그대로 둠");
        rm(w.d); rm(w2.d);
      }
      { // ⑤ 살아 있는 같은 프로그램이 10분 넘게 잡고 있음 → 모든 창에 보이는 경고 정확히 하나(확인함 대상 아님) · 차례가 거듭돼도 하나
        // ⑥ 그 표시가 사라지면 경고를 거두고, 켜질 때 미룬 배치를 한 번 다시 돎
        off = 0; const w = world("held");
        const live = tokOf({ pid: process.ppid, by: "extension" });
        fs.writeFileSync(w.lock, live);
        w.starts = () => ({ running: true, startFt: ftOf(realNow() - 60000) });
        w.fns.check("activate");
        w.fns.note({ extensionPath: w.ext, extension: { packageJSON: { version: VER } } }); // 켜질 때 배치가 이 표시에 막힘
        off += 11 * 60 * 1000;
        for (let i = 0; i < 3; i++) { w.fns.check("upkeep"); await tick(); }
        // [구현 검증 1회차] 경고 장부는 최근 50건만 둔다 — 다른 기록 50건이 쌓여 경고가 밀려나도(갈래는 그대로) 다음 정기 처리가 다시 씀
        const before50 = w.held().length;
        w.events = Array.from({ length: 50 }, (_, i) => ({ id: "o" + i, kind: "verify-info", severity: "info", sig: "other:" + i }));
        const pushedOut = w.held().length === 0;
        w.fns.check("upkeep"); w.fns.check("upkeep");
        const h = w.held(), rnd = JSON.parse(live).rnd;
        ok(before50 === 1 && pushedOut && h.length === 1 && !h[0].workspace && h[0].severity === "warning" && h[0].ack === false && h[0].sig === "deploy-lock-held:" + rnd + ":extension" && h[0].detailKo.includes("VS Code 를 완전히 닫았다가 다시 열어 주세요") && h[0].detailEn.includes("fully close and reopen VS Code") && fs.readFileSync(w.lock, "utf8") === live && w.deploys.length === 0, "★살아 있는 확장이 10분 넘게 잡고 있으면 모든 창에 보이는 경고 하나(작업 폴더 없음 · 확장 갈래의 할 일) — 차례가 거듭돼도, 다른 기록에 밀려나도 다음 차례에 다시 하나 · 표시는 그대로");
        fs.unlinkSync(w.lock); // 주인이 일을 마치고 풀었다
        const g1 = w.fns.check("upkeep"), g2 = w.fns.check("upkeep");
        ok(g1 === false && g2 === false && w.held().length === 0 && w.deploys.length === 1 && w.deploys[0].extensionPath === w.ext && w.deploys[0].extension.packageJSON.version === VER, "★표시가 사라지면 그 경고를 거두고, 켜질 때 그 표시 때문에 못 한 배치를 한 번(두 번째 차례에는 다시 하지 않음) 다시 돎");
        rm(w.d);
      }
      { // ⑦ 꼴을 모르는 표시 · 읽지 못하는 표시가 10분 넘음 → '주인을 확인하지 못함' 경고 · 옮기지 않음
        off = 0; const w = world("formless"), w2 = world("unreadable");
        fs.writeFileSync(w.lock, ""); fs.writeFileSync(w2.lock, tokOf({}));
        off += 11 * 60 * 1000;
        w.fns.check("upkeep");
        const realRead = fs.readFileSync;
        fs.readFileSync = function (p, ...a) { if (path.resolve(String(p)) === path.resolve(w2.lock)) throw busy(); return realRead.call(fs, p, ...a); };
        try { w2.fns.check("upkeep"); } finally { fs.readFileSync = realRead; }
        const h1 = w.held(), h2 = w2.held();
        ok(h1.length === 1 && /:formless$/.test(h1[0].sig) && h1[0].detailKo.includes("어느 프로그램이 남긴 것인지 확인하지 못해") && h1[0].detailKo.includes(H.ASK_CLAUDE_KO) && fs.readFileSync(w.lock, "utf8") === "" && moved(w.home).length === 0
          && h2.length === 1 && /:unreadable$/.test(h2[0].sig) && h2[0].detailKo.includes("표시를 읽지 못해") && fs.existsSync(w2.lock) && moved(w2.home).length === 0, "★꼴을 모르는 표시 · 읽지 못하는 표시가 10분 넘게 남으면 '주인을 확인하지 못함' 경고(Claude 에게 맡기는 말) — 표시는 옮기지 않음");
        rm(w.d); rm(w2.d);
      }
      { // ⑧ 맞추기 단추를 누를 때 표시가 잡혀 있음 → 누가 잡고 있는지 · 까닭 없는 '잠시 뒤 다시'가 아님
        off = 0; const w = world("press");
        fs.writeFileSync(w.lock, tokOf({ pid: process.ppid, by: "installer" }));
        w.fns.check("press");
        const t = w.fns.press();
        const hb = src.indexOf('m?.type === "syncBridge"'), hd = src.slice(hb, src.indexOf('m?.type === "ackIntegrity"', hb));
        ok(!!t && t.ko.includes("설치기(프로그램 번호 " + process.ppid + ")가 아직 잡고 있어요") && t.en.includes("the installer (process " + process.ppid + ") still holds") && !t.ko.includes("잠시 뒤 다시") && fs.existsSync(w.lock)
          && hd.indexOf('deployLockCheck("press")') > 0 && hd.indexOf('deployLockCheck("press")') < hd.indexOf("pressSyncBridge(this.uri.fsPath)") && /held9 = deployLockPressText\(\);[^\n]*\n\s*vscode\.window\.showErrorMessage\(held9 \? tE\(held9\.ko, held9\.en\) : tE\("맞추지 못했어요 — 파일이 잠겨 있을 수 있어요/.test(hd), "★맞추기 단추가 실패했는데 표시가 잡혀 있으면 누가(설치기 · 번호) 잡고 있는지 알림(까닭 없는 '잠시 뒤 다시' 대신) — 단추 앞에서 먼저 살피고, 표시가 없을 때만 종전 글");
        rm(w.d);
      }
      { // ⑨ [묶음 검토 막음] 켜질 때 첫 확인은 경고를 쓰지 않음 · Windows 에서 '아직 돌고 있다'는 시작 시각 답 뒤에만(그 전에는 번호를 다른 프로그램이 받은 것일 수 있다)
        //   — 답이 '알 수 없음'이면 주인 모름 경고 · 뒤에 같은 프로그램임이 확인되면 같은 표의 경고를 그 갈래로 바꿔 씀(종전: 켜질 때 '확장이 아직 돈다'가 그대로 굳었다)
        off = 0; const w = world("firstlook");
        const live = tokOf({ pid: process.ppid, by: "extension" });
        fs.writeFileSync(w.lock, live);
        off += 11 * 60 * 1000; // 표를 만든 지 11분 — 켜질 때 이미 10분을 넘었다
        w.starts = () => ({ running: "unknown" });
        w.fns.check("activate");
        const atActivate = w.held().length;
        w.fns.check("upkeep"); // 시작 시각 묻기가 뒤에서 시작 — 답 전이라 갈래를 아직 모른다
        const beforeAnswer = w.held().length;
        await tick();
        w.fns.check("upkeep");
        const h1 = w.held().map((e) => e.sig);
        w.starts = () => ({ running: true, startFt: ftOf(realNow() - 60000) }); // 10분 뒤 다시 물으니 표보다 먼저 시작한 같은 프로그램
        off += 10 * 60 * 1000; w.fns.check("upkeep"); await tick(); w.fns.check("upkeep");
        const h2 = w.held(), rnd = JSON.parse(live).rnd;
        ok(atActivate === 0 && beforeAnswer === 0 && h1.length === 1 && h1[0] === "deploy-lock-held:" + rnd + ":start-unknown" && h2.length === 1 && h2[0].sig === "deploy-lock-held:" + rnd + ":extension" && h2[0].detailKo.includes("VS Code 를 완전히 닫았다가 다시 열어 주세요") && fs.readFileSync(w.lock, "utf8") === live,
          "★켜질 때 첫 확인은 경고를 쓰지 않고, 시작 시각 답 전에는 '아직 돌고 있다'를 쓰지 않음 — 답이 '알 수 없음'이면 주인 모름 경고, 뒤에 같은 프로그램으로 확인되면 같은 표의 경고를 그 갈래로 바꿔 씀(늘 하나 · 표시는 그대로)");
        rm(w.d);
      }
    } finally { if (prevT === undefined) delete process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; else process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = prevT; off = 0; }
  }

  Date.now = realNow;
  rm(HOME);
  console.log(`결과: ${pass} 통과 / ${fail} 실패`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { Date.now = realNow; console.log("  ❌ 시험이 예외로 멈춤: " + ((e && e.stack) || e)); process.exit(1); });
