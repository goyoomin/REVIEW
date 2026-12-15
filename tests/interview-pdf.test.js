const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createHash } = require('node:crypto');
require('./helpers/ts-support')();
const originalLoad = Module._load;
let owner, records, queries, renderError, rateLimited;
Module._load = function(request, ...args) {
  if (request === '@/lib/api/rate-limit') return { checkApiRateLimit: async () => rateLimited ? { ok: false, retryAfterSeconds: 30 } : { ok: true } };
  if (request === 'openai') return class OpenAI {};
  if (request === '@/lib/mongodb') return async () => {};
  if (request === '@/lib/record-ownership') return { getCurrentRecordOwner: async () => owner, getRecordOwnerFilter: actor => ({ userId: actor.userId }) };
  if (request === '@/models/Transcript') return { findOne: filter => { queries.push(filter); return { lean: async () => records.find(record => record._id === filter._id && record.userId === filter.userId) ?? null }; } };
  if (request === '@/lib/models/NonverbalAnalysis') return { findOne: filter => { queries.push(filter); return { sort() { return this; }, lean: async () => null }; } };
  if (request === '@/lib/pdf/render-interview-report') {
    const actual = originalLoad.call(this, request, ...args);
    return { renderInterviewReport: report => { if (renderError) throw new Error('fixture failure with no secret exposure'); return actual.renderInterviewReport(report); } };
  }
  return originalLoad.call(this, request, ...args);
};
const { buildInterviewReport } = require('../lib/pdf/interview-report-data.ts');
const { INTERVIEW_REPORT_TEMPLATE_VERSION } = require('../lib/pdf/report-version.ts');
const { renderInterviewReport } = require('../lib/pdf/render-interview-report.ts');
const { GET } = require('../app/api/records/[id]/pdf/route.ts');
const { buildRecordScoreSummary } = require('../lib/record-score-summary.ts');
const { reportFixture, reportScenarios } = require('./helpers/pdf-fixtures');
Module._load = originalLoad;
const request = new Request('http://localhost/api/records/2123456789abcdef01234567/pdf');
const args = id => ({ params: Promise.resolve({ id }) });
test.beforeEach(() => { owner = { userId: '0123456789abcdef01234567' }; records = [reportFixture()]; queries = []; renderError = rateLimited = false; });

test('PDF throttling returns retry guidance before rendering any private report', async () => {
  rateLimited = true;
  renderError = true;
  const response = await GET(request, args(records[0]._id));
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '30');
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
});

test('report uses the exact detail score display and only persisted competency and narrative data', () => {
  const record = reportFixture();
  const before = JSON.stringify(record);
  const report = buildInterviewReport(record);
  assert.equal(report.scores.overall, record.resultAnalysis.overallScore);
  assert.equal(report.scores.state, 'ready');
  assert.equal(report.competencies.find(item => item.key === 'structure').score, 75);
  assert.equal(report.questions.length, 2);
  assert.equal(report.questions[0].score, 0);
  assert.equal(report.summary, record.resultAnalysis.summary);
  assert.equal(report.questions[1].followUps.length, 1);
  assert.equal(JSON.stringify(record), before);
  delete record.resultAnalysis.competencyScores;
  record.feedback.metricScores = {};
  assert.ok(buildInterviewReport(record).competencies.every(item => item.score === null), 'never synthesize missing competencies from transcripts');
});

