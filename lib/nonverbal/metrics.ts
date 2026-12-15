import { NONVERBAL_CONFIG } from "@/lib/nonverbal/constants";
import type { LiveCoachSessionSummary } from "@/lib/nonverbal/live-coach";
import { normalizeFacialObservationSummary, type FacialObservationSummary } from "./facial-observation";

export { NONVERBAL_CONFIG };

export type NonverbalInsightTone = "positive" | "neutral" | "caution";

export type NonverbalInsight = {
  title: string;
  description: string;
  tone: NonverbalInsightTone;
};

export type NonverbalVoiceSignals = {
  speakingRate: number;
  pauseRatio: number;
  fillerWordCount: number;
};

export type NonverbalAreaStatus = "available" | "insufficient";

export type NonverbalAnalysisSummary = {
  liveFacialObservations: FacialObservationSummary | null;
  smileRatio: number;
  neutralFaceRatio: number;
  blinkCount: number;
  tensionHintScore: number;

  forwardGazeRatio: number;
  gazeAwayCount: number;
  nodCount: number;
  headShakeCount: number;

  postureStability: number;
  bodySwayScore: number;
  shoulderBalanceScore: number;
  slouchHintScore: number;

  handVisibilityRatio: number;
  handMovementScore: number;
  gestureMovementSamples: number | null;
  selfTouchCount: number;
  overGestureHintScore: number;

  speakingRate: number;
  pauseRatio: number;
  fillerWordCount: number;
  voiceStabilityHint: number;

  expressionScore: number | null;
  gazeHeadScore: number | null;
  postureScore: number | null;
  gestureScore: number | null;
  liveGazeScore: number | null;
  livePostureScore: number | null;
  liveGestureScore: number | null;
  voiceScore: number;
  overallScore: number | null;

  durationSeconds: number;
  sampledFrames: number;
  processedFrames: number;
  analyzedFrames: number;
  failedFrames: number;
  detectedPostureFrames: number;
  totalFrames: number;
  handUsageRatio: number;

  faceDetectedFrames: number;
  poseDetectedFrames: number;
  handDetectedFrames: number;
  faceDetectionRatio: number;
  poseDetectionRatio: number;
  handDetectionRatio: number;
  expressionConfidence: number;
  postureConfidence: number;
  gestureConfidence: number;
  gazeConfidence: number;
  confidence: number;
  overallConfidence: number;
  samplingFps: number;
  firstFrameError: string;
  lastFrameError: string;
  mediaPipeErrorCount: number;
  analysisVersion: string;
  expressionStatus: NonverbalAreaStatus;
  gazeHeadStatus: NonverbalAreaStatus;
  postureStatus: NonverbalAreaStatus;
  gestureStatus: NonverbalAreaStatus;
  trackingStability: number;
  blinkRatePerMinute: number | null;
  baselineApplied: boolean;
};

export function createEmptyNonverbalSummary(): NonverbalAnalysisSummary {
  return {
    liveFacialObservations: null,
    smileRatio: 0,
    neutralFaceRatio: 0,
    blinkCount: 0,
    tensionHintScore: 0,

    forwardGazeRatio: 0,
    gazeAwayCount: 0,
    nodCount: 0,
    headShakeCount: 0,

    postureStability: 0,
    bodySwayScore: 0,
    shoulderBalanceScore: 0,
    slouchHintScore: 0,

    handVisibilityRatio: 0,
    handMovementScore: 0,
    gestureMovementSamples: null,
    selfTouchCount: 0,
    overGestureHintScore: 0,

    speakingRate: 0,
    pauseRatio: 0,
    fillerWordCount: 0,
    voiceStabilityHint: 0,

    expressionScore: null,
    gazeHeadScore: null,
    postureScore: null,
    gestureScore: null,
    liveGazeScore: null,
    livePostureScore: null,
    liveGestureScore: null,
    voiceScore: 0,
    overallScore: null,

    durationSeconds: 0,
    sampledFrames: 0,
    processedFrames: 0,
    analyzedFrames: 0,
    failedFrames: 0,
    detectedPostureFrames: 0,
    totalFrames: 0,
    handUsageRatio: 0,

    faceDetectedFrames: 0,
    poseDetectedFrames: 0,
    handDetectedFrames: 0,
    faceDetectionRatio: 0,
    poseDetectionRatio: 0,
    handDetectionRatio: 0,
    expressionConfidence: 0,
    postureConfidence: 0,
    gestureConfidence: 0,
    gazeConfidence: 0,
    confidence: 0,
    overallConfidence: 0,
    samplingFps: 0,
    firstFrameError: "",
    lastFrameError: "",
    mediaPipeErrorCount: 0,
    analysisVersion: "",
    expressionStatus: "insufficient",
    gazeHeadStatus: "insufficient",
    postureStatus: "insufficient",
    gestureStatus: "insufficient",
    trackingStability: 0,
    blinkRatePerMinute: null,
    baselineApplied: false,
  };
}

