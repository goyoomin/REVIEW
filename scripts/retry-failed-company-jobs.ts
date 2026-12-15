import { loadEnvConfig } from "@next/env";
import mongoose from "mongoose";
import type { ObjectId } from "mongodb";

loadEnvConfig(process.cwd());

type JobCompanyModel = typeof import("@/models/JobCompany").default;
type JobCollectionRunModel = typeof import("@/models/JobCollectionRun").default;
type SyncCompanyJobs = typeof import("@/lib/jobs/sync/syncCompanyJobs").syncCompanyJobs;

type RetryableCompany = {
  _id: ObjectId;
  companyName?: string;
  normalizedDomain?: string;
  officialHomepageUrl?: string;
  careerPageUrl?: string;
  atsType?: string;
  active?: boolean;
  discoveryStatus?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  activePostingCount?: number;
};

const PROTECTED_STATUSES = new Set([
  "ROBOTS_BLOCKED",
  "TERMS_REVIEW_REQUIRED",
  "LOGIN_REQUIRED",
  "CAPTCHA_REQUIRED",
  "DISABLED",
]);

const TARGET_NAME_PATTERNS = [
  "삼양홀딩스",
  "유한양행",
  "CJ대한통운",
  "씨제이대한통운",
  "두산",
  "기아",
  "노루홀딩스",
  "롯데손해보험",
  "동서정보기술",
  "리더컴",
  "삼성물산",
];

function getPositiveIntegerEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTargetNameQuery() {
  return TARGET_NAME_PATTERNS.map((name) => ({
    companyName: { $regex: escapeRegex(name), $options: "i" },
  }));
}

function isTargetCompany(company: RetryableCompany) {
  const name = company.companyName ?? "";
  return TARGET_NAME_PATTERNS.some((target) => name.includes(target));
}

function getCompanyId(company: RetryableCompany) {
  return String(company._id);
}

function getPastFailure(company: RetryableCompany) {
  return {
    discoveryStatus: company.discoveryStatus ?? "",
    lastErrorCode: company.lastErrorCode ?? "",
    lastErrorMessage: company.lastErrorMessage ?? "",
    careerPageUrl: company.careerPageUrl ?? "",
    activePostingCount: company.activePostingCount ?? 0,
  };
}

async function loadRetryCompanies(JobCompany: JobCompanyModel) {
  const targetQuery = buildTargetNameQuery();
  const now = new Date();
  const retryWindowQuery =
    process.env.JOB_FAILED_RETRY_IGNORE_NEXT_RETRY === "true"
      ? {}
      : {
          $or: [
            { nextRetryAt: null },
            { nextRetryAt: { $exists: false } },
            { nextRetryAt: { $lte: now } },
          ],
        };
  const failureQuery = {
    active: { $ne: true },
    $and: [
      retryWindowQuery,
      {
        $or: [
          { lastErrorCode: { $type: "string", $ne: "" } },
          {
            discoveryStatus: {
              $in: [
                "FAILED",
                "TEMPORARY_FAILURE",
                "DNS_ERROR",
                "HOMEPAGE_FETCH_FAILED",
                "TIMEOUT",
                "REDIRECT_LIMIT",
                "CAREER_PAGE_NOT_FOUND",
                "NO_ACTIVE_POSTING",
                "UNSUPPORTED_SITE",
                "UNSUPPORTED_PLATFORM",
              ],
            },
          },
        ],
      },
    ],
  };
  const query =
    process.env.JOB_FAILED_RETRY_TARGETS_ONLY === "true"
      ? {
          $and: [
            { $or: targetQuery },
            {
              $or: [
                { active: { $ne: true } },
                { activePostingCount: 0 },
                { lastErrorCode: { $type: "string", $ne: "" } },
              ],
            },
          ],
        }
      : {
          $or: [failureQuery, ...targetQuery],
        };

  const companies = (await JobCompany.collection
    .find(query)
    .sort({
      activePostingCount: -1,
      priorityScore: -1,
      lastCheckedAt: 1,
      companyName: 1,
    })
    .toArray()) as RetryableCompany[];

  companies.sort((a, b) => Number(isTargetCompany(b)) - Number(isTargetCompany(a)));

  const limit = Number(process.env.JOB_FAILED_RETRY_LIMIT);
  return Number.isFinite(limit) && limit > 0 ? companies.slice(0, Math.floor(limit)) : companies;
}

