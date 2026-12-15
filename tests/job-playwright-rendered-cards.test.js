const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

process.env.MONGODB_URI ||= "mongodb://127.0.0.1:27017/REVIEW_TEST"

installTsSupport()

const {
  mapGenericRenderedCardsToJobs,
  mapRenderedCardsToJobs,
} = require("@/lib/jobs/collectors/playwright")
const { normalizeUrl } = require("@/lib/jobs/normalization/url")
const { validateJobPosting } = require("@/lib/jobs/normalization/validateJob")

test("mapRenderedCardsToJobs preserves distinct NAVER posting ids in source URLs", () => {
  const pageUrl = "https://recruit.navercorp.com/rcrt/list.do"
  const jobs = mapRenderedCardsToJobs(
    [
      {
        externalId: "30005145",
        title: "[NAVER] Backend Engineer",
        department: "Engineering",
        category: "Backend",
        experienceLevel: "Career",
        employmentType: "Full-time",
        period: "2026.07.01 - 2026.08.31",
        text: "[NAVER] Backend Engineer Engineering Backend Career Full-time 2026.07.01 - 2026.08.31",
      },
      {
        externalId: "30005136",
        title: "[NAVER Cloud] Platform Engineer",
        department: "Cloud",
        category: "Platform",
        experienceLevel: "Career",
        employmentType: "Full-time",
        period: "2026.07.01 - 2026.09.30",
        text: "[NAVER Cloud] Platform Engineer Cloud Platform Career Full-time 2026.07.01 - 2026.09.30",
      },
    ],
    {
      companyName: "NAVER Corp",
      companyDomain: "navercorp.com",
      careerPageUrl: pageUrl,
    },
    pageUrl
  )

  assert.equal(jobs.length, 2)
  assert.equal(jobs[0].sourceUrl, `${pageUrl}?postingId=30005145`)
  assert.equal(jobs[1].sourceUrl, `${pageUrl}?postingId=30005136`)

  const normalizedUrls = jobs.map((job) => {
    const result = validateJobPosting(job)
    assert.equal(result.ok, true)
    return result.job.normalizedSourceUrl
  })

  assert.deepEqual(normalizedUrls, [
    `${pageUrl}?postingId=30005145`,
    `${pageUrl}?postingId=30005136`,
  ])
})

test("mapGenericRenderedCardsToJobs rejects browser compatibility notices", () => {
  const pageUrl = "https://www.samyang.com/kr/careers/job-introduction/list"
  const title =
    "\uC800\uD76C \uC0BC\uC591\uD640\uB529\uC2A4\uB294 Chrome \uBE0C\uB77C\uC6B0\uC800\uC640 Edge \uBE0C\uB77C\uC6B0\uC800\uC5D0 \uCD5C\uC801\uD654\uB418\uC5B4 \uC788\uC2B5\uB2C8\uB2E4."
  const jobs = mapGenericRenderedCardsToJobs(
    [
      {
        externalId: pageUrl,
        title,
        sourceUrl: pageUrl,
        period: `${title} \uCC44\uC6A9 \uBAA8\uC9D1 2026.07.20 ~ 2026.08.31`,
        text: `${title} \uCC44\uC6A9 \uBAA8\uC9D1 2026.07.20 ~ 2026.08.31`,
      },
    ],
    {
      companyName: "Samyang Holdings",
      companyDomain: "samyang.com",
      careerPageUrl: pageUrl,
    },
    pageUrl
  )

  assert.equal(jobs.length, 0)
})

test("mapGenericRenderedCardsToJobs rejects job introduction teasers", () => {
  const pageUrl = "https://www.samyang.com/kr/careers/job-introduction/list"
  const title =
    "\uB2E4\uC591\uD55C \uBD84\uC57C\uC758 \uC9C1\uBB34\uB97C \uC18C\uAC1C\uD569\uB2C8\uB2E4."
  const jobs = mapGenericRenderedCardsToJobs(
    [
      {
        externalId: pageUrl,
        title,
        sourceUrl: pageUrl,
        period: `${title} \uCC44\uC6A9 \uBAA8\uC9D1 2026.07.20 ~ 2026.08.31`,
        text: `${title} \uCC44\uC6A9 \uBAA8\uC9D1 2026.07.20 ~ 2026.08.31`,
      },
    ],
    {
      companyName: "Samyang Holdings",
      companyDomain: "samyang.com",
      careerPageUrl: pageUrl,
    },
    pageUrl
  )

  assert.equal(jobs.length, 0)
})

test("mapGenericRenderedCardsToJobs rejects generic application qualification pages", () => {
  const pageUrl = "https://www.sce.kr/recruit.php"
  const title = "\uC751\uC2DC\uC790\uACA9"
  const jobs = mapGenericRenderedCardsToJobs(
    [
      {
        externalId: pageUrl,
        title,
        sourceUrl: pageUrl,
        period: `${title} \uC0C1\uC2DC\uCC44\uC6A9 \uBAA8\uC9D1 2026.07.20 ~ 2026.08.31`,
        text: `${title} \uC0C1\uC2DC\uCC44\uC6A9 \uBAA8\uC9D1 2026.07.20 ~ 2026.08.31`,
      },
    ],
    {
      companyName: "SCE",
      companyDomain: "sce.kr",
      careerPageUrl: pageUrl,
    },
    pageUrl
  )

  assert.equal(jobs.length, 0)
})

test("mapGenericRenderedCardsToJobs creates distinct URLs for listing-page cards", () => {
  const pageUrl = "https://career.kia.com/apply/applyList.kc"
  const jobs = mapGenericRenderedCardsToJobs(
    [
      {
        externalId: "",
        title: "Service Center Advisor",
        sourceUrl: pageUrl,
        period: "Service Center Advisor recruit 2026.07.20 ~ 2026.08.31",
        text: "Service Center Advisor recruit apply 2026.07.20 ~ 2026.08.31",
      },
      {
        externalId: "",
        title: "Backend Platform Engineer",
        sourceUrl: pageUrl,
        period: "Backend Platform Engineer recruit 2026.07.20 ~ 2026.09.30",
        text: "Backend Platform Engineer recruit apply 2026.07.20 ~ 2026.09.30",
      },
    ],
    {
      companyName: "Kia",
      companyDomain: "kia.co.kr",
      careerPageUrl: pageUrl,
    },
    pageUrl
  )

  assert.equal(jobs.length, 2)
  assert.notEqual(jobs[0].sourceUrl, jobs[1].sourceUrl)
  assert.match(jobs[0].sourceUrl, /postingId=/)
  assert.match(jobs[1].sourceUrl, /postingId=/)
  assert.equal(jobs[0].normalizedSourceUrl, normalizeUrl(jobs[0].sourceUrl))
  assert.equal(jobs[1].normalizedSourceUrl, normalizeUrl(jobs[1].sourceUrl))
})
