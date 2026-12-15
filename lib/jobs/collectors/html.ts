import { load } from "cheerio";
import type { AnyNode } from "domhandler";

import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { detectAts, isKnownAtsHost } from "@/lib/jobs/discovery/atsDetector";
import { extractJsonLdJobPostings } from "@/lib/jobs/collectors/jsonLd";
import { inferJobStatus, parseJobDate } from "@/lib/jobs/normalization/date";
import { normalizeStringArray, normalizeText, stripHtml } from "@/lib/jobs/normalization/text";
import { normalizeUrl, isSameOrSubdomain } from "@/lib/jobs/normalization/url";
import { safeFetchText, JobCollectionError } from "@/lib/jobs/security/urlSafety";

const JOB_LINK_KEYWORDS = [
  "job",
  "jobs",
  "career",
  "careers",
  "recruit",
  "recruitment",
  "position",
  "opening",
  "\uCC44\uC6A9",
  "\uBAA8\uC9D1",
  "\uACF5\uACE0",
  "\uC9C1\uBB34",
  "채용",
  "모집",
] as const;

const ERROR_PAGE_PATTERNS = [
  /404/i,
  /not\s+found/i,
  /page\s+can\s+not\s+be\s+found/i,
  /page\s+not\s+available/i,
  /페이지를\s*찾을\s*수\s*없/i,
  /요청하신\s*페이지/i,
  /서비스가\s*정상적으로\s*처리되지\s*않/i,
  /일시적인\s*장애/i,
] as const;

const JOB_DETAIL_PATTERNS = [
  /\uB2F4\uB2F9\s*\uC5C5\uBB34/,
  /\uC8FC\uC694\s*\uC5C5\uBB34/,
  /\uC790\uACA9\s*\uC694\uAC74/,
  /\uC9C0\uC6D0\s*\uC790\uACA9/,
  /\uC6B0\uB300\s*\uC0AC\uD56D/,
  /\uBAA8\uC9D1\s*\uBD80\uBB38/,
  /\uBAA8\uC9D1\s*\uBD84\uC57C/,
  /\uC811\uC218\s*\uAE30\uAC04/,
  /\uCC44\uC6A9\s*\uACF5\uACE0/,
  /\uACE0\uC6A9\s*\uD615\uD0DC/,
  /\uADFC\uBB34\s*\uC9C0/,
  /\uC9C1\uBB34\s*\uB0B4\uC6A9/,
  /담당\s*업무/,
  /주요\s*업무/,
  /자격\s*요건/,
  /지원\s*자격/,
  /우대\s*사항/,
  /모집\s*부문/,
  /모집\s*분야/,
  /접수\s*기간/,
  /채용\s*공고/,
  /고용\s*형태/,
  /근무\s*지/,
  /requirements?/i,
  /qualifications?/i,
  /responsibilities/i,
  /apply\s+now/i,
] as const;

const NON_JOB_FALLBACK_TITLE_PATTERNS = [
  /^menu$/i,
  /^all\s*menu$/i,
  /^\uC804\uCCB4\uBA54\uB274$/,
  /^faq$/i,
  /\uC790\uC8FC\s*\uBB3B\uB294\s*\uC9C8\uBB38/,
  /\uC9C0\uC6D0\s*\uBC29\uBC95/,
  /\uCC44\uC6A9\s*\uC808\uCC28/,
  /\uC778\uC7AC\uC0C1/,
  /^\uC751\uC2DC\uC790\uACA9$/,
  /\uC9C1\uBB34\s*\uC18C\uAC1C/,
  /\uB2E4\uC591\uD55C\s*\uBD84\uC57C\uC758\s*\uC9C1\uBB34/,
] as const;

const NON_JOB_FALLBACK_PATH_PATTERNS = [
  /(?:^|[\/_-])faq(?:[\/_.-]|$)/i,
  /recruit[_-]?faq/i,
  /recruit[_-]?process/i,
  /job[_-]?introduction/i,
  /\/(?:personnel|welfare|talent|benefit|culture)(?:\.|\/|$)/i,
  /(?:^|\/)intro(?:\/|$)/i,
  /(?:^|\/)process(?:\/|$)/i,
] as const;

const NON_JOB_TEXT_PATTERNS = [
  /chrome\s+\uBE0C\uB77C\uC6B0\uC800/i,
  /edge\s+\uBE0C\uB77C\uC6B0\uC800/i,
  /\uBE0C\uB77C\uC6B0\uC800.{0,40}\uCD5C\uC801\uD654/i,
  /\uCD5C\uC801\uD654.{0,20}\uC788\uC2B5\uB2C8\uB2E4/i,
  /internet\s+explorer/i,
  /browser.{0,40}(?:optimized|compatib)/i,
] as const;

type JsonRecord = Record<string, unknown>;

type NinehireRecruitmentResponse = {
  count: number;
  results: JsonRecord[];
};

