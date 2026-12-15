const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const { getCameraFraming } = require("../lib/nonverbal/framing.ts")
const { extractLiveFrame } = require("../lib/nonverbal/live-frame.ts")
const { evaluateResponsiveLiveCoach, aggregateLiveFrames } = require("../lib/nonverbal/live-coach.ts")

const point = (x, y) => ({ x, y, visibility: 1, presence: 1 })
function observations(offset = 0) {
  const face = { faceLandmarks: [[point(.4 + offset, .2), point(.6 + offset, .2), point(.5 + offset, .45)]] }
  const landmarks = Array.from({ length: 33 }, () => point(.5 + offset, .7))
  landmarks[0] = point(.5 + offset, .32)
  landmarks[7] = point(.4 + offset, .3)
  landmarks[8] = point(.6 + offset, .3)
  landmarks[11] = point(.3 + offset, .65)
  landmarks[12] = point(.7 + offset, .65)
  landmarks[15] = point(.3 + offset, .8)
  landmarks[16] = point(.7 + offset, .8)
  return { face, pose: { landmarks: [landmarks] } }
}
function extract(face, pose, hands = null, at = 0, previous = { current: { left: null, right: null } }) {
  return extractLiveFrame(face, pose, hands, at, previous)
}

test("framing rejects left and right positions despite upright posture", () => {
  for (const offset of [-.18, .18]) {
    const { face, pose } = observations(offset)
    assert.equal(getCameraFraming(face.faceLandmarks[0], pose.landmarks[0]).centered, false)
    const brief = evaluateResponsiveLiveCoach([extract(face, pose, null, 0), extract(face, pose, null, 100)])
    assert.notEqual(brief.key, "posture", "a short position change is allowed")
    const state = evaluateResponsiveLiveCoach(Array.from({ length: 16 }, (_, i) => extract(face, pose, null, i * 100)))
    assert.equal(state.key, "posture")
    assert.equal(state.label, "화면 위치 확인")
    assert.notEqual(state.tone, "good")
  }
  const { face, pose } = observations()
  assert.equal(getCameraFraming(face.faceLandmarks[0], pose.landmarks[0]).centered, true)
})

test("a centered face does not hide off-center shoulders, and missing landmarks are not ready", () => {
  const { face, pose } = observations()
  pose.landmarks[0][11].x += .15
  pose.landmarks[0][12].x += .15
  assert.equal(getCameraFraming(face.faceLandmarks[0], pose.landmarks[0]).centered, false)
  assert.equal(getCameraFraming([], []).centered, false)
})

test("hands at the forehead, temple and hair are recognized without shoulder tracking", () => {
  const { face } = observations()
  for (const hand of [point(.5, .2), point(.62, .3), point(.5, .14)]) {
    const hands = { landmarks: [[hand]] }
    const frames = [extract(face, null, hands, 0), extract(face, null, hands, 100)]
    assert.equal(frames[0].faceTouching, true)
    assert.equal(evaluateResponsiveLiveCoach(frames).key, "face_touch")
    assert.equal(aggregateLiveFrames(frames).faceTouchRate, 1)
  }
})

test("hands at the chest and invisible wrists do not trigger head warnings", () => {
  const { face, pose } = observations()
  assert.equal(extract(face, pose, { landmarks: [[point(.5, .7)]] }).faceTouching, false)
  pose.landmarks[0][15] = { ...point(.5, .2), visibility: 0 }
  assert.equal(extract(face, pose).faceTouching, false)
})

test("movement of one hand is not diluted by the stationary other hand", () => {
  const { face, pose } = observations()
  const previous = { current: { left: null, right: null } }
  extract(face, pose, null, 0, previous)
  pose.landmarks[0][15].x += .18
  const result = extract(face, pose, null, 180, previous)
  assert.ok(result.handMovement > .4)
})

test("turning and tilting the head remains visible if shoulders temporarily disappear", () => {
  const { face, pose } = observations()
  pose.landmarks[0][11].visibility = 0
  pose.landmarks[0][0].x += .1
  let frames = [extract(face, pose, null, 0), extract(face, pose, null, 100)]
  assert.equal(frames[0].poseDetected, false)
  assert.equal(evaluateResponsiveLiveCoach(frames).key, "focus")
  pose.landmarks[0][0].x = .5
  pose.landmarks[0][8].y += .07
  frames = [extract(face, pose, null, 200), extract(face, pose, null, 300)]
  assert.notEqual(evaluateResponsiveLiveCoach(frames).key, "posture", "head tilt also requires sustained evidence")
  frames = Array.from({ length: 16 }, (_, i) => extract(face, pose, null, 200 + i * 100))
  assert.equal(evaluateResponsiveLiveCoach(frames).key, "posture")
})
