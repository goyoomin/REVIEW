import { analyzeFillerWords } from "@/lib/filler-words";
import { resolveProgressScore, type ProgressRecord } from "./progress";

export type RecordApiItem = ProgressRecord & {
  _id?: string;
  fileName?: string;
  transcript?: string;
  transcriptText?: string;
  editedText?: string;
  status?: string;
  analysisStatus?: string;
  createdAt?: string;
  analysis?: {
    fillerWord?: { count?: number };
    speakingSpeed?: {
      speechDurationSeconds?: number;
      spm?: number;
      wpm?: number;
    };
    nonverbal?: {
      overallScore?: number;
      durationSeconds?: number;
      expressionScore?: number;
      gazeHeadScore?: number;
      postureScore?: number;
      gestureScore?: number;
      voiceScore?: number;
    } | null;
  };
  feedback?: {
    improvement?: string;
    improvements?: string[];
    nextPracticeTips?: string[];
    metricScores?: {
      relevance?: number | null;
      structure?: number | null;
      specificity?: number | null;
      keyDelivery?: number | null;
      fluency?: number | null;
      speakingPace?: number | null;
    };
  };
  resultAnalysis?: {
    overallScore?: number | null;
    competencyScores?: {
      relevance?: number | null;
      structure?: number | null;
      specificity?: number | null;
      delivery?: number | null;
      fluency?: number | null;
      speakingPace?: number | null;
    };
    improvements?: string[];
    nextActions?: string[];
  };
  dashboardAnalysis?: {
    analysisStatus?: string;
    overallScore?: number | null;
    competencyScores?: {
      relevance?: number | null;
      structure?: number | null;
      specificity?: number | null;
      delivery?: number | null;
      fluency?: number | null;
      speakingPace?: number | null;
    };
  };
};


type CompetencyItem = { label: string; score: number };

export function dashboardStats(records: RecordApiItem[]) {
  const analyzed = records.map((record) => ({
    ...record,
    score: resolveProgressScore(record, "overall"),
    seconds: resolvePracticeDurationSeconds(record, getTranscript(record)),
    fillerCount: record.analysis?.fillerWord?.count ?? countFillerWords(getTranscript(record)),
    improvementTopics: extractImprovementTopics(record),
  }));
  const recent = analyzed.slice(0, 5);
  const scored = analyzed.filter((record): record is typeof record & { score: number } => record.score !== null);
  const recentScored = recent.filter((record): record is typeof record & { score: number } => record.score !== null);
  const average = (items: { score: number }[]) => items.reduce((sum, record) => sum + record.score, 0) / items.length;
  const scoreDelta = scored.length >= 6 ? Math.round(average(scored.slice(0, 3)) - average(scored.slice(3, 6))) : null;
  const totalSeconds = analyzed.reduce((sum, record) => sum + record.seconds, 0);
  const weeklySeconds = analyzed.filter((record) => isWithinLastDays(new Date(record.createdAt ?? ""), 7)).reduce((sum, record) => sum + record.seconds, 0);
  return {
    recentCount: recent.length,
    measuredCount: recentScored.length,
    avgScore: recentScored.length ? Math.round(average(recentScored)) : null,
    scoreDelta,
    totalPractice: formatPracticeDuration(totalSeconds),
    weeklyPractice: `최근 7일 ${formatPracticeDuration(weeklySeconds)}`,
    needImprove: pickUsefulImprovement(recent) ?? improvementEmptyState(recent),
    competencies: buildCompetencySummary(recent),
  };
}

function getTranscript(record: RecordApiItem) {
  if (typeof record.editedText === "string" && record.editedText.trim()) {
    return record.editedText;
  }
  if (typeof record.transcriptText === "string" && record.transcriptText.trim()) {
    return record.transcriptText;
  }
  return typeof record.transcript === "string" ? record.transcript : "";
}

function resolvePracticeDurationSeconds(record: RecordApiItem, transcript: string) {
  void transcript;
  const nonverbalSeconds = toNumber(record.analysis?.nonverbal?.durationSeconds);
  const speechSeconds = toNumber(record.analysis?.speakingSpeed?.speechDurationSeconds);
  const measuredSeconds = Math.max(nonverbalSeconds, speechSeconds);

  if (measuredSeconds > 0) {
    return Math.round(measuredSeconds);
  }

  return 0;
}

