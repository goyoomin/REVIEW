const test = require("node:test")
const assert = require("node:assert/strict")

require("./helpers/ts-support")()

const {
  evaluateCameraReadiness,
  trimCameraReadinessSamples,
} = require("../lib/nonverbal/camera-readiness.ts")

function sample(overrides = {}, timestampMs = 0) {
  return {
    timestampMs,
    faceDetected: true,
    poseDetected: true,
    centered: true,
    brightness: 110,
    ...overrides,
  }
}

test("camera readiness waits for enough stable samples", () => {
  const result = evaluateCameraReadiness([sample({}, 0), sample({}, 600)])

  assert.equal(result.status, "checking")
})

test("camera readiness accepts a visible face, upper body, and sufficient light", () => {
  const result = evaluateCameraReadiness([
    sample({}, 0),
    sample({}, 600),
    sample({}, 1200),
  ])

  assert.equal(result.status, "ready")
  assert.deepEqual(result.issues, [])
})

test("camera readiness reports only the conditions that need adjustment", () => {
  const result = evaluateCameraReadiness([
    sample({ poseDetected: false, brightness: 30 }, 0),
    sample({ poseDetected: false, brightness: 35 }, 600),
    sample({ poseDetected: false, brightness: 40 }, 1200),
  ])

  assert.equal(result.status, "adjust")
  assert.deepEqual(result.issues, ["pose", "lighting"])
  assert.match(result.message, /어깨/)
  assert.match(result.message, /밝게/)
})

test("camera readiness tolerates one transient detection miss", () => {
  const result = evaluateCameraReadiness([
    sample({}, 0),
    sample({ faceDetected: false, poseDetected: false }, 600),
    sample({}, 1200),
  ])

  assert.equal(result.status, "ready")
})

test("camera readiness keeps only its bounded recent sample window", () => {
  const input = Array.from({ length: 8 }, (_, index) => sample({}, index * 600))

  assert.deepEqual(
    trimCameraReadinessSamples(input).map((item) => item.timestampMs),
    [1800, 2400, 3000, 3600, 4200]
  )
})

test("visible but off-center participants must adjust their framing", () => {
  const result = evaluateCameraReadiness([sample({ centered: false }), sample({ centered: false }), sample({ centered: false })])
  assert.equal(result.status, "adjust")
  assert.deepEqual(result.issues, ["centering"])
  assert.match(result.message, /가운데/)
})

test("two new off-center samples override previously ready framing", () => {
  const result = evaluateCameraReadiness([sample(), sample(), sample(), sample({ centered: false }), sample({ centered: false })])
  assert.equal(result.status, "adjust")
})
