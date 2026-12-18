/*
 * Claude 토큰(최근 28일) 합계를 큰 대화 기록을 통째로 읽지 않고 내는 길(src/cc-tokens.ts · src/cc-tokens-worker.ts) — 결정 D-2026-12-12-exthost-freeze.
 * 사용자 실보고(2026-12-12): 개발 도중 VS Code 가 자꾸 중단된다 — 확장이 60초마다 수백 MB 의 대화 기록을 통째로 읽어 확장 실행 쪽이 멈추고 메모리가 바닥나 죽었다.
 * 보는 것: ① 조각으로 읽어도 통째로 읽던 때와 값이 같다 ② 줄이 조각 경계에 걸려도 · 마지막 줄에 줄바꿈이 없어도 같다 ③ 읽지 못한 파일은 건너뛰고 다른 파일의 셈을 흐리지 않는다
 *          ④ 일꾼이 같은 값을 돌려준다 ⑤ 확장이 그 대화 기록을 스스로 읽지 않는다(배선) ⑥ 하나도 읽지 못한 것은 정상적인 0 이 아니고, 실패하면 앞의 성공 값을 그대로 둔다. 새로 쓰는 시험은 기능 하나에 여덟 개 이하(사용자 고정 계약).
 * ※ out/ 은 npm test 의 tsc 단계 산출물.
 */
const fs = require("fs"), os = require("os"), path = require("path");
const { Worker } = require("worker_threads");
const ROOT = path.join(__dirname, "..");
const T = require(path.join(ROOT, "out", "cc-tokens.js"));
const VS = require(path.join(ROOT, "out", "verify-stats.js"));
const extSrc = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cb_cctok_"));
const NOW = Date.parse("2026-06-15T12:00:00Z");
const ago = (d) => new Date(NOW - d * 864e5).toISOString();
const WS = path.join(tmp, "작업 폴더");
const usage = (i) => ({ input_tokens: i, output_tokens: i * 2, cache_read_input_tokens: i * 3, cache_creation_input_tokens: i * 4 });
const asst = (req, i, d = 1, cwd = WS) => JSON.stringify({ type: "assistant", timestamp: ago(d), cwd, requestId: req, message: { usage: usage(i) } });
const user = (uuid, text, d = 1, cwd = WS) => JSON.stringify({ type: "user", uuid, timestamp: ago(d), cwd, message: { content: text } });
const toolResult = (uuid, big) => JSON.stringify({ type: "user", uuid, timestamp: ago(1), cwd: WS, message: { content: [{ type: "tool_result", content: big }] } });
const noise = (n) => JSON.stringify({ type: "progress", timestamp: ago(1), cwd: WS, data: "한글과 긴 글 ".repeat(n) });
// 종전 방식(통째로 읽어 줄바꿈으로 나눔)으로 낸 값 — 견줄 기준
const whole = (files, ws) => { const acc = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 }; const seen = new Set(); for (const f of files) { let raw; try { raw = fs.readFileSync(f, "utf8"); } catch { continue; } const t = VS.sumClaudeUsage(raw.split(/\n/), NOW, ws, T.normWsKey, seen); for (const k of Object.keys(acc)) acc[k] += t[k]; } return acc; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log("[1] 조각으로 읽어도 통째로 읽던 때와 값이 같음");
const fA = path.join(tmp, "a.jsonl"), fB = path.join(tmp, "b.jsonl");
// 같은 요청이 여러 줄로 쪼개짐(마지막 것 하나만 셈) · 도구 결과 줄(턴이 아님) · 다른 폴더의 줄 · 28일 밖 · 셀 것이 없는 긴 줄
fs.writeFileSync(fA, [user("u1", "첫 질문"), asst("r1", 10), asst("r1", 10), noise(400), toolResult("u2", "결과 ".repeat(300)), asst("r2", 7), asst("r3", 5, 40), asst("r4", 9, 1, path.join(tmp, "다른 폴더")), user("u3", "둘째 질문")].join("\n") + "\n");
// 둘째 파일: 첫 파일의 줄이 복사돼 있음(이어 하기 · 갈래) + 새 줄 — 복사된 것은 다시 세지 않음
fs.writeFileSync(fB, [user("u1", "첫 질문"), asst("r1", 10), user("u9", "셋째 질문"), asst("r9", 3)].join("\r\n") + "\r\n");
const ref = whole([fA, fB], WS);
ok(ref.turns === 3 && ref.input === 20 && same(T.sumClaudeUsageFiles([fA, fB], NOW, WS), ref), "★★두 파일의 합계가 통째로 읽던 때와 같음 — 쪼개진 요청은 한 번 · 도구 결과는 턴이 아님 · 다른 폴더와 28일 밖은 빠짐 · 복사된 줄은 다시 세지 않음(줄 끝이 CRLF 여도)");
ok([1, 7, 64, 1000].every((c) => same(T.sumClaudeUsageFiles([fA, fB], NOW, WS, fs, c), ref)), "★★조각 크기가 한 글자의 바이트 수보다 작아도(1 · 7바이트) 값이 같음 — 줄과 한글이 조각 경계에 걸려도 깨지지 않는다");
const fC = path.join(tmp, "c.jsonl");
fs.writeFileSync(fC, [asst("c1", 2), user("uc", "줄바꿈 없이 끝나는 마지막 줄")].join("\n"));
ok(same(T.sumClaudeUsageFiles([fC], NOW, WS, fs, 16), whole([fC], WS)) && whole([fC], WS).turns === 1, "마지막 줄에 줄바꿈이 없어도 그 줄을 셈(통째로 읽던 때와 같음)");
ok(same(T.sumClaudeUsageFiles([fA], NOW, null), { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 }) && same(T.sumClaudeUsageFiles([], NOW, WS), { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 }), "작업 폴더가 없거나 볼 파일이 없으면 0");

