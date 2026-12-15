const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")
require("./helpers/ts-support")()

function loadMetrics() {
  const filename = path.join(process.cwd(), "lib/nonverbal/metrics.ts")
  const source = fs.readFileSync(filename, "utf8").replace(
    'import { NONVERBAL_CONFIG } from "@/lib/nonverbal/constants";',
    'const NONVERBAL_CONFIG = { quality: { minAreaRatio: 0.35 }, scoreWeights: { expression: 0.24, gazeHead: 0.24, posture: 0.22, gesture: 0.2, voice: 0.1 } };'
  )
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText
  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod._compile(output, filename)
  return mod.exports
}

const {
  buildNonverbalInsights,
  mergeLiveCoachSummary,
  normalizeNonverbalSummary,
  shouldReplaceNonverbalAnalysis,
} = loadMetrics()

function measured(overrides = {}) {
  return normalizeNonverbalSummary({
    analysisVersion: "browser-mediapipe-v4",
    sampledFrames: 40,
    processedFrames: 40,
    analyzedFrames: 40,
    faceDetectedFrames: 40,
    poseDetectedFrames: 40,
    handDetectedFrames: 0,
    faceDetectionRatio: 1,
    poseDetectionRatio: 1,
    expressionConfidence: 0.9,
    gazeConfidence: 0.9,
    postureConfidence: 0.9,
    expressionStatus: "available",
    gazeHeadStatus: "available",
    postureStatus: "available",
    gestureStatus: "insufficient",
    tensionHintScore: 10,
    forwardGazeRatio: 0.9,
    postureStability: 88,
    shoulderBalanceScore: 90,
    durationSeconds: 60,
    ...overrides,
  })
}

test("face detection failure is unavailable, not a zero gaze score", () => {
  const result = normalizeNonverbalSummary({ analysisVersion: "browser-mediapipe-v4", sampledFrames: 30 })
  assert.equal(result.expressionScore, null)
  assert.equal(result.gazeHeadScore, null)
  assert.equal(result.gazeHeadStatus, "insufficient")
  assert.equal(result.overallScore, null)
})

test("a partial face result remains usable while unrelated areas stay unavailable", () => {
  const result = measured({
    gazeHeadStatus: "insufficient",
    postureStatus: "insufficient",
    gestureStatus: "insufficient",
    poseDetectedFrames: 0,
  })
  assert.notEqual(result.expressionScore, null)
  assert.equal(result.gazeHeadScore, null)
  assert.equal(result.postureScore, null)
  assert.equal(result.gestureScore, null)
  assert.notEqual(result.overallScore, null)
})

test("a posture-only result uses a partial nonverbal score", () => {
  const result = measured({
    expressionStatus: "insufficient",
    gazeHeadStatus: "insufficient",
    gestureStatus: "insufficient",
    faceDetectedFrames: 0,
  })
  assert.equal(result.expressionScore, null)
  assert.equal(result.gazeHeadScore, null)
  assert.notEqual(result.postureScore, null)
  assert.notEqual(result.overallScore, null)
})

test("a measured zero score is distinct from an unavailable score", () => {
  const result = measured({
    expressionStatus: "insufficient",
    postureStatus: "insufficient",
    gestureStatus: "insufficient",
    forwardGazeRatio: 0,
    gazeAwayCount: 20,
  })
  assert.equal(result.gazeHeadScore, 0)
  assert.equal(result.overallScore, 0)
})

test("stable neutral expression with no smile is not heavily penalized", () => {
  const result = measured({ smileRatio: 0, neutralFaceRatio: 0.9, tensionHintScore: 8 })
  assert.ok(result.expressionScore >= 80)
})

test("missing hands are excluded from the nonverbal denominator", () => {
  const result = measured()
  assert.equal(result.gestureStatus, "insufficient")
  assert.notEqual(result.overallScore, null)
})

test("live posture and gesture scores survive result normalization when detection was sufficient", () => {
  const result = measured({
    gestureStatus: "available",
    handDetectedFrames: 24,
    handDetectionRatio: 0.6,
    gestureConfidence: 0.6,
    livePostureScore: 73.4,
    liveGestureScore: 68.2,
  })

  assert.equal(result.postureScore, 73.4)
  assert.equal(result.gestureScore, 68.2)
})

test("live coaching warnings cannot be diluted by a perfect video rescan", () => {
  const video = measured({
    postureStability: 100,
    shoulderBalanceScore: 100,
    slouchHintScore: 0,
    gestureStatus: "available",
    handDetectedFrames: 40,
    handDetectionRatio: 1,
    gestureConfidence: 1,
    overGestureHintScore: 0,
  })
  const merged = mergeLiveCoachSummary(video, {
    sampleCount: 40,
    durationSeconds: 10,
    faceDetectionRate: 1,
    poseDetectionRate: 1,
    handDetectionRate: 1,
    forwardFacingRate: 1,
    postureStableRate: 0.7,
    faceTouchRate: 0.1,
    excessiveGestureRate: 0.2,
    gazeScore: 100,
    postureScore: 72,
    gestureScore: 68,
    overallScore: 80,
    confidence: 0.9,
    analysisVersion: "live-coach-v1",
  })

  assert.equal(merged.postureScore, 72)
  assert.equal(merged.gestureScore, 68)
  assert.ok(merged.overallScore < video.overallScore)
})

test("all unavailable areas keep nonverbal score null", () => {
  const result = normalizeNonverbalSummary({ analysisVersion: "browser-mediapipe-v4", sampledFrames: 30, processedFrames: 30 })
  assert.equal(result.expressionScore, null)
  assert.equal(result.postureScore, null)
  assert.equal(result.gestureScore, null)
  assert.equal(result.overallScore, null)
})

test("unavailable areas do not produce negative coaching", () => {
  const result = normalizeNonverbalSummary({
    analysisVersion: "browser-mediapipe-v4",
    sampledFrames: 30,
    processedFrames: 30,
  })
  assert.deepEqual(buildNonverbalInsights(result), [])
})

test("a low-confidence reanalysis cannot replace an existing usable result", () => {
  const existing = measured({ overallConfidence: 0.8 })
  const incoming = normalizeNonverbalSummary({ analysisVersion: "browser-mediapipe-v4", sampledFrames: 40, processedFrames: 40 })
  assert.equal(shouldReplaceNonverbalAnalysis(existing, incoming), false)
})
