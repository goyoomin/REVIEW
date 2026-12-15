const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { mergeAllSourceJobs, paginateMergedJobs } = require("@/lib/jobs/merge-all")

const job = (id, endDate, applicationUrl = "") => ({
  id,
  provider: "public",
  status: "ACTIVE",
  organization: "Company",
  title: "Engineer",
  category: "",
  employmentType: "",
  recruitmentType: "",
  headcount: 0,
  location: "",
  startDate: "",
  endDate,
  applicationUrl,
})

test("all-source jobs deduplicate, sort by deadline, and paginate without overlap", () => {
  const merged = mergeAllSourceJobs([
    [job("a", "2027-03-01", "https://apply/a"), job("b", "", "https://apply/b")],
    [job("duplicate", "2027-03-01", "https://apply/a"), job("c", "2027-02-01", "https://apply/c")],
  ])
  assert.deepEqual(merged.map((item) => item.id), ["a", "c", "b"])
  assert.deepEqual(paginateMergedJobs(merged, 1, 2).jobs.map((item) => item.id), ["a", "c"])
  assert.deepEqual(paginateMergedJobs(merged, 2, 2).jobs.map((item) => item.id), ["b"])
  assert.deepEqual(paginateMergedJobs(merged, 99, 2), { jobs: [merged[2]], totalCount: 3, totalPages: 2, page: 2 })
})

test("different application links remain distinct and empty sources are safe", () => {
  const merged = mergeAllSourceJobs([[], [job("a", "", "https://apply/a"), job("b", "", "https://apply/b")]])
  assert.equal(merged.length, 2)
  assert.deepEqual(paginateMergedJobs([], 1, 10), { jobs: [], totalCount: 0, totalPages: 0, page: 1 })
})
