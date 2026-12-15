# 로그인 및 기록 저장 배포 확인

이 문서는 Vercel 프로젝트 소유자가 비밀값을 공개하지 않고 배포 설정을 점검할 때 사용한다. 환경변수는 실제 서비스를 제공하는 배포 환경에 등록하고 재배포한다. Preview 배포와 Production 배포는 별도로 확인한다.

## 이번 수정 배포 시 우선 확인

2026-10-07 접근 흐름 보완: 로그인 후 필수 약관 동의를 마치면 직무 설정 여부와 관계없이 메인으로 이동하며 영상 업로드·이력서 관리 등 페이지 이동을 허용한다. 실시간 면접에서 녹화를 시작할 때만 서버에 저장된 직군·경력을 확인한다. 현재 고민은 선택 사항이고, 직무 설정 화면에서 실시간 면접으로 복귀할 수 있다. 직무 설정 미완료를 로그인 실패로 취급하지 않는다.

이번 사용자 정보 수정은 `feature/auth-backend`에 있다. 기존 운영 링크는 `feature/web-upload-page`의 브랜치 배포 주소이므로, 그 링크를 유지하려면 수정 커밋을 해당 브랜치에 병합하고 배포한다. Vercel 배포 상세의 소스 브랜치와 커밋을 확인한다. 다른 브랜치 주소를 사용할 경우 `NEXTAUTH_URL`과 세 제공자의 콜백 주소도 그 주소로 맞춘다.

소셜 로그인 버튼이 ‘준비되지 않음’으로 표시되고 `/api/auth/providers`에 `credentials`만 있으면, 이 코드에서는 배포 서버가 소셜 제공자를 등록하지 못한 상태다. 각 ID·Secret 쌍이 비어 있지 않은지, 정확한 변수명인지, Preview 환경 및 브랜치별 덮어쓰기 값이 맞는지 먼저 확인한다. `.env.local`은 Git에 포함되지 않으므로 푸시만으로 배포에 전달되지 않는다. 환경변수 변경 후 새 배포가 필요하다.

네이버 검수 자료는 개발 환경에서 실제 로그인한 화면을 사용할 수 있다. 로그인 버튼부터 동의·가입 완료까지의 흐름과 마이페이지의 회원이름 사용 화면을 준비한다. 공개 접속 가능한 서비스 URL이 없으면 서비스 내용을 확인할 수 있는 소개 자료도 제출한다. 공개 배포는 캡처 자료의 필수 조건이 아니다.

공식 안내: https://developers.naver.com/docs/login/verify/verify.md

## Vercel 환경변수

### 카카오 첫 로그인만 실패하고 두 번째에 성공할 때

`OAUTH_CALLBACK_ERROR: State cookie was missing.`는 로그인 시작 시 발급한 인증 확인용 쿠키가 콜백 요청에 없다는 뜻이다. 먼저 접속 도메인과 배포의 `NEXTAUTH_URL`이 일치하는지 확인한다. localhost 값, 다른 배포 주소, 15분 이상 지난 인증 요청, 중복 콜백이나 브라우저의 쿠키 차단을 구분한다.

- 이 브랜치의 Preview 배포에서 사용할 값: `NEXTAUTH_URL=https://capstone-re-view-git-feature-web-upl-84655a-goyoomin-s-projects.vercel.app`
- Vercel의 Preview 환경과 `feature/web-upload-page` 브랜치에 적용되는 값을 수정하고 재배포한다. Production은 실제 운영 도메인으로 별도 설정한다.
- PC의 `.env.local`에서는 `NEXTAUTH_URL=http://localhost:3000`을 유지한다. 배포 값으로 복사하지 않는다.
- 카카오 개발자 콘솔의 Redirect URI는 위 HTTPS 원본에 `/api/auth/callback/kakao`를 붙인 주소여야 한다.
- 재배포 후 이전 로그인 창을 닫고 시크릿 창에서 한 번의 로그인으로 성공하는지 확인한다. 계속 실패하면 로그인 시작 응답의 `Set-Cookie`와 콜백 요청의 `Cookie`에서 state 쿠키의 존재 여부와 브라우저 차단 사유를 확인한다. 쿠키 값은 공유하지 않는다.

