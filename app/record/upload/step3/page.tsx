"use client";

import { NonverbalAttemptConflictError } from "@/lib/client/nonverbal-analysis";
import { formatSpeechRange } from "@/lib/speech-display";

import Link from "next/link";
import ScoreSummary from "@/app/interview-results/[id]/ScoreSummary";
import FacialObservationDetails from "@/app/components/nonverbal/FacialObservationDetails";
import type { DetailScoreSummary } from "@/lib/detail-score-summary";
import { hasNarrativeFeedback } from "@/lib/feedback-readiness";
import { measuredNumber, normalizeUploadFeedback, uploadPipelineHeadline, type UploadFeedback } from "@/lib/upload-analysis-presentation";
import styles from "./analysis.module.css";
import UploadStepper from "../UploadStepper";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import DashboardLayout from "../../../components/DashboardLayout";
import { getLatestAudioBlob } from "@/lib/client-audio-store";
import {
  AUDIO_MEDIA_ACCEPT,
  getMediaKind,
  isRemoteHttpUrl,
  VIDEO_MEDIA_ACCEPT,
} from "@/lib/config/media";
import {
  analyzeFillerWords,
  getFillerTokenMatches,
  normalizeFillerWord,
  tokenizeForFillerAnalysis,
} from "@/lib/filler-words";
import { findBestQuestionMatchIndex } from "@/lib/question-answer-match";
import { buildAnswerReviewItems } from "@/lib/answer-review";
import { finiteMediaDuration, resolveMediaDuration } from "@/lib/client/media-duration";
import {
  buildNonverbalInsights,
  buildOverallInterpretation,
  extractVoiceSignalsFromTranscriptRecord,
  mergeVoiceSignals,
  normalizeNonverbalSummary,
  type NonverbalInsight,
  type NonverbalVoiceSignals,
} from "@/lib/nonverbal/metrics";
import type { LiveCoachSessionSummary } from "@/lib/nonverbal/live-coach";
import { type StoredMediaAvailability } from "@/lib/nonverbal/media-readiness";
import { useNonverbalAnalyzer } from "./_hooks/useNonverbalAnalyzer";
import {
  getUploadAnalysisAction,
  isFeedbackComplete,
  normalizeFeedbackStageStatus,
  normalizeNonverbalStageStatus,
  type FeedbackStageStatus,
  type NonverbalStageStatus,
} from "@/lib/upload-analysis-orchestration";

type FillerWord = {
  id: string;
  word: string;
  time: string;
};

type Token = {
  id: string;
  text: string;
  fillerId?: string;
};

type QuestionAnswerSection = {
  id: string;
  order: number;
  question: string;
  hasAnswer: boolean;
  answerText: string;
  tokens: Token[];
  label: string;
  skipped: boolean;
  answerStartTime: number | null;
};

type SpeechTrendPoint = {
  label: string;
  value: number;
};

type SilenceSection = {
  start: number;
  end: number;
  duration: number;
  type?: string;
};

type RecordAnalysis = {
  fillerWord?: {
    count?: number;
    words?: string[];
  };
  speakingSpeed?: {
    durationSource?: "segments" | "estimated" | "none";
    syllableCount?: number;
    speechDurationSeconds?: number;
    spm?: number;
    recommendedRange?: string;
    evaluation?: {
      label?: string;
      message?: string;
    };
    wpm?: number;
    status?: string;
  };
  silenceTime?: {
    totalSeconds?: number;
    status?: string;
  };
  silenceAnalysis?: {
    silenceSections?: SilenceSection[];
    silenceStats?: {
      totalSilenceTime?: number;
      silenceRatio?: number;
    };
  };
};

type SavedStt = {
  fileName: string;
  recordId?: string | null;
  fileUrl?: string;
  question?: string;
  questions?: string[];
  qaPairs?: unknown[];
  matchedQuestionIndex?: number | null;
  answerSegments?: Array<{
    id?: string;
    transcript?: string;
    matchedQuestionIndex?: number | null;
  }>;
  transcript: string;
  nonverbalStatus?: string;
  liveCoachSummary?: LiveCoachSessionSummary | null;
  feedback?: {
    summary?: string;
    strength?: string;
    improvement?: string;
    strengths?: string[];
    improvements?: string[];
    example?: string;
  };
  mock: boolean;
  createdAt: number;
};

type Feedback = UploadFeedback;

type BatchFeedback = {
  summary?: string;
  strengths?: string[];
  improvements?: string[];
  strength?: string;
  improvement?: string;
  example?: string;
};

type BatchUploadItem = {
  fileName: string;
  recordId?: string | null;
  question: string;
  transcript: string;
  feedback?: BatchFeedback | null;
  mock?: boolean;
  createdAt?: number;
};

type AnswerSegment = {
  id: string;
  transcript: string;
  matchedQuestionIndex: number;
};

type TranscriptRecordResponse = {
  scoreSummary?: DetailScoreSummary;
  _id?: string;
  fileName?: string;
  fileUrl?: string;
  question?: string;
  qaPairs?: unknown[];
  transcriptText?: string;
  editedText?: string;
  createdAt?: string;
  feedback?: {
    summary?: string;
    strength?: string;
    improvement?: string;
    strengths?: string[];
    improvements?: string[];
    example?: string;
  };
  nonverbal?: unknown;
  analysis?: RecordAnalysis;
  resultAnalysis?: {
    overallScore?: number | null;
    summary?: string;
    strengths?: string[];
    improvements?: string[];
    nextActions?: string[];
  };
  analysisStatus?: string;
  nonverbalStatus?: string;
  nonverbalError?: string;
};

type SilenceSectionItem = {
  start: number;
  end: number;
  duration: number;
  type: string;
};

type VoiceHabitCopy = {
  headline: string;
  detail: string;
  priority: string;
};

const STORAGE_KEY = "record:latest_stt";
const STORAGE_KEY_FALLBACK = "record:latest_stt_backup";

function readPersistedLatestStt(): SavedStt | null {
  if (typeof window === "undefined") return null;

  const raw =
    sessionStorage.getItem(STORAGE_KEY) ||
    localStorage.getItem(STORAGE_KEY_FALLBACK);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as SavedStt;
    return parsed?.transcript?.trim() ? parsed : null;
  } catch {
    return null;
  }
}

function inferMediaMimeType(fileName: string, fileUrl: string) {
  const kind = getMediaKind({ fileName, fileUrl });
  if (kind === "video") {
    return VIDEO_MEDIA_ACCEPT;
  }

  if (kind === "audio") {
    return AUDIO_MEDIA_ACCEPT;
  }

  return "";
}

