import {
  PUBLIC_JOB_DEFAULT_PAGE,
  PUBLIC_JOB_DEFAULT_PAGE_SIZE,
  PUBLIC_JOB_PAGE_SIZE_OPTIONS,
} from "@/lib/config/pagination";

function readEnv(name: string, fallback: string) {
  return process.env[name]?.trim() || fallback;
}

export const PUBLIC_JOB_API_CONFIG = {
  provider: "public",
  listApiUrl: readEnv(
    "PUBLIC_JOB_LIST_API_URL",
    "https://opendata.alio.go.kr/new/v1/recruit/list.do"
  ),
  detailApiUrl: readEnv(
    "PUBLIC_JOB_DETAIL_API_URL",
    "https://opendata.alio.go.kr/new/v1/recruit/detail.do"
  ),
  alioDetailPageUrl: "https://www.alio.go.kr/information/informationRecruitDtl.do",
  apiKeyParam: "serviceKey",
  resultTypeParam: "resultType",
  resultType: "json",
  defaultPage: PUBLIC_JOB_DEFAULT_PAGE,
  defaultPageSize: PUBLIC_JOB_DEFAULT_PAGE_SIZE,
  pageSizeOptions: PUBLIC_JOB_PAGE_SIZE_OPTIONS,
  ongoingYn: "Y",
  userAgent: "REVIEW-Capstone/1.0",
} as const;

function readNumberEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export const COMPANY_JOB_SYNC_CONFIG = {
  defaultCompanyLimit: readNumberEnv("JOB_SYNC_COMPANY_LIMIT", 50),
  userAgent: readEnv(
    "JOB_COLLECTOR_USER_AGENT",
    "REVIEW-Capstone-JobCollector/1.0"
  ),
  opendartCorpCodeUrl: "https://opendart.fss.or.kr/api/corpCode.xml",
  opendartCompanyUrl: "https://opendart.fss.or.kr/api/company.json",
} as const;
