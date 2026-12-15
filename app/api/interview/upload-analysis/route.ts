import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { badRequestResponse, isValidObjectId, notFoundResponse, rateLimitedResponse, requireRecordOwner } from "@/lib/api/record-access";
import connectDB from "@/lib/mongodb";
import { enqueueUploadAnalysis, getUploadAnalysis, resumeReviewedUploadAnalysis, retryUploadAnalysis } from "@/lib/upload-analysis-queue";
import { headOriginalMediaFromBlob } from "@/lib/blob-media";
import { verifyUploadTicket } from "@/lib/upload-ticket";
import { API_RATE_LIMITS, getInterviewUploadSizeLimit } from "@/lib/config/security";
import { checkApiRateLimit } from "@/lib/api/rate-limit";
import { getMediaKind } from "@/lib/config/media";
import User from "@/models/User";
import Transcript from "@/models/Transcript";

export const runtime = "nodejs";

async function getUploadRecord(recordId: string, userId: string) {
  await connectDB();
  return Transcript.findOne({ _id: recordId, userId, interviewMode: "UPLOAD" })
    .select("fileName normalizedTranscript transcriptText blobContentType qaPairs").lean();
}

export async function POST(request: Request) {
  const auth = await requireRecordOwner();
  if (!auth.ok) return auth.response;
  if (process.env.UPLOAD_ANALYSIS_WORKER_ENABLED !== "true") {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  const body = await request.json().catch(() => null);
  const questions: unknown = body?.questions;
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > 3 ||
    !questions.every(item => typeof item?.id === "string" && item.id.length <= 200 &&
      typeof item?.text === "string" && item.text.trim() && item.text.length <= 2000)) {
    return badRequestResponse("선택한 질문을 확인해 주세요.");
  }
  const entries = questions.map(({ id, text }) => ({ id, text }));
  const userId = auth.owner.userId;
  let ticket;
  try {
    ticket = verifyUploadTicket(typeof body?.mediaUploadTicket === "string" ? body.mediaUploadTicket : "", "interview-media");
  } catch {
    return badRequestResponse("영상 업로드 권한이 만료됐습니다.");
  }
  if (ticket.userId !== userId || ticket.pathname !== body?.blobPathname) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const mediaKind = getMediaKind({ fileName: ticket.fileName, contentType: ticket.contentType });
  if (mediaKind === "unsupported" || ticket.size <= 0 || ticket.size > getInterviewUploadSizeLimit(ticket.fileName, ticket.contentType)) {
    return badRequestResponse("지원되는 파일 형식과 크기를 확인해 주세요.");
  }
  const recordId = new ObjectId(createHash("sha256").update(userId + "\0" + ticket.pathname).digest("hex").slice(0, 24));
  const previous = await getUploadAnalysis(recordId, userId);
  if (previous) return NextResponse.json({ ok: true, recordId: String(recordId), status: previous.status }, { status: 202 });

  const limit = await checkApiRateLimit({ scope: "stt", identifier: userId, ...API_RATE_LIMITS.stt });
  if (!limit.ok) return rateLimitedResponse(limit.retryAfterSeconds);
  const metadata = await headOriginalMediaFromBlob(ticket.pathname);
  if (!metadata || metadata.pathname !== ticket.pathname || metadata.size !== ticket.size ||
      metadata.contentType.toLowerCase() !== ticket.contentType.toLowerCase()) {
    return badRequestResponse("저장된 영상 정보를 확인할 수 없습니다.");
  }

  const user = await User.collection.findOne({ email: auth.owner.email }, { projection: { profile: 1 } });
  await Transcript.updateOne({ _id: recordId, userId }, {
    $setOnInsert: {
      userId, fileName: ticket.fileName, blobPathname: ticket.pathname, blobContentType: ticket.contentType,
      blobSize: ticket.size, blobAccess: "private", interviewMode: "UPLOAD",
      question: entries.map(entry => entry.text).join(" / "), profileSnapshot: user?.profile ?? {},
      status: "processing", analysisStatus: "PENDING",
      nonverbalStatus: mediaKind === "video" ? "PENDING" : "SKIPPED",
    },
  }, { upsert: true });

  const job = await enqueueUploadAnalysis(recordId, userId, entries, false);
  return NextResponse.json({ ok: true, recordId: String(recordId), status: job?.status }, { status: 202 });
}

export async function GET(request: Request) {
  const auth = await requireRecordOwner();
  if (!auth.ok) return auth.response;
  const recordId = new URL(request.url).searchParams.get("recordId") ?? "";
  if (!recordId) return NextResponse.json({ enabled: process.env.UPLOAD_ANALYSIS_WORKER_ENABLED === "true" });
  if (!isValidObjectId(recordId)) return badRequestResponse("Invalid record.");
  const job = await getUploadAnalysis(new ObjectId(recordId), auth.owner.userId);
  if (!job) return notFoundResponse();
  const record = await getUploadRecord(recordId, auth.owner.userId);
  if (!record) return notFoundResponse();
  const ready = job.status === "needs_review";
  return NextResponse.json({
    ok: true,
    status: job.status,
    stage: job.stage,
    elapsedSeconds: job.attemptStartedAt ? Math.max(0, (Date.now() - job.attemptStartedAt.getTime()) / 1000) : undefined,
    fileName: record.fileName,
    hasVideo: getMediaKind({ fileName: record.fileName, contentType: record.blobContentType }) === "video",
    review: ready ? {
      fileName: record.fileName,
      transcript: record.normalizedTranscript || record.transcriptText,
      questions: job.questions ?? [],
      groups: job.groups ?? [],
    } : undefined,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request) {
  const auth = await requireRecordOwner();
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  const { recordId, action } = body ?? {};
  if (typeof recordId !== "string" || !isValidObjectId(recordId)) return badRequestResponse("Invalid record.");
  const userId = auth.owner.userId;
  const record = await getUploadRecord(recordId, userId);
  if (!record) return notFoundResponse();

  let changed: boolean;
  if (action === "retry") {
    changed = await retryUploadAnalysis(new ObjectId(recordId), userId);
  } else if (action === "confirm") {
    if (!record.qaPairs?.length) return badRequestResponse("답변 연결을 먼저 저장해 주세요.");
    const hasVideo = getMediaKind({ fileName: record.fileName, contentType: record.blobContentType }) === "video";
    changed = await resumeReviewedUploadAnalysis(new ObjectId(recordId), userId, hasVideo);
  } else {
    return badRequestResponse("Invalid analysis action.");
  }
  return NextResponse.json({ ok: changed }, { status: changed ? 202 : 409 });
}
