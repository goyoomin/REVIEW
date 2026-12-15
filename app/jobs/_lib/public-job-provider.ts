import { PUBLIC_JOB_API_CONFIG } from "@/lib/config/jobs";

import type { JobFilters, JobPosting, JobsApiResponse } from "./job-types";

type UnknownRecord = Record<string, unknown>;

type PublicJobsOptions = {
  apiKey: string;
  apiUrl?: string;
  detailApiUrl?: string;
  filters?: Partial<JobFilters>;
  page?: number;
  pageSize?: number;
  sn?: string;
};

const JSON_PARSE_ERROR_PREFIX =
  "ALIO 채용 API 응답을 JSON으로 해석하지 못했습니다.";
const HTML_RESPONSE_ERROR =
  "ALIO API가 JSON이 아닌 HTML 페이지를 반환했습니다. 요청 URL 또는 파라미터를 확인해야 합니다.";
const PUBLIC_JOB_AUTH_ERROR =
  "청년 일자리 지원 서비스 인증키가 올바르지 않거나, 아직 승인 반영이 되지 않았습니다.";

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toText(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function pickText(record: UnknownRecord, keys: string[]) {
  for (const key of keys) {
    const value = toText(record[key]);
    if (value) return value;
  }
  return "";
}

function pickNumberOrText(record: UnknownRecord, keys: string[]) {
  const text = pickText(record, keys);
  const numberValue = Number(text);
  return text && Number.isFinite(numberValue) ? numberValue : text;
}

function normalizeDate(value: string) {
  const text = value.trim();
  if (!text) return "";

  const compact = text.replace(/[^\d]/g, "");
  if (compact.length >= 8) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
  }

  return text;
}

function isOngoing(endDate: string) {
  const normalized = normalizeDate(endDate);
  if (!normalized) return false;

  const end = new Date(`${normalized}T23:59:59`);
  if (Number.isNaN(end.getTime())) return false;

  return end.getTime() >= Date.now();
}

function resolveStatus(item: UnknownRecord, endDate: string) {
  const rawStatus = pickText(item, [
    "status",
    "recrutPblntPrgsSttsCdNm",
    "state",
    "ongoingYn",
  ]);

  if (rawStatus === "Y") return "진행중";
  if (rawStatus === "N") return "마감";
  return rawStatus || (isOngoing(endDate) ? "진행중" : "마감");
}

const PUBLIC_DETAIL_ID_KEYS = ["recrutPblntSn", "sn", "id", "seq", "pbancSn", "no"];
const PUBLIC_DETAIL_TITLE_KEYS = [
  "title", "recrutTitle", "recrutPbancTtl", "recruitTitle", "pbancTtl", "公告명", "채용제목", "공고명",
];

function findDetailItems(payload: unknown): UnknownRecord[] {
  if (Array.isArray(payload)) return payload.flatMap(findDetailItems);
  if (!isRecord(payload)) return [];
  if (pickText(payload, PUBLIC_DETAIL_ID_KEYS) && pickText(payload, PUBLIC_DETAIL_TITLE_KEYS)) {
    return [payload];
  }

  for (const key of ["result", "response", "body", "items", "item", "jobs", "data", "list"]) {
    const items = findDetailItems(payload[key]);
    if (items.length > 0) return items;
  }
  return [];
}

function findPublicJobResultItems(payload: unknown): UnknownRecord[] {
  if (!isRecord(payload)) return [];
  return Array.isArray(payload.result) ? payload.result.filter(isRecord) : [];
}

function findTotalCount(payload: unknown, fallback: number): number {
  if (!isRecord(payload)) return fallback;

  const total = Number(
    payload.totalCount ?? payload.totalCnt ?? payload.totCnt ?? payload.count
  );
  if (Number.isFinite(total)) return total;

  for (const value of Object.values(payload)) {
    if (isRecord(value)) {
      const nested = findTotalCount(value, fallback);
      if (nested !== fallback) return nested;
    }
  }

  return fallback;
}

