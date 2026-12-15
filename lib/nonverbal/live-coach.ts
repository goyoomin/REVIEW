import { stableFacialDisplay, summarizeFacialObservations, type EyeDirection, type FacialDisplay, type FacialObservation, type FacialObservationSummary } from "./facial-observation";

export type LiveCoachTone = "idle" | "good" | "caution" | "warning" | "unknown";

export type LiveNonverbalFrame = {
  timestampMs: number;
  faceDetected: boolean;
  headDetected?: boolean;
  poseDetected: boolean;
  handDetected: boolean;
  forwardFacing: boolean;
  headYaw: number;
  headTilt: number;
  shoulderTilt: number;
  bodyOffset: number;
  slouching: boolean;
  tensionLevel: number;
  smileLevel: number;
  handMovement: number;
  faceTouching: boolean;
  facialObservation?: FacialObservation;
};

export type LiveCoachMetrics = {
  sampleCount: number;
  faceDetectionRate: number;
  poseDetectionRate: number;
  handDetectionRate: number;
  forwardFacingRate: number;
  averageHeadTilt: number;
  maximumHeadTilt: number;
  averageShoulderTilt: number;
  averageBodyOffset: number;
  slouchRate: number;
  averageTension: number;
  averageSmile: number;
  averageHandMovement: number;
  faceTouchRate: number;
  confidence: number;
  facialObservations?: FacialObservationSummary;
  eyeDirection?: EyeDirection;
  facialDisplay?: FacialDisplay;
};

export type LiveCoachState = {
  tone: LiveCoachTone;
  key: "idle" | "starting" | "face" | "focus" | "posture" | "face_touch" | "gesture" | "steady" | "eye_direction" | "expression";
  emoji: string;
  label: string;
  message: string;
  confidence: number;
  metrics: LiveCoachMetrics | null;
};

export type LiveCoachSessionSummary = {
  sampleCount: number;
  durationSeconds: number;
  faceDetectionRate: number;
  poseDetectionRate: number;
  handDetectionRate: number;
  forwardFacingRate: number;
  postureStableRate: number;
  faceTouchRate: number;
  excessiveGestureRate: number;
  gazeScore: number;
  postureScore: number;
  gestureScore: number;
  overallScore: number;
  confidence: number;
  analysisVersion: "live-coach-v1";
  facialObservations?: FacialObservationSummary;
};

export type LiveCoachPendingTransition = {
  key: LiveCoachState["key"];
  tone: LiveCoachTone;
  sinceMs: number;
};

export const LIVE_COACH_CONFIG = {
  windowMs: 2200,
  minimumSamples: 6,
  transitionHoldMs: 100,
  recoveryHoldMs: 450,
  consecutiveFrameMaxGapMs: 1000,
  fastTransitionHoldMs: 100,
  fastFeedbackSamples: 2,
  fastPresenceLossDurationMs: 360,
  fastFocusLossDurationMs: 650,
  fastPresenceLossSamples: 3,
  fastFocusLossSamples: 4,
  feedbackCooldownMs: 2000,
  face: {
    cautionRate: 0.8,
    warningRate: 0.5,
  },
  focus: {
    cautionRate: 0.67,
    warningRate: 0.42,
  },
  posture: {
    headTiltCaution: 0.13,
    headTiltWarning: 0.22,
    shoulderCaution: 0.15,
    shoulderWarning: 0.24,
    bodyOffsetCaution: 0.2,
    bodyOffsetWarning: 0.31,
    slouchCautionRate: 0.42,
    slouchWarningRate: 0.7,
  },
  gesture: {
    faceTouchCautionRate: 0.06,
    faceTouchWarningRate: 0.22,
    movementCaution: 0.23,
    movementWarning: 0.38,
  },
  confidence: {
    unknownBelow: 0.35,
  },
} as const;

export const LIVE_ANALYSIS_SCHEDULER_CONFIG = {
  minimumIntervalMs: 80,
  maximumIntervalMs: 200,
  targetProcessorLoad: 0.72,
  minimumYieldMs: 24,
  maximumYieldMs: 500,
} as const;

export function getAdaptiveAnalysisIntervalMs(processingMs: number) {
  const normalizedProcessingMs = Number.isFinite(processingMs)
    ? Math.max(0, processingMs)
    : 0;
  const desiredInterval =
    normalizedProcessingMs / LIVE_ANALYSIS_SCHEDULER_CONFIG.targetProcessorLoad;

  return Math.round(
    Math.min(
      LIVE_ANALYSIS_SCHEDULER_CONFIG.maximumIntervalMs,
      Math.max(LIVE_ANALYSIS_SCHEDULER_CONFIG.minimumIntervalMs, desiredInterval)
    )
  );
}

