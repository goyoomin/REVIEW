export const runtime = "nodejs";

import OpenAI from "openai";
import { fingerprintInput } from "@/lib/analysis/input-fingerprint";
import { initialProvenance, voiceProvenance } from "@/lib/analysis/provenance";
import { ANALYSIS_VERSIONS, type StageTrace } from "@/lib/analysis/versions";
import { prepareInterviewTranscriptionFile } from "@/lib/prepare-interview-transcription-file";
import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";

import { authOptions } from "@/lib/auth/options";
import { checkApiRateLimit } from "@/lib/api/rate-limit";
import {
  badRequestResponse,
  rateLimitedResponse,
  requireRecordOwner,
} from "@/lib/api/record-access";
import {
  getOriginalMediaFromBlob,
  headOriginalMediaFromBlob,
  uploadOriginalMediaToBlob,
  type UploadedOriginalMedia,
} from "@/lib/blob-media";
import {
  DEFAULT_AUDIO_FILE_NAME,
  DEFAULT_BINARY_CONTENT_TYPE,
  getMediaKind,
  isSupportedSttMediaFile,
} from "@/lib/config/media";
import {
  assertOpenAIApiKey,
  getOpenAIApiKey,
  OPENAI_MODELS,
} from "@/lib/config/openai";
import {
  isMockSttEnabled,
  shouldSaveMockSttToDb,
  STT_MOCK_TRANSCRIPT,
} from "@/lib/config/analysis";
import {
  API_RATE_LIMITS,
  API_SECURITY_LIMITS,
  formatByteSize,
  getInterviewUploadSizeLimit,
} from "@/lib/config/security";
import dbConnect from "@/lib/mongodb";
import {
  analyzeSilence,
  createEmptySilenceAnalysis,
  getSilenceStatus,
} from "@/lib/silence-analysis";
import Transcript from "@/models/Transcript";
import User from "@/models/User";
import {
  analyzeSpeakingSpeed,
  createEmptySpeakingSpeedAnalysis,
} from "@/lib/speaking-speed";
import { analyzeFillerWords } from "@/lib/filler-words";
import { normalizeInterviewMode } from "@/lib/interview-mode";
import {
  associateTranscriptSegments,
  normalizeQuestionAnswerPairs,
  normalizeTimedTranscriptSegments,
} from "@/lib/question-answer-association";
import { normalizeTranscriptForDisplay } from "@/lib/transcript-utils";
import { transcribeInterview } from "@/lib/transcribe-interview";
import { verifyUploadTicket } from "@/lib/upload-ticket";

type ProfileSnapshot = {
  job: string;
  level: string;
  concerns: string[];
  jobDetail: string;
  targetCompany: string;
};

const openai = new OpenAI({
  apiKey: getOpenAIApiKey(),
});

function getQuestion(form: FormData) {
  const question = form.get("question");
  if (typeof question === "string" && question.trim()) return question.trim();
  return "";
}

function getBatchId(form: FormData) {
  const batchId = form.get("batchId");
  if (typeof batchId === "string" && batchId.trim()) return batchId.trim();
  return "";
}

function getInterviewMode(form: FormData) {
  return normalizeInterviewMode(form.get("interviewMode"));
}

function getFollowUpMode(form: FormData) {
  const value = form.get("followUpMode");
  return typeof value === "string" ? value.slice(0, 24) : "basic";
}

