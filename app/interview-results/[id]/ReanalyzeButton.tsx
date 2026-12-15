"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"

export default function ReanalyzeButton({
  recordId,
  variant = "solid",
}: {
  recordId: string
  variant?: "solid" | "outline"
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState("")

  const className =
    variant === "solid"
      ? "inline-flex items-center rounded-[12px] bg-action-primary px-4 py-2 text-[13px] font-semibold text-action-text transition enabled:hover:bg-action-hover disabled:opacity-50"
      : "inline-flex items-center rounded-[12px] border border-action-secondary bg-action-secondary px-4 py-2 text-[13px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80 disabled:opacity-50"

  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={isPending}
        onClick={() => {
          setError("")
          startTransition(async () => {
            try {
              const response = await fetch("/api/feedback", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ recordId, force: true }),
              })
              const data = await response.json().catch(() => null)
              if (!response.ok || !data?.ok) {
                throw new Error(data?.error || "재분석에 실패했습니다.")
              }
              router.refresh()
            } catch (caughtError) {
              setError(
                caughtError instanceof Error ? caughtError.message : "재분석에 실패했습니다."
              )
            }
          })
        }}
        className={className}
      >
        {isPending ? "분석 다시 실행 중..." : "분석 다시 실행"}
      </button>
      {error ? <p className="text-[12px] text-[#B42318]">{error}</p> : null}
    </div>
  )
}
