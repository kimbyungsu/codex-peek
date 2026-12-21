/*
 * 스스로 조절(src/tick-budget.ts) — 스스로 도는 갱신이 확장들이 함께 쓰는 한 줄 서기를 차지하는 몫의 상한. 결정 D-2026-12-12-exthost-freeze.
 * 사용자 실보고(2026-12-12): 개발 도중 VS Code 가 자꾸 중단된다 — 이 확장의 계산 한 번이 2초 넘게 걸리는데 15초마다 + 폴더가 바뀔 때마다 돌았다.
 * 보는 것: 앞의 계산이 오래 걸릴수록 다음 자동 계산을 늦춘다(몫 10%) · 가벼우면 미루지 않는다 · 상한(5분) · 이상한 값 · 차례를 정하는 장치(모으기 · 시계가 어긋나도 · 두 번 돌지 않기) · 확장의 배선. 새로 쓰는 시험은 기능 하나에 여덟 개 이하.
 * ※ out/ 은 npm test 의 tsc 단계 산출물.
 */
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const B = require(path.join(ROOT, "out", "tick-budget.js"));
const extSrc = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

console.log("[1] 다음 자동 계산을 시작해도 되는 때");
ok(B.nextAutoTickAt(1000, 0) === 1000 && B.nextAutoTickAt(0, 0) === 0, "앞의 계산이 걸린 시간이 없으면 미루지 않음(처음 켜졌을 때 포함)");
ok(B.nextAutoTickAt(100000, 2000) === 118000 && B.nextAutoTickAt(100000, 300) === 102700, "★★2초 걸렸으면 18초 뒤 · 0.3초 걸렸으면 2.7초 뒤 — 붙잡는 시간이 전체의 10%를 넘지 않게(가벼워지면 간격도 스스로 줄어든다)");
ok(B.nextAutoTickAt(100000, 60000) === 100000 + B.AUTO_TICK_MAX_GAP_MS && B.AUTO_TICK_MAX_GAP_MS === 300000, "아무리 무거워도 5분보다 오래 미루지는 않음");
ok(B.autoTickWaitMs(105000, 100000, 2000) === 13000 && B.autoTickWaitMs(118000, 100000, 2000) === 0 && B.autoTickWaitMs(200000, 100000, 2000) === 0 && B.autoTickWaitMs(1000, 0, 0) === 0, "★지금 얼마나 더 기다려야 하는가: 2초 걸린 계산이 끝나고 5초 지났으면 13초 더 · 18초가 지났으면 바로");
ok(B.autoTickWaitMs(100000 - 3600000, 100000, 2000) === B.AUTO_TICK_MAX_GAP_MS, "★PC 의 시계가 한 시간 뒤로 돌아가도 기다림은 상한(5분)을 넘지 않음 — 갱신이 그 차이만큼 멈춰 있지 않는다");
ok(B.nextAutoTickAt(100000, -5) === 100000 && B.nextAutoTickAt(100000, NaN) === 100000 && B.nextAutoTickAt(NaN, 2000) === 18000 && B.nextAutoTickAt(100000, 1000, 0) === 109000 && B.nextAutoTickAt(100000, 1000, 2) === 109000, "이상한 값(음수 · 숫자가 아님 · 범위 밖의 몫)은 미루지 않거나 기본 몫으로 셈");

