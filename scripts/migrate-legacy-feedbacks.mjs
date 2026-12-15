#!/usr/bin/env node

import {
  assertConfirmedEnvironment,
  connectMongoFromEnv,
  getNumberOption,
  isApplyMode,
  isHelpRequested,
  parseArgs,
  safeString,
  toObjectId,
  writeJsonReport,
} from "./migration-utils.mjs";

function printHelp() {
  console.log(`
Usage:
  node scripts/migrate-legacy-feedbacks.mjs --confirm-env local
  node scripts/migrate-legacy-feedbacks.mjs --confirm-env production --apply --archive-legacy

Default behavior is dry-run. --apply is required to update transcripts.
This script never drops the legacy feedbacks collection.

Options:
  --confirm-env <name>      Required before any DB connection.
  --apply                   Copy eligible feedback into transcripts.feedback.
  --archive-legacy          Copy processed legacy docs into legacy_feedbacks_archive.
  --batch-size <number>     Max legacy feedback docs to scan. Default: 100.
  --report <path>           JSON report path. Default: migration-reports/*.json.
  --help                    Show this help.
`);
}

function hasStoredFeedback(feedback) {
  if (!feedback || typeof feedback !== "object") return false;

  const fields = [
    feedback.summary,
    feedback.strength,
    feedback.improvement,
    feedback.example,
    ...(Array.isArray(feedback.strengths) ? feedback.strengths : []),
    ...(Array.isArray(feedback.improvements) ? feedback.improvements : []),
  ];

  return fields.some((item) => typeof item === "string" && item.trim());
}

function normalizeLegacyFeedback(doc) {
  const summary =
    safeString(doc.feedbackText) ||
    safeString(doc.summary) ||
    safeString(doc.text) ||
    safeString(doc.content);
  const score = Number(doc.score);

  return {
    summary,
    strength: safeString(doc.strength),
    improvement: safeString(doc.improvement),
    example: safeString(doc.example),
    score: Number.isFinite(score) ? score : 0,
    strengths: Array.isArray(doc.strengths)
      ? doc.strengths.filter((item) => typeof item === "string" && item.trim())
      : [],
    improvements: Array.isArray(doc.improvements)
      ? doc.improvements.filter((item) => typeof item === "string" && item.trim())
      : [],
  };
}

function getTranscriptObjectId(doc) {
  if (doc.transcriptId && typeof doc.transcriptId === "object") {
    return doc.transcriptId;
  }
  return toObjectId(safeString(doc.transcriptId));
}

async function archiveLegacyFeedback({ archive, doc, status }) {
  await archive.updateOne(
    { _sourceId: doc._id },
    {
      $setOnInsert: {
        ...doc,
        _sourceId: doc._id,
        _sourceCollection: "feedbacks",
        migrationStatus: status,
        archivedAt: new Date(),
      },
    },
    { upsert: true }
  );
}

async function processOne({
  doc,
  transcripts,
  archive,
  dryRun,
  shouldArchiveLegacy,
}) {
  const feedbackId = String(doc._id);
  const transcriptObjectId = getTranscriptObjectId(doc);

  if (!transcriptObjectId) {
    return { feedbackId, status: "invalid-transcript-id" };
  }

  const transcript = await transcripts.findOne(
    { _id: transcriptObjectId },
    { projection: { feedback: 1 } }
  );

  if (!transcript) {
    return { feedbackId, transcriptId: String(transcriptObjectId), status: "orphan" };
  }

  if (hasStoredFeedback(transcript.feedback)) {
    return {
      feedbackId,
      transcriptId: String(transcriptObjectId),
      status: "target-already-has-feedback",
    };
  }

  const canonicalFeedback = normalizeLegacyFeedback(doc);
  if (!canonicalFeedback.summary && canonicalFeedback.score === 0) {
    return {
      feedbackId,
      transcriptId: String(transcriptObjectId),
      status: "no-usable-feedback",
    };
  }

  if (dryRun) {
    return {
      feedbackId,
      transcriptId: String(transcriptObjectId),
      status: "candidate",
    };
  }

  const updateResult = await transcripts.updateOne(
    { _id: transcriptObjectId },
    {
      $set: {
        feedback: canonicalFeedback,
        updatedAt: new Date(),
      },
    }
  );

  const status = updateResult.modifiedCount === 1 ? "migrated" : "db-update-skipped";

  if (shouldArchiveLegacy) {
    await archiveLegacyFeedback({ archive, doc, status });
  }

  return {
    feedbackId,
    transcriptId: String(transcriptObjectId),
    status,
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
  const batchSize = getNumberOption(args, "--batch-size", 100);
  const shouldArchiveLegacy = args.flags.has("--archive-legacy");
  const { client, db } = await connectMongoFromEnv();

  try {
    const feedbacks = db.collection("feedbacks");
    const transcripts = db.collection("transcripts");
    const archive = db.collection("legacy_feedbacks_archive");
    const docs = await feedbacks.find({}).limit(batchSize).toArray();
    const results = [];

    for (const doc of docs) {
      results.push(
        await processOne({
          doc,
          transcripts,
          archive,
          dryRun,
          shouldArchiveLegacy,
        })
      );
    }

    const report = {
      script: "migrate-legacy-feedbacks",
      mode: dryRun ? "dry-run" : "apply",
      confirmedEnv,
      scanned: docs.length,
      archivedLegacyDocs: !dryRun && shouldArchiveLegacy,
      results,
    };
    const reportPath = await writeJsonReport(args, "legacy-feedbacks", report);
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
