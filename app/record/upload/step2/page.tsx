"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import DashboardLayout from "../../../components/DashboardLayout";
import { useAccessibleDialog } from "../../../hooks/useAccessibleDialog";
import UploadStepper from "../UploadStepper";
import styles from "../upload.module.css";
import { uploadInterviewMediaForStt, uploadInterviewMediaDirect } from "@/lib/client/interview-media-upload";
import {
  DEFAULT_STT_MAX_FILE_SIZE_BYTES,
  VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES,
  getMediaKind,
  UPLOAD_MEDIA_ACCEPT,
} from "@/lib/config/media";
import { groupUploadAnswers } from "@/lib/question-answer-match";

type SttResponse = {
  ok: boolean;
  data?: {
    recordId: string | null;
    fileUrl?: string;
    question?: string;
    transcript: {
      originalText: string;
      editedText: string;
    };
  };
  error?: string;
  detail?: string;
  mock?: boolean;
};

type StoredQuestions = {
  questions?: string[];
  questionEntries?: Array<{ id?: string; text?: string }>;
};

type ReviewState = {
  fileName: string;
  recordId: string | null;
  fileUrl?: string;
  transcript: string;
  questions: string[];
  questionIds: string[];
  mock: boolean;
  matchingAvailable: boolean;
  answerSegments: Array<{
    id: string;
    transcript: string;
    matchedQuestionIndex: number;
    startTime: number | null;
    endTime: number | null;
  }>;
};

type ReviewSegment = {
  id: string;
  transcript: string;
  matchedQuestionIndex: number;
  userConfirmed: boolean;
  startTime: number | null;
  endTime: number | null;
};

const STORAGE_KEY = "record:latest_stt";
const STORAGE_KEY_FALLBACK = "record:latest_stt_backup";
const QUESTION_STORAGE_KEY = "record:questions";

function readStoredQuestions(): Array<{ id: string; text: string }> {
  if (typeof window === "undefined") return [];

  const raw = sessionStorage.getItem(QUESTION_STORAGE_KEY);
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw) as StoredQuestions;
    if (Array.isArray(parsed.questionEntries)) {
      const entries = parsed.questionEntries
        .map((item) => ({
          id: typeof item?.id === "string" ? item.id.trim() : "",
          text: typeof item?.text === "string" ? item.text.trim() : "",
        }))
        .filter((item) => item.id && item.text)
        .slice(0, 3);
      if (entries.length > 0) return entries;
    }

    return Array.isArray(parsed.questions)
      ? parsed.questions
          .filter((item): item is string => typeof item === "string")
          .map((item, index) => ({ id: `legacy-question-${index + 1}`, text: item.trim() }))
          .filter((item) => item.text)
          .slice(0, 3)
      : [];
  } catch {
    return [];
  }
}

async function buildReviewSegments(transcript: string, questions: string[]) {
  let groups: Array<{ text: string; questionIndex: number }>;
  let matchingAvailable = false;
  try {
    const response = await fetch("/api/interview/upload-answer-matching", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcript, questions }),
    });
    const result = await response.json();
    if (!response.ok || !result?.ok || !Array.isArray(result.groups)) throw new Error("matching unavailable");
    groups = result.groups;
    matchingAvailable = true;
  } catch {
    // Preserve editable answer blocks without treating a service failure as a mismatch.
    groups = groupUploadAnswers(questions, transcript).map(group => ({ ...group, questionIndex: -1 }));
  }

  const answerSegments: ReviewSegment[] = groups.map((group, index) => ({
    id: `answer-group-${index + 1}`,
    transcript: group.text,
    matchedQuestionIndex: group.questionIndex,
    userConfirmed: false,
    startTime: null,
    endTime: null,
  }));
  return { answerSegments, matchingAvailable };
}

