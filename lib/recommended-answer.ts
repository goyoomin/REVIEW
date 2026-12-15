/** Browser-safe saved result contract. Evidence is optional for older records. */
export type RecommendedAnswer = {
  recommendedAnswer: string;
  improvements: Array<{ title: string; reason: string; beforeQuote?: string; afterQuote?: string }>;
  missingDetails: string[];
};
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const normalized = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();

export function readRecommendedAnswer(value: unknown): RecommendedAnswer | null {
  const v = object(value), recommendedAnswer = text(v.recommendedAnswer);
  if (!recommendedAnswer || recommendedAnswer.length > 5_000 || !Array.isArray(v.improvements) || v.improvements.length > 4 || !Array.isArray(v.missingDetails) || v.missingDetails.length > 6) return null;
  const improvements = v.improvements.map(raw => {
    const item = object(raw), beforeQuote = text(item.beforeQuote), afterQuote = text(item.afterQuote);
    return { title: text(item.title), reason: text(item.reason), ...(beforeQuote && afterQuote && beforeQuote.length <= 1_000 && afterQuote.length <= 1_000 ? { beforeQuote, afterQuote } : {}) };
  });
  const missingDetails = v.missingDetails.map(text);
  if (improvements.some(item => !item.title || item.title.length > 100 || !item.reason || item.reason.length > 400) || missingDetails.some(item => !item || item.length > 300)) return null;
  return { recommendedAnswer, improvements, missingDetails };
}

/** Evidence spans must be present and actually different. Semantic checking is server-side. */
export function hasChangedEvidence(item: RecommendedAnswer["improvements"][number], answer: string, recommended: string) {
  const before = normalized(item.beforeQuote || ""), after = normalized(item.afterQuote || "");
  return Boolean(before && after && before !== after && normalized(answer).includes(before) && normalized(recommended).includes(after));
}

export function recommendationPresentation(result: RecommendedAnswer, answer: string) {
  return {
    improvements: result.improvements.filter(item => hasChangedEvidence(item, answer, result.recommendedAnswer)),
    // Use explicit stored labels only; never guess a question type or missing skill.
    guides: [...new Set(result.missingDetails)].map(value => {
      const match = /^([^:\n：]{2,35})[:：][ \t]+([^\s][\s\S]*)$/u.exec(value);
      return match ? { title: match[1].trim(), action: match[2].trim() } : { title: "", action: value };
    }),
  };
}
