/*
 * 자동 보강 묶음 3-가(2026-10-27 · docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §4): 꽉 찬 지도의 교체 연결 빈틈 ·
 * 요청 조각에서 내려간 칸 빼기 · 앵커 되돌아감에서 지운 파일 빼기.
 * (60칸 실제 지도 전체 흐름은 tests/map-rotation.test.js [18] — 60칸 견본을 그 파일이 이미 만든다)
 */
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "err_home_"));
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const CL = require("../bridge/contract-lib.js");
const PM = require("../bridge/project-map.js");
const ME = require("../bridge/map-enrich.js");
const EP = require("../bridge/enrich-providers.js");
const MRot = require("../bridge/map-rotation.js");
const RD = require("../bridge/map-reader.js");

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log("  ✅ " + name); } else { fail++; console.log("  ❌ " + name); } }
const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ST = (lc, conf) => ({ lifecycle: lc || "active", implementation: "runtime", confidence: conf || "candidate" });
const fileNode = (i, lc, p) => ({ id: U(1000 + i), label: "m" + i, entityType: "file", roles: [], state: ST(lc), anchors: [{ kind: "code", path: p || "src/m" + i + ".js" }] });
const CAP = PM.MAX_FILE_NODES;
const PER = PM.ENRICH_ADD_NODE_PER_ROUND;
const put = (root, rel, body) => { const f = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const git = (cwd, ...args) => spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", windowsHide: true });
const gitOk = git(os.tmpdir(), "--version").status === 0;
const D = 86400;
const POL = { enabled: true, protectDays: 14, hubMinDegree: 3 };

console.log("[1] 방출 후보 목록(순수) — 첫 번째=종전 후보 · 추가 보호(칸·경로)");
{
  const now = 1_800_000_000;
  const nodes = [0, 1, 2, 3, 4].map((i) => fileNode(i));
  nodes[1].state = ST("active", "confirmed");
  const edges = [1, 2, 3].map((k) => ({ id: U(3000 + k), from: U(1001), to: U(1000 + (k === 1 ? 0 : k === 2 ? 2 : 4)), relation: "calls", state: ST("active") }));
  const topo = { nodes, edges };
  const ages = new Map([["src/m0.js", now - 100 * D], ["src/m1.js", now - 200 * D], ["src/m2.js", now - 5 * D], ["src/m3.js", now - 300 * D]]); // m4 시각 미상
  const all = MRot.rotateCandidates(topo, ages, POL, now);
  ok(all.map((c) => c.path).join(",") === "src/m3.js,src/m0.js", "후보=오래된 순(m3·m0) — 확정 허브(m1)·최근(m2)·시각 미상(m4) 보호: " + all.map((c) => c.path).join(","));
  ok(MRot.rotateCandidate(topo, ages, POL, now).id === all[0].id, "rotateCandidate=목록 첫 번째(종전 결과 그대로)");
  ok(MRot.rotateCandidates(topo, ages, POL, now, { ids: new Set([U(1003)]) }).map((c) => c.path).join(",") === "src/m0.js", "칸 보호(ids) → m3 제외");
  ok(MRot.rotateCandidates(topo, ages, POL, now, { paths: new Set(["src/m0.js"]) }).map((c) => c.path).join(",") === "src/m3.js", "경로 보호(paths) → m0 제외");
  const probe = { ages, policy: POL, nowSec: now, wt: ["src/m3.js"] };
  ok(MRot.rotationRoomWith(topo, probe) === 1 && MRot.rotationRoomWith(topo, probe, { ids: [U(1000)] }) === 0, "같은 판독(probe)으로 다시 세기 — 커밋 안 된 수정(m3)은 늘 보호 · 보호 배열도 받음");
  ok(MRot.rotationRoomWith(topo, null) === 0, "판독 없음=0");
}

console.log("[2] 교체로 비울 수 있는 칸 수(판독) — git 없음=0 · 꺼짐=0 · 후보 수 · 커밋 안 된 수정 보호 · 보호 경로");
{
  const nogit = fs.mkdtempSync(path.join(os.tmpdir(), "err_nogit_"));
  put(nogit, "src/m0.js", "// m0\n");
  const t0 = { nodes: [fileNode(0)], edges: [] };
  const r0 = MRot.rotationRoomFor(nogit, nogit, t0);
  ok(r0.room === 0 && r0.reason === "no-git" && r0.probe === null, "커밋 기록 없는 프로젝트=교체 가능 0(no-git) — 새 칸을 열지 않음: " + JSON.stringify({ room: r0.room, reason: r0.reason }));
  if (gitOk) {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "err_git_"));
    git(ws, "init", "-q");
    for (let i = 0; i < 6; i++) put(ws, "src/m" + i + ".js", "// m" + i + "\n");
    git(ws, "add", "-A");
    spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "old", "--date", "2020-01-01T00:00:00"], { cwd: ws, env: { ...process.env, GIT_COMMITTER_DATE: "2020-01-01T00:00:00", GIT_AUTHOR_DATE: "2020-01-01T00:00:00" }, windowsHide: true });
    const topo = { nodes: [0, 1, 2, 3, 4, 5].map((i) => fileNode(i)), edges: [] };
    const r1 = MRot.rotationRoomFor(ws, ws, topo);
    ok(r1.room === 6 && r1.reason === "ok" && r1.probe && r1.probe.ages.size === 6, "오래된 커밋 6칸=교체 가능 6: " + JSON.stringify({ room: r1.room, reason: r1.reason }));
    ok(MRot.rotationRoomFor(ws, ws, topo, { protect: { paths: ["src/m0.js", "src/m1.js"] } }).room === 4, "이번 라운드의 바뀐 파일(보호 경로) 2개 → 4");
    const v0 = MRot.pickVictim(ws, topo, POL);
    ok(v0 && v0.path === "src/m0.js", "(전제) 고치기 전 첫 방출 후보=m0(같은 커밋 시각 → id 순): " + (v0 && v0.path));
    put(ws, "src/m0.js", "// m0 editing\n");
    const wt = MRot.workingTreeModified(ws);
    ok(wt && wt.has("src/m0.js") && wt.size === 1, "커밋 안 된 수정 판독(추적 파일만): " + JSON.stringify(wt && [...wt]));
    ok(MRot.rotationRoomFor(ws, ws, topo).room === 5, "커밋 안 된 수정(m0)은 '최근 변경'으로 보호 → 5");
    const v = MRot.pickVictim(ws, topo, POL);
    ok(v && v.path === "src/m1.js", "방출 후보 고르기도 같은 보호(고치는 중인 m0 대신 다음 후보 m1): " + (v && v.path));
    const vP = MRot.pickVictim(ws, topo, POL, { ids: new Set([v.id]) });
    ok(vP && vP.path === "src/m2.js", "추가 보호(칸)를 넘기면 그다음 후보(m2): " + (vP && vP.path));
    put(ws, "src/new.js", "// untracked\n");
    ok(MRot.workingTreeModified(ws).size === 1, "새(미추적) 파일은 목록에 없음(시각 미상으로 이미 보호)");
    fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
    fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on", mapRotation: { enabled: false } }));
    const r2 = MRot.rotationRoomFor(ws, ws, topo);
    ok(r2.room === 0 && r2.reason === "disabled", "교체 꺼짐=0(disabled)");
    fs.rmSync(CL.contractFileFor(ws, "ko"));
    // [구현 검증 1판 blocker] 커밋 안 된 수정 판독 실패는 '수정 없음'이 아니다 — 교체 가능 0·방출 후보 없음(교체 미룸)
    const idx = path.join(ws, ".git", "index"), idxBak = fs.readFileSync(idx);
    fs.writeFileSync(idx, "garbage-index");
    const wtBad = MRot.workingTreeModified(ws);
    const rBad = MRot.rotationRoomFor(ws, ws, topo);
    const vBad = MRot.pickVictim(ws, topo, POL);
    ok(wtBad === null && rBad.room === 0 && rBad.reason === "worktree-unknown" && rBad.probe === null && vBad === null, "수정 판독 실패(목록 파일 손상) → 판독 null · 교체 가능 0(worktree-unknown) · 방출 후보 없음: " + JSON.stringify({ wt: wtBad, room: rBad.room, reason: rBad.reason, victim: vBad && vBad.path }));
    ok(MRot.gitLastCommitEpochs(ws, ["src/m1.js"], 5000).size === 1, "(대조) 같은 상태에서 커밋 시각 판독은 됨 — 실패는 수정 판독에만");
    fs.writeFileSync(idx, idxBak);
    ok(MRot.workingTreeModified(ws) !== null, "(복구) 목록 파일 되돌리면 판독 정상");
  } else ok(true, "(git 없음 — 판독 시험 생략)");
  ok(MRot.rotationRoomWith({ nodes: [fileNode(0)], edges: [] }, { ages: new Map([["src/m0.js", 1]]), policy: POL, nowSec: 1_800_000_000, wt: null }) === 0, "판독 재료의 수정 목록이 null(모름)이면 다시 세기도 0");
}

