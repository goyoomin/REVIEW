import type { MediaKind } from "@/lib/config/media";

export type NonverbalStageStatus =
  | "PENDING"
  | "PROCESSING"
  | "COMPLETED"
  | "SKIPPED"
  | "FAILED";

export type FeedbackStageStatus =
  | "PENDING"
  | "PROCESSING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED";

export type UploadAnalysisAction =
  | "WAIT_FOR_RECORD"
  | "WAIT_FOR_MEDIA"
  | "RUN_NONVERBAL"
  | "RUN_FEEDBACK"
  | "COMPLETE";

const NONVERBAL_STATUSES = new Set<NonverbalStageStatus>([
  "PENDING",
  "PROCESSING",
  "COMPLETED",
  "SKIPPED",
  "FAILED",
]);

const FEEDBACK_STATUSES = new Set<FeedbackStageStatus>([
  "PENDING",
  "PROCESSING",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
]);

export function normalizeNonverbalStageStatus(
  value: unknown,
  options: { mediaKind: MediaKind; hasStoredResult: boolean }
): NonverbalStageStatus {
  if (options.hasStoredResult) return "COMPLETED";
  if (typeof value === "string" && NONVERBAL_STATUSES.has(value as NonverbalStageStatus)) {
    return value as NonverbalStageStatus;
  }
  return options.mediaKind === "audio" ? "SKIPPED" : "PENDING";
}

export function normalizeFeedbackStageStatus(value: unknown, narrativeReady?: boolean): FeedbackStageStatus {
  const status = typeof value === "string" && FEEDBACK_STATUSES.has(value as FeedbackStageStatus)
    ? (value as FeedbackStageStatus)
    : "PENDING";
  return narrativeReady === false && isFeedbackComplete(status) ? "PENDING" : status;
}

export function isFeedbackComplete(status: FeedbackStageStatus) {
  return status === "COMPLETED" || status === "PARTIAL";
}

export function getUploadAnalysisAction({
  hasRecord,
  transcriptReady,
  mediaReady,
  mediaKind,
  nonverbalStatus,
  feedbackStatus,
}: {
  hasRecord: boolean;
  transcriptReady: boolean;
  mediaReady: boolean;
  mediaKind: MediaKind;
  nonverbalStatus: NonverbalStageStatus;
  feedbackStatus: FeedbackStageStatus;
}): UploadAnalysisAction {
  if (!hasRecord || !transcriptReady) return "WAIT_FOR_RECORD";
  if (isFeedbackComplete(feedbackStatus)) return "COMPLETE";
  if (!mediaReady || mediaKind === "unsupported") return "WAIT_FOR_MEDIA";

  if (
    mediaKind === "video" &&
    (nonverbalStatus === "PENDING" || nonverbalStatus === "PROCESSING")
  ) {
    return "RUN_NONVERBAL";
  }

  return "RUN_FEEDBACK";
}