console.log("[2] 차례를 정하는 장치(createAutoTicker) — 시계와 타이머를 가짜로 넣어 그대로 돌린다");
// 가짜: mono = 타이머가 따르는 시간(실제 타이머는 PC 의 시각 조정과 무관하게 정해진 만큼 뒤에 울린다) · offset = 장치가 읽는 시계에만 얹는 어긋남(시각 조정을 흉내)
const mk = (costs) => {
  let mono = 0, offset = 0, ci = 0, onRun = null;
  const timers = [], runs = [];
  const deps = {
    now: () => mono + offset,
    setTimer: (fn, ms) => { const h = { fn, at: mono + ms, live: true }; timers.push(h); return h; },
    clearTimer: (h) => { if (h) h.live = false; },
    run: () => { runs.push(mono); if (onRun) onRun(); mono += costs[Math.min(ci++, costs.length - 1)]; },
  };
  // T 까지 시간을 보낸다 — 그 사이에 울릴 타이머를 울릴 차례대로 울린다
  const to = (T) => { for (;;) { const due = timers.filter((h) => h.live && h.at <= T).sort((x, y) => x.at - y.at)[0]; if (!due) break; due.live = false; if (due.at > mono) mono = due.at; due.fn(); } if (T > mono) mono = T; };
  return { deps, runs, to, live: () => timers.filter((h) => h.live).length, shift: (ms) => { offset += ms; }, block: (ms) => { mono += ms; }, onRun: (f) => { onRun = f; } };
};
const J = (x) => JSON.stringify(x);
{
  const a1 = mk([2000]); const t1 = B.createAutoTicker(a1.deps); t1.start(); a1.to(56000);
  const a2 = mk([300]); const t2 = B.createAutoTicker(a2.deps); t2.start(); a2.to(31000);
  ok(J(a1.runs) === "[15000,35000,55000]" && J(a2.runs) === "[15000,30300]" && B.AUTO_TICK_POLL_MS === 15000 && B.AUTO_TICK_SETTLE_MS === 800, "★★바깥의 청이 없어도 마지막 갱신 뒤 15초에 한 번 돌되, 앞의 갱신이 2초 걸렸으면 그 끝에서 18초 뒤에야 돎(20초 간격) · 0.3초로 가벼우면 15초 그대로");
  // 청은 0.8초 모은 뒤에 돈다 · 기다리는 동안 들어온 청 셋은 한 번으로
  const b1 = mk([2000]); const tb = B.createAutoTicker(b1.deps); tb.request(); b1.to(3000); tb.request(); b1.to(5000); tb.request(); b1.to(9000); tb.request(); const waiting = b1.live(); b1.to(20799);
  const before = b1.runs.length; b1.to(20800);
  ok(before === 1 && waiting === 3 && J(b1.runs) === "[800,20800]" && b1.live() === 1, "★★처음의 청은 0.8초 모은 뒤 바로 돌고, 기다리는 동안 들어온 청 셋은 한 번으로 모임 — 타이머는 모으기 · 기다림 · 주기 하나씩뿐이고, 돈 뒤에는 주기 타이머 하나만 남음");
  const p1 = mk([2000]); const tp = B.createAutoTicker(p1.deps); tp.start(); p1.to(15000); p1.to(20000); tp.request(); p1.to(40000);
  const g1 = mk([60000]); const tg = B.createAutoTicker(g1.deps); tg.request(); g1.to(60800); tg.request(); g1.to(360799); const g0 = g1.runs.length; g1.to(360800);
  ok(J(p1.runs) === "[15000,35000]" && g0 === 1 && J(g1.runs) === "[800,360800]", "기다리는 갱신이 있는 동안 주기가 울려도 한 번만 돎(주기는 그 갱신이 끝난 때부터 다시 잰다) · 아무리 무거워도(한 번에 60초) 다음 갱신은 5분 뒤보다 늦지 않음");
  // 1회차의 배치: 첫 계산 1.55초 · 18초에 청 · 29.5초부터 다른 일이 2.1초 동안 자리를 붙잡아 미뤄 둔 갱신(30.5초)과 주기(31.55초)가 함께 밀림 · 그 뒤 변화 없음 · 다음 계산은 0.25초
  const c1 = mk([1550, 250]); const tc = B.createAutoTicker(c1.deps); tc.start(); c1.to(15000); c1.to(18000); tc.request(); c1.to(29500); c1.block(2100); c1.to(31600); c1.to(46000);
  const mid = J(c1.runs); c1.to(46850);
  ok(mid === "[15000,31600]" && J(c1.runs) === "[15000,31600,46850]", "★★한 번의 갱신이 그때까지의 청과 주기를 함께 반영함 — 미뤄 둔 갱신과 주기가 한꺼번에 밀려 있어도 한 번만 돌고, 새 변화 없이 곧바로 한 번 더 돌지 않음(구현 검증 1회차: 남은 예약이 살아 있어 2.5초 뒤에 또 계산했다) · 다음은 그 갱신 뒤 15초");
  // PC 의 시각이 10분 뒤로 바뀜: 기다리는 도중에 바뀌어도 · 바뀐 뒤에 청이 들어와도
  const e1 = mk([2000]); const te = B.createAutoTicker(e1.deps); te.request(); e1.to(3000); te.request(); e1.to(5000); e1.shift(-600000); e1.to(20800);
  const e2 = mk([2000]); const tf = B.createAutoTicker(e2.deps); tf.request(); e2.to(3000); e2.shift(-600000); tf.request(); e2.to(303799); const notYet = e2.runs.length; e2.to(303800);
  ok(J(e1.runs) === "[800,20800]" && notYet === 1 && J(e2.runs) === "[800,303800]" && !/Date\.now/.test(fs.readFileSync(path.join(ROOT, "src", "tick-budget.ts"), "utf8")), "★★읽는 시계가 10분 뒤로 어긋나도 기다림이 쌓이지 않음 — 기다리는 도중에 어긋나면 정해 둔 때에 그대로 돌고, 어긋난 뒤의 청도 한 번의 기다림(상한 5분) 뒤에 돎(구현 검증 1회차: 울릴 때마다 다시 따져 618초를 기다렸다) · 이 파일은 PC 의 벽시계를 읽지 않음");
  // 급한 청(사용자가 방금 한 일): 기다리는 갱신이 있어도 0.8초 뒤에 바로 돌고 기다리던 예약을 거둔다 · 2회차의 배치(한 번의 모델 변경이 급한 청 → 보통의 청 → 급한 청으로 잇달아 들어옴)는 한 번만 돈다
  const k1 = mk([2000]); const tk = B.createAutoTicker(k1.deps); tk.request(); k1.to(3000); tk.request(); k1.to(4000); tk.request(true); k1.to(5000); const afterUrgent = J(k1.runs); k1.to(21000); const noExtra = J(k1.runs); k1.to(24800);
  const d1 = mk([2000]); const td = B.createAutoTicker(d1.deps); d1.to(1000); td.request(true); d1.to(1010); td.request(); d1.to(1500); td.request(true); d1.to(19000); const once = J(d1.runs); d1.to(22300);
  // 3회차의 배치: 기다리던 갱신(22.1초)이 새 모델을 반영한 직후(24.1초) 같은 선택을 뒤늦게 알아본 청이 들어옴 — 급한 청이 아니라 보통의 청으로 넣으면(확장의 unseenSinceRun 이 가린다) 몫을 따라 돈다: 앞의 갱신이 2초로 무거운 이 배치에서는 쉬는 동안 주기와 합쳐져, 청이 없었을 때와 같은 때(42.1초)에 한 번만 돈다
  const m1 = mk([2030, 2000]); const tm = B.createAutoTicker(m1.deps); tm.start(); m1.to(1000); tm.request(); m1.to(22000); tm.request(true); m1.to(22010); tm.request(); m1.to(24100); const twice = J(m1.runs); tm.request(false); m1.to(42099); const stillTwice = J(m1.runs); m1.to(42100);
  const m0 = mk([2030, 2000]); const tn = B.createAutoTicker(m0.deps); tn.start(); m0.to(1000); tn.request(); m0.to(22000); tn.request(true); m0.to(22010); tn.request(); m0.to(42100);
  ok(afterUrgent === "[800,4800]" && noExtra === "[800,4800]" && J(k1.runs) === "[800,4800,24800]" && once === "[2300]" && J(d1.runs) === "[2300,22300]" && twice === "[1800,22100]" && stillTwice === "[1800,22100]" && J(m1.runs) === "[1800,22100,42100]" && J(m0.runs) === J(m1.runs), "★★급한 청은 몫을 따지지 않고 0.8초 뒤에 돌며 기다리던 예약을 거둠 · 급한 청과 보통의 청이 잇달아 들어와도 같은 0.8초 모으기로 합쳐 한 번만 돎 — 마지막 청에서 0.8초 뒤(구현 검증 2회차: 모으는 타이머가 둘이라 한 번의 모델 변경에 2초짜리 계산이 연달아 두 번 돌았다) · 그 뒤의 스스로 도는 갱신은 그 갱신만큼 쉼 · 갱신이 이미 반영한 선택을 뒤늦게 알아본 청은 보통의 청으로 들어와 몫을 따름 — 앞의 갱신이 2초로 무거운 이 배치에서는 주기와 합쳐져 청이 없었을 때와 같은 때에 한 번만 돎(구현 검증 3회차: 급한 청으로 넣어 같은 모델로 2초짜리 계산을 한 번 더 했다)");
  const h1 = mk([2000]); const th = B.createAutoTicker(h1.deps); th.start(); th.request(); h1.to(1000); th.request(); th.dispose(); th.request(); th.request(true); h1.to(1000000);
  ok(J(h1.runs) === "[800]" && h1.live() === 0, "꺼지면 모으던 청 · 기다리던 갱신 · 주기를 모두 거두고 더 돌지 않음");
  const i1 = mk([2000]); const ti = B.createAutoTicker(i1.deps); let asked = false; i1.onRun(() => { if (!asked) { asked = true; ti.request(); } }); ti.request(); i1.to(900); const during = i1.runs.length; i1.to(30000);
  ok(during === 1 && J(i1.runs) === "[800,20800]", "갱신이 도는 도중에 들어온 청은 그 갱신 안에서 다시 돌지 않고, 끝난 뒤의 새 청으로 쳐서 몫만큼 쉰 다음 한 번 돎");
}

