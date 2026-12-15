import {
  analyzeFillerWords,
  getFillerTokenMatches,
  isFillerWord,
  normalizeFillerWord,
  tokenizeForFillerAnalysis,
  type FillerWordAnalysis,
} from "@/lib/filler-words"
import {
  normalizeTranscriptForDisplay,
  normalizeTranscriptSegments,
  type TranscriptSegment,
} from "@/lib/transcript-utils"
import { getStoredInterviewOverallScore } from "@/lib/interview-result-normalizer"

type RecordLike = {
  _id?: unknown
  fileName?: unknown
  question?: unknown
  transcript?: unknown
  transcriptText?: unknown
  rawTranscript?: unknown
  normalizedTranscript?: unknown
  analysisTranscript?: unknown
  editedText?: unknown
  transcriptSegments?: unknown
  analysis?: unknown
  feedback?: unknown
  resultAnalysis?: unknown
  analysisStatus?: unknown
  profileSnapshot?: unknown
  status?: unknown
  createdAt?: unknown
  updatedAt?: unknown
}

type SpeakingSpeedLike = {
  syllableCount?: unknown
  speechDurationSeconds?: unknown
  spm?: unknown
  recommendedRange?: unknown
  evaluation?: {
    label?: unknown
    message?: unknown
  } | null
  wpm?: unknown
  status?: unknown
} | null

type SilenceSectionLike = {
  start?: unknown
  end?: unknown
  duration?: unknown
  type?: unknown
}

type SilenceAnalysisLike = {
  silenceSections?: unknown
  silenceStats?: {
    totalSilenceTime?: unknown
    silenceRatio?: unknown
  } | null
} | null

type SilenceTimeLike = {
  totalSeconds?: unknown
  status?: unknown
} | null

type RecordAnalysisLike = {
  speakingSpeed?: SpeakingSpeedLike
  silenceAnalysis?: SilenceAnalysisLike
  silenceTime?: SilenceTimeLike
} | null

export type InterviewRecordSpeakingSpeed = {
  syllableCount: number
  speechDurationSeconds: number
  spm: number
  recommendedRange: string
  evaluation: {
    label: string
    message: string
  }
  wpm: number
  status: string
}

export type InterviewRecordSilenceSection = {
  start: number
  end: number
  duration: number
  type: string
}

export type InterviewRecordSilenceAnalysis = {
  silenceSections: InterviewRecordSilenceSection[]
  silenceStats: {
    totalSilenceTime: number
    silenceRatio: number
  }
  status: string
}

export type InterviewRecord = {
  id: string
  fileName: string
  question: string
  transcriptText: string
  originalTranscriptText: string
  rawTranscript: string
  normalizedTranscript: string
  analysisTranscript: string
  transcriptSegments: TranscriptSegment[]
  speakingSpeed: InterviewRecordSpeakingSpeed | null
  silenceAnalysis: InterviewRecordSilenceAnalysis | null
  status: string
  createdAt: string
  updatedAt: string
  overallScore: number | null
  profileJob: string
}

type FillerStatus =
  | "not_available"
  | "text_only"
  | "analyzed"

export type DerivedFillerState = {
  totalCount: number | null
  status: FillerStatus
  confidence: FillerWordAnalysis["confidence"]
  message: string
  source: FillerWordAnalysis["source"]
  items: Array<{
    word: string
    count: number
    timestamps: number[]
  }>
}

