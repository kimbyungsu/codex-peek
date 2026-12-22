"use strict";
/*
 * [D-2026-12-22-alert-close-on-success] 경보 종류의 '빠뜨림 방지'(설계 docs/AUTO-NEED-STATE-2026-11-21.md §3-4) —
 * 경보를 쓰는 자리를 모두 훑어, 종류마다 ① 닫는 검사 자리 ② 상태형 ③ 기록형(정보) ④ 사람 확인 전용 가운데 하나와 사람 말 이름이 정해져 있어야 통과한다.
 * 새 종류를 더하면 아래 표에 닫는 길을 적어야 한다(적지 않으면 실패) — 닫히지 않는 경고 · '근거 의심'으로 잘못 세는 경고가 다시 생기지 않게.
 */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const { alertGroups, alertKindsScript } = require(path.join(ROOT, "out", "alert-kinds.js"));
const { alertBar } = require(path.join(ROOT, "out", "alert-bar.js"));
let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const G = "bridge/verify-guard.js", H = "bridge/codex-hook.js", B = "bridge/codex-bridge.js", X = "src/extension.ts";

// 종류 → [닫는 길, [파일, 닫는 자리(원문)]…] · ack 는 근거 결정을 함께 적는다
const KINDS = {
  "verdict-nonclean": ["check", [B, 'supersedeIntegrity(session, "verdict-nonclean", ws, { match: (e) => verdictAlertReplaceable(e, camp9) })'], ["bridge/contract-lib.js", 'supersedeIntegrity(session, "verdict-nonclean", ws, { match: (e) => ids.has(']],
  "verdict-missing": ["check", [B, 'supersedeIntegrity(session, "verdict-missing", ws)']],
  "machine-verdict": ["check", [B, 'supersedeIntegrity(session, "machine-verdict", ws)']],
  "verify-residual-now": ["check", [G, 'supersedeIntegrity(claudeSession, "verify-residual-now", ws)'], [H, 'supersedeIntegrity(sid,"verify-residual-now",ws)']],
  "verify-handoff-missing": ["check", [G, 'supersedeIntegrity(claudeSession, "verify-handoff-missing", ws, { match:'], [H, 'supersedeIntegrity(sid,"verify-handoff-missing",ws,{match:']],
  "verify-incomplete": ["ack", "사용자 결정 2026-11-21 — 검증 없이 끝난 지시는 되짚을 성공이 없다"],
  "stop-block-loop-cap": ["ack", "verify-incomplete 와 같은 까닭(강제로 끝난 차례)"],
  "rule-check-missed": ["check", [G, 'supersedeIntegrity(claudeSession, "rule-check-missed", ws, { match:'], [H, 'supersedeIntegrity(sid,"rule-check-missed",ws,{match:']],
  "classify-failed": ["check", ["bridge/classify.js", 'CL.supersedeIntegrity("", "classify-failed", ws, { match:']],
  "classify-undecided": ["check", ["bridge/classify.js", 'CL.supersedeIntegrity("", "classify-undecided", ws, { match:']],
  "curation-failed": ["check", ["bridge/curation.js", 'CL.supersedeIntegrity("", "curation-failed", ws, { match:']],
  "citation-mismatch": ["check", [B, "ackIntegrityEvents(byReason9[why9]"]],
  "evidence-mismatch": ["check", [B, "ackIntegrityEvents(old8.map((e) => e.id)"]],
  "evidence-unseen": ["info"], "map-lock-reclaimed": ["info"], "deploy-lock-reclaimed": ["info"],
  "enrich-parked": ["check", ["bridge/map-enrich.js", 'CL.supersedeIntegrity(null, "enrich-parked"'], ["bridge/enrich-stall.js", 'CL.supersedeIntegrity(null, "enrich-parked"']],
  "enrich-quarantined": ["check", ["bridge/map-enrich.js", 'CL.supersedeIntegrity("", "enrich-quarantined"']],
  "claude-helper-old": ["check", ["bridge/claude-helper.js", 'CL.supersedeIntegrity("", ALARM_KIND, ws)']],
  "session-unresolved": ["check", [B, 'supersedeIntegrity(claudeId(), "session-unresolved", ws)']],
  "head-budget": ["check", [B, 'supersedeIntegrity(claudeId(), "head-budget"']],
  "brain-drift": ["check", [X, "function syncBrainDrift("]], "bridge-drift": ["check", [X, "function clearBridgeDriftEventsEverywhere("]],
  "session-missing": ["state", [X, "function syncSessionMissing("]], "codex-hook-missing": ["state", [X, "function syncCodexHookHealth("]],
  "deploy-lock-held": ["state", [X, 'events.filter((e) => !!e && e.kind === "deploy-lock-held")']],
};

