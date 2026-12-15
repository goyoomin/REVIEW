const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./helpers/ts-support')();
const { buildNextPracticePlan, PRACTICE_GUIDES } = require('../lib/next-interview-practice.ts');
const defaults = { relevance: 70, structure: 65, specificity: 45, delivery: 80, fluency: 90, speakingPace: 85 };
const fixture = (scores = defaults) => ({ resultAnalysis: { competencyScores: { ...scores } }, analysis: { speakingSpeed: { spm: 297, speechDurationSeconds: 40 } } });
const display = (record, status = 'COMPLETED') => ({ analysisStatus: status, competencyScores: { ...defaults, ...record.resultAnalysis?.competencyScores } });
const plan = (record, status) => buildNextPracticePlan(record, display(record, status));

test('ranks persisted valid scores ascending, preserves input, and always limits recommendations to two', () => {
  const record = fixture(); const before = JSON.stringify(record);
  assert.deepEqual(plan(record).tasks.map(task => [task.key, task.score]), [['specificity', 45], ['structure', 65]]);
  assert.equal(JSON.stringify(record), before);
  assert.deepEqual(plan(record), plan(record));
});
test('ties follow existing competency display order', () => {
  const record = fixture(Object.fromEntries(Object.keys(defaults).map(key => [key, 50])));
  assert.deepEqual(plan(record).tasks.map(task => task.key), ['relevance', 'structure']);
});
test('real canonical zero is valid and is never replaced by a fallback', () => {
  const record = fixture({ relevance: 0, structure: 10 });
  assert.equal(plan(record).tasks[0].score, 0);
});
test('null, undefined, NaN, Infinity, strings, failed objects and out-of-range scores are excluded', () => {
  for (const invalid of [null, undefined, NaN, Infinity, -1, 101, '0', { status: 'FAILED', score: 0 }]) {
    const record = fixture({ relevance: invalid, structure: 42 });
    const result = plan(record);
    assert.deepEqual(result.tasks.map(task => task.key), ['structure']);
  }
});
test('does not rank derived display-only scores or fill canonical gaps from legacy feedback', () => {
  const record = fixture({ structure: 45 }); record.feedback = { metricScores: { relevance: 5 } };
  assert.deepEqual(plan(record).tasks.map(task => task.key), ['structure']);
  assert.deepEqual(buildNextPracticePlan({}, display({})).tasks, []);
});
test('legacy keyDelivery uses delivery, and ambiguous legacy zero follows existing exclusion policy', () => {
  const record = { feedback: { metricScores: { keyDelivery: 34, relevance: 0 } } };
  const result = buildNextPracticePlan(record, { analysisStatus: 'PARTIAL', competencyScores: { ...defaults, delivery: 34 } });
  assert.deepEqual(result.tasks.map(task => [task.key, task.score]), [['delivery', 34]]);
});
test('uses the existing normalized display score for legacy 0-1 storage without modifying it', () => {
  const record = { feedback: { metricScores: { structure: .4 } } };
  assert.equal(buildNextPracticePlan(record, { analysisStatus: 'PARTIAL', competencyScores: { ...defaults, structure: 40 } }).tasks[0].score, 40);
});
test('missing voice measurements cannot create fluency or pace recommendations', () => {
  const record = fixture({ fluency: 1, speakingPace: 2, relevance: 30 }); record.analysis = {};
  assert.deepEqual(plan(record).tasks.map(task => task.key), ['relevance']);
});
test('actual nested silence measurements can support fluency but not pace', () => {
  const record = fixture({ fluency: 20, speakingPace: 10 }); record.analysis = { silenceAnalysis: { silenceStats: { totalSilenceTime: 4 } } };
  assert.deepEqual(plan(record).tasks.map(task => task.key), ['fluency']);
});
test('failed stage metadata excludes its scores without blocking other successful domains', () => {
  const record = fixture(); record.analysisProvenance = { voice: { status: 'FAILED' } };
  assert(plan(record).tasks.every(task => !['fluency', 'speakingPace'].includes(task.key)));
  record.analysisProvenance.content = { status: 'FAILED' };
  assert.equal(plan(record).tasks.length, 0);
});
test('processing, pending and failure states never expose recommendations from stale scores', () => {
  for (const status of ['PROCESSING', 'PENDING', 'FAILED']) {
    const result = plan(fixture(), status); assert.equal(result.tasks.length, 0); assert.equal(result.status, status);
  }
});
test('partial nonverbal failure keeps valid saved content recommendations and explains the scope', () => {
  const record = fixture(); record.nonverbalStatus = 'FAILED';
  const result = plan(record, 'PARTIAL'); assert.equal(result.tasks.length, 2); assert.match(result.message, /부분 완료/);
});
test('only explicitly labelled stored feedback is attributed; generic and unrelated question feedback are ignored', () => {
  const record = fixture();
  record.resultAnalysis.improvements = ['일반적인 평가', '답변 구조: 결론을 먼저 정리해 주세요.'];
  record.resultAnalysis.questionResults = [{ questionIndex: 0, improvements: ['[구체성] 본인의 역할을 더 설명해 주세요.', '잘못 배정하면 안 되는 일반 문구'] }];
  const result = plan(record);
  assert.match(result.tasks[0].evidence, /본인의 역할/); assert.match(result.tasks[0].evidenceSource, /질문 1/);
  assert.match(result.tasks[1].evidence, /결론/);
  assert(!JSON.stringify(result).includes('잘못 배정'));
});
test('missing feedback stays absent; all six guides contain only one or two actions and pace does not assert fast speech', () => {
  assert(plan(fixture()).tasks.every(task => task.evidence === null));
  assert.equal(PRACTICE_GUIDES.length, 6);
  assert(PRACTICE_GUIDES.every(item => item.actions.length >= 1 && item.actions.length <= 2));
  assert(!PRACTICE_GUIDES.find(item => item.key === 'speakingPace').actions.join('').includes('너무 빠'));
});

