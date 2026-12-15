export type CameraReadinessIssue = "face" | "pose" | "centering" | "lighting";

export type CameraReadinessSample = {
  timestampMs: number;
  faceDetected: boolean;
  poseDetected: boolean;
  centered: boolean;
  brightness: number | null;
};

export type CameraReadinessState = {
  status: "checking" | "adjust" | "ready";
  issues: CameraReadinessIssue[];
  message: string;
};

export const CAMERA_READINESS_CONFIG = {
  minimumSamples: 3,
  sampleWindow: 5,
  minimumDetectionRate: 2 / 3,
  minimumBrightness: 48,
} as const;

export function createCheckingCameraReadiness(): CameraReadinessState {
  return {
    status: "checking",
    issues: [],
    message: "얼굴과 상체가 잘 보이는지 확인하고 있습니다.",
  };
}

export function trimCameraReadinessSamples(samples: CameraReadinessSample[]) {
  return samples.slice(-CAMERA_READINESS_CONFIG.sampleWindow);
}

export function evaluateCameraReadiness(
  samples: CameraReadinessSample[]
): CameraReadinessState {
  const recent = trimCameraReadinessSamples(samples);
  if (recent.length < CAMERA_READINESS_CONFIG.minimumSamples) {
    return createCheckingCameraReadiness();
  }

  const detectionRate = (key: "faceDetected" | "poseDetected") =>
    recent.filter((sample) => sample[key]).length / recent.length;
  const brightnessSamples = recent
    .map((sample) => sample.brightness)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const averageBrightness =
    brightnessSamples.length > 0
      ? brightnessSamples.reduce((sum, value) => sum + value, 0) /
        brightnessSamples.length
      : null;
  const issues: CameraReadinessIssue[] = [];

  if (detectionRate("faceDetected") < CAMERA_READINESS_CONFIG.minimumDetectionRate) {
    issues.push("face");
  }
  if (detectionRate("poseDetected") < CAMERA_READINESS_CONFIG.minimumDetectionRate) {
    issues.push("pose");
  }
  if (!issues.includes("face") && !issues.includes("pose") &&
      (recent.filter((sample) => sample.centered).length / recent.length < CAMERA_READINESS_CONFIG.minimumDetectionRate ||
       recent.slice(-2).every((sample) => !sample.centered))) {
    issues.push("centering");
  }
  if (
    averageBrightness !== null &&
    averageBrightness < CAMERA_READINESS_CONFIG.minimumBrightness
  ) {
    issues.push("lighting");
  }

  if (issues.length === 0) {
    return {
      status: "ready",
      issues: [],
      message: "얼굴과 상체가 화면 중앙에 보여 분석 준비가 완료됐습니다.",
    };
  }

  const messages: string[] = [];
  if (issues.includes("face")) messages.push("얼굴을 화면 중앙에 맞춰주세요.");
  if (issues.includes("pose")) messages.push("어깨까지 보이도록 카메라를 조정해주세요.");
  if (issues.includes("centering")) messages.push("얼굴과 양쪽 어깨의 중심을 화면 가운데에 맞춰주세요.");
  if (issues.includes("lighting")) messages.push("얼굴 앞쪽을 조금 더 밝게 해주세요.");

  return {
    status: "adjust",
    issues,
    message: messages.join(" "),
  };
}
