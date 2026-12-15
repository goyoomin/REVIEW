import { hasInterviewProfile } from "@/lib/auth/interview-profile-policy";

export async function checkLiveInterviewProfile(fetcher: typeof fetch = fetch) {
  const response = await fetcher("/api/users/profile", { cache: "no-store" });
  if (!response.ok) throw new Error("직무 설정을 확인하지 못했습니다. 다시 시도해 주세요.");
  const data = await response.json();
  if (data?.ok !== true) throw new Error("직무 설정을 확인하지 못했습니다. 다시 시도해 주세요.");
  return hasInterviewProfile(data.profile);
}
