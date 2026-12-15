import { isIP } from "node:net";
import { createRateLimitIdentifier } from "@/lib/api/rate-limit";

export function signupRequestIdentifier(headers: Headers) {
  // Only trust a header our configured ingress overwrites, never arbitrary XFF.
  // Custom deployments can opt in after configuring the reverse proxy.
  const header = process.env.VERCEL === "1"
    ? "x-vercel-forwarded-for"
    : process.env.REVIEW_TRUSTED_IP_HEADER?.trim().toLowerCase();
  const value = header ? headers.get(header)?.split(",")[0]?.trim() ?? "" : "";
  return createRateLimitIdentifier("network", isIP(value) ? value : "unknown");
}
