import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { nonverbalOutcomeTrace } from "@/lib/analysis/provenance";
import {
  badRequestResponse,
  isValidObjectId,
  notFoundResponse,
  requireRecordOwner,
} from "@/lib/api/record-access";
import connectDB from "@/lib/mongodb";
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis";
import {
  normalizeNonverbalSummary,
  shouldReplaceNonverbalAnalysis,
} from "@/lib/nonverbal/metrics";
import { getRecordMediaKind } from "@/lib/config/media";
import { getRecordOwnerFilter } from "@/lib/record-ownership";
import { persistConditionalSourceAndRecompute } from "@/lib/interview-result-persistence";
import { INTERVIEW_ANALYSIS_VERSION } from "@/lib/interview-result-normalizer";
import Transcript from "@/models/Transcript";

export const runtime = "nodejs";

function toObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) return {};
  return value as Record<string, unknown>;
}

function getAnalysisPayload(body: unknown) {
  const bodyObject = toObject(body);
  const analysisValue = bodyObject.analysis;
  const source =
    typeof analysisValue === "object" && analysisValue !== null
      ? (analysisValue as Record<string, unknown>)
      : bodyObject;

  return normalizeNonverbalSummary(source);
}

function getRecordId(body: unknown) {
  const bodyObject = toObject(body);
  return typeof bodyObject.recordId === "string" ? bodyObject.recordId.trim() : "";
}

function getAttemptId(body: unknown) {
  const value = toObject(body).attemptId;
  return typeof value === "string" ? value.trim() : "";
}

function hasNonverbalSignal(value: ReturnType<typeof normalizeNonverbalSummary>) {
  return (
    (typeof value.overallScore === "number" && value.overallScore >= 0) ||
    value.sampledFrames > 0 ||
    value.analyzedFrames > 0 ||
    value.processedFrames > 0
  );
}

type StoredRecord = Record<string, unknown>;
type OwnerFilter = ReturnType<typeof getRecordOwnerFilter>;
const validAttemptId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const attemptConflict = () => NextResponse.json({
  ok: false, code: "NONVERBAL_ATTEMPT_CONFLICT",
  message: "현재 비언어 분석 시도가 변경되었거나 종료되었습니다. 최신 상태를 확인해 주세요.",
}, { status: 409 });

async function readOwnedRecord(recordId: string, ownerFilter: OwnerFilter) {
  return await Transcript.findOne({ _id: recordId, ...ownerFilter }).lean() as StoredRecord | null;
}

async function commitAttempt(
  recordId: string, ownerFilter: OwnerFilter, attemptId: string,
  stage: "COMPLETED" | "FAILED", message = "",
  incoming?: ReturnType<typeof normalizeNonverbalSummary>, legacyAnalysis?: unknown, execution?: unknown,
) {
  return persistConditionalSourceAndRecompute({
    readLatest: () => readOwnedRecord(recordId, ownerFilter),
    isCurrent: record => record.nonverbalAttemptId === attemptId && record.nonverbalStatus === "PROCESSING",
    prepareSource: record => {
      const analysis = toObject(record.analysis);
      const previous = normalizeNonverbalSummary(analysis.nonverbal ?? legacyAnalysis ?? {});
      const retained = incoming && hasNonverbalSignal(previous) && !shouldReplaceNonverbalAnalysis(previous, incoming);
      const selected = incoming ? retained ? previous : incoming : analysis.nonverbal;
      const provenance = toObject(record.analysisProvenance);
      return {
        ...record,
        analysisProvenance: { ...provenance, nonverbal: nonverbalOutcomeTrace(provenance.nonverbal, attemptId, stage, execution, selected, Boolean(retained)) },
        analysis: incoming ? { ...analysis, nonverbal: retained ? previous : incoming } : analysis,
        nonverbalStatus: stage,
        nonverbalError: stage === "FAILED" ? message || "MediaPipe analysis failed" : "",
        nonverbalUpdatedAt: new Date(),
      };
    },
    commit: async (snapshot, revision, source, recomputed) => {
      const revisionFilter = snapshot.analysisRevision == null
        ? { $or: [{ analysisRevision: revision }, { analysisRevision: { $exists: false } }, { analysisRevision: null }] }
        : { analysisRevision: revision };
      return await Transcript.findOneAndUpdate(
        { _id: recordId, ...ownerFilter, nonverbalAttemptId: attemptId, nonverbalStatus: "PROCESSING", ...revisionFilter },
        {
          $set: {
            ...(incoming ? { "analysis.nonverbal": toObject(source.analysis).nonverbal } : {}),
            "analysisProvenance.nonverbal": toObject(source.analysisProvenance).nonverbal,
            "analysisProvenance.content": recomputed.provenance.content,
            "analysisProvenance.aggregation": recomputed.provenance.aggregation,
            nonverbalStatus: source.nonverbalStatus,
            nonverbalError: source.nonverbalError,
            nonverbalUpdatedAt: source.nonverbalUpdatedAt,
            // Keep the terminal attempt ID for idempotent replies after reload/restart.
            resultAnalysis: recomputed.resultAnalysis,
            analysisStatus: recomputed.analysisStatus,
            analyzedAt: new Date(),
            analysisVersion: INTERVIEW_ANALYSIS_VERSION,
          },
          $inc: { analysisRevision: 1 },
        },
        { new: true, lean: true },
      ) as StoredRecord | null;
    },
  });
}