require.extensions['.tsx'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }, fileName: filename }).outputText, filename);
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request.endsWith('.module.css')) return new Proxy({}, { get: (_, key) => key });
  if (request === 'next/link') return function Link({ children, ...props }) { const attributes = { ...props }; delete attributes.prefetch; return React.createElement('a', attributes, children); };
  return originalLoad.call(this, request, ...args);
};
const Component = require('../app/interview-results/[id]/NextPracticePlan.tsx').default;
Module._load = originalLoad;
test('renders exact scores, evidence disclosure and working existing practice/anchor routes', () => {
  const record = fixture({ relevance: 0, structure: 42.3 });
  record.resultAnalysis.improvements = ['답변 구조: ' + '긴 피드백 '.repeat(300)];
  const html = renderToStaticMarkup(React.createElement(Component, { plan: plan(record) }));
  for (const value of ['나의 다음 면접 연습 계획', '42.3', '/record/upload', '/record/live', '#competency-relevance', '#overview-checklist', '<details']) assert(html.includes(value));
  assert(html.includes('긴 피드백 '.repeat(300).trim()));
  assert(!html.includes('checkbox'));
});
test('page integrates plan between summary and competencies, with existing checklist and metric anchors', () => {
  const page = fs.readFileSync('app/interview-results/[id]/page.tsx', 'utf8');
  assert(page.includes('<FeedbackOverview record={doc}'));
  const source = fs.readFileSync('app/interview-results/[id]/FeedbackOverview.tsx', 'utf8');
  assert(source.indexOf('<NextPracticePlan plan={plan}') > source.indexOf('aria-labelledby="overview-summary"'));
  assert(source.indexOf('<NextPracticePlan plan={plan}') < source.indexOf('aria-labelledby="overview-competencies"'));
  assert(source.includes('id={`competency-${item.key}`}'));
  assert(source.includes('id="overview-checklist"'));
});
