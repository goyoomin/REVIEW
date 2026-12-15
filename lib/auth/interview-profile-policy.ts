export function hasInterviewProfile(profile?: { job?: unknown; level?: unknown } | null) {
  return typeof profile?.job === "string" && profile.job.trim().length > 0 &&
    typeof profile.level === "string" && profile.level.trim().length > 0;
}
