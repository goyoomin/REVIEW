# 비언어 관측 정확성 수정 및 검증 — 2026-11-11

기준: `adaa1db`에서 시작했으며 최초 `git status --short`는 비어 있었다. 실제 DB 연결/수정, 사용자 영상 수정, 데이터 마이그레이션, commit/push/merge를 실행하지 않았다. 테스트의 저장/조회는 메모리 내 모델 검증 및 모의 저장소를 사용한다.

## 변경 파일과 목적

| 파일 | 목적 |
| --- | --- |
| `lib/nonverbal/facial-observation.ts` | 분별력이 부족한 미소 보정은 기본값 유지; 잘못된 외부 임계값 방어; 유지 판정의 0 임계값 방어 |
| `lib/nonverbal/geometry.ts` | 실제 영상 크기에 따른 공통 Y축 스케일과 거리 함수 |
| `lib/nonverbal/live-frame.ts` | 고개/어깨 기울기, 상체 간격, 손 이동/접촉 거리 보정 |
| `lib/nonverbal/landmarks.ts` | 시간 정규화 손 이동에 동일 좌표계 적용; 영상 비율 전환 시 이동 관측 재시작 |
| `lib/nonverbal/gesture-observer.ts` | 업로드 손 모델/손목 fallback 이동 보정; 비율 변경 시 새 추적 시작 |
| `lib/nonverbal/browser-analyzer.ts` | 업로드 얼굴의 pitch/roll/거리, 자세/끄덕임, 손 관측에 영상 크기 전달 |
| `app/record/live/_hooks/useLiveNonverbalCoach.ts` | 영상 고유 크기 전달; 기본 미소 감도 유지 시 이를 사용자에게 표시 |
| `lib/nonverbal/constants.ts` | 새 분석에만 `browser-mediapipe-v4-gesture-v2-geometry-v1` 기록 |
| `tests/live-facial-observations.test.js` | 0 보정 후 중립을 미소로 기대하던 테스트 수정 |
| `tests/helpers/nonverbal-geometry.js` | 영상 크기와 독립된 물리 좌표 fixture |
| `tests/nonverbal-geometry.test.js` | 네 해상도, 반전/리사이즈, 정상/기울어진 자세, 손 이동, 업로드 전체 파이프라인 검증 |
| `tests/nonverbal-smile-calibration.test.js` | 0/저신호/일정 신호/부분 유효 표본, 진입/유지/복귀, 저장 점수 보존 검증 |
| `scripts/check-nonverbal-sdk.mjs` | 로컬 SDK/WASM/모델과 공개 이미지로 분리된 실제 Chromium 추론 진단 |
| 이 문서 | 정책 차이, 변경 효과, 검사 결과 및 한계 기록 |

SDK 버전/모델/로그 필터/점수 가중치/API/DB 스키마/PDF 생성 코드는 변경하지 않았다. 최초 깨끗했던 상태 대비 위 14개 파일이 변경 또는 추가된다. 브라우저 실행이 자동으로 추가한 `debug.log` 항목은 검증 후 원래 내용으로 복구한다. 공개 이미지와 검사 로그는 Git 제외 디렉터리 `artifacts/`에만 둔다.

## 미소 보정의 수정 전후

- 기존: 보정값이 모두 0이면 진입/유지/양측 최소값이 모두 0. 이후 양쪽 미소 계수가 모두 0인 중립도 `smile`이었다.
- 수정: 최근 1초, 서로 다른 시각, 최소 4개, 최소 400ms의 유효 표본이라는 기존 조건은 유지한다. 이 조건에 미달하면 기존처럼 보정 실패(`null`)다.
- 유효 표본의 중앙값이 0.025 미만이거나, 정렬한 표본의 중앙 구간 폭이 0.01 미만이면 기본값을 복사해 사용한다. 모두 0, 지속적인 0.002, 거의 일정한 0.05, 한 개 극단값만 있는 사례를 검증했다.
- 분별 가능한 표본에서는 기존 중앙값 × 0.55를 적용하되 진입값은 0.025 이상, 기본 진입값 0.10 이하로 제한한다. 유지값은 진입값 × 0.55로 항상 더 낮다. 이는 앱의 보수적 휴리스틱이며 실제 사용자 분포로 보정된 생리학적 기준은 아니다.
- `[0.04, 0.05, 0.06, 0.07, 0.08, 0.09]` 같은 표본에서는 작은 미소를 계속 개인화할 수 있다. 무변화 상태의 실제 미소도 기본값 이상의 입력이면 계속 감지된다.
- 0/NaN/역전된 외부 임계값은 기본값으로 대체한다. 0 계수는 중립이며, 미소 진입 후 진입값과 유지값 사이의 계수에서는 유지하고, 0으로 돌아오면 기존 표시 지연 후 중립으로 복귀한다.
- 표본의 일부가 null/NaN이어도 남은 유효 표본이 개수/기간/분별 조건을 충족하면 보정한다. 결측값을 0으로 바꾸지 않는다.

