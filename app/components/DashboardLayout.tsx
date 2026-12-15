"use client";

import { useSession } from "next-auth/react";
import Sidebar from "./Sidebar";
import { accountDisplayEmail, accountDisplayName } from "@/lib/auth/internal-account-email";

type ActiveKey = "main" | "upload" | "live" | "resume" | "jobs" | "record" | "profile";

export default function DashboardLayout({
                                          active,
                                          children,
                                        }: {
  active: ActiveKey;
  children: React.ReactNode;
}) {
  const { data: session, status } = useSession();

  const userName = accountDisplayName(session?.user?.name, session?.user?.email);
  const userEmail = accountDisplayEmail(session?.user?.email);

  return (
      <div className="min-h-screen bg-[#F4F7F6] text-[#111827]">
        <Sidebar
            active={active}
            authStatus={status}
            userName={status === "loading" ? "불러오는 중..." : userName}
            userEmail={status === "loading" ? "" : userEmail}
            userImage={session?.user?.image}
        />

        <div className="page-layout-gutter dashboard-content pt-5 sm:pt-6">
          <main className="page-shell min-w-0">{children}</main>
        </div>
      </div>
  );
}
