import connectDB from "@/lib/mongodb";
import { COMPANY_JOB_SYNC_CONFIG } from "@/lib/config/jobs";
import { discoverCompaniesFromOpenDart } from "@/lib/jobs/discovery/companyDiscovery";
import { expireCompanyJobs } from "@/lib/jobs/persistence/expireJobs";
import { syncCompanyJobs } from "@/lib/jobs/sync/syncCompanyJobs";
import type {
  CollectionError,
  CollectionStatus,
  CompanyCollectionResult,
  JobDiscoveryMetrics,
  JobCollectionSummary,
} from "@/lib/jobs/types";
import JobCollectionRun from "@/models/JobCollectionRun";
import JobCompany from "@/models/JobCompany";
import CollectedJobPosting from "@/models/CollectedJobPosting";

function getPositiveIntegerEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function getOptionalPositiveIntegerEnv(...names: string[]) {
  for (const name of names) {
    const value = Number(process.env[name]);
    if (Number.isFinite(value) && value > 0) return Math.floor(value);
  }
  return undefined;
}

function resolveSummaryStatus(results: CompanyCollectionResult[]): CollectionStatus {
  if (results.length === 0) return "FAILED";
  if (results.every((item) => item.status === "SUCCESS")) return "SUCCESS";
  if (results.some((item) => item.status !== "FAILED")) return "PARTIAL_SUCCESS";
  return "FAILED";
}

