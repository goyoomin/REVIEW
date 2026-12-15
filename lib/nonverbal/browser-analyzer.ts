"use client";

import { createGestureObserver, excessiveGestureScore } from "./gesture-observer";
import { imageYScale, landmarkDistance, type ImageDimensions } from "./geometry";
import {
  FaceLandmarker,
  FilesetResolver,
  GestureRecognizer,
  PoseLandmarker,
} from "@mediapipe/tasks-vision";

import {
  NONVERBAL_CONFIG,
  normalizeNonverbalSummary,
  type NonverbalAnalysisSummary,
  type NonverbalVoiceSignals,
} from "@/lib/nonverbal/metrics";
import {
  FACE_MODEL_PATH,
  GESTURE_MODEL_PATH,
  MEDIAPIPE_TASKS_VERSION,
  MEDIAPIPE_WASM_ROOT,
  NONVERBAL_ANALYSIS_VERSION,
  MEDIAPIPE_DEFAULT_DELEGATE,
  NONVERBAL_SAMPLING_POLICY,
  NONVERBAL_ANALYZER_LIMITS,
  POSE_MODEL_PATH,
  SUPPRESSED_MEDIAPIPE_LOG,
} from "@/lib/nonverbal/constants";

export {
  FACE_MODEL_PATH,
  GESTURE_MODEL_PATH,
  MEDIAPIPE_TASKS_VERSION,
  MEDIAPIPE_WASM_ROOT,
  POSE_MODEL_PATH,
};

export type NonverbalProgress = {
  progressRatio: number;
  elapsedVideoSeconds: number;
  totalVideoSeconds: number;
  etaSeconds: number;
  sampledFrames: number;
  processedFrames: number;
  analyzedFrames: number;
  failedFrames: number;
  faceDetectedFrames: number;
  poseDetectedFrames: number;
  handDetectedFrames: number;
  samplingFps: number;
};

export type AnalyzerBundle = {
  face: FaceLandmarker;
  pose: PoseLandmarker;
  gesture: GestureRecognizer;
  close: () => void;
};

type BlendShapeCategory = {
  categoryName: string;
  score: number;
};

type SamplingPlan = {
  intervalSeconds: number;
  samplingFps: number;
  expectedSampleCount: number;
  sampleTimes: number[];
};

type HeadSample = { time: number; yaw: number; pitch: number; roll: number };
type PostureSample = { time: number; shoulderTilt: number; torsoTilt: number };

type SegmentStats = {
  sampledFrames: number;
  processedFrames: number;
  analyzedFrames: number;
  failedFrames: number;
  faceDetectedFrames: number;
  poseDetectedFrames: number;
  handDetectedFrames: number;
  smileFrames: number;
  neutralFaceFrames: number;
  blinkCount: number;
  tensionScoreSum: number;
  nodCount: number;
  headShakeCount: number;
  selfTouchCount: number;
  bodySwaySum: number;
  bodySwaySamples: number;
  shoulderDiffSum: number;
  shoulderDiffSamples: number;
  slouchFrames: number;
  handMovementSum: number;
  handMovementSamples: number;
};

type TaskAttempt<T> =
  | {
      ok: true;
      value: T;
    }
  | {
      ok: false;
      error: unknown;
    };

type FrameErrorTracker = {
  firstFrameError: string;
  lastFrameError: string;
  mediaPipeErrorCount: number;
  loggedFrameErrors: number;
};

export class NonverbalAnalyzerError extends Error {
  code: string;
  userMessage: string;
  details?: string;

  constructor(
    code: string,
    userMessage: string,
    options?: {
      details?: string;
      cause?: unknown;
    }
  ) {
    super(options?.details ? `${userMessage} (${options.details})` : userMessage);
    this.name = "NonverbalAnalyzerError";
    this.code = code;
    this.userMessage = userMessage;
    this.details = options?.details;

    if (options?.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

export async function createAnalyzers(
  options: { delegate?: "CPU" | "GPU"; live?: boolean } = {}
): Promise<AnalyzerBundle> {
  // Emscripten captures console.error.bind(console) during initialization.
  // Its captured function must already filter the informational native log,
  // including when a cancelled initialization is disposed after unmount.
  const restoreConsole = interceptKnownMediapipeLogs();
  try {
    return await initializeAnalyzers(options);
  } finally {
    restoreConsole();
  }
}

async function initializeAnalyzers(
  options: { delegate?: "CPU" | "GPU"; live?: boolean }
): Promise<AnalyzerBundle> {
  console.info("[nonverbal] MediaPipe WASM load start", {
    version: MEDIAPIPE_TASKS_VERSION,
    wasmRoot: MEDIAPIPE_WASM_ROOT,
  });

  let vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

  try {
    vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);
  } catch (error) {
    throw new NonverbalAnalyzerError(
      "WASM_LOAD_FAILED",
      "비언어 분석 엔진을 불러오지 못했습니다.",
      {
        details: `MediaPipe WASM load failed: ${MEDIAPIPE_WASM_ROOT}`,
        cause: error,
      }
    );
  }

  const createdTasks: Array<{ close(): void }> = [];
  try {
    const face = await createTask("FaceLandmarker", FACE_MODEL_PATH, () =>
      FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: FACE_MODEL_PATH,
          delegate: options.delegate ?? MEDIAPIPE_DEFAULT_DELEGATE,
        },
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: !options.live,
        runningMode: "VIDEO",
        numFaces: 1,
      })
    );

    createdTasks.push(face);

    const pose = await createTask("PoseLandmarker", POSE_MODEL_PATH, () =>
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: POSE_MODEL_PATH,
          delegate: options.delegate ?? MEDIAPIPE_DEFAULT_DELEGATE,
        },
        runningMode: "VIDEO",
        numPoses: 1,
      })
    );

    createdTasks.push(pose);

    const gesture = await createTask("GestureRecognizer", GESTURE_MODEL_PATH, () =>
      GestureRecognizer.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: GESTURE_MODEL_PATH,
          delegate: options.delegate ?? MEDIAPIPE_DEFAULT_DELEGATE,
        },
        runningMode: "VIDEO",
        numHands: 2,
      })
    );

    createdTasks.push(gesture);

    console.info("[nonverbal] MediaPipe models ready", {
      delegate: options.delegate ?? MEDIAPIPE_DEFAULT_DELEGATE,
      face: FACE_MODEL_PATH,
      pose: POSE_MODEL_PATH,
      gesture: GESTURE_MODEL_PATH,
    });

    let closed = false;
    const closeTask = (task: { close(): void }) => {
      const restoreConsole = interceptKnownMediapipeLogs();
      try {
        task.close();
      } catch {
        // React can clean up an abandoned initialization while MediaPipe is disposing.
      } finally {
        restoreConsole();
      }
    };

    return {
      face,
      pose,
      gesture,
      close: () => {
        if (closed) return;
        closed = true;
        closeTask(face);
        closeTask(pose);
        closeTask(gesture);
      },
    };
  } catch (error) {
    for (const task of createdTasks) {
      try { task.close(); } catch { /* Best-effort cleanup before delegate fallback. */ }
    }
    throw error;
  }
}

