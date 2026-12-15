import { cleanFeedbackEvidence } from "./feedback-evidence-display";

type Plain = Record<string, unknown>;
const object = (v: unknown): Plain => v && typeof v === "object" && !Array.isArray(v) ? v as Plain : {};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
export const feedbackKey = (v: string) => v.normalize("NFKC").replace(/\s+/g, " ").trim().replace(/[.!?。！？]+$/u, "").toLowerCase();
export const feedbackList = (v: unknown): string[] => Array.isArray(v) ? v.map(text).filter(Boolean) : [];
const list = (v: unknown): Plain[] => Array.isArray(v) ? v.map(object) : [];
const index = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
const sameText = (a: unknown, b: unknown) => Boolean(text(a) && text(b)) && feedbackKey(text(a)) === feedbackKey(text(b));
export const uniqueFeedback = (values: string[]) => values.filter((v, i) => v && values.findIndex(other => feedbackKey(other) === feedbackKey(v)) === i);

/** Narrative matching only. Never changes stored IDs, answers or numeric scores.
 * Empty/duplicate IDs cannot win a first-match search. Ambiguous text/index
 * combinations remain unassigned instead of borrowing another answer's prose.
 */
export function matchQuestionFeedback(entry: Plain, all: Plain[], candidates: Plain[]): Plain | null {
  const id = text(entry.questionId);
  if (id && all.filter(item => text(item.questionId) === id).length === 1) {
    const hits = candidates.filter(item => text(item.questionId) === id);
    if (hits.length === 1) return text(hits[0].questionText) && text(entry.questionText) && !sameText(hits[0].questionText, entry.questionText) ? null : hits[0];
    if (hits.length > 1) return null;
  }
  const hits = candidates.filter(item => sameText(item.questionText, entry.questionText));
  const targetHits = all.filter(item => sameText(item.questionText, entry.questionText));
  if (hits.length === 1 && targetHits.length === 1) return hits[0];
  const position = index(entry.questionIndex);
  if (position === null || all.filter(item => index(item.questionIndex) === position).length !== 1) return null;
  const exact = hits.filter(item => index(item.questionIndex) === position);
  return exact.length === 1 ? exact[0] : null;
}

export function questionFeedbackView(record: Plain, entry: Plain, all: Plain[]) {
  const canonical = matchQuestionFeedback(entry, all, list(object(record.resultAnalysis).questionResults)) ?? {};
  const legacy = matchQuestionFeedback(entry, all, list(object(record.feedback).questionFeedbacks)) ?? {};
  const evaluation = uniqueFeedback([cleanFeedbackEvidence(text(legacy.feedback))].filter(Boolean));
  // A copied general evaluation cannot certify a strength. Preserve it under
  // evaluation; never use sentiment guessing to reclassify legacy prose.
  const independent = uniqueFeedback(feedbackList(canonical.strengths).map(cleanFeedbackEvidence).filter(Boolean)).filter(value => !evaluation.some(other => feedbackKey(value) === feedbackKey(other)));
  // If the general source was lost, a legacy copied evaluation and an original
  // strength cannot be distinguished. Keep the prose with a neutral label.
  const strengths = evaluation.length ? independent : [];
  const unclassified = evaluation.length ? [] : independent;
  const improvements = uniqueFeedback([...feedbackList(canonical.improvements), text(legacy.improvement)].map(cleanFeedbackEvidence).filter(Boolean));
  return { evaluation, strengths, unclassified, improvements, matched: Object.keys(canonical).length > 0 || Object.keys(legacy).length > 0 };
}

export function unassignedQuestionFeedback(record: Plain, all: Plain[]) {
  return uniqueFeedback([list(object(record.resultAnalysis).questionResults), list(object(record.feedback).questionFeedbacks)].flatMap(candidates =>
    candidates.filter(candidate => !all.some(entry => matchQuestionFeedback(entry, all, candidates) === candidate)).flatMap(candidate =>
      [text(candidate.feedback), ...feedbackList(candidate.strengths), ...feedbackList(candidate.improvements), text(candidate.improvement)].filter(Boolean)
    )
  ));
}

/** One home for each exact sentence; original storage remains untouched. */
export function allocateFeedback(groups: string[][]): string[][] {
  const seen = new Set<string>();
  return groups.map(group => uniqueFeedback(group).flatMap(value => {
    const sentences = value.split(/(?<=[.!?。！？])\s+|\n+/).filter(Boolean);
    const remaining = sentences.filter(sentence => { const key = feedbackKey(sentence); if (seen.has(key)) return false; seen.add(key); return true; });
    return remaining.length ? [remaining.join(" ")] : [];
  }));
}

/** Quotes must occur in this answer. A practice outline is a reading aid,
 * never an improved answer or a claim that a particular element was missing. */
export function questionReviewGuide(question: string, answer: string, evaluation: string[], improvements: string[]) {
  const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();
  const quotes = uniqueFeedback(evaluation.flatMap(value => [...value.matchAll(/[“「]([^”」]{6,160})[”」]|"([^"\n]{6,160})"/gu)].map(match => match[1] || match[2])))
    .filter(quote => normalize(answer).includes(normalize(quote)));
  if (!answer.trim() || !improvements.length) return { quotes, outline: null };
  const outline = /갈등|문제|해결|어려웠|실패/.test(question) ? "문제 상황 → 원인과 판단 근거 → 내가 한 행동 → 실제 결과·배운 점"
    : /지원\s*동기|왜\s*지원|입사\s*이유|우리\s*회사/.test(question) ? "지원 이유 → 내 실제 경험과의 연결 → 지원 직무에서의 활용"
    : /자기소개/.test(question) ? "나를 소개하는 핵심 한 문장 → 관련 경험 한 가지 → 직무와의 연결"
    : /프로젝트|경험|협업/.test(question) ? "경험의 배경 → 내가 맡은 역할 → 행동과 선택 이유 → 실제 결과"
    : /단점|약점/.test(question) ? "내가 확인한 보완점 → 실제 상황 → 개선을 위해 한 행동과 변화"
    : "질문에 대한 결론 → 실제 경험·근거 → 질문과 연결한 마무리";
  return { quotes, outline };
}
