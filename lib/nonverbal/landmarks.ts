import { NONVERBAL_CONFIG } from "./constants";
import { landmarkDistance } from "./geometry";

type Point = { x: number; y: number; visibility?: number; presence?: number; timestampMs?: number; yScale?: number };

export function isVisibleLandmark(point: Point | undefined): boolean {
  return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 &&
    (point.visibility ?? 0) >= NONVERBAL_CONFIG.quality.landmarkVisibility &&
    (point.presence ?? 1) >= NONVERBAL_CONFIG.quality.landmarkPresence);
}

// Displacement at a common 180 ms interval, independent of device/sampling FPS.
// Reacquisition after a long tracking gap must not count as a large gesture.
export function normalizedMovement(current: Point, previous: Point, width: number, nowMs: number, yScale = 1) {
  const elapsed = nowMs - (previous.timestampMs ?? nowMs);
  if (elapsed <= 0 || elapsed > 1000 || width <= 0 || (previous.yScale !== undefined && previous.yScale !== yScale)) return 0;
  return landmarkDistance(current, previous, yScale) / width * 180 / elapsed;
}
