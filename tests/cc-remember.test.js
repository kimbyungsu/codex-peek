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
  const p3b = P(trail(ans("low", NOW - 1000), { model: M55, from: "high", to: "low", ts: NOW - 1000 }), L(), { changedHere: true });
  ok(p3b.act === "write" && p3b.level === "low" && p3b.basis === "last", "달라진 답 사이에 이 창에서 설정을 바꾼 기록이 있으면(값을 몰라도) 바뀐 값(low)을 기억 — 바꾸기 전 값으로 되돌리지 않음(D-2026-12-21-cc-change-notice)");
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
  ok(E.ccEffortDrifts({ trail: scanOf("xhigh").trail, reopen: reopen(codec), pendingPick: null, nowMs: Date.now(), freshMs: FRESH }).length === 0, "★그래서 코덱드라이버 창에 '다시 열면 바뀜' 경고도 생기지 않음");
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
  // ★자동 기억이 소유 기록을 새로 만들어도 '다시 연 직후에 고친 칸의 기억'은 그대로 넘김(D-2026-12-03-cc-follow ③ — 지우면 낡은 값으로 돌던 창의 답이 방금 고친 값을 되돌린다)
  const keepFix = mkProj();
  const fixKept = [{ cell: "e:claude-fable-5-1", key: "claude-fable-5-1", stale: "medium", at: 777 }];
  const recsK = readRecs(); recsK[normWs(keepFix)] = { efforts: [], ts: 1, openFix: fixKept }; fs.writeFileSync(pinFile, JSON.stringify({ byWorkspace: recsK }));
  run(keepFix, scanOf("xhigh"), null);
  const rk = readRecs()[normWs(keepFix)];
  ok(rk.efforts.join() === M55 && JSON.stringify(rk.openFix) === JSON.stringify(fixKept), "★자동 기억은 다시 연 직후에 고친 칸의 기억을 그대로 넘김");
}

