"use strict";
/*
 * [2026-12-01 · 검증 답 유실 사고의 뿌리] 인용 파일 판독 시험 (node tests/cite-large-file.test.js).
 * 사고: 검증 답이 약 290MB 파일(구현 대화 기록)을 10·13번 인용 → 인용 검사가 인용 하나마다 그 파일을 통째로 다시 읽어, 답을 받아 적던 실행이
 *       메모리 한도로 죽고(종료 코드 134) 결과 파일이 0바이트로 끝남 → 그 뒤 검증도 막힘.
 * 계약: ① 한 실행 안에서 파일마다 한 번만 읽는다(인용 수·부르는 함수 수와 무관 · 파일이 바뀌면 다시 읽음)
 *       ② 상한을 넘는 파일은 통째로 읽지 않는다 — 그 파일의 줄 인용은 '맞다'도 '틀리다'도 아닌 '확인 못 함'
 *       ③ 큰 파일은 실재·줄 유효 인용 집합(승격 재료)에 넣지 않고, 미확인 목록에도 넣지 않으며, 따로(unverifiable · 정보 줄) 알린다.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "cite_big_"));
process.env.CODEX_BRIDGE_HOME = home;
process.env.CODEX_HOME = home; // findRolloutById 는 CODEX_HOME/sessions 를 뒤진다
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "cite_ws_"));
const BRIDGE = path.join(__dirname, "..", "bridge", "codex-bridge.js");
const CB = require(BRIDGE);
const CC = require(path.join(__dirname, "..", "bridge", "citation-check.js"));

let pass = 0, fail = 0;
const ck = (name, cond, extra) => { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name + (extra ? " — " + extra : "")); } };
const fwd = (p) => p.replace(/\\/g, "/");
const NL = String.fromCharCode(10);

// 파일 판독 세기 — 내용을 읽으려고 연 횟수(읽기 전용 열기 · 통째 읽기 함수 둘 다)와 실제로 읽은 바이트 수를 파일 이름별로 센다.
const realRead = fs.readFileSync, realOpen = fs.openSync, realReadSync = fs.readSync, realClose = fs.closeSync, realStat = fs.statSync, realFstat = fs.fstatSync;
const reads = new Map(), bytes = new Map(), fdName = new Map();
const fakeSize = new Map(); // 이름 → 크기 확인 때 보고할 값(읽는 사이에 커진 파일 흉내)
fs.readFileSync = function (p, ...rest) {
  const base = typeof p === "string" ? path.basename(p) : "";
  if (base) reads.set(base, (reads.get(base) || 0) + 1);
  return realRead.call(fs, p, ...rest);
};
fs.openSync = function (p, flags, ...rest) {
  const fd = realOpen.call(fs, p, flags, ...rest);
  if (typeof p === "string" && (flags === "r" || flags === undefined)) { const base = path.basename(p); reads.set(base, (reads.get(base) || 0) + 1); fdName.set(fd, base); }
  return fd;
};
fs.readSync = function (fd, ...rest) {
  const n = realReadSync.call(fs, fd, ...rest);
  const base = fdName.get(fd);
  if (base) bytes.set(base, (bytes.get(base) || 0) + n);
  if (base && n > 0 && onRead.has(base)) onRead.get(base)(fd);
  return n;
};
fs.closeSync = function (fd) { fdName.delete(fd); return realClose.call(fs, fd); };
const growAfter = new Map(); // 이름 → { left: 남은 정상 조회 수, size: 그 뒤 보고할 크기 } (조회 몇 번 뒤에 커지는 파일 흉내)
const statAs = new Map();    // 이름 → 다른 파일 경로(경로를 '볼 때'만 그 파일로 보이게 — 링크가 가리키던 옛 대상 흉내)
const fakeMeta = new Map();  // 이름 → { ino, mtimeNs, ctimeNs } (큰 정수 조회에서 보고할 신원·시각 — 파일 번호가 끝자리만 다른 두 파일 흉내)
const onStat = new Map();    // 이름 → (몇 번째 조회인지) => void (조회 사이에 파일을 바꾸는 데 씀)
const statCount = new Map();
const afterStat = new Map(); // 이름 → (몇 번째 조회인지) => void (조회가 끝난 직후에 실행 — 크기를 본 직후 지워지는 파일 흉내)
const onRead = new Map();    // 이름 → () => void (읽기 한 번이 끝난 직후에 실행 — 읽는 도중 바뀌는 파일 흉내)
const setSize = (st, n) => { st.size = typeof st.size === "bigint" ? BigInt(n) : n; };
const applyMeta = (st, base) => { const m = fakeMeta.get(base); if (m && typeof st.ino === "bigint") { st.ino = m.ino; st.mtimeNs = m.mtimeNs; st.ctimeNs = m.ctimeNs; } };
fs.statSync = function (p, ...rest) {
  const base = typeof p === "string" ? path.basename(p) : "";
  if (base && onStat.has(base)) { const c = (statCount.get(base) || 0) + 1; statCount.set(base, c); onStat.get(base)(c); }
  const target = base && statAs.has(base) ? statAs.get(base) : p;
  const st = realStat.call(fs, target, ...rest);
  const tb = typeof target === "string" ? path.basename(target) : base;
  if (base && fakeSize.has(base)) setSize(st, fakeSize.get(base));
  else if (base && growAfter.has(base)) { const g = growAfter.get(base); if (g.left > 0) g.left--; else setSize(st, g.size); }
  applyMeta(st, tb);
  if (base && afterStat.has(base)) { const c = (statCount.get(base) || 0) + 1; statCount.set(base, c); afterStat.get(base)(c); }
  return st;
};
fs.fstatSync = function (fd, ...rest) {
  const st = realFstat.call(fs, fd, ...rest);
  const base = fdName.get(fd);
  if (base && fakeSize.has(base)) setSize(st, fakeSize.get(base));
  if (base) applyMeta(st, base);
  return st;
};
const readsOf = (name) => reads.get(name) || 0;
const bytesOf = (name) => bytes.get(name) || 0;
const resetReads = () => { reads.clear(); bytes.clear(); };

// 검증 대화 기록 흉내(이번 턴에 small.ts 를 읽은 흔적)
const SESS = path.join(home, "sessions");
fs.mkdirSync(SESS, { recursive: true });
const writeRollout = (id, lines) => fs.writeFileSync(path.join(SESS, `rollout-${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join(NL), "utf8");
const userMsg = (txt) => ({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: txt }] } });
const pair = (cmd, output) => [
  { type: "response_item", payload: { type: "function_call", name: "shell_command", call_id: "call-1", arguments: JSON.stringify({ command: cmd }) } },
  { type: "response_item", payload: { type: "function_call_output", call_id: "call-1", output: JSON.stringify({ exit_code: 0, output }) } },
];

const CAP = CB.CITED_FILE_MAX_BYTES;
console.log("[1] 상한 값 — 두 모듈이 같은 값을 쓴다(한 출처)");
ck("상한은 4MiB 이고 codex-bridge 와 citation-check 가 같다", CAP === 4 * 1024 * 1024 && CC.CITE_FILE_MAX_BYTES === CAP, String(CAP));

// 준비: 작은 파일 둘 · 상한을 살짝 넘는 큰 파일 하나
fs.writeFileSync(path.join(ws, "small.ts"), ["alpha-one", "alpha-two", "alpha-three", "alpha-four", "alpha-five", "alpha-six"].join(NL) + NL, "utf8");
fs.writeFileSync(path.join(ws, "other.ts"), ["beta-one", "beta-two"].join(NL) + NL, "utf8");
const bigLine = "기록 줄 ".repeat(20) + NL;
{
  const fd = fs.openSync(path.join(ws, "big-log.jsonl"), "w");
  let written = 0;
  const chunk = bigLine.repeat(2000);
  const chunkBytes = Buffer.byteLength(chunk, "utf8");
  while (written <= CAP + 1024) { fs.writeSync(fd, chunk); written += chunkBytes; }
  fs.closeSync(fd);
}
const bigPath = fwd(path.join(ws, "big-log.jsonl"));
const bigSize = fs.statSync(bigPath).size;
const bigCites = Array.from({ length: 10 }, (_, i) => `[기록](${bigPath}:${100 + i * 7})`).join(" ");

console.log("[2] 큰 파일 — 통째로 읽지 않는다 · 틀렸다고도 맞다고도 하지 않는다 · 따로 알린다");
writeRollout("aaaaaaaa-0001", [userMsg("검증 요청"), ...pair("cat small.ts", "alpha-one\nalpha-two")]);
resetReads();
const ansBig = `확인했습니다. (small.ts:1) 그리고 ${bigCites} 또 [끝 밖](${bigPath}:999999999) [첫 줄](${bigPath}:1)`;
const mism = CB.checkCitedEvidence(ansBig, ws);
const bns = CB.citedResolvedBasenames(ansBig, ws);
const unv = CB.citedUnverifiable(ansBig, ws);
const exact = CB.citedFilesUnseenExact(ansBig, ws, "aaaaaaaa-0001");
const seenChk = CB.citedFilesUnseen(ansBig, ws, "aaaaaaaa-0001");
const infoKo = CB.evidenceInfoLine(ansBig, ws, "aaaaaaaa-0001", [ws], "ko");
const infoEn = CB.evidenceInfoLine(ansBig, ws, "aaaaaaaa-0001", [ws], "en");
ck("큰 파일을 한 번도 통째로 읽지 않음(인용 11개 · 함수 일곱 번 호출)", readsOf("big-log.jsonl") === 0, "읽은 횟수 " + readsOf("big-log.jsonl"));
ck("큰 파일의 줄 번호를 '없는 줄'이라고 단정하지 않음(줄 수를 모름)", mism.length === 0, JSON.stringify(mism));
ck("큰 파일은 실재·줄 유효 인용 집합에 넣지 않음(승격 재료 아님) · 작은 파일은 그대로", !bns.has("big-log.jsonl") && bns.has("small.ts") && bns.size === 1);
ck("확인 못 한 파일 목록에 파일마다 한 줄(인용 수와 무관) · 크기 포함", unv.length === 1 && path.basename(unv[0].file) === "big-log.jsonl" && unv[0].size === bigSize, JSON.stringify(unv));
ck("흔적 검사 결과에 '확인 못 함'이 따로 실림 · 미확인 목록에는 넣지 않음", exact.checked === true && exact.unverifiable.length === 1 && path.basename(exact.unverifiable[0]) === "big-log.jsonl" && !exact.unseen.some((p) => path.basename(p) === "big-log.jsonl") && !exact.unseenWeak.some((p) => path.basename(p) === "big-log.jsonl"), JSON.stringify(exact));
ck("경보용 결과에도 이름으로 실림", seenChk.checked === true && Array.isArray(seenChk.unverifiable) && seenChk.unverifiable.join() === "big-log.jsonl" && !seenChk.unseen.includes("big-log.jsonl"), JSON.stringify(seenChk));
ck("답 아래 정보 줄에 '확인 못 함'과 파일 이름·크기", infoKo.includes("[인용 확인 못 함] 큰 파일 1개") && infoKo.includes("big-log.jsonl") && /big-log\.jsonl \d+(\.\d)?MB/.test(infoKo), infoKo);
ck("영문 정보 줄도 같은 뜻", infoEn.includes("[cited · not checked] 1 large file(s)") && infoEn.includes("big-log.jsonl"), infoEn);

console.log("[2b] 큰 파일만 인용한 답 — 빈 미확인 목록이 '모두 확인'으로 읽히지 않는다");
const onlyBig = `근거는 ${bigCites} 입니다.`;
const exOnly = CB.citedFilesUnseenExact(onlyBig, ws, "aaaaaaaa-0001");
ck("checked:true · 미확인 0 이지만 '확인 못 함' 1 이 함께 온다", exOnly.checked === true && exOnly.unseen.length === 0 && exOnly.unseenWeak.length === 0 && exOnly.unverifiable.length === 1, JSON.stringify(exOnly));
ck("정보 줄도 확인 못 함을 알린다(읽기 흔적 숫자 없이도)", CB.evidenceInfoLine(onlyBig, ws, "aaaaaaaa-0001", [ws], "ko").includes("[인용 확인 못 함] 큰 파일 1개"));
ck("인용이 없는 답에는 그 줄이 없다", !CB.evidenceInfoLine("인용 없음", ws, "aaaaaaaa-0001", [ws], "ko").includes("인용 확인 못 함") && CB.citedUnverifiable("인용 없음", ws).length === 0);

console.log("[2c] 읽기 흔적을 조회할 수 없어도(검증 세션 없음·기록 못 찾음) 큰 파일은 '확인 못 함'으로 전달된다");
const noSid = CB.citedFilesUnseenExact(onlyBig, ws, null);
const noRollout = CB.citedFilesUnseenExact(onlyBig, ws, "ffffffff-no-such-session");
const noSidAlert = CB.citedFilesUnseen(onlyBig, ws, null);
const noRolloutAlert = CB.citedFilesUnseen(ansBig, ws, "ffffffff-no-such-session");
ck("검증 세션 없음: 판단 불가(checked:false)이지만 확인 못 함 1", noSid.checked === false && noSid.unseen.length === 0 && Array.isArray(noSid.unverifiable) && noSid.unverifiable.length === 1 && path.basename(noSid.unverifiable[0]) === "big-log.jsonl", JSON.stringify(noSid));
ck("기록 못 찾음: 같은 결과", noRollout.checked === false && Array.isArray(noRollout.unverifiable) && noRollout.unverifiable.length === 1, JSON.stringify(noRollout));
ck("경보용 결과도 판단 불가와 함께 이름으로 전달", noSidAlert.checked === false && Array.isArray(noSidAlert.unverifiable) && noSidAlert.unverifiable.join() === "big-log.jsonl" && noRolloutAlert.checked === false && noRolloutAlert.unverifiable.join() === "big-log.jsonl", JSON.stringify([noSidAlert, noRolloutAlert]));
ck("큰 파일이 없으면 빈 목록(판단 불가 그대로)", (() => { const r = CB.citedFilesUnseenExact("(small.ts:1)", ws, null); return r.checked === false && Array.isArray(r.unverifiable) && r.unverifiable.length === 0; })());

console.log("[2d] 크기를 본 뒤 읽는 사이에 커진 파일 — 상한을 넘겨 읽지 않고 '확인 못 함'");
{
  const grow = path.join(ws, "growing.log");
  const fd0 = realOpen.call(fs, grow, "w");
  const piece = "자라는 기록 줄".repeat(30) + NL;
  let w = 0; const pb = Buffer.byteLength(piece, "utf8");
  while (w <= CAP + 64 * 1024) { fs.writeSync(fd0, piece); w += pb; }
  realClose.call(fs, fd0);
  const realSize = realStat.call(fs, grow).size;
  fakeSize.set("growing.log", CAP); // 크기 확인 때는 딱 상한(통과)이라고 보고 — 실제 내용은 그보다 큼(확인 뒤 커진 상황)
  resetReads();
  const growAbs = fwd(grow);
  const ansGrow = `[g](${growAbs}:3) [g](${growAbs}:4)`;
  const mismG = CB.checkCitedEvidence(ansGrow, ws);
  const bnG = CB.citedResolvedBasenames(ansGrow, ws);
  const v1 = CC.fileView(grow);
  const ccG = CC.citationCheck({ findings: [{ file: growAbs, line: 3, detail: "`nothing`", id: "f-g" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: (raw) => raw });
  ck("실제 크기는 상한보다 크다(준비 확인)", realSize > CAP + 1024, String(realSize));
  ck("읽은 바이트는 호출마다 많아야 상한+1(통째로 읽지 않음)", readsOf("growing.log") >= 1 && bytesOf("growing.log") <= readsOf("growing.log") * (CAP + 1), `열기 ${readsOf("growing.log")} · 바이트 ${bytesOf("growing.log")}`);
  ck("판독 결과는 too-large(정상 줄 판독으로 넘어가지 않음)", v1.st === "too-large" && v1.size >= CAP + 1, JSON.stringify({ st: v1.st, size: v1.size }));
  ck("불일치로도 실재 인용으로도 세지 않음 · 지적 행 대조는 too-large", mismG.length === 0 && !bnG.has("growing.log") && ccG.items[0].kind === "too-large" && ccG.alerts.length === 0, JSON.stringify({ mismG, bn: [...bnG], kind: ccG.items[0].kind }));
  fakeSize.delete("growing.log");
  const direct = CC.readFileCapped(grow, 1000);
  ck("직접 판독도 상한 넘는 파일은 too-large", direct.st === "too-large" && direct.size === realSize, JSON.stringify(direct));
  const small = CC.readFileCapped(path.join(ws, "other.ts"), 1000);
  ck("상한 이하 파일은 내용 그대로", small.st === "ok" && small.text === realRead.call(fs, path.join(ws, "other.ts"), "utf8"), JSON.stringify(small).slice(0, 80));
  ck("없는 파일은 missing", CC.readFileCapped(path.join(ws, "nope.txt")).st === "missing" && CC.fileView(path.join(ws, "nope.txt")).st === "missing");
}

console.log("[2e] 흔적 검사 도중(검증 대화 기록을 찾는 사이) 상한을 넘은 파일 — 유효 인용과 '확인 못 함' 어느 쪽에서도 사라지지 않는다");
{
  const edge = path.join(ws, "edge.log");
  const row = "edge line 0123456789" + NL; // 21바이트
  const rowsN = Math.floor(CAP / 21);
  fs.writeFileSync(edge, row.repeat(rowsN) + "x".repeat(CAP - rowsN * 21), "utf8"); // 정확히 상한 크기(읽을 수 있음)
  const realReaddir = fs.readdirSync;
  let grew = false;
  fs.readdirSync = function (d, ...rest) { if (!grew && String(d).startsWith(SESS)) { grew = true; fakeSize.set("edge.log", CAP + 1); } return realReaddir.call(fs, d, ...rest); }; // 기록을 찾기 시작하는 순간 파일이 1바이트 커진 것으로
  let rEdge;
  try { rEdge = CB.citedFilesUnseenExact("근거 (edge.log:2)", ws, "aaaaaaaa-0001"); }
  finally { fs.readdirSync = realReaddir; fakeSize.delete("edge.log"); }
  const inUnseen = (rEdge.unseen || []).some((p) => path.basename(p) === "edge.log");
  const inBig = (rEdge.unverifiable || []).some((p) => path.basename(p) === "edge.log");
  ck("준비: 파일은 정확히 상한 크기 · 검사 도중 커진 것으로 바뀜", fs.statSync(edge).size === CAP && grew === true);
  ck("그 파일은 미확인(흔적 없음) 또는 확인 못 함 가운데 한 곳에 반드시 남는다", rEdge.checked === true && (inUnseen || inBig), JSON.stringify({ checked: rEdge.checked, unseen: (rEdge.unseen || []).map((p) => path.basename(p)), unverifiable: (rEdge.unverifiable || []).map((p) => path.basename(p)) }));
  ck("두 곳에 동시에 들어가지도 않는다", !(inUnseen && inBig));
  const sc = CB.citedScan(`(edge.log:2) ${bigCites} (small.ts:1)`, ws);
  ck("한 번 훑은 결과: 유효 인용과 확인 못 함이 겹치지 않는다", sc.unverifiable.length === 1 && [...sc.detail.keys()].every((k) => !sc.unverifiable.some((u) => u.file === k)) && [...sc.detail.keys()].map((k) => path.basename(k)).sort().join() === "edge.log,small.ts", JSON.stringify({ d: [...sc.detail.keys()].map((k) => path.basename(k)), u: sc.unverifiable.map((u) => path.basename(u.file)) }));
  // 한 번 훑는 도중(같은 파일의 첫 인용과 둘째 인용 사이)에 커진 경우 — 앞 인용에서 읽혔더라도 '확인 못 함'으로만 남는다(유효 인용에 남지 않음)
  growAfter.set("edge.log", { left: 2, size: CAP + 1 }); // 첫 인용의 조회 두 번(경로 풀기 · 판독)까지는 정상 크기
  let sc2;
  try { sc2 = CB.citedScan("(edge.log:2) 그리고 (edge.log:3)", ws); } finally { growAfter.delete("edge.log"); }
  ck("훑는 도중 커진 파일: 확인 못 함 1 · 유효 인용 0(겹치지 않음)", sc2.unverifiable.length === 1 && path.basename(sc2.unverifiable[0].file) === "edge.log" && sc2.detail.size === 0, JSON.stringify({ d: [...sc2.detail.keys()].map((k) => path.basename(k)), u: sc2.unverifiable.map((u) => path.basename(u.file)) }));
  try { fs.unlinkSync(edge); } catch { /* 임시 */ }
}