console.log("[2] 읽지 못한 파일은 건너뛰고 다른 파일의 셈을 흐리지 않음");
{
  // 첫 파일을 읽다가 실패(둘째 읽기에서) → 그 파일은 통째로 건너뛰고, 그 파일에서 본 요청·턴이 '이미 센 것'으로 남지 않아 둘째 파일이 온전히 센다
  let reads = 0, fdA = -1;
  const flaky = Object.assign({}, fs, {
    openSync: (p, f) => { const fd = fs.openSync(p, f); fdA = p === fA ? fd : (fd === fdA ? -1 : fdA); return fd; }, // 닫힌 뒤 같은 번호가 다른 파일에 다시 쓰일 수 있다 — 그때는 실패시키지 않는다
    readSync: (fd, buf, o, l, pos) => { if (fd === fdA && ++reads >= 2) { const e = new Error("EIO"); e.code = "EIO"; throw e; } return fs.readSync(fd, buf, o, l, pos); },
  });
  const got = T.sumClaudeUsageFiles([fA, fB], NOW, WS, flaky, 64);
  ok(same(got, whole([fB], WS)) && got.turns === 2, "★읽다가 실패한 파일은 통째로 건너뜀 — 읽다 만 줄을 더하지 않고, 그 파일에서 본 것이 다른 파일의 셈을 막지 않음");
  ok(same(T.sumClaudeUsageFiles([path.join(tmp, "없는 파일.jsonl"), fB], NOW, WS), whole([fB], WS)), "없는 파일은 건너뜀(종전과 같음)");
}

