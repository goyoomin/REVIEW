// Renders the actual server component with isolated data, no DB/AI/Blob calls.
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const result = await build({
  stdin: { contents: 'export { default as Component } from "./app/interview-results/[id]/NextPracticePlan"; export { buildNextPracticePlan } from "./lib/next-interview-practice";', resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', external: ['react', 'react/jsx-runtime'],
  plugins: [{ name: 'fixture-only', setup(build) {
    build.onResolve({ filter: /\.module\.css$/ }, args => ({ path: args.path, namespace: 'css-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ contents: 'export default new Proxy({}, { get: (_, key) => key });', loader: 'js' }));
    build.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'link', namespace: 'link-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'link-stub' }, () => ({ contents: 'import React from "react"; export default function Link({children,prefetch,...props}) {return React.createElement("a",props,children)}', loader: 'js' }));
  } }],
});
const fixtureModule = { exports: {} };
new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, fixtureModule, fixtureModule.exports);
const { Component, buildNextPracticePlan } = fixtureModule.exports;
const scores = { relevance: 40, structure: 66, specificity: 51, delivery: 75, fluency: 82, speakingPace: 90 };
const record = { resultAnalysis: { competencyScores: scores, improvements: ['질문 적합도: 질문에서 요구한 역할과 경험을 먼저 연결해 주세요.', '[구체성] 본인의 행동과 결과를 구체적으로 설명해 주세요. ' + '프로젝트에서 담당한 역할과 실제 결과를 확인해 보세요. '.repeat(25)] }, analysis: { speakingSpeed: { spm: 297 } } };
const css = fs.readFileSync('app/interview-results/[id]/detail-layout.module.css', 'utf8');
const createHtml = status => {
  const plan = buildNextPracticePlan(record, { analysisStatus: status, competencyScores: scores });
  const html = renderToStaticMarkup(React.createElement(Component, { plan }));
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#f5f7f6;font-family:Arial,"Malgun Gothic",sans-serif}h2,h3,p{margin:0}a{text-decoration:none}main{max-width:1200px;margin:24px auto;padding:0 16px} ${css}</style><main class="page"><div class="overview"><section class="section"><h2>면접 핵심 피드백</h2><p>격리된 예시 데이터 · 실제 분석 기록이 아닙니다.</p></section>${html}<section class="section"><h2>역량 분석</h2><ul class="metricList">${Object.keys(scores).map(key=>`<li id="competency-${key}">${key}</li>`).join('')}</ul></section><section class="section"><h2 id="overview-checklist">다음 면접 체크리스트</h2><p>기존 상세 연습 방법 위치</p></section></div></main>`;
};
let browser;
const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if (req.url.startsWith('/record/')) return res.end('<h1>Existing practice route contract fixture</h1>');
  res.end(createHtml(req.url.includes('processing') ? 'PROCESSING' : req.url.includes('partial') ? 'PARTIAL' : 'COMPLETED'));
});
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  const evidence = [];
  fs.mkdirSync('artifacts/pdf-qa/next-practice', { recursive: true });
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(origin);
    assert.equal(await page.locator('.practiceTask').count(), 2);
    await page.screenshot({ path: `artifacts/pdf-qa/next-practice/plan-${width}.png`, fullPage: true });
    await page.locator('.practiceTask details').last().evaluate(element => { element.open = true; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const columns = await page.locator('.practiceGrid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    assert.equal(columns, width <= 800 ? 1 : 2);
    await page.screenshot({ path: `artifacts/pdf-qa/next-practice/long-feedback-${width}.png`, fullPage: true });
    await page.getByRole('link', { name: '상세 분석 보기 →', exact: true }).first().click();
    assert.equal(new URL(page.url()).hash, '#competency-relevance');
    await page.getByRole('link', { name: '전체 연습 방법 보기 →', exact: true }).click();
    assert.equal(new URL(page.url()).hash, '#overview-checklist');
    evidence.push({ width, columns, noHorizontalOverflow: true, detailAndChecklistAnchors: true });
  }
  await page.goto(origin + '/partial');
  assert.equal(await page.locator('.practiceTask').count(), 2);
  assert(await page.getByText('부분 완료된 분석에서', { exact: false }).isVisible());
  await page.goto(origin + '/processing');
  assert.equal(await page.locator('.practiceTask').count(), 0);
  await page.getByRole('link', { name: '다시 면접 연습하기', exact: true }).click();
  assert.equal(new URL(page.url()).pathname, '/record/upload');
  const report = { browser: await browser.version(), scope: 'actual server component and CSS; fixture navigation, no authentication/DB/model execution', evidence, partialAndProcessing: true, uploadNavigation: true };
  fs.writeFileSync('artifacts/pdf-qa/next-practice/browser-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
