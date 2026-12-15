import { NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import { concernResultLink, type PracticeConcern } from "@/lib/concern-practice";
import Transcript from "@/models/Transcript";

const metric = (field: string) => ({ [field]: { $gte: 0, $lte: 100, $type: "number" } });
const conditions: Record<PracticeConcern, Record<string, unknown>> = {
  structure: { $or: [metric("resultAnalysis.competencyScores.structure"), metric("feedback.metricScores.structure")] },
  content: { $or: [metric("resultAnalysis.competencyScores.specificity"), metric("feedback.metricScores.specificity"), { "resultAnalysis.questionResults.improvements.0": { $exists: true } }, { "resultAnalysis.questionResults.strengths.0": { $exists: true } }, { "feedback.questionFeedbacks.feedback": { $regex: "\\S" } }, { "feedback.questionFeedbacks.improvement": { $regex: "\\S" } }] },
  speed: { "analysis.speakingSpeed.spm": { $gt: 0 } },
  filler: { "analysis.fillerWord.status": { $in: ["analyzed", "text_only"] } },
  confidence: { $or: ["overallScore", "sampledFrames", "processedFrames", "analyzedFrames"].map(key => ({ [`analysis.nonverbal.${key}`]: { $gt: 0 } })).concat([{ "analysis.speakingSpeed.spm": { $gt: 0 } }]) },
};
export async function GET() {
  const owner = await getCurrentRecordOwner();
  if (!owner) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    await connectDB();
    // At most one eligible record per concern, even when the latest 100 are unfinished.
    const entries = await Promise.all((Object.keys(conditions) as PracticeConcern[]).map(async concern => {
      const records = await Transcript.find({ $and: [getRecordOwnerFilter(owner), { analysisStatus: { $nin: ["PENDING", "PROCESSING", "FAILED"] } }, conditions[concern]] })
        .sort({ createdAt: -1, _id: -1 }).limit(1)
        .select("_id createdAt analysisStatus analysis.speakingSpeed.spm analysis.fillerWord.status analysis.nonverbal.overallScore analysis.nonverbal.sampledFrames analysis.nonverbal.processedFrames analysis.nonverbal.analyzedFrames resultAnalysis.competencyScores resultAnalysis.questionResults.improvements resultAnalysis.questionResults.strengths feedback.metricScores feedback.questionFeedbacks.feedback feedback.questionFeedbacks.improvement").lean();
      return [concern, concernResultLink(records.map(record => ({ ...record, _id: String(record._id) })), concern)] as const;
    }));
    const links = Object.fromEntries(entries);
    return NextResponse.json({ ok: true, links }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "연습 결과를 불러오지 못했습니다." }, { status: 503 });
  }
}
