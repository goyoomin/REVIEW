# 저장소 공개 전 점검

현재 파일 정리와 과거 Git 이력 정리는 별도 작업이다. 정리 커밋을 병합해도 이전 커밋, 다른 브랜치, PR 참조의 파일이 자동으로 사라지지는 않는다.

## 1. 과거에 커밋한 인증정보 교체

- 과거 `.env`에 저장한 OpenAI API 키의 폐기 여부를 확인한다. 아직 사용하는 값이면 새 키를 발급해 웹앱·워커에 적용하고 동작을 확인한 뒤 기존 키를 폐기한다.
- MongoDB 접속 문자열에 포함된 **DB 사용자**의 비밀번호를 교체한다. Atlas 로그인 비밀번호와 구분한다.
- Vercel, 워커, GitHub Actions Secrets 등 해당 자격 증명을 사용하는 환경에 새 값을 적용한다. 실제 값은 이 문서나 PR·로그에 기록하지 않는다.
- 기존 인증정보가 더 이상 사용될 수 없는지 서비스 소유자가 확인한다. 소스 코드 검사만으로 외부 서비스의 폐기 상태를 증명할 수는 없다.

## 2. 추적 파일 확인

- `.env.local.example`은 변수명과 예시값·빈 값만 제공한다. 실제 `.env`와 `.env.local`은 추적하지 않는다.
- `tmp/`, `artifacts/`, 진단 로그에는 실제 사용자 자료가 들어갈 수 있으므로 공개 소스에서 제외한다.
- 테스트에는 가상 계정·가상 면접 데이터만 사용한다. 실제 이력서, 녹음·영상, 전사 텍스트, 토큰, 서명된 파일 URL을 커밋하지 않는다.
- `infrastructure/resume-s3-team-file-manager-policy.json`의 `YOUR_RESUME_BUCKET_NAME`은 배포 전에 **비공개 환경에서** 실제 버킷 이름으로 바꾼다. 변경한 개인용 정책 파일은 공개 저장소에 다시 커밋하지 않는다.
- `public/`의 파일은 웹에서도 제공되므로 공개할 수 있는 자료만 둔다.

## 3. 전체 이력·브랜치·과거 자료 확인

공개 범위에는 기본 브랜치 외의 브랜치, 과거 커밋과 PR, Actions 로그·아티팩트도 포함될 수 있다. 이전 ZIP·PDF·이미지는 텍스트 패턴 검사로 확인되지 않는 개인정보가 있을 수 있으므로 별도로 확인한다.

과거 파일을 제거하려면 팀원과 작업을 조율하고 백업한 다음 별도 복제본에서 정리한다. 아래는 과거에 추적한 환경 파일과 생성 자료를 제거하는 예시이며, **강제 푸시는 자동으로 실행하지 않는다.**

```bash
git clone --mirror https://github.com/goyoomin/capstone-RE-VIEW.git review-history-clean.git
cd review-history-clean.git
git filter-repo --sensitive-data-removal --invert-paths \
  --path .env \
  --path .env.local \
  --path artifacts/ \
  --path tmp/ \
  --path debug.log \
  --path gesture-test-results.log
```

`git-filter-repo`를 별도로 설치해야 한다. 이 예시는 명시한 경로만 제거하며, 다른 이름으로 복사된 파일이나 소스에 직접 쓴 비밀값까지 자동으로 제거하지 않는다. 정리한 복제본의 전체 이력을 다시 검사하고 원격 주소·브랜치·태그·팀원 작업을 확인한 뒤 원격 반영 범위를 결정한다. 커밋 해시 변경과 PR 참조·캐시·기존 복제본의 잔존 가능성도 확인한다.

## 4. 공개 전 최종 확인

- [ ] 과거 OpenAI 키와 MongoDB DB 사용자 비밀번호가 폐기·교체됐다.
- [ ] 실제 서비스에 새 자격 증명을 적용하고 로그인·업로드·분석을 확인했다.
- [ ] 공개할 모든 브랜치·이력·PR와 과거 바이너리 자료를 확인했다.
- [ ] Actions 로그·아티팩트의 민감정보를 확인했다.
- [ ] README의 실행 방법과 프로젝트 링크가 공개할 코드와 일치한다.
- [ ] 팀원이 작성한 코드와 자료의 공개 범위를 확인했다.

참고: [GitHub 민감정보 제거 안내](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) · [저장소 공개 범위 변경 안내](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility)
