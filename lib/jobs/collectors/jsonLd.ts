import { load } from "cheerio";

import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { parseJobDate, inferJobStatus } from "@/lib/jobs/normalization/date";
import {
  decodeHtmlEntities,
  normalizeStringArray,
  normalizeText,
  splitTextList,
  stripHtml,
} from "@/lib/jobs/normalization/text";
import { getDomainFromUrl, normalizeUrl } from "@/lib/jobs/normalization/url";
import { safeFetchText, JobCollectionError } from "@/lib/jobs/security/urlSafety";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
}

function getString(value: unknown) {
  return normalizeText(value, 1000);
}

function hasJobPostingType(value: unknown) {
  return asArray(value).some(
    (item) => typeof item === "string" && item.trim().toLowerCase() === "jobposting"
  );
}

function flattenJsonLd(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!isRecord(value)) return [];
  const graph = value["@graph"];
  const nested = Array.isArray(graph) ? graph.flatMap(flattenJsonLd) : [];
  return [value, ...nested];
}

function getOrganizationName(value: unknown, fallback: string) {
  if (isRecord(value)) return getString(value.name) || fallback;
  return getString(value) || fallback;
}

function getOrganizationUrl(value: unknown) {
  if (!isRecord(value)) return "";
  return normalizeUrl(value.sameAs) || normalizeUrl(value.url);
}

function getIdentifier(value: unknown) {
  if (isRecord(value)) {
    return getString(value.value) || getString(value.name) || getString(value["@id"]);
  }
  return getString(value);
}

function getLocation(value: unknown) {
  return asArray(value)
    .map((item) => {
      if (!isRecord(item)) return getString(item);
      const address = isRecord(item.address) ? item.address : item;
      return [
        getString(address.addressRegion),
        getString(address.addressLocality),
        getString(address.streetAddress),
      ]
        .filter(Boolean)
        .join(" ");
    })
    .filter(Boolean)
    .join(", ");
}

function getCountry(value: unknown) {
  for (const item of asArray(value)) {
    if (!isRecord(item)) continue;
    const address = isRecord(item.address) ? item.address : item;
    const country = getString(address.addressCountry);
    if (country) return country;
  }

  return "";
}

function getDescriptionParts(value: JsonRecord) {
  const description = stripHtml(value.description);
  const responsibilities = normalizeStringArray(value.responsibilities).length
    ? normalizeStringArray(value.responsibilities)
    : splitTextList(value.responsibilities);
  const requirements = [
    ...normalizeStringArray(value.qualifications),
    ...normalizeStringArray(value.experienceRequirements),
    ...normalizeStringArray(value.educationRequirements),
  ];

  return {
    description,
    responsibilities,
    requirements,
    skills: normalizeStringArray(value.skills, { maxItems: 40, maxItemLength: 120 }),
  };
}

function parseJsonLdScript(text: string) {
  try {
    return JSON.parse(decodeHtmlEntities(text.trim())) as unknown;
  } catch {
    return null;
  }
}

export function extractJsonLdJobPostings(
  html: string,
  source: JobSource,
  pageUrl: string
) {
  const $ = load(html);
  const jobs: NormalizedJobPosting[] = [];

  $('script[type="application/ld+json"]').each((_, element) => {
    const parsed = parseJsonLdScript($(element).contents().text());
    if (!parsed) return;

    for (const item of flattenJsonLd(parsed)) {
      if (!hasJobPostingType(item["@type"])) continue;
      const title = getString(item.title);
      const companyName = getOrganizationName(item.hiringOrganization, source.companyName);
      const organizationUrl = getOrganizationUrl(item.hiringOrganization);
      const sourceUrl = normalizeUrl(item.url) || normalizeUrl(pageUrl);
      if (!title || !companyName || !sourceUrl) continue;
      const parts = getDescriptionParts(item);
      const deadline = parseJobDate(item.validThrough);

      jobs.push({
        provider: "JSON_LD",
        sourceName: "JobPosting JSON-LD",
        sourceUrl,
        externalId: getIdentifier(item.identifier),
        companyName,
        companyDomain: source.companyDomain || getDomainFromUrl(organizationUrl) || getDomainFromUrl(sourceUrl),
        title,
        jobCategory: getString(item.industry),
        employmentType: asArray(item.employmentType).map(getString).filter(Boolean).join(", "),
        experienceLevel: getString(item.experienceRequirements),
        recruitmentType: "",
        location: getLocation(item.jobLocation) || getLocation(item.applicantLocationRequirements),
        responsibilities: parts.responsibilities,
        requirements: parts.requirements,
        preferredQualifications: [],
        skills: parts.skills,
        descriptionText: parts.description,
        postedAt: parseJobDate(item.datePosted),
        deadline,
        status: inferJobStatus(deadline),
        applicationUrl: normalizeUrl(item.url) || sourceUrl,
        remoteType: getString(item.jobLocationType),
        country: getCountry(item.jobLocation) || getCountry(item.applicantLocationRequirements),
      });
    }
  });

  return jobs;
}

export const jsonLdCollector: JobCollector = {
  name: "JSON_LD",
  supports(source: JobSource) {
    return Boolean(source.careerPageUrl || source.homepageUrl);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const targetUrl = source.careerPageUrl || source.homepageUrl;
    if (!targetUrl) return [];
    const response = await safeFetchText(targetUrl, {
      allowedContentTypes: ["text/html"],
      maxBytes: 2 * 1024 * 1024,
    });
    const jobs = extractJsonLdJobPostings(response.text, source, response.url);
    if (jobs.length === 0) {
      throw new JobCollectionError("INVALID_JSON_LD", "No valid JobPosting JSON-LD found", {
        url: response.url,
      });
    }
    return jobs;
  },
};
