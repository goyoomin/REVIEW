import { enqueueDeletion, processDeletionTask } from "@/lib/deletion-outbox";
export const runtime = "nodejs";

import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { ObjectId } from "mongodb";

import { authOptions } from "@/lib/auth/options";
import {
  canUseResumeS3Storage,
  createResumeS3Key,
  deleteResumeFromS3,
  getSafeS3Error,
  uploadResumeToS3,
} from "@/lib/aws/s3";
import dbConnect from "@/lib/mongodb";
import { buildAtomicResumePrependPipeline } from "@/lib/resume-atomic";
import {
  formatResumeItem,
  getResumeItemsFromRawUser,
  normalizeResumeItems,
  sortResumeMeta,
  validateResumeUpload,
} from "@/lib/resume-storage";
import User from "@/models/User";
import { API_SECURITY_LIMITS, formatByteSize } from "@/lib/config/security";

async function getAuthorizedEmail() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    return {
      error: NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }),
    };
  }

  return { email: session.user.email };
}

async function getRawUserByEmail(
  email: string,
  options: { includeResumeData?: boolean } = {}
) {
  await dbConnect();
  const projection = options.includeResumeData
    ? undefined
    : {
        "resumes.data": 0,
        "resume.data": 0,
        passwordHash: 0,
      };
  const user = await User.collection.findOne(
    { email },
    projection ? { projection } : undefined
  );

  if (!user) {
    return {
      error: NextResponse.json({ ok: false, error: "User not found" }, { status: 404 }),
    };
  }

  return { user };
}

export async function GET() {
  const auth = await getAuthorizedEmail();
  if ("error" in auth) return auth.error;

  const raw = await getRawUserByEmail(auth.email);
  if ("error" in raw) return raw.error;

  return NextResponse.json({
    ok: true,
    resumes: sortResumeMeta(getResumeItemsFromRawUser(raw.user).map(formatResumeItem)),
  });
}

