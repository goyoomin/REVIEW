import { load } from "cheerio";

import type { AtsDetectionResult } from "@/lib/jobs/discovery/atsDetector";
import { detectAts, isKnownAtsHost } from "@/lib/jobs/discovery/atsDetector";
import { canFetchByRobots } from "@/lib/jobs/discovery/robots";
import { discoverSitemapUrls } from "@/lib/jobs/discovery/sitemap";
import { normalizeUrl, isSameOrSubdomain } from "@/lib/jobs/normalization/url";
import { JobCollectionError, safeFetchText } from "@/lib/jobs/security/urlSafety";
import type { JobDiscoveryMetrics } from "@/lib/jobs/types";

const CAREER_PATHS = [
  "/careers",
  "/career",
  "/jobs",
  "/job",
  "/recruit",
  "/rcrt/list.do",
  "/recruitment",
  "/recruiting",
  "/recruit/list",
  "/recruit/list.do",
  "/recruit/jobs",
  "/recruit/apply",
  "/recruitment/list",
  "/career/list",
  "/careers/jobs",
  "/careers/job-list",
  "/jobs/list",
  "/careers/job",
  "/ko/careers",
  "/ko/recruit",
  "/kr/careers",
  "/kr/recruit",
  "/company/recruit",
  "/hr/recruit",
  "/join",
  "/join-us",
  "/employment",
  "/talent",
  "/people",
  "/hr",
  "/apply",
] as const;

const CAREER_KEYWORDS = [
  "\uCC44\uC6A9",
  "\uCC44\uC6A9\uACF5\uACE0",
  "\uC778\uC7AC\uCC44\uC6A9",
  "\uC778\uC7AC\uC0C1",
  "\uC785\uC0AC\uC9C0\uC6D0",
  "\uBAA8\uC9D1",
  "\uC9C1\uBB34",
  "채용",
  "채용공고",
  "인재채용",
  "인재영입",
  "입사지원",
  "careers",
  "career",
  "jobs",
  "job",
  "recruit",
  "recruitment",
  "join us",
  "join our team",
  "work with us",
  "talent",
  "employment",
] as const;

// Verified official group recruiting portals used by Korean listed companies.
// They are only queued as candidates for matching corporate root domains.
const KNOWN_GROUP_CAREER_PAGES: Record<string, string[]> = {
  "cjlogistics.com": [
    "https://recruit.cj.net/recruit/ko/main/main/main.fo?COUNTRY_CD=KOR",
    "https://recruit.cj.net/recruit/ko/recruit/recruit/list.fo",
  ],
  "doosancorp.co.kr": [
    "https://career.doosan.com/dsp/sa/RecList.jsp",
    "https://career.doosan.com/front/index.jsp",
    "https://jobs.doosan.com/?locale=ko_KR",
  ],
  "kia.co.kr": [
    "https://career.kia.com/job/jobs.kc",
    "https://career.kia.com/apply/applyList.kc",
  ],
  "lotteins.co.kr": [
    "https://www.lotteins.recruiter.co.kr/app/jobnotice/list",
    "https://recruit.lotte.co.kr/apply/announcement",
  ],
  "norooholdings.co.kr": [
    "https://www.norooholdings.com/recruit/?B_Name=recruit&b_dir=bbs&b_url=re_list&category=1&pIdx=re_notice",
    "https://www.norooholdings.com/recruit/",
  ],
  "samsungcnt.co.kr": [
    "https://www.samsungcareers.com/subsid/detail/B12?lang=ko",
    "https://rnc.samsungcnt.com/careers/apply/new/index.html",
  ],
  "samyang.com": [
    "https://www.samyang.com/kr/careers/recruitment/list",
    "https://www.samyang.com/kr/careers/job-introduction/list",
  ],
  "yuhan.co.kr": [
    "https://www.yuhan.co.kr/Recruits/Recruit/",
    "https://www.yuhan.co.kr/Recruits/Recruit/List/",
  ],
};

export type CareerPageDiscoveryResult = {
  careerPageUrl?: string;
  ats?: AtsDetectionResult;
  checkedUrls: number;
  errors: string[];
  metrics: JobDiscoveryMetrics;
};

function getPositiveIntegerEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function scoreCareerUrl(value: string) {
  let text = value.toLowerCase();
  try {
    text = decodeURIComponent(value).toLowerCase();
  } catch {
    text = value.toLowerCase();
  }
  return CAREER_KEYWORDS.reduce(
    (score, keyword) => score + (text.includes(keyword.toLowerCase()) ? 1 : 0),
    0
  );
}

function isAllowedCandidateUrl(candidate: string, homepageUrl: string) {
  const normalizedCandidate = normalizeUrl(candidate, homepageUrl);
  if (!normalizedCandidate) return false;
  const candidateHost = new URL(normalizedCandidate).hostname;
  const rootHost = new URL(homepageUrl).hostname.replace(/^www\./i, "");
  const normalizedCandidateHost = candidateHost.replace(/^www\./i, "");
  return (
    isSameOrSubdomain(normalizedCandidateHost, rootHost) ||
    isSameOrSubdomain(rootHost, normalizedCandidateHost) ||
    isKnownAtsHost(candidateHost)
  );
}

function getKnownGroupCareerPageCandidates(rootHost: string) {
  return KNOWN_GROUP_CAREER_PAGES[rootHost] ?? [];
}

function extractCandidateLinks(html: string, pageUrl: string, homepageUrl: string) {
  const $ = load(html);
  const candidates = new Map<string, number>();

  const addCandidate = (href: string, label = "") => {
    const text = label.trim().toLowerCase();
    const normalized = normalizeUrl(href, pageUrl);
    const score = scoreCareerUrl(normalized) + scoreCareerUrl(text);
    if (score <= 0) return;
    if (!isAllowedCandidateUrl(normalized, homepageUrl)) return;
    candidates.set(normalized, Math.max(candidates.get(normalized) ?? 0, score));
  };

  $("a[href], area[href]").each((_, element) => {
    addCandidate(String($(element).attr("href") ?? ""), $(element).text());
  });

  $("iframe[src], link[href]").each((_, element) => {
    addCandidate(String($(element).attr("src") ?? $(element).attr("href") ?? ""));
  });

  $("meta[http-equiv]").each((_, element) => {
    const httpEquiv = String($(element).attr("http-equiv") ?? "").toLowerCase();
    if (httpEquiv !== "refresh") return;
    const content = String($(element).attr("content") ?? "");
    const refreshUrl = content.match(/url\s*=\s*([^;]+)/i)?.[1];
    if (refreshUrl) addCandidate(refreshUrl);
  });

  $("[onclick], [data-url], [data-href], [data-link]").each((_, element) => {
    for (const attr of ["onclick", "data-url", "data-href", "data-link"]) {
      const value = String($(element).attr(attr) ?? "");
      if (value) addCandidate(value, $(element).text());
    }
  });

  const scriptUrlPattern = /https?:\/\/[^\s"'<>\\)]+|\/[a-z0-9_./?=&%-]*(?:career|careers|job|jobs|recruit|apply|채용)[a-z0-9_./?=&%-]*/gi;
  for (const rawScript of $("script").map((_, element) => $(element).html() ?? "").get()) {
    for (const match of rawScript.matchAll(scriptUrlPattern)) {
      addCandidate(match[0]);
    }
  }

  return Array.from(candidates.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([url]) => url);
}

async function inspectCareerCandidate(
  url: string,
  homepageUrl: string,
  metrics: JobDiscoveryMetrics
) {
  const robots = await canFetchByRobots(url);
  if (!robots.ok) {
    throw new JobCollectionError("ROBOTS_BLOCKED", "robots.txt disallows this career candidate", {
      url,
    });
  }
  metrics.robotsAllowedCount = (metrics.robotsAllowedCount ?? 0) + 1;

  const response = await safeFetchText(url, {
    timeoutMs: getPositiveIntegerEnv("JOB_CAREER_DISCOVERY_TIMEOUT_MS", 10000),
    maxBytes: 1024 * 1024,
    allowedContentTypes: ["text/html"],
  });
  metrics.officialHomepageRequestSuccessCount =
    (metrics.officialHomepageRequestSuccessCount ?? 0) + 1;
  const ats = detectAts({ url: response.url, html: response.text });
  const text = load(response.text)("body").text().toLowerCase();
  const score = scoreCareerUrl(response.url) + scoreCareerUrl(text);
  const links = extractCandidateLinks(response.text, response.url, homepageUrl);
  metrics.careerCandidateCount =
    (metrics.careerCandidateCount ?? 0) + links.length;

  if (ats) {
    metrics.atsDetectionCount = (metrics.atsDetectionCount ?? 0) + 1;
    return {
      careerPageUrl: response.url,
      ats,
      links,
      score,
    };
  }

  if (score > 0) {
    return {
      careerPageUrl: response.url,
      links,
      score,
    };
  }

  return null;
}

function isGenericCareerLanding(value: string) {
  const url = new URL(value);
  const path = url.pathname.replace(/\/+$/g, "").toLowerCase();
  return path === "" || path === "/main.do" || path === "/index.do" || path === "/index.html";
}

export async function discoverCareerPage(
  homepageUrl: string,
  options: { maxPages?: number; seedUrls?: string[] } = {}
): Promise<CareerPageDiscoveryResult> {
  const normalizedHomepage = normalizeUrl(homepageUrl);
  const errors: string[] = [];
  const metrics: JobDiscoveryMetrics = {
    officialHomepageRequestSuccessCount: 0,
    robotsAllowedCount: 0,
    careerCandidateCount: 0,
    atsDetectionCount: 0,
  };
  if (!normalizedHomepage) {
    return { checkedUrls: 0, errors: ["homepage URL is invalid"], metrics };
  }

  const maxPages =
    options.maxPages ?? getPositiveIntegerEnv("JOB_CAREER_DISCOVERY_MAX_PAGES", 16);
  const homepage = new URL(normalizedHomepage);
  const queue: string[] = [];
  const queued = new Set<string>();
  const seen = new Set<string>();
  const rootHost = homepage.hostname.replace(/^www\./i, "");

  const enqueue = (value: string, front = false) => {
    const normalized = normalizeUrl(value);
    if (!normalized || queued.has(normalized) || seen.has(normalized)) return;
    queued.add(normalized);
    if (front) {
      queue.unshift(normalized);
    } else {
      queue.push(normalized);
    }
  };

  enqueue(normalizedHomepage);
  for (const item of (options.seedUrls ?? []).slice().reverse()) {
    enqueue(item, true);
  }
  getKnownGroupCareerPageCandidates(rootHost)
    .slice()
    .reverse()
    .forEach((item) => enqueue(item, true));
  for (const subdomain of ["recruit", "careers", "career", "jobs"]) {
    enqueue(normalizeUrl(`https://${subdomain}.${rootHost}/`));
  }
  for (const path of CAREER_PATHS) {
    enqueue(normalizeUrl(path, homepage.origin));
  }

  const sitemapUrls = await discoverSitemapUrls(normalizedHomepage, { maxUrls: 120 });
  sitemapUrls
    .filter((item) => scoreCareerUrl(item) > 0)
    .sort((a, b) => scoreCareerUrl(b) - scoreCareerUrl(a))
    .slice(0, 20)
    .forEach((item) => enqueue(item));

  let checkedUrls = 0;

  while (queue.length > 0 && checkedUrls < maxPages) {
    const current = queue.shift();
    if (!current) break;
    if (seen.has(current)) continue;
    seen.add(current);
    checkedUrls += 1;

    try {
      const inspected = await inspectCareerCandidate(current, normalizedHomepage, metrics);
      if (!inspected) continue;
      inspected.links
        .slice(0, 20)
        .reverse()
        .forEach((item) => enqueue(item, true));
      if (inspected.ats || scoreCareerUrl(inspected.careerPageUrl) > 0) {
        if (
          !inspected.ats &&
          inspected.links.length > 0 &&
          isGenericCareerLanding(inspected.careerPageUrl)
        ) {
          continue;
        }

        return {
          careerPageUrl: inspected.careerPageUrl,
          ats: inspected.ats,
          checkedUrls,
          errors,
          metrics,
        };
      }
    } catch (error) {
      if (error instanceof JobCollectionError) {
        errors.push(
          `${error.code}: ${error.message}${error.url ? ` (${error.url})` : ""}`
        );
      } else {
        errors.push(error instanceof Error ? error.message : "career page inspection failed");
      }
    }
  }

  return { checkedUrls, errors, metrics };
}
