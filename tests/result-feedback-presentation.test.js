const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/ts-support')();
const { allocateVisibleFeedback, feedbackLead, overviewFeedback, conciseQuestionEvaluation } = require('../lib/result-feedback-presentation.ts');

test('visible allocation preserves paragraph boundaries and removes only exact covered sentences', () => {
  const groups = [['전체 평가입니다.\n\n고유한 근거입니다.'], ['전체 평가입니다.', '실제 강점입니다.'], ['실제 강점입니다. 독립적인 개선 방향입니다.']];
  const before = JSON.stringify(groups);
  assert.deepEqual(allocateVisibleFeedback(groups), [['전체 평가입니다.\n\n고유한 근거입니다.'], ['실제 강점입니다.'], ['독립적인 개선 방향입니다.']]);
  assert.equal(JSON.stringify(groups), before);
});

test('summary lead is a complete stored sentence or paragraph, with all remaining text accessible', () => {
  const first = '프로젝트의 문제와 행동을 연결한 답변입니다.';
  const tail = '구체적인 경험을 순서에 맞게 설명했습니다. '.repeat(40).trim();
  assert.deepEqual(feedbackLead(first + '\n\n' + tail), { lead: first, detail: tail });
  assert.deepEqual(feedbackLead(first + ' ' + tail), { lead: first, detail: tail });
  const unbroken = '긴문장'.repeat(180);
  assert.deepEqual(feedbackLead(unbroken), { lead: unbroken, detail: '' });
});

test('overview keeps unique feedback and joined practice aliases exactly once without writing records', () => {
  const record = { resultAnalysis: { summary: '유효한 종합 평가입니다.', strengths: ['강점입니다.'], improvements: ['보완점입니다.'], nextActions: ['첫 연습입니다.', '둘째 연습입니다.'] }, feedback: { strength: '강점입니다.', example: '첫 연습입니다. 둘째 연습입니다. 독립된 연습입니다.' } };
  const before = JSON.stringify(record), view = overviewFeedback(record, true);
  assert.deepEqual(view.nextActions, ['첫 연습입니다.', '둘째 연습입니다.', '독립된 연습입니다.']);
  assert.equal(view.summary[0], record.resultAnalysis.summary);
  assert.equal(JSON.stringify(record), before);
  assert.deepEqual(overviewFeedback(record, false), { summary: [], strengths: [], improvements: [], nextActions: [] });
  assert.deepEqual(overviewFeedback({}, true), { summary: [], strengths: [], improvements: [], nextActions: [] });
});

test('question display preserves actual long answer quotations and unique evaluation', () => {
  const answer = '실제 프로젝트에서 사용한 방법과 판단 근거를 설명했습니다. 수치와 실제 경험을 구분하여 결과를 전달했습니다.';
  const evaluated = `“${answer}”에서 근거가 확인됩니다.`;
  assert.deepEqual(conciseQuestionEvaluation([evaluated], answer), [evaluated]);
  const unmatched = '“다른 답변에서만 등장하는 아주 긴 인용문이므로 이 답변의 실제 발화와 일치하지 않습니다. 임의로 제거하지 않습니다.”라는 평가입니다.';
  assert.deepEqual(conciseQuestionEvaluation([unmatched], answer), [unmatched]);
  assert.deepEqual(conciseQuestionEvaluation(['“실제 경험”을 언급했습니다.'], answer), ['“실제 경험”을 언급했습니다.']);
});
