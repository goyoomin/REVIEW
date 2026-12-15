import { getHostnameLabel } from "@/lib/jobs/normalization/text";

const TRACKING_QUERY_PREFIXES = ["utm_"];
const TRACKING_QUERY_KEYS = new Set([
  "fbclid",
  "gclid",
  "msclkid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "gh_src",
  "ref",
  "source",
]);

const MEANINGFUL_JOB_QUERY_KEYS = new Set([
  "id",
  "job",
  "jobId",
  "job_id",
  "gh_jid",
  "lever-source",
  "postingId",
  "positionId",
  "openingId",
  "requisitionId",
  "seq",
  "sn",
]);

export function isAllowedJobUrlProtocol(protocol: string) {
  return protocol === "https:" || protocol === "http:";
}

export function normalizeUrl(value: unknown, baseUrl?: string) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";

  let url: URL;
  try {
    url = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
  } catch {
    return "";
  }

  if (!isAllowedJobUrlProtocol(url.protocol)) return "";

  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
  url.hash = "";

  if (
    (url.protocol === "https:" && url.port === "443") ||
    (url.protocol === "http:" && url.port === "80")
  ) {
    url.port = "";
  }

  const nextParams = new URLSearchParams();
  for (const [key, valueForKey] of url.searchParams.entries()) {
    const normalizedKey = key.trim();
    const lowerKey = normalizedKey.toLowerCase();
    const isTracking =
      TRACKING_QUERY_PREFIXES.some((prefix) => lowerKey.startsWith(prefix)) ||
      TRACKING_QUERY_KEYS.has(lowerKey);
    const shouldKeep = !isTracking || MEANINGFUL_JOB_QUERY_KEYS.has(normalizedKey);
    if (shouldKeep) nextParams.append(normalizedKey, valueForKey);
  }
  url.search = nextParams.toString();

  if (url.pathname !== "/" && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/g, "");
  }

  return url.toString();
}

export function getDomainFromUrl(value: unknown) {
  const normalized = normalizeUrl(value);
  return normalized ? getHostnameLabel(normalized) : "";
}

export function isSameOrSubdomain(hostname: string, rootDomain: string) {
  const host = hostname.toLowerCase();
  const root = rootDomain.toLowerCase();
  return host === root || host.endsWith(`.${root}`);
}

export function toAbsoluteUrl(value: string, baseUrl: string) {
  return normalizeUrl(value, baseUrl);
}
