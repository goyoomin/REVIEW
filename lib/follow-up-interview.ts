import { hasMeaningfulInterviewAnswer } from "@/lib/stt-transcript-quality"

export const FOLLOW_UP_MODES = ["basic", "practice", "deep", "pressure"] as const
export type FollowUpMode = (typeof FOLLOW_UP_MODES)[number]
export type FollowUpReason =
  | "missing_metric"
  | "unclear_role"
  | "missing_reasoning"
  | "weak_job_connection"
  | "needs_deeper_validation"
  | "too_abstract"
  | "none"

export type FollowUpNeed = {
  shouldAskFollowUp: boolean
  reason: FollowUpReason
  question: string | null
}

export type FollowUpEvaluation = {
  status: "evaluated" | "insufficient"
  message: string
  overallScore: number | null
  directness: { score: number | null; evidence: string }
  evidence: { score: number | null; evidence: string }
  reasoning: { score: number | null; evidence: string }
  consistency: { score: number | null; evidence: string }
  delivery: { score: number | null; evidence: string }
  feedback: string
}

const METRIC = /\d+(?:\.\d+)?\s*(?:%|퍼센트|명|건|개|배|초|분|시간|원|만원|억)/i
const ROLE = /제가|저는|제 역할|담당|주도|구현|설계|분석|개발|기획|운영|조율/i
const REASONING = /이유|근거|때문|판단|비교|선택|대안|우선순위/i
const ABSTRACT = /열심히|최선을|많이 성장|성공적으로|크게 개선|잘 했|노력했/i
const PROJECT = /프로젝트|경험|성과|개선|문제|갈등|협업|기술|개발/i
const JOB = /지원 동기|지원한 이유|지원.*직무|회사/i

export function getFollowUpLimit(mode: FollowUpMode) {
  if (mode === "practice") return 1
  if (mode === "deep") return 2
  if (mode === "pressure") return 2
  return 0
}

function normalize(text: string) {
  return text.replace(/\s+/g, " ").trim()
}

export function duplicateQuestion(question: string, used: string[]) {
  const key = normalize(question).replace(/[^\p{L}\p{N}]/gu, "")
  return used.some((item) => {
    const other = normalize(item).replace(/[^\p{L}\p{N}]/gu, "")
    return Boolean(key && other) && (key === other || (Math.min(key.length, other.length) > 8 && (key.includes(other) || other.includes(key))))
  })
}

function getContextualFollowUp(question: string, answer: string) {
  if (/\d+\s*년\s*(?:후|뒤)|장래|커리어|어떤.{0,12}(?:성장|되고 싶)/i.test(question)) {
    if (/후배|멘토|코칭/.test(answer)) return "후배 개발자가 막히는 부분을 어떻게 파악하고 도와주시겠어요?"
    if (/안정성|장애|운영/.test(answer)) return "서비스 안정성을 책임지기 위해 입사 초기에 어떤 시스템이나 운영 흐름부터 파악하시겠어요?"
    if (/성장|학습|배우|역량|목표/.test(answer)) return "그 목표에 가까워지기 위해 입사 후 가장 먼저 어떤 실무 경험을 쌓으시겠어요?"
  }
  if (JOB.test(question) && /관심|동기|기여|서비스|역량/.test(answer)) return "말씀하신 지원 이유가 이 직무에서 해보고 싶은 어떤 일과 연결되나요?"
  if (/자기\s*소개|강점|장점/.test(question)) return "지금 소개하신 관심사나 강점이 드러나는 실제 사례 한 가지를 말씀해 주시겠어요?"
  if (/갈등|협업|조율|팀/.test(question + " " + answer)) return "팀과 해결하는 과정에서 본인이 제안하거나 직접 맡은 일은 무엇인가요?"
  if (METRIC.test(answer)) return "말씀하신 결과를 확인할 때 어떤 조건이나 기준으로 이전과 비교하셨나요?"
  if (PROJECT.test(question) && /문제|원인|해결/.test(answer)) return "문제를 발견한 뒤 원인이나 해결 방향을 확인하기 위해 가장 먼저 무엇을 하셨나요?"
  if (PROJECT.test(question) && /담당|구현|설계|개발/.test(answer)) return "직접 수행한 작업 중 결과에 가장 영향을 준 행동은 무엇이었나요?"
  return null
}

