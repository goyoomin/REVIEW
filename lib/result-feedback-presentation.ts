import { feedbackKey, feedbackList, uniqueFeedback } from "./question-feedback-view";
import { cleanFeedbackEvidence } from "./feedback-evidence-display";

type Plain = Record<string, unknown>;
const object = (v: unknown): Plain => v && typeof v === "object" && !Array.isArray(v) ? v as Plain : {};
const text = (v: unknown) => typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "";

/** Same exact-sentence allocation as the existing view, retaining paragraph gaps. */
export function allocateVisibleFeedback(groups: string[][]) {
  const seen = new Set<string>();
  return groups.map(group => uniqueFeedback(group.map(cleanFeedbackEvidence).filter(Boolean)).flatMap(value => {
    const parts = value.split(/((?<=[.!?。！？])\s+|\n+)/u);
    let remaining = "";
    for (let index = 0; index < parts.length; index += 2) {
      const sentence = parts[index], key = feedbackKey(sentence);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      remaining += (remaining ? parts[index - 1] || " " : "") + sentence;
    }
    return remaining.trim() ? [remaining.trim()] : [];
  }));
}

/** Keep a complete paragraph/sentence visible; only additional prose is folded. */
export function feedbackLead(value: string) {
  if (value.length <= 360) return { lead: value, detail: "" };
  const paragraph = /^(.*?\S)\n+(\s*\S[\s\S]*)$/u.exec(value);
  const sentence = /^([\s\S]*?[.!?。！？])\s+([\s\S]+)$/u.exec(value);
  const match = paragraph || sentence;
  return match ? { lead: match[1], detail: match[2].trim() } : { lead: value, detail: "" };
}

/** Read-only allocation of saved prose; no classification or generated assessment. */
export function overviewFeedback(record: Plain, ready: boolean) {
  if (!ready) return { summary: [], strengths: [], improvements: [], nextActions: [] };
  const result = object(record.resultAnalysis), feedback = object(record.feedback);
  const [summary, strengths, improvements, nextActions] = allocateVisibleFeedback([
    [text(result.summary) || text(feedback.summary)].filter(Boolean),
    uniqueFeedback([...feedbackList(result.strengths), ...feedbackList(feedback.strengths), text(feedback.strength)].filter(Boolean)),
    uniqueFeedback([...feedbackList(result.improvements), ...feedbackList(feedback.improvements), text(feedback.improvement)].filter(Boolean)),
    uniqueFeedback([...feedbackList(result.nextActions), ...feedbackList(feedback.nextPracticeTips), text(feedback.example)].filter(Boolean)),
  ]);
  return { summary, strengths, improvements, nextActions };
}

/** Long evidence is folded by the view, never replaced by a synthetic reference. */
export function conciseQuestionEvaluation(values: string[], answer: string) {
  void answer;
  return values.map(cleanFeedbackEvidence).filter(Boolean);
}
