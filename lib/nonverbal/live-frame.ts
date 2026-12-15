import type { AnalyzerBundle } from "./browser-analyzer";
import type { LiveNonverbalFrame } from "./live-coach";
import { NONVERBAL_CONFIG } from "./constants";
import { isVisibleLandmark as isVisible, normalizedMovement } from "./landmarks";
import { CENTER_TOLERANCE, getCameraFraming, getFaceBounds, isHandNearHead } from "./framing";
import { extractFacialObservation, type SmileThresholds } from "./facial-observation";
import { imageYScale, landmarkDistance, type ImageDimensions } from "./geometry";

export type Point = {
  x: number;
  y: number;
  visibility?: number;
  presence?: number;
  timestampMs?: number;
  yScale?: number;
};

export function extractLiveFrame(
  faceResult: ReturnType<AnalyzerBundle["face"]["detectForVideo"]>,
  poseResult: ReturnType<AnalyzerBundle["pose"]["detectForVideo"]> | null,
  gestureResult: ReturnType<AnalyzerBundle["gesture"]["recognizeForVideo"]> | null,
  timestampMs: number,
  previousWristsRef: { current: { left: Point | null; right: Point | null } },
  smileThresholds?: SmileThresholds,
  dimensions?: ImageDimensions,
): LiveNonverbalFrame {
  const yScale = imageYScale(dimensions);
  const blendshapes = faceResult.faceBlendshapes?.[0]?.categories ?? [];
  const faceDetected =
    blendshapes.length > 0 || (faceResult.faceLandmarks?.[0]?.length ?? 0) > 0;
  const pose = poseResult?.landmarks?.[0] as Point[] | undefined;
  const poseDetected = Boolean(pose && [0, 7, 8, 11, 12].every((index) => isVisible(pose[index])));
  const gestureHandDetected = (gestureResult?.landmarks?.length ?? 0) > 0;

  let forwardFacing = false;
  let headYaw = 0;
  let headTilt = 0;
  let shoulderTilt = 0;
  let bodyOffset = 0;
  let slouching = false;
  let handMovement = 0;
  let faceTouching = false;
  let poseHandDetected = false;
  const headDetected = Boolean(pose && [0, 7, 8].every((index) => isVisible(pose[index])));
  if (headDetected && pose) {
    const earSpan = Math.max(0.04, Math.abs(pose[8].x - pose[7].x));
    headYaw = (pose[0].x - (pose[7].x + pose[8].x) / 2) / earSpan;
    headTilt = Math.abs(pose[7].y - pose[8].y) * yScale / earSpan;
    forwardFacing = Math.abs(headYaw) <= NONVERBAL_CONFIG.gaze.yawForwardThreshold;
  }

  if (poseDetected && pose) {
    const nose = pose[0];
    const leftEar = pose[7];
    const rightEar = pose[8];
    const leftShoulder = pose[11];
    const rightShoulder = pose[12];
    const leftWrist = pose[15];
    const rightWrist = pose[16];

    if (nose && leftEar && rightEar && leftShoulder && rightShoulder && leftWrist && rightWrist) {
      const shoulderWidth = Math.max(0.04, Math.abs(rightShoulder.x - leftShoulder.x));
      const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
      const shoulderMidY = (leftShoulder.y + rightShoulder.y) / 2;
      const earSpan = Math.max(0.04, Math.abs(rightEar.x - leftEar.x));
      const earMidX = (leftEar.x + rightEar.x) / 2;
      const yaw = (nose.x - earMidX) / earSpan;
      headYaw = yaw;
      headTilt = Math.abs(leftEar.y - rightEar.y) * yScale / earSpan;
      const headToShoulderRatio = (shoulderMidY - nose.y) * yScale / shoulderWidth;

      forwardFacing =
        Math.abs(yaw) <= NONVERBAL_CONFIG.gaze.yawForwardThreshold;
      shoulderTilt = Math.abs(leftShoulder.y - rightShoulder.y) * yScale / shoulderWidth;
      bodyOffset = Math.abs(shoulderMidX - 0.5) / shoulderWidth;
      slouching = headToShoulderRatio < 0.48;

      poseHandDetected =
        isVisible(leftWrist) || isVisible(rightWrist);

      const previous = previousWristsRef.current;
      const movements: number[] = [];
      if (isVisible(leftWrist) && previous?.left) {
        movements.push(
          normalizedMovement(leftWrist, previous.left, shoulderWidth, timestampMs, yScale)
        );
      }
      if (isVisible(rightWrist) && previous?.right) {
        movements.push(
          normalizedMovement(rightWrist, previous.right, shoulderWidth, timestampMs, yScale)
        );
      }
      handMovement =
        movements.length > 0
          ? Math.max(...movements)
          : 0;

      previousWristsRef.current = {
        left: isVisible(leftWrist) ? { x: leftWrist.x, y: leftWrist.y, timestampMs, yScale } : null,
        right: isVisible(rightWrist) ? { x: rightWrist.x, y: rightWrist.y, timestampMs, yScale } : null,
      };

      const touchDistance = NONVERBAL_CONFIG.gesture.selfTouchDistanceRatio * shoulderWidth;
      const wristTouching =
        (isVisible(leftWrist) && landmarkDistance(leftWrist, nose, yScale) <= touchDistance) ||
        (isVisible(rightWrist) && landmarkDistance(rightWrist, nose, yScale) <= touchDistance);
      const gestureTouching = (gestureResult?.landmarks ?? []).some((hand) =>
        hand.some(
          (point) =>
            landmarkDistance(point, nose, yScale) <=
            Math.max(touchDistance, earSpan * 0.72)
        )
      );
      faceTouching = wristTouching || gestureTouching;
    }
  }

  if (!poseDetected) previousWristsRef.current = { left: null, right: null };

  const faceBounds = getFaceBounds(faceResult.faceLandmarks?.[0]);
  if (faceBounds) {
    const hands = gestureResult?.landmarks ?? [];
    const wrists = [pose?.[15], pose?.[16]].filter((point): point is Point => isVisible(point));
    poseHandDetected ||= wrists.length > 0;
    faceTouching ||= wrists.some((point) => isHandNearHead(point, faceBounds)) ||
      hands.some((hand) => hand.some((point) => isHandNearHead(point, faceBounds)));
  }
  const framing = getCameraFraming(faceResult.faceLandmarks?.[0], pose);
  const centerOffsets = [framing.faceCenterX, framing.shoulderCenterX]
    .filter((value): value is number => value !== null).map((value) => Math.abs(value - 0.5));
  // Use screen-relative centering as well as shoulder-relative posture so a
  // close-up participant cannot hide a large horizontal offset.
  bodyOffset = Math.max(bodyOffset, ...centerOffsets.map((offset) => offset / CENTER_TOLERANCE * 0.2));

  const smileLevel =
    (getBlendshapeScore(blendshapes, "mouthSmileLeft") +
      getBlendshapeScore(blendshapes, "mouthSmileRight")) /
    2;
  const eyeWide =
    (getBlendshapeScore(blendshapes, "eyeWideLeft") +
      getBlendshapeScore(blendshapes, "eyeWideRight")) /
    2;
  const mouthPress =
    (getBlendshapeScore(blendshapes, "mouthPressLeft") +
      getBlendshapeScore(blendshapes, "mouthPressRight")) /
    2;
  const tensionLevel =
    getBlendshapeScore(blendshapes, "browInnerUp") *
      NONVERBAL_CONFIG.expression.tensionWeight.browInnerUp +
    eyeWide * NONVERBAL_CONFIG.expression.tensionWeight.eyeWide +
    getBlendshapeScore(blendshapes, "jawOpen") *
      NONVERBAL_CONFIG.expression.tensionWeight.jawOpen +
    mouthPress * NONVERBAL_CONFIG.expression.tensionWeight.mouthPress;

  return {
    timestampMs,
    faceDetected,
    headDetected,
    poseDetected,
    handDetected: gestureHandDetected || poseHandDetected,
    forwardFacing,
    headYaw,
    headTilt,
    shoulderTilt,
    bodyOffset,
    slouching,
    tensionLevel,
    smileLevel,
    handMovement,
    faceTouching,
    facialObservation: extractFacialObservation(blendshapes, faceDetected, smileThresholds),
  };
}

function getBlendshapeScore(
  categories: Array<{ categoryName?: string; score?: number }>,
  name: string
) {
  const score = categories.find((category) => category.categoryName === name)?.score;
  return typeof score === "number" && Number.isFinite(score) ? score : 0;
}

