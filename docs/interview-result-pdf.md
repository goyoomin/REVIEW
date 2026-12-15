# 면접 결과 PDF 다운로드 및 보고서 구성

2026-11-18: 현재 양식은 `layout-v4`다. 아래는 이전 v3 작업 기록이다.
현재 코드와 검증 방법은 [v4 개선 보고서](interview-pdf-layout-v4.md)를 참조한다.

## 이전 구성

상세 페이지의 기존 `PDF 다운로드` 버튼과 `GET /api/records/[id]/pdf`를 유지한다.
이번 개선은 PDF 데이터 표시 모델, 템플릿, 검증에 한정한다. 인증·소유권 검사,
API 응답, DB 스키마, 저장 점수, 분석·STT·GPT, 기존 화면은 변경하지 않는다.
PDFKit과 프로젝트에 포함한 Noto Sans KR(SIL OFL 1.1)을 계속 사용하며 새 의존성은 없다.

1. **면접 종합 평가**: 읽기 쉬운 제목, 일시·유형·상태, 큰 종합 점수,
   내용·음성·비언어 점수, 실제 총평, 강점·개선점 2열.
2. **역량 및 전달 습관**: 6개 기존 역량의 100점 기준 수평 그래프,
   음성 점수·SPM·필러 총횟수·침묵 초, 음성 피드백,
   완료된 비언어 관찰 지표와 저장된 피드백.
3. **질문별 면접 피드백**: 실제 질문·답변·질문 점수,
   평가·강점·개선·코칭 및 추가 질문. 필요한 만큼 자동 페이지 나눔.
4. **다음 면접 연습 가이드**: 저장된 nextActions/nextPracticeTips/example 중
   앞의 강점·개선점과 동일하지 않은 실천 방법만 출력한다. 독립적인 마지막 페이지를 강제하지 않는다.

제목 25pt, 종합 점수 36pt, 영역 점수 19pt, 기본 본문 11pt이다.
흰색 A4, #047857, 점수 영역의 연한 민트 배경, 진회색 본문과 얇은 구분선을 사용한다.
고정 길이 블록은 실제 폰트로 높이를 측정하고 묶는다. 긴 문단·목록은 자르지 않고 이어 쓴다.
질문은 기본적으로 세 번째 페이지부터 시작한다. 종합 피드백이 매우 길면 앞에서 더 많은 페이지를 사용한다.
페이지 수를 고정하지 않는다. 짧은 레거시 기록은 질문 전용 페이지에 여백이 남을 수 있다.

## 제목과 원본 파일명

현재 모델은 별도 제목 필드 대신 fileName에 사용자 변경 제목도 저장한다.
기존 getInterviewRecordTitle 규칙을 확인하여 사용자 지정 제목은 유지한다.
미디어 확장자가 남아 있는 파일명은 유형에 따른 `영상 면접 평가`, `음성 면접 평가`,
`실시간 면접 평가`로 제목을 표시하고, 파일명은 작은 원본 파일 정보로 한 번만 출력한다.
실시간 자동 파일명은 기존 화면 규칙처럼 숨긴다. 원본 파일명과 기준 기록을 반복하지 않는다.

## 질문 피드백 중복 원인과 처리

코드로 확인된 경로:

- lib/interview-result-normalizer.ts의 buildQuestionResults는 canonical strengths가 없으면
  legacy feedback.questionFeedbacks[].feedback를 strengths의 fallback으로 사용한다.
- lib/interview-result-recompute.ts는 정규화 결과를 createStoredInterviewResult로 저장할 수 있다.
- 기존 PDF는 legacy feedback를 '평가', canonical strengths를 '강점'으로 모두 출력했다.

따라서 같은 문장이 두 필드에 보존된 기록에서는 중복 표시가 가능하다.
PDF 전용 모델에서 두 필드의 동일 문장을 비교해 평가에 한 번만 남긴다.
별도로 저장된 진짜 강점은 보존하며 평가를 새 강점으로 생성하지 않는다.
공백·말미 구두점·문자 정규화만 비교에 사용하며, 의미가 비슷하다는 이유로 다른 문장을 삭제하지 않는다.
질문 간에 중복을 제거하거나 다른 질문의 피드백을 복사하지 않는다. 원본 데이터도 바꾸지 않는다.

레거시 단일 질문은 저장된 전체 답변을 복원한다. 여러 질문이 있고 질문별 답변이 없으면
전체 STT를 모든 질문에 복제하지 않는다.

## 점수와 지표

- 기존 buildRecordScoreSummary/buildDetailScoreSummary를 그대로 사용한다.
  PDF에서 새 종합 점수나 평가를 정의하지 않는다.
- 기존 화면의 저장 점수 검증 결과, 분석 상태, 실제 0점과 결측 정책을 유지한다.
- 역량/비언어 관찰 지표도 정수로 강제 반올림하지 않고 기존 소수 값을 최대 소수 한 자리로 표시한다.
- 질문별 점수는 그 질문의 저장 점수이다. 종합·영역·질문 점수를 서로 맞추지 않는다.
- SPM은 lib/speaking-speed.ts의 calculateSPM 정의에 맞춰
  '발화 시간 1분당 한국어 음절 수'라고 설명한다.
- 필러워드는 저장된 총횟수이다. 분당 빈도를 새로 계산하지 않는다.
- 완료·대상 여부를 확인한 비언어 관찰 지표만 표시하며 감정/자신감으로 해석하지 않는다.

