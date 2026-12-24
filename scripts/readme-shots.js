// 소개글(README) 그림 만들기 — 빌드된 확장을 그대로 띄운 진짜 대시보드 화면을 한글 · 영문으로 찍는다(scripts/ui-preview.js).
// 자료는 모두 지어낸 견본(프로젝트 my-shop)이다. 실제 프로젝트 이름 · 대화 · PC 경로가 들어가지 않도록 경로가 보이는 칸은 견본 경로로 바꾼다.
// 사용: npx tsc -p . && node scripts/readme-shots.js            → docs/dashboard.png · docs/readme-*.png 와 영문판(.en.png)
//       node scripts/readme-shots.js --only verify --lang en    → 하나만
//       --dir <폴더> 를 주면 docs 대신 그 폴더에 만든다.
// 구조 그림(docs/architecture · architecture.en 의 .svg 와 .png)도 여기서 함께 만든다(--only architecture · 글은 scripts/readme-architecture.js).
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const { architectureSvg } = require("./readme-architecture.js");
const EDGE = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const args = {}; for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const DOCS = args.dir ? path.resolve(args.dir) : path.join(__dirname, "..", "docs");
const NOW = Date.now(), MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const MODEL = "gpt-6.3-astra", EFFORT = "xhigh", SAMPLE_WS = "C:\\work\\my-shop";
const camp = (n, start) => "cl:00000000-0000-4000-8000-" + String(n).padStart(12, "0") + ":" + iso(start);

// ── 검증 장부 견본(28일) — 통계 화면의 숫자는 이 줄들로 확장이 직접 계산한다 ──
function verdictLedger() {
  const rows = []; let n = 0;
  const add = (ts, c, round, verdict, dur, tok) => rows.push({ ts: iso(ts), workspace: "{{WS}}", outcome: "accepted", profile: "core", mode: "always", campaignId: c, budgetTracked: true, untrackedReason: "", verifyRound: round, budget: 3, durationMs: dur, codexSession: "00000000-0000-7000-8000-000000000001", verdict, machineEffective: verdict, model: MODEL, effort: EFFORT, codexTokens: { input: tok, cachedInput: Math.round(tok * 0.8), output: Math.round(tok * 0.03), reasoning: 40, total: Math.round(tok * 1.03) } });
  // 하루에 지시 몇 개 · 지시마다 판정 흐름(고정 목록 — 찍을 때마다 같은 그림)
  const flows = [["pass"], ["fail", "pass"], ["pass-notes"], ["pass"], ["fail", "fail", "pass"], ["pass"], ["inconclusive", "pass"], ["pass-notes"], ["fail", "pass"], ["pass"], ["pass"]];
  const perDay = [3, 4, 2, 0, 3, 5, 4, 2, 3, 0, 1, 4, 5, 3, 3, 2, 0, 1, 4, 4, 3, 2, 3, 0, 0, 3, 2, 3];
  const base = new Date(NOW - DAY); base.setHours(0, 0, 0, 0);
  perDay.forEach((cnt, d) => {
    for (let i = 0; i < cnt; i++) {
      const start = base.getTime() - d * DAY + (10 + ((i * 3 + d) % 11)) * HOUR + (i * 17 % 50) * MIN;
      if (start > NOW - 3 * HOUR) continue;
      const c = camp(100 + n, start), f = flows[n % flows.length]; n++;
      f.forEach((v, r) => add(start + (r + 1) * 14 * MIN, c, r + 1, v, 70000 + (n * 13 % 9) * 11000, 52000 + (n * 7 % 11) * 4200));
    }
  });
  return rows.sort((a, b) => a.ts.localeCompare(b.ts)).map((r) => JSON.stringify(r)).join("\n") + "\n";
}

