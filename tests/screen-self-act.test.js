// [D-2026-12-19-screens-self-act] 터미널 명령을 시키던 두 화면 — 정찰 탭 빈 게시판 · 세션·연결 탭 'Codex 대화 기록을 찾지 못했어요' 상자
// 하네스가 스스로 하는 일 · 누르면 하네스가 하는 단추 · Claude 에게 맡기는 말로 바꾼 것을, 빌드 산출물(out/extension.js)에서 실제 함수를 꺼내 가짜 의존으로 실행해 본다.
// (보관함 2ea91ba9ea6ea286 · 같은 내용 825178d00d2f93c7)
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const EventEmitter = require("events");
const ROOT = path.join(__dirname, "..");
const norm = (s) => s.replace(/\r\n?/g, "\n");
const out = norm(fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8"));
const src = norm(fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };

// head 가 시작하는 자리부터 첫 '{' 의 짝 '}' 까지(글자 · 주석 안의 괄호는 세지 않음)
function pick(text, head, from) {
  const s0 = text.indexOf(head, from || 0);
  if (s0 < 0) return "";
  let i = text.indexOf("{", s0 + head.length - 1), d = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < text.length && text[i] !== q) { if (text[i] === "\\") i++; i++; } continue; }
    if (c === "/" && text[i + 1] === "/") { i = text.indexOf("\n", i); if (i < 0) return ""; continue; }
    if (c === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i + 2) + 1; continue; }
    if (c === "{") d++;
    else if (c === "}") { d--; if (d === 0) return text.slice(s0, i + 1); }
  }
  return "";
}
// 가짜 문서 — 요소의 글 · 자식 · 속성 · 누르기 처리만
function mkEl(tag) {
  return { tag, children: [], style: {}, attrs: {}, listeners: {}, className: "", textContent: "", title: "", type: "", disabled: false,
    appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    addEventListener(ev, fn) { this.listeners[ev] = fn; }, click() { if (this.listeners.click) this.listeners.click(); } };
}
const walk = (root) => { const o = []; const w = (x) => { if (x.textContent) o.push(x.textContent); (x.children || []).forEach(w); }; w(root); return o.join(" | "); };
const noComments = (s) => s.replace(/(^|\s)\/\/[^\n]*/g, "$1"); // 줄 주석 빼기(이 함수들의 글자 안에는 // 가 없다)
const all = (root, f) => { const o = []; const w = (x) => { if (f(x)) o.push(x); (x.children || []).forEach(w); }; w(root); return o; };
const T9 = (en) => (ko, e) => (en ? e : ko);

// ── 웹뷰 순수 함수 · 그리기 함수 ──
const kindSrc = pick(out, "function scoutEmptyKind(d){"), mdhmSrc = pick(out, "function mdhm9(iso){"), boardSrc = pick(out, "function scoutEmptyBoard9(d, sec){");
const stopSrc = ["function scoutStop9(d){", "function when9(iso){", "function scoutWhyNr9(arm, reason){"].map((h) => pick(out, h)).join("\n"), stopBoxSrc = pick(out, "function scoutStopBox9(d, s, kindTxt, lastAt){");
const whySrc = pick(out, "function codexWhy9(g){"), boxSrc = pick(out, "function sessionDiagBox9(g){");
const scoutEmptyKind = new Function(kindSrc + "\n" + stopSrc + "\nreturn scoutEmptyKind;")();
const NAMES = { self: ["기본 정찰(Claude)", "default scout (Claude)"], codex: ["Codex 정찰", "Codex scout"], deepseek: ["DeepSeek 정찰", "DeepSeek scout"] };
function board(d, en) {
  const posted = [], went = [];
  const doc = { createElement: (t) => mkEl(t) };
  const rows = { scoutArmRow: mkEl("div") };
  const fn = new Function("T", "armName", "armText", "document", "$", "gotoEl", "flashNode", "vscode", "UI_EN", kindSrc + "\n" + stopSrc + "\n" + mdhmSrc + "\n" + boardSrc + "\nreturn scoutEmptyBoard9;")(
    T9(en), (a) => NAMES[a][en ? 1 : 0], (a) => NAMES[a][en ? 1 : 0] + (en ? " (cost)" : "(비용)"), doc, (id) => rows[id] || null, (t) => went.push(["goto", t]), (t) => went.push(["flash", t]), { postMessage: (m) => posted.push(m) }, !!en);
  const sec = mkEl("div");
  const k = fn(d, sec);
  return { k, sec, text: walk(sec), buttons: all(sec, (x) => x.tag === "button"), posted, went, rows };
}
const ARM = (ready, reason) => ({ eff: "self", raw: null, ready, reason: reason || null });
const NOW = Date.parse("2026-12-19T03:10:00Z");
const iso = (m) => new Date(NOW + m * 60000).toISOString();

console.log("[1] 빈 정찰 게시판의 갈래(scoutEmptyKind — 산출물의 순수 함수)");
{
  const k1 = scoutEmptyKind({ scoutLive: { arm: "codex", startedAt: iso(-2) }, scoutArm: ARM(false, "cli-not-found"), scope: { note: "no-git" } });
  ok(k1.kind === "running" && k1.arm === "codex" && k1.at === iso(-2), "정찰이 도는 중(scout-live)이면 담당 준비 · 변경 기록과 상관없이 '돌리는 중'");
  const k2 = scoutEmptyKind({ scoutRunNow: { busy: true, at: iso(-1), code: null, arm: "self" }, scoutArm: ARM(true), scope: { note: "no-git" } });
  ok(k2.kind === "running" && k2.at === iso(-1), "'지금 정찰 돌리기'로 띄운 정찰이 도는 중이면 '돌리는 중'(그 시작 시각)");
  const k3 = scoutEmptyKind({ scoutArm: ARM(false, "cli-not-found"), scope: { note: "no-git" } });
  ok(k3.kind === "not-ready" && k3.reason === "cli-not-found" && k3.nonGit === true, "담당 준비 안 됨이 비-git 보다 먼저(까닭과 비-git 표시를 함께)");
  // 입력 꼴 바뀜(구현 검증 1회차): '결과 없이 끝남'은 종료 코드가 아니라 확장이 남기는 fails · failAt(새 결과를 받을 때까지 남음)로 판정한다 — 단언은 그대로
  const k4 = scoutEmptyKind({ scoutArm: ARM(true), scope: { note: "no-git" }, scoutRunNow: { busy: false, at: iso(-3), code: 1, arm: "self", fails: 1, failAt: iso(-3) } });
  const k4b = scoutEmptyKind({ scoutArm: ARM(true), scope: { note: "no-git" }, scoutRunNow: { busy: false, at: iso(-3), code: 0, arm: "self", fails: 0, failAt: "" } });
  ok(k4.kind === "no-git" && k4.lastFail === iso(-3) && k4b.kind === "no-git" && k4b.lastFail === "", "비-git: 방금 띄운 정찰이 실패로 끝났을 때만 그 시각(성공이면 없음)");
  const k5 = scoutEmptyKind({ scoutArm: ARM(true), scope: { note: "no-changes" }, scoutWait: { waiting: true, nextTryAt: iso(20) } });
  ok(k5.kind === "waiting" && k5.nextTryAt === iso(20), "담당이 잠시 거절 중이면 다음 시도 시각");
  const k6 = scoutEmptyKind({ scoutArm: null, scope: { note: "" }, scoutAuto: { consecutiveMiss: 1 } });
  ok(k6.kind === "auto" && k6.arm === "self", "그 밖=다음 코드 변경 턴에 하네스가 스스로(담당 정보가 없으면 self)");
  // [D-2026-12-21-scout-last-stage] 결과 없음이 2번 연달아면 하네스가 스스로 띄우지 않는다 — '다음 턴에 돌려요'(auto)도 '그 뒤 스스로 다시 돌려요'(waiting)도 아니다
  const k7 = scoutEmptyKind({ scoutArm: ARM(true), scope: { note: "" }, scoutAuto: { consecutiveMiss: 2 }, scoutWait: { waiting: true, nextTryAt: iso(20) } });
  ok(k7.kind === "stopped", "결과 없음이 2번 연달아면 '멈춤'(담당의 대기 시각보다 먼저)");
}

