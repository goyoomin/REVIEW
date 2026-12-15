import { Schema, model, models } from "mongoose";

const UserSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
      lowercase: true,
    },

    // 비밀번호 해시
    passwordHash: {
      type: String,
      default: null,
      select: false,
    },

    name: {
      type: String,
      default: "",
      trim: true,
    },

    image: {
      type: String,
      default: "",
    },

    // 소셜 로그인 구분
    provider: {
      type: String,
      default: "credentials",
    },

    providerAccountId: {
      type: String,
      default: null,
    },

    // 약관 동의 여부(최종 동의 시각)
    termsAgreedAt: {
      type: Date,
      default: null,
    },

    // Only accounts created after the onboarding flow was introduced need terms.
    requiresTermsAcceptance: {
      type: Boolean,
      default: false,
    },

    // 약관 상세 동의(체크박스 저장용)
    agreements: {
      voice: { type: Boolean, default: false },
      privacy: { type: Boolean, default: false },
      event: { type: Boolean, default: false },
    },

    // 프로필 설정 완료 여부
    onboardingCompleted: {
      type: Boolean,
      default: false,
    },

    // 면접 프로필 정보
    profile: {
      job: { type: String, default: "" },
      level: { type: String, default: "" },
      concerns: { type: [String], default: [] },
      jobDetail: { type: String, default: "" },
      targetCompany: { type: String, default: "" },
      educationLevel: { type: String, default: "" },
      graduationStatus: { type: String, default: "" },
      major: { type: String, default: "" },
    },

    resumes: {
      type: [
        {
          fileName: { type: String, default: "" },
          mimeType: { type: String, default: "" },
          storage: {
            type: String,
            enum: ["mongodb", "blob", "s3"],
            default: "mongodb",
          },
          s3Key: { type: String, default: "" },
          blobPathname: { type: String, default: "" },
          blobAccess: {
            type: String,
            enum: ["", "private"],
            default: "",
          },
          blobContentType: { type: String, default: "" },
          blobSize: { type: Number, default: 0 },
          checksum: { type: String, default: "" },
          size: { type: Number, default: 0 },
          data: { type: Buffer, default: null },
          uploadedAt: { type: Date, default: null },
          generatedQuestions: { type: Schema.Types.Mixed, default: null },
          questionsGeneratedAt: { type: Date, default: null },
        },
      ],
      default: [],
    },

    jobPostingPreps: {
      type: [
        {
          jobPostingId: { type: String, default: "" },
          jobSource: { type: String, enum: ["public", "company", "manual"], default: "manual" },
          organization: { type: String, default: "" },
          postingTitle: { type: String, default: "" },
          postingText: { type: String, default: "" },
          postingSummary: { type: String, default: "" },
          targetRole: { type: String, default: "" },
          keywords: { type: [String], default: [] },
          focusAreas: { type: [String], default: [] },
          questions: {
            type: [
              {
                question: { type: String, default: "" },
                type: { type: String, default: "fit" },
                difficulty: { type: String, default: "medium" },
                intent: { type: String, default: "" },
                answerGuide: { type: String, default: "" },
              },
            ],
            default: [],
          },
          prepNotes: { type: [String], default: [] },
          gaps: { type: [String], default: [] },
          profileSnapshot: {
            job: { type: String, default: "" },
            level: { type: String, default: "" },
            concerns: { type: [String], default: [] },
            jobDetail: { type: String, default: "" },
            targetCompany: { type: String, default: "" },
          },
          resumeSnapshot: { type: Schema.Types.Mixed, default: null },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);

export default models.User || model("User", UserSchema);
