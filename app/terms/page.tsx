"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { getPostLoginPath, getPostLoginTarget, withPostLoginTarget } from "@/lib/auth/onboarding-policy";
import { accountDisplayName } from "@/lib/auth/internal-account-email";

type ReviewSessionFlags = {
  requiresTermsAcceptance?: boolean;
  onboardingCompleted?: boolean;
};

import logo from "../assets/main_icon/logo.png";

export default function TermsPage() {
  const router = useRouter();
  const { data: session, status, update } = useSession();

  const displayName = accountDisplayName(session?.user?.name, session?.user?.email);

  const [voiceAgree, setVoiceAgree] = useState(false);
  const [privacyAgree, setPrivacyAgree] = useState(false);
  const [eventAgree, setEventAgree] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const allAgree = voiceAgree && privacyAgree && eventAgree;
  const canNext = voiceAgree && privacyAgree && !saving;

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace(withPostLoginTarget("/login", getPostLoginTarget(new URLSearchParams(window.location.search).get("callbackUrl"))));
      return;
    }

    if (status === "authenticated") {
      const flags = session as ReviewSessionFlags;
      if (flags.requiresTermsAcceptance !== true) {
        router.replace(getPostLoginPath(flags, new URLSearchParams(window.location.search).get("callbackUrl")));
      }
    }
  }, [router, session, status]);

  const toggleAll = () => {
    const newValue = !allAgree;
    setVoiceAgree(newValue);
    setPrivacyAgree(newValue);
    setEventAgree(newValue);
  };

  const onClickNext = async () => {
    if (!canNext) return;

    try {
      setSaving(true);
      setSaveError("");

      if (!session) {
        router.replace(withPostLoginTarget("/login", getPostLoginTarget(new URLSearchParams(window.location.search).get("callbackUrl"))));
        return;
      }

      const response = await fetch("/api/users/terms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voice: voiceAgree,
          privacy: privacyAgree,
          event: eventAgree,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error || "Terms agreement could not be saved.");
      }

      await update();
      window.location.replace(withPostLoginTarget("/auth/after-login", new URLSearchParams(window.location.search).get("callbackUrl")));

    } catch {
      setSaveError("동의 내용을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-white flex items-center justify-center px-4 py-16">
      <div className="w-full max-w-[760px]">

        {/* 카드 */}
        <section className="bg-white rounded-[18px] border border-black/10 shadow-[0_18px_55px_rgba(0,0,0,0.10)] px-6 md:px-12 py-10">

          {/* 로고 + 인사 */}
          <div className="flex flex-col items-center text-center">
            <div className="w-16 h-16 rounded-[16px] bg-[#E9FFF5] flex items-center justify-center shadow-sm">
              <Image
                src={logo}
                alt="REVIEW"
                width={56}
                height={56}
                className="rounded-[16px]"
                priority
              />
            </div>

            <h1 className="mt-6 text-[26px] md:text-[30px] font-extrabold text-[#121212]">
              {displayName}님 환영합니다
            </h1>

            <p className="mt-3 text-[14px] text-black/45 font-semibold">
              서비스 이용을 위해 아래 약관에 동의해 주세요.
            </p>
          </div>

          {/* 약관 체크 */}
          <div className="mt-10 max-w-[560px] mx-auto">

            <CheckItem
              label="약관 전체 동의"
              checked={allAgree}
              onChange={toggleAll}
              bold
            />

            <div className="my-6 h-px bg-black/10" />

            <div className="space-y-5">
              <CheckItem
                label="AI 음성 동의 (필수)"
                checked={voiceAgree}
                onChange={() => setVoiceAgree((v) => !v)}
              />

              <CheckItem
                label="개인정보 동의 (필수)"
                checked={privacyAgree}
                onChange={() => setPrivacyAgree((v) => !v)}
              />

              <CheckItem
                label="이벤트 받기 (선택)"
                checked={eventAgree}
                onChange={() => setEventAgree((v) => !v)}
              />
            </div>

            {saveError && <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-[13px] font-semibold text-red-700">{saveError}</p>}

            <button
              disabled={!canNext}
              onClick={onClickNext}
              className={[
                "mt-10 w-full h-[54px] rounded-[14px] text-[16px] font-extrabold transition shadow-sm",
                canNext
                  ? "bg-action-primary text-action-text active:scale-[0.99] enabled:hover:bg-action-hover"
                  : "bg-gray-200 text-black/40 cursor-not-allowed",
              ].join(" ")}
            >
              {saving ? "저장 중..." : "다음"}
            </button>

          </div>

        </section>
      </div>
    </main>
  );
}

function CheckItem({
  label,
  checked,
  onChange,
  bold = false,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  bold?: boolean;
}) {
  return (
    <label className="flex items-center gap-3 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="w-[18px] h-[18px] accent-[#00BC7C]"
      />
      <span
        className={`text-[15px] text-[#121212] ${
          bold ? "font-extrabold" : "font-semibold"
        }`}
      >
        {label}
      </span>
    </label>
  );
}
