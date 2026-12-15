# RE:VIEW 7단계 통합 검증 보고

## 범위와 검증 경계

운영 DB와 실제 사용자 데이터를 변경하지 않았다. 신규 계정 관리 기능, 인증 공급자·동의 범위·계정 연결 정책, MongoDB 스키마, 점수·STT·GPT 분석 로직, S3 설정 및 공고 수집 구조는 변경하지 않았다. API·인증 콜백의 통합 테스트는 메모리 저장소를 사용하고, 브라우저 검증은 로컬 프로덕션 서버·서명한 테스트 쿠키·격리된 HTTP 응답을 사용한다. 실제 공급자 로그인을 통과했다고 해석하면 안 된다.

## 계정별 구현 현황

| 계정 | 최초 인증과 계정 생성 | 화면 이름·이메일 | 이미지 |
| --- | --- | --- | --- |
| 이메일 | 회원가입 API, bcrypt 검증을 사용하는 Credentials 로그인 | DB/세션 이름과 실제 이메일 | 기존 이미지가 있으면 사용, 없으면 기본 아바타 |
| Google | 환경변수 설정 시 OAuth 공급자 활성화, 공급자 계정 ID에 연결 | 세션 이름과 실제 이메일 | 공급자 제공 이미지가 저장된 경우 사용 |
| Kakao | 환경변수 설정 시 OIDC 공급자 활성화, 공급자 ID 기반 내부 계정 키 | 세션 이름, 기본 이름 또는 카카오 계정 표시; 내부 주소 숨김 | 현재 동의 범위에서 실제 반환된 이미지가 있을 때 사용 |
| Naver | 환경변수 설정 시 OAuth 공급자 활성화, 공급자 ID 기반 내부 계정 키 | 세션 이름/name·nickname, 기본 이름 또는 네이버 계정 표시; 내부 주소 숨김 | 실제 반환된 profile_image가 있을 때 사용 |

관련 코드: `app/api/auth/[...nextauth]/route.ts`의 `authorize`, `callbacks.signIn/jwt/session`; `app/api/auth/signup/route.ts`; `lib/auth/social-login-policy.ts`; `lib/auth/social-profile.ts`; `lib/auth/internal-account-email.ts`; `app/components/UserAvatar.tsx`.

네 유형 모두 신규 계정은 약관·온보딩을 거치고, 완료 사용자는 기존 상태를 복원한다. 공급자가 미제공한 이름·사진으로 기존 DB 값을 지우지 않는 정책과 이메일 충돌 시 자동 연결하지 않는 정책을 유지했다. 실제 OAuth 리디렉션, 공급자 동의, 운영 쿠키·도메인 정책은 미검증이다.

실제 제공되는 계정 관리 UI는 공통 계정 메뉴의 로그아웃이다. 계정 이름·이메일·사진은 읽기 전용이며 ‘준비 정보 수정’은 준비 설정으로 스크롤·포커스를 이동한다. 비밀번호 변경·재설정, 이메일 변경, 사진 업로드, 계정 탈퇴, 소셜 계정 연결 관리 기능은 확인되지 않았으며 새로 구현하지 않았다. 마이페이지 저장 대상은 면접 준비 프로필이다.

## 프로필과 온보딩 통합

추가한 `tests/account-lifecycle-integration.test.js`는 네 계정 유형마다 실제 회원가입/인증 콜백, 약관 API, 프로필 API를 메모리 어댑터로 연결한다. 최초 로그인 → 약관 → 온보딩 저장 → 세션 갱신 → 일부 수정 → GET 복원 → 재로그인을 실행하고 다음 값을 검증했다.

- `profile.job`, `jobDetail`, `level`, `educationLevel`, `graduationStatus`, `major`, `concerns`, `targetCompany`
- `onboardingCompleted`, 약관 상태 및 동일 계정 유지
- 고민 0개 저장 후 고민 추가, 전공 수정 시 나머지 값 보존

기존 API 테스트와 브라우저 스크립트는 직군·세부 직무 검증, 레거시 값 유지, 학업 정보 변경·복원, 실패 시 초안 보존, 중복 제출 방지, DB 저장과 세션 갱신 실패의 구분도 검증한다. 기존 프로필 API는 편집 요청에도 직군·레벨을 포함하는 계약을 유지한다. 마이페이지도 이 계약대로 요청하며 필드를 임의로 삭제하지 않는다.

