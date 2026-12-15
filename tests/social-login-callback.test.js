const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
require("./helpers/ts-support")()

let connectionError = null
let queryError = null
let storedUser = null
let createdUsers = []
let updatedUsers = []
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "@/lib/mongodb") return { __esModule: true, default: async () => {
    if (connectionError) throw connectionError
  } }
  if (request === "@/models/User") return { __esModule: true, default: {
    findOne: async ({ provider }) => {
      if (queryError) throw queryError
      return provider ? storedUser : null
    },
    create: async (user) => { createdUsers.push(user) },
    updateOne: async (filter, update) => { updatedUsers.push({ filter, update }) },
  } }
  return originalLoad.call(this, request, ...args)
}
const { authOptions } = require("@/lib/auth/options")
Module._load = originalLoad
const signIn = authOptions.callbacks.signIn
const account = { provider: "kakao", providerAccountId: "kakao-123" }

test.beforeEach(() => {
  connectionError = null
  queryError = null
  storedUser = null
  createdUsers = []
  updatedUsers = []
})

test("Kakao database connection failures return a safe code and create no account", async () => {
  connectionError = new Error("Could not connect: private Atlas connection details")
  assert.equal(await signIn({ user: {}, account }), "/login?error=LoginServiceUnavailable")
  assert.equal(createdUsers.length, 0)
})

test("database query failures also return a safe code", async () => {
  queryError = new Error("private query details")
  assert.equal(await signIn({ user: {}, account }), "/login?error=LoginServiceUnavailable")
})

test("Kakao sign-in creates a persistent account when the database is available", async () => {
  const user = { name: "Kakao member" }
  assert.equal(await signIn({ user, account }), true)
  assert.equal(createdUsers.length, 1)
  assert.equal(createdUsers[0].providerAccountId, account.providerAccountId)
  assert.equal(createdUsers[0].onboardingCompleted, false)
  assert.equal(createdUsers[0].requiresTermsAcceptance, true)
  assert.equal(user.email, createdUsers[0].email)
})

test("an existing Kakao identity keeps its stored account", async () => {
  storedUser = { email: "existing@example.com" }
  const user = {}
  assert.equal(await signIn({ user, account }), true)
  assert.equal(user.email, storedUser.email)
  assert.equal(createdUsers.length, 0)
})

test("credentials signIn does not run the social database flow", async () => {
  connectionError = new Error("database unavailable")
  assert.equal(await signIn({ user: {}, account: { provider: "credentials" } }), true)
})

test("existing social accounts refresh consented profile without changing account identity", async () => {
  storedUser = { _id: "0123456789abcdef01234567", email: "existing@example.com" }
  const user = { name: "  민우  ", image: "https://example.com/avatar.png" }
  assert.equal(await signIn({ user, account }), true)
  assert.deepEqual(updatedUsers, [{
    filter: { _id: storedUser._id, provider: "kakao", providerAccountId: "kakao-123" },
    update: { $set: { name: "민우", image: user.image } },
  }])
  assert.equal(user.email, storedUser.email)
  assert.equal(createdUsers.length, 0)
})

test("declining optional profile consent does not wipe existing user data", async () => {
  storedUser = { _id: "0123456789abcdef01234567", email: "existing@example.com", name: "민우" }
  assert.equal(await signIn({ user: { name: null, image: " " }, account }), true)
  assert.deepEqual(updatedUsers, [])
})

test("Naver creates a separate ID-bound account with its supplied name", async () => {
  const user = { name: "이민우", email: "contact@example.com" }
  const naverAccount = { provider: "naver", providerAccountId: "naver-456" }
  assert.equal(await signIn({ user, account: naverAccount }), true)
  assert.equal(createdUsers[0].name, "이민우")
  assert.equal(createdUsers[0].providerAccountId, "naver-456")
  assert.notEqual(createdUsers[0].email, "contact@example.com")
})