console.log("[3] 확장의 배선");
{
  const a = extSrc.indexOf("const autoTicker = createAutoTicker({"), b = extSrc.indexOf("autoTicker.start();");
  const body = a >= 0 && b > a ? extSrc.slice(a, b + 30) : "";
  ok(/now: \(\) => performance\.now\(\),/.test(body) && /run: \(\) => \{[\s\S]{0,1300}?try \{ render\(\); \} catch \(e\) \{ console\.warn\("codex-bridge: status render failed", e\); \}\s+dashboard\.post\(\);/.test(body) && /const scheduleRender = \(\) => autoTicker\.request\(\);/.test(body) && /const scheduleRenderNow = \(\) => autoTicker\.request\(unseenSinceRun\(ccUserWroteSinceRun, claudeSettingsMtime\(\), settingsMtimeAtRun\)\);/.test(body) && /run: \(\) => \{[\s\S]{0,400}?ccUserWroteSinceRun = false;\s+settingsMtimeAtRun = claudeSettingsMtime\(\);/.test(body) && !/setInterval\(autoTick/.test(extSrc) && !/setTimeout\(autoTicker/.test(extSrc) && !/let debounce/.test(extSrc) && /import \{ performance \} from "perf_hooks";/.test(extSrc), "★★폴더 변화 · 주기 · 사용자가 방금 한 일이 모두 같은 장치로 돌고(확장에는 모으는 타이머를 따로 두지 않는다), 걸린 시간은 PC 의 시각 조정에 영향받지 않는 시계로 잼 · 갱신의 두 일(상태바 · 대시보드)은 종전처럼 한쪽이 실패해도 다른 쪽을 막지 않음");
  ok(/dashboard\.onChange = render;/.test(extSrc) && !/dashboard\.onChange = autoTicker/.test(extSrc) && (extSrc.match(/autoTicker\.dispose\(\)/g) || []).length === 2 && /ccTokOnReady = scheduleRender;/.test(extSrc) && /if \(maybeAttributeSettingsChange\(\)\) scheduleRenderNow\(\);/.test(extSrc) && /if \(maybePinClaudeChoice\(\)\) scheduleRenderNow\(\);/.test(extSrc) && /if \(tickCcChange\(\)\) scheduleRenderNow\(\);/.test(extSrc) && /if \(mine\) scheduleRenderNow\(\); else scheduleRender\(\);/.test(extSrc) && (extSrc.match(/scheduleRenderNow\(\)/g) || []).length === 4 && (extSrc.match(/ccUserWroteSinceRun = true;/g) || []).length === 5 && B.unseenSinceRun(true, 5, 5) === true && B.unseenSinceRun(false, 5, 5) === false && B.unseenSinceRun(false, 6, 5) === true && B.unseenSinceRun(false, NaN, NaN) === true && B.unseenSinceRun(false, 5, NaN) === true, "사용자가 화면에서 직접 누른 일은 이 장치를 거치지 않고 바로 반영 · 급한 청을 넣는 자리는 이 창에서 Claude 의 모델 · 생각 강도가 방금 바뀐 네 곳뿐이고(창 기록 줄로 알아챈 것 하나가 더해짐 — D-2026-12-21-cc-change-notice), 급하게 도는 것은 마지막으로 스스로 돈 갱신이 아직 보지 못한 것이 있을 때뿐(그 뒤에 이 창이 선택을 기록함 — 기록하는 다섯 자리가 표시를 세운다 · 설정 파일이 그 뒤에 바뀜 · 견줄 수 없음) · 꺼질 때 장치를 거둠 · 토큰 합계가 도착하면 스스로 도는 갱신의 길로 화면에 반영");
}
console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
