/*
 * 확인 대기 다시 판정(D-2026-12-23-verdict-retry) — 이미 쌓인 '판단할 수 없음'을 나아진 자료로 스스로 한 번 다시 묻기 · 판단할 수 없으면 넣지 않고 닫기 ·
 * 다른 갈래 제안 나누기 · 진행과 마지막 결과 기록 · 판정 자료 고르기. 화면 글은 tests/enrich-park-view.test.js 가 본다.
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "verdict_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const EP = require("../bridge/enrich-providers.js");
const PM = MR.PM;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const sha = (s) => require("crypto").createHash("sha1").update(s).digest("hex");
const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
const base = (ws, over) => ({ ws, slot: "ko", mode: "self", readiness: READY, adapters: {}, trigger: "tick", verifierGate: () => ({ wait: false }), ...over });
const WORK = "work/" + "long-name-".repeat(9) + "end"; // 80자가 넘는 갈래 이름도 그대로 가린다
const git = (ws, ...a) => cp.spawnSync("git", ["-c", "safe.directory=*", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", ws, ...a], { encoding: "utf8", windowsHide: true });

// 같은 칸의 새 설명 제안 n개가 확인 대기로 쌓인 저장소. answered=true 면 '판단할 수 없음' 답을 이미 받은 옛 기록으로 바꾼다(앞 판이 남긴 모양).
function stocked(tag, n, answered, useGit) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "verdict_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  if (useGit) { git(ws, "init", "-q", "-b", "main"); fs.writeFileSync(path.join(ws, ".gitignore"), "project-map/\n"); git(ws, "add", "."); git(ws, "commit", "-q", "-m", "a"); git(ws, "checkout", "-q", "-b", WORK); fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n// b\n"); }
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  const r = MR.initTopologyForBootstrap(ws); if (r.st !== "created") throw new Error("init 실패: " + r.st);
  const topo = MR.readTopoExFor(ws).topo, node = topo.nodes[0]; MB.ensureQueue(ws, PM);
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  const items = Array.from({ length: n }, (_, i) => ({ op: "rewrite_label", targetId: node.id, payload: { to: { label: node.label + "-" + (i + 1) }, expect: { label: node.label } }, evidence: [{ file: "src/a.js", quote: "// a" }], claims: [{ file: "src/a.js", quote: "// a", stance: "support" }] }));
  ME.runEnrich(ws, base(ws, { adapters: { self: () => ({ ok: true, result: { schema: "enrich-result-v1", items } }) }, askVerifier: () => null }));
  if (ME.deferredSummary(ws).awaiting !== n) throw new Error("(전제) 확인 대기 " + n + "건이 아님: " + ME.deferredSummary(ws).awaiting);
  if (answered) { const f = ME.deferredFileFor(ws), d = JSON.parse(fs.readFileSync(f, "utf8")); d.records.forEach((x) => { x.reason = "inconclusive"; x.history.forEach((h) => { h.outcome = "inconclusive"; }); }); fs.writeFileSync(f, JSON.stringify(d)); }
  return { ws, topo, node };
}
const support = (ws) => ({ verdict: "support", claims: [{ file: "src/a.js", contentHash: sha(fs.readFileSync(path.join(ws, "src", "a.js"), "utf8")), locator: "L1", stance: "support" }] });
const labelOf = (ws, id) => MR.readTopoExFor(ws).topo.nodes.find((x) => x.id === id).label;
const lastOf = (ws) => ME.verdictView(ws).last || {};

console.log("[1] 이미 쌓인 '판단할 수 없음' — 일반 실행이 스스로 한 번 다시 묻는다");
{
  const { ws, node } = stocked("auto", 1, true); let calls = 0, during = null, trig = null;
  ME.runEnrich(ws, base(ws, { verifierGate: () => ({ wait: true }), askVerifier: () => { calls++; return null; } }));
  ME.runEnrich(ws, base(ws, { mode: "economy", askVerifier: () => { calls++; return null; } }));
  ok(calls === 0 && ME.deferredSummary(ws).awaiting === 1, "판정 담당이 거절 중이거나 지금 방식의 자동 실행 동의가 없으면 묻지 않음");
  ME.runEnrich(ws, base(ws, { askVerifier: () => { calls++; during = ME.verdictView(ws).asking; return support(ws); } }));
  trig = ME.readDeferred(ws).data.records[0].history.slice(-1)[0].trigger;
  ok(calls === 1 && trig === "auto" && labelOf(ws, node.id) === node.label + "-1" && ME.deferredSummary(ws).awaiting === 0, "다시 물어 맞다는 답을 받으면 지도에 넣음");
  ok(during && during.at === 1 && during.total === 1 && ME.verdictView(ws).asking === null, "묻는 동안만 진행(1/1)이 보임");
  ok(lastOf(ws).by === "auto" && lastOf(ws).judged === 1 && lastOf(ws).applied === 1, "마지막으로 한 일에 반영 1건이 남음");
}
console.log("[2] 다시 판단할 수 없음 · 답을 못 받음");
{
  const { ws, node } = stocked("again", 1, true); let calls = 0; const inc = () => { calls++; return { verdict: "inconclusive" }; };
  ME.runEnrich(ws, base(ws, { askVerifier: inc })); ME.runEnrich(ws, base(ws, { trigger: "retry", askVerifier: inc }));
  ok(calls === 1 && ME.deferredSummary(ws).awaiting === 0 && labelOf(ws, node.id) === node.label && lastOf(ws).undecided === 1 && lastOf(ws).rejected === 0, "또 판단할 수 없으면 넣지 않고 닫음 — 기각으로 세지 않고 다시 묻지 않음");
  const three = stocked("silent", 3, true); let asked = 0; const none = () => { asked++; return null; };
  ME.runEnrich(three.ws, base(three.ws, { askVerifier: none }));
  ok(asked === 2 && lastOf(three.ws).noAnswer === 3 && ME.deferredSummary(three.ws).awaiting === 3, "답을 연달아 두 번 못 받으면 남은 것은 그대로 두고 그 실행을 마침");
  for (let i = 0; i < 6; i++) ME.runEnrich(three.ws, base(three.ws, { askVerifier: none }));
  ok(asked === 6 && ME.deferredSummary(three.ws).awaiting === 3, "답이 계속 없어도 항목마다 두 번까지만 스스로 물음(끝없이 되풀이하지 않음): " + asked);
}
console.log("[3] 같은 칸에 제안이 여럿 · 도중에 꺼진 실행");
{
  const { ws, node } = stocked("same", 3, true); let calls = 0;
  ME.runEnrich(ws, base(ws, { trigger: "retry", askVerifier: () => { calls++; return support(ws); } }));
  ok(calls === 1 && labelOf(ws, node.id) !== node.label && lastOf(ws).by === "button" && lastOf(ws).applied === 1 && lastOf(ws).overlapped === 2 && ME.deferredSummary(ws).awaiting === 0, "하나가 반영되면 더는 맞지 않는 나머지는 묻지 않고 닫음: " + JSON.stringify(lastOf(ws)));
  const kept = stocked("kept", 1); let again = 0; { // 답은 받아 뒀는데 넣기 전에 꺼진 항목
    const rec = ME.deferredSummary(kept.ws).records[0], beg = ME.beginDeferredCall(kept.ws, rec, "manual", ""), patch = JSON.parse(fs.readFileSync(path.join(MP.dirsFor(kept.ws, rec.mapId).pending, rec.patchId + ".json"), "utf8")).patch;
    ME.finishDeferredCall(kept.ws, rec.patchId, beg.token, "support", { patchId: rec.patchId, opHash: rec.opHash, baseDecisionContextHash: patch.baseDecisionContextHash, ...support(kept.ws) }); }
  ME.runEnrich(kept.ws, base(kept.ws, { trigger: "retry", askVerifier: () => { again++; return null; } }));
  ok(again === 0 && lastOf(kept.ws).applied === 1 && lastOf(kept.ws).by === "button" && labelOf(kept.ws, kept.node.id) !== kept.node.label, "받아 둔 답이 있으면 다시 묻지 않고 넣은 뒤 그 결과를 말함");
  const moved = ["커밋", "근거 파일 수정"].map((what, i) => { // 제안을 만든 뒤 흔히 일어나는 일 — 옛 기준으로 물으면 답을 받아도 넣지 못한다
    const m = stocked("moved" + i, 1, true, i === 0); let n = 0;
    if (i === 0) git(m.ws, "commit", "-q", "-a", "-m", "b"); else fs.appendFileSync(path.join(m.ws, "src", "a.js"), "// c\n");
    ME.runEnrich(m.ws, base(m.ws, { trigger: "retry", askVerifier: () => { n++; return support(m.ws); } })); return what + " " + n + "번 물어 반영 " + lastOf(m.ws).applied + " · 남음 " + ME.deferredSummary(m.ws).awaiting; });
  ok(moved.join() === "커밋 1번 물어 반영 1 · 남음 0,근거 파일 수정 1번 물어 반영 1 · 남음 0", "제안 뒤에 커밋하거나 근거 파일을 고쳤어도 한 번 물어 그 자리에서 반영: " + moved.join(" / "));
  const busy = ["새 제안 파일", "지도 파일"].map((what, i) => { // 새 기준으로 다시 만드는 사이 파일을 잠깐 못 읽음(백신 검사 등) — 맞지 않는 제안이 아니다
    const m = stocked("busy" + i, 1, true); let n = 0, left = 1; fs.appendFileSync(path.join(m.ws, "src", "a.js"), "// c\n"); const read = fs.readFileSync, stand = MP.pendingStanding, old = ME.deferredSummary(m.ws).records[0].patchId; let on = false;
    MP.pendingStanding = function (...a) { const r = stand.apply(this, a); on = true; return r; };
    fs.readFileSync = function (p, ...a) { if (on && left && typeof p === "string" && (i ? p.endsWith("topology.json") : /[\\/]pending[\\/]/.test(p) && !p.includes(old))) { left--; throw Object.assign(new Error("EBUSY"), { code: "EBUSY", errno: -4082 }); } return read.call(this, p, ...a); };
    const go = () => ME.runEnrich(m.ws, base(m.ws, { trigger: "retry", askVerifier: () => { n++; return support(m.ws); } }));
    let first; try { go(); first = ME.deferredSummary(m.ws).awaiting + "/" + lastOf(m.ws).later; } finally { fs.readFileSync = read; MP.pendingStanding = stand; } go();
    return what + " " + (left ? "못 걸림" : first) + " → " + n + "번 물어 반영 " + lastOf(m.ws).applied; });
  ok(busy.join() === "새 제안 파일 1/1 → 1번 물어 반영 1,지도 파일 1/1 → 1번 물어 반영 1", "다시 만드는 사이 잠깐 못 읽으면 닫지 않고 다음 차례에 이어서: " + busy.join(" / "));
  fs.writeFileSync(ME.verdictFileFor(ws), JSON.stringify({ schema: "enrich-verdict-v1", run: { runId: "dead", at: 3, total: 21 }, last: null }));
  ok(ME.verdictView(ws).asking === null, "판정하던 실행이 꺼졌으면 '요청 중'이 남지 않음");
}
console.log("[4] 다른 갈래에서 만든 제안");
{
  const { ws, topo, node } = stocked("branch", 1, true, true); let calls = 0; const yes = () => { calls++; return support(ws); };
  const places = () => ME.awaitingPlaces(ws, topo.mapId, ME.deferredSummary(ws, topo.mapId));
  const mine = places(); git(ws, "stash", "-q"); git(ws, "checkout", "-q", "main"); const other = places();
  ok(mine.here === 1 && mine.elsewhere === 0 && other.here === 0 && other.elsewhere === 1 && other.branches.join() === WORK, "제안을 만든 갈래에서는 여기 1건, 다른 갈래에서는 그 갈래 이름과 함께 셈: " + JSON.stringify([mine, other]));
  MB.ensureQueue(ws, PM); ME.runEnrich(ws, base(ws, { trigger: "retry", askVerifier: yes }));
  ok(calls === 0 && ME.deferredSummary(ws).awaiting === 1 && labelOf(ws, node.id) === node.label, "다른 갈래 것은 묻지도 닫지도 않음");
  git(ws, "branch", "-D", WORK); ME.runEnrich(ws, base(ws, { askVerifier: yes }));
  ok(calls === 0 && ME.deferredSummary(ws).awaiting === 0, "그 갈래가 지워졌으면 다시 판정할 길이 없어 닫음");
}
console.log("[5] 판정 자료 — 파일 앞부분이 아니라 제안이 가리키는 줄");
{
  const lines = Array.from({ length: 900 }, (_, i) => "const filler" + i + " = " + i + ";"); lines[600] = "function settleRetry() { return 1; }"; lines[700] = "// 재시도 상한은 세 번"; lines[800] = "const changedHere = true;";
  const full = lines.join("\n"), words = EP.proposalWords({ payload: { to: { responsibility: "재시도 상한을 지킨다" }, expect: { responsibility: "" } } });
  const m = EP.adjudicationBody(full, { quotes: ["function settleRetry() { return 1; }"], changed: [{ start: 801, end: 801 }], words }, 4000);
  ok(m.text.length <= 4000 && ["settleRetry()", "재시도 상한은 세 번", "changedHere"].every((x) => m.text.includes(x)), "인용한 줄 · 새 설명의 낱말이 든 줄 · 바뀐 줄이 4,000자 안에 모두 실림: " + m.text.length);
  ok(EP.adjudicationBody("짧은 파일\n", {}, 4000).text === "짧은 파일\n", "짧은 파일은 전체를 그대로 실음");
}

console.log("[6] 단추를 누른 뒤 — 진행 · 기다림 · 끝 · 시작 못 함(산출물의 실제 함수를 시계 대역으로 실행)");
{
  const out = fs.readFileSync(path.join(__dirname, "..", "out", "extension.js"), "utf8");
  const pick = (head) => { const s0 = out.indexOf(head); if (s0 < 0) return ""; let i = out.indexOf("{", s0), d = 0; for (; i < out.length; i++) { if (out[i] === "{") d++; else if (out[i] === "}" && --d === 0) return out.slice(s0, i + 1); } return ""; };
  const src = pick("function verdictHereExt(") + "\n" + pick("function pressVerdict(");
  const press = (o) => { // o={busy 먼저 도는 실행, spawn(횟수)→종료 코드 또는 "none"(안 뜸), here 남은 수}
    const w = { said: [], warned: [], runs: 0, beat: null, clock: 0, end: null, view: { asking: null, last: { at: "old" } }, here: o.here === undefined ? 2 : o.here };
    const ME9 = { verdictView: () => w.view, readEnrichJob: () => ({ st: "ok", job: { mapId: "m" } }), deferredSummary: () => ({ st: "ok", awaiting: w.here }), awaitingPlaces: () => ({ known: true, here: w.here }) };
    const F = new Function("vscode", "tE", "require", "path", "BRIDGE_DIR", "setInterval", "clearInterval", "Date", "w", "o",
      "let enrichSpawnBusy=o.busy===true, enrichSpawnLastAt=0; const verdictPress=new Map(), VERDICT_WAIT_MS=20*60*1000;\n" +
      "function maybeSpawnEnrichExt(ws,t,l,onEnd){ w.runs++; if(o.none) return; enrichSpawnBusy=true; w.end=(code)=>{ enrichSpawnBusy=false; onEnd(code); }; }\n" + src +
      "\nreturn { pressVerdict, press: () => verdictPress.get('R') || null, free: () => { enrichSpawnBusy=false; } };")(
      { window: { showInformationMessage: (m) => w.said.push(m), showWarningMessage: (m) => w.warned.push(m) }, commands: { executeCommand() {} } }, (ko) => ko, () => require("../bridge/enrich-calls.js"), path, "/b", (fn) => { w.beat = fn; return 1; }, () => { w.beat = null; }, { now: () => w.clock }, w, o);
    F.pressVerdict("W", "ko", "R", ME9, 2); return { w, F, tick: (ms) => { w.clock += ms; if (w.beat) w.beat(); } };
  };
  const done = { asking: null, last: { at: "new", by: "button", applied: 1, rejected: 0, undecided: 1 } };
  const a = press({}); const during = { ...a.F.press() }; a.tick(2000); a.w.view = done; a.tick(2000);
  ok(a.w.runs === 1 && during.total === 2 && during.queued === false && a.w.said.join() === "판정 끝 — 반영 1건 · 기각 0건 · 판단할 수 없어 넣지 않음 1건" && a.F.press() === null && a.w.beat === null, "누르면 바로 실행 · 끝나면 결과를 한 번 알리고 진행 표시를 거둠");
  const b = press({ busy: true }); const q = b.F.press().queued; b.w.view = { asking: null, last: { at: "auto", by: "auto", undecided: 1 } }; b.w.here = 1; b.tick(2000); const still = b.F.press(); b.F.free(); b.tick(2000);
  ok(q === true && still && !b.w.said.length && b.w.runs === 1 && b.F.press().queued === false && b.F.press().total === 1, "먼저 도는 자동 보강이 일부만 판정해도 누른 것이 사라지지 않고, 끝난 뒤 남은 것을 이어서 실행");
  const c = press({}); c.w.end(3); const q2 = c.F.press().queued; c.tick(2000); const early = c.w.runs; c.tick(15000);
  ok(q2 === true && early === 1 && c.w.runs === 2 && !c.w.warned.length, "다른 창의 실행이 돌고 있으면 15초 뒤 다시");
  const d = press({ none: true }), e = press({}); e.w.end(1);
  ok([d, e].every((x) => x.w.warned.length === 1 && x.w.warned[0].startsWith("확인 대기 판정을 시작하지 못했어요") && x.F.press() === null), "실행이 뜨지 않거나 판정 없이 끝나면 그 사실과 까닭이 있는 자리를 알림");
  const g = press({ busy: true }); g.w.here = 0; g.w.view = done; g.F.free(); g.tick(2000); const h = press({ busy: true }); h.tick(21 * 60 * 1000);
  ok(g.w.runs === 0 && g.w.said.length === 1 && g.F.press() === null && h.w.warned.length === 1 && h.F.press() === null, "먼저 돈 실행이 다 처리했으면 다시 띄우지 않고 그 결과를 알림 · 20분 넘게 안 끝나면 알리고 마침");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
