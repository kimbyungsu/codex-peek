// 화면 개편 정보 보존 — 다섯 화면 글자 대조(docs/UI-REDESIGN-2026-11-07.md §3-4 · §4 묶음 7)
// 묶음 7 때 지금 소스에서 한 번 떠서 고정했다(ui-info.json). 하나라도 사라지면 실패한다. 글자를 일부러 바꾸거나 없애려면
// 이 시험에 이유를 적고 목록을 고친다. 뽑는 규칙은 tests/_ui-info-lib.js 한 곳에만 있다.
// - 마크업: 다섯 화면(검증 설정 · 세션·연결 · 프로젝트 지도 · 검증 통계 · 설정) 구역마다 ${t("한글", "영문")} 짝과 그대로 적힌 한글 —
//   그 화면 안에 그 수만큼 있어야 한다(같은 글자가 두 번이면 두 번 · 사라짐과 다른 화면으로 옮겨 감을 나눠 알림).
// - 화면 코드: 대시보드 화면 스크립트(extension.ts)와 src/ui-*.ts 에 따옴표로 적힌 한글 글자 전부(주석 제외) — T() 로 감쌌든
//   표·삼항식에 그대로 적혔든 같다. 화면을 그리는 코드 어디에 있어도 되고(파일 사이 이동은 정상), 그 수만큼 있어야 한다.
//   바로 뒤 쉼표 하나 건너 오는 한글 없는 글자를 영문 짝으로 함께 고정한다(영문이 식이면 null 로 고정).
// - 처음 판(손으로 고른 코드 구간만)은 구간 밖 글자를 놓쳤다(Codex 1회차 지적 f-5c3a6035) → 화면 코드 전체로 바꾸고,
//   [4]에서 목록의 모든 항목을 하나씩 지워 이 시험이 잡는지 직접 확인한다.
// 호스트가 계산해 보내는 값(숫자·상태·장부에서 읽은 글)은 화면 코드에 적힌 글자가 아니라 여기서 보지 않는다 — 그 칸(id)은
// ui-inventory 가, 값은 각 화면 기능 시험이 본다.
// 목록 고친 이력:
// - 2026-11-08 처음 설정 개편(사용자 승인 시안 A·B): 옛 시작 안내 제목 '시작하기 — 3가지면/4가지면 매 턴 자동 검증' 두 글자를 '처음 설정'으로 바꿈
//   (단계 문구는 그대로 src/ui-onboard.ts 로 옮김 — 사라진 것은 이 두 제목뿐임을 이 시험이 확인). 같이 지도 준비 멈춤 안내·처음 설정의 새 글자를 목록에 넣음(1,579→1,651).
// - 2026-11-08 자동 보강 기다림 감시(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §4-3 · 승인 목업 4번): 통계의 '대기표가 교체됨/queue replaced'를 '대기표 기다림'으로,
//   '그 밖의 정상 사유/other normal reason'을 '그 밖의 사유'로, '실행할 일 없음의 사유/Reasons nothing ran'을 '…(작업 단위)'로 바꿈(기다림을 정상 사유로 세지 않기) —
//   사라진 것은 이 세 짝뿐임을 이 시험이 확인. 같이 기다림 줄·0회인 이유·할 일·실행 단위 사유 줄의 새 글자를 목록에 넣음(1,651→1,673).
// - 2026-11-09 정찰 자동 실행(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §5-5·5-9 · 승인 목업 https://claude.ai/artifact/Dcw9YpjTAHNiCppKuxZySD):
//   정찰 실행 주체가 '자동 지시를 받은 구현 담당'에서 '하네스'로 바뀌어, '직접/자동 지시 실행'·'자동 지시의 1순위 러너'·'자동 지시는 실행을 요구하지 않아요'·
//   열람 전용 안내의 '3트랙 자동 지시를 받은 (구현 Codex|Claude)가'·DeepSeek 키 카드의 '확장·훅 자체는 전송하지 않음' 문장을 '하네스 자동 실행' 문장으로 바꿈 —
//   화면 코드 10짝(그중 '구현 Codex/the implementer Codex' 는 열람 전용 안내에서만 쓰던 조각)·마크업 2짝(검증 설정 '직접/자동 지시 실행 시' · 설정 DeepSeek 키 카드 본문)이 사라짐.
//   같이 정찰 카드의 자동 정찰 다섯 줄·2번 연속 결과 없음 경고·바뀐 문장의 새 글자를 목록에 넣음(1,673→1,702 · 마크업 326 그대로).
// - 2026-11-09 목업 대조(실제 화면 사진 vs 승인 목업 · docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §5 끝 '목업 대조'): 자동 보강 기다림 줄을 제목+설명 줄로
//   나누며 보류 줄의 ' · ⚠ 실행이 1시간 넘게…'·' · 대기표 기다림 중'(시작 시각을 붙이려고 영문 짝이 식으로 바뀜)·' (지도 준비가 새 대기표를 써 주기를 기다려요)'
//   (괄호 없이 설명 줄로)·' · 마지막 반영: '·' · 마지막 작업 끝: '·'(반영 0건)'(설명 줄 머리로 · 적용 건수 추가)과 정찰 카드 '그 뒤 바뀐 것'의 '변경 신호 '·
//   '건(파일 변경·새 커밋·작업트리) — 다음에…'(종류별 건수로)이 바뀜 — 사라진 것은 이 여덟 짝뿐임을 이 시험이 확인. 같이 정찰 실패 사유 설명 10종 ·
//   종류별 건수 · 기다림 설명 줄·지도 준비 다시 돎·원인 줄의 새 글자를 목록에 넣음(1,702→1,724 · 마크업 326 그대로).
// - 2026-11-10 묶음 C(실행 멈춤 감시·쉬는 중 알림·정찰 결과 기준 상태·시간 초과 재시도 — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §8 · 승인 목업
//   https://claude.ai/artifact/RfcmZDzusfFeEtAGxmgreS): 사라진 글자 없음. 멈춤 감시 상자 세 가지·개요 할 일·'쉬는 중 — 알림 보류'·
//   정찰 '받을 때 바뀐 파일'·시간 초과 실패 이유와 안내의 새 글자를 목록에 넣음(1,724→1,748 · 마크업 326 그대로).
// - 2026-11-15 정찰 역할 나누기 2차 묶음 2-가(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §13-7 · 승인 목업 8판 https://claude.ai/artifact/Yc4ik6E8vYHuAjcvZ4z9vt ③):
//   사라진 글자 없음. 정찰 카드 '받은 자료'·'정찰 판정' 두 줄의 새 글자를 원래 목록 순서 뒤에 붙임(1,748→1,774 · 마크업 326 그대로).
// - 2026-11-15 2차 묶음 2-나(§13-9 · 승인 목업 9판 ③): 사라진 글자 없음. 정찰 실패·건너뜀 때 '정찰 판정' 줄(대신 전달 수)의 새 글자를 붙임(1,774→1,783 · 마크업 326 그대로).
// - 2026-11-15 정찰 탭 '가(자리)'(docs/UI-REDESIGN-2026-11-07.md §6 · 승인 목업 https://claude.ai/artifact/UBBVsenJkScCPDAFxz4ppW): 화면 구획에 '정찰'
//   (tab-scout — 프로젝트 지도와 검증 통계 사이)을 더해 여섯 화면. 3트랙 기여 카드 마크업 6짝은 프로젝트 지도 → 정찰 화면으로 옮겨 감(사라짐 아님) ·
//   정찰 탭 머리·꺼짐 안내·흐름 접기 7짝과 검증 설정 '정찰 기록 — 정찰 탭에서 보기' 1짝을 더함(마크업 326→334). 자리가 바뀌어 위치를 말하던
//   화면 코드 5짝을 바꿈 — 확정 교범 설명 '일지(위 목록)…'(두 조각 · '정찰 탭의 관찰 일지'로) · 흐름 그림 도움말 '…아래 관찰 일지 카드의 📕 설명'
//   ('프로젝트 지도 탭 확정층의 📕 설명'으로) · 설정 키 상태 '정찰 카드의 사유 참조'('검증 설정 정찰도 함께 줄의 사유 참조'로) · 지도 담당 요약
//   '탐색 담당 · 의미 보강 · 자동 보강 다시 시도'('의미 보강 · 자동 보강 다시 시도'로 — 정찰 담당은 '정찰도 함께' 줄로 옮김). 사라진 것은 이 다섯
//   짝뿐임을 이 시험이 확인. 같이 정찰 탭 칩·단추·'최근 정찰'·확정층 제목의 새 글자를 넣음(1,783→1,790).
// - 2026-11-16 정찰 탭 '나(이름)'(docs/UI-REDESIGN-2026-11-07.md §6-2 · 승인 목업 1판 3쇄 ⑥ 이름 표): 화면 글의 '탐색 담당(영향지도)'·'탐색 담당' →
//   '정찰 담당', '영향지도(정찰 보고)'·정찰이 내놓은 것을 가리키던 '영향지도'·'(정찰) 지도' → '정찰 결과'(또는 '정찰'), '지도 담당' → '프로젝트 지도 담당',
//   3트랙 기여 '지도가 발견해…'·'다음 지도 자료에…' → '정찰이 발견해…'·'다음 정찰 자료에…', 4단계 그림 '⚡ 영향지도 · 지도 n장' → '⚡ 정찰 · 결과 n장',
//   처음 설정 단추 '지도 담당 ›' 넷 → 정찰 담당 줄로 가는 둘은 '정찰 담당 ›', 지도 칸으로 가는 둘은 '프로젝트 지도 담당 ›'. 프로젝트 지도를 가리키는 '지도'
//   (지도 준비·지도 조각·지도 만들기·개요 '지도' 줄 등)는 그대로. 같은 일을 다른 말로 부르던 '탐색'(정찰 담당 단추 설명 'Codex가 탐색을 맡아요' 등)도
//   '정찰'로('넓게 탐색'=검증 범위·'탐색 게이트'=훅 이름은 그대로). 옛 소스(git HEAD)와 같은 줄을 맞대어 뽑은 옛→새 짝으로 목록 77곳을 제자리에서
//   바꿈(사라짐·새로 생김 0 · 1,790 · 마크업 334 그대로).
// - 2026-11-17 정찰 효과 통계(묶음 E — docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §10-4 · 정찰 탭 목업 1판 3쇄의 '정찰 효과 — 최근 30일' 상자):
//   3트랙 기여 정직 고지의 '검증 지적이 동봉 지도를 짚었는지 대조 … 후속' 문장을 '위 정찰 효과 상자가 세요'로 바꿈(옮겨 간 사실에 맞게 — 사라진 것은 이
//   한 짝뿐 · 제자리 교체). 같이 정찰 효과 상자 제목·카드 다섯·정직 고지 마크업 7짝과 카드 숫자 그리기의 새 글자 29개를 넣음(분모가 0일 때 까닭 다섯 포함 · 마크업 334→341 · 1,790→1,819).
// - 2026-11-17 지도 준비 시작 주체(AUTO-LIVENESS §8-0 C-5 · 묶음 A 목업 '하네스가 지도 준비를 깨웠어요(시각)'): 자동 보강 기다림 설명 줄의
//   '지도 준비가 돌고 있어요(시각 시작)' 의 닫는 괄호를 시작 주체 뒤로 옮김(' 시작)' → ' 시작' 한 짝 제자리 교체) · 누가 깨웠는지 문구 8개를 넣음(1,819→1,827).
// - 2026-11-21 수칙서 칸 구조(docs/RULEBOOK-SEATS-2026-11-21.md 3-6·3-7 · 목업 https://claude.ai/artifact/MPsk52UevJ1RrDwMVwWxFZ · 사용자 지적 '범위 밖·지원 환경 뜻을 알 수 없다'):
//   칸 이름을 공용 이름표(contract-lib RULEBOOK_SEAT_NAMES — 웹뷰 seatName)로 바꿔 옛 칸 이름 문구 14짝이 사라짐('범위 밖'·'지원 환경'·'항상 막을 것' 이름 짝 ·
//   수칙 흐름 '항 (전제·금지·제외' · 계기 '같은 범위 밖 항목으로 지적이' · 통계 칩 '범위 밖이라 메모로 낮춤' · 정리 제안 '제외 칸에 한 줄 추가' · 후보 카드 '어디로' 세 줄) —
//   사라진 것은 이 14짝뿐임을 이 시험이 확인. 같이 칸 옮김 카드·칸 고침 줄·이름표를 쓰는 새 '어디로' 줄의 새 글자를 붙임 — 칸 다시 보기 담당(정리 담당 계열) 이름·계기 안내의 이름표 조각 포함(1,827→1,833 · 마크업 341 그대로).
// - 2026-11-21 적용 범위 상자(사용자 지적: '도우미 모델·키는 전역인데 코덱스 두뇌 설정은 프로젝트별 — 구분이 없다'): 설정 모델 탭 두 제목 옆에
//   '이 프로젝트에만 적용'·'모든 프로젝트 공통' 상자와 그 풀이(마우스를 올리면 보이는 글) 4짝을 넣고, 상자와 같은 뜻을 되풀이하던 도우미 제목 설명의
//   ' — 전역 설정(모든 프로젝트 공통)' 꼬리를 뺌(그 한 짝만 제자리 교체 · Codex 정찰 카드 본문의 '전역 설정(모든 프로젝트 공통)이고…'는 그대로) — 마크업 341→345.
//   검증 2회차 보완(폴더 없는 창)으로 화면 함수 advScope 가 상자 글을 '이 프로젝트에만 적용'/'열린 프로젝트 없음 — …'으로 바꿔 쓰는 새 글자 2짝을 붙임(사라진 글자 없음 · 1,833→1,835).
// - 2026-11-22 수칙서 '제안 대기' 숫자(사용자 지적: 사용자 말 후보가 10건인데 0): 수칙 흐름 카드 제안 칸 '건 승인 대기 — …' 한 짝을 '건 판단 대기 — …'로 바꿈
//   (정리 담당 제안만 세던 수를 후보 상자의 판단 대기 전체로 — 사라진 것은 이 한 짝뿐). 같이 종류별 내역(사용자 말·정리 담당·칸 다시 보기·구현 담당 상신·
//   예전 직접 입력·고친 실수)·'종류: '·정리 담당 상한 줄의 새 글자 9짝을 붙임(1,835→1,844 · 마크업 345 그대로).
// - 2026-12-05 설치 어긋남 안내(사용자 지적: '실행부 맞추기' 안내가 무슨 말인지 판단이 안 된다 · D-2026-12-05-install-truth): 경고 띠의 덮는 단추 글 한 짝
//   '실행부 맞추기(백업 후 갱신)'을 '화면 쪽 것으로 맞추기(지금 파일은 보관)'으로 바꿈(사라진 것은 이 한 짝뿐 — 내부 용어 '실행부'를 걷어냄). 같이 경고 띠 이름표
//   '설치 어긋남 N건'의 새 글자 2짝을 붙임(종전에는 이 경보가 '근거 의심'으로 세어졌다 · 1,844→1,846 · 마크업 345 그대로).
// - 2026-12-15 보관함 전체 보기 · 실시간 검증 횟수 기준(사용자 지적: '열림 208건인데 오래된 25건만 보인다 · 분류별로 볼 공간이 없다' · '카운트가 안 올라간다' — D-2026-12-15-backlog-all-visible ·
//   D-2026-12-15-live-count-basis): 보관함 묶음 제목의 '건(표시 상한 — 전체 N건)' 두 조각과 요약 머리 '건 — 검토 기한 ' 한 짝을 바꿈(숨기지 않고 모두 보이게 되어 '표시 상한' 말이 사라짐 ·
//   맨 앞에 '내가 보류·요청한 것'이 들어와 머리를 나눔 — 사라진 것은 이 세 짝뿐). 같이 분류 단추 · '나머지 N건도 보기' · '원문: ' · 횟수 기준 한 줄의 새 글자 39짝을 붙임(1,846→1,882 · 마크업 345 그대로).
// - 2026-12-15 핵심이 기본 · 권장(사용자 결정: '핵심이 권장, 기본 추천값으로 표시되도록' — D-2026-12-15-core-finish-first): 검증 방식 단추 둘과 그 풀이 네 짝, 단계별 기본 원칙 ①의 이름과 받는 곳,
//   고른 방식 한 줄 설명 둘을 제자리에서 바꿈(사라진 것은 이 12짝뿐 · 마크업 345 · 화면 코드 1,882 그대로).
// - 2026-12-19 터미널 명령을 시키던 두 화면(D-2026-12-19-screens-self-act · 보관함 2ea91ba9ea6ea286 — 사용자는 터미널 명령을 돌릴 수 없다): 정찰 탭 빈 게시판의
//   '생성은 터미널에서: … scope-scout-self.js …' 두 글(조각 6짝) · 같은 화면 플랜 게이트 줄의 '끄기/켜기: node …/scope-gate.js <이 폴더> off|on' 꼬리가 붙은 세 줄(조각 6짝) ·
//   세션·연결 탭 '⚠ 찾은 Codex 세션이 없습니다 — 지금 이 위치를 보고 있어요' 상자(머리 · '세션 폴더: ' · '(있음·비어있음)' · '(폴더 없음)' · '(출처: ' · 'codex 실행파일: ' ·
//   '터미널에서 codex doctor 의 CODEX_HOME 과 … codexBridge.codexPath' 안내 7짝)를 하네스가 하는 일 · 누르면 하네스가 하는 단추('지금 정찰 돌리기' · '다시 찾기') · Claude 대화에 적는 말로
//   바꿈 — 사라진 것은 이 19짝뿐임을 이 시험이 확인. 같이 빈 게시판 다섯 갈래 · 플랜 게이트 세 줄 · 비-git '최근 정찰 턴' 줄 · 세션 상자(찾아본 곳 · 까닭 · 운용 방식별 안내 · 단추 ·
//   맡기는 말) · 대화 파일 없는 연결 줄의 '다시 찾기' · 바이브코딩 추천 글을 모르는 옛 설치본 안내(75a3059 의 '(하네스를 다시 설치하면 보여요)' — 목록에 없던 글을 사용자가 할 수 있는
//   말로)의 새 글자 66짝을 붙임(1,882→1,929 · 마크업 345 그대로).
// - 2026-12-19 끊긴 설치가 남긴 '설치 작업 중' 표시(D-2026-12-19-interrupted-install · 조각 다 — 그 표시가 남아 화면 쪽과 일하는 쪽을 맞추는 일이 멈췄는데 화면은 까닭을 말하지 않았다):
//   사라진 글자 없음. 경고 띠 이름표 '설치 작업 중 표시 남음 N건'의 새 글자 2짝을 붙임(하네스가 10분 넘게 거두지 못한 표시를 '근거 의심'과 따로 셈 · 1,929→1,931 — 같은 날 두 화면 고침 뒤에 붙음 · 마크업 345 그대로).
// - 2026-12-19 묶음 검토(D-2026-12-19-screens-self-act 보완 — 변경 기록 없는 폴더에서 정찰 탭 '최근 정찰' 칸이 '하네스가 돌려요 · 다음 턴에 다시 돌아요'라고 말해 같은 화면의 새 글과 어긋났다):
//   사라진 글자 없음(git 폴더의 종전 글은 그대로). 그 폴더 갈래의 '자동 정찰' 줄 둘 · '그 뒤 바뀐 것' 꼬리 · 칸에 둔 단추가 도는 중일 때의 글 4짝과, 칸에도 생긴 '지금 정찰 돌리기' ·
//   '정찰 시작 중…'의 두 번째 자리 2짝을 붙임(목록은 횟수까지 고정한다 — 한 번만 적혀 있으면 둘 중 하나를 지워도 못 잡는다 · 1,931→1,937 · 마크업 345 그대로).
// - 2026-12-19 구현 검증 1회차(단추로 돌린 정찰이 결과 없이 끝나도 결과가 있는 게시판에는 그 사실이 남지 않고, 다시 누르면 앞선 실패 안내가 사라졌다): 사라진 글자 없음.
//   빈 게시판 '도는 중' 갈래의 앞선 실패 글 2짝 · 변경 기록 없는 폴더의 '결과 없음' 줄 새 조각 5짝 · 그 줄의 이름표 '결과 없음'의 두 번째 자리 1짝을 붙임(1,937→1,945 · 마크업 345 그대로).
// - 2026-12-20 ⑤ 멈춘 자동 보강을 담당이 받을 수 있게 되면 한 번 다시 열기(AUTO-NEED-STATE 4-나 앞부분 · 11-21 승인 시안 '보류 카드 — 지금 다시 시도 · 최후 수단'): 사라진 글자 없음.
//   보류 카드 '다음 자동 계기' 두 짝(받을 수 있음 · 거절 중) · '지금 다시 시도' · 최후 수단 설명 · '최후 수단' 5짝을 붙임. 같이 그동안 목록에 넣지 않았던 앞 커밋들의 새 글자
//   30짝을 붙임 — 12-19 바이브코딩 추천 · 규칙 칸 안내(D-2026-12-19-vibe-rules 후속 — '매 차례 점검표 N줄 = …' 조각들 · '줄' 세 자리 더) · 그 앞의 지도 기록 판독 · git 조회 멈춤 글 ·
//   클로드 토큰 세기 글 · 담당 일시 거절 줄 · '창 다시 불러오기'. 12-19 고침으로 '줄'(영문 짝 없음)이 화면 코드에 네 번이 됐는데 목록은 두 번이라
//   [4]가 그 둘 중 하나를 지워도 못 잡았다 — 목록은 횟수까지 고정해야 한다(1,945→1,980 · 마크업 345 그대로).
// - 2026-12-21 정찰 마지막 단계(D-2026-12-21-scout-last-stage · 화면 글은 사용자 승인): 정찰 결과가 2번 연속 없을 때의 경고(제목 · 개요 할 일)와 빈 게시판의 '다음 턴에 정찰을 다시 돌려요 … 최근 N번은 …' 글이
//   '하네스가 스스로 다시 띄우는 것을 멈췄어요'로 바뀜 — 화면 코드 7짝이 사라지고, '마지막으로 결과를 받은 정찰: '은 영문 짝만 따로 적은 꼴로 바뀜(그 8짝뿐임을 이 시험이 확인). 같이 멈춤 상자의 줄 ·
//   다시 시도 단추와 풀이 · 개요 카드의 둘째 줄 · '자동 정찰' 줄의 새 글자 31짝을 붙임(1,980→2,003 · 마크업 345 그대로).
// - 2026-12-22 새로 설치한 PC 에서 지도가 초안에서 멈추던 일(D-2026-12-22-map-order-ws · 화면 글은 사용자 승인): 사라진 글자 없음. 처음 설정 상자의 '지도 초안은 만들어졌는데 아직 쓰지 못하고 있어요' ·
//   '까닭: ' · 같은 줄 이름표와 단추의 다음 자리 · 지도 탭 한 줄의 ' 까닭: ' 5짝을 붙임(2,003→2,008 · 마크업 345 그대로).
// - 2026-12-22 개요 '검증' 칸을 지시 단위로 · 끝난 실패 카드 · 경보 이름표 한 곳(D-2026-12-22-instruction-end · D-2026-12-22-alert-close-on-success · 승인 시안 2026-11-21
//   https://claude.ai/artifact/ShKzviJ4LKeziU332NNRzb): 사라진 46짝 = 최근 30회 막대의 요약과 회차 줄('최근 N회 · 통과 · 보완 · 보류 · 실패 · 표지 없음' · '지적 없음' · '지적 기록 없음' ·
//   '막는 지적 N건' · '지적 N건' — 최근 30회 막대는 없어졌다. 검증 통계에는 최근 14일의 일별 추이가, 회차마다의 결과는 실시간 검증에 있다) · 경보 띠의 종류 이름표 14종과 '건'(src/alert-kinds.ts 의 표로 옮김 — 그 글과 이름은 tests/alert-kinds.test.js 가 종류마다 본다) ·
//   마감 기록 목록의 옛 문장 3짝(실제와 다르던 말 — '다음 응답은 그 검증이 통과해야 끝나요'를 예약 여부로 나눔 · '첫 검증에서 함께 확인'은 그렇게 하는 장치가 없어 고침). 같이 지금 지시 · 지난 지시 · 카드 ·
//   경고 줄 · 갈래별 확인함의 새 글자 90짝을 붙임(2,008→2,052).
//   구현 검증 1회차 뒤 2052→2058: 상한 전에 끝난 실패 · 보류와 새 말로 넘어간 실패도 카드로 남게 되어 이름표와 글이 붙고, '이 대화의 · 그 대화의 다음 검증이 통과하면 스스로 사라져요'(다른 지시의 통과로 지운다는 말)가 '그 지시의 다음 회차가 통과하면'으로 바뀜
// - 2026-12-23 확인 대기 다시 판정(D-2026-12-23-verdict-retry · 승인된 화면 글): '이전 실행 확인 대기'를 없애고(수를 지금 갈래에서 판정할 수 있는 것 하나로 셈) ' · 확인 대기 '와 '판단할 수 없어 넣지 않음'
//   2짝을 붙임(2,058→2,059). 구현 검증 1회차 뒤 →2,058: 확인 대기 수와 다른 갈래 안내를 승인된 대로 한 줄로 붙이면서 완료 줄의 '건 · 확인 대기 '가 ' · 확인 대기 ' 하나로 합쳐짐. 다른 갈래 안내 · 진행 · 결과 글은 bridge/enrich-calls.js 가 만들고 tests/enrich-park-view.test.js 가 본다.
// - 2026-12-24 두 묶음을 함께 맞춤(2058→2095): ① 끊긴 제안 정리(0b2387e) 때 '지도 변경이 중간에 멈춘 흔적이 있어 …' 한 짝이 까닭을 말하는 새 글로 바뀌고 멈춘 까닭 글 스물두 짝이 붙었는데,
//   그때 이 목록을 맞추지 않아 시험이 실패로 남아 있었다. ② 겹치는 옛 수칙 함께 정리(D-2026-12-23-overlap-tidy): 사라진 글자 없음 · 제안 카드의 겹침 안내와 '함께 정리' 선택 글 열여섯 짝이 붙음
const fs = require("fs");
const path = require("path");
const L = require("./_ui-info-lib.js");

