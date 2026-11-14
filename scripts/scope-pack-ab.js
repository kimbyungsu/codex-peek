/*
 * 정찰 꾸러미 비교 실험(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §11 — 실행 전 규칙 고정 · 배포 제외 개발 도구).
 * 같은 '반쯤 한 작업'을 네 가지로 정찰에게 주고, 정찰이 같은 커밋에서 함께 바뀐 나머지 파일을 얼마나 짚는지 잰다.
 *   A 지금 방식(변경 내용 앞 2만 자 · 지도 앞 8,000자)
 *   B 나눠 채우기(D-4 · 상한 2만) + D-1~D-3 · 지도는 A 와 같음
 *   C 골라 싣기(D-4' 요지 + 갈래별 변경 묶음 · 상한 2만) + D-1~D-3 + D-7 이미 아는 연결(지도가 있을 때)
 *   D 정찰 없이(AI 없음 — 이미 아는 상대 3 · 바뀐 이름을 쓰는 파일 2 · 과거 함께 바뀐 파일 1 · 상위 k = A·B·C 가 짚은 수의 중앙값)
 *   §13 역할 나누기(2026-11-14 추가 · 실행 전 규칙 §13-3):
 *   M 정찰 없이 기계 목록(D 재료 + R-2 새 파일 동반 2점 — bridge/scout-input.js machineCandidates)
 *   R 역할 나누기(A 꾸러미 + '1-1 기계 후보 목록' 칸 + 지시 덧붙임 R-3 · 정찰 새로 부름: --call R)
 * 재현: 별도 작업 폴더를 부모 커밋으로 되돌리고, 그 커밋에서 바뀐 파일(지도 폴더 제외)을 변경량 큰 순으로 세워 앞 절반(올림)만 다시 적용.
 *   정답 = 나머지 절반의 정확한 경로. 관찰 일지·지도는 부모 커밋 시각 이전 지식만(§11-3 · 설계 검증 1회차).
 * 사용: node scripts/scope-pack-ab.js <결과 폴더> [--only <커밋 앞자리>] [--no-llm]
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const SI = require(path.join(ROOT, "bridge", "scout-input.js"));
const core = require(path.join(ROOT, "bridge", "scope-package-core.js"));
const ME = require(path.join(ROOT, "bridge", "map-enrich.js"));
const CL = require(path.join(ROOT, "bridge", "contract-lib.js"));
const LEDGER = require(path.join(ROOT, "bridge", "scope-ledger-core.js"));
// §13 R-3 지시 덧붙임(설계 문서 13-2 문구 그대로 · 실행 전 고정)
const R3_FROM = "④문서/설정/UI 영향", R3_TO = "④문서/설정/UI·함께 고칠 목록";
const R3_ADD = "[1-1 기계 후보 목록]의 항목마다 판정하라 — 확인이 필요하면 ①~④ 알맞은 곳에 한 줄로 '#번호 저장소 상대 경로 [확인필요도] 이유'를, 필요 없으면 ⑤ 에 '#번호 저장소 상대 경로 — 이유'를 써라. 번호만 쓰고 경로를 빼지 마라(경로가 없는 줄은 전달·동봉·채점에서 사라진다). 목록에 없는 곳을 찾으면 ①~④ 에 '경로 [확인필요도] 이유 (목록 밖)'. 기계 후보 판정은 '전체 후보 최대 10'에 세지 않는다(high 최대 5 는 유지). 새 파일을 등록하는 목록·문서·시험처럼 '함께 고쳐야 할 곳'도 영향으로 본다.";
const LE = require(path.join(ROOT, "out", "ledger-events.js"));

// §11-2 표본(실행 전 고정)
const SAMPLES = [
  { repo: "D:/프로그래밍/코덱드라이버", hashes: ["6258cfe", "79ee61f", "fb2310d", "5d82ff9"] },
  { repo: "D:/codex-peek", hashes: ["8166013", "029ec53", "52845c2", "4e4797e", "bae413a", "a7b29f7"] },
];
const OUT = path.resolve(process.argv[2] || path.join(os.tmpdir(), "scope-pack-ab"));
const ONLY = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const NO_LLM = process.argv.includes("--no-llm");
const CAP = 20000, MAPCAP = 8000, NEWFILE_MAX = 4000;
fs.mkdirSync(OUT, { recursive: true });

const run = (cmd, args, opt) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 256 << 20, windowsHide: true, ...(opt || {}) });
const gitIn = (repo, extraSafe) => (cwd, args, input) => {
  const safe = ["-c", "safe.directory=" + repo.replace(/\\/g, "/"), ...(extraSafe ? ["-c", "safe.directory=" + extraSafe.replace(/\\/g, "/")] : [])];
  const r = run("git", [...safe, "-C", cwd, ...args], { input, timeout: 120000 });
  return { ok: r.status === 0 && !r.error, out: String(r.stdout || ""), err: String(r.stderr || "") };
};
const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "");
const key = (p) => norm(p).toLowerCase();
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };

// 정찰 지도 ①~④ 에서 경로 뽑기 → 저장소 기준 정확한 경로(이름만이면 그 시점 파일 목록에서 하나로 풀릴 때만)
function predictedPaths(mapText, fileList) {
  const t = String(mapText || "");
  // ①~④ 구획만(설계 검증 3회차): ① 부터 ⑤·⑥ 중 먼저 나오는 곳 앞까지 — ① 이 없으면 짚은 것 없음으로 본다(⑥ 지도 보완 제안을 채점하지 않음)
  const start = t.indexOf("①");
  if (start < 0) return { paths: [], unsure: 0 };
  const rest = t.slice(start);
  const ends = [rest.indexOf("⑤"), rest.indexOf("⑥")].filter((i) => i > 0);
  const body = ends.length ? rest.slice(0, Math.min(...ends)) : rest;
  const set = new Map(fileList.map((f) => [key(f), norm(f)]));
  const byBase = new Map();
  for (const f of fileList) { const b = key(path.posix.basename(norm(f))); if (!byBase.has(b)) byBase.set(b, []); byBase.get(b).push(norm(f)); }
  const out = new Set(); let unsure = 0;
  // 저장소 밖을 가리키는 덩어리를 먼저 지운다 — 그 조각·링크 표시 글이 안쪽 적중으로 되살아나지 않게(구현 검증 1·2회차)
  const so = stripOutside(body);
  // 경로 조각을 통째로 뽑는다(역슬래시·콜론·~ 포함) — 남은 글에서도 바깥 모양 조각은 정규화 전에 거부
  const re = /[A-Za-z0-9_.\-/\\:~가-힣]+\.[A-Za-z0-9]{1,8}/g;
  for (const m of so.text.match(re) || []) {
    // 저장소 밖 경로는 거부(안쪽 경로로 바꾸지 않음): 콜론(드라이브 문자·주소) · / \ ~ 로 시작 · 어디든 .. 구획
    if (m.includes(":") || /^[\/\\~]/.test(m) || /(^|[\/\\])\.\.([\/\\]|$)/.test(m)) continue;
    const c = norm(m);
    if (set.has(key(c))) { out.add(set.get(key(c))); continue; }
    if (!c.includes("/")) { const hits = byBase.get(key(c)) || []; if (hits.length === 1) out.add(hits[0]); else if (hits.length > 1) unsure++; }
  }
  return { paths: [...out], unsure, outside: so.removed.length };
}

// 저장소 밖을 언급한 줄 빼기(채점 전처리 · 구현 검증 1~4회차).
// 불변 규칙: 저장소 밖 위치를 언급한 줄은 그 줄의 어떤 경로도 채점하지 않는다 — 자유 글에서는 바깥 경로가 어디서 끝나는지(공백·점·괄호) 가를 수 없으므로
// 끝을 추측하지 않고 줄째 뺀다(앞이든 뒤든 · 'a.ts (위치: C:\old src)' 같은 앞쪽 언급도). 뺀 줄은 removed 로 남겨 요약·확인에 쓴다.
// 판정이 먼저다: 바깥 표시는 아무것도 지우지 않은 원문 줄에서 찾는다(구현 검증 4회차 — 정규식 칸을 먼저 지우는 예외가 `/mnt/c/C++/src/` 같은 진짜 바깥 경로를 지워 표시를 가렸음).
// 경로 주장이 아닌 링크 표시 글([표시]( · [표시][ — 주장은 목적지)은 표시가 없는 줄에서만, 판정 뒤에 지운다 — 지우기가 표시를 가릴 수 없다.
// 정규식·주석·이스케이프는 지우지 않고 표시 기준으로 거른다: / 뒤가 따옴표·*·닫는 괄호·공백 등이면(`/"decision"/` `/* … */`) · \ 뒤가 한 글자 이스케이프면(`\n` `\s*` `\r\n`) 표시 아님.
// 바깥 표시 = 드라이브 문자(C:\ C:/) · 주소(scheme://) · 홈(~/ ~사용자/) · 환경 변수로 시작($HOME/ ${HOME}/ %APPDATA%\ $env:USERPROFILE\)
//            · 낱말 머리의 /(영문·한글 낱말 글자·. - \ / 바로 뒤가 아닐 때 — 콜론·괄호 뒤 포함 · / 다음이 영문·숫자 계열 2글자 이상이거나 1글자+구분자일 때 — /opt /c/Users · 문장의 '미종료)/ㄷ' '(1/2)' 는 아님) · 한글 바로 뒤의 여러 단계 절대 경로(경로/opt/x/) · 낱말 머리의 \(\\서버 또는 뒤에 2글자 이상) · .. 구획.
// 표시 없는 바깥 경로는 저장소 경로와 구별할 수 없다(한계 — 그때도 정확히 같은 저장소 경로이거나 이름이 하나로 풀릴 때만 적중).
const OUTSIDE_MARK = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/]|(?<![A-Za-z0-9_])[A-Za-z][A-Za-z0-9+.-]*:\/\/|(?<![A-Za-z0-9_])~[A-Za-z0-9_.-]*[\\/]|(?<![A-Za-z0-9_])[$%][{(]?[A-Za-z_][A-Za-z0-9_:]*[})%]?[\\/]|(?<![A-Za-z0-9_.가-힣\-\\/])\/(?=[A-Za-z0-9_.~@$%+-]{2}|[A-Za-z0-9_.~@$%+-][\\/])|(?<=[가-힣])\/[A-Za-z0-9_.+@~-]+\/|(?<![A-Za-z0-9_.\-\\/])\\(?:\\[^\s\\]|[^\s*"'`)\]}>\/,;|\\]{2})|(?<![A-Za-z0-9_가-힣-])\.\.[\\/]|[\\/]\.\.(?=[\\/\s]|$)/;
function stripOutside(text) {
  const removed = [];
  let t = String(text || "").split(/\r?\n/).map((ln) => { if (OUTSIDE_MARK.test(ln)) { removed.push(ln.trim()); return ""; } return ln; }).join("\n");
  t = t.replace(/\[[^\]\n]*\]([(\[])/g, " $1"); // 링크 표시 글 — 판정 뒤라 표시가 없는 줄에만 남아 있다
  return { text: t, removed };
}

// D-3: 커밋 전 새 파일 → 앞부분 구획(거르기: 무시 규칙·도구 캐시·이진 · 체크섬 목록 · 민감 범주)
function newFileSections(wt, git) {
  const list = git(wt, ["ls-files", "--others", "--exclude-standard", "-z"]).out.split("\0").filter(Boolean).map(norm).filter((f) => !/^project-map\//.test(f));
  const screen = ME.makeEnrichScreen(wt);
  const sp = screen.split(list);
  let text = ""; const excluded = { ...sp.counts, checksum: 0, sensitive: 0 };
  for (const f of sp.kept) {
    if (core.isSensitivePath(f)) { excluded.sensitive++; continue; }
    let body = ""; try { body = fs.readFileSync(path.join(wt, f), "utf8"); } catch { continue; }
    if (body.length <= 65536 && SI.isChecksumList(body)) { excluded.checksum++; continue; }
    const head = body.slice(0, NEWFILE_MAX);
    const lines = head.split("\n");
    text += "diff --git a/" + f + " b/" + f + "\nnew file mode 100644 (커밋 전 새 파일 · 앞부분 " + head.length + "/" + body.length + "자)\n--- /dev/null\n+++ b/" + f + "\n@@ -0,0 +1," + lines.length + " @@\n" + lines.map((l) => "+" + l).join("\n") + "\n";
  }
  return { text, files: sp.kept.length, excluded };
}

// --rescore: 정찰을 다시 부르지 않고 저장된 답(<태그>-<안>.out.md)을 다시 채점(사후 분석용 — 같은 답·같은 꾸러미)
const RESCORE = process.argv.includes("--rescore");
// --call <안들>: 그 안들만 정찰을 새로 부르고 나머지는 저장된 답을 다시 채점(설계 검증 3회차 수정 뒤 C 만 다시 실행할 때)
const CALL = process.argv.includes("--call") ? new Set(String(process.argv[process.argv.indexOf("--call") + 1] || "").split(",")) : null;
// 저장된 답을 다시 쓰는 안인가(--call 이 있으면 그 밖의 안 · 없으면 --rescore 일 때 전부)
const isReuse = (arm) => (CALL ? !CALL.has(arm) : RESCORE);
// 저장된 답을 다시 쓸 때 그 답을 받을 때 걸린 시간·받은 꾸러미 크기는 직전 rows.json 에서 이어받는다(다시 채점이 기록을 지금 값으로 덮지 않게)
const PREV = new Map();
try { for (const r of JSON.parse(fs.readFileSync(path.join(OUT, "rows.json"), "utf8"))) for (const a of ["A", "B", "C", "R"]) { const x = r && r.arms && r.arms[a]; if (x) PREV.set(r.tag + "|" + a, { ms: x.ms > 0 ? x.ms : 0, chars: x.chars > 0 ? x.chars : 0 }); } } catch { /* 처음 실행 */ }
// 꾸러미 첫 줄은 임시 작업 폴더 이름(실행마다 다름)이라 같은 꾸러미인지 볼 때 뺀다
const bodyOf = (s) => String(s || "").replace(/\r\n/g, "\n").replace(/^[^\n]*\n/, "");
function callScout(md, outFile, arm, tag) {
  const prevMs = (PREV.get(tag + "|" + arm) || {}).ms || 0;
  if (isReuse(arm)) { try { const t = fs.readFileSync(outFile, "utf8"); return { ok: !t.startsWith("(실패)"), text: t, ms: prevMs, reused: true }; } catch { return { ok: false, text: "", ms: 0, reused: true }; } }
  if (NO_LLM) return { ok: false, text: "", ms: 0 };
  const DENY = "Bash,Read,Grep,Glob,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task,Agent,TodoWrite,KillShell,TaskOutput";
  const preface = CL.buildScoutPreface("self", "ko") + "\n\n";
  const t0 = Date.now();
  const r = run("claude", ["-p", "--output-format", "text", "--disallowedTools", DENY], { input: preface + md, timeout: 10 * 60 * 1000, shell: process.platform === "win32" });
  return { ok: r.status === 0, text: String(r.stdout || ""), ms: Date.now() - t0, err: r.status === 0 ? "" : String(r.stderr || "").slice(0, 300) };
}

const rows = [];
for (const S of SAMPLES) {
  const repo = S.repo;
  for (const h0 of S.hashes) {
    if (ONLY && !h0.startsWith(ONLY)) continue;
    const wt = path.join(os.tmpdir(), "pack-ab-wt-" + process.pid);
    const git = gitIn(repo, wt);
    const tag = path.basename(repo) + "-" + h0;
    git(repo, ["worktree", "remove", "--force", wt]);
    const hash = git(repo, ["rev-parse", h0]).out.trim();
    const add = git(repo, ["worktree", "add", "--detach", wt, hash + "~1"]);
    if (!add.ok) { console.error("[" + tag + "] 작업 폴더 실패: " + add.err.slice(0, 200)); rows.push({ tag, skipped: "worktree" }); continue; }
    try {
      const parentMs = Date.parse(git(repo, ["show", "-s", "--format=%cI", hash + "~1"]).out.trim());
      const ns = git(repo, ["diff", "--numstat", hash + "~1", hash, "--", ".", ":(exclude)project-map"]).out.split("\n").filter(Boolean)
        .map((l) => { const [a, d, f] = l.split("\t"); return { f: norm(f), churn: (Number(a) || 0) + (Number(d) || 0) }; })
        .filter((x) => x.f && !x.f.includes("=>")).sort((a, b) => b.churn - a.churn || (a.f < b.f ? -1 : 1));
      const half = Math.ceil(ns.length / 2);
      const seeds = ns.slice(0, half).map((x) => x.f), targets = ns.slice(half).map((x) => x.f);
      const patch = git(repo, ["diff", "--binary", hash + "~1", hash, "--", ...seeds]).out;
      const ap = git(wt, ["apply", "--whitespace=nowarn"], patch);
      if (!ap.ok) { console.error("[" + tag + "] 다시 적용 실패: " + ap.err.slice(0, 200)); rows.push({ tag, skipped: "apply" }); continue; }
      // 꾸러미 재료(작업 폴더에서 · 지금 수집기 그대로)
      delete require.cache[require.resolve(path.join(ROOT, "bridge", "scope-package.js"))];
      const { collectPackage } = require(path.join(ROOT, "bridge", "scope-package.js"));
      const pkg = collectPackage(wt);
      if (!pkg) { rows.push({ tag, skipped: "package" }); continue; }
      // 관찰 일지 — 부모 커밋 시각 이전만(§11-3)
      let ledgerEntries = [];
      try {
        const evts = LE.parseEventsJsonl(CL.readLedgerEventsText(repo)).events.filter((e) => { const t = Date.parse(e.ts || ""); return Number.isFinite(t) && t < parentMs; });
        pkg.ledger = evts.length ? LE.selectForPackage(LE.deriveLedger(evts), pkg.seeds || []) : null;
        ledgerEntries = pkg.ledger ? [...(pkg.ledger.trusted || []), ...(pkg.ledger.reference || [])] : [];
      } catch { pkg.ledger = null; }
      // 지도 — 부모 시점 파일(지도 폴더가 추적되는 저장소만)
      let topo = null, mapMd = null;
      try { topo = JSON.parse(fs.readFileSync(path.join(wt, "project-map", "topology.json"), "utf8")); } catch { topo = null; }
      try { mapMd = fs.readFileSync(path.join(wt, "project-map", "MAP.md"), "utf8"); } catch { mapMd = null; }
      if (mapMd) pkg.map = mapMd.length > MAPCAP ? mapMd.slice(0, MAPCAP) : mapMd; // 지도가 있는 저장소의 지금 방식 = MAP 앞 8,000자
      const rawWt = git(wt, ["diff"]).out;
      const red = core.redactSensitiveDiff(rawWt).text;
      const nf = newFileSections(wt, git);
      const seedsAll = (pkg.seeds || []).map(norm);
      // A — 지금 꾸러미 그대로
      const mdA = core.renderPackageMarkdown(pkg, "ko");
      // B — 나눠 채우기 + 새 파일 앞부분
      const fb = SI.fillEvenly({ chunks: [{ text: red + (nf.text ? "\n" + nf.text : ""), group: "now" }], cap: CAP });
      const pkgB = { ...pkg, diff: fb.text, meta: { ...pkg.meta, truncations: (pkg.meta.truncations || []).filter((t) => !/^diff /.test(t)).concat(["변경 내용 나눠 채우기(파일마다 같은 높이) · " + fb.summary.chars + "자"]) } };
      const mdB = core.renderPackageMarkdown(pkgB, "ko");
      // C — 골라 싣기 + 이미 아는 연결
      const K = SI.knownLinks({ topology: topo, seeds: seedsAll, ledgerPairs: SI.ledgerPairsOf(ledgerEntries, seedsAll) });
      // 변경 묶음 이름마다 저장소 역참조(씨앗 제외 · 12개 넘으면 편재) — 수집기의 상위 30개 밖 이름도 편재 여부를 알게(설계 검증 3회차)
      const chunksC = [{ text: red + (nf.text ? "\n" + nf.text : ""), group: "now" }];
      const known9 = new Set((pkg.tokenHits || []).map((h) => h.token).concat(pkg.droppedTokens || []));
      const seedKeys = new Set(seedsAll.map(key));
      const extraRefs = [], ubiquitousNames = [];
      for (const nm of SI.namesInChunks(chunksC, core.extractDiffTokens)) {
        if (known9.has(nm)) continue;
        const files = git(wt, ["grep", "-l", "-F", "--", nm]).out.split("\n").filter(Boolean).map(norm).filter((f) => !seedKeys.has(key(f)));
        if (files.length > 12) ubiquitousNames.push(nm); else if (files.length) extraRefs.push({ token: nm, files });
      }
      const sel = SI.buildSelected({ chunks: chunksC, tokenHits: pkg.tokenHits, extraRefs, droppedTokens: pkg.droppedTokens || [], ubiquitousNames, knownPartners: K.partners, extractDiffTokens: core.extractDiffTokens, kindOf: ME.evidenceKindOf, cap: CAP });
      const pkgC = { ...pkg, diff: sel.body, map: topo ? K.text : pkg.map, meta: { ...pkg.meta, truncations: (pkg.meta.truncations || []).filter((t) => !/^(diff|MAP) /.test(t)) } };
      let mdC = core.renderPackageMarkdown(pkgC, "ko");
      mdC = mdC.replace("\n## 2. 변경 내용(diff)\n", "\n## 2. 변경 요지(바뀐 파일 전부 · 자료)\n" + sel.digest + "\n\n## 2-1. 고른 변경 부분(diff)\n");
      const i3 = mdC.indexOf("\n## 3. ");
      if (i3 > 0) mdC = mdC.slice(0, i3) + "\n" + sel.notice + "\n" + mdC.slice(i3);
      if (topo) mdC = mdC.replace("\n## 7. stable MAP(확정 지식층)\n", "\n## 7. 이미 아는 연결 — 프로젝트 지도에 이미 있는 연결 중 이번에 바뀐 파일과 닿은 것(지도 원문 대신 · 자료)\n");
      // 꾸러미 파일은 정찰을 새로 부르는 안만 쓴다 — 저장된 답을 다시 쓰는 안은 정찰이 본 꾸러미 파일을 그대로 두고, 지금 만든 꾸러미가 그것과 같은지(첫 줄 제외)만 본다
      // 파일 목록(그 시점 · 새 파일 포함)
      const fileList = git(wt, ["ls-files"]).out.split("\n").filter(Boolean).concat(git(wt, ["ls-files", "--others", "--exclude-standard"]).out.split("\n").filter(Boolean)).map(norm);
      // §13 M·R — 기계 후보 목록(부모 시점 작업 폴더의 이력 · 이 커밋에서 새로 생긴 다시 적용 씨앗 = 새 파일)
      const newFilesR = git(repo, ["-c", "core.quotepath=false", "diff", "--name-status", "--diff-filter=A", hash + "~1", hash, "--", ...seeds]).out.split("\n").filter(Boolean)
        .map((l) => l.split("\t")).filter((p) => p.length >= 2).map((p) => norm(SI.unquoteGitPath(p[p.length - 1])));
      const histS = SI.parseGitLogStatus(git(wt, ["-c", "core.quotepath=false", "log", "--no-merges", "--first-parent", "--pretty=format:%H|%ct|%s", "--name-status", "-n", "300"]).out);
      const newCo = SI.newFileCoChange(histS, newFilesR, { exclude: seedsAll, isMechanical: LEDGER.isMechanicalCommit });
      const MC = SI.machineCandidates({ seeds: seedsAll, knownPartners: K.partners, tokenHits: pkg.tokenHits || [], newFileCo: newCo, coChange: pkg.coChange, fileList, isSensitive: core.isSensitivePath });
      let mdR = mdA.replace("\n## 2. 변경 내용(diff)\n", "\n## 1-1. 기계 후보 목록 — 근거 있는 후보(판정 대상 · 결정론 수집)\n" + (MC.text || "(근거 있는 후보 없음)") + "\n\n## 2. 변경 내용(diff)\n");
      if (mdR === mdA || !mdR.includes(R3_FROM)) throw new Error("R 꾸러미 자리 표시를 못 찾음(변경 내용 칸 머리 또는 지시문 ④)");
      mdR = mdR.replace(R3_FROM, R3_TO).replace(/(\[탐색자 지시\][^\n]*)/, (s) => s + " " + R3_ADD);
      const tset = new Set(targets.map(key)), sset = new Set(seeds.map(key));
      const score = (paths) => { const hit = paths.filter((p) => tset.has(key(p))); const noise = paths.filter((p) => !tset.has(key(p)) && !sset.has(key(p))); return { hit: hit.length, total: targets.length, rate: targets.length ? hit.length / targets.length : 0, noise: noise.length, predicted: paths.length, hits: hit }; };
      const arms = {};
      for (const [arm, md] of [["A", mdA], ["B", mdB], ["C", mdC], ["R", mdR]]) {
        const outFile = path.join(OUT, tag + "-" + arm + ".out.md");
        const mdFile = path.join(OUT, tag + "-" + arm + ".md");
        let chars = md.length, pkgDrift = false;
        if (isReuse(arm)) {
          let saved = null; try { saved = fs.readFileSync(mdFile, "utf8"); } catch { saved = null; }
          pkgDrift = saved === null || bodyOf(saved) !== bodyOf(md); // 다르면 '같은 꾸러미' 전제가 깨져 다시 채점이 맞지 않을 수 있음
          chars = (PREV.get(tag + "|" + arm) || {}).chars || (saved !== null ? saved.length : md.length);
        } else fs.writeFileSync(mdFile, md);
        const sc = callScout(md, outFile, arm, tag);
        if (!sc.reused) fs.writeFileSync(outFile, sc.text || ("(실패) " + (sc.err || "")));
        const pp = predictedPaths(sc.text, fileList);
        arms[arm] = { ok: sc.ok, ms: sc.ms, chars, ...score(pp.paths), unsure: pp.unsure, outside: pp.outside, pkgDrift };
        console.error("[" + tag + "] " + arm + " " + (sc.ok ? "" : "(실패) ") + arms[arm].hit + "/" + arms[arm].total + " · 헛짚음 " + arms[arm].noise + " · 꾸러미 " + chars + "자 · " + Math.round(sc.ms / 1000) + "초" + (pkgDrift ? " · ⚠ 정찰이 본 꾸러미와 다름" : ""));
      }
      // D — 정찰 없이
      const k = median(["A", "B", "C"].map((a) => arms[a].predicted).filter((x) => x > 0)) || 10;
      const pts = new Map();
      const addPt = (f, w) => { const nf2 = norm(f); if (sset.has(key(nf2))) return; pts.set(nf2, (pts.get(nf2) || 0) + w); };
      for (const s of seedsAll) for (const p of (K.partners.get(key(s)) || [])) addPt(fileList.find((f) => key(f) === p) || p, 3);
      for (const th of pkg.tokenHits || []) for (const f of th.files) addPt(f, 2);
      for (const c of (pkg.coChange && !pkg.coChange.sparse ? pkg.coChange.candidates : [])) if (c && c.file) addPt(c.file, 1);
      const ranked = [...pts.entries()].sort((a, b) => b[1] - a[1]).map((x) => x[0]); // 같으면 원래 순서(먼저 더해진 순 — 아는 상대 → 바뀐 이름 참조 → 함께 바뀐 파일 · §11-4 · 정렬은 안정 정렬)
      const rankD = ranked.slice(0, k);
      arms.D = { ok: true, ms: 0, chars: 0, ...score(rankD), unsure: 0, k };
      // 사후 분석(미리 정한 규칙 아님): 같은 수로 짚기 — 각 정찰 안이 '다시 적용한 파일 밖'으로 짚은 수(hit+noise)만큼 D 도 짚으면?
      arms.Deq = {};
      for (const a of ["A", "B", "C"]) { const kk = arms[a].hit + arms[a].noise; const s9 = score(ranked.slice(0, kk)); arms.Deq[a] = { k: kk, hit: s9.hit, rate: s9.rate }; }
      // §13-3 M(정찰 없이 기계 목록) — A 와 같은 수(보조: M vs D) · R 과 같은 수(규칙 ①)
      const rankM = MC.items.map((i) => i.path);
      const mAt = (kk) => { const s9 = score(rankM.slice(0, kk)); return { k: kk, hit: s9.hit, rate: s9.rate }; };
      const kA = arms.A.hit + arms.A.noise, kR = arms.R.hit + arms.R.noise;
      arms.M = { eqA: mAt(kA), eqR: mAt(kR), total: MC.total, shown: MC.shown, overflow: MC.overflow };
      // §13-3 보조 지표(목록 경로 대조 · 아는 상대 밖 = E-3 기준)
      const ansR = fs.existsSync(path.join(OUT, tag + "-R.out.md")) ? fs.readFileSync(path.join(OUT, tag + "-R.out.md"), "utf8") : "";
      const listSet = new Set(MC.listed.map(key)); // 꾸러미에 실제로 실린 목록 줄의 경로(너무 긴 경로로 빠진 후보는 제외)
      const knownSet = new Set(); for (const s of seedsAll) for (const p of (K.partners.get(key(s)) || [])) knownSet.add(p);
      const r14 = predictedPaths(ansR, fileList).paths;
      const outList = r14.filter((p) => !listSet.has(key(p)) && !sset.has(key(p))); // 씨앗(다시 적용한 파일)은 목록에서 원래 빠지므로 '목록 밖'으로 세지 않음
      const i5 = ansR.indexOf("⑤"), i6 = ansR.indexOf("⑥", i5 + 1);
      const r5 = i5 >= 0 ? predictedPaths("①" + ansR.slice(i5 + 1, i6 > i5 ? i6 : undefined), fileList).paths.filter((p) => listSet.has(key(p))) : [];
      const s1 = ansR.indexOf("①"), e6 = ansR.indexOf("⑥", s1 + 1);
      const numOnly = s1 < 0 ? 0 : ansR.slice(s1, e6 > s1 ? e6 : undefined).split(/\r?\n/).filter((ln) => /#\d+/.test(ln) && predictedPaths("①" + ln, fileList).paths.length === 0).length;
      // ⑤ 언급(목록 경로) 중 ①~④ 에도 적힌 것은 실제 제외가 아님(검증 3회차 보완) — ⑤ 에만 있는 것 = 실제로 뺀 것
      const r14Set = new Set(r14.map(key));
      const r5Only = r5.filter((p) => !r14Set.has(key(p)));
      arms.Raux = { inList: r14.filter((p) => listSet.has(key(p))).length, outList: outList.length, outListHit: outList.filter((p) => tset.has(key(p))).length, outListUnknown: outList.filter((p) => !knownSet.has(key(p))).length, dropped: r5.length, droppedHit: r5.filter((p) => tset.has(key(p))).length, droppedAlso14: r5.length - r5Only.length, droppedOnly: r5Only.length, droppedOnlyHit: r5Only.filter((p) => tset.has(key(p))).length, numOnly };
      rows.push({ tag, repo: path.basename(repo), hash: h0, seeds: seeds.length, targets: targets.length, hasMap: !!topo, newFiles: nf.files, sel: sel.summary, fill: fb.summary, known: { total: K.total, shown: K.shown }, machine: { newFiles: newFilesR, newCo: newCo.map((g) => ({ folder: g.folder, m: g.m, n: g.candidates.length })), total: MC.total, shown: MC.shown }, arms });
      fs.writeFileSync(path.join(OUT, "rows.json"), JSON.stringify(rows, null, 1));
    } finally {
      git(repo, ["worktree", "remove", "--force", wt]);
    }
  }
}
// 집계 + 채택 규칙(§11-6)
const done = rows.filter((r) => r.arms);
const mean = (arm, f) => done.length ? done.reduce((a, r) => a + f(r.arms[arm]), 0) / done.length : 0;
const pct = (x) => (x * 100).toFixed(1) + "%";
const lines = ["=== 정찰 꾸러미 비교 실험 — 커밋 " + done.length + "개(빠짐 " + (rows.length - done.length) + ") ==="];
for (const arm of ["A", "B", "C", "D"]) lines.push(arm + ": 평균 맞힌 비율 " + pct(mean(arm, (a) => a.rate)) + " · 평균 헛짚음 " + mean(arm, (a) => a.noise).toFixed(1) + " · 평균 꾸러미 " + Math.round(mean(arm, (a) => a.chars)) + "자 · 평균 " + Math.round(mean(arm, (a) => a.ms) / 1000) + "초");
// 채점에서 뺀 줄 수(저장소 밖 언급) — 0 이 아니면 무엇이 빠졌는지 사람이 확인할 수 있게 요약에 드러낸다
lines.push("채점에서 뺀 줄(저장소 밖 언급 — 줄째): " + ["A", "B", "C"].map((a) => a + " " + done.reduce((s, r) => s + (r.arms[a].outside || 0), 0)).join(" · ") + " · 같은 이름이 여러 파일이라 못 정한 경로: " + ["A", "B", "C"].map((a) => a + " " + done.reduce((s, r) => s + (r.arms[a].unsure || 0), 0)).join(" · "));
// 다시 쓴 답인데 지금 만든 꾸러미가 정찰이 본 꾸러미와 다른 경우(첫 줄 제외) — 0 이 아니면 그 안의 다시 채점은 '같은 꾸러미' 전제가 깨진 것
lines.push("정찰이 본 꾸러미와 지금 꾸러미가 다른 경우(다시 쓴 답만): " + ["A", "B", "C"].concat(done.some((r) => r.arms.R) ? ["R"] : []).map((a) => a + " " + done.filter((r) => r.arms[a].pkgDrift).length).join(" · "));
const cBeatsA = done.filter((r) => r.arms.C.rate < r.arms.A.rate).length;
const adopt = mean("C", (a) => a.rate) >= mean("A", (a) => a.rate) && cBeatsA < done.length / 2 && mean("C", (a) => a.chars) <= mean("A", (a) => a.chars);
lines.push("C 가 A 보다 낮은 커밋: " + cBeatsA + "/" + done.length + " → 채택 규칙 " + (adopt ? "통과(C 채택)" : "불통과(C 채택 안 함)"));
const best = Math.max(...["A", "B", "C"].map((a) => mean(a, (x) => x.rate)));
lines.push("정찰(A·B·C 중 최고 " + pct(best) + ") vs 정찰 없이 D(" + pct(mean("D", (a) => a.rate)) + ") → " + (best > mean("D", (a) => a.rate) ? "정찰이 D 를 넘음" : "정찰이 지도·기억·이름 연결 이상을 찾지 못함"));
lines.push("[사후 분석 · 미리 정한 규칙 아님] 같은 수로 짚기 — 정찰 안이 다시 적용한 파일 밖으로 짚은 수만큼 D 도 짚을 때:");
for (const a of ["A", "B", "C"]) lines.push("  " + a + " " + pct(mean(a, (x) => x.rate)) + " (평균 " + mean(a, (x) => x.hit + x.noise).toFixed(1) + "개 짚음) vs 같은 수의 D " + pct(done.length ? done.reduce((s, r) => s + r.arms.Deq[a].rate, 0) / done.length : 0));
// §13-3 역할 나누기 채택 규칙(실행 전 고정) — R 답이 있는 행만(정찰 실패 행은 빠짐 수로 드러냄)
const doneR = done.filter((r) => r.arms.R && r.arms.M);
if (doneR.length) {
  const mR = (f, rs) => { const x = rs || doneR; return x.length ? x.reduce((s, r) => s + f(r), 0) / x.length : 0; };
  const noMapR = doneR.filter((r) => !r.hasMap);
  const rRate = mR((r) => r.arms.R.rate), aRate = mR((r) => r.arms.A.rate), mEqR = mR((r) => r.arms.M.eqR.rate);
  const rNo = mR((r) => r.arms.R.rate, noMapR), aNo = mR((r) => r.arms.A.rate, noMapR);
  const rChars = mR((r) => r.arms.R.chars), aChars = mR((r) => r.arms.A.chars);
  const c1 = rRate >= mEqR, c2 = rRate >= aRate, c3 = rNo >= aNo, c4 = rChars <= aChars + 4000;
  lines.push("=== §13 역할 나누기 — R 정찰 실패 " + doneR.filter((r) => !r.arms.R.ok).length + "개 · 행 " + doneR.length + "개 ===");
  lines.push("R: 평균 맞힌 비율 " + pct(rRate) + " · 평균 헛짚음 " + mR((r) => r.arms.R.noise).toFixed(1) + " · 평균 짚은 수 " + mR((r) => r.arms.R.hit + r.arms.R.noise).toFixed(1) + " · 평균 꾸러미 " + Math.round(rChars) + "자 · 평균 " + Math.round(mR((r) => r.arms.R.ms) / 1000) + "초");
  lines.push("규칙 ① R " + pct(rRate) + " ≥ 같은 수의 M " + pct(mEqR) + " → " + (c1 ? "통과" : "불통과"));
  lines.push("규칙 ② R " + pct(rRate) + " ≥ A " + pct(aRate) + " → " + (c2 ? "통과" : "불통과"));
  lines.push("규칙 ③ 지도 없음 " + noMapR.length + "개: R " + pct(rNo) + " ≥ A " + pct(aNo) + " → " + (c3 ? "통과" : "불통과"));
  lines.push("규칙 ④ R 꾸러미 " + Math.round(rChars) + " ≤ A " + Math.round(aChars) + " + 4000 → " + (c4 ? "통과" : "불통과"));
  lines.push("→ " + (c1 && c2 && c3 && c4 ? "R 채택(13-2 전부 · 화면은 목업 먼저)" : (!c1 && c2 && c3 && c4) ? "① 만 불통과 — 기계 목록 순서가 정찰 판정보다 나음(사용자 판단)" : "R 채택 안 함"));
  lines.push("[보조 지표 · 미리 정함] 새 재료 효과(A 와 같은 수): M " + pct(mR((r) => r.arms.M.eqA.rate)) + " vs D " + pct(mR((r) => r.arms.Deq.A.rate)) + " · R 이 ⑤ 에 적은 목록 경로 합 " + doneR.reduce((s, r) => s + r.arms.Raux.dropped, 0) + "(그중 ①~④ 에도 적힘 " + doneR.reduce((s, r) => s + r.arms.Raux.droppedAlso14, 0) + " · ⑤ 에만 = 실제로 뺌 " + doneR.reduce((s, r) => s + r.arms.Raux.droppedOnly, 0) + " · 그중 정답 " + doneR.reduce((s, r) => s + r.arms.Raux.droppedOnlyHit, 0) + ") · ①~④ 목록 안 짚은 수 평균 " + mR((r) => r.arms.Raux.inList).toFixed(1) + " · ①~④ 목록 밖 합 " + doneR.reduce((s, r) => s + r.arms.Raux.outList, 0) + "(정답 " + doneR.reduce((s, r) => s + r.arms.Raux.outListHit, 0) + " · 아는 상대 밖 " + doneR.reduce((s, r) => s + r.arms.Raux.outListUnknown, 0) + ") · 번호만 쓴 줄 " + doneR.reduce((s, r) => s + r.arms.Raux.numOnly, 0));
  lines.push("[참고] 지도 있음/없음별 R · A · 같은 수 M: 있음 " + ["R", "A"].map((a) => a + " " + pct(mR((r) => r.arms[a].rate, doneR.filter((r) => r.hasMap)))).join(" · ") + " · M " + pct(mR((r) => r.arms.M.eqR.rate, doneR.filter((r) => r.hasMap))) + " / 없음 " + ["R", "A"].map((a) => a + " " + pct(mR((r) => r.arms[a].rate, noMapR))).join(" · ") + " · M " + pct(mR((r) => r.arms.M.eqR.rate, noMapR)));
}
for (const r of rows) lines.push(r.arms ? ("  " + r.tag + " 정답 " + r.targets + " · " + ["A", "B", "C", "D"].concat(r.arms.R ? ["R"] : []).map((a) => a + " " + r.arms[a].hit + "(" + r.arms[a].noise + ")").join(" · ") + (r.arms.M ? " · M(R 수) " + r.arms.M.eqR.hit + " · 목록 " + r.arms.M.shown + "줄" : "") + (r.hasMap ? " · 지도 있음" : " · 지도 없음")) : ("  " + r.tag + " 빠짐(" + r.skipped + ")"));
fs.writeFileSync(path.join(OUT, "summary.txt"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
