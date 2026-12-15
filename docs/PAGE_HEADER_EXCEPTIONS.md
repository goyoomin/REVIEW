# 공통 제목 레이아웃 적용 범위

공통 제목 디자인은 상단 네비게이션에서 직접 진입하는 네 경로에만 적용한다. `PageHeader.tsx`의 `PAGE_HEADER_ROUTES`와 현재 pathname을 정확히 비교하며 prefix로 확장하지 않는다. `/jobs`는 기존 Hero 구조 안에서 동일한 제목 스타일을 유지한다.

| route | 공통 제목 적용 | 기존 제목 디자인 |
|---|---|---|
| `/record/live` | 적용 | 공통 제목 유지 |
| `/resume` | 적용 | 공통 제목 유지 |
| `/jobs` | 적용 (기존 Hero 안) | Hero 구조 유지 |
| `/interview-results` | 적용 | 공통 제목 유지 |
| `/main` (대시보드) | 제외 | 기존 Hero 유지 |
| `/record/upload/step1` | 제외 | 기존 제목 스타일 복구 |
| `/record/upload/step2`, `/record/upload/step3` | 제외 | 기존 디자인 유지 |
| `/profile-setup` | 제외 | 기존 디자인 유지 |
| `/interview-results/[id]` | 제외 | 기존 상세 카드 안의 제목·이름 변경 버튼 복구 |
| `/interview-results/[id]/compare` | 제외 | 기존 비교 카드 제목·설명 및 빈 상태 제목 복구 |
| `/interview-prep/job-posting` | 제외 | 기존 제목·설명·마이페이지 링크 복구 |
| 기타 상세·하위·단계 페이지 | 제외 | PageHeader 자동 적용 없음 |

제목 복구는 공통화 이전의 해당 JSX 영역을 기준으로 한다. 현재 컨테이너 너비, 반응형 구조, 본문, 기능/API/데이터 및 네비게이션은 변경하지 않는다. 상세 카드 내부에 원래 있던 plain text `Interview Result` 라벨은 유지하고, 별도 pill 공통 상단 헤더는 제거한다.
