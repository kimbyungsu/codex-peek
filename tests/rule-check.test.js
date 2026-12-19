"use strict";
/*
 * [RULE-COMPLIANCE v5 §3 — 2026-09-03] 구현자 규칙 준수 구조 실행 시험(격리 CODEX_BRIDGE_HOME).
 * 계약: 하네스는 규칙 내용을 해석하지 않는다(개수·번호·목록 지문만). 체크리스트 옵션이 켜지고 규칙이 주입된 턴(required)은 마지막 답 끝에
 * [계약점검 <지문8>] 블록(규칙마다 n) 준수|위반|해당없음 — 근거)이 있어야 종료 — 없으면 규칙 원문을 실어 되돌린다. 옵션 꺼짐·주입 모드 off·규칙 0개=무검사.
 * 턴 중 규칙 편집=유효 설정 재계산·앵커 원자 교체·새 전문 동봉. 위반 표기 허용·장부(근거 지문만)·상한 해제=미기재+노랑 경보. 검증자 무관.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const crypto = require("crypto");

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "rc-"));
process.env.CODEX_BRIDGE_HOME = HOME;
const CL = require("../bridge/contract-lib.js");
const GUARD = path.join(__dirname, "..", "bridge", "verify-guard.js");
const INJECT = path.join(__dirname, "..", "bridge", "contract-inject.js");
const CHOOK = path.join(__dirname, "..", "bridge", "codex-hook.js");
let n = 0;
const t = (name, fn) => { n++; fn(); console.log(`  ✅ [${n}] ${name}`); };
const NL = String.fromCharCode(10);
const RULES = ["기술용어를 제외하고 상황예시로 정리하라", "모든 수정 후 필요한 테스트까지 진행하라", "버전업은 사용자 승인 후"];
const block = (fp8, marks) => `[계약점검 ${fp8}]` + NL + marks.map((m, i) => `- ${i + 1}) ${m} — 이 답의 해당 부분을 직접 확인함`).join(NL);

t("유효 설정 — 옵션 켜짐∧주입됨∧규칙≥1=required(지문·개수) · 옵션 꺼짐/주입 off/규칙 0=disabled · plan 모드는 plan 턴만 · 미상(unknown)=주입됐을 수 있음(off만 disabled)", () => {
  const base = { claude: RULES, claudeChecklist: true, claudeInjectMode: "always" };
  const e1 = CL.effectiveRuleCheck(base, "claude", "normal");
  assert.ok(e1.mode === "required" && e1.rulesN === 3 && /^[0-9a-f]{40}$/.test(e1.rulesFp) && e1.rules.length === 3);
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claudeChecklist: false }, "claude", "normal").mode, "disabled");
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claudeInjectMode: "off" }, "claude", "normal").mode, "disabled");
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claude: [] }, "claude", "normal").mode, "disabled");
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claudeInjectMode: "plan" }, "claude", "normal").mode, "disabled");
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claudeInjectMode: "plan" }, "claude", "plan").mode, "required");
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claudeInjectMode: "plan" }, "claude", "unknown").mode, "required", "anchor unknown + plan mode → required (safe direction)");
  assert.strictEqual(CL.effectiveRuleCheck({ ...base, claudeInjectMode: "off" }, "claude", "unknown").mode, "disabled");
  const cx = { codexImplementer: RULES.slice(0, 2), codexImplementerChecklist: true, codexInjectMode: "always" };
  assert.ok(CL.effectiveRuleCheck(cx, "codex", "normal").mode === "required" && CL.effectiveRuleCheck(cx, "codex", "normal").rulesN === 2);
  assert.strictEqual(CL.rulesFpOf([" a ", "", "b"]), CL.rulesFpOf(["a", "b"]), "trim+empty removal only (no interpretation)");
  assert.notStrictEqual(CL.rulesFpOf(["a", "b"]), CL.rulesFpOf(["b", "a"]), "order matters (fingerprint of the ordered list)");
  assert.ok(CL.ruleCheckSame(e1, CL.effectiveRuleCheck(base, "claude", "plan")) && !CL.ruleCheckSame(e1, CL.effectiveRuleCheck({ ...base, claude: RULES.slice(0, 2) }, "claude", "normal")));
});

t("블록 파서·판정 — 마지막 블록 기준·지문 대조·번호 전부·근거 8~200자·민감정보 형태 거부·위반 표기 허용·영문 표기 인정·N 넘는 번호 무시", () => {
  const eff = CL.effectiveRuleCheck({ claude: RULES, claudeChecklist: true, claudeInjectMode: "always" }, "claude", "normal");
  const fp8 = CL.ruleCheckFp8(eff);
  assert.deepStrictEqual(CL.ruleCheckVerdict("점검 없음", eff).reason, "missing-block");
  assert.deepStrictEqual(CL.ruleCheckVerdict(block("deadbeef", ["준수", "준수", "준수"]), eff).reason, "fp-mismatch");
  const ok1 = CL.ruleCheckVerdict("본문" + NL + block(fp8, ["준수", "위반", "해당없음"]), eff);
  assert.ok(ok1.ok && ok1.marks.length === 3 && ok1.marks[1].mark === "violated" && ok1.marks[2].mark === "n/a" && /^[0-9a-f]{16}$/.test(ok1.marks[0].reasonFp), JSON.stringify(ok1));
  const inc = CL.ruleCheckVerdict(block(fp8, ["준수", "준수"]), eff);
  assert.ok(!inc.ok && inc.reason === "incomplete" && inc.missing.join() === "3", JSON.stringify(inc));
  const short = CL.ruleCheckVerdict(`[계약점검 ${fp8}]` + NL + "1) 준수 — 짧음" + NL + "2) 준수 — 충분히 긴 근거 문장" + NL + "3) 준수 — 충분히 긴 근거 문장", eff);
  assert.ok(!short.ok && short.bad.length === 1 && short.bad[0].n === 1 && short.bad[0].issue === "reason-short", JSON.stringify(short));
  const secret = CL.ruleCheckVerdict(`[계약점검 ${fp8}]` + NL + "1) 준수 — 토큰 sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 사용" + NL + "2) 준수 — 충분히 긴 근거 문장" + NL + "3) 준수 — 충분히 긴 근거 문장", eff);
  assert.ok(!secret.ok && secret.bad.some((b) => b.n === 1 && /sensitive/.test(b.issue)), JSON.stringify(secret));
  const en = CL.ruleCheckVerdict(`[Contract Check ${fp8}]` + NL + "1) complies — checked the examples in this reply" + NL + "2) n/a — no code change here" + NL + "3) violated — bumped without approval, noted", eff);
  assert.ok(en.ok && en.marks[2].mark === "violated");
  const two = CL.ruleCheckVerdict(block("00000000", ["준수", "준수", "준수"]) + NL + NL + block(fp8, ["준수", "준수", "준수"]) + NL + "4) 준수 — 존재하지 않는 규칙 번호는 무시", eff);
  assert.ok(two.ok && two.marks.length === 3, "last block wins; extra numbers ignored");
  // [1회차 blocker①] 답 끝·연속·구분자 강제
  assert.strictEqual(CL.ruleCheckVerdict(block(fp8, ["준수", "준수", "준수"]) + NL + NL + "그리고 일반 보고가 이어집니다.", eff).reason, "not-at-end", "prose after the block → not at end");
  assert.strictEqual(CL.ruleCheckVerdict(`[계약점검 ${fp8}]` + NL + "1) 준수 충분히 긴 근거 문장인데 구분자가 없음" + NL + "2) 준수 — 충분히 긴 근거 문장" + NL + "3) 준수 — 충분히 긴 근거 문장", eff).reason, "not-at-end", "missing separator → line is not a check line");
  assert.strictEqual(CL.ruleCheckVerdict(`[계약점검 ${fp8}]` + NL + "1) 준수 — 충분히 긴 근거 문장" + NL + "중간에 일반 문단이 끼어 있음" + NL + "2) 준수 — 충분히 긴 근거 문장" + NL + "3) 준수 — 충분히 긴 근거 문장", eff).reason, "not-at-end", "non-contiguous block → rejected");
  assert.ok(CL.ruleCheckVerdict("본문" + NL + NL + `[계약점검 ${fp8}]` + NL + NL + "1) 준수 — 충분히 긴 근거 문장" + NL + "2) 준수 — 충분히 긴 근거 문장" + NL + NL + "3) 준수 — 충분히 긴 근거 문장" + NL + NL, eff).ok, "blank lines inside/after are fine");
  assert.ok(CL.ruleCheckInstruction("ko", eff, { reason: "not-at-end" }, "not-at-end").includes("답의 맨 끝이어야"));
  assert.ok(CL.ruleCheckVerdict("아무 답", { mode: "disabled", rulesN: 0 }).ok, "disabled → ok");
  const ins = CL.ruleCheckInstruction("ko", eff, CL.ruleCheckVerdict(block(fp8, ["준수"]), eff), "incomplete");
  assert.ok(ins.startsWith("[규칙 자가점검] 빠지거나") && ins.includes("2, 3") && ins.includes(`[계약점검 ${fp8}]`) && ins.includes(JSON.stringify({ rules: RULES.map((r, i) => ({ n: i + 1, r })) })), ins.slice(0, 400));
  assert.ok(CL.ruleCheckInstruction("en", eff, null, "rules-changed").startsWith("[Rule self-check] The rule list changed") && CL.ruleCheckInstruction("ko", eff, null, "rules-changed").includes("규칙 목록이 바뀌었습니다"));
  const inj = CL.buildInjection(RULES, "Claude Code", true, "ko", fp8);
  assert.ok(inj.includes(`[계약점검 ${fp8}]`) && inj.includes("머리의 지문 그대로"), inj);
  assert.ok(!CL.buildInjection(RULES, "Claude Code", false, "ko", fp8).includes("계약점검"), "checklist off → no block request");
});

// ── 종료 훅 실행 반례(Claude) ──
function normWs(p) { return path.normalize(p || "").replace(/[\\/]+$/, "").toLowerCase().normalize("NFC"); }
function setup(name, contract) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc_" + name + "_"));
  const bridgeDir = path.join(dir, ".codex-bridge"); const ws = path.join(dir, "ws");
  fs.mkdirSync(path.join(bridgeDir, "contracts"), { recursive: true }); fs.mkdirSync(ws, { recursive: true });
  const key = crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16);
  const cf = path.join(bridgeDir, "contracts", key + ".json");
  fs.writeFileSync(cf, JSON.stringify(Object.assign({ verifyMode: "off", claude: RULES, claudeChecklist: true, claudeInjectMode: "always" }, contract || {})));
  return { dir, bridgeDir, ws, session: "sess-" + name, tx: path.join(dir, "tx.jsonl"), cf, setContract: (patch) => fs.writeFileSync(cf, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(cf, "utf8")), patch))) };
}
const T0 = "2026-09-03T10:00:00.000Z", TA = "2026-09-03T10:00:06.000Z";
const human = (sb) => ({ type: "user", sessionId: sb.session, timestamp: T0, message: { content: [{ type: "text", text: "고쳐줘" }] } });
const say = (sb, text) => ({ type: "assistant", sessionId: sb.session, timestamp: TA, message: { content: [{ type: "text", text }] } });
const putTx = (sb, entries) => fs.writeFileSync(sb.tx, entries.map((e) => JSON.stringify(e)).join(NL));
const env = (sb, extra) => Object.assign({}, process.env, { CODEX_BRIDGE_HOME: sb.bridgeDir, CLAUDE_CODE_SESSION_ID: sb.session, CLAUDE_PROJECT_DIR: sb.ws }, extra || {});
const runInject = (sb, prompt, pm) => cp.spawnSync(process.execPath, [INJECT], { input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: sb.session, cwd: sb.ws, prompt: prompt || "안녕", permission_mode: pm || "default" }), encoding: "utf8", timeout: 30000, env: env(sb), windowsHide: true });
const runGuard = (sb) => cp.spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ transcript_path: sb.tx, cwd: sb.ws, session_id: sb.session, stop_hook_active: false }), encoding: "utf8", timeout: 30000, env: env(sb), windowsHide: true });
const reasonOf = (r) => { try { const o = JSON.parse((r.stdout || "").trim()); return o.decision === "block" ? String(o.reason) : ""; } catch { return ""; } };
const anchorOf = (sb) => { try { return JSON.parse(fs.readFileSync(path.join(sb.bridgeDir, "active", sb.session + ".json"), "utf8")); } catch { return null; } };
const ctxOf = (r) => { try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext || ""; } catch { return ""; } };
const wsKeyOf = (ws) => crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16);
const ledgerFile = (sb) => path.join(sb.bridgeDir, "rule-check", wsKeyOf(sb.ws) + ".jsonl");
const readRows = (sb) => { let raw = ""; try { raw = fs.readFileSync(ledgerFile(sb), "utf8"); } catch { return []; } const latest = new Map(); for (const l of raw.split(NL)) { if (!l.trim()) continue; const o = JSON.parse(l); latest.set([o.host, o.session, o.turnAnchor, o.rulesFp].join("|"), o); } return [...latest.values()]; };

t("주입 훅 — 첫 앵커 쓰기에 ruleCheck{mode,rulesFp,rulesN} 기록 · 규칙 주입문 머리에 지문 · 옵션 꺼짐/주입 off 턴도 disabled로 기록(출력 없어도)", () => {
  const a = setup("inj");
  const r = runInject(a, "첫 프롬프트");
  const an = anchorOf(a); const eff = CL.effectiveRuleCheck(JSON.parse(fs.readFileSync(a.cf, "utf8")), "claude", "normal");
  assert.ok(an && an.ruleCheck && an.ruleCheck.mode === "required" && an.ruleCheck.rulesFp === eff.rulesFp && an.ruleCheck.rulesN === 3, JSON.stringify(an && an.ruleCheck));
  assert.ok(ctxOf(r).includes(`[계약점검 ${CL.ruleCheckFp8(eff)}]`), ctxOf(r).slice(0, 300));
  const b = setup("injoff", { claudeInjectMode: "off", claudeChecklist: true });
  const rb = runInject(b, "x");
  assert.ok(String(rb.stdout || "").trim() === "" || !ctxOf(rb).includes("계약점검"), "no rules injected");
  const bn = anchorOf(b); assert.ok(bn && bn.ruleCheck && bn.ruleCheck.mode === "disabled" && bn.ruleCheck.rulesN === 0, "disabled recorded even without output: " + JSON.stringify(bn && bn.ruleCheck));
  const c = setup("injck", { claudeChecklist: false });
  runInject(c, "x"); assert.strictEqual(anchorOf(c).ruleCheck.mode, "disabled", "checklist off → disabled");
  const d = setup("injplan", { claudeInjectMode: "plan" });
  runInject(d, "x", "default"); assert.strictEqual(anchorOf(d).ruleCheck.mode, "disabled", "plan-only inject on a normal turn → disabled");
  runInject(d, "x", "plan"); assert.strictEqual(anchorOf(d).ruleCheck.mode, "required", "plan turn → required");
});

t("종료 훅 — required 턴: 블록 없음=규칙 원문 동봉 차단(검증 재촉 아님) · 블록 있음=종료+장부 행(근거 지문만) · 도구만 턴은 대상 아님 · 위반 표기도 종료", () => {
  const a = setup("guard");
  runInject(a, "고쳐줘");
  const eff = CL.effectiveRuleCheck(JSON.parse(fs.readFileSync(a.cf, "utf8")), "claude", "normal"); const fp8 = CL.ruleCheckFp8(eff);
  putTx(a, [human(a), say(a, "고쳤습니다. 점검표 없음.")]);
  const r1 = reasonOf(runGuard(a));
  assert.ok(r1.startsWith("[규칙 자가점검] 마지막 답에 점검 블록이 없습니다") && r1.includes(RULES[0]) && r1.includes(`[계약점검 ${fp8}]`) && !r1.includes("ask-start"), r1.slice(0, 300));
  putTx(a, [human(a), say(a, "고쳤습니다." + NL + block(fp8, ["준수", "위반", "해당없음"]))]);
  assert.strictEqual(reasonOf(runGuard(a)), "", "block present (with a 'violated' mark) → allowed");
  const rows = readRows(a);
  assert.ok(rows.length === 1 && rows[0].host === "claude" && rows[0].closedBy === "check" && rows[0].marks.length === 3 && rows[0].marks[1].mark === "violated" && !JSON.stringify(rows[0]).includes("직접 확인함"), JSON.stringify(rows));
  putTx(a, [human(a)]);
  assert.strictEqual(reasonOf(runGuard(a)), "", "tool-only turn (no reply) → not a target");
  putTx(a, [human(a), say(a, "다른 지문" + NL + block("00000000", ["준수", "준수", "준수"]))]);
  assert.ok(reasonOf(runGuard(a)).includes("다른 규칙 목록(00000000) 기준"), "fingerprint mismatch → block");
  assert.strictEqual(readRows(a).length, 1, "same turn re-checks fold into one row");
});

t("종료 훅 — 턴 중 규칙 편집: 같은 개수·2→3·3→0(=무검사) 모두 유효 설정 재계산·앵커 원자 교체·required면 새 전문 동봉 차단 1회 · 옵션 끄면 무검사", () => {
  const a = setup("edit");
  runInject(a, "시작");
  const eff0 = CL.effectiveRuleCheck(JSON.parse(fs.readFileSync(a.cf, "utf8")), "claude", "normal");
  putTx(a, [human(a), say(a, block(CL.ruleCheckFp8(eff0), ["준수", "준수", "준수"]))]);
  assert.strictEqual(reasonOf(runGuard(a)), "");
  a.setContract({ claude: ["새 규칙 A", "새 규칙 B", "새 규칙 C"] }); // 같은 개수·다른 문장
  const r1 = reasonOf(runGuard(a));
  const effA = CL.effectiveRuleCheck(JSON.parse(fs.readFileSync(a.cf, "utf8")), "claude", "normal");
  assert.ok(r1.includes("규칙 목록이 바뀌었습니다") && r1.includes("새 규칙 B") && r1.includes(CL.ruleCheckFp8(effA)), r1.slice(0, 300));
  assert.ok(anchorOf(a).ruleCheck.rulesFp === effA.rulesFp && anchorOf(a).ruleCheck.rulesN === 3, "anchor replaced atomically");
  putTx(a, [human(a), say(a, block(CL.ruleCheckFp8(effA), ["준수", "준수", "준수"]))]);
  assert.strictEqual(reasonOf(runGuard(a)), "", "re-answer against the new list → allowed");
  a.setContract({ claude: ["새 규칙 A", "새 규칙 B", "새 규칙 C", "규칙 D"] }); // 3→4
  const r2 = reasonOf(runGuard(a)); assert.ok(r2.includes("규칙 목록이 바뀌었습니다") && r2.includes("규칙 D") && anchorOf(a).ruleCheck.rulesN === 4);
  putTx(a, [human(a), say(a, block(CL.ruleCheckFp8(CL.effectiveRuleCheck(JSON.parse(fs.readFileSync(a.cf, "utf8")), "claude", "normal")), ["준수", "준수", "준수"]))]);
  const r3 = reasonOf(runGuard(a)); assert.ok(r3.includes("빠지거나") && r3.includes("4"), "3 lines for 4 rules → incomplete: " + r3.slice(0, 200));
  a.setContract({ claude: [] }); // N→0
  assert.strictEqual(reasonOf(runGuard(a)), "", "rules removed → no check");
  assert.strictEqual(anchorOf(a).ruleCheck.mode, "disabled");
  a.setContract({ claude: RULES, claudeChecklist: false });
  putTx(a, [human(a), say(a, "점검 없음")]);
  assert.strictEqual(reasonOf(runGuard(a)), "", "checklist off → no check");
  a.setContract({ claudeChecklist: true });
  assert.ok(reasonOf(runGuard(a)).includes("규칙 목록이 바뀌었습니다"), "disabled→required mid-turn → re-read block once");
});

t("종료 훅 — 앵커 없음(주입 훅 미실행·turnKind 미상): 주입 모드 plan이어도 검사 적용(안전 방향)·off면 무검사 · 반복 누락 3회 뒤 해제=장부 '미기재'+노랑 경보 1건+다음 턴 1줄 안내", () => {
  const a = setup("noanchor", { claudeInjectMode: "plan" });
  putTx(a, [human(a), say(a, "점검 없음")]);
  assert.ok(reasonOf(runGuard(a)).startsWith("[규칙 자가점검]"), "anchor missing + plan mode → still required");
  const b = setup("noanchoroff", { claudeInjectMode: "off" });
  putTx(b, [human(b), say(b, "점검 없음")]);
  assert.strictEqual(reasonOf(runGuard(b)), "", "anchor missing + inject off → disabled");
  const c = setup("cap");
  runInject(c, "시작");
  putTx(c, [human(c), say(c, "끝까지 점검표 없음")]);
  const rs = [runGuard(c), runGuard(c), runGuard(c)].map(reasonOf);
  assert.ok(rs.every((x) => x.startsWith("[규칙 자가점검]")), "three blocks");
  const rel = runGuard(c);
  assert.strictEqual(reasonOf(rel), "", "4th → released (ab-6)");
  const rows = readRows(c);
  assert.ok(rows.length === 1 && rows[0].closedBy === "attempt-cap" && rows[0].marks.length === 0, JSON.stringify(rows));
  const ev = JSON.parse(fs.readFileSync(path.join(c.bridgeDir, "integrity.json"), "utf8")).events.filter((e) => e.kind === "rule-check-missed");
  assert.ok(ev.length === 1 && ev[0].severity === "warning" && normWs(ev[0].workspace) === normWs(c.ws), JSON.stringify(ev));
  const r2 = runInject(c, "다음 턴");
  assert.ok(ctxOf(r2).includes("[규칙 자가점검] 직전 턴이 점검 블록 없이 끝났습니다"), ctxOf(r2).slice(-400));
  fs.mkdirSync(CL.RULE_CHECK_DIR, { recursive: true }); fs.copyFileSync(ledgerFile(c), path.join(CL.RULE_CHECK_DIR, wsKeyOf(c.ws) + ".jsonl")); // 요약기는 시험 HOME 결속 — 픽스처 장부를 복사해 판독
  const sum = CL.ruleCheckSummary(c.ws, "claude", rows[0].rulesFp, 3, 30);
  assert.ok(sum.turns === 1 && sum.counts.length === 3 && sum.counts.every((x) => x.missing === 1), JSON.stringify(sum));
  assert.strictEqual(CL.ruleCheckSummary(c.ws, "codex", rows[0].rulesFp, 3, 30).turns, 0, "host filter — other implementer's rows are not summed (1회차 blocker②)");
  // [1회차 blocker③] 자가점검만 실패한 상한 해제 턴은 노랑 1건으로 끝난다 — 거짓 verify-incomplete 빨강 없음
  const evAll = JSON.parse(fs.readFileSync(path.join(c.bridgeDir, "integrity.json"), "utf8")).events;
  assert.ok(!evAll.some((e) => e.kind === "verify-incomplete" || e.kind === "verify-handoff-missing"), "no red alert for a rule-check-only release: " + JSON.stringify(evAll.map((e) => e.kind)));
  // [1회차 보완] 안내는 '직전 턴'에만 — 한 턴 더 지나면 침묵
  const r3 = runInject(c, "그 다음 턴");
  assert.ok(!ctxOf(r3).includes("직전 턴이 점검 블록 없이 끝났습니다"), "notice bound to the immediately previous turn only");
});

// ── 구현 Codex 쪽(codex-hook) ──
t("구현 Codex — 주입 heartbeat에 ruleCheck 기록·도구 이벤트 뒤 보존·Stop 검사(블록 없음=차단·있음=종료+장부 host codex) · 검증 off 모드도 적용", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc_cx_")); const ws = path.join(dir, "proj"); fs.mkdirSync(ws, { recursive: true });
  const envC = Object.assign({}, process.env, { CODEX_BRIDGE_HOME: dir }); delete envC.CLAUDE_PROJECT_DIR;
  const lib = CL; // 격리 HOME은 위에서 이미 결속됨 — codex-hook 스폰은 envC로 별도 결속
  const SID = "019f0000-3333-7222-8333-944455566677"; const rollout = path.join(dir, "rollout.jsonl");
  const RC = ["코덱스 규칙 하나", "코덱스 규칙 둘"];
  const contractDir = path.join(dir, "contracts"); fs.mkdirSync(contractDir, { recursive: true });
  const key = crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16);
  fs.writeFileSync(path.join(contractDir, key + ".json"), JSON.stringify({ harnessMode: "codex-codex", codexVerifyMode: "off", verifyMode: "off", codexImplementer: RC, codexImplementerChecklist: true, codexInjectMode: "always" }));
  const meta = { type: "session_meta", timestamp: new Date(Date.now() - 60000).toISOString(), payload: { id: SID, source: "vscode", thread_source: "user" } };
  const msg = (role, text) => JSON.stringify({ type: "response_item", timestamp: new Date().toISOString(), payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
  fs.writeFileSync(rollout, JSON.stringify(meta) + NL + msg("user", "구현 시작") + NL);
  const run = (ev, extra) => { const r = cp.spawnSync(process.execPath, [CHOOK], { input: JSON.stringify(Object.assign({ hook_event_name: ev, session_id: SID, cwd: ws, transcript_path: rollout, turn_id: "t-1" }, extra || {})), encoding: "utf8", timeout: 30000, env: envC, windowsHide: true }); let o = null; try { o = JSON.parse(r.stdout); } catch { o = null; } return { r, o, ctx: (o && o.hookSpecificOutput && o.hookSpecificOutput.additionalContext) || "", reason: o && o.decision === "block" ? String(o.reason) : "" }; };
  const p1 = run("UserPromptSubmit", { prompt: "구현 시작" });
  const anchorFile = path.join(dir, "codex-active", SID + ".json");
  const an = JSON.parse(fs.readFileSync(anchorFile, "utf8"));
  const eff = lib.effectiveRuleCheck({ codexImplementer: RC, codexImplementerChecklist: true, codexInjectMode: "always" }, "codex", "normal");
  assert.ok(an.ruleCheck && an.ruleCheck.mode === "required" && an.ruleCheck.rulesFp === eff.rulesFp && an.ruleCheck.rulesN === 2, JSON.stringify(an.ruleCheck) + " ctx=" + p1.ctx.slice(0, 200));
  assert.ok(p1.ctx.includes(`[계약점검 ${lib.ruleCheckFp8(eff)}]`), p1.ctx.slice(0, 400));
  run("PostToolUse", { tool_name: "shell", tool_input: {} });
  assert.ok(JSON.parse(fs.readFileSync(anchorFile, "utf8")).ruleCheck.rulesFp === eff.rulesFp, "tool heartbeat keeps ruleCheck (same turn)");
  fs.appendFileSync(rollout, msg("assistant", "고쳤습니다. 점검표 없음.") + NL);
  const s1 = run("Stop", {});
  assert.ok(s1.reason.startsWith("[규칙 자가점검]") && s1.reason.includes(RC[1]), s1.reason.slice(0, 300) || JSON.stringify(s1.o));
  fs.appendFileSync(rollout, msg("assistant", "고쳤습니다." + NL + block(lib.ruleCheckFp8(eff), ["준수", "해당없음"])) + NL);
  const s2 = run("Stop", {});
  assert.strictEqual(s2.reason, "", "block present → allowed: " + JSON.stringify(s2.o));
  const rows = readRows({ bridgeDir: dir, ws });
  assert.ok(rows.length === 1 && rows[0].host === "codex" && rows[0].closedBy === "check" && rows[0].marks.length === 2, JSON.stringify(rows));
});

// ── [2026-12-01] 상한 회차에서 검증이 결속된 턴 — 점검 블록만 어긋났을 때 '통과 증명 없음 · 마감 기록 제출'로 안내하지 않는다 ──
// 실사고(2026-11-30): 검증 5/5 가 통과했고 그 뒤 고친 것이 없는데, 점검 블록 형식이 틀리자 종료 관문이 상한 마감 안내를 내고
// 있지도 않은 경보 이름을 "현재 대시보드 경고 키"라고 적었다 → 구현 담당이 그대로 사용자에게 전함(사용자 화면에는 그런 경보가 없었음).
const phaseOf = (sb) => { try { return JSON.parse(fs.readFileSync(path.join(sb.bridgeDir, "phase.json"), "utf8")).phase || ""; } catch { return ""; } };
const capFixture = (name, opts) => { // 방식은 따로 말하지 않으면 무결성 — 이 시험들은 사용자 규칙 세 줄의 자가점검과 상한 마감만 본다(핵심 지침 줄은 맨 아래 시험)
  const sb = setup(name, { verifyMode: "always", verifyBudget: 5, verifyProfile: (opts && opts.profile) || "integrity" });
  runInject(sb, "시작");
  const an = anchorOf(sb);
  assert.ok(an && typeof an.ts === "string", "anchor written by inject: " + JSON.stringify(an));
  const campaignId = "cl:" + sb.session + ":" + an.ts;
  const campDir = path.join(sb.bridgeDir, path.relative(HOME, path.dirname(CL.campaignFileFor(sb.ws))));
  fs.mkdirSync(campDir, { recursive: true });
  fs.writeFileSync(path.join(campDir, wsKeyOf(sb.ws) + ".json"), JSON.stringify({ schema: "vcamp-1", campaignId, count: 5, budget: 5, startedAt: an.ts, updatedAt: new Date().toISOString() }));
  if (opts && opts.proof) {
    fs.mkdirSync(path.join(sb.bridgeDir, "proofs"), { recursive: true });
    fs.writeFileSync(path.join(sb.bridgeDir, "proofs", sb.session + ".json"), JSON.stringify({ v: 1, claudeSession: sb.session, implementerSession: "", workspace: sb.ws, ts: "2026-09-03T10:00:30.000Z", codexSession: "x", exit: 0, status: "success", answerChars: 120 }));
  }
  return sb;
};
const redKinds = (sb) => { try { return JSON.parse(fs.readFileSync(path.join(sb.bridgeDir, "integrity.json"), "utf8")).events.filter((e) => e.kind === "verify-incomplete" || e.kind === "verify-handoff-missing").map((e) => e.kind); } catch { return []; } };

t("상한 회차(5/5)에서 검증이 결속된 턴 — 점검 블록만 없으면 자가점검 안내만(마감 기록 요구 없음) · 블록을 쓰면 정상 완료(done) · 빨간 경보 없음", () => {
  const a = capFixture("capverified", { proof: true });
  putTx(a, [human(a), say(a, "검증 통과. 점검표 없음")]);
  const r1 = reasonOf(runGuard(a));
  assert.ok(r1.startsWith("[규칙 자가점검]"), "self-check instruction expected, got: " + r1.slice(0, 200));
  assert.ok(!/검증 호출 상한이 소진|마감 기록|closing submit|대시보드 경고 키/.test(r1), "no cap closeout demand when a verification is bound: " + r1.slice(0, 300));
  const eff = CL.effectiveRuleCheck({ claude: RULES, claudeChecklist: true, claudeInjectMode: "always" }, "claude", "normal");
  putTx(a, [human(a), say(a, "검증 통과." + NL + block(CL.ruleCheckFp8(eff), ["준수", "준수", "해당없음"]))]);
  assert.strictEqual(reasonOf(runGuard(a)), "", "block present → allowed without any closeout record");
  assert.strictEqual(phaseOf(a), "done", "end state is a normal finish, not 'cap-settled (not a pass)'");
  assert.deepStrictEqual(redKinds(a), [], "no red alert");
  // 끝까지 블록을 안 쓰면: 세 번 안내 뒤 풀리되 노랑 1건만(거짓 빨강 없음 · 끝 상태 done)
  const b = capFixture("capverifiedcap", { proof: true });
  putTx(b, [human(b), say(b, "검증 통과. 끝까지 점검표 없음")]);
  const rs = [runGuard(b), runGuard(b), runGuard(b)].map(reasonOf);
  assert.ok(rs.every((x) => x.startsWith("[규칙 자가점검]")), "three self-check blocks: " + rs.map((x) => x.slice(0, 30)).join(" | "));
  assert.strictEqual(reasonOf(runGuard(b)), "", "4th → released");
  const evB = JSON.parse(fs.readFileSync(path.join(b.bridgeDir, "integrity.json"), "utf8")).events;
  assert.ok(evB.filter((e) => e.kind === "rule-check-missed").length === 1 && redKinds(b).length === 0, "yellow only: " + JSON.stringify(evB.map((e) => e.kind)));
  assert.strictEqual(phaseOf(b), "done");
});

t("대조 — 상한 회차인데 결속된 검증이 없으면 종전대로 마감 기록 안내 · 경고 키 줄은 그 경보가 지금 떠 있는지를 사실대로 적는다", () => {
  const c = capFixture("capopen", { proof: false });
  putTx(c, [human(c), say(c, "고쳤습니다. 점검표 없음")]);
  const r1 = reasonOf(runGuard(c));
  assert.ok(r1.includes("검증 호출 상한이 소진됐고 결속된 통과 증명이 없습니다") && r1.includes("closing submit --file"), "cap closeout instruction expected: " + r1.slice(0, 200));
  assert.ok(r1.includes("대시보드 경고 키: verify-handoff-missing — 지금 이 프로젝트 대시보드에는 떠 있지 않습니다"), "alert key line states it is NOT showing: " + (r1.split(NL).find((l) => l.includes("경고 키:")) || ""));
  assert.ok(!r1.includes("현재 대시보드 경고 키"), "the old 'current dashboard alert key' wording is gone");
  // 같은 키의 확인 안 한 경보가 실제로 있으면 '떠 있는 경보'라고 적는다(다른 프로젝트의 경보는 세지 않음)
  const integ = path.join(c.bridgeDir, "integrity.json");
  // (종료 안내는 한 턴에 세 번까지만 되풀이되므로 관문 실행은 이 시험에서 세 번만 쓴다)
  fs.writeFileSync(integ, JSON.stringify({ events: [
    { id: "e-other", ts: new Date().toISOString(), kind: "verify-handoff-missing", severity: "error", workspace: path.join(c.dir, "other-project"), detail: "x" },
    { id: "e-acked", ts: new Date().toISOString(), kind: "verify-handoff-missing", severity: "error", workspace: c.ws, detail: "x", ack: true },
    { id: "e-kind", ts: new Date().toISOString(), kind: "verdict-nonclean", severity: "error", workspace: c.ws, detail: "x" },
  ] }));
  assert.ok(reasonOf(runGuard(c)).includes("verify-handoff-missing — 지금 이 프로젝트 대시보드에는 떠 있지 않습니다"), "another project's alert · an acknowledged alert · another kind do not count");
  fs.writeFileSync(integ, JSON.stringify({ events: [{ id: "e-mine", ts: new Date().toISOString(), kind: "verify-handoff-missing", severity: "error", workspace: c.ws, detail: "x" }] }));
  assert.ok(reasonOf(runGuard(c)).includes("verify-handoff-missing — 지금 이 프로젝트 대시보드에 떠 있는 경보입니다"), "own unacked alert → showing");
  // 경보 기록을 읽지 못하면(내용 손상) '떠 있지 않다'가 아니라 '확인하지 못했다'고 적는다 · 기록 파일이 아예 없으면 0건(떠 있지 않음)
  const d = capFixture("capopenbad", { proof: false });
  putTx(d, [human(d), say(d, "고쳤습니다. 점검표 없음")]);
  fs.writeFileSync(path.join(d.bridgeDir, "integrity.json"), "{ 깨진 내용");
  const rBad = reasonOf(runGuard(d));
  assert.ok(rBad.includes("verify-handoff-missing — 지금 떠 있는지는 확인하지 못했습니다") && !rBad.includes("떠 있지 않습니다"), "unreadable ledger → unknown: " + (rBad.split(NL).find((l) => l.includes("경고 키:")) || ""));
  fs.writeFileSync(path.join(d.bridgeDir, "integrity.json"), JSON.stringify({ events: "배열 아님" }));
  assert.ok(reasonOf(runGuard(d)).includes("verify-handoff-missing — 지금 떠 있는지는 확인하지 못했습니다"), "malformed events field → unknown");
  fs.unlinkSync(path.join(d.bridgeDir, "integrity.json"));
  assert.ok(reasonOf(runGuard(d)).includes("verify-handoff-missing — 지금 이 프로젝트 대시보드에는 떠 있지 않습니다"), "no ledger file → zero records → not showing");
  // 경보 기록 파일을 읽을 수 없는 경우(파일 자리에 폴더 — 읽기 자체가 실패)도 '확인하지 못했다'
  const g = capFixture("capopendir", { proof: false });
  putTx(g, [human(g), say(g, "고쳤습니다. 점검표 없음")]);
  try { fs.unlinkSync(path.join(g.bridgeDir, "integrity.json")); } catch { /* 없으면 그대로 */ }
  fs.mkdirSync(path.join(g.bridgeDir, "integrity.json"), { recursive: true });
  assert.ok(reasonOf(runGuard(g)).includes("verify-handoff-missing — 지금 떠 있는지는 확인하지 못했습니다"), "ledger unreadable (read error) → unknown");
  // 기록 파일의 꼴이 깨진 경우(events 가 없음 · 읽을 수 없는 행)도 '없다'고 하지 않는다 — 정본 기록기는 빈 기록도 {"events":[]} 로 쓴다
  {
    const VH0 = require("../bridge/verify-cap-handoff.js");
    const integHome = path.join(HOME, "integrity.json");
    const liveOf = (content) => { if (content === null) { try { fs.unlinkSync(integHome); } catch { /* 없음 */ } } else fs.writeFileSync(integHome, content); return VH0.capHandoffContext(HOME, c.ws, "cl:none").alertLive; };
    try {
      assert.strictEqual(liveOf("{}"), null, "events field missing → unknown");
      assert.strictEqual(liveOf(JSON.stringify({ events: [null] })), null, "unreadable row → unknown");
      assert.strictEqual(liveOf(JSON.stringify({ events: [{ kind: "verify-handoff-missing", workspace: c.ws }, "글자 행"] })), null, "one unreadable row among valid ones → unknown");
      assert.strictEqual(liveOf(JSON.stringify([])), null, "top-level array → unknown");
      assert.strictEqual(liveOf(JSON.stringify({ events: [] })), false, "well-formed empty ledger → not showing");
      assert.strictEqual(liveOf(JSON.stringify({ events: [{ kind: "verify-handoff-missing", severity: "error", workspace: c.ws }] })), true, "well-formed matching row → showing");
      assert.strictEqual(liveOf(null), false, "no file → zero records");
    } finally { try { fs.unlinkSync(integHome); } catch { /* 없음 */ } }
  }
  // 안내문 함수 단독: 판독 실패(null)는 모른다고 적는다 · 영문도 같은 뜻
  const VH = require("../bridge/verify-cap-handoff.js");
  assert.ok(VH.capHandoffInstruction("ko", "5/5", "pass", { evidence: [], alertKind: "verify-incomplete", source: "ask-x", passNoFindings: true, alertLive: null }).includes("verify-incomplete — 지금 떠 있는지는 확인하지 못했습니다"));
  const en = VH.capHandoffInstruction("en", "5/5", "pass", { evidence: [], alertKind: "verify-incomplete", source: "ask-x", passNoFindings: true, alertLive: false });
  assert.ok(en.includes("Dashboard alert key: verify-incomplete — this alert is NOT showing on this project dashboard right now") && !en.includes("Expected dashboard alert key"), en.split(NL).find((l) => l.includes("alert key:")) || "");
});

