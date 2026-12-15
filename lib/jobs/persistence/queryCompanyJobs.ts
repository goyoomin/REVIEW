import type { Document, Filter, WithId } from "mongodb";

import connectDB from "@/lib/mongodb";
import { serializeCollectedJobPosting } from "@/lib/jobs/persistence/serializeCollectedJob";
import type { JobPosting } from "@/app/jobs/_lib/job-types";
import CollectedJobPosting from "@/models/CollectedJobPosting";

type CompanyJobQueryOptions = {
  page: number;
  pageSize: number;
  filters?: {
    keyword?: string;
    organization?: string;
    title?: string;
    location?: string;
    category?: string;
    employmentType?: string;
    experienceLevel?: string;
    status?: string;
  };
};

type CompanyJobDocument = WithId<Document> & {
  status?: string;
  companyName?: string;
  companyDomain?: string;
  title?: string;
  location?: string;
  jobCategory?: string;
  employmentType?: string;
  experienceLevel?: string;
  recruitmentType?: string;
  descriptionText?: string;
  skills?: string[];
  provider?: string;
  deadline?: Date | null;
  lastSeenAt?: Date | null;
  postedAt?: Date | null;
  rawSourceUpdatedAt?: Date | null;
  firstCollectedAt?: Date | null;
};

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function addTextFilter(
  query: Filter<CompanyJobDocument>,
  field: keyof CompanyJobDocument,
  value?: string
) {
  const trimmed = value?.trim();
  if (!trimmed) return;
  query[field] = { $regex: escapeRegex(trimmed), $options: "i" } as never;
}

export function buildCompanyJobQuery(options: CompanyJobQueryOptions) {
  const query: Filter<CompanyJobDocument> = {
    provider: { $ne: "PUBLIC_DATA_API" },
  };
  const filters = options.filters ?? {};

  const keyword = filters.keyword?.trim();
  if (keyword) {
    const pattern = { $regex: escapeRegex(keyword), $options: "i" };
    query.$or = [
      { companyName: pattern },
      { title: pattern },
      { location: pattern },
      { jobCategory: pattern },
      { employmentType: pattern },
      { experienceLevel: pattern },
      { recruitmentType: pattern },
      { descriptionText: pattern },
      { skills: pattern },
    ] as never;
  }

  addTextFilter(query, "companyName", filters.organization);
  addTextFilter(query, "title", filters.title);
  addTextFilter(query, "location", filters.location);
  addTextFilter(query, "jobCategory", filters.category);
  addTextFilter(query, "employmentType", filters.employmentType);
  addTextFilter(query, "experienceLevel", filters.experienceLevel);

  const rawStatus = filters.status?.trim();
  const status =
    rawStatus === "진행중"
      ? "ACTIVE"
      : rawStatus === "확인필요"
        ? "UNKNOWN"
        : rawStatus === "마감"
          ? "EXPIRED"
          : rawStatus?.toUpperCase();
  if (status === "ACTIVE" || status === "EXPIRED" || status === "UNKNOWN") {
    query.status = status;
  } else {
    query.status = "ACTIVE";
  }

  return query;
}

export async function fetchCompanyJobs(
  options: CompanyJobQueryOptions
): Promise<{
  jobs: JobPosting[];
  provider: "company";
  source: "company";
  totalCount: number;
  page: number;
  pageSize: number;
}> {
  await connectDB();

  const page = Math.max(1, Math.floor(options.page));
  const pageSize = Math.max(1, Math.floor(options.pageSize));
  const query = buildCompanyJobQuery({ ...options, page, pageSize });
  const skip = (page - 1) * pageSize;

  const totalCount = await CollectedJobPosting.collection.countDocuments(query);
  const docs = await CollectedJobPosting.collection
    .aggregate<CompanyJobDocument>([
      { $match: query },
      {
        $addFields: {
          unifiedSortDate: {
            $ifNull: [
              "$rawSourceUpdatedAt",
              {
                $ifNull: [
                  "$postedAt",
                  { $ifNull: ["$firstCollectedAt", "$lastSeenAt"] },
                ],
              },
            ],
          },
        },
      },
      {
        $sort: {
          unifiedSortDate: -1,
          companyName: 1,
          title: 1,
          provider: 1,
          _id: 1,
        },
      },
      { $skip: skip },
      { $limit: pageSize },
      { $unset: "unifiedSortDate" },
    ])
    .toArray();

  return {
    jobs: docs.map((doc) => serializeCollectedJobPosting(doc)),
    provider: "company",
    source: "company",
    totalCount,
    page,
    pageSize,
  };
}
