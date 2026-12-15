import { isVisibleLandmark } from "./landmarks";

type Point = { x: number; y: number; visibility?: number; presence?: number };
export const CENTER_TOLERANCE = 0.1;

export function getFaceBounds(points: Point[] = []) {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) &&
    p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
  if (valid.length < 3) return null;
  const left = Math.min(...valid.map((p) => p.x));
  const right = Math.max(...valid.map((p) => p.x));
  const top = Math.min(...valid.map((p) => p.y));
  const bottom = Math.max(...valid.map((p) => p.y));
  if (right - left < 0.025 || bottom - top < 0.025) return null;
  return { left, right, top, bottom };
}

export function getCameraFraming(face: Point[] = [], pose: Point[] = []) {
  const bounds = getFaceBounds(face);
  const faceCenterX = bounds ? (bounds.left + bounds.right) / 2 : null;
  const shoulderCenterX = isVisibleLandmark(pose[11]) && isVisibleLandmark(pose[12])
    ? (pose[11].x + pose[12].x) / 2 : null;
  const centered = faceCenterX !== null && shoulderCenterX !== null &&
    Math.abs(faceCenterX - 0.5) < CENTER_TOLERANCE &&
    Math.abs(shoulderCenterX - 0.5) < CENTER_TOLERANCE;
  return { faceCenterX, shoulderCenterX, centered };
}

export function isHandNearHead(point: Point, bounds: NonNullable<ReturnType<typeof getFaceBounds>>) {
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  // Include temples and hair above the forehead without including the chest.
  return Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= bounds.left - width * 0.2 && point.x <= bounds.right + width * 0.2 &&
    point.y >= bounds.top - height * 0.35 && point.y <= bounds.bottom + height * 0.1;
}
