const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  getPostLoginPath,
  getPostLoginTarget,
  withPostLoginTarget,
} = require("@/lib/auth/onboarding-policy")

test("new accounts require terms once", () => {
  assert.equal(getPostLoginPath({ requiresTermsAcceptance: true }), "/terms")
})

test("terms-complete accounts go to main regardless of profile completion", () => {
  assert.equal(
    getPostLoginPath({ requiresTermsAcceptance: false, onboardingCompleted: false }),
    "/main"
  )
  assert.equal(
    getPostLoginPath({ requiresTermsAcceptance: false, onboardingCompleted: true }),
    "/main"
  )
})

test("legacy accounts without the new flag are not sent to terms again", () => {
  assert.equal(getPostLoginPath({ onboardingCompleted: true }), "/main")
})

test("login returns to a protected page with its query after onboarding", () => {
  const target = getPostLoginTarget("/resume?tab=questions")
  assert.equal(target, "/resume?tab=questions")
  const afterLogin = withPostLoginTarget("/auth/after-login", target)
  assert.equal(
    getPostLoginTarget(new URL(afterLogin, "http://localhost").searchParams.get("callbackUrl")),
    target
  )
  assert.equal(withPostLoginTarget("/profile-setup", target), "/profile-setup?callbackUrl=%2Fresume%3Ftab%3Dquestions")
})

test("login destinations cannot leave the app or loop through auth pages", () => {
  for (const target of ["https://example.com", "//example.com", "/\\example.com", "/login", "/auth/after-login", "/resume/../login"]) {
    assert.equal(getPostLoginTarget(target), "/main")
  }
  assert.equal(withPostLoginTarget("/login", "//example.com"), "/login")
})


test("terms preserve the destination and optional profile setup does not block it", () => {
  const target = "/resume?tab=questions"
  assert.equal(getPostLoginPath({ requiresTermsAcceptance: true }, target), "/terms?callbackUrl=%2Fresume%3Ftab%3Dquestions")
  assert.equal(getPostLoginPath({ onboardingCompleted: false }, target), target)
  assert.equal(getPostLoginPath({}, target), target)
  assert.equal(getPostLoginPath({ onboardingCompleted: true }, target), target)
  assert.equal(getPostLoginPath({ onboardingCompleted: true }, "https://example.com"), "/main")
})
