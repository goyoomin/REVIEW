export type ProfileDraft = {
  job: string;
  level: string;
  selectedConcerns: string[];
  jobDetail: string;
  targetCompany: string;
  educationLevel: string;
  graduationStatus: string;
  major: string;
};

// Compare both sides after the same trim policy as profile validation. Concerns
// are a set: changing selection order alone must not mark the profile as dirty.
export function profileDraftSnapshot(draft: ProfileDraft): string {
  return JSON.stringify({
    job: draft.job.trim(), level: draft.level.trim(), jobDetail: draft.jobDetail.trim(),
    targetCompany: draft.targetCompany.trim(), educationLevel: draft.educationLevel.trim(),
    graduationStatus: draft.graduationStatus.trim(), major: draft.major.trim(),
    selectedConcerns: [...new Set(draft.selectedConcerns)].sort(),
  });
}
