const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { randomUUID } = require('node:crypto');
require('./helpers/ts-support')();
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === 'openai') return class {};
  return originalLoad.call(this, request, ...args);
};
const actualRecompute = require('../lib/interview-result-recompute.ts');
const { reportFixture } = require('./helpers/pdf-fixtures');
const { buildRecordScoreSummary } = require('../lib/record-score-summary.ts');
const { buildInterviewReport } = require('../lib/pdf/interview-report-data.ts');
let records, mirrors, owner, commits, mirrorWrites, recomputes, beforeCommit, mirrorFailure;
const id = '2123456789abcdef01234567', otherId = '3123456789abcdef01234567';
const clone = value => value == null ? value : structuredClone(value);
function get(value, key) { return key.split('.').reduce((value, key) => value?.[key], value); }
function matches(filter, record) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some(filter => matches(filter, record));
    if (key === '$and') return expected.every(filter => matches(filter, record));
    const actual = get(record, key);
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      return Object.entries(expected).every(([op, value]) => {
        if (op === '$in') return value.includes(actual);
        if (op === '$nin') return !value.includes(actual);
        if (op === '$ne') return actual !== value;
        if (op === '$exists') return (actual !== undefined) === value;
        if (op === '$lt') return actual != null && new Date(actual) < new Date(value);
        throw new Error(`unexpected query operator ${op}`);
      });
    }
    return expected == null ? actual == null : actual === expected;
  });
}
function apply(record, update) {
  for (const [key, value] of Object.entries(update.$set ?? {})) {
    const parts = key.split('.'); let target = record;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = clone(value);
  }
  for (const [key, value] of Object.entries(update.$inc ?? {})) record[key] = (record[key] ?? 0) + value;
}
const query = read => ({ select() { return this; }, sort() { return this; }, async lean() { return clone(read()); } });
const model = {
  findOne: filter => query(() => [...records.values()].find(record => matches(filter, record)) ?? null),
  async findOneAndUpdate(filter, update) {
    if (filter.nonverbalAttemptId && beforeCommit) await beforeCommit(filter, update);
    const record = [...records.values()].find(record => matches(filter, record));
    if (!record) return null;
    apply(record, update); commits++;
    return clone(record);
  },
};
Module._load = function(request, ...args) {
  if (request === 'next/server') return { NextResponse: { json: (data, options) => Response.json(data, options) } };
  if (request === '@/lib/api/record-access') return {
    requireRecordOwner: async () => owner ? { ok: true, owner } : { ok: false, response: Response.json({ ok: false }, { status: 401 }) },
    isValidObjectId: value => /^[a-f0-9]{24}$/.test(value),
    notFoundResponse: () => Response.json({ ok: false }, { status: 404 }),
    badRequestResponse: error => Response.json({ ok: false, error }, { status: 400 }),
  };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/lib/record-ownership') return { getRecordOwnerFilter: actor => ({ userId: actor.userId }) };
  if (request === '@/models/Transcript') return model;
  if (request === '@/lib/interview-result-recompute') return { ...actualRecompute, recomputeStoredInterviewResult: (...args) => { recomputes++; return actualRecompute.recomputeStoredInterviewResult(...args); } };
  if (request === '@/lib/models/NonverbalAnalysis') return {
    findOne: filter => query(() => mirrors.get(filter.recordId) ?? null),
    async findOneAndUpdate(filter, update) {
      if (mirrorFailure) throw new Error('fixture mirror outage');
      const doc = mirrors.get(filter.recordId) ?? { _id: randomUUID() };
      apply(doc, update); mirrors.set(filter.recordId, doc); mirrorWrites++; return clone(doc);
    },
  };
  return originalLoad.call(this, request, ...args);
};
const { POST, PATCH, GET } = require('../app/api/nonverbal/route.ts');
Module._load = originalLoad;
function makeRecord(recordId = id) {
  const record = reportFixture({ _id: recordId, userId: 'owner', fileName: 'renamed interview', blobPathname: 'fixture.mp4', blobContentType: 'video/mp4', nonverbalStatus: 'PENDING', analysisStatus: 'PARTIAL', analysisRevision: 0 });
  record.analysis.nonverbal = null;
  record.resultAnalysis.overallScore = actualRecompute.recomputeStoredInterviewResult(record).scoreBreakdown.overallScore;
  return record;
}
test.beforeEach(() => {
  records = new Map([[id, makeRecord()]]); mirrors = new Map(); owner = { userId: 'owner' };
  commits = mirrorWrites = recomputes = 0; beforeCommit = null; mirrorFailure = false;
});
const req = (method, body) => new Request('http://localhost/api/nonverbal', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function start(recordId = id, proposed = undefined) {
  const response = await PATCH(req('PATCH', { recordId, action: 'start', attemptId: proposed }));
  assert.equal(response.status, 200); return (await response.json()).data;
}
const success = (attemptId, score = 90, recordId = id, provenance) => POST(req('POST', { recordId, attemptId, provenance, userId: 'attacker', analysis: {
  sampledFrames: 40, processedFrames: 40, analyzedFrames: 40,
  poseDetectedFrames: 40, poseDetectionRatio: 1, postureConfidence: 1,
  postureStatus: 'available', livePostureScore: score,
  expressionStatus: 'insufficient', gazeHeadStatus: 'insufficient', gestureStatus: 'insufficient',
} }));
const fail = (attemptId, recordId = id, provenance) => PATCH(req('PATCH', { recordId, action: 'fail', attemptId, provenance, message: 'fixture metadata timeout' }));
const expire = () => { records.get(id).nonverbalUpdatedAt = new Date(Date.now() - 31 * 60 * 1000); };
function barrier() {
  let release, reached;
  const waiting = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { reached = resolve; });
  return { release, ready, hold: async () => { reached(); await waiting; } };
}
function assertCommitted(score) {
  const record = records.get(id);
  assert.equal(record.nonverbalStatus, 'COMPLETED');
  assert.equal(record.analysis.nonverbal.overallScore, score);
  assert.equal(record.analysisStatus, 'COMPLETED');
  const detail = buildRecordScoreSummary(record), pdf = buildInterviewReport(record);
  assert.equal(detail.overall, record.resultAnalysis.overallScore);
  assert.equal(pdf.scores.overall, detail.overall);
  assert.equal(pdf.status, '분석 완료');
}

