const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/ts-support')();
const modelPath = require.resolve('../models/Transcript.ts');
const Transcript = require(modelPath).default;
const { recommendationSnapshotConditions } = require('../lib/recommendation-snapshot.ts');
let stored;
const clone = value => JSON.parse(JSON.stringify(value));
Transcript.collection.insertOne = async value => { stored = clone(value); return { acknowledged: true, insertedId: value._id }; };
Transcript.collection.findOneAndUpdate = async (_query, update) => {
  for (const [path, value] of Object.entries(update.$set || {})) {
    const parts = path.split('.'); let target = stored;
    for (const key of parts.slice(0, -1)) target = target[key] ??= {};
    target[parts.at(-1)] = clone(value);
  }
  return clone(stored);
};

test('actual Mongoose strict update casting persists recommendation leases/results without changing analysis or timestamps', async () => {
  await Transcript.create({ userId: 'fixture-owner', fileName: 'fixture.wav', analysisRevision: 4, feedback: { summary: '보존할 피드백' }, resultAnalysis: { overallScore: 70 } });
  const before = clone(stored), slot = 'a'.repeat(64), path = `answerRecommendations.${slot}`;
  await Transcript.findOneAndUpdate({ _id: stored._id, analysisRevision: 4 }, { $set: { [path]: { status: 'PROCESSING', sourceHash: 'b'.repeat(64), token: 'lease' } } }, { new: true, lean: true, timestamps: false });
  assert.equal(stored.answerRecommendations[slot].token, 'lease');
  const result = { recommendedAnswer: '실제로 답한 경험입니다.', improvements: [{ title: '정리', reason: '흐름을 정리했습니다.', beforeQuote: '제가 실제로 답한 경험입니다.', afterQuote: '실제로 답한 경험입니다.' }], missingDetails: [] };
  await Transcript.findOneAndUpdate({ _id: stored._id, [`${path}.token`]: 'lease' }, { $set: { [path]: { status: 'COMPLETED', result } } }, { new: true, lean: true, timestamps: false });
  assert.deepEqual(stored.answerRecommendations[slot].result, result);
  const after = clone(stored); delete after.answerRecommendations; delete before.answerRecommendations;
  assert.deepEqual(after, before); assert.equal(Transcript.db.readyState, 0);
});

test('hot cached pre-feature model gains only the new Mixed field and keeps model identity', () => {
  const previousPath = Transcript.schema.path('analysisRevision');
  Transcript.schema.remove('answerRecommendations');
  delete require.cache[modelPath];
  const refreshed = require(modelPath).default;
  assert.equal(refreshed, Transcript); assert.equal(refreshed.schema.path('answerRecommendations').instance, 'Mixed');
  assert.equal(refreshed.schema.path('analysisRevision'), previousPath);
});

test('actual Mongoose CAS preserves incomplete legacy QA snapshots without injecting defaults or IDs', async () => {
  const legacy = { qaPairs: [{ questionIndex: 0, questionText: '이전 질문', answerText: '실제 이전 답변입니다.' }] };
  let query;
  const transport = Transcript.collection.findOneAndUpdate;
  Transcript.collection.findOneAndUpdate = async filter => { query = filter; return null; };
  try {
    await Transcript.findOneAndUpdate({ $and: recommendationSnapshotConditions(legacy) }, { $set: { [`answerRecommendations.${'a'.repeat(64)}`]: { status: 'PROCESSING' } } }, { timestamps: false });
    const expression = query.$and.find(item => item.$expr?.$eq[0].$ifNull[0] === '$qaPairs');
    assert.deepEqual(expression.$expr.$eq[1].$literal, legacy.qaPairs);
    assert(!JSON.stringify(expression).includes('associationStatus'));
    assert(!JSON.stringify(expression).includes('"_id"'));
  } finally { Transcript.collection.findOneAndUpdate = transport; }
});
