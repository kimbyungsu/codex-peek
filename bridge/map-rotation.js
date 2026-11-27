"use strict";
// [HARNESS-STRUCTURE-2026-09-11 §B2 (2)(3) · 사용자 결정 D2] 지도 칸 회전 — 사실 기반 내리기·복귀·필요 시 교체·보상.
// 원칙: 사람은 기준(상한·보호·켜기/끄기), 기계는 노동. 시간 경과만으로 지우지 않는다. 기록은 지우지 않는다(ab-5).
// 모든 상태 변경은 정규 패치 파이프라인(propose→classify→apply)을 지난다 — 검증기 안 변이 없음. 각 전이=독립 decision·WAL·스냅샷.
// 하네스 통로 표식: patch.provider="harness-git" · detectedBy ∈ FACT_DETECTED_BY · rationale 접두(file-gone@·renamed-to:·rotated-out@·revived@·rotation-reverted@).
// 근거: evidence [{kind:"git", ref:<커밋>}] — 정본 관문은 detectedBy 가 하네스 사실 판독 표식일 때만 git 근거를 코드 계열 대신 인정하고, 적용기가 커밋 실존을 검사한다.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const BR = __dirname;
const CL = require(path.join(BR, "contract-lib.js"));
const PM = () => require(path.join(BR, "project-map.js"));
const MP = () => require(path.join(BR, "map-pipeline.js"));
const MR = () => require(path.join(BR, "map-runtime.js"));

const HARNESS_PROVIDER = "harness-git";
const SCAN_PROVIDER = "harness-scan"; // [묶음 3-나 U-3] 커밋 기록 없는 프로젝트의 전수 스캔 사실 통로(detectedBy file-scan · 근거 kind scan)
const RATIONALE = { gone: "file-gone@", renamed: "renamed-to:", rotated: "rotated-out@", revived: "revived@", reverted: "rotation-reverted@" };
const DEFAULT_POLICY = { enabled: true, protectDays: 14, hubMinDegree: 3 }; // 사용자 설정(계약 mapRotation)이 덮어씀 — 기본값 고지 대상
const OID_RE = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;

function git(repo, args, timeout) {
  try { const r = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, ...args], { encoding: "utf8", timeout: timeout || 5000, windowsHide: true }); return r.status === 0 ? String(r.stdout || "") : null; } catch { return null; }
}
function headOf(repo) { const h = git(repo, ["rev-parse", "HEAD"], 3000); const s = h ? h.trim() : ""; return OID_RE.test(s) ? s : null; }
function objectFormatOf(repo) { const f = git(repo, ["rev-parse", "--show-object-format"], 3000); return f && f.trim() === "sha256" ? "sha256" : "sha1"; }
function short7(h) { return String(h || "").slice(0, 7); }
function normP(p) { return String(p || "").replace(/\\/g, "/"); }
function anchorPathOf(n) { return n && Array.isArray(n.anchors) && n.anchors[0] ? normP(n.anchors[0].path) : ""; }
function isOwn(p) { return normP(p).startsWith("project-map/"); }

// ── (2) 사실 판독: base..end 의 삭제(D)·이름변경(R) — `git diff --name-status -M -z`(NUL 구분·원문 경로) ──
function gitFactsSince(repo, baseHead, endHead) {
  if (!OID_RE.test(String(baseHead || "")) || !OID_RE.test(String(endHead || ""))) return null;
  if (baseHead === endHead) return { deleted: [], renamed: [], changed: [] };
  const out = git(repo, ["diff", "--name-status", "-M", "-z", baseHead + ".." + endHead], 5000);
  if (out === null) return null;
  const parts = out.split("\0");
  const deleted = [], renamed = [], changed = [];
  for (let i = 0; i < parts.length;) {
    const st = parts[i];
    if (!st) { i++; continue; }
    if (st[0] === "R" || st[0] === "C") { // R<score>\0old\0new
      const from = parts[i + 1], to = parts[i + 2]; i += 3;
      if (!from || !to) continue;
      if (st[0] === "R" && !isOwn(from)) renamed.push({ from: normP(from), to: normP(to) });
      if (!isOwn(to)) changed.push(normP(to));
    } else {
      const p = parts[i + 1]; i += 2;
      if (!p || isOwn(p)) continue;
      if (st[0] === "D") deleted.push(normP(p)); else changed.push(normP(p));
    }
  }
  return { deleted, renamed, changed };
}