type FlexJobDescriptionsResponse = {
  jobDescriptions: JsonRecord[];
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function getString(value: unknown, maxLength = 1000) {
  return normalizeText(value, maxLength);
}

function getNestedRecord(value: JsonRecord, key: string) {
  const next = value[key];
  return isRecord(next) ? next : {};
}

function getNestedString(value: JsonRecord, key: string, nestedKey: string) {
  return getString(getNestedRecord(value, key)[nestedKey]);
}

function parseNextData(html: string) {
  const rawNextData = load(html)("#__NEXT_DATA__").text();
  if (!rawNextData) return null;

  try {
    return JSON.parse(rawNextData) as unknown;
  } catch {
    return null;
  }
}

function collectGreetingHrOpenings(value: unknown, openings: JsonRecord[] = []) {
  if (Array.isArray(value)) {
    value.forEach((item) => collectGreetingHrOpenings(item, openings));
    return openings;
  }

  if (!isRecord(value)) return openings;

  const openingId = getString(value.openingId);
  const title = getString(value.title);
  const openingJobPosition = getNestedRecord(value, "openingJobPosition");
  if (
    openingId &&
    title &&
    Array.isArray(openingJobPosition.openingJobPositions)
  ) {
    openings.push(value);
    return openings;
  }

  Object.values(value).forEach((item) => collectGreetingHrOpenings(item, openings));
  return openings;
}

function getGreetingHrDetailUrl(pageUrl: string, openingId: string, positionId: string) {
  const url = new URL(pageUrl);
  const locale = url.pathname.split("/").filter(Boolean)[0] || "ko";
  const detailUrl = `${url.origin}/${locale}/o/${encodeURIComponent(openingId)}`;
  return `${detailUrl}?positionId=${encodeURIComponent(positionId)}`;
}

function formatGreetingHrCareer(value: JsonRecord) {
  const careerType = getString(value.careerType).toUpperCase();
  const from = typeof value.careerFrom === "number" ? value.careerFrom : undefined;
  const to = typeof value.careerTo === "number" ? value.careerTo : undefined;

  if (careerType === "NEW_COMER") return "\uC2E0\uC785";
  if (careerType === "EXPERIENCED") {
    if (from !== undefined && to !== undefined) return `\uACBD\uB825 ${from}~${to}\uB144`;
    if (from !== undefined) return `\uACBD\uB825 ${from}\uB144 \uC774\uC0C1`;
    return "\uACBD\uB825";
  }
  if (careerType === "IRRELEVANT" || careerType === "REGARDLESS") return "\uACBD\uB825\uBB34\uAD00";
  return "";
}

function formatGreetingHrEmploymentType(value: JsonRecord) {
  const employmentType = getString(value.employmentType).toUpperCase();
  const labels: Record<string, string> = {
    FULL_TIME_WORKER: "\uC815\uADDC\uC9C1",
    CONTRACT_WORKER: "\uACC4\uC57D\uC9C1",
    INTERN: "\uC778\uD134",
    PART_TIME_WORKER: "\uC544\uB974\uBC14\uC774\uD2B8",
  };
  return labels[employmentType] || employmentType;
}

function buildGreetingHrDescription(opening: JsonRecord, position: JsonRecord) {
  const place = getNestedRecord(position, "workspacePlace");
  return normalizeText(
    [
      getString(opening.title),
      getNestedString(position, "workspaceOccupation", "occupation"),
      getNestedString(position, "workspaceJob", "job"),
      getString(place.location),
      getString(place.place),
      getString(place.detailPlace),
      formatGreetingHrCareer(getNestedRecord(position, "jobPositionCareer")),
      formatGreetingHrEmploymentType(getNestedRecord(position, "jobPositionEmployment")),
      getString(opening.openDate),
      getString(opening.dueDate),
    ]
      .filter(Boolean)
      .join("\n"),
    4000
  );
}

export function extractGreetingHrJobPostings(
  html: string,
  source: JobSource,
  pageUrl: string
) {
  const parsed = parseNextData(html);
  if (!parsed) return [];

  const jobs: NormalizedJobPosting[] = [];
  const seen = new Set<string>();
  for (const opening of collectGreetingHrOpenings(parsed)) {
    const openingId = getString(opening.openingId, 120);
    const openingTitle = getString(opening.title, 300);
    const dueDate = parseJobDate(opening.dueDate);
    const openDate = parseJobDate(opening.openDate);
    const positions = asArray(getNestedRecord(opening, "openingJobPosition").openingJobPositions);

    for (const rawPosition of positions) {
      if (!isRecord(rawPosition)) continue;
      const positionId = getString(rawPosition.id, 120);
      const occupation = getNestedString(rawPosition, "workspaceOccupation", "occupation");
      const jobName = getNestedString(rawPosition, "workspaceJob", "job") || occupation;
      if (!openingId || !positionId || !jobName) continue;

      const externalId = `${openingId}:${positionId}`;
      if (seen.has(externalId)) continue;
      seen.add(externalId);

      const place = getNestedRecord(rawPosition, "workspacePlace");
      const career = formatGreetingHrCareer(getNestedRecord(rawPosition, "jobPositionCareer"));
      const employmentType = formatGreetingHrEmploymentType(
        getNestedRecord(rawPosition, "jobPositionEmployment")
      );
      const sourceUrl = getGreetingHrDetailUrl(pageUrl, openingId, positionId);
      const title = [openingTitle, jobName, career].filter(Boolean).join(" - ");

      jobs.push({
        provider: "HTML",
        sourceName: "GreetingHR",
        sourceUrl,
        externalId,
        companyName: source.companyName,
        companyDomain: source.companyDomain,
        title,
        jobCategory: occupation,
        employmentType,
        experienceLevel: career,
        recruitmentType: jobName,
        location: getString(place.location) || getString(place.place),
        responsibilities: [],
        requirements: [],
        preferredQualifications: [],
        skills: [],
        descriptionText: buildGreetingHrDescription(opening, rawPosition),
        postedAt: openDate,
        deadline: dueDate,
        status: dueDate ? inferJobStatus(dueDate) : "ACTIVE",
        applicationUrl: sourceUrl,
      });
    }
  }

  return jobs;
}

function findNinehireHomepage(value: unknown): JsonRecord | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNinehireHomepage(item);
      if (found) return found;
    }
    return null;
  }

  if (!isRecord(value)) return null;
  const companyId = getString(value.companyId, 120);
  const pages = value.pages;
  if (companyId && Array.isArray(pages)) return value;

  for (const item of Object.values(value)) {
    const found = findNinehireHomepage(item);
    if (found) return found;
  }

  return null;
}

