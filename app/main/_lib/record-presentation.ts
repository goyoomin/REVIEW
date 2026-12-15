import { formatProfileRole } from "@/lib/profile-labels";
import { progressDate, type ProgressRecord } from "./progress";

const LIVE_FILENAME = /^live-interview-\d+\.webm$/i;
const MEDIA_EXTENSION = /\.(webm|mp4|mov|m4v|avi|mp3|wav|m4a|aac|ogg|flac)$/i;

/** Display only. Rename currently stores user titles in fileName; no media identifiers change. */
export function dashboardRecordTitle(record: ProgressRecord) {
  const name = record.fileName?.trim() || "";
  if (name && !MEDIA_EXTENSION.test(name)) return name;
  const role = formatProfileRole(record.profileSnapshot);
  const type = recordInterviewType(record);
  if (role) return `${role} ${type || "면접 기록"}`;
  const date = progressDate(record.createdAt, true);
  return `${type || "면접 기록"}${date === "날짜 정보 없음" ? "" : ` · ${date}`}`;
}

export function recordInterviewType(record: ProgressRecord) {
  if (record.interviewMode === "LIVE" || LIVE_FILENAME.test(record.fileName?.trim() || "")) return "실시간 면접";
  if (record.interviewMode === "UPLOAD") return "업로드 답변 분석";
  // The current records serializer does not expose interviewMode. Do not guess
  // whether an arbitrary/renamed file came from an upload or a live session.
  return "";
}
