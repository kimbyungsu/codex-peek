// Claude 강도 표시·경고·프로젝트별 자동 고정(사용자 결정 2026-11-04) — 산출물을 직접 부르고, 고정 흐름은 산출물 코드를 임시 폴더·임시 git 저장소에서 실제 실행
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const ROOT = path.join(__dirname, "..");
const M = require(path.join(ROOT, "out", "cc-effort.js"));
const R = require(path.join(ROOT, "out", "cc-remember.js")); // [D-2026-11-11-cc-remember] 직접 선택·풀기의 순서 판단(f-6d10e2a8)
const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8").replace(/\r\n?/g, "\n");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const pick = (src, head) => { const s0 = src.indexOf(head); if (s0 < 0) return ""; let i = src.indexOf("{", s0), d = 0; for (; i < src.length; i++) { if (src[i] === "{") d++; else if (src[i] === "}") { d--; if (d === 0) return src.slice(s0, i + 1); } } return ""; };
const normWs = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
const WS = "D:/proj";
const line = (o) => JSON.stringify({ type: "assistant", cwd: WS, isSidechain: false, timestamp: "2026-11-04T01:00:00.000Z", message: { model: "claude-opus-5-5", content: [] }, ...o });
const T = (m) => `2026-11-04T01:${String(m).padStart(2, "0")}:00.000Z`;

console.log("[1] 대화 기록에서 실제 강도·달라진 지점 읽기");
{
  const t = M.parseEffortTrail([line({ effort: "xhigh", timestamp: T(1) }), line({ effort: "xhigh", timestamp: T(2) })].join("\n"), WS, normWs);
  ok(t.last.effort === "xhigh" && t.change === null, "같은 강도만 있으면 달라진 지점 없음");
  const t2 = M.parseEffortTrail([line({ effort: "xhigh", timestamp: T(1) }), line({ effort: "medium", timestamp: T(2) })].join("\n"), WS, normWs);
  ok(t2.last.effort === "medium" && t2.change.from === "xhigh" && t2.change.to === "medium" && t2.change.ts === Date.parse(T(2)), "★강도가 달라지면 전후 값과 시각을 남김");
  const t3 = M.parseEffortTrail(line({ effort: "medium", timestamp: T(3) }), WS, normWs, { last: { model: "claude-opus-5-5", effort: "xhigh", ts: 1 }, change: null });
  ok(t3.change && t3.change.from === "xhigh", "★이어 읽기 — 앞 조각의 값과 비교(조각 경계의 변화도 잡음)");
  const t4 = M.parseEffortTrail([line({ effort: "xhigh", timestamp: T(1) }), line({ effort: "high", timestamp: T(2), message: { model: "claude-fable-5-1" } })].join("\n"), WS, normWs);
  ok(t4.change === null && t4.last.model === "claude-fable-5-1", "모델이 바뀌면 강도 변화로 보지 않음(모델 경고 몫)");
  const t5 = M.parseEffortTrail([line({ effort: "xhigh", timestamp: T(1) }), line({ effort: "high", timestamp: T(2) }), line({ effort: "high", timestamp: T(3), message: { model: "claude-fable-5-1" } })].join("\n"), WS, normWs);
  ok(t5.change === null, "★모델이 바뀌면 앞 모델의 강도 변화 기록도 지움");
  const noise = M.parseEffortTrail([line({ effort: "xhigh", timestamp: T(1) }), line({ effort: "low", isSidechain: true }), line({ effort: "low", cwd: "D:/other" }), line({ effort: "low", message: { model: "<synthetic>" } }), line({ timestamp: T(4) }), '{"type":"assistant","effort":"low"'].join("\n"), WS, normWs);
  ok(noise.last.effort === "xhigh" && noise.change === null, "곁가지·다른 폴더·합성 답·강도 칸 없는 답·잘린 줄은 건너뜀");
  const tool = M.parseEffortTrail(JSON.stringify({ type: "assistant", cwd: WS, timestamp: T(1), message: { model: "claude-opus-5-5", content: [{ type: "tool_use", input: { effort: "low" } }] } }), WS, normWs);
  ok(tool.last === null, "도구 입력 안의 effort 를 답의 강도로 읽지 않음");
}

console.log("[1-2] 최신 답과 같은 기록일 때만");
{
  const trail = { last: { model: "claude-opus-5-5", effort: "medium", ts: 100 }, change: null };
  ok(M.trailMatchesActual(trail, { model: "claude-opus-5-5", ts: 100 }) === true, "같은 답이면 씀");
  ok(M.trailMatchesActual(trail, { model: "claude-opus-5-5", ts: 200 }) === false, "★최신 답에 강도 칸이 없으면(더 새 답) 옛 값을 쓰지 않음");
  ok(M.trailMatchesActual(trail, { model: "claude-fable-5-1", ts: 100 }) === false && M.trailMatchesActual(trail, null) === false && M.trailMatchesActual({ last: null, change: null }, { model: "x", ts: 1 }) === false, "모델이 다르거나 재료가 없으면 쓰지 않음");
}

console.log("[2] 다시 열 때 값 계산");
{
  const absent = { state: "absent", json: null };
  const L = (json) => ({ state: "read", json });
  const user = L({ effortLevel: "high", modelSettings: { "claude-opus-5-5": { effortLevel: "medium" } } });
  const R = (o) => M.reopenEffortFor("claude-opus-5-5", { local: absent, project: absent, user, ...o });
  ok(R({}).level === "medium" && R({}).source === "user", "프로젝트 값이 없으면 모델별 공용 칸(맨 위 칸 high 는 안 씀 — 실측)");
  ok(R({ local: L({ modelSettings: { "claude-opus-5-5": { effortLevel: "xhigh" } } }) }).level === "xhigh", "★프로젝트 로컬 모델별 칸이 공용 칸을 이김(실측)");
  ok(R({ local: L({ effortLevel: "low" }) }).level === "low" && R({ local: L({ effortLevel: "low" }) }).source === "local", "프로젝트 맨 위 칸도 공용 칸을 이김(실측)");
  ok(R({ local: L({ effortLevel: "low", modelSettings: { "claude-opus-5-5": { effortLevel: "high" } } }) }).level === "high", "같은 층에서는 모델별 칸 먼저");
  ok(R({ project: L({ effortLevel: "low" }), local: L({ effortLevel: "high" }) }).level === "high", "로컬이 공유 프로젝트 파일을 이김");
  ok(R({ local: L({ effortLevel: "max" }) }).level === "medium", "저장 불가 값 max 는 무시(실측)");
  ok(M.reopenEffortFor("claude-opus-5-5[1m]", { local: absent, project: absent, user }).level === "medium", "모델 꼬리표([1m])를 떼고 비교");
  ok(M.reopenEffortFor("claude-sonnet-5-5", { local: absent, project: absent, user }) === null, "★그 모델 칸이 없으면 모름 — 비교 안 함(맨 위 칸으로 단정 안 함)");
  ok(R({ local: L({ maxEffortLevel: "high" }) }) === null, "★상한 설정이 있으면 비교 안 함(검증 지적)");
  ok(M.reopenEffortFor("claude-opus-5-5", { local: absent, project: absent, user: L({ modelSettings: { "claude-opus-5-5": { effortLevel: "xhigh", maxEffortLevel: "high" } } }) }) === null, "모델별 상한도 같음");
  ok(M.reopenEffortFor("claude-opus-5-5", { local: absent, project: absent, user }, "high") === null, "환경 변수 지정이면 비교 안 함");
  ok(R({ project: L({ env: { CLAUDE_CODE_EFFORT_LEVEL: "high" } }) }) === null, "설정 파일 안의 환경 변수 지정도 같음");
  ok(R({ local: { state: "unreadable", json: null } }) === null, "못 읽은 파일이 있으면 비교 안 함");
  ok(M.reopenEffortFor("claude-opus-5-5", { local: absent, project: absent, user: L({ modelSettings: { opus: { effortLevel: "low" }, "claude-opus-5-5": { effortLevel: "medium" } } }) }) === null, "별칭 칸이 있으면 단정 안 함");
}

console.log("[3] 경고 판정");
{
  const now = Date.parse(T(10)), fresh = 7 * 864e5;
  const last = { model: "claude-opus-5-5", effort: "xhigh", ts: Date.parse(T(9)) };
  const D = (o) => M.ccEffortDrifts({ trail: { last, change: null }, reopen: null, pick: null, nowMs: now, freshMs: fresh, ...o });
  ok(D({}).length === 0, "비교 재료가 없으면 침묵");
  const a = D({ reopen: { level: "medium", source: "user" } });
  ok(a.length === 1 && /다시 열면 'medium'/.test(a[0].ko) && /저장된 값/.test(a[0].ko) && /지금 대화는 그대로/.test(a[0].ko) && /reopening/.test(a[0].en), "★최근 답≠다시 열 때 값 → 미리 경고(지금 대화는 그대로임을 밝힘)");
  ok(a[0].sig === D({ reopen: { level: "medium", source: "user" } })[0].sig && a[0].sig !== D({ reopen: { level: "high", source: "user" } })[0].sig, "경고 신원은 값 쌍마다 하나");
  ok(/이 프로젝트에 고정된 값/.test(D({ reopen: { level: "high", source: "local" } })[0].ko), "프로젝트 값이면 그렇게 말함");
  ok(D({ reopen: { level: "xhigh", source: "user" } }).length === 0, "같으면 경고 없음");
  // 이 창에서 방금 고른 값(실제 창 확인에서 발견한 거짓 경고)
  const picked = (o) => D({ reopen: { level: "high", source: "local" }, pick: { model: "claude-opus-5-5", effort: "high", ts: last.ts + 5, ...o } });
  ok(picked({}).length === 0, "★마지막 답 뒤에 이 창에서 고른 값이면 미리 경고 안 함");
  ok(picked({ ts: last.ts - 5 }).length === 1, "그 뒤 답이 나왔는데도 값이 다르면 경고(고른 값이 안 먹었거나 다시 바뀜)");
  ok(picked({ effort: "low" }).length === 1, "고른 값과 다시 열 때 값이 다르면 경고(다른 창이 바꿈)");
  ok(picked({ model: "claude-fable-5-1" }).length === 1, "다른 모델에서 고른 기록이면 경고");
  const mx = D({ trail: { last: { ...last, effort: "max" }, change: null }, reopen: { level: "xhigh", source: "user" } });
  ok(mx.length === 1 && /저장되지 않는 값/.test(mx[0].ko), "max 는 저장 불가라 돌아간다고 알림");
  ok(D({ trail: { last: { ...last, ts: now - fresh - 1 }, change: null }, reopen: { level: "medium", source: "user" } }).length === 0, "옛 답은 비교 안 함");
  const change = { model: "claude-opus-5-5", from: "xhigh", to: "medium", ts: Date.parse(T(9)) };
  const cur = { model: "claude-opus-5-5", effort: "medium", ts: Date.parse(T(9)) };
  const c = D({ trail: { last: cur, change } });
  ok(c.length === 1 && /직전 답은 강도 'xhigh'/.test(c[0].ko) && /직접 바꾸신 게 아니면/.test(c[0].ko) && c[0].sig.includes(String(change.ts)), "★직전 답과 강도가 달라지면 안내(중립 문구·변화마다 새 신원)");
  ok(D({ trail: { last: cur, change }, pick: { model: "claude-opus-5-5", effort: "medium", ts: change.ts - 5 } }).length === 0, "★이 창에서 고른 값이면 안내 안 함");
  ok(D({ trail: { last: cur, change }, pick: { model: "claude-opus-5-5", effort: "medium", ts: change.ts + 5 } }).length === 1, "변화 뒤에 고른 기록은 이 변화의 근거가 아님");
  ok(D({ trail: { last: cur, change }, pick: { model: "claude-opus-5-5", effort: "high", ts: change.ts - 5 } }).length === 1, "다른 값을 고른 기록이면 안내");
  ok(D({ trail: { last: cur, change }, pick: { model: "claude-fable-5-1", effort: "medium", ts: change.ts - 5 } }).length === 1, "다른 모델에서 고른 기록이면 안내");
  ok(D({ trail: { last: { ...cur, effort: "max" }, change: { ...change, to: "max" } } }).length === 0, "max 로 바뀐 것은 직접 고를 때만 나와 안내 안 함");
  ok(D({ trail: { last: { ...cur, effort: "high" }, change } }).length === 0, "지금 값이 아닌 옛 변화는 안내 안 함");
  ok(D({ trail: { last: cur, change: { ...change, ts: now - fresh - 1 } } }).length === 0, "오래된 변화는 안내 안 함");
}

console.log("[4] 어느 창의 선택인가");
{
  // 검증 재현: A 포커스 끝 1000 · B 시작 1100 · B 에서 변경 1500
  const A = M.shouldPinChoice(1500, 0, 1000), B = M.shouldPinChoice(1700, 1100, null);
  ok(A === false, "★창을 떠난 뒤의 변경은 떠난 창의 것이 아님(모델 경고용 2초 여유 없음)");
  ok(B === true, "포커스 중인 창의 변경은 그 창의 것");
  ok(M.shouldPinChoice(1500, 1100, null) === false, "★포커스를 얻은 직후(사람이 고를 수 없는 시간)의 변경은 쓰지 않음 — 불확실");
  ok(M.shouldPinChoice(1000, 0, 1000) === true, "떠나기 전의 변경은 내 것");
  ok(M.shouldPinChoice(1000, null, null) === false, "포커스 이력이 없으면 내 것이 아님");
  ok(M.shouldPinChoice(NaN, 0, null) === false, "시각을 모르면 쓰지 않음");
  const d = M.diffClaudeChoices({ model: "opus", efforts: { a: "high", b: "low" } }, { model: "opus", efforts: { a: "xhigh" } });
  ok(d.model === undefined && d.efforts.a === "xhigh" && d.efforts.b === null, "바뀐 칸만·지운 칸은 지움으로");
  ok(M.diffClaudeChoices({ model: "opus", efforts: { a: "x" } }, { model: "opus", efforts: { a: "x" } }) === null, "★값이 그대로면(설치가 파일을 다시 쓴 경우 등) 변경 없음");
  ok(M.diffClaudeChoices({ model: "opus", efforts: {} }, { model: "", efforts: {} }).model === null, "모델을 기본값으로 되돌리면 지움으로");
  ok(M.isSingleChoice({ efforts: { a: "x" } }) === true && M.isSingleChoice({ model: "opus", efforts: {} }) === true, "한 항목이면 내 선택일 수 있음");
  ok(M.isSingleChoice({ efforts: { a: "x", b: "y" } }) === false && M.isSingleChoice({ model: "opus", efforts: { a: "x" } }) === false && M.isSingleChoice({ efforts: {} }) === false, "★여러 항목이 한꺼번에 바뀌면 다른 창 것이 섞였을 수 있어 쓰지 않음(검증 1판 재현)");
  ok(M.readClaudeChoices({ model: "opus", effortLevel: "high", modelSettings: { a: { effortLevel: "low" }, b: {} } }).efforts.a === "low" && Object.keys(M.readClaudeChoices({ modelSettings: { b: {} } }).efforts).length === 0, "맨 위 칸은 선택으로 보지 않음(어느 모델인지 모름)");
}

console.log("[5] 프로젝트 파일 쓰기·풀기(임시 폴더)");
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc_pin_"));
  const file = M.projectLocalFile(dir);
  const guardOk = () => ({ ok: true });
  const change = { efforts: { "claude-opus-5-5": "xhigh" } };
  const P = (c, g = guardOk, r) => M.applyProjectPin(dir, c, r, g);
  ok(P(change).ok && JSON.parse(fs.readFileSync(file, "utf8")).modelSettings["claude-opus-5-5"].effortLevel === "xhigh", "파일이 없으면 만들어서 적음");
  const orig = JSON.stringify({ permissions: { allow: ["a"], deny: [] }, env: { X: "1" } }, null, 2).replace(/\n/g, "\r\n") + "\r\n";
  fs.writeFileSync(file, orig);
  ok(P({ model: "opus", efforts: { "claude-opus-5-5": "xhigh" } }).ok, "기존 파일에 적음");
  const after = fs.readFileSync(file, "utf8"), j = JSON.parse(after);
  ok(JSON.stringify(j.permissions) === JSON.stringify({ allow: ["a"], deny: [] }) && j.env.X === "1" && j.model === "opus" && j.modelSettings["claude-opus-5-5"].effortLevel === "xhigh", "★권한 등 기존 내용 보존 + 값 추가");
  ok(after.includes("\r\n") && /\r\n$/.test(after) && !/[^\r]\n/.test(after), "원래 줄 끝 서식 유지");
  let replaced = 0;
  ok(P({ efforts: { "claude-opus-5-5": "xhigh" } }, guardOk, () => { replaced++; return "ok"; }).ok && replaced === 0, "값이 같으면 쓰지 않음");
  const rec = { model: true, efforts: ["claude-opus-5-5"], ts: 1 };
  ok(M.clearProjectPin(dir, rec).ok && fs.readFileSync(file, "utf8") === orig, "★풀기 — 적은 칸만 지우면 원본과 바이트까지 같음");
  fs.writeFileSync(file, "{ 깨진 파일");
  const bad = P(change);
  ok(bad.ok === false && bad.why === "unreadable" && fs.readFileSync(file, "utf8") === "{ 깨진 파일", "★못 읽는 파일은 덮어쓰지 않음");
  ok(M.clearProjectPin(dir, rec).ok === false && fs.readFileSync(file, "utf8") === "{ 깨진 파일", "풀기도 못 읽는 파일은 건드리지 않음");
  fs.writeFileSync(file, "\uFEFF" + JSON.stringify({ a: 1 }));
  ok(P(change).ok && fs.readFileSync(file, "utf8").charCodeAt(0) === 0xfeff, "BOM 있는 파일도 읽고 유지");
  fs.unlinkSync(file);
  ok(P(change, () => ({ ok: false, why: "tracked" })).why === "tracked" && !fs.existsSync(file), "git 판정이 막으면 쓰지 않음");
  ok(P(change, guardOk, () => "failed").why === "write-failed", "저장 실패는 실패로 돌려줌");
  // git 확인 중 다른 구성요소가 저장한 권한 보존(검증 1판 재현)
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ["old"] } }));
  const raced = P(change, () => { fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ["old", "newly-approved"] } })); return { ok: true }; });
  const rj = JSON.parse(fs.readFileSync(file, "utf8"));
  ok(raced.ok && rj.permissions.allow.join() === "old,newly-approved" && rj.modelSettings["claude-opus-5-5"].effortLevel === "xhigh", "★git 확인 중 저장된 권한 보존 + 값 추가");
  // 교체 직전 다시 읽을 때 달라졌으면 새 내용으로 다시 합침
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ["a"] } }));
  const realRead = fs.readFileSync;
  let reads = 0, armed = true;
  fs.readFileSync = function (f, ...rest) { if (armed && String(f) === file) { reads++; if (reads === 3) { armed = false; fs.writeFileSync(file, JSON.stringify({ permissions: { allow: ["a", "b"], deny: ["d"] } })); } } return realRead.call(fs, f, ...rest); };
  let lateR;
  try { lateR = P(change); } finally { fs.readFileSync = realRead; }
  const lj = JSON.parse(fs.readFileSync(file, "utf8"));
  ok(lateR.ok && lj.permissions.allow.join() === "a,b" && lj.permissions.deny.join() === "d" && lj.modelSettings["claude-opus-5-5"].effortLevel === "xhigh", "★교체 직전에 바뀐 내용(허용·금지 규칙)도 보존");
  ok(!fs.readdirSync(path.dirname(file)).some((n) => n.endsWith(".tmp")), "임시 파일을 남기지 않음");
  // 계속 바뀌면 포기(덮어쓰지 않음)
  fs.writeFileSync(file, JSON.stringify({ n: 0 }));
  let n9 = 0;
  fs.readFileSync = function (f, ...rest) { if (String(f) === file) fs.writeFileSync(file, JSON.stringify({ n: ++n9 })); return realRead.call(fs, f, ...rest); };
  let busyR;
  try { busyR = P(change); } finally { fs.readFileSync = realRead; }
  ok(busyR.ok === false && busyR.why === "busy" && !JSON.parse(fs.readFileSync(file, "utf8")).modelSettings, "계속 바뀌면 쓰지 않고 실패로 돌려줌");
  // 기록
  const p1 = M.plannedPinRecord(undefined, { model: "opus", efforts: { a: "high" } }, 5);
  ok(p1.model === true && p1.efforts.join() === "a", "쓰기 전 기록 — 다루는 칸을 적음");
  const r1 = M.nextPinRecord(undefined, { model: "opus", efforts: { a: "high" } }, { ok: true }, 5);
  ok(r1.model === true && r1.efforts.join() === "a" && !r1.error, "쓰기 뒤 기록 — 성공 칸 반영");
  const p2 = M.plannedPinRecord(r1, { efforts: { b: null } }, 6);
  ok(p2.efforts.includes("a") && p2.efforts.includes("b") && p2.model === true, "★쓰기 전 기록은 지우는 칸도 남김·기존 칸 보존(도중에 꺼져도 칸이 안 빠짐)");
  const r2 = M.nextPinRecord(r1, { efforts: { b: "low" } }, { ok: false, why: "tracked" }, 6);
  ok(r2.efforts.join() === "a" && r2.error === "tracked", "실패면 이전 칸 그대로·이유만");
  const r3 = M.nextPinRecord(r2, { model: null, efforts: { a: null } }, { ok: true }, 7);
  ok(r3.model === undefined && r3.efforts.length === 0 && !r3.error, "성공하면 지운 칸 빼고 오류 해제");
  const L9 = { state: "read", json: { model: "fable", modelSettings: { a: { effortLevel: "low" } } } };
  const pi = M.pinnedItems({ model: true, efforts: ["a", "gone"], ts: 1 }, L9);
  ok(pi.model === "fable" && pi.efforts.a === "low" && Object.keys(pi.efforts).join() === "a", "★표시는 적은 칸의 지금 값(파일이 정본)");
  ok(Object.keys(M.pinnedItems({ efforts: ["a"], ts: 1 }, { state: "absent", json: null }).efforts).length === 0 && M.pinnedItems(undefined, L9).model === "", "파일이나 기록이 없으면 표시 없음");
}

