const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

let created = []
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "@/lib/mongodb") return { __esModule: true, default: async () => {} }
  if (request === "@/lib/api/rate-limit") return { checkApiRateLimit: async () => ({ ok: true }), createRateLimitIdentifier: () => "isolated-signup-test" }
  if (request === "@/lib/api/record-access") return { rateLimitedResponse: () => { throw new Error("not expected") } }
  if (request === "@/models/User") return { __esModule: true, default: {
    findOne: () => ({ select: () => ({ lean: async () => null }) }),
    create: async (values) => { created.push(values) },
  } }
  return originalLoad.call(this, request, ...args)
}
const { POST } = require("@/app/api/auth/signup/route")
Module._load = originalLoad
const { getPostLoginPath } = require("@/lib/auth/onboarding-policy")

test("email signup begins with terms and unfinished onboarding, then follows the existing login policy", async () => {
  // User.create is intercepted above; this test never creates a real account.
  created = []
  const response = await POST(new Request("https://review.example/api/auth/signup", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "가입 흐름 검증", email: "signup-flow@example.com", password: "test-password" }),
  }))
  assert.equal(response.status, 200)
  assert.equal(created.length, 1)
  assert.equal(created[0].provider, "credentials")
  assert.equal(created[0].onboardingCompleted, false)
  assert.equal(created[0].requiresTermsAcceptance, true)
  assert.equal(getPostLoginPath(created[0]), "/terms")
  assert.equal(getPostLoginPath({ ...created[0], requiresTermsAcceptance: false }), "/main")
  assert.equal(getPostLoginPath({ requiresTermsAcceptance: false, onboardingCompleted: true }), "/main")
})
