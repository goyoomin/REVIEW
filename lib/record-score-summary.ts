import { buildDetailScoreSummary } from "@/lib/detail-score-summary";
import { buildNormalizedInterviewResult } from "@/lib/interview-result-normalizer";
import { toInterviewRecord } from "@/app/interview-results/_lib/record-insights";

/** Same read-only display model as result detail, using one owned transcript snapshot. */
export function buildRecordScoreSummary(record: Record<string, unknown>) {
  const analysis = (record.analysis ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => typeof value === "string" ? value : "";
  const qaPairs = Array.isArray(record.qaPairs) ? record.qaPairs : [];
  const displayRecord = toInterviewRecord(record);
  // Match detail's question selection, including its legacy single-answer fallback.
  const entries = qaPairs.flatMap((value) => {
    const pair = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const index = pair.questionIndex === null || pair.questionIndex === undefined || pair.questionIndex === "" ? NaN : Number(pair.questionIndex);
    const question = text(pair.questionText).trim();
    return Number.isFinite(index) && question ? [{ questionId: text(pair.questionId).trim() || `question-${index + 1}`, questionIndex: index, questionText: question, transcript: text(pair.answerText).trim() }] : [];
  }).sort((a, b) => a.questionIndex - b.questionIndex);
  const questionEntries = entries.length ? entries : [{ questionId: "question-1", questionIndex: 0, questionText: displayRecord.question || "질문 정보 없음", transcript: displayRecord.normalizedTranscript || displayRecord.transcriptText }];
  const normalized = buildNormalizedInterviewResult({
    media: record,
    storedResult: record.resultAnalysis, storedFeedback: record.feedback,
    analysisStatus: record.analysisStatus, analysisVersion: record.analysisVersion,
    analyzedAt: record.analyzedAt, fallbackAnalyzedAt: record.updatedAt || record.createdAt,
    input: {
      transcript: displayRecord.normalizedTranscript || displayRecord.transcriptText,
      question: displayRecord.question, questions: questionEntries.map((entry) => entry.questionText), qaPairs, profileSnapshot: record.profileSnapshot,
      speakingSpeed: analysis.speakingSpeed, silenceAnalysis: analysis.silenceAnalysis,
      silenceTime: analysis.silenceTime, fillerWord: analysis.fillerWord, nonverbal: analysis.nonverbal,
    },
    questionEntries,
  });
  return buildDetailScoreSummary(record, normalized.analysisStatus);
}
