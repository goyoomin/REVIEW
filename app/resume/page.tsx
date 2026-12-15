"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";

import PageHeader from "@/app/components/PageHeader";
import DashboardLayout from "../components/DashboardLayout";
import { useAccessibleDialog } from "../hooks/useAccessibleDialog";
import uploadIcon from "../assets/main_icon/upload.png";
import checkIcon from "../assets/main_icon/check_symbol.png";
import alertIcon from "../assets/main_icon/alert_sign.png";
import { uploadResumeWithFallback } from "@/lib/client/resume-upload";

type UploadStatus = "idle" | "uploading" | "success" | "error";
type ModalTab = "preview" | "questions";

type ResumeMeta = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string | null;
};

type GeneratedQuestions = {
  summary: {
    candidateProfile: string;
    coreSkills: string[];
    questionDesignNotes: string[];
  };
  parsed: {
    projects: Array<{
      name: string;
      role: string;
      tech: string[];
      summary: string;
      details: string[];
      questionTags: string[];
    }>;
    experiences: Array<{
      type: string;
      name: string;
      summary: string;
      questionTags: string[];
    }>;
    skills: Array<{
      name: string;
      questionTags: string[];
    }>;
    selfIntro: {
      motivation: string;
      strength: string;
      personality: string;
      goals: string[];
    };
  };
  questions: {
    project: QuestionItem[];
    technical: QuestionItem[];
    star: QuestionItem[];
    prep: QuestionItem[];
    cer: QuestionItem[];
  };
  validation: {
    resumeGrounded: boolean;
    notes: string[];
  };
};

type QuestionItem = {
  question: string;
  difficulty: string;
  source: string;
  intent: string;
};

