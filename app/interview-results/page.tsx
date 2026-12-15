import { listOpenUploadAnalyses } from "@/lib/upload-analysis-queue";
import Link from "next/link";
import type { PipelineStage } from "mongoose";
import { redirect } from "next/navigation";

import PageHeader from "@/app/components/PageHeader";
import DashboardLayout from "../components/DashboardLayout";
import type { FeedbackGenerationInput } from "@/lib/feedback";
import { buildNormalizedInterviewResult } from "@/lib/interview-result-normalizer";
import { getInterviewRecordTitle } from "@/lib/interview-record-title";
import {
  inferInterviewMode,
  normalizeInterviewModeFilter,
  type InterviewMode,
  type InterviewModeFilter,
} from "@/lib/interview-mode";
import connectDB from "@/lib/mongodb";
import {
  formatProfileRole,
  PROFILE_JOB_DETAIL_LABELS,
  PROFILE_JOB_LABELS,
  type ProfileSnapshot,
} from "@/lib/profile-labels";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";
import { loadInterviewStatistics } from "@/lib/server/interview-statistics";
import DeleteRecordButton from "./DeleteRecordButton";

type SearchParams = Promise<{
  page?: string;
  role?: string;
  sort?: string;
  mode?: string;
}>;

const RESULTS_PER_PAGE = 8;
const DEFAULT_SORT = "newest";

type TranscriptLookupDoc = {
  _id: { toString(): string } | string;
  fileName?: string;
  question?: string;
  batchId?: string;
  interviewMode?: string;
  profileSnapshot?: ProfileSnapshot;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  transcriptText?: string;
  normalizedTranscript?: string;
  qaPairs?: unknown[];
  analysis?: unknown;
  feedback?: unknown;
  resultAnalysis?: unknown;
  analysisStatus?: unknown;
  analysisVersion?: unknown;
  analyzedAt?: unknown;
};

type BatchItem = {
  id: string;
  fileName: string;
  question: string;
  profileRole: string;
  createdAt: Date | string;
  interviewScore: number | null;
  interviewMode: InterviewMode;
};

type GroupedRecord = {
  id: string;
  batchId: string;
  latestRecordId: string;
  fileName: string;
  questions: string[];
  profileRole: string;
  items: BatchItem[];
  createdAt: Date | string;
  interviewScore: number | null;
  interviewMode: InterviewMode;
};

type AggregatedBatch = {
  _id: string;
  batchId: string;
  recordIds: Array<{ toString(): string } | string>;
  createdAt: Date | string;
  profileRole: string;
  itemCount: number;
  interviewScore: number | null;
  interviewMode: InterviewMode;
};

type ResultsAggregation = {
  stats: Array<{
    totalCount: number;
    questionCount: number;
    scoredCount: number;
    totalScore: number;
  }>;
  roles: Array<{ _id: string }>;
  items: AggregatedBatch[];
  meta: Array<{ count: number }>;
  modes: Array<{ _id: InterviewMode; count: number }>;
};

