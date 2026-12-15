import { INTERVIEW_SCORE_WEIGHTS, MIN_NONVERBAL_CONFIDENCE } from "@/lib/feedback";
import { recomputeStoredInterviewResult } from "@/lib/interview-result-recompute";
import type { AnalysisStatus } from "@/lib/interview-result-normalizer";
import { resolveMediaAnalysisStatus } from "@/lib/interview-analysis-state";

type DomainKey = keyof typeof INTERVIEW_SCORE_WEIGHTS;
type DomainState = "included" | "missing" | "lowConfidence" | "unverified" | "hidden";
export type DetailScoreSummary = {
  state: "ready" | "unavailable" | "hidden";
  analysisStatus: AnalysisStatus;
  overall: number | null;
  message: string;
  domains: Array<{
    key: DomainKey;
    label: string;
    score: number | null;
    baseWeight: number;
    appliedWeight: number | null;
    state: DomainState;
    reason: string;
  }>;
};

const labels: Record<DomainKey, string> = { content: "내용", voice: "음성", nonverbal: "비언어" };
const keys = Object.keys(INTERVIEW_SCORE_WEIGHTS) as DomainKey[];
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function score(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

/** Read-only: validate the stored total against the same snapshot/calculator used on writes.
 * Never use a saved breakdown (it can predate a nonverbal update), reverse-engineer
 * components, or publish a derived total when no confirmed stored total exists.
 */
export function buildDetailScoreSummary(
  record: Parameters<typeof recomputeStoredInterviewResult>[0] & { nonverbalStatus?: unknown },
  analysisStatus: AnalysisStatus,
): DetailScoreSummary {
  const { scoreBreakdown } = recomputeStoredInterviewResult(record);
  analysisStatus = resolveMediaAnalysisStatus(analysisStatus, record,
    scoreBreakdown.nonverbalScore !== null, scoreBreakdown.overallScore !== null);
  const domains: DetailScoreSummary["domains"] = keys.map((key) => ({
    key, label: labels[key], score: null, baseWeight: INTERVIEW_SCORE_WEIGHTS[key],
    appliedWeight: null, state: "hidden", reason: "분석이 완료되면 확인할 수 있어요.",
  }));
  if (analysisStatus !== "COMPLETED" && analysisStatus !== "PARTIAL") {
    const message = analysisStatus === "PROCESSING" ? "면접 결과를 분석하고 있어요. 완료 후 점수를 공개합니다."
      : analysisStatus === "FAILED" ? "분석에 실패해 점수를 공개할 수 없어요. 분석을 다시 실행해 주세요."
      : "아직 분석 결과가 없어요. 분석이 완료되면 점수를 확인할 수 있습니다.";
    return { state: "hidden", analysisStatus, overall: null, message, domains };
  }

  const values = { content: scoreBreakdown.contentScore, voice: scoreBreakdown.voiceScore, nonverbal: scoreBreakdown.nonverbalScore };
  const nonverbal = object(object(record.analysis).nonverbal);
  const rawNonverbal = score(nonverbal.overallScore);
  const confidence = typeof nonverbal.overallConfidence === "number" ? nonverbal.overallConfidence
    : typeof nonverbal.confidence === "number" ? nonverbal.confidence : 0;
  const excludedDomain = (domain: DetailScoreSummary["domains"][number]): DetailScoreSummary["domains"][number] => {
    if (domain.key === "nonverbal" && rawNonverbal !== null && confidence < MIN_NONVERBAL_CONFIDENCE) {
      return { ...domain, state: "lowConfidence", appliedWeight: 0, reason: "비언어 분석은 측정됐지만 신뢰도 기준에 미치지 못해 제외했어요." };
    }
    const reason = domain.key === "content" ? "답변 내용이 충분하지 않아 내용 점수를 산출하지 못했어요."
      : domain.key === "voice" ? "말하기 속도·침묵 등 음성 분석 정보가 부족해 제외했어요."
      : record.nonverbalStatus === "SKIPPED" ? "영상 분석을 진행하지 않아 비언어 영역을 제외했어요."
      : record.nonverbalStatus === "FAILED" ? "비언어 분석에 실패해 제외했어요."
      : "비언어 점수가 없어 제외했어요.";
    return { ...domain, state: "missing", appliedWeight: 0, reason };
  };
  const totalWeight = keys.reduce((sum, key) => sum + (values[key] !== null ? INTERVIEW_SCORE_WEIGHTS[key] : 0), 0);
  if (totalWeight === 0) {
    return { state: "unavailable", analysisStatus, overall: null,
      message: "반영할 수 있는 영역 점수가 없어 종합점수를 산출할 수 없어요.",
      domains: domains.map(excludedDomain),
    };
  }

  const canonical = object(record.resultAnalysis);
  const legacy = object(object(record.feedback).scoreBreakdown);
  const hasCanonical = Object.prototype.hasOwnProperty.call(canonical, "overallScore");
  const stored = score(hasCanonical ? canonical.overallScore : legacy.overallScore);
  // Preserve canonical zero, but do not guess the meaning of a legacy zero or 0–1 scale.
  const ambiguous = stored !== null && ((stored > 0 && stored <= 1) || (!hasCanonical && stored === 0));
  if (stored === null || ambiguous || scoreBreakdown.overallScore === null || Math.abs(stored - scoreBreakdown.overallScore) > 0.051) {
    return { state: "unavailable", analysisStatus, overall: null,
      message: "저장된 종합점수와 영역별 산출 근거를 함께 확인할 수 없어요. 분석을 다시 실행해 주세요.",
      domains: domains.map((domain) => ({ ...domain, state: "unverified", reason: "같은 분석 결과인지 확인이 필요해요." })),
    };
  }

  const resultDomains = domains.map((domain): DetailScoreSummary["domains"][number] => {
    const value = values[domain.key];
    if (value !== null) return { ...domain, score: value, appliedWeight: domain.baseWeight / totalWeight, state: "included", reason: "종합점수에 반영했어요." };
    return excludedDomain(domain);
  });
  const included = resultDomains.filter((domain) => domain.state === "included");
  const excluded = resultDomains.filter((domain) => domain.state !== "included");
  const failure = record.nonverbalStatus === "FAILED" && excluded.some(domain => domain.key === "nonverbal");
  const scope = included.map(domain => domain.label).join("·");
  const weights = included.map(domain => `${domain.label} 약 ${Number((domain.appliedWeight! * 100).toFixed(1))}%`).join(" · ");
  const message = excluded.length === 0 ? "내용·음성·비언어 점수를 모두 반영했어요."
    : `${failure ? `비언어 분석을 완료하지 못해 ${scope} 평가만으로 종합 점수를 계산했습니다.` : `${excluded.map(domain => domain.label).join("·")} 영역을 제외하고 ${scope} 점수로 계산했습니다.`} 반영 가능한 영역만으로 가중치를 재정규화했습니다. 반영 비중: ${weights}`;
  return { state: "ready", analysisStatus, overall: stored, message, domains: resultDomains };
}
