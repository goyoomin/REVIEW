import mongoose from "mongoose";
import { createHash } from "crypto";

import connectDB from "@/lib/mongodb";

type RateLimitScope =
  | "stt"
  | "feedback"
  | "answer_recommendation"
  | "tts"
  | "follow_up"
  | "upload_answer_matching"
  | "resume_questions"
  | "job_questions"
  | "auth_login"
  | "auth_signup"
  | "pdf";

type RateLimitInput = {
  scope: RateLimitScope;
  identifier: string;
  limit: number;
  windowSeconds: number;
};

type RateLimitDocument = {
  _id: string;
  count: number;
  scope: RateLimitScope;
  identifier: string;
  windowStart: Date;
  expiresAt: Date;
};

type RateLimitResult =
  | {
      ok: true;
      remaining: number;
      resetAt: Date;
    }
  | {
      ok: false;
      retryAfterSeconds: number;
      resetAt: Date;
    };

let ttlIndexPromise: Promise<unknown> | null = null;

export function createRateLimitIdentifier(...parts: string[]) {
  return createHash("sha256")
    .update(parts.map((part) => part.trim().toLowerCase()).join("|"))
    .digest("hex");
}

function getCollection() {
  return mongoose.connection.collection<RateLimitDocument>("api_rate_limits");
}

function ensureTtlIndex() {
  ttlIndexPromise ??= getCollection().createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0, background: true }
  ).catch((error) => {
    ttlIndexPromise = null;
    throw error;
  });
  return ttlIndexPromise;
}

export async function checkApiRateLimit({
  scope,
  identifier,
  limit,
  windowSeconds,
}: RateLimitInput): Promise<RateLimitResult> {
  await connectDB();
  await ensureTtlIndex();

  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const resetAt = new Date(windowStartMs + windowMs);
  const key = `${scope}:${identifier}:${windowStartMs}`;

  const result = await getCollection().findOneAndUpdate(
    { _id: key },
    {
      $inc: { count: 1 },
      $setOnInsert: {
        _id: key,
        scope,
        identifier,
        windowStart: new Date(windowStartMs),
        expiresAt: new Date(windowStartMs + windowMs * 2),
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  const count = result?.count ?? 1;

  if (count > limit) {
    return {
      ok: false,
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - nowMs) / 1000)),
      resetAt,
    };
  }

  return {
    ok: true,
    remaining: Math.max(0, limit - count),
    resetAt,
  };
}
