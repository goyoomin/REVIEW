import type { WithId } from "mongodb";

import { collectFromSource } from "@/lib/jobs/collectors/registry";
import { discoverCareerPage } from "@/lib/jobs/discovery/careerPageDiscovery";
import { getDomainFromUrl, normalizeUrl } from "@/lib/jobs/normalization/url";
import { upsertCollectedJobPosting } from "@/lib/jobs/persistence/upsertJob";
import { JobCollectionError } from "@/lib/jobs/security/urlSafety";
import type {
  AtsType,
  CollectionError,
  CompanyCollectionResult,
  JobDiscoveryMetrics,
  JobSource,
} from "@/lib/jobs/types";
import CollectedJobPosting from "@/models/CollectedJobPosting";
import JobCompany from "@/models/JobCompany";

type JobCompanyDocument = WithId<{
  companyName?: unknown;
  officialHomepageUrl?: unknown;
  normalizedDomain?: unknown;
  careerPageUrl?: unknown;
  atsType?: unknown;
  atsIdentifier?: unknown;
  atsUrl?: unknown;
  active?: unknown;
  discoveryStatus?: unknown;
  lastErrorCode?: unknown;
  consecutiveFailureCount?: unknown;
  activePostingCount?: unknown;
}>;

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addMetric(
  metrics: JobDiscoveryMetrics,
  key: keyof JobDiscoveryMetrics,
  value = 1
) {
  metrics[key] = (metrics[key] ?? 0) + value;
}

function mergeMetrics(...items: JobDiscoveryMetrics[]) {
  const merged: JobDiscoveryMetrics = {};
  for (const item of items) {
    for (const [key, value] of Object.entries(item) as Array<
      [keyof JobDiscoveryMetrics, number | undefined]
    >) {
      if (!value) continue;
      addMetric(merged, key, value);
    }
  }
  return merged;
}

function getRetryDelayMs(failureCount: number) {
  const hours = Math.min(24 * 14, Math.max(1, 2 ** Math.min(failureCount, 6)));
  return hours * 60 * 60 * 1000;
}

function getNextRetryAt(failureCount: number) {
  return new Date(Date.now() + getRetryDelayMs(failureCount));
}

function classifyDiscoveryFailure(message: string) {
  const normalized = message.toLowerCase();
  if (normalized.includes("captcha")) return "CAPTCHA_REQUIRED";
  if (normalized.includes("login") || normalized.includes("unauthorized")) {
    return "LOGIN_REQUIRED";
  }
  if (normalized.includes("robots_blocked") || normalized.includes("robots")) {
    return "ROBOTS_BLOCKED";
  }
  if (normalized.includes("terms")) return "TERMS_REVIEW_REQUIRED";
  if (normalized.includes("dns_resolution_failed") || normalized.includes("enotfound")) {
    return "DNS_ERROR";
  }
  if (normalized.includes("time_out") || normalized.includes("timed out")) return "TIMEOUT";
  if (normalized.includes("redirect_limit") || normalized.includes("redirect limit")) {
    return "REDIRECT_LIMIT";
  }
  if (
    normalized.includes("network_error") ||
    normalized.includes("remote request failed") ||
    normalized.includes("unexpected content-type")
  ) {
    return "HOMEPAGE_FETCH_FAILED";
  }
  if (
    normalized.includes("eai_again") ||
    normalized.includes("fetch failed") ||
    normalized.includes("ssl")
  ) {
    return "TEMPORARY_FAILURE";
  }
  return "CAREER_PAGE_NOT_FOUND";
}

function classifyCollectionFailure(errors: CollectionError[]) {
  const lastError = errors.at(-1);
  if (!lastError) return "NO_ACTIVE_POSTING";
  if (lastError.code === "UNSUPPORTED_ATS") return "UNSUPPORTED_PLATFORM";
  if (lastError.code === "ROBOTS_BLOCKED") return "ROBOTS_BLOCKED";
  if (lastError.code === "TERMS_REVIEW_REQUIRED") {
    return "TERMS_REVIEW_REQUIRED";
  }
  if (lastError.code === "LOGIN_REQUIRED") return "LOGIN_REQUIRED";
  if (lastError.code === "CAPTCHA_REQUIRED") return "CAPTCHA_REQUIRED";
  if (lastError.code === "DNS_RESOLUTION_FAILED") return "DNS_ERROR";
  if (lastError.code === "TIMEOUT") return "TIMEOUT";
  if (lastError.code === "REDIRECT_LIMIT_EXCEEDED") return "REDIRECT_LIMIT";
  if (
    lastError.code === "NETWORK_ERROR" ||
    lastError.code === "RATE_LIMITED"
  ) {
    return "TEMPORARY_FAILURE";
  }
  return "NO_ACTIVE_POSTING";
}

