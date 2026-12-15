// Local generated video only: no database, Blob storage, MediaPipe model or AI calls.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { buildSync } from 'esbuild';
import { chromium } from 'playwright';

const bundle = buildSync({ entryPoints: ['lib/nonverbal/media-loading.ts'], bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'mediaQA', define: { 'process.env': '{}' } }).outputFiles[0].text;
let bytes = Buffer.alloc(0);
let fallbackUsed = false;
const requests = [];
const server = http.createServer(async (req, res) => {
  if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); res.end(bundle); return; }
  if (req.url === '/fixture') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    bytes = Buffer.concat(chunks); res.end('ok'); return;
  }
  if (req.url.startsWith('/media/')) {
    requests.push({ path: req.url, destination: req.headers['sec-fetch-dest'], authenticated: req.headers.cookie?.includes('qa=allowed') === true });
    if (!req.headers.cookie?.includes('qa=allowed')) { res.writeHead(401); res.end(); return; }
    if (req.url === '/media/failed') { res.writeHead(503); res.end(); return; }
    if (req.url === '/media/fallback' && !fallbackUsed) {
      if (req.headers['sec-fetch-dest'] === 'video') return; // Reproduce the unchanged 15s metadata timeout.
      fallbackUsed = true;
    }
    res.setHeader('content-type', 'video/webm');
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('cache-control', 'no-store');
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      res.writeHead(206, { 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': end - start + 1 });
      res.end(bytes.subarray(start, end + 1));
    } else { res.setHeader('content-length', bytes.length); res.end(bytes); }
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
  page.on('pageerror', error => console.error('Local QA browser error:', error.message));
  await page.goto(origin);
  await page.waitForFunction(() => Boolean(window.mediaQA), { timeout: 5000 });
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 120;
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    for (let i = 0; i < 15; i++) {
      canvas.getContext('2d').fillStyle = i % 2 ? '#047857' : '#ffffff';
      canvas.getContext('2d').fillRect(0, 0, 160, 120);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    recorder.stop(); await stopped; stream.getTracks().forEach(track => track.stop());
    await fetch('/fixture', { method: 'POST', body: new Blob(chunks, { type: 'video/webm' }) });
  });
  const results = [];
  for (const name of ['direct', 'fallback', 'failed']) {
    const result = await page.evaluate(async name => {
      const video = document.createElement('video'); video.preload = 'metadata'; video.muted = true;
      video.src = `/media/${name}`; document.body.append(video);
      const started = performance.now();
      let release = null;
      try {
        release = await window.mediaQA.prepareNonverbalVideo(video, `/media/${name}`, new AbortController().signal);
        return { name, ok: true, fallback: Boolean(release), width: video.videoWidth, duration: video.duration, elapsedMs: Math.round(performance.now() - started) };
      } catch (error) { return { name, ok: false, code: error.code, message: error.message, duration: Number.isFinite(video.duration) ? video.duration : null, seekable: video.seekable.length, elapsedMs: Math.round(performance.now() - started) }; }
      finally { release?.(); video.removeAttribute('src'); video.load(); video.remove(); }
    }, name);
    results.push(result);
  }
  assert.equal(results[0].ok, true);
  assert.equal(results[0].fallback, false);
  assert.equal(results[1].ok, true);
  assert.equal(results[1].fallback, true);
  assert.ok(results[1].elapsedMs >= 15000);
  assert.equal(results[2].ok, false);
  assert.equal(requests.filter(req => req.path === '/media/fallback' && req.destination === 'empty').length, 1);
  assert.ok(requests.every(req => req.authenticated));
  const report = { browser: 'Chromium', generatedVideoBytes: bytes.length, results, requests };
  fs.mkdirSync('artifacts/pdf-qa/analysis-stability', { recursive: true });
  fs.writeFileSync('artifacts/pdf-qa/analysis-stability/browser-loading.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