t("상한 회차에서 검증이 결속된 턴 + 구현 담당 판단 대기 — 되풀이 안내가 끝나도 '마감 기록 미제출' 빨강을 만들지 않는다(낸 적 없는 기록을 요구하지 않음)", () => {
  const a = capFixture("capjudge", { proof: true });
  const eff = CL.effectiveRuleCheck({ claude: RULES, claudeChecklist: true, claudeInjectMode: "always" }, "claude", "normal");
  putTx(a, [human(a), say(a, "검증 통과." + NL + block(CL.ruleCheckFp8(eff), ["준수", "준수", "해당없음"]))]);
  const jf = path.join(a.bridgeDir, path.relative(HOME, path.dirname(CL.judgeFileFor(a.ws))), wsKeyOf(a.ws) + ".judge-required.json");
  fs.mkdirSync(path.dirname(jf), { recursive: true });
  fs.writeFileSync(jf, JSON.stringify({ schema: "judge-required-v1", ws: a.ws, items: [{ askId: "ask-judge-0000000001", campaignId: "cl:x", reason: "scope-demoted", repoKey: "", ts: new Date().toISOString() }] }));
  const rs = [runGuard(a), runGuard(a), runGuard(a)].map(reasonOf);
  assert.ok(rs.every((x) => x.startsWith("[판단 관문")), "judgment gate blocks: " + rs.map((x) => x.slice(0, 24)).join(" | "));
  assert.strictEqual(reasonOf(runGuard(a)), "", "4th → released (ab-6)");
  const ev = JSON.parse(fs.readFileSync(path.join(a.bridgeDir, "integrity.json"), "utf8")).events;
  assert.ok(!ev.some((e) => e.kind === "verify-handoff-missing"), "no 'closeout missing' red: " + JSON.stringify(ev.map((e) => e.kind)));
  assert.ok(!ev.some((e) => /마감 기록|통과 이후의 수정이 검증되지 않은/.test(String(e.detailKo || e.detail || ""))), "no alert text demanding a closeout or claiming unverified edits: " + JSON.stringify(ev.map((e) => e.detailKo)));
});