function hasNinehireJobPostingBlock(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => hasNinehireJobPostingBlock(item));
  if (!isRecord(value)) return false;
  if (getString(value.type) === "job_posting") return true;
  return Object.values(value).some((item) => hasNinehireJobPostingBlock(item));
}

function extractNinehireCompanyId(html: string) {
  const parsed = parseNextData(html);
  const homepage = findNinehireHomepage(parsed);
  if (!homepage || !hasNinehireJobPostingBlock(homepage)) return "";
  return getString(homepage.companyId, 120);
}

function formatNinehireEmploymentType(value: unknown) {
  const labels: Record<string, string> = {
    full_time: "\uC815\uADDC\uC9C1",
    contractor: "\uACC4\uC57D\uC9C1",
    contract: "\uACC4\uC57D\uC9C1",
    intern: "\uC778\uD134",
    part_time: "\uC544\uB974\uBC14\uC774\uD2B8",
  };

  return asArray(value)
    .map((item) => getString(item, 80))
    .filter(Boolean)
    .map((item) => labels[item] || item)
    .join(", ");
}

function formatNinehireCareer(value: unknown) {
  if (!isRecord(value)) return "";
  const type = getString(value.type, 80);
  const range = getNestedRecord(value, "range");
  const over = typeof range.over === "number" && range.over > 0 ? range.over : undefined;
  const below = typeof range.below === "number" && range.below > 0 ? range.below : undefined;

  if (type === "newcomer") return "\uC2E0\uC785";
  if (type === "experienced") {
    if (over !== undefined && below !== undefined) return `\uACBD\uB825 ${over}~${below}\uB144`;
    if (over !== undefined) return `\uACBD\uB825 ${over}\uB144 \uC774\uC0C1`;
    return "\uACBD\uB825";
  }
  if (type === "irrelevant") return "\uACBD\uB825\uBB34\uAD00";
  return type;
}

function collectNinehireLocations(value: unknown) {
  return asArray(value)
    .filter(isRecord)
    .map((item) => getString(item.placeName) || getString(item.addressName))
    .filter(Boolean)
    .join(", ");
}

function collectNinehireTags(value: unknown) {
  return asArray(value)
    .filter(isRecord)
    .map((item) => getString(item.content))
    .filter(Boolean);
}

export function mapNinehireRecruitment(
  recruitment: JsonRecord,
  source: JobSource,
  pageUrl: string
): NormalizedJobPosting | null {
  const recruitmentId = getString(recruitment.recruitmentId, 120);
  const addressKey = getString(recruitment.addressKey, 120);
  const title = getString(recruitment.externalTitle, 300) || getString(recruitment.title, 300);
  if (!recruitmentId || !addressKey || !title) return null;

  const origin = new URL(pageUrl).origin;
  const sourceUrl = `${origin}/job_posting/${encodeURIComponent(addressKey)}`;
  const jobGroup = getNestedString(recruitment, "jobGroup", "title");
  const jobTask = getNestedString(recruitment, "jobTask", "title");
  const affiliation = getNestedString(recruitment, "affiliation", "title");
  const employmentType = formatNinehireEmploymentType(recruitment.employmentType);
  const experienceLevel = formatNinehireCareer(recruitment.career);
  const location = collectNinehireLocations(recruitment.jobLocations);
  const tags = collectNinehireTags(recruitment.tags);
  const deadline = parseJobDate(recruitment.deadlineValue);
  const rawStatus = getString(recruitment.status, 80);
  const status = rawStatus === "in_progress"
    ? deadline
      ? inferJobStatus(deadline)
      : "ACTIVE"
    : rawStatus === "closed" || rawStatus === "finished"
      ? "EXPIRED"
      : "UNKNOWN";

  return {
    provider: "HTML",
    sourceName: "Ninehire",
    sourceUrl,
    externalId: recruitmentId,
    companyName: source.companyName,
    companyDomain: source.companyDomain,
    title,
    jobCategory: jobGroup,
    employmentType,
    experienceLevel,
    recruitmentType: jobTask,
    location,
    responsibilities: [],
    requirements: [],
    preferredQualifications: [],
    skills: tags,
    descriptionText: normalizeText(
      [
        title,
        jobGroup,
        jobTask,
        affiliation,
        employmentType,
        experienceLevel,
        location,
        tags.join(", "),
        getString(recruitment.deadlineType),
      ]
        .filter(Boolean)
        .join("\n"),
      4000
    ),
    postedAt: parseJobDate(recruitment.createdAt),
    deadline,
    status,
    applicationUrl: sourceUrl,
  };
}

