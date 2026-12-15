const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { dashboardRecordTitle, recordInterviewType } = require("../app/main/_lib/record-presentation.ts");
const { dashboardStats, nextPracticeFocus } = require("../app/main/_lib/dashboard.ts");

test("dashboard titles preserve custom names and derive only known role, mode and date", () => {
  const generated = { fileName: "live-interview-1792227934235.webm", createdAt: "2026-10-17T16:00:00Z" };
  const before = JSON.stringify(generated);
  assert.equal(dashboardRecordTitle(generated), "실시간 면접 · 10. 18.");
  assert.equal(dashboardRecordTitle({ ...generated, profileSnapshot: { job: "backend" } }), "백엔드 실시간 면접");
  assert.equal(dashboardRecordTitle({ ...generated, fileName: "최종 면접 연습" }), "최종 면접 연습");
  assert.equal(dashboardRecordTitle({ fileName: "recording.mp4", profileSnapshot: { job: "frontend" }, interviewMode: "UPLOAD" }), "프론트엔드 업로드 답변 분석");
  assert.equal(dashboardRecordTitle({}), "면접 기록");
  assert.equal(recordInterviewType({ fileName: "unknown.webm" }), "", "extension alone cannot establish a live/upload interview mode");
  assert.equal(JSON.stringify(generated), before, "presentation must not rename the file or mutate identifiers");
});

test("statistics keep the recent-five average, two measured groups and duration sum", () => {
  const records = [null, 0, 30, 60, 90, 100, 20].map((score, index) => ({
    _id: String(index),
    dashboardAnalysis: { overallScore: score },
    analysis: { speakingSpeed: { speechDurationSeconds: 30 }, nonverbal: { durationSeconds: index === 0 ? 90 : 10 } },
  }));
  const before = JSON.stringify(records);
  const stats = dashboardStats(records);
  assert.equal(stats.recentCount, 5);
  assert.equal(stats.measuredCount, 4);
  assert.equal(stats.avgScore, 45);
  assert.equal(stats.scoreDelta, -40);
  assert.equal(stats.totalPractice, "5분");
  assert.equal(dashboardStats(records.slice(0, 1)).scoreDelta, null);
  assert.equal(JSON.stringify(records), before);
});

test("improvement states distinguish missing feedback, pending, failure and real saved feedback", () => {
  assert.match(dashboardStats([]).needImprove.detail, /면접 분석 후/);
  assert.match(dashboardStats([{ analysisStatus: "PROCESSING" }]).needImprove.label, /분석 중/);
  assert.match(dashboardStats([{ _id: "failed", analysisStatus: "FAILED", dashboardAnalysis: { overallScore: 50 } }]).needImprove.label, /확인 필요/);
  assert.match(dashboardStats([{ analysisStatus: "COMPLETED" }]).needImprove.detail, /등록된 보완 항목이 없습니다/);
  const topic = "필러 사용을 줄여 보세요";
  const actual = dashboardStats([{ _id: "saved", resultAnalysis: { improvements: [topic] } }]).needImprove;
  assert.equal(actual.detail, topic, "existing feedback must not be represented as no feedback when an old relevance filter skips it");
  assert.equal(actual.recordId, "saved");
});

test("practice focus ignores missing/invalid scores, preserves zero, and resolves ties in displayed competency order", () => {
  assert.equal(nextPracticeFocus(null), null);
  assert.equal(nextPracticeFocus({}), null);
  const record = { resultAnalysis: { competencyScores: { relevance: 70, structure: null, specificity: 0, delivery: 0, fluency: NaN, speakingPace: 101 } } };
  assert.deepEqual(nextPracticeFocus(record), { label: "구체성", score: 0 });
  assert.equal(nextPracticeFocus({ ...record, analysisStatus: "FAILED" }), null);
  assert.equal(nextPracticeFocus({ ...record, analysisStatus: "PROCESSING" }), null);
  assert.deepEqual(nextPracticeFocus({ resultAnalysis: { competencyScores: { relevance: 37.4, structure: 37.1 } } }), { label: "답변 구조", score: 37 }, "compare original precision before applying the existing display rounding");
  assert.deepEqual(nextPracticeFocus({ dashboardAnalysis: { competencyScores: { relevance: 25 } }, resultAnalysis: { competencyScores: { relevance: 90, specificity: 50 } } }), { label: "질문 적합도", score: 25 });
  assert.deepEqual(nextPracticeFocus({ resultAnalysis: { competencyScores: { structure: 25 }, improvements: ["손동작을 조절하세요", "답변 구조를 결론부터 정리하세요"] } }), { label: "답변 구조", score: 25, feedback: "답변 구조를 결론부터 정리하세요" });
});