최초 디자인 개선은 격리된 fixture로 검증했지만, 후속 다운로드 경로 점검에서는
Downloads의 실제 원본 파일과 동일 기록의 후속 파일을 발견했다.
사용자가 직접 원본 계정으로 로그인한 Chromium에서 localhost:3000의 실제 상세 화면 버튼을
클릭하여 받은 PDF까지 검증했다. 해당 기록의 72.6 / 57.1 / 84.4 / 91.8,
297 SPM, 필러 4회, 질문 점수 71.9 / 72.1 및 역량 6개가 일치했다.
DB는 해당 지정 기록만 읽기 전용으로 확인했고, 다운로드 전후 전체 기록 해시가 동일했다.
이 수치를 PDF 생성 코드에 하드코딩하지 않았다. 자세한 실행 증거는
interview-pdf-download-verification.md에 기록한다.

## 다운로드와 배포 유지

기존 getCurrentRecordOwner/getRecordOwnerFilter를 유지한다. 미로그인 401,
잘못된 ID 400, 타인/없는 기록 404, 실패 JSON 500이다.
별도 비언어 조회도 세션 userId와 기록 ID를 검사한다.
PDF 응답은 private/no-store, application/pdf, attachment, nosniff이다.
클라이언트는 HTTP/MIME/크기/%PDF- 시그니처를 검사하고, 중복 요청을 막는다.
현재 공통 양식 버전은 layout-v3이다. 요청 쿼리 template, X-REVIEW-PDF-Template 응답 헤더,
PDF 메타데이터와 바닥글을 일치시킨다. 클라이언트는 다른 양식 응답을 다운로드하지 않는다.
X-REVIEW-PDF-SHA256 헤더는 해당 응답 바이트의 해시를 제공한다.
파일명은 `REVIEW_면접결과_YYYY-MM-DD_<기록 해시 8자>.pdf`이며 한국 시간의 실제 면접 생성일이다.
날짜가 없으면 날짜미상이다. 내부 사용자 ID·기록 ID·스토리지 URL은 보고서 메타데이터에 넣지 않는다.
답변 본문 자체에 사용자가 포함한 개인정보는 실제 답변의 일부로 출력된다.

Node 런타임, serverExternalPackages의 PDFKit, outputFileTracingIncludes의 폰트·OFL을 유지한다.
추가 환경변수는 없다. Vercel 실제 배포에서 세션, 폰트 포함, 긴 기록의 시간·메모리·응답 제한은 별도 확인한다.

## 검증 자료와 실행

아티팩트는 git 제외 경로 artifacts/pdf-qa에 저장한다.
이전 PDF와 전체 페이지 PNG는 before 하위 폴더에 보존했다.
완료/음성/음성 결측/진행/실패/0점/빈 기록/레거시/긴 질문/중복/긴 종합 평가
11종의 모든 페이지를 PNG로 만들고 육안 확인한다.
자동 검사에는 A4, 글자 범위, 페이지 번호, 전체 저장 문구·점수 보존,
원본 파일명 1회 출력 검사가 포함된다. render-audit.json에는 페이지별 본문 범위가 남는다.

```powershell
node --test tests/*.test.js
node node_modules/next/dist/bin/next build
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js lib/pdf/*.ts tests/interview-pdf.test.js tests/helpers/pdf-fixtures.js scripts/generate-interview-pdf-fixtures.mjs
node scripts/generate-interview-pdf-fixtures.mjs
# 별도 QA 환경에 PyMuPDF 1.26.7 및 Pillow 필요(앱 의존성 아님)
python scripts/render-interview-pdf-qa.py
node scripts/check-interview-pdf-download.mjs
```

검증용 2문항 완료/음성/음성 결측 기록은 4→3페이지, 긴 5문항 기록은 9→8페이지,
0점/빈 기록은 3→2페이지이다. 중복 재현은 3페이지, 긴 종합 평가는 6페이지이다.
질문·피드백을 생략하거나 본문 글씨를 축소하여 줄인 결과가 아니다.
같은 기본 9종은 36→30페이지이며 추가 2종을 포함한 최종 검증은 총 39페이지이다.

최종 실행 결과: 전체 테스트 410/410 통과, tsc --noEmit 통과, 변경 TypeScript/JavaScript 파일 ESLint 통과,
프로덕션 빌드 통과. 전 페이지 렌더링·텍스트 보존·A4·여백·페이지 번호 검사가 통과했고
39페이지를 모두 이미지로 확인하여 글자 깨짐·겹침·잘림을 발견하지 않았다.
기본 2문항 최종 페이지의 본문 하단은 약 752pt로, 짧은 가이드만 별도 페이지에 남지 않는다.
Chromium 1440px·390px 다운로드 회귀 검증도 통과했다.

격리 브라우저 검증은 실제 DownloadPdfButton/CSS를 번들한 Chromium fixture에서
1440px·390px 다운로드, 파일명·바이트, 중복 클릭 방지, HTTP/HTML/빈 파일/위조 PDF/네트워크
오류 및 구버전 양식의 다운로드 차단과 재시도를 검사한다.
추가로 실제 localhost:3000 서비스에 사용자가 직접 로그인한 세션에서 동일 기록 다운로드를
검증했다. 원본/후속/최종 PDF는 각각 71,136/69,732/68,779바이트, 5/5/3페이지였다.
첫 페이지 강점·개선점과 마지막 페이지 질문·연습 가이드를 함께 배치했다.
AI 생성·업로드·Vercel·Safari/iOS·Firefox 또는 실제 휴대폰 전체 흐름 검증은 아니다.

## 이번 개선에서 수정한 파일

- lib/pdf/interview-report-data.ts
- lib/pdf/render-interview-report.ts
- tests/interview-pdf.test.js
- tests/helpers/pdf-fixtures.js
- scripts/generate-interview-pdf-fixtures.mjs
- scripts/render-interview-pdf-qa.py
- docs/interview-result-pdf.md

최초 PDF 기능 개발 때의 다른 미커밋 파일은 그대로 유지했다.