온보딩 제품 코드는 수정하지 않았다. `check-profile-onboarding.mjs`가 과거 3단계 화면의 저장 버튼을 학업 정보 단계에서 찾고 있어 타임아웃이 발생했다. 현재 4단계 흐름에 맞춰 학업 정보의 ‘다음’ 검증 및 마지막 고민 단계의 선택 없이 저장 가능 검증을 추가했다. 제품 오류와 테스트 스크립트의 오래된 가정을 구분했다.

## 이탈 보호

`ProfileLeaveGuard`는 저장 기준값과 현재 초안을 비교한 dirty 상태를 사용한다. 내부 링크 취소·승인, 값 복원, 저장 성공·실패, 세션 갱신 실패, 저장 중 제한, 새로고침 경고, 모바일 확인창과 포커스, 실제 같은 문서 히스토리 이동 및 히스토리 길이를 검증한다. 이 단계에서 보호 코드를 변경하지 않았다.

제약도 유지된다. Navigation API를 지원하고 이동을 취소할 수 있는 경우에만 같은 문서 뒤로/앞으로 이동을 커스텀 확인으로 보호한다. 취소 불가능한 이동·미지원 브라우저, 링크를 거치지 않는 임의 라우터 호출·인증 이동·로그아웃은 커스텀 보호를 보장하지 않는다. 문서 이탈은 `beforeunload`에 맡기며 브라우저 문구·사용자 상호작용·모바일 강제 종료 정책에 영향을 받는다. 실제 탭 닫기·OS 종료·Safari·Firefox는 실행하지 않았다.

## 맞춤 연습과 결과 소유권

추천은 마지막으로 저장된 고민을 사용한다. 임시 수정은 반영하지 않고 저장 실패 시 기존 추천을 유지하며 DB 저장 성공·세션 갱신 실패 시 저장 성공분은 반영한다. 관련 데이터가 있는 최신 완료·부분 완료/유효 레거시 기록을 선택한다.

- 구조 → 저장된 structure 역량과 `summary#overview-competencies`
- 속도·추임새 → 실제 말하기 속도/필러 상태와 `speech`
- 내용 → 저장된 specificity 또는 질문별 피드백과 `summary`/`questions`
- 자신감 → 내장 비언어 데이터 또는 말하기 지표를 참고하며 자신감 점수를 만들지 않음

저장된 데이터가 없거나 해당 항목이 없으면 링크나 점수를 꾸며내지 않는다. 별도 비언어 컬렉션에만 있고 목록에 없는 값은 추천에서 추정하지 않는다.

추가한 `tests/record-owner-integration.test.js`는 실제 `getCurrentRecordOwner/getRecordOwnerFilter`와 목록·상세·통계 API 및 결과 서버 컴포넌트를 연결해 동일 사용자 접근, 타 사용자 404, 미로그인 401/로그인 이동, 익명 기록 제외, 기존 이메일 소유자 별칭을 검증한다. 실제 Mongoose 스키마를 사용하되 DB 실행은 메모리 어댑터다. 결과 서버 컴포넌트의 총평·질문별 답변·말하기 습관 마크업도 렌더링했다. 일부 표시용 하위 컴포넌트는 스텁이므로 운영 결과 화면의 전체 브라우저 렌더링 검증은 아니다. 모든 조회 전후에 원본 점수·스냅샷 불변을 확인했다.

추가 발견·수정: 상세 API에는 ID 검증이 있었으나 결과 페이지에는 없어, 유효하지 않은 `_id`가 Mongoose `CastError`를 일으켰다. 실제 스키마의 오프라인 캐스팅과 서버 컴포넌트 테스트로 재현했다. 기존 `isValidObjectId`를 재사용해 인증 확인 뒤, DB 연결·조회 전에 `notFound()` 처리한다. 계정 정책·소유권 필터·정상 ID 동작은 변경하지 않았다.

## 채용공고 연계

명시적 버튼 클릭 때 최신 프로필을 조회하며 검색어·다른 조건·표시 개수를 유지하고 페이지를 초기화한다. URL 복원, 뒤로/앞으로, 수동 변경·해제·초기화, 조회 실패·재시도·조회 중 수정, 미로그인 탐색, 공고·이력서 전달과 생성 실패를 격리된 응답으로 검증한다. 질문 생성은 필터 대신 기존 DB 프로필을 사용한다.

실제 검색은 원문의 분류 문자열 검색이다. 새 테스트는 같은 백엔드 프로필에 대해 ‘백엔드 개발’은 일치하고 ‘Backend Engineering’과 분류 누락은 일치하지 않음을 확인한다. 프로필 적용을 해제하면 해당 영문 공고도 전체 탐색 가능하다. 이는 테스트 데이터 검증이며 실제 외부 공고 분포를 조사한 결과가 아니다.

