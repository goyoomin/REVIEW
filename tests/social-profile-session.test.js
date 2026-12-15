const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

const userId = "0123456789abcdef01234567"
let dbUser
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "@/lib/mongodb") return { __esModule: true, default: async () => {} }
  if (request === "@/models/User") return { __esModule: true, default: {
    findById: (id) => ({ select: () => ({ lean: async () => id === userId ? dbUser : null }) }),
  } }
  return originalLoad.call(this, request, ...args)
}
const { callbacks } = require("@/lib/auth/options").authOptions
Module._load = originalLoad

test("session reload shows the saved provider name and image", async () => {
  dbUser = { _id: userId, email: "stored@example.com", name: "이민우", image: "https://example.com/avatar.png" }
  const token = await callbacks.jwt({ token: { userId, email: dbUser.email, name: "네이버 사용자" } })
  const session = await callbacks.session({ session: { user: {} }, token })
  assert.equal(session.user.id, userId)
  assert.equal(session.user.name, "이민우")
  assert.equal(session.user.image, dbUser.image)
})

test("an invalid bound identity clears personal data instead of showing another account", async () => {
  dbUser = { _id: userId, email: "another@example.com", name: "다른 사용자" }
  const token = await callbacks.jwt({ token: { userId, email: "stored@example.com", name: "이민우", picture: "private-picture" } })
  assert.equal(token.userId, undefined)
  assert.equal(token.email, null)
  assert.equal(token.name, null)
  assert.equal(token.picture, null)
})

test("session update reloads completed terms and onboarding from the database", async () => {
  dbUser = {
    _id: userId,
    email: "kakao-id@accounts.internal",
    termsAgreedAt: new Date(),
    requiresTermsAcceptance: false,
    onboardingCompleted: true,
  }
  const token = await callbacks.jwt({
    token: {
      userId,
      email: dbUser.email,
      requiresTermsAcceptance: true,
      onboardingCompleted: false,
    },
    trigger: "update",
    // A client cannot set these flags; the stored user must be authoritative.
    session: { requiresTermsAcceptance: true, onboardingCompleted: false },
  })
  const session = await callbacks.session({ session: { user: {} }, token })
  assert.equal(session.user.id, userId)
  assert.equal(session.requiresTermsAcceptance, false)
  assert.equal(session.onboardingCompleted, true)
})