export function toInterviewRecord(doc: RecordLike): InterviewRecord {
  const legacyTranscript =
    typeof doc?.transcriptText === "string"
      ? doc.transcriptText
      : typeof doc?.transcript === "string"
        ? doc.transcript
        : ""
  const rawTranscript =
    typeof doc?.rawTranscript === "string" && doc.rawTranscript.trim()
      ? doc.rawTranscript
      : legacyTranscript
  const normalizedTranscript =
    typeof doc?.normalizedTranscript === "string" && doc.normalizedTranscript.trim()
      ? doc.normalizedTranscript
      : typeof doc?.editedText === "string" && doc.editedText.trim()
        ? doc.editedText
        : normalizeTranscriptForDisplay(rawTranscript)
  const analysisTranscript =
    typeof doc?.analysisTranscript === "string" && doc.analysisTranscript.trim()
      ? doc.analysisTranscript
      : rawTranscript

  return {
    id: String(doc?._id ?? ""),
    fileName: typeof doc?.fileName === "string" ? doc.fileName : "면접 결과",
    question: typeof doc?.question === "string" ? doc.question.trim() : "",
    transcriptText: normalizedTranscript,
    originalTranscriptText: rawTranscript,
    rawTranscript,
    normalizedTranscript,
    analysisTranscript,
    transcriptSegments: normalizeTranscriptSegments(doc?.transcriptSegments),
    speakingSpeed: getSpeakingSpeed((doc?.analysis as RecordAnalysisLike)?.speakingSpeed),
    silenceAnalysis: getSilenceAnalysis(doc?.analysis as RecordAnalysisLike),
    status: typeof doc?.status === "string" ? doc.status : "uploaded",
    createdAt: toDateString(doc?.createdAt),
    updatedAt: toDateString(doc?.updatedAt),
    overallScore: getStoredInterviewOverallScore(
      doc?.resultAnalysis,
      doc?.feedback,
      doc?.analysisStatus
    ),
    profileJob: getStringField(doc?.profileSnapshot, "job"),
  }
}

export function getStoredOverallScore(doc: RecordLike) {
  const result = toPlainObject(doc.resultAnalysis)
  const feedback = toPlainObject(doc.feedback)
  const breakdown = toPlainObject(feedback.scoreBreakdown)
  for (const value of [result.overallScore, breakdown.overallScore]) {
    const numberValue = toFiniteNumber(value)
    if (numberValue !== null && numberValue >= 0 && numberValue <= 100) return numberValue
  }
  const legacyFeedbackScore = toFiniteNumber(feedback.score)
  if (legacyFeedbackScore !== null && legacyFeedbackScore > 0 && legacyFeedbackScore <= 100) {
    return legacyFeedbackScore
  }
  return null
}

function normalizeMatchText(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ")
}

export function prioritizeComparisonRecords(
  current: InterviewRecord,
  candidates: InterviewRecord[]
) {
  const currentQuestion = normalizeMatchText(current.question)
  const currentJob = normalizeMatchText(current.profileJob)
  const priority = (candidate: InterviewRecord) => {
    if (
      currentQuestion &&
      normalizeMatchText(candidate.question) === currentQuestion
    ) {
      return 0
    }
    if (currentJob && normalizeMatchText(candidate.profileJob) === currentJob) return 1
    return 2
  }

  return [...candidates].sort((left, right) => {
    const priorityDiff = priority(left) - priority(right)
    if (priorityDiff !== 0) return priorityDiff
    return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
  })
}

function getStringField(value: unknown, key: string) {
  const source = toPlainObject(value)
  return typeof source[key] === "string" ? source[key].trim() : ""
}

