// 화면 개편 묶음 4(실시간 검증 — docs/UI-REDESIGN-2026-11-07.md §4 · 목업 Verify) — 계산 함수와 웹뷰 함수를 빌드 산출물에서 직접 불러 실제로 실행한다.
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
const UL = require(path.join(ROOT, "out", "ui-live.js"));
const UV = require(path.join(ROOT, "out", "ui-verify.js"));
const US = require(path.join(ROOT, "out", "ui-shell.js"));
const CL0 = require(path.join(ROOT, "bridge", "contract-lib.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8").replace(/\r\n?/g, "\n");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
process.on("uncaughtException", (e) => { console.error("시험 코드 예외:", e && e.stack); process.exit(2); });

const normWs = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const now = Date.parse("2026-11-07T12:00:00Z");
const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
const ws = "D:\\work\\proj";
const C1 = "cl:s1:2026-11-07T11:00:00.000Z", C0 = "cl:s0:2026-11-06T09:00:00.000Z";
const row = (o) => JSON.stringify(Object.assign({ workspace: "d:/work/proj", outcome: "accepted" }, o));
const head = (o) => Object.assign({ id: "ask-x", state: "succeeded", workspace: "d:/work/proj", campaignId: C1, verifyRound: 1, verifyBudget: 5, startedAt: now - 60000, finishedAt: now - 30000, deadlineAt: now + 3600000, selected: 0 }, o);
const answer = (body, tail) => "# 연결 세션 abc (workspace)\n\n" + body + "\n\n---\n[Claude 처리 안내 — 색 라벨이 아니라 다음 행동]\nCodex 선언: 검증: 실패\n" + (tail || "");
const inp = (o) => Object.assign({ verdictsRaw: "", findings: [], ws, normWs, now, camp: null, jobs: [], answerOf: () => null, normTitle: CL0.normBacklogTitle, fallbackCap: 3 }, o);

console.log("[1] 회차별 결과 계산 — 지금 지시 · 상한 칸 · 판정 · 진행 중");
{
  const verdicts = [
    row({ ts: iso(300), campaignId: C0, verifyRound: 1, budget: 5, verdict: "pass", durationMs: 50000, model: "m-old", effort: "low" }),
    row({ ts: iso(50), campaignId: C1, verifyRound: 1, budget: 5, verdict: "fail", durationMs: 100000, model: "gpt-x", effort: "high" }),
    row({ ts: iso(40), campaignId: C1, verifyRound: 2, budget: 5, verdict: "pass", machineEffective: "pass-notes", durationMs: 200000, model: "gpt-x", effort: "high" }),
    row({ ts: iso(30), campaignId: C1, verifyRound: 3, budget: 5, outcome: "timeout", verdict: "fail" }),
    row({ ts: iso(20), campaignId: C1, verifyRound: 1, budget: 5, verdict: "pass", workspace: "d:/other" }),
    row({ ts: iso(-5), campaignId: C1, verifyRound: 4, budget: 5, verdict: "pass" }),
    "{깨진 줄",
  ].join("\n");
  const findings = [
    { type: "finding", findingId: "f-a", campaignId: C1, round: 1, tag: "blocker", title: "막는 지적 A", titleNorm: CL0.normBacklogTitle("막는 지적 A") },
    { type: "finding", findingId: "f-b", campaignId: C1, round: 1, tag: "보완", title: "보완 지적 B", titleNorm: CL0.normBacklogTitle("보완 지적 B") },
    { type: "disposition", campaignId: C1, findingId: "f-a", choice: "fix-fact", note: "고친 근거", asOfRound: 1 },
    { type: "disposition", campaignId: C1, findingId: "f-b", choice: "rebut", note: "반박 근거", asOfRound: 2 },
    { type: "finding", findingId: "f-c", campaignId: C1, round: 2, tag: "보완", title: "새 보완 C" },
  ];
  const camp = { campaignId: C1, count: 3, budget: 5 };
  const r = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, camp }));
  ok(r.campaignId === C1 && r.cap === 5 && r.rounds.length === 5 && r.running === null, "지금 지시=캠페인 회차 기록 · 칸 수=그 지시의 상한 5 " + JSON.stringify([r.campaignId, r.cap, r.rounds.length]));
  ok(r.rounds.map((x) => x.status).join(",") === "done,done,run-failed,empty,empty", "회차 상태=판정·판정·실행 실패·빈칸·빈칸(미래 시각 기록·다른 폴더 제외) " + r.rounds.map((x) => x.status).join(","));
  ok(r.rounds[0].verdict === "fail" && r.rounds[0].findings === 2 && r.rounds[0].blockers === 1 && r.rounds[1].verdict === "pass-notes" && r.rounds[2].outcome === "timeout", "판정=실효 판정(기계 판독 정정 우선) · 지적 수=지적 계보 장부");
  ok(r.startedAt === Date.parse("2026-11-07T11:00:00.000Z"), "지시 시작 시각=캠페인 id 끝의 시각");
  ok(r.typicalMs === 100000 && r.verifier && r.verifier.model === "gpt-x" && r.verifier.effort === "high", "보통 걸리는 시간=이 폴더 최근 검증 중앙값(3건 이상) · 모델=마지막 검증 " + JSON.stringify([r.typicalMs, r.verifier]));
  const two = UL.liveRounds(inp({ verdictsRaw: [row({ ts: iso(50), campaignId: C1, verifyRound: 1, budget: 5, verdict: "fail", durationMs: 100000 }), row({ ts: iso(40), campaignId: C1, verifyRound: 2, budget: 5, verdict: "pass", durationMs: 200000 })].join("\n"), camp }));
  ok(two.typicalMs === null, "표본 2건이면 '보통 걸리는 시간'을 말하지 않음");
  const even = UL.liveRounds(inp({ verdictsRaw: [1000, 2000, 100000, 200000].map((ms, k) => row({ ts: iso(60 - k), campaignId: C1, verifyRound: k + 1, budget: 5, verdict: "pass", durationMs: ms })).join("\n"), camp }));
  ok(even.typicalMs === 51000, "짝수 표본의 중앙값=가운데 두 값의 평균(1000·2000·100000·200000 → 51000) " + even.typicalMs);
  ok(r.rounds[0].itemsFrom === "ledger" && r.rounds[0].items.map((i) => i.title + ":" + i.state).join("|") === "막는 지적 A:fix-fact|보완 지적 B:", "답 원문이 없으면 장부 제목으로 · 처리는 그 회차에 정한 것만(asOfRound) " + JSON.stringify(r.rounds[0].items));
  // 진행 중 작업이 있으면 그 지시 · 그 회차
  const act = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, camp, jobs: [head({ id: "ask-run", state: "running", verifyRound: 4, startedAt: now - 70000, finishedAt: null, selected: 2 })] }));
  ok(act.running && act.running.round === 4 && act.running.selected === 2 && act.rounds[3].status === "running", "진행 중 검증 작업=그 회차 '진행 중' · 함께 보낸 보관 수칙 수");
  const other = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, camp, jobs: [head({ id: "ask-o", state: "running", workspace: "d:/other", verifyRound: 4 })] }));
  ok(other.running === null, "다른 폴더의 진행 중 작업은 안 셈");
  const stale = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, camp, jobs: [head({ id: "ask-s", state: "running", verifyRound: 4, deadlineAt: now - 120000 })] }));
  ok(stale.running === null, "마감이 1분 넘게 지난 작업은 진행 중이 아님");
  const newCamp = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, camp, jobs: [head({ id: "ask-n", state: "queued", campaignId: "cl:s1:2026-11-07T11:58:00.000Z", verifyRound: 1, verifyBudget: 2 })] }));
  ok(newCamp.campaignId === "cl:s1:2026-11-07T11:58:00.000Z" && newCamp.cap === 2 && newCamp.rounds.length === 2 && newCamp.rounds[0].status === "running", "새 지시의 첫 검증이 돌면 그 지시(상한=작업에 고정된 값)");
  // 상한 없음 — 쓴 만큼만 · 예약했는데 기록 없음
  const unl = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, camp: { campaignId: C1, count: 4, budget: 0 } }));
  ok(unl.cap === 0 && unl.rounds.length === 4 && unl.rounds[3].status === "no-record", "상한 없음(0)=쓴 회차만 · 예약됐는데 판정 기록 없는 회차=기록 없음 " + unl.rounds.map((x) => x.status).join(","));
  // 회차 기록 없음 → 마지막 검증 기록의 지시
  const noCamp = UL.liveRounds(inp({ verdictsRaw: verdicts, findings }));
  ok(noCamp.campaignId === C1 && noCamp.cap === 5, "회차 기록 파일이 없으면 마지막 검증 기록의 지시·상한");
  ok(UL.liveRounds(inp({ ws: null, verdictsRaw: verdicts })).rounds.length === 0 && UL.liveRounds(inp({})).campaignId === null, "폴더 없음·기록 없음=빈 칸");
}

