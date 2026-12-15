export type OnboardingFlags = {
  requiresTermsAcceptance?: boolean
  onboardingCompleted?: boolean
}

const POST_LOGIN_PATHS = [
  "/main",
  "/record",
  "/interview-results",
  "/resume",
  "/interview-prep",
  "/profile-setup",
  "/jobs",
] as const

export function getPostLoginTarget(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) {
    return "/main"
  }
  if (value.length > 2048 || /[\\\u0000-\u001f\u007f]/.test(value)) return "/main"

  try {
    const url = new URL(value, "http://localhost")
    if (!POST_LOGIN_PATHS.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) {
      return "/main"
    }
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return "/main"
  }
}

export function withPostLoginTarget(path: string, target: unknown) {
  const safeTarget = getPostLoginTarget(target)
  if (safeTarget === "/main") return path
  const separator = path.includes("?") ? "&" : "?"
  return `${path}${separator}callbackUrl=${encodeURIComponent(safeTarget)}`
}

export function getPostLoginPath(flags: OnboardingFlags, target?: unknown) {
  if (flags.requiresTermsAcceptance === true) return withPostLoginTarget("/terms", target)
  // Profile setup is optional after terms acceptance.
  return getPostLoginTarget(target)
}
