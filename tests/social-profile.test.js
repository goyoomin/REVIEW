const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { kakaoSocialProfile, naverSocialProfile, socialProfileUpdate } = require("@/lib/auth/social-profile")

test("Kakao OIDC maps consented nickname and keeps provider identity", () => {
  assert.deepEqual(kakaoSocialProfile({ sub: "123", nickname: " 민우 " }), {
    id: "123", name: "민우", email: null, image: null,
  })
})

test("Naver prefers actual name and falls back to nickname", () => {
  assert.equal(naverSocialProfile({ response: { id: "abc", name: "이민우", nickname: "민우" } }).name, "이민우")
  assert.equal(naverSocialProfile({ response: { id: "abc", name: " ", nickname: "민우" } }).name, "민우")
})

test("login still works when optional personal information is declined", () => {
  assert.equal(naverSocialProfile({ response: { id: "abc" } }).name, null)
  assert.equal(kakaoSocialProfile({ sub: "123" }).name, null)
  assert.deepEqual(socialProfileUpdate({ name: null, image: " " }), {})
})

test("missing provider IDs fail closed rather than becoming a shared undefined identity", () => {
  assert.throws(() => kakaoSocialProfile({ nickname: "민우" }), /IdentityMissing/)
  assert.throws(() => naverSocialProfile({ response: { name: "민우" } }), /IdentityMissing/)
})
