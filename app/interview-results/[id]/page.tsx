import Link from "next/link"
import { notFound, redirect } from "next/navigation"

import DashboardLayout from "../../components/DashboardLayout"
import RenameRecordButton from "../RenameRecordButton"
import DownloadPdfButton from "./DownloadPdfButton"
import FeedbackOverview from "./FeedbackOverview"
import AnswerRecommendation from "./AnswerRecommendation"
import FacialObservationDetails from "@/app/components/nonverbal/FacialObservationDetails"
import { recommendationView } from "@/lib/answer-recommendation"
import { questionFeedbackView, questionReviewGuide, unassignedQuestionFeedback } from "@/lib/question-feedback-view"
import { allocateVisibleFeedback, conciseQuestionEvaluation, feedbackLead } from "@/lib/result-feedback-presentation"
import { feedbackGenerationInfo } from "@/lib/feedback-origin"
import { buildResultComparison, type ComparisonSample } from "@/lib/result-comparison"
import {
  formatFullDate,
  getRecordMetrics,
  prioritizeComparisonRecords,
  resolveFillerState,
  toInterviewRecord,
} from "../_lib/record-insights"
import styles from "./detail-layout.module.css"
import ScoreSummary from "./ScoreSummary"
import { buildDetailScoreSummary } from "@/lib/detail-score-summary"
import { buildRecordScoreSummary } from "@/lib/record-score-summary"
import ReanalyzeButton from "./ReanalyzeButton"
import SourceMediaExperience from "./SourceMediaExperience"
import { buildAnswerReviewItems } from "@/lib/answer-review"
import { questionFeedbackHref, selectedResultQuestion } from "@/lib/result-question-navigation"
import { getRecordMediaKind } from "@/lib/config/media"
import { RECENT_RECORD_COMPARE_LIMIT } from "@/lib/config/pagination"
import {
  type FeedbackGenerationInput,
} from "@/lib/feedback"
import {
  buildNormalizedInterviewResult,
  type NormalizedInterviewResult,
} from "@/lib/interview-result-normalizer"
import connectDB from "@/lib/mongodb"
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis"
import {
  buildNonverbalInsights,
  buildOverallInterpretation,
  getGestureAssessment,
  normalizeNonverbalSummary,
  type NonverbalAnalysisSummary,
} from "@/lib/nonverbal/metrics"
import { formatProfileRole } from "@/lib/profile-labels"
import {
  getCurrentRecordOwner,
  getRecordOwnerFilter,
  type RecordOwnerContext,
} from "@/lib/record-ownership"
import Transcript from "@/models/Transcript"
import { analyzeFollowUpNeed } from "@/lib/follow-up-interview"
import { getInterviewRecordTitle } from "@/lib/interview-record-title"
import { isValidObjectId } from "@/lib/api/record-access"

type PageProps = {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ tab?: string; question?: string; questionId?: string; seek?: string }>
}

type TabId = "summary" | "questions" | "speech" | "source" | "trend"

type TranscriptRecordDoc = Parameters<typeof toInterviewRecord>[0] & {
  fileUrl?: unknown
  blobPathname?: unknown
  blobContentType?: unknown
  profileSnapshot?: unknown
  qaPairs?: unknown
  feedback?: unknown
  analysis?: unknown
  resultAnalysis?: unknown
  analysisStatus?: unknown
  analyzedAt?: unknown
  analysisVersion?: unknown
  analysisProvenance?: unknown
  nonverbalStatus?: unknown
  interviewMode?: unknown
  createdAt?: unknown
}

type MetricKey =
  | "relevance"
  | "structure"
  | "specificity"
  | "delivery"
  | "fluency"
  | "speakingPace"

type MetricItem = {
  key: MetricKey
  label: string
  value: number | null
}

type QuestionSection = {
  id: string
  order: number
  question: string
  transcript: string
  rawTranscript: string
  startTime: number | null
  endTime: number | null
  followUps: Array<{ sourceIndex: number; question: string; reason: string; answer: string; skipped: boolean; evaluation: Record<string, unknown> | null }>
}

const RESULT_TABS: Array<{ id: TabId; label: string }> = [
  { id: "summary", label: "총평" },
  { id: "questions", label: "질문별 답변" },
  { id: "speech", label: "말하기 습관" },
  { id: "source", label: "원문과 영상" },
  { id: "trend", label: "이전 기록 비교" },
]

const METRIC_LABELS: Record<MetricKey, string> = {
  relevance: "질문 적합도",
  structure: "답변 구조",
  specificity: "구체성",
  delivery: "핵심 전달력",
  fluency: "유창성",
  speakingPace: "말하기 속도",
}


