/*
 * DeepSeek 탐색 팔(bridge/deepseek-bridge.js) — 순수부(설정 해석·요청 조립) + 보안 소스 계약.
 * 네트워크 호출 자체는 테스트하지 않는다(모의 금지 원칙 — 실연동은 ping 서브커맨드가 라이브 검증).
 */
const path = require("path");
const fs = require("fs");
// 브릿지 홈 격리 — 실사용 홈의 커스텀 scout-baseline이 '기본 문구' 단언을 깨지 않게(Codex 격리 반례 2026-07-09)
process.env.CODEX_BRIDGE_HOME = require("os").tmpdir() + path.sep + "dsb-home-" + Date.now();
const { resolveDeepseekConfig, buildMapRequest, DEEPSEEK_DEFAULTS } = require(path.join(__dirname, "..", "bridge", "deepseek-bridge.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

console.log("[resolveDeepseekConfig] env 우선(D4) · 파일 → 기본값 폴백");
const both = resolveDeepseekConfig({ DEEPSEEK_API_KEY: "sk-fromenv0000000000000000" }, { apiKey: "sk-fromfile000000000000000", model: "custom-m", baseUrl: "https://custom/" });
ok(both.apiKey === "sk-fromenv0000000000000000", "env 키가 파일 키보다 우선");
ok(both.model === "custom-m" && both.baseUrl === "https://custom", "model/baseUrl은 파일값 사용 + 주소 끝 슬래시 제거");
const fileOnly = resolveDeepseekConfig({}, { apiKey: " sk-file00000000000000000 " });
ok(fileOnly.apiKey === "sk-file00000000000000000", "env 없으면 파일 키(공백 trim)");
ok(fileOnly.model === DEEPSEEK_DEFAULTS.model && fileOnly.baseUrl === DEEPSEEK_DEFAULTS.baseUrl, "model/baseUrl 없으면 기본값(deepseek-v4-flash·api.deepseek.com)");
const none = resolveDeepseekConfig({}, null);
ok(none.apiKey === "" && none.model === DEEPSEEK_DEFAULTS.model, "둘 다 없으면 빈 키 + 기본값(호출부가 정직 안내)");

console.log("[buildMapRequest] self 팔과 같은 지시 앞머리 · 결정론 파라미터(A/B 공정성)");
const req = buildMapRequest("# 꾸러미 본문", "deepseek-v4-flash");
ok(req.model === "deepseek-v4-flash" && req.stream === false, "모델 지정 + 스트림 없음(단일 응답)");
ok(req.messages.length === 1 && req.messages[0].role === "user" && /탐색자.*꾸러미가 유일한 근거/.test(req.messages[0].content) && /# 꾸러미 본문/.test(req.messages[0].content), "지시 앞머리 + 꾸러미 전문이 한 user 메시지");
ok(req.temperature === 0 && typeof req.max_tokens === "number", "temperature 0(재현성 — A/B 비교 대상) + 출력 상한");
const selfSrc = fs.readFileSync(path.join(__dirname, "..", "bridge", "scout-providers.js"), "utf8"); // P5: self 팔 로직은 공통층(scout-providers.js)으로 이동
ok(/buildScoutPreface\(providerId, lang\)/.test(selfSrc) && /\[탐색자 지시\] 형식을 정확히 따르라/.test(req.messages[0].content), "CLI 팔 preface 단일 출처(buildScoutPreface — §6-11 P1·P6 providerId 일반화) + 기본 문구가 요청에 실림(같은 계약)");

console.log("[보안 소스 계약] 실키 리터럴 없음 · 키는 env/파일에서만 · 키 원문 미출력");
const src = fs.readFileSync(path.join(__dirname, "..", "bridge", "deepseek-bridge.js"), "utf8");
ok(!/sk-[A-Za-z0-9]{16,}/.test(src), "소스에 실키 형태 리터럴 없음(유출 사고 재발 방지 규칙)");
ok(/DEEPSEEK_API_KEY/.test(src) && /deepseek\.json/.test(src), "키 출처는 env·브릿지 홈 파일뿐");
ok(!/console\.(log|error)\([^)]*apiKey/.test(src), "키 원문을 로그로 찍는 경로 없음");
const runnerSrc = fs.readFileSync(path.join(__dirname, "..", "bridge", "scout-providers.js"), "utf8"); // P5: deepseek 팔 로직도 공통층으로 이동
ok(/collectPackage/.test(runnerSrc) && /deepseek-bridge\.js/.test(runnerSrc), "러너는 같은 꾸러미 수집기 + 브릿지 map 경유(별도 수집 경로 없음 — 공통층 한 곳)");
ok(/runScout\(repo, "deepseek"/.test(fs.readFileSync(path.join(__dirname, "..", "bridge", "scope-scout-deepseek.js"), "utf8")), "deepseek 러너는 runScout 위임(P5)");

console.log("[배치·문구 계약] 런타임 배치 목록 포함 + '전송 없음' 단정 문구 제거(첫 외부 전송의 정직성 — Codex 검증 지적 잠금)");
const installSrc = fs.readFileSync(path.join(__dirname, "..", "install.js"), "utf8");
const hookSetupSrc = fs.readFileSync(path.join(__dirname, "..", "src", "hook-setup.ts"), "utf8");
ok(/deepseek-bridge\.js/.test(installSrc) && /deepseek-bridge\.js/.test(hookSetupSrc), "BRIDGE_SCRIPTS 양쪽(install.js·hook-setup.ts)에 deepseek-bridge.js 포함(설치 시 브릿지 홈 배치)");
const extSrc = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
ok(!/아무것도 전송하지 않습니다/.test(extSrc) && !/sends nothing with it/.test(extSrc), "고급설정 문구에서 '전송 없음' 단정 제거(이제 수동 실행 경로가 실재)");
ok(/정찰이 실행될 때만/.test(extSrc) && /only when a scout run happens/.test(extSrc) && /키 등록=동의 모델/.test(extSrc), "꾸러미 전송 조건(생성 실행 시에만 — 직접 또는 자동 지시·동의 모델)을 양언어로 명시");
ok(/연결 점검 1회/.test(extSrc) && /connection check/.test(extSrc) && !/유일한 외부 전송/.test(extSrc), "고급설정·가이드: 연결 점검 예외도 양언어 명시 + '유일한 전송' 잔재 0(예외 둘 체계 — Codex 반례 잠금 2026-07-09)");
ok(!/실행 시에만\(키 등록=동의\)/.test(extSrc) && !/external transfer only when/.test(extSrc), "세그먼트 힌트: '실행 시에만' 단독 예외 문구 잔재 0(연결 점검 병기 — Codex 2차 반례 잠금)");
const dsCfg = fs.readFileSync(path.join(__dirname, "..", "src", "deepseek-config.ts"), "utf8");
ok(!/어떤 전송도 하지 않는다/.test(dsCfg) && !/예외 둘' 명시/.test(dsCfg) && /다섯 명령/.test(dsCfg) && /page\(/.test(dsCfg), "deepseek-config 주석: 낡은 '무전송'·'ping/map 둘뿐' 단정 정정 — 브릿지 다섯 명령(ping·capability·enrich·map·page) 기준(2026-09-06)");
const handoff = fs.readFileSync(path.join(__dirname, "..", "docs", "HANDOFF.md"), "utf8");
const roadmap = fs.readFileSync(path.join(__dirname, "..", "docs", "ROADMAP.md"), "utf8");
ok(!/어떤 전송도 하지 않음/.test(handoff) && !/예외 1건/.test(roadmap), "내부 문서(HANDOFF·ROADMAP)에도 '무전송·예외 1건' 계열 잔재 0(Codex 3차 반례 잠금)");
const clSrc = fs.readFileSync(path.join(__dirname, "..", "bridge", "contract-lib.js"), "utf8");
ok(!/무전송 원칙 불변/.test(clSrc) && /예외 둘/.test(clSrc), "contract-lib 주석: '무전송 원칙 불변' 잔재 0(예외 둘 체계 — Codex 4차 반례 잠금)");
const readmeKo = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
const readmeEn = fs.readFileSync(path.join(__dirname, "..", "docs", "README.en.md"), "utf8");
ok(!/\*\*외부 전송 없음\*\*/.test(readmeKo) && /외부로 나가는 경로는 네 갈래/.test(readmeKo) && !/외부로 나가는 경로는 세 갈래/.test(readmeKo) && !/두 갈래/.test(readmeKo) && !/유일한 예외/.test(readmeKo) && !/예외는 둘뿐/.test(readmeKo), "README(ko): 절대 표현 제거 + 네 갈래 모델(Codex 검증/DeepSeek 키 2종/기본 정찰 Claude CLI/Codex 정찰 codex CLI — 검색 4조각 2026-08-03 개정), 구 모델 잔재 0");
const extSrc2 = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");
ok(!/외부 전송은 DeepSeek 키 등록 시 둘뿐|외부 전송은 DeepSeek 키를 등록한 경우 둘뿐/.test(extSrc2) && !/External transfers only with a DeepSeek key|exactly two external transfers/.test(extSrc2), "확장 UI(가이드 새탭·트랙 툴팁)에도 옛 '키 없으면 전송 0' 모델 잔재 0(Codex 반례 잠금)");
ok((readmeKo.match(/외부로 나가는 경로는 네 갈래|외부로 나가는 것은 Codex 검증 전송/g) || []).length >= 2 && !/외부로 나가는 것은 정찰 관련뿐/.test(readmeKo), "README 안전 절·원칙 절이 같은 네 갈래 모델(정찰-관련뿐 구문 잔재 0)");
ok(!/예외 1건/.test(readmeKo) && !/실행 시에만\(키 등록=동의/.test(readmeKo), "README(ko): '예외 1건'·'실행 시에만' 잔재 0");
ok(/A DeepSeek key adds two flows/.test(readmeEn) && /connection check/.test(readmeEn) && !/Single exception/.test(readmeEn) && !/Two exceptions/.test(readmeEn), "README(en): DeepSeek 2흐름 명시(P6 세 갈래 개정 — 'Two exceptions' 구표현 잔재 0)");
const privacySrc = fs.readFileSync(path.join(__dirname, "..", "PRIVACY.md"), "utf8");
ok(/나머지 예외 — DeepSeek 정찰이 실행될 때/.test(privacySrc) && /안 보내는 것\(자동 제외\)/.test(privacySrc), "PRIVACY: 전송 내용·자동 제외 목록 명시(연결 점검 예외 추가로 '유일한→나머지' 개정 — 2026-07-09)");

console.log("[page 명령 — 2026-09-06 정리 담당 팔=탐색 담당] 소스 계약 + 네트워크 없는 실행 반례(키 없음·빈 stdin=전송 전 중단)");
ok(/cmd === "page"/.test(src) && /inheritedUsageContext\("selector-page"/.test(src) && /ping\|map\|capability\|enrich\|page/.test(src), "deepseek-bridge: page 명령(stdin 프롬프트→답 본문)+사용량 장부 flow selector-page+사용법 문구 다섯 명령");
ok(/function runCurationDeepseekPage\(/.test(fs.readFileSync(path.join(__dirname, "..", "bridge", "curation.js"), "utf8")) && !/deepseek/.test(fs.readFileSync(path.join(__dirname, "..", "bridge", "selector-runner.js"), "utf8")), "정리 담당 전용 DeepSeek 페이지 실행기는 curation.js에(선별 실행기 selector-runner는 교차 팔 없음 유지)");
ok(/정리 담당\(수칙 정리\) 실행 시/.test(privacySrc) && /정리 재료/.test(privacySrc) && /정찰 담당을 고른 것이 이 재료 전송에 대한 동의/.test(privacySrc) && /2트랙이면 운용 모드의 구현 담당 회사/.test(privacySrc) && /2트랙에서는 DeepSeek 으로 보내지 않습니다/.test(privacySrc), "PRIVACY: 정리 담당 실행 시 전송 재료·경로(3트랙=탐색 담당과 같은 회사 · 2트랙=운용 모드의 구현 담당 회사·DeepSeek 없음 — 2026-10-18)·동의 모델 고지");
ok(/정리 재료/.test(extSrc) && /curation material/.test(extSrc), "정찰 카드 FAQ: 정리 재료가 탐색 담당 경로로 간다는 고지(양언어)");
const cpDs = require("child_process");
const envNoKey = Object.assign({}, process.env); delete envNoKey.DEEPSEEK_API_KEY;
const rPage1 = cpDs.spawnSync(process.execPath, [path.join(__dirname, "..", "bridge", "deepseek-bridge.js"), "page"], { env: envNoKey, input: "x", encoding: "utf8" });
ok(rPage1.status === 1 && /DeepSeek 키 없음/.test(rPage1.stderr), "page: 키 없음=exit 1+정직 안내(전송 없음)");
const rPage2 = cpDs.spawnSync(process.execPath, [path.join(__dirname, "..", "bridge", "deepseek-bridge.js"), "page"], { env: Object.assign({}, envNoKey, { DEEPSEEK_API_KEY: "sk-fromenv0000000000000000" }), input: "", encoding: "utf8" });
ok(rPage2.status === 2 && /프롬프트/.test(rPage2.stderr), "page: 키 있어도 stdin 비면 exit 2(호출 전 중단 — 전송 없음)");

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