export async function POST(req: Request) {
  const auth = await getAuthorizedEmail();
  if ("error" in auth) return auth.error;

  const raw = await getRawUserByEmail(auth.email, { includeResumeData: true });
  if ("error" in raw) return raw.error;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");

  if (!file || !(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "파일이 필요합니다." }, { status: 400 });
  }

  if (!canUseResumeS3Storage()) {
    return NextResponse.json(
      { ok: false, error: "이력서 파일 저장소가 설정되어 있지 않습니다." },
      { status: 500 }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const validation = validateResumeUpload({
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
    buffer,
  });

  if (!validation.ok) {
    return NextResponse.json({ ok: false, error: validation.message }, { status: 400 });
  }

  const existingResumes = normalizeResumeItems(getResumeItemsFromRawUser(raw.user));
  const duplicate = existingResumes.find(
    (item) => typeof item.checksum === "string" && item.checksum === validation.checksum
  );

  if (duplicate) {
    return NextResponse.json(
      { ok: false, error: "이미 업로드된 이력서입니다." },
      { status: 409 }
    );
  }

  if (file.size > API_SECURITY_LIMITS.legacyServerUploadMaxFileSizeBytes) {
    return NextResponse.json(
      {
        ok: false,
        error: `${formatByteSize(
          API_SECURITY_LIMITS.legacyServerUploadMaxFileSizeBytes
        )}를 초과한 파일은 direct upload API를 사용해야 합니다.`,
      },
      { status: 413 }
    );
  }

  const resumeId = new ObjectId();
  let uploadedObject:
    | Awaited<ReturnType<typeof uploadResumeToS3>>
    | null = null;

  try {
    uploadedObject = await uploadResumeToS3({
      key: createResumeS3Key({
        userId: String(raw.user._id ?? auth.email),
        resumeId: String(resumeId),
        extension: validation.extension,
      }),
      body: buffer,
      contentType: validation.mimeType,
    });
  } catch (error) {
    console.error("resume S3 upload failed:", {
      userId: String(raw.user._id ?? ""),
      error: getSafeS3Error(error),
    });

    return NextResponse.json(
      { ok: false, error: "이력서 파일 저장에 실패했습니다." },
      { status: 502 }
    );
  }

  const newResumeDoc = {
    _id: resumeId,
    fileName: validation.fileName,
    mimeType: validation.mimeType,
    size: uploadedObject.size,
    storage: "s3",
    s3Key: uploadedObject.key,
    blobPathname: "",
    blobAccess: "",
    blobContentType: "",
    blobSize: 0,
    checksum: validation.checksum,
    data: null,
    uploadedAt: new Date(),
  };

  try {
    const result = await User.collection.updateOne(
      {
        email: auth.email,
        "resumes.checksum": { $ne: validation.checksum },
        "resume.checksum": { $ne: validation.checksum },
      },
      buildAtomicResumePrependPipeline(newResumeDoc)
    );
    if (result.matchedCount !== 1) {
      const duplicateNow = await User.collection.findOne(
        {
          email: auth.email,
          $or: [
            { "resumes.checksum": validation.checksum },
            { "resume.checksum": validation.checksum },
          ],
        },
        { projection: { _id: 1 } }
      );
      if (duplicateNow) {
        await deleteResumeFromS3(uploadedObject.key).catch((deleteError) => {
          console.error("duplicate resume S3 cleanup failed:", {
            resumeId: String(resumeId),
            orphanCandidate: uploadedObject?.key,
            error: getSafeS3Error(deleteError),
          });
        });
        return NextResponse.json(
          { ok: false, error: "이미 업로드된 이력서입니다." },
          { status: 409 }
        );
      }
      throw new Error("Resume owner disappeared before metadata save.");
    }
  } catch (error) {
    console.error("resume metadata save failed:", {
      resumeId: String(resumeId),
      error: { name: error instanceof Error ? error.name : "DatabaseError" },
    });

    await deleteResumeFromS3(uploadedObject.key).catch((deleteError) => {
      console.error("orphan resume S3 cleanup failed:", {
        resumeId: String(resumeId),
        orphanCandidate: uploadedObject.key,
        error: getSafeS3Error(deleteError),
      });
    });

    return NextResponse.json(
      { ok: false, error: "이력서 정보를 저장하지 못했습니다." },
      { status: 500 }
    );
  }

  const updated = await getRawUserByEmail(auth.email);
  if ("error" in updated) return updated.error;

  return NextResponse.json({
    ok: true,
    resumes: sortResumeMeta(getResumeItemsFromRawUser(updated.user).map(formatResumeItem)),
  });
}

export async function DELETE(req: Request) {
  const auth = await getAuthorizedEmail();
  if ("error" in auth) return auth.error;

  const raw = await getRawUserByEmail(auth.email);
  if ("error" in raw) return raw.error;

  const { searchParams } = new URL(req.url);
  const resumeId = searchParams.get("id")?.trim();

  if (!resumeId) {
    return NextResponse.json({ ok: false, error: "삭제할 이력서 id가 필요합니다." }, { status: 400 });
  }

  if (!ObjectId.isValid(resumeId)) {
    return NextResponse.json({ ok: false, error: "이력서 id 형식이 올바르지 않습니다." }, { status: 400 });
  }

  const existingResumes = normalizeResumeItems(getResumeItemsFromRawUser(raw.user));
  const resumeToDelete = existingResumes.find((item) => String(item._id ?? "") === resumeId);

  if (!resumeToDelete) {
    return NextResponse.json({ ok: false, error: "이력서를 찾을 수 없습니다." }, { status: 404 });
  }

  const storage = resumeToDelete.storage === "s3" || resumeToDelete.storage === "blob" ? resumeToDelete.storage : "mongodb";
  let deletionPending = false;
  try {
    const taskId = await enqueueDeletion({ kind: "resume", ownerId: String(raw.user._id), resumeId, storage,
      locator: storage === "s3" ? String(resumeToDelete.s3Key ?? "") : storage === "blob" ? String(resumeToDelete.blobPathname ?? "") : "",
    });
    deletionPending = !await processDeletionTask(taskId);
  } catch {
    return NextResponse.json({ ok: false, error: "삭제 작업을 저장하지 못했습니다. 다시 시도해 주세요." }, { status: 503 });
  }

  const updated = await getRawUserByEmail(auth.email);
  if ("error" in updated) return updated.error;

  return NextResponse.json({
    ok: true, deletionPending,
    resumes: sortResumeMeta(getResumeItemsFromRawUser(updated.user).map(formatResumeItem)),
  });
}