export function getRecordMetrics(
  transcriptText: string,
  speakingSpeed?: InterviewRecordSpeakingSpeed | null,
  silenceAnalysis?: InterviewRecordSilenceAnalysis | null,
  fillerWord?: unknown
) {
  const words = transcriptText.split(/\s+/).filter(Boolean)
  const sentenceCount = getSentenceCount(transcriptText)
  const filler = resolveFillerState(transcriptText, fillerWord)
  const fillerCount = filler.totalCount ?? 0
  const wordCount = words.length
  const estimatedSecondsFallback = Math.max(
    12,
    Math.round((wordCount / 152) * 60 + Math.max(0, sentenceCount - 1) * 0.8)
  )
  const structuralBonus = Math.min(14, Math.floor(wordCount / 18))
  const fillerPenalty = filler.totalCount === null ? 0 : fillerCount * 4
  const shortAnswerPenalty = wordCount < 45 ? Math.ceil((45 - wordCount) / 4) : 0
  const estimatedScore = clamp(68 + structuralBonus - fillerPenalty - shortAnswerPenalty, 35, 96)
  const hasSpeakingSpeedAnalysis = Boolean(speakingSpeed && speakingSpeed.spm > 0)

  return {
    wordCount,
    sentenceCount,
    fillerCount,
    fillerStatus: filler.status,
    fillerMessage: filler.message,
    fillerConfidence: filler.confidence,
    fillerItems: filler.items,
    hasFillerAnalysis: filler.status === "analyzed" || filler.status === "text_only",
    fillerBreakdown: filler.items.map((item) => ({ word: item.word, count: item.count })),
    fillerDensityPer60Words:
      wordCount > 0 && filler.totalCount !== null
        ? Number(((fillerCount / wordCount) * 60).toFixed(1))
        : null,
    estimatedSeconds:
      speakingSpeed && speakingSpeed.speechDurationSeconds > 0
        ? Math.round(speakingSpeed.speechDurationSeconds)
        : estimatedSecondsFallback,
    estimatedScore,
    estimatedSpeechRate: hasSpeakingSpeedAnalysis ? speakingSpeed?.spm ?? 0 : 0,
    averageSentenceLength:
      sentenceCount === 0 ? 0 : Number((wordCount / sentenceCount).toFixed(1)),
    hasSpeakingSpeedAnalysis,
    speakingSpeedLabel: hasSpeakingSpeedAnalysis ? speakingSpeed?.evaluation.label ?? "" : "",
    speakingSpeedMessage:
      hasSpeakingSpeedAnalysis ? speakingSpeed?.evaluation.message ?? "" : "",
    recommendedSpeedRange:
      hasSpeakingSpeedAnalysis ? speakingSpeed?.recommendedRange ?? "120~180 SPM" : "",
    syllableCount: hasSpeakingSpeedAnalysis ? speakingSpeed?.syllableCount ?? 0 : 0,
    silenceSectionCount: silenceAnalysis?.silenceSections.length ?? 0,
    silenceTotalSeconds: silenceAnalysis?.silenceStats.totalSilenceTime ?? 0,
    silenceStatus: silenceAnalysis?.status ?? "",
  }
}

export function getRecordNarrative(
  transcriptText: string,
  speakingSpeed?: InterviewRecordSpeakingSpeed | null,
  fillerWord?: unknown
) {
  const metrics = getRecordMetrics(transcriptText, speakingSpeed, undefined, fillerWord)

  const summary =
    metrics.wordCount === 0
      ? "저장된 답변이 없어 총평을 만들 수 없습니다."
      : metrics.fillerStatus === "not_available"
        ? "답변 내용은 확인되지만 원문 음성 데이터가 없어 필러와 말버릇은 정확히 분석하지 못했습니다."
        : metrics.fillerCount === 0
          ? "답변 흐름은 비교적 안정적이며 텍스트 기준으로 불필요한 필러 표현은 검출되지 않았습니다."
          : `필러 표현이 ${metrics.fillerCount}회 감지되어 일부 문장에서 자신감이 약하게 들릴 수 있습니다.`

  return {
    summary,
    strengths: metrics.wordCount >= 60
      ? ["질문에 답할 만큼의 답변 분량이 확보되어 있습니다."]
      : ["짧은 답변이어서 강점 판단 근거가 제한적입니다."],
    cautions: [
      metrics.wordCount < 45
        ? "답변이 짧아 역할과 결과를 충분히 보여주지 못했을 가능성이 있습니다."
        : "핵심 문장을 더 선명하게 정리하면 전달력이 올라갈 수 있습니다.",
    ],
  }
}

