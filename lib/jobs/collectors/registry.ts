import type { CollectionError, JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { ashbyCollector } from "@/lib/jobs/collectors/ashby";
import { greenhouseCollector } from "@/lib/jobs/collectors/greenhouse";
import { htmlCollector } from "@/lib/jobs/collectors/html";
import { jsonLdCollector } from "@/lib/jobs/collectors/jsonLd";
import { leverCollector } from "@/lib/jobs/collectors/lever";
import { playwrightCollector } from "@/lib/jobs/collectors/playwright";
import { recruiterCollector } from "@/lib/jobs/collectors/recruiter";
import { smartRecruitersCollector } from "@/lib/jobs/collectors/smartRecruiters";
import { workableCollector } from "@/lib/jobs/collectors/workable";
import { JobCollectionError } from "@/lib/jobs/security/urlSafety";

export const ATS_COLLECTORS: JobCollector[] = [
  greenhouseCollector,
  leverCollector,
  ashbyCollector,
  smartRecruitersCollector,
  workableCollector,
  recruiterCollector,
];

export const FALLBACK_COLLECTORS: JobCollector[] = [
  jsonLdCollector,
  htmlCollector,
  playwrightCollector,
];

export function getCollectorsForSource(source: JobSource) {
  const fallbackCollectors =
    process.env.JOB_SYNC_DISABLE_PLAYWRIGHT === "true"
      ? FALLBACK_COLLECTORS.filter((collector) => collector.name !== "PLAYWRIGHT")
      : FALLBACK_COLLECTORS;

  return [...ATS_COLLECTORS.filter((collector) => collector.supports(source)), ...fallbackCollectors];
}

export async function collectFromSource(source: JobSource) {
  const errors: CollectionError[] = [];

  for (const collector of getCollectorsForSource(source)) {
    if (!collector.supports(source)) continue;

    try {
      const jobs = await collector.collect(source);
      if (jobs.length > 0) {
        return {
          jobs,
          method: collector.name,
          errors,
        };
      }
    } catch (error) {
      errors.push({
        code: error instanceof JobCollectionError ? error.code : "NETWORK_ERROR",
        message: error instanceof Error ? error.message : "collection failed",
        url: error instanceof JobCollectionError ? error.url : undefined,
        statusCode: error instanceof JobCollectionError ? error.statusCode : undefined,
      });
    }
  }

  return {
    jobs: [] as NormalizedJobPosting[],
    errors,
  };
}
