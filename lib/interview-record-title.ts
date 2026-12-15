export function getInterviewRecordTitle(fileName: string | null | undefined) {
  const title = fileName?.trim() ?? "";
  if (/^live-interview-\d+\.webm$/i.test(title)) return "실시간 면접 기록";
  return title || "제목 없는 면접 기록";
}
