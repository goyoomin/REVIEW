/** Remove only unfinished reference markers; keep actual quotations and reasoning. */
export function cleanFeedbackEvidence(value: string) {
  const marker = String.raw`\[(?:내|실제)\s*답변\s*참조\]`;
  return value
    .replace(new RegExp(String.raw`(?:근거|인용\s*구절|실제\s*답변)\s*[:：]\s*${marker}[.!?。]?`, "gu"), "")
    .replace(new RegExp(String.raw`^\s*${marker}\s*[.!?。]?\s*$`, "u"), "")
    .replace(new RegExp(marker, "gu"), "답변")
    .replace(/[ \t]+\n/gu, "\n").trim();
}
