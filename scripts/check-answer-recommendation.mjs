import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Actual React card and CSS; only API transport/storage are isolated fixtures.
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Card from './app/interview-results/[id]/AnswerRecommendation';
    const data = JSON.parse(document.getElementById('fixture-data').textContent);
    createRoot(document.getElementById('root')).render(<main>{data.map((initial,index)=><article key={index}><h3>질문 {index+1}</h3><p>내 실제 답변: 프로젝트에서 팀장을 맡아 기능을 병합했습니다.</p><Card recordId="2123456789abcdef01234567" target={{questionIndex:index,followUpIndex:null}} initial={initial}/></article>)}</main>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  plugins: [{ name: 'fixture-only', setup(builder) {
    builder.onResolve({ filter: /\.module\.css$/ }, args => ({ path: args.path, namespace: 'css' }));
    builder.onLoad({ filter: /.*/, namespace: 'css' }, () => ({ contents: 'export default new Proxy({}, {get:(_,key)=>key});' }));
    builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'link' }));
    builder.onLoad({ filter: /.*/, namespace: 'link' }, () => ({ contents: 'import React from "react"; export default function Link({children,prefetch,...props}) {return React.createElement("a",props,children)}', resolveDir: process.cwd() }));
  } }],
});
const hashes = ['a'.repeat(64), 'b'.repeat(64)];
const results = [0, 1].map(index => ({ recommendedAnswer: index ? '팀원들이 개발한 기능을 병합하는 과정에서 오류가 발생했습니다. AI를 활용해 오류를 확인하고 해결을 시도했습니다.' : '프로젝트에서 팀장을 맡아 팀원들이 개발한 기능을 통합하는 역할을 담당했습니다.', improvements: [{ title: '역할을 먼저 전달', reason: '맡은 역할과 수행한 작업이 드러나도록 표현을 정리했습니다.' }], missingDetails: ['어떤 오류가 발생했나요?', '직접 어떤 방법으로 해결했나요?'] }));
const saved = [null, null];
const posts = [0, 0];
let gets = 0;
const css = fs.readFileSync('app/interview-results/[id]/detail-layout.module.css', 'utf8');
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/client.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); }
  if (url.pathname.startsWith('/api/records/')) {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'POST') {
      let body = ''; for await (const chunk of req) body += chunk;
      const data = JSON.parse(body), index = data.target.questionIndex;
      posts[index]++;
      if (req.headers['x-fixture-stale']) { res.statusCode = 409; return res.end(JSON.stringify({ error: '원문이 변경되었습니다. 새로고침해 주세요.' })); }
      if (index === 1 && posts[index] === 1) { res.statusCode = 502; return res.end(JSON.stringify({ error: '추천 답변을 생성하지 못했습니다. 다시 시도해 주세요.' })); }
      if (index === 1) { saved[index] = results[index]; res.statusCode = 202; return res.end(JSON.stringify({ ok: true, status: 'PROCESSING', sourceHash: hashes[index] })); }
      await new Promise(resolve => setTimeout(resolve, 250));
      saved[index] = results[index];
      return res.end(JSON.stringify({ ok: true, status: 'COMPLETED', sourceHash: hashes[index], result: saved[index] }));
    }
    gets++;
    const index = Number(url.searchParams.get('questionIndex'));
    return res.end(JSON.stringify({ ok: true, status: saved[index] ? 'COMPLETED' : 'AVAILABLE', sourceHash: hashes[index], result: saved[index] }));
  }
  const initial = saved.map((result, index) => ({ result: url.searchParams.has('stale') ? null : result, sourceHash: hashes[index], processing: false, reason: url.searchParams.has('missing') ? '답변 원문이 없어 개선된 답변을 생성할 수 없습니다.' : null }));
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#f5f7f6;font-family:Arial,"Malgun Gothic",sans-serif}main{max-width:1100px;margin:24px auto;padding:0 16px}article{padding:24px;background:white;border-radius:14px;margin-bottom:24px}p,h3,h4{margin:0}a{color:#176b4d} ${css}</style><script type="application/json" id="fixture-data">${JSON.stringify(initial)}</script><div id="root"></div><script src="/client.js"></script>`);
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'AI 추천 답변 받기' }).first().waitFor();
  assert.deepEqual(posts, [0, 0]); assert.equal(gets, 0);
  await page.getByRole('button', { name: 'AI 추천 답변 받기' }).first().dblclick();
  await page.locator('.recommendedAnswer').waitFor(); assert.deepEqual(posts, [1, 0]);
  await page.getByRole('button', { name: '답변 복사' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), results[0].recommendedAnswer);
  await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: '다시 시도' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.recommendedAnswer').length === 2);
  assert.deepEqual(posts, [1, 2]); assert(gets >= 1);
  await page.reload(); await page.locator('.recommendedAnswer').first().waitFor();
  assert.equal(await page.locator('.recommendedAnswer').count(), 2); assert.deepEqual(posts, [1, 2]);
  fs.mkdirSync('artifacts/answer-recommendation', { recursive: true });
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: `artifacts/answer-recommendation/card-${width}.png`, fullPage: true });
  }
  await page.goto(`${origin}/?missing`);
  assert.equal(await page.getByRole('button', { name: 'AI 추천 답변 받기' }).count(), 0);
  await page.goto(`${origin}/?stale`);
  await page.route('**/api/records/**', route => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: '원문이 변경되었습니다. 새로고침해 주세요.' }) }));
  await page.getByRole('button', { name: 'AI 추천 답변 받기' }).first().click();
  await page.getByRole('alert').waitFor();
  assert(await page.getByRole('button', { name: '다시 시도' }).isDisabled());
  assert.deepEqual(errors, []);
  const report = { actualReactCard: true, fixtureApi: true, automaticGeneration: false, duplicateClickGuard: true, copy: true, failureRetryAndReadOnlyPolling: true, reloadSavedResults: true, missingAndStaleSource: true, widths: [390, 768, 1440], noHorizontalOverflow: true, actualOpenAIorMongoDB: false };
  fs.writeFileSync('artifacts/answer-recommendation/browser.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