function fixtureFor(lang, extra) {
  const t = (ko, en) => (lang === "en" ? en : ko);
  const start = NOW - 26 * MIN, cur = camp(1, start), F = (tag, title, file, line, state) => ({ tag, title, file, line, state, note: "" });
  const empty = { status: "empty", verdict: null, outcome: "", findings: 0, blockers: 0, tagsUncertain: false, summary: "", items: [], itemsFrom: "none", listBroken: false, tech: "", answer: false, ts: null };
  const rounds = [
    Object.assign({}, empty, { no: 1, status: "done", verdict: "fail", findings: 2, blockers: 1, answer: true, itemsFrom: "answer", ts: NOW - 12 * MIN, tech: t("하네스 확인: 근거로 든 파일 줄 2곳이 실제 내용과 맞음", "Harness check: both cited file lines match the real content"),
      summary: t("쿠폰은 적용되지만, 같은 쿠폰을 두 번 누르면 할인이 두 번 들어갑니다. 결제 금액이 달라지므로 고쳐야 통과할 수 있습니다.", "The coupon applies, but pressing Apply twice discounts the order twice. It changes the amount charged, so it has to be fixed before this can pass."),
      items: [F("blocker", t("같은 쿠폰을 두 번 적용하면 할인이 겹칩니다", "Applying the same coupon twice stacks the discount"), "src/cart/discount.ts", 48, "fix-fact"),
        F("보완", t("만료된 쿠폰을 넣었을 때 까닭을 알려 주지 않습니다", "An expired coupon is rejected without saying why"), "src/ui/CouponField.tsx", 22, "fix-fact")] }),
    Object.assign({}, empty, { no: 2, status: "running" }), Object.assign({}, empty, { no: 3 }),
  ];
  const past = (n, ago, state, flow, extraP) => Object.assign({ campaignId: camp(n, NOW - ago), state, startedAt: NOW - ago, at: NOW - ago + 31 * MIN, used: flow.length, cap: 3, flow: flow.map((v, i) => ({ no: i + 1, verdict: v })), next: null, runRound: null, last: flow[flow.length - 1], lastRound: flow.length, reverified: false, open: false }, extraP || {});
  const lines = t(["확인하지 않은 것은 확인했다고 말하지 않기", "결제 금액을 바꾸는 코드는 시험을 함께 고치기"], ["Never say something is checked when it was not", "Code that changes the amount charged also updates its tests"]);
  const cx = t(["결제 흐름을 바꾸면 환불 화면까지 확인하기"], ["When the payment flow changes, check the refund screen too"]);
  const ago = (m) => iso(NOW - m * MIN);
  const state = {
    workspace: SAMPLE_WS, linkedId: "00000000-0000-7000-8000-000000000001", linkedSessionInfo: { id: "00000000-0000-7000-8000-000000000001", found: true, lastUsedTs: NOW - 12 * MIN }, verifierSource: "claude",
    linkedSnippet: t("my-shop 검증", "my-shop verification"), codexReady: true, onboardDismissed: true, integrity: [], modelCurrent: MODEL, effortCurrent: EFFORT,
    brainActual: { cc: t("Opus 5.6 · high · 방금", "Opus 5.6 · high · just now"), cx: t(MODEL + " · " + EFFORT + " · 12분 전", MODEL + " · " + EFFORT + " · 12 min ago"), scout: t("기본 정찰(Claude) · 14분 전", "Default scout (Claude) · 14 min ago") },
    ccProjectPin: { enabled: true, items: ["Opus 5.6 · high"], error: "", note: "" },
    live: { key: "codex-gen", label: t("Codex 검증 중", "Codex verifying"), round: 2 }, verifyTimeoutMin: 20,
    liveRounds: { campaignId: cur, startedAt: start, cap: 3, running: { round: 2, startedAt: NOW - 74000, state: "running", selected: 4 }, rounds, typicalMs: 118000, verifier: { model: MODEL, effort: EFFORT }, basis: { campaignId: cur, saidAt: start, used: 1, cap: 3 } },
    instr: { nowIsCurrent: true, working: true, cards: [],
      now: { campaignId: cur, state: "running", startedAt: start, at: NOW - 12 * MIN, used: 2, cap: 3, flow: [{ no: 1, verdict: "fail" }], next: null, runRound: 2, last: "fail", lastRound: 1, reverified: false, open: false },
      past: [past(2, 3 * HOUR, "pass", ["pass"]), past(3, 5 * HOUR, "pass", ["fail", "pass"]), past(4, 27 * HOUR, "pass", ["fail", "fail", "pass"])] },
    usedMemory: { ts: ago(13), omitted: false, selOver: null, couplings: 2, items: [{ path: "src/cart/discount.ts", note: t("할인 계산 — 결제 금액 · 환불 금액이 이 값을 씀", "discount math — used by checkout and refunds") }, { path: "src/pay/checkout.ts", note: t("결제 요청", "payment request") }, { path: "src/ui/CouponField.tsx", note: t("쿠폰 입력 칸", "coupon input") }] },
    codexTokens: { input: 1840000, cachedInput: 1510000, output: 61200, reasoning: 9100, total: 1901200 },
    claudeTokens: { input: 212000, output: 486000, cacheRead: 9120000, cacheCreate: 640000, total: 10458000, turns: 214 },
    projectStats: { "C:/work/my-shop": { count: 104, pass: 61, passNotes: 13, inconclusive: 6, fail: 24, unparsed: 0 }, "C:/work/shop-admin": { count: 47, pass: 30, passNotes: 6, inconclusive: 2, fail: 9, unparsed: 0 }, "C:/work/landing": { count: 12, pass: 10, passNotes: 1, inconclusive: 0, fail: 1, unparsed: 0 } },
    scope: { seeds: ["src/cart/discount.ts", "src/ui/CouponField.tsx"], suggestion: null, note: "", checkedAt: ago(1), logCount: 0 },
    scoutTarget: { repo: SAMPLE_WS, differs: false, invalid: false, configured: false, inherited: false, drift: null },
    scoutMapStale: 0, scoutMapStaleParts: { seed: 0, commits: 0, files: 0, total: 0 },
    scoutAuto: { consecutiveMiss: 0, lastDelivered: { ts: ago(14), arm: "self", highCount: 2 }, recent: [{ ts: ago(14), kind: "delivered", reason: null, highCount: 2, arm: "self" }, { ts: ago(196), kind: "delivered", reason: null, highCount: 1, arm: "self" }, { ts: ago(330), kind: "skip", reason: t("화면 글만 고침", "wording-only change"), highCount: null, arm: null }] },
    scoutMaps: { count: 6, items: [{ ts: ago(14), arm: "self", model: null, usageIn: null, usageOut: null }], latest: { arm: "self", ts: ago(14), truncated: false, seedFiles: ["src/cart/discount.ts", "src/ui/CouponField.tsx"],
      input: { diffChars: 8420, sentChars: 8420, cut: false, newWithBody: 1, machineShown: 9, machineTotal: 9, excluded: { binary: 0, checksum: 0, ignored: 0, toolCache: 0, harnessMap: 0, sensitive: 0 } }, judge: { listed: 9, confirmed: 3, dropped: 6, unjudged: 0, outOfList: 1 },
      text: t("[직접 영향 후보]\n- src/pay/checkout.ts — 할인된 금액을 결제 요청에 싣는다\n- src/pay/refund.ts — 환불 금액이 같은 할인 계산을 쓴다\n\n[반드시 확인할 동작]\n- 쿠폰을 두 번 적용했을 때의 금액\n- 쿠폰을 쓴 주문의 일부 환불", "[Direct impact candidates]\n- src/pay/checkout.ts — sends the discounted amount\n- src/pay/refund.ts — refunds use the same discount math\n\n[Must check]\n- the amount when a coupon is applied twice\n- partial refund of an order that used a coupon") } },
    scoutEffect: { samples: 18, tooFew: false, minSample: 5, avgMs: 96000, pointed: 64, outside: 41, insideUnknown: 0, uncertain: 0, e1: { num: 27, den: 58, outNum: 15, outDen: 37, inNum: 12, inDen: 21, unknown: 0, open: 1 }, e2: { num: 19, den: 31, uncertain: 0 }, e3: { num: 6, den: 14, knownUnknown: 0 }, backfill: false },
  };
  const merge = {
    enrich: { ws: SAMPLE_WS, selfAuto: true }, mapSetup: { consented: true, repo: SAMPLE_WS, ws: SAMPLE_WS },
    mapReadiness: { self: { ok: true, reason: "", routable: true } },
    mapCurrent: { source: "v2", reasonKey: null, health: { total: 142, degraded: 0, fresh: 131, stale: 9, unknown: 2, ratios: { fresh: 131 / 142, stale: 9 / 142, unknown: 2 / 142 } }, intent: { state: "ok", choicePending: 0, retryPending: 0, recoveryNeeded: false, investigations: 0 } },
    rulesFlow: { core: { st: "ok", count: { supportedEnv: 2, alwaysBlocker: 3, outOfScope: 3, judgingMethod: 0, total: 8 }, injectedChars: 1240 }, archive: { state: "ok", count: 12 } },
    backlog: { caution: 1, later: 1, backlog: 2 },
  };
  return Object.assign({
    contract: { harnessMode: "claude-codex", claude: lines, codex: cx, claudeChecklist: true, codexChecklist: true, verifyMode: "always", verifyProfile: "core", verifyBudget: 3, scoutMode: "on" },
    state, merge, bridgeFiles: { "stats/verdicts.jsonl": verdictLedger() },
  }, extra || {});
}