export function normalizeNonverbalSummary(value: unknown): NonverbalAnalysisSummary {
  const source = toObject(value);
  const summary = createEmptyNonverbalSummary();
  summary.liveFacialObservations = normalizeFacialObservationSummary(source.liveFacialObservations);

  const legacyHandUsageRatio = clamp01(toNumber(source.handUsageRatio, 0));
  const legacyTotalFrames = Math.max(0, Math.round(toNumber(source.totalFrames, 0)));
  const legacyDetectedPostureFrames = Math.max(
    0,
    Math.round(toNumber(source.detectedPostureFrames, 0))
  );
  const legacyPostureRatio =
    legacyTotalFrames > 0 ? legacyDetectedPostureFrames / legacyTotalFrames : 0;

  summary.smileRatio = clamp01(toNumber(source.smileRatio, 0));
  summary.neutralFaceRatio = clamp01(
    toNumber(source.neutralFaceRatio, source.smileRatio === undefined ? 0 : 1 - summary.smileRatio)
  );
  summary.blinkCount = Math.max(0, Math.round(toNumber(source.blinkCount, 0)));
  summary.tensionHintScore = clampScore(toNumber(source.tensionHintScore, 0));

  summary.forwardGazeRatio = clamp01(toNumber(source.forwardGazeRatio, 0));
  summary.gazeAwayCount = Math.max(0, Math.round(toNumber(source.gazeAwayCount, 0)));
  summary.nodCount = Math.max(0, Math.round(toNumber(source.nodCount, 0)));
  summary.headShakeCount = Math.max(0, Math.round(toNumber(source.headShakeCount, 0)));

  summary.postureStability = clampScore(
    toNumber(source.postureStability, legacyPostureRatio * 100)
  );
  summary.bodySwayScore = clampScore(toNumber(source.bodySwayScore, 0));
  summary.shoulderBalanceScore = clampScore(toNumber(source.shoulderBalanceScore, 0));
  summary.slouchHintScore = clampScore(toNumber(source.slouchHintScore, 0));

  summary.handVisibilityRatio = clamp01(
    toNumber(source.handVisibilityRatio, legacyHandUsageRatio)
  );
  summary.handMovementScore = clampScore(toNumber(source.handMovementScore, 0));
  summary.gestureMovementSamples = source.gestureMovementSamples === null || source.gestureMovementSamples === undefined
    ? null : Math.max(0, Math.round(toNumber(source.gestureMovementSamples, 0)));
  summary.selfTouchCount = Math.max(0, Math.round(toNumber(source.selfTouchCount, 0)));
  summary.overGestureHintScore = clampScore(toNumber(source.overGestureHintScore, 0));

  summary.speakingRate = Math.max(0, Math.round(toNumber(source.speakingRate, 0)));
  summary.pauseRatio = clamp01(toNumber(source.pauseRatio, 0));
  summary.fillerWordCount = Math.max(0, Math.round(toNumber(source.fillerWordCount, 0)));
  summary.voiceStabilityHint = clampScore(toNumber(source.voiceStabilityHint, 0));

  summary.durationSeconds = round3(Math.max(0, toNumber(source.durationSeconds, 0)));
  summary.sampledFrames = Math.max(
    0,
    Math.round(toNumber(source.sampledFrames, legacyTotalFrames))
  );
  summary.processedFrames = Math.max(
    0,
    Math.round(toNumber(source.processedFrames, summary.sampledFrames))
  );
  summary.analyzedFrames = Math.max(0, Math.round(toNumber(source.analyzedFrames, 0)));
  summary.failedFrames = Math.max(0, Math.round(toNumber(source.failedFrames, 0)));
  summary.detectedPostureFrames = Math.max(
    0,
    Math.round(toNumber(source.detectedPostureFrames, legacyDetectedPostureFrames))
  );
  summary.totalFrames = Math.max(0, Math.round(toNumber(source.totalFrames, legacyTotalFrames)));
  summary.handUsageRatio = summary.handVisibilityRatio;

  const hasNewDetectionFields =
    source.faceDetectionRatio !== undefined ||
    source.poseDetectionRatio !== undefined ||
    source.handDetectionRatio !== undefined ||
    source.confidence !== undefined ||
    source.overallConfidence !== undefined;
  const legacyConfidenceFallback =
    !hasNewDetectionFields && (summary.sampledFrames > 0 || legacyTotalFrames > 0) ? 1 : 0;

  summary.faceDetectedFrames = Math.max(
    0,
    Math.round(toNumber(source.faceDetectedFrames, 0))
  );
  summary.poseDetectedFrames = Math.max(
    0,
    Math.round(toNumber(source.poseDetectedFrames, summary.detectedPostureFrames))
  );
  summary.handDetectedFrames = Math.max(
    0,
    Math.round(toNumber(source.handDetectedFrames, 0))
  );
  summary.faceDetectionRatio = clamp01(
    toNumber(source.faceDetectionRatio, legacyConfidenceFallback)
  );
  summary.poseDetectionRatio = clamp01(
    toNumber(source.poseDetectionRatio, legacyConfidenceFallback)
  );
  summary.handDetectionRatio = clamp01(
    toNumber(source.handDetectionRatio, legacyHandUsageRatio || legacyConfidenceFallback)
  );
  summary.expressionConfidence = clamp01(
    toNumber(source.expressionConfidence, summary.faceDetectionRatio || legacyConfidenceFallback)
  );
  summary.postureConfidence = clamp01(
    toNumber(source.postureConfidence, summary.poseDetectionRatio || legacyConfidenceFallback)
  );
  summary.gestureConfidence = clamp01(
    toNumber(source.gestureConfidence, summary.handDetectionRatio || legacyConfidenceFallback)
  );
  summary.gazeConfidence = clamp01(
    toNumber(source.gazeConfidence, summary.postureConfidence || legacyConfidenceFallback)
  );
  summary.confidence = clamp01(toNumber(source.confidence, legacyConfidenceFallback));
  summary.overallConfidence = clamp01(
    toNumber(source.overallConfidence, summary.confidence || legacyConfidenceFallback)
  );
  summary.samplingFps = round3(Math.max(0, toNumber(source.samplingFps, 0)));
  summary.firstFrameError =
    typeof source.firstFrameError === "string" ? source.firstFrameError : "";
  summary.lastFrameError =
    typeof source.lastFrameError === "string" ? source.lastFrameError : "";
  summary.mediaPipeErrorCount = Math.max(
    0,
    Math.round(toNumber(source.mediaPipeErrorCount, 0))
  );
  summary.analysisVersion =
    typeof source.analysisVersion === "string" ? source.analysisVersion : "";
  const isCurrentAnalysis = summary.analysisVersion.startsWith("browser-mediapipe-v4");
  summary.expressionStatus = getAreaStatus(source.expressionStatus, isCurrentAnalysis, summary.faceDetectedFrames);
  summary.gazeHeadStatus = getAreaStatus(source.gazeHeadStatus, isCurrentAnalysis, summary.faceDetectedFrames);
  summary.postureStatus = getAreaStatus(source.postureStatus, isCurrentAnalysis, summary.poseDetectedFrames);
  summary.gestureStatus = getAreaStatus(source.gestureStatus, isCurrentAnalysis, summary.handDetectedFrames);
  summary.trackingStability = clamp01(toNumber(source.trackingStability, summary.confidence));
  summary.blinkRatePerMinute = toOptionalNumber(source.blinkRatePerMinute);
  summary.baselineApplied = source.baselineApplied === true;
  summary.overallScore = source.overallScore === null || source.overallScore === undefined
    ? null
    : clampScore(toNumber(source.overallScore, 0));
  summary.liveGazeScore = toOptionalNumber(source.liveGazeScore);
  summary.livePostureScore = toOptionalNumber(source.livePostureScore);
  summary.liveGestureScore = toOptionalNumber(source.liveGestureScore);

  return withDerivedScores(summary);
}

