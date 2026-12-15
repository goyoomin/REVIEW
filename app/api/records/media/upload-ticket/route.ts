export const runtime = "nodejs";

import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

import { requireRecordOwner } from "@/lib/api/record-access";
import {
  canUploadOriginalMediaToBlob,
  createOriginalMediaPathname,
} from "@/lib/blob-media";
import { isSupportedSttMediaFile } from "@/lib/config/media";
import { formatByteSize, getInterviewUploadSizeLimit } from "@/lib/config/security";
import { createUploadTicket } from "@/lib/upload-ticket";

const MEDIA_TICKET_TTL_SECONDS = 30 * 60;

export async function POST(req: Request) {
  const ownerResult = await requireRecordOwner();
  if (!ownerResult.ok) return ownerResult.response;
  if (!canUploadOriginalMediaToBlob()) {
    return NextResponse.json(
      {
        ok: false,
        code: "MEDIA_STORAGE_NOT_CONFIGURED",
        error: "면접 미디어 저장소가 설정되어 있지 않습니다.",
      },
      { status: 503 }
    );
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const fileName = typeof body?.fileName === "string" ? body.fileName.trim() : "";
  const contentType =
    typeof body?.contentType === "string" && body.contentType.trim()
      ? body.contentType.trim().toLowerCase()
      : "application/octet-stream";
  const size = Number(body?.size);

  if (!fileName || !Number.isFinite(size) || size <= 0) {
    return NextResponse.json({ ok: false, error: "파일 정보가 올바르지 않습니다." }, { status: 400 });
  }
  const sizeLimit = getInterviewUploadSizeLimit(fileName, contentType);
  if (size > sizeLimit) {
    return NextResponse.json(
      {
        ok: false,
        error: `file must be ${formatByteSize(sizeLimit)} or smaller`,
      },
      { status: 413 }
    );
  }
  if (!isSupportedSttMediaFile({ name: fileName, type: contentType })) {
    return NextResponse.json({ ok: false, error: "only audio/video files are allowed" }, { status: 400 });
  }

  const pathname = createOriginalMediaPathname({
    file: { name: fileName, type: contentType },
    userId: ownerResult.owner.userId,
    recordId: `pending-${randomUUID()}`,
  });
  const ticket = createUploadTicket(
    {
      kind: "interview-media",
      userId: ownerResult.owner.userId,
      pathname,
      fileName,
      contentType,
      size,
    },
    MEDIA_TICKET_TTL_SECONDS
  );

  return NextResponse.json({ ok: true, pathname, ticket });
}
