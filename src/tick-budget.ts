/*
 * 스스로 조절 — 자동으로 다시 계산하는 일(15초 주기 · 폴더 변화)이 확장들이 함께 쓰는 한 줄 서기를 차지하는 몫에 상한을 둔다. 결정 D-2026-12-12-exthost-freeze.
 *
 * VS Code 는 모든 확장을 한 곳(확장 실행 쪽)에서 한 줄로 돌린다. 이 확장의 계산이 그 자리를 붙잡는 동안에는 Claude Code 를 포함한 다른 확장이 모두 기다린다.
 * 계산 한 번의 값은 쌓인 기록의 양에 따라 커진다(2026-12-12 실측: 한 번에 2.0 ~ 2.7초 · 15초마다 + 폴더가 바뀔 때마다). 값이 커지면 그만큼 덜 자주 돌게 해서,
 * 기록이 얼마나 쌓이든 이 확장이 붙잡는 시간이 전체의 정해진 몫(SHARE)을 넘지 않게 한다. 계산이 가벼워지면 간격은 스스로 다시 줄어든다.
 * 사용자가 화면에서 직접 누른 일은 이 조절을 거치지 않는다(바로 반영한다) — 조절하는 것은 스스로 도는 갱신뿐이다.
 */
export const AUTO_TICK_SHARE = 0.1;                 // 스스로 도는 갱신이 한 줄 서기를 차지해도 되는 몫(10%)
export const AUTO_TICK_MAX_GAP_MS = 5 * 60 * 1000;  // 아무리 무거워도 이보다 오래 미루지는 않는다(5분)

// 앞의 계산이 lastEndAt 에 끝났고 lastCostMs 만큼 걸렸을 때, 다음 자동 계산을 시작해도 되는 가장 이른 시각.
// 걸린 시간이 0 이면 바로(= lastEndAt). 값이 이상하면(음수 · 숫자가 아님) 미루지 않는다.
export function nextAutoTickAt(lastEndAt: number, lastCostMs: number, share = AUTO_TICK_SHARE, maxGapMs = AUTO_TICK_MAX_GAP_MS): number {
  const end = Number.isFinite(lastEndAt) && lastEndAt > 0 ? lastEndAt : 0;
  const cost = Number.isFinite(lastCostMs) && lastCostMs > 0 ? lastCostMs : 0;
  const s = Number.isFinite(share) && share > 0 && share < 1 ? share : AUTO_TICK_SHARE;
  const gap = Math.min(Math.max(0, maxGapMs), Math.round((cost * (1 - s)) / s));
  return end + gap;
}

// 지금(now) 자동 계산을 시작하려면 얼마나 더 기다려야 하는가(ms) — 0 이면 바로 시작해도 된다. 기다림은 상한(maxGapMs)을 넘지 않는다:
// PC 의 시계가 뒤로 돌아가 '앞의 계산이 끝난 때'가 지금보다 한참 뒤로 보여도, 갱신이 그 차이만큼 멈춰 있지 않게 한다.
export function autoTickWaitMs(now: number, lastEndAt: number, lastCostMs: number, share = AUTO_TICK_SHARE, maxGapMs = AUTO_TICK_MAX_GAP_MS): number {
  const wait = nextAutoTickAt(lastEndAt, lastCostMs, share, maxGapMs) - now;
  if (!(wait > 0)) return 0;
  return Math.min(Math.max(0, maxGapMs), Math.round(wait));
}

