#!/usr/bin/env node

import mongoose from "mongoose"

const mongoUri = process.env.MONGODB_URI

if (!mongoUri) {
  console.error("MONGODB_URI is required")
  process.exit(1)
}

const apply = process.argv.includes("--apply")

function hasFeedback(doc) {
  const feedback = doc.feedback ?? {}
  return Boolean(
    String(feedback.summary ?? "").trim() ||
      (Array.isArray(feedback.strengths) && feedback.strengths.length > 0) ||
      (Array.isArray(feedback.improvements) && feedback.improvements.length > 0)
  )
}

function hasTranscript(doc) {
  return Boolean(
    String(doc.rawTranscript ?? "").trim() ||
      String(doc.normalizedTranscript ?? "").trim() ||
      String(doc.transcriptText ?? "").trim()
  )
}

function hasValidScore(doc) {
  const resultAnalysis = doc.resultAnalysis ?? {}
  const competencyScores = resultAnalysis.competencyScores ?? {}
  const validCompetencyScores = Object.values(competencyScores).filter(
    (score) => typeof score === "number" && Number.isFinite(score)
  )
  const overallScore = resultAnalysis.overallScore

  return (
    (typeof overallScore === "number" && Number.isFinite(overallScore)) ||
    validCompetencyScores.length > 0
  )
}

async function main() {
  await mongoose.connect(mongoUri)
  const transcripts = mongoose.connection.collection("transcripts")

  const docs = await transcripts
    .find(
      {
        $or: [
          { rawTranscript: { $exists: true, $ne: "" } },
          { normalizedTranscript: { $exists: true, $ne: "" } },
          { transcriptText: { $exists: true, $ne: "" } },
        ],
      },
      {
        projection: {
          _id: 1,
          transcriptText: 1,
          rawTranscript: 1,
          normalizedTranscript: 1,
          feedback: 1,
          resultAnalysis: 1,
          analysisStatus: 1,
        },
      }
    )
    .toArray()

  const targets = docs.filter(
    (doc) => hasTranscript(doc) && hasFeedback(doc) && !hasValidScore(doc)
  )

  console.log(
    JSON.stringify(
      {
        apply,
        scanned: docs.length,
        partialCandidates: targets.length,
        candidateIds: targets.slice(0, 20).map((doc) => String(doc._id)),
      },
      null,
      2
    )
  )

  if (!apply || targets.length === 0) {
    await mongoose.disconnect()
    return
  }

  const ids = targets.map((doc) => doc._id)
  const result = await transcripts.updateMany(
    { _id: { $in: ids } },
    {
      $set: {
        analysisStatus: "PARTIAL",
      },
    }
  )

  console.log(
    JSON.stringify(
      {
        matchedCount: result.matchedCount,
        modifiedCount: result.modifiedCount,
      },
      null,
      2
    )
  )

  await mongoose.disconnect()
}

main().catch(async (error) => {
  console.error("mark partial interview analysis failed:", error)
  try {
    await mongoose.disconnect()
  } catch {}
  process.exit(1)
})
