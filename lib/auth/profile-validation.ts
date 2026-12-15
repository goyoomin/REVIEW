import {
  PROFILE_CONCERN_LABELS,
  PROFILE_EDUCATION_LABELS,
  PROFILE_GRADUATION_LABELS,
  PROFILE_JOB_LABELS,
  PROFILE_JOB_DETAILS_BY_JOB,
  PROFILE_LEVEL_LABELS,
  type ProfileSnapshot,
} from "@/lib/profile-labels";

export const PROFILE_SAVE_ERROR = "프로필 정보를 저장하지 못했습니다. 잠시 후 다시 시도해주세요.";
export const PROFILE_JOB_DETAIL_ERROR = "선택한 직군에 해당하는 세부 직무를 선택해주세요. 세부 직무는 선택하지 않아도 됩니다.";

export function profileJobDetailError(value: unknown, onboarding: boolean, previous?: ProfileSnapshot): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.job !== "string" || typeof input.jobDetail !== "string") return null;
  const job = input.job.trim();
  const detail = input.jobDetail.trim();
  if (!Object.hasOwn(PROFILE_JOB_LABELS, job) || !detail || detail.length > 80) return null;
  if (PROFILE_JOB_DETAILS_BY_JOB[job]?.includes(detail)) return null;
  // Keep an untouched legacy pair, but never allow it to move to another job.
  if (!onboarding && previous?.job === job && previous.jobDetail === detail) return null;
  return PROFILE_JOB_DETAIL_ERROR;
}

export function validateProfileInput(value: unknown, onboarding: boolean, previous?: ProfileSnapshot): ProfileSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const result: ProfileSnapshot = {};
  const choices = {
    job: PROFILE_JOB_LABELS,
    level: PROFILE_LEVEL_LABELS,
    educationLevel: PROFILE_EDUCATION_LABELS,
    graduationStatus: PROFILE_GRADUATION_LABELS,
  };
  for (const [key, labels] of Object.entries(choices)) {
    const required = key === "job" || key === "level" || onboarding;
    const raw = input[key];
    if (raw === undefined && !required) continue;
    if (typeof raw !== "string") return null;
    const text = raw.trim();
    if ((required || text) && !Object.hasOwn(labels, text)) return null;
    result[key as keyof typeof choices] = text;
  }
  for (const [key, limit] of [["jobDetail", 80], ["targetCompany", 100], ["major", 100]] as const) {
    const raw = input[key];
    if (raw === undefined) continue;
    if (typeof raw !== "string" || raw.trim().length > limit) return null;
    result[key] = raw.trim();
  }
  if (profileJobDetailError(input, onboarding, previous)) return null;
  // A client that changes only the job must not retain the previous job's detail.
  if (input.jobDetail === undefined && previous?.job && previous.job !== result.job) {
    result.jobDetail = "";
  }
  if (input.concerns !== undefined) {
    if (!Array.isArray(input.concerns) || input.concerns.length > 5 ||
      input.concerns.some((item) => typeof item !== "string" || !Object.hasOwn(PROFILE_CONCERN_LABELS, item))) return null;
    result.concerns = [...new Set(input.concerns as string[])];
  }
  return result;
}
