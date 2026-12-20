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

console.log("[1-1] 마지막 답이 속한 차례가 시작된 때(프로젝트 값 따라가기의 재료 · D-2026-12-03-cc-follow)");
{
  const P = (lines, prev) => M.parseEffortTrail(lines.join("\n"), WS, normWs, prev);
  const prompt = (m, extra) => JSON.stringify({ type: "user", cwd: WS, isSidechain: false, origin: { kind: "human" }, timestamp: T(m), message: { role: "user", content: [{ type: "text", text: "질문" }] }, ...(extra || {}) });
  const toolResult = (m) => JSON.stringify({ type: "user", cwd: WS, isSidechain: false, timestamp: T(m), toolUseResult: { stdout: "ok" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } });
  const a = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), line({ effort: "xhigh", timestamp: T(3) })]);
  ok(a.turnAt === Date.parse(T(1)) && a.promptAt === Date.parse(T(1)) && a.last.ts === Date.parse(T(3)), "★마지막 답이 속한 차례의 시작 = 그 답 앞의 마지막 사람 말 시각(같은 차례의 답이 이어져도 그대로)");
  const b = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), prompt(4), line({ effort: "medium", timestamp: T(5) })]);
  ok(b.turnAt === Date.parse(T(4)), "★새 차례의 답이 오면 그 차례의 시작으로 바뀜");
  const c = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), prompt(4)]);
  ok(c.turnAt === Date.parse(T(1)) && c.promptAt === Date.parse(T(4)), "★말만 보내고 답이 아직 없으면 마지막 답의 차례는 앞 차례 그대로 — 새 말의 시각은 따로 들고 간다");
  const d = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), toolResult(3), line({ effort: "xhigh", timestamp: T(4) })]);
  ok(d.turnAt === Date.parse(T(1)) && d.last.ts === Date.parse(T(4)), "★도구 결과는 차례를 넘기지 않음 — 한 차례 안에서 늦게 온 답도 그 차례를 연 사람 말 시각으로 견준다");
  const meta = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), prompt(3, { isMeta: true }), prompt(4, { origin: { kind: "task-notification" } }), prompt(5, { isSidechain: true }), line({ effort: "xhigh", timestamp: T(6) })]);
  ok(meta.turnAt === Date.parse(T(1)), "안내문·작업 알림·곁가지의 말은 차례를 넘기지 않음");
  // Claude Code 가 스스로 적는 줄(실측 2.1.325~2.1.332 의 꼴 그대로): 중단 안내 · 내부 명령 줄과 그 출력은 rowSource 가 있고 turnOrigin 이 없다 / 사람 말은 turnOrigin="human" · rowSource 없음
  const selfRow = (m, text, rowSource, extra) => JSON.stringify({ type: "user", cwd: WS, isSidechain: false, timestamp: T(m), rowSource, message: { role: "user", content: typeof text === "string" ? text : [{ type: "text", text: text[0] }] }, ...(extra || {}) });
  const realPrompt = (m, content) => JSON.stringify({ type: "user", cwd: WS, isSidechain: false, origin: { kind: "human" }, promptSource: "sdk", turnOrigin: "human", turnPosition: { promptIndex: m, turnIndex: m }, timestamp: T(m), message: { role: "user", content } });
  const stop = P([realPrompt(1, [{ type: "text", text: "질문" }]), line({ effort: "xhigh", timestamp: T(2) }), selfRow(3, ["[Request interrupted by user for tool use]"], "harness"), prompt(4, { origin: { kind: "task-notification" } }), line({ effort: "xhigh", timestamp: T(5) })]);
  ok(stop.turnAt === Date.parse(T(1)) && stop.last.ts === Date.parse(T(5)), "★중단 안내 줄은 사람이 연 차례가 아님 — 그 뒤 작업 알림이 부른 답도 앞선 사람 말의 차례로 견준다(구현 검증 3회차: 중단 안내 시각이 차례 시작이 되어 방금 고른 값을 덮을 수 있었다)");
  ok(M.isHumanPrompt(JSON.parse(selfRow(3, ["[Request interrupted by user]"], "harness"))) === true && M.startsHumanTurn(JSON.parse(selfRow(3, ["[Request interrupted by user]"], "harness"))) === false, "(중단 안내는 '달라진 지점'을 지우는 종전 경계로는 그대로 세고, 차례 시작으로만 세지 않는다)");
  const cmd = P([realPrompt(1, "질문"), line({ effort: "xhigh", timestamp: T(2) }), selfRow(3, "<command-name>/model</command-name>", "local"), selfRow(4, "<local-command-stdout>Set model</local-command-stdout>", "local"), line({ effort: "xhigh", timestamp: T(5) })]);
  ok(cmd.turnAt === Date.parse(T(1)), "내부 명령 줄과 그 출력도 차례를 넘기지 않음(모델에 보낸 말이 아니다)");
  const sdk = P([realPrompt(1, "질문"), line({ effort: "xhigh", timestamp: T(2) }), JSON.stringify({ type: "user", cwd: WS, isSidechain: false, rowSource: "local", promptSource: "sdk", turnOrigin: "sdk", timestamp: T(3), message: { role: "user", content: [{ type: "text", text: "Answering your earlier question" }] } }), line({ effort: "xhigh", timestamp: T(4) })]);
  ok(sdk.turnAt === Date.parse(T(1)), "차례를 연 주체가 사람이 아니라고 적힌 줄(turnOrigin 이 human 이 아님)은 차례 시작으로 세지 않음(모르면 지키는 쪽)");
  const img = P([realPrompt(1, "질문"), line({ effort: "medium", timestamp: T(2) }), realPrompt(3, [{ type: "image", source: { type: "base64", data: "x" } }]), line({ effort: "xhigh", timestamp: T(4) })]);
  ok(img.turnAt === Date.parse(T(3)), "★글 없이 그림만 보낸 말도 사람이 연 차례(구현 검증 3회차: 놓쳐서 따라가기가 한 차례 늦었다)");
  const word = P([realPrompt(1, "질문"), line({ effort: "medium", timestamp: T(2) }), line({ effort: "xhigh", timestamp: T(3) }), realPrompt(4, "toolUseResult"), line({ effort: "xhigh", timestamp: T(5) })]);
  ok(word.turnAt === Date.parse(T(4)) && word.change === null, "★본문이 toolUseResult 한 낱말인 사람 말도 차례를 엶 — 사전 필터가 도구 결과로 잘못 거르지 않음(칸 이름 꼴로만 거른다)");
  const quoted = P([realPrompt(1, "질문"), line({ effort: "xhigh", timestamp: T(2) }), realPrompt(3, '설정에 "toolUseResult": 1 이라고 적혀 있어'), line({ effort: "xhigh", timestamp: T(4) })]);
  ok(quoted.turnAt === Date.parse(T(3)), "본문에 칸 이름 꼴의 글이 들어 있어도(줄 안에서는 따옴표가 \\\" 로 적힘) 사람 말로 읽음");
  const tr2 = P([realPrompt(1, "질문"), line({ effort: "xhigh", timestamp: T(2) }), JSON.stringify({ type: "user", cwd: WS, isSidechain: false, timestamp: T(3), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "" }] } }), line({ effort: "xhigh", timestamp: T(4) })]);
  ok(tr2.turnAt === Date.parse(T(1)), "도구 결과 블록만 있는 줄은(도구 결과 칸이 빠져 있어도) 차례를 넘기지 않음");
  ok(M.startsHumanTurn(JSON.parse(selfRow(3, "말", "새 꼬리표", { origin: { kind: "human" } }))) === true && M.startsHumanTurn(JSON.parse(prompt(3, { origin: undefined }))) === true, "사람이 보냈다고 적힌 줄은 다른 꼬리표가 붙어도 사람 말 · 이 칸들이 없는 옛 판의 줄은 종전 판정 그대로");
  const bare = (turnOrigin, extra) => ({ type: "user", isSidechain: false, turnOrigin, message: { role: "user", content: "말" }, ...(extra || {}) });
  ok(M.startsHumanTurn(bare("sdk")) === false && M.startsHumanTurn(bare("task_notification")) === false && M.startsHumanTurn(bare("human")) === true && M.startsHumanTurn(bare("human", { rowSource: "local" })) === true, "차례를 연 주체가 적혀 있으면 그것이 먼저 — 사람이면 차례 시작(다른 꼬리표가 있어도) · 사람이 아니면 아님(꼬리표가 없어도)");
  const e = P([line({ effort: "medium", timestamp: T(5) })], { last: { model: "claude-opus-5-5", effort: "medium", ts: Date.parse(T(4)) }, change: null, turnAt: Date.parse(T(2)), promptAt: Date.parse(T(3)) });
  ok(e.turnAt === Date.parse(T(3)), "이어 읽기 — 앞 조각에서 본 마지막 사람 말을 이어받아 그 뒤에 온 답의 차례 시작으로 씀");
  const e2 = P([prompt(6)], { last: { model: "claude-opus-5-5", effort: "medium", ts: Date.parse(T(4)) }, change: null, turnAt: Date.parse(T(2)), promptAt: Date.parse(T(3)) });
  ok(e2.turnAt === Date.parse(T(2)) && e2.promptAt === Date.parse(T(6)) && e2.last.ts === Date.parse(T(4)), "이어 읽기 — 새 조각에 답이 없으면 마지막 답의 차례 시작은 앞 조각의 것 그대로(새 말의 시각만 바뀜)");
  const f = P([line({ effort: "medium", timestamp: T(5) })], { last: { model: "claude-opus-5-5", effort: "medium", ts: Date.parse(T(4)) }, change: null });
  ok(f.turnAt === undefined && f.promptAt === undefined, "★읽은 범위에 그 차례의 사람 말이 없으면 비움(모름 — 지어내지 않는다)");
  const g = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), prompt(3), line({ effort: "low", cwd: "D:/other", timestamp: T(4) }), prompt(5), line({ timestamp: T(6) }), prompt(7), line({ effort: "xhigh", timestamp: T(8) })]);
  ok(g.turnAt === Date.parse(T(7)) && g.last.ts === Date.parse(T(8)), "★다른 폴더의 답·강도 칸 없는 답의 차례를 건너뛰어도 마지막 답의 차례 시작은 그 답 바로 앞의 사람 말(구현 검증 2회차 — 건너뛴 답 때문에 시작이 앞당겨지지 않는다)");
  const h = P([prompt(1), line({ effort: "xhigh", timestamp: T(2) }), JSON.stringify({ type: "user", cwd: WS, isSidechain: false, origin: { kind: "human" }, message: { role: "user", content: "시각 없는 말" } }), line({ effort: "xhigh", timestamp: T(4) })]);
  ok(h.turnAt === undefined, "시각을 못 읽은 사람 말 뒤의 답은 차례 시작을 모름(앞 차례의 시각을 물려 쓰지 않는다)");
  ok(P([]).turnAt === undefined && P([]).promptAt === undefined && P([prompt(1)]).turnAt === undefined && P([prompt(1)]).promptAt === Date.parse(T(1)), "답이 없으면 차례 시작도 없음(말의 시각만 들고 간다)");
  // 다시 연 직후의 어긋남 — 문구가 '앞으로 바뀔 수 있다'가 아니라 '이 창이 저장된 값으로 열렸을 수 있다'
  const now = Date.parse(T(10)), fresh = 7 * 864e5, lastA = { model: "claude-fable-5-2", effort: "xhigh", ts: Date.parse(T(9)) };
  const D = (o) => M.ccEffortDrifts({ trail: { last: lastA, change: null }, reopen: { level: "medium", source: "local" }, pick: null, nowMs: now, freshMs: fresh, ...o });
  const op = D({ openedAtMs: lastA.ts + 1 });
  ok(op.length === 1 && op[0].sig === "cc-effort-opened:claude-fable-5-2:xhigh!medium" && op[0].ko === M.openedDifferentText("xhigh", "medium").ko && /이 창이 'medium'로 열렸을 수 있으니, 보내기 전에 모델 버튼에서 강도를 확인하세요/.test(op[0].ko) && !/다시 열면/.test(op[0].ko) && /before you send/.test(op[0].en), "★이 창이 켜진 뒤 답이 아직 없으면: '이 창이 medium 으로 열렸을 수 있으니 보내기 전에 확인'(미래형 문구가 아님)");
  const run = D({ openedAtMs: lastA.ts });
  ok(run.length === 1 && run[0].sig.startsWith("cc-effort-reopen:") && /다시 열면 'medium'/.test(run[0].ko), "이 창이 켜진 뒤에 나온 답이면 종전 문구(지금 대화는 그대로 · 다시 열면 바뀜)");
  ok(D({}).length === 1 && D({})[0].sig.startsWith("cc-effort-reopen:"), "창이 켜진 때를 넘기지 않으면 종전 그대로");
  ok(D({ openedAtMs: lastA.ts + 1, pick: { model: "claude-fable-5-2", effort: "medium", ts: lastA.ts + 5 } }).length === 0, "마지막 답 뒤에 직접 고른 값이면 다시 연 직후에도 경고 없음(고른 값으로 열리는 것이 맞다)");
  ok(D({ openedAtMs: lastA.ts + 1, reopen: { level: "xhigh", source: "local" } }).length === 0, "값이 같으면 없음");
  const mxo = M.ccEffortDrifts({ trail: { last: { ...lastA, effort: "max" }, change: null }, reopen: { level: "xhigh", source: "user" }, pick: null, nowMs: now, freshMs: fresh, openedAtMs: lastA.ts + 1 });
  ok(mxo.length === 1 && mxo[0].sig === "cc-effort-max:claude-fable-5-2:max!xhigh" && mxo[0].popup === true && mxo[0].ko === M.openedMaxText("xhigh", false).ko && /저장되지 않는 값이라 이 창은 저장된 값인 'xhigh'로 열렸을 수 있어요/.test(mxo[0].ko) && /다시 고르세요/.test(mxo[0].ko) && /can't be saved/.test(mxo[0].en) && /이 프로젝트에 고정된 값인/.test(M.openedMaxText("xhigh", true).ko), "★지난 답이 max 였으면 '이 창은 저장된 값으로 열렸을 수 있다 · 다시 고르라'(D-2026-12-15-cc-warn-flow — 종전엔 '다시 열면 돌아갈 수 있다'만 냈고 한 번 확인하면 다시 뜨지 않았다)");
}