console.log("[2] 빈 정찰 게시판 그리기(scoutEmptyBoard9 — 가짜 문서로 실행)");
{
  const seg = src.slice(src.indexOf("if(!sm || !sm.count){"), src.indexOf("\n", src.indexOf("if(!sm || !sm.count){")));
  const code = noComments(boardSrc + "\n" + kindSrc + "\n" + seg);
  ok(seg.includes("scoutEmptyBoard9(d, sec); return;") && !/터미널|terminal|BC9\(|scope-scout-/.test(code), "빈 게시판 코드에 터미널 명령 · 실행 파일 이름이 없음(갈래 함수로 그림)");
  const cases = [
    { scoutLive: { arm: "self", startedAt: iso(-2) }, scoutArm: ARM(true), scope: { note: "" } },
    { scoutArm: ARM(false, "cli-not-found"), scope: { note: "" } },
    { scoutArm: ARM(true), scope: { note: "no-git" } },
    { scoutArm: ARM(true), scope: { note: "" }, scoutWait: { waiting: true, nextTryAt: iso(20) } },
    { scoutArm: ARM(true), scope: { note: "" }, scoutAuto: { consecutiveMiss: 0 } },
  ];
  const ko = cases.map((d) => board(d, false)), en = cases.map((d) => board(d, true));
  ok(ko.map((b) => b.k.kind).join() === "running,not-ready,no-git,waiting,auto" && ko.every((b) => b.text.startsWith("AI 정찰 결과가 아직 없어요 — ")) && en.every((b) => b.text.startsWith("No AI scout result yet — ") && !/[가-힣]/.test(b.text)),
    "다섯 갈래 모두 'AI 정찰 결과가 아직 없어요 — ' / 'No AI scout result yet — '로 시작(영문 화면에 한글 없음)");
  const runBtn = ko.map((b) => b.buttons.filter((x) => x.textContent === "지금 정찰 돌리기").length);
  const g = board({ workspace: "D:/w", scoutTarget: { repo: "D:/w/repo" }, scoutArm: ARM(true), scope: { note: "no-git" } }, false);
  const rb = g.buttons.find((x) => x.textContent === "지금 정찰 돌리기"); rb.click();
  ok(runBtn.join() === "0,0,1,0,0" && rb.disabled === true && rb.textContent === "정찰 시작 중…" && JSON.stringify(g.posted) === JSON.stringify([{ type: "runScoutNow", ws: "D:/w", lang: "ko", repo: "D:/w/repo" }])
    && g.text.includes("변경 기록이 없는 폴더는 '최근 수정 파일 기준'(전후 비교 없음)으로 정찰해요") && g.text.includes("기본 정찰(Claude)(비용)로 지금 돌려요"),
    "'지금 정찰 돌리기'는 변경 기록이 없는 폴더에만 · 누르면 그 자리에서 꺼지고 {runScoutNow · 보이던 폴더 · 언어 칸 · 대상 저장소}를 보냄 · 담당 이름과 비용 구절");
  const nr = ko[1], sb = nr.buttons.find((x) => x.textContent === "정찰 담당 설정 열기"); sb.click();
  const nr2 = board({ scoutArm: ARM(false, "cli-not-found"), scope: { note: "" }, scoutAuto: { consecutiveMiss: 2 } }, false);
  ok(!!sb && nr.went.length === 2 && nr.went[0][1] === nr.rows.scoutArmRow && nr.went[1][0] === "flash" && nr2.buttons.length === 0 && nr.text.includes("이 PC 에서 Claude 프로그램을 찾지 못했어요"),
    "담당 준비 안 됨: '정찰 담당 설정 열기'가 검증 설정의 담당 줄로 가서 반짝임 · 위 경고 상자(2번 연속)가 같은 단추를 보이면 생략 · 까닭을 말함");
  const m2 = board({ scoutArm: ARM(true), scope: { note: "" }, scoutAuto: { consecutiveMiss: 2 } }, false);
  ok(!m2.text.includes("하실 일은 없어요") && m2.text === "AI 정찰 결과가 아직 없어요 — 하네스가 스스로 다시 띄우는 것을 멈췄어요. 까닭과 다시 시도는 위 경고에 있어요." && ko[4].text.includes("하실 일은 없어요"), "결과 없음이 2번 이어지면 '하실 일은 없어요 · 다음 턴에 돌려요'라고 하지 않음(위 경고 상자와 어긋나지 않게)");
  // [구현 검증 1회차] 결과 없이 끝난 뒤 다시 누르면 '도는 중'이 되지만, 앞선 '결과 없음'과 할 일은 새 결과를 받을 때까지 남는다
  const rr = board({ scoutRunNow: { busy: true, at: iso(-1), code: null, arm: "self", fails: 2, failAt: iso(-5) }, scoutArm: ARM(true), scope: { note: "no-git" } }, false);
  ok(rr.k.kind === "running" && rr.k.lastFail === iso(-5) && rr.text.includes("지금 하네스가 정찰을 돌리는 중이에요") && rr.text.includes("앞서 돌린 정찰은 결과 없이 끝났어요") && rr.text.includes("「정찰이 왜 안 도는지 봐 줘」") && rr.buttons.length === 0,
    "다시 돌리는 동안에도 앞선 '결과 없음'과 할 일(Claude 대화에 맡길 말)을 남김 — 새 결과를 받을 때까지");
}

console.log("[3] '지금 정찰 돌리기' 실행(runScoutNowFromUi — 가짜 spawn · 의존 주입)");
{
  const fnSrc = pick(out, "function runScoutNowFromUi(ws, slotLang, shownRepo, retry = false) {");
  const BRIDGE = fs.mkdtempSync(path.join(os.tmpdir(), "screen-self-act-"));
  for (const a of ["scope-scout-self", "scope-scout-codex", "scout-auto"]) fs.writeFileSync(path.join(BRIDGE, a + ".js"), "// runner");
  function host(o) {
    const log = { spawned: [], info: [], warn: [], refresh: 0, child: null };
    const vs = { window: { showInformationMessage: (x) => log.info.push(x), showWarningMessage: (x) => log.warn.push(x) }, commands: { executeCommand: (c) => { if (c === "codexBridge.refresh") log.refresh++; } } };
    const cp = { spawn: (file, args, opts) => { const ch = new EventEmitter(); ch.unref = () => { ch.unrefd = true; }; log.spawned.push({ file, args, opts }); log.child = ch; return ch; } };
    const H = new Function("vscode", "tE", "loadContract", "scoutTargetFor", "normWs", "readScoutLive", "scoutArmViewExt", "path", "fs", "BRIDGE_DIR", "runtimeRepairHint", "child_process_1", "crypto",
      "let scoutRunNow = null, scoutMapsCache = { stale: true };\n" + fnSrc + "\nreturn { run: runScoutNowFromUi, st: () => ({ scoutRunNow, scoutMapsCache }) };")(
      vs, (ko) => ko, () => ({ scoutMode: o.mode || "on" }), () => ({ repo: o.repo || "D:/repo" }), (p) => String(p).toLowerCase(), () => o.live || null,
      () => ({ eff: o.eff || "self", ready: o.ready !== false }), path, fs, o.bridge || BRIDGE, () => "다시 설치 안내", cp, require("crypto"));
    return { H, log };
  }
  // 실행기가 게시판 서랍(readScoutMaps 와 같은 곳 — 대상 저장소 열쇠의 sha1 앞 16자)에 새 결과를 보관한 것처럼(구현 검증 1회차: 끝나면 새 결과가 실제로 생겼는지 본다)
  const saveMap = (name) => { const dir = path.join(BRIDGE, "scouts", require("crypto").createHash("sha1").update("d:/repo").digest("hex").slice(0, 16)); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name + ".md"), "# 정찰"); };
  const a = host({});
  a.H.run("D:/ws", "ko", "D:/repo");
  const sp = a.log.spawned[0];
  ok(a.log.spawned.length === 1 && sp.file === process.execPath && sp.args[0] === path.join(BRIDGE, "scope-scout-self.js") && sp.args[1] === "D:/repo" && sp.opts.detached === true && sp.opts.stdio === "ignore" && sp.opts.windowsHide === true && sp.opts.env.ELECTRON_RUN_AS_NODE === "1"
    && a.log.child.unrefd === true && a.H.st().scoutRunNow.busy === true && a.H.st().scoutRunNow.arm === "self",
    "실행기를 직접 실행과 같은 꼴로 띄움(확장 실행기를 node 로 · 따로 · 창 없이 · [scope-scout-<담당>.js, 대상 저장소]) · '도는 중' 기록");
  const b = host({}); b.H.run("D:/ws", "ko", "D:/other");
  ok(b.log.spawned.length === 0 && /정찰 대상 저장소가 화면을 그린 뒤 바뀌어/.test(b.log.warn[0] || ""), "화면이 보이던 대상 저장소와 지금 대상이 다르면 띄우지 않음(다른 저장소에 쓰지 않게)");
  const c = host({ ready: false }); c.H.run("D:/ws", "ko", "");
  ok(c.log.spawned.length === 0 && /정찰 담당이 준비되지 않아/.test(c.log.warn[0] || ""), "정찰 담당 준비 안 됨이면 띄우지 않고 까닭을 알림");
  const d = host({ live: { arm: "self", startedAt: iso(0) } }); d.H.run("D:/ws", "ko", "");
  a.H.run("D:/ws", "ko", "D:/repo"); // 앞 실행이 아직 도는 중
  ok(d.log.spawned.length === 0 && a.log.spawned.length === 1 && /이미 돌고 있어요/.test(d.log.info[0] || "") && /이미 돌고 있어요/.test(a.log.info[0] || ""), "정찰이 이미 도는 중(하네스의 자동 정찰 · 앞서 누른 것)이면 하나 더 띄우지 않음");
  const e = host({ mode: "off" }); e.H.run("D:/ws", "ko", "");
  const f = host({ eff: "deepseek" }); f.H.run("D:/ws", "ko", "");
  ok(e.log.spawned.length === 0 && e.log.warn.length === 0 && f.log.spawned.length === 0 && /정찰 실행 파일이 없어/.test(f.log.warn[0] || "") && /다시 설치 안내/.test(f.log.warn[0] || ""), "2트랙이면 아무것도 안 함 · 그 담당의 실행 파일이 없으면 띄우지 않고 다시 설치 안내");
  saveMap("2026-12-19T03-00-00-000Z-00-self"); // 실행기가 새 결과를 보관하고 끝남(종전 시험은 종료 코드 0 만으로 성공이었다 — 이제 새 결과까지 본다)
  a.log.child.emit("exit", 0);
  const s1 = a.H.st();
  ok(s1.scoutRunNow.busy === false && s1.scoutRunNow.code === 0 && s1.scoutMapsCache === null && a.log.refresh === 1 && /정찰을 마쳤어요/.test(a.log.info[a.log.info.length - 1]), "끝나면(성공) 기록 · 게시판 5초 기억 비움 · 다시 그림 · 알림");
  const g = host({}); g.H.run("D:/ws", "ko", ""); g.log.child.emit("error", new Error("x")); g.log.child.emit("exit", 1);
  ok(g.H.st().scoutRunNow.code === -1 && g.log.refresh === 1 && g.log.warn.length === 1 && /결과 없이 끝났어요/.test(g.log.warn[0]), "띄우기 실패 · 실패 종료는 결과 없음으로 한 번만 기록하고 다시 그림");
  // [구현 검증 1회차] 결과 없음은 새 결과를 받을 때까지 남는다(다시 누른 동안에도) · 종료 코드 0 이어도 게시판에 새 결과가 없으면(보관 실패) 결과 없음으로 알림
  const r = host({});
  r.H.run("D:/ws", "ko", ""); r.log.child.emit("exit", 1);
  const f1 = { ...r.H.st().scoutRunNow };
  r.H.run("D:/ws", "ko", ""); const f1b = { ...r.H.st().scoutRunNow };
  r.log.child.emit("exit", 0); // 끝났지만 새 결과 없음
  const f2 = { ...r.H.st().scoutRunNow }, w2 = r.log.warn[r.log.warn.length - 1] || "";
  r.H.run("D:/ws", "ko", ""); saveMap("2026-12-19T03-30-00-000Z-00-self"); r.log.child.emit("exit", 0);
  const f3 = r.H.st().scoutRunNow;
  ok(f1.fails === 1 && !!f1.failAt && f1b.busy === true && f1b.fails === 1 && f1b.failAt === f1.failAt && f2.fails === 2 && f2.code === 0 && /결과를 게시판에 저장하지 못했어요/.test(w2)
    && f3.fails === 0 && f3.failAt === "" && /정찰을 마쳤어요/.test(r.log.info[r.log.info.length - 1] || ""),
    "결과 없음은 연속 횟수 · 마지막 때로 남고 다시 누른 동안에도 그대로 · 종료 코드 0 이어도 새 결과가 없으면 '저장하지 못했어요'로 알리고 셈 · 새 결과를 받으면 지움");
  // [D-2026-12-21-scout-last-stage] 경고 상자의 '다시 시도' — 자동 정찰과 같은 실행기를 --retry 로 띄움 · 누르는 사이 사정이 바뀌어 돌리지 않은 것(종료 코드 3·4·5)은 결과 없음으로 세지 않음
  const t = host({}); t.H.run("D:/ws", "ko", "D:/repo", true); const tb = t.H.st().scoutRunNow.busy; t.log.child.emit("exit", 5); const t5 = t.H.st().scoutRunNow;
  t.H.run("D:/ws", "ko", "D:/repo", true); t.log.child.emit("exit", 1); const tf = t.H.st().scoutRunNow.fails;
  t.H.run("D:/ws", "ko", "D:/repo", true); t.log.child.emit("exit", 6); // 아직 건네지 않은 결과가 이미 게시판에 있어 새로 돌리지 않음
  ok(JSON.stringify(t.log.spawned[0].args) === JSON.stringify([path.join(BRIDGE, "scout-auto.js"), "--retry", "D:/ws", "D:/repo"]) && t.log.spawned[0].opts.detached === true && tb === true && t5 === null && /이미 돌고 있어요/.test(t.log.info[0] || "") && tf === 1 && t.log.warn.length === 1 && /결과 없이 끝났어요/.test(t.log.warn[0]) && t.H.st().scoutRunNow.fails === 0 && /정찰을 마쳤어요/.test(t.log.info[1] || ""),
    "'다시 시도'는 자동 정찰의 실행기를 --retry 로 따로 띄움 · 이미 돌고 있어 돌리지 않았으면 세지 않고 알림 · 결과 없이 끝나면 그렇게 알림 · 이미 나와 있던 결과로 풀렸으면 결과가 떴다고 알림");
  try { fs.rmSync(BRIDGE, { recursive: true, force: true }); } catch { /* 무해 */ }
}

