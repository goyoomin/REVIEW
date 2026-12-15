type PlainRecord = Record<string, unknown>;
import { readAnalysisDiagnostics } from "@/lib/analysis/provenance";

type SerializeRecordOptions = {
  includeMediaUrl?: boolean;
  includeDiagnostics?: boolean;
};

function toPlainRecord(value: unknown): PlainRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }

  if ("toObject" in value && typeof value.toObject === "function") {
    const plain = value.toObject();
    return typeof plain === "object" && plain !== null && !Array.isArray(plain)
      ? (plain as PlainRecord)
      : {};
  }

  return value as PlainRecord;
}

function getString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function getDateString(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
}

function getObject(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value
    : {};
}

function getArray(value: unknown) {
  return Array.isArray(value) ? value : [];
}

function getRecordMediaUrl(id: string, record: PlainRecord) {
  if (!id) return "";

  const hasStoredMedia = Boolean(
    getString(record.blobPathname).trim() || getString(record.fileUrl).trim()
  );

  return hasStoredMedia ? `/api/records/${encodeURIComponent(id)}/media` : "";
}

export function serializeTranscriptRecord(
  value: unknown,
  options: SerializeRecordOptions = {}
) {
  const record = toPlainRecord(value);
  const id = String(record._id ?? record.id ?? "");
  const mediaUrl = options.includeMediaUrl ? getRecordMediaUrl(id, record) : "";

  return {
    _id: id,
    id,
    ...(options.includeDiagnostics ? { diagnostics: readAnalysisDiagnostics(record) } : {}),
    fileName: getString(record.fileName),
    ...(options.includeMediaUrl ? { fileUrl: mediaUrl, mediaUrl } : {}),
    question: getString(record.question),
    batchId: getString(record.batchId),
    transcriptText: getString(record.transcriptText),
    rawTranscript: getString(record.rawTranscript),
    normalizedTranscript: getString(record.normalizedTranscript),
    analysisTranscript: getString(record.analysisTranscript),
    editedText: getString(record.editedText),
    transcriptSegments: getArray(record.transcriptSegments),
    qaPairs: getArray(record.qaPairs),
    profileSnapshot: getObject(record.profileSnapshot),
    analysis: getObject(record.analysis),
    feedback: getObject(record.feedback),
    resultAnalysis: getObject(record.resultAnalysis),
    analysisStatus: getString(record.analysisStatus),
    nonverbalStatus: getString(record.nonverbalStatus),
    nonverbalError: getString(record.nonverbalError),
    nonverbalUpdatedAt: getDateString(record.nonverbalUpdatedAt),
    analyzedAt: getDateString(record.analyzedAt),
    analysisVersion:
      typeof record.analysisVersion === "number" ? record.analysisVersion : 0,
    status: getString(record.status),
    error: getObject(record.error),
    createdAt: getDateString(record.createdAt),
    updatedAt: getDateString(record.updatedAt),
  };
}
