const test = require("node:test")
const assert = require("node:assert/strict")
require("./helpers/ts-support")()
const {
  createIdleCoachState, evaluateResponsiveLiveCoach, stabilizeCoachState,
  shouldPublishLiveCoachState, trimLiveFrames,
} = require("../lib/nonverbal/live-coach.ts")

function frame(timestampMs, overrides = {}) {
  return { timestampMs, faceDetected: true, poseDetected: true, handDetected: true,
    forwardFacing: true, headYaw: 0, headTilt: 0.02, shoulderTilt: 0.03,
    bodyOffset: 0.04, slouching: false, tensionLevel: 0, smileLevel: 0,
    handMovement: 0, faceTouching: false, ...overrides }
}

function pipeline() {
  let frames = [], current = createIdleCoachState(), published = current
  let pending = null, lastPublishedAt = 0, lastFeedbackAt = null, tracked = false
  return (sample) => {
    frames = trimLiveFrames([...frames, sample], sample.timestampMs)
    tracked ||= sample.faceDetected
    const candidate = evaluateResponsiveLiveCoach(frames, tracked)
    if (!candidate) { pending = null; return published }
    const stabilized = stabilizeCoachState(current, candidate, pending, sample.timestampMs, true)
    current = stabilized.state; pending = stabilized.pendingTransition
    if (shouldPublishLiveCoachState({ previous: published, next: current,
      nowMs: sample.timestampMs, lastPublishedAt, lastFeedbackAt, uiIntervalMs: 150 })) {
      published = current; lastPublishedAt = sample.timestampMs
      if (current.tone === "warning" || current.tone === "caution") lastFeedbackAt = sample.timestampMs
    }
    return published
  }
}

const cases = [
  ["head tilt", { headTilt: 0.3 }, "posture"],
  ["shoulder tilt", { shoulderTilt: 0.3 }, "posture"],
  ["body off-center", { bodyOffset: 0.4 }, "posture"],
  ["slouch", { slouching: true }, "posture"],
  ["face touch", { faceTouching: true }, "face_touch"],
  ["large hand movement", { handMovement: 0.5 }, "gesture"],
  ["looking away", { forwardFacing: false }, "focus"],
  ["leaving camera", { faceDetected: false, poseDetected: false, handDetected: false }, "face"],
]
for (const [name, change, key] of cases.filter(([, , key]) => key !== "posture")) {
  test(`${name} reaches the published warning within 200 ms at 5–12.5 analysis FPS`, () => {
    for (const interval of [80, 100, 200]) {
      const run = pipeline()
      for (let time = 0; time < 2400; time += interval) run(frame(time))
      let latency = Infinity
      for (let time = 2400; time <= 3200; time += interval) {
        const state = run(frame(time, change))
        if (state.key === key && state.tone === "warning") { latency = time - 2400; break }
      }
      assert.ok(latency <= 200, `${name}, ${interval} ms sampling: ${latency} ms latency`)
    }
  })
}

test("mild posture differences and brief movements do not produce live corrections", () => {
  const run = pipeline();
  for (let time = 0; time <= 4000; time += 100) {
    const state = run(frame(time, { headTilt: 0.15, shoulderTilt: 0.17, bodyOffset: 0.24 }));
    if (time >= 200) assert.equal(state.tone, "good");
  }
  for (let time = 4100; time < 4600; time += 100) assert.equal(run(frame(time, { headTilt: 0.35 })).tone, "good");
  assert.equal(run(frame(4600)).tone, "good");
});

test("clear posture issues require sustained evidence before a warning at different frame rates", () => {
  for (const [change, requiredMs] of [
    [{ headTilt: 0.35 }, 1400], [{ shoulderTilt: 0.36 }, 1400], [{ bodyOffset: 0.5 }, 1400], [{ slouching: true }, 1800],
  ]) {
    for (const interval of [80, 100, 200]) {
      const run = pipeline();
      for (let time = 0; time < 2400; time += interval) run(frame(time));
      let latency = Infinity;
      for (let time = 2400; time <= 4800; time += interval) {
        const state = run(frame(time, change));
        if (state.key === "posture" && state.tone === "warning") { latency = time - 2400; break; }
      }
      assert.ok(latency >= requiredMs && latency <= requiredMs + 400, `${JSON.stringify(change)}, ${interval} ms: ${latency}`);
    }
  }
});

test("being off-center is described as framing rather than a tilted posture", () => {
  const run = pipeline();
  let result;
  for (let time = 0; time <= 1700; time += 100) result = run(frame(time, { bodyOffset: 0.35 }));
  assert.equal(result.label, "화면 위치 확인");
  assert.doesNotMatch(result.message, /기울|상체를 세우/);
});

test("a single erroneous frame never flashes a behavior warning", () => {
  for (const [, change] of cases) {
    const run = pipeline()
    for (let time = 0; time < 1000; time += 100) run(frame(time))
    assert.equal(run(frame(1000, change)).tone, "good")
    assert.equal(run(frame(1100)).tone, "good")
    assert.equal(run(frame(1200)).tone, "good")
  }
})

test("prolonged camera exit stays visible and recovers in under one second", () => {
  const run = pipeline()
  for (let time = 0; time < 1000; time += 100) run(frame(time))
  for (let time = 1000; time < 6000; time += 100) {
    const state = run(frame(time, { faceDetected: false, poseDetected: false }))
    if (time >= 1300) assert.equal(state.key, "face")
  }
  let state
  for (let time = 6000; time <= 6800; time += 100) state = run(frame(time))
  assert.equal(state.tone, "good")
})

test("initial missing detections stay unknown and stale or duplicate frames are excluded", () => {
  const missing = { faceDetected: false, poseDetected: false }
  assert.equal(evaluateResponsiveLiveCoach([frame(0, missing), frame(100, missing)]).tone, "unknown")
  assert.equal(evaluateResponsiveLiveCoach([frame(0), frame(0)]), null)
  assert.equal(evaluateResponsiveLiveCoach([frame(0), frame(2000)]), null)
})

test("warning escalation and additional correction text bypass publication cooldown", () => {
  const previous = { ...createIdleCoachState(), key: "posture", tone: "caution" }
  for (const next of [{ ...previous, tone: "warning" }, { ...previous, message: "Additional hand correction" }]) {
    assert.equal(shouldPublishLiveCoachState({ previous, next, nowMs: 1100,
      lastPublishedAt: 1000, lastFeedbackAt: 1000, uiIntervalMs: 150 }), true)
  }
})

test("switching pending problems does not inherit another problem's hold timer", () => {
  const current = { ...createIdleCoachState(), key: "steady", tone: "good" }
  const pending = { ...current, key: "posture", tone: "warning" }
  const next = { ...pending, key: "gesture" }
  const result = stabilizeCoachState(current, next, { key: pending.key, tone: pending.tone, sinceMs: 1000 }, 1500)
  assert.equal(result.state, current)
  assert.equal(result.pendingTransition.sinceMs, 1500)
})
