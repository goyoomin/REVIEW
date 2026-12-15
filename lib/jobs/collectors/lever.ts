import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { parseJobDate } from "@/lib/jobs/normalization/date";
import { normalizeStringArray, stripHtml } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";
import { safeFetchText } from "@/lib/jobs/security/urlSafety";

type LeverList = {
  text?: string;
  content?: string;
};

type LeverPosting = {
  id?: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: {
    commitment?: string;
    department?: string;
    team?: string;
    location?: string;
  };
  description?: string;
  descriptionPlain?: string;
  lists?: LeverList[];
};

function getBaseApiUrl(atsUrl?: string) {
  try {
    const host = new URL(atsUrl || "").hostname.toLowerCase();
    return host === "jobs.eu.lever.co" ? "https://api.eu.lever.co" : "https://api.lever.co";
  } catch {
    return "https://api.lever.co";
  }
}

export const leverCollector: JobCollector = {
  name: "LEVER",
  supports(source: JobSource) {
    return source.atsType === "LEVER" && Boolean(source.atsIdentifier);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const site = source.atsIdentifier?.trim();
    if (!site) return [];

    const apiUrl = `${getBaseApiUrl(source.atsUrl)}/v0/postings/${encodeURIComponent(
      site
    )}?mode=json&limit=100`;
    const response = await safeFetchText(apiUrl, {
      allowedContentTypes: ["application/json", "text/plain"],
      maxBytes: 2 * 1024 * 1024,
    });
    const payload = JSON.parse(response.text) as unknown;
    const postings = Array.isArray(payload) ? (payload as LeverPosting[]) : [];

    return postings
      .map((posting): NormalizedJobPosting | null => {
        const sourceUrl = normalizeUrl(posting.hostedUrl || source.atsUrl || source.careerPageUrl);
        const title = typeof posting.text === "string" ? posting.text.trim() : "";
        if (!sourceUrl || !title) return null;
        const sections = Array.isArray(posting.lists) ? posting.lists : [];
        const responsibilities = sections
          .filter((item) => /responsibil|what you/i.test(item.text ?? ""))
          .flatMap((item) => normalizeStringArray(item.content));
        const requirements = sections
          .filter((item) => /require|qualif|about you/i.test(item.text ?? ""))
          .flatMap((item) => normalizeStringArray(item.content));

        return {
          provider: "LEVER",
          sourceName: "Lever",
          sourceUrl,
          externalId: posting.id ?? "",
          companyName: source.companyName,
          companyDomain: source.companyDomain,
          title,
          jobCategory: posting.categories?.team || posting.categories?.department || "",
          employmentType: posting.categories?.commitment || "",
          experienceLevel: "",
          recruitmentType: "",
          location: posting.categories?.location || "",
          responsibilities,
          requirements,
          preferredQualifications: [],
          skills: [],
          descriptionText: stripHtml(posting.descriptionPlain || posting.description),
          postedAt: posting.createdAt ? parseJobDate(new Date(posting.createdAt)) : undefined,
          deadline: undefined,
          status: "ACTIVE",
          applicationUrl: normalizeUrl(posting.applyUrl),
        };
      })
      .filter((job): job is NormalizedJobPosting => job !== null);
  },
};
