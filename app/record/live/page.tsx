"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { checkLiveInterviewProfile } from "@/lib/client/live-interview-profile";

import PageHeader from "@/app/components/PageHeader";
import DashboardLayout from "../../components/DashboardLayout";
import { useAccessibleDialog } from "../../hooks/useAccessibleDialog";
import {
  saveAudioBlobForRecord,
  saveLatestAudioBlob,
} from "@/lib/client-audio-store";
import { uploadInterviewMediaForStt } from "@/lib/client/interview-media-upload";
import { captureAnswerAudio, type AnswerAudioCapture } from "@/lib/client/answer-audio-capture";
import {
  DEFAULT_LIVE_RECORDING_MIME_TYPE,
  DEFAULT_LIVE_ANALYSIS_TIMEOUT_MS,
  DEFAULT_STT_MAX_FILE_SIZE_BYTES,
  LIVE_RECORDING_MIME_TYPE_CANDIDATES,
} from "@/lib/config/media";
import LiveCoachOverlay from "./_components/LiveCoachOverlay";
import styles from "./live.module.css";
import { useLiveNonverbalCoach } from "./_hooks/useLiveNonverbalCoach";
import {
  evaluateFollowUpAnswer,
  FOLLOW_UP_MODES,
  type FollowUpMode,
  type FollowUpReason,
} from "@/lib/follow-up-interview";
import {
  getLiveRecordingGuardState,
  LIVE_RECORDING_GUARD,
} from "@/lib/live-recording-guard";

const PRESET_QUESTIONS = [
  "자기소개를 해주세요.",
  "이 직무에 지원한 이유를 말씀해주세요.",
  "본인의 강점과 약점을 말씀해주세요.",
  "어려운 상황을 해결한 경험을 말씀해주세요.",
  "5년 뒤 자신의 모습을 어떻게 그리고 있나요?",
  "우리 회사에 대해 알고 있는 점을 말씀해주세요.",
  "가장 기억에 남는 프로젝트 경험을 말씀해주세요.",
];

const STORAGE_KEY = "record:latest_stt";
const STORAGE_KEY_FALLBACK = "record:latest_stt_backup";
const LIVE_QUESTION_STORAGE_KEY = "record:live_questions";
const CAMERA_REQUIRED_MESSAGE =
  "카메라 연결이 필요합니다. 브라우저에서 카메라 권한을 허용한 뒤 면접을 시작해주세요.";

type QuestionTab = "basic" | "resume";
type CameraState = "checking" | "ready" | "blocked" | "disconnected";
type InterviewStage =
  | "idle"
  | "camera-required"
  | "tts"
  | "countdown"
  | "recording"
  | "paused"
  | "completed";

type ResumeMeta = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string | null;
};

type StoredQuestionData = {
  questions: {
    project: Array<{ question: string }>;
    technical: Array<{ question: string }>;
    star: Array<{ question: string }>;
    prep: Array<{ question: string }>;
    cer: Array<{ question: string }>;
  };
};

type AvailableQuestion = {
  id: string;
  text: string;
  type: "basic" | "project" | "technical" | "star" | "prep" | "cer";
};

type SelectedQuestion = {
  id: string;
  text: string;
  type: string;
};

type QaPair = {
  questionIndex: number;
  questionText: string;
  answerStartTime: number;
  answerEndTime: number;
  answerText: string;
  followUps?: FollowUpItem[];
};

type FollowUpItem = {
  question: string;
  reason: FollowUpReason;
  answer: string;
  skipped: boolean;
  answerStartTime: number | null;
  answerEndTime: number | null;
  evaluation?: ReturnType<typeof evaluateFollowUpAnswer> | null;
};

type SpeechRecognitionLike = {
  lang: string; interimResults: boolean; continuous: boolean;
  start: () => void; stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
};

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
    qaPairs?: QaPair[];
    segments?: Array<{
      start: number;
      end: number;
      text: string;
    }>;
  };
  error?: string;
  detail?: string;
  mock?: boolean;
};

function followUpModeLabel(mode: FollowUpMode) {
  return ({ basic: "기본 면접 · 추가 질문 없음", practice: "꼬리질문 연습 · 필요 시 1개", deep: "심층 면접 · 필요 시 최대 2개", pressure: "압박 면접 · 최대 2개 · 가장 강한 검증" } as const)[mode];
}

function followUpReasonLabel(reason: FollowUpReason) {
  return ({ missing_metric: "구체적 수치", unclear_role: "본인 역할", missing_reasoning: "판단 근거", weak_job_connection: "직무 연결", needs_deeper_validation: "경험 검증", too_abstract: "구체화", none: "추가 확인" } as const)[reason];
}

function normalizeSegmentsToSingleQuestion(
  segments: Array<{
    id: string;
    transcript: string;
    matchedQuestionIndex: number;
  }>,
  questionCount: number
) {
  if (questionCount <= 0) return [];

  const availableIndexes = Array.from({ length: questionCount }, (_, index) => index);

  return segments
    .map((segment) => ({
      ...segment,
      transcript: segment.transcript.trim(),
    }))
    .filter((segment) => segment.transcript)
    .slice(0, questionCount)
    .map((segment) => {
      const preferredPosition = availableIndexes.indexOf(segment.matchedQuestionIndex);
      const nextQuestionIndex =
        preferredPosition >= 0
          ? availableIndexes.splice(preferredPosition, 1)[0]
          : availableIndexes.shift() ?? -1;

      return {
        ...segment,
        matchedQuestionIndex: nextQuestionIndex,
      };
    });
}

