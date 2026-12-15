# 6단계: 내 직무로 채용공고 검색

## 기존 구조 확인

- `app/jobs/_components/JobList.tsx`: `getInitialFilters`, `getInitialPage`, `getInitialPageSize`가 URL을 읽는다. `updateFilter`는 페이지를 1로 초기화하며 기존 필터 상태를 갱신한다. URL은 기존 `replaceState` 방식으로 동기화한다. 별도의 정렬 선택은 없으며 기존 최신 등록·갱신순을 유지한다.
- URL 필터: `q`/`keyword`, `organization`, `title`, `location`, `category`, `employmentType`, `experienceLevel`, `status`, `page`, `pageSize`. 기존 UI에는 전체 필터 초기화 버튼이 없어 이번에 추가했다.
- `app/api/jobs/route.ts`: 기존 통합 목록 API. 공공공고는 `public-job-provider.ts`에서 분류·경력 문자열 포함 검색, 기업공고는 `queryCompanyJobs.ts`에서 소스의 `jobCategory`, `experienceLevel` 문자열을 대소문자 무관 검색한다. 공통 직군 enum이나 연차 범위 검색은 없다. 수집된 영문·한글·자체 분류를 통합한 직군 체계도 없다.
- `GET /api/users/profile`: 인증된 사용자 ID로 저장된 `job`, `jobDetail`, `level` 등을 반환한다. API는 변경하지 않는다.
- 공고 준비는 `JobTable.buildPrepHref`의 `jobRef`를 사용한다. 준비 페이지는 해당 공고를 기존 API로 읽고 생성 시 `postingText`, `jobPostingRef`, 선택한 `resumeId`를 전송한다. 생성 API는 매 요청 DB의 최신 `user.profile`을 조회해 질문 생성 문맥 및 준비 기록의 스냅샷으로 사용한다. 검색 필터를 생성용 프로필로 전달하지 않는다.

## 명시적 매핑

`lib/jobs/profile-filters.ts`의 `profileJobFilters`를 사용한다.

| 프로필 값 | 적용할 기존 필터 |
| --- | --- |
| backend | category=백엔드 |
| frontend | category=프론트엔드 |
| security | category=보안 |
| design | category=디자인 |
| marketing | category=마케팅 |
| new | experienceLevel=신입 |

`planning`(기획/전략), `data`(데이터/AI), 알 수 없는 레거시 직군은 임의로 더 좁거나 넓은 분류로 치환하지 않는다. `junior`, `mid`, `senior`의 연차 범위를 원문 기반 경력 필터와 동일하게 취급하지 않는다. 세부 직무도 공통 검색 조건이 없어 자동 적용하지 않는다. 적용 불가능한 조건은 안내한다. 직군 없이 `new`만 있으면 경력만 적용하고 면접 준비 설정 링크를 제공한다.

이는 기존 분류 문구 검색의 단축 기능이다. 영어 전용 공고나 분류가 비어 있는 공고까지 의미적으로 추천하거나 전부 찾는 기능은 아니다. 검색 결과가 없으면 필터를 변경·해제할 수 있다.

## 동작과 URL

초기 진입에는 프로필을 조회하거나 적용하지 않는다. 버튼 클릭 시마다 `cache: no-store`로 최신 프로필을 조회한다. 매핑 가능한 필드만 기존 필터에 병합하며 검색어, 기업, 근무지 등은 유지하고 페이지는 1로 초기화한다. 페이지 크기와 정렬은 유지한다. 적용 필드와 실제 현재 값이 일치할 때만 적용 상태를 표시한다.

수동 변경한 필드는 프로필 적용 표시에서 제외한다. ‘내 직무 조건 해제’는 아직 적용 중인 필드만 비우며, ‘필터 초기화’는 전체 검색 조건과 페이지를 초기화한다. 프로필 조회 중 검색 조건이 바뀌면 늦게 도착한 응답으로 덮어쓰지 않는다. 중복 클릭과 언마운트 후 응답도 처리한다.

기존 URL 동기화 흐름을 유지하며 `history.state`를 보존한다. `popstate`에서는 기존 URL 파서로 필터·페이지·표시 개수를 다시 읽는다. 새로고침·공유 URL은 URL 조건을 복원하며 프로필 적용을 자동 실행하지 않는다. 초기화 후 `keyword` 별칭이 다시 살아나지 않도록 `q`로 통일한다. 새로운 히스토리 항목이나 별도 URL 상태 체계를 만들지 않는다.

## 조회 실패와 공고 준비

미로그인 사용자도 전체 공고를 탐색할 수 있고, 버튼 클릭 시 로그인 링크를 제공한다. 프로필 조회 실패는 기존 검색 조건을 유지하며 같은 버튼으로 다시 시도할 수 있다.

준비 페이지의 프로필 조회를 최근 기록·이력서 조회와 분리했다. 실패 시 미설정 기본값을 저장된 프로필처럼 표시하지 않고 오류·재조회 버튼을 제공한다. 재조회는 이력서 선택이나 입력 공고, 생성 결과를 초기화하지 않는다. 질문 생성은 기존 DB 프로필 사용 방식을 유지하므로 표시 조회 실패를 이유로 새 비즈니스 제약을 추가하지 않았다.

## 검증

단위·기존 필터 통합 검증: `tests/profile-job-filters.test.js`. 브라우저 검증: 빌드 후 `node scripts/check-profile-job-search.mjs`. 실제 MongoDB, OAuth, 외부 채용 API, AI 서비스에 연결하지 않고 격리된 응답과 로컬 서버를 사용한다. 운영 데이터의 실제 직군 표기와 검색 결과 품질은 별도 확인이 필요하다.

실행 결과:

- TypeScript, 변경 파일 ESLint, 프로덕션 빌드 통과.
- 새 매핑·기존 검색 통합 테스트 4개 통과. 전체 테스트 385개 중 384개 통과.
- 기존 `tests/korean-layout.test.js:53`의 이력서 `break-all` 검사만 실패. `git show HEAD:app/resume/page.tsx`에도 같은 클래스가 존재함을 확인했으며 해당 화면과 테스트는 수정하지 않았다.
- 채용 검색·공고 준비 브라우저 검증 통과: 명시적 최신 프로필 조회, URL 우선 적용과 복원, 수동 변경·해제·초기화, 페이지 초기화와 표시 개수 유지, 뒤로/앞으로 가기, 조회 중 입력 보호, 빈 결과, 미로그인 탐색, 상세·준비 링크, 모바일, 준비 화면 프로필 오류·재조회·이력서 유지, 격리된 생성 성공·실패, 기존 실시간 연습 화면 이동과 질문 3개 복원.
- 기존 이탈 보호 및 5단계 맞춤 연습 브라우저 검증도 통과.
- 실제 운영 DB·OAuth·공공/기업 채용 API와 실제 AI 질문 생성·녹화는 실행하지 않았다. 브라우저 검증의 목록·공고·프로필·질문 응답은 격리된 테스트 데이터다.
