/*
 * 자료 패키지 빌더(src/scope-package.ts → out/scope-package.js) — Phase 1 결정론 꾸러미.
 * 핵심 계약: ①diff 토큰 추출이 채널/사본 결합의 씨앗이 됨(하드코딩 0) ②캡 초과는 '절단 고지'로 정직
 * ③'이 꾸러미가 못 보는 것' 각주가 항상 포함 ④렌더에 판정 금지·경로만 지시가 들어감(SCOUT-TRACK §5와 짝).
 * ※ out/*.js는 npm test의 tsc 산출물.
 */
const path = require("path");
// 임시 브릿지 홈 격리(무이력 물때표 계단이 scout-store를 lazy require — 실사용 지도 보관함 오염/의존 방지)
process.env.CODEX_BRIDGE_HOME = require("fs").mkdtempSync(path.join(require("os").tmpdir(), "sp-test-home-"));
const { extractDiffTokens, buildPackage, renderPackageMarkdown, redactSensitiveDiff, isSensitivePath, PKG_DEFAULTS } = require(path.join(__dirname, "..", "out", "scope-package.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

console.log("[extractDiffTokens] +/- 줄의 식별자만 · 불용어/짧은 것/헤더 제외 · 빈도순");
const diff = [
  "--- a/bridge/codex-bridge.js",
  "+++ b/bridge/codex-bridge.js",
  "@@ -1,3 +1,4 @@",
  "+function writeProof(sessionId) {",
  "+  const proofPayload = buildProofPayload(sessionId);",
  "-  return oldWriteProof(sessionId);",
  " context line writeProof untouched", // 컨텍스트 줄(+/- 아님) — 무시
  "+  if (true) return proofPayload;",
].join("\n");
const tk = extractDiffTokens(diff);
const names = tk.map((t) => t.token);
ok(names.includes("writeProof") && names.includes("proofPayload") && names.includes("sessionId"), "바뀐 식별자 추출(writeProof·proofPayload·sessionId)");
ok(!names.includes("function") && !names.includes("const") && !names.includes("return") && !names.includes("true"), "예약어/불용어 제외(범주 필터 — 도메인 단어는 유지)");
ok(tk.find((t) => t.token === "sessionId").count === 3, "빈도 집계(+/- 줄만: sessionId 3회 — 컨텍스트 줄 미집계)");
ok(!names.includes("a"), "짧은 토큰(<4자) 제외");
const many = extractDiffTokens(Array.from({ length: 100 }, (_, i) => `+ tokenName${i} tokenName${i}`).join("\n"));
ok(many.length === PKG_DEFAULTS.maxTokens, "토큰 상한(빈도순 상위만)");

console.log("[buildPackage] 캡 초과=절단 고지 · 정직성 각주 상시 포함");
const base = { repo: "D:/r", head: "abcdef1234567", seeds: ["src/a.ts"], diffText: "x".repeat(25000), tokenHits: [], coChange: null, tests: ["npm test"], recentFailures: Array.from({ length: 12 }, (_, i) => ({ ts: "t" + i, kind: "verify-incomplete", detail: "d" })), mapContent: null };
const p = buildPackage(base);
ok(p.diff.length === PKG_DEFAULTS.maxDiffChars && p.meta.truncations.some((t) => /diff/.test(t)), "diff 캡 + 절단 고지");
ok(p.recentFailures.length === PKG_DEFAULTS.maxFailures && p.meta.truncations.some((t) => /실패/.test(t)), "실패 기록 캡 + 고지");
ok(p.blindSpots.length >= 4 && p.blindSpots.some((b) => /MAP이 없다/.test(b)), "각주 4종 + MAP 부재 명시(맹점 은폐 금지)");
const p2 = buildPackage({ ...base, diffText: "짧음", recentFailures: [], mapContent: "# MAP" });
ok(p2.meta.truncations.length === 0 && !p2.blindSpots.some((b) => /MAP이 없다/.test(b)), "캡 미달=고지 없음 · MAP 있으면 부재 문구 없음");

console.log("[renderPackageMarkdown] 섹션 구조 + 탐색자 지시(판정 금지·경로만) + high 상한");
const md = renderPackageMarkdown(buildPackage({ ...base, diffText: "+ writeProof", tokenHits: [{ token: "writeProof", files: ["bridge/verify-guard.js"], truncated: false }], coChange: { candidates: [{ file: "tests/a.test.js", n: 4, score: 1, lastTs: 0 }], seedObservations: 5, sparse: false }, recentFailures: [{ ts: "t", kind: "verify-incomplete", detail: "미완" }] }));
ok(/## 1\. 지금 바뀌는 파일/.test(md) && /## 3\./.test(md) && /## 4\./.test(md) && /## 5\./.test(md) && /## 6\./.test(md), "6개 섹션 렌더");
ok(/`writeProof` → bridge\/verify-guard\.js/.test(md), "토큰 역참조가 파일채널 결합(writeProof→verify-guard)을 드러냄");
ok(/함께 변경 4회/.test(md), "co-change 통계 표기");
ok(/판정 금지/.test(md) && /수정 지시 금지/.test(md) && /high 최대 5/.test(md), "탐색자 지시: 판정·수정 금지 + high/전체 상한(SCOUT-TRACK §5)");
ok(/⑥MAP patch 후보/.test(md) && /제안일 뿐/.test(md), "지시 6항목에 MAP patch 후보 포함(§5 스키마 완전 일치 — reconcile 축 누락 방지)");
ok(/이 꾸러미가 못 보는 것/.test(md), "정직성 각주 섹션 필수 포함");
ok(/untracked/.test(md), "각주에 'tracked 한정 grep — 새 파일 참조 누락 가능' 명시(과소보고 위험 은폐 금지)");
const mdSparse = renderPackageMarkdown(buildPackage({ ...base, diffText: "d", recentFailures: [], coChange: { candidates: [], seedObservations: 1, sparse: true } }));
ok(/표본 부족.*침묵/.test(mdSparse), "co-change 표본 부족 → '침묵' 정직 표기");

console.log("[편재 토큰 제외] 어디에나 있는 말은 결합 증거가 아님 — 실측(참조 수) 기준 제외 + 정직 표기");
const mdDrop = renderPackageMarkdown(buildPackage({ ...base, diffText: "d", recentFailures: [], droppedTokens: ["test", "node"] }));
ok(/제외된 편재 토큰.*test, node/.test(mdDrop), "제외 목록이 꾸러미에 표기(은폐 없음)");
ok(!/`test` →/.test(mdDrop), "제외 토큰은 역참조 목록에 없음");

console.log("[민감 범주 diff 제외] 꾸러미는 외부 탐색자까지 가므로 비밀값 파일 섹션은 통째로 빠져야 함(§3.2) + 정직 고지");
const secretDiff = [
  "diff --git a/src/app.ts b/src/app.ts", "index 111..222 100644", "--- a/src/app.ts", "+++ b/src/app.ts", "@@ -1 +1 @@", "+const appLogic = 1;",
  "diff --git a/.env b/.env", "index 333..444 100644", "--- a/.env", "+++ b/.env", "@@ -1 +1 @@", "+API_SECRET=realvalue",
  "diff --git a/config/credentials.json b/config/credentials.json", "--- a/config/credentials.json", "+++ b/config/credentials.json", "+{\"pw\":1}",
  "diff --git a/certs/server.key b/certs/server.key", "--- a/certs/server.key", "+++ b/certs/server.key", "+PRIVATE",
].join("\n") + "\n";
const red = redactSensitiveDiff(secretDiff);
ok(/appLogic/.test(red.text) && !/realvalue/.test(red.text) && !/PRIVATE/.test(red.text) && !/"pw"/.test(red.text), "일반 파일 유지 · .env/credentials/.key 내용 전부 제외");
ok(red.excluded.length === 3 && red.excluded.includes(".env"), "제외 목록에 경로만 남음(내용 아님)");
ok(isSensitivePath("secrets/prod.yaml") && isSensitivePath("id_rsa") && isSensitivePath("node_modules/x/a.js"), "범주 패턴: secrets 디렉터리·SSH 개인키·vendor류");
ok(isSensitivePath(".envrc") && isSensitivePath(".npmrc") && isSensitivePath("cfg/.env.production") && isSensitivePath("apple/AuthKey.p8"), "범주 보강: .envrc/.npmrc/.env.*/.p8 (Codex 지적 반영)");
ok(!isSensitivePath("src/tokenizer.ts") && !isSensitivePath("src/scope-package.ts") && !isSensitivePath("hotkeys.json") && !isSensitivePath("src/environment.ts"), "경계 오탐 없음(tokenizer·hotkeys·environment 등 도메인 파일은 유지)");
const quoted = 'diff --git "a/\\353\\271\\204\\353\\260\\200/secrets.txt" "b/\\353\\271\\204\\353\\260\\200/secrets.txt"\n--- x\n+++ y\n+HIDDEN\ndiff --git a/src/ok.ts b/src/ok.ts\n+keepMe\n';
const redQ = redactSensitiveDiff(quoted);
ok(!/HIDDEN/.test(redQ.text) && /keepMe/.test(redQ.text) && redQ.excluded.length === 1, "따옴표(특수문자 경로) 헤더도 제외 — 비ASCII 경로의 민감 파일 누락 방지");
const pSens = buildPackage({ ...base, diffText: "d", recentFailures: [], sensitiveExcluded: [".env", "certs/server.key"] });
ok(pSens.meta.truncations.some((t) => /민감 범주 파일 2개/.test(t) && !/\.env/.test(t)), "제외 사실은 '개수'로 고지 — 파일명 자체도 생략(이름이 곧 힌트인 실측 2026-07-08 반영, 은폐 아님)");
ok(/민감 범주 파일 2개의 diff 제외/.test(renderPackageMarkdown(pSens)) && !/certs\/server\.key/.test(renderPackageMarkdown(pSens)), "렌더 고지에도 파일명 부재(탐색자는 '빠졌다'는 사실만 인지)");

console.log("[민감 경로 렌더 가리기] 외부로 나가는 유일 산출(마크다운)에서 seed·역참조·통계의 민감 '파일명'까지 생략");
const pLeak = buildPackage({
  ...base, diffText: "d", recentFailures: [],
  seeds: ["src/app.ts", ".env.bak-token-1781429433", ".env.bak-preactivate"],
  tokenHits: [{ token: "appLogic", files: ["src/use.ts", ".env.bak-token-1781429433"], truncated: false }],
  coChange: { sparse: false, seedObservations: 9, candidates: [{ file: "secrets/prod.yaml", n: 4 }, { file: "src/pair.ts", n: 3 }] },
});
const leakMd = renderPackageMarkdown(pLeak);
ok(!/\.env\.bak/.test(leakMd) && !/secrets\/prod\.yaml/.test(leakMd), "민감 파일명이 렌더 어디에도 없음(seed·역참조·함께변경 — tg-chat-engine 실측 결함 잠금)");
ok(/민감 범주 파일 2개 — 이름 생략\(전송 보호\)/.test(leakMd) && /src\/app\.ts/.test(leakMd), "seed: 일반 파일 유지 + 민감은 개수 표기(침묵 은폐 아님)");
ok(/src\/use\.ts, \[민감 범주 파일 1개/.test(leakMd) && /src\/pair\.ts \(함께 변경 3회\)/.test(leakMd), "역참조·통계도 동일 규칙(일반 항목은 원형 유지)");
ok(pLeak.seeds.includes(".env.bak-token-1781429433"), "내부 데이터(seeds)는 원형 유지 — 지도 신선도 판정용(가림은 렌더 한 곳)");
// 자유 텍스트 되돌이 경로(Codex 반례 2026-07-08): 장부 원문·확정 지식층·최근 실패 상세를 타고 민감 경로가 재유입
const pFree = buildPackage({
  ...base, diffText: "d",
  recentFailures: [{ ts: "t", kind: "verify-incomplete", detail: "실패 중 .env.bak-token-1781429433 참조" }],
  mapContent: "## 확정\n- secrets/prod.yaml ↔ src/deploy.ts — 배포 결합",
  ledger: { trusted: [{ text: ".env.bak-preactivate ↔ scripts/activate.js 결합" }], reference: [{ text: "src/ok.ts ↔ docs/OK.md" }], disputed: [] },
});
const freeMd = renderPackageMarkdown(pFree);
ok(!/\.env\.bak/.test(freeMd) && !/secrets\/prod\.yaml/.test(freeMd), "장부 원문·확정 지식층·실패 상세의 민감 경로도 렌더에서 가림(되돌이 유입 차단)");
ok(/\[민감 범주 — 이름 생략\] ↔ scripts\/activate\.js/.test(freeMd) && /src\/ok\.ts ↔ docs\/OK\.md/.test(freeMd), "치환은 민감 토큰만 — 문장 구조·일반 경로는 보존");
const drvSrc = require("fs").readFileSync(path.join(__dirname, "..", "bridge", "scope-package.js"), "utf8");
ok(/redactSensitiveDiff\(raw\)/.test(drvSrc) && drvSrc.indexOf("redactSensitiveDiff(raw)") < drvSrc.indexOf("extractDiffTokens(diffText)"), "드라이버가 토큰 추출 '전'에 제외(비밀값이 역참조 씨앗으로 새지 않음)");

console.log("[무이력(비-git) 모드] 이력 없는 폴더도 지도를 만든다 — 최근 수정 파일 기준·정직 각주(사용자 결정 2026-07-06)");
const hp = buildPackage({ ...base, diffText: "### a.md (수정 ...)\n내용", recentFailures: [], historyless: true });
ok(hp.historyless === true && hp.blindSpots.some((b) => /간주 기준'은 근사/.test(b)) && hp.blindSpots.some((b) => /전후 비교\(diff\)가 없다/.test(b)), "무이력 맹점 각주 3종(간주 기준=근사·diff 없음·통계 불가 — basisNote와 모순 없음)");
const hmd = renderPackageMarkdown(hp);
ok(/\[무이력 모드 — 비-git\]/.test(hmd) && /변경으로 간주한 파일\(이력 없음\)/.test(hmd) && /최근 수정 파일 발췌 \(전후 비교 불가/.test(hmd), "렌더 라벨이 '변경'을 사칭하지 않음(간주·발췌 명시)");
ok(!/```diff/.test(hmd), "무이력 발췌는 diff 코드블록 라벨을 안 씀(거짓 형식 방지)");
// 통합: 진짜 비-git 임시 폴더에서 폴백 경로 실행(파일 2개 — 하나는 방금 수정, 하나는 참조 파일)
const os2 = require("os");
const tmpNg = require("fs").mkdtempSync(path.join(os2.tmpdir(), "hless-"));
require("fs").writeFileSync(path.join(tmpNg, "노트.md"), "프로젝트결정사항 memoAlpha 정리");
require("fs").writeFileSync(path.join(tmpNg, "참조.md"), "여기도 memoAlpha 언급");
const old = new Date(Date.now() - 2 * 24 * 3600 * 1000); // 참조 파일은 '옛 파일'이어야 seed가 아니라 역참조 대상이 됨
require("fs").utimesSync(path.join(tmpNg, "참조.md"), old, old);
// 물때표 계단 재현: '마지막 지도'가 어제 있었고, 노트.md만 그 뒤에 수정됨 → seed=노트.md만(옛 참조.md는 역참조 대상)
const store2 = require(path.join(__dirname, "..", "scripts", "scout-store.js"));
const mapPath = store2.saveMap(tmpNg, "self", "이전 지도", {});
const metaPath = mapPath.replace(/\.md$/, ".json");
const meta2 = JSON.parse(require("fs").readFileSync(metaPath, "utf8"));
meta2.ts = new Date(Date.now() - 24 * 3600 * 1000).toISOString(); // 지도 생성 시각을 어제로(물때표)
require("fs").writeFileSync(metaPath, JSON.stringify(meta2));
const { collectPackage: collectPkgHl } = require(path.join(__dirname, "..", "scripts", "scope-package.js"));
const hpkg = collectPkgHl(tmpNg);
ok(!!hpkg && hpkg.historyless === true && hpkg.seeds.includes("노트.md") && !hpkg.seeds.includes("참조.md"), "물때표 계단: 마지막 지도 이후 수정된 파일만 seed(시간 창 없음)");
ok(/물때표/.test(hpkg.basisNote) && /간주 기준: /.test(renderPackageMarkdown(hpkg)), "간주 기준(계단)이 꾸러미 1절에 명시");
ok(hpkg.tokenHits.some((h) => h.token === "memoAlpha" && h.files.includes("참조.md")), "Node 스캔 역참조가 git grep 자리를 대체(memoAlpha→참조.md)");
const drvHl = require("fs").readFileSync(path.join(__dirname, "..", "bridge", "scope-package.js"), "utf8");
ok(/if \(lastMapTs\) \{/.test(drvHl) && drvHl.indexOf("if (lastMapTs) {") < drvHl.indexOf("} else if (sessionSet.size) {"), "물때표가 세션 신호보다 우선(옛 편집 파일의 물때표 영구 우회·외부 편집 누락 방지 — Codex 반례 반영)");
try { require("fs").rmSync(tmpNg, { recursive: true, force: true }); } catch { /* 정리 실패 무해 */ }
const drvSrc2 = require("fs").readFileSync(path.join(__dirname, "..", "bridge", "scope-package.js"), "utf8");
ok(/파일 탐색이 상한/.test(drvSrc2) && /capped/.test(drvSrc2), "파일 탐색 상한 도달도 절단 고지(침묵 과소보고 방지 — Codex 보완)");

console.log("[pytest 관행 발견] 대형 Python 서비스 실측(tg-chat-engine '테스트 없음' 오보 2026-07-08) 잠금");
const tmpPy = require("fs").mkdtempSync(path.join(os2.tmpdir(), "pytest-"));
require("fs").mkdirSync(path.join(tmpPy, "tests"));
require("fs").writeFileSync(path.join(tmpPy, "tests", "test_acceptance.py"), "def test_a(): pass");
require("fs").writeFileSync(path.join(tmpPy, "tests", "engine_test.py"), "def test_b(): pass");
require("fs").writeFileSync(path.join(tmpPy, "tests", "conftest.py"), "");
require("fs").writeFileSync(path.join(tmpPy, "tests", "helper.py"), "# 테스트 아님");
require("fs").writeFileSync(path.join(tmpPy, "pytest.ini"), "[pytest]");
require("fs").writeFileSync(path.join(tmpPy, "main.py"), "x = 1");
const pyPkg = collectPkgHl(tmpPy); // 비-git이라 무이력 경로 — collectCommon(테스트 수집)은 git 경로와 공유
ok(pyPkg.tests.includes("tests/test_acceptance.py") && pyPkg.tests.includes("tests/engine_test.py"), "pytest 파일명 관행(test_*.py·*_test.py) 발견");
ok(pyPkg.tests.some((t) => /conftest\.py 실재/.test(t)) && pyPkg.tests.some((t) => /pytest\.ini 실재/.test(t)), "pytest 설정 실재 표기(conftest·pytest.ini)");
ok(!pyPkg.tests.some((t) => /helper\.py/.test(t)), "테스트 아닌 .py는 미포함(관행 패턴만)");
ok(pyPkg.blindSpots.some((b) => /그 외 생태계의 테스트는 못 볼 수 있다/.test(b)), "생태계 한계 각주(정직 고지 — 무한 나열 대신)");
try { require("fs").rmSync(tmpPy, { recursive: true, force: true }); } catch { /* 무해 */ }

console.log("[collectPackage 통합] 드라이버가 이 저장소에서 완전한 꾸러미 형태를 반환(CI 얕은 클론에서도 구조 유지)");
const { collectPackage } = require(path.join(__dirname, "..", "scripts", "scope-package.js"));
const live = collectPackage(path.join(__dirname, ".."));
ok(!!live && typeof live.meta.head === "string" && live.meta.head.length >= 7, "git head 수집");
ok(Array.isArray(live.seeds) && Array.isArray(live.tokenHits) && Array.isArray(live.droppedTokens) && Array.isArray(live.tests), "구조 키 전부 배열");
ok(live.blindSpots.length >= 5, "정직성 각주 5종 유지");
ok(live.tests.some((t) => /npm test/.test(t)), "테스트 체인 발견");

console.log("[§13 R-1·R-3] 기계 후보 목록 칸 · 지시 덧붙임 · 드라이버 고지");
{
  const mList = { text: "#1 src/b.ts — 바뀐 이름(fooBar)\n#2 .env.prod — 함께 변경(3회)", shown: 2, total: 2, overflow: 0, longOmitted: 0 };
  const pm = buildPackage({ ...base, diffText: "d", recentFailures: [], machine: mList, notices: ["커밋 전 새 파일 3개 뺌 — 이진 2 · 체크섬 목록 1 (이름은 적지 않음)"] });
  const mdM = renderPackageMarkdown(pm);
  ok(/\n## 1-1\. 기계 후보 목록 — 근거 있는 후보\(판정 대상/.test(mdM) && mdM.indexOf("## 1-1.") > mdM.indexOf("## 1.") && mdM.indexOf("## 1-1.") < mdM.indexOf("## 2."), "1-1 칸이 1절(씨앗)과 2절(변경 내용) 사이");
  ok(/#1 src\/b\.ts — 바뀐 이름\(fooBar\)/.test(mdM) && !/\.env\.prod/.test(mdM), "목록 줄을 싣되 민감 경로는 렌더에서 한 번 더 가림");
  ok(pm.meta.machine && pm.meta.machine.shown === 2 && pm.meta.machine.total === 2, "메타에 기계 목록 수(뒤 묶음의 받은 자료 기록 재료)");
  ok(pm.meta.truncations[0] === "커밋 전 새 파일 3개 뺌 — 이진 2 · 체크섬 목록 1 (이름은 적지 않음)" && /## 절단 고지[\s\S]*커밋 전 새 파일 3개 뺌/.test(mdM), "드라이버 고지가 절단 고지에 그대로");
  const p0 = buildPackage({ ...base, diffText: "d", recentFailures: [], machine: { text: "", shown: 0, total: 0, overflow: 0, longOmitted: 0 } });
  ok(p0.machine === null && !/## 1-1\./.test(renderPackageMarkdown(p0)) && !p0.meta.machine, "줄이 없으면 칸·메타 없음(빈 칸을 그리지 않음)");
  ok(buildPackage({ ...base, diffText: "d", recentFailures: [] }).machine === null, "기계 목록을 안 주면(무이력 등) 칸 없음");
  const dKo = renderPackageMarkdown(pm, "ko"), dEn = renderPackageMarkdown(pm, "en");
  ok(/④문서\/설정\/UI·함께 고칠 목록/.test(dKo) && /\[1-1 기계 후보 목록\]이 있으면 그 항목마다 판정하라/.test(dKo) && /번호만 쓰고 경로를 빼지 마라/.test(dKo) && /\(목록 밖\)/.test(dKo) && /'전체 후보 최대 10'에 세지 않는다/.test(dKo), "지시 덧붙임(한글) — 판정 줄 형식·번호만 금지·목록 밖·상한 별도·함께 고칠 곳");
  ok(/④docs\/config\/UI · lists to update together/.test(dEn) && /If a \[1-1 machine candidate list\] is present/.test(dEn) && /Never write the number without the path/.test(dEn) && /\(not in list\)/.test(dEn), "지시 덧붙임(영문)도 같은 계약");
  ok(/high 최대 5·전체 후보 최대 10/.test(dKo) && /⑥MAP patch 후보/.test(dKo), "기존 지시(high 상한 · ⑥) 그대로");
}

console.log("[§9 D-1·D-2 · §13 R-2] 실제 git 임시 저장소 — 새 폴더 펼치기 · 산출물·지도 폴더 거르기 · 새 파일 동반 목록");
{
  const fs2 = require("fs"), cp2 = require("child_process");
  const tmpG = fs2.mkdtempSync(path.join(os2.tmpdir(), "sp-git-"));
  const g = (...a) => cp2.spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", "-C", tmpG, ...a], { encoding: "utf8" });
  g("init", "-q");
  fs2.writeFileSync(path.join(tmpG, "index.js"), "module.exports = 1;\n");
  fs2.mkdirSync(path.join(tmpG, "lib"));
  fs2.writeFileSync(path.join(tmpG, "lib", "base.js"), "x\n");
  g("add", "-A"); g("commit", "-q", "-m", "init");
  for (let i = 1; i <= 4; i++) { // lib/ 에 새 파일이 생길 때마다 index.js(등록 목록)도 고침 — 새 파일 동반 재료
    fs2.writeFileSync(path.join(tmpG, "lib", "m" + i + ".js"), "m" + i + "\n");
    fs2.appendFileSync(path.join(tmpG, "index.js"), "require('./lib/m" + i + "');\n");
    g("add", "-A"); g("commit", "-q", "-m", "add m" + i);
  }
  fs2.writeFileSync(path.join(tmpG, "lib", "m5.js"), "m5 new\n"); // 커밋 전 새 파일(목록 대상)
  fs2.mkdirSync(path.join(tmpG, "newdir", "deep"), { recursive: true });
  fs2.writeFileSync(path.join(tmpG, "newdir", "deep", "x.md"), "새 폴더 안 파일\n"); // -uall 없으면 'newdir/' 한 줄로 접혀 빠지던 것
  fs2.writeFileSync(path.join(tmpG, "dist.zip"), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x01])); // 이진(설치 산출물 모양)
  fs2.writeFileSync(path.join(tmpG, "SUMS.txt"), "a".repeat(64) + "  dist.zip\n" + "b".repeat(64) + " *other.vsix\n"); // 체크섬 목록(이름 아닌 내용 모양)
  fs2.mkdirSync(path.join(tmpG, "project-map"));
  fs2.writeFileSync(path.join(tmpG, "project-map", "topology.json"), JSON.stringify({ nodes: [], edges: [] })); // 하네스 지도 폴더
  const pk = collectPackage(tmpG);
  ok(pk.seeds.includes("lib/m5.js") && pk.seeds.includes("newdir/deep/x.md"), "새 폴더 안 파일까지 씨앗(-uall) · 커밋 전 새 글 파일은 그대로");
  ok(!pk.seeds.includes("dist.zip") && !pk.seeds.includes("SUMS.txt") && !pk.seeds.some((s) => /^project-map\//.test(s)), "이진·체크섬 목록·하네스 지도 폴더는 씨앗에서 빠짐");
  ok(pk.meta.truncations.some((t) => /커밋 전 새 파일 2개 뺌 — 이진 1 · 체크섬 목록 1 \(이름은 적지 않음\)/.test(t)) && pk.meta.truncations.some((t) => /하네스 지도 폴더\(project-map\/\) 변경 파일 1개 뺌/.test(t)), "뺀 것은 종류별 개수로 고지(이름 없음)");
  const mdG = renderPackageMarkdown(pk);
  ok(!/dist\.zip|SUMS\.txt/.test(mdG.slice(0, mdG.indexOf("## 절단 고지"))), "뺀 파일 이름은 꾸러미 어디에도 없음");
  // lib/ 에 새 파일이 생긴 커밋 = 첫 커밋(lib/base.js) + m1~m4 = 5번 · index.js 는 첫 커밋에선 함께 새로 생긴 파일이라 동반 수정으로 안 셈 → 4번
  ok(pk.machine && /index\.js — 새 파일 동반\(lib\/ 새 파일 커밋 5번 중 4번\)/.test(pk.machine.text) && /## 1-1\. 기계 후보 목록/.test(mdG), "새 파일이 생긴 폴더의 과거 동반 수정(index.js)이 기계 목록에 — git 이력에서 배움(파일 이름을 박지 않음)");
  // 하네스 지도 폴더가 추적 중인 저장소 — 그 변경은 씨앗·변경 내용에서 빠짐
  g("add", "project-map"); g("commit", "-q", "-m", "map");
  fs2.writeFileSync(path.join(tmpG, "project-map", "topology.json"), JSON.stringify({ nodes: [], edges: [], rev: 2 }));
  const pk2 = collectPackage(tmpG);
  ok(!pk2.seeds.some((s) => /^project-map\//.test(s)) && !/project-map\/topology\.json/.test(pk2.diff), "추적 중인 지도 폴더 변경도 씨앗·변경 내용에서 빠짐");
  // 거르기 비용 상한 — 아주 많은 새 파일
  const big = path.join(tmpG, "gen"); fs2.mkdirSync(big);
  for (let i = 0; i < 2010; i++) fs2.writeFileSync(path.join(big, "f" + i + ".txt"), "t" + i);
  const pk3 = collectPackage(tmpG);
  ok(pk3.meta.truncations.some((t) => /커밋 전 새 파일이 너무 많아 \d+개는 거르지도 싣지도 않음\(앞 2000개만 봄\)/.test(t)) && pk3.meta.truncations.some((t) => /커밋 전 새 파일 이름 \d+개 중 60개만 실음/.test(t)) && pk3.seeds.filter((s) => /^gen\//.test(s)).length <= 60, "새 파일이 아주 많으면 거르기는 앞 2,000개 · 이름은 60개까지 · 둘 다 고지");
  ok(pk3.meta.input && pk3.meta.input.newFiles.listed === 60 && pk3.meta.input.newFiles.withBody <= 60 && pk3.meta.input.newFiles.unscreened > 0, "[§13-7] 앞부분도 이름이 실린 60개 안에서만 · 받은 자료 기록에 거르지 않은 수");
  try { fs2.rmSync(tmpG, { recursive: true, force: true }); } catch { /* 무해 */ }
}

console.log("[§13-7 D-3·D-5] 커밋 전 새 파일 앞부분 · 받은 자료 기록(실제 git 임시 저장소)");
{
  const fs2 = require("fs"), cp2 = require("child_process");
  const tmpN = fs2.mkdtempSync(path.join(os2.tmpdir(), "sp-newhead-"));
  const g = (...a) => cp2.spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", "-C", tmpN, ...a], { encoding: "utf8" });
  g("init", "-q");
  fs2.writeFileSync(path.join(tmpN, "a.js"), "module.exports = 1;\n");
  fs2.mkdirSync(path.join(tmpN, "lib")); fs2.writeFileSync(path.join(tmpN, "lib", "use.js"), "const v = sharedHelperName();\n");
  g("add", "-A"); g("commit", "-q", "-m", "init");
  fs2.writeFileSync(path.join(tmpN, "a.js"), "module.exports = 2; // trackedChangeMark\n"); // 지금 고치는 추적 파일
  fs2.mkdirSync(path.join(tmpN, "src"));
  const body = "function sharedHelperName() { return 1; }\n" + ("// filler line for length\n").repeat(200); // 5,000자 남짓 — 앞 4,000자만
  fs2.writeFileSync(path.join(tmpN, "src", "new.js"), body);
  fs2.writeFileSync(path.join(tmpN, "secrets.json"), "{\"k\":\"TOPSECRETVALUE\"}\n"); // 민감 범주 이름 — 본문 없음
  fs2.writeFileSync(path.join(tmpN, "big.txt"), "y".repeat(600 * 1024)); // 512KB 넘음 — 본문 없음
  fs2.writeFileSync(path.join(tmpN, "empty.txt"), ""); // 빈 파일 — 본문 없음
  const pk = collectPackage(tmpN);
  const d = pk.diff;
  const hi = d.indexOf("diff --git a/src/new.js b/src/new.js");
  ok(hi > 0 && d.indexOf("trackedChangeMark") >= 0 && d.indexOf("trackedChangeMark") < hi, "새 파일 구획은 지금 고치는 추적 파일 변경 뒤에");
  ok(d.includes("new file mode 100644 (커밋 전 새 파일 · 앞부분 4000/" + body.length + "자)\n--- /dev/null\n+++ b/src/new.js\n@@ -0,0 +1,") && d.includes("\n+function sharedHelperName() { return 1; }\n"), "git 새 파일 diff 모양 · 앞 4,000자 · 줄마다 '+'");
  const sec = d.slice(hi, (d.indexOf("\ndiff --git ", hi + 1) + 1 || d.length + 1) - 1);
  ok(sec.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n").length <= 4000 + 400, "구획 본문은 앞 4,000자 안(줄 머리 '+' 만큼만 늘어남)");
  ok(!/TOPSECRETVALUE/.test(d) && !d.includes("b/secrets.json") && !d.includes("b/big.txt") && !d.includes("b/empty.txt"), "민감 범주·512KB 넘는 파일·빈 파일은 본문 구획 없음");
  ok(pk.meta.truncations.some((t) => t === "커밋 전 새 파일 1개는 민감 범주라 앞부분을 싣지 않음(이름도 가림)") && pk.meta.truncations.some((t) => t === "커밋 전 새 파일 1개는 512KB 를 넘어 앞부분을 싣지 않음"), "본문을 안 실은 까닭은 개수로 고지");
  ok(pk.tokenHits.some((h) => h.token === "sharedHelperName" && h.files.includes("lib/use.js")), "새 파일 앞부분의 이름도 바뀐 이름으로 — 추적 파일 역참조(lib/use.js)");
  ok(Array.isArray(pk.meta.diffFiles) && pk.meta.diffFiles.includes("src/new.js"), "받을 때 바뀐 파일 비교 대상(diffFiles)에도 새 파일");
  const inp = pk.meta.input;
  ok(inp && inp.newFiles.kept === 4 && inp.newFiles.listed === 4 && inp.newFiles.withBody === 1 && inp.excluded.sensitive === 1 && inp.excluded.binary === 0 && inp.excluded.harnessMap === 0, "받은 자료 기록: 새 파일 4 · 앞부분 1 · 민감 1 — " + JSON.stringify(inp && inp.newFiles) + " " + JSON.stringify(inp && inp.excluded));
  ok(inp.sentChars === d.length && inp.diffChars >= inp.sentChars && inp.cut === (inp.diffChars > inp.sentChars), "보낸 글자 수 = 꾸러미 변경 내용 칸 · 자르기 전 글자 수 · 잘림 여부");
  ok(inp.machine === null || (Array.isArray(inp.machine.paths) && inp.machine.paths.length === inp.machine.shown), "기계 목록 경로는 목록 줄 수만큼(없으면 null)");
  ok(inp.machine && Array.isArray(inp.machine.lines) && inp.machine.lines.length === inp.machine.paths.length && inp.machine.lines.every((l, i) => l.startsWith("#" + (i + 1) + " ")), "[§13-9] 받은 자료 기록에 목록 줄(근거 글 포함 · 경로와 같은 순서)");
  // [§13-9] 대신 전달용 수집(noAttach) — 관찰 일지에 '동봉됨'을 적지 않음 · 일반 수집은 적음
  {
    const CLx = require(path.join(__dirname, "..", "bridge", "contract-lib.js"));
    const TXT = "src/new.js 의 sharedHelperName ↔ lib/use.js 호출부";
    CLx.appendLedgerEvent(tmpN, { ts: "2026-11-01T00:00:00.000Z", type: "proposed", sig: CLx.ledgerSig(TXT), text: TXT, from: "self 지도 T" });
    const attachedN = () => (CLx.readLedgerEventsText(tmpN).match(/"type":"attached"/g) || []).length;
    const a0 = attachedN();
    const pkNA = collectPackage(tmpN, { noAttach: true });
    const a1 = attachedN();
    collectPackage(tmpN);
    const a2 = attachedN();
    ok(pkNA && pkNA.ledger && a1 === a0 && a2 > a1, "noAttach 수집은 관찰 일지 선별은 하되 '동봉됨'을 적지 않음(" + a0 + "→" + a1 + ") · 일반 수집은 적음(→" + a2 + ")");
  }
  const mdN = renderPackageMarkdown(pk);
  ok(!/secrets\.json/.test(mdN.split("## 절단 고지")[0]), "민감 범주 새 파일 이름은 꾸러미 본문에서 가림(기존 렌더 가리기)");
  ok(inp.newFiles.bodyBuilt === 1 && inp.newFiles.withBody === 1, "만든 앞부분 1 · 실제로 보낸 앞부분 1(자르기 안에 들어감)");
  // 구현 검증 2회차 반례 — 추적 변경이 2만 자를 넘어 새 파일 구획이 통째로 잘리면 '보낸 앞부분'은 0
  fs2.writeFileSync(path.join(tmpN, "a.js"), "module.exports = 3; // trackedChangeMark\n" + ("// long tracked change line to push past the cap\n").repeat(500));
  const pkCut = collectPackage(tmpN);
  ok(pkCut.meta.input.cut === true && !pkCut.diff.includes("커밋 전 새 파일 · 앞부분") && pkCut.meta.input.newFiles.bodyBuilt === 1 && pkCut.meta.input.newFiles.withBody === 0, "★자르기로 새 파일 구획이 빠지면 보낸 앞부분 0(만든 수 1과 구별) — " + JSON.stringify(pkCut.meta.input.newFiles));
  // 구현 검증 3회차 반례 — 자르기가 구획 경계 어디서 끊기든 '내용 글자가 한 자 이상 남은 구획'만 셈(세는 함수에 경계 글자를 직접)
  const SN = require(path.join(__dirname, "..", "bridge", "scope-package.js"))._internal.sentNewHeads;
  const H = (p) => "diff --git a/" + p + " b/" + p + "\nnew file mode 100644 (커밋 전 새 파일 · 앞부분 30/30자)\n--- /dev/null\n+++ b/" + p + "\n@@ -0,0 +1,2 @@\n";
  const tracked = "diff --git a/a.js b/a.js\nindex 1..2 100644\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y\n";
  ok(SN(tracked + H("n.js") + "+") === 0, "★첫 '+' 바로 뒤에서 끊김(내용 0자) → 0");
  ok(SN(tracked + H("n.js") + "+\n+") === 0, "빈 줄 '+' 만 남음 → 0");
  ok(SN(tracked + H("n.js") + "+f") === 1 && SN(tracked + H("n.js") + "+\n+function x() {}\n") === 1, "내용 한 자 이상(줄 중간 끊김 포함 · 첫 줄이 빈 줄이어도 뒤 줄에 내용) → 1");
  ok(SN(tracked + H("n.js") + "+a\n" + H("m.js").slice(0, 40)) === 1 && SN(tracked + H("n.js").slice(0, 60)) === 0, "머리줄이 중간에 끊긴 구획은 셈 안 함");
  ok(SN(tracked.replace("+y\n", "+new file mode 100644 (커밋 전 새 파일 · 앞부분 1/1자)\n")) === 0, "추적 파일 내용 줄에 같은 글이 있어도 머리줄로 보지 않음");
  try { fs2.rmSync(tmpN, { recursive: true, force: true }); } catch { /* 무해 */ }
}

console.log("[구현 검증 4회차 반례] 뺀 파일이 다른 칸으로 재유입되지 않음 · 파일 목록 판독 실패면 기계 목록 칸 없음");
{
  const fs2 = require("fs"), cp2 = require("child_process");
  const tmpR = fs2.mkdtempSync(path.join(os2.tmpdir(), "sp-reflow-"));
  const g = (...a) => cp2.spawnSync("git", ["-c", "safe.directory=*", "-c", "user.email=t@t", "-c", "user.name=t", "-C", tmpR, ...a], { encoding: "utf8" });
  g("init", "-q");
  fs2.mkdirSync(path.join(tmpR, "src")); fs2.mkdirSync(path.join(tmpR, "project-map")); fs2.mkdirSync(path.join(tmpR, "tests"));
  fs2.writeFileSync(path.join(tmpR, "src", "main.js"), "function runTask() {}\n");
  fs2.writeFileSync(path.join(tmpR, "src", "other.js"), "runTask();\n");
  fs2.writeFileSync(path.join(tmpR, "project-map", "topology.json"), JSON.stringify({ nodes: [], edges: [], note: "runTask" }));
  g("add", "-A"); g("commit", "-q", "-m", "init");
  for (let i = 0; i < 3; i++) { // 함께 변경 이력 — main.js 와 지도 파일이 같이 바뀌어 온 저장소(지도 폴더를 추적하는 저장소)
    fs2.appendFileSync(path.join(tmpR, "src", "main.js"), "// " + i + "\n");
    fs2.writeFileSync(path.join(tmpR, "project-map", "topology.json"), JSON.stringify({ nodes: [], edges: [], note: "runTask", i }));
    g("add", "-A"); g("commit", "-q", "-m", "c" + i);
  }
  fs2.writeFileSync(path.join(tmpR, "src", "main.js"), "function runTask() { return 2; }\n");
  fs2.writeFileSync(path.join(tmpR, "project-map", "topology.json"), JSON.stringify({ nodes: [], edges: [], note: "runTask v2" }));
  fs2.writeFileSync(path.join(tmpR, "tests", "artifact.test.zip"), Buffer.from([0x50, 0x4b, 0x00, 0x01])); // 시험 폴더의 이진 새 파일
  const pr = collectPackage(tmpR);
  const mdR = renderPackageMarkdown(pr);
  ok(pr.seeds.join() === "src/main.js", "씨앗은 src/main.js 만(지도 폴더·이진 새 파일 빠짐)");
  ok(!pr.tokenHits.some((h) => h.files.some((f) => /^project-map\//.test(f))) && pr.tokenHits.some((h) => h.token === "runTask" && h.files.includes("src/other.js")), "★바뀐 이름 참조에 지도 폴더 파일이 다시 들어오지 않음(다른 파일 참조는 그대로)");
  ok(!(pr.coChange && pr.coChange.candidates || []).some((c) => /^project-map\//.test(c.file)), "★과거 함께 변경 후보에도 지도 폴더 없음");
  ok(!pr.machine || !/project-map\//.test(pr.machine.text), "★기계 목록에도 지도 폴더 없음");
  ok(!pr.tests.some((t) => /artifact\.test\.zip/.test(t)) && !/artifact\.test\.zip/.test(mdR), "★거르기에서 뺀 시험 폴더 이진 파일이 테스트 목록·꾸러미 어디에도 없음");
  // 구현 검증 5회차 반례 — pytest 전용 탐지 줄(conftest.py · pytest.ini)도 거르기에서 뺀 새 파일이면 싣지 않음
  fs2.writeFileSync(path.join(tmpR, "tests", "CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55\n"); // 도구 캐시 표식 → tests/ 아래 새 파일은 도구 캐시로 빠짐
  fs2.writeFileSync(path.join(tmpR, "tests", "conftest.py"), "import pytest\n");
  fs2.writeFileSync(path.join(tmpR, "pytest.ini"), Buffer.from([0x5b, 0x00, 0x5d])); // 이진으로 판정되는 새 pytest.ini
  const pr2 = collectPackage(tmpR);
  const mdR2 = renderPackageMarkdown(pr2);
  ok(!pr2.tests.some((t) => /conftest\.py 실재|pytest\.ini 실재/.test(t)) && !/conftest\.py 실재|pytest\.ini 실재/.test(mdR2), "★거르기에서 뺀 conftest.py(도구 캐시)·pytest.ini(이진)는 pytest 전용 탐지 줄에도 없음");
  ok(pr2.meta.truncations.some((t) => /커밋 전 새 파일 \d+개 뺌 — 이진 \d+ · 도구 캐시 \d+/.test(t)), "뺀 것은 고지에 종류별 개수로");
  try { fs2.rmSync(tmpR, { recursive: true, force: true }); } catch { /* 무해 */ }
  // 정상 경로 — 거르지 않은 conftest.py·pytest.ini 는 지금처럼 실재 표기
  const tmpOk = fs2.mkdtempSync(path.join(os2.tmpdir(), "sp-pyok-"));
  cp2.spawnSync("git", ["-C", tmpOk, "init", "-q"]);
  fs2.mkdirSync(path.join(tmpOk, "tests")); fs2.writeFileSync(path.join(tmpOk, "tests", "conftest.py"), "x = 1\n"); fs2.writeFileSync(path.join(tmpOk, "pytest.ini"), "[pytest]\n");
  const pOk = collectPackage(tmpOk);
  ok(pOk.tests.some((t) => /tests\/conftest\.py 실재/.test(t)) && pOk.tests.some((t) => /pytest\.ini 실재/.test(t)), "정상: 거르지 않은 새 conftest.py·pytest.ini 는 지금처럼 실재 표기");
  try { fs2.rmSync(tmpOk, { recursive: true, force: true }); } catch { /* 무해 */ }
  // 파일 목록(ls-files) 판독 실패 — 존재 확인 없이 지워진 옛 경로가 실리지 않게 칸 없음
  const SPI = require(path.join(__dirname, "..", "bridge", "scope-package.js"))._internal;
  const fakeGit = (args) => (args[0] === "ls-files" ? null : "");
  const ml = SPI.machineListFor(path.join(os2.tmpdir(), "no-such-repo"), fakeGit, { seeds: ["src/a.js"], tokenHits: [], coChange: { sparse: false, candidates: [{ file: "deleted.js", n: 4 }] }, ledger: null, newFiles: [], untrackedKept: [] });
  ok(ml === null, "★파일 목록을 못 읽으면 기계 목록 칸 없음(지워진 옛 경로 deleted.js 를 싣지 않음)");
  const ml2 = SPI.machineListFor(path.join(os2.tmpdir(), "no-such-repo"), (args) => (args[0] === "ls-files" ? "src/a.js\0kept.js\0" : ""), { seeds: ["src/a.js"], tokenHits: [], coChange: { sparse: false, candidates: [{ file: "deleted.js", n: 4 }, { file: "kept.js", n: 3 }] }, ledger: null, newFiles: [], untrackedKept: [] });
  ok(ml2 && /#1 kept\.js — 함께 변경\(3회\)/.test(ml2.text) && !/deleted\.js/.test(ml2.text), "파일 목록을 읽으면 지금 있는 파일만(지워진 옛 경로 제외)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
