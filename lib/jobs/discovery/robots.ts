import { safeFetchText } from "@/lib/jobs/security/urlSafety";

type RobotsRules = {
  disallow: string[];
  allow: string[];
};

function parseRobots(text: string, userAgent: string) {
  const target = userAgent.toLowerCase();
  const rules: RobotsRules = { disallow: [], allow: [] };
  let applies = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/g, "").trim();
    if (!line) continue;
    const separatorIndex = line.indexOf(":");
    if (separatorIndex < 0) continue;
    const key = line.slice(0, separatorIndex).trim().toLowerCase();
    const value = line.slice(separatorIndex + 1).trim();

    if (key === "user-agent") {
      const normalizedAgent = value.toLowerCase();
      applies = normalizedAgent === "*" || target.includes(normalizedAgent);
      continue;
    }

    if (!applies) continue;
    if (key === "disallow" && value) rules.disallow.push(value);
    if (key === "allow" && value) rules.allow.push(value);
  }

  return rules;
}

function pathMatchesRule(pathname: string, rule: string) {
  if (!rule) return false;
  const normalizedRule = rule.endsWith("*") ? rule.slice(0, -1) : rule;
  return pathname.startsWith(normalizedRule);
}

export async function canFetchByRobots(
  targetUrl: string,
  options: { userAgent?: string; timeoutMs?: number } = {}
) {
  const userAgent = options.userAgent ?? "REVIEW-Capstone-JobCollector/1.0";
  const url = new URL(targetUrl);
  const robotsUrl = `${url.origin}/robots.txt`;

  try {
    const response = await safeFetchText(robotsUrl, {
      timeoutMs: options.timeoutMs ?? 6000,
      maxBytes: 256 * 1024,
      allowedContentTypes: ["text/plain", "text/html"],
      userAgent,
    });
    const rules = parseRobots(response.text, userAgent);
    const pathname = url.pathname || "/";
    const allowedByAllow = rules.allow.some((rule) => pathMatchesRule(pathname, rule));
    const blockedByDisallow = rules.disallow.some((rule) => pathMatchesRule(pathname, rule));

    return {
      ok: allowedByAllow || !blockedByDisallow,
      robotsUrl,
    };
  } catch {
    return {
      ok: true,
      robotsUrl,
    };
  }
}