test('pending/failed/missing/zero/legacy and audio-only states remain distinct', () => {
  const cases = reportScenarios();
  for (const key of ['processing', 'failed', 'empty']) {
    const report = buildInterviewReport(cases[key]);
    assert.equal(report.scores.overall, null);
    assert.ok(report.competencies.every(item => item.score === null));
    assert.equal(report.summary, '');
  }
  assert.equal(buildInterviewReport(cases.zero).scores.overall, 0);
  assert.equal(buildInterviewReport(cases.zero).nonverbal.metrics[0].score, 0);
  const skippedVideo = reportFixture({ nonverbalStatus: 'SKIPPED' });
  assert.match(buildInterviewReport(skippedVideo).interviewType, /영상/);
  assert.equal(buildInterviewReport(skippedVideo).nonverbal.available, false);
  const smallObservation = reportFixture();
  smallObservation.analysis.nonverbal.expressionScore = 0.5;
  assert.equal(buildInterviewReport(smallObservation).nonverbal.metrics.find(item => item.label === '표정').score, 0.5, 'observation values never become newly rescaled scores');
  assert.equal(buildInterviewReport(cases.audio).nonverbal.available, false);
  assert.match(buildInterviewReport(cases.audio).nonverbal.message, /분석 대상 아님/);
  assert.equal(buildInterviewReport(cases['missing-voice']).speech.spm, null);
  assert.equal(buildInterviewReport(cases.legacy).competencies.find(item => item.key === 'specificity').score, null);
  assert.equal(buildInterviewReport(cases.legacy).questions[0].feedback[0], '직무와 경험의 연결이 보입니다.');
});

test('every saved question, including unpaired stored feedback and follow-ups, stays in the report', () => {
  const record = reportFixture();
  record.resultAnalysis.questionResults.push({ questionIndex: 2, questionText: '별도 저장 질문', strengths: ['별도 강점'] });
  const report = buildInterviewReport(record);
  assert.equal(report.questions.length, 3);
  assert.equal(report.questions[2].question, '별도 저장 질문');
  assert.equal(report.questions[1].followUps[0].feedback, '비교한 기준을 구체적으로 설명했습니다.');
});

test('filename uses interview date in Korea and a safe report code without exposing user/record identifiers', () => {
  const report = buildInterviewReport(reportFixture());
  assert.match(report.fileName, /^REVIEW_면접결과_2026-10-21_[a-f0-9]{8}\.pdf$/);
  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes(records[0].userId));
  assert.ok(!serialized.includes(records[0]._id));
  assert.match(buildInterviewReport({ createdAt: 'invalid' }).fileName, /날짜미상/);
  assert.ok(!JSON.stringify(buildInterviewReport({ ...reportFixture(), user: { name: 'PRIVATE-NAME' }, fileUrl: 'PRIVATE-TOKEN', email: 'PRIVATE-EMAIL' })).includes('PRIVATE-'));
});

test('PDF endpoint denies anonymous, foreign, malformed and absent records before rendering', async () => {
  const id = records[0]._id;
  owner = null;
  assert.equal((await GET(request, args(id))).status, 401);
  assert.equal(queries.length, 0);
  owner = { userId: 'another-user' };
  assert.equal((await GET(request, args(id))).status, 404);
  assert.equal((await GET(request, args('invalid'))).status, 400);
  assert.equal((await GET(request, args('0123456789abcdef01234568'))).status, 404);
});

test('owned download is a noncached PDF attachment, leaves data untouched and reports safe generation errors', async () => {
  const before = JSON.stringify(records);
  const response = await GET(request, args(records[0]._id));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.match(response.headers.get('content-disposition'), /attachment;.*filename\*=UTF-8''REVIEW_/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const downloaded = Buffer.from(await response.arrayBuffer());
  assert.equal(downloaded.subarray(0, 5).toString(), '%PDF-');
  assert.equal(response.headers.get('x-review-pdf-template'), INTERVIEW_REPORT_TEMPLATE_VERSION);
  assert.equal(response.headers.get('x-review-pdf-sha256'), createHash('sha256').update(downloaded).digest('hex'));
  assert.equal(JSON.stringify(records), before);
  renderError = true;
  const diagnostics = [];
  const originalError = console.error;
  let failed;
  try {
    console.error = (...values) => diagnostics.push(values);
    failed = await GET(request, args(records[0]._id));
  } finally { console.error = originalError; }
  assert.deepEqual(diagnostics, [['[interview-pdf] Generation failed', { stage: 'render', errorType: 'Error', errorCode: undefined }]]);
  assert.ok(!JSON.stringify(diagnostics).includes('fixture failure'));
  assert.equal(failed.status, 500);
  assert.match(failed.headers.get('content-type'), /application\/json/);
  assert.equal((await failed.json()).error, 'PDF를 생성하지 못했습니다. 다시 시도해 주세요.');
});

test('long Korean/English content generates a complete multipage document without truncating the last question', async () => {
  const record = reportScenarios().long;
  const report = buildInterviewReport(record);
  assert.equal(report.questions.length, 5);
  assert.match(report.questions[4].improvements[0], /QUESTION-END-5/);
  const pdf = await renderInterviewReport(report);
  assert.ok(pdf.length > 20_000);
  assert.match(pdf.subarray(-40).toString(), /%%EOF/);
});

test('missing interview date still downloads with an ASCII fallback and UTF-8 filename', async () => {
  delete records[0].createdAt;
  const response = await GET(request, args(records[0]._id));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /unknown-date/);
  assert.ok(response.headers.get('content-disposition').includes(encodeURIComponent('날짜미상')));
});

