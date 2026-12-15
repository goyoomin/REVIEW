import { feedbackGenerationInfo } from "@/lib/feedback-origin";
import { createHash } from "node:crypto";
import { buildRecordScoreSummary } from "@/lib/record-score-summary";
import { normalizeInterviewScore } from "@/lib/interview-result-normalizer";
import { getInterviewRecordTitle } from "@/lib/interview-record-title";
import { getRecordMediaKind } from "@/lib/config/media";
import { questionFeedbackView, matchQuestionFeedback } from "@/lib/question-feedback-view";
import { cleanFeedbackEvidence } from "@/lib/feedback-evidence-display";

type Plain = Record<string, unknown>;
export const object = (value: unknown): Plain => value && typeof value === "object" && !Array.isArray(value) ? value as Plain : {};
export const text = (value: unknown) => typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
const list = (value: unknown): string[] => Array.isArray(value) ? value.map(text).filter(Boolean) : [];
const entries = (value: unknown): Plain[] => Array.isArray(value) ? value.map(object) : [];
const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const observationScore = (value: unknown): number | null => {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : null;
};
// Presentation-only deduplication: preserve wording, never infer semantic similarity.
const sentenceKey = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/[.!?。！？]+$/u, "").toLowerCase();
const unique = (values: string[]) => values.filter((value, index) => value && values.findIndex(candidate => sentenceKey(candidate) === sentenceKey(value)) === index);
const sentences = (value: string) => value.split(/(?<=[.!?。！？])\s+|\n+/u).map(text).filter(Boolean);

/** Keep concrete evidence; only an exact standalone copy of the answer is redundant. */
function withoutRepeatedAnswer(items: string[], answer: string) {
  const answerKey = sentenceKey(answer);
  return unique(items.map(item => {
    if (answerKey && sentenceKey(item) === answerKey) return "";
    return cleanFeedbackEvidence(item);
  }).filter(Boolean));
}

function practiceActions(values: string[], previous: string[]) {
  const covered = new Set(previous.flatMap(item => [sentenceKey(item), ...sentences(item).map(sentenceKey)]));
  return values.flatMap(item => {
    // Split stored paragraphs, preserving distinct multi-sentence instructions.
    if (covered.has(sentenceKey(item))) return [];
    return item.split(/\n[ \t]*\n/u).flatMap(paragraph => {
      const remaining = sentences(paragraph).filter(sentence => {
        const key = sentenceKey(sentence);
        if (covered.has(key)) return false;
        covered.add(key);
        return true;
      });
      return remaining.length ? [remaining.join(" ")] : [];
    });
  });
}

function practiceItems(canonical: unknown, legacy: unknown, singular: unknown) {
  const items = unique([...list(canonical), ...list(legacy)]);
  let alias = text(singular).replace(/\s+/g, " ");
  // Legacy example is often the concatenation of all tips plus a unique tail.
  // Match the complete stored sequence before sentence-level deduplication.
  const sequences = [items, list(canonical), list(legacy)].map(values => values.join(" ").replace(/\s+/g, " ")).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const sequence of sequences) {
    if (alias === sequence || alias.startsWith(sequence + " ")) { alias = alias.slice(sequence.length).trim(); break; }
  }
  return feedbackItems(canonical, legacy, alias);
}

/** Arrays carry individual observations; the singular field is a legacy alias.
 * Keep independently stored prose, but never add a joined array as another item.
 * Only exact sentence coverage is removed: no paraphrasing or sentiment guessing.
 */
function feedbackItems(canonical: unknown, legacy: unknown, singular: unknown): string[] {
  const items = unique([...list(canonical), ...list(legacy)]);
  const alias = text(singular);
  if (!items.length) return alias ? [alias] : [];
  const joined = [items, list(canonical), list(legacy)].map(values => sentenceKey(values.join(" ")));
  if (!alias || joined.includes(sentenceKey(alias))) return items;
  const covered = new Set(items.flatMap(item => [sentenceKey(item), ...sentences(item).map(sentenceKey)]));
  const independent = sentences(alias).filter(sentence => !covered.has(sentenceKey(sentence)));
  return unique([...items, ...independent]);
}
const storedScore = (value: unknown, legacy = false) => {
  const score = normalizeInterviewScore(value);
  return legacy && score === 0 ? null : score;
};
const scoreKeys = { relevance: "질문 적합도", structure: "답변 구조", specificity: "구체성", delivery: "핵심 전달력", fluency: "유창성", speakingPace: "말하기 속도" };
const statuses: Record<string, string> = { PENDING: "분석 대기", PROCESSING: "분석 중", COMPLETED: "분석 완료", PARTIAL: "부분 완료", FAILED: "분석 실패" };

