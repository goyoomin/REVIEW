const test = require("node:test")
const assert = require("node:assert/strict")

require("./helpers/ts-support")()

const {
  createResumeS3Key,
  validateResumeS3Key,
} = require("@/lib/aws/s3")
const {
  getResumeStorage,
  normalizeResumeItems,
  validateResumeUpload,
} = require("@/lib/resume-storage")

test("resume upload validation checks MIME and PDF magic bytes", () => {
  const valid = validateResumeUpload({
    fileName: "한글 이력서.pdf",
    mimeType: "application/pdf",
    size: 9,
    buffer: Buffer.from("%PDF-test"),
  })
  const invalid = validateResumeUpload({
    fileName: "resume.pdf",
    mimeType: "application/pdf",
    size: 8,
    buffer: Buffer.from("not-pdf!"),
  })

  assert.equal(valid.ok, true)
  assert.equal(invalid.ok, false)
})

test("resume S3 keys use a private fixed prefix and server-generated UUID", () => {
  const key = createResumeS3Key({
    userId: "user@example.com",
    resumeId: "507f1f77bcf86cd799439011",
    extension: ".pdf",
  })

  assert.match(key, /^resumes\/user-example-com\/507f1f77bcf86cd799439011-[a-f0-9-]+\.pdf$/)
  assert.equal(validateResumeS3Key(key), key)
  assert.throws(() => validateResumeS3Key("resumes/../secret.pdf"), /invalid/)
  assert.throws(() => validateResumeS3Key("other/user/resume.pdf"), /invalid/)
})

test("resume metadata preserves S3, Blob, and MongoDB legacy storage", () => {
  const items = normalizeResumeItems([
    { _id: "s3", fileName: "new.pdf", storage: "s3", s3Key: "resumes/u/new.pdf" },
    { _id: "blob", fileName: "blob.pdf", storage: "blob", blobPathname: "resumes/u/blob.pdf" },
    { _id: "mongo", fileName: "old.pdf", data: Buffer.from("legacy") },
  ])

  assert.deepEqual(items.map(getResumeStorage), ["s3", "blob", "mongodb"])
  assert.equal(items[0].data, null)
  assert.equal(items[1].data, null)
  assert.ok(Buffer.isBuffer(items[2].data))
})
