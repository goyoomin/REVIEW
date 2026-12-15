export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";

import {
  badRequestResponse,
  isValidObjectId,
  notFoundResponse,
  unauthorizedResponse,
} from "@/lib/api/record-access";
import {
  getOriginalMediaFromBlob,
  headOriginalMediaFromBlob,
} from "@/lib/blob-media";
import { DEFAULT_BINARY_CONTENT_TYPE } from "@/lib/config/media";
import connectDB from "@/lib/mongodb";
import { assertSafeLegacyMediaUrl } from "@/lib/media-url-safety";
import { getCurrentRecordOwner, getRecordOwnerFilter } from "@/lib/record-ownership";
import Transcript from "@/models/Transcript";

type MediaRecordDoc = {
  fileName?: unknown;
  fileUrl?: unknown;
  blobPathname?: unknown;
  blobAccess?: unknown;
  blobContentType?: unknown;
};

type MediaLocator =
  | { kind: "blob"; locator: string; access: "public" | "private" }
  | { kind: "remote"; locator: string }

function getString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function getBlobAccess(
  record: MediaRecordDoc,
  hasPrivateLocator: boolean
): "public" | "private" {
  if (!hasPrivateLocator) return "public";
  return getString(record.blobAccess) === "public" ? "public" : "private";
}

function getMediaLocator(record: MediaRecordDoc): MediaLocator | null {
  const blobPathname = getString(record.blobPathname);
  if (blobPathname) {
    return { kind: "blob", locator: blobPathname, access: getBlobAccess(record, true) };
  }

  const legacyUrl = getString(record.fileUrl);
  if (legacyUrl && !legacyUrl.startsWith("/api/")) {
    return { kind: "remote", locator: legacyUrl };
  }

  return null;
}

function applyBlobHeader(
  target: Headers,
  source: { get(name: string): string | null },
  name: "content-length" | "content-range" | "etag" | "last-modified"
) {
  const value = source.get(name);
  if (value) {
    target.set(name, value);
  }
}

