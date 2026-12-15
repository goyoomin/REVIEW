import { NextRequest, NextResponse } from "next/server";

import { enqueueDeletion, processDeletionTask } from "@/lib/deletion-outbox";
import {
  badRequestResponse,
  isValidObjectId,
} from "@/lib/api/record-access";
import { serializeTranscriptRecord } from "@/lib/api/serialize-record";
import { buildRecordScoreSummary } from "@/lib/record-score-summary";
import connectDB from "@/lib/mongodb";
import { normalizeQuestionAnswerPairs } from "@/lib/question-answer-association";
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis";
import { normalizeNonverbalSummary } from "@/lib/nonverbal/metrics";
import {
  getCurrentRecordOwner,
  getRecordOwnerFilter,
  type RecordOwnerContext,
} from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";
import { updateInterviewInput } from "@/lib/update-interview-input";
import { API_SECURITY_LIMITS } from "@/lib/config/security";

type TranscriptLookupDoc = {
  _id: { toString(): string } | string;
  fileName?: string;
  fileUrl?: string;
  blobPathname?: string;
};

type RecordOwnerFilter = ReturnType<typeof getRecordOwnerFilter>;

type OwnedRecordResult =
  | {
      owner: null;
      ownerFilter: null;
      record: null;
    }
  | {
      owner: RecordOwnerContext;
      ownerFilter: RecordOwnerFilter;
      record: unknown | null;
    };

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStringArray(value: unknown) {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}

function normalizeQaPairs(value: unknown) {
  return normalizeQuestionAnswerPairs(value);
}

function buildNonverbalRecordFilter(
  recordIds: string[],
  ownerUserId: string
) {
  return {
    recordId: { $in: recordIds },
    $or: [
      { userId: ownerUserId },
      { userId: "" },
      { userId: { $exists: false } },
    ],
  };
}

function getBlobLocator(record: { fileUrl?: unknown; blobPathname?: unknown }) {
  const pathname = normalizeText(record.blobPathname);
  if (pathname) return pathname;
  const url = normalizeText(record.fileUrl);
  try { return new URL(url).hostname.endsWith(".blob.vercel-storage.com") ? url : ""; } catch { return ""; }
}