export function normalizePublicJobPosting(
  item: UnknownRecord,
  index: number
): JobPosting {
  const title = pickText(item, PUBLIC_DETAIL_TITLE_KEYS);
  const organization = pickText(item, [
    "pname",
    "organization",
    "instNm",
    "orgNm",
    "recruitAgencyNm",
    "기관명",
    "공시기관",
  ]);
  const startDate = normalizeDate(
    pickText(item, [
      "termStart",
      "startDate",
      "pbancBgngYmd",
      "recrutStdt",
      "접수시작일",
      "시작일",
    ])
  );
  const endDate = normalizeDate(
    pickText(item, [
      "termEnd",
      "endDate",
      "pbancEndYmd",
      "recrutEnddt",
      "접수종료일",
      "종료일",
    ])
  );
  const id =
    pickText(item, PUBLIC_DETAIL_ID_KEYS) ||
    `${organization || "public"}-${title || "job"}-${index}`;

  return {
    id,
    provider: PUBLIC_JOB_API_CONFIG.provider,
    source: "public",
    sourceType: "PUBLIC_DATA_API",
    sourceName: "ALIO",
    status: resolveStatus(item, endDate),
    organization: organization || "-",
    title: title || "제목 없음",
    category: pickText(item, ["category", "ncsNa", "fieldNa", "ncsCdNmLst", "jobType", "채용분야"]) || "-",
    employmentType: pickText(item, ["employmentType", "workTypeNa", "hireTypeNmLst", "근무형태", "고용형태"]) || "-",
    recruitmentType: pickText(item, ["recruitmentType", "carrerNa", "careerNa", "recrutSeNm", "채용구분"]) || "-",
    headcount: pickNumberOrText(item, ["headcount", "person", "recrutNope", "채용인원"]) || "-",
    location: pickText(item, ["location", "locationNa", "workRgnNmLst", "근무지", "근무지역"]) || "-",
    startDate,
    endDate,
    sortDate: startDate,
    requirements: [pickText(item, ["aplyQlfcCn"])].filter(Boolean),
    preferredQualifications: [pickText(item, ["prefCondCn"]), pickText(item, ["prefCn"])].filter(Boolean),
    detailUrl:
      pickText(item, ["detailUrl", "srcUrl", "url", "link", "공고URL"]) ||
      (id ? `${PUBLIC_JOB_API_CONFIG.alioDetailPageUrl}?seq=${id}` : undefined),
  };
}

function normalizePublicJobListPosting(
  item: UnknownRecord
): JobPosting | null {
  const endDate = normalizeDate(pickText(item, ["pbancEndYmd", "termEnd"]));
  const id = pickText(item, PUBLIC_DETAIL_ID_KEYS);
  if (!id || !pickText(item, PUBLIC_DETAIL_TITLE_KEYS)) return null;
  const ongoingYn = pickText(item, ["ongoingYn"]);

  return {
    id,
    provider: PUBLIC_JOB_API_CONFIG.provider,
    source: "public",
    sourceType: "PUBLIC_DATA_API",
    sourceName: "ALIO",
    status:
      ongoingYn === "Y"
        ? "진행중"
        : ongoingYn === "N"
          ? "마감"
          : resolveStatus(item, endDate),
    organization: pickText(item, ["instNm", "pname", "organization"]) || "-",
    title:
      pickText(item, ["recrutPbancTtl", "title", "recrutTitle"]) ||
      "제목 없음",
    category: pickText(item, ["ncsCdNmLst", "ncsCdLst", "ncsNa"]) || "-",
    employmentType:
      pickText(item, ["hireTypeNmLst", "hireTypeLst", "workTypeNa"]) || "-",
    recruitmentType: pickText(item, ["recrutSeNm", "recrutSe"]) || "-",
    headcount: pickNumberOrText(item, ["recrutNope", "headcount"]) || "-",
    location: pickText(item, ["workRgnNmLst", "workRgnLst"]) || "-",
    startDate: normalizeDate(pickText(item, ["pbancBgngYmd", "termStart"])),
    endDate,
    sortDate: normalizeDate(pickText(item, ["pbancBgngYmd", "termStart"])),
    detailUrl: pickText(item, ["srcUrl", "detailUrl", "url", "link"]) || undefined,
  };
}

function applyLocalFilters(jobs: JobPosting[], filters?: Partial<JobFilters>) {
  const keyword = filters?.keyword?.trim().toLowerCase() ?? "";
  const organization = filters?.organization?.trim().toLowerCase() ?? "";
  const title = filters?.title?.trim().toLowerCase() ?? "";
  const location = filters?.location?.trim().toLowerCase() ?? "";
  const category = filters?.category?.trim().toLowerCase() ?? "";
  const employmentType = filters?.employmentType?.trim().toLowerCase() ?? "";
  const experienceLevel = filters?.experienceLevel?.trim().toLowerCase() ?? "";
  const rawStatus = filters?.status?.trim().toLowerCase() ?? "";
  const status =
    rawStatus === "active"
      ? "진행중"
      : rawStatus === "unknown"
        ? "확인필요"
        : rawStatus === "expired"
          ? "마감"
          : rawStatus;

  return jobs.filter((job) => {
    const organizationText = job.organization.toLowerCase();
    const titleText = job.title.toLowerCase();
    const locationText = job.location.toLowerCase();
    const categoryText = job.category.toLowerCase();
    const employmentTypeText = job.employmentType.toLowerCase();
    const experienceText = `${job.experienceLevel ?? ""} ${job.recruitmentType}`.toLowerCase();
    const keywordText = [
      organizationText,
      titleText,
      locationText,
      categoryText,
      employmentTypeText,
      experienceText,
    ].join(" ");
    const statusText = job.status.toLowerCase();

    return (
      (!keyword || keywordText.includes(keyword)) &&
      (!organization || organizationText.includes(organization)) &&
      (!title || titleText.includes(title)) &&
      (!location || locationText.includes(location)) &&
      (!category || categoryText.includes(category)) &&
      (!employmentType || employmentTypeText.includes(employmentType)) &&
      (!experienceLevel || experienceText.includes(experienceLevel)) &&
      (!status || statusText.includes(status))
    );
  });
}

