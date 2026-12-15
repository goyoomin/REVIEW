"use client"

import { useEffect, useState } from "react"

type Feedback = {
  summary: string
  strength: string
  improvement: string
  example: string
}

type FeedbackSource = {
  summary?: string
  strength?: string
  improvement?: string
  example?: string
  strengths?: string[]
  improvements?: string[]
}

function normalizeFeedback(
  value: unknown
): Feedback | null {
  if (!value || typeof value !== "object") return null

  const source = value as FeedbackSource

  const summary = typeof source.summary === "string" ? source.summary.trim() : ""
  const strength =
    typeof source.strength === "string" && source.strength.trim()
      ? source.strength.trim()
      : Array.isArray(source.strengths) && source.strengths.length > 0
        ? String(source.strengths[0] ?? "").trim()
        : ""
  const improvement =
    typeof source.improvement === "string" && source.improvement.trim()
      ? source.improvement.trim()
      : Array.isArray(source.improvements) && source.improvements.length > 0
        ? String(source.improvements[0] ?? "").trim()
        : ""
  const example = typeof source.example === "string" ? source.example.trim() : ""

  return { summary, strength, improvement, example }
}

function hasFeedback(feedback: Feedback | null) {
  return Boolean(
    feedback &&
      (feedback.summary || feedback.strength || feedback.improvement || feedback.example)
  )
}

export default function RecordFeedbackSection({
  recordId,
  transcript,
  initialFeedback,
}: {
  recordId: string
  transcript: string
  initialFeedback?: unknown
}) {
  const normalizedInitialFeedback = normalizeFeedback(initialFeedback)
  const [feedback, setFeedback] = useState<Feedback | null>(normalizedInitialFeedback)
  const [loading, setLoading] = useState(
    Boolean(transcript.trim()) && !hasFeedback(normalizedInitialFeedback)
  )
  const [error, setError] = useState("")

  useEffect(() => {
    let ignore = false
    const storedFeedback = normalizeFeedback(initialFeedback)

    if (hasFeedback(storedFeedback)) {
      setFeedback(storedFeedback)
      setLoading(false)
      setError("")
      return () => {
        ignore = true
      }
    }

    const fetchFeedback = async () => {
      if (!transcript.trim()) {
        setLoading(false)
        setFeedback(null)
        return
      }

      try {
        setLoading(true)
        setError("")

        const res = await fetch("/api/feedback", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            recordId,
          }),
        })

        const data = await res.json()

        if (!res.ok || !data.ok) {
          throw new Error(data.error || "피드백 생성에 실패했습니다.")
        }

        if (!ignore) {
          setFeedback(normalizeFeedback(data.data?.feedback ?? data.feedback ?? null))
        }
      } catch (err) {
        console.error(err)
        if (!ignore) {
          setError("AI 피드백을 불러오지 못했습니다.")
        }
      } finally {
        if (!ignore) {
          setLoading(false)
        }
      }
    }

    fetchFeedback()

    return () => {
      ignore = true
    }
  }, [recordId, transcript, initialFeedback])

  return (
    <div className="rounded-[24px] border border-[#E7ECE9] bg-white px-5 py-5 shadow-[0_12px_28px_rgba(15,23,42,0.04)]">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#74837C]">AI Feedback</p>
      <h3 className="mt-2 text-[20px] font-extrabold tracking-[-0.02em] text-[#111827]">
        저장 기록 기준 피드백
      </h3>

      {!transcript.trim() ? (
        <div className="mt-4 rounded-[16px] border border-[#EDF1EE] bg-[#FAFBFB] px-4 py-4 text-[13px] leading-6 text-[#66746D]">
          저장된 transcript가 없어 AI 피드백을 생성할 수 없습니다.
        </div>
      ) : null}

      {loading ? (
        <div className="mt-4 rounded-[16px] border border-[#EDF1EE] bg-[#FAFBFB] px-4 py-4 text-[13px] leading-6 text-[#66746D]">
          AI 피드백을 생성하는 중입니다...
        </div>
      ) : null}

      {!loading && error ? (
        <div className="mt-4 rounded-[16px] border border-[#F2D1CD] bg-[#FFF7F5] px-4 py-4 text-[13px] leading-6 text-[#B42318]">
          {error}
        </div>
      ) : null}

      {!loading && !error && feedback ? (
        <div className="mt-4 space-y-3">
          <FeedbackItem title="한 줄 요약" text={feedback.summary} accent />
          <FeedbackItem title="잘한 점" text={feedback.strength} />
          <FeedbackItem title="보완할 점" text={feedback.improvement} />
          <FeedbackItem title="답변 예시" text={feedback.example} />
        </div>
      ) : null}
    </div>
  )
}

function FeedbackItem({
  title,
  text,
  accent,
}: {
  title: string
  text: string
  accent?: boolean
}) {
  return (
    <div
      className={[
        "rounded-[16px] border px-4 py-4",
        accent ? "border-[#D7ECE3] bg-[#F6FBF8]" : "border-[#EDF1EE] bg-[#FAFBFB]",
      ].join(" ")}
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7C8A84]">{title}</p>
      <p className="mt-2 text-[13px] leading-6 text-[#42524B]">{text || "-"}</p>
    </div>
  )
}