console.log("[3] 작은 파일 — 파일마다 한 번만 읽는다(인용 수·부르는 함수 수와 무관)");
const smallPath = fwd(path.join(ws, "small.ts"));
const manySmall = [1, 2, 3, 4, 5, 6].map((n) => `[s](${smallPath}:${n})`).join(" ") + ` [o](${fwd(path.join(ws, "other.ts"))}:1)`;
fs.appendFileSync(path.join(ws, "small.ts"), "alpha-seven" + NL); // 앞 단계가 남긴 기억을 무효로(크기 바뀜) — 여기서부터 새로 센다
resetReads();
CB.checkCitedEvidence(manySmall, ws);
CB.citedResolvedBasenames(manySmall, ws);
CB.citedResolvedBasenames(manySmall, ws);
CB.citedFilesUnseenExact(manySmall, ws, "aaaaaaaa-0001");
CB.citedFilesUnseen(manySmall, ws, "aaaaaaaa-0001");
ck("인용 6개 · 함수 다섯 번 호출에도 small.ts 통째 판독은 1번", readsOf("small.ts") === 1, "읽은 횟수 " + readsOf("small.ts"));
ck("other.ts 도 1번", readsOf("other.ts") === 1, "읽은 횟수 " + readsOf("other.ts"));
// 답 아래 정보 줄(안에서 지적 행 대조기가 같은 파일을 봄)과 지적 행 대조를 더 불러도 다시 읽지 않는다 — 두 쪽이 한 기억을 쓴다
CB.evidenceInfoLine(manySmall, ws, "aaaaaaaa-0001", [ws], "ko");
CC.citationCheck({ findings: [{ file: smallPath, line: 2, detail: "", id: "f-s" }], parsedOk: true, bodyText: manySmall, roots: [ws], resolvePath: (raw) => raw });
ck("정보 줄·지적 행 대조까지 거쳐도 small.ts · other.ts 판독은 여전히 1번", readsOf("small.ts") === 1 && readsOf("other.ts") === 1, `small ${readsOf("small.ts")} · other ${readsOf("other.ts")}`);
ck("줄 유효 인용 판정은 종전 그대로(두 파일 모두 수집)", (() => { const s = CB.citedResolvedBasenames(manySmall, ws); return s.has("small.ts") && s.has("other.ts") && s.size === 2; })());

