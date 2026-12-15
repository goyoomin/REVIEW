const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/ts-support')();
const { selectedResultQuestion, questionFeedbackHref } = require('../lib/result-question-navigation.ts');
const { buildAnswerReviewItems } = require('../lib/answer-review.ts');
const { formatSpeechRange } = require('../lib/speech-display.ts');
const { cleanFeedbackEvidence } = require('../lib/feedback-evidence-display.ts');
const { summarizeInterviewStatistics } = require('../lib/interview-statistics.ts');

test('source feedback links select all three stable IDs, including reordered questions and follow-ups', () => {
  const questions = [{ id: 'q3' }, { id: 'q1' }, { id: 'q2' }];
  for (const [i, q] of questions.entries()) {
    const url = new URL(questionFeedbackHref(q.id, i), 'http://fixture');
    assert.equal(selectedResultQuestion(questions, url.searchParams.get('questionId'), url.searchParams.get('question')), i);
    assert.equal(selectedResultQuestion([...questions].reverse(), q.id, String(i)), 2 - i);
  }
  assert.equal(selectedResultQuestion(questions, undefined, '2'), 2);
  assert.equal(selectedResultQuestion(questions, undefined, '0.5'), 0);
  assert.equal(selectedResultQuestion(questions), 0);
  const turns = buildAnswerReviewItems([{ questionId: 'q2', questionIndex: 1, questionText: '질문2', followUps: [{ question: '꼬리' }] }]);
  assert.deepEqual(turns.map(turn => turn.feedbackQuestionId), ['q2', 'q2']);
});

test('speech ranges attach exactly one saved unit without changing legacy WPM to SPM', () => {
  for (const input of ['250~320', '250~320 SPM', '250~320 SPM SPM', '250~320 spm']) assert.equal(formatSpeechRange(input), '250~320 SPM');
  assert.equal(formatSpeechRange('120~180 WPM', 'SPM'), '120~180 WPM');
  assert.equal(formatSpeechRange('120~180 단어/분', 'SPM'), '120~180 WPM');
  assert.equal(formatSpeechRange('120~180', 'WPM'), '120~180 WPM');
  assert.equal(formatSpeechRange(null), '');
});

test('unfinished evidence markers disappear while exact quotes and unique reasoning remain', () => {
  const normal = '“API 캐시를 도입했습니다”라는 발화에서 행동을 확인했습니다.';
  assert.equal(cleanFeedbackEvidence(normal), normal);
  assert.equal(cleanFeedbackEvidence('구체적인 행동이 드러납니다. 근거: [내 답변 참조]'), '구체적인 행동이 드러납니다.');
  assert.equal(cleanFeedbackEvidence('근거: [실제 답변 참조]'), '');
  assert.equal(cleanFeedbackEvidence('[내 답변 참조]'), '');
  assert.equal(cleanFeedbackEvidence('저장된 평가입니다.'), '저장된 평가입니다.');
  const long = normal.repeat(100);
  assert.equal(cleanFeedbackEvidence(long), long);
});

test('66 batch-weighted versus 68 record-weighted reproduction uses every valid saved record once', () => {
  const records = [72, 72, 60].map((overallScore, i) => ({ _id: i, batchId: i < 2 ? 'batch-A' : 'batch-B', analysisStatus: 'COMPLETED', resultAnalysis: { overallScore } }));
  assert.equal(((72 + 72) / 2 + 60) / 2, 66);
  const before = JSON.stringify(records);
  assert.deepEqual(summarizeInterviewStatistics(records), { totalCount: 3, measuredCount: 3, excludedCount: 0, avgScore: 68 });
  assert.equal(JSON.stringify(records), before);
  records.push({ analysisStatus: 'FAILED', resultAnalysis: { overallScore: 100 } }, { analysisStatus: 'PENDING', resultAnalysis: { overallScore: 100 } }, { analysisStatus: 'COMPLETED' });
  assert.equal(summarizeInterviewStatistics(records).excludedCount, 3);
  records.pop(); records.pop(); records.pop(); records.shift();
  assert.equal(summarizeInterviewStatistics(records).avgScore, 66);
  records[0].resultAnalysis.overallScore = 80;
  assert.equal(summarizeInterviewStatistics(records).avgScore, 70);
  assert.equal(summarizeInterviewStatistics([{ resultAnalysis: { overallScore: 0 } }]).avgScore, 0);
  assert.equal(summarizeInterviewStatistics([]).avgScore, null);
});
