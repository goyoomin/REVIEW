const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { detectAts, isKnownAtsHost } = require("@/lib/jobs/discovery/atsDetector")

test("detectAts recognizes supported ATS URLs", () => {
  assert.deepEqual(detectAts({ url: "https://boards.greenhouse.io/example" }), {
    atsType: "GREENHOUSE",
    atsIdentifier: "example",
    atsUrl: "https://boards.greenhouse.io/example",
  })
  assert.equal(detectAts({ url: "https://jobs.lever.co/example" }).atsType, "LEVER")
  assert.equal(detectAts({ url: "https://jobs.ashbyhq.com/example" }).atsType, "ASHBY")
  assert.equal(
    detectAts({ url: "https://careers.smartrecruiters.com/Example" }).atsType,
    "SMARTRECRUITERS"
  )
  assert.equal(detectAts({ url: "https://apply.workable.com/example" }).atsType, "WORKABLE")
  assert.equal(detectAts({ url: "https://example.workable.com/jobs" }).atsIdentifier, "example")
  assert.deepEqual(detectAts({ url: "https://koreanair.recruiter.co.kr/career/home" }), {
    atsType: "RECRUITER",
    atsIdentifier: "koreanair.recruiter.co.kr",
    atsUrl: "https://koreanair.recruiter.co.kr/career/home",
  })
})

test("detectAts recognizes embedded ATS links in official career pages", () => {
  const html = `
    <a href="https://jobs.lever.co/example/123">Engineering</a>
    <script src="https://boards.greenhouse.io/embed/job_board?for=sampleco"></script>
  `

  assert.deepEqual(detectAts({ html }), {
    atsType: "GREENHOUSE",
    atsIdentifier: "sampleco",
    atsUrl: "https://boards.greenhouse.io/sampleco",
  })
  assert.equal(isKnownAtsHost("jobs.ashbyhq.com"), true)
  assert.equal(isKnownAtsHost("koreanair.recruiter.co.kr"), true)
  assert.equal(isKnownAtsHost("sample.career.greetinghr.com"), true)
  assert.equal(isKnownAtsHost("sample.ninehire.site"), true)
  assert.equal(isKnownAtsHost("sample.careers.team"), true)
  assert.equal(isKnownAtsHost("careers.example.com"), false)
  assert.equal(isKnownAtsHost("www.saramin.co.kr"), false)
})
