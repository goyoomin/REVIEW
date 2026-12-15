import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { parseJobDate } from "@/lib/jobs/normalization/date";
import { stripHtml } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";
import { safeFetchText } from "@/lib/jobs/security/urlSafety";

type GreenhouseJob = {
  id?: number | string;
  internal_job_id?: number | string | null;
  title?: string;
  updated_at?: string;
  absolute_url?: string;
  content?: string;
  location?: { name?: string };
  departments?: { name?: string }[];
  offices?: { name?: string; location?: string }[];
  metadata?: unknown;
};

type GreenhouseResponse = {
  jobs?: GreenhouseJob[];
};

function getText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export const greenhouseCollector: JobCollector = {
  name: "GREENHOUSE",
  supports(source: JobSource) {
    return source.atsType === "GREENHOUSE" && Boolean(source.atsIdentifier);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const boardToken = source.atsIdentifier?.trim();
    if (!boardToken) return [];

    const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(
      boardToken
    )}/jobs?content=true`;
    const response = await safeFetchText(apiUrl, {
      allowedContentTypes: ["application/json", "text/plain"],
      maxBytes: 2 * 1024 * 1024,
    });
    const payload = JSON.parse(response.text) as GreenhouseResponse;
    const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];

    return jobs
      .map((job): NormalizedJobPosting | null => {
        const sourceUrl = normalizeUrl(job.absolute_url || source.atsUrl || source.careerPageUrl);
        const title = getText(job.title);
        if (!sourceUrl || !title) return null;
        const updatedAt = parseJobDate(job.updated_at);
        const location =
          getText(job.location?.name) ||
          job.offices?.map((office) => getText(office.location || office.name)).filter(Boolean).join(", ") ||
          "";

        return {
          provider: "GREENHOUSE",
          sourceName: "Greenhouse",
          sourceUrl,
          externalId: getText(job.id),
          companyName: source.companyName,
          companyDomain: source.companyDomain,
          title,
          jobCategory: job.departments?.map((item) => getText(item.name)).filter(Boolean).join(", "),
          employmentType: "",
          experienceLevel: "",
          recruitmentType: "",
          location,
          responsibilities: [],
          requirements: [],
          preferredQualifications: [],
          skills: [],
          descriptionText: stripHtml(job.content),
          postedAt: undefined,
          deadline: undefined,
          rawSourceUpdatedAt: updatedAt,
          status: "ACTIVE",
        };
      })
      .filter((job): job is NormalizedJobPosting => job !== null);
  },
};
