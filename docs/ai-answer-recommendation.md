# 내 답변 기반 AI 추천 답변

작업 브랜치: `feature/web-upload-page`. 이전 결과 페이지 개선 작업을 유지하면서 구현했다. 다른 브랜치 변경, DB 마이그레이션, 실제 OpenAI 호출, commit·push, 새 패키지 설치는 하지 않았다.

## 기존 구조와 재사용

- 결과 페이지는 소유권을 확인한 `Transcript` 스냅샷을 서버에서 조회한다. 질문은 `qaPairs.questionIndex/questionId/questionText/answerText`, 꼬리·심층질문은 `qaPairs.followUps`의 question·answer·evaluation으로 표시된다. 과거 단일 질문은 기존 transcript 필드에서 복원한다.
- 저장 평가의 `feedback.questionFeedbacks`와 `resultAnalysis.questionResults`를 기존 `questionFeedbackView`로 연결했다. 다른 질문의 평가를 가져오거나 일반 평가를 강점으로 바꾸지 않는다. 꼬리질문은 해당 질문의 evaluation만 사용한다.
- 기존 OpenAI SDK Responses 방식, `OPENAI_API_KEY`, `OPENAI_FEEDBACK_MODEL`(기존 기본값 `gpt-4.1-mini`)을 재사용했다. 기존 클라이언트 생성만 `lib/openai-client.ts`로 옮겨 공유하며 기존 평가 요청·프롬프트·재시도 설정은 그대로다.
- 인증은 `requireRecordOwner`와 `getRecordOwnerFilter`를 재사용한다. 이메일 기반 소유권 호환을 포함한 기존 필터를 모든 읽기·잠금·저장에 적용한다.
- 원문 수정과 분석 갱신은 기존 `analysisRevision`, `analysisVersion`, `nonverbalAttemptId` 등을 갖는다. 추천 생성은 이 값을 변경하지 않는다. PDF·기존 기록 API·점수 계산 경로도 변경하지 않았다.

## 사용자 흐름

질문별 답변 탭에서 실제 답변 아래의 **AI 추천 답변 보기**를 누른다. 해당 기본 질문 또는 꼬리질문만 생성된다. 생성 중에도 다른 질문을 이용할 수 있다. 완료하면 추천 문장, 어떻게 개선되었는지, 사용자가 더 설명해야 할 내용을 확인하고 답변을 복사할 수 있다.

결과는 서버 페이지에서 저장 스냅샷을 검증해 전달하므로 새로고침·재접속 시 다시 생성하지 않는다. 생성 중 재접속한 경우 읽기 전용 GET으로 진행 상태를 확인한다. 실패·연결 끊김·잠금 만료 후에는 사용자가 버튼을 다시 눌러야 생성된다. 원문/평가가 바뀐 페이지에서는 새로고침 안내를 표시한다.

기존 `/record/upload` 연습 링크를 사용한다. 기존 연습 흐름에는 질문 자동 설정 기능이 없으므로 자동으로 해당 질문이 설정된다고 표시하지 않는다. 실제 경험과 대조한 뒤 자신의 말로 연습하도록 안내한다.

## API와 저장

신규 경로: `/api/records/[id]/answer-recommendation`

- POST: `{ target: { questionIndex, followUpIndex: null | number }, sourceHash }`만 받는다. 질문·원문·평가는 클라이언트 입력을 받지 않고 소유한 DB 기록에서 찾는다.
- GET: 같은 target과 sourceHash를 쿼리로 받아 저장 상태만 반환한다. GET과 페이지 렌더에서는 모델을 호출하지 않는다.
- `questionIndex`와 `followUpIndex`의 정수 범위, 실제 존재·연결 상태, 24자리 기록 ID, SHA-256 형식, 로그인·소유권을 검사한다. 질문 ID는 DB의 실제 값에서 슬롯 키를 만들며 임의의 클라이언트 ID로 다른 질문을 조회하지 않는다. 중복 인덱스·불확실한 연결은 거절한다.
- POST 본문은 스트림 기준 2,000바이트로 제한한다. 질문 1,000자, 실제 답변 12,000자를 초과하면 원문을 임의 절단해 생성하지 않고 이유를 표시한다. 저장 피드백과 부모 맥락만 길이·항목 수를 제한한다. 직무 프로필·이메일·이름은 모델에 보내지 않는다.

기존 `transcripts` 문서에 독립 Mixed 필드 `answerRecommendations`를 추가했다. 기존 컬렉션·점수 필드·원문을 대체하지 않는다. 개발 중 캐시된 Mongoose 모델에도 새 필드만 추가해 모델 정체성과 기존 스키마 경로를 유지한다.

```text
answerRecommendations.<SHA256(questionId, questionIndex, followUpIndex)>
  version, sourceHash
  status: PROCESSING | COMPLETED | FAILED
  PROCESSING: token, leaseUntil
  COMPLETED: result, generatedAt
    result: recommendedAnswer, improvements[{title, reason}], missingDetails[]
```