// 구현 Codex 쪽 같은 상태 — 상한 회차 + 검증이 필요 없는 턴(바꾼 파일 없음)
const cxCapFixture = (tag, sidTail) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rc_cxcap_" + tag + "_")); const ws = path.join(dir, "proj"); fs.mkdirSync(ws, { recursive: true });
  const envC = Object.assign({}, process.env, { CODEX_BRIDGE_HOME: dir }); delete envC.CLAUDE_PROJECT_DIR;
  const SID = "019f0000-4444-7222-8333-9444555666" + sidTail; const rollout = path.join(dir, "rollout.jsonl");
  const RC = ["코덱스 규칙 하나", "코덱스 규칙 둘"];
  const contractDir = path.join(dir, "contracts"); fs.mkdirSync(contractDir, { recursive: true });
  const key = crypto.createHash("sha1").update(normWs(ws)).digest("hex").slice(0, 16);
  fs.writeFileSync(path.join(contractDir, key + ".json"), JSON.stringify({ harnessMode: "codex-codex", codexVerifyMode: "code", codexVerifyProfile: "integrity", codexVerifyBudget: 5, verifyMode: "off", codexImplementer: RC, codexImplementerChecklist: true, codexInjectMode: "always" }));
  const meta = { type: "session_meta", timestamp: new Date(Date.now() - 60000).toISOString(), payload: { id: SID, source: "vscode", thread_source: "user" } };
  const msg = (role, text) => JSON.stringify({ type: "response_item", timestamp: new Date().toISOString(), payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
  fs.writeFileSync(rollout, JSON.stringify(meta) + NL + msg("user", "설명만 해 줘") + NL);
  const run = (ev, extra) => { const r = cp.spawnSync(process.execPath, [CHOOK], { input: JSON.stringify(Object.assign({ hook_event_name: ev, session_id: SID, cwd: ws, transcript_path: rollout, turn_id: "t-1" }, extra || {})), encoding: "utf8", timeout: 30000, env: envC, windowsHide: true }); let o = null; try { o = JSON.parse(r.stdout); } catch { o = null; } return { r, o, reason: o && o.decision === "block" ? String(o.reason) : "" }; };
  run("UserPromptSubmit", { prompt: "설명만 해 줘" });
  const campDir = path.join(dir, path.relative(HOME, path.dirname(CL.campaignFileFor(ws))));
  fs.mkdirSync(campDir, { recursive: true });
  fs.writeFileSync(path.join(campDir, key + ".json"), JSON.stringify({ schema: "vcamp-1", campaignId: "cc:" + SID + ":t-1", count: 5, budget: 5, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
  const eff = CL.effectiveRuleCheck({ codexImplementer: RC, codexImplementerChecklist: true, codexInjectMode: "always" }, "codex", "normal");
  const events = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, "integrity.json"), "utf8")).events; } catch { return []; } };
  return { dir, ws, key, run, msg, rollout, eff, events, say: (text) => fs.appendFileSync(rollout, msg("assistant", text) + NL) };
};

