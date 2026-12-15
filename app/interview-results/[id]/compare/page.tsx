import Link from "next/link"
import { notFound, redirect } from "next/navigation"

import DashboardLayout from "../../../components/DashboardLayout"
import {
  COMPARE_RECORD_HISTORY_LIMIT,
  COMPARE_RECORDS_PER_PAGE,
} from "@/lib/config/pagination"
import connectDB from "@/lib/mongodb"
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis"
import { getCurrentRecordOwner, getRecordOwnerFilter, type RecordOwnerContext } from "@/lib/record-ownership"
import Transcript from "@/models/Transcript"
import {
  formatDuration,
  formatFullDate,
  getRecordMetrics,
  prioritizeComparisonRecords,
  toInterviewRecord,
} from "../../_lib/record-insights"

type CompareMode = "recent3" | "recent7" | "recent30" | "record"

type PageProps = {
  params: Promise<{
    id: string
  }>
  searchParams?: Promise<{
    mode?: string
    compareId?: string
    refPage?: string
    selectPage?: string
  }>
}

type TranscriptRecordDoc = Parameters<typeof toInterviewRecord>[0] & {
  userId?: unknown
}

type NonverbalDoc = {
  analysis?: {
    smileRatio?: unknown
    blinkCount?: unknown
    handUsageRatio?: unknown
    detectedPostureFrames?: unknown
    totalFrames?: unknown
  } | null
}

type NonverbalSummary = {
  smileRatio: number
  blinkCount: number
  handUsageRatio: number
  detectedPostureFrames: number
  totalFrames: number
} | null

type ComparisonMetrics = {
  overallScore: number | null
  fillerCount: number
  wordCount: number
  silenceTotalSeconds: number
  estimatedSpeechRate: number
  averageSentenceLength: number
  hasSpeakingSpeedAnalysis: boolean
}

type ComparisonRow = {
  label: string
  current: string
  previous: string
  change: string
  tone: "positive" | "negative" | "neutral"
}

const COMPARE_MODES: Array<{ id: CompareMode; label: string }> = [
  { id: "recent3", label: "관련 이전 3개" },
  { id: "recent7", label: "최근 7일" },
  { id: "recent30", label: "최근 30일" },
  { id: "record", label: "특정 기록 선택" },
]

