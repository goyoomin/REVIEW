const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { savedPracticeConcerns, concernResultLink, analyzedPracticeRecords } = require("../lib/concern-practice.ts");
const id = "0123456789abcdef01234567";
const record = (overrides = {}) => ({ _id: id, analysisStatus: "COMPLETED", createdAt: "2026-10-01", ...overrides });

test("known concerns preserve labels/order, deduplicate, and safely accept none/unknown legacy codes", () => {
  assert.deepEqual(savedPracticeConcerns([]), []);
  assert.deepEqual(savedPracticeConcerns(["unknown"]), []);
  assert.deepEqual(savedPracticeConcerns(["speed", "structure", "speed"]).map(item => item.code), ["speed", "structure"]);
  assert.equal(savedPracticeConcerns(["confidence"])[0].label, "자신감이 부족해요");
});

test("each concern links only to an existing tab/section with its saved evidence", () => {
  const metric = record({ resultAnalysis: { competencyScores: { structure: 0, specificity: 80 } } });
  assert.equal(concernResultLink([metric], "structure"), `/interview-results/${id}?tab=summary#overview-competencies`);
  assert.equal(concernResultLink([metric], "content"), `/interview-results/${id}?tab=summary#overview-competencies`);
  const speech = record({ analysis: { speakingSpeed: { spm: 150 }, fillerWord: { status: "text_only", items: [] } } });
  for (const concern of ["speed", "filler", "confidence"]) assert.equal(concernResultLink([speech], concern), `/interview-results/${id}?tab=speech`);
  assert.equal(concernResultLink([record({ analysis: { nonverbal: { sampledFrames: 2 } } })], "confidence"), `/interview-results/${id}?tab=summary#overview-nonverbal`);
  assert.equal(concernResultLink([record({ resultAnalysis: { questionResults: [{ improvements: ["사례 추가"] }] } })], "content"), `/interview-results/${id}?tab=questions`);
  assert.equal(concernResultLink([record({ feedback: { questionFeedbacks: [{ feedback: "근거 추가" }] } })], "content"), `/interview-results/${id}?tab=questions`);
});

test("missing/default/derived-only data never creates metric links or a confidence score", () => {
  const empty = record({ analysis: { speakingSpeed: { spm: 0 }, fillerWord: { status: "not_available" }, nonverbal: { overallScore: 0 } }, dashboardAnalysis: { competencyScores: { structure: 60 } } });
  for (const concern of ["structure", "content", "speed", "filler", "confidence"]) assert.equal(concernResultLink([empty], concern), null);
  assert.equal(analyzedPracticeRecords([empty]).length, 0);
  assert.equal(analyzedPracticeRecords([record({ feedback: { summary: "저장된 피드백" } })]).length, 1);
});

test("select latest relevant completed/partial or evidenced legacy record, skipping malformed/pending/failed", () => {
  const older = record({ createdAt: "2026-01-01", feedback: { metricScores: { structure: 70 } }, profileSnapshot: { concerns: ["speed"] } });
  const newer = record({ _id: "1123456789abcdef01234567", createdAt: "2026-10-02", analysisStatus: "PARTIAL", analysis: { speakingSpeed: { spm: 140 } } });
  const records = [older, newer, ...["FAILED", "PROCESSING", "PENDING"].map(analysisStatus => record({ analysisStatus, createdAt: "2026-12-01", feedback: { metricScores: { structure: 80 } } }))];
  const before = JSON.stringify(records);
  assert.equal(concernResultLink(records, "structure"), `/interview-results/${id}?tab=summary#overview-competencies`);
  assert.equal(concernResultLink(records, "speed"), "/interview-results/1123456789abcdef01234567?tab=speech");
  assert.ok(concernResultLink([{ ...older, analysisStatus: "" }], "structure"));
  assert.equal(concernResultLink([{ ...older, _id: "../../other" }, null], "structure"), null);
  assert.equal(JSON.stringify(records), before, "records, scores and historical snapshots stay untouched");
});
