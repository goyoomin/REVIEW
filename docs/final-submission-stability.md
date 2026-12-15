# 최종 제출 전 5건 안정화 결과

## 결과

| 항목 | 실제 코드상 원인 | 수정 | 검증 |
|---|---|---|---|
| 질문별 피드백 이동 | SourceMediaExperience 링크는 `?tab=questions#question-N`만 전달했지만 서버 페이지는 `question` 쿼리로 질문을 선택했다. 해시는 서버 선택에 전달되지 않아 항상 기본 질문이 열렸다. | 안정적인 `questionId`를 우선 선택하고 기존 0-based 쿼리를 호환용으로 유지. 꼬리질문은 부모 질문 ID를 전달. | PASS: 실제 페이지 SSR 및 1440/390px 브라우저에서 Q1/Q2/Q3 클릭 후 제목·답변·점수·평가 연결, 직접 탭 진입 기본값 확인. 재정렬 ID 선택도 단위 검사. |
| SPM 중복 | speaking-speed가 저장하는 recommendedRange는 `250~320 SPM`인데 업로드 step3에서 단위를 다시 붙였다. 별도 기본 설명에는 이미 단위가 있는 값에 `단어/분`을 붙이는 경로도 있었다. | 공통 formatSpeechRange로 저장 단위를 보존하고 단위 없는 값에만 기본 단위를 결합. | PASS: 단위 없음/포함/중복/소문자/기존 WPM/단어·분/빈 값 검사. 실제 업로드 렌더링 경로에서 포맷터 사용. 전체 테스트와 빌드 통과. |
| 평가 근거 placeholder | 이전 표시용 conciseQuestionEvaluation 및 PDF withoutRepeatedAnswer가 실제 긴 인용을 `[내 답변 참조]`/`[실제 답변 참조]`로 바꿨다. DB 저장이나 GPT 프롬프트에서 이 문구를 생성하는 코드는 없었다. | 새 참조 문구를 만들지 않고 실제 인용과 고유한 평가를 보존. 기존 marker가 전달되면 표시 계층에서 불완전한 라벨·marker를 정리. | PASS: 정상·장문 인용 보존, 근거 없는 marker 정리, 원본 무변경 단위 검사, 실제 질문 화면과 PDF 생성·텍스트/페이지 검사. |
| 평균 점수 | 목록은 batchId별 면접 묶음 평균의 평균, 프로필은 개별 Transcript의 유효 점수 평균이었다. 목록의 Mongo 점수 표현은 진행·실패 상태와 기존 점수 정규화를 프로필과 동일하게 적용하지 않았다. | 마이페이지의 기존 개별 기록 평균을 공통 summarizeInterviewStatistics/loadInterviewStatistics로 재사용. 목록은 `전체 기록 평균`으로 표시. | PASS: 실제 목록 SSR과 프로필 API에서 66 대 68 재현 fixture를 동일 68점으로 집계. 삭제·갱신 후 66/70 재조회, 결측·0·진행·실패·소유자 범위 검사. |
| 이력서 질문 | 업로드 step1은 GET으로 저장 질문을 읽지만 상세 모달은 questionData=null에서 시작해 POST 생성 결과만 표시했다. 상세를 재진입하면 기존 질문을 전혀 조회하지 않았다. | 상세도 같은 resumeId와 같은 GET API로 조회. 로딩/실패/빈 상태 구분, 실패 시 읽기 전용 재조회. 업로드의 이력서 전환 요청도 취소·늦은 응답 방어. | PASS: 동일 이력서의 15개 질문·그룹·순서 일치, 재진입/새로고침 복원, 다른 이력서 격리, 느린 조회/실패/재시도/이력서 전환, 명시적 생성 후 저장 결과 재조회 브라우저 검사. |

## 데이터 조회와 집계 기준

- 결과 목록과 `/api/profile/stats` 모두 인증된 getRecordOwnerFilter(owner)를 전달해
  `loadInterviewStatistics` → `Transcript.find(ownerFilter)`로 같은 전체 기록을 읽는다.
  필요한 저장 점수와 analysisStatus만 조회하며 캐시하지 않는다.