## 실시간과 업로드 미소 정책

| 경로 | 기준 | 용도 |
| --- | --- | --- |
| 실시간 기본 | 양측 평균 0.10, 각 입꼬리 최소 0.025; 유지 평균 0.06 | 약한 미소도 표시하는 실시간 표정 관측 |
| 실시간 개인별 | 유효하고 분별 가능한 보정에서만 위 기본값보다 민감하게 설정 | 해당 세션의 실시간 표시/관측 통계 |
| 업로드/저장 영상 재분석 | 기존 평균 0.33 유지 | 샘플링한 영상의 기존 미소 비율 |

같은 평균 0.20이 실시간에서는 미소, 업로드에서는 미소 미달일 수 있다. 이 차이는 보존했다. 실시간 개인 보정은 업로드 분석으로 전달되지 않는다. 신규 실시간 관측은 `liveFacialObservations`에 별도 저장하며 기존 `smileRatio`를 덮어쓰거나 종합 점수에 추가하지 않는다. 기존 표정 점수도 미소 비율 대신 기존 긴장 참고 지표를 사용한다.

## 좌표계와 임계값

MediaPipe의 `x = pixelX / width`, `y = pixelY / height`를 그대로 혼합하던 오류를 수정했다. 기하 계산에서만 `Δy * height / width`를 사용해 두 축을 영상 너비 단위로 맞춘다. 원본 특징점 배열은 변경하지 않는다.

| 동일한 픽셀 기울기 0.1 | 기존 기울기 | 수정 후 |
| --- | --- | --- |
| 1280×720 | 0.17778 | 0.10000 |
| 720×1280 | 0.05625 | 0.10000 |
| 1000×1000 | 0.10000 | 0.10000 |
| 1920×1080 | 0.17778 | 0.10000 |

같은 상체 간격이 세로 영상에서만 `slouching`으로 바뀌던 재현 입력은 네 크기 모두 정상 자세가 된다. 실제 기울기 0.4는 네 크기 모두 기울어진 자세로 안내된다.

Git 기준 코드의 `extractLiveFrame`을 메모리에서 로드해 같은 fixture와 직접 비교했다. 실시간 세션의 자세 점수는 수정 전 가로 영상(1280×720/1920×1080) 53.20, 세로 영상 65.19, 정사각형 73.67이었고, 수정 후 네 크기 모두 73.67이었다. 기존 연속형 감점 산식은 그대로이며 이 점수는 재현 fixture에 대한 값이다. 정상 코칭 구간이 반드시 100점을 뜻하지는 않는다. 실제 저장 기록을 재계산한 결과가 아니다.

- 보정 대상: 고개/어깨 기울기, 상체 높이 대 어깨 너비, 얼굴의 눈 사이 거리/pitch/roll, 손 이동 거리, 손과 코 사이 접촉 거리.
- 유지 대상: Pose의 가로 방향만 사용하는 yaw/중앙 위치/좌우 흔들림, 각 축별 얼굴 경계 상자와 손의 포함 관계, 검출 신뢰도/visibility/presence, 미측정 정책.
- 각도는 실제 두 축으로 계산하며, 얼굴 roll의 가로 간격은 절댓값을 사용해 좌우 반전에서 ±π 불연속이 생기지 않게 한다.
- 기존 임계값 숫자는 유지한다. 기울기는 이제 실제 영상 내 길이의 비, roll은 라디안, 손 이동은 어깨 너비 대비 180ms 변위다. 정사각형 영상이 이전 단위와 일치하는 기준이다.
- 실시간 표시의 고개 기울기 주의/경고 0.18/0.28, 어깨 0.20/0.32, 점수의 기존 임계값, 상체 간격 0.48, 손 이동 주의/경고 0.23/0.38을 변경하지 않았다. 경계 주변 기울기 0.10/0.19/0.21/0.26/0.40과 실제 경고 입력을 검사했다. 이는 수학적 단위/분기 검증이며 임상적 또는 대규모 사용자 정확도 검증은 아니다.
- 모든 영상 호출부는 `video.videoWidth/videoHeight`를 전달한다. 기존 합성 좌표 호출의 생략 인수는 정사각형 좌표 계약을 유지한다. 명시적으로 전달한 0/NaN 크기는 정사각형으로 묵인하지 않는다.
- 비율이 바뀐 직후에는 다른 좌표계의 손 위치를 연결하지 않는다. 기존 긴 추적 공백 및 관측 부족 정책도 유지한다.

