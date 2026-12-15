const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()

const Model = require("../lib/models/NonverbalAnalysis.ts").default
const { normalizeNonverbalSummary, mergeLiveCoachSummary } = require("../lib/nonverbal/metrics.ts")
const { extractLiveFrame } = require("../lib/nonverbal/live-frame.ts")
const { normalizedMovement } = require("../lib/nonverbal/landmarks.ts")

function live(overrides = {}) {
  return { sampleCount: 100, durationSeconds: 18, faceDetectionRate: 1,
    poseDetectionRate: 1, handDetectionRate: 1, forwardFacingRate: 0.9,
    postureStableRate: 0.8, faceTouchRate: 0, excessiveGestureRate: 0,
    gazeScore: 92, postureScore: 80, gestureScore: 88, overallScore: 87,
    confidence: 0.95, analysisVersion: "live-coach-v1", ...overrides }
}
function video() {
  return normalizeNonverbalSummary({ analysisVersion: "browser-mediapipe-v4",
    sampledFrames: 40, processedFrames: 40, analyzedFrames: 40,
    faceDetectedFrames: 40, poseDetectedFrames: 40, handDetectedFrames: 40,
    faceDetectionRatio: 1, poseDetectionRatio: 1, handDetectionRatio: 1,
    expressionStatus: "available", gazeHeadStatus: "available",
    postureStatus: "available", gestureStatus: "available", forwardGazeRatio: 0.4,
    postureStability: 50, shoulderBalanceScore: 50, trackingStability: 0.9,
    baselineApplied: true, durationSeconds: 18, blinkCount: 4 })
}

test("live result survives strict DB schema, JSON transport and repeated normalization", async () => {
  const result = mergeLiveCoachSummary(video(), live())
  const document = new Model({ fileName: "interview.webm", analysis: result })
  await document.validate()
  const stored = JSON.parse(JSON.stringify(document.toObject())).analysis
  const loaded = normalizeNonverbalSummary(stored)
  assert.deepEqual(loaded, normalizeNonverbalSummary(result))
  assert.deepEqual(normalizeNonverbalSummary(loaded), loaded)
  assert.equal(loaded.gazeHeadScore, 92)
  assert.equal(loaded.postureScore, 80)
  assert.equal(loaded.gestureScore, 88)
  assert.equal(loaded.baselineApplied, true)
})

test("sufficient live observations do not inherit a lower rescan score or inflate frame counts", () => {
  const result = mergeLiveCoachSummary(video(), live())
  assert.equal(result.postureScore, 80)
  assert.equal(result.forwardGazeRatio, 0.9)
  assert.equal(result.postureStability, 80)
  assert.ok(result.poseDetectedFrames <= result.processedFrames)
  assert.ok(result.handDetectedFrames <= result.processedFrames)
})

test("invalid, sparse and low-confidence live observations cannot override video results", () => {
  for (const override of [{ confidence: NaN }, { postureScore: NaN }, { sampleCount: 7 }, { confidence: 0.4 }]) {
    const source = video()
    assert.deepEqual(mergeLiveCoachSummary(source, live(override)), source)
  }
  const source = video()
  const result = mergeLiveCoachSummary(source, live({ poseDetectionRate: 0, handDetectionRate: 0 }))
  assert.equal(result.postureScore, source.postureScore)
  assert.equal(result.gestureScore, source.gestureScore)
  assert.equal(result.gazeHeadScore, source.gazeHeadScore)
})

test("equal hand velocity gives equal movement at different sample intervals", () => {
  const previous = { x: 0.2, y: 0.5, timestampMs: 0 }
  const fast = normalizedMovement({ x: 0.22, y: 0.5 }, previous, 0.4, 100)
  const slow = normalizedMovement({ x: 0.24, y: 0.5 }, previous, 0.4, 200)
  assert.ok(Math.abs(fast - slow) < 1e-10)
  assert.equal(normalizedMovement({ x: 0.8, y: 0.5 }, previous, 0.4, 2000), 0)
})

test("hidden wrists near the face cannot create touch or movement signals", () => {
  const pose = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1, presence: 1 }))
  pose[7].x = 0.4; pose[8].x = 0.6
  pose[11] = { x: 0.3, y: 0.7, visibility: 1, presence: 1 }
  pose[12] = { x: 0.7, y: 0.7, visibility: 1, presence: 1 }
  pose[15].visibility = 0; pose[16].visibility = 0
  const previous = { current: { left: { x: 0, y: 0, timestampMs: 0 }, right: { x: 1, y: 1, timestampMs: 0 } } }
  const result = extractLiveFrame({}, { landmarks: [pose] }, null, 180, previous)
  assert.equal(result.poseDetected, true)
  assert.equal(result.handDetected, false)
  assert.equal(result.faceTouching, false)
  assert.equal(result.handMovement, 0)
  assert.deepEqual(previous.current, { left: null, right: null })
  pose[11].visibility = 0
  assert.equal(extractLiveFrame({}, { landmarks: [pose] }, null, 360, previous).poseDetected, false)
})