function parseNinehireResponse(text: string): NinehireRecruitmentResponse {
  const parsed = JSON.parse(text) as unknown;
  if (!isRecord(parsed)) return { count: 0, results: [] };
  return {
    count: typeof parsed.count === "number" ? parsed.count : 0,
    results: asArray(parsed.results).filter(isRecord),
  };
}

export async function collectNinehireJobPostings(
  html: string,
  source: JobSource,
  pageUrl: string
) {
  const companyId = extractNinehireCompanyId(html);
  if (!companyId) return [];

  const jobs: NormalizedJobPosting[] = [];
  const countPerPage = 50;
  let page = 1;
  let totalCount = countPerPage;

  while (jobs.length < totalCount && page <= 10) {
    const params = new URLSearchParams({
      companyId,
      page: String(page),
      countPerPage: String(countPerPage),
      order: "created_at_desc",
    });
    const response = await safeFetchText(
      `https://api.ninehire.com/identity-access/homepage/recruitments?${params.toString()}`,
      {
        allowedContentTypes: ["application/json"],
        maxBytes: 2 * 1024 * 1024,
      }
    );
    const parsed = parseNinehireResponse(response.text);
    totalCount = Math.min(parsed.count || parsed.results.length, 500);
    for (const item of parsed.results) {
      const job = mapNinehireRecruitment(item, source, pageUrl);
      if (job) jobs.push(job);
    }
    if (parsed.results.length === 0) break;
    page += 1;
  }

  return jobs;
}

function findFlexDesign(value: unknown): JsonRecord | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFlexDesign(item);
      if (found) return found;
    }
    return null;
  }

  if (!isRecord(value)) return null;
  const customerIdHash = getString(value.customerIdHash, 120);
  if (customerIdHash && Array.isArray(value.siteDesignPages)) return value;

  for (const item of Object.values(value)) {
    const found = findFlexDesign(item);
    if (found) return found;
  }

  return null;
}

function extractFlexCustomerIdHash(html: string) {
  const parsed = parseNextData(html);
  const design = findFlexDesign(parsed);
  return design ? getString(design.customerIdHash, 120) : "";
}

function parseFlexJobDescriptionsResponse(text: string): FlexJobDescriptionsResponse {
  const parsed = JSON.parse(text) as unknown;
  if (!isRecord(parsed)) return { jobDescriptions: [] };
  return {
    jobDescriptions: asArray(parsed.jobDescriptions).filter(isRecord),
  };
}

function extractLexicalText(value: unknown, output: string[] = []) {
  if (Array.isArray(value)) {
    value.forEach((item) => extractLexicalText(item, output));
    return output;
  }

  if (!isRecord(value)) return output;
  const text = getString(value.text, 2000);
  if (text) output.push(text);
  Object.values(value).forEach((item) => extractLexicalText(item, output));
  return output;
}

function getFlexDescriptionText(value: unknown) {
  if (!isRecord(value)) return "";
  const content = getNestedRecord(value, "content");
  const data = getString(content.data, 12000);
  if (!data) return "";

  try {
    const parsed = JSON.parse(data) as unknown;
    return normalizeText(extractLexicalText(parsed).join("\n"), 12000);
  } catch {
    return "";
  }
}

function formatFlexEmploymentType(value: unknown) {
  const labels: Record<string, string> = {
    REGULAR: "\uC815\uADDC\uC9C1",
    CONTRACT: "\uACC4\uC57D\uC9C1",
    INTERN: "\uC778\uD134",
    PART_TIME: "\uC544\uB974\uBC14\uC774\uD2B8",
  };
  const text = getString(value, 80).toUpperCase();
  return labels[text] || text;
}

export function mapFlexJobDescription(
  listItem: JsonRecord,
  detail: JsonRecord | null,
  source: JobSource,
  pageUrl: string
): NormalizedJobPosting | null {
  const idHash = getString(listItem.jobDescriptionIdHash, 120);
  const title = getString(listItem.title, 300) || getString(detail?.title, 300);
  if (!idHash || !title) return null;

  const startDate = parseJobDate(listItem.recruitingStartDate ?? detail?.recruitingStartDate);
  const endDate = parseJobDate(listItem.recruitingEndDate ?? detail?.recruitingEndDate);
  const sourceUrl = `${new URL(pageUrl).origin}/job-descriptions/${encodeURIComponent(idHash)}`;
  const isOccasionalRecruitment = Boolean(
    listItem.isOccasionalRecruitment ?? detail?.isOccasionalRecruitment
  );
  const status = endDate
    ? inferJobStatus(endDate)
    : isOccasionalRecruitment
      ? "ACTIVE"
      : "UNKNOWN";
  const jobRoleName = getString(listItem.jobRoleName ?? detail?.jobRoleName, 300);
  const employmentType = formatFlexEmploymentType(
    listItem.recruitingEmploymentContractType ?? detail?.recruitingEmploymentContractType
  );
  const detailText = getFlexDescriptionText(detail);

  return {
    provider: "HTML",
    sourceName: "Flex Careers",
    sourceUrl,
    externalId: idHash,
    companyName: source.companyName,
    companyDomain: source.companyDomain,
    title,
    jobCategory: jobRoleName,
    employmentType,
    experienceLevel: "",
    recruitmentType: jobRoleName,
    location: "",
    responsibilities: [],
    requirements: [],
    preferredQualifications: [],
    skills: [],
    descriptionText: normalizeText(
      [title, jobRoleName, employmentType, detailText].filter(Boolean).join("\n"),
      12000
    ),
    postedAt: startDate,
    deadline: endDate,
    status,
    applicationUrl: sourceUrl,
  };
}

