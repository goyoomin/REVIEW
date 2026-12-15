import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Real client component, local silent WAV, isolated browser storage; no DB/AI.
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Source from './app/interview-results/[id]/SourceMediaExperience';
    const mode = new URLSearchParams(location.search).get('mode');
    createRoot(document.getElementById('root')).render(<Source recordId="fixture" fileName={mode === 'bad' ? 'fixture.mp4' : 'fixture.wav'} fileUrl={mode === 'missing' ? '' : mode === 'bad' ? '/bad.mp4' : '/fixture.wav'} questions={[
      {id:'a',order:1,label:'질문 1',question:'문제 해결 경험',answerText:'실제 답변 원문입니다.',hasAnswer:true,answerStartTime:0,answerEndTime:1},
      {id:'b',order:2,label:'질문 2',question:'지원 동기',answerText:'지원 이유를 설명한 답변입니다.',hasAnswer:true,answerStartTime:1,answerEndTime:3},
      {id:'b-follow-up-1',order:2,label:'질문 2 · 꼬리질문 1',question:'추가 근거는?',answerText:'추가 답변입니다.',hasAnswer:true,answerStartTime:2,answerEndTime:3}
    ]}/>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  plugins: [{ name: 'isolated', setup(builder) {
    builder.onResolve({ filter: /\.module\.css$/ }, args => ({ path: args.path, namespace: 'css' }));
    builder.onLoad({ filter: /.*/, namespace: 'css' }, () => ({ contents: 'export default new Proxy({}, {get:(_,key)=>key});' }));
    builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'link' }));
    builder.onLoad({ filter: /.*/, namespace: 'link' }, () => ({ contents: 'import React from "react"; export default function Link({children,prefetch,...props}) {return React.createElement("a",props,children)}', resolveDir: process.cwd() }));
    builder.onResolve({ filter: /client-audio-store$/ }, () => ({ path: 'storage', namespace: 'storage' }));
    builder.onLoad({ filter: /.*/, namespace: 'storage' }, () => ({ contents: 'export const getAudioBlobForRecord = async()=>null; export const getLatestAudioBlob = async()=>null;' }));
  } }],
});
const wav = Buffer.alloc(44 + 8000 * 2 * 4);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
const css = fs.readFileSync('app/interview-results/[id]/detail-layout.module.css', 'utf8');
const server = http.createServer((req, res) => {
  if (req.url === '/client.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); }
  if (req.url === '/fixture.wav') {
    res.setHeader('content-type', 'audio/wav'); res.setHeader('accept-ranges', 'bytes');
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1;
    if (range) { res.statusCode = 206; res.setHeader('content-range', `bytes ${start}-${end}/${wav.length}`); }
    res.setHeader('content-length', end - start + 1); return res.end(wav.subarray(start, end + 1));
  }
  if (req.url === '/bad.mp4') { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:16px;font-family:Arial,sans-serif} ${css}</style><div id="root"></div><script src="/client.js"></script>`);
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin);
  try { await page.waitForFunction(() => document.querySelector('audio')?.controls === true); }
  catch (error) { console.error(await page.locator('body').innerHTML()); throw error; }
  await page.getByRole('button', { name: /질문 2.*지원 동기/ }).click();
  await page.waitForFunction(() => document.querySelector('audio').currentTime >= 1);
  await page.locator('[aria-current="true"]').filter({ hasText: '지원 동기' }).waitFor();
  const repeatSeek = async (button, start, advanced) => {
    await page.evaluate(seconds => {
      window.fixtureMedia = document.querySelector('audio');
      window.fixtureMedia.currentTime = seconds;
    }, advanced);
    await page.waitForFunction(seconds => Math.abs(document.querySelector('audio').currentTime - seconds) < 0.05, advanced);
    await button.click();
    await page.waitForFunction(seconds => Math.abs(document.querySelector('audio').currentTime - seconds) < 0.05, start, { timeout: 2_000 });
    assert.equal(await page.evaluate(() => document.querySelector('audio') === window.fixtureMedia), true, 'seeking must preserve the loaded media element');
  };
  await repeatSeek(page.getByRole('button', { name: /질문 2.*지원 동기/ }), 1, 1.7);
  await page.getByRole('button', { name: /꼬리질문 1/ }).click();
  await page.waitForFunction(() => document.querySelector('audio').currentTime >= 2);
  await page.locator('[aria-current="true"]').filter({ hasText: '추가 근거' }).waitFor();
  await repeatSeek(page.getByRole('button', { name: /꼬리질문 1/ }), 2, 2.7);
  await page.getByRole('button', { name: /질문 1.*문제 해결 경험/ }).click();
  await page.waitForFunction(() => document.querySelector('audio').currentTime < 0.05);
  await repeatSeek(page.getByRole('button', { name: /질문 1.*문제 해결 경험/ }), 0, 0.7);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto(`${origin}/?mode=missing`);
  await page.getByText('이 기록에서 재생할 원본 파일을 찾지 못했습니다.', { exact: false }).waitFor();
  await page.goto(`${origin}/?mode=bad`);
  await page.getByText('저장된 면접 영상을 불러오지 못했습니다.').waitFor();
  assert.equal(await page.getByRole('link', { name: '이 질문의 피드백 보기 →', exact: true }).count(), 3);
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({ actualClient: true, localAudioSeek: true, repeatedQuestionAndFollowUpSeek: true, repeatedZeroSeek: true, mediaElementPreserved: true, currentQuestionAndFollowUp: true, missingAndFailedMedia: true, mobileOverflow: false, realUserMedia: false }));
} finally {
  await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