function extractImprovementTopics(record: RecordApiItem) {
  const topics = [
    ...(Array.isArray(record.resultAnalysis?.nextActions)
      ? record.resultAnalysis.nextActions
      : []),
    ...(Array.isArray(record.resultAnalysis?.improvements)
      ? record.resultAnalysis.improvements
      : []),
    ...(Array.isArray(record.feedback?.nextPracticeTips)
      ? record.feedback.nextPracticeTips
      : []),
    ...(Array.isArray(record.feedback?.improvements) ? record.feedback.improvements : []),
    typeof record.feedback?.improvement === "string" ? record.feedback.improvement : "",
  ]
    .map((text) => text.trim())
    .filter(Boolean)

  return Array.from(new Set(topics));
}

function containsAny(source: string, keywords: string[]) {
  return keywords.some((keyword) => source.includes(keyword));
}

function pickUsefulImprovement(
  records: Array<{ _id?: string; fillerCount: number; improvementTopics: string[] }>
) {
  for (const record of records.slice(0, 5)) {
    const useful = record.improvementTopics.find((topic) => {
      const lower = topic.toLowerCase();
      const fillerTopic = containsAny(lower, ["간투어", "추임새", "필러", "uh", "um"]);
      return !fillerTopic || record.fillerCount >= 3;
    });

    if (useful) {
      return { ...summarizeImprovement(useful), recordId: record._id };
    }
  }

  return null;
}

function improvementEmptyState(records: RecordApiItem[]) {
  const withFeedback = records.find(record => extractImprovementTopics(record).length > 0);
  if (withFeedback) return { label: "보완 피드백 확인", detail: extractImprovementTopics(withFeedback)[0], recordId: withFeedback._id };
  const states = records.map(record => record.analysisStatus || record.dashboardAnalysis?.analysisStatus);
  if (states.some(state => state === "COMPLETED" || state === "PARTIAL") || records.some(record => !record.analysisStatus && !record.dashboardAnalysis?.analysisStatus && resolveProgressScore(record, "overall") !== null)) {
    return { label: "등록된 보완 항목 없음", detail: "최근 분석에서 등록된 보완 항목이 없습니다.", recordId: undefined };
  }
  if (states.includes("PROCESSING")) return { label: "면접 분석 중", detail: "분석이 완료되면 보완할 부분을 확인할 수 있습니다.", recordId: undefined };
  if (states.includes("FAILED")) return { label: "분석 결과 확인 필요", detail: "분석에 실패한 기록은 상세 결과에서 다시 분석해 주세요.", recordId: records.find(record => (record.analysisStatus || record.dashboardAnalysis?.analysisStatus) === "FAILED")?._id };
  return { label: "면접 분석 후 확인", detail: "면접 분석 후 보완할 부분을 확인할 수 있습니다.", recordId: undefined };
}

/** Reuse the existing competency reader/rounding, without adding an evaluation. */
export function nextPracticeFocus(record: RecordApiItem | null) {
  if (!record) return null;
  const state = record.analysisStatus || record.dashboardAnalysis?.analysisStatus;
  if (state === "PROCESSING" || state === "FAILED" || state === "PENDING") return null;
  const items = competencyDefinitions().flatMap(({ label, read }) => {
    const value = read(record);
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? [{ label, score: value }] : [];
  });
  const lowest = items.reduce<CompetencyItem | null>((best, item) => !best || item.score < best.score ? item : best, null);
  if (!lowest) return null;
  const feedback = extractImprovementTopics(record).find(topic => topic.includes(lowest.label));
  return { ...lowest, score: Math.round(lowest.score), ...(feedback ? { feedback } : {}) };
}

