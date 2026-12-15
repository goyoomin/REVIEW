const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let record, conflict;
const id = '0123456789abcdef01234567';
const original = Module._load;
function matches(query) {
  if (query.userId !== record.userId) return false;
  if (query.analysisRevision !== undefined && query.analysisRevision !== record.analysisRevision) return false;
  if (query.$or && !query.$or.some(item => item.analysisRevision === record.analysisRevision || (item.analysisRevision?.$exists === false && record.analysisRevision === undefined))) return false;
  return true;
}
Module._load = function(name, ...args) {
  if (name === '@/models/Transcript') return {
    findOne: query => ({ lean: async () => query.userId === record.userId ? structuredClone(record) : null }),
    findOneAndUpdate: async (query, update) => {
      if (conflict) { conflict = false; record.analysisRevision++; record.analysis.nonverbal = { overallScore: 88 }; return null; }
      if (!matches(query)) return null;
      for (const [key, value] of Object.entries(update.$set)) {
        const parts = key.split('.'); let target = record;
        for (const part of parts.slice(0, -1)) target = target[part] ??= {};
        target[parts.at(-1)] = structuredClone(value);
      }
      record.analysisRevision = (record.analysisRevision || 0) + update.$inc.analysisRevision;
      return structuredClone(record);
    },
  };
  if (name === '@/lib/mongodb') return async () => {};
  if (name === '@/lib/api/record-access') return { requireRecordOwner: async () => ({ ok: true, owner: {} }), isValidObjectId: value => value === id, badRequestResponse: error => Response.json({ error }, { status: 400 }) };
  if (name === '@/lib/record-ownership') return { getRecordOwnerFilter: () => ({ userId: 'owner' }) };
  return original.call(this, name, ...args);
};
const { updateInterviewInput } = require('../lib/update-interview-input.ts');
const { POST } = require('../app/api/transcript/update/route.ts');
Module._load = original;
test.beforeEach(() => {
  conflict = false;
  record = { _id: id, userId: 'owner', normalizedTranscript: 'old answer', rawTranscript: 'unaltered original', analysisRevision: 3,
    analysisStatus: 'COMPLETED', feedbackStartedAt: new Date(), feedback: { summary: 'old evaluation' }, resultAnalysis: { overallScore: 90 },
    analysis: { speakingSpeed: { speechDurationSeconds: 30, durationSource: 'segments' }, fillerWord: { count: 9 }, nonverbal: { overallScore: 71 } },
    qaPairs: [{ questionIndex: 0, questionText: '질문', answerText: 'old answer', followUps: [{ answerText: 'old followup' }] }],
  };
});
test('editing invalidates feedback and scores, recalculates measured speech, preserves raw media analysis', async () => {
  const response = await POST(new Request('http://fixture/update', { method: 'POST', body: JSON.stringify({ recordId: id, editedText: '새로운 답변을 명확하게 전달했습니다.' }) }));
  assert.equal(response.status, 200);
  assert.equal(record.analysisStatus, 'PENDING'); assert.equal(record.feedback, null); assert.equal(record.resultAnalysis, null);
  assert.equal(record.feedbackStartedAt, null); assert.equal(record.analysisRevision, 4);
  assert.equal(record.rawTranscript, 'unaltered original');
  assert.equal(record.analysis.speakingSpeed.speechDurationSeconds, 30);
  assert.notEqual(record.analysis.speakingSpeed.spm, record.analysis.speakingSpeed.wpm);
  assert.equal(record.analysis.fillerWord.count, 0);
  assert.equal(record.analysis.nonverbal.overallScore, 71);
  assert.equal(record.qaPairs[0].answerText, record.normalizedTranscript);
  assert.deepEqual(record.qaPairs[0].followUps, []);
  assert.deepEqual((await response.json()).data.analysis, record.analysis);
});
test('a concurrent nonverbal write survives an edit retry; another owner cannot change anything', async () => {
  conflict = true;
  assert.equal((await updateInterviewInput(id, { userId: 'owner' }, { normalizedTranscript: 'corrected answer' })).status, 'saved');
  assert.equal(record.analysisRevision, 5); assert.equal(record.analysis.nonverbal.overallScore, 88);
  const before = JSON.stringify(record);
  assert.equal((await updateInterviewInput(id, { userId: 'other' }, { normalizedTranscript: 'forbidden' })).status, 'missing');
  assert.equal(JSON.stringify(record), before);
});
test('multi-question aggregate edits cannot reuse old per-answer associations', async () => {
  record.qaPairs.push({ questionIndex: 1, questionText: '두 번째 질문', answerText: 'old second answer' });
  await updateInterviewInput(id, { userId: 'owner' }, { normalizedTranscript: 'new combined answer' });
  assert.ok(record.qaPairs.every(pair => pair.answerText === '' && pair.associationStatus === 'insufficient_timing'));
});
test('malformed edit input returns 400 without changing a completed record', async () => {
  const before = JSON.stringify(record);
  for (const body of ['null', '{bad-json', JSON.stringify({ recordId: id, editedText: 3 })]) assert.equal((await POST(new Request('http://fixture/update', { method: 'POST', body }))).status, 400);
  assert.equal(JSON.stringify(record), before);
});
