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
        if (req.method() === "POST") {
          state.refreshCalls++;
          if (state.refreshMode === "network") return route.abort("failed");
          if (state.refreshMode === "null") body = null;
          if (state.refreshMode === "invalid") body.expires = new Date(0).toISOString();
        }
      } else if (pathname === "/api/auth/csrf") {
        body = { csrfToken: "local-browser-check" };
      } else if (pathname === "/api/users/terms") {
        state.terms = false;
        await cookie();
      } else if (pathname === "/api/users/profile") {
        if (req.method() === "POST") {
          state.writes++;
          state.lastWrite = req.postDataJSON();
          await delay(state.saveDelay ?? 150);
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

  const { page, state } = await fixture({ width: 1440, height: 1000 });
  const editorReady = async () => {
    await page.getByRole('heading', { name: '마이페이지', exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('#profile-major')?.disabled);
  };
  const major = () => page.locator('#profile-major');
  const cta = () => page.getByRole('link', { name: '공고로 준비하기 →' });
  const leaveDialog = () => page.getByRole('dialog');
  const cancel = () => page.getByRole('button', { name: '계속 수정하기', exact: true }).click();
  const save = async () => {
    await page.getByRole('button', { name: '변경사항 저장', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#profile-settings button[type="submit"]')?.textContent === '변경사항 없음');
  };
  await page.goto(`${base}/profile-setup`);
  await editorReady();
  assert.equal(await page.getByRole('button', { name: '변경사항 없음' }).isDisabled(), true);
  await major().fill(' CS ');
  assert.equal(await page.getByRole('button', { name: '변경사항 없음' }).isDisabled(), true);
  await major().fill('draft');
  await cta().click();
  await leaveDialog().waitFor();
  assert.equal(new URL(page.url()).pathname, '/profile-setup');
  await cancel();
  assert.equal(await major().inputValue(), 'draft');
  await page.getByRole('link', { name: '대시보드', exact: true }).click();
  await leaveDialog().waitFor();
  await cancel();
  assert.equal(await major().inputValue(), 'draft');
  await cta().click();
  await page.keyboard.press('Escape');
  await leaveDialog().waitFor({ state: 'hidden' });
  assert.equal(await major().inputValue(), 'draft');
  // Native refresh warning: cancel keeps the form, accepting discards it.
  const reloadWarning = page.waitForEvent('dialog');
  const reload = page.reload().catch(() => null);
  const warning = await reloadWarning;
  assert.equal(warning.type(), 'beforeunload');
  await warning.dismiss();
  await reload;
  assert.equal(await major().inputValue(), 'draft');
  const acceptWarning = page.waitForEvent('dialog');
  const acceptedReload = page.reload();
  await (await acceptWarning).accept();
  await acceptedReload;
  await editorReady();
  assert.equal(await major().inputValue(), 'CS');
  let nativeDialogs = 0;
  const unexpectedDialog = async dialog => { nativeDialogs++; await dialog.dismiss(); };
  page.on('dialog', unexpectedDialog);
  await page.reload();
  await editorReady();
  assert.equal(nativeDialogs, 0);
  await major().fill('discard');
  const historyLength = await page.evaluate(() => history.length);
  await cta().click();
  await cancel();
  assert.equal(await page.evaluate(() => history.length), historyLength);
  await cta().click();
  await page.getByRole('button', { name: '저장하지 않고 나가기' }).click();
  await page.waitForURL('**/interview-prep/job-posting');
  assert.equal(await page.evaluate(() => history.length), historyLength + 1);
  await page.goBack();
  await editorReady();
  assert.equal(await major().inputValue(), 'CS');
  // Native Navigation API can cancel same-document traversals where cancelable.
  await page.evaluate(() => {
    window.__guardTraversals = [];
    window.navigation?.addEventListener('navigate', event => {
      if (event.navigationType === 'traverse') window.__guardTraversals.push({ cancelable: event.cancelable, sameDocument: event.destination.sameDocument });
    });
  });
  await major().fill('forward draft');
  await page.evaluate(() => history.forward());
  await leaveDialog().waitFor();
  await cancel();
  assert.equal(await major().inputValue(), 'forward draft');
  const traversal = await page.evaluate(() => window.__guardTraversals.at(-1));
  assert.deepEqual(traversal, { cancelable: true, sameDocument: true });
  // Browsers can make a repeated traversal non-cancelable as an anti-trapping
  // measure. Test each cancellation/approval with a fresh, genuine history.
  await major().fill('CS');
  for (const direction of ['back', 'forward']) {
    for (const approve of [false, true]) {
      const independent = await fixture({ width: 1440, height: 1000 });
      const historyPage = independent.page;
      await historyPage.goto(`${base}/interview-prep/job-posting`);
      await historyPage.getByRole('link', { name: '마이페이지로' }).click();
      await historyPage.waitForFunction(() => !document.querySelector('#profile-major')?.disabled);
      if (direction === 'forward') {
        await historyPage.getByRole('link', { name: '공고로 준비하기 →' }).click();
        await historyPage.waitForURL('**/interview-prep/job-posting');
        await historyPage.goBack();
        await historyPage.waitForFunction(() => !document.querySelector('#profile-major')?.disabled);
      }
      await historyPage.locator('#profile-major').fill('history draft');
      const length = await historyPage.evaluate(() => history.length);
      await historyPage.evaluate(direction => history[direction](), direction);
      await historyPage.getByRole('dialog').waitFor();
      if (approve) {
        await historyPage.getByRole('button', { name: '저장하지 않고 나가기' }).click();
        await historyPage.waitForURL('**/interview-prep/job-posting');
      } else {
        await historyPage.getByRole('button', { name: '계속 수정하기' }).click();
        assert.equal(await historyPage.locator('#profile-major').inputValue(), 'history draft');
        assert.equal(new URL(historyPage.url()).pathname, '/profile-setup');
      }
      assert.equal(await historyPage.evaluate(() => history.length), length);
      await independent.context.close();
    }
  }
  // Failed save remains dirty; DB success + failed refresh is no longer dirty.
  await major().fill('saved academic');
  state.saveStatus = 500;
  await page.getByRole('button', { name: '변경사항 저장', exact: true }).click();
  await page.locator('#profile-save-error').waitFor();
  await cta().click();
  await cancel();
  assert.equal(await major().inputValue(), 'saved academic');
  state.saveStatus = 200;
  state.refreshMode = 'null';
  await save();
  await page.getByText('설정은 저장되었지만 로그인 정보를 갱신하지 못했습니다. 페이지를 새로고침해 주세요.', { exact: true }).waitFor();
  await page.reload();
  await editorReady();
  assert.equal(nativeDialogs, 0);
  assert.equal(await major().inputValue(), 'saved academic');
  state.refreshMode = 'valid';
  state.saveDelay = 1200;
  await major().fill('saving');
  const writes = state.writes;
  await page.locator('#profile-settings').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await cta().click();
  await page.getByRole('heading', { name: '저장 중입니다.', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: '저장하지 않고 나가기' }).count(), 0);
  await page.getByRole('button', { name: '확인', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#profile-settings button[type="submit"]')?.textContent === '변경사항 없음');
  assert.equal(state.writes, writes + 1);
  state.saveDelay = 150;
  await page.setViewportSize({ width: 390, height: 844 });
  await major().fill('mobile draft');
  await cta().click();
  const box = await leaveDialog().boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844);
  assert.equal(await leaveDialog().evaluate(el => el.contains(document.activeElement)), true);
  const leaveColors = await page.getByRole('button', { name: '저장하지 않고 나가기' }).evaluate(el => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
  assert.notEqual(leaveColors.background, 'rgba(0, 0, 0, 0)');
  assert.notEqual(leaveColors.background, leaveColors.color);
  await page.screenshot({ path: path.join(output, 'mobile-leave-dialog.png') });
  await cancel();
  assert.equal(await major().inputValue(), 'mobile draft');
  await major().fill('saving');
  await cta().click();
  await page.waitForURL('**/interview-prep/job-posting');
  assert.equal(nativeDialogs, 0);
  page.off('dialog', unexpectedDialog);
  checks.push('dirty trim/revert, link cancel/Escape/confirm, reload cancel/confirm/clean, unmodified history length, genuine same-document forward/back cancel/confirm, failed save, failed session refresh, saving navigation and duplicate requests, mobile dialog/focus, clean navigation');
  console.log(JSON.stringify({ checks, screenshots: output }, null, 2));
} finally {
  await browser?.close();
  server.kill();
}
