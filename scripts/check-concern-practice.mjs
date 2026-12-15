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
    const state = { completed: true, terms, profileReads: 0, refreshMode: "valid", refreshCalls: 0, saveStatus: 200, saveOk: true, getStatus: 200, writes: 0, records: [], recordsStatus: 200, recordReads: 0, unexpectedWrites: [], profile: { job: "backend", level: "new", concerns: ["structure"], jobDetail: "node", targetCompany: "Example", educationLevel: "university", graduationStatus: "expected", major: "CS" } };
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
      } else if (pathname === "/api/records") {
        state.recordReads++;
        body = state.records;
        status = state.recordsStatus;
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
      } else if (req.method() !== "GET" && pathname !== "/api/auth/_log") state.unexpectedWrites.push(pathname);
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return { context, page, state };
  }

  const desktop = await fixture({ width: 1440, height: 1000 });
  const { page, state } = desktop;
  const id = "1123456789abcdef01234567";
  const analyzed = { _id: id, analysisStatus: "COMPLETED", createdAt: "2026-10-01", resultAnalysis: { competencyScores: { structure: 70, specificity: 80 } }, analysis: { speakingSpeed: { spm: 160 }, fillerWord: { status: "text_only", items: [] } }, profileSnapshot: { concerns: ["filler"] } };
  state.records = [analyzed];
  const originalSnapshot = JSON.stringify(analyzed.profileSnapshot);
  const practice = page.getByRole("region", { name: "나의 맞춤 면접 연습" });
  async function practiceReady() {
    await page.waitForFunction(() => !document.querySelector('#profile-target')?.disabled);
    await practice.getByRole("link", { name: "답변 구조 분석 보기 →" }).waitFor();
  }
  async function save() {
    await page.getByRole("button", { name: "변경사항 저장", exact: true }).click();
    await page.locator('[role="status"][data-saved="true"]').waitFor();
    await page.waitForFunction(() => document.querySelector('#profile-settings button[type="submit"]')?.textContent === '변경사항 없음');
  }
  await page.goto(`${base}/profile-setup`);
  await practiceReady();
  assert.equal(await practice.locator("li").count(), 1);
  await page.getByRole("button", { name: "말이 너무 빨라요", exact: true }).click();
  assert.equal(await practice.locator("li").count(), 1, "unsaved concern stays out of recommendations");
  state.saveStatus = 500;
  await page.getByRole("button", { name: "변경사항 저장", exact: true }).click();
  await page.locator('#profile-save-error').waitFor();
  assert.equal(await practice.locator("li").count(), 1, "failed save preserves recommendations");
  const structureLink = practice.getByRole("link", { name: "답변 구조 분석 보기 →" });
  assert.equal(await structureLink.getAttribute("href"), `/interview-results/${id}?tab=summary#overview-competencies`);
  await structureLink.click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button", { name: "계속 수정하기" }).click();
  assert.equal(await page.getByRole("button", { name: "말이 너무 빨라요", exact: true }).getAttribute("aria-pressed"), "true");
  state.saveStatus = 200;
  state.refreshMode = "null";
  await save();
  await practice.getByRole("link", { name: "말하기 속도 분석 보기 →" }).waitFor();
  await page.getByText("설정은 저장되었지만 로그인 정보를 갱신하지 못했습니다. 페이지를 새로고침해 주세요.", { exact: true }).waitFor();
  assert.equal(await practice.locator("li").count(), 2);
  for (const name of ["추임새가 많아요", "자신감이 부족해요", "내용이 빈약해요"]) await page.getByRole("button", { name, exact: true }).click();
  state.refreshMode = "valid";
  await save();
  assert.equal(await practice.locator("li").count(), 5);
  for (const name of ["말하기 속도 분석 보기 →", "필러워드 분석 보기 →", "전달 방식 관련 분석 보기 →"]) {
    assert.equal(await practice.getByRole("link", { name }).getAttribute("href"), `/interview-results/${id}?tab=speech`);
  }
  assert.equal(await practice.getByRole("link", { name: "답변 내용 분석 보기 →" }).getAttribute("href"), `/interview-results/${id}?tab=summary#overview-competencies`);
  assert.equal(await practice.getByRole("link", { name: "면접 연습 시작하기" }).getAttribute("href"), "/record/live");
  await page.reload();
  await practiceReady();
  assert.equal(await practice.locator("li").count(), 5, "saved concerns restored after reload");
  state.records = [{ ...analyzed, analysis: {} }];
  await page.reload();
  await practiceReady();
  assert.equal(await practice.getByText("아직 확인할 수 있는 분석 결과가 없습니다.", { exact: true }).count(), 3);
  state.records = [];
  await page.reload();
  await practice.getByText("아직 분석된 면접 기록이 없습니다. 첫 연습을 시작해 보세요.", { exact: true }).waitFor();
  state.recordsStatus = 500;
  await page.reload();
  await practice.getByText("분석 기록을 불러오지 못했습니다.", { exact: true }).waitFor();
  assert.equal(await practice.getByText("아직 분석된 면접 기록이 없습니다. 첫 연습을 시작해 보세요.", { exact: true }).count(), 0);
  state.recordsStatus = 200;
  await practice.getByRole("button", { name: "분석 기록 다시 불러오기" }).click();
  await practice.getByText("아직 분석된 면접 기록이 없습니다. 첫 연습을 시작해 보세요.", { exact: true }).waitFor();
  while (await page.locator('#profile-settings button[aria-pressed="true"]').count()) {
    await page.locator('#profile-settings button[aria-pressed="true"]').first().click();
  }
  assert.equal(await practice.locator("li").count(), 5, "unsaved clear does not change directions");
  await save();
  await practice.getByText("현재 설정한 고민이 없습니다.", { exact: true }).waitFor();
  await practice.getByRole("button", { name: "고민 설정하기" }).click();
  assert.equal(await page.locator('#concerns-title').evaluate(el => el === document.activeElement), true);
  assert.equal(await page.getByRole("button", { name: "변경사항 없음", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "답변 구조가 어려워요", exact: true }).click();
  await save();
  await page.setViewportSize({ width: 390, height: 844 });
  await practice.getByRole("link", { name: "면접 연습 시작하기" }).scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(output, "concern-practice-mobile.png"), fullPage: true });
  await page.locator('#profile-major').fill("changed");
  await practice.getByRole("link", { name: "면접 연습 시작하기" }).click();
  await page.getByRole("dialog").waitFor();
  await page.screenshot({ path: path.join(output, "concern-leave-mobile.png") });
  await page.getByRole("button", { name: "계속 수정하기" }).click();
  assert.equal(await page.locator('#profile-major').inputValue(), "changed");
  assert.equal(JSON.stringify(analyzed.profileSnapshot), originalSnapshot);
  assert.deepEqual(state.unexpectedWrites, [], "recommendations never start AI/analysis/session creation");
  checks.push("saved versus unsaved/failed/successful/cleared concerns; session refresh failure; all five links; reload; no records/missing metrics; fetch failure/retry; local focus; dirty link cancel; mobile layout and dialog; no automatic analysis writes");
  console.log(JSON.stringify({ checks, screenshots: output }, null, 2));
} finally { await browser?.close(); server.kill(); }