const ROOT = path.join(__dirname, "..");
const norm = (s) => s.replace(/\r\n?/g, "\n");
const src = norm(fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8"));
const fixed = JSON.parse(fs.readFileSync(path.join(__dirname, "ui-info.json"), "utf8"));

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };
const count = (s, m) => s.split(m).length - 1;
const show = (arr) => arr.slice(0, 5).map((x) => `「${x.pair[0].slice(0, 40)}」${x.pair[1] === null ? "" : "/「" + x.pair[1].slice(0, 30) + "」"}${x.need > 1 ? ` ${x.have}/${x.need}회` : ""}`).join(", ");

// 화면 구역 · 화면 코드 원본(시험 [4]가 하나씩 지운 사본으로 다시 부른다)
function regionsOf(s) {
  const out = {};
  for (const [k, name, a, b] of L.SCREENS) {
    const i = s.indexOf(a), j = i < 0 ? -1 : s.indexOf(b, i + a.length);
    out[k] = { name, found: count(s, a) === 1 && j > i, i, text: j > i ? s.slice(i, j) : "" };
  }
  return out;
}
function codeSources(s) {
  const a = s.indexOf(L.SCRIPT_FROM), b = a < 0 ? -1 : s.indexOf(L.SCRIPT_TO, a);
  const out = [{ name: "src/extension.ts(대시보드 스크립트)", found: count(s, L.SCRIPT_FROM) === 1 && b > a, text: b > a ? s.slice(a, b) : "" }];
  for (const f of fs.readdirSync(path.join(ROOT, "src")).filter((f) => /^ui-.*\.ts$/.test(f)).sort()) out.push({ name: "src/" + f, found: true, text: norm(fs.readFileSync(path.join(ROOT, "src", f), "utf8")) });
  return out;
}

