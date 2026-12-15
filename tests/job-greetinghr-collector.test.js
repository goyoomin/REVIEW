const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  createFallbackJobFromPage,
  extractGreetingHrJobPostings,
  extractStructuredHtmlJobCards,
  mapFlexJobDescription,
  mapNinehireRecruitment,
} = require("@/lib/jobs/collectors/html")
const { validateJobPosting } = require("@/lib/jobs/normalization/validateJob")

test("createFallbackJobFromPage rejects FAQ menu pages with job-like words", () => {
  const html = `
    <html>
      <head><title>Company FAQ</title></head>
      <body>
        <h1>\uC804\uCCB4\uBA54\uB274</h1>
        <main>
          <p>Recruit FAQ for applicants and interview process guidance.</p>
          <p>Requirements, qualifications, responsibilities, and apply now text can appear here.</p>
          <p>This page explains support methods and hiring process, but it is not a job detail.</p>
          <p>${"general menu content ".repeat(20)}</p>
        </main>
      </body>
    </html>
  `

  const job = createFallbackJobFromPage(
    html,
    "https://www.douzone.com/job/recruit_faq.jsp",
    { companyName: "Douzone", companyDomain: "douzone.com" }
  )

  assert.equal(job, null)

  const welfareJob = createFallbackJobFromPage(
    html.replace("recruit FAQ", "recruit welfare"),
    "http://www.samyoung.co.kr/recruit/welfare.asp",
    { companyName: "Samyoung", companyDomain: "samyoung.co.kr" }
  )

  assert.equal(welfareJob, null)
})

test("html collectors reject browser compatibility notices", () => {
  const title =
    "\uC800\uD76C \uC0BC\uC591\uD640\uB529\uC2A4\uB294 Chrome \uBE0C\uB77C\uC6B0\uC800\uC640 Edge \uBE0C\uB77C\uC6B0\uC800\uC5D0 \uCD5C\uC801\uD654\uB418\uC5B4 \uC788\uC2B5\uB2C8\uB2E4."
  const source = { companyName: "Samyang Holdings", companyDomain: "samyang.com" }
  const bodySignals =
    "\uCC44\uC6A9 \uBAA8\uC9D1 \uC9C0\uC6D0 2026.07.20 ~ 2026.08.31 responsibilities qualifications"
  const html = `
    <main>
      <h1>${title}</h1>
      <p>${bodySignals}</p>
      <ul>
        <li>
          <a href="/">${title}</a>
          <span>${bodySignals}</span>
        </li>
      </ul>
    </main>
  `

  assert.equal(
    createFallbackJobFromPage(
      html,
      "https://www.samyang.com/kr/careers/job-introduction/list",
      source
    ),
    null
  )

  const jobs = extractStructuredHtmlJobCards(
    html,
    source,
    "https://www.samyang.com/kr/careers/job-introduction/list"
  )

  assert.equal(jobs.length, 0)
})

test("html collectors reject job introduction pages", () => {
  const title =
    "\uB2E4\uC591\uD55C \uBD84\uC57C\uC758 \uC9C1\uBB34\uB97C \uC18C\uAC1C\uD569\uB2C8\uB2E4."
  const source = { companyName: "Samyang Holdings", companyDomain: "samyang.com" }
  const bodySignals =
    "\uCC44\uC6A9 \uBAA8\uC9D1 \uC9C0\uC6D0 2026.07.20 ~ 2026.08.31 responsibilities qualifications"
  const pageUrl = "https://www.samyang.com/kr/careers/job-introduction/list"
  const html = `
    <main>
      <h1>${title}</h1>
      <p>${bodySignals}</p>
      <ul>
        <li>
          <a href="/kr/investors/notice/list">${title}</a>
          <span>${bodySignals}</span>
        </li>
      </ul>
    </main>
  `

  assert.equal(createFallbackJobFromPage(html, pageUrl, source), null)
  assert.equal(extractStructuredHtmlJobCards(html, source, pageUrl).length, 0)
})

test("html collectors reject generic application qualification pages", () => {
  const title = "\uC751\uC2DC\uC790\uACA9"
  const source = { companyName: "SCE", companyDomain: "sce.kr" }
  const pageUrl = "https://www.sce.kr/recruit.php"
  const html = `
    <main>
      <h1>${title}</h1>
      <p>\uC0C1\uC2DC\uCC44\uC6A9 \uBAA8\uC9D1 \uC9C0\uC6D0 \uCC44\uC6A9\uC808\uCC28 2026.07.20 ~ 2026.08.31</p>
      <p>General application qualifications and hiring process guidance.</p>
    </main>
  `

  assert.equal(createFallbackJobFromPage(html, pageUrl, source), null)
  assert.equal(extractStructuredHtmlJobCards(html, source, pageUrl).length, 0)
})

