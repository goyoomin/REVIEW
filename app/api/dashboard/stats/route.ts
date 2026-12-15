import { NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";
import { activityScore } from "@/lib/interview-activity";
import { dashboardScoredRecordFilter } from "@/lib/dashboard-record";

export async function GET() {
  const owner = await getCurrentRecordOwner();
  if (!owner) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    await connectDB();
    const numeric = (field: string) => ({ $convert: { input: field, to: "double", onError: 0, onNull: 0 } });
    const [totals] = await Transcript.aggregate([
      { $match: { ...getRecordOwnerFilter(owner), ...dashboardScoredRecordFilter() } },
      { $project: { createdAt: 1, seconds: { $floor: { $add: [0.5, { $max: [0, numeric("$analysis.speakingSpeed.speechDurationSeconds"), numeric("$analysis.nonverbal.durationSeconds")] }] } } } },
      { $group: {
        _id: null, totalCount: { $sum: 1 }, totalSeconds: { $sum: "$seconds" },
        weeklySeconds: { $sum: { $cond: [{ $and: [{ $gte: ["$createdAt", new Date(Date.now() - 7 * 86400000)] }, { $lte: ["$createdAt", new Date()] }] }, "$seconds", 0] } },
      } },
    ]);
    const candidates = await Transcript.aggregate([
      { $match: { ...getRecordOwnerFilter(owner), ...dashboardScoredRecordFilter() } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 6 },
      { $project: { analysisStatus: 1, "resultAnalysis.overallScore": 1, "feedback.scoreBreakdown.overallScore": 1 } },
    ]);
    const scores = candidates.map(activityScore).filter((value: number | null): value is number => value !== null);
    const scoreDelta = scores.length === 6 ? Math.round((scores[0] + scores[1] + scores[2] - scores[3] - scores[4] - scores[5]) / 3) : null;
    return NextResponse.json({ ok: true, totalCount: totals?.totalCount ?? 0, totalSeconds: totals?.totalSeconds ?? 0, weeklySeconds: totals?.weeklySeconds ?? 0, scoreDelta }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "연습 시간 집계를 불러오지 못했습니다." }, { status: 503 });
  }
}
