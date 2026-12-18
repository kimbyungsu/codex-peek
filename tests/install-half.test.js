// 설치가 한쪽만 됐는지 스스로 알기(D-2026-12-05-install-truth) — 사용자 지적(2026-12-05): '실행부 맞추기' 안내가 무슨 말인지 판단이 안 된다.
// 뿌리: 두 곳(화면 쪽 · 뒤에서 일하는 쪽)이 어긋났을 때 하네스가 '어느 쪽이 나중 것인지'를 몰라 내부 용어로 묻고, 단추는 방금 넣은 판을 되돌릴 수 있었다.
// ① 순수 판정(out/install-half.js) ② 설치기와 같은 식인지 ③ 확장이 켜질 때의 실제 흐름(out/extension.js 의 함수를 뽑아 임시 폴더에서 실행) ④ 배선.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const H = require(path.join(ROOT, "out", "install-half.js"));
const I = require(path.join(ROOT, "install.js"));
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
const instSrc = fs.readFileSync(path.join(ROOT, "install.js"), "utf8");
const halfSrc = fs.readFileSync(path.join(ROOT, "src", "install-half.ts"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");
const TS = "2026-12-05T04:35:10.000Z";
const rec = (o) => Object.assign({ schema: "install-result-v1", ts: TS, version: "0.1.110", bridgeFp: "fp1", ext: { step: "not-updated", why: "cli-not-found", verified: "unchecked", differ: 0, staleBuild: false }, screen: { "out/extension.js": "h1" } }, o || {});

console.log("[1] 설치 결과 기록의 꼴 검사");
{
  ok(H.parseInstallResult(rec()) !== null && H.parseInstallResult(rec()).ext.why === "cli-not-found", "바른 기록은 읽음");
  ok(H.parseInstallResult(null) === null && H.parseInstallResult("x") === null && H.parseInstallResult(rec({ schema: "other" })) === null, "꼴이 다르면 없는 것으로 봄(없음 · 글자 · 다른 종류)");
  ok(H.parseInstallResult(rec({ ts: "언젠가" })) === null && H.parseInstallResult(rec({ bridgeFp: "" })) === null && H.parseInstallResult(rec({ ext: { step: "maybe" } })) === null, "때 · 세대 · 확장 단계가 읽히지 않으면 없는 것으로 봄");
  ok(H.parseInstallResult(rec({ screen: { "../secret.js": "h" } })) === null && H.parseInstallResult(rec({ screen: { "out/sub/x.js": "h" } })) === null && H.parseInstallResult(rec({ screen: { "out/x.js": 3 } })) === null, "★화면 쪽 파일 이름은 확장 폴더의 out/ 바로 아래만 받음(폴더 밖 · 아래 폴더 · 글자 아닌 지문은 기록 전체를 버림)");
  ok(H.parseInstallResult(rec({ screen: null })).screen === null && H.parseInstallResult(rec({ screen: {} })).screen === null, "화면 쪽 지문이 없는 기록도 받음(화면 쪽은 견주지 않음)");
}

console.log("[2] 판정 — 설치가 한쪽만 됐는가");
{
  const R0 = H.parseInstallResult(rec());
  const st = (r, fp, ver, sd, bd) => H.installHalfState(r, fp, ver, sd === null ? null : Array.from({ length: sd }, (_, i) => "out/f" + i + ".js"), Array.from({ length: bd }, (_, i) => "b" + i + ".js")); // sd = 화면 쪽 파일 가운데 다른 수(null = 견주지 못함) · bd = 확장이 품은 실행 파일 가운데 그 설치가 넣은 것과 다른 수
  ok(st(null, "fp1", "0.1.110", 3, 0).state === "none" && st(R0, null, "0.1.110", 3, 0).state === "none", "기록이 없거나 지금 설치 기록을 읽지 못하면 말하지 않음");
  ok(st(R0, "fp2", "0.1.110", 3, 2).state === "none", "★그 뒤에 일하는 쪽이 다른 세대로 바뀌었으면(세대 값이 다름) 그 기록으로 말하지 않음");
  ok(st(R0, "fp1", "0.1.111", 3, 2).state === "none", "확장이 그 설치보다 새 버전이면 말하지 않음(종전 판정이 맡음)");
  ok(st(R0, "fp1", "0.1.110", 0, 0).state === "none" && st(R0, "fp1", "0.1.110", null, 0).state === "none", "같은 버전이고 견준 파일이 모두 같으면(또는 견줄 것이 없으면) 어긋남 없음 — 확장을 이번에 못 바꿨어도 이미 같은 판이면 알리지 않음");
  const a = st(R0, "fp1", "0.1.110", 2, 0), b = st(R0, "fp1", "0.1.110", 0, 3), c = st(R0, "fp1", "0.1.110", null, 3);
  ok(a.state === "half" && a.known === true && a.older === false && a.diff === 2 && a.why === "cli-not-found", "★화면 쪽 파일만 달라도 한쪽만 설치된 것으로 앎(종전에는 경보가 없었다)");
  ok(b.state === "half" && b.diff === 3 && b.bundleNames.length === 3 && b.screenNames.length === 0 && c.state === "half" && c.diff === 3, "★화면 쪽 코드는 같고 확장이 품은 실행 파일만 달라도 한쪽만 설치된 것(실행 파일만 고친 판을 넣은 경우 — 2026-11-29 의 꼴)");
  const upd = H.parseInstallResult(rec({ ext: { step: "updated", why: null, verified: "same", differ: 0 } }));
  const u = st(upd, "fp1", "0.1.110", 1, 0);
  ok(u.state === "half" && u.known === false && u.why === null, "그 설치가 화면 쪽까지 들어갔다고 적혀 있는데 지금 다르면 '그 뒤에 달라짐'(이유를 단정하지 않음)");
  const dif = st(H.parseInstallResult(rec({ ext: { step: "updated", why: null, verified: "differs", differ: 4 } })), "fp1", "0.1.110", 4, 0);
  ok(dif.state === "half" && dif.known === true && dif.why === "differs", "설치기가 견주어 다르다고 적어 둔 경우도 아는 것으로(이유 = 견주니 달랐음)");
  const old = st(H.parseInstallResult(rec({ version: "0.1.111" })), "fp1", "0.1.110", null, 0);
  ok(old.state === "half" && old.older === true && old.known === true && old.recVersion === "0.1.111" && old.extVersion === "0.1.110", "★화면 쪽이 그 설치보다 옛 버전이면 파일 수와 무관하게 한쪽만 설치된 것(버전을 올린 설치가 화면 쪽에 안 들어간 경우)");
  ok(st(H.parseInstallResult(rec({ version: "dev" })), "fp1", "0.1.110", 3, 0).state === "none", "버전을 견줄 수 없는 꼴이면 말하지 않음");
}

console.log("[3] 글과 경보 — 무엇이라고 알리나");
{
  const half = (o) => Object.assign({ state: "half", known: true, older: false, why: "cli-not-found", ts: TS, recVersion: "0.1.110", extVersion: "0.1.110", diff: 2, screenNames: ["out/x.js"], bundleNames: [] }, o || {});
  const HE = (h, bridgeNames) => H["halfEvent"](h, sha1, bridgeNames === undefined ? null : bridgeNames); // bridgeNames = 일하는 쪽 파일 가운데 화면 쪽이 가진 것과 다른 것(없으면 화면 쪽만 다른 경우)
  const e1 = HE(half());
  ok(e1.act === "reinstall" && /^install-half:/.test(e1.sig) && /설치가 한쪽만 됐어요/.test(e1.detailKo) && /VS Code 명령을 찾지 못함/.test(e1.detailKo) && e1.detailKo.includes(H.ASK_CLAUDE_KO) && !/설치를 (한 번 더|다시) 돌려/.test(e1.detailKo) && /다른 파일 2개/.test(e1.detailKo), "한쪽만 설치됨 — 하네스가 마저 넣지 않는 설치면 할 일은 하나(Claude 에게 다시 설치를 맡기기 — 사용자는 설치기를 돌릴 수 없다 · 2026-12-18) · 이유와 다른 파일 수를 적음 · 덮는 단추 없음(act = reinstall)");
  ok(!/실행부|브릿지|세대|확장이 품은/.test(e1.detailKo) && /The install reached only one side/.test(e1.detailEn), "★글에 내부 용어(실행부 · 브릿지 · 세대 · 확장이 품은 사본)가 없음 · 영문도 같은 뜻");
  const w = H.whenText(TS), d = new Date(TS);
  ok(w.ko === `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` && e1.detailKo.includes(w.ko) && H.whenText("x").ko === "지난", "설치한 때를 이 PC 의 시각으로 적음(읽지 못하면 '지난')");
  const e2 = HE(half({ known: false, why: null }));
  ok(/설치한 판과 달라요/.test(e2.detailKo) && /다른 VS Code 에 들어갔을 수 있어요/.test(e2.detailKo) && !/한쪽만 됐어요/.test(e2.detailKo) && e2.act === "reinstall" && !/맞추기/.test(e2.detailKo), "그 뒤에 달라진 경우는 단정하지 않고 가능성을 말함(일하는 쪽 파일이 같으면 덮는 단추가 쓸모없으니 내지 않음)");
  const e2b = HE(half({ known: false, why: null }), ["a.js"]);
  ok(e2b.act === "sync" && e2b.detailKo.includes(H.ASK_CLAUDE_KO) && /지금 이 확장이 가진 판을 쓰려면 '화면 쪽 것으로 맞추기'/.test(e2b.detailKo) && /따로 보관해 두고/.test(e2b.detailKo) && e2b.sig !== e2.sig, "★그 뒤에 달라졌고 일하는 쪽 파일도 다르면 두 길을 함께 적고 덮는 단추를 냄(어느 쪽이 나중인지 모르는 경우의 종전 길을 없애지 않음)");
  ok(HE(half(), ["a.js"]).act === "reinstall" && !/맞추기/.test(HE(half(), ["a.js"]).detailKo) && HE(half({ older: true, known: false, why: null, recVersion: "0.1.111" }), ["a.js"]).act === "reinstall", "★★그 설치가 화면 쪽에 들어가지 않았다고 기록이 말해 주면(또는 화면 쪽이 옛 버전이면) 일하는 쪽 파일이 달라도 덮는 단추를 내지 않음");
  const e3 = HE(half({ older: true, recVersion: "0.1.111" })), e4 = HE(half({ older: true, known: false, why: null, recVersion: "0.1.111" }));
  ok(/버전 0\.1\.111/.test(e3.detailKo) && /버전 0\.1\.110/.test(e3.detailKo) && /옛 버전이에요/.test(e4.detailKo), "옛 버전일 때는 두 버전을 적음");
  ok(/이유: 설치가 끝나기 전에 멈춤/.test(HE(half({ why: "interrupted" })).detailKo) && /stopped before it finished/.test(HE(half({ why: "interrupted" })).detailEn), "설치가 중간에 끊긴 경우(임시 기록)의 이유도 글로 적음");
  ok(HE(half({ why: "없는-열쇠" })).detailKo.includes("이유가 기록되지 않음") && HE(half({ diff: 3 })).sig !== e1.sig && HE(half({ known: false })).sig !== e1.sig, "모르는 이유 열쇠는 '기록되지 않음' · 다른 파일 수나 아는 정도가 달라지면 다른 경보");
  ok(HE(half(), ["a.js"]).sig !== HE(half(), ["b.js"]).sig && HE(half({ known: false, why: null }), ["a.js"]).sig !== HE(half({ known: false, why: null }), ["b.js"]).sig && HE(half({ screenNames: ["out/x.js"] })).sig !== HE(half({ screenNames: ["out/y.js"] })).sig && HE(half(), ["b.js", "a.js"]).sig === HE(half(), ["a.js", "b.js"]).sig, "★★한쪽만 설치됨 경보도 다른 파일의 이름까지 구분(일하는 쪽 · 화면 쪽 모두 — 수만 같고 파일이 다르면 다른 경보 · 순서는 무관 · 구현 검증 1회차 지적)");
  ok(HE(half({ bundleNames: ["a.js"] })).sig !== HE(half({ bundleNames: ["b.js"] })).sig && HE(half({ bundleNames: ["a.js"] })).sig !== HE(half()).sig && HE(half({ bundleNames: ["b.js", "a.js"] })).sig === HE(half({ bundleNames: ["a.js", "b.js"] })).sig && HE(half({ bundleNames: ["a.js"] })).sig !== HE(half(), ["a.js"]).sig, "한쪽만 설치됨 경보는 확장이 품은 실행 파일 가운데 다른 것의 이름으로도 구분(일하는 쪽의 다른 파일과는 따로 · 순서 무관)");
  const p1 = H.plainDriftEvent("0.1.110", ["b.js", "a.js"], sha1), p2 = H.plainDriftEvent("0.1.110", ["a.js", "b.js"], sha1), p3 = H.plainDriftEvent("0.1.110", ["a.js", "c.js"], sha1);
  ok(p1.act === "sync" && p1.sig === p2.sig && p1.sig !== p3.sig && /^bridge-drift:0\.1\.110:2:[0-9a-f]{8}$/.test(p1.sig), "★어느 쪽이 나중인지 모를 때의 경보는 다른 파일의 이름까지 구분(수만 같고 파일이 다르면 다른 경보 · 순서는 무관)");
  ok(/두 곳에 들어 있어요/.test(p1.detailKo) && /어느 쪽이 나중 것인지 알 수 없어서/.test(p1.detailKo) && /'화면 쪽 것으로 맞추기'/.test(p1.detailKo) && /따로 보관해 두고/.test(p1.detailKo) && !/실행부|브릿지|세대/.test(p1.detailKo), "모를 때의 글 — 두 곳이 있다는 것 · 모른다는 사실 · 단추가 하는 일과 보관을 쉬운 말로");
  // [2026-12-18 사용자 지적 — 사용자는 설치기를 돌릴 수 없다(창 다시 불러오기 · VS Code 다시 열기 · Claude 에게 말하기뿐)] 할 일은 하네스의 처지로 정한다
  const noRun = /설치를 (한 번 더|다시) 돌려|installer (once more|again)|run the installer/;
  const sc = H.halfEvent(half(), sha1, null, "completing"), sg = H.halfEvent(half(), sha1, null, "gave-up"), sa = H.halfEvent(half(), sha1, null, null);
  ok(/스스로 마저 바꾸는 중이에요 — 하실 일은 없어요/.test(sc.detailKo) && /'창 다시 불러오기' 알림/.test(sc.detailKo) && !sc.detailKo.includes(H.ASK_CLAUDE_KO) && /nothing for you to do/.test(sc.detailEn)
    && /VS Code 를 완전히 닫았다가 다시 열어 주세요 — 열면 하네스가 다시 해 봐요/.test(sg.detailKo) && sg.detailKo.includes(H.ASK_CLAUDE_KO) && sg.detailEn.includes(H.ASK_CLAUDE_EN)
    && /스스로 마저 바꿀 수 없어요/.test(sa.detailKo) && sa.detailKo.includes(H.ASK_CLAUDE_KO) && /Reinstall the harness/.test(sa.detailEn)
    && [sc, sg, sa].every((e) => e.act === "reinstall" && !noRun.test(e.detailKo + e.detailEn) && /이유: VS Code 명령을 찾지 못함/.test(e.detailKo)), "★★한쪽만 설치됨의 할 일은 하네스의 처지대로 — 마저 바꾸는 중(하실 일 없음 · 끝나면 창 다시 불러오기 알림) · 해 봤는데 못 함(VS Code 를 닫았다 열면 다시 해 봄 → 그래도면 Claude 에게) · 마저 넣지 않는 설치(Claude 에게) · 셋 다 이유는 그대로 · 어느 글에도 설치를 돌리라는 말이 없음(영문 포함)");
  ok([sc, sg, sa].map((e) => H.halfSigKey(e.sig).tag).join("") === "cga" && H.halfSigKey(sc.sig).ts === TS && new Set([sc.sig, sg.sig, sa.sig]).size === 3 && H.halfSigKey("install-half:" + TS + ":k:s:2:n:abcd1234").tag === "" && H.halfSigKey("install-half:" + TS + ":k:s:2:n:abcd1234").ts === TS && H.halfSigKey("bridge-drift:0.1.110:1:abcd1234") === null && H.halfSigKey(H.halfEvent(half({ known: false, why: null }), sha1, null, "completing").sig).tag === "a", "할 일 갈래가 경보 구분 값 끝에 붙음(갈래가 바뀌면 새 경보) · 옛 꼴(갈래 없음)도 그 설치의 시각은 읽힘 · 그 뒤에 달라진 경우(기록이 '화면 쪽까지 들어감')는 언제나 Claude 에게");
  const ck = H.halfEvent(half({ why: "target-checkout" }), sha1, null, null);
  ok(/Claude 대화에 「브릿지 확장 작업 폴더를 설치한 판으로 맞춰 줘」/.test(ck.detailKo) && /설치기의 끝줄/.test(ck.detailKo) && /덮지 않으므로/.test(ck.detailKo) && !/git pull|npm run compile|터미널/.test(ck.detailKo + ck.detailEn) && /Claude 가 하네스를 설치했다면/.test(p1.detailKo) && p1.detailKo.includes(H.ASK_CLAUDE_KO) && !noRun.test(ck.detailKo + ck.detailEn + p1.detailKo + p1.detailEn + e2b.detailKo + e2b.detailEn + e3.detailKo + e3.detailEn + e4.detailKo + e4.detailEn), "작업 폴더였던 설치도 사용자에게 명령을 시키지 않고 그 폴더를 맞추는 일을 Claude 에게 맡김(다시 설치해도 덮지 않음 · 어느 폴더인지는 설치기의 끝줄 · 구현 검증 2026-12-18 1회차) · 모를 때의 글 · 그 뒤에 달라진 경우 · 옛 버전 경우도 설치를 돌리라는 말 대신 Claude 에게 맡김");
  ok(H.composeDriftEvents("0.1.110", null, half(), sha1, "gave-up")[0].sig === sg.sig && H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 0 }, half(), sha1, "completing")[0].detailKo.includes("하실 일은 없어요") && H.composeDriftEvents("0.1.110", null, half(), sha1)[0].sig === sa.sig, "남길 경보를 고를 때 하네스의 처지를 그 경보의 글까지 넘김(넘기지 않으면 Claude 에게 맡기는 글)");
  const none = { state: "none" };
  ok(H.composeDriftEvents("0.1.110", null, none, sha1).length === 0, "차이도 없고 한쪽만 설치된 것도 아니면 남길 경보 없음(남아 있던 것은 지워짐)");
  ok(H.composeDriftEvents("0.1.110", null, half(), sha1)[0].act === "reinstall", "일하는 쪽은 같고 화면 쪽만 다르면 한쪽만 설치됨");
  ok(H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 0 }, half(), sha1)[0].act === "reinstall" && H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 0 }, half(), sha1).length === 1, "★자동으로 맞출 수 없는 차이 + 기록이 말해 줌 + 손댄 흔적 없음 → 한쪽만 설치됨 한 건(덮는 단추를 내지 않음)");
  ok(H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 1 }, half(), sha1)[0].act === "sync" && H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: null }, half(), sha1)[0].act === "sync", "★손댄 흔적이 있거나 셀 수 없으면 기록이 있어도 모르는 것으로 묻는다");
  ok(H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 0 }, none, sha1)[0].act === "sync", "기록으로 말할 수 없으면 종전처럼 묻는다(쉬운 말로)");
  ok(H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 0 }, half({ known: false, why: null }), sha1)[0].act === "sync" && /^install-half:/.test(H.composeDriftEvents("0.1.110", { names: ["a.js"], mismatch: 0 }, half({ known: false, why: null }), sha1)[0].sig) && H.composeDriftEvents("0.1.110", null, half({ known: false, why: null }), sha1)[0].act === "reinstall", "그 뒤에 달라진 경우: 일하는 쪽 파일도 다르면 단추를 내고, 화면 쪽만 다르면 내지 않음");
}

console.log("[4] 설치기와 같은 식 · 이유 열쇠가 양쪽에 모두 있음");
{
  const files = { "b.js": "22", "a.js": "11" };
  ok(H.bridgeGenerationFp(files, sha1) === I.bridgeGenerationFp(files) && H.bridgeGenerationFp({ "a.js": "11", "b.js": "22" }, sha1) === I.bridgeGenerationFp(files) && H.bridgeGenerationFp({ "a.js": "12", "b.js": "22" }, sha1) !== I.bridgeGenerationFp(files), "★세대 값은 설치기와 확장이 같은 식(순서 무관 · 지문 하나만 달라도 다른 값)");
  const cased = { "B.JS": "22", "A.js": "11" };
  ok(H.bridgeGenerationFp(cased, sha1) === H.bridgeGenerationFp(files, sha1) && I.bridgeGenerationFp(cased) === I.bridgeGenerationFp(files) && H.bridgeGenerationFp(cased, sha1) === I.bridgeGenerationFp(cased) && H.bridgeGenerationFp({ "a.js": "11", "b.js": "22", "c.js": "33" }, sha1) !== H.bridgeGenerationFp(files, sha1), "★세대 값은 이름의 대소문자를 가리지 않음 — 설치기와 확장 두 식 모두(이름이 하나 더 있으면 다른 값)");
  ok(H.verLt("0.1.109", "0.1.110") && !H.verLt("0.1.110", "0.1.110") && !H.verLt("dev", "0.1.110"), "버전 비교(읽지 못하면 거짓)");
  const whys = [...instSrc.matchAll(/step\((?:true|false), "not-updated", "([a-z-]+)"\)/g)].map((m) => m[1]);
  const uniq = [...new Set(whys)];
  ok(uniq.length === 9 && uniq.every((k) => (halfSrc.match(new RegExp('"' + k + '": "', "g")) || []).length === 2), "설치기가 돌려주는 '못 바꾼 이유' 아홉 가지가 모두 확장의 글 표(한글 · 영문 두 표)에 있음(" + uniq.join(" · ") + ")");
  const okWhys = [...new Set([...instSrc.matchAll(/step\(true, "not-updated", "([a-z-]+)"\)/g)].map((m) => m[1]))];
  ok(okWhys.length === 7 && okWhys.every((k) => Array.isArray(I.EXT_WHY_TEXT[k]) && I.EXT_WHY_TEXT[k].length === 2), "설치는 이어지지만 화면 쪽을 못 바꾼 일곱 가지 이유마다 끝줄의 '이유 · 할 일'이 있음(" + okWhys.join(" · ") + ")");
}

// ── 확장이 켜질 때의 실제 흐름 — out/extension.js 의 함수를 뽑아 임시 폴더에서 돌린다 ──
const pick = (name) => {
  const b = outSrc.indexOf("function " + name + "(");
  const e = outSrc.indexOf("\nfunction ", b + 10);
  if (b < 0 || e < 0) throw new Error("함수를 찾지 못함: " + name);
  return outSrc.slice(b, e);
};
const FUNCS = ["versionLt", "decideManualBridgeSync", "syncBridgeDriftEvents", "clearBridgeDriftEventsEverywhere", "installHalfNow", "finishBridgeDriftEvents", "forceSyncBridgeRuntime", "deployBridgeRuntime", "bundleDriftScan", "bundleDriftFiles", "driftForeignCount", "maniTable", "unionNames", "askOutcome", "extFileState", "writeDeployManifest", "manifestSays", "settleManagedManifest", "pressSyncBridge", "backupRuntimeForPress", "runtimeFileHere"];
// (sha1Hex 는 clearBridgeDriftEventsEverywhere 바로 뒤의 한 줄이라 그 함수를 뽑을 때 함께 온다)
const BODY = FUNCS.map(pick).join("\n") + "\nreturn { deployBridgeRuntime, forceSyncBridgeRuntime, clearBridgeDriftEventsEverywhere, pressSyncBridge, syncBridgeDriftEvents };";
const SCRIPTS = ["a.js", "b.js"];
function world(name, scripts) { // scripts = 이 세계의 실행 파일 이름들(주지 않으면 a.js · b.js)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cb_half_" + name + "_"));
  const home = path.join(dir, "home"), ext = path.join(dir, "ext");
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(path.join(ext, "bridge"), { recursive: true }); fs.mkdirSync(path.join(ext, "out"), { recursive: true });
  const w = { dir, home, ext, events: [], ws: path.join(dir, "projA"), failWrite: false, failWriteOn: new Set(), ver: "0.1.110", busy: new Map(), skip: new Map(), reads: [] };
  // busy = 경로 → 남은 읽기 실패 횟수. 파일은 그대로 있는데 이번에는 읽히지 않는 경우(잠겨 있음 등 · 쓰기와 지우기는 됨)를 만든다
  // skip = 경로 → 실패시키기 전에 그대로 통과시킬 읽기 횟수(같은 켜짐의 둘째 · 셋째 읽기만 실패시키려고) · reads = 읽으려 한 경로의 기록
  // failWriteOn = 쓰기가 실패하는 경로들(그 파일만 잠겨 있어 쓰지 못하는 경우 · failWrite 는 모든 쓰기 실패)
  const wfs = Object.create(fs);
  wfs.readFileSync = (p, ...a) => {
    const k = path.resolve(String(p)), left = w.busy.get(k) || 0, pass = w.skip.get(k) || 0;
    w.reads.push(k);
    if (left > 0 && pass > 0) { w.skip.set(k, pass - 1); return fs.readFileSync(p, ...a); }
    if (left > 0) { w.busy.set(k, left - 1); const e = new Error("EBUSY: resource busy or locked, open '" + k + "'"); e.code = "EBUSY"; throw e; }
    return fs.readFileSync(p, ...a);
  };
  // statBusy = 경로 → 남은 '있는지 조회' 실패 횟수(파일은 그대로 있고 읽히기도 하는데 이번에는 조회만 실패한다) · statSkip = 실패시키기 전에 그대로 통과시킬 조회 횟수
  w.statBusy = new Map(); w.statSkip = new Map();
  wfs.statSync = (p, ...a) => {
    const k = path.resolve(String(p)), left = w.statBusy.get(k) || 0, pass = w.statSkip.get(k) || 0;
    if (left > 0 && pass > 0) { w.statSkip.set(k, pass - 1); return fs.statSync(p, ...a); }
    if (left > 0) { w.statBusy.set(k, left - 1); const e = new Error("EBUSY: resource busy or locked, stat '" + k + "'"); e.code = "EBUSY"; throw e; }
    return fs.statSync(p, ...a);
  };
  // failCopy = 보관 폴더로의 복사가 실패한다(지금 파일을 보관하지 못하는 경우)
  wfs.copyFileSync = (...a) => { if (w.failCopy) { const e = new Error("EBUSY: resource busy or locked, copyfile"); e.code = "EBUSY"; throw e; } return fs.copyFileSync(...a); };
  // unlinkBusy = 경로 → 남은 지우기 실패 횟수(배포 잠금 파일을 지우지 못하는 경우) · unlinkSkip = 실패시키기 전에 그대로 통과시킬 지우기 횟수(누름의 둘째 잠금을 풀 때만 실패시키려고)
  // unlinkGone = 지우려는 순간 이미 없어진 경로들(한 번만 — 파일을 실제로 없애고 '없다'는 오류를 돌려준다)
  w.unlinkBusy = new Map(); w.unlinkSkip = new Map(); w.unlinkGone = new Set();
  wfs.unlinkSync = (p, ...a) => {
    const k = path.resolve(String(p)), left = w.unlinkBusy.get(k) || 0, pass = w.unlinkSkip.get(k) || 0;
    if (w.unlinkGone.has(k)) { w.unlinkGone.delete(k); try { fs.unlinkSync(p); } catch { /* 이미 없음 */ } const e = new Error("ENOENT: no such file or directory, unlink '" + k + "'"); e.code = "ENOENT"; throw e; }
    if (left > 0 && pass > 0) { w.unlinkSkip.set(k, pass - 1); return fs.unlinkSync(p, ...a); }
    if (left > 0) { w.unlinkBusy.set(k, left - 1); const e = new Error("EBUSY: resource busy or locked, unlink '" + k + "'"); e.code = "EBUSY"; throw e; }
    return fs.unlinkSync(p, ...a);
  };
  const hookSetup = { BRIDGE_SCRIPTS: scripts || SCRIPTS, atomicWriteFile: (p, body) => { if (w.failWrite || w.failWriteOn.has(path.resolve(String(p)))) return false; fs.writeFileSync(p, body); return true; } };
  const vscode = { workspace: { get workspaceFolders() { return w.ws ? [{ uri: { fsPath: w.ws } }] : undefined; } } };
  // 배포 잠금은 실제 함수를 쓴다(산출물에서 뽑아 이 세계의 파일 계층에 묶는다) — 잠금 파일을 만들고 · 확인하고 · 지우는 일도 켜짐과 누름의 일부다
  // (구현 검증 14회차: 이 자리에 바로 실행하는 대역을 써서, 잠금을 풀 때의 확인 읽기가 실패하는 경우를 한 번도 돌려 보지 못했다).
  const realLock = new Function("fs", "path", "crypto", "BRIDGE_DIR", pick("withDeployLockSync") + "\nreturn withDeployLockSync;")(wfs, path, crypto, home);
  w.lockP = path.resolve(path.join(home, ".deploy.lock"));
  // screenSelfMode = 하네스가 그 설치를 스스로 마저 넣는 처지(경보의 할 일 갈래 · D-2026-12-18) — 이 세계에서는 마저 넣기가 돌지 않으므로 w.self 로 정한다(기본 = 없음 → Claude 에게 맡기는 글)
  // readIntegrityStrict = 경보 장부 읽기(없음과 읽지 못함을 가름) — w.strictFail 이면 이번에 읽지 못한 것(통째로 다시 쓰는 쪽이 쓰지 않는지 본다 · 구현 검증 2026-12-18 2회차)
  const fns = new Function("fs", "path", "crypto", "hookSetup", "vscode", "install_half_1", "BRIDGE_DIR", "BRIDGE_STAMP", "INTEGRITY_FILE", "withDeployLockSync", "withIntegrityLockExt", "readIntegrity", "atomicWrite", "tE", "normWs", "screenSelfMode", "readIntegrityStrict", BODY)(
    wfs, path, crypto, hookSetup, vscode, H, home, path.join(home, ".bridge-deployed-by.json"), "INTEGRITY", realLock, (f) => f(), () => w.events, (_f, json) => { w.events = JSON.parse(json).events; return true; }, (ko) => ko, (s) => String(s).toLowerCase(), (ts) => (w.self ? w.self(ts) : null), () => (w.strictFail ? null : w.events));
  w.setExt = (bridge, out, ver) => {
    if (ver) w.ver = ver;
    fs.writeFileSync(path.join(ext, "package.json"), JSON.stringify({ version: w.ver }));
    for (const f of Object.keys(bridge)) fs.writeFileSync(path.join(ext, "bridge", f), bridge[f]);
    for (const f of Object.keys(out)) fs.writeFileSync(path.join(ext, "out", f), out[f]);
  };
  w.setHome = (files) => { for (const f of Object.keys(files)) fs.writeFileSync(path.join(home, f), files[f]); };
  // 설치기가 한 일: 일하는 쪽에 파일을 넣고 설치 기록을 쓰고 표식을 지우고 설치 결과 기록을 남김(install.js 의 식으로)
  w.install = (bridge, screen, o) => {
    w.setHome(bridge);
    const files = {}; for (const f of Object.keys(bridge)) files[f] = sha1(bridge[f]);
    fs.writeFileSync(path.join(home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: (o && o.version) || "0.1.110", ts: TS, files }));
    try { fs.unlinkSync(path.join(home, ".bridge-deployed-by.json")); } catch { /* 없음 */ }
    if (o && o.noRecord) { try { fs.unlinkSync(path.join(home, "install-result.json")); } catch { /* 없음 */ } return; }
    const sc = {}; for (const f of Object.keys(screen)) sc["out/" + f] = sha1(screen[f]);
    fs.writeFileSync(path.join(home, "install-result.json"), JSON.stringify({ schema: "install-result-v1", ts: TS, version: (o && o.version) || "0.1.110", bridgeFp: I.bridgeGenerationFp(files),
      ext: { step: (o && o.step) || "not-updated", why: o && o.step === "updated" ? null : ((o && o.why) || "cli-not-found"), verified: (o && o.verified) || "unchecked", differ: 0, staleBuild: false }, screen: sc }));
  };
  w.open = () => fns.deployBridgeRuntime({ extensionPath: ext, extension: { packageJSON: { version: w.ver } } });
  w.sync = () => fns.forceSyncBridgeRuntime(ext);
  w.press = () => fns.pressSyncBridge(ext); // 경고 띠의 덮는 단추를 누름(실제 처리 함수 그대로)
  w.syncDrift = (drifts, soft) => fns.syncBridgeDriftEvents(w.ws, drifts, !!soft); // 경보 맞추기(켜질 때의 배치 끝이 부르는 실제 함수)
  w.clearAll = () => fns.clearBridgeDriftEventsEverywhere();
  w.homeFile = (f) => fs.readFileSync(path.join(home, f), "utf8");
  w.stamp = () => fs.existsSync(path.join(home, ".bridge-deployed-by.json"));
  w.drift = () => w.events.filter((e) => e.kind === "bridge-drift");
  w.done = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무해 */ } };
  return w;
}

