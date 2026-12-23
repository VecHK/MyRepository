import type { BookDirection } from './book-texture'

const TARGET_HEIGHT_RATIO = 0.64
const TARGET_HEIGHT_MIN_PX = 300
const TARGET_HEIGHT_MAX_PX = 580
const MIN_SCALE = 0.01
export const DEFAULT_TARGET_ANGLE_DEG = 72
const SETTLED_PITCH_DEG = -10.5
const EDGE_MARGIN_PX = 24
const ACTION_BAR_SPACE_PX = 68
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

export type FlyingBookInteraction = {
  yawOffset?: number
  pitchOffset?: number
  closing?: boolean
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function smoothStep(start: number, end: number, value: number): number {
  const t = clamp((value - start) / (end - start), 0, 1)
  return t * t * (3 - 2 * t)
}

function easeOutCubic(start: number, end: number, value: number): number {
  const t = clamp((value - start) / (end - start), 0, 1)
  return 1 - Math.pow(1 - t, 3)
}

function easeInOutCubic(start: number, end: number, value: number): number {
  const t = clamp((value - start) / (end - start), 0, 1)
  return t < 0.5
    ? 4 * t * t * t
    : 1 - Math.pow(-2 * t + 2, 3) / 2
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
  const availableHeight = Math.max(1, viewportHeight - EDGE_MARGIN_PX * 2 - ACTION_BAR_SPACE_PX)
  const targetHeight = requested_target_height ?? Math.max(1, Math.min(
    preferredHeight,
    availableHeight / 1.14,
    (viewportWidth - EDGE_MARGIN_PX * 2) / (ratio * 1.12),
  ))
  const scale = Math.max(MIN_SCALE, from.height / targetHeight)
  const targetThickness = Math.max(1, from.width / scale)
  const targetDepth = Math.max(1, targetHeight * ratio)
  const requested_angle_abs = Math.abs(requested_angle ?? DEFAULT_TARGET_ANGLE_DEG)
  const angle = direction === 'rtl' ? requested_angle_abs : -requested_angle_abs
  // All six faces share the centre of the solid, irrespective of binding side.
  const targetLeft = (viewportWidth - targetThickness) / 2
  const targetTop = requested_target_height === undefined
    ? Math.max(EDGE_MARGIN_PX, (viewportHeight - ACTION_BAR_SPACE_PX - targetHeight) / 2)
    : (viewportHeight - targetHeight) / 2 - Math.min(EDGE_MARGIN_PX, viewportHeight * 0.03)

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

export function getFlyingBookPose(
  geometry: FlyingBookGeometry,
  progress: number,
  idleMs: number,
  interaction?: FlyingBookInteraction,
) {
  const { targetDepth, targetThickness, targetHeight, angle } = geometry
  const p = clamp(progress, 0, 1)
  const closing = interaction?.closing ?? false
  const sign = Math.sign(angle) || 1

  // 1. Tip & slide out from between neighbouring books first, then glide to centre.
  const pull = easeOutCubic(0, 0.28, p)
  const travel = closing
    ? easeInOutCubic(0.18, 1, p)
    : easeOutCubic(0.22, 0.98, p) * smoothStep(0.22, 0.34, p)
  const settleZ = smoothStep(0.24, 0.96, p)

  const revealLinear = clamp((p - 0.22) / 0.78, 0, 1)
  const revealBase = closing
    ? easeInOutCubic(0, 1, revealLinear)
    : smoothStep(0, 0.84, revealLinear)
  const revealOvershoot = closing
    ? 0
    : 1.9 * Math.pow(revealLinear, 3) * Math.pow(1 - revealLinear, 2)
  const reveal = revealBase + revealOvershoot

  const scaleCushion = closing
    ? 0
    : 0.016 * Math.sin(Math.PI * smoothStep(0.35, 1, p))
  const scale = (geometry.scale + (1 - geometry.scale) * travel) * (1 + scaleCushion)

  // At rest on the shelf (p = 0), z = -0.5 * depth * scale places the spine at Z = 0.
  const z = targetDepth * scale * (-0.5 + 0.92 * pull - 0.42 * settleZ)

  const pullLift = smoothStep(0, 0.22, p) * (1 - travel) * Math.min(10, targetHeight * 0.02)
  const arcLift = Math.sin(Math.PI * travel) * Math.min(40, targetHeight * 0.072)

  // Gentle breathing float at rest instead of forced 360-degree spinning.
  const settleWeight = smoothStep(0.65, 1, p)
  const bob = 3.5 * (1 - Math.cos(idleMs * 2 * Math.PI / 4400)) * settleWeight
  const idleYaw = sign * 2.2 * Math.sin(idleMs * 2 * Math.PI / 5600) * settleWeight
  const idlePitch = 0.9 * Math.sin(idleMs * 2 * Math.PI / 4400) * settleWeight
  const idleRoll = sign * 0.55 * Math.sin(idleMs * 2 * Math.PI / 6400) * settleWeight

  const tipIn = easeOutCubic(0, 0.25, p)
  const flightPitch = -3.8 * Math.sin(Math.PI * travel)
  const yaw = angle * reveal + idleYaw + (interaction?.yawOffset ?? 0) * revealBase
  const pitch = clamp(
    tipIn * SETTLED_PITCH_DEG + flightPitch + idlePitch + (interaction?.pitchOffset ?? 0) * revealBase,
    -38,
    26,
  )
  const roll = -sign * 3.2 * Math.sin(Math.PI * travel) + idleRoll

  const radians = yaw * DEGREES_TO_RADIANS
  const perspective = Math.max(920, 3.6 * targetHeight, 4.8 * targetDepth)

  const frontLight = sign * Math.sin(radians)
  const spineLight = Math.cos(radians)
  const frontShade = 0.22 * Math.pow(clamp(1 - Math.max(-0.2, frontLight), 0, 1.2) / 1.2, 1.4)
  const backShade = 0.22 * Math.pow(clamp(1 - Math.max(-0.2, -frontLight), 0, 1.2) / 1.2, 1.4)
  const spineShade = 0.16 * Math.pow(clamp(1 - Math.max(-0.25, spineLight), 0, 1.25) / 1.25, 1.2)
  const sheenX = 52 + 54 * Math.sin(radians - angle * DEGREES_TO_RADIANS * 0.8)
  const sheenY = 22 - pitch * 1.2
  const actionsOpacity = closing
    ? smoothStep(0.68, 1, p)
    : smoothStep(0.56, 0.96, p)

  void targetThickness

  return {
    x: geometry.startX * (1 - travel),
    y: geometry.startY * (1 - travel) - pullLift - arcLift - bob,
    z,
    scale,
    yaw,
    pitch,
    roll,
    perspective,
    maskOpacity: smoothStep(0, 0.78, p),
    actionsOpacity,
    frontLight,
    spineLight,
    frontShade,
    backShade,
    spineShade,
    sheenX,
    sheenY,
  }
}