test('PDF removes copied evaluation strengths without merging distinct questions or mutating saved data', () => {
  const record = reportFixture();
  const evaluation = record.feedback.questionFeedbacks[0].feedback;
  record.resultAnalysis.questionResults[0].strengths = [evaluation, '  ' + evaluation + '  ', '독립적으로 저장된 강점입니다.'];
  record.resultAnalysis.questionResults[1].strengths = ['다른 질문의 강점입니다.'];
  const before = JSON.stringify(record);
  const report = buildInterviewReport(record);
  assert.deepEqual(report.questions[0].feedback, [evaluation]);
  assert.deepEqual(report.questions[0].strengths, ['독립적으로 저장된 강점입니다.']);
  assert.deepEqual(report.questions[1].feedback, ['분류 미확인 저장 피드백: 다른 질문의 강점입니다.']);
  assert.deepEqual(report.questions[1].strengths, []);
  assert(report.questions[1].feedback.some(value => value.includes('다른 질문의 강점입니다.')), 'origin-unknown canonical text is preserved under a neutral label');
  assert.equal(JSON.stringify(record), before);
});

test('PDF practice guide deduplicates only matching saved sentences and preserves distinct actions', () => {
  const record = reportFixture();
  record.resultAnalysis.nextActions = [...record.feedback.improvements, '구체적인 연습을 매일 수행하세요.', '구체적인 연습을 매일 수행하세요!'];
  record.feedback.nextPracticeTips = ['숫자와 사례를 포함한 별도의 연습 방법입니다.'];
  const report = buildInterviewReport(record);
  assert.deepEqual(report.nextActions, ['구체적인 연습을 매일 수행하세요.', '숫자와 사례를 포함한 별도의 연습 방법입니다.']);
  assert.deepEqual(report.improvements, record.feedback.improvements);
});

test('PDF prefers individual strength/improvement arrays over their concatenated aliases', () => {
  const record = reportFixture();
  record.feedback.strengths = ['실제 강점 A입니다.', '실제 강점 B입니다.'];
  record.feedback.improvements = Array.from({ length: 5 }, (_, i) => `실제 보완점 ${i + 1}입니다.`);
  for (const [field, alias] of [['strengths', 'strength'], ['improvements', 'improvement']]) {
    record.resultAnalysis[field] = [...record.feedback[field]];
    record.feedback[alias] = record.feedback[field].join(' ');
  }
  const before = JSON.stringify(record), report = buildInterviewReport(record);
  assert.deepEqual(report.strengths, record.feedback.strengths);
  assert.deepEqual(report.improvements, record.feedback.improvements);
  assert.equal(report.strengths.length, 2);
  assert.equal(report.improvements.length, 5);
  assert.equal(JSON.stringify(record), before);
});

