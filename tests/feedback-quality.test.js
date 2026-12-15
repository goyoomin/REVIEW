const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./helpers/ts-support')();
const { questionFeedbackView, matchQuestionFeedback, allocateFeedback, unassignedQuestionFeedback } = require('../lib/question-feedback-view.ts');
const { describeInterviewObservation } = require('../lib/interview-observations.ts');
const { buildNextPracticePlan, practiceChecklist } = require('../lib/next-interview-practice.ts');
const { reportFixture } = require('./helpers/pdf-fixtures');
const { buildInterviewReport } = require('../lib/pdf/interview-report-data.ts');
const { buildRecordScoreSummary } = require('../lib/record-score-summary.ts');
const { buildNormalizedInterviewResult } = require('../lib/interview-result-normalizer.ts');
const entries = [{ questionId: 'a', questionIndex: 0, questionText: '첫 질문' }, { questionId: 'b', questionIndex: 1, questionText: '다른 질문' }];
const source = (values, legacy = []) => ({ resultAnalysis: { questionResults: values }, feedback: { questionFeedbacks: legacy } });

test('negative general evaluation stays evaluation and is not copied into strengths', () => {
  const record = source([], [{ ...entries[0], feedback: '질문에 직접 답하지 못했습니다.', improvement: '핵심을 정리하세요.' }]);
  const view = questionFeedbackView(record, entries[0], entries);
  assert.deepEqual(view.strengths, []); assert.deepEqual(view.evaluation, ['질문에 직접 답하지 못했습니다.']);
});
test('real independent stored strengths survive; copied legacy prose remains under evaluation exactly once', () => {
  const evaluation = '근거가 부족합니다.';
  const record = source([{ ...entries[0], strengths: [evaluation, '수치가 포함되었습니다.'] }], [{ ...entries[0], feedback: evaluation }]);
  const before = JSON.stringify(record), view = questionFeedbackView(record, entries[0], entries);
  assert.deepEqual(view.strengths, ['수치가 포함되었습니다.']); assert.deepEqual(view.evaluation, [evaluation]);
  assert.equal(JSON.stringify(record), before);
});
test('canonical legacy text without recoverable origin is preserved, never classified by sentiment', () => {
  const record = source([{ ...entries[0], strengths: ['출처를 확정할 수 없는 과거 문장'] }]);
  const view = questionFeedbackView(record, entries[0], entries);
  assert.deepEqual(view.strengths, []);
  assert.equal(view.unclassified[0], '출처를 확정할 수 없는 과거 문장');
});
test('empty IDs never match unrelated questions', () => {
  const all = entries.map(entry => ({ ...entry, questionId: "" }));
  const record = source(all.map((entry, index) => ({ ...entry, strengths: [`원문 ${index}`] })));
  assert.deepEqual(questionFeedbackView(record, all[1], all).unclassified, ['원문 1']);
  assert.equal(matchQuestionFeedback({ questionIndex: 0 }, [{ questionIndex: 0 }], [{ questionIndex: 0 }]), null);
});
test('stable IDs allow reorder, but conflicting question text cannot borrow feedback', () => {
  const candidates = [{ ...entries[1], questionIndex: 0 }, { ...entries[0], questionIndex: 1 }];
  assert.equal(matchQuestionFeedback(entries[0], entries, candidates).questionId, 'a');
  assert.equal(matchQuestionFeedback(entries[0], entries, [{ ...entries[0], questionText: '전혀 다른 질문' }]), null);
});
test('duplicate IDs and indistinguishable repeated questions remain unassigned', () => {
  const candidates = [{ ...entries[0], feedback: 'first' }, { ...entries[0], feedback: 'second' }];
  assert.equal(matchQuestionFeedback(entries[0], entries, candidates), null);
  const record = source([], candidates);
  assert.deepEqual(unassignedQuestionFeedback(record, entries), ['first', 'second']);
});
test('missing IDs can use unique text after reorder, and contradictory indices do not override text', () => {
  const candidates = [{ questionIndex: 0, questionText: entries[1].questionText }, { questionIndex: 1, questionText: entries[0].questionText }];
  assert.equal(matchQuestionFeedback(entries[0], entries, candidates).questionText, entries[0].questionText);
});
test('same question text requires a unique verified index when repeated', () => {
  const all = [{ questionIndex: 0, questionText: '같은 질문' }, { questionIndex: 1, questionText: '같은 질문' }];
  assert.equal(matchQuestionFeedback(all[1], all, all), all[1]);
  assert.equal(matchQuestionFeedback({ questionText: '같은 질문' }, all, all), null);
});
test('read-only normalization fixes empty-ID associations without changing stored question scores or source data', () => {
  const record = reportFixture();
  const questions = record.qaPairs.map(({ questionIndex, questionText, answerText }) => ({ questionIndex, questionText, transcript: answerText }));
  record.resultAnalysis.questionResults.forEach(value => { delete value.questionId; });
  const before = JSON.stringify(record);
  const normalized = buildNormalizedInterviewResult({ readOnlyPresentation: true, storedResult: record.resultAnalysis, storedFeedback: record.feedback, analysisStatus: 'PARTIAL', input: { transcript: record.normalizedTranscript }, questionEntries: questions });
  assert.deepEqual(normalized.questionResults.map(value => value.score), [0, 82]);
  assert.deepEqual(normalized.questionResults.map(value => value.questionText), questions.map(value => value.questionText));
  assert.equal(JSON.stringify(record), before);
});
test('read-only normalization leaves ambiguous duplicate IDs unassigned instead of calculating substitute scores', () => {
  const record = reportFixture();
  record.resultAnalysis.questionResults.forEach(value => { value.questionId = 'duplicate'; });
  const normalized = buildNormalizedInterviewResult({ readOnlyPresentation: true, storedResult: record.resultAnalysis, storedFeedback: {}, analysisStatus: 'PARTIAL', input: { transcript: record.normalizedTranscript }, questionEntries: [{ questionId: 'duplicate', questionIndex: 0, questionText: record.qaPairs[0].questionText, transcript: record.normalizedTranscript }] });
  assert.equal(normalized.questionResults[0].score, null);
  assert.deepEqual(normalized.questionResults[0].strengths, []);
});
const answer = '먼저 프로젝트에서 제가 API를 구현했습니다. 이후 문제를 분석하고 캐시를 적용했습니다. 결과적으로 응답 시간을 30% 줄였습니다.';
const observationRecord = (text = answer) => ({ qaPairs: [{ questionIndex: 0, questionText: '프로젝트 경험을 설명해 주세요', answerText: text }] });
test('structure observations reflect actual sentence and marker differences, independent of score bands', () => {
  const rich = describeInterviewObservation('structure', observationRecord());
  const sparse = describeInterviewObservation('structure', observationRecord('API 응답과 관련된 업무를 수행한 경험을 말씀드리겠습니다'));
  assert.notDeepEqual(rich.facts, sparse.facts); assert.match(rich.facts[0], /문장 3개/);
  assert.match(rich.limit, /순서/); assert(!rich.facts.join('').includes('뒤섞'));
});
test('relevance reports only actual token and type-hint matches, without inferring comprehension', () => {
  const value = describeInterviewObservation('relevance', observationRecord());
  assert.match(value.facts[0], /프로젝트/); assert.match(value.limit, /능력을 확정/);
  assert(!value.facts.join('').includes('근거: “'));
});
test('specificity counts real number/detail occurrences but does not certify accomplishments', () => {
  const value = describeInterviewObservation('specificity', observationRecord());
  assert.match(value.facts[0], /수치 표현 1회/); assert.match(value.limit, /진실성을 입증하지/);
});
test('delivery describes keyword/repetition/length observations, never unmeasured first-sentence faults', () => {
  const value = describeInterviewObservation('delivery', observationRecord());
  assert.match(value.facts[0], /단어 비율/); assert.match(value.facts[0], /문장당 평균/);
  assert.match(value.limit, /검사하지/); assert(!value.facts.join('').includes('첫 문장에 핵심이 없'));
});
test('fluency preserves measured zero, missing metrics remain absent, and failure is not interpreted as confidence', () => {
  const record = { analysis: { fillerWord: { status: 'analyzed', count: 0 }, silenceTime: { totalSeconds: 0 } } };
  assert.match(describeInterviewObservation('fluency', record).facts.join(' '), /필러 0회/);
  assert.equal(describeInterviewObservation('fluency', {}).facts.length, 0);
  record.analysisProvenance = { voice: { status: 'FAILED' } };
  assert.equal(describeInterviewObservation('fluency', record).facts.length, 0);
});
test('pace uses saved SPM and saved criterion; unknown historical criterion is not replaced by current defaults', () => {
  const record = { analysis: { speakingSpeed: { spm: 297 } } };
  const old = describeInterviewObservation('speakingPace', record);
  assert.match(old.facts[0], /297 SPM/); assert(!old.facts.join('').includes('285'));
  assert.match(old.limit, /확인되지/);
  record.analysisProvenance = { voice: { settings: { speakingSpeed: { defaultKoreanSpm: 285 } } } };
  assert.match(describeInterviewObservation('speakingPace', record).facts[1], /285 SPM/);
});
test('missing/hesitation-only source text does not generate detailed textual evidence', () => {
  for (const key of ['structure', 'specificity', 'delivery', 'relevance']) assert.equal(describeInterviewObservation(key, {}).facts.length, 0);
});
test('schema-like default zeros are not asserted as measured silence, but segment-backed zero is preserved', () => {
  const record = { analysis: { silenceTime: { totalSeconds: 0 }, silenceAnalysis: { silenceStats: { totalSilenceTime: 0, silenceRatio: 0 } } } };
  assert.deepEqual(describeInterviewObservation('fluency', record).facts, []);
  record.transcriptSegments = [{ start: 0, end: 2, text: 'fixture' }];
  assert.match(describeInterviewObservation('fluency', record).facts.join(' '), /침묵 시간 0초/);
});
test('different stored scores alone do not fabricate different observations', () => {
  const low = { ...observationRecord(), resultAnalysis: { competencyScores: { structure: 40 } } };
  const high = { ...observationRecord(), resultAnalysis: { competencyScores: { structure: 70 } } };
  assert.deepEqual(describeInterviewObservation('structure', low), describeInterviewObservation('structure', high));
});
test('allocation removes exact repeated sentences across roles while preserving distinct details', () => {
  const groups = allocateFeedback([['같은 문장입니다.'], ['같은 문장입니다. 추가 근거입니다.'], ['추가 근거입니다. 다른 내용입니다.']]);
  assert.deepEqual(groups, [['같은 문장입니다.'], ['추가 근거입니다.'], ['다른 내용입니다.']]);
});
test('checklist shares selected plan priorities and changes when saved priorities change', () => {
  const record = reportFixture(), display = { analysisStatus: 'PARTIAL', competencyScores: record.resultAnalysis.competencyScores };
  const first = buildNextPracticePlan(record, display), check = practiceChecklist(first);
  assert.deepEqual(check.map(item => item.key), first.tasks.map(item => item.key));
  record.resultAnalysis.competencyScores.specificity = 0;
  const next = practiceChecklist(buildNextPracticePlan(record, display));
  assert.equal(next[0].key, 'specificity'); assert.notDeepEqual(next, check);
  assert(next.every(item => item.question.endsWith('?')));
});
test('no stored scores or failed status means no personalized checklist; no source mutation', () => {
  const scores = Object.fromEntries(['relevance','structure','specificity','delivery','fluency','speakingPace'].map(key=>[key,null]));
  assert.deepEqual(practiceChecklist(buildNextPracticePlan({}, { analysisStatus: 'PARTIAL', competencyScores: scores })), []);
  const record = reportFixture(), before = JSON.stringify(record);
  assert.deepEqual(practiceChecklist(buildNextPracticePlan(record, { analysisStatus: 'FAILED', competencyScores: record.resultAnalysis.competencyScores })), []);
  assert.equal(JSON.stringify(record), before);
});
test('PDF narrative uses safe question matching and preserves every stored numeric score and source field', () => {
  const record = reportFixture(), before = JSON.stringify(record), score = buildRecordScoreSummary(record);
  const original = buildInterviewReport(record);
  record.resultAnalysis.questionResults[0].strengths.push(record.feedback.questionFeedbacks[0].feedback);
  const report = buildInterviewReport(record);
  assert(!report.questions[0].strengths.includes(record.feedback.questionFeedbacks[0].feedback));
  assert.deepEqual(report.questions.map(q=>q.score), original.questions.map(q=>q.score));
  assert.deepEqual(report.scores, score);
  for (const key of ['relevance','structure','specificity','delivery','fluency','speakingPace']) describeInterviewObservation(key, record);
  record.resultAnalysis.questionResults[0].strengths.pop(); assert.equal(JSON.stringify(record), before);
});

