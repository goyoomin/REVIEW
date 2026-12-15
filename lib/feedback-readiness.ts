function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function hasText(value: unknown) {
  return typeof value === "string" && Boolean(value.trim());
}
function hasItems(value: unknown) {
  return Array.isArray(value) && value.some(hasText);
}

/** Scores and their generated one-line summary do not prove narrative generation finished.
 * Strengths may legitimately be empty when the answer consists only of hesitation.
 */
export function hasNarrativeFeedback(feedback: unknown, result?: unknown) {
  const source = object(feedback), canonical = object(result);
  return (hasText(source.summary) || hasText(canonical.summary)) &&
    (hasItems(source.improvements) || hasText(source.improvement) || hasItems(canonical.improvements)) &&
    (hasItems(source.nextPracticeTips) || hasItems(canonical.nextActions));
}