test("extractStructuredHtmlJobCards parses dated official job list rows", () => {
  const html = `
    <main>
      <ul>
        <li>
          <a href="/careers/jobs/123">Backend Platform Engineer</a>
          <span>정규직</span>
          <span>경력 3년 이상</span>
          <span>2026.07.20 ~ 2099.08.31</span>
        </li>
        <li>
          <a href="/careers/process">채용절차</a>
          <span>지원방법 FAQ</span>
        </li>
      </ul>
    </main>
  `

  const jobs = extractStructuredHtmlJobCards(
    html,
    { companyName: "Example Tech", companyDomain: "example.com" },
    "https://www.example.com/careers"
  )

  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].title, "Backend Platform Engineer")
  assert.equal(jobs[0].sourceUrl, "https://www.example.com/careers/jobs/123")
  assert.equal(jobs[0].employmentType, "정규직")
  assert.equal(jobs[0].status, "ACTIVE")
})

test("extractStructuredHtmlJobCards creates distinct URLs for listing-page rows", () => {
  const html = `
    <main>
      <ul>
        <li>
          <strong>Machining Engineer</strong>
          <span>career recruit experienced 2026.07.20 ~ 2099.12.31</span>
        </li>
        <li>
          <strong>Plant Maintenance Engineer</strong>
          <span>career recruit experienced 2026.07.20 ~ 2099.12.31</span>
        </li>
      </ul>
    </main>
  `

  const jobs = extractStructuredHtmlJobCards(
    html,
    { companyName: "Doosan", companyDomain: "doosancorp.co.kr" },
    "https://career.doosan.com/dsp/sa/RecList.jsp"
  )

  assert.equal(jobs.length, 2)
  assert.notEqual(jobs[0].sourceUrl, jobs[1].sourceUrl)
  assert.match(jobs[0].sourceUrl, /postingId=/)
  assert.match(jobs[1].sourceUrl, /postingId=/)
})

