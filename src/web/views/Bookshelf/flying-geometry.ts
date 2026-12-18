import type { BookDirection } from './book-texture'

export type FlyingBookRect = {
  top: number
  left: number
  width: number
  height: number
}

export type FlyingBookGeometry = {
  targetHeight: number
  targetThickness: number
  targetDepth: number
  scale: number
  targetLeft: number
  targetTop: number
  startX: number
  startY: number
  angle: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function getFlyingBookGeometry({
  from,
  viewportWidth,
  viewportHeight,
  faceRatio,
  direction,
  targetHeight: requested_target_height,
  angle: requested_angle,
}: {
  from: FlyingBookRect
  viewportWidth: number
  viewportHeight: number
  faceRatio: number
  direction: BookDirection
  targetHeight?: number
  angle?: number
}): FlyingBookGeometry {
  const targetHeight = requested_target_height ??
    clamp(viewportHeight * 0.66, 360, 620)
  const scale = Math.max(0.01, from.height / targetHeight)
  const targetThickness = Math.max(1, from.width / scale)
  const targetDepth = Math.max(80, targetHeight * faceRatio)
  const requested_angle_abs = Math.abs(requested_angle ?? 58)
  const angle = direction === 'rtl' ? requested_angle_abs : -requested_angle_abs
  const angleRad = (Math.abs(angle) * Math.PI) / 180
  const projectedDepth = targetDepth * Math.sin(angleRad)
  const projectedThickness = targetThickness * Math.cos(angleRad)
  const projectedWidth = projectedDepth + projectedThickness
  const targetLeft = (
    (viewportWidth - projectedWidth) / 2 +
    (direction === 'rtl' ? projectedDepth / 2 : 0)
  )
  const targetTop = Math.max(
    24,
    ((viewportHeight - targetHeight) / 2) - 24,
  )

  return {
    targetHeight,
    targetThickness,
    targetDepth,
    scale,
    targetLeft,
    targetTop,
    startX: from.left - targetLeft,
    startY: from.top - targetTop,
    angle,
  }
}
