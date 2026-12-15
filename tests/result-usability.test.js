const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/ts-support')();
const { buildResultComparison } = require('../lib/result-comparison.ts');
const { questionReviewGuide } = require('../lib/question-feedback-view.ts');
const { voiceProvenance, scoringProvenance } = require('../lib/analysis/provenance.ts');

function sample(id, values = {}) {
  return {
    id, title: id, date: '2026-11-01',
    summary: { state: 'ready', analysisStatus: 'COMPLETED', domains: [
      { key: 'content', state: 'included', appliedWeight: 1 },
      { key: 'voice', state: 'missing', appliedWeight: 0 },
      { key: 'nonverbal', state: 'missing', appliedWeight: 0 },
    ] },
    record: {
      analysis: { speakingSpeed: { durationSource: 'segments' }, fillerWord: { status: 'analyzed', source: 'segment', confidence: 'medium' } },
      analysisProvenance: {
        stt: { status: 'COMPLETED', requestedModel: 'fixture', versions: { normalization: 'v1' }, settings: { language: 'ko' } },
        voice: voiceProvenance({ durationSource: 'segments' }, 2),
        ...scoringProvenance({ contentScore: 70, voiceScore: null, nonverbalScore: null, overallScore: 70 }, { content: .5, voice: .25, nonverbal: .25 }, .5),
      },
    },
    values: { overallScore: 70, fillerCount: 2, wordCount: 60, estimatedSpeechRate: 280, ...values },
  };
}

test('comparison uses per-metric valid denominators, preserves measured zero and never mutates records', () => {
  const current = sample('current'), a = sample('a', { fillerCount: 0, wordCount: 40 }), b = sample('b', { fillerCount: null, wordCount: null, estimatedSpeechRate: null });
  const before = JSON.stringify([current, a, b]);
  const result = buildResultComparison(current, [a, b]);
  assert.equal(result.overallScore.count, 2);
  assert.equal(result.fillerCount.count, 1); assert.equal(result.fillerCount.average, 0);
  assert.equal(result.wordCount.average, 40); assert.equal(result.wordCount.count, 1);
  assert.equal(result.estimatedSpeechRate.count, 1);
  assert.equal(JSON.stringify([current, a, b]), before);
});

test('unknown legacy policies, changed scoring rules and changed weights do not produce score deltas', () => {
  const current = sample('current');
  for (const change of [
    item => { delete item.record.analysisProvenance; },
    item => { item.record.analysisProvenance.content.rulesVersion = 'different'; },
    item => { item.summary.domains[0].appliedWeight = .5; },
    item => { item.record.analysisProvenance.aggregation.policyVersion = 'different'; },
    item => { item.summary.analysisStatus = 'FAILED'; },
  ]) {
    const previous = sample('previous'); change(previous);
    const result = buildResultComparison(current, [previous]);
    assert.equal(result.overallScore.average, null); assert.equal(result.overallScore.delta, null);
  }
});

test('low-confidence filler and estimated speed are excluded without excluding word length', () => {
  const current = sample('current'), previous = sample('previous');
  previous.record.analysis.fillerWord.confidence = 'low';
  previous.record.analysis.speakingSpeed.durationSource = 'estimated';
  const result = buildResultComparison(current, [previous]);
  assert.equal(result.fillerCount.count, 0); assert.equal(result.estimatedSpeechRate.count, 0);
  assert.equal(result.wordCount.count, 1);
});

test('empty previous records and unavailable current measurements never get artificial averages', () => {
  const current = sample('current', { fillerCount: null });
  assert.equal(buildResultComparison(current, [sample('p')]).fillerCount.delta, null);
  for (const metric of Object.values(buildResultComparison(current, []))) {
    assert.equal(metric.count, 0); assert.equal(metric.average, null); assert.equal(metric.delta, null);
  }
});

test('question review only quotes text in the corresponding answer and gives distinct practice outlines', () => {
  const answer = '제가 직접 원인을 분석하고 캐시를 적용했습니다.';
  const feedback = ['근거: “직접 원인을 분석하고 캐시를 적용했습니다.”', '“매출을 100% 올렸습니다.”'];
  const problem = questionReviewGuide('문제를 해결한 경험', answer, feedback, ['판단 근거를 설명해 보세요.']);
  assert.deepEqual(problem.quotes, ['직접 원인을 분석하고 캐시를 적용했습니다.']);
  assert.match(problem.outline, /원인과 판단/);
  const motivation = questionReviewGuide('지원 동기', answer, feedback, ['지원 이유를 연결하세요.']);
  assert.notEqual(problem.outline, motivation.outline);
  assert.equal(questionReviewGuide('질문', '', feedback, ['보완']).outline, null);
  assert.equal(questionReviewGuide('질문', answer, feedback, []).outline, null);
});