function isOngoingJob(job: JobPosting) {
  const status = job.status.trim().toLowerCase().replace(/\s+/g, "");
  if (!status) return isOngoing(job.endDate);

  if (["y", "진행중", "ongoing"].includes(status)) return true;
  if (["n", "마감", "closed", "ended"].includes(status)) return false;

  return isOngoing(job.endDate);
}

function maskSensitiveText(text: string, apiKey: string) {
  if (!apiKey) return text;
  return text.split(apiKey).join("[MASKED_API_KEY]");
}

function getSafePreview(text: string, apiKey: string) {
  return maskSensitiveText(text, apiKey)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

function getMaskedPublicJobsUrl(url: URL) {
  const masked = new URL(url.toString());
  masked.search = "";

  return masked.toString();
}

function parseJsonPayload(text: string, contentType: string, apiKey: string) {
  const trimmed = text.trim();
  const looksLikeJson = trimmed.startsWith("{") || trimmed.startsWith("[");
  const normalizedContentType = contentType.toLowerCase();
  const isJsonContent = normalizedContentType.includes("application/json");
  const isHtmlContent =
    normalizedContentType.includes("text/html") ||
    trimmed.toLowerCase().startsWith("<!doctype html") ||
    trimmed.toLowerCase().startsWith("<html");

  if (isHtmlContent) {
    throw new Error(
      `${HTML_RESPONSE_ERROR} content-type=${contentType || "unknown"}, body="${getSafePreview(
        text,
        apiKey
      )}"`
    );
  }

  if (!isJsonContent && !looksLikeJson) {
    throw new Error(
      `${JSON_PARSE_ERROR_PREFIX} content-type=${contentType || "unknown"}, body="${getSafePreview(
        text,
        apiKey
      )}"`
    );
  }

  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    throw new Error(
      `${JSON_PARSE_ERROR_PREFIX} content-type=${contentType || "unknown"}, body="${getSafePreview(
        text,
        apiKey
      )}"`
    );
  }
}

function buildPublicJobDetailBody(apiKey: string, sn: string) {
  const body = new URLSearchParams();
  body.set(PUBLIC_JOB_API_CONFIG.apiKeyParam, apiKey);
  body.set("sn", sn);
  body.set(PUBLIC_JOB_API_CONFIG.resultTypeParam, PUBLIC_JOB_API_CONFIG.resultType);

  return body;
}

function buildPublicJobsBody({
  apiKey,
  page,
  pageSize,
}: Required<
  Pick<PublicJobsOptions, "apiKey" | "page" | "pageSize">
>) {
  const body = new URLSearchParams();
  body.set(PUBLIC_JOB_API_CONFIG.apiKeyParam, apiKey);
  body.set("pageNo", String(page));
  body.set("numOfRows", String(pageSize));
  body.set(PUBLIC_JOB_API_CONFIG.resultTypeParam, PUBLIC_JOB_API_CONFIG.resultType);
  body.set("ongoingYn", PUBLIC_JOB_API_CONFIG.ongoingYn);

  return body;
}

function hasAuthErrorPayload(payload: unknown) {
  const text = JSON.stringify(payload).toLowerCase();
  return (
    text.includes("service_key") ||
    text.includes("servicekey") ||
    text.includes("인증") ||
    text.includes("unauthorized") ||
    text.includes("invalid") ||
    text.includes("not registered")
  );
}