console.log("[2b] 재개 적용의 보호 경로 — 바뀐 파일을 몰라도 이 시도 기록(보낸 발췌·같은 답의 새 칸 앵커)으로 보호(구현 검증 1판 blocker)");
{
  const now = 1_800_000_000;
  // 활성 60칸 · 같은 답의 첫 새 칸 A(src/a-new.js — 오래전에 커밋됐지만 이번에 처음 지도에 들어온 파일)가 막 들어간 상태에서 두 번째 새 칸 직전 재개
  const nodes = Array.from({ length: CAP - 1 }, (_, i) => fileNode(i));
  const A = { ...fileNode(500, "active", "src/a-new.js") };
  const topo = { nodes: [...nodes, A], edges: [] };
  const ages = new Map([["src/a-new.js", now - 3000 * D], ...nodes.map((n, i) => [n.anchors[0].path, now - (100 + i) * D])]);
  const items = [{ op: "add_node", payload: { node: { ...fileNode(900, "active", "src/a-new.js") } } }, { op: "add_node", payload: { node: { ...fileNode(901, "active", "src/b-new.js") } } }];
  const attempt = { excerptSent: [{ path: "src/a-new.js", fp: "0".repeat(40) }, { path: "src/b-new.js", fp: "gone" }] };
  const bare = MRot.rotateCandidate(topo, ages, POL, now, { ids: ME.itemRefIds(items), paths: new Set() });
  ok(bare && bare.path === "src/a-new.js", "(전제) 보호 경로가 비면 방금 넣은 A 가 첫 방출 후보: " + (bare && bare.path));
  const pp = ME.applyProtectPaths({ topo }, attempt, items); // 재개 상태=changed 없음
  ok(pp.includes("src/a-new.js") && pp.includes("src/b-new.js"), "재개(바뀐 파일 없음)에서도 보호 경로=보낸 발췌·새 칸 앵커: " + JSON.stringify(pp));
  const withP = MRot.rotateCandidate(topo, ages, POL, now, { ids: ME.itemRefIds(items), paths: new Set(pp) });
  ok(withP && withP.path !== "src/a-new.js", "시도 기록 보호로 A 대신 기존 칸이 후보: " + (withP && withP.path));
  const ppOld = ME.applyProtectPaths({ topo }, {}, items); // 옛 기록(excerptSent 없음)
  ok(ppOld.includes("src/a-new.js"), "옛 기록(보낸 목록 없음)이어도 같은 답의 새 칸 앵커는 보호");
  ok(JSON.stringify(ME.applyProtectPaths({ changed: ["src\\x.js"] }, null, [])) === JSON.stringify(["src/x.js"]), "바뀐 파일이 있으면 그대로 합류(경로 정규화)");
  const me = fs.readFileSync(path.join(__dirname, "..", "bridge", "map-enrich.js"), "utf8");
  ok(me.includes("paths: applyProtectPaths(st, a, items)") && me.includes("rotationRoomForAttempt(repo, o, st, [...preSha.keys()])"), "적용 직전 교체=시도 기록 보호 · 호출 전 셈=보낼 발췌도 보호(적용 보호 ⊆ 검사 보호)");
}

