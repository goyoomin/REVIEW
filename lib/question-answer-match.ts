const QUESTION_MATCH_STOPWORDS = new Set([
  "해주세요",
  "해주세요.",
  "말해주세요",
  "말해주세요.",
  "설명해주세요",
  "설명해",
  "설명",
  "말씀해주세요",
  "말씀",
  "무엇인가요",
  "무엇인가",
  "무엇",
  "어떻게",
  "왜",
  "관련",
  "대해",
  "대한",
  "본인",
  "경우",
  "가장",
  "최근",
  "있나요",
  "있다면",
  "있습니다",
  "해주세요?",
  "있나요?",
  "인가요",
  "인가요?",
  "질문",
]);

const QUESTION_HINTS: Array<{ pattern: RegExp; keywords: string[] }> = [
  { pattern: /자기소개/, keywords: ["안녕하세요", "저는", "지원", "경험", "강점", "성장"] },
  { pattern: /지원\s*동기|왜\s*지원|우리\s*회사|입사\s*이유/, keywords: ["지원", "동기", "회사", "관심", "기여", "입사"] },
  { pattern: /장점|강점/, keywords: ["장점", "강점", "역량", "잘하는", "강하다"] },
  { pattern: /단점|약점/, keywords: ["단점", "약점", "보완", "개선", "부족"] },
  { pattern: /프로젝트/, keywords: ["프로젝트", "협업", "담당", "개발", "구현", "진행"] },
  { pattern: /갈등|어려웠|문제|해결/, keywords: ["갈등", "문제", "해결", "어려움", "극복", "조율"] },
  { pattern: /5년\s*후|향후|미래|커리어/, keywords: ["5년", "미래", "목표", "성장", "커리어"] },
];

