import type { FeedbackGenerationInput, FeedbackQaPair } from "./feedback";
import type { NarrativeOrigin, NarrativeProvenance } from "./feedback-origin";
import { ANALYSIS_VERSIONS } from "./analysis/versions";
import { hasMeaningfulInterviewAnswer } from "./stt-transcript-quality";

type Plain = Record<string, unknown>;
const object = (v: unknown): Plain => v && typeof v === "object" && !Array.isArray(v) ? v as Plain : {};
const text = (v: unknown) => typeof v === "string" ? v.trim() : "";
const key = (v: string) => v.normalize("NFKC").replace(/\s+/g, " ").trim().replace(/[.!?。！？]+$/u, "").toLowerCase();
const normalized = (v: string) => v.replace(/\s+/g, " ").trim();
const unique = (v: string[]) => v.filter((s, i) => v.findIndex(other => key(other) === key(s)) === i);
const origin = (source: NarrativeOrigin["source"], validation: NarrativeOrigin["validation"], reasons: string[] = []): NarrativeOrigin => ({ source, validation, reasons: [...new Set(reasons)] });
const badInference = /(?:자신감|성격|감정).{0,10}(?:부족|소심|불안|확인됩니다|보입니다)|합격\s*(?:확률|가능성).{0,10}(?:높|낮|확실)|종합\s*점수에\s*가장\s*큰\s*영향|속도\s*변화가\s*(?:큽|크|심)/;
const negativeStrength = /부족|미흡|못했|못합|하지\s*않|없습니다|불명확|보완해야|개선해야|needs? improvement|insufficient|failed|lacks?\b/i;
const generic = /^(?:좋은 답변입니다|잘했습니다|더 구체적으로 답변하세요|결론부터 말하세요|좋은 경험입니다)[.!\s]*$/;
const quotes = (v: string) => [...v.matchAll(/[“「『"']([^”」』"'\n]{2,500})[”」』"']/g)].map(match => match[1]);
const numericTokens = (v: string) => v.match(/\d+(?:[.,]\d+)?%?/g) ?? [];
// Numeric facts only; do not stringify URLs, provider tokens, or arbitrary input objects.
function observedNumbers(value: unknown, depth = 0): string[] {
  if (depth > 5) return [];
  if (typeof value === "number" && Number.isFinite(value)) return [String(value)];
  return Object.values(object(value)).flatMap(item => observedNumbers(item, depth + 1));
}
export const MAX_NARRATIVE_RESPONSE_CHARS = 128_000;

export function narrativeQuestions(input: FeedbackGenerationInput) {
  const pairs: FeedbackQaPair[] = input.qaPairs?.length ? input.qaPairs : (input.questions?.length ? input.questions : input.question ? [input.question] : []).map((questionText, questionIndex, all) => ({ questionText, questionIndex, answerText: all.length === 1 ? input.transcript : "" }));
  return pairs.map((pair, position) => {
    const questionIndex = typeof pair.questionIndex === "number" && Number.isInteger(pair.questionIndex) && pair.questionIndex >= 0 ? pair.questionIndex : position;
    const verified = pair.associationStatus !== "insufficient_timing" && text(pair.questionText).length > 0 && hasMeaningfulInterviewAnswer(text(pair.answerText));
    return { questionIndex, questionId: text(pair.questionId), questionText: text(pair.questionText), answerText: text(pair.answerText), verified };
  }).map((pair, _, all) => ({ ...pair, verified: pair.verified && all.filter(other => other.questionIndex === pair.questionIndex).length === 1 }));
}