// ── 정규 패치 조립·적용(보강 실행기의 toPatchV2 와 같은 기준 필드 — 하네스 표식만 다름) ──
function buildHarnessPatch(repo, topo, spec) {
  const pm = PM(), mp = MP();
  const idx = mp.decisionIndexFor(repo, topo.mapId);
  const pol = mp.policyStateFor(repo, topo.mapId);
  if (idx.st === "error" || pol.st !== "ok") return { ok: false, error: "state-read" };
  const { ah } = mp.authorityOf(pm.mapHashOf(topo), idx);
  let basis9;
  try { basis9 = mp.patchBasisFor(repo, topo); } catch (e) { if (e && e.code === "GIT_UNCERTAIN") return { ok: false, error: "git 조회 불가 — 다음에 다시", uncertain: true }; throw e; } // [4-가-1] 기준을 만들지 않음(실패로 받음 · 다음 실행에서 다시)
  const b = {
    schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId,
    basis: basis9, baseMapHash: pm.mapHashOf(topo),
    baseAuthorityHash: ah, baseDecisionContextHash: pm.decisionContextHashOf(ah, pol.pfh),
    baseDirtyFp: "", operation: spec.operation, payload: spec.payload, readSet: {},
    rationale: spec.rationale, evidence: spec.evidence, provider: spec.provider || HARNESS_PROVIDER, detectedBy: spec.detectedBy,
    ...(spec.targetId ? { targetId: spec.targetId } : {}),
  };
  b.readSet = mp.buildReadSetFor(topo, b, { idx, pol, repoRoot: repo, fileHashOf: (ref) => { try { return crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, ref))).digest("hex"); } catch { return null; } } });
  const patch = pm.canonicalPatchV2(b);
  const ve = pm.validatePatchV2(patch);
  if (ve.length) return { ok: false, error: "patch-invalid: " + ve[0] };
  return { ok: true, patch };
}
function applyHarnessPatch(repo, patch) {
  const mp = MP();
  const pr = mp.proposePatch(repo, patch);
  if (!pr.ok) return { ok: false, stage: "propose", error: (pr.errors && pr.errors[0]) || pr.stage || "propose-failed" };
  const cf = mp.classifyPatch(repo, patch.mapId, patch.patchId);
  if (!cf.ok) return { ok: false, stage: "classify", error: cf.error || "classify-failed" };
  // 정본 의미 검사(활성 상한 등)에 걸리면 분류가 needs-investigation 이 되고 적용기는 '해소 증거 없음'으로 거부한다 — 실제 사유(정본 오류 첫 줄)를 앞세워 돌려준다.
  if (cf.classification && cf.classification !== "auto") return { ok: false, stage: "classify", error: "classification=" + cf.classification + (cf.errors && cf.errors.length ? ": " + cf.errors[0] : ""), classification: cf.classification };
  const ap = mp.applyPatch(repo, patch.mapId, patch.patchId, { preCutover: true });
  if (!ap.ok) return { ok: false, stage: "apply", error: ap.error || ap.fail || ap.reasonCode || "apply-failed" };
  return { ok: true, decisionId: ap.decisionId || null };
}
function lifecyclePatch(repo, topo, node, to, expect, rationale, detectedBy, head, note) {
  return buildHarnessPatch(repo, topo, {
    operation: "set_state", targetId: node.id,
    payload: { to: { lifecycle: to }, expect: { lifecycle: expect } },
    rationale, detectedBy, evidence: [{ kind: "git", ref: head, note }],
  });
}
// 노드가 '하네스 사실 통로'로 내려간 것인지 — provenance.decisionId 의 결정 기록에서 patch.detectedBy·rationale 판독
// 이 노드를 deprecated 로 만든 결정 기록을 찾는다 — provenance.decisionId 는 '가장 최근 결정'이라 뒤에 add_evidence·add_anchor 같은 비상태 결정이
// 덮어쓸 수 있다(확인 검증 3판 blocker). 그래서 provenance 가 강등 결정이 아니면 결정 색인에서 이 노드를 겨냥한 set_state(→deprecated) 후보를 모으고,
// 후보가 둘 이상이면 시각(audit.ts)이 아니라 topology 해시 사슬(orderByChain: 현재 지도 해시에서 before←after 로 거슬러 처음 만나는 후보)로 정한다 —
// 같은 밀리초 기록·시계 흔들림에 순서가 뒤집히지 않고, 사슬이 끊기거나 모호하면 소유 아님(null)으로 닫는다(보관함 9b3def97d28c323a 주석 정정).
function readDecision(repo, did) { try { return JSON.parse(fs.readFileSync(path.join(repo, "project-map", "decisions", did + ".json"), "utf8")); } catch { return null; } }
function demotionOf(dec) {
  const p = dec && dec.patch;
  if (!p || p.operation !== "set_state") return null;
  const to = p.payload && p.payload.to;
  if (!to || to.lifecycle !== "deprecated") return null;
  return { decisionId: dec.decisionId, rationale: String(p.rationale || ""), detectedBy: p.detectedBy || null, ts: String((dec.audit && dec.audit.ts) || "") };
}
// 후보가 여럿이면 순서는 시각(audit.ts — 같은 밀리초에 두 결정이 적힐 수 있다: 확인 검증 4판 blocker)이 아니라 **topology 해시 사슬**로 정한다:
// 각 결정은 audit.topologyBeforeHash → topologyAfterHash 로 이어지고 현재 topology 의 mapHashOf 가 사슬 끝이다. 끝에서 거슬러 올라가
// 처음 만나는 후보가 '현재 강등의 원인'이다. 사슬이 끊겨 순서를 못 정하면 null(=소유 아님 → 되돌리지 않음·표식 회수) — 남의 강등을 뒤집는 쪽으로 기울지 않는다.
function orderByChain(repo, topo, candidates) {
  const pm = PM();
  const dir = path.join(repo, "project-map", "decisions");
  const byAfter = new Map();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("legacy")); } catch { return { ok: false }; }
  for (const f of files) {
    const d = readDecision(repo, f.slice(0, -5));
    if (!d || d.mapId !== topo.mapId || !d.audit) continue;
    const b = d.audit.topologyBeforeHash, a = d.audit.topologyAfterHash;
    if (!a || !b || a === b) continue; // topology 를 안 바꾼 결정(정책 op 등)은 사슬 진행이 없다 — 자기 고리 방지
    if (byAfter.has(a)) return { ok: false }; // 같은 after 해시가 둘=사슬 모호 — 순서 판정 포기
    byAfter.set(a, d);
  }
  const ids = new Map(candidates.map((c) => [c.decisionId, c]));
  let h = pm.mapHashOf(topo);
  for (let i = 0; i <= files.length; i++) {
    const d = byAfter.get(h);
    if (!d) return { ok: false }; // 현재 topology 가 어떤 결정의 결과도 아니거나 사슬 끊김
    if (ids.has(d.decisionId)) return { ok: true, decision: ids.get(d.decisionId) };
    h = d.audit.topologyBeforeHash;
  }
  return { ok: false };
}
// topoOrMapId: topology 객체(권장 — 사슬 순서 판정 가능) 또는 mapId 문자열(색인 조회만 — 후보가 둘 이상이면 순서 불명=null)
function demotionDecisionOf(repo, node, topoOrMapId) {
  if (!node) return null;
  const did = node.provenance && node.provenance.decisionId;
  const fast = did ? demotionOf(readDecision(repo, did)) : null;
  if (fast) return fast;
  const topo = topoOrMapId && typeof topoOrMapId === "object" ? topoOrMapId : null;
  const mapId = topo ? topo.mapId : (typeof topoOrMapId === "string" ? topoOrMapId : null);
  if (!mapId) return null; // 색인 조회에는 세대(mapId)가 필요 — 없으면 provenance 경로만
  try {
    const idx = MP().decisionIndexFor(repo, mapId);
    if (!idx || idx.st !== "ok") return null;
    const cands = [];
    for (const pr of idx.projections) {
      if (!pr || pr.operation !== "set_state" || !(pr.targetIds || []).includes(node.id)) continue;
      const d = demotionOf(readDecision(repo, pr.decisionId));
      if (d) cands.push(d);
    }
    if (!cands.length) return null;
    if (cands.length === 1) return cands[0];
    if (!topo) return null; // 순서를 정할 재료(현재 topology) 없음 — 모호=소유 아님
    const o = orderByChain(repo, topo, cands);
    return o.ok ? o.decision : null;
  } catch { return null; }
}
function harnessDeprecationOf(repo, node, topoOrMapId) {
  const pm = PM();
  const d = demotionDecisionOf(repo, node, topoOrMapId);
  if (!d || !(pm.FACT_DETECTED_BY || []).includes(d.detectedBy)) return null;
  return { rationale: d.rationale, detectedBy: d.detectedBy, decisionId: d.decisionId };
}
function readTopo(repo) { const t = MR().readTopoExFor(repo); return t.st === "ok" ? t.topo : null; }
// 이 강등이 '이 교체(head)'의 것인가 — 결정 기록의 detectedBy=rotation + rationale 의 커밋 표기 결속(확인 검증 blocker: lifecycle 만 보면 다른 결정의 강등을 회전 결과로 오인)
function rotationOwns(info, head) { return !!(info && info.detectedBy === "rotation" && info.rationale.startsWith(RATIONALE.rotated + short7(head) + " ")); }