function UploadStep3Content() {
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState("answers");
  const [isSavingTranscript, setIsSavingTranscript] = useState(false);
  const [scoreSnapshot, setScoreSnapshot] = useState<{recordId: string; summary: DetailScoreSummary} | null>(null);
  const [scoreRefresh, setScoreRefresh] = useState(0);
  const [scoreLoadError, setScoreLoadError] = useState("");
  const recordIdFromQuery = searchParams.get("recordId")?.trim() ?? "";
  const sttRef = useRef<HTMLDivElement>(null);
  const videoPlayerRef = useRef<HTMLVideoElement>(null);
  const audioPlayerRef = useRef<HTMLAudioElement>(null);
  const analysisVideoRef = useRef<HTMLVideoElement>(null);
  const automaticNonverbalRunsRef = useRef(new Set<string>());
  const automaticFeedbackRunsRef = useRef(new Set<string>());
  const feedbackEpochRef = useRef(0);

  const [savedStt, setSavedStt] = useState<SavedStt | null>(null);
  const [activeFillerId, setActiveFillerId] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string>("");
  const [audioMimeType, setAudioMimeType] = useState<string>("");
  const [mediaAvailability, setMediaAvailability] =
    useState<StoredMediaAvailability>("idle");
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isResolvingDuration, setIsResolvingDuration] = useState(false);
  const durationProbeRef = useRef(false);
  const [audioError, setAudioError] = useState("");

  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackStageStatus, setFeedbackStageStatus] =
    useState<FeedbackStageStatus>("PENDING");
  const [nonverbalStageStatus, setNonverbalStageStatus] =
    useState<NonverbalStageStatus>("PENDING");

  const [selectedQuestion, setSelectedQuestion] = useState("");
  const [selectedQuestions, setSelectedQuestions] = useState<string[]>([]);
  const [answerSegments, setAnswerSegments] = useState<AnswerSegment[]>([]);

  const [isEditingTranscript, setIsEditingTranscript] = useState(false);
  const [editedTranscript, setEditedTranscript] = useState("");

  const [analyzedTranscript, setAnalyzedTranscript] = useState("");
  const {
    isAnalyzingNonverbal,
    nonverbalError,
    nonverbalResult,
    nonverbalSavedId,
    nonverbalProgress,
    setNonverbalError,
    setNonverbalResult,
    setNonverbalSavedId,
    startNonverbalAnalysis,
  } = useNonverbalAnalyzer();
  const [recordVoiceSignals, setRecordVoiceSignals] = useState<NonverbalVoiceSignals | null>(
    null
  );
  const [recordAnalysis, setRecordAnalysis] = useState<RecordAnalysis | null>(null);

  const [recordLoadError, setRecordLoadError] = useState("");
  const effectiveRecordId = (recordIdFromQuery || savedStt?.recordId || "").trim();

  useEffect(() => {
    let ignore = false;

    const hydrateFromStorage = () => {
      const raw =
        sessionStorage.getItem(STORAGE_KEY) ||
        localStorage.getItem(STORAGE_KEY_FALLBACK);

      if (!raw) {
        setSavedStt(null);
        setSelectedQuestions([]);
        setAnswerSegments([]);
        setRecordAnalysis(null);
        setRecordVoiceSignals(null);
        setRecordAnalysis(null);
        setFeedback(null);
        setFeedbackError("");
        setRecordLoadError("");
        return;
      }

      try {
        const parsed = JSON.parse(raw) as SavedStt;
        if (parsed?.transcript?.trim()) {
          const persistedFeedback = normalizePersistedFeedback(parsed.feedback);
          const normalizedQuestions = Array.isArray(parsed.questions)
            ? parsed.questions
                .filter((item): item is string => typeof item === "string")
                .map((item) => item.trim())
                .filter(Boolean)
            : [];
          setSavedStt(parsed);
          setSelectedQuestion(parsed.question?.trim() || normalizedQuestions[0] || "");
          setSelectedQuestions(normalizedQuestions);
          setAnswerSegments(normalizeAnswerSegments(parsed.answerSegments));
          setSelectedQuestion(parsed.question?.trim() || normalizedQuestions[0] || "");
          setSelectedQuestions(normalizedQuestions);
          setAnswerSegments(normalizeAnswerSegments(parsed.answerSegments));
          setEditedTranscript(parsed.transcript);
          setAnalyzedTranscript(parsed.transcript);
          setRecordAnalysis(null);
          setFeedback(persistedFeedback);
          setFeedbackStageStatus(normalizeFeedbackStageStatus("COMPLETED", hasNarrativeFeedback(parsed.feedback, persistedFeedback)));
          setNonverbalStageStatus(
            normalizeNonverbalStageStatus(parsed.nonverbalStatus, {
              mediaKind: getMediaKind({ fileName: parsed.fileName, fileUrl: parsed.fileUrl }),
              hasStoredResult: false,
            })
          );
          setFeedbackError("");
          setRecordLoadError("");
        } else {
          setSavedStt(null);
          setSelectedQuestions([]);
          setAnswerSegments([]);
          setRecordAnalysis(null);
          setRecordVoiceSignals(null);
          setRecordAnalysis(null);
          setFeedback(null);
          setFeedbackError("");
          setRecordLoadError("");
        }
      } catch {
        setSavedStt(null);
        setSelectedQuestions([]);
        setAnswerSegments([]);
        setRecordAnalysis(null);
        setRecordVoiceSignals(null);
        setRecordAnalysis(null);
        setFeedback(null);
        setFeedbackError("");
        setRecordLoadError("");
      }
    };

    const hydrateFromRecord = async (recordId: string) => {
      try {
        const response = await fetch(`/api/records/${recordId}`, {
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error("record fetch failed");
        }

        const data = (await response.json()) as TranscriptRecordResponse;
        const transcript = (data.editedText || data.transcriptText || "").trim();
        const voiceSignals = extractVoiceSignalsFromTranscriptRecord(data);
        const nonverbal = normalizeNonverbalSummary(data.nonverbal ?? {});
        const hasNonverbal =
          (typeof nonverbal.overallScore === "number" && nonverbal.overallScore > 0) ||
          nonverbal.sampledFrames > 0 ||
          nonverbal.analyzedFrames > 0;
        const persisted = readPersistedLatestStt();
        const hasMatchingPersistedRecord =
          (persisted?.recordId ?? "").trim() === recordId;
        const persistedQuestions = hasMatchingPersistedRecord
          ? (persisted?.questions ?? [])
              .filter((item): item is string => typeof item === "string")
              .map((item) => item.trim())
              .filter(Boolean)
          : [];
        const persistedAnswerSegments = hasMatchingPersistedRecord
          ? normalizeAnswerSegments(persisted?.answerSegments)
          : [];
        const persistedQuestion =
          hasMatchingPersistedRecord && typeof persisted?.question === "string"
            ? persisted.question.trim()
            : "";
        const persistedMatchedQuestionIndex =
          hasMatchingPersistedRecord && typeof persisted?.matchedQuestionIndex === "number"
            ? persisted.matchedQuestionIndex
            : null;

        const payload: SavedStt = {
          fileName: data.fileName || "면접 파일",
          recordId,
          fileUrl: typeof data.fileUrl === "string" ? data.fileUrl.trim() : "",
          question:
            persistedQuestion ||
            (typeof data.question === "string" ? data.question.trim() : ""),
          questions: persistedQuestions,
          qaPairs: Array.isArray(data.qaPairs) && data.qaPairs.length > 0
            ? data.qaPairs : hasMatchingPersistedRecord ? persisted?.qaPairs : [],
          matchedQuestionIndex: persistedMatchedQuestionIndex,
          answerSegments: persistedAnswerSegments,
          transcript,
          mock: false,
          createdAt: data.createdAt ? new Date(data.createdAt).getTime() : Date.now(),
          liveCoachSummary: hasMatchingPersistedRecord
            ? persisted?.liveCoachSummary ?? null
            : null,
        };

        if (ignore) return;

        const persistedFeedback = normalizePersistedFeedback(data.feedback, data.resultAnalysis);
        const normalizedQuestions =
          payload.questions && payload.questions.length > 0
            ? payload.questions.slice(0, 3)
            : (payload.question ?? "")
                .split(" / ")
                .map((item) => item.trim())
                .filter(Boolean)
                .slice(0, 3);

        setSavedStt(payload);
        setSelectedQuestion((prev) => payload.question || normalizedQuestions[0] || prev);
        setSelectedQuestions(normalizedQuestions);
        setAnswerSegments(persistedAnswerSegments);
        setEditedTranscript(transcript);
        setAnalyzedTranscript(transcript);
        setFeedback(persistedFeedback);
        setFeedbackStageStatus(normalizeFeedbackStageStatus(data.analysisStatus, hasNarrativeFeedback(data.feedback, data.resultAnalysis)));
        setNonverbalStageStatus(
          normalizeNonverbalStageStatus(data.nonverbalStatus, {
            mediaKind: getMediaKind({ fileName: payload.fileName, fileUrl: payload.fileUrl }),
            hasStoredResult: hasNonverbal,
          })
        );
        setFeedbackError("");
        setRecordAnalysis(data.analysis ?? null);
        setRecordVoiceSignals(voiceSignals);
        setRecordAnalysis(data.analysis ?? null);
        setNonverbalResult(hasNonverbal ? nonverbal : null);
        setNonverbalSavedId(null);
        setRecordLoadError("");

        const serialized = JSON.stringify(payload);
        sessionStorage.setItem(STORAGE_KEY, serialized);
        localStorage.setItem(STORAGE_KEY_FALLBACK, serialized);
      } catch {
        if (!ignore) {
          setSavedStt(null);
          setEditedTranscript("");
          setAnalyzedTranscript("");
          setSelectedQuestions([]);
          setAnswerSegments([]);
          setRecordAnalysis(null);
          setFeedback(null);
          setFeedbackError("");
          setRecordVoiceSignals(null);
          setRecordAnalysis(null);
          setRecordLoadError("선택한 분석 기록을 불러오지 못했습니다.");
        }
      }
    };

    if (recordIdFromQuery) {
      setSavedStt(null);
      setEditedTranscript("");
      setAnalyzedTranscript("");
      setSelectedQuestions([]);
      setAnswerSegments([]);
      setRecordAnalysis(null);
      setRecordVoiceSignals(null);
      setRecordAnalysis(null);
      setNonverbalResult(null);
      setNonverbalSavedId(null);
      setNonverbalError("");
      setFeedback(null);
      setFeedbackStageStatus("PENDING");
      setNonverbalStageStatus("PENDING");
      setFeedbackError("");
      setRecordLoadError("");
      void hydrateFromRecord(recordIdFromQuery);
    } else {
      hydrateFromStorage();
    }

    return () => {
      ignore = true;
    };
  }, [
    recordIdFromQuery,
    setNonverbalError,
    setNonverbalResult,
    setNonverbalSavedId,
  ]);

  useEffect(() => {
    const raw = sessionStorage.getItem("record:questions");
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw) as { questions?: string[] };
      const normalizedQuestions = Array.isArray(parsed?.questions)
        ? parsed.questions
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 3)
        : [];
      setSelectedQuestions((prev) => (prev.length > 0 ? prev : normalizedQuestions));
      setSelectedQuestion((prev) => prev || normalizedQuestions[0] || "");
    } catch {
      setSelectedQuestions((prev) => prev);
      setSelectedQuestion((prev) => prev || "");
    }
  }, []);

  useEffect(() => {
    let objectUrl = "";
    let ignore = false;
    const recordIdForMedia = effectiveRecordId;
    const fileName = savedStt?.fileName ?? "";

    if (recordIdForMedia) {
      const authenticatedMediaUrl = `/api/records/${encodeURIComponent(
        recordIdForMedia
      )}/media`;
      setMediaAvailability("checking");
      setAudioUrl("");
      setAudioMimeType("");
      setAudioError("");

      const verifyStoredMedia = async () => {
        try {
          const response = await fetch(authenticatedMediaUrl, {
            method: "HEAD",
            cache: "no-store",
          });
          if (!response.ok) {
            throw new Error(`media metadata request failed: ${response.status}`);
          }

          const contentType = response.headers.get("content-type")?.trim() ?? "";
          const kind = getMediaKind({
            fileName,
            fileUrl: authenticatedMediaUrl,
            contentType,
          });
          if (ignore) return;

          if (kind === "unsupported") {
            setMediaAvailability("unavailable");
            setAudioError("저장된 미디어 형식을 확인할 수 없습니다.");
            return;
          }

          setAudioMimeType(
            contentType || inferMediaMimeType(fileName, authenticatedMediaUrl)
          );
          setAudioUrl(authenticatedMediaUrl);
          setMediaAvailability("ready");
          setAudioError("");
        } catch (error) {
          if (ignore) return;
          console.error("stored record media verification failed", {
            recordId: recordIdForMedia,
            error: { name: error instanceof Error ? error.name : "MediaVerificationError" },
          });
          setAudioUrl("");
          setAudioMimeType("");
          setMediaAvailability("unavailable");
          setAudioError("저장된 면접 미디어를 불러오지 못했습니다.");
        }
      };

      void verifyStoredMedia();
      return () => {
        ignore = true;
      };
    }

    const remoteMediaUrl =
      typeof savedStt?.fileUrl === "string" ? savedStt.fileUrl.trim() : "";

    if (remoteMediaUrl) {
      setAudioUrl(remoteMediaUrl);
      setAudioMimeType(inferMediaMimeType(savedStt?.fileName ?? "", remoteMediaUrl));
      setMediaAvailability("ready");
      setAudioError("");
      return () => {};
    }

    (async () => {
      try {
        const blob = await getLatestAudioBlob();

        if (!blob) {
          setAudioUrl("");
          setMediaAvailability("unavailable");
          return;
        }

        objectUrl = URL.createObjectURL(blob);
        setAudioUrl(objectUrl);
        setAudioMimeType(blob.type || "");
        setMediaAvailability("ready");
        setAudioError("");
      } catch {
        setMediaAvailability("unavailable");
        setAudioError("업로드한 음성 파일을 불러오지 못했습니다.");
      }
    })();

    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [effectiveRecordId, savedStt?.fileName, savedStt?.fileUrl]);

  useEffect(() => {
    const nonverbalRecordId = (recordIdFromQuery || savedStt?.recordId || "").trim();
    if (!nonverbalRecordId) {
      setNonverbalResult(null);
      setNonverbalSavedId(null);
      return;
    }

    let ignore = false;
    setNonverbalResult(null);
    setNonverbalSavedId(null);

    const fetchNonverbal = async () => {
      try {
        const response = await fetch(
          `/api/nonverbal?recordId=${encodeURIComponent(nonverbalRecordId)}`,
          {
            cache: "no-store",
          }
        );

        if (!response.ok) {
          if (!ignore) {
            setNonverbalResult(null);
            setNonverbalSavedId(null);
          }
          return;
        }

        const data = (await response.json()) as {
          ok?: boolean;
          data?: {
            id?: string;
            analysis?: unknown | null;
            status?: unknown;
            error?: unknown;
          };
        };

        if (!data.ok || !data.data || ignore) return;

        const hasStoredResult = Boolean(data.data.analysis);
        setNonverbalStageStatus(
          normalizeNonverbalStageStatus(data.data.status, {
            mediaKind: getMediaKind({ fileName: savedStt?.fileName ?? "" }),
            hasStoredResult,
          })
        );
        if (typeof data.data.error === "string" && data.data.error.trim()) {
          setNonverbalError(data.data.error.trim());
        }
        if (!hasStoredResult) return;

        setNonverbalSavedId(data.data.id ?? null);
        setNonverbalResult(normalizeNonverbalSummary(data.data.analysis));
      } catch {
        if (!ignore) {
          setNonverbalResult(null);
          setNonverbalSavedId(null);
        }
      }
    };

    void fetchNonverbal();

    return () => {
      ignore = true;
    };
  }, [
    recordIdFromQuery,
    savedStt?.fileName,
    savedStt?.recordId,
    setNonverbalError,
    setNonverbalResult,
    setNonverbalSavedId,
  ]);

  useEffect(() => {
    const recordId = savedStt?.recordId?.trim();
    if (!recordId) return;

    let ignore = false;

    const hydrateVoiceSignals = async () => {
      try {
        const response = await fetch(`/api/records/${recordId}`, {
          cache: "no-store",
        });

        if (!response.ok) return;

        const data = (await response.json()) as TranscriptRecordResponse;
        const voiceSignals = extractVoiceSignalsFromTranscriptRecord(data);

        if (!ignore) {
          setRecordVoiceSignals(voiceSignals);
          setRecordAnalysis(data.analysis ?? null);
        }
      } catch {
        // no-op
      }
    };

    void hydrateVoiceSignals();

    return () => {
      ignore = true;
    };
  }, [savedStt?.recordId]);

  const displayedTranscript = editedTranscript.trim();
  const analysisTranscript = analyzedTranscript.trim() || displayedTranscript;
  const normalizedQuestionCount =
    selectedQuestions.length > 0 ? selectedQuestions.length : selectedQuestion ? 1 : 0;
  const normalizedAnswerSegments = useMemo(
    () => normalizeSegmentsToSingleQuestion(answerSegments, normalizedQuestionCount),
    [answerSegments, normalizedQuestionCount]
  );
  const questionCards = useMemo(() => {
    const recordedTurns = buildAnswerReviewItems(savedStt?.qaPairs);
    if (recordedTurns.length > 0) return recordedTurns;
    const questions =
      selectedQuestions.length > 0 ? selectedQuestions : selectedQuestion ? [selectedQuestion] : [];

    return questions.map((question, index) => {
      const matchedSegments = normalizedAnswerSegments.filter(
        (segment) => segment.matchedQuestionIndex === index && segment.transcript
      );
      const fallbackAnswer =
        answerSegments.length === 0
          ? (() => {
              const storedMatchedQuestionIndex =
                typeof savedStt?.matchedQuestionIndex === "number"
                  ? savedStt.matchedQuestionIndex
                  : null;
              const matchedQuestionIndex =
                storedMatchedQuestionIndex !== null &&
                storedMatchedQuestionIndex >= 0 &&
                storedMatchedQuestionIndex < questions.length
                  ? storedMatchedQuestionIndex
                  : findBestQuestionMatchIndex(questions, displayedTranscript);

              return matchedQuestionIndex === index && displayedTranscript ? [displayedTranscript] : [];
            })()
          : [];
      const answerTexts = [
        ...matchedSegments.map((segment) => segment.transcript),
        ...fallbackAnswer,
      ].filter(Boolean);

      return {
        id: `${question}-${index}`,
        order: index + 1,
        question,
        hasAnswer: answerTexts.length > 0,
        answerText: answerTexts.join("\n\n"),
        label: `질문 ${index + 1}`,
        skipped: false,
        answerStartTime: null,
        answerEndTime: null,
      };
    });
  }, [
    displayedTranscript,
    normalizedAnswerSegments,
    answerSegments.length,
    savedStt?.matchedQuestionIndex,
    savedStt?.qaPairs,
    selectedQuestion,
    selectedQuestions,
  ]);

  const waitForStoredFeedback = useCallback(async (recordId: string, epoch = feedbackEpochRef.current) => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      const response = await fetch(`/api/records/${encodeURIComponent(recordId)}`, {
        cache: "no-store",
      });
      if (!response.ok) continue;

      const record = (await response.json()) as TranscriptRecordResponse;
      if (epoch !== feedbackEpochRef.current) return;
      const status = normalizeFeedbackStageStatus(record.analysisStatus, hasNarrativeFeedback(record.feedback, record.resultAnalysis));
      setFeedbackStageStatus(status);

      if (isFeedbackComplete(status)) {
        setFeedback(normalizePersistedFeedback(record.feedback, record.resultAnalysis));
        setRecordAnalysis(record.analysis ?? null);

        return;
      }
      if (status === "FAILED") {
        throw new Error("AI 피드백 생성에 실패했습니다.");
      }
    }
    throw new Error("AI 피드백 생성 상태를 확인하지 못했습니다.");
  }, []);

  const requestFeedback = useCallback(async () => {
    const recordId = effectiveRecordId;
    if (!recordId || !analyzedTranscript.trim()) return;
    const epoch = ++feedbackEpochRef.current;

    try {
      setFeedbackLoading(true);
      setFeedbackError("");
      setFeedbackStageStatus("PROCESSING");

      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question:
            questionCards.find((item) => item.hasAnswer)?.question ||
            selectedQuestion ||
            "자기소개를 해주세요.",
          recordId,
        }),
      });
      const data = await res.json();
      if (epoch !== feedbackEpochRef.current) return;

      if (!res.ok || !data.ok) {
        throw new Error(data.error || "피드백 생성에 실패했습니다.");
      }

      const status = normalizeFeedbackStageStatus(data?.data?.analysisStatus, hasNarrativeFeedback(data?.data?.feedback, data?.data?.resultAnalysis));
      setFeedbackStageStatus(status);
      if (data?.data?.processing || res.status === 202) {
        await waitForStoredFeedback(recordId, epoch);
        return;
      }

      setFeedback(normalizePersistedFeedback(data?.data?.feedback, data?.data?.resultAnalysis));
      setRecordAnalysis(data?.data?.analysis ?? null);

    } catch (error) {
      if (epoch !== feedbackEpochRef.current) return;
      console.error(error);
      setFeedbackStageStatus("FAILED");
      setFeedbackError("AI 피드백을 불러오지 못했습니다.");
    } finally {
      if (epoch === feedbackEpochRef.current) setFeedbackLoading(false);
    }
  }, [
    analyzedTranscript,
    effectiveRecordId,
    questionCards,
    selectedQuestion,
    waitForStoredFeedback,
  ]);

  const tokens = useMemo<Token[]>(() => {
    if (!analysisTranscript) return [];

    const words = tokenizeForFillerAnalysis(analysisTranscript);
    const fillerMatches = getFillerTokenMatches(analysisTranscript);

    return words.map((word, idx) => {
      const fillerId = fillerMatches[idx] ? `f-${idx}` : undefined;

      return {
        id: `w-${idx}`,
        text: word,
        fillerId,
      };
    });
  }, [analysisTranscript]);

  const questionAnswerSections = useMemo<QuestionAnswerSection[]>(() => {
    let fillerIndex = 0;

    return questionCards.map((item) => {
        const words = tokenizeForFillerAnalysis(item.answerText);
      const fillerMatches = getFillerTokenMatches(item.answerText);
      const tokens = words.map((word, idx) => {
        const fillerId = fillerMatches[idx] ? `qf-${fillerIndex++}` : undefined;

        return {
          id: `${item.id}-w-${idx}`,
          text: word,
          fillerId,
        };
      });

      return {
        id: item.id,
        order: item.order,
        question: item.question,
        hasAnswer: item.hasAnswer,
        answerText: item.answerText,
        label: item.label,
        skipped: item.skipped,
        answerStartTime: item.answerStartTime,
        tokens,
      };
    });
  }, [questionCards]);

  const detectedFillers = useMemo<FillerWord[]>(() => {
    return questionAnswerSections.flatMap((section) =>
      section.tokens
        .filter((token) => token.fillerId)
        .map((token) => ({
          id: token.fillerId as string,
          word: normalizeFillerWord(token.text),
          time: section.label,
        }))
    );
  }, [questionAnswerSections]);

  const analysisReady = analysisTranscript.length > 0;

  const silenceSections = useMemo<SilenceSectionItem[]>(() => {
    const rawSections = recordAnalysis?.silenceAnalysis?.silenceSections ?? [];

    return rawSections
      .map((section) => ({
        start: Number(section.start ?? 0),
        end: Number(section.end ?? 0),
        duration: Number(section.duration ?? 0),
        type: typeof section.type === "string" ? section.type : "normal",
      }))
      .filter(
        (section) =>
          Number.isFinite(section.start) &&
          Number.isFinite(section.end) &&
          Number.isFinite(section.duration) &&
          section.duration >= 1
      )
      .sort((a, b) => a.start - b.start);
  }, [recordAnalysis]);

  const analysisMetrics = useMemo(() => {
    if (!analysisReady) {
      return {
        wordCount: 0,
        fillerCount: 0,
        sentenceCount: 0,
        estimatedDurationSeconds: 0,
        averageSpeechRate: 0,
        averageSentenceLength: 0,
        silenceRatio: 0,
        longSilenceCount: 0,
        totalSilenceSeconds: 0,
        speechTrend: [] as SpeechTrendPoint[],
        topFillers: [] as Array<{ word: string; count: number; share: number }>,
        silenceSections: [] as SilenceSection[],
        silenceTotalSeconds: 0,
        silenceStatus: "",
        speakingSpeedLabel: "",
        speakingSpeedMessage: "",
        recommendedSpeedRange: "150-180",
      };
    }

    const transcript = analysisTranscript;
    const words = transcript.split(/\s+/).filter(Boolean);
    const sentences = transcript
      .split(/[.!?。！？\n]+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean);
    const sentenceCount = Math.max(sentences.length, transcript ? 1 : 0);
    const fillerMap = new Map<string, number>();

    for (const token of tokens) {
      if (!token.fillerId) continue;
      const normalized = normalizeFillerWord(token.text);
      fillerMap.set(normalized, (fillerMap.get(normalized) ?? 0) + 1);
    }

    const fillerCount = Array.from(fillerMap.values()).reduce((sum, count) => sum + count, 0);
    const storedSpeakingSpeed = recordAnalysis?.speakingSpeed;
    const storedSilenceAnalysis = recordAnalysis?.silenceAnalysis;
    const storedSilenceTime = recordAnalysis?.silenceTime;
    const storedFillerCount = toFiniteNumber(recordAnalysis?.fillerWord?.count);
    const storedDurationSeconds = toFiniteNumber(storedSpeakingSpeed?.speechDurationSeconds);
    const storedSpeechRate = toFiniteNumber(storedSpeakingSpeed?.spm ?? storedSpeakingSpeed?.wpm);
    const fallbackDurationSeconds = Math.max(
      12,
      Math.round(
        (words.length / 155) * 60 +
          fillerCount * 0.6 +
          Math.max(0, sentenceCount - 1) * 0.8
      )
    );
    const estimatedDurationSeconds =
      storedDurationSeconds && storedDurationSeconds > 0
        ? Math.round(storedDurationSeconds)
        : fallbackDurationSeconds;
    const actualDurationSeconds = estimatedDurationSeconds;
    const averageSpeechRate =
      storedSpeechRate && storedSpeechRate > 0
        ? Math.round(storedSpeechRate)
        : words.length === 0
        ? 0
        : Math.round((words.length / Math.max(actualDurationSeconds, 1)) * 60);
    const averageSentenceLength =
      sentenceCount === 0 ? 0 : Number((words.length / sentenceCount).toFixed(1));

    const chunks = createSpeechChunks(words, sentenceCount);
    const speechTrend = chunks.map((chunk, index) => {
      const chunkFillerCount = analyzeFillerWords(chunk.words.join(" ")).count;
      const estimatedChunkSeconds = Math.max(
        8,
        Math.round((chunk.words.length / 155) * 60 + chunkFillerCount * 0.7)
      );
      const value =
        chunk.words.length === 0
          ? 0
          : Math.round(
              (chunk.words.length /
                Math.max(
                  Math.round(
                    actualDurationSeconds > 0
                      ? (actualDurationSeconds * chunk.words.length) / Math.max(words.length, 1)
                      : estimatedChunkSeconds
                  ),
                  1
                )) *
                60
            );

      return {
        label: `구간 ${index + 1}`,
        value,
      };
    });

    const topFillers = Array.from(fillerMap.entries())
      .map(([word, count]) => ({
        word,
        count,
        share: fillerCount === 0 ? 0 : Math.round((count / fillerCount) * 100),
      }))
      .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word, "ko"))
      .slice(0, 4);
    const normalizedSilenceSections = normalizeSilenceSections(
      storedSilenceAnalysis?.silenceSections
    );
    const storedSilenceTotal = toFiniteNumber(
      storedSilenceAnalysis?.silenceStats?.totalSilenceTime ??
        storedSilenceTime?.totalSeconds
    );

    return {
      wordCount: words.length,
      fillerCount:
        storedFillerCount !== null && storedFillerCount >= 0
          ? Math.round(storedFillerCount)
          : fillerCount,
      sentenceCount,
      estimatedDurationSeconds: actualDurationSeconds,
      averageSpeechRate,
      averageSentenceLength,
      silenceRatio: Number(recordAnalysis?.silenceAnalysis?.silenceStats?.silenceRatio ?? 0),
      longSilenceCount: silenceSections.length,
      totalSilenceSeconds: Number(
        recordAnalysis?.silenceAnalysis?.silenceStats?.totalSilenceTime ??
          recordAnalysis?.silenceTime?.totalSeconds ??
          0
      ),
      speechTrend,
      topFillers,
      silenceSections: normalizedSilenceSections,
      silenceTotalSeconds:
        storedSilenceTotal !== null && storedSilenceTotal >= 0
          ? round1(storedSilenceTotal)
          : round1(
              normalizedSilenceSections.reduce((sum, section) => sum + section.duration, 0)
            ),
      silenceStatus: typeof storedSilenceTime?.status === "string" ? storedSilenceTime.status : "",
      speakingSpeedLabel:
        typeof storedSpeakingSpeed?.evaluation?.label === "string"
          ? storedSpeakingSpeed.evaluation.label
          : "",
      speakingSpeedMessage:
        typeof storedSpeakingSpeed?.evaluation?.message === "string"
          ? storedSpeakingSpeed.evaluation.message
          : "",
      recommendedSpeedRange:
        typeof storedSpeakingSpeed?.recommendedRange === "string" &&
        storedSpeakingSpeed.recommendedRange.trim()
          ? storedSpeakingSpeed.recommendedRange.trim()
          : "150-180",
    };
  }, [analysisReady, analysisTranscript, recordAnalysis, silenceSections, tokens]);

  const mediaKind = useMemo(
    () =>
      getMediaKind({
        fileName: savedStt?.fileName ?? "",
        fileUrl: audioUrl || savedStt?.fileUrl || "",
        contentType: audioMimeType,
      }),
    [audioMimeType, audioUrl, savedStt?.fileName, savedStt?.fileUrl]
  );
  const isVideoFile = mediaKind === "video";
  const isRemoteMediaUrl = useMemo(() => isRemoteHttpUrl(audioUrl), [audioUrl]);

  const getPlaybackMedia = () => {
    return isVideoFile ? videoPlayerRef.current : audioPlayerRef.current;
  };

  useEffect(() => {
    const media = isVideoFile ? videoPlayerRef.current : audioPlayerRef.current;
    const controller = new AbortController();
    setDuration(0);
    setCurrentTime(0);
    setIsPlaying(false);
    durationProbeRef.current = Boolean(media && audioUrl);
    setIsResolvingDuration(durationProbeRef.current);
    if (media && audioUrl) {
      void resolveMediaDuration(media, controller.signal).then((seconds) => {
        if (!controller.signal.aborted) setDuration(seconds);
      }).catch(() => {
        // Playback can still discover a finite duration via durationchange/ended.
      }).finally(() => {
        if (!controller.signal.aborted) {
          durationProbeRef.current = false;
          setCurrentTime(Number.isFinite(media.currentTime) ? media.currentTime : 0);
          setIsResolvingDuration(false);
        }
      });
    }
    return () => controller.abort();
  }, [audioUrl, isVideoFile]);

  const updatePlaybackDuration = (media: HTMLMediaElement) => {
    const seconds = finiteMediaDuration(media);
    if (seconds > 0) setDuration(seconds);
  };

  const updatePlaybackTime = (media: HTMLMediaElement) => {
    if (durationProbeRef.current) return;
    if (Number.isFinite(media.currentTime)) setCurrentTime(media.currentTime);
    updatePlaybackDuration(media);
  };

  const finishPlayback = (media: HTMLMediaElement) => {
    if (durationProbeRef.current) return;
    const seconds = finiteMediaDuration(media) || (Number.isFinite(media.currentTime) ? media.currentTime : 0);
    setDuration(seconds);
    setCurrentTime(seconds);
    setIsPlaying(false);
  };

  const nonverbalInsights = useMemo<NonverbalInsight[]>(() => {
    if (!nonverbalResult) return [];
    return buildNonverbalInsights(nonverbalResult);
  }, [nonverbalResult]);

  const nonverbalOverallInterpretation = useMemo(() => {
    if (!nonverbalResult) return "";
    return buildOverallInterpretation(nonverbalResult);
  }, [nonverbalResult]);

  const fallbackVoiceSignals = useMemo<NonverbalVoiceSignals>(() => {
    return {
      speakingRate: Math.max(0, Math.round(analysisMetrics.averageSpeechRate || 0)),
      pauseRatio: 0,
      fillerWordCount: Math.max(0, Math.round(analysisMetrics.fillerCount || 0)),
    };
  }, [analysisMetrics.averageSpeechRate, analysisMetrics.fillerCount]);

  const updateNonverbalStage = useCallback(
    async (
      action: "start" | "skip" | "fail",
      options: { attemptId?: string; message?: string; provenance?: unknown } = {}
    ) => {
      const response = await fetch("/api/nonverbal", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordId: effectiveRecordId,
          action,
          attemptId: options.attemptId,
          message: options.message,
          provenance: options.provenance,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409) throw new NonverbalAttemptConflictError(data.message);
      if (!response.ok || !data.ok) {
        throw new Error(data.message || data.error || "비언어 분석 상태를 저장하지 못했습니다.");
      }
      return data.data as { acquired?: boolean; status?: NonverbalStageStatus; attemptId?: string };
    },
    [effectiveRecordId]
  );

  const waitForStoredNonverbal = useCallback(async () => {
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      const response = await fetch(
        `/api/nonverbal?recordId=${encodeURIComponent(effectiveRecordId)}`,
        { cache: "no-store" }
      );
      if (!response.ok) continue;
      const data = await response.json();
      const status = normalizeNonverbalStageStatus(data?.data?.status, {
        mediaKind,
        hasStoredResult: Boolean(data?.data?.analysis),
      });
      setNonverbalStageStatus(status);
      if (status === "COMPLETED") {
        setNonverbalError("");
        setNonverbalResult(normalizeNonverbalSummary(data.data.analysis));
        setNonverbalSavedId(data.data.id ?? null);
        return;
      }
      if (status === "FAILED") {
        setNonverbalError(data?.data?.error || "비언어 분석을 완료하지 못했습니다.");
        return;
      }
    }
    throw new Error("비언어 분석 상태를 확인하지 못했습니다.");
  }, [
    effectiveRecordId,
    mediaKind,
    setNonverbalError,
    setNonverbalResult,
    setNonverbalSavedId,
  ]);

  useEffect(() => {
    if (
      !effectiveRecordId ||
      !analysisReady ||
      mediaAvailability !== "ready" ||
      mediaKind !== "audio" ||
      nonverbalStageStatus === "SKIPPED" ||
      nonverbalStageStatus === "COMPLETED"
    ) {
      return;
    }

    const runKey = `${effectiveRecordId}:audio-skip`;
    if (automaticNonverbalRunsRef.current.has(runKey)) return;
    automaticNonverbalRunsRef.current.add(runKey);

    void updateNonverbalStage("skip")
      .then(() => setNonverbalStageStatus("SKIPPED"))
      .catch((error) => {
        console.error(error);
        setNonverbalStageStatus("FAILED");
        setNonverbalError("오디오의 비언어 분석 제외 상태를 저장하지 못했습니다.");
      });
  }, [
    analysisReady,
    effectiveRecordId,
    mediaAvailability,
    mediaKind,
    nonverbalStageStatus,
    setNonverbalError,
    updateNonverbalStage,
  ]);

  useEffect(() => {
    const action = getUploadAnalysisAction({
      hasRecord: Boolean(effectiveRecordId),
      transcriptReady: analysisReady,
      mediaReady: mediaAvailability === "ready" && Boolean(audioUrl),
      mediaKind,
      nonverbalStatus: nonverbalStageStatus,
      feedbackStatus: feedbackStageStatus,
    });
    if (action !== "RUN_NONVERBAL" || nonverbalResult) return;

    const runKey = `${effectiveRecordId}:nonverbal`;
    if (automaticNonverbalRunsRef.current.has(runKey)) return;
    automaticNonverbalRunsRef.current.add(runKey);

    // A new server-issued ID belongs to this invocation only; never reclaim a stored ID.
    let attemptId = "";

    void (async () => {
      try {
        const claim = await updateNonverbalStage("start");
        setNonverbalStageStatus(claim.status ?? "PROCESSING");
        if (!claim.acquired) {
          await waitForStoredNonverbal();
          return;
        }

        if (!claim.attemptId) throw new Error("분석 시도를 확인할 수 없습니다. 페이지를 새로고침해 주세요.");
        attemptId = claim.attemptId;
        const outcome = await startNonverbalAnalysis({
          video: analysisVideoRef.current,
          fileName: savedStt?.fileName || "video",
          recordId: effectiveRecordId,
          attemptId,
          isVideoFile: true,
          hasMediaUrl: Boolean(audioUrl),
          mediaSourceUrl: audioUrl,
          mediaMimeType: audioMimeType,
          voiceSignals: mergeVoiceSignals(recordVoiceSignals, fallbackVoiceSignals),
          liveCoachSummary: savedStt?.liveCoachSummary,
        });

        if (outcome.status === "completed") {
          setNonverbalStageStatus("COMPLETED");
          return;
        }
        if (outcome.status === "busy") return;
        if (outcome.status === "superseded") {
          await waitForStoredNonverbal().catch(() => setNonverbalError("최신 분석 상태를 확인하지 못했습니다. 페이지를 새로고침해 주세요."));
          return;
        }

        await updateNonverbalStage("fail", {
          attemptId,
          message: outcome.message,
          provenance: outcome.provenance,
        });
        setNonverbalStageStatus("FAILED");
      } catch (error) {
        if (error instanceof NonverbalAttemptConflictError) {
          await waitForStoredNonverbal().catch(() => setNonverbalError("최신 분석 상태를 확인하지 못했습니다. 페이지를 새로고침해 주세요."));
          return;
        }
        const message =
          error instanceof Error ? error.message : "비언어 분석을 완료하지 못했습니다.";
        console.error(error);
        setNonverbalError(message);
        setNonverbalStageStatus("FAILED");
        if (attemptId) await updateNonverbalStage("fail", { attemptId, message }).catch(() => undefined);
      }
    })();
  }, [
    analysisReady,
    audioMimeType,
    audioUrl,
    effectiveRecordId,
    fallbackVoiceSignals,
    feedbackStageStatus,
    mediaAvailability,
    mediaKind,
    nonverbalResult,
    nonverbalStageStatus,
    recordVoiceSignals,
    savedStt?.fileName,
    savedStt?.liveCoachSummary,
    setNonverbalError,
    startNonverbalAnalysis,
    updateNonverbalStage,
    waitForStoredNonverbal,
  ]);

  useEffect(() => {
    const action = getUploadAnalysisAction({
      hasRecord: Boolean(effectiveRecordId),
      transcriptReady: analysisReady,
      mediaReady: mediaAvailability === "ready" && Boolean(audioUrl),
      mediaKind,
      nonverbalStatus: nonverbalStageStatus,
      feedbackStatus: feedbackStageStatus,
    });
    if (action !== "RUN_FEEDBACK" || feedbackStageStatus === "FAILED") return;

    const runKey = `${effectiveRecordId}:feedback`;
    if (automaticFeedbackRunsRef.current.has(runKey)) return;
    automaticFeedbackRunsRef.current.add(runKey);
    void requestFeedback();
  }, [
    analysisReady,
    audioUrl,
    effectiveRecordId,
    feedbackStageStatus,
    mediaAvailability,
    mediaKind,
    nonverbalStageStatus,
    requestFeedback,
  ]);

  const recommendedSpeedRange = useMemo(
    () => parseSpeedRange(analysisMetrics.recommendedSpeedRange),
    [analysisMetrics.recommendedSpeedRange]
  );
  const voiceHabitCopy = useMemo<VoiceHabitCopy>(() => {
    return buildVoiceHabitCopy(analysisMetrics, recommendedSpeedRange);
  }, [analysisMetrics, recommendedSpeedRange]);

  const handleFillerClick = (fillerId: string) => {
    setActiveTab("answers");
    setActiveFillerId(fillerId);
    sttRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

    requestAnimationFrame(() => {
      const target = document.getElementById(`stt-${fillerId}`);
      const disclosure = target?.closest("details");
      if (disclosure) disclosure.open = true;
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const togglePlayback = async () => {
    const media = getPlaybackMedia();
    if (!media || !audioUrl || isResolvingDuration) return;

    if (media.paused) {
      try {
        await media.play();
        setIsPlaying(true);
      } catch { setAudioError("미디어를 재생하지 못했습니다. 다시 시도해주세요."); }
    } else {
      media.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (value: number) => {
    const media = getPlaybackMedia();
    if (!media || !Number.isFinite(value) || isResolvingDuration || duration <= 0) return;
    const nextTime = Math.min(Math.max(value, 0), duration);
    media.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handleSkip = (seconds: number) => {
    const media = getPlaybackMedia();
    if (!media || isResolvingDuration || duration <= 0) return;
    const nextTime = Math.min(Math.max(media.currentTime + seconds, 0), duration || 0);
    media.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handlePlaySilenceSection = async (start: number) => {
    const media = getPlaybackMedia();
    if (!media || !audioUrl || isResolvingDuration || duration <= 0) return;

    const safeStart = Math.min(Math.max(start, 0), Math.max(duration - 0.1, 0));
    media.currentTime = safeStart;
    setCurrentTime(safeStart);
    try {
      await media.play();
      setIsPlaying(true);
    } catch { setAudioError("미디어를 재생하지 못했습니다. 다시 시도해주세요."); }
  };

  const handleSaveEditedTranscript = async () => {
    if (!savedStt || isSavingTranscript) return;

    const trimmed = editedTranscript.trim();
    if (!trimmed) return;

    setIsSavingTranscript(true);
    try {
      let committedAnalysis: TranscriptRecordResponse["analysis"] | null = null;
      let committedQaPairs: unknown[] = [];
      if (savedStt.recordId) {
        const res = await fetch("/api/transcript/update", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            recordId: savedStt.recordId,
            editedText: trimmed,
          }),
        });

        const data = await res.json();

        if (!res.ok || !data.ok) {
          throw new Error(data.error || "수정한 텍스트 저장에 실패했습니다.");
        }
        committedAnalysis = data.data?.analysis ?? null;
        committedQaPairs = data.data?.qaPairs ?? [];
      }

      const updated: SavedStt = {
        ...savedStt,
        transcript: trimmed,
        feedback: undefined,
        qaPairs: committedQaPairs,
        answerSegments: [],
      };
      setSavedStt(updated);
      setAnalyzedTranscript(trimmed);
      feedbackEpochRef.current++;
      setFeedbackLoading(false);
      setRecordAnalysis(committedAnalysis ?? null);
      setRecordVoiceSignals(committedAnalysis ? extractVoiceSignalsFromTranscriptRecord({ analysis: committedAnalysis }) : null);
      setFeedback(null);
      setScoreSnapshot(null);
      automaticFeedbackRunsRef.current.delete(`${effectiveRecordId}:feedback`);
      setFeedbackStageStatus("PENDING");

      const payload = JSON.stringify(updated);
      sessionStorage.setItem(STORAGE_KEY, payload);
      localStorage.setItem(STORAGE_KEY_FALLBACK, payload);

      setFeedbackError("");
      setActiveFillerId(null);
      setIsEditingTranscript(false);
      setScoreRefresh((value) => value + 1);
    } catch (error) {
      console.error(error);
      setFeedbackError("수정한 텍스트를 저장하지 못했습니다.");
    } finally {
      setIsSavingTranscript(false);
    }
  };

  const handleCancelEdit = () => {
    setEditedTranscript(savedStt?.transcript ?? "");
    setIsEditingTranscript(false);
  };

  const handleRetryNonverbal = () => {
    automaticNonverbalRunsRef.current.delete(`${effectiveRecordId}:nonverbal`);
    setNonverbalError("");
    setNonverbalStageStatus("PENDING");
  };

  const handleRetryFeedback = () => {
    automaticFeedbackRunsRef.current.delete(`${effectiveRecordId}:feedback`);
    setFeedbackError("");
    setFeedbackStageStatus("PENDING");
  };

  const restoredRecordId = savedStt?.recordId;
  useEffect(() => {
    if (!effectiveRecordId || restoredRecordId !== effectiveRecordId) return;
    const controller = new AbortController();
    setScoreSnapshot(null);
    setScoreLoadError("");
    void fetch(`/api/records/${encodeURIComponent(effectiveRecordId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("score summary unavailable");
        const data = await response.json() as TranscriptRecordResponse;
        if (!controller.signal.aborted && data.scoreSummary) setScoreSnapshot({ recordId: effectiveRecordId, summary: data.scoreSummary });
      }).catch(() => {
        if (!controller.signal.aborted) setScoreLoadError("점수 요약을 불러오지 못했습니다. 다시 확인해 주세요.");
      });
    return () => controller.abort();
  }, [effectiveRecordId, restoredRecordId, feedbackStageStatus, nonverbalStageStatus, feedbackLoading, scoreRefresh]);

  const analysisComplete = isFeedbackComplete(feedbackStageStatus);
  const narrativeReady = hasNarrativeFeedback(null, feedback);
  const pipelineStages = [
    { label: "미디어 업로드", state: effectiveRecordId ? "완료" : "대기" },
    { label: "음성 인식", state: analysisReady ? "완료" : "대기" },
    { label: "발화 습관 분석", state: !analysisReady || !recordAnalysis || !Object.keys(recordAnalysis).length ? "대기" : recordAnalysis.speakingSpeed?.durationSource === "none" || recordAnalysis.silenceTime?.status === "not_available" ? "부분 완료" : "완료" },
    {
      label: "비언어 표현 분석",
      state:
        nonverbalStageStatus === "SKIPPED"
          ? "오디오 · 건너뜀"
          : nonverbalStageStatus === "COMPLETED"
            ? "완료"
            : nonverbalStageStatus === "FAILED"
              ? "일부 실패"
              : nonverbalStageStatus === "PROCESSING"
                ? "분석 중"
                : "대기",
    },
    {
      label: "AI 종합 피드백",
      state: analysisComplete
        ? feedbackStageStatus === "PARTIAL"
          ? "부분 완료"
          : "완료"
        : feedbackStageStatus === "PROCESSING"
          ? "생성 중"
          : feedbackStageStatus === "FAILED"
            ? "실패"
            : "대기",
    },
  ];

  const headline = recordLoadError ? "기록 불러오기 실패" : uploadPipelineHeadline(pipelineStages);
  const isWorking = feedbackLoading || feedbackStageStatus === "PROCESSING" || nonverbalStageStatus === "PROCESSING";
  const snapshot = scoreSnapshot?.recordId === effectiveRecordId ? scoreSnapshot.summary : null;
  const visibleScoreSummary: DetailScoreSummary | null = snapshot && (isWorking || feedbackStageStatus === "FAILED") ? {
    ...snapshot, state: "hidden", analysisStatus: feedbackStageStatus === "FAILED" ? "FAILED" : "PROCESSING", overall: null,
    message: feedbackStageStatus === "FAILED" ? "분석에 실패해 점수를 공개하지 않습니다. 종합 피드백을 다시 시도해 주세요." : "분석이 진행 중입니다. 완료된 분석 결과를 기준으로 점수를 공개합니다.",
    domains: snapshot.domains.map((domain) => ({ ...domain, score: null, appliedWeight: null, state: "hidden", reason: "분석 완료 후 확인할 수 있어요." })),
  } : snapshot;
  const tabs = [{ id: "answers", label: "답변 확인" }, { id: "speech", label: "말하기 습관" }, { id: "nonverbal", label: "비언어 분석" }, { id: "feedback", label: "종합 피드백" }];
  const storedSpm = measuredNumber(recordAnalysis?.speakingSpeed?.spm);
  const storedWpm = measuredNumber(recordAnalysis?.speakingSpeed?.wpm);
  const measuredSilence = recordAnalysis?.silenceTime?.status === "not_available" ? null : measuredNumber(recordAnalysis?.silenceAnalysis?.silenceStats?.totalSilenceTime ?? recordAnalysis?.silenceTime?.totalSeconds);
  const speedValue = recordAnalysis?.speakingSpeed?.durationSource === "none" || recordAnalysis?.speakingSpeed?.evaluation?.label === "분석 불가" ? null : storedSpm ?? storedWpm;

  return (
    <DashboardLayout active="record">
      <div className={`page-container page-container--dashboard ${styles.page}`}>
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>INTERVIEW ANALYSIS</p>
            <h1>면접 답변 분석</h1>
            <p className={styles.note}>답변을 확인하고, 말하기와 표현 습관을 살펴보세요.</p>
            <p className={styles.fileName}>{savedStt?.fileName}</p>
          </div>
          <div className={styles.headerActions}>
            <span className={styles.status} role="status">{headline}</span>
            {analysisComplete ? <Link
              href={effectiveRecordId ? `/interview-results/${encodeURIComponent(effectiveRecordId)}` : "/interview-results"}
              className={styles.primary} onClick={(event) => { if (isEditingTranscript || isSavingTranscript) event.preventDefault(); }}
              aria-disabled={isEditingTranscript || isSavingTranscript}
            >최종 결과 보기</Link> : <button className={styles.primary} disabled>최종 결과 보기</button>}
            {(isEditingTranscript || isSavingTranscript) && <p className={styles.note}>텍스트 수정을 저장하거나 취소한 뒤 이동해 주세요.</p>}
          </div>
        </header>
        <UploadStepper current={3} complete={analysisComplete} />
        {recordLoadError && <p className={styles.error} role="alert">{recordLoadError}</p>}

        {visibleScoreSummary ? <ScoreSummary summary={visibleScoreSummary} /> : <section className={styles.scoreLoading} aria-label="면접 점수 요약">
          <h2>점수 요약</h2><p className={styles.note}>{scoreLoadError || (recordLoadError || !effectiveRecordId ? "면접 기록을 불러온 뒤 점수를 확인할 수 있어요." : "저장된 분석 결과의 점수와 산출 근거를 확인하고 있어요.")}</p>
          {scoreLoadError && <button type="button" className={styles.textButton} onClick={() => setScoreRefresh((value) => value + 1)}>점수 요약 다시 확인</button>}
        </section>}

        <section className={styles.pipeline} aria-label="분석 진행 상태">
          <div className={styles.pipelineHeading}><h2>분석 진행 상태</h2><span className={styles.note}>{headline}</span></div>
          <ul className={styles.stages}>{[...pipelineStages].sort((a, b) => {
            const priority = (state: string) => state.includes("실패") ? 0 : state === "분석 중" || state === "생성 중" ? 1 : state === "부분 완료" || state === "대기" ? 2 : 3;
            return priority(a.state) - priority(b.state);
          }).map((stage) => <li key={stage.label} data-state={stage.state.includes("실패") ? "failed" : stage.state.includes("중") ? "active" : "idle"}>
            <span>{stage.label}</span><strong>{stage.state}</strong>
          </li>)}</ul>
          {(nonverbalError || feedbackError) && <div className={styles.errors} role="alert">
            {nonverbalError && <p>{nonverbalError}</p>}{feedbackError && <p>{feedbackError}</p>}
          </div>}
          <div className={styles.retry}>
            {nonverbalStageStatus === "FAILED" && isVideoFile && <button type="button" onClick={handleRetryNonverbal}>비언어 분석 다시 시도</button>}
            {feedbackStageStatus === "FAILED" && <button type="button" onClick={handleRetryFeedback}>종합 피드백 다시 시도</button>}
          </div>
        </section>

        <div className={styles.tabs} role="tablist" aria-label="면접 분석 내용">
          {tabs.map((tab, index) => <button key={tab.id} type="button" role="tab" id={`analysis-tab-${tab.id}`}
            aria-selected={activeTab === tab.id} aria-controls={`analysis-panel-${tab.id}`} tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)} onKeyDown={(event) => {
              const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
              if (next === null) return;
              event.preventDefault(); setActiveTab(tabs[next].id); document.getElementById(`analysis-tab-${tabs[next].id}`)?.focus();
            }}>{tab.label}</button>)}
        </div>

        <section className={styles.panel} role="tabpanel" id="analysis-panel-answers" aria-labelledby="analysis-tab-answers" hidden={activeTab !== "answers"}>
        <div className={styles.answers}>
          <section className={styles.player}>
            <h2 className="text-[17px] font-bold leading-[22px] text-black sm:text-[20px] sm:font-semibold sm:leading-[24px]">
              업로드한 답변 재생
            </h2>

            <div className={styles.media}>
              {isVideoFile ? (
                <video
                  ref={videoPlayerRef}
                  src={audioUrl || undefined}
                  crossOrigin={isRemoteMediaUrl ? "anonymous" : undefined}
                  preload="metadata"
                  playsInline
                  className="mx-auto max-h-[340px] w-auto max-w-full rounded-[12px] bg-black object-contain"
                  onLoadedMetadata={(e) => updatePlaybackDuration(e.currentTarget)}
                  onDurationChange={(e) => updatePlaybackDuration(e.currentTarget)}
                  onTimeUpdate={(e) => updatePlaybackTime(e.currentTarget)}
                  onEnded={(e) => finishPlayback(e.currentTarget)}
                  onPause={() => setIsPlaying(false)}
                  onPlay={() => setIsPlaying(true)}
                />
              ) : (
                <audio
                  ref={audioPlayerRef}
                  src={audioUrl || undefined}
                  preload="metadata"
                  className="w-full"
                  onLoadedMetadata={(e) => updatePlaybackDuration(e.currentTarget)}
                  onDurationChange={(e) => updatePlaybackDuration(e.currentTarget)}
                  onTimeUpdate={(e) => updatePlaybackTime(e.currentTarget)}
                  onEnded={(e) => finishPlayback(e.currentTarget)}
                  onPause={() => setIsPlaying(false)}
                  onPlay={() => setIsPlaying(true)}
                />
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:mt-5 sm:gap-4">
                <button
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-action-primary text-[13px] text-action-text disabled:opacity-50 sm:h-[54px] sm:w-[54px] sm:text-base enabled:hover:bg-action-hover"
                  type="button"
                  aria-label={isPlaying ? "일시정지" : "재생"}
                  onClick={togglePlayback}
                  disabled={!audioUrl || isResolvingDuration}
                >
                  {isPlaying ? "❚❚" : "▶"}
                </button>

                <button
                  type="button"
                  onClick={() => handleSkip(-5)}
                  disabled={!audioUrl || isResolvingDuration || duration <= 0}
                  className="rounded-[10px] border border-action-secondary bg-action-secondary px-3 py-2 text-[13px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80 disabled:opacity-50"
                >
                  -5초
                </button>

                <button
                  type="button"
                  onClick={() => handleSkip(5)}
                  disabled={!audioUrl || isResolvingDuration || duration <= 0}
                  className="rounded-[10px] border border-action-secondary bg-action-secondary px-3 py-2 text-[13px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80 disabled:opacity-50"
                >
                  +5초
                </button>

                <p className="ml-auto text-[12px] font-medium text-[#676767] sm:ml-0 sm:text-[18px]">
                  {formatTime(currentTime)} / {isResolvingDuration ? "길이 확인 중" : duration > 0 ? formatTime(duration) : "--:--"}
                </p>
              </div>

              <div className="mt-4">
                <input
                  type="range"
                  aria-label="재생 위치"
                  min={0}
                  max={duration || 1}
                  step="any"
                  value={Math.min(currentTime, duration)}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  disabled={!audioUrl || isResolvingDuration || duration <= 0}
                  className="h-2 w-full cursor-pointer appearance-none rounded-full bg-[#D9D9D9] accent-[#00BC7C] disabled:opacity-50"
                />
              </div>
            </div>

            {audioError && <p className="mt-3 text-sm text-[#B42318]">{audioError}</p>}

            {!audioUrl && !audioError && (
              <p className="mt-3 text-sm text-[#676767]">
                업로드한 파일이 없습니다. 먼저 음성 또는 영상 업로드를 진행해 주세요.
              </p>
            )}

            <video
              ref={analysisVideoRef}
              src={isVideoFile ? audioUrl || undefined : undefined}
              crossOrigin={isRemoteMediaUrl ? "anonymous" : undefined}
              preload="metadata"
              playsInline
              className="hidden"
            />
          </section>

          <section
            ref={sttRef}
            className={styles.answerList}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-[18px] font-semibold text-[#173B31]">질문별 답변 원문</p>
                <p className="mt-1 text-[14px] leading-6 text-[#6B7F76]">
                  자동 분류된 답변을 질문별로 확인할 수 있습니다. 빨간색은 간투어입니다.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!isEditingTranscript ? (
                  <button
                    type="button"
                    onClick={() => setIsEditingTranscript(true)}
                    className="whitespace-nowrap rounded-[10px] bg-action-primary px-4 py-2 text-sm font-semibold text-action-text enabled:hover:bg-action-hover"
                  >
                    전체 텍스트 수정
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleSaveEditedTranscript}
                      disabled={isSavingTranscript || !editedTranscript.trim()}
                      className="rounded-[10px] bg-action-primary px-4 py-2 text-sm font-semibold text-action-text enabled:hover:bg-action-hover"
                    >
                      {isSavingTranscript ? "저장 중…" : "수정 저장"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      disabled={isSavingTranscript}
                      className="rounded-[10px] border border-action-secondary bg-action-secondary px-4 py-2 text-sm font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80"
                    >
                      수정 취소
                    </button>
                  </>
                )}
              </div>
            </div>

            {!isEditingTranscript ? (
              <div className="mt-5 space-y-4">
                {questionAnswerSections.map((item) => {
                  return (
                    <div
                      key={item.id}
                      className={styles.answer}
                    >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 sm:max-w-[78%]">
                        <p className="text-[12px] font-semibold tracking-[0.08em] text-[#6B7F76]">
                          {item.label}
                        </p>
                        <p className="mt-2 text-[18px] font-semibold leading-8 text-[#173B31]">
                          {item.question}
                        </p>
                      </div>

                      <span
                        className={[
                          "inline-flex shrink-0 self-start rounded-full px-3 py-1.5 text-[12px] font-semibold",
                          item.hasAnswer
                            ? "bg-[#EAF8F1] text-[#156B4A]"
                            : "bg-[#F4F6F5] text-[#6B7F76]",
                        ].join(" ")}
                      >
                        {item.skipped ? "건너뜀 · 감점 없음" : item.hasAnswer ? "연결됨" : "미연결"}
                      </span>
                    </div>

                    <div className={styles.answerText}>
                      {item.hasAnswer ? (
                        <details className={styles.transcript} open={item.answerText.length <= 500}>
                          <summary>답변 원문 {item.answerText.length > 500 ? "펼쳐 읽기" : "보기"}</summary>
                          <div className="whitespace-pre-wrap text-[15px] leading-8 text-[#334E45]">
                          {item.tokens.map((token, index) => {
                            const selected = token.fillerId && activeFillerId === token.fillerId;
                            const isFiller = Boolean(token.fillerId);

                            return (
                              <span
                                key={token.id}
                                id={token.fillerId ? `stt-${token.fillerId}` : undefined}
                                className={[
                                  "scroll-mt-24 rounded-[10px] transition-colors",
                                  selected
                                    ? "bg-[#FDEAE7] px-2 py-1 font-semibold text-[#8F1D14] ring-2 ring-[#E7B5AD]"
                                    : isFiller
                                      ? "bg-[#FFF1ED] px-2 py-1 font-semibold text-[#B42318]"
                                      : "",
                                ].join(" ")}
                              >
                                {token.text}
                                {index < item.tokens.length - 1 ? " " : ""}
                              </span>
                            );
                          })}
                        </div></details>
                      ) : (
                        <p className="text-[15px] leading-7 text-[#6B7F76]">
                          {item.skipped ? "추가 질문을 건너뛰었습니다. 점수에는 반영하지 않습니다." : "연결된 답변이 아직 없습니다."}
                        </p>
                      )}
                    </div>
                    {item.answerStartTime !== null && !item.skipped ? (
                      <button type="button" onClick={() => void handlePlaySilenceSection(item.answerStartTime!)} disabled={!audioUrl || isResolvingDuration || duration <= 0} className="mt-3 rounded-[10px] border border-action-secondary bg-action-secondary px-3 py-2 text-[12px] font-semibold text-action-primary transition enabled:hover:bg-action-secondary/80 disabled:opacity-50">
                        {formatTime(item.answerStartTime)}부터 답변 재생
                      </button>
                    ) : null}
                  </div>
                );
              })}

              {questionAnswerSections.length === 0 && (
                <div className="rounded-[18px] border border-dashed border-[#D9E2DD] bg-white px-5 py-5 text-[14px] text-[#6B7F76]">
                  선택한 질문 정보가 없습니다.
                </div>
              )}
              </div>
            ) : (
              <textarea
                aria-label="전체 답변 원문 수정"
                disabled={isSavingTranscript}
                value={editedTranscript}
                onChange={(e) => setEditedTranscript(e.target.value)}
                className="mt-4 min-h-[180px] w-full rounded-[20px] border border-[#DADADA] bg-white px-4 py-4 text-[14px] leading-[220%] text-[#436559] outline-none"
                placeholder="STT 결과를 직접 수정해 주세요."
              />
            )}
          </section>
        </div>

        </section>

        <section className={styles.panel} role="tabpanel" id="analysis-panel-speech" aria-labelledby="analysis-tab-speech" hidden={activeTab !== "speech"}>
          <div className={styles.section}>
            <h2>말하기 습관 요약</h2>
            {!analysisReady ? <p className={styles.note}>음성 인식 결과를 기다리고 있어요.</p> : <>
              <p className={styles.copy}>{recordAnalysis?.speakingSpeed?.evaluation?.message || "저장된 말하기 지표와 텍스트에서 탐지한 필러를 확인해 보세요."}</p>
              <p className={styles.note}>필러는 STT 텍스트에서 탐지합니다. 말하기 속도와 침묵은 저장된 분석값이며, 음성 구간 분석 여부에 따라 추정값이 포함될 수 있어요. 측정값이 없으면 표시하지 않습니다.</p>
              <dl className={styles.metrics}>
                <div><dt>말하기 속도</dt><dd>{speedValue === null ? "측정 정보 없음" : `${speedValue} ${storedSpm !== null ? "SPM" : "WPM"}`}</dd><p className={styles.note}>{recordAnalysis?.speakingSpeed?.durationSource === "estimated" ? "텍스트 기반 시간 추정" : recordAnalysis?.speakingSpeed?.durationSource === "segments" ? "음성 인식 구간 시간 기준" : "측정 방식 확인 필요"} · {recordAnalysis?.speakingSpeed?.evaluation?.label || "저장된 분석값"}{recordAnalysis?.speakingSpeed?.recommendedRange ? ` · 기준 ${formatSpeechRange(recordAnalysis.speakingSpeed.recommendedRange, storedSpm !== null ? "SPM" : "WPM")}` : ""}</p></div>
                <div><dt>침묵 시간</dt><dd>{measuredSilence === null ? "미측정" : `${round1(measuredSilence)}초`}</dd><p className={styles.note}>{measuredSilence === null ? "음성 구간 정보 부족" : "저장된 음성 인식 구간의 간격 기준"}</p></div>
                <div><dt>필러 횟수</dt><dd>{analysisMetrics.fillerCount}회</dd><p className={styles.note}>STT 텍스트 기반 탐지</p></div>
              </dl>
            </>}
          </div>
          <div className={styles.section}>
            <h2>자주 사용한 필러</h2>
            <div className={styles.fillerSummary}>{analysisMetrics.topFillers.map((item) => <span key={item.word}>{item.word} <strong>{item.count}회</strong></span>)}</div>
            <p className={styles.note}>항목을 선택하면 답변 원문의 해당 표현으로 이동합니다. 단어별 재생 시각은 제공되지 않습니다.</p>
            {detectedFillers.length ? <details className={styles.disclosure}><summary>탐지 위치 보기 · {detectedFillers.length}개</summary><div className={styles.fillerList}>
              {detectedFillers.map((filler) => <button key={filler.id} type="button" onClick={() => handleFillerClick(filler.id)}>{filler.word} <span>{filler.time}</span></button>)}
            </div></details> : <p className={styles.note}>{analysisReady ? "탐지된 필러가 없습니다." : "음성 인식 완료 후 확인할 수 있어요."}</p>}
          </div>
          <div className={styles.section}><h2>침묵 구간</h2>
            {silenceSections.length ? <ul className={styles.list}>{silenceSections.map((section, index) => <li key={`${section.start}-${index}`}>
              <button type="button" className={styles.textButton} onClick={() => void handlePlaySilenceSection(section.start)} disabled={!audioUrl || isResolvingDuration || duration <= 0}>{formatTime(section.start)}–{formatTime(section.end)} 재생</button> · {round1(section.duration)}초
            </li>)}</ul> : <p className={styles.note}>{measuredSilence === null ? "저장된 침묵 구간 정보가 없습니다." : "표시할 침묵 구간이 없습니다."}</p>}
          </div>
          <div className={styles.section}><h2>먼저 보완할 행동</h2><p className={styles.copy}>{analysisReady && speedValue !== null ? voiceHabitCopy.priority : "분석 결과가 준비되면 보완 안내를 확인할 수 있어요."}</p></div>
        </section>

        <section className={styles.panel} role="tabpanel" id="analysis-panel-nonverbal" aria-labelledby="analysis-tab-nonverbal" hidden={activeTab !== "nonverbal"}>
          <div className={styles.section}><h2>비언어 종합 요약</h2>
            {mediaAvailability === "checking" && <p className={styles.note}>저장된 미디어를 확인하고 있어요.</p>}
            {mediaKind === "audio" && <p className={styles.note}>오디오 파일은 비언어 분석을 건너뜁니다.</p>}
            {mediaAvailability === "unavailable" && <p className={styles.note}>저장된 영상 미디어를 확인할 수 없습니다.</p>}
            {nonverbalError && <p className={styles.error}>{nonverbalError}</p>}
            {isAnalyzingNonverbal && <p className={styles.note} role="status">영상에서 비언어 표현을 분석하고 있어요.{nonverbalProgress ? ` ${formatTime(nonverbalProgress.elapsedVideoSeconds)} / ${formatTime(nonverbalProgress.totalVideoSeconds)}` : ""}</p>}
            {!nonverbalResult ? <p className={styles.note}>{nonverbalStageStatus === "FAILED" ? "비언어 분석에 실패했습니다. 다시 시도해 주세요." : mediaKind === "audio" ? "비언어 영역은 종합점수에서 제외됩니다." : "비언어 분석 결과를 준비하고 있습니다."}</p> : <>
              <p className={styles.copy}>{nonverbalOverallInterpretation}</p>
              <FacialObservationDetails summary={nonverbalResult.liveFacialObservations} />
              <p className={styles.rawScore}>비언어 분석 원점수 <strong>{nonverbalResult.overallScore === null ? "미측정" : `${Math.round(nonverbalResult.overallScore)}점`}</strong></p>
              <p className={styles.note}>종합점수에 반영된 비언어 영역 점수와 비중은 상단 점수 요약에서 확인해 주세요.</p>
              {nonverbalResult.overallConfidence < 0.5 && <p className={styles.warning}>신뢰도가 부족해 비언어 점수는 종합점수에서 제외됩니다. 아래 결과는 참고용으로 확인해 주세요.</p>}
              <p className={styles.note}>시선은 눈동자 추적이 아닌 머리 방향 기반 추정입니다. 관측이 제한된 항목은 미측정으로 표시합니다.</p>
              <div className={styles.nonverbalAreas}>
                {[
                  { title: "표정·얼굴", score: nonverbalResult.expressionScore, status: nonverbalResult.expressionStatus },
                  { title: "시선·고개", score: nonverbalResult.gazeHeadScore, status: nonverbalResult.gazeHeadStatus },
                  { title: "자세", score: nonverbalResult.postureScore, status: nonverbalResult.postureStatus },
                  { title: "손동작·제스처", score: nonverbalResult.gestureScore, status: nonverbalResult.gestureStatus },
                ].map((area) => <div key={area.title}><h3>{area.title}</h3><strong>{area.status !== "available" || area.score === null ? "미측정 · 관측 제한" : `${Math.round(area.score)}점`}</strong></div>)}
              </div>
              <div className={styles.insights}>{nonverbalInsights.map((insight) => <div key={insight.title}><h3>{insight.title}</h3><p className={styles.copy}>{insight.description}</p></div>)}</div>
              <details className={styles.disclosure}><summary>측정 근거 보기</summary>
                <p className={styles.note}>샘플 {nonverbalResult.sampledFrames}개 · 처리 {nonverbalResult.processedFrames}개 · 분석 {nonverbalResult.analyzedFrames}개 · 실패 {nonverbalResult.failedFrames}개</p>
                <p className={styles.note}>신뢰도 {formatPercent(nonverbalResult.overallConfidence)} · 분석 길이 {formatTime(nonverbalResult.durationSeconds)}</p>
                <p className={styles.note}>얼굴 {formatPercent(nonverbalResult.faceDetectionRatio)} · 자세 {formatPercent(nonverbalResult.poseDetectionRatio)} · 손 {formatPercent(nonverbalResult.handDetectionRatio)} 관측</p>
                {nonverbalSavedId && <p className={styles.note}>저장된 분석 ID: {nonverbalSavedId}</p>}
              <div className="mt-5 grid gap-4 xl:grid-cols-2">
                <NonverbalMetricGroup
                  title="A. 표정/얼굴"
                  score={nonverbalResult.expressionScore}
                  metrics={[
                    {
                      label: "smileRatio (미소 비율)",
                      value: formatPercent(nonverbalResult.smileRatio),
                    },
                    {
                      label: "neutralFaceRatio (무표정 비율)",
                      value: formatPercent(nonverbalResult.neutralFaceRatio),
                    },
                    { label: "blinkCount (눈 깜빡임)", value: `${nonverbalResult.blinkCount}회` },
                    {
                      label: "tensionHintScore (긴장 참고)",
                      value: `${Math.round(nonverbalResult.tensionHintScore)}점`,
                    },
                  ]}
                />
                <NonverbalMetricGroup
                  title="B. 시선/고개"
                  score={nonverbalResult.gazeHeadScore}
                  metrics={[
                    {
                      label: "forwardGazeRatio (정면 응시)",
                      value: formatPercent(nonverbalResult.forwardGazeRatio),
                    },
                    {
                      label: "gazeAwayCount (시선 이탈)",
                      value: `${nonverbalResult.gazeAwayCount}회`,
                    },
                    { label: "nodCount (끄덕임)", value: `${nonverbalResult.nodCount}회` },
                    {
                      label: "headShakeCount (좌우 흔들림)",
                      value: `${nonverbalResult.headShakeCount}회`,
                    },
                  ]}
                />
                <NonverbalMetricGroup
                  title="C. 자세"
                  score={nonverbalResult.postureScore}
                  metrics={[
                    {
                      label: "postureStability (자세 안정성)",
                      value: `${Math.round(nonverbalResult.postureStability)}점`,
                    },
                    {
                      label: "bodySwayScore (상체 흔들림)",
                      value: `${Math.round(nonverbalResult.bodySwayScore)}점`,
                    },
                    {
                      label: "shoulderBalanceScore (어깨 균형)",
                      value: `${Math.round(nonverbalResult.shoulderBalanceScore)}점`,
                    },
                    {
                      label: "slouchHintScore (구부정 참고)",
                      value: `${Math.round(nonverbalResult.slouchHintScore)}점`,
                    },
                  ]}
                />
                <NonverbalMetricGroup
                  title="D. 손동작/제스처"
                  score={nonverbalResult.gestureScore}
                  metrics={[
                    {
                      label: "handVisibilityRatio (손 관측 비율)",
                      value: formatPercent(nonverbalResult.handVisibilityRatio),
                    },
                    {
                      label: "handMovementScore (손동작 크기/빈도)",
                      value: `${Math.round(nonverbalResult.handMovementScore)}점`,
                    },
                    {
                      label: "selfTouchCount (얼굴/머리 접촉)",
                      value: `${nonverbalResult.selfTouchCount}회`,
                    },
                    {
                      label: "overGestureHintScore (과도 제스처 참고)",
                      value: `${Math.round(nonverbalResult.overGestureHintScore)}점`,
                    },
                  ]}
                />
              </div>

              <div className="mt-4">
                <NonverbalMetricGroup
                  title="음성 안정 참고값 (정식 음성 영역 점수와 다름)"
                  score={nonverbalResult.voiceScore}
                  metrics={[
                    {
                      label: "speakingRate (말속도)",
                      value: `${nonverbalResult.speakingRate} SPM`,
                    },
                    {
                      label: "pauseRatio (침묵 비율)",
                      value: formatPercent(nonverbalResult.pauseRatio),
                    },
                    {
                      label: "fillerWordCount (추임새)",
                      value: `${nonverbalResult.fillerWordCount}회`,
                    },
                    {
                      label: "voiceStabilityHint (음성 안정 참고)",
                      value: `${Math.round(nonverbalResult.voiceStabilityHint)}점`,
                    },
                  ]}
                  helper="음성 항목은 STT 분석 결과(말속도/무음/필러)를 참고 지표로 결합했습니다."
                />
              </div>


              </details>
            </>}
            {isAnalyzingNonverbal && nonverbalProgress && <details className={styles.disclosure}><summary>처리 현황 보기</summary><p className={styles.note}>샘플 {nonverbalProgress.sampledFrames}개 · 처리 {nonverbalProgress.processedFrames}개 · 분석 {nonverbalProgress.analyzedFrames}개 · 실패 {nonverbalProgress.failedFrames}개 · {nonverbalProgress.samplingFps}fps</p><p className={styles.note}>얼굴 {nonverbalProgress.faceDetectedFrames}개 · 자세 {nonverbalProgress.poseDetectedFrames}개 · 손 {nonverbalProgress.handDetectedFrames}개 감지</p></details>}
          </div>
        </section>

        <section className={styles.panel} role="tabpanel" id="analysis-panel-feedback" aria-labelledby="analysis-tab-feedback" hidden={activeTab !== "feedback"}>
          <div className={styles.section}><h2>전체 피드백</h2>
            {feedbackLoading || feedbackStageStatus === "PROCESSING" ? <p className={styles.note} role="status">종합 피드백을 생성하고 있어요.</p> : feedbackError || feedbackStageStatus === "FAILED" ? <p className={styles.error}>{feedbackError || "피드백 생성에 실패했습니다. 분석 진행 상태에서 다시 시도해 주세요."}</p> : !feedback || !narrativeReady ? <p className={styles.note} role="status">{feedback ? "점수 분석과 별도로 답변에 대한 상세 피드백 생성을 준비하고 있어요." : "음성 인식과 분석 결과를 기다리고 있어요."}</p> : <>
              {(feedback.generationSource === "rules" || Boolean(feedback.generationMessage)) && <p className={styles.warning}>{feedback.generationMessage || "일부 AI 분석을 완료하지 못해 규칙 기반 피드백을 제공합니다."}</p>}
              <p className={styles.copy}>{feedback.summary || "저장된 전체 피드백이 없습니다."}</p>
            </>}
          </div>
          {!feedbackLoading && feedbackStageStatus !== "PROCESSING" && feedbackStageStatus !== "FAILED" && !feedbackError && feedback && narrativeReady && <>
            <div className={styles.section}><h2>잘한 점</h2>{feedback.strengths.length ? <ul className={styles.list}>{feedback.strengths.map((item, i) => <li key={i}>{item}</li>)}</ul> : <p className={styles.note}>저장된 강점 피드백이 없습니다.</p>}</div>
            <div className={styles.section}><h2>우선 보완할 점</h2>{feedback.improvements.length ? <ol className={styles.list}>{feedback.improvements.map((item, i) => <li key={i}>{item}</li>)}</ol> : <p className={styles.note}>저장된 보완점 피드백이 없습니다.</p>}</div>
            <div className={styles.section}><h2>다음 답변에서 실천할 행동</h2>{feedback.nextActions.length ? <ul className={styles.list}>{feedback.nextActions.map((item, i) => <li key={i}>{item}</li>)}</ul> : <p className={styles.note}>저장된 다음 연습 안내가 없습니다.</p>}
              {feedback.example && <details className={styles.disclosure}><summary>답변 예시 보기</summary><p className={styles.copy}>{feedback.example}</p></details>}
            </div>
          </>}
        </section>
      </div>
    </DashboardLayout>
  );
}

type BackgroundProgress = {
  status: "queued" | "processing" | "needs_review" | "completed" | "failed";
  stage: "transcription" | "matching" | "nonverbal" | "feedback";
  fileName: string;
  hasVideo: boolean;
  elapsedSeconds?: number;
};

function BackgroundAnalysisScreen({ recordId }: { recordId: string }) {
  const [progress, setProgress] = useState<BackgroundProgress | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const id = encodeURIComponent(recordId);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        const response = await fetch(`/api/interview/upload-analysis?recordId=${id}`, {
          cache: "no-store", signal: controller.signal,
        });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !data.ok) throw new Error("분석 상태를 불러오지 못했습니다.");
        setProgress(data);
        setError("");
        if (data.status === "queued" || data.status === "processing") timer = setTimeout(check, 3000);
      } catch {
        if (!controller.signal.aborted) setError("진행 상태를 확인할 수 없습니다. 다시 확인해 주세요.");
      }
    };
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, refresh]);

  async function retry() {
    setRetrying(true);
    try {
      const response = await fetch("/api/interview/upload-analysis", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId, action: "retry" }),
      });
      if (!response.ok) throw new Error();
      setError("");
      setRefresh(value => value + 1);
    } catch {
      setError("분석을 다시 시작하지 못했습니다. 진행 상태를 다시 확인해 주세요.");
    } finally {
      setRetrying(false);
    }
  }

  const stages = [
    { id: "upload", label: "미디어 업로드" },
    { id: "transcription", label: "음성 인식 및 발화 분석" },
    { id: "matching", label: "질문과 답변 연결" },
    { id: "review", label: "답변 연결 확인" },
    ...(progress?.hasVideo ? [{ id: "nonverbal", label: "비언어 표현 분석" }] : []),
    { id: "feedback", label: "AI 종합 피드백" },
  ];
  const complete = progress?.status === "completed";
  const review = progress?.status === "needs_review";
  const failed = progress?.status === "failed";
  const currentStage = review ? "review" : progress?.stage;
  const finished = complete ? stages.length : Math.max(0, stages.findIndex(stage => stage.id === currentStage));
  const stageEstimates = { transcription: 60, matching: 45, nonverbal: 180, feedback: 90 };
  const estimate = progress ? stageEstimates[progress.stage] : 0;
  const elapsed = progress?.elapsedSeconds ?? 0;
  const remainingMinutes = Math.ceil((estimate - elapsed) / 60);
  const timing = progress?.status === "queued" ? "작업 시작 대기 중"
    : progress?.status !== "processing" ? ""
    : remainingMinutes <= 0 ? "현재 단계가 예상보다 오래 걸리고 있습니다."
    : `현재 단계 예상 남은 시간 · 약 ${remainingMinutes}분`;
  const headline = complete ? "면접 분석 완료" : review ? "답변 연결 확인 필요" : failed ? "분석 재시도 필요" : progress ? "서버에서 면접 분석 진행 중" : "분석 상태 확인 중";

  return (
    <DashboardLayout active="record">
      <div className={`page-container page-container--dashboard ${styles.page}`}>
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>INTERVIEW ANALYSIS</p>
            <h1>면접 답변 분석</h1>
            <p className={styles.note}>분석은 서버에서 진행됩니다. 이 탭을 닫아도 면접 결과에서 다시 확인할 수 있습니다.</p>
            <p className={styles.fileName}>{progress?.fileName}</p>
          </div>
          <div className={styles.headerActions}>
            <span className={styles.status} role="status">{headline}</span>
            {review ? <Link className={styles.primary} href={`/record/upload/step2?reviewRecordId=${id}`}>답변 연결 확인</Link>
              : complete ? <Link className={styles.primary} href={`/interview-results/${id}`}>최종 결과 보기</Link>
              : <Link className={styles.textButton} href="/interview-results">면접 결과 목록</Link>}
          </div>
        </header>
        <UploadStepper current={3} complete={complete} />
        <section className={styles.pipeline} aria-label="분석 진행 상태">
          <div className={styles.pipelineHeading}>
            <h2>분석 진행 상태</h2>
            {timing && <span className={styles.note}>{timing}</span>}
          </div>
          {progress && <>
            <div className={styles.stageTrack} aria-hidden="true">
              {stages.map((stage, index) => (
                <span key={stage.id} data-state={index < finished ? "done" : index === finished && !failed ? "active" : "waiting"} />
              ))}
            </div>
            <ol className={styles.stages}>{stages.map((stage, index) => (
              <li key={stage.id} data-state={index !== finished ? "idle" : failed ? "failed" : "active"}>
                <span>{stage.label}</span>
                <strong>{index < finished ? "완료" : index > finished ? "대기" : failed ? "실패" : review ? "확인 필요" : progress.status === "queued" ? "처리 대기" : "진행 중"}</strong>
              </li>
            ))}</ol>
          </>}
          {error && <p className={styles.error} role="alert">{error}</p>}
          <div className={styles.retry}>
            {failed && <button type="button" disabled={retrying} onClick={retry}>실패한 단계부터 다시 시도</button>}
            {error && <button type="button" onClick={() => setRefresh(value => value + 1)}>진행 상태 다시 확인</button>}
          </div>
        </section>
      </div>
    </DashboardLayout>
  );
}

function UploadAnalysisEntry() {
  const recordId = useSearchParams().get("backgroundRecordId");
  return recordId ? <BackgroundAnalysisScreen key={recordId} recordId={recordId} /> : <UploadStep3Content />;
}

export default function UploadStep3Page() {
  return (
    <Suspense fallback={<div>로딩 중입니다...</div>}>
      <UploadAnalysisEntry />
    </Suspense>
  );
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const mm = Math.floor(total / 60);
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function toFiniteNumber(value: unknown) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function normalizeSilenceSections(value: unknown): SilenceSection[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item): SilenceSection | null => {
      if (!item || typeof item !== "object") return null;
      const source = item as {
        start?: unknown;
        end?: unknown;
        duration?: unknown;
        type?: unknown;
      };
      const start = toFiniteNumber(source.start);
      const end = toFiniteNumber(source.end);
      const duration = toFiniteNumber(source.duration);

      if (start === null || end === null || duration === null) return null;

      const section: SilenceSection = {
        start,
        end,
        duration,
      };

      if (typeof source.type === "string") {
        section.type = source.type;
      }

      return section;
    })
    .filter((item): item is SilenceSection => Boolean(item));
}

function parseSpeedRange(value: string) {
  const numbers = value.match(/\d+(?:\.\d+)?/g)?.map(Number).filter(Number.isFinite) ?? [];
  const min = numbers[0] ?? 150;
  const max = numbers[1] ?? numbers[0] ?? 180;

  return {
    min: Math.min(min, max),
    max: Math.max(min, max),
  };
}

function createSpeechChunks(words: string[], sentenceCount: number) {
  if (words.length === 0) return [];

  const desiredChunkCount = Math.min(6, Math.max(3, sentenceCount || 1));
  const chunkSize = Math.max(1, Math.ceil(words.length / desiredChunkCount));
  const chunks: Array<{ words: string[] }> = [];

  for (let index = 0; index < words.length; index += chunkSize) {
    chunks.push({
      words: words.slice(index, index + chunkSize),
    });
  }

  return chunks;
}

function NonverbalMetricGroup({
  title,
  score,
  metrics,
  helper,
}: {
  title: string;
  score: number | null;
  metrics: Array<{ label: string; value: string }>;
  helper?: string;
}) {
  return (
    <div className="rounded-[18px] border border-[#DDE9E2] bg-[linear-gradient(180deg,#FFFFFF_0%,#F7FBF9_100%)] px-5 py-4 shadow-[0_10px_24px_rgba(15,23,42,0.04)]">
      <div className="flex items-end justify-between gap-3">
        <p className="text-[14px] font-semibold tracking-[-0.01em] text-[#173B31]">{title}</p>
        <p className="text-[24px] font-bold leading-none tracking-[-0.03em] text-[#173B31]">
          {typeof score === "number" ? `${Math.round(score)}점` : "분석 불가"}
        </p>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {metrics.map((item) => (
          <div
            key={`${title}-${item.label}`}
            className="rounded-[12px] border border-[#E0ECE6] bg-white px-3 py-2"
          >
            <p className="text-[11px] font-semibold text-[#6B7F76]">{item.label}</p>
            <p className="mt-1 text-[15px] font-semibold text-[#173B31]">{item.value}</p>
          </div>
        ))}
      </div>
      {helper ? <p className="mt-3 text-[12px] text-[#6B7F76]">{helper}</p> : null}
    </div>
  );
}

function formatPercent(value: number) {
  return `${Math.round((value || 0) * 100)}%`;
}

function uniqueTrimmedStrings(values: unknown[]) {
  const seen = new Set<string>();

  return values
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => {
      if (!item) return false;
      if (seen.has(item)) return false;
      seen.add(item);
      return true;
    });
}

function normalizeAnswerSegments(value: SavedStt["answerSegments"]): AnswerSegment[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item, index) => ({
      id: typeof item?.id === "string" && item.id.trim() ? item.id.trim() : `seg-${index + 1}`,
      transcript: typeof item?.transcript === "string" ? item.transcript.trim() : "",
      matchedQuestionIndex:
        typeof item?.matchedQuestionIndex === "number" ? item.matchedQuestionIndex : -1,
    }))
    .filter((item) => item.transcript);
}

function normalizeSegmentsToSingleQuestion(
  segments: AnswerSegment[],
  questionCount: number
): AnswerSegment[] {
  if (questionCount <= 0) return [];

  const availableIndexes = Array.from({ length: questionCount }, (_, index) => index);

  return segments
    .map((segment, index) => ({
      id: segment.id || `seg-${index + 1}`,
      transcript: segment.transcript.trim(),
      matchedQuestionIndex: segment.matchedQuestionIndex,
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

function buildVoiceHabitCopy(
  metrics: {
    averageSpeechRate: number;
    fillerCount: number;
    longSilenceCount: number;
    silenceRatio: number;
    topFillers: Array<{ word: string; count: number }>;
    speakingSpeedMessage: string;
    recommendedSpeedRange: string;
  },
  recommendedRange: { min: number; max: number }
): VoiceHabitCopy {
  const rate = Math.max(0, Math.round(metrics.averageSpeechRate || 0));
  const fillerCount = Math.max(0, Math.round(metrics.fillerCount || 0));
  const longSilenceCount = Math.max(0, Math.round(metrics.longSilenceCount || 0));
  const silencePercent = Math.max(0, Math.round((metrics.silenceRatio || 0) * 100));
  const topFiller = metrics.topFillers[0];

  if (rate === 0) {
    return {
      headline: "아직 전달 습관을 정리할 발화 데이터가 충분하지 않습니다.",
      detail: "STT 원문과 음성 구간이 준비되면 말속도, 무음, 필러 패턴을 자동으로 요약합니다.",
      priority: "먼저 업로드된 답변의 STT 결과를 확인해 주세요.",
    };
  }

  const speedState =
    rate < recommendedRange.min ? "slow" : rate > recommendedRange.max ? "fast" : "stable";
  const headlineParts = [`말속도 ${rate}단어/분`];

  if (longSilenceCount > 0) {
    headlineParts.push(`긴 무음 ${longSilenceCount}회`);
  }

  if (fillerCount > 0) {
    headlineParts.push(`필러 ${fillerCount}회`);
  }

  const detailParts: string[] = [];

  if (metrics.speakingSpeedMessage.trim()) {
    detailParts.push(metrics.speakingSpeedMessage.trim());
  } else {
    detailParts.push(`권장 말속도는 ${formatSpeechRange(metrics.recommendedSpeedRange, "WPM")}입니다.`);
  }

  if (silencePercent > 0) {
    detailParts.push(`전체 답변 중 무음 비중은 ${silencePercent}%입니다.`);
  }

  if (topFiller) {
    detailParts.push(`가장 많이 나온 필러는 '${topFiller.word}' ${topFiller.count}회입니다.`);
  }

  let priority = `현재 말속도는 권장 범위 ${metrics.recommendedSpeedRange} 안에 있습니다.`;

  if (speedState === "slow") {
    priority = `현재 말속도는 ${rate}단어/분으로 권장 범위보다 느립니다. 핵심 경험을 설명할 때 문장을 조금 더 끊기지 않게 이어 보세요.`;
  } else if (speedState === "fast") {
    priority = `현재 말속도는 ${rate}단어/분으로 권장 범위보다 빠릅니다. 중요한 문장 끝마다 짧게 쉬어 주면 더 안정적으로 들릴 수 있습니다.`;
  }

  if (longSilenceCount >= 3 || silencePercent >= 12) {
    priority = `긴 무음이 ${longSilenceCount}회 있고 무음 비중이 ${silencePercent}%라서 답변 흐름이 끊겨 들릴 수 있습니다. 생각 정리가 필요한 문장 앞뒤로만 짧게 쉬는 편이 좋습니다.`;
  } else if (fillerCount >= 3 && topFiller) {
    priority = `대표 필러 '${topFiller.word}'가 ${topFiller.count}회 반복되었습니다. 문장 시작 전에 한 박자만 정리하면 군더더기가 줄어들 수 있습니다.`;
  }

  return {
    headline: `${headlineParts.join(", ")}가 감지되었습니다.`,
    detail: detailParts.join(" "),
    priority,
  };
}

function normalizePersistedFeedback(feedback: unknown, result?: unknown): Feedback | null {
  return normalizeUploadFeedback(feedback, result);
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function BatchUploadSummaryPage({ items }: { items: BatchUploadItem[] }) {
  const normalizedItems = items.map((item, index) => {
    const feedback = normalizeBatchFeedback(item.feedback);
    const wordCount = item.transcript.trim().split(/\s+/).filter(Boolean).length;
    const fillerCount = analyzeFillerWords(item.transcript).count;

    return {
      ...item,
      id: item.recordId || `batch-${index + 1}`,
      feedback,
      wordCount,
      fillerCount,
    };
  });

  return (
    <DashboardLayout active="record">
      <div className="page-container page-container--upload space-y-5 pb-8">
        <div className="rounded-[22px] border border-[#E1E8E4] bg-white px-6 py-5 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="text-[22px] font-bold leading-[28px] text-[#111827]">
                면접 답변 통합 분석 결과
              </h1>
              <p className="mt-1.5 text-[14px] font-medium leading-[20px] text-[#6B7280]">
                선택한 질문별 답변을 한 페이지에서 비교할 수 있습니다.
              </p>
            </div>
<Link
              href="/interview-results"
              className="inline-flex h-[42px] shrink-0 items-center justify-center rounded-[12px] bg-action-primary px-5 text-[14px] font-semibold text-action-text transition hover:bg-action-hover"
            >
              면접 결과 저장 및 목록 확인
            </Link>
          </div>
        </div>

        {normalizedItems.length === 0 ? (
          <div className="rounded-[20px] border border-[#E5E7EB] bg-white px-6 py-10 text-center text-[15px] text-[#667085]">
            표시할 업로드 결과가 없습니다. Step1부터 다시 진행해 주세요.
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <SummaryMiniCard label="질문 수" value={`${normalizedItems.length}개`} />
              <SummaryMiniCard
                label="총 단어 수"
                value={`${normalizedItems.reduce((sum, item) => sum + item.wordCount, 0)}개`}
              />
              <SummaryMiniCard
                label="총 간투어 수"
                value={`${normalizedItems.reduce((sum, item) => sum + item.fillerCount, 0)}개`}
              />
            </div>

            <div className="space-y-5">
              {normalizedItems.map((item, index) => (
                <section
                  key={item.id}
                  className="rounded-[22px] border border-[#E5E7EB] bg-white p-6 shadow-[0_4px_16px_rgba(15,23,42,0.04)]"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div>
                      <div className="text-[12px] font-bold uppercase tracking-[0.08em] text-[#00A36C]">
                        Question {index + 1}
                      </div>
                      <h2 className="mt-2 text-[20px] font-bold leading-8 text-[#111827]">
                        {item.question}
                      </h2>
                      <p className="mt-2 text-[13px] text-[#667085]">
                        파일: {item.fileName}
                      </p>
                    </div>
                    {item.recordId ? (
                      <Link
                        href={`/interview-results/${encodeURIComponent(item.recordId)}`}
                        className="inline-flex h-[42px] shrink-0 items-center justify-center rounded-[12px] border border-action-secondary bg-action-secondary px-4 text-[14px] font-semibold text-action-primary hover:bg-action-secondary/80"
                      >
                        상세 결과 보기
                      </Link>
                    ) : null}
                  </div>

                  <div className="mt-5 grid gap-4 lg:grid-cols-[1.3fr_0.7fr]">
                    <div className="rounded-[18px] border border-[#E4E7EC] bg-white p-5">
                      <p className="text-[13px] font-bold text-[#436559]">STT 원문</p>
                      <p className="mt-3 whitespace-pre-wrap text-[14px] leading-7 text-[#111827]">
                        {item.transcript.trim() || "저장된 STT 원문이 없습니다."}
                      </p>
                    </div>

                    <div className="space-y-4">
                      <div className="rounded-[18px] border border-[#E4E7EC] bg-white p-5">
                        <p className="text-[13px] font-bold text-[#436559]">기본 지표</p>
                        <div className="mt-4 grid grid-cols-2 gap-3">
                          <SummaryMiniCard label="단어 수" value={`${item.wordCount}개`} />
                          <SummaryMiniCard label="간투어" value={`${item.fillerCount}개`} />
                        </div>
                      </div>

                      <div className="rounded-[18px] border border-[#E4E7EC] bg-white p-5">
                        <p className="text-[13px] font-bold text-[#436559]">AI 한 줄 요약</p>
                        <p className="mt-3 text-[14px] leading-7 text-[#111827]">
                          {item.feedback.summary}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 grid gap-4 lg:grid-cols-2">
                    <div className="rounded-[18px] border border-[#DDE9E2] bg-[#F7FCF9] p-5">
                      <p className="text-[14px] font-bold text-[#173B31]">잘한 점</p>
                      <ul className="mt-3 space-y-2">
                        {item.feedback.strengths.map((point, pointIndex) => (
                          <li
                            key={`${item.id}-strength-${pointIndex}`}
                            className="rounded-[14px] bg-white px-4 py-3 text-[14px] leading-6 text-[#344054]"
                          >
                            {point}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-[18px] border border-[#F4D8D5] bg-[#FFF8F7] p-5">
                      <p className="text-[14px] font-bold text-[#912018]">보완할 점</p>
                      <ul className="mt-3 space-y-2">
                        {item.feedback.improvements.map((point, pointIndex) => (
                          <li
                            key={`${item.id}-improvement-${pointIndex}`}
                            className="rounded-[14px] bg-white px-4 py-3 text-[14px] leading-6 text-[#344054]"
                          >
                            {point}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </div>{/* /space-y-5 */}
    </DashboardLayout>
  );
}

function SummaryMiniCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[16px] border border-[#E4E7EC] bg-white px-4 py-4">
      <p className="text-[12px] font-semibold text-[#667085]">{label}</p>
      <p className="mt-2 text-[22px] font-bold leading-none text-[#111827]">{value}</p>
    </div>
  );
}

function normalizeBatchFeedback(feedback?: BatchFeedback | null): Feedback {
  const summary =
    typeof feedback?.summary === "string" && feedback.summary.trim()
      ? feedback.summary.trim()
      : "";

  const strengths = uniqueTrimmedStrings([
    ...(Array.isArray(feedback?.strengths) ? feedback.strengths : []),
    typeof feedback?.strength === "string" ? feedback.strength : "",
  ]);

  const improvements = uniqueTrimmedStrings([
    ...(Array.isArray(feedback?.improvements) ? feedback.improvements : []),
    typeof feedback?.improvement === "string" ? feedback.improvement : "",
  ]);

  return {
    summary,
    strengths: strengths.slice(0, 2),
    improvements: improvements.slice(0, 2),
    nextActions: [],
    example:
      typeof feedback?.example === "string" ? feedback.example.trim() : "",
  };
}
