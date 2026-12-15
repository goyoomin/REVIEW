import {
  buildDerivedInterviewAnalysis,
  type FeedbackGenerationInput,
} from "@/lib/feedback"
import type { StoredMediaMetadata } from "@/lib/config/media"
import { resolveMediaAnalysisStatus } from "@/lib/interview-analysis-state"
import { matchQuestionFeedback, questionFeedbackView } from "@/lib/question-feedback-view"

export const INTERVIEW_ANALYSIS_VERSION = 2

export type AnalysisStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "PARTIAL" | "FAILED"

export type NormalizedCompetencyScores = {
  relevance: number | null
  structure: number | null
  specificity: number | null
  delivery: number | null
  fluency: number | null
  speakingPace: number | null
}

export type NormalizedQuestionResult = {
  questionId: string
  questionIndex: number
  questionText: string
  score: number | null
  transcript: string
  strengths: string[]
  improvements: string[]
}

export type NormalizedInterviewResult = {
  analysisStatus: AnalysisStatus
  analysisVersion: number | null
  analyzedAt: string | null
  overallScore: number | null
  competencyScores: NormalizedCompetencyScores
  questionResults: NormalizedQuestionResult[]
  summary: string
  strengths: string[]
  improvements: string[]
  nextActions: string[]
  consistency: {
    valid: boolean
    reason: string
    missingFields: string[]
  }
}

type LegacyQuestionFeedback = {
  questionIndex?: unknown
  questionText?: unknown
  feedback?: unknown
  improvement?: unknown
  score?: unknown
}

type BuildOptions = {
  /** Read-only result presentation. Write/recompute callers keep their existing contract. */
  readOnlyPresentation?: boolean
  media?: StoredMediaMetadata
  storedResult?: unknown
  storedFeedback?: unknown
  analysisStatus?: unknown
  analysisVersion?: unknown
  analyzedAt?: unknown
  fallbackAnalyzedAt?: unknown
  input: FeedbackGenerationInput
  questionEntries?: Array<{
    questionId?: unknown
    questionIndex?: unknown
    questionText?: unknown
    transcript?: unknown
  }>
}

export function parseScore(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value
  }

  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  return null
}

export function normalizeInterviewScore(value: unknown): number | null {
  const parsed = parseScore(value)
  if (parsed === null || parsed < 0) return null

  // Older records may have stored a normalized 0-1 score.
  const score = parsed > 0 && parsed <= 1 ? parsed * 100 : parsed
  return Math.min(100, Math.round(score * 10) / 10)
}

export function getStoredInterviewOverallScore(
  storedResult: unknown,
  storedFeedback: unknown,
  analysisStatus?: unknown
): number | null {
  const result = toObject(storedResult)
  const feedback = toObject(storedFeedback)
  const explicitStatus = normalizeStatus(analysisStatus)
  const hasCanonicalOverallScore = Object.prototype.hasOwnProperty.call(result, "overallScore")

  if (explicitStatus === "PROCESSING" || explicitStatus === "FAILED") return null
  if (hasCanonicalOverallScore) {
    const canonicalScore = normalizeInterviewScore(result.overallScore)
    if (canonicalScore !== null) return canonicalScore
  }

  return (
    sanitizeLegacyScore(normalizeInterviewScore(toObject(feedback.scoreBreakdown).overallScore))
  )
}

export function validateAnalysisConsistency(result: {
  summary?: string
  strengths?: string[]
  improvements?: string[]
  competencyScores?: Record<string, number | null | undefined>
  questionResults?: Array<{ score?: number | null }>
}) {
  const competencyScores = Object.values(result.competencyScores ?? {}).filter(
    (score): score is number => typeof score === "number" && Number.isFinite(score)
  )
  const questionScores =
    result.questionResults?.filter(
      (item): item is { score: number } =>
        typeof item.score === "number" && Number.isFinite(item.score)
    ) ?? []

  const hasFeedback =
    Boolean(result.summary?.trim()) ||
    Boolean(result.strengths?.length) ||
    Boolean(result.improvements?.length)
  const missingFields: string[] = []
  if (competencyScores.length === 0) missingFields.push("competencyScores")
  if (questionScores.length === 0) missingFields.push("questionResults.score")
  if (!result.summary?.trim()) missingFields.push("summary")

  if (hasFeedback && competencyScores.length === 0 && questionScores.length === 0) {
    return {
      valid: false,
      reason: "Feedback exists but score data is missing",
      missingFields,
    }
  }

  return {
    valid: true,
    reason: "",
    missingFields,
  }
}

