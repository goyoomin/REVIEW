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
        body = { user: state.user ?? { id: "0123456789abcdef01234567", name: "검증용 프로필", email: null, image: null }, expires: new Date(Date.now() + 3600000).toISOString(), ...flags() };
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

  const { context, page, state } = await fixture({ width: 1440, height: 1000 });
  const id = '0123456789abcdef01234567';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS1cAAAAASUVORK5CYII=', 'base64');
  await context.route('https://images.fixture.test/**', route => route.fulfill(route.request().url().includes('broken') ? { status: 404, body: '' } : { status: 200, contentType: 'image/png', body: png }));
  await context.route(`${base}/fixture-avatar.png`, route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
  const accountReady = async () => {
    await page.getByRole('heading', { name: '마이페이지', exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('#profile-major')?.disabled);
  };
  const cases = [
    { name: '이메일 사용자', email: 'email@example.com', label: 'email@example.com' },
    { name: '구글 사용자', email: 'google@example.com', label: 'google@example.com', image: 'https://images.fixture.test/google.png' },
    { name: '카카오 이름', email: `kakao-${'a'.repeat(64)}@internal.review.invalid`, label: '카카오 계정' },
    { name: '네이버 이름', email: `naver-${'b'.repeat(64)}@internal.review.invalid`, label: '네이버 계정', image: 'https://images.fixture.test/naver.png' },
    { name: null, email: `kakao-${'a'.repeat(64)}@internal.review.invalid`, label: '카카오 계정', expectedName: '카카오 사용자' },
    { name: null, email: `naver-${'b'.repeat(64)}@internal.review.invalid`, label: '네이버 계정', expectedName: '네이버 사용자' },
    { name: null, email: 'fallback@example.com', label: 'fallback@example.com', expectedName: 'fallback' },
    { name: null, email: null, label: '', expectedName: '면접자' },
    { name: '사진 오류 사용자', email: 'error@example.com', label: 'error@example.com', image: 'https://images.fixture.test/broken.png', broken: true },
    { name: '잘못된 사진', email: 'invalid@example.com', label: 'invalid@example.com', image: 'javascript:alert(1)', broken: true },
    { name: '기존 로컬 사진', email: 'local@example.com', label: 'local@example.com', image: '/fixture-avatar.png' },
  ];
  for (const account of cases) {
    state.user = { id, ...account, image: account.image ?? null };
    await page.goto(`${base}/profile-setup`);
    await accountReady();
    const expected = account.expectedName ?? account.name;
    assert.equal(await page.locator('#profile-name').textContent(), expected);
    const accountRegion = page.getByRole('region', { name: '계정 정보', exact: true });
    assert.equal(await accountRegion.locator('p').textContent(), account.label);
    const header = page.locator('header').first();
    await header.getByLabel(`${expected} 계정 메뉴`, { exact: true }).click();
    assert.ok((await header.textContent()).includes(expected));
    if (account.label) assert.ok((await header.textContent()).includes(account.label));
    assert.equal((await page.locator('body').innerText()).includes('internal.review.invalid'), false);
    await header.getByLabel(`${expected} 계정 메뉴`, { exact: true }).click();
    if (account.image && !account.broken) {
      await page.waitForFunction(() => [...document.querySelectorAll('img[alt$="프로필 사진"]')].length === 2 && [...document.querySelectorAll('img[alt$="프로필 사진"]')].every(img => img.complete && img.naturalWidth > 0));
      const images = await page.locator('img[alt$="프로필 사진"]').evaluateAll(els => els.map(el => ({ src: el.src, fit: getComputedStyle(el).objectFit })));
      assert.equal(images[0].src, images[1].src);
      assert.ok(images.every(img => img.fit === 'cover'));
    } else {
      await page.waitForFunction(label => [...document.querySelectorAll('svg[role="img"]')].filter(el => el.getAttribute('aria-label') === label).length === 2, `${expected}님의 기본 아바타`);
      assert.equal(await page.getByRole('img', { name: `${expected}님의 기본 아바타`, exact: true }).count(), 2);
      const avatars = await page.getByRole('img', { name: `${expected}님의 기본 아바타`, exact: true }).evaluateAll(els => els.map(el => ({ background: getComputedStyle(el.parentElement).backgroundColor, color: getComputedStyle(el.parentElement).color, radius: getComputedStyle(el.parentElement).borderRadius })));
      assert.deepEqual(avatars[0], avatars[1]);
      assert.equal(avatars[0].radius, '50%');
    }
    assert.equal(await page.getByRole('button', { name: '변경사항 없음', exact: true }).isDisabled(), true);
  }
  // A session-only account display update must leave the profile draft intact.
  state.user = { id, name: '변경 전 이름', email: 'same@example.com', image: 'https://images.fixture.test/broken.png' };
  await page.reload();
  await accountReady();
  await page.locator('#profile-major').fill('unsaved academic draft');
  state.user = { ...state.user, name: '갱신된 이름', image: 'https://images.fixture.test/updated.png' };
  const refreshed = page.waitForResponse(response => response.url().endsWith('/api/auth/session'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await refreshed;
  await page.getByRole('heading', { name: '갱신된 이름', exact: true }).waitFor();
  assert.equal(await page.locator('#profile-major').inputValue(), 'unsaved academic draft');
  await page.waitForFunction(() => [...document.querySelectorAll('img[alt$="프로필 사진"]')].length === 2 && [...document.querySelectorAll('img[alt$="프로필 사진"]')].every(img => img.complete && img.naturalWidth > 0));
  await page.getByRole('button', { name: '준비 정보 수정', exact: true }).click();
  assert.equal(await page.locator('#profile-job').evaluate(el => el === document.activeElement), true);
  assert.equal(await page.getByRole('dialog').isVisible(), false);
  assert.equal(await page.locator('#profile-major').inputValue(), 'unsaved academic draft');
  await page.getByRole('link', { name: '공고로 준비하기 →' }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: '계속 수정하기', exact: true }).click();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const header = page.locator('header').first();
    await header.getByLabel('갱신된 이름 계정 메뉴', { exact: true }).click();
    await header.getByRole('button', { name: '로그아웃', exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, `account-${width}.png`), fullPage: true });
    await header.getByLabel('갱신된 이름 계정 메뉴', { exact: true }).click();
  }
  checks.push('email/google/kakao/naver, missing names/email, internal address suppression, valid/missing/broken/malformed photos, matching page/header name and avatar, session photo recovery with draft preserved, edit shortcut focus, leave protection, desktop/tablet/mobile menu and layout');
  console.log(JSON.stringify({ checks, screenshots: output }, null, 2));
} finally {
  await browser?.close();
  server.kill();
}
