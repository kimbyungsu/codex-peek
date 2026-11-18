/*
 * 느린 로딩 수정(2026-10-30 · docs/PERF-UI-RULES-FIXES-2026-10-30.md §2): 확장 실행 공간을 붙잡던 반복 계산 줄이기.
 *  P1 같은 파일은 한 번만 읽기(CL.readUtf8Memo) — 지도 대기 기록·지도 결정 색인·선별 영수증·근거 확인 기록 · 형식 검사 결과도 같은 열쇠로 기억
 *  P2 작업 기록 폴더 이름(nsKey) 기억 — git 명령 없이 HEAD·참조 서명으로 · 원래 계산과 언제나 같은 값
 *  P3 화면 계산과 자동 처리 나누기 — 정기 처리(runStateUpkeep)는 패널 유무와 무관하게 · 화면 계산은 패널이 보일 때만(컴파일 산출물 실제 실행)
 */
const T_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "perfup_home_"));
process.env.CODEX_BRIDGE_HOME = T_HOME;
// 브릿지 모듈은 불러올 때 spawnSync 를 따로 쥐어 둔다(구조 분해) — 그래서 모듈을 불러오기 '전에' 감싸 두어야 횟수 세기·실패 주입이 실제로 적용된다
// (검증 1판 뒤 발견: 불러온 뒤 바꿔 끼우면 적용되지 않아 'git 명령 0회' 단언이 늘 통과하던 시험 결함)
const CP0 = require("child_process");
const SPAWN0 = CP0.spawnSync;
globalThis.__spawnHook = null;
CP0.spawnSync = function (cmd, args) { const h = globalThis.__spawnHook; if (h) { const r = h(cmd, args || []); if (r) return r; } return SPAWN0.apply(this, arguments); };
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const CL = require("../bridge/contract-lib.js");
const MR = require("../bridge/map-runtime.js");
const MP = require("../bridge/map-pipeline.js");
const MB = require("../bridge/map-bootstrap.js");
const MI = require("../bridge/map-intent.js");
const PM = MR.PM;
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const sha = (s) => crypto.createHash("sha1").update(s).digest("hex");
// 디스크 판독 횟수 세기(이 시험 파일 경로만)
let readCount = 0, readWatch = null;
const origRead = fs.readFileSync;
fs.readFileSync = function (p) { if (readWatch && String(p).startsWith(readWatch)) readCount++; return origRead.apply(this, arguments); };

console.log("[1] 같은 파일은 한 번만 읽기(CL.readUtf8Memo)");
{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_memo_"));
  readWatch = d;
  const f = path.join(d, "a.json");
  CL.atomicWrite(f, '{"v":1}');
  readCount = 0;
  const r1 = CL.readUtf8Memo(f), r2 = CL.readUtf8Memo(f);
  ok(r1.st === "ok" && r1.raw === '{"v":1}' && r2.raw === r1.raw && typeof r1.key === "string" && r2.key === r1.key, "같은 내용·같은 열쇠");
  ok(readCount === 1, "두 번째 판독은 디스크를 읽지 않음(판독 " + readCount + "회)");
  CL.atomicWrite(f, '{"v":2}'); // 같은 크기 · 새 파일로 바꿔 끼우기
  const r3 = CL.readUtf8Memo(f);
  ok(r3.raw === '{"v":2}' && r3.key !== r1.key, "같은 크기라도 바꿔 끼우면 새 내용(파일 번호가 바뀜)");
  fs.writeFileSync(f, '{"v":33}'); // 제자리 덮어쓰기 · 크기 다름
  ok(CL.readUtf8Memo(f).raw === '{"v":33}', "제자리 덮어쓰기(크기 다름)도 새 내용");
  fs.unlinkSync(f);
  ok(CL.readUtf8Memo(f).st === "absent", "지운 파일=없음");
  ok(CL.readUtf8Memo(d).st === "unreadable", "폴더=판독 불가(파일 아님)");
  const st = CL.utf8MemoStats();
  ok(st.chars <= st.maxChars && st.files >= 0, "기억 상한 안(" + st.chars + "/" + st.maxChars + "자)");
  readWatch = null;
}

// 지도 준비(기존 p9 시험과 같은 방식)
function setup(tag) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_" + tag + "_"));
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.writeFileSync(path.join(ws, "src", "a.js"), "// a\n");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  MB.grantConsent(ws, "test");
  if (MR.initTopologyForBootstrap(ws).st !== "created") throw new Error("init 실패");
  return { ws, topo: MR.readTopoExFor(ws).topo };
}
function livePatch(ws, op, fields) {
  const topo = MR.readTopoExFor(ws).topo;
  const idx = MP.decisionIndexFor(ws, topo.mapId);
  const pol = MP.policyStateFor(ws, topo.mapId);
  const ah = MP.authorityOf(PM.mapHashOf(topo), idx).ah;
  const p = {
    schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId,
    basis: MP.patchBasisFor(ws, topo), baseMapHash: PM.mapHashOf(topo), baseAuthorityHash: ah,
    baseDecisionContextHash: PM.decisionContextHashOf(ah, pol.pfh), baseDirtyFp: "",
    operation: op, payload: {}, readSet: {}, rationale: "perf", evidence: [{ kind: "code", ref: "src/a.js" }],
    ...(fields || {}),
  };
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  p.readSet = MP.buildReadSetFor(topo, p, { idx, pol, repoRoot: ws, fileHashOf: (ref) => { try { return sha(origRead(path.join(ws, ref), "utf8")); } catch { return null; } } });
  return PM.canonicalPatchV2(p);
}

