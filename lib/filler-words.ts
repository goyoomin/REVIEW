import type { TranscriptSegment } from "@/lib/transcript-utils"

export const FILLER_WORDS = [
  "음",
  "흠",
  "으음",
  "엄",
  "으",
  "에",
  "어어",
  "음음",
  "저기",
  "뭐",
  "있잖아요",
  "그니까",
  "어",
  "아",
  "엇",
  "그",
  "저",
  "네",
  "그러니까",
  "약간",
  "이제",
  "일단",
  "사실",
  "솔직히",
  "뭔가",
  "뭐랄까",
  "아무래도",
  "어쨌든",
] as const

export type FillerWordItem = {
  word: string
  count: number
  timestamps: number[]
  kind: "strong" | "context"
}

export type FillerWordAnalysisStatus =
  | "not_available"
  | "text_only"
  | "analyzed"

export type FillerWordAnalysis = {
  count: number
  words: string[]
  breakdown: Array<{
    word: string
    count: number
  }>
  items: FillerWordItem[]
  status: FillerWordAnalysisStatus
  confidence: "high" | "medium" | "low" | "unavailable"
  source: "segment" | "text" | "none"
  message: string
}

type FillerCandidate = {
  word: string
  raw: string
  timestamp?: number
  pauseAfter?: boolean
}

const STRONG_FILLER_PATTERN = /^(?:으*음+|어+|으+|으*흠+|엄+|아+|에+|엠+|엇)$/u
const CONTEXT_FILLERS = new Set([
  "그", "그으", "저", "저기", "뭐", "네", "그러니까", "뭔가", "뭐랄까",
  "약간", "이제", "일단", "사실", "솔직히", "어쨌든", "아무래도",
  "있잖아", "있잖아요", "그니까", "그러니깐",
])
const PAUSE_PATTERN = /[,;:，…~]|\.{2,}|[—–-]/u
const SENTENCE_END_PATTERN = /[.!?。！？][”’"')\]]*$/u

export function normalizeFillerWord(word: string) {
  return String(word ?? "").normalize("NFC").toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").trim()
}

export function tokenizeForFillerAnalysis(text: unknown): string[] {
  if (typeof text !== "string") return []
  // Keep punctuation on the preceding token while splitting unspaced hesitations.
  return text.split(/\s+/).filter(Boolean).flatMap((raw) => {
    const parts = raw.match(/[^\s,;:！？，。.!?…~—–-]+[,;:！？，。.!?…~—–-]*|[,;:！？，。.!?…~—–-]+/gu) ?? [raw]
    // Preserve Node.js, URLs, decimals and other ordinary punctuation intact.
    return parts.length > 1 && parts.some((part) => isFillerWord(part)) ? parts : [raw]
  })
}

function buildCandidates(text: string): FillerCandidate[] {
  return tokenizeForFillerAnalysis(text).map((raw) => ({ raw, word: normalizeFillerWord(raw) }))
}

function isStrictFiller(candidate: FillerCandidate) {
  return isHesitationSound(candidate.word)
}

export function isHesitationSound(word: string) {
  return STRONG_FILLER_PATTERN.test(normalizeFillerWord(word))
}

export function isFillerWord(word: string) {
  const normalized = normalizeFillerWord(word)
  return STRONG_FILLER_PATTERN.test(normalized) || CONTEXT_FILLERS.has(normalized)
}

function shouldCountCandidate(
  candidate: FillerCandidate,
  previous: FillerCandidate | undefined,
  next: FillerCandidate | undefined
) {
  if (isStrictFiller(candidate)) return true
  if (!CONTEXT_FILLERS.has(candidate.word)) return false

  const repeated = previous?.word === candidate.word || next?.word === candidate.word
  const nextHesitation = next !== undefined && isStrictFiller(next)
  const explicitPause = PAUSE_PATTERN.test(candidate.raw) || candidate.pauseAfter === true

  // Demonstratives, first-person pronouns, acknowledgements and quantities have
  // ordinary meanings. A sentence boundary alone is not evidence of hesitation.
  if (candidate.word === "네") return repeated || nextHesitation
  if (["그", "저", "저기", "뭐", "그으"].includes(candidate.word)) {
    return repeated || explicitPause || nextHesitation || (!previous && !next)
  }
  // A discourse marker at a clause restart is a candidate; punctuation on an arbitrary
  // following noun must never turn a meaningful adverb into a filler.
  const clauseRestart = ["그러니까", "그니까", "그러니깐", "뭐랄까"].includes(candidate.word) &&
    previous !== undefined && SENTENCE_END_PATTERN.test(previous.raw)
  return repeated || explicitPause || nextHesitation || clauseRestart
}

export function getFillerTokenMatches(text: unknown) {
  const candidates = buildCandidates(typeof text === "string" ? text : "")
  return candidates.map((candidate, index) =>
    shouldCountCandidate(candidate, candidates[index - 1], candidates[index + 1])
  )
}

function buildSegmentCandidates(segments: TranscriptSegment[]) {
  const result: FillerCandidate[] = []
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]
    const candidates = buildCandidates(segment.text)
    const timed = Number.isFinite(segment.start) && Number.isFinite(segment.end) &&
      segment.start >= 0 && segment.end > segment.start
    const totalLength = Math.max(1, candidates.reduce((sum, candidate) => sum + candidate.word.length, 0))
    let precedingLength = 0
    for (let tokenIndex = 0; tokenIndex < candidates.length; tokenIndex += 1) {
      const candidate = candidates[tokenIndex]
      if (timed) {
        // Segment timing is approximate; weighting by characters is less biased
        // than assigning a short hesitation the same duration as a long Korean eojeol.
        candidate.timestamp = Number((segment.start +
          (segment.end - segment.start) * precedingLength / totalLength).toFixed(1))
        const following = segments[index + 1]
        candidate.pauseAfter = tokenIndex === candidates.length - 1 && following !== undefined &&
          Number.isFinite(following.start) && following.start - segment.end >= 0.35
      }
      precedingLength += candidate.word.length
      result.push(candidate)
    }
  }
  return result
}

