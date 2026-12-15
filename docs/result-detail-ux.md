# 면접 결과 상세 UX 및 추천 답변 경쟁 상태 수정

## 1. 조사 결과와 기존 UI 문제

대상은 `/interview-results/[id]`의 총평·질문별 답변이다.
`page.tsx`가 소유권을 확인한 기록을 읽고, 기존 normalizer·score summary·
questionFeedbackView와 recommendationView로 표시 모델을 만든다.
총평은 FeedbackOverview → NextPracticePlan/RadarChart, 추천 답변은
AnswerRecommendation → GET/POST `/api/records/[id]/answer-recommendation` 경로다.

이전 총평은 1.35:1 grid에서 긴 summary 전체를 기본 접힘 상태로 왼쪽에 넣었다.
오른쪽에 강점·보완·실천 항목이 몰리면서 큰 빈 영역이 생겼다.
빈 강점·보완·체크리스트에도 독립 section과 placeholder를 그렸다.
역량 설명은 관측 facts와 한계를 모두 기본 표시했고, 목표와 가이드 제목은
같은 p/span 안에 배치되어 문단 구분이 약했다.

질문 탭은 query의 selectedQuestionIndex를 계산하면서 모든 질문을 map으로 출력했다.
점수는 질문과 떨어진 오른쪽의 큰 숫자로 표시했고, 강점 부재·저장 필드 상태·
인용 부재를 설명하는 안내가 본문과 같은 흐름에 들어갔다.
추천 답변의 개선 이유는 제목과 이유를 한 줄로 붙였으며 추가 보완 내용의 경계가 약했다.

## 2. 변경 파일

| 파일 | 역할 |
| --- | --- |
| app/interview-results/[id]/page.tsx | URL 질문 선택 연결, 대표 점수, 평가/가이드 구성, 실제 답변 개행 보존, 개발 진단 mode |
| app/interview-results/[id]/FeedbackOverview.tsx | 기본 공개 핵심 평가, 유효 항목만 표시, 긴 근거 접기, 추가 상세 통합 |
| app/interview-results/[id]/NextPracticePlan.tsx | 목표/참고 가이드 분리, 실제 근거가 있는 경우만 근거 펼치기, 링크 정돈 |
| app/interview-results/[id]/AnswerRecommendation.tsx | 요청 상태 분리, 응답 복구, 취소/질문 경계, 추천 답변 문단·보완 목록 |
| app/interview-results/[id]/detail-layout.module.css | 기존 그린·폰트 기반 위계·여백·반응형 배치 |
| lib/result-feedback-presentation.ts | 정확히 겹친 문장만 할당, 문단 보존, 완결 문장 미리보기, 확인 가능한 긴 인용 참조 |
| tests/result-page-usability.test.js | 실제 page SSR의 상태/질문 선택/빈 항목/원문 회귀 |
| tests/result-feedback-presentation.test.js | 표시용 변환의 보존·중복·긴 문장·인용 검증 |
| scripts/check-result-detail-layout.mjs | 실제 SSR/CSS, 4개 해상도와 48개 화면 사례 |
| scripts/check-recommendation-races.mjs | 실제 React Strict Mode 카드와 제어된 HTTP 응답의 경쟁 상태 회귀 |
| scripts/check-result-usability.mjs | 기존 5탭 검사에서 주 탭 nav를 정확히 선택하도록 보완 |

이전 PDF·jobs 작업의 미커밋 변경은 유지했다. 커밋·푸시는 하지 않았다.

## 3. 사용자 안내와 진단 정보

문제의 generationMessage는 `lib/feedback.ts`에서 검증된 narrative mode가 MIXED일 때
설정되고, FeedbackOverview가 generationSource=rules 또는 provenance mode=MIXED/RULES이면
그 값을 그대로 출력했다. 즉 일부 필드가 기본 안내여도 유효한 평가가 있는 전체 보고서에
내부 검증 경고를 노출하는 경로였다. 생성·검증·fallback 원본과 메타데이터는 변경하지 않았다.