test('server issues a new attempt and atomically commits owned source, total and revision', async () => {
  const profile = clone(records.get(id).profileSnapshot);
  const claimed = await start(id, 'untrusted-client-id');
  assert.equal(claimed.acquired, true); assert.notEqual(claimed.attemptId, 'untrusted-client-id');
  assert.equal(records.get(id).nonverbalAttemptId, claimed.attemptId);
  assert.equal((await success(claimed.attemptId)).status, 200);
  assertCommitted(90); assert.equal(records.get(id).analysisRevision, 2);
  assert.equal(records.get(id).nonverbalAttemptId, claimed.attemptId);
  assert.equal(mirrorWrites, 1); assert.deepEqual(records.get(id).profileSnapshot, profile);
});
test('current failure commits PARTIAL and renormalized score, duplicate failure has no writes', async () => {
  const a = await start();
  assert.equal((await fail(a.attemptId)).status, 200);
  const record = records.get(id), before = JSON.stringify(record), counts = [commits, recomputes];
  assert.equal(record.analysisStatus, 'PARTIAL'); assert.equal(record.nonverbalStatus, 'FAILED');
  assert.deepEqual(buildRecordScoreSummary(record).domains.map(x => x.appliedWeight), [2 / 3, 1 / 3, 0]);
  assert.equal(buildInterviewReport(record).status, '부분 완료');
  assert.equal((await fail(a.attemptId)).status, 200);
  assert.equal(JSON.stringify(record), before); assert.deepEqual([commits, recomputes], counts);
  assert.equal((await success(a.attemptId)).status, 409);
});

