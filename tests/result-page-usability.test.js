const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./helpers/ts-support')();
const { reportFixture } = require('./helpers/pdf-fixtures');

require.extensions['.tsx'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
require.extensions['.css'] = mod => { mod.exports = new Proxy({}, { get: (_, key) => key === '__esModule' ? false : String(key) }); };
let fixture, previous;
const originalLoad = Module._load;
Module._load = function(request, parent, ...args) {
  if (request === 'next/link') return function FixtureLink({ children, prefetch, scroll, ...props }) { void prefetch; void scroll; return React.createElement('a', props, children); };
  if (request === 'next/navigation') return { redirect() { throw new Error('unexpected redirect'); }, notFound() { throw new Error('unexpected 404'); } };
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/lib/record-ownership') return { getCurrentRecordOwner: async () => ({ userId: 'owner' }), getRecordOwnerFilter: () => ({ userId: 'owner' }) };
  if (request === '@/models/Transcript') return { findOne: () => ({ lean: async () => fixture }), find: () => ({ sort: () => ({ limit: () => ({ lean: async () => previous }) }) }) };
  if (request === '@/lib/models/NonverbalAnalysis') return { findOne: () => ({ sort: () => ({ lean: async () => null }) }) };
  if (request.includes('DashboardLayout')) return function FixtureLayout({ children }) { return React.createElement('main', null, children); };
  if (/RenameRecordButton|DownloadPdfButton|ReanalyzeButton/.test(request)) return function FixtureControl() { return React.createElement('button', null, request); };
  return originalLoad.call(this, request, parent, ...args);
};
const Page = require('../app/interview-results/[id]/page.tsx').default;
Module._load = originalLoad;
const render = async (tab, record = reportFixture(), history = [], query = {}) => {
  fixture = record; previous = history;
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: String(record._id) }), searchParams: Promise.resolve({ tab, ...query }) }));
};

test('actual result page preserves five tabs and PDF/title controls across every tab', async () => {
  for (const tab of ['summary', 'questions', 'speech', 'source', 'trend']) {
    const html = await render(tab);
    for (const name of ['총평', '질문별 답변', '말하기 습관', '원문과 영상', '이전 기록 비교']) assert(html.includes(name));
    assert(html.includes('DownloadPdfButton')); assert(html.includes('RenameRecordButton'));
  }
});

test('question review keeps one/multiple questions and follow-up feedback with valid source links', async () => {
  const record = reportFixture();
  record.qaPairs[0].answerStartTime = 12; record.qaPairs[0].answerEndTime = 20;
  const html = await render('questions', record);
  assert(html.includes('id="question-0"')); assert(!html.includes('id="question-1"'));
  assert(html.includes('tab=questions&amp;question=1'));
  assert(html.includes('?tab=source&amp;seek=12')); assert(html.includes('다음 답변 개선 가이드'));
  const second = await render('questions', record, [], { question: '1' });
  assert(!second.includes('id="question-0"')); assert(second.includes('id="question-1"'));
  assert(second.includes('판단의 근거를 설명해 주세요.'));
  record.qaPairs = record.qaPairs.slice(0, 1);
  const single = await render('questions', record);
  assert(single.includes('id="question-0"')); assert(!single.includes('id="question-1"'));
});

test('source review preserves unavailable timestamps instead of converting null into zero', async () => {
  const record = reportFixture(); record.qaPairs = []; record.question = '과거 질문';
  const html = await render('source', record);
  assert(html.includes('aria-disabled="true"')); assert(!html.includes('0:00 - 0:00'));
  assert(html.includes('이 질문의 피드백 보기'));
});

test('failed voice stage hides stale speech metrics and empty comparison gives no artificial delta', async () => {
  const record = reportFixture(); record.analysisProvenance = { voice: { status: 'FAILED' } };
  const speech = await render('speech', record);
  assert(speech.includes('음성 분석 결과를 확인할 수 없습니다')); assert(!speech.includes('285 SPM'));
  const trend = await render('trend', record);
  assert(trend.includes('비교할 이전 면접 기록이 없습니다')); assert(!trend.includes('↑ 상승'));
});

test('failed nonverbal stage does not publish retained raw scores, and measured zero silence is distinct from missing', async () => {
  const record = reportFixture(); record.nonverbalStatus = 'FAILED';
  const summary = await render('summary', record);
  assert(summary.includes('현재 공개할 수 있는 비언어 분석 결과가 없습니다'));
  assert(!summary.includes('영상 분석 원점수'));
  record.analysis.silenceAnalysis.silenceStats.totalSilenceTime = 0;
  record.analysisProvenance = { voice: { status: 'COMPLETED', silenceSource: 'stt_segment_gaps' } };
  const speech = await render('speech', record);
  assert(speech.includes('0.0초')); assert(speech.includes('침묵 구간 0개'));
});

