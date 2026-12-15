import { SILENCE_ANALYSIS_CONFIG } from "@/lib/config/analysis";

export type Segment = {
  start?: number | null;
  end?: number | null;
  text?: string | null;
};

export type SilenceType = "normal" | "short_pause" | "long_pause" | "break";

export type SilenceSection = {
  start: number;
  end: number;
  duration: number;
  type: SilenceType;
};

export type SilenceStats = {
  totalSilenceTime: number;
  silenceRatio: number;
};

export type SilenceAnalysis = {
  silenceSections: SilenceSection[];
  silenceStats: SilenceStats;
};

export function classifySilence(duration: number): SilenceType {
  if (duration < SILENCE_ANALYSIS_CONFIG.minimumGapSeconds) return "normal";
  if (duration < SILENCE_ANALYSIS_CONFIG.shortPauseMaxSeconds) return "short_pause";
  if (duration < SILENCE_ANALYSIS_CONFIG.longPauseMaxSeconds) return "long_pause";
  return "break";
}

export function getSilenceLabel(type: SilenceType): string {
  switch (type) {
    case "short_pause":
      return "약간의 머뭇거림";
    case "long_pause":
      return "긴 머뭇거림";
    case "break":
      return "답변 끊김";
    case "normal":
    default:
      return "자연스러운 흐름";
  }
}

export function analyzeSilence(segments: Segment[]): SilenceAnalysis {
  const silenceSections: SilenceSection[] = [];

  for (let i = 0; i < segments.length - 1; i++) {
    const current = segments[i];
    const next = segments[i + 1];

    const currentEnd =
      typeof current.end === "number" ? current.end : current.start ?? 0;
    const nextStart =
      typeof next.start === "number" ? next.start : next.end ?? 0;
    const gap = nextStart - currentEnd;

    if (gap >= SILENCE_ANALYSIS_CONFIG.minimumGapSeconds) {
      silenceSections.push({
        start: Number(currentEnd.toFixed(2)),
        end: Number(nextStart.toFixed(2)),
        duration: Number(gap.toFixed(2)),
        type: classifySilence(gap),
      });
    }
  }

  const totalSilenceTime = Number(
    silenceSections.reduce((sum, section) => sum + section.duration, 0).toFixed(2)
  );

  let totalDuration = 0;
  if (segments.length > 0) {
    const firstStart =
      typeof segments[0].start === "number" ? segments[0].start : 0;
    const lastSegment = segments[segments.length - 1];
    const lastEnd =
      typeof lastSegment.end === "number" ? lastSegment.end : firstStart;

    totalDuration = Math.max(0, lastEnd - firstStart);
  }

  const silenceRatio =
    totalDuration > 0
      ? Number((totalSilenceTime / totalDuration).toFixed(2))
      : 0;

  return {
    silenceSections,
    silenceStats: {
      totalSilenceTime,
      silenceRatio,
    },
  };
}

export function getSilenceStatus(analysis: SilenceAnalysis): string {
  const { silenceRatio, totalSilenceTime } = analysis.silenceStats;
  const hasBreak = analysis.silenceSections.some(
    (section) => section.type === "break"
  );
  const hasLongPause = analysis.silenceSections.some(
    (section) => section.type === "long_pause"
  );

  if (totalSilenceTime <= 0) return "자연스러운 흐름";
  if (hasBreak || silenceRatio >= SILENCE_ANALYSIS_CONFIG.breakRatioThreshold) {
    return "답변 끊김";
  }
  if (
    hasLongPause ||
    silenceRatio >= SILENCE_ANALYSIS_CONFIG.longPauseRatioThreshold
  ) {
    return "긴 머뭇거림";
  }
  return "약간의 머뭇거림";
}

export function createEmptySilenceAnalysis(): SilenceAnalysis {
  return {
    silenceSections: [],
    silenceStats: {
      totalSilenceTime: 0,
      silenceRatio: 0,
    },
  };
}
