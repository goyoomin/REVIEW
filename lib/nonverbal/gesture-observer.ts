import { getFaceBounds, isHandNearHead } from "./framing";
import { isVisibleLandmark, normalizedMovement } from "./landmarks";
import { imageYScale, type ImageDimensions } from "./geometry";

type Point = { x: number; y: number; visibility?: number; presence?: number };
type TrackedPoint = Point & { timestampMs: number };

// Match the live coach's neutral range: ordinary explanatory gestures are not
// excessive merely because the hands are visible and moving.
export function excessiveGestureScore(movement: number) {
  return Math.max(0, Math.min(100, (movement - .23) / (.38 - .23) * 100));
}

export function createGestureObserver() {
  let previous = new Map<string, TrackedPoint>();
  let nearHeadFrames = 0;
  let touching = false;
  let lastTime = -Infinity;
  let previousYScale: number | null = null;
  return (face: Point[], pose: Point[], hands: Point[][], timestampMs: number, dimensions?: ImageDimensions) => {
    const yScale = imageYScale(dimensions);
    if (previousYScale !== null && previousYScale !== yScale) previous.clear();
    previousYScale = yScale;
    const bounds = getFaceBounds(face);
    const shouldersVisible = [11, 12].every((index) => isVisibleLandmark(pose[index]));
    const scale = shouldersVisible ? Math.abs(pose[12].x - pose[11].x)
      : bounds ? (bounds.right - bounds.left) * 2 : 0;
    const wrists = [15, 16].filter((index) => isVisibleLandmark(pose[index]));
    const validHands = hands.map((hand) => hand.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)).filter((hand) => hand.length >= 3);
    const centers = validHands.map((hand) => ({
      x: hand.reduce((sum, p) => sum + p.x, 0) / hand.length,
      y: hand.reduce((sum, p) => sum + p.y, 0) / hand.length,
    })).sort((a, b) => a.x - b.x);
    // Prefer the detailed hand model; pose wrists remain an independent fallback.
    // A source/count change starts new tracks instead of inventing movement.
    const points = centers.length ? centers.map((p, i) => ({ key: `hand-${centers.length}-${i}`, point: p }))
      : wrists.map((index) => ({ key: `pose-${index}`, point: pose[index] }));
    const movements: number[] = [];
    const next = new Map<string, TrackedPoint>();
    for (const { key, point } of points) {
      const before = previous.get(key);
      if (before && scale >= .04 && timestampMs > before.timestampMs && timestampMs - before.timestampMs <= 1000) {
        movements.push(normalizedMovement(point, before, scale, timestampMs, yScale));
      }
      next.set(key, { ...point, timestampMs });
    }
    previous = next;
    const nearHead = Boolean(bounds && (
      validHands.some((hand) => hand.some((p) => isHandNearHead(p, bounds))) ||
      wrists.some((index) => isHandNearHead(pose[index], bounds))
    ));
    if (timestampMs - lastTime > 1000) { nearHeadFrames = 0; touching = false; }
    const independentFrame = timestampMs > lastTime;
    lastTime = timestampMs;
    if (independentFrame) nearHeadFrames = nearHead ? nearHeadFrames + 1 : 0;
    const touchStarted = nearHeadFrames >= 2 && !touching;
    if (touchStarted) touching = true;
    if (!nearHead) touching = false;
    return {
      handDetected: points.length > 0,
      movement: movements.length ? Math.max(...movements) : null,
      touchStarted,
    };
  };
}