function resolveTargetAwareSummaryStatus(
  results: CompanyCollectionResult[],
  activeCompanyCount: number,
  targetActiveCompanyCount?: number
): CollectionStatus {
  const status = resolveSummaryStatus(results);
  if (!targetActiveCompanyCount) return status;
  if (activeCompanyCount >= targetActiveCompanyCount) {
    return status === "FAILED" && results.length === 0 ? "SUCCESS" : status;
  }
  return status === "FAILED" ? "FAILED" : "PARTIAL_SUCCESS";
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

async function loadCompanies(limit: number) {
  const now = new Date();
  const onlyActive = process.env.JOB_SYNC_ONLY_ACTIVE === "true";
  const isExpansionRun = Boolean(
    !onlyActive &&
      getOptionalPositiveIntegerEnv(
        "JOB_SYNC_TARGET_ACTIVE_COMPANIES",
        "JOB_SYNC_MAX_SUCCESS_COMPANIES"
      )
  );
  const shouldSkipPlaywrightSuccess =
    process.env.JOB_SYNC_DISABLE_PLAYWRIGHT === "true" &&
    process.env.JOB_SYNC_INCLUDE_PLAYWRIGHT_SUCCESS !== "true";

  return JobCompany.collection
    .find({
      ...(onlyActive ? { active: true } : {}),
      ...(shouldSkipPlaywrightSuccess
        ? { $nor: [{ active: true, successfulCollector: "PLAYWRIGHT" }] }
        : {}),
      discoveryStatus: {
        $nin: [
          "DISABLED",
          "TERMS_REVIEW_REQUIRED",
          "ROBOTS_BLOCKED",
          "LOGIN_REQUIRED",
          "CAPTCHA_REQUIRED",
        ],
      },
      $or: [
        { nextRetryAt: null },
        { nextRetryAt: { $exists: false } },
        { nextRetryAt: { $lte: now } },
        { active: true },
      ],
      ...(onlyActive
        ? {}
        : {
            $and: [
              {
                $or: [
                  { active: true },
                  {
                    discoveryStatus: {
                      $in: [
                        "PENDING",
                        "DISCOVERED",
                        "CAREER_PAGE_FOUND",
                        "NO_ACTIVE_POSTING",
                        "TEMPORARY_FAILURE",
                        "DNS_ERROR",
                        "HOMEPAGE_FETCH_FAILED",
                        "TIMEOUT",
                        "REDIRECT_LIMIT",
                        "FAILED",
                        "UNSUPPORTED",
                        "UNSUPPORTED_SITE",
                        "UNSUPPORTED_PLATFORM",
                      ],
                    },
                  },
                  { officialHomepageUrl: { $type: "string", $gt: "" } },
                ],
              },
            ],
          }),
    })
    .sort({
      active: isExpansionRun ? 1 : -1,
      activePostingCount: -1,
      priorityScore: -1,
      lastSuccessfulAt: 1,
      lastSuccessfulSyncAt: 1,
      lastCheckedAt: 1,
      _id: 1,
    })
    .limit(limit)
    .toArray();
}

async function countActiveCompanyJobs() {
  const groups = await CollectedJobPosting.collection
    .aggregate([
      { $match: { provider: { $ne: "PUBLIC_DATA_API" }, status: "ACTIVE" } },
      {
        $group: {
          _id: {
            $ifNull: [
              {
                $cond: [
                  { $gt: ["$companyDomain", ""] },
                  "$companyDomain",
                  null,
                ],
              },
              "$companyName",
            ],
          },
          postingCount: { $sum: 1 },
        },
      },
    ])
    .toArray();

  return {
    activeCompanyCount: groups.length,
    activePostingCount: groups.reduce(
      (sum, item) => sum + Number(item.postingCount ?? 0),
      0
    ),
  };
}

export async function syncAllCompanyJobs(options: { limit?: number } = {}) {
  const startedAt = new Date();
  const limit =
    options.limit ??
    getPositiveIntegerEnv("JOB_SYNC_COMPANY_LIMIT", COMPANY_JOB_SYNC_CONFIG.defaultCompanyLimit);
  const targetActiveCompanyCount = getOptionalPositiveIntegerEnv(
    "JOB_SYNC_TARGET_ACTIVE_COMPANIES",
    "JOB_SYNC_MAX_SUCCESS_COMPANIES"
  );
  const errors: CollectionError[] = [];
  let discoveryMetrics: JobDiscoveryMetrics = {};

  await connectDB();

  if (process.env.OPENDART_API_KEY?.trim() && process.env.JOB_SYNC_SKIP_DISCOVERY !== "true") {
    try {
      const discovery = await discoverCompaniesFromOpenDart();
      discoveryMetrics = mergeMetrics(discoveryMetrics, discovery.metrics);
    } catch (error) {
      errors.push({
        code: "NETWORK_ERROR",
        message:
          error instanceof Error
            ? error.message
            : "OpenDART company discovery failed",
      });
    }
  }

  const companies = await loadCompanies(limit);
  if (companies.length === 0 && !process.env.OPENDART_API_KEY?.trim()) {
    errors.push({
      code: "COMPANY_SITE_NOT_FOUND",
      message:
        "No company seed exists and OPENDART_API_KEY is not configured for discovery",
    });
  }

  const results: CompanyCollectionResult[] = [];
  let activeTotals = await countActiveCompanyJobs();
  for (const company of companies) {
    if (
      targetActiveCompanyCount &&
      activeTotals.activeCompanyCount >= targetActiveCompanyCount
    ) {
      break;
    }
    results.push(await syncCompanyJobs(company));
    activeTotals = await countActiveCompanyJobs();
  }

  const expired = await expireCompanyJobs();
  const finishedAt = new Date();
  activeTotals = await countActiveCompanyJobs();
  const status = resolveTargetAwareSummaryStatus(
    results,
    activeTotals.activeCompanyCount,
    targetActiveCompanyCount
  );
  const metrics = mergeMetrics(
    discoveryMetrics,
    ...results.map((item) => item.metrics)
  );
  const summary: JobCollectionSummary = {
    startedAt,
    finishedAt,
    targetActiveCompanyCount,
    selectedCompanyCount: companies.length,
    skippedAfterTargetCount: Math.max(0, companies.length - results.length),
    activeCompanyCount: activeTotals.activeCompanyCount,
    activePostingCount: activeTotals.activePostingCount,
    companyCount: results.length,
    successCount: results.filter((item) => item.status === "SUCCESS").length,
    partialSuccessCount: results.filter((item) => item.status === "PARTIAL_SUCCESS").length,
    failedCount: results.filter((item) => item.status === "FAILED").length,
    discoveredCount: results.reduce((sum, item) => sum + item.discoveredCount, 0),
    insertedCount: results.reduce((sum, item) => sum + item.insertedCount, 0),
    updatedCount: results.reduce((sum, item) => sum + item.updatedCount, 0),
    unchangedCount: results.reduce((sum, item) => sum + item.unchangedCount, 0),
    invalidCount: results.reduce((sum, item) => sum + item.invalidCount, 0),
    expiredCandidateCount:
      expired.expiredCount +
      results.reduce((sum, item) => sum + item.expiredCandidateCount, 0),
    metrics,
    errors: [
      ...errors,
      ...results.flatMap((item) => item.errors),
    ],
    results,
  };

  await JobCollectionRun.collection.insertOne({
    status,
    ...summary,
  });

  return {
    status,
    ...summary,
  };
}