console.log("[3] 응답 검사 — 자리=빈 칸+교체 가능 칸 · 같은 답이 가리키는 칸 보호");
{
  const now = Math.floor(Date.now() / 1000);
  const tFull = { nodes: Array.from({ length: CAP }, (_, i) => fileNode(i)), edges: [] };
  const add = (n) => ({ op: "add_node", payload: { node: fileNode(n, "active", "src/new" + n + ".js") }, evidence: [{ file: "src/new" + n + ".js", quote: "q" }] });
  const items3 = [add(90), add(91), add(92)].slice(0, PER);
  const probe2 = { ages: new Map([["src/m0.js", now - 100 * D], ["src/m1.js", now - 90 * D]]), policy: POL, nowSec: now, wt: [] };
  const ctxBase = { changed: items3.map((it) => it.payload.node.anchors[0].path) };
  const v0 = ME.validateEnrichResult({ schema: "enrich-result-v1", items: items3 }, tFull, ctxBase, { perItem: true });
  ok(v0.ok === false && (v0.dropped || []).length === items3.length && v0.dropped.every((d) => d.stage === "cap"), "교체 재료 없음=종전(60/60 → 새 칸 전부 상한 제외)");
  const v1 = ME.validateEnrichResult({ schema: "enrich-result-v1", items: items3 }, tFull, { ...ctxBase, rotationProbe: { probe: probe2, protectPaths: [] } }, { perItem: true });
  ok(v1.ok === true && v1.items.length === Math.min(2, items3.length) && (v1.dropped || []).filter((d) => d.stage === "cap").length === items3.length - Math.min(2, items3.length), "교체 가능 2 → 새 칸 " + items3.length + "개 중 2개 통과(나머지 상한): " + JSON.stringify(v1.dropped));
  const rw = { op: "rewrite_label", targetId: U(1000), payload: { to: { label: "renamed m0" } }, evidence: [{ file: "src/m0.js", quote: "q" }], claims: [{ file: "src/m0.js", quote: "q", stance: "support" }] };
  const v2 = ME.validateEnrichResult({ schema: "enrich-result-v1", items: [rw, ...items3] }, tFull, { ...ctxBase, rotationProbe: { probe: probe2, protectPaths: [] } }, { perItem: true });
  ok(v2.ok === true && v2.items.filter((it) => it.op === "add_node").length === 1 && v2.items.some((it) => it.op === "rewrite_label"), "같은 답이 m0 를 손보면 m0 는 보호 → 교체 가능 1 → 새 칸 1개만: " + JSON.stringify(v2.items.map((it) => it.op)));
  const v3 = ME.validateEnrichResult({ schema: "enrich-result-v1", items: items3 }, tFull, { ...ctxBase, rotationProbe: { probe: probe2, protectPaths: ["src/m0.js", "src/m1.js"] } }, { perItem: true });
  ok(v3.ok === false && v3.dropped.every((d) => d.stage === "cap"), "보호 경로가 후보를 모두 덮으면 0 → 전부 상한");
  const vs = ME.validateEnrichResult({ schema: "enrich-result-v1", items: [add(90)] }, tFull, { ...ctxBase, rotationProbe: { probe: probe2, protectPaths: [] } });
  ok(vs.ok === true, "일괄(항목 단위 아님) 검사도 같은 합(60+1 ≤ 60+2)");
  const vs0 = ME.validateEnrichResult({ schema: "enrich-result-v1", items: [add(90)] }, tFull, ctxBase);
  ok(vs0.ok === false && vs0.detail && vs0.detail.kind === "file-cap" && Object.keys(vs0.detail).length === 4, "교체 재료 없음=종전 거부 · 거부 사유 모양 4칸 그대로");
  const t57 = { nodes: Array.from({ length: CAP - 3 }, (_, i) => fileNode(i)), edges: [] };
  const vf = ME.validateEnrichResult({ schema: "enrich-result-v1", items: items3 }, t57, ctxBase, { perItem: true });
  ok(vf.ok === true && vf.items.length === items3.length, "빈 칸이 충분하면 교체 재료와 무관(종전)");
}