test('nonverbal start and completion preserve STT/feedback provenance and verified fingerprint', async () => {
  const record = records.get(id);
  record.inputFingerprint = { status: 'VERIFIED', sha256: 'a'.repeat(64) };
  record.analysisProvenance = { stt: { status: 'COMPLETED', requestedModel: 'fixture-stt' }, feedback: { status: 'COMPLETED', versions: { prompt: 'fixture-prompt' } } };
  const before = clone(record);
  const a = await start();
  assert.equal((await success(a.attemptId)).status, 200);
  const saved = records.get(id);
  for (const stage of ['stt', 'feedback']) assert.deepEqual(saved.analysisProvenance[stage], before.analysisProvenance[stage]);
  assert.deepEqual(saved.inputFingerprint, before.inputFingerprint);
  assert.deepEqual(saved.profileSnapshot, before.profileSnapshot);
  assert.equal(saved.analysisProvenance.nonverbal.attemptId, a.attemptId);
  assert.equal(saved.analysisProvenance.nonverbal.status, 'COMPLETED');
});
test('A -> expired lease B -> B success -> late A success/failure cannot mutate either collection', async () => {
  const a = await start(); expire(); const b = await start();
  assert.notEqual(a.attemptId, b.attemptId);
  assert.equal((await success(b.attemptId, 95)).status, 200);
  const before = JSON.stringify([...records]), counts = [commits, mirrorWrites, recomputes];
  assert.equal((await success(a.attemptId, 10)).status, 409);
  assert.equal((await fail(a.attemptId)).status, 409);
  assert.equal(JSON.stringify([...records]), before); assert.deepEqual([commits, mirrorWrites, recomputes], counts);
  assertCommitted(95); assert.equal(mirrors.get(id).analysis.overallScore, 95);
});
test('A -> B -> late A success -> B success preserves B', async () => {
  const a = await start(); expire(); const b = await start();
  assert.equal((await success(a.attemptId, 10)).status, 409);
  assert.equal(records.get(id).nonverbalStatus, 'PROCESSING');
  assert.equal((await success(b.attemptId, 85)).status, 200); assertCommitted(85);
});
for (const action of ['success', 'failure']) test(`attempt replacement between validation and ${action} CAS rejects stale write`, async () => {
  const a = await start(), gate = barrier(); let blocked = false;
  beforeCommit = async filter => { if (filter.nonverbalAttemptId === a.attemptId && !blocked) { blocked = true; await gate.hold(); } };
  const pending = action === 'success' ? success(a.attemptId, 5) : fail(a.attemptId);
  await gate.ready; expire(); const b = await start();
  assert.equal((await success(b.attemptId, 92)).status, 200);
  gate.release(); assert.equal((await pending).status, 409); assertCommitted(92);
  assert.equal(mirrorWrites, 1);
});
test('simultaneous same-attempt POSTs commit exactly once and sequential replays do not recompute', async () => {
  const a = await start(), gate = barrier(); let arrived = 0;
  beforeCommit = async () => { if (++arrived === 2) gate.release(); await gate.hold(); };
  const responses = await Promise.all([success(a.attemptId, 81), success(a.attemptId, 82)]);
  assert.deepEqual(responses.map(r => r.status), [200, 200]);
  const bodies = await Promise.all(responses.map(r => r.json()));
  assert.equal(bodies.filter(body => body.reused).length, 1);
  assert.equal(commits, 2); assert.equal(mirrorWrites, 1); assert.equal(records.get(id).analysisRevision, 2);
  const counts = [commits, mirrorWrites, recomputes];
  const replay = await (await success(a.attemptId, 1)).json();
  assert.equal(replay.reused, true); assert.deepEqual([commits, mirrorWrites, recomputes], counts);
  assert.equal(replay.data.analysis.overallScore, records.get(id).analysis.nonverbal.overallScore);
});
test('feedback revision change between computation and CAS recomputes from the latest snapshot', async () => {
  const a = await start(); let changed = false;
  beforeCommit = async () => { if (!changed) { changed = true; records.get(id).analysisRevision++; records.get(id).feedback.summary = 'newer feedback'; } };
  assert.equal((await success(a.attemptId)).status, 200); assert.equal(recomputes, 2);
  assert.equal(records.get(id).analysisRevision, 3); assert.equal(records.get(id).feedback.summary, 'newer feedback'); assertCommitted(90);
});
test('missing, malformed, random and cross-record IDs cannot change current attempts', async () => {
  const a = await start(); records.set(otherId, makeRecord(otherId)); const b = await start(otherId);
  const count = commits;
  for (const [token, expected] of [[undefined, 400], ['', 400], ['bad', 400], ['x'.repeat(200), 400], [randomUUID(), 409], [b.attemptId, 409]]) {
    assert.equal((await success(token)).status, expected);
  }
  assert.equal((await fail(undefined)).status, 400);
  assert.equal((await fail(b.attemptId)).status, 409);
  assert.equal(commits, count); assert.equal(records.get(id).nonverbalAttemptId, a.attemptId);
});
test('anonymous and foreign owners cannot start, succeed, fail or read records', async () => {
  const a = await start(), count = commits;
  for (const [actor, expected] of [[null, 401], [{ userId: 'foreign' }, 404]]) {
    owner = actor;
    for (const response of [await PATCH(req('PATCH', { recordId: id, action: 'start' })), await success(a.attemptId), await fail(a.attemptId), await GET({ nextUrl: new URL(`http://localhost/api/nonverbal?recordId=${id}`) })]) assert.equal(response.status, expected);
  }
  assert.equal(commits, count); assert.equal(mirrorWrites, 0);
});
test('legacy completed reads are unchanged; failed legacy records can start a fresh managed attempt', async () => {
  const legacy = reportFixture({ _id: id, userId: 'owner' }); records.set(id, legacy);
  const before = JSON.stringify(legacy);
  assert.equal((await GET({ nextUrl: new URL(`http://localhost/api/nonverbal?recordId=${id}`) })).status, 200);
  assert.equal((await start()).acquired, false); assert.equal(commits, 0); assert.equal(JSON.stringify(legacy), before);
  assert.equal((await success(undefined)).status, 400);
  legacy.nonverbalStatus = 'FAILED'; delete legacy.analysisRevision;
  const claimed = await start(); assert.equal(claimed.acquired, true);
  assert.equal((await success(claimed.attemptId)).status, 200); assertCommitted(90);
});
test('active leases cannot be reclaimed with a client-proposed token; new attempts rotate failed IDs', async () => {
  const a = await start(); const count = commits;
  assert.equal((await start(id, a.attemptId)).acquired, false); assert.equal(commits, count);
  await fail(a.attemptId); const b = await start(id, a.attemptId);
  assert.notEqual(a.attemptId, b.attemptId); assert.equal((await success(a.attemptId)).status, 409);
  assert.equal((await success(b.attemptId)).status, 200);
});
test('managed polling reports processing/failure rather than an older embedded result', async () => {
  records.get(id).analysis.nonverbal = { overallScore: 80, overallConfidence: .9 };
  const a = await start();
  assert.equal(actualRecompute.recomputeStoredInterviewResult(records.get(id)).analysisStatus, 'PROCESSING', 'old measurements cannot complete the new managed attempt');
  let body = await (await GET({ nextUrl: new URL(`http://localhost/api/nonverbal?recordId=${id}`) })).json();
  assert.equal(body.data.status, 'PROCESSING'); assert.equal(body.data.analysis, null);
  await fail(a.attemptId);
  body = await (await GET({ nextUrl: new URL(`http://localhost/api/nonverbal?recordId=${id}`) })).json();
  assert.equal(body.data.status, 'FAILED'); assert.equal(body.data.analysis, null);
});
test('a mirror outage cannot undo the committed source, total or idempotency after reload', async () => {
  const a = await start(); mirrorFailure = true;
  assert.equal((await success(a.attemptId)).status, 200); assertCommitted(90);
  const count = commits; const replay = await (await success(a.attemptId)).json();
  assert.equal(replay.reused, true); assert.equal(commits, count); assert.equal(mirrorWrites, 0);
});

