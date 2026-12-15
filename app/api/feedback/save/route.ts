import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error:
        "This endpoint has been retired. Feedback is stored on Transcript.feedback.",
    },
    { status: 410 }
  );
}