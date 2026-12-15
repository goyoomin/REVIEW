// Isolated actual-page rendering: no authentication, DB, storage or model calls.
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { render } = require('../tests/result-page-usability.test.js');
const { reportFixture } = require('../tests/helpers/pdf-fixtures');
const css = fs.readFileSync('app/interview-results/[id]/detail-layout.module.css', 'utf8') + fs.readFileSync('app/interview-results/[id]/score-summary.module.css', 'utf8');
const output = 'artifacts/result-usability';
fs.mkdirSync(output, { recursive: true });
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const record = reportFixture();
    if (url.searchParams.has('single')) record.qaPairs = record.qaPairs.slice(0, 1);
    if (url.searchParams.has('failed')) record.analysisStatus = 'FAILED';
    if (url.searchParams.has('legacy')) { delete record.resultAnalysis; delete record.analysisStatus; }
    const content = await render(url.searchParams.get('tab') || 'summary', record);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#f5f7f6;font-family:Arial,"Malgun Gothic",sans-serif}main{max-width:1280px;margin:auto;padding:16px}p,h1,h2,h3{margin:0}a{color:#176b4d;text-decoration:none}button{font:inherit} ${css}</style>${content}`);
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
    const results = [];
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const tab of ['summary', 'questions', 'speech', 'source', 'trend']) {
        await page.goto(`${origin}/?tab=${tab}`);
        await page.locator('details').evaluateAll(items => items.forEach(item => { item.open = true; }));
        const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        assert(noOverflow, `${tab} overflows at ${width}`);
        assert.equal(await page.locator('nav[aria-label="면접 결과 상세"] a').count(), 5);
        await page.screenshot({ path: `${output}/${tab}-${width}.png`, fullPage: true });
        results.push({ tab, width, noOverflow });
      }
    }
    for (const scenario of ['single', 'failed', 'legacy']) {
      await page.goto(`${origin}/?tab=questions&${scenario}=1`);
      assert(await page.locator('main').innerText());
    }
    const report = { scope: 'actual page SSR and module CSS with isolated data; no hydration/auth/DB or real media playback', results, scenarios: ['single', 'failed', 'legacy'] };
    fs.writeFileSync(`${output}/browser.json`, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally {
    await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
