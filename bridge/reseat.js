"use strict";
/*
 * [RULEBOOK-SEATS 3-7 — 2026-11-21] 칸 다시 보기 담당 — 하네스가 스스로 잘못 앉은 수칙서 줄을 다시 고르는 길.
 * 소속: 정리 담당 계열(독립 실행 · 답안 쓴 쪽 아님 — D-2026-08-29-curation-independent). 사용자 말 분류 담당(classify.js)은 결과 장부에만 쓴다
 *   (D-2026-10-07 ⑤ · 2026-10-10 사용자 결정 '분류 담당이 후보 장부에 직접 쓴 후보가 수칙을 오염') — 그래서 이 일은 분류 담당이 아니라 이 모듈이 맡는다.
 * 회사: 정리 담당과 같은 규칙(탐색 담당의 유효 팔 — D-2026-09-06-curator-arm-follows-scout · curation.selectorArmForCuration).
 * 잠금: 정리 담당 잠금(curate.lock)을 같이 쓴다(정리 제안 실행과 동시에 돌지 않음).
 * 대상: ① 승인 본문의 지원 환경·결함 아님 줄 ② 판단 전(proposed) 사용자 약속 후보(칸 무관 · 한 후보=한 번). 언제나 결함 줄(본문·서고)은 1판 제외(설계 3-7·열린 항목 6-1).
 * 결과: 후보=같은 후보 번호에 칸 고침 행(reseat{from,to,why,at,runId} + 자동 전이 행과 같은 표시용 필드 · submitted 없음 — effectiveCandidateAxis 가 칸 권위로 반영)
 *       승인 줄='칸 옮김' 후보(kind reseat · 승인 1번=초안에서 원래 칸에서 지문으로 찾아 빼고 새 칸 끝에 넣음 · 문안 그대로). 수칙서는 사용자 도장 전에는 바뀌지 않는다.
 * 겹침(D-2026-12-23-overlap-tidy): 이 호출에 '겹치거나 부딪히는 짝' 질문을 함께 싣는다(bridge/overlap.js 가 질문·판독·계산 — 따로 부르지 않음). 처음 보는 줄·제안이 있을 때만 싣고,
 *       받은 짝은 후보 장부가 아니라 겹침 기록에만 적는다. 호출 시점·횟수는 겹침 때문에 바뀌지 않는다(묶음 지문은 칸을 다시 볼 줄로만 센다).
 * 언제: (칸 정의 판 · 수칙서 세대 · 대상 지문) 묶음마다 1회 자동 — `curate tick` 자식이 정리 제안을 부르지 않는 차례(기준 미달·같은 신호)에. 실패=10분 간격 뒤 재시도. 수동 `curate reseat [--force]`.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const CL = require("./contract-lib.js");
const CU = require("./curation.js");
const OV = require("./overlap.js");

const SEAT_SET_VERSION = "seats-v2";      // 칸 정의가 바뀌면 올린다(같은 수칙서도 새 정의로 한 번 다시 본다)
const RESEAT_MAX_PER_RUN = 5;             // 실행 1회당 칸 바꾸기 상한(소수 원칙 — 약한 결과보다 무결과)
const RESEAT_ITEM_MAX = 40;               // 한 번에 보는 줄 수 상한(본문 지원·결함 아님 24 + 판단 전 후보 16)
const RESEAT_SOURCE_AXES = ["supportedEnv", "outOfScope"]; // 승인 줄 중 다시 보는 칸
const RESEAT_FAIL_GAP_MS = 10 * 60 * 1000; // 실패 뒤 다시 부르기까지 간격
const RESEAT_WHY_MIN = 8, RESEAT_WHY_MAX = 120;

function sha1(s) { return crypto.createHash("sha1").update(String(s), "utf8").digest("hex"); }
function itemFpOfText(t) { return sha1(CL.normBacklogTitle(String(t))); } // 초안 관문 removeItems[].itemFp·정리 담당과 같은 규칙
function oneLine(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
function stateFileFor(ws, repoKey) { return path.join(CU.CURATION_DIR, CL.wsKeyFor(ws) + "." + String(repoKey || "norepo") + ".reseat.json"); }
function runsFileFor(ws) { return path.join(CU.CURATION_DIR, CL.wsKeyFor(ws) + ".reseat-runs.jsonl"); }
function readReseatState(ws, repoKey) {
  try { const o = JSON.parse(fs.readFileSync(stateFileFor(ws, repoKey), "utf8")); return o && typeof o === "object" ? o : null; }
  catch (e) { return e && e.code === "ENOENT" ? null : { unreadable: true }; }
}
function writeReseatState(ws, repoKey, st) { try { fs.mkdirSync(CU.CURATION_DIR, { recursive: true }); return CL.atomicWrite(stateFileFor(ws, repoKey), JSON.stringify(Object.assign({ schema: "reseat-state-v1" }, st))); } catch { return false; } }
function markReseatFailed(ws, repoKey, reason) { const st = readReseatState(ws, repoKey); if (st && st.unreadable) return false; return writeReseatState(ws, repoKey, Object.assign({}, st || {}, { failedAt: new Date().toISOString(), failReason: String(reason || "") })); }
function appendRun(ws, row) { try { fs.mkdirSync(CU.CURATION_DIR, { recursive: true }); fs.appendFileSync(runsFileFor(ws), JSON.stringify(Object.assign({ schema: "reseat-run-v1", wsKey: CL.wsKeyFor(ws), ts: new Date().toISOString() }, row)) + "\n"); return true; } catch { return false; } }
function alarm(ws, repoKey, ko, en) { CU.alarm(ws, "curation-failed", ko, en, { task: "reseat", step: "run", repoKey }); } // 정리 제안과 같은 종류 · 다른 일(task) — 서로의 경보를 지우지 않는다
function seatDefinitionLines(en) {
  return en
    ? ["supportedEnv = the environment/target/range the project is judged against", "alwaysBlocker = always a defect when violated", "outOfScope = not covered now (a situation not defended, or a thing not built) — must not be flagged", "judgingMethod = what decides pass/fail for a feature — which criterion is NOT used and which criterion IS used"]
    : ["supportedEnv = 판정 기준이 되는 실행 환경·대상·범위", "alwaysBlocker = 어기면 언제나 결함", "outOfScope = 지금 다루지 않음(방어하지 않기로 한 상황·만들지 않기로 한 것) — 결함으로 잡지 말 것", "judgingMethod = 그 기능을 무엇으로 합격·실패로 가르는지 — 어떤 기준으로는 가르지 않고 어떤 기준으로 가르는지"];
}

// 묶음 지문 — 칸 정의 판·세대·줄(종류·칸·지문·문안) — 다음 실행의 '이미 봄' 판정과 실행 뒤 기록이 같은 계산
function itemsFp(gen, items) { return sha1(JSON.stringify({ v: SEAT_SET_VERSION, gen, items: items.map((x) => [x.src, x.axis, x.itemFp || x.candidateId, sha1(x.text)]) })); }
function reseatInput(ws, repo, opts) {
  const o = opts || {};
  const c = o.contract || (() => { try { return CL.loadContract(ws); } catch { return null; } })();
  if (!c) return { ok: false, reason: "contract-unreadable" };
  const repoKey = CL.repoKeyOf(repo);
  let g = null; try { g = CL.envelopeGenFor(ws, repo, c); } catch { g = null; }
  if (!g || !g.gen) return { ok: false, reason: "envelope-inactive" };
  const items = [];
  if (!g.virtual) {
    const ev = CL.readVerifyEnvelope(repo);
    if (ev.st !== "ok" || ev.sha1 !== g.gen) return { ok: false, reason: "envelope-drift" };
    for (const ax of RESEAT_SOURCE_AXES) (ev.data[ax] || []).forEach((t, i) => { const v = CU.safeText(t, 200); if (!v) return; items.push({ src: "line", axis: ax, index: i, itemFp: itemFpOfText(t), text: v }); }); // 민감 형태=제외(ab-7 — 정리 담당과 같은 판정)
  }
  const cst = CL.readEnvelopeCandidatesState(ws);
  if (cst.readError) return { ok: false, reason: "candidates-unreadable" };
  for (const [k, rec] of cst.latest) {
    if (!rec || !k.endsWith("@" + g.gen) || rec.status !== "proposed" || rec.kind !== "user-constraint" || rec.repoKey !== repoKey) continue;
    if (CL.endedCandidate(cst.rows, rec.candidateId)) continue;
    if (cst.rows.some((r) => r && r.candidateId === rec.candidateId && r.reseat)) continue; // 한 후보=한 번(칸이 오가지 않게)
    const body = CL.candidateBodyText(cst.rows, rec.candidateId, typeof rec.title === "string" ? rec.title : "");
    if (typeof body !== "string" || !body) continue;
    const v = CU.safeText(body, 200); if (!v) continue;
    const ax = CL.effectiveCandidateAxis(cst.rows, rec.candidateId) || "alwaysBlocker";
    items.push({ src: "cand", candidateId: rec.candidateId, axis: ax, bodyFp: sha1(body), text: v }); // bodyFp=반영 직전 대조용(검증 지적 f-ecbafc51)
  }
  const take = items.slice(0, RESEAT_ITEM_MAX);
  take.forEach((it, i) => { it.ref = "r" + (i + 1); });
  const arm = CU.selectorArmForCuration(ws, c); // 정리 담당과 같은 회사(탐색 담당의 유효 팔)
  const fp = itemsFp(g.gen, take);
  return { ok: true, wsKey: CL.wsKeyFor(ws), repoKey, gen: g.gen, virtual: !!g.virtual, items: take, more: items.length > take.length, arm, inputFp: fp };
}
function buildReseatPrompt(input, lang, ov) {
  const en = lang === "en";
  const L = [];
  const both = !!(ov && ov.ask); // 겹침 질문을 함께 싣는 호출
  if (both) L.push(en ? "There are two tasks on the same lines; answer both in one JSON object.\n[Task 1 — seats] Only lines without the overlap-only mark." : "같은 줄들을 두고 할 일이 두 가지입니다. 둘을 JSON 객체 하나로 답합니다.\n[할 일 1 — 칸] overlap-only 표시가 없는 줄만 봅니다.");
  L.push(en ? "You are an independent reviewer of where each line of a project's verification rulebook sits. Each line below sits in one seat. Decide, by what the line DOES to a verdict, whether it sits in the wrong seat. Output only lines whose seat should change — no result is better than a weak one. At most " + RESEAT_MAX_PER_RUN + "."
    : "당신은 프로젝트 검증 수칙서의 각 줄이 어느 칸에 앉아야 하는지 보는 독립 담당입니다. 아래 줄은 지금 각자 한 칸에 앉아 있습니다. 줄이 판정에 무엇을 하는지를 기준으로, 칸이 틀린 줄만 고릅니다 — 약한 결과보다 무결과가 낫습니다. 최대 " + RESEAT_MAX_PER_RUN + "건.");
  L.push(en ? "Seats:" : "칸:");
  for (const d of seatDefinitionLines(en)) L.push("- " + d);
  L.push(en ? "Rules: judge by the line's effect on a verdict, not by a single phrase in it. A line that both excludes one criterion and sets another belongs to judgingMethod. why = one line (8–120 chars). No secrets/personal data. Do not rewrite lines." : "규칙: 줄 안의 한 구절이 아니라 줄 전체가 판정에 하는 일로 가른다. 어떤 기준을 빼면서 다른 기준을 정하는 줄은 judgingMethod 다. why=한 줄(8~120자). 비밀값·개인정보 금지. 문안은 고치지 않는다.");
  if (both) L.push(...OV.overlapQuestion(lang));
  if (both) L.push((en ? "Output exactly one JSON object and nothing else: " : "출력은 JSON 객체 하나뿐(다른 글 금지): ") + "{\"changes\":[{\"ref\":\"r1\",\"seat\":\"supportedEnv|alwaysBlocker|outOfScope|judgingMethod\",\"why\":\"…\"}]," + OV.OVERLAP_PAIR_EXAMPLE + "}" + (en ? " — nothing to report: empty arrays." : " — 없으면 빈 배열."));
  else L.push(en ? "Output exactly one JSON object and nothing else: {\"changes\":[{\"ref\":\"r1\",\"seat\":\"supportedEnv|alwaysBlocker|outOfScope|judgingMethod\",\"why\":\"…\"}]} — none: {\"changes\":[]}." : "출력은 JSON 객체 하나뿐(다른 글 금지): {\"changes\":[{\"ref\":\"r1\",\"seat\":\"supportedEnv|alwaysBlocker|outOfScope|judgingMethod\",\"why\":\"…\"}]} — 없음은 {\"changes\":[]}.");
  L.push("");
  if (!both) { for (const it of input.items) L.push("<<" + it.ref + " seat=" + it.axis + ">> " + it.text); return L.join("\n"); }
  const byRef = new Map(ov.items.map((x) => [x.ref, x]));
  for (const it of input.items) { const x = byRef.get(it.ref); L.push("<<" + it.ref + " seat=" + it.axis + (x ? OV.itemTags(x) : "") + ">> " + it.text); }
  for (const x of ov.items) if (x.extra) L.push("<<" + x.ref + " seat=" + x.axis + OV.itemTags(x) + ">> " + x.safe);
  return L.join("\n");
}
function reseatSchema(input, ov) {
  const refs = ((input && input.items) || []).map((x) => x.ref);
  const pairs = ov && ov.ask ? { pairs: OV.pairsSchema(ov.items) } : {};
  return { type: "object", additionalProperties: false, required: ["changes", ...Object.keys(pairs)], properties: { ...pairs, changes: { type: "array", maxItems: RESEAT_MAX_PER_RUN, items: { type: "object", additionalProperties: false, required: ["ref", "seat", "why"], properties: { ref: refs.length ? { type: "string", enum: refs } : { type: "string" }, seat: { type: "string", enum: CL.ENVELOPE_AXES.slice() }, why: { type: "string" } } } } } };
}
// 판독 — 손상(JSON 아님·배열 아님·상한 초과·모르는 ref·칸 밖)=전량 거부(fail-closed) · 같은 칸·형식 위반 why=항목 탈락
function parseReseatOutput(raw, input, ov) {
  let o = null;
  const s = String(raw || "").trim();
  try { o = JSON.parse(s); } catch { const m = /\{[\s\S]*\}/.exec(s); if (m) { try { o = JSON.parse(m[0]); } catch { o = null; } } }
  if (!o || typeof o !== "object" || !Array.isArray(o.changes)) return { ok: false, reason: "no-json" };
  if (o.changes.length > RESEAT_MAX_PER_RUN) return { ok: false, reason: "too-many" };
  const byRef = new Map(input.items.map((x) => [x.ref, x]));
  const items = [], dropped = [], seen = new Set();
  const asked = !!(ov && ov.ask), extra = new Set(asked ? ov.items.filter((x) => x.extra).map((x) => x.ref) : []);
  let pr = null;
  if (asked) pr = OV.parsePairs(o.pairs, ov.items); // 겹침 답이 손상=겹침만 버린다 — 칸 결과까지 버리면 겹침 때문에 호출이 한 번 더 생긴다(다음에 도는 호출이 다시 묻는다)
  for (const ch of o.changes) {
    if (ch && typeof ch === "object" && extra.has(ch.ref)) { dropped.push({ ref: ch.ref, reason: "overlap-only" }); continue; } // 겹침만 보는 줄=칸은 다루지 않음
    if (!ch || typeof ch !== "object" || typeof ch.ref !== "string" || !byRef.has(ch.ref)) return { ok: false, reason: "bad-ref" };
    if (typeof ch.seat !== "string" || !CL.ENVELOPE_AXES.includes(ch.seat)) return { ok: false, reason: "bad-seat" };
    const it = byRef.get(ch.ref);
    if (seen.has(ch.ref)) { dropped.push({ ref: ch.ref, reason: "duplicate-ref" }); continue; }
    seen.add(ch.ref);
    if (ch.seat === it.axis) { dropped.push({ ref: ch.ref, reason: "same-seat" }); continue; }
    const why = typeof ch.why === "string" ? oneLine(ch.why) : "";
    if (why.length < RESEAT_WHY_MIN || why.length > RESEAT_WHY_MAX || !CU.safeText(why, RESEAT_WHY_MAX)) { dropped.push({ ref: ch.ref, reason: "bad-why" }); continue; }
    items.push({ item: it, to: ch.seat, why });
  }
  return { ok: true, items, dropped, ...(pr ? (pr.ok ? { pairs: pr.pairs, pairsDropped: pr.dropped } : { pairsFail: pr.reason }) : {}) };
}
function reseatCandidateIdFor(input, it, to) { return CL.envelopeCandidateId("reseat", input.wsKey + "|" + input.repoKey + "|" + it.axis + "|" + it.itemFp + "|" + to); }
function commitReseat(ws, input, parsed, meta) {
  const m = meta || {};
  const runId = String(m.runId || "");
  const cst = CL.readEnvelopeCandidatesState(ws);
  if (cst.readError) return { ok: false, reason: "candidates-unreadable" };
  const ts = new Date().toISOString();
  const rows = [], moved = [], reseated = [], dropped = parsed.dropped.slice();
  for (const p of parsed.items) {
    const it = p.item;
    if (it.src === "cand") {
      // 반영 직전 대조 — 담당이 답하는 사이 그 후보가 재상신(칸·문안 변경)·처분됐으면 옛 결과로 덮지 않는다
      const recNow = cst.latest.get(it.candidateId + "@" + input.gen);
      const bodyNow = CL.candidateBodyText(cst.rows, it.candidateId, recNow && typeof recNow.title === "string" ? recNow.title : "");
      if (!recNow || recNow.status !== "proposed" || CL.endedCandidate(cst.rows, it.candidateId) || (CL.effectiveCandidateAxis(cst.rows, it.candidateId) || "alwaysBlocker") !== it.axis || typeof bodyNow !== "string" || sha1(bodyNow) !== it.bodyFp || cst.rows.some((r) => r && r.candidateId === it.candidateId && r.reseat)) { dropped.push({ ref: it.ref, reason: "input-changed" }); continue; }
      // 자동 전이 행과 같은 표시용 필드(ucKeepFields — 문안 칸 포함·권위 아님)를 싣되 submitted 는 싣지 않는다 — 문안·근거·출처 권위는 상신 행 그대로(effectiveSubmittedRow)
      const rec0 = cst.latest.get(it.candidateId + "@" + input.gen) || {};
      const meta0 = cst.rows.find((r) => r && r.candidateId === it.candidateId && (r.title || r.kind)) || {};
      rows.push(Object.assign(CL.ucKeepFields(rec0, meta0, cst.rows), { candidateId: it.candidateId, envelopeHash: input.gen, status: "proposed", kind: "user-constraint", repoKey: input.repoKey, title: String(rec0.title || meta0.title || ""), why: String(rec0.why || meta0.why || ""), provider: rec0.provider || meta0.provider || "", sessionId: rec0.sessionId || meta0.sessionId || "", turnAnchor: rec0.turnAnchor || meta0.turnAnchor || "", sourceHash: rec0.sourceHash || meta0.sourceHash || "", axis: p.to, reseat: { from: it.axis, to: p.to, why: p.why, at: ts, ...(runId ? { runId } : {}) }, note: "칸 다시 보기(정리 담당 계열) — 칸만 고침", ts }));
      reseated.push(it.candidateId);
    } else {
      if (input.virtual) { dropped.push({ ref: it.ref, reason: "gen0-line" }); continue; }
      const cid = reseatCandidateIdFor(input, it, p.to);
      if (CL.userDeclinedCandidate(cst.rows, cid)) { dropped.push({ ref: it.ref, reason: "user-declined" }); continue; }
      if (cst.latest.get(cid + "@" + input.gen)) { dropped.push({ ref: it.ref, reason: "duplicate" }); continue; }
      rows.push({ candidateId: cid, envelopeHash: input.gen, status: "proposed", kind: "reseat", origin: "reseat", operation: "move", repoKey: input.repoKey, fromAxis: it.axis, index: it.index, itemFp: it.itemFp, toAxis: p.to, title: it.text, why: p.why, ...(runId ? { runId } : {}), ts });
      moved.push(cid);
    }
  }
  if (rows.length && !CL.appendEnvelopeCandidates(ws, rows)) return { ok: false, reason: "candidates-write" };
  return { ok: true, reseated, moved, dropped };
}
// 자동 차례 판단 — 같은 묶음(칸 정의 판·세대·대상 지문)을 이미 봤으면 돌지 않음 · 실패 뒤 간격 · 대상 0=기록만
function reseatNeed(ws, repo, c) {
  const input = reseatInput(ws, repo, { contract: c });
  if (!input.ok) return { need: false, reason: input.reason, input };
  if (!input.items.length) return { need: false, reason: "no-items", input };
  const st = readReseatState(ws, input.repoKey);
  if (st && st.unreadable) return { need: false, reason: "state-unreadable", input };
  if (st && st.seatSet === SEAT_SET_VERSION && st.gen === input.gen && st.inputFp === input.inputFp) return { need: false, reason: "seen", input };
  if (st && st.failedAt && Date.now() - (Date.parse(st.failedAt) || 0) < RESEAT_FAIL_GAP_MS) return { need: false, reason: "recent-failure", input };
  return { need: true, reason: "new", input };
}
function pageRunnerFor(arm, injected) {
  if (typeof injected === "function") return injected;
  if (arm === "deepseek") return CU.runCurationDeepseekPage; // 정리 담당과 같은 DeepSeek 페이지 실행기
  return require("./selector-runner.js").runSelectorPage;
}
// 실행 — opts {pageRunner(시험 주입), lang, contract, timeoutMs, trigger, force}
async function runReseat(ws, opts) {
  const o = opts || {};
  const t0 = Date.now();
  const trigger = o.trigger === "auto" ? "auto" : "manual";
  const runId = sha1(CL.wsKeyFor(ws) + "|reseat|" + t0 + "|" + process.pid + "|" + Math.random()).slice(0, 12);
  const c = o.contract || (() => { try { return CL.loadContract(ws); } catch { return null; } })();
  if (!c) return { st: "contract-unreadable" };
  let repo; try { repo = CL.resolveScoutRepo(ws, c).repo; } catch { repo = null; }
  if (!repo) return { st: "repo-unresolved" };
  const lk = CU.acquireCurateLock(ws); // 정리 제안 실행과 같은 잠금(동시 1개)
  if (!lk.ok) return { st: "locked", reason: lk.reason };
  try {
    const nd = reseatNeed(ws, repo, c);
    const input = nd.input;
    if (!input || !input.ok) { appendRun(ws, { runId, trigger, repoKey: CL.repoKeyOf(repo), outcome: "input-failed", reason: nd.reason, durationMs: Date.now() - t0 }); return { st: "input-failed", reason: nd.reason }; }
    if (!input.items.length) { writeReseatState(ws, input.repoKey, { seatSet: SEAT_SET_VERSION, gen: input.gen, inputFp: input.inputFp, ranAt: new Date().toISOString(), outcome: "no-items" }); return { st: "no-items" }; }
    if (!nd.need && !o.force) return { st: "seen", reason: nd.reason };
    const lang = o.lang || CL.loadLang();
    const runner = pageRunnerFor(input.arm, o.pageRunner);
    let ov = null; try { ov = OV.overlapMaterial(ws, repo, c, input.items, { force: o.force === true }); } catch { ov = null; } // 겹침 질문 재료 — 만들지 못해도 칸 다시 보기는 종전대로
    const h = runner({ arm: input.arm, prompt: buildReseatPrompt(input, lang, ov), timeoutMs: Number(o.timeoutMs) || CL.SELECTOR_PAGE_TIMEOUT_MS, schema: reseatSchema(input, ov) });
    const r = await h.promise;
    const common = { runId, trigger, repoKey: input.repoKey, gen: input.gen, arm: input.arm, items: input.items.length, inputFp: input.inputFp, ...(ov && ov.ask ? { overlapItems: ov.items.length } : {}) };
    if (!r || !r.ok) {
      const key = (r && r.key) || "call-failed";
      appendRun(ws, Object.assign({ outcome: "failed", reason: key, durationMs: Date.now() - t0 }, common)); markReseatFailed(ws, input.repoKey, key);
      alarm(ws, input.repoKey, "수칙서 칸 다시 보기가 실패했습니다(" + key + ") — 수칙서는 그대로이고 다음 차례에 다시 봅니다(검증 무영향).", "Rulebook seat review failed (" + key + ") — the rulebook is unchanged and it is retried next time (verification unaffected).");
      return { st: "call-failed", reason: key };
    }
    const parsed = parseReseatOutput(r.output, input, ov);
    if (!parsed.ok) {
      appendRun(ws, Object.assign({ outcome: "failed", reason: "parse:" + parsed.reason, durationMs: Date.now() - t0 }, common)); markReseatFailed(ws, input.repoKey, "parse:" + parsed.reason);
      alarm(ws, input.repoKey, "수칙서 칸 다시 보기 답을 읽을 수 없어 전량 거부했습니다(" + parsed.reason + ") — 다음 차례에 다시 봅니다.", "The rulebook seat review answer was unreadable and rejected as a whole (" + parsed.reason + ") — retried next time.");
      return { st: "parse-failed", reason: parsed.reason };
    }
    if (parsed.pairs && !OV.recordPairs(ws, ov, parsed.pairs, runId)) { delete parsed.pairs; delete parsed.pairsDropped; parsed.pairsFail = "write"; } // 저장 못 함=아직 안 본 것으로 남아 다음에 도는 호출이 다시 묻는다
    const ovRow = parsed.pairs ? { pairs: parsed.pairs.length, pairsDropped: parsed.pairsDropped } : parsed.pairsFail ? { pairsFail: parsed.pairsFail } : {};
    const cm = commitReseat(ws, input, parsed, { runId });
    if (!cm.ok) { appendRun(ws, Object.assign({ outcome: "failed", reason: "commit:" + cm.reason, durationMs: Date.now() - t0 }, common)); markReseatFailed(ws, input.repoKey, "commit:" + cm.reason); return { st: "commit-failed", reason: cm.reason }; }
    // 본 묶음 기억=담당에게 실제로 보낸 줄 가운데 칸을 고친 후보를 뺀 나머지의 지문(검증 지적 f-ecbafc51) — 답하는 사이 새로 생긴 후보·바뀐 후보는 다음 실행 지문이 달라 다시 본다
    const doneSet9 = new Set(cm.reseated);
    const fpAfter = itemsFp(input.gen, input.items.filter((x) => !(x.src === "cand" && doneSet9.has(x.candidateId)))); // 상한(40줄) 밖 줄은 이번 묶음에서 못 봄 — 대상이 바뀌면(세대·후보 변화) 다시 본다(1판 한계)
    const nChg = cm.reseated.length + cm.moved.length;
    writeReseatState(ws, input.repoKey, { seatSet: SEAT_SET_VERSION, gen: input.gen, inputFp: fpAfter, ranAt: new Date().toISOString(), outcome: nChg ? "changes" : "none", runId, ...(parsed.pairsFail ? { pairsFail: parsed.pairsFail } : {}) });
    appendRun(ws, Object.assign({ outcome: nChg ? "changes" : "none", reseated: cm.reseated, moved: cm.moved, dropped: cm.dropped, ...ovRow, durationMs: Date.now() - t0 }, common));
    CU.closeAlarm(ws, "reseat", input.repoKey, ["run"]); // 다시 보기가 끝까지 됐다(D-2026-12-22-alert-close-on-success)
    return { st: "ok", reseated: cm.reseated, moved: cm.moved, dropped: cm.dropped, runId, items: input.items.length, arm: input.arm, ...(parsed.pairs ? { pairs: parsed.pairs, pairsDropped: parsed.pairsDropped } : parsed.pairsFail ? { pairsFail: parsed.pairsFail } : {}) };
  } finally { CU.releaseCurateLock(ws, lk.token); }
}
function readReseatRuns(ws) { try { return String(fs.readFileSync(runsFileFor(ws), "utf8")).split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } }

module.exports = { SEAT_SET_VERSION, RESEAT_MAX_PER_RUN, RESEAT_ITEM_MAX, RESEAT_SOURCE_AXES, RESEAT_FAIL_GAP_MS, stateFileFor, runsFileFor, readReseatState, readReseatRuns, reseatInput, buildReseatPrompt, reseatSchema, parseReseatOutput, reseatCandidateIdFor, commitReseat, reseatNeed, runReseat };
