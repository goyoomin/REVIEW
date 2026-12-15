const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { checkLiveInterviewProfile } = require("@/lib/client/live-interview-profile")

test("live start requires job and level but no concern selection", async () => {
  assert.equal(await checkLiveInterviewProfile(async () => Response.json({ ok: true, profile: { job: "backend", level: "new", concerns: [] } })), true)
  for (const profile of [{}, { job: "backend" }, { job: " ", level: "new" }, { level: "new" }]) {
    assert.equal(await checkLiveInterviewProfile(async () => Response.json({ ok: true, onboardingCompleted: true, profile })), false)
  }
})

test("live start checks fresh server profile and fails closed on errors", async () => {
  await checkLiveInterviewProfile(async (url, options) => {
    assert.equal(url, "/api/users/profile")
    assert.equal(options.cache, "no-store")
    return Response.json({ ok: true, profile: { job: "backend", level: "new" } })
  })
  await assert.rejects(() => checkLiveInterviewProfile(async () => new Response(null, { status: 401 })))
  await assert.rejects(() => checkLiveInterviewProfile(async () => Response.json({ ok: false })))
})
