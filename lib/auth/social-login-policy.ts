import { createHash } from "node:crypto";
import { INTERNAL_ACCOUNT_EMAIL_DOMAIN } from "./internal-account-email";

export type SocialLoginDecision = "create" | "existing" | "reject_email" | "reject_conflict";

export function normalizeSocialEmail(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function resolveSocialAccountEmail(input: {
  provider: string;
  providerAccountId: string;
  existingEmail?: unknown;
  reportedEmail?: unknown;
}): string {
  if (input.provider === "kakao" || input.provider === "naver") {
    const existingEmail = normalizeSocialEmail(input.existingEmail);
    if (existingEmail) return existingEmail;
    const idHash = createHash("sha256").update(input.providerAccountId).digest("hex");
    return `${input.provider}-${idHash}@${INTERNAL_ACCOUNT_EMAIL_DOMAIN}`;
  }
  return normalizeSocialEmail(input.reportedEmail);
}

export function decideSocialLogin(input: {
  email: unknown;
  providerMatch: boolean;
  emailMatch: boolean;
}) : SocialLoginDecision {
  if (!normalizeSocialEmail(input.email)) return "reject_email";
  if (input.providerMatch) return "existing";
  return input.emailMatch ? "reject_conflict" : "create";
}

export function isOAuthProviderConfigured(clientId?: string, clientSecret?: string) {
  return Boolean(clientId?.trim() && clientSecret?.trim());
}
