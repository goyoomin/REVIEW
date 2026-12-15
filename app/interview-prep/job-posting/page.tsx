"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import DashboardLayout from "@/app/components/DashboardLayout";

type Profile = {
  job: string;
  level: string;
  concerns: string[];
  jobDetail: string;
  targetCompany: string;
};

type GeneratedQuestion = {
  question: string;
  type: "technical" | "project" | "behavior" | "fit";
  difficulty: "basic" | "medium" | "deep";
  intent: string;
  answerGuide: string;
};

type PrepResult = {
  id: string;
  postingText: string;
  jobPostingId?: string;
  jobSource?: string;
  organization?: string;
  postingTitle?: string;
  resumeId?: string;
  resumeFileName?: string;
  postingSummary: string;
  targetRole: string;
  keywords: string[];
  focusAreas: string[];
  questions: GeneratedQuestion[];
  prepNotes: string[];
  gaps: string[];
  createdAt: string | null;
};

type ResumeMeta = {
  id: string;
  fileName: string;
  hasGeneratedQuestions?: boolean;
  questionsGeneratedAt?: string | null;
};

const emptyProfile: Profile = {
  job: "",
  level: "",
  concerns: [],
  jobDetail: "",
  targetCompany: "",
};

const jobLabels: Record<string, string> = {
  planning: "기획/전략",
  backend: "백엔드",
  frontend: "프론트엔드",
  security: "보안",
  data: "데이터/AI",
  design: "디자인",
  marketing: "마케팅",
};

const levelLabels: Record<string, string> = {
  new: "신입",
  junior: "1~3년",
  mid: "3~7년",
  senior: "7년 이상",
};

const concernLabels: Record<string, string> = {
  structure: "답변 구조",
  speed: "말 빠름",
  filler: "추임새",
  confidence: "자신감",
  content: "내용 부족",
};

const typeLabels: Record<GeneratedQuestion["type"], string> = {
  technical: "기술",
  project: "프로젝트",
  behavior: "경험",
  fit: "적합도",
};

const difficultyLabels: Record<GeneratedQuestion["difficulty"], string> = {
  basic: "기본",
  medium: "중간",
  deep: "심화",
};

const JOB_POSTING_MAX_CHARS = 12_000;

