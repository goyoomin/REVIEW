import { assertSafeExternalUrl } from "@/lib/jobs/security/urlSafety";

function isAllowedLegacyMediaHostname(hostname: string) {
  const normalized = hostname.toLowerCase();
  if (normalized.endsWith(".blob.vercel-storage.com")) return true;
  if (normalized === "s3.amazonaws.com") return true;
  if (/^s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(normalized)) return true;
  return /\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(normalized);
}

export function isAllowedLegacyMediaUrlShape(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443") &&
      isAllowedLegacyMediaHostname(url.hostname)
    );
  } catch {
    return false;
  }
}

export async function assertSafeLegacyMediaUrl(value: string) {
  if (!isAllowedLegacyMediaUrlShape(value)) {
    throw new Error("Legacy media URL is not allowed.");
  }
  const normalized = await assertSafeExternalUrl(value);
  if (!isAllowedLegacyMediaUrlShape(normalized)) {
    throw new Error("Legacy media URL is not allowed.");
  }
  return normalized;
}
