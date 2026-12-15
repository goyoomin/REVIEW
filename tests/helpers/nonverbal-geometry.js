// Pixel geometry centred in the source image, independent of CSS/video layout.
exports.dimensions = [
  { width: 1280, height: 720 }, { width: 720, height: 1280 },
  { width: 1000, height: 1000 }, { width: 1920, height: 1080 },
]
exports.scene = function scene(size, { slope = .1, scale = 1, mirror = false, handY = 160 } = {}) {
  const point = (x, y) => ({ x: .5 + x * scale / size.width * (mirror ? -1 : 1),
    y: .5 + y * scale / size.height, visibility: 1, presence: 1 })
  const pose = Array.from({ length: 33 }, () => point(0, 100))
  pose[0] = point(0, -80)
  pose[7] = point(-60, -90); pose[8] = point(60, -90 + 120 * slope)
  pose[11] = point(-120, 50); pose[12] = point(120, 50 + 240 * slope)
  pose[15] = point(-140, handY); pose[16] = point(140, 160)
  const face = Array.from({ length: 478 }, () => point(0, -60))
  face[1] = point(0, -60); face[33] = point(-60, -90); face[263] = point(60, -90 + 120 * slope)
  face[10] = point(0, -130); face[152] = point(0, -10)
  const hands = [[point(-140, handY), point(-138, handY), point(-140, handY + 2)]]
  return { face: { faceLandmarks: [face] }, pose: { landmarks: [pose] }, hands: { landmarks: hands } }
}
