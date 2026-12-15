export type JobProvider =
  | "unified"
  | "public"
  | "company"
  | "private"
  | "jobkorea"
  | "saramin";

export type JobSourceFilter = "all" | "public" | "company";

export type JobPosting = {
  id: string;
  provider: JobProvider;
  source?: JobSourceFilter;
  sourceType?: string;
  sourceName?: string;
  externalId?: string;
  companyDomain?: string;
  status: string;
  organization: string;
  title: string;
  category: string;
  employmentType: string;
  recruitmentType: string;
  headcount: number | string;
  location: string;
  startDate: string;
  endDate: string;
  sortDate?: string;
  detailUrl?: string;
  applicationUrl?: string;
  experienceLevel?: string;
  remoteType?: string;
  salaryText?: string;
  descriptionText?: string;
  responsibilities?: string[];
  requirements?: string[];
  preferredQualifications?: string[];
  skills?: string[];
};

export type JobFilters = {
  keyword?: string;
  organization: string;
  title: string;
  location: string;
  category: string;
  employmentType: string;
  experienceLevel?: string;
  status?: string;
};

export type JobsApiResponse = {
  jobs: JobPosting[];
  provider: JobProvider;
  source?: JobSourceFilter;
  sources?: JobSourceFilter[];
  totalCount: number;
  page?: number;
  pageSize?: number;
  partialErrors?: string[];
};
