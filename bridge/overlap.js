"use strict";
/*
 * [D-2026-12-23-overlap-tidy] 겹치는 수칙 함께 정리 — 새 수칙을 승인할 때, 뜻이 겹치거나 부딪히는 옛 수칙은 빼거나 고치고 같은 말을 하는 다른 제안은 함께 거둔다
 * (사용자 요구 2026-11-21: 수칙으로 들어가면 기존 수칙과 겹치는 부분은 제거하거나 수정).
 * 이 파일은 계산만 한다 — 모델을 부르지 않고, 담당도 아니다. 무엇이 겹치는지는 이미 돌고 있는 '칸 다시 보기' 호출(bridge/reseat.js)에 질문을 하나 더해 받는다
 *   (사용자 2026-12-23: 겹침을 찾으려고 호출이나 담당을 새로 만들지 않는다). 그 호출이 언제 도는지·몇 번 도는지는 종전 그대로다.
 * 경계: 받은 답은 '짝'으로만 적는다(<wsKey>.<repoKey>.overlap.json). 후보 장부·수칙서는 건드리지 않고, 제안을 새로 만들지도 말없이 거두지도 않는다 —
 *   실제 변경은 언제나 사용자의 승인 1번(초안 → 승인 창 → 도장)이 한다(D-2026-09-03-curation-independent · 사용자 판단 전 소실 금지).
 * 짝의 신원=문안 지문(수칙 줄=목록+지문 · 제안=후보 번호+지문). 문안이 바뀌거나 줄이 빠지면 그 짝은 저절로 안 보인다(낡은 짝으로 고치는 일 없음).
 * 한 번 본 줄·제안끼리는 다시 묻지 않는다(처음 보는 것이 낀 짝만).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const CL = require("./contract-lib.js");
const CU = require("./curation.js");

const OVERLAP_SET_VERSION = "overlap-v1";   // 관계 정의가 바뀌면 올린다(모두 새 것으로 보고 한 번 다시 본다)
const OVERLAP_MAX_PER_RUN = 40;             // 답 1회당 짝 상한(넘으면 손상으로 보고 전량 거부)
const OVERLAP_CAND_MAX = 80;                // 한 번에 보는 제안 수 상한(처음 보는 것 먼저 — 남은 것은 다음 호출 때)
const OVERLAP_PAIRS_KEEP = 600;             // 보관하는 짝 상한(최근 것부터)
const OVERLAP_SEEN_KEEP = 4000;             // '이미 봄' 기억 상한(최근 것부터)
const OVERLAP_WHY_MIN = 8, OVERLAP_WHY_MAX = 160;
const OVERLAP_RELS = ["contained", "conflict", "partial"];

function sha1(s) { return crypto.createHash("sha1").update(String(s), "utf8").digest("hex"); }
function textFp(t) { return sha1(CL.normBacklogTitle(String(t))); } // 초안 관문 removeItems[].itemFp 와 같은 규칙
function oneLine(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
function lineKey(target, itemFp) { return "l:" + target + ":" + itemFp; }
function candKey(id, fp) { return "c:" + id + ":" + fp; }
function stateFileFor(ws, repoKey) { return path.join(CU.CURATION_DIR, CL.wsKeyFor(ws) + "." + String(repoKey || "norepo") + ".overlap.json"); }
function readOverlapState(ws, repoKey) {
  let o = null;
  try { o = JSON.parse(fs.readFileSync(stateFileFor(ws, repoKey), "utf8")); } catch (e) { return e && e.code === "ENOENT" ? null : { unreadable: true }; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return { unreadable: true };
  return Object.assign({}, o, { seen: Array.isArray(o.seen) ? o.seen.filter((x) => typeof x === "string") : [], pairs: Array.isArray(o.pairs) ? o.pairs.filter((p) => p && typeof p.keep === "string" && typeof p.other === "string" && OVERLAP_RELS.includes(p.rel)) : [] });
}
function writeOverlapState(ws, repoKey, st) { try { fs.mkdirSync(CU.CURATION_DIR, { recursive: true }); return CL.atomicWrite(stateFileFor(ws, repoKey), JSON.stringify(Object.assign({ schema: "overlap-state-v1", repoKey: String(repoKey || "") }, st))) === true; } catch { return false; } }

// ── 지금 있는 것 — 승인된 줄(본문 네 칸 + 서고)과 이 저장소·이 세대의 판단 전 제안. 질문을 만들 때와 화면이 같은 함수를 쓴다(지문 계산 한 벌).
function collect(ws, repo, contract) {
  const c = contract || (() => { try { return CL.loadContract(ws); } catch { return null; } })();
  if (!c) return { ok: false, reason: "contract-unreadable" };
  const repoKey = CL.repoKeyOf(repo);
  let g = null; try { g = CL.envelopeGenFor(ws, repo, c); } catch { g = null; }
  if (!g || !g.gen) return { ok: false, reason: "envelope-inactive" };
  const lines = [];
  const arcHash = typeof c.archiveHash === "string" && c.archiveHash ? c.archiveHash : null;
  const pushLine = (target, axis, index, raw) => { const t = String(raw), fp = textFp(t); lines.push({ t: "line", key: lineKey(target, fp), target, axis, index, itemFp: fp, text: t }); };
  if (!g.virtual) {
    const ev = CL.readVerifyEnvelope(repo);
    if (ev.st !== "ok" || ev.sha1 !== g.gen) return { ok: false, reason: "envelope-drift" };
    for (const ax of CL.ENVELOPE_AXES) (ev.data[ax] || []).forEach((t, i) => pushLine("core", ax, i, t));
    if (arcHash) {
      const ar = CL.readVerifyEnvelopeArchive(repo);
      if (ar.st !== "ok" || ar.sha1 !== arcHash) return { ok: false, reason: "archive-drift" };
      ar.data.alwaysBlocker.forEach((t, i) => pushLine("archive", "alwaysBlocker", i, t));
    }
  }
  const cst = CL.readEnvelopeCandidatesState(ws);
  if (cst.readError) return { ok: false, reason: "candidates-unreadable" };
  const firstAt = new Map();
  cst.rows.forEach((r, i) => { if (r && r.candidateId && !firstAt.has(r.candidateId)) firstAt.set(r.candidateId, i); });
  const cands = [];
  for (const [k, rec] of cst.latest) {
    if (!rec || !k.endsWith("@" + g.gen) || rec.status !== "proposed") continue;
    const meta = cst.rows.find((r) => r && r.candidateId === rec.candidateId && r.kind) || rec;
    const kind = String(rec.kind || meta.kind || "");
    if (!CL.ENVELOPE_DRAFTABLE_KINDS.includes(kind) || kind === "reseat") continue; // 칸 옮김=이미 있는 줄의 자리만 바꾸는 제안(문안이 같은 것이 정상)
    if (String(rec.repoKey || meta.repoKey || "") !== repoKey) continue; // [ab-1] 다른 저장소·표식 없는 제안은 보지 않는다
    if (CL.endedCandidate(cst.rows, rec.candidateId)) continue;
    let operation = "";
    if (kind === "curator") {
      const mo = cst.rows.find((r) => r && r.candidateId === rec.candidateId && r.operation) || {};
      operation = String(rec.operation || mo.operation || "");
      if (operation !== "add" && operation !== "oos-add") continue; // 빼기 제안의 문안은 수칙서에 있는 것이 정상
    }
    const title = String(rec.title || (cst.rows.find((r) => r && r.candidateId === rec.candidateId && r.title) || {}).title || "");
    const body = CL.candidateBodyText(cst.rows, rec.candidateId, title);
    if (typeof body !== "string" || !body.trim()) continue;
    const fp = textFp(body);
    const axis = kind === "user-constraint" ? (CL.effectiveCandidateAxis(cst.rows, rec.candidateId) || "alwaysBlocker") : operation === "oos-add" ? "outOfScope" : "alwaysBlocker";
    cands.push({ t: "cand", key: candKey(rec.candidateId, fp), candidateId: rec.candidateId, kind, operation, axis, text: body, needsRewrite: CL.candidateNeedsRewrite(cst.rows, rec.candidateId) === true, ord: firstAt.has(rec.candidateId) ? firstAt.get(rec.candidateId) : 0 });
  }
  cands.sort((a, b) => a.ord - b.ord); // 먼저 올라온 제안부터 — '나중 것'을 번호로 알린다
  return { ok: true, repoKey, gen: g.gen, virtual: !!g.virtual, arcHash, lines, cands, contract: c };
}

// ── 칸 다시 보기 호출에 얹을 질문 — seatItems=그 호출이 이미 싣는 줄(ref r1…). 겹침은 나머지 칸·서고·다른 제안과도 대조해야 하므로 안 실린 줄만 뒤에 덧붙인다.
// ask=false(처음 보는 것이 없음 · 비교할 상대 없음 · 판독 불가)면 그 호출은 종전과 글자 하나 다르지 않다.
function overlapMaterial(ws, repo, contract, seatItems, opts) {
  const col = collect(ws, repo, contract);
  if (!col.ok) return { ask: false, reason: col.reason };
  const st0 = readOverlapState(ws, col.repoKey);
  const fresh = !!(opts && opts.force) || !st0 || st0.unreadable || st0.set !== OVERLAP_SET_VERSION;
  const st = fresh ? null : st0;
  const seen = new Set(st ? st.seen : []);
  const isNew = (x) => !seen.has(x.key);
  const refOf = new Map();
  for (const it of seatItems || []) refOf.set(it.src === "line" ? lineKey("core", it.itemFp) : it.candidateId, it.ref);
  const refFor = (x) => refOf.get(x.t === "line" ? x.key : x.candidateId) || "";
  const safeItem = (it) => Object.assign({}, it, { safe: CU.safeText(it.text, 220) }); // 민감 형태는 보내지 않는다(ab-7 — 정리 담당과 같은 판정)
  const lines = col.lines.map(safeItem).filter((x) => x.safe), cands = col.cands.map(safeItem).filter((x) => x.safe).map((x, i) => Object.assign(x, { seq: i + 1 }));
  if (!cands.length || lines.length + cands.length < 2) return { ask: false, reason: "alone", col };
  if (!cands.some(isNew) && !lines.some(isNew)) return { ask: false, reason: "seen", col };
  const first = cands.filter((x) => refFor(x)), rest = cands.filter((x) => !refFor(x));
  const more = rest.filter(isNew).concat(rest.filter((x) => !isNew(x)).reverse()).slice(0, Math.max(0, OVERLAP_CAND_MAX - first.length));
  let n = (seatItems || []).length;
  const items = lines.concat(first, more.sort((a, b) => a.ord - b.ord)).map((x) => { const r = refFor(x); return Object.assign({}, x, { isNew: isNew(x), extra: !r, ref: r || "r" + (++n) }); });
  return { ask: true, reason: "new", col, items, st };
}
function itemTags(it) { return " " + (it.t === "line" ? "approved" : "proposal=" + it.seq + (it.needsRewrite ? " old-form" : "")) + (it.isNew ? " new" : "") + (it.extra ? " overlap-only" : ""); }
function overlapQuestion(lang) {
  const en = lang === "en";
  return (en ? [
    "[Task 2 — overlaps] Among the same lines, find pairs that would confuse the verifier if both stayed in force. approved = a rule already in the rulebook · proposal=n = waiting for the user's decision (larger n came later). Answer only pairs in which at least one side is marked new.",
    "- contained = everything `other` judges is already said by `keep`; keeping only `keep` loses nothing.",
    "- conflict = the two cannot both be followed (opposite judgements for the same situation).",
    "- partial = only part of `other` overlaps or conflicts with `keep`, and `other` also judges something `keep` does not. Use only when keep is a proposal and other is approved. Put in fix the text of other with just the overlapping part taken out — one line, at most 200 characters, adding no new judgement and not changing what remains. fix is an empty string for the other relations.",
    "- Sharing a topic is not an overlap: if the situation, condition or exception differs, do not report it. When unsure, leave it out.",
    "- If an approved rule already says all of a proposal, keep = the approved rule. If two proposals say the same, keep the more complete one; if equal, the later one. An old-form proposal can never be keep. Do not report approved–approved pairs.",
    "- why = one plain line (8–120 characters) saying what overlaps, without reference numbers. At most " + OVERLAP_MAX_PER_RUN + " pairs.",
  ] : [
    "[할 일 2 — 겹침] 같은 줄들 가운데 둘 다 남으면 검증 담당을 헷갈리게 할 짝을 찾는다. approved = 이미 승인된 수칙 · proposal=n = 사용자 판단을 기다리는 제안(n 이 클수록 나중에 올라옴). 한쪽에라도 new 표시가 있는 짝만 답한다.",
    "- contained = other 가 판정하는 것을 keep 이 모두 이미 말한다. keep 만 남겨도 잃는 것이 없다.",
    "- conflict = 둘을 함께 지킬 수 없다(같은 상황에 서로 반대되는 판정).",
    "- partial = other 의 일부만 keep 과 겹치거나 부딪히고, other 에만 있는 판정도 남아 있다. keep 이 proposal, other 가 approved 일 때만 쓴다. fix 에는 other 에서 겹치는 부분만 덜어 낸 문안을 적는다 — 한 줄 200자 이내, 새 판정을 더하지 않고 남는 뜻을 바꾸지 않는다. 다른 관계의 fix 는 빈 글자.",
    "- 주제가 비슷하다는 것만으로는 겹침이 아니다. 판정하는 상황·조건·예외가 다르면 답하지 않는다. 확실하지 않으면 뺀다.",
    "- 승인된 수칙이 제안의 내용을 모두 담고 있으면 keep = 승인된 수칙. 두 제안이 같은 말이면 더 온전한 쪽이 keep, 같으면 나중에 올라온 쪽. old-form 제안은 keep 이 될 수 없다. approved 끼리의 짝은 답하지 않는다.",
    "- why = 무엇이 겹치는지 쉬운 말 한 줄(8~120자) — 줄 번호를 적지 않는다. 최대 " + OVERLAP_MAX_PER_RUN + "건.",
  ]);
}
const OVERLAP_PAIR_EXAMPLE = '"pairs":[{"keep":"r7","other":"r2","rel":"contained|conflict|partial","fix":"","why":"…"}]';
function pairsSchema(items) {
  const ref = { type: "string", enum: (items || []).map((x) => x.ref) };
  return { type: "array", maxItems: OVERLAP_MAX_PER_RUN, items: { type: "object", additionalProperties: false, required: ["keep", "other", "rel", "fix", "why"], properties: { keep: ref, other: ref, rel: { type: "string", enum: OVERLAP_RELS.slice() }, fix: { type: "string" }, why: { type: "string" } } } };
}
// 고침 문안 형식 — 한 줄·200자·민감 형태 없음·원래 줄이나 새 제안과 같은 문안이 아님
function goodFix(fix, otherText, keepText) {
  const f = typeof fix === "string" ? fix.trim() : "";
  if (!f || f.length > 200 || /[\r\n\u2028\u2029]/.test(f)) return "";
  if (CU.safeText(f, 200) !== oneLine(f)) return "";
  const fp = textFp(f); return fp === textFp(otherText) || fp === textFp(keepText) ? "" : f;
}
// 판독 — 손상(배열 아님·상한 초과·모르는 번호·모르는 관계)=전량 거부(fail-closed) · 모양이 안 맞는 짝=그 짝만 탈락
function parsePairs(raw, items) {
  if (!Array.isArray(raw)) return { ok: false, reason: "no-pairs" };
  if (raw.length > OVERLAP_MAX_PER_RUN) return { ok: false, reason: "too-many" };
  const byRef = new Map(items.map((x) => [x.ref, x]));
  const pairs = [], dropped = [], took = new Set();
  for (const p of raw) {
    if (!p || typeof p !== "object" || !byRef.has(p.keep) || !byRef.has(p.other)) return { ok: false, reason: "bad-ref" };
    if (!OVERLAP_RELS.includes(p.rel)) return { ok: false, reason: "bad-rel" };
    let keep = byRef.get(p.keep), other = byRef.get(p.other);
    const drop = (reason) => dropped.push({ keep: p.keep, other: p.other, reason });
    if (keep === other) { drop("same-item"); continue; }
    if (keep.t === "line" && other.t === "line") { drop("line-line"); continue; } // 승인된 수칙끼리=정리 담당의 빼기 제안 몫
    if (!keep.isNew && !other.isNew) { drop("both-seen"); continue; }
    if (p.rel === "conflict" && keep.t === "line") { const k = keep; keep = other; other = k; } // 부딪힘의 결정권은 새 제안을 승인하느냐에 있다 — 늘 제안을 앞에 둔다
    if (p.rel === "partial" && !(keep.t === "cand" && other.t === "line")) { drop("partial-shape"); continue; }
    if (keep.t === "cand" && keep.needsRewrite) { drop("keep-not-approvable"); continue; } // 승인할 수 없는 제안을 앞세우지 않는다
    const pk = [keep.key, other.key].sort().join("|");
    if (took.has(pk)) { drop("duplicate"); continue; }
    let fix = "";
    if (p.rel === "partial") { fix = goodFix(p.fix, other.text, keep.text); if (!fix) { drop("bad-fix"); continue; } }
    let why = typeof p.why === "string" ? oneLine(p.why) : "";
    if (why.length < OVERLAP_WHY_MIN || why.length > OVERLAP_WHY_MAX || /(^|[^A-Za-z0-9])r[0-9]+(?![A-Za-z0-9])/.test(why) || !CU.safeText(why, OVERLAP_WHY_MAX)) why = ""; // 이유가 형식에 안 맞으면 이유만 비운다(짝은 유효)
    took.add(pk);
    pairs.push({ keep: keep.key, other: other.key, rel: p.rel, ...(fix ? { fix } : {}), why });
  }
  return { ok: true, pairs, dropped };
}

// 답을 짝으로 적는다 — 이번에 실린 줄·제안은 '이미 봄'. 저장 실패=false(안 본 것으로 남아 다음에 도는 호출이 다시 묻는다)
function recordPairs(ws, mat, pairs, runId) {
  const at = new Date().toISOString(), pk = (p) => [p.keep, p.other].sort().join("|");
  const now = new Set(pairs.map(pk));
  const all = (mat.st ? mat.st.pairs : []).filter((p) => !now.has(pk(p))).concat(pairs.map((p) => Object.assign({}, p, { at, ...(runId ? { runId } : {}) }))).slice(-OVERLAP_PAIRS_KEEP);
  const seen = [...new Set((mat.st ? mat.st.seen : []).concat(mat.items.map((x) => x.key)))].slice(-OVERLAP_SEEN_KEEP);
  return writeOverlapState(ws, mat.col.repoKey, { set: OVERLAP_SET_VERSION, seen, pairs: all, ranAt: at });
}

// ── 화면·승인이 쓰는 계획 — 저장된 짝을 '지금 있는 것'과 대조해 제안마다 무엇이 함께 정리되는지 계산한다(모델 호출 없음).
// covered=이미 있는 수칙이 같은 내용(올리지 않아도 됨) · by=다른 제안이 이 내용을 모두 담음 · lines=이 제안을 승인하면 빠지거나 고쳐질 옛 줄 ·
// closes=함께 거둘 다른 제안 · dest=들어갈 목록 · fp=이 계획의 지문(승인 단추가 본 것과 승인 순간의 계획이 같은지 대조).
function planFor(col, pairs, cand) {
  const byKey = new Map(col.lines.concat(col.cands).map((x) => [x.key, x]));
  const covered = [], by = [], lines = [], closes = [];
  const usedLine = new Set(), usedCand = new Set();
  for (const p of pairs) {
    const k = byKey.get(p.keep), o = byKey.get(p.other);
    if (!k || !o) continue;
    const why = String(p.why || "");
    if (p.rel === "contained" && o === cand) { if (k.t === "line") covered.push({ text: k.text, target: k.target, axis: k.axis, why }); else by.push({ candidateId: k.candidateId, text: k.text, why }); continue; }
    if (k === cand && o.t === "line") { if (!usedLine.has(o.key)) { usedLine.add(o.key); lines.push({ action: p.rel === "partial" ? "fix" : "drop", rel: p.rel, key: o.key, target: o.target, axis: o.axis, index: o.index, itemFp: o.itemFp, text: o.text, ...(p.rel === "partial" ? { fix: String(p.fix || "") } : {}), why }); } continue; }
    const peer = k === cand && o.t === "cand" ? o : (p.rel === "conflict" && o === cand && k.t === "cand" ? k : null);
    if (peer && !usedCand.has(peer.key)) { usedCand.add(peer.key); closes.push({ candidateId: peer.candidateId, key: peer.key, rel: p.rel, text: peer.text, why }); }
  }
  // 어느 목록으로 — 칸·작업 종류가 정하면 그대로. 자유로운 제안은 원래 '관련될 때'(서고)지만, '항상'(본문)에 있던 줄을 대신하거나 덜어 내면 그 목록을 이어받는다
  // (늘 지키던 내용이 '관련될 때만'으로 약해지지 않게). 본문 칸이 가득 차면 서고로 가고 본문 줄은 두 번째 승인 창에서 정리한다.
  const fixed = cand.kind === "curator" ? (cand.operation === "oos-add" ? "core" : "archive") : cand.axis !== "alwaysBlocker" ? "core" : "";
  let dest = fixed || "archive";
  if (!fixed && !col.virtual && lines.some((x) => x.target === "core")) {
    const room = col.lines.filter((x) => x.target === "core" && x.axis === cand.axis).length - lines.filter((x) => x.action === "drop" && x.target === "core" && x.axis === cand.axis).length;
    if (room + 1 <= CL.ENVELOPE_ITEM_MAX) dest = "core";
  }
  const usable = !cand.needsRewrite;
  const acts = usable ? { lines, closes } : { lines: [], closes: [] }; // 승인할 수 없는 옛 형식=함께 정리할 것도 없음
  return Object.assign({ candidateId: cand.candidateId, covered, by, dest, inherited: !fixed && dest === "core", rest: acts.lines.filter((x) => x.target !== dest).length }, acts, { fp: sha1(JSON.stringify([cand.key, dest, acts.lines.map((x) => [x.action, x.key, x.fix || ""]), acts.closes.map((x) => x.key)])) });
}
// 반환 {ok, byId: Map(candidateId → 계획 + pending)} · pending=칸 다시 보기 호출이 아직 이 제안의 겹침을 보지 않음(마지막 호출이 실패했으면 failReason)
function overlapView(ws, repo, contract) {
  const col = collect(ws, repo, contract);
  if (!col.ok) return { ok: false, reason: col.reason, byId: new Map() };
  const st0 = readOverlapState(ws, col.repoKey);
  const st = st0 && !st0.unreadable && st0.set === OVERLAP_SET_VERSION ? st0 : null;
  const seen = new Set(st ? st.seen : []);
  const byId = new Map();
  const alone = col.lines.length + col.cands.length < 2;
  let failReason = ""; try { const rs = require("./reseat.js").readReseatState(ws, col.repoKey); if (rs && rs.failedAt) failReason = String(rs.failReason || "failed"); else if (rs && rs.pairsFail) failReason = "answer:" + String(rs.pairsFail); } catch { failReason = ""; }
  for (const cand of col.cands) {
    const pl = planFor(col, st ? st.pairs : [], cand);
    if (!alone && !seen.has(cand.key) && CU.safeText(cand.text, 220)) { pl.pending = true; if (failReason) pl.failReason = failReason; }
    byId.set(cand.candidateId, pl);
  }
  return { ok: true, col, byId, unreadable: !!(st0 && st0.unreadable) };
}
function toItems(lines) { return { removeItems: lines.filter((x) => x.action === "drop").map((x) => ({ axis: x.axis, index: x.index, itemFp: x.itemFp })), replaceItems: lines.filter((x) => x.action === "fix").map((x) => ({ axis: x.axis, index: x.index, itemFp: x.itemFp, text: x.fix })) }; }
// 화면에 나가는 오류는 두 언어(error=한글 · errorEn=영문 — 화면이 언어에 맞게 고른다)
function bad(ko, en, extra) { return Object.assign({ ok: false, error: ko, errorEn: en }, extra); }
// 승인 초안 — 새 수칙 올림 + 같은 목록의 옛 줄 빼기/고침 + 겹친 제안 거두기를 한 초안(도장 1번)에. 다른 목록에 있는 옛 줄은 rest 로 돌려주어 두 번째 승인 창이 잇는다.
// opts {fp(단추가 본 계획), approvedHash, dest(첫 수칙서 단계에서 사용자가 고른 목록)}
function draftWithOverlap(ws, repo, candidateId, opts) {
  const o = opts || {};
  const v = overlapView(ws, repo);
  if (!v.ok) return bad("지금 수칙서나 제안 목록을 읽을 수 없어요(" + v.reason + ")", "The rulebook or the proposal list cannot be read right now (" + v.reason + ")");
  const pl = v.byId.get(candidateId);
  if (!pl) return bad("이 제안은 더 이상 판단 대기가 아니에요 — 화면을 새로고침한 뒤 다시 시도해 주세요", "This proposal is no longer waiting for your decision — refresh the page and try again", { changed: true });
  if (pl.fp !== String(o.fp || "")) return bad("그사이 겹치는 것이 달라졌어요 — 새로 보이는 내용을 확인하고 다시 눌러 주세요", "What overlaps has changed in the meantime — check what the card shows now and press again", { changed: true });
  const closeCandidates = pl.closes.map((x) => ({ candidateId: x.candidateId, into: candidateId }));
  if (v.col.virtual) { // 첫 수칙서 단계 — 정리할 옛 줄이 없다(제안끼리만)
    const d0 = CL.draftEnvelopeInitial(ws, repo, { addCandidateIds: [candidateId], closeCandidates, requireAdds: true });
    return Object.assign({}, d0, { plan: pl, rest: null });
  }
  const here = pl.lines.filter((x) => x.target === pl.dest), there = pl.lines.filter((x) => x.target !== pl.dest);
  const d = CL.draftEnvelopeRevision(ws, repo, Object.assign({ addCandidateIds: [candidateId], closeCandidates, approvedHash: String(o.approvedHash || ""), target: pl.dest, requireAdds: true, ...(here.length ? { expectedTargetHash: pl.dest === "archive" ? String(v.col.arcHash || "") : v.col.gen } : {}) }, toItems(here)));
  return Object.assign({}, d, { plan: pl, rest: d && d.ok && there.length ? { target: pl.dest === "archive" ? "core" : "archive", lines: there } : null });
}
// 두 번째 승인 초안 — 첫 승인 뒤 다른 목록에 남은 옛 줄을 지문으로 다시 찾아 빼거나 고친다(그사이 바뀐 줄은 건너뛰지 않고 거부).
function draftOverlapRest(ws, repo, rest) {
  const col = collect(ws, repo);
  if (!col.ok) return bad("지금 수칙서를 읽을 수 없어요(" + col.reason + ")", "The rulebook cannot be read right now (" + col.reason + ")");
  const now = new Map(col.lines.map((x) => [x.key, x]));
  const lines = [];
  for (const x of (rest && rest.lines) || []) { const cur = now.get(x.key); if (!cur) return bad("정리할 옛 수칙이 그사이 바뀌었어요", "The older rule to tidy has changed in the meantime"); lines.push(Object.assign({}, x, { axis: cur.axis, index: cur.index })); }
  return CL.draftEnvelopeRevision(ws, repo, Object.assign({ addCandidateIds: [], approvedHash: col.gen, target: rest.target, expectedTargetHash: rest.target === "archive" ? String(col.arcHash || "") : col.gen }, toItems(lines)));
}
// 한꺼번에 올리기 — 겹침을 반영해 묶음을 다시 가른다(순수). 이미 있는 수칙과 같은 제안·옛 줄을 고쳐야 하는 제안·서로 부딪히는 제안은 따로 판단하고,
// 고른 것끼리 같은 말이면 온전한 쪽만 올리며 나머지는 함께 거둔다. offIds=카드에서 '함께 정리'를 끈 제안 — 그 제안은 아무것도 빼거나 거두지 않고 저만 올라간다.
// 반환 {take, close:[{candidateId, into, rel}], excluded:[{id, why}]}
function overlapBatch(byId, takeIds, offIds) {
  const off = new Set(offIds || []);
  const get = (id) => { const p = (byId && typeof byId.get === "function" ? byId.get(id) : null) || null; return p && off.has(id) ? Object.assign({}, p, { lines: [], closes: [] }) : p; };
  const excluded = [];
  let take = (takeIds || []).filter((id) => {
    const p = get(id); if (!p) return true;
    if (p.covered.length) { excluded.push({ id, why: "overlap-covered" }); return false; }
    if (p.lines.length) { excluded.push({ id, why: "overlap-lines" }); return false; }
    return true;
  });
  const conflictWith = (id, other) => { const p = get(id); return !!(p && p.closes.some((x) => x.rel === "conflict" && x.candidateId === other)); };
  const clash = new Set(take.filter((id) => take.some((x) => x !== id && conflictWith(id, x))));
  take = take.filter((id) => { if (clash.has(id)) { excluded.push({ id, why: "overlap-conflict" }); return false; } return true; });
  const inTake = new Set(take);
  const loses = new Set(take.filter((id) => { const p = get(id); return !!(p && p.by.some((x) => inTake.has(x.candidateId) && !off.has(x.candidateId))); }));
  take = take.filter((id) => !loses.has(id));
  const close = [], closed = new Set(take);
  for (const id of take) { const p = get(id); if (!p) continue; for (const x of p.closes) if (!closed.has(x.candidateId)) { closed.add(x.candidateId); close.push({ candidateId: x.candidateId, into: id, rel: x.rel }); } }
  for (const id of loses) if (!closed.has(id)) excluded.push({ id, why: "overlap-dup" }); // 앞세운 쪽도 다른 것에 밀린 사슬 — 목록에 남아 다음에 판단
  return { take, close, excluded };
}

module.exports = { OVERLAP_SET_VERSION, OVERLAP_MAX_PER_RUN, OVERLAP_CAND_MAX, OVERLAP_RELS, OVERLAP_PAIR_EXAMPLE, stateFileFor, readOverlapState, collect, overlapMaterial, itemTags, overlapQuestion, pairsSchema, parsePairs, recordPairs, planFor, overlapView, draftWithOverlap, draftOverlapRest, overlapBatch };
