import { revisionFilter } from "@/lib/update-interview-input";
import { feedbackGenerationInfo } from "@/lib/feedback-origin";
import { NextResponse } from "next/server";
import { unknownTrace, type StageTrace } from "@/lib/analysis/versions";

import { checkApiRateLimit } from "@/lib/api/rate-limit";
import {
  badRequestResponse,
  isValidObjectId,
  rateLimitedResponse,
} from "@/lib/api/record-access";
import {
  API_RATE_LIMITS,
  API_SECURITY_LIMITS,
} from "@/lib/config/security";
import { generateFeedbackWithGPT, type FeedbackResult, type FeedbackQaPair } from "@/lib/feedback";
import { hasNarrativeFeedback } from "@/lib/feedback-readiness";
import { buildRecordScoreSummary } from "@/lib/record-score-summary";
import {
  buildNormalizedInterviewResult,
  createStoredInterviewResult,
  INTERVIEW_ANALYSIS_VERSION,
} from "@/lib/interview-result-normalizer";
import { persistConditionalSourceAndRecompute } from "@/lib/interview-result-persistence";
import {
  getCanonicalAnalysisStatus,
  recomputeStoredInterviewResult,
} from "@/lib/interview-result-recompute";
import connectDB from "@/lib/mongodb";
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis";
import { getRecordOwnerFilter, type RecordOwnerContext } from "@/lib/record-ownership";
import {
  createEmptySilenceAnalysis,
  getSilenceStatus,
} from "@/lib/silence-analysis";
import { createEmptySpeakingSpeedAnalysis } from "@/lib/speaking-speed";
import Transcript from "@/models/Transcript";

type FeedbackRequestBody = {
  recordId?: unknown;
  question?: unknown;
  force?: unknown;
};

type FeedbackSource = Partial<FeedbackResult> & {
  summary?: string;
  strength?: string;
  improvement?: string;
  example?: string;
  strengths?: string[];
  improvements?: string[];
  metricScores?: unknown;
};

type QaPair = {
  questionId?: string;
  associationStatus?: FeedbackQaPair["associationStatus"];
  questionIndex: number;
  questionText: string;
  answerText: string;
  answerStartTime: number;
  answerEndTime: number;
};

type TranscriptForFeedback = {
  _id: unknown;
  fileName?: unknown;
  fileUrl?: unknown;
  editedText?: string;
  transcriptText?: string;
  rawTranscript?: string;
  normalizedTranscript?: string;
  analysisTranscript?: string;
  question?: string;
  analysis?: unknown;
  qaPairs?: unknown;
  profileSnapshot?: unknown;
  feedback?: FeedbackSource;
  resultAnalysis?: unknown;
  analysisStatus?: unknown;
  feedbackStartedAt?: unknown;
  nonverbalStatus?: unknown;
  analyzedAt?: unknown;
  analysisVersion?: unknown;
  analysisRevision?: number;
  analysisProvenance?: unknown;
};

