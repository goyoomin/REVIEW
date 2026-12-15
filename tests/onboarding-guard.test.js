const test = require("node:test")
const assert = require("node:assert/strict")
const { encode } = require("next-auth/jwt")
const { NextRequest } = require("next/server")
require("./helpers/ts-support")()
const { proxy } = require("@/proxy")
const { getPostLoginPath, getPostLoginTarget } = require("@/lib/auth/onboarding-policy")
const secret = "onboarding-guard-test-secret"
const savedSecret = process.env.NEXTAUTH_SECRET
const savedUrl = process.env.NEXTAUTH_URL
test.before(() => { process.env.NEXTAUTH_SECRET = secret; process.env.NEXTAUTH_URL = "http://localhost:3000" })
test.after(() => {
  if (savedSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = savedSecret
  if (savedUrl === undefined) delete process.env.NEXTAUTH_URL
  else process.env.NEXTAUTH_URL = savedUrl
})
async function visit(path, flags) {
  const cookie = flags ? "next-auth.session-token=" + await encode({ secret, token: { userId: "0123456789abcdef01234567", ...flags } }) : ""
  return proxy(new NextRequest("http://localhost:3000" + path, { headers: { cookie } }))
}

test("unfinished accounts can browse protected pages after terms", async () => {
  for (const path of ["/main", "/resume", "/record", "/record/upload/step3", "/interview-results/123", "/interview-prep/job-posting"]) {
    assert.equal((await visit(path, { onboardingCompleted: false })).headers.get("location"), null)
  }
  assert.equal((await visit("/profile-setup", { onboardingCompleted: false })).status, 200)
})

test("terms take precedence, while completed accounts retain protected access", async () => {
  assert.equal((await visit("/main", { requiresTermsAcceptance: true, onboardingCompleted: false })).headers.get("location"), "http://localhost:3000/terms")
  assert.equal((await visit("/profile-setup", { requiresTermsAcceptance: true })).headers.get("location"), "http://localhost:3000/terms?callbackUrl=%2Fprofile-setup")
  assert.equal((await visit("/main", { onboardingCompleted: true })).status, 200)
})

test("terms redirects preserve result queries and match the post-login policy", async () => {
  const target = "/interview-results?recordId=0123456789abcdef01234567&tab=feedback"
  for (const onboardingCompleted of [false, true, undefined]) {
    const flags = { requiresTermsAcceptance: true, onboardingCompleted }
    const location = (await visit(target, flags)).headers.get("location")
    assert.equal(location, "http://localhost:3000" + getPostLoginPath(flags, target))
    const returnTo = new URL(location).searchParams.get("callbackUrl")
    assert.equal(returnTo, target)
    assert.equal(getPostLoginPath({ ...flags, requiresTermsAcceptance: false }, returnTo), target)
    assert.equal((await visit(target, { onboardingCompleted })).status, 200)
  }
})

test("signed-out result links retain their query through login", async () => {
  const target = "/interview-results?recordId=0123456789abcdef01234567&tab=feedback"
  const location = new URL((await visit(target)).headers.get("location"))
  assert.equal(location.pathname, "/login")
  assert.equal(getPostLoginTarget(location.searchParams.get("callbackUrl")), target)
})

test("login, signup, terms, OAuth, landing and public jobs remain accessible", async () => {
  for (const path of ["/login", "/signup", "/terms", "/api/auth/callback/kakao", "/", "/jobs"]) {
    assert.equal((await visit(path, { onboardingCompleted: false })).status, 200)
  }
})

test("missing or invalid identity goes to login even when a token exists", async () => {
  assert.match((await visit("/main")).headers.get("location"), /\/login\?callbackUrl=%2Fmain$/)
  assert.match((await visit("/main", { userId: "", onboardingCompleted: true })).headers.get("location"), /\/login\?/)
})

test("expired signed cookies cannot enter protected pages", async () => {
  const value = await encode({ secret, maxAge: -60, token: { userId: "0123456789abcdef01234567", onboardingCompleted: true } })
  const response = await proxy(new NextRequest("http://localhost:3000/profile-setup", { headers: { cookie: "next-auth.session-token=" + value } }))
  assert.match(response.headers.get("location"), /\/login\?callbackUrl=/)
})
