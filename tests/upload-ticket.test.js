const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "test-upload-ticket-secret"
installTsSupport()

const {
  createUploadTicket,
  verifyUploadTicket,
} = require("../lib/upload-ticket.ts")

const payload = {
  kind: "interview-media",
  userId: "user-1",
  pathname: "original-media/user-1/pending/file.webm",
  fileName: "file.webm",
  contentType: "video/webm",
  size: 1024,
}

test("upload ticket preserves server-owned path and owner", () => {
  const ticket = createUploadTicket(payload, 60)
  const verified = verifyUploadTicket(ticket, "interview-media")
  assert.equal(verified.userId, payload.userId)
  assert.equal(verified.pathname, payload.pathname)
  assert.equal(verified.size, payload.size)
})

test("upload ticket rejects tampering and wrong upload kind", () => {
  const ticket = createUploadTicket(payload, 60)
  const tampered = `${ticket.slice(0, -1)}${ticket.endsWith("a") ? "b" : "a"}`
  assert.throws(() => verifyUploadTicket(tampered, "interview-media"))
  assert.throws(() => verifyUploadTicket(ticket, "resume"))
})
