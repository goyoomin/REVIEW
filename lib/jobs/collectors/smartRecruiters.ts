import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { parseJobDate } from "@/lib/jobs/normalization/date";
import { stripHtml } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";
import { safeFetchText } from "@/lib/jobs/security/urlSafety";

type SmartRecruitersPosting = {
  id?: string;
  uuid?: string;
  name?: string;
  title?: string;
  releasedDate?: string;
  postedDate?: string;
  ref?: string;
  applyUrl?: string;
  jobAd?: { sections?: { text?: string }[] };
  location?: { city?: string; region?: string; country?: string; remote?: boolean };
  department?: { label?: string };
  function?: { label?: string };
  typeOfEmployment?: { label?: string };
  experienceLevel?: { label?: string };
};

type SmartRecruitersResponse = {
  content?: SmartRecruitersPosting[];
  limit?: number;
  offset?: number;
  totalFound?: number;
};

function getLocation(value?: SmartRecruitersPosting["location"]) {
  if (!value) return "";
  return [value.city, value.region, value.country].filter(Boolean).join(", ");
}

export const smartRecruitersCollector: JobCollector = {
  name: "SMARTRECRUITERS",
  supports(source: JobSource) {
    return source.atsType === "SMARTRECRUITERS" && Boolean(source.atsIdentifier);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const companyIdentifier = source.atsIdentifier?.trim();
    if (!companyIdentifier) return [];

    const jobs: SmartRecruitersPosting[] = [];
    let offset = 0;
    const limit = 100;

    while (offset < 500) {
      const apiUrl = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(
        companyIdentifier
      )}/postings?limit=${limit}&offset=${offset}`;
      const response = await safeFetchText(apiUrl, {
        allowedContentTypes: ["application/json", "text/plain"],
        maxBytes: 2 * 1024 * 1024,
      });
      const payload = JSON.parse(response.text) as SmartRecruitersResponse;
      const items = Array.isArray(payload.content) ? payload.content : [];
      jobs.push(...items);
      if (items.length < limit || jobs.length >= Number(payload.totalFound ?? 0)) break;
      offset += limit;
    }

    return jobs
      .map((job): NormalizedJobPosting | null => {
        const sourceUrl = normalizeUrl(job.ref || source.atsUrl || source.careerPageUrl);
        const title = typeof (job.name || job.title) === "string" ? String(job.name || job.title).trim() : "";
        if (!sourceUrl || !title) return null;
        const postedAt = parseJobDate(job.releasedDate || job.postedDate);
        const descriptionText = job.jobAd?.sections?.map((item) => stripHtml(item.text)).filter(Boolean).join("\n\n");

        return {
          provider: "SMARTRECRUITERS",
          sourceName: "SmartRecruiters",
          sourceUrl,
          externalId: job.uuid || job.id || "",
          companyName: source.companyName,
          companyDomain: source.companyDomain,
          title,
          jobCategory: job.function?.label || job.department?.label || "",
          employmentType: job.typeOfEmployment?.label || "",
          experienceLevel: job.experienceLevel?.label || "",
          recruitmentType: "",
          location: getLocation(job.location),
          responsibilities: [],
          requirements: [],
          preferredQualifications: [],
          skills: [],
          descriptionText,
          postedAt,
          deadline: undefined,
          status: "ACTIVE",
          applicationUrl: normalizeUrl(job.applyUrl),
          remoteType: job.location?.remote ? "remote" : "",
        };
      })
      .filter((job): job is NormalizedJobPosting => job !== null);
  },
};
