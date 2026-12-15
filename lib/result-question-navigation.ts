type Question = { id: string };

export function questionFeedbackHref(questionId: string, index: number) {
  const query = new URLSearchParams({ tab: "questions", question: String(index), questionId });
  return `?${query}#question-${index}`;
}

export function selectedResultQuestion(questions: Question[], id?: string, index?: string) {
  const matched = id ? questions.findIndex(question => question.id === id) : -1;
  if (matched >= 0) return matched;
  const parsed = Number(index);
  return Number.isInteger(parsed) && parsed >= 0 && parsed < questions.length ? parsed : 0;
}
