# RE:VIEW PDF 레이아웃 v4

## 조사와 원인

결과 페이지의 `DownloadPdfButton` → `GET /api/records/[id]/pdf` →
`buildInterviewReport` → `renderInterviewReport` 순서다. 기존 API는 인증·소유권 확인,
기록 조회와 요청 제한 후 PDFKit 결과를 첨부 응답으로 보낸다.

이전 렌더러는 강점·개선점이 245pt 이하면 좁은 2열로 배치했다.
질문 피드백은 66pt 라벨과 12pt 간격을 제외한 폭에 bullet 목록으로 합쳤다.
150pt 이상 문단이나 210pt 이상 그룹은 시작 공간만 확인하고 PDFKit의 자동 분할에
맡겼다. 통계는 실제 줄 수와 무관한 66pt 고정 높이였다. 역량과 질문 앞의 강제
addPage는 앞 페이지의 잔여 공간을 재사용하지 못하게 했다.
연습 가이드에 개별 안내를 합친 feedback.example도 추가되어 중복이 발생했다.
답변 평가에 담긴 긴 답변 인용도 실제 답변과 별개로 다시 출력했다.

## 변경 파일과 구성

- lib/pdf/render-interview-report.ts: 측정 기반 흐름 배치, 넓은 1열 본문,
  동일 척도 막대, 2열 숫자 카드, 분할 답변 카드와 이어지는 질문 표시.
- lib/pdf/interview-report-data.ts: 표시용 긴 인용 참조와 연습 가이드 중복 제거.
- lib/pdf/report-version.ts: layout-v4. 클라이언트·API·PDF가 동일 상수를 사용한다.
- tests/interview-pdf.test.js 및 tests/helpers/pdf-fixtures.js: 장문·결측·중복·특수문자 회귀 사례.
- scripts/generate-interview-pdf-fixtures.mjs: 출력 폴더 인수, 같은 입력 재생성 샘플.
- scripts/render-interview-pdf-qa.py: 전 페이지 렌더링, 텍스트·좌표·겹침·빈 페이지·
  질문 연결·중복·고립된 질문 제목·재생성 안정성 검사.
- scripts/check-interview-pdf-download.mjs: 현재 버전으로 다운로드 UI 회귀 검사.

기존 결과 화면의 #047857, #17251e 및 민트색을 유지한다.
A4 좌우 57pt(20.1mm), 내장 NotoSansKR-Regular.otf, 본문 10.5pt,
줄 높이 약 16.7pt(1.59배), 섹션 제목 16pt, 하위 제목 11.5pt,
질문 13pt, 종합 점수 37pt를 사용한다. 보조 설명은 9pt다.

1. 종합 평가: 브랜드·일시·유형·상태, 큰 종합 점수와 동일 길이 영역 막대,
   전체 폭 총평·강점·개선점.
2. 역량과 말하기 습관: 기존 6역량과 짧은 측정 의미, 음성 점수·SPM·필러·
   침묵의 숫자 카드, 저장된 음성 피드백과 실제 비언어 관찰 지표.
3. 질문별 평가: 번호·점수·질문, 전체 답변 민트 카드, 평가·강점·보완점·
   코칭·추가 질문을 독립 문단으로 출력한다. 질문 개수나 페이지 수를 고정하지 않는다.
4. 연습 가이드: 정확히 중복된 안내만 제거하고 번호로 구분한다. 짧으면 기존
   페이지에 통합하고, 한 페이지에 들어갈 가이드는 묶어 이동한다. 장문은 이어 쓴다.

## 높이 측정과 페이지 분할

heightOfString에 렌더링과 같은 폰트·크기·폭·lineGap을 전달한다.
본문·라벨·패딩·후속 내용의 최소 공간을 합산해 배치한다. 짧은 블록은 가급적
유지하며, 긴 블록은 Intl.Segmenter의 한국어 단어 경계를 후보로 실제 높이를
이진 탐색한다. 공간 활용을 크게 해치지 않으면 문장·문단 끝을 우선한다.
매우 긴 단일 URL 같은 경우에만 grapheme 경계를 사용한다.
고정 글자 수로 자르거나 말줄임으로 생략하지 않는다.

답변 카드가 나뉘면 각 페이지에서 배경과 '실제 답변 · 계속'을 다시 그린다.
질문 제목 다음에 답변 시작 공간을 확보하고, 필요하면 답변 카드를 분할하여
제목이 홀로 남지 않게 한다. 이어지는 피드백의 페이지 헤더에는 질문 번호를 표시한다.
한국어 줄바꿈은 PDFKit의 Unicode wrapping을 사용하며 실제 답변의 빈 문단을 유지한다.
생성이 끝난 뒤 bufferedPageRange의 실제 페이지 수로 푸터를 넣는다.

## 데이터 출처와 기존 기능 보호