console.log("[4] 요청문 — 교체 가능>0 이면 새 칸 견본 유지+자료 줄 · 0 이면 종전 자료 줄");
{
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "err_prompt_")); put(repo, "app.js", "// app\n");
  const nodesFull = Array.from({ length: CAP }, (_, i) => ({ ...fileNode(i), anchors: [{ kind: "code", path: "app.js" }] }));
  const pR = EP.buildEnrichPrompt({ repo, topo: { nodes: nodesFull, edges: [] }, changed: ["app.js"], rotation: { enabled: true, room: 7 } });
  const line = pR.split("\n").find((l) => l.includes("지도 상태")) || "";
  ok(pR.includes('"op":"add_node"') && line.includes("빈 칸 0 · 교체로 비울 수 있는 칸 7") && !/마라|하라/.test(line), "교체 가능 7 → 견본 유지 + '교체로 비울 수 있는 칸 7' 자료 줄(지시 문구 없음): " + line);
  const p0 = EP.buildEnrichPrompt({ repo, topo: { nodes: nodesFull, edges: [] }, changed: ["app.js"], rotation: { enabled: false, room: 0 } });
  ok(!p0.includes('"op":"add_node"') && p0.includes("지도 상태: 활성 file 노드 " + CAP + "/" + CAP + " · 빈 칸 0 — add_node 는 이번 라운드 출력 계약에 없음"), "교체 가능 0(커밋 기록 없음·후보 없음·꺼짐) → 종전대로 견본 없음+'빈 칸 0' 자료 줄");
  const pZ = EP.buildEnrichPrompt({ repo, topo: { nodes: nodesFull, edges: [] }, changed: ["app.js"], rotation: { enabled: true, room: 0 } });
  ok(!pZ.includes('"op":"add_node"'), "켜짐이어도 교체 가능 0 이면 견본 없음");
  const pHalf = EP.buildEnrichPrompt({ repo, topo: { nodes: nodesFull.slice(0, CAP - 1), edges: [] }, changed: ["app.js"], rotation: { enabled: true, room: 7 } });
  ok(pHalf.includes('"op":"add_node"') && !pHalf.includes("지도 상태:"), "빈 칸이 있으면 자료 줄 없음(종전 바이트)");
}

