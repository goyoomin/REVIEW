export type TranscriptSegment = {
  start: number
  end: number
  text: string
}

export function normalizeTranscriptForDisplay(text: unknown) {
  if (typeof text !== "string") return ""

  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function normalizeTranscriptSegments(value: unknown): TranscriptSegment[] {
  if (!Array.isArray(value)) return []

  return value
    .map((item) => {
      if (typeof item !== "object" || item === null) return null

      const source = item as Record<string, unknown>
      const start = Number(source.start)
      const end = Number(source.end)
      const text = typeof source.text === "string" ? source.text.trim() : ""

      if (!Number.isFinite(start) || !Number.isFinite(end) || !text) {
        return null
      }

      return {
        start: Math.max(0, start),
        end: Math.max(Math.max(0, start), end),
        text,
      }
    })
    .filter((item): item is TranscriptSegment => Boolean(item))
}