const quoteCues: Array<[RegExp, RegExp]> = [
  [/후배|멘토/, /후배|멘토|코칭/],
  [/안정성|운영 흐름/, /안정성|장애|운영/],
  [/목표|실무 경험/, /목표|성장|학습|배우|역량/],
  [/지원 이유|직무에서/, /지원|관심|기여|동기/],
  [/관심사|강점/, /관심|강점|장점|좋아/],
  [/역할|직접 맡|직접 수행/, /담당|주도|구현|설계|조율|맡/],
  [/수치|성과|결과|비교/, /성과|개선|향상|증가|감소|성능|줄였|높였|늘었/],
  [/문제|원인/, /문제|원인|오류|해결/],
  [/근거|판단|선택/, /판단|선택|도입|변경|결정|검증|근거/],
  [/근거|판단/, /성과|개선|향상|감소|해결/],
]

function quoteFollowUpEvidence(answer: string, followUp: string) {
  const clauses = answer.split(/(?<=[.!?。！？])\s+|\s*[,;]\s*/u).map(part => part.trim()).filter(Boolean)
  for (const [questionCue, answerCue] of quoteCues) {
    if (!questionCue.test(followUp)) continue
    const clause = clauses.find(part => answerCue.test(part))
    if (!clause) continue
    if (clause.length <= 70) return clause.replace(/[.!?。！？]+$/u, "")
    const match = answerCue.exec(clause)
    const start = Math.max(0, (match?.index ?? 0) - 24)
    const excerpt = clause.slice(start, start + 70).trim()
    return `${start > 0 ? "…" : ""}${excerpt}${start + 70 < clause.length ? "…" : ""}`
  }
  return clauses.length === 1 && clauses[0].length <= 70 ? clauses[0] : null
}

export function analyzeFollowUpNeed(input: {
  question: string
  answer: string
  mode: FollowUpMode
  usedQuestions?: string[]
  count?: number
}): FollowUpNeed {
  const answer = normalize(input.answer)
  const usedQuestions = input.usedQuestions ?? []
  if (getFollowUpLimit(input.mode) === 0 || Math.max(input.count ?? 0, usedQuestions.length) >= getFollowUpLimit(input.mode)) {
    return { shouldAskFollowUp: false, reason: "none", question: null }
  }
  if (!hasMeaningfulInterviewAnswer(answer)) {
    return { shouldAskFollowUp: false, reason: "none", question: null }
  }

  let reason: FollowUpReason = "none"
  let question: string | null = null
  if (input.mode === "pressure") {
    reason = "needs_deeper_validation"
    question = (input.count ?? usedQuestions.length) === 0
      ? "그 판단을 뒷받침하는 확인 가능한 근거는 무엇이며, 다른 원인으로도 설명될 가능성은 어떻게 검증했나요?"
      : "방금 제시한 근거가 성립하지 않는 조건에서도 같은 판단을 유지하겠습니까? 판단을 바꿀 기준을 설명해 주세요."
  } else if (answer.length < 24) {
    reason = "too_abstract"; question = "방금 말씀하신 내용을 구체적인 경험이나 이유와 함께 조금 더 설명해 주시겠어요?"
  } else if (JOB.test(input.question) && !/직무|회사|기여|역량|서비스/i.test(answer)) {
    reason = "weak_job_connection"; question = "이 경험이 지원한 직무에서 어떤 방식으로 도움이 된다고 생각하시나요?"
  } else if (/(성과|개선|향상|증가|감소|성능)/i.test(answer) && !METRIC.test(answer) && !/\d+\s*년\s*(?:후|뒤)|장래|커리어/.test(input.question)) {
    reason = "missing_metric"; question = "말씀하신 성과를 입증할 수 있는 구체적인 수치나 결과는 무엇인가요?"
  } else if (PROJECT.test(input.question) && !ROLE.test(answer)) {
    reason = "unclear_role"; question = "그 과정에서 본인이 직접 맡아 수행한 역할은 무엇이었나요?"
  } else if (/(선택|사용|도입|변경|결정)/i.test(answer) && !REASONING.test(answer)) {
    reason = "missing_reasoning"; question = "여러 방법 중 그 방식을 선택한 판단 근거는 무엇이었나요?"
  } else if (ABSTRACT.test(answer)) {
    reason = "too_abstract"; question = "그 내용을 행동과 결과가 드러나는 한 가지 사례로 설명해 주시겠어요?"
  } else if (input.mode !== "practice") {
    question = getContextualFollowUp(input.question, answer)
    if (question) reason = "needs_deeper_validation"
  }
  const contextualize = (text: string) => {
    const excerpt = quoteFollowUpEvidence(input.answer, text)
    return excerpt ? `“${excerpt}”라고 말씀하셨습니다. ${text}` : text
  }
  if (question) question = contextualize(question)
  if (question && duplicateQuestion(question, usedQuestions) && input.mode !== "practice") {
    reason = "needs_deeper_validation"
    question = contextualize(input.mode === "pressure"
      ? "그 근거의 한계나 반례가 확인되면 판단을 어떻게 바꾸겠습니까?"
      : "같은 상황을 다시 만난다면 무엇을 바꾸고 싶으며, 그 이유는 무엇인가요?")
  }
  if (!question || duplicateQuestion(question, usedQuestions)) return { shouldAskFollowUp: false, reason: "none", question: null }
  return { shouldAskFollowUp: true, reason, question }
}