console.log("[2] 지도 대기 기록 판독 — 형식 검사 기억 · 바뀐 파일만 다시 검사 · 돌려준 객체 고쳐도 오염 없음");
{
  const { ws, topo } = setup("pend");
  const node = topo.nodes[0];
  const ids = [];
  for (let i = 0; i < 3; i++) { const p = livePatch(ws, "rewrite_label", { targetId: node.id, payload: { to: { label: node.label + "-" + i }, expect: { label: node.label } } }); ok(MP.proposePatch(ws, p).ok, "(전제) 대기 기록 " + (i + 1)); ids.push(p.patchId); }
  let vCount = 0; const origV = PM.validatePatchV2; PM.validatePatchV2 = function () { vCount++; return origV.apply(this, arguments); };
  try {
    const a = MI.pendingRecordsFor(ws, topo.mapId);
    const v1 = vCount;
    const b = MI.pendingRecordsFor(ws, topo.mapId);
    ok(a.st === "ok" && a.records.length === 3 && b.st === "ok" && JSON.stringify(a) === JSON.stringify(b), "같은 결과(3건)");
    ok(v1 === 3 && vCount === 3, "두 번째 판독은 형식 검사를 다시 하지 않음(검사 " + v1 + "→" + vCount + "회)");
    b.records[0].lifecycle = "고친 값"; b.records[0].patch.rationale = "고침";
    const c = MI.pendingRecordsFor(ws, topo.mapId);
    ok(c.records[0].lifecycle !== "고친 값" && c.records[0].patch.rationale !== "고침", "돌려준 객체를 고쳐도 다음 판독에 섞이지 않음");
    // 한 건만 바꿔 끼우기(형식은 유효) → 그 한 건만 다시 검사
    const f0 = path.join(MP.dirsFor(ws, topo.mapId).pending, ids[1] + ".json");
    const rec = JSON.parse(origRead(f0, "utf8"));
    CL.atomicWrite(f0, JSON.stringify({ ...rec, lifecycle: "expired", expireCode: "superseded" }, null, 1));
    const before = vCount;
    const e = MI.pendingRecordsFor(ws, topo.mapId);
    ok(e.st === "ok" && e.records.find((r) => r.patch.patchId === ids[1]).lifecycle === "expired" && vCount - before === 1, "바꾼 한 건만 다시 검사하고 새 상태를 돌려줌(검사 +" + (vCount - before) + ")");
    // 형식 위반으로 바꿔 끼우면 종전 오류 문구
    CL.atomicWrite(f0, JSON.stringify({ ...rec, lifecycle: "이상한-상태" }, null, 1));
    const g = MI.pendingRecordsFor(ws, topo.mapId);
    ok(g.st === "error" && g.error === "pending lifecycle 위반(" + ids[1] + ".json)", "형식 위반=종전 오류 문구(" + g.error + ")");
    CL.atomicWrite(f0, "{깨짐");
    const h = MI.pendingRecordsFor(ws, topo.mapId);
    ok(h.st === "error" && h.error === "pending 손상(" + ids[1] + ".json: invalid)", "해석 실패=종전 오류 문구");
  } finally { PM.validatePatchV2 = origV; }
}

console.log("[3] 지도 결정 색인 — 형식 검사 기억 · 같은 결과");
{
  const { ws, topo } = setup("dec");
  // 결정 파일 만들기 — 기존 p9 시험과 같은 '의도 정책 만들기'(사용자 선택 근거)로 적용
  const pol = {
    policyId: crypto.randomUUID(), mapId: topo.mapId, scope: "project",
    predicateExpr: { version: 1, kind: "op-class", opClass: "rewrite_label" },
    predicateDescription: "같은 라벨 변경에 apply", chosenMeaning: { version: 1, disposition: "apply", opClass: "rewrite_label" },
    createdFromDecision: crypto.randomUUID(),
    verification: { kind: "historyless", basisFp: PM.structuralHashOf(topo), inventoryFp: PM.opHashOf(topo.inventory) }, active: true,
  };
  const cardId = crypto.randomUUID();
  const p = livePatch(ws, "create_intent_policy", { payload: { policy: pol }, evidence: undefined, authorizationRefs: [{ kind: "user-choice", ref: cardId }], rationale: "policy perf" });
  const ap = MP.proposePatch(ws, p).ok && MP.classifyPatch(ws, topo.mapId, p.patchId).ok && MP.applyPatch(ws, topo.mapId, p.patchId, { preCutover: true, resolutionRef: cardId });
  ok(!!(ap && ap.ok), "(전제) 결정 파일 1건 생성: " + JSON.stringify(ap && { ok: ap.ok, error: ap.error }));
  const topo2 = MR.readTopoExFor(ws).topo;
  let dCount = 0; const origD = PM.validateDecisionAny; PM.validateDecisionAny = function () { dCount++; return origD.apply(this, arguments); };
  try {
    const a = MP.decisionIndexFor(ws, topo2.mapId);
    const d1 = dCount;
    const b = MP.decisionIndexFor(ws, topo2.mapId);
    ok(JSON.stringify(a) === JSON.stringify(b) && (a.st === "ok" || a.st === "none"), "같은 색인 결과(" + a.st + ")");
    ok(d1 >= 1 && dCount === d1, "두 번째 색인은 형식 검사를 다시 하지 않음(" + d1 + "→" + dCount + "회)");
    const dir = path.join(ws, "project-map", "decisions");
    const name = fs.readdirSync(dir).find((x) => x.endsWith(".json"));
    // 해석은 되지만 형식을 어기는 내용으로 바꿔 끼우기 → 형식 검사 기억이 옛 '통과'를 쓰면 안 됨
    const good = JSON.parse(origRead(path.join(dir, name), "utf8"));
    const bad = { ...good }; delete bad.patch;
    CL.atomicWrite(path.join(dir, name), JSON.stringify(bad, null, 1));
    const s = MP.decisionIndexFor(ws, topo2.mapId);
    ok(s.st === "error" && s.error.startsWith("decision 스키마 위반(" + name + ")"), "형식을 어기게 바꿔 끼우면 다시 검사해 종전 오류(" + (s.error || s.st) + ")");
    CL.atomicWrite(path.join(dir, name), JSON.stringify(good, null, 1));
    ok(JSON.stringify(MP.decisionIndexFor(ws, topo2.mapId)) === JSON.stringify(a), "원래 내용으로 되돌리면 원래 결과");
    CL.atomicWrite(path.join(dir, name), "{깨짐");
    const c = MP.decisionIndexFor(ws, topo2.mapId);
    ok(c.st === "error" && c.error === "decision 파일 손상(" + name + ")", "바꿔 끼운 손상 파일=종전 오류(기억이 가리지 않음)");
  } finally { PM.validateDecisionAny = origD; }
}