test("extractGreetingHrJobPostings expands opening positions into distinct official jobs", () => {
  const nextData = {
    props: {
      pageProps: {
        dehydratedState: {
          queries: [
            {
              queryKey: ["publicCareer", "getOpeningList", "sample"],
              state: {
                data: [
                  {
                    deploy: true,
                    openingId: 225810,
                    title: "Sample 2026 Hiring",
                    openDate: "2026-07-13T00:05:16Z",
                    dueDate: "2099-08-28T14:59:59Z",
                    openingJobPosition: {
                      openingJobPositions: [
                        {
                          id: 165973,
                          workspaceOccupation: { occupation: "Engineering" },
                          workspaceJob: { job: "Backend" },
                          workspacePlace: { location: "Seoul", place: "Seoul HQ" },
                          jobPositionCareer: {
                            careerFrom: 3,
                            careerTo: 7,
                            careerType: "EXPERIENCED",
                          },
                          jobPositionEmployment: { employmentType: "FULL_TIME_WORKER" },
                        },
                        {
                          id: 164617,
                          workspaceOccupation: { occupation: "Engineering" },
                          workspaceJob: { job: "Frontend" },
                          workspacePlace: { location: "Pangyo", place: "Pangyo Office" },
                          jobPositionCareer: { careerType: "NEW_COMER" },
                          jobPositionEmployment: { employmentType: "INTERN" },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  }
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`
  const jobs = extractGreetingHrJobPostings(
    html,
    {
      companyName: "Sample Co",
      companyDomain: "sample.com",
      careerPageUrl: "https://sample.career.greetinghr.com/ko/apply",
    },
    "https://sample.career.greetinghr.com/ko/apply"
  )

  assert.equal(jobs.length, 2)
  assert.equal(jobs[0].sourceName, "GreetingHR")
  assert.equal(jobs[0].externalId, "225810:165973")
  assert.equal(
    jobs[0].sourceUrl,
    "https://sample.career.greetinghr.com/ko/o/225810?positionId=165973"
  )
  assert.match(jobs[0].title, /Backend/)
  assert.equal(jobs[0].status, "ACTIVE")

  const result = validateJobPosting(jobs[0])
  assert.equal(result.ok, true)
  assert.equal(
    result.job.normalizedSourceUrl,
    "https://sample.career.greetinghr.com/ko/o/225810?positionId=165973"
  )
})

test("extractGreetingHrJobPostings treats open postings without due date as active", () => {
  const nextData = {
    props: {
      pageProps: {
        dehydratedState: {
          queries: [
            {
              queryKey: ["publicCareer", "getOpeningList", "sample"],
              state: {
                data: [
                  {
                    openingId: 219154,
                    title: "Open Hiring",
                    openDate: "2026-07-06T11:09:01Z",
                    openingJobPosition: {
                      openingJobPositions: [
                        {
                          id: 158656,
                          workspaceOccupation: { occupation: "Business" },
                          workspaceJob: { job: "Strategy" },
                          jobPositionCareer: { careerType: "EXPERIENCED" },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  }
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`
  const jobs = extractGreetingHrJobPostings(
    html,
    { companyName: "Open Co", companyDomain: "open.example" },
    "https://open.career.greetinghr.com/ko/home"
  )

  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].status, "ACTIVE")
  assert.equal(jobs[0].deadline, undefined)
})

test("extractGreetingHrJobPostings supports pages without publicCareer query keys", () => {
  const nextData = {
    props: {
      pageProps: {
        dehydratedState: {
          queries: [
            {
              queryKey: ["openingList", "sample"],
              state: {
                data: [
                  {
                    openingId: 229348,
                    title: "[Tech] AI Engineer",
                    openDate: "2026-07-23T01:29:03Z",
                    dueDate: "2099-08-28T14:59:59Z",
                    openingJobPosition: {
                      openingJobPositions: [
                        {
                          id: 168649,
                          workspaceOccupation: { occupation: "Data/AI" },
                          workspaceJob: null,
                          workspacePlace: { location: "Seoul" },
                          jobPositionCareer: {
                            careerFrom: 3,
                            careerType: "EXPERIENCED",
                          },
                          jobPositionEmployment: { employmentType: "FULL_TIME_WORKER" },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  }
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`
  const jobs = extractGreetingHrJobPostings(
    html,
    { companyName: "Auto Co", companyDomain: "auto.example" },
    "https://career.auto.example/ko/home"
  )

  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].externalId, "229348:168649")
  assert.match(jobs[0].title, /Data\/AI/)
  assert.equal(jobs[0].status, "ACTIVE")
})

test("mapNinehireRecruitment normalizes active official recruitment rows", () => {
  const job = mapNinehireRecruitment(
    {
      recruitmentId: "6eb9aef0-7bf6-11f1-bd74-6148409e9d5e",
      status: "in_progress",
      externalTitle: "[AI] Fullstack Developer",
      addressKey: "w81D8Xvm",
      deadlineValue: null,
      deadlineType: "until_filled",
      employmentType: ["full_time"],
      career: { type: "experienced", range: { over: 2, below: 0 } },
      jobLocations: [{ placeName: "Pangyo HQ", addressName: "Seongnam" }],
      jobGroup: { title: "Developer" },
      jobTask: { title: "SW Development" },
      affiliation: { title: "R&D" },
      tags: [{ content: "Onsite interview" }],
      createdAt: "2026-07-10T00:30:05.000Z",
    },
    { companyName: "Ninehire Co", companyDomain: "ninehire.example" },
    "https://careers.example.com/recruit"
  )

  assert.ok(job)
  assert.equal(job.sourceName, "Ninehire")
  assert.equal(job.externalId, "6eb9aef0-7bf6-11f1-bd74-6148409e9d5e")
  assert.equal(job.sourceUrl, "https://careers.example.com/job_posting/w81D8Xvm")
  assert.equal(job.status, "ACTIVE")
  assert.equal(job.jobCategory, "Developer")
  assert.equal(job.recruitmentType, "SW Development")
  assert.equal(job.location, "Pangyo HQ")
})

test("mapFlexJobDescription normalizes active careers.team job descriptions", () => {
  const detailContent = {
    root: {
      children: [
        {
          type: "paragraph",
          children: [{ type: "text", text: "Build and operate production systems." }],
        },
      ],
    },
  }
  const job = mapFlexJobDescription(
    {
      jobDescriptionIdHash: "jY0rppGE1K",
      title: "IT Infrastructure Engineer",
      jobRoleName: "IT Operations",
      recruitingEmploymentContractType: "REGULAR",
      isOccasionalRecruitment: false,
      recruitingStartDate: "2026-07-01",
      recruitingEndDate: "2099-08-31",
    },
    {
      content: {
        schema: "LEXICAL_V1",
        data: JSON.stringify(detailContent),
      },
    },
    { companyName: "Flex Co", companyDomain: "flex.example" },
    "https://sample.careers.team/job-descriptions"
  )

  assert.ok(job)
  assert.equal(job.sourceName, "Flex Careers")
  assert.equal(job.externalId, "jY0rppGE1K")
  assert.equal(job.sourceUrl, "https://sample.careers.team/job-descriptions/jY0rppGE1K")
  assert.equal(job.status, "ACTIVE")
  assert.equal(job.jobCategory, "IT Operations")
  assert.match(job.descriptionText, /Build and operate/)
})

test("generic detail pages extract job sections without relying on the company name", () => {
  const { extractJobDetailSections, cleanCompanyJobCardTitle } = require("@/lib/jobs/collectors/html");
  assert.equal(cleanCompanyJobCardTitle("서비스센터 고객안내요원 (인천) D-day 국내사업 계약직"), "서비스센터 고객안내요원 (인천)");
  assert.deepEqual(extractJobDetailSections(
    "주요 업무\n고객 문의 응대\n지원 자격\n고객 응대 경험\n우대 사항\n전산 사용 경험\n지원 방법\n채용 홈페이지 접수"
  ), {
    responsibilities: ["고객 문의 응대"],
    requirements: ["고객 응대 경험"],
    preferredQualifications: ["전산 사용 경험"],
  });
});
