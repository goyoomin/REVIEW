// Actual pages/components and HTTP fixtures. No account, DB, file upload or paid AI calls.
import fs from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const { render } = require('../tests/result-page-usability.test.js');
const { reportFixture } = require('../tests/helpers/pdf-fixtures');
const resumeOnly = process.argv.includes('--resume-only');
const output = resumeOnly ? 'artifacts/resume-reopen' : 'artifacts/final-stability';
fs.mkdirSync(output, { recursive: true });
const bundle = await build({
  stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Resume from './app/resume/page'; import Upload from './app/record/upload/step1/page'; createRoot(document.getElementById('root')).render(<React.StrictMode>{location.pathname==='/resume'?<Resume/>:<Upload/>}</React.StrictMode>);`, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, outfile: 'fixture.js', format: 'iife', platform: 'browser', loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': process.argv.includes('--development') ? '"development"' : '"production"' },
  plugins: [{ name: 'fixture-platform', setup(b) {
    b.onResolve({ filter: /^(next\/link|next\/image|next\/navigation)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    b.onResolve({ filter: /DashboardLayout$/ }, () => ({ path: 'layout', namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', resolveDir: process.cwd(), contents: args.path === 'next/navigation'
      ? `export const usePathname=()=>location.pathname; export const useRouter=()=>({push:p=>location.assign(p)}); export const useSearchParams=()=>new URLSearchParams(location.search);`
      : `import React from 'react'; export default function Fixture({children,href,src,alt,...p}){return ${args.path === 'layout' ? '<main>{children}</main>' : args.path === 'next/link' ? '<a href={href}>{children}</a>' : '<img src={typeof src==="string"?src:src?.src} alt={alt}/>'};}` }));
  } }],
});
const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text || '';
const detailCss = fs.readFileSync('app/interview-results/[id]/detail-layout.module.css', 'utf8') + fs.readFileSync('app/interview-results/[id]/score-summary.module.css', 'utf8');
const record = reportFixture();
record.qaPairs = Array.from({ length: 3 }, (_, i) => ({ questionId: `stable-${i}`, questionIndex: i, questionText: `NAV-QUESTION-${i}`, answerText: `NAV-ANSWER-${i}`, answerStartTime: i * 20, answerEndTime: i * 20 + 10 }));
record.feedback.questionFeedbacks = record.qaPairs.map(q => ({ questionId: q.questionId, questionIndex: q.questionIndex, questionText: q.questionText, feedback: `NAV-FEEDBACK-${q.questionIndex}. 근거: [내 답변 참조]` }));
record.resultAnalysis.questionResults = record.qaPairs.map(q => ({ questionId: q.questionId, questionIndex: q.questionIndex, questionText: q.questionText, score: 71 + q.questionIndex, strengths: [], improvements: [] }));
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://fixture');
    if (url.pathname === '/fixture.js') { res.setHeader('content-type', 'text/javascript'); res.end(js); return; }
    const content = url.pathname === '/detail' ? await render(url.searchParams.get('tab') || 'summary', record, [], Object.fromEntries(url.searchParams)) : '<div id="root"></div><script src="/fixture.js"></script>';
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{font-family:Arial,"Malgun Gothic",sans-serif;margin:20px}button{font:inherit}main{max-width:1280px;margin:auto} ${css}${detailCss}</style>${content}</html>`);
  } catch { res.statusCode = 500; res.end('Fixture failed'); }
});
const a = '507f1f77bcf86cd799439011', b = '507f1f77bcf86cd799439012';
const groups = ['project', 'technical', 'star', 'prep', 'cer'];
const saved = { summary: { candidateProfile: '저장된 지원자 요약', coreSkills: [], questionDesignNotes: [] }, parsed: { projects: [], experiences: [], skills: [], selfIntro: { motivation: '', strength: '', personality: '', goals: [] } }, questions: Object.fromEntries(groups.map(group => [group, Array.from({ length: 3 }, (_, i) => ({ question: `${group}-SAVED-${i}`, intent: `저장된 질문 의도 ${i}`, difficulty: '보통', source: '저장된 근거' }))])), validation: { resumeGrounded: true, notes: [] } };
const savedB = { ...saved, questions: Object.fromEntries(groups.map(group => [group, saved.questions[group].map(item => ({ ...item, question: item.question.replace('SAVED', 'SECOND') }))])) };
const checks = [], runtimeErrors = [], reads = [];
const pendingReads = [];
const releaseReads = () => pendingReads.splice(0).forEach(resolve => resolve());
let browser, mode = 'normal', generated = false, posts = 0, secondSaved = false, holdGeneration = false, releaseGeneration;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/users/resume') return route.fulfill({ json: { ok: true, resumes: [a, b].map((id, i) => ({ id, fileName: `resume-${i}.txt`, mimeType: 'text/plain', size: 100, uploadedAt: null })) } });
    if (url.pathname === '/api/users/resume/questions') {
      const id = url.searchParams.get('resumeId');
      if (route.request().method() === 'POST') {
        posts++;
        if (holdGeneration) await new Promise(resolve => { releaseGeneration = resolve; });
        generated = true;
        return route.fulfill({ json: { ok: true, data: saved } });
      }
      reads.push(id);
      const readMode = mode;
      if (['slow', 'empty-slow'].includes(readMode) || readMode === 'race' && id === a) await new Promise(resolve => { pendingReads.push(resolve); });
      if (readMode === 'error') return route.fulfill({ status: 503, json: { ok: false } });
      return route.fulfill({ json: { ok: true, data: id === b ? secondSaved ? savedB : null : readMode === 'empty-slow' || readMode === 'empty' && !generated ? null : saved } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ body: 'fixture media' });
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', e => runtimeErrors.push(e.message));
  for (const width of resumeOnly ? [] : [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (let i = 0; i < 3; i++) {
      await page.goto(origin + '/detail?tab=source');
      await page.getByRole('link', { name: '이 질문의 피드백 보기' }).nth(i).click();
      await page.locator(`#question-${i}`).waitFor();
      assert.equal(await page.locator('[id^="question-"]').count(), 1);
      assert.ok((await page.locator(`#question-${i}`).innerText()).includes(`NAV-ANSWER-${i}`));
      assert.ok((await page.locator(`#question-${i}`).innerText()).includes(`NAV-FEEDBACK-${i}`));
      assert.ok((await page.locator(`#question-${i} .questionScore`).innerText()).includes(String(71 + i)));
      assert.ok(!(await page.locator('body').innerText()).includes('[내 답변 참조]'));
      if (i === 2) await page.screenshot({ path: `${output}/question-3-${width}.png`, fullPage: true });
    }
    await page.goto(origin + '/detail?tab=questions');
    await page.locator('#question-0').waitFor();
    checks.push(`${width}px: source clicks Q1/Q2/Q3 match ID/title/answer/score/feedback; direct tab defaults Q1`);
  }
  await page.goto(origin + '/resume');
  mode = 'slow';
  await page.getByRole('button', { name: '이력서 확인·질문 생성' }).first().click();
  await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '저장된 질문을 불러오고 있습니다.' }).waitFor();
  assert.equal(await page.getByText('위의 ‘예상 질문 생성하기’를 누르면', { exact: false }).count(), 0);
  mode = 'normal'; releaseReads();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  for (const group of groups) for (let i = 0; i < 3; i++) assert.equal(await page.getByText(new RegExp(`^(?:${i + 1}\\. )?${group}-SAVED-${i}$`)).count(), 1);
  assert.equal(posts, 0);
  await page.screenshot({ path: `${output}/resume-saved-15.png`, fullPage: true });
  await page.reload();
  await page.getByRole('button', { name: '이력서 확인·질문 생성' }).first().click();
  await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  checks.push('resume detail: delayed read shows loading, restores all 15 stored questions after reopen/reload with zero generation POST');
  await page.goto(origin + '/upload');
  await page.getByRole('button', { name: '질문 선택하기', exact: true }).click();
  await page.getByRole('button', { name: '이력서 기반 질문', exact: true }).click();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  assert.equal(await page.locator('[aria-label="선택 가능한 질문"] [data-selected]').count(), 15);
  for (const group of groups) for (let i = 0; i < 3; i++) assert.equal(await page.getByText(new RegExp(`^(?:${i + 1}\\. )?${group}-SAVED-${i}$`)).count(), 1);
  await page.getByRole('button', { name: 'project-SAVED-0 추가', exact: true }).click();
  await page.screenshot({ path: `${output}/upload-saved-15.png`, fullPage: true });
  checks.push('upload and resume detail: same resume ID, same GET API, same 15 group/index/question values; selection works with no regeneration');
  await page.selectOption('#resume-select', b);
  await page.getByText('선택 가능한 이력서 질문이 없습니다.', { exact: true }).waitFor();
  assert.equal(await page.locator('[aria-label="선택 가능한 질문"]').getByText(/^(?:1\. )?project-SAVED-0$/).count(), 0, 'the other resume list never borrows a saved question');
  checks.push('second resume remains empty and never borrows the first resume question set');
  mode = 'race';
  const oldRead = page.waitForRequest(request => request.url().includes(`resumeId=${a}`));
  await page.selectOption('#resume-select', a);
  await oldRead;
  await page.getByRole('status').filter({ hasText: '선택한 이력서의 질문을 불러오는 중입니다.' }).waitFor();
  await page.selectOption('#resume-select', b);
  await page.getByText('선택 가능한 이력서 질문이 없습니다.', { exact: true }).waitFor();
  releaseReads();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('[aria-label="선택 가능한 질문"]').getByText(/project-SAVED-0/).count(), 0);
  checks.push('resume switch during a delayed read aborts the old request; late response never replaces the selected resume');
  mode = 'error';
  await page.goto(origin + '/resume');
  await page.getByRole('button', { name: '이력서 확인·질문 생성' }).first().click();
  await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '저장된 질문을 불러오지 못했습니다.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '예상 질문 생성하기', exact: true }).isDisabled(), true);
  mode = 'normal';
  await page.getByRole('button', { name: '질문 다시 조회', exact: true }).click();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  checks.push('lookup failure is distinct from empty; read-only retry restores saved questions');
  mode = 'empty';
  await page.reload();
  await page.getByRole('button', { name: '이력서 확인·질문 생성' }).first().click();
  await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  const generate = page.getByRole('button', { name: '예상 질문 생성하기', exact: true });
  await generate.waitFor();
  holdGeneration = true;
  const generating = page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/api/users/resume/questions'));
  await generate.click();
  await generating;
  await page.getByText('질문 생성 중입니다', { exact: true }).waitFor();
  assert.equal(await page.getByText('위의 ‘예상 질문 생성하기’를 누르면', { exact: false }).count(), 0, 'generation is not a pre-generation empty state');
  holdGeneration = false;
  releaseGeneration();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  assert.equal(posts, 1);
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  assert.equal(await page.getByRole('dialog').count(), 0);
  const readsAfterGeneration = reads.filter(id => id === a).length;
  await page.getByRole('button', { name: '이력서 확인·질문 생성' }).first().click();
  await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  for (const group of groups) for (let i = 0; i < 3; i++) assert.equal(await page.getByText(`${i + 1}. ${group}-SAVED-${i}`, { exact: true }).count(), 1);
  assert.ok(reads.filter(id => id === a).length > readsAfterGeneration);
  assert.equal(posts, 1);
  checks.push('immediately after generating 15: fully close/unmount, reopen same resume, fresh GET restores 15 without another POST');
  await page.reload();
  await page.getByRole('button', { name: '이력서 확인·질문 생성' }).first().click();
  await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  await page.getByText(/^(?:1\. )?project-SAVED-0$/).waitFor();
  assert.equal(posts, 1);
  checks.push('truly empty resume: explicit generation displays results; refresh reads saved results without a second POST');
  const closeModal = async () => {
    await page.getByRole('button', { name: '닫기', exact: true }).click();
    assert.equal(await page.getByRole('dialog').count(), 0, 'modal is fully unmounted');
  };
  const openModal = async (index = 0) => {
    await page.getByRole('button', { name: '이력서 확인·질문 생성' }).nth(index).click();
    await page.getByRole('button', { name: '예상 면접 질문', exact: true }).click();
  };
  const assertFifteen = async (tag = 'SAVED') => {
    await page.getByText(new RegExp(`^1\\. project-${tag}-0$`)).waitFor();
    for (const group of groups) for (let i = 0; i < 3; i++) {
      assert.equal(await page.getByText(`${i + 1}. ${group}-${tag}-${i}`, { exact: true }).count(), 1);
    }
    assert.equal(await page.getByText('위의 ‘예상 질문 생성하기’를 누르면', { exact: false }).count(), 0);
  };
  mode = 'normal';
  await closeModal();
  for (let attempt = 0; attempt < 3; attempt++) {
    const readsBefore = reads.filter(id => id === a).length;
    await openModal();
    await assertFifteen();
    assert.ok(reads.filter(id => id === a).length > readsBefore, 'each reopen issues a fresh GET for this resume');
    assert.equal(posts, 1, 'reopening never regenerates stored questions');
    await closeModal();
  }
  checks.push('explicit close/unmount and same-resume reopen repeated three times: all 15 restored by fresh GET and zero extra generation');
  secondSaved = true;
  await openModal(1);
  await assertFifteen('SECOND');
  assert.equal(await page.getByText(/project-SAVED-0/).count(), 0);
  await closeModal();
  await openModal();
  await assertFifteen();
  assert.equal(await page.getByText(/project-SECOND-0/).count(), 0);
  await closeModal();
  checks.push('A -> close -> B -> close -> A: two different saved sets of 15 remain isolated');
  mode = 'empty-slow';
  await openModal();
  await page.getByRole('status').filter({ hasText: '저장된 질문을 불러오고 있습니다.' }).waitFor();
  assert.equal(await page.getByText('위의 ‘예상 질문 생성하기’를 누르면', { exact: false }).count(), 0);
  await closeModal();
  mode = 'normal';
  await openModal();
  await assertFifteen();
  releaseReads();
  await page.waitForTimeout(100);
  await assertFifteen();
  assert.equal(posts, 1);
  await page.screenshot({ path: `${output}/after-close-reopen-15.png`, fullPage: true });
  checks.push('close during delayed empty response then reopen: current 15 questions survive the previous late response');
  assert.deepEqual(runtimeErrors, []);
  fs.writeFileSync(`${output}/browser-audit.json`, JSON.stringify({ checks, runtimeErrors, reads, generationPosts: posts }, null, 2));
  console.log(JSON.stringify({ checks, runtimeErrors, output }));
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  await page?.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => {});
  if (page) fs.writeFileSync(`${output}/failure-text.txt`, await page.locator('body').innerText().catch(() => 'unavailable'));
  console.error(error);
  throw error;
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