function score(condition: boolean, yes: number, no: number) { return condition ? yes : no }

export function evaluateFollowUpAnswer(input: { originalAnswer: string; followUpQuestion: string; answer: string }): FollowUpEvaluation {
  const answer = normalize(input.answer)
  if (answer.length < 24 || !hasMeaningfulInterviewAnswer(answer)) {
    const unavailable = { score: null, evidence: "답변 내용이 충분하지 않아 판단하지 않았습니다." }
    return { status: "insufficient", message: "답변 내용이 충분하지 않아 꼬리질문 대응 점수를 계산하지 않았습니다.", overallScore: null, directness: unavailable, evidence: unavailable, reasoning: unavailable, consistency: unavailable, delivery: unavailable, feedback: "다음 연습에서는 질문의 핵심에 답한 뒤 역할·행동·결과를 한 문장씩 덧붙여 보세요." }
  }
  const directness = score(answer.length >= 45, 82, 68)
  const evidence = score(METRIC.test(answer) || ROLE.test(answer), 86, 62)
  const reasoning = score(REASONING.test(answer), 84, 64)
  const consistency = score(/제가|저는|프로젝트|역할|결과/i.test(answer), 82, 70)
  const delivery = score(!/\b(음|어)\b/.test(answer) && answer.length >= 30, 85, 72)
  const overallScore = Math.round(directness * .3 + evidence * .3 + reasoning * .2 + consistency * .15 + delivery * .05)
  return {
    status: "evaluated", message: "꼬리질문 답변을 별도 검증 대응 지표로 평가했습니다.", overallScore,
    directness: { score: directness, evidence: "추가 질문의 핵심을 직접 설명했습니다." },
    evidence: { score: evidence, evidence: evidence >= 80 ? "역할 또는 수치·결과 근거가 포함되었습니다." : "수치나 본인 역할 근거를 더 구체화해 보세요." },
    reasoning: { score: reasoning, evidence: reasoning >= 80 ? "선택과 판단 근거를 설명했습니다." : "해당 방법을 선택한 이유를 덧붙이면 좋습니다." },
    consistency: { score: consistency, evidence: "원 답변에서 말한 경험의 맥락과 연결해 답했습니다." },
    delivery: { score: delivery, evidence: "전사된 답변 길이와 표현을 기준으로 참고용 판단을 제공했습니다." },
    feedback: reasoning < 75 ? "근거는 제시했지만 선택 이유를 한 문장 더 설명하면 설득력이 높아집니다." : "추가 검증 질문에도 근거를 연결해 답했습니다."
  }
}