export function withDerivedScores(
  summary: NonverbalAnalysisSummary
): NonverbalAnalysisSummary {
  const next = { ...summary };
  const sampledFrames = Math.max(next.sampledFrames, next.processedFrames, next.analyzedFrames, 0);
  const processedFrames = Math.max(next.processedFrames, next.analyzedFrames, 0);
  const processedRatio = sampledFrames > 0 ? clamp01(processedFrames / sampledFrames) : 0;
  const analyzedRatio = processedFrames > 0 ? clamp01(next.analyzedFrames / processedFrames) : 0;
  const expressionSignalConfidence = clamp01(
    Math.max(next.expressionConfidence, next.faceDetectionRatio)
  );
  const postureSignalConfidence = clamp01(
    Math.max(next.postureConfidence, next.poseDetectionRatio)
  );
  const gazeSignalConfidence = clamp01(
    Math.max(next.gazeConfidence, next.poseDetectionRatio)
  );
  const gestureSignalConfidence = clamp01(
    Math.max(next.gestureConfidence, next.handDetectionRatio)
  );

  // Stable neutral expression is valid interview behaviour. Smile and blink are
  // descriptive signals and cannot independently reduce the area score.
  next.expressionScore = next.expressionStatus === "available"
    ? round1(clampScore(88 - next.tensionHintScore * 0.18))
    : null;

  const gazeAwayPenalty = Math.min(38, next.gazeAwayCount * 4.5);
  const shakePenalty = Math.min(30, next.headShakeCount * 5);
  const nodBonus = Math.min(12, next.nodCount * 2);
  const gazeHeadRawScore = clampScore(
    next.forwardGazeRatio * 100 - gazeAwayPenalty - shakePenalty + nodBonus
  );
  next.gazeHeadScore = next.gazeHeadStatus === "available" ? round1(gazeHeadRawScore) : null;

  const postureBase =
    next.postureStability > 0
      ? next.postureStability
      : clampScore(
          100 - (next.bodySwayScore * 0.46 + (100 - next.shoulderBalanceScore) * 0.34 + next.slouchHintScore * 0.2)
        );
  const postureRawScore = clampScore(
    postureBase * 0.6 + (100 - next.slouchHintScore) * 0.2 + next.shoulderBalanceScore * 0.2
  );
  next.postureScore = next.postureStatus === "available" ? round1(postureRawScore) : null;

  const gestureHintPenalty = next.overGestureHintScore * 0.32 + Math.min(20, next.selfTouchCount * 3.5);
  const gestureRawScore = clampScore(88 - gestureHintPenalty);
  next.gestureScore = next.gestureStatus === "available" ? round1(gestureRawScore) : null;

  if (next.gazeHeadStatus === "available" && next.liveGazeScore !== null) {
    next.gazeHeadScore = round1(clampScore(next.liveGazeScore));
  }
  if (next.postureStatus === "available" && next.livePostureScore !== null) {
    next.postureScore = round1(clampScore(next.livePostureScore));
  }
  if (next.gestureStatus === "available" && next.liveGestureScore !== null) {
    next.gestureScore = round1(clampScore(next.liveGestureScore));
  }

  if (next.speakingRate <= 0 && next.pauseRatio <= 0 && next.fillerWordCount <= 0) {
    next.voiceStabilityHint = 0;
    next.voiceScore = 0;
  } else {
    if (next.voiceStabilityHint <= 0) {
      const speedDeviation = Math.abs(next.speakingRate - 275);
      const speedPenalty = Math.min(100, (speedDeviation / 140) * 100);
      const pausePenalty = Math.min(100, next.pauseRatio * 100);
      const fillerPenalty = Math.min(45, next.fillerWordCount * 7);
      next.voiceStabilityHint = round1(
        clampScore(speedPenalty * 0.45 + pausePenalty * 0.35 + fillerPenalty * 0.2)
      );
    }
    next.voiceScore = round1(clampScore(100 - next.voiceStabilityHint));
  }

  const scoreEntries: Array<{ score: number; weight: number; confidence: number }> = [];
  if (next.expressionStatus === "available" && next.expressionScore !== null) scoreEntries.push({ score: next.expressionScore, weight: NONVERBAL_CONFIG.scoreWeights.expression, confidence: expressionSignalConfidence });
  if (next.gazeHeadStatus === "available" && next.gazeHeadScore !== null) scoreEntries.push({ score: next.gazeHeadScore, weight: NONVERBAL_CONFIG.scoreWeights.gazeHead, confidence: gazeSignalConfidence });
  if (next.postureStatus === "available" && next.postureScore !== null) scoreEntries.push({ score: next.postureScore, weight: NONVERBAL_CONFIG.scoreWeights.posture, confidence: postureSignalConfidence });
  if (next.gestureStatus === "available" && next.gestureScore !== null) scoreEntries.push({ score: next.gestureScore, weight: NONVERBAL_CONFIG.scoreWeights.gesture, confidence: gestureSignalConfidence });

  // Voice is stored alongside this summary for display, but it is scored in
  // the canonical voice dimension and must not inflate a video-only score.

  const effectiveWeightTotal = scoreEntries.reduce(
    (sum, entry) => sum + entry.weight * clamp01(entry.confidence),
    0
  );
  const weightedScore = effectiveWeightTotal === 0
      ? null
      : scoreEntries.reduce(
          (sum, entry) => sum + entry.score * entry.weight * clamp01(entry.confidence),
          0
        ) / effectiveWeightTotal;
  next.overallScore = weightedScore === null ? null : round1(clampScore(weightedScore));
  next.handUsageRatio = next.handVisibilityRatio;
  next.totalFrames = Math.max(next.totalFrames, next.sampledFrames);
  next.processedFrames = Math.max(next.processedFrames, next.analyzedFrames);
  const computedConfidence = clamp01(
    processedRatio * 0.28 +
      analyzedRatio * 0.2 +
      expressionSignalConfidence * 0.2 +
      postureSignalConfidence * 0.2 +
      gestureSignalConfidence * 0.12
  );
  next.overallConfidence = round3(
    next.overallConfidence > 0 ? next.overallConfidence : computedConfidence
  );
  next.confidence = round3(next.confidence > 0 ? next.confidence : next.overallConfidence);
  next.trackingStability = round3(next.trackingStability > 0 ? next.trackingStability : analyzedRatio);
  next.blinkRatePerMinute = next.durationSeconds > 0
    ? round1(next.blinkCount / (next.durationSeconds / 60))
    : null;

  return next;
}

