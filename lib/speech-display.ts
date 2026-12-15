/** Saved ranges can already carry a unit. Preserve that unit, including legacy WPM. */
export function formatSpeechRange(value: unknown, defaultUnit: "SPM" | "WPM" = "SPM") {
  if (typeof value !== "string" || !value.trim()) return "";
  const range = value.trim();
  const match = range.match(/\b(SPM|WPM)\b/i);
  const unit = match ? match[1].toUpperCase() : /단어\s*\/\s*분/u.test(range) ? "WPM" : defaultUnit;
  const numeric = range.replace(/\b(?:SPM|WPM)\b/gi, "").replace(/단어\s*\/\s*분/gu, "").trim();
  return numeric ? `${numeric} ${unit}` : "";
}
