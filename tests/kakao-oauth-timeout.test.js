const test = require("node:test")
const assert = require("node:assert/strict")
const http = require("node:http")
const path = require("node:path")
const Module = require("node:module")
require("./helpers/ts-support")()

const savedId = process.env.KAKAO_CLIENT_ID
const savedSecret = process.env.KAKAO_CLIENT_SECRET
process.env.KAKAO_CLIENT_ID = "test-kakao-client"
process.env.KAKAO_CLIENT_SECRET = "test-kakao-secret"
const originalLoad = Module._load
Module._load = function (request, ...args) {
  if (request === "@/lib/mongodb" || request === "@/models/User") {
    return { __esModule: true, default: {} }
  }
  return originalLoad.call(this, request, ...args)
}
let kakao
try {
  const { authOptions } = require("@/lib/auth/options")
  const { default: parseProviders } = require(path.resolve("node_modules/next-auth/core/lib/providers.js"))
  kakao = parseProviders({
    providers: authOptions.providers,
    providerId: "kakao",
    url: "https://service.example/api/auth",
  }).provider
} finally {
  Module._load = originalLoad
  if (savedId === undefined) delete process.env.KAKAO_CLIENT_ID
  else process.env.KAKAO_CLIENT_ID = savedId
  if (savedSecret === undefined) delete process.env.KAKAO_CLIENT_SECRET
  else process.env.KAKAO_CLIENT_SECRET = savedSecret
}
const { openidClient } = require(path.resolve("node_modules/next-auth/core/lib/oauth/client.js"))

test("Kakao OIDC accepts discovery slower than the former 3.5 second limit", { timeout: 15000 }, async () => {
  let origin
  let pendingResponse
  const server = http.createServer((req, res) => {
    pendingResponse = setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        jwks_uri: `${origin}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      }))
    }, 4000)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  try {
    const client = await openidClient({
      provider: { ...kakao, wellKnown: `${origin}/.well-known/openid-configuration` },
    })
    assert.equal(client.issuer.issuer, origin)
    assert.equal(kakao.idToken, true)
    assert.deepEqual(kakao.checks, ["state", "nonce"])
    assert.equal(kakao.authorization.params.scope, "openid profile_nickname")
  } finally {
    clearTimeout(pendingResponse)
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})
