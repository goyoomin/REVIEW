// MediaPipe blendshapes describe visible movements, not emotion or eye contact.
// Thresholds are conservative application heuristics, not calibrated gaze angles.
export type EyeDirection = "center" | "side" | "up" | "down" | "closed" | "unknown";
export type FacialObservation = {
  eyeDirection: EyeDirection;
  expression: "neutral" | "smile" | "lip_press" | "brow_lower" | "mouth_open" | "unknown";
  eyesClosed: boolean | null;
  lipPressLevel?: number | null;
  smileLevel?: number | null;
  smileRetainThreshold?: number;
};
export type FacialObservationSummary = {
  version: "blendshape-observation-v1";
  totalSamples: number;
  eyeSamples: number;
  expressionSamples: number;
  centeredEyesRatio: number | null;
  eyesAwayRatio: number | null;
  smileRatio: number | null;
  lipPressRatio: number | null;
  browLowerRatio: number | null;
  blinkCount: number | null;
};
type Category = { categoryName?: string; score?: number };
type Frame = { timestampMs: number; faceDetected: boolean; facialObservation?: FacialObservation };
export const FACIAL_OBSERVATION_MIN_SAMPLES = 6;
export type SmileThresholds = { enterAverage: number; minimumEachSide: number; retainAverage: number };
export const LIVE_SMILE_THRESHOLDS: SmileThresholds = {
  enterAverage: 0.1,
  minimumEachSide: 0.025,
  retainAverage: 0.06,
} as const;

export function calibrateSmileThresholds(samples: Array<{ timestampMs: number; level: number | null }>, nowMs: number): SmileThresholds | null {
  const recent = [...new Map(samples.filter(sample => sample.timestampMs <= nowMs && nowMs - sample.timestampMs <= 1000 &&
    typeof sample.level === "number" && Number.isFinite(sample.level) && sample.level >= 0 && sample.level <= 1)
    .map(sample => [sample.timestampMs, sample])).values()];
  if (recent.length < 4 || Math.max(...recent.map(sample => sample.timestampMs)) - Math.min(...recent.map(sample => sample.timestampMs)) < 400) return null;
  const levels = recent.map(sample => sample.level as number).sort((a, b) => a - b);
  const median = (levels[Math.floor((levels.length - 1) / 2)] + levels[Math.floor(levels.length / 2)]) / 2;
  // A single labelled window cannot distinguish a constant resting response
  // from a smile. Ignore isolated extremes using the central half of samples.
  // Non-informative windows keep the default, rather than learning zero/noise.
  const trim = Math.max(1, Math.floor(levels.length * 0.25));
  const centralSpread = levels[levels.length - 1 - trim] - levels[trim];
  if (median < 0.025 || centralSpread < 0.01) return { ...LIVE_SMILE_THRESHOLDS };
  const enterAverage = Math.max(0.025, Math.min(LIVE_SMILE_THRESHOLDS.enterAverage, median * 0.55));
  return { enterAverage, minimumEachSide: Math.min(0.025, enterAverage * 0.15), retainAverage: enterAverage * 0.55 };
}

function safeSmileThresholds(value: SmileThresholds): SmileThresholds {
  return [value.enterAverage, value.minimumEachSide, value.retainAverage].every(n => Number.isFinite(n) && n > 0 && n <= 1) &&
    value.retainAverage < value.enterAverage && value.minimumEachSide <= value.enterAverage ? value : LIVE_SMILE_THRESHOLDS;
}
export const EYE_DIRECTION_LABELS: Record<EyeDirection, string> = {
  center: "화면·카메라 근처", side: "좌우 방향 추정", up: "위쪽 방향 추정",
  down: "아래쪽 방향 추정", closed: "눈 감김 관측", unknown: "눈 관측 부족",
};
export const EXPRESSION_LABELS: Record<FacialObservation["expression"], string> = {
  neutral: "중립", smile: "미소", lip_press: "입술 누르기", brow_lower: "눈썹 내림", mouth_open: "중립", unknown: "관측 부족",
};
export type FacialDisplay = { eyeDirection: EyeDirection; expression: FacialObservation["expression"] };