t("구현 Codex — 상한 회차인데 검증이 필요 없는 턴에서 점검 블록만 없으면 자가점검 안내만 · 블록을 쓰면 종료 · 끝까지 안 써도 노랑 1건만(빨강 없음)", () => {
  const a = cxCapFixture("a", "88");
  a.say("설명했습니다. 점검표 없음.");
  const s1 = a.run("Stop", {});
  assert.ok(s1.reason.startsWith("[규칙 자가점검]"), "self-check instruction expected, got: " + (s1.reason.slice(0, 200) || JSON.stringify(s1.o)));
  assert.ok(!/상한이 소진|closing submit|대시보드 경고 키/.test(s1.reason), "no cap closeout demand: " + s1.reason.slice(0, 300));
  a.say("설명했습니다." + NL + block(CL.ruleCheckFp8(a.eff), ["준수", "해당없음"]));
  assert.strictEqual(a.run("Stop", {}).reason, "", "block present → allowed");
  const b = cxCapFixture("b", "89");
  b.say("설명했습니다. 끝까지 점검표 없음.");
  let last = null, blocks = 0;
  for (let i = 0; i < 8; i++) { last = b.run("Stop", {}); if (!last.reason) break; assert.ok(last.reason.startsWith("[규칙 자가점검]"), "every block is the self-check instruction: " + last.reason.slice(0, 80)); blocks++; }
  assert.ok(blocks >= 1 && last && last.reason === "", "released after repeated blocks (blocks=" + blocks + ")");
  const kinds = b.events().map((e) => e.kind);
  assert.ok(kinds.filter((k) => k === "rule-check-missed").length === 1 && !kinds.includes("verify-incomplete") && !kinds.includes("verify-handoff-missing"), "yellow only: " + JSON.stringify(kinds));
});

