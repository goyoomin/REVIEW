const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

process.env.MONGODB_URI ||= "mongodb://127.0.0.1:27017/REVIEW_TEST"
installTsSupport()

const {
  normalizePublicJobDetailPayload,
} = require("../app/jobs/_lib/public-job-provider.ts")
const {
  buildCompanyJobQuery,
} = require("../lib/jobs/persistence/queryCompanyJobs.ts")
const {
  formatNormalizedJobPosting,
} = require("../lib/jobs/interview/normalizedPosting.ts")

test("unified keyword search matches a normalized public posting", () => {
  const payload = [
    {
      seq: "alio-1",
      pname: "한국전력공사",
      title: "ICT 신입직원 채용",
      ncsNa: "IT",
      locationNa: "전국",
      termStart: "2026-08-20",
      termEnd: "2026-09-20",
    },
  ]

  assert.equal(
    normalizePublicJobDetailPayload(payload, { keyword: "한국전력" }).length,
    1
  )
  assert.equal(
    normalizePublicJobDetailPayload(payload, { keyword: "네이버" }).length,
    0
  )
})

test("unified keyword search builds a cross-field company query", () => {
  const query = buildCompanyJobQuery({
    page: 1,
    pageSize: 20,
    filters: { keyword: "네이버", status: "진행중" },
  })

  assert.equal(query.status, "ACTIVE")
  assert.deepEqual(query.provider, { $ne: "PUBLIC_DATA_API" })
  assert.equal(Array.isArray(query.$or), true)
  assert.equal(query.$or.length >= 7, true)
  assert.equal(
    query.$or.some((condition) => condition.companyName?.$regex === "네이버"),
    true
  )
  assert.equal(
    query.$or.some((condition) => condition.title?.$regex === "네이버"),
    true
  )
})

function normalizedJob(provider, organization, title) {
  return {
    id: `${provider}-1`,
    provider,
    source: provider,
    status: "진행중",
    organization,
    title,
    category: "백엔드",
    employmentType: "정규직",
    recruitmentType: "신입",
    headcount: 1,
    location: "서울",
    startDate: "2026-08-20",
    endDate: "2026-09-20",
    requirements: ["TypeScript"],
  }
}

test("interview prep formats public and company postings through one normalized shape", () => {
  const publicText = formatNormalizedJobPosting(
    normalizedJob("public", "한국전력공사", "ICT 신입직원")
  )
  const companyText = formatNormalizedJobPosting(
    normalizedJob("company", "네이버", "Backend Developer")
  )

  for (const text of [publicText, companyText]) {
    assert.match(text, /^회사\/기관:/)
    assert.match(text, /공고명:/)
    assert.match(text, /직무\/분야:/)
    assert.match(text, /자격 요건/)
  }
})

test("ALIO detail reads a single posting inside result and ignores empty envelopes", () => {
  const [job] = normalizePublicJobDetailPayload({
    resultCode: 200,
    result: {
      recrutPblntSn: 123,
      instNm: "한국전력공사",
      recrutPbancTtl: "ICT 신입직원 채용",
      aplyQlfcCn: "정보처리기사 자격",
      prefCondCn: "개발 프로젝트 경험",
    },
  });
  assert.equal(job.id, "123");
  assert.equal(job.organization, "한국전력공사");
  assert.match(formatNormalizedJobPosting(job), /자격 요건\n정보처리기사 자격/);
  assert.deepEqual(job.preferredQualifications, ["개발 프로젝트 경험"]);
  assert.deepEqual(normalizePublicJobDetailPayload({ resultCode: 200, result: {} }), []);
})
