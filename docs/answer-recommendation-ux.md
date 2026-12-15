# AI 추천 답변 UX 및 근거 품질 개선

## 1. 작업 기준과 기존 구조

수정 전 브랜치는 `main`, HEAD는 `6276a17`이었다. 작업 디렉터리는 깨끗했고
`git fetch origin main` 이후 HEAD와 origin/main 차이는 0/0이었다.
커밋·푸시·Vercel 배포는 수행하지 않았다.

- 페이지가 recommendationSource/recommendationView로 질문·실제 답변·현재 피드백을 연결한다.
- AnswerRecommendation은 최초 저장 결과를 표시하고 사용자 클릭에서만 POST를 보낸다.
  확인은 GET이며, 확인된 PROCESSING 상태만 폴링한다. 불확실한 네트워크 결과는 읽기로 조정한다.
- API는 소유권·sourceHash·원문 스냅샷을 검사하고 120초 lease/CAS로 중복 생성을 막는다.
  생성 결과의 DB 저장이 성공해야 COMPLETED를 반환한다.
- 모델 호출은 기존부터 생성 1회와 근거 검증 1회, 최대 2회였다. 별도의 질문별 생성 시도
  2회 카운터는 main에 없었다. 사용자 확인에 따라 기존 두 호출·요청 제한 정책을 유지했다.
- 결과의 recommendedAnswer, improvements(title/reason), missingDetails를 기존 Mixed 필드에 저장했다.
  생성 프롬프트는 사실 보존을 요구했지만 개선 설명의 실제 변경 구절을 저장하지 않았고,
  검증도 전체 설명의 승인 여부만 반환했다. 화면은 이 설명들을 그대로 노출했다.

## 2. 수정 파일과 핵심 함수

| 파일 | 역할 |
|---|---|
| app/interview-results/[id]/AnswerRecommendation.tsx | 완료 응답 검증·상태 배지·변경 근거·보완 가이드 표시 |
| app/interview-results/[id]/detail-layout.module.css | 작은 상태 배지·제목 정렬·변경 근거 펼치기 스타일 |
| app/interview-results/[id]/page.tsx | 기본/꼬리질문의 실제 원문을 추천 컴포넌트에 연결 |
| lib/recommended-answer.ts | 브라우저에서도 사용하는 readRecommendedAnswer, hasChangedEvidence, recommendationPresentation |
| lib/answer-recommendation.ts | 기존 외부 import 계약을 유지하며 타입/읽기 함수를 재사용 |
| lib/generate-answer-recommendation.ts | 기존 생성/검증 프롬프트·스키마 보완, verifiedRecommendationDetails |
| tests/recommendation-quality.test.js | 변경 근거·과장 설명·이미 답한 가이드·이전 데이터 검증 |
| tests/answer-recommendation.test.js | 유효한 생성 후 DB 저장 실패의 완료/저장 오표시 방지 |
| tests/answer-recommendation-persistence.test.js | 선택적인 인용 필드의 실제 Mongoose Mixed 보존 |
| tests/result-page-usability.test.js | 이전 형식 기록의 원본 STT/정리된 전사문 차이 회귀 검사 |
| scripts/check-recommendation-races.mjs | 상태·저장 전 응답 지연·호출·장문·4개 너비 검사 |
| scripts/check-answer-recommendation.mjs | 기존 브라우저 검사의 변경된 버튼명 반영 |
| scripts/check-result-detail-layout.mjs | 실제 변경 근거를 갖춘 저장 결과 fixture |
| docs/answer-recommendation-ux.md | 이 보고서 |

## 3. 생성·저장 상태

| 실제 상태 | 표시 |
|---|---|
| 생성 전 | 연습용 답변 안내와 `AI 추천 답변 받기` |
| POST 대기/서버 PROCESSING | `생성 중` 배지와 로딩, 중복 클릭 차단 |
| 새 POST가 저장된 유효 결과를 반환 | `생성 완료 · 저장됨` |
| 기존 저장 결과/GET 복원/POST가 기존 결과 재사용 | `저장됨` |
| 연결 유실·일시적 조회 오류·잘못된 완료 결과 | 저장을 단정하지 않고 읽기 전용 확인 제공 |
| 실제 실패 | 실패 안내와 `다시 시도` |
| 429 | `요청 제한` 배지와 서버 안내; 자동 재시도 없음 |
| 원문 변경/저장 충돌 | 기존 새로고침 안내와 재생성 차단 유지 |