console.log("[2] 답 원문 — 요약 · 지적 목록(파일 위치) · 판정 아래 안내 줄");
{
  const body = "**핵심 판정**\n\n앞 판의 [반례](D:/x.ts:3)는 `고쳐졌지만` 새 경로가 남았습니다. 이 경로는 실제로 재현됩니다.\n\n[지적 목록 v2]\n"
    + JSON.stringify({ id: "f-a", tag: "blocker", title: "막는 지적 A", file: "src/a.ts", line: 12 }) + "\n"
    + JSON.stringify({ id: "f-a19c2e02", tag: "보완", title: "새 보완 C", file: "src/c.ts" }) + "\n[지적 목록 끝]\n검증: 실패"; // 형식은 맞지만 장부에 없는 번호(Codex 가 새 지적에 스스로 매긴 번호 — 실제 기록에 있는 모양)
  const tail = "[재판단 규약 — 이 검증이 시작될 때 확정된 문안]\n예: 블록은 [지적 목록 v2] 로 시작하고 [지적 목록 끝] 으로 끝난다\n[지적 목록 끝]\n[인용 대조] 본문 링크 1";
  const out = answer(body, tail);
  const p = UL.answerParts(out);
  ok(p.summary === "핵심 판정 앞 판의 반례는 고쳐졌지만 새 경로가 남았습니다. 이 경로는 실제로 재현됩니다.", "요약=머리 줄 다음부터 80자가 찰 때까지(제목 한 줄이면 다음 문단까지) · 강조·링크 표기 제거 " + JSON.stringify(p.summary));
  ok(p.tech.startsWith("[Claude 처리 안내") && p.tech.endsWith("[인용 대조] 본문 링크 1"), "판정 아래 안내 줄=하네스 안내부터 끝까지 원문");
  const long = UL.answerParts(answer("가".repeat(500)));
  ok(long.summary.length === 300 && long.summary.endsWith("…"), "요약 300자");
  // 블록은 Codex 답 쪽에서만 — 안내 쪽 표식 비슷한 줄이 블록을 손상으로 만들지 않는다
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-verify-ans-"));
  fs.writeFileSync(path.join(dir, "ask-a1.out"), out);
  const ans = UL.readAnswer(dir, "ask-a1", CL0.parseFindingsBlock);
  ok(ans && ans.block && ans.block.ok && ans.block.findings.length === 2, "지적 블록은 답 쪽만 읽어 손상 없음(안내 쪽 표식 비슷한 줄 무시) " + JSON.stringify(ans && ans.block && [ans.block.ok, ans.block.findings.length]));
  ok(!CL0.parseFindingsBlock(out).ok, "(대조) 원문 전체를 읽으면 손상으로 읽힘 — 나눠 읽는 이유");
  ok(UL.readAnswer(dir, "ask-none", CL0.parseFindingsBlock) === null, "답 원문 파일이 없으면 null");
  // 계산에 묶기 — 처리: 블록 id 가 장부에 있으면 그 id, 없으면(Codex 가 지은 번호) 같은 제목의 장부 지적
  const verdicts = [row({ ts: iso(50), campaignId: C1, verifyRound: 1, budget: 3, verdict: "fail" })].join("\n");
  const findings = [
    { type: "finding", findingId: "f-a", campaignId: C1, round: 1, tag: "blocker", title: "막는 지적 A" },
    { type: "finding", findingId: "f-c9", campaignId: C1, round: 1, tag: "보완", title: "새 보완 C" },
    { type: "disposition", campaignId: C1, findingId: "f-a", choice: "fix-fact", note: "근거 A", asOfRound: 1 },
    { type: "disposition", campaignId: C1, findingId: "f-c9", choice: "park", note: "보관 영수증", asOfRound: 1 },
  ];
  const r = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, jobs: [head({ id: "ask-a1" })], answerOf: (id) => UL.readAnswer(dir, id, CL0.parseFindingsBlock) }));
  const x = r.rounds[0];
  ok(x.answer && x.itemsFrom === "answer" && x.summary.startsWith("핵심 판정") && x.tech.includes("[인용 대조]"), "답 원문이 있으면 요약·안내 줄·지적 목록을 원문에서");
  ok(x.items.map((i) => [i.tag, i.title, i.file, i.line, i.state].join(":")).join("|") === "blocker:막는 지적 A:src/a.ts:12:fix-fact|보완:새 보완 C:src/c.ts::park", "지적=등급·제목·파일:줄·처리(Codex 가 지은 번호는 제목으로 장부와 이음) " + JSON.stringify(x.items));
  ok(x.items[1].note === "보관 영수증", "처리 근거 글도 함께(마우스를 올리면 보임)");
  fs.writeFileSync(path.join(dir, "ask-a2.out"), answer("본문\n\n[지적 목록 v2]\n{깨진 줄\n[지적 목록 끝]\n검증: 실패"));
  const r2 = UL.liveRounds(inp({ verdictsRaw: verdicts, findings, jobs: [head({ id: "ask-a2" })], answerOf: (id) => UL.readAnswer(dir, id, CL0.parseFindingsBlock) }));
  ok(r2.rounds[0].itemsFrom === "ledger" && r2.rounds[0].items.length === 2 && r2.rounds[0].listBroken === true, "블록이 손상이면 장부 제목으로 + '목록을 읽을 수 없음' 표시");
  ok(x.listBroken === false, "정상 블록=읽을 수 있음");
  // 작성부는 손상된 목록을 장부에 일부만 올리지 않는다 → 장부가 비어 있는 손상 회차가 평소에 생긴다(1회차 검증 지적 · 실제 사례: 빈 대괄호 [] 한 줄)
  fs.writeFileSync(path.join(dir, "ask-a3.out"), answer("본문입니다. 지적 목록 형식을 틀렸습니다.\n\n[지적 목록 v2]\n[]\n[지적 목록 끝]\n검증: 통과"));
  const r3 = UL.liveRounds(inp({ verdictsRaw: verdicts, findings: [], jobs: [head({ id: "ask-a3" })], answerOf: (id) => UL.readAnswer(dir, id, CL0.parseFindingsBlock) }));
  ok(r3.rounds[0].listBroken === true && r3.rounds[0].itemsFrom === "none" && r3.rounds[0].findings === 0, "★손상 블록+빈 장부=지적 수 모름(listBroken) — '지적 없음' 아님 " + JSON.stringify([r3.rounds[0].listBroken, r3.rounds[0].itemsFrom]));
  fs.writeFileSync(path.join(dir, "ask-a4.out"), answer("본문만 있고 지적 목록 블록이 없습니다.\n\n검증: 통과"));
  const r4 = UL.liveRounds(inp({ verdictsRaw: verdicts, findings: [], jobs: [head({ id: "ask-a4" })], answerOf: (id) => UL.readAnswer(dir, id, CL0.parseFindingsBlock) }));
  ok(r4.rounds[0].listBroken === true, "목록 블록이 아예 없는 답도 지적 수 모름");
  const r5 = UL.liveRounds(inp({ verdictsRaw: verdicts, findings: [], jobs: [head({ id: "ask-none" })], answerOf: (id) => UL.readAnswer(dir, id, CL0.parseFindingsBlock) }));
  ok(r5.rounds[0].answer === false && r5.rounds[0].listBroken === false, "답 원문 파일이 없으면 '목록 손상'이 아니라 '원문 없음'");
  ok(UL.campaignStartOf("cl:s:2026-11-07T11:00:00.000Z") === Date.parse("2026-11-07T11:00:00.000Z") && UL.campaignStartOf("x") === null, "지시 시작 시각 판독");
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

