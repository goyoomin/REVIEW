import {
  MEDIAPIPE_MODEL_PATHS,
  MEDIAPIPE_TASKS_VERSION,
  MEDIAPIPE_WASM_ROOT,
} from "@/lib/config/mediapipe";

export {
  MEDIAPIPE_MODEL_PATHS,
  MEDIAPIPE_TASKS_VERSION,
  MEDIAPIPE_WASM_ROOT,
};

export const FACE_MODEL_PATH = MEDIAPIPE_MODEL_PATHS.face;
export const POSE_MODEL_PATH = MEDIAPIPE_MODEL_PATHS.pose;
export const GESTURE_MODEL_PATH = MEDIAPIPE_MODEL_PATHS.gesture;

export const SUPPRESSED_MEDIAPIPE_LOG =
  "Created TensorFlow Lite XNNPACK delegate for CPU.";

export const NONVERBAL_ANALYSIS_VERSION = "browser-mediapipe-v4-gesture-v2-geometry-v1";
export const MEDIAPIPE_DEFAULT_DELEGATE = "CPU" as const;
export const NONVERBAL_SAMPLING_POLICY = {
  shortMaxSeconds: 60, mediumMaxSeconds: 180,
  shortFps: 4, mediumFps: 2.5, longMaxFps: 2,
} as const;

export const NONVERBAL_ANALYZER_LIMITS = {
  lowConfidenceMinAnalyzedFrames: 12,
  videoReadyTimeoutMs: 15000,
  seekTimeoutMs: 2500,
  frameReadyTimeoutMs: 1200,
  maxLoggedFrameErrors: 5,
} as const;

export const NONVERBAL_CONFIG = {
  sampling: {
    targetFrames: 540,
    longVideoMaxFrames: 540,
    minIntervalSeconds: 1 / 20,
    maxIntervalSeconds: 0.6,
    playbackRate: 1.2,
    segmentSeconds: 2,
    yieldEveryFrames: 10,
    // Skip transition frames where a seek often lands on a decode boundary.
    trimSeconds: 0.4,
    baselineWindowSeconds: 12,
  },
  quality: {
    minAreaFrames: 12,
    minAreaRatio: 0.3,
    landmarkVisibility: 0.55,
    landmarkPresence: 0.55,
    referenceConfidence: 0.6,
  },
  expression: {
    smileThreshold: 0.33,
    neutralSmileThreshold: 0.2,
    neutralTensionThreshold: 0.26,
    tensionWeight: {
      browInnerUp: 0.3,
      eyeWide: 0.3,
      jawOpen: 0.25,
      mouthPress: 0.15,
    },
  },
  blink: {
    closeThreshold: 0.52,
    openThreshold: 0.24,
    minClosedFrames: 1,
    cooldownSeconds: 0.16,
  },
  gaze: {
    yawForwardThreshold: 0.26,
    pitchForwardThreshold: 0.22,
    rollForwardThreshold: 0.2,
    minimumAwaySeconds: 0.9,
    awayEventCooldownSeconds: 1.2,
  },
  headMotion: {
    nodDownThreshold: 0.16,
    nodUpThreshold: -0.09,
    shakeSideThreshold: 0.24,
    eventCooldownFrames: 5,
  },
  posture: {
    swayReference: 0.11,
    shoulderBalanceReference: 0.26,
    slouchPitchThreshold: 0.17,
    minimumPoorPostureSeconds: 1,
  },
  gesture: {
    handMovementReference: 0.12,
    selfTouchDistanceRatio: 0.23,
    selfTouchCooldownFrames: 5,
  },
  scoreWeights: {
    expression: 0.24,
    gazeHead: 0.24,
    posture: 0.22,
    gesture: 0.2,
    voice: 0.1,
  },
} as const;