async function getOwnedRecord(id: string): Promise<OwnedRecordResult> {
  const owner = await getCurrentRecordOwner();
  if (!owner) return { owner: null, ownerFilter: null, record: null };

  await connectDB();

  const ownerFilter = getRecordOwnerFilter(owner);
  const record = await Transcript.findOne({ _id: id, ...ownerFilter }).lean();

  return {
    owner,
    ownerFilter,
    record,
  };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return badRequestResponse("record id is invalid");
  }

  const { owner, record } = await getOwnedRecord(id);

  if (!owner) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  if (!record) {
    return NextResponse.json(
      { ok: false, message: "record not found" },
      { status: 404 }
    );
  }

  let nonverbal = normalizeNonverbalSummary(
    (record as { analysis?: { nonverbal?: unknown } }).analysis?.nonverbal ?? {}
  );

  const hasTranscriptNonverbal =
    nonverbal.overallScore !== null ||
    nonverbal.sampledFrames > 0 ||
    nonverbal.analyzedFrames > 0;

  if (!hasTranscriptNonverbal) {
    const latestNonverbal = (await NonverbalAnalysis.findOne({
      recordId: id,
      userId: owner.userId,
    })
      .sort({ createdAt: -1 })
      .lean()) as { analysis?: unknown } | null;

    if (latestNonverbal?.analysis) {
      nonverbal = normalizeNonverbalSummary(latestNonverbal.analysis);
    }
  }

  const scoreSummary = buildRecordScoreSummary(record as Record<string, unknown>);
  return NextResponse.json({
    ...serializeTranscriptRecord(record, { includeMediaUrl: true, includeDiagnostics: true }),
    analysisStatus: scoreSummary.analysisStatus,
    scoreSummary,
    nonverbal,
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return badRequestResponse("record id is invalid");
  }

  const { owner, ownerFilter, record } = await getOwnedRecord(id);

  if (!owner || !ownerFilter) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  if (!record) {
    return NextResponse.json(
      { ok: false, message: "record not found" },
      { status: 404 }
    );
  }

  const body = (await req.json().catch(() => null)) as
    | {
        fileName?: string;
        batchId?: string;
        applyToBatch?: boolean;
        question?: string;
        questions?: string[];
        qaPairs?: unknown[];
      }
    | null;

  const nextFileName = normalizeText(body?.fileName);
  const nextQuestion = normalizeText(body?.question);
  const nextQuestions = normalizeStringArray(body?.questions);
  const nextQaPairs = normalizeQaPairs(body?.qaPairs);
  const hasMetadataUpdate =
    Boolean(nextQuestion) || nextQuestions.length > 0 || nextQaPairs.length > 0;
  if (nextFileName.length > 255 || nextQuestion.length > API_SECURITY_LIMITS.feedbackMaxQuestionChars ||
      nextQuestions.length > API_SECURITY_LIMITS.feedbackMaxQaPairs || nextQuestions.some(value => value.length > API_SECURITY_LIMITS.feedbackMaxQuestionChars) ||
      nextQaPairs.length > API_SECURITY_LIMITS.feedbackMaxQaPairs || nextQaPairs.some(pair => pair.questionText.length > API_SECURITY_LIMITS.feedbackMaxQuestionChars || pair.answerText.length > API_SECURITY_LIMITS.feedbackMaxQaTextChars)) {
    return badRequestResponse("update payload is too large");
  }

  if (!nextFileName && !hasMetadataUpdate) {
    return NextResponse.json(
      { ok: false, message: "update payload is required" },
      { status: 400 }
    );
  }

  if (hasMetadataUpdate) {
    const mergedQuestion =
      nextQuestion || (nextQuestions.length > 0 ? nextQuestions.join(" / ") : "");

    const result = await updateInterviewInput(id, ownerFilter, {
      ...(mergedQuestion ? { question: mergedQuestion } : {}),
      ...(nextQaPairs.length > 0 ? { qaPairs: nextQaPairs } : {}),
    });
    if (result.status !== "saved") return NextResponse.json({ ok: false, error: "기록이 변경되었습니다. 다시 시도해 주세요." }, { status: result.status === "missing" ? 404 : 409 });
    if (!nextFileName) return NextResponse.json({
      ok: true,
      id,
      question: mergedQuestion,
      qaPairs: nextQaPairs,
      updatedCount: 1,
    });
  }

  const recordBatchId = normalizeText(
    (record as { batchId?: unknown }).batchId
  );
  const requestedBatchId = normalizeText(body?.batchId);
  const shouldApplyToBatch = body?.applyToBatch === true;
  const normalizedBatchId = shouldApplyToBatch
    ? requestedBatchId || recordBatchId
    : "";

  if (normalizedBatchId) {
    const recordsInBatch = (await Transcript.find({
      batchId: normalizedBatchId,
      ...ownerFilter,
    })
      .select("_id fileName")
      .lean()) as TranscriptLookupDoc[];

    if (recordsInBatch.length > 0) {
      const recordIds = recordsInBatch.map((item) => String(item._id));

      await Promise.all([
        Transcript.updateMany(
          { batchId: normalizedBatchId, ...ownerFilter },
          { $set: { fileName: nextFileName, updatedAt: new Date() } }
        ),
        NonverbalAnalysis.updateMany(
          buildNonverbalRecordFilter(recordIds, owner.userId),
          { $set: { fileName: nextFileName } }
        ),
      ]);

      return NextResponse.json({
        ok: true,
        id,
        batchId: normalizedBatchId,
        fileName: nextFileName,
        updatedCount: recordsInBatch.length,
      });
    }
  }

  await Promise.all([
    Transcript.findOneAndUpdate(
      { _id: id, ...ownerFilter },
      {
        $set: {
          fileName: nextFileName,
          updatedAt: new Date(),
        },
      },
      { new: true }
    ),
    NonverbalAnalysis.updateMany(
      buildNonverbalRecordFilter([id], owner.userId),
      { $set: { fileName: nextFileName } }
    ),
  ]);

  return NextResponse.json({
    ok: true,
    id,
    fileName: nextFileName,
    updatedCount: 1,
  });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return badRequestResponse("record id is invalid");
  }

  const { owner, ownerFilter, record } = await getOwnedRecord(id);

  if (!owner || !ownerFilter) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  if (!record) {
    return NextResponse.json(
      { ok: false, message: "record not found" },
      { status: 404 }
    );
  }

  const recordBatchId = normalizeText((record as { batchId?: unknown }).batchId);
  const requestedBatchId = req.nextUrl.searchParams.get("batchId")?.trim() ?? "";
  // The archive groups unbatched records under their own record ID.
  const expectedBatchId = recordBatchId || String((record as TranscriptLookupDoc)._id);
  if (requestedBatchId && requestedBatchId !== expectedBatchId) return badRequestResponse("기록의 묶음 정보가 변경되었습니다. 새로고침 후 다시 삭제해 주세요.");
  const targets = recordBatchId
    ? await Transcript.find({ batchId: recordBatchId, ...ownerFilter }).select("_id fileUrl blobPathname").lean() as TranscriptLookupDoc[]
    : [record as TranscriptLookupDoc];
  const recordIds = targets.map(item => String(item._id)).sort();
  const blobLocators = [...new Set(targets.map(getBlobLocator).filter(Boolean))].sort();
  try {
    const taskId = await enqueueDeletion({ kind: "records", ownerId: owner.userId, recordUserIds: [...owner.recordUserIds].sort(), recordIds, blobLocators });
    const completed = await processDeletionTask(taskId);
    return NextResponse.json({ ok: true, id, batchId: recordBatchId || undefined, deletionPending: !completed }, { status: completed ? 200 : 202 });
  } catch {
    return NextResponse.json({ ok: false, error: "삭제 작업을 저장하지 못했습니다. 다시 시도해 주세요." }, { status: 503 });
  }
}
