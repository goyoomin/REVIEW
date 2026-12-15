const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
const { NextRequest } = require('next/server');
const id = '2123456789abcdef01234567';
let owner, record, queries, tasks;
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === 'openai') return class OpenAI {};
  if (name === '@/lib/mongodb') return async () => {};
  if (name === '@/lib/record-ownership') return {
    getCurrentRecordOwner: async () => owner,
    getRecordOwnerFilter: () => ({ userId: { $in: ['owner'] } }),
  };
  if (name === '@/models/Transcript') return {
    findOne: filter => { queries.push(filter); return { lean: async () => record }; },
    find: filter => { queries.push(filter); return { select() { return this; }, lean: async () => [record, { _id: '3123456789abcdef01234567' }] }; },
  };
  if (name === '@/lib/deletion-outbox') return {
    enqueueDeletion: async payload => { tasks.push(payload); return 'task'; },
    processDeletionTask: async () => true,
  };
  return original.call(this, name, ...args);
};
const { DELETE } = require('../app/api/records/[id]/route.ts');
Module._load = original;
const remove = batch => DELETE(new NextRequest(`http://fixture/api/records/${id}${batch ? `?batchId=${batch}` : ''}`), { params: Promise.resolve({ id }) });
test.beforeEach(() => {
  owner = { userId: 'owner', recordUserIds: ['owner'] };
  record = { _id: id, userId: 'owner' };
  queries = []; tasks = [];
});

test('unbatched archive rows accept their record ID as display group without expanding deletion', async () => {
  for (const batchId of [undefined, '', '   ']) {
    record.batchId = batchId;
    assert.equal((await remove(id)).status, 200);
  }
  assert.equal(queries.length, 3, 'unbatched deletion never queries a batch');
  assert(tasks.every(task => task.recordIds.length === 1 && task.recordIds[0] === id));
  assert(queries.every(query => query.userId.$in.includes('owner')));
});

test('genuine batches still delete their owned members together', async () => {
  record.batchId = 'batch-one';
  assert.equal((await remove('batch-one')).status, 200);
  assert.equal(tasks[0].recordIds.length, 2);
  assert.deepEqual(queries[1], { batchId: 'batch-one', userId: { $in: ['owner'] } });
});

test('a mismatched batch never enqueues deletion or expands the target', async () => {
  for (const batchId of [undefined, 'batch-one']) {
    record.batchId = batchId;
    assert.equal((await remove('another-batch')).status, 400);
  }
  record.batchId = 'batch-one';
  assert.equal((await remove(id)).status, 400, 'display ID is accepted only for genuinely unbatched records');
  assert.equal(tasks.length, 0);
  assert.equal(queries.length, 3);
});

test('signed-out and missing records cannot enqueue a deletion', async () => {
  owner = null;
  assert.equal((await remove(id)).status, 401);
  owner = { userId: 'owner', recordUserIds: ['owner'] }; record = null;
  assert.equal((await remove(id)).status, 404);
  assert.equal(tasks.length, 0);
});