const SHOTS = [
  { key: "overview", tab: "overview", out: "dashboard", h: 860 },
  { key: "verify", tab: "verify", out: "readme-verify", h: 800 },
  { key: "setup", tab: "setup", out: "readme-setup", h: 860 },
  { key: "scout", tab: "scout", out: "readme-scout", h: 800 },
  { key: "stats", tab: "stats", out: "readme-stats", h: 900 },
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "readme-shots-"));
const langs = args.lang ? [args.lang] : ["ko", "en"];
let bad = 0;
for (const lang of langs) {
  const suffix = lang === "en" ? ".en" : "";
  for (const s of SHOTS) {
    if (args.only && args.only !== s.key) continue;
    const fx = path.join(tmp, s.key + suffix + ".json"), shot = path.join(tmp, s.out + suffix + ".png");
    fs.writeFileSync(fx, JSON.stringify(fixtureFor(lang)));
    const r = spawnSync(process.execPath, [path.join(__dirname, "ui-preview.js"), "--tab", s.tab, "--lang", lang, "--ws", "my-shop", "--w", "1280", "--h", String(s.h), "--scale", "1.5", "--fixture", fx, "--out", shot], { encoding: "utf8", timeout: 180000 });
    const line = (r.stdout || "").trim().split(/\r?\n/).pop() || "";
    if (!/errs=0 /.test(line) || !fs.existsSync(shot)) { bad++; console.error("못 찍음:", s.key, lang, line, (r.stderr || "").slice(0, 300)); continue; }
    fs.copyFileSync(shot, path.join(DOCS, s.out + suffix + ".png"));
    console.log("docs/" + s.out + suffix + ".png", fs.statSync(shot).size, line.slice(0, 90));
  }
  if (!args.only || args.only === "architecture") {
    const svg = path.join(DOCS, "architecture" + suffix + ".svg"), out = path.join(DOCS, "architecture" + suffix + ".png");
    const body = architectureSvg(lang), m = /viewBox="0 0 (\d+) (\d+)"/.exec(body);
    fs.writeFileSync(svg, body);
    const page = path.join(tmp, "arch" + suffix + ".html"), shot = path.join(tmp, "arch" + suffix + ".png");
    fs.writeFileSync(page, `<!DOCTYPE html><meta charset="utf-8"><style>html,body{margin:0}svg{display:block}body{background:#1b1b1b}</style>` + body);
    spawnSync(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1.5", `--window-size=${m[1]},${m[2]}`, `--user-data-dir=${path.join(tmp, "prof")}`, `--screenshot=${shot}`, "file:///" + page.replace(/\\/g, "/")], { timeout: 60000 });
    if (!fs.existsSync(shot)) { bad++; console.error("못 찍음: architecture", lang); continue; }
    fs.copyFileSync(shot, out); console.log("docs/" + path.basename(out), fs.statSync(out).size);
  }
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
process.exit(bad ? 1 : 0);