console.log("[3b] 파일이 바뀌면 다시 읽는다(옛 내용으로 판정하지 않음)");
const beyond = `[s](${smallPath}:9)`; // 지금 8줄(7줄+끝 빈 줄) → 9번 줄은 없음
ck("바뀌기 전: 9번 줄은 없는 줄", CB.checkCitedEvidence(beyond, ws).length === 1);
fs.appendFileSync(path.join(ws, "small.ts"), "alpha-eight" + NL + "alpha-nine" + NL);
resetReads();
ck("바뀐 뒤: 9번 줄이 생겨 불일치 없음", CB.checkCitedEvidence(beyond, ws).length === 0);
ck("바뀐 뒤 다시 읽음(1번)", readsOf("small.ts") === 1, "읽은 횟수 " + readsOf("small.ts"));

console.log("[3c] 기억 칸은 경로가 아니라 파일 신원으로 가른다 — 표기가 달라도 같은 파일은 한 번 · 다른 파일은 따로");
{
  const one = path.join(ws, "Same-Name.js");
  fs.writeFileSync(one, "same-one" + NL + "same-two" + NL, "utf8");
  resetReads();
  const vAbs = CC.fileView(one);
  const vRel = CC.fileView(path.join(ws, ".", "sub", "..", "Same-Name.js")); // 같은 파일의 다른 표기
  ck("같은 파일을 다른 표기로 불러도 판독은 1번 · 같은 내용", readsOf("Same-Name.js") === 1 && vAbs === vRel && vAbs.lines[1] === "same-two", "읽은 횟수 " + readsOf("Same-Name.js"));
  if (process.platform === "win32") {
    const vCase = CC.fileView(path.join(ws, "same-name.JS")); // 대소문자를 구분하지 않는 폴더에서는 같은 파일(같은 신원)
    ck("Windows(대소문자 구분 안 하는 폴더): 대소문자만 다른 표기도 같은 파일 — 판독 여전히 1번", vCase === vAbs && readsOf("Same-Name.js") === 1 && readsOf("same-name.JS") === 0, `Same-Name.js ${readsOf("Same-Name.js")} · same-name.JS ${readsOf("same-name.JS")}`);
  }
  const two = path.join(ws, "Other-Name.js");
  fs.writeFileSync(two, "other-one" + NL, "utf8");
  ck("다른 파일은 다른 칸(내용이 섞이지 않음)", CC.fileView(two).lines[0] === "other-one" && CC.fileView(one).lines[0] === "same-one" && readsOf("Other-Name.js") === 1 && readsOf("Same-Name.js") === 1);
}

