# 이력서 상세창 생성 질문 재조회 검증

## 원인과 현재 코드 상태

기존 HEAD의 ResumePreviewModal은 questionData=null로 시작하고, 질문 생성 POST 응답만
로컬 state에 넣었다. 저장된 질문을 GET으로 읽는 경로가 없었다. 모달은 닫을 때 실제로
unmount되므로 다시 열면 state가 사라져 생성 전 안내를 표시했다. 반면 업로드 step1은
선택된 resumeId로 GET을 실행하므로 저장된 15개를 정상적으로 조회할 수 있었다.

이번 작업 시작 시 작업 트리에는 앞선 수정의 loadQuestions useEffect가 이미 들어 있었다.
현재 코드에서 완전히 닫기/재열기를 실제 브라우저로 재현했을 때 조회 실패는 발생하지 않았다.
따라서 동일한 GET 로직을 중복 추가하거나 생성·업로드 API를 다시 바꾸지 않았다.
이전 검사의 빈틈인 명시적 닫기/재열기 시나리오를 보강했다.

추가로 생성 중인 상태에서도 빈 상태 안내가 생성 오버레이 아래 DOM에 남는 문제가 있었다.
새 브라우저 검사에서 이 조건을 먼저 실패시킨 뒤, 생성 중/빈 상태 분기를 2줄 추가하여 고쳤다.
이 상태 표시 보완이 기존 재조회 실패의 새로운 원인이라는 뜻은 아니다.

## 저장·조회 및 상태 동기화

- 생성 POST `/api/users/resume/questions`: 인증 사용자와 resumes._id로 찾은 이력서의
  generatedQuestions, questionsGeneratedAt을 저장한 뒤 생성 결과를 반환한다.
- 상세 모달과 업로드 step1 모두 GET `/api/users/resume/questions?resumeId=...`를 사용한다.
  서버는 인증 사용자 User 문서에서 해당 이력서를 찾아 동일한 generatedQuestions를 정규화한다.
  별도의 질문 세트 ID·버전 저장소가 있는 구조가 아니며 최신 값은 이 필드의 현재 값이다.
- 모달의 조건부 렌더링으로 열 때 mount, 닫을 때 unmount된다. loadQuestions는 mount 및
  resume.id/재조회 시도 변경에 실행한다. cache:no-store로 매번 읽고 cleanup에서 abort한다.
  aborted 요청의 성공·오류·finally state 갱신을 막는다. React Query/SWR 캐시는 사용하지 않는다.
- 생성 성공 시 기존대로 응답을 questionData에 반영한다. 재진입은 로컬 state에 의존하지 않고
  다시 GET한다. 자동 POST 재생성이나 별도의 수동 DB 갱신은 없다.
- 조회 중/조회 실패/질문 존재/질문 없음/생성 중을 구분한다. 조회 실패에서는 읽기 전용
  `질문 다시 조회`를 제공하고, 확인 전 재생성으로 덮어쓰지 않도록 생성 버튼을 비활성화한다.

## 이번 추가 변경 파일

- `app/resume/page.tsx`: questionData가 없는 생성 중에는 빈 상태 대신 생성 중 상태를 표시.
  앞선 자동 조회·취소·실패 재시도 구현은 유지.
- `scripts/check-final-stability.mjs`: `--resume-only`와 `--development` 검사 옵션,
  완전 닫기/재열기, 생성 직후 재진입, 두 이력서의 서로 다른 15개 세트, 늦은 빈 응답 방어 검사.
- `docs/resume-question-reopen.md`: 이 보고서.

업로드 화면, 생성/조회 API, GPT 프롬프트, 생성 개수·정책, DB 스키마, 인증, 삭제 기능은
이번 작업에서 추가 수정하지 않았다. 작업 시작 전에 존재하던 다른 변경 사항도 보존했다.

## 사용자 시나리오 검증

