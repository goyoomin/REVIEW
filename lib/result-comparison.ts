import { compareInterviewDiagnostics } from "./analysis/compare-diagnostics";
import type { DetailScoreSummary } from "./detail-score-summary";

export type ComparisonValues = { overallScore: number | null; fillerCount: number | null; wordCount: number | null; estimatedSpeechRate: number | null };
export type ComparisonSample = { id: string; title: string; date: string; record: Record<string, unknown>; summary: DetailScoreSummary; values: ComparisonValues };
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};

/** Each metric gets its own denominator. Unknown historical policies are never
 * assumed to match today's settings; no stored record is changed. */
export function buildResultComparison(current: ComparisonSample, previous: ComparisonSample[]) {
  const keys = ["overallScore", "fillerCount", "wordCount", "estimatedSpeechRate"] as const;
  const ready = (sample: ComparisonSample) => ["COMPLETED", "PARTIAL"].includes(sample.summary.analysisStatus);
  return Object.fromEntries(keys.map(key => {
    const samples = previous.filter(sample => {
      if (!ready(current) || !ready(sample) || current.values[key] === null || sample.values[key] === null) return false;
      const diagnostics = compareInterviewDiagnostics(current.record, sample.record);
      const stages: Record<string, string> = diagnostics.configurationByStage;
      if (key === "overallScore") {
        if (current.summary.state !== "ready" || sample.summary.state !== "ready") return false;
        const included = current.summary.domains.filter(domain => domain.state === "included");
        if (!current.summary.domains.every((domain, i) => domain.state === sample.summary.domains[i]?.state && domain.appliedWeight === sample.summary.domains[i]?.appliedWeight)) return false;
        return stages.aggregation === "SAME" && included.every(domain => stages[domain.key] === "SAME");
      }
      if (stages.stt !== "SAME") return false;
      if (key === "wordCount") return true;
      if (stages.voice !== "SAME") return false;
      const analysis = object(current.record.analysis), other = object(sample.record.analysis);
      if (key === "fillerCount") {
        const left = object(analysis.fillerWord), right = object(other.fillerWord);
        return left.source === right.source && left.status === right.status && left.confidence !== "low" && right.confidence !== "low" &&
          ["high", "medium"].includes(String(left.confidence)) && ["high", "medium"].includes(String(right.confidence));
      }
      // Estimated duration cannot establish a change in actual speaking speed.
      return object(analysis.speakingSpeed).durationSource === "segments" && object(other.speakingSpeed).durationSource === "segments";
    });
    const average = samples.length ? samples.reduce((sum, sample) => sum + sample.values[key]!, 0) / samples.length : null;
    return [key, { average, count: samples.length, samples: samples.map(({ id, title, date }) => ({ id, title, date })), delta: average !== null && current.values[key] !== null ? current.values[key]! - average : null }];
  })) as Record<keyof ComparisonValues, { average: number | null; count: number; samples: Array<{ id: string; title: string; date: string }>; delta: number | null }>;
}
