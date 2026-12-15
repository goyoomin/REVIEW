#!/usr/bin/env node

import crypto from "node:crypto";

import { del, get, put } from "@vercel/blob";

import {
  assertConfirmedEnvironment,
  connectMongoFromEnv,
  getNumberOption,
  getOption,
  hasFlag,
  isApplyMode,
  isHelpRequested,
  parseArgs,
  safeString,
  toObjectId,
  writeJsonReport,
} from "./migration-utils.mjs";

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

function printHelp() {
  console.log(`
Usage:
  node scripts/migrate-public-blobs-to-private.mjs --confirm-env local [--batch-size 50]
  node scripts/migrate-public-blobs-to-private.mjs --confirm-env production --apply

Default behavior is dry-run. --apply is required to copy blobs/update MongoDB.

Options:
  --confirm-env <name>      Required before any DB connection.
  --apply                   Copy public blobs to private blobs and update transcripts.
  --keep-source-public      Do not delete the old public blob after a successful copy.
  --record-id <ObjectId>    Limit to one transcript.
  --batch-size <number>     Max documents to scan in one run. Default: 50.
  --report <path>           JSON report path. Default: migration-reports/*.json.
  --help                    Show this help.
`);
}

function safeSegment(value, fallback) {
  const normalized = safeString(value)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return normalized || fallback;
}

function sourceFingerprint(url) {
  return crypto.createHash("sha256").update(url).digest("hex").slice(0, 16);
}

function getSourceHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return "invalid-url";
  }
}

function getExtensionFromUrl(url, contentType) {
  try {
    const pathname = new URL(url).pathname;
    const extension = pathname.match(/\.([a-zA-Z0-9]+)$/)?.[1];
    if (extension) return extension.toLowerCase();
  } catch {
    // Fall through to content-type inference.
  }

  if (contentType.startsWith("video/")) return "mp4";
  if (contentType.startsWith("audio/")) return "mp3";
  return "bin";
}

function getPrivatePathname(doc, sourceUrl, contentType) {
  const recordId = safeSegment(String(doc._id), "record");
  const userId = safeSegment(doc.userId, "unknown-user");
  const baseName = safeSegment(doc.fileName, "interview-media").replace(/\.[^.]+$/, "");
  const extension = getExtensionFromUrl(sourceUrl, contentType);
  return `original-media/${userId}/${recordId}/migrated-${baseName}-${sourceFingerprint(
    sourceUrl
  )}.${extension}`;
}

async function migrateOne({ doc, transcripts, dryRun, keepSourcePublic }) {
  const recordId = String(doc._id);
  const sourceUrl = safeString(doc.fileUrl);
  const summary = {
    recordId,
    sourceHost: getSourceHost(sourceUrl),
    sourceFingerprint: sourceFingerprint(sourceUrl),
    action: dryRun ? "dry-run" : "apply",
    status: "pending",
  };

  if (dryRun) {
    summary.status = "candidate";
    return summary;
  }

  const source = await get(sourceUrl, {
    access: "public",
    useCache: false,
  });

  if (!source) {
    return { ...summary, status: "source-not-found" };
  }

  const contentType = source.blob.contentType || DEFAULT_CONTENT_TYPE;
  const pathname = getPrivatePathname(doc, sourceUrl, contentType);
  const uploaded = await put(pathname, source.stream, {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType,
  });

  const updateResult = await transcripts.updateOne(
    { _id: doc._id, fileUrl: sourceUrl },
    {
      $set: {
        fileUrl: "",
        blobPathname: uploaded.pathname,
        blobAccess: "private",
        blobContentType: uploaded.contentType || contentType,
        blobSize: source.blob.size || 0,
        updatedAt: new Date(),
      },
    }
  );

  if (updateResult.modifiedCount !== 1) {
    return { ...summary, status: "db-update-skipped" };
  }

  if (!keepSourcePublic) {
    await del(sourceUrl);
  }

  return {
    ...summary,
    status: "migrated",
    privatePathname: uploaded.pathname,
    sourceDeleted: !keepSourcePublic,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (isHelpRequested(args)) {
    printHelp();
    return;
  }

  const dryRun = !isApplyMode(args);
  const confirmedEnv = assertConfirmedEnvironment(args);
  const batchSize = getNumberOption(args, "--batch-size", 50);
  const keepSourcePublic = hasFlag(args, "--keep-source-public");
  const recordId = getOption(args, "--record-id").trim();
  const objectId = recordId ? toObjectId(recordId) : null;

  if (recordId && !objectId) {
    throw new Error("--record-id must be a valid ObjectId.");
  }

  const { client, db } = await connectMongoFromEnv();

  try {
    const transcripts = db.collection("transcripts");
    const filter = {
      fileUrl: { $type: "string", $regex: /^https?:\/\// },
      $or: [
        { blobPathname: { $exists: false } },
        { blobPathname: "" },
        { blobPathname: null },
      ],
      ...(objectId ? { _id: objectId } : {}),
    };
    const docs = await transcripts.find(filter).limit(batchSize).toArray();
    const results = [];

    for (const doc of docs) {
      results.push(
        await migrateOne({
          doc,
          transcripts,
          dryRun,
          keepSourcePublic,
        })
      );
    }

    const report = {
      script: "migrate-public-blobs-to-private",
      mode: dryRun ? "dry-run" : "apply",
      confirmedEnv,
      scanned: docs.length,
      results,
    };
    const reportPath = await writeJsonReport(args, "public-blobs-to-private", report);
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: report.mode,
          scanned: report.scanned,
          reportPath,
        },
        null,
        2
      )
    );
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
