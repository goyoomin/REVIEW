// User logs in directly in the visible browser. Credentials/cookies stay in memory.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const directory = path.resolve('artifacts/pdf-qa/live-path');
const target = JSON.parse(await fs.readFile(path.join(directory, 'owned-target.json'), 'utf8'));
const origin = 'http://localhost:3000';
const progress = async (stage, extra = {}) => fs.writeFile(path.join(directory, 'live-progress.json'), JSON.stringify({ stage, at: new Date().toISOString(), ...extra }));
const browser = await chromium.launch({ headless: false });
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
try {
  await page.goto(`${origin}/login`);
  await progress('waiting-for-user-login');
  console.log('Visible validation browser opened. Please log in normally. No credentials are logged.');
  const deadline = Date.now() + 15 * 60_000;
  let signedIn = false;
  while (Date.now() < deadline) {
    const session = await context.request.get(`${origin}/api/auth/session`);
    const data = session.ok() ? await session.json() : {};
    if (data.user?.id && data.user?.email) { signedIn = true; break; }
    await delay(1500);
  }
  if (!signedIn) throw new Error('Login was not completed');
  await progress('authenticated');
  console.log('User login detected; waiting for template validation readiness.');
  while (Date.now() < deadline) {
    try { await fs.access(path.join(directory, 'ready-to-download')); break; } catch { await delay(1000); }
  }
  const probe = await context.request.get(origin + target.pdfPath + '?template=layout-v3');
  await progress('pdf-api-probe', { status: probe.status(), template: probe.headers()['x-review-pdf-template'] });
  console.log(JSON.stringify({ authenticatedPdfProbe: probe.status(), template: probe.headers()['x-review-pdf-template'] }));
  const navigation = await page.goto(origin + target.path);
  await progress('detail-loaded', { status: navigation?.status(), path: new URL(page.url()).pathname.replace(/[a-f0-9]{24}/g, '[owned-id]') });
  console.log(JSON.stringify({ detailStatus: navigation?.status(), currentPath: new URL(page.url()).pathname.replace(/[a-f0-9]{24}/g, '[owned-id]') }));
  await page.screenshot({ path: path.join(directory, 'before-download-click.png'), fullPage: true });
  const button = page.getByRole('button', { name: 'PDF 다운로드', exact: true });
  await button.waitFor({ timeout: 60_000 });
  const responsePromise = page.waitForResponse(response => response.url().includes(target.pdfPath) && response.request().method() === 'GET');
  const downloadPromise = page.waitForEvent('download');
  await button.click();
  await progress('download-clicked');
  const [response, download] = await Promise.all([responsePromise, downloadPromise]);
  const output = path.join(directory, 'actual-button-download.pdf');
  await download.saveAs(output);
  const bytes = await fs.readFile(output);
  const headers = response.headers();
  const evidence = { origin, status: response.status(), requestPath: target.pdfPath.replace(/\/records\/[^/]+\//, '/records/[owned-id]/'), requestedTemplate: new URL(response.url()).searchParams.get('template'), filename: download.suggestedFilename(), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), responseTemplate: headers['x-review-pdf-template'], responseHash: headers['x-review-pdf-sha256'], cacheControl: headers['cache-control'], contentType: headers['content-type'] };
  if (!response.ok() || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Download was not a PDF');
  if (evidence.responseHash && evidence.responseHash !== evidence.sha256) throw new Error('Response/download hashes differ');
  await fs.writeFile(path.join(directory, 'actual-button-download-audit.json'), JSON.stringify(evidence, null, 2));
  await page.screenshot({ path: path.join(directory, 'actual-result-page.png'), fullPage: true });
  const anonymous = await browser.newContext();
  const denied = await anonymous.request.get(origin + target.pdfPath);
  if (denied.status() !== 401) throw new Error('Anonymous download was not denied');
  await anonymous.close();
  await progress('verified', { bytes: bytes.length, sha256: evidence.sha256, template: evidence.responseTemplate });
  console.log(JSON.stringify({ ...evidence, anonymousStatus: denied.status() }));
} catch (error) {
  await page.screenshot({ path: path.join(directory, 'download-failure.png'), fullPage: true }).catch(() => {});
  await progress('failed', { error: error.name, message: String(error.message).replace(/[a-f0-9]{24}/g, '[owned-id]').slice(0, 650) });
  console.error('Live download validation failed:', error.name, String(error.message).replace(/[a-f0-9]{24}/g, '[owned-id]').slice(0, 650));
  process.exitCode = 1;
} finally { await browser.close(); }
