import type { JobCollector, JobSource, NormalizedJobPosting } from "@/lib/jobs/types";
import { cleanCompanyJobCardTitle, enrichCompanyJobCards } from "@/lib/jobs/collectors/html";
import { extractJsonLdJobPostings } from "@/lib/jobs/collectors/jsonLd";
import { inferJobStatus, parseJobDate } from "@/lib/jobs/normalization/date";
import { normalizeText } from "@/lib/jobs/normalization/text";
import { normalizeUrl } from "@/lib/jobs/normalization/url";
import { JobCollectionError, assertSafeExternalUrl } from "@/lib/jobs/security/urlSafety";

type PlaywrightModule = typeof import("playwright");

export type RenderedJobCard = {
  externalId: string;
  title: string;
  department: string;
  category: string;
  experienceLevel: string;
  employmentType: string;
  period: string;
  text: string;
};

type GenericRenderedJobCard = {
  externalId: string;
  title: string;
  sourceUrl: string;
  period: string;
  text: string;
};

const NAVER_RENDERED_LABELS = {
  department: "\uBAA8\uC9D1 \uBD80\uC11C",
  category: "\uBAA8\uC9D1 \uBD84\uC57C",
  experienceLevel: "\uBAA8\uC9D1 \uACBD\uB825",
  employmentType: "\uADFC\uB85C \uC870\uAC74",
  period: "\uBAA8\uC9D1 \uAE30\uAC04",
} as const;

const NON_JOB_RENDERED_TEXT_PATTERNS = [
  /chrome\s+\uBE0C\uB77C\uC6B0\uC800/i,
  /edge\s+\uBE0C\uB77C\uC6B0\uC800/i,
  /\uBE0C\uB77C\uC6B0\uC800.{0,40}\uCD5C\uC801\uD654/i,
  /\uCD5C\uC801\uD654.{0,20}\uC788\uC2B5\uB2C8\uB2E4/i,
  /^\uC751\uC2DC\uC790\uACA9$/i,
  /\uC9C1\uBB34\s*\uC18C\uAC1C/i,
  /\uB2E4\uC591\uD55C\s*\uBD84\uC57C\uC758\s*\uC9C1\uBB34/i,
  /internet\s+explorer/i,
  /browser.{0,40}(?:optimized|compatib)/i,
] as const;

function looksLikeNonJobRenderedText(value: string) {
  const text = normalizeText(value, 1500);
  return NON_JOB_RENDERED_TEXT_PATTERNS.some((pattern) => pattern.test(text));
}

function extractField(text: string, label: string, nextLabels: string[]) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedNext = nextLabels.map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(
    `${escapedLabel}\\s*([\\s\\S]*?)(?:${escapedNext.join("|")}|$)`,
    "i"
  );
  return normalizeText(text.match(pattern)?.[1], 300);
}

function getPeriodEndDate(period: string) {
  const matches = period.match(/\d{4}[.-]\d{1,2}[.-]\d{1,2}/g);
  return parseJobDate(matches?.at(-1));
}

function buildRenderedJobSourceUrl(pageUrl: string, externalId: string) {
  if (!externalId) return pageUrl;
  const separator = pageUrl.includes("?") ? "&" : "?";
  return `${pageUrl}${separator}postingId=${encodeURIComponent(externalId)}`;
}

export function mapRenderedCardsToJobs(
  cards: RenderedJobCard[],
  source: JobSource,
  pageUrl: string
): NormalizedJobPosting[] {
  const jobs: NormalizedJobPosting[] = [];

  for (const card of cards) {
    const title = cleanCompanyJobCardTitle(normalizeText(card.title, 300));
    const deadline = getPeriodEndDate(card.period);
    const externalId = normalizeText(card.externalId, 120);
    const sourceUrl = buildRenderedJobSourceUrl(pageUrl, externalId);

    if (!title || !card.period) continue;

    jobs.push({
      provider: "PLAYWRIGHT",
      sourceName: "Rendered careers page",
      sourceUrl,
      externalId,
      companyName: source.companyName,
      companyDomain: source.companyDomain,
      title,
      jobCategory: card.category || card.department,
      employmentType: card.employmentType,
      experienceLevel: card.experienceLevel,
      recruitmentType: card.department,
      location: "",
      responsibilities: [],
      requirements: [],
      preferredQualifications: [],
      skills: [],
      descriptionText: normalizeText(card.text, 4000),
      postedAt: undefined,
      deadline,
      status: inferJobStatus(deadline),
      applicationUrl: pageUrl,
    });
  }

  return jobs;
}