console.log("[1] 화면 마크업 — 글자가 제 화면에 그 수만큼 남아 있다");
const R = regionsOf(src);
const now = {};
for (const [k, v] of Object.entries(fixed.markup)) {
  ok(R[k] && R[k].found, `${v.name}: 화면 구역을 찾음(${v.from} ~ ${v.to})`);
  now[k] = R[k] ? L.markupTexts(R[k].text).map((x) => x.pair) : [];
}
for (const [k, v] of Object.entries(fixed.markup)) {
  const lost = L.shortfall(v.texts, now[k]);
  const moved = lost.filter((x) => Object.entries(now).some(([k2, r]) => k2 !== k && r.some((p) => L.key(p) === L.key(x.pair))));
  const gone = lost.filter((x) => !moved.includes(x));
  ok(lost.length === 0, `${v.name} ${v.texts.length}개 유지${gone.length ? " — 사라짐 " + gone.length + ": " + show(gone) : ""}${moved.length ? " — 다른 화면으로 옮겨 감 " + moved.length + ": " + show(moved) : ""}`);
}

console.log("[2] 화면 코드 — 화면을 그리는 코드에 적힌 한글 글자가 그 수만큼 남아 있다");
const SRCS = codeSources(src);
ok(SRCS[0].found, `대시보드 스크립트 구간을 찾음(${L.SCRIPT_FROM} ~ ${L.SCRIPT_TO})`);
const codeNow = SRCS.flatMap((s) => L.codeTexts(s.text).map((x) => x.pair));
{
  const lost = L.shortfall(fixed.code.texts, codeNow);
  ok(lost.length === 0, `화면 코드 ${fixed.code.texts.length}개 유지${lost.length ? " — 사라짐 " + lost.length + ": " + show(lost) : ""}`);
  // 새로 생긴 글자는 실패가 아니다(목록에 없을 뿐) — 고정하려면 목록을 다시 뜬다
  const extra = L.shortfall(codeNow, fixed.code.texts).length;
  console.log(`     (참고: 목록에 아직 없는 새 글자 ${extra}종 — 실패 아님)`);
}