console.log("[1] 경보를 쓰는 자리 전수 ↔ 표");
{
  const found = {};
  const files = fs.readdirSync(path.join(ROOT, "bridge")).filter((f) => f.endsWith(".js")).map((f) => "bridge/" + f).concat(X);
  for (const f of files) {
    const s = read(f);
    for (const m of s.matchAll(/kind:\s*(?:\((?:[^()]|\([^()]*\))*\)\s*\?\s*"([a-z-]+)"\s*:\s*)?"([a-z-]+)"\s*,(?:(?!kind:)[\s\S]){0,120}?severity:/g)) for (const k of [m[1], m[2]]) if (k) found[k] = f;
    for (const m of s.matchAll(/KIND = "([a-z-]+)"/g)) found[m[1]] = f;
    for (const m of s.matchAll(/supersedeIntegrity\([^,]+,\s*"([a-z-]+)"/g)) found[m[1]] = found[m[1]] || f; // 종류를 변수로 쓰는 자리(curation-failed)도 닫는 쪽에서 드러난다
  }
  const miss = Object.keys(found).filter((k) => !KINDS[k]), gone = Object.keys(KINDS).filter((k) => !found[k]);
  ok(!miss.length && !gone.length, "종류 " + Object.keys(found).length + "개 = 표 " + Object.keys(KINDS).length + "개" + (miss.length ? " · 표에 없음: " + miss.map((k) => k + "(" + found[k] + ")").join(", ") : "") + (gone.length ? " · 코드에 없음: " + gone.join(", ") : ""));
  const bad = Object.entries(KINDS).filter(([, v]) => v[0] === "check" || v[0] === "state").flatMap(([k, v]) => v.slice(1).filter(([f, t]) => !read(f).includes(t)).map(([f]) => k + "@" + f));
  ok(!bad.length, "닫는 자리가 실제로 있음 " + bad.join(", "));
}

console.log("[2] 이름표 · 닫히는 길 — 두 화면 공용 표");
{
  const sevOf = (k) => (["verify-incomplete", "stop-block-loop-cap", "verify-handoff-missing", "session-missing", "session-unresolved", "verify-residual-now", "verdict-nonclean"].includes(k) ? "error" : "warning");
  const bad = Object.keys(KINDS).filter((k) => KINDS[k][0] !== "info").filter((k) => { const g = alertGroups([{ id: "1", kind: k, severity: sevOf(k) }]); return g.length !== 1 || /기타 알림/.test(g[0].ko) || !g[0].en || (KINDS[k][0] === "state") !== (g[0].close === "state") || (KINDS[k][0] === "ack") !== (g[0].close === "ack"); });
  ok(!bad.length, "종류마다 자기 이름 · 표와 같은 닫히는 길 " + bad.join(", "));
  const odd = alertGroups([{ id: "a", kind: "new-kind", severity: "warning" }, { id: "b", kind: "new-kind", severity: "error" }, { id: "c", kind: "evidence-unseen", severity: "info" }]);
  ok(odd.map((g) => g.ko).join() === "기타 알림 1건,기타 알림 1건" && odd[0].sev === "error", "모르는 종류=기타 알림(근거 의심 · 검증 미완으로 세지 않음) · 정보 등급은 세지 않음 " + odd.map((g) => g.ko).join());
  const fromScript = new Function(alertKindsScript() + "\nreturn alertGroups;")();
  ok(JSON.stringify(fromScript([{ id: "1", kind: "classify-failed", severity: "warning" }])) === JSON.stringify(alertGroups([{ id: "1", kind: "classify-failed", severity: "warning" }])), "웹뷰에 넣는 함수 원문만으로 같은 결과");
}

console.log("[3] 상태 표시줄 — 갈래마다 따로 확인 · 끝난 실패 카드는 한 건");
{
  const T = (ko) => ko, now = Date.parse("2026-12-22T12:00:00Z");
  const card = { campaignId: "cl:s:1", sev: "error", state: "fail-cap", used: 5, cap: 5, at: now - 3600000, risk: "next", armed: false, reason: "", ids: ["f1", "f2"], details: [], ko: "실패로 끝난 지시", en: "x" };
  const v = { now: null, nowIsCurrent: true, working: false, past: [], cards: [card] };
  const evs = [{ id: "f1", kind: "verdict-nonclean", severity: "error", detail: "실패" }, { id: "f2", kind: "verify-incomplete", severity: "error", detail: "미완" }, { id: "c", kind: "classify-failed", severity: "warning", detail: "분류" }, { id: "s", kind: "session-missing", severity: "error", detail: "세션" }];
  const b = alertBar(evs, v, T, now);
  ok(b.level === "error" && b.n === 2 && b.label === "Codex 검증 문제" && b.tail === " · 🟡1" && /실패로 끝난 지시 1건/.test(b.head), "빨강 2(카드 1 + 세션 없음) · 노랑 1 " + JSON.stringify([b.n, b.label, b.tail, b.head]));
  ok(JSON.stringify(b.acks.map((a) => a.ids)) === JSON.stringify([["f1", "f2"], ["c"]]) && new Set(b.acks.map((a) => a.key)).size === 2, "확인함은 갈래마다 — 분류 경고를 닫아도 실패 경고는 남음 · 세션 없음은 대상 아님 " + JSON.stringify(b.acks));
  ok(/지시가 실패로 끝났어요 · 5\/5 다 씀/.test(b.lines[0]) && /구현 담당 판단: 다음 지시/.test(b.lines[0]) && b.lines.length === 3 && b.lines[2].startsWith("🟡"), "줄=카드 글 먼저 · 노랑은 뒤 " + b.lines.join(" / "));
  ok(alertBar([{ id: "x", ack: true, kind: "classify-failed", severity: "warning" }], { ...v, cards: [] }, T, now) === null, "모두 확인했으면 없음");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
