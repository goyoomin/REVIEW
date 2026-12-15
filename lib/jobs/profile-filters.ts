import type { ProfileSnapshot } from "../profile-labels";

// Jobs use source-provided text, not the profile enum. Only unambiguous
// textual counterparts are supported; never equate year ranges with codes.
export const PROFILE_JOB_SEARCH_TERMS: Readonly<Record<string, string>> = {
  backend: "백엔드",
  frontend: "프론트엔드",
  security: "보안",
  design: "디자인",
  marketing: "마케팅",
};

export type ProfileJobFilters = Partial<Record<"category" | "experienceLevel", string>>;

export function profileJobFilters(profile: ProfileSnapshot) {
  const filters: ProfileJobFilters = {};
  const notes: string[] = [];
  const needsSetup = !profile.job;
  if (!profile.job) {
    notes.push("희망 직무를 설정하면 해당 직무의 채용공고를 빠르게 찾아볼 수 있습니다.");
  } else if (Object.hasOwn(PROFILE_JOB_SEARCH_TERMS, profile.job)) {
    filters.category = PROFILE_JOB_SEARCH_TERMS[profile.job];
  } else {
    notes.push("현재 설정한 직무에 대응하는 채용공고 필터가 없습니다. 직접 검색해 주세요.");
  }
  if (profile.level === "new") filters.experienceLevel = "신입";
  else if (profile.level) notes.push("저장한 경력 범위를 채용공고 경력 분류와 정확히 연결할 수 없어 자동 적용하지 않았습니다.");
  if (profile.jobDetail) notes.push("세부 직무는 공통 검색 분류가 없어 자동 적용하지 않았습니다.");
  return { filters, notes, needsSetup };
}
