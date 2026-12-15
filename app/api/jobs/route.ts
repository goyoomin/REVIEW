import { NextResponse } from "next/server";

import { fetchPublicJobs } from "@/app/jobs/_lib/public-job-provider";
import type {
  JobFilters,
  JobSourceFilter,
  JobsApiResponse,
} from "@/app/jobs/_lib/job-types";
import { PUBLIC_JOB_API_CONFIG } from "@/lib/config/jobs";
import { fetchCompanyJobs } from "@/lib/jobs/persistence/queryCompanyJobs";
import { mergeJobSourcePrefixes } from "@/lib/jobs/aggregation/mergeJobPages";
import { resolveJobSourceFilter } from "@/lib/jobs/aggregation/sourceFilter";

export const runtime = "nodejs";

function readStringParam(url: URL, key: string) {
  return url.searchParams.get(key)?.trim() ?? "";
}

function readSourceParam(url: URL): JobSourceFilter {
  const source = url.searchParams.get("source");
  if (!source && readStringParam(url, "sn")) return "public";
  return resolveJobSourceFilter(source);
}

function readPagination(url: URL) {
  const rawPage = Number(readStringParam(url, "page") || PUBLIC_JOB_API_CONFIG.defaultPage);
  const rawPageSize = Number(
    readStringParam(url, "pageSize") || PUBLIC_JOB_API_CONFIG.defaultPageSize
  );
  const page =
    Number.isFinite(rawPage) && rawPage > 0
      ? Math.floor(rawPage)
      : PUBLIC_JOB_API_CONFIG.defaultPage;
  const pageSize = PUBLIC_JOB_API_CONFIG.pageSizeOptions.includes(
    rawPageSize as (typeof PUBLIC_JOB_API_CONFIG.pageSizeOptions)[number]
  )
    ? rawPageSize
    : PUBLIC_JOB_API_CONFIG.defaultPageSize;

  return { page, pageSize };
}

async function fetchPublicJobsSafely({
  filters,
  page,
  pageSize,
  sn,
}: {
  filters: JobFilters;
  page: number;
  pageSize: number;
  sn: string;
}) {
  const apiKey = process.env.PUBLIC_JOB_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("PUBLIC_JOB_API_KEY 환경변수가 설정되지 않았습니다.");
  }

  if (process.env.NODE_ENV === "development") {
    console.info("[jobs] PUBLIC_JOB_API_KEY status", {
      hasKey: true,
      keyLength: apiKey.length,
    });
  }

  const response = await fetchPublicJobs({
    apiKey,
    // .env.local 변경 후에는 개발 서버를 재시작해야 값이 반영됩니다.
    filters,
    page,
    pageSize,
    sn,
  });
  return { ...response, source: "public" as const };
}

async function fetchPublicJobCatalog({
  filters,
  requiredCount,
}: {
  filters: JobFilters;
  requiredCount: number;
}) {
  const maxBatchSize = Math.max(...PUBLIC_JOB_API_CONFIG.pageSizeOptions);
  const hasLocalFilters = Object.values(filters).some((value) => value?.trim());
  const batchSize = maxBatchSize;
  const firstPage = await fetchPublicJobsSafely({
    filters,
    page: 1,
    pageSize: batchSize,
    sn: "",
  });
  const availablePages = Math.max(1, Math.ceil(firstPage.totalCount / batchSize));
  const remainingPages: JobsApiResponse[] = [];
  const requestConcurrency = 5;
  for (let startPage = 2; startPage <= availablePages; startPage += requestConcurrency) {
    const endPage = Math.min(
      availablePages,
      startPage + requestConcurrency - 1
    );
    const batch = await Promise.all(
      Array.from({ length: endPage - startPage + 1 }, (_, index) =>
        fetchPublicJobsSafely({
          filters,
          page: startPage + index,
          pageSize: batchSize,
          sn: "",
        })
      )
    );
    remainingPages.push(...batch);
  }
  const pages = [firstPage, ...remainingPages];
  const jobs = pages.flatMap((response) => response.jobs);
  return {
    ...firstPage,
    jobs,
    totalCount: hasLocalFilters ? jobs.length : firstPage.totalCount,
    page: 1,
    pageSize: requiredCount,
  } satisfies JobsApiResponse;
}

function emptyErrorResponse(source: JobSourceFilter, message: string, page: number, pageSize: number) {
  return {
    jobs: [],
    provider:
      source === "all"
        ? "unified"
        : source === "company"
          ? "company"
          : PUBLIC_JOB_API_CONFIG.provider,
    source,
    totalCount: 0,
    page,
    pageSize,
    error: message,
  };
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const source = readSourceParam(url);
  const { page, pageSize } = readPagination(url);

  try {
    const filters: JobFilters = {
      keyword:
        readStringParam(url, "q") ||
        readStringParam(url, "keyword") ||
        readStringParam(url, "query"),
      organization: readStringParam(url, "organization"),
      title: readStringParam(url, "title"),
      location: readStringParam(url, "location"),
      category: readStringParam(url, "category"),
      employmentType: readStringParam(url, "employmentType"),
      experienceLevel: readStringParam(url, "experienceLevel"),
      status: readStringParam(url, "status"),
    };
    const sn = readStringParam(url, "sn");
    const partialErrors: string[] = [];
    const responses: JobsApiResponse[] = [];

    if (source === "public" || source === "all") {
      try {
        responses.push(
          source === "all" && !sn
            ? await fetchPublicJobCatalog({
                filters,
                requiredCount: page * pageSize,
              })
            : await fetchPublicJobsSafely({ filters, page, pageSize, sn })
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "공공 채용 정보를 불러오지 못했습니다.";
        if (source === "public") {
          return NextResponse.json(
            emptyErrorResponse(source, message, page, pageSize),
            { status: 500 }
          );
        }
        console.error("[jobs] public source failed", { message });
        partialErrors.push("일부 채용정보를 불러오지 못했습니다.");
      }
    }

    if (source === "company" || source === "all") {
      try {
        responses.push(
          await fetchCompanyJobs({
            filters,
            page: source === "all" ? 1 : page,
            pageSize: source === "all" ? page * pageSize : pageSize,
          })
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "민간기업 채용 정보를 불러오지 못했습니다.";
        if (source === "company") {
          return NextResponse.json(
            emptyErrorResponse(source, message, page, pageSize),
            { status: 500 }
          );
        }
        console.error("[jobs] company source failed", { message });
        partialErrors.push("일부 채용정보를 불러오지 못했습니다.");
      }
    }

    if (source === "all" && responses.length === 0) {
      return NextResponse.json(
        {
          ...emptyErrorResponse(
            source,
            "채용 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.",
            page,
            pageSize
          ),
          partialErrors: Array.from(new Set(partialErrors)),
        },
        { status: 503 }
      );
    }

    const merged =
      source === "all"
        ? mergeJobSourcePrefixes(responses, page, pageSize)
        : {
            jobs: responses.flatMap((response) => response.jobs),
            totalCount: responses.reduce((sum, response) => sum + response.totalCount, 0),
          };

    return NextResponse.json({
      jobs: merged.jobs,
      provider:
        source === "all"
          ? "unified"
          : source === "company"
            ? "company"
            : PUBLIC_JOB_API_CONFIG.provider,
      source,
      sources: source === "all" ? ["public", "company"] : [source],
      totalCount: merged.totalCount,
      page,
      pageSize,
      partialErrors: Array.from(new Set(partialErrors)),
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "채용 정보를 불러오지 못했습니다.";

    return NextResponse.json(
      emptyErrorResponse(source, message, page, pageSize),
      { status: 500 }
    );
  }
}
