const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const Module = require('node:module');
require('./helpers/ts-support')();
const originalLoad = Module._load;
let record, calls, authenticated, rateAllowed, draftOverride, supportOverride, responseOverride, providerFailure, waitForProvider, beforeSave;
const clone = value => structuredClone(value);
const get = (value, path) => path.split('.').reduce((v, key) => v?.[key], value);
function matches(query, value) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === '$and') return expected.every(q => matches(q, value));
    if (key === '$or') return expected.some(q => matches(q, value));
    if (key === '$expr') {
      const [left, right] = expected.$eq;
      return isDeepStrictEqual(get(value, left.$ifNull[0].slice(1)) ?? left.$ifNull[1], right.$literal);
    }
    const actual = get(value, key);
    if (expected && typeof expected === 'object' && !Array.isArray(expected) && Object.keys(expected).some(k => k.startsWith('$'))) {
      return Object.entries(expected).every(([operator, operand]) => {
        if (operator === '$exists') return (actual !== undefined) === operand;
        if (operator === '$in') return operand.includes(actual);
        return false;
      });
    }
    return isDeepStrictEqual(actual, expected);
  });
}
const writes = [];
const model = {
  findOne(query) { return { lean: async () => matches(query, record) ? clone(record) : null }; },
  async findOneAndUpdate(query, update, options) {
    if (Object.values(update.$set || {}).some(v => v?.status === 'COMPLETED') && beforeSave) { beforeSave(); beforeSave = null; }
    if (!matches(query, record)) return null;
    writes.push({ query, update, options });
    for (const [path, value] of Object.entries(update.$set || {})) {
      const parts = path.split('.'); let target = record;
      for (const key of parts.slice(0, -1)) target = target[key] ??= {};
      target[parts.at(-1)] = clone(value);
    }
    return clone(record);
  },
};
Module._load = function(name, ...args) {
  if (name === 'openai') return class {
    responses = { create: async (body, options) => {
      calls.push({ body, options });
      if (providerFailure) throw new Error('private provider detail');
      if (responseOverride) return responseOverride;
      const input = JSON.parse(body.input[1].content);
      if (waitForProvider && body.text.format.name === 'interview_answer_recommendation') await waitForProvider;
      const output = body.text.format.name === 'interview_answer_recommendation'
        ? draftOverride || { sentences: [{ text: `정리하면, ${input.answer}`, evidenceQuotes: [input.answer] }], improvements: [{ title: '핵심 경험 정리', reason: '원문 경험을 중심으로 표현을 정리했습니다.' }], missingDetails: ['해결 과정을 더 설명할 수 있나요?'] }
        : supportOverride || { sentences: input.sentences.map((_, index) => ({ index, supported: true, evidenceQuotes: [input.answer] })), explanationSupported: true };
      return { status: 'completed', output_text: JSON.stringify(output) };
    } };
  };
  if (name === '@/lib/record-ownership') return {
    getCurrentRecordOwner: async () => authenticated ? { userId: 'owner', recordUserIds: ['owner'] } : null,
    getRecordOwnerFilter: owner => ({ userId: { $in: owner.recordUserIds } }),
  };
  if (name === '@/lib/api/rate-limit') return { checkApiRateLimit: async () => rateAllowed ? { ok: true } : { ok: false, retryAfterSeconds: 60 } };
  if (name === '@/lib/mongodb') return async () => {};
  if (name === '@/models/Transcript') return model;
  return originalLoad.call(this, name, ...args);
};
const { recommendationSource, recommendationView, RECOMMENDATION_VERSION } = require('../lib/answer-recommendation.ts');
const { POST, GET } = require('../app/api/records/[id]/answer-recommendation/route.ts');
const { reportFixture } = require('./helpers/pdf-fixtures');
const { validateRecommendationCandidate, validateRecommendationSupport, RECOMMENDATION_SYSTEM_PROMPT } = require('../lib/generate-answer-recommendation.ts');
Module._load = originalLoad;
const base = { questionIndex: 0, followUpIndex: null };
const context = () => ({ params: Promise.resolve({ id: record._id }) });
const source = (target = base) => recommendationSource(record, target).source;
function request(target = base, hash = source(target)?.sourceHash, method = 'POST') {
  const params = new URLSearchParams({ questionIndex: String(target.questionIndex), sourceHash: hash || '' });
  if (target.followUpIndex !== null) params.set('followUpIndex', String(target.followUpIndex));
  return new Request(`http://localhost/api/records/${record._id}/answer-recommendation?${params}`, { method, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target, sourceHash: hash }) } : {}) });
}
test.beforeEach(() => {
  process.env.OPENAI_API_KEY = 'fixture-only';
  record = reportFixture(); record.userId = 'owner'; record.analysisRevision = 3;
  calls = []; writes.length = 0; authenticated = true; rateAllowed = true;
  draftOverride = null; supportOverride = null; responseOverride = null; providerFailure = false; waitForProvider = null; beforeSave = null;
});