console.log("[6] git 저장소에서(임시 저장소 실제 실행)");
{
  // 사용자 PC 의 전역 무시 설정(Claude Code 가 이 파일을 넣어 두기도 함)과 무관하게 시험한다
  const git = (dir, ...a) => cp.spawnSync("git", ["-c", "core.excludesFile=", "-C", dir, ...a], { encoding: "utf8", windowsHide: true });
  const runIn = (dir) => (args) => { const r = git(dir, ...args); return { status: r.error ? null : r.status, stdout: String(r.stdout || "") }; };
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "cc_pin_git_"));
  git(repo, "init", "-q");
  ok(M.projectPinGitGuard(repo, runIn(repo)).ok === true, "무시 대상이 아니면 저장소 로컬 제외 목록에 추가");
  const ex = fs.readFileSync(path.join(repo, ".git", "info", "exclude"), "utf8");
  ok(ex.includes(".claude/settings.local.json"), "제외 목록에 그 파일 한 줄");
  fs.mkdirSync(path.join(repo, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".claude", "settings.local.json"), "{}");
  ok(!git(repo, "status", "--porcelain").stdout.includes("settings.local"), "★git 상태에 나타나지 않음(커밋에 안 섞임)");
  ok(M.projectPinGitGuard(repo, runIn(repo)).ok === true && fs.readFileSync(path.join(repo, ".git", "info", "exclude"), "utf8") === ex, "두 번 불러도 줄이 늘지 않음");
  const sub = path.join(repo, "app", "public");
  fs.mkdirSync(sub, { recursive: true });
  ok(M.projectPinGitGuard(sub, runIn(sub)).ok === true, "저장소 하위 폴더 프로젝트");
  fs.mkdirSync(path.join(sub, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(sub, ".claude", "settings.local.json"), "{}");
  ok(!git(repo, "status", "--porcelain", "-uall").stdout.includes("app/public/.claude"), "★하위 폴더 경로로 제외됨");
  const tr = fs.mkdtempSync(path.join(os.tmpdir(), "cc_pin_tr_"));
  git(tr, "init", "-q");
  fs.mkdirSync(path.join(tr, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(tr, ".claude", "settings.local.json"), "{}");
  git(tr, "add", "-f", ".claude/settings.local.json");
  ok(M.projectPinGitGuard(tr, runIn(tr)).why === "tracked", "★이미 git 에 올라가 있으면 쓰지 않음");
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "cc_pin_plain_"));
  ok(M.projectPinGitGuard(plain, () => ({ status: 128, stdout: "" })).ok === true, "git 프로젝트가 아니면 그대로 씀");
  fs.mkdirSync(path.join(plain, ".git"));
  ok(M.projectPinGitGuard(plain, () => ({ status: null, stdout: "" })).why === "git-unknown", "★git 판정을 못 하면 쓰지 않음");
}

