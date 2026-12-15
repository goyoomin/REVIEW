# 신규 피드백 생성 품질 개선 2차

기존 기록을 다시 평가하지 않고 신규 생성 요청의 프롬프트, 로컬 검증, 대체 안내 및 출처 기록만 변경한다. 운영 DB·Blob·실제 OpenAI 호출은 수행하지 않았다.

## 생성 흐름

`/api/feedback`의 소유권 확인 및 생성 lease → 기존 모델에 Responses 요청 1회 → JSON 파싱 → `normalizeNarrative` → 기존 규칙 점수와 결합 → 기존 lease 조건부 저장 및 revision 재계산.

추가 모델 호출이나 애플리케이션 재시도는 없다. OpenAI SDK의 기존 전송 재시도 기본 동작도 변경하지 않는다. 평가할 원문이 없으면 생성 호출을 생략한다. 파싱 실패·빈 응답·128,000자를 초과한 응답은 로컬 대체 안내를 사용한다.

## 프롬프트와 검증

- `summary`: 전체 특징 요약. 목록 재복사 및 점수 기여도 추정 금지.
- `strengths`: 긍정적으로 확인한 요소만. 실제 답변의 인용 근거가 필요하며 빈 배열을 허용한다.
- `improvements`: 확인된 보완점과 근거.
- `nextPracticeTips`: 다음 연습에서 실행할 행동. 분석 문장의 반복을 피한다.
- `questionFeedbacks`: 해당 질문의 의도, 해당 답변 평가, 수정 방향. 일반 평가를 강점으로 사용하지 않는다.
- `voiceFeedback` / `nonverbalFeedback`: 입력된 관측 지표의 범위 안에서만 설명한다.

문자열 타입·길이·제어문자·배열 요소 및 개수, 명백한 부정 강점, 일부 미측정 단정, 인용과 숫자의 원문 존재 여부를 검사한다. 정확히 같은 문장은 앞선 적합한 필드에 남긴다. 유사도만으로 의미가 비슷한 유효 문장을 삭제하지 않는다.

질문 연결은 유일한 ID 또는 `questionIndex + questionText`를 함께 사용한다. ID가 있으면 모순된 ID를 다른 기준으로 우회하지 않는다. 중복 응답은 모호한 것으로 처리한다. `insufficient_timing`, 답변 없음, 필러뿐인 답변에는 구체적 질문 평가를 붙이지 않는다. `evidenceQuote`는 해당 답변에 실제 존재하는 6~160자 구절이어야 한다. 근거가 일반 평가에 이미 없다면 검증된 인용을 함께 표시한다.

이 검증은 사실성 전체를 보증하는 의미 분석기가 아니다. 실제 구절을 인용해도 그 해석 전체가 타당한지는 별도 품질 평가가 필요하다. 인용 없는 올바른 의역이나 보수적인 검사에 걸린 문장도 대체될 수 있다. 규칙의 검증 성공은 실제 사람의 행동·성과가 사실임을 인증하지 않는다.

구조화 출력은 공식 문서와 설치 SDK에서 검토했으나 이번에는 새 요청 설정을 강제하지 않았다. 환경에서 지정하는 기존 모델 및 생성 설정을 유지하면서 로컬 검증을 적용한다. 참고: [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses).

## 대체 안내 합성 사례

이전에는 지원 동기와 자기소개에 동일한 ‘질문 핵심 의도에 맞춘 결론과 근거를 더 선명하게…’ 문장이 사용될 수 있었다.

현재 합성 테스트의 지원 동기 답변은 ‘서비스 API를 개발한 경험을 바탕으로 지원했습니다…’, 자기소개 답변은 ‘저는 팀에서 데이터 모델을 설계한 개발자입니다…’이다.

| 질문 | 검증 실패 시 표시하는 원문 근거 | 별도로 표시하는 정적 연습 방향 |
| --- | --- | --- |
| 지원 동기 | 해당 답변의 API 개발·지원 이유 구절 | 답변에 적은 지원 이유와 실제 경험을 연결해 다시 설명하기 |
| 자기소개 | 해당 답변의 데이터 모델 설계 구절 | 소개한 경험 중 질문과 관련된 한 가지를 선택해 마무리하기 |
| 연결된 답변 없음 | ‘이 질문에 연결된 답변을 확인하지 못했습니다.’ | 질문과 답변 연결 먼저 확인하기 |

대체 안내는 ‘원문 기반 기본 안내’, 행동은 ‘연습 가이드’로 표시한다. 확인하지 못한 강점은 생성하지 않는다. 서로 다른 답변이라도 실제 같은 보완 방향이 필요하면 동일한 가이드를 허용한다. 모든 입력 질문을 안내 대상으로 포함하되, 새로 다루는 질문에 점수를 만들지 않는다.

총평만 반환한 응답은 이전에 `generationSource: openai`, 빈 안내 메시지로 표시될 수 있었다. 이제 총평 출처는 `OPENAI`, 나머지 대체 필드 출처는 `RULES`, 종합 서술 출처는 `MIXED`로 기록하며 기본 안내가 포함되었음을 알린다.

## 출처 저장 및 호환성

모델 스키마를 확장하지 않고 기존 Mixed 필드에 다음을 저장한다.

