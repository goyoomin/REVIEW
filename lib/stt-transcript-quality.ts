import { isHesitationSound, normalizeFillerWord, tokenizeForFillerAnalysis } from "./filler-words";

export type RawSttSegment = {
  start?: unknown;
  end?: unknown;
  text?: unknown;
  avg_logprob?: unknown;
  no_speech_prob?: unknown;
  compression_ratio?: unknown;
};

export type SttTranscriptQualityResult = {
  transcript: string;
  segments: RawSttSegment[];
  rejectedSegmentCount: number;
  usedQualityMetadata: boolean;
};

const HESITATION_TOKEN = /^(?:저|저기|그|그으|뭐|뭔가|뭐랄까|그러니까|그니까|그러니깐|약간|일단|있잖아|있잖아요)$/u;

function finiteNumber(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function segmentText(segment: RawSttSegment) {
  return typeof segment.text === "string" ? segment.text.replace(/\s+/g, " ").trim() : "";
}

export function isHesitationOnlyTranscript(value: unknown) {
  if (typeof value !== "string") return false;
  const tokens = tokenizeForFillerAnalysis(value)
    .map(normalizeFillerWord)
    .filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => isHesitationSound(token) || HESITATION_TOKEN.test(token));
}

export function hasMeaningfulInterviewAnswer(value: unknown) {
  return typeof value === "string" && Boolean(value.trim()) && !isHesitationOnlyTranscript(value);
}

function hasQualityMetadata(segment: RawSttSegment) {
  return (
    finiteNumber(segment.avg_logprob) !== null ||
    finiteNumber(segment.no_speech_prob) !== null ||
    finiteNumber(segment.compression_ratio) !== null
  );
}

function isReliableSegment(segment: RawSttSegment) {
  const text = segmentText(segment);
  if (!text) return false;

  // Whisper can score short hesitation sounds poorly. Preserve them so filler-only
  // answers are not mistaken for silence while rejecting low-evidence prose.
  if (isHesitationOnlyTranscript(text)) return true;

  const averageLogProbability = finiteNumber(segment.avg_logprob);
  const noSpeechProbability = finiteNumber(segment.no_speech_prob);
  const compressionRatio = finiteNumber(segment.compression_ratio);
  const start = finiteNumber(segment.start);
  const end = finiteNumber(segment.end);
  const duration = start !== null && end !== null ? Math.max(0, end - start) : null;
  const compactLength = text.replace(/\s+/g, "").length;

  if (noSpeechProbability !== null && noSpeechProbability >= 0.65) return false;
  if (averageLogProbability !== null && averageLogProbability <= -1) return false;
  if (compressionRatio !== null && compressionRatio >= 2.4) return false;
  if (
    duration !== null &&
    duration > 0 &&
    compactLength > Math.max(12, duration * 12) &&
    averageLogProbability !== null &&
    averageLogProbability < -0.35
  ) {
    return false;
  }

  return true;
}

export function sanitizeSttTranscript(
  rawTranscript: unknown,
  rawSegments: unknown
): SttTranscriptQualityResult {
  const transcript = typeof rawTranscript === "string" ? rawTranscript.trim() : "";
  if (!Array.isArray(rawSegments) || rawSegments.length === 0) {
    return {
      transcript,
      segments: [],
      rejectedSegmentCount: 0,
      usedQualityMetadata: false,
    };
  }

  const segments = rawSegments.filter(
    (segment): segment is RawSttSegment =>
      typeof segment === "object" && segment !== null && Boolean(segmentText(segment))
  );
  const usedQualityMetadata = segments.some(hasQualityMetadata);
  if (!usedQualityMetadata) {
    return {
      transcript,
      segments,
      rejectedSegmentCount: 0,
      usedQualityMetadata: false,
    };
  }

  const reliableSegments = segments.filter(isReliableSegment);
  return {
    transcript: reliableSegments.map(segmentText).join(" ").replace(/\s+/g, " ").trim(),
    segments: reliableSegments,
    rejectedSegmentCount: segments.length - reliableSegments.length,
    usedQualityMetadata: true,
  };
}
