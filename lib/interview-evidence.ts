export type InterviewEvidenceMetric =
  | "relevance"
  | "structure"
  | "specificity"
  | "delivery"
  | "fluency"
  | "speakingPace"

export type InterviewEvidenceSection = {
  question: string
  transcript: string
}

const QUESTION_STOPWORDS = new Set([
  "자신", "소개", "설명", "말씀", "해주세요", "해보세요", "경험", "어떤", "무엇", "대한", "관련", "있는", "있나요", "지원", "직무", "이유", "질문",
])

const SPECIFICITY_SIGNALS = [
  /\b\d+(?:\.\d+)?(?:%|명|건|개|배|원|일|주|개월|년)\b/,
  /담당|주도|기획|분석|설계|개발|구현|개선|협업|조율|해결|검증|운영|관리/,
  /결과|성과|달성|증가|감소|단축|향상|절감|완료/,
  /제가|저는|제 역할|맡아/,
]

const STRUCTURE_SIGNALS = [
  /먼저|초기에|당시|상황은/,
  /이후|다음으로|그래서|이를 위해|그 과정에서/,
  /결과적으로|그 결과|덕분에|마지막으로/,
]

const DELIVERY_SIGNALS = [
  /결론적으로|핵심은|강점은|지원한 이유|기여하/,
  /저는 .*?(역량|경험|강점|가치)/,
]

function normalize(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim()
}

function splitSentences(text: string) {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 8)

  return sentences.length > 0 ? sentences : text.trim().length >= 8 ? [text.trim()] : []
}

function questionTokens(question: string) {
  return normalize(question)
    .split(" ")
    .filter((token) => token.length >= 2 && !QUESTION_STOPWORDS.has(token))
}

function countMatches(text: string, patterns: RegExp[]) {
  return patterns.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0)
}

function truncateEvidence(text: string) {
  return text.length > 140 ? `${text.slice(0, 140)}...` : text
}

/**
 * Returns a quote only when the answer itself supports this metric.  Audio-only
 * metrics deliberately return an empty string: a transcript cannot prove pace
 * or fluency and should not be presented as that evidence.
 */
export function getMetricEvidenceText(
  key: InterviewEvidenceMetric,
  sections: InterviewEvidenceSection[]
) {
  if (key === "fluency" || key === "speakingPace") return ""

  const candidates = sections.flatMap((section) =>
    splitSentences(section.transcript).map((sentence) => ({
      sentence,
      questionTokens: questionTokens(section.question),
    }))
  )

  const ranked = candidates
    .map((candidate, index) => {
      const normalizedSentence = normalize(candidate.sentence)
      const overlap = candidate.questionTokens.filter(
        (token) => normalizedSentence.includes(token) || token.includes(normalizedSentence)
      ).length
      let score = 0
      let minimum = 1

      if (key === "relevance") {
        score = overlap * 2
        minimum = 2
      } else if (key === "specificity") {
        score = countMatches(candidate.sentence, SPECIFICITY_SIGNALS)
        minimum = 2
      } else if (key === "structure") {
        score = countMatches(candidate.sentence, STRUCTURE_SIGNALS)
        minimum = 2
      } else if (key === "delivery") {
        score = countMatches(candidate.sentence, DELIVERY_SIGNALS)
        minimum = 1
      }

      return { ...candidate, index, score, minimum }
    })
    .sort((left, right) => right.score - left.score || left.index - right.index)

  const best = ranked[0]
  return best && best.score >= best.minimum ? truncateEvidence(best.sentence) : ""
}

export function getMetricEvidenceFallback(key: InterviewEvidenceMetric) {
  switch (key) {
    case "fluency":
      return "말의 매끄러움은 답변 문장 인용이 아니라 저장된 음성 측정값을 기준으로 판단했습니다."
    case "speakingPace":
      return "말하기 속도는 답변 문장 인용이 아니라 저장된 음성 측정값을 기준으로 판단했습니다."
    case "relevance":
      return "질문의 핵심어와 직접 연결되는 답변 문장을 찾지 못했습니다."
    case "specificity":
      return "역할·행동·수치·결과가 함께 드러나는 답변 문장을 찾지 못했습니다."
    case "structure":
      return "상황·행동·결과의 흐름이 한 문장 안에서 확인되는 근거를 찾지 못했습니다."
    case "delivery":
      return "지원 직무와 연결되는 핵심 메시지 문장을 찾지 못했습니다."
  }
}
