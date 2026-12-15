const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
require("./helpers/ts-support")();
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === "openai") return class OpenAI {};
  return originalLoad.call(this, request, ...args);
};
const feedbackModule = require("../lib/feedback.ts");
const { recomputeStoredInterviewResult } = require("../lib/interview-result-recompute.ts");
let record;
let generated = 0;
let beforeSourceWrite;
function matches(query, value) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === "$or") return expected.some(item => matches(item, value));
    if (key === "$and") return expected.every(item => matches(item, value));
    const actual = value[key];
    if (expected instanceof Date) return actual instanceof Date && actual.getTime() === expected.getTime();
    if (expected && typeof expected === "object") return Object.entries(expected).every(([op, operand]) => {
      if (op === "$in") return operand.includes(actual);
      if (op === "$nin") return !operand.includes(actual);
      if (op === "$ne") return actual !== operand;
      if (op === "$lt") return actual != null && actual < operand;
      if (op === "$exists") return (actual !== undefined) === operand;
      throw new Error(`unsupported test operator ${op}`);
    });
    return expected == null ? actual == null : actual === expected;
  });
}
const model = {
  findOne(query) {
    const read = () => matches(query, record) ? structuredClone(record) : null;
    return Object.assign(Promise.resolve(read()), { lean: async () => read() });
  },
  async findOneAndUpdate(query, update) {
    if (update.$set?.feedback && beforeSourceWrite) await beforeSourceWrite();
    if (!matches(query, record)) return null;
    for (const [key, value] of Object.entries(update.$set || {})) {
      const parts = key.split(".");
      let target = record;
      for (const part of parts.slice(0, -1)) target = target[part] ??= {};
      target[parts.at(-1)] = structuredClone(value);
    }
    for (const [key, value] of Object.entries(update.$inc || {})) record[key] = (record[key] || 0) + value;
    return structuredClone(record);
  },
};
Module._load = function(request, ...args) {
  if (request === "next/server") return { NextResponse: { json: (data, options) => Response.json(data, options) } };
  if (request === "@/lib/api/rate-limit") return { checkApiRateLimit: async () => ({ ok: true }) };
  if (request === "@/lib/api/record-access") return { requireRecordOwner: async () => ({ ok: true, owner: { userId: "owner", recordUserIds: ["owner"] } }), isValidObjectId: () => true };
  if (request === "@/lib/record-ownership") return { getRecordOwnerFilter: () => ({ userId: "owner" }) };
  if (request === "@/lib/mongodb") return async () => {};
  if (request === "@/models/Transcript") return model;
  if (request === "@/lib/models/NonverbalAnalysis") return { findOne: () => ({ sort: () => ({ lean: async () => null }) }) };
  if (request === "@/lib/feedback") return { ...feedbackModule, generateFeedbackWithGPT: async input => { generated++; return feedbackModule.buildFallbackFeedback(input); } };
  return originalLoad.call(this, request, ...args);
};
const { POST } = require("../app/api/feedback/route.ts");
Module._load = originalLoad;
function reset() {
  beforeSourceWrite = null;
  generated = 0;
  record = { _id: "fixture", userId: "owner", fileName: "interview.wav", question: "프로젝트 경험을 설명하세요", normalizedTranscript: "저는 프로젝트에서 API를 구현했습니다. 응답 지연 문제를 분석한 뒤 캐시를 적용해 처리 시간을 30% 줄였습니다.", analysis: { speakingSpeed: { spm: 280, speechDurationSeconds: 30 } }, analysisRevision: 1, feedback: null, resultAnalysis: { summary: "점수로만 만든 한 문장", strengths: [], improvements: [], nextActions: [] }, analysisStatus: "COMPLETED" };
}
const request = () => new Request("http://localhost/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recordId: "fixture" }) });

test("score-only completed uploads generate and persist narratives, then reuse them without changing scores", async () => {
  reset();
  const beforeScore = recomputeStoredInterviewResult(record).scoreBreakdown;
  const response = await POST(request());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(generated, 1);
  assert.deepEqual(body.data.feedback.strengths, []); // A rules fallback cannot invent positive observations.
  assert.equal(body.data.feedbackProvenance.mode, "RULES");
  assert.equal(record.analysisProvenance.feedback.narrative.fields.summary.source, "RULES");
  assert(body.data.resultAnalysis.improvements.length > 0);
  assert(body.data.resultAnalysis.nextActions.length > 0);
  assert.notEqual(body.data.resultAnalysis.summary, "점수로만 만든 한 문장");
  assert.equal(body.data.resultAnalysis.summary, body.data.feedback.summary);
  assert.deepEqual(recomputeStoredInterviewResult(record).scoreBreakdown, beforeScore);
  const reused = await (await POST(request())).json();
  assert.equal(reused.data.reused, true);
  assert.equal(reused.data.feedbackProvenance.delivery, "REUSED");
  assert.equal(reused.data.feedbackProvenance.mode, "RULES");
  assert.equal(generated, 1);
});

test("a score-domain completion cannot bypass an active narrative generation lease", async () => {
  reset();
  record.feedbackStartedAt = new Date();
  const response = await POST(request());
  assert.equal(response.status, 202);
  assert.equal((await response.json()).data.processing, true);
  assert.equal(generated, 0);
});

test("feedback source and derived writes preserve STT/nonverbal provenance, hash and profile", async () => {
  reset();
  record.inputFingerprint = { status: "VERIFIED", sha256: "a".repeat(64) };
  record.profileSnapshot = { job: "backend", concerns: [] };
  record.analysisProvenance = { stt: { status: "COMPLETED", requestedModel: "fixture-stt" }, voice: { status: "COMPLETED" }, nonverbal: { status: "SKIPPED" } };
  const before = structuredClone(record);
  assert.equal((await POST(request())).status, 200);
  for (const stage of ["stt", "voice", "nonverbal"]) assert.deepEqual(record.analysisProvenance[stage], before.analysisProvenance[stage]);
  assert.deepEqual(record.inputFingerprint, before.inputFingerprint);
  assert.deepEqual(record.profileSnapshot, before.profileSnapshot);
  assert.equal(record.analysisProvenance.feedback.narrative.mode, "RULES");
  assert(record.analysisProvenance.content.rulesVersion);
  assert(record.analysisProvenance.aggregation.policyVersion);
});

test("a stale generation lease on a score-complete record can recover", async () => {
  reset();
  record.feedbackStartedAt = new Date(Date.now() - 16 * 60 * 1000);
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.equal(generated, 1);
});

test("legacy completed feedback with failed video analysis is reused as partial without writes or AI", async () => {
  reset();
  record.fileName = "renamed interview";
  record.blobPathname = "original-media/fixture.mp4";
  record.blobContentType = "video/mp4";
  record.nonverbalStatus = "FAILED";
  record.feedback = { summary: "저장된 피드백", strengths: ["구체적인 경험을 설명했습니다."], improvements: ["결론을 먼저 전달해 보세요."], nextPracticeTips: ["결론과 근거를 연결하는 연습을 해보세요."] };
  record.resultAnalysis.overallScore = recomputeStoredInterviewResult(record).scoreBreakdown.overallScore;
  const before = JSON.stringify(record);
  const response = await POST(request());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.data.reused, true);
  assert.equal(body.data.analysisStatus, "PARTIAL");
  assert.equal(body.data.feedbackProvenance.mode, "UNKNOWN");
  assert.equal(body.data.feedbackProvenance.delivery, "REUSED");
  assert.equal(body.data.resultAnalysis.overallScore, record.resultAnalysis.overallScore);
  assert.equal(generated, 0);
  assert.equal(JSON.stringify(record), before);
});