function shouldRediscoverCareerPage(company: JobCompanyDocument) {
  if (asString(company.active) === "true" || company.active === true) return false;
  if (process.env.JOB_SYNC_REDISCOVER_FAILED === "true") return true;

  const status = asString(company.discoveryStatus);
  const lastErrorCode = asString(company.lastErrorCode);
  return Boolean(
    lastErrorCode &&
      [
        "FAILED",
        "NO_ACTIVE_POSTING",
        "CAREER_PAGE_NOT_FOUND",
        "TEMPORARY_FAILURE",
        "DNS_ERROR",
        "HOMEPAGE_FETCH_FAILED",
        "TIMEOUT",
        "REDIRECT_LIMIT",
        "UNSUPPORTED_SITE",
        "UNSUPPORTED_PLATFORM",
      ].includes(status)
  );
}

function toCollectionError(error: unknown, fallbackCode: CollectionError["code"]): CollectionError {
  if (error instanceof JobCollectionError) {
    return {
      code: error.code,
      message: error.message,
      url: error.url,
      statusCode: error.statusCode,
    };
  }

  return {
    code: fallbackCode,
    message: error instanceof Error ? error.message : "company job sync failed",
  };
}

function toAtsType(value: unknown): AtsType {
  const text = asString(value).toUpperCase();
  if (
    text === "GREENHOUSE" ||
    text === "LEVER" ||
    text === "ASHBY" ||
    text === "SMARTRECRUITERS" ||
    text === "WORKABLE" ||
    text === "RECRUITER" ||
    text === "NONE"
  ) {
    return text;
  }

  return "UNKNOWN";
}

function buildJobSource(company: JobCompanyDocument): JobSource {
  const homepageUrl = asString(company.officialHomepageUrl);
  const careerPageUrl = asString(company.careerPageUrl);
  const atsUrl = asString(company.atsUrl);
  const domain = asString(company.normalizedDomain) || getDomainFromUrl(homepageUrl);

  return {
    companyId: String(company._id),
    companyName: asString(company.companyName) || domain || "Unknown company",
    companyDomain: domain,
    homepageUrl,
    careerPageUrl,
    atsType: toAtsType(company.atsType),
    atsIdentifier: asString(company.atsIdentifier),
    atsUrl: atsUrl || careerPageUrl,
  };
}

async function ensureCareerPage(company: JobCompanyDocument) {
  const homepageUrl = asString(company.officialHomepageUrl);
  const existingCareerPageUrl = asString(company.careerPageUrl);

  if (existingCareerPageUrl && !shouldRediscoverCareerPage(company)) {
    return {
      company,
      checkedUrls: 0,
      discoveryErrors: [] as string[],
      metrics: {
        atsDetectionCount:
          toAtsType(company.atsType) !== "UNKNOWN" && toAtsType(company.atsType) !== "NONE"
            ? 1
            : 0,
      } satisfies JobDiscoveryMetrics,
    };
  }

  if (!homepageUrl) {
    throw new JobCollectionError(
      "COMPANY_SITE_NOT_FOUND",
      "Official homepage URL is missing for company discovery"
    );
  }

  const discovered = await discoverCareerPage(homepageUrl, {
    seedUrls: existingCareerPageUrl ? [existingCareerPageUrl] : [],
  });
  if (!discovered.careerPageUrl) {
    const errorMessage = discovered.errors[0] ?? "Official career page was not found";
    const nextFailureCount = asNumber(company.consecutiveFailureCount) + 1;
    await JobCompany.collection.updateOne(
      { _id: company._id },
      {
        $set: {
          active: false,
          discoveryStatus: classifyDiscoveryFailure(errorMessage),
          lastCheckedAt: new Date(),
          lastDiscoveryAt: new Date(),
          lastErrorCode: "CAREER_PAGE_NOT_FOUND",
          lastErrorMessage: errorMessage,
          nextRetryAt: getNextRetryAt(nextFailureCount),
          activePostingCount: 0,
        },
        $inc: { consecutiveFailureCount: 1, discoveryAttempts: 1 },
      }
    );

    return {
      company: null,
      checkedUrls: discovered.checkedUrls,
      discoveryErrors: [
        discovered.errors[0] ?? "Official career page was not found",
      ],
      metrics: discovered.metrics,
    };
  }

  const now = new Date();
  const setFields = {
    careerPageUrl: discovered.careerPageUrl,
    atsType: discovered.ats?.atsType ?? "NONE",
    atsIdentifier: discovered.ats?.atsIdentifier ?? "",
    atsUrl: discovered.ats?.atsUrl ?? "",
    active: false,
    discoveryStatus: "CAREER_PAGE_FOUND",
    lastDiscoveredAt: now,
    lastDiscoveryAt: now,
    lastCheckedAt: now,
    consecutiveFailureCount: 0,
    lastErrorCode: "",
    lastErrorMessage: "",
    nextRetryAt: null,
  };

  await JobCompany.collection.updateOne(
    { _id: company._id },
    {
      $set: setFields,
      $inc: { discoveryAttempts: 1 },
      $addToSet: { discoveredCareerUrls: discovered.careerPageUrl },
    }
  );

  return {
    company: {
      ...company,
      ...setFields,
    },
    checkedUrls: discovered.checkedUrls,
    discoveryErrors: discovered.errors,
    metrics: discovered.metrics,
  };
}