정상적으로 사용할 수 있는 MIXED 평가에서는 이 blanket 문구를 표시하지 않는다.
전체가 RULES인 것으로 확인되는 경우에는 구체 평가를 완성하지 못했다는 사실과
원문·기본 연습 안내를 확인할 방법을 표시한다. 부분 완료 사실, 분석 실패,
원문 변경, 저장 충돌·호출 제한 안내는 유지한다.
기존 provenance는 보존하고 개발용 InterviewResult 진단에 feedbackMode를 추가했다.
원문·프롬프트·키를 추가로 기록하지 않는다.

빈 필드 안내인 '별도로 구분된 강점 피드백이 없습니다', '구분해서 저장된 강점',
'추가로 구분해 표시할 저장된 피드백', '별도 인용 근거는 없습니다'는 해당 항목과 함께
생략한다. '저장된 평가', '분류 미확인' 같은 내부 제목은 중립적인 답변 평가로 정리했다.
업로드 step3에도 생성 안내가 있으나 이번 결과 상세 범위 밖의 업로드 처리 흐름은 변경하지 않았다.

## 4. 총평 배치

면접 핵심 피드백은 전체 폭 종합 평가 → 잘한 점/개선할 점 → 실천할 일 순서다.
긴 텍스트는 실제 첫 문단 또는 완결된 문장을 기본 표시하고 나머지만 펼친다.
고정 글자 수로 잘라 임의 평가를 만들지 않는다. 구분할 경계가 없는 긴 문장은 전부 표시한다.
정확히 같은 문장은 한 곳에 표시하고, 고유한 나머지는 유지한다.
추가 피드백은 데이터가 있을 때 하나의 상세 영역에 모은다.

## 5. 연습 목표와 보완 사항

기존의 낮은 저장 역량 2개 선정 규칙·점수·정적 guide는 변경하지 않았다.
우선순위/역량/현재 점수 다음에 '다음 연습 목표'와 '참고 가이드'를 별도 제목으로 배치한다.
근거가 있으면 선택적으로 펼치고, 없으면 내부 필드 부재를 반복하지 않는다.
상세 링크는 실제 역량 분석 anchor로 연결하고 같은 행의 하단을 맞춘다.
추천 답변의 improvements는 원래 구조화된 title/reason을 분리하고,
missingDetails는 제목을 임의 생성하지 않고 원래 문장을 독립 항목으로 표시한다.

## 6. 질문별 읽기 순서

질문은 기존 query `question`으로 하나씩 선택한다. 점수는 질문 제목 아래 한 번 표시한다.
데스크톱은 실제 답변/추천 답변과 평가를 좌우로 비교할 수 있게 배치하고,
모바일은 질문 → 실제 답변 → 평가 → 추천 답변 → 꼬리질문 순서다.
긴 평가의 추가 근거·인용·답변 정리 가이드는 선택적으로 펼친다.
원문과 확인되는 긴 인용은 참조로 바꾸고 주변 고유 평가를 보존하며,
실제 답변 전문과 원문/영상 링크를 유지한다. 서로 다른 질문의 평가를 섞지 않는다.

## 7. 실패 후 성공 현상의 확인된 코드 경로

수정 전 브라우저에서 실제 컴포넌트와 제어된 지연 응답으로 재현한 순서:

1. 클릭이 busy=true를 설정하고 POST를 시작한다.
2. busy에 연결된 effect가 POST 응답 전에 GET 폴링을 시작한다.
3. 아직 DB lease를 얻기 전인 GET은 200 AVAILABLE을 반환한다.
4. 클라이언트는 PROCESSING 외 상태를 실패로 처리한다.
5. 원래 POST는 200 COMPLETED로 끝나 결과를 표시하지만 이전 오류를 지우지 않는다.

실제 요청 기록은 artifacts/result-detail-ux/before-request-trace.json,
알림과 결과가 공존한 화면은 before-success-with-error.png에 있다.
이는 운영 기록의 네트워크 캡처가 아니라 **실제 클라이언트 코드의 결정적 재현**이다.