/** Deterministic, descriptive fallback. No new numeric evaluation and no model call. */
export function fallbackQuestionNarrative(pair: ReturnType<typeof narrativeQuestions>[number]) {
  if (!pair.verified) return { feedback: pair.answerText ? "답변 연결을 확인할 수 없어 이 질문의 구체적인 평가를 보류합니다." : "이 질문에 연결된 답변을 확인하지 못했습니다.", improvement: "질문과 연결된 답변 원문을 먼저 확인해 주세요." };
  const questionType = /지원.*동기|왜.*지원/.test(pair.questionText) ? "지원 동기" : /자기소개/.test(pair.questionText) ? "자기소개" : /갈등|협업|팀/.test(pair.questionText) ? "협업 경험" : /프로젝트|문제.*해결/.test(pair.questionText) ? "경험 설명" : "선택한 질문";
  const quote = pair.answerText.slice(0, 80);
  const actions: Record<string, string> = {
    "지원 동기": "연습 가이드: 답변에 적은 지원 이유와 실제 경험을 연결해 다시 설명해 보세요.",
    "자기소개": "연습 가이드: 소개한 경험 중 질문과 관련된 한 가지를 선택해 마무리해 보세요.",
    "협업 경험": "연습 가이드: 답변에 나온 상황에서 본인이 한 선택과 그 이유를 구분해 보세요.",
    "경험 설명": "연습 가이드: 원문에 있는 행동과 결과를 각각 구분해 다시 말해 보세요.",
    "선택한 질문": "연습 가이드: 질문이 요구한 내용과 원문에서 답한 내용을 나란히 확인해 보세요.",
  };
  return { feedback: `원문 기반 기본 안내 · ${questionType}: “${quote}”${pair.answerText.length > 80 ? "…" : ""} 부분을 확인했습니다. 구체적인 평가가 검증되지 않아 답변의 우수성이나 부족한 점을 단정하지 않습니다.`, improvement: actions[questionType] };
}

export function fallbackNarrative(input: FeedbackGenerationInput) {
  const pairs = narrativeQuestions(input), available = pairs.filter(pair => pair.verified);
  const source = available.length ? available.map(pair => pair.answerText).join("\n") : input.transcript;
  const meaningful = hasMeaningfulInterviewAnswer(source);
  const strengths: string[] = [];
  return {
    summary: meaningful ? `원문 기반 기본 안내입니다. 질문별로 확인 가능한 답변 ${available.length}개를 기준으로 내용을 점검할 수 있습니다. 구체적인 평가가 검증되지 않은 부분은 단정하지 않습니다.` : "평가 가능한 답변 원문이 없어 구체적인 피드백 생성을 보류합니다.",
    strengths,
    improvements: meaningful ? ["원문 기반 점검 안내: 선택한 질문의 요구와 실제 답변 내용을 비교해 보세요. 원문 확인만으로 부족한 역량을 단정하지 않습니다."] : [],
    nextPracticeTips: meaningful ? ["현재 답변을 녹음해서 듣고, 질문에 직접 답한 부분을 표시해 보세요."] : ["평가할 수 있는 답변을 준비한 뒤 다시 연습해 보세요."],
    questions: pairs.map(fallbackQuestionNarrative),
  };
}

type Candidate = { value: string | null; reasons: string[]; evidence: boolean };
function validateText(value: unknown, source: string, options: { max: number; allowEmpty?: boolean; strength?: boolean; facts?: boolean; requireEvidence?: boolean }): Candidate {
  if (typeof value !== "string") return { value: null, reasons: [value === undefined ? "MISSING" : "INVALID_TYPE"], evidence: false };
  const v = value.trim();
  if (!v) return { value: options.allowEmpty ? "" : null, reasons: options.allowEmpty ? [] : ["EMPTY"], evidence: false };
  const reasons: string[] = [];
  if (v.length < 12 || v.length > options.max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) reasons.push("INVALID_LENGTH_OR_CONTROL");
  if (badInference.test(v)) reasons.push("UNSUPPORTED_INFERENCE");
  if (options.strength && negativeStrength.test(v)) reasons.push("NEGATIVE_STRENGTH");
  if (generic.test(v)) reasons.push("GENERIC_ONLY");
  const cited = quotes(v), evidence = cited.some(quote => quote.length >= 6 && normalized(source).includes(normalized(quote)));
  if (cited.some(quote => !normalized(source).includes(normalized(quote)))) reasons.push("UNVERIFIED_QUOTE");
  if (options.requireEvidence && !evidence) reasons.push("EVIDENCE_REQUIRED");
  const observed = new Set(numericTokens(source));
  if (options.facts && numericTokens(v).some(token => !observed.has(token))) reasons.push("UNSUPPORTED_NUMBER");
  return { value: reasons.length ? null : v, reasons, evidence };
}

