const test = require("node:test")
const assert = require("node:assert/strict")
const installTsSupport = require("./helpers/ts-support")

installTsSupport()

const { getLiveAutoAnalysisPlan } = require("@/lib/auto-analysis")

test("completed live analyses are not scheduled again", () => {
  assert.deepEqual(
    getLiveAutoAnalysisPlan({
      isLiveRecord: true,
      hasTranscript: true,
      hasVideo: true,
      hasFeedback: true,
      hasNonverbal: true,
    }),
    { feedback: false, nonverbal: false }
  )
})

test("a failed or missing nonverbal result does not alter feedback scheduling", () => {
  assert.deepEqual(
    getLiveAutoAnalysisPlan({
      isLiveRecord: true,
      hasTranscript: true,
      hasVideo: true,
      hasFeedback: true,
      hasNonverbal: false,
    }),
    { feedback: false, nonverbal: true }
  )
})