- 기존 activityScore/getStoredInterviewOverallScore를 그대로 사용한다. PENDING,
  PROCESSING, FAILED와 유효 점수 없는 기록은 평균 분모에서 제외한다.
  canonical 실제 0점은 포함하고 legacy 기본값 0점은 기존 정책대로 제외한다.
  기존 0~1 점수 정규화, 범위 및 소수점 정책을 변경하지 않는다.
- 모든 모드의 개별 기록을 1회씩 합산한다. 기존 batchId 그룹은 목록의 행·면접 수에만
  유지한다. 평균은 목록의 모드/직무 필터와 무관한 전체 기록 평균임을 제목으로 명시했다.
  메인 대시보드의 별도 최근 기록 평균 정책은 변경하지 않았다.
- 정수로 반올림한 개별 점수를 다시 평균하지 않고, 기존 정규화로 읽은 점수를 합산해
  마지막에 Math.round(sum / measuredCount)한다. stored score나 영역 가중치를 새로 계산하지 않는다.
- 재현 fixture: A 묶음 72,72점과 B 묶음 60점이면 기존 목록은 (72+60)/2=66,
  개별 기록 기준은 (72+72+60)/3=68. 3개 포함·0개 제외다. 실패/대기/결측 3개를 더하면
  총 6개 중 3개 포함·3개 제외이고 평균은 유지된다. 실제 계정에서 이 구성이 있었는지는
  확인하지 않았으며, 사용자 계정의 실제 포함/제외 개수라고 주장하지 않는다.
- 삭제는 기존 삭제 작업이 Transcript 문서를 실제 제거한 뒤 다음 조회에 반영된다.
  스키마에 별도 숨김/soft-delete/revision별 복제 집계 정책은 없다. 같은 _id의 분석 갱신은
  단일 문서 갱신으로 집계된다. 별도 _id로 저장된 다른 기록은 기존대로 포함된다.
- 이력서 질문은 인증된 사용자 User 문서의 `resumes[resumeId].generatedQuestions`에서
  조회된다. 기존 POST는 이 필드와 questionsGeneratedAt을 갱신한다. 업로드와 상세 모두
  `/api/users/resume/questions?resumeId=...`의 같은 정규화 결과를 사용한다.
  별도 question-set ID나 다중 버전 컬렉션은 현재 구현에 없고, 업로드 질문 ID는
  그룹·배열 위치·질문 문자열을 결합한 기존 표시용 ID다. 스키마는 추가하지 않았다.
- 생성 완료 메타데이터가 없더라도 저장 질문 배열이 있으면 표시한다. 상세 조회 중과
  조회 실패일 때 생성 전 안내를 보이지 않으며, 실패 중 재생성 버튼은 비활성화한다.

## 변경 파일과 핵심 함수

| 파일 | 변경 |
|---|---|
| app/interview-results/[id]/SourceMediaExperience.tsx | 질문별 이동 링크 |
| app/interview-results/[id]/page.tsx | ID 우선 질문 선택·질문 선택 링크 |
| lib/result-question-navigation.ts | questionFeedbackHref, selectedResultQuestion |
| lib/answer-review.ts | 부모 feedbackQuestionId 연결 |
| app/record/upload/step3/page.tsx | 중복 단위 결합 두 경로 수정 |
| lib/speech-display.ts | formatSpeechRange |
| lib/feedback-evidence-display.ts | cleanFeedbackEvidence |
| lib/result-feedback-presentation.ts | 신규 placeholder 생성 제거 및 표시 정리 |
| lib/question-feedback-view.ts | 저장된 질문 평가의 불완전 marker 정리 |
| lib/pdf/interview-report-data.ts | 구체적 인용 보존·placeholder 생성 제거 |
| app/interview-results/page.tsx | 공통 전체 평균 사용·명칭 명시 |
| app/api/profile/stats/route.ts | 공통 조회·집계, no-store 응답 |
| app/profile-setup/ProfileEditor.tsx | 통계 조회 no-store |
| lib/interview-statistics.ts | summarizeInterviewStatistics |
| lib/server/interview-statistics.ts | loadInterviewStatistics |
| app/resume/page.tsx | 상세 모달 저장 질문 조회 및 로딩/실패/재시도 |
| app/record/upload/step1/page.tsx | 이전 질문 조회 취소와 늦은 응답 방어 |
| tests/final-stability.test.js | 이동·단위·근거·평균 재현 단위 검사 |
| tests/result-list-statistics.test.js | 실제 목록 SSR/프로필 API 동일 평균 및 재조회 |
| tests/resume-question-lookup.test.js | 실제 GET 경로 15개 복원·소유자 격리·무변경 |
| tests/result-page-usability.test.js | 실제 Q1/Q2/Q3 연결 회귀 검사 |
| tests/result-feedback-presentation.test.js | 실제 인용 보존 기대 동작 갱신 |
| tests/interview-pdf.test.js | 인용 보존·marker 제거·원본 보존 |
| scripts/check-final-stability.mjs | 실제 컴포넌트와 모의 HTTP의 브라우저 회귀 검사 |
| docs/final-submission-stability.md | 이 보고서 |