export function getGestureAssessment(summary: NonverbalAnalysisSummary) {
  const measuredMovement = summary.gestureMovementSamples !== null && summary.gestureMovementSamples >= 3;
  const available = summary.gestureStatus === "available" && summary.gestureScore !== null;
  const limitedScore = measuredMovement && summary.handDetectedFrames >= 4;
  const score = available ? summary.gestureScore : limitedScore
    ? round1(clampScore(88 - summary.overGestureHintScore * .32 - Math.min(20, summary.selfTouchCount * 3.5))) : null;
  const hasMovementEvidence = available || measuredMovement;
  return {
    score,
    label: available ? `${Math.round(score!)}점` : score !== null ? `${Math.round(score)}점 · 관측 구간 참고` : "관측 제한 · 감점 없음",
    movementLabel: hasMovementEvidence ? `${Math.round(summary.handMovementScore)}점 (낮을수록 움직임 적음)` : "연속 관측 부족",
    excessLabel: hasMovementEvidence ? `${Math.round(summary.overGestureHintScore)}점 (낮을수록 안정적)` : "연속 관측 부족",
    touchLabel: summary.selfTouchCount > 0 ? `${summary.selfTouchCount}회 감지` : "관측 구간에서 감지 없음",
    description: available
      ? "손이 보이는 비율 자체는 감점 항목이 아닙니다. 실제로 관측된 과도한 움직임과 얼굴·머리 주변 손동작을 평가합니다."
      : score !== null
        ? "손이 보인 구간만 평가한 참고 점수입니다. 관측된 움직임이 적고 얼굴·머리 주변 손동작이 없으면 좋은 점수를 받습니다. 전체 답변을 대표하기 어려워 종합 점수에는 반영하지 않습니다."
        : "손을 화면 밖에 두는 자세 자체는 감점하지 않습니다. 움직임을 확인할 연속 관측이 부족해 제스처는 종합 점수에서 제외했습니다. 손 관측 0%나 지표 0만으로 안정적이라고 단정하지 않습니다.",
  };
}

