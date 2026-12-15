import { revisionFilter } from "./update-interview-input";

/** $ifNull keeps Mongoose from treating a legacy qaPairs snapshot as a new
 * subdocument array and inserting defaults/generated IDs into the CAS filter.
 * $literal also ensures stored data is never interpreted as an expression. */
export function recommendationSnapshotConditions(record: Record<string, unknown>) {
  return [revisionFilter(Number(record.analysisRevision ?? 0)), ...[
    "qaPairs", "question", "rawTranscript", "normalizedTranscript", "transcriptText", "transcript", "editedText", "analysisTranscript", "feedback", "resultAnalysis", "analysis",
    "analysisStatus", "analysisVersion", "analyzedAt", "nonverbalAttemptId", "nonverbalStatus", "feedbackStartedAt", "analysisProvenance",
  ].map(key => record[key] === undefined ? { [key]: { $exists: false } } : {
    $expr: { $eq: [{ $ifNull: [`$${key}`, null] }, { $literal: record[key] }] },
  })];
}