export async function createLiveAnalyzers(): Promise<AnalyzerBundle> {
  try {
    return await createAnalyzers({ delegate: "GPU", live: true });
  } catch (error) {
    console.warn("[nonverbal] GPU initialization unavailable; using CPU", error);
    return createAnalyzers({ delegate: "CPU", live: true });
  }
}

async function createTask<T>(name: string, modelPath: string, factory: () => Promise<T>) {
  await validateModelAsset(name, modelPath);

  try {
    const task = await factory();
    console.info("[nonverbal] model load ok", { name, modelPath });
    return task;
  } catch (error) {
    throw new NonverbalAnalyzerError(
      "MODEL_LOAD_FAILED",
      `${name} 모델을 불러오지 못했습니다.`,
      {
        details: `${name} load failed. Check ${modelPath} under public/models and MediaPipe version ${MEDIAPIPE_TASKS_VERSION}.`,
        cause: error,
      }
    );
  }
}

async function validateModelAsset(name: string, modelPath: string) {
  try {
    const response = await fetch(modelPath, {
      method: "HEAD",
      cache: "no-store",
    });
    const contentLengthHeader = response.headers.get("content-length");
const contentLength =
  contentLengthHeader === null ? null : Number(contentLengthHeader);

if (!response.ok) {
  throw new NonverbalAnalyzerError(
    "MODEL_ASSET_NOT_FOUND",
    `${name} 모델 파일을 찾을 수 없습니다.`,
    {
      details: `${modelPath} responded with ${response.status}.`,
    }
  );
}

// content-length 헤더가 실제로 존재하고,
// 명시적으로 0인 경우에만 빈 파일로 판단
if (
  contentLength !== null &&
  Number.isFinite(contentLength) &&
  contentLength === 0
) {
  throw new NonverbalAnalyzerError(
    "MODEL_ASSET_EMPTY",
    `${name} 모델 파일이 비어 있습니다.`,
    {
      details: `${modelPath} has content-length 0.`,
    }
  );
}

console.info("[nonverbal] model asset ok", {
  name,
  modelPath,
  contentLength:
    contentLength !== null && Number.isFinite(contentLength)
      ? contentLength
      : null,
});
  } catch (error) {
    if (error instanceof NonverbalAnalyzerError) {
      throw error;
    }

    console.warn("[nonverbal] model asset preflight failed; MediaPipe load will retry", {
      name,
      modelPath,
      error,
    });
  }
}

function createSegmentStats(): SegmentStats {
  return {
    sampledFrames: 0,
    processedFrames: 0,
    analyzedFrames: 0,
    failedFrames: 0,
    faceDetectedFrames: 0,
    poseDetectedFrames: 0,
    handDetectedFrames: 0,
    smileFrames: 0,
    neutralFaceFrames: 0,
    blinkCount: 0,
    tensionScoreSum: 0,
    nodCount: 0,
    headShakeCount: 0,
    selfTouchCount: 0,
    bodySwaySum: 0,
    bodySwaySamples: 0,
    shoulderDiffSum: 0,
    shoulderDiffSamples: 0,
    slouchFrames: 0,
    handMovementSum: 0,
    handMovementSamples: 0,
  };
}

function getSegment(map: Map<number, SegmentStats>, mediaTime: number) {
  const index = Math.floor(mediaTime / NONVERBAL_CONFIG.sampling.segmentSeconds);
  const existing = map.get(index);
  if (existing) return existing;

  const created = createSegmentStats();
  map.set(index, created);
  return created;
}

function getSamplingPlan(durationSeconds: number): SamplingPlan {
  const safeDuration = Number.isFinite(durationSeconds) ? Math.max(0, durationSeconds) : 0;
  let targetFps: number = NONVERBAL_SAMPLING_POLICY.shortFps;

  if (safeDuration > NONVERBAL_SAMPLING_POLICY.mediumMaxSeconds) {
    targetFps = Math.min(NONVERBAL_SAMPLING_POLICY.longMaxFps, NONVERBAL_CONFIG.sampling.longVideoMaxFrames / safeDuration);
  } else if (safeDuration > NONVERBAL_SAMPLING_POLICY.shortMaxSeconds) {
    targetFps = NONVERBAL_SAMPLING_POLICY.mediumFps;
  }

  const initialIntervalSeconds = clamp(
    1 / Math.max(0.25, targetFps),
    NONVERBAL_CONFIG.sampling.minIntervalSeconds,
    NONVERBAL_CONFIG.sampling.maxIntervalSeconds
  );
  const cappedExpectedCount =
    safeDuration > 0
      ? Math.ceil(safeDuration / initialIntervalSeconds)
      : NONVERBAL_CONFIG.sampling.targetFrames;
  const expectedSampleCount = Math.max(
    1,
    Math.min(NONVERBAL_CONFIG.sampling.longVideoMaxFrames, cappedExpectedCount)
  );
  const intervalSeconds =
    safeDuration > NONVERBAL_SAMPLING_POLICY.mediumMaxSeconds
      ? Math.max(initialIntervalSeconds, safeDuration / expectedSampleCount)
      : initialIntervalSeconds;
  const sampleTimes = buildSampleTimes(safeDuration, intervalSeconds, expectedSampleCount);

  return {
    intervalSeconds,
    samplingFps: round3(1 / intervalSeconds),
    expectedSampleCount: sampleTimes.length,
    sampleTimes,
  };
}

function buildSampleTimes(durationSeconds: number, intervalSeconds: number, maxSamples: number) {
  const safeDuration = Math.max(0, durationSeconds);
  if (safeDuration <= 0 || maxSamples <= 0) return [];

  const trim = Math.min(NONVERBAL_CONFIG.sampling.trimSeconds, safeDuration / 4);
  const minTime = trim;
  const maxTime = Math.max(minTime, safeDuration - trim);
  const times: number[] = [];

  for (
    let time = minTime;
    time <= maxTime && times.length < maxSamples;
    time += intervalSeconds
  ) {
    times.push(round3(Math.min(time, maxTime)));
  }

  const last = times[times.length - 1] ?? 0;
  if (last < maxTime && times.length < maxSamples) {
    times.push(round3(maxTime));
  }

  return times;
}

