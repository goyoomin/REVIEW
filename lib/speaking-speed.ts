import { SPEAKING_SPEED_CONFIG } from "@/lib/config/analysis";

export type SpeechSegment = {
  start?: number | null;
  end?: number | null;
  text?: string | null;
};

export type SpeakingSpeedEvaluation = {
  label: "느림" | "적정" | "다소 빠름" | "빠름" | "분석 불가";
  message: string;
};

export type SpeakingSpeedAnalysis = {
  syllableCount: number;
  wordCount: number;
  speechDurationSeconds: number;
  spm: number;
  recommendedRange: string;
  evaluation: SpeakingSpeedEvaluation;
  wpm: number;
  status: string;
  durationSource: "segments" | "estimated" | "none";
};

function toFiniteNumber(value: unknown) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : 0;
}

export function countKoreanSyllables(text: string): number {
  if (!text) return 0;

  const matches = text.match(/[가-힣A-Za-z0-9]/g);
  return matches ? matches.length : 0;
}

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean).length;
}

export function getActualSpeechDurationSeconds(segments: SpeechSegment[]): number {
  if (!Array.isArray(segments) || segments.length === 0) return 0;

  const duration = segments.reduce((sum, segment) => {
    const start = toFiniteNumber(segment.start);
    const end = toFiniteNumber(segment.end);
    return sum + Math.max(0, end - start);
  }, 0);

  return Number(duration.toFixed(2));
}

function estimateSpeechDurationSeconds(syllableCount: number, wordCount: number) {
  if (syllableCount <= 0 && wordCount <= 0) return 0;

  const bySyllables =
    syllableCount > 0
      ? (syllableCount / SPEAKING_SPEED_CONFIG.defaultKoreanSpm) * 60
      : 0;
  const byWords =
    wordCount > 0
      ? (wordCount / SPEAKING_SPEED_CONFIG.defaultWordsPerMinute) * 60
      : 0;
  const candidates = [bySyllables, byWords].filter((value) => value > 0);

  return Number(Math.max(1, ...candidates).toFixed(2));
}

export function calculateSPM(
  syllableCount: number,
  speechDurationSeconds: number
): number {
  if (syllableCount <= 0 || speechDurationSeconds <= 0) return 0;

  return Math.round(syllableCount / (speechDurationSeconds / 60));
}

export function calculateWPM(wordCount: number, speechDurationSeconds: number): number {
  if (wordCount <= 0 || speechDurationSeconds <= 0) return 0;

  return Math.round(wordCount / (speechDurationSeconds / 60));
}

export function evaluateSpeakingSpeed(spm: number): SpeakingSpeedEvaluation {
  if (!Number.isFinite(spm) || spm <= 0) {
    return {
      label: "분석 불가",
      message:
        "발화 시간이나 전사 텍스트가 충분하지 않아 말하기 속도를 계산할 수 없습니다.",
    };
  }

  if (spm < SPEAKING_SPEED_CONFIG.slowSpmThreshold) {
    return {
      label: "느림",
      message:
        "현재 말하기 속도가 권장 범위보다 느립니다. 핵심 문장을 조금 더 또렷하고 간결하게 이어가면 전달력이 좋아집니다.",
    };
  }

  if (spm <= SPEAKING_SPEED_CONFIG.normalMaxSpm) {
    return {
      label: "적정",
      message:
        "현재 말하기 속도는 면접 답변을 이해하기에 비교적 안정적인 범위입니다. 중요한 문장 앞뒤의 짧은 쉼만 유지하면 좋습니다.",
    };
  }

  if (spm <= SPEAKING_SPEED_CONFIG.slightlyFastMaxSpm) {
    return {
      label: "다소 빠름",
      message:
        "현재 말하기 속도가 다소 빠릅니다. 결론이나 성과를 말할 때 의식적으로 속도를 낮추면 답변의 설득력이 높아집니다.",
    };
  }

  return {
    label: "빠름",
    message:
      "현재 말하기 속도가 빠른 편입니다. 문장 사이에 짧게 멈추고 핵심 키워드를 강조하면 면접관이 내용을 따라가기 쉬워집니다.",
  };
}

export function analyzeSpeakingSpeed(
  transcript: string,
  segments: SpeechSegment[] = []
): SpeakingSpeedAnalysis {
  const safeTranscript = typeof transcript === "string" ? transcript.trim() : "";
  const syllableCount = countKoreanSyllables(safeTranscript);
  const wordCount = countWords(safeTranscript);
  const segmentDurationSeconds = getActualSpeechDurationSeconds(segments);
  const hasSegmentDuration = segmentDurationSeconds > 0;
  const speechDurationSeconds = hasSegmentDuration
    ? segmentDurationSeconds
    : estimateSpeechDurationSeconds(syllableCount, wordCount);
  const durationSource: SpeakingSpeedAnalysis["durationSource"] = hasSegmentDuration
    ? "segments"
    : speechDurationSeconds > 0
      ? "estimated"
      : "none";
  const spm = calculateSPM(syllableCount, speechDurationSeconds);
  const wpm = calculateWPM(wordCount, speechDurationSeconds);
  const evaluation = evaluateSpeakingSpeed(spm);

  return {
    syllableCount,
    wordCount,
    speechDurationSeconds,
    spm,
    recommendedRange: SPEAKING_SPEED_CONFIG.recommendedRange,
    evaluation,
    wpm,
    status: evaluation.label,
    durationSource,
  };
}

export function createEmptySpeakingSpeedAnalysis(): SpeakingSpeedAnalysis {
  return analyzeSpeakingSpeed("", []);
}