console.log("[5] (실행) 설치가 일하는 쪽에만 들어간 뒤 창이 켜짐 — 한쪽만 설치됨으로 알리고 덮지 않음");
{
  const w = world("half");
  w.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X1" });           // 화면 쪽 = 옛 판
  w.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });          // 설치기: 일하는 쪽에 새 판(A2) · 화면 쪽은 못 바꿈(code 명령 못 찾음)
  w.open();
  const d = w.drift();
  ok(d.length === 1 && d[0].act === "reinstall" && /설치가 한쪽만 됐어요/.test(d[0].detailKo) && /VS Code 명령을 찾지 못함/.test(d[0].detailKo) && /다른 파일 2개/.test(d[0].detailKo) && d[0].workspace === w.ws && d[0].ack === false, "★★한쪽만 설치됨 한 건(이유 · 다른 파일 수 = 화면 쪽 1 + 실행 파일 1) — 덮는 단추를 내지 않는 경보");
  ok(w.homeFile("a.js") === "A2" && !w.stamp(), "★★방금 넣은 새 판을 건드리지 않음(일하는 쪽 파일 그대로 · 표식 없음)");
  const id = d[0].id; w.events[0].ack = true;
  w.open();
  ok(w.drift().length === 1 && w.drift()[0].id === id && w.drift()[0].ack === true, "같은 상태로 다시 켜지면 같은 경보를 유지(확인함도 그대로 — 되풀이해 알리지 않음)");
  // 설치를 한 번 더 돌려 화면 쪽까지 들어감
  w.setExt({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
  w.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
  w.open();
  ok(w.drift().length === 0 && w.stamp(), "★설치를 한 번 더 돌려 두 곳이 같아지면 경보가 스스로 사라짐");
  w.done();
}

console.log("[6] (실행) 일하는 쪽은 같고 화면 쪽 코드만 옛 판 — 종전에는 경보가 없던 경우");
{
  const w = world("screen");
  w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X1" });
  w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X2" });           // 실행 파일은 그대로 · 화면 쪽 코드만 새 판인 설치가 화면 쪽에 안 들어감
  const maniBefore = w.homeFile("deploy-manifest.json");
  w.open();
  ok(w.drift().length === 1 && w.drift()[0].act === "reinstall" && /다른 파일 1개/.test(w.drift()[0].detailKo) && !w.stamp() && w.homeFile("deploy-manifest.json") === maniBefore, "★★화면 쪽만 다른 판이어도 한쪽만 설치됨으로 알림 — 두 벌의 실행 파일이 같아도 한쪽만 설치됨인 동안에는 표식과 설치 기록을 쓰지 않음(그 설치와의 묶음을 지킨다)");
  const id = w.drift()[0].id; w.events.forEach((e) => { if (e.id === id) e.ack = true; });
  w.open();
  ok(w.drift().length === 1 && w.drift()[0].id === id && w.drift()[0].ack === true && !w.stamp(), "★다시 켜져도 같은 경보가 유지됨(확인함도 그대로)");
  w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X2" });           // 화면 쪽까지 새 판이 들어감
  w.open();
  ok(w.drift().length === 0 && w.stamp(), "화면 쪽이 그 설치와 같아지면 사라지고, 그때 표식을 씀(다음 업데이트부터 자동)");
  w.open(); // 표식이 있는 채로 다시 켜짐(모두 같음으로 끝나는 갈래)
  ok(w.drift().length === 0 && w.stamp(), "표식이 생긴 뒤 다시 켜져도 알리지 않음");
  w.done();
}

console.log("[7] (실행) 기록으로 말할 수 없는 어긋남 — 쉬운 말로 묻고 덮는 단추를 냄");
{
  const w = world("plain");
  w.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X1" });
  w.install({ "a.js": "A2", "b.js": "B" }, {}, { noRecord: true });     // 설치 결과 기록이 없는 옛 설치기
  w.open();
  const d = w.drift();
  ok(d.length === 1 && d[0].act === "sync" && /어느 쪽이 나중 것인지 알 수 없어서/.test(d[0].detailKo) && /^bridge-drift:0\.1\.110:1:/.test(d[0].sig) && w.homeFile("a.js") === "A2", "★설치 결과 기록이 없으면 모르는 것으로 묻는다(자동으로 덮지 않음)");
  // 확인함 뒤에 '다른 파일'이 달라지면(수는 같음) 새 경보
  w.events[0].ack = true; const id = d[0].id;
  w.setHome({ "a.js": "A1", "b.js": "B9" });
  fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: "0.1.110", ts: TS, files: { "a.js": sha1("A1"), "b.js": sha1("B9") } }));
  w.open();
  ok(w.drift().length === 1 && w.drift()[0].id !== id && w.drift()[0].ack === false, "★★확인함을 누른 뒤 다른 파일이 달라지면(다른 파일 수는 같아도) 확인하지 않은 새 경보가 생김");
  // 손댄 흔적: 설치 결과 기록이 있어도 일하는 쪽 파일이 설치 기록과 다르면 모르는 것으로
  w.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
  w.setHome({ "a.js": "A2-손봄" });
  w.open();
  ok(w.drift().length === 1 && w.drift()[0].act === "sync", "★설치한 뒤 일하는 쪽 파일을 손으로 고쳤으면(설치 기록과 다름) 기록이 있어도 '한쪽만 설치됨'이라고 단정하지 않음");
  // 맞추기 단추: 일하는 쪽을 화면 쪽 것으로 · 지금 파일은 보관 · 그 뒤 경보는 어느 프로젝트 것이든 지움
  w.events.push({ id: "other", ack: false, kind: "bridge-drift", severity: "warning", workspace: path.join(w.dir, "projB"), sig: "bridge-drift:0.1.110:1:deadbeef" }, { id: "keep", ack: false, kind: "verdict-nonclean", severity: "error", workspace: w.ws });
  const r = w.sync();
  w.clearAll();
  const bak = r.backup && fs.existsSync(path.join(r.backup, "a.js")) ? fs.readFileSync(path.join(r.backup, "a.js"), "utf8") : null;
  ok(r.ok === true && w.homeFile("a.js") === "A1" && bak === "A2-손봄" && w.drift().length === 0 && w.events.length === 1 && w.events[0].id === "keep", "★★맞추기: 일하는 쪽이 화면 쪽 것으로 바뀌고 바꾸기 전 파일은 보관됨 · 다른 프로젝트 앞으로 남은 같은 경보도 지워짐(다른 종류의 경보는 그대로)");
  w.open();
  ok(w.drift().length === 0, "맞춘 뒤 다시 켜져도 알리지 않음(일하는 쪽이 다른 세대가 됐으므로 옛 설치 결과 기록으로 말하지 않는다)");
  w.done();
}

