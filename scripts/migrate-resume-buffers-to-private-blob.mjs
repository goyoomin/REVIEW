import { createHash, randomUUID } from "node:crypto";

import { del, put } from "@vercel/blob";

import {
  assertConfirmedEnvironment,
  connectMongoFromEnv,
  getNumberOption,
  getOption,
  isApplyMode,
  isHelpRequested,
  isObjectIdString,
  parseArgs,
  safeString,
  toObjectId,
  writeJsonReport,
} from "./migration-utils.mjs";

const RESUME_BLOB_PREFIX = "resumes";
const DEFAULT_BATCH_SIZE = 25;

function printHelp() {
  console.log(`Usage:
  node scripts/migrate-resume-buffers-to-private-blob.mjs --confirm-env <env> [options]

Options:
  --apply                       Actually upload blobs and update MongoDB. Default is dry-run.
  --confirm-env <env>           Required before any DB connection.
  --batch-size <n>              Number of users to scan per batch. Default: ${DEFAULT_BATCH_SIZE}.
  --user-id <mongoObjectId>     Limit to one User _id.
  --resume-id <mongoObjectId>   Limit to one resume subdocument _id.
  --report <path>               Write a JSON report.
  --help                        Show this help.

Safety:
  Dry-run never writes to MongoDB or Vercel Blob.
  --apply requires BLOB_READ_WRITE_TOKEN and updates DB only after Blob upload succeeds.`);
}

function normalizeSegment(value, fallback) {
  const normalized = safeString(value)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  return normalized || fallback;
}

function getExtension(fileName, mimeType) {
  const match = safeString(fileName).match(/\.([a-zA-Z0-9]+)$/);
  if (match) return match[1].toLowerCase();
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "application/msword") return "doc";
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return "docx";
  }
  return "bin";
}

function getResumeBuffer(data) {
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data);
  if (data.buffer instanceof Uint8Array) return Buffer.from(data.buffer);
  if (typeof data === "string") return Buffer.from(data);
  return null;
}