async function main() {
  const [{ default: connectDB }, { syncCompanyJobs }, { default: JobCollectionRun }, { default: JobCompany }] =
    await Promise.all([
      import("@/lib/mongodb"),
      import("@/lib/jobs/sync/syncCompanyJobs"),
      import("@/models/JobCollectionRun"),
      import("@/models/JobCompany"),
    ] satisfies [
      Promise<{ default: typeof import("@/lib/mongodb").default }>,
      Promise<{ syncCompanyJobs: SyncCompanyJobs }>,
      Promise<{ default: JobCollectionRunModel }>,
      Promise<{ default: JobCompanyModel }>,
    ]);

  await connectDB();

  process.env.JOB_SYNC_REDISCOVER_FAILED = process.env.JOB_SYNC_REDISCOVER_FAILED ?? "true";

  const startedAt = new Date();
  const companies = await loadRetryCompanies(JobCompany);
  const previousById = new Map(companies.map((company) => [getCompanyId(company), getPastFailure(company)]));
  const protectedCompanies = companies.filter((company) =>
    PROTECTED_STATUSES.has(company.discoveryStatus ?? "")
  );
  const retryableCompanies = companies.filter(
    (company) => !PROTECTED_STATUSES.has(company.discoveryStatus ?? "")
  );
  const concurrency = Math.max(1, Math.min(getPositiveIntegerEnv("JOB_FAILED_RETRY_CONCURRENCY", 2), 4));
  const results: Array<{
    companyId: string;
    companyName: string;
    domain: string;
    pastFailure: ReturnType<typeof getPastFailure>;
    newCareerPageUrl: string;
    method: string;
    activePostingCount: number;
    mongoSavedCount: number;
    convertedToSuccess: boolean;
    finalStatus: string;
    finalErrorCode: string;
    finalErrorMessage: string;
  }> = [];

  let index = 0;
  async function worker() {
    while (index < retryableCompanies.length) {
      const company = retryableCompanies[index];
      index += 1;
      const companyId = getCompanyId(company);
      const pastFailure = previousById.get(companyId) ?? getPastFailure(company);
      const result = await syncCompanyJobs(company);
      const updated = (await JobCompany.collection.findOne({ _id: company._id })) as
        | RetryableCompany
        | null;
      const activePostingCount = updated?.activePostingCount ?? 0;
      const item = {
        companyId,
        companyName: company.companyName ?? result.companyName,
        domain: company.normalizedDomain ?? result.domain ?? "",
        pastFailure,
        newCareerPageUrl: updated?.careerPageUrl ?? "",
        method: result.method ?? updated?.atsType ?? "",
        activePostingCount,
        mongoSavedCount: result.insertedCount + result.updatedCount + result.unchangedCount,
        convertedToSuccess: pastFailure.activePostingCount === 0 && activePostingCount > 0,
        finalStatus: updated?.discoveryStatus ?? result.status,
        finalErrorCode: updated?.lastErrorCode ?? "",
        finalErrorMessage: updated?.lastErrorMessage ?? "",
      };
      results.push(item);
      console.error(
        JSON.stringify({
          progress: results.length,
          total: retryableCompanies.length,
          companyName: item.companyName,
          finalStatus: item.finalStatus,
          activePostingCount: item.activePostingCount,
          method: item.method,
        })
      );
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const finishedAt = new Date();
  const convertedCount = results.filter((item) => item.convertedToSuccess).length;
  const summary = {
    status:
      results.length > 0 && results.some((item) => item.activePostingCount > 0)
        ? "PARTIAL_SUCCESS"
        : "FAILED",
    startedAt,
    finishedAt,
    previousFailedCompanyCount: companies.length,
    reprocessedCompanyCount: retryableCompanies.length,
    skippedProtectedCompanyCount: protectedCompanies.length,
    convertedToSuccessCount: convertedCount,
    noActivePostingCount: results.filter((item) => item.finalStatus === "NO_ACTIVE_POSTING").length,
    unsupportedPlatformCount: results.filter((item) =>
      ["UNSUPPORTED_SITE", "UNSUPPORTED_PLATFORM"].includes(item.finalStatus)
    ).length,
    blockedByPolicyCount:
      protectedCompanies.length +
      results.filter((item) =>
        ["ROBOTS_BLOCKED", "TERMS_REVIEW_REQUIRED", "LOGIN_REQUIRED", "CAPTCHA_REQUIRED"].includes(
          item.finalStatus
        )
      ).length,
    temporaryFailureCount: results.filter((item) =>
      ["TEMPORARY_FAILURE", "DNS_ERROR", "HOMEPAGE_FETCH_FAILED", "TIMEOUT", "REDIRECT_LIMIT"].includes(
        item.finalStatus
      )
    ).length,
    results: results.sort((a, b) => a.companyName.localeCompare(b.companyName)),
    skippedProtectedCompanies: protectedCompanies.map((company) => ({
      companyId: getCompanyId(company),
      companyName: company.companyName ?? "",
      domain: company.normalizedDomain ?? "",
      pastFailure: getPastFailure(company),
    })),
  };

  await JobCollectionRun.collection.insertOne({
    status: summary.status,
    startedAt,
    finishedAt,
    companyCount: summary.reprocessedCompanyCount,
    successCount: results.filter((item) => item.activePostingCount > 0).length,
    partialSuccessCount: 0,
    failedCount: results.filter((item) => item.activePostingCount === 0).length,
    discoveredCount: results.reduce((sum, item) => sum + item.activePostingCount, 0),
    insertedCount: 0,
    updatedCount: 0,
    unchangedCount: 0,
    invalidCount: 0,
    expiredCandidateCount: 0,
    metrics: {},
    errors: [],
    results,
  });

  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((error) => {
    console.error(
      JSON.stringify(
        {
          status: "FAILED",
          error: error instanceof Error ? error.message : "failed-company retry sync failed",
        },
        null,
        2
      )
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => undefined);
  });