console.log("[8] (실행) 묻지 않는 경우와 건드리지 않는 경우");
{
  // 확장이 더 새 버전이고 손댄 흔적이 없음 → 묻지 않고 맞춤(종전 그대로) · 옛 설치 결과 기록으로 알리지 않음
  const w = world("auto");
  w.setExt({ "a.js": "A3", "b.js": "B" }, { "x.js": "X3" }, "0.1.111");
  w.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
  w.events.push({ id: "old", ack: false, kind: "bridge-drift", severity: "warning", workspace: w.ws, sig: "bridge-drift:0.1.110:1" });
  w.open();
  ok(w.homeFile("a.js") === "A3" && w.stamp() && w.drift().length === 0, "확장이 새 버전이면 묻지 않고 맞추고 남아 있던 경보를 지움(종전 그대로)");
  w.done();
  // 표식이 있고 모두 같음 — 종전에는 남은 경보를 지우지 않았다
  const v = world("stale");
  v.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  v.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
  v.open();
  v.events.push({ id: "left", ack: false, kind: "bridge-drift", severity: "warning", workspace: v.ws, sig: "bridge-drift:0.1.110:1" });
  v.open();
  ok(v.stamp() && v.drift().length === 0, "★★두 벌이 이미 같은데 남아 있던 경보(다른 창에서 맞춘 뒤의 것)는 이 창이 다시 켜질 때 지워짐");
  // 그 설치는 화면 쪽까지 들어갔다고 적혀 있는데, 그 뒤에 확장이 다른 판으로 바뀜(확장이 품은 실행 파일이 일하는 쪽과 다름) — 어느 쪽이 나중인지 모르는 경우
  v.setExt({ "a.js": "A-다른판", "b.js": "B" }, { "x.js": "X" });
  v.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
  v.open();
  ok(v.drift().length === 1 && v.drift()[0].act === "sync" && /^install-half:/.test(v.drift()[0].sig) && /그 설치는 화면 쪽까지 들어갔다고 기록돼 있어요/.test(v.drift()[0].detailKo) && /'화면 쪽 것으로 맞추기'를 누르세요/.test(v.drift()[0].detailKo) && v.homeFile("a.js") === "A", "★(실행) 그 뒤에 달라진 경우는 단정하지 않고 두 길을 적으며 덮는 단추를 냄(자동으로 덮지는 않음)");
  const idU = v.drift()[0].id; v.events.forEach((e) => { if (e.id === idU) e.ack = true; });
  v.setExt({ "a.js": "A", "b.js": "B-다른판" }, { "x.js": "X" });
  v.open();
  ok(v.drift().length === 1 && v.drift()[0].id !== idU && v.drift()[0].ack === false && v.drift()[0].act === "sync", "★★(실행) 그 경보를 확인함으로 닫은 뒤 다른 파일이 달라지면(다른 파일 수는 같아도) 확인하지 않은 새 경보가 생김(구현 검증 1회차의 순서)");
  v.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  // 화면 쪽이 그 설치보다 옛 버전
  v.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { version: "0.1.111" });
  v.open();
  ok(v.drift().length === 1 && /버전 0\.1\.111/.test(v.drift()[0].detailKo) && /버전 0\.1\.110/.test(v.drift()[0].detailKo) && v.drift()[0].act === "reinstall", "★버전을 올린 설치가 화면 쪽에 들어가지 않은 경우도 한쪽만 설치됨(두 버전을 적음)");
  // 배치가 실패하면(파일을 쓰지 못함) 경보를 건드리지 않음 — 전에 남은 다른 꼴의 경보가 하나 더 있어도 그대로(가리지 못했으므로 지우지도 않는다)
  // (표식이 있는 길에서 본다 — 두 곳이 같아진 설치 뒤 확장이 표식을 쓴 상태)
  v.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
  v.open();
  ok(v.stamp() && v.drift().length === 0, "(전제) 두 곳이 같아지면 옛 버전 경보가 사라지고 표식을 씀");
  v.events.push({ id: "undecided", ack: false, kind: "bridge-drift", severity: "warning", workspace: v.ws, sig: "bridge-drift:0.1.110:1:0badc0de", act: "sync" });
  const before = JSON.stringify(v.events);
  fs.unlinkSync(path.join(v.home, "a.js")); v.failWrite = true;
  v.open();
  ok(JSON.stringify(v.events) === before, "★배치가 실패해 이번에는 가리지 못했으면 경보를 건드리지 않음(지우지도 새로 만들지도 않음)");
  v.failWrite = false;
  // 가림은 '견준 결과'에 달려 있다(구현 검증 1회차 — 무엇이 '가리지 못함'인지를 분명히): 두 벌이 같다고 견준 뒤 표식 쓰기만 실패해도 남은 경보는 지운다(두 벌은 같다)
  const s = world("stampfail");
  s.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  s.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
  s.events.push({ id: "left3", ack: false, kind: "bridge-drift", severity: "warning", workspace: s.ws, sig: "bridge-drift:0.1.110:1:0badc0de", act: "sync" });
  s.failWriteOn.add(path.resolve(path.join(s.home, ".bridge-deployed-by.json")));   // 표식 쓰기만 실패(설치 기록은 쓰인다 — 모든 쓰기를 실패시키면 설치 기록 쓰기가 먼저 실패해 다른 규칙에 든다: 아래 promote_manifest_clear)
  const sr = s.open();
  ok(sr === false && !s.stamp() && s.drift().length === 0, "두 벌이 같다고 견준 뒤 표식 쓰기만 실패한 경우: 배치 함수는 실패를 돌려주지만, 남아 있던 경보는 지움(두 벌이 같다는 가림은 그대로다)");
  s.failWriteOn.clear();
  s.failWrite = false;
  // 묻는 갈래에서 없는 파일 채우기가 실패한 켜짐 — 기록이 말해 주는 한쪽만 설치됨이면 할 일이 '설치를 한 번 더'로 확실하므로 그 경보가 있게 하고, 덮는 단추가 달린 옛 경보는 걷어 낸다
  // (채우기가 온전히 되지 않은 켜짐은 '견줄 사본이 읽히지 않은 켜짐'과 같은 규칙으로 가린다 — 할 일이 확실하지 않은 꼴이면 경보를 건드리지 않는다: 아래 6회차의 시험)
  s.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X1" });
  s.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
  fs.unlinkSync(path.join(s.home, "b.js"));
  s.events.push({ id: "left4", ack: false, kind: "bridge-drift", severity: "warning", workspace: s.ws, sig: "bridge-drift:0.1.110:1:0badc0de", act: "sync" });
  s.failWrite = true;
  const sr2 = s.open();
  ok(sr2 === false && !fs.existsSync(path.join(s.home, "b.js")) && s.homeFile("a.js") === "A2" && s.drift().length === 1 && s.drift()[0].id !== "left4" && s.drift()[0].act === "reinstall", "없는 파일 채우기가 실패한 경우(기록이 말해 주는 한쪽만 설치됨): '설치를 한 번 더' 경보가 있게 하고 옛 덮는 단추 경보는 걷어 냄 — 일하는 쪽의 새 판은 그대로");
  s.failWrite = false; s.done();
  // 묻는 갈래에서 없는 파일을 채운 뒤에는 다시 견준다(구현 검증 2회차의 입력): 다른 것은 같고 한 파일만 빠진 경우 — 채워서 같아졌으면 경보도 단추도 없다
  const f = world("refill");
  f.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  f.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
  fs.unlinkSync(path.join(f.home, "b.js"));
  f.open();
  ok(f.homeFile("b.js") === "B" && f.drift().length === 0, "★★(실행) 빠진 파일 하나를 채워 두 벌이 같아졌으면 경보도 덮는 단추도 내지 않음(종전: 채우기 전의 목록으로 '다른 파일 1개' 경보와 단추가 떴다)");
  // 한 파일은 다르고 한 파일은 빠진 경우 — 채운 뒤 남은 차이(한 파일)만 말한다 · 다시 켜도 같은 경보(확인함 유지)
  f.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X" });
  f.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X" });
  fs.unlinkSync(path.join(f.home, "b.js"));
  f.open();
  const fe = f.drift();
  ok(fe.length === 1 && /다른 파일 1개/.test(fe[0].detailKo) && fe[0].act === "reinstall" && f.homeFile("b.js") === "B" && f.homeFile("a.js") === "A2", "★★(실행) 일부만 달라 남은 경우: 채운 뒤 남은 차이(1개)만 경보에 적음 — 새 판은 그대로");
  const fid = fe[0].id; f.events.forEach((e) => { if (e.id === fid) e.ack = true; });
  f.open();
  ok(f.drift().length === 1 && f.drift()[0].id === fid && f.drift()[0].ack === true, "★(실행) 파일을 건드리지 않고 다시 켜면 같은 경보 그대로(확인함을 누른 경보가 다시 뜨지 않음)");
  f.done();
  // 구현 검증 3회차 · 5회차의 순서: 한쪽만 설치됨인데 일하는 쪽에서 파일 하나가 빠졌고, 확장의 사본은 그 설치가 넣은 내용과 다른 판일 때 —
  // 그 사본으로 채우면 새 판과 옛 판이 섞이고, 채운 파일이 손댄 흔적으로 세어져 덮는 단추가 나오거나(3회차), 두 벌이 같아졌다고 설치 기록을 다시 써서 경보가 사라진다(5회차). 채우지 않는다.
  const g = world("filledold");
  g.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" });      // 화면 쪽이 가진 것 = 옛 판(A1 · B1)
  g.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });     // 설치기가 넣은 것 = 새 판(A2 · B2) · 화면 쪽은 못 바꿈
  fs.unlinkSync(path.join(g.home, "b.js"));                               // 일하는 쪽에는 A2 만 남음
  g.open();
  const g1 = g.drift();
  ok(g1.length === 1 && g1[0].act === "reinstall" && /다른 파일 2개/.test(g1[0].detailKo) && !fs.existsSync(path.join(g.home, "b.js")) && g.homeFile("a.js") === "A2" && !g.stamp(), "★★(실행) 한쪽만 설치됨인 동안 빠진 파일을 다른 판의 사본(B1)으로 채우지 않음 — 설치를 한 번 더 돌리라고 알림(방금 넣은 A2 는 그대로 · 섞지 않는다)");
  const gid = g1[0].id; g.events.forEach((e) => { if (e.id === gid) e.ack = true; });
  g.open(); g.open();
  ok(g.drift().length === 1 && g.drift()[0].id === gid && g.drift()[0].ack === true && g.drift()[0].act === "reinstall" && !fs.existsSync(path.join(g.home, "b.js")) && g.homeFile("a.js") === "A2", "★★(실행) 파일을 건드리지 않고 두 번 더 켜도 같은 경보 그대로(확인함 유지 · 덮는 단추로 바뀌지 않음 · 여전히 채우지 않음)");
  // 사람이 손으로 고친 파일(설치 기록과도, 확장의 사본과도 다름)이 있으면 종전처럼 모르는 것으로 묻는다
  g.setHome({ "a.js": "A2-손봄" });
  g.open();
  ok(g.drift().length === 1 && g.drift()[0].act === "sync" && g.drift()[0].id !== gid && !fs.existsSync(path.join(g.home, "b.js")), "(실행) 일하는 쪽 파일에 설치기가 넣지 않은 내용이 있으면 단정하지 않고 묻는다(종전 그대로 · 이때도 다른 판의 사본으로 채우지는 않음)");
  // 설치 기록에 없는 파일인데 확장의 사본과도 다르면 출처를 모르는 내용 — 묻는다
  g.install({ "a.js": "A2" }, { "x.js": "X" });
  g.setHome({ "b.js": "B-출처모름" });
  g.events = [];                                                                      // 앞의 경보를 비우고 본다(남아 있던 경보가 아니라 이번 켜짐이 만든 경보인지)
  g.open();
  ok(g.drift().length === 1 && g.drift()[0].act === "sync" && g.homeFile("b.js") === "B-출처모름", "(실행) 설치 기록에 없는 파일이 확장의 사본과도 다르면 한쪽만 설치됨이라고 단정하지 않고 묻는다(덮지 않음)");
  // 설치 기록에 이름이 없는 파일(그 설치가 넣지 않은 파일)이 빠져 있으면 종전대로 확장의 사본으로 채운다 — 채운 뒤에도 손댄 흔적으로 세지 않는다(확장의 사본과 같다)
  fs.unlinkSync(path.join(g.home, "b.js"));
  g.open();
  const gk = g.drift();
  ok(g.homeFile("b.js") === "B1" && gk.length === 1 && gk[0].act === "reinstall", "(실행) 설치 기록에 이름이 없는 빠진 파일은 한쪽만 설치됨인 동안에도 채움(그 설치가 넣지 않은 파일 — 섞일 것이 없다)");
  const gkid = gk[0].id; g.events.forEach((e) => { if (e.id === gkid) e.ack = true; });
  g.open();
  ok(g.drift().length === 1 && g.drift()[0].id === gkid && g.drift()[0].ack === true && g.drift()[0].act === "reinstall", "(실행) 그렇게 채운 뒤 다시 켜도 같은 경보 그대로(채운 파일을 손댄 흔적으로 세지 않음)");
  g.setHome({ "a.js": "A2-손봄" }); fs.unlinkSync(path.join(g.home, "b.js"));
  g.open(); // 손댄 파일이 있는 채로 없는 파일을 채운 경우 — 채운 뒤에 다시 센 값으로도 묻는다
  ok(g.homeFile("b.js") === "B1" && g.drift().length === 1 && g.drift()[0].act === "sync", "(실행) 없는 파일을 채운 뒤 다시 셀 때도 손댄 파일이 남아 있으면 묻는다(채웠다고 손댄 흔적이 지워지지 않음)");
  ok(!fs.existsSync(path.join(g.home, "ext-fills.json")), "채운 것을 따로 적어 두는 기록은 만들지 않음(그 장치를 없앴다)");
  g.done();
  // 구현 검증 5회차 ①: 사람이 빠진 파일을 확장의 사본과 같은 내용으로 손수 채워 두 벌이 같아진 경우 — 화면 쪽은 여전히 그 설치와 다르다. 설치 기록을 다시 쓰지 않는다
  const h1 = world("hold");
  h1.setExt({ "a.js": "A", "b.js": "B1" }, { "x.js": "X1" });
  h1.install({ "a.js": "A", "b.js": "B2" }, { "x.js": "X2" });
  fs.unlinkSync(path.join(h1.home, "b.js"));
  h1.open();
  const h1a = h1.drift();
  ok(h1a.length === 1 && h1a[0].act === "reinstall" && !fs.existsSync(path.join(h1.home, "b.js")), "(전제) 5회차의 입력(설치 A·B2 / 화면 X2 · 확장 A·B1 / 화면 X1 · 일하는 쪽 A 만): 채우지 않고 설치를 한 번 더 돌리라고 알림");
  const h1Mani = h1.homeFile("deploy-manifest.json");
  h1.setHome({ "b.js": "B1" });                                                    // 두 벌의 실행 파일이 같아짐(화면 쪽은 여전히 X1)
  h1.open(); h1.open(); h1.open();
  ok(h1.drift().length === 1 && h1.drift()[0].act === "reinstall" && /설치가 한쪽만 됐어요/.test(h1.drift()[0].detailKo) && h1.homeFile("deploy-manifest.json") === h1Mani && !h1.stamp(), "★★(실행) 두 벌의 실행 파일이 같아져도 화면 쪽이 그 설치와 다른 동안에는 설치 기록을 다시 쓰지 않음 — 세 번을 켜도 경보가 남음(5회차: 둘째 켜짐이 설치 기록을 다시 써서 경보가 사라졌다)");
  h1.install({ "a.js": "A", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
  h1.setExt({ "a.js": "A", "b.js": "B2" }, { "x.js": "X2" });                   // 설치를 한 번 더 돌려 화면 쪽까지 들어감
  h1.open();
  ok(h1.drift().length === 0 && h1.stamp(), "(실행) 설치를 한 번 더 돌려 두 곳이 같아지면 경보가 사라지고 표식을 씀");
  h1.done();
  // 구현 검증 5회차 ②: 그 설치가 새로 넣은 실행 파일(c.js)이 이 확장에는 아예 없는 경우 — 이 확장이 아는 이름만 견주면 세지 못한다
  const h2 = world("newfile");                                                       // 이 확장이 아는 이름 = a.js · b.js
  h2.setExt({ "a.js": "A", "b.js": "B" }, {});
  h2.install({ "a.js": "A", "b.js": "B", "c.js": "C" }, {});                       // 그 설치 = a · b · c(화면 쪽 지문은 없음)
  fs.unlinkSync(path.join(h2.home, "b.js"));
  h2.open();
  const h2a = h2.drift();
  ok(h2.homeFile("b.js") === "B" && h2a.length === 1 && h2a[0].act === "reinstall" && /다른 파일 1개/.test(h2a[0].detailKo), "★★(실행) 그 설치가 넣은 실행 파일이 확장에 없으면 다른 것으로 셈(5회차: 확장이 아는 이름만 돌아 경보가 0건이었다) — 빠진 b.js 는 같은 내용이라 채움");
  h2.setExt({}, { "x.js": "X1" });
  h2.install({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X2" });
  h2.open();
  ok(h2.drift().length === 1 && h2.drift()[0].act === "reinstall" && /다른 파일 2개/.test(h2.drift()[0].detailKo), "★(실행) 화면 쪽 코드도 다르면 둘 다 셈(다른 파일 2개 — 5회차: 1개라고 알렸다)");
  h2.done();
  // 채울 원본을 읽지 못하는 경우(확장 쪽 파일이 잠겨 있음 등): 그 파일만 실패로 두고, 이미 견준 어긋남은 알린다
  const r = world("readfail");
  r.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X" });
  r.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X" });
  fs.unlinkSync(path.join(r.home, "b.js"));
  fs.unlinkSync(path.join(r.ext, "bridge", "b.js")); fs.mkdirSync(path.join(r.ext, "bridge", "b.js"));   // 읽으면 오류가 나는 원본(파일 자리에 폴더)
  r.events.push({ id: "oldsync", ack: false, kind: "bridge-drift", severity: "warning", workspace: r.ws, sig: "bridge-drift:0.1.110:1:0badc0de", act: "sync" });
  const rr = r.open();
  ok(rr === false && !fs.existsSync(path.join(r.home, "b.js")) && r.homeFile("a.js") === "A2" && r.drift().length === 1 && r.drift()[0].id !== "oldsync" && r.drift()[0].act === "reinstall", "★★(실행) 채울 원본을 읽지 못해도 판정과 경보 맞추기는 이어 감 — 옛 '덮는 단추' 경보는 사라지고 한쪽만 설치됨으로 알림(구현 검증 3회차: 예외가 빠져나가 경보를 건너뛰었다)");
  const rid = r.drift()[0].id; r.events.forEach((e) => { if (e.id === rid) e.ack = true; });
  r.open();
  ok(r.drift().length === 1 && r.drift()[0].id === rid && r.drift()[0].ack === true, "★(실행) 원본이 계속 읽히지 않는 채로 다시 켜도 그 경보 그대로(확인함 유지 — 읽지 못한 켜짐이 경보를 새로 만들어 되풀이해 알리지 않음)");
  fs.rmdirSync(path.join(r.ext, "bridge", "b.js")); fs.writeFileSync(path.join(r.ext, "bridge", "b.js"), "B");   // 원본이 다시 읽힘(그 설치가 넣은 것과 같은 내용)
  r.open();
  ok(r.homeFile("b.js") === "B" && r.homeFile("a.js") === "A2" && r.drift().length === 1 && r.drift()[0].act === "reinstall", "(실행) 원본이 다시 읽히면 빠진 파일을 채움(그 설치가 넣은 것과 같은 내용이므로) · 한쪽만 설치됨은 그대로 알림");
  r.done();
  // 설치 결과 기록이 없는 설치(종전처럼 묻는 경우)에서 빠진 파일 둘 가운데 채울 원본 하나가 읽히지 않을 때: 읽힌 것은 채우되, 채우기가 온전히 되지 않은 켜짐이므로 경보는 건드리지 않는다
  // (읽혔다면 채워져 차이에서 빠졌을 파일을 '남은 차이'로 알리면, 다음 켜짐에 채워지면서 경보가 또 바뀌고 확인함이 풀린다 — 구현 검증 6회차). 읽기 오류가 빠져나가지도 않는다.
  const rp = world("readfail_plain", ["a.js", "b.js", "c.js"]);
  const rpExtC = path.join(rp.ext, "bridge", "c.js"), rpRtC = path.join(rp.home, "c.js");
  rp.setExt({ "a.js": "A1", "b.js": "B", "c.js": "C" }, { "x.js": "X" });
  rp.install({ "a.js": "A2", "b.js": "B", "c.js": "C" }, {}, { noRecord: true });
  fs.unlinkSync(path.join(rp.home, "b.js")); fs.unlinkSync(rpRtC);
  fs.unlinkSync(rpExtC); fs.mkdirSync(rpExtC);                                          // 읽으면 오류가 나는 원본
  let rpThrew = false, rpr = null; try { rpr = rp.open(); } catch { rpThrew = true; }
  ok(!rpThrew && rpr === false && rp.homeFile("b.js") === "B" && !fs.existsSync(rpRtC) && rp.homeFile("a.js") === "A2" && rp.drift().length === 0, "★(실행) 채울 원본 하나를 읽지 못해도 읽힌 것은 채움(b.js) · 읽기 오류가 빠져나가지 않음 · 채우기가 온전히 되지 않은 켜짐에는 경보를 새로 만들지 않음(6회차: 채워졌다면 빠졌을 c.js 까지 '다른 파일 2개'로 알렸다)");
  fs.rmdirSync(rpExtC); fs.writeFileSync(rpExtC, "C");                                 // 원본이 다시 읽힘
  rp.open();
  const rp1 = rp.drift();
  ok(rp.homeFile("c.js") === "C" && rp1.length === 1 && rp1[0].act === "sync" && /파일 1개/.test(rp1[0].detailKo), "(실행) 원본이 다시 읽히면 다음 켜짐이 채우고, 남은 차이(a.js 하나)를 종전처럼 묻는다");
  const rpid = rp1[0].id; rp.events.forEach((e) => { if (e.id === rpid) e.ack = true; });
  const rpBefore = JSON.stringify(rp.events);
  fs.unlinkSync(rpRtC); rp.busy.set(rpExtC, 1);                                         // 확인함을 누른 뒤 파일이 다시 빠졌고, 채울 원본이 이번 한 번만 읽히지 않음
  rp.open();
  const rpMid = JSON.stringify(rp.events) === rpBefore && !fs.existsSync(rpRtC) && (rp.busy.get(rpExtC) || 0) === 0;
  rp.open();
  ok(rpMid && rp.homeFile("c.js") === "C" && JSON.stringify(rp.events) === rpBefore, "★(실행) 확인해 둔 묻는 경보도 같다 — 채울 원본이 한 번 읽히지 않은 켜짐에는 경보 그대로, 다음 켜짐이 채우고도 같은 경보(확인함 유지)");
  fs.unlinkSync(rpRtC); rp.failWriteOn.add(path.resolve(rpRtC));                        // 이번에는 원본은 읽히는데 그 파일을 쓰지 못함
  rp.open();
  const rpW = JSON.stringify(rp.events) === rpBefore && !fs.existsSync(rpRtC);
  rp.failWriteOn.clear(); rp.open();
  ok(rpW && rp.homeFile("c.js") === "C" && JSON.stringify(rp.events) === rpBefore, "(실행) 채울 파일을 쓰지 못한 켜짐도 같다(경보 그대로 · 다음 켜짐이 채움)");
  rp.done();
  // 표식이 있는 길(확장이 스스로 관리하는 설치)에서 넣을 원본 하나를 읽지 못한 경우: 다 넣었다고 치지 않는다 — 표식을 새로 쓰지 않고, 남아 있던 경보도 지우지 않는다
  const q = world("readfail_stamp");
  q.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
  q.setHome({ "a.js": "A1", "b.js": "B1" });
  fs.writeFileSync(path.join(q.home, ".bridge-deployed-by.json"), JSON.stringify({ version: "0.1.109", fp: "old" }));
  fs.unlinkSync(path.join(q.ext, "bridge", "b.js")); fs.mkdirSync(path.join(q.ext, "bridge", "b.js"));   // 읽으면 오류가 나는 원본
  q.events.push({ id: "keep", ack: false, kind: "bridge-drift", severity: "warning", workspace: q.ws, sig: "bridge-drift:0.1.109:1:0badc0de", act: "sync" });
  const stampBefore = fs.readFileSync(path.join(q.home, ".bridge-deployed-by.json"), "utf8");
  let qThrew = false; try { q.open(); } catch { qThrew = true; }
  ok(!qThrew && q.homeFile("a.js") === "A1" && q.homeFile("b.js") === "B1" && fs.readFileSync(path.join(q.home, ".bridge-deployed-by.json"), "utf8") === stampBefore && q.drift().length === 1 && q.drift()[0].id === "keep", "(실행) 표식이 있는 길에서 넣을 원본 하나를 못 읽으면: 아무 파일도 바꾸지 않음(옛 것과 새 것을 섞지 않음) · 표식 그대로 · 남아 있던 경보도 그대로(가리지 못한 것을 '모두 같음'으로 지우지 않음)");
  fs.rmdirSync(path.join(q.ext, "bridge", "b.js")); fs.writeFileSync(path.join(q.ext, "bridge", "b.js"), "B2");   // 원본이 다시 읽힘
  q.open();
  ok(q.homeFile("a.js") === "A2" && q.homeFile("b.js") === "B2" && q.drift().length === 0 && JSON.parse(fs.readFileSync(path.join(q.home, ".bridge-deployed-by.json"), "utf8")).version === "0.1.110", "(실행) 원본이 다시 읽히면 다음 켜짐이 통째로 넣고 표식을 새로 씀 · 남아 있던 경보는 사라짐");
  q.done();
  // 구현 검증 4회차 ①: 표식 없는 옛 설치(0.1.109 · 설치 기록과 같음)를 새 확장(0.1.110)이 묻지 않고 맞추는 길 — 첫 켜짐에 원본 하나를 한 번 못 읽은 경우
  const au = world("auto_readfail");
  au.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
  au.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });
  fs.unlinkSync(path.join(au.ext, "bridge", "a.js")); fs.mkdirSync(path.join(au.ext, "bridge", "a.js"));   // 첫 파일의 원본이 한 번 읽히지 않음
  const au1 = au.open();
  ok(au1 === false && au.homeFile("a.js") === "A1" && au.homeFile("b.js") === "B1" && !au.stamp() && au.drift().length === 0, "★★(실행) 묻지 않고 맞추는 길에서 원본 하나를 못 읽으면 아무 파일도 바꾸지 않음 — 옛 판 그대로(A1 · B1) · 표식 없음 · 경보 없음(구현 검증 4회차: 읽힌 B2 만 넣어 A1 · B2 로 섞였고, 그 뒤로는 B2 가 손댄 흔적으로 세어져 묻는 경보만 되풀이됐다)");
  fs.rmdirSync(path.join(au.ext, "bridge", "a.js")); fs.writeFileSync(path.join(au.ext, "bridge", "a.js"), "A2");
  const au2 = au.open();
  ok(au2 === true && au.homeFile("a.js") === "A2" && au.homeFile("b.js") === "B2" && au.stamp() && au.drift().length === 0, "★★(실행) 원본이 다시 읽히면 다음 켜짐이 스스로 맞춤(A2 · B2 · 표식 씀 · 경보 없음)");
  au.done();
  // 구현 검증 4회차 ②: 화면 쪽은 그 설치와 같고(확장의 사본 = 설치 기록) 일하는 쪽에서만 파일 하나가 빠졌는데 채울 원본을 한 번 못 읽은 경우
  const sm = world("same_screen_missing");
  sm.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  sm.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });                 // 설치 결과 = 화면 쪽을 못 바꿈(code 명령 못 찾음) — 그런데 화면 쪽은 이미 같은 판
  fs.unlinkSync(path.join(sm.home, "b.js"));
  fs.unlinkSync(path.join(sm.ext, "bridge", "b.js")); fs.mkdirSync(path.join(sm.ext, "bridge", "b.js"));
  sm.open();
  ok(sm.drift().length === 0 && !fs.existsSync(path.join(sm.home, "b.js")), "★★(실행) 일하는 쪽에서 파일 하나가 빠졌는데 견줄 사본이 읽히지 않으면 가리지 못한 것 — '화면 쪽이 그 설치와 다른 판'이라고도, 덮는 단추로 묻지도 않음(4회차: 빠진 파일의 수를 화면이 다른 근거로 썼다 · 5회차: 읽지 못한 것을 근거로 덮는 단추를 냈다)");
  fs.rmdirSync(path.join(sm.ext, "bridge", "b.js")); fs.writeFileSync(path.join(sm.ext, "bridge", "b.js"), "B");
  sm.open();
  ok(sm.homeFile("b.js") === "B" && sm.drift().length === 0 && !fs.existsSync(path.join(sm.home, "ext-fills.json")), "(실행) 원본이 다시 읽히면 빠진 파일을 채우고 경보 없음(두 벌이 같아짐)");
  sm.done();
  // 구현 검증 4회차 ③: 사람이 일하는 쪽 파일을 확장의 사본과 같은 내용으로 손수 되돌린 경우 — 확장이 채운 것이 아니므로 손댄 흔적이다
  const mr = world("manual_revert");
  mr.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" });
  mr.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
  mr.open();
  ok(mr.drift().length === 1 && mr.drift()[0].act === "reinstall", "(전제) 손대지 않은 한쪽 설치는 한쪽만 설치됨으로 알림");
  mr.setHome({ "b.js": "B1" });                                                    // 사람이 B2 를 B1 로 되돌림(확장이 채운 적은 없다)
  mr.open();
  ok(mr.drift().length === 1 && mr.drift()[0].act === "sync" && /어느 쪽이 나중 것인지 알 수 없어서/.test(mr.drift()[0].detailKo) && mr.homeFile("b.js") === "B1" && mr.homeFile("a.js") === "A2", "★★(실행) 사람이 확장의 사본과 같은 내용으로 되돌린 파일은 손댄 흔적 — '설치를 한 번 더'만 권하지 않고 모르는 것으로 묻는다(구현 검증 4회차: 그 파일이 셈에서 빠져, 안내대로 설치하면 되돌린 내용이 다시 덮였다)");
  mr.done();
  // 구현 검증 5회차 ③: 확인해 둔 '설치를 한 번 더' 경보가 읽기 실패 한 번으로 덮는 단추로 바뀌면 안 된다(그 단추는 새 실행 파일을 옛 것으로 되돌린다)
  const mkHalf = (name, screenSame) => { // 한쪽만 설치됨(일하는 쪽 A2 · 확장 A1) + 그 경보를 확인함으로 닫아 둔 상태
    const w = world(name);
    w.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X1" });
    w.install({ "a.js": "A2", "b.js": "B" }, { "x.js": screenSame ? "X1" : "X2" });
    w.open();
    w.id0 = w.drift()[0].id; w.act0 = w.drift()[0].act; w.events.forEach((e) => { if (e.id === w.id0) e.ack = true; });
    w.snap = () => JSON.stringify(w.events);
    w.extA = path.join(w.ext, "bridge", "a.js"); w.rtA = path.join(w.home, "a.js");
    w.rec = path.join(w.home, "install-result.json"); w.mani = path.join(w.home, "deploy-manifest.json");
    return w;
  };
  const same = (w, label) => { const before = w.snap(); w.open(); const kept = w.snap() === before; return kept && w.homeFile("a.js") === "A2" ? true : (console.log("     · 달라짐: " + label + " → " + w.snap().slice(0, 200)), false); };
  {
    const w = mkHalf("busy_ext_second", true);
    w.busy.set(w.extA, 1); w.skip.set(w.extA, 1);                                      // 첫 대조는 읽고, 설치 기록과 견주려는 둘째 읽기만 실패(5회차의 입력)
    const k1 = same(w, "확장 사본 둘째 읽기");
    w.busy.set(w.extA, 1);                                                               // 첫 대조의 읽기가 실패
    const k2 = same(w, "확장 사본 첫 읽기");
    w.busy.set(path.join(w.ext, "bridge", "b.js"), 1);                                   // 두 벌이 같은 파일(b.js)의 사본이 첫 대조에서 읽히지 않음 — 다른 파일로 쳐서 경보를 바꾸지 않는다
    const k2b = same(w, "같은 파일의 확장 사본 첫 읽기");
    ok(w.act0 === "reinstall" && k1 && k2 && k2b,"★★(실행) 확장의 사본이 한 번 읽히지 않아도(첫 읽기든 둘째 읽기든) 확인해 둔 '설치를 한 번 더' 경보 그대로 — 덮는 단추로 바뀌지 않고 확인함도 유지(5회차: 덮는 단추가 나왔고 누르면 A2 가 A1 로 바뀌었다)");
    w.open();
    ok(w.drift().length === 1 && w.drift()[0].id === w.id0 && w.drift()[0].ack === true, "(실행) 다시 읽히는 다음 켜짐에도 같은 경보 그대로");
    w.done();
  }
  {
    const w = mkHalf("busy_ext_typical", false);                                         // 화면 쪽 코드도 다른 흔한 경우(다른 파일 2개)
    w.busy.set(w.extA, 1); w.skip.set(w.extA, 1);
    const k1 = same(w, "확장 사본 둘째 읽기(화면 쪽도 다름)");
    w.busy.set(w.extA, 1);
    const k2 = same(w, "확장 사본 첫 읽기(화면 쪽도 다름)");
    w.busy.set(path.join(w.ext, "out", "x.js"), 1);
    const k3 = same(w, "화면 쪽 파일 읽기");
    ok(k1 && k2 && k3, "★(실행) 화면 쪽 코드도 다른 경우에도 같다 — 파일 하나가 읽히지 않아 다른 파일 수가 덜 세어져도 있던 경보의 글 · 확인함을 바꾸지 않음");
    w.done();
  }
  {
    const w = mkHalf("busy_records", true);
    w.busy.set(w.rec, 1);
    const k1 = same(w, "설치 결과 기록");
    w.busy.set(w.mani, 1);
    const k2 = same(w, "설치 기록 첫 읽기");
    w.busy.set(w.mani, 1); w.skip.set(w.mani, 1);
    const k3 = same(w, "설치 기록 둘째 읽기");
    ok(k1 && k2 && k3, "★(실행) 설치 결과 기록이나 설치 기록이 한 번 읽히지 않아도(없는 것이 아니라 잠긴 것) 경보 그대로 — 없는 것으로 보고 덮는 단추로 묻지 않음");
    w.done();
  }
  {
    const w = mkHalf("busy_runtime", true);
    let all = true, hit = 0;
    for (const f of ["a.js", "b.js"]) {                                                  // a.js = 두 벌이 다른 파일 · b.js = 두 벌이 같은 파일
      const pth = path.join(w.home, f);
      for (let n = 0; n < 3; n++) {                                                      // 한 켜짐에 세 번 읽는다(두 벌 견주기 · 묻지 않고 맞출지의 셈 · 손댄 흔적 셈)
        w.busy.set(pth, 1); w.skip.set(pth, n);
        all = same(w, "일하는 쪽 " + f + " " + (n + 1) + "째 읽기") && all;
        if ((w.busy.get(pth) || 0) === 0) hit++;                                          // 그 읽기가 실제로 실패했는가
        w.busy.delete(pth); w.skip.delete(pth);
      }
    }
    ok(all && hit === 6, "★(실행) 일하는 쪽 파일이 한 번 읽히지 않아도(같은 켜짐의 몇째 읽기든 · 두 벌이 다른 파일이든 같은 파일이든) 경보 그대로 — 읽지 못한 것을 손댄 흔적이나 다른 파일로 쳐서 경보를 바꾸지 않음(실패시킨 읽기 " + hit + "/6)");
    w.done();
  }
  {
    // 빠진 파일을 채운 뒤 다시 세는 읽기가 실패한 경우 — 채우기는 됐고, 경보는 건드리지 않는다
    const w = mkHalf("busy_refill", true);
    fs.unlinkSync(path.join(w.home, "b.js"));
    w.busy.set(w.rtA, 1); w.skip.set(w.rtA, 4);                                          // 다섯째 읽기(채운 뒤 손댄 흔적을 다시 세는 읽기)만 실패
    const k = same(w, "채운 뒤 다시 세는 읽기");
    ok(k && (w.busy.get(w.rtA) || 0) === 0 && w.homeFile("b.js") === "B", "(실행) 빠진 파일을 채운 뒤 다시 세는 읽기가 실패해도 경보 그대로(채운 파일은 들어감 · 읽지 못한 것을 손댄 흔적으로 쳐서 덮는 단추로 묻지 않음)");
    w.done();
  }
  {
    // 가리지 못한 켜짐에는 파일도 채우지 않는다 — 설치 결과 기록이 읽히지 않으면 '한쪽만 설치됨인 동안 다른 판의 사본으로 채우지 않는다'를 지킬 수 없다
    const w = world("busy_nofill");
    w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" });
    w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    fs.unlinkSync(path.join(w.home, "b.js"));
    w.busy.set(path.join(w.home, "install-result.json"), 1);
    w.open();
    const filledMid = fs.existsSync(path.join(w.home, "b.js")), nMid = w.drift().length;
    w.open();
    ok(!filledMid && nMid === 0 && !fs.existsSync(path.join(w.home, "b.js")) && w.drift().length === 1 && w.drift()[0].act === "reinstall", "★(실행) 설치 결과 기록이 한 번 읽히지 않은 켜짐에는 빠진 파일을 채우지도 경보를 내지도 않음(다른 판의 사본이 섞이지 않게) — 다음 켜짐이 한쪽만 설치됨으로 알림");
    w.done();
  }
  {
    // 화면 쪽이 그 설치보다 새 버전이면 파일과 무관하게 '말하지 않음'이 확실하다 — 파일 하나가 읽히지 않아도 종전처럼 묻는다(가리지 못함으로 멈추지 않는다)
    const w = world("busy_newer");
    w.setExt({ "a.js": "A3", "b.js": "B" }, { "x.js": "X3" }, "0.1.111");
    w.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
    w.setHome({ "a.js": "A2-손봄" });                                                 // 손댄 흔적이 있어 묻지 않고 맞추지는 못함
    w.busy.set(path.join(w.ext, "bridge", "b.js"), 1); w.skip.set(path.join(w.ext, "bridge", "b.js"), 1);
    w.open();
    ok((w.busy.get(path.join(w.ext, "bridge", "b.js")) || 0) === 0 && w.drift().length === 1 && w.drift()[0].act === "sync" && /^bridge-drift:/.test(w.drift()[0].sig), "(실행) 화면 쪽이 더 새 버전일 때는 확장의 파일 하나가 읽히지 않아도 종전처럼 묻는다(그 설치 결과 기록으로는 어차피 말하지 않는다)");
    w.done();
  }
  {
    // 표식이 있는 길(두 벌이 모두 같음으로 끝나는 갈래)에서 판정을 가리지 못한 경우 — 있던 경보를 지우지 않는다
    const w = world("busy_stamp");
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
    w.open();                                                                           // 두 곳이 같음 → 표식을 씀
    w.setExt({}, { "x.js": "X-다른판" });                                            // 그 뒤에 화면 쪽 코드가 다른 방법으로 바뀜
    w.open();
    const pre = w.stamp() && w.drift().length === 1 && w.drift()[0].act === "reinstall" && /그 설치는 화면 쪽까지 들어갔다고 기록돼 있어요/.test(w.drift()[0].detailKo);
    w.events.forEach((e) => { e.ack = true; });
    const before = JSON.stringify(w.events);
    w.busy.set(path.join(w.home, "install-result.json"), 1); w.open();
    const k1 = JSON.stringify(w.events) === before;
    w.busy.set(path.join(w.ext, "out", "x.js"), 1); w.open();
    const k2 = JSON.stringify(w.events) === before;
    ok(pre && k1 && k2, "(실행) 표식이 있는 길에서도 설치 결과 기록이나 화면 쪽 파일이 한 번 읽히지 않으면 있던 경보 그대로(가리지 못한 것을 '어긋남 없음'으로 보고 지우지 않음)");
    w.done();
  }
  {
    // 설치 기록의 이름이 폴더 밖을 가리키면 그 이름으로 파일을 읽지 않는다
    const w = world("names_inside");
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
    const mp = path.join(w.home, "deploy-manifest.json"), rp = path.join(w.home, "install-result.json");
    fs.writeFileSync(path.join(w.ext, "other.txt"), "확장 폴더의 실행 파일 자리 밖에 있는 파일");
    const mani = JSON.parse(fs.readFileSync(mp, "utf8")); mani.files["../other.txt"] = "0000";
    fs.writeFileSync(mp, JSON.stringify(mani));
    const rec = JSON.parse(fs.readFileSync(rp, "utf8")); rec.bridgeFp = I.bridgeGenerationFp(mani.files);
    fs.writeFileSync(rp, JSON.stringify(rec));
    w.open();
    ok(w.drift().length === 0 && !w.reads.some((k) => k === path.resolve(path.join(w.ext, "other.txt"))),"(실행) 설치 기록에 폴더 밖을 가리키는 이름이 있어도 그 이름으로 확장 폴더 밖의 파일을 읽지 않음(다른 파일로 세지도 않음)");
    w.done();
  }
  {
    // 읽지 못한 켜짐에는 덮는 단추가 달린 경보를 새로 만들지 않는다 — 그 설치가 화면 쪽까지 들어갔다고 적혀 있고 그 뒤에 달라진 경우(읽히면 두 길 + 단추)
    const w = world("busy_nobutton");
    w.setExt({ "a.js": "A-다른판", "b.js": "B" }, { "x.js": "X-다른판" });        // 실행 파일 하나와 화면 쪽 코드가 그 설치와 다름(읽힌 것만으로도 '다르다'는 확실 · 할 일은 두 길이라 확실하지 않다)
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
    fs.unlinkSync(path.join(w.home, "b.js"));                                           // 빠진 파일도 하나 둔다(가리지 못한 켜짐에는 채우지도 않는다)
    w.busy.set(w.extA = path.join(w.ext, "bridge", "a.js"), 1); w.skip.set(w.extA, 1);  // 다른 파일(a.js)의 사본이 설치 기록과 견주는 읽기에서만 실패
    w.open();
    const none = w.drift().length, filledMid = fs.existsSync(path.join(w.home, "b.js"));
    w.open();
    ok((w.busy.get(w.extA) || 0) === 0 && none === 0 && !filledMid && w.homeFile("b.js") === "B" && w.drift().length === 1 && w.drift()[0].act === "sync" && /^install-half:/.test(w.drift()[0].sig), "★(실행) 읽지 못한 것이 걸린 켜짐에는 덮는 단추가 달린 경보를 새로 만들지 않고 파일도 채우지 않음(다음 켜짐에 다 읽히면 그때 채우고 알림)");
    w.done();
  }
  {
    // 묻지 않고 맞추는 길의 후보(옛 버전 설치 그대로)인데 손댄 흔적을 세는 읽기가 한 번 실패한 경우 — 손댄 것으로 쳐서 덮는 단추로 묻지 않고, 다음 켜짐이 스스로 맞춘다
    const w = world("busy_auto");
    w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });
    w.busy.set(path.join(w.home, "a.js"), 1); w.skip.set(path.join(w.home, "a.js"), 1);
    w.open();
    const mid = w.drift().length, midA = w.homeFile("a.js");
    w.open();
    ok(mid === 0 && midA === "A1" && w.homeFile("a.js") === "A2" && w.homeFile("b.js") === "B2" && w.stamp() && w.drift().length === 0, "(실행) 묻지 않고 맞출 수 있는 설치에서 읽기가 한 번 실패해도 덮는 단추로 묻지 않음 — 그 켜짐은 그대로 두고 다음 켜짐이 스스로 맞춤");
    w.done();
  }
  {
    // 두 벌의 실행 파일은 같고 화면 쪽만 다른 경우(승격을 미루는 갈래)에서 파일 하나가 읽히지 않을 때
    const w = world("busy_hold");
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X1", "y.js": "Y1" });
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X2", "y.js": "Y2" });
    w.open();
    const id0 = w.drift()[0].id; w.events.forEach((e) => { if (e.id === id0) e.ack = true; });
    const before = JSON.stringify(w.events);
    w.busy.set(path.join(w.ext, "out", "y.js"), 1);
    w.open();
    ok(/다른 파일 2개/.test(w.drift()[0].detailKo) && JSON.stringify(w.events) === before && !w.stamp(), "(실행) 화면 쪽 파일 하나가 읽히지 않아도 있던 경보 그대로(다른 파일 수 · 확인함) · 표식도 쓰지 않음");
    w.done();
  }
  // ── 구현 검증 6회차 ──
  // nth = 한 켜짐에서 확장의 b.js 사본을 읽는 몇째 읽기를 실패시킬지(0 = 한쪽만 설치됨 판정 · 1 = 채울지를 가림 · 2 = 넣을 내용 · 3 = 채운 뒤 다시 견주기).
  // 일하는 쪽에서 b.js 를 지우고 그 읽기만 실패시킨 채 한 번 켠 뒤(경보가 그대로인가 · 채워졌는가), 다 읽히는 채로 한 번 더 켠다(채워졌는가 · 경보가 여전히 그대로인가).
  const fillRound = (w, before, nth, label) => {
    const extB = path.join(w.ext, "bridge", "b.js"), rtB = path.join(w.home, "b.js");
    fs.unlinkSync(rtB);
    w.busy.set(extB, 1); w.skip.set(extB, nth);
    w.open();
    const hit = (w.busy.get(extB) || 0) === 0, keptMid = JSON.stringify(w.events) === before, filledMid = fs.existsSync(rtB);
    w.busy.delete(extB); w.skip.delete(extB);
    w.open();
    const good = hit && keptMid && JSON.stringify(w.events) === before && w.homeFile("b.js") === "B";
    if (!good) console.log("     · 달라짐: " + label + " (그 읽기가 실패했나 " + hit + " · 실패한 켜짐에 경보 그대로 " + keptMid + ") → " + JSON.stringify(w.events).slice(0, 200));
    return { good, filledMid };
  };
  {
    // ① 확인해 둔 '설치를 한 번 더' 경보가 있고(그 설치는 화면 쪽까지 들어갔다고 적혀 있는데 그 뒤에 달라진 경우 — 일하는 쪽 파일도 다르면 덮는 단추가 붙는 꼴), 일하는 쪽에서 파일 하나가 빠졌다.
    // 다 읽히면 채워져 같은 경보 그대로다. 채우려는 사본이 한 번 읽히지 않았다고 그 파일을 '남은 차이'로 알리면 덮는 단추가 붙고 확인함이 풀린다(6회차: 다음 켜짐에도 확인함이 돌아오지 않았다).
    const w = world("fill_unsure");
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X1" });
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    w.open();
    const id0 = w.drift()[0].id, act0 = w.drift()[0].act; w.events.forEach((e) => { if (e.id === id0) e.ack = true; });
    const before = JSON.stringify(w.events);
    const r0 = fillRound(w, before, 0, "판정의 읽기"), r1 = fillRound(w, before, 1, "채울지를 가리는 읽기"), r2 = fillRound(w, before, 2, "넣을 내용을 읽는 읽기"), r3 = fillRound(w, before, 3, "채운 뒤 다시 견주는 읽기");
    ok(act0 === "reinstall" && r1.good && !r1.filledMid && r2.good && !r2.filledMid, "★★(실행) 채우려는 사본이 한 번 읽히지 않아도(채울지를 가리는 읽기든 넣을 내용을 읽는 읽기든) 확인해 둔 '설치를 한 번 더' 경보 그대로 — 덮는 단추가 붙지 않고 확인함도 유지 · 다음 켜짐이 채움(6회차: 덮는 단추가 붙고 확인함이 풀렸다)");
    ok(r0.good && !r0.filledMid && r3.good && r3.filledMid, "★(실행) 채우기 전에 가리지 못하면 파일도 그대로 두고(판정의 읽기 실패), 채운 뒤 다시 견주는 읽기가 실패하면 이미 채운 파일은 남고 경보는 그대로");
    const rtB = path.join(w.home, "b.js");
    fs.unlinkSync(rtB); w.failWriteOn.add(path.resolve(rtB));                            // 사본은 읽히는데 그 파일을 쓰지 못한 켜짐
    w.open();
    const wk = JSON.stringify(w.events) === before && !fs.existsSync(rtB);
    w.failWriteOn.clear(); w.open();
    ok(wk && JSON.stringify(w.events) === before && w.homeFile("b.js") === "B", "★(실행) 채울 파일을 쓰지 못한 켜짐도 같다 — 경보 그대로 · 다음 켜짐이 채우고도 같은 경보");
    w.done();
  }
  {
    // 같은 순서인데 그 설치가 화면 쪽에 들어가지 않았다고 기록이 말해 주는 경우(덮는 단추가 없는 꼴 · 일하는 쪽 A2 · 확장 A1): 읽지 못한 것이 걸려도 할 일이 '설치를 한 번 더'로 확실하다 — 있던 경보 그대로
    const w = mkHalf("fill_unsure_known", false);
    const before = w.snap();
    const r1 = fillRound(w, before, 1, "채울지를 가리는 읽기(기록이 말해 줌)"), r2 = fillRound(w, before, 2, "넣을 내용을 읽는 읽기(기록이 말해 줌)"), r3 = fillRound(w, before, 3, "채운 뒤 다시 견주는 읽기(기록이 말해 줌)");
    ok(w.act0 === "reinstall" && r1.good && r2.good && r3.good && w.homeFile("a.js") === "A2", "(실행) 기록이 말해 주는 한쪽만 설치됨에서도 같다 — 채우려는 사본이 한 번 읽히지 않아도 있던 경보의 글 · 확인함 그대로(일하는 쪽의 새 판 A2 도 그대로)");
    w.done();
  }
  {
    // ③ 그 설치가 새로 넣은 실행 파일(c.js — 이 확장은 모르는 이름)을 사람이 고친 경우. 이 확장이 아는 이름만 세면 손댄 흔적이 0 이라 '설치를 한 번 더'만 권하고, 그 설치가 고친 내용을 덮는다
    const w = world("installer_only_edit");                                              // 이 확장이 아는 이름 = a.js · b.js
    w.setExt({ "a.js": "A1", "b.js": "B" }, {});
    w.install({ "a.js": "A2", "b.js": "B", "c.js": "C2" }, {});
    w.open();
    const clean = w.drift().length === 1 && w.drift()[0].act === "reinstall";
    w.setHome({ "c.js": "MY-C" });                                                       // 사람이 c.js 를 고침
    w.open();
    ok(clean && w.drift().length === 1 && w.drift()[0].act === "sync" && /어느 쪽이 나중 것인지 알 수 없어서/.test(w.drift()[0].detailKo) && w.homeFile("c.js") === "MY-C" && w.homeFile("a.js") === "A2", "★★(실행) 그 설치만 아는 실행 파일을 사람이 고쳤으면 손댄 흔적 — '설치를 한 번 더'만 권하지 않고 모르는 것으로 묻는다(6회차: 고치지 않은 때와 같은 경보였다) · 고친 파일은 그대로");
    w.setHome({ "c.js": "C2" });
    w.open();
    ok(w.drift().length === 1 && w.drift()[0].act === "reinstall", "(실행) 그 파일이 그 설치가 넣은 내용 그대로면 손댄 흔적이 아님(한쪽만 설치됨으로 알림)");
    fs.unlinkSync(path.join(w.home, "c.js"));
    w.open();
    ok(w.drift().length === 1 && w.drift()[0].act === "reinstall" && !fs.existsSync(path.join(w.home, "c.js")), "(실행) 그 파일이 빠져 있는 것은 손댄 흔적이 아님(없음은 세지 않는다 · 이 확장에는 그 파일이 없어 채우지도 않는다)");
    w.done();
  }
  {
    // ④ 설치 기록의 이름이 대소문자만 다른 경우(Windows 에서는 같은 파일) — 글자 그대로 견주면 파일 하나를 '그 설치가 넣지 않은 파일'과 '확장에 없는 파일' 둘로 보아, 두 곳이 같은데도 다른 판이라고 알린다
    const recase = (x) => { // 설치 기록의 표에서 a.js 의 이름을 A.JS 로 바꾸고, 설치 결과 기록의 세대 값도 그 표에 맞춘다(그 설치기가 그렇게 적었다고 친다)
      const mp = path.join(x.home, "deploy-manifest.json"), rp2 = path.join(x.home, "install-result.json");
      const mani = JSON.parse(fs.readFileSync(mp, "utf8")); mani.files = { "A.JS": mani.files["a.js"], "b.js": mani.files["b.js"] };
      fs.writeFileSync(mp, JSON.stringify(mani));
      const rec2 = JSON.parse(fs.readFileSync(rp2, "utf8")); rec2.bridgeFp = I.bridgeGenerationFp(mani.files);
      fs.writeFileSync(rp2, JSON.stringify(rec2));
    };
    const w = world("name_case");
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
    recase(w);
    w.open();
    ok(w.drift().length === 0 && w.stamp(), "★★(실행) 설치 기록의 이름이 대소문자만 달라도 같은 파일로 견줌 — 두 곳이 같으면 경보 없음(6회차: '다른 파일 1개'로 한쪽만 설치됨이라고 알렸다)");
    // 구현 검증 7회차 ③: 올리면서 설치 기록을 확장이 아는 철자(a.js)로 다시 쓴 뒤에도 그 설치와의 묶음(세대 값)이 이어져야 한다 — 세대 값을 만드는 식이 이름을 글자 그대로 넣으면
    // 그때부터 다른 세대로 읽혀, 그 뒤에 화면 쪽만 다른 판으로 바뀌어도 알리지 못했다(처음부터 소문자였던 설치는 알렸다).
    const respelled = Object.keys(JSON.parse(w.homeFile("deploy-manifest.json")).files).sort().join(",") === "a.js,b.js";
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X-다른판" });                       // 같은 버전의 화면 쪽 코드만 다른 방법으로 바뀜
    w.open();
    ok(respelled && w.drift().length === 1 && w.drift()[0].act === "reinstall" && /그 설치는 화면 쪽까지 들어갔다고 기록돼 있어요/.test(w.drift()[0].detailKo), "★★(실행) 이름의 대소문자만 다른 설치를 올린 뒤에도 그 설치와의 묶음이 이어짐 — 그 뒤에 화면 쪽이 달라지면 알림(7회차: 올리면서 이름의 철자가 바뀌어 세대 값이 달라졌고 알리지 못했다)");
    w.done();
    // 손댄 흔적 셈과 채우기 규칙도 같은 표를 쓴다. 일하는 쪽 a.js 는 그 설치가 넣은 내용 그대로(A2)이고 확장의 사본만 옛 판(A1)인 한쪽만 설치됨 —
    // 글자 그대로 찾으면 a.js 를 '설치 기록에 없는 파일인데 확장과 다르다'(출처 모름)로 세어 덮는 단추로 묻고, 빠졌을 때는 '그 설치가 넣지 않은 파일'로 보아 옛 판의 사본으로 채운다
    const w2 = world("name_case_half");
    w2.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X1" });
    w2.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
    recase(w2);
    w2.open();
    const c1 = w2.drift();
    ok(c1.length === 1 && c1[0].act === "reinstall" && /다른 파일 2개/.test(c1[0].detailKo) && w2.homeFile("a.js") === "A2", "★(실행) 손댄 흔적 셈도 같은 표로 찾음 — 그 설치가 넣은 내용 그대로인 파일을 출처 모르는 것으로 세지 않음(한쪽만 설치됨 · 덮는 단추 없음). 묻지 않고 맞출지를 정한 셈(글자 그대로 찾음)과 값이 달라도 가리지 못함으로 멈추지 않음");
    fs.unlinkSync(path.join(w2.home, "a.js"));
    w2.open();
    ok(!fs.existsSync(path.join(w2.home, "a.js")) && w2.drift().length === 1 && w2.drift()[0].act === "reinstall", "★(실행) 채우기 규칙도 같은 표로 찾음 — 그 설치가 넣은 파일이므로 다른 판의 사본(A1)으로 채우지 않음");
    w2.setHome({ "a.js": "A2-손봄" });
    w2.open();
    ok(w2.drift().length === 1 && w2.drift()[0].act === "sync" && w2.homeFile("a.js") === "A2-손봄", "(실행) 그 파일을 사람이 고쳤으면 손댄 흔적으로 세어 묻는다(덮지 않음)");
    w2.done();
  }
  {
    // ② 맞추기 단추: 넣을 원본은 먼저 다 읽혔는데, 설치 기록을 만들려고 같은 원본을 다시 읽는 읽기가 실패한 경우. 종전: 파일은 확장의 것으로 바뀌고 설치 기록은 옛 설치의 것으로 남은 채
    // '맞췄다'고 알렸고, 그 뒤 켜질 때마다 한쪽만 설치됨 경보가 다시 떴다. 지금: 설치 기록은 먼저 읽어 둔 내용으로 만든다(원본을 다시 읽지 않는다).
    const w = world("sync_manifest");
    w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    w.open();
    const pre = w.drift().length === 1 && w.drift()[0].act === "sync";
    const extB = path.join(w.ext, "bridge", "b.js");
    w.reads.length = 0;
    w.busy.set(extB, 1); w.skip.set(extB, 1);                                            // 둘째 읽기가 있다면 그것만 실패
    const r = w.sync();
    const readsB = w.reads.filter((k) => k === path.resolve(extB)).length;
    w.busy.delete(extB); w.skip.delete(extB);
    const mani = JSON.parse(w.homeFile("deploy-manifest.json"));
    ok(pre && r.ok === true && readsB === 1 && w.homeFile("a.js") === "A1" && w.homeFile("b.js") === "B1" && mani.files["a.js"] === sha1("A1") && mani.files["b.js"] === sha1("B1") && w.stamp(), "★★(실행) 맞추기 단추는 원본을 한 번만 읽고, 설치 기록의 지문은 방금 넣은 내용 그대로(6회차: 둘째 읽기가 실패하면 설치 기록이 옛 설치의 것으로 남았다)");
    w.clearAll(); w.open(); w.open();
    ok(w.drift().length === 0, "★(실행) 맞춘 뒤에는 다시 켜도 한쪽만 설치됨 경보가 다시 뜨지 않음");
    w.done();
  }
  {
    // 맞추기 단추가 파일은 다 넣었는데 설치 기록을 쓰지 못한 경우 — 맞췄다고 알리지 않고 표식도 쓰지 않는다(다시 누르면 처음부터 다시 한다)
    const w = world("sync_manifest_writefail");
    w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    w.open();
    const maniBefore = w.homeFile("deploy-manifest.json");
    w.failWriteOn.add(path.resolve(path.join(w.home, "deploy-manifest.json")));
    const r = w.sync();
    ok(r.ok === false && !w.stamp() && w.homeFile("deploy-manifest.json") === maniBefore && w.homeFile("a.js") === "A2" && w.homeFile("b.js") === "B2" && !!r.backup && fs.readFileSync(path.join(r.backup, "a.js"), "utf8") === "A2", "★(실행) 설치 기록을 쓰지 못했으면 맞췄다고 알리지 않음 — 표식을 쓰지 않고 아무 파일도 바꾸지 않음(보관 폴더에는 그때의 파일이 그대로 들어 있음)");
    w.failWriteOn.clear();
    const r2 = w.sync();
    const mani = JSON.parse(w.homeFile("deploy-manifest.json"));
    ok(r2.ok === true && w.stamp() && mani.files["a.js"] === sha1("A1") && mani.files["b.js"] === sha1("B1"), "(실행) 다시 누르면 끝까지 맞춤(설치 기록 · 표식)");
    w.done();
  }
  {
    // 구현 검증 7회차 ①: 맞추기 단추를 눌렀는데 설치 기록 쓰기가 실패한 뒤, 다시 누르지 않고 창을 다시 연 경우. 종전: 단추가 파일을 먼저 넣어 '파일은 화면 쪽 판 · 설치 기록은 옛 설치의 것'인
    // 상태가 남았고, 그 상태로 창을 다시 열면 두 벌이 같아 덮는 단추가 사라지고 올리기도 미뤄져 '설치를 한 번 더' 경보만 남았다(사용자가 고른 맞추기를 마칠 길이 없다).
    // 지금: 단추는 설치 기록을 먼저 쓴다 — 쓰지 못하면 아무 파일도 바꾸지 않으므로, 창을 다시 열어도 같은 경보와 단추가 그대로 있고 다시 누르면 끝까지 맞춘다.
    const w = world("sync_manifest_reopen");
    w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    w.open();
    const pre = w.drift().length === 1 && w.drift()[0].act === "sync";
    const id0 = w.drift()[0].id;
    const mp = path.resolve(path.join(w.home, "deploy-manifest.json"));
    const maniBefore = w.homeFile("deploy-manifest.json");
    w.failWriteOn.add(mp);
    const r = w.sync();                                                                   // 설치 기록 쓰기가 실패 — 아무 파일도 바뀌지 않는다
    w.failWriteOn.clear();
    w.open(); w.open(); w.open();                                                         // 다시 누르지 않고 창을 세 번 다시 엶
    const still = w.drift().length === 1 && w.drift()[0].act === "sync" && w.drift()[0].id === id0;
    ok(pre && r.ok === false && w.homeFile("a.js") === "A2" && w.homeFile("b.js") === "B2" && w.homeFile("deploy-manifest.json") === maniBefore && !w.stamp() && still, "★★(실행) 맞추기 단추가 설치 기록을 쓰지 못하면 아무 파일도 바꾸지 않음 — 창을 다시 열어도 같은 경보와 덮는 단추가 그대로 있음(7회차: 파일만 바뀐 채 남아, 다시 열면 단추가 사라지고 '설치를 한 번 더' 경보만 남았다)");
    const r2 = w.sync();
    w.clearAll(); w.open(); w.open();
    const mani = JSON.parse(w.homeFile("deploy-manifest.json"));
    ok(r2.ok === true && w.stamp() && w.homeFile("a.js") === "A1" && mani.files["a.js"] === sha1("A1") && mani.files["b.js"] === sha1("B1") && w.drift().length === 0, "★(실행) 창을 다시 연 뒤에 다시 누르면 끝까지 맞추고, 그 뒤로 켜도 경보 없음");
    w.done();
    // 설치 기록은 썼는데 파일 하나를 쓰지 못한 경우 — 설치 기록(화면 쪽 판)과 일하는 쪽이 어긋난 채 남는다. 옛 설치와의 묶음은 끊겼으므로 창을 다시 열면 종전처럼 묻고(덮는 단추 있음),
    // 다시 누르면 끝까지 맞춘다(섞인 채로 조용히 굳지 않는다)
    const m = world("sync_file_writefail");
    m.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    m.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    m.open();
    m.failWriteOn.add(path.resolve(path.join(m.home, "b.js")));
    const mr = m.sync();
    m.failWriteOn.clear();
    const mm = JSON.parse(m.homeFile("deploy-manifest.json"));
    const mixed = mr.ok === false && !m.stamp() && m.homeFile("a.js") === "A1" && m.homeFile("b.js") === "B2" && mm.files["b.js"] === sha1("B1");
    m.open(); m.open();
    const asks = m.drift().length === 1 && m.drift()[0].act === "sync" && /어느 쪽이 나중 것인지 알 수 없어서/.test(m.drift()[0].detailKo) && m.homeFile("b.js") === "B2" && !m.stamp();
    const mr2 = m.sync();
    m.clearAll(); m.open();
    ok(mixed && asks && mr2.ok === true && m.stamp() && m.homeFile("b.js") === "B1" && m.drift().length === 0, "★(실행) 맞추기 단추가 설치 기록을 쓴 뒤 파일 하나를 쓰지 못하면, 창을 다시 열 때 묻는 경보(덮는 단추)가 뜨고 다시 누르면 끝까지 맞춤 — 섞인 채로 묻지 않고 덮거나 조용히 굳지 않음");
    m.done();
  }
  {
    // 구현 검증 8회차 ①: 확장을 지웠다가(제거 훅은 실행 파일과 표식만 지우고 설치 기록 · 설치 결과 기록은 남긴다) 같은 버전의 다른 판을 넣은 첫 켜짐에 설치 기록 쓰기만 한 번 실패한 경우.
    // 종전: 파일을 먼저 넣어 '파일은 새 판 · 설치 기록은 옛 설치의 것 · 표식 없음'이 남았고, 다음 켜짐부터는 두 벌이 같아 올리기를 미루는 갈래로만 들어가 설치 기록을 다시 쓰지 않았다
    // (켤 때마다 '설치를 한 번 더' 경보). 지금: 통째로 넣는 길도 설치 기록을 먼저 쓴다 — 쓰지 못하면 아무 파일도 넣지 않고, 다음 켜짐이 같은 길을 처음부터 다시 탄다.
    const fr = world("fresh_manifest_fail");
    fr.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    fr.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { step: "updated", verified: "same" });
    fr.open();                                                                            // 두 곳이 같음 → 올림(표식)
    const frPre = fr.stamp() && fr.drift().length === 0;
    for (const f of ["a.js", "b.js", ".bridge-deployed-by.json"]) fs.unlinkSync(path.join(fr.home, f)); // 제거 훅이 한 일(설치 기록 · 설치 결과 기록은 남는다)
    fr.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });                         // 같은 버전의 다른 판을 넣음
    const frMp = path.resolve(path.join(fr.home, "deploy-manifest.json"));
    const frOld = fr.homeFile("deploy-manifest.json");
    fr.failWriteOn.add(frMp);
    const fr1 = fr.open();                                                                // 처음 넣기 — 설치 기록 쓰기만 실패
    const frMid = fr1 === false && !fr.stamp() && !fs.existsSync(path.join(fr.home, "a.js")) && !fs.existsSync(path.join(fr.home, "b.js")) && fr.homeFile("deploy-manifest.json") === frOld && fr.drift().length === 0;
    fr.failWriteOn.clear();
    const fr2 = fr.open(); fr.open(); fr.open();
    const frMani = JSON.parse(fr.homeFile("deploy-manifest.json"));
    ok(frPre && frMid && fr2 === true && fr.stamp() && fr.homeFile("a.js") === "A2" && fr.homeFile("b.js") === "B2" && frMani.files["a.js"] === sha1("A2") && frMani.files["b.js"] === sha1("B2") && fr.drift().length === 0, "★★(실행) 처음 넣는 켜짐에 설치 기록을 쓰지 못하면 아무 파일도 넣지 않음 — 다음 켜짐이 같은 길을 다시 타서 설치 기록 · 파일 · 표식을 모두 쓰고 경보가 없음(8회차: 파일만 들어간 채 남아, 켤 때마다 옛 설치 기록으로 '설치를 한 번 더' 경보)");
    fr.done();
    // 구현 검증 7회차 ②: 표식이 있는 채로(확장이 관리) 같은 버전의 다른 확장이 들어와 통째로 넣는 켜짐에 설치 기록 쓰기가 한 번 실패한 경우. 종전: 파일은 새 판으로 바뀌고 설치 기록만 옛 것으로 남은 채
    // 같은 버전의 옛 표식이 남아, 다음 켜짐이 지름길로 들어가 옛 설치 기록을 그대로 두었다(켤 때마다 '설치를 한 번 더' 경보). 지금: 설치 기록을 먼저 쓰므로, 쓰지 못한 켜짐에는 아무 파일도
    // 바뀌지 않고 경보도 그대로다 — 다음 켜짐이 같은 길(두 벌이 다르다)을 처음부터 다시 탄다.
    const w = world("managed_manifest_stale");
    w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { step: "updated", verified: "same" });
    w.open();                                                                             // 두 곳이 같음 → 올림(표식)
    const pre = w.stamp() && w.drift().length === 0;
    w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });                          // 같은 버전의 다른 확장이 설치기를 거치지 않고 들어옴
    const mp = path.resolve(path.join(w.home, "deploy-manifest.json"));
    const maniBefore = w.homeFile("deploy-manifest.json");
    w.failWriteOn.add(mp);
    const p1 = w.open();                                                                  // 표식이 있어 통째로 넣는 길 — 설치 기록 쓰기가 실패
    const mid = p1 === false && w.stamp() && w.homeFile("a.js") === "A1" && w.homeFile("b.js") === "B1" && w.homeFile("deploy-manifest.json") === maniBefore && w.drift().length === 0;
    w.failWriteOn.clear();
    const p2 = w.open(); w.open();
    const mani = JSON.parse(w.homeFile("deploy-manifest.json"));
    ok(pre && mid && p2 === true && w.stamp() && w.homeFile("a.js") === "A2" && w.homeFile("b.js") === "B2" && mani.files["a.js"] === sha1("A2") && mani.files["b.js"] === sha1("B2") && w.drift().length === 0, "★★(실행) 표식이 있는 채로 통째로 넣는 켜짐에 설치 기록을 쓰지 못하면 아무 파일도 바뀌지 않고 경보도 그대로 — 다음 켜짐이 설치 기록과 파일을 모두 새 판으로 바꾸고 경보가 없음(7회차: 옛 지문이 굳어 켤 때마다 '설치를 한 번 더' 경보)");
    // 설치 기록은 썼는데 파일 하나를 쓰지 못한 경우 — 표식을 새로 쓰지 않고 경보도 건드리지 않는다. 옛 표식이 남아 있으므로 다음 켜짐이 다시 통째로 넣는다
    w.setExt({ "a.js": "A3", "b.js": "B3" }, { "x.js": "X3" });
    w.failWriteOn.add(path.resolve(path.join(w.home, "b.js")));
    const p3 = w.open();
    const mixed = p3 === false && w.homeFile("a.js") === "A3" && w.homeFile("b.js") === "B2" && JSON.parse(w.homeFile("deploy-manifest.json")).files["b.js"] === sha1("B3") && w.drift().length === 0;
    w.failWriteOn.clear();
    const p4 = w.open();
    ok(mixed && p4 === true && w.stamp() && w.homeFile("b.js") === "B3" && w.drift().length === 0, "★(실행) 표식이 있는 길에서 설치 기록을 쓴 뒤 파일 하나를 쓰지 못하면 그 켜짐에는 경보를 건드리지 않고, 다음 켜짐이 다시 통째로 넣어 맞춤");
    w.done();
    // 구현 검증 8회차 ② ③: 표식이 있는 지름길(두 벌이 같다)은 이 확장의 파일을 이미 그대로 말하는 설치 기록을 건드리지 않는다(더 실린 이름은 보지 않는다). 설치기가 a · b · c 를 넣고 화면 쪽까지 들어간 설치를 올린 뒤, 같은 버전의 확장이
    // a · b 만 아는 판(화면 X1)으로 바뀐 경우 — 일하는 쪽에는 그 설치가 넣은 c 가 그대로 있다. 종전(7회차의 고침): 지름길이 설치 기록을 이 확장이 아는 이름만으로 다시 써서 그 설치와의
    // 묶음이 끊겼고, 화면 차이도 확장에 없는 c 도 알리지 않았다(경보 0건). 다시 쓰기가 실패한 켜짐에는 확인해 둔 경보가 옛 기록으로 바뀌었다가 다음 켜짐에 사라졌다.
    const names = ["a.js", "b.js", "c.js"];
    const sh = world("managed_names_shrink", names);
    sh.setExt({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X2" });
    sh.install({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    sh.open();                                                                            // 두 곳이 같음 → 올림(표식 · 설치 기록의 이름 a · b · c)
    const shPre = sh.stamp() && sh.drift().length === 0;
    sh.setExt({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X1" });              // 먼저 화면 쪽만 다른 판으로
    sh.open();
    const sh1 = sh.drift().length === 1 && sh.drift()[0].act === "reinstall" && /그 설치는 화면 쪽까지 들어갔다고 기록돼 있어요/.test(sh.drift()[0].detailKo) && /다른 파일 1개/.test(sh.drift()[0].detailKo);
    const shId1 = sh.drift()[0].id; sh.events.forEach((e) => { if (e.id === shId1) e.ack = true; });
    names.length = 2;                                                                     // 이 확장이 아는 이름이 a · b 로 줄어듦
    fs.unlinkSync(path.join(sh.ext, "bridge", "c.js"));
    const shMp = path.resolve(path.join(sh.home, "deploy-manifest.json"));
    const shMani = sh.homeFile("deploy-manifest.json");
    sh.failWriteOn.add(shMp);                                                             // 설치 기록을 쓰려 했다면 실패한다 — 쓰지 않으므로 아래 결과가 쓰기 실패와 무관하다
    sh.open();
    const sh2 = sh.drift().length === 1 && sh.drift()[0].act === "reinstall" && /다른 파일 2개/.test(sh.drift()[0].detailKo);
    const shId2 = sh.drift()[0].id;
    sh.failWriteOn.clear();
    sh.open(); sh.open();
    ok(shPre && sh1 && sh2 && shId2 !== shId1 && sh.drift().length === 1 && sh.drift()[0].id === shId2 && sh.homeFile("deploy-manifest.json") === shMani && sh.homeFile("c.js") === "C" && sh.stamp(), "★★(실행) 표식이 있는 지름길은 이 확장의 파일을 그대로 말하는 설치 기록을 건드리지 않음(그 설치만 아는 이름이 더 실려 있어도) — 이 확장이 아는 이름이 줄어도 그 설치와의 묶음이 남아 화면 차이와 확장에 없는 파일을 알리고(다른 파일 2개), 그 경보가 켤 때마다 그대로임(8회차: 설치 기록을 다시 써서 경보 0건 · 다시 쓰기가 실패한 켜짐에만 경보가 떴다가 사라짐)");
    sh.done();
    // 8회차 뒤 스스로 찾은 것: 같은 상태(그 설치만 아는 c 가 실린 설치 기록 · 확장은 a · b 만 앎 · 화면이 그 설치와 다름 · 재설치 경보를 확인해 둠)에서 파일 하나가 한 번 읽히지 않은 켜짐.
    // 표식이 있는 길은 읽히지 않은 파일을 다른 것으로 보아 통째로 다시 넣는다(종전 그대로). 그때 설치 기록을 이 확장이 아는 이름만으로 다시 쓰면 c 가 빠져 그 설치와의 묶음이 끊기고,
    // 확인해 둔 경보가 사라진 채 화면 차이를 다시 알리지 않았다. 지금: 있는 설치 기록이 넣으려는 내용을 이미 그대로 말하고 있으면 다시 쓰지 않는다 — 내용이 같은 다시 넣기는 지름길과 같은 결과다.
    for (const who of ["ext", "home"]) {
      const names2 = ["a.js", "b.js", "c.js"];
      const rr = world("names_shrink_readfail_" + who, names2);
      rr.setExt({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X2" });
      rr.install({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
      rr.open();                                                                          // 두 곳이 같음 → 올림(표식 · 설치 기록의 이름 a · b · c)
      rr.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X1" });
      names2.length = 2; fs.unlinkSync(path.join(rr.ext, "bridge", "c.js"));
      rr.open();                                                                          // 재설치 경보(다른 파일 2개)
      const rrId = rr.drift().length === 1 ? rr.drift()[0].id : null;
      rr.events.forEach((e) => { if (e.id === rrId) e.ack = true; });
      const rrMani = rr.homeFile("deploy-manifest.json");
      rr.busy.set(path.resolve(path.join(who === "ext" ? path.join(rr.ext, "bridge") : rr.home, "a.js")), 1);
      const rr1 = rr.open();                                                              // a.js 가 한 번 읽히지 않음 → 통째로 다시 넣는 길
      const rrMid = rr.homeFile("deploy-manifest.json") === rrMani && rr.drift().length === 1 && rr.drift()[0].id === rrId && rr.drift()[0].ack === true && rr.homeFile("a.js") === "A" && rr.homeFile("c.js") === "C" && rr.stamp();
      rr.open(); rr.open();
      ok(rrId !== null && rr1 === true && rrMid && rr.homeFile("deploy-manifest.json") === rrMani && rr.drift().length === 1 && rr.drift()[0].id === rrId && rr.drift()[0].ack === true, "★★(실행) 그 설치만 아는 이름이 실린 설치 기록 아래에서 " + (who === "ext" ? "확장의 사본" : "일하는 쪽 파일") + " 하나가 한 번 읽히지 않아 통째로 다시 넣어도 설치 기록을 다시 쓰지 않음 — 그 설치와의 묶음이 남아 확인해 둔 경보가 그대로임(종전: 이름이 빠져 경보가 사라지고 화면 차이를 다시 알리지 않음)");
      rr.done();
    }
    {
      const ms = world("managed_same_redeploy");
      const mp2 = path.join(ms.home, "deploy-manifest.json");
      ms.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
      ms.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { step: "updated", verified: "same" });
      ms.open();                                                                          // 올림(표식)
      const mark = () => { const o = JSON.parse(fs.readFileSync(mp2, "utf8")); o.note = "keep"; fs.writeFileSync(mp2, JSON.stringify(o)); return fs.readFileSync(mp2, "utf8"); }; // 다시 쓰면 사라지는 표시
      let kept = mark();
      ms.busy.set(path.resolve(path.join(ms.ext, "bridge", "b.js")), 1);
      const ms1 = ms.open();                                                              // 확장의 사본이 한 번 읽히지 않음 → 통째로 다시 넣는 길(내용은 같다)
      ok(ms1 === true && ms.homeFile("deploy-manifest.json") === kept && ms.stamp() && ms.drift().length === 0, "(실행) 내용이 같은 다시 넣기(확장의 사본이 한 번 읽히지 않은 켜짐)는 설치 기록을 다시 쓰지 않음(끼워 둔 표시가 남음)");
      ms.setHome({ "a.js": "HACK" });
      const ms2 = ms.open();                                                              // 일하는 쪽 파일만 달라짐 → 확장의 것으로 다시 넣음
      ok(ms2 === true && ms.homeFile("a.js") === "A1" && ms.homeFile("deploy-manifest.json") === kept, "(실행) 표식이 있는 길에서 일하는 쪽 파일만 달라진 경우 — 파일은 확장의 것으로 다시 넣고, 이미 그 내용을 말하는 설치 기록은 다시 쓰지 않음");
      // 아래 넷은 '이미 그대로 말하고 있지 않은' 설치 기록 — 종전대로 다시 쓴다(끼워 둔 표시가 사라진다)
      { const o = JSON.parse(kept); o.version = "0.1.109"; fs.writeFileSync(mp2, JSON.stringify(o)); }
      ms.setHome({ "a.js": "HACK" }); ms.open();
      const v1 = JSON.parse(ms.homeFile("deploy-manifest.json"));
      const verOk = v1.version === "0.1.110" && v1.note === undefined && ms.homeFile("a.js") === "A1";
      { const o = JSON.parse(mark()); delete o.files["b.js"]; fs.writeFileSync(mp2, JSON.stringify(o)); }
      ms.setHome({ "a.js": "HACK" }); ms.open();
      const v2 = JSON.parse(ms.homeFile("deploy-manifest.json"));
      const nameOk = v2.files["b.js"] === sha1("B1") && v2.note === undefined;
      { const o = JSON.parse(mark()); o.schema = "other"; fs.writeFileSync(mp2, JSON.stringify(o)); }
      ms.setHome({ "a.js": "HACK" }); ms.open();
      const v3 = JSON.parse(ms.homeFile("deploy-manifest.json"));
      const schemaOk = v3.schema === "deploy-manifest-v1" && v3.note === undefined;
      fs.writeFileSync(mp2, "{broken");
      ms.setHome({ "a.js": "HACK" }); ms.open();
      let v4 = null; try { v4 = JSON.parse(ms.homeFile("deploy-manifest.json")); } catch { v4 = null; }
      ok(verOk && nameOk && schemaOk && v4 !== null && v4.files["a.js"] === sha1("A1") && ms.homeFile("a.js") === "A1" && ms.stamp(), "(실행) 설치 기록의 버전이 다르거나 · 이름이 빠졌거나 · 꼴 표시가 다르거나 · 깨졌으면 다시 넣을 때 종전대로 다시 씀");
      // 설치 기록이 없거나 이번에 읽히지 않으면(그대로 말하는지 확인되지 않음) 통째로 넣기 전에 넣을 내용으로 먼저 다시 쓴다 — 넣는 파일과 설치 기록이 맞아야 한다
      fs.unlinkSync(mp2);
      ms.setHome({ "a.js": "HACK" });
      const ms5 = ms.open();
      let v5 = null; try { v5 = JSON.parse(ms.homeFile("deploy-manifest.json")); } catch { v5 = null; }
      const absentOk = ms5 === true && v5 !== null && v5.version === "0.1.110" && v5.files["a.js"] === sha1("A1") && v5.files["b.js"] === sha1("B1") && ms.homeFile("a.js") === "A1";
      kept = mark();
      ms.busy.set(path.resolve(mp2), 1);                                                  // 설치 기록의 첫 읽기(그대로 말하는지 살피는 읽기)만 실패
      ms.setHome({ "a.js": "HACK" });
      const ms6 = ms.open();
      const v6 = JSON.parse(ms.homeFile("deploy-manifest.json"));
      ok(absentOk && ms6 === true && (ms.busy.get(path.resolve(mp2)) || 0) === 0 && v6.note === undefined && v6.files["a.js"] === sha1("A1") && ms.homeFile("a.js") === "A1" && ms.stamp() && ms.drift().length === 0, "(실행) 표식이 있는 길의 통째 넣기에서 설치 기록이 없거나 이번에 읽히지 않으면 넣을 내용으로 먼저 다시 씀(그대로 말하는 것이 확인된 때에만 다시 쓰지 않음)");
      ms.done();
      // 처음 넣기는 종전대로 언제나 설치 기록을 이 확장의 이름으로 다시 쓴다 — 확장을 지웠다가(그 확장이 아는 a · b · c 와 표식이 지워짐) a · b 만 아는 같은 내용의 판을 넣은 첫 켜짐.
      // 남아 있던 설치 기록(a · b · c)을 그대로 두면, 이미 지워진 c 를 가리키는 기록으로 화면이 같은데도 '다른 판'이라고 알린다.
      const names3 = ["a.js", "b.js", "c.js"];
      const fz = world("fresh_names_shrink", names3);
      fz.setExt({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X1" });
      fz.install({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X1" }, { step: "updated", verified: "same" });
      fz.open();
      for (const f of ["a.js", "b.js", "c.js", ".bridge-deployed-by.json"]) fs.unlinkSync(path.join(fz.home, f)); // 제거 훅이 한 일
      names3.length = 2; fs.unlinkSync(path.join(fz.ext, "bridge", "c.js"));
      const fz1 = fz.open();
      ok(fz1 === true && fz.stamp() && Object.keys(JSON.parse(fz.homeFile("deploy-manifest.json")).files).sort().join(",") === "a.js,b.js" && fz.homeFile("a.js") === "A" && fz.drift().length === 0, "(실행) 처음 넣기는 있는 설치 기록이 같은 내용을 말해도 이 확장의 이름으로 다시 씀(종전 그대로 — 다시 쓰지 않는 것은 표식이 있는 길뿐)");
      fz.done();
    }
    // 처음 넣는 길에서 설치 기록은 썼는데 파일 하나를 쓰지 못한 경우 — 표식을 쓰지 않는다. 다음 켜짐이 빠진 파일을 채우고(설치 기록이 이미 이 확장의 판을 말한다), 그다음 켜짐이 올린다
    const ff = world("fresh_file_fail");
    ff.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
    ff.failWriteOn.add(path.resolve(path.join(ff.home, "b.js")));
    const ff1 = ff.open();
    const ffMid = ff1 === false && !ff.stamp() && ff.homeFile("a.js") === "A" && !fs.existsSync(path.join(ff.home, "b.js")) && JSON.parse(ff.homeFile("deploy-manifest.json")).files["b.js"] === sha1("B") && ff.drift().length === 0;
    ff.failWriteOn.clear();
    ff.open();
    const ffFilled = ff.homeFile("b.js") === "B" && ff.stamp() && ff.drift().length === 0; // 채운 바로 그 켜짐에 표식이 붙는다(채워서 두 벌이 같아진 켜짐은 같은 켜짐에 올린다 — 구현 검증 12회차 · 13회차)
    ff.open();
    ok(ffMid && ffFilled && ff.stamp() && ff.drift().length === 0, "(실행) 처음 넣는 길에서 설치 기록을 쓴 뒤 파일 하나를 쓰지 못하면 표식을 쓰지 않음 — 다음 켜짐이 빠진 파일을 채우고 그 켜짐에 올림(표식 · 경보 없음 · 그다음 켜짐에도 그대로)");
    ff.done();
  }
  {
    // 구현 검증 9회차 ①: 이전 판이 남긴 상태. 이전 판은 통째로 넣은 뒤 설치 기록 쓰기가 실패해도 표식을 썼다 — 파일은 새 판(A2 · B2) · 설치 기록은 옛 판(A1 · B1) · 표식 있음.
    // 그 뒤로는 두 벌이 같아 지름길만 타므로, 지름길이 '없을 때만 채운다'면 옛 지문이 끝내 남는다(설치 기록과 파일을 견주는 점검이 계속 거부한다).
    // 지금: 지름길이 있는 설치 기록을 살펴, 이 확장의 파일에 대해 확실히 다른 말을 하면 고쳐 쓴다.
    const putStamp = (w) => fs.writeFileSync(path.join(w.home, ".bridge-deployed-by.json"), JSON.stringify({ version: w.ver, ts: TS }) + "\n");
    const agrees = (w, names) => { // 설치 기록과 파일을 견주는 점검이 보는 것 — 이름이 꼭 맞고 파일마다 지문이 같다
      let m = null; try { m = JSON.parse(w.homeFile("deploy-manifest.json")); } catch { return false; }
      return !!m && m.schema === "deploy-manifest-v1" && Object.keys(m.files).sort().join(",") === names.join(",") && names.every((f) => m.files[f] === sha1(w.homeFile(f)));
    };
    const legacy = (name, rec) => { // rec = 옛 설치의 설치 결과 기록(화면 X1)이 남아 있는가 — 남아 있으면 옛 설치 기록과 묶여 있어, 옛 기록으로 가리면 '다른 판' 경보가 뜬다
      const w = world(name);
      w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
      w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, rec ? { step: "updated", verified: "same" } : { noRecord: true });
      w.setHome({ "a.js": "A2", "b.js": "B2" });
      putStamp(w);
      return w;
    };
    const lg = legacy("legacy_stale_manifest", false);
    const lgBefore = !agrees(lg, ["a.js", "b.js"]) && lg.stamp();
    const lg1 = lg.open();
    const lgM = JSON.parse(lg.homeFile("deploy-manifest.json"));
    ok(lgBefore && lg1 === false && agrees(lg, ["a.js", "b.js"]) && lgM.version === "0.1.110" && lgM.files["a.js"] === sha1("A2") && lg.homeFile("a.js") === "A2" && lg.stamp() && lg.drift().length === 0, "★★(실행) 이전 판이 남긴 옛 설치 기록(표식 있음 · 파일은 새 판)을 첫 켜짐이 고쳐 씀 — 설치 기록과 파일이 맞음(9회차: 지름길이 '없을 때만 채워' 옛 지문이 끝내 남았다)");
    const lgKeep = lg.homeFile("deploy-manifest.json");
    lg.failWriteOn.add(path.resolve(path.join(lg.home, "deploy-manifest.json")));          // 다시 쓰려 했다면 실패한다 — 쓰지 않으므로 무관하다
    const lg2 = lg.open(); lg.open();
    lg.failWriteOn.clear();
    ok(lg2 === false && lg.homeFile("deploy-manifest.json") === lgKeep && lg.drift().length === 0, "(실행) 고쳐 쓴 뒤의 켜짐은 설치 기록을 다시 쓰지 않음(이미 그대로 말한다)");
    lg.done();
    // 고쳐 쓰기가 한 번 실패한 켜짐 · 설치 기록이 한 번 읽히지 않은 켜짐 · 견줄 확장의 사본이 한 번 읽히지 않은 켜짐 — 경보를 건드리지 않고, 다음 켜짐이 고쳐 쓴다.
    // 옛 설치의 설치 결과 기록이 남아 있는 꼴로 본다: 옛 설치 기록인 채로 경보를 맞추면 '화면 쪽이 그 설치와 달라요'가 한 번 떴다가 다음 켜짐에 사라진다.
    for (const how of ["쓰기 실패", "설치 기록 읽기 실패", "사본 읽기 실패"]) {
      const w = legacy("legacy_stale_" + (how === "쓰기 실패" ? "wfail" : how === "설치 기록 읽기 실패" ? "mbusy" : "sbusy"), true);
      const mp = path.resolve(path.join(w.home, "deploy-manifest.json"));
      const old = w.homeFile("deploy-manifest.json");
      const extA = path.resolve(path.join(w.ext, "bridge", "a.js"));
      if (how === "쓰기 실패") w.failWriteOn.add(mp);
      else if (how === "설치 기록 읽기 실패") w.busy.set(mp, 1);                           // 설치 기록의 첫 읽기(지름길이 살피는 읽기)만 실패
      else { w.busy.set(extA, 1); w.skip.set(extA, 1); }                                   // 두 벌을 견주는 첫 읽기는 되고, 설치 기록과 견줄 둘째 읽기만 실패
      const r1 = w.open();
      const mid = r1 === false && w.homeFile("deploy-manifest.json") === old && w.drift().length === 0 && w.stamp() && w.homeFile("a.js") === "A2" && (w.busy.get(mp) || 0) === 0 && (w.busy.get(extA) || 0) === 0;
      w.failWriteOn.clear();
      const r2 = w.open(); w.open();
      ok(mid && r2 === false && agrees(w, ["a.js", "b.js"]) && w.drift().length === 0 && w.stamp(), "★★(실행) 옛 설치 기록을 고쳐 써야 하는 켜짐의 " + how + " 한 번 — 그 켜짐은 설치 기록도 경보도 그대로(옛 설치와의 묶음으로 '다른 판' 경보를 띄우지 않음) · 다음 켜짐이 고쳐 쓰고 경보 없음");
      w.done();
    }
    // 있는 설치 기록이 다른 말을 하는 나머지 꼴 — 버전이 빈 값(9회차 ②가 남긴 꼴) · 옛 버전 · 깨짐 · 이름이 빠짐: 모두 고쳐 쓴다. 없으면 채운다(종전 그대로).
    {
      const w = world("managed_manifest_repair");
      const mp = path.join(w.home, "deploy-manifest.json");
      w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
      w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
      w.open();                                                                           // 두 벌이 같음 → 올림(표식)
      const good = w.homeFile("deploy-manifest.json");
      const pre = w.stamp() && agrees(w, ["a.js", "b.js"]);
      const tryWith = (mut) => { const o = JSON.parse(good); mut(o); fs.writeFileSync(mp, JSON.stringify(o)); w.open(); const m = JSON.parse(w.homeFile("deploy-manifest.json")); return m.version === "0.1.110" && agrees(w, ["a.js", "b.js"]) && w.drift().length === 0; };
      const emptyVer = tryWith((o) => { o.version = ""; });
      const oldVer = tryWith((o) => { o.version = "0.1.109"; });
      const noName = tryWith((o) => { delete o.files["b.js"]; });
      const badSchema = tryWith((o) => { o.schema = "other"; });
      fs.writeFileSync(mp, "{broken"); w.open();
      const broken = agrees(w, ["a.js", "b.js"]);
      fs.unlinkSync(mp); w.open();
      const filled = agrees(w, ["a.js", "b.js"]);
      ok(pre && emptyVer && oldVer && noName && badSchema && broken && filled && w.stamp(), "★(실행) 표식이 있는 지름길은 다른 말을 하는 설치 기록을 고쳐 씀 — 버전이 빈 값 · 옛 버전 · 이 확장의 이름이 빠짐 · 꼴 표시가 다름 · 깨짐 · 없으면 채움(모두 이 확장의 버전과 지문으로)");
      // 없는 설치 기록을 채우지 못한 켜짐도 경보를 건드리지 않는다(남아 있던 경보를 그 켜짐에 지우지 않음) — 다음 켜짐이 채우고 맞춘다
      fs.unlinkSync(mp);
      w.events.push({ id: "left", ack: true, ts: TS, session: "", workspace: w.ws, kind: "bridge-drift", severity: "warning", detail: "남은 경보", detailKo: "남은 경보", detailEn: "left", sig: "left", act: "sync" });
      w.failWriteOn.add(path.resolve(mp));
      const f1 = w.open();
      const fMid = f1 === false && !fs.existsSync(mp) && w.drift().length === 1 && w.drift()[0].id === "left";
      w.failWriteOn.clear();
      w.open();
      ok(fMid && agrees(w, ["a.js", "b.js"]) && w.drift().length === 0, "(실행) 없는 설치 기록을 채우지 못한 켜짐은 경보를 건드리지 않음 — 다음 켜짐이 채우고 남은 경보를 지움");
      w.done();
    }
    // 다른 말을 하는 설치 기록을 고쳐 쓸 때는 이 확장이 아는 이름으로 통째로 다시 쓴다(통째로 넣는 길과 같다) — 그 설치만 아는 이름이 실려 있어도 그 기록은 믿고 남길 근거가 없다.
    {
      const w = world("legacy_stale_extra_name");
      w.setExt({ "a.js": "A2", "b.js": "B" }, { "x.js": "X1" });
      w.setHome({ "a.js": "A2", "b.js": "B", "c.js": "C" });
      fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: "0.1.110", ts: TS, files: { "a.js": sha1("A1"), "b.js": sha1("B"), "c.js": sha1("C") } }));
      putStamp(w);
      w.open();
      ok(agrees(w, ["a.js", "b.js"]) && w.homeFile("c.js") === "C" && w.drift().length === 0, "(실행) 옛 지문이 남은 설치 기록은 이 확장이 아는 이름으로 통째로 고쳐 씀(그 설치만 아는 이름은 빠짐 · 그 파일 자체는 그대로)");
      w.done();
    }
    // 구현 검증 10회차: 확장이 관리한다는 표식이 '있는데 이번 켜짐에 읽히지 않은' 경우(없음이 아닌 읽기 오류). 그 켜짐은 종전대로 표식이 없는 길의 규칙으로 파일을 다루되,
    // 이 종류의 경보는 건드리지 않는다 — 표식이 읽혔다면 달랐을 판정으로 확인해 둔 경보를 지우거나 바꾸면, 다음 정상 켜짐에 같은 경보가 새 번호 · 확인 안 함으로 돌아온다(확인함이 풀린다).
    {
      const stampP = (w) => path.resolve(path.join(w.home, ".bridge-deployed-by.json"));
      // (가) 설치 결과 기록이 지금 든 파일(A2 · B2)과 묶여 있고 화면이 그 설치와 다름(X2 ≠ X1) → '설치를 한 번 더' 경보를 확인해 둠. 그 뒤 설치 기록만 옛 지문(A1 · B1)으로 남은 꼴(이전 판이 남긴 상태).
      const mkLegacyAck = (name) => {
        const w = world(name);
        w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
        w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
        putStamp(w);
        w.open();
        const d = w.drift();
        const id = d.length === 1 && d[0].act === "reinstall" ? d[0].id : null;
        w.events.forEach((e) => { if (e.id === id) e.ack = true; });
        fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: "0.1.110", ts: TS, files: { "a.js": sha1("A1"), "b.js": sha1("B1") } }));
        return { w, id };
      };
      const same = (w, id) => w.drift().length === 1 && w.drift()[0].id === id && w.drift()[0].ack === true && w.drift()[0].act === "reinstall";
      const c1 = mkLegacyAck("stamp_busy_legacy_ctl");
      c1.w.open();
      const ctl1 = !!c1.id && agrees(c1.w, ["a.js", "b.js"]) && same(c1.w, c1.id);
      c1.w.done();
      const s1 = mkLegacyAck("stamp_busy_legacy");
      s1.w.busy.set(stampP(s1.w), 1);                                                     // 표식 읽기만 한 번 실패
      s1.w.open();
      const s1Mid = (s1.w.busy.get(stampP(s1.w)) || 0) === 0 && same(s1.w, s1.id) && s1.w.homeFile("a.js") === "A2" && s1.w.stamp();
      s1.w.open(); s1.w.open(); s1.w.open(); s1.w.open();
      ok(ctl1 && !!s1.id && s1Mid && same(s1.w, s1.id) && agrees(s1.w, ["a.js", "b.js"]), "★★(실행) 표식이 한 번 읽히지 않은 켜짐에 확인해 둔 '설치를 한 번 더' 경보를 지우지 않음 — 그 뒤 네 번 켜도 같은 번호 · 확인함 그대로(10회차: 고치기 전의 판정으로 지워, 다음 켜짐에 새 번호 · 확인 안 함으로 돌아왔다) · 설치 기록은 고쳐짐");
      s1.w.done();
      // (나) 같은 버전의 두 판(A1 · B1 / A2 · B2)이 번갈아 들어오는 꼴: 프로젝트 A 가 경보를 확인해 둔 뒤 다른 프로젝트 창에서 다른 판이 넣어졌고, 다시 처음 판으로 A 를 여는 켜짐에 표식이 읽히지 않음.
      const mkSwapAck = (name) => {
        const w = world(name);
        const projA = w.ws, projB = path.join(w.dir, "projB");
        w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
        w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
        putStamp(w);
        w.open();
        const d = w.drift();
        const id = d.length === 1 && d[0].act === "reinstall" ? d[0].id : null;
        w.events.forEach((e) => { if (e.id === id) e.ack = true; });
        w.ws = projB; w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" }); w.open();     // 다른 프로젝트 창 · 다른 판 → 통째로 넣음
        const swapped = w.homeFile("a.js") === "A2" && w.homeFile("b.js") === "B2";
        w.ws = projA; w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });               // 다시 처음 판 · 프로젝트 A
        return { w, id, swapped };
      };
      const c2 = mkSwapAck("stamp_busy_swap_ctl");
      c2.w.open();
      const ctl2 = !!c2.id && c2.swapped && c2.w.homeFile("a.js") === "A1" && same(c2.w, c2.id);
      c2.w.done();
      const s2 = mkSwapAck("stamp_busy_swap");
      s2.w.busy.set(stampP(s2.w), 1);
      s2.w.open();
      const s2Mid = (s2.w.busy.get(stampP(s2.w)) || 0) === 0 && same(s2.w, s2.id) && s2.w.homeFile("a.js") === "A2";   // 그 켜짐: 있던 파일은 바꾸지 않음(표식 없는 길 · 묻지 않고 맞추는 조건이 아님) · 경보 그대로
      s2.w.open(); s2.w.open();
      ok(ctl2 && s2.swapped && s2Mid && same(s2.w, s2.id) && s2.w.homeFile("a.js") === "A1" && s2.w.homeFile("b.js") === "B1", "★★(실행) 다른 판이 넣어진 뒤 처음 판으로 다시 여는 켜짐에 표식이 한 번 읽히지 않아도 확인해 둔 경보를 묻는 경보로 바꾸지 않음 — 다음 켜짐이 스스로 맞추고 같은 번호 · 확인함 그대로");
      s2.w.done();
      // (다) 있던 경보가 없는 흔한 꼴: 같은 버전의 다른 판 확장이 들어온 첫 켜짐에 표식이 읽히지 않아도 묻는 경보(덮는 단추)를 한 번 띄웠다가 지우지 않는다
      const n = world("stamp_busy_no_transient");
      n.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
      n.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
      n.open();                                                                           // 두 벌이 같음 → 올림(표식)
      n.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
      n.busy.set(stampP(n), 1);
      n.open();
      const nMid = (n.busy.get(stampP(n)) || 0) === 0 && n.drift().length === 0 && n.homeFile("a.js") === "A1" && n.stamp();
      n.open();
      ok(nMid && n.homeFile("a.js") === "A2" && n.homeFile("b.js") === "B2" && n.drift().length === 0 && agrees(n, ["a.js", "b.js"]), "★(실행) 표식이 한 번 읽히지 않은 켜짐에 묻는 경보를 띄우지 않음(있던 파일도 그대로) — 다음 켜짐이 통째로 넣고 경보 없음");
      n.done();
      // (라) 경계: 표식이 읽혔는데 깨져 있는 것(해석되지 않음)은 종전대로 없는 것으로 본다 — 그 판정은 켤 때마다 같으므로 경보를 맞춘다(묻는 경보가 뜬다 · 조용히 멈추지 않는다)
      const k = world("stamp_broken_asks");
      k.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
      k.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
      fs.writeFileSync(path.join(k.home, ".bridge-deployed-by.json"), "{broken");
      k.open();
      ok(k.drift().length === 1 && k.drift()[0].act === "sync" && k.homeFile("a.js") === "A1", "(실행) 깨진 표식(읽혔지만 해석되지 않음)은 종전대로 없는 것으로 보고 묻는다 — 읽히지 않은 것과 다르다");
      k.done();
      // (마) 표식이 한 번 읽히지 않은 켜짐에도 파일 쪽 일은 종전대로다: 두 벌이 같으면 표식과 설치 기록을 새로 쓴다(경보는 건드리지 않는다)
      const p = world("stamp_busy_promote");
      p.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
      p.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
      p.open();
      p.events.push({ id: "left", ack: true, ts: TS, session: "", workspace: p.ws, kind: "bridge-drift", severity: "warning", detail: "남은 경보", detailKo: "남은 경보", detailEn: "left", sig: "left", act: "sync" });
      p.busy.set(stampP(p), 1);
      const pr = p.open();
      const pMid = pr === true && p.stamp() && agrees(p, ["a.js", "b.js"]) && p.drift().length === 1 && p.drift()[0].id === "left";
      p.open();
      ok(pMid && p.drift().length === 0, "(실행) 표식이 한 번 읽히지 않은 켜짐: 두 벌이 같으면 표식과 설치 기록을 새로 쓰고 경보는 그대로 — 표식이 읽히는 다음 켜짐이 남은 경보를 맞춤");
      p.done();
    }
    // 구현 검증 9회차 ②: 설치 기록에 적는 버전은 켜질 때 이미 가진 확장 버전이다 — 확장 폴더의 package.json 을 다시 읽지 않는다(없어도 · 읽히지 않아도 버전이 그대로 적힌다).
    // 종전: 있는 설치 기록을 살필 때의 읽기는 되고 쓸 때의 읽기만 실패한 켜짐에 빈 버전이 적힌 채 성공으로 끝났고, 그 뒤로는 두 벌이 같아 아무도 고쳐 쓰지 않았다.
    {
      const w = world("manifest_version_handed");
      w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
      w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
      w.open();                                                                           // 올림(표식)
      const pkg = path.join(w.ext, "package.json");
      fs.unlinkSync(pkg);                                                                 // 다시 읽으려 했다면 빈 버전이 된다
      w.setHome({ "a.js": "HACK" });
      const r1 = w.open();                                                                // 표식이 있는 길 — 통째로 다시 넣음(설치 기록은 이미 그대로 말한다)
      const v1 = JSON.parse(w.homeFile("deploy-manifest.json")).version;
      fs.writeFileSync(path.join(w.ext, "bridge", "a.js"), "A2");                          // 같은 버전의 다른 판 → 통째로 넣으며 설치 기록을 다시 씀
      const r2 = w.open();
      const v2 = JSON.parse(w.homeFile("deploy-manifest.json"));
      { const o = JSON.parse(w.homeFile("deploy-manifest.json")); o.files["b.js"] = sha1("옛"); fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify(o)); }
      w.open();                                                                           // 지름길 — 다른 말을 하는 설치 기록을 고쳐 씀
      const v3 = JSON.parse(w.homeFile("deploy-manifest.json"));
      ok(r1 === true && v1 === "0.1.110" && r2 === true && v2.version === "0.1.110" && v2.files["a.js"] === sha1("A2") && v3.version === "0.1.110" && v3.files["b.js"] === sha1("B1") && !w.reads.some((k) => k === path.resolve(pkg)), "★★(실행) 켜질 때 쓰는 설치 기록의 버전은 이미 가진 확장 버전 — 확장 폴더의 package.json 을 읽지 않음(없어도 버전이 그대로 적힘 · 9회차: 다시 읽다가 실패하면 빈 버전이 적힌 채 굳었다)");
      w.done();
      // 맞추기 단추는 버전을 한 번만 읽어 설치 기록과 표식에 함께 쓴다. 읽히지 않으면 아무것도 바꾸지 않는다(보관 폴더도 만들지 않음) — 다시 누르면 된다.
      const s = world("sync_version_once");
      s.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" });
      s.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" }, { noRecord: true });
      s.open();
      const sPkg = path.resolve(path.join(s.ext, "package.json"));
      const sOld = s.homeFile("deploy-manifest.json");
      const backups = () => fs.readdirSync(s.home).filter((n) => /^runtime-backup-/.test(n)).length;
      s.busy.set(sPkg, 1);
      const s1 = s.sync();
      const sMid = s1.ok === false && s1.backup === "" && backups() === 0 && s.homeFile("a.js") === "A2" && s.homeFile("deploy-manifest.json") === sOld && !s.stamp() && s.drift().length === 1;
      s.busy.set(sPkg, 1); s.skip.set(sPkg, 1);                                            // 둘째 읽기가 있다면 실패한다 — 한 번만 읽으므로 걸리지 않는다
      const s2 = s.sync();
      const sm = JSON.parse(s.homeFile("deploy-manifest.json"));
      const st = JSON.parse(s.homeFile(".bridge-deployed-by.json"));
      ok(sMid && s2.ok === true && (s.busy.get(sPkg) || 0) === 1 && s.reads.filter((k) => k === sPkg).length === 2 && sm.version === "0.1.110" && st.version === "0.1.110" && sm.files["a.js"] === sha1("A1") && s.homeFile("a.js") === "A1" && backups() === 1, "★(실행) 맞추기 단추는 확장 버전을 한 번만 읽어 설치 기록과 표식에 함께 씀 — 읽히지 않으면 아무것도 바꾸지 않고(보관 폴더도 없음) 다시 누르면 끝까지 맞춤");
      s.done();
    }
  }
  {
    // 두 벌이 같아 올리기만 하는 길 · 묻지 않고 맞추는 길에서도 설치 기록을 쓰지 못했으면 표식을 쓰지 않는다(다음 켜짐이 다시 한다) — 표식이 붙으면 그 뒤로는 아무도 설치 기록을 다시 쓰지 않는다
    const w = world("promote_manifest");
    w.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
    w.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { noRecord: true });
    fs.unlinkSync(path.join(w.home, "deploy-manifest.json"));
    w.busy.set(path.join(w.ext, "bridge", "b.js"), 1); w.skip.set(path.join(w.ext, "bridge", "b.js"), 1);   // 두 벌을 견주는 첫 읽기는 되고, 설치 기록을 만들려는 둘째 읽기만 실패
    const p1 = w.open();
    const mid = !w.stamp() && !fs.existsSync(path.join(w.home, "deploy-manifest.json")) && p1 === false;
    const p2 = w.open();
    const m2 = JSON.parse(w.homeFile("deploy-manifest.json"));
    ok(mid && p2 === true && w.stamp() && m2.files["a.js"] === sha1("A") && m2.files["b.js"] === sha1("B") && w.drift().length === 0, "★(실행) 올리기만 하는 길에서 설치 기록을 만들 원본이 한 번 읽히지 않으면 표식을 쓰지 않음 — 다음 켜짐이 설치 기록과 표식을 함께 씀(종전: 설치 기록 없이 표식만 붙었다)");
    w.done();
    // 올리기만 하는 길(넣은 파일 없음)에서 설치 기록을 쓰지 못한 켜짐에는 경보를 건드리지 않는다 — 통째로 넣는 길 · 지름길과 같은 규칙이다(설치 기록이 이 확장의 파일을 그대로 말하는 것이
    // 확인되지 않은 켜짐). 남아 있던 묻는 경보(덮는 단추)는 그 켜짐에 그대로 있고, 다음 켜짐이 설치 기록과 표식을 쓰면서 지운다(구현 검증 10회차 뒤에 규칙을 하나로 맞춤 — 종전: 그 켜짐에 지웠다).
    const pc = world("promote_manifest_clear");
    pc.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" });
    pc.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" }, { noRecord: true });
    pc.open();
    const pcAsk = pc.drift().length === 1 && pc.drift()[0].act === "sync";                 // 설치 결과 기록이 없고 두 벌이 다름 → 묻는 경보
    const pcId = pcAsk ? pc.drift()[0].id : null;
    fs.writeFileSync(path.join(pc.home, "a.js"), "A1"); fs.writeFileSync(path.join(pc.home, "b.js"), "B1"); // 사람이 손수 화면 쪽 것과 같게 맞춤
    pc.failWriteOn.add(path.resolve(path.join(pc.home, "deploy-manifest.json")));
    const pc1 = pc.open();
    const pcMid = pc1 === false && !pc.stamp() && pc.drift().length === 1 && pc.drift()[0].id === pcId && pc.drift()[0].act === "sync";
    pc.failWriteOn.clear();
    const pc2 = pc.open();
    ok(pcAsk && pcMid && pc2 === true && pc.stamp() && JSON.parse(pc.homeFile("deploy-manifest.json")).files["a.js"] === sha1("A1") && pc.drift().length === 0, "★(실행) 올리기만 하는 길에서 설치 기록을 쓰지 못한 켜짐에는 경보를 건드리지 않음(남아 있던 묻는 경보가 같은 번호 그대로) — 다음 켜짐이 설치 기록과 표식을 쓰고 그때 지움");
    pc.done();
    // 구현 검증 10회차가 짚은 뿌리: 올리기만 하는 길은 한쪽만 설치됨을 '쓰기 전의 설치 기록'으로 가려 두었다. 설치 기록만 옛 지문으로 남은 꼴(파일은 그 설치가 넣은 판 · 표식 없음)에서는
    // 쓰기 전에는 설치 결과 기록과 묶이지 않아 '아님'이고, 고쳐 쓴 뒤에는 묶음이 되살아나 '한쪽만 설치됨'이다 — 쓰기 전의 판정으로 경보를 맞추면 확인해 둔 '설치를 한 번 더' 경보가
    // 지워졌다가 다음 켜짐에 새 번호 · 확인 안 함으로 돌아온다(실패가 한 번도 없어도). 그래서 쓴 뒤에는 그 판정을 버리고 쓴 뒤의 설치 기록으로 다시 가린다.
    {
      const agreesP = (w, names) => { let m = null; try { m = JSON.parse(w.homeFile("deploy-manifest.json")); } catch { return false; } return !!m && m.schema === "deploy-manifest-v1" && Object.keys(m.files).sort().join(",") === names.join(",") && names.every((f) => m.files[f] === sha1(w.homeFile(f))); };
      const mkStaleAck = (name) => { // 표식 없음 · 두 벌 같음(A2 · B2) · 설치 결과 기록은 지금 든 파일과 묶여 있고 화면이 그 설치와 다름(X2 ≠ X1) → 경보를 확인해 둠 · 그 뒤 설치 기록만 옛 지문(A1 · B1)
        const w = world(name);
        w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
        w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
        w.open();                                                                          // 두 벌이 같지만 한쪽만 설치됨 → 올리기를 미루고 '설치를 한 번 더' 경보
        const d = w.drift();
        const id = d.length === 1 && d[0].act === "reinstall" && !w.stamp() ? d[0].id : null;
        w.events.forEach((e) => { if (e.id === id) e.ack = true; });
        fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: "0.1.110", ts: TS, files: { "a.js": sha1("A1"), "b.js": sha1("B1") } }));
        return { w, id };
      };
      const sameR = (w, id) => w.drift().length === 1 && w.drift()[0].id === id && w.drift()[0].ack === true && w.drift()[0].act === "reinstall";
      const r = mkStaleAck("promote_rejudge");
      const rr = r.w.open();                                                                // 실패 없는 켜짐 한 번 — 설치 기록을 고쳐 쓰고, 쓴 뒤에 다시 가리니 한쪽만 설치됨 → 표식을 미룬다
      const rMid = rr === true && !r.w.stamp() && agreesP(r.w, ["a.js", "b.js"]) && sameR(r.w, r.id);
      r.w.open(); r.w.open(); r.w.open(); r.w.open();
      ok(!!r.id && rMid && sameR(r.w, r.id) && agreesP(r.w, ["a.js", "b.js"]) && !r.w.stamp(), "★★(실행) 올리면서 설치 기록을 고쳐 쓴 켜짐은 쓴 뒤의 설치 기록으로 다시 가림 — 확인해 둔 '설치를 한 번 더' 경보가 같은 번호 · 확인함 그대로이고 표식은 미룸(그 뒤 네 번 켜도 같음 · 10회차의 뿌리: 쓰기 전의 판정으로 지워, 다음 켜짐에 새 번호 · 확인 안 함으로 돌아왔다)");
      r.w.done();
      // 끝 상태는 설치 기록이 처음부터 맞았던 경우와 같다(표식 없음 · 설치 기록은 지금 든 파일 · 같은 경보 하나)
      const tw = world("promote_rejudge_twin");
      tw.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
      tw.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
      tw.open(); tw.open();
      const r2 = mkStaleAck("promote_rejudge_same_end");
      r2.w.open(); r2.w.open();
      ok(!tw.stamp() && !r2.w.stamp() && tw.homeFile("deploy-manifest.json") && JSON.stringify(JSON.parse(tw.homeFile("deploy-manifest.json")).files) === JSON.stringify(JSON.parse(r2.w.homeFile("deploy-manifest.json")).files) && tw.drift().length === 1 && r2.w.drift().length === 1 && tw.drift()[0].sig === r2.w.drift()[0].sig, "(실행) 옛 지문이 남은 설치 기록을 고쳐 쓴 뒤의 끝 상태 = 설치 기록이 처음부터 맞았던 경우의 끝 상태(표식 없음 · 같은 지문 · 같은 경보)");
      tw.done(); r2.w.done();
      // 같은 꼴에서 설치 기록 쓰기가 한 번 실패한 켜짐: 경보를 건드리지 않고(쓰기 전의 판정으로 지우지 않는다) 다음 켜짐이 쓰고 다시 가린다 — 같은 번호 · 확인함 그대로
      const f = mkStaleAck("promote_rejudge_writefail");
      const staleMani = f.w.homeFile("deploy-manifest.json");
      f.w.failWriteOn.add(path.resolve(path.join(f.w.home, "deploy-manifest.json")));
      const f1 = f.w.open();
      const fMid = f1 === false && !f.w.stamp() && f.w.homeFile("deploy-manifest.json") === staleMani && sameR(f.w, f.id);
      f.w.failWriteOn.clear();
      const f2 = f.w.open();
      const fEnd = f2 === true && !f.w.stamp() && agreesP(f.w, ["a.js", "b.js"]) && sameR(f.w, f.id);
      f.w.open(); f.w.open();
      ok(!!f.id && fMid && fEnd && sameR(f.w, f.id) && !f.w.stamp(), "★★(실행) 올리기만 하는 길에서 설치 기록 쓰기가 한 번 실패해도 확인해 둔 경보를 지우지 않음 — 다음 켜짐이 설치 기록을 고쳐 쓰고 같은 번호 · 확인함 그대로(표식은 미룸)");
      f.w.done();
      // 쓴 뒤에 다시 가리는 읽기가 한 번 실패한 켜짐(가리지 못함): 표식을 쓰지 않고 경보도 건드리지 않는다 — 다음 켜짐이 같은 길을 다시 타서 끝낸다.
      // (가) 한쪽만 설치됨이 되는 꼴: 확인해 둔 경보 그대로 · 표식 없음
      const resultP = (w) => path.resolve(path.join(w.home, "install-result.json"));
      const u = mkStaleAck("promote_rejudge_unsure_half");
      u.w.busy.set(resultP(u.w), 1); u.w.skip.set(resultP(u.w), 1);                           // 쓰기 전의 읽기는 되고, 쓴 뒤의 읽기만 실패
      const u1 = u.w.open();
      const uMid = u1 === true && (u.w.busy.get(resultP(u.w)) || 0) === 0 && !u.w.stamp() && agreesP(u.w, ["a.js", "b.js"]) && sameR(u.w, u.id);
      u.w.open(); u.w.open();
      ok(!!u.id && uMid && !u.w.stamp() && sameR(u.w, u.id), "★(실행) 설치 기록을 쓴 뒤 다시 가리는 읽기가 한 번 실패하면 표식을 쓰지 않고 경보도 그대로 — 다음 켜짐이 다시 가려 같은 번호 · 확인함 그대로(표식은 미룸)");
      u.w.done();
      // (나) 한쪽만 설치됨이 아닌 흔한 꼴(설치 결과 기록이 지금과 같음): 그 켜짐은 표식 없이 끝나고 남은 경보도 그대로, 다음 켜짐이 표식을 쓰고 남은 경보를 지운다
      const n2 = world("promote_rejudge_unsure_none");
      n2.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
      n2.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" }, { step: "updated", verified: "same" });
      n2.events.push({ id: "left5", ack: true, ts: TS, session: "", workspace: n2.ws, kind: "bridge-drift", severity: "warning", detail: "남은 경보", detailKo: "남은 경보", detailEn: "left", sig: "left", act: "sync" });
      n2.busy.set(resultP(n2), 1); n2.skip.set(resultP(n2), 1);
      const n21 = n2.open();
      const n2Mid = n21 === true && (n2.busy.get(resultP(n2)) || 0) === 0 && !n2.stamp() && n2.drift().length === 1 && n2.drift()[0].id === "left5";
      const n22 = n2.open();
      ok(n2Mid && n22 === true && n2.stamp() && n2.drift().length === 0 && agreesP(n2, ["a.js", "b.js"]), "(실행) 한쪽만 설치됨이 아닌 꼴에서 쓴 뒤의 읽기가 한 번 실패한 켜짐: 표식 없음 · 남은 경보 그대로 — 다음 켜짐이 표식을 쓰고 남은 경보를 지움");
      n2.done();
      // (다) 쓰기 전의 판정을 가리지 못한 켜짐에는 설치 기록도 쓰지 않는다 — 사람이 두 벌을 손수 같게 맞춘 꼴(설치 기록은 그 설치의 것 · 화면 쪽은 그 설치와 다름)에서 설치 결과 기록 읽기가
      // 한 번 실패해도 설치 기록 · 표식 · 확인해 둔 경보가 그대로다. 그 켜짐에 설치 기록을 확장의 사본으로 쓰면 그 설치와의 묶음이 끊겨, 화면 쪽이 여전히 그 설치와 다른데
      // 표식이 붙고 경보가 사라진다(5회차의 결함이 읽기 실패 한 번으로 되살아난다 — 쓴 뒤에 다시 가리는 것만으로는 막지 못한다: 쓴 뒤에는 이미 묶음이 끊겨 있다).
      const hu = world("promote_unsure_keeps_manifest");
      hu.setExt({ "a.js": "A", "b.js": "B1" }, { "x.js": "X1" });
      hu.install({ "a.js": "A", "b.js": "B2" }, { "x.js": "X2" });
      hu.setHome({ "b.js": "B1" });                                                        // 손수 화면 쪽 것과 같게 맞춤
      hu.open();                                                                          // 올리기를 미루고 '설치를 한 번 더' 경보
      const huId = hu.drift().length === 1 && hu.drift()[0].act === "reinstall" && !hu.stamp() ? hu.drift()[0].id : null;
      hu.events.forEach((e) => { if (e.id === huId) e.ack = true; });
      const huMani = hu.homeFile("deploy-manifest.json");
      hu.busy.set(resultP(hu), 1);                                                         // 쓰기 전의 읽기가 한 번 실패
      hu.open();
      const huMid = (hu.busy.get(resultP(hu)) || 0) === 0 && hu.homeFile("deploy-manifest.json") === huMani && !hu.stamp() && sameR(hu, huId);
      hu.open(); hu.open();
      ok(!!huId && huMid && hu.homeFile("deploy-manifest.json") === huMani && !hu.stamp() && sameR(hu, huId), "★★(실행) 손수 두 벌을 같게 맞춘 꼴에서 설치 결과 기록 읽기가 한 번 실패해도 설치 기록을 쓰지 않음 — 설치 기록 · 표식 없음 · 확인해 둔 경보(같은 번호 · 확인함)가 그 켜짐과 그 뒤 두 번의 켜짐에 그대로");
      hu.done();
    }
    const au2w = world("auto_manifest");
    au2w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    au2w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });
    const oldMani = au2w.homeFile("deploy-manifest.json");
    au2w.failWriteOn.add(path.resolve(path.join(au2w.home, "deploy-manifest.json")));
    const q1 = au2w.open();
    const midA = q1 === false && !au2w.stamp() && au2w.homeFile("deploy-manifest.json") === oldMani && au2w.homeFile("a.js") === "A1" && au2w.homeFile("b.js") === "B1" && au2w.drift().length === 0;
    au2w.failWriteOn.clear();
    const q2 = au2w.open();
    const m3 = JSON.parse(au2w.homeFile("deploy-manifest.json"));
    ok(midA && q2 === true && au2w.stamp() && au2w.homeFile("a.js") === "A2" && au2w.homeFile("b.js") === "B2" && m3.files["a.js"] === sha1("A2") && m3.files["b.js"] === sha1("B2") && au2w.drift().length === 0, "★(실행) 묻지 않고 맞추는 길에서 설치 기록을 쓰지 못하면 아무 파일도 바꾸지 않음(옛 판 그대로 · 표식 없음 · 경보 없음) — 다음 켜짐이 같은 길을 다시 타서 설치 기록 · 파일 · 표식을 씀");
    au2w.done();
    // 넣을 내용 하나가 한 번 읽히지 않은 켜짐에는 설치 기록도 쓰지 않는다 — 설치 기록만 새 판이 되고 파일은 옛 판으로 남지 않게(두 벌을 견주는 첫 읽기는 되고, 넣을 내용을 읽는 둘째 읽기만 실패)
    const ar = world("auto_readfail_once");
    ar.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    ar.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });
    const arMani = ar.homeFile("deploy-manifest.json");
    const arB = path.join(ar.ext, "bridge", "b.js");
    ar.busy.set(arB, 1); ar.skip.set(arB, 1);
    const ar1 = ar.open();
    const arMid = ar1 === false && (ar.busy.get(arB) || 0) === 0 && ar.homeFile("a.js") === "A1" && ar.homeFile("b.js") === "B1" && ar.homeFile("deploy-manifest.json") === arMani && !ar.stamp() && ar.drift().length === 0;
    const ar2 = ar.open();
    ok(arMid && ar2 === true && ar.stamp() && ar.homeFile("b.js") === "B2" && JSON.parse(ar.homeFile("deploy-manifest.json")).files["b.js"] === sha1("B2"), "(실행) 통째로 넣는 길에서 넣을 내용 하나가 한 번 읽히지 않으면 설치 기록도 파일도 그대로 둠 — 다음 켜짐이 함께 바꿈");
    ar.done();
    // 묻지 않고 맞추는 길에서 설치 기록은 썼는데 파일 하나를 쓰지 못한 경우 — 표식을 쓰지 않는다. 다음 켜짐은 바뀌지 않은 옛 파일을 남은 차이(설치 기록과 다른 파일)로 보아 덮는 단추로 묻고,
    // 누르면 끝까지 맞춘다(묻지 않고 맞추는 도중의 쓰기 실패가 묻는 쪽으로 가는 것은 종전부터다 — 결정 기록의 한계)
    const af = world("auto_file_fail");
    af.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    af.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });
    af.failWriteOn.add(path.resolve(path.join(af.home, "b.js")));
    const af1 = af.open();
    const afMid = af1 === false && !af.stamp() && af.homeFile("a.js") === "A2" && af.homeFile("b.js") === "B1" && JSON.parse(af.homeFile("deploy-manifest.json")).files["b.js"] === sha1("B2") && af.drift().length === 0;
    af.failWriteOn.clear();
    af.open();
    const afAsk = af.drift().length === 1 && af.drift()[0].act === "sync" && af.homeFile("b.js") === "B1" && !af.stamp();
    const afr = af.sync();
    af.clearAll(); af.open();
    ok(afMid && afAsk && afr.ok === true && af.stamp() && af.homeFile("b.js") === "B2" && af.drift().length === 0, "(실행) 묻지 않고 맞추는 길에서 설치 기록을 쓴 뒤 파일 하나를 쓰지 못하면 표식을 쓰지 않고 그 켜짐에는 경보를 건드리지 않음 — 다음 켜짐이 덮는 단추로 묻고 누르면 끝까지 맞춤");
    af.done();
    // 켜질 때의 통째 넣기도 원본을 한 번씩만 읽는다(두 벌 견주기 한 번 · 넣을 내용 한 번) — 설치 기록을 만들려고 다시 읽지 않으므로, 셋째 읽기가 실패하게 해 두어도 걸리지 않는다
    const once = world("auto_manifest_once");
    once.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    once.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });
    const oExtB = path.join(once.ext, "bridge", "b.js");
    once.busy.set(oExtB, 1); once.skip.set(oExtB, 2);
    const o1r = once.open();
    const mo = JSON.parse(once.homeFile("deploy-manifest.json"));
    ok(o1r === true && once.stamp() && (once.busy.get(oExtB) || 0) === 1 && once.reads.filter((k) => k === path.resolve(oExtB)).length === 2 && mo.files["a.js"] === sha1("A2") && mo.files["b.js"] === sha1("B2") && once.homeFile("b.js") === "B2", "★(실행) 켜질 때의 통째 넣기도 설치 기록을 먼저 읽어 둔 내용으로 만듦 — 원본을 다시 읽지 않아(읽기 2번) 셋째 읽기의 실패에 걸리지 않음 · 지문 = 넣은 내용");
    once.done();
  }
  {
    // 가리지 못한 켜짐에는 채울 수 있는 다른 파일도 채우지 않는다(경보도 파일도 그대로 · 다음 켜짐이 함께 채운다) — 어느 쪽이 나중인지 모르는 꼴(그 뒤에 달라짐)
    const w = world("fill_unsure_nofill", ["a.js", "b.js", "c.js"]);
    w.setExt({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X1" });
    w.install({ "a.js": "A", "b.js": "B", "c.js": "C" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    w.open();
    const id0 = w.drift()[0].id; w.events.forEach((e) => { if (e.id === id0) e.ack = true; });
    const before = JSON.stringify(w.events);
    const extB = path.join(w.ext, "bridge", "b.js");
    fs.unlinkSync(path.join(w.home, "b.js")); fs.unlinkSync(path.join(w.home, "c.js"));
    w.busy.set(extB, 1); w.skip.set(extB, 1);                                            // b.js 를 채울지 가리는 읽기만 실패(c.js 의 사본은 읽힌다)
    w.open();
    const mid = (w.busy.get(extB) || 0) === 0 && JSON.stringify(w.events) === before && !fs.existsSync(path.join(w.home, "b.js")) && !fs.existsSync(path.join(w.home, "c.js"));
    w.busy.delete(extB); w.skip.delete(extB);
    w.open();
    ok(mid && w.homeFile("b.js") === "B" && w.homeFile("c.js") === "C" && JSON.stringify(w.events) === before, "★(실행) 채울지를 가리지 못한 파일이 하나라도 있고 할 일이 확실하지 않은 켜짐에는 읽힌 다른 파일도 채우지 않음(경보 · 파일 그대로) — 다음 켜짐이 둘 다 채우고 같은 경보");
    w.done();
  }
  {
    // 기록이 말해 주는 한쪽만 설치됨(할 일이 '설치를 한 번 더'로 확실)에서는 읽힌 파일은 채우되, 채울지를 가리지 못한 파일이 남았으므로 있던 경보의 글 · 확인함을 바꾸지 않는다
    const w = world("fill_unsure_partial", ["a.js", "b.js", "c.js"]);
    w.setExt({ "a.js": "A1", "b.js": "B", "c.js": "C" }, { "x.js": "X1" });
    w.install({ "a.js": "A2", "b.js": "B", "c.js": "C" }, { "x.js": "X2" });
    w.open();
    const id0 = w.drift()[0].id; w.events.forEach((e) => { if (e.id === id0) e.ack = true; });
    const before = JSON.stringify(w.events);
    const extB = path.join(w.ext, "bridge", "b.js");
    fs.unlinkSync(path.join(w.home, "b.js")); fs.unlinkSync(path.join(w.home, "c.js"));
    w.busy.set(extB, 1); w.skip.set(extB, 1);
    w.open();
    const mid = (w.busy.get(extB) || 0) === 0 && JSON.stringify(w.events) === before && !fs.existsSync(path.join(w.home, "b.js")) && w.homeFile("c.js") === "C" && w.homeFile("a.js") === "A2";
    w.busy.delete(extB); w.skip.delete(extB);
    w.open();
    ok(mid && w.homeFile("b.js") === "B" && JSON.stringify(w.events) === before, "★(실행) 기록이 말해 주는 한쪽만 설치됨에서는 읽힌 파일(c.js)은 채우고, 가리지 못한 파일(b.js)이 남아도 있던 경보 그대로(빠진 파일 이름으로 경보를 새로 만들지 않음) — 다음 켜짐이 마저 채우고 같은 경보");
    w.done();
  }
  {
    // 묻지 않고 맞추는 길의 후보인데, 읽히지 않은 것이 '설치 기록에 이름이 없는 파일'을 확장의 사본과 견주는 읽기일 때(묻지 않고 맞출지를 정하는 셈) — 손댄 것으로 쳐서 덮는 단추로 묻지 않는다
    const w = world("busy_auto_nokey");
    w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X" });
    w.install({ "a.js": "A1" }, { "x.js": "X" }, { version: "0.1.109", noRecord: true });   // 그 설치가 넣은 것 = a.js 뿐
    w.setHome({ "b.js": "B2" });                                                             // b.js 는 설치 기록에 없지만 확장의 사본과 같다(무해)
    const extB = path.join(w.ext, "bridge", "b.js");
    w.busy.set(extB, 1); w.skip.set(extB, 1);                                            // 두 벌 견주기의 읽기는 되고, 그 셈의 읽기만 실패
    w.open();
    const mid = w.drift().length, midA = w.homeFile("a.js"), hit = (w.busy.get(extB) || 0) === 0;
    w.open();
    ok(hit && mid === 0 && midA === "A1" && w.homeFile("a.js") === "A2" && w.homeFile("b.js") === "B2" && w.stamp() && w.drift().length === 0, "(실행) 설치 기록에 이름이 없는 파일을 견주는 읽기가 한 번 실패해도 덮는 단추로 묻지 않음 — 그 켜짐은 그대로 두고 다음 켜짐이 스스로 맞춤");
    w.done();
  }
  {
    // 확장에 아예 없는 파일(없음)은 '읽지 못한 것'이 아니다 — 가리지 못함으로 멈추지 않고 종전처럼 묻는다
    const w = world("ext_missing_file", ["a.js", "b.js", "c.js"]);
    w.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X" });                           // 이 확장 폴더에는 c.js 가 없다
    w.install({ "a.js": "A2", "b.js": "B" }, {}, { noRecord: true });
    w.setHome({ "c.js": "C-출처모름" });
    w.open();
    ok(w.drift().length === 1 && w.drift()[0].act === "sync" && /파일 2개/.test(w.drift()[0].detailKo) && w.homeFile("c.js") === "C-출처모름", "(실행) 확장에 없는 파일은 읽기 실패가 아니라 '없음'으로 견줌 — 멈추지 않고 남은 차이(2개)를 묻는다");
    w.done();
  }
  // 없는 파일이 둘인데 채울 원본 하나만 읽히는 경우(묻는 갈래): 읽힌 것은 채운다 — 없던 자리를 채울 뿐 있던 파일을 바꾸지 않는다
  const tf = world("fill_some", ["a.js", "b.js", "c.js"]);
  tf.setExt({ "a.js": "A1", "b.js": "B", "c.js": "C" }, { "x.js": "X" });
  tf.install({ "a.js": "A2", "b.js": "B", "c.js": "C" }, { "x.js": "X" });
  fs.unlinkSync(path.join(tf.home, "b.js")); fs.unlinkSync(path.join(tf.home, "c.js"));
  fs.unlinkSync(path.join(tf.ext, "bridge", "c.js")); fs.mkdirSync(path.join(tf.ext, "bridge", "c.js"));
  const tfr = tf.open();
  ok(tfr === true && tf.homeFile("b.js") === "B" && !fs.existsSync(path.join(tf.home, "c.js")) && tf.homeFile("a.js") === "A2" && tf.drift().length === 1 && tf.drift()[0].act === "reinstall" && /다른 파일 1개/.test(tf.drift()[0].detailKo), "(실행) 한쪽만 설치됨인 동안의 채우기는 그 설치가 넣은 것과 같다고 확인된 사본만(읽히지 않은 것은 남김) · 화면 쪽이 다른 수는 확장의 파일을 설치 기록과 견준 수(읽지 못한 것은 세지 않음)");
  ok(!tf.reads.some((k) => /ext-fills/.test(k)), "채운 것을 적는 기록은 읽지도 않음");
  tf.done();
  // 화면 쪽 파일을 읽지 못한 경우와 아예 없는 경우 — 읽지 못한 것은 가리지 못한 것(다르다고 치지 않음), 없는 것은 다른 것
  const su = world("screen_unreadable");
  su.setExt({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  su.install({ "a.js": "A", "b.js": "B" }, { "x.js": "X" });
  fs.unlinkSync(path.join(su.ext, "out", "x.js")); fs.mkdirSync(path.join(su.ext, "out", "x.js"));
  su.open();
  ok(su.drift().length === 0 && !su.stamp(), "(실행) 화면 쪽 파일을 읽지 못했을 뿐이면 다른 판이라고 알리지 않음(가리지 못한 것을 다르다고 치지 않는다) · 가리지 못한 켜짐에는 표식도 쓰지 않음");
  fs.rmdirSync(path.join(su.ext, "out", "x.js"));
  su.open();
  ok(su.drift().length === 1 && su.drift()[0].act === "reinstall" && /다른 파일 1개/.test(su.drift()[0].detailKo), "(실행) 그 설치가 넣으려던 화면 쪽 파일이 확장에 아예 없으면 다른 것으로 봄");
  su.done();
  // 작업 폴더가 없는 창
  const n = world("nows");
  n.ws = null;
  n.setExt({ "a.js": "A1", "b.js": "B" }, { "x.js": "X1" });
  n.install({ "a.js": "A2", "b.js": "B" }, { "x.js": "X2" });
  n.open();
  ok(n.events.length === 0 && n.homeFile("a.js") === "A2", "작업 폴더가 없는 창에서는 경보를 기록하지 않음(종전 그대로 · 덮지도 않음)");
  // 깨진 설치 결과 기록
  n.ws = path.join(n.dir, "projA");
  fs.writeFileSync(path.join(n.home, "install-result.json"), "{깨짐");
  n.open();
  ok(n.drift().length === 1 && n.drift()[0].act === "sync", "설치 결과 기록이 깨졌으면 없는 것으로 보고 종전처럼 묻는다");
  v.done(); n.done();
}

// 구현 검증 11회차: 덮는 단추는 경보가 만들어진 때의 판정으로 떠 있다. 켜짐이 한 번 실패해 경보를 건드리지 못하면 지금 상태와 맞지 않는 옛 단추가 남고,
// 그 단추를 다음 켜짐 전에 누르면 덮을 것이 없는데도 맞추기가 성공으로 끝나 다른 프로젝트가 확인해 둔 경보까지 지워졌다(표식도 붙었다).
// 그래서 단추는 누른 순간에 켜질 때와 같은 판정을 한 번 더 돌리고, 그 판정이 여전히 단추를 낼 때에만 덮는다(pressSyncBridge).
console.log("[8c] (실행) 덮는 단추 — 누른 순간에 켜질 때의 판정을 한 번 더 돌린 뒤, 그 판정이 여전히 단추를 낼 때에만 덮음");
{
  const stampP = (w) => path.resolve(path.join(w.home, ".bridge-deployed-by.json"));
  const maniP = (w) => path.resolve(path.join(w.home, "deploy-manifest.json"));
  const resultP = (w) => path.resolve(path.join(w.home, "install-result.json"));
  const putStamp = (w) => fs.writeFileSync(path.join(w.home, ".bridge-deployed-by.json"), JSON.stringify({ version: w.ver, ts: TS }) + "\n");
  const backups = (w) => fs.readdirSync(w.home).filter((f) => /^runtime-backup-/.test(f)).length;
  const maniOf = (w) => { try { return JSON.stringify(JSON.parse(w.homeFile("deploy-manifest.json")).files); } catch { return "∅"; } };
  const fpOf = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).map((k) => [k, sha1(o[k])])));
  // 화면이 단추를 내는 조건과 같다: 이 프로젝트 앞으로 남은 확인 안 한 이 종류의 경보 가운데 '설치를 한 번 더'가 아닌 것이 있다
  const shown = (w) => w.events.some((e) => e.kind === "bridge-drift" && !e.ack && e.act !== "reinstall" && e.workspace === w.ws);
  const of = (w, ws) => w.drift().filter((e) => e.workspace === ws);
  const oldAlert = (ws) => ({ id: "oldA", ack: false, ts: TS, session: "", workspace: ws, kind: "bridge-drift", severity: "warning", detail: "옛 묻는 경보", detailKo: "옛 묻는 경보", detailEn: "old ask", sig: "bridge-drift:0.1.110:2:0ld0ld0l", act: "sync" });
  // 판정이 든 꼴: 설치 결과는 실행 파일 A2 · B2, 화면 X2 로 들어갔다고 적혀 있다. 이 확장이 품은 실행 파일은 A2 · B2 로 같고 화면만 X1 이다(화면 쪽만 다른 판).
  // 프로젝트 B 는 그 상태에서 '설치를 한 번 더' 경보를 확인해 두었고, 프로젝트 A 에는 앞서 다른 상태에서 뜬 묻는 경보(덮는 단추)가 확인 안 함으로 남아 있다.
  const mk = (name, o) => {
    const w = world(name);
    const projA = w.ws, projB = path.join(w.dir, "projB");
    w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
    w.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
    if (o.stamped) putStamp(w);
    w.ws = projB; w.open();
    const dB = of(w, projB);
    const idB = dB.length === 1 && dB[0].act === "reinstall" ? dB[0].id : null;
    w.events.forEach((e) => { if (e.id === idB) e.ack = true; });
    if (o.staleMani) fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: "0.1.110", ts: TS, files: { "a.js": sha1("A1"), "b.js": sha1("B1") } }));
    w.events.push(oldAlert(projA));
    w.ws = projA;
    return { w, projA, projB, idB };
  };
  const bKept = (x) => { const d = of(x.w, x.projB); return d.length === 1 && d[0].id === x.idB && d[0].ack === true && d[0].act === "reinstall"; };
  const aReinstall = (x) => { const d = of(x.w, x.projA); return d.length === 1 && d[0].act === "reinstall" && d[0].ack === false ? d[0].id : null; };
  const rounds = (x, n) => { for (let i = 0; i < n; i++) { x.w.ws = x.projA; x.w.open(); x.w.ws = x.projB; x.w.open(); } x.w.ws = x.projA; };

  // (가) 표식이 있는 PC — 표식 읽기만 한 번 실패한 켜짐 뒤에 남은 단추를 누름
  const c1 = mk("press_s1_ctl", { stamped: true });
  c1.w.open();                                                                            // 대조군: 실패 없는 켜짐
  const c1Ok = !!c1.idB && !shown(c1.w) && !!aReinstall(c1) && bKept(c1) && c1.w.stamp();
  const c1Sig = of(c1.w, c1.projA)[0] && of(c1.w, c1.projA)[0].sig;
  c1.w.done();
  const s1 = mk("press_s1", { stamped: true });
  s1.w.busy.set(stampP(s1.w), 1);
  s1.w.open();                                                                            // 표식이 읽히지 않은 켜짐 — 경보를 건드리지 않는다(옛 단추가 남는다)
  const s1Left = (s1.w.busy.get(stampP(s1.w)) || 0) === 0 && shown(s1.w) && of(s1.w, s1.projA).length === 1 && of(s1.w, s1.projA)[0].id === "oldA" && bKept(s1);
  const p1 = s1.w.press();
  const s1IdA = aReinstall(s1);
  const s1Mid = p1.kind === "stale" && p1.reinstall === true && !shown(s1.w) && !!s1IdA && of(s1.w, s1.projA)[0].sig === c1Sig && bKept(s1) && backups(s1.w) === 0 && s1.w.homeFile("a.js") === "A2" && s1.w.homeFile("b.js") === "B2" && s1.w.stamp();
  rounds(s1, 4);
  ok(c1Ok && !!s1.idB && s1Left && s1Mid && bKept(s1) && aReinstall(s1) === s1IdA && backups(s1.w) === 0, "★★(실행) 표식이 한 번 읽히지 않은 켜짐에 남은 옛 단추를 눌러도 덮지 않음 — 다른 프로젝트가 확인해 둔 '설치를 한 번 더' 경보는 같은 번호 · 확인함 그대로이고, 누른 프로젝트의 옛 경보는 실패 없는 켜짐과 같은 경보로 바뀜(보관 폴더 없음 · 그 뒤 두 프로젝트를 네 번씩 켜도 같음 — 11회차: 맞추기가 성공으로 끝나 다른 프로젝트의 확인함이 풀렸다)");
  s1.w.done();
  // 같은 꼴에서 누른 순간에 설치 결과 기록이 읽히지 않으면(두 벌은 같고, 한쪽만 설치됨인지를 가리지 못함) 덮지 않는다 — 옛 경보와 다른 프로젝트의 확인함이 그대로이고, 다시 누르면 가린다
  const s1u = mk("press_s1_unsure", { stamped: true });
  s1u.w.busy.set(stampP(s1u.w), 1);
  s1u.w.open();
  s1u.w.busy.set(resultP(s1u.w), 1);
  const p1u = s1u.w.press();
  const s1uMid = p1u.kind === "failed" && (s1u.w.busy.get(resultP(s1u.w)) || 0) === 0 && shown(s1u.w) && of(s1u.w, s1u.projA).length === 1 && of(s1u.w, s1u.projA)[0].id === "oldA" && bKept(s1u) && backups(s1u.w) === 0;
  const p1u2 = s1u.w.press();
  ok(!!s1u.idB && s1uMid && p1u2.kind === "stale" && p1u2.reinstall === true && !!aReinstall(s1u) && bKept(s1u) && backups(s1u.w) === 0, "★(실행) 누른 순간에 한쪽만 설치됨인지를 가리지 못하면(설치 결과 기록이 한 번 읽히지 않음) 덮지 않음 — 옛 경보와 다른 프로젝트의 확인함 그대로 · 다시 누르면 가려서 '설치를 한 번 더'로 바뀜");
  s1u.w.done();

  // (나) 표식이 없는 PC · 설치 기록만 옛 지문 — 설치 기록 쓰기만 한 번 실패한 켜짐 뒤에 남은 단추를 누름
  const c2 = mk("press_s2_ctl", { staleMani: true });
  c2.w.open();
  const c2Ok = !!c2.idB && !shown(c2.w) && !!aReinstall(c2) && bKept(c2) && !c2.w.stamp() && maniOf(c2.w) === fpOf({ "a.js": "A2", "b.js": "B2" });
  const c2Sig = of(c2.w, c2.projA)[0] && of(c2.w, c2.projA)[0].sig;
  c2.w.done();
  const s2 = mk("press_s2", { staleMani: true });
  s2.w.failWriteOn.add(maniP(s2.w));
  const s2Open = s2.w.open();                                                             // 설치 기록을 쓰지 못한 켜짐 — 경보를 건드리지 않는다
  s2.w.failWriteOn.clear();
  const s2Left = s2Open === false && shown(s2.w) && of(s2.w, s2.projA)[0].id === "oldA" && bKept(s2) && !s2.w.stamp() && maniOf(s2.w) === fpOf({ "a.js": "A1", "b.js": "B1" });
  const p2 = s2.w.press();
  const s2IdA = aReinstall(s2);
  const s2Mid = p2.kind === "stale" && p2.reinstall === true && !shown(s2.w) && !!s2IdA && of(s2.w, s2.projA)[0].sig === c2Sig && bKept(s2) && backups(s2.w) === 0 && !s2.w.stamp() && maniOf(s2.w) === fpOf({ "a.js": "A2", "b.js": "B2" });
  rounds(s2, 4);
  ok(c2Ok && !!s2.idB && s2Left && s2Mid && bKept(s2) && aReinstall(s2) === s2IdA && !s2.w.stamp() && backups(s2.w) === 0, "★★(실행) 설치 기록 쓰기가 한 번 실패한 켜짐에 남은 옛 단추를 눌러도 덮지 않음 — 누른 순간의 판정이 설치 기록을 고쳐 쓰고 다시 가려 '설치를 한 번 더'로 바꾸고, 미뤄야 할 표식을 붙이지 않음(다른 프로젝트의 확인함 그대로 · 보관 폴더 없음 · 끝 상태 = 실패 없는 켜짐 — 11회차: 확인함이 풀리고 표식까지 붙었다)");
  s2.w.done();

  // (다) 설치가 일하는 쪽에만 들어간 PC(화면 쪽은 옛 판 그대로 · 품은 실행 파일도 옛 것) — 설치 결과 기록이 한 번 읽히지 않은 켜짐 뒤에 남은 옛 단추를 눌러도 새로 넣은 실행 파일을 옛 것으로 덮지 않는다
  const h = world("press_half_keeps_new");
  h.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  h.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });                             // 화면 쪽에는 들어가지 않았다고 적힌 설치
  h.events.push(oldAlert(h.ws));
  h.busy.set(resultP(h), 1);
  h.open();                                                                               // 가리지 못한 켜짐 — 옛 단추가 남는다
  const hLeft = (h.busy.get(resultP(h)) || 0) === 0 && shown(h) && h.drift().length === 1 && h.drift()[0].id === "oldA";
  const ph = h.press();
  ok(hLeft && ph.kind === "stale" && ph.reinstall === true && h.homeFile("a.js") === "A2" && h.homeFile("b.js") === "B2" && backups(h) === 0 && !h.stamp() && !shown(h) && h.drift().length === 1 && h.drift()[0].act === "reinstall", "★★(실행) 설치가 일하는 쪽에만 들어간 PC 에서 옛 단추를 눌러도 방금 넣은 실행 파일을 확장이 품은 옛 것으로 덮지 않음 — 경보는 '설치를 한 번 더'로 바뀜(보관 폴더 · 표식 없음)");
  h.done();

  // (라) 단추가 제 몫을 하는 꼴은 종전 그대로: 어느 쪽이 나중인지 모르는 차이 → 누르면 덮고(지금 파일은 보관), 어느 프로젝트 앞으로 남은 것이든 이 종류의 경보를 지운다
  const g = world("press_legit");
  const gA = g.ws, gB = path.join(g.dir, "projB");
  g.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  g.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { noRecord: true });
  g.ws = gB; g.open(); g.ws = gA; g.open();                                               // 두 프로젝트에 같은 묻는 경보
  const gPre = shown(g) && g.drift().length === 2 && g.drift().every((e) => e.act === "sync");
  const gIds = g.drift().map((e) => e.id).join(",");
  const pg = g.press();
  ok(gPre && pg.kind === "done" && !!pg.backup && backups(g) === 1 && g.homeFile("a.js") === "A1" && g.homeFile("b.js") === "B1" && g.stamp() && g.drift().length === 0 && maniOf(g) === fpOf({ "a.js": "A1", "b.js": "B1" }), "★(실행) 판정이 여전히 단추를 내는 꼴에서는 종전대로 덮음 — 지금 파일을 보관하고 화면 쪽 것으로 맞춘 뒤 두 프로젝트의 경보를 모두 지움(표식 · 설치 기록도 씀)");
  g.done();
  // 누른 순간의 판정이 같은 경보를 그대로 두는지(번호 · 확인 여부): 덮기가 실패하는 꼴로 본다 — 보관 폴더를 만들지 못하게 하면 맞추지 못한 것으로 끝나고 경보는 그대로다
  const g2 = world("press_legit_fail");
  g2.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  g2.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { noRecord: true });
  g2.open();
  const g2Id = g2.drift().length === 1 ? g2.drift()[0].id : null;
  g2.failWriteOn.add(maniP(g2));                                                          // 설치 기록을 쓰지 못함 → 맞추기 함수가 아무 파일도 바꾸지 않고 끝난다
  const pg2 = g2.press();
  g2.failWriteOn.clear();
  ok(!!g2Id && pg2.kind === "failed" && g2.homeFile("a.js") === "A2" && g2.homeFile("b.js") === "B2" && !g2.stamp() && g2.drift().length === 1 && g2.drift()[0].id === g2Id && shown(g2), "(실행) 덮기가 실패하면 맞추지 못한 것으로 알리고 경보와 단추는 그대로(같은 번호) — 다시 누를 수 있음");
  const pg3 = g2.press();
  ok(pg3.kind === "done" && g2.homeFile("a.js") === "A1" && g2.stamp() && g2.drift().length === 0, "(실행) 다시 누르면 맞춤");
  g2.done();

  // (마) 누른 순간에 가리지 못하면 덮지 않는다(파일 · 경보 · 표식 그대로 · 보관 폴더 없음) — 다시 누르면 다시 가린다
  const u = world("press_unsure");
  u.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  u.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });   // 그 설치는 화면 쪽까지 들어갔다고 적혀 있는데 지금 다르다 → 두 길을 함께 적은 경보(단추 있음)
  u.open();
  const uId = u.drift().length === 1 && u.drift()[0].act === "sync" ? u.drift()[0].id : null;
  u.busy.set(resultP(u), 1);                                                              // 누른 순간에 설치 결과 기록이 읽히지 않음
  const pu = u.press();
  const uMid = pu.kind === "failed" && (u.busy.get(resultP(u)) || 0) === 0 && u.homeFile("a.js") === "A2" && u.homeFile("b.js") === "B2" && backups(u) === 0 && !u.stamp() && u.drift().length === 1 && u.drift()[0].id === uId;
  const pu2 = u.press();
  ok(!!uId && uMid && pu2.kind === "done" && u.homeFile("a.js") === "A1" && u.homeFile("b.js") === "B1" && backups(u) === 1, "★(실행) 누른 순간에 가리지 못하면(설치 결과 기록이 한 번 읽히지 않음) 덮지 않고 맞추지 못한 것으로 알림 — 파일 · 경보(같은 번호) · 표식 그대로, 보관 폴더 없음 · 다시 누르면 가려서 덮음");
  u.done();
  // 같은 꼴에서 화면 쪽 파일 하나만 읽히지 않은 경우: 읽힌 것만으로 이미 한쪽만 설치됨이지만(partial) 남길 경보가 '설치를 한 번 더' 하나가 아니다 — 켜질 때와 같이 가리지 못함이고, 덮지 않는다
  const sf = world("press_soft");
  sf.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  sf.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
  sf.open();
  const sfId = sf.drift().length === 1 && sf.drift()[0].act === "sync" ? sf.drift()[0].id : null;
  const sfX = path.resolve(path.join(sf.ext, "out", "x.js"));
  sf.busy.set(sfX, 1);
  const ps = sf.press();
  ok(!!sfId && ps.kind === "failed" && (sf.busy.get(sfX) || 0) === 0 && sf.homeFile("a.js") === "A2" && sf.homeFile("b.js") === "B2" && backups(sf) === 0 && !sf.stamp() && sf.drift().length === 1 && sf.drift()[0].id === sfId, "(실행) 누른 순간에 화면 쪽 파일 하나가 읽히지 않으면(읽힌 것만으로는 덮는 단추를 낼지 가리지 못함) 덮지 않음 — 파일 · 경보(같은 번호) 그대로");
  sf.done();
  // 누른 순간의 판정이 설치 기록을 쓰지 못해 가리지 못한 경우(두 벌이 이미 같아 올리기만 하는 길): 덮지 않고, '덮을 것이 없다'고 답하지도 않는다 — 경보는 그대로이고 다시 누르면 가린다
  const au = world("press_ask_undefined");
  au.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  au.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" }, { noRecord: true });
  au.open();
  const auId = au.drift().length === 1 && au.drift()[0].act === "sync" ? au.drift()[0].id : null;
  au.setHome({ "a.js": "A1", "b.js": "B1" });                                             // 사람이 손수 화면 쪽 것과 같게 맞춤
  au.failWriteOn.add(maniP(au));
  const pa = au.press();                                                                  // 누른 순간에도 설치 기록을 쓰지 못함
  const auMid = pa.kind === "failed" && au.drift().length === 1 && au.drift()[0].id === auId && !au.stamp() && backups(au) === 0;
  au.failWriteOn.clear();
  const pa2 = au.press();
  ok(!!auId && auMid && pa2.kind === "stale" && pa2.reinstall === false && au.drift().length === 0 && au.stamp() && backups(au) === 0, "(실행) 누른 순간의 판정이 설치 기록을 쓰지 못하면 맞추지 못한 것으로 알림(경보 그대로 · 표식 없음) — 다시 누르면 '덮을 것이 없음'으로 끝나고 남은 경보를 지움");
  au.done();
  // 확장의 버전이 읽히지 않으면 판정도 돌리지 않는다
  const v = world("press_no_version");
  v.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  v.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { noRecord: true });
  v.open();
  const vId = v.drift().length === 1 ? v.drift()[0].id : null;
  v.busy.set(path.resolve(path.join(v.ext, "package.json")), 1);
  const vReads = v.reads.length;
  const pv = v.press();
  ok(!!vId && pv.kind === "failed" && v.reads.length === vReads + 1 && v.homeFile("a.js") === "A2" && v.drift().length === 1 && v.drift()[0].id === vId && backups(v) === 0, "(실행) 확장의 버전이 읽히지 않으면 아무것도 하지 않음(읽기는 그 한 번뿐 · 파일 · 경보 그대로)");
  v.done();

  // (바) 두 벌이 이미 같아진 뒤에 남은 옛 단추: 덮을 것이 없다 — 누른 순간의 판정이 켜질 때처럼 올리고(표식 · 설치 기록) 남은 경보를 지운다. 맞추기 함수는 부르지 않는다(보관 폴더 없음)
  const e2 = world("press_already_same");
  e2.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  e2.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" }, { noRecord: true });
  e2.open();                                                                              // 묻는 경보(단추)
  e2.setHome({ "a.js": "A1", "b.js": "B1" });                                             // 사람이 손수 화면 쪽 것과 같게 맞춤
  e2.failWriteOn.add(maniP(e2));
  e2.open();                                                                              // 설치 기록을 쓰지 못한 켜짐 — 경보 그대로(단추가 남는다)
  e2.failWriteOn.clear();
  const e2Left = shown(e2) && !e2.stamp();
  const pe = e2.press();
  ok(e2Left && pe.kind === "stale" && pe.reinstall === false && e2.drift().length === 0 && e2.stamp() && backups(e2) === 0 && maniOf(e2) === fpOf({ "a.js": "A1", "b.js": "B1" }), "★(실행) 두 벌이 이미 같아진 뒤에 남은 옛 단추를 누르면 덮지 않고(보관 폴더 없음) 켜질 때처럼 올리고 남은 경보를 지움");
  e2.done();

  // ── 구현 검증 12회차의 세 입력 ──
  const backupDir = (w) => { const d = fs.readdirSync(w.home).filter((f) => /^runtime-backup-/.test(f)); return d.length === 1 ? path.join(w.home, d[0]) : null; };
  const kept = (w, f) => { const d = backupDir(w); try { return d ? fs.readFileSync(path.join(d, f), "utf8") : null; } catch { return null; } };
  const pkgP = (w) => path.resolve(path.join(w.ext, "package.json"));
  const pkgReads = (w) => w.reads.filter((k) => k === pkgP(w)).length;
  const staleMani = (w, files) => fs.writeFileSync(path.join(w.home, "deploy-manifest.json"), JSON.stringify({ schema: "deploy-manifest-v1", version: "0.1.110", ts: TS, files: Object.fromEntries(Object.keys(files).map((k) => [k, sha1(files[k])])) }));

  // (사) 확장이 관리하는 PC(표식 있음)에 남은 옛 단추 — 누른 순간의 판정이 평소대로 다시 넣게 되면, 바꾸기 전에 지금 파일을 보관하고 보관한 곳을 돌려준다(단추와 경보의 글이 '지금 파일은 보관'이라고 약속한다)
  const mkManaged = (name) => {
    const m = world(name);
    const mA = m.ws, mB = path.join(m.dir, "projB");
    m.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    m.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { noRecord: true });
    m.open();                                                                             // 프로젝트 A: 묻는 경보(단추)
    m.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
    m.ws = mB; m.open();                                                                  // 프로젝트 B: 두 벌이 같다 → 올림(표식)
    m.ws = mA; m.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });                // 프로젝트 A 의 화면 쪽은 A1 · B1 판
    return { m, mA, mB };
  };
  const mg1 = mkManaged("press_managed_backup");
  const mg1Pre = shown(mg1.m) && mg1.m.stamp() && mg1.m.homeFile("a.js") === "A2" && mg1.m.homeFile("b.js") === "B2" && backups(mg1.m) === 0;
  const pm1 = mg1.m.press();
  ok(mg1Pre && pm1.kind === "stale" && pm1.reinstall === false && !!pm1.backup && backups(mg1.m) === 1 && path.resolve(pm1.backup) === path.resolve(backupDir(mg1.m) || "") && kept(mg1.m, "a.js") === "A2" && kept(mg1.m, "b.js") === "B2" && mg1.m.homeFile("a.js") === "A1" && mg1.m.homeFile("b.js") === "B1" && mg1.m.stamp() && of(mg1.m, mg1.mA).length === 0, "★★(실행) 확장이 관리하는 PC 에 남은 옛 단추를 누르면, 그 판정이 다시 넣기 전에 지금 파일(A2 · B2)을 보관하고 보관한 곳을 돌려줌 — 일하는 쪽은 화면 쪽 것(A1 · B1)이 되고 이 프로젝트의 옛 경보는 지워짐(12회차: 보관 없이 바꿨다)");
  mg1.m.done();
  const mg2 = mkManaged("open_managed_no_backup");
  mg2.m.open();
  ok(mg2.m.homeFile("a.js") === "A1" && mg2.m.homeFile("b.js") === "B1" && backups(mg2.m) === 0 && mg2.m.stamp(), "(실행) 같은 꼴에서 단추가 아니라 창이 켜질 때는 종전대로 보관 없이 넣음(확장이 관리하는 길 — 켜질 때의 동작은 바꾸지 않았다)");
  mg2.m.done();
  const mg3 = mkManaged("press_managed_backup_fail");
  mg3.m.failCopy = true;
  const pm3a = mg3.m.press();
  const mg3Mid = pm3a.kind === "failed" && mg3.m.homeFile("a.js") === "A2" && mg3.m.homeFile("b.js") === "B2" && shown(mg3.m) && maniOf(mg3.m) === fpOf({ "a.js": "A2", "b.js": "B2" });
  mg3.m.failCopy = false;
  const pm3b = mg3.m.press();
  let mg3Kept = ""; try { mg3Kept = fs.readFileSync(path.join(pm3b.backup, "a.js"), "utf8") + fs.readFileSync(path.join(pm3b.backup, "b.js"), "utf8"); } catch { mg3Kept = ""; }
  ok(mg3Mid && pm3b.kind === "stale" && pm3b.reinstall === false && mg3Kept === "A2B2" && mg3.m.homeFile("a.js") === "A1" && mg3.m.homeFile("b.js") === "B1", "★(실행) 보관하지 못하면 아무것도 바꾸지 않고 맞추지 못한 것으로 끝남(파일 · 설치 기록 · 경보와 단추 그대로) — 다시 누르면 보관하고 넣음");
  mg3.m.done();
  // 넣을 원본이 읽히지 않은 누름은 아무 파일도 바꾸지 않으므로 보관 폴더도 만들지 않는다(보관은 실제로 바꾸게 될 때만 — 넣을 원본을 모두 읽은 뒤에 한다)
  const mg4 = mkManaged("press_managed_backup_srcbusy");
  const mg4Src = path.resolve(path.join(mg4.m.ext, "bridge", "a.js"));
  mg4.m.busy.set(mg4Src, 1); mg4.m.skip.set(mg4Src, 1);                                  // 견줄 때의 읽기는 되고, 넣으려고 읽는 둘째 읽기만 실패한다
  const pm4 = mg4.m.press();
  ok(pm4.kind === "failed" && (mg4.m.busy.get(mg4Src) || 0) === 0 && backups(mg4.m) === 0 && mg4.m.homeFile("a.js") === "A2" && mg4.m.homeFile("b.js") === "B2" && shown(mg4.m), "(실행) 넣을 원본이 읽히지 않은 누름은 맞추지 못한 것으로 끝나고 보관 폴더를 만들지 않음(파일 · 단추 그대로)");
  mg4.m.done();

  // ── 구현 검증 13회차의 두 입력 ──
  // 있는지를 묻는 조회가 한 번 실패한 것(파일은 있고 읽히기도 한다)을 '없음'으로 치지 않는다 — 그 누름은 아무것도 바꾸지 않고, 다시 누르면 사람이 고쳐 둔 파일까지 보관한 뒤 넣는다
  const homeP = (w, f) => path.resolve(path.join(w.home, f));
  const mg5 = mkManaged("press_exists_busy_managed");
  mg5.m.setHome({ "a.js": "LOCAL-A" });                                                   // 일하는 쪽 파일 하나를 사람이 고쳐 둠
  mg5.m.statBusy.set(homeP(mg5.m, "a.js"), 1);
  const pm5a = mg5.m.press();
  const mg5Mid = pm5a.kind === "failed" && (mg5.m.statBusy.get(homeP(mg5.m, "a.js")) || 0) === 0 && mg5.m.homeFile("a.js") === "LOCAL-A" && mg5.m.homeFile("b.js") === "B2" && backups(mg5.m) === 0 && shown(mg5.m);
  const pm5b = mg5.m.press();
  ok(mg5Mid && pm5b.kind === "stale" && !!pm5b.backup && backups(mg5.m) === 1 && kept(mg5.m, "a.js") === "LOCAL-A" && kept(mg5.m, "b.js") === "B2" && mg5.m.homeFile("a.js") === "A1" && mg5.m.homeFile("b.js") === "B1", "★★(실행) 확장이 관리하는 PC 에서 누른 순간 파일 하나의 '있는가' 조회가 실패하면 아무것도 바꾸지 않음(보관 폴더 없음 · 파일 · 단추 그대로) — 다시 누르면 사람이 고쳐 둔 파일(LOCAL-A)까지 보관한 뒤 넣음(13회차: 그 파일이 보관에서 빠진 채 덮였다)");
  mg5.m.done();
  // 표식도 설치 결과 기록도 없는 PC · 사람이 고쳐 둔 파일 하나 · 묻는 경보(단추): 조회 실패 한 번이 그 파일을 '빠진 파일'로 만들어 채우기로 덮지 않는다
  const x1 = world("press_exists_busy_ask");
  x1.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  x1.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
  x1.setHome({ "a.js": "LOCAL-A" });
  x1.open();
  const x1Id = x1.drift().length === 1 && x1.drift()[0].act === "sync" ? x1.drift()[0].id : null;
  x1.statBusy.set(homeP(x1, "a.js"), 1);
  const px1a = x1.press();
  const x1Mid = px1a.kind === "failed" && x1.homeFile("a.js") === "LOCAL-A" && !x1.stamp() && backups(x1) === 0 && x1.drift().length === 1 && x1.drift()[0].id === x1Id;
  // 단추가 스스로 덮는 단계의 보관에서 조회가 실패해도 같다(그 파일의 둘째 조회만 실패 — 첫 조회는 누른 순간의 판정이 한다)
  x1.statBusy.set(homeP(x1, "a.js"), 1); x1.statSkip.set(homeP(x1, "a.js"), 1);
  const px1b = x1.press();
  const x1Mid2 = px1b.kind === "failed" && (x1.statBusy.get(homeP(x1, "a.js")) || 0) === 0 && x1.homeFile("a.js") === "LOCAL-A" && !x1.stamp() && x1.drift().length === 1 && x1.drift()[0].id === x1Id;
  const px1c = x1.press();
  let x1Kept = ""; try { x1Kept = fs.readFileSync(path.join(px1c.backup, "a.js"), "utf8"); } catch { x1Kept = ""; }
  ok(!!x1Id && x1Mid && x1Mid2 && px1c.kind === "done" && x1Kept === "LOCAL-A" && x1.homeFile("a.js") === "A1" && x1.stamp(), "★★(실행) 사람이 고쳐 둔 파일의 '있는가' 조회가 한 번 실패해도 그 파일을 빠진 파일로 보고 채우기로 덮지 않음(파일 · 경보 번호 그대로 · 표식 없음) — 단추가 스스로 덮는 단계의 보관에서 실패해도 덮지 않고, 다시 누르면 LOCAL-A 를 보관한 뒤 덮음(13회차: 보관 없이 덮고 '덮을 것이 없어요'라고 알렸다)");
  x1.done();
  // 창이 켜질 때도 같다: 조회 실패 한 번으로 있던 파일을 '없는 자리 채우기'로 덮지 않는다(그 켜짐은 가리지 못한 것 — 파일 · 경보 그대로 · 다음 켜짐이 다시 본다)
  const x2 = world("open_exists_busy_keeps_file");
  x2.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  x2.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
  x2.setHome({ "a.js": "LOCAL-A" });
  x2.open();
  const x2Id = x2.drift().length === 1 && x2.drift()[0].act === "sync" ? x2.drift()[0].id : null;
  x2.events.forEach((e) => { e.ack = true; });
  x2.statBusy.set(homeP(x2, "a.js"), 1);
  const x2r = x2.open();
  const x2Mid = x2r === false && x2.homeFile("a.js") === "LOCAL-A" && !x2.stamp() && x2.drift().length === 1 && x2.drift()[0].id === x2Id && x2.drift()[0].ack === true;
  x2.open();
  ok(!!x2Id && x2Mid && x2.homeFile("a.js") === "LOCAL-A" && x2.drift().length === 1 && x2.drift()[0].id === x2Id && x2.drift()[0].ack === true, "★(실행) 창이 켜질 때 '있는가' 조회가 한 번 실패해도 있던 파일을 채우기로 덮지 않음 — 그 켜짐은 파일도 경보(같은 번호 · 확인함)도 그대로이고 다음 켜짐도 같음");
  x2.done();
  // 그 판정이 보관하고 끝까지 넣은 뒤, 경보를 가리는 읽기만 실패한 누름: 맞추지 못했다고 하지 않고 바꾼 것과 보관한 곳을 돌려준다(경보는 그대로 — 다음에 가린다)
  const mg6 = mkManaged("press_replaced_judge_busy");
  mg6.m.busy.set(path.resolve(path.join(mg6.m.home, "install-result.json")), 1);          // 넣은 뒤 경보를 가리려고 읽는 자리에서만 읽힌다(그 앞에는 이 파일을 읽지 않는다)
  const pm6a = mg6.m.press();
  const mg6Mid = pm6a.kind === "replaced" && !!pm6a.backup && (mg6.m.busy.get(path.resolve(path.join(mg6.m.home, "install-result.json"))) || 0) === 0 && backups(mg6.m) === 1 && path.resolve(pm6a.backup) === path.resolve(backupDir(mg6.m) || "") && kept(mg6.m, "a.js") === "A2" && kept(mg6.m, "b.js") === "B2" && mg6.m.homeFile("a.js") === "A1" && mg6.m.homeFile("b.js") === "B1" && mg6.m.stamp() && shown(mg6.m);
  const pm6b = mg6.m.press();
  ok(mg6Mid && pm6b.kind === "stale" && pm6b.reinstall === false && pm6b.backup === "" && backups(mg6.m) === 1 && of(mg6.m, mg6.mA).length === 0, "★★(실행) 보관 · 설치 기록 · 파일 · 표식이 모두 된 뒤 경보를 가리는 읽기만 실패한 누름은 '맞추지 못함'이 아니라 '바꿨음'과 보관한 곳을 답함(경보와 단추는 그대로) — 다시 누르면 두 쪽이 같다고 답하고 남은 경보를 지움(13회차: 다 맞춰 놓고 맞추지 못했다고 알렸고 보관한 곳을 끝내 알리지 않았다)");
  mg6.m.done();
  // 표식이 읽히지 않은 누름에서 묻지 않고 맞추는 길로 끝까지 넣은 경우도 같다(그 누름은 경보를 건드리지 않는다 — 가리지 못함): 바꾼 것과 보관한 곳을 답한다
  const o2w = world("press_replaced_stamp_busy");
  o2w.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
  o2w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { step: "updated", verified: "same", version: "0.1.109" });
  putStamp(o2w);
  o2w.events.push(oldAlert(o2w.ws));
  o2w.busy.set(stampP(o2w), 1);
  const po2 = o2w.press();
  ok(po2.kind === "replaced" && !!po2.backup && kept(o2w, "a.js") === "A1" && kept(o2w, "b.js") === "B1" && o2w.homeFile("a.js") === "A2" && o2w.homeFile("b.js") === "B2" && shown(o2w), "(실행) 표식이 읽히지 않은 누름이 묻지 않고 맞추는 길로 끝까지 넣었으면 '바꿨음'과 보관한 곳을 답함(경보는 그대로)");
  o2w.done();
  // 통째로 넣다가 파일 하나를 쓰지 못한 누름은 종전대로 맞추지 못한 것이다(끝까지 넣지 못했다)
  const mg7 = mkManaged("press_partial_is_failed");
  mg7.m.failWriteOn.add(homeP(mg7.m, "b.js"));
  const pm7 = mg7.m.press();
  ok(pm7.kind === "failed" && backups(mg7.m) === 1 && mg7.m.homeFile("a.js") === "A1" && mg7.m.homeFile("b.js") === "B2", "(실행) 통째로 넣다가 파일 하나를 쓰지 못한 누름은 맞추지 못한 것으로 답함(끝까지 넣지 못했다 — 보관 폴더는 남는다)");
  mg7.m.done();
  // 묻지 않고 맞추는 길은 빠진 파일이 있어도 그대로다 — 없는 파일은 손댄 흔적이 아니다(켜짐의 첫머리에서 한 번 물어 둔 답으로 가린다)
  const au2 = world("auto_with_absent_file");
  au2.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
  au2.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { step: "updated", verified: "same", version: "0.1.109" });
  fs.unlinkSync(path.join(au2.home, "b.js"));
  au2.open();
  ok(au2.homeFile("a.js") === "A2" && au2.homeFile("b.js") === "B2" && au2.stamp() && au2.drift().length === 0, "(실행) 설치기가 넣은 그대로인 옛 버전에서 파일 하나가 빠져 있어도 묻지 않고 맞춤(없는 파일은 손댄 흔적으로 세지 않음 · 표식 · 경보 없음)");
  au2.done();

  // ── 구현 검증 14회차의 세 입력 — 배포 잠금 파일을 읽거나 지우는 일의 실패(이 시험들의 잠금은 실제 함수다) ──
  const lockHere = (w) => fs.existsSync(w.lockP);
  const withShortLockWait = (f) => { const keep = process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = "300"; try { return f(); } finally { if (keep === undefined) delete process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS; else process.env.CODEX_DEPLOY_LOCK_TIMEOUT_MS = keep; } };
  const mkAsk = (name) => { // 표식도 설치 결과 기록도 없고 두 파일이 화면 쪽 것과 다른 PC(묻는 경보 · 단추)
    const w = world(name);
    w.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
    w.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
    w.setHome({ "a.js": "LOCAL-A", "b.js": "B2" });
    w.open();
    return w;
  };
  const keptIn = (dir) => { try { return fs.readFileSync(path.join(dir, "a.js"), "utf8") + "·" + fs.readFileSync(path.join(dir, "b.js"), "utf8"); } catch { return ""; } };
  // (하) 단추가 스스로 덮기를 마친 뒤, 잠금을 풀기 직전의 소유 확인 읽기만 한 번 실패: 잠깐 뒤 다시 읽어 확인하고 풀며, 맞춘 것으로 답한다(보관한 곳 포함)
  const k1 = mkAsk("lock_release_read_once");
  const k1Pre = shown(k1) && !lockHere(k1);
  k1.busy.set(k1.lockP, 1); k1.skip.set(k1.lockP, 3);                                    // 잠금 파일의 넷째 읽기 = 덮기를 마치고 풀기 직전의 확인(판정의 잠금에서 둘 · 덮기의 잠금에서 둘)
  const pk1 = k1.press();
  ok(k1Pre && pk1.kind === "done" && (k1.busy.get(k1.lockP) || 0) === 0 && keptIn(pk1.backup) === "LOCAL-A·B2" && k1.homeFile("a.js") === "A1" && k1.homeFile("b.js") === "B1" && k1.stamp() && k1.drift().length === 0 && !lockHere(k1), "★★(실행) 단추가 덮기를 모두 마친 뒤 잠금을 풀기 직전의 확인 읽기가 한 번 실패해도 맞춘 것으로 답함 — 다시 읽어 확인하고 잠금을 풀며, 보관한 곳(LOCAL-A · B2)을 돌려주고 경보를 지움(14회차: 다 덮어 놓고 맞추지 못했다고 알렸고 보관한 곳을 잃었으며 잠금이 남았다)");
  k1.done();
  // (거) 누른 순간의 판정이 끝까지 넣은 뒤, 잠금을 풀 때의 확인 읽기만 한 번 실패: 다시 읽어 풀므로 잠금이 남지 않고 경보도 가려진다 — 그 뒤의 켜짐이 막히지 않는다
  const k2 = mkManaged("lock_release_read_once_judge");
  k2.m.busy.set(k2.m.lockP, 1); k2.m.skip.set(k2.m.lockP, 1);                            // 둘째 읽기 = 그 판정이 잠금을 풀기 직전의 확인
  const pk2 = k2.m.press();
  const k2Mid = pk2.kind === "stale" && pk2.reinstall === false && !!pk2.backup && kept(k2.m, "a.js") === "A2" && k2.m.homeFile("a.js") === "A1" && of(k2.m, k2.mA).length === 0 && !lockHere(k2.m);
  fs.unlinkSync(path.join(k2.m.home, "b.js"));                                           // 그 뒤의 켜짐이 실제로 일하는지 보려고 파일 하나를 뺀다
  k2.m.open();
  ok(k2Mid && k2.m.homeFile("b.js") === "B1" && !lockHere(k2.m), "★★(실행) 그 판정이 끝까지 넣은 뒤 잠금을 풀 때의 확인 읽기가 한 번 실패해도 잠금이 남지 않음 — 경보까지 가려 답하고, 그 뒤의 켜짐이 막히지 않고 일함(14회차: 잠금이 남아 다시 불러와도 살펴보지 못했다)");
  k2.m.done();
  // (너) 그 확인 읽기가 끝내 되지 않으면(다섯 번 모두) 종전대로 확인하지 못한 것이다 — 잠금이 남는다. 그래도 다 덮어 놓고 맞추지 못했다고 하지 않는다: 바꾼 것과 보관한 곳을 답하고, 맞췄다고 단정하지 않으므로 경보는 지우지 않는다
  const k3 = mkAsk("lock_release_read_never");
  const k3Id = k3.drift().length === 1 ? k3.drift()[0].id : null;
  k3.busy.set(k3.lockP, 5); k3.skip.set(k3.lockP, 3);
  const pk3 = k3.press();
  const k3Mid = pk3.kind === "replaced" && keptIn(pk3.backup) === "LOCAL-A·B2" && k3.homeFile("a.js") === "A1" && k3.homeFile("b.js") === "B1" && k3.stamp() && k3.drift().length === 1 && k3.drift()[0].id === k3Id && lockHere(k3);
  const pk3b = withShortLockWait(() => k3.press());                                       // 잠금이 남아 있는 동안에는 다시 눌러도 일하지 못한다(남은 잠금은 스스로 거두지 않는다 — 종전 그대로)
  ok(!!k3Id && k3Mid && pk3b.kind === "failed" && lockHere(k3) && backups(k3) === 1, "★(실행) 잠금을 풀 때의 확인을 끝내 하지 못해도(다섯 번 모두 읽히지 않음) 다 덮은 누름은 '바꿨음'과 보관한 곳을 답함 — 경보는 그대로(맞췄다고 단정하지 않는다) · 잠금은 남고 그 동안에는 다시 눌러도 맞추지 못함");
  k3.done();
  // (더) 판정 쪽도 같다: 끝까지 넣은 뒤 잠금을 풀 때의 확인을 끝내 하지 못하면 바꾼 것과 보관한 곳을 답한다 — 잠금이 남아 다음 켜짐은 살펴보지 못한다(그래서 글은 다시 불러온 뒤에도 그대로면 설치를 한 번 더 돌리라고 말한다)
  const k4 = mkManaged("lock_release_read_never_judge");
  k4.m.busy.set(k4.m.lockP, 5); k4.m.skip.set(k4.m.lockP, 1);
  const pk4 = k4.m.press();
  const k4Mid = pk4.kind === "replaced" && !!pk4.backup && kept(k4.m, "a.js") === "A2" && kept(k4.m, "b.js") === "B2" && k4.m.homeFile("a.js") === "A1" && k4.m.homeFile("b.js") === "B1" && shown(k4.m) && lockHere(k4.m);
  fs.unlinkSync(path.join(k4.m.home, "b.js"));
  withShortLockWait(() => k4.m.open());
  ok(k4Mid && !fs.existsSync(path.join(k4.m.home, "b.js")) && shown(k4.m) && lockHere(k4.m), "(실행) 그 판정이 끝까지 넣었는데 잠금을 풀 때의 확인을 끝내 하지 못하면 '바꿨음'과 보관한 곳을 답함 — 잠금이 남아 그 뒤의 켜짐은 살펴보지 못한다(경보 그대로 · 빠진 파일도 그대로)");
  k4.m.done();
  // (러) 잠금을 만든 직후의 확인 읽기가 한 번 실패해도 잠금을 잡는다(다시 읽는다) · 지우기가 한 번 실패해도 잠금이 남지 않는다(다시 지운다)
  const k5 = mkManaged("lock_acquire_read_once");
  k5.m.busy.set(k5.m.lockP, 1);                                                          // 첫 읽기 = 만든 직후의 확인
  const pk5 = k5.m.press();
  ok(pk5.kind === "stale" && !!pk5.backup && k5.m.homeFile("a.js") === "A1" && (k5.m.busy.get(k5.m.lockP) || 0) === 0 && !lockHere(k5.m), "(실행) 잠금을 만든 직후의 확인 읽기가 한 번 실패해도 잠금을 잡고 일을 마침(자기 잠금을 남긴 채 기다리다 포기하지 않음)");
  k5.m.done();
  const k6 = mkManaged("lock_unlink_once");
  k6.m.unlinkBusy.set(k6.m.lockP, 1);
  const pk6 = k6.m.press();
  ok(pk6.kind === "stale" && !!pk6.backup && (k6.m.unlinkBusy.get(k6.m.lockP) || 0) === 0 && !lockHere(k6.m), "(실행) 잠금 파일 지우기가 한 번 실패해도 다시 지워 잠금이 남지 않음");
  k6.m.done();
  // (머) 남의 잠금(내 표식이 아님)은 건드리지 않는다 — 잡지 못하고 끝나며, 남의 잠금 파일을 지우지 않는다(읽히는데 내 것이 아닌 것은 다시 읽어도 같다)
  const k7 = mkManaged("lock_foreign_kept");
  fs.writeFileSync(k7.m.lockP, "FOREIGN");
  const pk7 = withShortLockWait(() => k7.m.press());
  ok(pk7.kind === "failed" && fs.readFileSync(k7.m.lockP, "utf8") === "FOREIGN" && k7.m.homeFile("a.js") === "A2" && k7.m.homeFile("b.js") === "B2" && backups(k7.m) === 0, "(실행) 남의 잠금이 있으면 잡지 못하고 끝남 — 남의 잠금 파일도 실행 파일도 그대로");
  k7.m.done();
  // (버) 단추가 스스로 덮는 단계의 '있는가' 조회가 실패하면 그 단계는 아무것도 덮지 않는다 — 그 앞의 판정이 한 일(빠진 파일 채우기 · 경보 맞추기)은 남는다(누름 전체가 아무것도 바꾸지 않는 것은 아니다)
  const k8 = mkAsk("press_exists_busy_after_fill");
  const k8Id = k8.drift().length === 1 ? k8.drift()[0].id : null;
  fs.unlinkSync(path.join(k8.home, "b.js"));                                              // 누르기 전에 b.js 가 빠짐
  k8.statBusy.set(homeP(k8, "b.js"), 1); k8.statSkip.set(homeP(k8, "b.js"), 1);           // b.js 의 둘째 조회(덮는 단계의 보관)만 실패 — 첫 조회는 판정이 하고 '없다'로 답한다
  const pk8 = k8.press();
  const k8d = k8.drift();
  const k8Mid = pk8.kind === "failed" && k8.homeFile("a.js") === "LOCAL-A" && k8.homeFile("b.js") === "B1" && !k8.stamp() && k8d.length === 1 && k8d[0].act === "sync" && k8d[0].id !== k8Id && backups(k8) === 1 && kept(k8, "a.js") === "LOCAL-A";
  const pk8b = k8.press();
  ok(!!k8Id && k8Mid && pk8b.kind === "done" && k8.homeFile("a.js") === "A1" && k8.stamp(), "★(실행) 덮는 단계의 '있는가' 조회가 실패한 누름: 사람이 고쳐 둔 파일(LOCAL-A)은 덮지 않고 맞추지 못한 것으로 답함 — 그 앞의 판정이 채운 파일(b.js)과 맞춘 경보(새 번호)와 보관 폴더는 남음 · 다시 누르면 맞춤");
  k8.done();

  // ── 구현 검증 15회차의 두 입력 — 잠금 파일 지우기가 끝내 되지 않음(다섯 번 모두 · 풀기 전의 소유 확인 읽기는 됨) ──
  // 지우지 못한 것도 '풀기를 끝맺지 못함'이다: 잠금이 남아 그 뒤의 켜짐과 누름이 일하지 못하므로, 다 끝난 것처럼 답하지 않는다(15회차 전에는 일의 결과를 그대로 돌려줬다).
  const bAlert = (ws) => ({ id: "bRe", ack: true, ts: TS, session: "", workspace: ws, kind: "bridge-drift", severity: "warning", detail: "다른 프로젝트가 확인해 둔 경보", detailKo: "다른 프로젝트가 확인해 둔 경보", detailEn: "acked elsewhere", sig: "bridge-drift:0.1.110:1:b0b0b0b0", act: "reinstall" });
  const bSame = (w, ws) => { const d = of(w, ws); return d.length === 1 && d[0].id === "bRe" && d[0].ack === true && d[0].act === "reinstall"; };
  // (어) 단추가 스스로 덮기를 마친 뒤 잠금 파일을 끝내 지우지 못함: '맞췄음'이 아니라 '바꿨음'과 보관한 곳을 답하고, 다른 프로젝트가 확인해 둔 경보를 지우지 않는다
  const lu1 = mkAsk("lock_unlink_never");
  const lu1B = path.join(lu1.dir, "projB");
  lu1.events.push(bAlert(lu1B));
  const lu1Id = of(lu1, lu1.ws).length === 1 ? of(lu1, lu1.ws)[0].id : null;
  lu1.unlinkBusy.set(lu1.lockP, 5); lu1.unlinkSkip.set(lu1.lockP, 1);                         // 첫 지우기(판정의 잠금 풀기)는 되고, 덮기의 잠금을 풀 때의 지우기만 다섯 번 모두 실패
  const plu1 = lu1.press();
  const lu1A = of(lu1, lu1.ws);
  const lu1Mid = plu1.kind === "replaced" && keptIn(plu1.backup) === "LOCAL-A·B2" && lu1.homeFile("a.js") === "A1" && lu1.homeFile("b.js") === "B1" && lu1.stamp() && (lu1.unlinkBusy.get(lu1.lockP) || 0) === 0 && lockHere(lu1) && lu1A.length === 1 && lu1A[0].id === lu1Id && bSame(lu1, lu1B);
  const plu1b = withShortLockWait(() => lu1.press());                                       // 잠금이 남아 있는 동안에는 다시 눌러도 일하지 못한다
  ok(!!lu1Id && lu1Mid && plu1b.kind === "failed" && lockHere(lu1) && bSame(lu1, lu1B) && backups(lu1) === 1, "★★(실행) 단추가 덮기를 모두 마친 뒤 잠금 파일을 끝내 지우지 못하면(다섯 번 모두) '바꿨음'과 보관한 곳(LOCAL-A · B2)을 답함 — 맞췄다고 단정하지 않으므로 이 프로젝트의 경보도, 다른 프로젝트가 확인해 둔 경보도 그대로(15회차: 다 맞춘 것으로 답해 두 프로젝트의 경보를 모두 지웠고, 잠금이 남아 그 뒤의 켜짐이 다시 살피지 못했다)");
  lu1.done();
  // (저) 실행 파일이 하나도 없는 PC 에 남은 옛 단추: 누른 순간의 판정이 처음 넣기를 끝까지 한 뒤 잠금 파일을 끝내 지우지 못함 — '덮을 것이 없어요'가 아니라 '바꿨음'으로 답한다(보관할 것이 없었다 · 경보는 건드리지 않는다)
  const lu2 = world("lock_unlink_never_fresh");
  lu2.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  const lu2B = path.join(lu2.dir, "projB");
  lu2.events.push(oldAlert(lu2.ws), bAlert(lu2B));
  lu2.unlinkBusy.set(lu2.lockP, 5);
  const plu2 = lu2.press();
  const lu2A = of(lu2, lu2.ws);
  ok(plu2.kind === "replaced" && plu2.backup === "" && lu2.homeFile("a.js") === "A1" && lu2.homeFile("b.js") === "B1" && lu2.stamp() && backups(lu2) === 0 && lockHere(lu2) && lu2A.length === 1 && lu2A[0].id === "oldA" && bSame(lu2, lu2B), "★★(실행) 누른 순간의 판정이 처음 넣기를 끝까지 한 뒤 잠금 파일을 끝내 지우지 못하면 '바꿨음'으로 답함(보관한 곳은 비어 있다 — 있던 파일이 없었다) — 옛 경보와 다른 프로젝트의 경보는 그대로(15회차: '덮을 것이 없어요 · 남아 있던 경보는 지웠어요'라고 답했다)");
  lu2.done();
  // (처) 창이 켜질 때도 같다: 다시 넣기를 끝까지 한 뒤 잠금 파일을 끝내 지우지 못한 켜짐은 경보를 건드리지 않는다 — 잠금이 남아 그 뒤에 남은 단추를 눌러도 맞추지 못한다
  const lu3 = mkManaged("lock_unlink_never_open");
  lu3.m.unlinkBusy.set(lu3.m.lockP, 5);
  const lu3Ret = lu3.m.open();
  const lu3Mid = lu3Ret === false && lu3.m.homeFile("a.js") === "A1" && lu3.m.homeFile("b.js") === "B1" && shown(lu3.m) && lockHere(lu3.m) && backups(lu3.m) === 0;
  const plu3 = withShortLockWait(() => lu3.m.press());
  ok(lu3Mid && plu3.kind === "failed" && shown(lu3.m) && lockHere(lu3.m) && backups(lu3.m) === 0, "(실행) 창이 켜질 때 다시 넣기를 끝까지 한 뒤 잠금 파일을 끝내 지우지 못하면 그 켜짐은 경보를 건드리지 않음(파일은 들어갔다 · 잠금이 남는다) — 그 뒤에 남은 단추를 눌러도 맞추지 못한 것으로 끝남");
  lu3.m.done();
  // (커) 누른 순간의 판정이 빠진 파일만 채운 뒤(있던 파일은 바꾸지 않았다) 잠금 파일을 끝내 지우지 못함: 종전대로 '맞추지 못했음'이다 — 사람이 고쳐 둔 파일도 경보도 그대로
  const lu4 = mkAsk("lock_unlink_never_fill");
  const lu4Id = of(lu4, lu4.ws).length === 1 ? of(lu4, lu4.ws)[0].id : null;
  fs.unlinkSync(path.join(lu4.home, "b.js"));
  lu4.unlinkBusy.set(lu4.lockP, 5);
  const plu4 = lu4.press();
  const lu4A = of(lu4, lu4.ws);
  ok(!!lu4Id && plu4.kind === "failed" && lu4.homeFile("a.js") === "LOCAL-A" && lu4.homeFile("b.js") === "B1" && !lu4.stamp() && backups(lu4) === 0 && lockHere(lu4) && lu4A.length === 1 && lu4A[0].id === lu4Id, "(실행) 누른 순간의 판정이 빠진 파일만 채운 뒤 잠금 파일을 끝내 지우지 못하면 맞추지 못한 것으로 답함 — 사람이 고쳐 둔 파일(LOCAL-A)은 그대로이고 채운 파일(b.js)은 남으며 경보는 건드리지 않음(있던 파일을 바꾼 것이 없으므로 '바꿨음'이 아니다)");
  lu4.done();
  // (터) 지우려는 순간 잠금 파일이 이미 없으면(운영체제가 없다고 답함) 풀린 것이다 — 남은 잠금이 없으므로 일의 결과를 그대로 돌려준다(다시 지우려다 '풀지 못함'으로 치지 않는다)
  const lu5 = mkManaged("lock_unlink_gone");
  lu5.m.unlinkGone.add(lu5.m.lockP);
  const plu5 = lu5.m.press();
  ok(plu5.kind === "stale" && plu5.reinstall === false && !!plu5.backup && lu5.m.unlinkGone.size === 0 && !lockHere(lu5.m) && lu5.m.homeFile("a.js") === "A1" && of(lu5.m, lu5.mA).length === 0, "(실행) 지우려는 순간 잠금 파일이 이미 없으면 풀린 것으로 봄 — 남은 잠금이 없고, 누름은 평소대로 경보까지 가려 답함");
  lu5.m.done();

  // (아) 확장이 관리하는 PC · 화면 쪽만 그 설치와 다른 판 · 일하는 쪽 파일 하나를 사람이 바꿈: 누르면 그 판정이 다시 넣되 보관하고, '설치를 한 번 더'도 함께 알릴 수 있게 둘 다 돌려준다
  const r1 = world("press_managed_backup_reinstall");
  r1.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
  r1.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
  r1.open();                                                                              // 두 벌 같음 · 어긋남 없음 → 올림(표식)
  r1.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });                            // 화면 쪽 코드만 다른 판으로 바뀜
  r1.setHome({ "a.js": "AX" });                                                           // 일하는 쪽 파일 하나를 사람이 바꿈
  r1.events.push(oldAlert(r1.ws));                                                        // 남은 옛 단추
  const r1Pre = r1.stamp() && shown(r1);
  const pr1 = r1.press();
  ok(r1Pre && pr1.kind === "stale" && pr1.reinstall === true && !!pr1.backup && backups(r1) === 1 && kept(r1, "a.js") === "AX" && kept(r1, "b.js") === "B2" && r1.homeFile("a.js") === "A2" && r1.drift().length === 1 && r1.drift()[0].act === "reinstall" && !shown(r1), "★(실행) 그 판정이 다시 넣은 뒤에도 화면 쪽이 그 설치와 다르면 — 보관한 곳과 '설치를 한 번 더'를 함께 돌려줌(사람이 바꾼 파일 AX 는 보관 폴더에 있음)");
  r1.done();

  // (자) 처음 넣기 길(실행 파일이 하나도 없음)에 남은 옛 단추: 바꿀 있던 파일이 없으니 보관 폴더를 만들지 않는다
  const n1 = world("press_fresh_no_backup");
  n1.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  n1.events.push(oldAlert(n1.ws));
  const pn1 = n1.press();
  ok(pn1.kind === "stale" && pn1.reinstall === false && pn1.backup === "" && backups(n1) === 0 && n1.homeFile("a.js") === "A1" && n1.homeFile("b.js") === "B1" && n1.stamp() && n1.drift().length === 0, "(실행) 실행 파일이 하나도 없던 PC 에서는 보관할 것이 없어 보관 폴더를 만들지 않음(그 판정이 처음 넣기로 채움)");
  n1.done();
  // (차) 묻지 않고 맞추는 길(설치기가 넣은 그대로인 옛 버전)에 남은 옛 단추: 그 판정이 통째로 넣되 보관한다
  const o1 = world("press_auto_backup");
  o1.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" });
  o1.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { step: "updated", verified: "same", version: "0.1.109" });
  o1.events.push(oldAlert(o1.ws));
  const po1 = o1.press();
  ok(po1.kind === "stale" && po1.reinstall === false && !!po1.backup && backups(o1) === 1 && kept(o1, "a.js") === "A1" && kept(o1, "b.js") === "B1" && o1.homeFile("a.js") === "A2" && o1.homeFile("b.js") === "B2" && o1.stamp() && o1.drift().length === 0, "(실행) 묻지 않고 맞추는 길로 들어간 누름도 바꾸기 전에 보관함(옛 판 A1 · B1 이 보관 폴더에 있음)");
  o1.done();

  // (카) 버전은 한 번만 읽는다 — 덮기가 필요한 누름에서 확장의 버전을 읽는 것은 한 번뿐이다(둘째 읽기가 실패하게 해 두어도 그 읽기가 일어나지 않아 끝까지 맞춘다)
  const v2 = world("press_version_once");
  v2.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  v2.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { noRecord: true });
  v2.open();
  const v2Pre = shown(v2);
  v2.busy.set(pkgP(v2), 1); v2.skip.set(pkgP(v2), 1);                                    // 첫 읽기는 되고 둘째 읽기만 실패한다
  const v2n = pkgReads(v2);
  const pv2 = v2.press();
  ok(v2Pre && pv2.kind === "done" && pkgReads(v2) === v2n + 1 && (v2.busy.get(pkgP(v2)) || 0) === 1 && v2.homeFile("a.js") === "A1" && v2.homeFile("b.js") === "B1" && v2.stamp() && backups(v2) === 1 && JSON.parse(v2.homeFile("deploy-manifest.json")).version === "0.1.110" && JSON.parse(v2.homeFile(".bridge-deployed-by.json")).version === "0.1.110", "★★(실행) 덮기가 필요한 누름은 확장의 버전을 한 번만 읽음 — 둘째 읽기만 실패하게 해 두어도 그 읽기가 일어나지 않아 끝까지 맞추고, 설치 기록과 표식에 그 버전이 적힘(12회차: 두 번 읽어 둘째 읽기 실패로 덮지 못했다)");
  v2.done();

  // (타) 빠진 파일을 채워 두 벌이 같아지면 같은 누름(같은 켜짐)에 올리기 규칙을 탄다 — 설치 기록만 옛 것이던 PC 에서 '덮을 것이 없다'고 알린 뒤 다음 켜짐에 '설치를 한 번 더'로 뒤집히지 않는다
  const f1 = world("press_fill_promote");
  f1.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
  f1.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
  staleMani(f1, { "a.js": "A2", "b.js": "B1" });                                          // 설치 기록만 옛 것(b.js 의 지문이 B1)
  fs.unlinkSync(path.join(f1.home, "b.js"));                                              // 일하는 쪽에는 a.js 만 있다
  f1.events.push(oldAlert(f1.ws));
  const pf1 = f1.press();
  const f1Id = f1.drift().length === 1 && f1.drift()[0].act === "reinstall" ? f1.drift()[0].id : null;
  const f1Mid = pf1.kind === "stale" && pf1.reinstall === true && pf1.backup === "" && f1.homeFile("b.js") === "B2" && maniOf(f1) === fpOf({ "a.js": "A2", "b.js": "B2" }) && !f1.stamp() && backups(f1) === 0 && !!f1Id;
  f1.open(); f1.open();
  ok(f1Mid && f1.drift().length === 1 && f1.drift()[0].id === f1Id && !f1.stamp(), "★★(실행) 빠진 파일을 채운 누름이 같은 자리에서 설치 기록을 고쳐 쓰고 다시 가려 '설치를 한 번 더'로 답함 — 그 뒤 두 번 켜도 같은 경보(같은 번호) 그대로(12회차: '덮을 것이 없다'고 경보를 지운 뒤 다음 켜짐에 뒤집혔다)");
  f1.done();
  // 단추가 아니어도 같다(켜질 때): 설치 기록만 옛 것이고 파일 하나가 빠진 PC — 채운 켜짐이 확인해 둔 '설치를 한 번 더' 경보를 지웠다가 다음 켜짐에 확인 안 함으로 되살리지 않는다
  const f2 = world("fill_promote_keeps_ack");
  f2.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
  f2.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { step: "updated", verified: "same" });
  f2.open();                                                                              // 두 벌 같음 · 화면만 다름 → '설치를 한 번 더'(올리기는 미룸)
  const f2Id = f2.drift().length === 1 && f2.drift()[0].act === "reinstall" ? f2.drift()[0].id : null;
  f2.events.forEach((e) => { e.ack = true; });
  staleMani(f2, { "a.js": "A1", "b.js": "B1" });
  fs.unlinkSync(path.join(f2.home, "b.js"));
  f2.open();                                                                              // 빠진 파일을 채우고 → 같은 켜짐에 설치 기록을 고쳐 쓰고 다시 가린다
  const f2Mid = f2.homeFile("b.js") === "B2" && maniOf(f2) === fpOf({ "a.js": "A2", "b.js": "B2" }) && !f2.stamp() && f2.drift().length === 1 && f2.drift()[0].id === f2Id && f2.drift()[0].ack === true;
  f2.open();
  ok(!!f2Id && f2Mid && f2.drift().length === 1 && f2.drift()[0].id === f2Id && f2.drift()[0].ack === true && !f2.stamp(), "★★(실행) 설치 기록만 옛 것이고 파일 하나가 빠진 PC 가 켜질 때 — 채운 그 켜짐에 설치 기록을 고쳐 쓰고 다시 가려, 확인해 둔 '설치를 한 번 더' 경보가 같은 번호 · 확인함 그대로(지워졌다가 다음 켜짐에 확인 안 함으로 돌아오지 않음)");
  f2.done();
  // 채운 뒤 어긋남이 없으면 같은 켜짐에 올린다(표식) — 다음 켜짐까지 기다리지 않는다
  const f3 = world("fill_promote_same_opening");
  f3.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  f3.install({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" }, { noRecord: true });
  fs.unlinkSync(path.join(f3.home, "b.js"));
  f3.open();
  const f3Mid = f3.homeFile("b.js") === "B1" && f3.stamp() && f3.drift().length === 0 && maniOf(f3) === fpOf({ "a.js": "A1", "b.js": "B1" });
  f3.open();
  ok(f3Mid && f3.stamp() && f3.drift().length === 0, "(실행) 빠진 파일을 채워 두 벌이 같아지고 어긋남이 없으면 같은 켜짐에 올림(표식) — 다음 켜짐에도 그대로");
  f3.done();
  // 채웠어도 다른 차이가 남아 있으면 올리지 않는다(설치 기록 · 표식 그대로 — 섞인 것을 바른 것으로 적지 않는다)
  const f4 = world("fill_no_promote_when_diff_left");
  f4.setExt({ "a.js": "A1", "b.js": "B1" }, { "x.js": "X1" });
  f4.install({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X2" }, { noRecord: true });
  fs.unlinkSync(path.join(f4.home, "b.js"));
  f4.open();
  ok(f4.homeFile("a.js") === "A2" && f4.homeFile("b.js") === "B1" && !f4.stamp() && maniOf(f4) === fpOf({ "a.js": "A2", "b.js": "B2" }) && f4.drift().length === 1 && f4.drift()[0].act === "sync", "(실행) 채웠어도 다른 차이가 남아 있으면 올리지 않음(설치 기록 · 표식 그대로 · 묻는 경보)");
  f4.done();
  // 한쪽만 설치됨인 동안에는 채워서 두 벌이 같아져도 올리지 않는다 — 그 설치만 아는 이름이 실린 설치 기록을 이 확장의 이름으로 다시 쓰면 묶음이 끊겨 경보가 사라진다(5회차)
  const f5 = world("fill_half_no_promote");
  f5.setExt({ "a.js": "A2", "b.js": "B2" }, { "x.js": "X1" });
  f5.install({ "a.js": "A2", "b.js": "B2", "c.js": "C" }, { "x.js": "X2" });            // 그 설치는 이 확장이 모르는 c.js 도 넣었고, 화면 쪽에는 들어가지 않았다
  fs.unlinkSync(path.join(f5.home, "b.js"));
  f5.open();
  let f5c = null; try { f5c = JSON.parse(f5.homeFile("deploy-manifest.json")).files["c.js"]; } catch { f5c = null; }
  ok(f5.homeFile("b.js") === "B2" && !f5.stamp() && f5c === sha1("C") && f5.drift().length === 1 && f5.drift()[0].act === "reinstall", "(실행) 한쪽만 설치됨인 동안에는 채워서 두 벌이 같아져도 설치 기록을 다시 쓰지 않음(그 설치만 아는 이름이 그대로 · 표식 없음 · '설치를 한 번 더' 경보 그대로)");
  f5.done();
}
// [구현 검증 2026-12-18 1회차] 같은 경보(구분 값이 같음)인데 글이 바뀐 판이면 글만 새 것으로 — 번호 · 확인함은 그대로. 종전에는 옛 글('설치를 한 번 더 돌려 주세요')이 화면에 남았다.
{
  const g = world("refresh");
  const p = H.plainDriftEvent("0.1.110", ["a.js"], sha1);
  g.events = [{ id: "old1", ack: true, kind: "bridge-drift", sig: p.sig, workspace: g.ws, detail: "옛 글", detailKo: "방금 설치를 돌렸다면 설치를 한 번 더 돌려 주세요.", detailEn: "If you just ran the installer, run it once more.", act: "sync", ts: "x", session: "", severity: "warning" },
    { id: "oth", ack: false, kind: "verify-missing", sig: "x", workspace: g.ws }];
  g.syncDrift([p], false);
  const r1 = g.drift();
  const kept1 = r1.length === 1 && r1[0].id === "old1" && r1[0].ack === true && r1[0].detailKo === p.detailKo && r1[0].detailEn === p.detailEn && !/한 번 더 돌려/.test(r1[0].detail) && g.events.some((e) => e.id === "oth");
  // 읽지 못한 것이 걸린 켜짐(soft)은 있던 경보(덮는 단추 없음)의 글 · 확인함을 종전처럼 그대로 둔다
  const e1 = H.halfEvent({ state: "half", known: true, older: false, why: "cli-not-found", ts: TS, recVersion: "0.1.110", extVersion: "0.1.110", diff: 2, screenNames: [], bundleNames: [], partial: false, staged: false }, sha1);
  g.events = [{ id: "h1", ack: true, kind: "bridge-drift", sig: e1.sig, workspace: g.ws, detailKo: "옛 한쪽 글", detailEn: "old", detail: "옛 한쪽 글", act: "reinstall" }];
  g.syncDrift([e1], true);
  ok(kept1 && g.drift().length === 1 && g.drift()[0].detailKo === "옛 한쪽 글" && g.drift()[0].ack === true, "★★같은 경보인데 글이 바뀐 판이면 글만 새 것으로 — 번호 · 확인함 그대로 · 다른 종류의 경보 그대로(옛 '설치를 한 번 더 돌려 주세요'가 남지 않음) · 읽지 못한 것이 걸린 켜짐은 종전처럼 건드리지 않음");
  // [구현 검증 2026-12-18 2회차] 경보 장부를 이번에 읽지 못하면 쓰지 않는다 — 빈 목록으로 보고 통째로 쓰면 다른 기능의 미해결 경보(자동 보강을 다시 켜야 함 등)가 사라졌다
  g.events = [{ id: "enr", ack: false, kind: "enrich-consent", sig: "e", workspace: g.ws }];
  g.strictFail = true; g.syncDrift([p], false);
  const untouched = g.events.length === 1 && g.events[0].id === "enr";
  g.strictFail = false; g.syncDrift([p], false);
  ok(untouched && g.events.some((e) => e.id === "enr") && g.drift().length === 1 && g.drift()[0].sig === p.sig, "★★경보 장부를 이번에 읽지 못하면 이 종류의 경보를 맞추지 않고 장부를 그대로 둠(다른 기능의 경보가 사라지지 않음) · 다시 읽히면 맞춤(다른 경보 그대로)");
  g.done();
}

console.log("[9] 배선");
{
  ok(/import \{ parseInstallResult, bridgeGenerationFp, installHalfState, composeDriftEvents, halfEvent, halfSigKey, ASK_CLAUDE_KO, ASK_CLAUDE_EN, type DriftEvent, type DriftAsk, type HalfState, type SelfMode \} from "\.\/install-half";/.test(src), "확장이 판정 모듈을 불러 씀");
  const fin = src.slice(src.indexOf("function finishBridgeDriftEvents("), src.indexOf("function forceSyncBridgeRuntime("));
  ok(/if \(ask === undefined\) return null;/.test(fin) && /const half = halfIn \|\| installHalfNow\(extRoot, ver\);\s*if \(half\.state === "unsure"\) return null;\s*const ev = composeDriftEvents\(ver, ask, half, sha1Hex, half\.state === "half" \? screenSelfMode\(half\.ts, half\.staged\) : null\);[^\n]*\s*const soft = softIn \|\| \(half\.state === "half" && half\.partial\);\s*if \(soft && !\(ev\.length === 1 && ev\[0\]\.act === "reinstall"\)\) return null;\s*syncBridgeDriftEvents\(wsA, ev, soft\);\s*return ev;\s*\}/.test(fin) && (fin.match(/return null;/g) || []).length === 3, "끝에서 한 번에: 가리지 못했으면 손대지 않음 · 설치 결과 기록과 함께 판정 · 읽지 못한 것이 걸렸으면 '설치를 한 번 더' 하나일 때만 · 경보를 한 번에 맞춤 · 가린 '남길 경보'를 돌려줌(가리지 못한 세 갈래는 null)");
  const prs = src.slice(src.indexOf("function pressSyncBridge("), src.indexOf("function deployBridgeRuntime("));
  ok(/let ver = ""; try \{ ver = String\(JSON\.parse\(fs\.readFileSync\(path\.join\(extRoot, "package\.json"\), "utf8"\)\)\.version \|\| ""\); \} catch \{ ver = ""; \}\s*if \(!ver\) return \{ kind: "failed" \};\s*const judged: PressJudged = \{ ev: null, backup: "", put: false \};\s*deployBridgeRuntime\(\{ extensionPath: extRoot, extension: \{ packageJSON: \{ version: ver \} \} \}, judged\);\s*if \(judged\.ev === null\) return judged\.put \? \{ kind: "replaced", backup: judged\.backup \} : \{ kind: "failed" \};\s*if \(!judged\.ev\.some\(\(e\) => e\.act === "sync"\)\) return \{ kind: "stale", reinstall: judged\.ev\.some\(\(e\) => e\.act === "reinstall"\), backup: judged\.backup \};\s*const r = forceSyncBridgeRuntime\(extRoot, ver\);\s*if \(!r\.ok\) return r\.unsettled \? \{ kind: "replaced", backup: r\.backup \} : \{ kind: "failed" \};[^\n]*\s*clearBridgeDriftEventsEverywhere\(\);[^\n]*\s*return \{ kind: "done", backup: r\.backup \};/.test(prs), "덮는 단추의 순서: 켜질 때의 판정을 한 번 더(배치 함수 그대로) → 가리지 못했으면 덮지 않음 → 그 판정이 단추를 내지 않으면 덮지 않음(그 판정이 보관한 곳을 함께 돌려줌) → 덮기(누른 순간에 읽은 버전을 넘김 — 다시 읽지 않음) → 성공했을 때만 모든 프로젝트의 이 종류 경보를 지움");
  // 단추가 부른 판정이 있던 실행 파일을 바꾸게 되면 바꾸기 전에 보관한다(보관 → 설치 기록 → 파일) · 보관하지 못하면 아무것도 바꾸지 않는다 · 켜질 때의 부름은 보관하지 않는다(judged 가 있을 때만)
  ok(/const keepMani = wholesale && readOk && !!stamp && manifestSays\(bodies, ver\) === "same";[^]*?if \(judged && wholesale && readOk\) \{\s*const bk = backupRuntimeForPress\(hookSetup\.BRIDGE_SCRIPTS\.filter\(\(_f, i\) => here\[i\] === "present"\)\);\s*if \(bk === null\) return false;\s*judged\.backup = bk;\s*\}\s*if \(wholesale && readOk && !keepMani && !writeDeployManifest\(src, bodies, ver\)\) return false;/.test(src) && (src.match(/= backupRuntimeForPress\(/g) || []).length === 1 && (src.match(/judged\.backup = /g) || []).length === 1
    && /function backupRuntimeForPress\(have: string\[\]\): string \| null \{\s*if \(have\.length === 0\) return "";\s*const backup = path\.join\(BRIDGE_DIR, `runtime-backup-\$\{new Date\(\)\.toISOString\(\)\.replace\(\/\[:\.\]\/g, "-"\)\}`\);\s*try \{ fs\.mkdirSync\(backup, \{ recursive: true \}\); for \(const f of have\) fs\.copyFileSync\(path\.join\(BRIDGE_DIR, f\), path\.join\(backup, f\)\); \} catch \{ return null; \}\s*return backup;\s*\}/.test(src), "단추가 부른 판정이 있던 실행 파일을 바꾸는 길(통째로 넣는 길)은 바꾸기 전에 보관함 — 보관 → 설치 기록 → 파일 · 보관하지 못하면 아무것도 바꾸지 않음 · 부르는 곳과 보관한 곳을 적는 곳은 하나씩 · 켜질 때의 부름(judged 없음)에는 보관하지 않음 · 보관할 파일은 켜짐의 첫머리에서 한 번 물어 둔 '있는 파일'(다시 묻지 않음)");
  // 그 판정이 통째로 넣기를 끝까지 마쳤다는 것을 적어 둔다(적는 곳 하나 — 파일을 모두 넣은 바로 뒤) · 단추는 가리지 못했어도 그것이 적혀 있으면 '맞추지 못했다'가 아니라 바꾼 것과 보관한 곳을 답한다
  ok(/if \(!hookSetup\.atomicWriteFile\(path\.join\(BRIDGE_DIR, f\), body\)\) allOk = false;[^\n]*\s*\}\s*\}[^]*?if \(judged && wholesale && allOk\) judged\.put = true;\s*if \(asked\) \{/.test(src) && (src.match(/judged\.put = /g) || []).length === 1, "그 판정이 통째로 넣기를 끝까지 마쳤으면 적어 둠(넣을 파일이 모두 들어간 바로 뒤 · 적는 곳 하나)");
  // 채워서 두 벌이 같아진 켜짐은 같은 켜짐에 올리기 규칙을 탄다(쓰기 전의 판정이 어긋남 없음일 때만 — 한쪽만 설치됨이면 종전대로 설치 기록을 쓰지 않는다)
  ok(/out\.ask = o2\.ask; out\.soft = o2\.soft;[^]*?if \(o2\.ask === null && !o2\.soft && allOk && out\.half && out\.half\.state === "none"\) writeStamp = true;\s*\}\s*if \(allOk && !asked && out\.ask === undefined\) out\.ask = null;/.test(src) && (src.match(/writeStamp = true;/g) || []).length === (src.match(/targets = [^;]+; writeStamp = true;/g) || []).length + 1, "묻는 갈래에서 빠진 파일을 채워 두 벌이 같아지면(남은 차이 없음 · 읽지 못한 것 없음 · 채우기 온전 · 쓰기 전의 판정이 어긋남 없음) 같은 켜짐에 올리기 규칙을 탐 — 올리기를 켜는 곳은 길을 고르는 자리들과 이 한 곳뿐");
  ok(/if \(lk !== null && !out\.stampBusy\) \{ try \{ const ev9 = finishBridgeDriftEvents\(context\.extensionPath, ver, out\.ask, out\.half, out\.soft\); if \(judged\) judged\.ev = ev9; \}/.test(src) && (src.match(/judged\.ev = /g) || []).length === 1, "배치 함수는 경보를 맞춘 자리에서만 '이번에 가린 것'을 적어 준다(적는 곳 하나 — 잠금을 잡지 못했거나 표식이 읽히지 않은 켜짐에는 적지 않는다 = 가리지 못함)");
  ok(outSrc.includes(" 바꾸기 전에 있던 파일이 없어 보관한 것은 없어요.") && outSrc.includes(" There were no previous files, so nothing was kept."), "실제로 도는 산출물에도 '보관한 것은 없어요' 문장이 들어 있음(한글과 영어 — 보관한 것이 없을 때 보관 문장을 빼지 않는다 · 2026-12-10 사용자 지적)");
  { const hb = src.indexOf('m?.type === "syncBridge"'); const hd = src.slice(hb, src.indexOf('m?.type === "ackIntegrity"', hb));
    ok(/const r9 = pressSyncBridge\(this\.uri\.fsPath\);/.test(hd) && !/forceSyncBridgeRuntime\(/.test(hd) && !/clearBridgeDriftEventsEverywhere\(/.test(hd) && (src.match(/forceSyncBridgeRuntime\(extRoot, ver\)/g) || []).length === 1 && !/forceSyncBridgeRuntime\(extRoot\)/.test(src) && (src.match(/clearBridgeDriftEventsEverywhere\(\);/g) || []).length === 1, "단추 처리는 그 함수 하나만 부른다 — 맞추기 함수와 '모든 프로젝트의 경보 지우기'를 부르는 곳은 그 함수 안의 한 곳씩뿐");
    // 누른 뒤의 글을 고르는 순서: 맞추지 못했음 → 있던 파일이 바뀜(단추가 덮었거나 · 누른 순간의 판정이 다시 넣고 보관함 — 보관한 곳을 알림) → 바뀌었는데 '설치를 한 번 더'도 남음 → 이 단추로는 못 맞춤 → 두 쪽이 같음
    ok(/if \(r9\.kind === "failed"\) \{[^]*?\} else if \(r9\.kind === "replaced"\) \{[^]*?\} else if \(r9\.kind === "done" \|\| \(r9\.backup && !r9\.reinstall\)\) \{[^]*?\} else if \(r9\.backup\) \{[^]*?\} else if \(r9\.reinstall\) \{[^]*?\} else \{/.test(hd)
      && hd.includes("일하는 쪽을 화면 쪽과 같게 바꿨어요.${r9.backup ? ` 바꾸기 전 파일은 여기에 보관했어요: ${r9.backup}.` : \" 바꾸기 전에 있던 파일이 없어 보관한 것은 없어요.\"} 다만 마무리 확인(설치가 끝까지 됐는지 등)은 이번에 하지 못했어요 — 창을 한 번 다시 불러와 주세요. 그 뒤에도 이 경보가 그대로면 ${ASK_CLAUDE_KO}.") && hd.includes("The working side now matches the screen side.${r9.backup ? ` The previous files were kept here: ${r9.backup}.` : \" There were no previous files, so nothing was kept.\"} However, the final check (such as whether the install finished) could not be completed this time — please reload the window once. If this alert is still there afterwards, ${ASK_CLAUDE_EN}.")
      && hd.includes("일하는 쪽을 화면 쪽과 같게 바꿨어요. 바꾸기 전 파일은 여기에 보관했어요: ${r9.backup}. 창을 한 번 다시 불러오면 적용됩니다.") && hd.includes("The working side now matches the screen side. The previous files were kept here: ${r9.backup}. Reload the window once to apply.")
      && hd.includes("일하는 쪽을 화면 쪽과 같게 바꿨어요(바꾸기 전 파일은 여기에 보관했어요: ${r9.backup}). 그런데 화면 쪽이 마지막 설치와 다른 판이에요 — 가장 최근에 설치한 판을 쓰려면 경보의 안내를 따라 주세요.") && hd.includes("The working side now matches the screen side (the previous files were kept here: ${r9.backup}). However, the screen side differs from the last install — to use the most recently installed build, please follow the alert.")
      && hd.includes("이 단추로는 맞출 수 없어요 — 지금 다시 살펴보니 화면 쪽이 마지막 설치와 다른 판이에요. 덮어서 풀 일이 아니에요 — 경보의 안내를 따라 주세요.") && !/설치를 한 번 더 돌려|installer once more/.test(hd) && hd.includes("지금 다시 살펴보니 두 쪽이 같아요 — 이 단추로 덮을 것이 없어요. 남아 있던 경보는 지웠어요.") && hd.includes("This button cannot fix it — on re-checking just now, the screen side differs from the last install.") && hd.includes("On re-checking just now, the two sides match — there is nothing for this button to overwrite. The leftover alert was cleared.") && hd.includes("맞추지 못했어요 — 파일이 잠겨 있을 수 있어요. 잠시 뒤 다시 눌러 주세요."), "누른 뒤의 글 여섯 가지(ko/en): 맞추지 못했음 · 바꿨는데 마무리 확인은 하지 못했음(보관한 곳 · 그래도 경보가 그대로면 Claude 에게 다시 설치를 맡김) · 바꿨음(보관한 곳) · 바꿨는데 화면 쪽이 마지막 설치와 다른 판(보관한 곳 · 경보의 안내를 따름) · 이 단추로는 못 맞춤(경보의 안내를 따름) · 두 쪽이 같음 — 있던 파일이 바뀐 글에는 보관한 곳이 들어 있음 · 어느 글에도 사용자에게 설치를 돌리라는 말이 없음(2026-12-18 사용자 지적)");
    ok((hd.match(/\$\{r9\.backup\}/g) || []).length === 6 && /\} else if \(r9\.reinstall\) \{\s*vscode\.window\.showInformationMessage\(tE\("이 단추로는/.test(hd), "보관한 곳을 적는 글은 셋(ko/en 여섯 자리) — 바뀐 것이 없는 두 글과 맞추지 못한 글에는 보관 폴더를 말하지 않음");
    // 덮지 않고 끝난 두 글은 '아무 파일도 바뀌지 않았다'고 말하지 않는다(누른 순간의 판정이 켜질 때 하던 일을 했을 수 있다)
    ok(!/덮지 않았어요|Nothing was overwritten/.test(hd), "덮지 않고 끝난 글이 '아무것도 바뀌지 않았다'고 단정하지 않음"); }
  const syn = src.slice(src.indexOf("function syncBridgeDriftEvents("), src.indexOf("function clearBridgeDriftEventsEverywhere("));
  ok(/\(soft \? e\.act === "reinstall" : curSigs\.has\(e\.sig\)\)\);\s*if \(soft && kept\.some\(\(e\) => e\.kind === KIND && wsMatch\(e\)\)\) drifts = \[\];/.test(syn), "읽지 못한 것이 걸린 켜짐: 있던 '설치를 한 번 더' 경보는 그대로 두고 덮는 단추가 달린 경보만 걷어 냄 · 하나도 없을 때만 이번 것을 넣음");
  ok(!/ext-fills|EXT_FILLS|readExtFills|saveExtFills|liveExtFills/.test(src) && !/ext-fills|EXT_FILLS/.test(instSrc), "'확장이 채운 파일의 기록'을 다루는 코드가 확장에도 설치기에도 남아 있지 않음(그 장치를 없앴다)");
  const now = src.slice(src.indexOf("function installHalfNow("), src.indexOf("function finishBridgeDriftEvents("));
  ok(/path\.join\(BRIDGE_DIR, "install-result\.json"\)/.test(now) && /path\.join\(BRIDGE_DIR, "deploy-manifest\.json"\)/.test(now) && /if \(table && fpNow === rec\.bridgeFp\)/.test(now) && /extFileState\(path\.join\(extRoot, rel\)\)/.test(now) && /extFileState\(path\.join\(extRoot, "bridge", u\.name\)\)/.test(now) && !/BRIDGE_DIR, (f|u\.name)\)/.test(now), "설치 결과 기록 · 지금 설치 기록 · 이 확장 폴더의 화면 쪽 파일과 품은 실행 파일을 읽음(세대가 맞을 때만 · 일하는 쪽의 지금 파일은 근거로 읽지 않음)");
  // 설치 기록의 표를 이름으로 찾는 곳은 하나(maniTable)이고, 한쪽만 설치됨 판정 · 손댄 흔적 셈 · 채우기 규칙이 모두 그것을 쓴다(한 곳만 다르게 찾으면 서로 어긋난다 — 구현 검증 6회차)
  const fcSrc = src.slice(src.indexOf("function driftForeignCount("), src.indexOf("function maniTable("));
  const dep = src.slice(src.indexOf("function deployBridgeRuntime("), src.indexOf("function nodeTokenCandidates("));
  ok(/const tb = maniTable\(table\);\s*for \(const u of unionNames\(tb\)\)/.test(now) && /const table = maniTable\(mani\.files\);/.test(fcSrc) && /for \(const u of unionNames\(table\)\)/.test(fcSrc) && /const fillTable = maniTable\(mani && mani\.files\);/.test(dep) && /fillTable\.get\(f\.toLowerCase\(\)\)/.test(dep) && /m\.set\(k\.toLowerCase\(\), \{ name: k, hash: String\(files\[k\]\) \}\)/.test(src), "설치 기록의 표를 찾는 곳은 하나(이름의 대소문자를 가리지 않음) — 판정 · 손댄 흔적 셈 · 채우기 규칙이 함께 씀 · 판정과 셈은 그 설치만 아는 이름까지 견줌");
  ok(/if \(st === null\) \{ fillUnsure = true; return false; \}/.test(dep) && /const o1 = askOutcome\(\{ names: scan\.names, rtUnsure: scan\.rtUnsure, srcUnsure: scan\.srcUnsure \|\| fillUnsure \}, fc, hn\);\s*if \(o1\.ask === undefined\) return false;/.test(dep) && (dep.match(/askOutcome\(/g) || []).length === 2 && /srcUnsure: rs\.srcUnsure \|\| fillUnsure \|\| !allOk \}/.test(dep), "채우기가 온전히 되지 않은 켜짐(채울지를 가릴 사본 · 넣을 내용이 읽히지 않음 · 넣기 실패)은 '견줄 사본이 읽히지 않은 켜짐'으로 가림");
  ok(/if \(maniBusy \|\| mismatchUnsure\) return false;/.test(dep) && dep.indexOf("if (maniBusy || mismatchUnsure) return false;") < dep.indexOf("const fillTable = maniTable(") && (dep.match(/mismatch\+\+; if \(!\(e && e\.code === "ENOENT"\)\) mismatchUnsure = true;/g) || []).length === 2 && !/mismatch !== fc\.n/.test(dep), "묻지 않고 맞출지를 정한 셈에서 읽히지 않은 파일이 있었는지는 그 셈이 직접 적어 둠(두 셈의 값을 견주어 알아내지 않음 — 두 셈은 세는 이름이 다르다)");
  const wm = src.slice(src.indexOf("function writeDeployManifest("), src.indexOf("function manifestSays("));
  const fsr = src.slice(src.indexOf("function forceSyncBridgeRuntime("), src.indexOf("function pressSyncBridge("));
  ok(/function writeDeployManifest\(src: string, bodies: Map<string, string> \| undefined, ver: string\): boolean/.test(wm) && /body !== undefined \? Buffer\.from\(body, "utf8"\) : fs\.readFileSync\(path\.join\(src, f\)\)/.test(wm) && /return !!hookSetup\.atomicWriteFile\(path\.join\(BRIDGE_DIR, "deploy-manifest\.json"\), JSON\.stringify\(\{ schema: "deploy-manifest-v1", version: ver, /.test(wm) && /\} catch \{ return false; \}/.test(wm) && !/package\.json/.test(wm.replace(/\/\/[^\n]*/g, ""))
    && /if \(!writeDeployManifest\(src, bodies, ver\)\) return \{ ok: false, backup \};/.test(fsr) && /const wholesale = writeStamp && targets\.length > 0;\s*const keepMani = wholesale && readOk && !!stamp && manifestSays\(bodies, ver\) === "same";[^]*?judged\.backup = bk;\s*\}\s*if \(wholesale && readOk && !keepMani && !writeDeployManifest\(src, bodies, ver\)\) return false;/.test(dep) && dep.indexOf("if (wholesale && readOk && !keepMani && !writeDeployManifest(src, bodies, ver)) return false;") < dep.indexOf("if (!hookSetup.atomicWriteFile(path.join(BRIDGE_DIR, f), body)) allOk = false;")
    && /if \(allOk && writeStamp && !wholesale\) \{\s*if \(!writeDeployManifest\(src, bodies, ver\)\) \{ out\.ask = undefined; return false; \}\s*const hn2 = installHalfNow\(context\.extensionPath, ver\);\s*out\.half = hn2;\s*if \(hn2\.state !== "none"\) return true;\s*\}/.test(dep) && (src.match(/writeDeployManifest\(/g) || []).length === (src.match(/writeDeployManifest\((src: string, bodies: Map<string, string> \| undefined, ver: string|src, bodies, ver)\)/g) || []).length, "설치 기록은 먼저 읽어 둔 내용과 넘겨받은 버전으로 만들고(원본도 package.json 도 다시 읽지 않음 · 쓰는 곳마다 버전을 넘김), 파일을 통째로 바꾸는 길은 설치 기록을 파일보다 먼저 씀(맞추기 단추 · 켜질 때의 통째 넣기 모두 — 쓰지 못하면 아무 파일도 바꾸지 않음) · 올리기만 하는 길은 쓰지 못하면 표식을 쓰지 않고 경보도 건드리지 않으며, 쓴 뒤에는 쓴 뒤의 설치 기록으로 다시 가려 표식과 경보가 그 판정을 따름(한쪽만 설치됨 · 가리지 못함이면 표식을 미룸)");
  const msb = src.slice(src.indexOf("function manifestSays("), src.indexOf("function settleManagedManifest("));
  ok(/catch \(e: any\) \{ return e && e\.code === "ENOENT" \? "absent" : "busy"; \}/.test(msb) && /try \{ m = JSON\.parse\(raw\); \} catch \{ return "differs"; \}/.test(msb) && /m\.schema !== "deploy-manifest-v1" \|\| !m\.files \|\| typeof m\.files !== "object"\) return "differs";/.test(msb) && /if \(String\(m\.version \|\| ""\) !== ver\) return "differs";/.test(msb) && /for \(const f of hookSetup\.BRIDGE_SCRIPTS\) \{/.test(msb) && /if \(body === undefined\) return "busy";/.test(msb) && /if \(m\.files\[f\] !== crypto\.createHash\("sha1"\)\.update\(Buffer\.from\(body, "utf8"\)\)\.digest\("hex"\)\) return "differs";/.test(msb) && /return "same";/.test(msb), "있는 설치 기록이 이 확장의 파일에 대해 무엇을 말하는가를 넷으로 가림 — 그대로(꼴 표시 · 버전 · 이 확장이 아는 이름마다의 지문) · 다른 말(깨짐 포함) · 없음 · 이번에 읽히지 않음(읽기 실패를 '다르다'로 치지 않음)");
  const stl = src.slice(src.indexOf("function settleManagedManifest("), src.indexOf("// ── 혼합 설치 세대 불일치 봉합"));
  ok(/try \{ for \(const f of hookSetup\.BRIDGE_SCRIPTS\) bodies\.set\(f, fs\.readFileSync\(path\.join\(src, f\), "utf8"\)\); \} catch \{ return false; \}\s*const says = manifestSays\(bodies, ver\);\s*if \(says === "same"\) return true;\s*if \(says === "busy"\) return false;\s*return writeDeployManifest\(src, bodies, ver\);/.test(stl) && /bundleDriftFiles\(src\)\.length === 0\) \{[^]*?if \(!settleManagedManifest\(src, ver\)\) return false;\s*out\.ask = null; return false;\s*\}/.test(dep), "표식이 있는 지름길: 설치 기록이 그대로 말하면 건드리지 않고 · 없거나 다른 말을 하면 쓰고 · 읽히지 않으면 건드리지 않음 — 그대로 말하는 것이 확인되지 않은 켜짐(읽히지 않음 · 쓰지 못함)은 경보를 건드리지 않음");
  ok(/function forceSyncBridgeRuntime\(extRoot: string, verIn\?: string\)/.test(fsr) && /let ver = verIn \|\| "";\s*if \(!ver\) \{ try \{ ver = String\(JSON\.parse\(fs\.readFileSync\(path\.join\(extRoot, "package\.json"\), "utf8"\)\)\.version \|\| ""\); \} catch \{ ver = ""; \} \}\s*if \(!ver\) return \{ ok: false, backup: "" \};\s*const work = \(\): \{ ok: boolean; backup: string \} => \{/.test(fsr) && /let ran: \{ ok: boolean; backup: string \} \| null = null;\s*const lk = withDeployLockSync<\{ ok: boolean; backup: string \}>\(\(\) => \{ const r = work\(\); ran = r; return r; \}\);\s*if \(lk !== null\) return lk;\s*const did = ran as \{ ok: boolean; backup: string \} \| null;\s*return did && did\.ok \? \{ ok: false, backup: did\.backup, unsettled: true \} : \{ ok: false, backup: "" \};/.test(fsr) && (fsr.replace(/\/\/[^\n]*/g, "").match(/package\.json/g) || []).length === 1, "맞추기 함수는 넘겨받은 버전을 쓰고(다시 읽지 않음), 넘겨받지 않았을 때만 한 번 읽으며(읽는 자리 하나), 읽히지 않으면 잠금도 잡지 않고 아무것도 바꾸지 않음");
  ok(/act: d\.act \}\);/.test(src.slice(src.indexOf("function syncBridgeDriftEvents("), src.indexOf("function clearBridgeDriftEventsEverywhere("))), "경보에 '덮는 단추를 낼지'를 함께 적음");
  ok(/const INSTALL_RESULT_FILE = "install-result\.json";/.test(instSrc) && /atomicWrite\(path\.join\(BRIDGE_DIR, INSTALL_RESULT_FILE\), JSON\.stringify\(buildInstallResult\(extension, extVerify, extension\.version, __dirname, BRIDGE_SCRIPTS, nowIso, stage\), null, 1\) \+ "\\n"\)/.test(instSrc), "설치기가 같은 이름의 파일에 설치 결과 기록을 남김(맡긴 꾸러미의 지문과 같은 시각을 함께 — D-2026-12-18-install-self-complete)");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
