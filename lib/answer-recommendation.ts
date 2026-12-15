import { createHash } from "node:crypto";
import { questionFeedbackView } from "./question-feedback-view";
import { hasMeaningfulInterviewAnswer } from "./stt-transcript-quality";
import { buildRecordScoreSummary } from "./record-score-summary";
import { toInterviewRecord } from "@/app/interview-results/_lib/record-insights";
import { readRecommendedAnswer } from "./recommended-answer";
import type { RecommendedAnswer } from "./recommended-answer";
export { readRecommendedAnswer } from "./recommended-answer";
export type { RecommendedAnswer } from "./recommended-answer";

type Plain = Record<string, unknown>;
export const recommendationObject = (v: unknown): Plain => v && typeof v === "object" && !Array.isArray(v) ? v as Plain : {};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const entries = (v: unknown) => Array.isArray(v) ? v.map(recommendationObject) : [];
// Invalidate earlier results, which could contain a fixed fallback template.
export const RECOMMENDATION_VERSION = "source-grounded-answer-v8";
export const RECOMMENDATION_LEASE_MS = 120_000;
export type RecommendationTarget = { questionIndex: number; followUpIndex: number | null };
export type RecommendationSource = {
  target: RecommendationTarget; slot: string; sourceHash: string; question: string; answer: string;
  feedback: { evaluation: string[]; strengths: string[]; improvements: string[] };
  context: { question: string; answer: string } | null;
};
export type RecommendationView = { sourceHash: string; result: RecommendedAnswer | null; processing: boolean; reason: string | null };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function validRecommendationTarget(value: unknown): value is RecommendationTarget {
  const v = recommendationObject(value);
  return typeof v.questionIndex === "number" && Number.isSafeInteger(v.questionIndex) && v.questionIndex >= 0 && v.questionIndex < 100 &&
    (v.followUpIndex === null || typeof v.followUpIndex === "number" && Number.isSafeInteger(v.followUpIndex) && v.followUpIndex >= 0 && v.followUpIndex < 100);
}

/** Same saved question/answer association as the results page, including legacy
 * single-question records. No client-supplied transcript or feedback is trusted. */
export function recommendationSource(record: Plain, target: RecommendationTarget): { source: RecommendationSource | null; reason: string | null } {
  const unavailable = (reason: string) => ({ source: null, reason });
  if (!validRecommendationTarget(target)) return unavailable("질문을 확인할 수 없습니다.");
  const status = buildRecordScoreSummary(record).analysisStatus;
  if (!["COMPLETED", "PARTIAL"].includes(status)) return unavailable("면접 분석이 완료된 뒤 추천 답변을 확인할 수 있습니다.");
  if (["FAILED", "PENDING", "PROCESSING"].includes(String(recommendationObject(recommendationObject(record.analysisProvenance).stt).status))) return unavailable("STT 원문을 확인할 수 없어 추천 답변을 생성할 수 없습니다.");
  let pairs = entries(record.qaPairs);
  if (!pairs.length) {
    const display = toInterviewRecord(record);
    pairs = [{ questionId: "question-1", questionIndex: 0, questionText: display.question, answerText: display.rawTranscript || display.normalizedTranscript || display.transcriptText }];
  }
  const matches = pairs.filter(pair => pair.questionIndex === target.questionIndex);
  if (matches.length !== 1) return unavailable("질문 연결을 확인할 수 없습니다. 결과를 새로고침해 주세요.");
  const pair = matches[0];
  if (pair.associationStatus === "insufficient_timing") return unavailable("질문과 답변의 연결이 확인되지 않아 추천 답변을 생성할 수 없습니다.");
  const follow = target.followUpIndex === null ? null : entries(pair.followUps)[target.followUpIndex];
  if (target.followUpIndex !== null && (!follow || follow.skipped === true)) return unavailable("답변한 꼬리질문을 확인할 수 없습니다.");
  const question = text(follow ? follow.question : pair.questionText);
  const answer = text(follow ? follow.answer : pair.answerText);
  if (!question) return unavailable("저장된 질문이 없습니다.");
  if (!hasMeaningfulInterviewAnswer(answer)) return unavailable("답변 원문이 없어 개선된 답변을 생성할 수 없습니다.");
  if (answer.length > 12_000 || question.length > 1_000) return unavailable("원문이 길어 추천 답변 생성 범위를 초과했습니다. 답변을 나누어 연습해 주세요.");
  const questionEntries = pairs.map(p => ({ questionId: p.questionId, questionIndex: p.questionIndex, questionText: p.questionText }));
  const view = questionFeedbackView(record, questionEntries[pairs.indexOf(pair)], questionEntries);
  const evaluation = recommendationObject(follow?.evaluation);
  const feedback = follow ? {
    evaluation: [text(evaluation.feedback), ...["directness", "evidence", "reasoning", "consistency", "delivery"].map(key => text(recommendationObject(evaluation[key]).evidence))].filter(Boolean),
    strengths: [], improvements: [],
  } : { evaluation: [...view.evaluation, ...view.unclassified], strengths: view.strengths, improvements: view.improvements };
  // Bounded feedback only. The answer itself is never silently truncated.
  for (const key of ["evaluation", "strengths", "improvements"] as const) feedback[key] = feedback[key].slice(0, 4).map(value => value.slice(0, 1_000));
  const slot = hash({ questionId: text(pair.questionId), ...target });
  const context = follow ? { question: text(pair.questionText).slice(0, 1_000), answer: text(pair.answerText).slice(0, 4_000) } : null;
  const sourceHash = hash({ version: RECOMMENDATION_VERSION, slot, question, answer, feedback, context,
    revision: record.analysisRevision ?? 0, analysisVersion: record.analysisVersion ?? 0,
    attempt: record.nonverbalAttemptId ?? "", analyzedAt: record.analyzedAt ?? null,
    feedbackVersion: recommendationObject(recommendationObject(record.analysisProvenance).feedback).versions ?? null,
    // Legacy records may have no revision; edits must still invalidate the cache.
    rawTranscript: record.rawTranscript ?? null, normalizedTranscript: record.normalizedTranscript ?? null,
    storedFeedback: record.feedback ?? null, storedAnalysisResult: record.resultAnalysis ?? null,
  });
  return { source: { target, slot, sourceHash, question, answer, feedback, context }, reason: null };
}

export function recommendationView(record: Plain, target: RecommendationTarget, now = Date.now()): RecommendationView {
  const { source, reason } = recommendationSource(record, target);
  if (!source) return { sourceHash: "", result: null, processing: false, reason };
  const entry = recommendationObject(recommendationObject(record.answerRecommendations)[source.slot]);
  const current = entry.sourceHash === source.sourceHash && entry.version === RECOMMENDATION_VERSION;
  const result = current && entry.status === "COMPLETED" ? readRecommendedAnswer(entry.result) : null;
  return { sourceHash: source.sourceHash, result, processing: current && entry.status === "PROCESSING" && Number(entry.leaseUntil) > now, reason: null };
}