export async function analyzeNonverbalSignals(
  video: HTMLVideoElement,
  analyzers: AnalyzerBundle,
  voiceSignals: NonverbalVoiceSignals,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: NonverbalProgress) => void;
  }
): Promise<NonverbalAnalysisSummary> {
  assertNotAborted(options?.signal);

  const durationSeconds = getPlayableVideoDuration(video);
  if (durationSeconds <= 0) {
    throw new NonverbalAnalyzerError(
      "VIDEO_METADATA_INVALID",
      "영상 길이를 확인하지 못했습니다.",
      {
        details: `Invalid duration: ${video.duration}, seekable=${getVideoSeekableDuration(video)}`,
      }
    );
  }

  const samplingPlan = getSamplingPlan(durationSeconds);
  if (samplingPlan.sampleTimes.length === 0) {
    throw new NonverbalAnalyzerError(
      "NO_SAMPLE_FRAMES",
      "분석할 영상 프레임을 만들지 못했습니다.",
      {
        details: `duration=${durationSeconds}, interval=${samplingPlan.intervalSeconds}`,
      }
    );
  }

  const segments = new Map<number, SegmentStats>();
  const errors: FrameErrorTracker = {
    firstFrameError: "",
    lastFrameError: "",
    mediaPipeErrorCount: 0,
    loggedFrameErrors: 0,
  };

  let sampledFrames = 0;
  let processedFrames = 0;
  let analyzedFrames = 0;
  let failedFrames = 0;
  let faceDetectedFrames = 0;
  let poseDetectedFrames = 0;
  let handDetectedFrames = 0;
  let postureFrames = 0;
  let blinkCount = 0;
  let tensionScoreSum = 0;
  let nodCount = 0;
  let headShakeCount = 0;
  let selfTouchCount = 0;
  let bodySwaySum = 0;
  let bodySwaySamples = 0;
  let shoulderDiffSum = 0;
  let shoulderDiffSamples = 0;
  let handMovementSum = 0;
  let handMovementSamples = 0;
  let excessiveGestureSum = 0;
  const headSamples: HeadSample[] = [];
  const postureSamples: PostureSample[] = [];

  let lastTimestampMs = -1;
  let lastMediaTime = -1;
  let prevBlinking = false;
  let closedBlinkFrames = 0;
  let lastBlinkTime = -Infinity;

  let shakeReadyDirection: "left" | "right" | null = null;
  let nodReadyDirection: "up" | "down" | null = null;
  let lastShakeFrame = -9999;
  let lastNodFrame = -9999;

  let prevShoulderMidX: number | null = null;
  const observeGesture = createGestureObserver();
  let lastProgressRatio = 0;
  let smoothedEtaSeconds = 0;
  let hasSmoothedEta = false;

  const previousPlaybackRate = video.playbackRate;
  const previousMuted = video.muted;
  const startedAt = performance.now();
  const firstSampleTime = samplingPlan.sampleTimes[0] ?? 0;
  const lastSampleTime = samplingPlan.sampleTimes[samplingPlan.sampleTimes.length - 1] ?? 0;

  console.info("[nonverbal] analysis start", {
    durationSeconds: round3(durationSeconds),
    width: video.videoWidth,
    height: video.videoHeight,
    samplingFps: samplingPlan.samplingFps,
    sampleCount: samplingPlan.sampleTimes.length,
    firstSampleTime,
    lastSampleTime,
  });

  try {
    video.pause();
    video.muted = true;
    video.playbackRate = 1;

    for (let index = 0; index < samplingPlan.sampleTimes.length; index += 1) {
      assertNotAborted(options?.signal);

      const sampleTime = samplingPlan.sampleTimes[index];
      sampledFrames += 1;
      const segment = getSegment(segments, sampleTime);
      segment.sampledFrames += 1;

      try {
        await seekVideo(video, sampleTime, options?.signal);
        await waitForVideoFrameReady(video, options?.signal);
      } catch (error) {
        failedFrames += 1;
        segment.failedFrames += 1;
        recordFrameFailure(errors, "video seek/frame", sampleTime, error);
        emitProgress();
        continue;
      }

      // A seek can resolve to the previous decoded frame. Duplicate frames do
      // not represent another behavioural observation.
      if (Math.abs(video.currentTime - lastMediaTime) < 0.001) {
        failedFrames += 1;
        segment.failedFrames += 1;
        emitProgress();
        continue;
      }
      lastMediaTime = video.currentTime;

      const timestampMs = Math.max(
        Math.round(video.currentTime * 1000),
        lastTimestampMs + 1
      );
      lastTimestampMs = timestampMs;
      const dimensions = { width: video.videoWidth, height: video.videoHeight };
      const yScale = imageYScale(dimensions);

      const faceAttempt = runMediaPipeTask("FaceLandmarker", sampleTime, errors, () =>
        analyzers.face.detectForVideo(video, timestampMs)
      );
      const poseAttempt = runMediaPipeTask("PoseLandmarker", sampleTime, errors, () =>
        analyzers.pose.detectForVideo(video, timestampMs)
      );
      const gestureAttempt = runMediaPipeTask("GestureRecognizer", sampleTime, errors, () =>
        analyzers.gesture.recognizeForVideo(video, timestampMs)
      );

      const frameProcessed = faceAttempt.ok || poseAttempt.ok || gestureAttempt.ok;
      if (!frameProcessed) {
        failedFrames += 1;
        segment.failedFrames += 1;
        emitProgress();
        continue;
      }

      processedFrames += 1;
      segment.processedFrames += 1;

      const faceResult = faceAttempt.ok ? faceAttempt.value : null;
      const poseResult = poseAttempt.ok ? poseAttempt.value : null;
      const gestureResult = gestureAttempt.ok ? gestureAttempt.value : null;

      const blendshapes = faceResult?.faceBlendshapes?.[0]?.categories ?? [];
      const hasFace =
        blendshapes.length > 0 || (faceResult?.faceLandmarks?.[0]?.length ?? 0) > 0;
      const poseLandmarks = poseResult?.landmarks?.[0];
      const hasPose = Array.isArray(poseLandmarks) && poseLandmarks.length > 0;


      if (hasFace) {
        faceDetectedFrames += 1;
        segment.faceDetectedFrames += 1;

        const faceLandmarks = faceResult?.faceLandmarks?.[0] ?? [];
        const faceHeadSample = getFaceHeadSample(faceLandmarks, video.currentTime, dimensions);
        if (faceHeadSample) headSamples.push(faceHeadSample);

        const smileLeft = getScore(blendshapes, "mouthSmileLeft");
        const smileRight = getScore(blendshapes, "mouthSmileRight");
        const averageSmile = (smileLeft + smileRight) / 2;

        if (averageSmile >= NONVERBAL_CONFIG.expression.smileThreshold) {
          segment.smileFrames += 1;
        }

        const browInnerUp = getScore(blendshapes, "browInnerUp");
        const eyeWideAvg =
          (getScore(blendshapes, "eyeWideLeft") + getScore(blendshapes, "eyeWideRight")) / 2;
        const jawOpen = getScore(blendshapes, "jawOpen");
        const mouthPressAvg =
          (getScore(blendshapes, "mouthPressLeft") + getScore(blendshapes, "mouthPressRight")) /
          2;
        const tensionValue =
          browInnerUp * NONVERBAL_CONFIG.expression.tensionWeight.browInnerUp +
          eyeWideAvg * NONVERBAL_CONFIG.expression.tensionWeight.eyeWide +
          jawOpen * NONVERBAL_CONFIG.expression.tensionWeight.jawOpen +
          mouthPressAvg * NONVERBAL_CONFIG.expression.tensionWeight.mouthPress;

        tensionScoreSum += tensionValue;
        segment.tensionScoreSum += tensionValue;

        const isNeutralFace =
          averageSmile < NONVERBAL_CONFIG.expression.neutralSmileThreshold &&
          tensionValue < NONVERBAL_CONFIG.expression.neutralTensionThreshold;

        if (isNeutralFace) {
          segment.neutralFaceFrames += 1;
        }

        const leftBlink = getScore(blendshapes, "eyeBlinkLeft");
        const rightBlink = getScore(blendshapes, "eyeBlinkRight");
        const blinkScore = (leftBlink + rightBlink) / 2;

        if (blinkScore >= NONVERBAL_CONFIG.blink.closeThreshold) {
          closedBlinkFrames += 1;
          prevBlinking = true;
        } else if (prevBlinking && blinkScore <= NONVERBAL_CONFIG.blink.openThreshold) {
          if (
            closedBlinkFrames >= NONVERBAL_CONFIG.blink.minClosedFrames &&
            video.currentTime - lastBlinkTime >= NONVERBAL_CONFIG.blink.cooldownSeconds
          ) {
            blinkCount += 1;
            segment.blinkCount += 1;
            lastBlinkTime = video.currentTime;
          }
          prevBlinking = false;
          closedBlinkFrames = 0;
        }
      }

      if (hasPose && poseLandmarks && hasUsablePostureLandmarks(poseLandmarks)) {
        poseDetectedFrames += 1;
        postureFrames += 1;
        segment.poseDetectedFrames += 1;

        const nose = poseLandmarks[0];
        const leftEar = poseLandmarks[7];
        const rightEar = poseLandmarks[8];
        const leftShoulder = poseLandmarks[11];
        const rightShoulder = poseLandmarks[12];
        const leftWrist = poseLandmarks[15];
        const rightWrist = poseLandmarks[16];

        if (
          nose &&
          leftEar &&
          rightEar &&
          leftShoulder &&
          rightShoulder &&
          leftWrist &&
          rightWrist
        ) {
          const shoulderWidth = Math.max(0.04, Math.abs(rightShoulder.x - leftShoulder.x));
          const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
          const shoulderMidY = (leftShoulder.y + rightShoulder.y) / 2;
          const earSpan = Math.max(0.04, Math.abs(rightEar.x - leftEar.x));
          const yaw = (nose.x - shoulderMidX) / earSpan;
          const pitch = (nose.y - shoulderMidY) * yScale / shoulderWidth;

          if (yaw >= NONVERBAL_CONFIG.headMotion.shakeSideThreshold) {
            if (
              shakeReadyDirection === "left" &&
              sampledFrames - lastShakeFrame >= NONVERBAL_CONFIG.headMotion.eventCooldownFrames
            ) {
              headShakeCount += 1;
              segment.headShakeCount += 1;
              lastShakeFrame = sampledFrames;
              shakeReadyDirection = null;
            } else {
              shakeReadyDirection = "right";
            }
          } else if (yaw <= -NONVERBAL_CONFIG.headMotion.shakeSideThreshold) {
            if (
              shakeReadyDirection === "right" &&
              sampledFrames - lastShakeFrame >= NONVERBAL_CONFIG.headMotion.eventCooldownFrames
            ) {
              headShakeCount += 1;
              segment.headShakeCount += 1;
              lastShakeFrame = sampledFrames;
              shakeReadyDirection = null;
            } else {
              shakeReadyDirection = "left";
            }
          }

          if (pitch >= NONVERBAL_CONFIG.headMotion.nodDownThreshold) {
            if (
              nodReadyDirection === "up" &&
              sampledFrames - lastNodFrame >= NONVERBAL_CONFIG.headMotion.eventCooldownFrames
            ) {
              nodCount += 1;
              segment.nodCount += 1;
              lastNodFrame = sampledFrames;
              nodReadyDirection = null;
            } else {
              nodReadyDirection = "down";
            }
          } else if (pitch <= NONVERBAL_CONFIG.headMotion.nodUpThreshold) {
            if (
              nodReadyDirection === "down" &&
              sampledFrames - lastNodFrame >= NONVERBAL_CONFIG.headMotion.eventCooldownFrames
            ) {
              nodCount += 1;
              segment.nodCount += 1;
              lastNodFrame = sampledFrames;
              nodReadyDirection = null;
            } else {
              nodReadyDirection = "up";
            }
          }

          const shoulderDiff = Math.abs(leftShoulder.y - rightShoulder.y) * yScale / shoulderWidth;
          postureSamples.push({
            time: video.currentTime,
            shoulderTilt: (leftShoulder.y - rightShoulder.y) * yScale / shoulderWidth,
            torsoTilt: pitch,
          });
          shoulderDiffSum += shoulderDiff;
          shoulderDiffSamples += 1;
          segment.shoulderDiffSum += shoulderDiff;
          segment.shoulderDiffSamples += 1;

          if (Math.abs(pitch) > NONVERBAL_CONFIG.posture.slouchPitchThreshold && pitch > 0) {
            segment.slouchFrames += 1;
          }

          if (prevShoulderMidX !== null) {
            const swayDelta = Math.abs(shoulderMidX - prevShoulderMidX) / shoulderWidth;
            bodySwaySum += swayDelta;
            bodySwaySamples += 1;
            segment.bodySwaySum += swayDelta;
            segment.bodySwaySamples += 1;
          }
          prevShoulderMidX = shoulderMidX;

        }
      }

      if (!hasPose || !poseLandmarks || !hasUsablePostureLandmarks(poseLandmarks)) {
        prevShoulderMidX = null;
      }

      const gestureObservation = observeGesture(
        faceResult?.faceLandmarks?.[0] ?? [], poseLandmarks ?? [],
        gestureResult?.landmarks ?? [], timestampMs, dimensions
      );
      const hasVisibleHand = gestureObservation.handDetected;
      if (gestureObservation.movement !== null) {
        excessiveGestureSum += excessiveGestureScore(gestureObservation.movement);
        handMovementSum += gestureObservation.movement;
        handMovementSamples += 1;
        segment.handMovementSum += gestureObservation.movement;
        segment.handMovementSamples += 1;
      }
      if (gestureObservation.touchStarted) {
        selfTouchCount += 1;
        segment.selfTouchCount += 1;
      }

      if (hasVisibleHand) {
        handDetectedFrames += 1;
        segment.handDetectedFrames += 1;
      }

      if (hasFace || hasPose || hasVisibleHand) {
        analyzedFrames += 1;
        segment.analyzedFrames += 1;
      }

      if (sampledFrames % NONVERBAL_CONFIG.sampling.yieldEveryFrames === 0) {
        await nextAnimationFrame(options?.signal);
      }

      emitProgress();
    }
  } finally {
    video.pause();
    video.playbackRate = previousPlaybackRate;
    video.muted = previousMuted;
  }

  if (sampledFrames === 0) {
    throw new NonverbalAnalyzerError(
      "NO_SAMPLE_FRAMES",
      "분석할 영상 프레임이 없습니다.",
      {
        details: `duration=${durationSeconds}`,
      }
    );
  }

  if (processedFrames === 0) {
    emitProgress(true);
    throw new NonverbalAnalyzerError(
      "ALL_FRAMES_FAILED",
      "영상 프레임을 처리하지 못했습니다.",
      {
        details:
          errors.firstFrameError ||
          "Every sampled frame failed before or during MediaPipe detection.",
      }
    );
  }

  const validSegments = Array.from(segments.values()).filter(
    (segment) => segment.sampledFrames > 0
  );

  const smileRatio = ratioBySegments(validSegments, "smileFrames", "faceDetectedFrames");
  const neutralFaceRatio = ratioBySegments(
    validSegments,
    "neutralFaceFrames",
    "faceDetectedFrames"
  );
  const handVisibilityRatio = ratioBySegments(
    validSegments,
    "handDetectedFrames",
    "processedFrames"
  );
  const slouchRatio = ratioBySegments(validSegments, "slouchFrames", "poseDetectedFrames");
  const averageTension =
    faceDetectedFrames > 0 ? clamp((tensionScoreSum / faceDetectedFrames) * 100, 0, 100) : 0;
  const averageSway = bodySwaySamples > 0 ? bodySwaySum / bodySwaySamples : 0;
  const averageShoulderDiff =
    shoulderDiffSamples > 0 ? shoulderDiffSum / shoulderDiffSamples : 0;
  const averageHandMovement =
    handMovementSamples > 0 ? handMovementSum / handMovementSamples : 0;

  const bodySwayScore = clamp(
    (averageSway / NONVERBAL_CONFIG.posture.swayReference) * 100,
    0,
    100
  );
  const shoulderBalanceScore = clamp(
    100 -
      (averageShoulderDiff / NONVERBAL_CONFIG.posture.shoulderBalanceReference) * 100,
    0,
    100
  );
  const slouchHintScore = clamp(slouchRatio * 100, 0, 100);
  const postureStability = clamp(
    100 -
      (bodySwayScore * 0.5 + (100 - shoulderBalanceScore) * 0.3 + slouchHintScore * 0.2),
    0,
    100
  );
  const handMovementScore = clamp(
    (averageHandMovement / NONVERBAL_CONFIG.gesture.handMovementReference) * 100,
    0,
    100
  );
  const overGestureHintScore = clamp(
    handMovementSamples > 0 ? excessiveGestureSum / handMovementSamples : 0,
    0,
    100
  );
  const processedRatio = safeRatio(processedFrames, sampledFrames);
  const analyzedRatio = safeRatio(analyzedFrames, processedFrames);
  const faceDetectionRatio = safeRatio(faceDetectedFrames, processedFrames);
  const poseDetectionRatio = safeRatio(poseDetectedFrames, processedFrames);
  const handDetectionRatio = safeRatio(handDetectedFrames, processedFrames);
  const expressionConfidence = clamp01(processedRatio * 0.25 + faceDetectionRatio * 0.75);
  const postureConfidence = clamp01(processedRatio * 0.25 + poseDetectionRatio * 0.75);
  const gazeConfidence = clamp01(processedRatio * 0.25 + faceDetectionRatio * 0.75);
  const gestureConfidence = clamp01(processedRatio * 0.35 + handDetectionRatio * 0.65);
  const headTemporal = evaluateHeadSamples(headSamples, durationSeconds);
  const postureTemporal = evaluatePostureSamples(postureSamples, durationSeconds);
  const expressionStatus = isAreaAvailable(faceDetectedFrames, processedFrames) ? "available" : "insufficient";
  const gazeHeadStatus = headTemporal.available ? "available" : "insufficient";
  const postureStatus = postureTemporal.available ? "available" : "insufficient";
  const gestureStatus = isAreaAvailable(handDetectedFrames, processedFrames) && handMovementSamples >= 3 ? "available" : "insufficient";
  const overallConfidence = clamp01(
    processedRatio * 0.28 +
      analyzedRatio * 0.2 +
      expressionConfidence * 0.2 +
      postureConfidence * 0.2 +
      Math.max(gestureConfidence, 0.2) * 0.12
  );

  const normalized = normalizeNonverbalSummary({
    smileRatio,
    neutralFaceRatio,
    blinkCount,
    tensionHintScore: averageTension,

    forwardGazeRatio: headTemporal.forwardRatio,
    gazeAwayCount: headTemporal.gazeAwayCount,
    nodCount,
    headShakeCount,

    postureStability: postureTemporal.available ? postureTemporal.score : postureStability,
    bodySwayScore,
    shoulderBalanceScore,
    slouchHintScore,

    handVisibilityRatio,
    handMovementScore,
    gestureMovementSamples: handMovementSamples,
    selfTouchCount,
    overGestureHintScore,

    speakingRate: voiceSignals.speakingRate,
    pauseRatio: voiceSignals.pauseRatio,
    fillerWordCount: voiceSignals.fillerWordCount,

    durationSeconds,
    sampledFrames,
    processedFrames,
    analyzedFrames,
    failedFrames,
    detectedPostureFrames: postureFrames,
    totalFrames: sampledFrames,
    handUsageRatio: handVisibilityRatio,
    faceDetectedFrames,
    poseDetectedFrames,
    handDetectedFrames,
    faceDetectionRatio,
    poseDetectionRatio,
    handDetectionRatio,
    expressionConfidence,
    postureConfidence,
    gestureConfidence,
    gazeConfidence,
    confidence: overallConfidence,
    overallConfidence,
    samplingFps: samplingPlan.samplingFps,
    firstFrameError: errors.firstFrameError,
    lastFrameError: errors.lastFrameError,
    mediaPipeErrorCount: errors.mediaPipeErrorCount,
    analysisVersion: NONVERBAL_ANALYSIS_VERSION,
    expressionStatus,
    gazeHeadStatus,
    postureStatus,
    gestureStatus,
    trackingStability: average([faceDetectionRatio, poseDetectionRatio, analyzedRatio]),
    blinkRatePerMinute: durationSeconds > 0 ? (blinkCount / durationSeconds) * 60 : null,
    baselineApplied: headTemporal.baselineApplied || postureTemporal.baselineApplied,
  });

  if (
    normalized.analyzedFrames <
    NONVERBAL_ANALYZER_LIMITS.lowConfidenceMinAnalyzedFrames
  ) {
    normalized.overallConfidence = Math.min(normalized.overallConfidence, 0.45);
    normalized.confidence = normalized.overallConfidence;
  }

  emitProgress(true);
  console.info("[nonverbal] analysis complete", {
    durationSeconds: round3(durationSeconds),
    samplingFps: samplingPlan.samplingFps,
    sampledFrames,
    processedFrames,
    analyzedFrames,
    failedFrames,
    faceDetectedFrames,
    poseDetectedFrames,
    handDetectedFrames,
    faceDetectionRatio,
    poseDetectionRatio,
    handDetectionRatio,
    overallConfidence: normalized.overallConfidence,
    firstFrameError: errors.firstFrameError,
    lastFrameError: errors.lastFrameError,
    mediaPipeErrorCount: errors.mediaPipeErrorCount,
  });

  return normalized;

  function emitProgress(done = false) {
    if (!options?.onProgress) return;

    const progressBySamples = clamp(
      sampledFrames / Math.max(1, samplingPlan.sampleTimes.length),
      0,
      1
    );
    const progressRatio = done ? 1 : clamp(Math.max(lastProgressRatio, progressBySamples), 0, 0.999);
    lastProgressRatio = progressRatio;

    const elapsedWallSeconds = (performance.now() - startedAt) / 1000;
    const remainingSamples = Math.max(0, samplingPlan.sampleTimes.length - sampledFrames);
    const rawEtaSeconds =
      sampledFrames > 0 ? remainingSamples * (elapsedWallSeconds / sampledFrames) : 0;

    if (!hasSmoothedEta) {
      smoothedEtaSeconds = rawEtaSeconds;
      hasSmoothedEta = true;
    } else {
      const etaAlpha = 0.18;
      smoothedEtaSeconds += etaAlpha * (rawEtaSeconds - smoothedEtaSeconds);
    }

    options.onProgress({
      progressRatio,
      elapsedVideoSeconds: samplingPlan.sampleTimes[Math.max(0, sampledFrames - 1)] ?? 0,
      totalVideoSeconds: durationSeconds,
      etaSeconds: done ? 0 : Math.max(0, smoothedEtaSeconds),
      sampledFrames,
      processedFrames,
      analyzedFrames,
      failedFrames,
      faceDetectedFrames,
      poseDetectedFrames,
      handDetectedFrames,
      samplingFps: samplingPlan.samplingFps,
    });
  }
}

