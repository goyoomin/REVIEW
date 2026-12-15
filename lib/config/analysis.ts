export const SPEAKING_SPEED_CONFIG = {
  recommendedRange: "250~320 SPM",
  defaultKoreanSpm: 285,
  defaultWordsPerMinute: 145,
  slowSpmThreshold: 230,
  normalMaxSpm: 320,
  slightlyFastMaxSpm: 370,
} as const;

export const SILENCE_ANALYSIS_CONFIG = {
  minimumGapSeconds: 0.5,
  shortPauseMaxSeconds: 1.5,
  longPauseMaxSeconds: 3,
  longPauseRatioThreshold: 0.1,
  breakRatioThreshold: 0.2,
} as const;

export const STT_VERBATIM_PROMPT = [
  "이 면접 답변은 반드시 실제로 들린 말 그대로 받아쓰세요.",
  "절대 요약, 정리, 보정, 맞춤법 교정, 문장 다듬기를 하지 마세요.",
  "화자가 말한 필러와 머뭇거림을 삭제하지 말고 원문 그대로 남기세요.",
  "특히 '음', '으음', '음음', '어', '어어', '흠', '아', '저', '저기', '뭐', '뭔가', '뭐랄까', '그러니까', '약간', '사실', '일단', '그...' 같은 표현이 들리면 짧은 소리 하나라도 반드시 적으세요.",
  "필러만 들리고 의미 있는 답변이 없다면 문장을 만들어내지 말고, 들린 필러만 순서대로 적으세요.",
  "반복, self-correction, 끊긴 문장, 미완성 문장도 제거하지 말고 들린 형태 그대로 남기세요.",
  "원문에 없는 필러를 추측해서 추가하지는 마세요. 하지만 실제로 들린 필러는 짧아도 생략하지 마세요.",
  "'그리고', '그래서', '그러면', '그런데', '그게', '그건', '그때'처럼 문맥상 의미가 있는 일반 단어는 필러로 바꾸지 마세요.",
  "가장 중요한 목표는 분석용 정리문이 아니라 실제 발화를 최대한 손대지 않고 보존한 원문입니다.",
].join(" ");

// Whisper uses a short transcript-style context, not instruction following.
// Keep this well below its 224-token limit; never append this example to output.
export const STT_WHISPER_PROMPT =
  "음, 어, 저는, 저는 그... 프로젝트에서, 아, 그러니까 제가 맡은 일을 설명하겠습니다. " +
  "으음, 저기, 뭐랄까, 흠... 그 방법을 선택했고, 어어, 다시 말씀드리면요.";

export const STT_MOCK_TRANSCRIPT =
  "안녕하세요. 지원 동기와 관련해 제 경험을 말씀드리겠습니다. 저는 이전 프로젝트에서 사용자 문제를 분석하고 개선안을 제안해 실제 전환율을 높인 경험이 있습니다.";

export function isMockSttEnabled() {
  const enabled = process.env.USE_MOCK_STT?.trim().toLowerCase() === "true";
  if (!enabled) return false;
  // Mock transcripts must never be stored as production interview results.
  if (process.env.NODE_ENV === "production") return false;

  return true;
}

export function shouldSaveMockSttToDb() {
  return process.env.SAVE_MOCK_STT_TO_DB?.trim().toLowerCase() !== "false";
}
