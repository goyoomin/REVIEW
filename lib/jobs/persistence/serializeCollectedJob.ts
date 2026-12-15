import type { WithId } from "mongodb";

import type { JobPosting } from "@/app/jobs/_lib/job-types";

type CollectedJobDocument = WithId<{
  provider?: unknown;
  sourceName?: unknown;
  sourceUrl?: unknown;
  externalId?: unknown;
  companyName?: unknown;
  companyDomain?: unknown;
  title?: unknown;
  jobCategory?: unknown;
  employmentType?: unknown;
  experienceLevel?: unknown;
  recruitmentType?: unknown;
  location?: unknown;
  responsibilities?: unknown;
  requirements?: unknown;
  preferredQualifications?: unknown;
  skills?: unknown;
  descriptionText?: unknown;
  postedAt?: unknown;
  deadline?: unknown;
  status?: unknown;
  applicationUrl?: unknown;
  remoteType?: unknown;
  salaryText?: unknown;
  firstCollectedAt?: unknown;
  lastSeenAt?: unknown;
  rawSourceUpdatedAt?: unknown;
}>;

function asString(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function asSortDate(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return asString(value);
}

function asStringArray(value: unknown) {
  return Array.isArray(value)
    ? value.map((item) => asString(item)).filter(Boolean)
    : [];
}

function normalizeStatus(value: unknown, deadline: string) {
  const status = asString(value);
  if (status === "ACTIVE") return "진행중";
  if (status === "EXPIRED") return "마감";

  if (deadline) {
    const end = new Date(`${deadline}T23:59:59`);
    if (!Number.isNaN(end.getTime())) {
      return end.getTime() >= Date.now() ? "진행중" : "마감";
    }
  }

  return "확인필요";
}

export function serializeCollectedJobPosting(
  doc: CollectedJobDocument
): JobPosting {
  const deadline = asString(doc.deadline);
  const firstCollectedAt = asString(doc.firstCollectedAt);
  const postedAt = asString(doc.postedAt);
  const sortDate =
    asSortDate(doc.rawSourceUpdatedAt) ||
    asSortDate(doc.postedAt) ||
    asSortDate(doc.firstCollectedAt) ||
    asSortDate(doc.lastSeenAt);
  const detailUrl = asString(doc.applicationUrl) || asString(doc.sourceUrl) || undefined;
  const provider = asString(doc.provider);

  return {
    id: String(doc._id),
    provider: "company",
    source: "company",
    sourceType: provider,
    sourceName: asString(doc.sourceName) || provider,
    externalId: asString(doc.externalId),
    companyDomain: asString(doc.companyDomain),
    status: normalizeStatus(doc.status, deadline),
    organization: asString(doc.companyName) || "-",
    title: asString(doc.title) || "제목 없음",
    category: asString(doc.jobCategory) || "-",
    employmentType: asString(doc.employmentType) || "-",
    recruitmentType: asString(doc.recruitmentType) || asString(doc.experienceLevel) || "-",
    headcount: "-",
    location: asString(doc.location) || "-",
    startDate: postedAt || firstCollectedAt,
    endDate: deadline,
    sortDate,
    detailUrl,
    applicationUrl: detailUrl,
    experienceLevel: asString(doc.experienceLevel),
    remoteType: asString(doc.remoteType),
    salaryText: asString(doc.salaryText),
    descriptionText: asString(doc.descriptionText),
    responsibilities: asStringArray(doc.responsibilities),
    requirements: asStringArray(doc.requirements),
    preferredQualifications: asStringArray(doc.preferredQualifications),
    skills: asStringArray(doc.skills),
  };
}