t("구현 Codex — 같은 상태에서 되풀이 횟수를 저장하지 못할 때: 막지는 못해도 끝 상태를 '검증 미완'으로 적지 않는다(정상 완료 + 노랑 1건)", () => {
  const phaseIn = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, "phase.json"), "utf8")).phase || ""; } catch { return ""; } };
  const e = cxCapFixture("e", "91");
  // 되풀이 횟수 파일 자리에 폴더를 만들어 저장이 실패하게 한다
  fs.mkdirSync(path.join(e.dir, "codex-verify-attempts", "019f0000-4444-7222-8333-944455566691.json"), { recursive: true });
  e.say("설명했습니다. 점검표 없음.");
  const s = e.run("Stop", {});
  assert.strictEqual(s.reason, "", "cannot count → not blocked: " + JSON.stringify(s.o));
  assert.strictEqual(phaseIn(e.dir), "done", "end state is a normal finish, not 'incomplete'");
  const kinds = e.events().map((x) => x.kind);
  assert.ok(kinds.filter((k) => k === "rule-check-missed").length === 1 && !kinds.includes("verify-incomplete") && !kinds.includes("verify-handoff-missing"), "yellow only: " + JSON.stringify(kinds));
  // 대조: 같은 저장 실패라도 검증이 필요한데 결속된 검증이 없는 턴은 종전대로 미완으로 끝난다
  const f = cxCapFixture("f", "92");
  const cfile = path.join(f.dir, "contracts", f.key + ".json");
  fs.writeFileSync(cfile, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(cfile, "utf8")), { codexVerifyMode: "always" })));
  fs.mkdirSync(path.join(f.dir, "codex-verify-attempts", "019f0000-4444-7222-8333-944455566692.json"), { recursive: true });
  f.say("고쳤습니다. 점검표 없음.");
  assert.strictEqual(f.run("Stop", {}).reason, "", "cannot count → not blocked");
  assert.strictEqual(phaseIn(f.dir), "incomplete", "unverified turn still ends as incomplete");
  // 정상 완료로 적기 전에, 반복 상한 해제 갈래와 똑같이 사용자 말 분류 결과의 판단 대기 관문을 먼저 본다(소스 순서 고정 — 그 관문 상태를 만드는 실행 시험은 분류 시험이 맡음)
  const ch = fs.readFileSync(CHOOK, "utf8");
  const nb = ch.indexOf("if(n===null){"), ne = ch.indexOf("if(n>MAX_VERIFY_ATTEMPTS){", nb);
  assert.ok(nb > 0 && ne > nb, "null-count branch located");
  const blk = ch.slice(nb, ne);
  const iGate = blk.indexOf("const cg9=clsGate9(); if(cg9){block(cg9.block);return;}"), iDone = blk.indexOf('writePhase("done"');
  assert.ok(iGate > 0 && iDone > iGate, "classification gate is consulted before the 'done' end state in the null-count branch");
  const capBlk = ch.slice(ne, ch.indexOf("if(!judgeOk){block(", ne));
  assert.ok(capBlk.indexOf("const cg9=clsGate9(); if(cg9){block(cg9.block);return;}") > 0 && capBlk.indexOf("const cg9=clsGate9(); if(cg9){block(cg9.block);return;}") < capBlk.indexOf('writePhase("done"'), "same order in the repeat-cap branch (reference)");
});

