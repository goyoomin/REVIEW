export function splitUploadTranscript(transcript: string) {
  return transcript.trim().split(/(?<=[.!?。！？])\s+|\n+/).map(part => part.trim()).filter(Boolean);
}

export function validateAnswerRanges(value: unknown, unitCount: number) {
  if (!Array.isArray(value) || value.length === 0 || value.length > unitCount) return null;
  const ranges: Array<{ start: number; end: number }> = [];
  let nextStart = 0;
  for (const item of value) {
    const { start, end } = item ?? {};
    if (start !== nextStart || !Number.isInteger(end) || end <= start || end > unitCount) return null;
    ranges.push({ start, end });
    nextStart = end;
  }
  return nextStart === unitCount ? ranges : null;
}

export function validateMatchedAnswerRanges(value: unknown, unitCount: number, questionCount: number) {
  if (!Array.isArray(value)) return null;
  const ranges = validateAnswerRanges(value, unitCount);
  if (!ranges) return null;
  const matches = value.map(item => item.questionIndex);
  if (!matches.every(index => Number.isInteger(index) && index >= -1 && index < questionCount)) return null;
  return ranges.map((range, index) => ({ ...range, questionIndex: matches[index] as number }));
}
