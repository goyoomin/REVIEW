import { isValidObjectId } from "@/lib/api/record-access";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import connectDB from "@/lib/mongodb";
import Transcript from "@/models/Transcript";
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis";
import { buildInterviewReport, object } from "@/lib/pdf/interview-report-data";
import { renderInterviewReport } from "@/lib/pdf/render-interview-report";
import { INTERVIEW_REPORT_TEMPLATE_VERSION } from "@/lib/pdf/report-version";
import { createHash } from "node:crypto";
import { checkApiRateLimit } from "@/lib/api/rate-limit";
import { API_RATE_LIMITS } from "@/lib/config/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff", "X-REVIEW-PDF-Template": INTERVIEW_REPORT_TEMPLATE_VERSION };
  const error = (status: number, message: string) => Response.json({ ok: false, error: message }, { status, headers });
  let stage = "authentication";
  try {
    const owner = await getCurrentRecordOwner();
    if (!owner) return error(401, "로그인이 필요합니다.");
    const { id } = await params;
    if (!isValidObjectId(id)) return error(400, "올바르지 않은 기록 ID입니다.");
    stage = "database";
    await connectDB();
    const record = await Transcript.findOne({ _id: id, ...getRecordOwnerFilter(owner) }).lean();
    if (!record) return error(404, "면접 기록을 찾을 수 없습니다.");
    stage = "rate-limit";
    const limit = await checkApiRateLimit({ scope: "pdf", identifier: owner.userId, ...API_RATE_LIMITS.pdf });
    if (!limit.ok) return Response.json({ ok: false, error: "PDF 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, { status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfterSeconds) } });
    stage = "nonverbal-read";
    const embedded = object(object(record.analysis).nonverbal);
    const hasEmbedded = [embedded.overallScore, embedded.sampledFrames, embedded.processedFrames, embedded.analyzedFrames].some(value => typeof value === "number" && value > 0);
    const separate = hasEmbedded ? null : await NonverbalAnalysis.findOne({ recordId: id, userId: owner.userId }).sort({ createdAt: -1 }).lean();
    stage = "report-data";
    const report = buildInterviewReport(record, object(separate).analysis);
    stage = "render";
    const buffer = await renderInterviewReport(report);
    stage = "response";
    if (buffer.length < 8 || buffer.subarray(0, 5).toString() !== "%PDF-") throw new Error("Invalid PDF output");
    const asciiDate = /^\d{4}-\d{2}-\d{2}$/.test(report.date) ? report.date : "unknown-date";
    return new Response(new Uint8Array(buffer), {
      headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="REVIEW_interview_${asciiDate}_${report.code}.pdf"; filename*=UTF-8''${encodeURIComponent(report.fileName)}`, "Content-Length": String(buffer.length), "X-REVIEW-PDF-SHA256": createHash("sha256").update(buffer).digest("hex") },
    });
  } catch (failure) {
    // Do not log exception messages/stacks: they can contain DB URIs or report text.
    const code = object(failure).code;
    const errorCode = typeof code === "string" && ["ENOENT", "EACCES", "EMFILE", "ENOSPC", "ECONNRESET", "ETIMEDOUT"].includes(code) ? code : undefined;
    console.error("[interview-pdf] Generation failed", { stage, errorType: failure instanceof Error ? failure.name : "UnknownError", errorCode });
    return error(500, "PDF를 생성하지 못했습니다. 다시 시도해 주세요.");
  }
}
