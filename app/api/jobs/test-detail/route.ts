import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(
    { ok: false, error: "This diagnostic endpoint has been retired." },
    { status: 410 }
  );
}