export async function collectFlexJobPostings(
  html: string,
  source: JobSource,
  pageUrl: string
) {
  const customerIdHash = extractFlexCustomerIdHash(html);
  if (!customerIdHash) return [];

  const listResponse = await safeFetchText(
    `https://flex.team/api-public/v2/recruiting/customers/${encodeURIComponent(
      customerIdHash
    )}/sites/job-descriptions`,
    {
      allowedContentTypes: ["application/json"],
      maxBytes: 2 * 1024 * 1024,
    }
  );
  const list = parseFlexJobDescriptionsResponse(listResponse.text).jobDescriptions.slice(0, 100);
  const jobs: NormalizedJobPosting[] = [];

  for (const item of list) {
    const idHash = getString(item.jobDescriptionIdHash, 120);
    let detail: JsonRecord | null = null;
    if (idHash) {
      try {
        const detailResponse = await safeFetchText(
          `https://flex.team/api-public/v2/recruiting/customers/${encodeURIComponent(
            customerIdHash
          )}/job-descriptions/${encodeURIComponent(idHash)}/details`,
          {
            allowedContentTypes: ["application/json"],
            maxBytes: 2 * 1024 * 1024,
          }
        );
        const parsedDetail = JSON.parse(detailResponse.text) as unknown;
        detail = isRecord(parsedDetail) ? parsedDetail : null;
      } catch {
        detail = null;
      }
    }

    const job = mapFlexJobDescription(item, detail, source, pageUrl);
    if (job) jobs.push(job);
  }

  return jobs;
}

function looksLikeJobUrl(value: string) {
  let text = value.toLowerCase();
  try {
    text = decodeURIComponent(value).toLowerCase();
  } catch {
    text = value.toLowerCase();
  }
  return JOB_LINK_KEYWORDS.some((keyword) => text.includes(keyword));
}

function looksLikeErrorPage(title: string, body: string) {
  const text = `${title}\n${body.slice(0, 1000)}`;
  return ERROR_PAGE_PATTERNS.some((pattern) => pattern.test(text));
}

function countJobDetailSignals(title: string, body: string) {
  const text = `${title}\n${body}`;
  return JOB_DETAIL_PATTERNS.reduce(
    (count, pattern) => count + (pattern.test(text) ? 1 : 0),
    0
  );
}

function looksLikeGenericCareersTitle(title: string) {
  const normalized = title.trim().toLowerCase();
  return (
    normalized === "careers" ||
    normalized.endsWith(" careers") ||
    normalized === "jobs" ||
    normalized === "join us" ||
    (normalized.includes("unlock") && normalized.includes("potential")) ||
    normalized === "\uCC44\uC6A9" ||
    normalized === "\uCC44\uC6A9\uACF5\uACE0" ||
    normalized === "\uC778\uC7AC\uCC44\uC6A9" ||
    normalized === "채용" ||
    normalized === "채용공고" ||
    normalized === "인재채용"
  );
}

function looksLikeNonJobText(value: string) {
  const text = normalizeText(value, 1500);
  return NON_JOB_TEXT_PATTERNS.some((pattern) => pattern.test(text));
}

function decodeUrlPath(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function looksLikeNonJobFallbackPage(title: string, pageUrl: string) {
  const normalizedTitle = normalizeText(title, 300).trim().toLowerCase();
  if (NON_JOB_FALLBACK_TITLE_PATTERNS.some((pattern) => pattern.test(normalizedTitle))) {
    return true;
  }

  const path = decodeUrlPath(new URL(pageUrl).pathname).toLowerCase();
  return NON_JOB_FALLBACK_PATH_PATTERNS.some((pattern) => pattern.test(path));
}

function extractDateRange(text: string) {
  const match = text.match(
    /(\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2})\s*(?:~|[-–]|to|until|까지)\s*(\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2})/i
  );
  return {
    startDate: parseJobDate(match?.[1]),
    endDate: parseJobDate(match?.[2]),
  };
}

const LIST_JOB_SIGNAL_PATTERNS = [
  /\uCC44\uC6A9/,
  /\uBAA8\uC9D1/,
  /\uACBD\uB825/,
  /\uC2E0\uC785/,
  /\uC815\uADDC\uC9C1/,
  /\uACC4\uC57D\uC9C1/,
  /\uC778\uD134/,
  /\uC9C0\uC6D0/,
  /D-\d+/i,
  /\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}/,
  /career/i,
  /recruit/i,
  /apply/i,
] as const;

function countListJobSignals(text: string) {
  return LIST_JOB_SIGNAL_PATTERNS.reduce(
    (count, pattern) => count + (pattern.test(text) ? 1 : 0),
    0
  );
}

function looksLikeGenericListTitle(value: string) {
  const text = normalizeText(value, 200).toLowerCase();
  return (
    !text ||
    looksLikeNonJobText(text) ||
    text.length < 4 ||
    text.length > 180 ||
    /^[\d.\-/~\s:]+$/.test(text) ||
    /^\d+\s*$/.test(text) ||
    /^(new|d-\d+|채용|채용공고|지원하기|상세보기|more|view|apply)$/i.test(text) ||
    /(?:faq|복리후생|인재상|채용절차|지원방법|개인정보|이용약관)/i.test(text)
  );
}

