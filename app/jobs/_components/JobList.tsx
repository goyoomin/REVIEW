"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { profileJobFilters, type ProfileJobFilters } from "@/lib/jobs/profile-filters";

import {
  PUBLIC_JOB_DEFAULT_PAGE_SIZE,
  PUBLIC_JOB_PAGE_SIZE_OPTIONS,
} from "@/lib/config/pagination";
import type {
  JobFilters,
  JobPosting,
  JobsApiResponse,
} from "../_lib/job-types";
import JobTable from "./JobTable";
import DirectionIcon from "@/app/components/DirectionIcon";

type JobsResponseWithError = JobsApiResponse & {
  error?: string;
};

const initialFilters: JobFilters = {
  keyword: "",
  organization: "",
  title: "",
  location: "",
  category: "",
  employmentType: "",
  experienceLevel: "",
  status: "",
};

const FILTER_LABELS: Record<keyof JobFilters, string> = {
  keyword: "검색", organization: "회사/기관", title: "제목", location: "근무지",
  category: "채용분야", employmentType: "고용형태", experienceLevel: "경력", status: "상태",
};

function getInitialFilters(): JobFilters {
  if (typeof window === "undefined") return initialFilters;
  const params = new URLSearchParams(window.location.search);
  return {
    keyword: params.get("q")?.trim() || params.get("keyword")?.trim() || "",
    organization: params.get("organization")?.trim() || "",
    title: params.get("title")?.trim() || "",
    location: params.get("location")?.trim() || "",
    category: params.get("category")?.trim() || "",
    employmentType: params.get("employmentType")?.trim() || "",
    experienceLevel: params.get("experienceLevel")?.trim() || "",
    status: params.get("status")?.trim() || "",
  };
}

function getInitialPage() {
  if (typeof window === "undefined") return 1;
  const value = Number(new URLSearchParams(window.location.search).get("page"));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1;
}

function getInitialPageSize() {
  if (typeof window === "undefined") return PUBLIC_JOB_DEFAULT_PAGE_SIZE;
  const value = Number(new URLSearchParams(window.location.search).get("pageSize"));
  return PUBLIC_JOB_PAGE_SIZE_OPTIONS.includes(
    value as (typeof PUBLIC_JOB_PAGE_SIZE_OPTIONS)[number]
  )
    ? value
    : PUBLIC_JOB_DEFAULT_PAGE_SIZE;
}

