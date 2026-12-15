export const runtime = "nodejs";

import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";

import { requireRecordOwner } from "@/lib/api/record-access";
import { verifyUploadTicket } from "@/lib/upload-ticket";

export async function POST(req: Request) {
  const ownerResult = await requireRecordOwner();
  if (!ownerResult.ok) return ownerResult.response;

  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) {
    return NextResponse.json({ ok: false, error: "잘못된 업로드 요청입니다." }, { status: 400 });
  }

  try {
    const result = await handleUpload({
      request: req,
      body,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const payload = verifyUploadTicket(clientPayload ?? "", "interview-media");
        if (
          payload.userId !== ownerResult.owner.userId ||
          payload.pathname !== pathname
        ) {
          throw new Error("Upload ownership mismatch.");
        }

        return {
          allowedContentTypes: [payload.contentType],
          maximumSizeInBytes: payload.size,
          validUntil: payload.expiresAt,
          addRandomSuffix: false,
          allowOverwrite: false,
          tokenPayload: clientPayload,
        };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("interview media upload token failed:", {
      name: error instanceof Error ? error.name : "UploadTokenError",
    });
    return NextResponse.json(
      { ok: false, error: "업로드 권한을 확인하지 못했습니다." },
      { status: 400 }
    );
  }
}