console.log("[5] 요청 조각 — 내려간 칸·그 간선 제외 + 고지 줄 · 내려간 칸 0 이면 종전 그대로");
{
  const WS = fs.mkdtempSync(path.join(os.tmpdir(), "err_slice_"));
  for (let i = 0; i < 6; i++) put(WS, `src/s${i}.js`, `내용 ${i}`);
  const node = (i, lc) => ({ id: "N" + i, label: "노드" + i, anchors: [{ path: `src/s${i}.js` }], ...(lc ? { state: { lifecycle: lc } } : {}) });
  const edge = (id, a, b, lc) => ({ id, from: "N" + a, to: "N" + b, relation: "calls", ...(lc ? { state: { lifecycle: lc } } : {}) });
  const mk = (nodes, edges) => ({ ok: true, source: "v2", mapId: "m1", nodes, edges, approved: [], degraded: [], decisions: [] });
  const live = RD.renderV2Slice(WS, {}, "ko", mk([node(0), node(1, "active")], [edge("E1", 0, 1)]));
  ok(!live.text.includes("내려간 칸") && live.mapItems.length === 2 && live.text.includes("[edge]"), "내려간 칸 없음=고지 줄 없음(종전)");
  const proj = mk([node(0), node(1, "deprecated"), node(2, "superseded"), node(3, "tombstoned"), node(4, "active")], [edge("E1", 0, 1), edge("E2", 0, 4), edge("E3", 4, 0, "deprecated")]);
  const r = RD.renderV2Slice(WS, {}, "ko", proj);
  const paths = r.mapItems.map((m) => m.path);
  ok(JSON.stringify(paths) === JSON.stringify(["src/s0.js", "src/s4.js"]), "살아 있는 칸만 실림(s0·s4): " + JSON.stringify(paths));
  const edgeLines = r.text.split("\n").filter((l) => l.startsWith("- [edge]"));
  ok(edgeLines.length === 1 && edgeLines[0].includes("노드0 -> 노드4"), "간선=끝이 살아 있고 자신도 살아 있는 것만(E2): " + JSON.stringify(edgeLines));
  ok(r.text.includes("(내려간 칸은 후보에서 뺌: node 3개 · edge 2개 — 지운·교체된·대체된 파일)"), "뺀 수 고지(조용한 생략 금지)");
  const en = RD.renderV2Slice(WS, {}, "en", proj);
  ok(en.text.includes("(retired entries left out of the candidates: 3 node(s), 2 edge(s)"), "영어 고지");
  const sel = RD.renderV2Slice(WS, {}, "ko", proj, "`src/s1.js` 와 `src/s0.js` 를 고쳐줘");
  ok(!sel.mapItems.some((m) => m.path === "src/s1.js") && sel.mapItems.some((m) => m.path === "src/s0.js"), "요청 기준 선별에서도 내려간 칸(s1)은 후보가 아님: " + JSON.stringify(sel.mapItems.map((m) => m.path)));
  const allGone = RD.renderV2Slice(WS, {}, "ko", mk([node(1, "deprecated")], []));
  ok(String(allGone.text || allGone).includes("내려간 칸은 후보에서 뺌: node 1개"), "전부 내려가 조각이 비어도 고지는 남음(기존 동봉 위임 텍스트에 합류)");
  // [구현 검증 1판 보완] 요청과 맞는 칸이 모두 내려간 칸 → 의도 축 0 으로 동봉 생략 — 그 생략 안내에도 뺀 수가 붙는다
  const gate = RD.renderV2Slice(WS, {}, "ko", mk([node(0), node(1, "deprecated"), node(4)], []), "`src/s1.js` 를 고쳐줘");
  ok(gate.mapItems.length === 0 && gate.text.includes("[Project MAP 동봉 생략]") && gate.text.includes("(내려간 칸은 후보에서 뺌: node 1개 · edge 0개"), "의도 축 0 생략 경로에도 내려간 칸 고지: " + JSON.stringify(gate.text));
  const gate0 = RD.renderV2Slice(WS, {}, "ko", mk([node(0), node(4)], []), "`src/zz.js` 를 고쳐줘");
  ok(gate0.text.includes("[Project MAP 동봉 생략]") && !gate0.text.includes("내려간 칸"), "내려간 칸 0 이면 생략 안내 종전 그대로");
}

