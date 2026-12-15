# 이력서 S3 저장소 설정

`/api/users/resume/upload`의 `prepare` 요청은 서버에 `AWS_REGION` 또는
`AWS_S3_BUCKET_NAME`이 없으면 503을 반환합니다. 두 값은 버킷 생성만으로
자동 등록되지 않습니다.

## 1. 비공개 버킷 준비

AWS 계정의 CloudFormation에서 [`infrastructure/resume-s3.json`](../infrastructure/resume-s3.json)
템플릿으로 새 스택을 만듭니다. 실제 서비스를 제공하는 **HTTPS origin**을
`FrontendOrigin`에 입력합니다. 로컬 브라우저에서도 업로드하려면
`DevelopmentOrigin`에 `http://localhost:3000` 등 정확한 로컬 origin을 입력합니다.
스택은 버킷과 **아직 연결되지 않은** 최소 권한 IAM 정책을 만듭니다.
IAM 정책 생성이 포함되므로 스택 생성 시 `CAPABILITY_IAM`을 승인해야 합니다.

버킷은 공개 접근을 모두 차단하고, ACL을 비활성화하며, SSE-S3(AES256) 기본
암호화를 사용합니다. CORS는 입력한 origin의 브라우저 `PUT` 및 실제 업로드
코드가 보내는 세 헤더만 허용합니다. 버킷 삭제는 `Retain`으로 보호합니다.

이미 운영 중인 버킷을 재사용한다면 새 스택을 만들지 말고, 버킷의 리전,
비공개 설정, 기본 암호화, CORS와 `resumes/*` 권한을 동일하게 확인합니다.

## 2. 서버 자격 증명 연결

스택 출력의 `ApplicationPolicyArn`을 **배포 애플리케이션의 IAM 주체**에
연결합니다. 이 정책은 `resumes/*` 객체에 대한 `GetObject`, `PutObject`,
`DeleteObject`만 허용합니다. 버킷 목록 조회나 다른 경로 접근은 포함하지
않습니다. AWS 자격 증명을 프로젝트 코드나 브라우저 환경 변수에 넣지 않습니다.
실행 환경이 IAM 역할을 제공한다면 AWS SDK의 기본 자격 증명 연결을 사용합니다.
그렇지 않은 배포 환경에서는 서버 전용 비밀 환경 변수로 인증을 설정해야 합니다.

로컬 개발자의 AWS 접근은 별도로 IAM Identity Center에서 해당 계정에 필요한
권한을 할당하고 임시 자격 증명을 사용합니다. 배포 애플리케이션의 비밀 키를
동료에게 전달하지 않습니다.

## 3. 배포 환경 변수 등록 및 재배포

배포 **서버** 환경에 스택 출력 `BucketRegion`을 `AWS_REGION`으로,
`BucketName`을 `AWS_S3_BUCKET_NAME`으로 등록합니다. 역할 인증이 없는
환경이라면 서버 전용 `AWS_ACCESS_KEY_ID`와 `AWS_SECRET_ACCESS_KEY`도
설정합니다. `NEXT_PUBLIC_` 접두사는 사용하지 않습니다. 환경 변수를 바꾼
뒤에는 해당 환경을 새로 배포합니다. 로컬에서 테스트할 때는 `.env.local`에
버킷과 리전을 넣고 개발 서버를 다시 시작합니다.

Vercel의 `git-...` 주소는 보통 Preview 배포입니다. 해당 주소를 복구하려면
환경 변수를 **Preview**에 적용하고 새 Preview 배포를 만들어야 합니다.
Production만 선택하면 기존 Preview 배포에는 값이 전달되지 않습니다.
재배포 후 실제 접속 주소가 바뀌었다면 S3 CORS에도 새 주소를 추가합니다.

## 4. 실제 업로드 확인

배포와 자격 증명 연결 후 `RESUME_FRONTEND_ORIGIN=https://실제-사이트`를 설정해
`npm run resumes:check-s3`를 실행할 수 있습니다. 이 명령은 `resumes/__setup-check__/`
아래 작은 임시 객체를 만들어 `PUT`, `HEAD` 체크섬, 부분 `GET`, 브라우저
`PUT` CORS를 확인한 후 삭제합니다. `RESUME_FRONTEND_ORIGIN`이 없으면
CORS 확인만 생략합니다. 운영 파일은 건드리지 않습니다.

로그인한 계정으로 작은 테스트 PDF를 올려 `prepare`와 S3 `PUT`, `complete`가
성공하는지 확인합니다. 이어서 미리보기/다운로드 및 삭제를 확인합니다.
`prepare`가 계속 503이면 실행 중인 배포에 두 환경 변수가 적용됐는지
확인합니다. `prepare`는 성공하지만 브라우저 `PUT`이 실패하면 CORS origin과
허용 헤더를, 403이면 정책을 연결한 IAM 주체와 자격 증명을 확인합니다.
운영 데이터를 지우지 말고 테스트 파일만 삭제합니다.

브라우저의 직접 업로드가 CORS 또는 네트워크 오류로 차단되면, 화면은
서버가 안내한 용량 제한 이내에서 `/api/users/resume`으로 재시도합니다.
서버 경유 업로드도 파일 형식·내용과 중복 여부를 검사하고 비공개 S3에 저장합니다.
기본 제한은 로컬 개발에서 이력서 최대 크기인 10MB, 운영에서 4MB입니다.
운영에서 더 큰 파일을 직접 업로드하려면 버킷 CORS에 실제 사이트 origin과
업로드 헤더를 허용해야 합니다. `REVIEW_LEGACY_UPLOAD_MAX_FILE_SIZE_BYTES`가
설정된 환경은 해당 제한을 따릅니다.