function toAnalysis(
  status: FillerWordAnalysisStatus,
  source: FillerWordAnalysis["source"],
  confidence: FillerWordAnalysis["confidence"],
  message: string,
  counts: Map<string, number>,
  timestamps: Map<string, number[]>,
  kinds: Map<string, "strong" | "context">
): FillerWordAnalysis {
  const items = Array.from(counts.entries())
    .map(([word, count]) => ({
      word,
      count,
      timestamps: (timestamps.get(word) ?? []),
      kind: kinds.get(word) ?? "context",
    }))
    .sort((left, right) => right.count - left.count || left.word.localeCompare(right.word, "ko"))

  return {
    count: items.reduce((sum, item) => sum + item.count, 0),
    words: items.map((item) => item.word),
    breakdown: items.map((item) => ({ word: item.word, count: item.count })),
    items,
    status,
    confidence,
    source,
    message,
  }
}

export function analyzeFillerWords(
  text: unknown,
  options: {
    segments?: TranscriptSegment[]
  } = {}
): FillerWordAnalysis {
  const transcript = typeof text === "string" ? text.trim() : ""
  const segments = Array.isArray(options.segments) ? options.segments : []
  const textSegments = segments.filter(
    (segment) => typeof segment?.text === "string" && segment.text.trim()
  )
  const fallbackText = textSegments.map((segment) => segment.text.trim()).join(" ") || transcript
  if (!fallbackText) {
    return toAnalysis("not_available", "none", "unavailable",
      "음성 원문 데이터가 없어 분석할 수 없습니다.", new Map(), new Map(), new Map())
  }

  // Analyze all segments together so a segment boundary is not a sentence reset.
  // Segments lacking valid timing still contribute text and counts.
  const candidates = textSegments.length > 0
    ? buildSegmentCandidates(textSegments)
    : buildCandidates(fallbackText)
  const counts = new Map<string, number>()
  const timestamps = new Map<string, number[]>()
  const kinds = new Map<string, "strong" | "context">()
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]
    if (!shouldCountCandidate(candidate, candidates[index - 1], candidates[index + 1])) continue
    counts.set(candidate.word, (counts.get(candidate.word) ?? 0) + 1)
    kinds.set(candidate.word, isStrictFiller(candidate) ? "strong" : "context")
    if (candidate.timestamp !== undefined) {
      const times = timestamps.get(candidate.word) ?? []
      times.push(candidate.timestamp)
      timestamps.set(candidate.word, times)
    }
  }
  const hasTiming = candidates.some((candidate) => candidate.timestamp !== undefined)
  return toAnalysis(
    hasTiming ? "analyzed" : "text_only",
    hasTiming ? "segment" : "text",
    counts.size > 0 ? "medium" : "low",
    hasTiming
      ? "발화 원문·반복·구간 사이의 쉼을 기준으로 분석했습니다. 탐지 시점은 발화 구간 안에서 추정한 위치입니다."
      : "텍스트의 머뭇거림과 문맥을 기준으로 분석했습니다. 음성 전사에서 생략된 소리는 확인할 수 없습니다.",
    counts, timestamps, kinds
  )
}
