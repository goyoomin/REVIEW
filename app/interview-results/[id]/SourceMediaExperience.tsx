"use client"

import { useMemo, useState } from "react"
import Link from "next/link"

import ResultMediaPlayer from "./ResultMediaPlayer"
import styles from "./detail-layout.module.css"
import { questionFeedbackHref } from "@/lib/result-question-navigation"

type SourceQuestionItem = {
  id: string
  feedbackQuestionId?: string
  order: number
  question: string
  answerText: string
  hasAnswer: boolean
  answerStartTime: number | null
  answerEndTime: number | null
  label?: string
  skipped?: boolean
}

export default function SourceMediaExperience({
  recordId,
  fileName,
  fileUrl,
  questions,
  initialSeekSeconds,
}: {
  recordId: string
  fileName: string
  fileUrl: string
  questions: SourceQuestionItem[]
  initialSeekSeconds?: number | null
}) {
  const [selectedSeek, setSelectedSeek] = useState<number | null>(() =>
    typeof initialSeekSeconds === "number" && Number.isFinite(initialSeekSeconds)
      ? initialSeekSeconds
      : null
  )
  const [seekRequestId, setSeekRequestId] = useState(0)
  const [retryKey, setRetryKey] = useState(0)
  const [playbackTime, setPlaybackTime] = useState<number | null>(null)
  const activeQuestion = playbackTime === null ? null : questions.filter(item =>
    typeof item.answerStartTime === "number" && typeof item.answerEndTime === "number" &&
    playbackTime >= item.answerStartTime && playbackTime < item.answerEndTime)
    .sort((a, b) => b.answerStartTime! - a.answerStartTime!)[0]

  const hasTimestamps = useMemo(
    () => questions.some((item) => typeof item.answerStartTime === "number"),
    [questions]
  )

  return (
    <div className={styles.sourceGrid}>
      <section className={styles.panel} aria-labelledby="source-media-title">
        <h2 id="source-media-title" className="text-[20px] font-bold tracking-[-0.02em] text-[#17211D]">면접 영상 · 음성</h2>
        <div className="mt-4 overflow-hidden rounded-[18px] border border-[#E4EAE7] bg-[#08111D]">
          <ResultMediaPlayer
            key={`${recordId}-${retryKey}`}
            recordId={recordId}
            fileName={fileName}
            fileUrl={fileUrl}
            seekToSeconds={selectedSeek}
            seekRequestId={seekRequestId}
            onPlaybackTime={setPlaybackTime}
          />
        </div>
        {activeQuestion ? <p className={styles.note}>현재 재생 중 · {activeQuestion.label || `질문 ${activeQuestion.order}`}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setRetryKey((current) => current + 1)}
            className={styles.secondaryButton}
          >
            다시 시도
          </button>
          {hasTimestamps ? (
            <span className={styles.note}>
              질문 항목을 누르면 해당 시점으로 이동합니다.
            </span>
          ) : null}
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="source-transcript-title">
        <h2 id="source-transcript-title" className="text-[20px] font-bold tracking-[-0.02em] text-[#17211D]">질문별 답변 원문</h2>
        <div className="mt-4 space-y-3">
          {questions.map((question) => {
            const clickable = typeof question.answerStartTime === "number"
            return (
              <div key={question.id}>
              <button
                key={question.id}
                type="button"
                aria-pressed={clickable ? selectedSeek === question.answerStartTime : undefined}
                aria-disabled={!clickable}
                onClick={() => {
                  if (typeof question.answerStartTime === "number") {
                    setSelectedSeek(question.answerStartTime)
                    setSeekRequestId(current => current + 1)
                  }
                }}
                className={styles.transcriptItem}
                data-playing={activeQuestion?.id === question.id || undefined}
                aria-current={activeQuestion?.id === question.id ? "true" : undefined}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-[#52615B]">{question.label || `질문 ${question.order}`}</span>
                  {typeof question.answerStartTime === "number" ? (
                    <span className="rounded-md border border-[#E4EAE7] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#52615B]">
                      {formatTimelineTime(question.answerStartTime)}
                      {typeof question.answerEndTime === "number"
                        ? ` - ${formatTimelineTime(question.answerEndTime)}`
                        : ""}
                    </span>
                  ) : null}
                </div>
                <p className="mt-2 text-[14px] font-semibold leading-6 text-[#17211D]">{question.question}</p>
                <p className="mt-3 whitespace-pre-wrap text-[14px] leading-7 text-[#52615B]">
                  {question.skipped ? "추가 질문을 건너뛰었습니다. 점수에는 반영하지 않습니다." : question.hasAnswer ? question.answerText : "해당 질문에 저장된 답변이 없습니다."}
                </p>
              </button>
              <Link className={styles.practiceLink} href={questionFeedbackHref(question.feedbackQuestionId || question.id, [...new Set(questions.map(item => item.order))].indexOf(question.order))}>이 질문의 피드백 보기 →</Link>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function formatTimelineTime(seconds: number) {
  const totalSeconds = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(totalSeconds / 60)
  const remain = String(totalSeconds % 60).padStart(2, "0")
  return `${minutes}:${remain}`
}
