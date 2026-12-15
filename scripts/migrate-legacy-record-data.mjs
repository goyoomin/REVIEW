#!/usr/bin/env node

import {
  assertConfirmedEnvironment,
  connectMongoFromEnv,
  getNumberOption,
  getOption,
  hasFlag,
  isApplyMode,
  isHelpRequested,
  parseArgs,
  redactDocId,
  safeString,
  toObjectId,
  writeJsonReport,
} from "./migration-utils.mjs";

function printHelp() {
  console.log(`
Usage:
  node scripts/migrate-legacy-record-data.mjs --confirm-env local
  node scripts/migrate-legacy-record-data.mjs --confirm-env production --apply --repair-nonverbal-userids

Default behavior is dry-run. --apply is required for any DB mutation.
This script never assigns anonymous transcripts to a user.

Options:
  --confirm-env <name>          Required before any DB connection.
  --apply                       Enable selected mutations.
  --repair-nonverbal-userids    Copy transcript.userId to matching nonverbal docs.
  --archive-duplicates          Copy duplicate nonverbal docs into nonverbal_analyses_archive.
  --delete-duplicates           Delete duplicate nonverbal docs after archiving.
  --archive-orphans             Copy orphan nonverbal docs into nonverbal_analyses_archive.
  --delete-orphans              Delete orphan nonverbal docs after archiving.
  --record-id <ObjectId>        Limit nonverbal scan to one recordId.
  --batch-size <number>         Max nonverbal docs to scan. Default: 200.
  --report <path>               JSON report path. Default: migration-reports/*.json.
  --help                        Show this help.
`);
}

function isAnonymousUserId(value) {
  const normalized = safeString(value).toLowerCase();
  return !normalized || normalized === "anonymous";
}

function getAnalysisScore(doc) {
  const analysis = doc.analysis && typeof doc.analysis === "object" ? doc.analysis : {};
  return [
    analysis.overallScore,
    analysis.sampledFrames,
    analysis.analyzedFrames,
    analysis.processedFrames,
  ].reduce((sum, value) => {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? sum + numberValue : sum;
  }, 0);
}

function getSortTime(doc) {
  const updatedAt = doc.updatedAt instanceof Date ? doc.updatedAt : new Date(doc.updatedAt || 0);
  const createdAt = doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt || 0);
  return Math.max(updatedAt.getTime() || 0, createdAt.getTime() || 0);
}

function chooseCanonicalNonverbalDoc(docs, transcriptUserId) {
  return [...docs].sort((left, right) => {
    const leftOwnerScore = safeString(left.userId) === transcriptUserId ? 1 : 0;
    const rightOwnerScore = safeString(right.userId) === transcriptUserId ? 1 : 0;
    if (leftOwnerScore !== rightOwnerScore) return rightOwnerScore - leftOwnerScore;

    const analysisScoreDiff = getAnalysisScore(right) - getAnalysisScore(left);
    if (analysisScoreDiff !== 0) return analysisScoreDiff;

    return getSortTime(right) - getSortTime(left);
  })[0];
}

async function archiveNonverbalDoc({ archive, doc, reason }) {
  await archive.updateOne(
    { _sourceId: doc._id },
    {
      $setOnInsert: {
        ...doc,
        _sourceId: doc._id,
        _sourceCollection: "nonverbal_analyses",
        migrationReason: reason,
        archivedAt: new Date(),
      },
    },
    { upsert: true }
  );
}

async function handleOrphan({ doc, archive, nonverbal, dryRun, archiveOrphans, deleteOrphans }) {
  const result = {
    nonverbalId: redactDocId(doc._id),
    recordId: safeString(doc.recordId),
    status: "orphan",
  };

  if (dryRun || (!archiveOrphans && !deleteOrphans)) {
    return result;
  }

  if (archiveOrphans) {
    await archiveNonverbalDoc({ archive, doc, reason: "orphan" });
    result.archived = true;
  }

  if (deleteOrphans) {
    await nonverbal.deleteOne({ _id: doc._id });
    result.deleted = true;
  }

  return result;
}

async function maybeRepairUserId({ doc, nonverbal, transcriptUserId, dryRun, repairUserIds }) {
  const currentUserId = safeString(doc.userId);
  if (!transcriptUserId || currentUserId === transcriptUserId) {
    return null;
  }

  const status = isAnonymousUserId(currentUserId)
    ? "nonverbal-userid-missing"
    : "nonverbal-userid-mismatch";

  if (dryRun || !repairUserIds) {
    return {
      nonverbalId: redactDocId(doc._id),
      recordId: safeString(doc.recordId),
      status,
      proposedUserId: transcriptUserId,
    };
  }

  await nonverbal.updateOne(
    { _id: doc._id },
    { $set: { userId: transcriptUserId, updatedAt: new Date() } }
  );

  return {
    nonverbalId: redactDocId(doc._id),
    recordId: safeString(doc.recordId),
    status: `${status}-repaired`,
  };
}

