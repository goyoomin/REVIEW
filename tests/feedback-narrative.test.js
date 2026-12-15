const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let reply, request, calls;
const load = Module._load;
Module._load = function(name, ...rest) {
  if (name === 'openai') return class { responses = { create: async value => { calls++; request = value; return reply; } }; };
  return load.call(this, name, ...rest);
};
const { normalizeFeedback, buildFallbackFeedback, generateFeedbackWithGPT, buildDerivedInterviewAnalysis } = require('../lib/feedback.ts');
Module._load = load;
const { normalizeNarrative, MAX_NARRATIVE_RESPONSE_CHARS } = require('../lib/feedback-narrative.ts');
const { feedbackGenerationInfo } = require('../lib/feedback-origin.ts');
const { ANALYSIS_VERSIONS } = require('../lib/analysis/versions.ts');
const { buildInterviewReport } = require('../lib/pdf/interview-report-data.ts');
const { reportFixture } = require('./helpers/pdf-fixtures');
const { buildNormalizedInterviewResult } = require('../lib/interview-result-normalizer.ts');
const qaPairs = [
  { questionId: 'motivation', questionIndex: 0, questionText: '지원 동기는 무엇인가요?', answerText: '서비스 API를 개발한 경험을 바탕으로 지원했습니다. 오류를 측정하고 개선했습니다.', associationStatus: 'matched' },
  { questionId: 'intro', questionIndex: 1, questionText: '자기소개를 해주세요.', answerText: '저는 팀에서 데이터 모델을 설계한 개발자입니다. 동료와 설계 기준을 논의했습니다.', associationStatus: 'matched' },
];
const input = { transcript: qaPairs.map(pair => pair.answerText).join(' '), qaPairs };
function full() {
  return { summary: 'API 개발과 데이터 설계 경험을 각각 설명했습니다.',
    strengths: ['“서비스 API를 개발한 경험”으로 지원 이유를 경험과 연결했습니다.'],
    improvements: ['개선 경험을 설명한 부분에서 결과를 확인할 수 있는 근거도 점검해 주세요.'],
    nextPracticeTips: ['기존 답변을 듣고 자신의 역할을 설명한 부분에 표시해 보세요.'],
    voiceFeedback: '', nonverbalFeedback: '',
    questionFeedbacks: qaPairs.map(pair => ({ questionId: pair.questionId, questionIndex: pair.questionIndex, questionText: pair.questionText,
      evidenceQuote: pair.answerText.slice(0, 20), feedback: pair.questionIndex ? '자기소개에서 개발 경험과 역할을 전달했습니다.' : '지원 동기를 개발 경험에 연결해 설명했습니다.',
      improvement: pair.questionIndex ? '소개한 역할과 지원 직무의 연결도 점검해 보세요.' : '지원한 직무에서 이 경험을 활용할 방법을 설명해 보세요.' })) };
}
test.beforeEach(() => { calls = 0; request = null; reply = { model: 'fixture-model', output_text: JSON.stringify(full()) }; });