후속 개선안은 표기별 분포를 조사한 뒤 한글·영문 동의어와 분류 미지정 공고를 명시적으로 다루는 검색 정책을 정하는 것이다. 이번 단계에서는 필터 매핑이나 공고 수집 구조를 변경하지 않았다.

## 점수 집계 정책

두 화면은 같은 인증된 사용자 소유권 필터와 저장된 종합 점수를 사용한다. 점수 산식·가중치·피드백은 변경하지 않았다.

| 화면 | 범위 | 평균 |
| --- | --- | --- |
| 대시보드 | 생성일 내림차순 최근 5개 기록을 먼저 선택 | 그 안의 유효 저장 점수만 Math.round 평균 |
| 마이페이지 | 전체 기록 | 유효 저장 점수만 Math.round 평균 |

`PENDING`, `PROCESSING`, `FAILED`, 점수 결측·유효 범위 밖 값은 제외한다. 정식 `resultAnalysis.overallScore=0`은 유효 점수로 포함하고, 레거시 `feedback.scoreBreakdown.overallScore=0`은 기존 정책상 결측용 0으로 제외한다. 레거시 유효 종합 점수는 기존 폴백으로 사용하며 읽는 중 점수를 새로 산정하지 않는다.

격리된 공통 API 테스트에서 최신 순 `[대기90, 완료0, 진행90, 실패90, 부분완료65, 완료100]`은 대시보드 최근 5개 중 2개 유효 점수로 평균 33점, 마이페이지 전체 3개 유효 점수로 평균 55점이다. 두 값이 다른 것이 정상이다. 대시보드의 ‘최근 N개 기록 중 저장 점수 M회 기준’, 마이페이지의 전체 유효 점수 및 최근 5개와 범위가 다르다는 문구를 확인했다. 총 연습 횟수는 분석 완료 수가 아닌 전체 기록 수다.

## 이력서 break-all 재현과 수정

수정 전 전체 테스트: 385개 중 384개 통과. 실패는 `tests/korean-layout.test.js:53`의 `long file names use a scoped emergency-wrap rule`이다. 기대 조건은 `break-all` 미사용, 국소적인 `[overflow-wrap:anywhere]`, 축소 가능한 `min-w-0`다. 이전 HEAD에도 같은 코드가 존재했다.

수정 전 브라우저에서 선택한 긴 한글·영문 파일명과 삭제 안내문이 4개 너비에서 모두 `word-break: break-all; overflow-wrap: break-word`로 렌더링됨을 확인했다. 가로 넘침 자체는 없었다. 문제는 글자 단위 강제 줄바꿈이 전역 한글 `keep-all` 정책을 덮어쓰는 가독성 불일치다. 테스트가 기대하는 정책은 유효하므로 테스트를 삭제·skip·완화하지 않았다.

`app/resume/page.tsx`의 두 위치만 `[overflow-wrap:anywhere]`로 교체했다. 전역 `keep-all`을 유지하면서 한 줄보다 긴 파일명만 필요한 경우 끊는다. 수정 후 4개 너비에서 실제 계산 스타일 `keep-all / anywhere`, 파일명·안내문 폭, 확인창 버튼 접근성을 검증했다. 업로드·삭제·본문 내용 처리 코드는 변경하지 않았으며 점검 중 실제 이력서 업로드나 삭제를 수행하지 않았다.

## 보안 점검 범위

- 프로필 API는 세션의 유효한 사용자 ID를 기준으로 조회·수정하며 임의 사용자 ID를 요청 본문에서 받지 않는다.
- 실제 소유권 helper를 사용하는 결과 API·서버 페이지에서 사용자 간 접근 차단을 테스트했다.
- 서명됐더라도 만료된 JWT 쿠키는 보호 페이지에 접근할 수 없음을 추가 테스트했다.
- 내부 주소 숨김, 잘못된 이미지 대체, 계정 표시·아바타 일치를 기존 테스트·브라우저 스크립트로 검증한다.
- 인증 진단 코드·테스트에서 OAuth code/state/쿠키 값 대신 존재 여부만 기록하며, 비밀번호·secret·token 직접 로깅 패턴은 점검한 인증 경로에서 발견하지 않았다. 운영 로그 전체에 대한 보안 인증이나 침투 테스트를 수행한 것은 아니다.
- 계정 정책·데이터 구조 변경이 필요한 보안 문제는 이번 검증 범위에서 재현되지 않았다.

## 운영 확인과 후속 계정 기능

