import { createHash } from "crypto";

import type { NormalizedJobPosting } from "@/lib/jobs/types";
import { serializeDate } from "@/lib/jobs/normalization/date";
import { compactForHash } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";

export function createJobContentHash(job: NormalizedJobPosting) {
  const source = [
    job.companyName,
    job.title,
    job.location,
    job.responsibilities.join("\n"),
    job.requirements.join("\n"),
    job.preferredQualifications.join("\n"),
    job.skills.join(","),
    serializeDate(job.deadline),
    normalizeUrl(job.normalizedSourceUrl || job.sourceUrl),
  ]
    .map(compactForHash)
    .join("\n");

  return createHash("sha256").update(source).digest("hex");
}