function getQaPairs(form: FormData) {
  const raw = form.get("qaPairs");
  if (typeof raw !== "string" || !raw.trim()) return [];

  try {
    return normalizeQuestionAnswerPairs(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

async function resolveSttRequestMedia(req: NextRequest, userId: string) {
  const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || !(file instanceof File)) {
      return { error: badRequestResponse("file is required") } as const;
    }
    return {
      form,
      file,
      mediaBuffer: Buffer.from(await file.arrayBuffer()),
      uploadedMedia: null,
      directUpload: false,
    } as const;
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const ticket = typeof body?.mediaUploadTicket === "string" ? body.mediaUploadTicket : "";
  const blobPathname = typeof body?.blobPathname === "string" ? body.blobPathname.trim() : "";
  let payload;
  try {
    payload = verifyUploadTicket(ticket, "interview-media");
  } catch {
    return { error: badRequestResponse("invalid or expired media upload ticket") } as const;
  }
  if (payload.userId !== userId || payload.pathname !== blobPathname) {
    return { error: NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 }) } as const;
  }

  const metadata = await headOriginalMediaFromBlob(blobPathname);
  if (
    !metadata ||
    metadata.pathname !== payload.pathname ||
    metadata.size !== payload.size ||
    metadata.contentType.toLowerCase() !== payload.contentType.toLowerCase()
  ) {
    return { error: badRequestResponse("uploaded media metadata does not match") } as const;
  }
  const stored = await getOriginalMediaFromBlob({
    locator: blobPathname,
    access: "private",
  });
  if (!stored || stored.statusCode !== 200 || !stored.stream) {
    return { error: badRequestResponse("uploaded media is unavailable") } as const;
  }
  const mediaBuffer = Buffer.from(await new Response(stored.stream).arrayBuffer());
  if (mediaBuffer.byteLength !== payload.size) {
    return { error: badRequestResponse("uploaded media size does not match") } as const;
  }

  const file = new File([mediaBuffer], payload.fileName, { type: payload.contentType });
  const form = new FormData();
  for (const key of ["question", "batchId", "interviewMode", "followUpMode"] as const) {
    if (typeof body?.[key] === "string") form.set(key, body[key]);
  }
  if (Array.isArray(body?.qaPairs)) form.set("qaPairs", JSON.stringify(body.qaPairs));

  return {
    form,
    file,
    mediaBuffer,
    uploadedMedia: {
      pathname: payload.pathname,
      access: "private",
      contentType: payload.contentType,
      size: payload.size,
    } satisfies UploadedOriginalMedia,
    directUpload: true,
  } as const;
}
function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function asStringArray(value: unknown) {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}

function normalizeProfileSnapshot(profile: unknown): ProfileSnapshot {
  const source =
    typeof profile === "object" && profile !== null
      ? (profile as Record<string, unknown>)
      : {};

  return {
    job: asString(source.job),
    level: asString(source.level),
    concerns: asStringArray(source.concerns),
    jobDetail: asString(source.jobDetail),
    targetCompany: asString(source.targetCompany),
  };
}

async function getAuthorizedEmail() {
  const session = await getServerSession(authOptions);
  return session?.user?.email?.trim().toLowerCase() ?? "";
}

