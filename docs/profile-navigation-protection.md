# 마이페이지 3단계: 변경사항 보호

편집 가능한 8개 필드를 마지막 GET 또는 성공한 POST 응답과 비교한다. `profileDraftSnapshot`은 서버의 trim 규칙을 양쪽에 동일하게 적용하고 고민 배열은 중복·순서를 제거해 비교한다. 비교를 위한 정규화이며 레거시 DB 값을 다시 저장하거나 초기화하지 않는다. 조회 완료 전에는 이탈 경고를 켜지 않는다.

저장 실패는 기준값과 입력을 유지한다. DB 저장 성공은 세션 갱신보다 먼저 기준값에 반영한다. 세션 갱신 실패 경고는 그대로 제공하며 갱신 처리가 끝나면 이탈 경고가 해제된다. 저장 중에는 중복 제출을 막고, 내부 링크 시도 시 저장 완료를 기다리라는 대화상자를 표시한다.

## 이동 방식과 제한

- `ProfileLeaveGuard`가 마이페이지의 `DashboardLayout` 전체를 감싸므로 상단·모바일 메뉴와 페이지 CTA의 일반 링크 클릭을 캡처한다. 다른 경로로 가는 같은 출처의 일반 클릭만 막고 확인 후 `router.push`를 호출한다. 공유 Sidebar·공급자·인증 코드는 수정하지 않는다.
- 취소 또는 Escape는 입력을 보존한다. 승인 시 마지막 서버 응답의 원본 입력으로 되돌린 다음 이동한다. Next.js가 화면 상태를 보존하더라도 폐기한 초안이 복원되지 않도록 한다.
- 뒤로/앞으로는 Navigation API가 있고 `navigate` 이벤트가 취소 가능한 같은 문서·같은 출처의 다른 경로 이동일 때만 `preventDefault()`로 멈춘다. 승인 시 원래 entry key로 `traverseTo`한다. 가짜 history 항목 추가, `pushState` 덮어쓰기, `popstate` 되돌리기는 없다.
- 브라우저의 반복 이동 허용 정책으로 두 번째 이동이 취소 불가능할 수 있다. 실제 Chromium 검증 중 이를 확인했다. 이를 우회하거나 사용자를 페이지에 가두지 않는다. [HTML Navigation 표준](https://html.spec.whatwg.org/dev/nav-history-apis.html#the-navigate-event)
- API 미지원 브라우저 또는 취소 불가능한 같은 문서 히스토리 이동은 커스텀 확인창으로 보호할 수 없다. 문서가 바뀌는 이동은 `beforeunload`에 맡긴다.
- 변경 또는 저장 중에만 `beforeunload`를 등록하고 필요가 없어지거나 unmount되면 정리한다. 안내 문구는 브라우저가 결정하며 사용자 동작이 없거나 모바일 브라우저가 강제 종료되는 경우 경고를 보장하지 않는다. [MDN beforeunload](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event)
- 같은 경로의 쿼리·해시 이동, 새 탭·수정 키 클릭, 다운로드는 커스텀 확인 대상에서 제외한다. 현재 화면의 폼이 유지되거나 현재 탭에서 이탈하지 않는 동작이다.
- 링크를 거치지 않는 임의의 `router.push/replace`, 로그아웃·인증 리다이렉트는 커스텀 확인 대상이 아니다. 브라우저 경고가 작동하는 실제 문서 이탈 범위만 적용된다.

## 실행한 검증

- TypeScript, 변경 TS/TSX/JS/MJS ESLint, 프로덕션 빌드 통과.
- 관련 Node 테스트 22개 통과: 변경 감지, 공백·배열 정규화, 레거시·빈 학업 정보, 1단계 API 검증과 세션 규칙.
- `scripts/check-profile-page.mjs` 통과: 1·2단계 회귀 검증, 4개 화면 너비, 실패·재시도·세션 갱신 실패.
- `scripts/check-profile-navigation.mjs` 통과: 메뉴/CTA 취소·승인·Escape, 새로고침 브라우저 경고 취소·승인·변경 없음, 히스토리 길이 유지, 독립된 실제 SPA 히스토리의 뒤로/앞으로 취소·승인, 승인 후 초안 폐기, 실패 시 변경 유지, 세션 갱신 실패 후 경고 해제, 저장 중 이동 제한·중복 제출, 모바일 확인창과 포커스.
- 브라우저는 Chromium과 격리된 인증/API fixture를 사용했다. 운영 DB/OAuth, 실제 Safari/Firefox, OS가 탭을 강제 종료하는 경우는 검증하지 않았다. 실제 브라우저 탭 닫기 및 외부 사이트 이동도 직접 자동화하지 않았다.

분석·점수·과거 기록·`profileSnapshot`·프로필 API·DB 스키마는 변경하지 않았다.

## 이번 단계의 변경 파일

- `app/profile-setup/ProfileEditor.tsx`
- `app/profile-setup/ProfileLeaveGuard.tsx`
- `app/profile-setup/profile.module.css`
- `lib/auth/profile-draft.ts`
- `tests/profile-draft.test.js`
- `scripts/check-profile-page.mjs`
- `scripts/check-profile-navigation.mjs`
- `docs/profile-navigation-protection.md`
