import { createHash, randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { ObjectId } from "mongodb";
import connectDB from "@/lib/mongodb";
import Transcript from "@/models/Transcript";
import User from "@/models/User";
import NonverbalAnalysis from "@/lib/models/NonverbalAnalysis";
import { deleteOriginalMediaFromBlob } from "@/lib/blob-media";
import { deleteResumeFromS3 } from "@/lib/aws/s3";
import { deleteResumeBlob } from "@/lib/resume-storage";

export type DeletionPayload =
  | { kind: "records"; ownerId: string; recordUserIds: string[]; recordIds: string[]; blobLocators: string[] }
  | { kind: "resume"; ownerId: string; resumeId: string; storage: "s3" | "blob" | "mongodb"; locator: string };
type Task = {
  _id: string; payload: DeletionPayload; attempts: number; nextAttemptAt: Date;
  leaseUntil: Date; leaseToken: string; completedAt?: Date; expiresAt?: Date; lastError?: string;
};
const collection = () => mongoose.connection.collection<Task>("deletion_outbox");

/** Persist the exact server-authorized targets BEFORE removing any metadata. */
export async function enqueueDeletion(payload: DeletionPayload) {
  await connectDB();
  const id = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  await collection().updateOne({ _id: id }, { $setOnInsert: {
    payload, attempts: 0, nextAttemptAt: new Date(), leaseUntil: new Date(0), leaseToken: "",
  } }, { upsert: true });
  return id;
}

export async function performDeletion(payload: DeletionPayload) {
  if (payload.kind === "records") {
    await Transcript.deleteMany({ _id: { $in: payload.recordIds }, userId: { $in: payload.recordUserIds } });
    await NonverbalAnalysis.deleteMany({ recordId: { $in: payload.recordIds }, $or: [{ userId: payload.ownerId }, { userId: "" }, { userId: { $exists: false } }] });
    for (const locator of payload.blobLocators) {
      if (!await deleteOriginalMediaFromBlob(locator)) throw new Error("MEDIA_DELETE_UNAVAILABLE");
    }
  } else {
    const ownerId = new ObjectId(payload.ownerId), resumeId = new ObjectId(payload.resumeId);
    // Both current and legacy metadata removal are idempotent, including after partial failures.
    await User.updateOne({ _id: ownerId }, { $pull: { resumes: { _id: resumeId } } });
    await User.updateOne({ _id: ownerId, "resume._id": resumeId }, { $unset: { resume: "" } });
    if (payload.storage === "s3") await deleteResumeFromS3(payload.locator);
    if (payload.storage === "blob" && !await deleteResumeBlob(payload.locator)) throw new Error("RESUME_DELETE_UNAVAILABLE");
  }
}

export async function processDeletionTask(id: string) {
  await connectDB();
  const now = new Date(), token = randomUUID();
  const task = await collection().findOneAndUpdate(
    { _id: id, completedAt: { $exists: false }, nextAttemptAt: { $lte: now }, leaseUntil: { $lte: now } },
    { $set: { leaseToken: token, leaseUntil: new Date(Date.now() + 5 * 60000) }, $inc: { attempts: 1 } },
    { returnDocument: "after" },
  );
  if (!task) return Boolean((await collection().findOne({ _id: id }))?.completedAt);
  try {
    await performDeletion(task.payload);
    const result = await collection().updateOne({ _id: id, leaseToken: token }, { $set: {
      completedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86400000), leaseUntil: new Date(0), lastError: "",
    } });
    return result.matchedCount === 1;
  } catch (error) {
    await collection().updateOne({ _id: id, leaseToken: token }, { $set: {
      nextAttemptAt: new Date(Date.now() + Math.min(3600000, 1000 * 2 ** Math.min(task.attempts, 12))),
      leaseUntil: new Date(0), lastError: error instanceof Error ? error.name : "DeletionError",
    } });
    console.error("[deletion-outbox] Scheduled retry", { taskId: id, attempt: task.attempts });
    return false;
  }
}

export async function retryPendingDeletions(limit = 100) {
  await connectDB();
  await collection().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await collection().createIndex({ nextAttemptAt: 1, leaseUntil: 1 });
  const tasks = await collection().find({ completedAt: { $exists: false }, nextAttemptAt: { $lte: new Date() }, leaseUntil: { $lte: new Date() } })
    .sort({ nextAttemptAt: 1 }).limit(Math.max(1, Math.min(100, limit))).toArray();
  let completed = 0;
  for (const task of tasks) if (await processDeletionTask(task._id)) completed++;
  return { attempted: tasks.length, completed, pending: tasks.length - completed };
}
