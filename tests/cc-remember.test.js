// 프로젝트별 모델·강도 기억 — 처음 볼 때 자동 기록(사용자 결정 2026-11-11 e146e93ba7ecd332 'auto' · D-2026-11-11-cc-remember).
// 산출물(out/cc-remember.js)을 직접 부르고, 확장 연결은 산출물 함수(maybeAutoRememberCc)를 꺼내 임시 폴더에서 실제로 실행한다.
const fs = require("fs");
const os = require("os");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const R = require(path.join(ROOT, "out", "cc-remember.js"));
const E = require(path.join(ROOT, "out", "cc-effort.js"));
const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8").replace(/\r\n?/g, "\n");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const pick = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
const normWs = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
const DAY = 24 * 3600 * 1000, FRESH = 7 * DAY;
const NOW = Date.parse("2026-11-11T05:00:00Z");
const M55 = "claude-opus-5-5";
const user = (e, extra) => ({ state: "read", json: { modelSettings: { [M55]: { effortLevel: e } }, ...(extra || {}) } });
const absent = { state: "absent", json: null };
const L = (local, project, u) => ({ local: local || absent, project: project || absent, user: u || user("high") });
const trail = (last, change) => ({ last, change: change || null });
const ans = (effort, ts, model) => ({ model: model || M55, effort, ts: ts || NOW - 60000 });

console.log("[1] 강도 — 그 프로젝트가 실제로 쓰던 값을 기억(추측하지 않음)");
{
  const P = (t, layers, extra) => R.autoEffortPlan({ trail: t, actualMatches: true, layers: layers || L(), pick: null, nowMs: NOW, freshMs: FRESH, ...(extra || {}) });
  ok(R.autoEffortPlan({ trail: trail(null), actualMatches: false, layers: L(), pick: null, nowMs: NOW, freshMs: FRESH }).why === "no-answer", "대화 답이 없으면 기억하지 않음(아직 보호 안 됨)");
  ok(R.autoEffortPlan({ trail: trail(ans("xhigh")), actualMatches: false, layers: L(), pick: null, nowMs: NOW, freshMs: FRESH }).why === "no-answer", "강도 기록이 최신 답의 것이 아니면 침묵");
  ok(P(trail(ans("xhigh", NOW - 8 * DAY))).why === "stale", "7일 넘은 답이면 기억하지 않음(오래된 기록으로 정하지 않음)");
  const p1 = P(trail(ans("xhigh")));
  ok(p1.act === "write" && p1.key === M55 && p1.level === "xhigh" && p1.basis === "last", "★코덱드라이버 사례: 대화는 xhigh · 공용은 high · 고정 없음 → 이 프로젝트 값으로 xhigh 기억(공용 값이 아니라 쓰던 값)");
  const p2 = P(trail(ans("xhigh", NOW - 1000), { model: M55, from: "high", to: "xhigh", ts: NOW - 1000 }), L(null, null, user("xhigh")));
  ok(p2.act === "write" && p2.level === "high" && p2.basis === "before-change", "★tradegold 사례: 다시 열린 뒤 다른 창 값(xhigh)으로 바뀐 흔적 → 바뀌기 전 값(high) 기억");
  const p3 = P(trail(ans("xhigh", NOW - 1000), { model: M55, from: "high", to: "xhigh", ts: NOW - 1000 }), L(null, null, user("xhigh")), { pick: { model: M55, effort: "xhigh", ts: NOW - 5000 } });
  ok(p3.act === "write" && p3.level === "xhigh" && p3.basis === "last", "이 창에서 직접 고른 변경이면 고른 값(xhigh)");
  ok(P(trail(ans("xhigh")), L({ state: "read", json: { modelSettings: { [M55]: { effortLevel: "low" } } } })).why === "protected", "프로젝트 값이 이미 있으면 손대지 않음(직접 고른 값 포함)");
  ok(P(trail(ans("xhigh")), L(null, { state: "read", json: { effortLevel: "medium" } })).why === "protected", "공유 프로젝트 파일의 맨 위 값도 보호된 것으로 봄");
  ok(P(trail(ans("xhigh")), L({ state: "unreadable", json: null })).why === "unknown", "프로젝트 파일을 못 읽으면 단정하지 않음");
  ok(P(trail(ans("xhigh")), L(), { envValue: "high" }).why === "unknown", "환경 변수로 강도를 정했으면 손대지 않음");
  ok(P(trail(ans("max"))).why === "max", "max 는 저장할 수 없어 기억하지 않음");
  ok(P(trail(ans("xhigh", NOW - 1000), { model: M55, from: "max", to: "xhigh", ts: NOW - 1000 }), L(null, null, user("xhigh"))).why === "max", "바뀌기 전 값이 max 여도 기억하지 않음");
  ok(P(trail(ans("xhigh", NOW - 1000, "opus"))).why === "unknown", "모델 이름이 정식 이름이 아니면 단정하지 않음");
  const p4 = P(trail(ans("xhigh", NOW - 1000), { model: M55, from: "high", to: "xhigh", ts: NOW - 9 * DAY }));
  ok(p4.level === "xhigh" && p4.basis === "last", "오래된 변경 흔적은 쓰지 않음");
}