배포 환경의 `/login`은 HTTPS `NEXTAUTH_URL`이 설정되면 그 원본으로 먼저 이동한다. Vercel의 다른 별칭에서 OAuth를 시작해 쿠키를 서로 다른 호스트에 저장하는 경로를 방지한다. state/nonce 검증은 유지한다.

주소가 같은데도 실패하면 `[auth] OAuth cookie diagnostics` 로그의 `signin-response`와 `callback-request`를 같은 시도의 시간 순서로 확인한다. `stateCookieIssued`는 서버가 쿠키 헤더를 발급했는지, `secureStateCookiePresent`는 콜백에 HTTPS state 쿠키가 도착했는지 나타낸다. 서버의 발급 로그만으로 브라우저에 저장됐다고 판단하지 않는다. 로그에는 쿠키/토큰/인증 코드 값을 포함하지 않는다.

공식 안내: https://next-auth.js.org/configuration/options#nextauth_url

### MongoDB 연결 오류로 로그인에 실패할 때

카카오 인증 후 `/login?error=LoginServiceUnavailable`로 돌아오면 DB 연결 또는 사용자 저장 오류를 확인한다. 소셜 로그인은 DB 저장에 성공해야 세션을 발급한다.

1. `npm run db:check`로 `.env.local`의 실제 연결을 검사한다. 이 명령은 데이터를 변경하지 않고 ping만 실행하며 연결 비밀값을 출력하지 않는다.
2. Atlas 프로젝트의 **Network Access → IP Access List → Add IP Address → Add Current IP Address**에서 개발 PC의 공인 IP를 등록하고 상태가 Active가 될 때까지 기다린다. VPN/네트워크가 바뀌면 IP도 다시 확인한다. 배포 환경은 PC가 아닌 앱 서버의 송신 IP를 등록한다.
3. IP가 이미 Active여도 시간 초과가 발생하면, 현재 Atlas 프로젝트의 **Connect → Drivers** 호스트가 `.env.local`의 `MONGODB_URI` 호스트와 일치하는지 확인한다. 클러스터가 실행 중인지, 방화벽에서 TCP 27017 접속이 가능한지도 확인한다. TCP/TLS 접속 성공만으로 MongoDB 명령에 응답하는 상태임을 보장하지는 않는다. 인증 오류라면 **Database Access**의 DB 사용자와 URI 비밀번호를 확인한다.
4. `npm run db:check`가 성공하면 카카오 로그인을 다시 시도한다. 환경변수를 수정했다면 개발 서버를 재시작한다.

Atlas 공식 안내: https://www.mongodb.com/docs/atlas/troubleshoot-connection/