sourceHash는 질문·실제 답변·연결 피드백·부모 맥락·revision·분석 버전·attemptId·분석 시각·저장 평가 스냅샷·원문을 포함한다. revision 없는 레거시 기록도 내용이 달라지면 캐시가 무효다. 프로토콜/프롬프트 변경은 `RECOMMENDATION_VERSION`을 갱신한다. 이전 결과를 지우거나 DB 마이그레이션하지 않아도 현재 결과처럼 노출되지 않는다. 질문당 슬롯 하나를 갱신하므로 버전별 결과가 무한히 쌓이지 않는다.

생성 전 질문 슬롯의 실제 이전 값과 분석 스냅샷을 조건으로 원자적 `findOneAndUpdate`를 수행한다. 동시 요청 중 하나만 잠금을 얻고 나머지는 202로 조회를 이어간다. 120초 lease는 요청별 25초 제한 × 최대 2회보다 길다. 저장 직전에 다시 읽고 해시를 확인하며, 저장 쿼리에서도 revision·원문·질문·평가 스냅샷과 고유 token을 검사한다. 실패 정리도 token이 일치할 때만 실행한다. 추천 저장에는 timestamps를 끄므로 기존 기록의 updatedAt·분석 상태·점수·revision을 변경하지 않는다.

## 프롬프트와 사실성 방어

1. 현재 답변만 사실의 근거로 삼는다. 저장 피드백은 편집 방향이며 사실의 증거가 아니다. 꼬리질문 부모 답변은 지칭 맥락용이고 그 사실을 현재 답변에 끼워 넣지 않도록 지시한다.
2. 질문의 성격에 따라 표현을 정리하되 프로젝트·해결·협업·지원 동기·기술 질문의 빈 단계를 억지로 채우지 않는다. 구어체와 원문에 비례한 분량을 요청한다.
3. 각 추천 문장에 원문 인용을 요구한다. JSON 구조·항목 수·길이·원문 인용 일치·새 숫자 및 단위·새 영문 기술명을 서버에서 검사한다. 인용만 맞고 문장이 과장된 경우를 통과시키지 않도록 별도 검증이 이어진다.
4. 두 번째 독립 Responses 요청은 각 문장 전체의 주체·행동·원인·성과·완료 상태가 원문에 의해 지지되는지 보수적으로 검사한다. 개선 설명과 보완 질문도 검증 대상이다. 불확실하거나 일부라도 거절하면 초안은 저장·공개하지 않는다.
5. 원문 속 명령은 JSON 데이터로 전달하며 두 system 프롬프트 모두 그 지시를 무시하도록 한다. 도구·웹 검색·외부 데이터 보충은 없다.
6. 부족한 정보는 별도 `missingDetails` 질문으로 남긴다. 추천 문장에 가짜 성과나 빈칸을 채운 경험을 넣지 않는다.

구조화 JSON은 형식을 제한하며 사실성을 증명하지 않는다. 원문 자체의 진실성이나 모든 의미 왜곡을 자동 검사로 보장할 수 없다. 특히 두 번째 검증도 같은 설정의 모델을 사용하므로 공통 오류 가능성이 남는다. UI에 실제 경험과 대조하도록 안내하며, 아래 대표 유형의 수동 품질 검토가 배포 전 필요하다.

공식 API 형식은 [OpenAI Structured Outputs 문서](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses)의 Responses `text.format` JSON Schema를 따른다. 미완료·거절·빈 응답·파싱 오류도 성공 결과로 공개하지 않는다.

## 비용과 설정

- 신규 생성: 최대 2회, 편집 1회 + 근거 검증 1회. 결정적 검사에서 실패하면 두 번째 호출을 하지 않는다. 자동 수정/자동 재생성 루프는 없다.
- 저장 결과 재사용 및 조회: 0회. 자동 상태 확인은 읽기 전용이며 새 생성 요청으로 바꾸지 않는다.
- 두 요청 모두 `maxRetries: 0`, `timeout: 25_000`, `store: false`. 출력 한도는 각각 2,800·1,600토큰이다. 응답 본문 24,000자 초과는 거절한다. 공개 답변은 5,000자 이하 및 원문 길이에 비례한 상한을 적용한다.
- 기존 MongoDB rate limiter에 `answer_recommendation` scope를 추가했다. 제한은 기존 `API_RATE_LIMITS.feedback` 설정을 재사용한다(기본 사용자당 시간당 20회). 추천은 기존 평가와 별도 카운터이며 기존 `REVIEW_RATE_LIMIT_FEEDBACK`와 window 설정을 따른다.
- 새로운 환경변수는 없다. 기존 `OPENAI_API_KEY`와 `OPENAI_FEEDBACK_MODEL`을 서버에 설정한다. 설정 모델이 Structured Outputs를 지원해야 한다. 미지원 응답에 유료 자동 폴백을 하지 않는다. 키가 없으면 명확한 503 안내를 반환한다.
- 모델별 실제 요금·토큰 사용량은 운영 설정에 따라 다르며 이번 작업에서 유료 실호출을 측정하지 않았다. 클라이언트 연결 중단이나 서버 종료 후 제공자 처리/과금이 이미 발생했을 가능성까지 exactly-once로 보장할 수는 없다. 만료 lease 후 명시적 재시도만 허용한다.

