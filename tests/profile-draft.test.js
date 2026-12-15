const test = require("node:test");
const assert = require("node:assert/strict");
require("./helpers/ts-support")();
const { profileDraftSnapshot } = require("../lib/auth/profile-draft.ts");
const baseline = { job: "backend", level: "mid", jobDetail: "legacy-role", targetCompany: "RE", selectedConcerns: ["speed", "structure"], educationLevel: "legacy-school", graduationStatus: "expected", major: "CS" };

test("every editable field changes the snapshot and reverting restores it", () => {
  const saved = profileDraftSnapshot(baseline);
  for (const key of Object.keys(baseline)) {
    assert.notEqual(profileDraftSnapshot({ ...baseline, [key]: key === "selectedConcerns" ? [] : "changed" }), saved);
    assert.equal(profileDraftSnapshot({ ...baseline }), saved);
  }
});

test("server trim policy, concern ordering and object property order do not create false changes", () => {
  const value = { ...baseline, targetCompany: " RE ", major: " CS ", selectedConcerns: ["structure", "speed", "speed"] };
  const before = JSON.stringify(value);
  assert.equal(profileDraftSnapshot(value), profileDraftSnapshot(baseline));
  assert.equal(profileDraftSnapshot(Object.fromEntries(Object.entries(baseline).reverse())), profileDraftSnapshot(baseline));
  assert.equal(JSON.stringify(value), before);
});

test("empty academics/concerns and untouched legacy values remain stable", () => {
  assert.equal(profileDraftSnapshot(baseline), profileDraftSnapshot({ ...baseline }));
  const empty = { ...baseline, selectedConcerns: [], educationLevel: "", graduationStatus: "", major: "" };
  assert.equal(profileDraftSnapshot(empty), profileDraftSnapshot({ ...empty }));
});