test("an older feedback lease cannot overwrite a newer generation's metadata or clear its lease", async () => {
  reset();
  const newerLease = new Date(Date.now() + 60_000);
  const newerTrace = { status: "PROCESSING", requestedModel: "newer-request-model" };
  beforeSourceWrite = async () => {
    record.feedbackStartedAt = newerLease;
    record.analysisProvenance = { feedback: newerTrace };
    record.analysisRevision++;
  };
  const response = await POST(request());
  assert.equal(response.status, 409);
  assert.deepEqual(record.analysisProvenance.feedback, newerTrace);
  assert.equal(record.feedbackStartedAt.getTime(), newerLease.getTime());
  assert.equal(record.feedback, null);
});

test("editing an answer during generation rejects the old feedback and keeps the edited record pending", async () => {
  reset();
  beforeSourceWrite = async () => {
    beforeSourceWrite = null;
    record.normalizedTranscript = "수정된 새 답변";
    record.feedbackStartedAt = null;
    record.analysisRevision++;
    record.analysisStatus = "PENDING";
    record.resultAnalysis = null;
  };
  assert.equal((await POST(request())).status, 409);
  assert.equal(record.normalizedTranscript, "수정된 새 답변");
  assert.equal(record.feedback, null);
  assert.equal(record.resultAnalysis, null);
  assert.equal(record.analysisStatus, "PENDING");
});
