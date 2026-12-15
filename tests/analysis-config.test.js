const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const originalEnvironment = {
  NODE_ENV: process.env.NODE_ENV,
  USE_MOCK_STT: process.env.USE_MOCK_STT,
}

function restoreEnvironment() {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

test.after(restoreEnvironment)

test("mock STT is disabled in production even when enabled locally", () => {
  const { isMockSttEnabled } = require("@/lib/config/analysis")

  process.env.USE_MOCK_STT = "true"
  process.env.NODE_ENV = "production"
  assert.equal(isMockSttEnabled(), false)

  process.env.NODE_ENV = "development"
  assert.equal(isMockSttEnabled(), true)
})
