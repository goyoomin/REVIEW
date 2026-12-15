"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import {
  createLiveAnalyzers,
  suppressKnownMediapipeLogs,
  type AnalyzerBundle,
} from "@/lib/nonverbal/browser-analyzer";
import { extractLiveFrame, type Point } from "@/lib/nonverbal/live-frame";
import { LIVE_SMILE_THRESHOLDS } from "@/lib/nonverbal/facial-observation";

import { getCameraFraming } from "@/lib/nonverbal/framing";
import { isVisibleLandmark } from "@/lib/nonverbal/landmarks";
import {
  createCheckingCameraReadiness,
  evaluateCameraReadiness,
  trimCameraReadinessSamples,
  type CameraReadinessSample,
  type CameraReadinessState,
} from "@/lib/nonverbal/camera-readiness";
import { NONVERBAL_CONFIG } from "@/lib/nonverbal/constants";
import {
  createIdleCoachState,
  evaluateResponsiveLiveCoach,
  getAdaptiveAnalysisIntervalMs,
  getLiveAnalysisDelayMs,
  LIVE_ANALYSIS_SCHEDULER_CONFIG,
  shouldAnalyzeLiveFrame,
  shouldPublishLiveCoachState,
  stabilizeCoachState,
  summarizeLiveCoachSession,
  trimLiveFrames,
  type LiveCoachPendingTransition,
  type LiveCoachState,
  type LiveNonverbalFrame,
} from "@/lib/nonverbal/live-coach";

const PROCESSING_TIME_SMOOTHING = 0.45;
const BACKGROUND_CHECK_INTERVAL_MS = 750;
const UI_UPDATE_INTERVAL_MS = 150;
const READINESS_CHECK_INTERVAL_MS = 200;
const CALIBRATION_SAMPLE_COUNT = 10;
const PERFORMANCE_REPORT_INTERVAL_MS = 5000;

