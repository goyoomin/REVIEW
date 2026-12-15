const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
require("./helpers/ts-support")();
const load = Module._load;
Module._load = function(request, ...args) { if (request === "openai") return class OpenAI {}; return load.call(this, request, ...args); };
const { buildRecordScoreSummary } = require("../lib/record-score-summary.ts");
const { buildDetailScoreSummary } = require("../lib/detail-score-summary.ts");
const { recomputeStoredInterviewResult } = require("../lib/interview-result-recompute.ts");
Module._load = load;
function record() {
  const transcript = "저는 프로젝트에서 지연 원인을 분석했습니다. 먼저 캐시를 도입하고 응답 속도를 30% 개선했습니다. 결과적으로 팀의 서비스 안정성을 높였습니다.";
  const value = { analysisStatus: "COMPLETED", fileName: "test.mp4", normalizedTranscript: transcript, question: "맡은 역할은?", qaPairs: [{questionId: "q1", questionIndex: 0, questionText: "맡은 역할은?", answerText: transcript}], analysis: { speakingSpeed: {spm: 280, speechDurationSeconds: 30}, fillerWord: {count: 1}, silenceAnalysis: {silenceStats: {totalSilenceTime: 2, silenceRatio: 0.05}}, nonverbal: {overallScore: 80, overallConfidence: 0.9} }, feedback: {summary: "저장된 총평", strengths: ["강점"], improvements: ["보완점"]} };
  value.resultAnalysis = recomputeStoredInterviewResult(value).resultAnalysis;
  return value;
}
test("record GET display summary uses the detail calculator without mutating a snapshot", () => {
  const value = record(), before = JSON.stringify(value);
  const summary = buildRecordScoreSummary(value);
  assert.equal(summary.state, "ready");
  assert.deepEqual(summary, buildDetailScoreSummary(value, summary.analysisStatus));
  assert.equal(JSON.stringify(value), before);
});
test("follow-up nonverbal snapshot uses refreshed canonical total, not the old feedback breakdown", () => {
  const value = record();
  value.feedback.scoreBreakdown = {overallScore: 20, contentScore: 20, voiceScore: 20, nonverbalScore: 20};
  value.analysis.nonverbal.overallScore = 60;
  value.resultAnalysis = recomputeStoredInterviewResult(value).resultAnalysis;
  assert.equal(buildRecordScoreSummary(value).domains[2].score, 60);
  value.resultAnalysis.overallScore = 20;
  assert.equal(buildRecordScoreSummary(value).overall, null, "mismatched snapshots must not be mixed");
});
test("in-progress and failed results never expose saved totals", () => {
  for (const status of ["PENDING", "PROCESSING", "FAILED"]) {
    const value = record(); value.analysisStatus = status;
    const summary = buildRecordScoreSummary(value);
    assert.equal(summary.state, "hidden");
    assert.equal(summary.overall, null);
  }
});
