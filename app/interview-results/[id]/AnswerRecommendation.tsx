"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import type { RecommendationTarget, RecommendationView, RecommendedAnswer } from "@/lib/answer-recommendation"
import { readRecommendedAnswer, recommendationPresentation } from "@/lib/recommended-answer"
import styles from "./detail-layout.module.css"

type Phase = "idle" | "generating" | "processing" | "checking" | "uncertain" | "failed" | "stale" | "limited"
type Payload = { sourceHash?: string; status?: string; result?: RecommendedAnswer; error?: string; reused?: boolean }

export default function AnswerRecommendation({ recordId, target, initial, answer = "" }: { recordId: string; target: RecommendationTarget; initial: RecommendationView; answer?: string }) {
  const [result, setResult] = useState<RecommendedAnswer | null>(() => readRecommendedAnswer(initial.result))
  const [completionOrigin, setCompletionOrigin] = useState<"generated" | "saved" | null>(() => readRecommendedAnswer(initial.result) ? "saved" : null)
  const [phase, setPhase] = useState<Phase>(initial.processing ? "processing" : "idle")
  const [message, setMessage] = useState("")
  const [copyMessage, setCopyMessage] = useState("")
  const requesting = useRef(false)
  const mounted = useRef(true)
  const active = useRef<AbortController | null>(null)
  const endpoint = `/api/records/${encodeURIComponent(recordId)}/answer-recommendation`
  const questionIndex = target.questionIndex, followUpIndex = target.followUpIndex
  const busy = ["generating", "processing", "checking"].includes(phase)

  useEffect(() => {
    mounted.current = true
    requesting.current = false
    const saved = readRecommendedAnswer(initial.result)
    setResult(saved); setCompletionOrigin(saved ? "saved" : null); setPhase(!saved && initial.processing ? "processing" : "idle")
    setMessage(""); setCopyMessage("")
    return () => { mounted.current = false; active.current?.abort() }
  }, [endpoint, questionIndex, followUpIndex, initial.sourceHash, initial.result, initial.processing])

  const lookup = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams({ questionIndex: String(questionIndex), sourceHash: initial.sourceHash })
    if (followUpIndex !== null) params.set("followUpIndex", String(followUpIndex))
    const response = await fetch(`${endpoint}?${params}`, { cache: "no-store", signal })
    const data: Payload = await response.json()
    return { response, data }
  }, [endpoint, questionIndex, followUpIndex, initial.sourceHash])

  const consume = useCallback((response: Response, data: Payload, generated = false) => {
    if (!response.ok) {
      setPhase(response.status === 409 ? "stale" : response.status === 429 ? "limited" : "failed")
      setMessage(data.error || "추천 답변을 확인하지 못했습니다. 다시 시도해 주세요.")
      return
    }
    if (data.sourceHash !== initial.sourceHash) {
      setPhase("stale"); setMessage("원문이 변경되었습니다. 새로고침해 주세요."); return
    }
    if (data.status === "COMPLETED") {
      const completed = readRecommendedAnswer(data.result)
      if (!completed) { setPhase("uncertain"); setMessage("유효한 추천 답변을 확인하지 못했습니다. 저장된 답변을 다시 확인해 주세요."); return }
      // This endpoint emits COMPLETED only after its database save succeeds.
      setResult(completed); setCompletionOrigin(generated && data.reused === false ? "generated" : "saved"); setPhase("idle"); setMessage(""); return
    }
    if (data.status === "PROCESSING") { setPhase("processing"); setMessage(""); return }
    setPhase("idle"); setMessage("완료된 추천 답변이 없습니다. 다시 생성할 수 있습니다.")
  }, [initial.sourceHash])

  // Poll only a confirmed server lease (202), never a locally pending POST.
  // Network/lookup failures are an unknown outcome, not a generation failure.
  useEffect(() => {
    if (phase !== "processing" || result) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>, attempts = 0, errors = 0
    const poll = async () => {
      try {
        const { response, data } = await lookup(controller.signal)
        if (controller.signal.aborted) return
        if (response.status >= 500) throw new Error("Lookup unavailable")
        errors = 0
        if (data.status !== "PROCESSING" || !response.ok || data.sourceHash !== initial.sourceHash) { consume(response, data); return }
        if (++attempts >= 45) {
          setPhase("uncertain"); setMessage("아직 완료 여부를 확인하지 못했습니다. 저장된 답변을 다시 확인해 주세요."); return
        }
      } catch {
        if (controller.signal.aborted) return
        if (++errors >= 3) {
          setPhase("uncertain"); setMessage("연결이 원활하지 않습니다. 저장된 답변을 다시 확인해 주세요."); return
        }
      }
      timer = setTimeout(poll, 3_000)
    }
    timer = setTimeout(poll, 3_000)
    return () => { clearTimeout(timer); controller.abort() }
  }, [phase, result, lookup, consume, initial.sourceHash])

  async function request(generate: boolean) {
    if (requesting.current || busy || phase === "stale" || initial.reason) return
    const controller = new AbortController()
    active.current = controller; requesting.current = true
    setPhase(generate ? "generating" : "checking"); setMessage("")
    const current = () => mounted.current && !controller.signal.aborted && active.current === controller
    let serverError = ""
    try {
      if (!generate) {
        const { response, data } = await lookup(controller.signal)
        if (current()) consume(response, data)
        return
      }
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ target: { questionIndex, followUpIndex }, sourceHash: initial.sourceHash }),
      })
      const data: Payload = await response.json()
      if (!current()) return
      if (response.status >= 500) { serverError = data.error || "추천 답변을 생성하지 못했습니다. 다시 시도해 주세요."; throw new Error("Reconcile saved result") }
      consume(response, data, true)
    } catch {
      if (!current()) return
      // A lost POST response may already have committed. Reconcile with one GET;
      // never automatically retry generation or consume another generation limit.
      setPhase("checking")
      try {
        const { response, data } = await lookup(controller.signal)
        if (!current()) return
        if (response.ok && ["COMPLETED", "PROCESSING"].includes(data.status || "")) { consume(response, data); return }
        if ([401, 403, 404, 409, 422].includes(response.status)) { consume(response, data); return }
        if (serverError && response.ok && data.status === "AVAILABLE" && data.sourceHash === initial.sourceHash) {
          setPhase("failed"); setMessage(serverError); return
        }
      } catch { if (!current()) return }
      setPhase("uncertain"); setMessage("요청 결과를 확인하지 못했습니다. 저장된 답변을 다시 확인해 주세요.")
    } finally {
      if (active.current === controller) { requesting.current = false; active.current = null }
    }
  }

  async function copy() {
    if (!result) return
    try { await navigator.clipboard.writeText(result.recommendedAnswer); setCopyMessage("답변을 복사했습니다.") }
    catch { setCopyMessage("복사하지 못했습니다. 답변을 직접 선택해 복사해 주세요.") }
  }

  const presentation = result ? recommendationPresentation(result, answer) : null
  const badge = result && completionOrigin ? completionOrigin === "generated" ? "생성 완료 · 저장됨" : "저장됨"
    : busy ? phase === "checking" ? "확인 중" : "생성 중" : phase === "failed" ? "생성 실패" : phase === "limited" ? "요청 제한" : ""

  return <section className={styles.recommendation} aria-label="AI 추천 답변" aria-busy={busy}>
    <header className={styles.recommendationHeading}><h4 className={styles.subheading}>AI 추천 답변</h4>{badge && !initial.reason ? <span className={styles.recommendationBadge} role="status">{badge}</span> : null}</header>
    <p className={styles.note}>{result ? "내 답변과 피드백을 바탕으로 다듬은 연습용 예시입니다." : "내 답변과 피드백을 바탕으로 연습용 답변을 만들어 보세요."}</p>
    {initial.reason ? <p className={styles.note}>{initial.reason}</p> : result ? <>
      <div className={styles.recommendedAnswer}>{result.recommendedAnswer.split(/\n[ \t]*\n/u).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
      {presentation?.improvements.length ? <div className={styles.recommendationExplanation}>
        <h5 className={styles.subheading}>어떻게 개선되었나요?</h5>
        <ul className={styles.explanationList}>{presentation.improvements.map((item, index) => <li key={index}><strong>{item.title}</strong><p>{item.reason}</p>
          <details className={styles.recommendationEvidence}><summary>변경된 표현 보기</summary><dl><dt>내 답변</dt><dd>{item.beforeQuote}</dd><dt>추천 답변</dt><dd>{item.afterQuote}</dd></dl></details>
        </li>)}</ul>
      </div> : null}
      {presentation?.guides.length ? <div className={styles.recommendationExplanation}>
        <h5 className={styles.subheading}>직접 보완해 볼 내용</h5>
        <ul className={styles.explanationList}>{presentation.guides.map((item, index) => <li key={index}>{item.title ? <strong>{item.title}</strong> : null}<p>{item.action}</p></li>)}</ul>
      </div> : null}
      <div className={styles.recommendationActions}><button className={styles.secondaryButton} type="button" onClick={copy}>답변 복사</button><Link className={styles.practiceLink} href="/record/upload" prefetch={false}>다시 면접 연습하기 →</Link></div>
      <p className={styles.note}>실제 경험과 맞는지 확인하고 자신의 말로 연습해 보세요.</p>
      {copyMessage ? <p className={styles.note} role="status">{copyMessage}</p> : null}
    </> : <button className={styles.secondaryButton} type="button" disabled={busy || phase === "stale"} onClick={() => request(phase !== "uncertain")}>
      {busy ? phase === "checking" ? "저장된 답변 확인 중…" : "생성 중…" : phase === "uncertain" ? "저장된 답변 확인" : message ? "다시 시도" : "AI 추천 답변 받기"}
    </button>}
    {busy ? <p className={styles.note} role="status">{phase === "checking" ? "저장된 답변을 확인하고 있습니다." : "답변과 피드백을 바탕으로 추천 답변을 만들고 있습니다."}</p> : null}
    {message ? <p className={styles.note} role={["failed", "stale", "limited"].includes(phase) ? "alert" : "status"}>{message}</p> : null}
  </section>
}
