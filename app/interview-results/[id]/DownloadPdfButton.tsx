"use client";

import { useRef, useState } from "react";
import styles from "./detail-layout.module.css";
import { INTERVIEW_REPORT_TEMPLATE_VERSION } from "@/lib/pdf/report-version";

export default function DownloadPdfButton({ recordId }: { recordId: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  async function download() {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    setError("");
    let status: number | null = null;
    let reason = "network";
    let message = "네트워크 연결을 확인한 뒤 다시 다운로드해 주세요.";
    try {
      const response = await fetch(`/api/records/${encodeURIComponent(recordId)}/pdf?template=${INTERVIEW_REPORT_TEMPLATE_VERSION}`, { cache: "no-store", credentials: "same-origin" });
      status = response.status;
      reason = "http";
      message = status === 401 ? "로그인이 만료되었습니다. 다시 로그인한 뒤 다운로드해 주세요."
        : status === 403 ? "이 면접 기록을 다운로드할 권한이 없습니다."
        : status === 404 ? "면접 기록을 찾을 수 없습니다. 기록 목록을 확인해 주세요."
        : status === 429 ? "PDF 다운로드 요청이 많습니다. 잠시 후 다시 시도해 주세요."
        : "PDF를 생성하지 못했습니다. 다시 시도해 주세요.";
      if (!response.ok) throw new Error("PDF unavailable");
      reason = "content-type";
      message = "PDF 대신 다른 응답이 도착했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.";
      if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/pdf")) throw new Error("Unexpected response");
      reason = "template";
      message = "보고서 버전이 변경되었습니다. 페이지를 새로고침한 뒤 다시 다운로드해 주세요.";
      if (response.headers.get("x-review-pdf-template") !== INTERVIEW_REPORT_TEMPLATE_VERSION) throw new Error("Outdated PDF template");
      reason = "body";
      message = "PDF 파일을 정상적으로 받지 못했습니다. 다시 시도해 주세요.";
      const blob = await response.blob();
      if (blob.size < 8 || await blob.slice(0, 5).text() !== "%PDF-") throw new Error("Invalid PDF");
      reason = "download";
      const encodedName = response.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const filename = encodedName ? decodeURIComponent(encodedName).replace(/[\\/:*?"<>|]/g, "_") : "REVIEW_면접결과.pdf";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      // Only fixed diagnostic labels: never log a record ID, response body or URL.
      console.error("[interview-pdf] Download failed", { status, reason });
      setError(message);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }
  return <div className={styles.pdfAction}>
    <button type="button" className={styles.pdfButton} disabled={loading} aria-busy={loading} onClick={() => void download()}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5" /></svg>
      {loading ? "PDF 생성 중..." : "PDF 다운로드"}
    </button>
    {error ? <p role="alert" className={styles.pdfError}>{error}</p> : null}
  </div>;
}