function summarizeImprovement(topic: string) {
  const normalized = topic
    .replace(/^(보완\s*필요|개선\s*필요|개선점|보완점)\s*[:：-]?\s*/i, "")
    .trim();
  const lower = normalized.toLowerCase();
  const definitions = [
    {
      keywords: ["프로젝트", "경험", "역할", "기여"],
      label: "프로젝트 기여도 구체화",
      detail: "담당 역할과 기여 결과를 사례로 보강",
    },
    {
      keywords: ["근거", "사례", "예시", "수치", "성과", "결과"],
      label: "경험 근거 구체화",
      detail: "주장을 수치와 실제 사례로 뒷받침",
    },
    {
      keywords: ["구조", "결론", "star", "흐름", "논리"],
      label: "답변 구조 정리",
      detail: "핵심 결론과 근거의 순서를 명확하게",
    },
    {
      keywords: ["질문", "의도", "관련성", "핵심"],
      label: "질문 의도에 맞게 답변",
      detail: "질문의 핵심부터 직접 답변",
    },
    {
      keywords: ["간투어", "추임새", "필러", "uh", "um"],
      label: "간투어 조절",
      detail: "불필요한 추임새 대신 짧게 호흡",
    },
    {
      keywords: ["말하기 속도", "발화 속도", "휴지", "리듬"],
      label: "말하기 리듬 조절",
      detail: "속도와 문장 사이의 호흡을 일정하게",
    },
    {
      keywords: ["시선", "응시", "고개", "카메라 방향"],
      label: "카메라 응시 개선",
      detail: "답변 중 카메라 정면 유지",
    },
    {
      keywords: ["자세", "어깨", "상체"],
      label: "자세 안정성 개선",
      detail: "어깨와 상체의 중심을 안정적으로 유지",
    },
    {
      keywords: ["손동작", "제스처"],
      label: "제스처 균형 조절",
      detail: "강조할 때만 자연스럽게 손동작 사용",
    },
  ];
  const matched = definitions.find(({ keywords }) => containsAny(lower, keywords));

  return {
    label: matched?.label ?? "최근 피드백 확인",
    detail: matched?.detail ?? "상세 결과에서 최근 개선점을 확인",
  };
}

function competencyDefinitions() {
  return [
    {
      label: "질문 적합도",
      read: (record: RecordApiItem) =>
        record.dashboardAnalysis?.competencyScores?.relevance ??
        record.resultAnalysis?.competencyScores?.relevance ??
        record.feedback?.metricScores?.relevance,
    },
    {
      label: "답변 구조",
      read: (record: RecordApiItem) =>
        record.dashboardAnalysis?.competencyScores?.structure ??
        record.resultAnalysis?.competencyScores?.structure ??
        record.feedback?.metricScores?.structure,
    },
    {
      label: "구체성",
      read: (record: RecordApiItem) =>
        record.dashboardAnalysis?.competencyScores?.specificity ??
        record.resultAnalysis?.competencyScores?.specificity ??
        record.feedback?.metricScores?.specificity,
    },
    {
      label: "핵심 전달력",
      read: (record: RecordApiItem) =>
        record.dashboardAnalysis?.competencyScores?.delivery ??
        record.resultAnalysis?.competencyScores?.delivery ??
        record.feedback?.metricScores?.keyDelivery,
    },
    {
      label: "유창성",
      read: (record: RecordApiItem) =>
        record.dashboardAnalysis?.competencyScores?.fluency ??
        record.resultAnalysis?.competencyScores?.fluency ??
        record.feedback?.metricScores?.fluency,
    },
    {
      label: "말하기 속도",
      read: (record: RecordApiItem) =>
        record.dashboardAnalysis?.competencyScores?.speakingPace ??
        record.resultAnalysis?.competencyScores?.speakingPace ??
        record.feedback?.metricScores?.speakingPace,
    },
  ];
}

function buildCompetencySummary(records: RecordApiItem[]): CompetencyItem[] {
  return competencyDefinitions()
    .reduce<CompetencyItem[]>((items, { label, read }) => {
      const values = records
        .map((record) => toOptionalScore(read(record)))
        .filter((value): value is number => value !== null);

      if (values.length === 0) return items;

      items.push({
        label,
        score: Math.round(values.reduce((sum, value) => sum + value, 0) / values.length),
      });
      return items;
    }, [])
    .slice(0, 6);
}

function toNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toOptionalScore(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? clampScore(Math.round(value))
    : null;
}

function countFillerWords(transcript: string) {
  return analyzeFillerWords(transcript).count;
}

export function formatPracticeDuration(totalSeconds: number) {
  const totalMinutes = Math.max(0, Math.round(totalSeconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours <= 0) return `${minutes}분`;
  if (minutes === 0) return `${hours}시간`;
  return `${hours}시간 ${minutes}분`;
}

function isWithinLastDays(date: Date, days: number) {
  const now = Date.now();
  return date.getTime() <= now && now - date.getTime() <= days * 24 * 60 * 60 * 1000;
}

function clampScore(value: number) {
  return Math.max(0, Math.min(100, value));
}
