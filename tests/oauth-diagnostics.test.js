const test = require("node:test")
const assert = require("node:assert/strict")
const { NextRequest } = require("next/server")
require("./helpers/ts-support")()
const { withOAuthDiagnostics } = require("@/lib/auth/oauth-diagnostics")

const logs = []
const originalInfo = console.info
test.before(() => { console.info = (...args) => logs.push(args) })
test.beforeEach(() => { logs.length = 0 })
test.after(() => { console.info = originalInfo })
const context = (action, provider = "kakao") => ({ params: Promise.resolve({ nextauth: [action, provider] }) })

test("sign-in records state and nonce issuance without changing response headers or body", async () => {
  const response = new Response('{"url":"https://kauth.kakao.com/oauth/authorize?state=private-state"}', {
    headers: { "set-cookie": "__Secure-next-auth.state=private-cookie; Path=/; Secure, __Secure-next-auth.nonce=private-nonce; Path=/; Secure" },
  })
  const handler = withOAuthDiagnostics(async () => response)
  assert.equal(await handler(new NextRequest("https://service.example/api/auth/signin/kakao", { method: "POST" }), context("signin")), response)
  assert.equal(logs[0][1].stateCookieIssued, true)
  assert.equal(logs[0][1].nonceCookieIssued, true)
  assert.ok(!JSON.stringify(logs).includes("private-"))
})

test("callback distinguishes missing secure state from a cookie with the HTTP name", async () => {
  const handler = withOAuthDiagnostics(async () => new Response(null, { status: 302 }))
  await handler(new NextRequest("https://service.example/api/auth/callback/kakao?code=private-code&state=private-state", {
    headers: { cookie: "next-auth.state=private-cookie; __Secure-next-auth.nonce=private-nonce" },
  }), context("callback"))
  assert.equal(logs[0][1].secureStateCookiePresent, false)
  assert.equal(logs[0][1].stateCookiePresent, true)
  assert.equal(logs[0][1].nonceCookiePresent, true)
  assert.equal(logs[0][1].stateParameterPresent, true)
  assert.ok(!JSON.stringify(logs).includes("private-"))
})

test("callback diagnostics are recorded even when the handler throws", async () => {
  const error = new Error("handler failure")
  const handler = withOAuthDiagnostics(async () => { throw error })
  await assert.rejects(handler(new NextRequest("https://service.example/api/auth/callback/kakao"), context("callback")), (caught) => caught === error)
  assert.equal(logs[0][1].phase, "callback-request")
  assert.equal(logs[0][1].secureStateCookiePresent, false)
  assert.equal(logs[0][1].stateCookiePresent, false)
})

test("session and other provider requests do not emit cookie diagnostics", async () => {
  const handler = withOAuthDiagnostics(async () => new Response("{}"))
  await handler(new NextRequest("https://service.example/api/auth/session"), context("session"))
  await handler(new NextRequest("https://service.example/api/auth/callback/google"), context("callback", "google"))
  assert.equal(logs.length, 0)
})
