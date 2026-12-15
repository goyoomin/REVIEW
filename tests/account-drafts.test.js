const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { clearAccountDrafts } = require("@/lib/client/account-drafts")

function storage(entries) {
  const values = new Map(Object.entries(entries))
  return {
    get length() { return values.size },
    key(index) { return [...values.keys()][index] ?? null },
    getItem(key) { return values.get(key) ?? null },
    removeItem(key) { values.delete(key) },
  }
}

test("switching accounts removes interview drafts but keeps unrelated browser data", () => {
  const session = storage({ "record:questions": "private questions", "other:setting": "keep" })
  const local = storage({
    "record:latest_stt_backup": "private transcript",
    "review:interview-goal": "private goal",
    "review:active-account": "former-user",
  })

  clearAccountDrafts(session, local)

  assert.equal(session.getItem("record:questions"), null)
  assert.equal(local.getItem("record:latest_stt_backup"), null)
  assert.equal(local.getItem("review:interview-goal"), null)
  assert.equal(session.getItem("other:setting"), "keep")
  assert.equal(local.getItem("review:active-account"), "former-user")
})