function getStructuredJobTitle($: ReturnType<typeof load>, element: AnyNode, text: string) {
  const scoped = $(element);
  const titleCandidates = scoped
    .find("h1,h2,h3,h4,strong,b,[class*=title],a")
    .map((_, item) => normalizeText($(item).text(), 220))
    .get()
    .filter((item) => !looksLikeGenericListTitle(item));

  if (titleCandidates.length > 0) {
    return titleCandidates.sort((a, b) => a.length - b.length)[0];
  }

  return text
    .split(/\n| {2,}/)
    .map((item) => normalizeText(item, 220))
    .find((line) => !looksLikeGenericListTitle(line) && countListJobSignals(line) < 3) || "";
}

function getStructuredJobUrl(
  $: ReturnType<typeof load>,
  element: AnyNode,
  title: string,
  pageUrl: string,
  companyDomain?: string
) {
  const scoped = $(element);
  const links = scoped
    .find("a[href]")
    .map((_, item) => {
      const href = String($(item).attr("href") ?? "");
      const text = normalizeText($(item).text(), 300);
      return { href, text };
    })
    .get();

  const sorted = links.sort((a, b) => {
    const aScore =
      (a.text && title.includes(a.text) ? 5 : 0) +
      (looksLikeJobUrl(a.href) || looksLikeJobUrl(a.text) ? 2 : 0);
    const bScore =
      (b.text && title.includes(b.text) ? 5 : 0) +
      (looksLikeJobUrl(b.href) || looksLikeJobUrl(b.text) ? 2 : 0);
    return bScore - aScore;
  });

  for (const link of sorted) {
    const normalized = normalizeUrl(link.href, pageUrl);
    if (!normalized) continue;
    const host = new URL(normalized).hostname;
    if (companyDomain && !isSameOrSubdomain(host, companyDomain) && !isKnownAtsHost(host)) {
      continue;
    }
    return normalized;
  }

  return pageUrl;
}

function buildListJobSourceUrl(pageUrl: string, externalId: string) {
  const separator = pageUrl.includes("?") ? "&" : "?";
  return `${pageUrl}${separator}postingId=${encodeURIComponent(externalId)}`;
}

function inferEmploymentTypeFromText(text: string) {
  const match = text.match(
    /\uC815\uADDC\uC9C1|\uACC4\uC57D\uC9C1|\uC778\uD134|\uC544\uB974\uBC14\uC774\uD2B8|full[-\s]?time|contract|intern/i
  );
  return normalizeText(match?.[0], 80);
}

function inferExperienceFromText(text: string) {
  const match = text.match(/\uC2E0\uC785|\uACBD\uB825\s*\d*[~\-\d]*\s*\uB144?|\uACBD\uB825\uBB34\uAD00|junior|senior|experienced/i);
  return normalizeText(match?.[0], 120);
}

export function extractStructuredHtmlJobCards(
  html: string,
  source: JobSource,
  pageUrl: string
) {
  const $ = load(html);
  $("script, style, iframe, header, footer, nav, aside, svg").remove();
  const jobs = new Map<string, NormalizedJobPosting>();
  const selectors = [
    "tr",
    "li",
    "article",
    "[class*='job']",
    "[class*='recruit']",
    "[class*='position']",
    "[class*='posting']",
    "[class*='notice']",
    "[class*='announce']",
  ].join(",");

  $(selectors).each((_, element) => {
    const text = stripHtml($(element).text(), 2500);
    if (text.length < 30 || text.length > 2200) return;
    if (looksLikeErrorPage("", text)) return;
    if (looksLikeNonJobText(text)) return;
    if (countListJobSignals(text) < 3) return;
    if (!/\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}|D-(?:\d+|day)|상시|채용\s*중/i.test(text)) return;

    const title = cleanCompanyJobCardTitle(getStructuredJobTitle($, element, text));
    if (!title || looksLikeGenericCareersTitle(title)) return;
    if (looksLikeNonJobFallbackPage(title, pageUrl)) return;

    const dates = extractDateRange(text);
    const rawSourceUrl = getStructuredJobUrl($, element, title, pageUrl, source.companyDomain);
    const externalIdSeed = normalizeText(
      [title, dates.startDate?.toISOString().slice(0, 10), dates.endDate?.toISOString().slice(0, 10)]
        .filter(Boolean)
        .join(":"),
      140
    );
    const sourceUrl =
      normalizeUrl(rawSourceUrl) === normalizeUrl(pageUrl) && externalIdSeed
        ? buildListJobSourceUrl(pageUrl, externalIdSeed)
        : rawSourceUrl;
    const status = dates.endDate ? inferJobStatus(dates.endDate) : "ACTIVE";
    const normalizedSourceUrl = normalizeUrl(sourceUrl);
    const key = `${normalizedSourceUrl || sourceUrl}:${title}`;
    if (jobs.has(key)) return;

    jobs.set(key, {
      provider: "HTML",
      sourceName: "Company careers page",
      sourceUrl,
      normalizedSourceUrl,
      externalId: key.slice(0, 180),
      companyName: source.companyName,
      companyDomain: source.companyDomain,
      title,
      jobCategory: "",
      employmentType: inferEmploymentTypeFromText(text),
      experienceLevel: inferExperienceFromText(text),
      recruitmentType: "",
      location: "",
      responsibilities: [],
      requirements: [],
      preferredQualifications: [],
      skills: [],
      descriptionText: text,
      postedAt: dates.startDate,
      deadline: dates.endDate,
      status,
      applicationUrl: sourceUrl,
    });
  });

  return Array.from(jobs.values()).slice(0, 100);
}