export default function LiveInterviewPage() {
  const router = useRouter();
  const [checkingProfile, setCheckingProfile] = useState(false);
  const [needsJobProfile, setNeedsJobProfile] = useState(false);

  const previewRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const recordedBytesRef = useRef(0);
  const recordingGuardStoppedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const questionAudioRef = useRef<HTMLAudioElement | null>(null);
  const questionAudioUrlRef = useRef("");
  const ttsAbortControllerRef = useRef<AbortController | null>(null);
  const currentQuestionStartedAtRef = useRef<number | null>(null);
  const cumulativeRecordedSecondsRef = useRef(0);
  const isRecordingRef = useRef(false);
  const qaPairsRef = useRef<QaPair[]>([]);
  const activeQaRef = useRef<{
    questionIndex: number;
    questionText: string;
    followUpIndex: number | null;
  } | null>(null);
  const flowTokenRef = useRef(0);
  const stopResolverRef = useRef<((blob: Blob | null) => void) | null>(null);
  const speechRecognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechTranscriptRef = useRef("");
  const answerAudioRef = useRef<AnswerAudioCapture | null>(null);
  const finishingAnswerRef = useRef(false);
  const followUpAbortRef = useRef<AbortController | null>(null);
  const completedAnswerRef = useRef<{ followUpIndex: number | null; answer?: string } | null>(null);
  const analysisAbortControllerRef = useRef<AbortController | null>(null);
  const ensureCameraReadyRef = useRef<() => Promise<boolean>>(async () => false);
  const closeActiveAnswerSegmentRef = useRef<() => void>(() => undefined);
  const startCurrentQuestionFlowRef = useRef<() => Promise<void>>(async () => undefined);

  const [selectedQuestion, setSelectedQuestion] = useState("");
  const [tab, setTab] = useState<QuestionTab>("basic");
  const [resumes, setResumes] = useState<ResumeMeta[]>([]);
  const [resumeLoading, setResumeLoading] = useState(true);
  const [selectedResumeId, setSelectedResumeId] = useState("");
  const [resumeQuestions, setResumeQuestions] = useState<AvailableQuestion[]>([]);
  const [resumeQuestionLoading, setResumeQuestionLoading] = useState(false);
  const [resumeQuestionError, setResumeQuestionError] = useState("");
  const [selectedQuestions, setSelectedQuestions] = useState<SelectedQuestion[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [isSelectorOpen, setIsSelectorOpen] = useState(false);
  const selectorDialogRef = useAccessibleDialog<HTMLDivElement>(isSelectorOpen, () => setIsSelectorOpen(false));
  const [cameraState, setCameraState] = useState<CameraState>("checking");
  const [permissionError, setPermissionError] = useState("");
  const [interviewStage, setInterviewStage] = useState<InterviewStage>("idle");
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [countdownValue, setCountdownValue] = useState(3);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [analysisProgressMessage, setAnalysisProgressMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [ttsErrorMessage, setTtsErrorMessage] = useState("");
  const [recordingNotice, setRecordingNotice] = useState("");
  const [shouldAutoStart, setShouldAutoStart] = useState(false);
  const [isResettingFlow, setIsResettingFlow] = useState(false);
  const [followUpMode, setFollowUpMode] = useState<FollowUpMode>("basic");
  const [pendingFollowUp, setPendingFollowUp] = useState<FollowUpItem | null>(null);
  const [activeFollowUpQuestion, setActiveFollowUpQuestion] = useState<FollowUpItem | null>(null);
  const [followUpLoading, setFollowUpLoading] = useState(false);
  const [, setQaPairs] = useState<QaPair[]>([]);

  const basicQuestions = useMemo<AvailableQuestion[]>(
    () =>
      PRESET_QUESTIONS.map((question, index) => ({
        id: `basic-${index}`,
        text: question,
        type: "basic",
      })),
    []
  );

  const availableQuestions = tab === "basic" ? basicQuestions : resumeQuestions;
  const currentQuestion = selectedQuestions[currentQuestionIndex] ?? null;
  const hasMoreQuestions = currentQuestionIndex < selectedQuestions.length - 1;
  const hasRecorderSession =
    recorderRef.current !== null && recorderRef.current.state !== "inactive";
  const isFlowLocked =
    interviewStage === "tts" || interviewStage === "countdown" || isSubmitting || followUpLoading || checkingProfile;
  const canOpenSelector =
    !isFlowLocked && !isRecordingRef.current && !hasRecorderSession && !recordedBlob;
  const canAdvanceQuestion =
    (interviewStage === "recording" || (interviewStage === "paused" && Boolean(completedAnswerRef.current))) && hasMoreQuestions && !isSubmitting && !followUpLoading && !pendingFollowUp;
  const canStartInterview =
    selectedQuestions.length > 0 &&
    !isSubmitting &&
    !isSelectorOpen &&
    !recordedBlob &&
    !hasRecorderSession &&
    interviewStage === "idle";
  const canAnalyze =
    selectedQuestions.length > 0 &&
    (Boolean(recordedBlob) || hasRecorderSession) &&
    !isSubmitting &&
    interviewStage !== "tts" &&
    interviewStage !== "countdown";
  const canResetQuestionFlow =
    selectedQuestions.length > 0 &&
    !isSubmitting &&
    !isSelectorOpen &&
    !isResettingFlow && !followUpLoading;
  const liveCoachActive = cameraState === "ready" && interviewStage === "recording";
  const {
    coachState,
    cameraReadiness,
    engineError: liveCoachError,
    getSessionSummary,
    resetSession: resetLiveCoachSession,
  } = useLiveNonverbalCoach(
    previewRef,
    cameraState === "ready",
    liveCoachActive,
    cameraState === "ready" && interviewStage === "idle"
  );

  const stageLabel = useMemo(() => {
    switch (interviewStage) {
      case "camera-required":
        return "카메라 연결 필요";
      case "tts":
        return "질문 음성 재생 중";
      case "countdown":
        return `${countdownValue}초 후 녹화 시작`;
      case "recording":
        return `답변 녹화 중 ${formatTime(recordSeconds)}`;
      case "paused":
        return "다음 질문 대기 중";
      case "completed":
        return "면접 답변 완료";
      default:
        return currentQuestion ? "녹화 시작 대기" : "질문 선택 필요";
    }
  }, [countdownValue, currentQuestion, interviewStage, recordSeconds]);

  const overlayContent = useMemo(() => {
    if (cameraState === "checking") {
      return {
        title: "카메라 연결 확인 중",
        description: "브라우저에서 카메라와 마이크 권한을 허용하면 면접을 이어서 진행할 수 있습니다.",
      };
    }

    if (cameraState === "blocked" || cameraState === "disconnected") {
      return {
        title: "카메라 연결이 필요합니다",
        description: permissionError || CAMERA_REQUIRED_MESSAGE,
      };
    }

    if (interviewStage === "tts") {
      return {
        title: "질문을 듣고 준비해주세요",
        description: "질문 안내가 끝나면 카운트다운 뒤 자동으로 녹화가 시작됩니다.",
      };
    }

    if (interviewStage === "countdown") {
      return {
        title: `${countdownValue}`,
        description: "카운트다운이 끝나면 바로 답변 녹화가 시작됩니다.",
      };
    }

    return null;
  }, [cameraState, countdownValue, interviewStage, permissionError]);

  const selectedQuestionTexts = useMemo(
    () => selectedQuestions.map((item) => item.text.trim()).filter(Boolean),
    [selectedQuestions]
  );

  const showCameraOverlay = overlayContent !== null;

  const syncQaPairs = (updater: (prev: QaPair[]) => QaPair[]) => {
    const next = updater(qaPairsRef.current);
    qaPairsRef.current = next;
    setQaPairs(next);
  };

  const startLiveTranscriptCapture = () => {
    speechTranscriptRef.current = "";
    completedAnswerRef.current = null;
    void answerAudioRef.current?.stop();
    answerAudioRef.current = null;
    if (followUpMode !== "basic" && streamRef.current) {
      try { answerAudioRef.current = captureAnswerAudio(streamRef.current); }
      catch { /* Browser recognition remains available if audio capture is unsupported. */ }
    }
    if (typeof window === "undefined") return;
    const source = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Recognition = source.SpeechRecognition ?? source.webkitSpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = "ko-KR";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      speechTranscriptRef.current = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
    };
    recognition.onerror = () => undefined;
    speechRecognitionRef.current = recognition;
    try { recognition.start(); } catch { speechRecognitionRef.current = null; }
  };

  const stopLiveTranscriptCapture = async () => {
    const recognition = speechRecognitionRef.current;
    speechRecognitionRef.current = null;
    if (recognition) {
      try { recognition.stop(); } catch { /* browser recognition is optional */ }
      await sleep(220);
    }
    return speechTranscriptRef.current.trim();
  };

  const stopQuestionAudio = (resetError = false) => {
    const audio = questionAudioRef.current;
    if (audio) {
      audio.pause();
      audio.src = "";
      questionAudioRef.current = null;
    }

    if (questionAudioUrlRef.current) {
      URL.revokeObjectURL(questionAudioUrlRef.current);
      questionAudioUrlRef.current = "";
    }

    if (resetError) {
      setTtsErrorMessage("");
    }
  };

  const getCurrentQuestionElapsedSeconds = () => {
    if (
      typeof performance === "undefined" ||
      currentQuestionStartedAtRef.current === null
    ) {
      return 0;
    }

    return (performance.now() - currentQuestionStartedAtRef.current) / 1000;
  };

  const getRecordingElapsedSeconds = () =>
    Number(
      (
        cumulativeRecordedSecondsRef.current + getCurrentQuestionElapsedSeconds()
      ).toFixed(1)
    );

  const finalizeCurrentQuestionTiming = () => {
    if (currentQuestionStartedAtRef.current === null) return;
    cumulativeRecordedSecondsRef.current = getRecordingElapsedSeconds();
    currentQuestionStartedAtRef.current = null;
  };

  const closeActiveAnswerSegment = (endTime = getRecordingElapsedSeconds()) => {
    const active = activeQaRef.current;
    if (!active) return;

    if (active.followUpIndex !== null) {
      syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === active.questionIndex ? {
        ...pair,
        followUps: (pair.followUps ?? []).map((item, index) => index === active.followUpIndex
          ? { ...item, answerEndTime: Math.max(item.answerStartTime ?? endTime, endTime) }
          : item),
      } : pair));
      activeQaRef.current = null;
      return;
    }

    syncQaPairs((prev) =>
      prev.map((pair) =>
        pair.questionIndex === active.questionIndex && active.followUpIndex === null
          ? {
              ...pair,
              answerEndTime: Math.max(pair.answerStartTime, endTime),
            }
          : pair
      )
    );

    activeQaRef.current = null;
  };

  const startAnswerSegment = (questionText: string, questionIndex: number, followUpIndex: number | null = null) => {
    const text = questionText.trim();
    if (!text) return;

    const startTime = cumulativeRecordedSecondsRef.current;
    activeQaRef.current = {
      questionIndex,
      questionText: text,
      followUpIndex,
    };

    if (followUpIndex !== null) {
      syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === questionIndex ? {
        ...pair,
        followUps: (pair.followUps ?? []).map((item, index) => index === followUpIndex ? { ...item, answerStartTime: startTime, answerEndTime: startTime } : item),
      } : pair));
      return;
    }
    syncQaPairs((prev) => {
      const existingIndex = prev.findIndex((pair) => pair.questionIndex === questionIndex);
      const nextPair: QaPair = {
        questionIndex,
        questionText: text,
        answerStartTime: startTime,
        answerEndTime: startTime,
        answerText: "",
        followUps: existingIndex >= 0 ? prev[existingIndex].followUps ?? [] : [],
      };

      if (existingIndex === -1) {
        return [...prev, nextPair].sort((a, b) => a.questionIndex - b.questionIndex);
      }

      return prev.map((pair, index) => (index === existingIndex ? nextPair : pair));
    });
  };

  const clearRecordedPreview = () => {
    if (recordedUrl) {
      URL.revokeObjectURL(recordedUrl);
    }

    setRecordedUrl("");
    setRecordedBlob(null);
  };

  const stopRecorderAndResolve = (blob: Blob | null) => {
    const resolver = stopResolverRef.current;
    stopResolverRef.current = null;
    if (resolver) {
      resolver(blob);
    }
  };

  const setIsRecordingState = (next: boolean) => {
    isRecordingRef.current = next;
    if (!next) {
      currentQuestionStartedAtRef.current = null;
    }
  };

  const handleCameraDisconnected = () => {
    flowTokenRef.current += 1;
    ttsAbortControllerRef.current?.abort();
    stopQuestionAudio();
    cleanupTimer(timerRef);
    finalizeCurrentQuestionTiming();
    closeActiveAnswerSegment();
    setIsRecordingState(false);
    setRecordSeconds(0);
    setCameraState("disconnected");
    setPermissionError(CAMERA_REQUIRED_MESSAGE);
    setInterviewStage("camera-required");
    setShouldAutoStart(false);

    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        stopRecorderAndResolve(null);
      }
    }
  };

  const attachStreamToPreview = async (stream: MediaStream) => {
    const preview = previewRef.current;
    if (!preview) return;

    preview.srcObject = stream;
    preview.muted = true;
    await preview.play().catch(() => undefined);
  };

  const ensureCameraReady = async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraState("blocked");
      setPermissionError(CAMERA_REQUIRED_MESSAGE);
      setInterviewStage("camera-required");
      return false;
    }

    const existingStream = streamRef.current;
    const hasLiveVideoTrack = existingStream?.getVideoTracks().some(
      (track) => track.readyState === "live"
    );
    const hasLiveAudioTrack = existingStream?.getAudioTracks().some(
      (track) => track.readyState === "live"
    );

    if (hasLiveVideoTrack && hasLiveAudioTrack) {
      setCameraState("ready");
      setPermissionError("");
      setInterviewStage((current) =>
        current === "camera-required" ? "idle" : current
      );
      return true;
    }

    try {
      setCameraState("checking");
      setPermissionError("");

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 24, max: 30 },
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      stopStream(streamRef.current);
      streamRef.current = stream;

      for (const track of stream.getTracks()) {
        track.onended = () => {
          if (streamRef.current === stream) {
            handleCameraDisconnected();
          }
        };
      }

      await attachStreamToPreview(stream);
      setCameraState("ready");
      setPermissionError("");
      setInterviewStage((current) =>
        current === "camera-required" ? "idle" : current
      );
      return true;
    } catch (error) {
      stopStream(streamRef.current);
      streamRef.current = null;
      setCameraState("blocked");
      setPermissionError(
        error instanceof Error && error.message
          ? `${CAMERA_REQUIRED_MESSAGE} (${error.message})`
          : CAMERA_REQUIRED_MESSAGE
      );
      setInterviewStage("camera-required");
      return false;
    }
  };

  const prepareRecorder = () => {
    const stream = streamRef.current;
    if (!stream) {
      throw new Error("카메라와 마이크가 연결되어 있지 않습니다.");
    }

    const mimeType = getSupportedRecordingMimeType();
    const configuredOptions: MediaRecorderOptions = {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: LIVE_RECORDING_GUARD.videoBitsPerSecond,
      audioBitsPerSecond: LIVE_RECORDING_GUARD.audioBitsPerSecond,
    };
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, configuredOptions);
    } catch {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
        recordedBytesRef.current += event.data.size;

        const guard = getLiveRecordingGuardState({
          recordedBytes: recordedBytesRef.current,
          recordedSeconds: getRecordingElapsedSeconds(),
        });
        if (guard.level === "warning") {
          setRecordingNotice(
            "녹화 용량이 커지고 있습니다. 답변을 마무리하면 안전하게 분석할 수 있습니다."
          );
        } else if (
          guard.level === "stop" &&
          !recordingGuardStoppedRef.current &&
          recorder.state !== "inactive"
        ) {
          recordingGuardStoppedRef.current = true;
          setRecordingNotice(
            guard.reason === "duration"
              ? "최대 녹화시간 3분에 도달해 현재 답변까지 안전하게 저장했습니다."
              : "분석 가능한 파일 용량에 가까워 현재 답변까지 안전하게 저장했습니다."
          );
          recorder.stop();
        }
      }
    };

    recorder.onerror = () => {
      setErrorMessage(
        "녹화 중 오류가 발생해 현재까지의 영상을 정리하고 있습니다. 완료 후 다시 시도해주세요."
      );
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          stopRecorderAndResolve(null);
        }
      }
    };

    recorder.onstop = () => {
      void answerAudioRef.current?.stop();
      cleanupTimer(timerRef);
      finalizeCurrentQuestionTiming();
      closeActiveAnswerSegment();
      setIsRecordingState(false);
      setRecordSeconds(0);

      const nextBlob = new Blob(chunksRef.current, {
        type: recorder.mimeType || DEFAULT_LIVE_RECORDING_MIME_TYPE,
      });

      if (nextBlob.size > 0) {
        const nextUrl = URL.createObjectURL(nextBlob);
        if (recordedUrl) {
          URL.revokeObjectURL(recordedUrl);
        }
        setRecordedBlob(nextBlob);
        setRecordedUrl(nextUrl);
      } else {
        setRecordedBlob(null);
        setRecordedUrl("");
      }

      recorderRef.current = null;
      setInterviewStage("completed");
      stopRecorderAndResolve(nextBlob.size > 0 ? nextBlob : null);
    };

    recorderRef.current = recorder;
    return recorder;
  };

  const beginRecordingForQuestion = async (
    questionText: string,
    questionIndex: number,
    followUpIndex: number | null = null
  ) => {
    const ready = await ensureCameraReady();
    if (!ready) {
      throw new Error(CAMERA_REQUIRED_MESSAGE);
    }

    let recorder = recorderRef.current;

    if (!recorder || recorder.state === "inactive") {
      clearRecordedPreview();
      chunksRef.current = [];
      recordedBytesRef.current = 0;
      recordingGuardStoppedRef.current = false;
      setRecordingNotice("");
      qaPairsRef.current = [];
      setQaPairs([]);
      cumulativeRecordedSecondsRef.current = 0;
      recorder = prepareRecorder();
      recorder.start(250);
    } else if (recorder.state === "paused") {
      recorder.resume();
    }

    currentQuestionStartedAtRef.current = performance.now();
    setRecordSeconds(0);
    startAnswerSegment(questionText, questionIndex, followUpIndex);
    startLiveTranscriptCapture();
    setIsRecordingState(true);
    setInterviewStage("recording");

    cleanupTimer(timerRef);
    timerRef.current = setInterval(() => {
      const questionElapsedSeconds = Math.floor(getCurrentQuestionElapsedSeconds());
      setRecordSeconds(questionElapsedSeconds);

      const guard = getLiveRecordingGuardState({
        recordedBytes: recordedBytesRef.current,
        recordedSeconds: getRecordingElapsedSeconds(),
      });
      if (
        guard.level === "stop" &&
        !recordingGuardStoppedRef.current &&
        recorder?.state !== "inactive"
      ) {
        recordingGuardStoppedRef.current = true;
        setRecordingNotice(
          guard.reason === "duration"
            ? "최대 녹화시간 3분에 도달해 현재 답변까지 안전하게 저장했습니다."
            : "분석 가능한 파일 용량에 가까워 현재 답변까지 안전하게 저장했습니다."
        );
        recorder.stop();
      }
    }, 250);
  };

  const pauseCurrentQuestionRecording = () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;

    closeActiveAnswerSegment();
    finalizeCurrentQuestionTiming();
    cleanupTimer(timerRef);
    setIsRecordingState(false);
    setRecordSeconds(0);
    recorder.pause();
    setInterviewStage("paused");
  };

  const finalizeInterviewRecording = async () => {
    if (recordedBlob) return recordedBlob;

    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      return null;
    }

    if (recorder.state === "recording") {
      closeActiveAnswerSegment();
      finalizeCurrentQuestionTiming();
      cleanupTimer(timerRef);
      setIsRecordingState(false);
      setRecordSeconds(0);
    }

    return new Promise<Blob | null>((resolve) => {
      stopResolverRef.current = resolve;
      recorder.stop();
    });
  };

  const playQuestionTts = async (question: SelectedQuestion, flowId: number) => {
    if (typeof window === "undefined") return false;

    ttsAbortControllerRef.current?.abort();
    stopQuestionAudio(true);
    setTtsErrorMessage("");
    setInterviewStage("tts");

    const controller = new AbortController();
    ttsAbortControllerRef.current = controller;

    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ text: question.text.trim() }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        throw new Error(payload?.detail || payload?.error || "질문 음성을 생성하지 못했습니다.");
      }

      const audioBlob = await response.blob();
      if (controller.signal.aborted || flowTokenRef.current !== flowId) {
        return false;
      }

      const audioUrl = URL.createObjectURL(audioBlob);
      const audio = new Audio(audioUrl);
      questionAudioUrlRef.current = audioUrl;
      questionAudioRef.current = audio;

      const finished = await new Promise<boolean>((resolve) => {
        audio.onended = () => resolve(true);
        audio.onerror = () => resolve(false);
        void audio.play().catch(() => resolve(false));
      });

      if (!finished) {
        throw new Error("질문 음성을 재생하지 못했습니다.");
      }

      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return false;
      }

      setTtsErrorMessage(
        error instanceof Error ? error.message : "질문 음성을 재생하지 못했습니다."
      );
      return false;
    } finally {
      if (ttsAbortControllerRef.current === controller) {
        ttsAbortControllerRef.current = null;
      }
      stopQuestionAudio();
    }
  };

  const runCountdown = async (flowId: number) => {
    setInterviewStage("countdown");

    for (let value = 3; value >= 1; value -= 1) {
      setCountdownValue(value);
      await sleep(1000);

      if (flowTokenRef.current !== flowId) {
        return false;
      }
    }

    return true;
  };

  const startCurrentQuestionFlow = async () => {
    const question = currentQuestion;
    if (!question) return;

    const flowId = ++flowTokenRef.current;
    setSelectedQuestion(question.text);
    setShouldAutoStart(false);
    setErrorMessage("");
    setTtsErrorMessage("");

    if (typeof MediaRecorder === "undefined") {
      setErrorMessage(
        "이 브라우저는 영상 녹화를 지원하지 않습니다. 최신 Chrome 또는 Edge에서 다시 시도해주세요."
      );
      setInterviewStage("idle");
      return;
    }

    const ready = await ensureCameraReady();
    if (!ready || flowTokenRef.current !== flowId) {
      return;
    }

    const ttsDone = await playQuestionTts(question, flowId);
    if (!ttsDone || flowTokenRef.current !== flowId) {
      setInterviewStage("idle");
      return;
    }

    const countdownDone = await runCountdown(flowId);
    if (!countdownDone || flowTokenRef.current !== flowId) {
      return;
    }

    try {
      await beginRecordingForQuestion(question.text, currentQuestionIndex);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "녹화를 시작하지 못했습니다."
      );
      setInterviewStage("camera-required");
    }
  };

  ensureCameraReadyRef.current = ensureCameraReady;
  closeActiveAnswerSegmentRef.current = () => closeActiveAnswerSegment();
  startCurrentQuestionFlowRef.current = startCurrentQuestionFlow;

  useEffect(() => {
    const raw = sessionStorage.getItem(LIVE_QUESTION_STORAGE_KEY);
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw) as { selectedQuestions?: SelectedQuestion[] };
      const restored = Array.isArray(parsed.selectedQuestions)
        ? parsed.selectedQuestions.filter(
            (item): item is SelectedQuestion =>
              Boolean(
                item &&
                  typeof item.id === "string" &&
                  typeof item.text === "string" &&
                  item.text.trim()
              )
          )
        : [];

      if (restored.length > 0) {
        setSelectedQuestions(restored.slice(0, 3));
        setSelectedQuestion(restored[0].text.trim());
        setCurrentQuestionIndex(0);
        setShouldAutoStart(false);
      }
    } catch {
      // no-op
    }
  }, []);

  useEffect(() => {
    void ensureCameraReadyRef.current();

    return () => {
      flowTokenRef.current += 1;
      cleanupTimer(timerRef);
      ttsAbortControllerRef.current?.abort();
      analysisAbortControllerRef.current?.abort();
      followUpAbortRef.current?.abort();
      void answerAudioRef.current?.stop();
      speechRecognitionRef.current?.stop();
      stopQuestionAudio();
      stopStream(streamRef.current);
      streamRef.current = null;
      setIsRecordingState(false);
      closeActiveAnswerSegmentRef.current();
    };
  }, []);

  useEffect(() => {
    const shouldProtectRecording =
      isSubmitting ||
      interviewStage === "recording" ||
      interviewStage === "paused" ||
      Boolean(recordedBlob);
    if (!shouldProtectRecording) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [interviewStage, isSubmitting, recordedBlob]);

  useEffect(() => {
    const loadResumes = async () => {
      try {
        const res = await fetch("/api/users/resume", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; resumes?: ResumeMeta[] }
          | null;

        if (!res.ok || !data?.ok || !Array.isArray(data.resumes)) {
          setResumes([]);
          return;
        }

        const nextResumes = data.resumes;
        setResumes(nextResumes);
        if (nextResumes.length > 0) {
          setSelectedResumeId((prev) => {
            if (prev && nextResumes.some((resume) => resume.id === prev)) return prev;
            return nextResumes[0].id;
          });
        }
      } catch {
        setResumes([]);
      } finally {
        setResumeLoading(false);
      }
    };

    void loadResumes();
  }, []);

  useEffect(() => {
    if (tab !== "resume" || !selectedResumeId) {
      setResumeQuestions([]);
      setResumeQuestionError("");
      return;
    }

    const loadResumeQuestions = async () => {
      try {
        setResumeQuestionLoading(true);
        setResumeQuestionError("");

        const res = await fetch(
          `/api/users/resume/questions?resumeId=${encodeURIComponent(selectedResumeId)}`,
          {
            cache: "no-store",
          }
        );
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; error?: string; data?: StoredQuestionData | null }
          | null;

        if (!res.ok || !data?.ok) {
          throw new Error(data?.error ?? "이력서 질문을 불러오지 못했습니다.");
        }

        const nextQuestions = flattenResumeQuestions(data?.data);
        setResumeQuestions(nextQuestions);
        if (nextQuestions.length === 0) {
          setResumeQuestionError("이 이력서에 대해 생성된 질문이 없습니다.");
        }
      } catch (error) {
        setResumeQuestions([]);
        setResumeQuestionError(
          error instanceof Error ? error.message : "이력서 질문을 불러오지 못했습니다."
        );
      } finally {
        setResumeQuestionLoading(false);
      }
    };

    void loadResumeQuestions();
  }, [selectedResumeId, tab]);

  useEffect(() => {
    sessionStorage.setItem(
      LIVE_QUESTION_STORAGE_KEY,
      JSON.stringify({
        selectedQuestions: selectedQuestions.slice(0, 3),
      })
    );
  }, [selectedQuestions]);

  useEffect(() => {
    if (selectedQuestions.length === 0) {
      setSelectedQuestion("");
      setCurrentQuestionIndex(0);
      setShouldAutoStart(false);
      setInterviewStage(cameraState === "ready" ? "idle" : "camera-required");
      return;
    }

    if (currentQuestionIndex >= selectedQuestions.length) {
      setCurrentQuestionIndex(0);
      return;
    }

    setSelectedQuestion(selectedQuestions[currentQuestionIndex].text.trim());
  }, [cameraState, currentQuestionIndex, selectedQuestions]);

  useEffect(() => {
    if (!shouldAutoStart) return;
    if (!currentQuestion) return;
    if (isSelectorOpen || isSubmitting) return;
    if (
      interviewStage === "tts" ||
      interviewStage === "countdown" ||
      interviewStage === "recording"
    ) {
      return;
    }

    void startCurrentQuestionFlowRef.current();
  }, [currentQuestion, interviewStage, isSelectorOpen, isSubmitting, shouldAutoStart]);

  const addQuestion = (question: AvailableQuestion) => {
    setSelectedQuestions((prev) => {
      if (prev.some((item) => item.text === question.text)) return prev;
      if (prev.length >= 3) return prev;

      return [
        ...prev,
        {
          id: `${question.id}-${Date.now()}`,
          text: question.text,
          type: question.type,
        },
      ];
    });
  };

  const removeQuestion = (id: string) => {
    setSelectedQuestions((prev) => prev.filter((item) => item.id !== id));
  };

  const resetInterviewState = () => {
    void answerAudioRef.current?.stop();
    answerAudioRef.current = null;
    completedAnswerRef.current = null;
    speechRecognitionRef.current?.stop();
    speechRecognitionRef.current = null;
    flowTokenRef.current += 1;
    cleanupTimer(timerRef);
    ttsAbortControllerRef.current?.abort();
    stopQuestionAudio(true);
    closeActiveAnswerSegment();
    qaPairsRef.current = [];
    activeQaRef.current = null;
    setQaPairs([]);
    setIsRecordingState(false);
    setRecordSeconds(0);
    setCountdownValue(3);
    setErrorMessage("");
    setTtsErrorMessage("");
    setPendingFollowUp(null);
    setActiveFollowUpQuestion(null);
    setAnalysisProgressMessage("");
    currentQuestionStartedAtRef.current = null;
    cumulativeRecordedSecondsRef.current = 0;
    chunksRef.current = [];
    recordedBytesRef.current = 0;
    recordingGuardStoppedRef.current = false;
    setRecordingNotice("");
    recorderRef.current = null;
    clearRecordedPreview();
    setInterviewStage(cameraState === "ready" ? "idle" : "camera-required");
  };

  const applySelectedQuestions = () => {
    resetInterviewState();
    setCurrentQuestionIndex(0);
    setSelectedQuestion(selectedQuestions[0]?.text.trim() ?? "");
    setIsSelectorOpen(false);
    setShouldAutoStart(false);
  };

  const handleStartInterview = async () => {
    if (!canStartInterview || checkingProfile) return;
    setCheckingProfile(true);
    setErrorMessage("");
    try {
      const ready = await checkLiveInterviewProfile();
      setNeedsJobProfile(!ready);
      if (!ready) return;
      resetLiveCoachSession();
      setShouldAutoStart(true);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "직무 설정 확인에 실패했습니다.");
    } finally {
      setCheckingProfile(false);
    }
  };

  const stopAndResetQuestionFlow = async () => {
    if (!canResetQuestionFlow) return false;

    setIsResettingFlow(true);
    setShouldAutoStart(false);
    flowTokenRef.current += 1;
    ttsAbortControllerRef.current?.abort();
    stopQuestionAudio(true);

    try {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        await finalizeInterviewRecording();
      }
      resetInterviewState();
      return true;
    } finally {
      setIsResettingFlow(false);
    }
  };

  const handleReselectQuestions = async () => {
    if (!canResetQuestionFlow) return;
    const reset = await stopAndResetQuestionFlow();
    if (!reset) return;
    setCurrentQuestionIndex(0);
    setSelectedQuestion(selectedQuestions[0]?.text.trim() ?? "");
    setIsSelectorOpen(true);
  };

  const handleRestartQuestions = async () => {
    if (!canResetQuestionFlow) return;
    const reset = await stopAndResetQuestionFlow();
    if (!reset) return;
    resetLiveCoachSession();
    setCurrentQuestionIndex(0);
    setSelectedQuestion(selectedQuestions[0]?.text.trim() ?? "");
    setShouldAutoStart(false);
  };

  const handleReconnectCamera = async () => {
    setErrorMessage("");
    const ready = await ensureCameraReady();
    if (ready && currentQuestion) {
      setShouldAutoStart(false);
    }
  };

  const advanceToNextQuestion = () => {
    if (!hasMoreQuestions) return;
    const nextIndex = currentQuestionIndex + 1;
    setCurrentQuestionIndex(nextIndex);
    setSelectedQuestion(selectedQuestions[nextIndex]?.text.trim() ?? "");
    setInterviewStage("idle");
    setCountdownValue(3);
    setRecordSeconds(0);
    setShouldAutoStart(true);
  };

  const requestFollowUp = async (answer: string, count: number) => {
    if (!currentQuestion || followUpMode === "basic") return { answer, followUp: null };
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 85_000);
    followUpAbortRef.current = controller;
    try {
      const pair = qaPairsRef.current.find((item) => item.questionIndex === currentQuestionIndex);
      const followUps = pair?.followUps ?? [];
      const activeIndex = completedAnswerRef.current?.followUpIndex ?? null;
      const currentPrompt = activeIndex !== null ? followUps[activeIndex]?.question : currentQuestion.text;
      const history = followUps.slice(0, activeIndex ?? 0).filter((item) => !item.skipped)
        .map((item) => ({ question: item.question, answer: item.answer }));
      const audio = await answerAudioRef.current?.stop();
      const form = new FormData();
      form.set("question", currentQuestion.text);
      form.set("currentQuestion", currentPrompt ?? currentQuestion.text);
      form.set("originalAnswer", activeIndex === null ? answer : pair?.answerText ?? "");
      form.set("history", JSON.stringify(history));
      form.set("answer", answer);
      form.set("mode", followUpMode);
      form.set("count", String(count));
      form.set("usedQuestions", JSON.stringify(followUps.map((item) => item.question)));
      if (audio) form.set("file", audio, audio.type.includes("mp4") ? "answer.mp4" : "answer.webm");
      const response = await fetch("/api/interview/follow-up", {
        method: "POST", body: form, signal: controller.signal,
      });
      const payload = await response.json().catch(() => null) as { ok?: boolean; error?: string; answer?: string; data?: { shouldAskFollowUp?: boolean; question?: string | null; reason?: FollowUpReason } } | null;
      if (!response.ok || !payload?.ok || !payload.data) throw new Error(payload?.error || "꼬리질문 생성에 실패했습니다. 답변 완료 버튼을 눌러 다시 시도해주세요.");
      const followUp: FollowUpItem | null = payload.data.shouldAskFollowUp && payload.data.question
        ? { question: payload.data.question, reason: payload.data.reason ?? "none", answer: "", skipped: false, answerStartTime: null, answerEndTime: null, evaluation: null }
        : null;
      return { answer: payload.answer ?? answer, followUp };
    } finally {
      window.clearTimeout(timeout);
      if (followUpAbortRef.current === controller) followUpAbortRef.current = null;
    }
  };

  const saveBaseTranscript = (answer: string) => {
    if (!answer) return;
    syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === currentQuestionIndex ? { ...pair, answerText: answer } : pair));
  };

  const finishCurrentAnswer = async () => {
    if (finishingAnswerRef.current || pendingFollowUp) return;
    if (interviewStage === "completed") { void handleAnalyzeRecording(); return; }
    if (interviewStage !== "recording" && !completedAnswerRef.current) return;
    finishingAnswerRef.current = true;
    setFollowUpLoading(true);
    setErrorMessage("");
    const flowId = flowTokenRef.current;
    try {
      if (!completedAnswerRef.current) {
        completedAnswerRef.current = { followUpIndex: activeQaRef.current?.followUpIndex ?? null };
        pauseCurrentQuestionRecording();
        void answerAudioRef.current?.stop();
        completedAnswerRef.current.answer = await stopLiveTranscriptCapture();
      }
      const completed = completedAnswerRef.current;
      const count = qaPairsRef.current.find((pair) => pair.questionIndex === currentQuestionIndex)?.followUps?.length ?? 0;
      const { answer, followUp } = await requestFollowUp(completed.answer ?? "", count);
      if (flowId !== flowTokenRef.current) return;
      if (completed.followUpIndex === null) {
        saveBaseTranscript(answer);
      } else {
        syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === currentQuestionIndex ? {
          ...pair,
          followUps: (pair.followUps ?? []).map((item, index) => index === completed.followUpIndex ? {
            ...item, answer, evaluation: evaluateFollowUpAnswer({ originalAnswer: pair.answerText, followUpQuestion: item.question, answer }),
          } : item),
        } : pair));
      }
      completedAnswerRef.current = null;
      setActiveFollowUpQuestion(null);
      if (followUp) { setPendingFollowUp(followUp); return; }
      if (hasMoreQuestions) advanceToNextQuestion(); else void handleAnalyzeRecording();
    } catch (error) {
      setErrorMessage(error instanceof Error && error.name !== "AbortError" ? error.message : "답변 확인 시간이 초과되었습니다. 답변 완료 버튼으로 다시 시도해주세요.");
    } finally {
      finishingAnswerRef.current = false;
      setFollowUpLoading(false);
    }
  };

  const handleSkipFollowUp = () => {
    if (!pendingFollowUp) return;
    const skipped = { ...pendingFollowUp, skipped: true };
    syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === currentQuestionIndex
      ? { ...pair, followUps: [...(pair.followUps ?? []), skipped] } : pair));
    setPendingFollowUp(null);
    setActiveFollowUpQuestion(null);
    if (hasMoreQuestions) advanceToNextQuestion(); else void handleAnalyzeRecording();
  };

  const handleAcceptFollowUp = async () => {
    if (!pendingFollowUp || !currentQuestion || finishingAnswerRef.current) return;
    finishingAnswerRef.current = true;
    setFollowUpLoading(true);
    const item = pendingFollowUp;
    const followUpIndex = qaPairsRef.current.find((pair) => pair.questionIndex === currentQuestionIndex)?.followUps?.length ?? 0;
    setActiveFollowUpQuestion(item);
    const flowId = ++flowTokenRef.current;
    const prompt = { id: `follow-up-${followUpIndex}`, text: item.question, type: "follow-up" };
    try {
      if (!(await playQuestionTts(prompt, flowId)) || !(await runCountdown(flowId))) {
        setActiveFollowUpQuestion(null);
        setInterviewStage("paused");
        return;
      }
      syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === currentQuestionIndex
        ? { ...pair, followUps: [...(pair.followUps ?? []), item] } : pair));
      try {
        await beginRecordingForQuestion(item.question, currentQuestionIndex, followUpIndex);
      } catch (error) {
        syncQaPairs((prev) => prev.map((pair) => pair.questionIndex === currentQuestionIndex
          ? { ...pair, followUps: (pair.followUps ?? []).slice(0, followUpIndex) } : pair));
        throw error;
      }
      setPendingFollowUp(null);
    } catch (error) {
      setActiveFollowUpQuestion(null);
      setInterviewStage("paused");
      setErrorMessage(error instanceof Error ? error.message : "추가 질문을 시작하지 못했습니다. 다시 시도해주세요.");
    } finally {
      finishingAnswerRef.current = false;
      setFollowUpLoading(false);
    }
  };

  const handleAnalyzeRecording = async () => {
    if (!canAnalyze) return;

    setIsSubmitting(true);
    setErrorMessage("");
    setAnalysisProgressMessage("녹화 파일을 준비하고 있습니다.");

    analysisAbortControllerRef.current?.abort();
    const controller = new AbortController();
    analysisAbortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => {
      controller.abort(new DOMException("Analysis request timed out", "TimeoutError"));
    }, DEFAULT_LIVE_ANALYSIS_TIMEOUT_MS);

    try {
      const finalizedBlob = await finalizeInterviewRecording();
      if (!finalizedBlob) {
        throw new Error("분석을 시작하기 전에 최소 한 개 이상의 답변을 녹화해주세요.");
      }

      const mediaFile = new File([finalizedBlob], `live-interview-${Date.now()}.webm`, {
        type: finalizedBlob.type || DEFAULT_LIVE_RECORDING_MIME_TYPE,
      });

      if (mediaFile.size <= 0) {
        throw new Error("비어 있는 녹화 파일은 분석할 수 없습니다.");
      }

      if (mediaFile.size > DEFAULT_STT_MAX_FILE_SIZE_BYTES) {
        throw new Error(
          `녹화 파일은 ${(
            DEFAULT_STT_MAX_FILE_SIZE_BYTES /
            (1024 * 1024)
          ).toFixed(0)}MB 이하만 분석할 수 있습니다.`
        );
      }

      const questionForAnalysis =
        selectedQuestionTexts.length > 0
          ? selectedQuestionTexts.join(" / ")
          : selectedQuestion.trim();

      const sttRes = await uploadInterviewMediaForStt(
        mediaFile,
        {
          question: questionForAnalysis,
          qaPairs: qaPairsRef.current,
          interviewMode: "LIVE",
          followUpMode,
        },
        (progress) => {
          if (progress.phase === "upload" && typeof progress.percentage === "number") {
            setAnalysisProgressMessage(
              `녹화 파일 업로드 중 ${Math.round(progress.percentage)}%`
            );
            return;
          }
          setAnalysisProgressMessage(
            progress.mode === "server"
              ? "업로드·음성 변환 중..."
              : "음성 변환 중..."
          );
        },
        controller.signal
      );
      setAnalysisProgressMessage("분석 결과를 정리하고 있습니다.");
      const sttData = (await sttRes.json()) as SttResponse;

      if (!sttRes.ok || !sttData.ok || !sttData.data?.transcript?.originalText) {
        throw new Error(sttData.detail || sttData.error || "음성 변환에 실패했습니다.");
      }

      const transcriptText = sttData.data.transcript.editedText?.trim()
        ? sttData.data.transcript.editedText
        : sttData.data.transcript.originalText;
      const hydratedQaPairs =
        Array.isArray(sttData.data.qaPairs) && sttData.data.qaPairs.length > 0
          ? sttData.data.qaPairs
          : qaPairsRef.current;
      const answerSegments = normalizeSegmentsToSingleQuestion(
        hydratedQaPairs.map((pair, index) => ({
          id: `live-seg-${index + 1}`,
          transcript: pair.answerText?.trim() || "",
          matchedQuestionIndex: Number.isFinite(pair.questionIndex) ? pair.questionIndex : index,
        })),
        selectedQuestionTexts.length
      );

      const payload = JSON.stringify({
        fileName: mediaFile.name,
        recordId: sttData.data.recordId ?? null,
        fileUrl: sttData.data.fileUrl ?? "",
        question: questionForAnalysis,
        questions: selectedQuestionTexts,
        qaPairs: hydratedQaPairs,
        answerSegments,
        transcript: transcriptText,
        mock: !!sttData.mock,
        createdAt: Date.now(),
        hasAudio: true,
        nonverbalEntry: "new_upload",
        nonverbalStatus: "not_started",
        liveCoachSummary: getSessionSummary(),
      });

      const storedPayload = persistLatestSttPayload(payload);
      if (!sttData.data.recordId && !storedPayload) {
        throw new Error("분석 결과를 브라우저에 임시 저장하지 못했습니다.");
      }

      cacheAudioBestEffort(finalizedBlob, sttData.data.recordId ?? null);

      router.push(
        sttData.data.recordId
          ? `/record/upload/step3?recordId=${encodeURIComponent(sttData.data.recordId)}`
          : "/record/upload/step3"
      );
    } catch (error) {
      setErrorMessage(
        controller.signal.aborted || isAbortLikeError(error)
          ? "분석 요청 시간이 초과되었습니다. 네트워크를 확인한 뒤 다시 시도해주세요."
          : error instanceof Error
            ? error.message
            : "분석 요청을 완료하지 못했습니다."
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (analysisAbortControllerRef.current === controller) {
        analysisAbortControllerRef.current = null;
      }
      setAnalysisProgressMessage("");
      setIsSubmitting(false);
    }
  };

  return (
    <DashboardLayout active="live">
        <PageHeader eyebrow="Live Interview" title="실시간 면접 연습" description="카메라 확인 후 질문 안내, 카운트다운, 답변 녹화가 자동으로 이어집니다." containerClassName="aligned-title-header page-container page-container--live" rightContent={<button
            type="button"
            onClick={() => setIsSelectorOpen(true)}
            disabled={!canOpenSelector}
            className="inline-flex h-11 w-full items-center justify-center rounded-[9px] bg-action-primary px-4 text-[13px] font-bold text-action-text transition disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto enabled:hover:bg-action-hover"
          >
            질문 선택
          </button>} />
      <div className={`page-container page-container--live ${styles.workspace}`}>

        <div className="live-workspace grid gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1.08fr)_minmax(280px,0.52fr)] xl:items-start">
          <div className="space-y-4 sm:space-y-5">
            <section className={styles.panel}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className={styles.eyebrow}>
                    현재 질문
                  </p>
                  <div className="mt-3 flex items-center gap-2 text-[12px] font-semibold text-[#5F7267]">
                    <span className="rounded-full border border-[#DCE9E2] bg-[#F7FBF8] px-3 py-1">
                      {selectedQuestions.length > 0
                        ? `Q${currentQuestionIndex + 1} / ${selectedQuestions.length}`
                        : "질문 선택 필요"}
                    </span>
                    {selectedQuestions.length > 0 && (
                      <span className="rounded-full border border-[#DCE9E2] bg-[#F7FBF8] px-3 py-1">
                        {stageLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex w-full flex-wrap items-center justify-between gap-2 self-start sm:w-auto sm:justify-end">
                  <button
                    type="button"
                    onClick={handleReselectQuestions}
                    disabled={!canResetQuestionFlow}
                    className={styles.secondary}
                  >
                    질문 다시 선택
                  </button>
                  <div className={styles.timer} data-active={interviewStage === "recording"}>
                    <span className={styles.timerDot} />
                    답변 시간 {formatTime(recordSeconds)}
                  </div>
                </div>
              </div>

              <div className="mt-4">
                {activeFollowUpQuestion || currentQuestion ? (
                  <div className="rounded-[16px] border border-[#E2EAE6] bg-[#F7FAF8] px-4 py-4 sm:rounded-[20px] sm:px-5 sm:py-5">
                    {activeFollowUpQuestion ? <p className="mb-2 text-[12px] font-bold text-[#176B4D]">추가 질문 · {followUpReasonLabel(activeFollowUpQuestion.reason)}</p> : null}
                    <p className="text-[18px] font-extrabold leading-8 tracking-[-0.035em] text-[#17211D] sm:text-[22px] sm:leading-9">
                       {activeFollowUpQuestion?.question || currentQuestion?.text}
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsSelectorOpen(true)}
                    disabled={!canOpenSelector}
                    className="group flex w-full items-center gap-3 rounded-[16px] border border-transparent bg-[#F8FAF9] px-4 py-3.5 text-left transition hover:border-[#CFE3D7] hover:bg-[#F3FAF6] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#00A870] shadow-[0_2px_8px_rgba(15,23,42,0.05)]">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path d="M12 5V19M5 12H19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      </svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold text-[#3E4C45]">
                        질문 선택하기
                      </p>
                      <p className="mt-0.5 text-[12px] leading-5 text-[#87928C]">
                        연습할 질문을 최대 3개까지 골라보세요.
                      </p>
                    </div>
                    <svg
                      className="shrink-0 text-[#8A9690] transition group-hover:translate-x-0.5 group-hover:text-[#00A870]"
                      width="17"
                      height="17"
                      viewBox="0 0 24 24"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path d="M9 6L15 12L9 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                )}
              </div>
              {pendingFollowUp ? (
                <div className="mt-4 rounded-[16px] border border-[#BFE4D2] bg-[#F3FBF7] p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[#BFE4D2] bg-white px-2.5 py-1 text-[11px] font-bold text-[#176B4D]">추가 질문</span>
                    <span className="text-[12px] font-medium text-[#5F7267]">추가 확인 · {followUpReasonLabel(pendingFollowUp.reason)}</span>
                  </div>
                  <p className="mt-3 text-[16px] font-bold leading-7 text-[#17211D]">{pendingFollowUp.question}</p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void handleAcceptFollowUp()} disabled={followUpLoading} className="rounded-[12px] bg-action-primary px-4 py-2.5 text-[13px] font-bold text-action-text disabled:opacity-50 enabled:hover:bg-action-hover">추가 질문 받기</button>
                    <button type="button" onClick={handleSkipFollowUp} disabled={followUpLoading} className="rounded-[12px] border border-action-secondary bg-action-secondary px-4 py-2.5 text-[13px] font-bold text-action-primary disabled:opacity-50 enabled:hover:bg-action-secondary/80">다음 질문으로</button>
                  </div>
                </div>
              ) : null}
            </section>

            <section aria-label="카메라 미리보기 및 면접 제어" className={styles.panel}>
              <div className="relative overflow-hidden rounded-[18px] border border-[#D8E5DE] bg-[#0E1512] sm:rounded-[24px]">
                <video
                  ref={previewRef}
                  playsInline
                  autoPlay
                  muted
                  className={[
                    "aspect-video w-full object-cover transition duration-300",
                    "-scale-x-100",
                    showCameraOverlay ? "scale-[1.015] blur-[14px] opacity-55" : "",
                  ].join(" ")}
                />

                <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(242,252,246,0.12),rgba(8,16,12,0.72))]" />

                {cameraState === "ready" ? (
                  <LiveCoachOverlay state={coachState} error={liveCoachError} />
                ) : null}

                <div className="absolute left-2 top-2 rounded-full border border-white/20 bg-white/18 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur sm:left-4 sm:top-4 sm:px-3 sm:py-1.5 sm:text-[12px]">
                  {cameraState === "ready" ? "카메라 연결 완료" : "카메라 확인 중"}
                </div>

                <div className="absolute right-2 top-2 rounded-full border border-white/20 bg-white/18 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur sm:right-4 sm:top-4 sm:px-3 sm:py-1.5 sm:text-[12px]">
                  {interviewStage === "recording"
                    ? "녹화 중"
                    : interviewStage === "tts"
                      ? "질문 안내"
                      : interviewStage === "countdown"
                        ? "카운트다운"
                        : "준비 완료"}
                </div>

                {showCameraOverlay ? (
                  <div className="absolute inset-0 flex items-center justify-center px-4 text-center sm:px-6">
                    <div className="max-w-[440px] rounded-[18px] border border-white/20 bg-[#0f1f17]/60 px-4 py-4 backdrop-blur-xl sm:rounded-[24px] sm:px-6 sm:py-6">
                      <p className="text-[23px] font-extrabold tracking-[-0.04em] text-white sm:text-[32px]">
                        {overlayContent.title}
                      </p>
                      <p className="mt-2 text-[12px] leading-5 text-white/72 sm:mt-3 sm:text-[14px] sm:leading-7">
                        {overlayContent.description}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>

              {cameraState === "ready" && interviewStage === "idle" ? (
                <div
                  className={[
                    "mx-1 mt-3 flex items-start gap-3 rounded-[14px] border px-3.5 py-3 sm:mx-0 sm:mt-4 sm:px-4",
                    liveCoachError
                      ? "border-[#F1C7C7] bg-[#FFF7F7] text-[#8D3636]"
                      : cameraReadiness.status === "ready"
                        ? "border-[#CBE7D9] bg-[#F3FBF7] text-[#416053]"
                        : cameraReadiness.status === "adjust"
                          ? "border-[#F0D9A8] bg-[#FFF9ED] text-[#765C25]"
                          : "border-[#D8E8E0] bg-[#F6FAF8] text-[#53645B]",
                  ].join(" ")}
                  aria-live="polite"
                >
                  <span
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-[12px] font-extrabold text-current shadow-[0_2px_8px_rgba(15,23,42,0.06)]"
                    aria-hidden="true"
                  >
                    {liveCoachError
                      ? "!"
                      : cameraReadiness.status === "ready"
                        ? "✓"
                        : "i"}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-extrabold sm:text-[12px]">
                      {liveCoachError
                        ? "카메라 분석 준비 실패"
                        : cameraReadiness.status === "ready"
                          ? "분석 준비 완료"
                          : cameraReadiness.status === "adjust"
                            ? "카메라 화면을 조정해주세요"
                            : "카메라 화면 확인 중"}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-5 sm:text-[12px] sm:leading-6">
                      {liveCoachError || cameraReadiness.message}
                    </p>
                    <p className="mt-1 text-[10px] leading-5 opacity-80 sm:text-[11px]">
                      정확한 분석을 위해 모자와 마스크를 벗어주세요. 면접이 시작되면 이 안내는 사라집니다.
                    </p>
                  </div>
                </div>
              ) : null}

              <div className="mt-3 flex flex-col gap-3 px-1 pb-1 sm:mt-4 sm:flex-row sm:items-center sm:justify-between sm:px-0 sm:pb-0">
                <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:flex sm:flex-wrap">
                  <div className="min-w-0 rounded-[12px] border border-[#DCE9E2] bg-[#F7FBF8] px-3 py-2.5 text-[12px] text-[#5B6B63] sm:rounded-[16px] sm:px-4 sm:py-3 sm:text-[14px]">
                    상태:
                    <span className="ml-2 font-semibold text-[#13231A]">{stageLabel}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleReconnectCamera}
                    disabled={isFlowLocked}
                    className={styles.secondary}
                  >
                    카메라 다시 연결
                  </button>
                </div>
                <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
                  <button
                    type="button"
                    onClick={handleStartInterview}
                    disabled={!canStartInterview || checkingProfile}
                    className="col-span-2 rounded-[14px] bg-action-primary px-4 py-3 text-[13px] font-bold text-action-text transition disabled:cursor-not-allowed disabled:opacity-45 sm:col-auto enabled:hover:bg-action-hover"
                  >
                    {checkingProfile ? "직무 설정 확인 중..." : "녹화 시작하기"}
                  </button>
                  <button
                    type="button"
                    onClick={handleRestartQuestions}
                    disabled={!canResetQuestionFlow}
                    className={styles.secondary}
                  >
                    처음부터
                  </button>
                  {hasMoreQuestions && interviewStage !== "completed" ? (
                    <button
                      type="button"
                      onClick={() => void finishCurrentAnswer()}
                      disabled={!canAdvanceQuestion}
                      className={styles.secondary}
                    >
                      {followUpLoading ? "답변 확인 · 꼬리질문 준비 중..." : "답변 완료"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void finishCurrentAnswer()}
                      disabled={!canAnalyze || followUpLoading || Boolean(pendingFollowUp)}
                      className="rounded-[14px] bg-action-primary px-3 py-3 text-[12px] font-bold text-action-text transition disabled:cursor-not-allowed disabled:opacity-45 sm:px-4 sm:text-[13px] enabled:hover:bg-action-hover"
                    >
                      {isSubmitting ? analysisProgressMessage || "분석 준비 중..." : followUpLoading ? "답변 확인 · 꼬리질문 준비 중..." : followUpMode !== "basic" && interviewStage !== "completed" ? "답변 완료 · 꼬리질문 확인" : "면접 종료 후 분석"}
                    </button>
                  )}
                </div>
              </div>

              {canStartInterview ? (
                <p className="mt-4 rounded-[16px] border border-[#DCE9E2] bg-[#F7FBF8] px-4 py-3 text-[13px] leading-6 text-[#5B6B63]">
                  녹화 시작하기 → 질문 안내 → 3초 카운트다운 → 자동 녹화. 전체 답변은 최대 3분까지 녹화됩니다.
                </p>
              ) : null}

              {needsJobProfile && (
                <div role="status" className="mt-4 rounded-[16px] border border-[#BFE4D2] bg-[#EFFFF6] p-4 text-sm leading-6 text-[#176B4D]">
                  <p>실시간 면접을 시작하려면 지원 직군과 경력/레벨을 저장해 주세요. 현재 고민은 선택 사항입니다.</p>
                  <Link href="/profile-setup?next=/record/live" className="mt-2 inline-block font-bold underline">직무 설정하기</Link>
                </div>
              )}

              {permissionError ? (
                <p className="mt-4 rounded-[16px] border border-[#F5C2C7] bg-[#FFF5F5] px-4 py-3 text-[13px] leading-6 text-[#B42318]">
                  {permissionError}
                </p>
              ) : null}
              {ttsErrorMessage ? (
                <p className="mt-3 rounded-[16px] border border-[#F6D89B] bg-[#FFF9EC] px-4 py-3 text-[13px] leading-6 text-[#9A6700]">
                  {ttsErrorMessage}
                </p>
              ) : null}
              {recordingNotice ? (
                <p className="mt-3 rounded-[16px] border border-[#F0D9A8] bg-[#FFF9ED] px-4 py-3 text-[13px] leading-6 text-[#765C25]">
                  {recordingNotice}
                </p>
              ) : null}
              {errorMessage ? (
                <p className="mt-3 rounded-[16px] border border-[#F5C2C7] bg-[#FFF5F5] px-4 py-3 text-[13px] leading-6 text-[#B42318]">
                  {errorMessage}
                </p>
              ) : null}
            </section>

            {recordedUrl ? (
              <section className={styles.panel}>
                <div>
                  <p className={styles.eyebrow}>
                    미리보기
                  </p>
                  <p className="mt-2 text-[14px] text-[#5B6B63]">
                    분석으로 이동하기 전에 최종 녹화본을 확인할 수 있습니다.
                  </p>
                </div>
                <video
                  src={recordedUrl}
                  controls
                  playsInline
                  className="mt-4 aspect-video w-full rounded-[20px] border border-[#D8E5DE] bg-black object-cover"
                />
              </section>
            ) : null}
          </div>

          <aside className="space-y-4 sm:space-y-5 xl:sticky xl:top-6">
            <section className={styles.panel}>
              <p className={styles.eyebrow}>면접 방식</p>
              <p className={styles.note}>면접 시작 전에 방식을 선택하세요.</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {FOLLOW_UP_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={followUpMode === mode}
                    disabled={hasRecorderSession || isFlowLocked || Boolean(recordedBlob)}
                    onClick={() => setFollowUpMode(mode)}
                    className={styles.modeChoice}
                  >
                    <span className={styles.modeTitle}>
                      <span>{followUpModeLabel(mode).split(" · ")[0]}</span>
                      <span aria-hidden="true" className={styles.choiceMark} />
                    </span>
                    <span className={styles.modeDescription}>{followUpModeLabel(mode).split(" · ").slice(1).join(" · ")}</span>
                  </button>
                ))}
              </div>
              <details className="mt-2 text-[12px] leading-6 text-[#667085]">
                <summary className="cursor-pointer font-semibold text-[#52615B]">추가 질문은 어떻게 진행되나요?</summary>
                <p className="mt-2">답변 완료를 누르면 답변 내용에 맞는 추가 질문을 제안합니다. 연습 모드는 보완이 필요한 답변에 최대 1개, 심층·압박 모드는 원 질문마다 최대 2개를 제안합니다.</p>
                <p className="mt-2">압박 면접은 답변의 근거와 판단, 반례까지 검증합니다. 기본 면접은 선택한 질문만 진행하며, 추가 질문을 건너뛰어도 감점되지 않습니다.</p>
              </details>
            </section>

            <details className={styles.panel}>
              <summary className="cursor-pointer text-[13px] font-bold text-[#52615B]">면접 진행 안내</summary>
              <ol className="mt-3 list-decimal space-y-2 pl-4 text-[12px] leading-6 text-[#5B6B63]">
                <li>카메라를 확인하고 질문을 선택합니다.</li>
                <li>녹화 시작하기를 누르면 질문을 읽어줍니다.</li>
                <li>3초 카운트다운 후 녹화가 시작됩니다.</li>
                <li>답변 완료 후 다음 질문으로 이어집니다.</li>
              </ol>
            </details>

            <section className={styles.panel}>
              <div className="flex items-center justify-between">
                <p className={styles.eyebrow}>
                  선택한 질문
                </p>
                <span className="rounded-full border border-[#DCE9E2] bg-[#F7FBF8] px-3 py-1 text-[12px] font-semibold text-[#5F7267]">
                  {selectedQuestions.length}/3
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {selectedQuestions.length > 0 ? (
                  selectedQuestions.map((item, index) => {
                    const isActive = index === currentQuestionIndex;

                    return (
                      <div
                        key={item.id}
                        className={[
                          "rounded-[14px] border px-3 py-3 transition",
                          isActive
                            ? "border-[#BFE4D2] bg-[#EFFFF6]"
                            : "border-[#E5ECE8] bg-[#FAFCFB]",
                        ].join(" ")}
                      >
                        <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#00A36C]">
                          질문 {index + 1}
                        </div>
                        <p className="mt-2 text-[13px] leading-6 text-[#1F2937]">{item.text}</p>
                      </div>
                    );
                  })
                ) : (
                  <div className="rounded-[18px] border border-dashed border-[#DCE9E2] bg-[#FAFCFB] px-4 py-8 text-center text-[13px] leading-6 text-[#6B7280]">
                    선택한 질문이 여기에 표시됩니다.
                  </div>
                )}
              </div>
            </section>


          </aside>
        </div>
      </div>

      {isSelectorOpen ? (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 sm:items-center sm:px-4 sm:py-8">
          <div ref={selectorDialogRef} role="dialog" aria-modal="true" aria-labelledby="live-question-dialog-title" tabIndex={-1} className="relative flex max-h-[calc(100dvh-16px)] w-full max-w-[1120px] flex-col overflow-hidden rounded-t-[26px] bg-white shadow-[0_30px_80px_rgba(0,0,0,0.2)] sm:max-h-[90vh] sm:rounded-[28px]">
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-black/5 px-4 py-5 sm:px-7 sm:py-6">
              <div>
                <div className="text-[12px] font-bold uppercase tracking-[0.12em] text-[#00A36C]">
                  질문 선택
                </div>
                <h3 id="live-question-dialog-title" className="mt-2 text-[24px] font-extrabold tracking-[-0.03em] text-[#121212]">
                  면접 질문 선택
                </h3>
                <p className="mt-2 text-[14px] leading-6 text-[#6B7280]">
                  왼쪽에서 질문을 추가하고 오른쪽에서 최종 질문을 확인해주세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsSelectorOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-black/10 text-[22px] text-black/55 transition hover:bg-black/5"
                aria-label="질문 선택 닫기"
              >
                x
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-7 sm:py-6">
              <div className="grid w-full grid-cols-2 rounded-[16px] border border-black/10 bg-[#F4F6F8] p-1 sm:inline-flex sm:w-auto">
                <button
                  type="button"
                  onClick={() => setTab("basic")}
                  className={[
                    "rounded-[12px] px-4 py-2 text-[13px] font-extrabold transition",
                    tab === "basic" ? "bg-[#121212] text-white" : "text-black/55 hover:bg-black/5",
                  ].join(" ")}
                >
                  기본 질문
                </button>
                <button
                  type="button"
                  onClick={() => setTab("resume")}
                  className={[
                    "rounded-[12px] px-4 py-2 text-[13px] font-extrabold transition",
                    tab === "resume" ? "bg-action-primary text-action-text enabled:hover:bg-action-hover" : "text-black/55 hover:bg-black/5",
                  ].join(" ")}
                >
                  이력서 질문
                </button>
              </div>

              {tab === "resume" ? (
                <div className="mt-5 rounded-[20px] border border-black/5 bg-[#F9FAFB] p-5">
                  <label htmlFor="live-resume-select" className="text-[13px] font-semibold text-[#676767]">
                    이력서 파일 선택
                  </label>
                  <select
                    id="live-resume-select"
                    value={selectedResumeId}
                    onChange={(event) => setSelectedResumeId(event.target.value)}
                    disabled={resumeLoading || resumes.length === 0}
                    className="mt-3 h-12 w-full rounded-[14px] border border-black/10 bg-white px-4 text-[14px] font-medium text-[#121212] outline-none transition focus:border-[#00BC7C]"
                  >
                    {resumeLoading ? (
                      <option value="">이력서 목록을 불러오는 중입니다.</option>
                    ) : resumes.length > 0 ? (
                      resumes.map((resume) => (
                        <option key={resume.id} value={resume.id}>
                          {resume.fileName}
                        </option>
                      ))
                    ) : (
                      <option value="">등록된 이력서가 없습니다.</option>
                    )}
                  </select>
                </div>
              ) : null}

              <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
                <div className="rounded-[22px] border border-black/5 bg-[#F9FAFB] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[16px] font-extrabold text-[#121212]">
                        {tab === "basic" ? "기본 질문 목록" : "이력서 질문 목록"}
                      </div>
                      <div className="mt-1 text-[12px] text-black/45">
                        질문은 최대 3개까지 선택할 수 있습니다.
                      </div>
                    </div>
                    <div className="rounded-full bg-white px-3 py-1 text-[12px] font-bold text-black/45">
                      {availableQuestions.length}
                    </div>
                  </div>

                  <div className="mt-4 space-y-3">
                    {tab === "resume" && resumeQuestionLoading ? (
                      <div className="rounded-[16px] border border-black/5 bg-white px-4 py-10 text-center text-[13px] text-black/45">
                        이력서 질문을 불러오는 중입니다.
                      </div>
                    ) : availableQuestions.length > 0 ? (
                      availableQuestions.map((item) => {
                        const alreadySelected = selectedQuestions.some(
                          (selected) => selected.text === item.text
                        );
                        const disabled = alreadySelected || selectedQuestions.length >= 3;

                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 rounded-[16px] border border-black/5 bg-white px-4 py-4"
                          >
                            <div className="min-w-0">
                              <div className="text-[14px] font-semibold leading-6 text-[#121212]">
                                {item.text}
                              </div>
                              <div className="mt-1 text-[11px] font-bold uppercase tracking-[0.06em] text-black/35">
                                {renderQuestionType(item.type)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => addQuestion(item)}
                              disabled={disabled}
                              className={[
                                "flex h-9 w-9 items-center justify-center rounded-full text-[20px] font-bold transition",
                                disabled
                                  ? "cursor-not-allowed bg-gray-200 text-black/25"
                                  : "bg-action-primary text-action-text enabled:hover:bg-action-hover",
                              ].join(" ")}
                            >
                              +
                            </button>
                          </div>
                        );
                      })
                    ) : (
                      <div className="rounded-[16px] border border-dashed border-black/10 bg-white px-4 py-10 text-center">
                        <div className="text-[14px] font-bold text-[#121212]">
                          {tab === "resume" ? "이력서 질문이 없습니다." : "기본 질문이 없습니다."}
                        </div>
                        <div className="mt-2 text-[12px] text-black/45">
                          {tab === "resume"
                            ? resumeQuestionError || "먼저 이력서 질문을 생성해주세요."
                            : "질문 목록을 확인해주세요."}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-[22px] border border-black/5 bg-white p-5">
                  <div className="flex items-center justify-between">
                    <div className="text-[16px] font-extrabold text-[#121212]">
                      최종 질문
                    </div>
                    <div className="rounded-full bg-[#E8FFF5] px-3 py-1 text-[12px] font-bold text-[#00A36C]">
                      {selectedQuestions.length}/3
                    </div>
                  </div>

                  <div className="mt-4 space-y-3">
                    {selectedQuestions.length > 0 ? (
                      selectedQuestions.map((item, index) => (
                        <div key={item.id} className="rounded-[16px] border border-black/5 bg-[#F8FFFB] px-4 py-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-[12px] font-bold text-[#00A36C]">
                                질문 {index + 1}
                              </div>
                              <div className="mt-1 text-[14px] font-semibold leading-6 text-[#121212]">
                                {item.text}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeQuestion(item.id)}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-red-200 text-[16px] font-bold text-red-500 transition hover:bg-red-50"
                            >
                              x
                            </button>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="rounded-[16px] border border-dashed border-black/10 bg-[#FAFAFA] px-4 py-10 text-center text-[13px] text-black/45">
                        추가한 질문이 여기에 표시됩니다.
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={applySelectedQuestions}
                    className="mt-5 h-12 w-full rounded-[14px] bg-[#121212] text-[14px] font-semibold text-white transition hover:opacity-90"
                  >
                    질문 적용
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </DashboardLayout>
  );
}

function cleanupTimer(timerRef: { current: ReturnType<typeof setInterval> | null }) {
  if (timerRef.current) {
    clearInterval(timerRef.current);
    timerRef.current = null;
  }
}

function persistLatestSttPayload(payload: string) {
  let stored = false;
  try {
    sessionStorage.setItem(STORAGE_KEY, payload);
    stored = true;
  } catch (error) {
    console.warn("latest STT session storage failed", error);
  }
  try {
    localStorage.setItem(STORAGE_KEY_FALLBACK, payload);
    stored = true;
  } catch (error) {
    console.warn("latest STT local storage failed", error);
  }
  return stored;
}

function cacheAudioBestEffort(blob: Blob, recordId: string | null) {
  const writes: Promise<void>[] = [saveLatestAudioBlob(blob)];
  if (recordId) writes.push(saveAudioBlobForRecord(recordId, blob));

  void Promise.allSettled(writes).then((results) => {
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length > 0) {
      console.warn("browser audio cache failed; server record remains available", {
        failedWrites: failed.length,
      });
    }
  });
}

function isAbortLikeError(error: unknown) {
  return (
    error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function stopStream(stream: MediaStream | null) {
  if (!stream) return;

  for (const track of stream.getTracks()) {
    track.onended = null;
    track.stop();
  }
}

function getSupportedRecordingMimeType() {
  if (typeof MediaRecorder === "undefined") return "";

  for (const candidate of LIVE_RECORDING_MIME_TYPE_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }

  return "";
}

function flattenResumeQuestions(data: StoredQuestionData | null | undefined): AvailableQuestion[] {
  if (!data?.questions) return [];

  const sections: Array<{ key: AvailableQuestion["type"]; values?: Array<{ question: string }> }> = [
    { key: "project", values: data.questions.project },
    { key: "technical", values: data.questions.technical },
    { key: "star", values: data.questions.star },
    { key: "prep", values: data.questions.prep },
    { key: "cer", values: data.questions.cer },
  ];

  return sections.flatMap((section) =>
    Array.isArray(section.values)
      ? section.values
          .filter((item) => typeof item?.question === "string" && item.question.trim())
          .map((item, index) => ({
            id: `${section.key}-${index}-${item.question}`,
            text: item.question.trim(),
            type: section.key,
          }))
      : []
  );
}

function renderQuestionType(type: AvailableQuestion["type"] | string) {
  switch (type) {
    case "project":
      return "프로젝트";
    case "technical":
      return "기술";
    case "star":
      return "STAR";
    case "prep":
      return "면접 준비";
    case "cer":
      return "직무 역량";
    default:
      return "기본";
  }
}

function formatTime(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(total / 60);
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function sleep(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
