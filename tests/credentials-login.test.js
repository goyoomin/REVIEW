const test = require("node:test")
const assert = require("node:assert/strict")
const Module = require("node:module")
const bcrypt = require("bcryptjs")
require("./helpers/ts-support")()

const user = {
  _id: "507f1f77bcf86cd799439011",
  email: "member@example.com",
  passwordHash: bcrypt.hashSync("correct-password", 4),
}
let connectionError = null
let rateLimitOk = true
let foundUser = user
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "@/lib/mongodb") return { __esModule: true, default: async () => {
    if (connectionError) throw connectionError
  } }
  if (request === "@/models/User") return { __esModule: true, default: {
    findOne: ({ email }) => ({ select: async () => email === user.email ? foundUser : null }),
  } }
  if (request === "@/lib/api/rate-limit") return {
    createRateLimitIdentifier: () => "test-identifier",
    checkApiRateLimit: async () => ({ ok: rateLimitOk }),
  }
  return originalLoad.call(this, request, ...args)
}
const { authOptions } = require("@/lib/auth/options")
Module._load = originalLoad
const authorize = authOptions.providers.find(provider => provider.id === "credentials").options.authorize

test.beforeEach(() => {
  connectionError = null
  rateLimitOk = true
  foundUser = user
})

test("existing email accounts authenticate with a normalized email and retain their user ID", async () => {
  const result = await authorize({ email: " MEMBER@EXAMPLE.COM ", password: "correct-password", remember: "1" })
  assert.equal(result.id, user._id)
  assert.equal(result.remember, true)
})

test("invalid passwords and missing accounts remain credentials failures", async () => {
  assert.equal(await authorize({ email: user.email, password: "wrong-password" }), null)
  foundUser = null
  assert.equal(await authorize({ email: user.email, password: "correct-password" }), null)
})

test("a login limit returns a separate safe error", async () => {
  rateLimitOk = false
  await assert.rejects(authorize({ email: user.email, password: "correct-password" }), { message: "LoginRateLimited" })
})

test("database outages return a safe service error without exposing connection details", async () => {
  connectionError = new Error("private database connection details")
  await assert.rejects(authorize({ email: user.email, password: "correct-password" }), { message: "LoginServiceUnavailable" })
})
