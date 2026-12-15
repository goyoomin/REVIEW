export const INTERNAL_ACCOUNT_EMAIL_DOMAIN = "internal.review.invalid";

// Database keys for OAuth identities, never presented as contact addresses.
export function isKakaoInternalEmail(value: unknown): boolean {
  return typeof value === "string" &&
    /^kakao-[a-f0-9]{64}@internal\.review\.invalid$/i.test(value);
}

export function isNaverInternalEmail(value: unknown): boolean {
  return typeof value === "string" &&
    /^naver-[a-f0-9]{64}@internal\.review\.invalid$/i.test(value);
}

export function isInternalAccountEmail(value: unknown): boolean {
  return isKakaoInternalEmail(value) || isNaverInternalEmail(value);
}

export function accountDisplayName(name: string | null | undefined, email: string | null | undefined): string {
  const trimmedName = name?.trim();
  if (trimmedName && !isInternalDisplayAddress(trimmedName)) return trimmedName;
  const address = email?.trim() ?? "";
  if (isInternalDisplayAddress(address)) {
    if (/^kakao-/i.test(address)) return "카카오 사용자";
    if (/^naver-/i.test(address)) return "네이버 사용자";
    return "면접자";
  }
  return accountDisplayEmail(address) ? address.split("@")[0] : "면접자";
}

export function accountDisplayEmail(email: string | null | undefined): string {
  const address = email?.trim() ?? "";
  if (isInternalDisplayAddress(address)) {
    if (/^kakao-/i.test(address)) return "카카오 계정";
    if (/^naver-/i.test(address)) return "네이버 계정";
    return "연결된 계정";
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : "";
}

// Display filtering is deliberately separate from the authentication key policy.
function isInternalDisplayAddress(value: string): boolean {
  return value.toLowerCase().endsWith(`@${INTERNAL_ACCOUNT_EMAIL_DOMAIN}`);
}

export function accountImageSource(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const source = value.trim();
  if (source.startsWith("/") && !source.startsWith("//") && !source.includes("\\")) return source;
  try {
    const url = new URL(source);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
