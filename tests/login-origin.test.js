const test = require("node:test")
const assert = require("node:assert/strict")
const { NextRequest } = require("next/server")
require("./helpers/ts-support")()
const { proxy, config } = require("@/proxy")

const savedEnvironment = process.env.NODE_ENV
const savedAuthUrl = process.env.NEXTAUTH_URL
test.beforeEach(() => {
  process.env.NODE_ENV = "production"
  process.env.NEXTAUTH_URL = "https://service.example"
})
test.after(() => {
  if (savedEnvironment === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = savedEnvironment
  if (savedAuthUrl === undefined) delete process.env.NEXTAUTH_URL
  else process.env.NEXTAUTH_URL = savedAuthUrl
})

test("login on a Vercel alias moves to the OAuth callback host before cookies are created", async () => {
  const response = await proxy(new NextRequest("https://preview.example/login?callbackUrl=%2Fmain&error=OAuthCallback"))
  assert.equal(response.status, 307)
  assert.equal(response.headers.get("location"), "https://service.example/login?callbackUrl=%2Fmain&error=OAuthCallback")
  assert.ok(config.matcher.includes("/login"))
})

test("login on the configured host remains accessible without a redirect loop", async () => {
  process.env.NEXTAUTH_URL = "https://service.example/api/auth"
  assert.equal((await proxy(new NextRequest("https://service.example/login"))).status, 200)
})

test("development login stays on localhost even with a deployed NEXTAUTH_URL", async () => {
  process.env.NODE_ENV = "development"
  assert.equal((await proxy(new NextRequest("http://localhost:3000/login"))).status, 200)
})

test("an unset NEXTAUTH_URL does not introduce a canonical redirect", async () => {
  delete process.env.NEXTAUTH_URL
  assert.equal((await proxy(new NextRequest("https://preview.example/login"))).status, 200)
})

test("a localhost auth URL never redirects deployed visitors to their own computer", async () => {
  process.env.NEXTAUTH_URL = "http://localhost:3000"
  assert.equal((await proxy(new NextRequest("https://preview.example/login"))).status, 200)
})

test("query parameters cannot override the configured login host", async () => {
  const response = await proxy(new NextRequest("https://preview.example/login?callbackUrl=https%3A%2F%2Funtrusted.example"))
  assert.equal(new URL(response.headers.get("location")).origin, "https://service.example")
})

test("OAuth callbacks remain untouched by the login origin guard", async () => {
  assert.equal((await proxy(new NextRequest("https://preview.example/api/auth/callback/kakao?code=test&state=test"))).status, 200)
  assert.ok(!config.matcher.some((entry) => entry.startsWith("/api/auth")))
})
