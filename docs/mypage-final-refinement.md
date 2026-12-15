# 마이페이지 최종 개선

## 조사 결과

- 실제 경로는 `/profile-setup`. 온보딩을 완료한 사용자만 기존 `ProfileEditor`를 사용한다.
- 대시보드는 `/api/records?scope=dashboard`, 마이페이지는 `/api/profile/stats`를 조회한다. 두 API 모두 `getCurrentRecordOwner`와 `getRecordOwnerFilter`로 같은 소유자의 Transcript를 조회한다. 실시간/업로드 구분 필터나 join은 없어 두 유형이 포함되며 문서 하나를 한 번 집계한다. 별도 문서로 중복 저장된 실제 데이터는 확인하지 않았다.
- 대시보드는 생성일 내림차순 최근 **5개 기록 안의** 유효 점수 평균이다. 최근 유효 점수 5개를 찾는 방식이 아니다. 마이페이지는 전체 기록의 유효 점수 평균이다. 둘 다 평균을 `Math.round`로 정수 표시한다.
- 기존 대시보드 API는 정규화/파생 분석으로 종합 점수를 만들어 표시할 수 있었다. 마이페이지는 저장 점수만 읽어 같은 범위에서도 차이가 생길 수 있었다.
- 59점/65점이라는 운영 계정의 수치를 직접 재현하지 않았다. 위 두 차이를 코드와 격리된 API 테스트로 확인했다.

## 점수 표시 수정

두 API에서 `lib/interview-activity.ts`의 `activityScore`를 사용한다. 기존 `getStoredInterviewOverallScore`의 저장 점수 우선순위, 레거시 fallback, 정규화 규칙을 그대로 재사용한다. 명시적인 PENDING도 제외한다. 기존 판독 함수가 제외하는 PROCESSING/FAILED는 계속 제외한다. 상태 없는 레거시 기록과 PARTIAL도 저장된 유효 점수가 있으면 포함하므로 ‘전체 분석 완료 기록’이라는 부정확한 문구를 쓰지 않는다.

대시보드의 종합 점수 표시에서만 파생 점수 대체 경로를 제거했다. 역량별 표시와 분석 생성 로직은 유지한다. 실제 0점은 포함하고 결측은 제외한다. 마이페이지 API에 `measuredCount`를 추가해 평균의 분모를 표시한다. 집계 범위는 최근 5개/전체로 각각 유지한다. DB 쓰기, 저장 결과, 가중치(50/25/25), 결측 재정규화는 변경하지 않는다.

## 정보 구조 및 보존 기능

헤더 → 계정 정보 → 나의 면접 활동 → 면접 준비 설정 → 채용공고 기반 면접 준비 순서다. 기존 대시보드 콘텐츠 너비, 브랜드 토큰, 배경, 버튼을 사용한다. 계정과 준비 설정의 큰 카드 외곽을 제거하고 얇은 구분선을 사용한다. 입력 필드는 흰색 배경이며 너비를 제한한다. 데스크톱 2열, 모바일 1열 입력과 전체 너비 저장 버튼을 유지한다.

이름/이메일/사진은 기존 세션 데이터이며 사진이 없거나 실패하면 기본 아이콘을 표시한다. 기존 ‘프로필 수정’은 준비 설정으로 스크롤하고 직군 입력에 포커스하는 기능이다. 이름/사진 편집 API는 없으므로 새 편집 기능은 추가하지 않았다.

GET/POST `/api/users/profile`, payload, MongoDB 모델, NextAuth, 온보딩 분기와 완료 상태를 유지한다. 기존 하단 저장 상태, 중복 요청 방지, 실패 후 입력 보존, 세션 갱신 경고도 유지한다. 목표 기업은 사용자 프로필 데이터이고 대시보드 면접 목표는 localStorage 데이터여서 통합하지 않는다. 채용공고 링크는 `/interview-prep/job-posting` 그대로다.

## 검증 방법

- `tests/profile-stats.test.js`: 실제 두 API를 fixture로 실행해 최근 5개/전체 차이, 같은 범위의 일치, PARTIAL·0점·소수점, 결측·PENDING·PROCESSING·FAILED 제외, 저장 데이터 불변성을 확인한다.
- `scripts/check-profile-page.mjs`: 프로덕션 서버와 실제 React 페이지를 실행하되 인증/API만 격리된 fixture로 대체한다. 운영 MongoDB/OAuth에는 연결하지 않는다. 영역 순서, 기존 수정 이동, 직군/세부 직무/경력/고민, HTTP 500 및 HTTP 200+ok:false, 재시도·성공·새로고침 복원, 교육/온보딩 보존, CTA 링크와 1440/1024/768/390px 가로 넘침을 검사한다.
- 실제 계정의 59/65 재현, 운영 DB 저장, OAuth 사진 갱신, 채용공고 페이지 내부 기능은 별도 실제 계정 확인이 필요하다.

## 실행 결과

- `node node_modules/typescript/bin/tsc --noEmit`: 통과.
- 변경 TS/TSX/JS/MJS ESLint: 통과.
- 관련 Node 테스트 48개: 모두 통과.
- 최종 `next build`: 통과 (Next.js 16.3.3).
- `node scripts/check-profile-page.mjs`: 통과. HTTP 오류와 응답 오류, 중복 제출, 복원, 통계 오류 재시도·빈 상태·0점, 4개 너비를 확인했다. 1440/390px 스크린샷을 직접 확인했다.
- 브라우저 검증은 인증/API fixture를 사용한다. 실제 운영 데이터 또는 실계정 저장까지 검증했다는 의미는 아니다.

## 변경 파일

- `app/profile-setup/ProfileEditor.tsx`
- `app/profile-setup/profile.module.css`
- `app/main/page.tsx`
- `app/api/profile/stats/route.ts`
- `app/api/records/route.ts`
- `lib/interview-activity.ts`
- `tests/profile-stats.test.js`
- `scripts/check-profile-page.mjs`
- `docs/mypage-final-refinement.md`