export function mapGenericRenderedCardsToJobs(
  cards: GenericRenderedJobCard[],
  source: JobSource,
  pageUrl: string
): NormalizedJobPosting[] {
  const jobs: NormalizedJobPosting[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const title = cleanCompanyJobCardTitle(normalizeText(card.title, 300));
    const text = normalizeText(card.text, 4000);
    const rawSourceUrl = normalizeUrl(card.sourceUrl) || pageUrl;
    if (
      !title ||
      looksLikeNonJobRenderedText(title) ||
      looksLikeNonJobRenderedText(`${title}\n${text}`)
    ) {
      continue;
    }
    const deadline = getPeriodEndDate(card.period || text);
    const externalId =
      normalizeUrl(card.externalId) || (rawSourceUrl === pageUrl ? title : rawSourceUrl);
    const sourceUrl =
      rawSourceUrl === pageUrl && externalId
        ? buildRenderedJobSourceUrl(pageUrl, externalId)
        : rawSourceUrl;
    const key = `${sourceUrl}:${title}`;
    if (seen.has(key)) continue;
    seen.add(key);

    jobs.push({
      provider: "PLAYWRIGHT",
      sourceName: "Playwright",
      sourceUrl,
      normalizedSourceUrl: normalizeUrl(sourceUrl),
      externalId: normalizeText(externalId, 180),
      companyName: source.companyName,
      companyDomain: source.companyDomain,
      title,
      jobCategory: "",
      employmentType: normalizeText(
        text.match(/\uC815\uADDC\uC9C1|\uACC4\uC57D\uC9C1|\uC778\uD134|full[-\s]?time|contract|intern/i)?.[0],
        80
      ),
      experienceLevel: normalizeText(
        text.match(/\uC2E0\uC785|\uACBD\uB825\s*\d*[~\-\d]*\s*\uB144?|\uACBD\uB825\uBB34\uAD00|junior|senior|experienced/i)?.[0],
        120
      ),
      recruitmentType: "",
      location: "",
      responsibilities: [],
      requirements: [],
      preferredQualifications: [],
      skills: [],
      descriptionText: text,
      postedAt: undefined,
      deadline,
      status: deadline ? inferJobStatus(deadline) : "ACTIVE",
      applicationUrl: sourceUrl,
    });
  }

  return jobs;
}