test('base generation saves only coaching, reuses after refresh/GET/POST, and uses bounded shared Responses settings', async () => {
  const before = clone(record), hash = source().sourceHash;
  const response = await POST(request(), context()), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.reused, false); assert.equal(calls.length, 2);
  assert.equal(data.result.recommendedAnswer, `정리하면, ${record.qaPairs[0].answerText}`);
  assert.deepEqual(recommendationView(record, base).result, data.result);
  assert.equal((await (await GET(request(base, hash, 'GET'), context())).json()).reused, true);
  assert.equal((await (await POST(request(), context())).json()).reused, true); assert.equal(calls.length, 2);
  const after = clone(record); delete after.answerRecommendations; assert.deepEqual(after, before);
  assert(writes.every(write => Object.keys(write.update.$set).every(key => key.startsWith('answerRecommendations.'))));
  assert(writes.every(write => write.options.timestamps === false));
  for (const call of calls) { assert.equal(call.body.store, false); assert.equal(call.body.text.format.strict, true); assert.equal(call.options.maxRetries, 0); assert.equal(call.options.timeout, 25000); assert(call.body.max_output_tokens <= 2800); }
  const input = JSON.parse(calls[0].body.input[1].content);
  assert(input.feedback.evaluation.length); assert(input.feedback.improvements.length); assert(!('profileSnapshot' in input));
});

test('previous-version saved templates are replaced by a newly generated answer', async () => {
  const current = source();
  record.answerRecommendations = { [current.slot]: {
    version: 'source-grounded-answer-v7', sourceHash: current.sourceHash, status: 'COMPLETED',
    result: { recommendedAnswer: '그렇게 답한 이유는 [실제 근거]이기 때문입니다.', improvements: [], missingDetails: [] },
  } };
  assert.equal(recommendationView(record, base).result, null);
  const response = await POST(request(), context()), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.reused, false);
  assert.equal(calls.length, 2);
  assert.equal(data.result.recommendedAnswer, `정리하면, ${record.qaPairs[0].answerText}`);
  assert.equal(record.answerRecommendations[current.slot].version, RECOMMENDATION_VERSION);
});

test('different questions and follow-ups use separate slots, current feedback and current answers', async () => {
  record.qaPairs[1].answerText = '저는 팀원과 의견을 나누고 역할을 정했습니다.';
  const targets = [base, { questionIndex: 1, followUpIndex: null }, { questionIndex: 1, followUpIndex: 0 }];
  const results = [];
  for (const target of targets) { const response = await POST(request(target), context()); assert.equal(response.status, 200); results.push((await response.json()).result.recommendedAnswer); }
  assert.equal(new Set(results).size, 3); assert.equal(Object.keys(record.answerRecommendations).length, 3);
  const followInput = JSON.parse(calls[4].body.input[1].content);
  assert.equal(followInput.answer, record.qaPairs[1].followUps[0].answer); assert.equal(followInput.context.question, record.qaPairs[1].questionText);
  assert(followInput.feedback.evaluation.some(text => text.includes('비교한 기준')));
});

test('simultaneous same-question requests share one database lease and never start a second generation', async () => {
  let resolve; waitForProvider = new Promise(done => { resolve = done; });
  const pending = POST(request(), context());
  while (!calls.length) await new Promise(done => setImmediate(done));
  const duplicate = await POST(request(), context()); assert.equal(duplicate.status, 202); assert.equal(calls.length, 1);
  assert.equal((await GET(request(base, source().sourceHash, 'GET'), context())).status, 202);
  resolve(); assert.equal((await pending).status, 200); assert.equal(calls.length, 2);
});