export function getLiveAnalysisDelayMs(
  processingMs: number,
  targetIntervalMs: number
) {
  const safeProcessingMs = Number.isFinite(processingMs)
    ? Math.max(0, processingMs)
    : 0;
  const safeTargetIntervalMs = Number.isFinite(targetIntervalMs)
    ? Math.max(0, targetIntervalMs)
    : LIVE_ANALYSIS_SCHEDULER_CONFIG.minimumIntervalMs;
  const intervalDelayMs = safeTargetIntervalMs - safeProcessingMs;
  const processorRecoveryDelayMs =
    safeProcessingMs / LIVE_ANALYSIS_SCHEDULER_CONFIG.targetProcessorLoad -
    safeProcessingMs;

  return Math.round(
    Math.min(
      LIVE_ANALYSIS_SCHEDULER_CONFIG.maximumYieldMs,
      Math.max(
        LIVE_ANALYSIS_SCHEDULER_CONFIG.minimumYieldMs,
        intervalDelayMs,
        processorRecoveryDelayMs
      )
    )
  );
}

const IDLE_STATE: LiveCoachState = {
  tone: "idle",
  key: "idle",
  emoji: "○",
  label: "코칭 대기",
  message: "답변 녹화가 시작되면 자세를 확인합니다.",
  confidence: 0,
  metrics: null,
};

export function createIdleCoachState(): LiveCoachState {
  return { ...IDLE_STATE };
}

export function trimLiveFrames(
  frames: LiveNonverbalFrame[],
  nowMs: number,
  windowMs = LIVE_COACH_CONFIG.windowMs
) {
  const threshold = nowMs - windowMs;
  return frames.filter((frame) => frame.timestampMs >= threshold);
}

export function aggregateLiveFrames(frames: LiveNonverbalFrame[]): LiveCoachMetrics {
  if (frames.length === 0) {
    return {
      sampleCount: 0,
      faceDetectionRate: 0,
      poseDetectionRate: 0,
      handDetectionRate: 0,
      forwardFacingRate: 0,
      averageHeadTilt: 0,
      maximumHeadTilt: 0,
      averageShoulderTilt: 0,
      averageBodyOffset: 0,
      slouchRate: 0,
      averageTension: 0,
      averageSmile: 0,
      averageHandMovement: 0,
      faceTouchRate: 0,
      confidence: 0,
    };
  }

  const count = frames.length;
  const faceFrames = frames.filter((frame) => frame.faceDetected);
  const poseFrames = frames.filter((frame) => frame.poseDetected);
  const handFrames = frames.filter((frame) => frame.handDetected);
  const headFrames = frames.filter((frame) => frame.headDetected ?? frame.poseDetected);
  const gestureFrames = frames.filter((frame) => frame.poseDetected || (frame.faceDetected && frame.handDetected));
  const average = (values: number[]) =>
    values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

  const faceDetectionRate = faceFrames.length / count;
  const poseDetectionRate = poseFrames.length / count;
  const handDetectionRate = handFrames.length / count;
  const forwardFacingRate =
    headFrames.length > 0
      ? headFrames.filter((frame) => frame.forwardFacing).length / headFrames.length
      : 0;
  const confidence = clamp01(
    faceDetectionRate * 0.45 + poseDetectionRate * 0.45 + Math.min(1, count / 12) * 0.1
  );

  return {
    sampleCount: count,
    faceDetectionRate,
    poseDetectionRate,
    handDetectionRate,
    forwardFacingRate,
    averageHeadTilt: average(headFrames.map((frame) => frame.headTilt)),
    maximumHeadTilt: Math.max(0, ...headFrames.map((frame) => frame.headTilt)),
    averageShoulderTilt: average(poseFrames.map((frame) => frame.shoulderTilt)),
    averageBodyOffset: average(poseFrames.map((frame) => frame.bodyOffset)),
    slouchRate:
      poseFrames.length > 0
        ? poseFrames.filter((frame) => frame.slouching).length / poseFrames.length
        : 0,
    averageTension: average(faceFrames.map((frame) => frame.tensionLevel)),
    averageSmile: average(faceFrames.map((frame) => frame.smileLevel)),
    averageHandMovement: average(handFrames.map((frame) => frame.handMovement)),
    faceTouchRate:
      gestureFrames.length > 0
        ? gestureFrames.filter((frame) => frame.faceTouching).length / gestureFrames.length
        : 0,
    confidence,
    facialObservations: summarizeFacialObservations(frames),
    facialDisplay: stableFacialDisplay(frames),
    eyeDirection: frames[frames.length - 1]?.faceDetected ? frames[frames.length - 1]?.facialObservation?.eyeDirection ?? "unknown" : "unknown",
  };
}

