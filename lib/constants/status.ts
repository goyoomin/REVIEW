export const ANONYMOUS_RECORD_USER_ID = "anonymous";

export const TRANSCRIPT_STATUS = {
  uploaded: "uploaded",
  processing: "processing",
  completed: "completed",
  failed: "failed",
} as const;

export const TRANSCRIPT_ERROR_STEPS = {
  stt: "stt",
  gpt: "gpt",
} as const;
