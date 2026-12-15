"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { withPostLoginTarget } from "@/lib/auth/onboarding-policy";
import type { ProfileSnapshot } from "@/lib/profile-labels";
import ProfileEditor from "./ProfileEditor";
import ProfileOnboarding from "./ProfileOnboarding";
import styles from "./profile.module.css";

type ProfileState = {
  ownerId: string;
  profile: ProfileSnapshot;
  onboardingCompleted: boolean;
  requiresTermsAcceptance: boolean;
};

export default function ProfileSetupPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  const [state, setState] = useState<ProfileState | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (status === "loading") return;
    if (status === "unauthenticated" || !userId) {
      router.replace("/login?callbackUrl=/auth/after-login");
      return;
    }
    const controller = new AbortController();
    void fetch("/api/users/profile", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/login?callbackUrl=/auth/after-login");
          return;
        }
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error("ProfileLoadFailed");
        if (controller.signal.aborted) return;
        if (data.requiresTermsAcceptance === true) {
          router.replace(withPostLoginTarget("/terms", new URLSearchParams(window.location.search).get("callbackUrl")));
          return;
        }
        setState({ ...data, ownerId: userId });
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [attempt, router, status, userId]);

  // Session refresh briefly reports loading while retaining the same user.
  // Keep their already-verified editor mounted so save feedback/drafts survive.
  // Initial loads, a different owner, and signed-out sessions still show no editor.
  if (!state || state.ownerId !== userId || status === "unauthenticated") {
    return (
      <main className={styles.loadingScreen}>
        <div className="max-w-md text-center text-sm text-[#34443E]">
          {error ? (
            <>
              <p role="alert">프로필 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>
              <button type="button" onClick={() => { setError(false); setAttempt((value) => value + 1); }} className="mt-4 min-h-11 rounded-[12px] bg-action-primary px-5 font-semibold text-action-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087A5B] enabled:hover:bg-action-hover">다시 시도</button>
              <Link href="/login" className="ml-4 underline">로그인으로 돌아가기</Link>
            </>
          ) : <p role="status">프로필 정보를 확인하고 있어요...</p>}
        </div>
      </main>
    );
  }
  // Use the database response, rather than a query parameter or cached session flag.
  return state.onboardingCompleted === true
    ? <ProfileEditor />
    : <ProfileOnboarding initialProfile={state.profile} />;
}
