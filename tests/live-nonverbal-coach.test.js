const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const ts = require("typescript")
require("./helpers/ts-support")()

function loadTsModule(relativePath) {
  const filename = path.join(process.cwd(), relativePath)
  const source = fs.readFileSync(filename, "utf8")
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText

  const mod = new Module(filename, module)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  mod._compile(transpiled, filename)
  return mod.exports
}

const {
  LIVE_COACH_CONFIG,
  aggregateLiveFrames,
  createIdleCoachState,
  evaluateLiveCoach,
  getAdaptiveAnalysisIntervalMs,
  getLiveAnalysisDelayMs,
  shouldAnalyzeLiveFrame,
  shouldPublishLiveCoachState,
  shouldRunLiveTask,
  stabilizeCoachState,
  summarizeLiveCoachSession,
  trimLiveFrames,
} = loadTsModule("lib/nonverbal/live-coach.ts")

test("analysis interval stays fast on capable devices", () => {
  assert.equal(getAdaptiveAnalysisIntervalMs(30), 80)
})

test("analysis interval expands with processing cost and remains bounded", () => {
  assert.equal(getAdaptiveAnalysisIntervalMs(102), 142)
  assert.equal(getAdaptiveAnalysisIntervalMs(1000), 200)
  assert.equal(getAdaptiveAnalysisIntervalMs(Number.NaN), 80)
})

test("analysis scheduler always yields and protects slow devices from a tight loop", () => {
  assert.equal(getLiveAnalysisDelayMs(30, 100), 70)
  assert.equal(getLiveAnalysisDelayMs(400, 260), 156)
  assert.equal(getLiveAnalysisDelayMs(5000, 260), 500)
  assert.equal(getLiveAnalysisDelayMs(Number.NaN, Number.NaN), 80)
})

function frame(overrides = {}, timestampMs = 0) {
  return {
    timestampMs,
    faceDetected: true,
    poseDetected: true,
    handDetected: true,
    forwardFacing: true,
    headYaw: 0,
    headTilt: 0.02,
    shoulderTilt: 0.03,
    bodyOffset: 0.04,
    slouching: false,
    tensionLevel: 0.1,
    smileLevel: 0.15,
    handMovement: 0.08,
    faceTouching: false,
    ...overrides,
  }
}

function frames(count, overrides = {}) {
  return Array.from({ length: count }, (_, index) => frame(overrides, index * 180))
}

test("stable forward posture is evaluated as good", () => {
  const result = evaluateLiveCoach(frames(12))

  assert.equal(result.tone, "good")
  assert.equal(result.key, "steady")
  assert.ok(result.confidence > 0.9)
})

test("a sustained face loss after detection takes the fast warning path", () => {
  const input = [
    ...frames(3),
    ...Array.from({ length: 9 }, (_, index) =>
      frame(
        { faceDetected: false, poseDetected: false, handDetected: false },
        540 + index * 180
      )
    ),
  ]
  const result = evaluateLiveCoach(input)

  assert.equal(result.tone, "warning")
  assert.equal(result.key, "face")
})

test("an interview that never detected a face stays unavailable", () => {
  const result = evaluateLiveCoach(
    frames(9, { faceDetected: false, poseDetected: false, handDetected: false })
  )

  assert.equal(result.tone, "unknown")
  assert.equal(result.key, "starting")
})

test("a sustained upper-body loss after detection takes the fast warning path", () => {
  const input = [
    ...frames(3),
    ...Array.from({ length: 3 }, (_, index) =>
      frame({ poseDetected: false, handDetected: false }, 540 + index * 180)
    ),
  ]
  const result = evaluateLiveCoach(input)

  assert.equal(result.tone, "warning")
  assert.equal(result.key, "posture")
})

test("a sustained focus loss after looking forward takes the fast warning path", () => {
  const input = [
    ...frames(3),
    ...Array.from({ length: 5 }, (_, index) =>
      frame({ forwardFacing: false }, 540 + index * 180)
    ),
  ]
  const result = evaluateLiveCoach(input)

  assert.equal(result.tone, "warning")
  assert.equal(result.key, "focus")
})

test("looking away and posture warnings are derived from the rolling window", () => {
  const focus = evaluateLiveCoach(frames(12, { forwardFacing: false }))
  const posture = evaluateLiveCoach(
    frames(12, { shoulderTilt: 0.3, bodyOffset: 0.36, slouching: true })
  )

  assert.equal(focus.key, "focus")
  assert.equal(focus.tone, "warning")
  assert.equal(posture.key, "posture")
  assert.equal(posture.tone, "warning")
})

test("repeated face touching is warned without naming a psychological state", () => {
  const result = evaluateLiveCoach(frames(12, { faceTouching: true }))

  assert.equal(result.key, "face_touch")
  assert.equal(result.tone, "warning")
  assert.match(result.message, /얼굴/)
})