```text
analysisProvenance.feedback
  versions.prompt = interview-narrative-prompt-v2
  versions.validation = narrative-validation-v1
  narrative
    schemaVersion = 1
    version = narrative-validation-v1
    mode = OPENAI | MIXED | RULES
    fields.<필드명>
      source = OPENAI | RULES | UNKNOWN
      validation = ACCEPTED | EMPTY_ALLOWED | PARTIAL | FALLBACK | REJECTED | UNKNOWN
      reasons = 안전한 사유 코드 목록
      derivedFrom = 단수 호환 별칭의 원본 필드명 (해당 시)
    questions[]
      questionIndex
      feedback / improvement = 필드별 출처·검증 결과
      association = VERIFIED | UNVERIFIED
      evidence = MATCHED | ABSENT | REJECTED
```

`strength`, `improvement`, `example` 호환 필드는 검증한 복수형 필드에서 파생한다. 별도 GPT 주장으로 취급하지 않는다. 메타데이터에는 원문·프롬프트 본문·인용문·인증 정보가 들어가지 않는다.

기존 `generationSource: openai | rules` enum은 유지한다. `openai`에는 일부 검증된 GPT 문장이 사용된 혼합 응답도 포함될 수 있으므로, 완전성은 새 `narrative.mode`와 필드 출처로 판단한다. MIXED 상태는 결과 화면·업로드 완료 화면에서 안내하고 PDF에서는 기존 기본 안내 표시 경로를 사용한다. PDF 템플릿·페이지 나눔은 변경하지 않는다.

API의 선택적 `feedbackProvenance`는 mode, fields, questions, delivery를 제공한다. 저장 결과 재사용은 `delivery: REUSED`로 표시하며 원래 생성 출처를 덮어쓰지 않는다. 과거 메타데이터가 없으면 `UNKNOWN`이며 현재 프롬프트 버전이나 개별 필드 출처를 추정하지 않는다.

## 유지 범위와 비용

내용·음성·비언어 점수, 여섯 역량 산식, 50/25/25 및 결측 재정규화는 변경하지 않는다. 일반 질문 평가를 신규 정규화 결과의 강점으로 복사하지 않으며, 기존 명시적 강점 및 원본 피드백은 삭제하지 않는다. 과거 기록·스냅샷 일괄 수정, 재생성 및 데이터 마이그레이션은 없다.

STT·GPT 모델 선택, temperature/seed 등 기존 미지정 설정, MediaPipe, attemptId 및 revision 보호, 인증·소유권, PDF 레이아웃은 유지한다. 추가 의존성은 없다.

호출 단계 수는 늘지 않지만 역할 지시와 질문별 인용이 늘어 입력·출력 토큰은 증가할 수 있다. 호출당 실제 비용·품질·모델의 지시 준수율은 실제 요청을 실행하지 않았으므로 확정하지 않는다. 기존 SDK 내부 재시도가 발생하면 전송 시도는 한 번보다 많을 수 있다.

동일한 합성 입력으로 실제 요청을 모킹해 비교한 결과, system+user 프롬프트는 이전 1,443자에서 현재 1,892자로 449자(약 31%) 증가했다. 이는 특정 입력의 문자 수이며 실제 토큰 수나 청구액 측정값이 아니다. 질문별 인용으로 출력 길이도 증가할 수 있다.

## 검증 범위

이번 단계 수정 파일: `lib/feedback.ts`, `lib/feedback-narrative.ts`, `lib/feedback-origin.ts`, `lib/analysis/versions.ts`, `lib/interview-result-normalizer.ts`, `app/api/feedback/route.ts`, `app/interview-results/[id]/FeedbackOverview.tsx`, `app/record/upload/step3/page.tsx`, `lib/pdf/interview-report-data.ts`, `tests/feedback-narrative.test.js`, `tests/feedback-provenance.test.js`, `tests/feedback-recovery.test.js`, 이 문서. 작업 시작 전에 존재하던 1차 변경은 유지했다.

합성 응답을 이용한 정상·부분·타입 오류·누락·중복·불일치 ID·가짜/정상 인용·부정 강점·답변 없음·근거 부족·레거시 UNKNOWN·재사용·점수 불변·PDF 표시 테스트를 추가했다. 기존 생성 lease 경쟁 테스트에 필드 출처 저장 및 재사용 검사를 연결했다.

실제 OpenAI 응답 품질, 운영 계정, 외부 업로드, 배포 환경은 이번 검증에 포함하지 않는다. 1차의 결과 화면 구성과 추천·체크리스트는 유지하며, 별도 화면 리디자인을 수행하지 않았다.

최종 실행 결과:

| 검사 | 결과 |
| --- | --- |
| 신규 피드백 검증 단위 테스트 | 25개 통과 |
| 전체 `node --test --test-reporter=spec tests/*.test.js` | 526개 통과, 실패·skip 0개 |
| `node node_modules/typescript/bin/tsc --noEmit` | 통과 |
| 변경 TS/TSX/테스트 파일 ESLint | 통과 |
| `node node_modules/next/dist/bin/next build` | 프로덕션 빌드 통과 |
| HEAD 대비 숫자 계산 함수 AST 비교 | 12개 함수 변경 없음 |

실행 로그와 합성 요청 크기 비교는 로컬 `artifacts/pdf-qa/feedback-v2-*`에 보관했다. 새 Chromium 실사용 검증 및 실제 OpenAI 품질 평가는 실행하지 않았다. PDF는 기존 전체 테스트의 데이터·권한·생성 회귀 범위로 확인했으며 이번 단계에서 전 페이지 시각 검사를 새로 실행하지 않았다.