test('PDF retains independent alias observations without repeating covered sentences', () => {
  const record = reportFixture();
  record.resultAnalysis.strengths = ['확인한 강점입니다.'];
  record.feedback.strengths = ['다른 저장 강점입니다.'];
  record.feedback.strength = '확인한 강점입니다. 별도로 저장한 독립적인 관찰입니다.';
  record.resultAnalysis.improvements = ['확인한 보완점입니다.'];
  record.feedback.improvements = [];
  record.feedback.improvement = '별도 문장 부호가 없는 독립적인 안내';
  const report = buildInterviewReport(record);
  assert.deepEqual(report.strengths, ['확인한 강점입니다.', '다른 저장 강점입니다.', '별도로 저장한 독립적인 관찰입니다.']);
  assert.deepEqual(report.improvements, ['확인한 보완점입니다.', '별도 문장 부호가 없는 독립적인 안내']);
});

test('PDF legacy singular-only feedback survives missing, empty and invalid arrays', () => {
  for (const array of [undefined, [], [null, '', 123], 'invalid']) {
    const record = reportFixture();
    record.resultAnalysis.strengths = array; record.feedback.strengths = array;
    record.resultAnalysis.improvements = array; record.feedback.improvements = array;
    record.feedback.strength = '기존에 별도로 저장된 강점입니다.';
    record.feedback.improvement = '기존에 별도로 저장된 개선점입니다.';
    const report = buildInterviewReport(record);
    assert.deepEqual(report.strengths, [record.feedback.strength]);
    assert.deepEqual(report.improvements, [record.feedback.improvement]);
  }
});

test('PDF exact alias deduplication handles whitespace and keeps ambiguous independent prose', () => {
  const record = reportFixture();
  record.resultAnalysis.strengths = ['첫 관찰', '둘째 관찰']; record.feedback.strengths = [];
  record.feedback.strength = '  첫 관찰\n 둘째 관찰  ';
  assert.deepEqual(buildInterviewReport(record).strengths, ['첫 관찰', '둘째 관찰']);
  record.feedback.strength = '첫 관찰과 다른 독립적인 내용일 수 있는 문장';
  assert(buildInterviewReport(record).strengths.includes(record.feedback.strength));
});

test('separate report identities never substitute another record question feedback', () => {
  const first = reportFixture({ _id: '1123456789abcdef01234567' });
  const second = reportFixture({ _id: '6ae0f5039232841c42784cea' });
  second.feedback.questionFeedbacks = second.qaPairs.map((q, i) => ({ questionIndex: i, questionText: q.questionText, feedback: `이 기록 질문 ${i + 1}의 독립된 평가입니다.`, improvement: `이 기록 질문 ${i + 1}의 독립된 수정 방향입니다.` }));
  second.resultAnalysis.questionResults.forEach(q => { q.strengths = []; q.improvements = []; });
  const report = buildInterviewReport(second);
  assert.equal(report.code, 'ed533642');
  assert.notEqual(buildInterviewReport(first).code, report.code);
  assert.notEqual(report.questions[0].feedback[0], report.questions[1].feedback[0]);
  assert.notEqual(report.questions[0].improvements[0], report.questions[1].improvements[0]);
});

test('PDF separates a raw media filename from its readable title and preserves renamed titles', () => {
  const raw = buildInterviewReport(reportFixture({ fileName: 'KakaoTalk_20260429_171340994.mp4' }));
  assert.equal(raw.title, '영상 면접 평가');
  assert.equal(raw.sourceName, 'KakaoTalk_20260429_171340994.mp4');
  const renamed = buildInterviewReport(reportFixture({ fileName: '백엔드 개발자 2차 면접' }));
  assert.equal(renamed.title, '백엔드 개발자 2차 면접');
  assert.equal(renamed.sourceName, '');
  const live = buildInterviewReport(reportFixture({ fileName: 'live-interview-12345.webm', interviewMode: 'LIVE' }));
  assert.equal(live.sourceName, '');
});

test('redesigned PDF retains every detail score, domain, competency, question score and measured speech value', () => {
  for (const record of Object.values(reportScenarios())) {
    const report = buildInterviewReport(record);
    assert.deepEqual(report.scores, buildRecordScoreSummary(record));
    if (report.ready && record.analysis?.speakingSpeed?.spm) assert.equal(report.speech.spm, record.analysis.speakingSpeed.spm);
    if (report.ready && record.analysis?.fillerWord?.status === 'analyzed') assert.equal(report.speech.fillerCount, record.analysis.fillerWord.count);
    for (const question of report.questions) {
      const original = record.resultAnalysis?.questionResults?.find(item => item.questionIndex + 1 === question.index);
      if (report.ready && original?.score !== undefined) assert.equal(question.score, original.score);
    }
  }
});

