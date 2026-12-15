import { requireRecordOwner } from "@/lib/api/record-access";
import { analyzeRecordFeedback } from "@/lib/analyze-record-feedback";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await requireRecordOwner();
  if (!auth.ok) return auth.response;
  return analyzeRecordFeedback(req, auth.owner);
}