console.log("[6] 앵커 되돌아감의 지운 파일 — 발췌 칸을 차지하지 않음(실행기 판정기)");
// 앵커 되돌아감은 '바뀐 파일 0'일 때만 일어난다(지운 사실이 바뀐 목록에 있으면 되돌아가지 않음 — 묶음 1·2). git 프로젝트에서
// 첫 보강 전에 삭제를 커밋하면 바뀐 목록이 비고(소화 기준점 없음) 지도 칸은 아직 그 파일을 가리킨다 — 이 경로를 재현한다.
if (gitOk) {
  const MRt = require("../bridge/map-runtime.js");
  const MB = require("../bridge/map-bootstrap.js");
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "err_gone_"));
  put(ws, "src/a.js", "// a\nexport const A = 1;\n");
  put(ws, "src/b.js", "// b\nexport const B = 1;\n");
  git(ws, "init", "-q"); git(ws, "add", "-A"); git(ws, "commit", "-q", "-m", "init");
  fs.mkdirSync(CL.CONTRACTS_DIR, { recursive: true });
  fs.writeFileSync(CL.contractFileFor(ws, "ko"), JSON.stringify({ scoutMode: "on", mapExcerpt: { files: 1, charsPerFile: 500 } }));
  MB.grantConsent(ws, "test");
  if (MRt.initTopologyForBootstrap(ws).st !== "created") throw new Error("init");
  if (MB.ensureQueue(ws, MRt.PM) !== true) throw new Error("queue");
  ME.grantEnrichConsent(ws, { ws, slot: "ko", selfAuto: true, paidMode: null });
  const topo = MRt.readTopoExFor(ws).topo;
  const anchors = (topo.nodes || []).flatMap((n) => (n.anchors || []).map((a) => a.path));
  ok(anchors.includes("src/a.js") && anchors.includes("src/b.js"), "(전제) 지도 앵커에 a·b: " + JSON.stringify(anchors));
  const ordered = EP.excerptFilesFor(topo, [], { files: 2, charsPerFile: 500 });
  const goneP = ordered.find((p) => p === "src/a.js" || p === "src/b.js");
  const other = goneP === "src/a.js" ? "src/b.js" : "src/a.js";
  ok(ordered[0] === goneP, "(전제) 지울 파일이 앵커 되돌아감 순서의 첫 칸: " + JSON.stringify(ordered));
  // 지도 폴더는 커밋하지 않는다(보강 입력 밖) — 삭제만 커밋해 바뀐 목록을 비운다
  git(ws, "rm", "-q", goneP); git(ws, "commit", "-q", "-m", "delete");
  const sent = [];
  const r = ME.runEnrich(ws, { ws, slot: "ko", mode: "self", readiness: { selfReady: true, economyReady: true, precisionReady: true, autoReady: true }, adapters: { self: (ctx) => { sent.push(EP.excerptFilesFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel)); return { ok: true, result: { schema: "enrich-result-v1", items: [] } }; } }, trigger: "test" });
  ok(sent.length === 1 && JSON.stringify(sent[0]) === JSON.stringify([other]), "지운 앵커(" + goneP + ")는 발췌 칸(1칸)을 차지하지 않고 남은 칸은 있는 파일(" + other + ")이 씀: " + JSON.stringify({ sent, outcome: r.outcome, reason: r.reason }));
} else ok(true, "(git 없음 — 생략)");