console.log("[3] 목록 자체가 망가지지 않았다");
{
  const markupAll = Object.values(fixed.markup).flatMap((v) => v.texts);
  ok(markupAll.length === 345, `마크업 목록은 345개(지금 ${markupAll.length})`);
  ok(fixed.code.texts.length === 2095, `화면 코드 목록은 2095개(지금 ${fixed.code.texts.length})`); // 2026-12-19 1882→1929→1931→1937→1945: 터미널 명령을 시키던 두 화면을 고쳐 19짝이 사라지고 66짝이 붙음 · 끊긴 설치 경고 띠 이름표 2짝이 붙음 · 묶음 검토로 '최근 정찰' 칸의 변경 기록 없는 폴더 글 6짝이 붙음 · 구현 검증 1회차로 단추 정찰의 결과 없음 글 8짝이 붙음(머리 이력 참조)
  ok(Object.keys(fixed.markup).join(",") === L.SCREENS.map((x) => x[0]).join(","), "여섯 화면 모두 목록에 있음(정찰 탭 포함)");
  ok([...markupAll, ...fixed.code.texts].every((p) => Array.isArray(p) && p.length === 2 && L.HANGUL.test(p[0]) && (p[1] === null || typeof p[1] === "string")), "항목 모양이 [한글, 영문|null]");
  const en = [...markupAll, ...fixed.code.texts].filter((p) => p[1] !== null).length;
  ok(en >= 1500, `영문 짝까지 고정한 항목 ${en}개(1500개 이상)`);
  // Codex 1회차 반례 — 손으로 고른 구간 밖에 있어 처음 판이 놓친 화면 글자(세션 설명 줄 · 운용 방식별 두뇌 설정 제목)
  const has = (ko) => fixed.code.texts.some((p) => p[0] === ko && p[1] !== null);
  ok(has("검증 세션 선택 → ") && has("검증 코덱스 두뇌 설정"), "처음 판이 놓친 반례 두 글자가 영문 짝과 함께 목록에 있음");
}