require.extensions['.tsx'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},fileName:filename }).outputText, filename);
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request.endsWith('.module.css')) return new Proxy({}, { get:(_,key)=>key });
  if (request === 'next/link') return function Link({children,...props}) {const attributes={...props};delete attributes.prefetch;return React.createElement('a',attributes,children);};
  return originalLoad.call(this,request,...args);
};
const Overview = require('../app/interview-results/[id]/FeedbackOverview.tsx').default;
Module._load = originalLoad;
test('overview gives each exact saved sentence one home and preserves CTA/anchor/checklist paths', () => {
  const record = reportFixture();
  record.resultAnalysis.summary = '요약과 강점에 겹치는 문장입니다.';
  record.resultAnalysis.strengths = ['요약과 강점에 겹치는 문장입니다.', '추가로 보존할 강점입니다.'];
  record.feedback.strengths=[];
  const html = renderToStaticMarkup(React.createElement(Overview,{record,status:'PARTIAL',scores:record.resultAnalysis.competencyScores}));
  assert.equal(html.split('요약과 강점에 겹치는 문장입니다.').length-1,1);
  assert(html.includes('추가로 보존할 강점입니다.'));
  for (const value of ['/record/upload','/record/live','#overview-checklist','id="competency-structure"','부분 완료']) assert(html.includes(value));
  assert(!html.includes('종합 점수에 가장 큰 영향'));
  assert(!html.includes('type="checkbox"'));
});
