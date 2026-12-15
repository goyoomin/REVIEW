import type { JobSourceFilter } from "@/app/jobs/_lib/job-types";

export function resolveJobSourceFilter(value: string | null | undefined): JobSourceFilter {
  const source = value?.trim().toLowerCase();
  if (source === "public" || source === "company") return source;
  return "all";
}