export function evaluateLiveCoach(
  frames: LiveNonverbalFrame[],
  minimumSamples: number = LIVE_COACH_CONFIG.minimumSamples
): LiveCoachState {
  const metrics = aggregateLiveFrames(frames);
  const fastFeedback = evaluateFastBehavior(frames);

  if (fastFeedback) return fastFeedback;

  if (metrics.sampleCount < minimumSamples) {
    return {
      tone: "unknown",
      key: "starting",
      emoji: "◌",
      label: "자세 확인 중",
      message: "카메라 화면을 분석하고 있습니다.",
      confidence: metrics.confidence,
      metrics,
    };
  }

  if (metrics.confidence < LIVE_COACH_CONFIG.confidence.unknownBelow) {
    return state(
      "unknown",
      "starting",
      "",
      "분석 신뢰도 확인 중",
      "조명과 카메라 위치를 확인해 주세요.",
      metrics
    );
  }

  if (metrics.faceDetectionRate < LIVE_COACH_CONFIG.face.warningRate) {
    return state("warning", "face", "⚠", "얼굴 위치 확인", "얼굴을 화면 중앙에 맞춰주세요.", metrics);
  }

  if (metrics.faceDetectionRate < LIVE_COACH_CONFIG.face.cautionRate) {
    return state("caution", "face", "◐", "화면 위치 주의", "얼굴이 화면에서 자주 벗어나고 있어요.", metrics);
  }

  if (metrics.poseDetectionRate < LIVE_COACH_CONFIG.confidence.unknownBelow) {
    return state("unknown", "starting", "◌", "자세 인식 확인", "상체가 보이도록 카메라를 조정해주세요.", metrics);
  }

  if (
    metrics.forwardFacingRate < LIVE_COACH_CONFIG.focus.warningRate &&
    metrics.poseDetectionRate >= 0.5
  ) {
    return state("warning", "focus", "↗", "카메라 방향 확인", "고개를 카메라 방향으로 돌려주세요.", metrics);
  }

  if (
    metrics.averageHeadTilt >= LIVE_COACH_CONFIG.posture.headTiltWarning ||
    metrics.averageShoulderTilt >= LIVE_COACH_CONFIG.posture.shoulderWarning ||
    metrics.averageBodyOffset >= LIVE_COACH_CONFIG.posture.bodyOffsetWarning ||
    metrics.slouchRate >= LIVE_COACH_CONFIG.posture.slouchWarningRate
  ) {
    return state("warning", "posture", "!", "자세 교정 필요", withGestureCorrection("상체를 세우고 화면 중앙으로 돌아와 주세요.", metrics), metrics);
  }

  if (metrics.faceTouchRate >= LIVE_COACH_CONFIG.gesture.faceTouchWarningRate) {
    return state("warning", "face_touch", "✋", "얼굴 주변 손동작", "손이 얼굴을 가리지 않도록 내려보세요.", metrics);
  }

  if (metrics.averageHandMovement >= LIVE_COACH_CONFIG.gesture.movementWarning) {
    return state("warning", "gesture", "✋", "손동작이 커요", "손동작 범위를 조금 줄여보세요.", metrics);
  }

  if (metrics.forwardFacingRate < LIVE_COACH_CONFIG.focus.cautionRate) {
    return state("caution", "focus", "◐", "카메라 방향 주의", "답변할 때 카메라 방향을 조금 더 유지해보세요.", metrics);
  }

  if (
    metrics.averageHeadTilt >= LIVE_COACH_CONFIG.posture.headTiltCaution ||
    metrics.averageShoulderTilt >= LIVE_COACH_CONFIG.posture.shoulderCaution ||
    metrics.averageBodyOffset >= LIVE_COACH_CONFIG.posture.bodyOffsetCaution ||
    metrics.slouchRate >= LIVE_COACH_CONFIG.posture.slouchCautionRate
  ) {
    return state("caution", "posture", "◐", "자세가 기울었어요", withGestureCorrection("어깨와 상체를 편안하게 바로잡아보세요.", metrics), metrics);
  }

  if (metrics.faceTouchRate >= LIVE_COACH_CONFIG.gesture.faceTouchCautionRate) {
    return state("caution", "face_touch", "✋", "얼굴 주변 손동작", "얼굴 주변 손동작이 반복되고 있어요.", metrics);
  }

  if (metrics.averageHandMovement >= LIVE_COACH_CONFIG.gesture.movementCaution) {
    return state("caution", "gesture", "◐", "제스처 조절", "손동작을 조금 더 작고 천천히 해보세요.", metrics);
  }

  if (metrics.confidence < LIVE_COACH_CONFIG.confidence.unknownBelow) {
    return state("unknown", "starting", "◌", "분석 신뢰도 낮음", "조명과 카메라 위치를 확인해주세요.", metrics);
  }

  return state("good", "steady", "●", "안정적인 자세", "좋은 자세와 카메라 방향을 유지하고 있어요.", metrics);
}