export type ReportQuestion = {
  index: number; question: string; answer: string; score: number | null;
  feedback: string[]; strengths: string[]; improvements: string[]; coaching: string[];
  followUps: Array<{ question: string; answer: string; feedback: string; skipped: boolean }>;
};

function questions(record: Plain, ready: boolean): ReportQuestion[] {
  const result = entries(object(record.resultAnalysis).questionResults);
  const legacy = entries(object(record.feedback).questionFeedbacks);
  const pairs = entries(record.qaPairs);
  const index = (value: Plain, position: number) => typeof value.questionIndex === "number" && value.questionIndex >= 0 ? value.questionIndex : position;
  const all: Array<Plain & { questionIndex: number }> = pairs.map((pair, position) => ({ ...pair, questionIndex: index(pair, position) }));
  for (const values of [result, legacy]) values.forEach((entry, position) => {
    const entryIndex = index(entry, position);
    if (!all.some(pair => pair.questionIndex === entryIndex && (!text(pair.questionText) || !text(entry.questionText) || pair.questionText === entry.questionText))) {
      all.push({ questionIndex: entryIndex, questionText: entry.questionText });
    }
  });
  if (!all.length && (text(record.question) || text(record.transcriptText) || text(record.normalizedTranscript) || text(record.rawTranscript))) {
    all.push({ questionIndex: 0, questionText: text(record.question) || "질문 정보 없음", answerText: text(record.normalizedTranscript) || text(record.transcriptText) || text(record.rawTranscript) });
  }
  return all.sort((a, b) => a.questionIndex - b.questionIndex).map(pair => {
    const canonical = matchQuestionFeedback(pair, all, result) ?? {};
    const old = matchQuestionFeedback(pair, all, legacy) ?? {};
    const narrative = questionFeedbackView(record, pair, all);
    const safeOld = matchQuestionFeedback(pair, all, legacy) ?? {};
    const evaluation = ready ? [...narrative.evaluation, ...narrative.unclassified.map(value => `분류 미확인 저장 피드백: ${value}`)] : [];
    const answer = text(pair.answerText) || text(canonical.transcript) || (!pairs.length && all.length === 1 ? text(record.normalizedTranscript) || text(record.transcriptText) || text(record.rawTranscript) : "");
    return {
      index: pair.questionIndex + 1,
      question: text(pair.questionText) || text(canonical.questionText) || text(old.questionText) || "질문 정보 없음",
      answer,
      score: ready ? storedScore(canonical.score) ?? storedScore(old.score, true) : null,
      feedback: withoutRepeatedAnswer(evaluation, answer),
      // Legacy normalization can copy general evaluation into canonical strengths.
      // Keep that sentence under evaluation; do not represent it as a new strength.
      strengths: ready ? withoutRepeatedAnswer(narrative.strengths, answer) : [],
      improvements: ready ? withoutRepeatedAnswer(narrative.improvements, answer) : [],
      coaching: ready ? unique([text(safeOld.example), text(safeOld.coaching)]) : [],
      followUps: entries(pair.followUps).filter(item => text(item.question)).map(item => ({ question: text(item.question), answer: text(item.answer), feedback: ready ? text(object(item.evaluation).feedback) || text(object(item.evaluation).message) : "", skipped: item.skipped === true })),
    };
  });
}