console.log("[2] 모델(새 대화에 쓰는 값) — 이 프로젝트에 기록된 선택 · 없으면 지금 값");
{
  const P = (o) => R.autoModelPlan({ hasConversation: true, local: absent, project: absent, intent: null, globalModel: "opus", ...o });
  ok(P({ hasConversation: false }).why === "no-answer", "Claude 대화가 없는 폴더에는 쓰지 않음");
  ok(P({ local: { state: "read", json: { model: "fable" } } }).why === "protected" && P({ project: { state: "read", json: { model: "fable" } } }).why === "protected", "프로젝트 모델 값이 있으면 손대지 않음");
  ok(P({ project: { state: "unreadable", json: null } }).why === "unknown", "프로젝트 파일을 못 읽으면 단정하지 않음");
  const c = P({ intent: { model: "opus[1m]", source: "command" } });
  ok(c.act === "write" && c.model === "opus[1m]" && c.basis === "chosen", "★대화 안의 /model 선택(opus[1m])을 기억 — 공용 값(opus)이 아니라(Codex 2회차 f-c818f676)");
  ok(P({ intent: { model: "fable", source: "attributed" } }).model === "fable", "이 창에서 고른 모델 기록도 이 프로젝트 선택");
  const s = P({ intent: { model: "sonnet", source: "settings" } });
  ok(s.act === "write" && s.model === "opus" && s.basis === "current", "선택 기록이 없으면 지금 공용 모델(대화 시작 전 설정 판정은 선택 기록이 아님)");
  ok(P({ globalModel: "" }).why === "unknown", "공용 모델도 없으면 쓰지 않음");
}

console.log("[3] 없을 때만 넣기 — 이미 있는 칸·다른 항목은 그대로");
{
  const base = JSON.stringify({ permissions: { allow: ["Bash"] } }, null, 2) + "\n";
  const m = R.mergeIfAbsent(base, { effort: { key: M55, level: "xhigh" }, model: "opus" });
  const j = JSON.parse(m.text);
  ok(m.ok && m.effort === "written" && m.model === "written" && j.modelSettings[M55].effortLevel === "xhigh" && j.model === "opus" && j.permissions.allow[0] === "Bash", "없으면 넣고 다른 항목(권한)은 보존");
  const crlf = "﻿" + base.replace(/\n/g, "\r\n");
  const mc = R.mergeIfAbsent(crlf, { effort: { key: M55, level: "high" } });
  ok(mc.text.startsWith("﻿") && /\r\n/.test(mc.text) && !/[^\r]\n/.test(mc.text), "원문의 BOM·줄 끝 모양 유지");
  const ex = R.mergeIfAbsent(JSON.stringify({ modelSettings: { [M55 + "[1m]"]: { effortLevel: "medium" } } }), { effort: { key: M55, level: "xhigh" } });
  ok(ex.ok && ex.effort === "skipped-existing" && !ex.changed, "같은 모델의 다른 표기 칸에 값이 있으면 건너뜀");
  ok(R.mergeIfAbsent(JSON.stringify({ effortLevel: "low" }), { effort: { key: M55, level: "xhigh" } }).effort === "skipped-existing", "프로젝트 맨 위 강도가 있으면 건너뜀");
  ok(R.mergeIfAbsent(JSON.stringify({ model: "fable" }), { model: "opus" }).model === "skipped-existing", "모델 값이 있으면 건너뜀");
  ok(R.mergeIfAbsent("{깨짐", { model: "opus" }).ok === false, "못 읽는 파일은 쓰지 않음");
  ok(R.mergeIfAbsent(null, { model: "opus" }).model === "written", "파일이 없으면 새로 만듦");
}