// Live feedback must describe what is happening now, not the average of the
// previous 2.2 seconds. Require two independent observations to reject spikes.
// Full-session scoring continues to aggregate every recorded observation.
export function evaluateResponsiveLiveCoach(
  frames: LiveNonverbalFrame[],
  hasTrackedFace = false
): LiveCoachState | null {
  const pair = frames.slice(-2);
  if (pair.length < 2) return null;
  const gapMs = pair[1].timestampMs - pair[0].timestampMs;
  if (gapMs <= 0 || gapMs > LIVE_COACH_CONFIG.consecutiveFrameMaxGapMs) return null;

  const metrics = aggregateLiveFrames(frames);
  if (pair.every((frame) => frame.faceDetected && frame.handDetected && frame.faceTouching)) {
    return state("warning", "face_touch", "✋", "얼굴·머리 주변 손동작", "얼굴이나 머리 주변에 있는 손을 내려주세요.", metrics);
  }
  if (pair.every((frame) => (frame.headDetected ?? frame.poseDetected) && !frame.forwardFacing)) {
    return state("warning", "focus", "↗", "카메라 방향 확인", "고개를 카메라 방향으로 돌려주세요.", metrics);
  }
  // Losing a previously tracked face is useful framing feedback even though
  // the current detection confidence is low. Initial non-detection stays unknown.
  if (pair.every((frame) => !frame.faceDetected) &&
      (hasTrackedFace || frames.slice(0, -2).some((frame) => frame.faceDetected))) {
    return state("warning", "face", "⚠", "얼굴 위치 확인", "얼굴이 보이도록 카메라 화면 안으로 돌아와 주세요.", metrics);
  }

  const facialMetrics = aggregateLiveFrames(frames);
  // Brief glances and blinks are normal. Require continuous, valid observations
  // over time; missing frames and tracking gaps break the streak.
  const sustained = (predicate: (frame: LiveNonverbalFrame) => boolean, minimumMs: number) => {
    const tail = getConsecutiveTail(frames, predicate);
    return tail.length >= 4 && tail[tail.length - 1].timestampMs - tail[0].timestampMs >= minimumMs &&
      tail.every((frame, i) => i === 0 || frame.timestampMs > tail[i - 1].timestampMs && frame.timestampMs - tail[i - 1].timestampMs <= 500);
  };
  const postureFeedback = evaluateSustainedPostureFeedback(frames);
  if (postureFeedback?.tone === "warning") return postureFeedback;
  // Posture has its own live tolerance and duration. Keep stored scoring intact
  // and prevent the old two-frame posture path from bypassing these controls.
  const withoutPosture = (frame: LiveNonverbalFrame) => evaluateLiveCoach([{ ...frame, headTilt: 0, shoulderTilt: 0, bodyOffset: 0, slouching: false }], 1);
  const pairStates = pair.map(withoutPosture);
  if (pairStates[0].key === pairStates[1].key && pairStates.every(item => item.tone === "warning" || item.tone === "caution")) {
    return { ...pairStates[1], metrics: facialMetrics };
  }
  if (postureFeedback) return postureFeedback;
  if (hasSustainedGaze(frames, ["side"], 450, 3) || hasSustainedGaze(frames, ["up"], 900, 4)) {
    return state("caution", "eye_direction", "◉", "눈 방향 확인", "눈이 다른 방향을 향하는 모습이 이어지고 있어요. 카메라 근처로 시선을 돌려보세요.", facialMetrics);
  }
  if (hasSustainedDownwardGaze(frames)) {
    return state("caution", "eye_direction", "◉", "눈 방향 확인", "아래쪽을 보는 시간이 길어지고 있어요. 편할 때 화면이나 카메라 근처로 시선을 옮겨보세요.", facialMetrics);
  }
  if (sustained(frame => frame.faceDetected && frame.facialObservation?.expression === "lip_press", 1200)) {
    return state("caution", "expression", "◐", "입술 움직임 확인", "입술을 누르는 모습이 이어지고 있어요. 입 주변을 편안하게 풀어보세요.", facialMetrics);
  }

  const previous = pairStates[0];
  const latest = pairStates[1];
  if (previous.key !== latest.key) return null;
  const tone = previous.tone === "caution" || latest.tone === "caution"
    ? "caution" : latest.tone;
  return { ...latest, tone, metrics: facialMetrics, confidence: facialMetrics.confidence };
}

