const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { ObjectId } = require("mongodb");
require("./helpers/ts-support")();

const writes = [];
const collection = {
  updateOne: async (filter, update) => {
    writes.push({ filter, update });
    return { modifiedCount: 1 };
  },
};
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === "server-only") return {};
  if (name === "@/lib/mongodb") return async () => ({ connection: { db: { collection: () => collection } } });
  return originalLoad.call(this, name, ...args);
};
const { advanceUploadAnalysis, resumeReviewedUploadAnalysis, retryUploadAnalysis } = require("../lib/upload-analysis-queue.ts");
Module._load = originalLoad;

test("upload pauses at review and finishes through the correct post-review stages", async () => {
  const job = { _id: new ObjectId(), userId: "owner", stage: "transcription", leaseToken: "lease", attempts: 1 };
  const now = new Date();
  await advanceUploadAnalysis(job, "success", now);
  assert.equal(writes.at(-1).update.$set.stage, "matching");
  const groups = [{ text: "저는 개발자입니다.", questionIndex: 0 }];
  await advanceUploadAnalysis({ ...job, stage: "matching" }, "success", now, groups);
  assert.equal(writes.at(-1).update.$set.status, "needs_review");
  assert.deepEqual(writes.at(-1).update.$set.groups, groups);
  assert.equal(writes.at(-1).filter.leaseToken, "lease");
  assert.deepEqual(writes.at(-1).filter.leaseUntil, { $gt: now });
  await resumeReviewedUploadAnalysis(job._id, job.userId, true);
  assert.equal(writes.at(-1).filter.userId, "owner");
  assert.equal(writes.at(-1).update.$set.stage, "nonverbal");
  await advanceUploadAnalysis({ ...job, stage: "nonverbal" }, "success", now);
  assert.equal(writes.at(-1).update.$set.stage, "feedback");
  await advanceUploadAnalysis({ ...job, stage: "feedback" }, "success", now);
  assert.equal(writes.at(-1).update.$set.status, "completed");
  await resumeReviewedUploadAnalysis(job._id, job.userId, false);
  assert.equal(writes.at(-1).update.$set.stage, "feedback");
});

test("retry keeps the existing stage and resets exhausted attempts for the owner only", async () => {
  const recordId = new ObjectId();
  await retryUploadAnalysis(recordId, "owner");
  assert.deepEqual(writes.at(-1).filter, { _id: recordId, userId: "owner", status: "failed" });
  assert.equal(writes.at(-1).update.$set.status, "queued");
  assert.equal(writes.at(-1).update.$set.attempts, 0);
  assert.equal(Object.hasOwn(writes.at(-1).update.$set, "stage"), false);
});
