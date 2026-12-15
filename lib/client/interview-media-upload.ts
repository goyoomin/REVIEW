"use client";

import { upload } from "@vercel/blob/client";

type DirectMediaUpload = {
  mediaUploadTicket: string;
  blobPathname: string;
  fileName: string;
  contentType: string;
  size: number;
};

type InterviewSttFields = {
  question?: string;
  batchId?: string;
  qaPairs?: unknown[];
  interviewMode?: "LIVE" | "UPLOAD";
  followUpMode?: string;
};

export type InterviewMediaUploadProgress = {
  mode: "direct" | "server";
  phase: "upload" | "transcription";
  percentage?: number;
};

class MediaStorageNotConfiguredError extends Error {}

export async function uploadInterviewMediaDirect(
  file: File,
  onProgress?: (percentage: number) => void,
  signal?: AbortSignal
): Promise<DirectMediaUpload> {
  const contentType = file.type || "application/octet-stream";
  const ticketResponse = await fetch("/api/records/media/upload-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileName: file.name,
      contentType,
      size: file.size,
    }),
    signal,
  });
  const ticketData = (await ticketResponse.json().catch(() => null)) as
    | { ok?: boolean; code?: string; error?: string; pathname?: string; ticket?: string }
    | null;
  if (
    ticketResponse.status === 503 &&
    ticketData?.code === "MEDIA_STORAGE_NOT_CONFIGURED"
  ) {
    throw new MediaStorageNotConfiguredError(ticketData.error);
  }
  if (!ticketResponse.ok || !ticketData?.ok || !ticketData.pathname || !ticketData.ticket) {
    throw new Error(ticketData?.error ?? "미디어 업로드 권한을 받지 못했습니다.");
  }

  const blob = await upload(ticketData.pathname, file, {
    access: "private",
    handleUploadUrl: "/api/records/media/upload",
    clientPayload: ticketData.ticket,
    contentType,
    multipart: file.size >= 8 * 1024 * 1024,
    abortSignal: signal,
    onUploadProgress: (event) => onProgress?.(event.percentage),
  });

  if (blob.pathname !== ticketData.pathname) {
    throw new Error("업로드된 미디어 경로를 확인하지 못했습니다.");
  }

  return {
    mediaUploadTicket: ticketData.ticket,
    blobPathname: blob.pathname,
    fileName: file.name,
    contentType,
    size: file.size,
  };
}

export async function uploadInterviewMediaForStt(
  file: File,
  fields: InterviewSttFields,
  onProgress?: (progress: InterviewMediaUploadProgress) => void,
  signal?: AbortSignal
) {
  try {
    const media = await uploadInterviewMediaDirect(
      file,
      (percentage) => {
        onProgress?.({ mode: "direct", phase: "upload", percentage });
      },
      signal
    );

    onProgress?.({ mode: "direct", phase: "transcription", percentage: 100 });

    return fetch("/api/stt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...media, ...fields }),
      signal,
    });
  } catch (error) {
    if (!(error instanceof MediaStorageNotConfiguredError)) throw error;

    onProgress?.({ mode: "server", phase: "transcription" });
    const form = new FormData();
    form.set("file", file);
    if (fields.question) form.set("question", fields.question);
    if (fields.batchId) form.set("batchId", fields.batchId);
    if (fields.qaPairs) form.set("qaPairs", JSON.stringify(fields.qaPairs));
    if (fields.followUpMode) form.set("followUpMode", fields.followUpMode);
    if (fields.interviewMode) form.set("interviewMode", fields.interviewMode);

    return fetch("/api/stt", {
      method: "POST",
      body: form,
      signal,
    });
  }
}
