const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/ts-support')();
const { saveNonverbalAnalysis, NonverbalAttemptConflictError } = require('../lib/client/nonverbal-analysis.ts');
const originalFetch = global.fetch;
test.afterEach(() => { global.fetch = originalFetch; });
test('browser result POST carries the exact record and server-issued attempt, with abort signal', async () => {
  const controller = new AbortController();
  const analysis = { overallScore: 0, overallConfidence: .9 };
  global.fetch = async (url, options) => {
    assert.equal(url, '/api/nonverbal'); assert.equal(options.method, 'POST');
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(JSON.parse(options.body), { fileName: 'fixture.mp4', recordId: 'owned-record', attemptId: 'server-issued-id', analysis });
    return Response.json({ ok: true, id: 'saved', data: { analysis } });
  };
  assert.deepEqual(await saveNonverbalAnalysis('fixture.mp4', analysis, 'owned-record', 'server-issued-id', controller.signal), { id: 'saved', analysis });
});
test('stale result responses are distinguishable from failures and never trigger client retries', async () => {
  let requests = 0;
  global.fetch = async () => { requests++; return Response.json({ ok: false, message: 'attempt replaced' }, { status: 409 }); };
  await assert.rejects(saveNonverbalAnalysis('fixture.mp4', {}, 'owned-record', 'stale-id'), NonverbalAttemptConflictError);
  assert.equal(requests, 1);
});
test('failed or invalid save responses do not publish the local unsaved analysis', async () => {
  for (const response of [Response.json({ ok: false }, { status: 500 }), new Response('<html>invalid response</html>')]) {
    global.fetch = async () => response;
    await assert.rejects(saveNonverbalAnalysis('fixture.mp4', {}, 'owned-record', 'id'));
  }
});
