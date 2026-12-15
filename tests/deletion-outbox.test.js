const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let tasks, events, failBlob, failEnqueue, blockBlob;
const matches = (value, query) => Object.entries(query).every(([key, expected]) => {
  if (expected && typeof expected === 'object') {
    if ('$exists' in expected) return (value[key] !== undefined) === expected.$exists;
    if ('$lte' in expected) return value[key] <= expected.$lte;
  }
  return value[key] === expected;
});
const collection = {
  updateOne: async (query, update, options) => {
    if (failEnqueue && options?.upsert) throw new Error('outbox unavailable');
    let task = tasks.get(query._id);
    if (!task && options?.upsert) { task = { _id: query._id, ...structuredClone(update.$setOnInsert) }; tasks.set(query._id, task); }
    if (!task || !matches(task, query)) return { matchedCount: 0 };
    Object.assign(task, structuredClone(update.$set || {}));
    return { matchedCount: 1 };
  },
  findOne: async query => tasks.get(query._id),
  findOneAndUpdate: async (query, update) => {
    const task = tasks.get(query._id); if (!task || !matches(task, query)) return null;
    Object.assign(task, structuredClone(update.$set)); task.attempts += update.$inc.attempts;
    return structuredClone(task);
  },
};
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === 'mongoose') return { connection: { collection: () => collection } };
  if (name === '@/lib/mongodb') return async () => {};
  if (name === '@/models/Transcript') return { deleteMany: async filter => events.push(['transcripts', filter]) };
  if (name === '@/lib/models/NonverbalAnalysis') return { deleteMany: async filter => events.push(['nonverbal', filter]) };
  if (name === '@/models/User') return { updateOne: async (filter, update) => events.push(['resume', filter, update]) };
  if (name === '@/lib/blob-media') return { deleteOriginalMediaFromBlob: async locator => { events.push(['blob', locator]); if (blockBlob) await blockBlob; return !failBlob; } };
  if (name === '@/lib/aws/s3') return { deleteResumeFromS3: async key => events.push(['s3', key]) };
  if (name === '@/lib/resume-storage') return { deleteResumeBlob: async key => events.push(['resumeBlob', key]) };
  return original.call(this, name, ...args);
};
const { enqueueDeletion, processDeletionTask } = require('../lib/deletion-outbox.ts');
Module._load = original;
const payload = { kind: 'records', ownerId: 'owner', recordUserIds: ['owner', 'fixture@example.com'], recordIds: ['fixture-record'], blobLocators: ['original-media/fixture.webm'] };
test.beforeEach(() => { tasks = new Map(); events = []; failBlob = failEnqueue = false; blockBlob = null; });
test('a storage failure retains authorized targets and retries idempotently after metadata removal', async () => {
  const id = await enqueueDeletion(payload); failBlob = true;
  assert.equal(await processDeletionTask(id), false);
  const task = tasks.get(id); assert.equal(task.completedAt, undefined); assert.deepEqual(task.payload, payload);
  assert.deepEqual(events[0][1].userId.$in, payload.recordUserIds);
  assert.deepEqual(events[0][1]._id.$in, payload.recordIds);
  failBlob = false; task.nextAttemptAt = new Date(0);
  assert.equal(await processDeletionTask(id), true); assert.ok(task.completedAt); assert.equal(task.attempts, 2);
  const count = events.length;
  assert.equal(await enqueueDeletion(payload), id); assert.equal(await processDeletionTask(id), true); assert.equal(events.length, count);
});
test('an outbox outage cannot remove metadata or files', async () => {
  failEnqueue = true;
  await assert.rejects(enqueueDeletion(payload), /outbox unavailable/);
  assert.deepEqual(events, []);
});
test('two workers cannot claim the same unfinished deletion lease', async () => {
  const id = await enqueueDeletion(payload); let release; blockBlob = new Promise(resolve => { release = resolve; });
  const first = processDeletionTask(id); await new Promise(resolve => setImmediate(resolve));
  assert.equal(await processDeletionTask(id), false);
  assert.equal(events.filter(event => event[0] === 'blob').length, 1);
  release(); assert.equal(await first, true);
});
test('resume cleanup removes current and legacy metadata before deleting its private object', async () => {
  const id = await enqueueDeletion({ kind: 'resume', ownerId: '0123456789abcdef01234567', resumeId: '1123456789abcdef01234567', storage: 's3', locator: 'resumes/fixture.pdf' });
  assert.equal(await processDeletionTask(id), true);
  assert.deepEqual(events.map(event => event[0]), ['resume', 'resume', 's3']);
});
