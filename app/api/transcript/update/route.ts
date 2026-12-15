import { NextResponse } from "next/server";

import {
  badRequestResponse,
  isValidObjectId,
  requireRecordOwner,
} from "@/lib/api/record-access";
import { API_SECURITY_LIMITS } from "@/lib/config/security";
import connectDB from "@/lib/mongodb";
import { getRecordOwnerFilter } from "@/lib/record-ownership";
import { normalizeTranscriptForDisplay } from "@/lib/transcript-utils";
import { updateInterviewInput } from "@/lib/update-interview-input";

export const runtime = "nodejs";

type UpdateTranscriptRequestBody = {
  recordId?: string;
  editedText?: string;
};

export async function POST(req: Request) {
  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;

    const owner = ownerResult.owner;
    const body = (await req.json().catch(() => null)) as UpdateTranscriptRequestBody | null;

    const recordId =
      typeof body?.recordId === "string" ? body.recordId.trim() : "";
    const editedText =
      typeof body?.editedText === "string" ? body.editedText.trim() : "";
    const normalizedTranscript = normalizeTranscriptForDisplay(editedText);

    if (!recordId) {
      return NextResponse.json(
        { ok: false, error: "recordId가 필요합니다." },
        { status: 400 }
      );
    }

    if (!isValidObjectId(recordId)) {
      return badRequestResponse("recordId is invalid");
    }

    if (!editedText) {
      return NextResponse.json(
        { ok: false, error: "editedText가 비어 있습니다." },
        { status: 400 }
      );
    }

    if (editedText.length > API_SECURITY_LIMITS.feedbackMaxTranscriptChars) {
      return badRequestResponse(
        `editedText must be ${API_SECURITY_LIMITS.feedbackMaxTranscriptChars} characters or fewer`
      );
    }

    await connectDB();
    const result = await updateInterviewInput(recordId, getRecordOwnerFilter(owner), { editedText, normalizedTranscript });
    if (result.status === "conflict") return NextResponse.json({ ok: false, error: "분석 상태가 변경되었습니다. 다시 저장해 주세요." }, { status: 409 });
    const updatedRecord = result.status === "saved" ? result.record : null;

    if (!updatedRecord) {
      return NextResponse.json(
        { ok: false, error: "해당 record를 찾을 수 없습니다." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ok: true,
      data: {
        recordId: String(updatedRecord._id),
        analysis: updatedRecord.analysis,
        analysisStatus: updatedRecord.analysisStatus,
        qaPairs: updatedRecord.qaPairs ?? [],
        transcript: {
          originalText:
            updatedRecord.rawTranscript ?? updatedRecord.transcriptText ?? "",
          editedText:
            updatedRecord.normalizedTranscript ??
            updatedRecord.editedText ??
            "",
        },
      },
    });
  } catch (error) {
    console.error("transcript update api error:", error);

    return NextResponse.json(
      { ok: false, error: "전사 수정 저장 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