export function buildNormalizedInterviewResult({
  readOnlyPresentation = false,
  media,
  storedResult,
  storedFeedback,
  analysisStatus,
  analysisVersion,
  analyzedAt,
  fallbackAnalyzedAt,
  input,
  questionEntries = [],
}: BuildOptions): NormalizedInterviewResult {
  const derived = buildDerivedInterviewAnalysis(input)
  const storedResultObject = toObject(storedResult)
  const storedFeedbackObject = toObject(storedFeedback)
  const explicitStatus = normalizeStatus(analysisStatus)

  const storedResultScores = normalizeStoredCompetencyScores(
    toObject(storedResultObject.competencyScores),
    false
  )
  const legacyFeedbackScores = normalizeStoredCompetencyScores(
    toObject(storedFeedbackObject.metricScores),
    true
  )
  const hasStoredResultScores = countValidScores(storedResultScores) > 0
  const hasLegacyScores = countValidScores(legacyFeedbackScores) > 0

  const competencyScores: NormalizedCompetencyScores = hasStoredResultScores
    ? storedResultScores
    : hasLegacyScores
      ? legacyFeedbackScores
      : {
          relevance: derived.metricScores.relevance,
          structure: derived.metricScores.structure,
          specificity: derived.metricScores.specificity,
          delivery: derived.metricScores.keyDelivery,
          fluency: derived.metricScores.fluency,
          speakingPace: derived.metricScores.speakingPace,
        }

  const storedOverallScore = getStoredInterviewOverallScore(
    storedResultObject,
    storedFeedbackObject,
    explicitStatus
  )
  const derivedOverallScore = areAllRequiredScoresPresent(competencyScores)
    ? normalizeInterviewScore(derived.overallScore)
    : null

  const overallScore = storedOverallScore ?? derivedOverallScore

  const summary =
    normalizeString(storedResultObject.summary) ||
    normalizeString(storedFeedbackObject.summary) ||
    deriveSummaryFromScores(competencyScores)
  const strengths =
    normalizeStringArray(storedResultObject.strengths).length > 0
      ? normalizeStringArray(storedResultObject.strengths)
      : normalizeStringArray(storedFeedbackObject.strengths)
  const improvements =
    normalizeStringArray(storedResultObject.improvements).length > 0
      ? normalizeStringArray(storedResultObject.improvements)
      : normalizeStringArray(storedFeedbackObject.improvements)
  const nextActions =
    normalizeStringArray(storedResultObject.nextActions).length > 0
      ? normalizeStringArray(storedResultObject.nextActions)
      : normalizeStringArray(storedFeedbackObject.nextPracticeTips)

  const questionResults = buildQuestionResults({
    readOnlyPresentation,
    storedResult: storedResultObject,
    storedFeedback: storedFeedbackObject,
    questionEntries,
    competencyScores,
    explicitStatus,
    input,
  })

  const consistency = validateAnalysisConsistency({
    summary,
    strengths,
    improvements,
    competencyScores,
    questionResults,
  })

  const normalizedStatus = resolveMediaAnalysisStatus(resolveAnalysisStatus({
    explicitStatus,
    hasFeedback: Boolean(summary || strengths.length || improvements.length),
    hasAnyScore:
      countValidScores(competencyScores) > 0 ||
      questionResults.some((item) => typeof item.score === "number"),
    allScoresReady:
      overallScore !== null && areAllRequiredScoresPresent(competencyScores),
    consistencyValid: consistency.valid,
  }), media, derived.scoreBreakdown.nonverbalScore !== null, overallScore !== null)

  return {
    analysisStatus: normalizedStatus,
    analysisVersion: parseScore(analysisVersion) ?? inferLegacyAnalysisVersion(normalizedStatus),
    analyzedAt:
      normalizeDateString(analyzedAt) ??
      normalizeDateString(fallbackAnalyzedAt),
    overallScore:
      normalizedStatus === "COMPLETED" || normalizedStatus === "PARTIAL"
        ? overallScore
        : null,
    competencyScores:
      normalizedStatus === "COMPLETED" || normalizedStatus === "PARTIAL"
        ? competencyScores
        : createEmptyCompetencyScores(),
    questionResults,
    summary,
    strengths,
    improvements,
    nextActions,
    consistency,
  }
}