async function markMissingJobsExpired(company: JobCompanyDocument, seenUrls: string[], now: Date) {
  if (seenUrls.length === 0) return 0;

  const domain = asString(company.normalizedDomain);
  const companyName = asString(company.companyName);
  const query = domain
    ? {
        companyDomain: domain,
        normalizedSourceUrl: { $nin: seenUrls },
        status: { $in: ["ACTIVE", "UNKNOWN"] },
      }
    : {
        companyName,
        normalizedSourceUrl: { $nin: seenUrls },
        status: { $in: ["ACTIVE", "UNKNOWN"] },
      };

  const result = await CollectedJobPosting.collection.updateMany(query, {
    $set: {
      status: "EXPIRED",
      lastCheckedAt: now,
    },
  });

  return result.modifiedCount;
}

async function countActiveStoredJobs(company: JobCompanyDocument) {
  const domain = asString(company.normalizedDomain);
  const companyName = asString(company.companyName);
  const query = domain
    ? {
        provider: { $ne: "PUBLIC_DATA_API" },
        companyDomain: domain,
        status: "ACTIVE",
      }
    : {
        provider: { $ne: "PUBLIC_DATA_API" },
        companyName,
        status: "ACTIVE",
      };

  return CollectedJobPosting.collection.countDocuments(query);
}

