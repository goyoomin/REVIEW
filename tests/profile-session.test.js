const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { isSavedProfileSession } = require("../lib/auth/profile-session.ts");

test("profile refresh accepts only an unexpired session for the saved owner with onboarding complete", () => {
  const session = { user: { id: "owner" }, onboardingCompleted: true, expires: new Date(Date.now() + 60000).toISOString() };
  assert.equal(isSavedProfileSession(session, "owner"), true);
  for (const value of [null, undefined, {}, { ...session, user: {} }, { ...session, user: { id: "other" } }, { ...session, onboardingCompleted: false }, { ...session, expires: "invalid" }, { ...session, expires: new Date(0).toISOString() }]) {
    assert.equal(isSavedProfileSession(value, "owner"), false);
  }
  assert.equal(isSavedProfileSession(session, undefined), false);
});