export function shouldReplaceNonverbalAnalysis(
  existingValue: unknown,
  incomingValue: NonverbalAnalysisSummary
) {
  const existing = normalizeNonverbalSummary(existingValue);
  const existingUsable = existing.overallScore !== null && existing.overallConfidence >= 0.5;
  const incomingUsable = incomingValue.overallScore !== null && incomingValue.overallConfidence >= 0.5;
  return !existingUsable || incomingUsable;
}

export function mergeLiveCoachSummary(
  videoSummary: NonverbalAnalysisSummary,
  liveSummary?: LiveCoachSessionSummary | null
): NonverbalAnalysisSummary {
  const facialObservations = normalizeFacialObservationSummary(liveSummary?.facialObservations);
  if (facialObservations) videoSummary = { ...videoSummary, liveFacialObservations: facialObservations };
  if (!liveSummary || liveSummary.sampleCount < 12 || liveSummary.confidence < 0.5 ||
    ![liveSummary.sampleCount, liveSummary.confidence, liveSummary.poseDetectionRate,
      liveSummary.handDetectionRate, liveSummary.faceDetectionRate, liveSummary.forwardFacingRate,
      liveSummary.postureStableRate, liveSummary.gazeScore, liveSummary.postureScore,
      liveSummary.gestureScore].every(Number.isFinite)) {
    return videoSummary;
  }

  const livePoseDetectionRate = clamp01(toNumber(liveSummary.poseDetectionRate, 0));
  const liveHandDetectionRate = clamp01(toNumber(liveSummary.handDetectionRate, 0));
  const livePoseFrames = Math.round(liveSummary.sampleCount * livePoseDetectionRate);
  const liveHandFrames = Math.round(liveSummary.sampleCount * liveHandDetectionRate);
  const livePostureAvailable =
    livePoseFrames >= 12 && livePoseDetectionRate >= NONVERBAL_CONFIG.quality.minAreaRatio;
  const liveGestureAvailable =
    liveHandFrames >= 12 && liveHandDetectionRate >= NONVERBAL_CONFIG.quality.minAreaRatio;
  const liveGazeAvailable = livePostureAvailable && liveSummary.faceDetectionRate >= NONVERBAL_CONFIG.quality.minAreaRatio;

  return withDerivedScores({
    ...videoSummary,
    postureStatus:
      videoSummary.postureStatus === "available" || livePostureAvailable
        ? "available"
        : "insufficient",
    gestureStatus:
      videoSummary.gestureStatus === "available" || liveGestureAvailable
        ? "available"
        : "insufficient",
    postureConfidence: Math.max(videoSummary.postureConfidence, livePoseDetectionRate),
    gestureConfidence: Math.max(videoSummary.gestureConfidence, liveHandDetectionRate),
    livePostureScore: livePostureAvailable
      ? clampScore(liveSummary.postureScore)
      : videoSummary.livePostureScore,
    liveGestureScore: liveGestureAvailable
      ? clampScore(liveSummary.gestureScore)
      : videoSummary.liveGestureScore,
    gazeHeadStatus: liveGazeAvailable ? "available" : videoSummary.gazeHeadStatus,
    liveGazeScore: liveGazeAvailable ? clampScore(liveSummary.gazeScore) : videoSummary.liveGazeScore,
    forwardGazeRatio: liveGazeAvailable ? liveSummary.forwardFacingRate : videoSummary.forwardGazeRatio,
    postureStability: livePostureAvailable ? liveSummary.postureStableRate * 100 : videoSummary.postureStability,
    handVisibilityRatio: liveGestureAvailable ? liveHandDetectionRate : videoSummary.handVisibilityRatio,
    overallConfidence: Math.max(
      videoSummary.overallConfidence,
      Math.round(liveSummary.confidence * 100) / 100
    ),
    analysisVersion: `${videoSummary.analysisVersion}+${liveSummary.analysisVersion}`,
  });
}