/** Local validation only. Exact duplicate detection is not a semantic verdict. */
export function normalizeNarrative(parsed: unknown, input: FeedbackGenerationInput) {
  const data = { ...object(parsed) }, fallback = fallbackNarrative(input), pairs = narrativeQuestions(input);
  const source = [input.transcript, ...pairs.filter(pair => pair.verified).map(pair => pair.answerText)].join("\n");
  const metadata: NarrativeProvenance = { schemaVersion: 1, version: ANALYSIS_VERSIONS.feedbackValidation, mode: "RULES", fields: {}, questions: [] };
  const used = new Set<string>();
  const voiceNumbers = [input.speakingSpeed, input.fillerWord, input.silenceAnalysis, input.silenceTime].flatMap(value => observedNumbers(value));
  const nonverbalNumbers = observedNumbers(input.nonverbal);
  const scalar = (name: string, alternative: string, allowEmpty = false, facts = true) => {
    const measured = name === "voiceFeedback" ? voiceNumbers : name === "nonverbalFeedback" ? nonverbalNumbers : [...voiceNumbers, ...nonverbalNumbers];
    const checked = validateText(data[name], `${source}\n${measured.join(" ")}`, { max: name === "summary" ? 1200 : 2000, allowEmpty, facts });
    const accepted = checked.value !== null && (!checked.value || !used.has(key(checked.value)));
    metadata.fields[name] = origin(accepted ? "OPENAI" : "RULES", accepted ? checked.value ? "ACCEPTED" : "EMPTY_ALLOWED" : checked.reasons.includes("MISSING") ? "FALLBACK" : "REJECTED", accepted ? [] : checked.reasons.length ? checked.reasons : ["DUPLICATE_FIELD"]);
    if (accepted && checked.value) used.add(key(checked.value));
    return accepted ? checked.value! : alternative;
  };
  const array = (name: string, alternative: string[], strength = false) => {
    const raw = data[name];
    if (!Array.isArray(raw) || raw.length > 6) {
      metadata.fields[name] = origin("RULES", raw === undefined ? "FALLBACK" : "REJECTED", [raw === undefined ? "MISSING" : "INVALID_ARRAY"]); return alternative;
    }
    // Keep the existing terminal-feedback/reuse contract without inventing a deficit.
    // Empty strengths are legitimate; absent advice uses a neutral review guide.
    if (!raw.length && name !== "strengths") {
      metadata.fields[name] = origin("RULES", "FALLBACK", ["EMPTY"]);
      return alternative;
    }
    const factSource = strength ? source : `${source}\n${[...voiceNumbers, ...nonverbalNumbers].join(" ")}`;
    const checked = raw.map(item => validateText(item, factSource, { max: 1000, strength, facts: true, requireEvidence: strength }));
    const values = unique(checked.flatMap(item => item.value && !used.has(key(item.value)) ? [item.value] : []));
    const reasons = checked.flatMap(item => item.reasons);
    if (raw.length && !values.length) {
      metadata.fields[name] = origin("RULES", "REJECTED", reasons.length ? reasons : ["DUPLICATE_FIELD"]); return alternative;
    }
    metadata.fields[name] = origin("OPENAI", !raw.length ? "EMPTY_ALLOWED" : reasons.length || values.length !== raw.length ? "PARTIAL" : "ACCEPTED", reasons);
    values.forEach(value => used.add(key(value))); return values;
  };
  const hasSource = hasMeaningfulInterviewAnswer(source);
  if (!hasSource) for (const field of Object.keys(data)) delete data[field];
  const summary = scalar("summary", fallback.summary);
  const strengths = array("strengths", fallback.strengths, true);
  const improvements = array("improvements", fallback.improvements);
  const nextPracticeTips = array("nextPracticeTips", fallback.nextPracticeTips);
  if (!voiceNumbers.length && data.voiceFeedback) data.voiceFeedback = null;
  if (!nonverbalNumbers.length && data.nonverbalFeedback) data.nonverbalFeedback = null;
  const voiceFeedback = scalar("voiceFeedback", "저장된 음성 지표의 확인 범위에서만 해석해 주세요.", true);
  const nonverbalFeedback = scalar("nonverbalFeedback", "비언어 측정값이 없거나 신뢰도가 낮으면 구체적인 해석을 보류합니다.", true);
  const rawQuestions = Array.isArray(data.questionFeedbacks) && data.questionFeedbacks.length <= 50 ? data.questionFeedbacks.map(object) : [];
  const mapped = rawQuestions.map(candidate => {
    const id = text(candidate.questionId);
    const matches = id ? pairs.filter(pair => pair.questionId === id) : pairs.filter(pair => typeof candidate.questionIndex === "number" && Number.isInteger(candidate.questionIndex) && pair.questionIndex === candidate.questionIndex && text(candidate.questionText) === pair.questionText);
    if (matches.length !== 1) return null;
    const pair = matches[0];
    if (candidate.questionIndex !== undefined && candidate.questionIndex !== pair.questionIndex || text(candidate.questionText) && text(candidate.questionText) !== pair.questionText) return null;
    return pair;
  });
  const questionFeedbacks = pairs.map((pair, position) => {
    const positions = mapped.flatMap((target, i) => target === pair ? [i] : []);
    const candidate = positions.length === 1 ? rawQuestions[positions[0]] : {};
    const evidenceQuote = text(candidate.evidenceQuote);
    const feedback = validateText(candidate.feedback, pair.answerText, { max: 1600, facts: true, requireEvidence: false });
    const improvement = validateText(candidate.improvement, pair.answerText, { max: 1200, facts: true });
    const evidence = evidenceQuote && evidenceQuote.length >= 6 && evidenceQuote.length <= 160 && normalized(pair.answerText).includes(normalized(evidenceQuote));
    const evidenceBad = Boolean(evidenceQuote) && !evidence;
    const grounded = evidence || feedback.evidence;
    const usable = pair.verified && positions.length === 1 && !evidenceBad && grounded;
    const commonReasons = !pair.verified ? ["ANSWER_UNCONFIRMED"] : positions.length !== 1 ? [positions.length ? "DUPLICATE_QUESTION" : "QUESTION_MISSING_OR_MISMATCHED"] : evidenceBad ? ["UNVERIFIED_QUOTE"] : !grounded ? ["EVIDENCE_REQUIRED"] : [];
    const acceptedFeedback = usable && feedback.value !== null;
    const acceptedImprovement = usable && improvement.value !== null;
    metadata.questions.push({ questionIndex: pair.questionIndex,
      feedback: origin(acceptedFeedback ? "OPENAI" : "RULES", acceptedFeedback ? "ACCEPTED" : "REJECTED", [...commonReasons, ...feedback.reasons]),
      improvement: origin(acceptedImprovement ? "OPENAI" : "RULES", acceptedImprovement ? "ACCEPTED" : "REJECTED", [...commonReasons, ...improvement.reasons]),
      evidence: evidenceBad ? "REJECTED" : grounded && pair.verified ? "MATCHED" : "ABSENT", association: pair.verified ? "VERIFIED" : "UNVERIFIED" });
    return { questionIndex: pair.questionIndex, questionText: pair.questionText, feedback: acceptedFeedback ? feedback.value! + (feedback.evidence ? "" : ` 근거: “${evidenceQuote}”`) : fallback.questions[position].feedback, improvement: acceptedImprovement ? improvement.value! : fallback.questions[position].improvement };
  });
  const questionOrigins = metadata.questions.flatMap(item => [item.feedback, item.improvement]);
  metadata.fields.questionFeedbacks = origin(questionOrigins.some(item => item.source === "OPENAI") ? "OPENAI" : pairs.length ? "RULES" : Array.isArray(data.questionFeedbacks) ? "OPENAI" : "RULES", questionOrigins.some(item => item.source === "RULES") ? "PARTIAL" : "ACCEPTED", rawQuestions.length !== pairs.length ? ["QUESTION_COVERAGE"] : []);
  if (!pairs.length) {
    const validEmpty = Array.isArray(data.questionFeedbacks) && data.questionFeedbacks.length === 0;
    metadata.fields.questionFeedbacks = origin(validEmpty ? "OPENAI" : "RULES", validEmpty ? "EMPTY_ALLOWED" : data.questionFeedbacks === undefined ? "FALLBACK" : "REJECTED", validEmpty ? [] : [data.questionFeedbacks === undefined ? "MISSING" : "UNEXPECTED_QUESTION_FEEDBACK"]);
  }
  for (const [alias, from] of [["strength", "strengths"], ["improvement", "improvements"], ["example", "nextPracticeTips"]]) metadata.fields[alias] = { ...metadata.fields[from], derivedFrom: from };
  const origins = [...Object.entries(metadata.fields).filter(([field]) => !["strength", "improvement", "example", ...(pairs.length ? ["questionFeedbacks"] : [])].includes(field)).map(([, value]) => value), ...questionOrigins];
  const anyOpenAI = origins.some(item => item.source === "OPENAI" && item.validation !== "EMPTY_ALLOWED");
  metadata.mode = anyOpenAI ? origins.some(item => item.source === "RULES") ? "MIXED" : "OPENAI" : "RULES";
  return { summary, strengths, improvements, nextPracticeTips, voiceFeedback, nonverbalFeedback, questionFeedbacks, metadata };
}

