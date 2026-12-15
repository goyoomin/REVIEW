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
  await page.goto(`${base}/profile-setup`);
  await page.getByRole("heading", { name: "면접 준비 설정", exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#profile-target')?.disabled);
  assert.deepEqual(await page.locator('main h2').allTextContents(), ["계정 정보", "검증용 프로필", "나의 면접 활동", "면접 준비 설정", "나의 맞춤 면접 연습", "채용공고 기반 면접 준비"]);
  assert.equal(await page.getByRole('button', { name: '변경사항 없음' }).isDisabled(), true);
  await page.getByRole('button', { name: '준비 정보 수정', exact: true }).click();
  assert.equal(await page.locator('#profile-job').evaluate(el => el === document.activeElement), true);
  await page.locator('#profile-job').selectOption('frontend');
  assert.equal(await page.locator('#profile-job-detail').inputValue(), '');
  await page.locator('#profile-job-detail').selectOption('react');
  await page.locator('#profile-level').selectOption('mid');
  await page.locator('#profile-target').fill('Updated target');
  await page.locator('button[aria-pressed="false"]').first().click();
  state.saveStatus = 500;
  await page.getByRole('button', { name: '변경사항 저장', exact: true }).click();
  await page.locator('#profile-save-error').waitFor();
  await page.getByRole('button', { name: '변경사항 저장', exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#profile-settings button[type="submit"]')?.disabled);
  assert.equal(await page.locator('#profile-target').inputValue(), 'Updated target');
  assert.equal(await page.locator('[role="status"][data-saved="true"]').count(), 0);
  state.saveStatus = 200;
  state.saveOk = false;
  await page.getByRole('button', { name: '변경사항 저장', exact: true }).click();
  await page.locator('#profile-save-error').waitFor();
  await page.waitForFunction(() => !document.querySelector('#profile-settings button[type="submit"]')?.disabled);
  assert.equal(state.writes, 2);
  state.saveOk = true;
  await page.locator('#profile-settings').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await page.locator('[role="status"][data-saved="true"]').waitFor();
  assert.equal(state.writes, 3);
  assert.equal(state.profile.educationLevel, 'university');
  assert.equal(state.profile.major, 'CS');
  assert.equal(state.completed, true);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#profile-target')?.value === 'Updated target');
  assert.equal(await page.locator('#profile-job').inputValue(), 'frontend');
  assert.equal(await page.locator('#profile-job-detail').inputValue(), 'react');
  assert.equal(await page.locator('#profile-level').inputValue(), 'mid');
  assert.equal(await page.getByRole('button', { name: '변경사항 없음' }).isDisabled(), true);
  assert.equal(await page.getByRole('link', { name: '공고로 준비하기 →' }).getAttribute('href'), '/interview-prep/job-posting');

  async function saveProfile() {
    await page.getByRole('button', { name: '변경사항 저장', exact: true }).click();
    await page.locator('[role="status"][data-saved="true"]').waitFor();
    await page.waitForFunction(() => document.querySelector('#profile-settings button[type="submit"]')?.textContent === '변경사항 없음');
  }
  assert.equal(await page.locator('#profile-education').inputValue(), 'university');
  assert.equal(await page.locator('#profile-graduation').inputValue(), 'expected');
  assert.equal(await page.locator('#profile-major').inputValue(), 'CS');
  assert.equal(await page.locator('#profile-major').getAttribute('maxlength'), '100');
  await page.locator('#profile-major').fill('전공 수정');
  assert.equal(await page.getByRole('button', { name: '변경사항 저장', exact: true }).isEnabled(), true);
  await page.locator('#profile-major').fill('CS');
  assert.equal(await page.getByRole('button', { name: '변경사항 없음', exact: true }).isDisabled(), true);
  const otherProfile = { job: state.profile.job, level: state.profile.level, jobDetail: state.profile.jobDetail, concerns: [...state.profile.concerns], targetCompany: state.profile.targetCompany };
  await page.locator('#profile-major').fill('수학');
  // A normal same-owner session refetch must not overwrite the unsaved major.
  const reads = state.profileReads;
  const sessionResponse = page.waitForResponse(response => response.url().endsWith('/api/auth/session'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sessionResponse;
  assert.equal(await page.locator('#profile-major').inputValue(), '수학');
  assert.equal(state.profileReads, reads);
  state.saveStatus = 500;
  await page.getByRole('button', { name: '변경사항 저장', exact: true }).click();
  await page.locator('#profile-save-error').waitFor();
  await page.waitForFunction(() => !document.querySelector('#profile-settings button[type="submit"]')?.disabled);
  assert.equal(await page.locator('#profile-major').inputValue(), '수학');
  assert.equal(state.profile.major, 'CS');
  state.saveStatus = 200;
  await saveProfile();
  assert.equal(state.profile.major, '수학');
  for (const [key, value] of Object.entries(otherProfile)) assert.deepEqual(state.profile[key], value);
  await page.locator('#profile-education').selectOption('graduate_school');
  await page.locator('#profile-graduation').selectOption('enrolled');
  await saveProfile();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#profile-education')?.value === 'graduate_school');
  assert.equal(await page.locator('#profile-graduation').inputValue(), 'enrolled');
  assert.equal(await page.locator('#profile-major').inputValue(), '수학');
  // Existing users with missing or unknown academic codes retain their data.
  delete state.profile.educationLevel;
  delete state.profile.graduationStatus;
  delete state.profile.major;
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('#profile-major')?.disabled);
  for (const selector of ['#profile-education', '#profile-graduation', '#profile-major']) assert.equal(await page.locator(selector).inputValue(), '');
  state.profile.educationLevel = 'legacy-school';
  state.profile.graduationStatus = 'legacy-status';
  state.profile.major = 'A'.repeat(101);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#profile-education')?.value === 'legacy-school');
  await page.locator('#profile-education').selectOption('college');
  await page.locator('#profile-graduation').selectOption('leave');
  await page.locator('#profile-education').selectOption('legacy-school');
  await page.locator('#profile-graduation').selectOption('legacy-status');
  assert.equal(await page.getByRole('button', { name: '변경사항 없음', exact: true }).isDisabled(), true);
  await page.locator('#profile-target').fill('Keep academic legacy');
  await saveProfile();
  assert.equal(state.profile.educationLevel, 'legacy-school');
  assert.equal(state.profile.graduationStatus, 'legacy-status');
  assert.equal(state.profile.major.length, 101);
  for (const key of ['educationLevel', 'graduationStatus', 'major']) assert.equal(Object.hasOwn(state.lastWrite, key), false);
  await page.locator('#profile-education').selectOption('university');
  await page.locator('#profile-graduation').selectOption('graduated');
  await page.locator('#profile-major').fill('컴퓨터공학');
  await page.locator('#profile-level').selectOption('senior');
  await saveProfile();
  assert.equal(state.profile.educationLevel, 'university');
  assert.equal(state.profile.graduationStatus, 'graduated');
  assert.equal(state.profile.major, '컴퓨터공학');
  assert.equal(state.profile.level, 'senior');
  checks.push('academic values display, major-only dirty/revert/save, failure preserves draft, same-owner session refetch preserves draft, school/graduation edits and reload, missing values, unknown legacy and overlong untouched major, role plus academics');
  // Clear every existing concern, save [], and restore it from the API on reload.
  while (await page.locator('button[aria-pressed="true"]').count()) {
    await page.locator('button[aria-pressed="true"]').first().click();
  }
  await saveProfile();
  assert.deepEqual(state.profile.concerns, []);
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('#profile-job')?.disabled);
  assert.equal(await page.locator('button[aria-pressed="true"]').count(), 0);
  await page.locator('#profile-job').selectOption('security');
  assert.equal(await page.locator('#profile-job-detail').inputValue(), '');
  await saveProfile();
  assert.equal(state.profile.job, 'security');
  assert.equal(state.profile.jobDetail, '');
  assert.deepEqual(state.profile.concerns, []);
  assert.equal(await page.getByText('설정은 저장되었지만 로그인 정보를 갱신하지 못했습니다. 페이지를 새로고침해 주세요.', { exact: true }).count(), 0);
  state.profile.jobDetail = 'legacy-role';
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#profile-job-detail')?.value === 'legacy-role');
  await page.locator('#profile-level').selectOption('junior');
  await saveProfile();
  assert.equal(state.profile.jobDetail, 'legacy-role');
  // Each failed refresh follows a successful DB write, never reverts the form,
  // and makes exactly one refresh attempt without another profile write.
  for (const mode of ['null', 'invalid', 'network']) {
    state.refreshMode = mode;
    const writes = state.writes;
    const refreshCalls = state.refreshCalls;
    await page.locator('#profile-target').fill(`Saved despite ${mode}`);
    await saveProfile();
    await page.getByText('설정은 저장되었지만 로그인 정보를 갱신하지 못했습니다. 페이지를 새로고침해 주세요.', { exact: true }).waitFor();
    assert.equal(await page.locator('#profile-save-error').count(), 0);
    assert.equal(await page.locator('#profile-target').inputValue(), `Saved despite ${mode}`);
    assert.equal(state.writes, writes + 1);
    assert.equal(state.refreshCalls, refreshCalls + 1);
    assert.equal(state.completed, true);
    await page.reload();
    await page.waitForFunction(expected => document.querySelector('#profile-target')?.value === expected, `Saved despite ${mode}`);
    assert.equal(await page.locator('#profile-job-detail').inputValue(), 'legacy-role');
  }
  state.refreshMode = 'valid';
  checks.push('optional concerns cleared/reloaded; job-only save without concerns; legacy detail preserved; null/invalid/network session refresh keeps successful save, single attempt, onboarding access and reload');
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const fields = await page.locator('#profile-job, #profile-job-detail, #profile-target, #profile-education, #profile-graduation, #profile-major').evaluateAll(els => els.every(el => el.getBoundingClientRect().right <= innerWidth));
    assert.equal(fields, true);
    const academicLayout = await page.locator('#profile-education, #profile-graduation, #profile-major').evaluateAll(els => els.map(el => { const rect = el.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width }; }));
    if (width > 640) {
      assert.equal(academicLayout[0].y, academicLayout[1].y);
      assert.ok(academicLayout[2].width > academicLayout[0].width);
    } else {
      assert.ok(academicLayout[0].y < academicLayout[1].y && academicLayout[1].y < academicLayout[2].y);
    }
    await page.screenshot({ path: path.join(output, `profile-${width}.png`), fullPage: true });
  }
  let statsStatus = 500;
  let statsBody = { ok: false };
  await page.route(`${base}/api/profile/stats`, route => route.fulfill({ status: statsStatus, contentType: 'application/json', body: JSON.stringify(statsBody) }));
  await page.reload();
  await page.getByText('연습 통계를 불러오지 못했습니다.', { exact: true }).waitFor();
  statsStatus = 200;
  statsBody = { ok: true, totalCount: 0, avgScore: null, measuredCount: 0 };
  await page.getByRole('button', { name: '통계 다시 불러오기' }).click();
  await page.getByText('미측정', { exact: true }).waitFor();
  await page.getByText('면접을 연습하면 이곳에서 활동을 확인할 수 있어요.', { exact: true }).waitFor();
  statsBody = { ok: true, totalCount: 1, avgScore: 0, measuredCount: 1 };
  await page.reload();
  await page.waitForFunction(() => document.querySelector('dl > div:last-child dd')?.textContent?.includes('0점'));
  checks.push('section order, existing edit shortcut, job/detail/level/concerns, HTTP and application failures, retry, success, reload, education/onboarding preservation, CTA, responsive 1440/1024/768/390');
  checks.push('statistics failure/retry, empty state and actual zero score');
  console.log(JSON.stringify({ checks, screenshots: output }, null, 2));
} finally {
  await browser?.close();
  server.kill();
}
