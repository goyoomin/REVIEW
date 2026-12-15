import { PROFILE_CONCERN_LABELS } from "./profile-labels";

export const CONCERN_PRACTICE = {
  structure: { direction: "답변의 결론과 근거, 사례가 자연스럽게 연결되는지 확인해 보세요.", linkLabel: "답변 구조 분석 보기" },
  speed: { direction: "말하기 속도를 확인하고 적절한 속도로 전달하는 연습을 해보세요.", linkLabel: "말하기 속도 분석 보기" },
  filler: { direction: "자주 사용하는 추임새를 확인하고 불필요한 반복을 줄여보세요.", linkLabel: "필러워드 분석 보기" },
  confidence: { direction: "말하기 전달 방식과 비언어적 표현에 대한 피드백을 확인해 보세요.", linkLabel: "전달 방식 관련 분석 보기" },
  content: { direction: "답변에 구체적인 경험과 근거가 충분히 포함되어 있는지 확인해 보세요.", linkLabel: "답변 내용 분석 보기" },
} as const;

export type PracticeConcern = keyof typeof CONCERN_PRACTICE;
type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue => value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
const score = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const positive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;

export function savedPracticeConcerns(values: readonly string[]) {
  return [...new Set(values)].filter((value): value is PracticeConcern => Object.hasOwn(CONCERN_PRACTICE, value))
    .map(code => ({ code, label: PROFILE_CONCERN_LABELS[code], ...CONCERN_PRACTICE[code] }));
}

// Presence checks only: never compute scores, derive feedback or modify records.
function target(record: RecordValue, concern: PracticeConcern): string | null {
  const analysis = object(record.analysis);
  const feedback = object(record.feedback);
  const result = object(record.resultAnalysis);
  const metrics = object(result.competencyScores);
  const legacyMetrics = object(feedback.metricScores);
  const speed = positive(object(analysis.speakingSpeed).spm);
  if (concern === "speed") return speed ? "?tab=speech" : null;
  if (concern === "filler") {
    const status = object(analysis.fillerWord).status;
    return status === "analyzed" || status === "text_only" ? "?tab=speech" : null;
  }
  if (concern === "confidence") {
    const nonverbal = object(analysis.nonverbal);
    if ([nonverbal.overallScore, nonverbal.sampledFrames, nonverbal.processedFrames, nonverbal.analyzedFrames].some(positive)) {
      return "?tab=summary#overview-nonverbal";
    }
    // Speech metrics are practice references, never a measurement of confidence.
    return speed ? "?tab=speech" : null;
  }
  const key = concern === "structure" ? "structure" : "specificity";
  if (score(metrics[key]) || score(legacyMetrics[key])) return "?tab=summary#overview-competencies";
  if (concern === "content") {
    const questions = Array.isArray(result.questionResults) ? result.questionResults : [];
    const legacyQuestions = Array.isArray(feedback.questionFeedbacks) ? feedback.questionFeedbacks : [];
    const index = questions.findIndex(value => {
      const question = object(value);
      return [question.strengths, question.improvements].some(items => Array.isArray(items) && items.some(item => typeof item === "string" && item.trim()));
    });
    if (index >= 0) return "?tab=questions";
    const legacyIndex = legacyQuestions.findIndex(value => [object(value).feedback, object(value).improvement].some(item => typeof item === "string" && item.trim()));
    if (legacyIndex >= 0) return "?tab=questions";
  }
  return null;
}

export function analyzedPracticeRecords(values: readonly unknown[]) {
  return values.map(object).filter(record => {
    if (typeof record._id !== "string" || !/^[a-f\d]{24}$/i.test(record._id)) return false;
    const status = String(record.analysisStatus ?? "").toUpperCase();
    if (status && status !== "COMPLETED" && status !== "PARTIAL") return false;
    return Object.keys(CONCERN_PRACTICE).some(concern => target(record, concern as PracticeConcern) !== null)
      || score(object(record.resultAnalysis).overallScore) || score(object(record.feedback).score)
      || score(object(object(record.feedback).scoreBreakdown).overallScore)
      || [object(record.resultAnalysis).summary, object(record.feedback).summary].some(value => typeof value === "string" && value.trim());
  }).sort((a, b) => (Date.parse(String(b.createdAt)) || 0) - (Date.parse(String(a.createdAt)) || 0));
}

// Input is the existing authenticated, owner-filtered /api/records response.
export function concernResultLink(records: readonly unknown[], concern: PracticeConcern) {
  for (const record of analyzedPracticeRecords(records)) {
    const suffix = target(record, concern);
    if (suffix) return `/interview-results/${encodeURIComponent(String(record._id))}${suffix}`;
  }
  return null;
}
