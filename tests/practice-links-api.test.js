const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let owner, queries;
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/mongodb') return async () => {};
  if (name === '@/lib/record-ownership') return { getCurrentRecordOwner: async () => owner, getRecordOwnerFilter: () => ({ userId: { $in: ['owner'] } }) };
  if (name === '@/models/Transcript') return { find: filter => {
    const call = { filter }; queries.push(call);
    const query = { sort: () => query, limit: value => { call.limit = value; return query; }, select: value => { call.projection = value; return query; }, lean: async () => [{
      _id: '0123456789abcdef01234567', createdAt: '2025-01-01', analysisStatus: 'COMPLETED',
      analysis: { speakingSpeed: { spm: 180 }, fillerWord: { status: 'text_only' } },
      resultAnalysis: { competencyScores: { structure: 70, specificity: 80 } },
    }] };
    return query;
  } };
  return original.call(this, name, ...args);
};
const { GET } = require('../app/api/practice/links/route.ts');
Module._load = original;
test.beforeEach(() => { owner = { userId: 'owner' }; queries = []; });
test('practice links query eligible history per concern with strict ownership and a bounded projection', async () => {
  const response = await GET(); const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.links.structure, '/interview-results/0123456789abcdef01234567?tab=summary#overview-competencies');
  assert.equal(body.links.speed, '/interview-results/0123456789abcdef01234567?tab=speech');
  assert.equal(queries.length, 5);
  assert.ok(queries.every(query => query.limit === 1 && query.filter.$and[0].userId.$in[0] === 'owner'));
  assert.ok(queries.every(query => !query.projection.includes('transcriptText')));
  assert.ok(JSON.stringify(body).length < 1000);
});
test('practice links never query history for a signed-out session', async () => {
  owner = null;
  assert.equal((await GET()).status, 401); assert.equal(queries.length, 0);
});