// Rebuild a small display state from the rolling window. Raw samples still feed
// session summaries and coaching; smoothing only affects the visible labels.
export function stableFacialDisplay(frames: Frame[]): FacialDisplay {
  const smooth = <T extends string>(read: (frame: Frame, current: T) => T | null, unknown: T, holdMs: number) => {
    let value = unknown, candidate: T | null = null, since = 0, samples = 0;
    let lastValid: number | null = null, lastFrame: number | null = null;
    for (const frame of frames) {
      if (lastFrame !== null && (frame.timestampMs <= lastFrame || frame.timestampMs - lastFrame > 500)) {
        value = unknown; candidate = null; lastValid = null;
      }
      const next = frame.faceDetected ? read(frame, value) : null;
      if (next === null) {
        candidate = null;
        if (lastValid === null || frame.timestampMs - lastValid >= 650) value = unknown;
      } else {
        lastValid = frame.timestampMs;
        if (next === value) candidate = null;
        else {
          if (candidate !== next) { candidate = next; since = frame.timestampMs; samples = 0; }
          samples++;
          if (samples >= 3 && frame.timestampMs - since >= holdMs) { value = next; candidate = null; }
        }
      }
      lastFrame = frame.timestampMs;
    }
    return value;
  };
  return {
    eyeDirection: smooth<EyeDirection>(frame => {
      const direction = frame.facialObservation?.eyeDirection;
      return direction && direction !== "unknown" && direction !== "closed" ? direction : null;
    }, "unknown", 350),
    expression: smooth<FacialObservation["expression"]>((frame, current) => {
      const expression = frame.facialObservation?.expression;
      if (!expression || expression === "unknown") return null;
      const rawRetain = frame.facialObservation?.smileRetainThreshold;
      const retain = typeof rawRetain === "number" && Number.isFinite(rawRetain) && rawRetain > 0 && rawRetain <= 1
        ? rawRetain : LIVE_SMILE_THRESHOLDS.retainAverage;
      const recentSmiles = frames.filter(sample => sample.faceDetected && sample.timestampMs <= frame.timestampMs &&
        frame.timestampMs - sample.timestampMs <= 500 && sample.facialObservation?.expression === "smile").length;
      // Talking is normal: mouth opening is only an internal exclusion for pressing.
      // Once a smile is visible, keep it through small coefficient fluctuations.
      if ((expression === "neutral" || expression === "mouth_open") && (current === "smile" || recentSmiles >= 2) &&
        (frame.facialObservation?.smileLevel ?? 0) >= retain) return "smile";
      return expression === "mouth_open" ? "neutral" : expression;
    }, "unknown", 200),
  };
}

export function extractFacialObservation(categories: Category[], faceDetected: boolean, smileThresholds: SmileThresholds = LIVE_SMILE_THRESHOLDS): FacialObservation {
  smileThresholds = safeSmileThresholds(smileThresholds);
  const unknown: FacialObservation = { eyeDirection: "unknown", expression: "unknown", eyesClosed: null };
  if (!faceDetected) return unknown;
  const scores = new Map(categories.map(item => [item.categoryName, item.score]));
  const read = (name: string) => {
    const value = scores.get(name);
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
  };
  const names = ["eyeBlinkLeft", "eyeBlinkRight", "eyeLookInLeft", "eyeLookOutLeft", "eyeLookInRight", "eyeLookOutRight",
    "eyeLookUpLeft", "eyeLookUpRight", "eyeLookDownLeft", "eyeLookDownRight"];
  const eyes = names.map(read);
  let eyeDirection: EyeDirection = "unknown";
  let eyesClosed: boolean | null = null;
  if (eyes.every((value): value is number => value !== null)) {
    const [blinkL, blinkR, inL, outL, inR, outR, upL, upR, downL, downR] = eyes;
    eyesClosed = blinkL >= 0.52 && blinkR >= 0.52;
    if (blinkL >= 0.4 || blinkR >= 0.4) eyeDirection = "closed";
    else {
      // Anatomical left/right eyes use opposite in/out channels for a shared direction.
      const horizontalL = outL - inL, horizontalR = inR - outR;
      const verticalL = downL - upL, verticalR = downR - upR;
      // Use shared binocular evidence without demanding the same strong response
      // from both eyes. A modest preview glance (e.g. .35/.40) remains allowed.
      if ((verticalL + verticalR) / 2 > 0.42 && Math.min(verticalL, verticalR) > 0.25) eyeDirection = "down";
      else if (verticalL < -0.25 && verticalR < -0.25) eyeDirection = "up";
      else if (horizontalL * horizontalR > 0 && Math.min(Math.abs(horizontalL), Math.abs(horizontalR)) >= 0.08 &&
        Math.abs((horizontalL + horizontalR) / 2) >= 0.2 && Math.max(Math.abs(horizontalL), Math.abs(horizontalR)) >= 0.25) eyeDirection = "side";
      // Looking slightly below the lens to see the preview is expected usage.
      else if (Math.max(Math.abs(horizontalL), Math.abs(horizontalR)) < 0.2 &&
        Math.min(verticalL, verticalR) > -0.2 && Math.max(verticalL, verticalR) <= 0.5) eyeDirection = "center";
    }
  }
  const face = ["mouthSmileLeft", "mouthSmileRight", "mouthPressLeft", "mouthPressRight", "browDownLeft", "browDownRight", "jawOpen"].map(read);
  let expression: FacialObservation["expression"] = "unknown";
  let lipPressLevel: number | null = null;
  let smileLevel: number | null = null;
  if (face.every((value): value is number => value !== null)) {
    const [smileL, smileR, pressL, pressR, browL, browR, jaw] = face;
    const smile = (smileL + smileR) / 2;
    smileLevel = smile;
    lipPressLevel = (pressL + pressR) / 2;
    // Moderate bilateral pressing can be visible well below 0.5 per side.
    // Require both sides, a closed jaw, and stronger pressing than smiling.
    expression = pressL >= 0.2 && pressR >= 0.2 && lipPressLevel >= 0.3 && lipPressLevel > smile + 0.2 && jaw <= 0.25 ? "lip_press"
      : smile >= smileThresholds.enterAverage && Math.min(smileL, smileR) >= smileThresholds.minimumEachSide ? "smile"
      : browL > 0.5 && browR > 0.5 ? "brow_lower" : jaw > 0.25 ? "mouth_open" : "neutral";
  }
  return { eyeDirection, expression, eyesClosed, lipPressLevel, smileLevel, smileRetainThreshold: smileThresholds.retainAverage };
}