test('stale/duplicate attempts cannot overwrite execution metadata, and unknown legacy client settings stay unknown', async () => {
  const a = await start(); expire(); const b = await start();
  const browser = { codeVersion: 'fixture-client-B', tasksVersion: '0.10.34', configSha256: 'a'.repeat(64), rawUrl: 'https://private/?token=SECRET', apiKey: 'SECRET' };
  assert.equal((await success(b.attemptId, 92, id, browser)).status, 200);
  const trace = records.get(id).analysisProvenance;
  assert.equal(trace.nonverbal.attemptId, b.attemptId);
  assert.equal(trace.nonverbal.execution.codeVersion, 'fixture-client-B');
  assert.equal(trace.aggregation.scoreSnapshot.overallScore, records.get(id).resultAnalysis.overallScore);
  assert(!JSON.stringify(trace).includes('SECRET'));
  const before = JSON.stringify(trace);
  assert.equal((await success(a.attemptId, 10, id, { codeVersion: 'fixture-client-A' })).status, 409);
  assert.equal((await fail(a.attemptId, id, { codeVersion: 'fixture-client-A' })).status, 409);
  assert.equal((await success(b.attemptId, 1, id, { codeVersion: 'altered-duplicate' })).status, 200);
  assert.equal(JSON.stringify(records.get(id).analysisProvenance), before);
});

test('failed current attempt records actual stage and reported settings under the same CAS', async () => {
  const a = await start();
  assert.equal((await fail(a.attemptId, id, { codeVersion: 'fixture-client-A', rawUrl: 'SECRET' })).status, 200);
  const trace = records.get(id).analysisProvenance.nonverbal;
  assert.equal(trace.status, 'FAILED'); assert.equal(trace.attemptId, a.attemptId);
  assert.equal(trace.execution.codeVersion, 'fixture-client-A');
  assert.equal(trace.diagnostics.analyzedFrames, null, 'old measurements must not be attributed to a failed attempt');
  assert(!JSON.stringify(trace).includes('SECRET'));
});