console.log("[4] 목록의 모든 항목은 지우면 이 시험이 잡는다(메모리 사본에서 하나씩 지워 봄)");
{
  // 마크업 — 그 화면 구역에서 그 글자 하나를 지운 사본으로 [1] 대조를 다시
  let mTried = 0, mCaught = 0; const mMiss = [];
  for (const [k, v] of Object.entries(fixed.markup)) {
    const reg = R[k].text, items = L.markupTexts(reg);
    const seen = new Set();
    for (const p of v.texts) {
      const kk = L.key(p); if (seen.has(kk)) continue; seen.add(kk);
      const it = items.find((x) => L.key(x.pair) === kk);
      if (!it) continue; // [1]이 이미 실패로 알림
      let cut;
      if (!it.raw) { const q = reg.indexOf('"', it.start) + 1; cut = reg.slice(0, q) + reg.slice(q + p[0].length); }
      else cut = reg.slice(0, it.start) + " ".repeat(p[0].length) + reg.slice(it.start + p[0].length);
      mTried++;
      if (L.shortfall(v.texts, L.markupTexts(cut).map((x) => x.pair)).some((x) => L.key(x.pair) === kk)) mCaught++; else mMiss.push(p[0]);
    }
  }
  ok(mTried > 300 && mCaught === mTried, `마크업 ${mTried}종을 하나씩 지움 — ${mCaught}종 잡음${mMiss.length ? " · 놓침: " + mMiss.slice(0, 3).join(" | ") : ""}`);
  // 화면 코드 — 그 글자가 처음 나오는 자리 하나를 빈 글자로 바꾼 사본으로 [2] 대조를 다시(그 원본만 다시 뽑음)
  const per = SRCS.map((s) => ({ s, items: L.codeTexts(s.text) }));
  const base = per.map((x) => x.items.map((y) => y.pair));
  let cTried = 0, cCaught = 0; const cMiss = [];
  const seen = new Set();
  for (const p of fixed.code.texts) {
    const kk = L.key(p); if (seen.has(kk)) continue; seen.add(kk);
    const si = per.findIndex((x) => x.items.some((y) => L.key(y.pair) === kk));
    if (si < 0) continue; // [2]가 이미 실패로 알림
    const it = per[si].items.find((y) => L.key(y.pair) === kk), t = per[si].s.text;
    const cut = t.slice(0, it.start + 1) + t.slice(it.start + 1 + p[0].length);
    const all = base.map((b, j) => (j === si ? L.codeTexts(cut).map((y) => y.pair) : b)).flat();
    cTried++;
    if (L.shortfall(fixed.code.texts, all).some((x) => L.key(x.pair) === kk)) cCaught++; else cMiss.push(p[0]);
  }
  ok(cTried > 1000 && cCaught === cTried, `화면 코드 ${cTried}종을 하나씩 지움 — ${cCaught}종 잡음${cMiss.length ? " · 놓침: " + cMiss.slice(0, 3).join(" | ") : ""}`);
  // 같은 글자가 여러 번 나오면 하나만 지워도 잡는다(설정 탭 버튼과 탭 제목의 '대기시간'처럼)
  const dup = Object.entries(fixed.markup).map(([k, v]) => [k, v.texts.find((p, i) => v.texts.findIndex((q) => L.key(q) === L.key(p)) !== i)]).find(([, p]) => p);
  if (dup) {
    const [k, p] = dup, reg = R[k].text, it = L.markupTexts(reg).find((x) => L.key(x.pair) === L.key(p) && !x.raw);
    const q = reg.indexOf('"', it.start) + 1, cut = reg.slice(0, q) + reg.slice(q + p[0].length);
    ok(L.shortfall(fixed.markup[k].texts, L.markupTexts(cut).map((x) => x.pair)).some((x) => L.key(x.pair) === L.key(p)), `두 번 나오는 글자 「${p[0]}」 하나만 지워도 잡음`);
  } else ok(false, "두 번 나오는 마크업 글자를 찾음");
  // 마크업을 HTML 주석으로 막아 지우는 편집도 잡는다(Codex 2회차 반례: 검증 통계 제목을 <!-- --> 로) — 다섯 화면마다 첫 t() 를 막아 봄
  const commented = Object.entries(fixed.markup).map(([k, v]) => {
    const reg = R[k].text, it = L.markupTexts(reg).find((x) => !x.raw);
    const e = reg.indexOf("}", it.start) + 1;
    const cut = reg.slice(0, it.start) + "<!-- " + reg.slice(it.start, e) + " -->" + reg.slice(e);
    return L.shortfall(v.texts, L.markupTexts(cut).map((x) => x.pair)).some((x) => L.key(x.pair) === L.key(it.pair)) ? null : v.name;
  });
  ok(commented.every((x) => x === null), `다섯 화면 모두 첫 글자를 HTML 주석으로 막으면 잡음${commented.some(Boolean) ? " — 놓침: " + commented.filter(Boolean).join(", ") : ""}`);
}