test('legacy single-answer records retain the actual answer without copying a whole transcript to multiple questions', () => {
  const record = reportScenarios().legacy;
  assert.equal(buildInterviewReport(record).questions[0].answer, record.transcriptText);
  record.feedback.questionFeedbacks.push({ questionIndex: 1, questionText: '별도 질문', feedback: '별도 평가' });
  assert.ok(buildInterviewReport(record).questions.every(question => question.answer === ''));
});

test('PDF preserves concrete long quotations without generating unfinished reference markers', () => {
  const record = reportScenarios()['quoted-evidence'];
  const before = JSON.stringify(record);
  const report = buildInterviewReport(record);
  assert.equal(report.questions[0].answer, record.qaPairs[0].answerText);
  assert.match(report.questions[0].feedback[0], /QUOTE-REASON-KEPT/);
  assert.ok(report.questions[0].feedback[0].includes(record.qaPairs[0].answerText));
  assert.ok(!report.questions[0].feedback[0].includes('[실제 답변 참조]'));
  assert.equal(JSON.stringify(record), before);
  record.feedback.questionFeedbacks[0].feedback = '다른 사람의 “답변과 일치하지 않는 장문의 인용 문장입니다. 이 인용은 사실 확인을 할 수 없으므로 PDF에서 임의로 삭제하면 안 됩니다.”라는 표현은 고유한 평가입니다.';
  assert.equal(buildInterviewReport(record).questions[0].feedback[0], record.feedback.questionFeedbacks[0].feedback);
  record.feedback.questionFeedbacks[0].feedback = '“응답 시간”이라는 표현을 사용했습니다.';
  assert.equal(buildInterviewReport(record).questions[0].feedback[0], record.feedback.questionFeedbacks[0].feedback);
  record.feedback.questionFeedbacks[0].feedback = '실제 답변: ' + record.qaPairs[0].answerText + ' 고유한 평가 근거는 보존합니다.';
  assert.equal(buildInterviewReport(record).questions[0].feedback[0], record.feedback.questionFeedbacks[0].feedback);
  record.feedback.questionFeedbacks[0].feedback = '고유한 평가입니다. 근거: [내 답변 참조]';
  assert.equal(buildInterviewReport(record).questions[0].feedback[0], '고유한 평가입니다.');
});

test('PDF practice aliases never re-add joined actions and retain independent trailing instructions', () => {
  const record = reportScenarios()['quoted-evidence'];
  assert.deepEqual(buildInterviewReport(record).nextActions, record.resultAnalysis.nextActions);
  record.feedback.example += ' 새롭게 저장된 행동 안내입니다.';
  assert.deepEqual(buildInterviewReport(record).nextActions, [...record.resultAnalysis.nextActions, '새롭게 저장된 행동 안내입니다.']);
});

test('PDF preserves paragraph breaks, question association and missing scores without modifying stored data', () => {
  for (const name of ['special-characters', 'many-questions', 'partial-metrics', 'nonverbal-failed', 'huge-question-feedback']) {
    const record = reportScenarios()[name], before = JSON.stringify(record);
    const report = buildInterviewReport(record);
    report.questions.forEach((question, i) => {
      assert.equal(question.answer, record.qaPairs[i].answerText);
      assert.equal(question.question, record.qaPairs[i].questionText);
    });
    assert.equal(JSON.stringify(record), before);
    if (name === 'partial-metrics') {
      assert.equal(report.competencies.find(metric => metric.key === 'relevance').score, 0);
      assert.equal(report.competencies.find(metric => metric.key === 'structure').score, null);
    }
    if (name === 'nonverbal-failed') {
      assert.equal(report.nonverbal.available, false);
      assert.match(report.nonverbal.message, /실패/);
    }
  }
});