console.log("[2-2] 하나도 읽지 못한 것은 정상적인 0 이 아님 · 들고 있는 결과의 규칙(구현 검증 1회차)");
{
  const busy = (names) => Object.assign({}, fs, { openSync: (p, f) => { if (names.includes(p)) { const e = new Error("EBUSY"); e.code = "EBUSY"; throw e; } return fs.openSync(p, f); } });
  const allBusy = T.sumClaudeUsageFilesDetail([fA, fB], NOW, WS, busy([fA, fB])), oneBusy = T.sumClaudeUsageFilesDetail([fA, fB], NOW, WS, busy([fA])), fine = T.sumClaudeUsageFilesDetail([fA, fB], NOW, WS), none = T.sumClaudeUsageFilesDetail([], NOW, WS);
  ok(allBusy.read === 0 && allBusy.failed === 2 && allBusy.total.total === 0 && oneBusy.read === 1 && oneBusy.failed === 1 && same(oneBusy.total, whole([fB], WS)) && fine.read === 2 && fine.failed === 0 && same(fine.total, ref) && none.read === 0 && none.failed === 0, "★★고른 파일을 하나도 읽지 못한 것(읽은 수 0 · 실패 2)과 볼 파일이 없는 것(읽은 수 0 · 실패 0)을 가름 · 일부만 읽지 못하면 종전처럼 나머지를 합하고 실패한 수를 함께 돌려줌");
  const Z = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, total: 0, turns: 0 };
  const good = T.nextTokenMemo(undefined, { ok: true, result: ref, failed: 0 }, 1000);
  const afterFail = T.nextTokenMemo(good, { ok: false, error: "x" }, 2000), afterDead = T.nextTokenMemo(good, null, 2000), firstFail = T.nextTokenMemo(undefined, { ok: false }, 2000), badShape = T.nextTokenMemo(good, { ok: true, result: { input: "1" } }, 2000);
  const unseenZero = T.nextTokenMemo(good, { ok: true, result: Z, failed: 1 }, 3000), unseenZeroFirst = T.nextTokenMemo(undefined, { ok: true, result: Z, failed: 2 }, 3000), realZero = T.nextTokenMemo(good, { ok: true, result: Z, failed: 0 }, 3000);
  ok(same(good.val, ref) && good.failed === false && good.partial === false && [afterFail, afterDead, badShape].every((m) => same(m.val, ref) && m.failed === true && m.at === 2000) && same(firstFail.val, Z) && firstFail.failed === true && same(unseenZero.val, ref) && unseenZero.failed === true && unseenZero.partial === true && T.tokenMemoStale(unseenZero, 3000 + T.CC_TOK_PARTIAL_TTL_MS) === true && same(unseenZeroFirst.val, Z) && unseenZeroFirst.failed === true && same(realZero.val, Z) && realZero.failed === false && realZero.partial === false, "★★실패하면(일꾼이 실패를 알림 · 일꾼이 죽음 · 돌려준 값의 꼴이 이상함) 앞의 성공 값을 그대로 두고 실패 표시만 함 — 앞의 값이 없을 때에만 0(구현 검증 1회차: 하나도 읽지 못한 0 이 앞의 맞는 값을 지웠다) · ★보지 못한 파일이 있는데 합계가 0 인 결과도 기록 없음으로 확정하지 않고 실패로 다뤄 앞의 값을 그대로 둠 — 1분 뒤 다시(구현 검증 3회차) · 보지 못한 것이 없는 0 은 정상적인 0");
  const partial = T.nextTokenMemo(good, { ok: true, result: ref, failed: 1 }, 1000);
  ok(T.tokenMemoStale(undefined, 0) === true && T.tokenMemoStale(good, 1000 + T.CC_TOK_TTL_MS - 1) === false && T.tokenMemoStale(good, 1000 + T.CC_TOK_TTL_MS) === true && partial.partial === true && T.tokenMemoStale(partial, 1000 + T.CC_TOK_PARTIAL_TTL_MS - 1) === false && T.tokenMemoStale(partial, 1000 + T.CC_TOK_PARTIAL_TTL_MS) === true && T.tokenMemoStale(afterFail, 2000 + T.CC_TOK_TTL_MS - 1) === false && T.tokenMemoStale(good, 500) === true && T.CC_TOK_TTL_MS === 300000 && T.CC_TOK_PARTIAL_TTL_MS === 60000, "다시 세는 때: 온전히 센 결과와 실패는 5분 뒤 · 읽지 못한 파일이 있던 결과는 1분 뒤(종전의 주기) · 결과가 없거나 지난 시간이 음수이면 바로");
  const rootBusy = Object.assign({}, fs, { readdirSync: () => { const e = new Error("EACCES"); e.code = "EACCES"; throw e; } });
  let threw = false; try { T.pickTokenFiles(tmp, NOW, rootBusy); } catch { threw = true; }
  // 고르는 단계에서 보지 못한 것(고친 시각 조회 실패 · 안쪽 폴더 목록 실패)은 건너뛰되 센다 — 2회차: 하나뿐인 대화 기록의 고친 시각 조회가 실패하자 볼 파일이 없는 것과 같아졌다
  const pj = path.join(tmp, "pj"), pjIn = path.join(pj, "p"), pjFile = path.join(pjIn, "t.jsonl");
  fs.mkdirSync(pjIn, { recursive: true }); fs.writeFileSync(pjFile, "{}\n"); { const t = new Date(NOW - 864e5); fs.utimesSync(pjFile, t, t); }
  const eacces = () => { const e = new Error("EACCES"); e.code = "EACCES"; return e; };
  const noStat = T.pickTokenFilesDetail(pj, NOW, Object.assign({}, fs, { statSync: () => { throw eacces(); } }));
  const noInner = T.pickTokenFilesDetail(pj, NOW, Object.assign({}, fs, { readdirSync: (d, o) => { if (d !== pj) throw eacces(); return fs.readdirSync(d, o); } }));
  const fineP = T.pickTokenFilesDetail(pj, NOW);
  ok(threw && T.pickTokenFiles(path.join(tmp, "아예 없는 폴더"), NOW).length === 0 && noStat.files.length === 0 && noStat.listFailed === 1 && noInner.files.length === 0 && noInner.listFailed === 1 && fineP.files.length === 1 && fineP.listFailed === 0 && T.pickTokenFilesDetail(path.join(tmp, "아예 없는 폴더"), NOW).listFailed === 0, "대화 기록 폴더가 있는데 읽지 못한 것은 기록이 없는 것이 아님(부른 쪽이 실패로 다루게 던짐) · 폴더가 아예 없으면 기록 없음 · ★고친 시각을 조회하지 못한 파일과 목록을 읽지 못한 안쪽 폴더는 건너뛰되 그 수를 함께 돌려줌(구현 검증 2회차)");
}

