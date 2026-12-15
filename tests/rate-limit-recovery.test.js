const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let indexes = 0;
const buckets = new Map();
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/mongodb') return async () => {};
  if (name === 'mongoose') return { connection: { collection: () => ({
    createIndex: async () => { if (++indexes === 1) throw new Error('transient fixture outage'); },
    findOneAndUpdate: async ({ _id }) => { const count = (buckets.get(_id) || 0) + 1; buckets.set(_id, count); return { count }; },
  }) } };
  return original.call(this, name, ...args);
};
const { checkApiRateLimit } = require('../lib/api/rate-limit.ts');
Module._load = original;
test('transient index failure is retried and concurrent requests still obey the limit', async () => {
  const input = { scope: 'stt', identifier: 'isolated-fixture', limit: 5, windowSeconds: 3600 };
  await assert.rejects(checkApiRateLimit(input), /transient fixture/);
  const results = await Promise.all(Array.from({ length: 20 }, () => checkApiRateLimit(input)));
  assert.equal(indexes, 2);
  assert.equal(results.filter(result => result.ok).length, 5);
  assert.equal(results.filter(result => !result.ok).length, 15);
});
