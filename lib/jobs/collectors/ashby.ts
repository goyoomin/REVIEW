import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { stripHtml } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";
import { safeFetchText } from "@/lib/jobs/security/urlSafety";

type AshbyJob = {
  id?: string;
  title?: string;
  location?: string;
  department?: string;
  team?: string;
  employmentType?: string;
  isListed?: boolean;
  jobUrl?: string;
  applyUrl?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
};

type AshbyResponse = {
  jobs?: AshbyJob[];
};

export const ashbyCollector: JobCollector = {
  name: "ASHBY",
  supports(source: JobSource) {
    return source.atsType === "ASHBY" && Boolean(source.atsIdentifier);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const boardName = source.atsIdentifier?.trim();
    if (!boardName) return [];

    const apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(
      boardName
    )}?includeCompensation=false`;
    const response = await safeFetchText(apiUrl, {
      allowedContentTypes: ["application/json", "text/plain"],
      maxBytes: 2 * 1024 * 1024,
    });
    const payload = JSON.parse(response.text) as AshbyResponse;
    const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];

    return jobs
      .filter((job) => job.isListed !== false)
      .map((job): NormalizedJobPosting | null => {
        const sourceUrl = normalizeUrl(job.jobUrl || source.atsUrl || source.careerPageUrl);
        const title = typeof job.title === "string" ? job.title.trim() : "";
        if (!sourceUrl || !title) return null;

        return {
          provider: "ASHBY",
          sourceName: "Ashby",
          sourceUrl,
          externalId: job.id ?? "",
          companyName: source.companyName,
          companyDomain: source.companyDomain,
          title,
          jobCategory: job.team || job.department || "",
          employmentType: job.employmentType || "",
          experienceLevel: "",
          recruitmentType: "",
          location: job.location || "",
          responsibilities: [],
          requirements: [],
          preferredQualifications: [],
          skills: [],
          descriptionText: stripHtml(job.descriptionPlain || job.descriptionHtml),
          postedAt: undefined,
          deadline: undefined,
          status: "ACTIVE",
          applicationUrl: normalizeUrl(job.applyUrl),
        };
      })
      .filter((job): job is NormalizedJobPosting => job !== null);
  },
};