test("a clearly tilted head is not reported as stable posture", () => {
  const result = evaluateLiveCoach(frames(12, { headTilt: 0.28 }))

  assert.equal(result.key, "posture")
  assert.equal(result.tone, "warning")
})

test("two consecutive clear posture frames take the fast feedback path", () => {
  const result = evaluateLiveCoach(frames(2, { shoulderTilt: 0.3 }))

  assert.equal(result.key, "posture")
  assert.equal(result.tone, "warning")
})

test("different posture glitches do not combine into one fast warning", () => {
  const input = [
    frame({ headTilt: 0.3 }, 0),
    frame({ shoulderTilt: 0.3 }, 100),
  ]
  const result = evaluateLiveCoach(input)

  assert.equal(result.key, "starting")
  assert.equal(result.tone, "unknown")
})

test("one abnormal frame does not trigger fast feedback", () => {
  const input = [frame({}, 0), frame({ shoulderTilt: 0.3 }, 100)]
  const result = evaluateLiveCoach(input)

  assert.equal(result.key, "starting")
  assert.equal(result.tone, "unknown")
})

test("two consecutive clear hand movements take the fast feedback path", () => {
  const result = evaluateLiveCoach(frames(2, { handMovement: 0.5 }))

  assert.equal(result.key, "gesture")
  assert.equal(result.tone, "warning")
})

test("a short face touch is surfaced as a caution event", () => {
  const input = frames(12)
  input[10] = frame({ faceTouching: true }, 1800)
  const result = evaluateLiveCoach(input)

  assert.equal(result.key, "face_touch")
  assert.equal(result.tone, "caution")
})

test("old frames are removed from the rolling window", () => {
  const input = [frame({}, 1000), frame({}, 3500), frame({}, 4100)]
  const trimmed = trimLiveFrames(input, 4200)

  assert.deepEqual(
    trimmed.map((item) => item.timestampMs),
    [3500, 4100]
  )
})

test("recovery to good waits longer than a warning transition", () => {
  const warning = evaluateLiveCoach(frames(12, { forwardFacing: false }))
  const good = evaluateLiveCoach(frames(12))
  const first = stabilizeCoachState(warning, good, null, 1000)
  const early = stabilizeCoachState(
    warning,
    good,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.recoveryHoldMs - 1
  )
  const recovered = stabilizeCoachState(
    warning,
    good,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.recoveryHoldMs
  )

  assert.equal(early.state.tone, "warning")
  assert.equal(recovered.state.tone, "good")
})

test("a sustained posture problem uses the shorter fast transition hold", () => {
  const good = evaluateLiveCoach(frames(12))
  const warning = evaluateLiveCoach(frames(12, { shoulderTilt: 0.3 }))
  const first = stabilizeCoachState(good, warning, null, 1000)
  const early = stabilizeCoachState(
    good,
    warning,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.fastTransitionHoldMs - 1
  )
  const warned = stabilizeCoachState(
    good,
    warning,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.fastTransitionHoldMs
  )

  assert.equal(early.state.tone, "good")
  assert.equal(warned.state.tone, "warning")
})

test("focus feedback uses the fast transition hold after sustained detection", () => {
  const good = evaluateLiveCoach(frames(12))
  const warning = evaluateLiveCoach(frames(12, { forwardFacing: false }))
  const first = stabilizeCoachState(good, warning, null, 1000)
  const early = stabilizeCoachState(
    good,
    warning,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.fastTransitionHoldMs - 1
  )
  const warned = stabilizeCoachState(
    good,
    warning,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.fastTransitionHoldMs
  )

  assert.equal(early.state.tone, "good")
  assert.equal(warned.state.tone, "warning")
})

test("a different fast warning restarts the transition hold", () => {
  const good = evaluateLiveCoach(frames(12))
  const posture = evaluateLiveCoach(frames(2, { shoulderTilt: 0.3 }))
  const gesture = evaluateLiveCoach(frames(2, { handMovement: 0.5 }))
  const first = stabilizeCoachState(good, posture, null, 1000)
  const switched = stabilizeCoachState(
    good,
    gesture,
    first.pendingTransition,
    1000 + LIVE_COACH_CONFIG.fastTransitionHoldMs
  )
  const warned = stabilizeCoachState(
    good,
    gesture,
    switched.pendingTransition,
    1000 + LIVE_COACH_CONFIG.fastTransitionHoldMs * 2
  )

  assert.equal(switched.state.tone, "good")
  assert.equal(switched.pendingTransition.key, "gesture")
  assert.equal(warned.state.key, "gesture")
  assert.equal(warned.state.tone, "warning")
})