export function mergeVoiceSignals(
  primary: Partial<NonverbalVoiceSignals> | null | undefined,
  fallback: Partial<NonverbalVoiceSignals> | null | undefined
): NonverbalVoiceSignals {
  const speakingRate = Math.max(
    0,
    Math.round(
      toNumber(primary?.speakingRate, toNumber(fallback?.speakingRate, 0))
    )
  );
  const pauseRatio = clamp01(
    toNumber(primary?.pauseRatio, toNumber(fallback?.pauseRatio, 0))
  );
  const fillerWordCount = Math.max(
    0,
    Math.round(
      toNumber(primary?.fillerWordCount, toNumber(fallback?.fillerWordCount, 0))
    )
  );

  return {
    speakingRate,
    pauseRatio,
    fillerWordCount,
  };
}

export function extractVoiceSignalsFromTranscriptRecord(
  value: unknown
): NonverbalVoiceSignals {
  const source = toObject(value);
  const analysis = toObject(source.analysis);
  const speakingSpeed = toObject(analysis.speakingSpeed);
  const silenceAnalysis = toObject(analysis.silenceAnalysis);
  const silenceStats = toObject(silenceAnalysis.silenceStats);
  const silenceTime = toObject(analysis.silenceTime);
  const fillerWord = toObject(analysis.fillerWord);

  const speakingRate = Math.max(
    0,
    Math.round(
      toNumber(speakingSpeed.spm, toNumber(speakingSpeed.wpm, 0))
    )
  );
  const pauseRatio = clamp01(
    toNumber(
      silenceStats.silenceRatio,
      (() => {
        const totalPauseSeconds = toNumber(silenceTime.totalSeconds, 0);
        const speechDurationSeconds = toNumber(speakingSpeed.speechDurationSeconds, 0);
        if (speechDurationSeconds <= 0) return 0;
        return totalPauseSeconds / Math.max(1, speechDurationSeconds);
      })()
    )
  );
  const fillerWordCount = Math.max(
    0,
    Math.round(toNumber(fillerWord.count, 0))
  );

  return {
    speakingRate,
    pauseRatio,
    fillerWordCount,
  };
}