## 반전·회전·리사이즈·크롭 범위

네 해상도, 동일 자세의 좌우 반전, 1배/1.5배 균일 확대에서 기울기와 판정이 유지된다. 수직 60픽셀 이동/어깨 너비 240픽셀의 손 이동은 실시간과 업로드 모두 0.25다.

분석은 HTMLVideoElement의 전체 디코딩 프레임을 사용한다. CSS `object-cover`는 미리보기 표시를 크롭할 뿐 추론 입력을 크롭하지 않는다. 따라서 영상 소스 내 중앙과 화면에 보이는 중앙이 다른 경우는 여전히 가능하다. 한 축별 화면 중앙 판정은 의도적으로 유지했다.

실제 소스를 비대칭 크롭하면 화면 중앙 위치 판정이 달라질 수 있으며 이는 해상도 오류와 다르다. 원근 변화, 가림, 비균일 늘이기, SDK 재검출 오차까지 불변이라고 보장하지 않는다. 회전 메타데이터는 브라우저가 디코딩한 프레임/고유 크기를 기준으로 하며 앱은 별도 회전 옵션을 전달하지 않는다. 실제 픽셀을 90도 돌린 영상은 자세 자체가 바뀐 입력이므로 회전 전과 동일한 upright 판정을 요구하지 않는다. 회전 메타데이터가 있는 실제 녹화 파일의 기기별 검증은 미실행이다.

## 점수·저장·PDF에 대한 영향

`lib/feedback.ts`의 내용 0.50/음성 0.25/비언어 0.25 및 미측정 영역 재정규화를 유지한다. 비언어 내부 가중치도 유지한다. 신규 눈 방향/미소 관측을 점수에 추가하지 않는다.

앞으로 새로 수행하는 분석에서는 보정된 기울기/거리/pitch/roll로 인해 기존 자세·시선/고개·손동작 점수와 그에 따른 종합 점수가 달라질 수 있다. 이는 잘못된 기하 입력을 바로잡은 효과다. 이미 저장된 분석을 자동 재실행하거나 저장 점수를 바꾸는 경로는 추가하지 않았다. 새 버전 표식은 새 분석/출처 정보에만 기록되며 스키마, 정규화, API, PDF 생성 코드는 유지한다.

회귀 테스트는 원본 저장 객체 불변, 스키마 검증, JSON 저장/재조회, 재정규화 반복, 불충분 영역 제외, 기존 가중치, PDF의 저장 점수 재사용을 포함한다. 실제 MongoDB나 사용자 저장 파일을 쓰지 않는다.

## MediaPipe 실제 브라우저 검사

설치된 `@mediapipe/tasks-vision`은 0.10.34다. 로컬 `.env.local`에는 공개 MediaPipe 버전/WASM 경로/모델 경로 override가 없다. 기본 서비스 설정은 같은 버전의 CDN WASM과 `/models`다. 진단은 외부 요청을 막은 Chromium에서 설치 패키지의 WASM과 기존 로컬 모델을 사용했다. CDN 파일과 로컬 WASM의 바이트 동일성까지 검증한 것은 아니다.

Google 공개 `pose.jpg`, `portrait.jpg`, `right_hands.jpg`를 사용했다. 정지 이미지를 균일 확대/letterbox한 canvas의 captureStream을 실제 HTMLVideoElement로 재생했다. 실제 사용자의 카메라 또는 움직이는 면접 녹화는 사용하지 않았다.

| 진단 | 네 크기의 실제 추론 결과 |
| --- | --- |
| CPU + pose 이미지 | Pose 33점, 유한 좌표, 프레임 범위 내 |
| GPU delegate 요청 + pose 이미지 | Pose 33점, 유한 좌표, 프레임 범위 내 |
| CPU + portrait 이미지 | Face 478점, 유한 좌표, 프레임 범위 내 |
| CPU + right_hands 이미지 | Gesture 손 21점, 유한 좌표, 프레임 범위 내 |
| GPU delegate 요청 + portrait 이미지 + 실제 앱 관측 함수 | Face 478점, 미소 4/4; 눈 방향은 3개 크기 center, 1920×1080 unknown |

GPU 검사는 해당 delegate를 요청한 headless Chromium 결과이며 사용자의 실제 GPU 하드웨어 성능을 대표하지 않는다. portrait 이미지의 smileLevel은 약 0.80~0.95로 미소 기본값 이상이었다. 눈 방향의 `unknown` 차이는 같은 이미지여도 SDK 계수/리샘플링/추적에 변동이 있음을 보여준다. 앱의 분류 임계값을 임의로 바꿔 이 차이를 덮지 않았다. 실제 홍채 좌표 또는 정확한 응시 각도를 측정하는 기능도 아니다.

