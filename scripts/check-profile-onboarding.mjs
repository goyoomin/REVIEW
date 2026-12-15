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
    const state = { completed: false, terms, saveStatus: 200, getStatus: 200, writes: 0, profile: { job: "", level: "", concerns: [] } };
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
      let body = { ok: true, totalCount: 0, records: [], profile: state.profile };
      if (pathname === "/api/auth/session") {
        body = { user: { id: "0123456789abcdef01234567", name: "검증용 프로필", email: null, image: null }, expires: new Date(Date.now() + 3600000).toISOString(), ...flags() };
      } else if (pathname === "/api/auth/csrf") {
        body = { csrfToken: "local-browser-check" };
      } else if (pathname === "/api/users/terms") {
        state.terms = false;
        await cookie();
      } else if (pathname === "/api/users/profile") {
        if (req.method() === "POST") {
          state.writes++;
          status = state.saveStatus;
          if (status === 200) {
            state.profile = { ...state.profile, ...req.postDataJSON() };
            state.completed = true;
            await cookie();
          }
        } else status = state.getStatus;
        body = status === 200 ? { ok: true, profile: state.profile, ...flags() } : { ok: false, error: "isolated failure" };
      }
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return { context, page, state };
  }

  async function assertLayout(page, width) {
    const layout = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
    assert.equal(layout.viewport, width);
    assert.ok(layout.content <= width, "no horizontal overflow");
    const button = page.getByRole("button", { name: /^(다음|저장하고 시작하기)$/ });
    const box = await button.boundingBox();
    assert.ok(box && box.width >= 120 && box.height >= 44 && box.x + box.width <= width, "primary button fits and has a usable target");
  }

  async function fillSteps(page) {
    await page.getByRole("heading", { name: "현재 어떤 단계이신가요?" }).waitFor();
    await assertLayout(page, page.viewportSize().width);
    assert.equal(await page.getByRole("button", { name: "다음", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: /경력이 있어요/ }).click();
    assert.equal(await page.getByRole("button", { name: "다음", exact: true }).isDisabled(), true);
    await page.getByLabel("경력 기간").selectOption("mid");
    assert.equal(await page.getByRole("button", { name: "다음", exact: true }).isEnabled(), true);
    await page.getByRole("button", { name: /신입이에요/ }).click();
    await page.getByRole("button", { name: "다음", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "다음", exact: true }).isDisabled(), true);
    await page.getByRole("button", { name: "백엔드", exact: true }).click();
    await assertLayout(page, page.viewportSize().width);
    const chipsFit = await page.locator('button[aria-pressed]').evaluateAll((chips) =>
      chips.every((chip) => chip.getBoundingClientRect().right <= innerWidth && chip.scrollWidth <= chip.clientWidth),
    );
    assert.equal(chipsFit, true, "job chips fit without clipping");
    await page.getByRole("button", { name: "다음", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "다음", exact: true }).isDisabled(), true);
    await page.getByLabel("최종학교 유형").selectOption("university");
    await page.getByLabel("졸업 상태").selectOption("expected");
    await page.getByLabel("전공", { exact: false }).fill("컴퓨터공학");
    await page.getByRole("button", { name: "이전", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: /백엔드/ }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "이전", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: /신입이에요/ }).getAttribute("aria-pressed"), "true");
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByRole("button", { name: "다음", exact: true }).click();
    assert.equal(await page.getByLabel("최종학교 유형").inputValue(), "university");
    assert.equal(await page.getByLabel("졸업 상태").inputValue(), "expected");
    assert.equal(await page.getByLabel("전공", { exact: false }).inputValue(), "컴퓨터공학");
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByRole("heading", { name: "현재 고민", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "저장하고 시작하기" }).isEnabled(), true, "zero concerns remain optional at the fourth step");
  }

  const mobile = await fixture({ width: 390, height: 844 }, true);
  await mobile.page.goto(`${base}/auth/after-login`);
  await mobile.page.waitForURL("**/terms");
  await mobile.page.getByText("AI 음성 동의 (필수)", { exact: true }).click();
  await mobile.page.getByText("개인정보 동의 (필수)", { exact: true }).click();
  await mobile.page.getByRole("button", { name: "다음", exact: true }).click();
  await mobile.page.waitForURL("**/profile-setup");
  await fillSteps(mobile.page);
  await assertLayout(mobile.page, 390);
  await mobile.page.screenshot({ path: path.join(output, "mobile-390.png"), fullPage: true });
  mobile.state.saveStatus = 500;
  await mobile.page.getByRole("button", { name: "저장하고 시작하기" }).click();
  await mobile.page.locator('p[role="alert"]').waitFor();
  assert.equal(mobile.state.completed, false);
  assert.equal(mobile.state.writes, 1);
  mobile.state.saveStatus = 200;
  await mobile.page.getByRole("button", { name: "저장하고 시작하기" }).click();
  await mobile.page.waitForURL("**/main");
  assert.equal(mobile.state.completed, true);
  assert.equal(mobile.state.profile.level, "new");
  assert.equal(mobile.state.profile.major, "컴퓨터공학");
  await mobile.page.goto(`${base}/auth/after-login`);
  await mobile.page.waitForURL("**/main");
  await mobile.page.goto(`${base}/profile-setup`);
  await mobile.page.getByRole("heading", { name: "마이페이지", exact: true }).waitFor();
  assert.equal(await mobile.page.getByRole("heading", { name: "현재 어떤 단계이신가요?" }).count(), 0);
  checks.push("terms -> four steps including optional concerns -> failure/retry -> main; completed login -> main and profile edit");

  const desktop = await fixture({ width: 1280, height: 720 });
  await desktop.page.goto(`${base}/main`);
  await desktop.page.waitForURL("**/profile-setup");
  await desktop.page.reload();
  await fillSteps(desktop.page);
  await assertLayout(desktop.page, 1280);
  const card = await desktop.page.getByRole("region", { name: "프로필 온보딩" }).boundingBox().catch(() => null);
  // The labelled section is an accessible region in Chromium.
  assert.ok(card && card.width <= 640 && card.y >= 0 && card.y + card.height <= 720, "desktop card fits viewport");
  await desktop.page.screenshot({ path: path.join(output, "desktop-1280.png"), fullPage: true });
  desktop.state.saveStatus = 401;
  await desktop.page.getByRole("button", { name: "저장하고 시작하기" }).click();
  await desktop.page.getByRole("link", { name: "다시 로그인", exact: true }).waitFor();
  assert.equal(desktop.state.completed, false);
  checks.push("direct protected access and refresh remain guarded; desktop layout and expired save");

  const retry = await fixture({ width: 390, height: 844 });
  retry.state.getStatus = 500;
  await retry.page.goto(`${base}/profile-setup`);
  await retry.page.locator('p[role="alert"]').waitFor();
  retry.state.getStatus = 200;
  await retry.page.getByRole("button", { name: "다시 시도", exact: true }).click();
  await retry.page.getByRole("heading", { name: "현재 어떤 단계이신가요?" }).waitFor();
  checks.push("profile load failure can retry without exposing error objects");
  console.log(JSON.stringify({ checks, screenshots: output }, null, 2));
} finally {
  await browser?.close();
  server.kill();
}