export function getStatusMeta(status: string) {
  switch (status) {
    case "completed":
      return {
        label: "분석 완료",
        chipClass: "border-[#0B6B4B] bg-[#E7FFF5] text-[#0B6B4B]",
      }
    case "processing":
      return {
        label: "분석 중",
        chipClass: "border-[#9A6700] bg-[#FFF7D6] text-[#9A6700]",
      }
    case "failed":
      return {
        label: "분석 실패",
        chipClass: "border-[#B42318] bg-[#FEE4E2] text-[#B42318]",
      }
    default:
      return {
        label: "업로드 완료",
        chipClass: "border-[#344054] bg-[#F2F4F7] text-[#344054]",
      }
  }
}

export type TranscriptToken = {
  id: string
  text: string
  isFiller: boolean
}

export function getTranscriptTokens(transcriptText: string): TranscriptToken[] {
  const words = tokenizeForFillerAnalysis(transcriptText)
  const fillerMatches = getFillerTokenMatches(transcriptText)

  return words
    .map((word, index) => ({
      id: `token-${index}`,
      text: word,
      isFiller: fillerMatches[index] ?? isFillerWord(word),
    }))
}

export function getTopFillerWords(transcriptText: string, fillerWord?: unknown) {
  return resolveFillerState(transcriptText, fillerWord).items.map((item) => ({
    word: item.word,
    count: item.count,
    timestamps: item.timestamps,
  }))
}

export function formatFullDate(dateString: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(dateString))
}

export function formatShortDate(dateString: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    month: "short",
    day: "numeric",
  }).format(new Date(dateString))
}

export function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remain = String(seconds % 60).padStart(2, "0")
  return `${minutes}:${remain}`
}

export function createPreview(text: string) {
  const trimmed = text.trim()
  if (!trimmed) return "저장된 STT 원문이 없습니다."
  return trimmed.length > 160 ? `${trimmed.slice(0, 160)}...` : trimmed
}

export function resolveFillerState(
  transcriptText: string,
  fillerWord?: unknown
): DerivedFillerState {
  const stored = toPlainObject(fillerWord)
  const storedStatus = typeof stored.status === "string" ? stored.status : ""
  const storedItems = Array.isArray(stored.items)
    ? stored.items
        .map((item) => {
          const entry = toPlainObject(item)
          const word = normalizeFillerWord(String(entry.word ?? ""))
          const count = toFiniteNumber(entry.count)
          const timestamps = Array.isArray(entry.timestamps)
            ? entry.timestamps
                .map((timestamp) => toFiniteNumber(timestamp))
                .filter((value): value is number => value !== null)
            : []

          if (!word || count === null || count <= 0) return null
          return {
            word,
            count: Math.round(count),
            timestamps,
          }
        })
        .filter(
          (
            item
          ): item is {
            word: string
            count: number
            timestamps: number[]
          } => Boolean(item)
        )
    : []

  if (storedStatus === "analyzed" || storedStatus === "text_only" || storedStatus === "not_available") {
    const totalCount =
      storedStatus === "not_available"
        ? null
        : storedItems.reduce((sum, item) => sum + item.count, 0)

    return {
      totalCount,
      status: storedStatus,
      confidence: normalizeConfidence(stored.confidence),
      message:
        typeof stored.message === "string" && stored.message.trim()
          ? stored.message
          : storedStatus === "not_available"
            ? "음성 원문 데이터가 없어 분석할 수 없습니다."
            : totalCount === 0
              ? "텍스트 기준으로 필러가 검출되지 않았습니다."
              : "저장된 필러 분석 결과입니다.",
      source: normalizeSource(stored.source),
      items: storedItems,
    }
  }

  const derived = analyzeFillerWords(transcriptText)
  return {
    totalCount: derived.status === "not_available" ? null : derived.count,
    status: derived.status,
    confidence: derived.confidence,
    message: derived.message,
    source: derived.source,
    items: derived.items,
  }
}

