# PDF 다운로드 오류 진단

기존 `PDF를 생성하지 못했습니다` 문구는 서버의 생성 실패뿐 아니라 HTTP 오류,
템플릿 불일치, 잘못된 파일 응답, 네트워크 오류에도 동일하게 표시되었다.
따라서 이 문구만으로 특정 원인을 확정할 수 없다.

## 추가한 진단

- 다운로드 버튼: 401/403/404/429, 잘못된 응답 형식, 템플릿 불일치,
  파일 손상 및 네트워크 오류에 각각 다른 안내를 표시한다.
- 브라우저 콘솔: `[interview-pdf] Download failed`에 HTTP `status`와 고정된 `reason`만 남긴다.
- API 터미널: `[interview-pdf] Generation failed`에 `stage`, 오류 종류와
  허용된 파일/네트워크 오류 코드만 남긴다. 예외 메시지, 스택, 원문, URL,
  기록 ID, DB 접속 정보는 추가로 출력하지 않는다.

서버 단계는 `authentication`, `database`, `rate-limit`, `nonverbal-read`,
`report-data`, `render`, `response`이다. `render` + `ENOENT`이면 렌더링 중
필요한 파일을 찾지 못한 경우이며, 로그 없이 폰트 문제로 단정하지 않는다.

## 재현 및 검증

수정한 로컬 페이지를 새로고침한 다음 한 번 다운로드하고 위 두 로그를 확인한다.
사용자 환경의 실패 로그가 아직 없어 이번 변경만으로 원인 해결을 선언하지 않는다.

```powershell
node --test tests/interview-pdf.test.js
npm.cmd run typecheck
node node_modules/eslint/bin/eslint.js 'app/interview-results/[id]/DownloadPdfButton.tsx' 'app/api/records/[id]/pdf/route.ts' tests/interview-pdf.test.js scripts/check-interview-pdf-download.mjs
node scripts/check-interview-pdf-download.mjs artifacts/pdf-layout-v4
```

PDF/API 테스트 22개, TypeScript와 ESLint를 통과했다. 실제 다운로드 컴포넌트의
1440/390px 브라우저 검사에서 정상 PDF 저장, 중복 클릭 방지, 오류별 안내,
재시도 성공을 확인했다. 브라우저 검사는 모의 HTTP 응답을 사용했으며 DB에 연결하지 않는다.
인증, 호출 제한, PDF 내용과 생성 로직은 이번 진단 변경에서 수정하지 않았다.
