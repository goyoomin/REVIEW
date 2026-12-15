const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
require('./helpers/ts-support')();
let draft, verdict, calls, draftResponses;
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === 'openai') return class OpenAI { responses = { create: async body => {
    calls.push(body);
    return { status: 'completed', output_text: JSON.stringify(body.text.format.name === 'interview_answer_recommendation' ? draftResponses?.shift() ?? draft : verdict) };
  } }; };
  return originalLoad.call(this, name, ...args);
};
const { generateAnswerRecommendation, validateRecommendationCandidate, verifiedRecommendationDetails, RECOMMENDATION_SYSTEM_PROMPT } = require('../lib/generate-answer-recommendation.ts');
const { readRecommendedAnswer, recommendationPresentation } = require('../lib/recommended-answer.ts');
Module._load = originalLoad;
const originalKey = process.env.OPENAI_API_KEY;
test.after(() => { if (originalKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = originalKey; });
const source = (question, answer) => ({ question, answer, target: { questionIndex: 0, followUpIndex: null }, slot: 'slot', sourceHash: 'a'.repeat(64), feedback: { evaluation: [], strengths: [], improvements: [] }, context: null });
function setup(input, recommended, title, beforeQuote, afterQuote, guides = []) {
  draft = { sentences: [{ text: recommended, evidenceQuotes: [input.answer] }], improvements: [{ title, reason: '인용한 원문과 추천 답변에서 확인되는 표현 변경입니다.', beforeQuote, afterQuote }], missingDetails: guides };
  verdict = { sentences: [{ index: 0, supported: true, evidenceQuotes: [input.answer] }], explanationSupported: true, improvements: [{ index: 0, supported: true }], missingDetails: guides.map((_, index) => ({ index, supported: true })) };
  calls = [];
  draftResponses = undefined;
  process.env.OPENAI_API_KEY = 'fixture-key-no-network';
}

test('filler removal is explained as wording, with exact before/after evidence and only two existing model calls', async () => {
  const input = source('지원 동기를 말씀해 주세요.', '제가 지원한 이유는, 음... 백엔드 개발 경험을 서비스에 적용하고 싶었기 때문입니다.');
  setup(input, '제가 지원한 이유는 백엔드 개발 경험을 서비스에 적용하고 싶었기 때문입니다.', '간투어를 줄였어요', '이유는, 음... 백엔드', '이유는 백엔드', ['관련 경험: 실제로 적용한 경험이 있다면 본인 역할과 확인한 변화를 설명해 보세요.']);
  const result = await generateAnswerRecommendation(input);
  assert.equal(calls.length, 2);
  assert.equal(result.improvements[0].title, '간투어를 줄였어요');
  assert.equal(recommendationPresentation(result, input.answer).improvements.length, 1);
  assert.equal(recommendationPresentation(result, input.answer).guides[0].title, '관련 경험');
  assert.equal(JSON.parse(calls[0].input[1].content).question, input.question);
});

test('reordering and concise expression require actual changed spans; unchanged text cannot claim an improvement', () => {
  for (const [answer, recommended, label] of [
    ['결과를 확인했습니다. 먼저 원인을 분석했습니다.', '먼저 원인을 분석했습니다. 결과를 확인했습니다.', '순서를 정리했어요'],
    ['제가 맡았던 역할은 캐시를 구현하는 역할이었습니다.', '제 역할은 캐시 구현이었습니다.', '표현을 간결하게 정리했어요'],
  ]) {
    const input = source('경험을 설명해 주세요.', answer);
    setup(input, recommended, label, answer, recommended);
    const checked = validateRecommendationCandidate(draft, input);
    assert.equal(verifiedRecommendationDetails(checked.result, input, verdict).improvements.length, 1);
    checked.result.improvements[0].beforeQuote = '확인했습니다.';
    checked.result.improvements[0].afterQuote = '확인했습니다.';
    assert.equal(verifiedRecommendationDetails(checked.result, input, verdict).improvements.length, 0);
  }
});

test('overstated specificity is omitted without discarding the valid answer or inventing user experience', async () => {
  const input = source('자기소개를 해주세요.', '음... 저는 백엔드 개발을 공부했습니다.');
  setup(input, '저는 백엔드 개발을 공부했습니다.', '구체적인 프로젝트 성과를 추가했어요', '음... 저는', '저는', ['대표 경험: 직접 수행한 경험이 있다면 어떤 일을 맡았는지 설명해 보세요.']);
  verdict.improvements[0].supported = false;
  const result = await generateAnswerRecommendation(input);
  assert.equal(result.recommendedAnswer, draft.sentences[0].text);
  assert.deepEqual(result.improvements, []);
  assert.equal(result.missingDetails.length, 1);
  assert.equal(calls.length, 2);
});

test('already answered roles and irrelevant guides are filtered individually in the existing verification call', async () => {
  const input = source('기술을 선택한 근거와 한계를 설명해 주세요.', '저는 캐시를 직접 구현했습니다. 응답 지연을 줄이려고 선택했고 데이터 최신성에 한계가 있었습니다.');
  setup(input, '응답 지연을 줄이기 위해 캐시를 선택해 직접 구현했습니다. 다만 데이터 최신성에 한계가 있었습니다.', '역할 정리', '저는', '저는', ['본인 역할: 본인 역할이 없으니 추가해 주세요.', '대안 비교: 다른 방법도 검토했다면 선택 기준을 설명해 보세요.', '갈등 상황: 갈등 경험을 채워 넣으세요.']);
  verdict.missingDetails = [{ index: 0, supported: false }, { index: 1, supported: true }, { index: 2, supported: false }];
  const result = await generateAnswerRecommendation(input);
  assert.deepEqual(result.improvements, []);
  assert.deepEqual(result.missingDetails, [draft.missingDetails[1]]);
  assert.equal(calls.length, 2);
});

test('invalid, duplicate or unconfirmed explanation evidence is hidden while original saved results stay intact', () => {
  const input = source('질문', '직접 원인을 분석했습니다.'), result = { recommendedAnswer: '원인을 직접 분석했습니다.', improvements: [{ title: '순서 정리', reason: '확인한 순서를 정리했습니다.', beforeQuote: '직접 원인을', afterQuote: '원인을 직접' }], missingDetails: ['검토한 대안이 있다면 설명해 보세요.'] };
  const before = JSON.stringify(result);
  assert.deepEqual(verifiedRecommendationDetails(result, input, { explanationSupported: false }), { ...result, improvements: [], missingDetails: [] });
  assert.deepEqual(verifiedRecommendationDetails(result, input, { explanationSupported: true, improvements: [{ index: 0, supported: true }, { index: 0, supported: false }] }).improvements, []);
  assert.equal(recommendationPresentation(result, '다른 질문 답변').improvements.length, 0);
  assert.equal(JSON.stringify(result), before);
});

test('legacy saved answers need no new fields or regeneration and retain their body and unique guides', () => {
  const legacy = { recommendedAnswer: '기존에 저장된 추천 답변입니다.\n\n원문 경험을 정리했습니다.', improvements: [{ title: '구체성 향상', reason: '구체적으로 정리했습니다.' }], missingDetails: ['어떤 판단을 했나요?', '적용 방법: 실제 경험에 해당하는 내용을 설명해 보세요.'] };
  assert.deepEqual(readRecommendedAnswer(legacy), legacy);
  assert.deepEqual(recommendationPresentation(legacy, '원문').improvements, []);
  assert.deepEqual(recommendationPresentation(legacy, '원문').guides, [{ title: '', action: '어떤 판단을 했나요?' }, { title: '적용 방법', action: '실제 경험에 해당하는 내용을 설명해 보세요.' }]);
  assert.ok(readRecommendedAnswer({ ...legacy, improvements: [] }));
  assert.equal(readRecommendedAnswer({ recommendedAnswer: '본문만 있는 잘못된 응답' }), null);
  assert.match(RECOMMENDATION_SYSTEM_PROMPT, /이미 충분히 답한/);
});

test("a draft rejected for a new term is regenerated and verified within the same request", async () => {
  const input = source("5년 후 어떤 개발자가 되고 싶나요?", "서비스 안정성을 책임지는 개발자로 성장하고 싶습니다.");
  setup(input, "서비스 안정성을 책임지는 개발자가 되기 위해 장애 영향을 파악하는 방법을 익히겠습니다.", "실행 계획", input.answer, "장애 영향을 파악하는 방법을 익히겠습니다.");
  draftResponses = [
    { ...draft, sentences: [{ text: "SLO를 도입해 안정성을 높이겠습니다.", evidenceQuotes: [input.answer] }] },
    draft,
  ];
  const result = await generateAnswerRecommendation(input);
  assert.equal(result.recommendedAnswer, draft.sentences[0].text);
  assert.equal(calls.length, 3);
  assert.match(calls[1].input[0].content, /이전 초안이 원문 검증을 통과하지 못했습니다/);
});

test("rejected fabricated drafts fail rather than returning a fixed template", async () => {
  const input = source("가장 기억에 남는 프로젝트 경험은 무엇인가요?", "프로젝트에서 결제 기능을 담당했습니다.");
  setup(input, "결제 기능 개선으로 전환율을 30% 올렸습니다.", "성과", input.answer, "전환율");
  await assert.rejects(generateAnswerRecommendation(input), /RECOMMENDATION_VALIDATION_FAILED/);
  assert.equal(calls.length, 2);
});

test('verbatim copies and punctuation-only edits are rejected even with valid original evidence', () => {
  const input = source('경험을 설명해 주세요.', '팀원들과 역할을 나누고 결제 기능을 구현했습니다.');
  for (const text of [input.answer, '팀원들과 역할을 나누고, 결제 기능을 구현했습니다!']) {
    setup(input, text, '정리', input.answer, text);
    assert.throws(() => validateRecommendationCandidate(draft, input), /UNCHANGED_RECOMMENDATION/);
  }
});

test('filler-filled drafts are retried while verbatim evidence may retain the original fillers', async () => {
  const input = source('프로젝트 역할을 설명해 주세요.', '음, 저는 결제 기능을 구현했습니다. 어, 팀원들과 역할을 나눴습니다.');
  setup(input, '팀원들과 역할을 나눠 제가 담당한 결제 기능을 구현했습니다.', '핵심 역할 정리', input.answer, '제가 담당한 결제 기능을 구현했습니다.');
  draftResponses = [{ ...draft, sentences: [{ text: input.answer, evidenceQuotes: [input.answer] }] }, draft];
  const result = await generateAnswerRecommendation(input);
  assert.equal(result.recommendedAnswer, draft.sentences[0].text);
  assert.equal(calls.length, 3);
  assert.equal(JSON.parse(calls[1].input[1].content).answer, input.answer);
  assert.match(calls[1].input[0].content, /필러와 말버릇을 제거/);
});

test('repeated filler rejection fails without returning a practice fallback', async () => {
  const input = source('프로젝트 경험을 설명해 주세요.', '음... 어, 그러니까, 저는 결제 기능을 담당했습니다.');
  setup(input, input.answer, '정리', input.answer, input.answer);
  await assert.rejects(generateAnswerRecommendation(input), /RECOMMENDATION_VALIDATION_FAILED/);
  assert.equal(calls.length, 2);
});

test('meaningful demonstratives, pronouns and quantities are preserved rather than treated as fillers', () => {
  const input = source('경험을 설명해 주세요.', '그 경험에서 저는 약간의 차이를 확인했습니다.');
  setup(input, '저는 그 경험에서 약간의 차이를 확인했습니다.', '표현 정리', input.answer, '저는 그 경험에서');
  assert.equal(validateRecommendationCandidate(draft, input).result.recommendedAnswer, draft.sentences[0].text);
});