export function useLiveNonverbalCoach(
  videoRef: RefObject<HTMLVideoElement | null>,
  enabled: boolean,
  active: boolean,
  readinessActive: boolean
) {
  const [coachState, setCoachState] = useState<LiveCoachState>(createIdleCoachState);
  const [cameraReadiness, setCameraReadiness] = useState<CameraReadinessState>(
    createCheckingCameraReadiness
  );
  const [engineError, setEngineError] = useState("");

  const framesRef = useRef<LiveNonverbalFrame[]>([]);
  const sessionFramesRef = useRef<LiveNonverbalFrame[]>([]);
  const analyzersRef = useRef<AnalyzerBundle | null>(null);
  const analyzingRef = useRef(false);
  const lastVideoTimeRef = useRef<number | null>(null);
  const lastUiUpdateRef = useRef(0);
  const lastFeedbackAtRef = useRef<number | null>(null);
  const currentStateRef = useRef<LiveCoachState>(createIdleCoachState());
  const hasTrackedFaceRef = useRef(false);
  const pendingTransitionRef = useRef<LiveCoachPendingTransition | null>(null);
  const publishedStateRef = useRef<LiveCoachState>(createIdleCoachState());
  const activeRef = useRef(active);
  const readinessActiveRef = useRef(readinessActive);
  const readinessSamplesRef = useRef<CameraReadinessSample[]>([]);
  const readinessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pendingUiMetricRef = useRef<{
    key: LiveCoachState["key"];
    tone: LiveCoachState["tone"];
    detectedAtMs: number;
    stateQueuedAtMs: number;
  } | null>(null);
  const yawCalibrationRef = useRef<number[]>([]);
  const previousWristsRef = useRef<{ left: Point | null; right: Point | null }>({
    left: null,
    right: null,
  });

  useEffect(() => {
    activeRef.current = active;
    if (!active) {
      framesRef.current = [];
      previousWristsRef.current = { left: null, right: null };
      yawCalibrationRef.current = [];
      hasTrackedFaceRef.current = false;
      pendingTransitionRef.current = null;
      lastVideoTimeRef.current = null;
      lastFeedbackAtRef.current = null;
      currentStateRef.current = createIdleCoachState();
      publishedStateRef.current = currentStateRef.current;
      setCoachState(currentStateRef.current);
    } else {
      readinessSamplesRef.current = [];
    }
  }, [active]);

  useEffect(() => {
    readinessActiveRef.current = readinessActive;
  }, [readinessActive]);

  useEffect(() => {
    if (enabled) return;
    readinessSamplesRef.current = [];
    setCameraReadiness(createCheckingCameraReadiness());
  }, [enabled]);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const metric = pendingUiMetricRef.current;
    if (!metric || metric.key !== coachState.key || metric.tone !== coachState.tone) return;

    const animationFrame = requestAnimationFrame(() => {
      const paintedAtMs = performance.now();
      console.debug("[live-coach:performance] feedback painted", {
        key: metric.key,
        tone: metric.tone,
        detectionToStateMs: roundMetric(metric.stateQueuedAtMs - metric.detectedAtMs),
        stateToPaintMs: roundMetric(paintedAtMs - metric.stateQueuedAtMs),
        detectionToPaintMs: roundMetric(paintedAtMs - metric.detectedAtMs),
      });
      if (pendingUiMetricRef.current === metric) pendingUiMetricRef.current = null;
    });

    return () => cancelAnimationFrame(animationFrame);
  }, [coachState]);

  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let averageProcessingMs = 0;
    let measuredFrameCount = 0;
    let measuredProcessingTotalMs = 0;
    let measuredProcessingMaxMs = 0;
    let measuredIntervalTotalMs = 0;
    let measuredIntervalCount = 0;
    let lastMeasuredFrameAtMs: number | null = null;
    let lastPerformanceReportAtMs = 0;
    const restoreConsole = suppressKnownMediapipeLogs();

    const scheduleNextAnalysis = (delayMs: number) => {
      if (disposed) return;
      timeoutId = setTimeout(() => {
        void runScheduledAnalysis();
      }, delayMs);
    };

    const runScheduledAnalysis = async () => {
      if (disposed) return;

      if (document.visibilityState !== "visible") {
        scheduleNextAnalysis(BACKGROUND_CHECK_INTERVAL_MS);
        return;
      }

      const startedAt = performance.now();
      await analyzeCurrentFrame();
      const processingMs = performance.now() - startedAt;
      const cappedProcessingMs = Math.min(
        processingMs,
        LIVE_ANALYSIS_SCHEDULER_CONFIG.maximumIntervalMs *
          LIVE_ANALYSIS_SCHEDULER_CONFIG.targetProcessorLoad
      );
      averageProcessingMs =
        averageProcessingMs === 0
          ? cappedProcessingMs
          : averageProcessingMs * (1 - PROCESSING_TIME_SMOOTHING) +
            cappedProcessingMs * PROCESSING_TIME_SMOOTHING;
      const targetIntervalMs = getAdaptiveAnalysisIntervalMs(averageProcessingMs);
      const nextIntervalMs = activeRef.current
        ? getLiveAnalysisDelayMs(processingMs, targetIntervalMs)
        : readinessActiveRef.current
          ? READINESS_CHECK_INTERVAL_MS
          : BACKGROUND_CHECK_INTERVAL_MS;

      scheduleNextAnalysis(nextIntervalMs);
    };

    const start = async () => {
      try {
        setEngineError("");
        const analyzers = await createLiveAnalyzers();
        if (disposed) {
          analyzers.close();
          return;
        }

        warmUpAnalyzers(analyzers, videoRef.current);
        analyzersRef.current = analyzers;
        scheduleNextAnalysis(0);
      } catch (error) {
        if (disposed) return;
        setEngineError(
          error instanceof Error ? error.message : "실시간 자세 분석을 시작하지 못했습니다."
        );
      }
    };

    const analyzeCurrentFrame = async () => {
      const video = videoRef.current;
      const analyzers = analyzersRef.current;
      if (
        (!activeRef.current && !readinessActiveRef.current) ||
        !video ||
        !analyzers ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        video.videoWidth === 0 ||
        video.videoHeight === 0
      ) {
        return;
      }

      const frameDecision = shouldAnalyzeLiveFrame({
        isAnalyzing: analyzingRef.current,
        currentTime: video.currentTime,
        lastAnalyzedTime: lastVideoTimeRef.current,
      });
      if (frameDecision !== "analyze") return;

      analyzingRef.current = true;
      const nowMs = performance.now();
      const isLiveAnalysis = activeRef.current;
      lastVideoTimeRef.current = video.currentTime;

      try {
        const faceResult = analyzers.face.detectForVideo(video, nowMs);
        const poseResult = analyzers.pose.detectForVideo(video, nowMs);
        if (!isLiveAnalysis) {
          const readinessSample = createCameraReadinessSample(
            faceResult,
            poseResult,
            video,
            nowMs,
            readinessCanvasRef
          );
          readinessSamplesRef.current = trimCameraReadinessSamples([
            ...readinessSamplesRef.current,
            readinessSample,
          ]);
          const nextReadiness = evaluateCameraReadiness(readinessSamplesRef.current);
          setCameraReadiness((previous) =>
            isSameCameraReadiness(previous, nextReadiness) ? previous : nextReadiness
          );
          setEngineError((previous) => (previous ? "" : previous));
          return;
        }

        const gestureResult = analyzers.gesture.recognizeForVideo(video, nowMs);
        const frame = extractLiveFrame(faceResult, poseResult, gestureResult, nowMs, previousWristsRef, LIVE_SMILE_THRESHOLDS,
          { width: video.videoWidth, height: video.videoHeight });

        if (frame.poseDetected && yawCalibrationRef.current.length < CALIBRATION_SAMPLE_COUNT) {
          yawCalibrationRef.current.push(frame.headYaw);
          // Calibration must not label an initially turned head as forward.
        } else if (frame.poseDetected) {
          const baselineYaw = Math.max(-0.1, Math.min(0.1, average(yawCalibrationRef.current)));
          frame.forwardFacing =
            Math.abs(frame.headYaw - baselineYaw) <=
            NONVERBAL_CONFIG.gaze.yawForwardThreshold;
        }

        framesRef.current = trimLiveFrames([...framesRef.current, frame], nowMs);
        sessionFramesRef.current.push(frame);
        hasTrackedFaceRef.current ||= frame.faceDetected;
        const candidate = evaluateResponsiveLiveCoach(framesRef.current, hasTrackedFaceRef.current);
        if (!candidate) {
          pendingTransitionRef.current = null;
          return;
        }
        const pendingBeforeStabilization = pendingTransitionRef.current;
        const stabilized = stabilizeCoachState(
          currentStateRef.current,
          candidate,
          pendingTransitionRef.current,
          nowMs,
          true
        );

        currentStateRef.current = stabilized.state;
        pendingTransitionRef.current = stabilized.pendingTransition;
        const published = publishedStateRef.current;
        if (
          shouldPublishLiveCoachState({
            previous: published,
            next: stabilized.state,
            nowMs,
            lastPublishedAt: lastUiUpdateRef.current,
            lastFeedbackAt: lastFeedbackAtRef.current,
            uiIntervalMs: UI_UPDATE_INTERVAL_MS,
          })
        ) {
          if (stabilized.state.tone === "caution" || stabilized.state.tone === "warning") {
            lastFeedbackAtRef.current = nowMs;
          }
          lastUiUpdateRef.current = nowMs;
          publishedStateRef.current = stabilized.state;
          if (process.env.NODE_ENV !== "production") {
            const matchingPending =
              pendingBeforeStabilization?.key === stabilized.state.key &&
              pendingBeforeStabilization.tone === stabilized.state.tone;
            pendingUiMetricRef.current = {
              key: stabilized.state.key,
              tone: stabilized.state.tone,
              detectedAtMs: matchingPending
                ? pendingBeforeStabilization.sinceMs
                : nowMs,
              stateQueuedAtMs: performance.now(),
            };
          }
          setCoachState(stabilized.state);
        }
        setEngineError((previous) => (previous ? "" : previous));

        if (process.env.NODE_ENV !== "production") {
          const completedAtMs = performance.now();
          const frameProcessingMs = completedAtMs - nowMs;
          measuredFrameCount += 1;
          measuredProcessingTotalMs += frameProcessingMs;
          measuredProcessingMaxMs = Math.max(measuredProcessingMaxMs, frameProcessingMs);
          if (lastMeasuredFrameAtMs !== null) {
            measuredIntervalTotalMs += nowMs - lastMeasuredFrameAtMs;
            measuredIntervalCount += 1;
          }
          lastMeasuredFrameAtMs = nowMs;

          if (completedAtMs - lastPerformanceReportAtMs >= PERFORMANCE_REPORT_INTERVAL_MS) {
            console.debug("[live-coach:performance] frame summary", {
              analyzedFrames: measuredFrameCount,
              averageProcessingMs: roundMetric(
                measuredProcessingTotalMs / Math.max(1, measuredFrameCount)
              ),
              maximumProcessingMs: roundMetric(measuredProcessingMaxMs),
              averageFrameIntervalMs: roundMetric(
                measuredIntervalTotalMs / Math.max(1, measuredIntervalCount)
              ),
            });
            lastPerformanceReportAtMs = completedAtMs;
            measuredFrameCount = 0;
            measuredProcessingTotalMs = 0;
            measuredProcessingMaxMs = 0;
            measuredIntervalTotalMs = 0;
            measuredIntervalCount = 0;
          }
        }
      } catch (error) {
        if (!disposed) {
          setEngineError(
            error instanceof Error ? error.message : "실시간 자세 분석 중 오류가 발생했습니다."
          );
        }
      } finally {
        analyzingRef.current = false;
      }
    };

    void start();

    return () => {
      disposed = true;
      if (timeoutId) clearTimeout(timeoutId);
      analyzersRef.current?.close();
      analyzersRef.current = null;
      analyzingRef.current = false;
      restoreConsole();
    };
  }, [enabled, videoRef]);

  return {
    coachState,
    cameraReadiness,
    engineError,
    getSessionSummary: () => summarizeLiveCoachSession(sessionFramesRef.current),
    resetSession: () => {
      framesRef.current = [];
      sessionFramesRef.current = [];
      yawCalibrationRef.current = [];
      pendingTransitionRef.current = null;
      hasTrackedFaceRef.current = false;
      previousWristsRef.current = { left: null, right: null };
    },
  };
}

