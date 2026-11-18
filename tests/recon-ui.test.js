/*
 * 정찰 UI 구조 개편(2026-07-08 사용자 지적 3건: 용어 나열로 역할이 안 그려짐 · LLM 호출 여부 시각 구분 부재 ·
 * 기대 효용 표시 부재) 소스 계약. 산출 스크립트의 문법 건전성은 tests/webview-syntax.test.js가 별도 재현 검사.
 */
const fs = require("fs");
const path = require("path");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }
const ext = fs.readFileSync(path.join(__dirname, "..", "src", "extension.ts"), "utf8");

console.log("[정찰 흐름 접힘 그룹] 기본 접힘 + 펼침 유지 + 성격 프로필 + 4단계 요약(번호는 여기·가이드에만)");
ok(!/keyedDetails\("reconFlow"/.test(ext), "옛 '정찰 흐름 펼쳐보기' 접힘 그룹 폐기(2026-07-09 사용자 지시 — 한눈 도해와 중복)");
ok(/const openPanels = new Set\(\);/.test(ext) && /openPanels\.has\(key\)\) det\.open=true/.test(ext) && /det\.addEventListener\("toggle"/.test(ext), "펼침 유지: 재렌더에도 살아남는 기억 집합(자동 접힘 실버그 해법 — expandedConv 동형, 사용자 지적 4a)");
ok(/keyedDetails\("map:"\+\(sm\.latest\.ts\|\|"\?"\)/.test(ext), "최신 지도 details도 동일 보존 — 키는 지도 시각(새 지도=기본 접힘·형제 분리, 사용자 지적 4b·Codex 보완)");
ok(/이 폴더는 변경 기록이 풍부해요/.test(ext) && /기록이 아직 얕아요/.test(ext) && /과거 변경 기록이 없어요/.test(ext) && !/이 프로젝트 성격: /.test(ext), "옛 '성격 프로필'을 환경 안내 1문장으로 재작성(전문용어·괄호 겹침 제거 — 사용자 지적 2)");
ok(/tests 폴더가 안 보여서/.test(ext) && /hasTestsDir/.test(ext), "테스트 각주 유지 — 사람 말로('안 보여서'·없음 단정 금지)");
ok(/확정 교범'이 뭐예요\?/.test(ext) && /자동 주입 아니에요/.test(ext) && /팀원·다른 PC 공유/.test(ext), "확정 교범 평문 설명(왜 도장을 찍나·일지와의 차이·자동 주입 아님 — 2026-07-09 지적 5)");
ok(/AI 정찰 결과가 아직 없어요/.test(ext) && !/AI 정찰 보고서\(영향지도\)/.test(ext), "②의 '없음'도 대상 명명(게시판 빈 상태 문구 · 정찰 탭 '나' 새 이름)");
ok(/실질 효과는 '정찰 실행'에서 나와요/.test(ext) && /별도 과금 없음/.test(ext), "LLM 필수성 정직 고지 — 1문장 압축(도해 아래 상시 노출)");
ok(!/addStep=\(color,name,state\)/.test(ext), "옛 단계 행(addStep) 폐기 — 역할은 항상 노출 도해(rflow 노드+실데이터)가 대체");
ok(!/사람 승인/.test(ext) && !/human approval/.test(ext), "'사람 승인/human approval' 잔재 0 — 세그먼트 힌트 포함 전거(Codex 반례 잠금)");
ok(!/수동 명령으로|수동 생성 가능|via manual command|made by manual command/.test(ext), "상태 요약·상태바의 '수동만' 잔재 0 — 직접/자동 지시 모델 유지(Codex 반례 잠금)");
ok(/추가 LLM 없음/.test(ext) && /ml&&ml\.mapExists/.test(ext) && /mapApproved/.test(ext) && /강한 확인은 1회/.test(ext) && /공동 인용은 서로 다른 검증 2회/.test(ext) && /정확한 경로를 실제로 다룬/.test(ext), "③ 증거 강도별 자동 승격 조건의 정확 표현·④ 실신호 유지(도해·일지 카드로 이관)");
ok(/openReconGuide/.test(ext) && /codexBridgeReconGuide/.test(ext) && /enableScripts: false/.test(ext) && /default-src 'none'; style-src 'unsafe-inline'/.test(ext), "자세히 보기(새탭): 별개 viewType·스크립트 차단·좁은 CSP(사용자 지적 7·Codex 보완)");
ok(/gb\.addEventListener\("click"/.test(ext) && !/summary.*appendChild\(gb\)/.test(ext), "가이드 버튼은 summary 밖(토글 충돌 방지 — Codex 보완)");
ok(!/det\.firstChild\.title=T\("변경 감지\(⚙자동\)/.test(ext), "옛 접힘 hover 스트립 폐기(구획 자체 폐기에 따름)");

console.log("[카드 개명] 번호 없는 이름+배지 — 번호 이중 순환 제거(사용자 지적 5·6)");
ok(/변경 감지 ⚙ 자동·AI 호출 없음 — 지금 고치는 파일/.test(ext) && !/① 변경 감지\(LLM 없음\) — /.test(ext), "카드: '변경 감지'(번호 없음·사람 언어)");
ok(/정찰 결과 — 최근 30장 ⚡ AI 호출 — /.test(ext) && !/영향지도\(정찰 보고\) ⚡/.test(ext), "카드: '정찰 결과 — 최근 30장'(번호 없음 · 목업 1판 3쇄 ⑥ 이름)");
ok(/관찰 일지\(자동 기억\) ⚙ 추가 LLM 없음 — 개입은 선택/.test(ext), "카드: '관찰 일지'(번호 없음·현 UI 유지·분리)");
ok(!/아래 ② 카드/.test(ext), "본문 속 번호 참조 잔재 없음(Codex 보완)");

console.log("[상태바 LLM 상시 줄] 대시보드 안 열어도 호출 여부 판단(사용자 요청)");
ok(/지금 실행 중인 LLM 호출 없음 — 변경 감지는 LLM 없이 자동 · 관찰 일지는 추가 LLM 없이 자동 누적/.test(ext), "평시: '실행 중' 한정 + 관찰 일지는 '추가 LLM 없음'으로 정확히(씨앗은 ② LLM 산물 — Codex 재보완)");
ok(/⚡ LLM 호출 중: 정찰\(/.test(ext) && !/정찰 지도 생성/.test(ext), "정찰 러너 도는 동안: 팔 이름과 함께 표시");
ok(/⚡ LLM 호출 중: Codex 검증/.test(ext), "검증 흐름 3박스 툴팁에도 LLM 명시(flow 모드는 linked 툴팁을 안 타므로 — Codex 보완)");
ok(/llm: scoutLiveNow \? scoutLiveNow\.arm : "none"/.test(ext), "멱등 키에 LLM 상태 포함(켜짐/꺼짐 전환 즉시 갱신·경과시간 미포함 원칙 유지)");

console.log("[용어 통일] 정찰 계열로 — 단 기존 잠금 라벨('탐색중' 스핀·Scout)은 유지(전면 치환 아님)");
ok(/정찰\(3트랙\): /.test(ext) && /정찰\(영향 미리보기·관찰 일지\)/.test(ext), "상태바 접두·세그먼트 라벨");
ok(/정찰이란\? \(4단계 흐름\)/.test(ext), "세그먼트 힌트가 4단계 흐름 설명");
ok(/정찰 중", "scouting"/.test(ext) && !/tE\("탐색중"/.test(ext), "기존 스핀 라벨 유지(회귀 방지) — 이름은 '정찰 중'(정찰 탭 '나' — 같은 일을 '탐색'과 '정찰' 두 말로 부르지 않음)");
const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
const readmeEn = fs.readFileSync(path.join(__dirname, "..", "docs", "README.en.md"), "utf8");
ok(/정찰\(3트랙\) 용어 한눈에/.test(readme) && /① 변경 감지/.test(readme) && /옛 표기 '범위 장부'/.test(readme), "README ko: 용어표+옛 표기 별칭");
ok(/Recon \(3-track\) at a glance/.test(readmeEn) && /formerly "scope ledger"/.test(readmeEn), "README en: 대응 절");
const privacy = fs.readFileSync(path.join(__dirname, "..", "PRIVACY.md"), "utf8");
ok(/'정찰 결과'.*옛 표기 '② 영향지도'·'영향지도 게시판'/.test(privacy) && /'③ 관찰 일지'.*옛 표기 '관측 장부/.test(privacy), "PRIVACY: 새 표기·옛 표기 별칭(혼선 방지 — Codex 보완)");

console.log("[한눈 도해(2026-07-08 2차 — 커뮤니티 피드백: 구조가 안 읽힘·API 필요 여부 불명)] 항상 노출 그림 + 텍스트 벽 강등");
ok(/className="rflow"/.test(ext) && /className="rnode"/.test(ext) && /className="rarw"/.test(ext), "정찰 4단계 도해(색 박스+화살표 — 검증 파이프라인과 같은 시각 문법) 항상 노출");
ok(/파일이 바뀌면/.test(ext) && /검증을 지나며/.test(ext) && /원할 때만/.test(ext), "화살표에 '언제 넘어가는지' 라벨");
ok(/className="rlife"/.test(ext) && /신설/.test(ext) && /승격/.test(ext) && /교체/.test(ext) && /폐기/.test(ext), "지식 수명주기 한 줄(신설→승격→교체→폐기) — '언제 뭘 반영하나' 즉답");
ok(/지금 이대로\(키 없음\) = 기본 흐름 전부 동작/.test(ext) && /DeepSeek 키를 넣으면\(선택\) = DeepSeek 을 담당으로 고를 수 있음/.test(ext), "API 비교 2박스 — 'DeepSeek 없인 못 쓰나?'에 첫 줄 즉답(과장 없는 문구 — Codex 정정 · 2026-10-18 '비교 정찰' 개념 폐기 반영)");
ok(/className="rlchip"/.test(ext) && (ext.match(/\.rchip\{/g)||[]).length===1, "수명주기 칩은 .rlchip — 기존 .rchip(규칙 메타 칩) 전역 충돌 재발 잠금(정의 1개만)");
ok(/aria-label/.test(ext), "칩 hover 설명에 aria-label 병기(접근성)");
ok(/"\+armName\("self"\)\+"이 더 정확했어요 — 필수 아님/.test(ext) && !/기본\(Claude\)이 더 정확했어요/.test(ext), "실측 근거로 '필수 아님' 정직 명시 — 담당 이름은 정본(armName self: 모드 기본이면 '기본 정찰(Claude)', 아니면 'Claude 정찰')");
ok(/keyedDetails\("senseDetail"/.test(ext) && /keyedDetails\("mapInfo"/.test(ext), "텍스트 벽(후보 목록·한계·ⓘ 설명) → 접힘 강등(첫 화면=그림 원칙)");

console.log("[3트랙 켤 때 안내(2026-07-09 지적 1 → 2026-10-18 개정)] 호출 없이 정찰 담당·준비 안내 · DeepSeek 연결 점검은 탐색 담당에서 DeepSeek 을 고를 때(실제 실행 확인=tests/deepseek-pick-check.test.js)");
ok(/3트랙\(정찰\)이 켜졌어요 — 정찰은 /.test(ext) && /3트랙의 효과가 미비할 수 있어요/.test(ext) && /등록하러 가기/.test(ext), "켤 때 안내: 정찰 담당·준비 상태 + 효과 미비는 '정찰 미실행' 사실 기준 + (DeepSeek 을 골라 뒀는데 키가 없을 때만) [등록하러 가기]");
ok(/switchTab/.test(ext) && /data-tab="'\+ev\.data\.tab/.test(ext), "'등록하러 가기' → 고급설정 탭 전환 배선(확장→웹뷰)");
ok(/DeepSeek 연결이 확인됐어요/.test(ext) && /deepseek-bridge\.js/.test(ext) && /연결 점검에 실패했어요/.test(ext) && !/API 등록과 정상 연결이 확인되었습니다 — 3트랙이 정상 운용됩니다/.test(ext), "탐색 담당에서 DeepSeek 을 고를 때 실제 ping 점검 후 정상/실패를 사실대로(켤 때 점검 문구는 없음)");
ok(/📖 정찰 구조 자세히 보기/.test(ext) && !/gb\.className="secondary"/.test(ext), "'자세히 보기' 주 버튼 승격(경고가 참조하는 문서 — 눈에 띄게, 지적 3)");
ok(/className="rsec"/.test(ext), "영향지도 게시판 섹션 카드화(간격·구획 — 지적 4)");

console.log("[전체 배선도(2026-07-09 지적 1 · 2026-09-21 재배선)] 새탭 가이드에 개입·생성 지점 SVG — '무엇이 무엇을 만들고 사람은 어디서 개입하나' 인지 우선");
// 2026-11-15 §13-9(승인 목업 9판 ⑥): 위쪽에 턴 끝 전달 화살표 자리를 두려고 viewBox 를 위로 30 늘림(960×530 · y −30 부터)
ok(/viewBox="0 -30 960 530"/.test(ext) && /marker id="ah"/.test(ext), "배선도 SVG 골격(960×530 · 위 30 은 턴 끝 전달 화살표 자리 + 화살촉 마커)");
ok(/📦 증거 꾸러미/.test(ext) && /Evidence pack/.test(ext) && /⚡ ② 정찰 AI/.test(ext) && /Scout AI/.test(ext), "생성 지점 노드: 꾸러미·정찰 AI(한/영 쌍)");
ok(/기본=모드별\(Claude\/Codex\)/.test(ext) && /default: per mode/.test(ext) && !/기본=Claude · 키 시 DeepSeek/.test(ext) && !/default=Claude · DeepSeek w\/ key/.test(ext), "② 정찰 AI 문구=모드 기본(Claude↔Codex=Claude · Codex↔Codex=Codex) — 옛 '기본=Claude' 단정 0(문구 감사 2026-09-21)");
ok(/📔 ③ 관찰 일지/.test(ext) && /Field journal — auto memory/.test(ext) && /📕 ④ 확정 교범/.test(ext) && /Field manual/.test(ext), "기억 지점 노드: 일지·교범(한/영 쌍)");
ok(/📜 ⑤ 수칙서\(검증 경계\) 👤/.test(ext) && /Rulebook \(verify bounds\)/.test(ext) && /코어=항상 · 서고=관련분만 → 검증에 동봉/.test(ext) && /후보: 정정 원문·검증 답·직접 입력·정리 담당/.test(ext), "⑤ 수칙서 노드(사용자 결정 2026-09-21): 여러 경로의 후보 → 병합 초안 → 👤 승인 → 코어 항상·서고 관련분만 검증에 동봉(한/영 쌍)");
ok(/🚧 플랜 게이트/.test(ext) && /플랜 확정 전 정찰 결과 신선도 확인\(3트랙 기본 켜짐\)/.test(ext) && /미준비면 통과/.test(ext) && /passes if scout not ready/.test(ext) && /낡음 → 정찰 재요청/.test(ext) && /stale → re-run recon/.test(ext), "개입 지점 노드: 게이트(3트랙 기본 켜짐·담당 미준비면 통과 정직 표기)+낡음→정찰 재요청 점선(한/영 쌍)");
ok(/🗣 당신의 정정/.test(ext) && /Your correction/.test(ext) && /버튼·대행 기록 → 일지/.test(ext) && /정정 원문 → 수칙서 후보/.test(ext) && !/🗣 당신의 말/.test(ext) && !/'그건 아니야' =/.test(ext), "사용자 정정 노드: 일지엔 버튼·대행 기록, 수칙서엔 원문 상신 후보 — 옛 \"'그건 아니야'=정정 근거로 기록\" 과장 0");
ok(/1회 도장·저절로 안 쌓임·수칙서와 별개/.test(ext) && /never piles up · ≠ rulebook/.test(ext) && !/자동 주입 없음", "shared via repo · never auto-injected/.test(ext), "④ 확정 교범 문구: '도장은 사람이 1회·저절로 안 쌓임·수칙서와 별개' — 옛 '자동 주입 없음'(같은 그림의 교범→꾸러미 점선과 모순) 0");
ok(!/기본 꺼짐·관측만/.test(ext) && !/opt-in, off/.test(ext) && !/선택·기본 꺼짐/.test(ext) && !/Advisory — blocks\/forces nothing/.test(ext) && !/아무것도 막거나 강제하지 않고/.test(ext.replace(/그 외에는 아무것도 막거나 강제하지 않고/g, "")), "옛 '기본 꺼짐·무조건 안 막음' 정책 문구 잔재 0 — 승격 후 사용자 표면(새탭 SVG·툴팁·설치 모달·장부 한계문)이 실제 동작과 일치(게이트 예외를 단서로 단 문장만 허용 — Codex 반례 잠금)");
ok(/✚ 제안\(정찰이 발견\) ▶ 동봉\(자료에 실림\) ✔ 확인\(검증이 인정\) ✖ 반박\(틀림 판명\)/.test(ext), "일지 이벤트 4종(✚▶✔✖)을 기술용어 없이 평문 설명");
// 2026-11-15 §13-9: 점선 5개 = 게이트→작업 재요청 · 일지+교범 합류 간선(지도 조각 화살표가 지나는 자리에서 두 토막 — 건너뛰기 틈) · 일지 합류 stub · 🗺 지도의 '아는 연결'
ok((ext.match(/class="ln fb"/g) || []).length === 5 && /검증된 일지·확정 교범 → 다음 꾸러미/.test(ext) && /verified journal · manual → next pack/.test(ext), "점선 피드백 경로 5개(게이트→작업 재요청 · 합류 간선 두 토막 · 일지 합류 stub · 지도의 아는 연결) — '다음 정찰이 똑똑해지는 길' 명시");
console.log("[전체 배선도 — 역할 나누기(§13-9 · 승인 목업 9판 ⑥)] 기계 후보 목록 · 프로젝트 지도 · 턴 끝 전달 · 동봉 갈래");
ok(/🤖 기계 후보 목록/.test(ext) && /🤖 Machine candidates/.test(ext) && /후보 20줄 · 정찰이 판정/.test(ext) && /20 lines · judged by scout/.test(ext), "🤖 기계 후보 목록 상자(꾸러미 안 · 정찰이 판정 · 한/영)");
ok(/🗺 프로젝트 지도 ⚡/.test(ext) && /🗺 Project map ⚡/.test(ext) && /지도 조각 동봉/.test(ext) && /map slice attach/.test(ext) && /→ 아는 연결은 기계 후보 목록의 재료/.test(ext) && /known links feed the machine candidate list/.test(ext), "🗺 프로젝트 지도 상자 → 검증(지도 조각 동봉) · 꾸러미(아는 연결 — 기계 후보 재료) · 한/영");
// 구현 검증 3회차: 영문 'known links' 한 줄(약 49px)이 x=336 점선과 겹침 → 두 줄(known · links — 각각 30px 안쪽)로 화살표(290~334) 아래에
ok(/tE\('<text class="lb" x="292" y="348">아는 연결<\/text>', '<text class="lb" x="292" y="345">known<\/text><text class="lb" x="292" y="356">links<\/text>'\)/.test(ext) && !/>known links</.test(ext), "아는 연결 표시: 한글 한 줄 · 영문은 두 줄(점선 x=336 앞에서 끝남)");
ok(/동봉\(지도 없는 저장소\)/.test(ext) && /attach \(no map\)/.test(ext) && /바뀐 내용·새 파일 앞부분/.test(ext) && /diff · new-file heads/.test(ext) && /\+ name refs · history · map/.test(ext), "영향지도 동봉은 지도 없는 저장소로 · 꾸러미 설명에 새 파일 앞부분(한/영 · 영문은 상자·이웃 상자 테두리 안에 들도록 짧게)");
// 구현 검증 4회차: '지도 조각 동봉' 글자를 자기 곡선이 관통 → 곡선이 시작하는 지도 상자 오른쪽 위 모서리의 왼쪽으로(오른쪽 끝 맞춤 x=286 · 곡선은 x≥290)
ok(/<text class="lb" text-anchor="end" x="286" y="294">\$\{tE\("지도 조각 동봉", "map slice attach"\)\}<\/text>/.test(ext), "지도 조각 동봉 글자는 곡선(x≥290) 왼쪽에 오른쪽 끝 맞춤 — 곡선·점선과 닿지 않음");
ok(/턴 끝 전달 — 정찰 결과\(영향 높음 \+ 판정 요약 \+ 덜어 낸 기계 후보 상위 10\) · 실패 때 기계 후보 상위 10/.test(ext) && /turn-end delivery — scout result \(high \+ judgment summary \+ top 10 kept machine candidates\) · on failure: top 10 machine candidates/.test(ext) && /d="M 788 30 L 788 -14 L 74 -14 L 74 26"/.test(ext), "턴 끝 전달 화살표(영향지도 → 작업 · 위쪽 여백 · 한/영)");
ok(/정찰이 덜어 낸 기계 후보 상위 10개를 함께 · 정찰이 실패하면 기계 후보 상위 10개를 판정 없이/.test(ext) && /together with the top 10 machine candidates the scout kept · if the scout fails, the top 10 machine candidates unjudged/.test(ext) && /한눈 요약: 기계가 근거 있는 후보를 모으고 → 정찰\(⚡ 1회\)이 그 목록을 판정하고 목록 밖의 발견을 내고/.test(ext), "아래 설명 문단·한눈 요약이 역할 나누기 흐름과 같음(한/영)");
// 건너뛰기 틈: 지도 조각 화살표(베지어)가 x=336 을 지나는 높이가 합류 간선의 두 토막 사이 틈(250~265) 안에 있어야 선끼리 닿지 않는다
{
  const P = [[290, 310], [330, 290], [345, 232], [364, 202]];
  const B = (t) => { const a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, c = 3 * (1 - t) * t * t, d = t ** 3; return [a * P[0][0] + b * P[1][0] + c * P[2][0] + d * P[3][0], a * P[0][1] + b * P[1][1] + c * P[2][1] + d * P[3][1]]; };
  let lo = 0, hi = 1; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (B(m)[0] < 336) lo = m; else hi = m; }
  const yx = B(lo)[1];
  ok(/d="M 290 310 C 330 290 345 232 364 202"/.test(ext) && /d="M 728 450 L 336 450 L 336 265"/.test(ext) && /d="M 336 250 L 336 104 L 380 104 L 380 96"/.test(ext) && yx > 252 && yx < 263, "건너뛰기 틈: 지도 조각 화살표가 합류 간선을 지나는 높이 " + yx.toFixed(1) + " 이 틈(250~265) 안 — 선끼리 닿지 않음");
}
ok(/수칙 동봉/.test(ext) && /답에서 후보 회수/.test(ext) && /harvest candidates/.test(ext), "⑤↔검증 양방향(승인 수칙 동봉 · 검증 답에서 후보 회수) 명시");
// 기하 검사(2026-09-21 재배선 원인): 선이 상자를 관통하거나 선끼리 교차하면 그림이 오독된다(외부 AI 가 게이트→꾸러미 점선으로 오독한 실사고).
// 상자(rect.bx)·선(line/path .ln) 을 소스에서 뽑아 (1) 표본점이 출발·도착 상자 외의 상자 안에 없고 (2) 서로 다른 선의 선분이 교차하지 않음을 확인.
{
  const m = ext.match(/<svg viewBox="0 -30 960 530"[^]*?<\/svg>/);
  ok(!!m, "(전제) 배선도 SVG 추출");
  const svg = m ? m[0] : "";
  const rects = []; { const re = /<rect class="bx" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g; let r; while ((r = re.exec(svg))) rects.push({ x: +r[1], y: +r[2], w: +r[3], h: +r[4] }); }
  const bez = (p0, p1, p2, p3, t) => { const a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, c = 3 * (1 - t) * t * t, d = t ** 3; return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]]; };
  const pathPts = (d) => { const tok = d.trim().split(/\s+/); const pts = []; let i = 0, cur = null; while (i < tok.length) { const c = tok[i++]; if (c === "M" || c === "L") { cur = [+tok[i++], +tok[i++]]; pts.push(cur); } else if (c === "C") { const p1 = [+tok[i++], +tok[i++]], p2 = [+tok[i++], +tok[i++]], p3 = [+tok[i++], +tok[i++]]; for (let k = 1; k <= 40; k++) pts.push(bez(cur, p1, p2, p3, k / 40)); cur = p3; } else throw new Error("path cmd " + c); } return pts; };
  const lines = []; { let r; const rl = /<line class="ln[^"]*" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/g; while ((r = rl.exec(svg))) lines.push({ pts: [[+r[1], +r[2]], [+r[3], +r[4]]], src: r[0] }); const rp = /<path class="ln[^"]*" d="([^"]+)"/g; while ((r = rp.exec(svg))) lines.push({ pts: pathPts(r[1]), src: r[0].slice(0, 60) }); }
  // 관통 검사는 '선분 내부'까지 본다(4판 [보완]: 끝점만 저장한 직선이 상자 한가운데를 지나도 못 잡던 구멍) — 모든 선분을 4px 간격으로 조밀화
  const dense = (pts) => { const out = []; for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]]; const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)); for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); } out.push(pts[pts.length - 1]); return out; };
  for (const L of lines) L.pts = dense(L.pts);
  const inside = (p, r, pad) => p[0] > r.x + pad && p[0] < r.x + r.w - pad && p[1] > r.y + pad && p[1] < r.y + r.h - pad;
  const near = (p, r, tol) => p[0] >= r.x - tol && p[0] <= r.x + r.w + tol && p[1] >= r.y - tol && p[1] <= r.y + r.h + tol;
  const hits = [];
  for (const L of lines) { const ends = [L.pts[0], L.pts[L.pts.length - 1]]; for (const r of rects) { if (ends.some((e) => near(e, r, 4))) continue; const h = L.pts.find((p) => inside(p, r, 2)); if (h) hits.push(L.src + " @" + h.map(Math.round).join(",")); } }
  const cross = (a, b, c, d) => { const cr = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d); return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)); };
  const xs = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) { const A = lines[i].pts, B = lines[j].pts; let found = false; for (let a = 0; a + 1 < A.length && !found; a++) for (let b = 0; b + 1 < B.length; b++) if (cross(A[a], A[a + 1], B[b], B[b + 1])) { found = true; break; } if (found) xs.push(lines[i].src + " × " + lines[j].src); }
  ok(rects.length === 14 && lines.length === 22, "(전제) 상자 14·선 22 추출(작업·감지·꾸러미·정찰AI·영향지도·게시판·게이트·검증·수칙서·정정·일지·교범 + §13-9 프로젝트 지도·기계 후보 목록)");
  ok(hits.length === 0, "선이 출발·도착 외의 상자를 관통하지 않음(선분 내부 표본 포함)" + (hits.length ? " — " + hits.join(" | ") : ""));
  // 검출력 자기 검증(4판 [보완] 반례 재현): 지도→일지 경로의 수직 구간 x=952 를 x=820 으로 바꾸면 ⑤ 수칙서 상자를 관통해야 잡힌다
  { const bad = svg.replace('d="M 840 82 L 840 100 L 952 100 L 952 344 L 764 344"', 'd="M 840 82 L 840 100 L 820 100 L 820 344 L 764 344"'); ok(bad !== svg, "(전제) 반례 SVG 생성");
    const pts = dense(pathPts("M 840 82 L 840 100 L 820 100 L 820 344 L 764 344")); const r5 = rects.find((r) => r.x === 700 && r.y === 116); ok(!!r5 && pts.some((p) => inside(p, r5, 2)), "반례(수직 구간을 상자 안으로)는 관통으로 검출됨 — 시험 검출력"); }
  ok(xs.length === 0, "서로 다른 선이 교차하지 않음" + (xs.length ? " — " + xs.join(" | ") : ""));
}
ok(/사람 개입은 직접 확인·정정/.test(ext) && /are all optional/.test(ext) && /수칙서\(⑤\)는 여러 경로의 후보를 모아 당신의 승인 도장으로만 검증 경계가 됩니다/.test(ext), "한 줄 요약 — 사람 판단은 예외적 선택이고 자동 흐름이 기본 + 수칙서 승인도 선택(한/영 쌍)");
ok(/구현 담당\(모드에 따라 Claude 또는 구현 Codex\)이 코드를 바꾸면 검증 Codex가 검증합니다/.test(ext) && !/구현 Claude가 코드를 바꾸면 Codex가 검증합니다/.test(ext), "검증(2트랙)과의 관계 — 구현 담당은 모드에 따라 Claude 또는 구현 Codex(옛 'Claude 구현' 단정 0)");

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
