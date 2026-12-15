const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { normalizeNonverbalSummary, getGestureAssessment } = require("../lib/nonverbal/metrics.ts")
const { createGestureObserver, excessiveGestureScore } = require("../lib/nonverbal/gesture-observer.ts")
const Model = require("../lib/models/NonverbalAnalysis.ts").default

function summary(overrides = {}) {
  return normalizeNonverbalSummary({
    analysisVersion: "browser-mediapipe-v4-gesture-v2", processedFrames: 500, sampledFrames: 500,
    handDetectedFrames: 10, handVisibilityRatio: .02, handDetectionRatio: .02,
    gestureMovementSamples: 8, gestureStatus: "insufficient", handMovementScore: 0,
    overGestureHintScore: 0, selfTouchCount: 0, ...overrides,
  })
}

test("2% hand coverage can show a good observed-segment score without claiming full coverage", () => {
  const result = summary()
  const assessment = getGestureAssessment(result)
  assert.equal(assessment.score, 88)
  assert.match(assessment.label, /관측 구간 참고/)
  assert.equal(result.gestureScore, null)
  assert.equal(result.overallScore, null)
})

test("missing or isolated observations never turn default zero metrics into a good score", () => {
  for (const overrides of [
    { handDetectedFrames: 0, gestureMovementSamples: 0 },
    { gestureMovementSamples: 0 },
    { gestureMovementSamples: null },
  ]) {
    const assessment = getGestureAssessment(summary(overrides))
    assert.equal(assessment.score, null)
    assert.match(assessment.label, /감점 없음/)
    assert.equal(assessment.movementLabel, "연속 관측 부족")
  }
})

test("low coverage is not itself a score penalty, but measured excessive gestures are", () => {
  assert.equal(getGestureAssessment(summary()).score, getGestureAssessment(summary({ handVisibilityRatio: .2 })).score)
  assert.ok(getGestureAssessment(summary({ overGestureHintScore: 90, selfTouchCount: 3 })).score < 88)
  assert.equal(excessiveGestureScore(.18), 0)
  assert.ok(excessiveGestureScore(.3) > 0)
  assert.equal(excessiveGestureScore(.5), 100)
})

test("movement evidence survives database storage and repeat normalization", async () => {
  const input = summary()
  const document = new Model({ fileName: "sample.webm", analysis: input })
  await document.validate()
  const stored = JSON.parse(JSON.stringify(document.toObject())).analysis
  assert.equal(stored.gestureMovementSamples, 8)
  const loaded = normalizeNonverbalSummary(stored)
  assert.equal(getGestureAssessment(loaded).score, 88)
  assert.deepEqual(normalizeNonverbalSummary(loaded), loaded)
})

const point = (x, y) => ({ x, y })
const face = [point(.4, .2), point(.6, .2), point(.5, .45)]
const hand = (x, y) => [point(x, y), point(x + .01, y), point(x, y + .01)]

test("hand-model landmarks produce movement without pose or shoulder landmarks", () => {
  const observe = createGestureObserver()
  assert.equal(observe(face, [], [hand(.3, .7)], 0).movement, null)
  const next = observe(face, [], [hand(.4, .7)], 180)
  assert.equal(next.handDetected, true)
  assert.ok(next.movement > .2)
})

test("a long gap is missing movement evidence, not a zero or a large jump", () => {
  const observe = createGestureObserver()
  observe(face, [], [hand(.3, .7)], 0)
  assert.equal(observe(face, [], [hand(.7, .7)], 2000).movement, null)
  assert.equal(observe(face, [], [], 2200).movement, null)
  assert.equal(observe(face, [], [hand(.3, .7)], 2400).movement, null)
})

test("a sustained hand near the head is one event instead of repeated cooldown counts", () => {
  const observe = createGestureObserver()
  let events = 0
  for (let time = 0; time < 3000; time += 200) events += Number(observe(face, [], [hand(.5, .2)], time).touchStarted)
  assert.equal(events, 1)
  observe(face, [], [hand(.3, .7)], 3000)
  observe(face, [], [hand(.5, .2)], 3200)
  assert.equal(observe(face, [], [hand(.5, .2)], 3400).touchStarted, true)
})