function formatDate(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return date.toLocaleString("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function JobPostingPrepPage() {
  const router = useRouter();
  const { status } = useSession();
  const [profile, setProfile] = useState<Profile>(emptyProfile);
  const [posting, setPosting] = useState("");
  const [selectedJob, setSelectedJob] = useState<{
    ref: string;
  } | null>(null);
  const [selectedJobLabel, setSelectedJobLabel] = useState("");
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [loadingPosting, setLoadingPosting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<PrepResult | null>(null);
  const [recentItems, setRecentItems] = useState<PrepResult[]>([]);
  const [resumes, setResumes] = useState<ResumeMeta[]>([]);
  const [generationMode, setGenerationMode] = useState<"posting_only" | "personalized">("posting_only");
  const [selectedResumeId, setSelectedResumeId] = useState("");
  const [selectedQuestionIndexes, setSelectedQuestionIndexes] = useState<number[]>([]);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    if (status === "loading") return;
    if (status !== "authenticated") { setLoadingProfile(false); return; }
    const controller = new AbortController();
    async function loadProfile() {
      setLoadingProfile(true);
      setProfileError("");
      try {
        const response = await fetch("/api/users/profile", { cache: "no-store", signal: controller.signal });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok || !data.profile || typeof data.profile !== "object" || Array.isArray(data.profile)) throw new Error("profile unavailable");
        if (controller.signal.aborted) return;
        const nextProfile = data.profile;
        setProfile({
          job: typeof nextProfile.job === "string" ? nextProfile.job : "",
          level: typeof nextProfile.level === "string" ? nextProfile.level : "",
          concerns: Array.isArray(nextProfile.concerns) ? nextProfile.concerns : [],
          jobDetail: typeof nextProfile.jobDetail === "string" ? nextProfile.jobDetail : "",
          targetCompany: typeof nextProfile.targetCompany === "string" ? nextProfile.targetCompany : "",
        });
      } catch {
        if (!controller.signal.aborted) setProfileError("프로필 정보를 불러오지 못했습니다. 다시 시도해 주세요.");
      } finally {
        if (!controller.signal.aborted) setLoadingProfile(false);
      }
    }
    void loadProfile();
    return () => controller.abort();
  }, [status, profileAttempt]);

  useEffect(() => {
    if (status === "loading") return;

    if (status === "unauthenticated") {
      setLoadingProfile(false);
      return;
    }

    const loadInitialData = async () => {
      try {
        const [recentRes, resumeRes] = await Promise.all([
          fetch("/api/interview-prep/job-posting", { method: "GET" }),
          fetch("/api/users/resume", { cache: "no-store" }),
        ]);

        const recentData = await recentRes.json().catch(() => null);
        if (recentRes.ok && recentData?.ok && Array.isArray(recentData.items)) {
          setRecentItems(recentData.items);
        }

        const resumeData = await resumeRes.json().catch(() => null);
        if (resumeRes.ok && resumeData?.ok && Array.isArray(resumeData.resumes)) {
          const analyzed = (resumeData.resumes as ResumeMeta[])
            .filter((resume) => resume.hasGeneratedQuestions)
            .sort((left, right) => {
              const leftTime = left.questionsGeneratedAt
                ? new Date(left.questionsGeneratedAt).getTime()
                : 0;
              const rightTime = right.questionsGeneratedAt
                ? new Date(right.questionsGeneratedAt).getTime()
                : 0;
              return rightTime - leftTime;
            });
          setResumes(analyzed);
        }
      } catch (error) {
        console.error("job prep initial load failed:", error);
      }
    };

    loadInitialData();
  }, [status]);

  useEffect(() => {
    setSelectedQuestionIndexes(result ? result.questions.slice(0, 3).map((_, index) => index) : []);
  }, [result]);

  useEffect(() => {
    if (status !== "authenticated") return;
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const jobRef = params.get("jobRef")?.trim() ?? "";
    const legacyJobId = params.get("jobId")?.trim() ?? "";
    const legacySource = params.get("source")?.trim() === "company" ? "company" : "public";
    const resolvedRef = jobRef || (legacyJobId ? `${legacySource}:${legacyJobId}` : "");

    if (!resolvedRef) return;

    if (!jobRef && legacyJobId) {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("jobRef", resolvedRef);
      nextUrl.searchParams.delete("jobId");
      nextUrl.searchParams.delete("source");
      window.history.replaceState(null, "", nextUrl.toString());
    }

    setSelectedJob({ ref: resolvedRef });

    const loadSelectedPosting = async () => {
      try {
        setLoadingPosting(true);
        setErrorMessage("");

        const response = await fetch(
          `/api/interview-prep/job-posting?jobRef=${encodeURIComponent(resolvedRef)}`,
          { cache: "no-store" }
        );
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok || !data.job?.postingText) {
          throw new Error(data?.error ?? "선택한 공고를 불러오지 못했습니다.");
        }

        setPosting(data.job.postingText);
        setSelectedJobLabel(
          [data.job.organization, data.job.title].filter(Boolean).join(" / ")
        );
      } catch (error) {
        setSelectedJob(null);
        setSelectedJobLabel("");
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "선택한 공고를 불러오지 못했습니다."
        );
      } finally {
        setLoadingPosting(false);
      }
    };

    void loadSelectedPosting();
  }, [status]);

  const profileSummary = [
    jobLabels[profile.job] ?? "직군 미설정",
    levelLabels[profile.level] ?? "레벨 미설정",
    profile.concerns.length > 0
      ? profile.concerns.map((item) => concernLabels[item] ?? item).join(", ")
      : "고민 미설정",
  ];

  const canAnalyze =
    status === "authenticated" &&
    posting.trim().length >= 30 &&
    (generationMode === "posting_only" || resumes.some(resume => resume.id === selectedResumeId)) &&
    !generating &&
    !loadingPosting;

  const selectRecentPrep = (item: PrepResult) => {
    setResult(item);
    setPosting(item.postingText ?? "");
    setSelectedJob(null);
    setSelectedJobLabel([item.organization, item.postingTitle].filter(Boolean).join(" / "));
    setErrorMessage("");
  };

  const onGenerate = async () => {
    if (status !== "authenticated") {
      setErrorMessage("로그인 후 사용할 수 있습니다.");
      return;
    }

    if (!canAnalyze) return;

    try {
      setGenerating(true);
      setErrorMessage("");

      const res = await fetch("/api/interview-prep/job-posting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postingText: posting,
          jobPostingRef: selectedJob?.ref,
          generationMode,
          resumeId: generationMode === "personalized" ? selectedResumeId : undefined,
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.ok) {
        setErrorMessage(data?.error ?? "공고 기반 질문 생성에 실패했습니다.");
        return;
      }

      const nextResult = data.data as PrepResult;
      setResult(nextResult);
      setRecentItems((prev) => [
        nextResult,
        ...prev.filter((item) => item.id !== nextResult.id),
      ].slice(0, 5));
    } catch (error) {
      console.error("job prep generate failed:", error);
      setErrorMessage("네트워크 오류로 질문 생성에 실패했습니다.");
    } finally {
      setGenerating(false);
    }
  };

  const toggleQuestion = (index: number) => {
    setSelectedQuestionIndexes((current) => {
      if (current.includes(index)) return current.filter((item) => item !== index);
      if (current.length >= 3) return current;
      return [...current, index].sort((a, b) => a - b);
    });
  };

  const startInterview = (mode: "upload" | "live") => {
    if (!result) return;
    const questions = selectedQuestionIndexes
      .map((index) => result.questions[index]?.question?.trim() ?? "")
      .filter(Boolean);
    if (questions.length === 0) {
      setErrorMessage("면접에 사용할 질문을 한 개 이상 선택해주세요.");
      return;
    }

    if (mode === "upload") {
      sessionStorage.setItem(
        "record:questions",
        JSON.stringify({ questions, source: "job-prep", prepId: result.id })
      );
      router.push("/record/upload/step2");
      return;
    }

    sessionStorage.setItem(
      "record:live_questions",
      JSON.stringify({
        prepId: result.id,
        selectedQuestions: questions.map((text, index) => ({
          id: `job-prep-${result.id}-${index}`,
          text,
          type: "job-prep",
        })),
      })
    );
    router.push("/record/live");
  };

  return (
    <DashboardLayout active="jobs">
      <div className="page-container page-container--compact">
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-[28px] font-extrabold text-[#121212]">
            채용공고 기반 면접 준비
          </h1>
          <p className="mt-2 text-[13px] text-black/55">
            공고 내용을 붙여넣으면 AI가 내 프로필에 맞춰 질문과 준비 방향을 생성해 저장합니다.
          </p>
        </div>

        <Link
          href="/jobs"
          className="inline-flex h-10 items-center justify-center rounded-[12px] border border-action-secondary bg-action-secondary px-4 text-[13px] font-extrabold text-action-primary transition hover:bg-action-secondary/80"
        >
          채용정보로
        </Link>
      </div>

      <section aria-label="질문 생성 기준" className="rounded-[18px] border border-black/5 bg-white p-5 shadow-[0_4px_16px_rgba(0,0,0,0.04)] sm:p-6">
        <fieldset className="mb-5 flex flex-wrap gap-x-6 gap-y-2" disabled={generating}>
          <legend className="mb-2 text-[15px] font-bold">질문 생성 방식</legend>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="job-prep-mode" checked={generationMode === "posting_only"} onChange={() => setGenerationMode("posting_only")} />
            채용공고만 사용
          </label>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="job-prep-mode" checked={generationMode === "personalized"} onChange={() => setGenerationMode("personalized")} />
            채용공고 + 이력서 + 프로필
          </label>
        </fieldset>
        {generationMode === "personalized" && (
          <div className="grid gap-5 lg:grid-cols-2 lg:gap-8">
            <div>
              <h2 className="text-[15px] font-bold text-[#121212]">내 준비 기준</h2>
              <p className="mt-1 text-[12px] leading-5 text-black/45">
                저장한 직군, 레벨, 고민을 질문에 반영합니다.
              </p>
              {status === "authenticated" && profileError ? <div className="mt-3 text-[13px] leading-6">
                <p role="alert" className="text-[#B42318]">{profileError}</p>
                <p className="text-black/55">준비 기준을 표시하지 못했습니다. 질문 생성 시에는 서버에 저장된 최신 프로필을 사용합니다.</p>
                <button type="button" className="min-h-11 font-semibold text-action-primary underline underline-offset-4" onClick={() => setProfileAttempt(value => value + 1)}>프로필 다시 불러오기</button>
              </div> : status === "authenticated" ? <div className="mt-3 flex flex-wrap gap-2" aria-live="polite">
                {profileSummary.map((item) => (
                  <span key={item} className="rounded-[10px] bg-[#E9FFF5] px-3 py-2 text-[12px] font-semibold text-[#008A5F]">
                    {loadingProfile ? "불러오는 중..." : item}
                  </span>
                ))}
              </div> : null}
            </div>

            {status === "authenticated" && (
              <div className="border-t border-black/5 pt-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
                <label htmlFor="job-prep-resume" className="block text-[15px] font-bold text-[#121212]">
                  질문에 반영할 이력서
                </label>
                <select
                  id="job-prep-resume"
                  value={selectedResumeId}
                  onChange={(event) => setSelectedResumeId(event.target.value)}
                  className="mt-3 h-11 w-full rounded-[12px] border border-black/10 bg-white px-3 text-[13px] font-medium text-black/65 outline-none focus:ring-2 focus:ring-[#00BC7C]/30"
                >
                  <option value="">이력서를 선택하세요</option>
                  {resumes.map((resume) => (
                    <option key={resume.id} value={resume.id}>{resume.fileName}</option>
                  ))}
                </select>
                <p className="mt-2 text-[12px] leading-5 text-black/45">
                  {resumes.length > 0 ? "질문에 반영할 분석 완료 이력서를 선택하세요." : "선택할 이력서가 없습니다. 이력서 메뉴에서 먼저 분석을 완료해 주세요."}
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {status === "unauthenticated" && (
        <section className="mt-5 rounded-[18px] border border-black/5 bg-white p-6 shadow-[0_4px_16px_rgba(0,0,0,0.04)]">
          <div className="text-[16px] font-extrabold text-[#121212]">
            로그인이 필요합니다
          </div>
          <p className="mt-2 text-[13px] leading-6 text-black/55">
            마이페이지 프로필과 생성 기록을 불러오려면 로그인 후 이용해주세요.
          </p>
          <Link
            href="/login?callbackUrl=/interview-prep/job-posting"
            className="mt-5 inline-flex h-11 items-center justify-center rounded-[12px] bg-action-primary px-5 text-[13px] font-extrabold text-action-text transition hover:bg-action-hover"
          >
            로그인하기
          </Link>
        </section>
      )}

      <section className="mt-5 rounded-[18px] border border-black/5 bg-white p-6 shadow-[0_4px_16px_rgba(0,0,0,0.04)]">
        <label htmlFor="job-prep-posting" className="block text-[16px] font-bold text-[#121212]">
          채용공고 내용
        </label>
        <p id="job-prep-posting-help" className="mt-1 text-[13px] leading-6 text-black/45">
          주요 업무, 자격 요건, 우대 사항을 붙여넣고 질문을 생성하세요.
        </p>
        <textarea
          id="job-prep-posting"
          aria-describedby="job-prep-posting-help"
          value={posting}
          onChange={(event) => setPosting(event.target.value)}
          maxLength={JOB_POSTING_MAX_CHARS}
          placeholder="잡코리아, 사람인, 원티드 등에 있는 주요 업무, 자격 요건, 우대 사항을 그대로 붙여넣으세요."
          className="mt-3 min-h-[220px] w-full resize-y rounded-[14px] border border-black/10 p-4 text-[14px] leading-7 text-black/70 outline-none transition placeholder:text-black/30 focus:ring-2 focus:ring-[#00BC7C]/30"
        />

        {(selectedJobLabel || loadingPosting) && (
          <div className="mt-3 rounded-[12px] border border-[#00BC7C]/20 bg-[#E9FFF5] px-4 py-3 text-[12px] font-extrabold text-[#008A5F]">
            {loadingPosting
              ? "선택한 공고를 불러오는 중입니다."
              : `선택한 공고: ${selectedJobLabel}`}
          </div>
        )}

        <div className="mt-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="text-[12px] font-bold text-black/40">
            {posting.length.toLocaleString("ko-KR")} / {JOB_POSTING_MAX_CHARS.toLocaleString("ko-KR")}자
          </div>
          <button
            type="button"
            disabled={!canAnalyze}
            onClick={onGenerate}
            className={[
              "h-11 rounded-[12px] px-5 text-[13px] font-extrabold transition",
              canAnalyze
                ? "bg-action-primary text-action-text active:scale-[0.98] enabled:hover:bg-action-hover"
                : "cursor-not-allowed bg-gray-200 text-black/35",
            ].join(" ")}
          >
            {loadingPosting
              ? "공고 불러오는 중..."
              : generating
                ? "AI 생성 중..."
                : "AI 질문 생성하기"}
          </button>
        </div>

        {errorMessage && (
          <div className="mt-4 rounded-[12px] bg-[#FFF1F1] px-4 py-3 text-[13px] font-bold text-[#B42318]">
            {errorMessage}
          </div>
        )}
      </section>

      {recentItems.length > 0 && (
        <details className="mt-5 rounded-[18px] border border-black/5 bg-white p-5 shadow-[0_4px_16px_rgba(0,0,0,0.04)] sm:p-6">
          <summary className="cursor-pointer text-[14px] font-bold text-[#121212]">
            최근 생성 기록 <span className="ml-1 text-[12px] font-medium text-black/45">{recentItems.length}개 · 최근 10개까지 저장</span>
          </summary>
          <div className="mt-4 flex flex-wrap gap-2">
            {recentItems.map((item, index) => (
              <button
                key={
                  item.id ||
                  `${item.createdAt ?? "unknown"}-${item.targetRole || "prep"}-${index}`
                }
                type="button"
                disabled={loadingPosting || generating}
                onClick={() => selectRecentPrep(item)}
                className={[
                  "rounded-[12px] border px-4 py-3 text-left transition",
                  result?.id === item.id
                    ? "border-action-primary bg-action-secondary text-action-primary ring-1 ring-action-primary enabled:hover:bg-action-secondary/80"
                    : "border-action-secondary bg-action-secondary text-action-primary enabled:hover:bg-action-secondary/80",
                ].join(" ")}
              >
                <div className="text-[12px] font-extrabold">
                  {item.targetRole || "공고 분석"}
                </div>
                <div className="mt-1 text-[11px] font-bold opacity-70">
                  {formatDate(item.createdAt)}
                </div>
              </button>
            ))}
          </div>
        </details>
      )}

      {result && (
        <div className="mt-7 grid grid-cols-1 gap-6 xl:grid-cols-[0.9fr_1.1fr]">
          <section className="rounded-[18px] border border-black/5 bg-white p-6 shadow-[0_4px_16px_rgba(0,0,0,0.04)]">
            <div className="text-[15px] font-bold text-[#121212]">공고 분석 요약</div>
            <div className="mt-4 rounded-[12px] border border-black/5 bg-[#F9FAFB] px-4 py-3 text-[13px] leading-6 text-black/65">
              {result.postingSummary || "요약 정보가 없습니다."}
            </div>
            {result.resumeFileName ? (
              <div className="mt-3 rounded-[12px] border border-[#00BC7C]/20 bg-[#E9FFF5] px-4 py-3 text-[12px] font-extrabold text-[#008A5F]">
                반영한 이력서: {result.resumeFileName}
              </div>
            ) : null}

            <div className="mt-6 text-[15px] font-bold text-[#121212]">핵심 키워드</div>
            <div className="mt-4 flex flex-wrap gap-2">
              {result.keywords.map((keyword) => (
                <span
                  key={keyword}
                  className="rounded-[10px] border border-[#00BC7C]/20 bg-[#E9FFF5] px-3 py-2 text-[12px] font-extrabold text-[#008A5F]"
                >
                  {keyword}
                </span>
              ))}
            </div>

            <div className="mt-6 text-[15px] font-bold text-[#121212]">중점 준비 역량</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {result.focusAreas.map((item) => (
                <span
                  key={item}
                  className="rounded-[10px] bg-[#EEF4FF] px-3 py-2 text-[12px] font-extrabold text-[#3156A3]"
                >
                  {item}
                </span>
              ))}
            </div>

            <div className="mt-6 text-[15px] font-bold text-[#121212]">준비 방향</div>
            <div className="mt-4 space-y-3">
              {result.prepNotes.map((note) => (
                <div
                  key={note}
                  className="rounded-[12px] border border-black/5 bg-[#F9FAFB] px-4 py-3 text-[13px] leading-6 text-black/65"
                >
                  {note}
                </div>
              ))}
            </div>

            {result.gaps.length > 0 && (
              <>
                <div className="mt-6 text-[15px] font-bold text-[#121212]">
                  추가 점검 항목
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {result.gaps.map((item) => (
                    <span
                      key={item}
                      className="rounded-[10px] bg-[#FFF6E5] px-3 py-2 text-[12px] font-extrabold text-[#9A6400]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="rounded-[18px] border border-black/5 bg-white p-6 shadow-[0_4px_16px_rgba(0,0,0,0.04)]">
            <div className="flex items-center justify-between gap-4">
              <div className="text-[15px] font-bold text-[#121212]">AI 추천 면접 질문</div>
              <div className="text-[12px] font-bold text-black/40">
                {result.questions.length}개 생성
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {result.questions.map((item, index) => (
                <label
                  key={`${item.question}-${index}`}
                  className={[
                    "block cursor-pointer rounded-[14px] border p-4 transition",
                    selectedQuestionIndexes.includes(index)
                      ? "border-[#00BC7C]/40 bg-[#F1FFF8]"
                      : "border-black/5 bg-[#F9FAFB]",
                  ].join(" ")}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selectedQuestionIndexes.includes(index)}
                      onChange={() => toggleQuestion(index)}
                      className="h-4 w-4 accent-[#00BC7C]"
                    />
                    <span className="rounded-[8px] bg-white px-2 py-1 text-[11px] font-extrabold text-black/45">
                      {typeLabels[item.type]}
                    </span>
                    <span className="rounded-[8px] bg-white px-2 py-1 text-[11px] font-extrabold text-black/45">
                      {difficultyLabels[item.difficulty]}
                    </span>
                    <span className="text-[12px] font-extrabold text-[#00BC7C]">
                      Q{index + 1}
                    </span>
                  </div>
                  <div className="mt-3 text-[14px] font-bold leading-7 text-[#121212]">
                    {item.question}
                  </div>
                  <div className="mt-3 text-[12px] leading-6 text-black/50">
                    {item.intent}
                  </div>
                  <div className="mt-3 rounded-[10px] bg-white px-3 py-2 text-[12px] leading-6 text-black/55">
                    {item.answerGuide}
                  </div>
                </label>
              ))}
            </div>

            <div className="mt-5 rounded-[14px] border border-[#DDE8E2] bg-white p-4">
              <p className="text-[12px] font-bold text-black/45">
                면접 흐름에서 사용할 질문을 최대 3개까지 선택하세요. 현재 {selectedQuestionIndexes.length}개 선택됨
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={selectedQuestionIndexes.length === 0}
                  onClick={() => startInterview("upload")}
                  className="h-11 rounded-[12px] border border-action-secondary bg-action-secondary px-4 text-[13px] font-extrabold text-action-primary disabled:cursor-not-allowed disabled:opacity-40 enabled:hover:bg-action-secondary/80"
                >
                  이 질문으로 업로드 면접
                </button>
                <button
                  type="button"
                  disabled={selectedQuestionIndexes.length === 0}
                  onClick={() => startInterview("live")}
                  className="h-11 rounded-[12px] bg-action-primary px-4 text-[13px] font-extrabold text-action-text disabled:cursor-not-allowed disabled:opacity-40 enabled:hover:bg-action-hover"
                >
                  이 질문으로 실시간 면접
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      <div className="h-8" />
      </div>
    </DashboardLayout>
  );
}
