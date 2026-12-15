export const runtime = "nodejs";

import OpenAI from "openai";
import { NextResponse } from "next/server";

import { checkApiRateLimit } from "@/lib/api/rate-limit";
import {
  badRequestResponse,
  rateLimitedResponse,
  requireRecordOwner,
} from "@/lib/api/record-access";
import {
  assertOpenAIApiKey,
  getOpenAIApiKey,
  OPENAI_ENV_KEYS,
  OPENAI_MODELS,
  OPENAI_TTS_CONFIG,
} from "@/lib/config/openai";
import { API_RATE_LIMITS, API_SECURITY_LIMITS } from "@/lib/config/security";

const openai = new OpenAI({
  apiKey: getOpenAIApiKey(),
});

type TtsRequestBody = {
  text?: unknown;
};

export async function POST(req: Request) {
  try {
    const ownerResult = await requireRecordOwner();
    if (!ownerResult.ok) return ownerResult.response;

    const owner = ownerResult.owner;
    const rateLimit = await checkApiRateLimit({
      scope: "tts",
      identifier: owner.userId,
      ...API_RATE_LIMITS.tts,
    });

    if (!rateLimit.ok) {
      return rateLimitedResponse(rateLimit.retryAfterSeconds);
    }

    const body = (await req.json().catch(() => null)) as TtsRequestBody | null;
    const text = typeof body?.text === "string" ? body.text.trim() : "";

    if (!text) {
      return badRequestResponse("text is required");
    }

    if (text.length > API_SECURITY_LIMITS.ttsMaxTextChars) {
      return badRequestResponse(
        `text must be ${API_SECURITY_LIMITS.ttsMaxTextChars} characters or fewer`
      );
    }

    assertOpenAIApiKey();

    const response = await openai.audio.speech.create({
      model: OPENAI_MODELS.tts,
      voice: OPENAI_TTS_CONFIG.voice,
      input: text,
      instructions: OPENAI_TTS_CONFIG.instructions,
      response_format: OPENAI_TTS_CONFIG.responseFormat,
    });

    const audioBuffer = Buffer.from(await response.arrayBuffer());

    return new NextResponse(audioBuffer, {
      headers: {
        "Content-Type": OPENAI_TTS_CONFIG.contentType,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "TTS request failed";
    const status = message.includes(OPENAI_ENV_KEYS.apiKey) ? 500 : 502;

    return NextResponse.json(
      {
        ok: false,
        error: "TTS 생성에 실패했습니다.",
        ...(process.env.NODE_ENV !== "production" ? { detail: message } : {}),
      },
      { status }
    );
  }
}