export function ensureVideoReady(video: HTMLVideoElement, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    assertNotAborted(signal);

    if (isVideoMetadataReady(video)) {
      resolve();
      return;
    }

    let timeoutId: number | null = null;

    const finish = (error?: unknown) => {
      cleanup();
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    const maybeResolve = () => {
      if (isVideoMetadataReady(video)) {
        finish();
      }
    };

    const onError = () => {
      finish(
        new NonverbalAnalyzerError(
          getMediaFailureCode(video),
          "영상 파일을 불러오지 못했습니다.",
          {
            details: "If this is a stored interview media source, check authentication, media route access, and the file format.",
          }
        )
      );
    };

    const onAbort = () => {
      finish(createAbortError());
    };

    const onTimeout = () => {
      finish(
        new NonverbalAnalyzerError(
          "TIMEOUT",
          "영상 메타데이터를 불러오는 데 시간이 오래 걸립니다.",
          {
            details: `readyState=${video.readyState}, width=${video.videoWidth}, height=${video.videoHeight}, duration=${video.duration}`,
          }
        )
      );
    };

    const cleanup = () => {
      video.removeEventListener("loadedmetadata", maybeResolve);
      video.removeEventListener("loadeddata", maybeResolve);
      video.removeEventListener("canplay", maybeResolve);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }
    };

    video.addEventListener("loadedmetadata", maybeResolve);
    video.addEventListener("loadeddata", maybeResolve);
    video.addEventListener("canplay", maybeResolve);
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    timeoutId = window.setTimeout(
      onTimeout,
      NONVERBAL_ANALYZER_LIMITS.videoReadyTimeoutMs
    );
  });
}

