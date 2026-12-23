import type { BookDirection } from './book-texture'

const TARGET_HEIGHT_RATIO = 0.66
const TARGET_HEIGHT_MIN_PX = 360
const TARGET_HEIGHT_MAX_PX = 620
const MIN_SCALE = 0.01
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
  const preferredHeight = clamp(viewportHeight * TARGET_HEIGHT_RATIO, TARGET_HEIGHT_MIN_PX, TARGET_HEIGHT_MAX_PX)
  const ratio = Math.max(0.01, faceRatio)
  const targetHeight = requested_target_height ?? Math.max(1, Math.min(
    preferredHeight,
    (viewportHeight - EDGE_MARGIN_PX * 2) / 1.18,
    (viewportWidth - EDGE_MARGIN_PX * 2) / (ratio * 1.12),
  ))
  const scale = Math.max(MIN_SCALE, from.height / targetHeight)
  const targetThickness = Math.max(1, from.width / scale)
  const targetDepth = Math.max(1, targetHeight * ratio)
  const requested_angle_abs = Math.abs(requested_angle ?? DEFAULT_TARGET_ANGLE_DEG)
  const angle = direction === 'rtl' ? requested_angle_abs : -requested_angle_abs
  // All six faces share the centre of the solid, irrespective of binding side.
  const targetLeft = (viewportWidth - targetThickness) / 2
  const targetTop = (viewportHeight - targetHeight) / 2 - Math.min(EDGE_MARGIN_PX, viewportHeight * 0.03)

  return {
    targetHeight,
    targetThickness,
    targetDepth,
    scale,
    targetLeft,
    targetTop,
    startX: from.left + from.width / 2 - viewportWidth / 2,
    startY: from.top + from.height / 2 - (targetTop + targetHeight / 2),
    angle,
  }
}

function smoothStep(start: number, end: number, progress: number) {
  const t = clamp((progress - start) / (end - start), 0, 1)
  return t * t * (3 - 2 * t)
}

export function getFlyingBookPose(geometry: FlyingBookGeometry, progress: number, idleMs: number) {
  const { targetDepth, targetThickness, targetHeight, angle } = geometry
  const pull = smoothStep(0, 0.32, progress)
  const travel = smoothStep(0.28, 0.95, progress)
  const reveal = smoothStep(0.36, 1, progress)
  const scale = geometry.scale + (1 - geometry.scale) * travel
  // At rest the spine lies on the screen plane. Clear the neighbouring books
  // before swinging the cover out, then ease back to the viewing distance.
  const z = targetDepth * scale * (pull - 0.5 - travel * 0.5)
  const lift = Math.sin(Math.PI * travel) * Math.min(36, targetHeight * 0.065)
  const bob = 3.5 * (1 - Math.cos(idleMs * 2 * Math.PI / 3600))
  const spin = Math.max(0, idleMs - 1000) * 360 / 24000
  const heading = (Math.abs(angle) + spin + 180) % 360 - 180
  const yaw = Math.sign(angle) * heading * reveal
  const radians = yaw * DEGREES_TO_RADIANS
  const projectedWidth = targetDepth * Math.abs(Math.sin(radians)) + targetThickness * Math.abs(Math.cos(radians))
  const perspective = Math.max(700, 3 * targetHeight, 4.4 * targetDepth)
  const pitch = -16 * travel
  const tilt = pitch * DEGREES_TO_RADIANS
  // Project the lowest corner to keep the shadow below the book as it spins.
  const halfDepth = (targetDepth * Math.abs(Math.cos(radians)) + targetThickness * Math.abs(Math.sin(radians))) / 2
  const bottomY = (targetHeight / 2 * Math.cos(tilt) - halfDepth * Math.sin(tilt)) * scale
  const bottomZ = (targetHeight / 2 * Math.sin(tilt) + halfDepth * Math.cos(tilt)) * scale + z
  return {
    x: geometry.startX * (1 - travel),
    y: geometry.startY * (1 - travel) - lift - bob * travel,
    z, scale, yaw,
    pitch, perspective,
    shadowY: geometry.startY * (1 - travel) + bottomY / (1 - bottomZ / perspective) - targetHeight / 2,
    shadowWidth: (0.8 * projectedWidth + 0.2 * targetDepth) * scale,
    shadowOpacity: (1 - bob / 24) * travel,
    maskOpacity: smoothStep(0, 0.82, progress),
    frontLight: Math.sign(angle) * Math.sin(radians),
    spineLight: Math.cos(radians),
  }
}