console.log("[4] 정찰 담당의 '잠시 거절' 보기(scoutWaitViewExt — 가짜 담당 상태)");
{
  const fnSrc = pick(out, "function scoutWaitViewExt(arm) {");
  const run = (lib, arm, inv) => new Function("bridgeLib", "codexInvForProbe", fnSrc + "\nreturn scoutWaitViewExt;")(() => lib, inv || (() => { throw new Error("실행 파일 해석을 부르면 안 됨"); }))(arm);
  let keyCalls = 0;
  const base = { providerCallGate: () => ({ wait: true, nextTryAt: iso(30) }), codexProviderKey: () => { keyCalls++; return "codex|k"; }, economyProviderKey: () => { keyCalls++; return { key: "economy:deepseek|k" }; } };
  const r1 = run({}, "codex"), r2 = run({ ...base, providerKindWaiting: () => false }, "codex");
  ok(!r1.waiting && !r2.waiting && keyCalls === 0, "옛 브릿지(함수 없음) · 그 종류 대기 칸 없음 → 대기 아님(열쇠 계산을 하지 않음)");
  const r3 = run({ ...base, providerKindWaiting: (k) => k === "codex" }, "codex", () => ({ file: "codex", args: [] }));
  ok(r3.waiting === true && r3.nextTryAt === iso(30) && keyCalls === 1, "Codex 담당: 실제 호출과 같은 칸 열쇠의 다음 시도 시각");
  const st = { version: 1, slots: { "claude-helper|a": { nextTryAt: iso(10) }, "claude-helper|b": { nextTryAt: iso(40) }, "claude-helper|c": { nextTryAt: iso(90) }, "codex|z": { nextTryAt: iso(120) } } };
  const lib4 = { ...base, providerKindWaiting: (k) => k === "claude-helper", readProviderState: () => st, providerKindOf: (k) => k.split("|")[0],
    providerSlotView: (k, n, s) => ({ waiting: k !== "claude-helper|c", nextTryAt: s.slots[k].nextTryAt }), claudeHelperProviderKey: () => { throw new Error("도우미 열쇠 계산을 부르면 안 됨"); } };
  const r4 = run(lib4, "self");
  ok(r4.waiting === true && r4.nextTryAt === iso(40) && keyCalls === 1, "Claude 담당: 도우미 열쇠 계산(최대 20초 실행) 없이 같은 종류의 대기 칸 중 가장 늦은 시각(대기 아닌 칸 · 다른 종류 칸은 빼고)");
  ok(run({ providerKindWaiting: () => { throw new Error("x"); }, providerCallGate: () => ({}) }, "self").waiting === false, "판독 예외 → 대기 아님");
}

