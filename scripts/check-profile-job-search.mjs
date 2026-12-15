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
    Object.assign(state, { authenticated: true, jobRequests: [], profileDelay: 0, jobsEmpty: false, generationStatus: 200 });
    const job = { id: "1123456789abcdef01234567", provider: "company", source: "company", organization: "Fixture Company", title: "백엔드 테스트 공고", category: "백엔드", employmentType: "정규직", experienceLevel: "신입", recruitmentType: "신입", status: "진행중", location: "서울", startDate: "2026-10-01", endDate: "2026-12-01", detailUrl: "https://example.com/jobs/fixture" };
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
        if (!state.authenticated) body = null;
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
        } else { state.profileReads++; await delay(state.profileDelay); status = state.getStatus; }
        body = status === 200 && state.saveOk ? { ok: true, profile: state.profile, ...flags() } : { ok: false, error: "isolated failure" };
      } else if (pathname === "/api/jobs") {
        state.jobRequests.push(req.url());
        body = { jobs: state.jobsEmpty ? [] : [job], totalCount: state.jobsEmpty ? 0 : 200, provider: "unified" };
      } else if (pathname === "/api/users/resume") {
        body = { ok: true, resumes: [{ id: "resume1", fileName: "fixture-resume.pdf", hasGeneratedQuestions: true, questionsGeneratedAt: "2026-10-01" }] };
      } else if (pathname === "/api/interview-prep/job-posting") {
        if (req.method() === "POST") {
          state.generationRequest = req.postDataJSON();
          status = state.generationStatus;
          body = status === 200 ? { ok: true, data: { id: "prep-fixture", postingSummary: "격리된 준비 결과", targetRole: "백엔드", keywords: [], focusAreas: [], questions: [0, 1, 2].map(index => ({ question: `격리된 질문 ${index}`, type: "technical", difficulty: "basic", intent: "테스트", answerGuide: "테스트" })), prepNotes: [], gaps: [], createdAt: "2026-10-01" } } : { ok: false, error: "격리된 생성 실패" };
        } else body = new URL(req.url()).searchParams.has("jobRef") ? { ok: true, job: { organization: job.organization, title: job.title, postingText: "격리된 테스트 공고입니다. 백엔드 개발 및 데이터베이스 설계 업무를 담당합니다. 구체적인 경력과 경험을 소개해 주세요." } } : { ok: true, items: [] };
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return { context, page, state };
  }

  const desktop = await fixture({ width: 1440, height: 1000 });
  const { page, state } = desktop;
  const board = page.locator('.jobs-board');
  const search = () => board.getByRole('button', { name: /내 직무로 검색|내 직무 조건 적용 중/ });
  const input = label => board.getByLabel(label, { exact: true });
  const params = () => new URL(page.url()).searchParams;
  async function applied(category) {
    await page.waitForFunction(value => new URLSearchParams(location.search).get('category') === value, category);
    await board.getByText(/내 프로필 기준으로 검색 중/).waitFor();
  }
  await page.goto(`${base}/jobs?q=node&category=보안&organization=Example&experienceLevel=경력&page=3&pageSize=50`);
  await search().waitFor();
  await page.waitForFunction(() => !document.querySelector('.jobs-board button')?.disabled);
  assert.equal(await input('채용분야').inputValue(), '보안');
  assert.equal(state.profileReads, 0, 'no automatic profile lookup or filtering');
  await search().click();
  await applied('백엔드');
  assert.equal(await input('검색').inputValue(), 'node');
  assert.equal(await input('회사/기관').inputValue(), 'Example');
  assert.equal(await input('경력').inputValue(), '신입');
  assert.equal(params().has('page'), false);
  assert.equal(params().get('pageSize'), '50');
  await input('채용분야').fill('디자인');
  assert.equal(await board.getByText(/내 프로필 기준으로 검색 중/).textContent().then(text => text.includes('직군: 백엔드')), false);
  await board.getByRole('button', { name: '내 직무 조건 해제', exact: true }).click();
  assert.equal(await input('채용분야').inputValue(), '디자인');
  assert.equal(await input('경력').inputValue(), '');
  state.profile = { ...state.profile, job: 'frontend', level: 'junior' };
  await search().click();
  await applied('프론트엔드');
  assert.equal(await input('경력').inputValue(), '');
  await board.getByText(/저장한 경력 범위를/).waitFor();
  await page.reload();
  await search().waitFor();
  assert.equal(await input('채용분야').inputValue(), '프론트엔드');
  assert.equal(await input('검색').inputValue(), 'node');
  assert.equal(await board.getByText(/내 프로필 기준으로 검색 중/).count(), 0, 'URL restores filters without claiming profile activation');
  await page.evaluate(() => history.pushState(history.state, '', '/jobs?category=보안&q=shared&page=2'));
  await page.goBack();
  await page.waitForFunction(() => document.querySelector('.jobs-board input')?.value === 'node');
  await page.goForward();
  await page.waitForFunction(() => document.querySelector('.jobs-board input')?.value === 'shared');
  assert.equal(await input('채용분야').inputValue(), '보안');
  assert.equal(params().get('page'), '2');
  await board.getByRole('button', { name: '필터 초기화', exact: true }).click();
  await page.waitForFunction(() => !new URLSearchParams(location.search).has('category'));
  assert.equal(await input('검색').inputValue(), '');
  state.profile = { job: '', level: 'new' };
  await search().click();
  await board.getByRole('link', { name: '면접 준비 설정하기' }).waitFor();
  assert.equal(await input('경력').inputValue(), '신입');
  assert.equal(await input('채용분야').inputValue(), '');
  await board.getByRole('button', { name: '필터 초기화', exact: true }).click();
  state.profile = { job: 'planning', level: 'mid' };
  await search().click();
  await board.getByText(/현재 설정한 직무에 대응하는/).waitFor();
  assert.equal(await input('채용분야').inputValue(), '');
  assert.equal(await input('경력').inputValue(), '');
  state.profile = {};
  await search().click();
  await board.getByRole('link', { name: '면접 준비 설정하기' }).waitFor();
  state.getStatus = 500;
  await search().click();
  await board.getByText('프로필 정보를 불러오지 못했습니다. 다시 시도해 주세요.', { exact: true }).waitFor();
  state.getStatus = 200;
  state.profile = { job: 'security', level: 'senior' };
  await search().click();
  await applied('보안');
  state.profileDelay = 400;
  await search().click();
  await input('검색').fill('race-safe');
  await board.getByText(/검색 조건이 변경되어/).waitFor();
  assert.equal(await input('검색').inputValue(), 'race-safe');
  state.profileDelay = 0;
  state.jobsEmpty = true;
  await input('검색').fill('no-results');
  await board.getByText('현재 조회 가능한 채용공고가 없습니다.', { exact: true }).waitFor();
  state.jobsEmpty = false;
  await board.getByRole('button', { name: '필터 초기화', exact: true }).click();
  const prepLink = board.getByRole('link', { name: '면접 준비', exact: true }).filter({ visible: true }).first();
  await prepLink.waitFor();
  assert.equal(await board.getByRole('link', { name: '백엔드 테스트 공고', exact: true }).filter({ visible: true }).getAttribute('href'), 'https://example.com/jobs/fixture');
  await page.setViewportSize({ width: 390, height: 844 });
  await search().scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(output, 'profile-job-search-mobile.png'), fullPage: true });
  await board.getByRole('link', { name: '면접 준비', exact: true }).filter({ visible: true }).first().click();
  await page.getByLabel('채용공고 내용', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#job-prep-resume')?.value === 'resume1');
  const criteria = page.getByRole('region', { name: '질문 생성 기준' });
  await criteria.getByText('보안', { exact: true }).waitFor();
  await page.locator('#job-prep-resume').selectOption('');
  state.getStatus = 500;
  await page.reload();
  await criteria.getByRole('alert').waitFor();
  assert.equal(await criteria.getByText('직군 미설정', { exact: true }).count(), 0);
  await page.locator('#job-prep-resume').selectOption('');
  state.getStatus = 200;
  state.profile = { job: 'marketing', level: 'new', concerns: [] };
  await criteria.getByRole('button', { name: '프로필 다시 불러오기' }).click();
  await criteria.getByText('마케팅', { exact: true }).waitFor();
  assert.equal(await page.locator('#job-prep-resume').inputValue(), '', 'profile retry preserves resume selection');
  state.generationStatus = 500;
  await page.getByRole('button', { name: 'AI 질문 생성하기', exact: true }).click();
  await page.getByText('격리된 생성 실패', { exact: true }).waitFor();
  state.generationStatus = 200;
  await page.locator('#job-prep-resume').selectOption('resume1');
  await page.getByRole('button', { name: 'AI 질문 생성하기', exact: true }).click();
  await page.getByText('격리된 준비 결과', { exact: true }).waitFor();
  assert.equal(state.generationRequest.resumeId, 'resume1');
  assert.equal(state.generationRequest.jobPostingRef, 'company:1123456789abcdef01234567');
  assert.equal('profile' in state.generationRequest, false, 'search filters never replace DB profile in generation request');
  await page.getByRole('button', { name: '이 질문으로 실시간 면접', exact: true }).click();
  await page.waitForURL(`${base}/record/live`);
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('record:live_questions') || '{}').selectedQuestions?.length === 3);
  const practiceQuestions = await page.evaluate(() => JSON.parse(sessionStorage.getItem('record:live_questions')));
  assert.equal(practiceQuestions.selectedQuestions.length, 3);
  assert.equal(practiceQuestions.selectedQuestions[0].id, 'job-prep-prep-fixture-0');
  const anonymous = await fixture({ width: 390, height: 844 });
  anonymous.state.authenticated = false;
  await anonymous.page.goto(`${base}/jobs`);
  await anonymous.page.getByRole('button', { name: '내 직무로 검색', exact: true }).click();
  await anonymous.page.getByText(/내 직무로 검색하려면 로그인해 주세요/).waitFor();
  assert.equal(anonymous.state.profileReads, 0);
  assert.ok(anonymous.state.jobRequests.length > 0);
  checks.push('explicit latest profile fetch; shared URL priority; mapped/unsupported/missing/experience-only profiles; manual change/clear/reset; keyword, page size and page reset; back/forward/reload; racing edits; no results; anonymous browsing; detail and prep links; mobile; prep profile failure/retry/resume preservation; generation request and failure/success with fixtures; practice route and selected questions');
  console.log(JSON.stringify({ checks, screenshots: output }, null, 2));
} finally { await browser?.close(); server.kill(); }
