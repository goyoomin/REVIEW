import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireRecordOwner, isValidObjectId } from "@/lib/api/record-access";
import { checkApiRateLimit } from "@/lib/api/rate-limit";
import { API_RATE_LIMITS } from "@/lib/config/security";
import { hasOpenAIApiKey } from "@/lib/config/openai";
import { getRecordOwnerFilter } from "@/lib/record-ownership";
import connectDB from "@/lib/mongodb";
import Transcript from "@/models/Transcript";
import { recommendationSnapshotConditions as snapshotConditions } from "@/lib/recommendation-snapshot";
import { generateAnswerRecommendation } from "@/lib/generate-answer-recommendation";
import {
  recommendationObject as object, recommendationSource, recommendationView, validRecommendationTarget,
  RECOMMENDATION_VERSION, RECOMMENDATION_LEASE_MS, type RecommendationTarget,
} from "@/lib/answer-recommendation";

export const runtime = "nodejs";
export const maxDuration = 60;
type Plain = Record<string, unknown>;
type Context = { params: Promise<{ id: string }> };
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
const error = (message: string, status: number) => json({ ok: false, error: message }, status);

async function readSmallJson(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("BAD_BODY");
  let size = 0; const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000) { await reader.cancel(); throw new Error("BAD_BODY"); }
      chunks.push(value);
    }
    return object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } finally { reader.releaseLock(); }
}

async function handle(request: Request, context: Context, generate: boolean) {
  let lease: { owned: Plain; path: string; token: string } | null = null;
  try {
    const auth = await requireRecordOwner();
    if (!auth.ok) return error("로그인 후 추천 답변을 확인해 주세요.", 401);
    const { id } = await context.params;
    if (!isValidObjectId(id)) return error("올바른 면접 기록 ID가 아닙니다.", 400);
    let target: unknown, expectedHash: unknown;
    if (generate) {
      let body: Plain;
      try { body = await readSmallJson(request); } catch { return error("요청 형식을 확인해 주세요.", 400); }
      target = body.target; expectedHash = body.sourceHash;
    } else {
      const query = new URL(request.url).searchParams;
      const q = query.get("questionIndex"), f = query.get("followUpIndex");
      target = { questionIndex: q !== null && /^\d+$/.test(q) ? Number(q) : -1, followUpIndex: f === null ? null : /^\d+$/.test(f) ? Number(f) : -1 };
      expectedHash = query.get("sourceHash");
    }
    if (!validRecommendationTarget(target) || typeof expectedHash !== "string" || !/^[a-f0-9]{64}$/.test(expectedHash)) return error("질문과 답변 식별 정보를 확인해 주세요.", 400);
    await connectDB();
    const owned = { _id: id, ...getRecordOwnerFilter(auth.owner) };
    const record = await Transcript.findOne(owned).lean() as Plain | null;
    if (!record) return error("면접 기록을 찾을 수 없습니다.", 404);
    const resolved = recommendationSource(record, target);
    if (!resolved.source) return error(resolved.reason || "추천 답변을 생성할 수 없습니다.", 422);
    const source = resolved.source;
    if (source.sourceHash !== expectedHash) return error("원문이나 분석 결과가 변경되었습니다. 페이지를 새로고침해 주세요.", 409);
    const view = recommendationView(record, target);
    if (view.result) return json({ ok: true, status: "COMPLETED", result: view.result, sourceHash: source.sourceHash, reused: true });
    if (view.processing) return json({ ok: true, status: "PROCESSING", sourceHash: source.sourceHash }, 202, { "Retry-After": "3" });
    if (!generate) return json({ ok: true, status: "AVAILABLE", sourceHash: source.sourceHash });
    if (!hasOpenAIApiKey()) return error("추천 답변 서비스가 아직 설정되지 않았습니다. 잠시 후 다시 시도해 주세요.", 503);
    const rate = await checkApiRateLimit({ scope: "answer_recommendation", identifier: auth.owner.userId, ...API_RATE_LIMITS.feedback });
    if (!rate.ok) return json({ ok: false, error: "추천 답변 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
    const path = `answerRecommendations.${source.slot}`;
    const previous = object(record.answerRecommendations)[source.slot];
    const token = randomUUID();
    const claimed = await Transcript.findOneAndUpdate({ ...owned, $and: [
      ...snapshotConditions(record), { [path]: previous === undefined ? { $exists: false } : previous },
    ] }, { $set: { [path]: { version: RECOMMENDATION_VERSION, sourceHash: source.sourceHash, status: "PROCESSING", token, leaseUntil: Date.now() + RECOMMENDATION_LEASE_MS } } }, { new: true, lean: true, timestamps: false });
    if (!claimed) return latestResponse(owned, target, expectedHash);
    lease = { owned, path, token };
    const result = await generateAnswerRecommendation(source);
    const latest = await Transcript.findOne(owned).lean() as Plain | null;
    const latestSource = latest ? recommendationSource(latest, target).source : null;
    if (!latest || latestSource?.sourceHash !== source.sourceHash) {
      await releaseLease(lease); lease = null;
      return error("생성 중 원문이나 분석 결과가 바뀌었습니다. 새로고침 후 다시 시도해 주세요.", 409);
    }
    const saved = await Transcript.findOneAndUpdate({ ...owned, [`${path}.token`]: token, $and: snapshotConditions(latest) }, {
      $set: { [path]: { version: RECOMMENDATION_VERSION, sourceHash: source.sourceHash, status: "COMPLETED", result, generatedAt: new Date() } },
    }, { new: true, lean: true, timestamps: false });
    if (!saved) {
      await releaseLease(lease); lease = null;
      return error("최신 원문에 결과를 저장하지 못했습니다. 새로고침 후 확인해 주세요.", 409);
    }
    lease = null;
    return json({ ok: true, status: "COMPLETED", result, sourceHash: source.sourceHash, reused: false });
  } catch {
    if (lease) await releaseLease(lease).catch(() => {});
    // Never return provider errors, prompts, keys or an unverified candidate.
    return error("원문에 근거한 추천 답변을 완성하지 못했습니다. 잠시 후 다시 시도해 주세요.", 502);
  }
}

async function releaseLease(lease: { owned: Plain; path: string; token: string }) {
  await Transcript.findOneAndUpdate({ ...lease.owned, [`${lease.path}.token`]: lease.token }, { $set: { [`${lease.path}.status`]: "FAILED", [`${lease.path}.leaseUntil`]: 0 } }, { timestamps: false });
}

async function latestResponse(owned: Plain, target: RecommendationTarget, expectedHash: string) {
  const latest = await Transcript.findOne(owned).lean() as Plain | null;
  if (!latest) return error("면접 기록을 찾을 수 없습니다.", 404);
  const view = recommendationView(latest, target);
  if (view.sourceHash !== expectedHash) return error("원문이나 분석 결과가 변경되었습니다. 새로고침해 주세요.", 409);
  return json({ ok: true, status: view.result ? "COMPLETED" : "PROCESSING", result: view.result, sourceHash: expectedHash, reused: Boolean(view.result) }, view.result ? 200 : 202);
}

export async function GET(request: Request, context: Context) { return handle(request, context, false); }
export async function POST(request: Request, context: Context) { return handle(request, context, true); }