export default async function InterviewResultComparePage({
  params,
  searchParams,
}: PageProps) {
  const owner = await getCurrentRecordOwner()
  if (!owner) {
    redirect("/login?callbackUrl=/interview-results")
  }

  await connectDB()

  const { id } = await params
  const resolvedSearchParams = (await searchParams) ?? {}
  const mode = toCompareMode(resolvedSearchParams.mode)
  const requestedCompareId = resolvedSearchParams.compareId?.trim() ?? ""
  const referencePage = toPageNumber(resolvedSearchParams.refPage)
  const selectPage = toPageNumber(resolvedSearchParams.selectPage)

  const ownerFilter = getRecordOwnerFilter(owner)
  const doc = (await Transcript.findOne({ _id: id, ...ownerFilter }).lean()) as TranscriptRecordDoc | null
  if (!doc) {
    notFound()
  }

  const record = toInterviewRecord(doc)
  const metrics = {
    ...getRecordMetrics(
      record.transcriptText,
      record.speakingSpeed,
      record.silenceAnalysis
    ),
    overallScore: record.overallScore,
  }

  const currentCreatedAt =
    doc.createdAt instanceof Date
      ? doc.createdAt
      : new Date(doc.createdAt as string | number | Date)
  const hasCurrentCreatedAt = Number.isFinite(currentCreatedAt.getTime())

  const previousRecordFilter = {
    ...ownerFilter,
    _id: { $ne: id },
    ...(hasCurrentCreatedAt ? { createdAt: { $lt: currentCreatedAt } } : {}),
  }

  const previousDocs = (await Transcript.find(previousRecordFilter)
    .sort({ createdAt: -1 })
    .limit(COMPARE_RECORD_HISTORY_LIMIT)
    .lean()) as TranscriptRecordDoc[]
  const previousRecords = prioritizeComparisonRecords(
    record,
    previousDocs.map(toInterviewRecord)
  )

  if (previousRecords.length === 0) {
    return (
      <DashboardLayout active="record">
        <div className="space-y-4">
          <section className="rounded-[24px] border border-[#E7ECE9] bg-white px-6 py-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <Link
              href={`/interview-results/${record.id}`}
              className="inline-flex items-center rounded-full border border-action-secondary bg-action-secondary px-4 py-2 text-[13px] font-bold text-action-primary transition hover:bg-action-secondary/80"
            >
              ← 상세 결과로 돌아가기
            </Link>
            <h1 className="mt-4 text-[28px] font-extrabold tracking-[-0.02em] text-[#111827]">
              비교할 이전 기록이 아직 없습니다.
            </h1>
            <p className="mt-3 text-[14px] leading-7 text-[#66746D]">
              현재 기록보다 먼저 저장된 결과가 있어야 비교할 수 있습니다.
            </p>
          </section>
        </div>
      </DashboardLayout>
    )
  }

  const currentNonverbal = await getNonverbalSummary(record, owner)
  const selectedReference = getSelectedReference({
    mode,
    previousRecords,
    requestedCompareId,
    currentCreatedAt,
    hasCurrentCreatedAt,
  })

  if (selectedReference.records.length === 0) {
    return (
      <DashboardLayout active="record">
        <div className="page-container page-container--wide space-y-4">
          <section className="rounded-[24px] border border-[#E7ECE9] bg-white px-6 py-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
            <Link
              href={`/interview-results/${record.id}/compare`}
              className="inline-flex items-center rounded-full border border-action-secondary bg-action-secondary px-4 py-2 text-[13px] font-bold text-action-primary transition hover:bg-action-secondary/80"
            >
              ← 기본 비교로 돌아가기
            </Link>
            <h1 className="mt-4 text-[28px] font-extrabold tracking-[-0.02em] text-[#111827]">
              선택한 기준에 맞는 비교 기록이 없습니다.
            </h1>
            <p className="mt-3 text-[14px] leading-7 text-[#66746D]">
              다른 기간 기준이나 특정 기록 선택으로 다시 확인해 보세요.
            </p>
          </section>
        </div>
      </DashboardLayout>
    )
  }

  const referenceMetrics = getReferenceMetrics(selectedReference.records)
  const referenceNonverbal = await getReferenceNonverbal(
    selectedReference.records,
    selectedReference.mode,
    owner
  )
  const rows = getComparisonRows(metrics, referenceMetrics, currentNonverbal, referenceNonverbal)
  const pagedReferenceRecords = paginateRecords(selectedReference.records, referencePage)
  const pagedSelectableRecords = paginateRecords(previousRecords, selectPage)

  return (
    <DashboardLayout active="record">
      <div className="space-y-4">
        <section className="rounded-[24px] border border-[#E7ECE9] bg-white px-6 py-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <Link
                href={`/interview-results/${record.id}`}
                className="inline-flex items-center rounded-full border border-action-secondary bg-action-secondary px-4 py-2 text-[13px] font-bold text-action-primary transition hover:bg-action-secondary/80"
              >
                ← 상세 결과로 돌아가기
              </Link>
              <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.18em] text-[#74837C]">
                Compare Detail
              </p>
              <h1 className="mt-2 text-[30px] font-extrabold tracking-[-0.02em] text-[#111827]">
                {selectedReference.heading}
              </h1>
              <p className="mt-3 max-w-[760px] text-[14px] leading-7 text-[#66746D]">
                {selectedReference.description}
              </p>
            </div>

            <div className="rounded-[20px] border border-[#DDEBE3] bg-[#F4FCF7] px-5 py-4 text-right">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#5B7C6A]">
                Current Score
              </p>
              <div className="mt-1 flex items-end justify-end gap-2">
                <span className="text-[42px] font-extrabold leading-none text-[#111827]">
                  {typeof metrics.overallScore === "number"
                    ? Math.round(metrics.overallScore)
                    : "분석 불가"}
                </span>
                {typeof metrics.overallScore === "number" ? (
                  <span className="pb-1 text-[15px] font-semibold text-[#7C8A84]">/ 100</span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-2.5">
            {COMPARE_MODES.map((item) => (
              <CompareModeButton
                key={item.id}
                currentId={record.id}
                mode={item.id}
                compareId={selectedReference.selectedRecord?.id ?? ""}
                active={selectedReference.mode === item.id}
                label={item.label}
              />
            ))}
          </div>
        </section>

        <section className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
          <div className="space-y-4">
            <div className="rounded-[24px] border border-[#DDEBE3] bg-[linear-gradient(180deg,#FBFDFB_0%,#F1FAF5_100%)] p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
              <div className="grid gap-3 md:grid-cols-2">
                <SummaryCard
                  label="현재 기록"
                  title={record.fileName}
                  meta={`${formatFullDate(record.createdAt)} · ${
                    typeof metrics.overallScore === "number"
                      ? `${Math.round(metrics.overallScore)}점`
                      : "저장된 종합평가 없음"
                  }`}
                />
                <SummaryCard
                  label={selectedReference.summaryLabel}
                  title={selectedReference.summaryTitle}
                  meta={selectedReference.summaryMeta}
                />
              </div>

              <div className="mt-5 space-y-3">
                {rows.map((row) => (
                  <ComparisonRowCard key={row.label} row={row} />
                ))}
              </div>
            </div>

            {selectedReference.selectedRecord ? (
              <section className="grid gap-4 xl:grid-cols-2">
                <TranscriptCard
                  label="현재 원문"
                  title={record.fileName}
                  transcript={record.transcriptText}
                />
                <TranscriptCard
                  label="비교 원문"
                  title={selectedReference.selectedRecord.fileName}
                  transcript={selectedReference.selectedRecord.transcriptText}
                />
              </section>
            ) : null}
          </div>

          <aside className="space-y-4">
            <div className="rounded-[24px] border border-[#E7ECE9] bg-white px-5 py-5 shadow-[0_12px_28px_rgba(15,23,42,0.04)]">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#74837C]">
                Reference Records
              </p>
              <h3 className="mt-2 text-[20px] font-extrabold tracking-[-0.02em] text-[#111827]">
                {selectedReference.referencePanelTitle}
              </h3>
              <div className="mt-4 space-y-3">
                {pagedReferenceRecords.items.map((item) => (
                  <ReferenceRecordCard
                    key={item.id}
                    currentId={record.id}
                    record={item}
                    active={selectedReference.selectedRecord?.id === item.id}
                    selectable={selectedReference.mode === "record"}
                    refPage={referencePage}
                    selectPage={selectPage}
                  />
                ))}
              </div>
              {pagedReferenceRecords.totalPages > 1 ? (
                <PaginationNav
                  currentId={record.id}
                  mode={selectedReference.mode}
                  compareId={selectedReference.selectedRecord?.id ?? ""}
                  currentPage={pagedReferenceRecords.currentPage}
                  totalPages={pagedReferenceRecords.totalPages}
                  pageKey="refPage"
                  refPage={referencePage}
                  selectPage={selectPage}
                />
              ) : null}
            </div>

            {selectedReference.mode === "record" ? (
              <div className="rounded-[24px] border border-[#E7ECE9] bg-white px-5 py-5 shadow-[0_12px_28px_rgba(15,23,42,0.04)]">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#74837C]">
                  Pick Record
                </p>
                <h3 className="mt-2 text-[20px] font-extrabold tracking-[-0.02em] text-[#111827]">
                  다른 이전 결과 선택
                </h3>
                <div className="mt-4 space-y-3">
                  {pagedSelectableRecords.items.map((item) => (
                    <ReferenceRecordCard
                      key={item.id}
                      currentId={record.id}
                      record={item}
                      active={selectedReference.selectedRecord?.id === item.id}
                      selectable
                      refPage={referencePage}
                      selectPage={selectPage}
                    />
                  ))}
                </div>
                {pagedSelectableRecords.totalPages > 1 ? (
                  <PaginationNav
                    currentId={record.id}
                    mode={selectedReference.mode}
                    compareId={selectedReference.selectedRecord?.id ?? ""}
                    currentPage={pagedSelectableRecords.currentPage}
                    totalPages={pagedSelectableRecords.totalPages}
                    pageKey="selectPage"
                    refPage={referencePage}
                    selectPage={selectPage}
                  />
                ) : null}
              </div>
            ) : null}

            <div className="rounded-[24px] border border-[#E7ECE9] bg-white px-5 py-5 shadow-[0_12px_28px_rgba(15,23,42,0.04)]">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#74837C]">
                Current Snapshot
              </p>
              <div className="mt-4 grid gap-3">
                <MiniMetric label="예상 길이" value={formatDuration(metrics.estimatedSeconds)} />
                <MiniMetric label="단어 수" value={`${metrics.wordCount}개`} />
                <MiniMetric label="간투어" value={`${metrics.fillerCount}회`} />
                <MiniMetric
                  label="발화 속도"
                  value={
                    metrics.hasSpeakingSpeedAnalysis
                      ? `${metrics.estimatedSpeechRate} SPM`
                      : "데이터 없음"
                  }
                />
              </div>
            </div>
          </aside>
        </section>
      </div>
    </DashboardLayout>
  )
}

function CompareModeButton({
  currentId,
  mode,
  compareId,
  active,
  label,
}: {
  currentId: string
  mode: CompareMode
  compareId: string
  active: boolean
  label: string
}) {
  const href = buildCompareHref({
    currentId,
    mode,
    compareId: mode === "record" ? compareId : "",
  })

  return (
    <Link
      href={href}
      className={[
        "inline-flex min-h-[42px] items-center justify-center rounded-[13px] px-4 py-2.5 text-[13px] font-extrabold transition",
        active
          ? "bg-action-primary text-action-text shadow-[0_10px_22px_rgba(4,120,87,0.22)] hover:bg-action-hover"
          : "border border-action-secondary bg-action-secondary text-action-primary hover:bg-action-secondary/80",
      ].join(" ")}
    >
      {label}
    </Link>
  )
}

function ReferenceRecordCard({
  currentId,
  record,
  active,
  selectable,
  refPage,
  selectPage,
}: {
  currentId: string
  record: ReturnType<typeof toInterviewRecord>
  active: boolean
  selectable: boolean
  refPage: number
  selectPage: number
}) {
  const className = [
    "block rounded-[16px] border px-4 py-4 transition",
    active
      ? "border-[#BFE7CF] bg-[#F4FCF7]"
      : "border-[#EDF1EE] bg-[#FAFBFB] hover:border-[#D7EADF] hover:bg-white",
  ].join(" ")

  if (!selectable) {
    return (
      <div className={className}>
        <p className="text-[14px] font-bold text-[#111827]">{record.fileName}</p>
        <p className="mt-1 text-[12px] text-[#66746D]">{formatFullDate(record.createdAt)}</p>
      </div>
    )
  }

  return (
    <Link
      href={buildCompareHref({
        currentId,
        mode: "record",
        compareId: record.id,
        refPage,
        selectPage,
      })}
      className={className}
    >
      <p className="text-[14px] font-bold text-[#111827]">{record.fileName}</p>
      <p className="mt-1 text-[12px] text-[#66746D]">{formatFullDate(record.createdAt)}</p>
    </Link>
  )
}

function SummaryCard({
  label,
  title,
  meta,
}: {
  label: string
  title: string
  meta: string
}) {
  return (
    <div className="rounded-[20px] border border-[#DDEBE3] bg-white px-5 py-5">
      <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#74837C]">
        {label}
      </p>
      <h2 className="mt-2 text-[20px] font-extrabold tracking-[-0.02em] text-[#111827]">
        {title}
      </h2>
      <p className="mt-2 text-[13px] leading-6 text-[#66746D]">{meta}</p>
    </div>
  )
}

function ComparisonRowCard({ row }: { row: ComparisonRow }) {
  return (
    <div className="rounded-[18px] border border-[#E7ECE9] bg-white px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7C8A84]">
            {row.label}
          </p>
          <div className="mt-2 flex items-center gap-2 text-[14px]">
            <span className="font-extrabold text-[#111827]">{row.current}</span>
            <span className="text-[#9AA59F]">vs</span>
            <span className="font-semibold text-[#66746D]">{row.previous}</span>
          </div>
        </div>
        <span
          className={[
            "rounded-full border px-3 py-1 text-[11px] font-bold",
            getComparisonToneClass(row.tone),
          ].join(" ")}
        >
          {row.change}
        </span>
      </div>
    </div>
  )
}

function TranscriptCard({
  label,
  title,
  transcript,
}: {
  label: string
  title: string
  transcript: string
}) {
  return (
    <div className="rounded-[24px] border border-[#E7ECE9] bg-white p-5 shadow-[0_12px_28px_rgba(15,23,42,0.04)]">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#74837C]">
        {label}
      </p>
      <h3 className="mt-2 text-[18px] font-extrabold tracking-[-0.02em] text-[#111827]">
        {title}
      </h3>
      <div className="mt-4 rounded-[18px] border border-[#EDF1EE] bg-[#FAFBFB] px-4 py-4 text-[14px] leading-7 text-[#42524B]">
        {transcript.trim() || "저장된 원문이 없습니다."}
      </div>
    </div>
  )
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[16px] border border-[#EDF1EE] bg-[#FAFBFB] px-4 py-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7C8A84]">
        {label}
      </p>
      <p className="mt-2 text-[16px] font-extrabold text-[#111827]">{value}</p>
    </div>
  )
}

function PaginationNav({
  currentId,
  mode,
  compareId,
  currentPage,
  totalPages,
  pageKey,
  refPage,
  selectPage,
}: {
  currentId: string
  mode: CompareMode
  compareId: string
  currentPage: number
  totalPages: number
  pageKey: "refPage" | "selectPage"
  refPage: number
  selectPage: number
}) {
  const pages = Array.from({ length: totalPages }, (_, index) => index + 1)

  return (
    <div className="mt-4 flex items-center justify-center gap-1.5 text-[13px] font-bold text-[#617069]">
      {currentPage > 1 ? (
        <Link
          href={buildCompareHref({
            currentId,
            mode,
            compareId,
            refPage: pageKey === "refPage" ? currentPage - 1 : refPage,
            selectPage: pageKey === "selectPage" ? currentPage - 1 : selectPage,
          })}
          className="inline-flex h-8 min-w-8 items-center justify-center rounded-[10px] border border-action-secondary bg-action-secondary px-2 text-action-primary transition hover:bg-action-secondary/80"
        >
          &lt;
        </Link>
      ) : null}

      {pages.map((page) => (
        <Link
          key={page}
          href={buildCompareHref({
            currentId,
            mode,
            compareId,
            refPage: pageKey === "refPage" ? page : refPage,
            selectPage: pageKey === "selectPage" ? page : selectPage,
          })}
          className={[
            "inline-flex h-8 min-w-8 items-center justify-center rounded-[10px] px-2",
            page === currentPage
              ? "bg-action-primary text-action-text hover:bg-action-hover"
              : "border border-action-secondary bg-action-secondary text-action-primary hover:bg-action-secondary/80",
          ].join(" ")}
        >
          {page}
        </Link>
      ))}

      {currentPage < totalPages ? (
        <Link
          href={buildCompareHref({
            currentId,
            mode,
            compareId,
            refPage: pageKey === "refPage" ? currentPage + 1 : refPage,
            selectPage: pageKey === "selectPage" ? currentPage + 1 : selectPage,
          })}
          className="inline-flex h-8 min-w-8 items-center justify-center rounded-[10px] border border-action-secondary bg-action-secondary px-2 text-action-primary transition hover:bg-action-secondary/80"
        >
          &gt;
        </Link>
      ) : null}
    </div>
  )
}

function toCompareMode(mode: string | undefined): CompareMode {
  if (mode === "recent7" || mode === "recent30" || mode === "record") {
    return mode
  }
  return "recent3"
}

function buildCompareHref({
  currentId,
  mode,
  compareId,
  refPage,
  selectPage,
}: {
  currentId: string
  mode: CompareMode
  compareId?: string
  refPage?: number
  selectPage?: number
}) {
  const searchParams = new URLSearchParams()
  searchParams.set("mode", mode)
  if (mode === "record" && compareId) {
    searchParams.set("compareId", compareId)
  }
  if (refPage && refPage > 1) {
    searchParams.set("refPage", String(refPage))
  }
  if (selectPage && selectPage > 1) {
    searchParams.set("selectPage", String(selectPage))
  }
  return `/interview-results/${currentId}/compare?${searchParams.toString()}`
}

function toPageNumber(value: string | undefined) {
  const parsed = Number.parseInt(value ?? "", 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

function paginateRecords<T>(items: T[], requestedPage: number) {
  const totalPages = Math.max(1, Math.ceil(items.length / COMPARE_RECORDS_PER_PAGE))
  const currentPage = Math.min(Math.max(requestedPage, 1), totalPages)
  const start = (currentPage - 1) * COMPARE_RECORDS_PER_PAGE

  return {
    items: items.slice(start, start + COMPARE_RECORDS_PER_PAGE),
    currentPage,
    totalPages,
  }
}

function getSelectedReference({
  mode,
  previousRecords,
  requestedCompareId,
  currentCreatedAt,
  hasCurrentCreatedAt,
}: {
  mode: CompareMode
  previousRecords: Array<ReturnType<typeof toInterviewRecord>>
  requestedCompareId: string
  currentCreatedAt: Date
  hasCurrentCreatedAt: boolean
}) {
  if (mode === "record") {
    const selectedRecord =
      previousRecords.find((item) => item.id === requestedCompareId) ?? previousRecords[0] ?? null

    return {
      mode,
      heading: "선택한 이전 기록과 상세 비교",
      description: "특정 이전 결과를 골라 현재 기록과 항목별로 비교합니다.",
      records: selectedRecord ? [selectedRecord] : [],
      selectedRecord,
      summaryLabel: "비교 기록",
      summaryTitle: selectedRecord?.fileName ?? "선택한 기록 없음",
      summaryMeta: selectedRecord
        ? `${formatFullDate(selectedRecord.createdAt)} · 선택 비교`
        : "비교할 기록을 선택하세요.",
      referencePanelTitle: "선택된 비교 기록",
    }
  }

  const records =
    mode === "recent3"
      ? previousRecords.slice(0, 3)
      : previousRecords.filter((item) => {
          if (!hasCurrentCreatedAt) return false
          const itemDate = new Date(item.createdAt)
          const diff = currentCreatedAt.getTime() - itemDate.getTime()
          const diffDays = diff / (1000 * 60 * 60 * 24)
          return mode === "recent7" ? diffDays <= 7 : diffDays <= 30
        })

  const labelMap = {
    recent3: "같은 질문·직무 우선 이전 3개",
    recent7: "최근 7일 평균",
    recent30: "최근 30일 평균",
  } as const

  return {
    mode,
    heading: `${labelMap[mode]}과 상세 비교`,
    description: `현재 기록을 ${labelMap[mode]} 기준으로 비교합니다.`,
    records,
    selectedRecord: null,
    summaryLabel: "비교 기준",
    summaryTitle: labelMap[mode],
    summaryMeta:
      records.length > 0
        ? `${records.length}개 기록 기반 평균`
        : "선택한 기준에 맞는 이전 기록이 없습니다.",
    referencePanelTitle: "비교 기준에 포함된 기록",
  }
}

function getReferenceMetrics(
  records: Array<ReturnType<typeof toInterviewRecord>>
): ComparisonMetrics {
  if (records.length === 1) {
    const item = getRecordMetrics(
      records[0].transcriptText,
      records[0].speakingSpeed,
      records[0].silenceAnalysis
    )

    return {
      overallScore: records[0].overallScore,
      fillerCount: item.fillerCount,
      wordCount: item.wordCount,
      silenceTotalSeconds: item.silenceTotalSeconds,
      estimatedSpeechRate: item.estimatedSpeechRate,
      averageSentenceLength: item.averageSentenceLength,
      hasSpeakingSpeedAnalysis: item.hasSpeakingSpeedAnalysis,
    }
  }

  const items = records.map((record) => ({
    ...getRecordMetrics(record.transcriptText, record.speakingSpeed, record.silenceAnalysis),
    overallScore: record.overallScore,
  }))

  const count = items.length || 1
  const speakingSpeedItems = items.filter((item) => item.hasSpeakingSpeedAnalysis)
  const scoreItems = items.filter(
    (item): item is typeof item & { overallScore: number } =>
      typeof item.overallScore === "number"
  )

  return {
    overallScore: scoreItems.length
      ? scoreItems.reduce((sum, item) => sum + item.overallScore, 0) / scoreItems.length
      : null,
    fillerCount: items.reduce((sum, item) => sum + item.fillerCount, 0) / count,
    wordCount: items.reduce((sum, item) => sum + item.wordCount, 0) / count,
    silenceTotalSeconds: items.reduce((sum, item) => sum + item.silenceTotalSeconds, 0) / count,
    estimatedSpeechRate: speakingSpeedItems.length
      ? speakingSpeedItems.reduce((sum, item) => sum + item.estimatedSpeechRate, 0) /
        speakingSpeedItems.length
      : 0,
    averageSentenceLength:
      items.reduce((sum, item) => sum + item.averageSentenceLength, 0) / count,
    hasSpeakingSpeedAnalysis: speakingSpeedItems.length > 0,
  }
}

async function getNonverbalSummary(
  record: ReturnType<typeof toInterviewRecord>,
  owner: RecordOwnerContext
) {
  // Prefer the atomic committed source even if the compatibility mirror is delayed.
  const committed = await Transcript.findOne({ _id: record.id, ...getRecordOwnerFilter(owner) })
    .select("analysis.nonverbal").lean()
  const embedded = committed?.analysis?.nonverbal
  if (embedded && typeof embedded === "object") return toNonverbalSummary({ analysis: embedded })
  const doc = (await NonverbalAnalysis.findOne({ recordId: record.id, userId: owner.userId })
    .sort({ createdAt: -1 })
    .lean()) as NonverbalDoc | null

  return toNonverbalSummary(doc)
}

async function getReferenceNonverbal(
  records: Array<ReturnType<typeof toInterviewRecord>>,
  mode: CompareMode,
  owner: RecordOwnerContext
) {
  const docs = await Promise.all(
    records.map((item) => getNonverbalSummary(item, owner))
  )

  if (mode === "record") {
    return docs[0] ?? null
  }

  return getAverageNonverbal(docs)
}

function getAverageNonverbal(items: NonverbalSummary[]): NonverbalSummary {
  const validItems = items.filter((item): item is Exclude<NonverbalSummary, null> => Boolean(item))
  if (validItems.length === 0) return null

  const count = validItems.length
  return {
    smileRatio: validItems.reduce((sum, item) => sum + item.smileRatio, 0) / count,
    blinkCount: Math.round(validItems.reduce((sum, item) => sum + item.blinkCount, 0) / count),
    handUsageRatio: validItems.reduce((sum, item) => sum + item.handUsageRatio, 0) / count,
    detectedPostureFrames:
      validItems.reduce((sum, item) => sum + item.detectedPostureFrames, 0) / count,
    totalFrames: validItems.reduce((sum, item) => sum + item.totalFrames, 0) / count,
  }
}

function getComparisonRows(
  currentMetrics: ReturnType<typeof getRecordMetrics> & { overallScore: number | null },
  referenceMetrics: ComparisonMetrics,
  currentNonverbal: NonverbalSummary,
  referenceNonverbal: NonverbalSummary
) {
  const rows: ComparisonRow[] = [
    typeof currentMetrics.overallScore === "number" &&
    typeof referenceMetrics.overallScore === "number"
      ? createComparisonRow(
          "저장된 종합 평가",
          `${Math.round(currentMetrics.overallScore)}점`,
          `${Math.round(referenceMetrics.overallScore)}점`,
          currentMetrics.overallScore - referenceMetrics.overallScore,
          "positive_when_higher",
          "점"
        )
      : {
          label: "저장된 종합 평가",
          current:
            typeof currentMetrics.overallScore === "number"
              ? `${Math.round(currentMetrics.overallScore)}점`
              : "분석 불가",
          previous:
            typeof referenceMetrics.overallScore === "number"
              ? `${Math.round(referenceMetrics.overallScore)}점`
              : "분석 불가",
          change: "비교 데이터 부족",
          tone: "neutral",
        },
    createComparisonRow(
      "간투어 횟수",
      `${currentMetrics.fillerCount}회`,
      `${formatAverage(referenceMetrics.fillerCount)}회`,
      currentMetrics.fillerCount - referenceMetrics.fillerCount,
      "positive_when_lower",
      "회"
    ),
    createComparisonRow(
      "단어 수",
      `${currentMetrics.wordCount}개`,
      `${formatAverage(referenceMetrics.wordCount)}개`,
      currentMetrics.wordCount - referenceMetrics.wordCount,
      "neutral",
      "개"
    ),
    createComparisonRow(
      "무음 시간",
      `${currentMetrics.silenceTotalSeconds}초`,
      `${formatAverage(referenceMetrics.silenceTotalSeconds)}초`,
      currentMetrics.silenceTotalSeconds - referenceMetrics.silenceTotalSeconds,
      "positive_when_lower",
      "초"
    ),
  ]

  if (currentMetrics.hasSpeakingSpeedAnalysis && referenceMetrics.hasSpeakingSpeedAnalysis) {
    rows.push(
      createComparisonRow(
        "발화 속도",
        `${currentMetrics.estimatedSpeechRate} SPM`,
        `${formatAverage(referenceMetrics.estimatedSpeechRate)} SPM`,
        currentMetrics.estimatedSpeechRate - referenceMetrics.estimatedSpeechRate,
        "neutral",
        "SPM"
      )
    )
  }

  if (currentNonverbal && referenceNonverbal) {
    rows.push(
      createComparisonRow(
        "자세 인식",
        toPercent(getPostureRatio(currentNonverbal)),
        toPercent(getPostureRatio(referenceNonverbal)),
        Math.round((getPostureRatio(currentNonverbal) - getPostureRatio(referenceNonverbal)) * 100),
        "positive_when_higher",
        "%p"
      )
    )
  }

  return rows
}

function createComparisonRow(
  label: string,
  current: string,
  previous: string,
  diff: number,
  direction: "positive_when_higher" | "positive_when_lower" | "neutral",
  unit: string
): ComparisonRow {
  if (diff === 0) {
    return {
      label,
      current,
      previous,
      change: "변화 없음",
      tone: "neutral",
    }
  }

  if (direction === "neutral") {
    return {
      label,
      current,
      previous,
      change: diff > 0 ? `+${formatAverage(diff)}${unit}` : `${formatAverage(diff)}${unit}`,
      tone: "neutral",
    }
  }

  const improved = direction === "positive_when_higher" ? diff > 0 : diff < 0

  return {
    label,
    current,
    previous,
    change: diff > 0 ? `+${formatAverage(diff)}${unit}` : `${formatAverage(diff)}${unit}`,
    tone: improved ? "positive" : "negative",
  }
}

function getComparisonToneClass(tone: "positive" | "negative" | "neutral") {
  switch (tone) {
    case "positive":
      return "border-[#BFE7CF] bg-[#F0FBF4] text-[#0B6B4B]"
    case "negative":
      return "border-[#F2D1CD] bg-[#FFF7F5] text-[#B42318]"
    default:
      return "border-[#DEE6E1] bg-white text-[#617069]"
  }
}

function toNonverbalSummary(doc: NonverbalDoc | null): NonverbalSummary {
  if (!doc || typeof doc !== "object") return null

  const analysis = doc.analysis ?? {}
  return {
    smileRatio: toNumber(analysis.smileRatio),
    blinkCount: toNumber(analysis.blinkCount),
    handUsageRatio: toNumber(analysis.handUsageRatio),
    detectedPostureFrames: toNumber(analysis.detectedPostureFrames),
    totalFrames: toNumber(analysis.totalFrames),
  }
}

function getPostureRatio(nonverbal: Exclude<NonverbalSummary, null>) {
  return nonverbal.totalFrames > 0
    ? nonverbal.detectedPostureFrames / nonverbal.totalFrames
    : 0
}

function formatAverage(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

function toPercent(value: number) {
  return `${Math.round((value || 0) * 100)}%`
}

function toNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}