console.log("[3] 볼 파일 고르기 · 폴더 열쇠");
{
  const proj = path.join(tmp, "projects"), d1 = path.join(proj, "p1"), d2 = path.join(proj, "p2", "sub");
  fs.mkdirSync(d1, { recursive: true }); fs.mkdirSync(d2, { recursive: true });
  const mk = (p, daysAgo) => { fs.writeFileSync(p, "{}\n"); const t = new Date(NOW - daysAgo * 864e5); fs.utimesSync(p, t, t); return p; };
  const recent = mk(path.join(d1, "recent.jsonl"), 1), older = mk(path.join(d2, "older.jsonl"), 5);
  mk(path.join(d1, "agent-123.jsonl"), 1); mk(path.join(d1, "too-old.jsonl"), 40); mk(path.join(d1, "note.txt"), 1);
  const picked = T.pickTokenFiles(proj, NOW);
  ok(picked.length === 2 && picked[0] === recent && picked[1] === older && T.pickTokenFiles(path.join(tmp, "없는 폴더"), NOW).length === 0, "최근 28일 안에 바뀐 대화 기록만, 최근에 바뀐 것부터(도우미 대화 · 다른 꼴의 파일 · 28일 밖은 빠짐 — 종전과 같은 고르기) · 폴더가 없으면 빈 목록");
  const m = extSrc.match(/function normWs\(p: string\): string \{[^}]*return ([^;]+);/);
  // 같은 폴더의 다른 표기는 그 OS 의 꼴로 — 리눅스에서는 역슬래시가 경로 구분자가 아니다(Ubuntu CI 2026-12-18 · 두 식이 같은지는 위의 글자 대조가 본다)
  const sameDir = process.platform === "win32" ? T.normWsKey("D:\\Work\\Proj\\") === T.normWsKey("d:/work/proj") : T.normWsKey("/Work/Proj/") === T.normWsKey("/work/proj");
  ok(!!m && m[1].trim() === 'path.normalize(p || "").replace(/[\\\\/]+$/, "").toLowerCase().normalize("NFC")' && sameDir, "폴더 열쇠는 확장의 것과 같은 식(일꾼은 확장의 함수를 부를 수 없어 같은 식을 따로 둔다 — 두 식이 어긋나면 이 시험이 잡는다)");
}

