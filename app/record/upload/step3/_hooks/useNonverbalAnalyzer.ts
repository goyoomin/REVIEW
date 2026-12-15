"use client";

import { useCallback, useRef, useState } from "react";

import {
  analyzeNonverbalSignals,
  createAnalyzers,
  getVideoDiagnostics,
  getNonverbalErrorMessage,
  suppressKnownMediapipeLogs,
  type AnalyzerBundle,
  type NonverbalProgress,
} from "@/lib/nonverbal/browser-analyzer";
import type {
  NonverbalAnalysisSummary,
  NonverbalVoiceSignals,
} from "@/lib/nonverbal/metrics";
import { mergeLiveCoachSummary } from "@/lib/nonverbal/metrics";
import type { LiveCoachSessionSummary } from "@/lib/nonverbal/live-coach";
import { saveNonverbalAnalysis, NonverbalAttemptConflictError } from "@/lib/client/nonverbal-analysis";
import { nonverbalClientProvenance } from "@/lib/nonverbal/provenance";
import { prepareNonverbalVideo } from "@/lib/nonverbal/media-loading";

type StartNonverbalAnalysisInput = {
  video: HTMLVideoElement | null;
  fileName: string;
  recordId: string;
  attemptId: string;
  isVideoFile: boolean;
  hasMediaUrl: boolean;
  mediaMimeType?: string;
  mediaByteSize?: number | null;
  mediaSourceUrl?: string;
  voiceSignals: NonverbalVoiceSignals;
  liveCoachSummary?: LiveCoachSessionSummary | null;
  preservePreviousResult?: boolean;
};

export type NonverbalAnalysisOutcome =
  | { status: "completed"; savedId: string | null }
  | { status: "failed"; message: string; provenance?: unknown }
  | { status: "cancelled"; message: string; provenance?: unknown }
  | { status: "busy" }
  | { status: "superseded" };

function isAbortError(error: unknown) {
  return (
    error instanceof DOMException && error.name === "AbortError"
  ) || (
    error instanceof Error &&
    (error.name === "AbortError" || error.message.includes("취소"))
  ) || (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ANALYSIS_ABORTED"
  );
}

