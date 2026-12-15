# RE:VIEW 개발 및 운영 가이드

프로젝트 소개와 구현 요약은 [README](../README.md)를 참고하세요. 이 문서는 로컬 실행과 외부 서비스 연결, 검증 및 운영 설정을 다룹니다.

## 로컬 실행

### 사전 준비

- **Node.js 22 권장** (GitHub Actions 검증 환경 기준)
- npm
- MongoDB 연결 정보
- 실제 AI 기능 사용을 위한 OpenAI API 키
- 이용할 기능에 맞는 인증·스토리지·채용 API 설정

### 1. 저장소 내려받기

```bash
git clone https://github.com/goyoomin/REVIEW.git
cd REVIEW
git checkout main
npm ci
```

> 로컬 실행은 기본 브랜치인 `main`을 사용합니다.

### 2. 환경변수 파일 생성

macOS / Linux:

```bash
cp .env.local.example .env.local
```

Windows PowerShell:

```powershell
Copy-Item .env.local.example .env.local
```

`.env.local`을 열어 실제 사용할 값으로 변경하세요. **실제 API 키·비밀번호·토큰을 Git에 커밋하지 마세요.**

### 3. 개발 서버 실행

```bash
npm run dev
```

브라우저에서 `http://localhost:3000`에 접속합니다.

