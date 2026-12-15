export default function DirectionIcon({ direction = "right" }: { direction?: "right" | "left" | "external" | "down" }) {
  const rotation = { right: 0, left: 180, external: -45, down: 90 }[direction];
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" style={{ display: "inline-block", verticalAlign: "middle", flexShrink: 0, transform: `rotate(${rotation}deg)` }}><path d="M5 12h14m-6-6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