console.log("[7] 배선(소스) — 호출 전 1회 판독·요청문/응답 검사/적용이 같은 재료 · 배포 목록 · 체인");
{
  const me = fs.readFileSync(path.join(__dirname, "..", "bridge", "map-enrich.js"), "utf8");
  ok(me.includes("const room9 = rotationRoomForAttempt(repo, o, st, [...preSha.keys()]);") && me.includes("rotation: { enabled: room9.room > 0, room: room9.room }"), "실행기: 호출 전 1회 판독(보낼 발췌도 보호) → 요청문 rotation");
  ok(me.includes("rotationProbe: room9.probe ? { probe: room9.probe, protectPaths: room9.protectPaths } : null"), "응답 검사: 같은 판독 재료");
  ok(me.includes("protect: { ids: itemRefIds(items), paths: applyProtectPaths(st, a, items) }"), "적용 직전 교체: 같은 답이 가리키는 칸 · 시도 기록 보호 경로");
  ok(me.includes("if (free >= PMr.ENRICH_ADD_NODE_PER_ROUND) return { room: 0, reason: \"not-needed\""), "빈 칸이 라운드 상한 이상이면 git 판독 생략");
  ok(me.includes("screen: (p) => screen9.excluded(p) || goneNow9(p) || processedSame9(p)"), "판정기에 '지금 없는 파일'");
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  // 전체 시험 사슬 = test 와 test:* 스크립트(Windows 명령 줄 상한 때문에 여러 줄로 나눔 · 2026-12-18 CI)
  const chainAll = Object.keys((pkg && pkg.scripts) || {}).filter((k) => k === "test" || k.startsWith("test:")).map((k) => pkg.scripts[k]).join(" && ");
  ok(chainAll.includes("tests/enrich-rotation-room.test.js"), "전체 체인에 편입");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
