const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { mergeJobSourcePrefixes } = require("../lib/jobs/aggregation/mergeJobPages.ts")
const { resolveJobSourceFilter } = require("../lib/jobs/aggregation/sourceFilter.ts")

function job(provider, id, sortDate) {
  return {
    id,
    provider,
    status: "진행중",
    organization: `${provider}-${id}`,
    title: id,
    category: "개발",
    employmentType: "정규직",
    recruitmentType: "신입",
    headcount: 1,
    location: "서울",
    startDate: sortDate,
    sortDate,
    endDate: "2026-12-31",
  }
}

test("combined jobs are sorted by newest registration/update before one global page slice", () => {
  const publicResponse = {
    jobs: [job("public", "p1", "2026-09-04"), job("public", "p2", "2026-09-01")],
    provider: "public",
    source: "public",
    totalCount: 2,
  }
  const companyResponse = {
    jobs: [job("company", "c1", "2026-09-03"), job("company", "c2", "2026-09-02")],
    provider: "company",
    source: "company",
    totalCount: 2,
  }

  const first = mergeJobSourcePrefixes([publicResponse, companyResponse], 1, 2)
  const second = mergeJobSourcePrefixes([publicResponse, companyResponse], 2, 2)

  assert.deepEqual(first.jobs.map((item) => item.id), ["p1", "c1"])
  assert.deepEqual(second.jobs.map((item) => item.id), ["c2", "p2"])
  assert.equal(
    first.jobs.some((item) => second.jobs.some((other) => other.id === item.id)),
    false
  )
  assert.equal(first.totalCount, 4)
})

test("combined jobs remove duplicate provider/id pairs", () => {
  const duplicate = job("public", "p1", "2026-09-01")
  const result = mergeJobSourcePrefixes(
    [
      { jobs: [duplicate], provider: "public", totalCount: 1 },
      { jobs: [duplicate], provider: "public", totalCount: 1 },
    ],
    1,
    10
  )

  assert.equal(result.jobs.length, 1)
  assert.equal(result.totalCount, 1)
})

test("a successful source remains visible when the other source fails", () => {
  const result = mergeJobSourcePrefixes(
    [
      {
        jobs: [job("company", "c1", "2026-09-03")],
        provider: "company",
        source: "company",
        totalCount: 1,
      },
    ],
    1,
    20
  )

  assert.deepEqual(result.jobs.map((item) => item.id), ["c1"])
  assert.equal(result.totalCount, 1)
})

test("the unified feed is empty only when every source has no jobs", () => {
  const result = mergeJobSourcePrefixes(
    [
      { jobs: [], provider: "public", source: "public", totalCount: 0 },
      { jobs: [], provider: "company", source: "company", totalCount: 0 },
    ],
    1,
    20
  )

  assert.deepEqual(result.jobs, [])
  assert.equal(result.totalCount, 0)
})

test("jobs API source defaults to all while legacy values remain compatible", () => {
  assert.equal(resolveJobSourceFilter(undefined), "all")
  assert.equal(resolveJobSourceFilter("all"), "all")
  assert.equal(resolveJobSourceFilter("public"), "public")
  assert.equal(resolveJobSourceFilter("company"), "company")
  assert.equal(resolveJobSourceFilter("unexpected"), "all")
})
