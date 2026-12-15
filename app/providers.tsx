"use client";

import { SessionProvider, useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { clearLatestAudioBlob } from "@/lib/client-audio-store";
import { ACCOUNT_MARKER_KEY, clearAccountDrafts } from "@/lib/client/account-drafts";

function AccountDraftBoundary({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const sessionUser = session?.user as { id?: string } | undefined;
  const accountId = status === "authenticated" ? sessionUser?.id?.trim() ?? "" : "";
  const accountKey = status === "unauthenticated" ? "signed-out" : accountId;
  const [readyAccount, setReadyAccount] = useState<string | null>(null);
  const protectsDrafts = ["/record", "/interview-results", "/main", "/interview-prep"].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  useEffect(() => {
    if (status === "loading" || (status === "authenticated" && !accountId)) return;

    let cancelled = false;
    const prepare = async () => {
      try {
        if (localStorage.getItem(ACCOUNT_MARKER_KEY) !== accountKey) {
          clearAccountDrafts(sessionStorage, localStorage);
          await clearLatestAudioBlob().catch(() => undefined);
          localStorage.setItem(ACCOUNT_MARKER_KEY, accountKey);
        }
      } catch {
        // Storage can be disabled in private browsing; server-side owner checks remain authoritative.
      }
      if (!cancelled) setReadyAccount(accountKey);
    };
    void prepare();
    return () => { cancelled = true; };
  }, [accountId, accountKey, status]);

  useEffect(() => {
    if (!protectsDrafts) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === ACCOUNT_MARKER_KEY && event.newValue !== accountKey) {
        window.location.reload();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [accountKey, protectsDrafts]);

  if (protectsDrafts && status === "authenticated" && !accountId) {
    return <div role="alert">로그인 정보를 확인할 수 없습니다. 다시 로그인해 주세요.</div>;
  }

  if (protectsDrafts && (status === "loading" || !accountKey || readyAccount !== accountKey)) {
    return <div className="min-h-screen bg-[#F4F7F6]" aria-label="계정 확인 중" />;
  }

  return children;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <AccountDraftBoundary>{children}</AccountDraftBoundary>
    </SessionProvider>
  );
}
