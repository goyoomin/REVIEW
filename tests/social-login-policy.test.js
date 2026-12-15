const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  decideSocialLogin,
  isOAuthProviderConfigured,
  normalizeSocialEmail,
  resolveSocialAccountEmail,
} = require("@/lib/auth/social-login-policy")
const { accountDisplayEmail, accountDisplayName, isInternalAccountEmail, isKakaoInternalEmail, isNaverInternalEmail } = require("@/lib/auth/internal-account-email")

test("social login rejects missing and invalid email addresses", () => {
  assert.equal(normalizeSocialEmail(undefined), "")
  assert.equal(normalizeSocialEmail("   "), "")
  assert.equal(normalizeSocialEmail("not-an-email"), "")
  assert.equal(
    decideSocialLogin({ email: "", providerMatch: false, emailMatch: false }),
    "reject_email"
  )
})

test("social login creates only a new normalized email", () => {
  assert.equal(normalizeSocialEmail("  USER@Example.COM "), "user@example.com")
  assert.equal(
    decideSocialLogin({ email: "USER@Example.COM", providerMatch: false, emailMatch: false }),
    "create"
  )
})

test("social login accepts the same provider account but rejects an email conflict", () => {
  assert.equal(
    decideSocialLogin({ email: "user@example.com", providerMatch: true, emailMatch: true }),
    "existing"
  )
  assert.equal(
    decideSocialLogin({ email: "user@example.com", providerMatch: false, emailMatch: true }),
    "reject_conflict"
  )
})

test("an OAuth provider requires both its client id and secret", () => {
  assert.equal(isOAuthProviderConfigured("client-id", "client-secret"), true)
  assert.equal(isOAuthProviderConfigured("client-id", ""), false)
  assert.equal(isOAuthProviderConfigured("", "client-secret"), false)
  assert.equal(isOAuthProviderConfigured(undefined, undefined), false)
})

test("Kakao accounts without email retain a stable separate database key", () => {
  const first = resolveSocialAccountEmail({ provider: "kakao", providerAccountId: "kakao-123" })
  const same = resolveSocialAccountEmail({ provider: "kakao", providerAccountId: "kakao-123", reportedEmail: "other@example.com" })
  const other = resolveSocialAccountEmail({ provider: "kakao", providerAccountId: "kakao-456" })

  assert.equal(first, same)
  assert.notEqual(first, other)
  assert.equal(isKakaoInternalEmail(first), true)
  assert.equal(accountDisplayName("", first), "카카오 사용자")
  assert.equal(
    resolveSocialAccountEmail({ provider: "kakao", providerAccountId: "kakao-123", existingEmail: "saved@example.com" }),
    "saved@example.com"
  )
})

test("Naver identities stay separate even when contact emails match", () => {
  const first = resolveSocialAccountEmail({ provider: "naver", providerAccountId: "123", reportedEmail: "same@example.com" })
  const other = resolveSocialAccountEmail({ provider: "naver", providerAccountId: "456", reportedEmail: "same@example.com" })
  assert.notEqual(first, other)
  assert.equal(isNaverInternalEmail(first), true)
  assert.equal(isInternalAccountEmail(first), true)
  assert.equal(accountDisplayName("", first), "네이버 사용자")
  assert.equal(accountDisplayEmail(first), "네이버 계정")
  assert.equal(
    resolveSocialAccountEmail({ provider: "naver", providerAccountId: "123", existingEmail: "saved@example.com" }),
    "saved@example.com"
  )
})

test("Google still requires a real email", () => {
  assert.equal(
    resolveSocialAccountEmail({ provider: "google", providerAccountId: "123", reportedEmail: " N@EXAMPLE.COM " }),
    "n@example.com"
  )
  assert.equal(resolveSocialAccountEmail({ provider: "google", providerAccountId: "123" }), "")
})