async function handleDuplicates({
  docs,
  archive,
  nonverbal,
  transcriptUserId,
  dryRun,
  archiveDuplicates,
  deleteDuplicates,
}) {
  if (docs.length < 2) return [];

  const canonical = chooseCanonicalNonverbalDoc(docs, transcriptUserId);
  const duplicateDocs = docs.filter((doc) => String(doc._id) !== String(canonical._id));
  const results = [];

  for (const doc of duplicateDocs) {
    const result = {
      nonverbalId: redactDocId(doc._id),
      recordId: safeString(doc.recordId),
      canonicalNonverbalId: redactDocId(canonical._id),
      status: "duplicate",
    };

    if (!dryRun && archiveDuplicates) {
      await archiveNonverbalDoc({ archive, doc, reason: "duplicate" });
      result.archived = true;
    }

    if (!dryRun && deleteDuplicates) {
      await nonverbal.deleteOne({ _id: doc._id });
      result.deleted = true;
    }

    results.push(result);
  }

  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (isHelpRequested(args)) {
    printHelp();
    return;
  }

  const dryRun = !isApplyMode(args);
  const confirmedEnv = assertConfirmedEnvironment(args);
  const batchSize = getNumberOption(args, "--batch-size", 200);
  const recordId = getOption(args, "--record-id").trim();
  const objectId = recordId ? toObjectId(recordId) : null;
  const repairUserIds = hasFlag(args, "--repair-nonverbal-userids");
  const archiveDuplicates = hasFlag(args, "--archive-duplicates");
  const deleteDuplicates = hasFlag(args, "--delete-duplicates");
  const archiveOrphans = hasFlag(args, "--archive-orphans");
  const deleteOrphans = hasFlag(args, "--delete-orphans");

  if (recordId && !objectId) {
    throw new Error("--record-id must be a valid ObjectId.");
  }
  if (deleteDuplicates && !archiveDuplicates) {
    throw new Error("--delete-duplicates requires --archive-duplicates.");
  }
  if (deleteOrphans && !archiveOrphans) {
    throw new Error("--delete-orphans requires --archive-orphans.");
  }

  const { client, db } = await connectMongoFromEnv();

  try {
    const transcripts = db.collection("transcripts");
    const nonverbal = db.collection("nonverbal_analyses");
    const archive = db.collection("nonverbal_analyses_archive");
    const anonymousTranscriptDocs = await transcripts
      .find(
        {
          $or: [
            { userId: { $exists: false } },
            { userId: "" },
            { userId: "anonymous" },
          ],
        },
        { projection: { _id: 1, userId: 1, fileName: 1 } }
      )
      .limit(batchSize)
      .toArray();
    const query = recordId ? { recordId } : {};
    const nonverbalDocs = await nonverbal.find(query).limit(batchSize).toArray();
    const groupedByRecord = new Map();
    const results = [];

    for (const doc of nonverbalDocs) {
      const currentRecordId = safeString(doc.recordId);
      const bucket = groupedByRecord.get(currentRecordId) || [];
      bucket.push(doc);
      groupedByRecord.set(currentRecordId, bucket);
    }

    for (const [currentRecordId, docs] of groupedByRecord.entries()) {
      const transcriptObjectId = toObjectId(currentRecordId);
      const transcript = transcriptObjectId
        ? await transcripts.findOne(
            { _id: transcriptObjectId },
            { projection: { userId: 1, fileName: 1 } }
          )
        : null;

      if (!transcript) {
        for (const doc of docs) {
          results.push(
            await handleOrphan({
              doc,
              archive,
              nonverbal,
              dryRun,
              archiveOrphans,
              deleteOrphans,
            })
          );
        }
        continue;
      }

      const transcriptUserId = safeString(transcript.userId);
      if (isAnonymousUserId(transcriptUserId)) {
        results.push({
          recordId: currentRecordId,
          status: "transcript-owner-unresolved",
          nonverbalCount: docs.length,
        });
      }

      for (const doc of docs) {
        const repairResult = await maybeRepairUserId({
          doc,
          nonverbal,
          transcriptUserId: isAnonymousUserId(transcriptUserId) ? "" : transcriptUserId,
          dryRun,
          repairUserIds,
        });
        if (repairResult) {
          results.push(repairResult);
        }
      }

      results.push(
        ...(await handleDuplicates({
          docs,
          archive,
          nonverbal,
          transcriptUserId,
          dryRun,
          archiveDuplicates,
          deleteDuplicates,
        }))
      );
    }

    const report = {
      script: "migrate-legacy-record-data",
      mode: dryRun ? "dry-run" : "apply",
      confirmedEnv,
      anonymousTranscriptCandidates: anonymousTranscriptDocs.map((doc) => ({
        transcriptId: redactDocId(doc._id),
        userId: safeString(doc.userId) || "(missing)",
        fileName: safeString(doc.fileName),
        action: "manual-review-required",
      })),
      scannedNonverbalDocs: nonverbalDocs.length,
      results,
    };
    const reportPath = await writeJsonReport(args, "legacy-record-data", report);
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: report.mode,
          scannedNonverbalDocs: report.scannedNonverbalDocs,
          anonymousTranscriptCandidates: report.anonymousTranscriptCandidates.length,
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
