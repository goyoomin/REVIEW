const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
require('./helpers/ts-support')();
const Transcript = require('../models/Transcript.ts').default;
const { initialProvenance } = require('../lib/analysis/provenance.ts');
const { ANALYSIS_VERSIONS } = require('../lib/analysis/versions.ts');

// Run actual Mongoose validation, timestamps and strict update casting.
// Replace only its collection transport: no connection or MongoDB server is used.
let stored, writes;
const clone = value => JSON.parse(JSON.stringify(value));
const get = (value, path) => path.split('.').reduce((target, key) => target?.[key], value);
const equal = (a, b) => a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : String(a) === String(b);
function matches(filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(matches);
    const actual = get(stored, key);
    if (expected && typeof expected === 'object' && '$exists' in expected) return (actual !== undefined) === expected.$exists;
    return equal(actual, expected);
  });
}
Transcript.collection.insertOne = async doc => {
  stored = clone(doc); writes.push({ operation: 'insert', document: clone(doc) });
  return { acknowledged: true, insertedId: doc._id };
};
Transcript.collection.findOneAndUpdate = async (filter, update) => {
  writes.push({ operation: 'update', filter, update: clone(update) });
  if (!matches(filter)) return null;
  for (const [path, value] of Object.entries(update.$set || {})) {
    const parts = path.split('.'); let target = stored;
    for (const key of parts.slice(0, -1)) target = target[key] ??= {};
    target[parts.at(-1)] = clone(value);
  }
  for (const [path, value] of Object.entries(update.$inc || {})) stored[path] = (stored[path] || 0) + value;
  return clone(stored);
};
test.beforeEach(() => { stored = null; writes = []; });
const fingerprint = { status: 'VERIFIED', verification: 'server_bytes', sha256: 'a'.repeat(64), byteSize: 123, mimeType: 'video/mp4' };
async function create(extra = {}) {
  await Transcript.create({ userId: 'isolated-owner', fileName: 'isolated.mp4', inputFingerprint: fingerprint,
    analysisProvenance: initialProvenance('PENDING'), resultAnalysis: { overallScore: 72.6 },
    profileSnapshot: { job: 'backend', concerns: ['structure'] }, ...extra });
}
const update = (filter, changes) => Transcript.findOneAndUpdate({ _id: stored._id, userId: 'isolated-owner', ...filter }, changes, { returnDocument: 'after', lean: true });

test('fresh actual schema inserts fingerprint and provenance in the same original record write', async () => {
  await create();
  assert.equal(Transcript.db.readyState, 0);
  assert.equal(Transcript.schema.options.strict, true);
  for (const field of ['inputFingerprint', 'analysisProvenance']) assert.equal(Transcript.schema.path(field).instance, 'Mixed');
  assert.deepEqual(stored.inputFingerprint, fingerprint);
  assert.equal(stored.analysisProvenance.stt.status, 'PENDING');
  assert.equal(writes.length, 1);
});

test('STT completion and feedback lease preserve other stages, hash, scores and profile snapshot', async () => {
  await create(); const before = clone(stored);
  await update({}, { $set: { 'analysisProvenance.stt': { status: 'COMPLETED', requestedModel: 'isolated-stt' },
    'analysisProvenance.voice': { status: 'COMPLETED' }, 'analysisProvenance.association': { status: 'COMPLETED' } } });
  const lease = new Date('2026-10-28T00:00:00Z');
  await update({}, { $set: { feedbackStartedAt: lease } });
  const trace = { status: 'COMPLETED', versions: { prompt: ANALYSIS_VERSIONS.feedbackPrompt }, narrative: { schemaVersion: 1, mode: 'MIXED' } };
  assert(await update({ feedbackStartedAt: lease }, { $set: { 'analysisProvenance.feedback': trace, feedback: { summary: 'Isolated narrative only.' }, feedbackStartedAt: null }, $inc: { analysisRevision: 1 } }));
  assert.deepEqual(stored.analysisProvenance.feedback, trace);
  assert.equal(stored.analysisProvenance.stt.requestedModel, 'isolated-stt');
  assert.equal(stored.analysisProvenance.nonverbal.status, 'PENDING');
  assert.deepEqual(stored.inputFingerprint, before.inputFingerprint);
  assert.deepEqual(stored.profileSnapshot, before.profileSnapshot);
  assert.deepEqual(stored.resultAnalysis, before.resultAnalysis);
  const saved = clone(stored);
  assert.equal(await update({ feedbackStartedAt: lease }, { $set: { 'analysisProvenance.feedback': { status: 'FAILED' } } }), null);
  assert.deepEqual(stored, saved);
});