test('complete grounded response preserves roles, all questions and field origins', () => {
  const result = normalizeFeedback(full(), input);
  assert.equal(result.narrativeProvenance.mode, 'OPENAI');
  assert.equal(result.generationMessage, '');
  assert.equal(result.questionFeedbacks.length, 2);
  for (const q of result.narrativeProvenance.questions) assert.equal(q.evidence, 'MATCHED');
  assert.match(result.questionFeedbacks[0].feedback, /근거:/);
  assert.equal(result.narrativeProvenance.fields.strength.derivedFrom, 'strengths');
});
test('summary-only success is mixed, never represented as a complete GPT narrative', () => {
  const result = normalizeFeedback({ summary: '실제 API 개발 경험을 설명했습니다.' }, input);
  assert.equal(result.generationSource, 'openai'); // Legacy enum stays compatible.
  assert.equal(result.narrativeProvenance.mode, 'MIXED');
  assert.equal(result.narrativeProvenance.fields.summary.source, 'OPENAI');
  assert.equal(result.narrativeProvenance.fields.improvements.source, 'RULES');
  assert.match(result.generationMessage, /일부 AI/);
});
test('invalid types and oversized arrays fall back per field without discarding valid summary', () => {
  const parsed = { ...full(), strengths: {}, improvements: [42, null], nextPracticeTips: Array(7).fill('practice') };
  const result = normalizeNarrative(parsed, input);
  assert.equal(result.summary, parsed.summary);
  for (const field of ['strengths', 'improvements', 'nextPracticeTips']) assert.equal(result.metadata.fields[field].source, 'RULES');
});
test('too-short, oversized and control-character narratives are rejected without leaking raw output to trace', () => {
  for (const summary of ['x', '가'.repeat(1201), '정상 문장처럼 보이나\u0000 제어문자가 포함되어 있습니다.']) {
    const result = normalizeNarrative({ ...full(), summary }, input);
    assert.equal(result.metadata.fields.summary.source, 'RULES');
    assert(result.metadata.fields.summary.reasons.includes('INVALID_LENGTH_OR_CONTROL'));
    assert(!Object.hasOwn(result.metadata.fields.summary, 'value'));
    if (summary.length >= 12) assert(!JSON.stringify(result.metadata).includes(summary));
  }
});
test('partial valid array keeps useful content with rejected element diagnostics', () => {
  const parsed = full(); parsed.improvements.push(42);
  const result = normalizeNarrative(parsed, input);
  assert.deepEqual(result.improvements, [parsed.improvements[0]]);
  assert.equal(result.metadata.fields.improvements.validation, 'PARTIAL');
  assert(result.metadata.fields.improvements.reasons.includes('INVALID_TYPE'));
});
test('missing question receives its own descriptive fallback, not another answer evaluation', () => {
  const parsed = full(); parsed.questionFeedbacks.pop();
  const result = normalizeNarrative(parsed, input);
  assert.equal(result.metadata.mode, 'MIXED');
  assert.match(result.questionFeedbacks[1].feedback, /데이터 모델/);
  assert(!result.questionFeedbacks[1].feedback.includes('서비스 API'));
});
test('duplicate question responses are ambiguous and both replaced locally', () => {
  const parsed = full(); parsed.questionFeedbacks.push({ ...parsed.questionFeedbacks[0] });
  const result = normalizeNarrative(parsed, input);
  assert(result.metadata.questions[0].feedback.reasons.includes('DUPLICATE_QUESTION'));
  assert.equal(result.metadata.questions[1].feedback.source, 'OPENAI');
});
test('wrong IDs and contradictory question indices cannot borrow feedback', () => {
  for (const change of [{ questionId: 'unknown' }, { questionId: 'intro' }, { questionIndex: 1 }]) {
    const parsed = full(); Object.assign(parsed.questionFeedbacks[0], change);
    const result = normalizeNarrative(parsed, input);
    assert.equal(result.metadata.questions[0].feedback.source, 'RULES');
  }
});
test('missing IDs require both verified index and question text', () => {
  const parsed = full(); delete parsed.questionFeedbacks[0].questionId;
  assert.equal(normalizeNarrative(parsed, input).metadata.questions[0].feedback.source, 'OPENAI');
  delete parsed.questionFeedbacks[0].questionText;
  assert.equal(normalizeNarrative(parsed, input).metadata.questions[0].feedback.source, 'RULES');
});
test('no known questions requires an explicit empty array, never accepts invented question feedback', () => {
  const source = { transcript: input.transcript };
  const parsed = { ...full(), questionFeedbacks: [] };
  assert.equal(normalizeNarrative(parsed, source).metadata.mode, 'OPENAI');
  for (const value of [undefined, {}, full().questionFeedbacks]) {
    const result = normalizeNarrative({ ...parsed, questionFeedbacks: value }, source);
    assert.equal(result.metadata.mode, 'MIXED');
    assert.equal(result.metadata.fields.questionFeedbacks.source, 'RULES');
    assert.deepEqual(result.questionFeedbacks, []);
  }
});
test('fabricated or cross-question quotes are rejected even alongside a valid quote', () => {
  for (const quote of ['매출을 백만 배 늘렸습니다', qaPairs[1].answerText.slice(0, 20)]) {
    const parsed = full(); parsed.questionFeedbacks[0].evidenceQuote = quote;
    const result = normalizeNarrative(parsed, input);
    assert.equal(result.metadata.questions[0].evidence, 'REJECTED');
    assert.equal(result.metadata.questions[0].feedback.source, 'RULES');
  }
  const parsed = full(); parsed.questionFeedbacks[0].feedback += ' “없는 프로젝트 경험입니다”';
  assert.equal(normalizeNarrative(parsed, input).metadata.questions[0].feedback.source, 'RULES');
});
test('strengths require positive grounded evidence; negative general evaluation is never strength', () => {
  for (const strength of ['“서비스 API를 개발한 경험”은 있으나 근거가 부족합니다.', '좋은 답변입니다.', '없는 원문을 구체적으로 설명했습니다.']) {
    const result = normalizeNarrative({ ...full(), strengths: [strength] }, input);
    assert.deepEqual(result.strengths, []);
    assert.equal(result.metadata.fields.strengths.source, 'RULES');
  }
});
test('empty strengths are legitimate and not filled with artificial praise', () => {
  const result = normalizeNarrative({ ...full(), strengths: [] }, input);
  assert.deepEqual(result.strengths, []);
  assert.equal(result.metadata.fields.strengths.validation, 'EMPTY_ALLOWED');
  assert.equal(result.metadata.mode, 'OPENAI');
});
test('empty advice uses neutral guidance and retains the existing completed-result reuse contract', () => {
  const { hasNarrativeFeedback } = require('../lib/feedback-readiness.ts');
  const result = normalizeFeedback({ ...full(), improvements: [], nextPracticeTips: [] }, input);
  assert.equal(result.narrativeProvenance.mode, 'MIXED');
  assert.equal(result.narrativeProvenance.fields.improvements.source, 'RULES');
  assert(hasNarrativeFeedback(result));
  assert.match(result.improvements[0], /단정하지 않습니다/);
});
test('fallback differs by actual answer and question type, but shared problems need not be disguised', () => {
  const result = buildFallbackFeedback(input);
  assert.notEqual(result.questionFeedbacks[0].feedback, result.questionFeedbacks[1].feedback);
  assert.match(result.questionFeedbacks[0].improvement, /지원 이유/);
  assert.match(result.questionFeedbacks[1].improvement, /소개한 경험/);
  assert.deepEqual(result.strengths, []);
  const parsed = full(); parsed.questionFeedbacks.forEach(q => q.improvement = '경험과 직무의 연결을 다시 점검해 보세요.');
  assert.equal(normalizeNarrative(parsed, input).metadata.questions[1].improvement.source, 'OPENAI');
});
test('no answer, filler-only answer and uncertain association cannot produce invented question evaluation', () => {
  for (const change of [{ answerText: '' }, { answerText: '어 음 어 음' }, { associationStatus: 'insufficient_timing' }]) {
    const source = { ...input, qaPairs: [{ ...qaPairs[0], ...change }] };
    const result = normalizeNarrative(full(), source);
    assert.equal(result.metadata.questions[0].association, 'UNVERIFIED');
    assert.equal(result.metadata.questions[0].feedback.source, 'RULES');
  }
});
test('all expected questions are covered beyond the old five-question fallback limit', () => {
  const source = { ...input, qaPairs: Array.from({ length: 7 }, (_, i) => ({ ...qaPairs[0], questionId: `q${i}`, questionIndex: i })) };
  const result = buildFallbackFeedback(source);
  assert.equal(result.questionFeedbacks.length, 7);
  assert.equal(result.questionFeedbacks[6].score, undefined); // No new score generated.
});
test('exact cross-field duplicates are allocated once; no fuzzy similarity deletion', () => {
  const parsed = full(); parsed.nextPracticeTips = [...parsed.improvements];
  const result = normalizeNarrative(parsed, input);
  assert.notEqual(result.nextPracticeTips[0], result.improvements[0]);
  assert.equal(result.metadata.fields.nextPracticeTips.source, 'RULES');
});
test('validation does not mutate provider response, input, scores or snapshots', () => {
  const parsed = full(), before = JSON.stringify({ parsed, input });
  const result = normalizeFeedback(parsed, input), derived = buildDerivedInterviewAnalysis(input);
  assert.deepEqual(result.metricScores, derived.metricScores);
  assert.deepEqual(result.scoreBreakdown, derived.scoreBreakdown);
  assert.equal(result.score, derived.overallScore);
  assert.equal(JSON.stringify({ parsed, input }), before);
  const emptyParsed = full(); const snapshot = JSON.stringify(emptyParsed);
  normalizeNarrative(emptyParsed, { transcript: '' });
  assert.equal(JSON.stringify(emptyParsed), snapshot);
});
test('unsupported numeric claims, emotions and unmeasured voice facts fall back locally', () => {
  const result = normalizeNarrative({ ...full(), summary: '매출을 999배 높였습니다.', voiceFeedback: '속도가 999 SPM입니다.', nonverbalFeedback: '자신감이 부족해 보입니다.' }, input);
  for (const field of ['summary', 'voiceFeedback', 'nonverbalFeedback']) assert.equal(result.metadata.fields[field].source, 'RULES');
});
test('explicit voice numeric observations can be retained without inventing metrics', () => {
  const source = { ...input, speakingSpeed: { spm: 297 } };
  assert.equal(normalizeNarrative({ ...full(), voiceFeedback: '평균 속도는 297 SPM으로 측정되었습니다.' }, source).metadata.fields.voiceFeedback.source, 'OPENAI');
  assert.equal(normalizeNarrative({ ...full(), voiceFeedback: '평균 속도는 999 SPM입니다.' }, source).metadata.fields.voiceFeedback.source, 'RULES');
  const observed = normalizeNarrative({ ...full(), summary: '평균 말하기 속도는 297 SPM으로 확인됩니다.', improvements: ['평균 297 SPM인 답변을 들으며 전달을 점검해 주세요.'] }, source);
  assert.equal(observed.metadata.fields.summary.source, 'OPENAI');
  assert.equal(observed.metadata.fields.improvements.source, 'OPENAI');
});
test('legacy origins remain unknown; reuse is delivery status, not an invented generating source', () => {
  const record = reportFixture(), before = JSON.stringify(record);
  assert.equal(feedbackGenerationInfo(record, true).mode, 'UNKNOWN');
  assert.equal(feedbackGenerationInfo(record, true).delivery, 'REUSED');
  assert.equal(JSON.stringify(record), before);
  record.analysisProvenance = { feedback: { narrative: normalizeFeedback({ summary: 'API 개발 경험입니다.' }, input).narrativeProvenance } };
  const original = JSON.stringify(record.analysisProvenance);
  assert.equal(feedbackGenerationInfo(record, true).fields.summary.source, 'OPENAI');
  assert.equal(JSON.stringify(record.analysisProvenance), original);
});
test('new canonical and PDF output do not map general question evaluation to strength', () => {
  const feedback = normalizeFeedback(full(), input);
  const result = buildNormalizedInterviewResult({ storedFeedback: feedback, input, analysisStatus: 'COMPLETED', questionEntries: qaPairs.map(q => ({ ...q, transcript: q.answerText })) });
  assert(result.questionResults.every(q => q.strengths.length === 0));
  const record = reportFixture(), before = buildInterviewReport(record);
  record.analysisProvenance = { feedback: { narrative: feedback.narrativeProvenance } };
  assert.deepEqual(buildInterviewReport(record).scores, before.scores);
  assert.equal(buildInterviewReport(record).generatedByRules, false);
  record.analysisProvenance.feedback.narrative.mode = 'MIXED';
  assert.equal(buildInterviewReport(record).generatedByRules, true);
});
test('real request is mocked: one call, prompt v2, no score adjustment or added generation settings', async () => {
  let trace; const result = await generateFeedbackWithGPT(input, value => { trace = value; });
  assert.equal(calls, 1); assert.equal(trace.narrative.mode, 'OPENAI');
  assert.equal(trace.versions.prompt, ANALYSIS_VERSIONS.feedbackPrompt);
  assert.equal(trace.versions.validation, ANALYSIS_VERSIONS.feedbackValidation);
  assert.equal(result.narrativeProvenance.mode, 'OPENAI');
  const prompt = request.input.map(part => part.content[0].text).join('\n');
  assert(prompt.includes('questionIndex=0')); assert(prompt.includes('evidenceQuote'));
  assert(!prompt.includes('벗어나지 않게 조정'));
  assert.deepEqual(Object.keys(request).sort(), ['input', 'model']);
  assert(!JSON.stringify(trace).includes(qaPairs[0].answerText));
});
test('no STT source skips paid generation; invalid/oversized responses do not trigger retries', async () => {
  let trace; await generateFeedbackWithGPT({ transcript: '' }, value => { trace = value; });
  assert.equal(calls, 0); assert.equal(trace.status, 'SKIPPED');
  for (const output of ['not JSON', 'x'.repeat(MAX_NARRATIVE_RESPONSE_CHARS + 1), '']) {
    calls = 0; reply = { output_text: output };
    const result = await generateFeedbackWithGPT(input, value => { trace = value; });
    assert.equal(calls, 1); assert.equal(result.generationSource, 'rules');
    assert.equal(trace.status, 'FAILED'); assert.equal(trace.narrative.mode, 'RULES');
  }
});
