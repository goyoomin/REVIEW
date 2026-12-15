import { NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  isValidObjectId,
  requireRecordOwner,
} from "@/lib/api/record-access";
import { serializeTranscriptRecord } from "@/lib/api/serialize-record";
import connectDB from "@/lib/mongodb";
import { getRecordOwnerFilter } from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";
import { updateInterviewInput } from "@/lib/update-interview-input";
import { normalizeTranscriptForDisplay } from "@/lib/transcript-utils";
import { API_SECURITY_LIMITS } from "@/lib/config/security";

type Params = {
  params: Promise<{
    id: string;
  }>;
};

type PatchFeedbackRecordBody = {
  transcriptText?: unknown;
  status?: unknown;
};

const ALLOWED_STATUSES = new Set(["processing", "completed", "failed"]);

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;

    const owner = ownerResult.owner;

    const { id } = await params;
    if (!isValidObjectId(id)) {
      return badRequestResponse("record id is invalid");
    }

    const body = (await req.json().catch(() => null)) as PatchFeedbackRecordBody | null;
    const transcriptText =
      typeof body?.transcriptText === "string" ? body.transcriptText.trim() : "";
    const status = typeof body?.status === "string" ? body.status.trim() : "";
    const update: Record<string, unknown> = {};

    if (transcriptText) {
      if (transcriptText.length > API_SECURITY_LIMITS.feedbackMaxTranscriptChars) return badRequestResponse("transcript is too long");
      update.transcriptText = transcriptText;
    }

    if (status) {
      if (!ALLOWED_STATUSES.has(status)) {
        return badRequestResponse("status is invalid");
      }
      update.status = status;
    }

    if (Object.keys(update).length === 0) {
      return badRequestResponse("update payload is required");
    }

    await connectDB();

    if (transcriptText) {
      const result = await updateInterviewInput(id, getRecordOwnerFilter(owner), {
        transcriptText, editedText: transcriptText, normalizedTranscript: normalizeTranscriptForDisplay(transcriptText),
      });
      if (result.status !== "saved") return NextResponse.json({ ok: false, error: "기록이 변경되었습니다." }, { status: result.status === "missing" ? 404 : 409 });
      return NextResponse.json({ ok: true, transcript: serializeTranscriptRecord(result.record) });
    }

    const updatedTranscript = await Transcript.findOneAndUpdate(
      { _id: id, ...getRecordOwnerFilter(owner) },
      { $set: update },
      { new: true }
    );

    if (!updatedTranscript) {
      return NextResponse.json(
        { ok: false, error: "해당 transcript를 찾을 수 없습니다." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ok: true,
      transcript: serializeTranscriptRecord(updatedTranscript),
    });
  } catch (caughtError: unknown) {
    const message =
      caughtError instanceof Error ? caughtError.message : "Transcript update failed";
    const error = {
      message:
        process.env.NODE_ENV !== "production"
          ? message
          : "Transcript update failed",
    };

    return NextResponse.json(
      {
        ok: false,
        error: error.message || "Transcript 수정 중 오류가 발생했습니다.",
      },
      { status: 500 }
    );
  }
}
