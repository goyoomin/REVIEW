import AdmZip from "adm-zip";

import connectDB from "@/lib/mongodb";
import { COMPANY_JOB_SYNC_CONFIG } from "@/lib/config/jobs";
import { normalizeText } from "@/lib/jobs/normalization/text";
import { getDomainFromUrl, normalizeUrl } from "@/lib/jobs/normalization/url";
import { safeFetchText } from "@/lib/jobs/security/urlSafety";
import JobCompany from "@/models/JobCompany";
import type { JobDiscoveryMetrics } from "@/lib/jobs/types";

type OpenDartCorpCodeItem = {
  corp_code: string;
  corp_name: string;
  stock_code: string;
};

type OpenDartCompanyResponse = {
  status?: string;
  message?: string;
  corp_name?: string;
  stock_name?: string;
  stock_code?: string;
  corp_cls?: string;
  hm_url?: string;
  induty_code?: string;
};

type CompanyDiscoveryCandidate = {
  opendartCorpCode: string;
  companyName: string;
  stockCode: string;
  industryCode: string;
  officialHomepageUrl: string;
  normalizedDomain: string;
  priorityScore: number;
};

export type OpenDartCompanyDiscoveryResult = {
  companies: Array<{
    opendartCorpCode: string;
    companyName: string;
    stockCode: string;
    industryCode: string;
    officialHomepageUrl: string;
    normalizedDomain: string;
    priorityScore: number;
  }>;
  metrics: JobDiscoveryMetrics;
};

function getPositiveIntegerEnv(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function getXmlValue(xml: string, tagName: string) {
  const pattern = new RegExp(`<${tagName}>\\s*([\\s\\S]*?)\\s*<\\/${tagName}>`, "i");
  return normalizeText(xml.match(pattern)?.[1]);
}

function parseCorpCodeXml(xml: string): OpenDartCorpCodeItem[] {
  const items: OpenDartCorpCodeItem[] = [];
  const pattern = /<list>\s*([\s\S]*?)\s*<\/list>/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(xml))) {
    const stockCode = getXmlValue(match[1], "stock_code");
    if (!stockCode) continue;
    items.push({
      corp_code: getXmlValue(match[1], "corp_code"),
      corp_name: getXmlValue(match[1], "corp_name"),
      stock_code: stockCode,
    });
  }

  return items.filter((item) => item.corp_code && item.corp_name);
}

function normalizeHomepageUrl(value: unknown) {
  const text = normalizeText(value, 500).replace(/\s+/g, "");
  if (!text) return "";

  const direct = normalizeUrl(text);
  if (direct) return direct;

  if (!/^https?:\/\//i.test(text)) {
    return normalizeUrl(`https://${text}`) || normalizeUrl(`http://${text}`);
  }

  return "";
}

const TECHNOLOGY_INDUSTRY_CODE_PREFIXES = [
  "26",
  "58",
  "59",
  "60",
  "61",
  "62",
  "63",
] as const;

const TECHNOLOGY_KEYWORDS = [
  "ai",
  "cloud",
  "data",
  "digital",
  "electronics",
  "game",
  "games",
  "information",
  "internet",
  "network",
  "platform",
  "semiconductor",
  "software",
  "solution",
  "system",
  "systems",
  "tech",
  "technology",
  "\uAC8C\uC784",
  "\uB124\uD2B8\uC6CC\uD06C",
  "\uB370\uC774\uD130",
  "\uB514\uC9C0\uD138",
  "\uBC18\uB3C4\uCCB4",
  "\uC18C\uD504\uD2B8",
  "\uC194\uB8E8\uC158",
  "\uC2DC\uC2A4\uD15C",
  "\uC804\uC790",
  "\uC815\uBCF4",
  "\uD074\uB77C\uC6B0\uB4DC",
  "\uD1B5\uC2E0",
  "\uD50C\uB7AB\uD3FC",
  "\uD14C\uD06C",
] as const;

function scoreCompanyForJobSync(candidate: {
  companyName: string;
  stockName?: string;
  homepageUrl: string;
  industryCode: string;
}) {
  const haystack = `${candidate.companyName} ${candidate.stockName ?? ""} ${candidate.homepageUrl}`
    .toLowerCase();
  let score = 0;

  if (candidate.homepageUrl.startsWith("https://")) score += 5;

  if (
    candidate.industryCode &&
    TECHNOLOGY_INDUSTRY_CODE_PREFIXES.some((prefix) =>
      candidate.industryCode.startsWith(prefix)
    )
  ) {
    score += 80;
  }

  for (const keyword of TECHNOLOGY_KEYWORDS) {
    if (haystack.includes(keyword.toLowerCase())) score += 8;
  }

  if (haystack.includes("recruit") || haystack.includes("career") || haystack.includes("job")) {
    score += 10;
  }

  return score;
}