console.log("[4] 작업 기록 폴더 이름 기억(nsKeyFor) — 원래 계산(canonicalIdentityFor)과 언제나 같은 값");
{
  const git = (cwd, ...a) => spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, encoding: "utf8", windowsHide: true });
  const same = (repo, tag) => { const a = MP.nsKeyFor(repo), b = MP.canonicalIdentityFor(repo).nsKey; ok(a === b, "같은 이름 — " + tag); };
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_nsk_"));
  same(d, "git 아닌 폴더");
  if (git(os.tmpdir(), "--version").status !== 0) ok(true, "(git 없음 — git 경우 생략)");
  else {
    git(d, "init", "-q"); git(d, "symbolic-ref", "HEAD", "refs/heads/main"); same(d, "git 시작 직후(커밋 전 — 종전과 같이 git 아닌 이름)");
    fs.writeFileSync(path.join(d, "a.txt"), "a"); git(d, "add", "-A"); git(d, "commit", "-q", "-m", "1"); same(d, "첫 커밋 뒤(이름 바뀜)");
    const k1 = MP.nsKeyFor(d);
    git(d, "checkout", "-q", "-b", "feat"); same(d, "브랜치 전환");
    ok(MP.nsKeyFor(d) !== k1, "브랜치가 바뀌면 이름도 바뀜");
    fs.writeFileSync(path.join(d, "a.txt"), "b"); git(d, "commit", "-q", "-am", "2"); same(d, "같은 브랜치 커밋(이름 그대로)");
    const h = git(d, "rev-parse", "HEAD~1").stdout.trim(); git(d, "checkout", "-q", h); same(d, "분리 상태");
    git(d, "checkout", "-q", "feat"); same(d, "브랜치로 복귀");
    git(d, "pack-refs", "--all"); same(d, "참조 압축 뒤");
    // 기억이 git 명령을 줄이는지(같은 상태 반복 호출에 git 명령 0) — 감싼 실행 함수로 실제 횟수를 센다
    let spawns = 0;
    MP.nsKeyFor(d);
    globalThis.__spawnHook = (cmd) => { if (cmd === "git") spawns++; return null; };
    try { for (let i = 0; i < 20; i++) MP.nsKeyFor(d); } finally { globalThis.__spawnHook = null; }
    ok(spawns === 0, "같은 상태 반복 20회에 git 명령 " + spawns + "회");
    let spawnsCanon = 0;
    globalThis.__spawnHook = (cmd) => { if (cmd === "git") spawnsCanon++; return null; };
    try { MP.canonicalIdentityFor(d); } finally { globalThis.__spawnHook = null; }
    ok(spawnsCanon >= 3, "(대조) 기억 없는 계산은 git 명령을 실제로 부름 — 세기 장치가 동작함(" + spawnsCanon + "회)");
    // 검증 1판 blocker f-d6ca019e: 상위 저장소 안 하위 폴더에 저장소를 새로 만들면 새 이름
    const sub = path.join(d, "sub");
    fs.mkdirSync(sub, { recursive: true });
    same(sub, "상위 저장소 안 하위 폴더");
    const kSub0 = MP.nsKeyFor(sub);
    git(sub, "init", "-q"); git(sub, "symbolic-ref", "HEAD", "refs/heads/main");
    fs.writeFileSync(path.join(sub, "s.txt"), "s"); git(sub, "add", "-A"); git(sub, "commit", "-q", "-m", "s");
    same(sub, "하위 폴더에 저장소를 새로 만든 뒤(상위 HEAD 그대로)");
    ok(MP.nsKeyFor(sub) !== kSub0, "새 저장소 경계를 알아채 이름이 바뀜");
    const kSub1 = MP.nsKeyFor(sub);
    git(sub, "checkout", "-q", "-b", "other"); // 하위 저장소의 브랜치 전환 — 상위 저장소 HEAD 는 그대로
    same(sub, "하위 저장소에서 브랜치를 바꾼 뒤(하위 저장소의 HEAD 를 봐야 함)");
    ok(MP.nsKeyFor(sub) !== kSub1, "하위 저장소 브랜치가 바뀌면 이름도 바뀜");
    let spawnsSub = 0;
    MP.nsKeyFor(sub);
    globalThis.__spawnHook = (cmd) => { if (cmd === "git") spawnsSub++; return null; };
    try { for (let i = 0; i < 5; i++) MP.nsKeyFor(sub); } finally { globalThis.__spawnHook = null; }
    ok(spawnsSub === 0, "하위 저장소도 같은 상태 반복 호출이면 git 명령 " + spawnsSub + "회(새 git 위치를 기억함)");
    // 검증 1판 blocker f-2859bf61: git 판독이 잠깐 실패해 나온 대체 이름을 기억하지 않음
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_nsk2_"));
    git(d2, "init", "-q"); git(d2, "symbolic-ref", "HEAD", "refs/heads/main");
    fs.writeFileSync(path.join(d2, "a.txt"), "a"); git(d2, "add", "-A"); git(d2, "commit", "-q", "-m", "1");
    let failed = 0;
    globalThis.__spawnHook = (cmd, args) => { if (cmd === "git" && args.includes("rev-parse") && args[args.length - 1] === "HEAD" && !args.includes("--abbrev-ref") && failed === 0) { failed++; return { status: 128, stdout: "", stderr: "timeout 흉내", pid: 0, output: [] }; } return null; };
    let kFail;
    try { kFail = MP.nsKeyFor(d2); } finally { globalThis.__spawnHook = null; }
    const kOk = MP.canonicalIdentityFor(d2).nsKey;
    ok(failed === 1 && kFail !== kOk, "(전제) 실패를 주입한 그 호출은 대체 이름(" + kFail + " ≠ " + kOk + ")");
    ok(MP.nsKeyFor(d2) === kOk, "회복 뒤 다음 호출은 정상 이름(실패 때 이름을 기억하지 않음)");
    // 검증 2판 f-562cc877: HEAD 판독은 되는데 브랜치 이름·공용 폴더 판독만 잠깐 실패한 경우도 대체 이름을 기억하지 않음
    for (const [tag, isTarget] of [
      ["브랜치 이름", (args) => args.includes("--abbrev-ref")],
      ["공용 폴더", (args) => args[args.length - 1] === "--git-common-dir" && !args.includes("--absolute-git-dir")],
    ]) {
      const dx = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_nsk3_"));
      git(dx, "init", "-q"); git(dx, "symbolic-ref", "HEAD", "refs/heads/main");
      fs.writeFileSync(path.join(dx, "a.txt"), "a"); git(dx, "add", "-A"); git(dx, "commit", "-q", "-m", "1");
      let fx = 0, after = 0;
      globalThis.__spawnHook = (cmd, args) => { if (cmd === "git" && isTarget(args) && fx === 0) { fx++; return { status: 128, stdout: "", stderr: "timeout 흉내", pid: 0, output: [] }; } return null; };
      let kx;
      try { kx = MP.nsKeyFor(dx); } finally { globalThis.__spawnHook = null; }
      const kxOk = MP.canonicalIdentityFor(dx).nsKey;
      ok(fx === 1 && kx !== kxOk, "(전제) " + tag + " 판독 1회 실패를 주입한 그 호출은 대체 이름(" + kx + " ≠ " + kxOk + ")");
      globalThis.__spawnHook = (cmd) => { if (cmd === "git") after++; return null; };
      let kx2;
      try { kx2 = MP.nsKeyFor(dx); } finally { globalThis.__spawnHook = null; }
      ok(kx2 === kxOk && after > 0, tag + " 판독 실패 뒤 회복하면 다음 호출이 git 에 다시 묻고 정상 이름(git 명령 " + after + "회)");
      ok(MP.nsKeyFor(dx) === kxOk, tag + " — 그다음 호출도 정상 이름(정상 결과는 기억)");
    }
    // 검증 3판 f-61e02f9a: 기억한 뒤 브랜치와 같은 이름의 태그·원격 참조가 생기면 git 의 짧은 브랜치 이름이 'heads/<이름>' 으로 바뀐다
    {
      const dt = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_nsk4_"));
      git(dt, "init", "-q"); git(dt, "symbolic-ref", "HEAD", "refs/heads/main");
      fs.writeFileSync(path.join(dt, "a.txt"), "a"); git(dt, "add", "-A"); git(dt, "commit", "-q", "-m", "1");
      const kBefore = MP.nsKeyFor(dt); MP.nsKeyFor(dt);
      let sp0 = 0;
      globalThis.__spawnHook = (cmd) => { if (cmd === "git") sp0++; return null; };
      try { MP.nsKeyFor(dt); } finally { globalThis.__spawnHook = null; }
      ok(sp0 === 0 && kBefore === MP.canonicalIdentityFor(dt).nsKey, "(전제) 태그 전 이름을 기억함(git 명령 0회)");
      git(dt, "tag", "main");
      const kTagCanon = MP.canonicalIdentityFor(dt).nsKey;
      ok(kTagCanon !== kBefore, "(전제) 같은 이름 태그를 만들면 기억 없는 계산의 이름이 바뀜(git 이 'heads/main' 으로 답함)");
      same(dt, "기억한 뒤 같은 이름 태그를 만듦");
      same(dt, "같은 이름 태그가 있는 동안 다시 호출");
      git(dt, "pack-refs", "--all");
      same(dt, "그 태그를 압축 참조로 옮긴 뒤");
      git(dt, "tag", "-d", "main");
      same(dt, "태그를 지운 뒤");
      ok(MP.nsKeyFor(dt) === kBefore, "태그를 지우면 처음 이름으로 돌아옴");
      let sp1 = 0;
      MP.nsKeyFor(dt);
      globalThis.__spawnHook = (cmd) => { if (cmd === "git") sp1++; return null; };
      try { MP.nsKeyFor(dt); } finally { globalThis.__spawnHook = null; }
      ok(sp1 === 0, "겹치는 참조가 사라지면 다시 기억함(git 명령 " + sp1 + "회)");
      // 원격 참조 + git 설정: 덜 엄격(false)이면 'main' · 엄격(true · 기본)이면 'heads/main' — 겹치는 참조가 있는 동안은 기억하지 않아 설정이 바뀌어도 맞음
      git(dt, "config", "core.warnAmbiguousRefs", "false");
      git(dt, "update-ref", "refs/remotes/main", "HEAD");
      const kLoose = MP.canonicalIdentityFor(dt).nsKey;
      same(dt, "원격 참조가 있고 덜 엄격한 설정");
      same(dt, "같은 상태로 다시 호출");
      git(dt, "config", "core.warnAmbiguousRefs", "true");
      const kStrict = MP.canonicalIdentityFor(dt).nsKey;
      ok(kLoose !== kStrict, "(전제) 설정만 바꿔도 기억 없는 계산의 이름이 바뀜(" + kLoose + " → " + kStrict + ")");
      same(dt, "설정을 엄격하게 바꾼 뒤(참조 파일은 그대로)");
    }
    const t1 = path.join(MP.pipeRootFor(d)), t2 = path.join(CL.BRIDGE_DIR, "map-pipeline", MP.canonicalIdentityFor(d).nsKey);
    ok(t1 === t2, "작업 기록 폴더 경로가 종전 계산과 같음");
  }
}

