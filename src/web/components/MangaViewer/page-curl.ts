// Distance along the paper is measured from the binding to the free edge.
// Integrating a linearly changing tangent angle keeps the arc length constant.
export function curlPoint(u: number, progress: number, centered: boolean) {
  const rotation = Math.PI * progress
  const bend = 1.95 * Math.sin(rotation)
  const angle = rotation + (0.5 - u) * bend
  const half_arc = u * bend / 2
  const chord = half_arc < 1e-6 ? u : u * Math.sin(half_arc) / half_arc
  const middle = angle + half_arc
  const offset = centered ? 0.5 : 0
  return {
    x: chord * Math.cos(middle) - offset * Math.cos(rotation),
    z: chord * Math.sin(middle) - offset * Math.sin(rotation),
    angle,
  }
}