export default function JobList() {
  const { status } = useSession();
  const [filters, setFilters] = useState<JobFilters>(getInitialFilters);
  const [page, setPage] = useState(getInitialPage);
  const [pageSize, setPageSize] = useState(getInitialPageSize);
  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [partialErrors, setPartialErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [profileNeedsSetup, setProfileNeedsSetup] = useState(false);
  const [appliedProfile, setAppliedProfile] = useState<ProfileJobFilters>({});
  const profileRequest = useRef<AbortController | null>(null);
  const filterRevision = useRef(0);
  const appliedEntries = Object.entries(appliedProfile).filter(([key, value]) => filters[key as keyof JobFilters] === value);
  const profileApplied = appliedEntries.length > 0;

  useEffect(() => () => profileRequest.current?.abort(), []);

  useEffect(() => {
    const restore = () => {
      filterRevision.current++;
      setFilters(getInitialFilters());
      setPage(getInitialPage());
      setPageSize(getInitialPageSize());
      setAppliedProfile({});
      setProfileMessage("");
      setProfileNeedsSetup(false);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  const requestUrl = useMemo(() => {
    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));

    for (const [key, value] of Object.entries(filters)) {
      if (!value?.trim()) continue;
      params.set(key === "keyword" ? "q" : key, value.trim());
    }

    return `/api/jobs?${params.toString()}`;
  }, [filters, page, pageSize]);

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  useEffect(() => {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete("source");
    nextUrl.searchParams.delete("keyword");
    for (const key of Object.keys(initialFilters) as (keyof JobFilters)[]) {
      const paramKey = key === "keyword" ? "q" : key;
      const value = filters[key]?.trim() ?? "";
      if (value) nextUrl.searchParams.set(paramKey, value);
      else nextUrl.searchParams.delete(paramKey);
    }
    if (page > 1) nextUrl.searchParams.set("page", String(page));
    else nextUrl.searchParams.delete("page");
    if (pageSize !== PUBLIC_JOB_DEFAULT_PAGE_SIZE) {
      nextUrl.searchParams.set("pageSize", String(pageSize));
    } else {
      nextUrl.searchParams.delete("pageSize");
    }
    window.history.replaceState(window.history.state, "", nextUrl.toString());
  }, [filters, page, pageSize]);

  useEffect(() => {
    let ignore = false;

    const loadJobs = async () => {
      try {
        setLoading(true);
        setErrorMessage("");
        setPartialErrors([]);

        const response = await fetch(requestUrl, { cache: "no-store" });
        const data = (await response.json().catch(() => null)) as
          | JobsResponseWithError
          | null;

        if (!response.ok || !data) {
          throw new Error(data?.error || "채용 정보를 불러오지 못했습니다.");
        }

        if (ignore) return;

        setJobs(Array.isArray(data.jobs) ? data.jobs : []);
        setTotalCount(Number.isFinite(data.totalCount) ? data.totalCount : 0);
        setPartialErrors(
          Array.isArray(data.partialErrors)
            ? data.partialErrors.filter(Boolean)
            : []
        );
      } catch (error) {
        if (!ignore) {
          setJobs([]);
          setTotalCount(0);
          setPartialErrors([]);
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "채용 정보를 불러오지 못했습니다."
          );
        }
      } finally {
        if (!ignore) {
          setLoading(false);
        }
      }
    };

    void loadJobs();

    return () => {
      ignore = true;
    };
  }, [requestUrl]);

  const updateFilter = (key: keyof JobFilters, value: string) => {
    filterRevision.current++;
    setAppliedProfile(prev => {
      const next = { ...prev };
      delete next[key as keyof ProfileJobFilters];
      return next;
    });
    setPage(1);
    setFilters((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const updatePageSize = (value: number) => {
    setPage(1);
    setPageSize(value);
  };

  const searchMyJob = async () => {
    if (profileRequest.current || status === "loading") return;
    setProfileMessage("");
    setProfileNeedsSetup(false);
    if (status !== "authenticated") {
      setProfileMessage("내 직무로 검색하려면 로그인해 주세요. 전체 채용공고는 계속 탐색할 수 있습니다.");
      return;
    }
    const controller = new AbortController();
    profileRequest.current = controller;
    const revision = filterRevision.current;
    setProfileLoading(true);
    try {
      const response = await fetch("/api/users/profile", { cache: "no-store", signal: controller.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok || !data.profile || typeof data.profile !== "object" || Array.isArray(data.profile)) throw new Error("profile unavailable");
      if (controller.signal.aborted) return;
      if (revision !== filterRevision.current) {
        setProfileMessage("검색 조건이 변경되어 프로필 조건을 적용하지 않았습니다. 다시 시도해 주세요.");
        return;
      }
      const mapped = profileJobFilters(data.profile);
      setProfileNeedsSetup(mapped.needsSetup);
      setProfileMessage(mapped.notes.join(" "));
      setAppliedProfile(mapped.filters);
      if (Object.keys(mapped.filters).length) {
        setFilters(prev => ({ ...prev, ...mapped.filters }));
        setPage(1);
      }
    } catch {
      if (!controller.signal.aborted) setProfileMessage("프로필 정보를 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (!controller.signal.aborted) setProfileLoading(false);
      if (profileRequest.current === controller) profileRequest.current = null;
    }
  };

  const resetFilters = () => {
    filterRevision.current++;
    setFilters({ ...initialFilters });
    setPage(1);
    setAppliedProfile({});
    setProfileMessage("");
    setProfileNeedsSetup(false);
  };

  return (
    <section className="jobs-board mt-5 min-w-0 rounded-[12px] border border-[#E1E8E4] bg-white p-4 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-[20px] font-bold text-[#111827]">
            공고 검색
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-bold text-[#667085]">
            총 {totalCount.toLocaleString("ko-KR")}건
          </span>
          <span className="rounded-full bg-[#F2F4F7] px-3 py-1.5 text-[12px] font-bold text-[#667085]">
            최신 등록·갱신순
          </span>
          <label className="flex items-center gap-2 rounded-full bg-[#E8FFF5] px-3 py-1.5 text-[12px] font-bold text-[#00A36C]">
            <select
              value={pageSize}
              onChange={(event) => updatePageSize(Number(event.target.value))}
              className="bg-transparent text-[12px] font-bold text-[#00A36C] outline-none"
              aria-label="표시 개수"
            >
              {PUBLIC_JOB_PAGE_SIZE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}건
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[#E5E7EB] pt-4">
        <button type="button" onClick={() => void searchMyJob()} disabled={profileLoading || status === "loading"} className="min-h-[42px] rounded-[12px] border border-action-secondary bg-action-secondary px-4 text-[13px] font-bold text-action-primary disabled:opacity-50">
          {profileLoading ? "프로필 불러오는 중..." : profileApplied ? "내 직무 조건 적용 중" : "내 직무로 검색"}
        </button>
        <button type="button" onClick={resetFilters} className="min-h-[42px] px-2 text-[13px] font-semibold text-[#667085] underline underline-offset-4">필터 초기화</button>
        {profileApplied ? <button type="button" className="min-h-[42px] px-2 text-[13px] font-semibold text-action-primary underline underline-offset-4" onClick={() => {
          filterRevision.current++;
          setFilters(prev => {
            const next = { ...prev };
            for (const [key, value] of Object.entries(appliedProfile)) if (next[key as keyof JobFilters] === value) next[key as keyof JobFilters] = "";
            return next;
          });
          setPage(1); setAppliedProfile({}); setProfileMessage(""); setProfileNeedsSetup(false);
        }}>내 직무 조건 해제</button> : null}
      </div>
      <div aria-live="polite" className="text-[13px] leading-6 text-[#667085]">
        {profileApplied ? <p className="mt-2">내 프로필 기준으로 검색 중 · {appliedEntries.map(([key, value]) => `${key === "category" ? "직군" : "경력"}: ${value}`).join(" · ")} (기존의 다른 검색 조건은 유지됩니다.)</p> : null}
        {profileMessage ? <p className="mt-2">{profileMessage}</p> : null}
        {profileNeedsSetup ? <Link href="/profile-setup" className="inline-flex min-h-11 items-center font-semibold text-action-primary underline underline-offset-4">면접 준비 설정하기</Link> : null}
        {profileMessage && status === "unauthenticated" ? <Link href="/login?callbackUrl=/jobs" className="inline-flex min-h-11 items-center font-semibold text-action-primary underline underline-offset-4">로그인하기</Link> : null}
      </div>

      <div className="mt-4">
        <FilterInput
          label="검색"
          value={filters.keyword ?? ""}
          placeholder="회사/기관, 공고, 직무, 지역"
          onChange={(value) => updateFilter("keyword", value)}
        />
      </div>
      <details className="filter-disclosure mt-3">
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-action-primary">상세 필터 <span className="filter-chevron"><DirectionIcon direction="down" /></span></summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <FilterInput
          label="회사/기관"
          value={filters.organization}
          placeholder="예: 네이버, 한국전력공사"
          onChange={(value) => updateFilter("organization", value)}
        />
        <FilterInput
          label="제목"
          value={filters.title}
          placeholder="예: 백엔드"
          onChange={(value) => updateFilter("title", value)}
        />
        <FilterInput
          label="근무지"
          value={filters.location}
          placeholder="예: 서울"
          onChange={(value) => updateFilter("location", value)}
        />
        <FilterInput
          label="채용분야"
          value={filters.category}
          placeholder="예: IT"
          onChange={(value) => updateFilter("category", value)}
        />
        <FilterInput
          label="고용형태"
          value={filters.employmentType}
          placeholder="예: 정규직"
          onChange={(value) => updateFilter("employmentType", value)}
        />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <FilterInput
          label="경력"
          value={filters.experienceLevel ?? ""}
          placeholder="예: 신입"
          onChange={(value) => updateFilter("experienceLevel", value)}
        />
        <label className="block">
          <span className="text-[12px] font-bold text-[#6B7280]">상태</span>
          <select
            value={filters.status ?? ""}
            onChange={(event) => updateFilter("status", event.target.value)}
            className="mt-2 h-[42px] w-full rounded-[12px] border border-[#E5E7EB] bg-[#FCFDFC] px-3 text-[14px] text-[#111827] outline-none transition focus:border-[#00BC7C] focus:bg-white"
          >
            <option value="">진행중</option>
            <option value="확인필요">확인필요</option>
            <option value="마감">마감</option>
          </select>
        </label>
      </div>

      </details>

      {Object.entries(filters).some(([, value]) => value?.trim()) ? (
        <div className="mt-3 flex flex-wrap gap-2" aria-label="적용된 검색 조건">
          {(Object.entries(filters) as [keyof JobFilters, string][]).filter(([, value]) => value?.trim()).map(([key, value]) => (
            <button key={key} type="button" onClick={() => updateFilter(key, "")} className="min-h-11 max-w-full rounded-lg border border-[#D4DFD9] bg-[#F4F7F6] px-3 text-left text-[13px] text-[#34443D]" aria-label={`${FILTER_LABELS[key]} ${value} 조건 해제`}>
              {FILTER_LABELS[key]}: {value} <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      ) : null}

      {partialErrors.length > 0 && (
        <div className="mt-4 rounded-[12px] border border-[#FFE4B5] bg-[#FFFBF0] px-4 py-3 text-[12px] font-bold leading-5 text-[#8A5A00]">
          {partialErrors.join(" ")}
        </div>
      )}

      <div className="mt-6">
        {loading ? (
          <StateBox title="채용 공고를 불러오는 중입니다." />
        ) : errorMessage ? (
          <StateBox tone="error" title={errorMessage} />
        ) : jobs.length === 0 ? (
          <StateBox title="현재 조회 가능한 채용공고가 없습니다." />
        ) : (
          <>
            <JobTable jobs={jobs} />
            <Pagination
              page={page}
              totalPages={totalPages}
              onPrev={() => setPage((current) => Math.max(1, current - 1))}
              onNext={() =>
                setPage((current) => Math.min(totalPages, current + 1))
              }
            />
          </>
        )}
      </div>
    </section>
  );
}

function Pagination({
  page,
  totalPages,
  onPrev,
  onNext,
}: {
  page: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  if (totalPages <= 1) return null;

  return (
    <div className="mt-4 flex items-center justify-center gap-3">
      <button
        type="button"
        onClick={onPrev}
        disabled={page <= 1}
        className="rounded-[10px] border border-action-secondary bg-action-secondary px-3 py-2 text-[13px] font-bold text-action-primary transition enabled:hover:bg-action-secondary/80 disabled:cursor-not-allowed disabled:opacity-40"
      >
        이전
      </button>
      <span className="text-[13px] font-bold text-[#6B7280]">
        {page} / {totalPages}
      </span>
      <button
        type="button"
        onClick={onNext}
        disabled={page >= totalPages}
        className="rounded-[10px] border border-action-secondary bg-action-secondary px-3 py-2 text-[13px] font-bold text-action-primary transition enabled:hover:bg-action-secondary/80 disabled:cursor-not-allowed disabled:opacity-40"
      >
        다음
      </button>
    </div>
  );
}

function FilterInput({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block">
      <span className="text-[12px] font-bold text-[#6B7280]">{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-2 h-[42px] w-full rounded-[12px] border border-[#E5E7EB] bg-[#FCFDFC] px-3 text-[14px] text-[#111827] outline-none transition placeholder:text-[#A3A3A3] focus:border-[#00BC7C] focus:bg-white"
      />
    </label>
  );
}

function StateBox({
  title,
  tone = "default",
}: {
  title: string;
  tone?: "default" | "error";
}) {
  return (
    <div
      className={[
        "rounded-[16px] border px-5 py-10 text-center text-[14px] font-semibold",
        tone === "error"
          ? "border-[#FEE4E2] bg-[#FFFBFA] text-[#B42318]"
          : "border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280]",
      ].join(" ")}
    >
      {title}
    </div>
  );
}