console.log("[5] 뽑기 규칙이 실제로 그렇게 읽는다(작은 표본)");
{
  const c = L.codeTexts('x = T("가나", "AB"); /* "주석" */ // "줄주석 다"\n y = ["라마", "CD"]; z = a / b + "바사" + c / d; r = /"아"/g; w = \'자차\'; v = `카타 ${q}`; u = "/* 하 */ CSS";');
  const ks = c.map((x) => x.pair[0]);
  ok(ks.join("|") === "가나|라마|바사|자차|카타 ${q}", "주석은 빼고 따옴표 셋은 모두 읽으며 나눗셈과 정규식을 헷갈리지 않음 — " + ks.join("|"));
  ok(c[0].pair[1] === "AB" && c[1].pair[1] === "CD" && c[2].pair[1] === null, "쉼표 하나 건너 한글 없는 글자 = 영문 짝 · 아니면 null");
  ok(L.codeTexts('s = "/* 설명 */ .a{color:red}";').length === 0, "글자 안 CSS 주석의 한글은 화면 글자가 아님");
  const m = L.markupTexts('<div>${t("가", "A")} 그대로 적은 글 <!-- 주석 글 --><b title="${t("나", "B")}">${x}</b></div>').map((x) => x.pair[0]);
  ok(m.join("|") === "가|나|그대로 적은 글", "마크업: t() 짝과 그대로 적은 한글 · HTML 주석 제외 — " + m.join("|"));
  ok(L.shortfall([["가", "A"], ["가", "A"]], [["가", "A"]]).length === 1 && L.shortfall([["가", null]], [["가", "A"]]).length === 1, "같은 글자는 수까지 · 영문이 식이었던 것이 바뀌면 잡음");
  // Codex 2회차 반례 — 뒤붙이 증감 뒤 나눗셈 · 조건 괄호 뒤 정규식 · 주석으로 막은 t()
  const k2 = (s) => L.codeTexts(s).map((x) => x.pair[0]).join("|");
  ok(k2('let n=4; const ratio=n++ / 2; const label="진행 상태";') === "진행 상태", "n++ / 2 는 나눗셈 — 뒤 글자를 놓치지 않음");
  ok(k2('if (ready) /"가짜 글자"/.test(input); x = "진짜";') === "진짜" && k2('while (f(a)) /"가짜"/.test(z); y = (p) / 2 + "나";') === "나", "if·while 조건 괄호 뒤 / 는 정규식, 그냥 괄호 뒤 / 는 나눗셈");
  ok(L.markupTexts('<!-- <h1>${t("가", "A")}</h1> -->${t("나", "B")}').map((x) => x.pair[0]).join("|") === "나", "HTML 주석으로 막은 t() 는 글자가 아님");
}

