import { NextResponse } from "next/server";

import {
  getCurrentRecordOwner,
  type RecordOwnerContext,
} from "@/lib/record-ownership";

export function isValidObjectId(value: string) {
  return /^[0-9a-fA-F]{24}$/.test(value);
}

export function unauthorizedResponse() {
  return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
}

export function badRequestResponse(error: string) {
  return NextResponse.json({ ok: false, error }, { status: 400 });
}

export function notFoundResponse(message = "record not found") {
  return NextResponse.json({ ok: false, message }, { status: 404 });
}

export function rateLimitedResponse(retryAfterSeconds: number) {
  return NextResponse.json(
    {
      ok: false,
      error: "Too many requests. Please try again later.",
      retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSeconds),
      },
    }
  );
}

export async function requireRecordOwner(): Promise<
  | {
      ok: true;
      owner: RecordOwnerContext;
    }
  | {
      ok: false;
      response: NextResponse;
    }
> {
  const owner = await getCurrentRecordOwner();

  if (!owner) {
    return {
      ok: false,
      response: unauthorizedResponse(),
    };
  }

  return {
    ok: true,
    owner,
  };
}