function normalizeStoredFeedback(value: FeedbackSource | null | undefined) {
  const summary = typeof value?.summary === "string" ? value.summary.trim() : "";
  const strength =
    typeof value?.strength === "string" && value.strength.trim()
      ? value.strength.trim()
      : Array.isArray(value?.strengths) && value.strengths.length > 0
        ? String(value.strengths[0] ?? "").trim()
        : "";
  const improvement =
    typeof value?.improvement === "string" && value.improvement.trim()
      ? value.improvement.trim()
      : Array.isArray(value?.improvements) && value.improvements.length > 0
        ? String(value.improvements[0] ?? "").trim()
        : "";
  const example = typeof value?.example === "string" ? value.example.trim() : "";
  const strengths = Array.isArray(value?.strengths)
    ? value.strengths
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
    : [];
  const improvements = Array.isArray(value?.improvements)
    ? value.improvements
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
    : [];
  const score = Number(value?.score);
  const voiceFeedback =
    typeof value?.voiceFeedback === "string" ? value.voiceFeedback.trim() : "";
  const nonverbalFeedback =
    typeof value?.nonverbalFeedback === "string" ? value.nonverbalFeedback.trim() : "";
  const nextPracticeTips = Array.isArray(value?.nextPracticeTips)
    ? value.nextPracticeTips
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
    : [];
  const questionFeedbacks = Array.isArray(value?.questionFeedbacks)
    ? value.questionFeedbacks
    : [];
  const metricScores =
    value?.metricScores && typeof value.metricScores === "object"
      ? value.metricScores
      : null;
  const generationSource =
    value?.generationSource === "openai" || value?.generationSource === "rules"
      ? value.generationSource
      : undefined;
  const generationMessage =
    typeof value?.generationMessage === "string" ? value.generationMessage.trim() : "";

  return {
    generationSource,
    generationMessage,
    summary,
    strength,
    improvement,
    example,
    score: Number.isFinite(score) ? score : 0,
    strengths: strengths.length > 0 ? strengths : strength ? [strength] : [],
    improvements:
      improvements.length > 0 ? improvements : improvement ? [improvement] : [],
    questionFeedbacks,
    voiceFeedback,
    nonverbalFeedback,
    nextPracticeTips,
    metricScores,
    scoreBreakdown: value?.scoreBreakdown ?? null,
  };
}

function createDefaultAnalysis() {
  const silenceAnalysis = createEmptySilenceAnalysis();

  return {
    fillerWord: {
      count: 0,
      words: [],
      breakdown: [],
      items: [],
      status: "not_available",
      confidence: "unavailable",
      source: "none",
      message: "음성 원문 데이터가 없어 분석할 수 없습니다.",
    },
    speakingSpeed: createEmptySpeakingSpeedAnalysis(),
    silenceTime: {
      totalSeconds: silenceAnalysis.silenceStats.totalSilenceTime,
      status: getSilenceStatus(silenceAnalysis),
    },
    silenceAnalysis,
  };
}

function toObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function getTrimmedString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function truncateText(value: string, maxLength: number) {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

function normalizeQaPairs(value: unknown): QaPair[] {
  return Array.isArray(value)
    ? value
        .slice(0, API_SECURITY_LIMITS.feedbackMaxQaPairs)
        .map((item, index) => {
          const source = toObject(item);
          const questionIndex = Number(source.questionIndex ?? index);
          const questionText = truncateText(
            getTrimmedString(source.questionText),
            API_SECURITY_LIMITS.feedbackMaxQuestionChars
          );
          const answerText = truncateText(
            getTrimmedString(source.answerText),
            API_SECURITY_LIMITS.feedbackMaxQaTextChars
          );
          const answerStartTime = Number(source.answerStartTime ?? 0);
          const answerEndTime = Number(source.answerEndTime ?? answerStartTime);

          if (!questionText && !answerText) return null;

          return {
            questionId: getTrimmedString(source.questionId) || undefined,
            associationStatus: (["matched", "single_question", "user_confirmed", "insufficient_timing"] as const).find(status => status === source.associationStatus),
            questionIndex: Number.isFinite(questionIndex) ? questionIndex : index,
            questionText,
            answerText,
            answerStartTime: Number.isFinite(answerStartTime) ? answerStartTime : 0,
            answerEndTime: Number.isFinite(answerEndTime) ? answerEndTime : 0,
          };
        })
        .filter((item) => item !== null)
    : [];
}

function getQuestions(question: string, qaPairs: QaPair[]) {
  return Array.from(
    new Set(
      [
        ...question
          .split(" / ")
          .map((item) => item.trim())
          .filter(Boolean),
        ...qaPairs.map((pair) => pair.questionText).filter(Boolean),
      ].filter(Boolean)
    )
  ).slice(0, API_SECURITY_LIMITS.feedbackMaxQaPairs);
}

function isTerminalFeedbackStatus(value: unknown) {
  return value === "COMPLETED" || value === "PARTIAL";
}

function createExistingFeedbackData(
  record: TranscriptForFeedback,
  question: string,
  transcript: string
) {
  return {
    recordId: String(record._id ?? ""),
    question: question || null,
    transcript: {
      originalText: record.rawTranscript ?? record.transcriptText ?? "",
      editedText:
        record.normalizedTranscript ??
        record.editedText ??
        record.transcriptText ??
        transcript,
    },
    analysis: record.analysis ?? createDefaultAnalysis(),
    feedback: normalizeStoredFeedback(record.feedback),
    resultAnalysis: record.resultAnalysis ?? null,
    analysisStatus: buildRecordScoreSummary(record as unknown as Record<string, unknown>).analysisStatus,
    feedbackProvenance: feedbackGenerationInfo(record as unknown as Record<string, unknown>, true),
    reused: true,
  };
}

export async function analyzeRecordFeedback(req: Request, owner: RecordOwnerContext, options = { applyRateLimit: true }) {
  let targetRecordId = "";
  let question = "";
  let ownerRecordUserIds: string[] = [];
  let feedbackLease: Date | null = null;
  let feedbackTrace: StageTrace = unknownTrace();

  try {
    ownerRecordUserIds = owner.recordUserIds;

    if (options.applyRateLimit) {
      const rateLimit = await checkApiRateLimit({
        scope: "feedback",
        identifier: owner.userId,
        ...API_RATE_LIMITS.feedback,
      });

      if (!rateLimit.ok) {
        return rateLimitedResponse(rateLimit.retryAfterSeconds);
      }
    }

    const body = (await req.json().catch(() => null)) as FeedbackRequestBody | null;

    const recordId =
      typeof body?.recordId === "string" ? body.recordId.trim() : "";
    const force = body?.force === true;
    question = truncateText(
      getTrimmedString(body?.question),
      API_SECURITY_LIMITS.feedbackMaxQuestionChars
    );

    if (!recordId) {
      return badRequestResponse("recordId is required");
    }

    if (!isValidObjectId(recordId)) {
      return badRequestResponse("recordId is invalid");
    }

    let transcript = "";
    let record: TranscriptForFeedback | null = null;

    await connectDB();
    const ownerFilter = getRecordOwnerFilter(owner);

    if (recordId) {
      record = (await Transcript.findOne({
        _id: recordId,
        ...ownerFilter,
      })) as TranscriptForFeedback | null;
      if (!record) {
        return NextResponse.json(
          { ok: false, error: "해당 record를 찾을 수 없습니다." },
          { status: 404 }
        );
      }

      targetRecordId = recordId;
    }

    const recordTranscript =
      typeof record?.normalizedTranscript === "string" && record.normalizedTranscript.trim()
        ? record.normalizedTranscript.trim()
        : typeof record?.editedText === "string" && record.editedText.trim()
          ? record.editedText.trim()
          : typeof record?.rawTranscript === "string" && record.rawTranscript.trim()
            ? record.rawTranscript.trim()
            : typeof record?.transcriptText === "string"
              ? record.transcriptText.trim()
              : "";

    if (!transcript) {
      transcript = recordTranscript;
    }

    if (!transcript) {
      return NextResponse.json(
        { ok: false, error: "transcript 또는 recordId가 필요합니다." },
        { status: 400 }
      );
    }

    if (transcript.length > API_SECURITY_LIMITS.feedbackMaxTranscriptChars) {
      return badRequestResponse(
        `transcript must be ${API_SECURITY_LIMITS.feedbackMaxTranscriptChars} characters or fewer`
      );
    }

    const analysis = toObject(record?.analysis) || createDefaultAnalysis();
    const qaPairs = normalizeQaPairs(record?.qaPairs);
    const effectiveQuestion =
      truncateText(
        typeof record?.question === "string" ? record.question.trim() : "",
        API_SECURITY_LIMITS.feedbackMaxQuestionChars
      ) || question;

    if (!force && record && isTerminalFeedbackStatus(record.analysisStatus) && hasNarrativeFeedback(record.feedback, record.resultAnalysis)) {
      return NextResponse.json({
        ok: true,
        data: createExistingFeedbackData(record, effectiveQuestion, transcript),
      });
    }

    const feedbackClaimedAt = new Date();
    const staleFeedbackStartedAt = new Date(Date.now() - 15 * 60 * 1000);
    const claimFilter = force
      ? { _id: targetRecordId, ...ownerFilter, analysisStatus: { $ne: "PROCESSING" } }
      : {
          _id: targetRecordId,
          ...ownerFilter,
          $or: [
            {
              analysisStatus: { $in: ["COMPLETED", "PARTIAL"] },
              // A score-only result is repairable. The revision prevents claiming
              // a snapshot another request has just filled with real feedback.
              $and: [
                { $or: [{ feedbackStartedAt: null }, { feedbackStartedAt: { $lt: staleFeedbackStartedAt } }] },
                { $or: [
                  { analysisRevision: record?.analysisRevision ?? 0 },
                  ...(record?.analysisRevision ? [] : [{ analysisRevision: { $exists: false } }]),
                ] },
              ],
            },
            { analysisStatus: { $nin: ["PROCESSING", "COMPLETED", "PARTIAL"] } },
            {
              analysisStatus: "PROCESSING",
              feedbackStartedAt: { $lt: staleFeedbackStartedAt },
            },
            {
              analysisStatus: "PROCESSING",
              feedbackStartedAt: null,
            },
          ],
        };
    const claimedRecord = (await Transcript.findOneAndUpdate(
      { ...claimFilter, $and: [revisionFilter(Number(record?.analysisRevision ?? 0))] },
      {
        $set: {
          status: "processing",
          analysisStatus: "PROCESSING",
          feedbackStartedAt: feedbackClaimedAt,
          ...(effectiveQuestion ? { question: effectiveQuestion } : {}),
        },
      },
      { new: true }
    )) as TranscriptForFeedback | null;

    if (!claimedRecord) {
      const currentRecord = (await Transcript.findOne({
        _id: targetRecordId,
        ...ownerFilter,
      })) as TranscriptForFeedback | null;

      if (currentRecord && isTerminalFeedbackStatus(currentRecord.analysisStatus) && hasNarrativeFeedback(currentRecord.feedback, currentRecord.resultAnalysis)) {
        return NextResponse.json({
          ok: true,
          data: createExistingFeedbackData(currentRecord, effectiveQuestion, transcript),
        });
      }

      return NextResponse.json(
        {
          ok: true,
          data: {
            recordId: targetRecordId,
            analysisStatus: "PROCESSING",
            processing: true,
          },
        },
        { status: 202 }
      );
    }
    feedbackLease = feedbackClaimedAt;

    record = claimedRecord;
    const latestNonverbal =
      toObject(analysis.nonverbal).overallScore !== undefined ||
      toObject(analysis.nonverbal).sampledFrames !== undefined
        ? analysis.nonverbal
        : targetRecordId
          ? (
              await NonverbalAnalysis.findOne({
                recordId: targetRecordId,
                $or: [
                  { userId: owner.userId },
                  { userId: "" },
                  { userId: { $exists: false } },
                ],
              })
                .sort({ createdAt: -1 })
                .lean()
            )?.analysis
          : null;

    const fillerWord = toObject(analysis.fillerWord);
    const speakingSpeed = toObject(analysis.speakingSpeed);
    const silenceAnalysis = toObject(analysis.silenceAnalysis);
    const silenceStats = toObject(silenceAnalysis.silenceStats);
    const silenceTime = toObject(analysis.silenceTime);
    const nonverbalSummary = toObject(latestNonverbal);
    const nonverbalConfidence = Number(
      nonverbalSummary.overallConfidence ?? nonverbalSummary.confidence ?? 0
    );

    console.info("[feedback] generation context", {
      recordId: targetRecordId || null,
      transcriptLength: transcript.length,
      qaPairs: qaPairs.length,
      hasSpeakingSpeed:
        Number(speakingSpeed.spm ?? 0) > 0 || Number(speakingSpeed.wpm ?? 0) > 0,
      fillerWordCount: Number(fillerWord.count ?? 0),
      silenceSeconds: Number(
        silenceStats.totalSilenceTime ?? silenceTime.totalSeconds ?? 0
      ),
      hasNonverbal: Object.keys(nonverbalSummary).length > 0,
      nonverbalConfidence: Number.isFinite(nonverbalConfidence)
        ? nonverbalConfidence
        : 0,
    });

    const generatedFeedback = await generateFeedbackWithGPT({
        transcript,
        question: effectiveQuestion,
        questions: getQuestions(effectiveQuestion, qaPairs),
        qaPairs,
        speakingSpeed: analysis.speakingSpeed,
        silenceAnalysis: analysis.silenceAnalysis,
        silenceTime: analysis.silenceTime,
        fillerWord: analysis.fillerWord,
        nonverbal: latestNonverbal,
        profileSnapshot: record?.profileSnapshot,
      }, trace => { feedbackTrace = trace; });
    if (generatedFeedback.narrativeProvenance) feedbackTrace = { ...feedbackTrace, narrative: generatedFeedback.narrativeProvenance };
    const feedback = normalizeStoredFeedback(generatedFeedback);

    const feedbackInput = {
      transcript,
      question: effectiveQuestion,
      questions: getQuestions(effectiveQuestion, qaPairs),
      qaPairs,
      speakingSpeed: analysis.speakingSpeed,
      silenceAnalysis: analysis.silenceAnalysis,
      silenceTime: analysis.silenceTime,
      fillerWord: analysis.fillerWord,
      nonverbal: latestNonverbal,
      profileSnapshot: record?.profileSnapshot,
    };
    const canonical = getCanonicalAnalysisStatus(feedbackInput, record ?? {});
    const normalizedResult = buildNormalizedInterviewResult({
      storedResult: {
        ...toObject(record?.resultAnalysis),
        summary: feedback.summary,
        strengths: feedback.strengths,
        improvements: feedback.improvements,
        nextActions: feedback.nextPracticeTips,
        overallScore: canonical.derived.overallScore,
      },
      storedFeedback: feedback,
      analysisStatus: canonical.analysisStatus,
      analysisVersion: INTERVIEW_ANALYSIS_VERSION,
      analyzedAt: new Date(),
      input: feedbackInput,
      questionEntries: qaPairs.map((pair, index) => ({
        questionId: `${targetRecordId || "record"}-${index}`,
        questionIndex: pair.questionIndex,
        questionText: pair.questionText,
        transcript: pair.answerText,
      })),
    });

    if (process.env.NODE_ENV !== "production") {
      console.debug("[InterviewResult]", {
        interviewId: targetRecordId || null,
        analysisStatus: normalizedResult.analysisStatus,
        rawOverallScore: toObject(feedback.scoreBreakdown).overallScore ?? null,
        normalizedOverallScore: normalizedResult.overallScore,
        competencyScoreKeys: Object.entries(normalizedResult.competencyScores)
          .filter(([, score]) => typeof score === "number")
          .map(([key]) => key),
        questionScoreCount: normalizedResult.questionResults.filter(
          (item) => typeof item.score === "number"
        ).length,
        missingFields: normalizedResult.consistency.missingFields,
      });
    }

    if (targetRecordId) {
      const updatedRecord = await persistConditionalSourceAndRecompute({
        readLatest: async () => (await Transcript.findOne({ _id: targetRecordId, ...ownerFilter }).lean()) as Record<string, unknown> | null,
        isCurrent: snapshot => snapshot.feedbackStartedAt instanceof Date && snapshot.feedbackStartedAt.getTime() === feedbackLease?.getTime(),
        prepareSource: snapshot => ({
          ...snapshot, feedback,
          resultAnalysis: { ...toObject(snapshot.resultAnalysis), summary: feedback.summary, strengths: feedback.strengths, improvements: feedback.improvements, nextActions: feedback.nextPracticeTips },
        }),
        commit: async (_snapshot, revision, _source, recomputed) => (await Transcript.findOneAndUpdate(
          { _id: targetRecordId, ...ownerFilter, feedbackStartedAt: feedbackLease, ...revisionFilter(revision) },
          { $set: {
            feedback, resultAnalysis: recomputed.resultAnalysis,
            "analysisProvenance.feedback": feedbackTrace,
            "analysisProvenance.content": recomputed.provenance.content,
            "analysisProvenance.aggregation": recomputed.provenance.aggregation,
            analysisStatus: recomputed.analysisStatus, analyzedAt: new Date(),
            analysisVersion: INTERVIEW_ANALYSIS_VERSION, feedbackStartedAt: null,
            status: "completed", error: { step: "", message: "" },
          }, $inc: { analysisRevision: 1 } },
          { new: true, lean: true },
        )) as Record<string, unknown> | null,
      });
      if (!updatedRecord) return NextResponse.json({ ok: false, error: "분석 입력이 변경되었습니다. 최신 내용으로 다시 분석해 주세요." }, { status: 409 });

      return NextResponse.json({
        ok: true,
        data: {
          recordId: targetRecordId,
          question: effectiveQuestion || null,
          transcript: {
            originalText: updatedRecord.rawTranscript ?? updatedRecord.transcriptText ?? "",
            editedText:
              updatedRecord.normalizedTranscript ??
              updatedRecord.editedText ??
              updatedRecord.transcriptText ??
              "",
          },
          analysis: updatedRecord.analysis ?? createDefaultAnalysis(),
          feedback: normalizeStoredFeedback(updatedRecord.feedback as FeedbackSource),
          feedbackProvenance: feedbackGenerationInfo(updatedRecord),
          resultAnalysis: updatedRecord.resultAnalysis,
          analysisStatus: updatedRecord.analysisStatus,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      data: {
        recordId: null,
        question: effectiveQuestion || null,
        transcript: {
          originalText: transcript,
          editedText: transcript,
        },
        analysis: createDefaultAnalysis(),
        feedback,
        feedbackProvenance: feedbackGenerationInfo({ analysisProvenance: { feedback: feedbackTrace } }),
        resultAnalysis: createStoredInterviewResult(normalizedResult),
        analysisStatus: normalizedResult.analysisStatus,
      },
    });
  } catch (error) {
    console.error("feedback api error:", error);

    if (targetRecordId && ownerRecordUserIds.length > 0 && feedbackLease) {
      try {
        await connectDB();
        const latest = (await Transcript.findOne({
          _id: targetRecordId,
          userId: { $in: ownerRecordUserIds },
        }).lean()) as Record<string, unknown> | null;
        if (latest) {
          const revision = Number(latest.analysisRevision ?? 0);
          const recomputed = recomputeStoredInterviewResult(latest);
          const hasUsableResult = recomputed.resultAnalysis.overallScore !== null;
          await Transcript.findOneAndUpdate(
            {
              _id: targetRecordId,
              userId: { $in: ownerRecordUserIds },
              feedbackStartedAt: feedbackLease,
              analysisRevision: Number.isSafeInteger(revision) ? revision : 0,
            },
            {
              $set: {
                status: hasUsableResult ? "completed" : "failed",
                analysisStatus: hasUsableResult ? recomputed.analysisStatus : "FAILED",
                feedbackStartedAt: null,
                "analysisProvenance.feedback": { ...feedbackTrace, status: "FAILED" },
                ...(hasUsableResult ? { resultAnalysis: recomputed.resultAnalysis } : {}),
                error: {
                  step: "gpt",
                  message: error instanceof Error ? error.message : "GPT feedback failed",
                },
              },
            }
          );
        }
      } catch (dbError) {
        console.error("feedback error save failed:", dbError);
      }
    }

    return NextResponse.json(
      {
        ok: false,
        error: "피드백 생성 중 오류가 발생했습니다.",
      },
      { status: 500 }
    );
  }
}