function evaluateSustainedPostureFeedback(frames: LiveNonverbalFrame[]): LiveCoachState | null {
  const metrics = aggregateLiveFrames(frames);
  const holds = (predicate: (frame: LiveNonverbalFrame) => boolean, duration: number) => {
    const tail = getConsecutiveTail(frames, predicate);
    return tail.length >= 4 && tail[tail.length - 1].timestampMs - tail[0].timestampMs >= duration &&
      tail.every((frame, index) => index === 0 || frame.timestampMs > tail[index - 1].timestampMs && frame.timestampMs - tail[index - 1].timestampMs <= 500);
  };
  const head = (frame: LiveNonverbalFrame) => frame.faceDetected && (frame.headDetected ?? frame.poseDetected);
  const pose = (frame: LiveNonverbalFrame) => frame.faceDetected && frame.poseDetected;
  for (const [warning, duration] of [[true, 1400], [false, 900]] as const) {
    const tone = warning ? "warning" : "caution";
    if (holds(frame => head(frame) && frame.headTilt >= (warning ? 0.28 : 0.18), duration)) {
      return state(tone, "posture", "◐", "고개 기울기 확인", "고개가 한쪽으로 기운 상태가 이어지고 있어요. 편하게 바로잡아보세요.", metrics);
    }
    if (holds(frame => pose(frame) && frame.shoulderTilt >= (warning ? 0.32 : 0.2), duration)) {
      return state(tone, "posture", "◐", "어깨 균형 확인", "어깨 높이 차이가 이어지고 있어요. 카메라 각도와 앉은 자세를 확인해보세요.", metrics);
    }
    if (holds(frame => pose(frame) && frame.bodyOffset >= (warning ? 0.45 : 0.3), duration)) {
      return state(tone, "posture", "◐", "화면 위치 확인", "화면 한쪽에 머무르고 있어요. 필요하면 카메라 구도를 조정해보세요.", metrics);
    }
    if (holds(frame => pose(frame) && frame.slouching, warning ? 1800 : 1400)) {
      return state(tone, "posture", "◐", "상체 구도 확인", "고개와 어깨 간격이 좁게 보이고 있어요. 편하게 앉은 자세와 카메라 높이를 확인해보세요.", metrics);
    }
  }
  return null;
}

// Normal blinking must not restart an otherwise sustained downward look.
// Real recovery, lost face/head tracking, or a long eye-data gap ends the run.
export function hasSustainedDownwardGaze(frames: LiveNonverbalFrame[]): boolean {
  return hasSustainedGaze(frames, ["down"], 1800, 6);
}

function hasSustainedGaze(frames: LiveNonverbalFrame[], directions: EyeDirection[], minimumMs: number, minimumObservations: number): boolean {
  let startedAt: number | null = null;
  let lastAwayAt: number | null = null;
  let lastAt: number | null = null;
  let observations = 0;
  const reset = () => { startedAt = null; lastAwayAt = null; observations = 0; };
  for (const frame of frames) {
    if (lastAt !== null && (frame.timestampMs <= lastAt || frame.timestampMs - lastAt > 500)) reset();
    lastAt = frame.timestampMs;
    if (!frame.faceDetected || ((frame.headDetected ?? frame.poseDetected) && !frame.forwardFacing)) { reset(); continue; }
    const direction = frame.facialObservation?.eyeDirection ?? "unknown";
    if (directions.includes(direction)) {
      if (startedAt === null) startedAt = frame.timestampMs;
      lastAwayAt = frame.timestampMs;
      observations++;
    } else if ((direction === "closed" || direction === "unknown") && lastAwayAt !== null && frame.timestampMs - lastAwayAt <= 300) {
      // Preserve continuity across a short blink, without counting it as gaze-away evidence.
    } else reset();
  }
  return startedAt !== null && lastAwayAt !== null && lastAt !== null && observations >= minimumObservations &&
    lastAwayAt - startedAt >= minimumMs && lastAt - lastAwayAt <= 300;
}