console.log("[5] Codex 에게 저장 위치 묻기의 결과 기록(syncCodexHome — 가짜 실행)");
{
  const fnSrc = pick(out, "function syncCodexHome(onDone) {");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "screen-self-act-home-"));
  function doctor(o) {
    const log = { written: [], timers: [], child: null, done: [] };
    const cp = { spawn: () => { if (o.throws) throw new Error("spawn"); const ch = new EventEmitter(); ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); ch.kill = () => {}; log.child = ch; return ch; } };
    const H = new Function("resolveCodexPathForBridge", "child_process_1", "setTimeout", "clearTimeout", "fs", "path", "BRIDGE_DIR", "readTextSafe", "atomicWrite", "console", "HOME0",
      "let CODEX_HOME = HOME0, SESSIONS_DIR = path.join(HOME0, \"sessions\"), codexDoctorLast = null;\n" + fnSrc + "\nreturn { run: syncCodexHome, st: () => ({ CODEX_HOME, SESSIONS_DIR, codexDoctorLast }) };")(
      () => "C:/codex.exe", cp, (fn) => { log.timers.push(fn); return log.timers.length; }, () => {}, fs, path, "C:/bridge", () => "", (f, v) => { log.written.push(v); return o.write !== false; }, { error() {} }, "C:/old-home");
    H.run((c) => log.done.push(c));
    return { H, log };
  }
  const a = doctor({}); a.log.child.stdout.emit("data", Buffer.from("x\n  CODEX_HOME " + dir + " (dir)\n")); a.log.child.emit("close", 0);
  const sa = a.H.st();
  ok(sa.codexDoctorLast.outcome === "found" && sa.codexDoctorLast.home === dir && sa.CODEX_HOME === dir && sa.SESSIONS_DIR === path.join(dir, "sessions") && a.log.done.join() === "true", "답의 폴더가 있으면 found · 위치를 바꾸고 바뀜을 알림");
  const b = doctor({}); b.log.child.stdout.emit("data", Buffer.from("no home line\n")); b.log.child.emit("close", 0);
  const b2 = doctor({}); b2.log.child.emit("close", 1);
  ok(b.H.st().codexDoctorLast.outcome === "no-home" && b.H.st().CODEX_HOME === "C:/old-home" && b2.H.st().codexDoctorLast.outcome === "failed", "저장 위치 줄이 없으면 no-home(정상 종료) · failed(실패 종료) — 위치는 그대로");
  const c = doctor({}); c.log.child.stdout.emit("data", Buffer.from("CODEX_HOME " + path.join(dir, "없는폴더") + " (dir)\n")); c.log.child.emit("close", 0);
  ok(c.H.st().codexDoctorLast.outcome === "missing-dir" && c.H.st().CODEX_HOME === "C:/old-home" && c.log.done.join() === "false", "답의 폴더가 없으면 missing-dir · 위치 그대로");
  const d = doctor({ write: false }); d.log.child.stdout.emit("data", Buffer.from("CODEX_HOME " + dir + " (dir)\n")); d.log.child.emit("close", 0);
  ok(d.H.st().codexDoctorLast.outcome === "write-failed" && d.H.st().CODEX_HOME === "C:/old-home", "그 위치를 기록하지 못하면 write-failed · 위치를 바꾸지 않음(확장과 브릿지가 같은 곳을 보게)");
  const e = doctor({}); e.log.child.emit("error", new Error("ENOENT")); e.log.child.emit("close", -2);
  const t = doctor({}); t.log.timers[0](); t.log.child.emit("close", 0);
  const s = doctor({ throws: true });
  ok(e.H.st().codexDoctorLast.outcome === "failed" && e.log.done.length === 1 && t.H.st().codexDoctorLast.outcome === "timeout" && t.log.done.length === 1 && s.H.st().codexDoctorLast.outcome === "failed", "띄우기 실패=failed · 30초 넘김=timeout(뒤늦은 종료는 덮지 않음) · 끝 알림은 한 번");
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무해 */ }
}

