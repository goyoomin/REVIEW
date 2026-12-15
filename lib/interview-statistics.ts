import { activityScore } from "./interview-activity";

/** All owned transcript documents, one stored valid score per document.
 * Batch grouping affects archive rows only, never the all-record average.
 */
export function summarizeInterviewStatistics(records: Parameters<typeof activityScore>[0][]) {
  const scores = records.map(activityScore).filter((score): score is number => score !== null);
  return {
    totalCount: records.length,
    measuredCount: scores.length,
    excludedCount: records.length - scores.length,
    avgScore: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
  };
}