기존 작업의 다른 변경 파일들은 유지했다. 이번 작업에서 인증, 모델 스키마, 저장된 분석,
GPT 프롬프트, 점수 가중치·결측 재정규화, 질문 생성 API 정책, 영상 API, 추천 답변 API를 변경하지 않았다.
PDF 생성 엔진은 그대로이며 표시용 근거 변환만 수정했다. 새로운 의존성, 커밋, 푸시는 없다.

## 검증 명령과 결과

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
node --test tests/final-stability.test.js tests/result-list-statistics.test.js tests/resume-question-lookup.test.js tests/result-page-usability.test.js tests/result-feedback-presentation.test.js tests/profile-stats.test.js tests/interview-pdf.test.js
node scripts/check-final-stability.mjs
node scripts/check-result-usability.mjs
node scripts/generate-interview-pdf-fixtures.mjs artifacts/final-stability/pdf
node scripts/check-interview-pdf-download.mjs artifacts/final-stability/pdf
$env:PYTHONPATH = (Join-Path (Get-Location) 'artifacts/pdf-layout-tools')
python scripts/render-interview-pdf-qa.py artifacts/final-stability/pdf
git diff --check
```

- 전체 658/658 PASS. 앞선 작업의 전체 650 PASS에서 8개 회귀 검사를 추가했다.
- 관련 TS/TSX/JS/MJS 전체 변경 파일 ESLint 오류·경고 0. TypeScript 및 프로덕션 빌드 PASS.
- 결과 상세 5개 탭의 390/768/1440px, 단일 질문/실패/이전 형식 회귀 검사 PASS.
- 신규 브라우저 검사 8개 흐름 PASS, 브라우저 runtimeErrors 0.
- PDF 19개 시나리오·91페이지 생성 및 이미지 변환 PASS.
  기대 텍스트 보존과 본문 경계 검사 모두 PASS. 실제 다운로드 컴포넌트 1440/390px 검사 PASS.
  대표 질문 화면 및 PDF 페이지를 시각 검토했다. 모든 PDF 페이지를 사람이 각각 검토했다고 주장하지 않는다.
- 로그: artifacts/result-detail-ux/final-all-tests.log, final-build.log, final-lint.log,
  final-browser.log, final-other-tabs.log, final-pdf-download.log, final-pdf-render.log.
- 화면/검증 결과: artifacts/final-stability/browser-audit.json, question-3-1440.png,
  question-3-390.png, resume-saved-15.png, upload-saved-15.png, pdf/render-audit.json.

## 검증 한계

브라우저는 실제 페이지/컴포넌트와 표시용 CSS에 격리된 계정·DB·HTTP fixture를 연결했다.
실제 로그인의 사용자 계정, 운영 MongoDB의 66/68점 기록과 질문 15개, 실제 생성 모델 호출,
스토리지 업로드·실제 영상 스트리밍은 사용하지 않았다. 상단 레이아웃/일부 다운로드 컨트롤은
결과 화면 fixture에서 대체했고 PDF 버튼은 별도의 실제 컴포넌트 검사로 검증했다.
이력서 캡처는 기능 검증 fixture로, 인증된 전체 서비스의 시각 회귀 검증은 아니다.
SPM은 공통 포맷터의 자동 검사와 실제 업로드 렌더링 경로 연결·빌드로 검증했으며
인증된 업로드 결과 화면의 실제 녹화 데이터로 브라우저 검증하지 않았다.
기존 DB를 변경하지 않았으며 이 보고서의 PASS는 명시한 재현 데이터와 검사 범위에 해당한다.
