"use strict";
/*
 * 이 창에서 바꾼 Claude 모델·강도를 알아채고 경고하는 판단(src/cc-change.ts) — 결정 D-2026-12-21-cc-change-notice · 규칙과 글의 정본 docs/CLAUDE-MODEL-EFFORT-WARNING-2026-12-20.md 6-5.
 * 보는 것: 창 기록 줄 읽기 · 고르기가 끝난 때 · 무엇을 골랐나(값을 모르는 경우 포함) · 바꿈 기록 · 각 경고의 때와 글.
 * 실제 화면 흐름(창 기록 · 설정 파일 · 경보 기록을 함께 돌림)은 tests/cc-warn-flow.test.js 가 본다.
 * ※ out/ 은 npm test 의 tsc 단계 산출물. 새로 쓴 시험이라 함수당 8개 이하. '새로 붙은 줄만 읽기'와 '모델 이름 비교'는 없앤 tests/cc-pick-notice.test.js 에서 그대로 옮겼다.
 */
const path = require("path");
const ROOT = path.join(__dirname, "..");
const N = require(path.join(ROOT, "out", "cc-change.js"));
const { modelFamily } = require(path.join(ROOT, "out", "brain-intent.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

// Claude Code 2.1.346 창 기록 줄의 꼴 그대로(2026-12-21 09:20 코덱드라이버 실측 — 바꾼 값은 원래 가려져 있다)
const REQ = (time, req) => `2026-12-21 ${time} [info] Received message from webview: {"type":"request","channelId":"8saeidve66","requestId":"pdoyecat8n","request":${req}}`;
const AT = (h, m, s, ms) => new Date(2026, 11, 21, h, m, s, ms).getTime();

console.log("── 창 기록 줄 읽기(ccLogLineOf)");
{
  const a = N.ccLogLineOf(REQ("09:20:41.410", '{"type":"apply_settings","settings":"<object>"}'));
  ok(a.kind === "setting" && a.t === AT(9, 20, 41, 410) && !a.step && !a.flags, "설정 바꾸기 줄 — 줄 머리의 이 컴퓨터 시각(밀리초까지)");
  ok(N.ccLogLineOf(REQ("09:20:42.789", '{"type":"apply_settings","settings":"<object>","isEffortStep":true}')).step === true && N.ccLogLineOf(REQ("09:20:42.789", '{"type":"apply_settings","settings":"<object>","flagsOnly":true}')).flags === true, "이어 바꾼 줄(강도 단계 표시) · 이 대화에만 거는 설정을 가름");
  ok(N.ccLogLineOf(REQ("09:20:42.885", '{"type":"get_applied_settings"}')).kind === "read" && N.ccLogLineOf(REQ("17:42:20.234", '{"type":"set_model","model":"***"}')).kind === "model", "적용값 확인(고르기를 닫으면 붙음) · 모델 고름");
  ok(N.ccLogLineOf(REQ("09:18:31.499", '{"type":"init","hasScreenReader":"<boolean>"}')) === "other", "그 밖의 화면 요청 — 줄의 꼴을 안다는 증거로만 씀");
  ok(N.ccLogLineOf('2026-12-13 17:43:00.000 [info] Received message from webview: {"type":"request","request":{"type":"send_message","text":"look: \\"request\\":{\\"type\\":\\"set_model\\"}"}}') === "other", "사람이 보낸 글 안에 같은 글자가 들어 있어도(따옴표가 역슬래시로 감싸임) 바꿈이 아님");
  ok(N.ccLogLineOf("") === null && N.ccLogLineOf('Received message from webview: {"type":"request","request":{"type":"set_model"}}') === null && N.ccLogLineOf("2026-12-21 09:18:31.000 [info] Launching Claude") === null, "빈 줄 · 시각 머리가 없는 줄 · 요청이 아닌 줄은 아님");
}

console.log("── 새로 붙은 줄만 읽기(readNewLines)");
{
  const files = new Map();
  const io = { size: (f) => (files.has(f) ? Buffer.byteLength(files.get(f)) : null), read: (f, from, len) => (files.has(f) ? Buffer.from(files.get(f)).subarray(from, from + len).toString("utf8") : null) };
  files.set("a", "옛 줄 1\n옛 줄 2\n");
  const st = N.newTail();
  ok(N.readNewLines(st, "a", io).length === 0 && st.offset === Buffer.byteLength(files.get("a")), "처음 읽을 때는 파일 끝에서 시작 — 켜지기 전의 줄은 읽지 않음");
  files.set("a", files.get("a") + "새 줄 1\n새 줄");
  const r1 = N.readNewLines(st, "a", io);
  files.set("a", files.get("a") + " 끝\n");
  const r2 = N.readNewLines(st, "a", io);
  ok(r1.length === 1 && r1[0] === "새 줄 1" && r2.length === 1 && r2[0] === "새 줄 끝", "새로 붙은 줄만 · 끝나지 않은 줄은 다음 번에 이어 붙임");
  files.set("a", "새로 만든 파일\n");
  const r3 = N.readNewLines(st, "a", io);
  ok(r3.length === 1 && r3[0] === "새로 만든 파일", "파일이 줄어들면(새로 만들어짐) 처음부터 읽음");
  const st2 = N.newTail();
  ok(N.readNewLines(st2, "b", io).length === 0, "아직 없는 파일 — 읽을 것 없음");
  files.set("b", "생긴 뒤 첫 줄\n");
  const r4 = N.readNewLines(st2, "b", io);
  ok(r4.length === 1 && r4[0] === "생긴 뒤 첫 줄", "나중에 생긴 파일은 처음부터가 곧 새 글");
  const st3 = N.newTail();
  files.set("c", "x\n");
  N.readNewLines(st3, "c", io);
  files.set("c", "x\n" + "가".repeat(10) + "\n" + "y".repeat(N.LOG_TAIL_MAX_BYTES) + "\n끝 줄\n");
  const r5 = N.readNewLines(st3, "c", io);
  ok(r5.length === 1 && r5[0] === "끝 줄", "새 글이 상한보다 크면 끝쪽만 읽고, 잘린 첫 줄은 버림");
  const st4 = N.newTail();
  files.set("d", "a\n");
  N.readNewLines(st4, "d", io);
  files.set("d", "a\nb\n");
  const off = st4.offset;
  const r6 = N.readNewLines(st4, "d", { size: io.size, read: () => null });
  ok(r6.length === 0 && st4.offset === off, "읽기에 실패하면 자리를 옮기지 않음(다음 번에 같은 자리부터)");
}

console.log("── 모델 이름 세 갈래 비교(compareModels)");
{
  ok(N.compareModels("claude-opus-5-5[1m]", "claude-opus-5-5", modelFamily) === "same", "정식 이름끼리는 꼬리표를 떼고 견줌 — 같음");
  ok(N.compareModels("claude-fable-5-2", "claude-opus-5-5", modelFamily) === "diff", "정식 이름끼리 다르면 다름");
  ok(N.compareModels("claude-opus-5-5", "opus", modelFamily) === "same", "별칭이 섞이면 계열로 — 같은 계열이면 같음");
  ok(N.compareModels("claude-fable-5-2", "opus", modelFamily) === "diff", "별칭이 섞이고 계열이 다르면 다름");
  ok(N.compareModels("my-model", "opus", modelFamily) === "unknown" && N.compareModels("", "opus", modelFamily) === "unknown", "계열을 모르거나 이름이 비면 모름(같다고도 다르다고도 하지 않음)");
}

console.log("── 고르기가 끝났는가(settleDue)");
{
  const pick = { t: 1000, kind: "setting" }, close = { t: 1100, kind: "read" };
  ok(!N.settleDue([pick], 1000 + 2000) && N.settleDue([pick], 1000 + N.PICK_OPEN_MAX_MS), "닫힌 줄이 없으면(고르기를 열어 둠) 바로 판단하지 않고 10초까지 기다림 — 도중 값에 속지 않게");
  ok(!N.settleDue([pick, close], 1000 + 500) && N.settleDue([pick, close], 1000 + N.PICK_CLOSE_SETTLE_MS), "닫으면 저장이 끝날 만큼(0.8초)만 기다림");
  ok(!N.settleDue([pick, close, { t: 5000, kind: "setting", step: true }], 5100), "닫은 뒤 또 바꿨으면 그 바꿈부터 다시 기다림");
  ok(!N.settleDue([{ t: 1000, kind: "model" }], 2000) && N.settleDue([{ t: 1000, kind: "model" }], 1000 + N.MODEL_SETTLE_MS) && N.settleDue([close], 1100), "모델 고름은 1.5초 · 바꿈 없는 확인 줄만 남으면 비움");
}

console.log("── 무엇을 골랐나(judgeCcSettings)");
{
  const C = (efforts) => ({ model: "opus", efforts });
  const HIGH = C({ "claude-opus-5-5": "high" }), XHIGH = C({ "claude-opus-5-5": "xhigh" });
  const J = (o) => N.judgeCcSettings({ lines: [{ t: 1000, kind: "setting" }], session: null, beforeOf: () => HIGH, now: XHIGH, nowMtime: 1060, leftAt: null, ...o });
  const a = J({});
  ok(a.outcome.kind === "effort" && a.outcome.key === "claude-opus-5-5" && a.outcome.level === "xhigh" && a.ts === 1000, "고르기 전과 뒤의 공용 값이 한 칸 다르면 그 값을 고른 것(high → xhigh)");
  // 2026-12-21 09:20 코덱드라이버 실측: 첫 바꿈(09:20:41.410) · 이어 바꿈(42.789) · 닫음(42.885) — 공용 파일은 시작 전 값 high 로 되돌아가 있었다
  const max = J({ lines: [{ t: 41410, kind: "setting" }, { t: 42789, kind: "setting", step: true }], now: HIGH, nowMtime: 42846 });
  ok(max.outcome.kind === "unknown" && max.ts === 42789, "★max 로 올라가면 도중에 적힌 값이 시작 전 값으로 되돌아온다 — '그 값을 골랐다'고 하지 않고 값을 모르는 바꿈으로(종전엔 'high 를 고름'으로 기록 · 고정)");
  // 고르다 멈춘 사이 xhigh 를 고정해 두었는데 이어서 max 로 감 → 고정하기 전 값으로 되돌림
  const s1 = J({}).session; s1.pins["claude-opus-5-5"] = "medium";
  const cont = J({ lines: [{ t: 9000, kind: "setting", step: true }], session: s1, now: HIGH, nowMtime: 9050 });
  ok(cont.outcome.kind === "unknown" && cont.outcome.undo["claude-opus-5-5"] === "medium" && Object.keys(cont.session.pins).length === 0, "★같은 고르기를 이어 가다 시작 전 값으로 돌아오면(max) 그사이 고정했던 도중 값을 고정하기 전 값으로 되돌리게 함");
  ok(J({ lines: [{ t: 9000, kind: "setting", step: true }], session: J({}).session, now: C({ "claude-opus-5-5": "medium" }), nowMtime: 9050 }).outcome.level === "medium", "이어 바꾼 값이 시작 전과 다르면 그 값을 고른 것");
  const gone = J({ now: C({}) });
  ok(gone.outcome.kind === "unknown" && gone.outcome.undo["claude-opus-5-5"] === null, "강도 칸이 지워졌으면(기본 강도로 돌림) 이 프로젝트의 칸도 지우게 함 — 낡은 값이 남지 않음");
  ok(J({ now: C({ "claude-opus-5-5": "xhigh", "claude-fable-5-2": "low" }) }).outcome.kind === "unknown" && J({ nowMtime: 1000 + N.OWN_WRITE_MAX_MS + 1 }).outcome.kind === "unknown", "여러 칸이 함께 바뀌었거나 바꾼 줄 뒤 3초가 넘은 저장이면 이 창의 값이라 하지 않음(다른 창의 저장이 섞일 수 있음)");
  ok(J({ leftAt: 1100, nowMtime: 1700 }).outcome.kind === "unknown" && J({ leftAt: 1100, nowMtime: 1160 }).outcome.kind === "unknown" && J({ leftAt: 1100, nowMtime: 1060 }).outcome.kind === "effort", "다른 창으로 옮겨 간 뒤에 적힌 값은 바로 뒤라도 쓰지 않음(옮겨 간 창의 강도 조절기를 한 번 눌러 고른 것일 수 있음 — 확인 검증 3회차에서 0.06초 뒤까지 이 창의 것으로 보던 것을 고침) · 옮기기 전의 저장은 이 창의 것");
}

console.log("── 이 창의 저장만 쓰기(ownAfter · judgeCcModels)");
{
  const E = "claude-opus-5-5", V = (mtimeMs, model, effort) => ({ mtimeMs, choices: { model, efforts: { [E]: effort || "xhigh" } } }), old = V(500, "opus");
  const until = (leftAt, nextT) => N.ownWriteUntil(1000, nextT || null, leftAt);
  ok(until(null) === 1000 + N.OWN_WRITE_MAX_MS && until(1400) === 1400 && until(null, 2200) === 2199, "바꾼 줄 뒤 3초 · 그 뒤 이 창을 떠났으면 떠난 때까지 · 이어 고른 줄이 있으면 그 앞까지만 이 창의 저장으로 봄");
  const mine = V(1060, "opus", "high"), theirs = V(1830, "opus", "low");
  ok(N.ownAfter([old, mine], 1000, until(1400)) === mine && N.ownAfter([old, mine, theirs], 1000, until(1400)) === mine && N.ownAfter([old, theirs], 1000, until(1400)) === null && N.ownAfter([old], 1000, until(1400)) === old, "★다른 창이 그 뒤에 또 적었으면 그 앞에서 본 이 창의 저장을 씀 · 못 봤으면 모름");
  const J = (seen, o) => N.judgeCcModels({ lines: [{ t: 1000, kind: "model" }], seen, said: null, leftAfter: () => null, familyOf: modelFamily, ...o });
  const f = V(1060, "fable"), left = { leftAfter: () => 1400 };
  ok(J([old, f, V(1830, "sonnet")], left)[0].save === "fable" && J([old, V(1830, "sonnet")], left)[0].model === "" && !("save" in J([old, V(1830, "sonnet")], left)[0]), "★이 창을 떠난 뒤 다른 창이 고른 모델(sonnet)은 이 창의 것으로 쓰지 않음");
  const back = J([old, f, V(2260, "opus")], { lines: [{ t: 1000, kind: "model" }, { t: 2200, kind: "model" }] });
  ok(back.map((x) => x.ts + ":" + x.model).join() === "1000:fable,2200:opus" && back[1].save === "opus", "★잠깐 사이에 골랐다가 되돌린 것도 고른 줄마다 따로 앎");
  const talk = { model: "claude-fable-5-2", ts: 1080 };
  ok(J([old, f, V(2960, "opus")], { lines: [{ t: 2900, kind: "model" }], said: talk })[0].model === "opus" && J([old, f], { said: talk })[0].model === "claude-fable-5-2" && J([old, f], { said: talk })[0].save === "fable" && !("save" in J([old, V(1060, "sonnet")], { said: talk })[0]), "★대화 기록의 줄은 그 고름의 것만 읽음(앞서 고른 줄은 새 고름의 값이 아님) · 고른 모델과 어긋나는 저장은 쓰지 않음");
  ok(J([old, f, V(1300, "opus")])[0].model === "" && J([old, V(1060, "")])[0].save === null && J([old, V(1060, "opus")])[0].model === "opus" && J([old])[0].model === "", "거절되어 앞 값으로 되돌려진 고름 · 저장을 못 본 고름은 값을 모름 · 기본 모델로 돌리면 이 프로젝트의 칸도 지움 · 이미 저장된 모델을 다시 골라도 새로 적으므로 앎");
}

console.log("── 아직 답을 보지 않은 바꿈(pendingCcChange) · 앞 값(effortShownBefore)");
{
  const M = "claude-opus-5-5";
  const trail = (turnAt, ts, effort, change) => ({ last: { model: M, effort, ts }, change: change || null, turnAt });
  const eff = { ts: 1000, kind: "effort", model: M, effort: "high" }, set = { ts: 1000, kind: "setting" };
  ok(N.pendingCcChange([eff], trail(500, 900, "xhigh")) === eff && N.pendingCcChange([eff], trail(500, 1500, "xhigh")) === eff, "바꾼 뒤에 보낸 말의 답이 없으면 기다림 — 바꾸기 전에 보낸 말의 답이 뒤늦게 와도 그대로(긴 답 도중에 바꿔도 경고가 바로 사라지지 않음)");
  ok(N.pendingCcChange([eff], trail(1200, 1500, "xhigh")) === null && N.pendingCcChange([set], trail(1200, 1500, "max")) === null, "바꾼 뒤에 보낸 말의 답이 나오면 끝(그 답이 다른 값이면 다른 경고가 말함)");
  // went = 바꾼(1000) 뒤 같은 차례의 도중(1400)에 답이 그 값으로 바뀜
  const went = (effort) => ({ ...trail(500, 1500, effort), run: { model: M, effort, ts: 1400, turn: 500, mid: true } }), midMax = went("max"), mdl = { ts: 1000, kind: "model", model: "opus" };
  ok(N.pendingCcChange([eff], went("high")) === null && N.pendingCcChange([set], midMax) === null && N.pendingCcChange([mdl], went("xhigh"), modelFamily) === null, "답하는 동안 바꿨고 그 뒤 답이 이미 바꾼 값으로 나가고 있으면 끝(값을 모르는 바꿈은 max 로 바뀌었을 때)");
  ok(N.pendingCcChange([eff], trail(500, 1500, "high")) === eff && N.pendingCcChange([mdl], trail(500, 1500, "xhigh"), modelFamily) === mdl && N.pendingCcChange([set], went("low")) === set && N.pendingCcChange([set], { ...midMax, run: { ts: 1400, turn: 500 } }) === set, "★먼저 보낸 말의 답이 고른 값과 같거나(원래 값으로 되돌린 경우 — 확인 검증 3회차) 앞서 고른 값으로 달라진 것만으로는 끝이 아님");
  ok(N.pendingCcChange([eff, { ts: 2000, kind: "model" }], trail(500, 900, "xhigh")).kind === "model" && N.pendingCcChange([{ ts: 3000, kind: "follow", model: M }], trail(500, 900, "xhigh")) === null, "마지막 바꿈만 봄(그 뒤 모델을 바꿨으면 모델) · 하네스가 답을 따라 고친 기록은 바꿈이 아님");
  const done = (list, t) => N.markAnswered(list, t, modelFamily).map((c) => (c.done ? "끝" : "-")).join("");
  ok(done([eff], trail(1200, 1500, "xhigh")) === "끝" && N.markAnswered([eff], trail(500, 900, "xhigh"), modelFamily)[0] === eff && N.pendingCcChange([{ ...eff, done: true }], { last: null, change: null }) === null, "★답이 나온 바꿈은 '끝남'으로 적어, 새 대화를 시작해도(그 대화에는 아직 답이 없음) 다시 떠오르지 않음");
  ok(done([{ ts: 1000, kind: "model", model: "claude-fable-5-2" }, { ts: 1100, kind: "setting" }], midMax) === "-끝" && done([eff, { ts: 1100, kind: "setting" }], midMax) === "끝끝" && done([set, { ts: 1100, kind: "setting" }], midMax) === "끝-" && done([{ ...set, done: true }, { ts: 1100, kind: "setting" }], midMax) === "끝-", "★강도가 먼저 쓰였다고 답을 기다리는 모델까지 끝난 것으로 적지 않음 · 같은 갈래에서는 나중 것이 끝나면 앞의 것도 끝 · 값을 모르는 바꿈이 둘이면 앞의 것이 쓰인 것");
  const PE = (c, t) => N.pendingEffortPick(c, t || trail(500, 900, "low"));
  ok(PE([eff, { ts: 1100, kind: "setting" }, { ts: 1200, kind: "model" }]) === eff && PE([eff], trail(1200, 1500, "high")) === null && PE([{ ...eff, model: "claude-fable-5-2" }]) === null && PE([eff], { last: null, change: null }) === null, "★답을 기다리는 동안 고른 강도는 그 뒤에 max 로 또 올렸거나 모델을 바꿨어도 '방금 고른 값'으로 봄(저장된 값과 옛 답의 어긋남을 다시 알리지 않게)");
  const B = (o) => N.effortShownBefore({ model: M, trail: trail(500, 900, "max"), openedAtMs: 800, changes: [], opened: "xhigh", ...o });
  ok(B({}) === "max" && B({ openedAtMs: 950 }) === "xhigh", "앞 값 — 이 창에서 나온 답이 있으면 그 강도 · 아직 없으면 창이 열린 값");
  ok(B({ changes: [{ ...eff, effort: "medium" }] }) === "medium" && B({ changes: [set] }) === null, "마지막 답 뒤에 또 바꿨으면 그 값 · 값을 모르는 바꿈이었으면 모름(지어내지 않음)");
  const MB = (o) => N.modelShownBefore({ trail: trail(500, 900, "xhigh"), answered: { model: "claude-opus-5-5", ts: 900 }, changes: [], opened: "opus", ...o });
  ok(MB({}) === "claude-opus-5-5" && MB({ answered: null, trail: null }) === "opus" && MB({ changes: [{ ts: 1000, kind: "model", model: "claude-fable-5-2" }] }) === "claude-fable-5-2" && MB({ changes: [{ ts: 1000, kind: "model" }] }) === "" && MB({ at: 800, answered: { model: "claude-fable-5-2", ts: 900 }, trail: { ...trail(500, 900, "xhigh"), modelChange: { from: "claude-opus-5-5", to: "claude-fable-5-2", ts: 900 } } }) === "claude-opus-5-5" && B({ at: 850, trail: trail(500, 900, "high", { model: M, from: "max", to: "high", ts: 900 }) }) === "max" && B({ at: 850, trail: trail(500, 900, "high", { model: M, from: "max", to: "high", ts: 900, sent: 500 }) }) === "high" && MB({ at: 850, answered: null, trail: { ...trail(860, 900, "xhigh") } }) === "opus" && MB({ openedAtMs: 950 }) === "opus" && MB({ openedAtMs: 1050, changes: [{ ts: 1000, kind: "model", model: "claude-fable-5-2" }] }) === "opus" && B({ openedAtMs: 1050, changes: [{ ...eff, effort: "medium" }] }) === "xhigh", "모델의 앞 값 — 마지막 답의 모델 · 답이 아직 없으면 창이 열린 값 · 앞서 고르고 답을 기다리면 그 모델(값을 모르면 모름) · 바꾼 뒤의 답이 이미 달라졌으면 달라지기 전 값(강도도) · 바꾸기 전에 보낸 말의 답이 늦게 온 것이면 그 값 · 바꾼 뒤에 보낸 말의 답뿐이면 창이 열린 값 · 이 창이 켜지기 전의 답과 고름은 앞 값이 아님(확인 검증 5회차)");
}

console.log("── 이 창에서 바꾼 순간의 경고(ccChangeDrifts)");
{
  const M = "claude-opus-5-5", trail = { last: { model: M, effort: "xhigh", ts: 900 }, change: null, turnAt: 500 };
  const known = (source, level) => () => ({ state: "known", source, level });
  const D = (c, o) => N.ccChangeDrifts({ changes: [{ ts: 1000, win: "w", ...c }], trail, openedAtMs: 800, nowMs: AT(5, 20, 0, 0), selfWin: "w", savedModel: M, reopenOf: known("local", "high"), ...o })[0];
  const b = D({ kind: "effort", model: M, effort: "high", from: "xhigh", saved: true });
  ok(b.ko === "Claude: 이 창에서 강도를 'xhigh' → 'high' 로 바꾸셨어요. 다음 답부터 'high' 가 적용되고, 이 프로젝트에도 저장했어요 — 다른 값으로 나가면 다시 알려 드려요." && b.en === "Claude: you changed the effort in this window from 'xhigh' to 'high'. 'high' applies from the next answer, and it's saved for this project — if an answer comes out different, you'll be told again." && b.popup === true && b.sig === "cc-effort-pick:claude-opus-5-5:xhigh>high@1000", "★값을 앎(S-B) — 문서의 글 그대로 · 창 알림도");
  ok(!/저장했어요/.test(D({ kind: "effort", model: M, effort: "high", from: "xhigh" }).ko) && !/저장했어요/.test(D({ kind: "effort", model: M, effort: "high", from: "xhigh", saved: true }, { reopenOf: known("user", "high") }).ko) && /강도를 'medium' 으로 바꾸셨어요\. 다음 답부터 'medium' 이 적용돼요/.test(D({ kind: "effort", model: M, effort: "medium" }).ko), "실제로 저장하지 않았으면(고정을 꺼 둠 — 우연히 같은 값이 적혀 있어도) '저장했어요'를 빼고, 앞 값을 모르면 새 값만(조사는 읽는 소리에 맞춤)");
  const c = D({ kind: "setting", ts: AT(5, 12, 0, 0) });
  ok(c.ko === "Claude: 이 창에서 Claude 설정을 바꾸셨어요(05:12). 하네스는 바뀐 값을 바로 알 수 없어요 — 모델 버튼에서 지금 모델과 강도를 확인하세요. 이 프로젝트에 저장된 값은 'opus-5-5 · high' 이고, max 는 저장되지 않아 창을 다시 열면 이 값으로 열려요." && /you changed a Claude setting in this window \(05:12\)/.test(c.en) && /This project's saved value is 'opus-5-5 · high'; 'max' can't be saved/.test(c.en), "★값을 모름(S-C) — 값을 단정하지 않고 확인할 곳과 저장된 값을 말함");
  ok(/바꾸셨어요\(12-20 23:56\)/.test(D({ kind: "setting", ts: new Date(2026, 11, 20, 23, 56).getTime() }).ko), "오늘 바꾼 것이 아니면 날짜도 말함(창을 닫았다 다시 연 뒤에도 남는 글)");
  ok(/max 가 아닌 강도로 열려요\.$/.test(D({ kind: "setting" }, { reopenOf: () => ({ state: "none" }) }).ko) && /확인하세요\.$/.test(D({ kind: "setting" }, { reopenOf: () => ({ state: "unknown" }) }).ko), "저장된 강도가 없으면 어느 강도인지 말하지 않고, 알 수 없으면 그 문장을 뺌");
  ok(D({ kind: "setting", win: "other" }).popup === undefined && D({ kind: "setting", ts: 700 }, { trail: null }).popup === undefined, "창 알림은 바꾼 그 창에서, 이 창이 켜진 뒤의 바꿈에만(목록의 경고는 그대로)");
  ok(D({ kind: "model" }) === undefined, "모델을 바꾼 것은 모델 경고가 말함");
  // [D-2026-12-21-cc-mid-answer] 하던 답의 도중에 바꿨으면 한 줄 더(사용자가 승인한 글 그대로) — 답이 끝났거나, 바꾼 뒤에 보낸 말의 답이거나, 모르면 붙이지 않는다
  const MID = " 지금 하고 있는 답은 바꾸기 전 값으로 끝날 수 있어요. 바꾼 값은 보통 다음에 보내시는 말부터 적용돼요.", talk = (o) => ({ talk: { ...trail, answering: true, promptAt: 900, ...o } }), E = { kind: "effort", model: M, effort: "high", from: "xhigh", saved: true };
  ok(D(E, talk()).ko === b.ko + MID && D(E, talk()).sig === b.sig && D({ kind: "setting" }, talk()).ko === D({ kind: "setting" }).ko + MID && / The answer in progress may finish with the value it started with\. The new value usually applies from your next message\.$/.test(D(E, talk()).en), "★답하는 도중에 강도 · 설정을 바꾸면 하던 답이 앞 값으로 끝날 수 있다고 함께 말함(같은 경고 · 한글과 영문)");
  ok([talk({ answering: false }), talk({ promptAt: 1100 }), talk({ promptAt: undefined }), talk({ answering: undefined }), { talk: null }].every((o) => D(E, o).ko === b.ko), "★답이 끝났거나 · 바꾼 뒤에 보낸 말의 답이거나 · 흐름을 모르면 그 줄이 없음");
}

console.log("── 이 창에서 바꾼 모델(ccModelPick)");
{
  const OPUS = "claude-opus-5-5", FABLE = "claude-fable-5-2", trail = { last: { model: FABLE, effort: "xhigh", ts: 900 }, change: null, turnAt: 500 };
  const P = (c, o) => N.ccModelPick({ changes: [{ ts: 1000, kind: "model", win: "w", model: OPUS, from: FABLE, ...c }], trail, answered: { model: FABLE, ts: 900 }, openedAtMs: 800, selfWin: "w", familyOf: modelFamily, reopenOf: () => ({ state: "known", source: "local", level: "xhigh" }), ...o });
  const d = P({});
  ok(d.pending && d.drift.popup && d.drift.ko === "Claude: 이 창에서 모델을 'fable-5-2' → 'opus-5-5' 로 바꾸셨어요. 다음 답부터 'opus-5-5' 가 적용돼요(강도는 이 프로젝트에 저장된 'xhigh') — 다른 모델로 나가면 다시 알려 드려요." && /you changed the model in this window from 'fable-5-2' to 'opus-5-5'/.test(d.drift.en) && /\(effort: this project's saved 'xhigh'\)/.test(d.drift.en), "★모델 바꿈(S-D) — 문서의 글 그대로 · 창 알림도");
  ok(P({}, { trail: { ...trail, turnAt: 1200 }, answered: { model: FABLE, ts: 1300 } }).pending === false && P({ done: true }).pending === false, "고른 뒤에 보낸 말의 답이 나왔으면 끝(답이 다른 모델이면 종전 경고가 말함)");
  ok(P({ model: FABLE, from: OPUS }).drift !== null && P({ from: OPUS }).drift === null && P({ from: OPUS }).pending, "★답을 보내기 전에 쓰던 모델로 되돌린 것도 바꾼 것이라 알림 · 쓰던 모델을 그대로 다시 고른 것은 바뀐 것이 없어 알리지 않음");
  ok(/모델을 'opus-5-5' 로 바꾸셨어요/.test(P({ from: undefined }, { trail: null, answered: null }).drift.ko), "★답이 아직 없는 새 대화에서 고른 모델도 알림(앞 모델을 모르면 새 모델만)");
  ok(P({ model: undefined }).drift === null && P({ model: undefined }).pending && !/강도는/.test(P({ model: "opus", from: "fable" }).drift.ko) && P({ win: "other" }).drift.popup === undefined && P({}, { openedAtMs: 1100 }).drift.popup === undefined && !/강도는/.test(P({}, { ownEffort: true }).drift.ko) && !/effort/.test(P({}, { ownEffort: true }).drift.en), "값을 모르면 '설정을 바꾸셨어요'가 말하므로 여기서는 없음 · 별칭이면 강도를 말하지 않음 · 창 알림은 바꾼 창에서만 · 이 창이 켜지기 전의 고름은 창 알림 없음 · 이 창에서 강도를 따로 골랐으면 그 강도가 이어지므로 저장된 강도를 말하지 않음");
  ok(N.modelIdOf("claude-opus-5-5[1m]") === "claude-opus-5-5[1m]" && N.modelIdOf("Default (recommended)") === "" && N.modelIdOf("") === "", "모델 이름 꼴이 아니면 모델로 읽지 않음");
}

console.log("── 바꾸지 않았는데 달라짐 · 바꾼 값과 다름(ccStrayEffort)");
{
  const M = "claude-opus-5-5", now = 100000;
  // 앞 차례 1000 에 시작 · 이 차례 4000 에 시작해 5000 에 답
  const T = (o) => ({ last: { model: M, effort: "high", ts: 5000 }, change: { model: M, from: "max", to: "high", ts: 5000, lo: 1200 }, turnAt: 4000, prevTurnAt: 1000, ...o });
  const S = (trail, changes) => N.ccStrayEffort({ trail, changes: changes || [], nowMs: now, freshMs: 1e9 });
  // 2026-12-21 09:20:13 코덱드라이버 실측: max 로 쓰다 닫은 창을 다시 열어 저장된 high 로 첫 답이 나감 · 지난밤 바꿈(23:56:48)은 지난밤 max 답(23:56:59)에 이미 쓰였다
  const r = S(T(), [{ ts: 1100, kind: "setting" }]);
  ok(r && r.ko === "Claude: 직전 답은 강도 'max'였는데 이번 답은 'high'예요. 직접 바꾸신 게 아니면 모델 버튼에서 강도를 확인하세요." && r.sig === "cc-effort-change:claude-opus-5-5:max>high@5000" && r.popup === undefined, "★지난 답과 다른 값으로 나갔고 그것을 설명하는 바꿈이 없으면 알림 — 앞 값(max)으로 바뀌는 데 이미 쓰인 바꿈은 설명이 아님");
  ok(S(T(), [{ ts: 2000, kind: "setting" }]) === null && S(T(), [{ ts: 1500, kind: "effort", model: M, effort: "high" }]) === null, "★이 창에서 바꿨으면 알리지 않음 — 앞 차례의 답이 나오는 동안 바꾸고 그 답이 옛 값으로 끝났어도(바꾼 순간 이미 알렸다)");
  const w = S(T({ change: null }), [{ ts: 1500, kind: "effort", model: M, effort: "xhigh" }]);
  ok(w && w.ko === "Claude: 고르신 'xhigh' 와 달리 방금 답은 'high' 로 나갔어요. 모델 버튼에서 확인하세요." && /you picked 'xhigh', but the last answer used 'high'/.test(w.en), "★고른 값과 다르게 나갔으면 그 사실을 알림 — 답하는 동안 골라 다음 차례에도 안 먹은 경우 · 직전 답과 같은 값이어도");
  const both = S(T({ change: null }), [{ ts: 1500, kind: "effort", model: M, effort: "xhigh" }, { ts: 5100, kind: "follow", model: M, effort: "high", from: "xhigh", answerTs: 5000, lo: 1500 }]);
  ok(both && both.sig === w.sig && /고르신 'xhigh' 와 달리 방금 답은 'high' 로 나갔어요\. 이 프로젝트의 저장값도 방금 답에 맞춰 'high' 로 고쳤어요\./.test(both.ko) && /saved value now follows it \('high'\)/.test(both.en), "★하네스가 저장값까지 답에 맞춰 고쳤으면 같은 경고에 함께 말함");
  ok(S(T({ change: null }), [{ ts: 4500, kind: "effort", model: M, effort: "xhigh" }]) === null && S(T({ change: null }), [{ ts: 900, kind: "effort", model: M, effort: "xhigh" }]) === null, "이 차례의 답이 나오는 동안 고른 것은 아직 어긋남이 아니고, 앞 차례보다 먼저 고른 것은 앞 차례의 몫");
  const f = S(T(), [{ ts: 5100, kind: "follow", model: M, effort: "high", from: "xhigh", answerTs: 5000, lo: 900 }]);
  ok(f && f.ko === "Claude: 방금 답이 이 프로젝트에 저장된 값('xhigh')과 다른 'high' 로 나갔어요. 저장값도 방금 답에 맞춰 'high' 로 고쳤어요. 이 창에서 바꾸지 않으셨다면 모델 버튼에서 확인하세요." && /saved value now follows it \('high'\)/.test(f.en), "★하네스가 저장값을 답에 맞춰 고쳤으면 한 경고에 함께 말함(8초 상태 줄 알림 대신)");
  ok(S(T({ last: { model: M, effort: "max", ts: 5000 }, change: { model: M, from: "high", to: "max", ts: 5000, lo: 1200 } })) === null && S({ last: { model: M, effort: "high", ts: 5000 }, change: null, turnAt: 4000, prevTurnAt: 1000 }) === null, "max 로 바뀐 것은 직접 고를 때만 나와 알리지 않음 · 달라진 것이 없으면 없음");
  const during = [{ ts: 1500, kind: "effort", model: M, effort: "xhigh" }, { ts: 4500, kind: "effort", model: M, effort: "high" }], midway = { change: null, run: { ts: 5000, turn: 4000, mid: true, lo: 4000 } };
  ok(S(T(midway), during) === null && S(T({ change: null, run: { ts: 5000, turn: 4000, lo: 1000 } }), during) !== null && S(T(midway), during.slice(0, 1)) !== null, "★보내기 전에 고른 값(xhigh)과 달라도, 답하는 도중 또 고른 값(high)으로 그 차례의 도중에 바뀐 것이면 알리지 않음 · 그 차례의 첫 답부터 달랐거나 또 고른 것이 없으면 알림");
  // 답하는 도중 high 로 바꿔 그 차례에 이미 쓰였고(1500 의 바꿈 → 2000 의 답), 그 답을 기다리는 동안 또 바꿨는가
  const mid = { used: { model: M, effort: "max", ts: 2000, lo: 1000 } }, twice = T({ change: { model: M, from: "max", to: "high", ts: 5000, lo: 1000, ...mid } });
  ok(S(twice, [{ ts: 1500, kind: "setting" }]) !== null && S(twice, [{ ts: 1500, kind: "setting" }, { ts: 1800, kind: "setting" }]) === null && S(twice, [{ ts: 1500, kind: "setting" }, { ts: 1800, kind: "effort", model: M, effort: "high" }]) === null, "★같은 차례 안에서 앞 값(max)으로 바뀌는 데 쓰인 바꿈은 설명이 아니고, 그 답을 기다리는 동안 또 바꾼 것은 설명임");
  ok(S(T(), [{ ts: 2000, kind: "model" }]) !== null && S(T(), [{ ts: 1300, kind: "follow", model: M, effort: "max", from: "high", answerTs: 1200 }]) !== null, "모델을 고른 기록 · 앞서 답을 따라 고친 기록은 강도를 바꾼 근거가 아님");
}

console.log("── 바꾸지 않았는데 다른 모델(ccStrayModel) · 이 창에서 바꿔 된 max(maxFromHere) · 기록 정리(pruneCcChanges)");
{
  const M = "claude-opus-5-5", trail = { last: { model: M, effort: "xhigh", ts: 5000 }, change: null, turnAt: 4000 };
  const f = { ts: 5100, kind: "follow-model", model: M, from: "fable", answerTs: 5000, lo: 900 };
  const S = (changes, cmdTs, o) => N.ccStrayModel({ trail: { ...trail, ...o }, changes, cmdTs: cmdTs || null, nowMs: 100000, freshMs: 1e9 });
  ok(S([f]).ko === "Claude: 방금 답이 이 프로젝트에 저장된 모델('fable')과 다른 'opus-5-5' 로 나갔어요. 저장값도 방금 답에 맞춰 고쳤어요. 이 창에서 바꾸지 않으셨다면 모델 버튼에서 확인하세요.", "★바꾸지 않았는데 다른 모델로 나가 저장값을 고쳤으면 알림");
  const mc = { modelChange: { from: "claude-fable-5-2", to: M, ts: 5000, lo: 1000 } };
  const c = S([], 0, mc);
  ok(c.ko === "Claude: 직전 답은 모델 'fable-5-2'였는데 이번 답은 'opus-5-5'예요. 직접 바꾸신 게 아니면 모델 버튼에서 확인하세요." && /previous answer used the model 'fable-5-2', but this one used 'opus-5-5'/.test(c.en) && S([f], 0, mc).sig === c.sig, "★저장값을 고치지 않았어도(프로젝트별 고정을 꺼 둠) 직전 답과 다른 모델이면 알림 · 뒤늦게 저장값을 고쳐도 같은 경고");
  ok(S([{ ts: 2000, kind: "model" }, f]) === null && S([f], 2000) === null && S([], 2000, mc) === null && S([]) === null, "이 창의 모델 고름 줄이나 대화 기록의 모델 바꿈 줄이 그 사이에 있으면 알리지 않음 · 달라진 것이 없으면 없음");
  const mu = { modelChange: { ...mc.modelChange, used: { model: "claude-fable-5-2", effort: "xhigh", ts: 2000, lo: 1000 } } };
  ok(S([{ ts: 1500, kind: "model" }], 1580, mu) !== null && S([{ ts: 1500, kind: "model" }, { ts: 1900, kind: "model" }], 1580, mu) === null, "★같은 차례 안에서 앞 모델로 바뀌는 데 쓰인 고름(과 그 대화 기록 줄)은 설명이 아니고, 그 답을 기다리는 동안 또 고른 것은 설명임");
  const run = { last: { model: M, effort: "max", ts: 5000 }, change: null, run: { ts: 3000, lo: 1000 } };
  ok(N.maxFromHere(run, [{ ts: 2000, kind: "setting" }], 0) && N.maxFromHere(run, [{ ts: 4000, kind: "setting" }], 0) && !N.maxFromHere(run, [{ ts: 500, kind: "setting" }], 0) && !N.maxFromHere(run, [{ ts: 6000, kind: "setting" }], 0) && !N.maxFromHere(run, [{ ts: 4000, kind: "effort", model: M, effort: "high" }], 0), "첫 max 답을 설명하는 바꿈이 있거나, max 로 답하는 중에 다시 max 로 골랐을 때만(다른 강도로 갔다가 돌아온 경우 — 바꾼 순간 이미 알렸다) · 마지막 답 뒤의 바꿈이나 값을 아는 바꿈은 아님");
  ok(N.maxFromHere({ ...run, run: { ts: 3000 } }, [{ ts: 2000, kind: "setting" }], 1500) && !N.maxFromHere({ ...run, run: { ts: 3000 } }, [{ ts: 1000, kind: "setting" }], 1500), "★앞 답이 없는 새 대화면 이 창이 켜진 뒤의 바꿈으로 가림(바꾼 순간 알리고 첫 답 뒤 max 안내를 또 올리지 않게)");
  const many = Array.from({ length: 50 }, (_, i) => ({ ts: 1000 + i, kind: "setting" }));
  ok(N.pruneCcChanges(many, 2000).length === N.CC_CHANGE_CAP && N.pruneCcChanges([{ ts: 1, kind: "setting" }, { ts: "x", kind: "setting" }, { ts: 5, kind: "이상한 종류" }, null], N.CC_CHANGE_KEEP_MS + 2).length === 0 && N.pruneCcChanges(undefined, 1).length === 0, "마지막 40건 · 7일 · 꼴이 이상한 것은 버림");
}

console.log(`\n결과: 통과 ${pass} · 실패 ${fail}`);
process.exit(fail ? 1 : 0);
