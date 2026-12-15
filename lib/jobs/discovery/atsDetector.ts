import type { AtsType } from "@/lib/jobs/types";
import { normalizeUrl } from "@/lib/jobs/normalization/url";

export type AtsDetectionResult = {
  atsType: AtsType;
  atsIdentifier: string;
  atsUrl: string;
};

const ATS_HOSTS = [
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.lever.co",
  "jobs.eu.lever.co",
  "jobs.ashbyhq.com",
  "careers.smartrecruiters.com",
  "apply.workable.com",
  "recruiter.co.kr",
  "career.greetinghr.com",
  "greetinghr.com",
  "ninehire.site",
  "careers.team",
  // Official group or company recruiting portals linked from corporate sites.
  "career.doosan.com",
  "jobs.doosan.com",
  "recruit.cj.net",
  "career.kia.com",
  "www.samsungcareers.com",
  "samsungcareers.com",
  "recruit.lotte.co.kr",
  "norooholdings.com",
  "www.norooholdings.com",
] as const;

export function isKnownAtsHost(hostname: string) {
  const normalized = hostname.toLowerCase();
  return ATS_HOSTS.some((host) => normalized === host || normalized.endsWith(`.${host}`));
}

function detectFromUrl(value: string): AtsDetectionResult | null {
  const normalizedUrl = normalizeUrl(value);
  if (!normalizedUrl) return null;

  const url = new URL(normalizedUrl);
  const hostname = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").map((item) => item.trim()).filter(Boolean);
  const firstPart = parts[0] ?? "";

  if (
    hostname === "boards.greenhouse.io" ||
    hostname === "job-boards.greenhouse.io"
  ) {
    return firstPart
      ? { atsType: "GREENHOUSE", atsIdentifier: firstPart, atsUrl: normalizedUrl }
      : null;
  }

  if (hostname === "jobs.lever.co" || hostname === "jobs.eu.lever.co") {
    return firstPart
      ? { atsType: "LEVER", atsIdentifier: firstPart, atsUrl: normalizedUrl }
      : null;
  }

  if (hostname === "jobs.ashbyhq.com") {
    return firstPart
      ? { atsType: "ASHBY", atsIdentifier: firstPart, atsUrl: normalizedUrl }
      : null;
  }

  if (hostname === "careers.smartrecruiters.com") {
    return firstPart
      ? { atsType: "SMARTRECRUITERS", atsIdentifier: firstPart, atsUrl: normalizedUrl }
      : null;
  }

  if (hostname === "apply.workable.com") {
    return firstPart
      ? { atsType: "WORKABLE", atsIdentifier: firstPart, atsUrl: normalizedUrl }
      : null;
  }

  const workableSubdomain = hostname.match(/^([a-z0-9-]+)\.workable\.com$/i)?.[1];
  if (workableSubdomain) {
    return {
      atsType: "WORKABLE",
      atsIdentifier: workableSubdomain,
      atsUrl: normalizedUrl,
    };
  }

  if (hostname === "recruiter.co.kr" || hostname.endsWith(".recruiter.co.kr")) {
    return {
      atsType: "RECRUITER",
      atsIdentifier: hostname,
      atsUrl: normalizedUrl,
    };
  }

  return null;
}

function detectFromHtml(html: string): AtsDetectionResult | null {
  const greenhouseFor = html.match(/boards\.greenhouse\.io\/embed\/job_board\?for=([a-z0-9_-]+)/i)?.[1];
  if (greenhouseFor) {
    return {
      atsType: "GREENHOUSE",
      atsIdentifier: greenhouseFor,
      atsUrl: `https://boards.greenhouse.io/${greenhouseFor}`,
    };
  }

  const greenhouseBoard = html.match(/boards-api\.greenhouse\.io\/v1\/boards\/([a-z0-9_-]+)/i)?.[1];
  if (greenhouseBoard) {
    return {
      atsType: "GREENHOUSE",
      atsIdentifier: greenhouseBoard,
      atsUrl: `https://boards.greenhouse.io/${greenhouseBoard}`,
    };
  }

  const urlPatterns = [
    /https?:\/\/boards\.greenhouse\.io\/[^\s"'<>]+/i,
    /https?:\/\/job-boards\.greenhouse\.io\/[^\s"'<>]+/i,
    /https?:\/\/jobs\.lever\.co\/[^\s"'<>]+/i,
    /https?:\/\/jobs\.eu\.lever\.co\/[^\s"'<>]+/i,
    /https?:\/\/jobs\.ashbyhq\.com\/[^\s"'<>]+/i,
    /https?:\/\/careers\.smartrecruiters\.com\/[^\s"'<>]+/i,
    /https?:\/\/apply\.workable\.com\/[^\s"'<>]+/i,
    /https?:\/\/[a-z0-9.-]+\.recruiter\.co\.kr\/[^\s"'<>]+/i,
    /https?:\/\/[a-z0-9.-]+\.career\.greetinghr\.com\/[^\s"'<>]+/i,
    /https?:\/\/[a-z0-9.-]+\.ninehire\.site\/[^\s"'<>]+/i,
    /https?:\/\/[a-z0-9.-]+\.careers\.team\/[^\s"'<>]+/i,
  ];

  for (const pattern of urlPatterns) {
    const match = html.match(pattern)?.[0];
    if (!match) continue;
    const result = detectFromUrl(match);
    if (result) return result;
  }

  return null;
}

export function detectAts(input: { url?: string; html?: string }): AtsDetectionResult | null {
  if (input.url) {
    const fromUrl = detectFromUrl(input.url);
    if (fromUrl) return fromUrl;
  }

  if (input.html) {
    return detectFromHtml(input.html);
  }

  return null;
}
