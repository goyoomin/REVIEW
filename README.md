# RE:VIEW — AI 모의면접 코칭 서비스

> **실전처럼 답변하고, 근거를 확인하고, 다음 연습으로 연결합니다.**
>
> RE:VIEW는 실시간 면접 연습과 녹음·영상 업로드를 지원하는 AI 모의면접 서비스입니다. 답변 내용, 말하기 습관, 영상에서 관측되는 비언어적 표현을 분석하고, 질문별 피드백과 이전 기록 비교를 통해 반복 연습을 돕습니다.

**프로젝트 유형**: 한경국립대학교 컴퓨터공학전공 캡스톤디자인 · 3인 팀 프로젝트  
**주요 기술**: `Next.js` · `React` · `TypeScript` · `Tailwind CSS` · `MongoDB` · `OpenAI API` · `MediaPipe` · `AWS S3` · `Vercel Blob`

> **코드 기준**: 이 README는 기본 브랜치인 `main`의 구현을 기준으로 안내합니다. 기능 브랜치의 변경 사항은 해당 브랜치와 커밋을 별도로 확인하세요.

## 목차

- [서비스 소개](#서비스-소개)
- [핵심 기능](#핵심-기능)
- [사용자 흐름](#사용자-흐름)
- [시스템 구성](#시스템-구성)
- [기술 스택](#기술-스택)
- [담당 역할](#담당-역할)
- [로컬 실행](#로컬-실행)
- [환경변수](#환경변수)
- [테스트 및 검증](#테스트-및-검증)
- [배포 및 운영](#배포-및-운영)
- [프로젝트 구조](#프로젝트-구조)
- [구현 범위와 유의사항](#구현-범위와-유의사항)

## 서비스 소개

혼자 면접을 연습하면 답변을 다시 듣는 것만으로는 **질문에 맞게 답했는지**, **말하기 습관에 어떤 문제가 있는지**, **다음에는 무엇을 개선해야 하는지** 파악하기 어렵습니다.

RE:VIEW는 **면접 진행 → 음성·영상 분석 → 질문별 피드백 → 기록 비교 → 다음 연습**을 하나의 흐름으로 제공합니다.

- **실시간 면접**: 카메라·마이크를 이용해 질문에 답하고, 답변에 따라 후속 질문을 연습합니다.
- **파일 업로드 면접**: 기존 녹음·영상 파일을 업로드하여 답변과 전달 습관을 분석합니다.
- **맞춤형 준비**: 이력서, 직무·경력 프로필, 채용공고 내용을 면접 질문과 연습 방향에 활용합니다.
- **반복 연습**: 이전 기록과 현재 결과를 비교하고 부족한 항목을 다시 연습합니다.

## 핵심 기능

| 기능 | 구현 내용 | 주요 경로 |
|---|---|---|
| 회원가입 및 로그인 | 이메일/비밀번호 인증, 환경변수에 따라 Google·Kakao·Naver 로그인 연동, 약관 동의 처리 | `/login`, `/signup`, `/terms` |
| 면접 준비 프로필 | 경력 상태, 희망 직무, 학업 정보, 현재 고민을 4단계로 설정하고 이후 수정 | `/profile-setup` |
| 실시간 AI 모의면접 | 카메라·마이크 녹화, 질문 음성 안내(TTS), 답변별 음성 전사, 기본·꼬리·심층·압박 모드 | `/record/live` |
| 면접 파일 업로드 | 질문 최대 3개 선택 → 오디오/영상 업로드 → STT 및 답변 연결 확인 → 분석 | `/record/upload/step1` ~ `step3` |
| 음성·답변 분석 | Whisper STT, 발화 속도(SPM), 필러워드, 침묵, 질문 관련성·구조·구체성 등 지표 | `/api/stt`, `/api/feedback` |
| 비언어 분석 | 브라우저 MediaPipe 기반 얼굴·고개 방향·자세·제스처 관측과 실시간 코칭 | `/record/live`, `/api/nonverbal` |
| 면접 결과 리포트 | 종합·영역별 점수, 질문별 피드백, 강점·개선점, 분석 상태, PDF 다운로드 | `/interview-results/[id]` |
| 기록 및 대시보드 | 면접 이력, 평균 점수, 누적 연습 시간, 역량 요약, 과거 결과와 비교 | `/main`, `/interview-results` |
| 이력서 관리 | PDF/DOC/DOCX 등록, 보관·다운로드, 이력서 기반 질문 생성 | `/resume` |
| 채용공고 연계 | 공공기관/민간기업 채용정보 조회, 공고·프로필·선택한 이력서 기반 맞춤 면접 질문 생성 | `/jobs`, `/interview-prep/job-posting` |
| 맞춤 연습 연결 | 저장된 고민(답변 구조·말하기 속도·추임새·자신감·내용)에 대응하는 기존 분석 결과로 이동 | `/profile-setup` |

### 분석 및 피드백의 특징

- **음성**: STT 결과에서 추임새·말하기 속도·침묵 등 말하기 지표를 계산합니다. 시간 정보가 없거나 분석이 불가능한 경우 측정·추정 여부를 구분합니다.
- **비언어**: MediaPipe가 브라우저에서 추출한 특징점을 서비스의 규칙으로 해석합니다. 영상이 아닌 오디오 기록은 비언어 분석 대상에서 제외합니다.
- **후속 질문**: 실시간 면접의 답변이 끝난 뒤 원 질문과 이전 문답을 바탕으로 생성합니다. 기본 모드는 추가 질문이 없고, 꼬리질문 연습은 최대 1개, 심층·압박 모드는 각각 최대 2개입니다.
- **종합 점수**: 구현된 기본 가중치는 **내용 50% / 음성 25% / 비언어 25%**입니다. 분석되지 않은 영역은 제외하고 사용 가능한 영역으로 가중치를 재정규화합니다.
- **분석 상태**: 진행·완료·부분 완료·실패 등을 구분하고, 일부 실패에 대한 재시도 및 가능한 범위의 결과 제공을 지원합니다.

> 점수는 **면접 연습을 위한 참고 지표**입니다. 실제 채용 평가 결과, 합격 가능성, 감정·성격 또는 개인의 능력을 확정하는 척도가 아닙니다.

## 사용자 흐름

### 1. 첫 이용

`서비스 접속 → 회원가입/로그인 → 필요 시 약관 동의 → 메인 → 면접 준비 프로필 설정(선택)`

프로필 미완료 상태에서도 약관 동의 후 메인 화면에 접근할 수 있습니다. 준비 프로필에는 **경력 상태 → 희망 직무 → 학업 정보 → 현재 고민**의 4단계가 있으며, 실시간 면접 등 일부 기능은 시작 전에 필요한 정보를 확인합니다.

### 2. 실시간 면접

```mermaid
flowchart TD
    A["질문 선택 및 면접 모드 설정"] --> B["카메라·마이크 준비"]
    B --> C["TTS 질문 안내 · 답변 녹화"]
    C --> D["답변별 음성 STT"]
    C --> E["브라우저 MediaPipe 관측 및 코칭"]
    D --> F{"후속 질문 필요?"}
    F -->|예| G["답변 맥락 기반 후속 질문"]
    G --> C
    F -->|아니오 / 완료| H["면접 기록·분석 저장"]
    E --> H
    H --> I["결과 리포트 · 재생 · 다음 연습"]
```

후속 질문은 사용자의 발화 도중 실시간 스트리밍으로 생성되는 것이 아니라 **답변 완료 후** 생성됩니다. 비언어 코칭은 녹화 중 브라우저에서 동작합니다.

### 3. 녹음·영상 업로드 면접

```mermaid
flowchart LR
    A["STEP 1<br/>기본/이력서 질문 선택"] --> B["STEP 2<br/>파일 업로드 · STT"]
    B --> C["질문별 답변 확인"]
    C --> D["STEP 3<br/>음성·비언어·피드백 분석"]
    D --> E["결과 확인 · 기록 저장"]
    E --> F["상세 리포트 · PDF"]
```

업로드 면접은 기존 **파일을 선택하는 흐름**이며, 이 단계에서 새로운 녹음을 생성하는 기능으로 설명하지 않습니다. 오디오는 비언어 분석을 건너뛰며, 영상일 때 가능한 비언어 지표를 분석합니다.

## 시스템 구성

```mermaid
flowchart TB
    U["사용자 · 웹 브라우저"]
    subgraph WEB["Next.js / React"]
        UI["면접 화면 · 대시보드 · 결과"]
        MP["MediaPipe Tasks Vision<br/>브라우저 비언어 분석"]
    end
    subgraph SERVER["Next.js 서버 / API Routes"]
        AUTH["NextAuth · 소유자/접근 제어"]
        CORE["STT · 질문 연결 · 피드백 · 결과 저장"]
        REPORT["PDFKit 보고서 생성"]
        JOBS["채용공고 수집 · 정규화"]
    end
    OAI["OpenAI API<br/>STT · 질문 · 피드백 · TTS"]
    DB[("MongoDB<br/>계정 · 프로필 · 기록 · 분석")]
    BLOB[("Private Vercel Blob<br/>면접 오디오 · 영상")]
    S3[("Private AWS S3<br/>이력서 원본")]
    EXT["ALIO · OpenDART · 공식 채용 페이지/ATS"]

    U --> UI
    UI --> MP
    UI --> AUTH
    AUTH --> CORE
    CORE <--> OAI
    CORE <--> DB
    UI --> BLOB
    CORE --> BLOB
    UI --> S3
    CORE --> S3
    CORE --> REPORT
    JOBS --> EXT
    JOBS --> DB
```

**저장소 역할은 분리되어 있습니다.** 면접 미디어는 비공개 Vercel Blob, 신규 이력서 원본은 비공개 AWS S3, 사용자 정보·파일 메타데이터·면접 분석 결과는 MongoDB에 저장합니다. 기존 저장 형식에 대한 호환 코드가 별도로 존재합니다.

## 기술 스택

| 영역 | 기술 | 용도 |
|---|---|---|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4 | 화면·라우팅·반응형 UI |
| Backend | Next.js Route Handlers, Node.js | 인증 API, 업로드/분석 오케스트레이션, 결과 조회 |
| Authentication | NextAuth.js 4, bcryptjs | Credentials 및 선택적 소셜 로그인, 세션 |
| Database | MongoDB, Mongoose / MongoDB Driver | 계정·프로필·면접 기록·결과 |
| AI / Speech | OpenAI API | Whisper STT, 질문/피드백 생성, TTS |
| Video / Vision | MediaPipe Tasks Vision, MediaRecorder API | 브라우저 특징점 분석·녹화 |
| Storage | Vercel Blob, AWS SDK for S3 | 면접 원본과 이력서 원본의 분리 보관 |
| Reports | PDFKit, Noto Sans KR | 한국어 면접 결과 PDF 생성 |
| Job Data | ALIO API, OpenDART, 공식 기업/ATS 페이지, Cheerio, Playwright | 채용정보 조회·수집·정규화 |
| Quality / Delivery | Node.js Test Runner, ESLint, TypeScript, GitHub Actions, Vercel | 자동 검증·배포 |

기본 모델 설정은 `lib/config/openai.ts`에 있으며, `.env.local.example`의 설정값으로 덮어쓸 수 있습니다. 기본값은 STT `whisper-1`, 피드백/면접 준비 질문 `gpt-4.1-mini`, TTS `gpt-4o-mini-tts`입니다. **자체 모델 학습 또는 파인튜닝 프로젝트는 아닙니다.**

## 담당 역할

### 고유민 — 서버 연계 · 면접 업로드 · 분석 · 결과 경험

3인 협업 프로젝트에서 주로 다음 영역을 담당했습니다.

| 담당 영역 | 주요 작업 |
|---|---|
| **면접 업로드 흐름** | 질문 선택 → 파일 업로드 → STT → 답변 연결 확인 → 자동 분석의 다단계 사용자 흐름 구현·개선 |
| **분석 API 연계** | Whisper STT 결과 연결, 발화 지표·비언어 결과·AI 피드백의 단계별 연계와 상태 처리 |
| **예외 및 재시도** | 미디어 업로드 직접 전송/대체 경로, 분석 실패·결측 처리, 중복 실행 및 저장 상태 확인 |
| **결과 화면 및 PDF** | 질문별 피드백, 점수/분석 상태 표시, 결과 리포트 및 PDF 다운로드 검증·개선 |
| **품질 점검** | 같은 입력의 점수 차이와 비언어 데이터 결측 원인 분석, 회귀 테스트·타입·빌드 검증 |
| **서비스 사용성 개선** | 온보딩, 분석 화면, 대시보드 및 맞춤 연습 연결 등 사용자 흐름의 통합 개선 |

인증, 데이터베이스, 실시간 면접, 결과 UI 등은 **팀원과 협업하여 개발·통합한 프로젝트**이며 위 표는 전체 코드의 단독 구현을 의미하지 않습니다.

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

전체 키와 기본값은 **[`.env.local.example`](.env.local.example)**가 기준입니다. 아래는 주요 설정의 역할을 요약한 것으로, 모든 기능을 사용하기 위한 최소 설정이 하나로 고정되어 있는 것은 아닙니다.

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
4. **이력서**: S3 버킷의 비공개 접근, IAM 권한, 암호화 및 브라우저 `PUT` CORS를 설정합니다. 자세한 사항은 [이력서 S3 설정 가이드](docs/resume-s3-setup.md)를 참고하세요.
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

**검증 범위**: 테스트 코드와 워크플로의 존재가 모든 외부 서비스에서의 실행 성공을 뜻하지는 않습니다. 실제 OAuth 제공자, DB, Blob/S3, AI API, 배포 환경에 대한 통합 검증은 별도로 수행해야 합니다. 테스트 통과 개수나 서비스 가동률을 README에 고정된 성능 수치로 쓰지 않습니다.

### 영상 분석 워커

웹앱과 워커가 같은 MongoDB와 비공개 Blob 저장소를 사용하도록 설정합니다. 워커에는 OpenAI 키도 필요합니다. 로컬에서는 웹앱과 워커를 다른 터미널에서 실행하고, 운영에서는 워커를 별도 Linux VM의 서비스로 실행할 수 있습니다.

1. 워커 환경에서 `npm ci` 후 `npx playwright install chromium`을 실행합니다. Ubuntu VM에서 Chromium 시스템 라이브러리가 없다면 `npx playwright install --with-deps chromium`을 사용합니다.
2. 워커 환경에 `MONGODB_URI`, 웹앱과 동일한 `MONGODB_DB_NAME`(별도로 설정하는 경우), `BLOB_READ_WRITE_TOKEN`, `OPENAI_API_KEY`를 설정하고 `npm run analysis:worker`를 실행합니다.
3. 웹앱 환경에 `UPLOAD_ANALYSIS_WORKER_ENABLED=true`를 설정하고 재시작합니다. “서버에서 … 중입니다”가 표시되면 탭을 닫아도 됩니다. 면접 결과에서 답변 연결을 확인하면 최종 분석이 이어집니다.

별도 Ubuntu VM에서는 [워커 서비스 파일](deploy/review-analysis-worker.service)을 사용할 수 있습니다. 기본 경로는 `/opt/review`, 전용 계정은 `review-worker`입니다. Node와 npm을 서비스에서 접근할 수 있도록 설치하고, `npm ci --include=dev`로 워커 의존성을 설치합니다. Playwright 브라우저는 서비스와 같은 `PLAYWRIGHT_BROWSERS_PATH=/opt/review-browsers`에서 설치합니다. 워커 계정에 앱과 브라우저 파일을 읽을 권한을 부여합니다.

환경 변수는 서버의 `/etc/review/worker.env`에 관리자만 읽을 수 있도록 저장합니다. 시스템 서비스로 등록한 뒤 `sudo systemctl enable --now review-analysis-worker`를 실행하면 재부팅 후에도 워커가 다시 시작됩니다. `journalctl -u review-analysis-worker`에서 상태를 확인할 수 있습니다. 워커는 MongoDB, Blob, OpenAI로 나가는 연결을 사용하며 공개 수신 포트가 필요하지 않습니다. 실제 데이터로 동작이 확인된 뒤 Vercel에서 워커 모드를 활성화합니다.

## 배포 및 운영

이 프로젝트는 **Vercel 배포를 고려한 Next.js 애플리케이션**으로, 개발 브랜치별 Preview 배포와 운영 환경의 설정을 분리하여 관리합니다. 이 README 확인 시점에는 **공개 접근 가능한 운영 URL과 최신 브랜치가 반영된 배포의 정상 동작을 독립적으로 확인하지 않았으므로 데모 URL을 기재하지 않았습니다.**

배포 시 확인할 항목:

- 배포 대상 **브랜치와 커밋**이 실제 README 설명과 일치하는지 확인
- Vercel **Preview / Production**에 각각 필요한 서버 환경변수 등록
- `NEXTAUTH_URL`과 OAuth 제공자 **Redirect URI**의 정확한 일치 확인
- MongoDB 접근 허용, Blob 토큰, S3 IAM/CORS, OpenAI 키·사용량 설정 확인
- 로그인 → 면접 → 파일 저장 → 분석 → 결과 재조회 → PDF 다운로드의 실제 통합 점검
- 파일 삭제 대기 작업과 채용공고 수집의 GitHub Actions 권한·Secrets 설정 확인

배포/저장소 관련 상세 자료: [인증 배포 체크리스트](docs/auth-deployment-checklist.md) · [S3 가이드](docs/resume-s3-setup.md) · [면접 결과 PDF](docs/interview-result-pdf.md) · [저장소 공개 전 점검](docs/publication-checklist.md)

## 프로젝트 구조

```text
app/
├── api/                   # 인증·STT·피드백·비언어·기록·파일·채용 API
├── main/                  # 대시보드
├── record/
│   ├── live/              # 실시간 면접
│   └── upload/step1~step3 # 질문 선택·업로드·분석
├── interview-results/     # 기록 목록·상세·비교
├── profile-setup/         # 4단계 온보딩·준비 프로필
├── resume/                # 이력서 관리
├── jobs/                  # 채용정보
└── interview-prep/        # 공고 기반 면접 준비
lib/
├── nonverbal/             # MediaPipe 관측/코칭 지표
├── jobs/                  # 기업 탐색·공고 수집·정규화
├── pdf/                   # 결과 PDF 모델·렌더링
├── config/                # 모델·보안·분석 설정
└── ...                    # STT, 점수, 상태·업로드·기록 연계
models/                    # MongoDB 데이터 모델
scripts/                   # 진단·데이터 관리·동기화
tests/                     # Node.js 자동 테스트
docs/                      # 구현·검증·운영 문서
.github/workflows/         # 검증·채용공고 동기화·삭제 재시도
public/models/             # MediaPipe 모델 파일
```

## 구현 범위와 유의사항

- 비언어 지표는 **브라우저 관측 기반**이며, 카메라·조명·기기 성능과 프레임 유효성의 영향을 받습니다. 정밀 시선 추적 또는 감정 판정이라고 소개하지 않습니다.
- AI는 외부 모델 API로 질문·서술형 피드백을 생성하며, 서비스 점수의 상당 부분은 애플리케이션 규칙 기반 지표입니다. **모델 자체를 학습시키지 않았습니다.**
- 분석이 누락된 영역과 실제 0점을 구분하고, 데이터가 부족할 때 전체 분석 성공으로 단정하지 않도록 상태를 처리합니다.
- 분석 및 생성 결과는 연습을 돕는 참고 정보이므로, 실제 면접관/전문가 평가와의 타당성 검증은 추가 과제입니다.
- 이력서와 녹음·영상에는 개인 정보가 포함될 수 있습니다. 테스트 시 가상 데이터를 사용하고 실제 비밀키·파일 URL·사용자 식별자를 공개하지 마세요.

---

**RE:VIEW — 한 번의 연습이 다음 면접의 변화로 이어지도록.**
