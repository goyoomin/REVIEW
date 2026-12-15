const test = require("node:test")
const assert = require("node:assert/strict")

require("./helpers/ts-support")()

const {
  LIVE_RECORDING_GUARD,
  getLiveRecordingGuardState,
} = require("../lib/live-recording-guard.ts")

test("live recording guard remains safe below its warning limits", () => {
  assert.deepEqual(
    getLiveRecordingGuardState({ recordedBytes: 1024, recordedSeconds: 30 }),
    { level: "safe", reason: null }
  )
})

test("live recording guard warns before the STT file limit", () => {
  assert.deepEqual(
    getLiveRecordingGuardState({
      recordedBytes: LIVE_RECORDING_GUARD.warningFileSizeBytes,
      recordedSeconds: 30,
    }),
    { level: "warning", reason: "size" }
  )
})

test("live recording guard stops before exceeding file or duration limits", () => {
  assert.deepEqual(
    getLiveRecordingGuardState({
      recordedBytes: LIVE_RECORDING_GUARD.stopFileSizeBytes,
      recordedSeconds: 30,
    }),
    { level: "stop", reason: "size" }
  )
  assert.deepEqual(
    getLiveRecordingGuardState({
      recordedBytes: 1024,
      recordedSeconds: LIVE_RECORDING_GUARD.maximumRecordedSeconds,
    }),
    { level: "stop", reason: "duration" }
  )
})