console.log("[4] 실제 쓰기 — 칸마다 쓴 것/있던 것/실패를 나눔(실제로 쓴 칸만 소유)");
{
  const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc_rem_ws_"));
  const okGuard = () => ({ ok: true });
  const ws = mk();
  const r1 = R.applyAutoRemember(ws, { effort: { key: M55, level: "xhigh" }, model: "opus" }, undefined, okGuard);
  const j1 = JSON.parse(fs.readFileSync(E.projectLocalFile(ws), "utf8"));
  ok(r1.ok && r1.effort === "written" && r1.model === "written" && j1.modelSettings[M55].effortLevel === "xhigh", "없으면 씀 — 두 칸 모두 written");
  const r2 = R.applyAutoRemember(ws, { effort: { key: M55, level: "low" }, model: "fable" }, undefined, okGuard);
  ok(r2.ok && r2.effort === "skipped-existing" && r2.model === "skipped-existing" && JSON.parse(fs.readFileSync(E.projectLocalFile(ws), "utf8")).modelSettings[M55].effortLevel === "xhigh", "있으면 그대로 두고 skipped-existing");
  const ws2 = mk();
  let calls = 0;
  const raceReplace = (file, expected, text) => { calls++; if (calls === 1) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ modelSettings: { [M55]: { effortLevel: "medium" } } })); return "changed"; } return E.replaceIfSame(file, expected, text); };
  const r3 = R.applyAutoRemember(ws2, { effort: { key: M55, level: "xhigh" } }, raceReplace, okGuard);
  ok(r3.ok && r3.effort === "skipped-existing" && JSON.parse(fs.readFileSync(E.projectLocalFile(ws2), "utf8")).modelSettings[M55].effortLevel === "medium", "★쓰기 직전에 다른 쪽(사용자·다른 창)이 그 칸을 저장하면 덮지 않고 skipped-existing(Codex 2회차 f-0fee8ff9)");
  const r4 = R.applyAutoRemember(mk(), { model: "opus" }, undefined, () => ({ ok: false, why: "tracked" }));
  ok(!r4.ok && r4.why === "tracked", "git 에 올라간 파일이면 쓰지 않음");
  const ws5 = mk();
  const r5 = R.applyAutoRemember(ws5, { model: "opus" }, () => "failed", okGuard);
  ok(!r5.ok && r5.why === "write-failed" && !fs.existsSync(E.projectLocalFile(ws5)), "쓰기 실패면 실패로 알림(파일 그대로)");
  ok(R.autoPlanSig({ act: "write", key: M55, level: "xhigh" }, { act: "none", why: "protected" }) === "e:" + M55 + "=xhigh|m-", "같은 계획 표식");
  const ws6 = mk();
  const r6 = R.applyAutoRemember(ws6, { effort: { key: M55, level: "xhigh" }, model: "opus" }, undefined, okGuard, (w) => ({ model: w.model }));
  const j6 = JSON.parse(fs.readFileSync(E.projectLocalFile(ws6), "utf8"));
  ok(r6.ok && r6.effort === "skipped-existing" && r6.model === "written" && !j6.modelSettings && j6.model === "opus", "다시 판단해 빠진 칸은 쓰지 않고 skipped-existing(소유 기록 안 됨)");
  const ws7 = mk();
  const r7 = R.applyAutoRemember(ws7, { model: "opus" }, undefined, okGuard, () => ({}));
  ok(r7.ok && r7.model === "skipped-existing" && !fs.existsSync(E.projectLocalFile(ws7)), "다시 판단해 쓸 칸이 없으면 파일을 만들지 않음");
  const relRec = { efforts: [], ts: 1, released: true };
  ok(E.plannedPinRecord(relRec, { efforts: { [M55]: "low" } }, 2).released === true && E.nextPinRecord(relRec, { efforts: { [M55]: "low" } }, { ok: true }, 3).released === true && E.nextPinRecord(relRec, { efforts: { [M55]: "low" } }, { ok: true }, 3).efforts.join() === M55, "풀어 둔 폴더에서 직접 고르면 그 값만 고정하고 풀기 표식은 유지");
  ok(E.nextPinRecord({ efforts: [], ts: 1 }, { efforts: { [M55]: "low" } }, { ok: true }, 3).released === undefined, "표식이 없던 기록에는 생기지 않음");
}