console.log("[1-3] 저장된 강도가 어디에도 없는 프로젝트도 max 안내(확인 검증 1회차 — 새 프로젝트를 처음부터 max 로 쓰면 아무 안내도 없었다)");
{
  const none = M.reopenEffortState("claude-opus-5-5", { local: { state: "read", json: { model: "opus" } }, project: { state: "absent", json: null }, user: { state: "read", json: { model: "opus" } } });
  ok(none.state === "none" && M.reopenEffortState("claude-opus-5-5", { local: { state: "read", json: { maxEffortLevel: "high" } }, project: { state: "absent", json: null }, user: { state: "absent", json: null } }).state === "unknown", "저장된 강도 없음(none)과 알 수 없음(상한 등 unknown)을 가른다");
  const last = { model: "claude-opus-5-5", effort: "max", ts: 1000 }; const D = (openedAtMs) => M.ccEffortDrifts({ trail: { last, change: null }, reopen: null, pick: null, nowMs: 2000, freshMs: 864e5, openedAtMs, noSavedEffort: true });
  const o = D(1500), r = D(500);
  ok(o.length === 1 && o[0].sig === "cc-effort-max:claude-opus-5-5:max!-" && o[0].popup === true && /max 가 아닌 강도로 열렸을 수 있어요/.test(o[0].ko) && r.length === 1 && r[0].sig === "cc-effort-max:claude-opus-5-5:max!-" && !r[0].popup && /max 가 아닌 강도로 돌아갈 수 있어요/.test(r[0].ko) && D(1500) && M.ccEffortDrifts({ trail: { last, change: null }, reopen: null, pick: null, nowMs: 2000, freshMs: 864e5, openedAtMs: 1500 }).length === 0, "★저장된 강도가 없어도 다시 연 직후와 첫 max 답 뒤에 알림 · 알 수 없으면(표시 없음) 종전대로 침묵");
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

console.log("[3-2] 직접 고른 강도 안내(경고 아님 · 사용자 지시 2026-12-02 — 직접 바꾸면 '무엇에서 무엇으로'를 알 수 있어야 한다)");
{
  const now = Date.parse(T(10)), fresh = 7 * 864e5;
  const last = { model: "claude-fable-5-2", effort: "xhigh", ts: Date.parse(T(9)) };
  const base = { trail: { last, change: null }, reopen: { level: "high", source: "local" }, pick: { model: "claude-fable-5-2", effort: "high", ts: last.ts + 5 }, nowMs: now, freshMs: fresh };
  const N = (o) => M.ccEffortPickNote({ ...base, ...o });
  const W = (o) => M.ccEffortDrifts({ ...base, ...o }).filter((d) => d.sig.startsWith("cc-effort-reopen"));
  const n = N({});
  ok(n && n.from === "xhigh" && n.to === "high" && n.model === "claude-fable-5-2", "★최근 답 xhigh · 이 창에서 그 뒤에 high 를 고름 → 안내(xhigh → high)");
  const txt = M.pickNoteText(n);
  ok(txt.ko === "직접 바꿈: 강도 xhigh → high · 다음 답부터 적용" && /xhigh → high/.test(txt.en) && /next answer/.test(txt.en), "★안내 글(사용자가 고른 문안 그대로 · 한글·영문)");
  ok(!/경고|주의|⚠/.test(txt.ko), "경고 말투가 아님");
  ok(W({}).length === 0, "그 경우 '다시 열면 바뀜' 경고는 종전대로 없음(직접 고른 값)");
  // 사용자가 겪은 순서: xhigh 답 → high 고름(안내) → 답이 나오기 전에 xhigh 로 되돌림(안내 없음 · 경고 없음)
  ok(N({ reopen: { level: "xhigh", source: "local" }, pick: { model: "claude-fable-5-2", effort: "xhigh", ts: last.ts + 10 } }) === null && W({ reopen: { level: "xhigh", source: "local" }, pick: { model: "claude-fable-5-2", effort: "xhigh", ts: last.ts + 10 } }).length === 0, "★되돌리면(고른 값 = 최근 답) 안내도 경고도 없음");
  // 다음 답이 고른 값으로 나가면 사라진다
  ok(N({ trail: { last: { ...last, effort: "high", ts: last.ts + 60 }, change: null } }) === null, "★다음 답이 고른 값으로 나가면 안내가 사라짐");
  // 안내와 경고는 같은 입력에서 함께 나오지 않고, 값이 다르면 둘 중 하나는 반드시 나온다(한 판정을 같이 씀)
  const cases = [
    {}, { pick: null }, { pick: { ...base.pick, ts: last.ts - 5 } }, { pick: { ...base.pick, effort: "low" } }, { pick: { ...base.pick, model: "claude-opus-5-5" } },
    { reopen: { level: "medium", source: "user" } }, { reopen: { level: "medium", source: "user" }, pick: { ...base.pick, effort: "medium" } },
  ];
  ok(cases.every((c) => (N(c) ? 1 : 0) + (W(c).length ? 1 : 0) === 1), "★최근 답과 다시 열 때 값이 다르면 '안내' 아니면 '경고' — 둘 다이거나 둘 다 없는 경우가 없음(7가지 조합)");
  ok(N({ pick: null }) === null && W({ pick: null }).length === 1, "이 창에서 고른 기록이 없으면 안내가 아니라 경고(다른 창·파일 수정으로 바뀐 것)");
  ok(N({ pick: { ...base.pick, ts: last.ts - 5 } }) === null, "마지막 답보다 먼저 고른 기록이면 안내 아님(그 뒤 답이 나왔는데도 값이 다름 → 경고 몫)");
  ok(N({ pick: { ...base.pick, model: "claude-opus-5-5" } }) === null, "다른 모델에서 고른 기록이면 안내 아님");
  ok(N({ reopen: null }) === null, "다시 열 때 값을 모르면(환경 변수·상한·못 읽은 파일) 안내도 침묵");
  ok(N({ trail: { last: { ...last, ts: now - fresh - 1 }, change: null }, pick: { ...base.pick, ts: now } }) === null, "옛 답은 비교하지 않음(경고와 같은 기준)");
  ok(N({ trail: { last: null, change: null } }) === null, "답 기록이 없으면 침묵");
  const mx = N({ trail: { last: { ...last, effort: "max" }, change: null } });
  ok(mx && mx.from === "max" && mx.to === "high", "최근 답이 max 였어도 직접 고른 값이면 안내(max → high)");
  // 고른 순간 알림의 '이전 값'
  const absent = { state: "absent", json: null };
  const L = (json) => ({ state: "read", json });
  const ch = { efforts: { "claude-fable-5-2": "high" } };
  const F = (local, lastA, project = absent, c = ch) => M.pickFromValues(c, { local, project }, lastA);
  ok(F(L({ modelSettings: { "claude-fable-5-2": { effortLevel: "xhigh" } } }), null).efforts["claude-fable-5-2"] === "xhigh", "★이전 값 = 고르기 직전에 이 프로젝트에 고정돼 있던 값");
  ok(F(L({ modelSettings: { "claude-fable-5-2": { effortLevel: "medium" } } }), { model: "claude-fable-5-2", effort: "xhigh" }).efforts["claude-fable-5-2"] === "medium", "프로젝트 값이 있으면 그 값이 먼저(최근 답보다)");
  ok(F(absent, { model: "claude-fable-5-2", effort: "xhigh" }).efforts["claude-fable-5-2"] === "xhigh", "★프로젝트 값이 없으면 최근 답이 쓴 값");
  ok(F(absent, { model: "claude-opus-5-5", effort: "xhigh" }).efforts["claude-fable-5-2"] === null, "최근 답이 다른 모델이면 모름");
  ok(F(absent, null).efforts["claude-fable-5-2"] === null, "재료가 없으면 모름(지어내지 않음)");
  ok(F(L({ modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } }), null).efforts["claude-fable-5-2"] === null, "이전 값과 새 값이 같으면 화살표를 만들지 않음");
  ok(F({ state: "unreadable", json: null }, { model: "claude-fable-5-2", effort: "xhigh" }).efforts["claude-fable-5-2"] === "xhigh", "프로젝트 파일을 못 읽으면 최근 답으로");
  ok(F(absent, null, L({ effortLevel: "low" })).efforts["claude-fable-5-2"] === "low", "공유 프로젝트 파일의 값도 프로젝트 값");
  // 구현 검증 1회차 재현: 최근 답 xhigh · 프로젝트에 직전에 고른 high · 공유 설정의 '다른 모델'에만 상한 → xhigh 로 되돌릴 때 이전 값은 high
  const back = { efforts: { "claude-fable-5-2": "xhigh" } };
  const lastX = { model: "claude-fable-5-2", effort: "xhigh" };
  ok(F(L({ modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } }), lastX, L({ modelSettings: { "claude-opus-5-5": { maxEffortLevel: "high" } } }), back).efforts["claude-fable-5-2"] === "high", "★다른 모델에만 상한이 있어도 적혀 있던 이전 값을 읽음(high → xhigh)");
  ok(F(L({ modelSettings: { opus: { effortLevel: "low" }, "claude-fable-5-2": { effortLevel: "high" } } }), lastX, absent, back).efforts["claude-fable-5-2"] === "high", "별칭 칸이 함께 있어도 그 모델 칸은 읽음");
  ok(F(L({ env: { CLAUDE_CODE_EFFORT_LEVEL: "low" }, modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } }), lastX, absent, back).efforts["claude-fable-5-2"] === "high", "환경 변수 지정이 있어도 '적혀 있던 값'은 읽음");
  ok(F(L({ effortLevel: "medium", modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } }), null, absent, back).efforts["claude-fable-5-2"] === "high" && F(L({ effortLevel: "medium" }), null, absent, back).efforts["claude-fable-5-2"] === "medium", "같은 층에서는 모델별 칸 먼저 · 없으면 맨 위 칸");
  ok(F(L({ modelSettings: { "claude-fable-5-2": { effortLevel: "max" } } }), lastX, absent, { efforts: { "claude-fable-5-2": "high" } }).efforts["claude-fable-5-2"] === "xhigh", "저장될 수 없는 값(max)이 적혀 있으면 건너뛰고 최근 답으로");
  // 구현 검증 2회차 재현: 기본 칸 low 가 먼저 · [1m] 칸 high 가 다음 → [1m] 칸만 xhigh 로 바꾸면 이전 값은 그 칸의 high
  const two = L({ modelSettings: { "claude-opus-5-5": { effortLevel: "low" }, "claude-opus-5-5[1m]": { effortLevel: "high" } } });
  ok(M.pickFromValues({ efforts: { "claude-opus-5-5[1m]": "xhigh" } }, { local: two, project: absent }, null).efforts["claude-opus-5-5[1m]"] === "high", "★꼬리표만 다른 칸이 함께 있어도 바뀐 바로 그 칸의 이전 값(high → xhigh)");
  ok(M.pickFromValues({ efforts: { "claude-opus-5-5": "xhigh" } }, { local: two, project: absent }, null).efforts["claude-opus-5-5"] === "low", "기본 칸을 바꾸면 기본 칸의 이전 값(low → xhigh)");
  ok(M.pickFromValues({ efforts: { "claude-opus-5-5[1m]": "xhigh" } }, { local: L({ modelSettings: { "claude-opus-5-5": { effortLevel: "low" } } }), project: absent }, null).efforts["claude-opus-5-5[1m]"] === "low", "그 이름의 칸이 없으면 꼬리표를 뗀 같은 모델 칸(종전 판독과 같은 규칙)");
  ok(M.pickFromValues({ efforts: { "constructor": "high" } }, { local: L({ modelSettings: {} }), project: absent }, null).efforts["constructor"] === null, "칸 이름이 객체의 기본 속성 이름과 같아도 없는 칸으로 봄");
  const fm = M.pickFromValues({ model: "fable", efforts: {} }, { local: L({ model: "opus" }), project: absent }, { model: "claude-opus-5-5", effort: "xhigh" });
  ok(fm.model === "opus", "★모델의 이전 값 = 프로젝트 파일에 적혀 있던 모델");
  ok(M.pickFromValues({ model: "fable", efforts: {} }, { local: absent, project: absent }, { model: "claude-opus-5-5", effort: "xhigh" }).model === null, "프로젝트 모델 값이 없으면 모름(답 기록의 정식 이름과 설정의 별칭을 섞지 않음)");
  ok(M.pickFromValues({ model: "fable", efforts: {} }, { local: L({ model: "fable" }), project: absent }, null).model === null, "같은 모델이면 화살표 없음");
  // 알림 글
  const P = (c, f) => M.pinNoticeParts(c, f);
  ok(P(ch, { model: null, efforts: { "claude-fable-5-2": "xhigh" } }).ko.join(" · ") === "fable-5-2 강도 xhigh → high", "★알림 글: 이전 값을 알면 '<모델> 강도 이전 → 새 값'(사용자가 고른 문안)");
  ok(P(ch, { model: null, efforts: { "claude-fable-5-2": "xhigh" } }).en.join(" · ") === "fable-5-2 effort xhigh → high", "영문도 같은 구조");
  ok(P(ch, { model: null, efforts: { "claude-fable-5-2": null } }).ko.join() === "fable-5-2 high" && P(ch, null).ko.join() === "fable-5-2 high", "이전 값을 모르면 종전 문구 그대로(새 값만)");
  ok(P({ model: "fable", efforts: {} }, { model: "opus", efforts: {} }).ko.join() === "모델 opus → fable" && P({ model: "fable", efforts: {} }, null).ko.join() === "모델 fable", "모델도 같은 규칙");
  ok(P({ efforts: { "claude-fable-5-2": null } }, null).ko.length === 0, "지워진 칸은 알림 조각을 만들지 않음");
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
  const fails = { pinFile: false, crash: false, pin: false }; // pin = 프로젝트 파일에 옮겨 적지 못하는 경우 흉내(예: 그 파일이 git 에 올라가 있음)
  const lockBusy = { v: false }; // [D-2026-11-11-cc-remember] 고정 기록 잠금을 다른 창이 쥔 상태 흉내
  const notes = []; // [D-2026-11-11-cc-remember] 직접 고른 값을 옮겨 적은 뒤 상태 표시줄 안내
  const noteFroms = []; // [D-2026-12-02-cc-pick-note] 그 안내에 함께 넘어온 '이전 값'
  const pickedOnly = []; // 프로젝트별 고정을 꺼 둔 창에서 고른 순간의 알림 요청(고정 알림 대신) — 이번 선택이 강도를 고른 것일 때만 센다(모델만 바꾼 선택은 넘겨받은 값이 없음)
  const onlyCalls = []; // 그 요청에 함께 넘어온 '이번에 고른 값'(없으면 null)
  const lastAns = { v: null }; // 최근 답 기록 흉내(프로젝트 값이 없을 때의 '이전 값' 재료)
  const owner = { id: "" };
  const atomicWriteF = (f, t) => (fails.pinFile && f === pinFile ? false : atomicWrite(f, t));
  const readRecs = () => { try { return JSON.parse(fs.readFileSync(pinFile, "utf8")).byWorkspace; } catch { return {}; } };
  let nextId = 0;
  const mkWindow = (ws, focus, enabled = true) => {
    const id = "w" + ++nextId;
    const picks = [];
    const st = { last: M.readClaudeChoices(JSON.parse(fs.readFileSync(settingsFile, "utf8"))), focus, lastPoll: 0 };
    const body = new Function("readSettingsLayer", "readClaudeChoices", "diffClaudeChoices", "isSingleChoice", "shouldPinChoice", "applyProjectPin", "plannedPinRecord", "nextPinRecord", "claudeSettingsFile", "dashboardWorkspace", "isCcFocusOwner", "writeCcEffortPickFor", "ccPinEnabled", "readCcPinRecords", "atomicWrite", "normWs", "CC_PIN_FILE", "fs", "st", "noteCcPinned", "projectPinGitGuard", "withCcPinLock", "isStalePick", "stampPick", "ccPickFromFor", "CC_PICK_WIN", "noteCcPickedOnly", "pickedEffortOf", `
      let lastDriftSync = 1;
      const CC_PIN_PENDING_MAX_MS = 60000;
      return () => { let lastSeenClaudeChoices = st.last; let lastPinPollMs = st.lastPoll; let pendingCcPin = st.pending || null; const focusStartMs = st.focus.start, focusEndMs = st.focus.end;
        const f = ${seg.replace(/^function maybePinClaudeChoice\(\)/, "function ()").replace(/cc_effort_1\.|cc_remember_1\./g, "")};
        const r = f(); st.last = lastSeenClaudeChoices; st.lastPoll = lastPinPollMs; st.pending = pendingCcPin; return r; };`);
    const run = body(M.readSettingsLayer, M.readClaudeChoices, M.diffClaudeChoices, M.isSingleChoice, M.shouldPinChoice, (w, c) => { if (fails.crash) throw new Error("강제 종료 흉내"); return M.applyProjectPin(w, c, undefined, () => (fails.pin ? { ok: false, why: "tracked" } : { ok: true })); }, M.plannedPinRecord, M.nextPinRecord, () => settingsFile, () => ws, () => owner.id === id, (w, p) => picks.push(p), () => enabled, readRecs, atomicWriteF, normWs, pinFile, fs, st, (c, from) => { notes.push(c); noteFroms.push(from); }, () => ({ ok: true }), (w, fn) => (lockBusy.v ? { ok: false } : { ok: true, result: fn() }), R.isStalePick, R.stampPick, (w, c) => M.pickFromValues(c, { local: M.readSettingsLayer(M.projectLocalFile(w)), project: { state: "absent", json: null } }, lastAns.v), id, (w, e) => { onlyCalls.push({ w, e }); if (e) pickedOnly.push(w); }, M.pickedEffortOf);
    return { run, picks, st, id, focusNow() { owner.id = id; } };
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
  // [D-2026-12-02-cc-pick-note] 고른 순간 알림에 '이전 값'이 함께 간다 — 프로젝트 파일에 옮겨 적기 '전'의 값
  ok(notes.length === 1 && noteFroms[0] && noteFroms[0].efforts["claude-opus-5-5"] === null, "처음 고를 때(프로젝트 값 없음 · 최근 답 기록 없음)는 이전 값을 모름 → 새 값만 말함");
  ok(A.picks[0].win === A.id && pickedOnly.length === 0, "★고른 기록에 고른 창의 표식을 남김('직접 바꿈' 안내는 그 창에만) · 고정이 켜져 있으면 고정 알림만");
  setEffort("medium");
  ok(A.run() === true && noteFroms[1].efforts["claude-opus-5-5"] === "xhigh" && pinned(wsA).json.modelSettings["claude-opus-5-5"].effortLevel === "medium", "★다시 고르면 이전 값 = 방금까지 이 프로젝트에 고정돼 있던 값(xhigh → medium)");
  ok(M.pinNoticeParts(notes[1], noteFroms[1]).ko.join(" · ") === "opus-5-5 강도 xhigh → medium", "★알림 글이 '이전 → 새 값'");
  setEffort("xhigh");
  ok(A.run() === true && noteFroms[2].efforts["claude-opus-5-5"] === "medium", "되돌려도 이전 값은 직전에 고정돼 있던 값(medium → xhigh)");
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
  ok(noteFroms.length === notes.length && noteFroms[notesQ - 1] && noteFroms[notesQ - 1].efforts["claude-opus-5-5"] === null, "B 가 그 폴더에 처음 고정할 때는 이전 값 모름(프로젝트 값이 아직 없었음) · 안내와 이전 값은 늘 한 쌍");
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
  lastAns.v = { model: "claude-opus-5-5", effort: "high" }; // [D-2026-12-02-cc-pick-note] 고른 그때의 최근 답(프로젝트 값이 아직 없음 → 이것이 '이전 값')
  setEffort("xhigh", "low"); stampAt(Date.now() - 3000);
  KA.run();
  lastAns.v = null; // 그 뒤로는 재료가 사라져도(다시 읽으면 모름) 미뤄 둔 선택은 고른 그때의 값을 들고 있어야 한다
  lockBusy.v = false;
  KB.focusNow(); refreshW(KB); KB.run();
  setEffort("xhigh", "medium"); stampAt(Date.now() + 1000);
  KB.run();
  KA.focusNow(); refreshW(KA);
  ok(KA.run() === true && opusOf(wsK) === "xhigh" && pinned(wsK).json.modelSettings["claude-fable-5-1"].effortLevel === "medium" && !KA.st.pending, "★다른 칸의 늦은 선택은 대기 선택을 막지 않음(Opus xhigh · Fable medium 둘 다)");
  ok(noteFroms[noteFroms.length - 1] && noteFroms[noteFroms.length - 1].efforts["claude-opus-5-5"] === "high" && M.pinNoticeParts(notes[notes.length - 1], noteFroms[noteFroms.length - 1]).ko.join() === "opus-5-5 강도 high → xhigh", "★잠금 때문에 미뤄졌다 옮겨진 선택도 고른 그때의 이전 값으로 알림(high → xhigh)");
  // ④ 프로젝트별 고정을 꺼 둔 창(구현 검증 1회차): 고정 알림이 없으므로 바뀐 사실만 알리는 알림을 한 번 요청 · 프로젝트 파일은 건드리지 않음
  const wsOff = mkProj();
  setEffort("high");
  const Off = mkWindow(wsOff, { start: now - 60000, end: null }, false);
  Off.focusNow(); Off.run();
  const notesOff = notes.length, onlyOff = pickedOnly.length; // 앞의 '끄는 설정' 시험도 고정을 끈 창에서 한 번 골랐으므로 늘어난 수로 본다
  setEffort("low"); stampAt(Date.now() + 3000);
  ok(Off.run() === true && pickedOnly.length === onlyOff + 1 && pickedOnly[pickedOnly.length - 1] === wsOff && notes.length === notesOff && !fs.existsSync(M.projectLocalFile(wsOff)) && Off.picks.length === 1 && Off.picks[0].effort === "low" && Off.picks[0].win === Off.id, "★고정을 꺼 둔 창: 고른 기록은 남기고 '고정했어요' 대신 바뀐 사실 알림을 요청 · 프로젝트 파일은 안 씀");
  // 구현 검증 2회차 재현: 강도를 고른 뒤 답이 오기 전에 '모델만' 바꾸면 강도 알림을 다시 요청하지 않는다
  setEffort("low", "low", "fable"); stampAt(Date.now() + 6000);
  ok(Off.run() === true && pickedOnly.length === onlyOff + 1 && Off.picks.length === 1, "★고정을 꺼 둔 창에서 모델만 바꾼 선택은 강도 알림을 다시 내지 않음(강도 기록도 그대로)");
  setEffort("medium", "low", "fable"); stampAt(Date.now() + 9000);
  ok(Off.run() === true && pickedOnly.length === onlyOff + 2 && Off.picks.length === 2 && Off.picks[1].effort === "medium", "그 뒤 강도를 다시 고르면 그때는 알림 요청");
  const lastCall = onlyCalls[onlyCalls.length - 1];
  ok(lastCall.w === wsOff && M.samePick(lastCall.e, Off.picks[1]) && lastCall.e.ts === fs.statSync(settingsFile).mtimeMs, "★알림 요청에는 '이번에 고른 값'(그 칸 · 그 값 · 고른 시각)이 함께 간다 — 적은 기록과 같은 값");
  // 구현 검증 3회차 재현 — 산출물의 알림 함수 실행: 저장돼 있는 고른 기록이 이번 선택과 같을 때만 알린다(기록 저장이 실패해 앞 선택이 남아 있으면 알리지 않음)
  const onlySeg = pick(outSrc, "function noteCcPickedOnly(");
  ok(!!onlySeg, "(전제) 산출물에서 알림 함수 추출");
  const noteArgs = []; // 안내 판정에 넘어간 기록(이번 선택과 대조한 바로 그 기록이어야 한다)
  const mkOnly = (rec, noteOut) => { const msgs = []; const f = new Function("readCcEffortPickFor", "CC_PICK_WIN", "samePick", "currentTranscriptForWs", "scanCcTranscriptForProject", "ccPickNoteFor", "pickNoteText", "vscode", "tE", `return ${onlySeg.replace(/^function noteCcPickedOnly\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\./g, "")};`)(() => rec, "A", M.samePick, () => "T", () => ({}), (w, s, pk) => { noteArgs.push(pk); return noteOut; }, M.pickNoteText, { window: { setStatusBarMessage: (t, ms) => msgs.push([t, ms]) } }, (ko) => ko); return { f, msgs }; };
  const fableRec = { model: "claude-fable-5-2", effort: "high", ts: 500, win: "A" };
  const fableNote = { model: "claude-fable-5-2", from: "xhigh", to: "high" };
  const o1 = mkOnly(fableRec, fableNote); o1.f("D:/p", { model: "claude-fable-5-2", effort: "high", ts: 500 });
  ok(o1.msgs.length === 1 && o1.msgs[0][0] === "$(info) Claude · 직접 바꿈: 강도 xhigh → high · 다음 답부터 적용" && o1.msgs[0][1] === 6000, "★이번 선택이 저장된 기록과 같으면 6초 알림 한 번(남는 한 줄과 같은 글 · '고정했어요'라고 말하지 않음)");
  ok(noteArgs.length === 1 && noteArgs[0] === fableRec, "★안내 판정에는 대조한 바로 그 기록을 넘김(기록을 다시 읽지 않음 · 구현 검증 4회차)");
  const o2 = mkOnly(fableRec, fableNote); o2.f("D:/p", { model: "claude-opus-5-5", effort: "medium", ts: 900 });
  ok(o2.msgs.length === 0, "★이번에 고른 Opus 값의 기록 저장이 실패해 앞의 Fable 기록이 남아 있으면 Fable 알림을 다시 내지 않음(3회차 재현)");
  const o3 = mkOnly(fableRec, fableNote); o3.f("D:/p", { model: "claude-fable-5-2", effort: "high", ts: 501 });
  ok(o3.msgs.length === 0, "같은 칸·같은 값이라도 고른 시각이 다른 기록이면 알리지 않음(이번 선택의 기록이 아님)");
  const o4 = mkOnly({ ...fableRec, win: "B" }, fableNote); o4.f("D:/p", { model: "claude-fable-5-2", effort: "high", ts: 500 });
  const o5 = mkOnly(fableRec, fableNote); o5.f("D:/p", null);
  const o6 = mkOnly(fableRec, null); o6.f("D:/p", { model: "claude-fable-5-2", effort: "high", ts: 500 });
  const o7 = mkOnly(null, fableNote); o7.f("D:/p", { model: "claude-fable-5-2", effort: "high", ts: 500 });
  ok(o4.msgs.length === 0 && o5.msgs.length === 0 && o6.msgs.length === 0 && o7.msgs.length === 0, "다른 창의 기록 · 모델만 바꾼 선택 · 남는 한 줄이 안 생기는 선택 · 기록 없음이면 알림 없음");
  ok(M.pickedEffortOf({ efforts: { "claude-opus-5-5": "medium" } }, 7).model === "claude-opus-5-5" && M.pickedEffortOf({ efforts: { "claude-opus-5-5": "medium" } }, 7).ts === 7 && M.pickedEffortOf({ model: "fable", efforts: {} }, 7) === null && M.pickedEffortOf({ efforts: { "claude-opus-5-5": null } }, 7) === null, "'이번에 고른 값': 강도를 고른 선택이면 그 칸·값·시각 · 모델만 바꿨거나 칸을 지운 변경이면 없음");
  ok(M.samePick({ model: "a", effort: "high", ts: 1 }, { model: "a", effort: "high", ts: 1, win: "x" }) && !M.samePick({ model: "a", effort: "high", ts: 1 }, { model: "a", effort: "high", ts: 2 }) && !M.samePick(null, { model: "a", effort: "high", ts: 1 }) && !M.samePick({ model: "a", effort: "high", ts: 1 }, { model: "b", effort: "high", ts: 1 }) && !M.samePick({ model: "a", effort: "high", ts: 1 }, { model: "a", effort: "low", ts: 1 }), "같은 선택 판정: 칸·값·시각이 모두 같을 때만");
  // ⑤ 고정은 켜져 있는데 프로젝트 파일에 옮겨 적지 못한 경우: '고정했어요'는 없고 바뀐 사실 알림만 · 모델만 바꾼 선택이면 그것도 없음
  const wsFail = mkProj();
  setEffort("high", "low", "opus");
  const Fa = mkWindow(wsFail, { start: now - 60000, end: null });
  Fa.focusNow(); Fa.run();
  const notesFa = notes.length, onlyFa = pickedOnly.length;
  fails.pin = true;
  setEffort("low", "low", "opus"); stampAt(Date.now() + 12000);
  ok(Fa.run() === true && notes.length === notesFa && pickedOnly.length === onlyFa + 1 && pickedOnly[pickedOnly.length - 1] === wsFail && !fs.existsSync(M.projectLocalFile(wsFail)), "★고정하지 못한 선택: '고정했어요'라고 말하지 않고 강도를 고른 사실만 알림");
  setEffort("low", "low", "fable"); stampAt(Date.now() + 15000);
  ok(Fa.run() === true && notes.length === notesFa && pickedOnly.length === onlyFa + 1, "고정하지 못했고 모델만 바꾼 선택이면 강도 알림도 없음");
  fails.pin = false;
  // 그 알림과 남는 한 줄이 쓰는 판정 — 산출물 코드 실행: 고른 창에만, 고른 기록의 값이 실제 다시 열 때 값일 때만
  const noteSeg = pick(outSrc, "function ccPickNoteFor(");
  ok(!!noteSeg, "(전제) 산출물에서 안내 판정 함수 추출");
  const mkNote = (winId, pickRec, layers) => new Function("readCcEffortPickFor", "CC_PICK_WIN", "trailMatchesActual", "ccEffortPickNote", "reopenEffortFor", "readSettingsLayer", "projectLocalFile", "projectSharedFile", "claudeSettingsFile", "DRIFT_FRESH_MS", `return ${noteSeg.replace(/^function ccPickNoteFor\(/, "function (").replace(/cc_effort_1\.|cc_remember_1\./g, "")};`)(() => pickRec, winId, M.trailMatchesActual, M.ccEffortPickNote, M.reopenEffortFor, (f) => layers[f] || { state: "absent", json: null }, () => "L", () => "P", () => "U", 7 * 864e5);
  const lastT = Date.now() - 60000;
  const scanN = { actual: { model: "claude-fable-5-2", ts: lastT }, trail: { last: { model: "claude-fable-5-2", effort: "xhigh", ts: lastT }, change: null } };
  const layHigh = { L: { state: "read", json: { modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } } }, U: { state: "read", json: { modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } } } };
  const recA = { model: "claude-fable-5-2", effort: "high", ts: lastT + 5000, win: "A" };
  const inA = mkNote("A", recA, layHigh)("D:/p", scanN);
  ok(inA && inA.from === "xhigh" && inA.to === "high", "★고른 창(A): 안내(xhigh → high)");
  ok(mkNote("B", recA, layHigh)("D:/p", scanN) === null, "★같은 폴더를 연 다른 창(B): 안내 없음(그 창이 고른 것이 아님 · 구현 검증 1회차)");
  ok(mkNote("A", { ...recA, win: undefined }, layHigh)("D:/p", scanN) === null, "창 표식이 없는 옛 기록으로는 안내하지 않음(어느 창의 것인지 모름)");
  ok(mkNote("A", recA, layHigh)("D:/p", { ...scanN, actual: { model: "claude-fable-5-2", ts: lastT + 9 } }) === null, "강도 기록이 최신 답의 것이 아니면 안내 없음");
  ok(mkNote("A", { ...recA, effort: "xhigh" }, layHigh)("D:/p", scanN) === null, "고른 값이 최근 답과 같으면 안내 없음(설정 파일도 읽지 않음)");
  const offLayers = { U: { state: "read", json: { modelSettings: { "claude-fable-5-2": { effortLevel: "high" } } } } };
  const offN = mkNote("A", recA, offLayers)("D:/p", scanN);
  ok(offN && offN.to === "high", "★고정을 꺼 둔 경우(프로젝트 값 없음 · 공용 값이 고른 값): 같은 판정으로 안내 — 6초 알림과 남는 한 줄이 함께 나옴");
  ok(mkNote("A", recA, { L: { state: "read", json: { modelSettings: { "claude-fable-5-2": { effortLevel: "xhigh" } } } }, U: offLayers.U })("D:/p", scanN) === null, "프로젝트 값이 따로 있어 고른 값이 다시 열 때 값이 아니면 안내 없음(알림도 없음 — 둘이 어긋나지 않음)");
  // 기록을 넘겨받으면 파일을 다시 읽지 않는다(구현 검증 4회차: 대조한 뒤 다른 창의 저장이 끼면 다시 읽은 기록이 달라질 수 있음)
  const staleFile = { model: "claude-fable-5-2", effort: "medium", ts: lastT + 100, win: "A" };
  const viaArg = mkNote("A", staleFile, layHigh)("D:/p", scanN, recA);
  ok(viaArg && viaArg.to === "high" && mkNote("A", recA, layHigh)("D:/p", scanN, null) === null, "★넘겨받은 기록으로 판단(파일에 다른 기록이 있어도) · 넘겨받은 기록이 없음(null)이면 안내 없음");
  // 알고 둔 한계(구현 검증 4·5회차 뒤 결정): 강도를 고른 뒤 모델을 바꿔도 이 판정은 모델 선택 기록을 보지 않는다 — 그 기록은 창 전환 직후 두 창이 함께 적을 수 있고 프로젝트당 한 칸뿐이라 근거로 쓰면 틀린 숨김·되살아남이 생긴다
  ok(mkNote("A", recA, layHigh)("D:/p", { ...scanN, cmd: { model: "claude-opus-5-5", ts: lastT + 7000 } }) !== null, "모델 선택 기록은 이 안내의 판정 재료가 아님(강도를 고른 뒤 모델을 바꿔도 다음 답까지 안내가 남는다 — 알고 둔 한계)");
}

