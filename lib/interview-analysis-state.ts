import { getRecordMediaKind, type StoredMediaMetadata } from "@/lib/config/media";
import type { AnalysisStatus } from "@/lib/interview-result-normalizer";

/** Interpret stages without changing stored scores or migrating historical records. */
export function resolveMediaAnalysisStatus(
  status: AnalysisStatus,
  media: StoredMediaMetadata | undefined,
  hasNonverbalScore: boolean,
  hasAnyScore: boolean,
): AnalysisStatus {
  if (!media || status === "FAILED" || status === "PROCESSING") return status;
  const kind = getRecordMediaKind(media);
  // An older retained measurement cannot complete a newly claimed attempt.
  if (media.nonverbalAttemptId && media.nonverbalStatus === "PROCESSING" && kind !== "audio") return "PROCESSING";
  const attemptedVideo = ["PENDING", "PROCESSING", "FAILED"].includes(String(media.nonverbalStatus));
  if (kind === "audio" || (kind === "unsupported" && !attemptedVideo) || hasNonverbalScore) return status;
  if (media.nonverbalStatus === "PENDING" || media.nonverbalStatus === "PROCESSING") return "PROCESSING";
  // Do not publish pending content/voice analyses just because an old total exists.
  if (status === "PENDING") return status;
  return hasAnyScore ? "PARTIAL" : "PENDING";
}
