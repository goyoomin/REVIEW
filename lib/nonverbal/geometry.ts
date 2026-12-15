export type ImageDimensions = { width: number; height: number };
type Point = { x: number; y: number };

// MediaPipe x/y are normalized by different axes. Express both in image-width
// units before mixing them. Omitted dimensions retain the legacy square-input
// contract for callers supplying synthetic coordinates; video callers pass size.
export function imageYScale(dimensions?: ImageDimensions): number {
  if (!dimensions) return 1;
  if (!Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height) ||
    dimensions.width <= 0 || dimensions.height <= 0) {
    throw new RangeError("Nonverbal geometry requires positive image dimensions");
  }
  return dimensions.height / dimensions.width;
}

export function landmarkDistance(a: Point, b: Point, yScale = 1): number {
  return Math.hypot(a.x - b.x, (a.y - b.y) * yScale);
}
