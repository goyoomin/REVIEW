import { DEFAULT_STT_MAX_FILE_SIZE_BYTES, VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES, getMediaKind } from "@/lib/config/media";

function getPositiveIntegerEnv(name: string, fallback: number) {
  const rawValue = process.env[name];
  if (!rawValue) return fallback;

  const parsed = Number(rawValue);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function formatByteSize(bytes: number) {
  const megabytes = bytes / (1024 * 1024);
  return `${Math.round(megabytes * 10) / 10}MB`;
}

const sttMaxFileSizeBytes = getPositiveIntegerEnv(
  "REVIEW_STT_MAX_FILE_SIZE_BYTES",
  DEFAULT_STT_MAX_FILE_SIZE_BYTES
);

const legacyServerUploadMaxFileSizeBytes = getPositiveIntegerEnv(
  "REVIEW_LEGACY_UPLOAD_MAX_FILE_SIZE_BYTES",
  process.env.NODE_ENV === "production" ? 4 * 1024 * 1024 : sttMaxFileSizeBytes
);

export const API_SECURITY_LIMITS = {
  legacyServerUploadMaxFileSizeBytes,
  sttMaxFileSizeBytes,
  ttsMaxTextChars: getPositiveIntegerEnv("REVIEW_TTS_MAX_TEXT_CHARS", 500),
  feedbackMaxTranscriptChars: getPositiveIntegerEnv(
    "REVIEW_FEEDBACK_MAX_TRANSCRIPT_CHARS",
    12_000
  ),
  feedbackMaxQuestionChars: getPositiveIntegerEnv(
    "REVIEW_FEEDBACK_MAX_QUESTION_CHARS",
    1_000
  ),
  feedbackMaxQaPairs: getPositiveIntegerEnv("REVIEW_FEEDBACK_MAX_QA_PAIRS", 10),
  feedbackMaxQaTextChars: getPositiveIntegerEnv(
    "REVIEW_FEEDBACK_MAX_QA_TEXT_CHARS",
    4_000
  ),
  jobPostingMaxChars: getPositiveIntegerEnv(
    "REVIEW_JOB_POSTING_MAX_CHARS",
    12_000
  ),
} as const;

export const API_RATE_LIMITS = {
  pdf: { limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_PDF", 10), windowSeconds: 60 },
  stt: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_STT", 5),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_STT_WINDOW_SECONDS",
      60 * 60
    ),
  },
  feedback: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_FEEDBACK", 20),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_FEEDBACK_WINDOW_SECONDS",
      60 * 60
    ),
  },
  tts: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_TTS", 60),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_TTS_WINDOW_SECONDS",
      60 * 60
    ),
  },
  resumeQuestions: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_RESUME_QUESTIONS", 10),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_RESUME_QUESTIONS_WINDOW_SECONDS",
      60 * 60
    ),
  },
  jobQuestions: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_JOB_QUESTIONS", 10),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_JOB_QUESTIONS_WINDOW_SECONDS",
      60 * 60
    ),
  },
  authLogin: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_AUTH_LOGIN", 20),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_AUTH_LOGIN_WINDOW_SECONDS",
      15 * 60
    ),
  },
  authSignup: {
    limit: getPositiveIntegerEnv("REVIEW_RATE_LIMIT_AUTH_SIGNUP", 10),
    windowSeconds: getPositiveIntegerEnv(
      "REVIEW_RATE_LIMIT_AUTH_SIGNUP_WINDOW_SECONDS",
      60 * 60
    ),
  },
} as const;

export function getInterviewUploadSizeLimit(fileName: string, contentType: string) {
  return getMediaKind({ fileName, contentType }) === "video"
    ? VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES
    : API_SECURITY_LIMITS.sttMaxFileSizeBytes;
}