export default function ResumePage() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [resumes, setResumes] = useState<ResumeMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [status, setStatus] = useState<UploadStatus>("idle");
  const [message, setMessage] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ResumeMeta | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteMessage, setDeleteMessage] = useState("");
  const [previewResume, setPreviewResume] = useState<ResumeMeta | null>(null);

  const fileLabel = useMemo(() => {
    if (!selectedFile) return "아직 선택한 파일이 없습니다.";
    return `${selectedFile.name} · ${formatFileSize(selectedFile.size)}`;
  }, [selectedFile]);

  const canUpload = !!selectedFile && status !== "uploading";

  const loadResumes = useCallback(async () => {
      setLoading(true);
      setLoadError(false);
      try {
        const res = await fetch("/api/users/resume", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; resumes?: ResumeMeta[] } | null;

        if (!res.ok || !data?.ok || !Array.isArray(data.resumes)) {
          throw new Error("이력서 목록을 불러오지 못했습니다.");
        }

        setResumes(data.resumes);
      } catch {
        setLoadError(true);
      } finally {
        setLoading(false);
      }
  }, []);

  useEffect(() => {
    void loadResumes();
  }, [loadResumes]);

  const onSelectFile = (file: File | null) => {
    setSelectedFile(file);
    setStatus("idle");
    setMessage("");
  };

  const onUpload = async () => {
    if (!selectedFile) {
      setStatus("error");
      setMessage("업로드할 이력서 파일을 먼저 선택해 주세요.");
      return;
    }

    try {
      setStatus("uploading");
      setMessage("파일 무결성을 확인하는 중입니다...");

      const checksumBuffer = await crypto.subtle.digest(
        "SHA-256",
        await selectedFile.arrayBuffer()
      );
      const checksumHex = Array.from(new Uint8Array(checksumBuffer), (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("");
      const contentType = selectedFile.type || "application/octet-stream";

      const prepareRes = await fetch("/api/users/resume/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare",
          fileName: selectedFile.name,
          contentType,
          size: selectedFile.size,
          checksumHex,
        }),
      });
      const prepareData = (await prepareRes.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            uploadUrl?: string;
            ticket?: string;
            headers?: Record<string, string>;
            serverUploadMaxFileSizeBytes?: number;
          }
        | null;
      if (
        !prepareRes.ok ||
        !prepareData?.ok ||
        !prepareData.uploadUrl ||
        !prepareData.ticket
      ) {
        throw new Error(prepareData?.error ?? "이력서 업로드 권한을 받지 못했습니다.");
      }

      setMessage("이력서를 안전한 저장소로 직접 업로드하는 중입니다...");
      const serverResponse = await uploadResumeWithFallback({
        file: selectedFile,
        uploadUrl: prepareData.uploadUrl,
        headers: prepareData.headers,
        serverUploadMaxFileSizeBytes: prepareData.serverUploadMaxFileSizeBytes,
        onServerUpload: () => setMessage("이력서를 서버를 통해 안전하게 저장하는 중입니다..."),
      });

      setMessage("업로드한 파일을 확인하는 중입니다...");
      const completeRes = serverResponse ?? await fetch("/api/users/resume/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete", ticket: prepareData.ticket }),
      });
      const data = (await completeRes.json().catch(() => null)) as
        | { ok?: boolean; error?: string; resumes?: ResumeMeta[]; deletionPending?: boolean }
        | null;
      if (!completeRes.ok || !data?.ok || !Array.isArray(data.resumes)) {
        throw new Error(data?.error ?? "이력서 업로드 완료 확인에 실패했습니다.");
      }

      setResumes(data.resumes);
      setStatus("success");
      setMessage("이력서가 저장되었습니다.");
      setSelectedFile(null);
    } catch (error) {
      setStatus("error");
      setMessage(error instanceof Error ? error.message : "이력서 업로드에 실패했습니다.");
    }
  };

  const onDelete = async (resumeId: string) => {
    if (deletingId) return;
    try {
      setDeletingId(resumeId);
      setDeleteMessage("");

      const res = await fetch(`/api/users/resume?id=${encodeURIComponent(resumeId)}`, { method: "DELETE" });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; resumes?: ResumeMeta[]; deletionPending?: boolean }
        | null;

      if (!res.ok || !data?.ok || !Array.isArray(data.resumes)) {
        throw new Error(data?.error ?? "이력서 삭제에 실패했습니다.");
      }

      setResumes(data.resumes);
      setDeleteTarget(null);
      setDeleteMessage(data.deletionPending ? "삭제 요청을 저장했습니다. 남은 파일 정리는 자동으로 재시도합니다." : "이력서를 삭제했습니다.");

      if (previewResume?.id === resumeId) {
        setPreviewResume(null);
      }
    } catch (error) {
      setDeleteMessage(error instanceof Error ? error.message : "이력서 삭제에 실패했습니다.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <DashboardLayout active="resume">
        <PageHeader eyebrow="Resume Library" title="이력서 관리" description="이력서를 저장하고 내용을 확인하거나, 이력서를 바탕으로 면접 질문을 만들어 보세요." containerClassName="aligned-title-header page-container page-container--compact" />
      <section
        className="page-container page-container--compact rounded-[12px] border border-black/5 bg-white p-5 sm:p-6"
      >
        <div className="flex flex-col gap-5">
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-[20px] font-bold text-[#121212]">새 이력서 업로드</h2>
              {resumes.length > 0 && !loading && (
                <div className="rounded-full bg-[#E9FFF5] px-3 py-1 text-[11px] font-extrabold text-[#087A5B]">
                  {resumes.length}개 저장됨
                </div>
              )}
            </div>

            <div className={`mt-4 flex flex-col gap-4 rounded-[16px] border border-dashed p-4 sm:flex-row sm:items-center sm:justify-between ${selectedFile ? "border-[#8BDDBA] bg-[#F3FCF7]" : "border-[#D7E5DC] bg-[#F8FBF9]"}`}>
              <div className="flex min-w-0 items-center gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-white shadow-[0_8px_20px_rgba(0,0,0,0.04)]">
                  <Image src={uploadIcon} alt="" width={22} height={22} />
                </div>

                <div className="min-w-0">
                  <div className="[overflow-wrap:anywhere] text-[14px] font-extrabold text-[#121212]">{fileLabel}</div>
                  <div className="mt-1 text-[12px] text-[#68766F]">PDF, DOC, DOCX 파일을 선택해 주세요.</div>
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-[12px] border border-[#C9DDD0] bg-white px-4 py-3 text-[13px] font-extrabold text-[#121212] transition hover:bg-[#ECF8F0] focus-within:ring-2 focus-within:ring-[#08B979]">
                <Image src={uploadIcon} alt="" width={16} height={16} />
                파일 선택
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  className="sr-only"
                  disabled={status === "uploading"}
                  onChange={(e) => {
                    onSelectFile(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onUpload}
                disabled={!canUpload}
                className="ui-button ui-button--primary w-full sm:w-auto sm:min-w-[132px]"
              >
                {status === "uploading" ? "처리 중..." : "이력서 저장"}
              </button>
              {!selectedFile && status === "idle" && (
                <span className="text-[12px] text-[#68766F]">파일을 선택하면 저장할 수 있습니다.</span>
              )}
            </div>

            <div className={status === "idle" ? "" : "mt-4"} aria-live="polite">
              {status === "uploading" && (
                <StatusBox
                  tone="neutral"
                  icon={<Spinner />}
                  title="이력서를 처리하고 있습니다."
                  message={message}
                />
              )}

              {status === "success" && message && (
                <StatusBox
                  tone="success"
                  icon={<Image src={checkIcon} alt="success" width={18} height={18} />}
                  title="작업이 완료되었습니다."
                  message={message}
                />
              )}

              {status === "error" && message && (
                <StatusBox
                  tone="error"
                  icon={<Image src={alertIcon} alt="error" width={18} height={18} />}
                  title="오류가 발생했습니다."
                  message={message}
                />
              )}
            </div>
          </div>
        </div>
      </section>

      <section
        className="page-container page-container--compact mt-5 rounded-[12px] border border-black/5 bg-white p-5 sm:p-6"
      >
        <div>
          <div className="text-[20px] font-bold text-[#121212]">저장된 이력서</div>
          <div className="mt-1 text-[12px] text-[#68766F]">
            업로드한 이력서를 최신순으로 확인하고, 질문 생성에 바로 활용할 수 있습니다.
          </div>
        </div>
        {deleteMessage && (
          <p className="mt-4 rounded-xl bg-[#F3FCF7] px-4 py-3 text-[13px] text-[#14543C]" role="status">
            {deleteMessage}
          </p>
        )}
        {loadError && resumes.length > 0 && (
          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13px] text-amber-900 sm:flex-row sm:items-center sm:justify-between" role="alert">
            <span>목록을 새로 고치지 못했습니다. 현재 표시된 이력서는 그대로 보입니다.</span>
            <button type="button" onClick={() => void loadResumes()} className="min-h-11 shrink-0 rounded-xl border border-amber-300 bg-action-secondary px-4 font-bold enabled:hover:bg-action-secondary/80">
              다시 시도
            </button>
          </div>
        )}

        <div className="mt-4">
          {loading && resumes.length === 0 ? (
            <div className="space-y-3">
              <div className="h-5 w-28 rounded bg-[#ECECEC]" />
              <div className="h-4 w-full rounded bg-[#F1F1F1]" />
              <div className="h-4 w-3/4 rounded bg-[#F1F1F1]" />
            </div>
          ) : loadError && resumes.length === 0 ? (
            <div className="py-8 text-center" role="alert">
              <p className="text-[14px] font-bold text-[#121212]">이력서 목록을 불러오지 못했습니다.</p>
              <button type="button" onClick={() => void loadResumes()} className="mt-4 min-h-11 rounded-xl border border-action-secondary bg-action-secondary px-5 text-[14px] font-bold text-action-primary enabled:hover:bg-action-secondary/80">
                다시 시도
              </button>
            </div>
          ) : resumes.length > 0 ? (
            <div className="space-y-3">
              {resumes.map((resume, index) => (
                <div
                  key={resume.id}
                  className="flex min-w-0 flex-col gap-4 border-t border-[#E1E8E4] py-4 md:flex-row md:items-center md:justify-between"
                >
                  <div className="min-w-0">
                    <div className="inline-flex items-center rounded-full bg-[#E9FFF5] px-3 py-1 text-[11px] font-extrabold text-[#00BC7C]">
                      {index === 0 ? "최근 업로드" : "저장된 이력서"}
                    </div>
                    <div className="mt-3 min-w-0 text-[15px] font-extrabold text-[#121212] [overflow-wrap:anywhere]">{resume.fileName}</div>
                    <div className="mt-2 space-y-1 text-[13px] text-black/55">
                      <div>형식: {renderFormat(resume.fileName, resume.mimeType)}</div>
                      <div>크기: {formatFileSize(resume.size)}</div>
                      <div>업로드 일시: {formatDateTime(resume.uploadedAt)}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2 md:max-w-[420px] md:justify-end">
                    <button
                      type="button"
                      onClick={() => setPreviewResume(resume)}
                      className="inline-flex min-h-11 items-center justify-center rounded-[14px] border border-[#CFE5DB] bg-[#F2FBF7] px-4 py-3 text-[13px] font-bold text-[#24634C] transition hover:bg-[#E6F5ED]"
                    >
                      이력서 확인·질문 생성
                    </button>
                    <a
                      href={`/api/users/resume/download?id=${encodeURIComponent(resume.id)}`}
                      className="inline-flex min-w-[100px] items-center justify-center rounded-[14px] border border-black/10 px-5 py-3 text-[13px] font-extrabold text-black/60 transition hover:bg-black/5"
                    >
                      다운로드
                    </a>
                    <button
                      type="button"
                      onClick={() => { setDeleteMessage(""); setDeleteTarget(resume); }}
                      disabled={Boolean(deletingId)}
                      className="inline-flex min-w-[100px] items-center justify-center rounded-[14px] border border-red-200 px-5 py-3 text-[13px] font-extrabold text-red-600 transition hover:bg-red-50 disabled:cursor-wait disabled:opacity-60"
                    >
                      {deletingId === resume.id ? "삭제 중..." : "삭제"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center">
              <div className="text-[14px] font-extrabold text-[#121212]">아직 업로드된 이력서가 없습니다.</div>
              <div className="mt-2 text-[12px] leading-5 text-black/45">
                첫 번째 이력서를 업로드하면 이 영역에서 확인하고 질문 생성에 활용할 수 있습니다.
              </div>
            </div>
          )}
        </div>
      </section>

      {previewResume && (
        <ResumePreviewModal
          resume={previewResume}
          onClose={() => setPreviewResume(null)}
        />
      )}
      {deleteTarget && (
        <ResumeDeleteDialog
          resume={deleteTarget}
          deleting={deletingId === deleteTarget.id}
          error={deleteMessage}
          onClose={() => { if (!deletingId) setDeleteTarget(null); }}
          onConfirm={() => void onDelete(deleteTarget.id)}
        />
      )}

      <div className="h-8" />
    </DashboardLayout>
  );
}

function ResumeDeleteDialog({
  resume,
  deleting,
  error,
  onClose,
  onConfirm,
}: {
  resume: ResumeMeta;
  deleting: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useAccessibleDialog<HTMLDivElement>(true, onClose);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
      <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby="resume-delete-title" aria-describedby="resume-delete-description" tabIndex={-1} className="w-full max-w-[440px] rounded-[20px] bg-white p-6 shadow-[0_24px_70px_rgba(0,0,0,0.2)]">
        <h2 id="resume-delete-title" className="text-[20px] font-extrabold text-[#121212]">이력서를 삭제할까요?</h2>
        <p id="resume-delete-description" className="mt-3 [overflow-wrap:anywhere] text-[14px] leading-6 text-[#596760]">
          {resume.fileName} 파일이 삭제됩니다. 이 작업은 되돌릴 수 없습니다.
        </p>
        {error && <p role="alert" className="mt-3 text-[13px] text-red-600">{error}</p>}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={deleting} className="min-h-11 rounded-xl border border-black/10 px-5 text-[14px] font-bold text-[#121212] disabled:opacity-50">취소</button>
          <button type="button" onClick={onConfirm} disabled={deleting} className="min-h-11 rounded-xl bg-red-600 px-5 text-[14px] font-bold text-white disabled:opacity-50">{deleting ? "삭제 중..." : "삭제하기"}</button>
        </div>
      </div>
    </div>
  );
}

function ResumePreviewModal({
  resume,
  onClose,
}: {
  resume: ResumeMeta;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<ModalTab>("preview");
  const [questionLoading, setQuestionLoading] = useState(false);
  const [questionProgress, setQuestionProgress] = useState(0);
  const [questionError, setQuestionError] = useState("");
  const [questionData, setQuestionData] = useState<GeneratedQuestions | null>(null);
  const [questionReadLoading, setQuestionReadLoading] = useState(true);
  const [questionReadError, setQuestionReadError] = useState("");
  const [questionReadAttempt, setQuestionReadAttempt] = useState(0);
  const dialogRef = useAccessibleDialog<HTMLDivElement>(true, onClose);

  useEffect(() => {
    const controller = new AbortController();
    async function loadQuestions() {
      setQuestionReadLoading(true);
      setQuestionReadError("");
      setQuestionData(null);
      try {
        const response = await fetch(`/api/users/resume/questions?resumeId=${encodeURIComponent(resume.id)}`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !data?.ok) throw new Error("저장된 질문을 불러오지 못했습니다.");
        const generated = data.data as GeneratedQuestions | null;
        if (!controller.signal.aborted) setQuestionData(generated && Object.values(generated.questions).some(items => Array.isArray(items) && items.length > 0) ? generated : null);
      } catch {
        if (!controller.signal.aborted) setQuestionReadError("저장된 질문을 불러오지 못했습니다. 다시 조회해 주세요.");
      } finally {
        if (!controller.signal.aborted) setQuestionReadLoading(false);
      }
    }
    void loadQuestions();
    return () => controller.abort();
  }, [resume.id, questionReadAttempt]);

  const isPdf =
    resume.mimeType === "application/pdf" || resume.fileName.toLowerCase().endsWith(".pdf");

  useEffect(() => {
    if (!questionLoading) return;

    setQuestionProgress(4);

    const timer = window.setInterval(() => {
      setQuestionProgress((prev) => {
        if (prev >= 92) return prev;

        if (prev < 20) return prev + 4;
        if (prev < 45) return prev + 3;
        if (prev < 68) return prev + 2;
        if (prev < 84) return prev + 1;
        return prev + 1;
      });
    }, 320);

    return () => {
      window.clearInterval(timer);
    };
  }, [questionLoading]);

  const onGenerateQuestions = async () => {
    if (questionLoading || questionReadLoading || questionReadError) return;
    try {
      setQuestionLoading(true);
      setQuestionProgress(0);
      setQuestionError("");

      const res = await fetch("/api/users/resume/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resumeId: resume.id }),
      });

      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; data?: GeneratedQuestions }
        | null;

      if (!res.ok || !data?.ok || !data.data) {
        throw new Error(data?.error ?? "질문 생성에 실패했습니다.");
      }

      setQuestionProgress(100);
      setQuestionData(data.data);
    } catch (error) {
      setQuestionError(error instanceof Error ? error.message : "질문 생성에 실패했습니다.");
    } finally {
      window.setTimeout(() => {
        setQuestionLoading(false);
      }, 180);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[rgba(15,23,42,0.55)] px-4 py-6">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="resume-preview-dialog-title" tabIndex={-1} className="relative flex max-h-[calc(100dvh-16px)] w-full max-w-[1180px] flex-col overflow-hidden rounded-[28px] border border-white/40 bg-[linear-gradient(180deg,#F8FFFC_0%,#FFFFFF_100%)] shadow-[0_28px_80px_rgba(0,0,0,0.22)]">
        <div className="shrink-0 border-b border-black/5 px-5 py-5 lg:px-7">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="inline-flex rounded-full border border-[#CFEBDD] bg-white/80 px-3 py-1 text-[11px] font-bold text-[#527263]">이력서 상세 보기</p>
              <h2 id="resume-preview-dialog-title" className="mt-3 text-[22px] font-extrabold tracking-[-0.03em] text-[#121212] [overflow-wrap:anywhere]">
                {resume.fileName}
              </h2>
            </div>
            <button type="button" onClick={onClose} aria-label="닫기" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#DCEFE5] bg-[#EAF8F1] text-[24px] text-[#39735A] transition hover:bg-[#DDF1E7]">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <div className="mt-5 inline-flex max-w-full rounded-[16px] border border-[#E0E9E3] bg-[#EFF5F1] p-1" role="group" aria-label="이력서 보기 방식">
            <button type="button" aria-pressed={tab === "preview"} onClick={() => setTab("preview")} className={`min-h-11 rounded-[12px] px-4 py-2 text-[13px] font-bold transition sm:px-5 ${tab === "preview" ? "bg-white text-[#24634C] shadow-[0_2px_6px_rgba(23,37,30,0.06)]" : "text-[#718078] hover:text-[#344F40]"}`}>
              미리보기
            </button>
            <button type="button" aria-pressed={tab === "questions"} onClick={() => setTab("questions")} className={`min-h-11 rounded-[12px] px-4 py-2 text-[13px] font-bold transition sm:px-5 ${tab === "questions" ? "bg-white text-[#24634C] shadow-[0_2px_6px_rgba(23,37,30,0.06)]" : "text-[#718078] hover:text-[#344F40]"}`}>
              예상 면접 질문
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {tab === "preview" ? (
            <div className="grid min-h-full grid-cols-1 lg:grid-cols-[320px_1fr]">
              <div className="border-b border-black/5 bg-[radial-gradient(circle_at_top_left,#E8FFF5_0%,#F7FBF9_58%,#FFFFFF_100%)] p-6 lg:border-b-0 lg:border-r">
                <div className="rounded-[24px] border border-black/5 bg-white/90 p-5 shadow-[0_14px_36px_rgba(0,0,0,0.06)]">
                  <div className="flex h-14 w-14 items-center justify-center rounded-[18px] bg-[#E9FFF5] text-[13px] font-extrabold text-[#00BC7C]">
                    {renderFormat(resume.fileName, resume.mimeType)}
                  </div>
                  <div className="mt-4 space-y-2 text-[13px] leading-6 text-black/55">
                    <div>형식: {renderFormat(resume.fileName, resume.mimeType)}</div>
                    <div>크기: {formatFileSize(resume.size)}</div>
                    <div>업로드 일시: {formatDateTime(resume.uploadedAt)}</div>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-3">
                    <a
                      href={`/api/users/resume/download?id=${encodeURIComponent(resume.id)}`}
                      className="inline-flex min-w-[112px] items-center justify-center rounded-[14px] bg-action-primary px-4 py-3 text-[13px] font-extrabold text-action-text shadow-[0_10px_22px_rgba(4,120,87,0.22)] transition hover:bg-action-hover"
                    >
                      다운로드
                    </a>

                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTab("questions")}
                  className="mt-4 flex w-full items-center justify-between gap-3 rounded-[24px] border border-black/5 bg-white/90 p-5 text-left shadow-[0_14px_36px_rgba(0,0,0,0.06)] transition hover:bg-white hover:shadow-[0_16px_40px_rgba(0,0,0,0.08)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#39735A]"
                >
                  <span>
                    <span className="block text-[14px] font-extrabold text-[#17251E]">질문 생성하러 가기</span>
                    <span className="mt-2 block text-[12px] leading-5 text-black/55">이 이력서로 예상 면접 질문을 만들어 보세요.</span>
                  </span>
                  <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[12px] bg-[#E9FFF5] text-[20px] text-[#00A870]">→</span>
                </button>
              </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#F6F8F7] p-4 lg:p-6">
                {isPdf ? (
                  <iframe
                    title={resume.fileName}
                    src={`/api/users/resume/download?id=${encodeURIComponent(resume.id)}&preview=1`}
                    className="h-full min-h-[420px] w-full rounded-[22px] border border-black/5 bg-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.02)]"
                  />
                ) : (
                  <div className="flex h-full min-h-[420px] items-center justify-center rounded-[22px] border border-dashed border-black/10 bg-white p-8">
                    <div className="max-w-[420px] text-center">
                      <div className="text-[22px] font-extrabold tracking-[-0.04em] text-[#121212]">
                        {renderFormat(resume.fileName, resume.mimeType)} 문서 미리보기
                      </div>
                      <div className="mt-3 text-[14px] leading-7 text-black/55">
                        현재 페이지에서는 PDF만 인라인 미리보기를 지원합니다. 이 파일은 다운로드 후 원본 프로그램에서 확인하는 방식이 가장 안정적입니다.
                      </div>
                      <a
                        href={`/api/users/resume/download?id=${encodeURIComponent(resume.id)}`}
                        className="mt-6 inline-flex min-w-[140px] items-center justify-center rounded-[14px] bg-[#121212] px-5 py-3 text-[13px] font-extrabold text-white transition hover:opacity-90"
                      >
                        원본 파일 열기
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="min-h-full bg-[#F6F8F7] p-4 lg:p-6">
              <div className="relative space-y-5">
                <div className="rounded-[24px] border border-black/5 bg-white p-5 shadow-[0_12px_32px_rgba(0,0,0,0.06)]">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                      <div className="text-[18px] font-extrabold tracking-[-0.03em] text-[#121212]">
                        이 이력서로 면접을 준비해 보세요
                      </div>
                      <div className="mt-2 text-[13px] leading-6 text-black/55">
                        프로젝트·기술·경험을 바탕으로 나에게 맞는 예상 면접 질문을 만듭니다.
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={onGenerateQuestions}
                      disabled={questionLoading || questionReadLoading || Boolean(questionReadError)}
                      className="inline-flex min-w-[148px] items-center justify-center rounded-[16px] bg-action-primary px-5 py-3 text-[14px] font-extrabold text-action-text shadow-[0_4px_10px_rgba(4,120,87,0.10)] transition disabled:cursor-not-allowed disabled:opacity-60 enabled:hover:bg-action-hover"
                    >
                      {questionReadLoading ? "저장된 질문 확인 중..." : questionLoading ? "질문 생성 중..." : questionData ? "질문 다시 생성" : "예상 질문 생성하기"}
                    </button>
                  </div>

                  {questionError && (
                    <div className="mt-4 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-bold text-red-700">
                      {questionError}
                    </div>
                  )}
                </div>

                <div className="rounded-[24px] border border-black/5 bg-white p-5 shadow-[0_12px_32px_rgba(0,0,0,0.06)]">
                  <div className="text-[18px] font-extrabold tracking-[-0.03em] text-[#121212]">
                    생성된 질문
                  </div>

                  {questionReadLoading ? <p role="status" className="mt-4 text-[13px] text-black/60">저장된 질문을 불러오고 있습니다.</p> : questionReadError ? <div className="mt-4"><p role="alert" className="text-[13px] text-red-700">{questionReadError}</p><button type="button" onClick={() => setQuestionReadAttempt(value => value + 1)} className="mt-3 text-[13px] font-bold text-action-primary">질문 다시 조회</button></div> : questionData ? (
                    <div className="mt-4 space-y-5">
                      <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
                        <div className="text-[15px] font-extrabold text-[#121212]">후보자 요약</div>
                        <div className="mt-2 text-[13px] leading-6 text-black/60">
                          {questionData.summary.candidateProfile || "요약 정보가 없습니다."}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {questionData.summary.coreSkills.map((skill) => (
                            <span
                              key={skill}
                              className="rounded-full bg-[#E9FFF5] px-3 py-1 text-[12px] font-extrabold text-[#00BC7C]"
                            >
                              {skill}
                            </span>
                          ))}
                        </div>
                        {questionData.summary.questionDesignNotes.length > 0 && (
                          <div className="mt-4 space-y-2 text-[12px] leading-5 text-black/50">
                            {questionData.summary.questionDesignNotes.map((note, index) => (
                              <div key={`${note}-${index}`}>{note}</div>
                            ))}
                          </div>
                        )}
                      </div>

                      <QuestionSection title="프로젝트 질문" items={questionData.questions.project} />
                      <QuestionSection title="기술 질문" items={questionData.questions.technical} />
                      <QuestionSection title="경험 질문 (STAR)" items={questionData.questions.star} />
                      <QuestionSection title="PREP 질문" items={questionData.questions.prep} />
                      <QuestionSection title="CER 질문" items={questionData.questions.cer} />

                      <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
                        <div className="text-[15px] font-extrabold text-[#121212]">검증 결과</div>
                        <div className="mt-2 text-[13px] text-black/60">
                          {questionData.validation.resumeGrounded
                            ? "이력서 근거 기반 질문으로 검증되었습니다."
                            : "이력서 근거가 약한 질문이 포함될 수 있습니다."}
                        </div>
                        {questionData.validation.notes.length > 0 && (
                          <div className="mt-3 space-y-2 text-[12px] leading-5 text-black/50">
                            {questionData.validation.notes.map((note, index) => (
                              <div key={`${note}-${index}`}>{note}</div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : questionLoading ? (
                    <p role="status" className="mt-4 text-[13px] text-black/60">예상 면접 질문을 생성하고 있습니다.</p>
                  ) : (
                    <EmptyPanel text="위의 ‘예상 질문 생성하기’를 누르면 이곳에서 질문과 질문 의도를 확인할 수 있습니다." />
                  )}
                </div>
                {questionData && (
                  <details className="rounded-[20px] border border-black/5 bg-white p-5">
                    <summary className="cursor-pointer text-[14px] font-bold text-[#34443D]">질문의 근거가 된 이력서 내용 보기</summary>
                    <div className="mt-4 space-y-4">
                      <ProjectPanel items={questionData.parsed.projects} />
                      <ExperiencePanel items={questionData.parsed.experiences} />
                      <SkillPanel items={questionData.parsed.skills} />
                      <SelfIntroPanel data={questionData.parsed.selfIntro} />
                    </div>
                  </details>
                )}
                {questionLoading && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[28px] bg-[rgba(246,248,247,0.9)]">
                    <div className="flex w-full max-w-[360px] flex-col items-center rounded-[28px] border border-black/5 bg-white px-8 py-10 shadow-[0_18px_44px_rgba(0,0,0,0.10)]">
                      <div className="animate-bounce text-[42px]">🤖</div>
                      <div className="mt-5 text-[15px] font-extrabold text-[#121212]">
                        질문 생성 중입니다
                      </div>
                      <div className="mt-4 text-[36px] font-extrabold tracking-[-0.05em] text-[#00BC7C]">
                        {questionProgress}%
                      </div>
                      <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-[#E8ECEA]">
                        <div
                          className="h-full rounded-full bg-[linear-gradient(90deg,#00BC7C_0%,#5DE0A8_100%)] transition-[width] duration-300 ease-out"
                          style={{ width: `${questionProgress}%` }}
                        />
                      </div>
                      <div className="mt-4 text-center text-[12px] leading-5 text-black/45">
                        이력서를 분석하고 질문을 구성하고 있습니다.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ProjectPanel({
  items,
}: {
  items: GeneratedQuestions["parsed"]["projects"];
}) {
  return (
    <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
      <div className="text-[14px] font-extrabold text-[#121212]">프로젝트</div>
      <div className="mt-3 space-y-3">
        {items.length > 0 ? items.map((item, index) => (
          <div key={`${item.name}-${index}`} className="rounded-[14px] border border-black/5 bg-white p-4">
            <div className="text-[14px] font-extrabold text-[#121212]">{item.name || "이름 없는 프로젝트"}</div>
            <div className="mt-1 text-[12px] text-black/45">{item.role || "역할 미상"}</div>
            <div className="mt-2 text-[13px] leading-6 text-black/60">{item.summary}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {item.tech.map((tech) => (
                <span key={`${item.name}-${tech}`} className="rounded-full bg-[#E9FFF5] px-3 py-1 text-[12px] font-bold text-[#00BC7C]">
                  {tech}
                </span>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {item.questionTags.map((tag) => (
                <span key={`${item.name}-${tag}`} className="rounded-full border border-black/8 px-3 py-1 text-[11px] font-bold text-black/50">
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )) : (
          <span className="text-[12px] text-black/40">추출된 프로젝트가 없습니다.</span>
        )}
      </div>
    </div>
  );
}

function ExperiencePanel({
  items,
}: {
  items: GeneratedQuestions["parsed"]["experiences"];
}) {
  return (
    <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
      <div className="text-[14px] font-extrabold text-[#121212]">경험</div>
      <div className="mt-3 space-y-3">
        {items.length > 0 ? items.map((item, index) => (
          <div key={`${item.name}-${index}`} className="rounded-[14px] border border-black/5 bg-white p-4">
            <div className="text-[14px] font-extrabold text-[#121212]">{item.name || "이름 없는 경험"}</div>
            <div className="mt-1 text-[12px] text-black/45">{item.type || "type 미상"}</div>
            <div className="mt-2 text-[13px] leading-6 text-black/60">{item.summary}</div>
            <div className="mt-3 flex flex-wrap gap-2">
              {item.questionTags.map((tag) => (
                <span key={`${item.name}-${tag}`} className="rounded-full border border-black/8 px-3 py-1 text-[11px] font-bold text-black/50">
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )) : (
          <span className="text-[12px] text-black/40">추출된 경험이 없습니다.</span>
        )}
      </div>
    </div>
  );
}

function SkillPanel({
  items,
}: {
  items: GeneratedQuestions["parsed"]["skills"];
}) {
  return (
    <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
      <div className="text-[14px] font-extrabold text-[#121212]">기술</div>
      <div className="mt-3 flex flex-wrap gap-2">
        {items.length > 0 ? items.map((item) => (
          <span
            key={item.name}
            className="rounded-full border border-black/8 bg-white px-3 py-1 text-[12px] font-bold text-black/60"
          >
            {item.name}
            {item.questionTags.length > 0 ? ` · ${item.questionTags.join("/")}` : ""}
          </span>
        )) : (
          <span className="text-[12px] text-black/40">추출된 기술이 없습니다.</span>
        )}
      </div>
    </div>
  );
}

function SelfIntroPanel({
  data,
}: {
  data: GeneratedQuestions["parsed"]["selfIntro"];
}) {
  return (
    <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
      <div className="text-[14px] font-extrabold text-[#121212]">자기소개 요소</div>
      <div className="mt-3 space-y-2 text-[13px] leading-6 text-black/60">
        <div>지원동기: {data.motivation || "-"}</div>
        <div>강점: {data.strength || "-"}</div>
        <div>성격/협업: {data.personality || "-"}</div>
        <div>목표: {data.goals.length > 0 ? data.goals.join(", ") : "-"}</div>
      </div>
    </div>
  );
}

function QuestionSection({ title, items }: { title: string; items: QuestionItem[] }) {
  return (
    <div className="rounded-[18px] border border-black/5 bg-[#F8FAF9] p-4">
      <div className="text-[15px] font-extrabold text-[#121212]">{title}</div>
      <div className="mt-3 space-y-2">
        {items.length > 0 ? (
          items.map((item, index) => (
            <div
              key={`${title}-${index}-${item.question}`}
              className="rounded-[14px] border border-black/5 bg-white px-4 py-3 text-[13px] leading-6 text-black/70"
            >
              <div>{index + 1}. {item.question}</div>
              {item.intent && (
                <div className="mt-2 text-[12px] leading-5 text-black/45">{item.intent}</div>
              )}
            </div>
          ))
        ) : (
          <div className="text-[12px] text-black/40">생성된 질문이 없습니다.</div>
        )}
      </div>
    </div>
  );
}

function EmptyPanel({ text }: { text: string }) {
  return (
    <div className="mt-4 rounded-[18px] border border-dashed border-black/10 bg-[#FAFAFA] px-4 py-10 text-center text-[13px] leading-6 text-black/45">
      {text}
    </div>
  );
}

function StatusBox({
  tone,
  icon,
  title,
  message,
}: {
  tone: "neutral" | "success" | "error";
  icon: React.ReactNode;
  title: string;
  message: string;
}) {
  const toneClass =
    tone === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : tone === "error"
        ? "border-red-200 bg-red-50 text-red-700"
        : "border-black/5 bg-[#F6FFFB] text-[#121212]";

  return (
    <div className={`flex items-start gap-3 rounded-[14px] border px-4 py-3 ${toneClass}`}>
      <div className="mt-0.5 shrink-0">{icon}</div>
      <div className="min-w-0">
        <div className="text-[14px] font-extrabold">{title}</div>
        <div className="mt-1 text-[13px] break-words opacity-90">{message}</div>
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="animate-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" strokeOpacity="0.2" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function formatFileSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "0MB";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))}KB`;
  return `${(size / (1024 * 1024)).toFixed(2)}MB`;
}

function renderFormat(fileName: string, mimeType: string) {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex >= 0) return fileName.slice(dotIndex + 1).toUpperCase();
  return mimeType || "-";
}

function formatDateTime(value: string | null) {
  if (!value) return "-";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