test('attempt and revision filters survive real Mongoose casting and fence metadata with the source write', async () => {
  await create({ nonverbalAttemptId: 'attempt-B', nonverbalStatus: 'PROCESSING', analysisRevision: 7 });
  const before = clone(stored);
  const change = { $set: { 'analysisProvenance.nonverbal': { status: 'COMPLETED', attemptId: 'attempt-B' },
    'analysisProvenance.content': { rulesVersion: ANALYSIS_VERSIONS.contentScoring },
    'analysisProvenance.aggregation': { policyVersion: ANALYSIS_VERSIONS.scorePolicy }, nonverbalStatus: 'COMPLETED' }, $inc: { analysisRevision: 1 } };
  assert.equal(await update({ nonverbalAttemptId: 'attempt-A', analysisRevision: 7 }, change), null);
  assert.equal(await update({ nonverbalAttemptId: 'attempt-B', analysisRevision: 6 }, change), null);
  assert.deepEqual(stored, before);
  assert(await update({ nonverbalAttemptId: 'attempt-B', nonverbalStatus: 'PROCESSING', analysisRevision: 7 }, change));
  assert.equal(stored.analysisRevision, 8);
  assert.equal(stored.analysisProvenance.nonverbal.attemptId, 'attempt-B');
  assert.deepEqual(stored.analysisProvenance.stt, before.analysisProvenance.stt);
  assert.deepEqual(stored.analysisProvenance.feedback, before.analysisProvenance.feedback);
  assert.deepEqual(stored.inputFingerprint, before.inputFingerprint);
  assert.deepEqual(stored.profileSnapshot, before.profileSnapshot);
});

test('legacy document hydration does not invent tracing data or rewrite saved scores', () => {
  const doc = Transcript.hydrate({ _id: '2123456789abcdef01234567', userId: 'isolated-owner', fileName: 'legacy.wav', resultAnalysis: { overallScore: 0 } }).toObject();
  assert.equal(doc.inputFingerprint, undefined);
  assert.equal(doc.analysisProvenance, undefined);
  assert.equal(doc.resultAnalysis.overallScore, 0);
});

function isolatedProcess(stale) {
  const script = `
    require('./tests/helpers/ts-support')();
    const mongoose = require('mongoose');
    if (${stale}) mongoose.model('Transcript', new mongoose.Schema({ userId: String, fileName: String, feedback: mongoose.Schema.Types.Mixed }, { timestamps: true, collection: 'transcripts' }));
    const name = require.resolve('./models/Transcript.ts');
    const T = require(name).default;
    delete require.cache[name];
    const reloaded = require(name).default;
    let saved, cast;
    T.collection.insertOne = async doc => { saved = doc; return { acknowledged: true, insertedId: doc._id }; };
    T.collection.findOneAndUpdate = async (_filter, update) => { cast = update; return saved; };
    (async () => {
      await T.create({ userId: 'isolated-owner', fileName: 'isolated.mp4', inputFingerprint: { sha256: 'a'.repeat(64) }, analysisProvenance: { stt: { status: 'PENDING' } } });
      await T.findOneAndUpdate({ _id: saved._id }, { $set: { feedback: { summary: 'Isolated narrative.' }, 'analysisProvenance.feedback': { status: 'COMPLETED' } } }, { returnDocument: 'after', lean: true });
      console.log(JSON.stringify({ connected: mongoose.connection.readyState !== 0, reused: T === reloaded, fingerprint: Boolean(saved.inputFingerprint), provenance: Boolean(saved.analysisProvenance), castFeedback: Boolean(cast.$set.feedback), castProvenance: Boolean(cast.$set['analysisProvenance.feedback']) }));
    })().catch(() => process.exit(1));
  `;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: process.cwd(), encoding: 'utf8', timeout: 15000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim());
}

test('stale schema cache reproduces silent metadata removal while saving feedback and reusing the model', () => {
  assert.deepEqual(isolatedProcess(true), { connected: false, reused: true, fingerprint: false, provenance: false, castFeedback: true, castProvenance: false });
});

test('two independently started fresh processes both preserve metadata and normal model reuse', () => {
  for (let i = 0; i < 2; i++) assert.deepEqual(isolatedProcess(false), { connected: false, reused: true, fingerprint: true, provenance: true, castFeedback: true, castProvenance: true });
});