FaceLandmarker 실행에서는 해당 투영 경고가 관측되지 않았다. PoseLandmarker와 GestureRecognizer의 첫 워밍업에서 다음 경고를 실제 재현했다. 이후 동일 인스턴스의 본 추론에서는 같은 경고가 반복 관측되지 않았다. 로그 횟수만으로 영향의 유무를 판단하지 않는다.

```
landmark_projection_calculator.cc:81
Using NORM_RECT without IMAGE_DIMENSIONS is only supported for the square ROI.
```

`browser-analyzer.ts`의 이전 1424행은 로그 전달 지점이며 경고 생성 지점이 아니다. 진단은 서비스의 로그 필터를 사용하지 않고 태스크/초기화/워밍업/본 추론을 구분해 기록한다. 중복 프레임 방지 및 모델 초기화 정책은 바꾸지 않았다. 추가 추론은 이 독립 QA 스크립트에서만 수행했다.

공식 계산기는 NORM_RECT 연결, IMAGE_DIMENSIONS 미연결 분기에서 경고한 뒤 투영을 계속한다. 공식 v0.10.33 그래프에서 Face는 영상 크기를 투영 노드에 연결하고 Pose/Hand는 일부 투영에 연결하지 않는다. 설치된 0.10.34에 대한 발생 태스크는 위 실제 실행으로 별도 확인했다.

- [공식 계산기](https://github.com/google-ai-edge/mediapipe/blob/v0.10.33/mediapipe/calculators/util/landmark_projection_calculator.cc)
- [Face 그래프](https://github.com/google-ai-edge/mediapipe/blob/v0.10.33/mediapipe/tasks/cc/vision/face_landmarker/face_landmarks_detector_graph.cc)
- [Pose 그래프](https://github.com/google-ai-edge/mediapipe/blob/v0.10.33/mediapipe/tasks/cc/vision/pose_landmarker/pose_landmarks_detector_graph.cc)
- [Hand 그래프](https://github.com/google-ai-edge/mediapipe/blob/v0.10.33/mediapipe/tasks/cc/vision/hand_landmarker/hand_landmarks_detector_graph.cc)

유한하고 범위 내인 좌표가 나왔다는 사실은 좌표 정확성의 증명이 아니다. portrait 이미지에서는 몸이 가려져 Pose 일부 좌표가 프레임 밖에 있었고, Gesture 검출 여부도 크기에 따라 달랐다. 기존 visibility/범위 검증은 유지하며 이런 출력을 임의로 보정하지 않는다. SDK 내부 투영 정확도, 동적 시선/미소의 실사용 민감도·특이도는 미확인이다. SDK 교체/모델 변경을 정당화할 근거가 충분하지 않아 변경하지 않았다.

## 검증 결과와 재실행

| 명령 | 결과 |
| --- | --- |
| 관련 비언어/점수/미디어/저장/PDF 회귀 테스트 | 197 통과, 실패 0 |
| `npm.cmd test` | 635 통과, 실패/건너뜀 0 |
| `npm.cmd run lint` | 통과 |
| `npm.cmd run typecheck` | 통과 |
| `npm.cmd run build -- --webpack` | Next.js 16.3.3 webpack 빌드 통과; 정적 페이지 47개 생성 |
| 독립 Chromium SDK 진단 | CPU 3종 이미지, GPU delegate 요청 2종 이미지 실행; 페이지 오류 0 |

검사 로그는 `artifacts/nonverbal-{full-test,regression,lint,typecheck,build}.log`, SDK 로그는 `artifacts/nonverbal-sdk-*.log`에 있다. 공개 검증 이미지는 같은 디렉터리에만 둔다. 재실행 예:

```powershell
node --test tests/nonverbal-geometry.test.js tests/nonverbal-smile-calibration.test.js
node scripts/check-nonverbal-sdk.mjs artifacts/nonverbal-sdk-pose-fixture.jpg CPU pose
node scripts/check-nonverbal-sdk.mjs artifacts/nonverbal-sdk-portrait.jpg GPU pose
node scripts/check-nonverbal-sdk.mjs artifacts/nonverbal-sdk-right_hands.jpg CPU hand
```

진단 스크립트는 이미지 경로를 읽기만 하며 DB/API/사용자 미디어에 접근하지 않는다. 전체 검사 중 점수 스냅샷, 실제 사용자 데이터, 기존 PDF를 재저장하지 않았다.