console.log("[3d] 경로를 본 뒤 여는 사이에 그 경로가 다른 파일을 가리키게 된 경우 — 다른 파일의 내용을 원래 파일의 것으로 다시 쓰지 않는다");
{
  const fileA = path.join(ws, "target-a.js"), fileP = path.join(ws, "link-like.js");
  fs.writeFileSync(fileA, "a-one" + NL + "a-two", "utf8"); // 2줄
  fs.writeFileSync(fileP, "b-one", "utf8");                // 1줄(여는 순간에는 이 내용 — 링크가 B 로 바뀐 뒤)
  statAs.set("link-like.js", fileA); // 경로 P 를 '볼 때'는 A(신원·크기·시각 모두 A) — '열 때'는 P 의 실제 내용(B)이 열린다
  let first;
  try { first = CC.fileView(fileP); } finally { statAs.delete("link-like.js"); }
  ck("그 순간 연 내용(B · 1줄)을 돌려준다", first.st === "ok" && first.lines.length === 1 && first.lines[0] === "b-one", JSON.stringify(first.lines));
  const direct = CC.fileView(fileA);
  ck("바로 뒤 A 를 직접 보면 A 의 내용(2줄) — B 의 내용을 A 의 것으로 다시 쓰지 않음", direct.st === "ok" && direct.lines.length === 2 && direct.lines[1] === "a-two", JSON.stringify(direct.lines));
  ck("A 의 2번 줄 인용은 불일치가 아니다", CB.checkCitedEvidence(`[a](${fwd(fileA)}:2)`, ws).length === 0);
}

console.log("[3e] 파일 번호가 끝자리만 다른 두 파일(보통 숫자로는 같은 값으로 읽힘) — 같은 크기·같은 시각이어도 서로의 내용을 다시 쓰지 않는다");
{
  const fileX = path.join(ws, "ino-x.js"), fileY = path.join(ws, "ino-y.js");
  fs.writeFileSync(fileX, "x1" + NL + "x2", "utf8"); // 5바이트 · 2줄
  fs.writeFileSync(fileY, "yyyyy", "utf8");           // 5바이트 · 1줄
  const T = 1700000000000000000n;
  fakeMeta.set("ino-x.js", { ino: 20547673300098656n, mtimeNs: T, ctimeNs: T });
  fakeMeta.set("ino-y.js", { ino: 20547673300098657n, mtimeNs: T, ctimeNs: T });
  let vy, vx;
  try {
    ck("준비: 두 번호는 보통 숫자로 바꾸면 같아진다", Number(20547673300098656n) === Number(20547673300098657n));
    statAs.set("ino-y.js", fileX);            // 경로 Y 를 볼 때는 X 로 보임(링크가 X 를 가리키던 순간) → 열면 Y 의 내용
    try { vy = CC.fileView(fileY); } finally { statAs.delete("ino-y.js"); }
    vx = CC.fileView(fileX);                   // 곧바로 X 를 직접 봄
  } finally { fakeMeta.delete("ino-x.js"); fakeMeta.delete("ino-y.js"); }
  ck("X 를 직접 보면 X 의 내용(2줄) — 번호가 반올림돼 Y 의 내용이 다시 쓰이지 않음", vy.st === "ok" && vy.lines[0] === "yyyyy" && vx.st === "ok" && vx.lines.length === 2 && vx.lines[1] === "x2", JSON.stringify({ y: vy.lines, x: vx.lines }));
}

