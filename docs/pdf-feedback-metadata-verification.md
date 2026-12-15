# PDF 중복 제거와 분석 메타데이터 저장 경로 검증

## PDF 수정

`lib/pdf/interview-report-data.ts`의 읽기 전용 정규화만 변경했다. PDF 렌더러, layout-v3, 버튼·다운로드 라우트, 폰트, 페이지 번호, 점수 산식은 변경하지 않았다.

유효한 `resultAnalysis.strengths/improvements`와 `feedback.strengths/improvements`의 개별 항목을 우선한다. 단수 `feedback.strength/improvement`가 해당 배열을 공백으로 합친 호환값이면 추가하지 않는다. 배열이 없거나 비어 있거나 유효한 문자열이 없으면 단수 필드를 사용한다.

단수 필드에 독립적인 문장이 있는 경우 정확히 이미 포함된 문장만 제외하고 독립 문장은 보존한다. 문장 부호가 없어 구분을 확정할 수 없는 독립적인 문단은 그대로 남긴다. 의미 유사도 판단, 감정 분석, 원문 재작성은 수행하지 않는다. 정규화는 저장된 값을 바꾸지 않는다.

현재 화면은 `FeedbackOverview`에서 문장 단위 배분을 이미 사용한다. PDF는 기존에 배열과 단수 합본을 별도 항목으로 취급했으므로 화면과 달리 목록 뒤에 합본 문단이 남을 수 있었다. 독립된 저장 문장을 보존하므로 배열 우선 처리 때문에 중요한 내용을 일괄 숨기지 않는다.

## 실제 기록 확인

사용자가 지정한 `6ae0f5039232841c42784cea`를 native MongoDB 드라이버로 **읽기만** 수행하고, 같은 메모리 스냅샷에 HEAD의 이전 PDF 구성 함수와 수정된 함수를 적용했다. 원문·개인정보·토큰은 출력하거나 QA 파일로 저장하지 않았다.

| 항목 | 이전 | 수정 후 |
| --- | --- | --- |
| 보고서 코드 | ed533642 | ed533642 |
| 강점 항목 | 3 | 2 |
| 개선점 항목 | 6 | 5 |
| 질문별 피드백 | 기존 값 | 동일 |
| 점수·총평 | 기존 값 | 동일 |

조회 전후 DB 문서의 해시도 동일했다. `45d8ff00`은 다른 기록이며 이 결과를 해당 기록에 대한 실측으로 간주하지 않는다. 질문별 피드백 생성이나 GPT 프롬프트는 수정하지 않았다. 인증된 사용자의 실제 브라우저 재다운로드는 이번에 실행하지 않았다.

## 메타데이터 경로 조사

| 단계 | 실제 저장 위치와 보호 |
| --- | --- |
| STT 생성 | `app/api/stt/route.ts`가 실제 바이트 해시인 `inputFingerprint`와 초기 `analysisProvenance`를 `Transcript.create`에 함께 전달한다. mock/실제 경로 각각 새 문서 생성이다. |
| STT 완료·실패 | `analysisProvenance.stt`, `.voice`, `.association` 등 단계별 경로로 갱신한다. 해시만 계산 실패해도 그 상태를 기록한다. |
| 비언어 시작 | 서버가 발급한 attemptId와 `.nonverbal` 시작 상태를 저장한다. |
| 비언어 완료·실패 | 현재 attemptId·PROCESSING·analysisRevision 조건 아래 원천 결과와 `.nonverbal`, `.content`, `.aggregation`을 같은 갱신에 저장한다. 다른 단계의 출처 전체를 교체하지 않는다. |
| GPT 피드백 | feedback lease와 함께 `feedback` 및 `analysisProvenance.feedback`를 저장한다. 파생 결과 저장은 revision 조건으로 `.content`, `.aggregation`을 갱신한다. |

기록 생성 시각과 STT·비언어·피드백 완료/저장 시각은 서로 다르다. 정상 진행 중에는 초기 PENDING 값이나 단계별 미완료 값이 존재할 수 있다. 하지만 현재 생성 경로는 해시·초기 출처를 첫 생성 요청에 포함하므로, 완료 기록에서 두 필드가 전부 없는 현상을 정상적인 완료 시점 차이로 설명할 수는 없다.

현재 `models/Transcript.ts`는 두 필드를 선택적 `Schema.Types.Mixed`로 허용한다. strict mode에서도 하위 버전·설정·출처 값이 유지된다. 선택적 필드이므로 과거 기록을 hydrate할 때 현재 버전을 채우거나 저장을 요구하지 않는다.

## 캐시 원인: 확인된 범위와 한계

