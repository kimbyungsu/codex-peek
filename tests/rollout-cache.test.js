"use strict";
/*
 * 코덱스 대화 기록을 읽은 결과를 창을 다시 열어도 이어 쓰기(src/rollout-cache.ts) — 결정 D-2026-12-13-rollout-resume.
 * 사용자 실보고(2026-12-12): 개발 도중 VS Code 가 자꾸 중단된다 — 창을 열 때마다 연결된 대화 기록(이 PC 1.06GB)을 처음부터 읽느라 5초 넘게 멈췄다.
 * 보는 것: 저장했다가 다시 읽은 값이 그대로인가 · 거기서 이어 읽은 결과가 처음부터 읽은 결과와 같은가 · 받으면 안 되는 저장본을 버리는가 ·
 *          언제 저장하고 언제 지우는가 · 정리와 제거가 우리 파일만 건드리는가 · 확장이 그렇게 이어 붙어 있는가.
 * ※ out/ 은 npm test 의 tsc 단계 산출물.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const RS = require(path.join(ROOT, "out", "rollout-scan.js"));
const RC = require(path.join(ROOT, "out", "rollout-cache.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcache_"));
const F = path.join(dir, "rollout.jsonl");

// 확장과 같은 꼴의 실제 읽기 도구(+읽은 바이트 수 — '이어 읽었다'를 그대로 확인하려고)
let bytesRead = 0;
const statInfo = (f) => { const st = fs.statSync(f); return { size: st.size, mtimeMs: st.mtimeMs }; };
const readSlice = (f, s, e) => {
  const fd = fs.openSync(f, "r");
  try {
    const len = Math.max(0, e - s);
    const buf = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) { const n = fs.readSync(fd, buf, got, len - got, s + got); if (n <= 0) break; got += n; }
    bytesRead += got;
    return got === len ? buf : buf.subarray(0, got);
  } finally { fs.closeSync(fd); }
};
const isInjected = (t) => t.startsWith("[검증 기본 원칙");
const normWs = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
const msgLine = (role, text) => JSON.stringify({ type: "response_item", payload: { type: "message", role, content: [{ type: "input_text", text }] } });
const turnLine = (cwd, model, effort, ts) => JSON.stringify({ timestamp: ts, type: "turn_context", payload: { cwd, model, effort, turn_id: "turn-" + ts } });
const settingsLine = (cwd, model, effort, ts) => JSON.stringify({ timestamp: ts, type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { cwd, model, reasoning_effort: effort } } });
const mk = RS.makeRolloutAcc(isInjected, normWs);
const run = (prev, file = F) => RS.catchUp(file, prev, mk.init, mk.merge, statInfo, readSlice);
// 누적 값 전체를 한 줄 글로(묶음은 목록으로 풀어서) — 두 값이 칸 하나까지 같은지 견준다
const snap = (a) => JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k] instanceof Map ? [...a[k].entries()] : a[k] instanceof Set ? [...a[k].values()] : a[k]]));
const MARK = "0123456789abcdef";

const headLines = [
  JSON.stringify({ type: "session_meta", payload: { id: "s1", source: "vscode", thread_source: "user" } }),
  msgLine("user", "[검증 기본 원칙 …] 주입 머리말"),
  turnLine("D:\\proj\\A", "gpt-5.5", "xhigh", "2026-12-13T01:00:00Z"),
  settingsLine("D:\\proj\\A", "gpt-5.6-sol", "high", "2026-12-13T01:30:00Z"),
  msgLine("user", "첫 실제 요청 — \"따옴표\"와 역슬래시 \\ 가 든 한국어 문장"),
  msgLine("assistant", "답변 한 줄 — 정상 판정과 근거를 담은 문장"),
  turnLine("D:\\proj\\B", "gpt-5.5-mini", "medium", "2026-12-13T02:00:00Z"),
  msgLine("user", "둘째 요청"),
];
const half = '{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"input_text","text":"쓰다 만 ';
const restOfHalf = '답변 — 이어서 끝남"}]}}';
const moreLines = [msgLine("user", "셋째 요청 — 저장한 뒤에 붙은 줄"), turnLine("D:\\proj\\A", "gpt-5.5", "high", "2026-12-13T03:00:00Z"), msgLine("assistant", "셋째 답변")];

console.log("[1] 저장본 파일 이름 — 대화의 번호에서(rolloutCacheKey · rolloutCacheFile · rolloutCacheFileOfId)");
{
  const ID = "01a07c3b-b7c5-7643-86d0-ee3380859099", CD = "C:\\h\\rollout-cache";
  const a = RC.rolloutCacheFile(CD, "C:\\Users\\Me\\.codex\\sessions\\2026\\09\\07\\rollout-2026-09-07T23-18-03-" + ID + ".jsonl");
  ok(/^[0-9a-f]{20}\.json$/.test(path.basename(a)) && path.dirname(a) === path.normalize(CD) && RC.rolloutCacheKey("x/rollout-2026-09-07T23-18-03-" + ID + ".jsonl") === ID, "이름은 그 대화의 번호(파일 이름에 든 것)의 지문 20글자 + .json · 지정한 폴더 안");
  ok(a === RC.rolloutCacheFile(CD, "\\\\?\\c:\\USERS\\me\\.codex\\sessions\\2026\\09\\07\\ROLLOUT-2026-09-07T23-18-03-" + ID.toUpperCase() + ".jsonl") && a === RC.rolloutCacheFile(CD, "/mnt/other/place/rollout-2026-09-07T23-18-03-" + ID + ".jsonl"),
    "★★같은 대화는 어떤 경로 표기로 읽든 저장본이 하나(대소문자 · Windows 의 긴 경로 표기 · 다른 폴더) — 표기마다 따로 생기지 않음(구현 검증 5번째 판정)");
  ok(a === RC.rolloutCacheFileOfId(CD, ID) && a === RC.rolloutCacheFileOfId(CD, ID.toUpperCase()), "★★대화의 번호만으로 같은 이름을 계산함(영구 삭제가 경로도 머리도 보지 않고 바로 지울 수 있음)");
  ok(a !== RC.rolloutCacheFile(CD, "C:\\Users\\Me\\.codex\\sessions\\rollout-2026-09-07T23-18-03-11111111-2222-3333-4444-555555555555.jsonl"), "다른 대화는 다른 저장본");
  const TWO = "rollout-" + ID + "-copy-11111111-2222-3333-4444-555555555555.jsonl";
  ok(RC.rolloutCacheKey("/x/Notes.JSONL") === "notes.jsonl" && RC.rolloutCacheFile(dir, "/x/a.jsonl") !== RC.rolloutCacheFile(dir, "/x/b.jsonl") && RC.rolloutCacheKey("/x/" + TWO) === ID, "번호가 없는 이름은 파일 이름 전체로 · 번호가 둘이면 첫 것으로");
  // 확장이 세션 목록을 만들 때 번호를 뽑는 규칙(파일 이름에서 처음 맞는 UUID)과 같은가 — 화면의 영구 삭제는 그 목록의 번호를 넘긴다
  const extSrc1 = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  const reLit = /const UUID_RE = \/(.+)\/i;/.exec(extSrc1), listId = (name) => { const m = name.match(new RegExp(reLit[1], "i")); return m ? m[1].toLowerCase() : null; };
  // 역슬래시가 든 글자열: Windows 에서는 폴더와 파일이고, macOS · Linux 에서는 파일 이름 하나다 — 어느 쪽이든 운영체제가 보는 파일 이름에서 목록과 같은 번호를 뽑아야 한다(구현 검증 7번째 판정)
  const BS = "/x/rollout-" + ID + "\\copy-11111111-2222-3333-4444-555555555555.jsonl";
  ok(!!reLit && extSrc1.includes("const m = it.name.match(UUID_RE);") && extSrc1.includes("out.push({ id: m[1], file: full, mtime: mt });") && listId(TWO) === RC.rolloutCacheKey(TWO) && listId("ROLLOUT-2026-" + ID.toUpperCase() + ".jsonl") === RC.rolloutCacheKey("ROLLOUT-2026-" + ID.toUpperCase() + ".jsonl") && RC.rolloutCacheFile(CD, "/x/" + TWO) === RC.rolloutCacheFileOfId(CD, listId(TWO))
    && RC.rolloutCacheKey(BS) === listId(path.basename(BS)) && (path.sep === "\\" || RC.rolloutCacheKey(BS) === ID),
    "★★번호를 뽑는 규칙이 확장의 세션 목록과 같음 — 번호가 둘 든 이름 · 역슬래시가 든 이름에서도 목록이 넘기는 번호로 계산한 이름이 저장본의 이름과 같음(운영체제가 보는 파일 이름에서 뽑음)");
}

console.log("[2] 저장했다가 다시 읽기(serializeTail → parseTail)");
fs.writeFileSync(F, headLines.join("\n") + "\n" + half); // 마지막 줄은 쓰다 만 줄(다음에 이어 붙을 조각으로 남는다)
const st1 = run(undefined);
const text1 = RC.serializeTail(F, MARK, st1);
const snap1 = snap(st1.acc);
{
  const back = RC.parseTail(text1, F, MARK, mk.init);
  ok(!!back && snap(back.acc) === snap1 && back.offset === st1.offset && back.mtimeMs === st1.mtimeMs && back.anchor === st1.anchor && back.tail === st1.tail, "★★다시 읽은 값이 칸 하나까지 같음(대화 · 모델 이력 · 폴더별 묶음 · 읽은 자리 · 지문)");
  ok(!!back && back.carry.length > 0 && back.carry.equals(st1.carry) && back.acc.byCwd instanceof Map && back.acc.models instanceof Set, "★쓰다 만 줄의 조각이 바이트까지 같고 · 묶음은 묶음으로 돌아옴");
  // 저장본의 꼴: 첫 줄 = 머리(판 번호 · 원본 경로 · 봉인) · 그 뒤 = 몸
  const nl = text1.indexOf("\n"), head1 = JSON.parse(text1.slice(0, nl)), body1 = text1.slice(nl + 1), o = JSON.parse(body1);
  const longPath = path.join(dir, "가".repeat(200), "나".repeat(200), "다".repeat(200), "라".repeat(200), "마".repeat(200), "바".repeat(200), "사".repeat(200), "rollout-x.jsonl");
  // 경로를 JSON 으로 적은 길이가 n 바이트가 되게 만든 경로(머리 전체 = 그 길이 + 92바이트 — 4004 면 꼭 4KB)
  const padTo = (n) => path.join(dir, "P".repeat(n - Buffer.byteLength(JSON.stringify(path.join(dir, "P", "rollout-y.jsonl"))) + 1), "rollout-y.jsonl");
  const pFit = padTo(4004), pOver = padTo(4005), tFit = RC.serializeTail(pFit, MARK, st1);
  ok(text1.startsWith('{"v":' + RC.ROLLOUT_CACHE_V + ',"file":') && head1.file === F && /^[0-9a-f]{40}$/.test(head1.seal) && Buffer.byteLength(text1.slice(0, nl)) < 4096
    && Buffer.byteLength(JSON.stringify(longPath)) > 4096 && RC.serializeTail(longPath, MARK, st1) === null && RC.composeCache(longPath, body1) === null
    && /^[0-9a-f]{16}$/.test(head1.head) && Buffer.byteLength(JSON.stringify(pFit)) === 4004 && RC.cacheHeadFits(pFit) && !!tFit && Buffer.byteLength(tFit.slice(0, tFit.indexOf("\n") + 1)) === 4096 && RC.parseTail(tFit, pFit, MARK, mk.init) !== null
    && !RC.cacheHeadFits(pOver) && RC.serializeTail(pOver, MARK, st1) === null && RC.composeCache(pOver, body1) === null,
    "★★머리(판 번호 · 원본 경로 · 머리의 자기 지문 · 봉인)가 첫 줄에 오고 4KB 안에 듦 — 꼭 4KB 가 되는 경로까지는 저장하고(미리 포기하지 않음) · 한 바이트라도 넘으면 저장본을 만들지 않음(누구 것인지 모를 사본을 남기지 않음)");
  // 봉인: 우리가 쓴 그대로가 아니면 받지 않는다(구현 검증 2 · 3회차의 입력 — 조각만 바꿈 · 읽은 자리만 0 으로 · 차례 수만 바꿈 · 끝이 잘림)
  const carryB64 = st1.carry.toString("base64");
  const edits = [text1.replace('"carry":"' + carryB64 + '"', '"carry":""'), text1.replace('"offset":' + st1.offset + ',', '"offset":0,'), text1.replace('"userTurns":2', '"userTurns":3'), text1.slice(0, text1.length - 9), text1 + " ",
    text1.replace("\n", "\r\n"), text1.replace("{", "{ "), text1.replace('{"v":' + RC.ROLLOUT_CACHE_V + ',', '{"v":' + RC.ROLLOUT_CACHE_V + ',"x":1,'), text1.replace('"seal":"', '"seal": "')]; // 뒤의 넷 = 머리의 겉모습만 바꾼 것(풀면 값은 같다 — 구현 검증 4회차)
  ok(edits.every((t) => t !== text1 && RC.parseTail(t, F, MARK, mk.init) === null)
    && RC.parseTail(text1, F, "ffffffffffffffff", mk.init) === null && RC.parseTail(text1, F, "", mk.init) === null && RC.parseTail(text1.replace('{"v":' + RC.ROLLOUT_CACHE_V, '{"v":' + (RC.ROLLOUT_CACHE_V + 1)), F, MARK, mk.init) === null && RC.parseTail(text1, F + "x", MARK, mk.init) === null,
    "★★우리가 쓴 그대로가 아닌 저장본(한 글자라도 달라진 것)은 받지 않음 · 읽는 규칙의 지문 · 판 번호 · 원본 경로 가운데 하나라도 다르면 받지 않음");
  // 아래는 봉인 뒤의 칸별 확인 — 봉인까지 다시 계산해 넣은(일부러 꾸민) 저장본으로 본다
  const sealed = (obj) => RC.composeCache(F, JSON.stringify(obj));
  const bad = (accPatch) => RC.parseTail(sealed({ ...o, acc: { ...o.acc, ...accPatch } }), F, MARK, mk.init) === null;
  const badTop = (patch) => RC.parseTail(sealed({ ...o, ...patch }), F, MARK, mk.init) === null;
  ok(RC.parseTail(sealed(o), F, MARK, mk.init) !== null && RC.parseTail(sealed({ ...o, acc: Object.fromEntries(Object.entries(o.acc).filter(([k]) => k !== "turnAtByCwd")) }), F, MARK, mk.init) === null && bad({ newField: 1 }), "★누적 값의 칸이 하나 빠졌거나 늘어난 저장본은 받지 않음(읽는 코드가 달라진 흔적)");
  ok(bad({ byCwd: { __map: [["a", "글"]] } }) && bad({ models: ["gpt"] }) && bad({ sessionSource: 3 })
    && bad({ activeTurn: "글" }) && bad({ firstUser: { a: 1 } }) && bad({ byCwd: { __map: [["a", {}]] } }) && bad({ lastPrompt: { turnId: "", ts: "" } }) && bad({ byCwd: { __map: [["a", { model: "", effort: "", ts: "" }], ["a", { model: "", effort: "", ts: "" }]] } }) && bad({ metaHistory: [{ cwd: "a" }] }),
    "★★칸의 안쪽 꼴까지 봄 — 지금 차례 칸에 글 · 첫 요청 칸에 물건 · 빈 기록이 든 묶음 · 칸이 모자란 기록 · 같은 열쇠가 두 번인 묶음은 받지 않음(받으면 이어 읽는 사용자 말의 귀속이 달라짐)");
  ok(o.acc.userTurns === 2 && bad({ userTurns: 1 }) && bad({ userTurns: 3 }) && bad({ userTurns: 2.5 }) && bad({ msgs: [{ role: "system", text: "x" }], userTurns: 0 })
    && bad({ userTurns: 4 }) && bad({ msgs: [], userTurns: 201 }) && bad({ msgs: [], userTurns: 1 }) && !bad({ msgs: [], userTurns: 0 }),
    "★★사용자 차례 수는 대화 목록의 사용자 말 수와 같을 때만 받음(읽는 규칙이 늘 지키는 관계) — 하나라도 많거나 적거나 정수가 아니면 받지 않음(하나 많은 저장본을 받으면 이어 읽을 때 정상 차례 하나가 일찍 덜림 — 구현 검증 2회차)");
  ok(badTop({ offset: -1 }) && badTop({ offset: 1.5 }) && badTop({ carry: "@@@" })
    && o.anchor.length === 256 && o.tail.length === 64 && badTop({ anchor: "" }) && badTop({ tail: "" }) && badTop({ anchor: o.anchor.slice(0, 1) }) && badTop({ tail: o.tail.slice(-1) }) && badTop({ tail: "한".repeat(64) })
    && badTop({ offset: 0, anchor: "", tail: "", carry: "" }) === false
    && badTop({ carry: Buffer.from("a\nb").toString("base64") }) && badTop({ carry: Buffer.alloc(o.offset + 1, 97).toString("base64") }),
    "★★이상한 읽은 자리 · 깨진 조각 · 비었거나 짧은 표본(아무것도 견주지 못한다) · 줄바꿈이 든 조각 · 읽은 것보다 긴 조각은 받지 않음(읽은 자리 0 은 이 함수의 꼴 확인으로는 가릴 수 없어 확장이 저장 기준 미만을 따로 거절함 — 8번 묶음)");
}

console.log("[3] ★저장본에서 이어 읽은 결과 = 처음부터 읽은 결과");
{
  // 저장한 뒤에 파일이 더 자람(쓰다 만 줄이 끝나고 새 줄이 붙음)
  fs.appendFileSync(F, restOfHalf + "\n" + moreLines.join("\n") + "\n");
  const size = fs.statSync(F).size;
  bytesRead = 0;
  const whole = run(undefined);
  const wholeBytes = bytesRead;
  bytesRead = 0;
  const resumed = run(RC.parseTail(text1, F, MARK, mk.init));
  ok(snap(resumed.acc) === snap(whole.acc) && resumed.offset === size && resumed.tail === whole.tail && resumed.anchor === whole.anchor, "★★이어 읽은 결과가 처음부터 읽은 결과와 칸 하나까지 같음(쓰다 만 줄도 끊김 없이 이어짐)");
  ok(wholeBytes === size && bytesRead < size - st1.offset + 400 && bytesRead >= size - st1.offset, `★★이어 읽을 때는 자란 부분만 읽음(${bytesRead}바이트 — 처음부터는 ${wholeBytes}바이트 · 나머지는 같은 파일인지 보는 머리와 직전 지문)`);
  ok(resumed.acc.msgs.some((m) => m.text === "쓰다 만 답변 — 이어서 끝남") && resumed.acc.msgs[resumed.acc.msgs.length - 1].text === "셋째 답변", "쓰다 만 줄이 끝난 뒤의 글로 들어가 있고 · 새 줄이 뒤에 붙음");
  // 같은 경로에 다른 내용이 더 크게 다시 쓰임 → 저장본을 믿지 않고 처음부터
  const other = [JSON.stringify({ type: "session_meta", payload: { id: "other", source: "cli", thread_source: "user" } }), msgLine("user", "전혀 다른 대화의 첫 요청 ".repeat(40)), msgLine("assistant", "전혀 다른 답 ".repeat(60))];
  fs.writeFileSync(F, other.join("\n") + "\n");
  const rebuilt = run(RC.parseTail(text1, F, MARK, mk.init));
  ok(fs.statSync(F).size > st1.offset && snap(rebuilt.acc) === snap(run(undefined).acc) && rebuilt.acc.sessionSource === "cli" && rebuilt.acc.msgs.length === 2, "★★같은 자리에 다른 대화가 더 크게 쓰였으면 저장본을 믿지 않고 처음부터 읽음(앞 대화의 글이 섞이지 않음)");
  // 줄어든 파일 → 처음부터
  fs.writeFileSync(F, headLines.slice(0, 3).join("\n") + "\n");
  const shrunk = run(RC.parseTail(text1, F, MARK, mk.init));
  ok(shrunk.acc.msgs.length === 0 && snap(shrunk.acc) === snap(run(undefined).acc), "★파일이 저장본보다 작아졌으면 처음부터 읽음");
  // 지문을 재는 식을 가볍게 바꾼 것이 값에 영향이 없는가 — 한 번에 읽은 것과 잘게 나눠 읽은 것의 지문이 같고, 그 값이 파일의 마지막 64바이트다
  fs.writeFileSync(F, headLines.join("\n") + "\n");
  const raw = fs.readFileSync(F);
  const big = run(undefined);
  const small = RS.catchUp(F, undefined, mk.init, mk.merge, statInfo, readSlice, 10);
  ok(big.tail === raw.toString("latin1", raw.length - 64) && small.tail === big.tail && snap(small.acc) === snap(big.acc), "★읽은 자리 직전의 지문 = 파일의 마지막 64바이트(한 번에 읽든 10바이트씩 읽든 같은 값)");
}

console.log("[4] 지금 저장할 것인가(tailSaveAction)");
{
  const MIN = RC.ROLLOUT_CACHE_MIN_BYTES, GAP = RC.ROLLOUT_SAVE_GAP_MS, STEP = RC.ROLLOUT_SAVE_BYTES;
  const big = MIN * 4;
  const saved = { offset: big, mtimeMs: 111, at: 1000 };
  ok(RC.tailSaveAction(undefined, MIN - 1, 1, 0) === "none" && RC.tailSaveAction(undefined, 0, 1, 0) === "none" && RC.tailSaveAction({ offset: -1, mtimeMs: NaN, at: 0, failed: true }, MIN - 1, 1, 9e9) === "none", "★작은 대화 기록은 저장하지 않음(저장본이 없으면 아무 일도 하지 않음)");
  ok(RC.tailSaveAction(saved, MIN - 1, 222, 2000) === "drop", "★전에 커서 저장해 둔 대화 기록이 작아졌으면 그 저장본을 지움");
  ok(RC.tailSaveAction(undefined, MIN, 1, 0) === "save" && RC.tailSaveAction(undefined, big, 1, 0) === "save", "큰 대화 기록에 저장본이 없으면 바로 저장(방금 처음부터 읽은 수고를 잃지 않게)");
  ok(RC.tailSaveAction(saved, big, 111, 1000 + GAP * 10) === "none", "달라진 것이 없으면 아무리 지나도 저장하지 않음");
  ok(RC.tailSaveAction(saved, big + 100, 222, 1000 + GAP - 1) === "none" && RC.tailSaveAction(saved, big + 100, 222, 1000 + GAP) === "save" && RC.tailSaveAction(saved, big, 222, 1000 + GAP) === "save", "★달라졌으면 한동안 모았다가 저장(자리가 같아도 고친 시각이 다르면 달라진 것)");
  ok(RC.tailSaveAction(saved, big + STEP, 222, 1001) === "save" && RC.tailSaveAction(saved, big + STEP - 1, 222, 1001) === "none" && RC.tailSaveAction(saved, big - 5, 222, 1001) === "save", "많이 나아갔거나 뒤로 갔으면(다시 읽음) 기다리지 않고 저장");
  const failed = { offset: big, mtimeMs: 111, at: 5000, failed: true }, failedNone = { offset: -1, mtimeMs: NaN, at: 5000, failed: true };
  ok(RC.tailSaveAction(failed, big * 8, 333, 5000 + GAP - 1) === "none" && RC.tailSaveAction(failedNone, big * 8, 333, 5000 + GAP - 1) === "none" && RC.tailSaveAction(failedNone, big * 8, 333, 5000 + GAP) === "save", "★★저장에 실패했으면 아무리 많이 나아갔어도 한동안은 다시 쓰려 들지 않음(실패가 이어질 때 계산마다 붙잡지 않게)");
  ok(RC.tailSaveAction(saved, big + 1, 222, Infinity) === "save" && RC.tailSaveAction(saved, big, 111, Infinity) === "none" && RC.tailSaveAction(failed, big, 111, Infinity) === "save" && RC.tailSaveAction(undefined, MIN - 1, 1, Infinity) === "none", "창이 닫힐 때(기다림 없음): 달라진 것과 실패했던 것만 저장 · 그대로인 것과 작은 것은 쓰지 않음");
}

console.log("[5] 저장본이 어느 대화 기록의 것인지(cachedSourceOf) · 읽는 규칙의 지문(rolloutCodeMark)");
{
  const cdir = path.join(dir, "c5");
  fs.mkdirSync(cdir);
  const src = path.join(dir, '한글 폴더', 'roll"out.jsonl');
  const cf = RC.rolloutCacheFile(cdir, src);
  fs.writeFileSync(cf, RC.serializeTail(src, MARK, st1));
  ok(RC.cachedSourceOf(cf) === src, "머리만 읽어 원본 경로를 알아냄(한글 · 따옴표 · 역슬래시가 든 경로 포함)");
  fs.writeFileSync(path.join(cdir, "x.json"), '{"file":"a"}');
  const cfSwap = RC.rolloutCacheFile(cdir, path.join(dir, "바뀐 것.jsonl"));
  fs.writeFileSync(cfSwap, RC.serializeTail(path.join(dir, "다른 대화.jsonl"), MARK, st1)); // 이름은 한 대화의 것인데 머리에는 다른 대화의 경로가 적힌 저장본
  ok(RC.cachedSourceOf(path.join(cdir, "x.json")) === null && RC.cachedSourceOf(path.join(cdir, "none.json")) === null && RC.cachedSourceOf(cfSwap) === null, "★우리가 쓴 꼴이 아니거나 · 없는 파일이거나 · 머리에 적힌 경로가 그 저장본의 이름과 맞지 않으면 알 수 없음으로 답함(구현 검증 4회차)");
  const a = path.join(cdir, "a.js"), b = path.join(cdir, "b.js");
  fs.writeFileSync(a, "code-a"); fs.writeFileSync(b, "code-b");
  const m1 = RC.rolloutCodeMark(["f1", "f2"], [a, b]);
  ok(/^[0-9a-f]{16}$/.test(m1) && m1 === RC.rolloutCodeMark(["f1", "f2"], [a, b]), "같은 코드면 같은 지문");
  fs.writeFileSync(a, "code-a2");
  const m2 = RC.rolloutCodeMark(["f1", "f2"], [a, b]);
  ok(m2 !== m1 && RC.rolloutCodeMark(["f1", "f2x"], [a, b]) !== m2, "★★읽는 코드의 글이나 판별 함수의 글이 달라지면 지문이 달라짐(옛 규칙의 저장본이 스스로 걸러짐)");
  ok(RC.rolloutCodeMark(["f1"], [path.join(cdir, "missing.js")]) === null, "★제 코드를 읽지 못하면 지문이 없음(저장본을 읽지도 쓰지도 않게)");
  ok(/^[0-9a-f]{16}$/.test(String(RC.rolloutCodeMark(["x"]))), "기본값으로는 설치된 실행 파일 둘(읽는 모듈 · 이 모듈)의 글로 지문을 만듦");
}

console.log("[6] 저장본 정리(pruneRolloutCache)");
{
  const cdir = path.join(dir, "c6"), sdir = path.join(dir, "s6");
  fs.mkdirSync(cdir); fs.mkdirSync(sdir);
  const now = Date.now();
  const put = (name, ageMin, gone) => {
    const src = path.join(sdir, name + ".jsonl");
    if (!gone) fs.writeFileSync(src, "x");
    const cf = RC.rolloutCacheFile(cdir, src);
    fs.writeFileSync(cf, RC.serializeTail(src, MARK, st1));
    const t = new Date(now - ageMin * 60000);
    fs.utimesSync(cf, t, t);
    return cf;
  };
  const cNew = put("new", 1), cMid = put("mid", 30), cOld = put("old", 600), cGone = put("gone", 2, true), cBusy = put("busy", 3);
  const tmpOld = cNew + ".1234.abc9.tmp", tmpFresh = cMid + ".1234.ab01.tmp", other = path.join(cdir, "notes.json"), junk = path.join(cdir, "0123456789abcdef0123.json");
  fs.writeFileSync(tmpOld, "쓰다 만 것"); fs.utimesSync(tmpOld, new Date(now - 3600000), new Date(now - 3600000));
  fs.writeFileSync(tmpFresh, "지금 쓰는 중");
  fs.writeFileSync(other, "{}"); fs.utimesSync(other, new Date(now - 9e8), new Date(now - 9e8));
  fs.writeFileSync(junk, "우리 이름이지만 머리를 읽을 수 없음"); fs.utimesSync(junk, new Date(now - 5 * 60000), new Date(now - 5 * 60000));
  const cSwap = RC.rolloutCacheFile(cdir, path.join(sdir, "swap.jsonl")); // 원본(swap.jsonl)은 없다 · 머리에는 '있는' 다른 대화(new.jsonl)의 경로가 적혀 있다(구현 검증 4회차의 입력)
  fs.writeFileSync(cSwap, RC.serializeTail(path.join(sdir, "new.jsonl"), MARK, st1));
  // 원본은 그대로 있고 머리만 달라진 저장본(구현 검증 5번째 판정의 입력) — 받는 쪽(parseTail)은 거절한다
  const mangle = (name, fn) => { const src = path.join(sdir, name + ".jsonl"); fs.writeFileSync(src, "x"); const cf = RC.rolloutCacheFile(cdir, src); fs.writeFileSync(cf, fn(RC.serializeTail(src, MARK, st1))); return [cf, src]; };
  const [cNoSeal, sNoSeal] = mangle("noseal", (t) => t.replace(/"seal":"[0-9a-f]{40}"/, '"seal":""')), [cBadV] = mangle("badv", (t) => t.replace('{"v":' + RC.ROLLOUT_CACHE_V + ',', '{"v":-1,')), [cCrlf] = mangle("crlf", (t) => t.replace("\n", "\r\n")), [cExtra] = mangle("extra", (t) => t.replace('{"v":' + RC.ROLLOUT_CACHE_V + ',', '{"v":' + RC.ROLLOUT_CACHE_V + ',"x":1,')), [cSealX] = mangle("sealx", (t) => t.replace(/"seal":"[0-9a-f]{40}"/, '"seal":"' + "0".repeat(40) + '"'));
  const mangledRejected = RC.parseTail(fs.readFileSync(cNoSeal, "utf8"), sNoSeal, MARK, mk.init) === null && RC.cachedSourceOf(cNoSeal) === null && RC.cachedSourceOf(cBadV) === null && RC.cachedSourceOf(cCrlf) === null && RC.cachedSourceOf(cExtra) === null && RC.cachedSourceOf(cSealX) === null;
  const UID6 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", srcA = path.join(sdir, "fa", "rollout-" + UID6 + ".jsonl"), srcB = path.join(sdir, "fb", "rollout-" + UID6 + ".jsonl");
  fs.mkdirSync(path.dirname(srcB), { recursive: true }); fs.writeFileSync(srcB, "only-B"); // A 는 없어졌고 B 는 있다 · 두 대화 기록의 저장본 이름은 같다(같은 번호)
  const cTwin = RC.rolloutCacheFile(cdir, srcA);
  fs.writeFileSync(cTwin, RC.serializeTail(srcA, MARK, st1).replace(JSON.stringify(srcA).slice(1, -1), JSON.stringify(srcB).slice(1, -1))); // 머리의 경로만 B 로(봉인과 이름은 그대로)
  const twinSetup = cTwin === RC.rolloutCacheFile(cdir, srcB) && JSON.parse(fs.readFileSync(cTwin, "utf8").split("\n")[0]).file === srcB && RC.cachedSourceOf(cTwin) === null;
  // 원본이 있는지 확인하지 못하는 경우(없음이 아닌 다른 실패)를 흉내 — 그 원본의 stat 만 다른 까닭으로 실패
  const denied = path.join(sdir, "mid.jsonl");
  const eperm = () => { const e = new Error("EPERM"); e.code = "EPERM"; return e; };
  const fsDenied = { ...fs, statSync: (p, ...r) => { if (p === denied) throw eperm(); return fs.statSync(p, ...r); }, openSync: (p, ...r) => { if (p === cBusy) throw eperm(); return fs.openSync(p, ...r); } }; // 한 저장본은 그 순간 열지 못함
  const removed = RC.pruneRolloutCache(cdir, 3, fsDenied, now);
  ok(!fs.existsSync(cGone), "★★원본 대화 기록이 없어진 저장본은 지움(내용의 사본이 원본보다 오래 남지 않게)");
  ok(fs.existsSync(cMid), "★원본이 있는지 확인하지 못한 저장본은 지우지 않음");
  ok(!fs.existsSync(tmpOld) && fs.existsSync(tmpFresh), "★쓰다 만 임시 파일은 오래된 것만 지움(다른 창이 지금 쓰고 있는 것은 그대로)");
  ok(fs.existsSync(other), "우리가 쓴 이름이 아닌 파일은 건드리지 않음");
  ok(fs.existsSync(cNew) && fs.existsSync(cMid) && !fs.existsSync(cOld), "★남는 것은 최근에 쓰인 것부터 정한 수만큼(가장 오래 안 쓰인 것이 밀려남)");
  ok(!fs.existsSync(junk) && !fs.existsSync(cSwap) && fs.existsSync(cBusy) && mangledRejected && !fs.existsSync(cNoSeal) && !fs.existsSync(cBadV) && !fs.existsSync(cCrlf) && !fs.existsSync(cExtra) && !fs.existsSync(cSealX) && twinSetup && !fs.existsSync(cTwin),
    "★★머리가 우리 저장기가 쓰는 글자 그대로가 아닌 저장본(옛 꼴 · 깨진 것 · 이름과 맞지 않는 경로 · 빈 봉인 · 다른 판 번호 · 줄 끝이 다름 · 덧붙인 칸 · 제 꼴이지만 다른 봉인 · 같은 번호의 다른 폴더로 바뀐 경로 — 머리의 자기 지문이 가림)은 원본이 있어도 지움 · 열지 못해 읽지 못한 저장본은 지우지 않음");
  ok(removed === 11, "지운 수를 돌려줌(원본 없는 것 1 · 임시 1 · 머리가 우리 꼴이 아닌 것 8 · 밀려난 것 1)");
  ok(RC.pruneRolloutCache(path.join(dir, "no-such"), 3) === 0 && RC.pruneRolloutCache(cdir, 3, fs, now) === 0, "폴더가 없으면 아무 일도 하지 않고 · 다시 돌려도 더 지우지 않음");
}

console.log("[7] 확장을 지울 때(removeRolloutCache · doUninstall)");
{
  const cdir = path.join(dir, "c7", "rollout-cache");
  fs.mkdirSync(cdir, { recursive: true });
  const cf = RC.rolloutCacheFile(cdir, F);
  fs.writeFileSync(cf, text1); fs.writeFileSync(cf + ".77.ab12.tmp", "임시"); fs.writeFileSync(path.join(cdir, "mine.txt"), "사용자가 둔 파일");
  ok(RC.removeRolloutCache(cdir) === 2 && !fs.existsSync(cf) && fs.existsSync(path.join(cdir, "mine.txt")), "★우리가 쓴 저장본과 임시 파일만 지우고 · 다른 것이 든 폴더는 남김");
  fs.unlinkSync(path.join(cdir, "mine.txt"));
  fs.writeFileSync(cf, text1);
  ok(RC.removeRolloutCache(cdir) === 1 && !fs.existsSync(cdir) && RC.removeRolloutCache(cdir) === 0, "비게 된 폴더는 함께 지움 · 폴더가 없으면 아무 일도 하지 않음");
  // 확장 제거 대본이 실제로 지우는가 — 표식이 하나도 없는(저장소 설치) 폴더에서도 저장본만은 지운다
  const un = require(path.join(ROOT, "out", "uninstall.js"));
  const BR = path.join(dir, "c7", "bridge"), CL = path.join(dir, "c7", "claude");
  fs.mkdirSync(path.join(BR, "rollout-cache"), { recursive: true }); fs.mkdirSync(CL, { recursive: true });
  const cf2 = RC.rolloutCacheFile(path.join(BR, "rollout-cache"), F);
  fs.writeFileSync(cf2, text1); fs.writeFileSync(path.join(BR, "links.json"), "{}"); fs.writeFileSync(path.join(BR, "codex-bridge.js"), "//x");
  const res = un.doUninstall(BR, CL);
  ok(!fs.existsSync(cf2) && !fs.existsSync(path.join(BR, "rollout-cache")), "★★확장을 지우면 읽어 둔 저장본(대화 글의 사본)이 남지 않음");
  ok(fs.existsSync(path.join(BR, "links.json")) && fs.existsSync(path.join(BR, "codex-bridge.js")) && !res.bridgeRemoved && !res.hooksRemoved, "사용자 데이터와 저장소로 설치한 실행 파일은 종전대로 그대로");
}

console.log("[8] 확장이 그렇게 이어 붙어 있는가(소스 확인)");
{
  const ext = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  const body = (name) => { const i = ext.indexOf("function " + name + "("); const j = ext.indexOf("\nfunction ", i + 10); return i < 0 ? "" : ext.slice(i, j < 0 ? i + 3000 : j); };
  const acc = body("rolloutAccFor"), load = body("loadRolloutTail"), save = body("saveRolloutTail"), purge = body("purgeRollout"), upkeep = body("runStateUpkeep");
  const goneNow = /\} catch \{\s*rolloutTails\.delete\(file\);[\s\S]{0,200}if \(!fs\.existsSync\(file\)\) removeRolloutCacheFile\(file\);[\s\S]{0,80}return rolloutMk\.init\(\);/.test(acc);
  ok(acc.includes("catchUp(file, rolloutTails.get(file) || loadRolloutTail(file), rolloutMk.init, rolloutMk.merge, statInfoOf, readSliceOf)"), "★★기억에 없을 때만 저장본을 받아 · 종전의 확인(catchUp)을 그대로 거쳐 이어 읽음");
  ok(acc.includes('tailSaveAction(rolloutSaved.get(file), st.offset, st.mtimeMs, performance.now())') && acc.includes('if (act === "save") saveRolloutTail(file, st); else if (act === "drop") removeRolloutCacheFile(file);'), "읽은 뒤에 저장할지 지울지를 정해 그대로 함(단조 시계)");
  ok(load.includes("if (rolloutCacheTried.has(file)) return undefined;") && load.includes("if (!mark) return undefined;") && load.includes("parseTail(text, file, mark, rolloutMk.init)")
    && load.includes("if (!st || st.offset < ROLLOUT_CACHE_MIN_BYTES || !tailMatchesFile(file, st, statInfoOf, readSliceOf)) { removeRolloutCacheFile(file); return undefined; }") && load.includes("fs.utimesSync(cacheFile, t, t)"),
    "★★저장본은 창마다 대화 기록당 한 번만 읽어 보고 · 지문이 없으면 읽지 않으며 · 받을 수 없거나 · 읽은 자리가 저장 기준보다 작거나 · 지금의 파일과 표본이 맞지 않는 저장본은 지우고 쓰지 않음 · 받아 쓴 것은 고친 시각을 지금으로");
  ok(/const text = mark \? serializeTail\(file, mark, st\) : null;[^\n]*\n\s*if \(text !== null\) res = saveRolloutCacheFor\(ROLLOUT_CACHE_DIR, file, text\);/.test(save) && save.includes("failed: true") && /if \(res === "saved"\) \{\s*rolloutSaved\.set\([^\n]*\n\s*pruneRolloutCacheNow\(\);/.test(save),
    "★저장은 '쓴 뒤 원본 확인'을 거치는 저장 함수로 · 실패는 실패로 적어 두고 · 저장할 때마다 정리(남기는 수를 넘지 않게 — 새로 만든 것인지를 기억으로 가리지 않음)");
  ok(ext.includes("rolloutCodeMark([isInjected.toString(), normWs.toString()])") && ext.includes('const ROLLOUT_CACHE_DIR = path.join(BRIDGE_DIR, "rollout-cache");'), "지문의 재료에 확장의 판별 함수 둘의 글이 들어감 · 저장 자리는 하네스 폴더 안");
  ok(/fs\.unlinkSync\(f\);[\s\S]{0,700}dropRolloutTail\(f\);\s*removeRolloutCacheFile\(f\);[\s\S]{0,400}removeRolloutCacheOfSession\(id\);\s*pruneRolloutCacheNow\(\);[^\n]*\n\s*return true;/.test(purge) && /if \(!f\) \{[\s\S]{0,500}removeRolloutCacheOfSession\(id\);\s*pruneRolloutCacheNow\(\);\s*return true;/.test(purge) && ext.includes("try { removeUnattributedTmp(ROLLOUT_CACHE_DIR); }")
    && ext.includes("try { removeRolloutCacheOfId(ROLLOUT_CACHE_DIR, id); }") && ext.includes('removeRolloutCacheWhere(ROLLOUT_CACHE_DIR, (src) => path.basename(src).includes(id) && src.endsWith(".jsonl"))') && ext.includes("if (!id || id.length < 8) return;") && /export function deactivate\(\): void \{[^\n]*flushRolloutTails\(\)/.test(ext) && goneNow,
    "★★영구 삭제는 원본을 먼저 · 저장본(과 임시 파일)을 나중에 지움 · 원본이 있든 없든 그 대화 번호의 저장본과 임시 파일을 모두 찾아 지우고 · 누구 것인지 읽히지 않는 임시 파일을 남기지 않으며 · 이어서 정리를 돌림 · 읽으려던 원본이 없어진 것을 알면 그때 지움 · 창이 닫힐 때 마저 저장");
  ok(upkeep.includes("try { maybePruneRolloutCache(); }") && load.includes("maybePruneRolloutCache();") && ext.includes("function maybePruneRolloutCache(): void { if (performance.now() - rolloutPrunedAt >= ROLLOUT_TMP_STALE_MS) pruneRolloutCacheNow(); }") && ext.includes("let rolloutPrunedAt = -Infinity;"),
    "★★정리는 대화 기록을 읽는 일과 따로 돎 — 정기 처리에서 켜진 뒤 한 번 · 그 뒤 임시 파일이 오래된 것이 되는 시간마다(읽을 대화 기록이 없는 창에서도)");
  const ign = fs.readFileSync(path.join(ROOT, ".vscodeignore"), "utf8"), git = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8"), priv = fs.readFileSync(path.join(ROOT, "PRIVACY.md"), "utf8");
  ok(/^\*\*\/rollout-cache\/\*\*\r?$/m.test(ign) && ign.includes("**/[Rr][Oo][Ll][Ll][Oo][Uu][Tt]-[Cc][Aa][Cc][Hh][Ee]/**") && /^rollout-cache\/\r?$/m.test(git) && priv.includes("rollout-cache/"), "★저장본은 설치 파일(이름의 대소문자만 다른 폴더 포함)과 저장소에 싣지 않고 · 개인정보 안내에 적혀 있음");
}

console.log("[9] 저장본 쓰기(writeRolloutCache)");
{
  const cdir = path.join(dir, "c9", "rollout-cache");
  const cf = RC.rolloutCacheFile(cdir, F);
  const seen = [];
  const spy = { ...fs, mkdirSync: (p, o) => { seen.push(["mkdir", p, o]); return fs.mkdirSync(p, o); }, writeFileSync: (p, d, o) => { seen.push(["write", p, o]); return fs.writeFileSync(p, d, o); } };
  ok(RC.writeRolloutCache(cf, text1, spy) === true && fs.readFileSync(cf, "utf8") === text1 && fs.readdirSync(cdir).length === 1, "★없던 폴더를 만들어 쓰고 · 임시 파일을 남기지 않음");
  const w = seen.find((x) => x[0] === "write"), m = seen.find((x) => x[0] === "mkdir");
  ok(!!w && w[2].mode === 0o600 && !!m && m[2].mode === 0o700 && m[2].recursive === true, "★★본인만 읽고 쓰는 권한으로 씀(파일 · 폴더) — 대화 글의 사본을 원본보다 넓게 열어 두지 않음");
  ok(process.platform === "win32" || ((fs.statSync(cf).mode & 0o077) === 0 && (fs.statSync(cdir).mode & 0o077) === 0), "권한을 따로 두는 곳에서는 실제 파일과 폴더가 본인 전용(Windows 는 폴더의 권한을 따름)");
  ok(!!w && /^[0-9a-f]{20}\.json\.\d+\.[0-9a-f]+\.tmp$/.test(path.basename(w[1])) && path.dirname(w[1]) === cdir, "임시 파일은 같은 폴더에 · 정리가 알아보는 이름으로 씀");
  // 이름을 바꾸지 못하는 경우(다른 창이 그 순간 읽고 있을 때 등)
  let renames = 0;
  const stuck = { ...fs, renameSync: () => { renames++; const e = new Error("EPERM"); e.code = "EPERM"; throw e; } };
  ok(RC.writeRolloutCache(cf, "새 글", stuck) === false && renames === 1 && fs.readFileSync(cf, "utf8") === text1 && fs.readdirSync(cdir).length === 1, "★★이름을 바꾸지 못하면 기다리며 다시 해 보지 않고 물러남 — 앞의 저장본은 그대로 · 임시 파일은 치움");
  ok(RC.writeRolloutCache(cf, text1 + " ", fs) === true && fs.readFileSync(cf, "utf8") === text1 + " " && RC.writeRolloutCache(path.join(F, "아래", "x.json"), "글") === false, "있던 저장본은 새 글로 바뀜 · 폴더를 만들 수 없는 자리면 쓰지 못했다고 답함");
}

console.log("[10] 저장본에서 받은 값이 지금의 파일과 맞는가(tailMatchesFile) — 구현 검증 1회차");
{
  const G = path.join(dir, "match.jsonl");
  const a = [JSON.stringify({ type: "session_meta", payload: { id: "A", source: "vscode", thread_source: "user" } }), turnLine("X:\\A", "gpt-5.5", "high", "2026-12-13T00:00:00Z"), msgLine("user", "대화 A 의 첫 요청"), msgLine("assistant", "대화 A 의 답")];
  // 같은 길이의 다른 대화(글자 수가 같은 낱말만 바꿈 — 머리 표본 · 읽은 자리 직전의 지문 · 작업 폴더가 모두 다르다)
  const b = a.map((l) => l.split("A").join("B"));
  fs.writeFileSync(G, a.join("\n") + "\n");
  const t = new Date(Date.now() - 60000);
  fs.utimesSync(G, t, t);
  const stA = run(undefined, G);
  const cached = RC.serializeTail(G, MARK, stA);
  bytesRead = 0;
  ok(RC.tailMatchesFile(G, RC.parseTail(cached, G, MARK, mk.init), statInfo, readSlice) === true && bytesRead === 321, "그대로인 파일이면 맞다고 봄(읽는 양은 머리 표본 256 · 직전 지문 64 · 줄 끝 확인 1바이트뿐)");
  fs.writeFileSync(G, b.join("\n") + "\n");
  fs.utimesSync(G, t, t);
  const same = statInfo(G);
  const restored = RC.parseTail(cached, G, MARK, mk.init);
  ok(same.size === stA.offset && same.mtimeMs === stA.mtimeMs && run(restored, G).acc.msgs[0].text === "대화 A 의 첫 요청", "(앞 판의 문제 그대로) 크기와 고친 시각이 같으면 읽는 쪽의 확인만으로는 옛 대화가 그대로 나옴");
  const restored2 = RC.parseTail(cached, G, MARK, mk.init);
  const usable = RC.tailMatchesFile(G, restored2, statInfo, readSlice) ? restored2 : undefined;
  const now2 = run(usable, G).acc;
  ok(usable === undefined && now2.msgs[0].text === "대화 B 의 첫 요청" && now2.byCwd.has(normWs("X:\\B")) && !now2.byCwd.has(normWs("X:\\A")), "★★같은 자리에 크기와 고친 시각이 같은 다른 대화가 놓였으면 저장본을 쓰지 않음 → 지금의 대화와 작업 폴더가 나옴");
  const tailOnly = Buffer.from(a.join("\n") + "\n");
  tailOnly.fill(0x58, tailOnly.length - 30, tailOnly.length - 1); // 끝의 29바이트만 다른 글자로(길이는 그대로)
  fs.writeFileSync(G, tailOnly);
  ok(fs.statSync(G).size === stA.offset && RC.tailMatchesFile(G, RC.parseTail(cached, G, MARK, mk.init), statInfo, readSlice) === false, "머리는 같고 읽은 자리 직전만 달라도 맞지 않다고 봄");
  fs.writeFileSync(G, a.slice(0, 2).join("\n") + "\n");
  const shrunk = RC.tailMatchesFile(G, RC.parseTail(cached, G, MARK, mk.init), statInfo, readSlice);
  fs.unlinkSync(G);
  ok(shrunk === false && RC.tailMatchesFile(G, RC.parseTail(cached, G, MARK, mk.init), statInfo, readSlice) === false, "줄어든 파일 · 없어진 파일이면 맞지 않다고 봄(확인하지 못한 것을 맞다고 치지 않음)");
  // 덜 끝난 줄의 조각(구현 검증 2회차): 마지막 줄을 쓰다 만 파일 — 조각이 저장본에 그대로 있어야만 그 줄이 끝난 뒤에 글이 온전히 이어진다
  const K = path.join(dir, "carry.jsonl");
  const partial = '{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"한';
  fs.writeFileSync(K, Buffer.concat([Buffer.from(a.join("\n") + "\n"), Buffer.from(partial).subarray(0, Buffer.from(partial).length - 2)])); // 한글 한 글자의 첫 바이트까지만
  const stK = run(undefined, K);
  const tK = RC.serializeTail(K, MARK, stK), oK = JSON.parse(tK.slice(tK.indexOf("\n") + 1));
  const withCarry = (c) => RC.parseTail(RC.composeCache(K, JSON.stringify({ ...oK, carry: c.toString("base64") })), K, MARK, mk.init); // 봉인까지 다시 넣은 저장본 — 봉인 뒤의 파일 대조를 본다
  const good = withCarry(stK.carry), lost = withCarry(Buffer.alloc(0)), tailOnlyC = withCarry(stK.carry.subarray(stK.carry.length - 10)), headOnlyC = withCarry(stK.carry.subarray(0, 10));
  ok(stK.carry.length > 20 && !!good && RC.tailMatchesFile(K, good, statInfo, readSlice) === true, "쓰다 만 줄의 조각이 파일의 그 자리와 같으면 맞다고 봄");
  ok(!!lost && !!tailOnlyC && !!headOnlyC && RC.tailMatchesFile(K, lost, statInfo, readSlice) === false && RC.tailMatchesFile(K, tailOnlyC, statInfo, readSlice) === false && RC.tailMatchesFile(K, headOnlyC, statInfo, readSlice) === false,
    "★★조각이 사라졌거나 · 뒷부분만 남았거나 · 다른 자리의 것이면 맞지 않다고 봄(받으면 그 줄이 끝난 뒤에도 앞부분이 없어 그 글이 통째로 빠짐)");
}

console.log("[11] 저장과 지우기(saveRolloutCacheFor · removeRolloutCacheFor) — 구현 검증 1회차");
{
  const cdir = path.join(dir, "c11", "rollout-cache");
  const H = path.join(dir, "c11", "live.jsonl"), H2 = path.join(dir, "c11", "other.jsonl");
  fs.mkdirSync(path.dirname(H), { recursive: true });
  fs.writeFileSync(H, "x"); fs.writeFileSync(H2, "y");
  const cf = RC.rolloutCacheFile(cdir, H), cf2 = RC.rolloutCacheFile(cdir, H2);
  ok(RC.saveRolloutCacheFor(cdir, H, text1) === "saved" && fs.readFileSync(cf, "utf8") === text1 && RC.saveRolloutCacheFor(cdir, H2, text1) === "saved", "원본이 있으면 저장함");
  ok(RC.saveRolloutCacheFor(cdir, path.join(dir, "c11", "none.jsonl"), text1) === "source-gone" && fs.readdirSync(cdir).length === 2, "원본이 없으면 아무것도 쓰지 않음");
  // ★ 검증이 재현한 순서: 이 창이 원본을 확인하고 임시 파일을 쓴 뒤, 다른 창이 영구 삭제(원본 → 저장본 순서)를 끝내고, 그다음에 이 창의 이름 바꾸기가 끝난다
  const otherWindowPurges = { ...fs, renameSync: (from, to) => { fs.unlinkSync(H); try { fs.unlinkSync(cf); } catch { /* 이미 없음 */ } return fs.renameSync(from, to); } };
  ok(RC.saveRolloutCacheFor(cdir, H, text1 + " ", otherWindowPurges) === "source-gone" && !fs.existsSync(cf) && fs.readdirSync(cdir).join() === path.basename(cf2), "★★쓰는 사이에 다른 창이 그 대화를 영구 삭제했으면 저장본을 남기지 않음(지운 대화의 글이 되살아나지 않음 · 임시 파일도 없음)");
  const stuck = { ...fs, renameSync: () => { const e = new Error("EPERM"); e.code = "EPERM"; throw e; } };
  ok(RC.saveRolloutCacheFor(cdir, H2, "새 글", stuck) === "failed" && fs.readFileSync(cf2, "utf8") === text1, "쓰지 못하면 실패로 답하고 앞의 저장본은 그대로");
  // 지우기: 그 대화 기록의 저장본과 쓰다 남은 임시 파일(방금 만든 것도) — 다른 대화 기록의 것과 남의 파일은 그대로
  fs.writeFileSync(H, "x"); fs.writeFileSync(cf, text1);
  const mineTmp = cf + ".4321.0a1b2c.tmp", otherTmp = cf2 + ".4321.0a1b2c.tmp", stray = path.join(cdir, path.basename(cf) + ".bak");
  fs.writeFileSync(mineTmp, "쓰다 만 것"); fs.writeFileSync(otherTmp, "다른 대화의 것"); fs.writeFileSync(stray, "남의 파일");
  ok(RC.removeRolloutCacheFor(cdir, H) === 2 && !fs.existsSync(cf) && !fs.existsSync(mineTmp) && fs.existsSync(cf2) && fs.existsSync(otherTmp) && fs.existsSync(stray), "★★그 대화의 저장본과 쓰다 남은 임시 파일을 오래됐는지 가리지 않고 함께 지움 · 다른 대화의 것과 남의 파일은 그대로");
  ok(RC.removeRolloutCacheFor(cdir, H) === 0 && RC.removeRolloutCacheFor(path.join(dir, "c11", "no-such"), H) === 0, "지울 것이 없거나 폴더가 없으면 아무 일도 하지 않음");
  // 원본이 이미 없어 경로를 모를 때: 저장본의 머리에 적힌 원본 경로로 찾는다(영구 삭제하려는 대화의 번호만 아는 경우 — 구현 검증 2회차)
  const goneSrc = path.join(dir, "c11", "rollout-2026-12-13T00-00-00-11111111-2222-3333-4444-555555555555.jsonl");
  const gCache = RC.rolloutCacheFile(cdir, goneSrc), gTmp = gCache + ".9999.0a0b0c.tmp";
  fs.writeFileSync(gCache, RC.serializeTail(goneSrc, MARK, st1)); fs.writeFileSync(gTmp, RC.serializeTail(goneSrc, MARK, st1)); // 임시 파일은 방금 만든 것(10분이 지나지 않음)
  const hasId = (src) => path.basename(src).includes("11111111-2222-3333-4444-555555555555") && src.endsWith(".jsonl");
  ok(RC.removeRolloutCacheWhere(cdir, hasId) === 2 && !fs.existsSync(gCache) && !fs.existsSync(gTmp) && fs.existsSync(cf2) && fs.existsSync(otherTmp) && fs.existsSync(stray), "★★원본이 이미 없는 대화도 저장본과 방금 쓰다 남은 임시 파일을 바로 지움(다른 대화의 것과 남의 파일은 그대로)");
  ok(RC.removeRolloutCacheWhere(cdir, () => { throw new Error("x"); }) === 0 && RC.removeRolloutCacheWhere(path.join(dir, "c11", "no-such"), () => true) === 0 && fs.existsSync(cf2), "가리는 조건이 실패하면 지우지 않음 · 폴더가 없으면 아무 일도 하지 않음");
  // 대화의 번호로 바로 지우기(구현 검증 5번째 판정): 머리의 경로가 다른(있는) 대화로 바뀌어 누구 것인지 읽히지 않는 저장본과 방금 만든 임시 파일
  const GID = "11111111-2222-3333-4444-555555555555";
  fs.writeFileSync(gCache, RC.serializeTail(H2, MARK, st1)); fs.writeFileSync(gTmp, RC.serializeTail(H2, MARK, st1));
  const twoSrc = path.join(dir, "c11", "rollout-" + GID + "-copy-99999999-8888-7777-6666-555555555555.jsonl"), twoTmp = RC.rolloutCacheFile(cdir, twoSrc) + ".7.0a0b.tmp"; // 원본은 없다 · 번호가 둘 든 이름
  fs.writeFileSync(twoTmp, RC.serializeTail(twoSrc, MARK, st1).replace(/"seal":"[0-9a-f]{40}"/, '"seal":""')); // 방금 만든 임시 파일 · 봉인이 비어 머리로는 누구 것인지 읽히지 않는다
  ok(gCache === RC.rolloutCacheFileOfId(cdir, GID) && RC.cachedSourceOf(gCache) === null && RC.cachedSourceOf(twoTmp) === null && RC.removeRolloutCacheWhere(cdir, hasId) === 0 && RC.removeRolloutCacheOfId(cdir, GID) === 3 && !fs.existsSync(gCache) && !fs.existsSync(gTmp) && !fs.existsSync(twoTmp) && fs.existsSync(cf2) && fs.existsSync(otherTmp),
    "★★머리가 손상돼 누구 것인지 읽히지 않는 저장본과 임시 파일도 대화의 번호로 바로 지움(머리를 믿지 않음) · 다른 대화의 것은 그대로");
  ok(RC.removeRolloutCacheOfId(cdir, GID) === 0 && RC.removeRolloutCacheOfId(path.join(dir, "c11", "no-such"), GID) === 0, "번호로 지울 것이 없거나 폴더가 없으면 아무 일도 하지 않음");
  // 누구 것인지 읽히지 않는 임시 파일(영구 삭제의 마지막 그물 — 구현 검증 7번째 판정): 머리가 우리 글자 그대로가 아니거나 이름과 맞지 않으면 방금 만든 것이어도 지운다
  const lostTmp = RC.rolloutCacheFile(cdir, path.join(dir, "c11", "rollout-77777777-2222-3333-4444-555555555555.jsonl")) + ".5.0c0d.tmp", goodTmp = cf2 + ".6.0e0f.tmp", busyTmp = cf2 + ".8.0a0a.tmp";
  fs.writeFileSync(lostTmp, RC.serializeTail(H, MARK, st1)); fs.writeFileSync(goodTmp, RC.serializeTail(H2, MARK, st1)); fs.writeFileSync(busyTmp, "열지 못하는 것"); // lostTmp = 머리에 적힌 대화와 이름이 맞지 않음 · goodTmp = 다른 창이 다른 대화를 쓰는 중인 온전한 것
  const fsBusy = { ...fs, openSync: (q, ...r) => { if (q === busyTmp) { const e = new Error("EPERM"); e.code = "EPERM"; throw e; } return fs.openSync(q, ...r); } };
  ok(RC.removeUnattributedTmp(cdir, fsBusy) === 2 && !fs.existsSync(lostTmp) && !fs.existsSync(otherTmp) && fs.existsSync(goodTmp) && fs.existsSync(busyTmp) && fs.existsSync(cf2) && fs.existsSync(stray),
    "★★누구 것인지 읽히지 않는 임시 파일(이름과 맞지 않는 머리 · 우리 꼴이 아닌 내용)은 방금 만든 것이어도 지움 · 머리가 온전히 읽히는 임시 파일(다른 대화를 쓰는 중) · 열지 못한 파일 · 최종 저장본 · 남의 파일은 그대로");
  ok(RC.removeUnattributedTmp(cdir, fs) === 1 && !fs.existsSync(busyTmp) && RC.removeUnattributedTmp(path.join(dir, "c11", "no-such")) === 0, "열 수 있게 되면 그때 지움 · 폴더가 없으면 아무 일도 하지 않음");
}

