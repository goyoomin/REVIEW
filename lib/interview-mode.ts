export const INTERVIEW_MODES = ["LIVE", "UPLOAD"] as const;

export type InterviewMode = (typeof INTERVIEW_MODES)[number];
export type InterviewModeFilter = "all" | "live" | "upload";

export function normalizeInterviewMode(value: unknown): InterviewMode {
  return typeof value === "string" && value.trim().toUpperCase() === "LIVE"
    ? "LIVE"
    : "UPLOAD";
}

export function normalizeInterviewModeFilter(value: unknown): InterviewModeFilter {
  if (value === "live" || value === "upload") return value;
  return "all";
}

export function inferInterviewMode(input: {
  interviewMode?: unknown;
  fileName?: unknown;
}): InterviewMode {
  if (
    typeof input.interviewMode === "string" &&
    INTERVIEW_MODES.includes(input.interviewMode.trim().toUpperCase() as InterviewMode)
  ) {
    return input.interviewMode.trim().toUpperCase() as InterviewMode;
  }

  const fileName = typeof input.fileName === "string" ? input.fileName.trim() : "";
  return /^live-interview-\d+\.webm$/i.test(fileName) ? "LIVE" : "UPLOAD";
}