- `MONGODB_URI`: 지속되는 사용자, 이력서 메타데이터, 면접 기록의 데이터베이스. Preview와 Production이 같은 DB를 의도적으로 공유하는지 확인한다.
- `MONGODB_DB_NAME`: 기존 가입 계정이 `REVIEW`에 있으면 `REVIEW`로 지정한다. 미지정 시 URI의 DB 이름을 사용하고, URI에도 DB 이름이 없으면 기존 기본값인 `REVIEW`를 사용한다. MongoDB의 `test` DB에 연결되면 기존 계정을 찾지 못할 수 있다.
- `NEXTAUTH_SECRET`: 모든 서버 인스턴스에서 동일한 장기 비밀값. 기존 사용자가 로그인되어 있다면 변경 시 세션이 무효화된다.
- `NEXTAUTH_URL`: 실제 로그인에 사용하는 배포의 정확한 HTTPS 원본. 다른 Preview URL로 접속하면 해당 URL의 콜백도 별도로 등록해야 한다.
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`: 각 쌍의 두 값이 모두 있어야 제공자가 등록된다. 값 자체는 채팅이나 저장소에 공유하지 않는다. 현재 `git-feature-web-upl` 주소에 적용하려면 해당 프로젝트의 **Preview** 환경과 `feature/web-upload-page` 브랜치 제한을 확인하고, 환경변수 변경 뒤 그 브랜치를 재배포한다. Production에만 등록하면 이 Preview 주소에는 반영되지 않는다.
- `BLOB_READ_WRITE_TOKEN`: 면접 영상·음성의 지속 저장과 기존 Blob 이력서 접근에 필요하다.
- `AWS_REGION`, `AWS_S3_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`: 신규 이력서 파일의 S3 저장에 필요하다. 서버 전용으로만 등록한다.

이 배포 URL을 계속 사용할 때 제공자 개발자 콘솔에 등록할 콜백은 아래와 같다. 실제 접속 주소가 바뀌면 해당 원본에 맞춰 갱신한다.

```text
https://capstone-re-view-git-feature-web-upl-84655a-goyoomin-s-projects.vercel.app/api/auth/callback/kakao
https://capstone-re-view-git-feature-web-upl-84655a-goyoomin-s-projects.vercel.app/api/auth/callback/naver
https://capstone-re-view-git-feature-web-upl-84655a-goyoomin-s-projects.vercel.app/api/auth/callback/google
```

카카오 로그인 활성화와 OpenID Connect, 네이버 로그인 사용 승인 상태도 확인한다. 카카오·네이버는 각 제공자의 고유 ID로 별도 계정을 만든다. 네이버 연락처 이메일은 고유값이 아니므로 계정 식별에 쓰지 않는다. 구글은 이메일이 제공되지 않으면 로그인을 거절한다. 이메일이 같더라도 서로 다른 인증 수단을 자동 연결하지 않는다.

2026-09-29 로컬 OAuth 시작 검사에서 확인한 제공자 설정 문제:

- 기존 REVIEW 앱(Client ID `GGBF124hcX4v1urgJwTL`)은 현재 로그인한 네이버 개발자 계정에 보이지 않는다. 2026-09-30 이 계정에 새 REVIEW 앱(Client ID `_8m6pwnfIeo5cZt91WCR`)을 등록했다. 새 앱은 `개발 중`이라 등록된 멤버 외 로그인은 차단된다. 새 앱의 비밀키를 로컬·Vercel에 등록하고 검수 요건을 완료해야 한다. 기존 앱의 자격 증명과 섞지 않는다.
- 카카오 REVIEW 앱은 `account_email` 동의항목이 `권한 없음`으로 표시됐다. 이메일 요청을 명시하면 제공자가 `KOE205`로 차단했다. 사용자가 비즈 앱 전환을 원하지 않아 현재는 이메일 없이 카카오 고유 ID로 별도 계정을 만든다. 기존 이메일 계정과 자동 연결하지 않는다.
- 카카오 REVIEW 앱의 운영 URL 콜백·앱 로고·대표 도메인은 등록됐다. 로그인 앱에서 OpenID Connect가 활성화돼 있어 인증 요청은 `openid`만 사용하고 ID 토큰을 검증한다. 이메일 동의항목은 여전히 `권한 없음`이며 앱 소유자는 비즈 앱 전환을 원하지 않는다. 새 카카오 계정은 카카오 고유 ID에서 파생한 내부 식별 주소로 저장해 실제 이메일 계정과 자동 연결하지 않는다. 이 주소는 사용자 화면에서 실제 연락처처럼 표시하지 않는다.
- 로컬 카카오 계정으로 로그인해 신규 계정 약관 화면에 도달하는 것까지 확인했다. 약관 동의 이후 이력서·기록의 저장/재로그인은 아직 실사용 계정으로 끝까지 검증하지 않았다.
- 새 네이버 REVIEW 앱에 운영 서비스 URL, 운영 콜백, `http://localhost:3000/api/auth/callback/naver` 로컬 콜백을 저장하고 재조회했다. 앱 로고도 개요 화면에 표시된다. 계정 식별에 사용하지 않는 회원이름·연락처 이메일 제공 권한을 해제하고 저장을 재확인했다. 검수 화면에서도 두 정보의 사용 화면 제출 요구가 사라졌다. 새 Client ID·Secret은 Git에서 제외된 로컬 `.env.local`에 연결했으며, 로컬 네이버 로그인 버튼에서 이 앱의 동의 화면까지 도달했다. 실제 로그인 콜백, Vercel 환경변수 연결, 검수용 공개 배포 및 로그인 흐름 캡처는 남았다.
- 2026-09-29 확인한 Vercel URL은 팀 접근 요청 화면으로 이동한다. 배포 소유자가 검수자가 접근 가능한 공개 주소를 마련하기 전에는 네이버 검수와 운영 로그인 최종 시험을 완료할 수 없다.

