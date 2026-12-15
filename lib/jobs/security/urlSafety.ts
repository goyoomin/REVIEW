import { lookup } from "dns/promises";
import net from "net";

import type { CollectionErrorCode } from "@/lib/jobs/types";
import { normalizeUrl } from "@/lib/jobs/normalization/url";

export type SafeFetchOptions = {
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  allowedContentTypes?: string[];
  userAgent?: string;
};

export type SafeFetchTextResult = {
  url: string;
  status: number;
  contentType: string;
  text: string;
};

export class JobCollectionError extends Error {
  readonly code: CollectionErrorCode;
  readonly url?: string;
  readonly statusCode?: number;

  constructor(
    code: CollectionErrorCode,
    message: string,
    options: { url?: string; statusCode?: number } = {}
  ) {
    super(message);
    this.name = "JobCollectionError";
    this.code = code;
    this.url = options.url;
    this.statusCode = options.statusCode;
  }
}

function ipv4ToNumber(ip: string) {
  return ip.split(".").reduce((acc, item) => acc * 256 + Number(item), 0);
}

function isIpv4InCidr(ip: string, cidrBase: string, bits: number) {
  const ipNumber = ipv4ToNumber(ip);
  const baseNumber = ipv4ToNumber(cidrBase);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipNumber & mask) === (baseNumber & mask);
}

export function isBlockedIpAddress(address: string) {
  const family = net.isIP(address);
  if (family === 4) {
    return (
      isIpv4InCidr(address, "0.0.0.0", 8) ||
      isIpv4InCidr(address, "10.0.0.0", 8) ||
      isIpv4InCidr(address, "127.0.0.0", 8) ||
      isIpv4InCidr(address, "169.254.0.0", 16) ||
      isIpv4InCidr(address, "172.16.0.0", 12) ||
      isIpv4InCidr(address, "192.168.0.0", 16) ||
      isIpv4InCidr(address, "224.0.0.0", 4)
    );
  }

  if (family === 6) {
    let normalized: string;
    try { normalized = new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase(); } catch { return true; }
    const mapped = normalized.match(/^::ffff:([a-f\d]+):([a-f\d]+)$/);
    if (mapped) {
      const high = parseInt(mapped[1], 16), low = parseInt(mapped[2], 16);
      return isBlockedIpAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      /^fe[89ab]/.test(normalized) ||
      normalized.startsWith("ff") ||
      !normalized.match(/^[23][a-f\d]{3}:/)
    );
  }

  return true;
}

function isBlockedHostname(hostname: string) {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized === "metadata.google.internal"
  );
}

export async function assertSafeExternalUrl(value: string) {
  const normalized = normalizeUrl(value);
  if (!normalized) {
    throw new JobCollectionError("INVALID_URL", "URL is invalid", { url: value });
  }

  const url = new URL(normalized);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new JobCollectionError("INVALID_URL", "URL protocol is not allowed", {
      url: normalized,
    });
  }

  if (isBlockedHostname(url.hostname)) {
    throw new JobCollectionError("SSRF_BLOCKED", "Hostname is not allowed", {
      url: normalized,
    });
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(hostname) && isBlockedIpAddress(hostname)) {
    throw new JobCollectionError("SSRF_BLOCKED", "IP address is not allowed", {
      url: normalized,
    });
  }

  let addresses: { address: string }[];
  try {
    addresses = net.isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true });
  } catch (error) {
    throw new JobCollectionError(
      "DNS_RESOLUTION_FAILED",
      error instanceof Error ? error.message : "DNS lookup failed",
      { url: normalized }
    );
  }

  if (addresses.length === 0 || addresses.some((item) => isBlockedIpAddress(item.address))) {
    throw new JobCollectionError("SSRF_BLOCKED", "Resolved IP address is not allowed", {
      url: normalized,
    });
  }

  return normalized;
}

async function readLimitedText(response: Response, maxBytes: number, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let received = 0;

  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        throw new JobCollectionError(
          "RESPONSE_TOO_LARGE",
          `Response exceeded ${maxBytes} bytes`,
          { url: response.url, statusCode: response.status }
        );
      }
      chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function isAllowedContentType(contentType: string, allowedContentTypes: string[]) {
  if (allowedContentTypes.length === 0) return true;
  const normalized = contentType.toLowerCase();
  return allowedContentTypes.some((item) => normalized.includes(item.toLowerCase()));
}

export async function safeFetchText(
  value: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchTextResult> {
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxRedirects = options.maxRedirects ?? 4;
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  const allowedContentTypes = options.allowedContentTypes ?? [
    "text/html",
    "application/json",
    "application/xml",
    "text/xml",
    "text/plain",
  ];
  const userAgent = options.userAgent ?? "REVIEW-Capstone-JobCollector/1.0";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = value;
  const run = async (): Promise<SafeFetchTextResult> => {
    currentUrl = await assertSafeExternalUrl(value);
    for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
      controller.signal.throwIfAborted();
      const response = await fetch(currentUrl, {
        redirect: "manual", signal: controller.signal,
        headers: { Accept: "text/html,application/json,application/xml,text/xml,text/plain;q=0.9,*/*;q=0.1", "User-Agent": userAgent },
      });
      try {
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) throw new JobCollectionError("INVALID_URL", "Redirect response has no location", { url: currentUrl });
          if (redirectCount >= maxRedirects) throw new JobCollectionError("REDIRECT_LIMIT_EXCEEDED", "Redirect limit exceeded", { url: currentUrl });
          currentUrl = await assertSafeExternalUrl(new URL(location, currentUrl).toString());
          continue;
        }
        if (response.status === 429) throw new JobCollectionError("RATE_LIMITED", "Remote server rate limited request", { url: currentUrl, statusCode: 429 });
        if (!response.ok) throw new JobCollectionError("NETWORK_ERROR", "Remote request failed: " + response.status, { url: currentUrl, statusCode: response.status });
        const contentType = response.headers.get("content-type") ?? "";
        if (!isAllowedContentType(contentType, allowedContentTypes)) throw new JobCollectionError("UNEXPECTED_CONTENT_TYPE", "Unexpected content-type: " + contentType, { url: currentUrl, statusCode: response.status });
        const text = await readLimitedText(response, maxBytes, controller.signal);
        return { url: currentUrl, status: response.status, contentType, text };
      } finally {
        if (!response.body?.locked) await response.body?.cancel().catch(() => {});
      }
    }
    throw new JobCollectionError("REDIRECT_LIMIT_EXCEEDED", "Redirect limit exceeded", { url: currentUrl });
  };
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([run(), new Promise<never>((_, reject) => {
      onAbort = () => reject(new JobCollectionError("TIMEOUT", "Request timed out", { url: currentUrl }));
      controller.signal.addEventListener("abort", onAbort, { once: true });
    })]);
  } catch (error) {
    if (controller.signal.aborted) throw new JobCollectionError("TIMEOUT", "Request timed out", { url: currentUrl });
    if (error instanceof JobCollectionError) throw error;
    throw new JobCollectionError("NETWORK_ERROR", error instanceof Error ? error.message : "Network request failed", { url: currentUrl });
  } finally {
    clearTimeout(timeout);
    if (onAbort) controller.signal.removeEventListener("abort", onAbort);
  }
}
