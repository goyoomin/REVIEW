import "server-only";
import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import connectDB from "@/lib/mongodb";

const leaseLengthMs = 5 * 60_000;
const maxAttempts = 3;

export type UploadAnalysisStage = "transcription" | "matching" | "nonverbal" | "feedback";
type JobStatus = "queued" | "processing" | "needs_review" | "completed" | "failed";

export type UploadAnalysisJob = {
  _id: ObjectId;
  userId: string;
  stage: UploadAnalysisStage;
  status: JobStatus;
  questions?: Array<{ id: string; text: string }>;
  groups?: Array<{ text: string; questionIndex: number }>;
  attempts: number;
  availableAt: Date;
  leaseUntil: Date;
  attemptStartedAt?: Date;
  leaseToken?: string;
  updatedAt: Date;
  createdAt: Date;
};

async function jobs() {
  const db = (await connectDB()).connection.db;
  if (!db) throw new Error("MongoDB connection is unavailable.");
  return db.collection<UploadAnalysisJob>("upload_analysis_jobs");
}

/** Only enqueue a persisted upload after verifying ownership at the call site. */
export async function enqueueUploadAnalysis(recordId: ObjectId, userId: string, questions?: UploadAnalysisJob["questions"], hasTranscript = true) {
  const now = new Date();
  const result = await (await jobs()).findOneAndUpdate(
    { _id: recordId, userId },
    { $setOnInsert: { stage: hasTranscript ? "matching" : "transcription", questions, status: "queued", attempts: 0, availableAt: now, leaseUntil: now, createdAt: now, updatedAt: now } },
    { upsert: true, returnDocument: "after" },
  );
  return result;
}

export async function claimUploadAnalysis(now = new Date(), stage?: UploadAnalysisStage) {
  const collection = await jobs();
  await collection.updateMany(
    { status: "processing", leaseUntil: { $lte: now }, attempts: { $gte: maxAttempts } },
    { $set: { status: "failed", updatedAt: now }, $unset: { leaseToken: "" } },
  );
  return collection.findOneAndUpdate(
    {
      attempts: { $lt: maxAttempts },
      ...(stage ? { stage } : {}),
      $or: [
        { status: "queued", availableAt: { $lte: now } },
        { status: "processing", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: { status: "processing", attemptStartedAt: now, leaseToken: randomUUID(), leaseUntil: new Date(now.getTime() + leaseLengthMs), updatedAt: now },
      $inc: { attempts: 1 },
    },
    { sort: { availableAt: 1, createdAt: 1 }, returnDocument: "after" },
  );
}

export async function renewUploadAnalysisLease(recordId: ObjectId, leaseToken: string, now = new Date()) {
  const result = await (await jobs()).updateOne(
    { _id: recordId, status: "processing", leaseToken, leaseUntil: { $gt: now } },
    { $set: { leaseUntil: new Date(now.getTime() + leaseLengthMs), updatedAt: now } },
  );
  return result.modifiedCount === 1;
}

export async function advanceUploadAnalysis(job: UploadAnalysisJob, outcome: "success" | "retry" | "failed", now = new Date(), groups?: UploadAnalysisJob["groups"]) {
  if (!job.leaseToken) return false;
  let stage = job.stage;
  let status: JobStatus;
  if (outcome === "success") {
    switch (job.stage) {
      case "transcription": stage = "matching"; status = "queued"; break;
      case "matching": status = "needs_review"; break;
      case "nonverbal": stage = "feedback"; status = "queued"; break;
      case "feedback": status = "completed"; break;
    }
  } else {
    status = outcome === "retry" && job.attempts < maxAttempts ? "queued" : "failed";
  }
  const availableAt = outcome === "retry" ? new Date(now.getTime() + job.attempts * 30_000) : now;
  const result = await (await jobs()).updateOne(
    { _id: job._id, status: "processing", leaseToken: job.leaseToken, leaseUntil: { $gt: now } },
    {
      $set: { stage, status, availableAt, updatedAt: now, ...(groups ? { groups } : {}), ...(outcome === "success" ? { attempts: 0 } : {}) },
      $unset: { leaseToken: "" },
    },
  );
  return result.modifiedCount === 1;
}

export async function resumeReviewedUploadAnalysis(recordId: ObjectId, userId: string, hasVideo: boolean) {
  const now = new Date();
  const result = await (await jobs()).updateOne(
    { _id: recordId, userId, status: "needs_review", stage: "matching" },
    { $set: { status: "queued", stage: hasVideo ? "nonverbal" : "feedback", availableAt: now, updatedAt: now } },
  );
  return result.modifiedCount === 1;
}


export async function getUploadAnalysis(recordId: ObjectId, userId: string) {
  return (await jobs()).findOne({ _id: recordId, userId });
}

export async function retryUploadAnalysis(recordId: ObjectId, userId: string) {
  const now = new Date();
  const result = await (await jobs()).updateOne(
    { _id: recordId, userId, status: "failed" },
    { $set: { status: "queued", attempts: 0, availableAt: now, updatedAt: now } },
  );
  return result.modifiedCount === 1;
}

export async function listOpenUploadAnalyses(userId: string) {
  return (await jobs()).find({ userId, status: { $ne: "completed" } })
    .sort({ updatedAt: -1 }).limit(20).toArray();
}
