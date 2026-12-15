# 5단계: 저장한 고민과 기존 면접 연습 연결

## 데이터 흐름과 보존 범위

- `ProfileEditor`는 `GET /api/users/profile`로 조회한 고민과 `POST /api/users/profile` 성공 응답의 고민을 별도 `savedConcerns` 상태로 관리한다. 편집 중 선택·해제 및 저장 실패는 추천에 반영하지 않는다. DB 저장 후 세션 갱신 실패는 저장된 고민 반영을 막지 않는다.
- `ConcernPractice`는 저장된 고민이 있을 때 기존 `GET /api/records?scope=dashboard`를 조회한다. 신규 API, 분석 요청, 질문 생성, 면접 세션 생성은 없다. 범위는 기존 대시보드와 같은 전체 기록이며, 각 고민에 맞는 데이터가 있는 최신 기록을 선택한다.
- 기존 기록 API는 `getCurrentRecordOwner`와 `getRecordOwnerFilter`로 소유자를 제한한다. 결과 상세도 `_id`와 동일 소유자 필터로 `findOne`하며 미로그인은 로그인 이동, 타인 기록은 `notFound` 처리한다. 이 로직은 수정하지 않았다.
- `PENDING`, `PROCESSING`, `FAILED` 기록은 연결하지 않는다. 완료·부분 완료 또는 분석 상태가 없는 레거시 기록은 실제 저장된 항목이 있을 때만 사용한다. `dashboardAnalysis`의 파생 점수를 저장된 분석으로 취급하지 않는다. 신규 점수를 계산하지 않는다.
- STT는 분석 시작 당시 현재 프로필을 `Transcript.profileSnapshot`에 저장하고, 기존 피드백 생성은 해당 스냅샷의 고민을 문맥으로 사용한다. 공고 기반 질문 생성도 요청 당시 프로필을 문맥으로 사용한다. 고민별 점수 가중치나 우선 분석을 보장하는 구현은 없다. 이 분석 경로와 스냅샷은 변경하지 않았다.

## 실제 연결

| 고민 | 필요한 저장 데이터 | 기존 결과 화면 |
| --- | --- | --- |
| 답변 구조 | `resultAnalysis.competencyScores.structure` 또는 `feedback.metricScores.structure` | `?tab=summary#overview-competencies` |
| 말하기 속도 | `analysis.speakingSpeed.spm > 0` | `?tab=speech` |
| 추임새 | `analysis.fillerWord.status`가 `analyzed` 또는 `text_only` (0회도 유효) | `?tab=speech` |
| 자신감 | 내장 비언어 분석에 결과/프레임 데이터, 또는 말하기 속도 데이터 | `?tab=summary#overview-nonverbal` 또는 `?tab=speech` |
| 내용 | 저장된 specificity 점수, 또는 질문별 피드백 | `?tab=summary#overview-competencies` 또는 `?tab=questions` |

자신감 관련 안내는 전달 방식 참고용이며 자신감 점수를 만들거나 비언어 점수를 자신감 측정값으로 해석하지 않는다. 결과 페이지가 별도 `NonverbalAnalysis` 컬렉션에서만 읽는 데이터는 목록 응답에 없으므로 추천에서 있다고 추정하지 않는다. 필러 분석은 저장된 분석 상태만 연결하며 결과 화면의 원문 기반 대체 분석을 미리 실행하지 않는다.

## 화면과 예외

기존 폼 아래에 얇은 구분선, 고민별 안내, 분석 링크, `/record/live` 시작 페이지 링크를 배치한다. 모바일은 1열이다. 빈 고민은 선택 강제 없이 같은 페이지의 고민 제목으로 스크롤·포커스를 이동한다. 기록 없음, 항목 누락, 조회 실패는 각각 구분한다. 새 링크는 기존 `ProfileLeaveGuard` 범위에 포함된다. 이탈 보호의 기존 브라우저별 제약은 변경하지 않았다.

온보딩의 “선택한 고민을 우선 분석해드려요”는 “선택한 고민을 참고하여 면접 피드백을 제공합니다.”로 변경했다. 프로필 API, DB 스키마, 인증, 기존 분석 결과, 과거 스냅샷, 채용공고 검색·필터는 수정하지 않았다.

## 검증 범위

단위 테스트: `tests/concern-practice.test.js`. 브라우저 검증: 빌드 후 `node scripts/check-concern-practice.mjs`. 이 스크립트는 로컬 생산 서버와 격리된 HTTP 응답을 사용하며 실제 MongoDB·OAuth·AI에 연결하지 않는다. 실제 소유권 검사는 코드로 확인했으며 운영 DB를 사용하는 결과 상세 이동은 별도 확인이 필요하다.

실행 결과: TypeScript, 변경 코드 ESLint, 프로덕션 빌드 통과. 관련 단위 테스트 32개 통과. 전체 테스트 381개 중 380개 통과, `tests/korean-layout.test.js`의 기존 `app/resume/page.tsx` `break-all` 검사 1개 실패(HEAD에도 같은 클래스가 존재하며 이번 단계 수정 대상 아님). 추천 연습·프로필 편집·이탈 보호·계정 표시 브라우저 스크립트 4개 통과. 모바일 390px 화면과 확인창을 점검했다. 새 결과 링크의 목적지는 검증했으나 실제 MongoDB 결과 상세 렌더링과 실제 OAuth 로그인은 실행하지 않았다.
