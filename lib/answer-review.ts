import { normalizeQuestionAnswerPairs } from "./question-answer-association";

export type AnswerReviewItem = {
  id: string;
  feedbackQuestionId: string;
  order: number;
  label: string;
  question: string;
  answerText: string;
  hasAnswer: boolean;
  skipped: boolean;
  answerStartTime: number | null;
  answerEndTime: number | null;
};

function time(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

// Review every recorded turn without treating optional follow-ups as scored base questions.
export function buildAnswerReviewItems(rawPairs: unknown): AnswerReviewItem[] {
  return normalizeQuestionAnswerPairs(rawPairs).flatMap((pair) => {
    const order = pair.questionIndex + 1;
    const base: AnswerReviewItem = {
      id: pair.questionId, feedbackQuestionId: pair.questionId, order, label: `질문 ${order}`, question: pair.questionText,
      answerText: pair.answerText, hasAnswer: Boolean(pair.answerText), skipped: false,
      answerStartTime: pair.answerStartTime, answerEndTime: pair.answerEndTime,
    };
    const followUps = (pair.followUps ?? []).flatMap((value, index): AnswerReviewItem[] => {
      if (!value || typeof value !== "object") return [];
      const item = value as Record<string, unknown>;
      if (typeof item.question !== "string" || !item.question.trim()) return [];
      const skipped = item.skipped === true;
      const answer = !skipped && typeof item.answer === "string" ? item.answer.trim() : "";
      return [{
        id: `${pair.questionId}-follow-up-${index + 1}`, feedbackQuestionId: pair.questionId, order,
        label: `질문 ${order} · 꼬리질문 ${index + 1}`, question: item.question.trim(),
        answerText: answer, hasAnswer: Boolean(answer), skipped,
        answerStartTime: skipped ? null : time(item.answerStartTime),
        answerEndTime: skipped ? null : time(item.answerEndTime),
      }];
    });
    return [base, ...followUps];
  });
}
