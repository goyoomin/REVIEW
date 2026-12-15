"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import { useSession } from "next-auth/react";
import {
  PROFILE_CONCERN_LABELS,
  PROFILE_EDUCATION_LABELS,
  PROFILE_GRADUATION_LABELS,
  PROFILE_JOB_LABELS,
  PROFILE_LEVEL_LABELS,
  type ProfileSnapshot,
} from "@/lib/profile-labels";
import { PROFILE_SAVE_ERROR, validateProfileInput } from "@/lib/auth/profile-validation";
import { getPostLoginTarget } from "@/lib/auth/onboarding-policy";
import logo from "../assets/main_icon/logo.png";

const fieldClass = "mt-2 min-h-12 w-full min-w-0 rounded-[13px] border border-[#DCE7E2] bg-[#F8FBFA] px-4 text-[14px] text-[#17211D] outline-none focus:border-[#00BC7C] focus:ring-2 focus:ring-[#00BC7C]/20";
const focusClass = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087A5B]";

export default function ProfileOnboarding({ initialProfile }: { initialProfile: ProfileSnapshot }) {
  const { update } = useSession();
  const [profile, setProfile] = useState<ProfileSnapshot>(initialProfile);
  const [step, setStep] = useState(1);
  const [career, setCareer] = useState(initialProfile.level === "new" ? "new" : initialProfile.level ? "experienced" : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const titles = ["현재 어떤 단계이신가요?", "어떤 직무를 준비하고 계신가요?", "학업 정보도 간단히 알려주세요.", "현재 고민"];
  const totalSteps = titles.length;
  const canNext = step === 1
    ? Boolean(profile.level && Object.hasOwn(PROFILE_LEVEL_LABELS, profile.level))
    : step === 2
      ? Boolean(profile.job && Object.hasOwn(PROFILE_JOB_LABELS, profile.job))
      : Boolean(validateProfileInput(profile, true));

  function setField(key: keyof ProfileSnapshot, value: string) {
    setProfile((current) => ({ ...current, [key]: value }));
    setError("");
  }

  function toggleConcern(value: string) {
    setProfile((current) => {
      const concerns = current.concerns ?? [];
      return {
        ...current,
        concerns: concerns.includes(value)
          ? concerns.filter((concern) => concern !== value)
          : [...concerns, value],
      };
    });
    setError("");
  }

  function goToStep(next: number) {
    setStep(next);
    setError("");
    requestAnimationFrame(() => heading.current?.focus());
  }

  async function save() {
    if (!canNext || submitting.current || expired) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/users/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          level: profile.level,
          job: profile.job,
          educationLevel: profile.educationLevel,
          graduationStatus: profile.graduationStatus,
          major: profile.major ?? "",
          concerns: profile.concerns ?? [],
        }),
      });
      if (response.status === 401) {
        setExpired(true);
        setError("로그인 시간이 만료되었습니다. 다시 로그인해주세요.");
        return;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok || data.onboardingCompleted !== true) {
        setError(response.status === 400 ? "필수 항목을 선택하고 입력 내용을 확인해주세요." : PROFILE_SAVE_ERROR);
        return;
      }
      const refreshed = await update();
      if (!refreshed || (refreshed as { onboardingCompleted?: boolean }).onboardingCompleted !== true) {
        setError("프로필은 저장되었지만 로그인 정보를 갱신하지 못했습니다. 다시 시도해주세요.");
        return;
      }
      // A full navigation removes redirects prefetched with the unfinished cookie.
      window.location.replace(getPostLoginTarget(new URLSearchParams(window.location.search).get("callbackUrl")));
    } catch {
      setError(PROFILE_SAVE_ERROR);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-[linear-gradient(180deg,#EAFEF3_0%,#F6FFFB_45%,#FFFFFF_100%)] px-4 py-6 [word-break:keep-all] [overflow-wrap:break-word] sm:px-6 sm:py-8">
      <section aria-label="프로필 온보딩" className="w-full min-w-0 max-w-[640px] rounded-[20px] border border-black/5 bg-white px-5 py-6 shadow-[0_22px_65px_rgba(15,23,42,0.08)] sm:rounded-[28px] sm:px-9 sm:py-8">
        <header>
          <div className="flex items-center gap-3">
            <Image src={logo} alt="RE:VIEW 로고" width={40} height={40} className="rounded-[12px]" priority />
            <span className="text-[17px] font-extrabold text-[#121212]">RE:VIEW</span>
            <span className="ml-auto rounded-full bg-[#E9FFF5] px-3 py-1 text-[11px] font-semibold text-[#087A5B]">1분이면 완료돼요.</span>
          </div>
          <h1 className="mt-5 text-[22px] font-extrabold leading-snug tracking-[-0.035em] text-[#121212] sm:text-[25px]">RE:VIEW 시작 전, 간단한 설정을 도와드릴게요</h1>
          <p className="mt-2 text-[13px] leading-6 text-[#667085]">면접 준비에 더 잘 맞는 경험을 위해 몇 가지만 알려주세요.</p>
        </header>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between text-[12px] font-semibold text-[#667085]">
            <span>{["경력 상태", "희망 직무", "학업 정보", "현재 고민"][step - 1]}</span>
            <span aria-live="polite">{step} / {totalSteps}</span>
          </div>
          <div role="progressbar" aria-label="온보딩 진행" aria-valuemin={0} aria-valuemax={totalSteps} aria-valuenow={step} className="h-1.5 overflow-hidden rounded-full bg-[#E5ECE8]">
            <div className="h-full rounded-full bg-[#00BC7C] transition-[width]" style={{ width: `${step / totalSteps * 100}%` }} />
          </div>
        </div>

        <form onSubmit={(event) => { event.preventDefault(); if (step < totalSteps && canNext && !saving) goToStep(step + 1); else if (step === totalSteps) void save(); }}>
          <h2 ref={heading} tabIndex={-1} className="mt-6 text-[18px] font-bold text-[#17211D] outline-none">{titles[step - 1]}</h2>
          <fieldset disabled={saving || expired} className="mt-4 min-w-0">
            <legend className="sr-only">{titles[step - 1]}</legend>
            {step === 1 && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {[{ value: "new", label: "신입이에요", detail: "첫 커리어를 준비하고 있어요" }, { value: "experienced", label: "경력이 있어요", detail: "쌓아온 경험으로 다음을 준비해요" }].map((option) => (
                    <button key={option.value} type="button" aria-pressed={career === option.value}
                      onClick={() => { setCareer(option.value); setField("level", option.value === "new" ? "new" : ""); }}
                      className={`min-h-[104px] rounded-[14px] border-2 bg-action-secondary px-4 py-4 text-left transition enabled:hover:bg-action-secondary/80 ${focusClass} ${career === option.value ? "border-action-primary ring-1 ring-action-primary" : "border-action-secondary"}`}>
                      <span className="flex items-center justify-between gap-2 text-[16px] font-bold text-action-primary">{option.label}<span aria-hidden="true">{career === option.value ? "✓" : "○"}</span></span>
                      <span className="mt-2 block text-[12px] leading-5 text-[#667085]">{option.detail}</span>
                    </button>
                  ))}
                </div>
                {career === "experienced" && (
                  <div className="mt-4">
                    <label htmlFor="career-level" className="text-[13px] font-semibold text-[#34443E]">경력 기간</label>
                    <select id="career-level" value={profile.level ?? ""} onChange={(event) => setField("level", event.target.value)} className={fieldClass}>
                      <option value="">선택해주세요</option>
                      {Object.entries(PROFILE_LEVEL_LABELS).filter(([value]) => value !== "new").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <p className="mb-4 text-[13px] leading-5 text-[#667085]">가장 준비하고 싶은 대표 직무 하나를 선택해주세요.</p>
                <div className="flex min-w-0 flex-wrap gap-2.5">
                  {Object.entries(PROFILE_JOB_LABELS).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={profile.job === value} onClick={() => setField("job", value)}
                      className={`min-h-11 max-w-full rounded-full border px-4 py-2 text-[14px] font-semibold transition ${focusClass} ${profile.job === value ? "border-action-primary bg-action-primary text-action-text enabled:hover:bg-action-hover" : "border-action-secondary bg-action-secondary text-action-primary enabled:hover:bg-action-secondary/80"}`}>
                      {profile.job === value && <span aria-hidden="true" className="mr-1">✓</span>}{label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {step === 3 && (
              <div className="space-y-4">
                <div>
                  <label htmlFor="education-level" className="text-[13px] font-semibold text-[#34443E]">최종학교 유형</label>
                  <select id="education-level" value={profile.educationLevel ?? ""} onChange={(event) => setField("educationLevel", event.target.value)} className={fieldClass}>
                    <option value="">선택해주세요</option>
                    {Object.entries(PROFILE_EDUCATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="graduation-status" className="text-[13px] font-semibold text-[#34443E]">졸업 상태</label>
                  <select id="graduation-status" value={profile.graduationStatus ?? ""} onChange={(event) => setField("graduationStatus", event.target.value)} className={fieldClass}>
                    <option value="">선택해주세요</option>
                    {Object.entries(PROFILE_GRADUATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="major" className="text-[13px] font-semibold text-[#34443E]">전공 <span className="font-normal text-[#667085]">(선택)</span></label>
                  <input id="major" value={profile.major ?? ""} onChange={(event) => setField("major", event.target.value)} maxLength={100} placeholder="예: 컴퓨터공학" className={fieldClass} />
                </div>
              </div>
            )}
            {step === 4 && (
              <>
                <p className="text-[13px] leading-5 text-[#667085]">선택한 고민을 참고하여 면접 피드백을 제공합니다.</p>
                <p className="mt-1 text-[12px] leading-5 text-[#667085]">여러 개를 선택할 수 있어요. 선택하지 않고 시작해도 괜찮아요.</p>
                <div className="mt-4 flex min-w-0 flex-wrap gap-2.5">
                  {Object.entries(PROFILE_CONCERN_LABELS).map(([value, label]) => {
                    const selected = (profile.concerns ?? []).includes(value);
                    return (
                      <button key={value} type="button" aria-pressed={selected} onClick={() => toggleConcern(value)}
                        className={`min-h-11 max-w-full rounded-full border px-4 py-2 text-[14px] font-semibold transition ${focusClass} ${selected ? "border-action-primary bg-action-primary text-action-text enabled:hover:bg-action-hover" : "border-action-secondary bg-action-secondary text-action-primary enabled:hover:bg-action-secondary/80"}`}>
                        {selected && <span aria-hidden="true" className="mr-1">✓</span>}{label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </fieldset>
          {error && <p role="alert" className="mt-4 text-[13px] leading-5 text-[#D92D20]">{error}</p>}
          {expired && <Link href="/login?callbackUrl=/auth/after-login" className={`mt-3 inline-block text-sm font-semibold text-[#087A5B] underline ${focusClass}`}>다시 로그인</Link>}
          <div className="mt-6 flex gap-3">
            <button type="button" disabled={step === 1 || saving || expired} onClick={() => goToStep(step - 1)} className={`min-h-12 flex-1 rounded-[13px] border border-action-secondary bg-action-secondary px-4 text-[14px] font-semibold text-action-primary disabled:cursor-not-allowed disabled:opacity-40  enabled:hover:bg-action-secondary/80${focusClass}`}>이전</button>
            <button type="submit" disabled={!canNext || saving || expired} className={`inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-[13px] bg-action-primary px-4 text-[14px] font-bold text-action-text shadow-[0_10px_24px_rgba(4,120,87,0.18)] transition disabled:cursor-not-allowed disabled:bg-[#8FDABF] disabled:shadow-none  enabled:hover:bg-action-hover${focusClass}`}>
              {saving && <svg aria-hidden="true" className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" strokeOpacity="0.3" /><path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" strokeWidth="3" /></svg>}
              {saving ? "저장 중..." : step === totalSteps ? "저장하고 시작하기" : "다음"}
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
