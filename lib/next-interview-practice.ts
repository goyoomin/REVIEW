import type { AnalysisStatus, NormalizedCompetencyScores } from "./interview-result-normalizer";

export const PRACTICE_GUIDES = [
  { key: "relevance", label: "질문 적합도", goal: "질문의 핵심 의도 파악", actions: ["질문의 핵심 요구를 한 문장으로 정리해 보세요.", "정리한 요구에 대한 결론부터 답해 보세요."] },
  { key: "structure", label: "답변 구조", goal: "답변 흐름 정리", actions: ["결론 → 경험·근거 → 결과 순서로 답변해 보세요.", "각 부분을 한 문장씩 먼저 적어 보세요."] },
  { key: "specificity", label: "구체성", goal: "답변에 실제 경험 포함", actions: ["본인이 수행한 행동과 사용한 기술을 포함해 보세요.", "그 행동으로 얻은 결과를 구체적으로 설명해 보세요."] },
  { key: "delivery", label: "핵심 전달력", goal: "핵심 메시지 강조", actions: ["가장 중요한 내용을 첫 문장에 배치해 보세요.", "같은 의미의 반복 표현을 줄여 보세요."] },
  { key: "fluency", label: "유창성", goal: "끊김 없는 전달", actions: ["한 문장 단위로 생각을 정리하며 답해 보세요.", "녹음한 답변을 들으며 불필요한 필러를 확인해 보세요."] },
  { key: "speakingPace", label: "말하기 속도", goal: "이해하기 좋은 속도", actions: ["문장 사이에 자연스러운 쉼을 두어 보세요.", "녹음을 들으며 내용이 잘 전달되는 속도로 조절해 보세요."] },
] as const;

type Key = typeof PRACTICE_GUIDES[number]["key"];
export type PracticeTask = { key: Key; label: string; score: number; goal: string; actions: readonly string[]; evidence: string | null; evidenceSource: string | null };
export type NextPracticePlan = { status: AnalysisStatus; message: string; tasks: PracticeTask[] };
const CHECK_QUESTIONS: Record<Key, string> = {
  relevance: "질문에서 요구한 내용에 직접 답했나요?",
  structure: "결론과 근거를 구분해 전달했나요?",
  specificity: "본인이 실제 수행한 행동이나 결과를 포함했나요?",
  delivery: "가장 중요한 메시지가 분명했나요?",
  fluency: "불필요한 필러나 긴 끊김을 확인했나요?",
  speakingPace: "녹음된 답변을 다시 들었을 때 속도가 이해하기 적절했나요?",
};
export function practiceChecklist(plan: NextPracticePlan) {
  return plan.tasks.map(task => ({ key: task.key, label: task.label, question: CHECK_QUESTIONS[task.key] }));
}
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const validScore = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map(item => item.trim()) : [];
const positive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;

/** Read-only selection: display scores alone are insufficient because the existing
 * normalizer can calculate missing scores. Require a valid persisted source too.
 * Legacy ambiguous zero stays excluded under the existing display policy.
 */
export function buildNextPracticePlan(
  record: Record<string, unknown>,
  display: { analysisStatus: AnalysisStatus; competencyScores: NormalizedCompetencyScores },
): NextPracticePlan {
  const status = display.analysisStatus;
  const empty = (message: string): NextPracticePlan => ({ status, message, tasks: [] });
  if (status === "PROCESSING") return empty("면접을 분석하고 있어요. 분석이 완료되면 연습 계획을 확인할 수 있습니다.");
  if (status === "FAILED") return empty("분석을 완료하지 못해 연습 계획을 만들 수 없어요. 현재 분석 상태를 확인해 주세요.");
  if (status === "PENDING") return empty("아직 추천할 수 있는 역량 분석 결과가 없어요. 분석이 완료되면 연습 계획을 확인할 수 있습니다.");

  const result = object(record.resultAnalysis), feedback = object(record.feedback);
  const canonical = object(result.competencyScores);
  // Match the page's preference for canonical scores without filling its gaps
  // from an older feedback snapshot. Invalid canonical values are never ranked.
  const hasCanonical = Object.values(canonical).some(value => value !== null && value !== undefined);
  const source = hasCanonical ? canonical : object(feedback.metricScores);
  const analysis = object(record.analysis), speed = object(analysis.speakingSpeed), silence = object(analysis.silenceAnalysis);
  const hasSpeed = [speed.spm, speed.wpm, speed.speechDurationSeconds].some(positive);
  const silenceStats = object(silence.silenceStats), silenceTime = object(analysis.silenceTime);
  const hasSilence = positive(silenceStats.totalSilenceTime) || positive(silenceStats.silenceRatio) || positive(silenceTime.totalSeconds) ||
    (Array.isArray(silence.silenceSections) && silence.silenceSections.length > 0);
  const provenance = object(record.analysisProvenance);
  const evidenceCandidates: Array<{ text: string; source: string }> = [
    ...strings(result.improvements).map(text => ({ text, source: "저장된 보완 피드백" })),
    ...strings(feedback.improvements).map(text => ({ text, source: "저장된 보완 피드백" })),
  ];
  // Only explicit metric labels establish a relation; generic question feedback
  // is deliberately not assigned to the lowest-scoring metric.
  if (Array.isArray(result.questionResults)) result.questionResults.forEach((value, index) => {
    const question = object(value);
    for (const text of strings(question.improvements)) evidenceCandidates.push({ text, source: `질문 ${typeof question.questionIndex === "number" && Number.isInteger(question.questionIndex) && question.questionIndex >= 0 ? question.questionIndex + 1 : index + 1}의 저장된 보완 피드백` });
  });
  const usedEvidence = new Set<string>();
  const ranked = PRACTICE_GUIDES.flatMap((guide, index) => {
    const raw = guide.key === "delivery" ? source.delivery ?? source.keyDelivery : source[guide.key];
    const value = display.competencyScores[guide.key];
    if (!validScore(raw) || !validScore(value) || (!hasCanonical && raw === 0)) return [];
    const stage = object(provenance[guide.key === "fluency" || guide.key === "speakingPace" ? "voice" : "content"]);
    if (["FAILED", "PENDING", "PROCESSING", "UNAVAILABLE"].includes(String(stage.status))) return [];
    if (guide.key === "speakingPace" && !hasSpeed) return [];
    if (guide.key === "fluency" && !hasSpeed && !hasSilence) return [];
    return [{ guide, index, score: value }];
  }).sort((a, b) => a.score - b.score || a.index - b.index).slice(0, 2);
  const tasks = ranked.map(({ guide, score }): PracticeTask => {
    const labelPattern = new RegExp(`^(?:\\[${guide.label}\\]|${guide.label}\\s*[:：])\\s*(.+)$`, "s");
    const candidate = evidenceCandidates.find(item => labelPattern.test(item.text) && !usedEvidence.has(item.text.replace(/\s+/g, " ")));
    if (candidate) usedEvidence.add(candidate.text.replace(/\s+/g, " "));
    return { key: guide.key, label: guide.label, score, goal: guide.goal, actions: guide.actions, evidence: candidate?.text ?? null, evidenceSource: candidate?.source ?? null };
  });
  return { status, tasks, message: tasks.length ? status === "PARTIAL" ? "부분 완료된 분석에서 확인할 수 있는 저장 점수만 사용했어요." : "저장된 역량 점수 중 낮은 항목부터 선정했어요. 연습 방법은 정적인 참고 가이드입니다."
    : "아직 추천할 수 있는 저장된 역량 분석 결과가 없어요. 기존 상세 분석과 연습 안내를 참고해 주세요." };
}