console.log("[7] 고정 흐름 — 산출물 코드 실제 실행(두 창)");
{
  const seg = pick(outSrc, "function maybePinClaudeChoice(");
  ok(!!seg, "(전제) 산출물에서 함수 추출");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cc_pin_home_"));
  const settingsFile = path.join(home, "settings.json");
  const pinFile = path.join(home, "cc-project-pin.json");
  const mkProj = () => fs.mkdtempSync(path.join(os.tmpdir(), "cc_pin_ws_"));
  const atomicWrite = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return true; };
  const setEffort = (opus, fable = "low", model = "opus") => fs.writeFileSync(settingsFile, JSON.stringify({ model, modelSettings: { "claude-opus-5-5": { effortLevel: opus }, "claude-fable-5-1": { effortLevel: fable } } }));
  const fails = { pinFile: false, crash: false };
  const lockBusy = { v: false }; // [D-2026-11-11-cc-remember] 고정 기록 잠금을 다른 창이 쥔 상태 흉내
  const notes = []; // [D-2026-11-11-cc-remember] 직접 고른 값을 옮겨 적은 뒤 상태 표시줄 안내
  const owner = { id: "" };
  const atomicWriteF = (f, t) => (fails.pinFile && f === pinFile ? false : atomicWrite(f, t));
  const readRecs = () => { try { return JSON.parse(fs.readFileSync(pinFile, "utf8")).byWorkspace; } catch { return {}; } };
  let nextId = 0;
  const mkWindow = (ws, focus, enabled = true) => {
    const id = "w" + ++nextId;
    const picks = [];
    const st = { last: M.readClaudeChoices(JSON.parse(fs.readFileSync(settingsFile, "utf8"))), focus, lastPoll: 0 };
    const body = new Function("readSettingsLayer", "readClaudeChoices", "diffClaudeChoices", "isSingleChoice", "shouldPinChoice", "applyProjectPin", "plannedPinRecord", "nextPinRecord", "claudeSettingsFile", "dashboardWorkspace", "isCcFocusOwner", "writeCcEffortPickFor", "ccPinEnabled", "readCcPinRecords", "atomicWrite", "normWs", "CC_PIN_FILE", "fs", "st", "noteCcPinned", "projectPinGitGuard", "withCcPinLock", "isStalePick", "stampPick", `
      let lastDriftSync = 1;
      const CC_PIN_PENDING_MAX_MS = 60000;
      return () => { let lastSeenClaudeChoices = st.last; let lastPinPollMs = st.lastPoll; let pendingCcPin = st.pending || null; const focusStartMs = st.focus.start, focusEndMs = st.focus.end;
        const f = ${seg.replace(/^function maybePinClaudeChoice\(\)/, "function ()").replace(/cc_effort_1\.|cc_remember_1\./g, "")};
        const r = f(); st.last = lastSeenClaudeChoices; st.lastPoll = lastPinPollMs; st.pending = pendingCcPin; return r; };`);
    const run = body(M.readSettingsLayer, M.readClaudeChoices, M.diffClaudeChoices, M.isSingleChoice, M.shouldPinChoice, (w, c) => { if (fails.crash) throw new Error("강제 종료 흉내"); return M.applyProjectPin(w, c, undefined, () => ({ ok: true })); }, M.plannedPinRecord, M.nextPinRecord, () => settingsFile, () => ws, () => owner.id === id, (w, p) => picks.push(p), () => enabled, readRecs, atomicWriteF, normWs, pinFile, fs, st, (c) => notes.push(c), () => ({ ok: true }), (w, fn) => (lockBusy.v ? { ok: false } : { ok: true, result: fn() }), R.isStalePick, R.stampPick);
    return { run, picks, st, focusNow() { owner.id = id; } };
  };
  const pinned = (ws) => M.readSettingsLayer(M.projectLocalFile(ws));
  const now = Date.now();
  setEffort("high");
  const wsA = mkProj(), wsB = mkProj();
  const A = mkWindow(wsA, { start: now - 60000, end: null });
  const B = mkWindow(wsB, { start: now - 60000, end: null });
  A.focusNow();
  ok(A.run() === false && !fs.existsSync(M.projectLocalFile(wsA)), "변화가 없으면 아무것도 안 씀");
  B.run();
  setEffort("xhigh");
  const ra = A.run();
  ok(ra === true && pinned(wsA).json.modelSettings["claude-opus-5-5"].effortLevel === "xhigh" && A.picks[0].effort === "xhigh", "★이 창에서 고른 값 → 이 프로젝트 파일에 적고 선택 기록");
  ok(readRecs()[normWs(wsA)].efforts.join() === "claude-opus-5-5", "기록에 칸 이름 남김");
  ok(JSON.parse(fs.readFileSync(settingsFile, "utf8")).modelSettings["claude-opus-5-5"].effortLevel === "xhigh", "사용자 공용 파일은 건드리지 않음");
  ok(B.run() === false && !fs.existsSync(M.projectLocalFile(wsB)) && B.picks.length === 0, "★같은 변경을 본 다른 창은 안 적음(포커스 표식이 다름)");
  ok(M.reopenEffortFor("claude-opus-5-5", { local: pinned(wsA), project: { state: "absent" }, user: { state: "read", json: { modelSettings: { "claude-opus-5-5": { effortLevel: "low" } } } } }).level === "xhigh", "★다른 프로젝트가 공용 값을 바꿔도 이 프로젝트의 다시 열 때 값은 그대로");
  setEffort("xhigh", "low", "fable");
  A.run();
  ok(pinned(wsA).json.model === "fable", "모델을 고르면 모델도 적음");
  // 포커스 잃음 알림이 늦은 창(검증 2·3판 재현): A 는 자기가 포커스인 줄 알지만 B 가 표식을 가져감
  const wsLate = mkProj(), wsNew = mkProj();
  const Late = mkWindow(wsLate, { start: now - 60000, end: null });
  const New = mkWindow(wsNew, { start: now - 60000, end: null });
  Late.focusNow(); Late.run();
  New.focusNow(); New.run();
  setEffort("high", "low", "fable");
  ok(Late.run() === false && !fs.existsSync(M.projectLocalFile(wsLate)) && Late.picks.length === 0, "★알림이 늦은 창은 몇 번을 확인해도 다른 창의 선택을 안 적음");
  ok(Late.run() === false && !fs.existsSync(M.projectLocalFile(wsLate)), "다음 확인에서도 안 적음");
  ok(New.run() === true && pinned(wsNew).json.modelSettings["claude-opus-5-5"].effortLevel === "high", "표식을 가진 창은 적음");
  // 읽는 사이 파일이 바뀐 경우(검증 4판 재현): 앞 저장의 내용에 새 저장의 시각을 붙이지 않는다
  const wsRace = mkProj();
  const Race = mkWindow(wsRace, { start: now - 60000, end: null });
  Race.focusNow(); Race.run();
  setEffort("medium", "low", "fable");
  const realRead7 = fs.readFileSync;
  let armed7 = true;
  fs.readFileSync = function (f, ...rest) { const out = realRead7.call(fs, f, ...rest); if (armed7 && String(f) === settingsFile) { armed7 = false; const later = new Date(Date.now() + 5000); fs.writeFileSync(settingsFile, JSON.stringify({ model: "fable", modelSettings: { "claude-opus-5-5": { effortLevel: "xhigh" }, "claude-fable-5-1": { effortLevel: "low" } } })); fs.utimesSync(settingsFile, later, later); } return out; };
  let raceR;
  try { raceR = Race.run(); } finally { fs.readFileSync = realRead7; }
  ok(raceR === false && !fs.existsSync(M.projectLocalFile(wsRace)) && Race.picks.length === 0, "★읽는 사이 파일이 바뀌면 앞 저장의 값을 적지 않음");
  ok(Race.run() === true && pinned(wsRace).json.modelSettings["claude-opus-5-5"].effortLevel === "xhigh", "★다음 확인에서 새 내용과 새 시각으로 적음");
  // 포커스를 얻기 전 다른 창의 선택 + 그 뒤 선택과 무관한 재저장(검증 5판 재현: 설치기가 훅만 다시 저장)
  const wsRe = mkProj();
  const Re = mkWindow(wsRe, { start: now - 60000, end: null });
  Re.focusNow(); Re.run();
  setEffort("medium", "low", "fable"); // 다른 창의 선택
  const refresh = new Function("readSettingsLayer", "readClaudeChoices", "claudeSettingsFile", "st", `let lastSeenClaudeChoices = st.last; (${pick(outSrc, "function refreshSeenClaudeChoices(").replace(/cc_effort_1\./g, "")})(); st.last = lastSeenClaudeChoices;`);
  refresh(M.readSettingsLayer, M.readClaudeChoices, () => settingsFile, Re.st); // 이 창이 포커스를 얻는 순간
  Re.focusNow();
  const later9 = new Date(Date.now() + 2000);
  fs.utimesSync(settingsFile, later9, later9); // 내용은 그대로 다시 저장된 셈
  ok(Re.run() === false && !fs.existsSync(M.projectLocalFile(wsRe)) && Re.picks.length === 0, "★포커스 전 다른 창의 선택은 그 뒤 파일이 다시 저장돼도 내 선택으로 안 적음");
  // 포커스 때 공용 파일을 못 읽은 경우(재검증 재현): 옛 기준값으로 다른 창의 선택을 내 것으로 보지 않음
  const wsNo = mkProj();
  const No = mkWindow(wsNo, { start: now - 60000, end: null });
  No.focusNow(); No.run();
  setEffort("xhigh", "low", "fable"); // 다른 창의 선택
  const goodSettings = fs.readFileSync(settingsFile, "utf8");
  fs.writeFileSync(settingsFile, "{ 교체 중");
  refresh(M.readSettingsLayer, M.readClaudeChoices, () => settingsFile, No.st);
  ok(No.st.last === null, "★포커스 때 못 읽으면 기준값을 비움");
  fs.writeFileSync(settingsFile, goodSettings);
  ok(No.run() === false && !fs.existsSync(M.projectLocalFile(wsNo)) && No.picks.length === 0, "★다음 정상 판독은 기준값만 잡고 쓰지 않음");
  ok(JSON.stringify(No.st.last.efforts) === JSON.stringify(M.readClaudeChoices(JSON.parse(goodSettings)).efforts), "기준값을 새로 잡음");
  setEffort("medium", "low", "fable");
  ok(No.run() === true && pinned(wsNo).json.modelSettings["claude-opus-5-5"].effortLevel === "medium", "그 뒤 이 창의 선택은 정상 저장");
  // 창을 떠난 뒤 일어난 변경
  const wsD = mkProj();
  const D = mkWindow(wsD, { start: now - 60000, end: now - 30000 });
  D.focusNow();
  setEffort("high", "low", "fable"); // 앞 값과 달라야 함
  ok(D.run() === false && !fs.existsSync(M.projectLocalFile(wsD)), "★창을 떠난 뒤 일어난 변경은 안 적음");
  // 끈 상태
  const wsC = mkProj();
  const C = mkWindow(wsC, { start: now - 60000, end: null }, false);
  C.focusNow();
  setEffort("low", "low", "fable");
  C.run();
  ok(C.picks.length === 1 && !fs.existsSync(M.projectLocalFile(wsC)), "★끈 상태 — 선택 기록만 남고 프로젝트 파일은 안 씀");
  // 여러 항목이 한꺼번에(검증 1판: B 의 Opus 강도 + A 의 다른 모델 강도)
  const wsE = mkProj();
  const E = mkWindow(wsE, { start: now - 60000, end: null });
  E.focusNow();
  setEffort("xhigh", "medium", "fable");
  ok(E.run() === false && !fs.existsSync(M.projectLocalFile(wsE)) && E.picks.length === 0, "★한꺼번에 여러 항목이 바뀌면 안 적음 — 다른 창 값이 이 프로젝트로 안 들어옴");
  setEffort("high", "medium", "fable");
  ok(E.run() === true && pinned(wsE).json.modelSettings["claude-opus-5-5"].effortLevel === "high" && !pinned(wsE).json.modelSettings["claude-fable-5-1"], "그 뒤 이 창의 한 항목 선택은 정상 저장");
  // 틈이 벌어진 뒤 첫 확인(한 항목만 — 다른 규칙이 아니라 틈 규칙이 막는지 본다)
  const wsG = mkProj();
  const G = mkWindow(wsG, { start: now - 60000, end: null });
  G.focusNow(); G.run();
  setEffort("low", "medium", "fable");
  G.st.lastPoll = Date.now() - 5000;
  ok(G.run() === false && !fs.existsSync(M.projectLocalFile(wsG)), "★틈이 벌어진 뒤 첫 확인에서 본 변경은 출처를 몰라 안 적음");
  // 기록 저장 실패: 프로젝트 파일도 안 쓰고 다음 확인 때 다시 시도
  const wsH = mkProj();
  const H = mkWindow(wsH, { start: now - 60000, end: null });
  H.focusNow(); H.run();
  fails.pinFile = true;
  setEffort("xhigh", "medium", "fable");
  ok(H.run() === false && !fs.existsSync(M.projectLocalFile(wsH)), "★기록 저장에 실패하면 프로젝트 파일을 쓰지 않음");
  fails.pinFile = false;
  ok(H.run() === true && pinned(wsH).json.modelSettings["claude-opus-5-5"].effortLevel === "xhigh" && readRecs()[normWs(wsH)].efforts.join() === "claude-opus-5-5", "★다음 확인 때 다시 시도해 둘 다 저장(풀 수 있는 상태)");
  // 프로젝트 파일 쓰기 실패: 칸은 기록에 안 남고 이유만
  const wsI = mkProj();
  fs.mkdirSync(path.join(wsI, ".claude"), { recursive: true });
  fs.writeFileSync(M.projectLocalFile(wsI), "{ 깨진 파일");
  const I = mkWindow(wsI, { start: now - 60000, end: null });
  I.focusNow(); I.run();
  setEffort("low", "medium", "fable");
  I.run();
  const recI = readRecs()[normWs(wsI)];
  ok(recI.error === "unreadable" && recI.efforts.length === 0 && fs.readFileSync(M.projectLocalFile(wsI), "utf8") === "{ 깨진 파일", "★프로젝트 파일을 못 쓰면 칸을 기록에 남기지 않고 이유만");
  // 기존 고정을 바꾸다 꺼진 경우(검증 2·3판 재현) + 그 뒤 다른 모델을 정상 선택해도 표시·풀기 유지
  const wsZ = mkProj();
  const Z = mkWindow(wsZ, { start: now - 60000, end: null });
  Z.focusNow(); Z.run();
  setEffort("medium", "medium", "fable");
  Z.run();
  setEffort("xhigh", "medium", "fable");
  fails.crash = true;
  let threw = false;
  try { Z.run(); } catch { threw = true; }
  fails.crash = false;
  ok(threw && pinned(wsZ).json.modelSettings["claude-opus-5-5"].effortLevel === "medium", "(전제) 프로젝트 파일 쓰기 전에 꺼짐 — 파일은 이전 값");
  ok(M.pinnedItems(readRecs()[normWs(wsZ)], pinned(wsZ)).efforts["claude-opus-5-5"] === "medium", "★꺼진 뒤에도 파일의 고정값이 표시됨");
  const Z2 = mkWindow(wsZ, { start: now - 60000, end: null }); // 재시작
  Z2.focusNow(); Z2.run();
  setEffort("xhigh", "high", "fable");
  Z2.run();
  const recZ = readRecs()[normWs(wsZ)];
  ok(M.pinnedItems(recZ, pinned(wsZ)).efforts["claude-opus-5-5"] === "medium" && M.pinnedItems(recZ, pinned(wsZ)).efforts["claude-fable-5-1"] === "high", "★재시작 뒤 다른 모델을 골라도 앞 고정값이 표시에 남음");
  ok(M.clearProjectPin(wsZ, recZ).ok && !pinned(wsZ).json.modelSettings, "★풀기로 전부 지울 수 있음");
  // [D-2026-11-11-cc-remember · 구현 검증 f-0a72c9e5] 고정 기록 잠금을 다른 창이 쥐어 못 옮긴 선택 — 그 확인이 2.5초를 넘겨도(공백) 버리지 않고 다음 확인 때 옮김
  const wsP = mkProj();
  setEffort("high");
  const P = mkWindow(wsP, { start: now - 60000, end: null });
  P.focusNow(); P.run();
  lockBusy.v = true;
  setEffort("xhigh");
  ok(P.run() === false && !fs.existsSync(M.projectLocalFile(wsP)) && P.st.pending && P.st.pending.change.efforts["claude-opus-5-5"] === "xhigh", "잠금을 못 잡으면 쓰지 않고 그 선택을 대기 칸에 둠");
  P.st.lastPoll = Date.now() - 10000; // 잠금 대기·git 확인으로 확인 간격이 2.5초를 넘음(공백)
  lockBusy.v = false;
  ok(P.run() === true && pinned(wsP).json.modelSettings["claude-opus-5-5"].effortLevel === "xhigh" && readRecs()[normWs(wsP)].efforts.includes("claude-opus-5-5") && !P.st.pending, "★공백 판정과 무관하게 대기 칸의 선택을 먼저 옮김(프로젝트 파일·고정 기록)");
  lockBusy.v = true;
  setEffort("low");
  P.run();
  P.st.pending.ts = Date.now() - 61000; // 60초가 지난 대기
  lockBusy.v = false;
  ok(P.run() === false && pinned(wsP).json.modelSettings["claude-opus-5-5"].effortLevel === "xhigh" && !P.st.pending, "60초가 지난 대기 선택은 버림(그사이 다른 선택이 있었을 수 있음)");
  // [구현 검증 f-6d10e2a8] 대기 중인 옛 선택이 그 뒤 끝난 직접 선택·풀기를 덮지 않음 — 시각은 사용자가 고른 시각(공용 파일이 바뀐 시각)
  const refreshW = (W) => refresh(M.readSettingsLayer, M.readClaudeChoices, () => settingsFile, W.st); // 그 창이 포커스를 얻는 순간
  const stampAt = (ms) => { const d = new Date(ms); fs.utimesSync(settingsFile, d, d); };
  const opusOf = (w) => { const l = pinned(w); return l.state === "read" && l.json.modelSettings && l.json.modelSettings["claude-opus-5-5"] ? l.json.modelSettings["claude-opus-5-5"].effortLevel : undefined; };
  // ① 같은 폴더 두 창: A 의 xhigh 가 대기 → B 가 medium 을 고르고 저장까지 끝냄 → A 로 돌아옴(검증 재현)
  const wsQ = mkProj();
  setEffort("high");
  const QA = mkWindow(wsQ, { start: now - 60000, end: null }), QB = mkWindow(wsQ, { start: now - 60000, end: null });
  QA.focusNow(); QA.run();
  lockBusy.v = true;
  setEffort("xhigh"); stampAt(Date.now() - 3000);
  QA.run();
  ok(QA.st.pending && QA.st.pending.change.efforts["claude-opus-5-5"] === "xhigh" && !fs.existsSync(M.projectLocalFile(wsQ)), "(전제) A 의 xhigh 가 대기");
  lockBusy.v = false;
  QB.focusNow(); refreshW(QB); QB.run();
  setEffort("medium"); stampAt(Date.now() + 1000);
  ok(QB.run() === true && opusOf(wsQ) === "medium", "(전제) B 의 medium 이 그 프로젝트에 저장됨");
  const notesQ = notes.length;
  QA.focusNow(); refreshW(QA);
  QA.run();
  ok(opusOf(wsQ) === "medium" && !QA.st.pending && notes.length === notesQ, "★A 로 돌아와도 대기 중이던 옛 xhigh 가 B 의 medium 을 덮지 않음(대기 버림 · '고정했어요' 안내도 없음)");
  QA.run();
  ok(opusOf(wsQ) === "medium" && readRecs()[normWs(wsQ)].efforts.includes("claude-opus-5-5"), "★다음 확인에서도 medium 그대로 · 고정 칸 유지");
  // ② 대기 뒤 같은 폴더에서 '풀기'를 끝냄 → 대기 선택을 다시 고정하지 않음 · 그 뒤 새로 고르면 평소처럼 고정
  const unpinSeg = pick(outSrc, "function unpinCcProject(");
  ok(!!unpinSeg, "(전제) 산출물에서 풀기 함수 추출");
  const unpin = new Function("withCcPinLock", "readCcPinRecords", "normWs", "clearProjectPin", "atomicWrite", "CC_PIN_FILE", "vscode", "tE", `let lastDriftSync = 1; return ${unpinSeg.replace(/^function unpinCcProject\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\./g, "")};`)((w, fn) => (lockBusy.v ? { ok: false } : { ok: true, result: fn() }), readRecs, normWs, M.clearProjectPin, atomicWriteF, pinFile, { window: { showWarningMessage: () => undefined } }, (k) => k);
  const wsR2 = mkProj();
  setEffort("high");
  const UA = mkWindow(wsR2, { start: now - 60000, end: null });
  UA.focusNow(); UA.run();
  setEffort("low"); stampAt(Date.now() - 5000);
  ok(UA.run() === true && opusOf(wsR2) === "low", "(전제) 먼저 low 를 고정");
  lockBusy.v = true;
  setEffort("xhigh"); stampAt(Date.now() - 3000);
  UA.run();
  ok(UA.st.pending && UA.st.pending.change.efforts["claude-opus-5-5"] === "xhigh", "(전제) xhigh 가 대기");
  lockBusy.v = false;
  unpin(wsR2);
  ok(opusOf(wsR2) === undefined && readRecs()[normWs(wsR2)].released === true, "(전제) 풀기 완료(프로젝트 파일에서 지움 · 풀어 둠 표식)");
  UA.run();
  ok(opusOf(wsR2) === undefined && !UA.st.pending && readRecs()[normWs(wsR2)].released === true && readRecs()[normWs(wsR2)].efforts.length === 0, "★풀기 뒤 대기 중이던 옛 선택을 다시 고정하지 않음");
  setEffort("medium"); stampAt(Date.now() + 2000);
  ok(UA.run() === true && opusOf(wsR2) === "medium", "★풀기 뒤 새로 고른 값은 평소처럼 고정(풀기 시각보다 늦음)");
  // ③ 칸별: 대기는 Opus 강도 · 그사이 다른 창이 같은 폴더의 다른 모델 강도를 고름 → 대기 선택은 그대로 옮김(다른 칸)
  const wsK = mkProj();
  setEffort("high", "low");
  const KA = mkWindow(wsK, { start: now - 60000, end: null }), KB = mkWindow(wsK, { start: now - 60000, end: null });
  KA.focusNow(); KA.run();
  lockBusy.v = true;
  setEffort("xhigh", "low"); stampAt(Date.now() - 3000);
  KA.run();
  lockBusy.v = false;
  KB.focusNow(); refreshW(KB); KB.run();
  setEffort("xhigh", "medium"); stampAt(Date.now() + 1000);
  KB.run();
  KA.focusNow(); refreshW(KA);
  ok(KA.run() === true && opusOf(wsK) === "xhigh" && pinned(wsK).json.modelSettings["claude-fable-5-1"].effortLevel === "medium" && !KA.st.pending, "★다른 칸의 늦은 선택은 대기 선택을 막지 않음(Opus xhigh · Fable medium 둘 다)");
}

