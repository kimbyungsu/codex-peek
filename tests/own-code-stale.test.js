"use strict";
/*
 * 설치 뒤 옛 코드로 도는 창 알아채기(src/own-code-stale.ts · src/own-code-load-mark.ts) — 결정 D-2026-12-14-own-code-stale · 사용자 결정 2026-12-13(알림과 단추만).
 * 보는 것: 대상 파일 고르기 · 켜질 때 기준 뜨기(읽힌 순간의 지문 · 디스크는 읽지 않음) · 한 차례 판정(문 · 가라앉음 · 내용 견줌 · 못 읽으면 다시 봄) · 판 올림 설치 · 알림과 띠 글 ·
 *          확장에 이어 붙은 모습(첫 import · 읽힌 순간의 지문 기록과 끄기 · 켜질 때 맨 먼저 · 정기 처리 · 알림 단추 · 기존 장치를 건드리지 않음 · 대시보드 띠)과
 *          설치기의 진짜 덮어 넣기로 끝까지 · 화면에 닿는 판단(알림 횟수 · 대기 중 띠 유지 · 설치 기록 다시 읽기) ·
 *          사용자 결정 2026-12-14(설치 도중 브릿지 알림을 미뤄 알림 하나로 · 다시 불러올 때까지 상태 표시줄 표시).
 * ※ out/ 은 npm run compile 산출물. 새로 쓴 시험이라 함수당 8개 이하 · 고정된 입력으로 한 번씩(조합 · 무작위 고장 주입 없음 — 잠깐 못 읽는 경우는 검증 지적의 재현 입력만).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const S = require(path.join(ROOT, "out", "own-code-stale.js"));
const { whenText } = require(path.join(ROOT, "out", "install-half.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

// 가짜 파일 판독 — 값: { ino, mtimeMs, size, sha } | "missing" | "unreadable" · 부른 수를 센다
function fakeIo(files) {
  const calls = { stat: 0, sha1: 0, order: [] };
  const io = {
    stat: (p) => { calls.stat++; calls.order.push(p); const f = files.get(p); if (!f || f === "missing") return { kind: "missing" }; if (f === "unreadable") return { kind: "unreadable" }; return { kind: "file", ino: f.ino, mtimeMs: f.mtimeMs, size: f.size }; },
    sha1: (p) => { calls.sha1++; const f = files.get(p); return f && typeof f === "object" && f.sha ? f.sha : null; },
  };
  return { io, calls, files };
}
const PKG = "R/package.json";
const LOAD_AT = 2000; // 읽기 시작한 때(가짜 파일의 처음 고친 시각 1000 보다 뒤)
const LOADED = (rel) => ({ "out/a.js": "A1", "out/b.js": "B1", "out/extension.js": "E1" })[rel] || null; // 읽힌 순간의 지문
const LIST = [{ key: "R/out/a.js", rel: "out/a.js" }, { key: "R/out/b.js", rel: "out/b.js" }, { key: "R/out/extension.js", rel: "out/extension.js" }];
const mkFiles = () => new Map([
  ["R/out/a.js", { ino: 1, mtimeMs: 1000, size: 10, sha: "A1" }],
  ["R/out/b.js", { ino: 2, mtimeMs: 1000, size: 10, sha: "B1" }],
  ["R/out/extension.js", { ino: 3, mtimeMs: 1000, size: 10, sha: "E1" }],
  [PKG, { ino: 4, mtimeMs: 1000, size: 5, sha: "P1" }],
]);
function setup() {
  const F = fakeIo(mkFiles());
  const snap = S.takeOwnCodeSnapshot(LIST, PKG, F.io, LOADED, LOAD_AT);
  const watch = S.initOwnCodeWatch(snap);
  F.calls.stat = 0; F.calls.sha1 = 0; F.calls.order = [];
  return { F, snap, watch };
}
// 설치 흉내 — 설치기처럼 모든 파일을 새 지문(새 파일 번호 · 고친 시각 t)으로 바꿔 넣는다. 내용은 changes 에 적은 파일만 바뀐다(package.json 포함 모두 새로 씀)
function install(F, t, changes) {
  let ino = 100 + t;
  for (const [k, v] of [...F.files]) {
    if (typeof v !== "object") continue;
    F.files.set(k, { ino: ino++, mtimeMs: t, size: v.size, sha: changes && changes[k] !== undefined ? changes[k] : v.sha });
  }
}

console.log("[1] 대상 파일 고르기(ownCodeFiles)");
{
  const R = "C:\\ext\\k.cb-0.1.110";
  const a = S.ownCodeFiles([R + "\\out\\b.js", R + "\\out\\A.js", R + "\\bridge\\y.js"], R, []);
  ok(a.map((f) => f.rel).join(",") === "bridge/y.js,out/a.js,out/b.js" && a[1].key === R + "\\out\\A.js", "확장 폴더 아래 .js 만 · 이름은 소문자와 '/' · 이름 순 · stat 에 쓸 원래 글자는 그대로");
  const b = S.ownCodeFiles(["c:\\ext\\k.cb-0.1.110\\out\\x.js", "C:/ext/k.cb-0.1.110/out/x.js"], "C:/ext/k.cb-0.1.110", []);
  ok(b.length === 1 && b[0].key === "c:\\ext\\k.cb-0.1.110\\out\\x.js", "대소문자 · 구분 기호만 다른 두 키는 하나(먼저 나온 글자)");
  const c = S.ownCodeFiles(["C:/other/z.js", "C:/ext/k.cb-0.1.1100/out/n.js", "C:/ext/k.cb-0.1.110/node_modules/m/i.js", "C:/ext/k.cb-0.1.110/package.json"], "C:/ext/k.cb-0.1.110", []);
  ok(c.length === 0, "폴더 밖 · 이름이 같은 글자로 시작하는 이웃 폴더 · node_modules · .js 가 아닌 파일은 뺌");
  const d = S.ownCodeFiles(["C:/ext/k/home/contract-lib.js", "C:/ext/k/out/x.js"], "C:/ext/k", ["C:\\ext\\k\\home\\"]);
  ok(d.length === 1 && d[0].rel === "out/x.js", "확장 폴더 안에 둔 브릿지 홈 아래는 뺌(두 장치가 같은 파일을 추적하지 않음)");
  ok(S.ownCodeFiles(["C:/x/a.js"], "", []).length === 0, "확장 폴더를 모르면 대상 없음");
}

console.log("[2] 켜질 때 기준 뜨기(takeOwnCodeSnapshot · initOwnCodeWatch) — 기준은 읽힌 순간의 지문 · 디스크의 대상 파일은 읽지 않음");
{
  const F = fakeIo(mkFiles());
  const s = S.takeOwnCodeSnapshot(LIST, PKG, F.io, LOADED, LOAD_AT);
  const w = S.initOwnCodeWatch(s);
  ok(s.files.length === 3 && F.calls.stat === 1 && F.calls.order[0] === PKG && F.calls.sha1 === 0 && s.files[1].loaded === "B1" && s.gate === "f:4:1000:5" && !s.startPending && w.gate === s.gate && Object.keys(w.seen).length === 0,
    "켜질 때는 문(package.json) 지문 1번만 보고 대상 파일은 읽지 않음 · 기준 = 읽힌 순간의 지문(Codex 3회차 ① ② ③ — 켜질 때 디스크를 다시 읽어 짐작하던 틈을 없앰)");
  const s2 = S.takeOwnCodeSnapshot(LIST, PKG, fakeIo(mkFiles()).io, (rel) => (rel === "out/b.js" ? null : LOADED(rel)), LOAD_AT);
  ok(s2.files.map((f) => f.rel).join() === "out/a.js,out/extension.js" && S.takeOwnCodeSnapshot(LIST, PKG, fakeIo(mkFiles()).io, () => null, LOAD_AT) === null && S.takeOwnCodeSnapshot([], PKG, fakeIo(mkFiles()).io, LOADED, LOAD_AT) === null,
    "읽힌 순간의 지문이 없는 파일은 무엇을 읽었는지 몰라 대상에서 뺌 · 대상이 없으면 null(감지기 꺼짐)");
  const F3 = fakeIo(mkFiles()); install(F3, 3000, { "R/out/b.js": "B2" });
  const s3 = S.takeOwnCodeSnapshot(LIST, PKG, F3.io, LOADED, LOAD_AT);
  const r3 = S.stepOwnCodeWatch(s3, S.initOwnCodeWatch(s3), 9000, F3.io);
  const F4 = fakeIo(mkFiles()); install(F4, 3000, null);
  const s4 = S.takeOwnCodeSnapshot(LIST, PKG, F4.io, LOADED, LOAD_AT);
  const r4 = S.stepOwnCodeWatch(s4, S.initOwnCodeWatch(s4), 9000, F4.io);
  ok(s3.startPending && r3.verdict.stale === true && s4.startPending && r4.verdict.stale === false,
    "읽기 시작한 뒤에 설치가 끝났으면(문의 고친 시각이 그 뒤 — 켜지는 순간과 겹친 설치) 판정 대기로 시작 → 읽힌 내용과 다르면 옛 코드 · 같으면 조용");
  const F5 = fakeIo(mkFiles()); F5.files.set(PKG, "unreadable");
  const s5 = S.takeOwnCodeSnapshot(LIST, PKG, F5.io, LOADED, LOAD_AT);
  ok(s5.gate === "unreadable" && !s5.startPending && s5.files.length === 3, "켜질 때 package.json 을 못 읽으면 문을 모르는 채 시작(읽히는 때 그 시각으로 가림 — [3] 에서 봄)");
}

console.log("[3] 한 차례 판정(stepOwnCodeWatch)");
{
  const { F, snap, watch } = setup();
  const r = S.stepOwnCodeWatch(snap, watch, 99999, F.io);
  ok(F.calls.stat === 1 && F.calls.sha1 === 0 && r.verdict.stale === false && r.watch.pending === false, "평소: 지문 1번(package.json)만 · 해시 0 · 판정 그대로");
}
{
  const { F, snap, watch } = setup();
  install(F, 5000, null);
  const r1 = S.stepOwnCodeWatch(snap, watch, 9000, F.io);
  const hashed = F.calls.sha1;
  F.calls.stat = 0; F.calls.sha1 = 0;
  const r2 = S.stepOwnCodeWatch(snap, r1.watch, 9500, F.io);
  ok(r1.verdict.stale === false && hashed === 3 && r2.verdict.stale === false && F.calls.stat === 1 && F.calls.sha1 === 0, "같은 내용 재설치(모든 지문이 새 값): 읽힌 내용과 같아 조용 · 받아 둔 지문으로 다음 차례는 다시 지문 1번");
}
{
  const { F, snap, watch } = setup();
  install(F, 5000, { "R/out/b.js": "B2" });
  const r1 = S.stepOwnCodeWatch(snap, watch, 5500, F.io);
  const r2 = S.stepOwnCodeWatch(snap, r1.watch, 6000, F.io);
  install(F, 20000, { "R/out/b.js": "B2" });
  const r3 = S.stepOwnCodeWatch(snap, r2.watch, 30000, F.io);
  install(F, 40000, { "R/out/b.js": "B1" });
  const r4 = S.stepOwnCodeWatch(snap, r3.watch, 50000, F.io);
  ok(r1.verdict.stale === false && r1.watch.pending && r2.verdict.stale === true && /^r:[0-9a-f]{16}$/.test(r2.verdict.key) && r2.verdict.atMs === 5000 && r3.verdict.key === r2.verdict.key && r3.verdict.atMs === 20000 && r4.verdict.stale === false && r4.verdict.key === "",
    "한 파일 내용이 다름: 2초 안의 첫 차례는 판정 없음 → 다음 차례에 옛 코드(열쇠 · 설치 시각) · 같은 빌드를 다시 넣으면 같은 열쇠 · 읽힌 내용으로 되돌리면 풀림");
}
{
  const { F, snap, watch } = setup();
  install(F, 10000000, { "R/out/a.js": "A2" });
  const r1 = S.stepOwnCodeWatch(snap, watch, 5000, F.io);
  const r2 = S.stepOwnCodeWatch(snap, r1.watch, 6000, F.io);
  ok(r1.verdict.stale === false && r1.watch.pending && r2.verdict.stale === true, "고친 시각이 미래(시계 어긋남): 두 차례 관측이 같으면 가라앉아 판정");
}
{
  const { F, snap, watch } = setup();
  F.files.set(PKG, "missing");
  const r1 = S.stepOwnCodeWatch(snap, watch, 5000, F.io);
  const c1 = { stat: F.calls.stat, sha1: F.calls.sha1 };
  F.files.set(PKG, { ino: 50, mtimeMs: 7000, size: 5, sha: "P1" });
  F.files.set("R/out/b.js", { ino: 51, mtimeMs: 7000, size: 11, sha: "B3" });
  const r2 = S.stepOwnCodeWatch(snap, r1.watch, 7100, F.io);
  const r3 = S.stepOwnCodeWatch(snap, r2.watch, 9500, F.io);
  // 컴파일만 바뀜(package.json 그대로) → package.json 을 한 번 못 읽음 → 다시 읽힘: 문을 덮어쓰지 않아 '새 설치'로 보지 않는다
  const B = setup();
  B.F.files.set("R/out/a.js", { ino: 1, mtimeMs: 6000, size: 12, sha: "A-compiled" });
  const b1 = S.stepOwnCodeWatch(B.snap, B.watch, 9000, B.F.io);
  B.F.files.set(PKG, "unreadable");
  const b2 = S.stepOwnCodeWatch(B.snap, b1.watch, 9100, B.F.io);
  B.F.files.set(PKG, { ino: 4, mtimeMs: 1000, size: 5, sha: "P1" });
  const b3 = S.stepOwnCodeWatch(B.snap, b2.watch, 9200, B.F.io);
  // 켜질 때 package.json 을 못 읽음 → 읽히는 때 고친 시각이 읽기 시작한 때보다 앞이면 조용히 문으로(컴파일만 바뀐 코드에 알림 없음) · 뒤면 그 사이 설치가 끝난 것이라 판정
  const K = fakeIo(mkFiles()); K.files.set(PKG, "unreadable");
  const sK = S.takeOwnCodeSnapshot(LIST, PKG, K.io, LOADED, LOAD_AT);
  K.files.set(PKG, { ino: 4, mtimeMs: 1000, size: 5, sha: "P1" }); K.files.set("R/out/a.js", { ino: 1, mtimeMs: 6000, size: 12, sha: "A-compiled" });
  const k1 = S.stepOwnCodeWatch(sK, S.initOwnCodeWatch(sK), 9000, K.io);
  const L = fakeIo(mkFiles()); L.files.set(PKG, "unreadable");
  const sL = S.takeOwnCodeSnapshot(LIST, PKG, L.io, LOADED, LOAD_AT);
  install(L, 3000, { "R/out/a.js": "A2" }); L.files.set(PKG, { ino: 70, mtimeMs: 3000, size: 5, sha: "P1" }); // 그 설치가 package.json 도 맨 끝에 새로 씀
  const l1 = S.stepOwnCodeWatch(sL, S.initOwnCodeWatch(sL), 9000, L.io);
  ok(c1.stat === 1 && c1.sha1 === 0 && r1.verdict.stale === false && !r1.watch.pending && r2.watch.pending && r2.verdict.stale === false && r3.verdict.stale === true
    && b2.watch.gate === "f:4:1000:5" && !b3.watch.pending && b3.verdict.stale === false && B.F.calls.sha1 === 0
    && k1.watch.gate === "f:4:1000:5" && !k1.watch.pending && k1.verdict.stale === false && l1.verdict.stale === true,
    "package.json 없음: 대상 파일을 읽지 않고 판정 그대로 → 다시 생기면 판정 · 잠깐 못 읽음: 문을 덮어쓰지 않아 컴파일만 바뀐 코드에 알림 없음 · 켜질 때 못 읽었으면 읽히는 때 시각으로 설치 여부를 가림");
}
{
  const { F, snap, watch } = setup();
  install(F, 5000, null); F.files.set("R/out/a.js", "missing");
  const r = S.stepOwnCodeWatch(snap, watch, 9000, F.io);
  // Codex 3회차 ⑥: 바뀐 파일이 그것 하나뿐인데 여러 차례 못 읽음 → 한도 없이 대기를 이어 다시 보다가, 읽히면 판정
  const B = setup();
  install(B.F, 5000, { "R/out/b.js": "B2" });
  const bNow = B.F.files.get("R/out/b.js");
  B.F.files.set("R/out/b.js", "unreadable");
  let w = B.watch;
  for (const t of [9000, 9100, 9200, 9300, 9400, 9500]) w = S.stepOwnCodeWatch(B.snap, w, t, B.F.io).watch;
  const stillPending = w.pending && w.verdict.stale === false;
  B.F.files.set("R/out/b.js", bNow);
  const u = S.stepOwnCodeWatch(B.snap, w, 9600, B.F.io);
  ok(r.verdict.stale === true && r.verdict.key.startsWith("r:") && stillPending && !u.watch.pending && u.verdict.stale === true,
    "추적하던 파일이 없어짐 = 옛 코드 · 못 읽기만 하면 판정을 미루고 읽힐 때까지 다음 차례에 다시 봄(한도 없음 · Codex 3회차 ⑥)");
}
{
  // 첫 설치(a · b 바뀜) → 같은 빌드 재설치에서 b 내용을 한 번 못 읽음 → 다음 차례에 읽힘 — 일부만 보고 정하지 않아 같은 열쇠
  const { F, snap, watch } = setup();
  install(F, 5000, { "R/out/a.js": "A2", "R/out/b.js": "B2" });
  const r1 = S.stepOwnCodeWatch(snap, watch, 9000, F.io);
  install(F, 20000, null);
  const bNow = F.files.get("R/out/b.js");
  F.files.set("R/out/b.js", { ...bNow, sha: null });
  const r2 = S.stepOwnCodeWatch(snap, r1.watch, 30000, F.io);
  F.files.set("R/out/b.js", bNow);
  const r3 = S.stepOwnCodeWatch(snap, r2.watch, 30100, F.io);
  ok(r1.verdict.stale && r2.watch.pending && r2.verdict.key === r1.verdict.key && !r3.watch.pending && r3.verdict.key === r1.verdict.key,
    "바뀐 파일과 못 읽은 파일이 함께면 판정을 미루고 다음 차례에 마저 봄 → 같은 빌드는 같은 열쇠");
}

console.log("[4] 판 올림 설치(newerInstallView)");
{
  const rec = { schema: "install-result-v1", ts: "2026-12-14T07:00:00.000Z", version: "0.1.111", bridgeFp: "x", ext: { step: "updated", why: null, verified: "same", differ: 0, staleBuild: false }, screen: null };
  const start = Date.parse("2026-12-14T06:00:00.000Z");
  let asked = 0;
  const nb = (v) => { asked++; return { id: "kimbyungsu.codex-bridge", version: v }; };
  const r = S.newerInstallView(rec, "KimByungsu.codex-bridge", "0.1.110", start, nb);
  ok(r && r.version === "0.1.111" && r.ts === rec.ts && asked === 1, "최종 기록 · 켜진 뒤 · 더 높은 버전 · 옆 폴더의 id(대소문자 무시) · 버전이 맞음 → 새 버전");
  asked = 0;
  const tmp = { ...rec, ext: { ...rec.ext, step: "not-updated", why: "interrupted" } };
  ok(S.newerInstallView(tmp, "kimbyungsu.codex-bridge", "0.1.110", start, nb) === null && asked === 0, "임시 기록(설치 도중) → 없음 · 옆 폴더를 보지 않음");
  ok(S.newerInstallView({ ...rec, ts: "2026-12-14T05:00:00.000Z" }, "kimbyungsu.codex-bridge", "0.1.110", start, nb) === null, "이 창이 켜지기 전의 설치 → 없음");
  ok(S.newerInstallView(rec, "kimbyungsu.codex-bridge", "0.1.110", start, () => null) === null && S.newerInstallView(rec, "kimbyungsu.codex-bridge", "0.1.110", start, () => ({ id: "other.ext", version: "0.1.111" })) === null && S.newerInstallView(rec, "kimbyungsu.codex-bridge", "0.1.110", start, () => ({ id: "kimbyungsu.codex-bridge", version: "0.1.112" })) === null,
    "옆 폴더가 없거나 id · 버전이 다름(다른 VS Code 로 간 설치 등) → 없음");
  ok(S.newerInstallView(rec, "kimbyungsu.codex-bridge", "0.1.111", start, nb) === null && S.newerInstallView(rec, "kimbyungsu.codex-bridge", "0.2.0", start, nb) === null && S.newerInstallView(rec, "kimbyungsu.codex-bridge", "test", start, nb) === null, "같거나 낮은 버전 · 견줄 수 없는 버전 → 없음");
}

console.log("[5] 알림 · 띠 글(ownCodeTexts)");
{
  const at = Date.parse("2026-12-14T06:01:00.000Z"), w = whenText(new Date(at).toISOString());
  const t = S.ownCodeTexts({ kind: "replaced", atMs: at, current: "0.1.110", next: null }, "Demo Tool");
  ok(t.bannerSolo.ko === `이 창은 'Demo Tool' 확장이 ${w.ko}에 새로 설치되기 전에 읽어 둔 코드로 아직 돌고 있어요 — 창을 다시 불러오면 새 코드가 적용돼요. 다시 불러오면 이 창의 확장들(AI 대화 창 포함)도 다시 켜지니, AI 가 답하는 중이면 답이 끝난 뒤에 눌러 주세요.`
    && t.alertSolo.en === `The 'Demo Tool' extension was newly installed at ${w.en}, but this window is still running the code it loaded before that. Click 'Reload Window' to reload just this window and apply the new code — the extensions in this window (including AI chat panels) restart too, so if an AI is in the middle of a reply, wait until it finishes.`,
    "같은 폴더 교체 · 시각 있음 — 두 언어 글자 그대로(시각은 이 PC 의 시각으로)");
  const u = S.ownCodeTexts({ kind: "replaced", atMs: null, current: "0.1.110", next: null }, "");
  const allU = [u.alertSolo, u.alertBoth, u.bannerSolo, u.bannerBoth].flatMap((x) => [x.ko, x.en]).join("\n");
  ok(u.alertSolo.ko.startsWith("이 확장이 이 창을 연 뒤에 새로 설치됐는데") && u.alertSolo.en.startsWith("This extension was newly installed after this window opened") && u.bannerSolo.ko.includes("(설치는 이 창을 연 뒤에 있었어요)") && !allU.includes("{") && !allU.includes("undefined") && !allU.includes("null"),
    "시각 없음 → '이 창을 연 뒤에' · 이름이 비면 '이 확장' · 자리표시가 새지 않음");
  const n = S.ownCodeTexts({ kind: "newer", atMs: at, current: "0.1.110", next: "0.1.111" }, "Demo Tool");
  ok(n.alertSolo.ko.includes("새 버전(0.1.111)") && n.alertSolo.ko.includes("이전 버전(0.1.110)") && n.bannerSolo.en.includes("previous version (0.1.110)") && n.bannerSolo.en.includes("version 0.1.111 was installed at " + w.en), "새 버전 → 두 버전이 다 들어감");
  ok(t.alertBoth.ko.includes("뒤에서 일하는 쪽도") && t.bannerBoth.en.includes("working side") && !t.alertSolo.ko.includes("뒤에서 일하는 쪽") && !t.bannerSolo.en.includes("working side") && t.alertBoth.ko.indexOf("뒤에서 일하는 쪽도") < t.alertBoth.ko.indexOf("'창 다시 불러오기'를 누르면"),
    "브릿지도 바뀐 갈래에만 '뒤에서 일하는 쪽도' 문장(알림에서는 단추 안내 앞)");
  const all8 = [t, n].flatMap((x) => [x.alertSolo, x.alertBoth, x.bannerSolo, x.bannerBoth]).flatMap((x) => [x.ko, x.en]);
  const alerts = [t, n].flatMap((x) => [x.alertSolo, x.alertBoth]);
  ok(all8.every((s) => !/out\/|\.js|require|런타임|캐시|브릿지|bridge|자동 실행 정지|수동 복구 필요|자동 실행이 멈춰 있어요|재점검 필요/i.test(s)) && alerts.every((a) => a.ko.split("'창 다시 불러오기'").length === 2 && a.en.split("'Reload Window'").length === 2),
    "글에 파일 이름 · 내부 용어 · 기존의 금지 글귀가 없음 · 알림 글에 단추 이름이 정확히 한 번");
}

console.log("[6] 확장에 이어 붙은 모습 · 끝까지");
(async () => {
  const out = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
  const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  {
    const firstReq = (out.match(/require\("([^"]+)"\)/) || [])[1];
    const markSrc = fs.readFileSync(path.join(ROOT, "out", "own-code-load-mark.js"), "utf8");
    const deps = (markSrc.match(/require\("([^"]+)"\)/g) || []).map((x) => x.slice(9, -2)).sort().join(",");
    const M = require(path.join(ROOT, "out", "own-code-load-mark.js"));
    const realSha = crypto.createHash("sha1").update(fs.readFileSync(path.join(ROOT, "out", "extension.js"))).digest("hex");
    // 이 시험 과정에서 아직 읽지 않은 자기 모듈 하나를 읽어, 읽힌 순간의 지문이 실제 파일과 같은지 · 기록을 끄면 원래 처리로 돌아오는지 본다
    const NodeModule = require("module");
    const probe = path.join(ROOT, "out", "tick-budget.js"); delete require.cache[require.resolve(probe)];
    require(probe);
    const hookHash = M.loadedHashOf("out/tick-budget.js"), probeSha = crypto.createHash("sha1").update(fs.readFileSync(probe)).digest("hex");
    M.stopLoadHashing();
    const restored = !String(NodeModule.prototype._compile).includes("hookOn");
    ok(firstReq === "./own-code-load-mark" && deps === "crypto,fs,module,path" && M.ENTRY_AT_LOAD && M.ENTRY_AT_LOAD.sha1 === realSha && typeof M.ENTRY_AT_LOAD.at === "number" && hookHash === probeSha && restored && /\nstopLoadHashing\(\);\s*$/.test(src),
      "진입 파일의 첫 require 가 표식 모듈(fs · path · crypto · module 만) · 진입 파일의 지문과 읽기 시작한 때 · 다른 자기 모듈은 읽어 들이는 순간의 지문이 실제 파일과 같음 · 본체 맨 끝에서 기록을 끄면 원래 처리로 돌아옴");
    // Codex 4회차 ① ② 보완: 표식이 진입 파일을 한 번 못 읽어도 그 자리에서 다시 읽어 뜸 · 읽기 시작한 뒤 고쳐진 파일(고친 시각이 그 뒤)은 '모름' · 끄기를 못 불러도 읽기가 끝나면 원래 처리로
    const markPath = path.join(ROOT, "out", "own-code-load-mark.js"), entryPath = path.join(ROOT, "out", "extension.js");
    const origStat = fs.statSync;
    let failOnce = true;
    fs.statSync = function (p, ...r) { if (failOnce && path.resolve(String(p)) === path.resolve(entryPath)) { failOnce = false; const e = new Error("EBUSY"); e.code = "EBUSY"; throw e; } return origStat.call(this, p, ...r); };
    delete require.cache[markPath]; const M1 = require(markPath); M1.stopLoadHashing();
    fs.statSync = function (p, ...r) { const st = origStat.call(this, p, ...r); return path.resolve(String(p)) === path.resolve(markPath) ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: Date.now() + 60000 }) : st; };
    delete require.cache[markPath]; const M2 = require(markPath); M2.stopLoadHashing();
    fs.statSync = origStat;
    delete require.cache[markPath]; require(markPath);
    const wrappedNow = String(NodeModule.prototype._compile).includes("hookOn");
    await new Promise((r) => setTimeout(r, 0));
    ok(M1.ENTRY_AT_LOAD && M1.ENTRY_AT_LOAD.sha1 === realSha && M2.loadedHashOf("out/own-code-load-mark.js") === M2.UNKNOWN_LOADED && wrappedNow && !String(NodeModule.prototype._compile).includes("hookOn"),
      "표식: 한 번 못 읽어도 다시 읽어 뜸 · 읽기 시작한 뒤에 고쳐진 파일은 '모름'(판정 때 바뀐 것으로) · 끄기를 못 불러도 모듈 읽기가 끝나면 원래 처리로 돌아옴(Codex 4회차 ① ② 보완)");
  }
  {
    const a = src.indexOf("export function activate(context: vscode.ExtensionContext): void {");
    const body = src.slice(a, a + 3000);
    const firstStmt = body.split("\n").slice(1).find((l) => l.trim() && !l.trim().startsWith("//"));
    ok(a > 0 && /^\s*try \{ if \(context\.extensionMode === vscode\.ExtensionMode\.Production\) captureOwnCodeAtLoad\(context\); \} catch/.test(firstStmt || "") && body.indexOf("captureOwnCodeAtLoad(context)") < body.indexOf("deployBridgeRuntime(context);"),
      "켜질 때 맨 먼저 기준을 뜸(배치 단계가 이 창의 폴더에 쓰기 전) · 정식으로 설치돼 켜진 창에서만(개발 · 시험 모드의 작업 사본은 '설치됐다'가 사실이 아님)");
  }
  {
    const up = src.slice(src.indexOf("function runStateUpkeep("), src.indexOf("function computeState("));
    const cs = src.slice(src.indexOf("function computeState("), src.indexOf("\nfunction ", src.indexOf("function computeState(") + 20));
    ok((up.match(/ownCodeUpkeep\(/g) || []).length === 1 && up.indexOf("ownCodeUpkeep(") > up.indexOf("bridgeStaleView()") && /bridgeNow = bridgeStaleView\(\)\.stale;/.test(up) && /ownCode = ownCodeUpkeep\(bridgeNow\);/.test(up) && up.includes("envelope: readEnvelopeView(ws), ownCode }") && cs.includes("ownCodeStale: up.ownCode || null") && !/ownCodeUpkeep\(|promptOwnCodeReload\(/.test(cs)
      && /bridgeStale: bridgeStaleView\(\)/.test(cs) && /bridgeStale: \{ stale: boolean; changed: string\[\] \} \| null/.test(src)
      && /state = computeState\(this\.turnsN\(\), up\); \} catch[^\n]*\n\s*ownCodeFollowBridge\(state\.bridgeStale, state\.ownCodeStale\);/.test(src),
      "정기 처리에서 한 번(브릿지 관측 뒤) · 화면 계산은 그 결과를 싣기만 · 기존 브릿지 칸은 그대로 · 보낼 상태를 만든 직후 그 브릿지 관측으로 풍선 글을 맞춤(검증 7회차 ③)");
  }
  {
    const p = out.indexOf("function promptOwnCodeReload(ko, en) {"), q = out.indexOf("function bridgeLib()", p);
    const body = out.slice(p, q);
    const mk = (pick) => { const v = { cmds: [], warns: [], window: { showWarningMessage: (m, ...b) => { v.warns.push({ m, b }); return Promise.resolve(pick ? b[0] : undefined); } }, commands: { executeCommand: (c) => { v.cmds.push(c); return Promise.resolve(); } } }; return v; };
    const v1 = mk(true), v2 = mk(false);
    new Function("vscode", "tE", body + "\nreturn promptOwnCodeReload;")(v1, (ko) => ko)("알림 글", "alert");
    new Function("vscode", "tE", body + "\nreturn promptOwnCodeReload;")(v2, (ko) => ko)("알림 글", "alert");
    await new Promise((r) => setTimeout(r, 20));
    ok(p > 0 && v1.warns.length === 1 && v1.warns[0].b.join() === "창 다시 불러오기" && v1.cmds.join() === "workbench.action.reloadWindow" && v2.cmds.length === 0 && (body.match(/reloadWindow/g) || []).length === 1, "알림 단추를 고르면 그 창만 다시 불러옴 · 고르지 않으면 아무것도 하지 않음(스스로 다시 불러오지 않음)");
  }
  {
    const act = src.slice(src.indexOf("export function activate("), src.indexOf("export function deactivate("));
    ok(/createStatusBarItem\(vscode\.StatusBarAlignment\.Left, 954\)/.test(act) && act.includes('it.command = "codexBridge.ownCodeReloadPrompt";') && act.includes('registerCommand("codexBridge.ownCodeReloadPrompt", () => promptOwnCodeReloadAgain())') && act.includes("ownStaleItem = it;") && !/ownCodeReloadPrompt[^\n]*reloadWindow/.test(act),
      "켜질 때 상태 표시줄 표시를 만들고, 누르면 같은 경고 알림을 다시 띄우는 명령을 붙임(다시 불러오기는 그 알림의 단추로만 — 사용자 결정 2026-12-14)");
  }
  {
    const ms = src.slice(src.indexOf("function maybeSpawnEnrichExt("), src.indexOf("\nfunction ", src.indexOf("function maybeSpawnEnrichExt(") + 20));
    const gw = out.slice(out.indexOf("function bridgeWriteGuard() {"), out.indexOf("async function promptBridgeReload(")); // stale-write-guard 시험과 같은 구간(컴파일 산출물)
    const own = src.slice(src.indexOf("// ── 자기 코드 판 어긋남(D-2026-12-14-own-code-stale)"), src.indexOf("function bridgeLib()")).replace(/\/\/[^\n]*/g, ""); // 주석은 빼고 코드만
    ok(ms.length > 100 && gw.length > 100 && own.length > 100 && !/ownCode|ownPrompted|ownSnap|ownWatch/.test(ms + gw) && !/bridgeLoadedIdents|bridgeStalePromptedFor/.test(own) && (out.match(/staleWriteBlocked\(/g) || []).length === 14,
      "자동 보강 관문 · 옛 코드 쓰기 관문에는 새 판정을 넣지 않음 · 새 장치는 브릿지 쪽 지문 저장소와 1회 열쇠를 쓰지 않음");
  }
  {
    const i = out.indexOf('    safe(function(){\n      const bb=$("bridgeStaleBanner");'), j = out.indexOf("\n    // 무결성 경보 배너", i);
    const frag = out.slice(i, j);
    const mkEl = (tag) => ({ tag, children: [], style: {}, className: "", textContent: "", handlers: {}, appendChild(c) { this.children.push(c); return c; }, replaceChildren() { this.children = []; }, addEventListener(k, f) { this.handlers[k] = f; } });
    const run = (d) => { const bb = mkEl("div"); bb.className = "integrity"; const posted = []; new Function("document", "$", "T", "d", "vscode", "safe", frag)({ createElement: mkEl }, (id) => (id === "bridgeStaleBanner" ? bb : null), (ko) => ko, d, { postMessage: (m) => posted.push(m) }, (f) => f()); return { bb, posted }; };
    const oc = { stale: true, key: "r:1", soloKo: "혼자 글", soloEn: "solo", bothKo: "둘 다 글", bothEn: "both" };
    const a = run({ ownCodeStale: oc, bridgeStale: { stale: false, changed: [] } });
    const b = run({ ownCodeStale: oc, bridgeStale: { stale: true, changed: ["contract-lib.js"] } });
    const c = run({ ownCodeStale: null, bridgeStale: { stale: true, changed: ["contract-lib.js"] } });
    const z = run({ ownCodeStale: null, bridgeStale: null });
    a.bb.children[1].handlers.click();
    ok(i > 0 && j > i && a.bb.className === "integrity warn" && a.bb.children[0].textContent === "혼자 글" && a.bb.children[1].textContent === "창 다시 불러오기" && a.posted.length === 1 && a.posted[0].type === "reloadWindow"
      && b.bb.className === "integrity" && b.bb.children[0].textContent === "둘 다 글"
      && c.bb.className === "integrity" && c.bb.children[0].textContent.startsWith("브릿지가 갱신됐어요") && c.bb.children[0].textContent.endsWith("(contract-lib.js)") && c.bb.children[1].textContent === "창 다시 로드"
      && z.bb.style.display === "none", "대시보드 띠: 자기 코드만=주황 · 브릿지도=빨강 하나(둘 다 글) · 브릿지만=종전 글과 단추 그대로 · 둘 다 아니면 숨김 · 단추=창 다시 불러오기 메시지");
  }
  {
    const I = require(path.join(ROOT, "install.js"));
    const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "own-code-e2e-"));
    try {
      const SRC = path.join(TMP, "src"), DST = path.join(TMP, "dst"), BAK = path.join(TMP, "bak");
      const meta = JSON.stringify({ name: "demo-ext", publisher: "tester", version: "1.0.0", main: "./out/extension.js" });
      const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
      const base = { "package.json": meta, "out/a.js": "a1", "out/b.js": "b1", "out/extension.js": "e1", "bridge/codex-bridge.js": "c1" };
      for (const root of [SRC, DST]) for (const rel of Object.keys(base)) put(root, rel, base[rel]);
      const io = {
        stat: (p) => { try { const s = fs.statSync(p); return { kind: "file", ino: s.ino, mtimeMs: s.mtimeMs, size: s.size }; } catch (e) { return e.code === "ENOENT" ? { kind: "missing" } : { kind: "unreadable" }; } },
        sha1: (p) => { try { return crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex"); } catch { return null; } },
      };
      const files = S.ownCodeFiles(["out/a.js", "out/b.js", "out/extension.js"].map((r) => path.join(DST, r)), DST, []);
      const first = {}; for (const f of files) first[f.rel] = io.sha1(f.key); // 읽힌 순간의 지문 = 덮어 넣기 전의 파일
      const snap = S.takeOwnCodeSnapshot(files, path.join(DST, "package.json"), io, (rel) => first[rel] || null, Date.now() + 5);
      let w = S.initOwnCodeWatch(snap);
      const o1 = I.overlaySameVersionExtension(SRC, DST, "tester.demo-ext", "1.0.0", BAK);
      const s1 = S.stepOwnCodeWatch(snap, w, Date.now() + 5000, io); w = s1.watch;
      put(SRC, "out/b.js", "b2");
      const o2 = I.overlaySameVersionExtension(SRC, DST, "tester.demo-ext", "1.0.0", BAK);
      const s2 = S.stepOwnCodeWatch(snap, w, Date.now() + 5000, io);
      ok(o1.ok && o2.ok && files.length === 3 && s1.verdict.stale === false && s2.verdict.stale === true, "설치기의 진짜 같은 버전 덮어 넣기로: 같은 내용이면 조용 · 파일 하나가 바뀌면 옛 코드(설치기가 package.json 을 다시 쓰지 않게 바뀌면 이 시험이 깨짐)");
    } finally { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } }
  }

  console.log("[7] 화면에 닿는 판단(ownCodeUpkeep · ownNeighborMeta) — 컴파일된 조각을 가짜 VS Code 와 진짜 임시 폴더로 실제 실행");
  {
    // 알림 횟수 · 둘 다 글 고르기 · 다시 무장 · 대기 중 띠 유지 · 판 올림 뒤 되돌리기 · 설치 기록 다시 읽기를 글자 검사가 아니라 실제로 돌려 본다
    const a7 = out.indexOf("let ownSnap = null;"), b7 = out.indexOf("function bridgeLib()", a7);
    const block = out.slice(a7, b7);
    // 브릿지 판 어긋남 쪽(관측 → 1회 알림 · 설치 도중 미루기 판단 · 기존 알림) — 같은 실행 공간에 함께 올려 정기 처리의 한 차례(브릿지 관측 → 자기 코드)를 그대로 돌린다
    const bA = out.indexOf("const bridgeLoadedIdents = new Map();"), bB = out.indexOf("function bridgeWriteGuard() {", bA);
    const rA = out.indexOf("async function promptBridgeReload(changed) {"), rB = out.indexOf("let ownSnap = null;", rA);
    const bridgePart = bA > 0 && bB > bA && rA > 0 && rB > rA ? out.slice(bA, bB) + "\n" + out.slice(rA, rB) : "";
    const H = require(path.join(ROOT, "out", "install-half.js"));
    const normWs = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const sha = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
    const pause = () => new Promise((r) => setTimeout(r, 25)); // 고친 시각이 겹치지 않게(설치기처럼 파일을 차례로 쓴다)
    const TMP7 = fs.mkdtempSync(path.join(os.tmpdir(), "own-code-upkeep-"));
    const world = (name, version) => {
      const EXTS = path.join(TMP7, name, "extensions"), EXT = path.join(EXTS, "tester.demo-ext-" + version), HOME = path.join(TMP7, name, "home");
      fs.mkdirSync(path.join(EXT, "out"), { recursive: true }); fs.mkdirSync(HOME, { recursive: true });
      const meta = (extra) => JSON.stringify(Object.assign({ name: "demo-ext", publisher: "tester", version, displayName: "Demo" }, extra || {}));
      fs.writeFileSync(path.join(EXT, "package.json"), meta());
      for (const f of ["a.js", "extension.js"]) fs.writeFileSync(path.join(EXT, "out", f), "v1-" + f);
      const warns = [], cmds = [];
      const vs = { window: { showWarningMessage: (m) => { warns.push(String(m)); return Promise.resolve(undefined); } }, commands: { executeCommand: (c) => { cmds.push(c); return Promise.resolve(); } } };
      const fakeRequire = { cache: { [path.join(EXT, "out", "a.js")]: {}, [path.join(EXT, "out", "extension.js")]: {} } };
      // 읽힌 순간의 지문 = 처음 만든 파일의 지문 · 읽기 시작한 때 = 파일을 다 만든 뒤
      const mark = { ENTRY_AT_LOAD: { ino: 0, mtimeMs: 0, size: 0, sha1: sha(path.join(EXT, "out", "extension.js")), at: Date.now() + 2 }, stopLoadHashing: () => {}, loadedHashOf: (rel) => (rel === "out/a.js" ? sha(path.join(EXT, "out", "a.js")) : null) };
      // busy = 경로 → 남은 '내용 읽기 실패' 횟수(파일은 그대로인데 이번에만 못 읽는 경우 — 검증 지적의 재현 입력)
      const busy = new Map(), busyStat = new Map(), skipFail = new Map(), afterRead = new Map(), wfs = Object.create(fs);
      wfs.readFileSync = (p, ...r) => {
        const k = path.resolve(String(p)), n = busy.get(k) || 0;
        if (n > 0) { busy.set(k, n - 1); const e = new Error("EBUSY"); e.code = "EBUSY"; throw e; }
        const out = fs.readFileSync(p, ...r);
        const h = afterRead.get(k); if (h) { afterRead.delete(k); h(); } // 읽은 직후에 다른 쪽이 한 일(검증 7회차 ① — 기록을 읽은 직후 설치기가 임시 기록을 쓰고 잠금을 풂)
        return out;
      };
      wfs.statSync = (p, ...r) => {
        const k = path.resolve(String(p)), n = busyStat.get(k) || 0;
        if (n > 0) { busyStat.set(k, n - 1); const e = new Error("EBUSY"); e.code = "EBUSY"; throw e; }
        const s = skipFail.get(k); // 앞의 s 번은 읽히고 그다음 한 번만 실패(한 차례 안의 두 번째 조회 — 검증 6회차 ① 재현 입력)
        if (s !== undefined) { if (s > 0) skipFail.set(k, s - 1); else { skipFail.delete(k); const e = new Error("EBUSY"); e.code = "EBUSY"; throw e; } }
        return fs.statSync(p, ...r);
      };
      const obs = { changed: [] }; // 브릿지 관측(가짜) — 이 창이 읽은 것과 달라진 브릿지 파일 이름들
      const api = new Function("path", "fs", "crypto", "BRIDGE_DIR", "own_code_stale_1", "install_half_1", "own_code_load_mark_1", "perf_hooks_1", "normWs", "tE", "vscode", "require", "__dirname", "bridge_stale_1", "loadLangExt",
        bridgePart + "\n" + block + "\nreturn { captureOwnCodeAtLoad, ownCodeUpkeep, ownNeighborMeta, bridgeStaleView, ownCodeFollowBridge, setItem: (it) => { ownStaleItem = it; ownStaleShown = \"\"; }, again: promptOwnCodeReloadAgain };")(path, wfs, crypto, HOME, S, H, mark, { performance: { timeOrigin: 0 } }, normWs, (ko) => ko, vs, fakeRequire, path.join(EXT, "out"),
        { observeBridgeStale: () => ({ stale: obs.changed.length > 0, changed: obs.changed.slice() }) }, () => "ko");
      api.captureOwnCodeAtLoad({ extension: { id: "tester.demo-ext", packageJSON: { displayName: "Demo", version } } });
      const busyOnce = (p, n) => busy.set(path.resolve(p), n || 1);
      const statBusyOnce = (p) => busyStat.set(path.resolve(p), 1);
      // 설치 흉내 — 코드 파일을 쓰고 package.json 을 맨 끝에 다시 쓴다(크기도 달라지게)
      const reinstall = (aText, extra) => { fs.writeFileSync(path.join(EXT, "out", "a.js"), aText); fs.writeFileSync(path.join(EXT, "package.json"), meta(extra)); };
      const record = (ver, step, tsMs) => fs.writeFileSync(path.join(HOME, "install-result.json"), JSON.stringify({ schema: "install-result-v1", ts: new Date(tsMs || Date.now()).toISOString(), version: ver, bridgeFp: "x", ext: { step, why: step === "updated" ? null : "interrupted", verified: "same", differ: 0, staleBuild: false }, screen: null }));
      const neighbor = (dirName, ver) => { fs.mkdirSync(path.join(EXTS, dirName), { recursive: true }); fs.writeFileSync(path.join(EXTS, dirName, "package.json"), JSON.stringify({ name: "demo-ext", publisher: "tester", version: ver })); };
      const bridge = (changed) => { obs.changed = changed; };
      const tick = () => { let b = false; try { b = api.bridgeStaleView().stale; } catch { /* 정기 처리와 같이 */ } return api.ownCodeUpkeep(b); }; // 정기 처리 한 차례(runStateUpkeep 의 순서)
      const statFailAfter = (p, okCount) => skipFail.set(path.resolve(p), okCount);
      const clearStatFail = (p) => skipFail.delete(path.resolve(p));
      // 이 창 폴더의 파일을 모두 오래전에 고친 것으로(설치가 끝나고 한참 뒤에 처음 본 차례 — 가라앉음을 기다리지 않고 그 차례에 바로 판정된다)
      const ageAll = (ms) => { const t = new Date(Date.now() - ms); for (const rel of ["package.json", "out/a.js", "out/extension.js"]) fs.utimesSync(path.join(EXT, rel), t, t); };
      const LOCK = path.join(HOME, ".deploy.lock");
      const lockOn = () => fs.writeFileSync(LOCK, "{}"), lockOff = () => { try { fs.unlinkSync(LOCK); } catch { /* 없음 */ } };
      const afterReadOnce = (p, fn) => afterRead.set(path.resolve(p), fn);
      return { EXT, EXTS, HOME, LOCK, warns, cmds, api, reinstall, record, neighbor, busyOnce, statBusyOnce, bridge, tick, statFailAfter, clearStatFail, ageAll, lockOn, lockOff, afterReadOnce };
    };
    try {
      const A = world("A", "1.0.0");
      const r0 = A.api.ownCodeUpkeep(true);
      await pause(); A.reinstall("v2-a.js-changed");
      const t1 = A.api.ownCodeUpkeep(true), t2 = A.api.ownCodeUpkeep(true), t3 = A.api.ownCodeUpkeep(false), t4 = A.api.ownCodeUpkeep(false);
      ok(r0 === null && t1 === null && t2 && t2.stale && /^r:/.test(t2.key) && t3.key === t2.key && t4.key === t2.key && A.warns.length === 1 && A.cmds.length === 0,
        "한 파일이 바뀐 설치: 가라앉은 차례에 띠 재료(옛 코드 · 열쇠) · 같은 상태로 거듭 돌아도 알림은 정확히 1번 · 스스로 다시 불러오지 않음");
      ok(A.warns[0].includes("뒤에서 일하는 쪽도") && t2.bothKo.includes("뒤에서 일하는 쪽도") && !t2.soloKo.includes("뒤에서 일하는 쪽"), "처음 알리는 차례에 뒤에서 일하는 쪽도 바뀌었으면 알림에 그 문장(띠는 두 글을 다 싣고 화면이 고름)");
      // Codex 5회차 ① ③: 읽힌 내용으로 되돌리는 설치 — 그 파일을 두 차례 못 읽는 동안(판정 대기)은 앞 교체 띠를 내림 · 되돌림 판정과 같은 차례에 그 설치의 최종 기록이 읽혀도
      // 판정을 다시 열지 않고 다시 무장 → 또 바뀌면 알림 한 번 더
      await pause(); A.reinstall("v1-a.js", { x: 1 }); A.busyOnce(path.join(A.EXT, "out", "a.js"), 2);
      const rv1 = A.api.ownCodeUpkeep(false), rv2 = A.api.ownCodeUpkeep(false), rv3 = A.api.ownCodeUpkeep(false);
      A.record("1.0.0", "updated");
      const rv4 = A.api.ownCodeUpkeep(false);
      await pause(); A.reinstall("v3-a.js-changed-again", { x: 22 });
      A.api.ownCodeUpkeep(false); const t5 = A.api.ownCodeUpkeep(false);
      ok(rv1 === null && rv2 === null && rv3 === null && rv4 === null && t5 && t5.stale && t5.key !== t2.key && A.warns.length === 2 && !A.warns[1].includes("뒤에서 일하는 쪽"),
        "되돌리는 설치의 판정 대기 동안 앞 띠를 내림 · 되돌림 판정과 같은 차례에 최종 기록이 읽혀도 다시 무장 → 또 바뀌면 알림 한 번 더(Codex 5회차 ① ③)");
      // Codex 3회차 ⑤ · 4회차 ③ ④: 새 버전 알림 뒤, 이 창 버전의 폴더 교체와 그 버전의 최종 기록이 함께 옴 — 그 차례에 package.json 조회만 한 번 실패해 기록만 먼저 읽힘
      // → 그 기록으로 판정 대기에 들어가 '알렸음'은 유지하고, 철회된 새 버전의 띠는 내림 → 판정이 나면 같은 폴더 교체의 띠 · 알림은 1번
      const D = world("D", "1.0.0");
      await pause(); D.neighbor("tester.demo-ext-1.0.1", "1.0.1"); D.record("1.0.1", "updated");
      const d1 = D.api.ownCodeUpkeep(false);
      await pause(); D.reinstall("v2-a.js-changed"); D.record("1.0.0", "updated"); D.statBusyOnce(path.join(D.EXT, "package.json"));
      const d2 = D.api.ownCodeUpkeep(false), d3 = D.api.ownCodeUpkeep(false), d4 = D.api.ownCodeUpkeep(false);
      ok(d1 && d1.key === "n:1.0.1" && d2 === null && d3 === null && d4 && /^r:/.test(d4.key) && d4.soloKo.includes("새로 설치되기 전에") && D.warns.length === 1 && D.warns[0].includes("새 버전(1.0.1)"),
        "기록만 먼저 읽힌 차례에도 판정 대기로 '알렸음'을 유지하고 철회된 새 버전의 띠는 내림 → 같은 폴더 교체로 판정되면 띠만 바뀌고 알림은 1번(Codex 3회차 ⑤ · 4회차 ③ ④)");
      const E = world("E", "1.0.0");
      await pause(); E.neighbor("tester.demo-ext-1.0.1", "1.0.1"); E.record("1.0.1", "updated");
      const e1 = E.api.ownCodeUpkeep(false);
      await pause(); E.record("1.0.0", "not-updated");
      const e2 = E.api.ownCodeUpkeep(false);
      await pause(); E.record("1.0.0", "updated");
      const e3 = E.api.ownCodeUpkeep(false);
      ok(e1 && e1.key === "n:1.0.1" && e2 && e2.key === "n:1.0.1" && e3 === null && E.warns.length === 1, "판 올림 설치는 알림 1번 · 다음 설치가 도는 동안(임시 기록)엔 그대로 · 되돌리기 설치의 최종 기록이 오면 띠를 거둠");
      // Codex 5회차 ②: 같은 내용 재설치를 판정한 뒤 그 설치의 최종 기록이 읽히고, 그 뒤 컴파일만 바뀜(package.json 그대로) → 기록으로 판정을 다시 열지 않아 알림 없음
      const F = world("F", "1.0.0");
      await pause(); F.reinstall("v1-a.js", { y: 1 });
      const f1 = F.api.ownCodeUpkeep(false), f2 = F.api.ownCodeUpkeep(false);
      await pause(); F.record("1.0.0", "updated");
      const f3 = F.api.ownCodeUpkeep(false);
      await pause(); fs.writeFileSync(path.join(F.EXT, "out", "a.js"), "v9-a.js-compiled-only");
      const f4 = F.api.ownCodeUpkeep(false), f5 = F.api.ownCodeUpkeep(false);
      ok([f1, f2, f3, f4, f5].every((x) => x === null) && F.warns.length === 0, "같은 내용 재설치와 그 기록을 본 뒤 컴파일만 바뀐 코드에는 알리지 않음 — 설치 기록만으로 판정을 열지 않음(Codex 5회차 ②)");
      // Codex 3회차 ⑦: 최종 기록을 네 차례 못 읽어도 읽힐 때까지 다시 읽어 새 버전을 알리고 · 되돌리기 기록도 그렇게 거둠(한도 없음)
      const G = world("G", "1.0.0");
      await pause(); G.neighbor("tester.demo-ext-1.0.1", "1.0.1"); G.record("1.0.1", "updated"); G.busyOnce(path.join(G.HOME, "install-result.json"), 4);
      const gA = [G.api.ownCodeUpkeep(false), G.api.ownCodeUpkeep(false), G.api.ownCodeUpkeep(false), G.api.ownCodeUpkeep(false)], g5 = G.api.ownCodeUpkeep(false);
      await pause(); G.record("1.0.0", "updated"); G.busyOnce(path.join(G.HOME, "install-result.json"), 4);
      const gB = [G.api.ownCodeUpkeep(false), G.api.ownCodeUpkeep(false), G.api.ownCodeUpkeep(false), G.api.ownCodeUpkeep(false)], g10 = G.api.ownCodeUpkeep(false);
      ok(gA.every((x) => x === null) && g5 && g5.key === "n:1.0.1" && gB.every((x) => x && x.key === "n:1.0.1") && g10 === null && G.warns.length === 1,
        "설치 기록을 여러 차례 못 읽어도 읽힐 때까지 다시 읽어 새 버전을 알리고 · 되돌리기 기록도 읽히면 띠를 거둠(Codex 3회차 ⑦)");
      // 사용자 결정 2026-12-14 — 설치기의 순서 그대로(브릿지 파일 → 임시 기록 → 확장 폴더 → 최종 기록)를 정기 처리 차례로 돌린다
      // ① 화면 쪽 코드도 바뀐 설치: 설치 도중 기존 브릿지 알림은 뜨지 않고, '뒤에서 일하는 쪽도' 문장이 든 알림 하나만 · 상태 표시줄 표시는 띠와 같이 보이고 숨음 · 누르면 같은 알림
      const HW = world("H", "1.0.0");
      const item = { shown: false, text: "", tooltip: "", show() { this.shown = true; }, hide() { this.shown = false; } };
      HW.api.setItem(item);
      HW.tick();
      await pause(); HW.bridge(["contract-lib.js"]); HW.record("1.0.0", "not-updated");
      const h1 = HW.tick();
      await pause(); HW.reinstall("v2-a.js-changed"); HW.record("1.0.0", "updated");
      HW.busyOnce(path.join(HW.HOME, "install-result.json")); // 설치가 끝난 첫 차례에 기록 읽기가 한 번 막힘 — 없음으로 치지 않고 미룸(검증 6회차 ③ 나)
      const h2 = HW.tick(), pendHidden = !item.shown, h3 = HW.tick();
      const itemOk = item.shown && item.text === "$(sync) 창 다시 불러오기 필요" && h3 && item.tooltip === h3.bothKo;
      const h4 = HW.tick(), h5 = HW.tick(), warnsBefore = HW.warns.slice();
      HW.api.again();
      await pause(); HW.reinstall("v1-a.js", { r: 1 });
      HW.tick(); const hiddenWhilePending = !item.shown; HW.tick();
      ok(h1 === null && h2 === null && pendHidden && h3 && h3.stale && itemOk && h4 && h5 && warnsBefore.length === 1 && warnsBefore[0].includes("뒤에서 일하는 쪽도") && !warnsBefore[0].startsWith("브릿지 파일이 갱신됐어요")
        && HW.warns.length === 2 && HW.warns[1] === warnsBefore[0] && HW.cmds.length === 0 && hiddenWhilePending && !item.shown,
        "두 쪽이 함께 바뀐 설치: 도는 동안 기존 브릿지 알림을 미루고 끝나면 '뒤에서 일하는 쪽도' 문장이 든 알림 하나만 · 상태 표시줄 표시는 띠와 같이 보이고(풍선 = 띠 글) 판정 대기 · 되돌림에 숨음 · 누르면 같은 알림(다시 불러오지 않음)");
      // ② 화면 쪽 코드는 그대로인 설치(같은 내용 재설치): 판정이 끝난 뒤 기존 브릿지 알림을 한 번 띄움(종전 글 그대로)
      const IW = world("I", "1.0.0");
      IW.tick();
      await pause(); IW.bridge(["contract-lib.js"]); IW.record("1.0.0", "not-updated");
      const i1 = IW.tick();
      await pause(); IW.reinstall("v1-a.js", { z: 1 }); IW.record("1.0.0", "updated");
      const i2 = IW.tick(), i3 = IW.tick(), wBefore = IW.warns.length, i4 = IW.tick(), i5 = IW.tick();
      ok([i1, i2, i3, i4, i5].every((x) => x === null) && wBefore === 0 && IW.warns.length === 1 && IW.warns[0].startsWith("브릿지 파일이 갱신됐어요") && IW.warns[0].includes("(contract-lib.js)"),
        "화면 쪽이 그대로인 설치: 설치가 끝나 화면 쪽 판정을 마친 뒤에 기존 브릿지 알림을 한 번(설치 도중에는 미룸)");
      // 검증 6회차 ③ 가: 설치가 끝난 첫 차례에 package.json 조회만 한 번 막힘 — 그 차례를 '판정을 마친 관측'으로 적지 않아 기존 브릿지 알림이 먼저 뜨지 않음 → 알림 하나
      const JW = world("J", "1.0.0");
      JW.tick();
      await pause(); JW.bridge(["contract-lib.js"]); JW.record("1.0.0", "not-updated");
      JW.tick();
      await pause(); JW.reinstall("v2-a.js-changed"); JW.record("1.0.0", "updated"); JW.statBusyOnce(path.join(JW.EXT, "package.json"));
      const jA = [JW.tick(), JW.tick(), JW.tick(), JW.tick(), JW.tick()];
      ok(jA.filter(Boolean).length >= 1 && JW.warns.length === 1 && JW.warns[0].includes("뒤에서 일하는 쪽도") && !JW.warns.some((w) => w.startsWith("브릿지 파일이 갱신됐어요")),
        "설치가 끝난 첫 차례에 package.json 을 한 번 못 읽어도 기존 브릿지 알림이 먼저 뜨지 않고 알림은 하나(검증 6회차 ③ 가)");
      // 검증 6회차 ①: 되돌림을 내용으로 확인한 차례에 package.json 다시 조회가 실패할 수 있어도 다시 무장 → 그다음 설치에 알림이 또 뜸
      const KW = world("K", "1.0.0");
      await pause(); KW.reinstall("v2-a.js-changed");
      KW.api.ownCodeUpkeep(false); KW.api.ownCodeUpkeep(false);
      await pause(); KW.reinstall("v1-a.js", { x: 1 });
      KW.api.ownCodeUpkeep(false);
      KW.statFailAfter(path.join(KW.EXT, "package.json"), 1); // 이 차례의 첫 조회(판정)는 읽히고 두 번째 조회만 실패
      const kR = KW.api.ownCodeUpkeep(false);
      KW.clearStatFail(path.join(KW.EXT, "package.json"));
      await pause(); KW.reinstall("v3-a.js-changed-again", { x: 2 });
      KW.api.ownCodeUpkeep(false); const kC = KW.api.ownCodeUpkeep(false);
      ok(kR === null && kC && kC.stale && KW.warns.length === 2, "되돌림을 내용으로 확인한 차례에는 다시 조회 없이 다시 무장 → 다음 설치에 알림 한 번 더(검증 6회차 ①)");
      // 검증 6회차 ⑥: 같은 빌드를 한참 뒤 다시 넣어 그 차례에 바로 판정 — 상태 표시줄 풍선도 띠와 같은 새 설치 시각으로
      const LW = world("L", "1.0.0");
      const item2 = { shown: false, text: "", tooltip: "", show() { this.shown = true; }, hide() { this.shown = false; } };
      LW.api.setItem(item2);
      await pause(); LW.reinstall("v2-a.js-changed");
      LW.api.ownCodeUpkeep(false); const l1 = LW.api.ownCodeUpkeep(false), tip1 = item2.tooltip;
      await pause(); LW.reinstall("v2-a.js-changed"); LW.ageAll(3 * 3600 * 1000);
      const l2 = LW.api.ownCodeUpkeep(false);
      ok(l1 && l2 && l2.key === l1.key && l2.soloKo !== l1.soloKo && tip1 === l1.soloKo && item2.shown && item2.tooltip === l2.soloKo && LW.warns.length === 1,
        "같은 빌드 재설치로 설치 시각만 바뀌면 상태 표시줄 풍선도 띠와 같은 새 글로 · 알림은 그대로 1번(검증 6회차 ⑥)");
      // 검증 7회차 ① · 9회차 ①: 앞선 설치의 최종 기록(60초 전 — 이 창이 처음 볼 때 2분 안)이 있는 채 다음 설치기가 잠금을 잡고 브릿지 파일을 바꿈 → 이 창이 그 기록을 읽은 직후
      // 설치기가 임시 기록을 쓰고 잠금을 풂(M) · 같은 구간에 잠금 조회만 한 번 막힘(N) — 어느 쪽도 기존 브릿지 알림이 먼저 뜨지 않고 설치가 끝나면 알림 하나
      const twoSide = async (W, before) => {
        W.record("1.0.0", "updated", Date.now() - 60 * 1000); W.tick();
        await pause(); W.lockOn(); W.bridge(["contract-lib.js"]); before(W);
        W.tick();
        W.lockOff(); W.record("1.0.0", "not-updated");
        await pause(); W.reinstall("v2-a.js-changed"); W.record("1.0.0", "updated");
        for (let k = 0; k < 4; k++) W.tick();
        return W.warns.length === 1 && W.warns[0].includes("뒤에서 일하는 쪽도") && !W.warns.some((w) => w.startsWith("브릿지 파일이 갱신됐어요"));
      };
      const mOk = await twoSide(world("M", "1.0.0"), (W) => W.afterReadOnce(path.join(W.HOME, "install-result.json"), () => { W.record("1.0.0", "not-updated"); W.lockOff(); }));
      const nOk = await twoSide(world("N", "1.0.0"), (W) => W.statBusyOnce(W.LOCK));
      ok(mOk && nOk, "앞선 설치의 최근 최종 기록이 남은 채 · 기록을 읽은 직후 설치기가 임시 기록을 쓰고 잠금을 풀어도 · 잠금 조회가 한 번 막혀도 설치 도중 기존 브릿지 알림이 먼저 뜨지 않고 알림 하나(검증 7회차 ① · 9회차 ①)");
      // 검증 7회차 ③: 정기 처리는 브릿지 변화를 못 봤는데 같은 갱신의 화면 계산이 봄 — 띠가 고르는 글(둘 다)에 풍선과 다시 띄울 알림을 맞춤
      const OW = world("O", "1.0.0");
      const item3 = { shown: false, text: "", tooltip: "", show() { this.shown = true; }, hide() { this.shown = false; } };
      OW.api.setItem(item3);
      await pause(); OW.reinstall("v2-a.js-changed");
      OW.api.ownCodeUpkeep(false); const o1 = OW.api.ownCodeUpkeep(false), soloTip = item3.tooltip;
      const bsOut = OW.api.ownCodeFollowBridge({ stale: true, changed: ["contract-lib.js"] }, o1);
      OW.api.again();
      ok(o1 && soloTip === o1.soloKo && bsOut.stale === true && item3.tooltip === o1.bothKo && OW.warns.length === 2 && !OW.warns[0].includes("뒤에서 일하는 쪽") && OW.warns[1].includes("뒤에서 일하는 쪽도") && OW.cmds.length === 0,
        "화면 계산이 다시 본 브릿지 변화로 풍선과 다시 띄울 알림을 띠와 같은 글로 맞춤 · 관측 결과는 그대로 넘김 · 다시 불러오지 않음(검증 7회차 ③)");
      E.neighbor("tester.demo-ext-1.0.2-win32-x64", "1.0.2");
      fs.mkdirSync(path.join(E.EXTS, "tester.demo-ext-1.0.3"), { recursive: true }); // 폴더는 있는데 package.json 이 아직 없음(풀어 넣는 중 등)
      const n1 = E.api.ownNeighborMeta("1.0.1"), n2 = E.api.ownNeighborMeta("1.0.2"), n3 = E.api.ownNeighborMeta("1.0.9"), n4 = E.api.ownNeighborMeta("1.0.0"), n5 = E.api.ownNeighborMeta("1.0.3");
      ok(n1 && n1.id === "tester.demo-ext" && n1.version === "1.0.1" && n2 && n2.version === "1.0.2" && n3 === null && n4 === null && n5 === "retry",
        "옆 버전 폴더 찾기: 정확한 이름 · 플랫폼 꼬리가 붙은 이름은 찾고, 없는 버전과 자기 폴더는 없음 · 폴더는 있는데 package.json 을 못 읽으면 '다시 보기'(없음으로 기억하지 않음)");
    } finally { try { fs.rmSync(TMP7, { recursive: true, force: true }); } catch { /* 임시 폴더 */ } }
  }

  console.log("[8] 설치 도중 기존 브릿지 알림을 미룰지(bridgePromptPlan) — 사용자 결정 2026-12-14");
  {
    const T0 = Date.parse("2026-12-14T09:00:00.000Z");
    const rec = (step, why, ts) => ({ schema: "install-result-v1", ts: new Date(ts).toISOString(), version: "1.0.0", bridgeFp: "x", ext: { step, why, verified: "same", differ: 0, staleBuild: false }, screen: null });
    const base = { nowMs: T0 + 20000, firstSeenMs: T0, rec: rec("updated", null, T0 + 10000), recBad: false, lockAtMs: null, lockUnknown: false, detectorOn: true, ownAlertedAt: null, ownAlertedBoth: false, ownPending: false, ownLastJudgedAt: null };
    const P = (o) => S.bridgePromptPlan(Object.assign({}, base, o));
    const tmp = rec("not-updated", "interrupted", T0 + 1000), old = rec("updated", null, T0 - 200000);
    // 실행 사례 8개(배포 잠금 · 임시 기록 · 판정 대기 · 판정이 최종 기록보다 앞 · 기록 못 읽음의 기본 흐름은 위 [7] 의 실제 흐름 H · I · J · M · N 에서 본다)
    ok(P({ nowMs: T0 + 140000, rec: rec("updated", null, T0 + 100000), ownAlertedAt: T0 + 50000, ownAlertedBoth: true, ownLastJudgedAt: T0 + 50000 }) === "covered",
      "이 변화를 본 뒤에 '뒤에서 일하는 쪽도' 문장이 든 자기 코드 알림이 떴으면 그 알림이 대신함 — 그 알림이 최종 기록보다 먼저 떴어도 · 2분이 지난 뒤의 판단에서도(검증 7회차 ②)");
    ok(P({ nowMs: T0 + 138000, rec: rec("updated", null, T0 + 118000), ownLastJudgedAt: T0 + 115000, lockAtMs: T0 + 130000 }) === "wait",
      "2분 안에 끝난 설치를 2분이 지난 뒤의 첫 차례에 처음 판단해도 화면 쪽 판정을 기다려 알림 하나로 — 처음 본 뒤에 잡힌 잠금(다른 창의 배치 등)은 보지 않음(검증 7회차 ② · 9회차 ①)");
    ok(P({ nowMs: T0 + 115000, rec: rec("not-updated", "interrupted", T0 - 10000) }) === "wait",
      "처음 본 때보다 조금 먼저 쓴 이 설치의 임시 기록 — 처음 본 지 2분까지 미룸(검증 8회차 ①)");
    ok(P({ nowMs: T0 + 138000, rec: null, recBad: true }) === "wait" && P({ nowMs: T0 + 138000, rec: rec("updated", null, T0 + 114500), lockUnknown: true, ownPending: true }) === "wait",
      "2분이 지난 차례에 기록이나 잠금을 잠깐 못 읽어도 그 차례는 띄우지 않음(최종 기록 뒤 화면 쪽 판정을 기다리는 중 포함 · 검증 8회차 ②)");
    ok(P({ rec: old }) === "show" && P({ rec: tmp, detectorOn: false }) === "show",
      "설치가 아닌 변화(처음 본 때보다 2분 넘게 앞선 기록 · 잠금 없음) · 감지기가 꺼진 창(임시 기록이 있어도 — 검증 6회차 ⑤) → 종전대로 바로");
    ok(P({ nowMs: T0 + 121000, rec: rec("not-updated", "interrupted", T0 + 100000) }) === "show", "설치가 도는 중 처음 본 지 2분이 지나면 끝나지 않았어도 띄움(그 뒤의 첫 차례)");
  }
  console.log(`\n결과: 통과 ${pass} · 실패 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log("시험 도중 오류:", e); process.exit(1); });