async function fetchPublicJobsPayload({
  apiKey,
  apiUrl,
  page,
  pageSize,
}: Required<
  Pick<PublicJobsOptions, "apiKey" | "apiUrl" | "page" | "pageSize">
>) {
  const url = new URL(apiUrl);
  const body = buildPublicJobsBody({
    apiKey,
    page,
    pageSize,
  });

  if (process.env.NODE_ENV === "development") {
    console.info("[jobs] public data request", {
      hasKey: Boolean(apiKey),
      keyLength: apiKey.length,
      url: getMaskedPublicJobsUrl(url),
      method: "POST",
    });
  }

  const response = await fetch(url, {
    method: "POST",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": PUBLIC_JOB_API_CONFIG.userAgent,
    },
    body,
  });
  const text = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  if (process.env.NODE_ENV === "development") {
    console.info("[jobs] public data response", {
      status: response.status,
      contentType,
      bodyPreview: getSafePreview(text, apiKey),
    });
  }

  if (response.status === 401) {
    throw new Error(PUBLIC_JOB_AUTH_ERROR);
  }

  if (response.status === 405) {
    throw new Error(
      "ALIO API 요청 방식이 잘못되었습니다. POST 방식으로 호출해야 합니다."
    );
  }

  if (!response.ok) {
    throw new Error(
      `청년 일자리 지원 서비스 채용 목록 API 호출 실패: ${response.status}, body="${getSafePreview(
        text,
        apiKey
      )}"`
    );
  }

  const payload = parseJsonPayload(text, contentType, apiKey);

  return payload;
}

export async function fetchPublicJobDetailPayload({
  apiKey,
  apiUrl,
  sn,
}: {
  apiKey: string;
  apiUrl: string;
  sn: string;
}) {
  const url = new URL(apiUrl);
  const body = buildPublicJobDetailBody(apiKey, sn);

  if (process.env.NODE_ENV === "development") {
    console.info("[jobs] ALIO request", {
      url: url.toString(),
      method: "POST",
      apiType: "detail",
      params: {
        auth: PUBLIC_JOB_API_CONFIG.apiKeyParam,
        sn,
        resultType: PUBLIC_JOB_API_CONFIG.resultType,
      },
    });
  }

  const response = await fetch(url, {
    method: "POST",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      "User-Agent": PUBLIC_JOB_API_CONFIG.userAgent,
    },
    body,
  });
  const text = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  if (process.env.NODE_ENV === "development") {
    console.info("[jobs] ALIO response", {
      status: response.status,
      contentType,
      bodyPreview: getSafePreview(text, apiKey),
    });
  }

  if (response.status === 401) {
    throw new Error(PUBLIC_JOB_AUTH_ERROR);
  }

  if (!response.ok) {
    throw new Error(
      `ALIO 채용 상세 API 호출 실패: ${response.status}, body="${getSafePreview(
        text,
        apiKey
      )}"`
    );
  }

  const payload = parseJsonPayload(text, contentType, apiKey);
  if (hasAuthErrorPayload(payload)) {
    throw new Error(PUBLIC_JOB_AUTH_ERROR);
  }

  return payload;
}

export function normalizePublicJobDetailPayload(
  payload: unknown,
  filters?: Partial<JobFilters>
) {
  return applyLocalFilters(
    findDetailItems(payload).map((item, index) =>
      normalizePublicJobPosting(item, index)
    ),
    filters
  );
}

export async function fetchPublicJobs({
  apiKey,
  apiUrl = PUBLIC_JOB_API_CONFIG.listApiUrl,
  detailApiUrl = PUBLIC_JOB_API_CONFIG.detailApiUrl,
  filters,
  page = PUBLIC_JOB_API_CONFIG.defaultPage,
  pageSize = PUBLIC_JOB_API_CONFIG.defaultPageSize,
  sn,
}: PublicJobsOptions): Promise<JobsApiResponse> {
  const trimmedSn = sn?.trim();
  if (trimmedSn) {
    const payload = await fetchPublicJobDetailPayload({
      apiKey,
      apiUrl: detailApiUrl,
      sn: trimmedSn,
    });
    const jobs = normalizePublicJobDetailPayload(payload, filters);

    return {
      jobs,
      provider: PUBLIC_JOB_API_CONFIG.provider,
      totalCount: jobs.length,
      page: 1,
      pageSize: jobs.length,
    };
  }

  const payload = await fetchPublicJobsPayload({
    apiKey,
    apiUrl,
    page,
    pageSize,
  });
  const items = findPublicJobResultItems(payload);
  if (!items.length && isRecord(payload) && !Array.isArray(payload.result)) {
    throw new Error(
      "ALIO 채용 목록 API 응답에 result 배열이 없습니다."
    );
  }
  const jobs = applyLocalFilters(
    items
      .map(normalizePublicJobListPosting)
      .filter((job): job is JobPosting => job !== null && isOngoingJob(job)),
    filters
  );

  return {
    jobs,
    provider: PUBLIC_JOB_API_CONFIG.provider,
    totalCount: findTotalCount(payload, jobs.length),
    page,
    pageSize,
  };
}