console.log("[12] 같은 버전 덮어 넣기 목록(install.js sameVersionOverlayEntries) — 구현 검증 1회차");
{
  const I = require(path.join(ROOT, "install.js"));
  const src = fs.mkdtempSync(path.join(os.tmpdir(), "rcache_ov_"));
  for (const f of ["out/extension.js", "out/rollout-cache.js", "out/local/rollout-cache/0123456789abcdef0123.json", "out/rollout-cache/0123456789abcdef0123.json", "out/other/Rollout-Cache/0123456789abcdef0123.json", "out/feature/Rollout-Cache", "out/local/links.json", "package.json"]) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), "x"); }
  const ents = I.sameVersionOverlayEntries(src).map((e) => e.sourceRel.split(path.sep).join("/"));
  ok(ents.includes("out/rollout-cache.js") && ents.includes("out/extension.js") && !ents.some((e) => /rollout-cache\//i.test(e)), "★★일하는 쪽 폴더가 저장소의 out 아래에 있어도 대화 저장본은 설치된 확장 폴더로 복사하지 않음 — 폴더 이름의 대소문자만 달라도(이름이 비슷한 실행 파일은 그대로 넣음)");
  ok(ents.includes("out/local/links.json") && ents.includes("out/feature/Rollout-Cache"), "그 밖의 목록은 종전 그대로 — 이름이 같은 '파일'(폴더가 아닌 것)도 종전대로 넣음(구현 검증 3회차)");
  fs.rmSync(src, { recursive: true, force: true });
}

try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무해 */ }
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