## 배포 후 검증

### 2026-10-06 사용자 표시 정보 연결

- 카카오는 OIDC `openid profile_nickname`으로 닉네임을 요청한다. 카카오 개발자센터 REVIEW 앱의 **카카오 로그인 → 동의항목 → 닉네임**을 사용 가능 상태로 설정해야 한다. 이메일 권한이나 비즈 앱 전환은 요구하지 않는다.
- 네이버는 응답의 회원이름(`name`), 없으면 별명(`nickname`)을 표시한다. 새 REVIEW 앱에서 회원이름을 필수 제공으로 설정했다. 일반 사용자 로그인은 별도로 네이버 검수 승인이 필요하다.
- 2026-10-06 사용자 승인 후 카카오 REVIEW 앱(1392497)의 닉네임을 선택 동의로 저장했다. 네이버 새 REVIEW 앱의 회원이름도 추가(선택) 제공으로 저장한 뒤, 사용자 요청에 따라 필수 제공으로 변경했다. 이메일·프로필 사진 권한은 요청하지 않는다. 사용자가 로컬 재로그인 후 두 제공자의 이름 표시를 확인했다. 운영 반영은 남아 있다.
- 제공받은 이름·이미지만 신규 계정에 저장하거나 동일 제공자 ID의 기존 계정에 갱신한다. 선택 정보가 없으면 기존 프로필을 지우지 않는다. JWT와 세션은 DB에 저장된 이름·이미지를 표시한다. 이메일은 계정 병합에 사용하지 않는다.
- 아래 과거 기록의 ‘openid만 사용’·‘이름 권한 해제’는 당시 설정이다. 위 사용자 정보 기능의 콘솔 적용 및 배포 여부는 별도로 확인해야 한다.

2026-10-02 로컬 재확인: `.env.local`이 기존 네이버 앱 값으로 변경되어 개발 모드 로그인 제한이 재발생했다. 새 앱의 Client ID·Secret을 다시 연결했고, 로컬 OAuth 시작 응답의 Client ID가 `_8m6pwnfIeo5cZt91WCR`, 콜백이 `http://localhost:3000/api/auth/callback/naver`인 것을 확인했다. 로컬 MongoDB 연결도 정상이다. 환경변수 파일을 갱신하거나 Vercel 설정을 가져올 때 이전 앱 자격 증명으로 덮어쓰지 않는다.

같은 날 사용자 직접 네이버 로그인에 성공했다. 서버 기록에서 네이버 콜백 302, 세션 및 프로필 API 200, 프로필 설정 화면 이동을 확인했다. DB에는 네이버 고유 ID와 내부 계정 식별 주소를 가진 계정이 저장됐으며 중복 제공자 ID가 없다. 이름 제공 권한을 요청하지 않으므로 기본 표시 이름은 ‘네이버 사용자’다. 운영 배포 및 일반 사용자 대상 네이버 검수, 다른 계정 간 기록·이력서 저장과 접근 분리의 실제 브라우저 검증은 별도로 남아 있다.

1. `/api/auth/providers` 응답에 `credentials`, `google`, `kakao`, `naver`가 있는지 확인한다. 빠진 제공자는 해당 환경의 환경변수 쌍부터 확인한다.
2. 기본·카카오·네이버 로그인에 각각 다른 테스트 계정을 사용한다. 카카오는 이메일 제공 없이 같은 카카오 ID로 재로그인했을 때 같은 프로필이 열리는지 확인한다. 서로 다른 인증 수단의 계정은 자동으로 합쳐지면 안 된다.
3. A로 이력서와 면접 기록·영상을 저장하고, 브라우저를 새로 고침한 뒤 다시 열 수 있는지 확인한다.
4. 같은 브라우저에서 로그아웃 후 다른 계정 B로 로그인한다. A의 이력서·기록이 목록에 없어야 하고 A의 기록 URL/API 직접 요청도 접근 거부되어야 한다. B의 데이터는 A에서 보이지 않아야 한다.
5. Vercel 런타임 로그에서 인증 콜백 실패, MongoDB 연결 오류, Blob/S3 저장 오류를 확인한다. 실패 메시지와 HTTP 상태만 공유하고 비밀값은 공유하지 않는다.