타입 검사, 테스트, 빌드 등은 아래 [테스트 및 검증](#테스트-및-검증)을 참고하세요. OpenAI·MongoDB·외부 스토리지가 준비되지 않았다면 화면은 열려도 관련 기능이 정상 동작하지 않을 수 있습니다.

## 환경변수

전체 키와 기본값은 **[`.env.local.example`](../.env.local.example)**가 기준입니다. 아래는 주요 설정의 역할을 요약한 것으로, 모든 기능을 사용하기 위한 최소 설정이 하나로 고정되어 있는 것은 아닙니다.

| 변수 | 설명 | 적용 기능 |
|---|---|---|
| `MONGODB_URI` | MongoDB 접속 URI | 계정·기록·분석 저장 |
| `MONGODB_DB_NAME` | 선택적 DB 이름 재정의 | DB 연결 |
| `NEXTAUTH_URL` | 실제 실행 원본 URL (`http://localhost:3000` 등) | 로그인·OAuth 콜백 |
| `NEXTAUTH_SECRET` | 세션 서명용 비밀값 | 인증 |
| `OPENAI_API_KEY` | 서버 전용 OpenAI API 키 | STT·질문·피드백·TTS |
| `BLOB_READ_WRITE_TOKEN` | 비공개 면접 미디어의 Blob 저장·접근 | 면접 오디오·영상 |
| `AWS_REGION`, `AWS_S3_BUCKET_NAME` | 비공개 이력서 S3 버킷 설정 | 신규 이력서 업로드 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | S3 권한용 서버 자격 증명 (IAM 역할 사용 시 생략 가능) | S3 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth (선택) | 소셜 로그인 |
| `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET` | Kakao OAuth/OIDC (선택) | 소셜 로그인 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | Naver OAuth (선택) | 소셜 로그인 |
| `PUBLIC_JOB_API_KEY` | ALIO 공공기관 채용정보 API 키 | 채용정보 |
| `OPENDART_API_KEY` | OpenDART 기업 탐색 API 키 | 민간기업 채용정보 수집 |
| `NEXT_PUBLIC_MEDIAPIPE_*` | 브라우저 WASM·모델 경로와 버전 | 비언어 분석 |
| `OPENAI_*_MODEL`, `OPENAI_TTS_VOICE` | 사용 모델/음성의 선택적 변경 | AI |
| `REVIEW_*`, `JOB_SYNC_*` | 파일 크기·호출 제한·수집 범위 등 선택적 운영 설정 | 운영 |

기본 모델·파일 제한·레이트 리밋 설정은 예시 파일 및 `lib/config/`를 참고하세요. `UPLOAD_TICKET_SECRET`은 별도 설정할 수 있으며, 미설정 시 업로드 티켓 서명에 `NEXTAUTH_SECRET`을 사용합니다.

**보안 주의**: `OPENAI_API_KEY`, `NEXTAUTH_SECRET`, OAuth client secret, DB URI, Blob 토큰, AWS 비밀키 등은 서버 전용입니다. `NEXT_PUBLIC_` 접두사로 노출하거나 README에 실제 값을 기록하지 마세요.

### 외부 서비스 설정 시 확인할 사항

1. **MongoDB**: 로컬에서 `npm run db:check`로 연결 상태를 검사합니다. Atlas를 사용하는 경우 현재 실행 환경의 네트워크 허용 설정을 확인합니다.
2. **소셜 로그인**: 각 서비스 개발자 콘솔에 실제 사용 중인 도메인의 `/api/auth/callback/{provider}`를 등록하고, 활성화/검수 상태를 별도로 확인합니다.
3. **면접 미디어**: Private Vercel Blob 업로드가 필요합니다. 업로드 티켓과 직접 업로드를 사용하며, 설정에 따라 서버 경유 대체 경로가 존재합니다.
4. **이력서**: S3 버킷의 비공개 접근, IAM 권한, 암호화 및 브라우저 `PUT` CORS를 설정합니다. 자세한 사항은 [이력서 S3 설정 가이드](resume-s3-setup.md)를 참고하세요.
5. **채용공고**: ALIO 공공기관 API와 OpenDART/공식 기업·ATS 수집은 별도 설정을 사용합니다. 키가 없으면 해당 기능의 일부가 제한될 수 있습니다.

## 테스트 및 검증

### 로컬 확인 명령어

```bash
npm run typecheck       # TypeScript
npm run lint            # ESLint
npm test                # Node.js 내장 테스트 러너, tests/*.test.js
npm run build -- --webpack  # CI와 동일한 방식의 프로덕션 빌드
npm run db:check        # 실제 MongoDB 연결 점검 (연결 정보 필요)
```

선택적 운영·통합 점검:

```bash
npm run resumes:check-s3      # S3 권한/업로드 점검 (실제 서비스 설정 필요)
npm run jobs:discover-companies
npm run jobs:sync
npm run jobs:retry-failed
npm run jobs:expire
npm run storage:retry-deletions
```

`tests/`에는 인증, 프로필/온보딩, STT, 질문-답변 매칭, 비언어 분석, 결과 저장·동시성, PDF, 업로드 티켓, 저장소, 채용 데이터 관련 테스트가 포함되어 있습니다. 추가 점검 스크립트는 `scripts/`에 있습니다.

### GitHub Actions

`main`에는 아래 워크플로 파일이 있습니다.

| 워크플로 | 자동화 내용 |
|---|---|
| `.github/workflows/verify.yml` | Pull Request 및 `main` 푸시 시 `npm ci` → lint → test → Webpack 빌드 |
| `.github/workflows/sync-company-jobs.yml` | 수동 실행으로 공식 민간기업 채용공고 동기화 (별도 운영 설정 필요) |
| `.github/workflows/retry-deletions.yml` | 수동 실행으로 저장소 파일 삭제 대기 작업 재시도 (별도 운영 설정 필요) |
| `.github/workflows/public-source.yml` | 현재 소스 트리를 ZIP 아티팩트로 내보내기 |

**검증 범위**: CI는 외부 서비스의 운영 자격 증명 없이 lint·자동 테스트·빌드를 검사합니다. 실제 OAuth 제공자, DB, Blob/S3, AI API를 연결한 전체 사용자 흐름은 별도 통합 점검 대상입니다. 기준 실행과 결과는 [README의 테스트 및 검증](../README.md#테스트-및-검증)에 기록합니다.

### 영상 분석 워커

웹앱과 워커가 같은 MongoDB와 비공개 Blob 저장소를 사용하도록 설정합니다. 워커에는 OpenAI 키도 필요합니다. 로컬에서는 웹앱과 워커를 다른 터미널에서 실행하고, 운영에서는 워커를 별도 Linux VM의 서비스로 실행할 수 있습니다.

1. 워커 환경에서 `npm ci` 후 `npx playwright install chromium`을 실행합니다. Ubuntu VM에서 Chromium 시스템 라이브러리가 없다면 `npx playwright install --with-deps chromium`을 사용합니다.
2. 워커 환경에 `MONGODB_URI`, 웹앱과 동일한 `MONGODB_DB_NAME`(별도로 설정하는 경우), `BLOB_READ_WRITE_TOKEN`, `OPENAI_API_KEY`를 설정하고 `npm run analysis:worker`를 실행합니다.
3. 웹앱 환경에 `UPLOAD_ANALYSIS_WORKER_ENABLED=true`를 설정하고 재시작합니다. “서버에서 … 중입니다”가 표시되면 탭을 닫아도 됩니다. 면접 결과에서 답변 연결을 확인하면 최종 분석이 이어집니다.

별도 Ubuntu VM에서는 [워커 서비스 파일](../deploy/review-analysis-worker.service)을 사용할 수 있습니다. 기본 경로는 `/opt/review`, 전용 계정은 `review-worker`입니다. Node와 npm을 서비스에서 접근할 수 있도록 설치하고, `npm ci --include=dev`로 워커 의존성을 설치합니다. Playwright 브라우저는 서비스와 같은 `PLAYWRIGHT_BROWSERS_PATH=/opt/review-browsers`에서 설치합니다. 워커 계정에 앱과 브라우저 파일을 읽을 권한을 부여합니다.

환경 변수는 서버의 `/etc/review/worker.env`에 관리자만 읽을 수 있도록 저장합니다. 시스템 서비스로 등록한 뒤 `sudo systemctl enable --now review-analysis-worker`를 실행하면 재부팅 후에도 워커가 다시 시작됩니다. `journalctl -u review-analysis-worker`에서 상태를 확인할 수 있습니다. 워커는 MongoDB, Blob, OpenAI로 나가는 연결을 사용하며 공개 수신 포트가 필요하지 않습니다. 실제 데이터로 동작이 확인된 뒤 Vercel에서 워커 모드를 활성화합니다.

## 배포 및 운영

배포 서비스: [RE:VIEW](https://capstone-re-view-alpha.vercel.app/)

Vercel에서 웹 애플리케이션을 배포하며, 영상 분석 워커를 사용하는 경우 별도 실행 환경을 구성합니다. 배포 서비스의 전체 흐름을 확인할 때는 아래 항목을 점검하세요.

배포 시 확인할 항목:

- 배포 대상 **브랜치와 커밋**이 실제 README 설명과 일치하는지 확인
- Vercel **Preview / Production**에 각각 필요한 서버 환경변수 등록
- `NEXTAUTH_URL`과 OAuth 제공자 **Redirect URI**의 정확한 일치 확인
- MongoDB 접근 허용, Blob 토큰, S3 IAM/CORS, OpenAI 키·사용량 설정 확인
- 로그인 → 면접 → 파일 저장 → 분석 → 결과 재조회 → PDF 다운로드의 실제 통합 점검
- 파일 삭제 대기 작업과 채용공고 수집의 GitHub Actions 권한·Secrets 설정 확인

배포/저장소 관련 상세 자료: [인증 배포 체크리스트](auth-deployment-checklist.md) · [S3 가이드](resume-s3-setup.md) · [면접 결과 PDF](interview-result-pdf.md) · [저장소 공개 전 점검](publication-checklist.md)

