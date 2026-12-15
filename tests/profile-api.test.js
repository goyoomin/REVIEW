const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

const id = "0123456789abcdef01234567"
let session, stored, connectionError, writeError, updates, queries
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "next-auth") return { getServerSession: async () => session }
  if (request === "@/lib/auth/options") return { authOptions: {} }
  if (request === "@/lib/mongodb") return { __esModule: true, default: async () => { if (connectionError) throw connectionError } }
  if (request === "@/models/User") return { __esModule: true, default: {
    findById: (requestedId) => {
      queries.push(requestedId)
      return { select: () => ({ lean: async () => requestedId === id ? stored : null }) }
    },
    findOneAndUpdate: (filter, update, options) => ({ select: () => ({ lean: async () => {
      if (writeError) throw writeError
      updates.push({ filter, update, options })
      for (const [key, value] of Object.entries(update.$set)) {
        if (key.startsWith("profile.")) stored.profile[key.slice(8)] = value
        else stored[key] = value
      }
      return stored
    } }) }),
  } }
  return originalLoad.call(this, request, ...args)
}
const { GET, POST } = require("@/app/api/users/profile/route")
Module._load = originalLoad
const { PROFILE_SAVE_ERROR, PROFILE_JOB_DETAIL_ERROR } = require("@/lib/auth/profile-validation")
const { PROFILE_JOB_DETAILS_BY_JOB, PROFILE_EDUCATION_LABELS, PROFILE_GRADUATION_LABELS } = require("@/lib/profile-labels")
const request = (body) => new Request("https://review.example/api/users/profile", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
})
const complete = { level: "new", job: "backend", educationLevel: "university", graduationStatus: "expected", major: " 컴퓨터공학 " }

test.beforeEach(() => {
  // These are isolated in-memory fixtures; no real database is opened or written.
  session = { user: { id, email: null } }
  stored = { profile: { concerns: ["confidence"], targetCompany: "REVIEW" }, name: "카카오 닉네임", image: "https://example.com/photo.jpg", onboardingCompleted: false, requiresTermsAcceptance: false }
  connectionError = writeError = null
  updates = []
  queries = []
})

test("profile reads authenticate by session ID even when Kakao has no email", async () => {
  const response = await GET()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(queries, [id])
  assert.equal(body.profile.educationLevel, "")
  assert.equal(body.onboardingCompleted, false)
  assert.equal(response.headers.get("cache-control"), "no-store")
})

test("only a valid final profile atomically completes onboarding for the session owner", async () => {
  const response = await POST(request({ ...complete, userId: "ffffffffffffffffffffffff", onboardingCompleted: false, name: "overwrite", image: "overwrite" }))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.onboardingCompleted, true)
  assert.equal(body.profile.major, "컴퓨터공학")
  assert.deepEqual(updates[0].filter, { _id: id, requiresTermsAcceptance: { $ne: true } })
  assert.equal(updates[0].update.$set.onboardingCompleted, true)
  assert.equal(updates[0].options.runValidators, true)
  assert.equal(stored.name, "카카오 닉네임")
  assert.equal(stored.image, "https://example.com/photo.jpg")
  assert.deepEqual(stored.profile.concerns, ["confidence"])
  assert.equal(stored.profile.targetCompany, "REVIEW")
})

test("missing, unknown and wrongly typed required values never complete onboarding", async () => {
  for (const patch of [{ job: "" }, { level: "experienced" }, { educationLevel: "" }, { graduationStatus: "unknown" }, { major: 123 }, { major: "가".repeat(101) }, { concerns: ["unknown"] }]) {
    assert.equal((await POST(request({ ...complete, ...patch }))).status, 400)
  }
  assert.equal(updates.length, 0)
  assert.equal(stored.onboardingCompleted, false)
})