function evaluateFastBehavior(frames: LiveNonverbalFrame[]): LiveCoachState | null {
  const metrics = aggregateLiveFrames(frames);
  const missingFaceFrames = getConsecutiveTail(frames, (frame) => !frame.faceDetected);
  const hadFaceBeforeLoss = frames
    .slice(0, frames.length - missingFaceFrames.length)
    .some((frame) => frame.faceDetected);

  if (
    hadFaceBeforeLoss &&
    isSustainedSignal(
      missingFaceFrames,
      LIVE_COACH_CONFIG.fastPresenceLossSamples,
      LIVE_COACH_CONFIG.fastPresenceLossDurationMs
    )
  ) {
    return state(
      "warning",
      "face",
      "⚠",
      "화면 위치 확인",
      "얼굴을 화면 중앙에 맞춰주세요.",
      metrics
    );
  }

  const missingPoseFrames = getConsecutiveTail(
    frames,
    (frame) => frame.faceDetected && !frame.poseDetected
  );
  const hadPoseBeforeLoss = frames
    .slice(0, frames.length - missingPoseFrames.length)
    .some((frame) => frame.poseDetected);

  if (
    hadPoseBeforeLoss &&
    isSustainedSignal(
      missingPoseFrames,
      LIVE_COACH_CONFIG.fastPresenceLossSamples,
      LIVE_COACH_CONFIG.fastPresenceLossDurationMs
    )
  ) {
    return state(
      "warning",
      "posture",
      "!",
      "상체 위치 확인",
      "상체가 보이도록 카메라 앞쪽으로 돌아와 주세요.",
      metrics
    );
  }

  const lookingAwayFrames = getConsecutiveTail(
    frames,
    (frame) => frame.poseDetected && !frame.forwardFacing
  );
  const wasForwardFacing = frames
    .slice(0, frames.length - lookingAwayFrames.length)
    .some((frame) => frame.poseDetected && frame.forwardFacing);

  if (
    wasForwardFacing &&
    isSustainedSignal(
      lookingAwayFrames,
      LIVE_COACH_CONFIG.fastFocusLossSamples,
      LIVE_COACH_CONFIG.fastFocusLossDurationMs
    )
  ) {
    return state(
      "warning",
      "focus",
      "↗",
      "카메라 방향 확인",
      "고개를 카메라 방향으로 돌려주세요.",
      metrics
    );
  }

  const recentFrames = frames.slice(-LIVE_COACH_CONFIG.fastFeedbackSamples);
  if (recentFrames.length < LIVE_COACH_CONFIG.fastFeedbackSamples) return null;

  const recentMetrics = aggregateLiveFrames(recentFrames);
  const hasConsistentPostureSignal = recentFrames.every((frame) => frame.poseDetected);
  const hasClearPostureIssue =
    hasConsistentPostureSignal &&
    (recentFrames.every(
      (frame) => frame.headTilt >= LIVE_COACH_CONFIG.posture.headTiltWarning
    ) ||
      recentFrames.every(
        (frame) => frame.shoulderTilt >= LIVE_COACH_CONFIG.posture.shoulderWarning
      ) ||
      recentFrames.every(
        (frame) => frame.bodyOffset >= LIVE_COACH_CONFIG.posture.bodyOffsetWarning
      ) ||
      recentFrames.every((frame) => frame.slouching));

  if (hasClearPostureIssue) {
    return state(
      "warning",
      "posture",
      "!",
      "자세 교정 필요",
      withGestureCorrection("상체를 세우고 화면 중앙으로 돌아와 주세요.", recentMetrics),
      recentMetrics
    );
  }

  const hasClearFaceTouch = recentFrames.every(
    (frame) => frame.poseDetected && frame.faceTouching
  );
  if (hasClearFaceTouch) {
    return state(
      "warning",
      "face_touch",
      "✋",
      "얼굴 주변 손동작",
      "손이 얼굴을 가리지 않도록 내려보세요.",
      recentMetrics
    );
  }

  const hasClearLargeGesture = recentFrames.every(
    (frame) =>
      frame.handDetected &&
      frame.handMovement >= LIVE_COACH_CONFIG.gesture.movementWarning
  );
  if (hasClearLargeGesture) {
    return state(
      "warning",
      "gesture",
      "✋",
      "손동작이 커요",
      "손동작 범위를 조금 줄여보세요.",
      recentMetrics
    );
  }

  return null;
}

