const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
require("./helpers/ts-support")();
// No model calls or credentials are needed for the deterministic calculator.
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  if (request === "openai") return class OpenAI {};
  return originalLoad.call(this, request, ...args);
};
const { buildDetailScoreSummary } = require("../lib/detail-score-summary.ts");
const { recomputeStoredInterviewResult } = require("../lib/interview-result-recompute.ts");
Module._load = originalLoad;

function fixture(nonverbal = { overallScore: 80, overallConfidence: 0.8 }) {
  const transcript = "제가 맡은 프로젝트에서 응답 지연 문제를 분석했습니다. 먼저 캐시와 데이터베이스 접근을 비교했습니다. 이후 캐시를 구현했고 응답 시간을 30% 줄였습니다. 결과적으로 팀의 서비스 안정성을 개선했습니다.";
  return {
    fileName: "fixture.webm", normalizedTranscript: transcript,
    qaPairs: [{ questionId: "q1", questionIndex: 0, questionText: "프로젝트에서 어떤 역할을 맡았나요?", answerText: transcript }],
    analysis: { speakingSpeed: { spm: 285, speechDurationSeconds: 40 }, silenceAnalysis: { silenceStats: { totalSilenceTime: 2, silenceRatio: 0.05 }, silenceSections: [] }, fillerWord: { count: 1 }, nonverbal },
  };
}
function confirm(record) {
  return { ...record, resultAnalysis: { overallScore: recomputeStoredInterviewResult(record).scoreBreakdown.overallScore } };
}
function domain(summary, key) { return summary.domains.find((item) => item.key === key); }

test("all areas use canonical calculator, fixed weights and ignore saved breakdown/competency impostors", () => {
  const record = confirm(fixture());
  record.feedback = { scoreBreakdown: { overallScore: 1, contentScore: 1, voiceScore: 2, nonverbalScore: 3 } };
  record.resultAnalysis.competencyScores = { relevance: 1, structure: 1, specificity: 1, delivery: 1, fluency: 1, speakingPace: 1 };
  record.analysis.nonverbal.voiceScore = 2;
  const before = JSON.stringify(record);
  const summary = buildDetailScoreSummary(record, "COMPLETED");
  assert.equal(summary.state, "ready");
  assert.deepEqual(summary.domains.map((item) => item.appliedWeight), [0.5, 0.25, 0.25]);
  const [content, voice, nonverbal] = summary.domains.map((item) => item.score);
  assert.equal(summary.overall, Math.round((content * 0.5 + voice * 0.25 + nonverbal * 0.25) * 10) / 10);
  assert.notEqual(content, 1);
  assert.notEqual(voice, 2);
  assert.equal(nonverbal, 80);
  assert.equal(JSON.stringify(record), before, "read-only summary must not mutate source");
});

test("missing nonverbal renormalizes weights and does not use its voiceScore", () => {
  const record = confirm(fixture(null));
  const summary = buildDetailScoreSummary(record, "PARTIAL");
  assert.equal(summary.state, "ready");
  assert.equal(domain(summary, "content").appliedWeight, 2 / 3);
  assert.equal(domain(summary, "voice").appliedWeight, 1 / 3);
  assert.equal(domain(summary, "nonverbal").score, null);
  assert.equal(domain(summary, "nonverbal").state, "missing");
});

test("canonical zero is a valid total and component; missing is not zero", () => {
  const record = confirm({ fileName: "fixture.webm", analysis: { nonverbal: { overallScore: 0, overallConfidence: 1 } } });
  const summary = buildDetailScoreSummary(record, "PARTIAL");
  assert.equal(summary.state, "ready");
  assert.equal(summary.overall, 0);
  assert.equal(domain(summary, "nonverbal").score, 0);
  assert.equal(domain(summary, "nonverbal").appliedWeight, 1);
  assert.equal(domain(summary, "content").score, null);
  assert.equal(domain(summary, "voice").score, null);
});

test("low-confidence measured nonverbal is excluded with a distinct reason", () => {
  const summary = buildDetailScoreSummary(confirm(fixture({ overallScore: 99, overallConfidence: 0.49 })), "PARTIAL");
  assert.equal(summary.state, "ready");
  assert.equal(domain(summary, "nonverbal").state, "lowConfidence");
  assert.equal(domain(summary, "nonverbal").score, null);
  assert.equal(domain(summary, "nonverbal").appliedWeight, 0);
  assert.equal(domain(summary, "content").appliedWeight, 2 / 3);
  const onlyUnreliable = buildDetailScoreSummary({ analysis: { nonverbal: { overallScore: 99, overallConfidence: 0.1 } } }, "PARTIAL");
  assert.equal(onlyUnreliable.overall, null);
  assert.equal(domain(onlyUnreliable, "nonverbal").state, "lowConfidence");
});

test("all missing remains uncomputable; pending, processing and failure never reveal scores", () => {
  const empty = buildDetailScoreSummary({}, "PARTIAL");
  assert.equal(empty.overall, null);
  assert.equal(empty.state, "unavailable");
  assert.ok(empty.domains.every((item) => item.score === null));
  for (const status of ["PENDING", "PROCESSING", "FAILED"]) {
    const summary = buildDetailScoreSummary(confirm(fixture()), status);
    assert.equal(summary.state, "hidden");
    assert.equal(summary.overall, null);
    assert.ok(summary.domains.every((item) => item.score === null && item.appliedWeight === null));
  }
});

test("later nonverbal update uses current snapshot despite old feedback breakdown", () => {
  const original = confirm(fixture(null));
  original.feedback = { scoreBreakdown: recomputeStoredInterviewResult(original).scoreBreakdown };
  const next = confirm({ ...original, analysis: { ...original.analysis, nonverbal: { overallScore: 25, overallConfidence: 0.9 } } });
  assert.notEqual(next.resultAnalysis.overallScore, next.feedback.scoreBreakdown.overallScore);
  const summary = buildDetailScoreSummary(next, "COMPLETED");
  assert.equal(summary.state, "ready");
  assert.equal(summary.overall, next.resultAnalysis.overallScore);
  assert.equal(domain(summary, "nonverbal").score, 25);
  assert.equal(domain(summary, "nonverbal").appliedWeight, 0.25);
});

test("no derived substitute for missing, mismatched or ambiguous legacy total", () => {
  const record = fixture();
  for (const overallScore of [null, undefined, 0.8, 1, 12]) {
    const summary = buildDetailScoreSummary({ ...record, resultAnalysis: { overallScore } }, "PARTIAL");
    assert.equal(summary.overall, null);
    assert.ok(summary.domains.every((item) => item.state === "unverified" && item.score === null));
  }
  assert.equal(buildDetailScoreSummary({ ...record, feedback: { scoreBreakdown: { overallScore: 0 } } }, "PARTIAL").overall, null);
});
