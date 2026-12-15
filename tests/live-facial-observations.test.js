const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/ts-support')();
const { extractFacialObservation: extract, summarizeFacialObservations: summarize, normalizeFacialObservationSummary: normalize, stableFacialDisplay } = require('../lib/nonverbal/facial-observation.ts');
const { calibrateSmileThresholds, LIVE_SMILE_THRESHOLDS } = require('../lib/nonverbal/facial-observation.ts');
const { extractLiveFrame } = require('../lib/nonverbal/live-frame.ts');
const { evaluateResponsiveLiveCoach: coach, summarizeLiveCoachSession, createIdleCoachState, stabilizeCoachState, trimLiveFrames } = require('../lib/nonverbal/live-coach.ts');
const { normalizeNonverbalSummary, mergeLiveCoachSummary } = require('../lib/nonverbal/metrics.ts');
const Model = require('../lib/models/NonverbalAnalysis.ts').default;
const names = ['eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookInRight', 'eyeLookOutRight',
  'eyeLookUpLeft', 'eyeLookUpRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthPressLeft', 'mouthPressRight', 'browDownLeft', 'browDownRight', 'jawOpen'];
const categories = (values = {}) => names.map(categoryName => ({ categoryName, score: values[categoryName] ?? 0 }));
const observation = (values = {}) => extract(categories(values), true);
const frame = (timestampMs, facialObservation = observation(), overrides = {}) => ({ timestampMs, faceDetected: true, poseDetected: true, headDetected: true,
  handDetected: false, forwardFacing: true, headYaw: 0, headTilt: 0, shoulderTilt: 0, bodyOffset: 0,
  slouching: false, tensionLevel: 0, smileLevel: 0, handMovement: 0, faceTouching: false, facialObservation, ...overrides });
const frames = (value = observation(), count = 24) => Array.from({ length: count }, (_, i) => frame(i * 100, value));
const sideways = { eyeLookOutLeft: 0.7, eyeLookInRight: 0.7 };

test('unequal left/right eye responses detect horizontal gaze symmetrically', () => {
  for (const values of [
    { eyeLookOutLeft: 0.55, eyeLookInRight: 0.12 },
    { eyeLookInLeft: 0.12, eyeLookOutRight: 0.55 },
    { eyeLookOutLeft: 0.12, eyeLookInRight: 0.55 },
    { eyeLookInLeft: 0.55, eyeLookOutRight: 0.12 },
  ]) assert.equal(observation(values).eyeDirection, 'side');
  assert.equal(observation({ eyeLookOutLeft: 0.7 }).eyeDirection, 'unknown');
  assert.equal(observation({ eyeLookOutLeft: 0.6, eyeLookOutRight: 0.6 }).eyeDirection, 'unknown', 'opposite directions are not shared gaze');
});
test('left and right horizontal gaze reach the published coaching state within 600ms', () => {
  for (const interval of [80, 100, 200]) {
    for (const values of [{ eyeLookOutLeft: 0.55, eyeLookInRight: 0.12 }, { eyeLookInLeft: 0.12, eyeLookOutRight: 0.55 }]) {
      let recent = [], state = createIdleCoachState(), pending = null;
      const start = 12 * interval;
      let latency = Infinity;
      for (let t = 0; t <= start + 1000; t += interval) {
        recent = trimLiveFrames([...recent, frame(t, t >= start ? observation(values) : observation())], t);
        const next = coach(recent);
        if (next) {
          const result = stabilizeCoachState(state, next, pending, t, true);
          state = result.state; pending = result.pendingTransition;
        }
        if (t >= start && state.key === 'eye_direction') { latency = t - start; break; }
      }
      assert.ok(latency >= 450 && latency <= 600, `${interval}ms sample interval: ${latency}ms`);
    }
  }
  assert.equal(coach(frames(observation(sideways), 4)).key, 'steady', 'a 300ms glance is allowed');
});