| 시나리오 | 확인 결과 |
|---|---|
| 질문 없는 이력서에서 명시적 생성 | 모의 POST 1회 완료 후 15개 표시, 생성 중에는 빈 안내 없음 |
| 생성 직후 완전히 닫고 동일 이력서 재열기 | dialog 0개로 unmount 확인 후 새 GET으로 15개 복원, 추가 POST 없음 |
| 같은 이력서 3회 닫기/재열기 | 매번 새 GET 발생 및 15개 복원 |
| 새로고침 후 재열기 | 15개 자동 복원, 생성 횟수 증가 없음 |
| 업로드 선택창과 비교 | 같은 resumeId와 GET 응답의 그룹·순서·질문 15개 일치 |
| A 닫기 → B 닫기 → A | 서로 다른 15개 세트가 섞이지 않음 |
| 느린 조회 | 로딩 표시, 생성 전 안내 없음 |
| 503 조회 실패 및 재시도 | 빈 상태 대신 오류, 읽기 전용 재조회로 복원 |
| 느린 빈 응답 대기 중 닫고 빠르게 재열기 | 이전 모달의 늦은 빈 응답이 새 모달의 15개를 덮지 않음 |
| 개발 모드 React Strict Mode | 위 흐름 통과, runtimeErrors 0 |

브라우저 전체 흐름은 기존 저장 질문 확인 때 POST 0회이고, 신규 생성 테스트에서 명시적으로
POST 1회를 보낸 뒤 모든 닫기/재열기/새로고침에서 총 1회를 유지하는지 검사한다.
공용 브라우저 하네스에는 기존 결과 페이지 SSR 단위 검사도 포함되지만 `--resume-only`는
다른 결과 탭의 브라우저 흐름을 실행하지 않는다.

## 명령 및 결과

```powershell
node scripts/check-final-stability.mjs --resume-only
node scripts/check-final-stability.mjs --resume-only --development
node --test tests/resume-question-lookup.test.js tests/resume-upload-fallback.test.js tests/resume-storage.test.js
npm.cmd run typecheck
node node_modules/eslint/bin/eslint.js app/resume/page.tsx scripts/check-final-stability.mjs
npm.cmd test
npm.cmd run build
git diff --check
```

관련 테스트 11개, 전체 테스트 658개, TypeScript, 변경 파일 ESLint, 프로덕션 빌드 통과.
최종 개발 모드 브라우저 검사 10개 흐름 통과. 이전 생성 중 상태 검사는 수정 전에
`generation is not a pre-generation empty state: 1 !== 0`으로 실패한 기록이 있다.

- `artifacts/result-detail-ux/resume-reopen-before.log`: 생성 중 빈 안내 재현
- `artifacts/result-detail-ux/resume-reopen-development.log`: 최종 브라우저 검사
- `artifacts/resume-reopen/browser-audit.json`: 재조회·POST 횟수·오류 결과
- `artifacts/resume-reopen/after-close-reopen-15.png`: 완전히 닫았다 재열기 후 화면
- `artifacts/result-detail-ux/resume-reopen-{related,typecheck,lint,tests,build}.log`: 자동 검증 결과

## 남은 검증 범위

실제 ResumePage/업로드 컴포넌트를 브라우저에서 클릭했지만, HTTP 응답과 저장 상태는 격리된
fixture를 사용했다. 실제 로그인 사용자·MongoDB·실제 GPT 호출 및 저장 작업은 수행하지 않았다.
실제 GET 경로의 인증/소유권/저장 15개 조회는 기존 통합 테스트의 DB 대역으로 별도 검증했다.
사용자가 실행 중인 서버가 수정된 작업 트리를 사용 중인지, 실제 계정의 응답이 무엇인지는
확인하지 않았으므로 런타임 캐시나 서버 재시작 문제로 단정하지 않는다.
DB 데이터 삭제·재생성, 의존성 추가, 커밋·푸시는 하지 않았다.
