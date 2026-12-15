export const PROFILE_SESSION_WARNING = "설정은 저장되었지만 로그인 정보를 갱신하지 못했습니다. 페이지를 새로고침해 주세요.";

export function isSavedProfileSession(value: unknown, expectedUserId: string | undefined): boolean {
  if (!value || typeof value !== "object" || !expectedUserId) return false;
  const session = value as { user?: { id?: unknown }; onboardingCompleted?: unknown; expires?: unknown };
  return session.user?.id === expectedUserId && session.onboardingCompleted === true &&
    typeof session.expires === "string" && Date.parse(session.expires) > Date.now();
}
