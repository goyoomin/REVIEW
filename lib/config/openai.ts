export const OPENAI_ENV_KEYS = {
  apiKey: "OPENAI_API_KEY",
  sttModel: "OPENAI_STT_MODEL",
  feedbackModel: "OPENAI_FEEDBACK_MODEL",
  jobPrepModel: "OPENAI_JOB_PREP_MODEL",
  resumeQuestionModel: "OPENAI_RESUME_QUESTION_MODEL",
  ttsModel: "OPENAI_TTS_MODEL",
  ttsVoice: "OPENAI_TTS_VOICE",
} as const;

function readEnv(name: string, fallback: string) {
  return process.env[name]?.trim() || fallback;
}

export function getOpenAIApiKey() {
  return process.env.OPENAI_API_KEY?.trim() ?? "";
}

export function assertOpenAIApiKey() {
  if (!getOpenAIApiKey()) {
    throw new Error(`${OPENAI_ENV_KEYS.apiKey} is missing`);
  }
}

export function hasOpenAIApiKey() {
  return Boolean(getOpenAIApiKey());
}

export const OPENAI_MODELS = {
  stt: readEnv(OPENAI_ENV_KEYS.sttModel, "whisper-1"),
  feedback: readEnv(OPENAI_ENV_KEYS.feedbackModel, "gpt-4.1-mini"),
  jobPrep: readEnv(OPENAI_ENV_KEYS.jobPrepModel, "gpt-4.1-mini"),
  resumeQuestions: readEnv(OPENAI_ENV_KEYS.resumeQuestionModel, "gpt-4.1-mini"),
  tts: readEnv(OPENAI_ENV_KEYS.ttsModel, "gpt-4o-mini-tts"),
} as const;

export const OPENAI_TTS_CONFIG = {
  voice: readEnv(OPENAI_ENV_KEYS.ttsVoice, "sage"),
  responseFormat: "mp3",
  contentType: "audio/mpeg",
  instructions:
    "한국어 면접관처럼 자연스럽고 또렷하게 질문하세요. 너무 빠르지 않게 차분한 속도로 말하세요.",
} as const;
