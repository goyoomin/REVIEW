export const JOB_SOURCE_TYPES = [
  "PUBLIC_DATA_API",
  "GREENHOUSE",
  "LEVER",
  "ASHBY",
  "SMARTRECRUITERS",
  "WORKABLE",
  "RECRUITER",
  "JSON_LD",
  "HTML",
  "PLAYWRIGHT",
] as const;

export type JobSourceType = (typeof JOB_SOURCE_TYPES)[number];

export const COMPANY_JOB_SOURCE_TYPES = JOB_SOURCE_TYPES.filter(
  (sourceType) => sourceType !== "PUBLIC_DATA_API"
) as Exclude<JobSourceType, "PUBLIC_DATA_API">[];

export const JOB_POSTING_STATUSES = ["ACTIVE", "EXPIRED", "UNKNOWN"] as const;

export type JobPostingStatus = (typeof JOB_POSTING_STATUSES)[number];

export const ATS_TYPES = [
  "GREENHOUSE",
  "LEVER",
  "ASHBY",
  "SMARTRECRUITERS",
  "WORKABLE",
  "RECRUITER",
  "UNKNOWN",
  "NONE",
] as const;

export type AtsType = (typeof ATS_TYPES)[number];

export const COLLECTION_ERROR_CODES = [
  "NETWORK_ERROR",
  "TIMEOUT",
  "ROBOTS_BLOCKED",
  "TERMS_REVIEW_REQUIRED",
  "LOGIN_REQUIRED",
  "CAPTCHA_REQUIRED",
  "UNSUPPORTED_ATS",
  "INVALID_JSON_LD",
  "HTML_PARSE_FAILED",
  "PLAYWRIGHT_FAILED",
  "VALIDATION_FAILED",
  "DATABASE_ERROR",
  "SSRF_BLOCKED",
  "RESPONSE_TOO_LARGE",
  "REDIRECT_LIMIT_EXCEEDED",
  "RATE_LIMITED",
  "UNEXPECTED_CONTENT_TYPE",
  "DNS_RESOLUTION_FAILED",
  "HOMEPAGE_FETCH_FAILED",
  "INVALID_URL",
  "ATS_IDENTIFIER_NOT_FOUND",
  "COMPANY_SITE_NOT_FOUND",
  "CAREER_PAGE_NOT_FOUND",
] as const;

export type CollectionErrorCode = (typeof COLLECTION_ERROR_CODES)[number];

export type CollectionError = {
  code: CollectionErrorCode;
  message: string;
  url?: string;
  statusCode?: number;
};

export type JobDiscoveryMetrics = {
  openDartListedCompanyCount?: number;
  openDartCompanyCheckedCount?: number;
  jobCompanyUpsertedCount?: number;
  officialHomepageFoundCount?: number;
  officialHomepageRequestSuccessCount?: number;
  robotsAllowedCount?: number;
  careerCandidateCount?: number;
  atsDetectionCount?: number;
  jsonLdJobPostingCount?: number;
  htmlCandidateCount?: number;
  playwrightJobPostingCount?: number;
  validationFailureCount?: number;
  mongoUpsertSuccessCount?: number;
};

export type NormalizedJobPosting = {
  provider: JobSourceType;
  sourceName: string;
  sourceUrl: string;
  normalizedSourceUrl?: string;
  externalId?: string;
  companyName: string;
  companyDomain?: string;
  title: string;
  jobCategory?: string;
  employmentType?: string;
  experienceLevel?: string;
  recruitmentType?: string;
  location?: string;
  responsibilities: string[];
  requirements: string[];
  preferredQualifications: string[];
  skills: string[];
  descriptionText?: string;
  postedAt?: Date;
  deadline?: Date;
  status: JobPostingStatus;
  contentHash?: string;
  applicationUrl?: string;
  remoteType?: string;
  salaryText?: string;
  rawSourceUpdatedAt?: Date;
  locale?: string;
  country?: string;
};

export type ValidatedJobPosting = NormalizedJobPosting & {
  normalizedSourceUrl: string;
  contentHash: string;
};

export type JobSource = {
  companyId?: string;
  companyName: string;
  companyDomain?: string;
  homepageUrl?: string;
  careerPageUrl?: string;
  atsType?: AtsType;
  atsIdentifier?: string;
  atsUrl?: string;
};

export type JobCollector = {
  readonly name: JobSourceType;
  supports(source: JobSource): boolean;
  collect(source: JobSource): Promise<NormalizedJobPosting[]>;
};

export type CollectionStatus = "SUCCESS" | "PARTIAL_SUCCESS" | "FAILED";

export type CompanyCollectionResult = {
  companyId: string;
  companyName: string;
  domain?: string;
  status: CollectionStatus;
  method?: JobSourceType;
  discoveredCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  expiredCandidateCount: number;
  metrics: JobDiscoveryMetrics;
  errors: CollectionError[];
  durationMs: number;
};

export type JobUpsertResult = {
  outcome: "inserted" | "updated" | "unchanged" | "invalid";
  id?: string;
  errors?: string[];
};

export type JobCollectionSummary = {
  startedAt: Date;
  finishedAt: Date;
  targetActiveCompanyCount?: number;
  selectedCompanyCount?: number;
  skippedAfterTargetCount?: number;
  activeCompanyCount?: number;
  activePostingCount?: number;
  companyCount: number;
  successCount: number;
  partialSuccessCount: number;
  failedCount: number;
  discoveredCount: number;
  insertedCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  expiredCandidateCount: number;
  metrics: JobDiscoveryMetrics;
  errors: CollectionError[];
  results: CompanyCollectionResult[];
};