export function createStoredInterviewResult(
  normalized: NormalizedInterviewResult
): Record<string, unknown> {
  return {
    overallScore: normalized.overallScore,
    competencyScores: normalized.competencyScores,
    questionResults: normalized.questionResults,
    summary: normalized.summary,
    strengths: normalized.strengths,
    improvements: normalized.improvements,
    nextActions: normalized.nextActions,
  }
}

function buildQuestionResults({
  readOnlyPresentation,
  storedResult,
  storedFeedback,
  questionEntries,
  explicitStatus,
  input,
}: {
  readOnlyPresentation: boolean
  storedResult: Record<string, unknown>
  storedFeedback: Record<string, unknown>
  questionEntries: BuildOptions["questionEntries"]
  competencyScores: NormalizedCompetencyScores
  explicitStatus: AnalysisStatus | null
  input: FeedbackGenerationInput
}) {
  const storedQuestionResults = Array.isArray(storedResult.questionResults)
    ? storedResult.questionResults
    : []
  const legacyQuestionFeedbacks = Array.isArray(storedFeedback.questionFeedbacks)
    ? (storedFeedback.questionFeedbacks as LegacyQuestionFeedback[])
    : []

  return (questionEntries ?? []).map((entry, index) => {
    const storedMatch = readOnlyPresentation ? matchQuestionFeedback(toObject(entry), (questionEntries ?? []).map(toObject), storedQuestionResults.map(toObject)) : storedQuestionResults.find((item) => {
      const source = toObject(item)
      return (
        normalizeId(source.questionId) === normalizeId(entry?.questionId) ||
        parseScore(source.questionIndex) === parseScore(entry?.questionIndex)
      )
    })
    const feedbackMatch = readOnlyPresentation ? matchQuestionFeedback(toObject(entry), (questionEntries ?? []).map(toObject), legacyQuestionFeedbacks.map(toObject)) :
      legacyQuestionFeedbacks.find(
        (item) =>
          parseScore(item.questionIndex) === parseScore(entry?.questionIndex) ||
          normalizeString(item.questionText) === normalizeString(entry?.questionText)
      ) ?? null

    const storedQuestionObject = toObject(storedMatch)
    const storedScore = normalizeInterviewScore(storedQuestionObject.score)
    const deterministicScore = normalizeString(entry?.transcript)
      ? buildDerivedInterviewAnalysis({
          ...input,
          transcript: normalizeString(entry?.transcript),
          qaPairs: [
            {
              questionIndex: parseScore(entry?.questionIndex) ?? index,
              questionText: normalizeString(entry?.questionText),
              answerText: normalizeString(entry?.transcript),
            },
          ],
        }).overallScore
      : null
    const legacyScore = sanitizeLegacyScore(normalizeInterviewScore(feedbackMatch?.score))
    const ambiguous = readOnlyPresentation && !storedMatch && !feedbackMatch && (storedQuestionResults.length > 0 || legacyQuestionFeedbacks.length > 0)
    const questionScore = ambiguous ? null : storedScore ?? legacyScore ?? deterministicScore
    const narrative = readOnlyPresentation ? questionFeedbackView({ resultAnalysis: storedResult, feedback: storedFeedback }, toObject(entry), (questionEntries ?? []).map(toObject)) : null

    return {
      questionId: normalizeId(storedQuestionObject.questionId) || normalizeId(entry?.questionId) || `question-${index + 1}`,
      questionIndex: parseScore(storedQuestionObject.questionIndex) ?? parseScore(entry?.questionIndex) ?? index,
      questionText:
        normalizeString(storedQuestionObject.questionText) ||
        normalizeString(entry?.questionText) ||
        `질문 ${index + 1}`,
      score:
        explicitStatus === "FAILED" || explicitStatus === "PROCESSING" || explicitStatus === "PENDING"
          ? null
          : questionScore,
      transcript:
        normalizeString(storedQuestionObject.transcript) ||
        normalizeString(entry?.transcript),
      strengths:
        narrative ? narrative.strengths : normalizeStringArray(storedQuestionObject.strengths).length > 0
          ? normalizeStringArray(storedQuestionObject.strengths)
          : [],
      improvements:
        narrative ? narrative.improvements : normalizeStringArray(storedQuestionObject.improvements).length > 0
          ? normalizeStringArray(storedQuestionObject.improvements)
          : normalizeString(feedbackMatch?.improvement)
            ? [normalizeString(feedbackMatch?.improvement)]
            : [],
    }
  })
}

