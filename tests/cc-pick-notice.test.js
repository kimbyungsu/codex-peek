"use strict";
/*
 * 같은 모델을 다시 골라도 그 순간 안내(src/cc-pick-notice.ts) — 결정 D-2026-12-14-cc-pick-notice · 사용자 결정 5c65a5ad33a1464f(고른 순간 안내만).
 * 보는 것: 기록 줄에서 '모델 고름' 시각 읽기 · 새로 붙은 줄만 읽기 · 모델 이름 세 갈래 비교 · 안내를 띄울지(다음 답 따라가기가 건너뛰는 경우는 띄우지 않음) ·
 *          읽기만 하는 git 판정 · git 판정 뒤 안내 직전에 다시 보기 · 띄워 둔 안내를 둘지 · 안내 글 · 확장이 그렇게 이어 붙어 있는가.
 * ※ out/ 은 npm test 의 tsc 단계 산출물. 새로 쓴 시험이라 함수당 8개 이하.
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const N = require(path.join(ROOT, "out", "cc-pick-notice.js"));
const { modelFamily } = require(path.join(ROOT, "out", "brain-intent.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

// Claude Code 2.1.346 기록 줄의 꼴(2026-12-13 17:42:20 실측 줄을 줄인 것 — 고른 값은 원래 가려져 있다)
const PICK_LINE = '2026-12-13 17:42:20.234 [info] Received message from webview: {"type":"request","requestId":"r1","channelId":"c1","request":{"type":"set_model","model":"***"}}';

console.log("── 기록 줄에서 '모델 고름' 시각 읽기(pickTimeOf)");
{
  ok(N.pickTimeOf(PICK_LINE) === new Date(2026, 11, 13, 17, 42, 20, 234).getTime(), "모델 고름 줄 — 줄 머리의 이 컴퓨터 시각(밀리초까지)");
  ok(N.pickTimeOf(PICK_LINE.replace("set_model", "apply_settings")) === null, "다른 설정 요청 줄(강도 · 설정 적용)은 아님");
  const quoted = '2026-12-13 17:43:00.000 [info] Received message from webview: {"type":"request","request":{"type":"send_message","text":"look: \\"request\\":{\\"type\\":\\"set_model\\"}"}}';
  ok(N.pickTimeOf(quoted) === null, "사람이 보낸 글 안에 같은 글자가 들어 있어도(따옴표가 역슬래시로 감싸임) 고름이 아님");
  ok(N.pickTimeOf("") === null && N.pickTimeOf("Received message from webview: {\"request\":{\"type\":\"set_model\"}}") === null, "빈 줄 · 시각 머리가 없는 줄은 아님");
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

console.log("── 안내를 띄울지(planPickNotice)");
{
  const base = { enabled: true, own: true, released: false, pending: false, local: "read", project: "absent", projectModel: "claude-fable-5-2", heldModel: false, shared: "read", sharedModel: "opus", familyOf: modelFamily };
  const p = N.planPickNotice(base);
  ok(p.show === true && p.model === "claude-fable-5-2", "코덱드라이버 경우 — 프로젝트는 fable · 공용 값은 opus 그대로 → 안내(고정 모델 이름은 프로젝트에 적힌 그대로)");
  ok(N.planPickNotice({ ...base, projectModel: "claude-opus-5-5" }).why === "same", "프로젝트 고정 모델이 공용 값과 같은 모델이면 안내 안 함");
  ok(N.planPickNotice({ ...base, enabled: false }).why === "off" && N.planPickNotice({ ...base, released: true }).why === "released", "프로젝트별 고정을 꺼 두거나 풀어 둔 프로젝트는 안내 안 함(따라가기가 고정하지 않음)");
  ok(N.planPickNotice({ ...base, pending: true }).why === "pending", "기존 경로가 그 프로젝트의 옮겨 적기를 기다리는 중이면 안내 안 함(곧 '고정했어요'가 뜸)");
  ok(N.planPickNotice({ ...base, local: "unreadable" }).why === "unreadable", "프로젝트 설정 파일을 읽지 못하면 안내 안 함");
  ok(N.planPickNotice({ ...base, projectModel: null }).why === "no-pin", "프로젝트에 고정된 모델이 없으면 안내 안 함(공용 값을 따르므로 어긋날 것이 없음)");
  ok(N.planPickNotice({ ...base, heldModel: true }).why === "held", "모델 칸에 '다시 연 직후 고친 기억'이 있으면 안내 안 함");
  ok(N.planPickNotice({ ...base, shared: "unreadable" }).why === "unknown" && N.planPickNotice({ ...base, sharedModel: "" }).why === "unknown", "공용 값을 읽지 못하거나 비어 있으면 견줄 수 없어 안내 안 함");
}

console.log("── 읽기만 하는 git 판정(gitGuardReadOnly)");
{
  const runOf = (answers) => async (args) => { const k = args.join(" "); return answers[k] || { status: 1, stdout: "" }; };
  const INSIDE = { "rev-parse --is-inside-work-tree": { status: 0, stdout: "true\n" } };
  (async () => {
    ok(await N.gitGuardReadOnly(runOf({ "rev-parse --is-inside-work-tree": { status: 128, stdout: "" } }), () => false) === "ok", "git 저장소가 아니고 .git 도 없으면 씀(ok)");
    ok(await N.gitGuardReadOnly(runOf({ "rev-parse --is-inside-work-tree": { status: null, stdout: "" } }), () => true) === "unknown", ".git 은 있는데 git 을 부를 수 없으면 모름");
    ok(await N.gitGuardReadOnly(runOf({ ...INSIDE, "ls-files --error-unmatch -- .claude/settings.local.json": { status: 0, stdout: "" } }), () => true) === "tracked", "이미 git 에 올라가 있으면 tracked(따라가기가 쓰지 않음)");
    ok(await N.gitGuardReadOnly(runOf({ ...INSIDE, "ls-files --error-unmatch -- .claude/settings.local.json": { status: null, stdout: "" } }), () => true) === "unknown", "올라가 있는지 묻지 못하면 모름");
    ok(await N.gitGuardReadOnly(runOf({ ...INSIDE, "check-ignore -q -- .claude/settings.local.json": { status: 0, stdout: "" } }), () => true) === "ok", "무시 대상이면 씀(ok)");
    ok(await N.gitGuardReadOnly(runOf({ ...INSIDE, "rev-parse --show-prefix": { status: 0, stdout: "\n" }, "rev-parse --git-path info/exclude": { status: 0, stdout: ".git/info/exclude\n" } }), () => true) === "ok", "무시 대상이 아니어도 제외 목록 자리를 알면 씀(ok — 적는 일은 따라가기가 함)");
    ok(await N.gitGuardReadOnly(runOf({ ...INSIDE, "check-ignore -q -- .claude/settings.local.json": { status: 128, stdout: "" } }), () => true) === "unknown", "무시 대상인지 답이 이상하면 모름");

    console.log("── git 판정 뒤 안내 직전에 다시 보기(stillNoticeAfterGit)");
    const showPlan = { show: true, model: "claude-fable-5-2" };
    const after = { t: 1000, nowMs: 3600, newerPickAt: null, focused: true, sameWs: true, firstModel: "claude-fable-5-2", plan: showPlan };
    ok(N.stillNoticeAfterGit(after) === true, "그대로면 안내함");
    ok(N.stillNoticeAfterGit({ ...after, newerPickAt: 2500 }) === false, "판정 중에 다시 골랐으면 이 안내는 버림(더 새 고르기가 따로 판단됨 — 두 번 뜨지 않음)");
    ok(N.stillNoticeAfterGit({ ...after, nowMs: 1000 + N.PICK_MAX_AGE_MS + 1 }) === false, "고른 지 15초가 지났으면 안내 안 함(판정이 길어진 경우)");
    ok(N.stillNoticeAfterGit({ ...after, focused: false }) === false && N.stillNoticeAfterGit({ ...after, sameWs: false }) === false, "이 창이 앞에 있지 않거나 대시보드가 보는 작업 폴더가 바뀌었으면 안내 안 함");
    ok(N.stillNoticeAfterGit({ ...after, plan: { show: false, why: "released" } }) === false, "판정 중에 고정을 풀었으면(다시 계산한 조건이 안내 안 함) 안내 안 함");
    ok(N.stillNoticeAfterGit({ ...after, plan: { show: true, model: "claude-sonnet-4-6" } }) === false, "판정 중에 고정 모델이 달라졌으면 안내 안 함");

    console.log("── 띄워 둔 안내를 둘지(keepPickNotice)");
    const shown = { nowMs: 5000, until: 12000, sameWs: true, shownModel: "claude-fable-5-2", plan: showPlan };
    ok(N.keepPickNotice(shown) === true, "아직 사실이면 둠");
    ok(N.keepPickNotice({ ...shown, nowMs: 12000 }) === false, "둘 시간이 끝나면 거둠");
    ok(N.keepPickNotice({ ...shown, plan: { show: false, why: "same" } }) === false, "그사이 기존 경로가 새 모델로 고정했으면(프로젝트 = 공용 값) 바로 거둠 — '고정했어요'가 사라진 뒤 옛 안내가 다시 보이지 않게");
    ok(N.keepPickNotice({ ...shown, plan: { show: false, why: "released" } }) === false && N.keepPickNotice({ ...shown, plan: { show: true, model: "claude-sonnet-4-6" } }) === false, "고정을 풀었거나 고정 모델이 달라졌으면 거둠");
    ok(N.keepPickNotice({ ...shown, sameWs: false }) === false, "대시보드가 보는 작업 폴더가 바뀌었으면 거둠");

    console.log("── 안내 글(pickNoticeText)");
    const t = N.pickNoticeText("claude-fable-5-2");
    ok(t.ko.includes("고정 모델은 지금 claude-fable-5-2 —") && t.ko.includes("방금 다른 모델을 고르셨다면") && t.ko.includes("답을 보고 이 프로젝트의 고정을 맞춰요") && !t.ko.includes("열려요"), "한글 — 지금 고정 모델(조사가 모델 이름 끝소리에 기대지 않음) · 다른 모델을 골랐을 때 하네스가 할 일 · 다시 열 때의 약속은 하지 않음");
    ok(t.en.includes("currently claude-fable-5-2") && t.en.includes("if you just picked a different model") && t.en.includes("update this project's pin") && !t.en.includes("reopen"), "영문 — 같은 내용");

    console.log("── 확장에 이어 붙은 모습(src/extension.ts)");
    const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
    ok(/const ccPickPoll = setInterval\(\(\) => \{\s*if \(!vscode\.window\.state\.focused\) return;\s*try \{ pollCcPickNotice\(\); \}/.test(src) && /clearInterval\(ccPickPoll\)/.test(src), "포커스된 창에서만 1초마다 확인하고, 창을 닫을 때 멈춤");
    ok(/pending: !!pendingCcPin && normWs\(pendingCcPin\.ws\) === normWs\(ws\)/.test(src) && /try \{ readCcPickLines\(\); \} catch \{[^}]*\}\s*const ws2 = dashboardWorkspace\(\);\s*const ok = stillNoticeAfterGit\(\{ t, nowMs: Date\.now\(\), newerPickAt: ccPickAt,/.test(src) && /setStatusBarMessage\(tE\(`\$\(info\) \$\{txt\.ko\}`/.test(src), "기존 경로의 대기 칸을 조건에 넣고, git 판정 뒤 새 기록 줄을 다시 읽고 다시 본 다음 상태 줄에 한글 · 영문으로 안내");
    ok(/if \(ccPickNoticeShown\) \{[\s\S]{0,300}keepPickNotice\(/.test(src) && /function noteCcPinned\([^)]*\): void \{[\s\S]{0,200}clearCcPickNotice\(\);/.test(src) && /function noteCcFollowed\([^)]*\): void \{[\s\S]{0,200}clearCcPickNotice\(\);/.test(src) && /if \(wsU && unpinCcProject\(wsU\)\) clearCcPickNoticeFor\(wsU\);/.test(src) && /return lk\.result === "ok";/.test(src) && /return false; \}\s*lastDriftSync = 0;/.test(src), "띄워 둔 안내는 1초마다 다시 보고, '고정했어요' 알림(직접 고정 · 따라가기)이 뜰 때와 고정 풀기가 성공한 순간 바로 거둠");
    ok(/if \(g !== "ok" \|\| !vscode\.window\.state\.focused\) return;\s*\/\/[^\n]*\n[^\n]*\n\s*try \{ readCcPickLines\(\); \}/.test(src), "git 판정이 끝났을 때 다른 창으로 옮겨 가 있으면 기록과 설정을 더 읽지 않고 그만둠");

    console.log(`\n결과: 통과 ${pass} · 실패 ${fail}`);
    process.exit(fail ? 1 : 0);
  })().catch((e) => { console.log("시험 도중 오류:", e); process.exit(1); });
}
