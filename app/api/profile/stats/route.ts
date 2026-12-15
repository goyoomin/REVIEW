import { NextResponse } from "next/server";

import connectDB from "@/lib/mongodb";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import { loadInterviewStatistics } from "@/lib/server/interview-statistics";

export const runtime = "nodejs";

export async function GET() {
  try {
    const owner = await getCurrentRecordOwner();
    if (!owner) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    await connectDB();

    const { totalCount, avgScore, measuredCount } = await loadInterviewStatistics(getRecordOwnerFilter(owner));

    return NextResponse.json({
      ok: true,
      totalCount,
      avgScore,
      measuredCount,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("profile stats api error:", error);

    return NextResponse.json(
      {
        ok: false,
        error: "통계 조회 중 오류가 발생했습니다.",
      },
      { status: 500 }
    );
  }
}