console.log("[5] 확장 연결 — 산출물 함수를 꺼내 실제 실행(이번 사용자 보고 재현: tradegold 에서 바꿔도 코덱드라이버는 그대로)");
{
  const seg = pick(outSrc, "function maybeAutoRememberCc(");
  ok(!!seg, "(전제) 산출물에서 함수 추출");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cc_rem_home_"));
  const settingsFile = path.join(home, "settings.json");
  const pinFile = path.join(home, "cc-project-pin.json");
  const setUser = (e, model) => fs.writeFileSync(settingsFile, JSON.stringify({ model: model || "opus", modelSettings: { [M55]: { effortLevel: e } } }));
  const readRecs = () => { try { return JSON.parse(fs.readFileSync(pinFile, "utf8")).byWorkspace; } catch { return {}; } };
  const atomicWrite = (f, t) => { fs.writeFileSync(f, t); return true; };
  const tried = new Map(), notes = new Map();
  const own = new Set();
  const state = { enabled: true };
  // 칸별 이유 기록(확장의 setCcAutoNote 와 같은 동작)
  const setNote = (m) => (key, cell, why) => { const n = { ...(m.get(key) || {}) }; if (why) n[cell] = why; else delete n[cell]; if (n.effort || n.model) m.set(key, n); else m.delete(key); };
  const body = new Function("ccPinEnabled", "isOwnWorkspaceFolder", "normWs", "readSettingsLayer", "projectLocalFile", "projectSharedFile", "claudeSettingsFile", "autoEffortPlan", "trailMatchesActual", "readCcEffortPickFor", "DRIFT_FRESH_MS", "autoModelPlan", "readClaudeSettingsModel", "autoPlanSig", "applyAutoRemember", "readCcPinRecords", "atomicWrite", "CC_PIN_FILE", "ccAutoTried", "setCcAutoNote", "withCcPinLock", "projectPinGitGuard", `
    let lastDriftSync = 1;
    return ${seg.replace(/^function maybeAutoRememberCc\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\./g, "")};`);
  const run = body(() => state.enabled, (w) => own.has(normWs(w)), normWs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => settingsFile, R.autoEffortPlan, E.trailMatchesActual, () => null, FRESH, R.autoModelPlan, () => JSON.parse(fs.readFileSync(settingsFile, "utf8")).model, R.autoPlanSig, (w, want, rp, g, rc) => R.applyAutoRemember(w, want, undefined, () => ({ ok: true }), rc), readRecs, atomicWrite, pinFile, tried, setNote(notes), (w, fn) => ({ ok: true, result: fn() }), () => ({ ok: true }));
  const scanOf = (effort, change) => { const ts = Date.now() - 60000; return { cmd: null, actual: { model: M55, ts }, trail: { last: { model: M55, effort, ts }, change: change || null } }; };
  const mkProj = () => { const w = fs.mkdtempSync(path.join(os.tmpdir(), "cc_rem_p_")); own.add(normWs(w)); return w; };
  const reopen = (w) => E.reopenEffortFor(M55, { local: E.readSettingsLayer(E.projectLocalFile(w)), project: E.readSettingsLayer(E.projectSharedFile(w)), user: E.readSettingsLayer(settingsFile) });
  setUser("high");
  const codec = mkProj(), trade = mkProj();
  // 코덱드라이버 창: 대화는 xhigh 로 돌고 있음(공용은 high) → 처음 볼 때 xhigh 기억
  run(codec, scanOf("xhigh"), null);
  ok(reopen(codec).level === "xhigh" && reopen(codec).source === "local" && readRecs()[normWs(codec)].efforts.join() === M55 && readRecs()[normWs(codec)].model === true, "★코덱드라이버: 처음 볼 때 쓰던 강도 xhigh·모델을 이 프로젝트에 기억(소유 기록)");
  // tradegold 창에서 사용자가 강도를 low 로 바꿈(공용 값 변경) → 코덱드라이버는 그대로
  setUser("low");
  ok(reopen(codec).level === "xhigh", "★다른 프로젝트에서 공용 값을 바꿔도 코덱드라이버를 다시 열 때 값은 xhigh 그대로(번지지 않음)");
  ok(E.ccEffortDrifts({ trail: scanOf("xhigh").trail, reopen: reopen(codec), pick: null, nowMs: Date.now(), freshMs: FRESH }).length === 0, "★그래서 코덱드라이버 창에 '다시 열면 바뀜' 경고도 생기지 않음");
  // tradegold: 이미 사용자가 고정해 둔 프로젝트(손대지 않음)
  fs.mkdirSync(path.dirname(E.projectLocalFile(trade)), { recursive: true });
  fs.writeFileSync(E.projectLocalFile(trade), JSON.stringify({ modelSettings: { [M55]: { effortLevel: "high" } }, permissions: { allow: ["X"] } }));
  run(trade, scanOf("high"), null);
  const tj = JSON.parse(fs.readFileSync(E.projectLocalFile(trade), "utf8"));
  ok(tj.modelSettings[M55].effortLevel === "high" && tj.model === "opus" && tj.permissions.allow[0] === "X" && readRecs()[normWs(trade)].efforts.length === 0 && readRecs()[normWs(trade)].model === true, "이미 고정된 강도는 그대로 · 비어 있던 모델 칸만 기억하고 그 칸만 소유");
  // 쓰기 직전에 남이 그 강도 칸을 먼저 채움(skipped-existing) → 그 칸은 소유로 기록하지 않음(풀기가 남의 값을 지우지 않게)
  const race = mkProj();
  const runRace = body(() => state.enabled, (w) => own.has(normWs(w)), normWs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => settingsFile, R.autoEffortPlan, E.trailMatchesActual, () => null, FRESH, R.autoModelPlan, () => "opus", R.autoPlanSig, () => ({ ok: true, effort: "skipped-existing", model: "written" }), readRecs, atomicWrite, pinFile, new Map(), setNote(new Map()), (w, fn) => ({ ok: true, result: fn() }), () => ({ ok: true }));
  runRace(race, scanOf("xhigh"), null);
  ok(readRecs()[normWs(race)] && readRecs()[normWs(race)].efforts.length === 0 && readRecs()[normWs(race)].model === true, "★남이 먼저 채운 강도 칸은 소유로 기록하지 않고, 실제로 쓴 모델 칸만 소유");
  // 같은 계획은 다시 시도하지 않음
  const before = fs.readFileSync(E.projectLocalFile(codec), "utf8");
  fs.unlinkSync(E.projectLocalFile(codec));
  run(codec, scanOf("xhigh"), null);
  ok(!fs.existsSync(E.projectLocalFile(codec)), "같은 계획은 이 창에서 한 번만 시도(정기 계산마다 다시 쓰지 않음)");
  fs.writeFileSync(E.projectLocalFile(codec), before);
  // 이 창 폴더가 아니면·기능을 끄면 쓰지 않음
  const other = fs.mkdtempSync(path.join(os.tmpdir(), "cc_rem_o_"));
  run(other, scanOf("xhigh"), null);
  ok(!fs.existsSync(E.projectLocalFile(other)), "이 창 자신의 작업 폴더가 아니면 쓰지 않음(대시보드가 다른 폴더를 보여 줘도)");
  state.enabled = false;
  const off = mkProj();
  run(off, scanOf("xhigh"), null);
  ok(!fs.existsSync(E.projectLocalFile(off)), "프로젝트별 고정을 끄면 기억도 안 함");
  state.enabled = true;
  // max · 대화 없음 → 이유를 남김
  const mx = mkProj();
  run(mx, { cmd: null, actual: null, trail: { last: null, change: null } }, null);
  ok((notes.get(normWs(mx)) || {}).effort === "no-answer" && !fs.existsSync(E.projectLocalFile(mx)), "대화 답이 없으면 쓰지 않고 '아직 기억 전' 이유를 남김");
  const mx2 = mkProj();
  run(mx2, scanOf("max"), { model: "opus", source: "command" });
  const mj = JSON.parse(fs.readFileSync(E.projectLocalFile(mx2), "utf8"));
  ok((notes.get(normWs(mx2)) || {}).effort === "max" && !mj.modelSettings && mj.model === "opus" && readRecs()[normWs(mx2)].efforts.length === 0, "max 면 강도는 기억 못 함(이유 남김) · 모델은 기억");
  // ★풀기 뒤에는 다시 적지 않음(구현 검증 1회차 f-77b616e1): 직접 고정(모델 opus·강도 high) → 풀기 → 다음 계산
  const un = mkProj();
  fs.mkdirSync(path.dirname(E.projectLocalFile(un)), { recursive: true });
  fs.writeFileSync(E.projectLocalFile(un), JSON.stringify({ model: "opus", modelSettings: { [M55]: { effortLevel: "high" } } }));
  const recsU = readRecs(); recsU[normWs(un)] = { efforts: [M55], model: true, ts: 1 }; fs.writeFileSync(pinFile, JSON.stringify({ byWorkspace: recsU }));
  const cleared = E.clearProjectPin(un, recsU[normWs(un)]);
  const recsU2 = readRecs(); recsU2[normWs(un)] = { efforts: [], ts: Date.now(), released: true }; fs.writeFileSync(pinFile, JSON.stringify({ byWorkspace: recsU2 })); // unpinCcProject 와 같은 기록
  run(un, scanOf("high"), { model: "opus", source: "command" });
  const uj = JSON.parse(fs.readFileSync(E.projectLocalFile(un), "utf8"));
  ok(cleared.ok && !uj.model && !uj.modelSettings && readRecs()[normWs(un)].released === true && readRecs()[normWs(un)].efforts.length === 0, "★풀어 둔 폴더는 다음 계산이 다시 적지 않음(풀기 표식 유지)");
  // ★판단 뒤 git 확인 중에 공유 프로젝트 파일(.claude/settings.json)에 사용자가 값을 넣으면 쓰지 않음(f-6ea9f454)
  const sh = mkProj();
  const runSh = body(() => state.enabled, (w) => own.has(normWs(w)), normWs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => settingsFile, R.autoEffortPlan, E.trailMatchesActual, () => null, FRESH, R.autoModelPlan, () => "opus", R.autoPlanSig,
    (w, want, rp, g, rc) => R.applyAutoRemember(w, want, undefined, (w2) => { fs.mkdirSync(path.dirname(E.projectSharedFile(w2)), { recursive: true }); fs.writeFileSync(E.projectSharedFile(w2), JSON.stringify({ model: "fable", modelSettings: { [M55]: { effortLevel: "medium" } } })); return { ok: true }; }, rc),
    readRecs, atomicWrite, pinFile, new Map(), setNote(new Map()), (w, fn) => ({ ok: true, result: fn() }), () => ({ ok: true }));
  runSh(sh, scanOf("xhigh"), null);
  ok(!fs.existsSync(E.projectLocalFile(sh)) && E.reopenEffortFor(M55, { local: E.readSettingsLayer(E.projectLocalFile(sh)), project: E.readSettingsLayer(E.projectSharedFile(sh)), user: E.readSettingsLayer(settingsFile) }).level === "medium" && !readRecs()[normWs(sh)], "★쓰기 직전에 다시 판단 — 그사이 생긴 공유 설정(fable·medium)을 로컬 값으로 가리지 않음 · 소유 기록 없음");
  // ★같은 폴더를 연 다른 창이 git 확인 중에 '풀기'를 끝냄 → 다시 판단이 풀기 표식을 보고 쓰지 않음(구현 검증 2회차 f-77b616e1)
  const rel1 = mkProj();
  const markReleased = (w) => { const r = readRecs(); r[normWs(w)] = { efforts: [], ts: Date.now(), released: true }; fs.writeFileSync(pinFile, JSON.stringify({ byWorkspace: r })); };
  const runRel1 = body(() => state.enabled, (w) => own.has(normWs(w)), normWs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => settingsFile, R.autoEffortPlan, E.trailMatchesActual, () => null, FRESH, R.autoModelPlan, () => "opus", R.autoPlanSig,
    (w, want, rp, g, rc) => R.applyAutoRemember(w, want, undefined, (w2) => { markReleased(w2); return { ok: true }; }, rc), readRecs, atomicWrite, pinFile, new Map(), setNote(new Map()), (w, fn) => ({ ok: true, result: fn() }), () => ({ ok: true }));
  runRel1(rel1, scanOf("xhigh"), null);
  ok(!fs.existsSync(E.projectLocalFile(rel1)) && readRecs()[normWs(rel1)].released === true, "★쓰는 도중 다른 창에서 풀기를 끝내면 쓰지 않음(풀기 효력 유지)");
  // ★고정 기록 잠금을 다른 창(살아 있는 프로그램)이 쥐고 있으면 쓰지 않고, 시도 표식도 남기지 않아 다음 계산 때 다시 — 잠금이 풀리면 씀(구현 검증 f-e21a089d 근본 처리)
  const lockT = mkProj(); const lockState = { busy: true };
  const runLock = body(() => state.enabled, (w) => own.has(normWs(w)), normWs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => settingsFile, R.autoEffortPlan, E.trailMatchesActual, () => null, FRESH, R.autoModelPlan, () => "opus", R.autoPlanSig, (w, want, rp, g, rc) => R.applyAutoRemember(w, want, undefined, g, rc), readRecs, atomicWrite, pinFile, new Map(), setNote(new Map()), (w, fn) => (lockState.busy ? { ok: false } : { ok: true, result: fn() }), () => ({ ok: true }));
  runLock(lockT, scanOf("xhigh"), null);
  ok(!fs.existsSync(E.projectLocalFile(lockT)) && !readRecs()[normWs(lockT)], "★잠금을 못 잡으면 쓰지 않음(소유 기록도 없음)");
  lockState.busy = false;
  runLock(lockT, scanOf("xhigh"), null);
  ok(JSON.parse(fs.readFileSync(E.projectLocalFile(lockT), "utf8")).modelSettings[M55].effortLevel === "xhigh" && readRecs()[normWs(lockT)].efforts.join() === M55, "★잠금이 풀린 다음 계산에서 씀(앞 실패가 시도 표식을 남기지 않음)");
  // ★칸별 이유: 답이 8일 지났으면 강도는 못 기억(이유 stale) · 모델은 기억 — 모델이 있어도 강도 이유가 남음(f-677f0cac)
  const st = mkProj(); const notesSt = new Map();
  const runSt = body(() => state.enabled, (w) => own.has(normWs(w)), normWs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => settingsFile, R.autoEffortPlan, E.trailMatchesActual, () => null, FRESH, R.autoModelPlan, () => "opus", R.autoPlanSig, (w, want, rp, g, rc) => R.applyAutoRemember(w, want, undefined, () => ({ ok: true }), rc), readRecs, atomicWrite, pinFile, new Map(), setNote(notesSt), (w, fn) => ({ ok: true, result: fn() }), () => ({ ok: true }));
  const old = Date.now() - 8 * DAY;
  runSt(st, { cmd: null, actual: { model: M55, ts: old }, trail: { last: { model: M55, effort: "xhigh", ts: old }, change: null } }, null);
  ok((notesSt.get(normWs(st)) || {}).effort === "stale" && JSON.parse(fs.readFileSync(E.projectLocalFile(st), "utf8")).model === "opus", "모델은 기억하고 강도 이유(오래된 답)는 따로 남음");
  // ★자동 기억이 소유 기록을 고쳐도 직접 선택의 '고른 시각'은 그대로 넘김(f-6d10e2a8 — 지우면 대기 중인 옛 선택이 늦은 선택을 덮음)
  const pk = mkProj();
  const recsP = readRecs(); recsP[normWs(pk)] = { efforts: [], ts: 1, picks: { "e:claude-fable-5-1": 12345 } }; fs.writeFileSync(pinFile, JSON.stringify({ byWorkspace: recsP }));
  run(pk, scanOf("xhigh"), null);
  const rp = readRecs()[normWs(pk)];
  ok(rp.efforts.join() === M55 && rp.picks && rp.picks["e:claude-fable-5-1"] === 12345 && !rp.picks["e:" + M55], "★자동 기억은 고른 시각을 남기지 않고, 있던 시각은 그대로 넘김");
}