function getSentenceCount(transcriptText: string) {
  const sentences = transcriptText
    .split(/[.!?\n]+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)

  return Math.max(sentences.length, transcriptText.trim() ? 1 : 0)
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function toDateString(value: unknown) {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return new Date(0).toISOString()
}

function toFiniteNumber(value: unknown) {
  const numericValue = Number(value)
  return Number.isFinite(numericValue) ? numericValue : null
}

function toPlainObject(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function normalizeConfidence(value: unknown): DerivedFillerState["confidence"] {
  switch (value) {
    case "high":
    case "medium":
    case "low":
    case "unavailable":
      return value
    default:
      return "unavailable"
  }
}

function normalizeSource(value: unknown): DerivedFillerState["source"] {
  switch (value) {
    case "segment":
    case "text":
    case "none":
      return value
    default:
      return "none"
  }
}

function getSpeakingSpeed(
  speakingSpeed: SpeakingSpeedLike | undefined
): InterviewRecordSpeakingSpeed | null {
  if (!speakingSpeed || typeof speakingSpeed !== "object") return null

  const spm = toNumber(speakingSpeed.spm)
  const speechDurationSeconds = toNumber(speakingSpeed.speechDurationSeconds)
  const syllableCount = toNumber(speakingSpeed.syllableCount)

  if (spm <= 0 && speechDurationSeconds <= 0 && syllableCount <= 0) return null

  return {
    syllableCount,
    speechDurationSeconds,
    spm,
    recommendedRange:
      typeof speakingSpeed.recommendedRange === "string"
        ? speakingSpeed.recommendedRange
        : "120~180 SPM",
    evaluation: {
      label:
        typeof speakingSpeed.evaluation?.label === "string"
          ? speakingSpeed.evaluation.label
          : typeof speakingSpeed.status === "string"
            ? speakingSpeed.status
            : "",
      message:
        typeof speakingSpeed.evaluation?.message === "string"
          ? speakingSpeed.evaluation.message
          : "",
    },
    wpm: toNumber(speakingSpeed.wpm),
    status: typeof speakingSpeed.status === "string" ? speakingSpeed.status : "",
  }
}

function getSilenceAnalysis(
  analysis: RecordAnalysisLike | undefined
): InterviewRecordSilenceAnalysis | null {
  if (!analysis || typeof analysis !== "object") return null

  const silenceAnalysis = analysis.silenceAnalysis
  const silenceTime = analysis.silenceTime

  if (!silenceAnalysis || typeof silenceAnalysis !== "object") {
    const totalSilenceTime = toNumber(silenceTime?.totalSeconds)
    const status = typeof silenceTime?.status === "string" ? silenceTime.status : ""
    if (totalSilenceTime <= 0 && !status) return null

    return {
      silenceSections: [],
      silenceStats: {
        totalSilenceTime,
        silenceRatio: 0,
      },
      status,
    }
  }

  const silenceSections = Array.isArray(silenceAnalysis.silenceSections)
    ? silenceAnalysis.silenceSections
        .map((section) => toSilenceSection(section as SilenceSectionLike))
        .filter((section): section is InterviewRecordSilenceSection => Boolean(section))
    : []
  const totalSilenceTime = toNumber(silenceAnalysis.silenceStats?.totalSilenceTime)
  const silenceRatio = toNumber(silenceAnalysis.silenceStats?.silenceRatio)
  const status = typeof silenceTime?.status === "string" ? silenceTime.status : ""

  if (silenceSections.length === 0 && totalSilenceTime <= 0 && !status) return null

  return {
    silenceSections,
    silenceStats: {
      totalSilenceTime,
      silenceRatio,
    },
    status,
  }
}

function toSilenceSection(
  section: SilenceSectionLike
): InterviewRecordSilenceSection | null {
  const start = toNumber(section.start)
  const end = toNumber(section.end)
  const duration = toNumber(section.duration)

  if (duration <= 0 && end <= start) return null

  return {
    start,
    end,
    duration,
    type: typeof section.type === "string" ? section.type : "normal",
  }
}

function toNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}
