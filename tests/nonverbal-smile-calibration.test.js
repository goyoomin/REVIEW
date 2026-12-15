const test = require('node:test')
const assert = require('node:assert/strict')
require('./helpers/ts-support')()
const { calibrateSmileThresholds, extractFacialObservation, stableFacialDisplay, LIVE_SMILE_THRESHOLDS } = require('../lib/nonverbal/facial-observation.ts')
const { extractLiveFrame } = require('../lib/nonverbal/live-frame.ts')
const { summarizeLiveCoachSession } = require('../lib/nonverbal/live-coach.ts')
const { mergeLiveCoachSummary, normalizeNonverbalSummary } = require('../lib/nonverbal/metrics.ts')
const Model = require('../lib/models/NonverbalAnalysis.ts').default
const samples = values => values.map((level, i) => ({ timestampMs: 100 + i * 150, level }))
const categories = level => ['mouthSmileLeft', 'mouthSmileRight', 'mouthPressLeft', 'mouthPressRight',
  'browDownLeft', 'browDownRight', 'jawOpen'].map(categoryName => ({ categoryName, score: categoryName.startsWith('mouthSmile') ? level : 0 }))
const observation = (level, profile) => extractFacialObservation(categories(level), true, profile)
const frames = (levels, profile) => levels.map((level, i) => ({ timestampMs: i * 100, faceDetected: true,
  facialObservation: observation(level, profile) }))

test('zero, sustained low signal, almost constant signal and isolated spikes keep safe defaults', () => {
  for (const levels of [Array(6).fill(0), Array(6).fill(.002), Array(6).fill(.05),
    [.05, .0501, .0499, .05, .05, .05], [.8, .002, .002, .002, .002, .002],
    [.8, .05, .05, .05], [.8, .05, .05, .05, .05], [.002, .004, .006, .008, .01, .012]]) {
    const profile = calibrateSmileThresholds(samples(levels), 1000)
    assert.deepEqual(profile, LIVE_SMILE_THRESHOLDS)
    assert.equal(observation(0, profile).expression, 'neutral')
    assert.equal(observation(.002, profile).expression, 'neutral')
    assert.equal(observation(.11, profile).expression, 'smile')
  }
})

test('valid varying smile signal personalizes sensitivity while rejecting invalid and partial samples', () => {
  const partial = samples([.04, null, .05, NaN, .08, .09])
  const profile = calibrateSmileThresholds(partial, 1000)
  assert.ok(profile.enterAverage >= .025 && profile.enterAverage < .1)
  assert.ok(profile.retainAverage > 0 && profile.retainAverage < profile.enterAverage)
  assert.equal(observation(.05, profile).expression, 'smile')
  assert.equal(observation(0, profile).expression, 'neutral')
  assert.equal(calibrateSmileThresholds(samples([null, .05, NaN, .09, null, null]), 1000), null)
  assert.equal(calibrateSmileThresholds(samples([.04, .05, .06, .07]).map(s => ({ ...s, timestampMs: 900 })), 1000), null)
})

test('zero, nonfinite or inverted externally supplied thresholds cannot classify zero coefficients as a smile', () => {
  for (const profile of [
    { enterAverage: 0, minimumEachSide: 0, retainAverage: 0 },
    { enterAverage: NaN, minimumEachSide: .01, retainAverage: .01 },
    { enterAverage: .1, minimumEachSide: .01, retainAverage: .2 },
  ]) {
    assert.equal(observation(0, profile).expression, 'neutral')
    assert.equal(observation(.11, profile).expression, 'smile')
  }
})

test('smile entry, hysteresis and return to neutral survive default and personal calibration', () => {
  for (const profile of [LIVE_SMILE_THRESHOLDS, calibrateSmileThresholds(samples([.04, .05, .06, .07, .08, .09]), 1000)]) {
    const input = frames(Array(8).fill(profile.enterAverage + .02), profile)
    assert.equal(stableFacialDisplay(input).expression, 'smile')
    const heldLevel = (profile.enterAverage + profile.retainAverage) / 2
    input.push(...frames(Array(6).fill(heldLevel), profile).map((f, i) => ({ ...f, timestampMs: 800 + i * 100 })))
    assert.equal(stableFacialDisplay(input).expression, 'smile')
    input.push(...frames(Array(6).fill(0), profile).map((f, i) => ({ ...f, timestampMs: 1400 + i * 100 })))
    assert.equal(stableFacialDisplay(input).expression, 'neutral')
  }
})

test('live extraction stores observations separately and does not alter saved scores or score availability', async () => {
  const saved = normalizeNonverbalSummary({ analysisVersion: 'browser-mediapipe-v4', processedFrames: 40,
    sampledFrames: 40, faceDetectedFrames: 40, poseDetectedFrames: 40, expressionStatus: 'available',
    gazeHeadStatus: 'available', postureStatus: 'available', expressionConfidence: .9,
    gazeConfidence: .9, postureConfidence: .9, forwardGazeRatio: .9, tensionHintScore: 10,
    postureStability: 88, shoulderBalanceScore: 90, durationSeconds: 60 })
  const before = structuredClone(saved)
  const run = level => Array.from({ length: 24 }, (_, i) => extractLiveFrame({
    faceBlendshapes: [{ categories: categories(level) }],
  }, null, null, i * 100, { current: { left: null, right: null } }, LIVE_SMILE_THRESHOLDS, { width: 1280, height: 720 }))
  const neutral = summarizeLiveCoachSession(run(0)), smiling = summarizeLiveCoachSession(run(.2))
  assert.equal(neutral.facialObservations.smileRatio, 0)
  assert.equal(smiling.facialObservations.smileRatio, 1)
  for (const key of ['gazeScore', 'postureScore', 'gestureScore', 'overallScore']) assert.equal(neutral[key], smiling[key])
  const merged = mergeLiveCoachSummary(saved, smiling)
  assert.deepEqual(saved, before, 'original saved object must not be mutated')
  for (const key of ['gazeHeadScore', 'expressionScore', 'postureScore', 'gestureScore', 'overallScore']) assert.equal(merged[key], saved[key])
  const doc = new Model({ fileName: 'in-memory-only.webm', analysis: merged })
  await doc.validate() // Schema validation only: no database connection or writes.
  const loaded = normalizeNonverbalSummary(JSON.parse(JSON.stringify(doc.toObject())).analysis)
  assert.deepEqual(loaded, merged)
})
