import { buildDerivedInterviewAnalysis, INTERVIEW_SCORE_WEIGHTS, MIN_NONVERBAL_CONFIDENCE, type FeedbackGenerationInput } from "@/lib/feedback";
import { scoringProvenance } from "@/lib/analysis/provenance";
import {
  buildNormalizedInterviewResult,
  createStoredInterviewResult,
  INTERVIEW_ANALYSIS_VERSION,
} from "@/lib/interview-result-normalizer";
import { getRecordMediaKind, type StoredMediaMetadata } from "@/lib/config/media";
import { resolveMediaAnalysisStatus } from "@/lib/interview-analysis-state";

type RecordLike = StoredMediaMetadata & {
  fileName?: unknown;
  fileUrl?: unknown;
  transcriptText?: unknown;
  rawTranscript?: unknown;
  normalizedTranscript?: unknown;
  analysisTranscript?: unknown;
  editedText?: unknown;
  question?: unknown;
  qaPairs?: unknown;
  profileSnapshot?: unknown;
  analysis?: unknown;
  feedback?: unknown;
  resultAnalysis?: unknown;
  analyzedAt?: unknown;
  analysisStatus?: unknown;
};

function toObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function getTranscript(record: RecordLike) {
  return (
    text(record.normalizedTranscript) ||
    text(record.editedText) ||
    text(record.analysisTranscript) ||
    text(record.rawTranscript) ||
    text(record.transcriptText)
  );
}

export function getCanonicalAnalysisStatus(
  input: FeedbackGenerationInput,
  record: StoredMediaMetadata & { analysisStatus?: unknown }
) {
  const derived = buildDerivedInterviewAnalysis(input);
  const hasContent = derived.scoreBreakdown.contentScore !== null;
  const hasVoice = derived.scoreBreakdown.voiceScore !== null;
  const hasNonverbal = derived.scoreBreakdown.nonverbalScore !== null;
  const requiresNonverbal = getRecordMediaKind(record) === "video";
  const requiredComplete = requiresNonverbal
    ? hasContent && hasVoice && hasNonverbal
    : hasContent && hasVoice;

  return {
    derived,
    analysisStatus: resolveMediaAnalysisStatus(
      requiredComplete ? "COMPLETED" : derived.overallScore !== null ? "PARTIAL" : record.analysisStatus === "FAILED" ? "FAILED" : "PENDING",
      record, hasNonverbal, derived.overallScore !== null,
    ),
  } as const;
}

export function recomputeStoredInterviewResult(record: RecordLike, feedback = record.feedback) {
  const analysis = toObject(record.analysis);
  const input: FeedbackGenerationInput = {
    transcript: getTranscript(record),
    question: text(record.question),
    qaPairs: Array.isArray(record.qaPairs) ? record.qaPairs : [],
    speakingSpeed: analysis.speakingSpeed,
    silenceAnalysis: analysis.silenceAnalysis,
    silenceTime: analysis.silenceTime,
    fillerWord: analysis.fillerWord,
    nonverbal: analysis.nonverbal,
    profileSnapshot: record.profileSnapshot,
  };
  const canonical = getCanonicalAnalysisStatus(input, record);
  const existing = toObject(record.resultAnalysis);
  const questionEntries = Array.isArray(record.qaPairs)
    ? record.qaPairs.map((value, index) => {
        const pair = toObject(value);
        return {
          questionId: pair.questionId,
          questionIndex: pair.questionIndex ?? index,
          questionText: pair.questionText,
          transcript: pair.answerText,
        };
      })
    : [];
  const normalized = buildNormalizedInterviewResult({
    storedResult: { ...existing, overallScore: canonical.derived.overallScore },
    storedFeedback: feedback,
    analysisStatus: canonical.analysisStatus,
    analysisVersion: INTERVIEW_ANALYSIS_VERSION,
    analyzedAt: new Date(),
    input,
    questionEntries,
  });

  return {
    analysisStatus: canonical.analysisStatus,
    // Publication status must not erase the computed score while another stage runs.
    resultAnalysis: { ...createStoredInterviewResult(normalized), overallScore: canonical.derived.overallScore },
    scoreBreakdown: canonical.derived.scoreBreakdown,
    provenance: scoringProvenance(canonical.derived.scoreBreakdown, INTERVIEW_SCORE_WEIGHTS, MIN_NONVERBAL_CONFIDENCE),
  };
}
