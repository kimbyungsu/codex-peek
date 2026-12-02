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
  ok(/if \(!lk\.ok \|\| !lk\.result\) return "busy";\n    if \(lk\.result === "stale"\) return "stale";\n    if \(lk\.result\.ok\) noteCcPinned\(ch, from\);/.test(ext), "이 창에서 고른 값을 옮겨 적으면 상태 표시줄 안내(무반응 해소) · 버린 옛 선택은 안내 없음");
  ok(/if \(pinD\.note\) pinRo\.appendChild\(document\.createTextNode\(" · " \+ pinD\.note\)\);/.test(ext) && /note: string \};/.test(ext), "대시보드 고정 줄에 아직 기억 못 한 이유");
  ok(/const at = Date\.now\(\);\n    recs\[normWs\(ws\)\] = \{ efforts: \[\], ts: at, released: true, picks: \{ "\*": at \} \};/.test(ext) && /if \(rec0 && rec0\.released\) return;/.test(fn) && /const lk = withCcPinLock\(ws, \(\) => \{\n    if \(released\(\)\) return null;/.test(fn), "풀기 뒤 표식을 남기고 자동 기억은 그 폴더를 건너뜀 · 잠금 안에서 풀어 둠을 다시 확인한 뒤에만 씀");
  ok(/const g0 = projectPinGitGuard\(ws\);[^\n]*\n[\s\S]{0,200}const lk = withCcPinLock\(ws, /.test(fn) && /if \(!lk\.ok\) return;[^\n]*\n  ccAutoTried\.set\(key, sig\);/.test(fn) && !/undoAutoRemember/.test(ext), "git 확인은 잠금 밖 · 잠금을 못 잡으면 다시 시도 · 쓴 뒤 되돌리기 없음");
  const pinFn = ext.slice(ext.indexOf("function maybePinClaudeChoice("), ext.indexOf("const ccAutoTried = new Map")); // 직접 고정 함수만(뒤의 자동 기억 함수 제외)
  const unpinFn = ext.slice(ext.indexOf("function unpinCcProject("), ext.indexOf("function scanCcTranscript("));
  ok(/const lk = withCcPinLock\(w, \(\) => \{/.test(pinFn) && /applyProjectPin\(w, ch, undefined, \(\) => g0\)/.test(pinFn) && /if \(pinNow\(ws, change, mtime, from\) === "busy"\) \{ pendingCcPin = \{ ws, change, ts: nowMs, choiceTs: mtime, from \}; return false; \}/.test(pinFn) && /const lk = withCcPinLock\(ws, \(\) => \{/.test(unpinFn) && /MRl\.withReclaimableLock\(CC_PIN_FILE \+ "\.lock", fn, ws, /.test(ext), "직접 고정·풀기·자동 기억이 같은 고정 기록 잠금(끝난 프로그램의 잠금은 스스로 풂) 아래 한 줄로");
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

console.log("[9] 프로젝트 값이 마지막 답을 따라간다 — 사용자 실보고 2026-12-03(코덱드라이버: 마지막은 xhigh 였는데 다시 여니 medium · xhigh 를 다시 골라도 저장되지 않음)");
{
  const F52 = "claude-fable-5-2";
  const BI = require(path.join(ROOT, "out", "brain-intent.js"));
  const loc = (json) => ({ state: "read", json });
  const T0 = NOW - 3600000; // 한 시간 전
  // 마지막 답(ts)과 그 답이 속한 차례가 시작된 때(turnAt = 그 답 앞의 사람 말 시각)
  const tr = (effort, ts, turnAt, model) => ({ last: { model: model || F52, effort, ts }, change: null, ...(turnAt === undefined ? {} : { turnAt, promptAt: turnAt }) });
  const layers = (localJson, userEffort) => ({ local: localJson ? loc(localJson) : absent, project: absent, user: loc({ modelSettings: { [F52]: { effortLevel: userEffort || "xhigh" } } }) });
  const TURN = T0 + 299000, ANS = T0 + 300000; // 말을 보낸 때 · 그 답이 온 때
  const FE = (o) => R.followEffortPlan({ trail: tr("xhigh", ANS, TURN), actualMatches: true, layers: layers({ modelSettings: { [F52]: { effortLevel: "medium" } } }), lastWriteMs: T0 + 120000, nowMs: NOW, freshMs: FRESH, openedAtMs: T0, ...o });
  const w = FE({});
  ok(w.act === "write" && w.key === F52 && w.level === "xhigh" && w.from === "medium", "★프로젝트 값(medium)이 적힌 뒤에 시작된 차례가 xhigh 로 답했으면 xhigh 로 고침");
  ok(FE({ lastWriteMs: 0 }).act === "write" && FE({ lastWriteMs: 0, trail: tr("xhigh", ANS) }).act === "write", "언제 적혔는지 기록이 없는 옛 값은 견줄 것이 없어 그대로 고침(이번 코덱드라이버의 medium 이 그 경우 · 차례 시작을 몰라도)");
  ok(FE({ lastWriteMs: TURN + 1 }).why === "held", "★그 칸이 적히기 전에 시작된 차례의 답이면 손대지 않음 — 방금 고른 값: 고르기 전에 보낸 말의 답은 늦게 와도 옛 값이다(구현 검증 2회차)");
  ok(FE({ lastWriteMs: ANS + 1 }).why === "held" && FE({ lastWriteMs: TURN }).why === "held" && FE({ lastWriteMs: TURN - 1 }).act === "write", "경계: 답이 온 뒤에 적힌 값 · 말을 보낸 바로 그 순간에 적힌 값은 지키고, 적힌 뒤에 보낸 말의 답만 따른다");
  ok(FE({ trail: tr("xhigh", ANS) }).why === "held" && FE({ lastWriteMs: NaN }).why === "held", "★적힌 때는 아는데 차례가 언제 시작됐는지 모르면(읽은 범위에 그 사람 말이 없음) 손대지 않음 · 적힌 때를 읽지 못해도 손대지 않음");
  ok(FE({ openedAtMs: ANS + 1 }).why === "before-open", "★이 창이 켜지기 전의 답으로는 고치지 않음(창이 저장된 값으로 열렸을 수 있다 — 알리기만)");
  ok(FE({ layers: layers({ modelSettings: { [F52]: { effortLevel: "xhigh" } } }) }).why === "same", "값이 같으면 할 일 없음");
  ok(FE({ layers: layers(null) }).why === "user-layer", "프로젝트 값이 아직 없으면 '처음 볼 때 기억'의 몫");
  ok(FE({ trail: tr("max", ANS, TURN) }).why === "max", "저장할 수 없는 값(max)은 따라가지 않음");
  ok(FE({ actualMatches: false }).why === "no-answer" && FE({ trail: { last: null, change: null } }).why === "no-answer", "강도 기록이 최신 답의 것이 아니거나 답이 없으면 손대지 않음");
  ok(FE({ trail: tr("xhigh", NOW - 8 * DAY, NOW - 8 * DAY - 1000), openedAtMs: 0 }).why === "stale", "7일 넘은 답으로는 고치지 않음");
  ok(FE({ envValue: "high" }).why === "unknown" && FE({ layers: { ...layers({ modelSettings: { [F52]: { effortLevel: "medium" } }, maxEffortLevel: "high" }) } }).why === "unknown", "환경 변수·강도 상한이 있으면 손대지 않음");
  ok(FE({ layers: { local: absent, project: loc({ effortLevel: "medium" }), user: loc({}) } }).act === "write", "공유 프로젝트 파일의 값과 달라도 따라감(프로젝트 전용 파일에 적어 그 값을 이긴다)");
  // 꼬리표만 다른 칸이 둘 — 어느 칸이 이 대화의 것인지 모르므로 손대지 않는다(구현 검증 2회차: 기본 이름으로 답했는데 따로 저장한 [1m] 칸을 덮었다)
  const two = (a, b) => layers({ modelSettings: { [F52 + "[1m]"]: { effortLevel: a }, [F52]: { effortLevel: b } } });
  ok(FE({ layers: two("low", "xhigh") }).why === "unknown" && FE({ layers: two("low", "medium") }).why === "unknown" && FE({ layers: two("xhigh", "low") }).why === "same", "★프로젝트 전용 파일에 그 모델의 칸이 꼬리표만 달리 둘 이상이면 쓰지 않음(따로 저장한 칸을 지우지 않는다)");
  ok(FE({ layers: layers({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "medium" } } }) }).act === "write", "칸이 하나면 꼬리표가 붙은 이름이어도 고침");
  const split = { local: loc({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "low" } } }), project: loc({ modelSettings: { [F52]: { effortLevel: "xhigh" } } }), user: loc({}) };
  ok(FE({ layers: split }).why === "unknown" && FE({ layers: { local: split.project, project: split.local, user: loc({}) } }).why === "same", "★두 칸이 전용 파일과 공유 파일에 나뉘어 있어도 쓰지 않음(구현 검증 3회차: 전용 [1m]=low · 공유 기본=xhigh 에서 기본 이름의 답으로 전용 [1m] 칸을 덮었다)");
  ok(FE({ layers: { local: loc({ modelSettings: { [F52]: { effortLevel: "medium" } } }), project: loc({ modelSettings: { [F52]: { effortLevel: "low" } } }), user: loc({}) } }).act === "write", "두 파일에 같은 이름의 칸이 있는 것은 한 칸으로 봄(전용 파일의 값을 고친다)");
  // 모델
  const FM = (o) => R.followModelPlan({ trail: tr("xhigh", ANS, TURN, F52), actualMatches: true, local: loc({ model: "opus" }), project: absent, lastWriteMs: 0, familyOf: BI.modelFamily, nowMs: NOW, freshMs: FRESH, openedAtMs: T0, ...o });
  const wm = FM({});
  ok(wm.act === "write" && wm.model === F52 && wm.from === "opus", "★프로젝트 모델 값(opus)과 다른 모델(Fable 5.2)로 답하고 있으면 그 모델로 고침(새 대화도 같은 모델로 시작)");
  ok(FM({ local: loc({ model: "fable" }) }).why === "same" && FM({ local: loc({ model: F52 }) }).why === "same" && FM({ local: loc({ model: F52 + "[1m]" }) }).why === "same", "같은 모델(별칭 · 정식 이름 · 꼬리표만 다름)이면 손대지 않음");
  ok(FM({ local: loc({ model: "claude-fable-5-1" }) }).act === "write", "정식 이름끼리 판이 다르면 고침");
  ok(FM({ local: loc({ model: "mystery" }) }).why === "unknown", "이름으로 계열을 알 수 없으면 손대지 않음");
  ok(FM({ lastWriteMs: TURN + 1 }).why === "held" && FM({ lastWriteMs: TURN - 1 }).act === "write" && FM({ lastWriteMs: TURN - 1, trail: tr("xhigh", ANS, undefined, F52) }).why === "held" && FM({ openedAtMs: ANS + 1 }).why === "before-open", "모델도 같은 규칙: 적힌 뒤에 시작된 차례의 답만 따름 · 차례 시작을 모르면 손대지 않음 · 창이 켜지기 전의 답으로는 고치지 않음");
  ok(FM({ local: absent }).why === "user-layer" && FM({ local: { state: "unreadable", json: null } }).why === "unknown" && FM({ actualMatches: false }).why === "no-answer", "프로젝트 모델 값이 없음 · 못 읽음 · 답 없음");
  ok(FM({ project: { state: "unreadable", json: null } }).why === "unknown" && FM({ local: absent, project: { state: "unreadable", json: null } }).why === "unknown", "★프로젝트 설정 두 파일 가운데 하나라도 읽지 못하면 모델을 고치지 않음 — 앞 파일에서 값을 찾았어도(구현 검증 2회차)");
  // 쓰지 못한 계획을 언제 다시 해 보나
  ok(R.followRetryDue(undefined, "a", 1000, 60000) === true && R.followRetryDue({ sig: "a", at: 1000 }, "a", 1000 + 59999, 60000) === false && R.followRetryDue({ sig: "a", at: 1000 }, "a", 1000 + 60000, 60000) === true && R.followRetryDue({ sig: "a", at: 1000 }, "b", 1001, 60000) === true, "쓰지 못한 계획은 1분 안에는 되풀이하지 않고 그 뒤 다시 · 다른 계획이면 바로");
  // 칸이 적힌 때
  const rec = { efforts: [F52], ts: 1, picks: { ["e:" + F52]: 500, model: 300, "e:claude-opus-5-5": 900 }, auto: { ["e:" + F52 + "[1m]"]: 700, model: 100 } };
  ok(R.lastWriteFor(rec, { effortOf: F52 }) === 700 && R.lastWriteFor(rec, "model") === 300 && R.lastWriteFor(rec, { effortOf: "claude-opus-5-5" }) === 900, "★칸이 마지막으로 적힌 때 = 직접 고른 시각과 스스로 적은 시각 가운데 늦은 쪽(꼬리표만 다른 칸은 같은 모델)");
  ok(R.lastWriteFor(undefined, "model") === 0 && R.lastWriteFor({ efforts: [], ts: 9 }, { effortOf: F52 }) === 0, "기록이 없으면 0(언제 적혔는지 모르는 옛 값)");
  const st = R.stampAuto({ efforts: [F52], ts: 1, picks: { ["e:" + F52]: 500 }, auto: { model: 100 } }, { model: F52, efforts: { [F52]: "xhigh", "claude-opus-5-5": null } }, 800);
  ok(st.auto["e:" + F52] === 800 && st.auto.model === 800 && st.auto["e:claude-opus-5-5"] === undefined && st.picks["e:" + F52] === 500, "스스로 적은 칸에만 적은 때를 남김(직접 고른 시각은 그대로 · 지운 칸은 남기지 않음)");
  const kept = E.plannedPinRecord({ efforts: [F52], ts: 1, auto: { model: 100 } }, { efforts: { [F52]: "high" } }, 2), kept2 = E.nextPinRecord({ efforts: [F52], ts: 1, auto: { model: 100 } }, { efforts: { [F52]: "high" } }, { ok: true }, 3);
  ok(kept.auto.model === 100 && kept2.auto.model === 100, "직접 고정의 계획·다음 기록이 스스로 적은 때를 지우지 않음");
  // 어느 칸에 쓰는가
  const chg = R.followChange(w, wm, loc({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "medium" } } }));
  ok(chg.efforts[F52 + "[1m]"] === "xhigh" && chg.model === F52 && Object.keys(chg.efforts).length === 1, "★강도는 프로젝트 전용 파일에 이미 있는 그 모델의 칸 이름 그대로 고침(다시 열 때 읽히는 바로 그 칸)");
  ok(R.followChange(w, { act: "none", why: "same" }, absent).efforts[F52] === "xhigh" && R.followChange({ act: "none", why: "same" }, { act: "none", why: "same" }, absent) === null, "그 칸이 없으면 정식 이름 칸 · 할 일이 없으면 없음");
  const viaShared = R.followChange(w, { act: "none", why: "same" }, absent, loc({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "medium" } } }));
  ok(viaShared.efforts[F52 + "[1m]"] === "xhigh" && Object.keys(viaShared.efforts).length === 1 && R.followChange(w, { act: "none", why: "same" }, loc({ modelSettings: { [F52]: { effortLevel: "medium" } } }), loc({ modelSettings: { [F52]: { effortLevel: "low" } } })).efforts[F52] === "xhigh", "★전용 파일에 그 칸이 없고 공유 파일에만 있으면 공유 파일의 칸 이름 그대로 전용 파일에 적음(이름이 둘이 되어 다음 고침을 막지 않게 — 구현 검증 4회차) · 두 파일에 같은 이름이면 그 이름");

  // ── 끝까지 재현: 사용자가 겪은 순서 그대로(실제 대화 기록 판독 → 처음 기억 → 다시 고름 → 따라가기 → 다시 열 때 값) ──
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "cc_follow_"));
  const file = E.projectLocalFile(ws);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" } } }, null, 2));
  const userL = loc({ model: F52, modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "xhigh" } } }); // 공용 값은 이미 xhigh(다른 프로젝트 창이 고른 것)
  const lay = () => ({ local: E.readSettingsLayer(file), project: absent, user: userL });
  const B = Date.now() - 600000; // 10분 전부터의 일
  const line = (model, effort, ms) => JSON.stringify({ type: "assistant", cwd: ws, isSidechain: false, timestamp: new Date(B + ms).toISOString(), message: { model, content: [] }, effort });
  const say = (ms) => JSON.stringify({ type: "user", cwd: ws, isSidechain: false, origin: { kind: "human" }, timestamp: new Date(B + ms).toISOString(), message: { role: "user", content: [{ type: "text", text: "이어서" }] } });
  const actualOf = (t) => (t.last ? { model: t.last.model, ts: t.last.ts } : null);
  // ① Opus xhigh 로 일하다 모델만 Fable 로 바꿈 → 첫 Fable 답이 medium 으로 나감(사용자는 medium 을 고른 적 없음)
  let t1 = E.parseEffortTrail([line(M55, "xhigh", 1000), line(M55, "xhigh", 2000), say(60000), line(F52, "medium", 61000), line(F52, "medium", 62000)].join("\n"), ws, normWs, null);
  ok(t1.last.effort === "medium" && t1.turnAt === B + 60000, "(재현 ①) 모델을 Fable 로 바꾼 뒤 첫 답이 medium — 그 답이 속한 차례가 시작된 때를 읽음");
  // ② 하네스의 '처음 볼 때 기억'이 그 medium 을 프로젝트 값으로 적음(종전 동작 그대로 · 적은 때를 남김)
  const a1 = R.autoEffortPlan({ trail: t1, actualMatches: true, layers: lay(), pick: null, nowMs: Date.now(), freshMs: FRESH });
  ok(a1.act === "write" && a1.level === "medium", "(재현 ②) 처음 볼 때 기억: Fable = medium 을 적으려 함");
  ok(R.applyAutoRemember(ws, { effort: { key: a1.key, level: a1.level } }, undefined, () => ({ ok: true })).effort === "written", "(재현 ②) 프로젝트 파일에 적음");
  let recE = R.stampAuto({ efforts: [M55, F52], ts: B + 75000, model: true }, { efforts: { [F52]: "medium" } }, B + 75000);
  ok(E.reopenEffortFor(F52, lay()).level === "medium", "(재현 ②) 이제 다시 열면 medium 으로 시작하는 상태");
  // 그 직후에는 따라갈 것이 없음(같은 값) · 그리고 지키려고 적은 값은 곧바로 덮지 않음
  const P1 = (t, openedAt) => R.followEffortPlan({ trail: t, actualMatches: true, layers: lay(), lastWriteMs: R.lastWriteFor(recE, { effortOf: F52 }), nowMs: Date.now(), freshMs: FRESH, openedAtMs: openedAt === undefined ? B : openedAt });
  ok(P1(t1).why === "same", "(재현 ②) 적은 직후: 프로젝트 값 = 최근 답 → 할 일 없음");
  // ③ 사용자가 xhigh 를 다시 고름 — 공용 값이 이미 xhigh 라 설정 파일의 값은 그대로(종전에는 여기서 아무것도 저장되지 않았다)
  ok(E.diffClaudeChoices(E.readClaudeChoices(userL.json), E.readClaudeChoices(userL.json)) === null, "(재현 ③) 같은 값을 고르면 공용 설정에 달라진 것이 없음 — 종전 방식으로는 고른 사실을 알 길이 없었다");
  const t2 = E.parseEffortTrail([say(300000), line(F52, "xhigh", 301000), line(F52, "xhigh", 302000)].join("\n"), ws, normWs, t1);
  ok(t2.last.effort === "xhigh" && t2.turnAt === B + 300000, "(재현 ③) 그 뒤에 보낸 말의 답이 xhigh 로 나감(medium 이 적힌 B+75초보다 뒤에 시작된 차례)");
  const f2 = P1(t2);
  ok(f2.act === "write" && f2.level === "xhigh" && f2.from === "medium", "★(재현 ③) 따라가기: 프로젝트 값을 medium 에서 xhigh 로 고침(사용자가 다시 고른 값이 대화 기록에 나타났으므로)");
  const m2 = R.followModelPlan({ trail: t2, actualMatches: true, local: E.readSettingsLayer(file), project: absent, lastWriteMs: R.lastWriteFor(recE, "model"), familyOf: BI.modelFamily, nowMs: Date.now(), freshMs: FRESH, openedAtMs: B });
  ok(m2.act === "write" && m2.model === F52 && m2.from === "opus", "★(재현 ③) 모델 값도 opus 에서 Fable 5.2 로 고침");
  const ch2 = R.followChange(f2, m2, E.readSettingsLayer(file));
  ok(E.applyProjectPin(ws, ch2, undefined, () => ({ ok: true })).ok === true, "(재현 ③) 프로젝트 파일에 적음");
  recE = R.stampAuto(E.nextPinRecord(recE, ch2, { ok: true }, Date.now()), ch2, B + 303000);
  const after = E.readSettingsLayer(file).json;
  ok(after.model === F52 && after.modelSettings[F52].effortLevel === "xhigh" && after.modelSettings[M55].effortLevel === "xhigh", "(재현 ③) 파일: 모델 Fable 5.2 · Fable 강도 xhigh · 다른 칸(Opus xhigh)은 그대로");
  // ④ 창을 다시 열 때 값 = 마지막 답의 값(이번 고침이 지키려는 한 가지)
  ok(E.reopenEffortFor(t2.last.model, lay()).level === t2.last.effort, "★★(재현 ④) 다시 열 때 쓰일 강도 = 마지막 답의 강도(xhigh) — 다시 열어도 medium 으로 돌아가지 않는다");
  const reopened = Date.now() + 1000;
  const savedWarn = (list) => list.filter((d) => d.sig.startsWith("cc-effort-opened:") || d.sig.startsWith("cc-effort-reopen:")); // 저장값과 답이 어긋난다는 경고만(같은 차례의 '직전 답과 달라짐' 안내는 따로)
  ok(P1(t2, reopened).why === "same" && savedWarn(E.ccEffortDrifts({ trail: t2, reopen: E.reopenEffortFor(F52, lay()), pick: null, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened })).length === 0, "(재현 ④) 다시 연 직후: 고칠 것도 저장값 경고도 없음");
  // ⑤ 고치기 전 상태로 창을 다시 연 경우(지금의 코덱드라이버 — 저장값 medium · 지난 답 xhigh): 고치지 않고 첫 말 전에 알린다
  fs.writeFileSync(file, JSON.stringify({ model: F52, modelSettings: { [F52]: { effortLevel: "medium" } } }, null, 2));
  const legacy = R.followEffortPlan({ trail: t2, actualMatches: true, layers: lay(), lastWriteMs: 0, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened });
  const warn = savedWarn(E.ccEffortDrifts({ trail: t2, reopen: E.reopenEffortFor(F52, lay()), pick: null, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened }));
  ok(legacy.why === "before-open" && warn.length === 1 && warn[0].sig === "cc-effort-opened:" + F52 + ":xhigh!medium" && /지난 답은 강도 'xhigh'였는데, 저장된 값은 'medium'예요/.test(warn[0].ko) && /보내기 전에 모델 버튼에서 강도를 확인/.test(warn[0].ko), "★(재현 ⑤) 낡은 값으로 다시 연 직후: 프로젝트 값을 고치지 않고 '이 창이 medium 으로 열렸을 수 있으니 보내기 전에 확인'을 알림");
  // 그 창에서 xhigh 를 다시 골라 답이 xhigh 로 나가면(창이 켜진 뒤의 답) 그때 고친다
  const t3 = E.parseEffortTrail([say(900000), line(F52, "xhigh", 901000)].join("\n"), ws, normWs, t2);
  const fix = R.followEffortPlan({ trail: { ...t3, last: { ...t3.last, ts: reopened + 5000 } }, actualMatches: true, layers: lay(), lastWriteMs: 0, nowMs: reopened + 6000, freshMs: FRESH, openedAtMs: reopened });
  ok(fix.act === "write" && fix.level === "xhigh", "(재현 ⑤) 그 뒤 답이 xhigh 로 나가면 프로젝트 값을 xhigh 로 고침");
  // 반대로 그 창이 medium 으로 답하기 시작하면(사용자가 그대로 둠) 프로젝트 값과 같으므로 손대지 않는다
  const tm = E.parseEffortTrail([say(900000), line(F52, "medium", 901000)].join("\n"), ws, normWs, t2);
  ok(R.followEffortPlan({ trail: tm, actualMatches: true, layers: lay(), lastWriteMs: 0, nowMs: Date.now(), freshMs: FRESH, openedAtMs: B }).why === "same", "(재현 ⑤) 그대로 medium 으로 답이 나가면 프로젝트 값과 같아 손대지 않음");
  // ⑥ 지키는 경우: 사용자가 방금 high 를 골라 프로젝트에 고정됨(답은 아직 xhigh) → 덮지 않는다 · 다른 창 선택이 번져 지켜 적은 값도 덮지 않는다
  fs.writeFileSync(file, JSON.stringify({ modelSettings: { [F52]: { effortLevel: "high" } } }, null, 2));
  const pinnedRec = R.stampPick({ efforts: [F52], ts: 1 }, { efforts: { [F52]: "high" } }, B + 400000);
  ok(R.followEffortPlan({ trail: t2, actualMatches: true, layers: lay(), lastWriteMs: R.lastWriteFor(pinnedRec, { effortOf: F52 }), nowMs: Date.now(), freshMs: FRESH, openedAtMs: B }).why === "held", "★(지킴) 방금 직접 고른 값(high)은 답이 아직 xhigh 여도 덮지 않음");
  const tHigh = E.parseEffortTrail([say(500000), line(F52, "high", 501000)].join("\n"), ws, normWs, t2);
  ok(R.followEffortPlan({ trail: tHigh, actualMatches: true, layers: lay(), lastWriteMs: R.lastWriteFor(pinnedRec, { effortOf: F52 }), nowMs: Date.now(), freshMs: FRESH, openedAtMs: B }).why === "same", "(지킴) 다음 답이 고른 값으로 나가면 같아짐");
  // 답을 기다리는 중에 고른 값(구현 검증 2회차): 20초에 말을 보냄 → 30초에 high 를 직접 고정 → 먼저 보낸 말의 답(xhigh)이 40초에 옴. 이 답이 대화의 '첫 xhigh 답'이어도 방금 고른 high 를 덮지 않는다
  const waitRec = R.stampPick({ efforts: [F52], ts: 1 }, { efforts: { [F52]: "high" } }, B + 530000);
  const late = E.parseEffortTrail([say(520000), line(F52, "xhigh", 540000)].join("\n"), ws, normWs, tHigh);
  const PW = (t) => R.followEffortPlan({ trail: t, actualMatches: true, layers: lay(), lastWriteMs: R.lastWriteFor(waitRec, { effortOf: F52 }), nowMs: Date.now(), freshMs: FRESH, openedAtMs: B });
  ok(late.turnAt === B + 520000 && PW(late).why === "held", "★(지킴) 고르기 전에 보낸 말의 답이 늦게 와도 방금 직접 고른 값(high)을 덮지 않음");
  const lateTool = E.parseEffortTrail([JSON.stringify({ type: "user", cwd: ws, isSidechain: false, timestamp: new Date(B + 545000).toISOString(), toolUseResult: { stdout: "" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "" }] } }), line(F52, "xhigh", 550000)].join("\n"), ws, normWs, late);
  ok(lateTool.turnAt === B + 520000 && PW(lateTool).why === "held", "(지킴) 같은 차례가 도구를 쓰며 이어지는 동안에도 덮지 않음(차례는 사람 말로만 넘어간다)");
  // 구현 검증 3회차의 순서: 고른 뒤 사람 말은 없고, 중단 안내 줄(Claude Code 가 스스로 적는 줄)과 작업 알림만 온 뒤 xhigh 답 — 중단 안내 시각이 차례 시작이 되면 안 된다
  const stopRow = JSON.stringify({ type: "user", cwd: ws, isSidechain: false, rowSource: "harness", timestamp: new Date(B + 552000).toISOString(), message: { role: "user", content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } });
  const noteRow = JSON.stringify({ type: "user", cwd: ws, isSidechain: false, origin: { kind: "task-notification" }, promptSource: "system", turnOrigin: "task_notification", timestamp: new Date(B + 553000).toISOString(), message: { role: "user", content: "<task-notification>끝남</task-notification>" } });
  const afterStop = E.parseEffortTrail([stopRow, noteRow, line(F52, "xhigh", 555000)].join("\n"), ws, normWs, lateTool);
  ok(afterStop.turnAt === B + 520000 && afterStop.last.ts === B + 555000 && PW(afterStop).why === "held", "★(지킴) 중단 안내·작업 알림 뒤에 온 답으로도 방금 직접 고른 값을 덮지 않음(사람이 새로 보낸 말이 없다)");
  const afterPick = E.parseEffortTrail([say(560000), line(F52, "xhigh", 561000)].join("\n"), ws, normWs, afterStop);
  ok(PW(afterPick).act === "write" && PW(afterPick).level === "xhigh", "고른 뒤에 보낸 말의 답도 xhigh 로 나갔다면 그것이 이 대화가 실제로 쓰는 값 — 그때는 따라간다");
  // 지켜 적은 값(처음 볼 때 기억)과 그 뒤(구현 검증 2회차): 지켜 적은 값은 그 차례 동안만 지킨다. 같은 값을 다시 골라(흔적 없음) 그 뒤 차례도 그 값으로 답하면 따라간다 — 끝내 낡은 값으로 남지 않는다
  fs.writeFileSync(file, JSON.stringify({ modelSettings: { [F52]: { effortLevel: "xhigh" } } }, null, 2));
  const spread = E.parseEffortTrail([say(700000), line(F52, "high", 701000)].join("\n"), ws, normWs, t2); // 다른 창 값(high)으로 답이 나감
  const guardRec = R.stampAuto({ efforts: [F52], ts: 1 }, { efforts: { [F52]: "xhigh" } }, B + 702000); // 하네스가 바뀌기 전 값(xhigh)을 지켜 적음
  const PG = (t) => R.followEffortPlan({ trail: t, actualMatches: true, layers: lay(), lastWriteMs: R.lastWriteFor(guardRec, { effortOf: F52 }), nowMs: Date.now(), freshMs: FRESH, openedAtMs: B });
  ok(PG(spread).why === "held", "★(지킴) 다른 창의 값이 번져 답이 바뀌었을 때 하네스가 지켜 적은 값(xhigh)은 곧바로 덮지 않음(처음 볼 때 기억과 함께 동작)");
  ok(PG(E.parseEffortTrail(line(F52, "high", 705000), ws, normWs, spread)).why === "held", "(지킴) 그 차례의 답이 이어지는 동안에도 지킴");
  const nextTurns = E.parseEffortTrail([say(710000), line(F52, "high", 711000), say(720000), line(F52, "high", 721000)].join("\n"), ws, normWs, spread);
  ok(PG(nextTurns).act === "write" && PG(nextTurns).level === "high" && PG(nextTurns).from === "xhigh", "★그 뒤에 시작된 차례도 그 값(high)으로 답하면 이 프로젝트가 실제로 쓰는 값 — 따라간다(같은 값을 다시 골라 설정 파일에 흔적이 없어도 낡은 값이 남지 않는다)");
  // ── 확장 연결 — 산출물의 maybeFollowCc 를 꺼내 임시 폴더에서 실제 실행 ──
  const fseg = pick(outSrc, "function maybeFollowCc(");
  ok(!!fseg, "(전제) 산출물에서 따라가기 연결 함수 추출");
  const fhome = fs.mkdtempSync(path.join(os.tmpdir(), "cc_follow_home_"));
  const fSettings = path.join(fhome, "settings.json"), fPin = path.join(fhome, "cc-project-pin.json");
  fs.writeFileSync(fSettings, JSON.stringify({ model: F52, modelSettings: { [F52]: { effortLevel: "xhigh" } } }));
  const fRecs = () => { try { return JSON.parse(fs.readFileSync(fPin, "utf8")).byWorkspace; } catch { return {}; } };
  const fOwn = new Set(), fNotes = [], fState = { enabled: true, lockBusy: false, guardOk: true, openedAt: 0 };
  const mkFollow = (failMap) => new Function("ccPinEnabled", "isOwnWorkspaceFolder", "normWs", "readCcPinRecords", "readSettingsLayer", "projectLocalFile", "projectSharedFile", "claudeSettingsFile", "followEffortPlan", "followModelPlan", "followChange", "followPlanSig", "followRetryDue", "CC_FOLLOW_RETRY_MS", "lastWriteFor", "stampAuto", "trailMatchesActual", "modelFamily", "DRIFT_FRESH_MS", "CC_OPENED_AT_REF", "ccFollowFailed", "projectPinGitGuard", "withCcPinLock", "plannedPinRecord", "nextPinRecord", "applyProjectPin", "atomicWrite", "CC_PIN_FILE", "noteCcFollowed", `
    let lastDriftSync = 1;
    return ${fseg.replace(/^function maybeFollowCc\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\.|brain_intent_1\./g, "").replace(/CC_OPENED_AT/g, "CC_OPENED_AT_REF.v")};`)(() => fState.enabled, (w) => fOwn.has(normWs(w)), normWs, fRecs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => fSettings, R.followEffortPlan, R.followModelPlan, R.followChange, R.followPlanSig, R.followRetryDue, 60000, R.lastWriteFor, R.stampAuto, E.trailMatchesActual, BI.modelFamily, FRESH, { get v() { return fState.openedAt; } }, failMap, () => (fState.guardOk ? { ok: true } : { ok: false, why: "tracked" }), (w, fn) => (fState.lockBusy ? { ok: false } : { ok: true, result: fn() }), E.plannedPinRecord, E.nextPinRecord, E.applyProjectPin, (f, t) => { fs.writeFileSync(f, t); return true; }, fPin, (c, from) => fNotes.push({ c, from }));
  const mkP = (json, rec) => { const w = fs.mkdtempSync(path.join(os.tmpdir(), "cc_follow_p_")); fOwn.add(normWs(w)); fs.mkdirSync(path.dirname(E.projectLocalFile(w)), { recursive: true }); fs.writeFileSync(E.projectLocalFile(w), JSON.stringify(json, null, 2)); if (rec) { const all = fRecs(); all[normWs(w)] = rec; fs.writeFileSync(fPin, JSON.stringify({ byWorkspace: all })); } return w; };
  const nowR = Date.now();
  // 마지막 답 = 5초 전의 xhigh · 그 답이 속한 차례는 6초 전에 시작(사람 말)
  const scanOf = (effort, agoAns, agoTurn) => ({ cmd: null, actual: { model: F52, ts: nowR - agoAns }, trail: { last: { model: F52, effort, ts: nowR - agoAns }, change: null, turnAt: nowR - agoTurn, promptAt: nowR - agoTurn } });
  const scanX = scanOf("xhigh", 5000, 6000);
  const cellOf = (w) => JSON.parse(fs.readFileSync(E.projectLocalFile(w), "utf8"));
  const setRec = (w, rec) => { const all = fRecs(); all[normWs(w)] = rec; fs.writeFileSync(fPin, JSON.stringify({ byWorkspace: all })); };
  fState.openedAt = nowR - 60000;
  // 코덱드라이버 꼴: 프로젝트 파일 = 모델 opus · Fable medium(언제 적혔는지 기록 없음) · 대화는 Fable xhigh
  const cd = mkP({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } }, permissions: { allow: ["X"] } }, { efforts: [M55, F52], ts: 1, model: true });
  const runF = mkFollow(new Map());
  const firstRet = runF(cd, scanX);
  const cj = cellOf(cd), cr = fRecs()[normWs(cd)];
  ok(cj.modelSettings[F52].effortLevel === "xhigh" && cj.model === F52 && cj.modelSettings[M55].effortLevel === "xhigh" && cj.permissions.allow[0] === "X", "★(실행) 프로젝트 파일을 최근 답에 맞춰 고침: Fable 강도 medium → xhigh · 모델 opus → Fable 5.2 · 다른 칸과 권한 규칙은 그대로");
  ok(cr.auto && cr.auto["e:" + F52] >= nowR && cr.auto.model >= nowR && cr.efforts.includes(F52) && cr.model === true && !cr.error, "(실행) 고정 기록에 적은 칸과 적은 때를 남김");
  ok(fNotes.length === 1 && E.pinNoticeParts(fNotes[0].c, fNotes[0].from).ko.join(" · ") === "모델 opus → " + F52 + " · fable-5-2 강도 medium → xhigh", "★(실행) 무엇을 무엇으로 고쳤는지 한 번 알림");
  ok(firstRet && firstRet.model === true && firstRet.effort === true, "(실행) 부른 쪽에 '방금 모델·강도를 고쳤다'를 돌려줌(고치기 전 값으로 경고를 내지 않게)");
  ok(E.reopenEffortFor(F52, { local: E.readSettingsLayer(E.projectLocalFile(cd)), project: absent, user: E.readSettingsLayer(fSettings) }).level === "xhigh", "★(실행) 그 뒤 다시 열 때 값 = 마지막 답의 값(xhigh)");
  ok(runF(cd, scanX) === null && fNotes.length === 1, "(실행) 한 번 고친 뒤에는 다시 쓰지도 알리지도 않음(돌려주는 값도 없음)");
  // 같은 창에서 같은 고침이 두 번째로 필요한 경우(구현 검증 2회차): xhigh 로 고친 뒤 사용자가 medium 을 직접 고정 → medium 으로 답 → 그 뒤 다시 xhigh 로 답
  fs.writeFileSync(E.projectLocalFile(cd), JSON.stringify({ model: F52, modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } } }, null, 2));
  // (앞 고침이 적힌 때는 실제 시각이라, 그 뒤의 일은 그보다 나중 시각으로 둔다 — scanOf 의 음수 = 지금보다 뒤)
  setRec(cd, R.stampPick(fRecs()[normWs(cd)], { efforts: { [F52]: "medium" } }, nowR + 60000)); // 1분 뒤 medium 을 직접 고름
  ok(runF(cd, scanOf("medium", -70000, -65000)) === null && cellOf(cd).modelSettings[F52].effortLevel === "medium", "(실행) 직접 고른 medium 으로 답이 나가는 동안은 할 일 없음");
  const again = runF(cd, scanOf("xhigh", -85000, -80000)); // 그 뒤에 보낸 말의 답이 다시 xhigh
  ok(again && again.effort === true && again.model === false && cellOf(cd).modelSettings[F52].effortLevel === "xhigh" && fNotes.length === 2, "★(실행) 같은 창에서 같은 고침(medium → xhigh)이 두 번째로 필요해도 그대로 함 — 앞선 성공이 막지 않는다");
  // 손대지 않는 경우들
  const untouched = (label, prep, scan) => { const w = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 1 }); const n = fNotes.length; prep(w); mkFollow(new Map())(w, scan || scanX); const same = cellOf(w).modelSettings[F52].effortLevel === "medium" && fNotes.length === n; return same; };
  ok(untouched("풀어 둠", (w) => { const all = fRecs(); all[normWs(w)] = { efforts: [], ts: 2, released: true, picks: { "*": 2 } }; fs.writeFileSync(fPin, JSON.stringify({ byWorkspace: all })); }), "★(실행) '풀기'로 풀어 둔 프로젝트는 손대지 않음");
  fState.enabled = false;
  ok(untouched("고정 끔", () => {}), "(실행) 프로젝트별 고정을 끈 경우 손대지 않음");
  fState.enabled = true;
  ok(untouched("남의 폴더", (w) => fOwn.delete(normWs(w))), "(실행) 이 창의 작업 폴더가 아니면 손대지 않음");
  ok(untouched("방금 고름", (w) => setRec(w, { efforts: [F52], ts: 2, picks: { ["e:" + F52]: nowR - 1000 } })), "★(실행) 그 차례가 시작된 뒤에 직접 고른 칸은 덮지 않음(고르기 전에 보낸 말의 답)");
  ok(untouched("차례 시작 모름", (w) => setRec(w, { efforts: [F52], ts: 2, auto: { ["e:" + F52]: nowR - 3600000 } }), { ...scanX, trail: { last: scanX.trail.last, change: null } }), "(실행) 적힌 때는 아는데 차례가 언제 시작됐는지 모르면 손대지 않음");
  fState.openedAt = nowR + 1000;
  ok(untouched("창이 켜지기 전의 답", () => {}), "★(실행) 이 창이 켜지기 전의 답으로는 고치지 않음");
  fState.openedAt = nowR - 60000;
  // 꼬리표만 다른 칸이 둘(구현 검증 2회차): [1m]=low 가 앞, 기본=xhigh 가 뒤 · 기본 이름으로 xhigh 답 → 두 칸 모두 그대로
  const tw = mkP({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "low" }, [F52]: { effortLevel: "xhigh" } } }, { efforts: [F52], ts: 1 });
  const nT = fNotes.length;
  ok(mkFollow(new Map())(tw, scanX) === null && cellOf(tw).modelSettings[F52 + "[1m]"].effortLevel === "low" && cellOf(tw).modelSettings[F52].effortLevel === "xhigh" && fNotes.length === nT, "★(실행) 따로 저장한 [1m] 칸(low)을 기본 이름의 답으로 덮지 않음 — 두 칸 모두 그대로");
  // 두 칸이 전용 파일과 공유 파일에 나뉜 경우(구현 검증 3회차): 전용 [1m]=low · 공유 기본=xhigh · 기본 이름으로 xhigh 답 → 두 파일 모두 그대로
  const sp = mkP({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "low" } } }, { efforts: [F52], ts: 1 });
  fs.writeFileSync(E.projectSharedFile(sp), JSON.stringify({ modelSettings: { [F52]: { effortLevel: "xhigh" } } }, null, 2));
  const sharedBefore = fs.readFileSync(E.projectSharedFile(sp), "utf8"), nS = fNotes.length;
  ok(mkFollow(new Map())(sp, scanX) === null && cellOf(sp).modelSettings[F52 + "[1m]"].effortLevel === "low" && Object.keys(cellOf(sp).modelSettings).length === 1 && fs.readFileSync(E.projectSharedFile(sp), "utf8") === sharedBefore && fNotes.length === nS, "★(실행) 전용 파일의 [1m] 칸(low)을 공유 파일의 기본 칸과 섞어 덮지 않음 — 두 파일 모두 그대로");
  // 공유 파일에만 꼬리표 붙은 칸이 하나 있는 프로젝트(구현 검증 4회차): 첫 고침이 전용 파일에 '다른 이름'의 칸을 만들면 이름이 둘이 되어 다음 고침을 스스로 막는다 → 같은 이름으로 적어 두 번째도 따라간다
  const sh = mkP({ permissions: { allow: ["Y"] } }, { efforts: [], ts: 1 });
  fs.writeFileSync(E.projectSharedFile(sh), JSON.stringify({ modelSettings: { [F52 + "[1m]"]: { effortLevel: "medium" } } }, null, 2));
  const shShared = fs.readFileSync(E.projectSharedFile(sh), "utf8"), runSh = mkFollow(new Map());
  const sh1 = runSh(sh, scanX);
  ok(sh1 && sh1.effort === true && cellOf(sh).modelSettings[F52 + "[1m]"].effortLevel === "xhigh" && cellOf(sh).modelSettings[F52] === undefined && fs.readFileSync(E.projectSharedFile(sh), "utf8") === shShared, "★(실행) 공유 파일의 칸 이름([1m]) 그대로 전용 파일에 적음 — 다른 이름의 칸을 새로 만들지 않고 공유 파일은 그대로");
  const sh2 = runSh(sh, scanOf("high", -85000, -80000)); // 그 뒤에 시작된 차례가 high 로 답함
  ok(sh2 && sh2.effort === true && cellOf(sh).modelSettings[F52 + "[1m]"].effortLevel === "high" && Object.keys(cellOf(sh).modelSettings).length === 1 && E.reopenEffortFor(F52, { local: E.readSettingsLayer(E.projectLocalFile(sh)), project: E.readSettingsLayer(E.projectSharedFile(sh)), user: E.readSettingsLayer(fSettings) }).level === "high", "★(실행) 두 번째 바뀜도 따라감 — 첫 고침이 다음 고침을 막지 않는다(다시 열 때 값 = 마지막 답)");
  // 프로젝트 공유 설정 파일을 읽지 못하면 모델을 고치지 않음(구현 검증 2회차) — 강도 판독도 '모름'이라 아무것도 쓰지 않는다
  const ur = mkP({ model: "opus", modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 1, model: true });
  fs.writeFileSync(E.projectSharedFile(ur), "{ 깨진 내용");
  ok(mkFollow(new Map())(ur, scanX) === null && cellOf(ur).model === "opus" && cellOf(ur).modelSettings[F52].effortLevel === "medium", "★(실행) 프로젝트 공유 설정 파일을 읽지 못하면 전용 파일의 모델·강도를 고치지 않음");
  // 잠금을 못 잡으면 다음에 다시 · 쓰지 못하면(파일이 git 에 올라가 있음) 1분 안에는 되풀이하지 않고 기록에 이유만 → 1분 뒤 다시
  const lk = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 1 });
  const runL = mkFollow(new Map());
  fState.lockBusy = true; runL(lk, scanX);
  ok(cellOf(lk).modelSettings[F52].effortLevel === "medium", "(실행) 잠금을 못 잡으면 쓰지 않음");
  fState.lockBusy = false; runL(lk, scanX);
  ok(cellOf(lk).modelSettings[F52].effortLevel === "xhigh", "★(실행) 다음 확인 때 다시 시도해 고침(잠금 실패를 '실패'로 치지 않음)");
  const gt = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 1 });
  const failG = new Map(), runG = mkFollow(failG), nG = fNotes.length;
  fState.guardOk = false; runG(gt, scanX);
  const recG1 = JSON.stringify(fRecs()[normWs(gt)]);
  fState.guardOk = true; runG(gt, scanX); // 1분이 안 지남 — 이제 쓸 수 있어도 되풀이하지 않는다
  ok(cellOf(gt).modelSettings[F52].effortLevel === "medium" && fRecs()[normWs(gt)].error === "tracked" && !(fRecs()[normWs(gt)].auto || {})["e:" + F52] && fNotes.length === nG && JSON.stringify(fRecs()[normWs(gt)]) === recG1 && failG.get(normWs(gt)).sig === R.followPlanSig({ act: "write", key: F52, level: "xhigh", from: "medium" }, { act: "none", why: "user-layer" }), "(실행) 쓰지 못하면 값은 그대로 · 고정 기록에 이유를 남김 · 적은 때를 남기지 않음 · 알리지 않음 · 1분 안에는 되풀이하지 않음");
  failG.get(normWs(gt)).at -= 60001; // 1분이 지남
  const retG = runG(gt, scanX);
  ok(retG && retG.effort === true && cellOf(gt).modelSettings[F52].effortLevel === "xhigh" && !failG.has(normWs(gt)) && fNotes.length === nG + 1, "★(실행) 쓰지 못한 고침은 1분 뒤 다시 해 봄 — 한 번 실패했다고 그 창에서 끝내 낡은 값으로 두지 않는다");
  // 창을 닫는 순간에는 1분 기다림을 건너뜀(구현 검증 3회차): 20초에 쓰기 실패 → 원인이 풀림 → 45초에 정상 종료
  const cl = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 1 });
  const failC = new Map(), runC = mkFollow(failC);
  fState.guardOk = false; runC(cl, scanX); fState.guardOk = true;
  ok(failC.has(normWs(cl)) && runC(cl, scanX) === null && cellOf(cl).modelSettings[F52].effortLevel === "medium", "(실행) 실패 직후 평소 확인은 기다림(값 그대로)");
  const retC = runC(cl, scanX, true);
  ok(retC && retC.effort === true && cellOf(cl).modelSettings[F52].effortLevel === "xhigh" && !failC.has(normWs(cl)), "★(실행) 창을 닫는 순간의 확인은 방금 실패했더라도 한 번 더 해 봄 — 원인이 풀렸으면 마지막 답의 값으로 저장된다");

  // 창을 닫는 순간 한 번 더(구현 검증 2회차 — 답이 온 뒤 다음 확인(15초 간격) 전에 닫히는 경우)
  const cseg = pick(outSrc, "function finalCcFollowOnClose(");
  ok(!!cseg, "(전제) 산출물에서 닫을 때 따라가기 함수 추출");
  const closeCalls = [];
  const runClose = new Function("vscode", "currentTranscriptForWs", "scanCcTranscriptForProject", "maybeFollowCc", `return ${cseg.replace(/^function finalCcFollowOnClose\(/, "function (")};`)(
    { workspace: { workspaceFolders: [{ uri: { fsPath: "D:/a" } }, { uri: { fsPath: "D:/none" } }, { uri: { fsPath: "D:/boom" } }, { uri: { fsPath: "D:/b" } }] } },
    (w) => (w === "D:/none" ? null : "T:" + w), (f, w) => ({ file: f, ws: w }), (w, scan, closing) => { if (w === "D:/boom") throw new Error("x"); closeCalls.push(w + "|" + scan.file + "|" + scan.ws + "|" + closing); return null; });
  runClose();
  ok(closeCalls.join(",") === "D:/a|T:D:/a|D:/a|true,D:/b|T:D:/b|D:/b|true", "★창을 닫을 때 이 창의 작업 폴더마다 대화 기록을 한 번 더 읽어 같은 따라가기를 부름(닫는 중임을 알림 — 1분 기다림 건너뜀 · 대화가 없는 폴더는 건너뜀 · 한 폴더가 실패해도 나머지는 계속)");
  ok(/export function deactivate\(\): void \{ try \{ finalCcFollowOnClose\(\); \} catch/.test(ext), "닫을 때 부르는 자리에 연결됨");

  // 배선
  ok(/try \{ maybeAutoRememberCc\(ws, scan, intent\); \} catch[^\n]*\n[^\n]*\n      let followed: ReturnType<typeof maybeFollowCc> = null;\n      try \{ followed = maybeFollowCc\(ws, scan\); \} catch/.test(ext) && ext.indexOf("try { followed = maybeFollowCc(ws, scan); }") < ext.indexOf("ccEffort = ccEffortDrifts({ trail: scan.trail"), "★따라가기는 '처음 볼 때 기억' 다음 · 경고 계산보다 먼저(고쳤으면 경고가 고친 값을 읽는다)");
  ok(/if \(followed && followed\.model && intent && intent\.source === "settings"\) cbModel = "";/.test(ext) && ext.indexOf('intent.source === "settings") cbModel = "";') < ext.indexOf("const cf = modelFamily(cbModel), cfc = modelFamily(claudeCur);"), "★방금 프로젝트 모델을 고쳤으면 고치기 전 프로젝트 값에서 나온 의도로 모델 경고를 내지 않음(대화 안의 선택·이 창의 선택에서 나온 의도는 그대로 견줌)");
  const mf = pick(ext, "function maybeFollowCc(");
  ok(/if \(!ccPinEnabled\(\) \|\| !isOwnWorkspaceFolder\(ws\)\) return null;/.test(mf) && /if \(released\(\)\) return null;/.test(mf) && /const lk = withCcPinLock\(ws, \(\) => \{\n    if \(released\(\)\) return null;/.test(mf), "이 창 자신의 작업 폴더 · 프로젝트별 고정을 켠 경우에만 · 풀어 둔 프로젝트는 손대지 않음(잠금 안에서 다시 확인)");
  ok(/const l2 = readLayers\(\), e2 = planE\(l2\), m2 = planM\(l2\);\n    const ch2 = followChange\(e2, m2, l2\.local, l2\.project\);\n    if \(!ch2 \|\| followPlanSig\(e2, m2\) !== sig\) return null;/.test(mf) && /const change = followChange\(ep, mp, layers\.local, layers\.project\);/.test(mf), "★잠금 안에서 다시 판단 — 그사이 사용자가 고르거나 값이 맞춰졌으면 쓰지 않음(칸 이름은 두 파일을 함께 보고 정함)");
  ok(!/pendingCcPin/.test(mf) && /if \(nowMs - pendingCcPin\.ts > CC_PIN_PENDING_MAX_MS \|\| !ccPinEnabled\(\)\) pendingCcPin = null;/.test(ext) && !/ccPendingOutdated|pendingOutdated|pendingSuperseded/.test(ext), "따라가기는 대기 칸(잠금 때문에 미뤄 둔 직접 선택)을 건드리지 않음 · 대기 칸 처리는 종전 그대로(알고 둔 한계 — 결정 기록)");
  ok(/recs\[key\] = plannedPinRecord\(before, ch2, Date\.now\(\)\);\n    if \(!atomicWrite\(CC_PIN_FILE, JSON\.stringify\(\{ byWorkspace: recs \}\)\)\) return \{ ok: false, why: "record" \};\n    const result = applyProjectPin\(ws, ch2, undefined, \(\) => g0\);\n    const after = nextPinRecord\(before, ch2, result, Date\.now\(\)\);\n    recs\[key\] = result\.ok \? stampAuto\(after, ch2, Date\.now\(\)\) : after;/.test(mf), "기록 먼저 → 프로젝트 파일 → 기록(적은 칸에 적은 때를 남김) — 직접 고정과 같은 순서");
  ok(/lastWriteMs: scan\.trail\.last \? lastWriteFor\(readCcPinRecords\(\)\[key\], \{ effortOf: scan\.trail\.last\.model \}\) : 0/.test(mf) && /lastWriteMs: lastWriteFor\(readCcPinRecords\(\)\[key\], "model"\)/.test(mf) && /openedAtMs: CC_OPENED_AT/.test(mf), "칸이 적힌 때는 판단할 때마다 고정 기록에서 다시 읽음 · 창이 켜진 때를 넘김");
  ok(/if \(!closing && !followRetryDue\(ccFollowFailed\.get\(key\), sig, Date\.now\(\), CC_FOLLOW_RETRY_MS\)\) return null;/.test(mf) && /if \(!lk\.ok\) return null;/.test(mf) && /if \(!res\.ok \|\| !\("change" in res\)\) \{ ccFollowFailed\.set\(key, \{ sig, at: Date\.now\(\) \}\); return null; \}/.test(mf) && /const CC_FOLLOW_RETRY_MS = 60000;/.test(ext) && !/ccFollowTried/.test(ext), "쓰지 못한 계획만 표식을 남겨 1분 뒤 다시 · 성공은 표식 없음 · 잠금을 못 잡으면 다음에 다시");
  ok(!/claudeSettingsFile\(\)[^\n]*(writeFile|atomicWrite)/.test(mf) && !/writeFileSync/.test(mf), "공용 설정 파일에는 쓰지 않음");
  ok(/rec\.auto = \{ \.\.\.\(\(before && before\.auto\) \|\| \{\}\), \.\.\.\(res\.effort === "written" && want\.effort \? \{ \["e:" \+ want\.effort\.key\]: autoAt \} : \{\}\), \.\.\.\(res\.model === "written" \? \{ model: autoAt \} : \{\}\) \};/.test(ext), "★'처음 볼 때 기억'이 적은 칸에도 적은 때를 남김(지켜 적은 값을 따라가기가 곧바로 덮지 않게)");
  ok(/freshMs: DRIFT_FRESH_MS, openedAtMs: CC_OPENED_AT \}\);\n    \}\n    const links = loadLinks\(\);/.test(ext) && /if \(ws && d\.sig\.startsWith\("cc-effort-opened:"\)\) noteCcOpenedDifferent\(ws, d\);/.test(ext), "★다시 연 직후의 어긋남은 경고 줄과 함께 창이 켜질 때 한 번 띄움(첫 말 전에 눈에 띄게)");
  const nf = pick(ext, "function noteCcFollowed(");
  ok(/최근 답에 맞춤\(다시 열어도 이 값으로 이어져요\)/.test(nf) && /pinNoticeParts\(change, from\)/.test(nf), "고친 직후 무엇을 무엇으로 고쳤는지 잠깐 알림(직접 고른 순간 알림과 같은 조각 글)");
  try { fs.rmSync(ws, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
