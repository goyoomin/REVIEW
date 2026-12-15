// Isolated browser SDK diagnostic. Reads public fixtures/models only; no app,
// database, user media, external requests or production log interception.
// node scripts/check-nonverbal-sdk.mjs <fixture.jpg> [CPU|GPU] [pose|face|hand]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';
import { transformSync } from 'esbuild';

const fixture = process.argv[2];
assert.ok(fixture, 'Supply a public test image path');
const delegate = process.argv[3] ?? 'CPU';
assert.ok(['CPU', 'GPU'].includes(delegate));
const crop = process.argv[4] ?? 'pose';
assert.ok(['pose', 'face', 'hand'].includes(crop));
const version = JSON.parse(fs.readFileSync('node_modules/@mediapipe/tasks-vision/package.json', 'utf8')).version;
const files = new Map([['/fixture', fs.readFileSync(fixture)],
  ['/vision.mjs', fs.readFileSync('node_modules/@mediapipe/tasks-vision/vision_bundle.mjs')]]);
files.set('/facial.js', Buffer.from(transformSync(fs.readFileSync('lib/nonverbal/facial-observation.ts', 'utf8'),
  { loader: 'ts', format: 'iife', globalName: 'facialQA' }).code));
for (const filename of fs.readdirSync('node_modules/@mediapipe/tasks-vision/wasm')) {
  files.set(`/wasm/${filename}`, fs.readFileSync(path.join('node_modules/@mediapipe/tasks-vision/wasm', filename)));
}
for (const name of ['face_landmarker', 'pose_landmarker', 'gesture_recognizer']) {
  files.set(`/models/${name}.task`, fs.readFileSync(`public/models/${name}.task`));
}
const server = http.createServer((req, res) => {
  if (req.url === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Isolated MediaPipe QA</title><script src="/facial.js"></script>'); return; }
  const bytes = files.get(req.url);
  if (!bytes) { res.writeHead(404); res.end(); return; }
  res.setHeader('content-type', req.url.endsWith('.wasm') ? 'application/wasm'
    : /\.(mjs|js)$/.test(req.url) ? 'application/javascript' : 'application/octet-stream');
  res.end(bytes);
});
let browser;
let active = { task: 'setup', phase: 'setup' };
const logs = [], results = [];
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true,
    args: [`--log-file=${path.resolve('artifacts/nonverbal-sdk-chromium.log')}`] });
  const context = await browser.newContext();
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  page.on('console', message => logs.push({ ...active, type: message.type(), text: message.text() }));
  page.on('pageerror', error => logs.push({ ...active, type: 'pageerror', text: error.message }));
  await page.goto(origin);
  await page.evaluate(async () => {
    window.visionQA = await import('/vision.mjs');
    window.imageQA = new Image(); window.imageQA.src = '/fixture'; await window.imageQA.decode();
  });
  for (const task of ['FaceLandmarker', 'PoseLandmarker', 'GestureRecognizer']) {
    active = { task, phase: 'initialization' };
    console.log(`SDK ${version} ${delegate}: ${task} initialization`);
    await page.evaluate(async ({ task, delegate }) => {
      const vision = window.visionQA;
      const names = { FaceLandmarker: 'face_landmarker', PoseLandmarker: 'pose_landmarker', GestureRecognizer: 'gesture_recognizer' };
      window.taskQA = await vision[task].createFromOptions(await vision.FilesetResolver.forVisionTasks('/wasm'), {
        baseOptions: { modelAssetPath: `/models/${names[task]}.task`, delegate }, runningMode: 'VIDEO',
        ...(task === 'FaceLandmarker' ? { outputFaceBlendshapes: true, outputFacialTransformationMatrixes: false, numFaces: 1 } : {}),
      });
    }, { task, delegate });
    for (const size of [{ width: 1280, height: 720 }, { width: 720, height: 1280 },
      { width: 1000, height: 1000 }, { width: 1920, height: 1080 }]) {
      await page.evaluate(async ({ size, crop }) => {
        const canvas = document.createElement('canvas'); Object.assign(canvas, size); window.canvasQA = canvas;
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, size.width, size.height);
        const image = window.imageQA;
        const rect = crop === 'face' ? [410, 200, 150, 170] : [0, 0, image.naturalWidth, image.naturalHeight];
        const scale = Math.min(size.width / rect[2], size.height / rect[3]);
        ctx.drawImage(image, ...rect, (size.width - rect[2] * scale) / 2, (size.height - rect[3] * scale) / 2, rect[2] * scale, rect[3] * scale);
        window.videoQA = document.createElement('video'); window.videoQA.muted = true;
        window.streamQA = canvas.captureStream(10); window.videoQA.srcObject = window.streamQA;
        await window.videoQA.play();
      }, { size, crop });
      for (const phase of ['warmup', 'inference']) {
        active = { task, phase, ...size };
        const result = await page.evaluate(async ({ task }) => {
          const video = window.videoQA;
          const frameReady = new Promise(resolve => video.requestVideoFrameCallback(resolve));
          const ctx = window.canvasQA.getContext('2d');
          ctx.fillStyle = `rgb(${Math.floor(performance.now()) % 255},0,0)`; ctx.fillRect(0, 0, 1, 1);
          window.streamQA.getVideoTracks()[0].requestFrame();
          let timeout;
          try {
            await Promise.race([frameReady, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Video frame timeout')), 5000); })]);
          } finally { clearTimeout(timeout); }
          const output = task === 'GestureRecognizer' ? window.taskQA.recognizeForVideo(video, performance.now())
            : window.taskQA.detectForVideo(video, performance.now());
          const lists = output.faceLandmarks ?? output.landmarks ?? [];
          const points = lists.flat();
          const categories = output.faceBlendshapes?.[0]?.categories ?? [];
          return { source: { width: video.videoWidth, height: video.videoHeight }, detections: lists.length,
            pointCount: points.length, finiteCoordinates: points.length ? points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)) : null,
            outsideImage: points.filter(p => p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1).length,
            facialCoefficients: categories.filter(c => /^(mouthSmile|eyeLook)/.test(c.categoryName)),
            facialObservation: task === 'FaceLandmarker' ? window.facialQA.extractFacialObservation(categories, lists.length > 0) : null,
            // Actual model results, not an assertion of ground-truth accuracy.
          };
        }, { task });
        assert.deepEqual(result.source, size);
        assert.notEqual(result.finiteCoordinates, false);
        results.push({ ...active, ...result });
      }
      await page.evaluate(() => { window.streamQA.getTracks().forEach(track => track.stop()); window.videoQA.srcObject = null; });
    }
    active = { task, phase: 'close' };
    await page.evaluate(() => window.taskQA.close());
  }
  console.log(JSON.stringify({ version, delegate, crop, results,
    projectionWarnings: logs.filter(log => log.text.includes('Using NORM_RECT without IMAGE_DIMENSIONS')),
    errors: logs.filter(log => log.type === 'pageerror') }, null, 2));
  assert.equal(logs.filter(log => log.type === 'pageerror').length, 0);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