console.log("[6] 독립 대조 — 뽑기와 다른 방법(줄 단위)으로 실제 화면 코드를 다시 읽어 뽑기가 빠뜨린 글자가 없는지");
{
  // 뽑기(_ui-info-lib.js)가 어긋나면(나눗셈·정규식 오판 등) 그 뒤 글자가 통째로 안 뽑힌다 — 목록 순회([4])로는 못 찾으므로
  // 줄마다 '주석 밖에 한글이 있는데 그 줄에 걸친 뽑힌 글자가 없음'을 센다. 이 읽기는 따옴표·주석만 아는 단순 읽기라 뽑기와 독립이다.
  // 줄 안 정규식에 적힌 한글(/[가-힣]/ 같은 것)은 화면 글자가 아니라 뽑기가 안 뽑는 게 맞다 — 그런 줄은 정규식 모양으로 따로 센다.
  // got = 뽑기 결과([{start, end}] — 한글 글자만). 기본은 지금 뽑기 규칙
  function extracted(code) { const lit = L.literals(code); return L.codeTexts(code).map((g) => lit.find((y) => y.start === g.start)); }
  function orphanLines(code, got = extracted(code)) {
    const lineOf = (pos) => code.slice(0, pos).split("\n").length;
    const covered = new Set(), perLine = new Map();
    for (const x of got) {
      for (let a = lineOf(x.start), b = lineOf(x.end - 1); a <= b; a++) covered.add(a);
      perLine.set(lineOf(x.start), (perLine.get(lineOf(x.start)) || 0) + 1);
    }
    const vis = (t) => L.HANGUL.test(t.replace(/\/\*[\s\S]*?\*\//g, ""));
    const lines = code.split("\n"), miss = [];
    let inBlock = false;
    lines.forEach((ln, idx) => {
      let keep = "", j = 0, quoted = 0; // quoted = 이 줄에서 독립 읽기가 센 한글 따옴표 글자 수
      while (j < ln.length) {
        if (inBlock) { const e = ln.indexOf("*/", j); if (e < 0) { j = ln.length; break; } inBlock = false; j = e + 2; continue; }
        const ch = ln[j];
        if (ch === '"' || ch === "'") { let k = j + 1; while (k < ln.length && ln[k] !== ch) { if (ln[k] === "\\") k++; k++; } if (vis(ln.slice(j + 1, k))) quoted++; keep += ln.slice(j, k + 1); j = k + 1; continue; }
        if (ln.startsWith("/*", j)) { inBlock = true; j += 2; continue; }
        if (ln.startsWith("//", j)) break;
        keep += ch; j++;
      }
      const got1 = perLine.get(idx + 1) || 0, text = ln.trim().slice(0, 70);
      // ① 이 줄 따옴표 한글 글자를 뽑기가 그보다 적게 뽑음(같은 줄에 다른 글자가 뽑혔어도 잡음) — 뽑기가 더 뽑는 쪽(글자틀 · 정규식 내용)은 잃는 게 아니라 셈 안 함
      if (quoted > got1) miss.push({ line: idx + 1, regexOnly: false, text: `${text} (따옴표 한글 ${quoted} · 뽑힘 ${got1})` });
      // ② 따옴표 밖 한글이 있는데 이 줄에 걸친 뽑힌 글자가 없음 — 정규식 안 한글만 있는 줄은 따로 셈
      else if (L.HANGUL.test(keep) && !covered.has(idx + 1)) miss.push({ line: idx + 1, regexOnly: /\/[^/\n]*[가-힣][^/\n]*\/[gimsuy]*/.test(keep) && !/"[^"]*[가-힣]/.test(keep), text });
    });
    return miss;
  }
  let total = 0; const bad = [], skipped = [];
  for (const s of SRCS) {
    const m = orphanLines(s.text);
    total += m.length;
    for (const x of m) (x.regexOnly ? skipped : bad).push(`${s.name}:${x.line} ${x.text}`);
  }
  for (const x of skipped) console.log("     (정규식 안 한글만 있어 제외: " + x + ")");
  ok(bad.length === 0, `줄마다 따옴표 한글 글자보다 적게 뽑힌 줄 0개 · 따옴표 밖 한글이 있는데 뽑힌 글자가 없는 줄 0개(정규식 안 한글만 있는 줄 ${total - bad.length}개는 제외)${bad.length ? " — " + bad.slice(0, 3).join(" | ") : ""}`);
  // 이 대조가 실제로 잡는지 — 뽑기가 어떤 이유로든 글자 하나를 빠뜨린 결과를 넣으면 그 줄을 잡아야 한다
  const probe = 'a = 1;\nconst r = n++ / 2; const label = "진행 상태";\n// "주석 글"\nb = "둘째";';
  ok(orphanLines(probe).length === 0, "지금 뽑기 규칙으로는 표본에 빠진 줄이 없음(n++ / 2 뒤 글자 포함 · 주석 줄은 셈 안 함)");
  const dropped = orphanLines(probe, extracted(probe).filter((x) => !probe.slice(x.start, x.end).includes("진행")));
  ok(dropped.length === 1 && dropped[0].line === 2, "뽑기가 글자 하나를 빠뜨리면 독립 대조가 그 줄(2번째)을 잡음");
  const two = 'x = 1;\ny = T("첫째 글", "first") + T("둘째 글", "second");\n';
  const dropped2 = orphanLines(two, extracted(two).filter((x) => !two.slice(x.start, x.end).includes("둘째")));
  ok(orphanLines(two).length === 0 && dropped2.length === 1 && dropped2[0].line === 2, "같은 줄의 다른 글자가 뽑혔어도 하나를 빠뜨리면 잡음(줄마다 수 대조)");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