export const playwrightCollector: JobCollector = {
  name: "PLAYWRIGHT",
  supports(source: JobSource) {
    return Boolean(source.careerPageUrl);
  },
  async collect(source: JobSource): Promise<NormalizedJobPosting[]> {
    const targetUrl = source.careerPageUrl;
    if (!targetUrl) return [];
    const safeUrl = await assertSafeExternalUrl(targetUrl);
    let playwright: PlaywrightModule;
    try {
      playwright = await import("playwright");
    } catch {
      throw new JobCollectionError("PLAYWRIGHT_FAILED", "Playwright package is not available", {
        url: safeUrl,
      });
    }

    const browser = await playwright.chromium.launch({ headless: true });
    try {
      const context = await browser.newContext({
        serviceWorkers: "block",
        userAgent: process.env.JOB_COLLECTOR_USER_AGENT || "REVIEW-Capstone-JobCollector/1.0",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      await page.route("**/*", async (route) => {
        const resourceType = route.request().resourceType();
        if (["image", "media", "font"].includes(resourceType)) {
          await route.abort();
          return;
        }
        try {
          await assertSafeExternalUrl(route.request().url());
          await route.continue();
        } catch {
          await route.abort();
        }
      });
      await page.goto(safeUrl, { waitUntil: "networkidle", timeout: 15000 });
      await page.waitForTimeout(1500);
      const html = await page.content();
      const jsonLdJobs = extractJsonLdJobPostings(html, source, safeUrl);
      const renderedCards = await page.evaluate((labels) => {
        return Array.from(document.querySelectorAll("a.card_link, a[href]"))
          .map((element) => {
            const text = (element.textContent || "").replace(/\s+/g, " ").trim();
            const html = element.outerHTML || "";
            const externalId =
              html.match(/show\(['"]([^'"]+)['"]\)/)?.[1] ||
              element.getAttribute("data-id") ||
              "";
            const title =
              element.querySelector("h1,h2,h3,h4,.card_title")?.textContent?.trim() ||
              text.split(` ${labels.department} `)[0] ||
              "";

            return {
              externalId,
              title,
              department: "",
              category: "",
              experienceLevel: "",
              employmentType: "",
              period: "",
              text,
            };
          })
          .filter((item) => item.title && item.text.includes(labels.period))
          .slice(0, 40);
      }, NAVER_RENDERED_LABELS);
      const genericCards = (await page.evaluate(`
        (() => {
          const selectors = [
            "a[href]",
            "tr",
            "li",
            "article",
            "[class*='job']",
            "[class*='recruit']",
            "[class*='position']",
            "[class*='posting']",
            "[class*='announce']"
          ].join(",");
          const looksLikeJob = (value) =>
            /\\uCC44\\uC6A9|\\uBAA8\\uC9D1|\\uACBD\\uB825|\\uC2E0\\uC785|\\uC815\\uADDC\\uC9C1|\\uACC4\\uC57D\\uC9C1|\\uC778\\uD134|career|recruit|apply|job|D-(?:\\d+|day)|\\d{4}[.\\-/]\\d{1,2}[.\\-/]\\d{1,2}/i.test(value);
          const getTitle = (element, text) => {
            const titleElement = element.querySelector("h1,h2,h3,h4,strong,b,a");
            const title = (titleElement?.textContent || "").replace(/\\s+/g, " ").trim();
            if (title && title.length >= 4 && title.length <= 180) return title;
            return text
              .split(/\\n| {2,}/)
              .map((line) => line.replace(/\\s+/g, " ").trim())
              .find((line) => line.length >= 4 && line.length <= 180) || "";
          };

          return Array.from(document.querySelectorAll(selectors))
            .map((element) => {
              const text = (element.textContent || "").replace(/\\s+/g, " ").trim();
              if (text.length < 30 || text.length > 1600 || !looksLikeJob(text)) return null;
              if (!/\\d{4}[.\\-/]\\d{1,2}[.\\-/]\\d{1,2}|D-(?:\\d+|day)|\\uC0C1\\uC2DC|\\uCC44\\uC6A9\\s*\\uC911/i.test(text)) {
                return null;
              }
              const anchor =
                element instanceof HTMLAnchorElement
                  ? element
                  : element.querySelector("a[href]");
              const href = anchor instanceof HTMLAnchorElement ? anchor.href : location.href;
              const title = getTitle(element, text);
              if (!title || /^(\\uCC44\\uC6A9|\\uCC44\\uC6A9\\uACF5\\uACE0|\\uC9C0\\uC6D0\\uD558\\uAE30|\\uC0C1\\uC138\\uBCF4\\uAE30|new|more|view|apply)$/i.test(title)) {
                return null;
              }
              return {
                externalId: href || title,
                title,
                sourceUrl: href || location.href,
                period: text,
                text
              };
            })
            .filter(Boolean)
            .slice(0, 80);
        })()
      `)) as GenericRenderedJobCard[];
      const renderedJobs = mapRenderedCardsToJobs(
        renderedCards.map((card) => ({
          ...card,
          department: extractField(card.text, NAVER_RENDERED_LABELS.department, [
            NAVER_RENDERED_LABELS.category,
            NAVER_RENDERED_LABELS.experienceLevel,
            NAVER_RENDERED_LABELS.employmentType,
            NAVER_RENDERED_LABELS.period,
          ]),
          category: extractField(card.text, NAVER_RENDERED_LABELS.category, [
            NAVER_RENDERED_LABELS.experienceLevel,
            NAVER_RENDERED_LABELS.employmentType,
            NAVER_RENDERED_LABELS.period,
          ]),
          experienceLevel: extractField(card.text, NAVER_RENDERED_LABELS.experienceLevel, [
            NAVER_RENDERED_LABELS.employmentType,
            NAVER_RENDERED_LABELS.period,
          ]),
          employmentType: extractField(card.text, NAVER_RENDERED_LABELS.employmentType, [
            NAVER_RENDERED_LABELS.period,
          ]),
          period: extractField(card.text, NAVER_RENDERED_LABELS.period, ["Share", "Save"]),
        })),
        source,
        safeUrl
      );
      const jobs = [
        ...jsonLdJobs,
        ...renderedJobs,
        ...mapGenericRenderedCardsToJobs(
          genericCards.filter((card): card is GenericRenderedJobCard => Boolean(card)),
          source,
          safeUrl
        ),
      ];
      await context.close();
      if (jobs.length === 0) {
        throw new JobCollectionError("PLAYWRIGHT_FAILED", "No JobPosting data after rendering", {
          url: safeUrl,
        });
      }
      const detailUrls = new Set(jsonLdJobs.map(job => normalizeUrl(job.sourceUrl)));
      const remaining = jobs.slice(jsonLdJobs.length).filter(job => !detailUrls.has(normalizeUrl(job.sourceUrl)));
      const enriched = [...jsonLdJobs, ...await enrichCompanyJobCards(remaining, source, safeUrl)];
      return enriched.map((job) => ({ ...job, provider: "PLAYWRIGHT", sourceName: "Playwright" }));
    } finally {
      await browser.close();
    }
  },
};