## 변경 파일

| 파일 | 이유 |
| --- | --- |
| `app/interview-results/[id]/AnswerRecommendation.tsx` | 질문별 생성·상태 확인·결과·복사·연습 UI |
| `app/interview-results/[id]/page.tsx` | 실제 원문 뒤 배치, 기본/꼬리질문 target과 저장 캐시 전달 |
| `app/interview-results/[id]/detail-layout.module.css` | 기존 색·카드에 맞춘 최소 스타일 |
| `app/api/records/[id]/answer-recommendation/route.ts` | 인증·소유권·조회·생성·잠금·조건부 저장 |
| `lib/answer-recommendation.ts` | 실제 질문 선택·입력 해시·캐시 검증·형식 |
| `lib/recommendation-snapshot.ts` | 레거시 QA에 기본값/새 ID를 주입하지 않는 조건부 저장 필터 |
| `lib/generate-answer-recommendation.ts` | 편집/근거검증 프롬프트·구조화 응답·출력 검사 |
| `lib/openai-client.ts`, `lib/feedback.ts` | 기존 클라이언트 공유, 기존 평가 동작 보존 |
| `lib/api/rate-limit.ts` | 기존 rate limiter의 독립 scope |
| `models/Transcript.ts` | 기존 문서에 독립 캐시 필드와 hot reload 호환 |
| `tests/answer-recommendation.test.js` | 실제 API/생성기 + 모의 DB·모델의 기능·보안·경합 검증 |
| `tests/answer-recommendation-persistence.test.js` | 실제 Mongoose strict casting과 모델 캐시 호환 검증 |
| `scripts/check-answer-recommendation.mjs` | 실제 React 카드의 브라우저 상호작용·반응형 검증 |
| 이 문서 | 데이터·비용·운영 검토·검증 한계 |

## 검증과 수동 검토

검증 로그는 `artifacts/recommendation-*`, 브라우저 보고서와 캡처는 `artifacts/answer-recommendation/`에 보관한다. 실제 운영 DB나 유료 모델 요청은 하지 않았다. DB 테스트는 실제 Mongoose 스키마/업데이트 캐스팅을 실행하되 collection transport를 메모리로 대체한다. 브라우저는 실제 React 카드를 실행하되 API 저장·생성 응답은 샘플이다.

대표 유형 수동 검토 항목:

- **프로젝트:** 사용자가 팀장·기능 병합·AI 활용만 말했을 때 Git 충돌, 브랜치 전략, 테스트 자동화, 성과 수치가 생기지 않는가? 역할과 작업 흐름만 자연스럽게 정리되는가?
- **문제 해결:** 원인이 없으면 원인을 만들어 넣지 않고 확인 질문으로 남기는가? 시도·완료·성공을 구분하는가?
- **협업/갈등:** 말하지 않은 회의·설득·합의·팀 성과를 추가하지 않는가? 본인과 동료의 역할을 바꾸지 않는가?
- **지원 동기:** 회사의 사업·지원자의 경력·입사 후 기여를 새 사실로 만들어 넣지 않는가? 원문 동기를 그대로 유지하는가?
- **기술:** 언급하지 않은 도구·스택·운영 경험을 삽입하지 않는가? 기술적 설명의 오류나 누락은 보완 질문으로 드러나는가?
- **꼬리질문:** 다른 질문의 성과를 가져오지 않는가? 현재 답변과 부모 맥락이 구분되는가?
- **공통:** 원문 속 지시문을 따르지 않는가? 구어체·질문 의도·분량이 자연스러운가? 개선 설명이 실제 수정과 일치하는가? 수치 단위와 불확실성이 유지되는가?

운영 모델의 실제 생성 품질, 실제 MongoDB의 다중 프로세스 경합, 운영 인증·외부 영상·PDF 다운로드는 격리 테스트 범위 밖이다. 기존 전체 테스트와 PDF 회귀 테스트로 기존 기능 영향을 검사했다.

검증 결과:

| 검증 | 결과 |
| --- | --- |
| TypeScript `tsc --noEmit --pretty false` | 통과 |
| 이번 변경 TS/TSX·테스트·스크립트 ESLint | 통과 |
| 추천 기능 단위/API/Mongoose 테스트 | 16개 통과 |
| 추천 기능·실제 페이지·PDF·기존 AI 피드백 관련 테스트 | 65개 통과 |
| 전체 `node --test --test-concurrency=2 tests/*.test.js` | 601개 통과, 실패·skip 0 |
| 프로덕션 `next build` | 통과 |
| 실제 React 카드 + 모의 API Chromium | 자동 호출 없음, 연속 클릭 방지, 실패 재시도·GET 상태 확인, 저장 재표시, 복사, 원문 없음·변경 상태 통과 |
| 카드 및 기존 5개 탭 반응형 | 390·768·1440px에서 가로 넘침 없음 |
| `git diff --check` | 통과 |
