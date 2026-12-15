# 실제 PDF 다운로드 경로 검증 — 2026-10-27

## 확인된 원인과 한계

수정 템플릿이 실제 라우트에 연결되지 않았다는 문제는 발견되지 않았다.
코드와 실행 중 개발 번들 모두 같은 lib/pdf/render-interview-report.ts를 사용했다.
당시 개발 서버는 템플릿 수정 이후 시작된 next dev 프로세스였다.
정적 PDF/Blob 재사용, 생성 실패 시 이전 파일 반환, 다른 PDF API 호출도 없었다.
기존 요청은 cache:no-store, 라우트는 force-dynamic 및 private/no-store였다.

실제 Downloads 폴더에서 확인한 파일은 다음과 같다.

| 파일 | 바이트 | PDF 내부 생성 시각(한국 시간) | 페이지 |
| --- | ---: | --- | ---: |
| fb819d80 원본 | 71,136 | 17:56:08 | 5 |
| fb819d80 (1) | 69,732 | 18:22:23 | 5 |
| 이번 실제 버튼 다운로드 | 68,779 | 19:00:23 | 3 |

원본은 이전 텍스트 양식이고, 후속 (1) 파일은 이미 큰 점수 영역·원본 파일명 1회 표시·
중복 제거가 적용된 개선 양식이었다. 두 파일의 해시는 다르다.
따라서 보고된 '두 파일이 모두 71,136바이트이고 동일 해시' 현상은 발견한 두 파일에서는
재현되지 않았다. 어떤 별도 경로의 파일 두 개가 비교됐는지는 단정하지 않는다.

확실하게 발견한 미완료 사항은 이전 QA가 실제 기록의 긴 강점·개선점·연습 가이드 분량을
검증하지 못했다는 점이다. 실제 후속 파일은 여전히 5페이지였고, 강점·개선점이 2페이지,
연습 가이드가 5페이지로 밀렸다. 이번에는 이 동일 기록으로 배치를 수정하고 실다운로드까지 확인했다.
로그인 검증 중 다른 계정의 요청은 404로 차단됐으며, 사용자가 다른 계정으로 로그인했음을
확인했다. 원본 계정으로 재로그인한 뒤에는 정상 200을 확인했다. 소유권 검사는 변경하지 않았다.

## 실제 호출 경로

1. app/interview-results/[id]/page.tsx
2. app/interview-results/[id]/DownloadPdfButton.tsx
3. GET /api/records/[id]/pdf?template=layout-v3
4. app/api/records/[id]/pdf/route.ts — 세션·ID·소유권 확인 후 DB 읽기
5. lib/pdf/interview-report-data.ts — 기존 읽기 전용 표시 모델
6. lib/pdf/render-interview-report.ts — PDFKit 문서 생성
7. application/pdf + attachment 응답 → 브라우저 Blob 다운로드

요청·응답·PDF에 공통 버전 layout-v3를 추가했다. 응답 X-REVIEW-PDF-SHA256는
실제 응답 바이트의 SHA-256이며, 브라우저 저장 파일과 일치하는지 검증한다.
다른 버전 응답은 클라이언트가 다운로드하지 않는다. 실패 시 과거 파일로 대체하지 않는다.

## 실다운로드 증거

사용자가 직접 로그인한 Chromium의 실제 상세 화면 버튼을 클릭했다.
인증 모킹·가짜 JWT·저장된 정적 PDF 응답으로 대체하지 않았다.

- Origin: http://localhost:3000
- HTTP: 200, Content-Type: application/pdf
- Cache-Control: private, no-store, max-age=0
- 요청 template 및 응답 X-REVIEW-PDF-Template: layout-v3
- 파일: artifacts/pdf-qa/live-path/actual-button-download.pdf
- 바이트: 68,779
- SHA-256: 08b7ad16d4d50be44f5191ca9ffda7af94879a7c53f72af6863dd042da285b83
- 서버 응답 해시와 브라우저 저장 파일 해시: 일치
- 원본 SHA-256: a6375ed74070885c87594c03430c38d317f7a199c2904e7ae8d9f0ca69910041
- 이전 후속 파일 SHA-256: f43776c0f137c6d9ee1ac015a6f0c2cb0348254bd1016ea483b785ebe866e8ae

PDF에는 생성 시각 등이 포함되므로 해시 차이만으로 디자인 반영을 판단하지 않는다.
텍스트·점수·메타데이터·페이지 배치도 함께 검증했다.

## 실제 데이터 및 페이지 검사

종합/내용/음성/비언어 72.6/57.1/84.4/91.8,
역량 39.6/66/50.9/72/74.6/94.1,
297 SPM, 필러 4회, 질문 점수 71.9/72.1을 대조했다.
같은 질문의 평가·강점 복제 문구는 제거하고, 두 질문에 각각 저장된 평가 자체는 보존했다.
원본 파일명은 2회에서 1회로 줄었다. 모든 저장된 피드백·답변·다음 연습 제안을 보존했다.

| 페이지 | 확인 |
| --- | --- |
| 1 | 큰 종합·영역 점수, 총평, 강점·개선점이 한 페이지에 표시 |
| 2 | 역량 6개와 음성·비언어 지표·저장 피드백을 함께 표시 |
| 3 | 질문 2개와 다음 면접 연습 가이드가 함께 표시, 본문 하단 약 777pt |

3페이지를 모두 PNG로 렌더링해 육안으로 확인했다. A4·한글·전체 텍스트 보존·페이지 번호·
여백 검사도 통과했다. 글자 크기를 축소하지 않고 헤더/점수 영역 높이와 문단 간격을 조정했다.
페이지 수를 전역적으로 고정하지 않는다.

다운로드 전후 지정 Transcript 전체 문서의 SHA-256은 동일했다.
DB 쓰기·분석 호출·점수 변경·스냅샷 수정은 없다.

## 검증 결과

- 전체 테스트 410/410 통과
- 변경 파일 ESLint 통과
- 프로덕션 빌드 통과
- TypeScript tsc --noEmit 통과
- 격리 Chromium 1440px/390px, 구버전 양식 및 오류 응답 차단 검사 통과
- 실제 익명 다운로드 요청 401, 다른 계정 404, 원본 계정 200
- 실제 HTTP 다운로드 응답과 저장 파일 해시 일치

실행 결과: artifacts/pdf-qa/final-check-results.json,
live-path/actual-button-download-audit.json, actual-pdf-layout-audit.json, owned-read-audit.json.
해당 아티팩트에는 실제 답변이 포함되므로 git에서 제외한다. 비밀번호·쿠키는 저장하지 않았다.
Vercel 배포, Safari/Firefox 및 실제 모바일 기기 검증은 수행하지 않았다.

## 이번 점검에서 변경한 파일

- lib/pdf/report-version.ts
- lib/pdf/render-interview-report.ts
- app/api/records/[id]/pdf/route.ts
- app/interview-results/[id]/DownloadPdfButton.tsx
- tests/interview-pdf.test.js
- scripts/check-interview-pdf-download.mjs
- scripts/check-live-pdf-download.mjs
- scripts/inspect-owned-pdf-record.mjs
- scripts/verify-live-pdf-output.py
- docs/interview-result-pdf.md
- docs/interview-pdf-download-verification.md
