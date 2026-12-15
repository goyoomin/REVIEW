const test = require('node:test')
const assert = require('node:assert/strict')
require('./helpers/ts-support')()
const { dimensions, scene } = require('./helpers/nonverbal-geometry')
const { extractLiveFrame } = require('../lib/nonverbal/live-frame.ts')
const { imageYScale, landmarkDistance } = require('../lib/nonverbal/geometry.ts')
const { createGestureObserver } = require('../lib/nonverbal/gesture-observer.ts')
const { evaluateResponsiveLiveCoach, summarizeLiveCoachSession } = require('../lib/nonverbal/live-coach.ts')
const { analyzeNonverbalSignals } = require('../lib/nonverbal/browser-analyzer.ts')
const { normalizeNonverbalSummary } = require('../lib/nonverbal/metrics.ts')
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)
const reference = () => ({ current: { left: null, right: null } })
const extract = (size, options, time = 0, previous = reference()) => {
  const s = scene(size, options)
  return extractLiveFrame(s.face, s.pose, s.hands, time, previous, undefined, size)
}

test('pixel slope 0.1, posture decisions and live scores agree across all requested image sizes', () => {
  let baseline
  for (const size of dimensions) {
    const input = Array.from({ length: 24 }, (_, i) => extract(size, {}, i * 100))
    near(input[0].headTilt, .1); near(input[0].shoulderTilt, .1)
    assert.equal(input[0].slouching, false)
    assert.equal(evaluateResponsiveLiveCoach(input).key, 'steady')
    const summary = summarizeLiveCoachSession(input)
    baseline ??= summary
    for (const key of ['gazeScore', 'postureScore', 'gestureScore', 'overallScore']) near(summary[key], baseline[key])
  }
})

test('actual tilted posture still triggers coaching independently of aspect ratio, mirror and uniform resize', () => {
  for (const size of dimensions) for (const mirror of [false, true]) for (const scale of [1, 1.5]) {
    const input = Array.from({ length: 24 }, (_, i) => extract(size, { slope: .4, mirror, scale }, i * 100))
    near(input[0].headTilt, .4); near(input[0].shoulderTilt, .4)
    assert.equal(evaluateResponsiveLiveCoach(input).key, 'posture')
  }
})

test('live posture thresholds preserve their dimensionless slope meaning on both sides of boundaries', () => {
  // Responsive coaching uses 0.20 shoulder / 0.18 head caution after 900ms.
  for (const size of dimensions) for (const slope of [.1, .19, .21, .26, .4]) {
    const input = Array.from({ length: 24 }, (_, i) => extract(size, { slope }, i * 100))
    const square = Array.from({ length: 24 }, (_, i) => extract(dimensions[2], { slope }, i * 100))
    assert.equal(evaluateResponsiveLiveCoach(input).key, evaluateResponsiveLiveCoach(square).key)
    assert.equal(evaluateResponsiveLiveCoach(input).key, slope >= .18 ? 'posture' : 'steady')
    near(input[0].headTilt, slope)
  }
})

test('vertical hand motion uses the same physical distance in live and uploaded-video observers', () => {
  for (const size of dimensions) for (const mirror of [false, true]) {
    const previous = reference()
    extract(size, { mirror }, 0, previous)
    const moved = extract(size, { mirror, handY: 100 }, 180, previous)
    near(moved.handMovement, .25)
    const observe = createGestureObserver()
    const start = scene(size, { mirror }); const end = scene(size, { mirror, handY: 100 })
    assert.equal(observe(start.face.faceLandmarks[0], start.pose.landmarks[0], start.hands.landmarks, 0, size).movement, null)
    near(observe(end.face.faceLandmarks[0], end.pose.landmarks[0], end.hands.landmarks, 180, size).movement, .25)
  }
})

