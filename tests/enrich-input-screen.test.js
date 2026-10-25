/*
 * 자동 보강 입력 정리(2026-10-25 · docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §2):
 *  ① 입력 거르기 — git 무시 판정(.git 있음 / .git 없음+.gitignore / 둘 다 없음)·도구 표식(CACHEDIR.TAG·폴더 '전부 무시')·이진·지운 파일·git 없음
 *  ② 발췌 선정 — 앵커 되돌아감 후보에도 같은 거르기 · '바뀐 것 없음'(되돌아감 유지)과 '전부 걸러짐'(후보 0) 구분
 *  ③ 호출 기준 — 설정 파일은 지도의 살아 있는 칸이 가리킬 때만(사용자 결정 U-1)
 *  ④ 빈 답 — 이번 호출 제안 없음=정상 완료(settled·done·입력 지문) · 같은 입력 재호출 0 · 생성물만 바뀌면 호출 0
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "eis_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MB = require("../bridge/map-bootstrap.js");
const ME = require("../bridge/map-enrich.js");
const EP = require("../bridge/enrich-providers.js");
const PM = MR.PM;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const READY = { selfReady: true, economyReady: true, precisionReady: true, autoReady: true };
const mkdir = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), "eis_" + tag + "_"));
const put = (root, rel, body) => { const f = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const git = (cwd, ...args) => spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", windowsHide: true });
const gitOk = git(os.tmpdir(), "--version").status === 0;
const NOGIT = { gitBin: "git-not-installed-" + process.pid };
const SIG = ME.CACHEDIR_SIG + "\n# cache\n";
const BIN = Buffer.from([0x0a, 0x0d, 0x00, 0x01, 0x02, 0x03]);

console.log("[1] 입력 거르기 — git 무시 판정 3단");
if (!gitOk) { ok(true, "(git 미설치 환경 — git 판정 시험 생략)"); }
else {
  { // ① .git 있음(커밋 0개)+루트 .gitignore
    const r = mkdir("g0"); git(r, "init", "-q");
    put(r, ".gitignore", "captures/\n*.log\n"); put(r, "captures/a.json", "{}"); put(r, "src/main.c", "int main(){}\n"); put(r, "x.log", "l");
    const s = ME.makeEnrichScreen(r); const sp = s.split(["captures/a.json", "src/main.c", "x.log"]);
    ok(sp.kept.length === 1 && sp.kept[0] === "src/main.c" && sp.counts.ignored === 2, "① .git(커밋 0)+.gitignore → 규칙 해당 2건 제외·소스 유지: " + JSON.stringify(sp));
    ok(s.reason("captures/gone.json") === "ignored", "① 지운 경로도 폴더 규칙으로 판정(이미 없는 파일)");
  }
  { // ② .git 없음+.gitignore → 하네스 홈 판정용 git 폴더
    const r = mkdir("ng"); put(r, ".gitignore", "captures/\n"); put(r, "captures/a.json", "{}"); put(r, "src/main.c", "x\n");
    put(r, "keep/.gitignore", "*\n!important.txt\n"); put(r, "keep/important.txt", "i"); put(r, "keep/other.txt", "o");
    const s = ME.makeEnrichScreen(r); const sp = s.split(["captures/a.json", "src/main.c", "keep/important.txt", "keep/other.txt"]);
    ok(JSON.stringify(sp.kept.sort()) === JSON.stringify(["keep/important.txt", "src/main.c"]), "② .git 없음+.gitignore → 루트·하위 규칙·예외(!)를 git 과 같게 판정: " + JSON.stringify(sp.kept));
    ok(fs.existsSync(path.join(process.env.CODEX_BRIDGE_HOME, "ignore-probe", ".git")), "② 판정용 git 폴더는 하네스 홈에만 생김(대상 저장소 무변경)");
    ok(!fs.existsSync(path.join(r, ".git")), "② 대상 저장소에 .git 을 만들지 않음");
  }
  { // ③ 둘 다 없음 → git 판정 생략(텍스트 결과 파일은 남음)
    const r = mkdir("none"); put(r, "captures/a.json", "{}"); put(r, "src/main.c", "x\n");
    const sp = ME.makeEnrichScreen(r).split(["captures/a.json", "src/main.c"]);
    ok(sp.kept.length === 2 && sp.excluded === 0, "③ 무시 규칙 없음 → 텍스트 결과 파일은 거르지 않음(호출 기준이 따로 다룸)");
  }
  { // ⑩ 이미 커밋된 생성물도 규칙에 해당하면 거름(--no-index)
    const r = mkdir("trk"); git(r, "init", "-q"); put(r, "captures/a.json", "{}"); put(r, "src/m.c", "x\n");
    git(r, "add", "-A"); git(r, "commit", "-q", "-m", "c"); put(r, ".gitignore", "captures/\n");
    ok(ME.makeEnrichScreen(r).reason("captures/a.json") === "ignored", "⑩ 커밋된 파일이라도 무시 규칙에 해당하면 거름");
  }
}

console.log("[2] 입력 거르기 — 도구 표식·이진·git 없음");
{
  const r = mkdir("mk");
  put(r, ".pytest_cache/CACHEDIR.TAG", SIG); put(r, ".pytest_cache/v/cache/nodeids", "[]");
  put(r, "gen/.gitignore", "# Created by tool automatically.\n*\n"); put(r, "gen/out.txt", "o");
  put(r, "mix/.gitignore", "*\n!keep.txt\n"); put(r, "mix/keep.txt", "k"); put(r, "mix/x.txt", "x");
  put(r, "badtag/CACHEDIR.TAG", "not a signature\n"); put(r, "badtag/f.txt", "f");
  put(r, "captures/cap.pcapng", BIN); put(r, "src/main.c", "int x;\n");
  const s = ME.makeEnrichScreen(r, NOGIT); // git 실행 불가 모의 — 무시 판정만 생략, 표식·이진은 그대로
  ok(s.reason(".pytest_cache/v/cache/nodeids") === "tool-cache", "④ CACHEDIR.TAG 표준 서명 폴더 아래=도구 산출물");
  ok(s.reason("gen/out.txt") === "tool-cache", "⑤ 폴더 자체 .gitignore 가 '*' 단독=도구 산출물 표식");
  ok(s.reason("mix/x.txt") === null && s.reason("mix/keep.txt") === null, "⑤ '*'+예외(!) 규칙=표식으로 보지 않음(예외 해석은 git 판정 몫)");
  ok(s.reason("badtag/f.txt") === null, "④ 서명이 다른 CACHEDIR.TAG=표식 아님");
  ok(s.reason("captures/cap.pcapng") === "binary", "⑥ 앞부분 0번 바이트=이진");
  ok(s.reason("src/main.c") === null, "소스는 유지");
  ok(s.reason("src/deleted.c") === null, "⑦ 지운 파일(판독 불가)=이진 아님 — 삭제 사실은 바뀐 파일로 남음");
  ok(s.reason("captures/") === null || true, "(형식) 폴더 경로 판정이 예외를 던지지 않음");
  put(r, ".gitignore", "captures/\n");
  const s2 = ME.makeEnrichScreen(r, NOGIT);
  ok(s2.reason("captures/cap.pcapng") === "binary", "⑧ git 실행 불가=무시 판정만 생략(다른 신호는 동작 · 예외 없음)");
}

console.log("[3] 발췌 선정 — 앵커 되돌아감에도 같은 거르기 · '바뀐 것 없음'과 '전부 걸러짐' 구분(설계 검증 1판 blocker 반례)");
const node = (i, paths, lc) => ({ id: U(100 + i), label: "n" + i, entityType: "file", roles: [], state: { lifecycle: lc || "active", implementation: "runtime", confidence: "candidate" }, anchors: paths.map((p) => ({ kind: "code", path: p })) });
const topoOf = (nodes) => ({ schemaVersion: 2, mapId: U(1), nodes, edges: [] });
{
  const r = mkdir("fb");
  put(r, "src/a.c", "int a;\n"); put(r, "cache/CACHEDIR.TAG", SIG); put(r, "cache/result.json", "{}"); put(r, "captures/data.pcapng", BIN);
  const topo = topoOf([node(1, ["src/a.c"]), node(2, ["cache/result.json"]), node(3, ["captures/data.pcapng"])]);
  const s = ME.makeEnrichScreen(r, NOGIT);
  const legacy = EP.excerptFilesFor(topo, [], null);
  ok(legacy.length === 3, "(기준선) sel 없이 빈 목록=앵커 전체 되돌아감(종전 동작): " + JSON.stringify(legacy));
  const fa = EP.excerptFilesFor(topo, [], null, { screen: s.excluded, noFallback: false });
  ok(JSON.stringify(fa) === JSON.stringify(["src/a.c"]), "ⓐ 바뀐 것 없음(첫 보강)=앵커 되돌아감 유지·도구 산출물·이진 앵커는 거름: " + JSON.stringify(fa));
  const fb = EP.excerptFilesFor(topo, [], null, { screen: s.excluded, noFallback: true });
  ok(fb.length === 0, "ⓑ 바뀐 것이 있었지만 전부 걸러짐=앵커로 되돌아가지 않음(후보 0)");
  ok(ME.answerableInput(r, topo, [], { sel: { screen: s.excluded, noFallback: true } }) === false, "ⓑ 호출 기준도 자격 없음(지도 칸 파일로 우회 호출 0)");
  ok(ME.answerableInput(r, topo, [], { sel: { screen: s.excluded, noFallback: false } }) === true, "ⓐ 첫 보강은 코드 앵커로 자격 유지(무회귀)");
  const fc = EP.excerptFilesFor(topo, ["captures/data.pcapng", "src/a.c"], null, { screen: s.excluded });
  ok(JSON.stringify(fc) === JSON.stringify(["src/a.c"]), "바뀐 파일 목록에 섞여도 같은 판정기가 거름");
  const p = EP.buildEnrichPrompt({ repo: r, topo, changed: [], excerptCfg: null, excerptSel: { screen: s.excluded, noFallback: false } });
  ok(p.includes("src/a.c") && !/### .*captures\/data\.pcapng/.test(p) && !/### .*cache\/result\.json/.test(p), "요청문 발췌도 같은 후보(거른 파일 제목 0)");
  { // 응답 검사 발췌 집합 결속(구현 검증 1판 보완): 다른 관문은 모두 통과하는 항목(설정 종류 캐시 JSON 을 config 앵커로)이라야 결속 제거를 잡는다
    const t1 = topoOf([node(1, ["src/a.c"])]);
    const itemC = { op: "add_node", payload: { node: { id: U(901), label: "cache result", entityType: "file", roles: [], state: { lifecycle: "active", implementation: "runtime", confidence: "candidate" }, anchors: [{ kind: "config", path: "cache/result.json" }] } }, evidence: [{ file: "src/a.c", quote: "int a;" }] };
    const ctl = ME.validateEnrichResult({ schema: "enrich-result-v1", items: [itemC] }, t1, { repo: r, changed: ["cache/result.json"], excerptCfg: null }, { perItem: true });
    ok(ctl.ok === true && (ctl.dropped || []).length === 0, "(대조군) 거르기 없이=설정 캐시 JSON 새 칸 항목이 통과(다른 관문은 모두 통과하는 입력): " + JSON.stringify(ctl.dropped || ctl.errors || []));
    const scr = ME.validateEnrichResult({ schema: "enrich-result-v1", items: [itemC] }, t1, { repo: r, changed: ["cache/result.json"], excerptCfg: null, excerptSel: { screen: s.excluded } }, { perItem: true });
    const why = JSON.stringify(scr.dropped || scr.errors || []);
    ok(scr.ok === false && /이번 발췌에 없음/.test(why), "응답 검사의 발췌 집합도 같은 판정기 — 거른 파일을 새 칸으로 올리는 항목은 '발췌에 없음'으로 거부: " + why);
  }
}

console.log("[4] 호출 기준 — 설정 파일은 지도의 살아 있는 칸이 가리킬 때만(U-1)");
{
  const r = mkdir("b5");
  put(r, "captures/res.json", "{\"a\":1}\n"); put(r, "package.json", "{\"name\":\"x\"}\n"); put(r, "old.json", "{\"o\":1}\n"); put(r, "src/a.c", "int a;\n");
  const topo = topoOf([node(1, ["package.json"]), node(2, ["old.json"], "deprecated"), node(3, ["src/z.c"])]);
  ok(ME.answerableInput(r, topo, ["captures/res.json"]) === false, "지도에 없는 설정·결과 JSON 만 바뀜=자격 없음(대기)");
  ok(ME.answerableInput(r, topo, ["package.json"]) === true, "지도의 살아 있는 칸이 가리키는 설정=자격");
  ok(ME.answerableInput(r, topo, ["old.json"]) === false, "내려간 칸이 가리키는 설정=자격 없음");
  ok(ME.answerableInput(r, topo, ["src/a.c"]) === true, "코드=자격(종전)");
  for (const lc of ["superseded", "tombstoned"]) ok(ME.answerableInput(r, topoOf([node(4, ["old.json"], lc)]), ["old.json"]) === false, lc + " 칸이 가리키는 설정=자격 없음");
  ok(ME.liveAnchorPathsOf(topoOf([{ ...node(5, ["p.json"]), state: { implementation: "runtime", confidence: "candidate" } }])).has("p.json"), "상태 미기재 칸=살아 있음");
}

console.log("[5] 출력 계약·화면 문구");
{
  const p = EP.buildEnrichPrompt({ repo: mkdir("pr"), topo: topoOf([node(1, ["src/a.c"])]), changed: ["src/a.c"] });
  ok(p.includes("0~10개 권장") && p.includes("근거 있는 제안이 없으면 items 를 빈 배열로"), "출력 계약에 빈 배열 허용이 적힘");
  const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  ok(ext.includes("문서·지도에 없는 설정/결과 파일·도구 산출물뿐"), "대기 사유 문구가 호출 기준(U-1)과 같은 범위");
}

console.log("[6] 실행기 전체 흐름(커밋 기록 없는 프로젝트) — 빈 답·같은 입력·생성물만 변경·발송 후보 결속");
function setup(tag) {
  const ws = mkdir(tag);
  put(ws, "src/a.js", "// a\nexport const A = 1;\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  const r = MR.initTopologyForBootstrap(ws);
  if (r.st !== "created") throw new Error("init 실패: " + r.st);
  ok(MB.ensureQueue(ws, PM) === true, "(전제 " + tag + ") 큐 생성");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  return ws;
}
const base = (ws, over) => ({ ws, slot: "ko", mode: "self", readiness: READY, adapters: {}, trigger: "test", ...over });
{
  const ws = setup("e2e");
  let calls = 0; const seen = [];
  const empty = (ctx) => { calls++; seen.push(EP.excerptFilesFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel)); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; };
  const r1 = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  const j1 = ME.readEnrichJob(ws).job;
  ok(r1.outcome === "settled" && calls === 1, "빈 답=정상 완료(settled — 보류 아님): " + JSON.stringify(r1));
  ok(j1 && j1.phase === "done" && j1.attempts[0].phase === "done" && j1.attempts[0].results.items.length === 0 && typeof j1.sourceFp === "string", "작업 done·결과 0건·입력 지문 기록");
  const logs = fs.readFileSync(ME.ROUTE_LOG, "utf8");
  ok(/"reason":"no-proposal"/.test(logs), "경로 기록에 '제안 없음' 남김");
  const r2 = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  ok(r2.reason === "already-enriched" && calls === 1, "같은 입력 재실행=이미 보강됨(재호출 0)");
  // 도구 산출물·이진만 생김 → 거르기 → 입력 지문 불변 → 재호출 0
  put(ws, ".pytest_cache/CACHEDIR.TAG", SIG); put(ws, ".pytest_cache/v/cache/lastfailed", "{}");
  put(ws, "captures/cap.pcapng", BIN);
  const r3 = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  ok(r3.reason === "already-enriched" && calls === 1, "도구 산출물·이진만 바뀜=입력 지문 불변 → 재호출 0: " + JSON.stringify(r3));
  // 지도에 없는 결과 JSON 만 생김(무시 규칙 없음) → 남지만 호출 기준에서 대기
  put(ws, "captures/r1.json", "{\"v\":1}\n");
  const r4 = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  ok(r4.outcome === "noop" && r4.reason === "input-doc-only" && calls === 1, "지도에 없는 결과 JSON 만 바뀜=호출 없이 대기(U-1): " + JSON.stringify(r4));
  // 코드가 바뀌면 호출 — 발송 후보에 거른 파일 없음
  put(ws, "src/b.js", "export const B = 2;\n");
  const r5 = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  const sent = seen[seen.length - 1] || [];
  ok(calls === 2 && r5.outcome === "settled", "코드 변경=호출(빈 답이면 다시 정상 완료)");
  ok(sent.includes("src/b.js") && !sent.some((f) => /\.pytest_cache|\.pcapng$/.test(f)), "발송 후보=코드 포함·도구 산출물·이진 0: " + JSON.stringify(sent));
}
{
  // '바뀐 것이 있었지만 전부 걸러짐' 실행기 경로 — 앵커로 우회 호출 0
  const ws = setup("allscr");
  let calls = 0;
  const empty = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; };
  ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  const c0 = calls;
  put(ws, "gen-cache/CACHEDIR.TAG", SIG); put(ws, "gen-cache/blob.bin", BIN); put(ws, "gen-cache/more.txt", "m"); // out/ 은 지도 스캔 기본 제외 폴더라 바뀐 파일로 안 잡힘 — 제외 목록에 없는 이름
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  ok(calls === c0 && (r.reason === "already-enriched" || r.reason === "input-doc-only"), "전부 걸러진 변경=호출 0(앵커 되돌아감 없음): " + JSON.stringify(r));
}
{
  // '전부 걸러짐' 표지(noFallback)를 실행기에서 직접 타는 경로: 완료 기록이 없는 첫 보강 전에 도구 산출물만 생김 →
  // 입력 지문 대조로 끝나지 않고 호출 기준까지 내려온다 → 앵커로 되돌아가지 않아 호출 0
  const ws = setup("nofb");
  put(ws, "gen-cache/CACHEDIR.TAG", SIG); put(ws, "gen-cache/blob.bin", BIN); // out/ 은 지도 스캔 기본 제외 — 제외 목록에 없는 이름
  let calls = 0;
  const empty = () => { calls++; return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; };
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: empty } }));
  const logs = fs.readFileSync(ME.ROUTE_LOG, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  ok(!ME.readEnrichJob(ws).job && calls === 0 && r.reason === "input-doc-only", "첫 보강 전 도구 산출물만 바뀜=후보 0·호출 0·작업 미생성: " + JSON.stringify(r));
  ok(logs.some((x) => x.route === "input-screen" && /toolCache/.test(String(x.detail || ""))), "거른 개수만 경로 기록(경로 원문 없음)");
  ok(!logs.some((x) => x.route === "input-screen" && /blob\.bin|CACHEDIR/.test(JSON.stringify(x))), "경로 기록에 거른 파일 경로 원문 0");
}
for (const [tag, change, expectCall] of [["selfA", "cache", false], ["selfB", "code", true]]) {
  // 무료 담당(self) 중단 복구(sup-5) — 담당 호출 도중의 '진행 중' 작업 기록을 되살려 중단을 흉내 낸다. 복구 실행은 이번에 판독한 바뀐 파일·
  // 전부 걸러짐 표지·입력 지문을 그대로 써야 한다(구현 검증 1판 blocker: 종전에는 앵커로 되돌아가 호출되고 완료 기록에 입력 지문이 없었다).
  const ws = setup(tag);
  let snap = null, calls = 0;
  const cap = () => { calls++; if (!snap) snap = fs.readFileSync(ME.jobFileFor(ws), "utf8"); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; };
  ME.runEnrich(ws, base(ws, { adapters: { self: cap } }));
  const pre = JSON.parse(snap || "{}");
  ok(pre.phase === "open" && pre.attempts && pre.attempts[pre.attempts.length - 1].phase === "running", "(전제 " + tag + ") 호출 도중 장부=open·시도 running");
  fs.writeFileSync(ME.jobFileFor(ws), snap); // 중단 흉내
  if (change === "cache") { put(ws, "gen-cache/CACHEDIR.TAG", SIG); put(ws, "gen-cache/r.json", "{}"); }
  else put(ws, "src/c.js", "export const C = 3;\n");
  const c0 = calls;
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: cap } }));
  const j = ME.readEnrichJob(ws).job;
  const last = j && j.attempts[j.attempts.length - 1];
  if (!expectCall) ok(calls === c0 && r.outcome === "parked" && r.reason === "input-doc-only", "중단 복구+도구 산출물만 바뀜=호출 0·대기(앵커로 되돌아가지 않음): " + JSON.stringify(r));
  else ok(calls === c0 + 1 && j.phase === "done" && typeof j.sourceFp === "string" && last && typeof last.sourceFp === "string" && last.sourceFp === j.sourceFp, "중단 복구+코드 변경=호출 1·완료 기록과 시도에 이번 호출의 입력 지문: " + JSON.stringify({ r, sourceFp: j && j.sourceFp, att: last && last.sourceFp }));
}
{
  // 항목이 있었는데 전부 근거 실패=종전처럼 실패(제안 없음과 구분)
  const ws = setup("alldrop");
  const bad = () => ({ ok: true, result: { schema: "enrich-result-v1", items: [{ op: "add_evidence", targetId: U(77777), payload: { evidence: { kind: "code", ref: "src/a.js", note: "n" } }, evidence: [{ file: "src/a.js", quote: "// a" }] }] } });
  const r = ME.runEnrich(ws, base(ws, { adapters: { self: bad } }));
  ok(r.outcome === "parked" && r.reason === "self-failed", "전부 제외된 답=실패 유지(보류): " + JSON.stringify(r));
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