// ── 스스로 도는 갱신의 차례를 정하는 장치(시계와 타이머를 받아 쓴다 — 시험이 그대로 부른다) ──
// 갱신을 청하는 길은 셋이고, 타이머도 그 셋뿐이다(모두 이 장치 안에 있다 — 확장에는 따로 타이머를 두지 않는다):
//  · 청(request): 폴더 변화 같은 바깥의 청. 잇달아 오는 청을 settleMs(0.8초) 동안 모은다(마지막 청에서 0.8초 뒤에 한 번 — 모으는 타이머는 하나).
//    모으기가 끝나면 몫을 따져 돌거나 기다린다. 모은 청 가운데 급한 청(request(true) — 사용자가 방금 한 일)이 하나라도 있으면 몫을 따지지 않고 그 한 번을 바로 돈다.
//    (구현 검증 2회차: 급한 청에 모으는 타이머를 따로 둬서, 한 번의 모델 변경에 보통의 청과 급한 청이 따로 남아 연달아 두 번 계산했다 — 모으기를 한곳으로 합쳤다.)
//  · 기다림: 앞의 갱신이 걸린 시간에 따라 기다림을 정하고(autoTickWaitMs), 기다리는 동안 들어온 보통의 청과 주기는 그 한 번이 함께 반영한다(기다리는 타이머는 하나).
//    기다림은 한 번만 정하고, 그 기다림이 끝나면 다시 따지지 않고 바로 돈다(1회차: 타이머가 울릴 때마다 다시 따져서, PC 시계가 뒤로 바뀌면 기다림이 거듭 쌓여 5분 상한을 넘었다).
//  · 주기: 마지막으로 돈 갱신 뒤 pollMs(15초)가 지나면 바깥의 청이 없어도 한 번(start 로 켠다 — '15초마다'가 아니라 '마지막 갱신 뒤 15초').
// 갱신이 시작되면(어느 길로 돌든) 모으던 청과 기다리던 갱신을 함께 거두고 주기를 그 갱신이 끝난 때부터 다시 잰다 — 한 번의 갱신이 그때까지의 청과 주기를 모두 반영한다
// (1회차: 주기가 먼저 돌아도 남은 예약이 살아 있어 새 변화 없이 한 번 더 계산했다). 갱신이 시작된 뒤에 생긴 변화는 새 청으로 다시 들어온다.
// 시계(now)로는 PC 의 시각 조정에 영향받지 않는 단조 시계를 받는다(확장은 performance.now 를 넘긴다 — 이 파일은 벽시계를 읽지 않는다).
// 갱신이 도는 도중에 들어온 청은 그 갱신 안에서 다시 돌지 않고, 끝난 뒤의 새 청으로 친다(다시 0.8초 모은다).
export const AUTO_TICK_POLL_MS = 15000;  // 마지막 갱신 뒤, 바깥의 청이 없어도 다시 한 번 도는 간격
export const AUTO_TICK_SETTLE_MS = 800;  // 잇달아 오는 청을 모으는 시간
export interface AutoTickerDeps {
  now: () => number;                                   // 단조 시계(ms)
  run: () => void;                                     // 실제 갱신
  setTimer: (fn: () => void, ms: number) => unknown;   // 타이머를 걸고 손잡이를 돌려준다
  clearTimer: (handle: unknown) => void;
  pollMs?: number;
  settleMs?: number;
  share?: number;
  maxGapMs?: number;
}
export interface AutoTicker { request: (urgent?: boolean) => void; start: () => void; dispose: () => void; }
export function createAutoTicker(d: AutoTickerDeps): AutoTicker {
  const pollMs = typeof d.pollMs === "number" && Number.isFinite(d.pollMs) && d.pollMs > 0 ? d.pollMs : AUTO_TICK_POLL_MS;
  const settleMs = typeof d.settleMs === "number" && Number.isFinite(d.settleMs) && d.settleMs >= 0 ? d.settleMs : AUTO_TICK_SETTLE_MS;
  let lastEnd = 0, lastCost = 0;
  let ran = false, running = false, disposed = false;
  let askedWhileRunning = false, urgentWhileRunning = false;
  let settleTimer: unknown = null; // 모으는 중인 청(하나)
  let settleUrgent = false;        // 모으는 청 가운데 급한 청이 있었는가
  let waitTimer: unknown = null;   // 몫 때문에 미룬 갱신(하나)
  let pollTimer: unknown = null;   // 마지막 갱신 뒤의 주기(하나)
  const armPoll = (): void => {
    if (pollTimer !== null) d.clearTimer(pollTimer);
    pollTimer = d.setTimer(() => { pollTimer = null; due(); }, pollMs);
  };
  const runNow = (): void => {
    // 이번 갱신이 그때까지의 청을 모두 반영한다 — 모으던 청과 기다리던 갱신을 함께 거둔다
    if (settleTimer !== null) { d.clearTimer(settleTimer); settleTimer = null; }
    settleUrgent = false;
    if (waitTimer !== null) { d.clearTimer(waitTimer); waitTimer = null; }
    running = true;
    const t0 = d.now();
    try { d.run(); }
    finally {
      const t1 = d.now();
      lastEnd = t1; lastCost = Math.max(0, t1 - t0); ran = true; running = false;
      if (!disposed) armPoll();
      if (askedWhileRunning) { const u = urgentWhileRunning; askedWhileRunning = false; urgentWhileRunning = false; request(u); }
    }
  };
  // 몫을 따져 돌거나 기다린다 — 주기와, 모으기가 끝난 보통의 청이 탄다
  function due(): void {
    if (disposed || running || waitTimer !== null) return; // 이미 기다리는 갱신이 있으면 그 한 번이 함께 반영한다
    const wait = ran ? autoTickWaitMs(d.now(), lastEnd, lastCost, d.share, d.maxGapMs) : 0;
    if (wait > 0) { waitTimer = d.setTimer(() => { waitTimer = null; if (!disposed) runNow(); }, wait); return; }
    runNow();
  }
  function request(urgent = false): void {
    if (disposed) return;
    if (running) { askedWhileRunning = true; if (urgent) urgentWhileRunning = true; return; }
    if (urgent) settleUrgent = true;
    if (settleTimer !== null) d.clearTimer(settleTimer);
    settleTimer = d.setTimer(() => {
      settleTimer = null;
      const u = settleUrgent; settleUrgent = false;
      if (disposed) return;
      if (u) runNow(); else due();
    }, settleMs);
  }
  return {
    request,
    start: () => { if (!disposed && pollTimer === null) armPoll(); },
    dispose: () => {
      disposed = true;
      if (settleTimer !== null) { d.clearTimer(settleTimer); settleTimer = null; }
      if (waitTimer !== null) { d.clearTimer(waitTimer); waitTimer = null; }
      if (pollTimer !== null) { d.clearTimer(pollTimer); pollTimer = null; }
    },
  };
}

