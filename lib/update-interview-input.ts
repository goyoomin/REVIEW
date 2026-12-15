import Transcript from "@/models/Transcript";
import { analyzeFillerWords } from "@/lib/filler-words";
import { analyzeSpeakingSpeed } from "@/lib/speaking-speed";
import { normalizeQuestionAnswerPairs } from "@/lib/question-answer-association";

type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
export function revisionFilter(revision: number) {
  return revision > 0 ? { analysisRevision: revision } : { $or: [{ analysisRevision: 0 }, { analysisRevision: { $exists: false } }] };
}

/** Changes to analysis inputs cancel the old lease and invalidate dependent outputs in one write. */
export function invalidatedInputFields(record: RecordValue, patch: RecordValue) {
  const fields: RecordValue = {
    ...patch, feedback: null, resultAnalysis: null, feedbackStartedAt: null,
    analysisStatus: "PENDING", analyzedAt: null, analysisVersion: 0,
    error: { step: "", message: "" },
    analysisProvenance: { ...object(record.analysisProvenance), feedback: null, content: null, aggregation: null },
  };
  if (typeof patch.normalizedTranscript === "string") {
    const analysis = object(record.analysis), speed = object(analysis.speakingSpeed);
    const duration = Number(speed.speechDurationSeconds);
    const measured = speed.durationSource === "segments" && Number.isFinite(duration) && duration > 0;
    const speakingSpeed = analyzeSpeakingSpeed(patch.normalizedTranscript, measured ? [{ start: 0, end: duration }] : []);
    fields.analysis = { ...analysis, fillerWord: analyzeFillerWords(patch.normalizedTranscript), speakingSpeed };
    fields.analysisProvenance = {
      ...object(fields.analysisProvenance), association: { status: "MANUAL_EDIT", executionObserved: false },
      voice: { ...object(object(record.analysisProvenance).voice), status: "COMPLETED", inputSource: "edited_transcript", completedAt: new Date().toISOString(), durationSource: speakingSpeed.durationSource },
    };
    fields.analysisTranscript = patch.normalizedTranscript;
    // An edited aggregate transcript cannot safely retain old per-answer text/timing associations.
    const pairs = normalizeQuestionAnswerPairs(record.qaPairs);
    fields.qaPairs = pairs.map(pair => ({ ...pair, answerText: pairs.length === 1 ? patch.normalizedTranscript : "", followUps: [], associationStatus: pairs.length === 1 ? "single_question" : "insufficient_timing" }));
  }
  return fields;
}

export async function updateInterviewInput(id: string, ownerFilter: RecordValue, patch: RecordValue) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await Transcript.findOne({ _id: id, ...ownerFilter }).lean();
    if (!snapshot) return { status: "missing" as const };
    const revision = Number(snapshot.analysisRevision ?? 0);
    const changed = Object.entries(patch).some(([key, value]) => JSON.stringify(snapshot[key] ?? null) !== JSON.stringify(value));
    if (!changed) return { status: "saved" as const, record: snapshot };
    const record = await Transcript.findOneAndUpdate(
      { _id: id, ...ownerFilter, ...revisionFilter(revision) },
      { $set: invalidatedInputFields(snapshot, patch), $inc: { analysisRevision: 1 } },
      { new: true, lean: true },
    );
    if (record) return { status: "saved" as const, record };
  }
  return { status: "conflict" as const };
}