export type VideoDiagnostics = {
  currentSrc: string;
  duration: number | null;
  readyState: number;
  networkState: number;
  seekableLength: number;
  seekableEnd: number | null;
  mediaError: string | null;
};

export function getVideoDiagnostics(video: HTMLVideoElement): VideoDiagnostics {
  const mediaError = video.error;
  return {
    // Do not emit signed query strings or private object-url identifiers to logs.
    currentSrc: describeMediaSource(video.currentSrc || video.src),
    duration: Number.isFinite(video.duration) ? video.duration : null,
    readyState: video.readyState,
    networkState: video.networkState,
    seekableLength: video.seekable?.length ?? 0,
    seekableEnd: getVideoSeekableDuration(video) || null,
    mediaError: mediaError ? `code=${mediaError.code}` : null,
  };
}

export async function ensureFiniteVideoDuration(
  video: HTMLVideoElement,
  signal?: AbortSignal
) {
  assertNotAborted(signal);

  const initialDuration = getFiniteVideoDuration(video);
  if (initialDuration > 0) {
    return initialDuration;
  }

  const originalTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;

  return new Promise<number>((resolve, reject) => {
    let timeoutId: number | null = null;

    const finish = (duration: number, error?: unknown) => {
      cleanup();

      try {
        video.currentTime = originalTime;
      } catch {
        // Ignore restore failures for remote media.
      }

      if (error) {
        reject(error);
      } else {
        resolve(duration);
      }
    };

    const maybeResolve = () => {
      const nextDuration = getFiniteVideoDuration(video);
      if (nextDuration > 0) {
        finish(nextDuration);
      }
    };

    const onAbort = () => finish(0, createAbortError());
    const resolveFromCurrentMetadata = () => {
      const nextDuration = getFiniteVideoDuration(video);
      if (nextDuration > 0) {
        finish(nextDuration);
        return true;
      }
      return false;
    };
    const onError = () => {
      if (resolveFromCurrentMetadata()) {
        return;
      }
      finish(
        0,
        new NonverbalAnalyzerError(
          getMediaFailureCode(video),
          "영상 길이를 확인하지 못했습니다.",
          {
            details: `duration=${video.duration}, seekable=${getVideoSeekableDuration(video)}`,
          }
        )
      );
    };
    const onTimeout = () => {
      if (resolveFromCurrentMetadata()) {
        return;
      }
      finish(
        0,
        new NonverbalAnalyzerError(
          "DURATION_UNAVAILABLE",
          "영상 길이를 확인하지 못했습니다.",
          {
            details: `duration=${video.duration}, seekable=${getVideoSeekableDuration(video)}`,
          }
        )
      );
    };

    const cleanup = () => {
      video.removeEventListener("durationchange", maybeResolve);
      video.removeEventListener("seeked", maybeResolve);
      video.removeEventListener("loadeddata", maybeResolve);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };

    video.addEventListener("durationchange", maybeResolve);
    video.addEventListener("seeked", maybeResolve);
    video.addEventListener("loadeddata", maybeResolve);
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    timeoutId = window.setTimeout(
      onTimeout,
      NONVERBAL_ANALYZER_LIMITS.videoReadyTimeoutMs
    );

    // MediaRecorder WebM frequently reports Infinity until the browser seeks
    // to the tail of the resource and emits durationchange/seeked.
    try {
      video.currentTime = 1e101;
    } catch {
      maybeResolve();
    }

    maybeResolve();
  });
}