function getConsecutiveTail(
  frames: LiveNonverbalFrame[],
  predicate: (frame: LiveNonverbalFrame) => boolean
) {
  let startIndex = frames.length;
  while (startIndex > 0 && predicate(frames[startIndex - 1])) {
    startIndex -= 1;
  }
  return frames.slice(startIndex);
}

function isSustainedSignal(
  frames: LiveNonverbalFrame[],
  minimumSamples: number,
  minimumDurationMs: number
) {
  if (frames.length < minimumSamples) return false;
  const firstTimestamp = frames[0]?.timestampMs ?? 0;
  const lastTimestamp = frames[frames.length - 1]?.timestampMs ?? firstTimestamp;
  return lastTimestamp - firstTimestamp >= minimumDurationMs;
}

export function summarizeLiveCoachSession(
  frames: LiveNonverbalFrame[]
): LiveCoachSessionSummary | null {
  if (frames.length < LIVE_COACH_CONFIG.minimumSamples) return null;

  const metrics = aggregateLiveFrames(frames);
  const firstTimestamp = frames[0]?.timestampMs ?? 0;
  const lastTimestamp = frames[frames.length - 1]?.timestampMs ?? firstTimestamp;
  const posturePenalty =
    clamp01(metrics.averageHeadTilt / LIVE_COACH_CONFIG.posture.headTiltWarning) * 0.35 +
    clamp01(metrics.averageShoulderTilt / LIVE_COACH_CONFIG.posture.shoulderWarning) * 0.25 +
    clamp01(metrics.averageBodyOffset / LIVE_COACH_CONFIG.posture.bodyOffsetWarning) * 0.2 +
    metrics.slouchRate * 0.2;
  const excessiveGestureRate =
    frames.filter(
      (frame) =>
        frame.handDetected &&
        frame.handMovement >= LIVE_COACH_CONFIG.gesture.movementCaution
    ).length / frames.length;
  const gestureMovementPenalty = clamp01(
    metrics.averageHandMovement / LIVE_COACH_CONFIG.gesture.movementWarning
  );
  const gazeScore = clampScore(
    metrics.forwardFacingRate * 80 + metrics.faceDetectionRate * 20
  );
  const postureScore = clampScore(100 - posturePenalty * 100);
  const hasPostureIssue = frames.some(
    (frame) =>
      frame.poseDetected &&
      (frame.headTilt >= LIVE_COACH_CONFIG.posture.headTiltCaution ||
        frame.shoulderTilt >= LIVE_COACH_CONFIG.posture.shoulderCaution ||
        frame.bodyOffset >= LIVE_COACH_CONFIG.posture.bodyOffsetCaution ||
        frame.slouching)
  );
  const hasGestureIssue = frames.some(
    (frame) =>
      ((frame.poseDetected || (frame.faceDetected && frame.handDetected)) && frame.faceTouching) ||
      (frame.handDetected &&
        frame.handMovement >= LIVE_COACH_CONFIG.gesture.movementCaution)
  );
  const gestureScore = clampScore(
    100 -
      metrics.faceTouchRate * 65 -
      excessiveGestureRate * 45 -
      gestureMovementPenalty * 45
  );
  const confidence = clamp01(metrics.confidence * Math.min(1, frames.length / 24));

  return {
    sampleCount: frames.length,
    durationSeconds: Math.max(0, (lastTimestamp - firstTimestamp) / 1000),
    faceDetectionRate: metrics.faceDetectionRate,
    poseDetectionRate: metrics.poseDetectionRate,
    handDetectionRate: metrics.handDetectionRate,
    forwardFacingRate: metrics.forwardFacingRate,
    postureStableRate: clamp01(1 - posturePenalty),
    faceTouchRate: metrics.faceTouchRate,
    excessiveGestureRate,
    gazeScore,
    postureScore: hasPostureIssue ? Math.min(94, postureScore) : postureScore,
    gestureScore: hasGestureIssue ? Math.min(94, gestureScore) : gestureScore,
    overallScore: clampScore(
      gazeScore * 0.4 +
        (hasPostureIssue ? Math.min(94, postureScore) : postureScore) * 0.35 +
        (hasGestureIssue ? Math.min(94, gestureScore) : gestureScore) * 0.25
    ),
    confidence,
    analysisVersion: "live-coach-v1",
    facialObservations: summarizeFacialObservations(frames),
  };
}

