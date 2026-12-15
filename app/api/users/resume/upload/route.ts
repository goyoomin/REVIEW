export const runtime = "nodejs";

import { ObjectId } from "mongodb";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { authOptions } from "@/lib/auth/options";
import {
  canUseResumeS3Storage,
  createResumeS3Key,
  createResumeUploadUrl,
  deleteResumeFromS3,
  getResumeFromS3,
  getS3BodyBuffer,
  getSafeS3Error,
  headResumeFromS3,
} from "@/lib/aws/s3";
import dbConnect from "@/lib/mongodb";
import {
  formatResumeItem,
  getResumeItemsFromRawUser,
  hasExpectedResumeMagicBytes,
  sortResumeMeta,
  validateResumeUploadMetadata,
} from "@/lib/resume-storage";
import { buildAtomicResumePrependPipeline } from "@/lib/resume-atomic";
import { createUploadTicket, verifyUploadTicket } from "@/lib/upload-ticket";
import User from "@/models/User";
import { API_SECURITY_LIMITS } from "@/lib/config/security";
import { RESUME_UPLOAD_CONFIG } from "@/lib/config/resume";

const PRESIGNED_URL_TTL_SECONDS = 5 * 60;
const COMPLETION_TICKET_TTL_SECONDS = 15 * 60;

type PrepareBody = {
  action?: unknown;
  fileName?: unknown;
  contentType?: unknown;
  size?: unknown;
  checksumHex?: unknown;
};

type CompleteBody = {
  action?: unknown;
  ticket?: unknown;
};

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

async function getAuthorizedUser() {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.trim().toLowerCase() ?? "";
  if (!email) return null;
  await dbConnect();
  return User.collection.findOne(
    { email },
    { projection: { _id: 1, email: 1 } }
  );
}

function toChecksumBase64(checksumHex: string) {
  if (!/^[a-f0-9]{64}$/i.test(checksumHex)) return "";
  return Buffer.from(checksumHex, "hex").toString("base64");
}

async function cleanupUncommittedObject(pathname: string, resumeId: string) {
  await deleteResumeFromS3(pathname).catch((error) => {
    console.error("orphan resume S3 cleanup failed:", {
      resumeId,
      pathname,
      error: getSafeS3Error(error),
    });
  });
}

async function listResumes(email: string) {
  const user = await User.collection.findOne(
    { email },
    { projection: { "resumes.data": 0, "resume.data": 0, passwordHash: 0 } }
  );
  return sortResumeMeta(getResumeItemsFromRawUser(user).map(formatResumeItem));
}

async function prepareUpload(body: PrepareBody) {
  const user = await getAuthorizedUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!canUseResumeS3Storage()) {
    return NextResponse.json(
      { ok: false, error: "이력서 파일 저장소가 설정되어 있지 않습니다." },
      { status: 503 }
    );
  }

  const validation = validateResumeUploadMetadata({
    fileName: asString(body.fileName),
    mimeType: asString(body.contentType),
    size: Number(body.size),
  });
  if (!validation.ok) {
    return NextResponse.json({ ok: false, error: validation.message }, { status: 400 });
  }

  const checksumHex = asString(body.checksumHex).toLowerCase();
  const checksumBase64 = toChecksumBase64(checksumHex);
  if (!checksumBase64) {
    return NextResponse.json(
      { ok: false, error: "파일 체크섬 형식이 올바르지 않습니다." },
      { status: 400 }
    );
  }

  const duplicate = await User.collection.findOne(
    { _id: user._id, "resumes.checksum": checksumHex },
    { projection: { _id: 1 } }
  );
  if (duplicate) {
    return NextResponse.json(
      { ok: false, error: "이미 업로드된 이력서입니다." },
      { status: 409 }
    );
  }

  const resumeId = new ObjectId();
  const userId = String(user._id);
  const pathname = createResumeS3Key({
    userId,
    resumeId: String(resumeId),
    extension: validation.extension,
  });
  const uploadUrl = await createResumeUploadUrl({
    key: pathname,
    contentType: validation.mimeType,
    size: Number(body.size),
    checksumBase64,
    userId,
    resumeId: String(resumeId),
    expiresInSeconds: PRESIGNED_URL_TTL_SECONDS,
  });
  const ticket = createUploadTicket(
    {
      kind: "resume",
      userId,
      pathname,
      resumeId: String(resumeId),
      fileName: validation.fileName,
      contentType: validation.mimeType,
      size: Number(body.size),
      checksumHex,
      checksumBase64,
    },
    COMPLETION_TICKET_TTL_SECONDS
  );

  return NextResponse.json({
    ok: true,
    uploadUrl,
    ticket,
    serverUploadMaxFileSizeBytes: Math.min(
      API_SECURITY_LIMITS.legacyServerUploadMaxFileSizeBytes,
      RESUME_UPLOAD_CONFIG.maxFileSizeBytes
    ),
    headers: {
      "Content-Type": validation.mimeType,
      "x-amz-checksum-sha256": checksumBase64,
      "x-amz-server-side-encryption": "AES256",
    },
    expiresInSeconds: PRESIGNED_URL_TTL_SECONDS,
  });
}