test("edit mode preserves completion and education omitted by the existing editor", async () => {
  stored.onboardingCompleted = true
  stored.profile.educationLevel = "university"
  stored.profile.major = "컴퓨터공학"
  const response = await POST(request({ job: "design", level: "mid", concerns: [], targetCompany: " 새 기업 " }))
  assert.equal(response.status, 200)
  assert.equal(Object.hasOwn(updates[0].update.$set, "onboardingCompleted"), false)
  assert.equal(stored.onboardingCompleted, true)
  assert.equal(stored.profile.educationLevel, "university")
  assert.equal(stored.profile.major, "컴퓨터공학")
  assert.equal(stored.profile.targetCompany, "새 기업")
})

test("expired sessions and terms-pending accounts cannot write a profile", async () => {
  session = null
  assert.equal((await POST(request(complete))).status, 401)
  assert.equal((await GET()).status, 401)
  session = { user: { id } }
  stored.requiresTermsAcceptance = true
  assert.equal((await POST(request(complete))).status, 409)
  assert.equal(updates.length, 0)
})

test("connection and write failures leave completion false and return a safe Korean error", async () => {
  connectionError = new Error("private database connection")
  const disconnected = await POST(request(complete))
  assert.equal(disconnected.status, 500)
  assert.equal((await disconnected.json()).error, PROFILE_SAVE_ERROR)
  connectionError = null
  writeError = new Error("private database write")
  const failed = await POST(request(complete))
  assert.equal(failed.status, 500)
  assert.equal((await failed.json()).error, PROFILE_SAVE_ERROR)
  assert.equal(stored.onboardingCompleted, false)
  assert.equal(updates.length, 0)
})

test("optional concerns can be cleared, reloaded, selected and omitted without affecting other fields", async () => {
  stored.onboardingCompleted = true
  stored.profile.job = "backend"
  stored.profile.level = "new"
  for (const concerns of [[], ["structure", "speed"], ["structure", "speed", "filler", "confidence", "content"]]) {
    assert.equal((await POST(request({ job: "backend", level: "new", concerns }))).status, 200)
    assert.deepEqual((await (await GET()).json()).profile.concerns, concerns)
  }
  assert.equal((await POST(request({ job: "backend", level: "mid" }))).status, 200)
  assert.equal(stored.profile.concerns.length, 5)
  assert.equal((await POST(request({ job: "backend", level: "new", concerns: Array(6).fill("speed") }))).status, 400)
})

test("every existing job/detail pair and an empty optional detail are accepted", async () => {
  stored.onboardingCompleted = true
  for (const [job, details] of Object.entries(PROFILE_JOB_DETAILS_BY_JOB)) {
    for (const jobDetail of ["", ...details]) {
      assert.equal((await POST(request({ job, level: "new", jobDetail, concerns: [] }))).status, 200)
      assert.equal(stored.profile.jobDetail, jobDetail)
    }
  }
})

test("invalid new pairs return a clear error without writing or clearing legacy data", async () => {
  stored.onboardingCompleted = true
  stored.profile = { job: "backend", level: "new", jobDetail: "legacy-role", concerns: ["speed"] }
  const before = JSON.stringify(stored)
  for (const [job, jobDetail] of [["backend", "react"], ["backend", "unknown"], ["frontend", "legacy-role"]]) {
    const response = await POST(request({ job, level: "new", jobDetail }))
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error, PROFILE_JOB_DETAIL_ERROR)
    assert.equal(JSON.stringify(stored), before)
  }
  assert.equal(updates.length, 0)
  assert.equal((await POST(request({ job: "backend", level: "mid", jobDetail: "legacy-role", concerns: [] }))).status, 200)
  assert.equal(stored.profile.jobDetail, "legacy-role")
  // A known code under the wrong historical job is also preserved only unchanged.
  stored.profile.jobDetail = "react"
  assert.equal((await POST(request({ job: "backend", level: "mid", jobDetail: "react" }))).status, 200)
})

test("job-only changes clear old details; same-job omissions preserve legacy details", async () => {
  stored.onboardingCompleted = true
  stored.profile = { job: "backend", level: "new", jobDetail: "old-role", concerns: [] }
  assert.equal((await POST(request({ job: "backend", level: "mid" }))).status, 200)
  assert.equal(stored.profile.jobDetail, "old-role")
  assert.equal((await POST(request({ job: "frontend", level: "mid" }))).status, 200)
  assert.equal(stored.profile.jobDetail, "")
  assert.equal(stored.onboardingCompleted, true)
})