console.log("[6] 배선·문서");
{
  const sync = pick(ext, "function syncBrainDriftFor(");
  const iAuto = sync.indexOf("maybeAutoRememberCc(ws, scan, intent)"), iIntent = sync.indexOf("const intent = resolveCcIntent("), iEff = sync.indexOf("ccEffort = ccEffortDrifts(");
  ok(iIntent > 0 && iAuto > iIntent && iEff > iAuto, "경고 계산 자리: 의도 판정 뒤 · 강도 경고 계산 앞에서 기억(적었으면 경고가 새 값을 읽음)");
  const fs0 = ext.indexOf("function maybeAutoRememberCc(");
  const fn = fs0 < 0 ? "" : ext.slice(fs0, ext.indexOf("\n}\n", fs0)); // 머리의 형식 표기 중괄호 때문에 짝 맞추기 대신 함수 끝 줄까지
  ok(/if \(!ccPinEnabled\(\) \|\| !isOwnWorkspaceFolder\(ws\)\) return;/.test(fn) && fn.indexOf("applyAutoRemember(ws, want)") < fn.indexOf("atomicWrite(CC_PIN_FILE"), "끄면 안 함 · 자기 폴더만 · 파일을 먼저 쓰고 소유 기록은 그 뒤");
  ok(/if \(res\.effort === "written" \|\| res\.model === "written"\) \{/.test(fn) && /if \(res\.effort === "written" && want\.effort\) efforts\.add\(want\.effort\.key\);/.test(fn), "있던 칸(남의 값)은 소유로 기록하지 않음 · 실제로 쓴 칸만");
  ok(/if \(!lk\.ok \|\| !lk\.result\) return "busy";\n    if \(lk\.result === "stale"\) return "stale";\n    if \(lk\.result\.ok\) noteCcPinned\(ch\);/.test(ext), "이 창에서 고른 값을 옮겨 적으면 상태 표시줄 안내(무반응 해소) · 버린 옛 선택은 안내 없음");
  ok(/if \(pinD\.note\) pinRo\.appendChild\(document\.createTextNode\(" · " \+ pinD\.note\)\);/.test(ext) && /note: string \};/.test(ext), "대시보드 고정 줄에 아직 기억 못 한 이유");
  ok(/const at = Date\.now\(\);\n    recs\[normWs\(ws\)\] = \{ efforts: \[\], ts: at, released: true, picks: \{ "\*": at \} \};/.test(ext) && /if \(rec0 && rec0\.released\) return;/.test(fn) && /const lk = withCcPinLock\(ws, \(\) => \{\n    if \(released\(\)\) return null;/.test(fn), "풀기 뒤 표식을 남기고 자동 기억은 그 폴더를 건너뜀 · 잠금 안에서 풀어 둠을 다시 확인한 뒤에만 씀");
  ok(/const g0 = projectPinGitGuard\(ws\);[^\n]*\n[\s\S]{0,200}const lk = withCcPinLock\(ws, /.test(fn) && /if \(!lk\.ok\) return;[^\n]*\n  ccAutoTried\.set\(key, sig\);/.test(fn) && !/undoAutoRemember/.test(ext), "git 확인은 잠금 밖 · 잠금을 못 잡으면 다시 시도 · 쓴 뒤 되돌리기 없음");
  const pinFn = ext.slice(ext.indexOf("function maybePinClaudeChoice("), ext.indexOf("const ccAutoTried = new Map")); // 직접 고정 함수만(뒤의 자동 기억 함수 제외)
  const unpinFn = ext.slice(ext.indexOf("function unpinCcProject("), ext.indexOf("function scanCcTranscript("));
  ok(/const lk = withCcPinLock\(w, \(\) => \{/.test(pinFn) && /applyProjectPin\(w, ch, undefined, \(\) => g0\)/.test(pinFn) && /if \(pinNow\(ws, change, mtime\) === "busy"\) \{ pendingCcPin = \{ ws, change, ts: nowMs, choiceTs: mtime \}; return false; \}/.test(pinFn) && /const lk = withCcPinLock\(ws, \(\) => \{/.test(unpinFn) && /MRl\.withReclaimableLock\(CC_PIN_FILE \+ "\.lock", fn, ws, /.test(ext), "직접 고정·풀기·자동 기억이 같은 고정 기록 잠금(끝난 프로그램의 잠금은 스스로 풂) 아래 한 줄로");
  ok(/applyAutoRemember\(ws, want, undefined, \(\) => g0, recheck\)/.test(fn) && /const l2 = readLayers\(\), e2 = planE\(l2\), m2 = planM\(l2\);/.test(fn), "쓰기 직전마다 세 층을 다시 읽어 계획을 다시 세움");
  ok(/if \(!ccT\) \{ try \{ noteCcNoConversation\(ws\); \} catch/.test(sync), "대화 기록이 없는 폴더도 '대화하면 기억' 이유");
  ok(/!Object\.keys\(p\.efforts\)\.length \? tE\("이 프로젝트에서 Claude 와 대화하면 그때 강도를 기억해요"/.test(ext) && /const note = relNote \? relNote : \[eNote, mNote\]\.filter\(Boolean\)\.join\(" · "\);/.test(ext), "강도·모델 이유를 따로 · 강도 이유는 모델 칸과 무관 · 풀어 둔 프로젝트는 자동 기억 이유를 섞지 않음");
  ok(/function noteCcNoConversation\(ws: string\): void \{\n  if \(!ccPinEnabled\(\) \|\| !isOwnWorkspaceFolder\(ws\)\) return;\n  const r = readCcPinRecords\(\)\[normWs\(ws\)\];\n  if \(r && r\.released\) return;/.test(ext) && /if \(released\(\)\) return \{\};/.test(fn), "풀어 둔 폴더엔 '대화하면 기억' 이유를 안 남김 · 다시 판단이 풀기 표식을 봄");
  const dec = fs.readFileSync(path.join(ROOT, "docs", "DECISIONS.md"), "utf8");
  ok(/## D-2026-11-11-cc-remember/.test(dec) && /e146e93ba7ecd332/.test(dec), "결정 기록");
  ok(/처음 볼 때/.test(fs.readFileSync(path.join(ROOT, "README.md"), "utf8")) && /remember/i.test(fs.readFileSync(path.join(ROOT, "docs", "README.en.md"), "utf8")) && /처음 볼 때/.test(fs.readFileSync(path.join(ROOT, "PRIVACY.md"), "utf8")), "README(한·영)·PRIVACY 에 자동 기록을 밝힘");
}

console.log("[7] 고정 기록 잠금 — 진짜 잠금 모듈로(살아 있는 프로그램이 쥐면 물러남 · 끝난 프로그램이 남긴 잠금은 풀고 이어감)");
{
  const lockHome = fs.mkdtempSync(path.join(os.tmpdir(), "cc_rem_lock_"));
  process.env.CODEX_BRIDGE_HOME = lockHome; // 회수 기록(정보 한 줄)이 실제 사용자 폴더에 남지 않게 — 잠금 모듈을 처음 부르기 전에
  const segL = pick(outSrc, "function withCcPinLock(");
  ok(!!segL, "(전제) 산출물에서 잠금 함수 추출");
  const pinF = path.join(lockHome, "cc-project-pin.json");
  const withLock = new Function("require", "path", "BRIDGE_DIR", "CC_PIN_FILE", "return " + segL.replace(/^function withCcPinLock\(/, "function ("))(require, path, path.join(ROOT, "bridge"), pinF);
  let ran = 0;
  const r1 = withLock("D:/proj", () => { ran++; return 7; });
  ok(r1.ok && r1.result === 7 && ran === 1 && !fs.existsSync(pinF + ".lock"), "잠금을 잡고 실행한 뒤 풀어 둠");
  fs.writeFileSync(pinF + ".lock", process.pid + "-livexx"); // 살아 있는 프로그램(이 시험 자신)이 쥔 잠금
  const t0 = Date.now();
  const r2 = withLock("D:/proj", () => { ran++; return 8; });
  ok(!r2.ok && ran === 1 && Date.now() - t0 < 5000 && fs.readFileSync(pinF + ".lock", "utf8") === process.pid + "-livexx", "★살아 있는 프로그램이 쥔 잠금이면 실행하지 않고 물러남(잠금도 건드리지 않음 · 몇 초 안)");
  fs.writeFileSync(pinF + ".lock", "2147483646-deadxx"); // 끝난 프로그램이 남긴 잠금
  const r3 = withLock("D:/proj", () => { ran++; return 9; });
  ok(r3.ok && r3.result === 9 && ran === 2 && !fs.existsSync(pinF + ".lock") && fs.readdirSync(lockHome).some((n) => n.startsWith("cc-project-pin.json.lock.quarantined.")), "★끝난 프로그램이 남긴 잠금은 지우지 않고 옆으로 옮긴 뒤 이어서 실행");
}

console.log("[8] 직접 선택·풀기의 순서 — 늦게 옮겨지는 옛 선택이 더 늦은 선택·풀기를 덮지 않음(구현 검증 f-6d10e2a8)");
{
  const chE = { efforts: { [M55]: "xhigh" } }, chF = { efforts: { "claude-fable-5-1": "low" } }, chM = { model: "fable", efforts: {} };
  ok(R.pickCells(chE).join() === "e:" + M55 && R.pickCells(chM).join() === "model", "칸 이름: 강도는 e:<모델 키> · 모델은 model");
  ok(!R.isStalePick(undefined, chE, 100) && !R.isStalePick({ efforts: [], ts: 1 }, chE, 100), "기록·시각이 없으면 막지 않음(옛 기록 그대로 동작)");
  ok(R.isStalePick({ efforts: [], ts: 1, picks: { ["e:" + M55]: 200 } }, chE, 100), "★같은 칸에 더 늦게 고른 값이 있으면 옛 선택");
  ok(!R.isStalePick({ efforts: [], ts: 1, picks: { ["e:" + M55]: 100 } }, chE, 100) && !R.isStalePick({ efforts: [], ts: 1, picks: { ["e:" + M55]: 50 } }, chE, 100), "같은 시각·더 이른 시각이면 옮김");
  ok(!R.isStalePick({ efforts: [], ts: 1, picks: { "e:claude-fable-5-1": 200, model: 300 } }, chE, 100), "★다른 칸의 늦은 선택은 막지 않음");
  ok(R.isStalePick({ efforts: [], ts: 1, released: true, picks: { "*": 200 } }, chE, 100) && R.isStalePick({ efforts: [], ts: 1, picks: { "*": 200 } }, chM, 150), "★더 늦은 풀기('*')는 모든 칸의 옛 선택을 막음");
  ok(!R.isStalePick({ efforts: [], ts: 1, released: true, picks: { "*": 200 } }, chE, 300), "풀기 뒤에 고른 값은 옮김");
  const s1 = R.stampPick({ efforts: [M55], ts: 1, picks: { "*": 50, "e:claude-fable-5-1": 70 } }, chE, 100);
  ok(s1.picks["e:" + M55] === 100 && s1.picks["*"] === 50 && s1.picks["e:claude-fable-5-1"] === 70 && s1.efforts.join() === M55, "고른 시각을 그 칸에만 남기고 다른 칸·풀기 시각은 그대로");
  ok(R.stampPick({ efforts: [], ts: 1, picks: { ["e:" + M55]: 300 } }, chE, 100).picks["e:" + M55] === 300, "더 이른 시각으로 되돌리지 않음");
  ok(R.stampPick({ efforts: [], ts: 1 }, chE, NaN).picks === undefined && !R.isStalePick({ efforts: [], ts: 1, picks: { ["e:" + M55]: 1 } }, chE, NaN), "시각을 모르면 남기지도 막지도 않음");
  const prevRec = { efforts: ["claude-fable-5-1"], ts: 1, released: true, picks: { "*": 40, "e:claude-fable-5-1": 60 } };
  const pl = E.plannedPinRecord(prevRec, chE, 2), nx = E.nextPinRecord(prevRec, chE, { ok: true }, 3), nxF = E.nextPinRecord(prevRec, chE, { ok: false, why: "tracked" }, 4);
  ok(pl.picks["*"] === 40 && pl.picks["e:claude-fable-5-1"] === 60 && nx.picks["*"] === 40 && nx.picks["e:claude-fable-5-1"] === 60 && nxF.picks["*"] === 40, "★직접 고정의 계획·다음 기록이 앞 시각(다른 칸·풀기)을 그대로 넘김(성공·실패 모두)");
  ok(pl.picks !== prevRec.picks && nx.picks !== prevRec.picks, "앞 기록의 시각 묶음을 그대로 공유하지 않음(복사)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