console.log("[3f] 한 번 훑는 도중 같은 파일이 다른 내용으로 바뀐 경우 — 옛 판의 인용 줄을 쌓아 두지 않는다(가장 최근에 읽은 판만)");
{
  const verFile = path.join(ws, "ver.txt");
  fs.writeFileSync(verFile, "old-version-line" + NL, "utf8");
  onStat.set("ver.txt", (c) => { if (c === 3) fs.writeFileSync(verFile, "new-version-line-longer" + NL, "utf8"); }); // 둘째 인용을 보기 직전에 내용이 바뀜
  let sc;
  try { sc = CB.citedScan("(ver.txt:1) 다시 (ver.txt:1)", ws); } finally { onStat.delete("ver.txt"); statCount.delete("ver.txt"); }
  const ent = [...sc.detail.values()][0];
  ck("유효 인용 1개 파일 · 인용 줄은 새 판의 한 줄뿐(옛 판 줄이 함께 남지 않음)", sc.detail.size === 1 && ent && ent.snippets.length === 1 && ent.snippets[0] === "new-version-line-longer" && ent.lines[0] === "new-version-line-longer", JSON.stringify(ent && ent.snippets));
  const sc2 = CB.citedScan("(ver.txt:1) 다시 (ver.txt:1)", ws);
  ck("바뀌지 않는 동안에는 종전대로 한 줄(중복 없이)", [...sc2.detail.values()][0].snippets.join() === "new-version-line-longer");
}

console.log("[3g] 바뀌지 않은 파일은 기억에서 밀려났다 다시 읽혀도 앞서 모은 인용 줄을 잃지 않는다(같은 판은 같은 판)");
{
  const fills = [];
  const blockF = ("f".repeat(99) + NL).repeat(31000); // 약 3.1MB
  for (let i = 0; i < 11; i++) { const p = path.join(ws, `fill-${i}.txt`); fs.writeFileSync(p, blockF, "utf8"); fills.push(p); }
  const mid = fills.map((p) => `(${path.basename(p)}:1)`).join(" "); // 사이에 약 34MB 인용 — 기억 합계 상한을 넘겨 small.ts 가 밀려난다
  resetReads();
  const scE = CB.citedScan(`(small.ts:1) ${mid} (small.ts:2)`, ws);
  const entS = [...scE.detail.entries()].find(([k]) => path.basename(k) === "small.ts");
  ck("준비: small.ts 는 이 훑기 도중 기억에서 밀려나 다시 읽혔다(내용은 그대로)", readsOf("small.ts") >= 1 && fills.every((p) => readsOf(path.basename(p)) === 1), "읽은 횟수 " + readsOf("small.ts"));
  ck("그래도 앞 인용(1번 줄)과 뒤 인용(2번 줄)이 모두 남는다", !!entS && entS[1].snippets.includes("alpha-one") && entS[1].snippets.includes("alpha-two") && entS[1].snippets.length === 2, JSON.stringify(entS && entS[1].snippets));
  for (const p of fills) { try { fs.unlinkSync(p); } catch { /* 임시 */ } }
}

console.log("[3h] 훑는 도중 파일이 바뀌어 뒤 인용이 빈 줄·범위 밖이 된 경우 — 옛 판에서 뽑은 인용 줄이 남지 않는다");
{
  const sh = path.join(ws, "shrink.txt");
  fs.writeFileSync(sh, "keep-one" + NL + "gone-two" + NL, "utf8");
  onStat.set("shrink.txt", (c) => { if (c === 3) fs.writeFileSync(sh, "keep-one-only", "utf8"); }); // 둘째 인용을 보기 직전에 1줄로 줄어듦
  let scS;
  try { scS = CB.citedScan("(shrink.txt:2) 다시 (shrink.txt:2)", ws); } finally { onStat.delete("shrink.txt"); statCount.delete("shrink.txt"); }
  ck("줄어든 뒤의 2번 줄 인용은 범위 밖 → 옛 판의 'gone-two'가 근거로 남지 않는다(유효 인용 0)", scS.detail.size === 0, JSON.stringify([...scS.detail.values()].map((v) => v.snippets)));
  const em = path.join(ws, "emptied.txt");
  fs.writeFileSync(em, "only-original" + NL, "utf8");
  onStat.set("emptied.txt", (c) => { if (c === 3) fs.writeFileSync(em, "", "utf8"); }); // 둘째 인용을 보기 직전에 비워짐
  let scM;
  try { scM = CB.citedScan("(emptied.txt:1) 다시 (emptied.txt:1)", ws); } finally { onStat.delete("emptied.txt"); statCount.delete("emptied.txt"); }
  ck("비워진 뒤의 1번 줄 인용은 빈 줄 → 옛 판의 'only-original'이 남지 않는다(유효 인용 0)", scM.detail.size === 0, JSON.stringify([...scM.detail.values()].map((v) => v.snippets)));
}