function createCameraReadinessSample(
  faceResult: ReturnType<AnalyzerBundle["face"]["detectForVideo"]>,
  poseResult: ReturnType<AnalyzerBundle["pose"]["detectForVideo"]> | null,
  video: HTMLVideoElement,
  timestampMs: number,
  canvasRef: RefObject<HTMLCanvasElement | null>
): CameraReadinessSample {
  return {
    timestampMs,
    faceDetected:
      (faceResult.faceBlendshapes?.[0]?.categories?.length ?? 0) > 0 ||
      (faceResult.faceLandmarks?.[0]?.length ?? 0) > 0,
    poseDetected: [11, 12].every((index) => isVisibleLandmark(poseResult?.landmarks?.[0]?.[index])),
    centered: getCameraFraming(faceResult.faceLandmarks?.[0], poseResult?.landmarks?.[0]).centered,
    brightness: readCentralBrightness(video, canvasRef),
  };
}

function readCentralBrightness(
  video: HTMLVideoElement,
  canvasRef: RefObject<HTMLCanvasElement | null>
) {
  try {
    const canvas = canvasRef.current ?? document.createElement("canvas");
    canvasRef.current = canvas;
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;

    const sourceWidth = video.videoWidth * 0.6;
    const sourceHeight = video.videoHeight * 0.7;
    context.drawImage(
      video,
      (video.videoWidth - sourceWidth) / 2,
      (video.videoHeight - sourceHeight) / 2,
      sourceWidth,
      sourceHeight,
      0,
      0,
      canvas.width,
      canvas.height
    );
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let luminanceTotal = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      luminanceTotal +=
        pixels[index] * 0.2126 + pixels[index + 1] * 0.7152 + pixels[index + 2] * 0.0722;
    }
    return luminanceTotal / Math.max(1, pixels.length / 4);
  } catch {
    return null;
  }
}

function roundMetric(value: number) {
  return Math.round(value * 10) / 10;
}

function isSameCameraReadiness(
  previous: CameraReadinessState,
  next: CameraReadinessState
) {
  return (
    previous.status === next.status &&
    previous.message === next.message &&
    previous.issues.length === next.issues.length &&
    previous.issues.every((issue, index) => issue === next.issues[index])
  );
}

function warmUpAnalyzers(analyzers: AnalyzerBundle, video: HTMLVideoElement | null) {
  if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;

  const timestampMs = performance.now();
  try {
    analyzers.face.detectForVideo(video, timestampMs);
    analyzers.pose.detectForVideo(video, timestampMs);
    analyzers.gesture.recognizeForVideo(video, timestampMs);
  } catch {
    // The first live analysis will report an actionable engine error if warm-up fails.
  }
}

function average(values: number[]) {
  return values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}