// ── (2) 사실 기반 내리기: 삭제·이름변경된 경로의 활성 file 노드 → deprecated(정규 패치) ──
function applyFactTransitions(repo, facts, head, log) {
  const pm = PM();
  let topo = readTopo(repo);
  if (!topo) return { ok: false, error: "topology-unreadable", applied: [], failed: [] };
  const applied = [], failed = [];
  const work = [
    ...((facts && facts.deleted) || []).map((p) => ({ p, rationale: RATIONALE.gone + short7(head), note: "D " + p })),
    ...((facts && facts.renamed) || []).map((r) => ({ p: r.from, rationale: RATIONALE.renamed + r.to + "@" + short7(head), note: "R " + r.from + " -> " + r.to })),
  ];
  for (const w of work) {
    const n = (topo.nodes || []).find((x) => pm.isActiveFileNode(x) && anchorPathOf(x) === normP(w.p));
    if (!n) continue; // 이미 내려갔거나 지도에 없음 — 멱등
    const b = lifecyclePatch(repo, topo, n, "deprecated", "active", w.rationale, "git-name-status", head, w.note);
    if (!b.ok) { failed.push({ id: n.id, path: w.p, stage: "build", error: b.error }); continue; }
    const r = applyHarnessPatch(repo, b.patch);
    if (!r.ok) { failed.push({ id: n.id, path: w.p, stage: r.stage, error: r.error }); continue; }
    applied.push({ id: n.id, path: w.p, rationale: w.rationale, decisionId: r.decisionId });
    if (typeof log === "function") log({ route: "fact-transition", reason: w.note.startsWith("D") ? "file-gone" : "renamed", outcome: "applied", detail: w.p });
    const t2 = readTopo(repo); if (!t2) { failed.push({ id: null, path: null, stage: "topology", error: "topology-unreadable (remaining transitions skipped)" }); break; } topo = t2;
  }
  return { ok: true, applied, failed };
}
// ── 복귀: 하네스 통로로 내려간 노드가 (가) 삭제·이름변경분=파일 실존 (나) 교체분=이번 변경 목록에 포함이면 active 로 ──
// [§B2 3차] 되살리기도 새 칸 진입이다 — 활성 칸이 상한이면 덜 관련된 활성 칸 하나를 정규 패치로 내보내고 들어온다(rotateBeforeAdd 와 같은 후보 규칙).
// 내보낼 후보가 없거나(전부 보호) 교체가 꺼져 있으면 이번 실행은 '미룸'(deferred)으로 기록하고 실패로 치지 않는다 — 실패로 치면 소화 기준점이
// 영구히 멈춰 다음 실행이 같은 구간을 다시 먹고 같은 이유로 또 막힌다(확인 2026-09-12: 꽉 찬 지도+내려간 파일 재변경 = 기준점 정체).
// 미룬 파일은 다음에 다시 바뀔 때(변경 목록 포함) 다시 시도된다.
// opts.applyRevive(repo, patch)=시험 주입(되살리기 적용 실패 재현 — 내보낸 뒤 되돌림 분기)
function applyRevivals(repo, changedPaths, head, log, ws, opts) {
  const pm = PM();
  let topo = readTopo(repo);
  if (!topo) return { ok: false, error: "topology-unreadable", applied: [], failed: [], deferred: [] };
  const changed = new Set((changedPaths || []).map(normP));
  const applied = [], failed = [], deferred = [];
  const cands = (topo.nodes || []).filter((n) => n && n.entityType === "file" && n.state && n.state.lifecycle === "deprecated");
  for (const n of cands) {
    const info = harnessDeprecationOf(repo, n, topo);
    if (!info) continue;
    const p = anchorPathOf(n);
    if (!p) continue;
    const exists = (() => { try { return fs.statSync(path.join(repo, p)).isFile(); } catch { return false; } })();
    let revive = false;
    if (info.rationale.startsWith(RATIONALE.gone) || info.rationale.startsWith(RATIONALE.renamed)) revive = exists;
    else if (info.rationale.startsWith(RATIONALE.rotated)) revive = exists && changed.has(p);
    if (!revive) continue;
    let cur = readTopo(repo); if (!cur) { failed.push({ id: n.id, path: p, stage: "topology", error: "topology-unreadable (remaining revivals skipped)" }); break; }
    let now = (cur.nodes || []).find((x) => x && x.id === n.id);
    if (!now || !now.state || now.state.lifecycle !== "deprecated") continue;
    let evicted = null;
    if (pm.activeFileNodeCount(cur) >= pm.MAX_FILE_NODES) { // 자리 없음 — 내보내기 동반(후보 없음·교체 꺼짐=미룸)
      const ev = evictForSlot(repo, ws || repo, cur, head, p, log);
      if (!ev.ok) {
        if (ev.reason === "no-candidate" || ev.reason === "disabled") { deferred.push({ id: n.id, path: p, reason: ev.reason }); if (typeof log === "function") log({ route: "fact-transition", reason: "revive-deferred", outcome: "deferred", detail: p + " (" + ev.reason + ")" }); continue; }
        failed.push({ id: n.id, path: p, stage: "evict:" + ev.reason, error: ev.error || ev.reason }); continue;
      }
      evicted = ev;
      cur = readTopo(repo); if (!cur) { failed.push({ id: n.id, path: p, stage: "topology", error: "topology-unreadable after evict" }); break; }
      now = (cur.nodes || []).find((x) => x && x.id === n.id);
      if (!now || !now.state || now.state.lifecycle !== "deprecated") { rotationCompensate(repo, evicted.victimId, head); continue; }
    }
    const b = lifecyclePatch(repo, cur, now, "active", "deprecated", RATIONALE.revived + short7(head), "git-name-status", head, "revive " + p);
    const r = b.ok ? (opts && typeof opts.applyRevive === "function" ? opts.applyRevive : applyHarnessPatch)(repo, b.patch) : { ok: false, stage: "build", error: b.error };
    if (!r.ok) {
      // 내보내기는 됐는데 되살리기가 실패 — 내보낸 칸을 즉시 되돌린다(소유 결속된 정규 패치 · 실패해도 표식 없는 하네스 강등이라 다음 변경 때 복귀 규칙이 다룬다)
      if (evicted) { const c = rotationCompensate(repo, evicted.victimId, head); if (typeof log === "function") log({ route: "rotation", reason: c.ok ? "reverted" : "rotation-partial", outcome: c.ok ? "reverted" : "partial", detail: evicted.victimPath }); }
      failed.push({ id: n.id, path: p, stage: r.stage, error: r.error }); continue;
    }
    applied.push({ id: n.id, path: p, decisionId: r.decisionId, ...(evicted ? { evictedId: evicted.victimId, evictedPath: evicted.victimPath } : {}) });
    if (typeof log === "function") log({ route: "fact-transition", reason: "revived", outcome: "applied", detail: p + (evicted ? " (evicted " + evicted.victimPath + ")" : "") });
  }
  return { ok: true, applied, failed, deferred };
}

