const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { progressRecords, resolveProgressScore, progressTitle, recordHref } = require("../app/main/_lib/progress.ts");
const { dashboardStats } = require("../app/main/_lib/dashboard.ts");

test("home uses provided scores, preserves zero and missing, never averages competencies", () => {
  const record = {
    dashboardAnalysis: { overallScore: 0 },
    resultAnalysis: { overallScore: 80, competencyScores: { relevance: 90 } },
    feedback: { scoreBreakdown: { overallScore: 75, contentScore: 0, voiceScore: 45, nonverbalScore: null } },
    analysis: { nonverbal: { overallScore: 95 } },
  };
  assert.equal(resolveProgressScore(record, "overall"), 0);
  assert.equal(resolveProgressScore(record, "content"), 0);
  assert.equal(resolveProgressScore(record, "voice"), 45);
  assert.equal(resolveProgressScore(record, "nonverbal"), null);
  assert.equal(resolveProgressScore({ ...record, dashboardAnalysis: { overallScore: null } }, "overall"), null);
  assert.equal(resolveProgressScore({ analysis: record.analysis, resultAnalysis: { competencyScores: { relevance: 90, specificity: 85, structure: 80 } } }, "overall"), null);
  assert.equal(resolveProgressScore({ feedback: { scoreBreakdown: { contentScore: 101 } } }, "content"), null);
});

test("range includes missing records, sorts ascending and keeps same interviews across metrics", () => {
  const records = Array.from({ length: 9 }, (_, i) => ({ _id: String(i), createdAt: `2026-10-${String(i + 1).padStart(2, "0")}T00:00:00Z`, dashboardAnalysis: { overallScore: i % 2 ? i : null } })).reverse();
  const recent = progressRecords(records, "recent");
  assert.deepEqual(recent.map((r) => r._id), ["3", "4", "5", "6", "7", "8"]);
  assert.equal(progressRecords(records, "all").length, 9);
  for (const metric of ["overall", "content", "voice", "nonverbal"]) {
    recent.map((r) => resolveProgressScore(r, metric));
    assert.deepEqual(recent.map((r) => r._id), ["3", "4", "5", "6", "7", "8"]);
  }
  assert.equal(records[0]._id, "8");
});

test("zero, one, declining and missing endpoints use neutral title; rising uses measured evidence", () => {
  const record = (value) => ({ dashboardAnalysis: { overallScore: value } });
  const neutral = "면접 연습의 흐름을 확인해 보세요";
  assert.deepEqual(progressRecords([], "recent"), []);
  assert.equal(progressTitle([], "overall"), neutral);
  assert.equal(progressTitle([record(70)], "overall"), neutral);
  assert.equal(progressTitle([record(80), record(70)], "overall"), neutral);
  assert.equal(progressTitle([record(80), record(null)], "overall"), neutral);
  assert.equal(progressTitle([record(0), record(70)], "overall"), "조금씩, 더 나아지고 있어요");
  assert.equal(recordHref({ _id: "abc123" }), "/interview-results/abc123");
});

test("summary averages actual overall values including zero, only shows complete comparison groups", () => {
  assert.equal(dashboardStats([]).avgScore, null);
  assert.equal(dashboardStats([{ dashboardAnalysis: { overallScore: 0 } }]).avgScore, 0);
  const values = [20, 30, 40, 80, 90, 100].map((overallScore) => ({ dashboardAnalysis: { overallScore } }));
  assert.equal(dashboardStats(values).avgScore, 52);
  assert.equal(dashboardStats(values).scoreDelta, -60);
  assert.equal(dashboardStats(values.slice(0, 5)).scoreDelta, null);
  assert.equal(dashboardStats([{ feedback: { metricScores: { relevance: 80, specificity: 90 } } }]).avgScore, null);
});