test("new onboarding cannot introduce a legacy mismatched pair", async () => {
  stored.profile = { job: "backend", jobDetail: "react" }
  assert.equal((await POST(request({ ...complete, jobDetail: "react" }))).status, 400)
  assert.equal(updates.length, 0)
  assert.equal(stored.onboardingCompleted, false)
})

test("academic-only updates round-trip through GET and preserve the remaining profile and completion", async () => {
  stored.onboardingCompleted = true
  stored.profile = { job: "backend", level: "mid", jobDetail: "node", targetCompany: "REVIEW", concerns: [], educationLevel: "university", graduationStatus: "expected", major: "CS" }
  const previous = { ...stored.profile }
  const response = await POST(request({ job: "backend", level: "mid", educationLevel: "graduate_school", graduationStatus: "enrolled", major: " 컴퓨터공학 " }))
  assert.equal(response.status, 200)
  const profile = (await (await GET()).json()).profile
  assert.deepEqual(profile, { ...previous, educationLevel: "graduate_school", graduationStatus: "enrolled", major: "컴퓨터공학" })
  assert.equal(stored.onboardingCompleted, true)
  assert.equal(Object.hasOwn(updates[0].update.$set, "onboardingCompleted"), false)
  assert.ok(Object.keys(updates[0].update.$set).every(key => key.startsWith("profile.") && !key.includes("Snapshot")))
})

test("all onboarding academic options remain valid when editing, including simultaneous role changes", async () => {
  stored.onboardingCompleted = true
  for (const educationLevel of Object.keys(PROFILE_EDUCATION_LABELS)) {
    for (const graduationStatus of Object.keys(PROFILE_GRADUATION_LABELS)) {
      const response = await POST(request({ job: "frontend", jobDetail: "react", level: "new", concerns: [], educationLevel, graduationStatus, major: "가".repeat(100) }))
      assert.equal(response.status, 200)
      assert.equal(stored.profile.educationLevel, educationLevel)
      assert.equal(stored.profile.graduationStatus, graduationStatus)
    }
  }
})

test("missing academic fields and legacy values survive unrelated edits; completed users can clear them", async () => {
  stored.onboardingCompleted = true
  const empty = (await (await GET()).json()).profile
  assert.equal(empty.educationLevel, "")
  assert.equal(empty.graduationStatus, "")
  assert.equal(empty.major, "")
  stored.profile = { job: "backend", level: "new", educationLevel: "legacy-school", graduationStatus: "legacy-status", major: "가".repeat(101) }
  assert.equal((await POST(request({ job: "backend", level: "mid", concerns: [] }))).status, 200)
  assert.equal(stored.profile.educationLevel, "legacy-school")
  assert.equal(stored.profile.graduationStatus, "legacy-status")
  assert.equal(stored.profile.major.length, 101)
  assert.equal((await POST(request({ job: "backend", level: "mid", educationLevel: "", graduationStatus: "", major: "   " }))).status, 200)
  assert.equal(stored.profile.educationLevel, "")
  assert.equal(stored.profile.graduationStatus, "")
  assert.equal(stored.profile.major, "")
})

test("invalid academic edits and failed writes leave all stored profile data intact", async () => {
  stored.onboardingCompleted = true
  stored.profile = { job: "backend", level: "new", concerns: [], educationLevel: "university", graduationStatus: "expected", major: "CS" }
  const before = JSON.stringify(stored)
  for (const patch of [{ educationLevel: "invalid" }, { graduationStatus: "invalid" }, { educationLevel: null }, { graduationStatus: 1 }, { major: 1 }, { major: "가".repeat(101) }]) {
    assert.equal((await POST(request({ job: "backend", level: "new", ...patch }))).status, 400)
    assert.equal(JSON.stringify(stored), before)
  }
  assert.equal(updates.length, 0)
  writeError = new Error("fixture write failure")
  assert.equal((await POST(request({ job: "backend", level: "new", major: "수정한 전공" }))).status, 500)
  assert.equal(JSON.stringify(stored), before)
})
