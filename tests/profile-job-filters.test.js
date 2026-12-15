const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { profileJobFilters, PROFILE_JOB_SEARCH_TERMS } = require("../lib/jobs/profile-filters.ts");
process.env.MONGODB_URI ||= "mongodb://127.0.0.1:1/PROFILE_FILTER_TEST";
const { buildCompanyJobQuery } = require("../lib/jobs/persistence/queryCompanyJobs.ts");
const { normalizePublicJobDetailPayload } = require("../app/jobs/_lib/public-job-provider.ts");

test("supported jobs map to source text rather than passing profile enum codes", () => {
  for (const [job, category] of Object.entries(PROFILE_JOB_SEARCH_TERMS)) {
    const profile = { job, level: "new", jobDetail: "legacy-detail", concerns: ["speed"] };
    const before = JSON.stringify(profile);
    const result = profileJobFilters(profile);
    assert.deepEqual(result.filters, { category, experienceLevel: "신입" });
    assert.equal(result.needsSetup, false);
    assert.ok(result.notes.some(note => note.includes("세부 직무")));
    assert.equal(JSON.stringify(profile), before);
  }
});

test("year bands and combined/unsupported categories never get silently broadened", () => {
  for (const job of ["planning", "data", "legacy-job", "constructor", "__proto__"]) {
    for (const level of ["junior", "mid", "senior", "legacy-level"]) {
      const result = profileJobFilters({ job, level });
      assert.deepEqual(result.filters, {});
      assert.ok(result.notes.some(note => note.includes("대응하는 채용공고 필터가 없습니다")));
      assert.ok(result.notes.some(note => note.includes("경력 범위")));
    }
  }
});

test("missing job, experience only, missing experience and empty profiles remain usable", () => {
  const empty = profileJobFilters({});
  assert.deepEqual(empty.filters, {});
  assert.equal(empty.needsSetup, true);
  assert.deepEqual(profileJobFilters({ level: "new" }).filters, { experienceLevel: "신입" });
  assert.deepEqual(profileJobFilters({ job: "backend" }).filters, { category: "백엔드" });
  assert.deepEqual(profileJobFilters({ job: "data", level: "new" }).filters, { experienceLevel: "신입" });
});

test("mapped terms work with the existing company query and public text filters", () => {
  for (const [job, category] of Object.entries(PROFILE_JOB_SEARCH_TERMS)) {
    const { filters } = profileJobFilters({ job, level: "new" });
    const query = buildCompanyJobQuery({ page: 1, pageSize: 20, filters });
    assert.deepEqual(query.jobCategory, { $regex: category, $options: "i" });
    assert.deepEqual(query.experienceLevel, { $regex: "신입", $options: "i" });
    const payload = [{ seq: "fixture", pname: "Fixture", title: "테스트 공고", ncsNa: category, recruitmentType: "신입", experienceLevel: "신입" }];
    assert.equal(normalizePublicJobDetailPayload(payload, filters).length, 1);
    assert.equal(normalizePublicJobDetailPayload([{ ...payload[0], ncsNa: "다른 분야" }], filters).length, 0);
  }
});

test("source-provided English or missing categories are not silently interpreted as Korean matches", () => {
  const { filters } = profileJobFilters({ job: "backend", level: "new" });
  const source = category => [{ seq: "fixture", pname: "Fixture", title: "Backend Engineer", ncsNa: category, recruitmentType: "신입", experienceLevel: "신입" }];
  assert.equal(normalizePublicJobDetailPayload(source("백엔드 개발"), filters).length, 1);
  assert.equal(normalizePublicJobDetailPayload(source("Backend Engineering"), filters).length, 0);
  assert.equal(normalizePublicJobDetailPayload(source(""), filters).length, 0);
  assert.equal(normalizePublicJobDetailPayload(source("Backend Engineering"), {}).length, 1, "manual all-job browsing remains possible");
});
