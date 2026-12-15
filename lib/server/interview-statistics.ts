import "server-only";
import Transcript from "@/models/Transcript";
import { summarizeInterviewStatistics } from "@/lib/interview-statistics";
import type { getRecordOwnerFilter } from "@/lib/record-ownership";

/** Caller authenticates and connects; read fresh, minimal fields and no cached results. */
export async function loadInterviewStatistics(ownerFilter: ReturnType<typeof getRecordOwnerFilter>) {
  const records = await Transcript.find(ownerFilter).select("resultAnalysis.overallScore feedback.scoreBreakdown.overallScore analysisStatus").lean();
  return summarizeInterviewStatistics(records);
}