function normalizeSegmentsToSingleQuestion(
  segments: ReviewSegment[],
  questionCount: number
): ReviewSegment[] {
  if (questionCount <= 0) return [];

  return segments
    .map((segment, index) => ({
      id: segment.id || `seg-${index + 1}`,
      transcript: segment.transcript.trim(),
      matchedQuestionIndex: segment.matchedQuestionIndex,
      userConfirmed: segment.userConfirmed,
      startTime: segment.startTime,
      endTime: segment.endTime,
    }))
    .filter((segment) => segment.transcript)
    .map((segment) => ({
      ...segment,
      matchedQuestionIndex:
        segment.matchedQuestionIndex >= 0 && segment.matchedQuestionIndex < questionCount
          ? segment.matchedQuestionIndex
          : -1,
    }));
}

export default function UploadStep2Page() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [retryCount, setRetryCount] = useState(0);
  const [failedJobId, setFailedJobId] = useState<string | null>(null);
  const [queuedRecordId, setQueuedRecordId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<string[]>([]);
  const [questionIds, setQuestionIds] = useState<string[]>([]);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [progressMessage, setProgressMessage] = useState("");
  const [reviewState, setReviewState] = useState<ReviewState | null>(null);
  const [reviewSegments, setReviewSegments] = useState<ReviewSegment[]>([]);

  useEffect(() => {
    const recordId = queuedRecordId ?? new URLSearchParams(window.location.search).get("reviewRecordId");
    if (recordId) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = async () => {
        try {
          const response = await fetch(`/api/interview/upload-analysis?recordId=${encodeURIComponent(recordId)}`, {
            cache: "no-store", signal: controller.signal,
          });
          const data = await response.json();
          if (controller.signal.aborted) return;
          if (!response.ok || !data?.ok) throw new Error("저장된 분석 작업을 찾지 못했습니다.");
          if (data.status === "completed") {
            router.replace(`/interview-results/${encodeURIComponent(recordId)}`);
            return;
          }
          if (data.status === "failed") {
            setProgressMessage("");
            setFailedJobId(recordId);
            setErrorMessage("분석을 완료하지 못했습니다. 실패한 단계부터 다시 시도할 수 있습니다.");
            return;
          }
          if (!data.review) {
            const action = data.stage === "transcription" ? "음성을 전사하는 중" :
              data.stage === "matching" ? "답변을 연결하는 중" :
              data.stage === "nonverbal" ? "표정과 자세를 분석하는 중" : "피드백을 만드는 중";
            setProgressMessage(`서버에서 ${action}입니다. 창을 닫고 면접 결과에서 다시 확인하실 수 있습니다.`);
            timer = setTimeout(check, 4000);
            return;
          }

          const { fileName, transcript, questions: entries, groups } = data.review as {
            fileName: string;
            transcript: string;
            questions: Array<{ id: string; text: string }>;
            groups: Array<{ text: string; questionIndex: number }>;
          };
          const questionTexts = entries.map(entry => entry.text);
          const ids = entries.map(entry => entry.id);
          const matchingAvailable = data.status === "needs_review";
          const answerSegments = (matchingAvailable ? groups : [{ text: transcript, questionIndex: -1 }]).map((group, index) => ({
            id: `answer-group-${index + 1}`,
            transcript: group.text,
            matchedQuestionIndex: group.questionIndex,
            userConfirmed: false,
            startTime: null,
            endTime: null,
          }));
          setQuestions(questionTexts);
          setQuestionIds(ids);
          setReviewState({
            fileName, recordId, fileUrl: `/api/records/${encodeURIComponent(recordId)}/media`,
            transcript, questions: questionTexts, questionIds: ids, mock: false, matchingAvailable, answerSegments,
          });
          setReviewSegments(answerSegments);
          setProgressMessage("");
        } catch (error) {
          if (controller.signal.aborted) return;
          setProgressMessage("");
          setErrorMessage(error instanceof Error ? error.message : "진행 상태를 불러오지 못했습니다.");
        }
      };
      void check();
      return () => {
        controller.abort();
        clearTimeout(timer);
      };
    }

    const storedQuestions = readStoredQuestions();

    if (storedQuestions.length === 0) {
      router.replace("/record/upload/step1");
      return;
    }

    setQuestions(storedQuestions.map((item) => item.text));
    setQuestionIds(storedQuestions.map((item) => item.id));
  }, [queuedRecordId, retryCount, router]);

  const canSubmit = questions.length > 0 && uploadedFile !== null && !isSubmitting;

  const openPicker = () => {
    inputRef.current?.click();
  };

  const handleFileChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    const file = event.target.files?.[0] ?? null;
    if (file && file.size <= 0) {
      setUploadedFile(null);
      setErrorMessage("빈 파일은 업로드할 수 없습니다.");
      event.currentTarget.value = "";
      return;
    }

    const sizeLimit = file && getMediaKind({ fileName: file.name, contentType: file.type }) === "video"
      ? VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES : DEFAULT_STT_MAX_FILE_SIZE_BYTES;
    if (file && file.size > sizeLimit) {
      setUploadedFile(null);
      setErrorMessage(
        `파일 용량은 ${sizeLimit / (1024 * 1024)}MB 이하여야 합니다.`
      );
      event.currentTarget.value = "";
      return;
    }

    setUploadedFile(file);
    setErrorMessage("");
  };

  const handleSubmit = async () => {
    if (!canSubmit || !uploadedFile) return;

    setIsSubmitting(true);
    setErrorMessage("");
    setProgressMessage("");

    try {
      const batchId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `batch-${Date.now()}`;
      const combinedQuestion = questions.join(" / ");

      setProgressMessage("미디어 업로드 준비 중...");
      const worker = await fetch("/api/interview/upload-analysis", { cache: "no-store" }).then(
        response => response.ok ? response.json() : null
      ).catch(() => null);
      if (worker?.enabled) {
        const media = await uploadInterviewMediaDirect(uploadedFile, percentage =>
          setProgressMessage(`미디어 업로드 중... ${Math.round(percentage)}%`)
        );
        setProgressMessage("업로드 완료 · 분석 작업 등록 중...");
        const queued = await fetch("/api/interview/upload-analysis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...media, questions: questions.map((text, index) => ({ text, id: questionIds[index] ?? "" })) }),
        });
        const data = await queued.json().catch(() => null);
        if (!queued.ok || !data?.recordId) throw new Error(data?.error ?? "분석 작업을 등록하지 못했습니다.");
        window.history.replaceState(null, "", `/record/upload/step2?reviewRecordId=${encodeURIComponent(data.recordId)}`);
        setQueuedRecordId(data.recordId);
        return;
      }

      const sttRes = await uploadInterviewMediaForStt(
        uploadedFile,
        { question: combinedQuestion, batchId, interviewMode: "UPLOAD" },
        ({ mode, percentage }) => {
          if (mode === "server") {
            setProgressMessage("로컬 서버를 통해 업로드 · STT 분석 중...");
            return;
          }
          setProgressMessage(
            percentage === undefined
              ? "미디어를 저장소로 직접 업로드하는 중..."
              : `미디어 직접 업로드 중... ${Math.round(percentage)}%`
          );
        }
      );
      setProgressMessage("업로드 완료 · STT 분석 중...");

      const sttData = (await sttRes.json()) as SttResponse;

      if (!sttRes.ok || !sttData.ok || !sttData.data?.transcript?.originalText) {
        throw new Error(sttData.detail || sttData.error || "STT 변환에 실패했습니다.");
      }

      const transcriptText = sttData.data.transcript.editedText?.trim()
        ? sttData.data.transcript.editedText
        : sttData.data.transcript.originalText;

      setProgressMessage("전사된 답변의 내용과 질문 연결을 확인 중...");
      const { answerSegments, matchingAvailable } = await buildReviewSegments(transcriptText, questions);
      setProgressMessage("");
      setReviewState({
        fileName: uploadedFile.name,
        recordId: sttData.data.recordId ?? null,
        fileUrl: sttData.data.fileUrl ?? "",
        transcript: transcriptText,
        questions,
        questionIds,
        mock: !!sttData.mock,
        matchingAvailable,
        answerSegments,
      });
      setReviewSegments(answerSegments);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const fileType = uploadedFile
    ? uploadedFile.type.startsWith("audio/")
      ? "Audio"
      : uploadedFile.type.startsWith("video/")
        ? "Video"
        : "Media"
    : "Media";
  const fileSize = uploadedFile
    ? `${(uploadedFile.size / (1024 * 1024)).toFixed(1)} MB`
    : "-";

  const closeReviewModal = () => {
    setReviewState(null);
    setReviewSegments([]);
  };
  const reviewDialogRef = useAccessibleDialog<HTMLDivElement>(Boolean(reviewState), closeReviewModal);

  const unmatchedQuestions = reviewState?.matchingAvailable
    ? reviewState.questions.filter((_, index) => !reviewSegments.some(
        segment => segment.matchedQuestionIndex === index && segment.transcript.trim()
      ))
    : [];

  const handleConfirmReview = async () => {
    if (!reviewState) return;

    const normalizedSegments = normalizeSegmentsToSingleQuestion(
      reviewSegments,
      reviewState.questions.length
    );
    const primarySegment =
      normalizedSegments.find((segment) => segment.transcript && segment.matchedQuestionIndex >= 0) ??
      normalizedSegments.find((segment) => segment.transcript) ??
      null;
    const matchedQuestion =
      primarySegment &&
      primarySegment.matchedQuestionIndex >= 0 &&
      primarySegment.matchedQuestionIndex < reviewState.questions.length
        ? reviewState.questions[primarySegment.matchedQuestionIndex]
        : "";
    const mergedTranscript = normalizedSegments
      .map((segment) => segment.transcript)
      .filter(Boolean)
      .join("\n\n");
    const qaPairs = reviewState.questions.map((questionText, questionIndex) => {
      const questionSegments = normalizedSegments.filter(
        (segment) => segment.matchedQuestionIndex === questionIndex
      );
      const timedSegments = questionSegments.filter(
        (segment) => segment.startTime !== null && segment.endTime !== null && segment.endTime > segment.startTime
      );
      const answerStartTime = timedSegments.length > 0
        ? Math.min(...timedSegments.map((segment) => segment.startTime as number))
        : null;
      const answerEndTime = timedSegments.length > 0
        ? Math.max(...timedSegments.map((segment) => segment.endTime as number))
        : null;
      const hasTimeEvidence = answerStartTime !== null && answerEndTime !== null && answerEndTime > answerStartTime;

      return {
        questionId: reviewState.questionIds[questionIndex] || `legacy-question-${questionIndex + 1}`,
        answerId: `${reviewState.recordId || "pending-record"}:answer:${reviewState.questionIds[questionIndex] || questionIndex + 1}`,
        questionIndex,
        questionText,
        answerStartTime,
        answerEndTime,
        answerText: questionSegments.map((segment) => segment.transcript).filter(Boolean).join(" ").trim(),
        associationStatus: hasTimeEvidence
          ? "matched"
          : questionSegments.some((segment) => segment.transcript.trim())
            ? reviewState.questions.length === 1 ? "single_question" : "user_confirmed"
            : "insufficient_timing",
      };
    });

    const latestPayload = JSON.stringify({
      fileName: reviewState.fileName,
      recordId: reviewState.recordId ?? null,
      fileUrl: reviewState.fileUrl ?? "",
      question: matchedQuestion || reviewState.questions.join(" / "),
      questions: reviewState.questions,
      matchedQuestionIndex: primarySegment?.matchedQuestionIndex ?? -1,
      answerSegments: normalizedSegments,
      transcript: mergedTranscript,
      mock: reviewState.mock,
      createdAt: Date.now(),
      hasAudio: true,
      nonverbalEntry: "new_upload",
      nonverbalStatus: "not_started",
    });

    sessionStorage.setItem(STORAGE_KEY, latestPayload);
    localStorage.setItem(STORAGE_KEY_FALLBACK, latestPayload);

    const latestRecordId = reviewState.recordId?.trim() ?? "";
    const queuedReview = Boolean(new URLSearchParams(window.location.search).get("reviewRecordId"));
    if (queuedReview && latestRecordId) {
      try {
        const headers = { "Content-Type": "application/json" };
        const saved = await fetch(`/api/records/${encodeURIComponent(latestRecordId)}`, {
          method: "PATCH", headers,
          body: JSON.stringify({ question: reviewState.questions.join(" / "), questions: reviewState.questions, qaPairs }),
        });
        if (!saved.ok) throw new Error("답변 연결을 저장하지 못했습니다.");
        const queued = await fetch("/api/interview/upload-analysis", {
          method: "PATCH", headers,
          body: JSON.stringify({ recordId: latestRecordId, action: "confirm" }),
        });
        if (!queued.ok) throw new Error("최종 분석을 시작하지 못했습니다.");
        closeReviewModal();
        router.push(`/record/upload/step3?backgroundRecordId=${encodeURIComponent(latestRecordId)}`);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "분석을 시작하지 못했습니다.");
      }
      return;
    }

    if (latestRecordId) {
      try {
        await fetch(`/api/records/${encodeURIComponent(latestRecordId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            question: reviewState.questions.join(" / "),
            questions: reviewState.questions,
            qaPairs,
          }),
        });
      } catch {
        // Step3/session data still works even if record metadata update fails.
      }
    }

    closeReviewModal();

    if (latestRecordId) {
      router.push(`/record/upload/step3?recordId=${encodeURIComponent(latestRecordId)}`);
    } else {
      router.push("/record/upload/step3");
    }
  };

  const retryAnalysis = async () => {
    if (!failedJobId) return;
    const response = await fetch("/api/interview/upload-analysis", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recordId: failedJobId, action: "retry" }),
    }).catch(() => null);
    if (!response?.ok) {
      setErrorMessage("분석 재시도를 요청하지 못했습니다.");
      return;
    }
    setFailedJobId(null);
    setErrorMessage("");
    setRetryCount(count => count + 1);
  };

  const handleReselectQuestions = () => {
    closeReviewModal();
    router.push("/record/upload/step1");
  };

  return (
    <DashboardLayout active="upload">
      <div className={`page-container page-container--dashboard ${styles.page}`}>
        <header className={styles.header}>
          <h1>면접 답변 파일 업로드</h1>
          <p className={styles.description}>선택한 질문에 답한 음성 또는 영상 파일을 올려 주세요. 음성 인식 후 답변 연결을 확인합니다.</p>
        </header>
        <UploadStepper current={2} />
        <div className={styles.fileWorkspace}>
          <section className={styles.panel} aria-labelledby="upload-file-title" aria-busy={isSubmitting}>
            <h2 id="upload-file-title">답변 파일 업로드</h2>
            <p className={styles.note}>미리 녹음하거나 촬영한 답변 파일 1개를 선택해 주세요.</p>
            <button type="button" onClick={openPicker} disabled={isSubmitting} className={`${styles.primary} ${styles.choose}`}>{uploadedFile ? '파일 다시 선택' : '파일 선택하기'}</button>
            <div className={styles.fileInfo}>
              <h3>{uploadedFile?.name || '아직 선택한 파일이 없습니다.'}</h3>
              {uploadedFile ? <dl><div><dt>형식</dt><dd>{fileType}</dd></div><div><dt>용량</dt><dd>{fileSize}</dd></div></dl> : <p className={styles.note}>파일을 선택하면 형식과 크기를 확인할 수 있습니다.</p>}
            </div>
            <input ref={inputRef} type="file" accept={UPLOAD_MEDIA_ACCEPT} onChange={handleFileChange} className="hidden" aria-label="면접 답변 파일" />
            <ul className={styles.fileNotes}>
              <li>파일 1개 · 영상 최대 {VIDEO_UPLOAD_MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB · 음성 최대 {DEFAULT_STT_MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB</li>
              <li>지원 형식: MP4, MOV, WEBM, MP3, WAV, M4A, AAC, OGG, FLAC</li>
              <li>업로드 후 음성을 텍스트로 변환하고 질문별 답변을 확인합니다.</li>
            </ul>
            {failedJobId && <button type="button" onClick={retryAnalysis} className="text-sm font-semibold underline">분석 다시 시도</button>}
            {progressMessage ? <p className={styles.progressMessage} role="status" aria-live="polite">{progressMessage}</p> : null}
            {errorMessage ? <p className={styles.error} role="alert">{errorMessage}</p> : null}
          </section>
          <section className={styles.panel} aria-labelledby="upload-questions-title">
            <div className={styles.sectionHeading}><h2 id="upload-questions-title">선택한 질문</h2><span className={styles.count}>{questions.length} / 3</span></div>
            <ol className={styles.selectedList}>{questions.map((question, index) => <li className={styles.selectedRow} key={`${index}-${question}`}><div><small>질문 {index + 1}</small><p>{question}</p></div></li>)}</ol>
            {!questions.length ? <p className={styles.empty}>이전 단계에서 질문을 먼저 선택해 주세요.</p> : <p className={styles.note}>업로드한 파일의 답변을 이 질문들과 연결합니다.</p>}
          </section>
        </div>
        <footer className={styles.footer}>
          <button type="button" disabled={isSubmitting} onClick={() => router.push('/record/upload/step1')} className={styles.secondary}>← 이전 단계</button>
          <p className={styles.note}>{isSubmitting ? '업로드와 음성 인식이 끝나면 답변 확인 창이 열립니다.' : !questions.length ? '질문을 1개 이상 선택해 주세요.' : !uploadedFile ? '분석할 답변 파일을 선택해 주세요.' : '파일을 올리고 답변 연결을 확인합니다.'}</p>
          <button type="button" onClick={handleSubmit} disabled={!canSubmit} className={styles.primary}>{isSubmitting ? '업로드 및 음성 인식 중…' : '업로드하고 답변 확인 →'}</button>
        </footer>
      </div>
      {reviewState && (
        <div className={styles.overlay}>
          <div ref={reviewDialogRef} role="dialog" aria-modal="true" aria-labelledby="upload-review-dialog-title" tabIndex={-1} className={styles.dialog}>
            <div className={styles.dialogHeader}>
              <div>
                <h2 id="upload-review-dialog-title" className="mt-1.5 text-[19px] font-extrabold leading-6 text-[#111827] sm:mt-2 sm:text-[24px] sm:font-bold sm:leading-[30px]">
                  질문과 답변 연결 확인
                </h2>
                <p className="mt-1.5 text-[12px] leading-5 text-[#667085] sm:mt-2 sm:text-[14px] sm:leading-6">
                  자동 매칭 결과를 확인하고, 질문 연결과 STT 텍스트를 필요하면 수정해 주세요.
                </p>
              </div>

              <button
                type="button"
                onClick={closeReviewModal}
                aria-label="답변 확인 창 닫기"
                className={styles.iconButton}
              >
                ×
              </button>
            </div>

            <div className={styles.reviewBody}>
              {!reviewState.matchingAvailable && (
                <p role="status" className="mb-4 text-sm text-black/60">
                  자동 매칭을 완료하지 못했습니다. 아래에서 답변에 해당하는 질문을 직접 선택할 수 있습니다.
                </p>
              )}
              {unmatchedQuestions.length > 0 ? (
                <div className="mb-5 rounded-[18px] border border-[#F4C7B8] bg-[#FFF7F4] px-5 py-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <p className="text-[13px] font-bold text-[#B54708]">영상에서 해당 답변을 찾기 어려운 질문</p>
                      <ul className="mt-1 list-disc pl-5 text-[14px] leading-6 text-[#7A2E0E]">
                        {unmatchedQuestions.map((question, index) => <li key={index}>{question}</li>)}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={handleReselectQuestions}
                      className="inline-flex h-11 shrink-0 items-center justify-center rounded-[12px] border border-action-secondary bg-action-secondary px-4 text-[13px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80"
                    >
                      질문 다시 선택
                    </button>
                  </div>
                </div>
              ) : null}

              <div className={styles.reviewColumns}>
                <div className={styles.reviewSection}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[16px] font-extrabold text-[#121212]">질문 선택</p>
                      <p className="mt-1 text-[12px] text-black/45">
                        이 답변이 실제로 대응하는 질문을 선택해 주세요.
                      </p>
                    </div>
                    <div className="rounded-full bg-white px-3 py-1 text-[12px] font-bold text-black/45">
                      {reviewState.questions.length}개
                    </div>
                  </div>

                  <div className="mt-4 space-y-3">
                    {reviewState.questions.map((question, index) => (
                      <div
                        key={`${question}-${index}`}
                        className={styles.reviewRow}
                      >
                        <p className="text-[12px] font-bold text-[#00A36C]">질문 {index + 1}</p>
                        <p className="mt-2 text-[14px] font-semibold leading-6 text-[#121212]">
                          {question}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className={styles.reviewSection}>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[16px] font-extrabold text-[#121212]">답변 분할 및 매칭</p>
                      <p className="mt-1 text-[12px] text-black/45">
                        영상에서 찾은 답변과 연결된 질문을 확인해 주세요.
                      </p>
                    </div>
                    <div className="rounded-full bg-[#F4F6F8] px-3 py-1 text-[12px] font-bold text-black/45">
                      {reviewSegments.length}개 답변
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    {reviewSegments.map((segment, segmentIndex) => (
                      <div
                        key={segment.id}
                        className={styles.reviewRow}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-[13px] font-bold text-[#121212]">답변 {segmentIndex + 1}</p>
                          <select
                            value={segment.matchedQuestionIndex}
                            onChange={(event) => {
                              const nextIndex = Number(event.target.value);
                              setReviewSegments((prev) =>
                                prev.map((item) =>
                                  item.id === segment.id
                                    ? {
                                        ...item,
                                        matchedQuestionIndex: nextIndex,
                                        userConfirmed: nextIndex >= 0,
                                      }
                                    : item
                                )
                              );
                            }}
                            className="h-10 rounded-[12px] border border-black/10 bg-white px-3 text-[13px] font-medium text-[#121212] outline-none transition focus:border-[#00BC7C]"
                          >
                            <option value={-1}>매칭 안 함</option>
                            {reviewState.questions.map((question, questionIndex) => (
                              <option key={`${segment.id}-q-${questionIndex}`} value={questionIndex}>
                                질문 {questionIndex + 1}
                              </option>
                            ))}
                          </select>
                        </div>

                        {segment.matchedQuestionIndex >= 0 ? (
                          <div className="mt-3 flex items-center justify-between gap-3 rounded-[12px] bg-[#F4F6F8] px-3 py-2.5">
                            <p className="min-w-0 text-[12px] font-medium leading-5 text-[#667085]">
                              {segment.userConfirmed
                                ? `질문 ${segment.matchedQuestionIndex + 1} 연결을 확인했습니다.`
                                : "자동 추천입니다. 답변과 맞으면 연결을 확정해 주세요."}
                            </p>
                            {!segment.userConfirmed ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setReviewSegments((prev) =>
                                    prev.map((item) =>
                                      item.id === segment.id
                                        ? { ...item, userConfirmed: true }
                                        : item
                                    )
                                  )
                                }
                                className="shrink-0 rounded-[10px] bg-action-primary px-3 py-2 text-[12px] font-bold text-action-text transition enabled:hover:bg-action-hover"
                              >
                                현재 연결 확정
                              </button>
                            ) : null}
                          </div>
                        ) : null}

                        <textarea
                          value={segment.transcript}
                          onChange={(event) => {
                            const nextTranscript = event.target.value;
                            setReviewSegments((prev) =>
                              prev.map((item) =>
                                item.id === segment.id
                                  ? { ...item, transcript: nextTranscript }
                                  : item
                              )
                            );
                          }}
                          className="mt-3 min-h-[150px] w-full rounded-[14px] border border-black/10 bg-white px-4 py-4 text-[14px] leading-7 text-[#121212] outline-none transition focus:border-[#00BC7C]"
                          placeholder="이 답변 블록을 확인하고 필요한 경우 수정해 주세요."
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className={styles.dialogFooter}>
              <button
                type="button"
                onClick={closeReviewModal}
                className="inline-flex h-12 items-center justify-center rounded-[14px] border border-action-secondary bg-action-secondary px-5 text-[14px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80"
              >
                다시 확인
              </button>
              <button
                type="button"
                onClick={handleConfirmReview}
                disabled={!reviewSegments.some((segment) => segment.transcript.trim())}
                className="inline-flex h-12 items-center justify-center rounded-[14px] bg-action-primary px-5 text-[14px] font-semibold text-action-text transition disabled:cursor-not-allowed disabled:opacity-60 enabled:hover:bg-action-hover"
              >
                이 내용으로 분석 진행
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
