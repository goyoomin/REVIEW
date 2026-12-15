import { activityScore } from "@/lib/interview-activity";

export const DASHBOARD_RECORD_LIMIT = 100;
/** Filter before pagination and aggregation so unscored records occupy no dashboard slots. */
export function dashboardScoredRecordFilter() {
  const numeric = (field: string) => ({ $convert: {
    input: { $cond: [{ $eq: [{ $type: field }, "string"] }, { $trim: { input: field } },
      { $cond: [{ $in: [{ $type: field }, ["double", "int", "long", "decimal"]] }, field, null] }] },
    to: "double", onError: null, onNull: null,
  } });
  const valid = (value: string) => ({ $and: [{ $ne: [value, null] }, { $gte: [value, 0] }, { $lte: [value, Number.MAX_VALUE] }] });
  return {
    analysisStatus: { $nin: ["PENDING", "PROCESSING", "FAILED"] },
    $expr: { $let: {
      vars: { canonical: numeric("$resultAnalysis.overallScore"), legacy: numeric("$feedback.scoreBreakdown.overallScore") },
      in: { $cond: [valid("$$canonical"), true, { $and: [valid("$$legacy"),
        // Legacy values that round to zero are treated as unmeasured by activityScore.
        { $gte: [{ $cond: [{ $lte: ["$$legacy", 1] }, { $multiply: ["$$legacy", 100] }, "$$legacy"] }, 0.05] },
      ] }] },
    } },
  };
}
export const DASHBOARD_PROJECTION = "_id fileName createdAt interviewMode analysisStatus profileSnapshot.job profileSnapshot.jobDetail profileSnapshot.level analysis.speakingSpeed analysis.fillerWord.status analysis.fillerWord.count analysis.nonverbal.overallScore analysis.nonverbal.durationSeconds analysis.nonverbal.sampledFrames resultAnalysis.overallScore resultAnalysis.competencyScores resultAnalysis.improvements resultAnalysis.nextActions feedback.scoreBreakdown feedback.metricScores feedback.improvements feedback.nextPracticeTips feedback.improvement";
type Value = Record<string, unknown>;
const object = (value: unknown): Value => value && typeof value === "object" && !Array.isArray(value) ? value as Value : {};
const texts = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 3).map(item => item.slice(0, 240)) : [];
const pick = (value: unknown, keys: string[]) => {
  const source = object(value);
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
};
export function dashboardRecord(record: Value) {
  const analysis = object(record.analysis), result = object(record.resultAnalysis), feedback = object(record.feedback);
  const overall = activityScore(record);
  const valid = !["PENDING", "PROCESSING", "FAILED"].includes(String(record.analysisStatus));
  const metric = object(feedback.metricScores);
  const competencies = Object.keys(object(result.competencyScores)).length ? object(result.competencyScores) : {
    relevance: metric.relevance, structure: metric.structure, specificity: metric.specificity,
    delivery: metric.keyDelivery, fluency: metric.fluency, speakingPace: metric.speakingPace,
  };
  return {
    _id: String(record._id ?? ""), fileName: String(record.fileName ?? "").slice(0, 255),
    createdAt: record.createdAt, interviewMode: record.interviewMode, profileSnapshot: pick(record.profileSnapshot, ["job", "jobDetail", "level"]),
    analysisStatus: record.analysisStatus,
    analysis: { speakingSpeed: pick(analysis.speakingSpeed, ["speechDurationSeconds", "spm", "wpm"]), fillerWord: pick(analysis.fillerWord, ["count", "status"]), nonverbal: pick(analysis.nonverbal, ["overallScore", "durationSeconds", "sampledFrames"]) },
    resultAnalysis: { overallScore: overall, competencyScores: valid ? competencies : {}, improvements: valid ? texts(result.improvements) : [], nextActions: valid ? texts(result.nextActions) : [] },
    feedback: { scoreBreakdown: valid ? object(feedback.scoreBreakdown) : {}, metricScores: valid ? metric : {}, improvements: valid ? texts(feedback.improvements) : [], nextPracticeTips: valid ? texts(feedback.nextPracticeTips) : [], improvement: valid && typeof feedback.improvement === "string" ? feedback.improvement.slice(0, 240) : "" },
    dashboardAnalysis: { overallScore: overall, competencyScores: valid ? competencies : {}, analysisStatus: record.analysisStatus },
  };
}