export function buildNonverbalInsights(
  summary: NonverbalAnalysisSummary
): NonverbalInsight[] {
  const insights: NonverbalInsight[] = [];

  if (summary.overallConfidence > 0 && summary.overallConfidence < 0.5) {
    insights.push({
      title: "분석 신뢰도",
      tone: "caution",
      description: `분석 가능한 프레임이 부족하거나 감지율이 낮습니다. 신뢰도 ${toPercent(summary.overallConfidence)} 기준의 참고 결과로만 확인해 주세요.`,
    });
  }

  if (summary.expressionStatus === "available" && summary.expressionScore !== null) {
    if (summary.expressionScore >= 75) {
    insights.push({
      title: "표정/얼굴",
      tone: "positive",
      description: `표정 점수 ${Math.round(summary.expressionScore)}점으로 안정적입니다. 미소 비율 ${toPercent(summary.smileRatio)}, 무표정 비율 ${toPercent(summary.neutralFaceRatio)}로 관측되었습니다.`,
    });
    } else if (summary.expressionScore >= 55) {
    insights.push({
      title: "표정/얼굴",
      tone: "neutral",
      description: `표정 점수 ${Math.round(summary.expressionScore)}점입니다. 눈 깜빡임 ${summary.blinkCount}회, 긴장 참고 지표 ${Math.round(summary.tensionHintScore)}점으로 확인됩니다.`,
    });
    } else {
    insights.push({
      title: "표정/얼굴",
      tone: "caution",
      description: `표정 점수 ${Math.round(summary.expressionScore)}점으로 낮게 측정됐습니다. 긴장 참고 지표 ${Math.round(summary.tensionHintScore)}점과 무표정 비율 ${toPercent(summary.neutralFaceRatio)}을 함께 점검해 보세요.`,
    });
    }
  }

  if (summary.gazeHeadStatus === "available" && summary.gazeHeadScore !== null) {
    if (summary.gazeHeadScore >= 75) {
    insights.push({
      title: "시선/고개",
      tone: "positive",
      description: `고개 방향 기반 정면 응시 추정 비율 ${toPercent(summary.forwardGazeRatio)}로 비교적 안정적입니다. 고개 끄덕임 ${summary.nodCount}회, 좌우 흔들림 ${summary.headShakeCount}회가 관측됐습니다.`,
    });
    } else if (summary.gazeHeadScore >= 55) {
    insights.push({
      title: "시선/고개",
      tone: "neutral",
      description: `고개 방향 기반 정면 응시 추정 비율 ${toPercent(summary.forwardGazeRatio)}이며 이탈 ${summary.gazeAwayCount}회가 감지됐습니다. 실제 눈동자 추적이 아니므로 카메라 각도와 함께 참고해 주세요.`,
    });
    } else {
    insights.push({
      title: "시선/고개",
      tone: "caution",
      description: `고개 방향 기반 정면 응시 추정 비율 ${toPercent(summary.forwardGazeRatio)}, 이탈 ${summary.gazeAwayCount}회로 측정됐습니다. 질문 핵심 구간에서 카메라 정면 방향을 조금 더 유지해 보세요.`,
    });
    }
  }

  if (summary.postureStatus === "available" && summary.postureScore !== null) {
    if (summary.postureScore >= 75) {
    insights.push({
      title: "자세",
      tone: "positive",
      description: `자세 안정성 ${Math.round(summary.postureStability)}점, 어깨 균형 ${Math.round(summary.shoulderBalanceScore)}점으로 안정적으로 관측됩니다.`,
    });
    } else if (summary.postureScore >= 55) {
    insights.push({
      title: "자세",
      tone: "neutral",
      description: `상체 흔들림 지표 ${Math.round(summary.bodySwayScore)}점, 구부정 경향 지표 ${Math.round(summary.slouchHintScore)}점으로 일부 흔들림이 관측됩니다.`,
    });
    } else {
    insights.push({
      title: "자세",
      tone: "caution",
      description: `자세 점수 ${Math.round(summary.postureScore)}점으로 낮게 측정됐습니다. 상체 흔들림 ${Math.round(summary.bodySwayScore)}점과 구부정 경향 ${Math.round(summary.slouchHintScore)}점을 참고해 자세를 점검해 주세요.`,
    });
    }
  }

  if (summary.gestureStatus === "available" && summary.gestureScore !== null) {
    if (summary.gestureScore >= 75) {
    insights.push({
      title: "손동작/제스처",
      tone: "positive",
      description: `관측한 구간에서 과도한 손동작이 적었습니다. 손 관측 비율 ${toPercent(summary.handVisibilityRatio)}는 평가 범위를 나타내며, 손이 보인다는 이유로 감점하지 않습니다.`,
    });
    } else if (summary.gestureScore >= 55) {
    insights.push({
      title: "손동작/제스처",
      tone: "neutral",
      description: `손 관측 비율 ${toPercent(summary.handVisibilityRatio)}, 자기접촉 ${summary.selfTouchCount}회로 무난한 편입니다. 필요한 구간에서만 제스처를 강조해 보세요.`,
    });
    } else {
    insights.push({
      title: "손동작/제스처",
      tone: "caution",
      description: `과도 제스처 경향 지표 ${Math.round(summary.overGestureHintScore)}점, 자기접촉 ${summary.selfTouchCount}회가 관측됐습니다. 손동작 빈도를 조금 더 일정하게 조절해 보세요.`,
    });
  }

  }

  if (summary.speakingRate > 0 || summary.pauseRatio > 0 || summary.fillerWordCount > 0) {
    if (summary.voiceScore >= 75) {
      insights.push({
        title: "음성",
        tone: "positive",
        description: `말속도 ${summary.speakingRate} SPM, 침묵 비율 ${toPercent(summary.pauseRatio)}, 추임새 ${summary.fillerWordCount}회로 안정적인 흐름입니다.`,
      });
    } else if (summary.voiceScore >= 55) {
      insights.push({
        title: "음성",
        tone: "neutral",
        description: `말속도 ${summary.speakingRate} SPM, 침묵 비율 ${toPercent(summary.pauseRatio)}, 추임새 ${summary.fillerWordCount}회로 측정됐습니다. 일부 구간에서 리듬 조절이 필요할 수 있습니다.`,
      });
    } else {
      insights.push({
        title: "음성",
        tone: "caution",
        description: `음성 안정성 참고 지표 ${Math.round(summary.voiceStabilityHint)}점입니다. 추임새 ${summary.fillerWordCount}회와 침묵 비율 ${toPercent(summary.pauseRatio)}이 상대적으로 높게 관측됐습니다.`,
      });
    }
  }

  return insights;
}

