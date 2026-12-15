// Browser transport/409/reload contract fixture only. Real route CAS races are
// exercised by tests/nonverbal-attempt-race.test.js without any external services.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { buildSync } from 'esbuild';
import { chromium } from 'playwright';

const bundle = buildSync({ entryPoints: ['lib/client/nonverbal-analysis.ts'], bundle: true, platform: 'browser', format: 'iife', globalName: 'attemptQA', write: false }).outputFiles[0].text;
const oldAttempt = randomUUID(), currentAttempt = randomUUID();
const recordId = '2123456789abcdef01234567';
const requests = [];
let committed = null, writes = 0;
const server = http.createServer(async (req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); res.end(bundle); return; }
  if (req.url === '/api/nonverbal') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push({ recordId: body.recordId, attemptId: body.attemptId, authenticated: req.headers.cookie?.includes('qa=allowed') === true });
    res.setHeader('content-type', 'application/json');
    if (!req.headers.cookie?.includes('qa=allowed')) { res.writeHead(401); res.end('{"ok":false}'); return; }
    if (body.recordId !== recordId || body.attemptId !== currentAttempt) {
      res.writeHead(409); res.end(JSON.stringify({ ok: false, code: 'NONVERBAL_ATTEMPT_CONFLICT', message: 'fixture superseded' })); return;
    }
    const reused = Boolean(committed);
    if (!committed) { committed = body.analysis; writes++; }
    res.end(JSON.stringify({ ok: true, reused, id: 'fixture-result', data: { analysis: committed } }));
    return;
  }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><script src="/bundle.js"></script>');
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await context.addCookies([{ name: 'qa', value: 'allowed', url: origin }]);
  const page = await context.newPage();
  await page.goto(origin);
  const send = attemptId => page.evaluate(async ({ attemptId, recordId }) => {
    try {
      const saved = await window.attemptQA.saveNonverbalAnalysis('fixture.mp4', { overallScore: 0, overallConfidence: .9 }, recordId, attemptId);
      return { completed: true, score: saved.analysis.overallScore };
    } catch (error) {
      return { completed: false, superseded: error instanceof window.attemptQA.NonverbalAttemptConflictError };
    }
  }, { attemptId, recordId });
  const stale = await send(oldAttempt);
  const valid = await send(currentAttempt);
  await page.reload();
  const replayAfterReload = await send(currentAttempt);
  assert.deepEqual(stale, { completed: false, superseded: true });
  assert.deepEqual(valid, { completed: true, score: 0 });
  assert.deepEqual(replayAfterReload, valid);
  assert.equal(writes, 1);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(request => request.authenticated));
  assert.deepEqual(requests.map(request => request.attemptId), [oldAttempt, currentAttempt, currentAttempt]);
  const report = { browser: 'Chromium', fixture: 'local API contract', stale, valid, replayAfterReload, writes, requests };
  fs.mkdirSync('artifacts/pdf-qa/p2', { recursive: true });
  fs.writeFileSync('artifacts/pdf-qa/p2/browser-attempt-client.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close(); server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
