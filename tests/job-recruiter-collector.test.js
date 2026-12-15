const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  mapRecruiterPositionsToJobs,
} = require("@/lib/jobs/collectors/recruiter")

test("mapRecruiterPositionsToJobs normalizes active Jobflex postings", () => {
  const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const pastDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const source = {
    companyName: "Korean Air",
    companyDomain: "koreanair.com",
    careerPageUrl: "https://koreanair.recruiter.co.kr/career/home",
  }
  const positions = [
    {
      positionSn: 122495,
      title: "Security Engineer",
      submissionStatus: "IN_SUBMISSION",
      openStatus: "OPEN",
      announcementType: "NORMAL",
      startDateTime: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      endDateTime: futureDate,
      tagList: [{ tagName: "Security" }],
      classificationCode: "Engineering",
      recruitmentType: "GENERAL",
      careerType: "CAREER",
      dday: 6,
    },
    {
      positionSn: 121773,
      title: "Expired Designer",
      submissionStatus: "POST_SUBMISSION",
      openStatus: "OPEN",
      endDateTime: pastDate,
      dday: -1,
    },
  ]
  const details = new Map([
    [
      "122495",
      {
        title: "Security Engineer",
        jobDescription: "<p>Build secure aviation systems.</p>",
        applyUrl:
          "https://koreanair.recruiter.co.kr/v1/applicant/write-resume/login?jobnoticeSn=260630",
        endDateTime: futureDate,
        tagList: [{ tagName: "Security" }, { tagName: "IT" }],
      },
    ],
  ])

  const jobs = mapRecruiterPositionsToJobs(
    positions,
    details,
    source,
    "https://koreanair.recruiter.co.kr/career"
  )

  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].provider, "RECRUITER")
  assert.equal(jobs[0].externalId, "122495")
  assert.equal(jobs[0].sourceUrl, "https://koreanair.recruiter.co.kr/career/jobs/122495")
  assert.equal(jobs[0].status, "ACTIVE")
  assert.deepEqual(jobs[0].skills, ["Security", "IT"])
  assert.match(jobs[0].descriptionText, /secure aviation systems/)
})
