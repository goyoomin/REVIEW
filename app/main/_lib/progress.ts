export type ScoreMetric = "overall" | "content" | "voice" | "nonverbal";
export type ProgressRecord = {
  _id?: string;
  fileName?: string;
  createdAt?: string;
  profileSnapshot?: unknown;
  interviewMode?: string;
  dashboardAnalysis?: { overallScore?: number | null };
  resultAnalysis?: { overallScore?: number | null };
  feedback?: { scoreBreakdown?: {
    overallScore?: number | null;
    contentScore?: number | null;
    voiceScore?: number | null;
    nonverbalScore?: number | null;
  } };
};

export const metricLabels: Record<ScoreMetric, string> = {
  overall: "종합", content: "내용", voice: "음성", nonverbal: "비언어",
};

function score(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? value : null;
}

export function resolveProgressScore(record: ProgressRecord, metric: ScoreMetric): number | null {
  if (metric === "overall") {
    // A canonical null is meaningful: never replace it with a component score.
    if (record.dashboardAnalysis && "overallScore" in record.dashboardAnalysis) {
      return score(record.dashboardAnalysis.overallScore);
    }
    if (record.resultAnalysis && "overallScore" in record.resultAnalysis) {
      return score(record.resultAnalysis.overallScore);
    }
    return score(record.feedback?.scoreBreakdown?.overallScore);
  }
  return score(record.feedback?.scoreBreakdown?.[`${metric}Score`]);
}

export function recordTime(record: ProgressRecord) {
  const time = Date.parse(record.createdAt ?? "");
  return Number.isFinite(time) ? time : 0;
}

export function progressRecords<T extends ProgressRecord>(records: T[], range: "recent" | "all"): T[] {
  const sorted = [...records].sort((a, b) => recordTime(a) - recordTime(b));
  return range === "recent" ? sorted.slice(-6) : sorted;
}

export function recordHref(record: ProgressRecord) {
  return record._id ? `/interview-results/${encodeURIComponent(record._id)}` : "/interview-results";
}

export function progressTitle(records: ProgressRecord[], metric: ScoreMetric) {
  const first = records[0] && resolveProgressScore(records[0], metric);
  const last = records.at(-1) && resolveProgressScore(records.at(-1)!, metric);
  return records.length >= 2 && first != null && last != null && last > first
    ? "조금씩, 더 나아지고 있어요"
    : "면접 연습의 흐름을 확인해 보세요";
}

export function progressDate(value?: string, short = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return "날짜 정보 없음";
  return new Intl.DateTimeFormat("ko-KR", {
    ...(short ? {} : { year: "numeric" as const }), month: "2-digit", day: "2-digit",
    timeZone: "Asia/Seoul",
  }).format(new Date(value));
}
