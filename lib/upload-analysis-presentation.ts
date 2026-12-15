/** Presentation only. Never derives scores or generates feedback. */
export type UploadFeedback = {
  generationSource?: "openai" | "rules";
  generationMessage?: string;
  summary: string;
  strengths: string[];
  improvements: string[];
  nextActions: string[];
  example?: string;
};
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const strings = (value: unknown) => Array.isArray(value) ? [...new Set(value.map(text).filter(Boolean))] : [];
export const measuredNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
export function normalizeUploadFeedback(feedback: unknown, result?: unknown): UploadFeedback | null {
  const source = object(feedback), canonical = object(result);
  const summary = text(canonical.summary) || text(source.summary);
  const strengths = strings(canonical.strengths).length ? strings(canonical.strengths) : strings([...(Array.isArray(source.strengths) ? source.strengths : []), source.strength]);
  const improvements = strings(canonical.improvements).length ? strings(canonical.improvements) : strings([...(Array.isArray(source.improvements) ? source.improvements : []), source.improvement]);
  const nextActions = strings(canonical.nextActions).length ? strings(canonical.nextActions) : strings(source.nextPracticeTips);
  const example = text(source.example);
  if (!summary && !strengths.length && !improvements.length && !nextActions.length && !example) return null;
  return { summary, strengths, improvements, nextActions, example, generationSource: source.generationSource === "openai" || source.generationSource === "rules" ? source.generationSource : undefined, generationMessage: text(source.generationMessage) };
}

export function uploadPipelineHeadline(stages: Array<{ state: string }>) {
  if (stages.some(({ state }) => state.includes("실패"))) return "일부 분석 실패 · 다시 시도해 주세요";
  if (stages.some(({ state }) => state === "분석 중" || state === "생성 중")) return "면접 분석 진행 중";
  if (stages.some(({ state }) => state === "부분 완료")) return "분석 부분 완료";
  if (stages.every(({ state }) => state === "완료" || state.includes("건너뜀"))) return "모든 분석 완료";
  return "분석 준비 중";
}
