import { Schema, models, model } from "mongoose";

const createRatioField = () => ({
  type: Number,
  default: 0,
  min: 0,
  max: 1,
});

const createScoreField = () => ({
  type: Number,
  default: null,
  required: false,
  min: 0,
  max: 100,
});

const createCountField = () => ({
  type: Number,
  default: 0,
  min: 0,
});

const NonverbalAnalysisSchema = new Schema(
  {
    userId: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    recordId: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    fileName: {
      type: String,
      required: true,
      trim: true,
    },

    analysis: {
      liveFacialObservations: { type: Schema.Types.Mixed, default: null },
      smileRatio: createRatioField(),
      neutralFaceRatio: createRatioField(),
      blinkCount: createCountField(),
      tensionHintScore: createScoreField(),

      forwardGazeRatio: createRatioField(),
      gazeAwayCount: createCountField(),
      nodCount: createCountField(),
      headShakeCount: createCountField(),

      postureStability: createScoreField(),
      bodySwayScore: createScoreField(),
      shoulderBalanceScore: createScoreField(),
      slouchHintScore: createScoreField(),

      handVisibilityRatio: createRatioField(),
      handMovementScore: createScoreField(),
      gestureMovementSamples: { type: Number, default: null, min: 0 },
      selfTouchCount: createCountField(),
      overGestureHintScore: createScoreField(),

      speakingRate: createCountField(),
      pauseRatio: createRatioField(),
      fillerWordCount: createCountField(),
      voiceStabilityHint: createScoreField(),

      expressionScore: createScoreField(),
      gazeHeadScore: createScoreField(),
      postureScore: createScoreField(),
      gestureScore: createScoreField(),
      livePostureScore: createScoreField(),
      liveGestureScore: createScoreField(),
      liveGazeScore: createScoreField(),
      trackingStability: createRatioField(),
      blinkRatePerMinute: { type: Number, default: null, min: 0 },
      baselineApplied: { type: Boolean, default: false },
      voiceScore: createScoreField(),
      overallScore: createScoreField(),

      durationSeconds: createCountField(),
      sampledFrames: createCountField(),
      processedFrames: createCountField(),
      analyzedFrames: createCountField(),
      failedFrames: createCountField(),

      // 하위 호환 필드
      handUsageRatio: createRatioField(),
      detectedPostureFrames: createCountField(),
      totalFrames: createCountField(),

      faceDetectedFrames: createCountField(),
      poseDetectedFrames: createCountField(),
      handDetectedFrames: createCountField(),
      faceDetectionRatio: createRatioField(),
      poseDetectionRatio: createRatioField(),
      handDetectionRatio: createRatioField(),
      expressionConfidence: createRatioField(),
      postureConfidence: createRatioField(),
      gestureConfidence: createRatioField(),
      gazeConfidence: createRatioField(),
      confidence: createRatioField(),
      overallConfidence: createRatioField(),
      samplingFps: {
        type: Number,
        default: 0,
        min: 0,
      },
      firstFrameError: {
        type: String,
        default: "",
        trim: true,
      },
      lastFrameError: {
        type: String,
        default: "",
        trim: true,
      },
      mediaPipeErrorCount: createCountField(),
      analysisVersion: {
        type: String,
        default: "",
        trim: true,
      },
      expressionStatus: {
        type: String,
        enum: ["available", "insufficient"],
        default: "insufficient",
      },
      gazeHeadStatus: {
        type: String,
        enum: ["available", "insufficient"],
        default: "insufficient",
      },
      postureStatus: {
        type: String,
        enum: ["available", "insufficient"],
        default: "insufficient",
      },
      gestureStatus: {
        type: String,
        enum: ["available", "insufficient"],
        default: "insufficient",
      },
    },
  },
  {
    timestamps: true,
    collection: "nonverbal_analyses", // 컬렉션 이름 고정 (중요)
  }
);

NonverbalAnalysisSchema.index({ userId: 1, recordId: 1, createdAt: -1 });

// 모델 중복 생성 방지 (Next.js 필수 패턴)
const NonverbalAnalysis =
  models.NonverbalAnalysis ||
  model("NonverbalAnalysis", NonverbalAnalysisSchema);

if (!NonverbalAnalysis.schema.path("analysis.liveFacialObservations")) {
  NonverbalAnalysis.schema.add({ "analysis.liveFacialObservations": { type: Schema.Types.Mixed, default: null } });
}

export default NonverbalAnalysis;