수정은 생성 중/서버 처리 중/저장 확인 중/불확실/실제 실패/원문 변경을 분리한다.
로컬 POST 중에는 폴링하지 않고 202 PROCESSING 또는 이미 저장된 처리 상태에만 GET을 한다.
성공은 오류를 지우고, 응답 유실·빈 응답·5xx에는 읽기 전용 조회로 이미 저장된 결과를
확인한다. 상태가 불확실하면 실패나 성공을 단정하지 않고 '저장된 답변 확인'을 제공한다.
확인된 서버 실패는 오류로 남긴다. 자동 POST 재시도는 하지 않는다.
질문/원문/기록이 바뀌면 이전 요청을 취소하고 늦은 응답을 적용하지 않는다.

서버의 인증·CAS·lease 120초·버전·스냅샷·저장·호출 제한과 모델 요청 설정은 그대로다.
45회 조회 상한이나 provider timeout을 늘려 해결한 것이 아니다.

## 8. 검증 명령과 결과

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
node node_modules/eslint/bin/eslint.js 'app/interview-results/[id]/AnswerRecommendation.tsx' 'app/interview-results/[id]/FeedbackOverview.tsx' 'app/interview-results/[id]/NextPracticePlan.tsx' 'app/interview-results/[id]/page.tsx' lib/result-feedback-presentation.ts tests/result-feedback-presentation.test.js tests/result-page-usability.test.js scripts/check-recommendation-races.mjs scripts/check-result-detail-layout.mjs scripts/check-result-usability.mjs
node scripts/check-recommendation-races.mjs
node scripts/check-result-detail-layout.mjs
node scripts/check-result-usability.mjs
git diff --check
```

전체 Node 테스트 650개 통과, 기본 TypeScript 및 프로덕션 빌드 통과.
변경 TS/JS ESLint 오류·경고 없음. 화면 검사는 1440/1280/768/390px에서
정상 총평·MIXED·긴 총평·빈 강점/개선·목표 1개·결측 역량·저장 추천·
질문 1개/9개·긴 답변·긴 근거 48개 조합을 검사했다.
다른 5개 탭은 기존 390/768/1440px 회귀 검사로 확인했다.

추천 요청 검증은 느린 POST, 중복 클릭, 202 폴링, 응답 유실/빈 응답/저장 후 5xx,
실제 실패 후 재시도, 일시적인 GET 실패, 저장/원문 충돌, 429,
질문 전환 후 늦은 응답, 새로고침 복원과 복사를 다룬다.
기존 API/provider 모의 테스트는 생성 실패·저장 실패·snapshot 변경·인증·호출 제한·
Mongoose 저장 및 재조회 정책을 계속 검증한다.

## 9. 기존 기능 보존

점수 계산·내용/음성/비언어 분석·STT·GPT 프롬프트·DB 스키마·원본 기록·인증·
권한·PDF 로직·영상 재생·복사·기존 업로드/실시간 연습 경로를 변경하지 않았다.
추천 생성·저장·버전·잠금·호출 제한의 서버 정책도 수정하지 않았다.
모든 표시 변환은 read-only이며 점수나 새로운 평가 문장을 생성하지 않는다.

## 10. 화면 자료와 검증 한계

artifacts/result-detail-ux에는 수정 전후 전체 화면, core/practice/competencies와
질문 영역 이미지, before/after 요청 trace, 레이아웃 JSON, 테스트·빌드 로그가 있다.
핵심 미리보기는 after-core-1440.png, after-practice-1440.png,
after-saved-answer-content-1440.png, after-core-390.png다.

첨부 스크린샷은 이번 대화에 전달되지 않아 기존 코드의 브라우저 재현 화면과 비교했다.
레이아웃은 실제 page SSR/CSS를 소유권·DB·media fixture와 연결했고,
추천 동작은 실제 React Strict Mode 컴포넌트와 모의 HTTP 응답을 사용했다.
실제 로그인 세션·운영 MongoDB 쓰기·유료 AI 호출·실제 영상 스트리밍·배포 환경은
검증하지 않았다. 상단 레이아웃/이름 변경/PDF 버튼은 화면 fixture에서 대역이므로
이 작업의 스크린샷은 전체 서비스 인증 흐름 검증으로 해석하지 않는다.
