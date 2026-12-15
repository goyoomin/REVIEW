export const runtime = "nodejs";

import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    {
      ok: false,
      error: "This test endpoint has been retired.",
    },
    { status: 410 }
  );
}