console.log("[6] '다시 찾기'(refindCodexSessions)와 처리기");
{
  const fnSrc = pick(out, "function refindCodexSessions(done) {");
  const watched = [];
  function refind(o) {
    const log = { doctors: [], resets: 0, done: 0, bin: 0 };
    const H = new Function("syncCodexBin", "syncCodexHome", "recentRollouts", "codexHookTrustCache", "codexHooksFileHash", "READY", "WATCH",
      "let codexRefind = null, codexHomeIsReady = READY, codexHooksGenAtLoad = \"old\", SESSIONS_DIR = \"C:/old/sessions\", codexSessionsWatch = WATCH;\n" + fnSrc +
      "\nreturn { run: refindCodexSessions, st: () => ({ codexRefind, codexHooksGenAtLoad, SESSIONS_DIR }), setDir: (d) => { SESSIONS_DIR = d; } };")(
      () => { log.bin++; }, (cb) => log.doctors.push(cb), () => new Array(o.found || 0).fill({}), { reset: () => { log.resets++; } }, () => "new-gen", o.ready !== false, (d) => watched.push(d));
    return { H, log };
  }
  const a = refind({ found: 3 });
  const r1 = a.H.run(() => { a.log.done++; }), r2 = a.H.run(() => { a.log.done++; });
  const notReady = refind({ ready: false }), r3 = notReady.H.run(() => {});
  ok(r1 === true && r2 === false && a.log.doctors.length === 1 && a.log.bin === 1 && a.H.st().codexRefind.busy === true && r3 === false && notReady.log.doctors.length === 0, "한 번에 하나 · 창이 켜질 때의 첫 물음이 아직 돌면 하지 않음(Codex 에게 같은 물음을 둘 띄우지 않음)");
  a.log.doctors[0](false);
  ok(a.H.st().codexRefind.busy === false && a.H.st().codexRefind.found === 3 && a.H.st().codexRefind.changed === false && a.log.done === 1 && a.log.resets === 0 && watched.length === 0, "끝나면 찾은 대화 기록 수를 남기고 알림 · 위치가 그대로면 감시 · 신뢰 기억을 건드리지 않음");
  const b = refind({ found: 0 }); b.H.run(() => {}); b.H.setDir("C:/new/sessions"); b.log.doctors[0](true);
  ok(watched.join() === "C:/new/sessions" && b.log.resets === 1 && b.H.st().codexHooksGenAtLoad === "new-gen" && b.H.st().codexRefind.found === 0, "위치가 바뀌면 새 세션 폴더 감시 · Codex 훅 신뢰 기억 비움 · 훅 파일 세대 기준을 새 위치로(활성화와 같은 정리)");
  const hR = pick(out, 'if (m?.type === "refindCodexSessions") {'), hS = src.slice(src.indexOf('if (m?.type === "runScoutNow") {'), src.indexOf("\n", src.indexOf('if (m?.type === "runScoutNow") {')));
  const iP = src.indexOf('if (m?.type === "mapPrepRetry")'), iS = src.indexOf('if (m?.type === "runScoutNow")'), iE = src.indexOf('if (m?.type === "retryEnrich")');
  const cs = src.slice(src.indexOf("function computeState("), src.indexOf("\nfunction ", src.indexOf("function computeState(") + 20));
  ok(/refindCodexSessions\(\(\) => \{[\s\S]*this\.post\(\);[\s\S]*\}\);[\s\S]*this\.post\(\);\s*return;/.test(hR) && /Codex 대화 기록을 찾아 줘/.test(hR)
    && /const wsS = boundCardWs\(m\.ws\); const lgS = wsS \? boundCardSlot\(m\.lang\) : null; if \(wsS && lgS\) runScoutNowFromUi\(wsS, lgS, m\.repo\); this\.post\(\); return;/.test(hS) && iP > 0 && iP < iS && iS < iE
    && !/runScoutNowFromUi\(|refindCodexSessions\(|syncCodexHome\(/.test(cs) && /scoutWait: scoutArmNow && scoutMaps && !scoutMaps\.count \? scoutWaitViewExt\(scoutArmNow\.eff\) : null/.test(cs),
    "처리기: 다시 찾기=누른 즉시와 끝난 뒤 다시 그림(상자 없는 화면이면 Claude 에게 맡기는 말을 알림) · 지금 정찰 돌리기=보이던 폴더·언어 칸 결속(지도 준비 다시 시도 바로 다음) · 화면 계산은 읽기만");
}

console.log("[7] 'Codex 대화 기록을 찾지 못했어요' 상자(sessionDiagBox9 — 가짜 문서로 실행)");
{
  const el = (tag, cls, text) => { const e = mkEl(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const boxOf = (g, en, mode) => new Function("el", "T", "harnessMode", mdhmSrc + "\n" + whySrc + "\n" + boxSrc + "\nreturn sessionDiagBox9;")(el, T9(en), mode || "claude-codex")(g);
  const G = (o) => ({ home: "C:/u/.codex", sourceKey: "doctor", sessionsDir: "C:/u/.codex/sessions", sessionsExists: true, codexBin: "C:/x/codex.exe", codexFound: true, doctor: { at: iso(-40), outcome: "found", home: "C:/u/.codex" }, refind: null, startup: false, autoNewBlocked: false, ...o });
  ok(!/터미널|terminal|codex doctor|codexBridge\.codexPath/.test(noComments(boxSrc + "\n" + whySrc)) && !src.includes("찾은 Codex 세션이 없습니다"), "상자 코드에 터미널 · codex doctor 비교 · 설정 이름(codexBridge.codexPath) 안내가 없음");
  const b0 = boxOf(G({})), btn0 = all(b0, (x) => x.tag === "button")[0];
  const b1 = boxOf(G({ refind: { busy: true, at: iso(0), found: null } })), btn1 = all(b1, (x) => x.tag === "button")[0];
  const b2 = boxOf(G({ startup: true, doctor: null })), btn2 = all(b2, (x) => x.tag === "button")[0];
  ok(btn0.attrs["data-refind"] === "1" && btn0.textContent === "다시 찾기" && !btn0.disabled && btn1.disabled && btn1.textContent === "찾는 중…" && btn2.disabled && walk(b2).includes("Codex 에게 아직 물어보는 중이에요"), "'다시 찾기' 단추 · 다시 찾는 중이거나 창이 켜질 때의 첫 찾기가 도는 중이면 꺼지고 '찾는 중…'");
  const CL = "Claude 대화에 「Codex 대화 기록을 찾아 줘」라고 적어 주세요";
  const t0 = walk(b0), t1 = walk(b1), t3 = walk(boxOf(G({ refind: { busy: false, at: iso(-1), found: 0 } }))), t4 = walk(boxOf(G({ refind: { busy: false, at: iso(-1), found: 0 } }), true));
  ok(!t0.includes(CL) && !t1.includes(CL) && t3.includes("다시 찾아봤지만(") && t3.includes(CL) && t4.includes("type “Find my Codex conversations” in the Claude chat") && !/[가-힣]/.test(t4), "Claude 에게 맡기는 말은 다시 찾기가 끝났는데도 없을 때만(영문 화면에 한글 없음)");
  const cc = walk(boxOf(G({}))), xx = walk(boxOf(G({}), false, "codex-codex")), bl = walk(boxOf(G({ autoNewBlocked: true })));
  const nc = walk(boxOf(G({ codexFound: false, codexBin: "찾지 못함", sourceKey: "default", doctor: { at: iso(-1), outcome: "failed", home: "" }, refind: { busy: false, at: iso(-1), found: 0 } })));
  ok(cc.includes("하실 일은 없어요 — 검증을 처음 맡길 때 하네스가 새 Codex 대화를 만들어 연결해요") && xx.includes("Codex 에서 대화를 시작하세요") && !xx.includes("하실 일은 없어요") && bl.includes("자동으로 만드는 것을 멈춰 두었어요") && !bl.includes("하실 일은 없어요")
    && nc.includes("「Codex 를 쓸 수 있게 준비해 줘」") && !nc.includes("하실 일은 없어요") && !nc.includes(CL), "운용 방식별 안내(Claude↔Codex · Codex↔Codex) · 자동 생성 멈춤 · Codex 를 못 찾고 못 물어본 경우(하실 일 없음이라 하지 않음 · 맡기는 말 하나만)");
  const why = (o, en) => walk(boxOf(G(o), en));
  ok(why({ sourceKey: "env" }).includes("환경 변수 CODEX_HOME 에 적힌 곳") && t0.includes("Codex 에게 직접 물어본 저장 위치(") && why({ doctor: { at: iso(-1), outcome: "timeout", home: "" } }).includes("지난번에 Codex 에게 물어본 저장 위치(이번에는 물어보지 못함 — Codex 가 30초 안에 답하지 않았어요)")
    && why({ sourceKey: "default", doctor: { at: iso(-1), outcome: "no-home", home: "" } }).includes("기본 위치(사용자 폴더의 .codex) — Codex 의 답에 저장 위치가 없었어요") && why({ sourceKey: "default", doctor: { at: iso(-1), outcome: "missing-dir", home: "" } }, true).includes("the default location (.codex in your user folder) — the folder Codex reported does not exist"),
    "'이 폴더를 본 까닭': 환경 변수 · Codex 에게 물어본 위치(확인 시각) · 지난번 위치와 이번에 못 물은 까닭 · 기본 위치와 그 까닭");
  // #cands 누르기 처리 · 대화 파일 없는 연결 줄의 단추(산출물 코드 실제 실행)
  const ch = out.indexOf('$("cands").addEventListener("click", (ev) => {');
  const handler = pick(out, "(ev) => {", ch);
  const posted = []; const target = mkEl("button"); target.attrs["data-refind"] = "1"; target.closest = (sel) => (sel === "[data-refind]" ? target : null);
  new Function("vscode", "T", "return " + handler + ";")({ postMessage: (m) => posted.push(m) }, T9(false))({ target });
  const m = out.indexOf("    const mkRow = (c, hidden) => {"), n = out.indexOf('    const cs = $("cands"); cs.replaceChildren();', m);
  const mk = new Function("el", "T", "harnessMode", out.slice(m, n) + "\nreturn mkRow;")(el, T9(false), "claude-codex");
  const row = mk({ id: "019e", when: "", snippet: "", linked: true, implementer: false, verifierSource: "claude", missing: true, refindBusy: true }, false);
  const rb = all(row, (x) => x.tag === "button" && x.attrs["data-refind"] === "1");
  ok(ch > 0 && JSON.stringify(posted) === JSON.stringify([{ type: "refindCodexSessions" }]) && target.disabled === true && target.textContent === "찾는 중…" && rb.length === 1 && rb[0].disabled === true && rb[0].textContent === "찾는 중…",
    "누르면 그 자리에서 꺼지고 {refindCodexSessions}를 보냄 · 대화 파일 없는 연결 줄에도 같은 단추(찾는 중이면 꺼짐)");
}

console.log("[8] 시험 사슬 등록");
{
  const pk = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  ok(/screen-self-act\.test\.js/.test(require("./npm-test-chain.js").npmTestChain(pk.scripts)), "전체 시험 사슬(test 가 부르는 줄)에 이 시험이 들어 있음");
}

console.log("[9] [묶음 검토] 정찰 탭 '최근 정찰' 칸 — 변경 기록 없는 폴더에서는 하네스가 스스로 돌리지 않는다고 말하고, 결과가 있으면 같은 '지금 정찰 돌리기' 단추를 둠(실제 웹뷰 스크립트의 칸 블록을 가짜 문서로)");
{
  // 웹뷰 스크립트는 바깥 템플릿 문자열 안에 있다 — 그 평가를 재현한 산출물에서 칸 블록을 꺼낸다(tests/webview-syntax.test.js 와 같은 방법)
  const i0 = src.indexOf("<script"), o0 = src.indexOf(">", i0) + 1, e0 = src.indexOf("</" + "script>", o0);
  const ev = eval("`" + src.slice(o0, e0).replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "1") + "`");
  const at = ev.indexOf("const sa=d.scoutAuto; if(!sa) return;");
  const blk = at > 0 ? pick(ev, "safe(function(){", ev.lastIndexOf("safe(function(){", at)) : "";
  const draw = (d, en) => {
    const posted = [], recent = mkEl("div");
    new Function("d", "T", "armName", "document", "recent9", "sec", "warnSlot9", "scoutHead9", "$", "gotoEl", "flashNode", "vscode", "UI_EN", stopSrc + "\n" + mdhmSrc + "\n" + stopBoxSrc + "\nconst safe=(f)=>f();\n" + blk + ");")(
      d, T9(en), (a) => NAMES[a][en ? 1 : 0], { createElement: (t) => mkEl(t), createTextNode: (s) => Object.assign(mkEl("#text"), { textContent: s }) }, recent, mkEl("div"), null, mkEl("div"), () => null, () => {}, () => {}, { postMessage: (m) => posted.push(m) }, !!en);
    return { text: walk(recent), buttons: all(recent, (x) => x.tag === "button"), posted };
  };
  const base = (o) => Object.assign({ workspace: "D:/w", scoutTarget: { repo: "D:/w/repo" }, scoutArm: ARM(true), scope: { note: "no-git" }, scoutAuto: { consecutiveMiss: 0, recent: [] },
    scoutMaps: { count: 2, latest: { ts: iso(-30), arm: "self" } }, scoutMapStale: 3, scoutMapStaleParts: { total: 3, seed: 0, commits: 0, files: 3 } }, o || {});
  const A = draw(base(), false), B = draw(base({ scope: { note: "" } }), false), D = draw(base({ scoutArm: ARM(false, "cli-not-found") }), false), E = draw(base({ scoutMaps: { count: 0 } }), false), F = draw(base(), true);
  const runs = (r) => r.buttons.filter((x) => x.textContent === "지금 정찰 돌리기" || x.textContent === "Run the scout now").length;
  ok(!!blk && A.text.includes("이 폴더는 변경 기록(git)이 없어 하네스가 스스로 돌리지 않아요 — 「지금 정찰 돌리기」 단추로 돌려요 · 담당: 기본 정찰(Claude)") && A.text.includes("작업 중인 파일 3 — 이 폴더는 하네스가 스스로 다시 돌리지 않아요")
    && !A.text.includes("하네스가 돌려요(검증 요청 직전 또는 턴 끝)") && !A.text.includes("다음에 코드·설정 파일이 바뀌는 턴에 다시 돌아요") && runs(A) === 1
    && B.text.includes("하네스가 돌려요(검증 요청 직전 또는 턴 끝)") && B.text.includes("다음에 코드·설정 파일이 바뀌는 턴에 다시 돌아요") && runs(B) === 0
    && D.text.includes("정찰 담당이 준비되면 「지금 정찰 돌리기」 단추가 나와요") && runs(D) === 0 && runs(E) === 0
    && F.text.includes("so the harness does not run it by itself — run it with the “Run the scout now” button") && F.text.includes("the harness does not re-run it by itself in this folder") && !/[가-힣]/.test(F.text) && runs(F) === 1,
    "★변경 기록 없는 폴더: '자동 정찰' 줄 · '그 뒤 바뀐 것' 꼬리가 '하네스가 스스로 돌리지 않아요'로 말하고 결과가 있으면 단추 하나(git 폴더는 종전 글 · 단추 없음 · 담당 준비 안 됨이면 '준비되면 나와요' · 빈 게시판이면 칸에 두지 않음 · 영문 화면에 한글 없음)");
  const rb = A.buttons.find((x) => x.textContent === "지금 정찰 돌리기"); if (rb) rb.click();
  const C = draw(base({ scoutRunNow: { busy: true, at: iso(-1), code: null, arm: "self" } }), false), cb = C.buttons[0];
  ok(!!rb && rb.disabled === true && rb.textContent === "정찰 시작 중…" && JSON.stringify(A.posted) === JSON.stringify([{ type: "runScoutNow", ws: "D:/w", lang: "ko", repo: "D:/w/repo" }])
    && C.buttons.length === 1 && !!cb && cb.disabled === true && cb.textContent === "정찰 도는 중…",
    "칸의 단추를 누르면 그 자리에서 꺼지고 빈 게시판의 단추와 같은 {runScoutNow · 보이던 폴더 · 언어 칸 · 대상 저장소}를 보냄 · 정찰이 도는 중이면 '정찰 도는 중…'으로 꺼져 있음");
  // [구현 검증 1회차] 결과가 있는 게시판에서도 단추로 돌린 정찰이 결과 없이 끝나면 '결과 없음' 줄이 그 사실과 할 일을 말하고, 다시 돌리는 동안에도 남음
  const RF = (o) => Object.assign({ busy: false, at: iso(-2), code: 1, arm: "self", fails: 2, failAt: iso(-2) }, o || {});
  const R1 = draw(base({ scoutRunNow: RF() }), false), R2 = draw(base({ scoutRunNow: RF({ busy: true, at: iso(-1), code: null }) }), false), R3 = draw(base({ scope: { note: "" }, scoutRunNow: RF() }), false);
  ok(R1.text.includes("단추로 돌린 정찰이 연속 2번 결과 없이 끝났어요(마지막 ") && R1.text.includes(" — 다시 누를 수 있어요 · 계속 같으면 Claude 대화에 「정찰이 왜 안 도는지 봐 줘」라고 적어 주세요") && !R1.text.includes("연속 0번")
    && R2.text.includes("단추로 돌린 정찰이 연속 2번 결과 없이 끝났어요(마지막 ") && R2.text.includes(" — 지금 다시 돌리는 중이에요") && R3.text.includes("연속 0번") && !R3.text.includes("단추로 돌린 정찰이"),
    "변경 기록 없는 폴더: 단추로 돌린 정찰이 결과 없이 끝나면 '결과 없음' 줄이 연속 횟수 · 마지막 때 · 할 일을 말하고 다시 돌리는 동안에도 남음(git 폴더는 종전대로 자동 정찰의 연속 횟수)");
}

console.log("[10] 정찰 멈춤 경고 상자(scoutStopBox9 — 사용자가 승인한 글 그대로 · D-2026-12-21-scout-last-stage)");
{
  const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString(), today = (h, m) => { const t = new Date(); t.setHours(h, m, 0, 0); return t.toISOString(); }, KT = (m) => (m.kind === "not-ready" ? "결과 없음(정찰 담당 준비 안 됨)" : "결과 없음(실행 실패 · " + m.reason + ")");
  const MS = [{ ts: at(20, 17, 40), kind: "failed", reason: "정찰 담당 호출 실패" }, { ts: at(20, 17, 10), kind: "failed", reason: "정찰 시간 초과" }], NR = MS.map((m) => ({ ts: m.ts, kind: "not-ready" }));
  const show = (o, en) => {
    const posted = [], went = [], row = mkEl("div"), d = Object.assign({ workspace: "D:/w", scoutTarget: { repo: "D:/w/repo" }, scoutArm: { eff: "codex", ready: true }, scoutAuto: { consecutiveMiss: 2, stop: { since: at(20, 17, 40), misses: MS, retryFailAt: null } } }, o || {});
    const F = new Function("T", "document", "$", "gotoEl", "flashNode", "vscode", "UI_EN", stopSrc + "\n" + mdhmSrc + "\n" + stopBoxSrc + "\nreturn (d, k, l) => { const s = scoutStop9(d); return s ? scoutStopBox9(d, s, k, l) : null; };")(T9(en), { createElement: (t) => mkEl(t) }, () => row, (t) => went.push(t), () => {}, { postMessage: (m) => posted.push(m) }, !!en);
    const w = F(d, en ? () => "no result" : KT, at(19, 21, 5)); return w ? { lines: w.children.slice(0, -1).map((x) => x.textContent), buttons: all(w, (x) => x.tag === "button"), text: walk(w), posted, went, w } : null;
  };
  const S = (o) => ({ scoutAuto: { consecutiveMiss: 3, stop: { since: at(20, 17, 40), misses: MS, retryFailAt: null, ...o } } });
  const a = show(), b0 = a.buttons[0]; b0.click(); a.buttons[1].click();
  ok(JSON.stringify(a.lines) === JSON.stringify(["⚠ 정찰이 결과 없이 2번 연달아 끝나, 하네스가 스스로 다시 띄우는 것을 멈췄어요 (12/20 17:40부터)", "최근: 12/20 17:10 결과 없음(실행 실패 · 정찰 시간 초과) · 12/20 17:40 결과 없음(실행 실패 · 정찰 담당 호출 실패)",
    "그동안 검증은 정찰 결과 없이 가요 — 하네스가 기계로 뽑은 후보 목록만 판정 없이 대신 넘겨요.", "하네스가 스스로 다시 띄우는 때: 정찰 담당이나 정찰 설정을 바꾸셨을 때 · 담당이 준비됐을 때 · 하네스를 새로 설치했을 때. 코드가 바뀌는 차례나 시간이 지난 것만으로는 다시 띄우지 않아요.", "마지막으로 결과를 받은 정찰: 12/19 21:05"])
    && a.buttons.map((x) => x.className + ":" + x.textContent).join() === ":정찰 시작 중…,secondary:정찰 담당 설정 열기" && b0.disabled && b0.title === "누르면 지금 바로 정찰을 한 번 돌려요(담당: Codex — 사용량이 들어요). 결과가 나오면 이 경고가 사라지고 하네스가 다시 스스로 돌려요."
    && JSON.stringify(a.posted) === JSON.stringify([{ type: "retryScout", ws: "D:/w", lang: "ko", repo: "D:/w/repo" }]) && a.went.length === 1, "★멈췄을 때: 승인한 글 다섯 줄 · [다시 시도](강조)와 [정찰 담당 설정 열기](보조) · 누르면 그 자리에서 꺼지고 다시 시도를 보냄 " + JSON.stringify(a.lines.slice(0, 1)));
  const r = show({ scoutLive: { arm: "codex", startedAt: today(18, 2) } }), f = show(S({ retryFailAt: today(18, 5) }));
  ok(r.text.includes("지금 다시 돌리는 중이에요(18:02 시작) — 끝나면 몇 초 뒤 여기에 떠요.") && r.buttons[0].textContent === "정찰 도는 중…" && r.buttons[0].disabled && f.lines[0].startsWith("⚠ 정찰이 결과 없이 3번 연달아 끝나") && f.text.includes("누르신 다시 시도도 결과 없이 끝났어요(18:05) — 하네스 쪽 문제일 수 있어요. Claude 대화에 「정찰이 왜 안 도는지 봐 줘」라고 적어 주세요.") && f.buttons[0].textContent === "다시 시도" && !f.buttons[0].disabled,
    "★도는 동안에는 누를 수 없고 시작한 때를 말함 · 다시 시도도 결과 없이 끝나면 그 사실과 Claude 에게 맡길 말을 보이고 또 누를 수 있음");
  const n = show({ scoutArm: { eff: "codex", ready: false, reason: "cli-not-found" }, scoutAuto: { consecutiveMiss: 2, stop: { since: at(20, 17, 40), misses: NR, retryFailAt: null } } }), mix = show({ scoutArm: { eff: "deepseek", ready: false, reason: "no-key" } });
  ok(JSON.stringify(n.lines.slice(0, 3)) === JSON.stringify(["⚠ 정찰 담당(Codex)이 준비되지 않아 정찰을 2번 연달아 돌리지 못했어요", "까닭: 이 PC 에서 Codex 프로그램을 찾지 못했어요", "담당을 준비하거나 다른 담당을 고르면 하네스가 다음 기회에 스스로 다시 돌려요."]) && n.buttons.map((x) => x.className + ":" + x.textContent).join() === ":정찰 담당 설정 열기"
    && mix.lines[0].startsWith("⚠ 정찰이 결과 없이 2번 연달아 끝나") && mix.text.includes("까닭: DeepSeek 키가 없어요") && mix.buttons.length === 1, "★담당이 준비되지 않았으면 까닭과 담당 설정만(다시 시도 없음) · 실패로 멈춘 뒤 준비가 안 된 것이면 제목은 사실대로");
  const e = [show({}, true), show(S({ retryFailAt: today(18, 5) }), true), show({ scoutArm: { eff: "codex", ready: false, reason: "cli-not-found" }, scoutAuto: { consecutiveMiss: 2, stop: { since: null, misses: NR } } }, true)];
  ok(e.every((x) => !/[가-힣]/.test(x.text + x.buttons.map((y) => y.title).join()) ) && show({ scoutAuto: { consecutiveMiss: 1 } }) === null && show({ scoutAuto: null }) === null, "영문 화면에 한글 없음 · 1번이면 상자 없음");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