console.log("[5] 정기 처리와 화면 계산 나누기 — 컴파일 산출물을 가짜 화면으로 실제 실행");
{
  // 하네스 홈(=이 시험의 임시 폴더)에 브릿지를 깔고, 지도 대기 모듈만 호출을 세는 가짜로 바꾼다
  for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) if (f.endsWith(".js")) fs.copyFileSync(path.join(ROOT, "bridge", f), path.join(T_HOME, f));
  fs.writeFileSync(path.join(T_HOME, "map-intent.js"), [
    "const c = globalThis.__perfMI || (globalThis.__perfMI = { recovery: 0, sweep: 0, dashboard: 0 });",
    "const base = {",
    "  collectRecoveryState: () => { c.recovery++; return { ok: true, topologyState: 'ok', mapId: '00000000-0000-4000-8000-000000000000' }; },",
    "  sweepIntentAuto: () => { c.sweep++; return { ok: true, outcome: 'none', scanned: 0, applied: 0, declined: 0, conflicts: 0, errors: 0 }; },",
    "  collectIntentDashboard: () => { c.dashboard++; return { cards: [] }; },",
    "};",
    "module.exports = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => null) });",
  ].join("\n"));
  // 검증 1판 지적 3: 지도 자동 전환·전환 뒤 리로드 고지도 정기 처리 몫 — 전환 모듈·확정층 판독만 호출을 세는 가짜로 감싼다
  // (mode=null 이면 진짜 함수 그대로 — 위 지도 대기 단언들은 진짜 판정('no')을 거친다)
  fs.renameSync(path.join(T_HOME, "map-cutover.js"), path.join(T_HOME, "map-cutover-real.js"));
  fs.renameSync(path.join(T_HOME, "map-adapters.js"), path.join(T_HOME, "map-adapters-real.js"));
  fs.writeFileSync(path.join(T_HOME, "map-cutover.js"), [
    "const real = require('./map-cutover-real.js');",
    "const c = globalThis.__perfCO || (globalThis.__perfCO = { mode: null, runCode: 0, stayLegacy: false, pending: false, ledger: 'absent', assess: 0, run: 0, ack: 0 });",
    "module.exports = Object.assign({}, real, {",
    "  autoCutoverAssess: (repo) => { c.assess++; return c.mode === 'legacy-auto' ? { state: 'auto' } : real.autoCutoverAssess(repo); },",
    "  runCutover: () => { c.run++; if (c.runCode === 0) { if (!c.stayLegacy) c.mode = 'v2'; c.pending = true; } return c.runCode; },",
    "  autoNoticePendingFor: () => (c.pending ? { pending: true, legacyLedger: c.ledger } : { pending: false, legacyLedger: 'unknown' }),",
    "  autoNoticeLedgerFor: (repo) => (c.mode === null ? real.autoNoticeLedgerFor(repo) : c.ledger),",
    "  ackAutoCutoverNotice: () => { c.ack++; c.pending = false; return true; },",
    "  frozenLedgerProbeFor: (repo) => (c.mode === null ? real.frozenLedgerProbeFor(repo) : { state: 'ok', unmigratedTotal: 0 }),",
    "});",
  ].join("\n"));
  fs.writeFileSync(path.join(T_HOME, "map-adapters.js"), [
    "const real = require('./map-adapters-real.js');",
    "const c = globalThis.__perfCO || (globalThis.__perfCO = { mode: null, runCode: 0, stayLegacy: false, pending: false, ledger: 'absent', assess: 0, run: 0, ack: 0 });",
    "module.exports = Object.assign({}, real, { approvedViewFor: (repo) => (c.mode === null ? real.approvedViewFor(repo) : c.mode === 'v2' ? { source: 'v2', approved: [], totalItems: 0 } : { source: 'legacy', approved: [{ text: 'old' }], totalItems: 1 }) });",
  ].join("\n"));
  // [AUTO-LIVENESS §10 묶음 E · 3회차 보완] 정찰 효과 집계 — 화면이 부르는 view 호출 수를 세는 가짜(mode=null 이면 진짜 그대로)
  fs.renameSync(path.join(T_HOME, "scout-effect.js"), path.join(T_HOME, "scout-effect-real.js"));
  fs.writeFileSync(path.join(T_HOME, "scout-effect.js"), [
    "const real = require('./scout-effect-real.js');",
    "const c = globalThis.__perfSE || (globalThis.__perfSE = { mode: null, n: 0, ret: null, file: '' });",
    "module.exports = Object.assign({}, real, { view: (t, o) => { c.n++; return c.mode === null ? real.view(t, o) : c.ret; }, ledgerFileFor: (t) => (c.mode === null ? real.ledgerFileFor(t) : c.file) });",
  ].join("\n"));
  const infos = []; // 확장이 띄운 정보 알림(리로드 고지 포함)
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_ws_"));
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on" }));
  const Module = require("module"), EE = require("events"), cp = require("child_process");
  const origSpawn = cp.spawn; cp.spawn = function () { const c = new EE(); c.unref = () => {}; c.kill = () => {}; setImmediate(() => c.emit("exit", 0)); return c; }; // 실행기 띄우기 차단
  const noop = () => {};
  const cfg = { get: (_k, d) => d, update: async () => {}, inspect: () => undefined };
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === "then" ? undefined : deep()), apply: () => deep() });
  const vs = new Proxy({
    workspace: { workspaceFolders: [{ uri: { fsPath: ws }, name: "w", index: 0 }], getConfiguration: () => cfg, onDidChangeConfiguration: () => ({ dispose: noop }), onDidChangeWorkspaceFolders: () => ({ dispose: noop }) },
    window: { createOutputChannel: () => ({ appendLine: noop, append: noop, show: noop, dispose: noop }), showInformationMessage: async (m) => { infos.push(String(m)); return undefined; }, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined, createStatusBarItem: () => ({ show: noop, hide: noop, dispose: noop }) },
    env: { language: "ko", appRoot: "", appName: "VS Code" }, version: "1.129.1",
    Uri: { file: (p) => ({ fsPath: p, toString: () => p }), joinPath: (u, ...p) => ({ fsPath: path.join(u.fsPath, ...p) }), parse: (s) => ({ fsPath: s, toString: () => s }) },
    EventEmitter: class { constructor() { this.event = () => ({ dispose: noop }); } fire() {} dispose() {} },
    StatusBarAlignment: { Left: 1, Right: 2 }, ViewColumn: { One: 1 }, ConfigurationTarget: { Global: 1 }, ThemeColor: class {}, MarkdownString: class { constructor(v) { this.value = v; } appendMarkdown() { return this; } },
    extensions: { getExtension: () => undefined, all: [] }, commands: { executeCommand: async () => undefined, registerCommand: () => ({ dispose: noop }) },
  }, { get: (t, k) => (k in t ? t[k] : deep()) });
  const origLoad = Module._load;
  Module._load = function (req) { if (req === "vscode") return vs; return origLoad.apply(this, arguments); };
  let X = null;
  try {
    const file = path.join(ROOT, "out", "extension.js");
    const src = origRead(file, "utf8") + "\nmodule.exports.__up = runStateUpkeep; module.exports.__cs = computeState; module.exports.__D = Dashboard; module.exports.__lang = loadLangExt; module.exports.__bump = () => { mapLedgerBump++; }; module.exports.__rse = readScoutEffect;\n";
    const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(src, file);
    X = m.exports;
  } catch (e) { ok(false, "컴파일 산출물 불러오기 실패: " + (e && e.message)); }
  if (X) {
    const C = () => globalThis.__perfMI;
    const up = X.__up();
    ok(C().sweep === 1 && C().dashboard === 0 && up.intentBase && up.intentBase.recovery.mapId, "정기 처리=지도 대기 자동 반영 1회 · 화면용 정리 0회");
    X.__cs(20, up);
    ok(C().sweep === 1 && C().dashboard === 1, "화면 계산은 같은 차례 결과를 받아 자동 반영을 다시 하지 않음(화면용 정리만 1회)");
    X.__cs(20);
    ok(C().sweep === 2 && C().dashboard === 2, "정기 처리 결과 없이 부르면 그 안에서 한 번(종전 동작)");
    const posted = [];
    const fakeThis = (panel) => ({ panel, htmlLang: X.__lang(), cardDirty: false, cardDirtyAt: 0, turnsN: () => 20, html: () => "" });
    const mkPanel = (visible) => ({ visible, webview: { html: "", postMessage: (msg) => { posted.push(msg); return Promise.resolve(true); } } });
    X.__D.prototype.post.call(fakeThis(mkPanel(false)));
    ok(C().sweep === 3 && C().dashboard === 2 && posted.length === 0, "패널이 숨어 있으면 자동 반영은 돌고 화면 계산·전송은 안 함");
    X.__D.prototype.post.call(fakeThis(null));
    ok(C().sweep === 4 && C().dashboard === 2 && posted.length === 0, "패널이 없어도 자동 반영은 돎");
    X.__D.prototype.post.call(fakeThis(mkPanel(true)));
    ok(C().sweep === 5 && C().dashboard === 3 && posted.length === 1 && posted[0].type === "data", "패널이 보이면 자동 반영 1회+화면 계산 1회+전송 1회");
    // ── 검증 1판 지적 3: 지도 자동 전환·전환 뒤 리로드 고지도 패널과 무관하게 정기 처리가 한다 ──
    const CO = () => globalThis.__perfCO;
    const mkWs = (tag) => { const w = fs.mkdtempSync(path.join(os.tmpdir(), "perfup_" + tag + "_")); fs.writeFileSync(CL.contractFileFor(w, "ko"), JSON.stringify({ scoutMode: "on" })); return w; };
    const useWs = (w) => { vs.workspace.workspaceFolders = [{ uri: { fsPath: w }, name: "w", index: 0 }]; };
    const reset = (o) => Object.assign(CO(), { mode: null, runCode: 0, stayLegacy: false, pending: false, ledger: "absent", assess: 0, run: 0, ack: 0 }, o);
    const mapInfos = () => infos.filter((m) => m.includes("프로젝트 지도") || m.includes("Project Map")).length; // 메뉴 이름 변경(D-2026-11-07-ui-redesign) — 알림 문구도 새 이름
    const lastLedger = () => { const d = posted[posted.length - 1]; return d && d.data ? d.data.mapLedger : null; };
    ok(CO() && CO().run === 0 && mapInfos() === 0, "(전제) 위 단언들은 진짜 판정을 거쳐 전환·고지 0회");
    { // ① 옛 장부 확정층 + 동의할 내용 없음 — 패널이 숨어 있어도 전환·고지·수신 확인이 한 번씩
      useWs(mkWs("cutA")); reset({ mode: "legacy-auto" });
      const i0 = mapInfos(), p0 = posted.length;
      X.__D.prototype.post.call(fakeThis(mkPanel(false)));
      ok(CO().run === 1 && mapInfos() === i0 + 1 && CO().ack === 1 && posted.length === p0, "패널이 숨어 있어도 지도 자동 전환 1회·리로드 고지 1회·수신 확인 1회(화면 전송 0)");
      X.__D.prototype.post.call(fakeThis(null));
      ok(CO().run === 1 && mapInfos() === i0 + 1 && CO().ack === 1, "다음 차례(패널 없음)=이미 전환된 확정층이라 다시 전환·고지하지 않음");
      X.__D.prototype.post.call(fakeThis(mkPanel(true)));
      const ml = lastLedger();
      ok(posted.length === p0 + 1 && ml && ml.mapSource === "v2" && ml.mapAutoCutoverDone === true && ml.mapAutoCutoverLedger === "absent", "패널을 보이면 화면은 결과만 읽음 — 새 확정층·리로드 줄·고지 문구 재료(" + (ml && ml.mapSource) + ")");
      ok(CO().run === 1 && mapInfos() === i0 + 1 && CO().ack === 1, "화면 계산은 전환·고지·수신 확인을 하지 않음");
    }
    { // ② 패널이 보이는 차례에 전환되면 같은 차례 화면부터 새 확정층(종전 '같은 응답 재판독')
      useWs(mkWs("cutB")); reset({ mode: "legacy-auto", ledger: "present" });
      const i0 = mapInfos();
      X.__D.prototype.post.call(fakeThis(mkPanel(true)));
      const ml = lastLedger();
      ok(CO().run === 1 && mapInfos() === i0 + 1 && ml && ml.mapSource === "v2" && ml.mapAutoCutoverDone === true && ml.mapAutoCutoverLedger === "present", "같은 차례 화면이 전환 뒤 확정층·리로드 줄을 보임(" + (ml && ml.mapSource) + ")");
    }
    { // ②-나 화면 판독 기억(5초)이 남아 있는 사이에 전환돼도 같은 차례 화면부터 새 확정층(전환 성공=화면 기억 무효화)
      const realNow = Date.now; let now = realNow.call(Date); Date.now = () => now;
      try {
        useWs(mkWs("cutB2")); reset({ mode: "legacy-auto", runCode: 1 }); // 처음엔 전환 실패 → 옛 장부 그대로
        X.__D.prototype.post.call(fakeThis(mkPanel(false))); // 0초: 정기 처리가 시도(실패) — 그 결과를 5초 기억
        now += 3000;
        X.__D.prototype.post.call(fakeThis(mkPanel(true))); // 3초: 정기 처리 기억 적중 · 화면 판독(옛 장부)을 5초 기억
        const before = lastLedger();
        CO().runCode = 0; now += 2500;
        X.__D.prototype.post.call(fakeThis(mkPanel(true))); // 5.5초: 정기 처리 기억 만료 → 전환 성공 · 화면 기억은 아직 유효(3초에 만든 것)
        const after = lastLedger();
        ok(before && before.mapSource === "legacy" && CO().run === 2 && after && after.mapSource === "v2" && after.mapAutoCutoverDone === true, "화면 판독 기억이 남아 있어도 전환한 차례 화면부터 새 확정층(" + (before && before.mapSource) + "→" + (after && after.mapSource) + ")");
      } finally { Date.now = realNow; }
    }
    { // ③ 전환이 성공했는데 다시 읽은 확정층이 옛 장부 — 옛 장부를 공급하지 않음(종전 3차 blocker③)
      useWs(mkWs("cutC")); reset({ mode: "legacy-auto", stayLegacy: true });
      X.__D.prototype.post.call(fakeThis(mkPanel(true)));
      const ml = lastLedger();
      ok(CO().run === 1 && ml && ml.mapSource === "blocked" && ml.mapApproved === 0 && ml.mapText === "" && ml.mapAutoCutoverDone === true, "전환 성공 직후 옛 장부가 다시 읽히면 막힘 표시·승인 목록 비움·리로드 줄 유지(" + (ml && ml.mapSource) + ")");
    }
    { // ④ 전환 실패 — 종전 화면 판독의 5초 묶음과 같은 빈도(폴더 변경마다 다시 시도하지 않음)
      useWs(mkWs("cutD")); reset({ mode: "legacy-auto", runCode: 1 });
      const i0 = mapInfos();
      X.__D.prototype.post.call(fakeThis(null));
      ok(CO().run === 1 && mapInfos() === i0 && CO().ack === 0, "전환 실패=고지·수신 확인 없음");
      X.__D.prototype.post.call(fakeThis(null));
      ok(CO().run === 1, "5초 안 다음 차례=다시 시도하지 않음(종전 5초 캐시와 같은 빈도)");
      X.__bump();
      X.__D.prototype.post.call(fakeThis(null));
      ok(CO().run === 2, "개입 번호가 바뀌면(종전 캐시 열쇠와 같음) 다시 시도");
    }
    { // ⑤ 별도 프로세스(bootstrap)가 끝낸 전환의 미전달 고지 — 패널이 없어도 고지 1회+수신 확인
      useWs(mkWs("cutE")); reset({ mode: "v2", pending: true, ledger: "present" });
      const i0 = mapInfos();
      X.__D.prototype.post.call(fakeThis(null));
      ok(mapInfos() === i0 + 1 && CO().ack === 1 && CO().run === 0, "패널 없음=미전달 고지 1회·수신 확인 1회");
      X.__D.prototype.post.call(fakeThis(mkPanel(false)));
      ok(mapInfos() === i0 + 1 && CO().ack === 1, "수신 확인 뒤=다시 고지하지 않음");
      X.__D.prototype.post.call(fakeThis(mkPanel(true)));
      const ml = lastLedger();
      ok(ml && ml.mapSource === "v2" && ml.mapAutoCutoverDone === true && ml.mapAutoCutoverLedger === "present" && CO().ack === 1, "화면=리로드 줄·문구 재료만 읽음(수신 확인 추가 0)");
    }
    // ── 검증 2판 f-8c60921d: 수칙서 승인 지문 언어 칸 맞추기(자기치유)도 패널과 무관하게 정기 처리가 한다 ──
    for (const [tag, panelOf] of [["패널 없음", () => null], ["패널 숨김", () => mkPanel(false)], ["패널 보임", () => mkPanel(true)]]) {
      const wF = mkWs("env"); useWs(wF); reset({});
      fs.writeFileSync(path.join(wF, "verify-envelope.json"), JSON.stringify({ schema: "verify-envelope-v1", supportedEnv: ["한 사람이 자기 PC에서 쓰는 도구 — 예: 혼자 쓰는 노트북"], alwaysBlocker: ["되돌릴 수 없는 기록 파괴 — 예: 원본이 백업 없이 지워짐"], outOfScope: ["악의적 공격 — 예: 누군가 파일을 바꿔치기"] }, null, 1));
      const sha = CL.readVerifyEnvelope(wF).sha1;
      fs.writeFileSync(CL.contractFileFor(wF, "en"), JSON.stringify({ scoutMode: "on", envelopeHash: sha })); // 영어 칸에만 유효한 승인 지문
      const koHash = () => { try { return JSON.parse(fs.readFileSync(CL.contractFileFor(wF, "ko"), "utf8")).envelopeHash || null; } catch { return null; } };
      const p0 = posted.length;
      ok(!!sha && koHash() === null, "(전제 · " + tag + ") 한국어 칸에는 승인 지문 없음");
      X.__D.prototype.post.call(fakeThis(panelOf()));
      ok(koHash() === sha, tag + "에서도 승인 지문 언어 칸 맞추기가 돎(한국어 칸에 같은 지문 기록)");
      if (tag === "패널 보임") { const ev = posted.length === p0 + 1 && posted[posted.length - 1].data ? posted[posted.length - 1].data.envelope : null; ok(!!ev && typeof ev.label === "string" && ev.label.length > 0, "화면은 정기 처리가 계산한 수칙서 보기를 그대로 보냄"); }
      else ok(posted.length === p0, tag + "=화면 전송 0");
    }
  }
  if (X && typeof X.__rse === "function") {
    // 정찰 효과 상자(화면 계산 안) — 같은 파일 한 번만(규칙 ①) · 못 읽은 결과는 기억하지 않음(3회차 보완)
    const S = globalThis.__perfSE || (globalThis.__perfSE = { mode: null, n: 0, ret: null, file: "" });
    const lf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "perfup_se_")), "ledger.jsonl");
    fs.writeFileSync(lf, "{}\n");
    Object.assign(S, { mode: "fake", n: 0, ret: null, file: lf });
    const a1 = X.__rse(ws), a2 = X.__rse(ws);
    ok(a1 === null && a2 === null && S.n === 2, "장부 내용을 못 읽어 null 이면 기억하지 않고 다음 화면 계산에서 다시 읽음(view " + S.n + "번 — 반례: 1번·10분 동안 null)");
    S.ret = { samples: 1 };
    const a3 = X.__rse(ws), a4 = X.__rse(ws);
    ok(a3 && a3.samples === 1 && a4 === a3 && S.n === 3, "읽히면 그 집계를 기억 — 장부가 그대로면 다시 세지 않음(view " + S.n + "번)");
    fs.appendFileSync(lf, "{}\n");
    S.ret = { samples: 2 };
    const a5 = X.__rse(ws);
    ok(a5 && a5.samples === 2 && S.n === 4, "장부가 바뀌면(크기·수정 시각) 다시 셈(view " + S.n + "번)");
    Object.assign(S, { mode: null });
  } else ok(false, "정찰 효과 집계 함수를 컴파일 산출물에서 찾지 못함");
  Module._load = origLoad; cp.spawn = origSpawn;
  const ext = origRead(path.join(ROOT, "src", "extension.ts"), "utf8");
  const csBody = ext.slice(ext.indexOf("function computeState("), ext.indexOf("\nfunction ", ext.indexOf("function computeState(") + 20));
  ok(!/sweepIntentAuto\(|maybeSpawnEnrichExt\(|maybeAutoReprobe\(|syncBrainDriftFor\(|syncCodexImplementerAutoPin\(|readEnvelopeView\(|mapCutoverUpkeep\(/.test(csBody), "화면 계산 본문에 자동 처리(수칙서 보기·지도 자동 전환 포함) 직접 호출 0");
  const mlAt = ext.indexOf("function readMapLedgerUncached(");
  const mlBody = ext.slice(mlAt, ext.indexOf("\nfunction readMapLedger(", mlAt));
  ok(mlAt > 0 && mlBody.length > 1000 && !/runCutover\(|notifyAutoCutover\(|ackAutoCutoverNotice\(|autoCutoverNotified\.add\(/.test(mlBody), "지도 장부 읽기(화면) 본문에 전환·고지·수신 확인 호출 0");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
