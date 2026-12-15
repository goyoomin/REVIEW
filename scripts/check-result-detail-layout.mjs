// Actual result-page SSR and CSS; private persistence/media/AI are isolated fixtures.
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const { render } = require('../tests/result-page-usability.test.js');
const { reportFixture, reportScenarios } = require('../tests/helpers/pdf-fixtures');
const { recommendationSource, RECOMMENDATION_VERSION } = require('../lib/answer-recommendation.ts');
const baseline = process.argv.includes('--baseline');
const output = 'artifacts/result-detail-ux';
fs.mkdirSync(output, { recursive: true });
const css = fs.readFileSync('app/interview-results/[id]/detail-layout.module.css', 'utf8') + fs.readFileSync('app/interview-results/[id]/score-summary.module.css', 'utf8');
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const previousCase = /(?:^|;\s*)fixtureCase=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    const name = url.searchParams.get('case') || previousCase || 'normal';
    res.setHeader('set-cookie', `fixtureCase=${name}; Path=/; SameSite=Lax`);
    const record = reportScenarios()[name] || reportFixture();
    if (name === 'long-summary') record.resultAnalysis.summary = '프로젝트의 문제와 행동을 연결해 설명한 면접입니다.\n\n' + Array.from({ length: 24 }, (_, i) => `독립적으로 확인한 추가 평가 ${i + 1}입니다. 경험과 판단의 근거를 구분한 내용 ${i + 1}을 검토했습니다.`).join('\n\n');
    if (name === 'long-feedback') {
      record.resultAnalysis.questionResults[0].strengths = [];
      record.feedback.questionFeedbacks[0].feedback = '문제와 판단을 연결한 답변입니다.\n\n' + Array.from({ length: 20 }, (_, i) => `이 질문의 독립된 평가 근거 ${i + 1}입니다. 확인한 답변 내용 ${i + 1}을 함께 살펴보세요.`).join('\n\n');
    }
    if (name === 'saved-answer') {
      const source = recommendationSource(record, { questionIndex: 0, followUpIndex: null }).source;
      record.answerRecommendations = { [source.slot]: { version: RECOMMENDATION_VERSION, sourceHash: source.sourceHash, status: 'COMPLETED', result: { recommendedAnswer: '프로젝트에서 API 응답 지연을 분석하고 캐시를 도입했습니다.\n\n요청 흐름과 쿼리를 비교한 뒤 개선했고, 실제 응답 시간을 30% 줄였습니다.', improvements: [{ title: '표현을 간결하게 정리', reason: '원문 경험을 유지하면서 도입 표현을 줄였습니다.', beforeQuote: '저는 프로젝트에서 API 응답 지연을 분석하고 캐시를 도입했습니다.', afterQuote: '프로젝트에서 API 응답 지연을 분석하고 캐시를 도입했습니다.' }, { title: '결과를 구분해 설명', reason: '이미 답변한 수치를 마무리에 배치했습니다.', beforeQuote: '응답 시간을 30% 줄였습니다.', afterQuote: '실제 응답 시간을 30% 줄였습니다.' }], missingDetails: ['대안 비교: 다른 방법도 검토했다면 선택한 이유를 실제 경험에 맞게 보완해 보세요.'] } } };
    }
    if (name === 'mixed') {
      record.feedback.generationSource = 'rules';
      record.feedback.generationMessage = '일부 AI 피드백은 검증되지 않아 원문 기반 기본 안내로 보완했습니다.';
      record.analysisProvenance = { feedback: { narrative: { schemaVersion: 1, mode: 'MIXED', fields: {}, questions: [] } } };
    }
    if (name === 'single') record.qaPairs = record.qaPairs.slice(0, 1);
    if (name === 'one-goal') record.resultAnalysis.competencyScores = { structure: 42 };
    if (name === 'no-highlights') { record.resultAnalysis.strengths = []; record.resultAnalysis.improvements = []; record.feedback.strengths = []; record.feedback.improvements = []; }
    const content = await render(url.searchParams.get('tab') || 'summary', record, [], { question: url.searchParams.get('question') || '0' });
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#f5f7f6;font-family:Arial,"Malgun Gothic",sans-serif}main{max-width:1280px;margin:auto;padding:24px}p,h1,h2,h3,h4,dl,dd{margin:0}a{text-decoration:none;color:#047857}button{font:inherit}${css}</style>${content}</html>`);
  } catch { res.statusCode = 500; res.end('Fixture render failed'); }
});
let browser;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  const checks = [];
  for (const width of baseline ? [1440, 390] : [1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const tab of ['summary', 'questions']) {
      await page.goto(`${origin}/?tab=${tab}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (!baseline) {
        assert.equal(await page.locator('nav[aria-label="면접 결과 상세"] a').count(), 5);
        if (tab === 'questions') {
          assert.equal(await page.locator('.questionRow').count(), 1);
          assert.equal(await page.locator('.questionScore').count(), 1);
          assert(!(await page.locator('main').innerText()).includes('별도로 구분된 강점'));
          await page.getByRole('navigation', { name: '질문 선택' }).getByRole('link', { name: '질문 2', exact: true }).click();
          assert.equal(await page.locator('#question-1').count(), 1); assert.equal(await page.locator('#question-0').count(), 0);
          await page.goto(`${origin}/?tab=${tab}`);
        }
      }
      await page.screenshot({ path: `${output}/${baseline ? 'before' : 'after'}-${tab}-${width}.png`, fullPage: true });
      if (!baseline && tab === 'summary') {
        for (const [name, selector] of [['core', '#overview-summary'], ['practice', '#next-practice-title'], ['competencies', '#overview-competencies']]) {
          await page.locator(selector).locator('..').screenshot({ path: `${output}/after-${name}-${width}.png` });
        }
      }
      if (!baseline && tab === 'questions') await page.locator('.questionRow').screenshot({ path: `${output}/after-question-content-${width}.png` });
      checks.push({ tab, width, noOverflow: true });
    }
  }
  if (baseline) {
    await page.goto(`${origin}/?case=long-overview`);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: `${output}/before-long-summary.png`, fullPage: true });
  } else {
    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const name of ['mixed', 'long-summary', 'no-highlights', 'one-goal', 'partial-metrics', 'saved-answer', 'single', 'many-questions', 'long', 'long-feedback']) {
        const tab = ['saved-answer', 'single', 'many-questions', 'long', 'long-feedback'].includes(name) ? 'questions' : 'summary';
        await page.goto(`${origin}/?tab=${tab}&case=${name}`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name}/${width}`);
        if (name === 'mixed') assert(!(await page.locator('main').innerText()).includes('검증되지 않아'));
        if (name === 'no-highlights') assert.equal(await page.locator('.feedbackHighlights').count(), 0);
        if (name === 'one-goal') assert.equal(await page.locator('.practiceTask').count(), 1);
        if (name === 'single') assert.equal(await page.getByRole('navigation', { name: '질문 선택' }).count(), 0);
        if (tab === 'questions') assert.equal(await page.locator('.questionRow').count(), 1);
        if (name === 'long') assert.equal(await page.locator('.actualAnswer .answer > p').textContent(), reportScenarios().long.qaPairs[0].answerText);
        if (name === 'many-questions') {
          await page.getByRole('navigation', { name: '질문 선택' }).getByRole('link', { name: '질문 9', exact: true }).click();
          assert.equal(await page.locator('#question-8').count(), 1);
          assert((await page.locator('.questionFeedback').innerText()).includes('MANY-EVALUATION-9'));
          await page.goto(`${origin}/?tab=${tab}&case=${name}`);
        }
        if (name === 'long-feedback') {
          assert.equal(await page.locator('.questionFeedback').getByText('잘한 점', { exact: true }).count(), 0);
          assert(!await page.getByText(/이 질문의 독립된 평가 근거 20/).isVisible());
          await page.getByText('평가 근거 자세히 보기', { exact: true }).click();
          assert(await page.getByText(/이 질문의 독립된 평가 근거 20/).isVisible());
        }
        if (name === 'saved-answer') {
          assert.equal(await page.locator('.recommendedAnswer').count(), 1);
          assert.equal(await page.locator('.recommendationExplanation').count(), 2);
        }
        if (name === 'long-summary') {
          assert(await page.getByText('프로젝트의 문제와 행동을 연결해 설명한 면접입니다.', { exact: true }).isVisible());
          assert(!await page.getByText(/독립적으로 확인한 추가 평가 24/).isVisible());
          await page.getByText('상세 총평 보기', { exact: true }).click();
          assert(await page.getByText(/독립적으로 확인한 추가 평가 24/).isVisible());
        }
        await page.screenshot({ path: `${output}/after-${name}-${width}.png`, fullPage: true });
        if (name === 'saved-answer') await page.locator('.questionRow').screenshot({ path: `${output}/after-saved-answer-content-${width}.png` });
        checks.push({ name, width, noOverflow: true });
      }
    }
  }
  fs.writeFileSync(`${output}/${baseline ? 'before' : 'after'}-layout.json`, JSON.stringify({ checks, scope: 'actual server page/CSS; no live authentication, DB, AI or media' }, null, 2));
  console.log(JSON.stringify(checks));
} catch (error) { console.error(error); process.exitCode = 1; }
finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
