// app/auth/after-login/page.tsx
"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { getPostLoginPath, getPostLoginTarget, withPostLoginTarget } from "@/lib/auth/onboarding-policy";

type ReviewSessionFlags = {
  termsAgreed?: boolean;
  requiresTermsAcceptance?: boolean;
  onboardingCompleted?: boolean;
};

export default function AfterLoginPage() {
  const router = useRouter();
  const { data: session, status } = useSession();

  useEffect(() => {
    if (status === "loading") return;

    const target = getPostLoginTarget(new URLSearchParams(window.location.search).get("callbackUrl"));

    // 로그인 실패/세션 없음 → 로그인 화면으로
    if (!(session?.user as { id?: string } | undefined)?.id) {
      router.replace(withPostLoginTarget("/login", target));
      return;
    }

    router.replace(getPostLoginPath(session as ReviewSessionFlags, target));
  }, [session, status, router]);

  return (
    <main className="min-h-screen bg-[#EAFEF3] flex items-center justify-center">
      <div className="text-sm text-[#1f3b32]">로그인 처리 중...</div>
    </main>
  );
}
