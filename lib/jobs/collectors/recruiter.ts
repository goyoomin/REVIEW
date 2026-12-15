import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { inferJobStatus, parseJobDate } from "@/lib/jobs/normalization/date";
import { normalizeText, stripHtml } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";
import { assertSafeExternalUrl, JobCollectionError } from "@/lib/jobs/security/urlSafety";

type JsonRecord = Record<string, unknown>;

type RecruiterListResponse = {
  list?: unknown[];
};

const RECRUITER_API_BASE = "https://api-recruiter.recruiter.co.kr";

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getString(value: unknown, maxLength = 1000) {
  return normalizeText(value, maxLength);
}

function getNumber(value: unknown) {
  const numberValue = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numberValue) ? numberValue : undefined;
}

function getTagNames(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (isRecord(item) ? getString(item.tagName, 100) : ""))
    .filter(Boolean);
}

function getRecruiterHost(source: JobSource) {
  const url = normalizeUrl(source.atsUrl || source.careerPageUrl || "");
  if (!url) return "";
  const hostname = new URL(url).hostname.toLowerCase();
  return hostname === "recruiter.co.kr" || hostname.endsWith(".recruiter.co.kr")
    ? hostname
    : "";
}

function getCareerBaseUrl(source: JobSource, host: string) {
  const url = normalizeUrl(source.atsUrl || source.careerPageUrl || `https://${host}/career/home`);
  if (!url) return `https://${host}/career`;
  const parsed = new URL(url);
  return `${parsed.origin}/career`;
}

function isActiveRecruiterPosition(record: JsonRecord) {
  const submissionStatus = getString(record.submissionStatus, 100).toUpperCase();
  const openStatus = getString(record.openStatus, 100).toUpperCase();
  const announcementType = getString(record.announcementType, 100).toUpperCase();
  const dday = getNumber(record.dday);
  const deadline = parseJobDate(record.endDateTime);
  const inferredStatus = inferJobStatus(deadline);

  if (submissionStatus === "POST_SUBMISSION") return false;
  if (submissionStatus && submissionStatus !== "IN_SUBMISSION") return false;
  if (openStatus && openStatus !== "OPEN") return false;
  if (announcementType === "ALWAYS") return true;
  if (dday !== undefined) return dday >= 0;
  return inferredStatus === "ACTIVE";
}

function buildDescription(record: JsonRecord, tags: string[]) {
  const description = stripHtml(getString(record.jobDescription, 12000), 12000);
  return normalizeText(
    [
      description,
      tags.length ? `Tags: ${tags.join(", ")}` : "",
      getString(record.startDateTime, 100),
      getString(record.endDateTime, 100),
    ]
      .filter(Boolean)
      .join("\n"),
    12000
  );
}

export function mapRecruiterPositionsToJobs(
  positions: JsonRecord[],
  details: Map<string, JsonRecord>,
  source: JobSource,
  careerBaseUrl: string
) {
  const jobs: NormalizedJobPosting[] = [];

  for (const position of positions) {
    if (!isActiveRecruiterPosition(position)) continue;

    const positionSn = getString(position.positionSn, 120);
    const detail = details.get(positionSn) ?? position;
    const title = getString(detail.title || position.title, 300);
    if (!positionSn || !title) continue;

    const sourceUrl = normalizeUrl(
      `${careerBaseUrl.replace(/\/+$/g, "")}/jobs/${encodeURIComponent(positionSn)}`
    );
    if (!sourceUrl) continue;

    const tags = getTagNames(detail.tagList || position.tagList);
    const deadline = parseJobDate(detail.endDateTime || position.endDateTime);
    const postedAt = parseJobDate(detail.startDateTime || position.startDateTime);
    const applyUrl = normalizeUrl(getString(detail.applyUrl, 1000)) || sourceUrl;

    jobs.push({
      provider: "RECRUITER",
      sourceName: "Recruiter Jobflex",
      sourceUrl,
      externalId: positionSn,
      companyName: source.companyName,
      companyDomain: source.companyDomain,
      title,
      jobCategory: getString(detail.classificationCode || position.classificationCode, 200) || tags[0],
      employmentType: "",
      experienceLevel: getString(detail.careerType || position.careerType, 200),
      recruitmentType: getString(detail.recruitmentType || position.recruitmentType, 200),
      location: "",
      responsibilities: [],
      requirements: [],
      preferredQualifications: [],
      skills: tags,
      descriptionText: buildDescription(detail, tags),
      postedAt,
      deadline,
      status: inferJobStatus(deadline) === "EXPIRED" ? "EXPIRED" : "ACTIVE",
      applicationUrl: applyUrl,
    });
  }

  return jobs;
}

async function fetchRecruiterJson(
  path: string,
  host: string,
  options: { method?: "GET" | "POST"; body?: unknown } = {}
) {
  const safeUrl = await assertSafeExternalUrl(`${RECRUITER_API_BASE}${path}`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(safeUrl, {
      method: options.method ?? "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Origin: `https://${host}`,
        Referer: `https://${host}/career/home`,
        "User-Agent": process.env.JOB_COLLECTOR_USER_AGENT || "REVIEW-Capstone-JobCollector/1.0",
        prefix: host,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    const text = await response.text();
    if (!response.ok) {
      throw new JobCollectionError("NETWORK_ERROR", `Recruiter API failed: ${response.status}`, {
        url: safeUrl,
        statusCode: response.status,
      });
    }
    if (text.length > 2 * 1024 * 1024) {
      throw new JobCollectionError("RESPONSE_TOO_LARGE", "Recruiter API response is too large", {
        url: safeUrl,
        statusCode: response.status,
      });
    }
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof JobCollectionError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new JobCollectionError("TIMEOUT", "Recruiter API request timed out", { url: safeUrl });
    }
    throw new JobCollectionError(
      "NETWORK_ERROR",
      error instanceof Error ? error.message : "Recruiter API request failed",
      { url: safeUrl }
    );
  } finally {
    clearTimeout(timeout);
  }
}

export const recruiterCollector: JobCollector = {
  name: "RECRUITER",
  supports(source: JobSource) {
    return source.atsType === "RECRUITER" || Boolean(getRecruiterHost(source));
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const host = source.atsIdentifier || getRecruiterHost(source);
    if (!host) return [];

    const listPayload = (await fetchRecruiterJson("/position/v1/jobflex", host, {
      method: "POST",
      body: {
        pageableRq: { page: 1, size: 100 },
        filter: { keyword: "", resumeLanguageTypeList: [] },
      },
    })) as RecruiterListResponse;
    const positions = Array.isArray(listPayload.list)
      ? listPayload.list.filter(isRecord)
      : [];

    const activePositions = positions.filter(isActiveRecruiterPosition).slice(0, 80);
    const details = new Map<string, JsonRecord>();
    for (const position of activePositions) {
      const positionSn = getString(position.positionSn, 120);
      if (!positionSn) continue;
      try {
        const detail = await fetchRecruiterJson(
          `/position/v2/jobflex/${encodeURIComponent(positionSn)}`,
          host
        );
        if (isRecord(detail)) details.set(positionSn, detail);
      } catch {
        details.set(positionSn, position);
      }
    }

    const jobs = mapRecruiterPositionsToJobs(
      activePositions,
      details,
      source,
      getCareerBaseUrl(source, host)
    );

    if (jobs.length === 0) {
      throw new JobCollectionError("HTML_PARSE_FAILED", "No active Recruiter Jobflex postings found", {
        url: source.atsUrl || source.careerPageUrl,
      });
    }

    return jobs;
  },
};