현재 API에는 클라이언트가 관찰할 수 있는 ‘유효한 생성 완료 → 저장 확인 전’ 중간 응답이 없다.
따라서 저장 중/저장 완료를 임의의 타이머로 연출하지 않는다. POST가 대기 중이면
후보가 서버 메모리에 만들어졌더라도 저장됨을 표시하지 않는다. 실제 API의 COMPLETED가
저장 성공을 뜻하므로 이를 확인한 유효 결과에서만 저장 배지를 표시한다.
sourceHash 불일치나 잘못된 result 형식에는 완료 배지를 표시하지 않는다.

## 4. 보완 가이드

기존 missingDetails 배열을 계속 사용한다. 새 생성 단계에 실제 질문·답변·저장 피드백을
전달하고, 질문 의도에 맞는 행동 중심 안내를 작성하도록 보완했다. 자기소개/지원 동기/
프로젝트/기술/갈등·실패의 고려 항목은 프롬프트의 참고 기준이며 클라이언트의 키워드 분류기가 아니다.
유형이 불명확하면 억지로 분류하지 않는다. 수치나 경험을 만들지 않고, 근거가 불확실하면
‘해당 경험이 있다면’과 같은 조건부 확인 안내를 사용한다.

기존 두 번째 호출에서 각 보완 항목이 질문과 관련 있는지, 이미 충분히 답한 내용을
부족하다고 단정하지 않는지, 존재하지 않는 경험을 전제하지 않는지 판정한다.
거절되거나 검증되지 않은 신규 항목은 표시용 저장 결과에서 제외한다.
화면은 명시적인 `제목: 설명` 형식만 제목과 행동으로 분리하고, 그렇지 않은 예전 질문은
원문대로 표시한다. 별도 입력, 유형별 고정 템플릿, 추가 생성 호출은 없다.

## 5. 실제 변경 설명의 정확성

- 새 improvements의 각 항목에 선택적인 beforeQuote/afterQuote를 연결한다.
  원문과 추천 답변에 실제로 존재하고 서로 다른 구절이어야 한다.
- 기존 의미 검증 호출에서 title/reason이 전체 원문·추천 답변의 실제 변경과 일치하는지
  항목별로 판단한다. 간투어 제거/순서 변경/간결한 표현을 구체적 경험 추가로 설명하지 못하게 한다.
- verifiedRecommendationDetails는 지원되지 않는 설명을 개별적으로 제외한다.
  답변 문장의 근거 검증은 기존대로 엄격하게 유지하며, 답변 자체가 근거 없으면 생성은 실패한다.
  답변은 유효하지만 설명만 부정확하면 답변은 유지하고 해당 설명만 제외한다.
- 화면에서도 실제 전후 구절을 재대조하고 `변경된 표현 보기`에서 인용을 확인할 수 있게 한다.
  원문과 같은 구절이거나 다른 질문의 구절이면 표시하지 않는다.
- 이전 단일 질문 기록은 normalizedTranscript와 rawTranscript가 다를 수 있으므로
  추천 생성의 사실 출처와 같은 원본 STT를 전달한다. 실제 답변을 수정하는 처리는 아니다.
- 타당한 변경이 없으면 설명 배열을 비워도 유효한 추천 답변으로 읽는다.
  공간을 채우기 위한 새 평가나 빈 설명 섹션을 만들지 않는다.

## 6. 기존 저장 데이터 호환