export function buildOverallInterpretation(summary: NonverbalAnalysisSummary) {
  if (summary.overallScore === null) {
    return "얼굴·자세·손동작 중 점수를 산정할 만큼 안정적으로 검출된 영역이 없습니다. 영상 구도와 조명을 확인한 뒤 다시 분석해 주세요.";
    }
  if (summary.overallConfidence > 0 && summary.overallConfidence < 0.5) {
    return "분석 가능한 프레임이 부족하거나 얼굴/자세/손 감지율이 낮아 결과 신뢰도가 낮습니다. 점수는 참고용으로만 보고, 원본 영상 상태와 카메라 구도를 함께 확인해 주세요. 시선 항목은 실제 눈동자 추적이 아니라 고개 방향 기반 추정입니다.";
  }

  if (summary.overallScore >= 80) {
    return "비언어 표현이 전반적으로 안정적으로 관측되었습니다. 현재 패턴을 유지하면서 핵심 문장만 더 강조해 보세요. 시선 항목은 고개 방향 기반 정면 응시 추정으로 해석하는 것이 좋습니다.";
  }
  if (summary.overallScore >= 60) {
    return "전반적인 흐름은 무난합니다. 카메라 정면 방향 유지와 제스처 강도를 조금만 조정하면 전달감이 더 좋아질 수 있습니다.";
  }
  return "일부 구간에서 고개 방향, 자세, 손동작 변동이 함께 관측되었습니다. 카메라 정면 방향 유지와 상체 고정을 먼저 점검해 보세요.";
}

function toObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) return {};
  return value as Record<string, unknown>;
}

function toNumber(value: unknown, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? round1(Math.max(0, number)) : null;
}

function getAreaStatus(
  value: unknown,
  isCurrentAnalysis: boolean,
  detectedFrames: number
): NonverbalAreaStatus {
  if (value === "available" || value === "insufficient") return value;
  return isCurrentAnalysis ? "insufficient" : detectedFrames > 0 ? "available" : "insufficient";
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function clamp01(value: number) {
  return clamp(value, 0, 1);
}

function clampScore(value: number) {
  return clamp(value, 0, 100);
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function toPercent(ratio: number) {
  return `${Math.round(clamp01(ratio) * 100)}%`;
}