export async function ensureVideoSeekable(video: HTMLVideoElement, signal?: AbortSignal) {
  const duration = getFiniteVideoDuration(video);
  const seekableDuration = getVideoSeekableDuration(video);
  if (duration <= 0) {
    throw new NonverbalAnalyzerError("DURATION_UNAVAILABLE", "영상 길이를 확인하지 못했습니다.", {
      details: JSON.stringify(getVideoDiagnostics(video)),
    });
  }
  if (video.seekable.length === 0 || seekableDuration <= 0) {
    throw new NonverbalAnalyzerError("NOT_SEEKABLE", "영상에서 임의 위치로 이동할 수 없습니다.", {
      details: JSON.stringify(getVideoDiagnostics(video)),
    });
  }

  const originalTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  const targets = [0.02, duration / 2, Math.max(0, duration - 0.1)];
  try {
    for (const target of targets) {
      await seekVideo(video, target, signal);
    }
  } finally {
    try {
      await seekVideo(video, originalTime, signal);
    } catch {
      // A failed restore must not hide a failure from the required probes.
    }
  }
}

export function seekVideo(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    assertNotAborted(signal);

    const seekableDuration = getVideoSeekableDuration(video);
    const duration = getFiniteVideoDuration(video);
    if (duration <= 0) {
      reject(
        new NonverbalAnalyzerError(
          "DURATION_UNAVAILABLE",
          "영상 길이를 확인하지 못했습니다.",
          {
            details: `duration=${video.duration}, seekable=${seekableDuration}`,
          }
        )
      );
      return;
    }
    if (video.seekable.length === 0 || seekableDuration <= 0) {
      reject(
        new NonverbalAnalyzerError(
          "NOT_SEEKABLE",
          "영상에서 임의 위치로 이동할 수 없습니다.",
          { details: JSON.stringify(getVideoDiagnostics(video)) }
        )
      );
      return;
    }

    const safeTime = Math.min(Math.max(time, 0), Math.max(duration - 0.05, 0));
    let timeoutId: number | null = null;

    const finish = (error?: unknown) => {
      cleanup();
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    const onSeeked = () => {
      if (Math.abs(video.currentTime - safeTime) <= 0.12) {
        finish();
        return;
      }
      finish(
        new NonverbalAnalyzerError("NOT_SEEKABLE", "영상에서 임의 위치로 이동할 수 없습니다.", {
          details: `target=${safeTime}, current=${video.currentTime}`,
        })
      );
    };
    const onError = () => {
      finish(
        new NonverbalAnalyzerError(
          getMediaFailureCode(video, "NOT_SEEKABLE"),
          "영상 프레임 이동 중 오류가 발생했습니다.",
          {
            details: `target=${safeTime}, current=${video.currentTime}, readyState=${video.readyState}`,
          }
        )
      );
    };
    const onAbort = () => finish(createAbortError());
    const onTimeout = () => {
      finish(
        new NonverbalAnalyzerError(
          "TIMEOUT",
          "영상 프레임 이동 시간이 초과되었습니다.",
          {
            details: `target=${safeTime}, current=${video.currentTime}, readyState=${video.readyState}`,
          }
        )
      );
    };

    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      if (timeoutId) {
        window.clearTimeout(timeoutId);
      }
    };

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
    timeoutId = window.setTimeout(
      onTimeout,
      NONVERBAL_ANALYZER_LIMITS.seekTimeoutMs
    );

    try {
      if (Math.abs(video.currentTime - safeTime) < 0.015 && video.readyState >= 2) {
        window.requestAnimationFrame(() => onSeeked());
      } else {
        video.currentTime = safeTime;
      }
    } catch (error) {
      finish(
        new NonverbalAnalyzerError(
          "NOT_SEEKABLE",
          "영상 프레임 이동 중 오류가 발생했습니다.",
          {
            details: `Failed to set currentTime=${safeTime}`,
            cause: error,
          }
        )
      );
    }
  });
}