export default async function InterviewResultDetailPage({
  params,
  searchParams,
}: PageProps) {
  const owner = await getCurrentRecordOwner()
  if (!owner) {
    redirect("/login?callbackUrl=/interview-results")
  }

  const { id } = await params
  if (!isValidObjectId(id)) notFound()

  await connectDB()

  const resolvedSearchParams = (await searchParams) ?? {}
  const ownerFilter = getRecordOwnerFilter(owner)
  const doc = (await Transcript.findOne({ _id: id, ...ownerFilter }).lean()) as TranscriptRecordDoc | null

  if (!doc) notFound()

  const record = toInterviewRecord(doc)
  const analysisSource = toObject(doc.analysis)
  const fileUrl = getAuthenticatedMediaUrl(record.id, doc)
  const embeddedNonverbal = normalizeNonverbalSummary(analysisSource.nonverbal)
  const embeddedHasNonverbal = hasNonverbalSignal(embeddedNonverbal)
  const storedNonverbalDoc = embeddedHasNonverbal
    ? null
    : await NonverbalAnalysis.findOne({
        recordId: record.id,
        $or: [
          { userId: owner.userId },
          ...(owner.includeAnonymous
            ? [{ userId: "" }, { userId: { $exists: false } }]
            : []),
        ],
      })
        .sort({ createdAt: -1 })
        .lean()
  const nonverbal = embeddedHasNonverbal
    ? embeddedNonverbal
    : normalizeNonverbalSummary(
        toObject(storedNonverbalDoc).analysis
      )
  const hasNonverbal = hasNonverbalSignal(nonverbal)
  const isVideoRecord =
    hasNonverbal ||
    getRecordMediaKind(doc) === "video"
  const profileRole = formatProfileRole(doc.profileSnapshot)
  const questionSections = buildQuestionSections(doc, record)
  const questionEntries = questionSections.map(section => ({ questionId: section.id, questionIndex: section.order - 1, questionText: section.question }))
  const unassignedFeedback = unassignedQuestionFeedback(doc, questionEntries)
  const isUploadInterview = getString(doc.interviewMode) === "UPLOAD"
  const rawTranscript = record.analysisTranscript || record.rawTranscript
  const metrics = getRecordMetrics(
    rawTranscript,
    record.speakingSpeed,
    record.silenceAnalysis,
    analysisSource.fillerWord
  )
  const normalizedResult = buildNormalizedInterviewResult({
    readOnlyPresentation: true,
    media: doc,
    storedResult: doc.resultAnalysis,
    storedFeedback: doc.feedback,
    analysisStatus: doc.analysisStatus,
    analysisVersion: doc.analysisVersion,
    analyzedAt: doc.analyzedAt,
    fallbackAnalyzedAt: record.updatedAt || record.createdAt,
    input: buildFeedbackInput(doc, record, questionSections),
    questionEntries: questionSections.map((section) => ({
      questionId: section.id,
      questionIndex: section.order - 1,
      questionText: section.question,
      transcript: section.transcript,
    })),
  })
  const metricItems = getMetricItems(normalizedResult)
  const scoreSummary = buildDetailScoreSummary(doc, normalizedResult.analysisStatus)
  const hasMetricData = metricItems.some(
    (item) => typeof item.value === "number" && Number.isFinite(item.value)
  )
  const canShowScoreUi =
    (normalizedResult.analysisStatus === "COMPLETED" || normalizedResult.analysisStatus === "PARTIAL") &&
    hasMetricData
  const fillerState = resolveFillerState(rawTranscript, analysisSource.fillerWord)
  const displayTitle = getDisplayTitle(record.fileName, profileRole, record.createdAt)
  const selectedQuestionIndex = selectedResultQuestion(questionSections, resolvedSearchParams.questionId, resolvedSearchParams.question)
  const selectedSeek = toNullableNumber(resolvedSearchParams.seek)
  const activeTab = resolveTab(resolvedSearchParams.tab)
  const previousMetrics = activeTab === "trend" ? await getPreviousRecordMetrics(owner, id, doc) : []
  const comparisonCurrent = activeTab === "trend" ? comparisonSample(doc) : null
  const comparison = comparisonCurrent ? buildResultComparison(comparisonCurrent, previousMetrics) : null
  const voiceUnavailable = !["COMPLETED", "PARTIAL"].includes(scoreSummary.analysisStatus) || ["FAILED", "PENDING", "PROCESSING", "UNAVAILABLE"].includes(String(toObject(toObject(doc.analysisProvenance).voice).status))
  const hasSilenceMeasurement = metrics.silenceTotalSeconds > 0 || toObject(toObject(doc.analysisProvenance).voice).silenceSource === "stt_segment_gaps"

  if (process.env.NODE_ENV !== "production") {
    console.debug("[InterviewResult]", {
      interviewId: record.id,
      analysisStatus: normalizedResult.analysisStatus,
      rawOverallScore: toObject(toObject(doc.feedback).scoreBreakdown).overallScore ?? null,
      normalizedOverallScore: normalizedResult.overallScore,
      competencyScoreKeys: metricItems
        .filter((item) => typeof item.value === "number")
        .map((item) => item.key),
      questionScoreCount: normalizedResult.questionResults.filter(
        (item) => typeof item.score === "number"
      ).length,
      missingFields: normalizedResult.consistency.missingFields,
      feedbackMode: feedbackGenerationInfo(doc).mode,
      calculatedOverallScore: normalizedResult.overallScore,
    })
  }

  return (
    <DashboardLayout active="record">
      <div className={`page-container page-container--dashboard space-y-6 pb-8 ${styles.page}`}>
        <header className={styles.header}>
          <Link href="/interview-results" className={styles.back}>← 목록으로 돌아가기</Link>
          <div className={styles.titleRow}>
            <div>
              <h1 className={styles.title}>면접 분석 리포트</h1>
              <p className={styles.recordTitle}>{displayTitle}</p>
              <div className={styles.metadata}>
                <span>{formatFullDate(record.createdAt)}</span>
                {profileRole ? <span>{profileRole}</span> : null}
                <span>{isVideoRecord ? "영상 면접" : "오디오 면접"}</span>
                {questionSections.length > 0 ? <span>질문 {questionSections.length}개</span> : null}
              </div>
            </div>
            <div className={styles.headerActions}>
              <RenameRecordButton recordId={record.id} initialFileName={record.fileName} />
              <DownloadPdfButton recordId={record.id} />
            </div>
          </div>
          <ScoreSummary summary={scoreSummary} />
        </header>

        <nav className={styles.tabs} aria-label="면접 결과 상세">
          {RESULT_TABS.map((tab) => (
            <Link key={tab.id} href={buildTabHref(tab.id, selectedQuestionIndex)} scroll={false}
              aria-current={activeTab === tab.id ? "page" : undefined}>
              {tab.label}
            </Link>
          ))}
        </nav>

        {activeTab === "summary" ? (
          <div className={styles.overview}>
            <FeedbackOverview record={doc} status={scoreSummary.analysisStatus} scores={normalizedResult.competencyScores} />
            {!canShowScoreUi ? <AnalysisStatePanel result={normalizedResult} recordId={record.id} message={getAnalysisStateMessage(normalizedResult)} /> : null}

            <NonverbalDetailsSection nonverbal={hasNonverbal ? nonverbal : null} isVideo={isVideoRecord} failed={doc.nonverbalStatus === "FAILED" || !["COMPLETED", "PARTIAL"].includes(scoreSummary.analysisStatus)} />
          </div>
        ) : null}

        {activeTab === "questions" ? (
          <Panel title="질문별 답변">
            <div className={styles.questionList}>
              {questionSections.length > 1 ? <nav className={styles.questionSelector} aria-label="질문 선택">
                {questionSections.map((section, index) => <Link key={section.id} href={questionFeedbackHref(section.id, index)} scroll={false} aria-current={selectedQuestionIndex === index ? "page" : undefined}>질문 {index + 1}</Link>)}
              </nav> : null}
              {unassignedFeedback.length && (normalizedResult.analysisStatus === "COMPLETED" || normalizedResult.analysisStatus === "PARTIAL") ? <details className={styles.disclosure}><summary>질문 연결을 확인할 수 없는 저장 피드백</summary><p className={styles.note}>다른 질문의 강점이나 보완점으로 임의 연결하지 않은 원문입니다.</p>{unassignedFeedback.map(value => <p className={styles.copy} key={value}>{value}</p>)}</details> : null}
              {questionSections.map((section, index) => {
                if (index !== selectedQuestionIndex) return null
                const questionResult =
                  normalizedResult.questionResults.find(
                    (item) => item.questionIndex === section.order - 1
                  ) ?? null
                const questionNarrative = questionFeedbackView(doc, questionEntries[index], questionEntries)
                const hasNarrative = [questionNarrative.evaluation, questionNarrative.strengths, questionNarrative.improvements, questionNarrative.unclassified].some(values => values.length > 0)
                const showQuestionFeedback = hasNarrative || !["COMPLETED", "PARTIAL"].includes(normalizedResult.analysisStatus)
                const suggestion = isUploadInterview && section.followUps.length === 0 ? analyzeFollowUpNeed({ question: section.question, answer: section.transcript, mode: "deep" }) : null
                const recommendationTarget = { questionIndex: section.order - 1, followUpIndex: null }
                const recommendation = recommendationView(doc, recommendationTarget)

                return (
                  <div
                    key={section.id}
                    className={styles.questionRow}
                    id={`question-${index}`}
                  >
                    <header className={styles.questionHeader}>
                      <div className={styles.questionMeta}>
                        <span>
                          질문 {index + 1}
                        </span>
                        {typeof section.startTime === "number" ? (
                          <span className="text-[12px] text-[#667085]">
                            {formatAnswerTime(section.startTime, section.endTime)}
                          </span>
                        ) : null}
                      </div>
                      <h3>{section.question}</h3>
                      {typeof questionResult?.score === "number" ? <p className={styles.questionScore}>질문 점수 <strong>{questionResult.score}<small>점 / 100점</small></strong></p> : null}
                    </header>
                    <div className={`${styles.actualAnswer} ${!showQuestionFeedback ? styles.answerWide : ""}`}>
                       <div className={styles.answer}>
                        <h4 className={styles.subheading}>내 실제 답변</h4>
                        <p className="min-w-0 whitespace-pre-wrap text-[14px] leading-7 text-[#17211D] [word-break:keep-all] [overflow-wrap:break-word]">
                          {renderHighlightedTranscript(section.rawTranscript)}
                        </p>
                       </div>
                       {!showQuestionFeedback ? <Link className={styles.practiceLink} href="?tab=source#source-transcript-title" scroll={false}>원문·영상으로 복습하기 →</Link> : null}
                    </div>
                    {showQuestionFeedback ? <div className={styles.questionFeedback}>
                      <h4 className={styles.subheading}>답변 평가</h4>
                      <QuestionNarrative question={section.question} answer={section.transcript} narrative={questionNarrative} ready={normalizedResult.analysisStatus === "COMPLETED" || normalizedResult.analysisStatus === "PARTIAL"} />
                      <Link className={styles.practiceLink} href={`?tab=source${section.startTime !== null ? `&seek=${section.startTime}` : ""}#source-transcript-title`} scroll={false}>원문·영상으로 복습하기 →</Link>
                    </div> : null}
                    <div className={styles.questionRecommendation}>
                      <AnswerRecommendation key={`${section.id}-${recommendation.sourceHash}`} recordId={record.id} target={recommendationTarget} initial={recommendation} answer={section.rawTranscript} />
                    </div>
                    {section.followUps.length || suggestion?.shouldAskFollowUp && suggestion.question ? <details className={`${styles.disclosure} ${styles.questionSupplement}`}>
                      <summary>꼬리질문과 다음 연습</summary>
                       {section.followUps.map((followUp, followUpIndex) => {
                         const followTarget = { questionIndex: section.order - 1, followUpIndex: followUp.sourceIndex }
                         const followRecommendation = recommendationView(doc, followTarget)
                         return (
                         <div key={`${section.id}-follow-up-${followUpIndex}`} className={styles.followUp}>
                           <p className="text-[12px] font-bold text-[#176B4D]">추가 질문 · {formatFollowUpReason(followUp.reason)}</p>
                           <p className="mt-2 text-[14px] font-semibold leading-6 text-[#17211D]">{followUp.question}</p>
                           <p className="mt-3 text-[13px] leading-6 text-[#52615B]">{followUp.skipped ? "사용자가 추가 질문을 건너뛰었습니다. 점수에는 반영하지 않습니다." : followUp.answer || "답변이 충분하지 않아 판단 보류로 처리했습니다."}</p>
                           <FollowUpEvaluationSummary evaluation={followUp.evaluation} />
                           <AnswerRecommendation key={`${section.id}-follow-${followUp.sourceIndex}-${followRecommendation.sourceHash}`} recordId={record.id} target={followTarget} initial={followRecommendation} answer={followUp.answer} />
                         </div>
                       )})}
                       {suggestion ? <PracticeFollowUpSuggestion suggestion={suggestion} /> : null}
                    </details> : null}
                  </div>
                )
              })}
            </div>
          </Panel>
        ) : null}

        {activeTab === "speech" && voiceUnavailable ? <Panel title="말하기 습관"><p className={styles.note}>현재 음성 분석 결과를 확인할 수 없습니다. 분석 상태를 확인한 후 다시 시도해 주세요.</p></Panel> : null}
        {activeTab === "speech" && !voiceUnavailable ? (
          <section className="grid gap-6 xl:grid-cols-2">
            <Panel title="필러워드 분석">
              <div className={styles.speechGroup}>
                <p className="text-[12px] font-bold text-[#52615B]">감지된 필러워드</p>
                <p className="mt-3 text-[32px] font-bold text-[#101828]">
                  {formatFillerHeadline(fillerState)}
                </p>
                <p className="mt-2 text-[13px] leading-6 text-[#667085]">{fillerState.message}</p>
                <p className={styles.note}>0회는 전사문에서 검출되지 않았다는 뜻입니다. 실제 발화에 추임새가 전혀 없었다는 의미는 아닙니다.</p>
                {fillerState.confidence === "low" ? <p className={styles.note}>분석 신뢰도가 낮아 실제 발화와 차이가 있을 수 있습니다. 원문·영상과 함께 확인하세요.</p> : null}
                {fillerState.items.some(item => item.count > 1) ? <p className={styles.copy}>반복 감지된 표현을 녹음에서 확인하고, 다음 답변에서는 해당 표현 대신 잠깐 쉬어 보세요.</p> : null}
                {typeof metrics.fillerDensityPer60Words === "number" ? (
                  <p className="mt-2 text-[12px] text-[#667085]">
                    60단어당 필러워드 수 {metrics.fillerDensityPer60Words}회
                  </p>
                ) : null}
              </div>

              <div className={styles.speechGroup}>
                <p className="text-[13px] font-bold text-[#17211D]">자주 사용한 표현</p>
                {fillerState.items.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {fillerState.items.map((item) => (
                      <div
                        key={item.word}
                        className="rounded-full border border-[#DDE8E2] bg-[#F7FBF9] px-3 py-2 text-[12px] font-semibold text-[#52615B]"
                      >
                        {item.word} {item.count}회
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-[13px] leading-6 text-[#667085]">
                    {fillerState.status === "not_available"
                      ? "STT 원문이 없어 정확한 필러 분석이 어렵습니다."
                      : "텍스트 기준으로 필러가 검출되지 않았습니다."}
                  </p>
                )}
              </div>

              {fillerState.items.some((item) => item.timestamps.length > 0) ? (
                <div className={styles.speechGroup}>
                  <p className="text-[13px] font-bold text-[#17211D]">탐지 시점 (구간 기준 추정)</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {fillerState.items.flatMap((item) =>
                      item.timestamps.map((timestamp, index) => (
                        <Link
                          key={`${item.word}-${timestamp}-${index}`}
                          href={`?tab=source&seek=${timestamp.toFixed(1)}`}
                          scroll={false}
                          className="rounded-full border border-action-secondary bg-action-secondary px-3 py-2 text-[12px] font-semibold text-action-primary transition hover:bg-action-secondary/80"
                        >
                          {item.word} · {formatSecondsLabel(timestamp)}
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </Panel>

            <Panel title="말하기 지표">
              <p className={styles.note}>SPM은 분당 발화 단위 수입니다. 현재 계산기는 한글 음절·영문자·숫자를 각각 1개로 세어 STT 구간 길이 합계(분)로 나눕니다. 구간 사이 침묵은 제외합니다.</p>
              <p className={styles.note}>{toObject(analysisSource.speakingSpeed).durationSource === "segments" ? "STT 타임스탬프 기반 속도입니다." : toObject(analysisSource.speakingSpeed).durationSource === "estimated" ? "발화 시간이 없어 텍스트 길이로 시간을 추정했습니다. 실제 속도와 다를 수 있습니다." : "과거 기록의 발화 시간 산출 방식이 확인되지 않습니다."} 속도 평가는 저장된 설명만 표시합니다.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <MetricStatCard
                  label="말하기 속도"
                  value={
                    metrics.hasSpeakingSpeedAnalysis
                      ? `${metrics.estimatedSpeechRate} SPM`
                      : "분석 불가"
                  }
                  description={
                    metrics.hasSpeakingSpeedAnalysis
                      ? metrics.speakingSpeedMessage || "당시 속도 평가 설명이 저장되지 않았습니다."
                      : "말하기 속도 데이터가 없습니다."
                  }
                />
                <MetricStatCard
                  label="침묵 시간"
                  value={
                    hasSilenceMeasurement
                      ? `${metrics.silenceTotalSeconds.toFixed(1)}초`
                      : "데이터 없음"
                  }
                  description={
                    hasSilenceMeasurement
                      ? `침묵 구간 ${metrics.silenceSectionCount}개`
                      : "저장된 침묵 구간이 없습니다."
                  }
                />
                <MetricStatCard
                  label="답변 길이 (어절)"
                  value={rawTranscript.trim() ? `${metrics.wordCount}어절` : "원문 없음"}
                  description="전체 전사문을 공백으로 나눈 어절 수입니다. 길수록 좋은 답변을 의미하지 않습니다."
                />
                <MetricStatCard
                  label="필러 분석 신뢰도"
                  value={formatFillerConfidence(fillerState.confidence)}
                  description={
                    fillerState.source === "segment"
                      ? "세그먼트 타임스탬프 기반"
                      : fillerState.source === "text"
                        ? "텍스트 기준 분석"
                        : "원문 없음"
                  }
                />
              </div>
              <p className={styles.note}>필러 신뢰도는 탐지 조건에 따른 안내 등급이며, 실제 정확도를 측정한 확률이 아닙니다. 침묵은 STT 발화 구간 사이 간격을 기준으로 분석합니다.</p>
              {record.silenceAnalysis?.silenceSections.some(section => section.type === "long_pause" || section.type === "break") ? <div className={styles.speechGroup}><p className={styles.note}>긴 침묵으로 분류된 구간입니다. 해당 답변을 다시 듣고, 다음 연습 전에 핵심어를 정리해 보세요. 침묵만으로 답변의 질을 판단하지 않습니다.</p><div className="flex flex-wrap gap-2">{record.silenceAnalysis.silenceSections.filter(section => section.type === "long_pause" || section.type === "break").map((section, index) => <Link className={styles.practiceLink} key={index} href={`?tab=source&seek=${section.start}`}>{formatSecondsLabel(section.start)} · {section.duration.toFixed(1)}초 확인 →</Link>)}</div></div> : null}
            </Panel>
          </section>
        ) : null}

        {activeTab === "source" ? (
          <SourceMediaExperience
            key={`${record.id}-${selectedSeek ?? "start"}`}
            recordId={record.id}
            fileName={record.fileName}
            fileUrl={fileUrl}
            questions={Array.isArray(doc.qaPairs) && doc.qaPairs.length > 0 ? buildAnswerReviewItems(doc.qaPairs) : questionSections.map((section) => ({
              id: section.id,
              order: section.order,
              question: section.question,
              answerText: section.transcript || "저장된 답변이 없습니다.",
              hasAnswer: Boolean(section.transcript),
              answerStartTime: section.startTime,
              answerEndTime: section.endTime,
            }))}
            initialSeekSeconds={selectedSeek}
          />
        ) : null}

        {activeTab === "trend" && comparison ? (
          <Panel title="이전 기록 비교">
            <p className={styles.note}>이번 기록보다 먼저 생성된 최근 {RECENT_RECORD_COMPARE_LIMIT}개 이내에서 {previousMetrics.length}개 기록을 조회했습니다. 같은 질문, 같은 직무 순으로 표시하며, 평균은 조건을 확인한 기록별 단순 산술평균입니다.</p>
            <p className={styles.note}>종합점수는 평가 규칙·반영 영역·비중이 확인되어 같은 기록만 비교합니다. 음성 지표는 STT·음성 설정을 확인하며, 낮은 신뢰도의 필러와 추정 시간 기반 속도는 제외합니다. 과거 기준이 확인되지 않으면 비교하지 않습니다.</p>
            <p className={styles.note}>수치의 증감만으로 실력 향상이나 저하를 판단하지 마세요. 질문·답변 길이·촬영 조건은 다를 수 있고, 속도와 답변 길이는 증가할수록 좋은 지표가 아닙니다.</p>
            {previousMetrics.length ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {([
                ["overallScore", "종합 점수", scoreSummary.overall, "점"],
                ["fillerCount", "감지된 필러워드", comparisonCurrent?.values.fillerCount ?? null, "회"],
                ["wordCount", "답변 길이", comparisonCurrent?.values.wordCount ?? null, "어절"],
                ["estimatedSpeechRate", "말하기 속도", comparisonCurrent?.values.estimatedSpeechRate ?? null, " SPM"],
              ] as const).map(([key, label, value, unit]) => <div key={key}>
                <ComparisonCard label={label} current={value === null ? "분석 데이터 없음" : `${formatAverage(value)}${unit}`} previous={comparison[key].average === null ? "비교 데이터 없음" : `${formatAverage(comparison[key].average!)}${unit}`} delta={comparison[key].delta} neutral />
                <p className={styles.note}>비교 가능 {comparison[key].count}개 / 조회 {previousMetrics.length}개{comparison[key].count === 1 ? " · 한 기록과의 비교로 추세를 판단하기 어렵습니다." : ""}</p>
                {comparison[key].count ? <details className={styles.disclosure}><summary>비교에 포함된 기록</summary><ul className={styles.checklist}>{comparison[key].samples.map(sample => <li key={sample.id}><Link href={`/interview-results/${sample.id}`}>{sample.title}</Link> · {formatFullDate(sample.date)}</li>)}</ul></details> : <p className={styles.note}>분석 결과 또는 동일한 산정 기준을 확인할 수 없습니다.</p>}
              </div>)}
            </div> : <p className={styles.note}>비교할 이전 면접 기록이 없습니다. 다음 연습 기록이 쌓이면 여기서 확인할 수 있습니다.</p>}
          </Panel>
        ) : null}
      </div>
    </DashboardLayout>
  )
}

function QuestionNarrative({ narrative, ready, question, answer }: { narrative: ReturnType<typeof questionFeedbackView>; ready: boolean; question: string; answer: string }) {
  if (!ready) return <p className={styles.note}>분석이 완료되면 이 답변의 평가를 확인할 수 있습니다.</p>
  const guide = questionReviewGuide(question, answer, [...narrative.evaluation, ...narrative.unclassified], narrative.improvements)
  const [assessment, strengths, improvements] = allocateVisibleFeedback([
    [...narrative.evaluation, ...narrative.unclassified], narrative.strengths, narrative.improvements,
  ])
  const evaluation = conciseQuestionEvaluation(assessment, answer)
  const { lead, detail } = feedbackLead(evaluation.join("\n\n"))
  return <>
    {lead ? <TextBlock label="핵심 평가" text={lead} /> : null}
    {strengths.length ? <TextBlock label="잘한 점" text={strengths.join("\n\n")} /> : null}
    {improvements.length ? <TextBlock label="개선할 점" text={improvements.join("\n\n")} /> : null}
    {detail || guide.quotes.length ? <details className={styles.disclosure}><summary>평가 근거 자세히 보기</summary>
      {detail ? <p className={styles.copy}>{detail}</p> : null}
      {guide.quotes.map(quote => <blockquote className={styles.practiceQuote} key={quote}>{quote}</blockquote>)}
    </details> : null}
    {guide.outline ? <details className={styles.disclosure}><summary>다음 답변 개선 가이드</summary><p className={styles.note}>개선할 점을 반영할 때 다음 순서를 참고해 보세요.</p><p className={styles.copy}>{guide.outline}</p></details> : null}
  </>
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={styles.panel}>
      <h2 className="text-[20px] font-bold tracking-[-0.02em] text-[#17211D]">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  )
}

function AnalysisStatePanel({
  result,
  recordId,
  message,
}: {
  result: NormalizedInterviewResult
  recordId: string
  message: string
}) {
  return (
    <div className="rounded-[18px] border border-[#E5ECE8] bg-white p-5">
      <p className="text-[14px] leading-7 text-[#667085]">{message}</p>
      {result.analysisStatus === "PARTIAL" || result.analysisStatus === "FAILED" ? (
        <div className="mt-4">
          <ReanalyzeButton recordId={recordId} variant="outline" />
        </div>
      ) : null}
    </div>
  )
}

function TextBlock({
  label,
  text,
  quote,
}: {
  label: string
  text: string
  quote?: boolean
}) {
  return (
    <div className={styles.textBlock}>
      <p className="text-[12px] font-bold text-[#52615B]">{label}</p>
      <p className="mt-2 whitespace-pre-line text-[14px] leading-7 text-[#17211D]">
        {quote ? `“${text}”` : text}
      </p>
    </div>
  )
}

function MetricStatCard({
  label,
  value,
  description,
}: {
  label: string
  value: string
  description: string
}) {
  return (
    <div className={styles.metricStat}>
      <p className="text-[12px] font-bold text-[#52615B]">{label}</p>
      <p className="mt-3 text-[22px] font-bold text-[#101828]">{value}</p>
      <p className="mt-2 text-[12px] leading-5 text-[#667085]">{description}</p>
    </div>
  )
}

function NonverbalDetailsSection({
  nonverbal,
  isVideo,
  failed = false,
}: {
  nonverbal: NonverbalAnalysisSummary | null
  isVideo: boolean
  failed?: boolean
}) {
  if (!isVideo) {
    return (
      <Panel title="비언어 표현 분석">
        <p className="text-[14px] leading-7 text-[#667085]">
          오디오 면접은 비언어 분석을 지원하지 않습니다. 영상 파일을 사용하면 표정, 시선, 자세와 제스처를 함께 확인할 수 있습니다.
        </p>
      </Panel>
    )
  }

  if (!nonverbal || failed) {
    return (
      <Panel title="비언어 표현 분석">
        <p className="text-[14px] leading-7 text-[#667085]">
          {failed ? "현재 공개할 수 있는 비언어 분석 결과가 없습니다. 상단 분석 상태와 제외 영역을 확인해 주세요." : "영상 비언어 분석 결과가 아직 저장되지 않았습니다. 분석이 완료되면 이곳에 표시됩니다."}
        </p>
      </Panel>
    )
  }

  const gestureAssessment = getGestureAssessment(nonverbal)
  const areas: Array<{ title: string; score: number | null; scoreLabel?: string; description?: string; rows: Array<[string, string]> }> = [
    {
      title: "A. 표정/얼굴",
      score: nonverbal.expressionScore,
      rows: [
        ["smileRatio (미소 비율)", formatNonverbalPercent(nonverbal.smileRatio)],
        ["neutralFaceRatio (무표정 비율)", formatNonverbalPercent(nonverbal.neutralFaceRatio)],
        ["blinkCount (눈 깜빡임)", `${nonverbal.blinkCount}회`],
        ["tensionHintScore (긴장 참고)", `${Math.round(nonverbal.tensionHintScore)}점`],
      ],
    },
    {
      title: "B. 시선/고개",
      score: nonverbal.gazeHeadScore,
      rows: [
        ["forwardGazeRatio (정면 응시)", formatNonverbalPercent(nonverbal.forwardGazeRatio)],
        ["gazeAwayCount (시선 이탈)", `${nonverbal.gazeAwayCount}회`],
        ["nodCount (끄덕임)", `${nonverbal.nodCount}회`],
        ["headShakeCount (좌우 흔들림)", `${nonverbal.headShakeCount}회`],
      ],
    },
    {
      title: "C. 자세",
      score: nonverbal.postureScore,
      rows: [
        ["postureStability (자세 안정성)", `${Math.round(nonverbal.postureStability)}점`],
        ["bodySwayScore (상체 흔들림)", `${Math.round(nonverbal.bodySwayScore)}점`],
        ["shoulderBalanceScore (어깨 균형)", `${Math.round(nonverbal.shoulderBalanceScore)}점`],
        ["slouchHintScore (구부정 참고)", `${Math.round(nonverbal.slouchHintScore)}점`],
      ],
    },
    {
      title: "D. 손동작/제스처",
      score: nonverbal.gestureScore,
      scoreLabel: gestureAssessment.label,
      description: gestureAssessment.description,
      rows: [
        ["handVisibilityRatio (손 관측 비율)", formatNonverbalPercent(nonverbal.handVisibilityRatio)],
        ["손동작 크기/빈도", gestureAssessment.movementLabel],
        ["얼굴·머리 주변 손동작", gestureAssessment.touchLabel],
        ["과도 제스처 참고", gestureAssessment.excessLabel],
      ],
    },
    {
      title: "E. 음성",
      score: nonverbal.voiceScore,
      rows: [
        ["speakingRate (말속도)", `${Math.round(nonverbal.speakingRate)} SPM`],
        ["pauseRatio (침묵 비율)", formatNonverbalPercent(nonverbal.pauseRatio)],
        ["fillerWordCount (추임새)", `${nonverbal.fillerWordCount}회`],
        ["voiceStabilityHint (음성 안정 참고)", `${Math.round(nonverbal.voiceStabilityHint)}점`],
      ],
    },
  ]

  const insights = buildNonverbalInsights(nonverbal)

  return (
    <section className={styles.nonverbal} aria-labelledby="overview-nonverbal">
      <h2 id="overview-nonverbal">비언어 분석</h2>
      <div className={styles.nonverbalTop}>
        <span>영상 분석 원점수 <strong>{typeof nonverbal.overallScore === "number" ? `${Math.round(nonverbal.overallScore)}점` : "분석 불가"}</strong></span>
        <span className={styles.note}>신뢰도 {formatNonverbalPercent(nonverbal.overallConfidence)}</span>
      </div>
      <p className={styles.copy}>{buildOverallInterpretation(nonverbal)}</p>
      <FacialObservationDetails summary={nonverbal.liveFacialObservations} />
      <p className={styles.note}>종합점수 반영 여부는 상단 점수 요약에서 확인하세요. 시선은 실제 눈동자 추적이 아닌 고개 방향 기반 정면 응시 추정값입니다.</p>
      {insights.filter((insight) => insight.title === "분석 신뢰도").map((insight) => <p className={styles.note} key={insight.title}>{insight.description}</p>)}
      <div className={styles.nonverbalAreas}>
        {areas.slice(0, 4).map((area) => {
          const interpretation = insights.find((insight) => insight.title === area.title.slice(3))
          return <div className={styles.nonverbalArea} key={area.title}>
            <h3>{area.title.slice(3)} · {area.scoreLabel ?? (typeof area.score === "number" ? `${Math.round(area.score)}점` : "미측정")}</h3>
            <p className={styles.note}>{interpretation?.description ?? area.description ?? "점수를 산정할 만큼 안정적으로 관측되지 않았습니다. 영상 구도와 감지 상태를 함께 확인해 주세요."}</p>
            {area.description && interpretation ? <p className={styles.note}>{area.description}</p> : null}
          </div>
        })}
      </div>
      <details className={styles.disclosure}>
        <summary>측정 근거 보기</summary>
        <p className={styles.note}>샘플 프레임 {nonverbal.sampledFrames}개 · 처리 {nonverbal.processedFrames}개 · 분석 {nonverbal.analyzedFrames}개 · 실패 {nonverbal.failedFrames}개</p>
        <p className={styles.note}>분석 길이 {formatNonverbalDuration(nonverbal.durationSeconds)} · 신뢰도 {formatNonverbalPercent(nonverbal.overallConfidence)}</p>
        <p className={styles.note}>감지율: 얼굴 {formatNonverbalPercent(nonverbal.faceDetectionRatio)}, 자세 {formatNonverbalPercent(nonverbal.poseDetectionRatio)}, 손 {formatNonverbalPercent(nonverbal.handDetectionRatio)}</p>
        <div className={styles.measurementGrid}>
          {areas.map((area) => <div key={area.title}>
            <h3>{area.title === "E. 음성" ? "음성 안정 참고 · 정식 음성 영역 점수와 별개" : area.title.slice(3)}</h3>
            <p className={styles.note}>{area.scoreLabel ?? (typeof area.score === "number" ? `${Math.round(area.score)}점` : "분석 불가")}</p>
            {area.rows.map(([label, value]) => <div key={label} className={styles.measurementRow}><span>{label}</span><span>{value}</span></div>)}
          </div>)}
        </div>
        {insights.filter((insight) => insight.title === "음성").map((insight) => <p className={styles.note} key={insight.title}>음성 안정 참고: {insight.description}</p>)}
      </details>
    </section>
  )
}

function formatNonverbalPercent(value: number) {
  return `${Math.round(value * 100)}%`
}

function formatNonverbalDuration(value: number) {
  const seconds = Math.max(0, Math.round(value))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function ComparisonCard({
  label,
  current,
  previous,
  delta,
  positiveWhenHigher,
  neutral,
}: {
  label: string
  current: string
  previous: string
  delta: number | null
  positiveWhenHigher?: boolean
  neutral?: boolean
}) {
  const tone =
    delta === null || neutral
      ? "neutral"
      : positiveWhenHigher
        ? delta >= 0
          ? "positive"
          : "negative"
        : delta <= 0
          ? "positive"
          : "negative"
  const toneClass =
    tone === "positive"
      ? "text-action-primary"
      : tone === "negative"
        ? "text-[#B42318]"
        : "text-[#52615B]"

  return (
    <div className={styles.comparison}>
      <p className="text-[12px] font-bold text-[#52615B]">{label}</p>
      <p className="mt-3 text-[18px] font-bold text-[#17211D]">{current}</p>
      <p className="mt-1 text-[12px] text-[#667085]">이전 평균 {previous}</p>
      <p className={`mt-3 text-[13px] font-semibold ${toneClass}`}>
        {delta === null ? "비교 불가" : `${delta > 0 ? "↑ 상승" : delta < 0 ? "↓ 하락" : "변화 없음"} ${formatDelta(delta)}`}
      </p>
    </div>
  )
}

function buildFeedbackInput(
  doc: TranscriptRecordDoc,
  record: ReturnType<typeof toInterviewRecord>,
  questionSections: QuestionSection[]
): FeedbackGenerationInput {
  const analysisSource = toObject(doc.analysis)
  return {
    transcript: record.normalizedTranscript || record.transcriptText,
    question: record.question,
    questions: questionSections.map((section) => section.question),
    qaPairs: Array.isArray(doc.qaPairs) ? (doc.qaPairs as FeedbackGenerationInput["qaPairs"]) : [],
    speakingSpeed: analysisSource.speakingSpeed,
    silenceAnalysis: analysisSource.silenceAnalysis,
    silenceTime: analysisSource.silenceTime,
    fillerWord: analysisSource.fillerWord,
    nonverbal: analysisSource.nonverbal,
    profileSnapshot: doc.profileSnapshot,
  }
}

function buildQuestionSections(
  doc: TranscriptRecordDoc,
  record: ReturnType<typeof toInterviewRecord>
) {
  const qaPairs = Array.isArray(doc.qaPairs) ? doc.qaPairs : []
  const sections = qaPairs
    .map((item) => {
      const source = toObject(item)
      const questionIndex = parseFiniteNumber(source.questionIndex)
      const questionText = getString(source.questionText)
      if (questionIndex === null || !questionText) return null

      const transcript = getString(source.answerText)
      return {
        id: getString(source.questionId) || `question-${questionIndex + 1}`,
        order: questionIndex + 1,
        question: questionText,
        transcript,
        rawTranscript: transcript,
        startTime: parseFiniteNumber(source.answerStartTime),
        endTime: parseFiniteNumber(source.answerEndTime),
        followUps: Array.isArray(source.followUps) ? source.followUps.map((value, sourceIndex) => {
          const followUp = toObject(value)
          const evaluation = toObject(followUp.evaluation)
          return { sourceIndex, question: getString(followUp.question), reason: getString(followUp.reason), answer: getString(followUp.answer), skipped: followUp.skipped === true, evaluation: Object.keys(evaluation).length ? evaluation : null }
        }).filter((item) => item.question) : [],
      }
    })
    .filter((item): item is QuestionSection => Boolean(item))
    .sort((left, right) => left.order - right.order)

  if (sections.length > 0) return sections

  return [
    {
      id: "question-1",
      order: 1,
      question: record.question || "질문 정보 없음",
      transcript: record.normalizedTranscript || record.transcriptText,
      rawTranscript: record.rawTranscript || record.normalizedTranscript || record.transcriptText,
      startTime: null,
      endTime: null,
      followUps: [],
    },
  ]
}

function getMetricItems(result: NormalizedInterviewResult): MetricItem[] {
  return [
    { key: "relevance", label: METRIC_LABELS.relevance, value: result.competencyScores.relevance },
    { key: "structure", label: METRIC_LABELS.structure, value: result.competencyScores.structure },
    { key: "specificity", label: METRIC_LABELS.specificity, value: result.competencyScores.specificity },
    { key: "delivery", label: METRIC_LABELS.delivery, value: result.competencyScores.delivery },
    { key: "fluency", label: METRIC_LABELS.fluency, value: result.competencyScores.fluency },
    { key: "speakingPace", label: METRIC_LABELS.speakingPace, value: result.competencyScores.speakingPace },
  ]
}

function formatFollowUpReason(reason: string) {
  return ({ missing_metric: "구체적 수치", unclear_role: "본인 역할", missing_reasoning: "판단 근거", weak_job_connection: "직무 연결", needs_deeper_validation: "경험 검증", too_abstract: "구체화" } as Record<string, string>)[reason] || "추가 확인"
}

function FollowUpEvaluationSummary({ evaluation }: { evaluation: Record<string, unknown> | null }) {
  if (!evaluation || evaluation.status === "insufficient") {
    return <p className="mt-3 text-[12px] leading-5 text-[#667085]">{typeof evaluation?.message === "string" ? evaluation.message : "답변 정보가 부족해 검증 대응 점수를 계산하지 않았습니다."}</p>
  }
  const labels: Array<[string, string]> = [["directness", "질문 직접 답변"], ["evidence", "구체적 근거"], ["reasoning", "논리와 판단"], ["consistency", "원답변 일관성"], ["delivery", "전달 안정성"]]
  return <div className="mt-3 grid gap-1 text-[12px] text-[#52615B]">{labels.map(([key, label]) => {
    const item = toObject(evaluation[key]); const score = parseFiniteNumber(item.score)
    return <p key={key}>{label} · {score === null ? "판단 보류" : `${Math.round(score)}점`} {getString(item.evidence)}</p>
  })}{typeof evaluation.feedback === "string" ? <p className="mt-1 font-medium text-[#176B4D]">{evaluation.feedback}</p> : null}</div>
}

function PracticeFollowUpSuggestion({ suggestion }: { suggestion: ReturnType<typeof analyzeFollowUpNeed> }) {
  if (!suggestion.shouldAskFollowUp || !suggestion.question) return null
  return <div className="mt-3 rounded-[16px] border border-[#DCE9E2] bg-[#FAFCFB] p-4">
    <p className="text-[12px] font-bold text-[#52615B]">다음 연습에서 나올 수 있는 꼬리질문</p>
    <p className="mt-2 text-[13px] font-semibold leading-6 text-[#17211D]">{suggestion.question}</p>
    <p className="mt-1 text-[12px] text-[#667085]">영상 업로드 면접에서는 추천만 제공하며 점수에는 반영하지 않습니다.</p>
  </div>
}

function getDisplayTitle(fileName: string, profileRole: string, createdAt: string) {
  if (fileName.trim()) return getInterviewRecordTitle(fileName)
  if (profileRole) return `${profileRole} 면접 결과`
  return `면접 결과 · ${formatFullDate(createdAt)}`
}

function getAnalysisStateMessage(result: NormalizedInterviewResult) {
  switch (result.analysisStatus) {
    case "PROCESSING":
      return "면접 결과를 분석하고 있습니다."
    case "FAILED":
      return "면접 분석 중 오류가 발생했습니다."
    case "PARTIAL":
      return result.consistency.valid
        ? "일부 점수 데이터가 누락되었습니다."
        : "답변 분석은 완료되었지만 점수 데이터가 저장되지 않았습니다."
    case "PENDING":
      return "분석 결과 없음"
    case "COMPLETED":
      return typeof result.overallScore === "number"
        ? "분석 완료"
        : "점수 계산 중"
    default:
      return "분석 데이터 없음"
  }
}

function formatFillerHeadline(state: ReturnType<typeof resolveFillerState>) {
  if (state.status === "not_available" || state.totalCount === null) return "분석 불가"
  return `${state.totalCount}회`
}

function formatFillerConfidence(confidence: string) {
  switch (confidence) {
    case "high":
      return "높음"
    case "medium":
      return "보통"
    case "low":
      return "낮음"
    default:
      return "확인 불가"
  }
}

function renderHighlightedTranscript(text: string) {
  return text.split(/(\s+)/).map((token, index) => {
    const content = token
    if (!/^(음|어|아|엇|저|네|그러니까|약간|이제|일단|사실|솔직히|뭔가|뭐랄까|아무래도|어쨌든)$/u.test(token)) {
      return <span key={`${token}-${index}`}>{content}</span>
    }
    return (
      <span
        key={`${token}-${index}`}
        title="필러 표현으로 탐지되었습니다."
        className="decoration-[#F1B16E] decoration-2 underline underline-offset-4"
      >
        {content}
      </span>
    )
  })
}

async function getPreviousRecordMetrics(
  owner: RecordOwnerContext,
  recordId: string,
  doc: TranscriptRecordDoc
) {
  const createdAt = normalizeDate(doc.createdAt)
  if (!createdAt) return []
  const previousDocs = (await Transcript.find({
    ...getRecordOwnerFilter(owner),
    _id: { $ne: recordId },
    ...(createdAt ? { createdAt: { $lt: createdAt } } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(RECENT_RECORD_COMPARE_LIMIT)
    .lean()) as TranscriptRecordDoc[]

  const current = toInterviewRecord(doc)
  const prioritized = prioritizeComparisonRecords(current, previousDocs.map(toInterviewRecord))
  const docsById = new Map(previousDocs.map((item) => [String(item._id ?? ""), item]))

  return prioritized.map(record => comparisonSample(docsById.get(record.id)!))
}

function comparisonSample(doc: TranscriptRecordDoc): ComparisonSample {
  const record = toInterviewRecord(doc)
  const source = toObject(doc.analysis)
  const transcript = record.analysisTranscript || record.rawTranscript
  const metrics = getRecordMetrics(transcript, record.speakingSpeed, record.silenceAnalysis, source.fillerWord)
  const summary = buildRecordScoreSummary(doc)
  const voiceFailed = ["FAILED", "PENDING", "PROCESSING", "UNAVAILABLE"].includes(String(toObject(toObject(doc.analysisProvenance).voice).status))
  return { id: record.id, title: getInterviewRecordTitle(record.fileName), date: record.createdAt, record: doc, summary, values: {
    overallScore: summary.overall,
    fillerCount: voiceFailed ? null : resolveFillerState(transcript, source.fillerWord).totalCount,
    wordCount: transcript.trim() ? metrics.wordCount : null,
    estimatedSpeechRate: !voiceFailed && metrics.hasSpeakingSpeedAnalysis ? metrics.estimatedSpeechRate : null,
  } }
}

function getAuthenticatedMediaUrl(recordId: string, doc: TranscriptRecordDoc) {
  return getString(doc.blobPathname) || getString(doc.fileUrl)
    ? `/api/records/${encodeURIComponent(recordId)}/media`
    : ""
}

function hasNonverbalSignal(summary: NonverbalAnalysisSummary) {
  return (
    (typeof summary.overallScore === "number" && summary.overallScore > 0) ||
    summary.sampledFrames > 0 ||
    summary.processedFrames > 0 ||
    summary.analyzedFrames > 0
  )
}

function resolveTab(value: string | undefined): TabId {
  return RESULT_TABS.some((tab) => tab.id === value) ? (value as TabId) : "summary"
}

function buildTabHref(tab: TabId, selectedQuestionIndex: number) {
  const params = new URLSearchParams()
  params.set("tab", tab)
  if (tab === "questions") {
    params.set("question", String(selectedQuestionIndex))
  }
  return `?${params.toString()}`
}

function formatAnswerTime(start: number | null, end: number | null) {
  if (typeof start === "number" && typeof end === "number") {
    return `${formatSecondsLabel(start)} - ${formatSecondsLabel(end)}`
  }
  if (typeof start === "number") return formatSecondsLabel(start)
  return "시간 정보 없음"
}

function formatSecondsLabel(value: number) {
  const totalSeconds = Math.max(0, Math.floor(value))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, "0")
  return `${minutes}:${seconds}`
}

function formatDelta(value: number) {
  const rounded = Math.round(value * 10) / 10
  return rounded > 0 ? `+${rounded}` : String(rounded)
}

function formatAverage(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function parseFiniteNumber(value: unknown) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null
  const numericValue = Number(value)
  return Number.isFinite(numericValue) ? numericValue : null
}

function toNullableNumber(value: unknown) {
  return parseFiniteNumber(value)
}

function normalizeDate(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date
  }
  return null
}

function getString(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function toObject(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}
