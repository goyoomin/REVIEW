# RE:VIEW — AI 모의면접 코칭 서비스

**면접 연습부터 음성·영상 분석, 질문별 피드백과 결과 리포트까지 연결하는 웹 서비스입니다.**

[서비스 바로가기](https://capstone-re-view-alpha.vercel.app/) · [담당 역할](#담당-역할) · [주요 구현과 문제 해결](#주요-구현과-문제-해결) · [개발 및 운영 가이드](docs/development-guide.md)

[![Verify application](https://github.com/goyoomin/REVIEW/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/goyoomin/REVIEW/actions/workflows/verify.yml)

| 구분 | 내용 |
|---|---|
| 프로젝트 | 한경국립대학교 컴퓨터공학전공 캡스톤디자인 · 3인 팀 |
| 성과 | **2026 캡스톤디자인 전시회 최우수상** (2026.11.19) |
| 고유민 담당 | 서버 연계, 면접 파일 업로드, STT·분석 연계, 결과 화면 및 PDF 개선 |
| 주요 기술 | Next.js 16 · React 19 · TypeScript · MongoDB · OpenAI API · MediaPipe |
| 배포 | Vercel |

## 서비스 소개

혼자 면접을 연습하면 답변이 질문에 맞는지, 말하기 습관에 어떤 문제가 있는지, 다음에는 무엇을 고쳐야 하는지 파악하기 어렵습니다.

RE:VIEW는 **면접 진행 → 답변 분석 → 질문별 피드백 → 기록 비교 → 다음 연습**을 하나의 흐름으로 제공합니다.

| 핵심 기능 | 사용자 경험 |
|---|---|
| **실시간 모의면접** | 카메라·마이크로 답변하고, 질문 음성 안내와 답변 맥락에 맞는 후속 질문을 연습 |
| **녹음·영상 업로드** | 질문을 최대 3개 선택하고, 파일 전사와 질문별 답변 연결을 확인한 뒤 분석 |
| **맞춤형 면접 준비** | 이력서·희망 직무·경력 프로필·채용공고를 활용한 질문 생성 |
| **음성·비언어 피드백** | 말하기 속도·추임새·침묵과 영상의 얼굴·고개 방향·자세·제스처 지표 확인 |
| **결과 리포트와 기록 비교** | 종합·영역별 점수, 질문별 강점·개선점, 이전 기록 비교, PDF 다운로드 |

실시간 면접의 비언어 코칭은 브라우저에서 동작하며, 후속 질문은 **답변 완료 후** 생성됩니다. 파일 업로드 면접은 기존 녹음·영상을 선택하는 별도 흐름입니다.

## 담당 역할

### 고유민 — 서버 연계 · 면접 업로드 · 분석 · 결과

| 담당 영역 | 주요 작업 |
|---|---|
| 업로드 흐름 | 질문 선택 → 파일 업로드 → STT → 답변 연결 확인 → 자동 분석의 다단계 흐름 구현·개선 |
| AI 분석 연계 | Whisper 전사와 발화 지표·비언어 결과·AI 피드백을 연결하고 단계별 분석 상태 처리 |
| 오류 대응 | 직접 업로드와 서버 경유 대체 경로, 분석 실패·재시도·결측 처리, 중복 실행 및 저장 상태 점검 |
| 결과 제공 | 질문별 피드백과 점수·분석 상태 표시, 결과 화면과 PDF 다운로드 검증·개선 |
| 품질 및 사용성 | 동일 입력의 점수 차이와 비언어 데이터 누락 원인 분석, 회귀 테스트와 사용자 흐름 개선 |

인증·DB·실시간 면접·결과 UI 등은 팀원과 역할을 나누어 개발하고 통합했습니다.

## AI 활용과 분석 흐름

AI 기능을 개별 호출로 끝내지 않고 **입력 수집, 분석 상태, 결과 저장과 재조회**까지 서비스 흐름에 연결했습니다.

1. **OpenAI Whisper**로 음성을 전사하고 질문별 답변과 연결합니다.
2. **OpenAI API**에 질문·답변·프로필 등 맥락을 전달해 맞춤 질문, 후속 질문과 서술형 피드백을 생성합니다.
3. **MediaPipe** 특징점과 발화 지표를 애플리케이션 규칙으로 해석해 영역별 결과와 함께 제공합니다.

```mermaid
flowchart TD
    A["실시간 녹화 또는 파일 업로드"] --> B["Whisper STT · 질문별 답변 연결"]
    A --> C["MediaPipe · 비언어 지표"]
    B --> D["발화 지표 · OpenAI 피드백"]
    C --> E["분석 상태 · 영역별 점수 통합"]
    D --> E
    E --> F["결과 저장 · 기록 비교 · PDF"]
```

- 기본 점수 가중치는 **내용 50% / 음성 25% / 비언어 25%**이며, 분석하지 못한 영역은 제외하고 가중치를 재정규화합니다.
- 오디오 기록은 비언어 분석 대상에서 제외하고, 미분석 상태와 실제 0점을 구분합니다.
- 기본 모델은 STT `whisper-1`, 피드백·질문 생성 `gpt-4.1-mini`, TTS `gpt-4o-mini-tts`이며 [환경설정](lib/config/openai.ts)으로 변경할 수 있습니다.

## 주요 구현과 문제 해결

### 1. 파일 업로드와 STT 연결

미디어는 비공개 Vercel Blob에 직접 업로드하고, 업로드 티켓으로 요청을 검증합니다. **8MB 이상 파일은 multipart 업로드**를 사용하며 업로드와 전사 단계를 구분해 표시합니다. 미디어 저장소가 미설정 상태인 경우 서버 경유 업로드 대체 경로를 사용합니다.

관련 코드: [미디어 업로드](lib/client/interview-media-upload.ts) · [업로드 티켓](lib/upload-ticket.ts) · [업로드 흐름 개선 기록](docs/upload-flow-redesign.md)

### 2. 분석 실패·중복 실행과 결과 일관성

STT, 비언어 분석, 피드백을 단계별 상태로 관리하고 재시도 흐름을 제공합니다. 분석 데이터가 누락된 경우 완료 상태나 0점으로 잘못 표시하지 않도록 처리하고, 목록·상세 화면의 점수 요약 기준을 맞췄습니다.

관련 코드: [분석 흐름 제어](lib/upload-analysis-orchestration.ts) · [분석 표시 상태](lib/upload-analysis-presentation.ts) · [기록 점수 요약](lib/record-score-summary.ts)

### 3. 피드백을 활용할 수 있는 결과 리포트

사용자가 분석 결과를 다시 확인하고 다음 연습에 활용할 수 있도록 질문별 답변·피드백·영역별 점수와 분석 상태를 제공합니다. 결과 PDF에는 한국어 글꼴을 적용하고, 리포트 데이터 구성과 렌더링을 분리했습니다.

관련 코드: [리포트 데이터](lib/pdf/interview-report-data.ts) · [PDF 렌더링](lib/pdf/render-interview-report.ts) · [PDF 구현 문서](docs/interview-result-pdf.md)

## 시스템 구성과 기술 스택

```mermaid
flowchart TD
    A["브라우저 · Next.js / React"] --> B["Next.js API · NextAuth"]
    A --> C["MediaPipe · 브라우저 비언어 분석"]
    B --> D["OpenAI · STT / 질문 / 피드백 / TTS"]
    B --> E["MongoDB · 계정 / 기록 / 분석 결과"]
    B --> F["Private Storage · Vercel Blob / AWS S3"]
```

면접 오디오·영상은 **Vercel Blob**, 신규 이력서 원본은 **AWS S3**, 계정·파일 메타데이터·분석 결과는 **MongoDB**에 저장합니다.

| 영역 | 기술 |
|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4 |
| Backend / Auth | Next.js Route Handlers, Node.js, NextAuth.js 4, bcryptjs |
| Database | MongoDB, Mongoose / MongoDB Driver |
| AI / Vision | OpenAI API, Whisper, MediaPipe Tasks Vision, MediaRecorder API |
| Storage / Report | Vercel Blob, AWS S3, PDFKit, Noto Sans KR |
| Job Data | ALIO API, OpenDART, 공식 기업·ATS 페이지, Cheerio, Playwright |
| Quality / Deployment | Node.js Test Runner, ESLint, TypeScript, GitHub Actions, Vercel |

## 로컬 실행

Node.js 22와 npm을 권장합니다.

```bash
git clone https://github.com/goyoomin/REVIEW.git
cd REVIEW
npm ci
cp .env.local.example .env.local
npm run dev
```

Windows PowerShell에서는 복사 명령을 `Copy-Item .env.local.example .env.local`로 실행합니다.

`.env.local`에 사용할 MongoDB·OpenAI·인증·스토리지 설정을 입력한 뒤 `http://localhost:3000`으로 접속합니다. 필요한 설정은 [환경변수 예시](.env.local.example)와 [개발 및 운영 가이드](docs/development-guide.md)를 참고하세요. 실제 키·비밀번호·토큰은 커밋하지 않습니다.

## 테스트 및 검증

**2026.12.15 기준** [GitHub Actions 검증](https://github.com/goyoomin/REVIEW/actions/runs/49465036787)에서 **테스트 691개, 실패 0개**, ESLint와 Webpack 프로덕션 빌드가 통과했습니다.

```bash
npm run typecheck
npm run lint
npm test
npm run build -- --webpack
```

인증·프로필·STT·질문별 답변 연결·비언어 지표·점수·분석 상태·업로드·PDF 등 주요 동작을 테스트합니다. CI 결과는 코드와 격리된 테스트 환경의 검증이며, 실제 OAuth·DB·스토리지·AI API를 연결한 전체 흐름의 통합 검증과 구분합니다.

## 코드 살펴보기

| 경로 | 내용 |
|---|---|
| [app/record](app/record) | 실시간 면접과 단계별 파일 업로드 화면 |
| [app/api](app/api) | 인증·업로드·STT·피드백·결과 API |
| [app/interview-results](app/interview-results) | 기록 목록·상세 결과·비교 화면 |
| [lib/nonverbal](lib/nonverbal) | MediaPipe 관측과 비언어 지표 |
| [lib/pdf](lib/pdf) | 결과 PDF 데이터 구성과 렌더링 |
| [models](models) · [tests](tests) | DB 모델과 자동 테스트 |
| [docs](docs) | 구현·검증·운영 문서 |

## 구현 범위

이 프로젝트는 **외부 AI API와 영상 분석 도구를 웹 서비스에 통합**한 프로젝트입니다. 점수는 면접 연습을 위한 참고 지표이며, 비언어 지표는 카메라·조명·기기 성능의 영향을 받습니다. 실제 채용 평가나 감정·성격 판정 용도로 검증된 지표는 아닙니다.

---

**RE:VIEW — 한 번의 연습이 다음 면접의 변화로 이어지도록.**