function normalizeStoredCompetencyScores(
  source: Record<string, unknown>,
  isLegacyFeedback: boolean
): NormalizedCompetencyScores {
  return {
    relevance: normalizeStoredScore(source.relevance, isLegacyFeedback),
    structure: normalizeStoredScore(source.structure, isLegacyFeedback),
    specificity: normalizeStoredScore(source.specificity, isLegacyFeedback),
    delivery: normalizeStoredScore(source.delivery ?? source.keyDelivery, isLegacyFeedback),
    fluency: normalizeStoredScore(source.fluency, isLegacyFeedback),
    speakingPace: normalizeStoredScore(source.speakingPace, isLegacyFeedback),
  }
}

function normalizeStoredScore(value: unknown, isLegacyFeedback: boolean) {
  const parsed = normalizeInterviewScore(value)
  return isLegacyFeedback ? sanitizeLegacyScore(parsed) : parsed
}

function sanitizeLegacyScore(value: number | null) {
  if (value === 0) return null
  return value
}

function resolveAnalysisStatus({
  explicitStatus,
  hasFeedback,
  hasAnyScore,
  allScoresReady,
  consistencyValid,
}: {
  explicitStatus: AnalysisStatus | null
  hasFeedback: boolean
  hasAnyScore: boolean
  allScoresReady: boolean
  consistencyValid: boolean
}): AnalysisStatus {
  if (explicitStatus === "PROCESSING" || explicitStatus === "FAILED" || explicitStatus === "PENDING") {
    return explicitStatus
  }
  if (explicitStatus === "COMPLETED" && allScoresReady && consistencyValid) {
    return "COMPLETED"
  }
  if (explicitStatus === "PARTIAL") {
    return "PARTIAL"
  }
  if (allScoresReady && consistencyValid) {
    return "COMPLETED"
  }
  if (hasFeedback || hasAnyScore) {
    return "PARTIAL"
  }
  return "PENDING"
}

function countValidScores(scores: NormalizedCompetencyScores) {
  return Object.values(scores).filter(
    (score): score is number => typeof score === "number" && Number.isFinite(score)
  ).length
}

function areAllRequiredScoresPresent(scores: NormalizedCompetencyScores) {
  return Object.values(scores).every(
    (score) => typeof score === "number" && Number.isFinite(score)
  )
}

function createEmptyCompetencyScores(): NormalizedCompetencyScores {
  return {
    relevance: null,
    structure: null,
    specificity: null,
    delivery: null,
    fluency: null,
    speakingPace: null,
  }
}

function normalizeStatus(value: unknown): AnalysisStatus | null {
  switch (value) {
    case "PENDING":
    case "PROCESSING":
    case "COMPLETED":
    case "PARTIAL":
    case "FAILED":
      return value
    default:
      return null
  }
}

function normalizeDateString(value: unknown) {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "string" && value.trim()) {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return null
}

function inferLegacyAnalysisVersion(status: AnalysisStatus) {
  if (status === "COMPLETED" || status === "PARTIAL") {
    return 1
  }
  return null
}

function deriveSummaryFromScores(scores: NormalizedCompetencyScores) {
  const entries = (
    Object.entries(scores).filter(
      (entry) => typeof entry[1] === "number" && Number.isFinite(entry[1])
    )
  ) as Array<[keyof NormalizedCompetencyScores, number]>

  if (entries.length === 0) return ""

  const strongest = [...entries].sort((left, right) => right[1] - left[1])[0]
  const weakest = [...entries].sort((left, right) => left[1] - right[1])[0]

  const labels: Record<keyof NormalizedCompetencyScores, string> = {
    relevance: "질문 적합도",
    structure: "답변 구조",
    specificity: "구체성",
    delivery: "핵심 전달력",
    fluency: "유창성",
    speakingPace: "말하기 속도",
  }

  if (strongest[0] === weakest[0]) {
    return `${labels[strongest[0]]}을 포함한 점수 데이터를 기반으로 총평을 재구성했습니다.`
  }

  return `${labels[strongest[0]]} 점수가 상대적으로 높고, ${labels[weakest[0]]} 보완이 우선 과제로 보입니다.`
}

function normalizeString(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function normalizeStringArray(value: unknown) {
  return Array.isArray(value)
    ? value
        .map((item) => normalizeString(item))
        .filter(Boolean)
    : []
}

function normalizeId(value: unknown) {
  if (value === null || value === undefined) return ""
  return String(value).trim()
}

function toObject(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}