console.log("[4] 일꾼 · 배선");
(async () => {
  const res = await new Promise((resolve) => {
    const w = new Worker(path.join(ROOT, "out", "cc-tokens-worker.js"), { workerData: { files: [fA, fB], ws: WS, now: NOW } });
    const timer = setTimeout(() => resolve(null), 20000);
    w.once("message", (m) => { clearTimeout(timer); resolve(m); });
    w.once("error", () => { clearTimeout(timer); resolve(null); });
  });
  const ask = (files, listFailed = 0) => new Promise((resolve) => { const w = new Worker(path.join(ROOT, "out", "cc-tokens-worker.js"), { workerData: { files, ws: WS, now: NOW, listFailed } }); const timer = setTimeout(() => resolve(null), 20000); w.once("message", (m) => { clearTimeout(timer); resolve(m); }); w.once("error", () => { clearTimeout(timer); resolve(null); }); });
  const gone = [path.join(tmp, "없는 파일 1.jsonl"), path.join(tmp, "없는 파일 2.jsonl")];
  const fO = path.join(tmp, "o.jsonl"); fs.writeFileSync(fO, [asst("o1", 9, 1, path.join(tmp, "다른 폴더")), user("uo", "다른 폴더의 질문", 1, path.join(tmp, "다른 폴더"))].join("\n") + "\n");   // 다른 프로젝트의 대화 기록
  const resNone = await ask(gone), resPart = await ask([gone[0], fB]), resEmpty = await ask([]), resListOnly = await ask([], 1), resListPart = await ask([fB], 2), resOther = await ask([fO], 1);
  const kept = T.nextTokenMemo({ at: 1, val: ref, failed: false, partial: false }, resOther, 2);
  ok(!!res && res.ok === true && same(res.result, ref) && res.failed === 0 && !!resNone && resNone.ok === false && !!resPart && resPart.ok === true && resPart.failed === 1 && same(resPart.result, whole([fB], WS)) && !!resEmpty && resEmpty.ok === true && resEmpty.result.total === 0 && resEmpty.failed === 0 && !!resListOnly && resListOnly.ok === false && !!resListPart && resListPart.ok === true && resListPart.failed === 2 && same(resListPart.result, whole([fB], WS)) && !!resOther && resOther.ok === true && resOther.failed === 1 && resOther.result.total === 0 && same(kept.val, ref) && kept.failed === true, "★★(실행) 따로 도는 일꾼이 같은 값을 돌려줌 · 고른 파일을 하나도 읽지 못하면 실패로 알림(정상적인 0 으로 돌려주지 않는다) · 일부만 읽지 못하면 나머지의 합계와 실패한 수 · 볼 파일이 없으면 정상적인 0 · ★고르는 단계에서 보지 못한 것이 있는데 읽은 파일이 없으면 실패, 읽은 파일이 있으면 그 수를 실패한 수에 더함(구현 검증 2회차) · ★이 폴더의 기록은 보지 못하고 다른 폴더의 기록만 읽었으면(합계 0 · 보지 못한 것 1) 앞의 값을 그대로 둠(구현 검증 3회차: 화면이 기록이 없다고 적었다)");
  const s0 = extSrc.indexOf("function startClaudeTokenJob("); const fn = s0 >= 0 ? extSrc.slice(s0, extSrc.indexOf("function readProjectStats(", s0)) : "";
  ok(!/readClaudeTokensUncached/.test(extSrc) && !/sumClaudeUsage\(/.test(extSrc) && !/readFileSync/.test(fn) && /new Worker\(path\.join\(__dirname, "cc-tokens-worker\.js"\), \{ workerData: \{ files: picked\.files, ws, now, listFailed: picked\.listFailed \} \}\)/.test(fn) && /if \(ccTokBusy\) return;/.test(fn) && /if \(!hit\) return \{ \.\.\.CC_TOK_ZERO, pending: true \};/.test(fn) && /ccTokOnReady = scheduleRender;/.test(extSrc) && /ccTokMemo\.set\(key, nextTokenMemo\(ccTokMemo\.get\(key\), msg, performance\.now\(\)\)\);/.test(fn) && /if \(tokenMemoStale\(hit, performance\.now\(\)\)\) startClaudeTokenJob\(ws, key, now\);/.test(fn) && /try \{ picked = pickTokenFilesDetail\(claudeProjectsDir\(\), now\); \} catch \{ settle\(null\); return; \}/.test(fn), "★★배선: 확장은 Claude 대화 기록을 스스로 읽지 않음 — 일꾼에게 맡기고 마지막 결과만 돌려주며(일꾼은 한 번에 하나), 결과가 아직 없으면 '세는 중'으로 알리고, 결과가 오면 화면을 다시 그림 · 결과를 들고 있는 규칙(실패하면 앞의 값 유지 · 다시 세는 때)은 따로 뗀 함수가 정하고 그 시간은 PC 의 시각 조정에 영향받지 않는 시계로 잼 · 대화 기록 폴더를 읽지 못하면 실패로 다룸");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 무해 */ }
  console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();
