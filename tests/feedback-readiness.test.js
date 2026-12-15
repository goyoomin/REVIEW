const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { hasNarrativeFeedback } = require("../lib/feedback-readiness.ts");
const { normalizeFeedbackStageStatus, getUploadAnalysisAction } = require("../lib/upload-analysis-orchestration.ts");

test("a score-derived summary with empty lists must trigger narrative generation", () => {
  const result = { summary: "말하기 속도 점수가 상대적으로 높고...", strengths: [], improvements: [], nextActions: [], overallScore: 80 };
  assert.equal(hasNarrativeFeedback(null, result), false);
  const feedbackStatus = normalizeFeedbackStageStatus("COMPLETED", hasNarrativeFeedback(null, result));
  assert.equal(feedbackStatus, "PENDING");
  assert.equal(getUploadAnalysisAction({ hasRecord: true, transcriptReady: true, mediaReady: true, mediaKind: "video", nonverbalStatus: "COMPLETED", feedbackStatus }), "RUN_FEEDBACK");
});

test("completed narratives are reused, while valid hesitation-only feedback needs no invented strength", () => {
  const feedback = { summary: "실제 답변 평가", strengths: [], improvement: "내용 답변을 먼저 구성하세요", nextPracticeTips: ["결론 한 문장을 연습하세요"] };
  assert.equal(hasNarrativeFeedback(feedback), true);
  assert.equal(normalizeFeedbackStageStatus("PARTIAL", hasNarrativeFeedback(feedback)), "PARTIAL");
  assert.equal(hasNarrativeFeedback(null, { summary: "총평", improvements: ["보완점"], nextActions: ["실천 행동"] }), true);
  assert.equal(hasNarrativeFeedback({ summary: "총평", improvements: [" ", null], nextPracticeTips: ["행동"] }), false);
  assert.equal(normalizeFeedbackStageStatus("PROCESSING", false), "PROCESSING");
  assert.equal(normalizeFeedbackStageStatus("FAILED", false), "FAILED");
});