console.log("[3] 검증 작업 머리 읽기 — 이름·수정 시각·크기로 기억 · 바뀌면 다시 · 지워지면 뺌");
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-verify-jobs-"));
  const w = (id, o) => fs.writeFileSync(path.join(dir, id + ".json"), JSON.stringify(Object.assign({ id, state: "running", workspace: "d:/work/proj", campaignId: C1, verifyRound: 2, verifyBudget: 5, startedAt: iso(1), deadlineAt: iso(-30), selection: { selectedIds: ["a", "b"] } }, o)));
  w("ask-j1", {}); w("ask-j2", { state: "succeeded", finishedAt: iso(0) });
  fs.writeFileSync(path.join(dir, "ask-j3.json"), "{깨진");
  fs.writeFileSync(path.join(dir, "ask-j4.json"), JSON.stringify({ id: "다른 id", state: "running" }));
  fs.writeFileSync(path.join(dir, "ask-j1.out"), "답");
  let h = UL.readJobHeads(dir);
  ok(h.length === 2 && h.find((x) => x.id === "ask-j1").selected === 2 && h.find((x) => x.id === "ask-j1").verifyRound === 2, "작업 머리 2건(깨진 파일·이름 다른 파일 제외) · 보낸 보관 수칙 수 " + h.map((x) => x.id).join(","));
  w("ask-j1", { state: "succeeded", finishedAt: iso(0), verifyRound: 2 });
  const t = new Date(Date.now() + 5000); fs.utimesSync(path.join(dir, "ask-j1.json"), t, t);
  h = UL.readJobHeads(dir);
  ok(h.find((x) => x.id === "ask-j1").state === "succeeded", "파일이 바뀌면 다시 읽음");
  fs.unlinkSync(path.join(dir, "ask-j2.json"));
  h = UL.readJobHeads(dir);
  ok(h.length === 1 && h[0].id === "ask-j1", "지워진 작업은 빠짐");
  ok(UL.readJobHeads(path.join(dir, "없음")).length === 0, "폴더가 없으면 빈 목록");
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