async function fetchOpenDartCorpCodes(apiKey: string) {
  const urls = [
    `https://engopendart.fss.or.kr/engapi/corpCode.xml?crtfc_key=${encodeURIComponent(apiKey)}`,
    `https://opendart.fss.or.kr/api/corpCode.xml?crtfc_key=${encodeURIComponent(apiKey)}`,
  ];
  let response: Response | null = null;
  let lastError = "";

  for (const url of urls) {
    try {
      const nextResponse = await fetch(url, {
        headers: {
          "User-Agent": process.env.JOB_COLLECTOR_USER_AGENT || "REVIEW-Capstone-JobCollector/1.0",
        },
      });

      if (nextResponse.ok) {
        response = nextResponse;
        break;
      }

      lastError = `OpenDART corpCode request failed: ${nextResponse.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "OpenDART corpCode request failed";
    }
  }

  if (!response) {
    throw new Error(lastError || "OpenDART corpCode request failed");
  }

  const body = Buffer.from(await response.arrayBuffer());
  const zip = new AdmZip(body);
  const entry = zip.getEntries().find((item) => item.entryName.toLowerCase().endsWith(".xml"));
  if (!entry) {
    throw new Error("OpenDART corpCode response did not include XML");
  }

  return parseCorpCodeXml(entry.getData().toString("utf8"));
}

async function fetchOpenDartCompany(apiKey: string, corpCode: string) {
  const urls = [
    `https://engopendart.fss.or.kr/engapi/company.json?crtfc_key=${encodeURIComponent(
      apiKey
    )}&corp_code=${encodeURIComponent(corpCode)}`,
    `https://opendart.fss.or.kr/api/company.json?crtfc_key=${encodeURIComponent(
      apiKey
    )}&corp_code=${encodeURIComponent(corpCode)}`,
  ];
  let lastError = "";

  for (const url of urls) {
    try {
      const response = await safeFetchText(url, {
        allowedContentTypes: ["application/json", "text/plain"],
        timeoutMs: 10000,
        maxBytes: 512 * 1024,
      });
      return JSON.parse(response.text) as OpenDartCompanyResponse;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "OpenDART company request failed";
    }
  }

  throw new Error(lastError || "OpenDART company request failed");
}

export async function discoverCompaniesFromOpenDart() {
  const apiKey = process.env.OPENDART_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENDART_API_KEY is required for company discovery");
  }

  const limit = getPositiveIntegerEnv(
    "JOB_SYNC_COMPANY_LIMIT",
    COMPANY_JOB_SYNC_CONFIG.defaultCompanyLimit
  );
  const poolLimit = getPositiveIntegerEnv(
    "JOB_DISCOVERY_COMPANY_POOL_LIMIT",
    Math.max(limit * 10, 500)
  );
  const scanLimit = getPositiveIntegerEnv(
    "JOB_DISCOVERY_CORP_SCAN_LIMIT",
    Math.max(limit * 50, 2500)
  );
  const offset = getPositiveIntegerEnv("JOB_SYNC_OFFSET", 0);
  const batchSize = getPositiveIntegerEnv("JOB_SYNC_BATCH_SIZE", scanLimit);
  const corpCodes = (await fetchOpenDartCorpCodes(apiKey)).sort((a, b) =>
    a.stock_code.localeCompare(b.stock_code)
  );
  const candidateEnd = Math.min(offset + Math.min(batchSize, scanLimit), corpCodes.length);
  const candidates = corpCodes.slice(offset, candidateEnd);
  const discovered: CompanyDiscoveryCandidate[] = [];
  const metrics: JobDiscoveryMetrics = {
    openDartListedCompanyCount: corpCodes.length,
    openDartCompanyCheckedCount: 0,
    jobCompanyUpsertedCount: 0,
    officialHomepageFoundCount: 0,
  };

  await connectDB();

  for (const corp of candidates) {
    metrics.openDartCompanyCheckedCount = (metrics.openDartCompanyCheckedCount ?? 0) + 1;

    try {
      const company = await fetchOpenDartCompany(apiKey, corp.corp_code);
      if (company.status && company.status !== "000") continue;
      const homepage = normalizeHomepageUrl(company.hm_url);
      if (!homepage) continue;
      metrics.officialHomepageFoundCount = (metrics.officialHomepageFoundCount ?? 0) + 1;
      const domain = getDomainFromUrl(homepage);
      if (!domain) continue;

      const doc = {
        opendartCorpCode: corp.corp_code,
        companyName: normalizeText(company.corp_name || corp.corp_name, 300),
        stockCode: normalizeText(company.stock_code || corp.stock_code, 20),
        industryCode: normalizeText(company.induty_code, 20),
        officialHomepageUrl: homepage,
        normalizedDomain: domain,
        priorityScore: 0,
      };
      doc.priorityScore = scoreCompanyForJobSync({
        companyName: doc.companyName,
        stockName: normalizeText(company.stock_name, 300),
        homepageUrl: doc.officialHomepageUrl,
        industryCode: doc.industryCode,
      });

      discovered.push(doc);
      if (discovered.length > poolLimit * 2) {
        discovered.sort(
          (a, b) => b.priorityScore - a.priorityScore || a.stockCode.localeCompare(b.stockCode)
        );
        discovered.length = poolLimit;
      }
    } catch {
      continue;
    }
  }

  const selected = discovered
    .sort((a, b) => b.priorityScore - a.priorityScore || a.stockCode.localeCompare(b.stockCode))
    .slice(0, limit);

  for (const doc of selected) {
    await JobCompany.collection.updateOne(
      { opendartCorpCode: doc.opendartCorpCode },
      {
        $set: doc,
        $setOnInsert: {
          active: false,
          discoveryStatus: "PENDING",
          createdAt: new Date(),
        },
      },
      { upsert: true }
    );
    metrics.jobCompanyUpsertedCount = (metrics.jobCompanyUpsertedCount ?? 0) + 1;
  }

  return {
    companies: selected,
    metrics,
  } satisfies OpenDartCompanyDiscoveryResult;
}
