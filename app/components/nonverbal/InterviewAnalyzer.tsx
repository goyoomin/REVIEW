"use client";

import { useRef, useState } from "react";

import { VIDEO_MEDIA_ACCEPT } from "@/lib/config/media";
import {
  analyzeNonverbalSignals,
  createAnalyzers,
  ensureVideoReady,
  getNonverbalErrorMessage,
  seekVideo,
  suppressKnownMediapipeLogs,
  type AnalyzerBundle,
} from "@/lib/nonverbal/browser-analyzer";
import type { NonverbalAnalysisSummary } from "@/lib/nonverbal/metrics";

type AnalysisSummary = NonverbalAnalysisSummary & {
  fileName: string;
};

export default function InterviewAnalyzer() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const objectUrlRef = useRef<string | null>(null);

  const [result, setResult] = useState<AnalysisSummary | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [status, setStatus] = useState("영상을 업로드해 주세요.");
  const [error, setError] = useState("");
  const [selectedFileName, setSelectedFileName] = useState("");

  const handleUpload = async (file: File) => {
    try {
      setError("");
      setResult(null);
      setStatus("영상 로딩 중입니다...");
      setSelectedFileName(file.name);

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }

      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;

      const video = videoRef.current;
      if (!video) {
        throw new Error("비디오 요소를 찾을 수 없습니다.");
      }

      video.pause();
      video.currentTime = 0;
      video.src = url;
      video.load();

      await ensureVideoReady(video);
      await runAnalysis(file.name);
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : "영상 업로드 중 오류가 발생했습니다.");
      setStatus("업로드에 실패했습니다.");
      setIsAnalyzing(false);
    }
  };

  const runAnalysis = async (fileName: string) => {
    const video = videoRef.current;
    if (!video) return;

    let analyzers: AnalyzerBundle | null = null;
    const restoreConsole = suppressKnownMediapipeLogs();

    setIsAnalyzing(true);
    setStatus("비언어 분석을 시작합니다...");

    try {
      await seekVideo(video, 0);
      analyzers = await createAnalyzers();

      const summary = await analyzeNonverbalSignals(
        video,
        analyzers,
        {
          speakingRate: 0,
          pauseRatio: 0,
          fillerWordCount: 0,
        },
        {
          onProgress: (progress) => {
            setStatus(
              `비언어 분석 중입니다. ${Math.round(progress.progressRatio * 100)}%`
            );
          },
        }
      );

      setResult({
        ...summary,
        fileName,
      });
      setStatus("분석이 완료되었습니다.");

      await fetch("/api/nonverbal", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fileName,
          analysis: summary,
        }),
      });
    } catch (err) {
      console.error(err);
      setError(
        getNonverbalErrorMessage(err, "분석 중 오류가 발생했습니다.")
      );
      setStatus("분석에 실패했습니다.");
    } finally {
      analyzers?.close();
      restoreConsole();
      setIsAnalyzing(false);
      video.pause();

      try {
        video.currentTime = 0;
      } catch {
        // Ignore seek reset failures after a failed remote media load.
      }
    }
  };

  return (
    <div className="space-y-4 rounded-[20px] border border-[#E7ECE9] bg-white p-6 shadow-[0_12px_30px_rgba(15,23,42,0.04)]">
      <div>
        <h2 className="text-[24px] font-extrabold text-[#111827]">비언어 면접 분석</h2>
        <p className="mt-2 text-[14px] text-[#66746D]">
          영상에서 웃음, 눈 깜빡임, 손 사용, 자세 인식 지표를 분석합니다.
        </p>
      </div>

      <div className="space-y-2">
        <input
          type="file"
          accept={VIDEO_MEDIA_ACCEPT}
          disabled={isAnalyzing}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              void handleUpload(file);
            }
          }}
          className="block w-full rounded-[12px] border border-[#DCE4DF] px-3 py-2 text-[14px]"
        />

        {selectedFileName ? (
          <p className="text-[13px] text-[#66746D]">선택한 파일: {selectedFileName}</p>
        ) : null}
      </div>

      <div className="rounded-[16px] border border-[#EDF1EE] bg-[#FAFBFB] p-4">
        <video
          ref={videoRef}
          width={480}
          controls
          className="w-full rounded-[12px] bg-black"
        />
      </div>

      <div className="rounded-[14px] border border-[#E7ECE9] bg-[#F8FAF9] px-4 py-3 text-[14px] text-[#46564F]">
        {isAnalyzing ? status : status}
      </div>

      {error ? (
        <div className="rounded-[14px] border border-[#F3D6D2] bg-[#FFF5F3] px-4 py-3 text-[14px] text-[#B42318]">
          {error}
        </div>
      ) : null}

      {result ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <ResultCard label="파일명" value={result.fileName} />
          <ResultCard label="웃음 비율" value={`${Math.round(result.smileRatio * 100)}%`} />
          <ResultCard label="눈 깜빡임" value={`${result.blinkCount}회`} />
          <ResultCard
            label="손 사용 비율"
            value={`${Math.round(result.handUsageRatio * 100)}%`}
          />
          <ResultCard
            label="자세 인식 프레임"
            value={`${result.detectedPostureFrames}/${result.totalFrames}`}
          />
          <ResultCard
            label="분석 신뢰도"
            value={`${Math.round(result.overallConfidence * 100)}%`}
          />
        </div>
      ) : null}
    </div>
  );
}

function ResultCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[18px] border border-[#E7ECE9] bg-[#FAFBFB] px-4 py-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.15em] text-[#788882]">
        {label}
      </p>
      <p className="mt-2 whitespace-normal text-[16px] font-extrabold text-[#111827] [word-break:keep-all] [overflow-wrap:break-word]">{value}</p>
    </div>
  );
}