test('head proximity distance and tracking gaps do not invent hand movement', () => {
  for (const size of dimensions) {
    const s = scene(size)
    const nose = s.pose.landmarks[0][0]
    const hand = { ...nose, y: nose.y + 48 / size.height }
    near(landmarkDistance(nose, hand, imageYScale(size)) / (240 / size.width), .2)
    const previous = reference()
    extract(size, {}, 0, previous)
    assert.equal(extract(size, { handY: 100 }, 2000, previous).handMovement, 0)
    const missing = extractLiveFrame({ faceLandmarks: [] }, null, null, 2200, previous, undefined, size)
    assert.equal(missing.poseDetected, false); assert.equal(missing.headDetected, false)
    assert.equal(missing.handDetected, false); assert.equal(missing.facialObservation.expression, 'unknown')
  }
})

test('changing source aspect starts new hand tracks, invalid dimensions cannot silently become square', () => {
  const previous = reference()
  extract(dimensions[0], {}, 0, previous)
  assert.equal(extract(dimensions[1], {}, 180, previous).handMovement, 0)
  const observe = createGestureObserver()
  for (const [i, size] of dimensions.slice(0, 2).entries()) {
    const s = scene(size)
    assert.equal(observe(s.face.faceLandmarks[0], s.pose.landmarks[0], s.hands.landmarks, i * 180, size).movement, null)
  }
  for (const size of [{ width: 0, height: 720 }, { width: 720, height: NaN }]) assert.throws(() => imageYScale(size), RangeError)
  assert.equal(imageYScale(), 1)
})

class Video extends EventTarget {
  constructor(size) {
    super(); this.videoWidth = size.width; this.videoHeight = size.height
    this.duration = 16; this.readyState = 2; this.playbackRate = 1; this.muted = false; this.time = 0
    this.seekable = { length: 1, end: () => this.duration }
  }
  pause() {}
  get currentTime() { return this.time }
  set currentTime(value) { this.time = value; queueMicrotask(() => this.dispatchEvent(new Event('seeked'))) }
}

test('actual stored-video pipeline preserves smile policy and gives invariant posture, head, hand and area scores', async t => {
  t.mock.method(console, 'info', () => {})
  t.mock.method(console, 'warn', () => {})
  const originalWindow = globalThis.window
  globalThis.window = { setTimeout, clearTimeout,
    requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout }
  t.after(() => { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow })
  let baseline
  for (const size of dimensions) for (const smileLevel of [0, .2, .4]) {
    const calls = { face: 0, pose: 0, hand: 0 }
    const video = new Video(size)
    const current = () => scene(size, { slope: video.currentTime < 12 ? .1 : .4, handY: video.currentTime % 1 < .5 ? 160 : 100 })
    const analyzers = {
      face: { detectForVideo: () => { calls.face++; return { ...current().face, faceBlendshapes: [{ categories: [
        { categoryName: 'mouthSmileLeft', score: smileLevel }, { categoryName: 'mouthSmileRight', score: smileLevel },
      ] }] } } },
      pose: { detectForVideo: () => { calls.pose++; return current().pose } },
      gesture: { recognizeForVideo: () => { calls.hand++; return current().hands } },
    }
    const result = await analyzeNonverbalSignals(video, analyzers, {})
    assert.equal(result.smileRatio, smileLevel >= .33 ? 1 : 0, 'stored-video .33 threshold stays independent of live calibration')
    assert.equal(result.failedFrames, 0)
    assert.equal(calls.face, result.processedFrames); assert.equal(calls.face, calls.pose); assert.equal(calls.face, calls.hand)
    baseline ??= result
    for (const key of ['shoulderBalanceScore', 'postureStability', 'forwardGazeRatio', 'handMovementScore',
      'gazeHeadScore', 'expressionScore', 'gestureScore', 'postureScore', 'overallScore']) near(result[key], baseline[key])
    assert.deepEqual(normalizeNonverbalSummary(result), result)
  }
  const unavailable = await analyzeNonverbalSignals(new Video(dimensions[0]), {
    face: { detectForVideo: () => ({ faceLandmarks: [] }) },
    pose: { detectForVideo: () => ({ landmarks: [] }) },
    gesture: { recognizeForVideo: () => ({ landmarks: [] }) },
  }, {})
  for (const key of ['expressionScore', 'gazeHeadScore', 'postureScore', 'gestureScore', 'overallScore']) assert.equal(unavailable[key], null)
})
