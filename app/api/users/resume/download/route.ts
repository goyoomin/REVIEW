export const runtime = "nodejs";

import { getServerSession } from "next-auth";
import { ObjectId } from "mongodb";

import { authOptions } from "@/lib/auth/options";
import {
  getResumeFromS3,
  getS3BodyWebStream,
  getSafeS3Error,
  isInvalidS3RangeError,
  isMissingS3ObjectError,
} from "@/lib/aws/s3";
import dbConnect from "@/lib/mongodb";
import {
  getResumeBlob,
  getResumeBuffer,
  getResumeFileName,
  getResumeItemsFromRawUser,
  getResumeMimeType,
  getResumeStorage,
} from "@/lib/resume-storage";
import User from "@/models/User";

function applyBlobHeader(
  target: Headers,
  source: { get(name: string): string | null },
  name: "content-length" | "etag" | "last-modified"
) {
  const value = source.get(name);
  if (value) {
    target.set(name, value);
  }
}

function getContentDisposition(fileName: string, preview: boolean) {
  return `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function getRequestedRange(req: Request) {
  const range = req.headers.get("range")?.trim();
  if (!range) return { ok: true as const, range: undefined };
  return /^bytes=(?:\d+-\d*|-\d+)$/.test(range)
    ? { ok: true as const, range }
    : { ok: false as const };
}

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const resumeId = searchParams.get("id")?.trim();
  const preview = searchParams.get("preview") === "1";

  if (!resumeId) {
    return new Response("Resume id is required", { status: 400 });
  }

  if (!ObjectId.isValid(resumeId)) {
    return new Response("Resume id is invalid", { status: 400 });
  }

  await dbConnect();

  const user = await User.collection.findOne({ email: session.user.email });
  const resume = getResumeItemsFromRawUser(user).find(
    (item) => String(item?._id ?? "") === resumeId
  );

  if (!resume) {
    return new Response("Resume not found", { status: 404 });
  }

  const fileName = getResumeFileName(resume);
  const mimeType = getResumeMimeType(resume);

  if (!fileName) {
    return new Response("Resume not found", { status: 404 });
  }

  if (getResumeStorage(resume) === "s3") {
    const s3Key = typeof resume.s3Key === "string" ? resume.s3Key.trim() : "";
    if (!s3Key) {
      return new Response("Resume file is unavailable", { status: 404 });
    }

    const requestedRange = getRequestedRange(req);
    if (!requestedRange.ok) {
      return new Response("Requested range is invalid", {
        status: 416,
        headers: { "Accept-Ranges": "bytes" },
      });
    }

    try {
      const object = await getResumeFromS3(s3Key, requestedRange.range);
      if (!object.Body) {
        return new Response("Resume file is unavailable", { status: 404 });
      }

      const headers = new Headers({
        "Content-Type": object.ContentType || mimeType,
        "Content-Disposition": getContentDisposition(fileName, preview),
        "Cache-Control": "private, no-store",
        "Accept-Ranges": object.AcceptRanges || "bytes",
      });
      if (typeof object.ContentLength === "number") {
        headers.set("Content-Length", String(object.ContentLength));
      }
      if (object.ContentRange) headers.set("Content-Range", object.ContentRange);
      if (object.ETag) headers.set("ETag", object.ETag);
      if (object.LastModified) {
        headers.set("Last-Modified", object.LastModified.toUTCString());
      }

      return new Response(getS3BodyWebStream(object.Body), {
        status: requestedRange.range && object.ContentRange ? 206 : 200,
        headers,
      });
    } catch (error) {
      if (isMissingS3ObjectError(error)) {
        return new Response("Resume file is unavailable", { status: 404 });
      }
      if (isInvalidS3RangeError(error)) {
        return new Response("Requested range is not satisfiable", {
          status: 416,
          headers: { "Accept-Ranges": "bytes" },
        });
      }

      console.error("resume S3 download failed:", {
        resumeId,
        error: getSafeS3Error(error),
      });
      return new Response("Resume file is unavailable", { status: 502 });
    }
  }

  const blobPathname = typeof resume.blobPathname === "string" ? resume.blobPathname.trim() : "";
  if (blobPathname) {
    const ifNoneMatch = req.headers.get("if-none-match")?.trim() || undefined;
    const blob = await getResumeBlob(blobPathname, ifNoneMatch);

    if (!blob) {
      return new Response("Resume file is unavailable", { status: 404 });
    }

    if (blob.statusCode === 304) {
      return new Response(null, {
        status: 304,
        headers: {
          "Cache-Control": "private, no-store",
        },
      });
    }

    const headers = new Headers();
    headers.set("Content-Type", blob.blob.contentType || mimeType);
    headers.set("Content-Disposition", getContentDisposition(fileName, preview));
    headers.set("Cache-Control", "private, no-store");
    applyBlobHeader(headers, blob.headers, "content-length");
    applyBlobHeader(headers, blob.headers, "etag");
    applyBlobHeader(headers, blob.headers, "last-modified");

    return new Response(blob.stream, {
      status: 200,
      headers,
    });
  }

  const buffer = getResumeBuffer(resume.data);
  if (!buffer) {
    return new Response("Resume not found", { status: 404 });
  }

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Disposition": getContentDisposition(fileName, preview),
      "Content-Length": String(buffer.length),
      "Cache-Control": "private, no-store",
    },
  });
}