function getContentDisposition(fileName: string) {
  if (!fileName) return "";
  return `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function findOwnedMediaRecord(id: string) {
  const owner = await getCurrentRecordOwner();
  if (!owner) return { owner: null, record: null } as const;

  await connectDB();
  const record = (await Transcript.findOne({
    _id: id,
    ...getRecordOwnerFilter(owner),
  })
    .select("fileName fileUrl blobPathname blobAccess blobContentType")
    .lean()) as MediaRecordDoc | null;

  return { owner, record } as const;
}

export async function HEAD(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return new Response(null, { status: 400 });
  }

  const { owner, record } = await findOwnedMediaRecord(id);
  if (!owner) return new Response(null, { status: 401 });
  if (!record) return new Response(null, { status: 404 });

  const mediaLocator = getMediaLocator(record);
  if (!mediaLocator) return new Response(null, { status: 404 });

  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": getString(record.blobContentType) || DEFAULT_BINARY_CONTENT_TYPE,
    "X-Content-Type-Options": "nosniff",
  });

  if (mediaLocator.kind === "blob") {
    try {
      const metadata = await headOriginalMediaFromBlob(mediaLocator.locator);
      if (!metadata) return new Response(null, { status: 404 });
      if (metadata.contentType) headers.set("Content-Type", metadata.contentType);
      if (Number.isFinite(metadata.size)) headers.set("Content-Length", String(metadata.size));
    } catch (error) {
      console.error("record media metadata lookup failed:", {
        recordId: id,
        error: { name: error instanceof Error ? error.name : "MediaHeadError" },
      });
      return new Response(null, { status: 502 });
    }
  }

  const contentDisposition = getContentDisposition(getString(record.fileName));
  if (contentDisposition) headers.set("Content-Disposition", contentDisposition);
  return new Response(null, { status: 200, headers });
}

async function streamRemoteMedia(req: NextRequest, locator: string, fileName: string) {
  const requestHeaders = new Headers();
  const range = req.headers.get("range")?.trim();
  const ifNoneMatch = req.headers.get("if-none-match")?.trim();

  if (range) {
    requestHeaders.set("Range", range);
  }
  if (ifNoneMatch) {
    requestHeaders.set("If-None-Match", ifNoneMatch);
  }

  let currentUrl = await assertSafeLegacyMediaUrl(locator);
  let remoteResponse: Response | null = null;
  for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
    remoteResponse = await fetch(currentUrl, {
      headers: requestHeaders,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (remoteResponse.status < 300 || remoteResponse.status >= 400) break;
    const location = remoteResponse.headers.get("location");
    if (!location || redirectCount >= 3) {
      throw new Error("Legacy media redirect is invalid or exceeded the limit.");
    }
    currentUrl = await assertSafeLegacyMediaUrl(new URL(location, currentUrl).toString());
  }

  if (!remoteResponse) throw new Error("Legacy media fetch did not return a response.");

  if (!remoteResponse.ok && remoteResponse.status !== 206 && remoteResponse.status !== 304) {
    return NextResponse.json(
      { ok: false, error: `remote media fetch failed: ${remoteResponse.status}` },
      { status: remoteResponse.status }
    );
  }

  if (remoteResponse.status === 304) {
    return new Response(null, {
      status: 304,
      headers: {
        "Cache-Control": "private, no-store",
      },
    });
  }

  const remoteContentType = remoteResponse.headers.get("content-type")?.toLowerCase() ?? "";
  if (
    remoteContentType &&
    !remoteContentType.startsWith("audio/") &&
    !remoteContentType.startsWith("video/") &&
    !remoteContentType.includes("application/octet-stream")
  ) {
    return NextResponse.json(
      { ok: false, error: "remote media content type is not allowed" },
      { status: 415 }
    );
  }

  const responseHeaders = new Headers();
  responseHeaders.set(
    "Content-Type",
    remoteContentType || DEFAULT_BINARY_CONTENT_TYPE
  );
  responseHeaders.set("Accept-Ranges", remoteResponse.headers.get("accept-ranges") || "bytes");
  responseHeaders.set("Cache-Control", "private, no-store");

  const contentDisposition = getContentDisposition(fileName);
  if (contentDisposition) {
    responseHeaders.set("Content-Disposition", contentDisposition);
  }

  applyBlobHeader(responseHeaders, remoteResponse.headers, "content-length");
  applyBlobHeader(responseHeaders, remoteResponse.headers, "content-range");
  applyBlobHeader(responseHeaders, remoteResponse.headers, "etag");
  applyBlobHeader(responseHeaders, remoteResponse.headers, "last-modified");

  return new Response(remoteResponse.body, {
    status: remoteResponse.status,
    headers: responseHeaders,
  });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!isValidObjectId(id)) {
    return badRequestResponse("record id is invalid");
  }

  const { owner, record } = await findOwnedMediaRecord(id);
  if (!owner) {
    return unauthorizedResponse();
  }

  if (!record) {
    return notFoundResponse("record media not found");
  }

  const mediaLocator = getMediaLocator(record);
  if (!mediaLocator) {
    return notFoundResponse("record media not found");
  }

  if (mediaLocator.kind === "remote") {
    try {
      return await streamRemoteMedia(req, mediaLocator.locator, getString(record.fileName));
    } catch (error) {
      console.error("record remote media stream failed:", {
        recordId: id,
        host: (() => {
          try {
            return new URL(mediaLocator.locator).hostname;
          } catch {
            return "invalid";
          }
        })(),
        error: { name: error instanceof Error ? error.name : "MediaFetchError" },
      });

      return NextResponse.json(
        { ok: false, error: "record remote media stream failed" },
        { status: 502 }
      );
    }
  }

  try {
    const range = req.headers.get("range")?.trim() || undefined;
    const ifNoneMatch = req.headers.get("if-none-match")?.trim() || undefined;
    const media = await getOriginalMediaFromBlob({
      locator: mediaLocator.locator,
      access: mediaLocator.access,
      range,
      ifNoneMatch,
    });

    if (!media) {
      return notFoundResponse("record media not found");
    }

    if (media.statusCode === 304) {
      return new Response(null, {
        status: 304,
        headers: {
          "Cache-Control": "private, no-store",
        },
      });
    }

    const responseHeaders = new Headers();
    responseHeaders.set(
      "Content-Type",
      media.blob.contentType ||
        getString(record.blobContentType) ||
        DEFAULT_BINARY_CONTENT_TYPE
    );
    responseHeaders.set("Accept-Ranges", "bytes");
    responseHeaders.set("Cache-Control", "private, no-store");

    const contentDisposition = getContentDisposition(getString(record.fileName));
    if (contentDisposition) {
      responseHeaders.set("Content-Disposition", contentDisposition);
    }

    applyBlobHeader(responseHeaders, media.headers, "content-length");
    applyBlobHeader(responseHeaders, media.headers, "content-range");
    applyBlobHeader(responseHeaders, media.headers, "etag");
    applyBlobHeader(responseHeaders, media.headers, "last-modified");

    const status = range && media.headers.get("content-range") ? 206 : 200;

    return new Response(media.stream, {
      status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("record media stream failed:", {
      recordId: id,
      error,
    });

    return NextResponse.json(
      { ok: false, error: "record media stream failed" },
      { status: 502 }
    );
  }
}