export function stabilizeCoachState(
  current: LiveCoachState,
  candidate: LiveCoachState,
  pendingTransition: LiveCoachPendingTransition | null,
  nowMs: number,
  confirmedByConsecutiveFrames = false
) {
  if (current.key === candidate.key && current.tone === candidate.tone) {
    return {
      state: { ...candidate },
      pendingTransition: null,
    };
  }

  const isImmediate = current.tone === "idle" || candidate.tone === "unknown";

  if (isImmediate) {
    return {
      state: candidate,
      pendingTransition: null,
    };
  }

  const isSamePendingTransition =
    pendingTransition?.key === candidate.key &&
    pendingTransition.tone === candidate.tone;
  const startedAt = isSamePendingTransition ? pendingTransition.sinceMs : nowMs;
  const recovering =
    (current.tone === "warning" || current.tone === "caution") &&
    candidate.tone === "good";
  const isFastBehaviorFeedback =
    (candidate.tone === "warning" || candidate.tone === "caution") &&
    ["face", "focus", "posture", "face_touch", "gesture", "eye_direction"].includes(candidate.key);
  const requiredHold = recovering
    ? LIVE_COACH_CONFIG.recoveryHoldMs
    : confirmedByConsecutiveFrames && isFastBehaviorFeedback
      ? 0
    : isFastBehaviorFeedback
      ? LIVE_COACH_CONFIG.fastTransitionHoldMs
      : LIVE_COACH_CONFIG.transitionHoldMs;

  if (nowMs - startedAt >= requiredHold) {
    return {
      state: candidate,
      pendingTransition: null,
    };
  }

  return {
    state: current,
    pendingTransition: {
      key: candidate.key,
      tone: candidate.tone,
      sinceMs: startedAt,
    },
  };
}

export function shouldAnalyzeLiveFrame(input: {
  isAnalyzing: boolean;
  currentTime: number;
  lastAnalyzedTime: number | null;
}) {
  if (input.isAnalyzing) return "busy" as const;
  if (
    input.lastAnalyzedTime !== null &&
    Math.abs(input.currentTime - input.lastAnalyzedTime) < 0.001
  ) {
    return "duplicate" as const;
  }
  return "analyze" as const;
}

export function shouldRunLiveTask(tick: number, everyTicks: number) {
  return everyTicks <= 1 || tick % everyTicks === 0;
}

export function shouldPublishLiveCoachState(input: {
  previous: LiveCoachState;
  next: LiveCoachState;
  nowMs: number;
  lastPublishedAt: number;
  lastFeedbackAt: number | null;
  uiIntervalMs: number;
}) {
  const changed =
    input.previous.key !== input.next.key || input.previous.tone !== input.next.tone ||
    input.previous.message !== input.next.message;

  return changed || input.nowMs - input.lastPublishedAt >= input.uiIntervalMs;
}

function withGestureCorrection(message: string, metrics: LiveCoachMetrics) {
  if (metrics.faceTouchRate >= LIVE_COACH_CONFIG.gesture.faceTouchCautionRate) {
    return `${message} 손이 얼굴을 가리지 않도록 내려보세요.`;
  }
  if (metrics.averageHandMovement >= LIVE_COACH_CONFIG.gesture.movementCaution) {
    return `${message} 손동작 범위를 작게 유지해보세요.`;
  }
  return message;
}

function state(
  tone: LiveCoachTone,
  key: LiveCoachState["key"],
  emoji: string,
  label: string,
  message: string,
  metrics: LiveCoachMetrics
): LiveCoachState {
  return {
    tone,
    key,
    emoji,
    label,
    message,
    confidence: metrics.confidence,
    metrics,
  };
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function clampScore(value: number) {
  return Math.max(35, Math.min(95, Number.isFinite(value) ? value : 60));
}