test("metrics preserve no-hand as neutral data instead of a posture failure", () => {
  const metrics = aggregateLiveFrames(frames(12, { handDetected: false, handMovement: 0 }))
  const result = evaluateLiveCoach(frames(12, { handDetected: false, handMovement: 0 }))

  assert.equal(metrics.handDetectionRate, 0)
  assert.equal(result.tone, "good")
})

test("idle state does not pretend analysis has started", () => {
  const idle = createIdleCoachState()

  assert.equal(idle.tone, "idle")
  assert.equal(idle.confidence, 0)
})

test("session summary converts sustained behavior into bounded scores", () => {
  const input = [
    ...frames(12),
    ...frames(12, {
      forwardFacing: false,
      headTilt: 0.25,
      faceTouching: true,
      handMovement: 0.4,
    }),
  ]
  const summary = summarizeLiveCoachSession(input)

  assert.ok(summary)
  assert.ok(summary.overallScore >= 35 && summary.overallScore <= 95)
  assert.ok(summary.gazeScore < 95)
  assert.ok(summary.postureScore < 95)
  assert.ok(summary.gestureScore < 95)
  assert.equal(summary.poseDetectionRate, 1)
  assert.equal(summary.handDetectionRate, 1)
  assert.equal(summary.analysisVersion, "live-coach-v1")
})

test("one head tracking spike cannot trigger a posture warning", () => {
  const input = frames(12)
  input[6].headTilt = 0.5
  const result = evaluateLiveCoach(input)
  assert.equal(result.tone, "good")
})

test("large sustained hand movements lower the live gesture score", () => {
  const calm = summarizeLiveCoachSession(frames(24))
  const largeGestures = summarizeLiveCoachSession(frames(24, { handMovement: 0.5 }))

  assert.ok(calm)
  assert.ok(largeGestures)
  assert.ok(largeGestures.gestureScore < calm.gestureScore)
})

test("a detected posture or gesture caution cannot produce a perfect session score", () => {
  const postureFrames = frames(24)
  postureFrames[8] = { ...postureFrames[8], shoulderTilt: 0.16 }
  const gestureFrames = frames(24)
  gestureFrames[8] = { ...gestureFrames[8], handMovement: 0.24 }

  assert.ok(summarizeLiveCoachSession(postureFrames).postureScore < 100)
  assert.ok(summarizeLiveCoachSession(gestureFrames).gestureScore < 100)
})

test("session summary ignores an interview with too few analyzed frames", () => {
  assert.equal(summarizeLiveCoachSession(frames(3)), null)
})

test("duplicate timestamps and busy inference never start another analysis", () => {
  assert.equal(
    shouldAnalyzeLiveFrame({ isAnalyzing: true, currentTime: 5, lastAnalyzedTime: 4.9 }),
    "busy"
  )
  assert.equal(
    shouldAnalyzeLiveFrame({ isAnalyzing: false, currentTime: 5, lastAnalyzedTime: 5 }),
    "duplicate"
  )
  assert.equal(
    shouldAnalyzeLiveFrame({ isAnalyzing: false, currentTime: 5.1, lastAnalyzedTime: 5 }),
    "analyze"
  )
})

test("pose and hand work is distributed across face analysis ticks", () => {
  assert.equal(shouldRunLiveTask(1, 2), false)
  assert.equal(shouldRunLiveTask(2, 2), true)
  assert.equal(shouldRunLiveTask(2, 3), false)
  assert.equal(shouldRunLiveTask(3, 3), true)
})

test("distinct behavior feedback is not hidden by the cooldown", () => {
  const warning = evaluateLiveCoach(frames(12, { forwardFacing: false }))
  const posture = evaluateLiveCoach(frames(12, { shoulderTilt: 0.3 }))
  const good = evaluateLiveCoach(frames(12))

  assert.equal(
    shouldPublishLiveCoachState({
      previous: warning,
      next: posture,
      nowMs: 2000,
      lastPublishedAt: 1500,
      lastFeedbackAt: 1000,
      uiIntervalMs: 300,
    }),
    true
  )
  assert.equal(
    shouldPublishLiveCoachState({
      previous: warning,
      next: good,
      nowMs: 2000,
      lastPublishedAt: 1500,
      lastFeedbackAt: 1000,
      uiIntervalMs: 300,
    }),
    true
  )
})

test("a caution state escalates to warning without waiting for the cooldown", () => {
  const caution = evaluateLiveCoach(frames(12, { shoulderTilt: 0.17 }))
  const warning = evaluateLiveCoach(frames(12, { shoulderTilt: 0.3 }))

  assert.equal(
    shouldPublishLiveCoachState({
      previous: caution,
      next: warning,
      nowMs: 1200,
      lastPublishedAt: 1100,
      lastFeedbackAt: 1000,
      uiIntervalMs: 300,
    }),
    true
  )
})
