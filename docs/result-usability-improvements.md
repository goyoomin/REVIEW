# RE:VIEW 결과 페이지 사용자 중심 개선

작업 브랜치: `feature/web-upload-page`. DB 수정·마이그레이션·새 AI 호출·패키지 설치·commit·push는 하지 않았다.

## 실제 구현과 데이터 흐름 확인

- `/interview-results/[id]/page.tsx`는 서버 컴포넌트다. 인증·소유권 확인 후 `Transcript`를 직접 조회하고, 임베디드 비언어 결과가 없을 때만 소유자 조건으로 `NonverbalAnalysis`를 조회한다. 5개 탭은 `tab` 쿼리, 질문은 `question`, 재생 시점은 `seek`를 사용한다.
- `qaPairs`에 질문 ID·인덱스·원문·시간·꼬리질문과 그 평가가 저장된다. 과거 단일 질문 기록은 기존 transcript 필드로 복원한다. `question-feedback-view.ts`는 ID 또는 질문 문장과 인덱스로 저장 피드백을 연결하며, 모호한 피드백을 다른 질문에 붙이지 않는다.
- `/api/feedback`의 기존 생성 lease 흐름에서 `lib/feedback.ts`가 Responses 요청을 수행한다. `feedback-narrative.ts`가 질문 연결·원문 인용·수치 등을 검증한다. `feedback.questionFeedbacks`의 `feedback`·`improvement`와 `resultAnalysis.questionResults`를 재사용했다. 현재 생성 스키마는 질문별 독립 강점·완성형 개선 답변을 보장하지 않는다. 없는 강점이나 경험을 생성하지 않았다.
- AI 프롬프트는 실제 질문·답변과 관측 지표만 사용하고, 없는 프로젝트·성과·수치를 금지한다. `evidenceQuote` 검증 후 인용은 평가 문장에 포함된다. UI에서 해당 답변에 존재하는 인용만 별도로 확인할 수 있게 했다. 프롬프트·호출 수·모델 설정은 바꾸지 않았다.
- 점수는 규칙 기반이다. 내용은 질문 적합도·구조·구체성·핵심 전달력, 음성은 유창성·속도, 비언어는 기존 관측·신뢰도 정책을 사용한다. `feedback.ts`, `interview-result-recompute.ts`, `detail-score-summary.ts`의 기존 50/25/25 및 가용 영역 재정규화를 유지했다. 종합점수가 높은 경우에도 내용 점수가 그보다 낮으면 질문별 보완점을 함께 보도록 안내한다.
- SPM은 `speaking-speed.ts`에서 한글 음절·영문자·숫자 개수 / STT 구간 시간 합계(분)다. 시간 없이는 텍스트 길이로 추정한다. 현재 설정은 230 미만 느림, 320 이하 적정, 370 이하 다소 빠름, 그 초과 빠름이며 참고 범위는 250~320이다. 과거 기록에 현재 기준을 소급 적용하지 않고 저장된 평가 설명만 표시한다. 기존 record-insights의 120~180 기본 대체 문자열은 결과 페이지에서 더 이상 권장 범위로 노출하지 않는다.
- 필러는 `filler-words.ts`의 전사문·문맥·구간 기반 탐지다. 0회일 때 낮음으로 처리하는 기존 규칙은 정확도 확률이 아니다. 침묵은 `silence-analysis.ts`의 STT 구간 사이 0.5초 이상 간격이며 1.5초·3초 기준 분류가 존재한다. 탐지/신뢰도, 미측정/관측 0을 구분했다.
- 비교 대상은 같은 소유자의 현재 기록보다 이른 최근 제한 개수이며 같은 질문·직무로 우선 정렬한다. 기존에는 필러 미분석을 0으로 포함하고, 영역·비중·정책 차이를 걸러내지 않았다. `compareInterviewDiagnostics`의 저장 추적 정보를 재사용해 지표별 유효 표본만 산술평균한다. 기준 미확인 과거 기록은 열람 가능하지만 평균에서 제외한다. 속도는 실제 구간 시간 기반만, 필러는 동일한 탐지 방식·확인 가능한 신뢰도만 비교한다.
- 기존 연습 CTA는 `/record/upload`와 `/record/live`다. 질문·프로필 자동 복제는 기존에 없으며 추가하지 않았다.
- PDF는 별도 보고서 경로에서 `buildInterviewReport` → `buildRecordScoreSummary` → `buildDetailScoreSummary`를 사용한다. 웹의 동일 점수 검증 경로를 유지했다. PDF 다운로드·기록 이름 수정 컴포넌트와 보고서 생성 코드는 변경하지 않았다. 새 참고 가이드는 웹 복습 UI이며 저장된 AI 피드백이나 PDF의 평가 원문을 대체하지 않는다.

## 발견한 문제와 변경 전후