export function summarizeFacialObservations(frames: Frame[]): FacialObservationSummary {
  const visible = frames.filter(frame => frame.faceDetected && frame.facialObservation);
  const eyes = visible.filter(frame => ["center", "side", "up", "down"].includes(frame.facialObservation!.eyeDirection));
  const expressions = visible.filter(frame => frame.facialObservation!.expression !== "unknown");
  const ratio = (count: number, total: number) => total >= FACIAL_OBSERVATION_MIN_SAMPLES ? count / total : null;
  let blinkCount = 0;
  let closedAt: number | null = null;
  let wasOpen = false;
  let lastTimestamp: number | null = null;
  for (const frame of frames) {
    const closed = frame.faceDetected ? frame.facialObservation?.eyesClosed : null;
    if (lastTimestamp !== null && (frame.timestampMs <= lastTimestamp || frame.timestampMs - lastTimestamp > 500)) {
      closedAt = null; wasOpen = false;
    }
    if (closed === null || closed === undefined) { closedAt = null; wasOpen = false; }
    else if (closed) { if (wasOpen && closedAt === null) closedAt = frame.timestampMs; }
    else {
      if (closedAt !== null && frame.timestampMs - closedAt > 0 && frame.timestampMs - closedAt <= 800) blinkCount++;
      closedAt = null; wasOpen = true;
    }
    lastTimestamp = frame.timestampMs;
  }
  const blinkSamples = visible.filter(frame => typeof frame.facialObservation!.eyesClosed === "boolean").length;
  return {
    version: "blendshape-observation-v1", totalSamples: frames.length, eyeSamples: eyes.length, expressionSamples: expressions.length,
    centeredEyesRatio: ratio(eyes.filter(frame => frame.facialObservation!.eyeDirection === "center").length, eyes.length),
    eyesAwayRatio: ratio(eyes.filter(frame => frame.facialObservation!.eyeDirection !== "center").length, eyes.length),
    smileRatio: ratio(expressions.filter(frame => frame.facialObservation!.expression === "smile").length, expressions.length),
    lipPressRatio: ratio(expressions.filter(frame => frame.facialObservation!.expression === "lip_press").length, expressions.length),
    browLowerRatio: ratio(expressions.filter(frame => frame.facialObservation!.expression === "brow_lower").length, expressions.length),
    blinkCount: blinkSamples >= FACIAL_OBSERVATION_MIN_SAMPLES ? blinkCount : null,
  };
}

export function normalizeFacialObservationSummary(value: unknown): FacialObservationSummary | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.version !== "blendshape-observation-v1") return null;
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 10_000_000;
  if (!count(v.totalSamples) || !count(v.eyeSamples) || !count(v.expressionSamples) || v.eyeSamples > v.totalSamples || v.expressionSamples > v.totalSamples) return null;
  const ratio = (n: unknown, samples: number) => samples >= FACIAL_OBSERVATION_MIN_SAMPLES && typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
  return {
    version: "blendshape-observation-v1", totalSamples: v.totalSamples, eyeSamples: v.eyeSamples, expressionSamples: v.expressionSamples,
    centeredEyesRatio: ratio(v.centeredEyesRatio, v.eyeSamples), eyesAwayRatio: ratio(v.eyesAwayRatio, v.eyeSamples),
    smileRatio: ratio(v.smileRatio, v.expressionSamples), lipPressRatio: ratio(v.lipPressRatio, v.expressionSamples), browLowerRatio: ratio(v.browLowerRatio, v.expressionSamples),
    blinkCount: v.totalSamples >= FACIAL_OBSERVATION_MIN_SAMPLES && count(v.blinkCount) && v.blinkCount <= v.totalSamples ? v.blinkCount : null,
  };
}

export function facialObservationLines(value: unknown): string[] {
  const summary = normalizeFacialObservationSummary(value);
  if (!summary) return [];
  const percent = (ratio: number | null) => ratio === null ? "미측정" : `${Math.round(ratio * 100)}%`;
  return [
    `눈 움직임: 화면·카메라 근처 추정 ${percent(summary.centeredEyesRatio)}, 다른 방향 추정 ${percent(summary.eyesAwayRatio)} (유효 관측 ${summary.eyeSamples}개)`,
    `표정 움직임: 미소 ${percent(summary.smileRatio)}, 입술 누르기 ${percent(summary.lipPressRatio)}, 눈썹 내림 ${percent(summary.browLowerRatio)} (유효 관측 ${summary.expressionSamples}개)`,
    `관측된 눈 깜빡임 ${summary.blinkCount === null ? "미측정" : `${summary.blinkCount}회`} · 카메라 표본에서 확인한 횟수입니다.`,
  ];
}