function successResponse(recordId: string, record: StoredRecord, id: string, reused = false) {
  return NextResponse.json({
    ok: true, reused, id,
    data: {
      recordId, fileName: record.fileName,
      analysis: normalizeNonverbalSummary(toObject(record.analysis).nonverbal),
      createdAt: record.nonverbalUpdatedAt ?? null,
      resultAnalysis: record.resultAnalysis,
      analysisStatus: record.analysisStatus,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;
    const body = await req.json().catch(() => null);
    const recordId = getRecordId(body);
    const attemptId = getAttemptId(body);
    if (!isValidObjectId(recordId)) return badRequestResponse("recordId is invalid");
    if (!attemptId) return badRequestResponse("attemptId is required; reload the analysis page");
    if (!validAttemptId(attemptId)) return badRequestResponse("attemptId is invalid");
    await connectDB();
    const owner = ownerResult.owner;
    const ownerFilter = getRecordOwnerFilter(owner);
    const record = await readOwnedRecord(recordId, ownerFilter);
    if (!record) return notFoundResponse();
    if (record.nonverbalAttemptId !== attemptId) return attemptConflict();
    if (record.nonverbalStatus === "COMPLETED") return successResponse(recordId, record, "", true);
    if (record.nonverbalStatus !== "PROCESSING") return attemptConflict();

    const legacy = await NonverbalAnalysis.findOne({ recordId, userId: owner.userId }).select("analysis").lean();
    const saved = await commitAttempt(recordId, ownerFilter, attemptId, "COMPLETED", "", getAnalysisPayload(body), legacy?.analysis, toObject(body).provenance);
    if (!saved) {
      const latest = await readOwnedRecord(recordId, ownerFilter);
      if (latest?.nonverbalAttemptId === attemptId && latest.nonverbalStatus === "COMPLETED") return successResponse(recordId, latest, "", true);
      return attemptConflict();
    }

    // Only a committed winner can update the legacy mirror. COMPLETED is terminal:
    // start/skip/fail cannot supersede it, so a stale attempt cannot reach this write.
    let id = "";
    try {
      const mirror = await NonverbalAnalysis.findOneAndUpdate(
        { recordId, userId: owner.userId },
        { $set: { recordId, userId: owner.userId, fileName: saved.fileName, analysis: toObject(saved.analysis).nonverbal } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      id = String(mirror._id);
    } catch {
      // The committed Transcript remains authoritative even if the mirror is unavailable.
      console.error("[nonverbal] legacy mirror sync failed");
    }
    return successResponse(recordId, saved, id);
  } catch (error) {
    console.error("nonverbal save error:", { errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, message: "비언어 분석 결과 저장 중 오류가 발생했습니다." }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;

    const owner = ownerResult.owner;

    await connectDB();

    const recordId = req.nextUrl.searchParams.get("recordId")?.trim() ?? "";

    if (!recordId) {
      return badRequestResponse("recordId is required");
    }

    if (!isValidObjectId(recordId)) {
      return badRequestResponse("recordId is invalid");
    }

    const ownerFilter = getRecordOwnerFilter(owner);
    const record = (await Transcript.findOne({
      _id: recordId,
      ...ownerFilter,
    })
      .select("_id fileName analysis.nonverbal nonverbalStatus nonverbalError nonverbalAttemptId")
      .lean()) as
      | {
          fileName?: unknown;
          analysis?: {
            nonverbal?: unknown;
          };
          nonverbalStatus?: unknown;
          nonverbalError?: unknown;
          nonverbalAttemptId?: unknown;
        }
      | null;

    if (!record) {
      return notFoundResponse();
    }

    // During a managed attempt, old embedded/mirrored results are not its completion.
    if (record.nonverbalAttemptId && record.nonverbalStatus !== "COMPLETED") {
      return NextResponse.json({ ok: true, data: {
        id: "", recordId, fileName: record.fileName, analysis: null,
        status: record.nonverbalStatus, error: record.nonverbalError || "", createdAt: null,
      } });
    }

    const latest = await NonverbalAnalysis.findOne({
      recordId,
      $or: [
        { userId: owner.userId },
        { userId: "" },
        { userId: { $exists: false } },
      ],
    })
      .sort({ createdAt: -1 })
      .lean();

    // The record is the committed source used by resultAnalysis and /api/records/:id.
    // Older collection documents can be missing live score fields stripped by the schema.
    const embeddedAnalysis = normalizeNonverbalSummary(record.analysis?.nonverbal ?? {});
    if (hasNonverbalSignal(embeddedAnalysis) || !latest) {

      if (hasNonverbalSignal(embeddedAnalysis)) {
        return NextResponse.json({
          ok: true,
          data: {
            id: latest ? String(latest._id) : "",
            recordId,
            fileName:
              typeof record.fileName === "string" ? record.fileName.trim() : "",
            analysis: embeddedAnalysis,
            status: "COMPLETED",
            error: "",
            createdAt: latest?.createdAt ?? null,
          },
        });
      }

      return NextResponse.json({
        ok: true,
        data: {
          id: "",
          recordId,
          fileName:
            typeof record.fileName === "string" ? record.fileName.trim() : "",
          analysis: null,
          status:
            typeof record.nonverbalStatus === "string"
              ? record.nonverbalStatus
              : "PENDING",
          error:
            typeof record.nonverbalError === "string" ? record.nonverbalError : "",
          createdAt: null,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      data: {
        id: String(latest._id),
        recordId: String(latest.recordId ?? ""),
        fileName: latest.fileName ?? "",
        analysis: normalizeNonverbalSummary(latest.analysis ?? {}),
        status: "COMPLETED",
        error: "",
        createdAt: latest.createdAt ?? null,
      },
    });
  } catch (error) {
    console.error("nonverbal get error:", error);

    return NextResponse.json(
      {
        ok: false,
        message: "비언어 분석 결과 조회 중 오류가 발생했습니다.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;
    const body = await req.json().catch(() => null);
    const recordId = getRecordId(body);
    const action = toObject(body).action;
    const attemptId = getAttemptId(body);
    if (!isValidObjectId(recordId)) return badRequestResponse("recordId is invalid");
    if (!["start", "skip", "fail"].includes(String(action))) return badRequestResponse("action is invalid");
    if (action === "fail" && !validAttemptId(attemptId)) return badRequestResponse("a valid attemptId is required");
    await connectDB();
    const ownerFilter = getRecordOwnerFilter(ownerResult.owner);
    const record = await readOwnedRecord(recordId, ownerFilter);
    if (!record) return notFoundResponse();
    if (action === "fail") {
      if (record.nonverbalAttemptId !== attemptId) return attemptConflict();
      if (record.nonverbalStatus === "FAILED") return NextResponse.json({ ok: true, data: { acquired: false, reused: true, status: "FAILED" } });
      if (record.nonverbalStatus !== "PROCESSING") return attemptConflict();
      const message = typeof toObject(body).message === "string" ? String(toObject(body).message).trim().slice(0, 500) : "";
      const saved = await commitAttempt(recordId, ownerFilter, attemptId, "FAILED", message, undefined, undefined, toObject(body).provenance);
      if (!saved) {
        const latest = await readOwnedRecord(recordId, ownerFilter);
        if (latest?.nonverbalAttemptId === attemptId && latest.nonverbalStatus === "FAILED") return NextResponse.json({ ok: true, data: { acquired: false, reused: true, status: "FAILED" } });
        return attemptConflict();
      }
      return NextResponse.json({ ok: true, data: { acquired: true, status: "FAILED", analysisStatus: saved.analysisStatus } });
    }
    if (record.nonverbalStatus === "COMPLETED") return NextResponse.json({ ok: true, data: { acquired: false, status: "COMPLETED" } });
    const mediaKind = getRecordMediaKind(record);
    if (action === "skip") {
      if (mediaKind !== "audio") return badRequestResponse("only audio media can be skipped");
      const saved = await Transcript.findOneAndUpdate(
        { _id: recordId, ...ownerFilter, nonverbalStatus: { $ne: "COMPLETED" } },
        { $set: { "analysisProvenance.nonverbal": { status: "SKIPPED", reason: "audio_only", completedAt: new Date().toISOString(), execution: { status: "UNKNOWN" } }, nonverbalStatus: "SKIPPED", nonverbalAttemptId: "", nonverbalError: "", nonverbalUpdatedAt: new Date() }, $inc: { analysisRevision: 1 } },
        { new: true },
      );
      return NextResponse.json({ ok: true, data: { acquired: Boolean(saved), status: saved?.nonverbalStatus ?? "COMPLETED" } });
    }
    if (mediaKind !== "video") return badRequestResponse("only video media can be analyzed");
    // No client-proposed ID can reclaim a previous lease or reopen a terminal attempt.
    const issuedAttemptId = randomUUID();
    const staleNonverbalUpdatedAt = new Date(Date.now() - 30 * 60 * 1000);
    const claimed = await Transcript.findOneAndUpdate(
      {
        _id: recordId, ...ownerFilter,
        $or: [
          { nonverbalStatus: { $nin: ["PROCESSING", "COMPLETED"] } },
          { nonverbalStatus: "PROCESSING", nonverbalUpdatedAt: { $lt: staleNonverbalUpdatedAt } },
          { nonverbalStatus: "PROCESSING", nonverbalUpdatedAt: null },
        ],
      },
      { $set: { "analysisProvenance.nonverbal": { status: "PROCESSING", attemptId: issuedAttemptId, startedAt: new Date().toISOString(), execution: { status: "UNKNOWN" } }, nonverbalStatus: "PROCESSING", nonverbalAttemptId: issuedAttemptId, nonverbalError: "", nonverbalUpdatedAt: new Date(), analysisStatus: "PROCESSING" }, $inc: { analysisRevision: 1 } },
      { new: true },
    );
    if (!claimed) {
      const latest = await readOwnedRecord(recordId, ownerFilter);
      return NextResponse.json({ ok: true, data: { acquired: false, status: latest?.nonverbalStatus ?? "PROCESSING" } });
    }
    return NextResponse.json({ ok: true, data: { acquired: true, status: "PROCESSING", attemptId: issuedAttemptId } });
  } catch (error) {
    console.error("nonverbal status update error:", { errorType: error instanceof Error ? error.name : "UnknownError" });
    return NextResponse.json({ ok: false, message: "비언어 분석 상태를 저장하지 못했습니다." }, { status: 500 });
  }
}