t("구현 Codex — 같은 상태 + 구현 담당 판단 대기: 되풀이 안내가 끝나도 '마감 기록 미제출' 빨강을 만들지 않고, 낸 적 없는 기록을 '제출됐다'고 적지 않는다", () => {
  const c = cxCapFixture("c", "90");
  c.say("설명했습니다." + NL + block(CL.ruleCheckFp8(c.eff), ["준수", "해당없음"]));
  const jf = path.join(c.dir, path.relative(HOME, path.dirname(CL.judgeFileFor(c.ws))), c.key + ".judge-required.json");
  fs.mkdirSync(path.dirname(jf), { recursive: true });
  fs.writeFileSync(jf, JSON.stringify({ schema: "judge-required-v1", ws: c.ws, items: [{ askId: "ask-judge-0000000002", campaignId: "cc:x", reason: "scope-demoted", repoKey: "", ts: new Date().toISOString() }] }));
  let last = null, blocks = 0;
  for (let i = 0; i < 8; i++) { last = c.run("Stop", {}); if (!last.reason) break; assert.ok(last.reason.startsWith("[판단 관문"), "every block is the judgment gate: " + last.reason.slice(0, 80)); blocks++; }
  assert.ok(blocks >= 1 && last && last.reason === "", "released after repeated blocks (blocks=" + blocks + ")");
  const ev = c.events();
  assert.ok(!ev.some((e) => e.kind === "verify-handoff-missing"), "no 'closeout missing' red: " + JSON.stringify(ev.map((e) => e.kind)));
  const inc = ev.filter((e) => e.kind === "verify-incomplete");
  assert.ok(inc.length === 1 && /마감 기록이 필요 없는 턴/.test(String(inc[0].detailKo)) && !/마감 기록은 제출됐지만|통과 이후의 수정이 검증되지 않은/.test(String(inc[0].detailKo)), "one honest 'incomplete' alert: " + JSON.stringify(inc.map((e) => e.detailKo)));
});

// ── [D-2026-12-17-core-rules-forced] 핵심의 구현 · 시험 지침 — 규칙 칸과 같은 길(매 차례 전문 + 답 끝 점검표) · '언제 검증할까요'를 따름 ──
const CORE = CL.CORE_RULES.ko.implementer;
t("핵심 지침 — 꺼짐 · 무결성이면 없음 · 켜져 있으면 사용자 규칙 뒤에 두 줄 · '체크리스트 강제'를 꺼도 지침은 점검 · 규칙 칸에 같은 문장이 있으면 한 번만", () => {
  const base = { claude: RULES, claudeChecklist: true, claudeInjectMode: "always", verifyMode: "always", verifyProfile: "core" };
  const list = (p, host) => CL.implementerRuleSets({ ...base, ...p }, host || "claude", "normal");
  assert.deepStrictEqual([list({}).checked, list({}).core], [RULES.concat(CORE), 2]);
  assert.deepStrictEqual([list({ verifyMode: "off" }).checked, list({ verifyProfile: "integrity" }).checked], [RULES, RULES]);
  assert.deepStrictEqual([list({ claudeChecklist: false }).plain, list({ claudeChecklist: false }).checked], [RULES, CORE]);
  assert.deepStrictEqual(list({ claude: [CORE[1]] }).checked, [CORE[1], CORE[0]]);
  assert.deepStrictEqual(list({ codexImplementer: [], codexInjectMode: "always", codexVerifyMode: "code" }, "codex").checked, CORE);
});