console.log("[3i] 읽는 도중 내용이 바뀐 파일 — 앞뒤 판이 섞인 내용을 쓰지 않고 다시 읽는다");
{
  const torn = path.join(ws, "torn.txt");
  fs.writeFileSync(torn, "AAAA", "utf8");
  let fired = false;
  onRead.set("torn.txt", () => { if (!fired) { fired = true; fs.writeFileSync(torn, "BBBB" + NL + "CCCC", "utf8"); } }); // 첫 조각을 읽은 직후 다른 내용으로 저장됨
  let vt;
  try { vt = CC.fileView(torn); } finally { onRead.delete("torn.txt"); }
  ck("돌려준 내용은 한 판과 일치한다(새 판 두 줄) — 'AAAA'와 'CCCC'가 섞이지 않음", fired && vt.st === "ok" && vt.lines.join("|") === "BBBB|CCCC", JSON.stringify(vt.lines));
  const churn = path.join(ws, "churn.txt");
  fs.writeFileSync(churn, "v0", "utf8");
  let n = 0;
  resetReads();
  const churnOnce = () => { if (n >= readsOf("churn.txt")) return; n++; fs.writeFileSync(churn, "v" + (n % 10), "utf8"); }; // 열 때마다 첫 읽기 직후 다른 내용(같은 길이)으로 저장됨 — 읽을 때마다 바뀌는 파일
  onRead.set("churn.txt", churnOnce);
  let vc;
  try { vc = CC.fileView(churn); } finally { onRead.delete("churn.txt"); }
  ck("읽는 동안 계속 바뀌는 파일은 unstable(섞인 내용으로 판정하지 않음 · '없는 파일'과 구분)", vc.st === "unstable", JSON.stringify({ st: vc.st, lines: vc.lines }));
  // 지적 행 대조에서도 '파일 없음' 경보가 아니라 확인 못 함 — 앞 경보를 '깨끗함'으로 풀지도 않는다
  onRead.set("churn.txt", churnOnce);
  let ccU;
  try { ccU = CC.citationCheck({ findings: [{ file: fwd(churn), line: 1, detail: "`anything`", id: "f-u" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: (raw) => raw }); } finally { onRead.delete("churn.txt"); }
  ck("지적 행 대조: unstable · 경보 0(파일 없음으로 알리지 않음)", ccU.items[0].kind === "unstable" && ccU.alerts.length === 0, JSON.stringify(ccU.items.map((i) => i.kind)));
  ck("정보 줄에 '확인 못 함(읽는 동안 계속 바뀜) 1' · 앞 경보는 풀리지 않음", CC.summaryLine(ccU, false).includes("확인 못 함(읽는 동안 계속 바뀜) 1") && CC.summaryLine(ccU, true).includes("not checked (file kept changing while read) 1") && CC.resolvedByNext({ items: [] }, ccU) === null, CC.summaryLine(ccU, false));
  ck("정말 없는 파일은 종전대로 file-missing(경보)", (() => { const r = CC.citationCheck({ findings: [{ file: fwd(path.join(ws, "really-gone.js")), line: 1, detail: "`x`", id: "f-m" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: (raw) => raw }); return r.items[0].kind === "file-missing" && r.alerts.length === 1; })());
  ck("그런 파일의 인용은 불일치로도 유효 인용으로도 세지 않는다", (() => { onRead.set("churn.txt", churnOnce); try { return CB.checkCitedEvidence("(churn.txt:9)", ws).length === 0 && CB.citedScan("(churn.txt:1)", ws).detail.size === 0; } finally { onRead.delete("churn.txt"); } })());
}

// [2026-12-19] Windows 는 저장 시각을 짧은 계단으로만 적어 같은 길이로 그 안에 다시 저장되면 크기·시각이 그대로다(Windows CI 의 [3i] 실패 원인).
// 아래는 시각을 일부러 똑같이 보이게 만들어, 판(크기·시각)이 아니라 내용으로 바뀜을 알아보는지를 어느 OS 에서든 같은 결과로 본다.
console.log("[3i-2] 같은 길이로 같은 시각 안에 다시 저장된 파일 — 크기·시각이 그대로여도 내용으로 알아본다");
{
  const T2 = 1800000000000000000n;
  const sameTick = (name, ino) => fakeMeta.set(name, { ino, mtimeNs: T2, ctimeNs: T2 });
  {
    const f = path.join(ws, "tick-once.txt");
    fs.writeFileSync(f, "t0", "utf8"); sameTick("tick-once.txt", 30000000000000001n);
    let once = false;
    onRead.set("tick-once.txt", () => { if (!once) { once = true; fs.writeFileSync(f, "t1", "utf8"); } }); // 첫 읽기 직후 같은 길이로 한 번 다시 저장
    let r;
    try { r = CC.readFileCapped(f); } finally { onRead.delete("tick-once.txt"); fakeMeta.delete("tick-once.txt"); }
    ck("시각이 같아 보여도 읽는 사이 바뀐 것을 알아보고 다시 읽어 새 판('t1')을 돌려준다", once && r.st === "ok" && r.text === "t1", JSON.stringify(r));
  }
  {
    const f = path.join(ws, "tick-churn.txt");
    fs.writeFileSync(f, "c0", "utf8"); sameTick("tick-churn.txt", 30000000000000002n);
    let k = 0;
    resetReads();
    onRead.set("tick-churn.txt", () => { if (k >= readsOf("tick-churn.txt")) return; k++; fs.writeFileSync(f, "c" + (k % 10), "utf8"); }); // 열 때마다 한 번 같은 길이로 다시 저장
    let r;
    try { r = CC.readFileCapped(f); } finally { onRead.delete("tick-churn.txt"); fakeMeta.delete("tick-churn.txt"); }
    ck("열 때마다 같은 길이로 바뀌면(시각은 같아 보임) 세 번 모두 알아보고 unstable", r.st === "unstable" && k >= 3, JSON.stringify({ st: r.st, k }));
  }
  {
    const f = path.join(ws, "tick-memo.txt");
    fs.writeFileSync(f, "m0", "utf8"); sameTick("tick-memo.txt", 30000000000000003n);
    let once = false;
    onRead.set("tick-memo.txt", () => { if (!once) { once = true; fs.writeFileSync(f, "m1", "utf8"); } });
    let a, b, n1, n2;
    try { a = CC.fileView(f); n1 = readsOf("tick-memo.txt"); b = CC.fileView(f); n2 = readsOf("tick-memo.txt"); } finally { onRead.delete("tick-memo.txt"); fakeMeta.delete("tick-memo.txt"); }
    ck("기억에는 바뀐 뒤의 판('m1')이 들어가고, 그 뒤로는 다시 열지 않는다(파일마다 한 번만 읽기 유지)", once && a.st === "ok" && a.lines[0] === "m1" && b === a && n2 === n1, JSON.stringify({ a: a && a.lines, n1, n2 }));
  }
  {
    const f = path.join(ws, "same-len.js");
    fs.writeFileSync(f, "const oldName = 1;" + NL, "utf8"); sameTick("same-len.js", 30000000000000004n);
    let once = false;
    onRead.set("same-len.js", () => { if (!once) { once = true; fs.writeFileSync(f, "const newName = 1;" + NL, "utf8"); } }); // 같은 길이의 다른 내용
    let r;
    try { r = CC.citationCheck({ findings: [{ file: fwd(f), line: 1, detail: "`newName` 정의", id: "f-sl" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: (raw) => raw }); } finally { onRead.delete("same-len.js"); fakeMeta.delete("same-len.js"); }
    ck("지적 행 대조: 바뀐 뒤 내용으로 맞춰 보아 거짓 경보가 없다(같은 길이 다시 저장)", once && r.items[0].kind === "ok" && r.alerts.length === 0, JSON.stringify(r.items.map((i) => i.kind)));
  }
}

console.log("[3j] 이름이 결과 키로 접히면 같아지는 서로 다른 두 파일(작은 파일 · 큰 파일) — 큰 파일이 작은 파일의 유효 인용을 지우지 않는다");
{
  const smallK = path.join(ws, "kelvin-k.txt");
  const bigK = path.join(ws, "kelvin-K.txt"); // 켈빈 기호 — 소문자로 바꾸면 k 가 되지만 다른 이름(다른 파일)
  fs.writeFileSync(smallK, "small-kelvin-line" + NL, "utf8");
  { const fdK = realOpen.call(fs, bigK, "w"); let w = 0; const pc = "큰 켈빈 줄 ".repeat(40) + NL; const pb = Buffer.byteLength(pc, "utf8"); while (w <= CAP + 1024) { fs.writeSync(fdK, pc); w += pb; } realClose.call(fs, fdK); }
  const scK = CB.citedScan(`(kelvin-k.txt:1) 그리고 (kelvin-K.txt:1) 또 (kelvin-K.txt:2)`, ws);
  const keys = [...scK.detail.keys()].map((k) => path.basename(k));
  ck("작은 파일의 유효 인용은 그대로 남는다", scK.detail.size === 1 && keys[0] === "kelvin-k.txt" && [...scK.detail.values()][0].snippets[0] === "small-kelvin-line", JSON.stringify(keys));
  ck("확인 못 함에는 큰 파일이 자기 이름으로 한 번(작은 파일 이름이 아님)", scK.unverifiable.length === 1 && path.basename(scK.unverifiable[0].file) === "kelvin-K.txt" && scK.unverifiable[0].size > CAP, JSON.stringify(scK.unverifiable.map((u) => path.basename(u.file))));
  try { fs.unlinkSync(bigK); } catch { /* 임시 */ }
}

console.log("[3k] 크기를 확인한 직후 지워진 큰 파일 — '확인 못 함'에서 빠지지 않는다");
{
  const van = path.join(ws, "vanish.out");
  { const fdV = realOpen.call(fs, van, "w"); let w = 0; const pc = "곧 지워질 출력 줄 ".repeat(30) + NL; const pb = Buffer.byteLength(pc, "utf8"); while (w <= CAP + 1024) { fs.writeSync(fdV, pc); w += pb; } realClose.call(fs, fdV); }
  afterStat.set("vanish.out", (c) => { if (c === 2) { try { fs.unlinkSync(van); } catch { /* 이미 없음 */ } } }); // 경로 풀기(1번째) 뒤 크기를 본(2번째) 직후 정리로 지워짐
  let rV;
  try { rV = CB.citedFilesUnseenExact("근거 (vanish.out:5)", ws, "aaaaaaaa-0001"); } finally { afterStat.delete("vanish.out"); statCount.delete("vanish.out"); }
  ck("준비: 파일은 실제로 지워졌다", !fs.existsSync(van));
  ck("그래도 확인 못 함 1건으로 남는다(이름 그대로)", rV.checked === true && rV.unverifiable.length === 1 && path.basename(rV.unverifiable[0]) === "vanish.out", JSON.stringify(rV));
}

console.log("[4] 보통 파일의 '없는 줄' 인용은 종전대로 잡는다(무회귀)");
const m4 = CB.checkCitedEvidence(`[o](${fwd(path.join(ws, "other.ts"))}:50)`, ws);
ck("other.ts:50 = 불일치 1건", m4.length === 1 && /other\.ts:50/.test(m4[0]), JSON.stringify(m4));

console.log("[5] 지적 행 대조(citation-check) — 큰 파일은 '확인 못 함' · 경보 아님 · 파일마다 한 번");
fs.writeFileSync(path.join(ws, "mid.js"), Array.from({ length: 200 }, (_, i) => `const value${i} = compute(${i});`).join(NL) + NL, "utf8");
const midAbs = fwd(path.join(ws, "mid.js"));
const resolve = (raw) => { const p = path.isAbsolute(raw) ? raw : path.join(ws, raw); return fs.existsSync(p) ? p : null; };
const ccBig = CC.citationCheck({ findings: [{ file: midAbs, line: 10, detail: "`value9` 정의", id: "f-1" }, { file: midAbs, line: null, detail: "", id: "f-2" }], parsedOk: true, bodyText: `[m](${midAbs}:5)`, roots: [ws], resolvePath: resolve, maxBytes: 1000 });
ck("줄이 있는 지적 행 = too-large(경보 아님)", ccBig.items[0].kind === "too-large" && ccBig.alerts.length === 0, JSON.stringify(ccBig.items.map((i) => i.kind)));
ck("줄이 없는 지적 행 = no-location(실존만 확인 — 종전과 같음)", ccBig.items[1].kind === "no-location");
ck("본문 링크도 too-large", ccBig.items[2].kind === "too-large");
ck("정보 줄에 '확인 못 함(파일이 큼) 2'", CC.summaryLine(ccBig, false).includes("확인 못 함(파일이 큼) 2") && CC.summaryLine(ccBig, true).includes("not checked (file too large) 2"), CC.summaryLine(ccBig, false));
{
  // 앞서 남은 불일치 경보는 '이번 답의 지적이 모두 대조됐고 불일치가 없을 때'만 풀린다 — 확인 못 한 지적이 있으면 풀지 않는다
  const prevAlert = { items: [] }; // 계보 없는 옛 경보(재대조 깨끗함으로만 풀림)
  const cleanSmall = CC.citationCheck({ findings: [{ file: midAbs, line: 10, detail: "`value9` 정의", id: "f-1" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: resolve });
  const cleanButBig = CC.citationCheck({ findings: [{ file: midAbs, line: 10, detail: "`value9` 정의", id: "f-1" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: resolve, maxBytes: 1000 });
  const bigLinkOnly = CC.citationCheck({ findings: [], parsedOk: true, bodyText: `[m](${midAbs}:5)`, roots: [ws], resolvePath: resolve, maxBytes: 1000 });
  ck("모두 대조되고 불일치 0 → 앞 경보가 풀림(종전과 같음)", CC.resolvedByNext(prevAlert, cleanSmall) === "recheck-clean");
  ck("지적 행이 큰 파일이라 확인 못 함 → 불일치 0 이어도 앞 경보를 풀지 않음", cleanButBig.alerts.length === 0 && CC.resolvedByNext(prevAlert, cleanButBig) === null);
  ck("본문 링크만 큰 파일인 것은 지적 행 대조와 무관 → 종전대로 풀림", CC.resolvedByNext(prevAlert, bigLinkOnly) === "recheck-clean");
}
fs.appendFileSync(path.join(ws, "mid.js"), "// 끝 줄" + NL); // 앞 단계가 남긴 기억을 무효로(크기 바뀜) — 여기서부터 새로 센다
resetReads();
const ccOk = CC.citationCheck({ findings: [{ file: midAbs, line: 10, detail: "`value9` 정의", id: "f-1" }, { file: midAbs, line: 11, detail: "`value10` 정의", id: "f-3" }, { file: midAbs, line: 500, detail: "`nope`", id: "f-4" }], parsedOk: true, bodyText: `[m](${midAbs}:5) [m](${midAbs}:6)`, roots: [ws], resolvePath: resolve });
ck("보통 크기 파일은 종전 판정 그대로(일치 2 · 줄 범위 밖 1 = 경보 1)", ccOk.items[0].kind === "ok" && ccOk.items[1].kind === "ok" && ccOk.items[2].kind === "line-out-of-range" && ccOk.alerts.length === 1, JSON.stringify(ccOk.items.map((i) => i.kind)));
ck("같은 파일을 가리키는 지적 3개·링크 2개에도 통째 판독은 1번", readsOf("mid.js") === 1, "읽은 횟수 " + readsOf("mid.js"));
{
  // 한 번의 대조 안에서 두 지적 행 사이에 파일이 바뀌면(줄이 늘면) 뒤 행은 새 내용으로 판정한다 — 옛 기억으로 '없는 줄'이라 하지 않는다
  const live = path.join(ws, "live.js");
  fs.writeFileSync(live, "const first = 1;" + NL, "utf8"); // 2줄(끝 빈 줄 포함) — 3번 줄은 아직 없음
  const liveAbs = fwd(live);
  let calls = 0;
  const resolveGrow = (raw) => { calls++; if (calls === 2) fs.appendFileSync(live, "const second = 2;" + NL + "const third = 3;" + NL); return raw; };
  const ccLive = CC.citationCheck({ findings: [{ file: liveAbs, line: 1, detail: "`first` 정의", id: "f-a" }, { file: liveAbs, line: 3, detail: "`third` 정의", id: "f-b" }], parsedOk: true, bodyText: "", roots: [ws], resolvePath: resolveGrow });
  ck("앞 행은 바뀌기 전 내용으로 일치 · 뒤 행은 바뀐 내용으로 일치(줄 범위 밖 아님)", ccLive.items[0].kind === "ok" && ccLive.items[1].kind === "ok" && ccLive.alerts.length === 0, JSON.stringify(ccLive.items.map((i) => i.kind)));
}
{
  // 기억 합계 상한 — 한없이 붙들지 않는다(넘으면 오래 안 쓴 것부터 버림). 버린 뒤에도 판정은 맞다.
  const names = [];
  const block3 = ("x".repeat(99) + NL).repeat(31000); // 약 3.1MB
  for (let i = 0; i < 12; i++) { const p = path.join(ws, `bulk-${i}.txt`); fs.writeFileSync(p, block3, "utf8"); names.push(p); }
  resetReads();
  for (const p of names.slice(0, 10)) CC.fileView(p); // 10개(약 31MB) — 합계 상한 안
  CC.fileView(names[0]);                               // 0번을 다시 씀(방금 쓴 것으로)
  CC.fileView(names[10]); CC.fileView(names[11]);      // 두 개 더 → 합계 상한을 넘어 오래 안 쓴 것부터 밀려남(1번·2번…)
  ck("합계 상한 안에서는 다시 읽지 않는다(여기까지 모든 파일 1번씩)", names.every((p) => readsOf(path.basename(p)) === 1), names.map((p) => readsOf(path.basename(p))).join(","));
  const again0 = CC.fileView(names[0]);
  const again1 = CC.fileView(names[1]);
  const againLast = CC.fileView(names[11]);
  ck("상한을 넘기면 오래 안 쓴 파일(1번)은 밀려나 다시 읽고(2번) · 방금 쓴 0번과 마지막 파일은 다시 읽지 않는다(1번)", readsOf("bulk-1.txt") === 2 && readsOf("bulk-0.txt") === 1 && readsOf("bulk-11.txt") === 1, `bulk-0 ${readsOf("bulk-0.txt")} · bulk-1 ${readsOf("bulk-1.txt")} · bulk-11 ${readsOf("bulk-11.txt")}`);
  ck("밀려났다 다시 읽은 파일도 내용·판정은 그대로", again0.st === "ok" && again1.st === "ok" && againLast.st === "ok" && again1.lines.length === 31001 && again1.lines[0].length === 99);
  ck("기억 합계 상한 값은 판독 상한의 8배", CC.FILE_MEMO_MAX_BYTES === 8 * CAP);
  for (const p of names) { try { fs.unlinkSync(p); } catch { /* 임시 */ } }
}

console.log("[6] 사고 재현 — 큰 파일을 12번 인용한 답을 작은 메모리 한도에서 검사해도 죽지 않는다");
{
  const huge = path.join(ws, "huge-transcript.jsonl");
  const fd = fs.openSync(huge, "w");
  const chunk = ("{\"type\":\"assistant\",\"text\":\"" + "가나다라마바사".repeat(40) + "\"}" + NL).repeat(4000);
  const chunkBytes = Buffer.byteLength(chunk, "utf8");
  let written = 0;
  while (written < 96 * 1024 * 1024) { fs.writeSync(fd, chunk); written += chunkBytes; }
  fs.closeSync(fd);
  const child = [
    "const CB = require(process.argv[1]);",
    "const big = process.argv[2].replace(/\\\\/g, '/');",
    "const ans = Array.from({ length: 12 }, (_, i) => '[t](' + big + ':' + (500 + i * 13) + ')').join(' ');",
    "const ws = process.argv[3];",
    "const a = CB.checkCitedEvidence(ans, ws).length;",
    "let n = 0; for (let k = 0; k < 5; k++) n += CB.citedResolvedBasenames(ans, ws).size;",
    "const u = CB.citedUnverifiable(ans, ws).length;",
    "process.stdout.write(JSON.stringify({ a, n, u }));",
  ].join(NL);
  const env = Object.assign({}, process.env, { NODE_OPTIONS: "" });
  const r = cp.spawnSync(process.execPath, ["--max-old-space-size=160", "-e", child, BRIDGE, huge, ws], { encoding: "utf8", env, timeout: 120000, windowsHide: true });
  let out = null; try { out = JSON.parse(r.stdout); } catch { out = null; }
  ck("자식 실행이 정상 종료(메모리 한도 160MB · 96MB 파일 12번 인용)", r.status === 0, "종료 코드 " + r.status + " · " + String(r.stderr || "").split(NL).filter((l) => /FATAL|heap/i.test(l)).slice(0, 1).join(""));
  ck("결과: 불일치 0 · 유효 인용 집합 0 · 확인 못 함 1", !!out && out.a === 0 && out.n === 0 && out.u === 1, r.stdout);
  try { fs.unlinkSync(huge); } catch { /* 임시 파일 */ }
}

console.log("[7] 인용 판독 파일(citation-check.js)이 빠진 낡은 배포 — 프로그램은 뜨고, 인용 파일은 '못 읽음'으로 둔다(상한 없는 통째 읽기로 돌아가지 않음)");
{
  const stale = fs.mkdtempSync(path.join(os.tmpdir(), "cite_stale_"));
  fs.mkdirSync(path.join(stale, "bridge"), { recursive: true });
  for (const f of ["contract-lib.js", "codex-bridge.js", "scope-package.js", "scope-package-core.js", "scope-ledger-core.js", "ledger-events-core.js"]) fs.copyFileSync(path.join(__dirname, "..", "bridge", f), path.join(stale, "bridge", f));
  const child = [
    "const CB = require(process.argv[1]);",
    "const ws = process.argv[2];",
    "const a = CB.checkCitedEvidence('(small.ts:999)', ws).length;",
    "const n = CB.citedResolvedBasenames('(small.ts:1)', ws).size;",
    "const s = CB.citedScan('(small.ts:1) (big-log.jsonl:5)', ws);",
    "process.stdout.write(JSON.stringify({ a, n, d: s.detail.size, u: s.unverifiable.length }));",
  ].join(NL);
  const r = cp.spawnSync(process.execPath, ["-e", child, path.join(stale, "bridge", "codex-bridge.js"), ws], { encoding: "utf8", env: Object.assign({}, process.env, { NODE_OPTIONS: "", CODEX_BRIDGE_HOME: home, CODEX_HOME: home }), timeout: 60000, windowsHide: true });
  let out = null; try { out = JSON.parse(String(r.stdout || "").trim().split(/\r?\n/).pop()); } catch { out = null; }
  ck("판독 파일이 없어도 프로그램은 뜬다", r.status === 0 && !!out, "종료 코드 " + r.status + " · " + String(r.stderr || "").split(NL).filter((l) => /Error|Cannot find/.test(l)).slice(0, 1).join(""));
  ck("인용 파일은 모두 '못 읽음' — 불일치 0 · 유효 인용 0 · 확인 못 함 0", !!out && out.a === 0 && out.n === 0 && out.d === 0 && out.u === 0, String(r.stdout || ""));
}

fs.readFileSync = realRead; fs.openSync = realOpen; fs.readSync = realReadSync; fs.closeSync = realClose; fs.statSync = realStat; fs.fstatSync = realFstat;
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
if (fail) process.exit(1);