console.log("[8] 배선");
{
  ok(/const settingsPoll = setInterval\(\(\) => \{\n    if \(!vscode\.window\.state\.focused\) return;[\s\S]{0,200}try \{ if \(maybePinClaudeChoice\(\)\) scheduleRender\(\); \} catch/.test(ext), "★포커스 중인 창의 폴링에서 호출");
  ok((ext.match(/maybePinClaudeChoice\(\)/g) || []).length === 2, "★그 밖에서는 부르지 않음(정의+폴링 1곳 — 포커스 없는 창의 감시 이벤트로 쓰지 않음)");
  ok((ext.match(/focusEndMs = null; claimCcFocusOwner\(\);/g) || []).length === 2, "★포커스를 얻을 때(시작·전환) 표식을 적음");
  ok(/if \(scan\.trail\.last && trailMatchesActual\(scan\.trail, scan\.actual\)\) ccEffort = /.test(ext), "★경고도 최신 답과 같은 기록일 때만");
  ok(/lastSeenSettingsModel = readClaudeSettingsModel\(\);\n  refreshSeenClaudeChoices\(\);/.test(ext), "★시작 때 값은 고른 것으로 보지 않음(스냅샷)");
  ok(/if \(e\.focused\) \{ focusStartMs = Date\.now\(\); focusEndMs = null; claimCcFocusOwner\(\); refreshSeenClaudeChoices\(\); \}/.test(ext), "★포커스를 얻는 순간 관찰값을 새로 읽음");
  ok(/for \(const d of ccEffort\) bothD\(d\.sig, d\.ko, d\.en\);/.test(ext), "경고를 기존 경보 통로로 보냄");
  ok(/reopenEffortFor\(scan\.trail\.last\.model, \{ local: readSettingsLayer\(projectLocalFile\(ws\)\), project: readSettingsLayer\(projectSharedFile\(ws\)\), user: readSettingsLayer\(claudeSettingsFile\(\)\) \}, process\.env\.CLAUDE_CODE_EFFORT_LEVEL\)/.test(ext), "다시 열 때 값은 세 파일+환경 변수로 계산");
  ok(/startModel \? startModel\.model : readClaudeSettingsModel\(\)/.test(ext), "★프로젝트 모델 값이 있으면 모델 경고도 그 값 기준(고정 프로젝트 거짓 경고 방지)");
  ok(/m\?\.type === "ccUnpin"\) \{ const wsU = boundCardWs\(m\.ws\); if \(wsU\) unpinCcProject\(wsU\);/.test(ext), "풀기 버튼은 보이던 프로젝트에만 적용");
  ok(/"pinClaudeChoicePerProject", true\)/.test(ext) && require(path.join(ROOT, "package.json")).contributes.configuration.properties["codexBridge.pinClaudeChoicePerProject"].default === true, "끄는 설정(기본 켜짐)");
  const a = ext.slice(ext.indexOf("function brainActualTexts("), ext.indexOf("function brainActualTexts(") + 1200);
  ok(/effA \? ` · \$\{effA\}` : ""/.test(a), "실제 답 줄에 강도 표시");
  const wf = fs.readFileSync(path.join(ROOT, "src", "cc-effort.ts"), "utf8");
  ok(!/claudeSettingsFile|settings\.json"\)\s*,\s*[^)]*write/.test(wf) && !/writeFile[^\n]*settings\.json/.test(ext.slice(ext.indexOf("function maybePinClaudeChoice("), ext.indexOf("function ccProjectPinView("))), "공용 settings.json 에 쓰는 코드 없음");
}

console.log("[9] 화면 — 산출물 코드 실행");
{
  const i = outSrc.indexOf('    var pinRo = $("ccPinRo"), pinD = d.ccProjectPin;');
  const j = outSrc.indexOf("\n    // [UI 개편 묶음 4] 담당 칸 아래 줄", i); // 묶음 4 에서 상태 줄 그리기가 vStatusLine 으로 옮겨 가며 바뀐 주석(그 앞까지가 '이 프로젝트 고정' 줄)
  ok(i > 0 && j > i, "(전제) 조각 추출");
  const seg = outSrc.slice(i, j);
  const mk = () => { const o = { children: [], style: {}, attrs: {}, listeners: {}, textContent: "", appendChild(c) { this.children.push(c); return c; }, replaceChildren() { this.children = []; }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(k, f) { this.listeners[k] = f; } }; return o; };
  const run = (d) => {
    const ro = mk(); const posted = [];
    const document = { createTextNode: (t) => ({ textContent: t }) };
    const el = (_t, _c, text) => { const e = mk(); e.textContent = text; return e; };
    new Function("document", "$", "T", "d", "el", "vscode", seg)(document, () => ro, (ko) => ko, d, el, { postMessage: (m) => posted.push(m) });
    return { ro, posted, text: ro.children.map((c) => c.textContent).join("") };
  };
  const a = run({ workspace: "D:/p", contract: { harnessMode: "claude-codex" }, ccProjectPin: { enabled: true, items: ["opus-5-5 xhigh"], error: "" } });
  ok(/이 프로젝트 고정: opus-5-5 xhigh/.test(a.text) && /풀기/.test(a.text), "★고정값과 풀기 버튼 표시");
  a.ro.children[1].listeners.click();
  ok(a.posted[0].type === "ccUnpin" && a.posted[0].ws === "D:/p", "풀기는 보이던 프로젝트를 실어 보냄");
  ok(/이 프로젝트 고정 없음/.test(run({ contract: {}, ccProjectPin: { enabled: true, items: [], error: "" } }).text), "고정 없으면 그렇게 표시·버튼 없음");
  ok(/꺼짐/.test(run({ contract: {}, ccProjectPin: { enabled: false, items: [], error: "" } }).text), "끈 상태 표시");
  ok(/git에 올라가/.test(run({ contract: {}, ccProjectPin: { enabled: true, items: [], error: "이 프로젝트 설정 파일이 git에 올라가 있어 고정하지 않았어요" } }).text), "못 고정한 이유 표시");
  ok(run({ contract: { harnessMode: "codex-codex" }, ccProjectPin: { enabled: true, items: ["x"], error: "" } }).ro.children.length === 0, "구현 담당이 Codex 면 표시 안 함");
}

console.log("[차례 경계] 강도가 달라진 기록은 그 차례 안에서만 '직전 답'이다(사용자 실보고 2026-11-07)");
{
  const prompt = (o = {}) => JSON.stringify({ type: "user", cwd: WS, isSidechain: false, origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text: "질문" }] }, ...o });
  const tail = (lines, prev) => M.parseEffortTrail(lines.join("\n"), WS, normWs, prev);
  const a = (m, effort = "xhigh") => line({ effort, timestamp: T(m) });
  const same = tail([a(1, "medium"), a(2), a(3), JSON.stringify({ type: "user", cwd: WS, toolUseResult: {}, message: { content: [{ type: "tool_result", content: "결과" }] } }), a(4)]);
  ok(same.change && same.change.from === "medium" && same.change.to === "xhigh", "같은 차례 안에서는 답이 이어져도(도구 결과 포함) 달라진 기록을 유지");
  const next = tail([a(1, "medium"), a(2), prompt(), a(3)]);
  ok(next.change === null && next.last.effort === "xhigh", "★다음 사람 말이 오면 달라진 기록을 지움");
  const reported = tail([prompt(), a(1, "medium"), prompt(), a(2), a(3), prompt(), a(4), a(5)]);
  const now = Date.parse(T(6));
  const opts = { trail: reported, reopen: { level: "xhigh", source: "local" }, pick: null, nowMs: now, freshMs: 7 * 24 * 3600 * 1000 };
  ok(reported.change === null && M.ccEffortDrifts(opts).length === 0, "★실보고 순서(medium 시험 1회 → xhigh 로 계속)는 경고 없음 — 저장값도 xhigh 면 침묵");
  const turn = tail([prompt(), a(1, "medium"), prompt(), a(2), a(3)]);
  const shown = M.ccEffortDrifts({ ...opts, trail: turn });
  ok(shown.length === 1 && /직전 답은 강도 'medium'/.test(shown[0].ko), "바뀐 그 차례에는 지금처럼 안내");
  ok(M.ccEffortDrifts({ ...opts, trail: turn, pick: { model: "claude-opus-5-5", effort: "xhigh", ts: Date.parse(T(1)) } }).length === 0, "그 차례라도 이 창에서 고른 값이면 안내 안 함");
  const again = tail([a(1, "medium"), a(2), prompt(), a(3), prompt(), a(4, "high")]);
  ok(again.change && again.change.from === "xhigh" && again.change.to === "high", "지운 뒤 다시 바뀌면 새 변화를 잡음");
  const part = tail([a(1, "medium"), a(2)]);
  ok(part.change && tail([prompt()], part).change === null && tail([prompt()], part).last.effort === "xhigh", "★이어 읽기 — 앞 조각의 기록도 사람 말에서 지움(마지막 답은 유지)");
  const keeps = [
    ["도구 결과", JSON.stringify({ type: "user", cwd: WS, toolUseResult: { x: 1 }, origin: { kind: "human" }, message: { content: [{ type: "text", text: "x" }] } })],
    ["도구 결과(칸 없는 모양)", JSON.stringify({ type: "user", cwd: WS, message: { content: [{ type: "tool_result", content: "x" }] } })],
    ["안내문", prompt({ isMeta: true })],
    ["압축 요약", prompt({ isCompactSummary: true })],
    ["곁가지", prompt({ isSidechain: true })],
    ["작업 알림", prompt({ origin: { kind: "task-notification" } })],
    ["빈 글", JSON.stringify({ type: "user", cwd: WS, message: { content: "" } })],
  ];
  for (const [name, l] of keeps) ok(tail([a(1, "medium"), a(2), l]).change !== null, `${name}은(는) 차례를 넘기지 않음`);
  ok(tail([a(1, "medium"), a(2), JSON.stringify({ type: "user", cwd: WS, message: { content: "옛 판 질문" } })]).change === null, "origin 칸이 없는 옛 판의 사람 말도 차례를 넘김");
  ok(tail([a(1, "medium"), a(2), prompt({ cwd: "D:/other" })]).change === null, "★차례 중 작업 폴더가 바뀌어도 사람 말이면 차례를 넘김");
  ok(tail([a(1, "medium"), a(2), '{"type":"user","message":{"content":"잘린 줄']).change !== null, "조각 경계로 잘린 줄은 건너뜀");
  ok(M.isHumanPrompt(null) === false && M.isHumanPrompt({ type: "assistant" }) === false, "사람 말 판별은 다른 줄을 거름");
  ok(M.isHumanPrompt({ type: "user", toolUseResult: { x: 1 }, message: { content: [{ type: "text", text: "x" }] } }) === false, "도구 결과 칸이 있으면 글이 섞여도 사람 말이 아님(사전 필터와 별개로 판별 자체가 거름)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