export async function syncCompanyJobs(
  company: JobCompanyDocument
): Promise<CompanyCollectionResult> {
  const startedAt = Date.now();
  const companyName = asString(company.companyName) || "Unknown company";
  const domain = asString(company.normalizedDomain);
  const now = new Date();
  const errors: CollectionError[] = [];
  let metrics: JobDiscoveryMetrics = {};

  let discoveredCount = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let invalidCount = 0;
  let validActivePostingCount = 0;
  let expiredCandidateCount = 0;
  let method: CompanyCollectionResult["method"];

  try {
    await JobCompany.collection.updateOne(
      { _id: company._id },
      {
        $set: {
          lastCollectionAt: now,
          lastCheckedAt: now,
        },
        $inc: { collectionAttempts: 1 },
      }
    );

    const ensured = await ensureCareerPage(company);
    metrics = mergeMetrics(metrics, ensured.metrics);
    errors.push(
      ...ensured.discoveryErrors.map((message) => ({
        code: "CAREER_PAGE_NOT_FOUND" as const,
        message,
      }))
    );

    if (!ensured.company) {
      return {
        companyId: String(company._id),
        companyName,
        domain,
        status: "FAILED",
        method,
        discoveredCount,
        insertedCount,
        updatedCount,
        unchangedCount,
        invalidCount,
        expiredCandidateCount,
        metrics,
        errors,
        durationMs: Date.now() - startedAt,
      };
    }

    const source = buildJobSource(ensured.company);
    const collected = await collectFromSource(source);
    discoveredCount = collected.jobs.length;
    method = collected.method;
    errors.push(...collected.errors);
    addMetric(
      metrics,
      "jsonLdJobPostingCount",
      collected.jobs.filter((job) => job.provider === "JSON_LD").length
    );
    addMetric(
      metrics,
      "htmlCandidateCount",
      collected.jobs.filter((job) => job.provider === "HTML").length
    );
    addMetric(
      metrics,
      "playwrightJobPostingCount",
      collected.jobs.filter((job) => job.provider === "PLAYWRIGHT").length
    );
    if (
      method === "GREENHOUSE" ||
      method === "LEVER" ||
      method === "ASHBY" ||
      method === "SMARTRECRUITERS" ||
      method === "WORKABLE" ||
      method === "RECRUITER"
    ) {
      addMetric(metrics, "atsDetectionCount", 1);
    }

    for (const job of collected.jobs) {
      const result = await upsertCollectedJobPosting(job, { now });
      if (result.outcome === "inserted") insertedCount += 1;
      if (result.outcome === "updated") updatedCount += 1;
      if (result.outcome === "unchanged") unchangedCount += 1;
      if (result.outcome === "invalid") {
        invalidCount += 1;
        addMetric(metrics, "validationFailureCount", 1);
        errors.push({
          code: "VALIDATION_FAILED",
          message: result.errors?.join("; ") || "job validation failed",
        });
      } else {
        addMetric(metrics, "mongoUpsertSuccessCount", 1);
        if (job.status === "ACTIVE") {
          validActivePostingCount += 1;
        }
      }
    }

    const seenUrls = collected.jobs
      .map((job) => normalizeUrl(job.normalizedSourceUrl || job.sourceUrl) || job.sourceUrl)
      .filter(Boolean);
    if (discoveredCount > 0) {
      expiredCandidateCount = await markMissingJobsExpired(
        ensured.company,
        seenUrls,
        now
      );
    }

    const hasUsableJobs =
      insertedCount + updatedCount + unchangedCount > 0 && invalidCount < discoveredCount;
    const activePostingCount = hasUsableJobs
      ? await countActiveStoredJobs(ensured.company)
      : validActivePostingCount;
    const nextFailureCount = hasUsableJobs ? 0 : asNumber(company.consecutiveFailureCount) + 1;
    const nextStatus = activePostingCount > 0
      ? "COLLECTION_SUCCESS"
      : hasUsableJobs
        ? "NO_ACTIVE_POSTING"
        : classifyCollectionFailure(errors);

    const companyUpdateSet: Record<string, unknown> = {
      active: activePostingCount > 0,
      discoveryStatus: nextStatus,
      lastCheckedAt: now,
      lastCollectionAt: now,
      consecutiveFailureCount: hasUsableJobs
        ? 0
        : nextFailureCount,
      lastErrorCode: hasUsableJobs ? "" : errors.at(-1)?.code ?? "HTML_PARSE_FAILED",
      lastErrorMessage: hasUsableJobs
        ? ""
        : errors.at(-1)?.message ?? "No valid job postings were collected",
      nextRetryAt: hasUsableJobs ? null : getNextRetryAt(nextFailureCount),
      successfulCollector: hasUsableJobs ? method ?? "" : "",
      activePostingCount,
    };

    if (hasUsableJobs) {
      companyUpdateSet.lastSuccessfulSyncAt = now;
      companyUpdateSet.lastSuccessfulAt = now;
    }

    await JobCompany.collection.updateOne(
      { _id: company._id },
      {
        $set: companyUpdateSet,
      }
    );

    const status =
      hasUsableJobs && errors.length === 0
        ? "SUCCESS"
        : hasUsableJobs
          ? "PARTIAL_SUCCESS"
          : "FAILED";

    return {
      companyId: String(company._id),
      companyName,
      domain,
      status,
      method,
      discoveredCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      invalidCount,
      expiredCandidateCount,
      metrics,
      errors,
      durationMs: Date.now() - startedAt,
    };
  } catch (error) {
    errors.push(toCollectionError(error, "NETWORK_ERROR"));
    const nextFailureCount = asNumber(company.consecutiveFailureCount) + 1;

    await JobCompany.collection.updateOne(
      { _id: company._id },
      {
        $set: {
          active: false,
          discoveryStatus: classifyCollectionFailure(errors),
          lastCheckedAt: now,
          lastCollectionAt: now,
          lastErrorCode: errors.at(-1)?.code ?? "NETWORK_ERROR",
          lastErrorMessage: errors.at(-1)?.message ?? "company job sync failed",
          nextRetryAt: getNextRetryAt(nextFailureCount),
          activePostingCount: 0,
        },
        $inc: { consecutiveFailureCount: 1 },
      }
    );

    return {
      companyId: String(company._id),
      companyName,
      domain,
      status: "FAILED",
      method,
      discoveredCount,
      insertedCount,
      updatedCount,
      unchangedCount,
      invalidCount,
      expiredCandidateCount,
      metrics,
      errors,
      durationMs: Date.now() - startedAt,
    };
  }
}
