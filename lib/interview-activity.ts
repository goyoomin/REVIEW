import { getStoredInterviewOverallScore } from "@/lib/interview-result-normalizer";

/** Read saved scores only; never generate a score while displaying activity. */
export function activityScore(record: {
  resultAnalysis?: unknown;
  feedback?: unknown;
  analysisStatus?: unknown;
}) {
  if (record.analysisStatus === "PENDING") return null;
  return getStoredInterviewOverallScore(record.resultAnalysis, record.feedback, record.analysisStatus);
}