export default async function InterviewResultsPage({
  searchParams,
}: {
  searchParams?: SearchParams;
}) {
  const owner = await getCurrentRecordOwner();
  if (!owner) {
    redirect("/login?callbackUrl=/interview-results");
  }

  await connectDB();

  const openUploads = await listOpenUploadAnalyses(owner.userId);
  const openUploadRecords = openUploads.length
    ? await Transcript.find({ ...getRecordOwnerFilter(owner), _id: { $in: openUploads.map(job => job._id) } })
        .select("_id fileName").lean()
    : [];
  const namesById = new Map(openUploadRecords.map(record => [String(record._id), record.fileName]));
  const resolvedSearchParams = await searchParams;
  const requestedPage = Math.max(1, Number.parseInt(resolvedSearchParams?.page ?? "1", 10) || 1);
  const selectedRole = resolvedSearchParams?.role?.trim() ?? "";
  const selectedSort = normalizeSort(resolvedSearchParams?.sort);
  const selectedMode = normalizeInterviewModeFilter(resolvedSearchParams?.mode);
  const ownerFilter = getRecordOwnerFilter(owner);

  const aggregation = await loadInterviewResultPage({
    ownerFilter,
    selectedRole,
    selectedSort,
    selectedMode,
    requestedPage,
  });
  const stats = aggregation.stats[0] ?? {
    totalCount: 0,
    questionCount: 0,
    scoredCount: 0,
    totalScore: 0,
  };
  const filteredCount = aggregation.meta[0]?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(filteredCount / RESULTS_PER_PAGE));

  if (requestedPage > totalPages && filteredCount > 0) {
    const query = new URLSearchParams();
    if (selectedRole) query.set("role", selectedRole);
    if (selectedSort !== DEFAULT_SORT) query.set("sort", selectedSort);
    if (selectedMode !== "all") query.set("mode", selectedMode);
    query.set("page", String(totalPages));
    redirect(`/interview-results?${query.toString()}`);
  }
  const currentPage = Math.min(requestedPage, totalPages);
  const pageRecordIds = aggregation.items.flatMap((batch) => batch.recordIds);
  const transcriptDocs = pageRecordIds.length > 0
    ? ((await Transcript.find({ ...ownerFilter, _id: { $in: pageRecordIds } })
        .sort({ createdAt: -1, _id: -1 })
        .select(
          "_id fileName question batchId interviewMode profileSnapshot createdAt updatedAt transcriptText normalizedTranscript qaPairs analysis feedback resultAnalysis analysisStatus analysisVersion analyzedAt"
        )
        .lean()) as TranscriptLookupDoc[])
    : [];
  const pageRecordMap = new Map(
    groupTranscriptRecords(transcriptDocs).map((record) => [record.batchId, record])
  );
  const pageRecords = aggregation.items
    .map((batch) => pageRecordMap.get(batch.batchId))
    .filter((record): record is GroupedRecord => Boolean(record));
  const totalCount = stats.totalCount;
  const questionCount = stats.questionCount;
  const { avgScore: averageOverallScore } = await loadInterviewStatistics(ownerFilter);
  const roleOptions = aggregation.roles
    .map((item) => item._id || "일반 면접")
    .sort((a, b) => a.localeCompare(b, "ko"));
  const paginationQuery = new URLSearchParams();
  if (selectedRole) paginationQuery.set("role", selectedRole);
  if (selectedSort !== DEFAULT_SORT) paginationQuery.set("sort", selectedSort);
  if (selectedMode !== "all") paginationQuery.set("mode", selectedMode);
  const modeCounts = getModeCounts(aggregation.modes);
  const overallTotalCount = modeCounts.live + modeCounts.upload;

  return (
    <DashboardLayout active="record">
      {openUploads.some(job => namesById.has(String(job._id))) && (
        <section className="mx-auto mb-4 w-full max-w-6xl rounded-xl border border-black/10 bg-white p-4">
          <h2 className="font-bold">진행 중인 영상 분석</h2>
          <ul className="mt-2 space-y-2">
            {openUploads.filter(job => namesById.has(String(job._id))).map(job => (
              <li key={String(job._id)}>
                <Link className="text-sm font-medium underline" href={job.status === "needs_review"
                  ? `/record/upload/step2?reviewRecordId=${job._id}`
                  : `/record/upload/step3?backgroundRecordId=${job._id}`}>
                  {namesById.get(String(job._id))} · {job.status === "needs_review" ? "답변 연결 확인 필요" : job.status === "failed" ? "재시도 필요" : "분석 중"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="page-container page-container--archive space-y-7">
        <PageHeader containerClassName="aligned-title-header" eyebrow="Interview archive" title="나의 면접 결과" description="지금까지의 답변과 분석 점수를 시간순으로 확인하고, 성장 흐름을 이어가세요." rightContent={<div className="flex flex-wrap items-center gap-4"><span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#EAF9F2] text-[#00A870]"><ArchiveIcon /></span>
              <div className="flex items-center divide-x divide-[#D6E5DD]">
                <HeroStat label="면접" value={totalCount} />
                <HeroStat label="답변" value={questionCount} />
                <HeroStat
                  label="전체 기록 평균"
                  value={averageOverallScore}
                  suffix="점"
                />
              </div>
              <Link
                href="/record/upload"
                className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-action-primary px-5 text-[13px] font-extrabold text-action-text shadow-[0_8px_20px_rgba(4,120,87,0.12)] transition hover:-translate-y-0.5 hover:bg-action-hover"
              >
                <PlusIcon />
                새 면접 분석
              </Link>
            </div>} />

        <InterviewModeTabs
          selectedMode={selectedMode}
          counts={modeCounts}
          selectedRole={selectedRole}
          selectedSort={selectedSort}
        />

        <div className="flex flex-col gap-4 px-1 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="text-[20px] font-extrabold tracking-[-0.025em] text-[#17211D]">
              최근 결과
            </h2>
            <p className="mt-1 text-[13px] text-[#77847E]">
              {selectedRole
                ? `${selectedRole} · ${getInterviewModeLabel(selectedMode)} 결과 ${filteredCount}개를 보고 있어요.`
                : `${getInterviewModeLabel(selectedMode)} 결과 ${filteredCount}개를 보고 있어요.`}
            </p>
          </div>
          <ResultsFilterBar
            roles={roleOptions}
            selectedRole={selectedRole}
            selectedSort={selectedSort}
            selectedMode={selectedMode}
          />
        </div>

        {/* 목록 */}
        {overallTotalCount === 0 ? (
          <EmptyState />
        ) : filteredCount === 0 ? (
          <NoFilteredResults />
        ) : (
          <div className="overflow-hidden rounded-[26px] border border-[#E5ECE8] bg-white shadow-[0_14px_40px_rgba(23,49,39,0.055)]">
            <div className="divide-y divide-[#EDF2EF]">
                  {pageRecords.map((record, pageIndex) => {
                    const index = (currentPage - 1) * RESULTS_PER_PAGE + pageIndex;
                    const primaryQuestion = record.questions[0] || "저장된 질문이 없습니다.";

                    return (
                      <div key={record.id} className="group relative">
                        <Link
                          href={`/interview-results/batch/${encodeURIComponent(record.batchId)}`}
                          className="grid min-h-[112px] min-w-0 grid-cols-[auto_1fr_auto] items-center gap-4 px-5 py-4 pr-12 transition duration-200 hover:bg-[#F7FCF9] sm:gap-5 sm:px-7 sm:pr-14"
                        >
                          <div
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[12px] font-extrabold ${
                              record.interviewScore !== null
                                ? "bg-[#E9FBF3] text-[#009B67]"
                                : "bg-[#F1F4F2] text-[#65726B]"
                            }`}
                          >
                            {record.interviewScore !== null
                              ? Math.round(record.interviewScore)
                              : String(index + 1).padStart(2, "0")}
                          </div>

                          <div className="min-w-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <InterviewModeBadge mode={record.interviewMode} />
                              <h4 className="min-w-0 break-words text-[15px] font-bold leading-6 tracking-[-0.015em] text-[#18211D] sm:text-[16px]">
                                {getInterviewRecordTitle(record.fileName)}
                              </h4>
                              {record.interviewScore !== null && (
                                <span className="hidden shrink-0 rounded-full bg-[#EAF9F2] px-2 py-0.5 text-[10px] font-bold text-[#009B67] sm:inline">
                                  분석 완료
                                </span>
                              )}
                            </div>
                            <p className="mt-1 truncate text-[13px] text-[#68766F]">
                              <span className="font-bold text-[#3E4C45]">Q.</span>{" "}
                              {primaryQuestion}
                              {record.questions.length > 1 && (
                                <span className="ml-1.5 font-bold text-[#00A870]">
                                  외 {record.questions.length - 1}개
                                </span>
                              )}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] font-medium text-[#66746D]">
                              <span>{formatShortDate(record.createdAt)}</span>
                              <span className="h-0.5 w-0.5 rounded-full bg-[#A9B2AD]" />
                              <span>{record.profileRole || "일반 면접"}</span>
                              <span className="h-0.5 w-0.5 rounded-full bg-[#A9B2AD]" />
                              <span>답변 {record.items.length}개</span>
                            </div>
                          </div>

                          <span className="flex h-9 w-9 items-center justify-center rounded-full text-[#7C8982] transition group-hover:translate-x-0.5 group-hover:bg-white group-hover:text-[#168461]">
                            <ArrowRightIcon />
                          </span>
                        </Link>
                        <div className="absolute right-3 top-2.5 z-10 opacity-[0.45] transition group-hover:opacity-100 sm:right-5">
                          <DeleteRecordButton
                            recordId={record.latestRecordId}
                            batchId={record.batchId}
                            itemCount={record.items.length}
                          />
                        </div>
                      </div>
                    );
                  })}
            </div>
            {totalPages > 1 && (
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                query={paginationQuery.toString()}
              />
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

function InterviewModeTabs({
  selectedMode,
  counts,
  selectedRole,
  selectedSort,
}: {
  selectedMode: InterviewModeFilter;
  counts: { live: number; upload: number };
  selectedRole: string;
  selectedSort: string;
}) {
  const tabs: Array<{ mode: InterviewModeFilter; label: string; count: number }> = [
    { mode: "all", label: "전체", count: counts.live + counts.upload },
    { mode: "live", label: "실시간 면접", count: counts.live },
    { mode: "upload", label: "파일 업로드", count: counts.upload },
  ];

  const buildHref = (mode: InterviewModeFilter) => {
    const query = new URLSearchParams();
    if (mode !== "all") query.set("mode", mode);
    if (selectedRole) query.set("role", selectedRole);
    if (selectedSort !== DEFAULT_SORT) query.set("sort", selectedSort);
    const serialized = query.toString();
    return serialized ? `/interview-results?${serialized}` : "/interview-results";
  };

  return (
    <nav
      aria-label="면접 결과 유형"
      className="flex gap-2 overflow-x-auto border-b border-[#DCE5DF] px-1 sm:gap-3"
    >
      {tabs.map((tab) => {
        const active = selectedMode === tab.mode;
        return (
          <Link
            key={tab.mode}
            href={buildHref(tab.mode)}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-12 min-w-[104px] shrink-0 items-center justify-center gap-2 border-b-[3px] px-3 text-[13px] font-bold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[#047857] sm:min-w-[132px] sm:px-4 ${
              active
                ? "border-[#047857] text-[#047857]"
                : "border-transparent text-[#718078] hover:text-[#344F40]"
            }`}
          >
            {tab.label}
            <span
              className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] leading-4 tabular-nums ${
                active ? "bg-[#E0F3E9] text-[#047857]" : "bg-[#EAF0EC] text-[#718078]"
              }`}
            >
              {tab.count}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function InterviewModeBadge({ mode }: { mode: InterviewMode }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
        mode === "LIVE"
          ? "bg-[#EAF2FF] text-[#2563A8]"
          : "bg-[#F3EEFF] text-[#7652A8]"
      }`}
    >
      {mode === "LIVE" ? "실시간" : "업로드"}
    </span>
  );
}

function HeroStat({
  label,
  value,
  suffix = "",
}: {
  label: string;
  value: number | null;
  suffix?: string;
}) {
  return (
    <div className="min-w-[72px] px-4 first:pl-0 sm:min-w-[84px]">
      <p className="text-[13px] font-semibold text-[#66746D]">{label}</p>
      <p className="mt-0.5 text-[20px] font-extrabold tracking-[-0.03em] text-[#17211D]">
        {value === null ? "—" : value}
        {value !== null && suffix && (
          <span className="ml-0.5 text-[11px] font-bold text-[#839088]">{suffix}</span>
        )}
      </p>
    </div>
  );
}

function ResultsFilterBar({
  roles,
  selectedRole,
  selectedSort,
  selectedMode,
}: {
  roles: string[];
  selectedRole: string;
  selectedSort: string;
  selectedMode: InterviewModeFilter;
}) {
  const hasFilter = Boolean(selectedRole) || selectedSort !== DEFAULT_SORT;

  return (
    <form
      action="/interview-results"
      method="get"
      className="flex flex-wrap items-center gap-2"
    >
      {selectedMode !== "all" ? <input type="hidden" name="mode" value={selectedMode} /> : null}
      <label className="relative">
        <span className="sr-only">직무 선택</span>
        <select
          name="role"
          defaultValue={selectedRole}
          className="h-10 min-w-[132px] appearance-none rounded-full border border-[#DDE6E1] bg-white py-0 pl-4 pr-9 text-[12px] font-bold text-[#48564F] outline-none transition hover:border-[#B9CDC3] focus:border-[#00B879] focus:ring-2 focus:ring-[#00B879]/10"
        >
          <option value="">모든 직무</option>
          {roles.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
        <SelectChevron />
      </label>

      <label className="relative">
        <span className="sr-only">결과 정렬</span>
        <select
          name="sort"
          defaultValue={selectedSort}
          className="h-10 min-w-[132px] appearance-none rounded-full border border-[#DDE6E1] bg-white py-0 pl-4 pr-9 text-[12px] font-bold text-[#48564F] outline-none transition hover:border-[#B9CDC3] focus:border-[#00B879] focus:ring-2 focus:ring-[#00B879]/10"
        >
          <option value="newest">최신순</option>
          <option value="oldest">오래된순</option>
          <option value="score">점수 높은순</option>
          <option value="answers">답변 많은순</option>
        </select>
        <SelectChevron />
      </label>

      <button
        type="submit"
        className="inline-flex h-10 items-center justify-center rounded-full bg-action-secondary px-4 text-[12px] font-extrabold text-action-primary transition enabled:hover:bg-action-secondary/80"
      >
        적용
      </button>
      {hasFilter && (
        <Link
          href="/interview-results"
          className="inline-flex h-10 items-center justify-center rounded-full bg-action-secondary px-4 text-[12px] font-bold text-action-primary transition hover:bg-action-secondary/80"
        >
          초기화
        </Link>
      )}
    </form>
  );
}

function Pagination({
  currentPage,
  totalPages,
  query,
}: {
  currentPage: number;
  totalPages: number;
  query: string;
}) {
  const pages = getVisiblePages(currentPage, totalPages);
  const pageHref = (page: number) =>
    `/interview-results?${query ? `${query}&` : ""}page=${page}`;

  return (
    <nav
      aria-label="면접 결과 페이지"
      className="flex items-center justify-center gap-1 border-t border-[#EDF2EF] bg-[#FAFCFB] px-4 py-5"
    >
      <PaginationArrow
        href={currentPage > 1 ? pageHref(currentPage - 1) : null}
        label="이전 페이지"
        direction="left"
      />
      {pages.map((page, index) =>
        page === "ellipsis" ? (
          <span
            key={`ellipsis-${index}`}
            className="flex h-9 w-8 items-center justify-center text-[12px] font-bold text-[#9AA59F]"
          >
            ···
          </span>
        ) : (
          <Link
            key={page}
            href={pageHref(page)}
            aria-current={page === currentPage ? "page" : undefined}
            className={`flex h-9 min-w-9 items-center justify-center rounded-full px-2 text-[12px] font-extrabold transition ${
              page === currentPage
                ? "bg-action-primary text-action-text shadow-[0_6px_16px_rgba(4,120,87,0.2)] hover:bg-action-hover"
                : "bg-action-secondary text-action-primary hover:bg-action-secondary/80"
            }`}
          >
            {page}
          </Link>
        )
      )}
      <PaginationArrow
        href={currentPage < totalPages ? pageHref(currentPage + 1) : null}
        label="다음 페이지"
        direction="right"
      />
    </nav>
  );
}

function PaginationArrow({
  href,
  label,
  direction,
}: {
  href: string | null;
  label: string;
  direction: "left" | "right";
}) {
  const icon = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={direction === "left" ? "M15 6L9 12L15 18" : "M9 6L15 12L9 18"}
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

  if (!href) {
    return (
      <span
        aria-disabled="true"
        aria-label={label}
        className="flex h-9 w-9 items-center justify-center rounded-full text-[#C5CDC9]"
      >
        {icon}
      </span>
    );
  }

  return (
    <Link
      href={href}
      aria-label={label}
      className="flex h-9 w-9 items-center justify-center rounded-full bg-action-secondary text-action-primary transition hover:bg-action-secondary/80"
    >
      {icon}
    </Link>
  );
}

function getVisiblePages(currentPage: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis", totalPages];
  }

  if (currentPage >= totalPages - 3) {
    return [1, "ellipsis", totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }

  return [1, "ellipsis", currentPage - 1, currentPage, currentPage + 1, "ellipsis", totalPages];
}

function EmptyState() {
  return (
    <div className="rounded-[26px] border border-dashed border-[#CCD9D2] bg-white/70 px-6 py-16 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#EAF9F2] text-[#00A870]">
        <ArchiveIcon />
      </div>
      <h3 className="mt-5 text-[22px] font-extrabold tracking-[-0.025em] text-[#111827]">
        아직 저장된 분석 결과가 없습니다.
      </h3>
      <p className="mt-3 text-[14px] leading-7 text-[#66746D]">
        영상 또는 음성을 업로드하면 이 페이지에 결과지가 생성됩니다.
      </p>
      <Link
        href="/record/upload"
        className="mt-6 inline-flex items-center justify-center rounded-[12px] bg-action-primary px-4 py-3 text-[14px] font-bold text-action-text transition hover:bg-action-hover"
      >
        첫 결과 만들기
      </Link>
    </div>
  );
}

function NoFilteredResults() {
  return (
    <div className="rounded-[26px] border border-dashed border-[#CCD9D2] bg-white/70 px-6 py-14 text-center">
      <p className="text-[18px] font-extrabold text-[#26332D]">
        조건에 맞는 면접 결과가 없습니다.
      </p>
      <p className="mt-2 text-[13px] text-[#7B8881]">
        다른 직무를 선택하거나 필터를 초기화해 주세요.
      </p>
      <Link
        href="/interview-results"
        className="mt-5 inline-flex h-10 items-center justify-center rounded-full bg-action-secondary px-4 text-[12px] font-extrabold text-action-primary transition hover:bg-action-secondary/80"
      >
        필터 초기화
      </Link>
    </div>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12H19M14 7L19 12L14 17" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ArchiveIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 8.5V19A2 2 0 0 0 7 21H17A2 2 0 0 0 19 19V8.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4 4H20V8.5H4V4Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 12H15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SelectChevron() {
  return (
    <svg
      className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[#839088]"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path d="M7 9L12 14L17 9" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

async function loadInterviewResultPage({
  ownerFilter,
  selectedRole,
  selectedSort,
  selectedMode,
  requestedPage,
}: {
  ownerFilter: ReturnType<typeof getRecordOwnerFilter>;
  selectedRole: string;
  selectedSort: ReturnType<typeof normalizeSort>;
  selectedMode: InterviewModeFilter;
  requestedPage: number;
}) {
  const scoreExpression = {
    $cond: [
      { $isNumber: "$resultAnalysis.overallScore" },
      "$resultAnalysis.overallScore",
      {
        $cond: [
          {
            $and: [
              { $isNumber: "$feedback.scoreBreakdown.overallScore" },
              { $gt: ["$feedback.scoreBreakdown.overallScore", 0] },
            ],
          },
          "$feedback.scoreBreakdown.overallScore",
          null,
        ],
      },
    ],
  };
  const profileRoleExpression = createProfileRoleExpression();
  const sort = createDatabaseSort(selectedSort);
  const roleMatch: PipelineStage.FacetPipelineStage[] = selectedRole
    ? [{ $match: { profileRole: selectedRole } }]
    : [];
  const modeMatch: PipelineStage.FacetPipelineStage[] = selectedMode === "all"
    ? []
    : [{ $match: { interviewMode: selectedMode === "live" ? "LIVE" : "UPLOAD" } }];

  const result = await Transcript.aggregate<ResultsAggregation>([
    { $match: ownerFilter },
    {
      $project: {
        batchId: 1,
        fileName: 1,
        interviewMode: 1,
        profileSnapshot: 1,
        createdAt: 1,
        "feedback.scoreBreakdown.overallScore": 1,
        "resultAnalysis.overallScore": 1,
      },
    },
    {
      $set: {
        _groupKey: {
          $cond: [
            { $gt: [{ $strLenCP: { $trim: { input: { $ifNull: ["$batchId", ""] } } } }, 0] },
            { $trim: { input: "$batchId" } },
            { $toString: "$_id" },
          ],
        },
        _profileRole: profileRoleExpression,
        _score: scoreExpression,
        _interviewMode: {
          $cond: [
            { $in: ["$interviewMode", ["LIVE", "UPLOAD"]] },
            "$interviewMode",
            {
              $cond: [
                {
                  $regexMatch: {
                    input: { $ifNull: ["$fileName", ""] },
                    regex: "^live-interview-\\d+\\.webm$",
                    options: "i",
                  },
                },
                "LIVE",
                "UPLOAD",
              ],
            },
          ],
        },
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: "$_groupKey",
        batchId: { $first: "$_groupKey" },
        recordIds: { $push: "$_id" },
        createdAt: { $first: "$createdAt" },
        itemCount: { $sum: 1 },
        profileRoles: { $push: "$_profileRole" },
        interviewModes: { $push: "$_interviewMode" },
        scoreTotal: { $sum: { $ifNull: ["$_score", 0] } },
        scoreCount: {
          $sum: { $cond: [{ $ne: ["$_score", null] }, 1, 0] },
        },
      },
    },
    {
      $set: {
        profileRole: {
          $let: {
            vars: {
              availableRoles: {
                $filter: {
                  input: "$profileRoles",
                  as: "role",
                  cond: { $ne: ["$$role", ""] },
                },
              },
            },
            in: {
              $cond: [
                { $gt: [{ $size: "$$availableRoles" }, 0] },
                { $arrayElemAt: ["$$availableRoles", 0] },
                "일반 면접",
              ],
            },
          },
        },
        interviewScore: {
          $cond: [
            { $gt: ["$scoreCount", 0] },
            { $divide: ["$scoreTotal", "$scoreCount"] },
            null,
          ],
        },
        interviewMode: {
          $cond: [{ $in: ["LIVE", "$interviewModes"] }, "LIVE", "UPLOAD"],
        },
      },
    },
    {
      $facet: {
        stats: [
          ...modeMatch,
          {
            $group: {
              _id: null,
              totalCount: { $sum: 1 },
              questionCount: { $sum: "$itemCount" },
              scoredCount: {
                $sum: { $cond: [{ $ne: ["$interviewScore", null] }, 1, 0] },
              },
              totalScore: { $sum: { $ifNull: ["$interviewScore", 0] } },
            },
          },
        ],
        roles: [
          ...modeMatch,
          { $group: { _id: "$profileRole" } },
        ],
        modes: [
          { $group: { _id: "$interviewMode", count: { $sum: 1 } } },
        ],
        items: [
          ...modeMatch,
          ...roleMatch,
          { $sort: sort },
          { $skip: (requestedPage - 1) * RESULTS_PER_PAGE },
          { $limit: RESULTS_PER_PAGE },
        ],
        meta: [...modeMatch, ...roleMatch, { $count: "count" }],
      },
    },
  ]);

  return result[0] ?? { stats: [], roles: [], items: [], meta: [], modes: [] };
}

function createProfileRoleExpression() {
  const labelExpression = (field: string, labels: Record<string, string>) => ({
    $switch: {
      branches: Object.entries(labels).map(([value, label]) => ({
        case: { $eq: [field, value] },
        then: label,
      })),
      default: { $trim: { input: { $ifNull: [field, ""] } } },
    },
  });
  const jobLabel = labelExpression("$profileSnapshot.job", PROFILE_JOB_LABELS);
  const detailLabel = labelExpression(
    "$profileSnapshot.jobDetail",
    PROFILE_JOB_DETAIL_LABELS
  );

  return {
    $let: {
      vars: { jobLabel, detailLabel },
      in: {
        $switch: {
          branches: [
            {
              case: {
                $and: [
                  { $gt: [{ $strLenCP: "$$jobLabel" }, 0] },
                  { $gt: [{ $strLenCP: "$$detailLabel" }, 0] },
                ],
              },
              then: { $concat: ["$$jobLabel", " · ", "$$detailLabel"] },
            },
            {
              case: { $gt: [{ $strLenCP: "$$detailLabel" }, 0] },
              then: "$$detailLabel",
            },
          ],
          default: "$$jobLabel",
        },
      },
    },
  };
}

function createDatabaseSort(
  sort: ReturnType<typeof normalizeSort>
): Record<string, 1 | -1> {
  if (sort === "oldest") return { createdAt: 1 as const, _id: 1 as const };
  if (sort === "score") {
    return { interviewScore: -1 as const, createdAt: -1 as const, _id: 1 as const };
  }
  if (sort === "answers") {
    return { itemCount: -1 as const, createdAt: -1 as const, _id: 1 as const };
  }
  return { createdAt: -1 as const, _id: 1 as const };
}

function groupTranscriptRecords(docs: TranscriptLookupDoc[]) {
  const groups = new Map<string, GroupedRecord>();

  for (const doc of docs) {
    const item = normalizeTranscriptRecord(doc);
    const normalizedBatchId =
      typeof doc.batchId === "string" && doc.batchId.trim() ? doc.batchId.trim() : item.id;

    const existing = groups.get(normalizedBatchId);

    if (!existing) {
      groups.set(normalizedBatchId, {
        id: normalizedBatchId,
        batchId: normalizedBatchId,
        latestRecordId: item.id,
        fileName: item.fileName,
        questions: item.question ? [item.question] : [],
        profileRole: item.profileRole,
        items: [item],
        createdAt: item.createdAt,
        interviewScore: item.interviewScore,
        interviewMode: item.interviewMode,
      });
      continue;
    }

    existing.items.push(item);
    if (item.question) {
      existing.questions.push(item.question);
    }
    existing.profileRole = existing.profileRole || item.profileRole;
    if (item.interviewMode === "LIVE") {
      existing.interviewMode = "LIVE";
    }
    if (new Date(item.createdAt).getTime() > new Date(existing.createdAt).getTime()) {
      existing.createdAt = item.createdAt;
      existing.fileName = item.fileName;
      existing.latestRecordId = item.id;
    }
    existing.interviewScore = averageInterviewScore(existing.items);
  }

  return Array.from(groups.values()).map((record) => ({
    ...record,
    questions: Array.from(new Set(record.questions)),
    interviewScore: averageInterviewScore(record.items),
  }));
}

function normalizeTranscriptRecord(doc: TranscriptLookupDoc): BatchItem {
  const recordId = String(doc._id);

  return {
    id: recordId,
    fileName: doc.fileName || "제목 없는 파일",
    question: typeof doc.question === "string" ? doc.question.trim() : "",
    profileRole: formatProfileRole(doc.profileSnapshot),
    createdAt: doc.createdAt || new Date(),
    interviewScore: getInterviewScore(doc),
    interviewMode: inferInterviewMode(doc),
  };
}

function getInterviewScore(doc: TranscriptLookupDoc) {
  const analysis =
    typeof doc.analysis === "object" && doc.analysis !== null
      ? (doc.analysis as Record<string, unknown>)
      : {};
  const qaPairs = Array.isArray(doc.qaPairs) ? doc.qaPairs : [];
  const normalized = buildNormalizedInterviewResult({
    storedResult: doc.resultAnalysis,
    storedFeedback: doc.feedback,
    analysisStatus: doc.analysisStatus,
    analysisVersion: doc.analysisVersion,
    analyzedAt: doc.analyzedAt,
    fallbackAnalyzedAt: doc.updatedAt || doc.createdAt,
    input: {
      transcript: doc.normalizedTranscript || doc.transcriptText || "",
      question: doc.question,
      questions: qaPairs
        .map((item) =>
          typeof item === "object" && item !== null && "questionText" in item
            ? String(item.questionText)
            : ""
        )
        .filter(Boolean),
      qaPairs: qaPairs as FeedbackGenerationInput["qaPairs"],
      speakingSpeed: analysis.speakingSpeed,
      silenceAnalysis: analysis.silenceAnalysis,
      silenceTime: analysis.silenceTime,
      fillerWord: analysis.fillerWord,
      nonverbal: analysis.nonverbal,
      profileSnapshot: doc.profileSnapshot,
    },
  });

  return normalized.overallScore;
}

function averageInterviewScore(items: BatchItem[]) {
  const scores = items
    .map((item) => item.interviewScore)
    .filter((score): score is number => score !== null);

  if (scores.length === 0) return null;
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

function normalizeSort(value?: string) {
  return ["newest", "oldest", "score", "answers"].includes(value ?? "")
    ? (value as "newest" | "oldest" | "score" | "answers")
    : DEFAULT_SORT;
}

function getModeCounts(modes: ResultsAggregation["modes"]) {
  return modes.reduce(
    (counts, item) => {
      if (item._id === "LIVE") counts.live = item.count;
      if (item._id === "UPLOAD") counts.upload = item.count;
      return counts;
    },
    { live: 0, upload: 0 }
  );
}

function getInterviewModeLabel(mode: InterviewModeFilter) {
  if (mode === "live") return "실시간 면접";
  if (mode === "upload") return "파일 업로드";
  return "전체";
}

function formatShortDate(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