function getChecksum(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function getBlobPathname({ userId, resumeId, fileName, mimeType }) {
  const extension = getExtension(fileName, mimeType);
  return [
    RESUME_BLOB_PREFIX,
    normalizeSegment(userId, "user"),
    normalizeSegment(resumeId, "resume"),
    `${Date.now()}-${randomUUID()}.${extension}`,
  ].join("/");
}

function getCandidateQuery({ userId, resumeId }) {
  const elemMatch = resumeId
    ? { _id: resumeId }
    : {
        data: { $exists: true, $ne: null },
        $or: [
          { storage: { $exists: false } },
          { storage: { $ne: "blob" } },
          { blobPathname: { $exists: false } },
          { blobPathname: "" },
          { blobPathname: null },
        ],
      };

  return {
    ...(userId ? { _id: userId } : {}),
    resumes: { $elemMatch: elemMatch },
  };
}

function describeResume(user, resume, index) {
  return {
    userId: String(user._id),
    resumeId: String(resume?._id ?? `index:${index}`),
    fileName: safeString(resume?.fileName),
    storage: safeString(resume?.storage) || "mongodb",
    hasBlobPathname: Boolean(safeString(resume?.blobPathname)),
    hasBuffer: Boolean(getResumeBuffer(resume?.data)),
    size: Number(resume?.size ?? 0) || 0,
  };
}

async function uploadResumeBlob({ user, resume, buffer }) {
  const fileName = safeString(resume.fileName) || "resume.bin";
  const mimeType = safeString(resume.mimeType) || "application/octet-stream";
  const resumeId = String(resume._id);
  const pathname = getBlobPathname({
    userId: String(user._id),
    resumeId,
    fileName,
    mimeType,
  });

  const blob = await put(pathname, buffer, {
    access: "private",
    addRandomSuffix: false,
    contentType: mimeType,
    multipart: buffer.byteLength >= 8 * 1024 * 1024,
  });

  return {
    pathname: blob.pathname,
    contentType: blob.contentType || mimeType,
    size: buffer.byteLength,
  };
}

async function migrateResume({ users, user, resume, buffer, apply }) {
  const checksum = getChecksum(buffer);
  const uploaded = await uploadResumeBlob({ user, resume, buffer });

  try {
    const result = await users.updateOne(
      {
        _id: user._id,
        "resumes._id": resume._id,
        $or: [
          { "resumes.storage": { $exists: false } },
          { "resumes.storage": { $ne: "blob" } },
          { "resumes.blobPathname": { $exists: false } },
          { "resumes.blobPathname": "" },
          { "resumes.blobPathname": null },
        ],
      },
      {
        $set: {
          "resumes.$.storage": "blob",
          "resumes.$.blobPathname": uploaded.pathname,
          "resumes.$.blobAccess": "private",
          "resumes.$.blobContentType": uploaded.contentType,
          "resumes.$.blobSize": uploaded.size,
          "resumes.$.checksum": checksum,
          "resumes.$.size": uploaded.size,
        },
        $unset: {
          "resumes.$.data": "",
        },
      }
    );

    if (result.modifiedCount !== 1) {
      await del(uploaded.pathname).catch(() => {});
      return { status: "skipped", reason: "already-migrated-or-not-found" };
    }

    return apply
      ? { status: "migrated", pathname: uploaded.pathname }
      : { status: "dry-run", pathname: uploaded.pathname };
  } catch (error) {
    await del(uploaded.pathname).catch(() => {});
    throw error;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (isHelpRequested(args)) {
    printHelp();
    return;
  }

  const apply = isApplyMode(args);
  const confirmedEnv = assertConfirmedEnvironment(args);
  const batchSize = getNumberOption(args, "--batch-size", DEFAULT_BATCH_SIZE);
  const userIdRaw = getOption(args, "--user-id").trim();
  const resumeIdRaw = getOption(args, "--resume-id").trim();
  const userId = userIdRaw ? toObjectId(userIdRaw) : null;
  const resumeId = resumeIdRaw ? toObjectId(resumeIdRaw) : null;

  if (userIdRaw && !userId) {
    throw new Error("--user-id must be a MongoDB ObjectId.");
  }

  if (resumeIdRaw && !resumeId) {
    throw new Error("--resume-id must be a MongoDB ObjectId.");
  }

  if (apply && !process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    throw new Error("BLOB_READ_WRITE_TOKEN is required in --apply mode.");
  }

  const { client, db } = await connectMongoFromEnv();
  const report = {
    apply,
    confirmedEnv,
    batchSize,
    userId: userIdRaw || null,
    resumeId: resumeIdRaw || null,
    scannedUsers: 0,
    scannedResumes: 0,
    dryRun: 0,
    migrated: 0,
    skipped: 0,
    unresolved: 0,
    failed: 0,
    items: [],
  };

  try {
    const users = db.collection("users");
    const query = getCandidateQuery({ userId, resumeId });
    const cursor = users.find(query, {
      projection: {
        email: 0,
        passwordHash: 0,
      },
      batchSize,
    });

    for await (const user of cursor) {
      report.scannedUsers += 1;
      const resumes = Array.isArray(user.resumes) ? user.resumes : [];

      for (let index = 0; index < resumes.length; index += 1) {
        const resume = resumes[index];
        if (resumeId && String(resume?._id ?? "") !== String(resumeId)) continue;

        report.scannedResumes += 1;
        const item = describeResume(user, resume, index);

        if (!isObjectIdString(String(resume?._id ?? ""))) {
          report.unresolved += 1;
          report.items.push({ ...item, status: "unresolved", reason: "missing-resume-id" });
          continue;
        }

        if (safeString(resume?.storage) === "blob" || safeString(resume?.blobPathname)) {
          report.skipped += 1;
          report.items.push({ ...item, status: "skipped", reason: "already-blob" });
          continue;
        }

        const buffer = getResumeBuffer(resume?.data);
        if (!buffer) {
          report.unresolved += 1;
          report.items.push({ ...item, status: "unresolved", reason: "missing-buffer" });
          continue;
        }

        if (!apply) {
          report.dryRun += 1;
          report.items.push({
            ...item,
            status: "dry-run",
            checksum: getChecksum(buffer),
          });
          continue;
        }

        try {
          const result = await migrateResume({ users, user, resume, buffer, apply });
          if (result.status === "migrated") report.migrated += 1;
          else report.skipped += 1;
          report.items.push({ ...item, ...result });
        } catch (error) {
          report.failed += 1;
          report.items.push({
            ...item,
            status: "failed",
            reason: error instanceof Error ? error.message : "unknown-error",
          });
        }
      }
    }
  } finally {
    await client.close();
  }

  const reportPath = await writeJsonReport(
    args,
    "migrate-resume-buffers-to-private-blob",
    report
  );

  console.log(
    JSON.stringify(
      {
        apply,
        confirmedEnv,
        reportPath,
        scannedUsers: report.scannedUsers,
        scannedResumes: report.scannedResumes,
        dryRun: report.dryRun,
        migrated: report.migrated,
        skipped: report.skipped,
        unresolved: report.unresolved,
        failed: report.failed,
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