export function suppressKnownMediapipeLogs() {
  return interceptKnownMediapipeLogs();
}

let logInterception: { users: number; restore: () => void } | null = null;

function interceptKnownMediapipeLogs() {
  if (!logInterception) {
    const methods = ["error", "warn", "info", "log"] as const;
    const restores = methods.map((method) => {
      const original = console[method];
      const filtered = (...args: unknown[]) => {
        const message = args.map(String).join(" ").trim();
        // Only this exact INFO message is noise; mixed or real errors pass through.
        if (message === SUPPRESSED_MEDIAPIPE_LOG || message === `INFO: ${SUPPRESSED_MEDIAPIPE_LOG}`) return;
        original.apply(console, args);
      };
      console[method] = filtered;
      return () => {
        // Do not overwrite a newer logger installed by the framework.
        if (console[method] === filtered) console[method] = original;
      };
    });
    logInterception = { users: 0, restore: () => restores.forEach((restore) => restore()) };
  }
  const current = logInterception;
  current.users += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    current.users -= 1;
    if (current.users === 0) {
      current.restore();
      if (logInterception === current) logInterception = null;
    }
  };
}

export function getNonverbalErrorMessage(error: unknown, fallback: string) {
  if (error instanceof NonverbalAnalyzerError) {
    return error.userMessage || error.message;
  }

  if (error instanceof DOMException && error.name === "AbortError") {
    return "비언어 분석이 취소되었습니다.";
  }

  return error instanceof Error ? error.message : fallback;
}

async function waitForVideoFrameReady(video: HTMLVideoElement, signal?: AbortSignal) {
  const startedAt = performance.now();

  while (!isVideoFrameReady(video)) {
    assertNotAborted(signal);

    if (
      performance.now() - startedAt >
      NONVERBAL_ANALYZER_LIMITS.frameReadyTimeoutMs
    ) {
      throw new NonverbalAnalyzerError(
        "VIDEO_FRAME_NOT_READY",
        "영상 프레임을 준비하지 못했습니다.",
        {
          details: `readyState=${video.readyState}, width=${video.videoWidth}, height=${video.videoHeight}, current=${video.currentTime}`,
        }
      );
    }

    await nextAnimationFrame(signal);
  }

  await nextAnimationFrame(signal);
}

function runMediaPipeTask<T>(
  taskName: string,
  sampleTime: number,
  errors: FrameErrorTracker,
  task: () => T
): TaskAttempt<T> {
  try {
    return {
      ok: true,
      value: task(),
    };
  } catch (error) {
    errors.mediaPipeErrorCount += 1;
    recordFrameFailure(errors, taskName, sampleTime, error);
    return {
      ok: false,
      error,
    };
  }
}

function recordFrameFailure(
  errors: FrameErrorTracker,
  stage: string,
  sampleTime: number,
  error: unknown
) {
  const message = `${stage} at ${round3(sampleTime)}s: ${getErrorText(error)}`;

  if (!errors.firstFrameError) {
    errors.firstFrameError = message;
  }
  errors.lastFrameError = message;

  if (
    errors.loggedFrameErrors <
    NONVERBAL_ANALYZER_LIMITS.maxLoggedFrameErrors
  ) {
    console.warn("[nonverbal] frame processing failed", {
      stage,
      sampleTime: round3(sampleTime),
      error,
    });
    errors.loggedFrameErrors += 1;
  }
}

function isVideoMetadataReady(video: HTMLVideoElement) {
  return video.readyState >= 1 && video.videoWidth > 0 && video.videoHeight > 0;
}

function isVideoFrameReady(video: HTMLVideoElement) {
  return video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
}

function getVideoSeekableDuration(video: HTMLVideoElement) {
  try {
    if (!video.seekable || video.seekable.length === 0) {
      return 0;
    }

    const seekableEnd = video.seekable.end(video.seekable.length - 1);
    return Number.isFinite(seekableEnd) && seekableEnd > 0 ? seekableEnd : 0;
  } catch {
    return 0;
  }
}

function getPlayableVideoDuration(video: HTMLVideoElement) {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return video.duration;
  }

  const seekableDuration = getVideoSeekableDuration(video);
  if (seekableDuration > 0) {
    return seekableDuration;
  }

  try {
    if (video.buffered && video.buffered.length > 0) {
      const bufferedEnd = video.buffered.end(video.buffered.length - 1);
      if (Number.isFinite(bufferedEnd) && bufferedEnd > 0) {
        return bufferedEnd;
      }
    }
  } catch {
    // Ignore buffered range access failures.
  }

  return 0;
}

function getFiniteVideoDuration(video: HTMLVideoElement) {
  return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
}