test('personal smile calibration uses recent independent coefficient samples without changing defaults', () => {
  const samples = [0.04, 0.05, 0.06, 0.08, 0.07, 0.09].map((level, i) => ({ timestampMs: i * 180, level }));
  const profile = calibrateSmileThresholds(samples, 1000);
  assert.ok(profile.enterAverage < LIVE_SMILE_THRESHOLDS.enterAverage);
  const data = categories({ mouthSmileLeft: 0.04, mouthSmileRight: 0.06, jawOpen: 0.5 });
  assert.notEqual(extract(data, true).expression, 'smile');
  const personalized = extract(data, true, profile);
  assert.equal(personalized.expression, 'smile');
  assert.equal(coach(frames(personalized)).metrics.facialDisplay.expression, 'smile');
  assert.equal(LIVE_SMILE_THRESHOLDS.enterAverage, 0.1);
  assert.equal(extract(data, false, profile).expression, 'unknown');
});
test('stale, missing, duplicate or insufficient calibration samples cannot set sensitivity', () => {
  const samples = Array.from({ length: 6 }, (_, i) => ({ timestampMs: i * 180, level: 0.05 }));
  assert.equal(calibrateSmileThresholds(samples, 3000), null);
  assert.equal(calibrateSmileThresholds(samples.slice(0, 2), 1000), null);
  assert.equal(calibrateSmileThresholds(samples.map(s => ({ ...s, level: null })), 1000), null);
  assert.deepEqual(calibrateSmileThresholds(samples.map(s => ({ ...s, level: 0.002 })), 1000), LIVE_SMILE_THRESHOLDS);
  const zeroProfile = calibrateSmileThresholds(samples.map(s => ({ ...s, level: 0 })), 1000);
  assert.deepEqual(zeroProfile, LIVE_SMILE_THRESHOLDS, 'zero signal must not change sensitivity');
  assert.equal(extract(categories(), true, zeroProfile).expression, 'neutral');
  assert.equal(calibrateSmileThresholds(samples.map(s => ({ ...s, timestampMs: 900 })), 1000), null);
});
test('a weak smile does not need three perfectly consecutive above-threshold samples', () => {
  const input = frames(observation(), 6);
  for (let i = 6; i < 14; i++) {
    input.push(frame(i * 100, observation({ mouthSmileLeft: i % 2 ? 0.07 : 0.11, mouthSmileRight: i % 2 ? 0.07 : 0.11 })));
  }
  assert.equal(stableFacialDisplay(input).expression, 'smile');
});