// ── (3) 교체 정책·후보 ──
function rotationPolicyFor(ws) { // 정규화 출처=contract-lib normMapRotation(계약 판독기가 알려진 키만 돌려주므로 거기서 정규화) · 판독 실패=기본값
  try { const c = CL.loadContract(ws); if (c && c.mapRotation && typeof c.mapRotation === "object") return { ...DEFAULT_POLICY, ...c.mapRotation }; } catch { /* 기본값 */ }
  return { ...DEFAULT_POLICY };
}
// 마지막 커밋 시각(초) — 경로별 `git log -1 --format=%ct -- <path>`. 예산 초과·실패=미상(보호). 노드 파일에 캐시하지 않는다.
function gitLastCommitEpochs(repo, paths, budgetMs) {
  const out = new Map();
  const start = Date.now();
  for (const p of paths || []) {
    if (Date.now() - start > (budgetMs || 5000)) break;
    const r = git(repo, ["log", "-1", "--format=%ct", "--", p], 2000);
    const n = r ? parseInt(r.trim(), 10) : NaN;
    if (Number.isFinite(n) && n > 0) out.set(normP(p), n);
  }
  return out;
}
// 순수 함수: 방출 후보 전체 — 보호(확정 허브·최근 변경·시각 미상·추가 보호) 제외 후 점수 오름차순(오래됨 → candidate 우선 → 간선 적음 → 근거 적음 → id).
// protect(선택)={ids:Set, paths:Set} — 호출자가 더하는 보호(이번 라운드의 바뀐 파일·같은 답이 가리키는 칸 · 묶음 3-가).
function rotateCandidates(topo, ages, policy, nowSec, protect) {
  const pm = PM();
  const pol = Object.assign({}, DEFAULT_POLICY, policy || {});
  const edges = (topo && topo.edges) || [];
  const degree = (id) => edges.filter((e) => e && (e.from === id || e.to === id)).length;
  const rank = { candidate: 0, unknown: 1, confirmed: 2 };
  const pIds = protect && protect.ids instanceof Set ? protect.ids : null;
  const pPaths = protect && protect.paths instanceof Set ? protect.paths : null;
  const cands = [];
  for (const n of (topo && topo.nodes) || []) {
    if (!pm.isActiveFileNode(n)) continue;
    const p = anchorPathOf(n);
    if ((pIds && pIds.has(n.id)) || (pPaths && pPaths.has(p))) continue; // 추가 보호
    const age = ages && ages.has(p) ? ages.get(p) : null;
    if (age === null) continue; // 시각 미상=보호
    const deg = degree(n.id);
    const conf = n.state && n.state.confidence;
    if (conf === "confirmed" && deg >= pol.hubMinDegree) continue; // 확정 허브 보호
    if (nowSec - age < pol.protectDays * 86400) continue; // 최근 변경 보호
    cands.push({ id: n.id, path: p, age, conf: rank[conf] === undefined ? 1 : rank[conf], deg, ev: Array.isArray(n.evidence) ? n.evidence.length : 0 });
  }
  cands.sort((a, b) => (a.age - b.age) || (a.conf - b.conf) || (a.deg - b.deg) || (a.ev - b.ev) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return cands;
}
// 방출 후보 1개(점수 첫 번째) — 종전 호출·결과 그대로
function rotateCandidate(topo, ages, policy, nowSec, protect) {
  const cands = rotateCandidates(topo, ages, policy, nowSec, protect);
  return cands.length ? cands[0] : null;
}
// 커밋 안 된 수정(추적 파일) 경로 — '지금 고치는 중'=최근 변경으로 보호(묶음 3-가). 판독 실패=null(추가 보호 없음 — 종전 동작).
function workingTreeModified(repo) {
  const out = git(repo, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=no"], 3000);
  if (out === null) return null;
  const s = new Set();
  for (const tok of out.split("\0")) { if (tok.length > 3) s.add(normP(tok.slice(3))); }
  return s;
}
const normProtect = (protect) => ({
  ids: protect && protect.ids ? new Set([...protect.ids].map(String)) : new Set(),
  paths: protect && protect.paths ? new Set([...protect.paths].map((p) => normP(p))) : new Set(),
});
// 방출 판독 재료(시각·정책·현재 시각) — 같은 판독으로 보호 집합만 바꿔 다시 셀 수 있게(rotationRoomWith)
// wt=null: 커밋 안 된 수정 판독 실패 — '수정 없음'과 구분한다(구현 검증 1판 blocker: 빈 목록으로 바꾸면 고치는 중인 파일이 방출됐다).
function rotationProbe(repo, topo, policy) {
  const pm = PM();
  const ages = gitLastCommitEpochs(repo, (topo.nodes || []).filter((n) => pm.isActiveFileNode(n)).map(anchorPathOf).filter(Boolean), 5000);
  const wt = workingTreeModified(repo);
  return { ages, policy, nowSec: Math.floor(Date.now() / 1000), wt: wt ? [...wt] : null };
}
// 같은 판독(probe)으로 보호를 더해 방출 후보 수를 센다(순수). 수정 판독을 모르면(wt 가 목록이 아님) 0 — 교체를 미룬다(보수).
function rotationRoomWith(topo, probe, protect) {
  if (!probe || !Array.isArray(probe.wt)) return 0;
  const pr = normProtect(protect);
  for (const p of probe.wt || []) pr.paths.add(p);
  return rotateCandidates(topo, probe.ages, probe.policy, probe.nowSec, pr).length;
}
// 교체로 비울 수 있는 칸 수(묶음 3-가 — 교체 연결 빈틈): 정책 꺼짐=0 · git 머리 없음(커밋 기록 없는 프로젝트 포함)=0 · 그 밖=보호를 뺀 방출 후보 수.
// '교체가 켜져 있다'만으로 새 칸을 허용하면 후보가 없는 지도에서 적용 단계가 rotation-failed:no-candidate 로 멈춘다.
// opts={protect:{ids,paths}, head?} · 반환 {room, reason: disabled|no-git|worktree-unknown|ok, probe|null}
function rotationRoomFor(repo, ws, topo, opts) {
  const o = opts || {};
  const policy = rotationPolicyFor(ws);
  if (!policy.enabled) return { room: 0, reason: "disabled", probe: null };
  const head = OID_RE.test(String(o.head || "")) ? o.head : headOf(repo);
  if (!head) return { room: 0, reason: "no-git", probe: null };
  const probe = rotationProbe(repo, topo || { nodes: [] }, policy);
  if (!Array.isArray(probe.wt)) return { room: 0, reason: "worktree-unknown", probe: null }; // 커밋 안 된 수정을 못 읽음=교체 가능 0(보수)
  return { room: rotationRoomWith(topo || { nodes: [] }, probe, o.protect), reason: "ok", probe };
}
// add_node 직전 교체 — 활성 칸이 상한이고 들어오는 노드가 활성 file 이면 후보 1개를 정규 패치로 내린다.
// 반환: {rotated:false} | {rotated:true, victimId, head, objectFormat} | {parkReason:"rotation-failed:<단계>"}
// ctx: { patch, topo, head?, updateJob(mut)->{ok}, log }
// 현재 topology 에서 방출 후보 1개(git 마지막 커밋 시각 판독 포함) — rotateBeforeAdd·evictForSlot 공용
// protect(선택)={ids,paths} — 커밋 안 된 수정 경로는 항상 더한다(최근 변경 보호의 연장 · 묶음 3-가)
function pickVictim(repo, topo, policy, protect) {
  const probe = rotationProbe(repo, topo, policy);
  if (!Array.isArray(probe.wt)) return null; // 수정 판독 실패=고치는 중인 파일을 가릴 수 없음 → 후보 없음으로(교체 미룸 — 호출자 규약: 되살리기=미룸·보강 추가=그 항목 제외)
  const pr = normProtect(protect);
  for (const p of probe.wt) pr.paths.add(p);
  return rotateCandidate(topo, probe.ages, policy, probe.nowSec, pr);
}
// 자리 하나 비우기(되살리기용): 후보 1개를 정규 패치로 내린다 — 표식 없음(되살리기 실패 시 호출자가 즉시 되돌림).
// 반환 {ok:true, victimId, victimPath, decisionId} | {ok:false, reason: disabled|no-candidate|build|<apply stage>, error?}
function evictForSlot(repo, ws, topo, head, forPath, log) {
  const policy = rotationPolicyFor(ws);
  if (!policy.enabled) return { ok: false, reason: "disabled" };
  const victim = pickVictim(repo, topo, policy);
  if (!victim) return { ok: false, reason: "no-candidate" };
  const node = (topo.nodes || []).find((n) => n && n.id === victim.id);
  const b = lifecyclePatch(repo, topo, node, "deprecated", "active", RATIONALE.rotated + short7(head) + " for " + forPath, "rotation", head, "rotate-out " + victim.path + " for " + forPath);
  if (!b.ok) return { ok: false, reason: "build", error: b.error };
  const r = applyHarnessPatch(repo, b.patch);
  if (!r.ok) return { ok: false, reason: r.stage || "apply", error: r.error };
  if (typeof log === "function") log({ route: "rotation", reason: "rotated-out", outcome: "applied", detail: victim.path + " -> " + forPath + " (revive)" });
  return { ok: true, victimId: victim.id, victimPath: victim.path, decisionId: r.decisionId };
}
function rotateBeforeAdd(repo, ws, ctx) {
  const pm = PM();
  const patch = ctx && ctx.patch;
  if (!patch || patch.operation !== "add_node" || !pm.isActiveFileNode(patch.payload && patch.payload.node)) return { rotated: false };
  const policy = rotationPolicyFor(ws);
  if (!policy.enabled) return { rotated: false, reason: "disabled" };
  const topo = ctx.topo;
  if (!topo || pm.activeFileNodeCount(topo) < pm.MAX_FILE_NODES) return { rotated: false };
  const head = OID_RE.test(String(ctx.head || "")) ? ctx.head : headOf(repo);
  if (!head) return { parkReason: "rotation-failed:no-git" };
  const victim = pickVictim(repo, topo, policy, ctx.protect); // ctx.protect=실행기가 넘긴 보호(이번 라운드의 바뀐 파일·같은 답이 가리키는 칸 — 칸 수 판독과 같은 집합)
  if (!victim) { if (ctx.log) ctx.log({ route: "rotation", reason: "no-candidate", outcome: "parked" }); return { parkReason: "rotation-failed:no-candidate" }; }
  const node = (topo.nodes || []).find((n) => n && n.id === victim.id);
  const newPath = anchorPathOf(patch.payload.node);
  const b = lifecyclePatch(repo, topo, node, "deprecated", "active", RATIONALE.rotated + short7(head) + " for " + newPath, "rotation", head, "rotate-out " + victim.path + " for " + newPath);
  if (!b.ok) return { parkReason: "rotation-failed:build" };
  const objectFormat = objectFormatOf(repo);
  const partial = { victimId: victim.id, objectFormat, head, at: new Date().toISOString() };
  // 부분 상태 표식은 방출 '전'에 적는다(방출 뒤 사망해도 다음 실행이 보상) — 기록 실패면 방출하지 않는다.
  const w0 = ctx.updateJob ? ctx.updateJob((jj) => jj && { ...jj, rotationPartial: partial }) : { ok: true };
  if (!w0 || !w0.ok) return { parkReason: "rotation-failed:job-write" };
  const r = (typeof ctx.apply === "function" ? ctx.apply : applyHarnessPatch)(repo, b.patch); // ctx.apply=시험 주입(부분 적용 실패 재현)
  if (!r.ok) {
    // [확인 검증 blocker] applyPatch 는 topology·decision 을 적은 뒤(marker 기록 등) 실패할 수 있다 — 실물이 이미 내려갔으면 표식을 지우지 않는다(다음 실행 시작이 보상).
    const t2 = readTopo(repo);
    const nowV = t2 && (t2.nodes || []).find((n) => n && n.id === victim.id);
    const deprecatedNow = !!(nowV && nowV.state && nowV.state.lifecycle === "deprecated");
    // 표식 유지 조건=실물이 내려갔고 '그 강등의 결정 기록이 이 교체(head)의 것'일 때만 — 다른 결정의 강등이면 우리 것이 아니므로 표식 회수(되돌리면 남의 결정을 뒤집는다).
    const ownedNow = deprecatedNow && rotationOwns(harnessDeprecationOf(repo, nowV, t2), head);
    if (!ownedNow && ctx.updateJob) ctx.updateJob((jj) => jj && { ...jj, rotationPartial: null }); // 상태 변화 없음 또는 남의 강등=표식 회수
    if (ctx.log) ctx.log({ route: "rotation", reason: r.stage, outcome: "parked", detail: (r.error || "") + (ownedNow ? " (victim deprecated by this rotation — partial kept)" : deprecatedNow ? " (victim deprecated by another decision — partial dropped)" : "") });
    return { parkReason: "rotation-failed:" + r.stage, partialKept: ownedNow };
  }
  if (ctx.log) ctx.log({ route: "rotation", reason: "rotated-out", outcome: "applied", detail: victim.path + " -> " + newPath });
  return { rotated: true, victimId: victim.id, head, objectFormat, victimPath: victim.path };
}
// 보상: 방출한 노드를 active 로 되돌린다(정규 패치). 이미 active 면 멱등 성공.
function rotationCompensate(repo, victimId, head) {
  const topo = readTopo(repo);
  if (!topo) return { ok: false, stage: "topology", error: "topology-unreadable" };
  const n = (topo.nodes || []).find((x) => x && x.id === victimId);
  if (!n) return { ok: false, stage: "lookup", error: "victim-missing" };
  if (!n.state || n.state.lifecycle !== "deprecated") return { ok: true, noop: true };
  // 남의 강등은 되돌리지 않는다 — 결정 기록이 '이 교체(head)'의 것일 때만 되돌림 대상(다른 결정의 강등=정산만·표식 회수).
  if (!rotationOwns(harnessDeprecationOf(repo, n, topo), head)) return { ok: true, noop: true, reason: "not-this-rotation" };
  // 활성 칸이 이미 상한이면 되돌리지 않는다 — 새 칸이 자리를 차지한 것이므로 교체는 완료된 것(표식 정리 대상). 되살리면 활성 61 이 된다.
  // (조기 판정일 뿐 — 권위는 적용 잠금 안 정본 set_state 상한 검사. 경합으로 거기서 거부되면 아래 재판독이 같은 결론으로 정산한다.)
  if (PM().activeFileNodeCount(topo) >= PM().MAX_FILE_NODES) return { ok: true, noop: true, reason: "cap-full" };
  const h = OID_RE.test(String(head || "")) ? head : headOf(repo);
  if (!h) return { ok: false, stage: "git", error: "no-head" };
  const b = lifecyclePatch(repo, topo, n, "active", "deprecated", RATIONALE.reverted + short7(h), "rotation-revert", h, "rotation-revert " + anchorPathOf(n));
  if (!b.ok) return { ok: false, stage: "build", error: b.error };
  const r = applyHarnessPatch(repo, b.patch);
  if (r.ok) return r;
  // 적용 거부(정본 상한 등) — 실물 재판독으로 정산: 이미 active 면 멱등 성공, 활성이 상한이면 cap-full 로 정산(61 경로는 정본이 막았다), 그 밖은 실패 그대로.
  const t3 = readTopo(repo);
  const n3 = t3 && (t3.nodes || []).find((x) => x && x.id === victimId);
  if (n3 && (!n3.state || n3.state.lifecycle !== "deprecated")) return { ok: true, noop: true };
  if (t3 && PM().activeFileNodeCount(t3) >= PM().MAX_FILE_NODES) return { ok: true, noop: true, reason: "cap-full", rejected: r.error || r.stage };
  return r;
}
// 순수: 방출 뒤 add_node 한 걸음의 결과로 표식을 어떻게 정산하나 — "clear"(추가 적용=교체 완료) · "compensate"(거부·보류=되돌림) · "keep"(일시 재시도=표식 유지) · "none"(표식 없음)
// [확인 검증 blocker] 판단 재료는 '그 반복의 교체 여부'가 아니라 '작업에 남은 표식'이다 — 일시 재시도 뒤 다음 반복에서 성공한 추가도 표식을 지운다.
function settleRotation(step, pending) {
  if (!pending || !pending.victimId) return "none";
  if (step && step.done && step.applied) return "clear";
  if ((step && step.done && !step.applied) || (step && step.parkReason)) return "compensate";
  return "keep";
}
// 실행 시작 통과: (a) 이전 실행의 부분 상태(rotationPartial) 보상 재시도 (b) 사실 전이 (c) 복귀 — 전부 정규 패치·실패는 기록만(실행을 막지 않음)
// ctx: { job, baselineHead, updateJob(mut)->{ok}, log }
// 반환 { head, ok, ... } — head=이 통과가 본 HEAD(호출자는 같은 값을 소화 기준점 끝점으로 써서 판독을 하나로 결속) · ok=false 면 호출자가 기준점을 전진시키지 않는다(다음 실행이 다시 먹는다).
function factPass(repo, ws, ctx) {
  const out = { compensated: null, facts: null, revived: null, head: null, ok: true };
  const head = headOf(repo);
  if (!head) { out.ok = false; return out; } // HEAD 판독 실패=사실 처리 없음 → 이 실행에서 기준점 전진 금지(확인 검증 blocker: 뒤의 별도 판독이 성공해도)
  out.head = head;
  try {
    const rp = ctx && ctx.job && ctx.job.rotationPartial;
    if (rp && rp.victimId) {
      const c = rotationCompensate(repo, rp.victimId, rp.head);
      out.compensated = c;
      // 보상 실패는 표식(rotationPartial)이 다음 실행에서 다시 시도한다 — 소화 기준점 전진 여부(out.ok)와는 별개 축
      if (c.ok && ctx.updateJob) ctx.updateJob((jj) => jj && { ...jj, rotationPartial: null });
      if (ctx.log) ctx.log({ route: "rotation", reason: c.ok ? "reverted-on-resume" : "rotation-partial", outcome: c.ok ? "reverted" : "partial", detail: rp.victimId });
    }
  } catch (e) { if (ctx && ctx.log) ctx.log({ route: "rotation", reason: "exception:" + String(e && e.message).slice(0, 60), outcome: "partial" }); }
  try {
    const base = ctx && ctx.baselineHead;
    const facts = gitFactsSince(repo, base, head);
    if (facts) {
      out.facts = applyFactTransitions(repo, facts, head, ctx && ctx.log);
      out.revived = applyRevivals(repo, facts.changed, head, ctx && ctx.log, ws);
      if (!out.facts.ok || out.facts.failed.length || !out.revived.ok || out.revived.failed.length) out.ok = false; // 일부라도 못 적용=기준점 전진 금지
    } else {
      if (OID_RE.test(String(base || ""))) out.ok = false; // 기준점은 있는데 판독 실패(git 오류)=전진 금지
      out.revived = applyRevivals(repo, [], head, ctx && ctx.log, ws); // 기준점 없음=삭제·이름변경 판독 불가, 복귀(파일 실존)만
      if (!out.revived.ok || out.revived.failed.length) out.ok = false; // (확인 검증 3판 blocker) 이 분기도 복귀 실패=기준점 전진 금지
    }
  } catch (e) { out.ok = false; if (ctx && ctx.log) ctx.log({ route: "fact-transition", reason: "exception:" + String(e && e.message).slice(0, 60), outcome: "skipped" }); }
  return out;
}
// ── [묶음 3-나 U-3] 커밋 기록 없는 프로젝트(큐 기준 historyless)의 사실 처리 — 하네스 전수 스캔 ──
// 내림: 스캔 완료 ∧ 스캔 목록에 경로 없음 ∧ 파일 시스템이 직접 '없음'(ENOENT)인 활성 file 칸 → deprecated(scan 근거 · file-scan 표식).
// 되살림: 하네스가 file-gone@·renamed-to: 로 내린 칸(git·스캔 출처 무관)의 파일이 지금 일반 파일이면 active. 꽉 찬 지도=교체 후보가 git 커밋 시각을
// 요구하므로 후보 0 → 미룸(실패 아님 · 다음 통과에서 다시). 모든 전이는 정규 패치(propose→classify→apply) — 적용기가 같은 사실을 잠금 안에서 다시 확인한다.
const SCAN_NOTE = "harness full scan";
function scanLifecyclePatch(repo, topo, node, to, expect, rationale, rel, note) {
  return buildHarnessPatch(repo, topo, {
    operation: "set_state", targetId: node.id,
    payload: { to: { lifecycle: to }, expect: { lifecycle: expect } },
    rationale, detectedBy: "file-scan", provider: SCAN_PROVIDER, evidence: [{ kind: "scan", ref: rel, note }],
  });
}
function applyScanRetire(repo, seen, log) {
  const pm = PM(), mp = MP();
  let topo = readTopo(repo);
  if (!topo) return { ok: false, error: "topology-unreadable", applied: [], failed: [] };
  const applied = [], failed = [];
  const targets = (topo.nodes || []).filter((n) => pm.isActiveFileNode(n)).map((n) => ({ id: n.id, p: anchorPathOf(n) }))
    .filter((x) => x.p && !seen.has(x.p) && mp.scanFactOf(repo, x.p) === "absent");
  for (const t of targets) {
    const n = (topo.nodes || []).find((x) => x && x.id === t.id);
    if (!n || !pm.isActiveFileNode(n)) continue; // 그새 내려감 — 멱등
    const b = scanLifecyclePatch(repo, topo, n, "deprecated", "active", RATIONALE.gone + "scan", t.p, SCAN_NOTE + ": absent " + t.p);
    if (!b.ok) { failed.push({ id: n.id, path: t.p, stage: "build", error: b.error }); continue; }
    const r = applyHarnessPatch(repo, b.patch);
    if (!r.ok) { failed.push({ id: n.id, path: t.p, stage: r.stage, error: r.error }); continue; }
    applied.push({ id: n.id, path: t.p, decisionId: r.decisionId });
    if (typeof log === "function") log({ route: "fact-transition", reason: "file-gone-scan", outcome: "applied", detail: t.p });
    const t2 = readTopo(repo); if (!t2) { failed.push({ id: null, path: null, stage: "topology", error: "topology-unreadable (remaining transitions skipped)" }); break; } topo = t2;
  }
  return { ok: true, applied, failed };
}
function applyScanRevivals(repo, log) {
  const pm = PM(), mp = MP();
  let topo = readTopo(repo);
  if (!topo) return { ok: false, error: "topology-unreadable", applied: [], failed: [], deferred: [] };
  const applied = [], failed = [], deferred = [];
  const cands = (topo.nodes || []).filter((n) => n && n.entityType === "file" && n.state && n.state.lifecycle === "deprecated");
  for (const c of cands) {
    const info = harnessDeprecationOf(repo, c, topo);
    if (!info || !(info.rationale.startsWith(RATIONALE.gone) || info.rationale.startsWith(RATIONALE.renamed))) continue; // 교체로 내려간 칸은 교체 규칙 소관(커밋 기록 없는 프로젝트엔 없음)
    const p = anchorPathOf(c);
    if (!p || mp.scanFactOf(repo, p) !== "file") continue;
    const cur = readTopo(repo); if (!cur) { failed.push({ id: c.id, path: p, stage: "topology", error: "topology-unreadable (remaining revivals skipped)" }); break; }
    const now = (cur.nodes || []).find((x) => x && x.id === c.id);
    if (!now || !now.state || now.state.lifecycle !== "deprecated") continue;
    if (pm.activeFileNodeCount(cur) >= pm.MAX_FILE_NODES) { // 자리 없음 — 교체 후보(커밋 시각)가 없으므로 미룸
      deferred.push({ id: c.id, path: p, reason: "no-candidate" });
      if (typeof log === "function") log({ route: "fact-transition", reason: "revive-deferred", outcome: "deferred", detail: p + " (no-candidate)" });
      continue;
    }
    const b = scanLifecyclePatch(repo, cur, now, "active", "deprecated", RATIONALE.revived + "scan", p, SCAN_NOTE + ": present " + p);
    const r = b.ok ? applyHarnessPatch(repo, b.patch) : { ok: false, stage: "build", error: b.error };
    if (!r.ok) { failed.push({ id: c.id, path: p, stage: r.stage, error: r.error }); continue; }
    applied.push({ id: c.id, path: p, decisionId: r.decisionId });
    if (typeof log === "function") log({ route: "fact-transition", reason: "revived-scan", outcome: "applied", detail: p });
  }
  return { ok: true, applied, failed, deferred };
}
// 실행 시작 통과(historyless): 스캔이 끝까지 완료되지 않았으면 아무것도 하지 않는다(모름 — 일부 목록으로 '없음'을 주장하지 않음). 실패는 기록만.
// ctx: { log, collect?(repo)->inventory(시험 주입) } · 반환 { ok, scan: "complete"|"incomplete", retired, revived }
function scanFactPass(repo, ctx) {
  const log = ctx && ctx.log;
  const out = { ok: true, scan: null, retired: null, revived: null };
  let inv = null;
  try { inv = (ctx && typeof ctx.collect === "function" ? ctx.collect : MR().collectInventory)(repo); } catch { inv = null; }
  if (!inv || !Array.isArray(inv.files) || !inv.cov || inv.cov.scanComplete !== true) {
    out.ok = false; out.scan = "incomplete";
    if (typeof log === "function") log({ route: "fact-transition", reason: "scan-incomplete", outcome: "skipped" });
    return out;
  }
  out.scan = "complete";
  const seen = new Set(inv.files.map((f) => normP(f && f.rel)));
  try {
    out.retired = applyScanRetire(repo, seen, log);
    out.revived = applyScanRevivals(repo, log);
    if (!out.retired.ok || out.retired.failed.length || !out.revived.ok || out.revived.failed.length) out.ok = false;
  } catch (e) { out.ok = false; if (typeof log === "function") log({ route: "fact-transition", reason: "exception:" + String(e && e.message).slice(0, 60), outcome: "skipped" }); }
  return out;
}
module.exports = { SCAN_PROVIDER, scanFactPass, applyScanRetire, applyScanRevivals, HARNESS_PROVIDER, RATIONALE, DEFAULT_POLICY, OID_RE, settleRotation, evictForSlot, pickVictim, rotationOwns, demotionDecisionOf, orderByChain, gitFactsSince, headOf, objectFormatOf, buildHarnessPatch, applyHarnessPatch, harnessDeprecationOf, applyFactTransitions, applyRevivals, rotationPolicyFor, gitLastCommitEpochs, rotateCandidate, rotateCandidates, workingTreeModified, rotationProbe, rotationRoomWith, rotationRoomFor, rotateBeforeAdd, rotationCompensate, factPass };