function getMediaFailureCode(video: HTMLVideoElement, fallback = "MEDIA_DECODE_FAILED") {
  switch (video.error?.code) {
    case MediaError.MEDIA_ERR_NETWORK:
      return "NETWORK_ERROR";
    case MediaError.MEDIA_ERR_DECODE:
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
      return "MEDIA_DECODE_FAILED";
    default:
      return fallback;
  }
}

function describeMediaSource(source: string) {
  if (!source) return "none";
  if (source.startsWith("blob:")) return "blob-url";
  try {
    const url = new URL(source);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "local-media";
  }
}

function nextAnimationFrame(signal?: AbortSignal) {
  assertNotAborted(signal);

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(createAbortError());
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    window.requestAnimationFrame(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
  });
}

function ratioBySegments(
  segments: SegmentStats[],
  numeratorKey: keyof SegmentStats,
  denominatorKey: keyof SegmentStats
) {
  let ratioSum = 0;
  let ratioCount = 0;

  for (const segment of segments) {
    const numeratorRaw = segment[numeratorKey];
    const denominatorRaw = segment[denominatorKey];
    const numerator = typeof numeratorRaw === "number" ? numeratorRaw : 0;
    const denominator = typeof denominatorRaw === "number" ? denominatorRaw : 0;

    if (denominator <= 0) continue;
    ratioSum += numerator / denominator;
    ratioCount += 1;
  }

  if (ratioCount === 0) return 0;
  return ratioSum / ratioCount;
}

function isAreaAvailable(detectedFrames: number, processedFrames: number) {
  return detectedFrames >= NONVERBAL_CONFIG.quality.minAreaFrames &&
    safeRatio(detectedFrames, processedFrames) >= NONVERBAL_CONFIG.quality.minAreaRatio;
}

function hasUsablePostureLandmarks(landmarks: Array<{ visibility?: number; presence?: number }>) {
  return [0, 7, 8, 11, 12].every((index) => {
    const landmark = landmarks[index];
    return Boolean(landmark) &&
      (landmark.visibility ?? 0) >= NONVERBAL_CONFIG.quality.landmarkVisibility &&
      (landmark.presence ?? 0) >= NONVERBAL_CONFIG.quality.landmarkPresence;
  });
}

function getFaceHeadSample(
  landmarks: Array<{ x: number; y: number; z?: number }>,
  time: number,
  dimensions?: ImageDimensions
): HeadSample | null {
  const nose = landmarks[1];
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];
  if (!nose || !leftEye || !rightEye) return null;

  const yScale = imageYScale(dimensions);
  const eyeWidth = landmarkDistance(rightEye, leftEye, yScale);
  if (eyeWidth < 0.01) return null;

  const eyeMidX = (leftEye.x + rightEye.x) / 2;
  const eyeMidY = (leftEye.y + rightEye.y) / 2;
  return {
    time,
    yaw: (nose.x - eyeMidX) / eyeWidth,
    pitch: (nose.y - eyeMidY) * yScale / eyeWidth,
    roll: Math.atan2((rightEye.y - leftEye.y) * yScale, Math.abs(rightEye.x - leftEye.x)),
  };
}

function evaluateHeadSamples(samples: HeadSample[], durationSeconds: number) {
  if (samples.length < NONVERBAL_CONFIG.quality.minAreaFrames) {
    return { available: false, forwardRatio: 0, gazeAwayCount: 0, baselineApplied: false };
  }
  const baseline = samples.filter((sample) => sample.time <= NONVERBAL_CONFIG.sampling.baselineWindowSeconds);
  const reference = baseline.length >= NONVERBAL_CONFIG.quality.minAreaFrames ? baseline : samples;
  const center = {
    yaw: median(reference.map((sample) => sample.yaw)),
    pitch: median(reference.map((sample) => sample.pitch)),
    roll: median(reference.map((sample) => sample.roll)),
  };
  let forwardFrames = 0;
  let awayCount = 0;
  let awayStartedAt: number | null = null;
  let lastAwayEventAt = -Infinity;
  for (const sample of samples) {
    const away = Math.abs(sample.yaw - center.yaw) > NONVERBAL_CONFIG.gaze.yawForwardThreshold ||
      Math.abs(sample.pitch - center.pitch) > NONVERBAL_CONFIG.gaze.pitchForwardThreshold ||
      Math.abs(sample.roll - center.roll) > NONVERBAL_CONFIG.gaze.rollForwardThreshold;
    if (!away) {
      forwardFrames += 1;
      awayStartedAt = null;
      continue;
    }
    awayStartedAt ??= sample.time;
    if (awayStartedAt !== Infinity && sample.time - awayStartedAt >= NONVERBAL_CONFIG.gaze.minimumAwaySeconds &&
      sample.time - lastAwayEventAt >= NONVERBAL_CONFIG.gaze.awayEventCooldownSeconds) {
      awayCount += 1;
      lastAwayEventAt = sample.time;
      awayStartedAt = Infinity;
    }
  }
  return {
    available: durationSeconds > 0,
    forwardRatio: safeRatio(forwardFrames, samples.length),
    gazeAwayCount: awayCount,
    baselineApplied: baseline.length >= NONVERBAL_CONFIG.quality.minAreaFrames,
  };
}

function evaluatePostureSamples(samples: PostureSample[], durationSeconds: number) {
  if (samples.length < NONVERBAL_CONFIG.quality.minAreaFrames || durationSeconds <= 0) {
    return { available: false, score: 0, baselineApplied: false };
  }
  const baseline = samples.filter((sample) => sample.time <= NONVERBAL_CONFIG.sampling.baselineWindowSeconds);
  const reference = baseline.length >= NONVERBAL_CONFIG.quality.minAreaFrames ? baseline : samples;
  const shoulderCenter = median(reference.map((sample) => sample.shoulderTilt));
  const torsoCenter = median(reference.map((sample) => sample.torsoTilt));
  const unstable = samples.filter((sample) =>
    Math.abs(sample.shoulderTilt - shoulderCenter) > NONVERBAL_CONFIG.posture.shoulderBalanceReference ||
    Math.abs(sample.torsoTilt - torsoCenter) > NONVERBAL_CONFIG.posture.slouchPitchThreshold
  ).length;
  return {
    available: true,
    score: clamp(100 - safeRatio(unstable, samples.length) * 55, 0, 100),
    baselineApplied: baseline.length >= NONVERBAL_CONFIG.quality.minAreaFrames,
  };
}

function median(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function average(values: number[]) {
  const valid = values.filter(Number.isFinite);
  return valid.length > 0 ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0;
}

function getScore(categories: BlendShapeCategory[], name: string) {
  return categories.find((item) => item.categoryName === name)?.score ?? 0;
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function createAbortError() {
  return new NonverbalAnalyzerError("ANALYSIS_ABORTED", "비언어 분석이 취소되었습니다.");
}

function safeRatio(numerator: number, denominator: number) {
  return denominator > 0 ? clamp01(numerator / denominator) : 0;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function clamp01(value: number) {
  return clamp(value, 0, 1);
}

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function getErrorText(error: unknown) {
  if (error instanceof NonverbalAnalyzerError) {
    return error.details || error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
