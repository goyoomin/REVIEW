const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let owner, selected, bounded, aggregates, queries, extraDocs;
const docs = Array.from({ length: 2000 }, (_, index) => ({
  _id: String(index + 1).padStart(24, '0'), createdAt: new Date(), fileName: 'fixture.webm', analysisStatus: 'COMPLETED',
  normalizedTranscript: 'private full transcript', fileUrl: 'private storage URL',
  profileSnapshot: { job: 'backend', major: 'private profile detail' },
  analysis: { speakingSpeed: { speechDurationSeconds: 60, spm: 280 }, fillerWord: { count: 3, status: 'analyzed', matches: ['private segment'] } },
  resultAnalysis: { overallScore: index % 101, improvements: ['결론부터 전달하기'], questionResults: ['private question answer'] },
}));
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === 'openai') return class OpenAI {};
  if (name === '@/lib/mongodb') return async () => {};
  if (name === '@/lib/record-ownership') return { getCurrentRecordOwner: async () => owner, getRecordOwnerFilter: () => ({ userId: { $in: ['owner'] } }) };
  if (name === '@/models/Transcript') return {
    find: filter => { queries.push(filter); let limit = Infinity; const query = { sort: () => query, select: value => { selected = value; return query; }, limit: value => { bounded = limit = value; return query; }, lean: async () => [...extraDocs, ...docs].slice(0, limit) }; return query; },
    aggregate: async pipeline => { aggregates.push(pipeline); return aggregates.length === 1 ? [{ totalCount: 2000, totalSeconds: 120000, weeklySeconds: 600 }] : [90, 80, 70, 60, 50, 40].map(overallScore => ({ resultAnalysis: { overallScore }, analysisStatus: 'COMPLETED' })); },
  };
  return original.call(this, name, ...args);
};
const { GET } = require('../app/api/records/route.ts');
const { GET: stats } = require('../app/api/dashboard/stats/route.ts');
const { dashboardScoredRecordFilter } = require('../lib/dashboard-record.ts');
Module._load = original;
test.beforeEach(() => { owner = { userId: 'owner' }; selected = ''; bounded = 0; aggregates = []; queries = []; extraDocs = []; });
test('large dashboards return at most 100 summaries without transcripts or private storage fields', async () => {
  const response = await GET(new Request('http://fixture/api/records?scope=dashboard'));
  const body = await response.json();
  assert.equal(body.length, 100); assert.equal(bounded, 100);
  assert.ok(!selected.includes('normalizedTranscript'));
  assert.ok(!JSON.stringify(body).includes('private'));
  assert.ok(JSON.stringify(body).length < 120000);
  assert.equal(body[0].dashboardAnalysis.overallScore, 0);
  assert.deepEqual(queries[0], { userId: { $in: ['owner'] }, ...dashboardScoredRecordFilter() });
});

test('unscored, pending and failed records are absent from dashboard responses, with measured zero preserved', async () => {
  extraDocs = [
    { _id: 'missing', analysisStatus: 'COMPLETED', resultAnalysis: { overallScore: null } },
    { _id: 'pending', analysisStatus: 'PENDING', resultAnalysis: { overallScore: 80 } },
    { _id: 'failed', analysisStatus: 'FAILED', resultAnalysis: { overallScore: 80 } },
    { _id: 'legacy-zero', feedback: { scoreBreakdown: { overallScore: 0 } } },
    { _id: 'partial', analysisStatus: 'PARTIAL', resultAnalysis: { overallScore: 55 } },
  ];
  const body = await (await GET(new Request('http://fixture/api/records?scope=dashboard'))).json();
  assert(!body.some(item => ['missing', 'pending', 'failed', 'legacy-zero'].includes(item._id)));
  assert.equal(body[0]._id, 'partial');
  assert.equal(body[1].dashboardAnalysis.overallScore, 0);
});
test('all-time totals remain server aggregated and independently owner-scoped beyond the chart limit', async () => {
  const response = await stats(); const body = await response.json();
  assert.equal(body.totalCount, 2000); assert.equal(body.totalSeconds, 120000); assert.equal(body.weeklySeconds, 600); assert.equal(body.scoreDelta, 30);
  assert.ok(aggregates.every(pipeline => pipeline[0].$match.userId.$in.includes('owner')));
  assert.ok(aggregates.every(pipeline => {
    assert.deepEqual(pipeline[0].$match, { userId: { $in: ['owner'] }, ...dashboardScoredRecordFilter() });
    return true;
  }));
  assert.equal(aggregates[1].find(stage => stage.$limit).$limit, 6);
});
test('signed-out requests cannot query either dashboard data source', async () => {
  owner = null;
  assert.equal((await GET(new Request('http://fixture/api/records?scope=dashboard'))).status, 401);
  assert.equal((await stats()).status, 401); assert.equal(aggregates.length, 0);
});