test('provider failures and rejected drafts stay retryable without saving a template', async () => {
  providerFailure = true;
  const failed = await POST(request(), context()); assert.equal(failed.status, 502); assert(!JSON.stringify(await failed.json()).includes('private provider'));
  providerFailure = false;
  supportOverride = { sentences: [{ index: 0, supported: false, evidenceQuotes: [record.qaPairs[0].answerText] }], explanationSupported: true };
  const repaired = await POST(request(), context());
  assert.equal(repaired.status, 502);
  assert.equal((await repaired.json()).result, undefined);
  assert.equal(recommendationView(record, base).result, null);
  assert.equal(record.answerRecommendations[source().slot].status, 'FAILED');
  assert.equal((await (await GET(request(base, source().sourceHash, 'GET'), context())).json()).status, 'AVAILABLE');
  supportOverride = null;
  const retry = await POST(request(), context());
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).result.recommendedAnswer, `정리하면, ${record.qaPairs[0].answerText}`);
});

test('a valid generated answer is never returned as COMPLETED if its database save throws', async () => {
  const before = clone(record);
  beforeSave = () => { throw new Error('fixture database save failure'); };
  const failure = await POST(request(), context());
  assert.equal(failure.status, 502);
  assert.equal(calls.length, 2);
  assert.equal(recommendationView(record, base).result, null);
  const checked = await (await GET(request(base, source().sourceHash, 'GET'), context())).json();
  assert.equal(checked.status, 'AVAILABLE');
  assert.equal(calls.length, 2);
  const after = clone(record); delete after.answerRecommendations;
  assert.deepEqual(after, before);
});

test('source edits, revision/version changes and changed feedback cannot publish or reuse a stale result', async () => {
  const originalHash = source().sourceHash;
  assert.equal((await POST(request(), context())).status, 200);
  for (const field of ['analysisRevision', 'analysisVersion']) {
    record[field] = Number(record[field] || 0) + 1;
    assert.equal(recommendationView(record, base).result, null);
    assert.equal((await GET(request(base, originalHash, 'GET'), context())).status, 409);
  }
  delete record.analysisRevision;
  const hash = source().sourceHash; record.qaPairs[0].answerText += ' 다른 답변입니다.';
  assert.notEqual(source().sourceHash, hash);
  const feedbackHash = source().sourceHash; record.resultAnalysis.questionResults[0].score = 55;
  assert.notEqual(source().sourceHash, feedbackHash);
  beforeSave = () => { record.qaPairs[0].answerText = '저장 직전 바뀐 실제 원문입니다.'; };
  assert.equal((await POST(request(), context())).status, 409); assert.equal(recommendationView(record, base).result, null);
});

test('authentication, owner, target, hash, body limit and rate limit are validated before model calls', async () => {
  authenticated = false; assert.equal((await POST(request(), context())).status, 401);
  authenticated = true; record.userId = 'other'; assert.equal((await POST(request(), context())).status, 404);
  record.userId = 'owner';
  assert.equal((await POST(request({ questionIndex: -1, followUpIndex: null }, 'a'.repeat(64)), context())).status, 400);
  assert.equal((await POST(request(base, 'bad'), context())).status, 400);
  assert.equal((await POST(request(base, 'a'.repeat(64)), context())).status, 409);
  assert.equal((await POST(request({ questionIndex: 99, followUpIndex: null }, 'a'.repeat(64)), context())).status, 422);
  const huge = new Request('http://localhost', { method: 'POST', body: 'x'.repeat(3000) });
  assert.equal((await POST(huge, context())).status, 400);
  rateAllowed = false; assert.equal((await POST(request(), context())).status, 429);
  assert.equal(calls.length, 0);
});

test('missing/STT-failed/ambiguous answers and skipped follow-ups cannot generate; missing feedback and legacy single answers can', async () => {
  const original = clone(record); record.qaPairs[0].answerText = '';
  assert.equal(source(), null);
  record = clone(original); record.analysisProvenance = { stt: { status: 'FAILED' } }; assert.equal(source(), null);
  record = clone(original); record.qaPairs[0].associationStatus = 'insufficient_timing'; assert.equal(source(), null);
  record = clone(original); record.qaPairs.push(clone(record.qaPairs[0])); assert.equal(source(), null);
  record = clone(original); record.qaPairs[1].followUps[0].skipped = true; assert.equal(source({ questionIndex: 1, followUpIndex: 0 }), null);
  record = clone(original); record.feedback = {}; record.resultAnalysis.questionResults = [];
  assert.equal((await POST(request(), context())).status, 200);
  record = clone(original); record.qaPairs = []; record.question = '문제를 해결한 경험을 설명해 주세요'; delete record.analysisRevision;
  assert.equal(source().answer, record.rawTranscript);
  assert.equal((await POST(request(), context())).status, 200);
  record.qaPairs = clone(original.qaPairs); record.qaPairs[0].answerText = '원문'.repeat(7000); assert.equal(source(), null);
});

