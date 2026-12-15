import { NextResponse } from "next/server";
import { serializeTranscriptRecord } from "@/lib/api/serialize-record";
import { RECORD_LIST_LIMIT } from "@/lib/config/pagination";
import { buildDerivedInterviewAnalysis } from "@/lib/feedback";
import { buildNormalizedInterviewResult } from "@/lib/interview-result-normalizer";
import { activityScore } from "@/lib/interview-activity";
import connectDB from "@/lib/mongodb";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";
import { dashboardRecord, dashboardScoredRecordFilter, DASHBOARD_RECORD_LIMIT, DASHBOARD_PROJECTION } from "@/lib/dashboard-record";

export async function GET(request: Request) {
  const owner = await getCurrentRecordOwner();
  if (!owner) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const dashboard = new URL(request.url).searchParams.get("scope") === "dashboard";
  const query = Transcript.find({ ...getRecordOwnerFilter(owner), ...(dashboard ? dashboardScoredRecordFilter() : {}) }).sort({ createdAt: -1 });
  query.limit(dashboard ? DASHBOARD_RECORD_LIMIT : RECORD_LIST_LIMIT);
  if (dashboard) query.select(DASHBOARD_PROJECTION);
  const records = await query.lean();
  if (dashboard) return NextResponse.json(records.filter(record => activityScore(record) !== null).map(dashboardRecord), { headers: { "Cache-Control": "private, no-store" } });

  return NextResponse.json(
    records.map((record) => {
      const serialized = serializeTranscriptRecord(record);
      const analysis = serialized.analysis as Record<string, unknown>;
      const transcript =
        serialized.normalizedTranscript ||
        serialized.transcriptText;
      const questions = serialized.qaPairs
        .map((item) =>
          typeof item === "object" && item !== null && "questionText" in item
            ? String(item.questionText)
            : ""
        )
        .filter(Boolean);
      const analysisInput = {
        transcript,
        question: serialized.question,
        questions,
        qaPairs: serialized.qaPairs,
        speakingSpeed: analysis.speakingSpeed,
        silenceAnalysis: analysis.silenceAnalysis,
        silenceTime: analysis.silenceTime,
        fillerWord: analysis.fillerWord,
        nonverbal: analysis.nonverbal,
        profileSnapshot: serialized.profileSnapshot,
      };
      const dashboardAnalysis = buildNormalizedInterviewResult({
        media: record,
        storedResult: serialized.resultAnalysis,
        storedFeedback: serialized.feedback,
        analysisStatus: serialized.analysisStatus,
        analysisVersion: serialized.analysisVersion,
        analyzedAt: serialized.analyzedAt,
        fallbackAnalyzedAt: serialized.updatedAt || serialized.createdAt,
        input: analysisInput,
      });
      const derivedAnalysis = buildDerivedInterviewAnalysis(analysisInput);
      const hasNormalizedCompetencies = Object.values(
        dashboardAnalysis.competencyScores
      ).some((score) => typeof score === "number");
      return {
        ...serialized,
        analysisStatus: dashboardAnalysis.analysisStatus,
        dashboardAnalysis: {
          overallScore: activityScore(serialized),
          competencyScores: hasNormalizedCompetencies
            ? dashboardAnalysis.competencyScores
            : {
                relevance: derivedAnalysis.metricScores.relevance,
                structure: derivedAnalysis.metricScores.structure,
                specificity: derivedAnalysis.metricScores.specificity,
                delivery: derivedAnalysis.metricScores.keyDelivery,
                fluency: derivedAnalysis.metricScores.fluency,
                speakingPace: derivedAnalysis.metricScores.speakingPace,
              },
          analysisStatus: dashboardAnalysis.analysisStatus,
        },
      };
    })
  );
}