function normalizeCompanyComparable(value: string) {
  return value
    .toLowerCase()
    .replace(/\(\s*\uC8FC\s*\)|\uC8FC\uC2DD\uD68C\uC0AC|corp\.?|corporation|co\.?|ltd\.?/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function extractJobLinks(html: string, pageUrl: string, companyDomain?: string) {
  const $ = load(html);
  const links = new Set<string>();

  $("a[href]").each((_, element) => {
    const href = String($(element).attr("href") ?? "");
    const text = normalizeText($(element).text(), 300).toLowerCase();
    const normalized = normalizeUrl(href, pageUrl);
    if (!normalized) return;
    const host = new URL(normalized).hostname;
    if (companyDomain && !isSameOrSubdomain(host, companyDomain) && !isKnownAtsHost(host)) return;
    if (!looksLikeJobUrl(normalized) && !looksLikeJobUrl(text)) return;
    links.add(normalized);
  });

  return Array.from(links).slice(0, 20);
}

export function createFallbackJobFromPage(
  html: string,
  pageUrl: string,
  source: JobSource
): NormalizedJobPosting | null {
  const $ = load(html);
  $("script, style, iframe, header, footer, nav, aside, svg").remove();
  const title =
    normalizeText($("h1").first().text(), 300) ||
    normalizeText($("title").first().text(), 300);
  const content = $("main, [role=main]").first();
  const body = stripHtml((content.length ? content : $("body")).html(), 12000);
  if (!title || body.length < 80) return null;
  if (looksLikeErrorPage(title, body)) return null;
  if (looksLikeNonJobText(`${title}\n${body.slice(0, 1000)}`)) return null;
  if (looksLikeGenericCareersTitle(title)) return null;
  if (looksLikeNonJobFallbackPage(title, pageUrl)) return null;
  const titleComparable = normalizeCompanyComparable(title);
  const companyComparable = normalizeCompanyComparable(source.companyName);
  if (
    titleComparable &&
    companyComparable &&
    (titleComparable === companyComparable ||
      companyComparable.includes(titleComparable) ||
      titleComparable.includes(companyComparable))
  ) {
    return null;
  }
  if (countJobDetailSignals(title, body) < 2) return null;
  if (!looksLikeJobUrl(pageUrl) && !looksLikeJobUrl(title) && !looksLikeJobUrl(body.slice(0, 500))) {
    return null;
  }
  const path = new URL(pageUrl).pathname.toLowerCase();
  const isJobDetailUrl =
    /\/o\/\d+/.test(path) ||
    /\/jobs?\//.test(path) ||
    /\/positions?\//.test(path) ||
    /\/recruit\/(?:view|detail|notice|posting|jobs?)\b/.test(path);

  const sections = extractJobDetailSections(body);
  return {
    provider: "HTML",
    sourceName: "Company careers page",
    sourceUrl: pageUrl,
    companyName: source.companyName,
    companyDomain: source.companyDomain,
    title,
    jobCategory: "",
    employmentType: "",
    experienceLevel: "",
    recruitmentType: "",
    location: "",
    ...sections,
    skills: [],
    descriptionText: body,
    postedAt: undefined,
    deadline: undefined,
    status: isJobDetailUrl ? "ACTIVE" : inferJobStatus(undefined),
  };
}

export function cleanCompanyJobCardTitle(title: string) {
  return title.replace(/\s*\bD-(?:day|\d+)\b.*$/i, "").trim();
}

export function extractJobDetailSections(text: string) {
  const sections = { responsibilities: [] as string[], requirements: [] as string[], preferredQualifications: [] as string[] };
  let section: keyof typeof sections | undefined;
  for (const line of text.split("\n").map(value => value.trim()).filter(Boolean)) {
    const heading = line.match(/^[【\[]?\s*(주요\s*업무|담당\s*업무|자격\s*요건|지원\s*자격|우대\s*(?:사항|요건)|responsibilities|requirements|qualifications|preferred qualifications)\s*[】\]]?\s*(?::\s*(.*))?$/i);
    if (heading) {
      const label = heading[1];
      section = /업무|responsibilities/i.test(label) ? "responsibilities" :
        /우대|preferred/i.test(label) ? "preferredQualifications" : "requirements";
      if (heading[2]) sections[section].push(heading[2]);
    } else if (/^(?:전형\s*절차|지원\s*방법|근무\s*조건|복리\s*후생|접수\s*기간|채용\s*절차|benefits|how to apply)\s*[:：]?$/i.test(line)) {
      section = undefined;
    } else if (section) {
      sections[section].push(line);
    }
  }
  return {
    responsibilities: normalizeStringArray(sections.responsibilities),
    requirements: normalizeStringArray(sections.requirements),
    preferredQualifications: normalizeStringArray(sections.preferredQualifications),
  };
}

export async function enrichCompanyJobCards(
  jobs: NormalizedJobPosting[],
  source: JobSource,
  listUrl: string
) {
  const listing = new URL(listUrl);
  const byUrl = new Map<string, NormalizedJobPosting>();
  for (const job of jobs) {
    const key = normalizeUrl(job.sourceUrl);
    if (!key) continue;
    const previous = byUrl.get(key);
    if (!previous || job.title.length < previous.title.length) byUrl.set(key, job);
  }

  const cards = [...byUrl.values()];
  for (const card of cards.slice(0, 20)) {
    const url = new URL(card.sourceUrl, listUrl);
    if (url.pathname === listing.pathname && url.host === listing.host &&
        [...url.searchParams].every(([key, value]) => key === "postingId" || listing.searchParams.get(key) === value)) continue;
    if (!isSameOrSubdomain(url.hostname, source.companyDomain || listing.hostname) && !isKnownAtsHost(url.hostname)) continue;

    try {
      const response = await safeFetchText(url.href, {
        allowedContentTypes: ["text/html"],
        maxBytes: 2 * 1024 * 1024,
      });
      const detailJobs = extractJsonLdJobPostings(response.text, source, response.url);
      if (detailJobs.length > 1) continue;
      const detail = detailJobs[0] ?? createFallbackJobFromPage(response.text, response.url, source);
      if (!detail || normalizeUrl(response.url) === normalizeUrl(listUrl)) continue;
      Object.assign(card, {
        title: detail.title,
        descriptionText: detail.descriptionText || card.descriptionText,
        responsibilities: detail.responsibilities.length ? detail.responsibilities : card.responsibilities,
        requirements: detail.requirements.length ? detail.requirements : card.requirements,
        preferredQualifications: detail.preferredQualifications.length ? detail.preferredQualifications : card.preferredQualifications,
        skills: detail.skills.length ? detail.skills : card.skills,
        location: detail.location || card.location,
        employmentType: detail.employmentType || card.employmentType,
        experienceLevel: detail.experienceLevel || card.experienceLevel,
        jobCategory: detail.jobCategory || card.jobCategory,
        postedAt: detail.postedAt ?? card.postedAt,
        deadline: detail.deadline ?? card.deadline,
        status: detail.deadline ? detail.status : card.status,
      });
    } catch {
      // Preserve the listing data when the detail page is unavailable.
    }
  }
  return cards;
}

export const htmlCollector: JobCollector = {
  name: "HTML",
  supports(source: JobSource) {
    return Boolean(source.careerPageUrl || source.homepageUrl);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const targetUrl = source.careerPageUrl || source.homepageUrl;
    if (!targetUrl) return [];
    const normalizedTargetUrl = normalizeUrl(targetUrl);
    if (!normalizedTargetUrl) return [];
    const targetHost = new URL(normalizedTargetUrl).hostname;
    if (
      source.companyDomain &&
      !isSameOrSubdomain(targetHost, source.companyDomain) &&
      !isKnownAtsHost(targetHost)
    ) {
      throw new JobCollectionError(
        "UNSUPPORTED_ATS",
        "Career page URL is not an official company domain or supported recruiting platform",
        { url: normalizedTargetUrl }
      );
    }

    const firstResponse = await safeFetchText(targetUrl, {
      allowedContentTypes: ["text/html"],
      maxBytes: 2 * 1024 * 1024,
    });

    const ats = detectAts({ url: firstResponse.url, html: firstResponse.text });
    if (ats) return [];

    const jobs = await collectFlexJobPostings(firstResponse.text, source, firstResponse.url);
    if (jobs.length > 0) return jobs;

    jobs.push(...await collectNinehireJobPostings(firstResponse.text, source, firstResponse.url));
    if (jobs.length > 0) return jobs;

    jobs.push(...extractJsonLdJobPostings(firstResponse.text, source, firstResponse.url));
    jobs.push(...extractGreetingHrJobPostings(firstResponse.text, source, firstResponse.url));
    if (jobs.length > 0) return jobs;

    jobs.push(...extractStructuredHtmlJobCards(firstResponse.text, source, firstResponse.url));
    if (jobs.length > 0) return enrichCompanyJobCards(jobs, source, firstResponse.url);

    const links = extractJobLinks(firstResponse.text, firstResponse.url, source.companyDomain);

    for (const link of links.slice(0, 10)) {
      try {
        const response = await safeFetchText(link, {
          allowedContentTypes: ["text/html"],
          maxBytes: 2 * 1024 * 1024,
        });
        jobs.push(...extractJsonLdJobPostings(response.text, source, response.url));
        const fallback = createFallbackJobFromPage(response.text, response.url, source);
        if (fallback) jobs.push(fallback);
      } catch {
        continue;
      }
    }

    if (jobs.length === 0) {
      const fallback = createFallbackJobFromPage(firstResponse.text, firstResponse.url, source);
      if (fallback) jobs.push(fallback);
    }

    if (jobs.length === 0) {
      throw new JobCollectionError("HTML_PARSE_FAILED", "No job postings found in HTML", {
        url: firstResponse.url,
      });
    }

    const deduped = new Map<string, NormalizedJobPosting>();
    for (const job of jobs) {
      const key = normalizeUrl(job.sourceUrl) || `${job.companyName}:${job.title}`;
      deduped.set(key, job);
    }

    return Array.from(deduped.values());
  },
};