test('binocular eye movements distinguish side/up/down from a forward head', () => {
  assert.equal(observation().eyeDirection, 'center');
  assert.equal(observation(sideways).eyeDirection, 'side');
  assert.equal(observation({ eyeLookInLeft: 0.7, eyeLookOutRight: 0.7 }).eyeDirection, 'side');
  assert.equal(observation({ eyeLookDownLeft: 0.7, eyeLookDownRight: 0.7 }).eyeDirection, 'down');
  assert.equal(observation({ eyeLookUpLeft: 0.7, eyeLookUpRight: 0.7 }).eyeDirection, 'up');
  assert.equal(observation({ eyeLookOutLeft: 0.7 }).eyeDirection, 'unknown');
});
test('missing, invalid, partial, and undetected eye data never become forward gaze', () => {
  for (const data of [[], categories().slice(2), categories({ eyeLookInLeft: NaN }), categories({ eyeLookInLeft: 2 })]) {
    assert.equal(extract(data, true).eyeDirection, 'unknown');
  }
  assert.equal(extract(categories(), false).expression, 'unknown');
  assert.equal(observation({ eyeBlinkLeft: 0.7, eyeBlinkRight: 0.7, ...sideways }).eyeDirection, 'closed');
});
test('visible expressions do not label emotion and speech is not lip pressing', () => {
  assert.equal(observation().expression, 'neutral');
  assert.equal(observation({ mouthSmileLeft: 0.7, mouthSmileRight: 0.7 }).expression, 'smile');
  assert.equal(observation({ mouthSmileLeft: 0.7, mouthSmileRight: 0.7, jawOpen: 0.7 }).expression, 'smile');
  assert.equal(observation({ mouthPressLeft: 0.7, mouthPressRight: 0.7 }).expression, 'lip_press');
  assert.equal(observation({ mouthPressLeft: 0.28, mouthPressRight: 0.36 }).expression, 'lip_press');
  assert.notEqual(observation({ mouthPressLeft: 0.8, mouthPressRight: 0.05 }).expression, 'lip_press');
  assert.equal(observation({ mouthPressLeft: 0.7, mouthPressRight: 0.7, jawOpen: 0.7 }).expression, 'mouth_open');
  assert.equal(observation({ browDownLeft: 0.7, browDownRight: 0.7 }).expression, 'brow_lower');
});
test('a gentle smile appears and persists through natural variation while talking', () => {
  const gentle = observation({ mouthSmileLeft: 0.09, mouthSmileRight: 0.13, jawOpen: 0.5 });
  assert.equal(gentle.expression, 'smile');
  assert.equal(coach(frames(gentle)).metrics.facialDisplay.expression, 'smile');
  const input = frames(gentle, 8);
  for (let i = 8; i < 16; i++) input.push(frame(i * 100, observation({ mouthSmileLeft: 0.06, mouthSmileRight: 0.08, jawOpen: 0.5 })));
  assert.equal(stableFacialDisplay(input).expression, 'smile');
  for (let i = 16; i < 21; i++) input.push(frame(i * 100, observation({ jawOpen: 0.5 })));
  assert.equal(stableFacialDisplay(input).expression, 'neutral');
  assert.notEqual(observation({ mouthSmileLeft: 0.4 }).expression, 'smile', 'a one-sided spike is insufficient');
  assert.notEqual(observation({ mouthSmileLeft: 0.04, mouthSmileRight: 0.05 }).expression, 'smile', 'tiny resting coefficients stay neutral');
  assert.equal(observation({ mouthSmileLeft: 0.17, mouthSmileRight: 0.04 }).expression, 'smile', 'a naturally asymmetric slight smile is allowed');
});
test('checking the preview below the lens is tolerated, while a prolonged clear downward look is coached', () => {
  const preview = observation({ eyeLookDownLeft: 0.35, eyeLookDownRight: 0.4 });
  assert.equal(preview.eyeDirection, 'center');
  assert.equal(coach(frames(preview)).key, 'steady');
  assert.equal(summarize(frames(preview)).eyesAwayRatio, 0);
  const down = observation({ eyeLookDownLeft: 0.75, eyeLookDownRight: 0.7 });
  assert.equal(down.eyeDirection, 'down');
  assert.equal(coach(frames(down, 14)).key, 'steady', 'a short look at feedback is allowed');
  assert.equal(coach(frames(down, 21)).key, 'eye_direction');
});
test('unequal binocular downward signals are detected without flagging a mild preview glance', () => {
  const down = observation({ eyeLookDownLeft: 0.58, eyeLookDownRight: 0.36 });
  assert.equal(down.eyeDirection, 'down');
  assert.equal(coach(frames(down)).key, 'eye_direction');
  assert.equal(observation({ eyeLookDownLeft: 0.35, eyeLookDownRight: 0.4 }).eyeDirection, 'center');
  assert.notEqual(observation({ eyeLookDownLeft: 0.8, eyeLookDownRight: 0.1 }).eyeDirection, 'down');
});
test('normal blinks no longer prevent prolonged downward feedback, but recovery and lost tracking do', () => {
  const down = observation({ eyeLookDownLeft: 0.7, eyeLookDownRight: 0.7 });
  const closed = observation({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.8 });
  const input = frames(down);
  input[8].facialObservation = closed;
  input[9].facialObservation = closed;
  input[16].facialObservation = closed;
  assert.equal(coach(input).key, 'eye_direction');
  input[23].facialObservation = observation();
  assert.notEqual(coach(input).key, 'eye_direction', 'returning to preview clears the pending down warning');
  input[23].facialObservation = down;
  for (let i = 17; i <= 21; i++) input[i].facialObservation = closed;
  assert.notEqual(coach(input).key, 'eye_direction', 'long closures cannot be claimed as downward gaze');
  const missing = frames(down);
  missing[15].faceDetected = false;
  assert.notEqual(coach(missing).key, 'eye_direction');
});
test('visible eye label ignores isolated changes, short blinks and threshold chatter', () => {
  const input = frames(observation(), 8);
  for (let i = 8; i < 20; i++) input.push(frame(i * 100, i % 2 ? observation() : observation(sideways)));
  assert.equal(stableFacialDisplay(input).eyeDirection, 'center');
  input.push(frame(2000, observation({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.8 })));
  assert.equal(stableFacialDisplay(input).eyeDirection, 'center');
});
test('visible labels follow sustained changes and clear after tracking loss', () => {
  const input = frames(observation(), 8);
  for (let i = 8; i <= 12; i++) input.push(frame(i * 100, observation(sideways)));
  assert.equal(stableFacialDisplay(input).eyeDirection, 'side');
  for (let i = 13; i <= 15; i++) input.push(frame(i * 100, observation({ jawOpen: 0.7 })));
  assert.equal(stableFacialDisplay(input).expression, 'neutral');
  for (let i = 16; i <= 24; i++) input.push(frame(i * 100, extract([], false), { faceDetected: false }));
  assert.equal(stableFacialDisplay(input).eyeDirection, 'unknown');
  assert.equal(stableFacialDisplay(input).expression, 'unknown');
  assert.equal(stableFacialDisplay([frame(0), frame(100), frame(1500)]).eyeDirection, 'unknown');
});
test('moderate lip pressing reaches the real display and coaching pipeline', () => {
  const input = frames(observation({ mouthPressLeft: 0.28, mouthPressRight: 0.36 }));
  const result = coach(input);
  assert.equal(result.metrics.facialDisplay.expression, 'lip_press');
  assert.equal(result.key, 'expression');
  assert.equal(coach(frames(observation({ jawOpen: 0.7 }))).metrics.facialDisplay.expression, 'neutral');
});
test('sustained eye movement prompts coaching; brief glances, blinks, and unknown frames do not', () => {
  assert.equal(coach(frames(observation(sideways))).key, 'eye_direction');
  assert.equal(coach([...frames(), frame(2400, observation(sideways)), frame(2500, observation(sideways))]).key, 'steady');
  assert.equal(coach(frames(observation({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.8 }))).key, 'steady');
  assert.equal(coach(frames(extract([], true))).key, 'steady');
  const interrupted = frames(observation(sideways)); interrupted[20].facialObservation = extract([], true);
  assert.equal(coach(interrupted).key, 'eye_direction');
  assert.notEqual(coach([frame(0, observation(sideways)), ...frames(observation(sideways), 4).map((f, i) => ({ ...f, timestampMs: 1600 + i * 100 }))]).key, 'eye_direction');
});
test('sideways and upward gaze feedback survives short blinks and temporary uncertainty', () => {
  const closed = observation({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.8 });
  for (const away of [observation(sideways), observation({ eyeLookUpLeft: 0.7, eyeLookUpRight: 0.7 })]) {
    const input = frames(away, 17);
    input[5].facialObservation = closed;
    input[6].facialObservation = closed;
    input[11].facialObservation = extract([], true);
    assert.equal(coach(input).key, 'eye_direction');
    input[16].facialObservation = observation();
    assert.notEqual(coach(input).key, 'eye_direction');
    input[16].facialObservation = away;
    for (let i = 10; i <= 14; i++) input[i].facialObservation = extract([], true);
    assert.notEqual(coach(input).key, 'eye_direction');
  }
});
test('usable eye observations do not depend on unrelated head or shoulder tracking', () => {
  const input = frames(observation(sideways)).map(f => ({ ...f, headDetected: false, poseDetected: false, forwardFacing: false }));
  assert.equal(coach(input).key, 'eye_direction');
});
test('lip pressing must persist; neutral faces and speaking never trigger expression correction', () => {
  const press = observation({ mouthPressLeft: 0.8, mouthPressRight: 0.8 });
  assert.equal(coach(frames(press)).key, 'expression');
  assert.equal(coach(frames(press, 6)).key, 'steady');
  assert.equal(coach(frames()).tone, 'good');
  assert.equal(coach(frames(observation({ jawOpen: 0.8 }))).key, 'steady');
  assert.equal(coach(frames(press).map(f => ({ ...f, faceTouching: true, handDetected: true }))).key, 'face_touch');
});
test('valid samples form the denominator, missing data is unknown, and small samples stay unmeasured', () => {
  const input = [...frames(observation(), 6), ...frames(observation(sideways), 6), ...frames(extract([], true), 12)];
  const result = summarize(input);
  assert.equal(result.eyeSamples, 12); assert.equal(result.centeredEyesRatio, 0.5); assert.equal(result.eyesAwayRatio, 0.5);
  assert.equal(summarize(frames(observation(), 3)).centeredEyesRatio, null);
  assert.equal(summarize(frames(extract([], true))).smileRatio, null);
  assert.equal(summarize([]).blinkCount, null);
});
test('blink counting requires an observed open-close-open cycle without tracking gaps', () => {
  const closed = observation({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.8 });
  const input = frames(); input[5].facialObservation = closed; input[6].facialObservation = closed;
  assert.equal(summarize(input).blinkCount, 1);
  input[6].faceDetected = false;
  assert.equal(summarize(input).blinkCount, 0);
  const longClosure = frames(); for (let i = 4; i < 18; i++) longClosure[i].facialObservation = closed;
  assert.equal(summarize(longClosure).blinkCount, 0);
});
test('actual extraction, session summary, strict schema, JSON and normalization preserve observations', async () => {
  const input = frames().map(f => ({ ...extractLiveFrame({ faceBlendshapes: [{ categories: categories(sideways) }] }, null, null, f.timestampMs, { current: { left: null, right: null } }), forwardFacing: true }));
  assert.equal(input[0].facialObservation.eyeDirection, 'side');
  const live = summarizeLiveCoachSession(input);
  const video = normalizeNonverbalSummary({});
  const merged = mergeLiveCoachSummary(video, live);
  assert.equal(merged.liveFacialObservations.eyesAwayRatio, 1);
  assert.equal(merged.overallScore, video.overallScore, 'observations do not invent score availability');
  const doc = new Model({ fileName: 'test.webm', analysis: merged }); await doc.validate();
  const loaded = normalizeNonverbalSummary(JSON.parse(JSON.stringify(doc.toObject())).analysis);
  assert.deepEqual(loaded.liveFacialObservations, merged.liveFacialObservations);
  assert.deepEqual(normalizeNonverbalSummary(loaded).liveFacialObservations, merged.liveFacialObservations);
});
test('new observations do not change existing live scores or create historical measurements', () => {
  const calm = summarizeLiveCoachSession(frames());
  const smile = summarizeLiveCoachSession(frames(observation({ mouthSmileLeft: 0.9, mouthSmileRight: 0.9 })));
  for (const key of ['gazeScore', 'postureScore', 'gestureScore', 'overallScore']) assert.equal(calm[key], smile[key]);
  assert.equal(normalizeNonverbalSummary({}).liveFacialObservations, null);
  assert.equal(normalize({ version: 'other' }), null);
  const invalid = { ...summarize(frames()), eyeSamples: 9999 };
  assert.equal(normalize(invalid), null);
});
