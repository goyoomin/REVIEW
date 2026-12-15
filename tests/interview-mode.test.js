const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const {
  inferInterviewMode,
  normalizeInterviewMode,
  normalizeInterviewModeFilter,
} = require("@/lib/interview-mode")

test("new interview mode values are normalized safely", () => {
  assert.equal(normalizeInterviewMode("LIVE"), "LIVE")
  assert.equal(normalizeInterviewMode("upload"), "UPLOAD")
  assert.equal(normalizeInterviewMode("unexpected"), "UPLOAD")
})

test("legacy live recordings are inferred from the generated file name", () => {
  assert.equal(inferInterviewMode({ fileName: "live-interview-123456.webm" }), "LIVE")
  assert.equal(inferInterviewMode({ fileName: "answer.webm" }), "UPLOAD")
  assert.equal(
    inferInterviewMode({ interviewMode: "UPLOAD", fileName: "live-interview-123456.webm" }),
    "UPLOAD"
  )
})

test("result tab filters accept only supported values", () => {
  assert.equal(normalizeInterviewModeFilter("live"), "live")
  assert.equal(normalizeInterviewModeFilter("upload"), "upload")
  assert.equal(normalizeInterviewModeFilter("unknown"), "all")
})
