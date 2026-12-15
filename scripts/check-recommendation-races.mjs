// Actual client + CSS, controlled HTTP responses. No DB or provider calls.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';

const baseline = process.argv.includes('--baseline');
const output = 'artifacts/result-detail-ux';
await fs.mkdir(output, { recursive: true });
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Card from './app/interview-results/[id]/AnswerRecommendation';
    const root = createRoot(document.getElementById('root'));
    window.showFixture = (index=0, initial={}) => root.render(<React.StrictMode><main className="page"><h2>질문 {index+1}</h2><Card recordId="2123456789abcdef01234567" target={{questionIndex:index,followUpIndex:null}} initial={{sourceHash:(index?'b':'a').repeat(64),result:null,processing:false,reason:null,...initial}} answer={initial.answer || ''}/></main></React.StrictMode>);
    window.showFixture(0, window.fixtureSeed || {});`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  plugins: [{ name: 'isolated-fixtures', setup(builder) {
    builder.onResolve({ filter: /\.module\.css$/ }, args => ({ path: args.path, namespace: 'css' }));
    builder.onLoad({ filter: /.*/, namespace: 'css' }, () => ({ contents: 'export default new Proxy({}, {get:(_,key)=>key});' }));
    builder.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'link' }));
    builder.onLoad({ filter: /.*/, namespace: 'link' }, () => ({ contents: 'import React from "react"; export default function Link({children,prefetch,...props}) {return React.createElement("a",props,children)}', resolveDir: process.cwd() }));
  } }],
});
const css = await fs.readFile('app/interview-results/[id]/detail-layout.module.css', 'utf8');
const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial,"Malgun Gothic",sans-serif}main{max-width:1000px;padding:24px;margin:auto}p,h2,h4{margin:0}${css}</style><div id="root"></div><script>${bundle.outputFiles[0].text}</script></html>`;
const answer = index => ({ recommendedAnswer: `질문 ${index+1}의 실제 경험을 정리한 추천 답변입니다.\n\n원문에서 확인한 행동을 차례로 설명했습니다.`, improvements: [{ title: '경험의 흐름 정리', reason: '실제 답변에서 확인한 행동이 잘 드러나도록 정리했습니다.' }], missingDetails: ['어떤 역할을 맡았는지 구체적으로 설명해 보세요.', '선택한 방법과 판단의 근거를 연결해 보세요.'] });
const payload = (status, index = 0) => ({ ok: true, status, sourceHash: (index ? 'b' : 'a').repeat(64), ...(status === 'COMPLETED' ? { result: answer(index), reused: false } : {}) });
const browser = await chromium.launch({ headless: true });
const checks = [], network = [], runtimeErrors = [];
let context;
async function scenario(handler, seed = {}) {
  await context?.close();
  context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  page.on('pageerror', error => runtimeErrors.push(error.message));
  await page.addInitScript(() => {
    window.seenAlerts = [];
    new MutationObserver(() => document.querySelectorAll('[role="alert"]').forEach(node => { if (!window.seenAlerts.includes(node.textContent)) window.seenAlerts.push(node.textContent); })).observe(document, { childList: true, subtree: true });
  });
  await page.clock.install();
  await page.route('http://localhost:48123/**', async route => {
    if (!route.request().url().includes('/api/')) return route.fulfill({ contentType: 'text/html', body: html.replace('<script>', `<script>window.fixtureSeed=${JSON.stringify(seed)};`) });
    const request = route.request(), method = request.method();
    const index = method === 'POST' ? request.postDataJSON().target.questionIndex : Number(new URL(request.url()).searchParams.get('questionIndex'));
    const reply = await handler({ method, index, route });
    if (!reply) return;
    network.push({ method, index, status: reply.status || 200, state: reply.body.status || 'ERROR' });
    await route.fulfill({ status: reply.status || 200, contentType: 'application/json', body: JSON.stringify(reply.body) });
  });
  await page.goto('http://localhost:48123/report');
  await page.locator('section[aria-label="AI 추천 답변"]').waitFor();
  return page;
}
async function until(condition) {
  for (let i = 0; i < 100 && !condition(); i++) await delay(20);
  assert(condition(), 'fixture HTTP state did not settle');
}
try {
  let finish, posts = 0, gets = 0;
  const held = new Promise(resolve => { finish = resolve; });
  let page = await scenario(async ({ method }) => {
    if (method === 'POST') { posts++; await held; return { body: payload('COMPLETED') }; }
    gets++; return { body: payload('AVAILABLE') };
  });
  if (!baseline) await page.screenshot({ path: `${output}/quality-before-generation.png`, fullPage: true });
  await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
  await page.waitForFunction(() => document.querySelector('[aria-busy="true"]'));
  await page.clock.runFor(3500);
  if (baseline) {
    await page.getByRole('alert').waitFor();
    await page.screenshot({ path: `${output}/before-request-error.png`, fullPage: true });
    finish();
    await page.locator('.recommendedAnswer').waitFor();
    assert.equal(await page.getByRole('alert').count(), 1);
    checks.push('reproduced: GET AVAILABLE while POST pending causes failure; successful POST leaves alert');
    await page.screenshot({ path: `${output}/before-success-with-error.png`, fullPage: true });
  } else {
    assert.equal(await page.getByText('생성 중', { exact: true }).count(), 1);
    assert.equal(await page.getByText('저장됨', { exact: true }).count(), 0, 'held POST has no confirmed saved result');
    await page.screenshot({ path: `${output}/quality-generating-before-save.png`, fullPage: true });
    assert.equal(gets, 0, 'no polling before the POST establishes server state');
    assert.equal(await page.getByRole('alert').count(), 0);
    await page.evaluate(() => document.querySelector('button').click());
    assert.equal(posts, 1);
    finish(); await page.locator('.recommendedAnswer').waitFor();
    await page.getByText('생성 완료 · 저장됨', { exact: true }).waitFor();
    await page.screenshot({ path: `${output}/quality-generated-saved.png`, fullPage: true });
    assert.equal(await page.getByRole('alert').count(), 0);
    checks.push('slow POST / delayed lease / duplicate click: one POST, no early GET or false failure');
    await page.getByRole('button', { name: '답변 복사' }).click();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), answer(0).recommendedAnswer);
    checks.push('copy preserves paragraphs');

    let reads = 0, writes = 0;
    page = await scenario(async ({ method }) => {
      if (method === 'POST') { writes++; return { status: 202, body: payload('PROCESSING') }; }
      return { body: payload(++reads === 1 ? 'PROCESSING' : 'COMPLETED') };
    });
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
    await until(() => writes === 1);
    await page.clock.runFor(3200); await until(() => reads === 1);
    assert.equal(await page.getByRole('alert').count(), 0);
    await page.clock.runFor(3200); await page.locator('.recommendedAnswer').waitFor();
    assert.equal(writes, 1); assert.deepEqual(await page.evaluate(() => window.seenAlerts), []);
    checks.push('202 lease -> read-only PROCESSING -> COMPLETED, no false alert');

    writes = 0; reads = 0;
    page = await scenario(async ({ method }) => {
      if (method === 'POST') { writes++; return { status: 202, body: payload('PROCESSING') }; }
      reads++; return reads <= 3 ? { status: 503, body: { error: '일시적인 조회 오류' } } : { body: payload('COMPLETED') };
    });
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click(); await until(() => writes === 1);
    for (let count = 1; count <= 3; count++) { await page.clock.runFor(3200); await until(() => reads === count); }
    await page.getByRole('button', { name: '저장된 답변 확인', exact: true }).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
    assert.equal(writes, 1);
    await page.getByRole('button', { name: '저장된 답변 확인', exact: true }).click();
    await page.locator('.recommendedAnswer').waitFor();
    assert.equal(writes, 1); assert.equal(reads, 4);
    assert.deepEqual(await page.evaluate(() => window.seenAlerts), []);
    checks.push('transient read errors remain unknown; explicit GET restores saved success without another generation');

    for (const lost of ['network', 'empty', 'server-error-after-save']) {
      writes = 0; reads = 0;
      page = await scenario(async ({ method, route }) => {
        if (method === 'POST') {
          writes++;
          if (lost === 'network') { await route.abort('failed'); return null; }
          if (lost === 'empty') { await route.fulfill({ status: 200, body: '', contentType: 'application/json' }); return null; }
          return { status: 502, body: { error: '응답을 전달하지 못했습니다.' } };
        }
        reads++; return { body: payload('COMPLETED') };
      });
      await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
      await page.locator('.recommendedAnswer').waitFor();
      assert.equal(writes, 1); assert.equal(reads, 1);
      assert.deepEqual(await page.evaluate(() => window.seenAlerts), []);
      checks.push(`${lost}: recover saved success with GET, no extra POST or failure alert`);
    }

    writes = 0; reads = 0;
    page = await scenario(async ({ method }) => {
      if (method === 'POST') return ++writes === 1 ? { status: 502, body: { error: '생성을 완료하지 못했습니다. 다시 시도해 주세요.' } } : { body: payload('COMPLETED') };
      reads++; return { body: payload('AVAILABLE') };
    });
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(reads, 1); assert.equal(writes, 1);
    await page.getByRole('button', { name: '다시 시도' }).click();
    await page.locator('.recommendedAnswer').waitFor();
    assert.equal(await page.getByRole('alert').count(), 0); assert.equal(writes, 2);
    checks.push('confirmed failure stays an error; explicit retry clears it after saved success');

    writes = 0; reads = 0;
    page = await scenario(async ({ method, route }) => {
      if (method === 'POST') { writes++; await route.abort('failed'); return null; }
      reads++; return { body: payload(reads < 3 ? 'AVAILABLE' : 'COMPLETED') };
    });
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
    await page.getByRole('button', { name: '저장된 답변 확인', exact: true }).waitFor();
    assert.equal(await page.getByRole('alert').count(), 0);
    await page.getByRole('button', { name: '저장된 답변 확인', exact: true }).click();
    await page.getByRole('button', { name: '다시 시도' }).waitFor();
    assert.equal(writes, 1); assert.equal(reads, 2);
    checks.push('ambiguous response uses explicit read-only check before allowing generation retry');

    for (const status of [409, 429]) {
      writes = 0; reads = 0;
      page = await scenario(async ({ method }) => {
        if (method === 'POST') { writes++; return { status, body: { error: status === 409 ? '최신 원문에 결과를 저장하지 못했습니다. 새로고침 후 확인해 주세요.' : '요청이 많습니다. 잠시 후 다시 시도해 주세요.' } }; }
        reads++; return { body: payload('AVAILABLE') };
      });
      await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
      await page.getByRole('alert').waitFor();
      await page.clock.runFor(10000);
      assert.equal(writes, 1); assert.equal(reads, 0);
      if (status === 409) assert(await page.getByRole('button', { name: '다시 시도' }).isDisabled());
      if (status === 429) assert.equal(await page.getByText('요청 제한', { exact: true }).count(), 1);
      checks.push(`${status}: preserve save/source conflict or rate limit, no automatic generation`);
    }

    let releaseOld, oldStarted = false;
    const old = new Promise(resolve => { releaseOld = resolve; });
    page = await scenario(async ({ method, index }) => {
      if (method === 'POST' && index === 0) { oldStarted = true; await old; }
      return { body: payload('COMPLETED', index) };
    });
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click(); await until(() => oldStarted);
    await page.evaluate(() => window.showFixture(1));
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
    await page.locator('.recommendedAnswer').waitFor();
    releaseOld(); await delay(100);
    assert.equal(await page.locator('.recommendedAnswer').innerText(), answer(1).recommendedAnswer);
    assert.equal(await page.getByRole('alert').count(), 0);
    checks.push('question switch aborts old UI request; late result never replaces another question');

    writes = 0; reads = 0;
    page = await scenario(async ({ method }) => { if (method === 'POST') writes++; else reads++; return { body: payload('COMPLETED') }; }, { processing: true });
    await page.clock.runFor(3200); await page.locator('.recommendedAnswer').waitFor();
    assert.equal(writes, 0); assert.equal(reads, 1);
    checks.push('processing record resumes with GET only after refresh');

    writes = 0; reads = 0;
    page = await scenario(async ({ method }) => { if (method === 'POST') writes++; else reads++; return { body: payload('COMPLETED') }; }, { result: answer(0) });
    await page.locator('.recommendedAnswer').waitFor(); await page.reload(); await page.locator('.recommendedAnswer').waitFor();
    assert.equal(writes, 0); assert.equal(reads, 0);
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `${output}/after-recommendation-${width}.png`, fullPage: true });
    }
    checks.push('saved answer and paragraphs restore on refresh; all four widths fit');
    assert.equal(await page.getByText('저장됨', { exact: true }).count(), 1);
    assert.equal(await page.getByRole('heading', { name: '어떻게 개선되었나요?' }).count(), 0, 'legacy explanation without change evidence is omitted, not regenerated');
    checks.push('legacy saved result: saved badge, body/copy preserved, unverified explanation omitted, zero POST');

    writes = 0;
    page = await scenario(async () => { writes++; return { body: { ...payload('COMPLETED'), result: { recommendedAnswer: '잘못된 부분 응답' } } }; });
    await page.getByRole('button', { name: 'AI 추천 답변 받기' }).click();
    await page.getByRole('button', { name: '저장된 답변 확인', exact: true }).waitFor();
    assert.equal(await page.locator('.recommendedAnswer').count(), 0);
    assert.equal(await page.getByText('저장됨', { exact: true }).count(), 0);
    assert.equal(writes, 1);
    checks.push('malformed completion cannot show completed/saved or trigger another generation');

    const originalAnswer = '음... 저는 백엔드 개발 경험을 서비스에 적용하고 싶어서 지원했습니다.';
    const grounded = { recommendedAnswer: '저는 백엔드 개발 경험을 서비스에 적용하고 싶어서 지원했습니다.', improvements: [{ title: '간투어를 줄였어요', reason: '원문의 머뭇거림 표현을 제외하고 지원 이유를 전달했습니다.', beforeQuote: '음... 저는', afterQuote: '저는' }], missingDetails: ['관련 경험: 직접 적용한 경험이 있다면 맡은 역할과 실제 관찰한 변화를 설명해 보세요.'] };
    writes = 0;
    page = await scenario(async ({ method }) => { if (method === 'POST') writes++; return { body: payload('COMPLETED') }; }, { result: grounded, answer: originalAnswer });
    await page.getByText('저장됨', { exact: true }).waitFor();
    await page.getByRole('heading', { name: '어떻게 개선되었나요?' }).waitFor();
    assert.equal(await page.getByText('간투어를 줄였어요', { exact: true }).count(), 1);
    assert.equal(await page.getByText('관련 경험', { exact: true }).count(), 1);
    await page.getByText('변경된 표현 보기', { exact: true }).click();
    assert.equal(await page.locator('.recommendationEvidence dd').first().innerText(), '음... 저는');
    assert.equal(writes, 0);
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.screenshot({ path: `${output}/quality-recommendation-${width}.png`, fullPage: true });
    }
    checks.push('verified change evidence and explicit guide headings display at all four widths with no POST');
    const longResult = { recommendedAnswer: ('실제 경험의 문제와 수행 행동을 원문에 맞게 정리했습니다. '.repeat(30).trim() + '\n\n').repeat(2).trim(), improvements: [], missingDetails: ['작성할 경험: ' + '실제로 확인한 근거가 있다면 설명해 보세요. '.repeat(7).trim()] };
    page = await scenario(async () => { throw new Error('stored long answer must not fetch'); }, { result: longResult });
    await page.getByText('저장됨', { exact: true }).waitFor();
    assert.equal(await page.locator('.recommendedAnswer').innerText(), longResult.recommendedAnswer);
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await page.screenshot({ path: `${output}/quality-long-answer-390.png`, fullPage: true });
    checks.push('long stored paragraphs and guides remain complete and fit all four widths without a request');
  }
  assert.deepEqual(runtimeErrors, []);
  await fs.writeFile(`${output}/${baseline ? 'before' : 'after'}-request-trace.json`, JSON.stringify({ checks, network, runtimeErrors }, null, 2));
  console.log(JSON.stringify({ baseline, checks, network }));
} finally { await context?.close(); await browser.close(); }