/** Read-only export model. No generated narrative, metrics, model calls or writes. */
export function buildInterviewReport(record: Plain, separateNonverbal?: unknown) {
  const result = object(record.resultAnalysis);
  const feedback = object(record.feedback);
  const analysis = object(record.analysis);
  // Reuse exactly the detail/API display validation. Never introduce a PDF score formula.
  const scores = buildRecordScoreSummary(record);
  const ready = scores.analysisStatus === "COMPLETED" || scores.analysisStatus === "PARTIAL";
  const rawDate = record.createdAt instanceof Date ? record.createdAt : new Date(String(record.createdAt ?? ""));
  const validDate = Number.isFinite(rawDate.getTime());
  const dateParts = validDate ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(rawDate) : [];
  const part = (type: string) => dateParts.find(item => item.type === type)?.value;
  const date = validDate ? `${part("year")}-${part("month")}-${part("day")}` : "날짜미상";
  const dateTime = validDate ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "long", timeStyle: "short" }).format(rawDate) + " (한국 시간)" : "저장된 면접 일자가 없습니다.";
  const code = createHash("sha256").update(String(record._id ?? record.id ?? "unknown")).digest("hex").slice(0, 8);
  const mediaKind = getRecordMediaKind(record);
  const isAudio = mediaKind === "audio";
  const skippedNonverbal = record.nonverbalStatus === "SKIPPED";
  const storedMetrics = object(result.competencyScores);
  const legacyMetrics = object(feedback.metricScores);
  const hasCanonical = Object.values(storedMetrics).some(value => storedScore(value) !== null);
  const competencies = Object.entries(scoreKeys).map(([key, label]) => ({ key, label, score: ready ? hasCanonical ? storedScore(storedMetrics[key]) : storedScore(legacyMetrics[key === "delivery" ? "delivery" in legacyMetrics ? "delivery" : "keyDelivery" : key], true) : null }));
  const filler = object(analysis.fillerWord);
  const fillerAvailable = ready && (filler.status === "analyzed" || filler.status === "text_only" || (number(filler.count) ?? 0) > 0);
  const speed = object(analysis.speakingSpeed);
  const silence = object(object(analysis.silenceAnalysis).silenceStats);
  const nonverbal = Object.keys(object(separateNonverbal)).length ? object(separateNonverbal) : object(analysis.nonverbal);
  const nonverbalReady = ready && !isAudio && !skippedNonverbal && record.nonverbalStatus === "COMPLETED" && (observationScore(nonverbal.overallScore) !== null || [nonverbal.sampledFrames, nonverbal.processedFrames, nonverbal.analyzedFrames].some(value => (number(value) ?? 0) > 0));
  const sourceName = text(record.fileName);
  const displayTitle = getInterviewRecordTitle(sourceName);
  const hasMediaExtension = /\.(?:mp4|webm|mov|m4v|avi|mkv|mp3|m4a|wav|ogg|oga|opus|aac|flac)$/i.test(sourceName);
  // Renaming stores the display title in fileName. Keep user titles, and put an
  // unrenamed media filename in one small source line instead of repeating it.
  const title = hasMediaExtension ? `${record.interviewMode === "LIVE" ? "실시간" : isAudio ? "음성" : "영상"} 면접 평가` : displayTitle;
  const strengths = ready ? feedbackItems(result.strengths, feedback.strengths, feedback.strength) : [];
  const improvements = ready ? feedbackItems(result.improvements, feedback.improvements, feedback.improvement) : [];
  const nextActions = ready ? practiceActions(practiceItems(result.nextActions, feedback.nextPracticeTips, feedback.example), [...strengths, ...improvements]) : [];
  return {
    title, sourceName: hasMediaExtension && displayTitle !== "실시간 면접 기록" ? sourceName : "", date, dateTime, code,
    fileName: `REVIEW_면접결과_${date}_${code}.pdf`,
    interviewType: `${record.interviewMode === "LIVE" ? "실시간" : record.interviewMode === "UPLOAD" ? "업로드" : "저장된"} ${isAudio ? "음성 면접" : mediaKind === "video" ? "영상 면접" : "면접"} 기록`,
    status: statuses[scores.analysisStatus] ?? "분석 상태 확인 필요", ready, scores, competencies,
    summary: ready ? text(result.summary) || text(feedback.summary) : "",
    strengths, improvements, nextActions,
    speech: {
      spm: ready && (number(speed.spm) ?? 0) > 0 ? number(speed.spm) : null,
      speedFeedback: ready ? unique([text(object(speed.evaluation).label), text(object(speed.evaluation).message)]) : [],
      silenceSeconds: ready ? number(silence.totalSilenceTime) : null,
      fillerCount: fillerAvailable ? number(filler.count) : null,
      fillerAvailable, fillerStatus: text(filler.status),
      fillers: fillerAvailable ? entries(filler.items).filter(item => text(item.word) && (number(item.count) ?? 0) > 0).map(item => ({ word: text(item.word), count: number(item.count)! })) : [],
      feedback: ready ? text(feedback.voiceFeedback) : "",
    },
    nonverbal: {
      available: nonverbalReady,
      message: isAudio || skippedNonverbal ? "분석 대상 아님 · 음성 기록 또는 영상 분석 제외 기록입니다." : record.nonverbalStatus === "FAILED" ? "비언어 분석에 실패했습니다." : !ready || record.nonverbalStatus === "PENDING" || record.nonverbalStatus === "PROCESSING" ? "비언어 분석이 완료되지 않았습니다." : "완료된 비언어 분석 결과를 확인할 수 없습니다.",
      metrics: nonverbalReady ? [["overallScore", "비언어 종합", ""], ["expressionScore", "표정", "expressionStatus"], ["gazeHeadScore", "시선·머리", "gazeHeadStatus"], ["postureScore", "자세", "postureStatus"], ["gestureScore", "제스처", "gestureStatus"]].flatMap(([key, label, status]) => {
        const value = observationScore(nonverbal[key]);
        return value !== null && nonverbal[status] !== "insufficient" ? [{ label, score: value }] : [];
      }) : [],
      feedback: nonverbalReady ? text(feedback.nonverbalFeedback) : "",
    },
    questions: questions(record, ready),
    generatedByRules: feedback.generationSource === "rules" || ["MIXED", "RULES"].includes(feedbackGenerationInfo(record).mode),
  };
}

export type InterviewReport = ReturnType<typeof buildInterviewReport>;