async function completeUpload(body: CompleteBody) {
  const user = await getAuthorizedUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  let payload;
  try {
    payload = verifyUploadTicket(asString(body.ticket), "resume");
  } catch {
    return NextResponse.json(
      { ok: false, error: "업로드 확인 정보가 만료되었거나 올바르지 않습니다." },
      { status: 400 }
    );
  }
  if (
    payload.userId !== String(user._id) ||
    !payload.resumeId ||
    !payload.checksumHex ||
    !payload.checksumBase64
  ) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const resumeObjectId = new ObjectId(payload.resumeId);
  const alreadySaved = await User.collection.findOne(
    { _id: user._id, "resumes._id": resumeObjectId },
    { projection: { _id: 1 } }
  );
  if (alreadySaved) {
    return NextResponse.json({ ok: true, resumes: await listResumes(user.email) });
  }

  try {
    const head = await headResumeFromS3(payload.pathname);
    const firstBytes = await getResumeFromS3(payload.pathname, "bytes=0-7");
    const magicBuffer = await getS3BodyBuffer(firstBytes.Body);
    const extension = payload.fileName.toLowerCase().match(/\.(pdf|doc|docx)$/)?.[0] ?? "";
    const contentTypeMatches =
      (head.ContentType || "").toLowerCase() === payload.contentType.toLowerCase();
    const checksumMatches = head.ChecksumSHA256 === payload.checksumBase64;

    if (
      head.ContentLength !== payload.size ||
      !contentTypeMatches ||
      !checksumMatches ||
      !hasExpectedResumeMagicBytes(magicBuffer, extension)
    ) {
      await cleanupUncommittedObject(payload.pathname, payload.resumeId);
      return NextResponse.json(
        { ok: false, error: "업로드된 파일 검증에 실패했습니다. 다시 업로드해 주세요." },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error("resume S3 completion verification failed:", {
      resumeId: payload.resumeId,
      error: getSafeS3Error(error),
    });
    return NextResponse.json(
      { ok: false, error: "업로드 완료 여부를 확인하지 못했습니다." },
      { status: 502 }
    );
  }

  const newResume = {
    _id: resumeObjectId,
    fileName: payload.fileName,
    mimeType: payload.contentType,
    size: payload.size,
    storage: "s3",
    s3Key: payload.pathname,
    blobPathname: "",
    blobAccess: "",
    blobContentType: "",
    blobSize: 0,
    checksum: payload.checksumHex,
    data: null,
    uploadedAt: new Date(),
  };

  try {
    const result = await User.collection.updateOne(
      {
        _id: user._id,
        "resumes._id": { $ne: resumeObjectId },
        "resumes.checksum": { $ne: payload.checksumHex },
        "resume.checksum": { $ne: payload.checksumHex },
      },
      buildAtomicResumePrependPipeline(newResume)
    );

    if (result.modifiedCount !== 1) {
      const current = await User.collection.findOne(
        { _id: user._id },
        { projection: { "resumes._id": 1, "resumes.checksum": 1 } }
      );
      const idempotent = getResumeItemsFromRawUser(current).some(
        (item) => String(item._id ?? "") === payload.resumeId
      );
      if (!idempotent) {
        await cleanupUncommittedObject(payload.pathname, payload.resumeId);
        return NextResponse.json(
          { ok: false, error: "이미 업로드된 이력서입니다." },
          { status: 409 }
        );
      }
    }
  } catch (error) {
    console.error("resume metadata atomic save failed:", {
      resumeId: payload.resumeId,
      orphanCandidate: payload.pathname,
      error: { name: error instanceof Error ? error.name : "DatabaseError" },
    });
    await cleanupUncommittedObject(payload.pathname, payload.resumeId);
    return NextResponse.json(
      { ok: false, error: "이력서 정보를 저장하지 못했습니다." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, resumes: await listResumes(user.email) });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as PrepareBody | CompleteBody | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  if (body.action === "prepare") return prepareUpload(body);
  if (body.action === "complete") return completeUpload(body);
  return NextResponse.json({ ok: false, error: "지원하지 않는 업로드 단계입니다." }, { status: 400 });
}
