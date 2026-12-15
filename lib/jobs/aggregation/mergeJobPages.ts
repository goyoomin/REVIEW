import type { JobPosting, JobsApiResponse } from "@/app/jobs/_lib/job-types";

function toDateTime(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  if (!value.trim()) return fallback;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
    ? `${value.trim()}T00:00:00`
    : value.trim();
  const time = new Date(normalized).getTime();
  return Number.isFinite(time) ? time : fallback;
}

export function compareUnifiedJobs(left: JobPosting, right: JobPosting) {
  const recentDate =
    toDateTime(right.sortDate || right.startDate, 0) -
    toDateTime(left.sortDate || left.startDate, 0);
  if (recentDate !== 0) return recentDate;

  const organization = left.organization.localeCompare(right.organization, "ko");
  if (organization !== 0) return organization;
  const title = left.title.localeCompare(right.title, "ko");
  if (title !== 0) return title;
  const provider = left.provider.localeCompare(right.provider);
  if (provider !== 0) return provider;
  return left.id.localeCompare(right.id);
}

export function mergeJobSourcePrefixes(
  responses: JobsApiResponse[],
  page: number,
  pageSize: number
) {
  const unique = new Map<string, JobPosting>();
  for (const response of responses) {
    for (const job of response.jobs) {
      const key = `${job.provider}:${job.id}`;
      if (!unique.has(key)) unique.set(key, job);
    }
  }

  const sorted = Array.from(unique.values()).sort(compareUnifiedJobs);
  const start = (page - 1) * pageSize;
  const totalsBySource = new Map<string, number>();
  for (const response of responses) {
    const key = response.source || response.provider;
    totalsBySource.set(
      key,
      Math.max(totalsBySource.get(key) ?? 0, response.totalCount)
    );
  }

  return {
    jobs: sorted.slice(start, start + pageSize),
    totalCount: Array.from(totalsBySource.values()).reduce(
      (sum, total) => sum + total,
      0
    ),
  };
}
