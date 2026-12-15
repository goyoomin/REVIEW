// Actual client component + CSS, isolated HTTP/PDF fixtures. No DB/OAuth/AI calls.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const directory = path.resolve(process.argv[2] || 'artifacts/pdf-qa');
const template = (await fs.readFile('lib/pdf/report-version.ts', 'utf8')).match(/INTERVIEW_REPORT_TEMPLATE_VERSION = "([^"]+)"/)?.[1];
assert.ok(template);
const pdf = await fs.readFile(path.join(directory, 'complete.pdf'));
const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));
const filename = manifest.find(item => item.name === 'complete').fileName;
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import DownloadPdfButton from './app/interview-results/[id]/DownloadPdfButton'; import styles from './app/interview-results/[id]/detail-layout.module.css'; createRoot(document.getElementById('root')).render(<main className={styles.page}><header className={styles.header}><div className={styles.titleRow}><div><h1 className={styles.title}>면접 분석 리포트</h1><p className={styles.recordTitle}>격리된 다운로드 검증용 면접 기록</p></div><div className={styles.headerActions}><DownloadPdfButton recordId="2123456789abcdef01234567" /></div></div></header></main>);`, resolveDir: process.cwd(), loader: 'tsx' },
  outfile: path.join(directory, 'button-fixture.js'), bundle: true, write: false, minify: true, format: 'iife', platform: 'browser', define: { 'process.env.NODE_ENV': '"production"' },
});
const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
await fs.writeFile(path.join(directory, 'button-fixture.css'), css);
const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}h1,p{margin:0}body{margin:24px;font-family:Arial,sans-serif;background:#f4f7f6}button{font:inherit}${css}</style><div id="root"></div><script>${js}</script></html>`;
const browser = await chromium.launch({ headless: true });
const checks = [];
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
    const state = { requests: 0, kind: 'pdf', downloads: 0 };
    await context.route('http://pdf-check.test/**', async route => {
      if (new URL(route.request().url()).pathname === '/report') return route.fulfill({ contentType: 'text/html', body: html });
      state.requests++;
      assert.equal(new URL(route.request().url()).searchParams.get('template'), template);
      await delay(500);
      if (state.kind === 'network') return route.abort('failed');
      if (state.kind === 'pdf' || state.kind === 'old-template') return route.fulfill({ contentType: 'application/pdf', headers: { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`, 'X-REVIEW-PDF-Template': state.kind === 'old-template' ? 'layout-v1' : template }, body: pdf });
      if (state.kind === 'fake-pdf') return route.fulfill({ contentType: 'application/pdf', headers: { 'X-REVIEW-PDF-Template': template }, body: '<html>not a PDF</html>' });
      if (state.kind === 'empty') return route.fulfill({ contentType: 'application/pdf', headers: { 'X-REVIEW-PDF-Template': template }, body: '' });
      if (state.kind === 'html') return route.fulfill({ contentType: 'text/html', body: '<html>login</html>' });
      return route.fulfill({ status: Number(state.kind), contentType: 'application/json', body: '{"ok":false}' });
    });
    const page = await context.newPage();
    page.on('download', () => state.downloads++);
    await page.goto('http://pdf-check.test/report');
    await page.getByRole('button', { name: 'PDF 다운로드', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.compatMode), 'CSS1Compat');
    assert.equal(await page.locator('button').evaluate(button => getComputedStyle(button).display), 'inline-flex', 'the actual button layout is applied');
    const downloadPromise = page.waitForEvent('download');
    await page.evaluate(() => { const button = document.querySelector('button'); button.click(); button.click(); });
    assert.equal(await page.getByRole('button', { name: 'PDF 생성 중...', exact: true }).isDisabled(), true);
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), filename);
    const target = path.join(directory, `download-${width}.pdf`);
    await download.saveAs(target);
    assert.deepEqual(await fs.readFile(target), pdf);
    assert.equal(state.requests, 1, 'synchronous duplicate clicks start only one request');
    await page.getByRole('button', { name: 'PDF 다운로드', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: path.join(directory, `download-button-${width}.png`) });
    const failures = {
      '401': '로그인이 만료되었습니다. 다시 로그인한 뒤 다운로드해 주세요.',
      '403': '이 면접 기록을 다운로드할 권한이 없습니다.',
      '404': '면접 기록을 찾을 수 없습니다. 기록 목록을 확인해 주세요.',
      '429': 'PDF 다운로드 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
      '500': 'PDF를 생성하지 못했습니다. 다시 시도해 주세요.',
      html: 'PDF 대신 다른 응답이 도착했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.',
      'fake-pdf': 'PDF 파일을 정상적으로 받지 못했습니다. 다시 시도해 주세요.',
      empty: 'PDF 파일을 정상적으로 받지 못했습니다. 다시 시도해 주세요.',
      network: '네트워크 연결을 확인한 뒤 다시 다운로드해 주세요.',
      'old-template': '보고서 버전이 변경되었습니다. 페이지를 새로고침한 뒤 다시 다운로드해 주세요.',
    };
    const diagnostics = [];
    page.on('console', message => { if (message.text().startsWith('[interview-pdf] Download failed')) diagnostics.push(message.text()); });
    for (const [kind, message] of Object.entries(failures)) {
      state.kind = kind;
      await page.getByRole('button', { name: 'PDF 다운로드', exact: true }).click();
      await page.getByRole('alert').waitFor();
      assert.equal(await page.getByRole('alert').textContent(), message);
      assert.equal(state.downloads, 1, `${kind} never downloads an error document`);
    }
    assert.equal(diagnostics.length, Object.keys(failures).length);
    assert.ok(diagnostics.every(message => !message.includes('2123456789abcdef01234567') && !message.includes('/api/')));
    state.kind = 'pdf';
    const retry = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PDF 다운로드', exact: true }).click();
    await retry;
    assert.equal(await page.getByRole('alert').count(), 0);
    checks.push(`${width}px: actual button/CSS, loading, duplicate prevention, filename/bytes, download, HTTP/HTML/invalid/empty/network rejection and retry`);
    await context.close();
  }
  console.log(JSON.stringify({ checks, output: directory }, null, 2));
} finally { await browser.close(); }
