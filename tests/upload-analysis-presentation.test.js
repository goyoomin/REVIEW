const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { normalizeUploadFeedback, uploadPipelineHeadline, measuredNumber } = require("../lib/upload-analysis-presentation.ts");

test("saved canonical feedback is shown even when the legacy feedback object is empty", () => {
  const result = { summary: "저장된 총평", strengths: ["강점"], improvements: ["보완점"], nextActions: ["다음 행동"] };
  const before = JSON.stringify(result);
  assert.deepEqual(normalizeUploadFeedback({}, result), { ...result, example: "", generationSource: undefined, generationMessage: "" });
  assert.equal(JSON.stringify(result), before);
});
test("legacy feedback and practice tips remain visible without generating fallback copy", () => {
  assert.equal(normalizeUploadFeedback(null, {}), null);
  const value = normalizeUploadFeedback({ summary: "기존 총평", strength: "강점", improvement: "보완점", nextPracticeTips: ["연습"], example: "예시" }, { strengths: [] });
  assert.deepEqual(value.nextActions, ["연습"]);
  assert.deepEqual(value.strengths, ["강점"]);
  assert.equal(value.example, "예시");
});
test("failures, pending stages and partial completion never claim all analyses completed", () => {
  const stages = (...states) => states.map(state => ({ state }));
  assert.match(uploadPipelineHeadline(stages("완료", "실패")), /실패/);
  assert.match(uploadPipelineHeadline(stages("완료", "부분 완료")), /부분 완료/);
  assert.match(uploadPipelineHeadline(stages("완료", "대기")), /준비/);
  assert.match(uploadPipelineHeadline(stages("분석 중", "완료")), /진행 중/);
  assert.equal(uploadPipelineHeadline(stages("완료", "오디오 · 건너뜀")), "모든 분석 완료");
});
test("displayed measurements preserve real zero without coercing missing values", () => {
  assert.equal(measuredNumber(0), 0);
  for (const value of [null, undefined, "", "0", NaN]) assert.equal(measuredNumber(value), null);
});
