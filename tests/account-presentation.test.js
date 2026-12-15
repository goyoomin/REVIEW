const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { accountDisplayName, accountDisplayEmail, accountImageSource, isInternalAccountEmail } = require("../lib/auth/internal-account-email.ts");

test("account names prefer provided names and preserve public-email fallback", () => {
  for (const email of ["email@example.com", "google@example.com", `kakao-${"a".repeat(64)}@internal.review.invalid`, `naver-${"b".repeat(64)}@internal.review.invalid`]) {
    assert.equal(accountDisplayName(" 사용자 이름 ", email), "사용자 이름");
  }
  assert.equal(accountDisplayName(null, " email@example.com "), "email");
  assert.equal(accountDisplayName(null, null), "면접자");
  assert.equal(accountDisplayName(" ", "provider-id"), "면접자");
  assert.equal(accountDisplayEmail(" google@example.com "), "google@example.com");
  assert.equal(accountDisplayEmail(null), "");
  assert.equal(accountDisplayEmail("provider-id"), "");
});

test("display never exposes internal account addresses, without changing key recognition", () => {
  for (const provider of ["kakao", "naver"]) {
    const email = `${provider}-${"a".repeat(64)}@internal.review.invalid`;
    const label = provider === "kakao" ? "카카오" : "네이버";
    assert.equal(accountDisplayName(null, email), `${label} 사용자`);
    assert.equal(accountDisplayName(email, email), `${label} 사용자`);
    assert.equal(accountDisplayEmail(email), `${label} 계정`);
    assert.equal(isInternalAccountEmail(email), true);
    const malformed = `${provider}-legacy@internal.review.invalid`;
    assert.equal(accountDisplayEmail(malformed), `${label} 계정`);
    assert.equal(isInternalAccountEmail(malformed), false);
  }
  assert.equal(accountDisplayName(null, "unknown-key@internal.review.invalid"), "면접자");
  assert.equal(accountDisplayEmail("unknown-key@internal.review.invalid"), "연결된 계정");
});

test("profile images allow HTTP(S) and local paths while rejecting malformed or executable sources", () => {
  assert.equal(accountImageSource(" https://example.com/photo.png "), "https://example.com/photo.png");
  assert.equal(accountImageSource("/photo.png"), "/photo.png");
  for (const value of [null, undefined, "", " ", "not a url", "//example.com/photo.png", "javascript:alert(1)", "data:text/html,hello", "https://user:secret@example.com/photo.png", 42]) {
    assert.equal(accountImageSource(value), null);
  }
});
