import {
  JOB_POSTING_STATUSES,
  JOB_SOURCE_TYPES,
  type NormalizedJobPosting,
  type ValidatedJobPosting,
} from "@/lib/jobs/types";
import { inferJobStatus, parseJobDate } from "@/lib/jobs/normalization/date";
import { createJobContentHash } from "@/lib/jobs/normalization/hash";
import {
  normalizeStringArray,
  normalizeText,
  stripHtml,
} from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";

const MAX_SHORT_TEXT = 500;
const MAX_DESCRIPTION_TEXT = 12000;

function truncateShort(value: unknown) {
  return normalizeText(value, MAX_SHORT_TEXT);
}

function isAllowedProvider(value: string) {
  return JOB_SOURCE_TYPES.includes(value as (typeof JOB_SOURCE_TYPES)[number]);
}

export function validateJobPosting(
  value: NormalizedJobPosting
):
  | { ok: true; job: ValidatedJobPosting }
  | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const provider = truncateShort(value.provider);
  const sourceName = truncateShort(value.sourceName);
  const companyName = truncateShort(value.companyName);
  const title = truncateShort(value.title);
  const sourceUrl = normalizeUrl(value.sourceUrl);
  const normalizedSourceUrl = normalizeUrl(value.normalizedSourceUrl || value.sourceUrl);
  const postedAt = parseJobDate(value.postedAt);
  const deadline = parseJobDate(value.deadline);
  const status = JOB_POSTING_STATUSES.includes(value.status)
    ? value.status
    : inferJobStatus(deadline);

  if (!provider || !isAllowedProvider(provider)) errors.push("provider is invalid");
  if (!sourceName) errors.push("sourceName is required");
  if (!companyName) errors.push("companyName is required");
  if (!title) errors.push("title is required");
  if (!sourceUrl) errors.push("sourceUrl is invalid");
  if (!normalizedSourceUrl) errors.push("normalizedSourceUrl is invalid");

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const job: NormalizedJobPosting = {
    provider: provider as ValidatedJobPosting["provider"],
    sourceName,
    sourceUrl,
    normalizedSourceUrl,
    externalId: truncateShort(value.externalId),
    companyName,
    companyDomain: truncateShort(value.companyDomain).toLowerCase(),
    title,
    jobCategory: truncateShort(value.jobCategory),
    employmentType: truncateShort(value.employmentType),
    experienceLevel: truncateShort(value.experienceLevel),
    recruitmentType: truncateShort(value.recruitmentType),
    location: truncateShort(value.location),
    responsibilities: normalizeStringArray(value.responsibilities),
    requirements: normalizeStringArray(value.requirements),
    preferredQualifications: normalizeStringArray(value.preferredQualifications),
    skills: normalizeStringArray(value.skills, { maxItems: 40, maxItemLength: 120 }),
    descriptionText: stripHtml(value.descriptionText, MAX_DESCRIPTION_TEXT),
    postedAt,
    deadline,
    status,
    applicationUrl: normalizeUrl(value.applicationUrl),
    remoteType: truncateShort(value.remoteType),
    salaryText: truncateShort(value.salaryText),
    rawSourceUpdatedAt: parseJobDate(value.rawSourceUpdatedAt),
    locale: truncateShort(value.locale),
    country: truncateShort(value.country),
  };

  const contentHash = value.contentHash || createJobContentHash(job);

  return {
    ok: true,
    job: {
      ...job,
      normalizedSourceUrl,
      contentHash,
    },
  };
}
