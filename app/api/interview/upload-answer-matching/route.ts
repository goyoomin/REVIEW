import { NextResponse } from "next/server";
import { checkApiRateLimit } from "@/lib/api/rate-limit";
import { requireRecordOwner, rateLimitedResponse } from "@/lib/api/record-access";
import { analyzeUploadAnswers } from "@/lib/analyze-upload-answers";

export const runtime = "nodejs";
export const maxDuration = 60;

const maxBodyBytes = 260_000;

export async function POST(req: Request) {
  const owner = await requireRecordOwner();
  if (!owner.ok) return owner.response;
  const limit = await checkApiRateLimit({
    scope: "upload_answer_matching", identifier: owner.owner.userId, limit: 20, windowSeconds: 3600,
  });
  if (!limit.ok) return rateLimitedResponse(limit.retryAfterSeconds);

  try {
    if (Number(req.headers.get("content-length")) > maxBodyBytes) {
      return NextResponse.json({ ok: false }, { status: 413 });
    }
    const raw = await req.text();
    if (Buffer.byteLength(raw) > maxBodyBytes) return NextResponse.json({ ok: false }, { status: 413 });
    let body;
    try { body = JSON.parse(raw); } catch {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    const { transcript, questions } = body ?? {};
    if (typeof transcript !== "string" || !transcript.trim() || transcript.length > 50_000 ||
      !Array.isArray(questions) || questions.length < 1 || questions.length > 3 ||
      !questions.every(question => typeof question === "string" && question.trim() && question.length <= 2000)) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const groups = await analyzeUploadAnswers(transcript, questions, req.signal);
    return NextResponse.json({ ok: true, groups });
  } catch {
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