t("핵심 지침 — '코드 변경 시'면 매 차례 싣되, 코드를 바꾸지 않은 차례에는 지침 줄을 요구하지 않는다(사용자 규칙 줄은 종전대로) · 바꾼 차례에는 요구", () => {
  const c = { claude: RULES, claudeChecklist: true, claudeInjectMode: "always", verifyMode: "code", verifyProfile: "core" };
  const idle = CL.effectiveRuleCheck(c, "claude", "normal", false), changed = CL.effectiveRuleCheck(c, "claude", "normal", true), fp8 = CL.ruleCheckFp8(idle);
  assert.ok(CL.ruleCheckSame(idle, changed), "same list and fingerprint — the inject hook cannot know yet whether code will change");
  const three = block(fp8, ["준수", "준수", "준수"]);
  const v = CL.ruleCheckVerdict(three, idle); assert.deepStrictEqual([v.ok, v.marks.map((m) => m.mark)], [true, ["complies", "complies", "complies", "n/a", "n/a"]]);
  assert.deepStrictEqual(CL.ruleCheckVerdict(three, changed).missing, [4, 5]);
  const only = CL.effectiveRuleCheck({ ...c, claude: [] }, "claude", "normal", false); assert.strictEqual(CL.ruleCheckVerdict("설명만 한 답", only).skipped, "not-needed");
  const a = setup("corecode", { verifyMode: "code", verifyProfile: "core", claude: [] });
  const ctx = ctxOf(runInject(a, "설명해 줘")); assert.ok(CORE.every((x) => ctx.includes(x)) && ctx.includes("1)~2) 줄은 이번 차례에 파일을 만들거나 고쳤을 때 적는다"), ctx.slice(0, 300));
  putTx(a, [human(a), say(a, "설명만 한 답")]); assert.strictEqual(reasonOf(runGuard(a)), "", "no code change → finishes without the block"); assert.strictEqual(readRows(a).length, 0, "not counted as missing");
  const b = setup("coreoff2code", { verifyMode: "off", verifyProfile: "core", claude: [] }); runInject(b, "설명해 줘"); b.setContract({ verifyMode: "code" });
  putTx(b, [human(b), say(b, "설명만 한 답")]); assert.strictEqual(reasonOf(runGuard(b)), "", "turned on while explaining: no line to write, so the reply is not sent back"); assert.strictEqual(readRows(b).length, 0);
  assert.ok([[idle, false], [changed, true]].every(([e, has]) => CL.ruleCheckInstruction("ko", e, null, "missing-block").includes(CORE[0]) === has), "the send-back text asks only for this turn's lines");
});

t("종료 훅 — 대화 기록이 한 번에 읽을 수 있는 크기(512MB)를 넘어도 이번 차례의 점검표를 검사한다 · Codex 구현 담당의 마지막 답도 찾는다(2026-12-16 실제로 조용히 지나감)", () => {
  const a = setup("bigtx"); runInject(a, "고쳐줘");
  const cx = (role, text) => ({ type: "response_item", payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] } });
  try {
    fs.writeFileSync(a.tx, ""); fs.truncateSync(a.tx, 540 * 1024 * 1024);
    fs.appendFileSync(a.tx, NL + [human(a), say(a, "점검 줄 없이 끝낸 답"), cx("user", "고쳐줘"), cx("assistant", "마지막 답")].map((e) => JSON.stringify(e)).join(NL));
    assert.ok(reasonOf(runGuard(a)).startsWith("[규칙 자가점검]"), "the missing block is caught in a huge transcript");
    assert.strictEqual(require("../bridge/verify-cap-handoff.js").lastCodexAssistantText(a.tx), "마지막 답");
  } finally { fs.unlinkSync(a.tx); }
});

t("핵심 지침 — '모든 턴': 지침 줄이 빠진 답은 지침 전문을 실어 되돌리고, 다 적으면 끝난다(장부 5줄) · Codex 구현 담당에게도 같은 글", () => {
  const a = capFixture("coreall", { proof: true, profile: "core" });
  const fp8 = anchorOf(a).ruleCheck.rulesFp.slice(0, 8);
  putTx(a, [human(a), say(a, "고쳤습니다." + NL + block(fp8, ["준수", "준수", "준수"]))]);
  const r1 = reasonOf(runGuard(a)); assert.ok(r1.startsWith("[규칙 자가점검]") && r1.includes("4, 5") && CORE.every((x) => r1.includes(x)), r1.slice(0, 200));
  putTx(a, [human(a), say(a, "고쳤습니다." + NL + block(fp8, ["준수", "준수", "준수", "준수", "위반"]))]);
  assert.strictEqual(reasonOf(runGuard(a)), ""); assert.strictEqual(readRows(a)[0].marks.length, 5);
  const cx = CL.implementerRuleBlocks({ codexImplementer: [], codexInjectMode: "always", codexVerifyMode: "always", codexVerifyProfile: "core" }, "codex", "Codex Implementer", "normal", "abcd1234").join(NL);
  assert.ok(CORE.every((x) => cx.includes(x)) && cx.includes("[계약점검 abcd1234]"));
});