async function getCurrentProfileSnapshot() {
  const email = await getAuthorizedEmail();

  if (!email) {
    return normalizeProfileSnapshot(null);
  }

  const user = await User.findOne({ email }).select("profile").lean();
  return normalizeProfileSnapshot((user as { profile?: unknown } | null)?.profile);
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

async function uploadOriginalMediaBestEffort({
  file,
  body,
  userId,
  recordId,
}: {
  file: File;
  body: Buffer;
  userId: string;
  recordId: string;
}) {
  try {
    return await uploadOriginalMediaToBlob({
      file,
      body,
      userId,
      recordId,
    });
  } catch (error) {
    console.error("original media blob upload failed:", error);
    return null;
  }
}

function getBlobMediaUpdate(blobMedia: UploadedOriginalMedia) {
  return {
    fileUrl: "",
    blobPathname: blobMedia.pathname,
    blobAccess: blobMedia.access,
    blobContentType: blobMedia.contentType,
    blobSize: blobMedia.size,
  };
}

function getRecordMediaUrl(recordId: string, hasStoredMedia: boolean) {
  return hasStoredMedia ? `/api/records/${encodeURIComponent(recordId)}/media` : "";
}

export async function POST(req: NextRequest) {
  let failedRecordId = "";
  let sttTrace: StageTrace = { status: "NOT_STARTED", executionObserved: false };

  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;

    const owner = ownerResult.owner;
    const rateLimit = await checkApiRateLimit({
      scope: "stt",
      identifier: owner.userId,
      ...API_RATE_LIMITS.stt,
    });

    if (!rateLimit.ok) {
      return rateLimitedResponse(rateLimit.retryAfterSeconds);
    }

    const resolvedMedia = await resolveSttRequestMedia(req, owner.userId);
    if ("error" in resolvedMedia) return resolvedMedia.error;
    const { form, file, mediaBuffer, uploadedMedia, directUpload } = resolvedMedia;

    if (
      !directUpload &&
      file.size > API_SECURITY_LIMITS.legacyServerUploadMaxFileSizeBytes
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: `${formatByteSize(
            API_SECURITY_LIMITS.legacyServerUploadMaxFileSizeBytes
          )}를 초과한 미디어는 direct upload를 사용해야 합니다.`,
        },
        { status: 413 }
      );
    }

    if (file.size <= 0) {
      return badRequestResponse("file is empty");
    }

    const sizeLimit = getInterviewUploadSizeLimit(file.name, file.type);
    if (file.size > sizeLimit) {
      return NextResponse.json(
        {
          ok: false,
          error: `file must be ${formatByteSize(
            sizeLimit
          )} or smaller`,
        },
        { status: 413 }
      );
    }

    if (!isSupportedSttMediaFile(file)) {
      return badRequestResponse("only audio/video files are allowed");
    }

    const inputFingerprint = fingerprintInput(mediaBuffer, file.type, directUpload ? "blob_metadata" : "multipart_header");
    const userId = owner.userId;
    const question = getQuestion(form);
    const batchId = getBatchId(form);
    const interviewMode = getInterviewMode(form);
    const followUpMode = getFollowUpMode(form);
    const qaPairs = getQaPairs(form);
    const fileName = file.name || "audio";
    const mediaKind = getMediaKind({ fileName, contentType: file.type });
    const initialNonverbalStatus = mediaKind === "audio" ? "SKIPPED" : "PENDING";

    await dbConnect();
    const profileSnapshot = await getCurrentProfileSnapshot();

    // 1) MOCK 모드
    if (isMockSttEnabled()) {
      const rawTranscript = STT_MOCK_TRANSCRIPT;
      const normalizedTranscript = normalizeTranscriptForDisplay(rawTranscript);
      const analysisTranscript = rawTranscript;
      const speakingSpeed = analyzeSpeakingSpeed(analysisTranscript, []);
      const silenceAnalysis = createEmptySilenceAnalysis();
      const fillerWord = analyzeFillerWords(analysisTranscript);
      const hydratedQaPairs = associateTranscriptSegments(qaPairs, [], normalizedTranscript);

      let recordId: string | null = null;
      let mockMediaUrl = "";

      if (shouldSaveMockSttToDb()) {
        const record = await Transcript.create({
          userId,
          inputFingerprint,
          analysisProvenance: {
            ...initialProvenance(initialNonverbalStatus, true),
            voice: voiceProvenance(speakingSpeed, 0, true),
            association: { status: "MOCK", rulesVersion: ANALYSIS_VERSIONS.questionAssociation, completedAt: new Date().toISOString() },
          },
          fileName,
          fileUrl: "",
          question,
          batchId,
          interviewMode,
          followUpMode,
          qaPairs: hydratedQaPairs,
          profileSnapshot,
          transcriptText: rawTranscript,
          rawTranscript,
          normalizedTranscript,
          analysisTranscript,
          editedText: normalizedTranscript,
          transcriptSegments: [],
          analysis: {
            ...createDefaultAnalysis(),
            fillerWord,
            speakingSpeed,
            silenceAnalysis,
            silenceTime: {
              totalSeconds: silenceAnalysis.silenceStats.totalSilenceTime,
              status: getSilenceStatus(silenceAnalysis),
            },
          },
          feedback: {
            summary: "",
            strength: "",
            improvement: "",
            example: "",
            strengths: [],
            improvements: [],
          },
          resultAnalysis: {
            overallScore: null,
            competencyScores: {
              relevance: null,
              structure: null,
              specificity: null,
              delivery: null,
              fluency: null,
              speakingPace: null,
            },
            questionResults: [],
            summary: "",
            strengths: [],
            improvements: [],
            nextActions: [],
          },
          analysisStatus: "PENDING",
          nonverbalStatus: initialNonverbalStatus,
          nonverbalUpdatedAt: new Date(),
          analyzedAt: null,
          analysisVersion: 0,
          status: "completed",
          error: {
            step: "",
            message: "",
          },
        });

        recordId = String(record._id);

        const blobMedia =
          uploadedMedia ??
          (await uploadOriginalMediaBestEffort({
            file,
            body: mediaBuffer,
            userId,
            recordId,
          }));

        if (blobMedia) {
          await Transcript.findByIdAndUpdate(recordId, {
            $set: getBlobMediaUpdate(blobMedia),
          });
          mockMediaUrl = getRecordMediaUrl(recordId, true);
        }
      }

      return NextResponse.json({
        ok: true,
        data: {
          recordId,
          fileUrl: mockMediaUrl,
          mediaUrl: mockMediaUrl,
          question,
          batchId,
          interviewMode,
          qaPairs: hydratedQaPairs,
          segments: [],
          transcript: {
            originalText: rawTranscript,
            editedText: normalizedTranscript,
          },
          analysis: {
            ...createDefaultAnalysis(),
            fillerWord,
            speakingSpeed,
            silenceAnalysis,
            silenceTime: {
              totalSeconds: silenceAnalysis.silenceStats.totalSilenceTime,
              status: getSilenceStatus(silenceAnalysis),
            },
          },
          feedback: {
            summary: "",
            strength: "",
            improvement: "",
            example: "",
            strengths: [],
            improvements: [],
          },
        },
        mock: true,
      });
    }

    // 2) 실제 STT 호출 전 업로드 상태 저장
    const uploadedRecord = await Transcript.create({
      userId,
      inputFingerprint,
      analysisProvenance: initialProvenance(initialNonverbalStatus),
      fileName,
      fileUrl: "",
      question,
      batchId,
      interviewMode,
      followUpMode,
      qaPairs,
      profileSnapshot,
      transcriptText: "",
      editedText: "",
      analysis: createDefaultAnalysis(),
      feedback: {
        summary: "",
        strength: "",
        improvement: "",
        example: "",
        strengths: [],
        improvements: [],
      },
      resultAnalysis: {
        overallScore: null,
        competencyScores: {
          relevance: null,
          structure: null,
          specificity: null,
          delivery: null,
          fluency: null,
          speakingPace: null,
        },
        questionResults: [],
        summary: "",
        strengths: [],
        improvements: [],
        nextActions: [],
      },
      analysisStatus: "PENDING",
      nonverbalStatus: initialNonverbalStatus,
      nonverbalUpdatedAt: new Date(),
      analyzedAt: null,
      analysisVersion: 0,
      status: "processing",
      error: {
        step: "",
        message: "",
      },
    });

    failedRecordId = String(uploadedRecord._id);

    const blobMedia =
      uploadedMedia ??
      (await uploadOriginalMediaBestEffort({
        file,
        body: mediaBuffer,
        userId,
        recordId: failedRecordId,
      }));

    if (blobMedia) {
      await Transcript.findByIdAndUpdate(failedRecordId, {
        $set: getBlobMediaUpdate(blobMedia),
      });
    }

    assertOpenAIApiKey();

    const safeName = file.name || DEFAULT_AUDIO_FILE_NAME;

    const fileForOpenAI = await prepareInterviewTranscriptionFile(mediaBuffer, safeName, file.type || DEFAULT_BINARY_CONTENT_TYPE, req.signal);

    const qualityCheckedTranscript = await transcribeInterview(openai, fileForOpenAI, OPENAI_MODELS.stt, undefined, trace => { sttTrace = trace; });
    const segments = normalizeTimedTranscriptSegments(qualityCheckedTranscript.segments);
    const rawTranscript = qualityCheckedTranscript.transcript;
    const normalizedTranscript = normalizeTranscriptForDisplay(rawTranscript);
    const analysisTranscript = rawTranscript;
    const speakingSpeed = analyzeSpeakingSpeed(analysisTranscript, segments);
    const silenceAnalysis = analyzeSilence(segments);
    const fillerWord = analyzeFillerWords(analysisTranscript, { segments });
    const hydratedQaPairs = associateTranscriptSegments(qaPairs, segments, normalizedTranscript);

    if (!rawTranscript) {
      await Transcript.findByIdAndUpdate(failedRecordId, {
        $set: {
          status: "failed",
          analysisStatus: "FAILED",
          "analysisProvenance.stt": { ...sttTrace, status: "FAILED", failureCode: "EMPTY_OR_REJECTED_TRANSCRIPT" },
          error: {
            step: "stt",
            message:
              qualityCheckedTranscript.rejectedSegmentCount > 0
                ? "low-confidence transcript rejected"
                : "empty transcript returned",
          },
        },
      });

      return NextResponse.json(
        {
          ok: false,
          error: "음성이 명확하지 않아 답변을 생성하지 않았습니다. 마이크를 확인하고 다시 답변해 주세요.",
        },
        { status: 502 }
      );
    }

    const updatedRecord = await Transcript.findByIdAndUpdate(
      failedRecordId,
      {
        $set: {
          transcriptText: rawTranscript,
          rawTranscript,
          normalizedTranscript,
          analysisTranscript,
          editedText: normalizedTranscript,
          "analysisProvenance.stt": sttTrace,
          "analysisProvenance.voice": voiceProvenance(speakingSpeed, segments.length),
          "analysisProvenance.association": { status: "COMPLETED", rulesVersion: ANALYSIS_VERSIONS.questionAssociation, completedAt: new Date().toISOString() },
          question,
          batchId,
          interviewMode,
          followUpMode,
          qaPairs: hydratedQaPairs,
          transcriptSegments: segments,
          ...(blobMedia ? getBlobMediaUpdate(blobMedia) : {}),
          analysis: {
            ...createDefaultAnalysis(),
            fillerWord,
            speakingSpeed,
            silenceAnalysis,
            silenceTime: {
              totalSeconds: silenceAnalysis.silenceStats.totalSilenceTime,
              status: getSilenceStatus(silenceAnalysis),
            },
          },
          status: "completed",
          error: {
            step: "",
            message: "",
          },
        },
      },
      { new: true }
    );

    if (!updatedRecord) {
      throw new Error("record update failed");
    }

    const mediaUrl = getRecordMediaUrl(String(updatedRecord._id), Boolean(blobMedia));

    return NextResponse.json({
      ok: true,
      data: {
        recordId: String(updatedRecord._id),
        fileUrl: mediaUrl,
        mediaUrl,
        question: updatedRecord.question ?? question,
        interviewMode: updatedRecord.interviewMode ?? interviewMode,
        qaPairs: updatedRecord.qaPairs ?? hydratedQaPairs,
        segments,
        transcript: {
          originalText: updatedRecord.rawTranscript ?? updatedRecord.transcriptText ?? "",
          editedText:
            updatedRecord.normalizedTranscript ??
            updatedRecord.editedText ??
            updatedRecord.transcriptText ??
            "",
        },
        analysis: updatedRecord.analysis ?? createDefaultAnalysis(),
        feedback: updatedRecord.feedback ?? {
          summary: "",
          strengths: [],
          improvements: [],
        },
      },
      mock: false,
    });
  } catch (e: unknown) {
    const detail = e instanceof Error ? e.message : String(e);
    const status =
      typeof e === "object" &&
      e !== null &&
      "status" in e &&
      typeof (e as { status?: unknown }).status === "number"
        ? ((e as { status: number }).status ?? 500)
        : 500;

    if (failedRecordId) {
      try {
        await dbConnect();
        await Transcript.findByIdAndUpdate(failedRecordId, {
          $set: {
            status: "failed",
            analysisStatus: "FAILED",
            "analysisProvenance.stt": { ...sttTrace, status: "FAILED", completedAt: new Date().toISOString(), failureCode: "STT_PIPELINE_FAILED" },
            error: {
              step: "stt",
              message: detail,
            },
          },
        });
      } catch (dbError) {
        console.error("stt error save failed:", dbError);
      }
    }

    return NextResponse.json(
      {
        ok: false,
        error: "STT failed",
        ...(process.env.NODE_ENV !== "production" ? { detail } : {}),
      },
      { status }
    );
  }
}
