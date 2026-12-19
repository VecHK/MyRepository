import type { BookDirection } from './book-texture'

const TARGET_HEIGHT_RATIO = 0.66
const TARGET_HEIGHT_MIN_PX = 360
const TARGET_HEIGHT_MAX_PX = 620
const MIN_SCALE = 0.01
const MIN_TARGET_DEPTH_PX = 80
const DEFAULT_TARGET_ANGLE_DEG = 58
const EDGE_MARGIN_PX = 24
const DEGREES_TO_RADIANS = Math.PI / 180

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
    clamp(
      viewportHeight * TARGET_HEIGHT_RATIO,
      TARGET_HEIGHT_MIN_PX,
      TARGET_HEIGHT_MAX_PX,
    )
  const scale = Math.max(MIN_SCALE, from.height / targetHeight)
  const targetThickness = Math.max(1, from.width / scale)
  const targetDepth = Math.max(MIN_TARGET_DEPTH_PX, targetHeight * faceRatio)
  const requested_angle_abs = Math.abs(requested_angle ?? DEFAULT_TARGET_ANGLE_DEG)
  const angle = direction === 'rtl' ? requested_angle_abs : -requested_angle_abs
  const angleRad = Math.abs(angle) * DEGREES_TO_RADIANS
  const projectedDepth = targetDepth * Math.sin(angleRad)
  const projectedThickness = targetThickness * Math.cos(angleRad)
  const projectedWidth = projectedDepth + projectedThickness
  const targetLeft = (
    (viewportWidth - projectedWidth) / 2 +
    (direction === 'rtl' ? projectedDepth / 2 : 0)
  )
  const targetTop = Math.max(
    EDGE_MARGIN_PX,
    ((viewportHeight - targetHeight) / 2) - EDGE_MARGIN_PX,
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
