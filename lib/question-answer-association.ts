export type TimedTranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

export type QuestionAnswerPair = {
  questionId: string;
  answerId: string;
  questionIndex: number;
  questionText: string;
  questionStartTime: number | null;
  questionEndTime: number | null;
  answerStartTime: number | null;
  answerEndTime: number | null;
  answerText: string;
  followUps?: unknown[];
  associationStatus: "matched" | "single_question" | "user_confirmed" | "insufficient_timing";
};

function finiteTime(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const numberValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numberValue) ? Math.max(0, numberValue) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function hasUsableRange(start: number | null, end: number | null) {
  return start !== null && end !== null && end > start;
}

export function normalizeQuestionAnswerPairs(value: unknown): QuestionAnswerPair[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item): QuestionAnswerPair | null => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const source = item as Record<string, unknown>;
      const questionText = text(source.questionText);
      const questionIndex = finiteTime(source.questionIndex);
      if (!questionText || questionIndex === null) return null;

      const answerStartTime = finiteTime(source.answerStartTime);
      const answerEndTime = finiteTime(source.answerEndTime);
      const questionStartTime = finiteTime(source.questionStartTime);
      const questionEndTime = finiteTime(source.questionEndTime);
      const questionId = text(source.questionId) || `legacy-question-${Math.trunc(questionIndex) + 1}`;
      const answerId = text(source.answerId) || `legacy-answer-${questionId}`;

      return {
        questionId,
        answerId,
        questionIndex: Math.max(0, Math.trunc(questionIndex)),
        questionText,
        questionStartTime,
        questionEndTime,
        answerStartTime,
        answerEndTime,
        answerText: text(source.answerText),
        followUps: Array.isArray(source.followUps) ? source.followUps : [],
        associationStatus:
          source.associationStatus === "matched" ||
          source.associationStatus === "single_question" ||
          source.associationStatus === "user_confirmed"
            ? source.associationStatus
            : "insufficient_timing",
      };
    })
    .filter((item): item is QuestionAnswerPair => item !== null)
    .sort((left, right) => left.questionIndex - right.questionIndex || left.questionId.localeCompare(right.questionId));
}

export function normalizeTimedTranscriptSegments(value: unknown): TimedTranscriptSegment[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item): TimedTranscriptSegment | null => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const source = item as Record<string, unknown>;
      const start = finiteTime(source.start);
      const end = finiteTime(source.end);
      const segmentText = text(source.text);
      if (!hasUsableRange(start, end) || !segmentText) return null;
      return { start: start as number, end: end as number, text: segmentText };
    })
    .filter((item): item is TimedTranscriptSegment => item !== null)
    .sort((left, right) => left.start - right.start || left.end - right.end);
}

export function associateTranscriptSegments(
  rawPairs: unknown,
  rawSegments: unknown,
  transcript: string
): QuestionAnswerPair[] {
  const pairs = normalizeQuestionAnswerPairs(rawPairs);
  const segments = normalizeTimedTranscriptSegments(rawSegments);
  if (pairs.length === 0) return [];

  if (pairs.length === 1 && !pairs[0].followUps?.length) {
    const pair = pairs[0];
    const fromSegments = segments.map((segment) => segment.text).join(" ").replace(/\s+/g, " ").trim();
    return [{
      ...pair,
      answerText: pair.associationStatus === "user_confirmed" && pair.answerText
        ? pair.answerText : fromSegments || transcript.trim() || pair.answerText,
      associationStatus: pair.associationStatus === "user_confirmed" ? "user_confirmed" : "single_question",
    }];
  }

  const timedPairIndexes = pairs
    .map((pair, index) => ({ pair, index }))
    .filter(({ pair }) => hasUsableRange(pair.answerStartTime, pair.answerEndTime));

  if (timedPairIndexes.length === 0) {
    return pairs.map((pair) => ({
      ...pair,
      associationStatus:
        pair.associationStatus === "user_confirmed" && pair.answerText
          ? "user_confirmed"
          : "insufficient_timing",
    }));
  }

  const assigned = pairs.map(() => [] as string[]);
  for (const segment of segments) {
    let candidate: { index: number; overlap: number; start: number; questionIndex: number } | null = null;
    for (const { pair, index } of timedPairIndexes) {
      const start = pair.answerStartTime as number;
      const end = pair.answerEndTime as number;
      const overlap = Math.min(end, segment.end) - Math.max(start, segment.start);
      if (overlap <= 0) continue;

      // Boundary ties go to the earlier answer range, then question order. This is
      // deterministic and avoids using asynchronous STT completion order.
      if (
        !candidate ||
        overlap > candidate.overlap ||
        (overlap === candidate.overlap &&
          (start < candidate.start ||
            (start === candidate.start && pair.questionIndex < candidate.questionIndex)))
      ) {
        candidate = { index, overlap, start, questionIndex: pair.questionIndex };
      }
    }
    if (candidate) assigned[candidate.index].push(segment.text);
  }

  return pairs.map((pair, index) => {
    const segmentText = assigned[index].join(" ").replace(/\s+/g, " ").trim();
    return {
      ...pair,
      answerText: segmentText || pair.answerText,
      associationStatus:
        pair.associationStatus === "user_confirmed" && pair.answerText
          ? "user_confirmed"
          : segmentText || pair.answerText
            ? "matched"
            : "insufficient_timing",
    };
  });
}