실제 개발 서버의 오래된 모델 인스턴스가 원인인지는 **미확정**이다. 실행 중인 서버의 모델 상태를 노출할 기존 읽기 전용 진단 경로가 없으며, 이를 확인하려고 새 API를 만들거나 운영 기록을 시험 쓰기하지 않았다.

격리된 프로세스에서는 다음을 재현했다.

1. 과거 스키마로 `Transcript` 모델을 먼저 등록한다.
2. 현재 `models/Transcript.ts`를 로드하고 다시 로드한다.
3. `models.Transcript || model(...)`이 기존 인스턴스를 재사용한다.
4. 실제 Mongoose 검증·strict casting을 거치면 본문은 저장되지만 새 해시·출처 필드는 생성 및 갱신 요청에서 제외된다.

반대로 두 번 독립적으로 시작한 신규 Node 프로세스에서는 현재 스키마가 생성·갱신 메타데이터를 유지하고 정상적인 모델 재사용도 유지했다. 이 테스트는 실제 Mongoose와 메모리 드라이버를 사용하며 MongoDB에 연결하지 않는다.

실제 개발 서버 원인에 대한 증거 없이 모델 삭제·강제 재컴파일·HMR용 분기·스키마 변경을 도입하지 않았다. **모델 초기화 코드는 수정하지 않았다.** production의 재사용 방식도 유지한다.

실행 중인 Next 개발 서버를 중단/재시작하여 실제 분석을 수행하지는 않았다. 따라서 별도 Node 프로세스의 초기화 검증을 실제 Next 서버 재시작 후 저장 성공으로 보고하지 않는다.

## 검증

`tests/transcript-metadata-persistence.test.js`는 실제 Mongoose 컬렉션 드라이버만 메모리 함수로 대체한다. 문서 생성 검증, strict casting, 타임스탬프, 소유자/lease/attemptId/revision 필터는 실제 라이브러리를 통과한다. 신규 필드 저장, 단계별 보존, 오래된 갱신 거부, 과거 기록의 메타데이터 미생성, 신규 프로세스 초기화를 확인한다. 실제 MongoDB 서버의 동시성과 내구성을 증명하는 테스트는 아니다.

기존 STT API 테스트는 요청에 해시·단계 메타데이터가 포함되는지 확인한다. 비언어 및 피드백 API 테스트에는 다른 단계의 출처·해시·스냅샷을 보존하는 검사를 추가했다. 기존 P1/P2 경쟁 상태 테스트를 유지한다.

```powershell
node --test tests/transcript-metadata-persistence.test.js tests/stt-provenance-api.test.js tests/nonverbal-attempt-race.test.js tests/feedback-recovery.test.js tests/interview-pdf.test.js
node --test --test-reporter=spec tests/*.test.js
node node_modules/typescript/bin/tsc --noEmit
node node_modules/next/dist/bin/next build
```

최종 결과: 관련 테스트 52개, 전체 테스트 **539개 모두 통과**(실패·skip 0). TypeScript, 변경 JS/TS 파일 ESLint, 프로덕션 빌드 통과.

격리 PDF 12종 **42페이지**를 모두 이미지로 렌더링했다. A4, 한글 텍스트 보존, 페이지 번호, 가로·세로 잘림 검사가 통과했다. 별칭 중복 재현 PDF는 3페이지이며 강점 2개·개선점 5개가 각각 한 번만 출력되는 텍스트 검사도 통과했다. 중복 재현 PDF 전 페이지 및 긴 답변 마지막 4페이지의 연락 시트를 시각적으로 확인했다. 나머지 페이지까지 전부 육안 확인한 것으로 보고하지 않는다.

## 변경 파일

- `lib/pdf/interview-report-data.ts`
- `tests/interview-pdf.test.js`
- `tests/transcript-metadata-persistence.test.js`
- `tests/feedback-recovery.test.js`
- `tests/nonverbal-attempt-race.test.js`
- `tests/helpers/pdf-fixtures.js`
- `scripts/render-interview-pdf-qa.py`
- 이 문서

## 실제 신규 분석에서 남은 확인

완전히 재시작한 개발 서버에서 로드된 모델의 두 경로 존재 여부를 먼저 확인하고, 별도 승인한 격리 분석 1건에서 처음 생성 직후 해시·초기 출처, STT 완료 후, 비언어 완료 후, 피드백 완료 후 값을 비교해야 한다. 이때 `.feedback.versions.prompt`와 `.feedback.narrative`가 같이 저장되는지 확인한다. 실제 새 분석은 비용 및 외부 쓰기 승인이 필요하므로 이번에는 실행하지 않았다. 과거 누락 메타데이터를 추정하거나 소급 생성하지 않는다.
