import type { Filter } from "mongodb";

import connectDB from "@/lib/mongodb";
import { validateJobPosting } from "@/lib/jobs/normalization/validateJob";
import type {
  JobUpsertResult,
  NormalizedJobPosting,
  ValidatedJobPosting,
} from "@/lib/jobs/types";
import CollectedJobPosting from "@/models/CollectedJobPosting";

type StoredJobShape = {
  _id?: unknown;
  provider?: unknown;
  externalId?: unknown;
  normalizedSourceUrl?: unknown;
  contentHash?: unknown;
};

export function buildJobDuplicateQuery(
  job: Pick<ValidatedJobPosting, "provider" | "externalId" | "normalizedSourceUrl">
): Filter<StoredJobShape> {
  const clauses: Filter<StoredJobShape>[] = [
    { normalizedSourceUrl: job.normalizedSourceUrl },
  ];

  if (job.externalId) {
    clauses.unshift({ provider: job.provider, externalId: job.externalId });
  }

  return clauses.length === 1 ? clauses[0] : { $or: clauses };
}

function buildPersistedJobFields(job: ValidatedJobPosting, now: Date) {
  return {
    provider: job.provider,
    sourceName: job.sourceName,
    sourceUrl: job.sourceUrl,
    normalizedSourceUrl: job.normalizedSourceUrl,
    externalId: job.externalId ?? "",
    companyName: job.companyName,
    companyDomain: job.companyDomain ?? "",
    title: job.title,
    jobCategory: job.jobCategory ?? "",
    employmentType: job.employmentType ?? "",
    experienceLevel: job.experienceLevel ?? "",
    recruitmentType: job.recruitmentType ?? "",
    location: job.location ?? "",
    responsibilities: job.responsibilities,
    requirements: job.requirements,
    preferredQualifications: job.preferredQualifications,
    skills: job.skills,
    descriptionText: job.descriptionText ?? "",
    postedAt: job.postedAt ?? null,
    deadline: job.deadline ?? null,
    status: job.status,
    contentHash: job.contentHash,
    applicationUrl: job.applicationUrl ?? "",
    remoteType: job.remoteType ?? "",
    salaryText: job.salaryText ?? "",
    rawSourceUpdatedAt: job.rawSourceUpdatedAt ?? null,
    locale: job.locale ?? "",
    country: job.country ?? "",
    lastCollectedAt: now,
    lastSeenAt: now,
    lastCheckedAt: now,
    consecutiveFailureCount: 0,
    collectionErrorCode: "",
    collectionErrorMessage: "",
  };
}

export async function upsertCollectedJobPosting(
  value: NormalizedJobPosting,
  options: { now?: Date } = {}
): Promise<JobUpsertResult> {
  const validation = validateJobPosting(value);
  if (!validation.ok) {
    return { outcome: "invalid", errors: validation.errors };
  }

  await connectDB();

  const now = options.now ?? new Date();
  const job = validation.job;
  const query = buildJobDuplicateQuery(job);
  const fields = buildPersistedJobFields(job, now);

  const existing = (await CollectedJobPosting.collection.findOne(query, {
    projection: { _id: 1, contentHash: 1 },
  })) as StoredJobShape | null;

  if (!existing?._id) {
    try {
      const result = await CollectedJobPosting.collection.insertOne({
        ...fields,
        firstCollectedAt: now,
      });

      return { outcome: "inserted", id: String(result.insertedId) };
    } catch (error) {
      const duplicateKey =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === 11000;

      if (!duplicateKey) throw error;
    }
  }

  const latest = (await CollectedJobPosting.collection.findOne(query, {
    projection: { _id: 1, contentHash: 1 },
  })) as StoredJobShape | null;

  if (!latest?._id) {
    throw new Error("Failed to resolve job duplicate after insert conflict");
  }

  if (latest.contentHash === job.contentHash) {
    await CollectedJobPosting.collection.updateOne(
      { _id: latest._id },
      {
        $set: {
          status: job.status,
          deadline: job.deadline ?? null,
          lastSeenAt: now,
          lastCheckedAt: now,
          consecutiveFailureCount: 0,
          collectionErrorCode: "",
          collectionErrorMessage: "",
        },
      }
    );

    return { outcome: "unchanged", id: String(latest._id) };
  }

  await CollectedJobPosting.collection.updateOne(
    { _id: latest._id },
    {
      $set: fields,
    }
  );

  return { outcome: "updated", id: String(latest._id) };
}