console.log("[6] 배선·문서");
{
  const sync = pick(ext, "function syncBrainDriftFor(");
  const iAuto = sync.indexOf("maybeAutoRememberCc(ws, scan, intent)"), iIntent = sync.indexOf("const intent = resolveCcIntent("), iEff = sync.indexOf("const cd = ccDriftsFor(ws, scan, pickedModel);");
  ok(iIntent > 0 && iAuto > iIntent && iEff > iAuto, "경고 계산 자리: 의도 판정 뒤 · 강도 경고 계산 앞에서 기억(적었으면 경고가 새 값을 읽음)");
  const fs0 = ext.indexOf("function maybeAutoRememberCc(");
  const fn = fs0 < 0 ? "" : ext.slice(fs0, ext.indexOf("\n}\n", fs0)); // 머리의 형식 표기 중괄호 때문에 짝 맞추기 대신 함수 끝 줄까지
  ok(/if \(!ccPinEnabled\(\) \|\| !isOwnWorkspaceFolder\(ws\)\) return;/.test(fn) && fn.indexOf("applyAutoRemember(ws, want)") < fn.indexOf("atomicWrite(CC_PIN_FILE"), "끄면 안 함 · 자기 폴더만 · 파일을 먼저 쓰고 소유 기록은 그 뒤");
  ok(/if \(res\.effort === "written" \|\| res\.model === "written"\) \{/.test(fn) && /if \(res\.effort === "written" && want\.effort\) efforts\.add\(want\.effort\.key\);/.test(fn), "있던 칸(남의 값)은 소유로 기록하지 않음 · 실제로 쓴 칸만");
  ok(/if \(!lk\.ok \|\| !lk\.result\) return "busy";\n  if \(lk\.result === "stale"\) return "stale";\n  return lk\.result\.ok \? "ok" : "fail";/.test(ext), "이 창에서 고른 값을 옮겨 적은 결과를 네 갈래로 돌려줌(알림은 바꾼 순간의 노란 경고가 맡음 — D-2026-12-21-cc-change-notice)");
  ok(/if \(pinD\.note\) pinRo\.appendChild\(document\.createTextNode\(" · " \+ pinD\.note\)\);/.test(ext) && /note: string \};/.test(ext), "대시보드 고정 줄에 아직 기억 못 한 이유");
  ok(/const at = Date\.now\(\);\n    recs\[normWs\(ws\)\] = \{ efforts: \[\], ts: at, released: true, picks: \{ "\*": at \} \};/.test(ext) && /if \(rec0 && rec0\.released\) return;/.test(fn) && /const lk = withCcPinLock\(ws, \(\) => \{\n    if \(released\(\)\) return null;/.test(fn), "풀기 뒤 표식을 남기고 자동 기억은 그 폴더를 건너뜀 · 잠금 안에서 풀어 둠을 다시 확인한 뒤에만 씀");
  ok(/const g0 = projectPinGitGuard\(ws\);[^\n]*\n[\s\S]{0,200}const lk = withCcPinLock\(ws, /.test(fn) && /if \(!lk\.ok\) return;[^\n]*\n  ccAutoTried\.set\(key, sig\);/.test(fn) && !/undoAutoRemember/.test(ext), "git 확인은 잠금 밖 · 잠금을 못 잡으면 다시 시도 · 쓴 뒤 되돌리기 없음");
  const pinFn = ext.slice(ext.indexOf("function pinCcChoice("), ext.indexOf("const ccAutoTried = new Map")); // 직접 고정 함수만(뒤의 자동 기억 함수 제외)
  const unpinFn = ext.slice(ext.indexOf("function unpinCcProject("), ext.indexOf("function scanCcTranscript("));
  ok(/const lk = withCcPinLock\(w, \(\) => \{/.test(pinFn) && /applyProjectPin\(w, ch, undefined, \(\) => g0\)/.test(pinFn) && /if \(pinCcChoice\(ws, change, mtime\) === "busy"\) \{ pendingCcPin = \{ ws, change, ts: nowMs, choiceTs: mtime \}; return false; \}/.test(pinFn) && /const lk = withCcPinLock\(ws, \(\) => \{/.test(unpinFn) && /MRl\.withReclaimableLock\(CC_PIN_FILE \+ "\.lock", fn, ws, /.test(ext), "직접 고정·풀기·자동 기억이 같은 고정 기록 잠금(끝난 프로그램의 잠금은 스스로 풂) 아래 한 줄로");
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
  const EC = "e:" + F52, partOf = (fix, cell) => (Array.isArray(fix) ? fix : []).find((p) => p && p.cell === cell); // 고정 기록의 '다시 연 직후에 고친 칸의 기억'에서 칸 하나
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
  const atOpenE = FE({ openedAtMs: ANS + 1 });
  ok(atOpenE.act === "write" && atOpenE.atOpen === true && atOpenE.level === "xhigh" && atOpenE.from === "medium" && w.atOpen === undefined, "★이 창이 켜지기 전의 답(다시 연 직후)이어도 같은 규칙으로 고침 — '다시 연 직후에 고친 것' 표시가 붙음(사용자 실보고 2026-12-04: 설치 뒤 다시 여니 경고만 뜨고 프로젝트 값은 그대로였다) · 창이 켜진 뒤의 답에는 그 표시가 없음");
  ok(FE({ openedAtMs: ANS + 1, lastWriteMs: TURN + 1 }).why === "held" && FE({ openedAtMs: ANS + 1, lastWriteMs: 0 }).atOpen === true, "다시 연 직후에도 그 칸이 지난 답의 차례보다 나중에 적혔으면 손대지 않음(마지막 답 뒤에 직접 고르고 닫은 값) · 적힌 때를 모르는 옛 값은 고침");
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
  ok(FM({ lastWriteMs: TURN + 1 }).why === "held" && FM({ lastWriteMs: TURN - 1 }).act === "write" && FM({ lastWriteMs: TURN - 1, trail: tr("xhigh", ANS, undefined, F52) }).why === "held" && FM({ openedAtMs: ANS + 1 }).act === "write" && FM({ openedAtMs: ANS + 1 }).atOpen === true && wm.atOpen === undefined, "모델도 같은 규칙: 적힌 뒤에 시작된 차례의 답만 따름 · 차례 시작을 모르면 손대지 않음 · 다시 연 직후에도 고침(표시가 붙음)");
  // 다시 연 직후에 고친 뒤 — 고칠 때 이미 열려 있던 창은 고치기 전 값으로 돌고 있을 수 있다(사용자 실보고 2026-12-04 · 기억은 고정 기록의 openFix 에 칸마다 따로 둔다)
  const eAt = { act: "write", key: F52, level: "xhigh", from: "medium", atOpen: true }, mAt = { act: "write", model: F52, from: "opus", atOpen: true }, noneP = { act: "none", why: "same" };
  const ofx = R.openFixWith(undefined, eAt, mAt, F52, 1000);
  ok(ofx && ofx.length === 2 && partOf(ofx, EC).key === F52 && partOf(ofx, EC).stale === "medium" && partOf(ofx, EC).at === 1000 && partOf(ofx, EC).until === undefined && partOf(ofx, "model").stale === "opus" && partOf(ofx, "model").at === 1000 && partOf(ofx, "model").key === undefined, "★다시 연 직후에 고친 칸마다(적은 칸의 정확한 이름) 그 '고치기 전 값'과 고친 때를 기억 — 고친 창 자신은 '고칠 때 이미 열려 있던 창'(그 뒤에 켜진 창의 때는 아직 없음)");
  ok(R.openFixWith(undefined, { act: "write", key: F52, level: "xhigh", from: "medium" }, { act: "write", model: F52, from: "opus" }, F52, 1000) === undefined && R.openFixWith(undefined, noneP, noneP, undefined, 1000) === undefined && JSON.stringify(R.openFixWith(ofx, { act: "write", key: F52, level: "high", from: "xhigh" }, noneP, F52, 9000)) === JSON.stringify(ofx), "창이 켜진 뒤의 답을 따라 고친 것은 새로 기억하지 않음(있던 기억은 그대로)");
  const again1 = R.openFixWith(ofx, { act: "write", key: F52, level: "high", from: "xhigh", atOpen: true }, noneP, F52, 5000);
  ok(again1.length === 2 && partOf(again1, EC).stale === "medium" && partOf(again1, EC).at === 1000, "같은 창이 같은 칸을 또 고치면(그 창은 처음 고칠 때 이미 열려 있었다) 처음의 고치기 전 값을 이어 감 — 그 창이 쓰는 값은 그것이다");
  const prevU = ofx.map((p) => ({ ...p, until: 3000 })); // 고친 뒤 3000 에 새 창이 켜진 상태의 기억
  const again2 = R.openFixWith(prevU, { act: "write", key: F52, level: "high", from: "xhigh", atOpen: true }, noneP, F52, 5000);
  ok(again2.length === 2 && partOf(again2, EC).stale === "xhigh" && partOf(again2, EC).at === 5000 && partOf(again2, EC).until === undefined && partOf(again2, "model").stale === "opus" && partOf(again2, "model").at === 1000 && partOf(again2, "model").until === 3000, "★나중에 켜진 창이 같은 칸을 또 고치면 그 칸의 기억을 새로 적음(고치기 전 값 = 그 창이 켜질 때 읽었을 값) · 다른 칸의 기억은 제 때 그대로(칸마다 따로)");
  const again3 = R.openFixWith(ofx, { act: "write", key: M55, level: "high", from: "low", atOpen: true }, noneP, M55, 6000);
  ok(again3.length === 3 && partOf(again3, "e:" + M55).stale === "low" && partOf(again3, "e:" + M55).key === M55 && partOf(again3, EC).stale === "medium" && partOf(again3, "model").stale === "opus", "★다른 모델의 강도 칸을 고치면 그 칸의 기억을 따로 더함(앞 칸의 기억이 새 칸을 가리지 않고, 새 칸이 앞 칸을 지우지도 않는다)");
  const again4 = R.openFixWith(prevU, { ...eAt, from: "low" }, noneP, F52 + "[1m]", 7000);
  ok(again4.length === 2 && partOf(again4, EC) === undefined && partOf(again4, EC + "[1m]").stale === "low" && partOf(again4, EC + "[1m]").key === F52, "같은 모델의 다른 이름 칸을 고치면 그 모델의 강도 기억을 갈아 끼움(한 모델에 강도 기억 하나)");
  ok(R.openFixWith(undefined, noneP, mAt, undefined, 1000).length === 1 && partOf(R.openFixWith(undefined, noneP, mAt, undefined, 1000), EC) === undefined && partOf(R.openFixWith(undefined, eAt, noneP, F52 + "[1m]", 1000), EC + "[1m]").key === F52, "모델만 고쳤으면 강도 기억 없음 · 꼬리표가 붙은 칸에 적었으면 그 이름 그대로 기억(모델 이름은 꼬리표를 뗀 것)");
  // 되돌리지 않는 판정 — lastTs = 그 계획의 근거가 된 답의 때
  const hold = (e, m, fix, lastTs) => R.holdStaleSession(fix === undefined ? ofx : fix, e, m, lastTs === undefined ? 2000 : lastTs, BI.modelFamily);
  const eStale = { act: "write", key: F52, level: "medium", from: "xhigh" }, mStale = { act: "write", model: "claude-opus-5-5", from: F52 };
  ok(hold(eStale, noneP).e.why === "stale-session", "★고친 창이 고치기 전 값(medium)으로 답해도 그 값으로 프로젝트 값을 되돌리지 않음");
  ok(hold({ act: "write", key: F52, level: "high", from: "xhigh" }, noneP).e.act === "write" && hold({ act: "write", key: M55, level: "medium", from: "xhigh" }, noneP).e.act === "write", "고치기 전 값이 아닌 다른 값 · 다른 모델의 칸은 평소대로 따라감");
  ok(hold(noneP, mStale).m.why === "stale-session" && hold(noneP, { act: "write", model: "claude-opus-5-5[1m]", from: F52 }).m.why === "stale-session" && hold(noneP, { act: "write", model: "claude-fable-5-1", from: F52 }).m.act === "write", "★고치기 전 모델(opus 계열)로 답해도 프로젝트 모델을 되돌리지 않음 · 다른 모델이면 따라감");
  ok(hold(eStale, noneP, prevU, 2999).e.why === "stale-session" && hold(eStale, noneP, prevU, 3000).e.act === "write" && hold(noneP, mStale, prevU, 2999).m.why === "stale-session" && hold(noneP, mStale, prevU, 3500).m.act === "write", "★★고친 뒤에 새 창이 켜졌어도, 그 창이 켜지기 전의 답(= 고치기 전 값으로 돌던 창의 답)으로는 되돌리지 않음 — 새 창이 켜진 뒤의 답은 믿고 따라감(구현 검증 1회차: 다시 불러오면 되돌아갔다)");
  const mixU = [{ ...partOf(ofx, EC), until: 3000 }, partOf(ofx, "model")]; // 강도 칸만 그 뒤에 켜진 창이 있음
  ok(hold(eStale, noneP, mixU, 3500).e.act === "write" && hold(noneP, mStale, mixU, 3500).m.why === "stale-session" && hold(eStale, mStale, mixU, 2999).e.why === "stale-session", "★칸마다 따로 가름 — 한 칸은 그 뒤에 켜진 창의 답이라 믿고, 다른 칸은 아직 그런 창이 없어 믿지 않음");
  ok(hold({ act: "write", key: M55, level: "low", from: "high" }, noneP, again3).e.why === "stale-session" && hold(eStale, noneP, again3).e.why === "stale-session", "강도 기억이 모델마다 있으면 각각 제 칸의 답을 지킴");
  ok(R.holdStaleSession(undefined, eStale, noneP, 2000, BI.modelFamily).e.act === "write", "기억이 없으면 그대로");
  // 기억을 지금 상태로 가르기 — rec = 고정 기록 · trail = 마지막 답 · lastAnyTs = 마지막 답 시각(강도 칸 없는 답 포함) · openedAt = 이 창이 켜진 때
  const recOf = (fix, picks, extra) => ({ efforts: [F52], ts: 1, openFix: fix, ...(picks ? { picks } : {}), ...(extra || {}) });
  const trOf = (effort, ts, model) => ({ last: { model: model || F52, effort, ts }, change: null });
  const now0 = (rec, o) => R.openFixNow(rec, (o && o.trail) || trOf("xhigh", 500), (o && o.lastAny) === undefined ? 500 : o.lastAny, (o && o.opened) === undefined ? 900 : o.opened);
  const g0 = now0(recOf(ofx));
  ok(g0.changed === false && g0.fix.length === 2 && partOf(g0.fix, EC).stale === "medium" && partOf(g0.fix, "model").stale === "opus" && partOf(g0.fix, EC).until === undefined, "고친 창(고치기 전에 켜짐): 기억 그대로 · 고쳐 적을 것 없음");
  const g1 = now0(recOf(ofx), { opened: 3000, trail: trOf("medium", 2000), lastAny: 2000 });
  ok(g1.changed === true && partOf(g1.fix, EC).until === 3000 && partOf(g1.fix, "model").until === 3000 && partOf(g1.fix, EC).stale === "medium" && partOf(g1.fix, "model").stale === "opus", "★고친 뒤에 켜진 첫 창: 켜진 때를 칸마다 적음(그 전의 답 = 고치기 전 값으로 돌던 창의 답) · 그 창의 답이 아직 없으면 기억은 그대로");
  const g2 = now0(recOf(prevU), { opened: 7000, trail: trOf("medium", 2000), lastAny: 2000 });
  ok(g2.changed === false && partOf(g2.fix, EC).until === 3000 && partOf(g2.fix, "model").until === 3000, "그 뒤에 켜진 창은 그때를 바꾸지 않음(처음 켜진 창의 때 그대로)");
  const g3 = now0(recOf(prevU), { opened: 3000, trail: { ...trOf("xhigh", 3500), turnAt: 3400, promptAt: 3400 }, lastAny: 3500 });
  ok(g3.fix === undefined && g3.changed === true, "★고친 뒤에 켜진 창에서 새로 보낸 말의 답이 나오면 기억을 품(그 뒤에 시작된 차례의 답은 고친 값으로 열린 대화의 것)");
  const g3b = now0(recOf(prevU), { opened: 3000, trail: { ...trOf("medium", 2000), turnAt: 1900, promptAt: 3400 }, lastAny: 3500 });
  ok(g3b.fix === undefined, "그 답에 강도 칸이 없어도 답이다(마지막 답 시각으로 가름)");
  // ★구현 검증 4회차 ②: 믿기 시작한 때보다 앞서 보낸 말의 답은 늦게 와도 믿지 않는다 — 답이 온 때가 아니라 차례가 시작된 때로 가른다
  const p4_lateT = { ...trOf("xhigh", 3500, M55), turnAt: 2400, promptAt: 2400 }, p4_newT = { ...trOf("xhigh", 3500, M55), turnAt: 3400, promptAt: 3400 }, p4_noPrompt = trOf("xhigh", 3500, M55);
  const p4_recM = recOf([{ cell: "model", stale: "opus", to: F52, at: 1000, until: 3000 }]), p4_mPlan = { act: "write", model: "claude-opus-5-5", from: F52 };
  ok(partOf(R.openFixNow(p4_recM, p4_lateT, 3500, 900).fix, "model").until === 3000 && R.openFixNow(p4_recM, p4_lateT, 3500, 900).changed === false && R.openFixNow(p4_recM, p4_newT, 3500, 900).fix === undefined && partOf(R.openFixNow(p4_recM, p4_noPrompt, 3500, 900).fix, "model").until === 3000 && partOf(R.openFixNow(p4_recM, { ...p4_newT, promptAt: 3600 }, 3500, 900).fix, "model").until === 3000, "★★믿기 시작한 때보다 앞서 보낸 말의 늦은 답으로는 기억을 풀지 않음 · 그 뒤에 보낸 말의 답이 오면 풂 · 사람 말의 때를 모르거나 그 말의 답이 아직 없으면 풀지 않음(구현 검증 4회차)");
  ok(R.holdStaleSession(p4_recM.openFix, noneP, p4_mPlan, 2400, BI.modelFamily).m.why === "stale-session" && R.holdStaleSession(p4_recM.openFix, noneP, p4_mPlan, 3400, BI.modelFamily).m.act === "write" && R.holdStaleSession(p4_recM.openFix, noneP, p4_mPlan, 0, BI.modelFamily).m.why === "stale-session", "★★막는 판정도 차례가 시작된 때로 — 믿기 시작한 때보다 앞서 보낸 말의 답은 늦게 와도 막음 · 차례 시작을 모르면 막음(구현 검증 4회차: 고르기 전에 보낸 말의 늦은 Opus 5.5 답이 저장됐다)");
  // ★뒤의 기록 쓰기가 실패한 뒤의 뒷정리 — 앞 기록에는 쓸 칸의 소유를 미리 적지 않는다(쓴 뒤의 기록에만). 뒷정리는 통째로 덮지도 통째로 포기하지도 않는다
  const p7_part = [{ cell: EC, key: F52, model: F52, stale: "medium", to: "xhigh", at: 500 }];
  const p7_planned = { efforts: [], ts: 2, auto: { [EC]: 500 }, openFix: p7_part }; // 앞 기록: 적은 때와 기억만(소유 없음)
  const p7_fail = { efforts: [], ts: 3, error: "tracked" }, p7_okd = { efforts: [F52], ts: 6, auto: { [EC]: 510 }, openFix: p7_part }; // 뒤 기록 둘: 파일을 쓰지 못한 경우 · 쓴 경우
  ok(JSON.stringify(R.settleFailedPost(JSON.parse(JSON.stringify(p7_planned)), p7_planned, p7_fail)) === JSON.stringify(p7_fail) && JSON.stringify(R.settleFailedPost(JSON.parse(JSON.stringify(p7_planned)), p7_planned, p7_okd)) === JSON.stringify(p7_okd) && R.settleFailedPost(undefined, p7_planned, p7_fail) === null && R.settleFailedPost(p7_fail, p7_planned, p7_fail) === null, "지금 기록이 앞 기록 그대로면 뒤 기록으로 바꿈 · 기록이 없거나 이미 정리됐으면 고칠 것 없음");
  // 파일을 쓰지 못한 경우 — 그사이 다른 기록 쓰기가 있었어도 그 칸은 소유로 적힌 적이 없다(구현 검증에서 풀기가 사용자 값을 지우던 순서들)
  const p7_mid = { efforts: [], ts: 4, model: true, auto: { [EC]: 500, model: 900 }, openFix: p7_part }; // 그사이 '처음 볼 때 기억'이 모델 칸을 적음
  const p7_s = R.settleFailedPost(p7_mid, p7_planned, p7_fail);
  ok(p7_s && p7_s.efforts.length === 0 && p7_s.model === true && p7_s.auto.model === 900 && p7_s.auto[EC] === undefined && p7_s.openFix === undefined, "★★쓰지 못한 칸은 어디에도 소유로 적히지 않음 — 그사이 다른 칸(모델)이 적혔어도 그 칸의 적은 때와 기억만 거두고, 새로 적힌 모델 칸의 소유와 적은 때는 그대로");
  // 직접 고정이 쓰는 실제 기록 함수로 만든 순서: 같은 칸의 직접 선택이 거절됨(고른 때 · 실패 이유) → 이미 같은 값인 모델을 고름(파일을 쓸 필요가 없어 성공 · 실패 이유가 지워짐)
  const p7_pickFail = R.stampPick(E.nextPinRecord(p7_planned, { efforts: { [F52]: "high" } }, { ok: false, why: "tracked" }, 8000), { efforts: { [F52]: "high" } }, 8000);
  const p7_pickModel = R.stampPick(E.nextPinRecord(p7_pickFail, { efforts: {}, model: "opus" }, { ok: true }, 9100), { efforts: {}, model: "opus" }, 9100);
  const p7_s2 = R.settleFailedPost(p7_pickModel, p7_planned, p7_fail);
  ok(p7_pickFail.error === "tracked" && p7_pickFail.picks[EC] === 8000 && p7_pickFail.efforts.length === 0 && p7_pickModel.error === undefined && p7_pickModel.model === true && p7_s2 && p7_s2.efforts.length === 0 && p7_s2.model === true && p7_s2.picks[EC] === 8000 && p7_s2.openFix === undefined, "★★같은 칸의 직접 선택이 거절되고, 이어 다른 칸의 선택이 성공해 실패 이유가 지워져도 쓰지 못한 칸은 소유가 아님(구현 검증: 실패 이유는 프로젝트에 하나뿐이라 다른 칸의 성공이 지운다 — 그것을 근거로 삼던 판정이 뚫렸다)");
  // 파일은 썼고 뒤 기록만 실패한 경우 — 번 소유를 더한다(그사이 다른 칸이 적혔어도)
  const p7_s3 = R.settleFailedPost({ ...p7_mid }, p7_planned, p7_okd);
  ok(p7_s3 && p7_s3.efforts.join() === F52 && p7_s3.auto[EC] === 510 && p7_s3.auto.model === 900 && p7_s3.openFix.length === 1 && p7_s3.model === true && p7_mid.efforts.length === 0, "★파일은 썼고 뒤 기록만 실패한 경우에는 그 칸의 소유를 더함 · 적은 때는 뒤 기록의 값으로 · 기억은 그대로");
  const p7_rel = R.settleFailedPost({ efforts: [], ts: 9, released: true, picks: { "*": 700 } }, p7_planned, p7_okd);
  ok(p7_rel && p7_rel.released === true && p7_rel.efforts.join() === F52 && p7_rel.picks["*"] === 700 && p7_rel.auto === undefined && R.settleFailedPost({ efforts: [F52], ts: 9, auto: { [EC]: 510 }, openFix: p7_part }, p7_planned, p7_okd) === null, "그사이 사용자가 고정을 풀었어도 실제로 쓴 칸은 소유로 적음(풀어 둠 표시는 그대로 — 화면에 고정 칸으로 보여 다시 풀 수 있게) · 이미 맞춰져 있으면 고칠 것 없음");
  const p7_m = R.settleFailedPost({ efforts: [], ts: 7, picks: { [EC]: 800 } }, { efforts: [], ts: 2 }, { efforts: [], ts: 3, model: true });
  ok(p7_m && p7_m.model === true && p7_m.picks[EC] === 800, "모델 칸도 같은 규칙(쓴 뒤의 기록에만 있는 소유를 더함)");
  ok(R.settleFailedPost({ efforts: [], ts: 9, released: true, picks: { "*": 700 } }, { efforts: [F52], ts: 2 }, { efforts: [F52], ts: 3 }) === null && R.settleFailedPost({ efforts: [], ts: 9, released: true, picks: { "*": 700 } }, { efforts: [], ts: 2, model: true }, { efforts: [], ts: 3, model: true }) === null, "앞 기록에 이미 있던 소유는 이번에 번 것이 아니므로 더하지 않음 — 그사이 풀기가 그 칸을 지웠으면 되살리지 않는다(강도 칸 · 모델 칸)");
  ok(R.settleFailedPost({ efforts: [], ts: 7, picks: { [EC]: 800 } }, { efforts: [], ts: 2 }, { efforts: [], ts: 3, error: "tracked" }) === null, "뒤 기록에 모델 소유가 없으면(모델 칸을 쓰지 않음) 모델 소유를 더하지 않음");
  // ★구현 검증 5회차 ②: 살아 있는 기억이 지키는 칸을 하네스가 다시 적으면 그 칸의 기억을 거둔다
  const p5_parts = R.openFixWith(undefined, eAt, mAt, F52, 1000, F52);
  const p5_wE = { act: "write", key: F52, level: "high", from: "xhigh" }, p5_wM = { act: "write", model: "claude-sonnet-4-6", from: F52 };
  ok(partOf(R.supersedeOpenFix(p5_parts, p5_wE, noneP, F52), EC) === undefined && partOf(R.supersedeOpenFix(p5_parts, p5_wE, noneP, F52), "model").stale === "opus" && partOf(R.supersedeOpenFix(p5_parts, noneP, p5_wM, undefined), "model") === undefined && partOf(R.supersedeOpenFix(p5_parts, noneP, p5_wM, undefined), EC).stale === "medium" && R.supersedeOpenFix(p5_parts, { act: "write", key: M55, level: "high", from: "low" }, noneP, M55).length === 2 && R.supersedeOpenFix(p5_parts, p5_wE, p5_wM, F52) === undefined && R.supersedeOpenFix(p5_parts, noneP, noneP, F52).length === 2 && R.supersedeOpenFix(undefined, p5_wE, p5_wM, F52) === undefined, "★★하네스가 그 칸을 다시 적으면(창이 켜진 뒤의 답을 따라) 그 칸의 기억을 거둠 — 다른 칸의 기억은 그대로 · 적지 않으면 그대로(구현 검증 5회차)");
  const g3c = now0(recOf([{ ...partOf(ofx, EC), until: 3000 }, { cell: "model", stale: "opus", at: 4000 }]), { opened: 3000, trail: trOf("xhigh", 3500), lastAny: 3500 });
  ok(g3c.changed === true && g3c.fix.length === 1 && partOf(g3c.fix, "model").at === 4000 && partOf(g3c.fix, "model").until === undefined, "★칸마다 따로 — 이 창이 켜지기 전에 고친 칸은 이 창의 답으로 풀리고, 이 창이 켜진 뒤에 고친 칸은 남음(이 창은 그 칸의 고치기 전 값으로 돌 수 있다)");
  const g4 = now0(recOf(ofx), { trail: trOf("high", 2000), lastAny: 2000 });
  ok(g4.changed === true && partOf(g4.fix, EC) === undefined && partOf(g4.fix, "model").stale === "opus", "★고친 창에서 그 모델이 고치기 전 값이 아닌 강도로 답하면 강도 기억을 품(그 대화는 더는 낡은 강도로 돌지 않는다) — 모델 기억은 그대로");
  ok(partOf(now0(recOf(ofx), { trail: trOf("medium", 2000), lastAny: 2000 }).fix, EC).stale === "medium" && partOf(now0(recOf(ofx), { trail: trOf("high", 2000, M55), lastAny: 2000 }).fix, EC).stale === "medium" && partOf(now0(recOf(ofx), { trail: trOf("high", 900), lastAny: 900 }).fix, EC).stale === "medium", "고치기 전 값으로 답함 · 다른 모델의 답 · 고치기 전의 답으로는 풀지 않음");
  ok(partOf(now0(recOf(ofx), { trail: trOf("xhigh", 2000, "claude-fable-5-1"), lastAny: 2000 }).fix, "model").stale === "opus", "모델 기억은 '다른 모델로 답했다'로는 풀지 않음(이어서 하던 대화는 제 모델로 답해도 그 창의 새 대화는 고치기 전 모델로 시작할 수 있다)");
  const gPe = now0(recOf(ofx, { [EC]: 1001 })), gPm = now0(recOf(ofx, { model: 1001 }));
  ok(partOf(gPe.fix, EC) === undefined && partOf(gPe.fix, "model").stale === "opus" && partOf(gPm.fix, "model") === undefined && partOf(gPm.fix, EC).stale === "medium", "★고친 뒤에 사용자가 그 칸을 직접 고른 기록이 생기면 그 칸의 기억을 품(강도·모델 따로)");
  const gTag = now0(recOf(ofx, { [EC + "[1m]"]: 1001 }));
  ok(gTag.changed === false && partOf(gTag.fix, EC).stale === "medium", "★★꼬리표만 다른 칸([1m])을 고르거나 지운 기록으로는 기본 칸의 기억을 풀지 않음 — 직접 고정은 고른 이름 그대로의 칸에 적는다(구현 검증 1회차)");
  ok(now0(recOf(ofx, { [EC]: 1000, model: 999, ["e:" + M55]: 5000 })).changed === false && now0(recOf(ofx, { "*": 1001 })).fix === undefined && now0(recOf(ofx, { [EC]: 1001, model: 1001 })).fix === undefined, "고치기 전(같은 순간 포함)의 고른 기록·다른 모델 칸의 기록으로는 풀지 않음 · 풀기를 했으면 전부 품 · 다 풀리면 없음");
  const gAt = now0(recOf([partOf(ofx, EC), { cell: "model", stale: "opus", at: 5000 }], { [EC]: 3000, model: 3000 }));
  ok(partOf(gAt.fix, EC) === undefined && partOf(gAt.fix, "model").stale === "opus", "고른 기록은 칸마다 그 칸을 고친 때와 견줌(나중에 고친 칸은 그 전의 고른 기록으로 풀리지 않음)");
  ok(now0(recOf(ofx, { "*": 5 }, { released: true })).fix === undefined && now0(recOf(ofx, { "*": 5 }, { released: true })).changed === true && now0({ efforts: [], ts: 1 }).fix === undefined && now0({ efforts: [], ts: 1 }).changed === false && now0(undefined).fix === undefined, "풀어 둔 프로젝트의 기억은 없는 것으로(지울 것) · 기억이 없으면 고쳐 적을 것도 없음");
  const gBad = now0(recOf([null, { cell: "model" }, { cell: "model", stale: "opus", at: "x" }, partOf(ofx, "model")]));
  ok(now0(recOf({ at: 1000, effort: { key: F52, cell: F52, stale: "medium" } })).fix === undefined && now0(recOf({ at: 1000 })).changed === true && now0(recOf([])).fix === undefined && now0(recOf([])).changed === true && gBad.fix.length === 1 && gBad.changed === true && partOf(gBad.fix, "model").stale === "opus", "기록의 꼴을 알 수 없거나 비었으면 버림(고쳐 적을 것으로 알림) · 성한 칸은 남김");
  // ★구현 검증 2회차 ①: 두 확인 사이에 xhigh 로 두 번 답한 뒤 medium 으로 돌아옴 — 마지막 답(medium)만 보면 '낡은 값으로 도는 창'으로 보이지만, 고친 뒤에 xhigh 로 답한 적이 있으므로 그 대화는 낡은 강도에 묶여 있지 않다
  const p2_rowA = (model, effort, ts) => JSON.stringify({ type: "assistant", cwd: p2_wsP, isSidechain: false, timestamp: new Date(ts).toISOString(), effort, message: { model, role: "assistant", content: [] } });
  const p2_wsP = "D:/fake/proj9"; // 판독만 하는 가짜 폴더 이름(파일을 쓰지 않는다)
  const p2_T9 = Date.parse("2026-12-04T10:00:00.000Z");
  const p2_back = E.parseEffortTrail([p2_rowA(F52, "xhigh", p2_T9 + 3000), p2_rowA(F52, "xhigh", p2_T9 + 6000), p2_rowA(F52, "medium", p2_T9 + 12000)].join("\n"), p2_wsP, normWs, null);
  const p2_fixT9 = [{ cell: EC, key: F52, stale: "medium", at: p2_T9 }, { cell: "model", stale: "opus", at: p2_T9 }];
  const p2_gBack = R.openFixNow(recOf(p2_fixT9), p2_back, p2_T9 + 12000, p2_T9 - 1000);
  ok(p2_back.last.effort === "medium" && p2_back.seen[F52 + "|xhigh"] === p2_T9 + 6000 && p2_back.seen[F52 + "|medium"] === p2_T9 + 12000 && p2_gBack.changed === true && partOf(p2_gBack.fix, EC) === undefined && partOf(p2_gBack.fix, "model").stale === "opus", "★★고친 뒤에 다른 강도(xhigh)로 답한 적이 있으면, 마지막 답이 고치기 전 값(medium)이어도 강도 기억을 품 — 두 확인 사이의 답도 본다(구현 검증 2회차)");
  const p2_onlyStale = E.parseEffortTrail([p2_rowA(F52, "xhigh", p2_T9 - 5000), p2_rowA(F52, "medium", p2_T9 + 12000)].join("\n"), p2_wsP, normWs, null);
  const p2_otherModel = E.parseEffortTrail([p2_rowA(M55, "xhigh", p2_T9 + 3000), p2_rowA(F52, "medium", p2_T9 + 12000)].join("\n"), p2_wsP, normWs, null);
  ok(partOf(R.openFixNow(recOf(p2_fixT9), p2_onlyStale, p2_T9 + 12000, p2_T9 - 1000).fix, EC).stale === "medium" && partOf(R.openFixNow(recOf(p2_fixT9), p2_otherModel, p2_T9 + 12000, p2_T9 - 1000).fix, EC).stale === "medium", "고치기 전의 xhigh 답 · 다른 모델의 xhigh 답으로는 풀지 않음(고친 뒤 · 그 모델의 답만)");
  const p2_incr = E.parseEffortTrail(p2_rowA(F52, "medium", p2_T9 + 12000), p2_wsP, normWs, E.parseEffortTrail([p2_rowA(F52, "xhigh", p2_T9 + 3000)].join("\n"), p2_wsP, normWs, null));
  ok(p2_incr.seen[F52 + "|xhigh"] === p2_T9 + 3000 && partOf(R.openFixNow(recOf(p2_fixT9), p2_incr, p2_T9 + 12000, p2_T9 - 1000).fix, EC) === undefined && E.parseEffortTrail(p2_rowA(F52 + "[1m]", "high", p2_T9), p2_wsP, normWs, null).seen[F52 + "[1m]|high"] === p2_T9, "판독은 조각을 이어 읽어도 그 기록을 이어 감 · 모델 이름은 답에 적힌 그대로 적음(꼬리표만 다른 모델은 따로)");
  // ★구현 검증 2회차 ②: 고친 뒤에 이 대화에서 사용자가 '고치기 전 모델'을 일부러 고른 기록(대화 기록의 모델 선택 줄)이 있으면 모델 기억을 푼다 — 공용 값이 이미 그 모델이면 고정 기록에는 고른 흔적이 없다
  const p2_nowC = (cmd) => R.openFixNow(recOf(ofx), trOf("xhigh", 500), 500, 900, cmd, BI.modelFamily);
  const p3_c1 = p2_nowC({ model: "opus", ts: 1001 }), p3_recM = recOf([{ cell: "model", stale: "claude-opus-5-5", to: F52, at: 1000 }]);
  ok(p3_c1.changed === true && partOf(p3_c1.fix, "model").stale === "opus" && partOf(p3_c1.fix, "model").until === 1001 && partOf(p3_c1.fix, EC).stale === "medium" && partOf(p3_c1.fix, EC).until === undefined && partOf(p2_nowC({ model: "claude-opus-5-5[1m]", ts: 1001 }).fix, "model").until === 1001 && partOf(R.openFixNow(p3_recM, trOf("xhigh", 500), 500, 900, { model: "`claude-opus-5-5`", ts: 1001 }, BI.modelFamily).fix, "model").until === 1001 && partOf(R.openFixNow(p3_recM, trOf("xhigh", 500), 500, 900, { model: "`claude-opus-5-1`", ts: 1001 }, BI.modelFamily).fix, "model").until === undefined, "★★고친 뒤에 대화 안에서 고치기 전 모델(opus)을 고른 기록이 있으면 '그때부터의 답은 믿는다'로 적음(별칭·정식 이름 모두 · 이름이 역따옴표로 싸여 있어도 · 정식 이름끼리는 판이 다르면 다른 모델) — 기억을 그 자리에서 지우지는 않는다 · 강도 기억은 그대로(구현 검증 2·3회차)");
  const p3_after = R.openFixNow(recOf(ofx), { ...trOf("xhigh", 1500, M55), turnAt: 1400, promptAt: 1400 }, 1500, 900, { model: "opus", ts: 1001 }, BI.modelFamily), p3_before = R.openFixNow(recOf(ofx), trOf("xhigh", 950, M55), 950, 900, { model: "opus", ts: 1001 }, BI.modelFamily);
  ok(partOf(p3_after.fix, "model") === undefined && partOf(p3_after.fix, EC).stale === "medium" && partOf(p3_before.fix, "model").until === 1001 && R.holdStaleSession(p3_before.fix, noneP, mStale, 950, BI.modelFamily).m.why === "stale-session" && R.holdStaleSession(p3_c1.fix, noneP, mStale, 1001, BI.modelFamily).m.act === "write", "★★모델을 고른 때부터의 답이 오면 모델 기억이 풀림 · 고르기 전에 나온 답으로는 여전히 되돌리지 않음(구현 검증 3회차: 고르자마자, 고르기 전의 다른 판 답이 저장됐다)");
  const p3_late = R.openFixNow(recOf(prevU), trOf("xhigh", 500), 500, 9000, { model: "opus", ts: 5000 }, BI.modelFamily), p3_early = R.openFixNow(recOf(prevU), trOf("xhigh", 500), 500, 9000, { model: "opus", ts: 2000 }, BI.modelFamily);
  ok(partOf(p3_late.fix, "model").until === 3000 && p3_late.changed === false && partOf(p3_early.fix, "model").until === 2000 && partOf(p3_early.fix, EC).until === 3000, "믿기 시작하는 때는 더 이른 쪽(이미 그 뒤에 켜진 창이 있으면 그때 그대로 · 고른 때가 더 이르면 그때로 · 강도 칸은 건드리지 않음)");
  ok(partOf(p2_nowC({ model: "opus", ts: 1000 }).fix, "model").until === undefined && p2_nowC({ model: "opus", ts: 1000 }).changed === false && partOf(p2_nowC({ model: "fable", ts: 1001 }).fix, "model").until === undefined && partOf(p2_nowC(null).fix, "model").until === undefined && partOf(R.openFixNow(recOf(ofx), trOf("xhigh", 500), 500, 900, { model: "opus", ts: 1001 }).fix, "model").until === undefined, "고치기 전(같은 순간 포함)의 선택 · 다른 모델을 고른 기록 · 기록 없음 · 계열 판정이 없을 때는 그대로(믿기 시작하는 때를 적지 않음)");
  // ★구현 검증 3회차 ⑤: 꼬리표만 다른 모델([1m])의 답은 기본 모델 칸의 기억을 풀지 않는다 — [1m] 모델은 다른 강도 칸을 쓸 수 있다. 기억에는 그 고침이 따른 답의 모델 이름을 그대로 적어 두고, 그 이름의 답만 본다
  const p3_fixB = R.openFixWith(undefined, eAt, noneP, F52, p2_T9, F52), p3_fixT = R.openFixWith(undefined, eAt, noneP, F52, p2_T9, F52 + "[1m]");
  const p3_tag = E.parseEffortTrail([p2_rowA(F52 + "[1m]", "xhigh", p2_T9 + 3000), p2_rowA(F52 + "[1m]", "xhigh", p2_T9 + 6000), p2_rowA(F52, "medium", p2_T9 + 12000)].join("\n"), p2_wsP, normWs, null);
  const p3_tagLast = E.parseEffortTrail(p2_rowA(F52 + "[1m]", "xhigh", p2_T9 + 3000), p2_wsP, normWs, null);
  ok(partOf(p3_fixB, EC).model === F52 && partOf(p3_fixB, EC).to === "xhigh" && partOf(p3_fixT, EC).model === F52 + "[1m]" && partOf(R.openFixNow(recOf(p3_fixB), p3_tag, p2_T9 + 12000, p2_T9 - 1000).fix, EC).stale === "medium" && partOf(R.openFixNow(recOf(p3_fixB), p3_tagLast, p2_T9 + 3000, p2_T9 - 1000).fix, EC).stale === "medium" && partOf(R.openFixNow(recOf(p3_fixB), p2_back, p2_T9 + 12000, p2_T9 - 1000).fix, EC) === undefined && partOf(R.openFixNow(recOf(p3_fixT), p3_tag, p2_T9 + 12000, p2_T9 - 1000).fix, EC) === undefined, "★★[1m] 모델이 xhigh 로 답한 것으로는 기본 모델 칸의 기억이 풀리지 않음(마지막 답이어도 · 그 사이의 답이어도) — 이름이 정확히 같은 모델의 답만 본다(구현 검증 3회차)");
  // ★구현 검증 3회차 ①: 기억은 그 고침이 프로젝트에 그대로 있을 때만 막는다(계획의 '지금 값' = 기억의 '고쳐 적은 값') — 파일을 고치지 못한 채 남은 기억은 그 뒤의 정상 저장을 막지 않는다
  const p3_parts = R.openFixWith(undefined, eAt, mAt, F52, 1000, F52);
  ok(partOf(p3_parts, EC).to === "xhigh" && partOf(p3_parts, "model").to === F52 && R.holdStaleSession(p3_parts, { act: "write", key: F52, level: "medium", from: "xhigh" }, noneP, 2000, BI.modelFamily).e.why === "stale-session" && R.holdStaleSession(p3_parts, { act: "write", key: F52, level: "medium", from: "high" }, noneP, 2000, BI.modelFamily).e.act === "write" && R.holdStaleSession(p3_parts, noneP, { act: "write", model: "claude-opus-5-5", from: F52 + "[1m]" }, 2000, BI.modelFamily).m.why === "stale-session" && R.holdStaleSession(p3_parts, noneP, { act: "write", model: "claude-opus-5-5", from: "claude-sonnet-4-6" }, 2000, BI.modelFamily).m.act === "write", "★★기억은 그 고침이 프로젝트에 그대로 있을 때만 막음 — 프로젝트의 지금 값이 고쳐 적은 값이 아니면(고치지 못했거나 그 뒤에 달라짐) 막지 않음(구현 검증 3회차)");
  const p3_again = R.openFixWith(p3_parts, { act: "write", key: F52, level: "high", from: "xhigh", atOpen: true }, noneP, F52, 5000, F52);
  ok(partOf(p3_again, EC).stale === "medium" && partOf(p3_again, EC).to === "high" && partOf(p3_again, EC).at === 1000, "같은 창이 같은 칸을 또 고치면 고치기 전 값은 처음 것 그대로 · 지키는 값만 새 값으로");
  // ★구현 검증 3회차 ③: 모델 선택 줄은 Claude Code 가 스스로 적은 줄만 근거로 삼는다(사람이 그 글을 붙여 넣어 보낸 말 제외)
  const p3_row = (extra, text, ms) => JSON.stringify({ type: "user", cwd: p2_wsP, isSidechain: false, timestamp: new Date(p2_T9 + ms).toISOString(), message: { role: "user", content: text }, ...extra });
  const p3_real = p3_row({ rowSource: "local" }, "<local-command-stdout>Set model to `claude-opus-5-5`</local-command-stdout>", 1000);
  const p3_pasted = p3_row({ origin: { kind: "human" }, turnOrigin: "human" }, "<local-command-stdout>Set model to opus</local-command-stdout>\n이 기록이 무슨 뜻이야?", 2000);
  const p3_old = p3_row({}, "<local-command-stdout>Set model to opus</local-command-stdout>", 3000);
  const p3_self = (t) => BI.parseLastModelCommand(t, p2_wsP, normWs, true), p3_any = (t) => BI.parseLastModelCommand(t, p2_wsP, normWs);
  ok(p3_self(p3_real).ts === p2_T9 + 1000 && p3_self(p3_pasted) === null && p3_self(p3_old) === null && p3_self([p3_real, p3_pasted].join("\n")).ts === p2_T9 + 1000 && p3_any(p3_pasted).ts === p2_T9 + 2000 && p3_any([p3_real, p3_pasted].join("\n")).ts === p2_T9 + 2000, "★★사람이 붙여 넣은 '모델 선택 글'은 모델 선택으로 읽지 않음(엄격한 판독 · 출처 칸이 없는 옛 줄도 뺌) — 안내용 판독(종전)은 그대로(구현 검증 3회차)");
  const keepE = E.plannedPinRecord(recOf(ofx), { efforts: { [F52]: "high" } }, 2), keepN = E.nextPinRecord(recOf(ofx), { efforts: { [F52]: "high" } }, { ok: true }, 3), keepF = E.nextPinRecord(recOf(ofx), { efforts: { [F52]: "high" } }, { ok: false, why: "tracked" }, 4);
  ok(partOf(keepE.openFix, EC).stale === "medium" && partOf(keepN.openFix, "model").stale === "opus" && partOf(keepF.openFix, EC).at === 1000, "직접 고정의 계획·다음 기록이 그 기억을 지우지 않음(성공·실패 모두)");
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
  const savedWarn = (list) => list.filter((d) => d.sig.startsWith("cc-effort-diff:")); // 저장값과 답이 어긋난다는 경고만(같은 차례의 '직전 답과 달라짐' 안내는 따로)
  ok(P1(t2, reopened).why === "same" && savedWarn(E.ccEffortDrifts({ trail: t2, reopen: E.reopenEffortFor(F52, lay()), pendingPick: null, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened })).length === 0, "(재현 ④) 다시 연 직후: 고칠 것도 저장값 경고도 없음");
  // ⑤ 고치기 전 상태로 창을 다시 연 경우(2026-12-04 의 코덱드라이버 — 저장값: 모델 opus · Fable medium(적힌 때 기록 없음) / 지난 답: Fable xhigh): 다시 연 직후에 지난 답에 맞춰 고친다
  fs.writeFileSync(file, JSON.stringify({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } } }, null, 2));
  const warnBefore = savedWarn(E.ccEffortDrifts({ trail: t2, reopen: E.reopenEffortFor(F52, lay()), pendingPick: null, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened }));
  const legacyE = R.followEffortPlan({ trail: t2, actualMatches: true, layers: lay(), lastWriteMs: 0, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened });
  const legacyM = R.followModelPlan({ trail: t2, actualMatches: true, local: E.readSettingsLayer(file), project: absent, lastWriteMs: 0, familyOf: BI.modelFamily, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened });
  ok(warnBefore.length === 1 && warnBefore[0].sig === "cc-effort-diff:" + F52 + ":xhigh!medium" && warnBefore[0].popup === true && legacyE.act === "write" && legacyE.atOpen === true && legacyE.level === "xhigh" && legacyE.from === "medium" && legacyM.act === "write" && legacyM.atOpen === true && legacyM.model === F52 && legacyM.from === "opus", "★(재현 ⑤) 낡은 값으로 다시 연 직후: 경고만 낼 일이 아니라 지난 답에 맞춰 고칠 일로 판정(강도 medium → xhigh · 모델 opus → Fable 5.2)");
  const ch5 = R.followChange(legacyE, legacyM, E.readSettingsLayer(file));
  ok(E.applyProjectPin(ws, ch5, undefined, () => ({ ok: true })).ok === true, "(재현 ⑤) 프로젝트 파일에 적음");
  const after5 = E.readSettingsLayer(file).json;
  ok(after5.model === F52 && after5.modelSettings[F52].effortLevel === "xhigh" && after5.modelSettings[M55].effortLevel === "xhigh" && E.reopenEffortFor(t2.last.model, lay()).level === t2.last.effort && savedWarn(E.ccEffortDrifts({ trail: t2, reopen: E.reopenEffortFor(F52, lay()), pendingPick: null, nowMs: Date.now(), freshMs: FRESH, openedAtMs: reopened })).length === 0, "★★(재현 ⑤) 고친 뒤: 파일 = 모델 Fable 5.2 · Fable 강도 xhigh · 다시 열 때 값 = 마지막 답 · 저장값 경고 없음 — 창을 다시 불러오면 지난 값 그대로 열린다");
  const fix5 = R.openFixWith(undefined, legacyE, legacyM, Object.keys(ch5.efforts)[0], reopened + 1000);
  const txt5 = E.openFixedText(E.pinNoticeParts(ch5, { model: legacyM.from, efforts: { [F52]: legacyE.from } }));
  ok(txt5.ko === "Claude: 이 프로젝트에 저장된 값이 지난 답과 달라서, 지난 답에 맞춰 고쳤어요(모델 opus → " + F52 + " · fable-5-2 강도 medium → xhigh). 이 창은 고치기 전 값으로 열렸을 수 있어요 — 창을 다시 불러오면 고친 값으로 열립니다." && /corrected to match it \(model opus → /.test(txt5.en) && /reload the window to open with the corrected ones/.test(txt5.en), "★(재현 ⑤) 알림 글: 무엇을 무엇으로 고쳤는지 · 이 창은 고치기 전 값으로 열렸을 수 있음 · 다시 불러오면 고친 값으로 열림");
  // 그 창을 다시 불러오지 않고 말을 보냈더니 고치기 전 값(medium)으로 답이 나감 → 그 답으로 프로젝트 값을 되돌리지 않는다
  const tm0 = E.parseEffortTrail([say(900000), line(F52, "medium", 901000)].join("\n"), ws, normWs, t2);
  const tm = { ...tm0, last: { ...tm0.last, ts: reopened + 5000 }, turnAt: reopened + 4000, promptAt: reopened + 4000 };
  const pm = R.followEffortPlan({ trail: tm, actualMatches: true, layers: lay(), lastWriteMs: reopened + 1000, nowMs: reopened + 6000, freshMs: FRESH, openedAtMs: reopened });
  ok(pm.act === "write" && pm.level === "medium" && pm.atOpen === undefined && R.holdStaleSession(fix5, pm, { act: "none", why: "same" }, tm.last.ts, BI.modelFamily).e.why === "stale-session" && R.holdStaleSession(fix5.map((p) => ({ ...p, until: reopened + 9000 })), pm, { act: "none", why: "same" }, tm.last.ts, BI.modelFamily).e.why === "stale-session", "★(재현 ⑤) 다시 불러오지 않은 창이 고치기 전 값(medium)으로 답해도 프로젝트 값(xhigh)을 되돌리지 않음(이 판정이 없으면 medium 으로 되돌아간다) — 그 뒤 창을 다시 불러와도(새 창이 그 답보다 나중에 켜짐) 그 답으로는 되돌리지 않음");
  const warnHeld = savedWarn(E.ccEffortDrifts({ trail: tm, reopen: E.reopenEffortFor(F52, lay()), pendingPick: null, nowMs: reopened + 6000, freshMs: FRESH, openedAtMs: reopened }));
  ok(warnHeld.length === 1 && warnHeld[0].sig.startsWith("cc-effort-diff:") && !warnHeld[0].popup && /최근 답은 강도 'medium'인데 이 프로젝트에 고정된 값은 'xhigh'예요/.test(warnHeld[0].ko), "(재현 ⑤) 그동안에는 '최근 답은 medium · 고정된 값은 xhigh' 경고가 사실대로 남음");
  // 그 창에서 xhigh 로 답이 나가면 값이 같아 할 일 없음
  const t3 = E.parseEffortTrail([say(900000), line(F52, "xhigh", 901000)].join("\n"), ws, normWs, t2);
  ok(R.followEffortPlan({ trail: { ...t3, last: { ...t3.last, ts: reopened + 5000 } }, actualMatches: true, layers: lay(), lastWriteMs: reopened + 1000, nowMs: reopened + 6000, freshMs: FRESH, openedAtMs: reopened }).why === "same", "(재현 ⑤) 그 창이 xhigh 로 답하면 고친 값과 같아 할 일 없음");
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
  const fOwn = new Set(), fNotes = [], fOpenNotes = [], fState = { enabled: true, lockBusy: false, guardOk: true, openedAt: 0 };
  // fixMap = 다시 연 직후에 고친 창이 경고 줄에 남길 글(산출물의 ccOpenFixNote 자리 · 고친 칸의 기억 자체는 고정 기록의 openFix 에 있다) · fOpenNotes = 다시 연 직후에 고쳤다는 창 알림
  const mkFollow = (failMap, fixMap = new Map(), retryMap = new Map()) => new Function("ccPinEnabled", "isOwnWorkspaceFolder", "normWs", "readCcPinRecords", "readSettingsLayer", "projectLocalFile", "projectSharedFile", "claudeSettingsFile", "followEffortPlan", "followModelPlan", "followChange", "followPlanSig", "followRetryDue", "CC_FOLLOW_RETRY_MS", "lastWriteFor", "stampAuto", "trailMatchesActual", "modelFamily", "DRIFT_FRESH_MS", "CC_OPENED_AT_REF", "ccFollowFailed", "projectPinGitGuard", "withCcPinLock", "plannedPinRecord", "nextPinRecord", "applyProjectPin", "atomicWrite", "CC_PIN_FILE", "recordCcFollow", "openFixWith", "openFixNow", "holdStaleSession", "ccPinRetry", "supersedeOpenFix", "settleFailedPost", "NO_PIN_CHANGE", "openFixedText", "pinNoticeParts", "ccOpenFixNote", "noteCcOpenFixed", `
    let lastDriftSync = 1;
    return ${fseg.replace(/^function maybeFollowCc\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\.|brain_intent_1\./g, "").replace(/CC_OPENED_AT/g, "CC_OPENED_AT_REF.v")};`)(() => fState.enabled, (w) => fOwn.has(normWs(w)), normWs, fRecs, E.readSettingsLayer, E.projectLocalFile, E.projectSharedFile, () => fSettings, R.followEffortPlan, R.followModelPlan, R.followChange, R.followPlanSig, R.followRetryDue, 60000, R.lastWriteFor, R.stampAuto, E.trailMatchesActual, BI.modelFamily, FRESH, { get v() { return fState.openedAt; } }, failMap, () => (fState.guardOk ? { ok: true } : { ok: false, why: "tracked" }), (w, fn) => (fState.lockBusy ? { ok: false } : { ok: true, result: fn() }), E.plannedPinRecord, E.nextPinRecord, E.applyProjectPin, (f, t) => { fState.writes = (fState.writes || 0) + 1; if (fState.failWrite && fState.failWrite(fState.writes)) return false; fs.writeFileSync(f, t); return true; }, fPin, (_w, c, from, answer, lo) => fNotes.push({ c, from, answer, lo }), R.openFixWith, R.openFixNow, R.holdStaleSession, retryMap, R.supersedeOpenFix, R.settleFailedPost, { efforts: {} }, E.openFixedText, E.pinNoticeParts, fixMap, (t) => fOpenNotes.push(t));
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
  ok(fNotes.length === 1 && E.pinNoticeParts(fNotes[0].c, fNotes[0].from).ko.join(" · ") === "모델 opus → " + F52 + " · fable-5-2 강도 medium → xhigh", "★(실행) 무엇을 무엇으로 고쳤는지 바꿈 기록에 한 번 남김(바꾸지 않았는데 달라진 답이면 노란 경고가 말한다)");
  ok(fNotes[0].answer.ts === scanX.trail.last.ts && fNotes[0].lo.effort === 0 && fNotes[0].lo.model === 0, "(실행) 어느 답을 따랐는지와 그 칸이 앞서 적힌 때를 함께 남김(그 사이에 이 창에서 바꿨는지 가리는 범위)");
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
  // ── 다시 연 직후(사용자 실보고 2026-12-04 · 코덱드라이버 꼴): 저장값 = 모델 opus · Fable medium(적힌 때 기록 없음) · 지난 답 = Fable xhigh · 이 창은 그 답 뒤에 켜짐 ──
  const mkScan = (model, effort, ansMs, turnMs) => ({ cmd: null, actual: { model, ts: ansMs }, trail: { last: { model, effort, ts: ansMs }, change: null, turnAt: turnMs, promptAt: turnMs } });
  const openCase = () => mkP({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } }, permissions: { allow: ["Z"] } }, { efforts: [M55, F52], ts: 1, model: true });
  fState.openedAt = nowR - 1000; // 창 1: 지난 답(5초 전) 뒤 · 고치기 전에 켜짐(고침은 실제 지금 시각에 일어난다)
  const op = openCase();
  const noteO = new Map(), runO = mkFollow(new Map(), noteO), nN0 = fNotes.length, nO0 = fOpenNotes.length;
  const ro = runO(op, scanX);
  const opJ = cellOf(op), opRec = fRecs()[normWs(op)], opNote = noteO.get(normWs(op));
  ok(ro && ro.model === true && ro.effort === true && opJ.model === F52 && opJ.modelSettings[F52].effortLevel === "xhigh" && opJ.modelSettings[M55].effortLevel === "xhigh" && opJ.permissions.allow[0] === "Z", "★★(실행) 다시 연 직후: 경고만 내지 않고 프로젝트 파일을 지난 답에 맞춰 고침(모델 opus → Fable 5.2 · Fable 강도 medium → xhigh · 다른 칸과 권한 규칙은 그대로)");
  ok(fOpenNotes.length === nO0 + 1 && fNotes.length === nN0 && fOpenNotes[nO0].ko === "Claude: 이 프로젝트에 저장된 값이 지난 답과 달라서, 지난 답에 맞춰 고쳤어요(모델 opus → " + F52 + " · fable-5-2 강도 medium → xhigh). 이 창은 고치기 전 값으로 열렸을 수 있어요 — 창을 다시 불러오면 고친 값으로 열립니다.", "★(실행) 고친 사실과 '창을 다시 불러오면 고친 값으로 열린다'를 창에 한 번 알림(평소의 '고정했어요' 잠깐 알림 대신)");
  ok(opRec.openFix.length === 2 && partOf(opRec.openFix, EC).key === F52 && partOf(opRec.openFix, EC).stale === "medium" && partOf(opRec.openFix, "model").stale === "opus" && partOf(opRec.openFix, EC).at >= nowR && partOf(opRec.openFix, EC).until === undefined && partOf(opRec.openFix, "model").until === undefined && opRec.auto["e:" + F52] >= nowR && opNote && opNote.cells.length === 2 && opNote.cells.every((c) => partOf(opRec.openFix, c.cell).at === c.at) && /^cc-open-fixed:/.test(opNote.sig) && opNote.ko === fOpenNotes[nO0].ko, "★(실행) 고친 칸과 고치기 전 값을 고정 기록에 남김(창이 아니라 기록 — 창을 다시 불러와도 남는다) · 경고 줄에 남길 글은 같은 글");
  ok(E.reopenEffortFor(F52, { local: E.readSettingsLayer(E.projectLocalFile(op)), project: absent, user: E.readSettingsLayer(fSettings) }).level === "xhigh" && runO(op, scanX) === null && fOpenNotes.length === nO0 + 1, "★(실행) 그 뒤 다시 열 때 값 = 지난 답(xhigh) · 다시 확인해도 또 쓰거나 또 알리지 않음");
  // 창 1 을 다시 불러오지 않고 말을 보냄 → 고치기 전 값(medium)으로 답함(고친 뒤에 시작된 차례) → 그 답으로 되돌리지 않는다
  const staleMed = mkScan(F52, "medium", nowR + 70000, nowR + 65000);
  ok(runO(op, staleMed) === null && cellOf(op).modelSettings[F52].effortLevel === "xhigh" && fNotes.length === nN0 && partOf(fRecs()[normWs(op)].openFix, EC).stale === "medium", "★★(실행) 다시 불러오지 않은 창이 고치기 전 값(medium)으로 답해도 프로젝트 값(xhigh)을 되돌리지 않음");
  // 창 1 을 닫는 순간의 확인도 같다
  ok(runO(op, staleMed, true) === null && cellOf(op).modelSettings[F52].effortLevel === "xhigh", "(실행) 닫는 순간의 확인도 되돌리지 않음");
  // ★구현 검증 1회차의 순서: 그 뒤 창을 다시 불러옴(창 2 — 낡은 값의 답보다 나중에 켜짐) → 새 창의 첫 확인이 그 답을 보고 되돌리면 안 된다
  fState.openedAt = nowR + 80000;
  const runO2 = mkFollow(new Map(), new Map()), nO2a = fOpenNotes.length;
  ok(runO2(op, staleMed) === null && cellOf(op).modelSettings[F52].effortLevel === "xhigh" && cellOf(op).model === F52 && fOpenNotes.length === nO2a && partOf(fRecs()[normWs(op)].openFix, EC).until === nowR + 80000 && partOf(fRecs()[normWs(op)].openFix, "model").until === nowR + 80000 && partOf(fRecs()[normWs(op)].openFix, EC).stale === "medium", "★★(실행) 낡은 값으로 한 번 답한 뒤 창을 다시 불러와도, 새 창이 그 답으로 프로젝트 값을 되돌리지 않음(기억이 기록에 있어 남고, 새 창이 켜진 때를 적어 둠)");
  // 창 2 는 고친 값으로 열렸다 → xhigh 로 답함 → 기억을 풂 → 그 뒤 medium 으로 답하면(사용자가 고른 것) 따라간다
  ok(runO2(op, mkScan(F52, "xhigh", nowR + 90000, nowR + 85000)) === null && fRecs()[normWs(op)].openFix === undefined && cellOf(op).modelSettings[F52].effortLevel === "xhigh", "★(실행) 새 창에서 답이 나오면 기억을 품(그 뒤의 답은 고친 값으로 열린 대화의 것)");
  const ro2m = runO2(op, mkScan(F52, "medium", nowR + 100000, nowR + 95000));
  ok(ro2m && ro2m.effort === true && cellOf(op).modelSettings[F52].effortLevel === "medium", "★(실행) 그 뒤 새 창이 medium 으로 답하면(사용자가 고른 값) 평소대로 따라감 — 기억이 영영 막지 않는다");
  // 모델 쪽 같은 순서: 창 1 이 고치기 전 모델(opus)로 답함 → 그대로 · 다시 불러온 창 2 의 첫 확인도 그대로
  fState.openedAt = nowR - 1000;
  const opM = openCase();
  const runM1 = mkFollow(new Map(), new Map());
  runM1(opM, scanX);
  const opusAns = mkScan(M55, "xhigh", nowR + 70000, nowR + 65000);
  ok(cellOf(opM).model === F52 && runM1(opM, opusAns) === null && cellOf(opM).model === F52, "★(실행) 다시 불러오지 않은 창이 고치기 전 모델(opus)로 답해도 프로젝트 모델(Fable 5.2)을 되돌리지 않음");
  fState.openedAt = nowR + 80000;
  ok(mkFollow(new Map(), new Map())(opM, opusAns) === null && cellOf(opM).model === F52 && partOf(fRecs()[normWs(opM)].openFix, "model").stale === "opus", "★★(실행) 그 뒤 창을 다시 불러와도 그 답으로 프로젝트 모델을 되돌리지 않음(구현 검증 1회차의 Opus 변형)");
  // 고친 창에서: 고치기 전 값이 아닌 다른 값(high)으로 답하면 평소대로 따라가고 강도 기억을 푼다 → 그 뒤 medium 도 따라간다
  fState.openedAt = nowR - 1000;
  const opH = openCase();
  const runH = mkFollow(new Map(), new Map()), nNH = fNotes.length;
  runH(opH, scanX);
  const roHigh = runH(opH, mkScan(F52, "high", nowR + 70000, nowR + 65000));
  ok(roHigh && roHigh.effort === true && cellOf(opH).modelSettings[F52].effortLevel === "high" && fNotes.length === nNH + 1 && partOf(fRecs()[normWs(opH)].openFix, EC) === undefined && partOf(fRecs()[normWs(opH)].openFix, "model").stale === "opus", "(실행) 고치기 전 값이 아닌 다른 값(high)으로 답하면 평소대로 따라감 · 강도 기억은 풀리고 모델 기억은 남음");
  const roMedH = runH(opH, mkScan(F52, "medium", nowR + 100000, nowR + 95000));
  ok(roMedH && roMedH.effort === true && cellOf(opH).modelSettings[F52].effortLevel === "medium", "(실행) 그 뒤에는 medium 도 따라감(그 대화는 더는 낡은 강도로 돌지 않는다)");
  // 고친 창에서: 사용자가 그 칸을 직접 고른 기록이 생기면(고친 뒤) 고치기 전 값도 따라간다
  const opP = openCase();
  const runP = mkFollow(new Map(), new Map());
  runP(opP, scanX);
  setRec(opP, R.stampPick(fRecs()[normWs(opP)], { efforts: { [F52]: "xhigh" } }, Date.now() + 50000));
  const roP = runP(opP, mkScan(F52, "medium", nowR + 70000, nowR + 65000));
  ok(roP && roP.effort === true && cellOf(opP).modelSettings[F52].effortLevel === "medium" && partOf(fRecs()[normWs(opP)].openFix, EC) === undefined && partOf(fRecs()[normWs(opP)].openFix, "model").stale === "opus", "★(실행) 고친 뒤에 사용자가 그 강도 칸을 직접 고른 기록이 생기면 그 칸은 더 지키지 않음(medium 도 따라감) · 모델 기억은 그대로");
  // ★구현 검증 1회차: 꼬리표만 다른 칸([1m])을 지운 선택 기록으로는 기본 칸의 기억이 풀리지 않는다
  const opT = openCase();
  const runT = mkFollow(new Map(), new Map());
  runT(opT, scanX);
  setRec(opT, R.stampPick(fRecs()[normWs(opT)], { efforts: { [F52 + "[1m]"]: null } }, Date.now() + 50000));
  ok(runT(opT, mkScan(F52, "medium", nowR + 70000, nowR + 65000)) === null && cellOf(opT).modelSettings[F52].effortLevel === "xhigh" && partOf(fRecs()[normWs(opT)].openFix, EC).stale === "medium", "★★(실행) 공용 설정의 [1m] 강도 선택을 지운 기록만으로는 기본 칸의 기억이 풀리지 않음 — 기본 Fable 이 medium 으로 답해도 xhigh 그대로");
  // 닫는 순간에 고친 것(이 창에서 답이 한 번도 없었음)은 알림·기억 없이 고치기만 — 다음에 열 때는 고친 값으로 열린다
  const oc = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 1 });
  const noteC = new Map(), nO1 = fOpenNotes.length, nN1 = fNotes.length;
  const rc = mkFollow(new Map(), noteC)(oc, scanX, true);
  ok(rc && rc.effort === true && cellOf(oc).modelSettings[F52].effortLevel === "xhigh" && fOpenNotes.length === nO1 && fNotes.length === nN1 && !noteC.has(normWs(oc)) && fRecs()[normWs(oc)].openFix === undefined, "(실행) 닫는 순간에 고친 것은 창 알림·잠깐 알림·기억 없이 고치기만");
  // 다시 연 직후에도 지키는 경우: 마지막 답 뒤에 직접 고르고 닫은 값(고른 때가 지난 답의 차례보다 나중)
  const ok2 = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } } }, { efforts: [F52], ts: 2, picks: { ["e:" + F52]: nowR - 1000 } });
  const nO2 = fOpenNotes.length;
  ok(mkFollow(new Map())(ok2, scanX) === null && cellOf(ok2).modelSettings[F52].effortLevel === "medium" && fOpenNotes.length === nO2, "★(실행) 다시 연 직후에도 마지막 답 뒤에 직접 고르고 닫은 값은 덮지 않음");
  // 경고 줄에 남기는 글 — 그 글이 아직 사실일 때만(구현 검증 1회차)
  const nseg = pick(outSrc, "function ccOpenFixedNoteFor(");
  ok(!!nseg, "(전제) 산출물에서 경고 줄 글 함수 추출");
  const noteFn = (noteMap, openedAt) => new Function("ccOpenFixNote", "normWs", "readCcPinRecords", "openFixNow", "CC_OPENED_AT", "modelFamily", `return ${nseg.replace(/^function ccOpenFixedNoteFor\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\.|brain_intent_1\./g, "")};`)(noteMap, normWs, fRecs, R.openFixNow, openedAt, BI.modelFamily);
  const opN = openCase();
  const noteN = new Map(), runN = mkFollow(new Map(), noteN);
  runN(opN, scanX);
  const noteOf = noteFn(noteN, nowR - 1000), sigN = noteN.get(normWs(opN)).sig;
  ok(noteOf(opN,scanX).sig === sigN && noteOf(opN,{ cmd: null, actual: null, trail: { last: null, change: null } }).sig === sigN && noteOf(oc, scanX) === null, "★(실행) 다시 연 직후에 고쳤다는 글은 이 창에서 첫 답이 나오기 전까지 경고 줄에 남음(고친 적 없는 폴더에는 없음)");
  ok(noteOf(opN,mkScan(F52, "medium", nowR + 70000, nowR + 65000)) === null && noteOf(opN,{ ...scanX, actual: { model: F52, ts: nowR + 70000 } }) === null, "★★(실행) 이 창에서 답이 나오면 내려감 — 그 답에 강도 칸이 없어도(구현 검증 1회차: 강도 칸 없는 첫 답 뒤에도 남았다)");
  const savedN = JSON.stringify(fRecs()[normWs(opN)]);
  setRec(opN, R.stampPick(fRecs()[normWs(opN)], { efforts: { [F52]: "low" } }, Date.now() + 50000)); // 첫 답 전에 Fable 강도를 low 로 직접 고름
  ok(noteOf(opN,scanX) === null, "★★(실행) 첫 답 전에 사용자가 그 칸을 직접 고르면 글을 내림 — 글의 값(medium → xhigh)이 실제 저장값과 어긋나므로(구현 검증 1회차)");
  // 실제 순서: 따라가기가 먼저 돌아 풀린 칸을 기록에서 지운다(모델 칸의 기억은 남는다) → 그 다음에 글을 읽는다. 글이 말하는 칸을 글과 함께 들고 있어야 풀린 것을 알아챈다
  ok(runN(opN, scanX) === null && partOf(fRecs()[normWs(opN)].openFix, EC) === undefined && partOf(fRecs()[normWs(opN)].openFix, "model").stale === "opus" && noteOf(opN,scanX) === null, "★★(실행) 따라가기가 먼저 기록을 고쳐 적은 뒤에도(강도 칸의 기억만 지워지고 모델 칸의 기억은 남음) 글은 내려가 있음 — 실제 실행 순서 그대로");
  setRec(opN, JSON.parse(savedN));
  ok(noteOf(opN,scanX).sig === sigN, "(되돌리면 다시 보임 — 판정은 기록을 그대로 읽는다)");
  setRec(opN, R.stampPick(fRecs()[normWs(opN)], { efforts: {}, model: F52 }, Date.now() + 50000)); // 첫 답 전에 모델을 직접 고름
  ok(runN(opN, scanX) === null && partOf(fRecs()[normWs(opN)].openFix, "model") === undefined && partOf(fRecs()[normWs(opN)].openFix, EC).stale === "medium" && noteOf(opN,scanX) === null, "★(실행) 모델을 직접 골라도 같음 — 글이 말하는 칸 가운데 하나라도 풀리면 내림");
  setRec(opN, JSON.parse(savedN));
  setRec(opN, { efforts: [], ts: Date.now() + 60000, released: true, picks: { "*": Date.now() + 60000 } }); // 첫 답 전에 고정을 풂
  ok(runN(opN, scanX) === null && noteOf(opN,scanX) === null, "★★(실행) 첫 답 전에 고정을 풀면 글을 내림(구현 검증 1회차)");
  setRec(opN, { ...JSON.parse(savedN), openFix: JSON.parse(savedN).openFix.map((p) => ({ ...p, at: p.at + 1 })) });
  ok(noteOf(opN,scanX) === null, "(실행) 기록의 기억이 다른 고침의 것이면(때가 다름) 보이지 않음");
  // ── 나중에 켜진 창이 같은 칸을 또 고치는 순서(실제 시각으로): 창 1 이 고침 → 창 1 이 high 로 답했지만 따라가기 전에 강제로 꺼짐 → 창 2 가 켜져 high 로 고침 → 창 2 가 제가 켜질 때 읽은 값(xhigh)으로 답함 ──
  const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  fState.openedAt = Date.now() - 1000;
  const opW = openCase(), runW1 = mkFollow(new Map(), new Map());
  runW1(opW, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const at1 = partOf(fRecs()[normWs(opW)].openFix, EC).at;
  nap(20);
  const tAnsW = Date.now(); // 창 1 의 답(high · 고친 뒤에 시작된 차례) — 창 1 은 이 답을 따라가기 전에 꺼졌다
  nap(20);
  fState.openedAt = Date.now(); // 창 2 가 그 답 뒤에 켜짐
  nap(5);
  const noteW2 = new Map(), runW2 = mkFollow(new Map(), noteW2), nOW = fOpenNotes.length;
  const rW2 = runW2(opW, mkScan(F52, "high", tAnsW, tAnsW - 10));
  const recW2 = fRecs()[normWs(opW)];
  ok(tAnsW > at1 && rW2 && rW2.effort === true && rW2.model === false && cellOf(opW).modelSettings[F52].effortLevel === "high" && fOpenNotes.length === nOW + 1 && partOf(recW2.openFix, EC).stale === "xhigh" && partOf(recW2.openFix, EC).at > at1 && partOf(recW2.openFix, EC).until === undefined && partOf(recW2.openFix, "model").stale === "opus" && partOf(recW2.openFix, "model").at === at1 && partOf(recW2.openFix, "model").until === fState.openedAt && noteW2.get(normWs(opW)).cells.length === 1 && noteW2.get(normWs(opW)).cells[0].cell === EC, "★(실행) 나중에 켜진 창이 같은 칸을 또 고치면: 그 칸의 기억을 새로 적음(고치기 전 값 = 그 창이 켜질 때 읽었을 xhigh) · 모델 칸의 기억은 제 때 그대로(이 창이 켜진 때가 적힘) · 창 알림은 이번에 고친 칸만 말함");
  const tStale2 = Date.now() + 60000;
  ok(runW2(opW, mkScan(F52, "xhigh", tStale2, tStale2 - 5000)) === null && cellOf(opW).modelSettings[F52].effortLevel === "high" && partOf(fRecs()[normWs(opW)].openFix, EC).stale === "xhigh" && partOf(fRecs()[normWs(opW)].openFix, "model") === undefined, "★★(실행) 그 창이 제가 켜질 때 읽은 값(xhigh)으로 답해도 방금 고친 값(high)을 되돌리지 않음 · 그 답은 모델 칸에게는 '고친 뒤에 켜진 창의 답'이라 모델 칸의 기억은 풀림(칸마다 따로)");
  // ── 구현 검증 2회차의 네 순서 ──
  // ① 고친 창에서 xhigh 로 두 번 답한 뒤(그 사이 확인 없음) 사용자가 medium 으로 돌아감(공용 값이 이미 medium 이라 고른 기록 없음) → 다음 확인이 medium 을 따라간다
  fState.openedAt = Date.now() - 1000;
  const v2_opB = openCase(), v2_runB = mkFollow(new Map(), new Map());
  v2_runB(v2_opB, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v2_atB = partOf(fRecs()[normWs(v2_opB)].openFix, EC).at;
  const v2_rowB = (effort, ms) => JSON.stringify({ type: "assistant", cwd: v2_opB, isSidechain: false, timestamp: new Date(v2_atB + ms).toISOString(), effort, message: { model: F52, role: "assistant", content: [] } });
  const v2_sayB = (ms) => JSON.stringify({ type: "user", cwd: v2_opB, isSidechain: false, origin: { kind: "human" }, turnOrigin: "human", timestamp: new Date(v2_atB + ms).toISOString(), message: { role: "user", content: "다음" } });
  const v2_trailB = E.parseEffortTrail([v2_sayB(2000), v2_rowB("xhigh", 3000), v2_sayB(5000), v2_rowB("xhigh", 6000), v2_sayB(11000), v2_rowB("medium", 12000)].join("\n"), v2_opB, normWs, null);
  const v2_scanB = { cmd: null, actual: { model: F52, ts: v2_atB + 12000 }, trail: v2_trailB };
  const v2_rB = v2_runB(v2_opB, v2_scanB);
  ok(v2_trailB.last.effort === "medium" && v2_rB && v2_rB.effort === true && cellOf(v2_opB).modelSettings[F52].effortLevel === "medium" && partOf(fRecs()[normWs(v2_opB)].openFix, EC) === undefined, "★★(실행) 고친 창이 xhigh 로 답한 뒤 사용자가 medium 으로 돌아가면 따라감 — 그 사이에 확인이 한 번도 없었어도(구현 검증 2회차: 마지막 답만 보고 계속 무시했다)");
  // ② 고친 창에서 사용자가 대화 안에서 고치기 전 모델(opus)을 일부러 고름(공용 값이 이미 opus 라 고른 기록 없음) → 그 뒤 Opus 답은 따라간다
  const v2_opC = openCase(), v2_runC = mkFollow(new Map(), new Map());
  v2_runC(v2_opC, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v2_atC = partOf(fRecs()[normWs(v2_opC)].openFix, "model").at;
  const v2_opusNoCmd = mkScan(M55, "xhigh", v2_atC + 50000, v2_atC + 45000);
  ok(v2_runC(v2_opC, v2_opusNoCmd) === null && cellOf(v2_opC).model === F52, "(실행) 모델을 고른 기록이 없으면 Opus 답으로 되돌리지 않음(종전 그대로)");
  const v2_rC = v2_runC(v2_opC, { ...v2_opusNoCmd, cmdSelf: { model: "opus", ts: v2_atC + 37000 } });
  ok(v2_rC && v2_rC.model === true && cellOf(v2_opC).model === M55 && partOf(fRecs()[normWs(v2_opC)].openFix, "model") === undefined, "★★(실행) 대화 안에서 opus 를 고른 기록이 있으면 그 뒤 Opus 답을 따라감(구현 검증 2회차: 고른 기록과 Opus 답을 보고도 Fable 로 남았다)");
  // ③ 고친 뒤 창을 닫음 → 다음 창은 프로젝트별 고정을 꺼 둔 채 medium 으로 답함 → 그 다음 창에서 고정을 켬 → 가운데 창의 답을 '낡은 창의 답'으로 보지 않고 따라간다
  const v2_napD = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  fState.openedAt = Date.now() - 1000;
  const v2_opD = openCase(), v2_runD1 = mkFollow(new Map(), new Map());
  v2_runD1(v2_opD, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v2_atD = partOf(fRecs()[normWs(v2_opD)].openFix, EC).at;
  v2_napD(15);
  const v2_openD2 = Date.now(); // 가운데 창이 켜진 때(고정 끔)
  fState.openedAt = v2_openD2; fState.enabled = false;
  const v2_runD2 = mkFollow(new Map(), new Map());
  const v2_fileD = fs.readFileSync(E.projectLocalFile(v2_opD), "utf8");
  ok(v2_runD2(v2_opD, mkScan(F52, "xhigh", v2_atD - 5000, v2_atD - 6000)) === null && partOf(fRecs()[normWs(v2_opD)].openFix, EC).until === v2_openD2 && fs.readFileSync(E.projectLocalFile(v2_opD), "utf8") === v2_fileD, "★(실행) 프로젝트별 고정을 꺼 둔 창도 '고친 뒤에 켜진 창'으로 그때를 적음 — 고정 기록만 고쳐 적고 프로젝트 파일은 그대로");
  v2_napD(15);
  const v2_ansD = Date.now(); // 가운데 창의 답(medium · 사용자가 고름)
  ok(v2_runD2(v2_opD, mkScan(F52, "medium", v2_ansD, v2_ansD - 5)) === null && fRecs()[normWs(v2_opD)].openFix === undefined && fs.readFileSync(E.projectLocalFile(v2_opD), "utf8") === v2_fileD, "(실행) 그 창의 답이 나오면 기억을 풂 · 고정을 꺼 둔 동안에는 프로젝트 파일을 고치지 않음");
  v2_napD(15);
  fState.openedAt = Date.now(); fState.enabled = true;
  const v2_rD3 = mkFollow(new Map(), new Map())(v2_opD, mkScan(F52, "medium", v2_ansD, v2_ansD - 5));
  ok(v2_rD3 && v2_rD3.effort === true && cellOf(v2_opD).modelSettings[F52].effortLevel === "medium", "★★(실행) 그 다음 창에서 고정을 켜면 가운데 창의 답(medium)을 따라감(구현 검증 2회차: 가운데 창이 켜진 때를 놓쳐 그 답을 낡은 창의 답으로 여겼다)");
  // ④ 프로젝트 파일은 고쳤는데 그 뒤의 기록 쓰기가 실패 → 기억은 파일보다 먼저 적었으므로 남아 있고, 낡은 값의 답으로 되돌아가지 않는다
  fState.openedAt = Date.now() - 1000;
  const v2_opE = openCase(), v2_runE = mkFollow(new Map(), new Map());
  fState.writes = 0; fState.failWrite = (n) => n >= 2; // 첫 기록(파일을 쓰기 전)만 성공하고 그 뒤 기록 쓰기는 실패
  const v2_rE = v2_runE(v2_opE, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v2_recE4 = fRecs()[normWs(v2_opE)];
  ok(v2_rE && v2_rE.effort === true && cellOf(v2_opE).modelSettings[F52].effortLevel === "xhigh" && cellOf(v2_opE).model === F52 && partOf(v2_recE4.openFix, EC).stale === "medium" && partOf(v2_recE4.openFix, "model").stale === "opus", "★★(실행) 프로젝트 파일을 고친 뒤의 기록 쓰기가 실패해도 고친 칸의 기억은 기록에 있음(파일보다 먼저 적는다 · 구현 검증 2회차)");
  const v2_atE = partOf(v2_recE4.openFix, EC).at;
  ok(v2_runE(v2_opE, mkScan(F52, "medium", v2_atE + 35000, v2_atE + 30000)) === null && cellOf(v2_opE).modelSettings[F52].effortLevel === "xhigh", "★★(실행) 그 뒤 낡은 값(medium)의 답으로 되돌아가지 않음");
  // 프로젝트 파일을 쓰지 못한 경우: 먼저 적어 둔 새 기억은 뒤의 기록에서 지운다(고친 것이 없으므로)
  const v2_opF = openCase(), v2_runF2 = mkFollow(new Map(), new Map());
  fState.guardOk = false;
  const v2_rF = v2_runF2(v2_opF, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.guardOk = true;
  ok(v2_rF === null && cellOf(v2_opF).modelSettings[F52].effortLevel === "medium" && fRecs()[normWs(v2_opF)].openFix === undefined, "(실행) 프로젝트 파일을 쓰지 못했으면 새 기억을 남기지 않음(고친 것이 없다)");
  // ── 구현 검증 3회차의 다섯 순서 ──
  // ③ 사람이 붙여 넣은 '모델 선택 글'만 있는 경우(안내용 판독 cmd 에는 잡히지만 엄격한 판독 cmdSelf 에는 없음) → Opus 답으로 되돌리지 않는다
  fState.openedAt = Date.now() - 1000;
  const v3_opP = openCase(), v3_runP = mkFollow(new Map(), new Map());
  v3_runP(v3_opP, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v3_atP = partOf(fRecs()[normWs(v3_opP)].openFix, "model").at;
  ok(v3_runP(v3_opP, { ...mkScan(M55, "xhigh", v3_atP + 50000, v3_atP + 45000), cmd: { model: "opus", ts: v3_atP + 37000 }, cmdSelf: null }) === null && cellOf(v3_opP).model === F52 && partOf(fRecs()[normWs(v3_opP)].openFix, "model").until === undefined, "★★(실행) 사람이 붙여 넣은 모델 선택 글로는 모델 기억이 풀리지 않음 — 그 뒤 Opus 답으로 되돌리지 않는다(구현 검증 3회차)");
  // ④ 18초에 Opus 5.5 답(막힘) → 30초에 사용자가 다른 판(Opus 4.8)을 고름 → 새 답이 없는 다음 확인은 아무것도 쓰지 않는다 → 4.8 답이 오면 그것을 따라간다
  const v3_opQ = openCase(), v3_runQ = mkFollow(new Map(), new Map());
  v3_runQ(v3_opQ, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v3_atQ = partOf(fRecs()[normWs(v3_opQ)].openFix, "model").at;
  const v3_opus55 = mkScan(M55, "xhigh", v3_atQ + 18000, v3_atQ + 15000);
  ok(v3_runQ(v3_opQ, v3_opus55) === null && cellOf(v3_opQ).model === F52, "(실행) 고친 창이 Opus 5.5 로 답함 → 되돌리지 않음");
  const v3_pick48 = { model: "`claude-opus-4-8`", ts: v3_atQ + 30000 };
  ok(v3_runQ(v3_opQ, { ...v3_opus55, cmdSelf: v3_pick48 }) === null && cellOf(v3_opQ).model === F52 && partOf(fRecs()[normWs(v3_opQ)].openFix, "model").until === v3_atQ + 30000, "★★(실행) 사용자가 Opus 4.8 을 골랐지만 새 답이 아직 없으면 아무것도 쓰지 않음 — 고르기 전에 나온 5.5 답을 저장하지 않는다(구현 검증 3회차) · '고른 때부터의 답은 믿는다'만 적음");
  const v3_r48 = v3_runQ(v3_opQ, { ...mkScan("claude-opus-4-8", "xhigh", v3_atQ + 40000, v3_atQ + 38000), cmdSelf: v3_pick48 });
  ok(v3_r48 && v3_r48.model === true && cellOf(v3_opQ).model === "claude-opus-4-8" && partOf(fRecs()[normWs(v3_opQ)].openFix, "model") === undefined, "★(실행) 고른 뒤의 답(Opus 4.8)이 오면 그 모델을 따라감");
  // ⑤ 고친 창에서 [1m] 모델로 xhigh 두 번 → 기본 모델로 돌아와 medium(낡은 값) → 기본 칸은 xhigh 그대로
  const v3_opT = openCase(), v3_runT = mkFollow(new Map(), new Map());
  v3_runT(v3_opT, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v3_atT = partOf(fRecs()[normWs(v3_opT)].openFix, EC).at;
  const v3_rowT = (model, effort, ms) => JSON.stringify({ type: "assistant", cwd: v3_opT, isSidechain: false, timestamp: new Date(v3_atT + ms).toISOString(), effort, message: { model, role: "assistant", content: [] } });
  const v3_sayT = (ms) => JSON.stringify({ type: "user", cwd: v3_opT, isSidechain: false, origin: { kind: "human" }, turnOrigin: "human", timestamp: new Date(v3_atT + ms).toISOString(), message: { role: "user", content: "다음" } });
  const v3_trailT = E.parseEffortTrail([v3_sayT(2000), v3_rowT(F52 + "[1m]", "xhigh", 3000), v3_sayT(5000), v3_rowT(F52 + "[1m]", "xhigh", 6000), v3_sayT(11000), v3_rowT(F52, "medium", 12000)].join("\n"), v3_opT, normWs, null);
  ok(partOf(fRecs()[normWs(v3_opT)].openFix, EC).model === F52 && v3_runT(v3_opT, { cmd: null, actual: { model: F52, ts: v3_atT + 12000 }, trail: v3_trailT }) === null && cellOf(v3_opT).modelSettings[F52].effortLevel === "xhigh" && partOf(fRecs()[normWs(v3_opT)].openFix, EC).stale === "medium", "★★(실행) [1m] 모델의 xhigh 답 뒤에 기본 모델이 medium(낡은 값)으로 답해도 기본 칸을 되돌리지 않음(구현 검증 3회차)");
  // ① 프로젝트 파일은 고치지 못했는데(쓰기 거절) 기억을 거두는 기록 쓰기까지 실패 → 남은 기억은 그 뒤의 정상 저장을 막지 않는다
  const v3_opG = openCase(), v3_runG = mkFollow(new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n >= 2;
  const v3_rG = v3_runG(v3_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.guardOk = true; fState.failWrite = null;
  const v3_recG = fRecs()[normWs(v3_opG)], v3_atG = partOf(v3_recG.openFix, EC).at;
  ok(v3_rG === null && cellOf(v3_opG).modelSettings[F52].effortLevel === "medium" && partOf(v3_recG.openFix, EC).stale === "medium" && partOf(v3_recG.openFix, EC).to === "xhigh", "(전제) 파일은 그대로(medium)인데 기억(고쳤다는 표시)이 기록에 남은 상태");
  fs.writeFileSync(E.projectLocalFile(v3_opG), JSON.stringify({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "high" } } }, null, 2)); // 그 뒤 프로젝트 값이 high 로 달라짐(다른 가지로 옮김 등)
  const v3_rG2 = mkFollow(new Map(), new Map())(v3_opG, mkScan(F52, "medium", v3_atG + 80000, v3_atG + 70000));
  ok(v3_rG2 && v3_rG2.effort === true && cellOf(v3_opG).modelSettings[F52].effortLevel === "medium", "★★(실행) 고치지 못한 채 남은 기억은 그 뒤의 정상 저장(medium)을 막지 않음(구현 검증 3회차: 다시 열 때 값이 high 로 남았다)");
  // ② 프로젝트 파일은 고쳤는데 뒤의 기록 쓰기가 실패 → '적은 때'는 앞 기록에 이미 있으므로, 고치기 전에 보낸 말의 늦은 답(다른 모델)이 고친 모델을 덮지 않는다
  const v3_opS = openCase(), v3_runS = mkFollow(new Map(), new Map());
  fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v3_runS(v3_opS, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v3_recS = fRecs()[normWs(v3_opS)], v3_atS = partOf(v3_recS.openFix, "model").at;
  ok(cellOf(v3_opS).model === F52 && v3_recS.auto && v3_recS.auto.model >= v3_atS - 50 && v3_recS.auto["e:" + F52] >= v3_atS - 50 && v3_runS(v3_opS, mkScan("claude-sonnet-4-6", "xhigh", v3_atS + 15000, v3_atS - 8000)) === null && cellOf(v3_opS).model === F52, "★★(실행) 뒤의 기록 쓰기가 실패해도 '적은 때'가 남아, 고치기 전에 보낸 말의 늦은 답(Sonnet)이 고친 모델(Fable)을 덮지 않음(구현 검증 3회차)");
  // ── 구현 검증 4회차의 세 순서 ──
  // ② 18초 Opus 5.5 답(막힘) → 24초에 다음 말을 보냄 → 30초에 Opus 4.8 을 고름 → 24초 말의 Opus 5.5 답이 42초에 늦게 옴 → 저장하지 않는다 → 그 뒤에 보낸 말의 4.8 답은 저장
  fState.openedAt = Date.now() - 1000;
  const v4_opL = openCase(), v4_runL = mkFollow(new Map(), new Map());
  v4_runL(v4_opL, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v4_atL = partOf(fRecs()[normWs(v4_opL)].openFix, "model").at, v4_pick = { model: "`claude-opus-4-8`", ts: v4_atL + 30000 };
  ok(v4_runL(v4_opL, mkScan(M55, "xhigh", v4_atL + 18000, v4_atL + 15000)) === null && v4_runL(v4_opL, { ...mkScan(M55, "xhigh", v4_atL + 18000, v4_atL + 15000), cmdSelf: v4_pick }) === null && cellOf(v4_opL).model === F52, "(실행) Opus 5.5 답은 막히고, Opus 4.8 을 고른 직후(새 답 없음)에도 아무것도 쓰지 않음");
  const v4_late = { ...mkScan(M55, "xhigh", v4_atL + 42000, v4_atL + 24000), cmdSelf: v4_pick }; // 24초에 보낸 말의 답이 42초에 옴(고르기 전의 모델 Opus 5.5)
  ok(v4_runL(v4_opL, v4_late) === null && cellOf(v4_opL).model === F52 && partOf(fRecs()[normWs(v4_opL)].openFix, "model").until === v4_atL + 30000, "★★(실행) 모델을 고르기 전에 보낸 말의 답은 늦게 와도 저장하지 않음 — 고른 모델(4.8)이 아니라 고르기 전의 모델(5.5)로 나간 답이다(구현 검증 4회차)");
  const v4_r48 = v4_runL(v4_opL, { ...mkScan("claude-opus-4-8", "xhigh", v4_atL + 60000, v4_atL + 50000), cmdSelf: v4_pick });
  ok(v4_r48 && v4_r48.model === true && cellOf(v4_opL).model === "claude-opus-4-8" && partOf(fRecs()[normWs(v4_opL)].openFix, "model") === undefined, "★(실행) 고른 뒤에 보낸 말의 답(Opus 4.8)은 따라감");
  // ① 파일 쓰기 거절 + 뒤의 기록 쓰기 실패로 '고친 적 없는 칸의 기억'이 남음 → 같은 창의 다음 확인이 그 뒤 기록을 다시 써서 거둠 → 그 뒤 프로젝트 값이 우연히 '고치려던 값'이 되어도 정상 저장을 막지 않는다
  const v4_opG = openCase(), v4_runG = mkFollow(new Map(), new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v4_runG(v4_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v4_left = fRecs()[normWs(v4_opG)], v4_atG = partOf(v4_left.openFix, EC).at;
  ok(partOf(v4_left.openFix, EC).to === "xhigh" && v4_left.auto && v4_left.auto["e:" + F52] > 0 && cellOf(v4_opG).modelSettings[F52].effortLevel === "medium", "(전제) 파일은 그대로인데 앞 기록(기억 · 적은 때)이 남은 상태");
  v4_runG(v4_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000)); // 같은 창의 다음 확인(파일 쓰기는 여전히 거절 — 1분 안이라 다시 시도하지는 않는다)
  fState.guardOk = true;
  const v4_clean = fRecs()[normWs(v4_opG)];
  ok(v4_clean.openFix === undefined && !(v4_clean.auto && v4_clean.auto["e:" + F52]), "★★(실행) 다음 확인이 실패했던 뒤 기록을 다시 써서, 고친 적 없는 칸의 기억과 적은 때를 거둠(구현 검증 4회차)");
  fs.writeFileSync(E.projectLocalFile(v4_opG), JSON.stringify({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "xhigh" } } }, null, 2)); // 그 뒤 프로젝트 값이 우연히 '고치려던 값'(xhigh)이 됨(다른 가지로 옮김)
  const v4_rG = mkFollow(new Map(), new Map())(v4_opG, mkScan(F52, "medium", v4_atG + 74000, v4_atG + 70000));
  ok(v4_rG && v4_rG.effort === true && cellOf(v4_opG).modelSettings[F52].effortLevel === "medium", "★★(실행) 그 뒤 새로 보낸 말의 medium 답은 정상 저장됨(구현 검증 4회차: 남은 기억이 우연히 같은 값을 만나 두 차례를 모두 막았다)");
  // 다시 쓰기는 그사이 기록이 바뀌었으면 하지 않는다(직접 고른 기록을 덮지 않음)
  const v4_opH = openCase(), v4_runH = mkFollow(new Map(), new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v4_runH(v4_opH, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  setRec(v4_opH, R.stampPick(fRecs()[normWs(v4_opH)], { efforts: { [F52]: "low" } }, Date.now() + 50000)); // 그사이 사용자가 직접 고름(기록이 바뀜)
  const v4_picked = JSON.stringify(fRecs()[normWs(v4_opH)]);
  v4_runH(v4_opH, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.guardOk = true;
  ok(fRecs()[normWs(v4_opH)].picks["e:" + F52] > 0 && JSON.parse(v4_picked).picks["e:" + F52] === fRecs()[normWs(v4_opH)].picks["e:" + F52], "(실행) 그사이 기록이 바뀌었으면(직접 고름) 다시 쓰지 않음 — 고른 기록을 덮지 않는다");
  // 다시 쓰기도 한 번 실패하면 그 다음 확인에서 또 해 본다
  const v4_opK = openCase(), v4_runK = mkFollow(new Map(), new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n === 2 || n === 3; // 뒤의 기록 쓰기와 첫 다시 쓰기가 실패
  const v4_scanK = () => mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000);
  v4_runK(v4_opK, v4_scanK()); v4_runK(v4_opK, v4_scanK());
  const v4_still = !!fRecs()[normWs(v4_opK)].openFix;
  v4_runK(v4_opK, v4_scanK());
  fState.guardOk = true; fState.failWrite = null;
  ok(v4_still === true && fRecs()[normWs(v4_opK)].openFix === undefined, "(실행) 다시 쓰기가 실패하면 버리지 않고 그 다음 확인에서 또 해 봄");
  // ③ 기본 칸 하나를 medium → xhigh 로 고친 뒤, 같은 창에서 [1m] 모델이 high 로 두 번 → 그 칸이 high 로 → 같은 [1m] 모델이 medium 으로 두 번 → medium 으로(막지 않는다)
  const v4_opT = openCase(), v4_runT = mkFollow(new Map(), new Map());
  v4_runT(v4_opT, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v4_atT = partOf(fRecs()[normWs(v4_opT)].openFix, EC).at, v4_T1 = F52 + "[1m]";
  const v4_rH = v4_runT(v4_opT, mkScan(v4_T1, "high", v4_atT + 20000, v4_atT + 15000));
  ok(v4_rH && v4_rH.effort === true && cellOf(v4_opT).modelSettings[F52].effortLevel === "high" && Object.keys(cellOf(v4_opT).modelSettings).length === 2, "(실행) [1m] 모델이 high 로 답하면 그 칸(기본 칸 하나뿐)을 high 로 따라감");
  const v4_rM = v4_runT(v4_opT, mkScan(v4_T1, "medium", v4_atT + 40000, v4_atT + 35000));
  ok(v4_rM && v4_rM.effort === true && cellOf(v4_opT).modelSettings[F52].effortLevel === "medium", "★★(실행) 그 뒤 같은 [1m] 모델이 medium 으로 답하면 따라감 — 그 칸은 이미 고친 값(xhigh)이 아니므로 기억이 막지 않는다(구현 검증 4회차: 지키는 값을 옮기는 장치가 이 변경을 막았다 → 걷어냄)");
  // ── 구현 검증 5회차의 두 순서 ──
  // ② 기본 칸을 medium → xhigh 로 고친 뒤 같은 창에서 [1m] 모델이 high → xhigh → medium 으로 답함(값이 처음 고친 값으로 돌아왔다가 다시 바뀜) → 모두 따라간다
  const v5_opT = openCase(), v5_runT = mkFollow(new Map(), new Map());
  v5_runT(v5_opT, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v5_atT = partOf(fRecs()[normWs(v5_opT)].openFix, EC).at, v5_T1 = F52 + "[1m]";
  const v5_a = v5_runT(v5_opT, mkScan(v5_T1, "high", v5_atT + 20000, v5_atT + 15000));
  const v5_gone = partOf(fRecs()[normWs(v5_opT)].openFix, EC) === undefined && partOf(fRecs()[normWs(v5_opT)].openFix, "model").stale === "opus";
  const v5_b = v5_runT(v5_opT, mkScan(v5_T1, "xhigh", v5_atT + 40000, v5_atT + 35000));
  const v5_mid = cellOf(v5_opT).modelSettings[F52].effortLevel;
  const v5_c = v5_runT(v5_opT, mkScan(v5_T1, "medium", v5_atT + 60000, v5_atT + 55000));
  ok(v5_a && v5_a.effort === true && v5_gone && v5_b && v5_mid === "xhigh" && v5_c && v5_c.effort === true && cellOf(v5_opT).modelSettings[F52].effortLevel === "medium", "★★(실행) [1m] 모델이 high → xhigh → medium 으로 바꾸면 모두 따라감 — 하네스가 그 칸을 다시 적은 순간 그 칸의 기억을 거두므로, 값이 처음 고친 값(xhigh)으로 돌아와도 옛 기억이 되살아나지 않는다(구현 검증 5회차) · 모델 칸의 기억은 그대로");
  // ① 사용자가 저장한 Fable medium(하네스가 쓴 적 없는 칸 · 소유 목록 비어 있음) → xhigh 로 고치려다 쓰기 거절 + 뒤 기록 쓰기 실패 → 그사이 '처음 볼 때 기억'이 모델 칸을 적으며 앞 기록의 소유를 그대로 넘김 → 다음 확인이 쓰지 못한 칸의 소유만 거둠 → '풀기'가 사용자 값을 지우지 않는다
  fState.openedAt = Date.now() - 1000;
  const v5_opG = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } }, permissions: { allow: ["K"] } }, { efforts: [], ts: 1 });
  const v5_runG = mkFollow(new Map(), new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v5_runG(v5_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v5_left = fRecs()[normWs(v5_opG)];
  ok(v5_left.efforts.length === 0 && !!v5_left.openFix && cellOf(v5_opG).modelSettings[F52].effortLevel === "medium", "★(실행) 파일 쓰기가 거절되고 뒤 기록 쓰기까지 실패해도 그 칸은 소유로 적히지 않음(앞 기록에는 적은 때와 기억만 남는다)");
  setRec(v5_opG, { ...v5_left, model: true, ts: Date.now(), auto: { ...(v5_left.auto || {}), model: Date.now() } }); // '처음 볼 때 기억'이 모델 칸을 적으며 고친 기록과 같은 꼴(소유·적은 때·기억을 그대로 넘김)
  v5_runG(v5_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.guardOk = true;
  const v5_rec = fRecs()[normWs(v5_opG)], v5_cl = E.clearProjectPin(v5_opG, v5_rec);
  ok(v5_rec.efforts.length === 0 && v5_rec.model === true && v5_rec.openFix === undefined && !(v5_rec.auto && v5_rec.auto[EC]) && v5_cl.ok === true && cellOf(v5_opG).modelSettings[F52].effortLevel === "medium" && cellOf(v5_opG).permissions.allow[0] === "K", "★★(실행) 그사이 다른 칸이 적혔어도 쓰지 못한 칸의 소유를 거두므로, '풀기'를 눌러도 사용자가 저장한 Fable medium 은 지워지지 않음(구현 검증 5회차: 뒷정리를 통째로 포기해 풀기가 그 값을 지웠다)");
  // 구현 검증 6회차(마지막 회차)의 순서: 쓰기 거절 + 뒤 기록 실패 → 8초에 같은 칸에서 high 를 직접 골랐지만 그 저장도 거절됨(고른 때와 실패 이유만 남음) → 다음 확인의 뒷정리 → 풀기
  const v6_opG = mkP({ modelSettings: { [F52]: { effortLevel: "medium" } }, permissions: { allow: ["Q"] } }, { efforts: [], ts: 1 });
  const v6_runG = mkFollow(new Map(), new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v6_runG(v6_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v6_left = fRecs()[normWs(v6_opG)];
  setRec(v6_opG, { ...R.stampPick(v6_left, { efforts: { [F52]: "high" } }, Date.now() + 8000), ts: Date.now(), error: "tracked" }); // 직접 고정이 거절된 뒤의 기록과 같은 꼴(소유는 앞 기록 그대로 · 고른 때와 실패 이유가 남음)
  v6_runG(v6_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.guardOk = true;
  const v6_rec = fRecs()[normWs(v6_opG)], v6_cl = E.clearProjectPin(v6_opG, v6_rec);
  ok(v6_left.efforts.length === 0 && v6_rec.efforts.length === 0 && v6_rec.picks[EC] > 0 && v6_rec.error === "tracked" && v6_rec.openFix === undefined && v6_cl.ok === true && cellOf(v6_opG).modelSettings[F52].effortLevel === "medium" && cellOf(v6_opG).permissions.allow[0] === "Q", "★★(실행) 같은 칸의 직접 선택도 저장이 거절된 경우에도 쓰지 못한 칸의 소유를 거두므로, '풀기'를 눌러도 사용자가 저장한 Fable medium 은 지워지지 않음(구현 검증 6회차)");
  // 구현 검증(확인 검증 1회차)의 순서: 쓰기 거절 + 뒤 기록 실패 → 8초에 같은 칸에서 high 를 직접 골랐지만 거절 → 9.1초에 이미 같은 값인 모델을 고름(성공 · 실패 이유가 지워짐) → 다음 확인의 뒷정리 → 풀기
  const v7_opG = mkP({ model: "opus", modelSettings: { [F52]: { effortLevel: "medium" } }, permissions: { allow: ["R"] } }, { efforts: [], ts: 1 });
  const v7_runG = mkFollow(new Map(), new Map(), new Map());
  fState.guardOk = false; fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v7_runG(v7_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v7_left = fRecs()[normWs(v7_opG)], v7_t = Date.now();
  const v7_pickE = { efforts: { [F52]: "high" } }, v7_pickM = { efforts: {}, model: "opus" };
  setRec(v7_opG, R.stampPick(E.nextPinRecord(v7_left, v7_pickE, { ok: false, why: "tracked" }, v7_t + 8000), v7_pickE, v7_t + 8000)); // 직접 고정이 거절된 뒤의 기록(실제 기록 함수로)
  const v7_afterE = fRecs()[normWs(v7_opG)];
  setRec(v7_opG, R.stampPick(E.nextPinRecord(v7_afterE, v7_pickM, { ok: true }, v7_t + 9100), v7_pickM, v7_t + 9100)); // 이미 같은 값인 모델을 고름 — 성공 · 실패 이유가 지워짐
  const v7_afterM = fRecs()[normWs(v7_opG)];
  v7_runG(v7_opG, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000)); // 다음 확인(뒷정리)
  fState.guardOk = true;
  const v7_rec = fRecs()[normWs(v7_opG)], v7_cl = E.clearProjectPin(v7_opG, v7_rec);
  ok(v7_left.efforts.length === 0 && v7_afterE.error === "tracked" && v7_afterM.error === undefined && v7_afterM.efforts.length === 0 && v7_rec.efforts.length === 0 && v7_rec.model === true && v7_rec.openFix === undefined && v7_cl.ok === true && cellOf(v7_opG).modelSettings[F52].effortLevel === "medium" && cellOf(v7_opG).permissions.allow[0] === "R", "★★(실행) 같은 칸의 직접 선택이 거절되고 다른 칸의 선택이 성공한 뒤에도, '풀기'가 사용자가 저장한 Fable medium 을 지우지 않음 — 쓰지 못한 칸은 처음부터 소유로 적히지 않는다(구현 검증: 다른 칸의 성공이 실패 이유를 지워 뒷정리가 소유를 남겼다)");
  // 파일은 썼고 뒤 기록만 실패한 경우: 다음 확인의 뒷정리가 그 칸의 소유를 더한다(그 전에는 소유가 아니어서 풀기가 그 값을 지우지 않는다 — 값이 남는 쪽)
  fState.openedAt = Date.now() - 1000;
  const v7_opO = mkP({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } } }, { efforts: [], ts: 1 }), v7_runO = mkFollow(new Map(), new Map(), new Map());
  const v7_own0 = fRecs()[normWs(v7_opO)].efforts.slice();
  fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v7_runO(v7_opO, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v7_mid = fRecs()[normWs(v7_opO)];
  v7_runO(v7_opO, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  const v7_fin = fRecs()[normWs(v7_opO)];
  ok(cellOf(v7_opO).modelSettings[F52].effortLevel === "xhigh" && JSON.stringify(v7_mid.efforts) === JSON.stringify(v7_own0) && v7_fin.efforts.includes(F52) && v7_fin.model === true && !!v7_fin.auto[EC] && partOf(v7_fin.openFix, EC).stale === "medium", "★(실행) 파일은 썼고 뒤 기록만 실패하면 그때는 소유가 늘지 않고, 다음 확인의 뒷정리가 쓴 칸의 소유를 더함");
  // 그 사이에 사용자가 '풀기'를 누른 경우: 풀기는 그때 소유로 적힌 칸만 지우므로 하네스가 쓴 값이 파일에 남는다 → 다음 확인의 뒷정리가 그 칸을 소유로 적어(풀어 둠 표시는 그대로) 화면에 보이고 다시 풀 수 있다
  const v7_opR = mkP({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } } }, { efforts: [], ts: 1 }), v7_runR = mkFollow(new Map(), new Map(), new Map());
  fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v7_runR(v7_opR, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v7_relCl = E.clearProjectPin(v7_opR, fRecs()[normWs(v7_opR)]), v7_relAt = Date.now();
  setRec(v7_opR, { efforts: [], ts: v7_relAt, released: true, picks: { "*": v7_relAt } }); // 풀기가 남기는 기록 그대로
  const v7_relLeft = cellOf(v7_opR).modelSettings[F52].effortLevel;
  v7_runR(v7_opR, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000)); // 다음 확인(뒷정리)
  const v7_relRec = fRecs()[normWs(v7_opR)], v7_relCl2 = E.clearProjectPin(v7_opR, v7_relRec), v7_relEnd = cellOf(v7_opR);
  ok(v7_relCl.ok === true && v7_relLeft === "xhigh" && v7_relRec.released === true && v7_relRec.efforts.includes(F52) && v7_relRec.picks["*"] === v7_relAt && v7_relCl2.ok === true && !(v7_relEnd.modelSettings && v7_relEnd.modelSettings[F52] && v7_relEnd.modelSettings[F52].effortLevel), "★(실행) 파일은 썼고 뒤 기록만 실패한 사이에 풀기를 눌러 하네스가 쓴 값이 남아도, 다음 확인의 뒷정리가 그 칸을 소유로 적어(풀어 둠 표시는 그대로) 다시 풀면 지워짐");
  // 뒤 기록 쓰기가 실패한 채 창을 닫는 경우: 닫는 순간의 확인(셋째 인자 true)도 뒷정리를 먼저 한다
  const v7_opC = mkP({ model: "opus", modelSettings: { [M55]: { effortLevel: "xhigh" }, [F52]: { effortLevel: "medium" } } }, { efforts: [], ts: 1 }), v7_runC = mkFollow(new Map(), new Map(), new Map());
  fState.writes = 0; fState.failWrite = (n) => n >= 2;
  v7_runC(v7_opC, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000));
  fState.failWrite = null;
  const v7_cMid = fRecs()[normWs(v7_opC)].efforts.includes(F52);
  v7_runC(v7_opC, mkScan(F52, "xhigh", Date.now() - 5000, Date.now() - 6000), true);
  ok(v7_cMid === false && fRecs()[normWs(v7_opC)].efforts.includes(F52) && fRecs()[normWs(v7_opC)].model === true, "(실행) 뒤 기록 쓰기가 실패한 채 창을 닫아도, 닫는 순간의 확인이 뒷정리를 먼저 해 쓴 칸의 소유를 더함");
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
  ok(/try \{ maybeAutoRememberCc\(ws, scan, intent\); \} catch[^\n]*\n[^\n]*\n      let followed: ReturnType<typeof maybeFollowCc> = null;\n      try \{ followed = maybeFollowCc\(ws, scan\); \} catch/.test(ext) && ext.indexOf("try { followed = maybeFollowCc(ws, scan); }") < ext.indexOf("const cd = ccDriftsFor(ws, scan, pickedModel);"), "★따라가기는 '처음 볼 때 기억' 다음 · 경고 계산보다 먼저(고쳤으면 경고가 고친 값을 읽는다)");
  ok(/if \(followed && followed\.model && intent && intent\.source === "settings"\) cbModel = "";/.test(ext) && ext.indexOf('intent.source === "settings") cbModel = "";') < ext.indexOf("const cf = modelFamily(cbModel), cfc = modelFamily(claudeCur);"), "★방금 프로젝트 모델을 고쳤으면 고치기 전 프로젝트 값에서 나온 의도로 모델 경고를 내지 않음(대화 안의 선택·이 창의 선택에서 나온 의도는 그대로 견줌)");
  const mf = pick(ext, "function maybeFollowCc(");
  ok(/^function maybeFollowCc\(ws: string, scan: CcScan, closing = false\): FollowDone \| null \{\n  if \(!isOwnWorkspaceFolder\(ws\)\) return null;/.test(mf) && /\n  if \(!ccPinEnabled\(\)\) return null;\n  const released = \(\) => \{ const r = readCcPinRecords\(\)\[key\]; return !!\(r && r\.released\); \};\n  if \(released\(\)\) return null;/.test(mf) && mf.indexOf("if (!ccPinEnabled()) return null;") > mf.indexOf("if (g.fix) next.openFix = g.fix; else delete next.openFix;") && mf.indexOf("if (!ccPinEnabled()) return null;") < mf.indexOf("const readLayers = ") && /const lk = withCcPinLock\(ws, \(\) => \{\n    if \(released\(\)\) return null;/.test(mf), "이 창 자신의 작업 폴더 · 프로젝트별 고정을 켠 경우에만 · 풀어 둔 프로젝트는 손대지 않음(잠금 안에서 다시 확인)");
  ok(/const l2 = readLayers\(\), \{ e: e2, m: m2 \} = plans\(l2\);\n    const ch2 = followChange\(e2, m2, l2\.local, l2\.project\);\n    if \(!ch2 \|\| followPlanSig\(e2, m2\) !== sig\) return null;/.test(mf) && /const change = followChange\(ep, mp, layers\.local, layers\.project\);/.test(mf), "★잠금 안에서 다시 판단 — 그사이 사용자가 고르거나 값이 맞춰졌으면 쓰지 않음(칸 이름은 두 파일을 함께 보고 정함)");
  ok(/const guardOf = \(rec: PinRecord \| undefined\) => openFixNow\(rec, scan\.trail, lastAnyTs, CC_OPENED_AT, scan\.cmdSelf \|\| null, modelFamily\);/.test(mf) && /const plans = \(layers: ReturnType<typeof readLayers>\) => holdStaleSession\(guardOf\(readCcPinRecords\(\)\[key\]\)\.fix, planE\(layers\), planM\(layers\), typeof scan\.trail\.turnAt === "number" \? scan\.trail\.turnAt : 0, modelFamily\);/.test(mf) && /const \{ e: ep, m: mp \} = plans\(layers\);/.test(mf) && /if \(g\.fix\) next\.openFix = g\.fix; else delete next\.openFix;/.test(mf), "★잠금 밖·안 두 판단 모두 '고치기 전 값으로 돌던 창의 답으로는 되돌리지 않음'을 거침 · 그 기억은 판단할 때마다 고정 기록에서 읽어 지금 상태로 가르고, 바뀌면 기록에 고쳐 적음");
  ok(/const wantOpen = !closing && \(\(e2\.act === "write" && !!e2\.atOpen\) \|\| \(m2\.act === "write" && !!m2\.atOpen\)\);\n    const kept = guardOf\(before\)\.fix;\n    const fixPlan = wantOpen \? openFixWith\(kept, e2, m2, Object\.keys\(ch2\.efforts\)\[0\], Date\.now\(\), scan\.trail\.last \? scan\.trail\.last\.model : undefined\) : supersedeOpenFix\(kept, e2, m2, Object\.keys\(ch2\.efforts\)\[0\]\);/.test(mf) && !/retargetOpenFix/.test(ext) && /const atOpen = result\.ok && wantOpen;\n    const fix = result\.ok \? fixPlan : kept;[^\n]*\n    if \(fix\) done\.openFix = fix; else delete done\.openFix;/.test(mf) && /const openFixed: OpenFixCell\[\] = atOpen && fix \? fix\.filter\(\(p\) => p\.cell === eCell \|\| p\.cell === mCell\)\.map\(\(p\) => \(\{ cell: p\.cell, at: p\.at \}\)\) : \[\];/.test(mf) && /if \(res\.openFixed\.length\) \{[\s\S]*?ccOpenFixNote\.set\(key, \{ cells: res\.openFixed, sig: [\s\S]*?noteCcOpenFixed\(t\);\n  \} else if \(!closing && scan\.trail\.last\) recordCcFollow\(ws, res\.change, res\.from, scan\.trail\.last, res\.lo\);/.test(mf), "다시 연 직후에 고친 것만 기록에 기억·창 알림(닫는 중이면 기억·알림 없음) · 그 밖에는 바꿈 기록에 남겨 노란 경고의 재료로(닫는 중이면 없음)");
  const nof = pick(ext, "function noteCcOpenFixed(");
  ok(/showWarningMessage\(tE\(t\.ko, t\.en\), reload\)\.then\(\(pick\) => \{ if \(pick === reload\) void vscode\.commands\.executeCommand\("workbench\.action\.reloadWindow"\); \}\)/.test(nof) && (nof.match(/reloadWindow/g) || []).length === 1 && (ext.match(/workbench\.action\.reloadWindow/g) || []).length >= 1, "★창을 다시 불러오는 것은 사용자가 '창 다시 불러오기'를 눌렀을 때만(스스로 다시 불러오지 않음)");
  ok(/try \{ ccOpenFixed = ccOpenFixedNoteFor\(ws, scan\); \} catch/.test(ext) && /if \(ccOpenFixed\) bothD\(ccOpenFixed\.sig, ccOpenFixed\.ko, ccOpenFixed\.en\);/.test(ext) && ext.indexOf("ccOpenFixed = ccOpenFixedNoteFor(ws, scan)") > ext.indexOf("followed = maybeFollowCc(ws, scan)"), "다시 연 직후에 고쳤다는 글을 경고 줄에도 올림(따라가기 다음에 읽음)");
  ok(/if \(lastAnyTs >= CC_OPENED_AT\) return null;\n  const alive = openFixNow\(readCcPinRecords\(\)\[key\], scan\.trail, lastAnyTs, CC_OPENED_AT, scan\.cmdSelf \|\| null, modelFamily\)\.fix \|\| \[\];\n  return note\.cells\.every\(\(c\) => alive\.some\(\(p\) => p\.cell === c\.cell && p\.at === c\.at\)\) \? note : null;/.test(pick(ext, "function ccOpenFixedNoteFor(")), "경고 줄의 글은 글이 말하는 칸의 기억이 기록에 모두 살아 있고 이 창에서 답이 없을 때만(글과 함께 들고 있는 칸으로 견줌)");
  ok(/const cmdSelf = parseLastModelCommand\(chunk, ws, normWs, true\) \|\| \(base \? base\.cmdSelf \|\| null : null\);/.test(ext) && /cmdSelf: latest\(scans\.map\(\(s\) => s\.cmdSelf \|\| null\)\)/.test(ext) && !/openFixNow\([^\n]*scan\.cmd,/.test(ext), "설정을 고치는 판단에는 Claude Code 가 스스로 적은 모델 선택 줄만 넘김(안내용 판독 결과는 넘기지 않음)");
  ok(!/pendingCcPin/.test(mf) && /if \(nowMs - pendingCcPin\.ts > CC_PIN_PENDING_MAX_MS \|\| !ccPinEnabled\(\)\) pendingCcPin = null;/.test(ext) && !/ccPendingOutdated|pendingOutdated|pendingSuperseded/.test(ext), "따라가기는 대기 칸(잠금 때문에 미뤄 둔 직접 선택)을 건드리지 않음 · 대기 칸 처리는 종전 그대로(알고 둔 한계 — 결정 기록)");
  ok(/const planned = stampAuto\(plannedPinRecord\(before, NO_PIN_CHANGE, Date\.now\(\)\), ch2, Date\.now\(\)\);\n    if \(fixPlan\) planned\.openFix = fixPlan; else delete planned\.openFix;\n    recs\[key\] = planned;\n    if \(!atomicWrite\(CC_PIN_FILE, JSON\.stringify\(\{ byWorkspace: recs \}\)\)\) return \{ ok: false, why: "record" \};\n    const result = applyProjectPin\(ws, ch2, undefined, \(\) => g0\);\n    const after = nextPinRecord\(before, ch2, result, Date\.now\(\)\);\n    const done = result\.ok \? stampAuto\(after, ch2, Date\.now\(\)\) : after;/.test(mf) && /recs\[key\] = done;\n[^\n]*\n    if \(atomicWrite\(CC_PIN_FILE, JSON\.stringify\(\{ byWorkspace: recs \}\)\)\) ccPinRetry\.delete\(key\);\n    else ccPinRetry\.set\(key, \{ planned: JSON\.parse\(JSON\.stringify\(planned\)\) as PinRecord, done \}\);/.test(mf) && /const settled = settleFailedPost\(recs\[key\], retry\.planned, retry\.done\);\n      if \(!settled\) return true;[^\n]*\n      recs\[key\] = settled;\n      return atomicWrite\(CC_PIN_FILE, JSON\.stringify\(\{ byWorkspace: recs \}\)\);/.test(mf) && /if \(lr\.ok && lr\.result\) ccPinRetry\.delete\(key\);/.test(mf), "기록 먼저(적는 칸의 적은 때와 다시 연 직후에 고칠 칸의 기억만 — 쓸 칸의 소유는 미리 적지 않음) → 프로젝트 파일 → 기록(실패하면 다음 확인 때 뒷정리 — 기록이 그대로면 뒤 기록으로, 그사이 바뀌었으면 앞 기록이 미리 적은 것만 거둠) — 직접 고정과 같은 순서");
  ok(/lastWriteMs: scan\.trail\.last \? lastWriteFor\(readCcPinRecords\(\)\[key\], \{ effortOf: scan\.trail\.last\.model \}\) : 0/.test(mf) && /lastWriteMs: lastWriteFor\(readCcPinRecords\(\)\[key\], "model"\)/.test(mf) && /openedAtMs: CC_OPENED_AT/.test(mf), "칸이 적힌 때는 판단할 때마다 고정 기록에서 다시 읽음 · 창이 켜진 때를 넘김");
  ok(/if \(!closing && !followRetryDue\(ccFollowFailed\.get\(key\), sig, Date\.now\(\), CC_FOLLOW_RETRY_MS\)\) return null;/.test(mf) && /if \(!lk\.ok\) return null;/.test(mf) && /if \(!res\.ok \|\| !\("change" in res\)\) \{ ccFollowFailed\.set\(key, \{ sig, at: Date\.now\(\) \}\); return null; \}/.test(mf) && /const CC_FOLLOW_RETRY_MS = 60000;/.test(ext) && !/ccFollowTried/.test(ext), "쓰지 못한 계획만 표식을 남겨 1분 뒤 다시 · 성공은 표식 없음 · 잠금을 못 잡으면 다음에 다시");
  ok(!/claudeSettingsFile\(\)[^\n]*(writeFile|atomicWrite)/.test(mf) && !/writeFileSync/.test(mf), "공용 설정 파일에는 쓰지 않음");
  ok(/rec\.auto = \{ \.\.\.\(\(before && before\.auto\) \|\| \{\}\), \.\.\.\(res\.effort === "written" && want\.effort \? \{ \["e:" \+ want\.effort\.key\]: autoAt \} : \{\}\), \.\.\.\(res\.model === "written" \? \{ model: autoAt \} : \{\}\) \};/.test(ext), "★'처음 볼 때 기억'이 적은 칸에도 적은 때를 남김(지켜 적은 값을 따라가기가 곧바로 덮지 않게)");
  ok(/if \(before && before\.openFix\) rec\.openFix = before\.openFix;/.test(ext), "'처음 볼 때 기억'이 기록을 새로 만들 때도 그 기억을 넘김");
  ok(/quietMax, nowMs, freshMs, openedAtMs: CC_OPENED_AT \}\)\);/.test(ext) && /if \(d\.popup\) popCcNotice\(ws, d\);/.test(ext), "★다시 연 직후의 어긋남(다른 값 · max — 2026-12-20 max 안내도 같은 길)은 경고 줄과 함께 창이 켜질 때 한 번 띄움(첫 말 전에 눈에 띄게)");
  const nf = ext.slice(ext.indexOf("function recordCcFollow("), ext.indexOf("function popCcNotice(")); // 머리의 형식 표기 중괄호 때문에 짝 맞추기 대신 다음 함수까지
  ok(/kind: "follow", model: k, effort: to, from: f, answerTs: answer\.ts, lo: lo\.effort/.test(nf) && /kind: "follow-model", model: change\.model, from: from\.model, answerTs: answer\.ts, lo: lo\.model/.test(nf) && !/setStatusBarMessage/.test(nf), "★고친 사실은 바꿈 기록에 남김 — 8초 뒤 사라지던 상태 줄 알림 대신, 바꾸지 않았는데 달라진 답이면 노란 경고 하나에 '저장값도 고쳤어요'를 붙여 말함");
  try { fs.rmSync(ws, { recursive: true, force: true }); } catch { /* 임시 폴더 */ }
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
