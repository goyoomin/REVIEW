const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()
const { NextRequest } = require("next/server")
let storedUser
let cookieToken
let session
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "@/lib/mongodb") return { __esModule: true, default: async () => {} }
  if (request === "@/models/User") return { __esModule: true, default: {
    findById: () => ({ select: () => ({ lean: async () => storedUser }) }),
    findOneAndUpdate: (filter, update) => ({ select: () => ({ lean: async () => {
      if (filter._id !== storedUser._id) return null
      storedUser.profile ??= {}
      for (const [key, value] of Object.entries(update.$set)) {
        if (key.startsWith("profile.")) storedUser.profile[key.slice(8)] = value
        else storedUser[key] = value
      }
      return storedUser
    } }) }),
  } }
  if (request === "next-auth") {
    const actual = originalLoad.call(this, request, ...args)
    return { ...actual, __esModule: true, default: actual.default, getServerSession: async () => session }
  }
  if (request === "next-auth/jwt") {
    return { ...originalLoad.call(this, request, ...args), getToken: async () => cookieToken }
  }
  return originalLoad.call(this, request, ...args)
}
const { authOptions } = require("@/lib/auth/options")
const { POST } = require("@/app/api/users/profile/route")
const { proxy } = require("@/proxy")
Module._load = originalLoad

for (const provider of ["kakao", "naver"]) {
  test(`${provider}: incomplete profile permits browsing and optional concerns can be saved`, async () => {
    storedUser = { _id: "0123456789abcdef01234567", email: `${provider}@internal.review.invalid`, onboardingCompleted: false, requiresTermsAcceptance: false }
    session = { user: { id: storedUser._id, email: storedUser.email } }
    cookieToken = { userId: storedUser._id, email: storedUser.email, onboardingCompleted: false }
    for (const path of ["/main", "/record/upload", "/record/live", "/resume", "/interview-results"]) {
      const response = await proxy(new NextRequest(`https://review.example${path}`))
      assert.equal(response.headers.get("location"), null, path)
    }
    const saved = await POST(new NextRequest("https://review.example/api/users/profile", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job: "backend", level: "new", educationLevel: "university", graduationStatus: "expected", concerns: [] }),
    }))
    assert.equal(saved.status, 200)
    cookieToken = await authOptions.callbacks.jwt({ token: cookieToken })
    const refreshed = await authOptions.callbacks.session({ session, token: cookieToken })
    assert.equal(refreshed.onboardingCompleted, true)
    for (const path of ["/main", "/record/upload", "/record/live", "/resume", "/interview-results"]) {
      const response = await proxy(new NextRequest(`https://review.example${path}`))
      assert.equal(response.headers.get("location"), null, path)
    }
  })
}

test("terms requirements still block access after profile completion", async () => {
  cookieToken = { userId: "0123456789abcdef01234567", onboardingCompleted: true, requiresTermsAcceptance: true }
  const response = await proxy(new NextRequest("https://review.example/record/live"))
  assert.equal(response.headers.get("location"), "https://review.example/terms?callbackUrl=%2Frecord%2Flive")
})

test("incomplete onboarding is rejected without changing the profile", async () => {
  storedUser = { _id: "0123456789abcdef01234567", email: "partial@internal.review.invalid", onboardingCompleted: false }
  session = { user: { id: storedUser._id, email: storedUser.email } }
  const response = await POST(new NextRequest("https://review.example/api/users/profile", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ job: "backend", level: "", concerns: [] }),
  }))
  assert.equal(response.status, 400)
  assert.equal(storedUser.profile, undefined)
  assert.equal(storedUser.onboardingCompleted, false)
})

test("unauthenticated access still redirects to login", async () => {
  cookieToken = null
  const response = await proxy(new NextRequest("https://review.example/record/upload"))
  assert.equal(new URL(response.headers.get("location")).pathname, "/login")
})
