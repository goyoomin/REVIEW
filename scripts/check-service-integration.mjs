// Run after next build. Isolated HTTP fixtures and signed local cookies only;
// the application cannot reach the user's MongoDB or OAuth providers.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { encode } from "next-auth/jwt";

const portServer = net.createServer();
await new Promise((resolve) => portServer.listen(0, "127.0.0.1", resolve));
const port = portServer.address().port;
await new Promise((resolve) => portServer.close(resolve));
const base = `http://127.0.0.1:${port}`;
const secret = "review-onboarding-local-browser-check";
const output = await mkdtemp(path.join(os.tmpdir(), "review-onboarding-check-"));
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env, NEXTAUTH_URL: base, NEXTAUTH_SECRET: secret,
    MONGODB_URI: "mongodb://127.0.0.1:1/ONBOARDING_CHECK", MONGODB_DB_NAME: "ONBOARDING_CHECK",
    GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", KAKAO_CLIENT_ID: "", KAKAO_CLIENT_SECRET: "",
    AUTH_KAKAO_ID: "", AUTH_KAKAO_SECRET: "", NAVER_CLIENT_ID: "", NAVER_CLIENT_SECRET: "",
  },
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk; });
server.stderr.on("data", (chunk) => { serverOutput += chunk; });
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (server.exitCode !== null) throw new Error(`Local server exited: ${serverOutput}`);
    try { ready = (await fetch(`${base}/login`)).ok; } catch { /* Wait for local start. */ }
    if (ready) break;
    await delay(250);
  }
  assert.equal(ready, true, "local production server starts");
  browser = await chromium.launch({ headless: true });
  const checks = [];

  async function fixture(viewport, terms = false) {
    const context = await browser.newContext({ viewport });
    const state = { completed: true, terms, profileReads: 0, refreshMode: "valid", refreshCalls: 0, saveStatus: 200, saveOk: true, getStatus: 200, writes: 0, profile: { job: "backend", level: "new", concerns: ["structure"], jobDetail: "node", targetCompany: "Example", educationLevel: "university", graduationStatus: "expected", major: "CS" } };
    Object.assign(state, { signedOut: false, resumeName: '프로젝트경험과 지원동기를 정리한 한글 이력서 ' + 'LongUnbrokenFileName'.repeat(10) + '.pdf', deletes: 0 });
    const flags = () => ({ onboardingCompleted: state.completed, requiresTermsAcceptance: state.terms });
    async function cookie() {
      const value = await encode({ secret, token: { userId: "0123456789abcdef01234567", ...flags() } });
      await context.addCookies([{ name: "next-auth.session-token", value, url: base, httpOnly: true, sameSite: "Lax" }]);
    }
    await cookie();
    await context.route(`${base}/api/**`, async (route) => {
      const req = route.request();
      const pathname = new URL(req.url()).pathname;
      let status = 200;
      let body = { ok: true, totalCount: 11, avgScore: 65, measuredCount: 9, records: [], profile: state.profile };
      if (pathname === "/api/auth/session") {
        body = { user: { id: "0123456789abcdef01234567", name: "검증용 프로필", email: null, image: null }, expires: new Date(Date.now() + 3600000).toISOString(), ...flags() };
        if (state.signedOut) body = null;
        if (req.method() === "POST") {
          state.refreshCalls++;
          if (state.refreshMode === "network") return route.abort("failed");
          if (state.refreshMode === "null") body = null;
          if (state.refreshMode === "invalid") body.expires = new Date(0).toISOString();
        }
      } else if (pathname === "/api/auth/csrf") {
        body = { csrfToken: "local-browser-check" };
      } else if (pathname === "/api/auth/signout") {
        state.signedOut = true;
        await context.clearCookies();
        body = { url: base + '/' };
      } else if (pathname === "/api/users/resume") {
        if (req.method() === 'DELETE') { state.deletes++; body = { ok: true }; }
        else body = { ok: true, resumes: [{ id: 'resume-fixture', fileName: state.resumeName, size: 1024, mimeType: 'application/pdf', uploadedAt: '2026-10-01' }] };
      } else if (pathname === "/api/records") {
        body = [];
      } else if (pathname === "/api/jobs") {
        body = { jobs: [], totalCount: 0, provider: 'unified' };
      } else if (pathname === "/api/auth/providers") {
        body = {};
      } else if (pathname === "/api/users/terms") {
        state.terms = false;
        await cookie();
      } else if (pathname === "/api/users/profile") {
        if (req.method() === "POST") {
          state.writes++;
          state.lastWrite = req.postDataJSON();
          await delay(150);
          status = state.saveStatus;
          if (status === 200 && state.saveOk) {
            state.profile = { ...state.profile, ...req.postDataJSON() };
            state.completed = true;
            await cookie();
          }
        } else { state.profileReads++; status = state.getStatus; }
        body = status === 200 && state.saveOk ? { ok: true, profile: state.profile, ...flags() } : { ok: false, error: "isolated failure" };
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return { context, page, state };
  }

  const desktop = await fixture({ width: 1440, height: 1000 });
  const { page, state } = desktop;
  const baseline = process.env.REVIEW_WRAP_BASELINE === '1';
  const wrapMeasurements = [];
  await page.goto(`${base}/resume`);
  await page.getByRole('button', { name: '삭제', exact: true }).waitFor();
  await page.locator('input[type="file"]').setInputFiles({ name: state.resumeName, mimeType: 'application/pdf', buffer: Buffer.from('isolated test; never uploaded') });
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const selected = page.getByText(`${state.resumeName} · 1 KB`, { exact: true });
    const leaf = await selected.count() ? selected : page.locator('div').filter({ hasText: new RegExp('^' + state.resumeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' ·') }).last();
    const fileMetrics = await leaf.evaluate(el => ({ wordBreak: getComputedStyle(el).wordBreak, overflowWrap: getComputedStyle(el).overflowWrap, fits: el.scrollWidth <= el.clientWidth + 1 }));
    await page.getByRole('button', { name: '삭제', exact: true }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.waitFor();
    const dialogMetrics = await page.locator('#resume-delete-description').evaluate(el => ({ wordBreak: getComputedStyle(el).wordBreak, overflowWrap: getComputedStyle(el).overflowWrap, fits: el.scrollWidth <= el.clientWidth + 1 }));
    wrapMeasurements.push({ width, file: fileMetrics, dialog: dialogMetrics });
    if (baseline) {
      assert.equal(fileMetrics.wordBreak, 'break-all');
      assert.equal(dialogMetrics.wordBreak, 'break-all');
    } else {
      for (const metrics of [fileMetrics, dialogMetrics]) {
        assert.equal(metrics.wordBreak, 'keep-all');
        assert.equal(metrics.overflowWrap, 'anywhere');
        assert.equal(metrics.fits, true);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const confirm = dialog.getByRole('button', { name: '삭제하기', exact: true });
      assert.equal(await confirm.isVisible(), true);
      const bounds = await confirm.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 1000, 'dialog action stays on screen');
    }
    if (width === 390) await page.screenshot({ path: path.join(output, baseline ? 'resume-before.png' : 'resume-after.png') });
    await dialog.getByRole('button', { name: '취소', exact: true }).click();
  }
  assert.equal(state.deletes, 0, 'inspection never deletes even isolated fixture resumes');
  if (!baseline) {
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const pathname of ['/', '/login', '/signup', '/main', '/profile-setup', '/jobs', '/record/upload/step1']) {
        const response = await page.goto(base + pathname);
        assert.equal(response.ok(), true, `${pathname} responds at ${width}`);
        await page.waitForTimeout(120);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${pathname} fits ${width}`);
      }
    }
    await page.goto(`${base}/main`);
    await page.locator('summary[aria-label="검증용 프로필 계정 메뉴"]').click();
    await page.getByRole('button', { name: '로그아웃', exact: true }).click();
    await page.waitForURL(base + '/');
    assert.equal(state.signedOut, true);
    await page.goto(`${base}/profile-setup`);
    await page.waitForURL(/\/login\?callbackUrl=/);
    checks.push('four-width public/auth/dashboard/profile/jobs/upload page access and horizontal bounds; mocked logout and real proxy protection after cookie removal');
  }
  checks.push('selected long Korean/ASCII filename and deletion dialog computed wrapping at 1440/1024/768/390; no fixture deletion');
  console.log(JSON.stringify({ baseline, checks, wrapMeasurements, screenshots: output }, null, 2));
} finally { await browser?.close(); server.kill(); }