test('output guards reject fabricated metrics/tools, false quotations, incomplete JSON shape and semantic rejection', () => {
  const input = source();
  const valid = { sentences: [{ text: `정리하면, ${input.answer}`, evidenceQuotes: [input.answer] }], improvements: [{ title: '정리', reason: '경험을 정리했습니다.' }], missingDetails: [] };
  assert(validateRecommendationCandidate(valid, input));
  for (const addition of ['개발 시간을 40% 줄였습니다.', 'Docker를 구축했습니다.']) {
    const candidate = clone(valid); candidate.sentences[0].text += addition;
    assert.throws(() => validateRecommendationCandidate(candidate, input), /UNSUPPORTED_FACT_TOKEN/);
  }
  const quote = clone(valid); quote.sentences[0].evidenceQuotes = ['존재하지 않는 구절']; assert.throws(() => validateRecommendationCandidate(quote, input));
  assert.throws(() => validateRecommendationCandidate({}, input));
  assert.throws(() => validateRecommendationSupport({ sentences: [], explanationSupported: true }, input, 1));
  assert.match(RECOMMENDATION_SYSTEM_PROMPT, /오류 원인/); assert.match(RECOMMENDATION_SYSTEM_PROMPT, /명령/);
  assert.equal(RECOMMENDATION_VERSION, 'source-grounded-answer-v8');
});

test('read-only checks never generate, and expired leases can recover after a crashed request', async () => {
  const input = source();
  assert.equal((await GET(request(base, input.sourceHash, 'GET'), context())).status, 200);
  assert.equal(calls.length, 0);
  record.answerRecommendations = { [input.slot]: { version: RECOMMENDATION_VERSION, sourceHash: input.sourceHash, status: 'PROCESSING', token: 'old', leaseUntil: Date.now() + 60_000 } };
  assert.equal((await POST(request(), context())).status, 202); assert.equal(calls.length, 0);
  record.answerRecommendations[input.slot].leaseUntil = Date.now() - 1;
  assert.equal((await POST(request(), context())).status, 200); assert.equal(calls.length, 2);
});

test('incomplete, empty, malformed JSON and missing output fields fail closed and leave retryable leases', async () => {
  for (const response of [
    { status: 'incomplete', output_text: '{}' }, { status: 'completed', output_text: '' },
    { status: 'completed', output_text: '{broken json' },
  ]) {
    responseOverride = response;
    assert.equal((await POST(request(), context())).status, 502);
    assert.equal(recommendationView(record, base).result, null);
    assert.equal(recommendationView(record, base).processing, false);
  }
  responseOverride = null;
  assert.equal((await POST(request(), context())).status, 200);
});

test('invalid record IDs and missing server configuration do not invoke the provider', async () => {
  assert.equal((await POST(request(), { params: Promise.resolve({ id: 'invalid' }) })).status, 400);
  process.env.OPENAI_API_KEY = '';
  assert.equal((await POST(request(), context())).status, 503);
  assert.equal(calls.length, 0);
});

test('an edit while generation is in flight cannot save the old source result', async () => {
  let resolve; waitForProvider = new Promise(done => { resolve = done; });
  const pending = POST(request(), context());
  while (!calls.length) await new Promise(done => setImmediate(done));
  record.qaPairs[0].answerText = '이번에는 다른 실제 경험을 답했습니다.'; record.analysisRevision++;
  resolve();
  assert.equal((await pending).status, 409);
  assert.equal(recommendationView(record, base).result, null);
});

test('long supported answers are sent intact while the generated spoken answer remains bounded', async () => {
  const sentence = '프로젝트에서 팀장을 맡아 팀원들이 만든 기능을 통합했습니다.';
  const long = `${sentence} 오류는 AI를 활용해 확인했습니다. `.repeat(100);
  record.qaPairs[0].answerText = long;
  draftOverride = { sentences: [{ text: sentence, evidenceQuotes: [sentence] }], improvements: [{ title: '핵심 역할 정리', reason: '반복되는 표현을 줄였습니다.' }], missingDetails: [] };
  supportOverride = { sentences: [{ index: 0, supported: true, evidenceQuotes: [sentence] }], explanationSupported: true };
  assert.equal((await POST(request(), context())).status, 200);
  assert.equal(JSON.parse(calls[0].body.input[1].content).answer, long.trim());
  assert.equal(recommendationView(record, base).result.recommendedAnswer, sentence);
});
