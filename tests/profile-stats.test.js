const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
require("./helpers/ts-support")();
let docs = [];
let owner = { userId: "fixture" };
let fail = false;
const originalLoad = Module._load;
Module._load = function(request, ...args) {
  if (request === "openai") return class OpenAI {};
  if (request === "@/lib/mongodb") return async () => { if (fail) throw new Error("FixtureDbFailure"); };
  if (request === "@/lib/record-ownership") return { getCurrentRecordOwner: async () => owner, getRecordOwnerFilter: () => ({ userId: "fixture" }) };
  if (request === "@/models/Transcript") return { find: () => {
    const query = { select: () => query, sort: () => query, limit: () => query, lean: async () => docs };
    return query;
  } };
  return originalLoad.call(this, request, ...args);
};
const { GET } = require("../app/api/profile/stats/route.ts");
const { GET: recordsGET } = require("../app/api/records/route.ts");
const { dashboardStats } = require("../app/main/_lib/dashboard.ts");
Module._load = originalLoad;
test.beforeEach(() => { owner = { userId: "fixture" }; docs = []; fail = false; });

test("profile keeps the all-record average while dashboard keeps the recent-five average", async () => {
  docs = [10, 20, 30, 40, 50, 90].map(overallScore => ({ analysisStatus: "COMPLETED", resultAnalysis: { overallScore } }));
  const before = JSON.stringify(docs);
  const data = await (await GET()).json();
  assert.equal(data.totalCount, 6);
  assert.equal(data.avgScore, 40);
  assert.equal(dashboardStats(docs).avgScore, 30);
  assert.equal(JSON.stringify(docs), before);
});

test("profile counts all records but excludes missing and processing scores, preserving actual zero", async () => {
  docs = [
    { analysisStatus: "COMPLETED", resultAnalysis: { overallScore: 0 } },
    { analysisStatus: "PARTIAL", resultAnalysis: { overallScore: 80 } },
    { analysisStatus: "PROCESSING", resultAnalysis: { overallScore: 90 } },
    { analysisStatus: "COMPLETED", resultAnalysis: { overallScore: null } },
  ];
  const data = await (await GET()).json();
  assert.equal(data.totalCount, 4);
  assert.equal(data.avgScore, 40);
  docs = [];
  assert.deepEqual(await (await GET()).json(), { ok: true, totalCount: 0, avgScore: null, measuredCount: 0 });
});

test("both APIs read the same saved scores without deriving totals or including unfinished records", async () => {
  docs = [
    { analysisStatus: "COMPLETED", resultAnalysis: { overallScore: 0 } },
    { analysisStatus: "PARTIAL", resultAnalysis: { overallScore: 65.5 } },
    { analysisStatus: "PENDING", resultAnalysis: { overallScore: 90 } },
    { analysisStatus: "PROCESSING", resultAnalysis: { overallScore: 90 } },
    { analysisStatus: "FAILED", resultAnalysis: { overallScore: 90 } },
  ];
  const before = JSON.stringify(docs);
  const records = await (await recordsGET(new Request("http://localhost/api/records?scope=dashboard"))).json();
  const stats = await (await GET()).json();
  assert.deepEqual(records.map(record => record.dashboardAnalysis.overallScore), [0, 65.5]);
  assert.equal(stats.avgScore, 33);
  assert.equal(stats.measuredCount, 2);
  assert.equal(dashboardStats(records).avgScore, stats.avgScore);
  assert.equal(JSON.stringify(docs), before);

  docs = [{ analysisStatus: "COMPLETED", transcriptText: "저는 프로젝트에서 캐시를 도입하여 응답 속도를 30% 개선했습니다.", analysis: { speakingSpeed: { spm: 300 } } }];
  const missing = await (await recordsGET(new Request("http://localhost/api/records?scope=dashboard"))).json();
  assert.deepEqual(missing, []);
  assert.equal(dashboardStats(missing).avgScore, null);
  assert.equal((await (await GET()).json()).avgScore, null);
});

test("statistics failures and unauthenticated requests never return synthetic zero scores", async () => {
  fail = true;
  const failure = await GET();
  assert.equal(failure.status, 500);
  assert.equal("avgScore" in await failure.json(), false);
  owner = null;
  assert.equal((await GET()).status, 401);
});