RECOMMENDATION_VERSION, sourceHash 계산, slot, 기존 데이터와 DB 스키마는 그대로다.
필요한 새 정보는 기존 결과의 개선 설명 안에 선택적인 인용 필드로만 추가한다.
따라서 마이그레이션/캐시 강제 무효화/기존 답변 재생성은 없다.
예전 결과는 본문과 보완 질문, 복사 기능을 유지한다. 변경 근거가 없는 예전 개선 설명은
정확한 적용 사실로 제시하지 않으며 그 섹션을 생략한다. 원본 DB의 설명을 삭제하는 것은 아니다.
예전 보완 질문은 새 AI 호출로 재평가하지 않고 중립적인 ‘직접 보완해 볼 내용’에 원문대로 제공한다.

## 7. 유지한 정책과 기능

생성 및 저장 API, 인증/권한, lease/CAS, 원문 변경 방어, 모델 호출 최대 2회,
기존 요청 제한, sourceHash/버전, 복사, 다시 연습 링크와 질문 전환을 유지했다.
모델·타임아웃·토큰 상한·자동 재시도 정책도 그대로다. 사용자 원문, 점수, 피드백과
PDF 생성 로직 및 다른 탭을 변경하지 않았다. 새 의존성이나 API는 추가하지 않았다.

## 8. 검증

```powershell
node --test tests/recommendation-quality.test.js tests/answer-recommendation.test.js tests/answer-recommendation-persistence.test.js tests/result-page-usability.test.js
npm.cmd run typecheck
node node_modules/eslint/bin/eslint.js 'app/interview-results/[id]/AnswerRecommendation.tsx' 'app/interview-results/[id]/page.tsx' lib/recommended-answer.ts lib/answer-recommendation.ts lib/generate-answer-recommendation.ts tests/recommendation-quality.test.js tests/answer-recommendation.test.js tests/answer-recommendation-persistence.test.js tests/result-page-usability.test.js scripts/check-recommendation-races.mjs scripts/check-answer-recommendation.mjs scripts/check-result-detail-layout.mjs
npm.cmd test
npm.cmd run build
node scripts/check-recommendation-races.mjs
node scripts/check-answer-recommendation.mjs
node scripts/check-result-detail-layout.mjs
git diff --check
```

최종 결과는 artifacts/result-detail-ux/recommendation-quality-*.log에 보관한다.
관련 자동 테스트 33개, 전체 테스트 666개, TypeScript, 변경 파일 ESLint 및 프로덕션 빌드를 통과했다.
브라우저 상태/요청/장문 검사 18개, 전체 페이지 레이아웃 48개 사례(1440/1280/768/390px),
기존 추천 답변 브라우저 회귀 검사가 통과했다. 별도 자동 검사에서는 간투어만 제거,
순서 변경, 표현 간결화, 경험 부족, 이미 답한 역할, 기술 질문의 무관한 가이드,
자기소개/지원 동기, 맞지 않는 설명 거절과 구형 저장 결과 호환을 확인한다.

## 9. 화면 자료

- quality-before-generation.png: 생성 전
- quality-generating-before-save.png: 저장 응답이 오기 전 생성 중
- quality-generated-saved.png: 생성 및 저장 완료 응답 후
- quality-recommendation-{1440,1280,768,390}.png: 저장 결과·검증된 변경 설명·보완 가이드
- quality-long-answer-390.png: 장문 보존 및 모바일 줄바꿈

위 파일은 artifacts/result-detail-ux 아래에 있다. 390px/데스크톱 대표 화면에서
제목과 배지, 본문, 실제 변경 설명, 직접 보완할 내용, 다음 행동의 구분을 시각 검토했다.

## 10. 한계

실제 React 컴포넌트/CSS와 API·Mongoose 처리 경로를 격리된 모의 HTTP/provider/DB로 검증했다.
실제 사용자 기록의 생성 횟수나 데이터를 소비하지 않았고 유료 모델 호출은 수행하지 않았다.
의미 판정은 기존 AI 검증 호출을 더 세분화한 것이므로 정확성을 수학적으로 보증하지 않는다.
입력과 전후 인용의 실제 존재는 코드가 확인하지만, 설명 의미와 질문별 보완 필요성은 모델의
판정 한계가 남는다. 모의 응답 검사는 필터링·저장·표시 계약을 검증하며 실제 모델 품질 실험은 아니다.
구형 보완 질문은 재생성/재검증하지 않으므로 일부 반복 안내가 남을 수 있다.