// ── 웹뷰 함수 실행용 작은 화면 대역 ──
function mkEl(tag) {
  const e = {
    tagName: String(tag).toUpperCase(), className: "", style: {}, children: [], attrs: {}, listeners: {}, parentNode: null, _text: "", id: "", type: "", title: "", disabled: false, open: false,
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); },
    set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); },
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; },
    replaceChildren(...k) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ""; k.forEach((c) => this.appendChild(c)); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); },
    click() { if (this.disabled) return; (this.listeners.click || []).forEach((f) => f()); },
    querySelector(sel) { return all(this).slice(1).find((c) => (sel[0] === "." ? c.className.split(/\s+/).includes(sel.slice(1)) : c.id === sel.slice(1))) || null; },
  };
  return e;
}
const all = (e, out = []) => { out.push(e); e.children.forEach((c) => all(c, out)); return out; };
const txt = (e) => e.textContent;
function stage(lang) {
  const byId = {};
  const mk = (id, tag = "div", parent) => { const e = mkEl(tag); e.id = id; byId[id] = e; if (parent) parent.appendChild(e); return e; };
  const tab = mk("tab-verify");
  ["vDot", "vHeadline", "lsStage"].forEach((id) => mk(id, "span", tab));
  const ol = mk("liveStrip", "ol", tab);
  ["lsClaude", "vStepSel", "lsCodex", "lsArrow"].forEach((id) => { const li = mk(id, "li", ol); const a = mkEl("div"); a.className = "vsl"; li.appendChild(a); const b = mkEl("div"); b.className = "vss"; li.appendChild(b); });
  ["status", "vLinkId", "vBasis", "vCampMeta", "vCapLink", "vRounds", "vRoundSum", "vRoundItems", "vTech", "vConvBtn", "vTechBtn", "vGoSessions", "vRoundsSec", "conv"].forEach((id) => mk(id, "div", tab));
  mk("vConvBox", "details", tab);
  byId.vTech.style.display = "none";
  const rec = mk("vRecSec", "section", tab);
  ["chSec", "ruleCheckSec", "closeoutSec", "decisionsSec", "backlogSec"].forEach((id) => { const d = mk(id, "details", rec); d.style.display = "none"; });
  const T = (ko, en) => (lang === "en" ? en : ko);
  const moves = [];
  Object.assign(global, {
    T, $: (id) => byId[id] || null,
    el: (tag, cls, text) => { const e = mkEl(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; },
    uiAgo: US.uiAgo, uiVerdictChip: US.uiVerdictChip, liveRunning: US.liveRunning,
    uiGoTab: (tab, sel) => moves.push([tab, sel || ""]),
    document: { hidden: false, createElement: mkEl, querySelector: (q) => (q[0] === "#" ? byId[q.slice(1)] || null : null) },
    MutationObserver: function () { this.observe = () => {}; },
    setInterval: () => 1,
  });
  return { byId, moves };
}
const R = (no, o) => Object.assign({ no, status: "empty", verdict: null, outcome: "", findings: 0, blockers: 0, tagsUncertain: false, summary: "", items: [], itemsFrom: "none", listBroken: false, tech: "", answer: false, ts: null }, o || {});
const LR = (o) => Object.assign({ campaignId: C1, startedAt: Date.parse("2026-11-07T11:00:00Z"), cap: 5, running: { round: 3, startedAt: Date.now() - 72000, state: "running", selected: 0 }, typicalMs: 100000, verifier: { model: "gpt-x", effort: "high" },
  rounds: [
    R(1, { status: "done", verdict: "fail", findings: 2, blockers: 2, summary: "1회차 요약", items: [{ tag: "blocker", title: "막는 지적 A", file: "src/a.ts", line: 12, state: "fix-fact", note: "근거" }], itemsFrom: "answer", tech: "[인용 대조] 1회차", answer: true }),
    R(2, { status: "done", verdict: "pass-notes", findings: 2, blockers: 0, summary: "2회차 요약", items: [{ tag: "보완", title: "보완 B", file: "", line: null, state: "", note: "" }], itemsFrom: "ledger", answer: false }),
    R(3, { status: "running" }), R(4), R(5),
  ] }, o || {});
const base = (o) => Object.assign({ contract: { harnessMode: "claude-codex", verifyMode: "always", verifyBudget: 5 }, live: { key: "codex-gen", round: 3, label: "Codex 생성중" }, liveRounds: LR(), recentVerifs: { rows: [], counts: {} }, workspace: "d:\\work\\proj", linkedId: "01a07c3b-b7c5-7643-86d0-ee3380859099", linkedSnippet: "하네스 검증" }, o || {});

console.log("[4] 맨 위 상태·단계 표시 — 지금 일이 도는 단계만 진행으로");
{
  { // 모델 · 강도 경고 이력(D-2026-12-23-drift-log) — 확장이 만든 글을 그대로 붙이고, 폴더 없는 창에서는 숨김
    const g = stage("ko"), rec = g.byId.vRecSec; for (const id of ["driftSec", "dlSummary", "dlList"]) { const e = mkEl("div"); e.id = id; g.byId[id] = e; rec.appendChild(e); }
    UV.renderVerifyV2(base({ driftLog: { readError: false, total: 1, summary: "지금 1건 떠 있음", items: [{ live: true, when: "오늘 09:12 뜸 → 아직 떠 있음", note: "확인함 오늘 09:15", text: "Claude: 글" }] } }));
    const shown = g.byId.driftSec.style.display === "" && rec.style.display === "" && txt(g.byId.dlSummary) === "지금 1건 떠 있음" && txt(g.byId.dlList) === "오늘 09:12 뜸 → 아직 떠 있음 · 확인함 오늘 09:15Claude: 글";
    UV.renderVerifyV2(base({ driftLog: null }));
    ok(shown && g.byId.driftSec.style.display === "none" && rec.style.display === "none", "모델 · 강도 경고 이력 줄: 요약과 목록을 붙이고, 자료가 없으면 줄과 '기록' 제목을 숨김");
  }
  let s = stage("ko");
  UV.renderVerifyV2(base());
  ok(txt(s.byId.vHeadline) === "Codex가 검증하고 있어요" && s.byId.vDot.className === "vdot prog pulse", "검증 중=파란 점(깜빡임) · 문구");
  ok(/^회차 3\/5 · 1분 1\d초째 · 보통 1분 40초쯤 걸려요$/.test(txt(s.byId.lsStage)), "아래 줄=회차 3/5 · 경과 · 보통 걸리는 시간 " + txt(s.byId.lsStage));
  ok(["lsClaude", "vStepSel", "lsCodex", "lsArrow"].map((id) => s.byId[id].className).join(",") === "vstep done,vstep done,vstep cur,vstep" && s.byId.lsCodex.getAttribute("aria-current") === "step", "단계=구현·수칙 확인 표시 · Codex 검증 지금 · 답 반영 아직");
  ok(txt(s.byId.lsClaude) === "Claude 작업파일 수정 · 검증 요청" && txt(s.byId.vStepSel) === "수칙 고르기보관 수칙 0건 함께 보냄" && txt(s.byId.lsCodex) === "Codex 검증gpt-x · high", "단계 이름·설명(함께 보낸 수칙 수·검증 모델)");
  s = stage("ko");
  UV.renderVerifyV2(base({ live: { key: "selecting", round: 0 }, liveRounds: LR({ running: null }) }));
  ok(txt(s.byId.vHeadline) === "검증을 준비하고 있어요" && s.byId.vStepSel.className === "vstep cur" && txt(s.byId.vStepSel).endsWith("보관 수칙 고르는 중"), "수칙 고르는 중=2단계");
  s = stage("ko");
  UV.renderVerifyV2(base({ live: { key: "rejudge", round: 3 } }));
  ok(txt(s.byId.vHeadline) === "검증 답을 반영하고 있어요" && s.byId.lsArrow.className === "vstep cur" && txt(s.byId.lsStage) === "회차 3/5", "답 반영 중=4단계 · 경과 시계는 Codex 검증 중에만");
  s = stage("ko");
  UV.renderVerifyV2(base({ live: { key: "claude", round: 0 }, contract: { harnessMode: "codex-codex", codexVerifyMode: "always", codexVerifyBudget: 5 } }));
  ok(txt(s.byId.vHeadline) === "Codex 구현 담당이 작업하고 있어요" && s.byId.lsClaude.className === "vstep cur" && txt(s.byId.lsClaude).startsWith("Codex 구현"), "Codex↔Codex=1단계 이름이 Codex 구현");
  for (const [key, want, tone] of [["held", "검증 상한에 닿아 사용자 판단을 기다려요", "act"], ["cap-settled", "검증 상한에 닿아 자동 정리로 마쳤어요(통과 아님)", "act"], ["incomplete", "검증이 끝나지 않았어요(검증 미완)", "bad"]]) {
    s = stage("ko");
    UV.renderVerifyV2(base({ live: { key, round: 5 }, liveRounds: LR({ running: null }) }));
    ok(txt(s.byId.vHeadline) === want && s.byId.vDot.className === "vdot " + tone && ["lsClaude", "vStepSel", "lsCodex", "lsArrow"].every((id) => s.byId[id].className === "vstep"), "'" + key + "' → 진행으로 보이지 않음(" + tone + ") · 단계 표시 비움");
  }
  s = stage("ko");
  UV.renderVerifyV2(base({ live: { key: "done", round: 2 }, liveRounds: LR({ running: null }), recentVerifs: { rows: [{ ts: Date.now() - 5 * 60000, verdict: "pass" }] } }));
  ok(txt(s.byId.vHeadline) === "지금 진행 중인 검증이 없어요" && txt(s.byId.lsStage) === "마지막 검증은 5분 전에 끝났어요.", "끝남=진행 없음 · 마지막 검증 시각");
  s = stage("ko");
  UV.renderVerifyV2(base({ live: null, contract: { harnessMode: "claude-codex", verifyMode: "off", verifyBudget: 5 }, liveRounds: LR({ running: null }) }));
  ok(txt(s.byId.vHeadline) === "검증이 꺼져 있어요", "검증 꺼짐");
  s = stage("ko");
  UV.renderVerifyV2(base({ live: { key: "codex-gen", round: 5 }, liveRounds: LR({ running: { round: 5, startedAt: Date.now() - 1000, state: "running", selected: null } }) }));
  ok(txt(s.byId.lsStage).startsWith("회차 5/5 · 마지막 회차"), "마지막 회차 표시");
  s = stage("ko");
  UV.renderVerifyV2(base({ liveRounds: LR({ cap: 0 }) }));
  ok(txt(s.byId.lsStage).startsWith("회차 3 · 상한 없음"), "상한 없음(0)이면 분모 없이");
}

console.log("[4-2] 횟수 기준 한 줄 — 어느 말의 횟수인지(D-2026-12-15-live-count-basis · 사용자 실보고 '카운트가 안 올라간다')");
{
  const said = Date.parse("2026-11-07T11:00:00Z"), later = said + 25 * 60000; let s = stage("ko");
  UV.renderVerifyV2(base({ liveRounds: LR({ basis: { saidAt: said, used: 3, cap: 5 } }) }));
  ok(/^횟수는 마지막에 보내신 말\(.+\)부터 세고 있어요 · 지금 3\/5$/.test(txt(s.byId.vBasis)), "보이는 칸이 마지막 말의 것 " + txt(s.byId.vBasis));
  UV.renderVerifyV2(base({ liveRounds: LR({ basis: { saidAt: later, used: 0, cap: 5 } }) }));
  ok(/^지금 도는 검증은 앞서 보내신 말\(.+\)의 3회차예요\. .+에 새로 보내신 말은 지금 0\/5이고, 다음 검증부터 여기에 더해져요\.$/.test(txt(s.byId.vBasis)), "★검증 도중 새 말을 보냄 = 도는 검증은 앞 말의 것 · 새 말은 0/5 " + txt(s.byId.vBasis));
  UV.renderVerifyV2(base({ live: { key: "claude", round: 0 }, liveRounds: LR({ running: null, basis: { saidAt: later, used: 0, cap: 5 } }) }));
  ok(/에 새로 보내신 말부터 횟수를 새로 세고 있어요 · 지금 0\/5\. 아래 칸은 앞서 보내신 말\(.+\)의 결과예요\.$/.test(txt(s.byId.vBasis)), "★검증이 끝난 뒤 새 말 = 다시 세기 시작 · 아래 칸은 앞 말의 결과 " + txt(s.byId.vBasis));
  UV.renderVerifyV2(base({ live: { key: "claude", round: 0 }, liveRounds: LR({ running: null, basis: { saidAt: later, used: 0, cap: 3 } }) }));
  ok(/지금 0\/3\. 아래 칸은/.test(txt(s.byId.vBasis)) && s.byId.vRounds.children.length === 5, "★상한을 5에서 3으로 바꾼 뒤 새 말 = 새 말의 상한 3 · 아래 칸은 앞 말의 상한 5 그대로(검증 1회차) " + txt(s.byId.vBasis));
  UV.renderVerifyV2(base({ live: { key: "codex-req", round: 2 }, liveRounds: LR({ running: null, basis: { saidAt: later, used: 0, cap: 5 } }) })); const direct = txt(s.byId.vBasis);
  UV.renderVerifyV2(base({ live: { key: "selecting", round: 0 }, liveRounds: LR({ running: null, basis: { saidAt: later, used: 0, cap: 5 } }) }));
  ok(/^지금 도는 검증은 앞서 보내신 말\(.+\)의 2회차예요/.test(direct) && /^지금 준비하는 검증은 앞서 보내신 말\(.+\)의 것이에요/.test(txt(s.byId.vBasis)), "★작업 번호 없이 직접 돌린 검증도 '도는 검증'으로 · 준비 단계는 '준비하는 검증'으로(검증 1회차) " + direct);
  UV.renderVerifyV2(base()); ok(txt(s.byId.vBasis) === "" && s.byId.vBasis.style.display === "none", "기준을 모르면 줄을 비움");
}

console.log("[5] 회차별 결과 — 칸·고른 회차·지적·안내 줄");
{
  let s = stage("ko");
  UV.renderVerifyV2(base());
  const btns = s.byId.vRounds.children;
  ok(btns.length === 5 && btns.map((b) => b.querySelector(".vrt") ? b.querySelector(".vrt").textContent : "").join(",") === "막음 2,지적 2,진행 중,—,—", "칸 5개=상한 · 막음 2 · 지적 2 · 진행 중 · 빈칸 " + btns.map((b) => txt(b)).join("|"));
  ok(btns[0].querySelector(".vrl").children[0].className === "ovchip fail" && btns[1].querySelector(".vrl").children[0].className === "ovchip notes", "판정 칩(실패·보완)");
  ok(btns[3].disabled && btns[4].disabled && !btns[2].disabled, "아직 안 쓴 회차는 누를 수 없음");
  ok(btns[1].className.includes("sel") && txt(s.byId.vRoundSum) === "2회차 요약", "처음 고른 회차=판정이 나온 마지막 회차");
  ok(/한 지시에 5회까지 · 바꾸기/.test(txt(s.byId.vCapLink)) && /^지금 지시 · /.test(txt(s.byId.vCampMeta)), "상한 바꾸기 링크 · '지금 지시 · 시작 시각'");
  ok(s.byId.vRoundItems.children.length === 2 && /답 원문 파일이 없어 장부의 제목으로/.test(txt(s.byId.vRoundItems.children[1])), "답 원문이 없는 회차는 장부 제목으로 보인다고 말함");
  btns[0].click();
  const b0 = s.byId.vRounds.children[0];
  ok(b0.className.includes("sel") && txt(s.byId.vRoundSum) === "1회차 요약", "1회차를 누르면 그 회차로");
  const it = s.byId.vRoundItems.children[0];
  ok(txt(it) === "막음막는 지적 Asrc/a.ts:12고침" && it.children[0].className === "vft bad" && it.children[2].title === "근거", "지적 줄=막음(빨강)·제목·파일:줄·처리(근거는 마우스로) " + txt(it));
  ok(txt(s.byId.vTech) === "[인용 대조] 1회차", "기술 정보=그 회차의 판정 아래 안내 줄");
  s.byId.vRounds.children[2].click();
  ok(txt(s.byId.vRoundSum) === "아직 결과가 없어요. Codex 답이 오면 여기에 나와요." && /안내 줄이 없어요/.test(txt(s.byId.vTech)), "진행 중 회차=결과 없음 안내");
  UV.renderVerifyV2(base());
  ok(s.byId.vRounds.children[2].className.includes("sel"), "다시 그려도 고른 회차 유지");
  UV.renderVerifyV2(base({ liveRounds: LR({ campaignId: "cl:s9:2026-11-07T11:59:00.000Z" }) }));
  ok(s.byId.vRounds.children[1].className.includes("sel"), "지시가 바뀌면 고른 회차를 처음부터");
  UV.renderVerifyV2(base({ live: null, liveRounds: LR({ running: null, cap: 0, rounds: LR().rounds.slice(0, 2) }) }));
  ok(s.byId.vRounds.children.length === 2 && s.byId.vRounds.style.gridTemplateColumns === "repeat(5,minmax(0,1fr))" && /상한 없음 · 바꾸기/.test(txt(s.byId.vCapLink)) && /^가장 최근 지시/.test(txt(s.byId.vCampMeta)), "상한 없음=쓴 회차만(한 칸 폭은 5칸 기준) · '가장 최근 지시'");
  UV.renderVerifyV2(base({ liveRounds: LR({ rounds: [R(1, { status: "run-failed", outcome: "timeout" }), R(2, { status: "no-record" }), R(3, { status: "done", verdict: "fail", findings: 3, blockers: 1, tagsUncertain: true })], running: null, cap: 3 }) }));
  ok(s.byId.vRounds.children.map((b) => b.querySelector(".vrt").textContent).join(",") === "실행 실패,기록 없음,지적 3", "실행 실패·기록 없음·등급 모름이면 막음 수 대신 지적 수");
  s.byId.vRounds.children[0].click();
  ok(/실행되지 못했어요\(timeout\)/.test(txt(s.byId.vRoundSum)), "실행 실패 회차=사유 · 판정으로 안 셈");
  // 지적 목록을 읽지 못한 회차 — 지적 수를 모른다고 말함(1회차 검증 지적)
  UV.renderVerifyV2(base({ live: null, liveRounds: LR({ running: null, cap: 2, rounds: [R(1, { status: "done", verdict: "inconclusive", answer: true, summary: "본문", listBroken: true }), R(2, { status: "done", verdict: "pass", answer: false })] }) }));
  ok(s.byId.vRounds.children[0].querySelector(".vrt").textContent === "목록 판독 불가", "★목록 손상 회차 칸=목록 판독 불가('지적 없음' 아님)");
  s.byId.vRounds.children[0].click();
  ok(s.byId.vRoundItems.children.length === 1 && /지적 수를 확정할 수 없어요/.test(txt(s.byId.vRoundItems.children[0])) && s.byId.vRoundItems.children[0].className === "vfnote act", "★목록 손상 회차 상세=지적 수 모름 안내(주황)");
  s.byId.vRounds.children[1].click();
  ok(txt(s.byId.vRoundSum) === "이 회차의 답 원문 파일을 찾지 못했어요 — 전체 대화에서 원문을 볼 수 있어요." && s.byId.vRounds.children[1].querySelector(".vrt").textContent === "지적 없음", "답 원문이 없을 때 원인을 지어내지 않음(7일 정리 단정 없음)");
  s = stage("ko");
  UV.renderVerifyV2(base({ liveRounds: LR({ campaignId: null, rounds: [], running: null }) }));
  ok(s.byId.vRounds.children.length === 0 && /아직 이 폴더의 검증 기록이 없어요/.test(txt(s.byId.vRoundSum)), "기록 없음 안내");
  ok(UV.vRoundLabel(R(5, { status: "running" }), 5) === "진행 중 · 마지막" && UV.vStateLabel("escalate") === "사용자 결정으로" && UV.vTagLabel("범위확장") === "범위 확장", "라벨");
}

console.log("[6] 개요 줄 → 그 회차 · 버튼 · 기록 제목 · 영문");
{
  let s = stage("ko");
  UV.renderVerifyV2(base());
  const posted = []; global.vscode = { postMessage: (m) => posted.push(m) };
  UV.vGoInstr(C1, true);
  ok(posted.length === 0 && JSON.stringify(s.moves.pop()) === JSON.stringify(["verify", "#vRoundsSec"]), "지금 지시의 '이동'=회차별 결과로(고르는 말은 보내지 않음)");
  UV.vGoInstr("cl:old:2026-11-01T00:00:00.000Z", false);
  ok(JSON.stringify(posted.pop()) === JSON.stringify({ type: "pickInstr", id: "cl:old:2026-11-01T00:00:00.000Z" }) && JSON.stringify(s.moves.pop()) === JSON.stringify(["verify", "#vRoundsSec"]), "지난 지시면 확장에 그 지시를 알리고 회차 칸으로");
  const old = LR({ campaignId: "cl:old:2026-11-01T00:00:00.000Z", running: null, cap: 2, rounds: [R(1, { status: "done", verdict: "fail", findings: 1, blockers: 1 }), R(2, { status: "done", verdict: "pass" })] });
  UV.renderVerifyV2(base({ pickedRounds: old, liveRounds: LR({ basis: { campaignId: C1, saidAt: 1, used: 3, cap: 5 } }) }));
  ok(s.byId.vRounds.children.length === 2 && /^고른 지난 지시 · .* 시작지금 지시로 돌아가기$/.test(txt(s.byId.vCampMeta)) && txt(s.byId.vBasis) === "" && /한 지시에 5회까지/.test(txt(s.byId.vCapLink)) && txt(s.byId.vHeadline) === "Codex가 검증하고 있어요", "고른 지난 지시의 칸 · 맨 위 상태와 상한 링크는 지금 지시 그대로 " + txt(s.byId.vCampMeta));
  s.byId.vCampMeta.children[0].click(); ok(JSON.stringify(posted.pop()) === JSON.stringify({ type: "pickInstr", id: null }), "'지금 지시로 돌아가기'");
  UV.renderVerifyV2(base());

  UV.bindVerifyOnce();
  s.byId.vConvBtn.click();
  ok(s.byId.vConvBox.open === true && s.byId.vConvBtn.getAttribute("aria-expanded") === "true", "전체 대화 버튼=대화 상자 펼침");
  s.byId.vTechBtn.click();
  ok(s.byId.vTech.style.display === "" && s.byId.vTechBtn.getAttribute("aria-expanded") === "true", "기술 정보 버튼=안내 줄 펼침");
  s.byId.vCapLink.click();
  ok(JSON.stringify(s.moves.pop()) === JSON.stringify(["setup", "#vBudget"]), "상한 바꾸기=검증 설정의 회차 상한 칸");
  ok(s.byId.vRecSec.style.display === "none", "기록 다섯 줄이 다 숨으면 '기록' 제목도 숨김");
  s.byId.decisionsSec.style.display = "";
  UV.vSyncRec();
  ok(s.byId.vRecSec.style.display === "", "한 줄이라도 있으면 보임");
  s = stage("ko");
  UV.vStatusLine(base(), true);
  ok(txt(s.byId.status) === "작업 폴더 d:\\work\\proj · 연결 세션 주제 “하네스 검증” · 01a07c3b-b7c5-7643-86d0-ee3380859099" && txt(s.byId.vLinkId) === "· 01a07c3b…", "담당 칸 아래 줄=작업 폴더 전체 · 주제 · 전체 번호 · 검증 칸에 짧은 번호");
  UV.vStatusLine(base(), false);
  ok(/연결된 검증 세션이 없어요/.test(txt(s.byId.status)) && txt(s.byId.vLinkId) === "", "연결 없음 안내");
  s = stage("en");
  UV.renderVerifyV2(base());
  ok(txt(s.byId.vHeadline) === "Codex is verifying" && /^round 3\/5 · 1m 1\ds so far · usually about 1m 40s$/.test(txt(s.byId.lsStage)) && s.byId.vRounds.children.map((b) => b.querySelector(".vrt").textContent).join(",") === "2 blocking,2 findings,running,—,—", "영문 " + txt(s.byId.lsStage));
}

console.log("[7] 웹뷰에 넣는 함수 원문 — 이 파일 밖 값 참조 없음");
{
  const script = UV.verifyScript();
  ok(!/ui_recent_1|ui_live_1|ui_shell_1|require\(|exports\./.test(script), "가져온 모듈 참조 없음");
  const names = ["vDur", "vCapOf", "vHeadline", "vTick", "vSteps", "vStatusLine", "vRoundLabel", "vTagLabel", "vStateLabel", "vRounds", "vRoundDetail", "vGoInstr", "vSyncRec", "renderVerifyV2", "bindVerifyOnce"];
  const fns = new Function(script + "\nreturn { " + names.join(", ") + " };")();
  const s = stage("ko");
  fns.renderVerifyV2(base());
  ok(txt(s.byId.vHeadline) === "Codex가 검증하고 있어요" && s.byId.vRounds.children.length === 5, "원문만으로 실행해도 같은 결과");
  const inOrder = (parts) => { let at = -1; for (const p of parts) { const i = src.indexOf(p, at + 1); if (i <= at) return false; at = i; } return true; };
  ok(inOrder(["  ${overviewScript()}\n", "  ${verifyScript()}\n", "  bindShellOnce();\n", "  bindVerifyOnce();\n"]) && inOrder(["  ${uiShellCss()}\n", "  ${uiVerifyCss()}\n", "</style></head>"]) && src.includes("safe(function(){ renderVerifyV2(d); });"), "extension.ts 가 함수 원문·CSS 를 넣고 갱신마다 부름");
  ok(!/\$\("lsArrow"\)\.textContent|\$\("lsClaude"\)\.textContent|lsbox claude|st\.appendChild\(el\("span","badge b-"/.test(src), "옛 진행 띠·상태 줄 그리기 제거(새 자리를 덮어쓰지 않음)");
}

console.log("[8] 화면 배치 — 목업 순서 · 옛 칸 이름 유지");
{
  const a = src.indexOf('<div id="tab-verify" class="tab-panel">'), b = src.indexOf("</div><!-- /tab-verify -->", a);
  const v = src.slice(a, b);
  const order = ["vHeadline", "lsStage", "liveStrip", "lsClaude", "vStepSel", "lsCodex", "lsArrow", "implName", "ccActualRo", "ccPinRo", "cxActualRo", "linkState", "heroScout", "status", "vRoundsSec", "vRounds", "vRoundSum", "vConvBtn", "vTechBtn", "conv", "vTech", "vRecSec", "chSec", "ruleCheckSec", "closeoutSec", "decisionsSec", "driftSec", "backlogSec"];
  const pos = order.map((id) => v.indexOf('id="' + id + '"'));
  ok(pos.every((p) => p > 0) && pos.every((p, i) => i === 0 || p > pos[i - 1]), "순서=지금 상태 → 단계 → 담당 → 회차별 결과 → 전체 대화·기술 정보 → 기록 " + order.filter((id, i) => pos[i] < 0).join(","));
  ok(/<details id="vConvBox">[\s\S]*<div id="conv"><\/div>[\s\S]*<\/details>/.test(v), "전체 대화는 누르면 펼침(원문 그대로 · 잘리지 않음)");
  ok(/<div class="vreclist">[\s\S]*id="chSec"[\s\S]*id="backlogSec"[\s\S]*<\/div><!-- \/vreclist -->/.test(v), "기록 여섯 줄은 한 목록 안");
  for (const [id, t] of [["chSummary", "근거 재확인"], ["rcSummary", "규칙 자가점검"], ["coSummary", "상한 마감 기록"], ["dcSummary", "결정 장부"], ["dlSummary", "모델 · 강도 경고"], ["blSummary", "보관함"]]) ok(new RegExp('<summary><span class="vrt9">\\$\\{t\\("' + t + '"[^}]*\\}</span><span class="sub2" id="' + id + '">').test(v), "기록 줄 '" + t + "'=짧은 이름+요약 칸");
  ok(v.includes('${t("인용 판독 되묻기"') && v.includes('${t("검증 확장 제안·판단 대기 — 핵심 프로필 전용"'), "옛 긴 제목은 펼친 안 첫 줄로(정보 보존)");
}

console.log("[9] 실제 파일 → 상태 자료(가짜 VS Code 위에서 확장 실행)");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-verify-test-"));
  const home = path.join(tmp, "home"), bridge = path.join(home, ".codex-bridge"), wsx = path.join(tmp, "ws");
  fs.mkdirSync(path.join(bridge, "stats"), { recursive: true }); fs.mkdirSync(path.join(bridge, "ask-jobs"), { recursive: true }); fs.mkdirSync(wsx, { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, "bridge"))) { const p = path.join(ROOT, "bridge", f); if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(bridge, f)); }
  process.env.USERPROFILE = home; process.env.HOME = home; process.env.HOMEDRIVE = ""; process.env.HOMEPATH = home; process.env.CODEX_BRIDGE_HOME = bridge;
  const CL = require(path.join(bridge, "contract-lib.js"));
  const camp = "cl:sx:" + new Date(Date.now() - 30 * 60000).toISOString();
  fs.writeFileSync(path.join(bridge, "stats", "verdicts.jsonl"), [
    { ts: new Date(Date.now() - 20 * 60000).toISOString(), workspace: wsx, outcome: "accepted", verdict: "fail", campaignId: camp, verifyRound: 1, budget: 3, durationMs: 90000, model: "gpt-t", effort: "high" },
  ].map((o) => JSON.stringify(o)).join("\n") + "\n");
  const ff = CL.findingsLedgerFileFor(wsx); fs.mkdirSync(path.dirname(ff), { recursive: true });
  fs.writeFileSync(ff, [{ type: "finding", findingId: "f-1", campaignId: camp, round: 1, tag: "blocker", title: "실제 장부의 막는 지적" }, { type: "disposition", campaignId: camp, findingId: "f-1", choice: "fix-fact", note: "근거", asOfRound: 1 }].map((o) => JSON.stringify(o)).join("\n") + "\n");
  const cf = CL.campaignFileFor(wsx); fs.mkdirSync(path.dirname(cf), { recursive: true });
  fs.writeFileSync(cf, JSON.stringify({ schema: "vcamp-1", campaignId: camp, count: 2, budget: 3, updatedAt: new Date().toISOString() }));
  const J = path.join(bridge, "ask-jobs");
  fs.writeFileSync(path.join(J, "ask-t1.json"), JSON.stringify({ id: "ask-t1", state: "succeeded", workspace: wsx, campaignId: camp, verifyRound: 1, verifyBudget: 3, startedAt: new Date(Date.now() - 22 * 60000).toISOString(), finishedAt: new Date(Date.now() - 20 * 60000).toISOString(), deadlineAt: new Date(Date.now() + 3600000).toISOString() }));
  fs.writeFileSync(path.join(J, "ask-t1.out"), answer("실제 답의 첫 문단입니다. 막는 지적 하나가 남아 있어 다시 검증이 필요합니다. 근거는 아래 목록에 있습니다.\n\n[지적 목록 v2]\n" + JSON.stringify({ tag: "blocker", title: "실제 장부의 막는 지적", file: "src/x.ts", line: 7 }) + "\n[지적 목록 끝]\n검증: 실패", "[인용 대조] 본문 링크 0"));
  fs.writeFileSync(path.join(J, "ask-t2.json"), JSON.stringify({ id: "ask-t2", state: "running", workspace: wsx, campaignId: camp, verifyRound: 2, verifyBudget: 3, startedAt: new Date(Date.now() - 40000).toISOString(), deadlineAt: new Date(Date.now() + 3600000).toISOString(), selection: { selectedIds: ["x"] } }));
  let html = "", onMessage = null; const posted = []; const commands = {};
  const webview = { get html() { return html; }, set html(v) { html = v; }, cspSource: "self", postMessage(m) { posted.push(m); return Promise.resolve(true); }, onDidReceiveMessage(cb) { onMessage = cb; return { dispose() {} }; }, asWebviewUri: (u) => u };
  const panel = { webview, reveal() {}, dispose() {}, onDidDispose() { return { dispose() {} }; }, onDidChangeViewState() { return { dispose() {} }; }, visible: true, active: true, viewColumn: 1 };
  const uri = (p) => ({ fsPath: p, path: p, scheme: "file", toString: () => p });
  const over = {
    "workspace.workspaceFolders": [{ uri: uri(wsx), name: "ws", index: 0 }],
    "workspace.getConfiguration": () => ({ get: (k, d) => d, update: () => Promise.resolve(), has: () => false, inspect: () => undefined }),
    "workspace.getWorkspaceFolder": () => ({ uri: uri(wsx), name: "ws", index: 0 }),
    "env.language": "ko", "env.appName": "Visual Studio Code", "env.appRoot": tmp, "env.uiKind": 1, "version": "1.129.1",
    "window.createWebviewPanel": () => panel, "window.state": { focused: false }, "window.activeTextEditor": undefined, "window.visibleTextEditors": [], "window.terminals": [],
    "window.showInformationMessage": () => Promise.resolve(undefined), "window.showWarningMessage": () => Promise.resolve(undefined), "window.showErrorMessage": () => Promise.resolve(undefined), "window.showQuickPick": () => Promise.resolve(undefined), "window.showInputBox": () => Promise.resolve(undefined),
    "commands.registerCommand": (id, cb) => { commands[id] = cb; return { dispose() {} }; }, "commands.executeCommand": () => Promise.resolve(undefined), "commands.getCommands": () => Promise.resolve([]),
    "extensions.getExtension": () => undefined, "extensions.all": [],
    "Uri.file": uri, "Uri.joinPath": (b, ...p) => uri(path.join(b.fsPath, ...p)), "Uri.parse": (s) => uri(s),
    "ViewColumn": { Beside: -2, Active: -1, One: 1, Two: 2 }, "StatusBarAlignment": { Left: 1, Right: 2 }, "ConfigurationTarget": { Global: 1, Workspace: 2 },
  };
  const stub = (name) => new Proxy(function () {}, {
    get(t, k) { if (k === "then") return undefined; if (k === Symbol.toPrimitive) return () => ""; if (k === Symbol.iterator) return function* () {}; if (typeof k === "symbol") return undefined; const full = name ? name + "." + k : k; if (Object.prototype.hasOwnProperty.call(over, full)) return over[full]; return stub(full); },
    apply() { return stub(name + "()"); }, construct() { return stub("new " + name); }, set() { return true; },
  });
  const noProc = { status: 1, stdout: "", stderr: "", pid: 0, error: new Error("막음"), on() { return this; }, once() { return this; }, kill() {}, unref() {}, stdin: { write() {}, end() {} } };
  const cpStub = Object.assign({}, require("child_process"), { spawn: () => Object.assign({}, noProc, { stdout: { on() {}, setEncoding() {} }, stderr: { on() {}, setEncoding() {} } }), spawnSync: () => noProc, execSync: () => { throw new Error("막음"); }, execFileSync: () => { throw new Error("막음"); }, exec: (c, o, cb) => { const f = typeof o === "function" ? o : cb; if (f) f(new Error("막음"), "", ""); return noProc; }, execFile: (c, a, o, cb) => { const f = [a, o, cb].find((x) => typeof x === "function"); if (f) f(new Error("막음"), "", ""); return noProc; }, fork: () => noProc });
  const loadOrig = Module._load;
  Module._load = function (req, parent, isMain) { if (req === "vscode") return stub(""); if (req === "child_process") return cpStub; return loadOrig.call(this, req, parent, isMain); };
  process.removeAllListeners("uncaughtException"); process.on("uncaughtException", () => {}); process.on("unhandledRejection", () => {});
  const ext = require(path.join(ROOT, "out", "extension.js"));
  ext.activate({ subscriptions: [], extensionUri: uri(ROOT), extensionPath: ROOT, extension: { packageJSON: { version: "test" } }, globalState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, workspaceState: { get: (k, d) => d, update: () => Promise.resolve(), keys: () => [] }, globalStorageUri: uri(path.join(tmp, "gs")), storageUri: uri(path.join(tmp, "st")), asAbsolutePath: (p) => path.join(ROOT, p), environmentVariableCollection: stub("evc") });
  commands["codexBridge.openDashboard"]();
  onMessage({ type: "ready", boot: true });
  const st = (posted.filter((m) => m && m.type === "data").pop() || {}).data || {};
  const lr = st.liveRounds || { rounds: [] };
  ok(lr.campaignId === camp && lr.cap === 3 && lr.rounds.length === 3 && lr.running && lr.running.round === 2 && lr.running.selected === 1, "실제 파일(회차 기록·검증 장부·작업 기록)로 지금 지시 · 상한 3칸 · 2회차 진행 중 " + JSON.stringify([lr.campaignId === camp, lr.cap, lr.rounds.length, lr.running]));
  const r1 = lr.rounds[0] || {};
  ok(r1.status === "done" && r1.verdict === "fail" && r1.itemsFrom === "answer" && r1.items[0] && r1.items[0].file === "src/x.ts" && r1.items[0].line === 7 && r1.items[0].state === "fix-fact" && /^실제 답의 첫 문단입니다/.test(r1.summary) && r1.tech.includes("[인용 대조] 본문 링크 0"), "1회차=답 원문의 요약·지적(파일:줄·처리)·안내 줄 " + JSON.stringify(r1).slice(0, 300));
  // 검증이 강제로 꺼져 작업 기록에 '도는 중'만 남음(작업자 죽음) → 도는 검증으로 보지 않음(D-2026-12-15-live-count-basis · 검증 1회차)
  { const f2 = path.join(J, "ask-t2.json"), j2 = JSON.parse(fs.readFileSync(f2, "utf8")); fs.writeFileSync(f2, JSON.stringify(Object.assign(j2, { workerPid: 2147480000 }))); onMessage({ type: "ready", boot: true });
    const l2 = ((posted.filter((m) => m && m.type === "data").pop() || {}).data || {}).liveRounds || { rounds: [] };
    ok(l2.running === null && l2.rounds[1] && l2.rounds[1].status === "no-record" && l2.rounds[0].status === "done", "★작업자가 죽은 검증은 '진행 중'이 아니라 '기록 없음' " + JSON.stringify([l2.running, l2.rounds.map((r) => r.status)])); }
  ok(html.includes("function renderVerifyV2(d)") && html.includes('id="vRoundsSec"') && html.includes(".vrnd.sel"), "실제 화면 HTML 에 실시간 검증 함수·칸·CSS");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
