import { safeFetchText } from "@/lib/jobs/security/urlSafety";
import { normalizeUrl } from "@/lib/jobs/normalization/url";

const MAX_SITEMAP_URLS = 300;

function extractLocValues(xml: string) {
  const values: string[] = [];
  const pattern = /<loc>\s*([^<]+?)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(xml))) {
    values.push(match[1].trim());
  }

  return values;
}

export async function discoverSitemapUrls(
  homepageUrl: string,
  options: { timeoutMs?: number; userAgent?: string; maxUrls?: number } = {}
) {
  const homepage = new URL(homepageUrl);
  const sitemapUrl = `${homepage.origin}/sitemap.xml`;
  const maxUrls = options.maxUrls ?? MAX_SITEMAP_URLS;
  const queue = [sitemapUrl];
  const seen = new Set<string>();
  const result = new Set<string>();

  while (queue.length > 0 && result.size < maxUrls) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);

    try {
      const response = await safeFetchText(current, {
        timeoutMs: options.timeoutMs ?? 8000,
        maxBytes: 1024 * 1024,
        allowedContentTypes: ["application/xml", "text/xml", "text/plain", "text/html"],
        userAgent: options.userAgent,
      });
      const locs = extractLocValues(response.text)
        .map((item) => normalizeUrl(item, current))
        .filter(Boolean);

      for (const loc of locs) {
        if (loc.endsWith(".xml") && queue.length < 20) {
          queue.push(loc);
        } else {
          result.add(loc);
        }
        if (result.size >= maxUrls) break;
      }
    } catch {
      continue;
    }
  }

  return Array.from(result);
}