| PDF 항목 | 기존 데이터/함수 |
| --- | --- |
| 종합·영역 점수 | buildRecordScoreSummary → buildDetailScoreSummary 및 기존 저장 점수 검증 |
| 6개 역량 | resultAnalysis.competencyScores, 없으면 feedback.metricScores |
| 총평·강점·개선점 | resultAnalysis, feedback의 기존 필드와 레거시 별칭 |
| 질문·실제 답변 | qaPairs, 매칭된 questionResults, 기존 단일 답변 fallback |
| 질문 평가·개선·코칭 | questionFeedbackView/matchQuestionFeedback, questionResults, questionFeedbacks |
| SPM·필러·침묵 | analysis.speakingSpeed/fillerWord/silenceAnalysis |
| 음성·비언어 설명 | feedback.voiceFeedback/nonverbalFeedback |
| 비언어 수치 | analysis.nonverbal 또는 API가 기존에 조회하던 별도 NonverbalAnalysis |
| 연습 안내 | resultAnalysis.nextActions, feedback.nextPracticeTips/example |

내용 50%·음성 25%·비언어 25%, 결측 재정규화, 저장 점수 검증을 변경하지 않았다.
미측정에는 숫자 0이나 막대를 쓰지 않고 실제 저장된 0점은 보존한다.
DB 구조·저장·조회·GPT 생성·인증·다운로드 UI/API는 그대로다.
점수·기간·효과·합격 가능성이나 비언어 심리 해석을 새로 만들지 않는다.
원문과 확인 가능한 긴 답변 인용만 [실제 답변 참조]로 바꾸고 주변 고유 평가를 보존한다.
짧거나 불일치하는 인용은 유지한다. 중복 제거는 생성 시 메모리 안에서만 수행한다.

## 검증 재현

```powershell
npm.cmd test
npm.cmd run typecheck
node node_modules/eslint/bin/eslint.js lib/pdf/*.ts tests/interview-pdf.test.js tests/helpers/pdf-fixtures.js scripts/generate-interview-pdf-fixtures.mjs scripts/check-interview-pdf-download.mjs
node scripts/generate-interview-pdf-fixtures.mjs artifacts/pdf-layout-v4
# PyMuPDF 1.26.7 / Pillow는 QA 도구이며 앱 의존성이 아님
$env:PYTHONPATH = (Join-Path (Get-Location) 'artifacts/pdf-layout-tools')
python scripts/render-interview-pdf-qa.py artifacts/pdf-layout-v4
node scripts/check-interview-pdf-download.mjs artifacts/pdf-layout-v4
git diff --check
```

일반 2문항, 9문항, 매우 긴 질문·답변·피드백, 일부 역량 결측, 비언어 실패,
긴 총평·가이드, 줄바꿈·특수문자, 인용 중복, 음성 전용, 대기·실패·0점·레거시 등
19종의 합성 기록으로 검사한다. 운영 DB·OpenAI·동기화를 호출하지 않는다.
PDF, 모든 페이지 PNG, contact 이미지, manifest.json, render-audit.json, 테스트 로그는
git 제외 경로 artifacts/pdf-layout-v4에 있다. 이전 양식은 artifacts/pdf-qa/before-v4에 보존했다.

동일 입력의 안정성은 PDF 생성시각에 따른 바이트 비교 대신 텍스트 좌표와 렌더링 픽셀
일치를 검사한다. 브라우저 검증은 1440px·390px의 실제 버튼/CSS를 격리된 API 응답과
연결하여 파일명·바이트·연속 클릭·오류 처리·구버전 차단·재시도를 확인한다.

## 2026-11-18 검증 결과

전체 Node 테스트 643개 통과, 마지막 레이아웃 조정 후 PDF 테스트 22개 재검증 통과.
기본 `npm.cmd run typecheck`, 변경 TS/JS의 ESLint, `git diff --check` 통과.
1440px·390px Chromium 다운로드 회귀 검사 통과.
19종 총 91페이지의 이미지 및 전체 페이지 contact sheet를 검토했다.
텍스트 보존·A4·본문 안전 영역·겹침·질문 연결·페이지 번호·빈 페이지·정확 중복·
반복 생성 텍스트 좌표/이미지 일치 검사가 통과했다.

| 주요 시나리오 | 페이지 |
| --- | ---: |
| 일반 2문항 | 4 |
| 매우 긴 질문·피드백 | 8 |
| 긴 답변 포함 5문항 | 12 |
| 9문항 | 7 |
| 일부 역량 결측 / 비언어 실패 | 각각 4 |
| 긴 종합 피드백 / 긴 연습 가이드 | 7 / 5 |
| 줄바꿈·특수문자·소수점 측정값 | 4 |

## 한계

참고 PDF 첨부가 이번 대화에 전달되지 않아 기존 소스와 합성 기록을 기준으로 검토했다.
실제 개인 기록·배포 환경·프린터 출력은 검증하지 않았다. 검증한 한·영·일 문자와
일반 특수문자 외에 Noto Sans KR에 없는 이모지 등 모든 Unicode 글리프를 보장하지는 않는다.
기존 sync-company-jobs 변경과 테스트는 그대로 두었으며 커밋·푸시는 하지 않는다.