// 사용자가 방금 한 일을 급하게(몫을 따지지 않고) 반영할 까닭이 있는가 — 마지막으로 스스로 돈 갱신이 '아직 보지 못한 것'이 있을 때에만 그렇다:
//  · 그 갱신이 시작된 뒤에 이 창이 사용자의 선택을 기록했다(wroteSinceRun), 또는
//  · Claude 설정 파일의 고친 시각이 그 갱신이 시작될 때와 다르다(읽지 못해 견줄 수 없는 것도 다르다고 본다 — 모르는 것을 '이미 봤다'로 치지 않는다).
// 둘 다 아니면 그 갱신이 이미 반영한 선택을 다시 알아본 것이다 — 급한 청이 아니라 보통의 청으로 넣는다. 보통의 청은 몫을 따라 돈다: 앞의 갱신이 무거웠으면(2초대) 그만큼 쉬는 동안 다음 주기와
// 합쳐져 그 청이 없었을 때와 같은 때에 한 번 돌고, 앞의 갱신이 가벼웠으면(0.3초) 그 몫만큼(2.7초) 쉰 뒤에 한 번 더 돈다 — 어느 쪽이든 몫 10%를 넘지 않고, 급하게 연달아 돌지 않는다.
// (구현 검증 3회차: 기다리던 갱신이 새 모델을 반영한 직후, 고정 여부를 살피는 쪽이 같은 선택을 뒤늦게 알아보고 아무것도 기록하지 않은 채 급한 갱신을 다시 청해 2초짜리 계산이 한 번 더 돌았다.)
export function unseenSinceRun(wroteSinceRun: boolean, settingsMtimeNow: number, settingsMtimeAtRun: number): boolean {
  return !!wroteSinceRun || !(settingsMtimeNow === settingsMtimeAtRun);
}