console.log("[8] 배선");
{
  ok(/const settingsPoll = setInterval\(\(\) => \{\n    if \(!vscode\.window\.state\.focused\) return;[\s\S]{0,200}try \{ if \(maybePinClaudeChoice\(\)\) scheduleRenderNow\(\); \} catch/.test(ext), "★포커스 중인 창의 폴링에서 호출");
  ok((ext.match(/maybePinClaudeChoice\(\)/g) || []).length === 2, "★그 밖에서는 부르지 않음(정의+폴링 1곳 — 포커스 없는 창의 감시 이벤트로 쓰지 않음)");
  ok((ext.match(/focusEndMs = null; claimCcFocusOwner\(\);/g) || []).length === 2, "★포커스를 얻을 때(시작·전환) 표식을 적음");
  ok(/if \(scan\.trail\.last && trailMatchesActual\(scan\.trail, scan\.actual\)\) ccEffort = /.test(ext), "★경고도 최신 답과 같은 기록일 때만");
  ok(/lastSeenSettingsModel = readClaudeSettingsModel\(\);\n  refreshSeenClaudeChoices\(\);/.test(ext), "★시작 때 값은 고른 것으로 보지 않음(스냅샷)");
  ok(/if \(e\.focused\) \{ focusStartMs = Date\.now\(\); focusEndMs = null; claimCcFocusOwner\(\); refreshSeenClaudeChoices\(\); \}/.test(ext), "★포커스를 얻는 순간 관찰값을 새로 읽음");
  ok(/for \(const d of ccEffort\) \{ bothD\(d\.sig, d\.ko, d\.en\);/.test(ext), "경고를 기존 경보 통로로 보냄");
  ok(/reopenEffortFor\(scan\.trail\.last\.model, \{ local: readSettingsLayer\(projectLocalFile\(ws\)\), project: readSettingsLayer\(projectSharedFile\(ws\)\), user: readSettingsLayer\(claudeSettingsFile\(\)\) \}, process\.env\.CLAUDE_CODE_EFFORT_LEVEL\)/.test(ext), "다시 열 때 값은 세 파일+환경 변수로 계산");
  ok(/startModel \? startModel\.model : readClaudeSettingsModel\(\)/.test(ext), "★프로젝트 모델 값이 있으면 모델 경고도 그 값 기준(고정 프로젝트 거짓 경고 방지)");
  ok(/m\?\.type === "ccUnpin"\) \{ const wsU = boundCardWs\(m\.ws\); if \(wsU && unpinCcProject\(wsU\)\)/.test(ext), "풀기 버튼은 보이던 프로젝트에만 적용"); // 2026-12-14: 풀기 함수가 성공 여부를 돌려주게 되어(고른 순간 안내를 거둠 · D-2026-12-14-cc-pick-notice) 기대 모양만 맞춤
  ok(/"pinClaudeChoicePerProject", true\)/.test(ext) && require(path.join(ROOT, "package.json")).contributes.configuration.properties["codexBridge.pinClaudeChoicePerProject"].default === true, "끄는 설정(기본 켜짐)");
  const a = ext.slice(ext.indexOf("function brainActualTexts("), ext.indexOf("function brainActualTexts(") + 1200);
  ok(/effA \? ` · \$\{effA\}` : ""/.test(a), "실제 답 줄에 강도 표시");
  // [D-2026-12-02-cc-pick-note] 직접 고른 강도 안내의 배선
  const aa = ext.slice(ext.indexOf("function brainActualTexts("), ext.indexOf("function scoutActualText("));
  ok(/return ccEffortPickNote\(\{ trail: scan\.trail, reopen: reopenEffortFor\(scan\.trail\.last\.model, \{ local: readSettingsLayer\(projectLocalFile\(ws\)\), project: readSettingsLayer\(projectSharedFile\(ws\)\), user: readSettingsLayer\(claudeSettingsFile\(\)\) \}, process\.env\.CLAUDE_CODE_EFFORT_LEVEL\), pick: pk, nowMs: Date\.now\(\), freshMs: DRIFT_FRESH_MS \}\);/.test(aa), "★안내는 경고 계산과 같은 재료(세 설정 파일+환경 변수 · 고른 기록 · 같은 신선도)로 판단");
  ok(/const pn = effA && scanA \? ccPickNoteFor\(ws, scanA\) : null;/.test(aa) && /if \(!scan\.trail\.last \|\| !trailMatchesActual\(scan\.trail, scan\.actual\)\) return null;/.test(aa), "★강도 기록이 바로 그 최신 답의 것일 때만(옛 값으로 안내하지 않음)");
  ok(/if \(!pk \|\| pk\.win !== CC_PICK_WIN \|\| pk\.effort === scan\.trail\.last\.effort\) return null;/.test(aa) && /if \(v\) writeCcEffortPickFor\(ws, \{ model: k, effort: v, ts: mtime, win: CC_PICK_WIN \}\); \}/.test(ext), "★고른 창의 표식을 기록에 남기고, 안내는 그 창에서만(같은 폴더를 연 다른 창 제외)");
  ok(/const CC_PICK_WIN = `\$\{process\.pid\}\.\$\{Date\.now\(\)\.toString\(36\)\}\.\$\{Math\.random\(\)\.toString\(36\)\.slice\(2, 10\)\}`;/.test(ext), "★창 표식은 확장 프로세스가 뜰 때마다 새 값(프로세스 번호만 쓰지 않음 — 번호가 다시 쓰여도 옛 선택을 자기 것으로 보지 않음 · 구현 검증 2회차)");
  ok(outSrc.includes("const CC_PICK_WIN = `${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}`;"), "빌드 산출물의 창 표식도 같은 식");
  const mkWin = () => new Function("process", "Date", "Math", "return " + /const CC_PICK_WIN = (`[^`]*`);/.exec(outSrc)[1] + ";");
  ok(mkWin()({ pid: 19888 }, { now: () => 1000 }, { random: () => 0.123456789 }) !== mkWin()({ pid: 19888 }, { now: () => 2000 }, { random: () => 0.987654321 }), "같은 프로세스 번호라도 뜬 때가 다르면 표식이 다름(실행해서 확인)");
  ok(!/modelSwitchedSince|readOwnModelPickFor/.test(ext) && typeof M.modelSwitchedSince === "undefined" && !/readCcIntentFor|scan\.cmd/.test(pick(ext, "function ccPickNoteFor(")), "★'모델을 바꾸면 안내 숨김' 판정은 걷어냄 — 안내 판정은 모델 선택 기록을 읽지 않는다(구현 검증 4·5회차: 그 기록에 기대면 다른 창의 선택·늦게 알아챈 선택으로 틀리게 숨기거나 되살림)");
  ok(/function writeCcIntentFor\(ws: string, model: string\): void \{\n  let map: Record<string, \{ model: string; ts: number \}> = \{\};/.test(ext) && /map\[normWs\(ws\)\] = \{ model, ts: Date\.now\(\) \};/.test(ext) && outSrc.includes("    map[normWs(ws)] = { model, ts: Date.now() };"), "★모델 선택 기록의 모양은 종전 그대로(칸을 더하지 않음 — 다른 창의 선택에 이 창 표식이 붙는 일이 없음)");
  ok(/const pk = pkIn !== undefined \? pkIn : readCcEffortPickFor\(ws\);/.test(aa) && /const pn = scan \? ccPickNoteFor\(ws, scan, rec\) : null;/.test(pick(ext, "function noteCcPickedOnly(")), "★고른 순간 알림은 이번 선택과 대조한 바로 그 기록으로 판단(다시 읽지 않음 — 그사이 다른 창의 저장이 끼어도 다른 기록으로 알리지 않음 · 구현 검증 4회차)");
  ok(/return \{ cc, cx, sig, ccNote \};/.test(aa) && /\(pn \? ">" \+ pn\.to : ""\)/.test(aa), "안내가 생기거나 사라지면 상태 표시줄 요약도 새로 그림(표시 신원에 포함)");
  ok(/const picked = pickedEffortOf\(change, mtime\);[^\n]*\n  if \(!ccPinEnabled\(\)\) noteCcPickedOnly\(ws, picked\);/.test(ext) && /if \(!picked\) return;[^\n]*\n    const rec = readCcEffortPickFor\(ws\);\n    if \(!rec \|\| rec\.win !== CC_PICK_WIN \|\| !samePick\(rec, picked\)\) return;/.test(pick(ext, "function noteCcPickedOnly(")) && /const pn = scan \? ccPickNoteFor\(ws, scan, rec\) : null;\n    if \(!pn\) return;/.test(pick(ext, "function noteCcPickedOnly(")) && !/고정했어요/.test(pick(ext, "function noteCcPickedOnly(")), "★고정을 꺼 둔 경우에도 고른 순간 알림(남는 한 줄과 같은 판정 · '고정했어요'라고 말하지 않음)");
  ok(/if \(lk\.result\.ok\) noteCcPinned\(ch, from\);\n    else noteCcPickedOnly\(w, pickedEffortOf\(ch, choiceTs\)\);/.test(ext), "★고정하지 못한 선택도(바로든 미뤄졌다가든) 강도를 고른 것이면 바뀐 사실을 알림");
  ok(/const pickNoteOther = !ws \|\| hmode === "codex-codex" \|\| mode === "linked" \|\| mode === "unlinked" \? "" : brainActualTexts\(ws\)\.ccNote;/.test(ext) && (ext.match(/\(pickNoteLine \? "\\n\\n" \+ pickNoteLine : ""\)/g) || []).length === 3 && /pn: pickNoteLine \|\| null,/.test(ext), "★검증 진행·빨간 경보·노란 경고 표시 중에도 마우스 요약에 같은 한 줄(세 곳) · 생기거나 사라지면 새로 그림");
  ok(/brainActual: \(\(\{ cc, cx, ccNote \}\) => \(\{ cc, cx, ccNote, scout: scoutActualText\(ws\) \}\)\)\(brainActualTexts\(ws\)\)/.test(ext), "대시보드 상태에 실어 보냄");
  ok(/Claude: \$\{ba\.cc\}\$\{ba\.ccNote \? ` \(\$\{ba\.ccNote\}\)` : ""\} · Codex: \$\{ba\.cx\}/.test(ext), "상태 표시줄 요약(마우스를 올리면 나오는 줄)에도 같은 글");
  ok(/const from = ccPickFromFor\(ws, change\);[^\n]*\n[^\n]*\n    if \(pinNow\(ws, change, mtime, from\) === "busy"\) \{ pendingCcPin = \{ ws, change, ts: nowMs, choiceTs: mtime, from \}; return false; \}/.test(ext), "★'이전 값'은 프로젝트 파일에 옮겨 적기 전에 읽고, 잠금 때문에 미뤄져도 그 값을 들고 감");
  ok(/const st0 = pinNow\(p\.ws, p\.change, p\.choiceTs, p\.from\);/.test(ext), "미뤄 둔 선택을 옮길 때도 같은 이전 값");
  const pf = pick(ext, "function ccPickFromFor(");
  ok(/trailMatchesActual\(scan\.trail, scan\.actual\) && Date\.now\(\) - scan\.trail\.last\.ts < DRIFT_FRESH_MS/.test(pf) && /catch \{ return null; \}/.test(pf) && !/writeFile|atomicWrite/.test(pf), "이전 값 읽기는 읽기만 · 최신 답의 기록일 때만 · 실패하면 모름");
  const wf = fs.readFileSync(path.join(ROOT, "src", "cc-effort.ts"), "utf8");
  ok(/const justPicked = pickedSinceLast\(last, reopen, pick\);/.test(wf) && /if \(!pickedSinceLast\(last, inp\.reopen, inp\.pick\)\) return null;/.test(wf), "★경고 생략과 안내가 같은 판정 함수를 씀(둘이 어긋나지 않게)");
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
  // [D-2026-12-02-cc-pick-note] '직접 바꿈' 한 줄 — 있으면 보이고 없으면 줄 자체를 숨김
  const pi = outSrc.indexOf('    var pkRo = $("ccPickRo");');
  const pj = outSrc.indexOf('    var pinRo = $("ccPinRo"), pinD = d.ccProjectPin;', pi);
  ok(pi > 0 && pj > pi, "(전제) '직접 바꿈' 줄 조각 추출");
  const pseg = outSrc.slice(pi, pj);
  const prun = (d) => { const ro = mk(); ro.style.display = "none"; new Function("$", "d", "baD", pseg)(() => ro, d, d.brainActual || {}); return ro; };
  const shown = prun({ contract: { harnessMode: "claude-codex" }, brainActual: { ccNote: "직접 바꿈: 강도 xhigh → high · 다음 답부터 적용" } });
  ok(shown.textContent === "직접 바꿈: 강도 xhigh → high · 다음 답부터 적용" && shown.style.display === "", "★안내가 있으면 그 글을 그대로 보임");
  const hidden = prun({ contract: {}, brainActual: { ccNote: "" } });
  ok(hidden.textContent === "" && hidden.style.display === "none", "★안내가 없으면 줄을 숨김(빈 줄을 남기지 않음)");
  ok(prun({ contract: { harnessMode: "codex-codex" }, brainActual: { ccNote: "직접 바꿈: …" } }).style.display === "none", "구현 담당이 Codex 면 표시 안 함");
  ok(/<div class="vcr" id="ccActualRo"[^\n]*\n\s*<div class="vcr" id="ccPickRo" style="display:none"[^\n]*\n\s*<div class="vcr" id="ccPinRo"/.test(ext), "★자리: '실제 답' 줄과 '이 프로젝트 고정' 줄 사이(사용자가 고른 그림) · 처음에는 숨김");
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