test('overview exposes useful core feedback immediately and suppresses mixed-validation internals', async () => {
  const record = reportFixture();
  record.resultAnalysis.summary = '첫 문단의 유효한 종합 평가입니다.\n\n' + '추가로 설명한 고유한 평가입니다. '.repeat(35);
  record.feedback.generationSource = 'rules';
  record.feedback.generationMessage = '일부 AI 피드백은 검증되지 않아 원문 기반 기본 안내로 보완했습니다.';
  record.analysisProvenance = { feedback: { narrative: { schemaVersion: 1, mode: 'MIXED', fields: {}, questions: [] } } };
  const before = JSON.stringify(record), html = await render('summary', record);
  assert(html.includes('첫 문단의 유효한 종합 평가입니다.'));
  assert(!html.includes(record.feedback.generationMessage));
  assert(!html.includes('구분해서 저장된')); assert(!html.includes('추가로 구분해 표시할'));
  assert.equal(JSON.stringify(record), before);
  record.analysisProvenance.feedback.narrative.mode = 'RULES';
  assert((await render('summary', record)).includes('답변 평가를 충분히 완성하지 못했습니다'));
});

test('question selection displays one score per question and omits empty strengths or repeated storage labels', async () => {
  const record = reportFixture();
  record.feedback.questionFeedbacks[0].feedback = '이 질문의 고유한 답변 평가입니다.';
  record.resultAnalysis.questionResults[0].strengths = [];
  const html = await render('questions', record);
  assert.equal((html.match(/class="questionScore"/g) || []).length, 1);
  assert(!html.includes('별도로 구분된 강점')); assert(!html.includes('질문별 피드백 · 저장된 평가'));
  assert(!html.includes('답변 원문과 대조할 수 있는 별도 인용 근거는 없습니다'));
  assert(html.includes('이 질문의 고유한 답변 평가입니다.'));
});

test('actual answers retain line breaks and special characters; invalid question selection falls back safely', async () => {
  const record = reportFixture();
  record.qaPairs[0].answerText = '첫 문단 & <검증>\n\n둘째 문단 → 실제 답변';
  const html = await render('questions', record, [], { question: 'invalid' });
  assert(html.includes('&amp; &lt;검증&gt;'));
  assert(html.includes('<span>\n\n</span>'));
  assert(html.includes('id="question-0"')); assert(!html.includes('id="question-1"'));
});

// Allows a browser harness to inspect the actual server-rendered page with fixtures.
module.exports = { render, root: path.resolve(__dirname, '..') };

test('legacy recommendation change evidence is compared with original STT rather than its normalized transcript', async () => {
  const record = reportFixture();
  record.question = record.qaPairs[0].questionText;
  record.qaPairs = [];
  record.rawTranscript = '음... 저는 프로젝트의 응답 지연을 분석하고 캐시를 구현했습니다.';
  record.normalizedTranscript = '저는 프로젝트의 응답 지연을 분석하고 캐시를 구현했습니다.';
  record.transcriptText = record.normalizedTranscript;
  const { recommendationSource, RECOMMENDATION_VERSION } = require('../lib/answer-recommendation.ts');
  const { source } = recommendationSource(record, { questionIndex: 0, followUpIndex: null });
  assert.ok(source);
  record.answerRecommendations = { [source.slot]: { status: 'COMPLETED', version: RECOMMENDATION_VERSION, sourceHash: source.sourceHash, result: {
    recommendedAnswer: record.normalizedTranscript,
    improvements: [{ title: '간투어를 줄였어요', reason: '실제 원문의 머뭇거림 표현을 정리했습니다.', beforeQuote: '음... 저는', afterQuote: '저는' }], missingDetails: [],
  } } };
  const html = await render('questions', record);
  assert.ok(html.includes('간투어를 줄였어요'));
  assert.ok(html.includes('변경된 표현 보기'));
});

test('source links identify each of three questions and keep title, answer and feedback together', async () => {
  const record = reportFixture();
  record.qaPairs = Array.from({ length: 3 }, (_, i) => ({ questionId: `stable-${i}`, questionIndex: i, questionText: `NAV-QUESTION-${i}`, answerText: `NAV-ANSWER-${i}`, answerStartTime: i * 20, answerEndTime: i * 20 + 10 }));
  record.feedback.questionFeedbacks = record.qaPairs.map(q => ({ questionId: q.questionId, questionIndex: q.questionIndex, questionText: q.questionText, feedback: `NAV-FEEDBACK-${q.questionIndex}` }));
  record.resultAnalysis.questionResults = record.qaPairs.map(q => ({ questionId: q.questionId, questionIndex: q.questionIndex, questionText: q.questionText, score: 71 + q.questionIndex, strengths: [], improvements: [] }));
  const source = await render('source', record);
  for (let i = 0; i < 3; i++) {
    assert.ok(source.includes(`question=${i}&amp;questionId=stable-${i}`));
    const selected = await render('questions', record, [], { questionId: `stable-${i}`, question: '0' });
    assert.ok(selected.includes(`id="question-${i}"`));
    assert.ok(selected.includes(`NAV-ANSWER-${i}`));
    assert.ok(selected.includes(`NAV-FEEDBACK-${i}`));
    assert.ok(selected.includes(`>${71 + i}<small>점`));
  }
});