export function useNonverbalAnalyzer() {
  const abortControllerRef = useRef<AbortController | null>(null);

  const [isAnalyzingNonverbal, setIsAnalyzingNonverbal] = useState(false);
  const [nonverbalError, setNonverbalError] = useState("");
  const [nonverbalResult, setNonverbalResult] =
    useState<NonverbalAnalysisSummary | null>(null);
  const [nonverbalSavedId, setNonverbalSavedId] = useState<string | null>(null);
  const [nonverbalProgress, setNonverbalProgress] =
    useState<NonverbalProgress | null>(null);

  const cancelNonverbalAnalysis = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const startNonverbalAnalysis = useCallback(
    async ({
      video,
      fileName,
      recordId,
      attemptId,
      isVideoFile,
      hasMediaUrl,
      mediaMimeType,
      mediaByteSize,
      mediaSourceUrl,
      voiceSignals,
      liveCoachSummary,
      preservePreviousResult = false,
    }: StartNonverbalAnalysisInput): Promise<NonverbalAnalysisOutcome> => {
      if (abortControllerRef.current || isAnalyzingNonverbal) {
        return { status: "busy" };
      }

      const previousResult = nonverbalResult;
      const previousSavedId = nonverbalSavedId;

      if (!recordId || !attemptId) {
        return { status: "failed", message: "분석 시도를 확인할 수 없습니다. 페이지를 새로고침해 주세요." };
      }
      if (!isVideoFile || !hasMediaUrl) {
        const message = "비언어 분석은 영상 파일에서만 지원됩니다.";
        setNonverbalProgress(null);
        setNonverbalError(message);
        return { status: "failed", message };
      }

      if (!video) {
        const message = "영상 분석을 위한 플레이어를 준비하지 못했습니다.";
        setNonverbalProgress(null);
        setNonverbalError(message);
        return { status: "failed", message };
      }

      const controller = new AbortController();
      let analyzers: AnalyzerBundle | null = null;
      let execution: unknown;
      let releaseAnalysisSource: (() => void) | null = null;
      const restoreConsole = suppressKnownMediapipeLogs();
      const eventState = {
        loadedmetadata: false,
        durationchange: false,
        canplay: false,
      };
      const logMediaEvent = (eventName: keyof typeof eventState) => {
        eventState[eventName] = true;
        console.info("[nonverbal] media event", {
          eventName,
          ...getVideoDiagnostics(video),
        });
      };
      const onLoadedMetadata = () => logMediaEvent("loadedmetadata");
      const onDurationChange = () => logMediaEvent("durationchange");
      const onCanPlay = () => logMediaEvent("canplay");

      video.addEventListener("loadedmetadata", onLoadedMetadata);
      video.addEventListener("durationchange", onDurationChange);
      video.addEventListener("canplay", onCanPlay);
      console.info("[nonverbal] media input", {
        fileName,
        mimeType: mediaMimeType || "unknown",
        byteSize: mediaByteSize ?? null,
        inputType: video.currentSrc.startsWith("blob:") ? "Blob/object URL" : "server URL",
        ...getVideoDiagnostics(video),
      });

      abortControllerRef.current = controller;
      setIsAnalyzingNonverbal(true);
      setNonverbalError("");
      if (!preservePreviousResult) {
        setNonverbalResult(null);
        setNonverbalSavedId(null);
      }
      setNonverbalProgress(null);

      try {
        execution = await nonverbalClientProvenance();
        releaseAnalysisSource = await prepareNonverbalVideo(
          video, mediaSourceUrl || video.currentSrc || video.src, controller.signal
        );

        analyzers = await createAnalyzers();
        if (controller.signal.aborted) {
          return { status: "cancelled", message: "비언어 분석이 취소되었습니다." };
        }

        const videoSummary = await analyzeNonverbalSignals(video, analyzers, voiceSignals, {
          signal: controller.signal,
          onProgress: setNonverbalProgress,
        });
        const summary = mergeLiveCoachSummary(videoSummary, liveCoachSummary);

        if (controller.signal.aborted) {
          return { status: "cancelled", message: "비언어 분석이 취소되었습니다." };
        }

        const saved = await saveNonverbalAnalysis(
          fileName || "video",
          summary,
          recordId,
          attemptId,
          controller.signal,
          { ...(execution as Record<string, unknown>), liveCoachApplied: summary !== videoSummary, resultAnalysisVersion: summary.analysisVersion }
        );

        if (!controller.signal.aborted) {
          if (saved.analysis) setNonverbalResult(saved.analysis);
          setNonverbalSavedId(saved.id);
        }
        return { status: "completed", savedId: saved.id };
      } catch (error) {
        if (error instanceof NonverbalAttemptConflictError) {
          setNonverbalResult(previousResult);
          setNonverbalSavedId(previousSavedId);
          return { status: "superseded" };
        }
        if (isAbortError(error)) {
          if (preservePreviousResult) {
            setNonverbalResult(previousResult);
            setNonverbalSavedId(previousSavedId);
          } else {
            setNonverbalResult(null);
            setNonverbalSavedId(null);
          }
          setNonverbalProgress(null);
          const message = "비언어 분석이 취소되었습니다. 취소된 결과는 저장하지 않았습니다.";
          setNonverbalError(message);
          return { status: "cancelled", message, provenance: execution };
        }

        console.error("[nonverbal] analysis failed", error);
        setNonverbalProgress((prev) =>
          prev
            ? {
                ...prev,
                progressRatio: 1,
                etaSeconds: 0,
              }
            : null
        );
        const message = getNonverbalErrorMessage(
          error,
          "비언어 분석 중 오류가 발생했습니다. 저장된 영상과 분석 모델을 확인해 주세요."
        );
        setNonverbalError(message);
        if (preservePreviousResult) {
          setNonverbalResult(previousResult);
          setNonverbalSavedId(previousSavedId);
        } else {
          setNonverbalResult(null);
          setNonverbalSavedId(null);
        }
        return { status: "failed", message, provenance: execution };
      } finally {
        analyzers?.close();
        restoreConsole();
        releaseAnalysisSource?.();
        video.removeEventListener("loadedmetadata", onLoadedMetadata);
        video.removeEventListener("durationchange", onDurationChange);
        video.removeEventListener("canplay", onCanPlay);
        console.info("[nonverbal] media preflight complete", {
          events: eventState,
          ...getVideoDiagnostics(video),
        });
        video.pause();

        try {
          video.currentTime = 0;
        } catch {
          // Some remote media can reject seeking after a load/CORS failure.
        }

        abortControllerRef.current = null;
        setIsAnalyzingNonverbal(false);
      }
    },
    [isAnalyzingNonverbal, nonverbalResult, nonverbalSavedId]
  );

  return {
    isAnalyzingNonverbal,
    nonverbalError,
    nonverbalResult,
    nonverbalSavedId,
    nonverbalProgress,
    setNonverbalError,
    setNonverbalResult,
    setNonverbalSavedId,
    setNonverbalProgress,
    startNonverbalAnalysis,
    cancelNonverbalAnalysis,
  };
}
