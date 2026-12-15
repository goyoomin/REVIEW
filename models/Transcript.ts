import { Schema, model, models } from "mongoose";

import { ANONYMOUS_RECORD_USER_ID, TRANSCRIPT_STATUS } from "@/lib/constants/status";

const TranscriptSchema = new Schema(
  {
    userId: {
      type: String,
      required: true,
      default: ANONYMOUS_RECORD_USER_ID,
      trim: true,
      index: true,
    },

    fileName: {
      type: String,
      required: true,
      trim: true,
    },

    fileUrl: {
      type: String,
      default: "",
      trim: true,
    },

    blobPathname: {
      type: String,
      default: "",
      trim: true,
    },

    blobAccess: {
      type: String,
      enum: ["", "public", "private"],
      default: "",
      trim: true,
    },

    blobContentType: {
      type: String,
      default: "",
      trim: true,
    },

    blobSize: {
      type: Number,
      default: 0,
      min: 0,
    },

    question: {
      type: String,
      default: "",
      trim: true,
    },

    batchId: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },

    interviewMode: {
      type: String,
      enum: ["LIVE", "UPLOAD"],
      default: "UPLOAD",
      index: true,
    },

    followUpMode: { type: String, default: "basic", trim: true },

    transcriptText: {
      type: String,
      default: "",
    },

    rawTranscript: {
      type: String,
      default: "",
    },

    normalizedTranscript: {
      type: String,
      default: "",
    },

    analysisTranscript: {
      type: String,
      default: "",
    },

    editedText: {
      type: String,
      default: "",
    },

    transcriptSegments: {
      type: [
        {
          start: {
            type: Number,
            required: true,
          },
          end: {
            type: Number,
            required: true,
          },
          text: {
            type: String,
            default: "",
          },
        },
      ],
      default: [],
    },

    qaPairs: {
      type: [
        {
          questionId: {
            type: String,
            default: "",
            trim: true,
          },
          answerId: {
            type: String,
            default: "",
            trim: true,
          },
          questionIndex: {
            type: Number,
            required: true,
          },
          questionText: {
            type: String,
            required: true,
            trim: true,
          },
          questionStartTime: {
            type: Number,
            default: null,
          },
          questionEndTime: {
            type: Number,
            default: null,
          },
          answerStartTime: {
            type: Number,
            default: null,
          },
          answerEndTime: {
            type: Number,
            default: null,
          },
          answerText: {
            type: String,
            default: "",
          },
          followUps: {
            type: [
              {
                question: { type: String, default: "", trim: true },
                reason: { type: String, default: "none", trim: true },
                answer: { type: String, default: "" },
                answerStartTime: { type: Number, default: null },
                answerEndTime: { type: Number, default: null },
                skipped: { type: Boolean, default: false },
                evaluation: { type: Schema.Types.Mixed, default: null },
              },
            ],
            default: [],
          },
          associationStatus: {
            type: String,
            enum: ["matched", "single_question", "user_confirmed", "insufficient_timing"],
            default: "insufficient_timing",
          },
        },
      ],
      default: [],
    },

    profileSnapshot: {
      job: { type: String, default: "" },
      level: { type: String, default: "" },
      concerns: { type: [String], default: [] },
      jobDetail: { type: String, default: "" },
      targetCompany: { type: String, default: "" },
    },

    analysis: {
      fillerWord: {
        count: {
          type: Number,
          default: 0,
        },
        words: {
          type: [String],
          default: [],
        },
        breakdown: {
          type: [
            {
              word: { type: String, default: "" },
              count: { type: Number, default: 0 },
            },
          ],
          default: [],
        },
        items: {
          type: [
            {
              word: { type: String, default: "" },
               count: { type: Number, default: 0 },
               kind: {
                 type: String,
                 enum: ["strong", "context"],
                 default: "context",
               },
               timestamps: {
                type: [Number],
                default: [],
              },
            },
          ],
          default: [],
        },
        status: {
          type: String,
          enum: ["not_available", "text_only", "analyzed"],
          default: "not_available",
        },
        confidence: {
          type: String,
          enum: ["high", "medium", "low", "unavailable"],
          default: "unavailable",
        },
        source: {
          type: String,
          enum: ["segment", "text", "none"],
          default: "none",
        },
        message: {
          type: String,
          default: "",
        },
      },

      speakingSpeed: {
        wordCount: {
          type: Number,
          default: 0,
        },
        syllableCount: {
          type: Number,
          default: 0,
        },
        speechDurationSeconds: {
          type: Number,
          default: 0,
        },
        spm: {
          type: Number,
          default: 0,
        },
        recommendedRange: {
          type: String,
          default: "250~320 SPM",
        },
        evaluation: {
          label: {
            type: String,
            default: "분석 불가",
          },
          message: {
            type: String,
            default:
              "발화 시간 또는 전사 텍스트가 충분하지 않아 말하기 속도를 계산할 수 없습니다.",
          },
        },
        wpm: {
          type: Number,
          default: 0,
        },
        status: {
          type: String,
          default: "",
        },
        durationSource: {
          type: String,
          default: "",
        },
      },

      silenceTime: {
        totalSeconds: {
          type: Number,
          default: 0,
        },
        status: {
          type: String,
          default: "",
        },
      },

      silenceAnalysis: {
        silenceSections: [
          {
            start: {
              type: Number,
              required: true,
            },
            end: {
              type: Number,
              required: true,
            },
            duration: {
              type: Number,
              required: true,
            },
            type: {
              type: String,
              enum: ["normal", "short_pause", "long_pause", "break"],
              required: true,
            },
          },
        ],
        silenceStats: {
          totalSilenceTime: {
            type: Number,
            default: 0,
          },
          silenceRatio: {
            type: Number,
            default: 0,
          },
        },
      },

      nonverbal: {
        type: Schema.Types.Mixed,
        default: null,
      },
    },

    feedback: {
      generationSource: {
        type: String,
        enum: ["openai", "rules"],
        default: undefined,
      },
      generationMessage: {
        type: String,
        default: "",
      },
      summary: {
        type: String,
        default: "",
      },
      strength: {
        type: String,
        default: "",
      },
      improvement: {
        type: String,
        default: "",
      },
      example: {
        type: String,
        default: "",
      },
      score: {
        type: Number,
        default: null,
      },
      strengths: {
        type: [String],
        default: [],
      },
      improvements: {
        type: [String],
        default: [],
      },
      questionFeedbacks: {
        type: [
          {
            questionIndex: { type: Number, default: 0 },
            questionText: { type: String, default: "" },
            feedback: { type: String, default: "" },
            improvement: { type: String, default: "" },
            score: { type: Number, default: null },
          },
        ],
        default: [],
      },
      voiceFeedback: {
        type: String,
        default: "",
      },
      nonverbalFeedback: {
        type: String,
        default: "",
      },
      nextPracticeTips: {
        type: [String],
        default: [],
      },
      metricScores: {
        relevance: {
          type: Number,
          default: null,
        },
        structure: {
          type: Number,
          default: null,
        },
        specificity: {
          type: Number,
          default: null,
        },
        keyDelivery: {
          type: Number,
          default: null,
        },
        fluency: {
          type: Number,
          default: null,
        },
        speakingPace: {
          type: Number,
          default: null,
        },
      },
      scoreBreakdown: {
        contentScore: {
          type: Number,
          default: null,
        },
        voiceScore: {
          type: Number,
          default: null,
        },
        nonverbalScore: {
          type: Number,
          default: null,
        },
        confidence: {
          type: Number,
          default: 0,
        },
        overallScore: {
          type: Number,
          default: null,
        },
        reason: {
          type: String,
          default: "",
        },
      },
    },

    resultAnalysis: {
      overallScore: {
        type: Number,
        default: null,
      },
      competencyScores: {
        relevance: { type: Number, default: null },
        structure: { type: Number, default: null },
        specificity: { type: Number, default: null },
        delivery: { type: Number, default: null },
        fluency: { type: Number, default: null },
        speakingPace: { type: Number, default: null },
      },
      questionResults: {
        type: [
          {
            questionId: { type: String, default: "" },
            questionIndex: { type: Number, default: 0 },
            questionText: { type: String, default: "" },
            score: { type: Number, default: null },
            transcript: { type: String, default: "" },
            strengths: { type: [String], default: [] },
            improvements: { type: [String], default: [] },
          },
        ],
        default: [],
      },
      summary: {
        type: String,
        default: "",
      },
      strengths: {
        type: [String],
        default: [],
      },
      improvements: {
        type: [String],
        default: [],
      },
      nextActions: {
        type: [String],
        default: [],
      },
    },

    // Optional diagnostic metadata; never infer/backfill versions for older records.
    inputFingerprint: { type: Schema.Types.Mixed, default: undefined },
    analysisProvenance: { type: Schema.Types.Mixed, default: undefined },

    analysisStatus: {
      type: String,
      enum: ["PENDING", "PROCESSING", "COMPLETED", "PARTIAL", "FAILED"],
      default: "PENDING",
    },

    nonverbalStatus: {
      type: String,
      enum: ["PENDING", "PROCESSING", "COMPLETED", "SKIPPED", "FAILED"],
      default: "PENDING",
    },

    nonverbalAttemptId: {
      type: String,
      default: "",
      trim: true,
    },

    nonverbalError: {
      type: String,
      default: "",
    },

    nonverbalUpdatedAt: {
      type: Date,
      default: null,
    },

    feedbackStartedAt: {
      type: Date,
      default: null,
    },

    analyzedAt: {
      type: Date,
      default: null,
    },

    analysisVersion: {
      type: Number,
      default: 0,
    },

    analysisRevision: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Independent question coaching cache/leases. Never part of score inputs.
    answerRecommendations: { type: Schema.Types.Mixed, default: () => ({}) },

    status: {
      type: String,
      enum: Object.values(TRANSCRIPT_STATUS),
      default: TRANSCRIPT_STATUS.uploaded,
    },

    error: {
      step: {
        type: String,
        default: "",
      },
      message: {
        type: String,
        default: "",
      },
    },
  },
  {
    timestamps: true,
    collection: "transcripts",
  }
);

// Record lists, dashboards, and comparison screens always scope by owner and
// display newest records first. This keeps those paths indexed as records grow.
TranscriptSchema.index({ userId: 1, createdAt: -1, _id: -1 });

const Transcript = models.Transcript || model("Transcript", TranscriptSchema);
// Development hot reload can retain the pre-feature schema. Add only the new
// independent field; preserve model identity, hooks and all existing paths.
if (!Transcript.schema.path("answerRecommendations")) {
  Transcript.schema.add({ answerRecommendations: { type: Schema.Types.Mixed, default: () => ({}) } });
}

export default Transcript;