t("소스 계약 — 세 칸 상수(REPORT_SECTIONS/reportShape*) 폐지·두 훅에 report 분기 없음·epoch에 유효 규칙 지문·검증자 요청 조립에 구현자 규칙 미동봉", () => {
  const vch = fs.readFileSync(path.join(__dirname, "..", "bridge", "verify-cap-handoff.js"), "utf8");
  const vg = fs.readFileSync(GUARD, "utf8"); const ch = fs.readFileSync(CHOOK, "utf8"); const cb = fs.readFileSync(path.join(__dirname, "..", "bridge", "codex-bridge.js"), "utf8");
  assert.ok(!/const REPORT_SECTIONS =|function reportShapeCheck\(|function reportShapeInstruction\(/.test(vch) && !/세 칸 제목\(무엇이 바뀌었나/.test(vch), "constant removed");
  assert.ok(!/reportShape|closeReport|reportOk/.test(vg) && !/reportShape|closeReport|report\.ok/.test(ch), "hooks no longer reference the report guard");
  assert.ok(vg.includes('ruleCheck: [eff.mode, eff.rulesFp || "", eff.rulesN].join("|")') && ch.includes('ruleCheck:[eff.mode,eff.rulesFp||"",eff.rulesN].join("|")'), "epoch carries the effective rule fingerprint");
  assert.ok(vg.includes("if (anchorObj && !ruleCheckSame(prevRC, eff)) {") && ch.includes("if(anchorRC&&!ruleCheckSame(prevRC,eff)){"), "recompute-then-compare in both hooks");
  assert.ok(vg.includes("check = eff.must ?") && ch.includes("check=eff.must?"), "both hooks: a changed list is sent back only when this turn has lines to write");
  assert.ok(!/c\.claude\b.*verifierRules|verifierRules.*c\.claude\b/.test(cb), "verifier never receives implementer rules (user decision)");
});

t("대시보드 — 규칙 자가점검 카드(관찰 자료·개요 미합산·textContent·옵션 꺼짐/규칙 없음 안내)", () => {
  const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  assert.ok(ext.includes('ruleCheck: { host: "claude" | "codex"; checklist: boolean; rules: string[]; rulesFp: string; summary:'), "state type");
  assert.ok(ext.includes("lib.ruleCheckSummary(ws, host, rulesFp, rules.length, 30)") && ext.includes('c9 && c9.harnessMode === "codex-codex" ? "codex" : "claude"'), "computeState uses the ledger summary for the active host (host-filtered)");
  assert.ok(/<details id="ruleCheckSec" class="backlog-fold" style="display:none">/.test(ext) && /id="rcSummary"/.test(ext) && /id="rcList"/.test(ext), "card markup");
  const rBeg = ext.indexOf('const sec=$("ruleCheckSec")'); const rEnd = ext.indexOf("// [§7 4-2b] 결정 장부 카드", rBeg);
  assert.ok(rBeg > 0 && rEnd > rBeg, "renderer block");
  const blk = ext.slice(rBeg, rEnd);
  assert.ok(!/innerHTML/.test(blk) && blk.includes('if(!rc){ sec.style.display="none"; return; }') && blk.includes("체크리스트 옵션 꺼짐") && blk.includes("규칙 없음"), "renderer: null hides, off/empty explained, textContent only");
  const dBeg = ext.indexOf("function decideActs(d){"); const dEnd = ext.indexOf("function renderOverview(d){", dBeg);
  assert.ok(!/ruleCheck/.test(ext.slice(dBeg, dEnd)), "not summed into '지금 정할 것' (observation, not a decision)");
});

// ── [D-2026-12-19-vibe-rules] 바이브코딩 추천 규칙 — 그 칸의 체크가 켜져 있을 때만 그 칸 규칙 뒤에 한 줄 · 넣는 시점과 점검 줄은 그 칸의 설정 · 같은 줄은 한 번만 ──
const VIBE = CL.vibeRuleText("ko");
t("바이브코딩 추천 규칙 — 기본 꺼짐 · 켜면 그 칸 규칙 바로 뒤(핵심 지침 앞) · 체크리스트 강제를 끄면 점검 없이 · 칸에 같은 줄이 있으면 한 번만 · 넣는 시점을 따름 · Codex↔Codex 칸은 따로", () => {
  const base = { claude: RULES, claudeChecklist: true, claudeInjectMode: "always", verifyMode: "off" };
  const list = (p, host, kind) => CL.implementerRuleSets({ ...base, ...p }, host || "claude", kind || "normal");
  assert.deepStrictEqual([list({}).checked, list({}).vibe, list({ claudeVibe: "true" }).vibe], [RULES, 0, 0], "off unless explicitly true");
  assert.deepStrictEqual(list({ claudeVibe: true, verifyMode: "always", verifyProfile: "core" }).checked, RULES.concat([VIBE], CORE), "right after the box's rules, before the core guidelines");
  const off = list({ claudeVibe: true, claudeChecklist: false });
  assert.deepStrictEqual([off.plain, off.checked], [RULES.concat([VIBE]), []], "checklist off → injected as a constant, no check line");
  assert.deepStrictEqual([list({ claudeVibe: true, claude: [VIBE] }).checked, list({ claudeVibe: true, claude: [VIBE], claudeChecklist: false }).plain], [[VIBE], [VIBE]], "same line already in the box → once, checklist on or off");
  assert.deepStrictEqual([list({ claudeVibe: true, claudeInjectMode: "off" }).checked, list({ claudeVibe: true, claudeInjectMode: "plan" }).checked, list({ claudeVibe: true, claudeInjectMode: "plan" }, "claude", "plan").checked], [[], [], RULES.concat([VIBE])], "follows the box's injection timing");
  const cx = { codexImplementer: ["c1"], codexInjectMode: "always" };
  assert.deepStrictEqual([list({ ...cx, claudeVibe: true }, "codex").checked, list({ ...cx, codexImplementerVibe: true }, "codex").checked, list({ codexImplementerVibe: true }).checked], [["c1"], ["c1", VIBE], RULES], "each mode's box has its own checkbox");
});

t("바이브코딩 추천 규칙 — 계약 파일의 체크가 주입 훅까지 간다(지침 전문 · 점검 줄 하나 더) · 종료 훅은 그 줄까지 적어야 끝낸다 · 영문 언어 설정이면 영문 지침", () => {
  const a = setup("vibe", { claudeVibe: true });
  const ctx = ctxOf(runInject(a, "고쳐줘"));
  assert.ok(ctx.includes(JSON.stringify(VIBE).slice(1, -1)) && ctx.includes('"n":4'), ctx.slice(0, 300));
  const fp8 = anchorOf(a).ruleCheck.rulesFp.slice(0, 8);
  putTx(a, [human(a), say(a, "고쳤습니다." + NL + block(fp8, ["준수", "준수", "준수"]))]);
  assert.ok(reasonOf(runGuard(a)).startsWith("[규칙 자가점검]"), "line 4 (the vibe rule) is required");
  putTx(a, [human(a), say(a, "고쳤습니다." + NL + block(fp8, ["준수", "준수", "준수", "준수"]))]);
  assert.strictEqual(reasonOf(runGuard(a)), "");
  const e = setup("vibeen", {});
  fs.writeFileSync(path.join(e.bridgeDir, "language.json"), JSON.stringify({ lang: "en" }));
  fs.writeFileSync(e.cf.replace(/\.json$/, ".en.json"), JSON.stringify({ verifyMode: "off", claude: ["Run tests"], claudeChecklist: true, claudeInjectMode: "always", claudeVibe: true }));
  assert.ok(ctxOf(runInject(e, "fix it")).includes(CL.vibeRuleText("en").slice(0, 60)), "English harness language → English guideline");
});

t("바이브코딩 추천 규칙 — 대시보드 배선(소스 계약): 체크는 체크리스트와 같은 즉시 저장 길 · 운용 방식마다 다른 칸 · 같은 상태기 · 넣는 글은 브릿지 정본 · 요약 줄과 흐름 지도 표시", () => {
  const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  assert.ok(ext.includes('const field = box === "vibe" ? (modeCk === "codex-codex" ? "codexImplementerVibe" : "claudeVibe")') && ext.includes('if (box === "vibe") return cm === "codex-codex" ? "codexImplementerVibe" : "claudeVibe";'), "host and webview map the same fields per mode");
  assert.ok(ext.includes('[["ckClaude","claude"],["ckCodex","codex"],["ckVibe","vibe"]].forEach') && ext.includes("vibe: ckMachine()") && /id="ckVibe" disabled/.test(ext) && ext.includes('if (ckM.vibe.state().act === "fill" && $("ckVibe")) { $("ckVibe").checked = ccMode ? d.contract.codexImplementerVibe === true : d.contract.claudeVibe === true;'), "same instant-save state machine, filled from the saved contract");
  assert.ok(ext.includes('typeof lib9.vibeRuleText === "function"') && ext.includes('vt.textContent = d.vibeText ? T(d.vibeText.ko, d.vibeText.en)') && ext.includes('(ccCard ? d.contract.codexImplementerVibe : d.contract.claudeVibe) === true'), "guideline text from the bridge, flow-map label from the saved setting");
  assert.ok(ext.includes('cv.addEventListener("change", function(){ if(!cv.checked){ var vf=$("vibeFold"); if(vf) vf.open=false; } });'), "turning it off folds the opened text back (the mockup's off state) — it can still be opened again");
  const US = fs.readFileSync(path.join(__dirname, "..", "src", "ui-setup.ts"), "utf8");
  assert.ok(US.includes('(vb1 ? T(" + 바이브코딩 추천", " + vibe-coding recommended") : "")'), "summary line");
});

t("바이브코딩 추천 후속(12-19 저녁) — 승인한 네 단계 글(한 줄) · 점검 줄마다 출처(칸 → 바이브 → 핵심) · 화면이 핵심 지침 줄까지 보임(대시보드 배선)", () => {
  for (const lang of ["ko", "en"]) { const v = CL.vibeRuleText(lang); assert.ok(!/\n/.test(v) && ["①", "②", "③", "④"].every((m) => v.includes(m)), lang + " — 한 줄 · 네 단계"); }
  assert.ok(CL.vibeRuleText("ko").startsWith("사용자 관점은 다 쓴 답에 입히는 말투가 아니라") && CL.vibeRuleText("en").startsWith("The user's perspective is not a tone put on a finished answer"), "승인한 글의 머리");
  const base = { claude: RULES, claudeChecklist: true, claudeInjectMode: "always", verifyMode: "always", verifyProfile: "core", claudeVibe: true };
  const src = (p, host) => CL.implementerRuleSources({ ...base, ...p }, host || "claude");
  assert.deepStrictEqual(src({}), ["box", "box", "box", "vibe", "core", "core"], "칸 → 바이브 → 핵심 순서");
  assert.deepStrictEqual([src({ claudeChecklist: false }), src({ verifyProfile: "integrity" }), src({ claudeVibe: false, verifyMode: "off" }), src({ claude: [], claudeVibe: false, verifyMode: "off" })], [["core", "core"], ["box", "box", "box", "vibe"], ["box", "box", "box"], null], "체크리스트 끔=핵심만(바이브는 점검 없이) · 무결성=핵심 없음 · 점검 줄이 없으면 null");
  const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
  assert.ok(ext.includes('<div class="hint" id="ckCompose"></div>') && ext.includes('typeof lib.implementerRuleSources === "function" ? lib.implementerRuleSources(c9, host, sets9) : null') && ext.includes("{ ko: r9.ko.implementer.map(String), en: r9.en.implementer.map(String) }") && ext.includes("var fcn9=sParts(fl9, ") && ext.includes('T("+ 핵심 지침 "+fcn9+"줄"') && ext.includes('sk9==="core" ? T("핵심 지침","core")'), "펼친 칸 줄 · 자가점검 출처 · 핵심 지침 글 · 한눈에 보기 그림(칸에 같은 줄이면 한 번만 — 화면과 같은 sParts)");
});

console.log(`\n결과: ${n} 통과 / 0 실패`);