운영에서는 네 계정의 실제 최초 가입·동의·재로그인, OAuth 공급자 설정·콜백 도메인·이미지 권한, 쿠키와 만료·로그아웃, DB 영속성 및 실제 결과·미디어 조회, 외부 채용 API의 영문·누락 분류 분포, 실제 AI 생성·STT·S3 업로드를 별도로 확인해야 한다. Safari·Firefox 및 모바일 OS 강제 종료도 남아 있다.

후속 계정 관리 기능 후보는 이메일 계정의 비밀번호 재설정·변경, 검증을 수반하는 연락 이메일 변경, 계정 삭제와 데이터 처리 안내, 소셜 계정 연결·해제 정책, 이름·사진 편집이다. 모두 별도 요구사항·보안 정책을 정한 뒤 진행할 항목이며 이번에는 구현하지 않았다.

## 최종 실행 결과

| 검사 | 결과 |
| --- | --- |
| 수정 전 전체 테스트 | 385개 중 384개 통과, 기존 이력서 줄바꿈 검사만 실패 |
| 수정 후 전체 테스트 `node --test tests/*.test.js` | **397개 모두 통과, 실패·skip 0개** |
| TypeScript `tsc --noEmit` | 통과 |
| 변경 TSX·JS·MJS ESLint | 통과 |
| 프로덕션 `next build` | 통과 |
| `check-profile-onboarding.mjs` | 통과: 약관, 현재 4단계 온보딩, 빈 고민, 실패·재시도, 완료 접근 |
| `check-profile-page.mjs` | 통과: 1·2단계 API·세션·학업 정보·레거시·저장 회귀 |
| `check-account-presentation.mjs` | 통과: 네 계정 표시, 이미지 실패 대체, 헤더 일치, 모바일 메뉴 |
| `check-profile-navigation.mjs` | 통과: dirty, 링크·히스토리·새로고침, 실패/저장 중/모바일 확인창 |
| `check-concern-practice.mjs` | 통과: 저장된 고민·분석 링크·빈 상태·세션 갱신 실패 |
| `check-profile-job-search.mjs` | 통과: 프로필·URL 필터, 검색 예외, 공고 준비·이력서, 연습 이동 |
| `check-service-integration.mjs` | 통과: 주요 7개 경로×4개 너비, 이력서 표시·확인창, 로그아웃 후 보호 |

새 서비스 점검 스크립트는 `/`, `/login`, `/signup`, `/main`, `/profile-setup`, `/jobs`, `/record/upload/step1`을 1440·1024·768·390px에서 확인했다. 파일명과 삭제 확인창의 긴 문자열·버튼도 같은 너비에서 확인했다. 이 범위에서 새 가로 넘침이나 버튼 잘림을 발견하지 않았다. 실제 DB 결과 상세의 전체 시각 검증, 실제 탭 닫기·외부 이동·모바일 강제 종료, Safari·Firefox는 미실행이다.

대표 브라우저 산출물(로컬 임시 경로):

- 수정 전 이력서: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-kkDQDr/resume-before.png`
- 최종 이력서: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-afarKn/resume-after.png`
- 최종 프로필: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-L9r84Y`
- 최종 계정 표시: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-rr2iqn`
- 최종 이탈 확인: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-lT5VBF`
- 최종 맞춤 연습: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-CWbFvJ`
- 최종 공고 검색: `C:/Users/user/AppData/Local/Temp/review-onboarding-check-m3Kr1C`

## 이번 단계 변경 파일

제품 코드:

- `app/resume/page.tsx`: 줄바꿈 두 위치만 수정
- `app/interview-results/[id]/page.tsx`: 잘못된 ID 조기 notFound

검증·기록:

- `scripts/check-profile-onboarding.mjs`: 현재 4단계 테스트로 갱신
- `scripts/check-service-integration.mjs`: 신규 통합·반응형·줄바꿈·로그아웃 검증
- `tests/account-lifecycle-integration.test.js`: 신규 네 계정 유형의 API·콜백 연결 검증
- `tests/record-owner-integration.test.js`: 신규 결과 소유권·서버 렌더링·집계·ID 오류 검증
- `tests/onboarding-guard.test.js`: 만료 쿠키 검증 추가
- `tests/profile-job-filters.test.js`: 영문·누락 분류의 실제 기존 필터 동작 검증 추가
- `docs/service-integration-audit.md`: 본 보고서

기존 1~6단계의 미커밋 변경은 유지했다. 제품의 저장 API·학업 정보·고민 규칙·직군 검증·세션 갱신·이탈 보호·추천·검색 매핑과 화면 구조는 변경하지 않았다.
