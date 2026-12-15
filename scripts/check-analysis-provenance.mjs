// Local browser contract fixture. No Blob, AI, OAuth or database requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { buildSync } from 'esbuild';
import { chromium } from 'playwright';

const bundle = buildSync({
  stdin: { contents: 'export { nonverbalClientProvenance } from "./lib/nonverbal/provenance"; export { saveNonverbalAnalysis } from "./lib/client/nonverbal-analysis";', resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'browser', format: 'iife', globalName: 'traceQA', write: false, define: { 'process.env': '{}' },
}).outputFiles[0].text;
const attemptId = randomUUID(), recordId = '2123456789abcdef01234567';
let received, browser;
const server = http.createServer(async (req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); res.end(bundle); return; }
  if (req.url === '/api/nonverbal') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = JSON.parse(Buffer.concat(chunks));
    assert.equal(req.headers.cookie, 'qa=allowed');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, id: 'fixture-result', data: { analysis: received.analysis } }));
    return;
  }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><script src="/bundle.js"></script>');
});
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  let blockedRequests = 0;
  await context.route('**/*', route => {
    if (route.request().url().startsWith(origin + '/')) return route.continue();
    blockedRequests++;
    return route.abort();
  });
  await context.addCookies([{ name: 'qa', value: 'allowed', url: origin }]);
  const page = await context.newPage();
  await page.goto(origin);
  const result = await page.evaluate(async ({ recordId, attemptId }) => {
    const provenance = await window.traceQA.nonverbalClientProvenance();
    const saved = await window.traceQA.saveNonverbalAnalysis('fixture.mp4', { overallScore: 0, overallConfidence: .9 }, recordId, attemptId, undefined, provenance);
    return { secureContext: isSecureContext, provenance, score: saved.analysis.overallScore };
  }, { recordId, attemptId });
  assert.equal(result.secureContext, true);
  assert.equal(result.score, 0);
  assert.match(result.provenance.configSha256, /^[a-f0-9]{64}$/);
  for (const asset of Object.values(result.provenance.assets)) assert.match(asset.locatorSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.provenance.javascriptPackageVersion, 'unknown');
  assert.equal(received.attemptId, attemptId);
  assert.equal(received.recordId, recordId);
  assert.deepEqual(received.provenance, result.provenance);
  assert.equal(blockedRequests, 0);
  assert(!JSON.stringify(result.provenance).includes('https://'));
  const report = { browser: await browser.version(), fixture: 'local API contract; no real database or model execution', secureContext: result.secureContext, byteHashLocation: 'server (unit-tested separately)', configDigestPresent: true, assetDigestsPresent: true, attemptTransport: true, zeroScorePreserved: true, externalRequests: 0 };
  fs.mkdirSync('artifacts/pdf-qa/p3', { recursive: true });
  fs.writeFileSync('artifacts/pdf-qa/p3/browser-provenance.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
