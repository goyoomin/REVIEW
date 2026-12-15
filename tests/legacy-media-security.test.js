const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { isAllowedLegacyMediaUrlShape } = require("../lib/media-url-safety.ts")

test("legacy media only accepts HTTPS Vercel Blob and AWS S3 hosts", () => {
  assert.equal(
    isAllowedLegacyMediaUrlShape("https://store.private.blob.vercel-storage.com/media/a.webm"),
    true
  )
  assert.equal(
    isAllowedLegacyMediaUrlShape("https://bucket.s3.ap-northeast-2.amazonaws.com/media/a.webm"),
    true
  )
  assert.equal(isAllowedLegacyMediaUrlShape("http://bucket.s3.amazonaws.com/a.webm"), false)
  assert.equal(isAllowedLegacyMediaUrlShape("https://127.0.0.1/a.webm"), false)
  assert.equal(isAllowedLegacyMediaUrlShape("https://169.254.169.254/latest/meta-data"), false)
  assert.equal(isAllowedLegacyMediaUrlShape("https://example.com/a.webm"), false)
  assert.equal(
    isAllowedLegacyMediaUrlShape("https://user:password@bucket.s3.amazonaws.com/a.webm"),
    false
  )
})