| 항목 | 변경 전 | 변경 후 |
| --- | --- | --- |
| 총평 | 긴 총평과 여러 피드백 섹션, 연습 근거 숨김 | 강점·우선 보완·다음 행동, 긴 총평 및 추가 피드백 펼치기, 연습 근거 공개 |
| 질문별 답변 | 평가·보완 문장 나열 | 잘한 부분 / 보완 방법 / 평가 이유 순서, 답변에서 확인한 인용, 질문 유형별 참고 정리 순서 |
| 음성 | 0회·낮은 신뢰도 의미 불명확, 공백 단위를 단어로 표기 | 감지 결과와 신뢰도 구분, SPM 산식·시간 추정 한계·어절 설명, 긴 침묵 복습 링크 |
| 분석 실패 | 잔존 음성·비언어 관측이 표시될 수 있음 | 실패/미완료 상태에서 해당 지표 공개를 억제 |
| 비교 | 결측 0 포함 가능, 불명확한 표본과 정책 | 지표별 표본 수·포함 기록·기준 공개, 비교 불가 분리, 증감 중립 표시 |
| 복습 | 클릭한 시점만 선택 표시 | 실제 재생 시점의 질문·꼬리질문 표시, 피드백 왕복 링크, 로딩·실패 안내 |
| 시간 정보 | `Number(null)`이 0으로 변환될 수 있음 | null·빈 값·boolean을 시간으로 해석하지 않음 |

## 변경 파일

- `app/interview-results/[id]/page.tsx`: 탭 구성, 질문 피드백, 음성 설명, 비교 데이터 연결, 결측 시간 처리.
- `app/interview-results/[id]/FeedbackOverview.tsx`: 핵심 요약·우선순위·상세 접기.
- `app/interview-results/[id]/NextPracticePlan.tsx`: 낮은 점수 기반 선정 이유 설명.
- `app/interview-results/[id]/ScoreSummary.tsx`: 종합 대비 내용 점수 해석.
- `app/interview-results/[id]/SourceMediaExperience.tsx`: 현재 재생 구간·피드백 링크.
- `app/interview-results/[id]/ResultMediaPlayer.tsx`: 재생 시간 전달·로딩·오류 안내.
- `app/interview-results/[id]/detail-layout.module.css`: 재생 중 구간 표시.
- `lib/question-feedback-view.ts`: 답변 대조 인용·유형별 참고 정리 순서.
- `lib/result-comparison.ts`: 읽기 전용 비교 가능성·지표별 평균.
- `tests/result-usability.test.js`, `tests/result-page-usability.test.js`: 비교·질문·5탭·결측·실패 회귀 테스트.
- `scripts/check-result-usability.mjs`, `scripts/check-result-media-usability.mjs`: 격리 데이터 브라우저 검증.
- 이 문서. 검증 로그와 캡처는 `artifacts/result-usability*`에 저장한다.

## 검증 범위와 남은 한계

TypeScript, 수정 코드 ESLint, 관련 테스트, 전체 테스트, 프로덕션 빌드를 실행했다. 첫 전체 실행에서는 별도 프로세스를 쓰는 기존 metadata 테스트가 15초 제한으로 실패했고, 단독 6개 재실행은 통과했다. 이후 전체 테스트 동시 실행 수를 2로 제한해 검증했다.

| 검증 | 실제 결과 |
| --- | --- |
| `node node_modules/typescript/bin/tsc --noEmit --pretty false` | 통과 |
| 수정 TS/TSX·테스트·검증 스크립트 ESLint | 통과 |
| 관련 테스트 | 60개 통과 |
| `node --test --test-concurrency=2 tests/*.test.js` | 최종 585개 통과, 실패·skip 0 |
| `node node_modules/next/dist/bin/next build` | 최종 프로덕션 빌드 통과 |
| 5탭 × 390·768·1440px | 15개 화면 가로 넘침 없음, 단일·실패·과거 기록 추가 확인 |
| 실제 클라이언트 미디어 복습 | 로컬 WAV 질문·꼬리질문 시점 이동과 현재 구간 표시, 원본 없음·재생 실패 안내 통과 |
| `git diff --check` | 통과 |

실제 페이지의 서버 렌더와 모듈 CSS를 샘플 데이터로 Chromium 390·768·1440px, 5개 탭에서 확인했다. 이는 인증·DB·전체 앱 hydration을 포함한 운영 E2E 검증은 아니다. 기존 PDF 회귀 테스트는 점수·원문·실패·과거 기록·다운로드 관련 계약을 검사한다. 운영 계정의 실제 다운로드와 외부 저장 영상은 이번 작업에서 접근하지 않았다.

과거 기록의 정책·생성 출처가 없으면 이를 복원하거나 추측하지 않는다. 비교 가능 기록이 적거나 없어질 수 있으며 이유와 수를 표시한다. 강점·근거가 별도로 저장되지 않은 질문에는 해당 정보의 부재를 알린다. 참고 정리 순서는 새로운 AI 평가나 사용자의 완성 답변이 아니다.
