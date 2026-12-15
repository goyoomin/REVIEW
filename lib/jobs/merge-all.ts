import type { JobPosting } from "@/app/jobs/_lib/job-types";

function timestamp(job: JobPosting) {
  const value = job.endDate || job.startDate;
  const parsed = value ? new Date(value).getTime() : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

export function mergeAllSourceJobs(groups: Array<JobPosting[]>) {
  const unique = new Map<string, JobPosting>();
  for (const job of groups.flat()) {
    const key = [job.organization, job.title, job.applicationUrl || job.detailUrl || ""]
      .map((value) => value.trim().toLowerCase())
      .join("|");
    if (!unique.has(key)) unique.set(key, job);
  }
  return [...unique.values()].sort((left, right) => timestamp(right) - timestamp(left));
}

export function paginateMergedJobs<T>(jobs: T[], page: number, pageSize: number) {
  const totalCount = jobs.length;
  const totalPages = Math.ceil(totalCount / pageSize);
  const currentPage = Math.min(Math.max(page, 1), Math.max(totalPages, 1));
  const offset = (currentPage - 1) * pageSize;
  return { jobs: jobs.slice(offset, offset + pageSize), totalCount, totalPages, page: currentPage };
}