function normalizeForQuestionMatch(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractQuestionMatchTokens(text: string) {
  return normalizeForQuestionMatch(text)
    .split(" ")
    .map((item) => item.trim())
    .filter((item) => item.length >= 2 && !QUESTION_MATCH_STOPWORDS.has(item));
}

export function getQuestionMatchScore(question: string, transcript: string) {
  const normalizedQuestion = normalizeForQuestionMatch(question);
  const normalizedTranscript = normalizeForQuestionMatch(transcript);

  if (!normalizedQuestion || !normalizedTranscript) return 0;

  const questionTokens = extractQuestionMatchTokens(question);
  const transcriptTokens = new Set(extractQuestionMatchTokens(transcript));

  let score = 0;

  for (const token of questionTokens) {
    if (transcriptTokens.has(token)) {
      score += token.length >= 4 ? 3 : 2;
    }
  }

  for (const hint of QUESTION_HINTS) {
    if (!hint.pattern.test(question)) continue;
    const matchedHints = hint.keywords.filter((keyword) => normalizedTranscript.includes(keyword));
    score += matchedHints.length * 2.5;
  }

  if (normalizedQuestion.includes("지원") && normalizedTranscript.includes("지원")) score += 1.5;
  if (normalizedQuestion.includes("프로젝트") && normalizedTranscript.includes("프로젝트")) score += 2;
  if (normalizedQuestion.includes("갈등") && normalizedTranscript.includes("갈등")) score += 2;
  if (normalizedQuestion.includes("자기소개") && normalizedTranscript.includes("저는")) score += 1.5;

  return score;
}

/** Read-only lexical evidence using the same token and hint definitions as scoring. */
export function getQuestionMatchObservations(question: string, answer: string) {
  const tokens = new Set(extractQuestionMatchTokens(answer));
  const normalized = normalizeForQuestionMatch(answer);
  return {
    matchedTokens: [...new Set(extractQuestionMatchTokens(question).filter(token => tokens.has(token)))],
    matchedHints: [...new Set(QUESTION_HINTS.filter(hint => hint.pattern.test(question)).flatMap(hint => hint.keywords.filter(word => normalized.includes(word))))],
  };
}

export function findBestQuestionMatchIndex(questions: string[], transcript: string) {
  const normalizedTranscript = transcript.trim();
  if (!normalizedTranscript || questions.length === 0) return -1;

  const ranked = questions
    .map((question, index) => ({
      index,
      score: getQuestionMatchScore(question, normalizedTranscript),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  const second = ranked[1];

  if (!best || best.score < 3) return -1;
  if (second && best.score - second.score < 1.5) return -1;

  return best.index;
}

/**
 * Assigns each chronological answer block to at most one selected question.
 * The selected-question order is deliberately not part of the score, so an
 * interview answered in a different order still keeps the correct pairing.
 */
export function matchAnswerGroupsToQuestions(questions: string[], answerGroups: string[]) {
  if (questions.length === 0 || answerGroups.length === 0) {
    return answerGroups.map(() => -1);
  }

  const scoreMatrix = answerGroups.map((answer) =>
    questions.map((question) => getQuestionMatchScore(question, answer))
  );
  const states = new Map<number, { score: number; assignments: number[] }>();
  states.set(0, { score: 0, assignments: [] });

  for (let answerIndex = 0; answerIndex < answerGroups.length; answerIndex += 1) {
    const nextStates = new Map<number, { score: number; assignments: number[] }>();
    const update = (mask: number, candidate: { score: number; assignments: number[] }) => {
      const existing = nextStates.get(mask);
      if (!existing || candidate.score > existing.score) nextStates.set(mask, candidate);
    };

    for (const [mask, state] of states) {
      // An answer with no reliable evidence remains unassigned instead of being
      // forced into the question at the same ordinal position.
      update(mask, { score: state.score, assignments: [...state.assignments, -1] });

      for (let questionIndex = 0; questionIndex < questions.length; questionIndex += 1) {
        if ((mask & (1 << questionIndex)) !== 0) continue;
        const score = scoreMatrix[answerIndex][questionIndex];
        if (score < 3) continue;
        update(mask | (1 << questionIndex), {
          score: state.score + score,
          assignments: [...state.assignments, questionIndex],
        });
      }
    }

    states.clear();
    for (const [mask, state] of nextStates) states.set(mask, state);
  }

  const best = [...states.values()].sort(
    (left, right) => right.score - left.score || right.assignments.filter((item) => item >= 0).length - left.assignments.filter((item) => item >= 0).length
  )[0];
  return best?.assignments ?? answerGroups.map(() => -1);
}


/**
 * Match contiguous answers rather than classifying each sentence separately.
 * Each selected question can appear at most once, in any spoken order.
 */
export function groupUploadAnswers(questions: string[], transcript: string) {
  const text = transcript.trim();
  if (!text) return [];
  if (questions.length === 1) return [{ text, questionIndex: 0 }];
  if (questions.length === 0) return [{ text, questionIndex: -1 }];

  const sentences = text.split(/(?<=[.!?。！？])\s+|\n+/).map(value => value.trim()).filter(Boolean);
  const evidence = sentences.map(sentence => {
    const scores = questions.map(question => getQuestionMatchScore(question, sentence));
    const best = Math.max(...scores);
    return scores.map((score, index) => {
      const competitor = Math.max(0, ...scores.filter((_, other) => index !== other));
      return score === best && score >= 3 && score - competitor >= 1.5 ? score - competitor : 0;
    });
  });
  if (!evidence.some(scores => scores.some(Boolean))) return [{ text, questionIndex: -1 }];

  type Boundary = { index: number; questionIndex: number; previous: Boundary | null };
  type State = { score: number; used: number; boundary: Boundary };
  // A new answer needs more evidence than a weak keyword match in a continuation.
  const switchCost = 4;
  let states = new Map<number, State>();
  for (let index = 0; index < sentences.length; index++) {
    const next = new Map<number, State>();
    const save = (state: State) => {
      const key = state.used * questions.length + state.boundary.questionIndex;
      if (!next.has(key) || state.score > next.get(key)!.score) next.set(key, state);
    };

    for (const state of states.values()) {
      save({ ...state, score: state.score + evidence[index][state.boundary.questionIndex] });
    }

    for (const [questionIndex, score] of evidence[index].entries()) {
      if (!score) continue;
      const bit = 1 << questionIndex;
      for (const state of states.values()) {
        if (state.used & bit) continue;
        save({
          score: state.score + score - switchCost,
          used: state.used | bit,
          boundary: { index, questionIndex, previous: state.boundary },
        });
      }
      // A later first match may be stronger than an incidental opening keyword.
      save({ score, used: bit, boundary: { index: 0, questionIndex, previous: null } });
    }
    states = next;
  }

  const best = [...states.values()].reduce((left, right) => right.score > left.score ? right : left);
  const groups: { text: string; questionIndex: number }[] = [];
  let end = sentences.length;
  for (let boundary: Boundary | null = best.boundary; boundary; boundary = boundary.previous) {
    groups.push({ text: sentences.slice(boundary.index, end).join(" "), questionIndex: boundary.questionIndex });
    end = boundary.index;
  }
  return groups.reverse();
}
