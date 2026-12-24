import type { BookDirection } from './book-texture'

const TARGET_HEIGHT_RATIO = 0.64
const TARGET_HEIGHT_MIN_PX = 300
const TARGET_HEIGHT_MAX_PX = 580
const MIN_SCALE = 0.01
export const DEFAULT_TARGET_ANGLE_DEG = 72
export const FLYING_BOOK_RETURN_DURATION_MS = 500
export const FLYING_BOOK_SHELF_PAUSE_MS = 300
export const FLYING_BOOK_PUSH_IN_DURATION_MS = 320
export const FLYING_BOOK_CLOSE_TOTAL_MS =
  FLYING_BOOK_RETURN_DURATION_MS +
  FLYING_BOOK_SHELF_PAUSE_MS +
  FLYING_BOOK_PUSH_IN_DURATION_MS

const SETTLED_PITCH_DEG = -10.5
const SHELF_PROTRUDE_MAGNIFICATION = 1.062
const SHELF_LEDGE_DROP_MAX_PX = 16
const SHELF_LEDGE_DROP_RATIO = 0.034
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
}

export type FlyingBookPose = {
  x: number
  y: number
  z: number
  scale: number
  yaw: number
  pitch: number
  roll: number
  perspective: number
  maskOpacity: number
  actionsOpacity: number
  protrude: number
  shelfBlend: number
  frontLight: number
  spineLight: number
  frontShade: number
  backShade: number
  spineShade: number
  sheenX: number
  sheenY: number
  done?: boolean
}

export type FlyingBookCloseOrigin = {
  x: number
  y: number
  z: number
  scale: number
  yaw: number
  pitch: number
  roll: number
  maskOpacity: number
  actionsOpacity: number
  shelfBlend: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t
}

function normalizeSignedDegrees(angle: number): number {
  return ((angle + 180) % 360 + 360) % 360 - 180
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

function getBookPerspective(geometry: FlyingBookGeometry): number {
  return Math.max(920, 3.6 * geometry.targetHeight, 4.8 * geometry.targetDepth)
}

function getShelfPullState(
  geometry: FlyingBookGeometry,
  perspective: number,
  pullAmount: number,
): {
  z: number
  yOffset: number
} {
  const u = clamp(pullAmount, 0, 1)
  const shelfHeight = geometry.targetHeight * geometry.scale
  const pullOutZ = perspective * (1 - 1 / SHELF_PROTRUDE_MAGNIFICATION)
  const spineZ = u * pullOutZ
  const magnification = 1 / (1 - spineZ / perspective)
  const extraHalfHeight = (shelfHeight / 2) * (magnification - 1)
  const ledgeDrop = Math.min(SHELF_LEDGE_DROP_MAX_PX, shelfHeight * SHELF_LEDGE_DROP_RATIO)
  return {
    z: spineZ - 0.5 * geometry.targetDepth * geometry.scale,
    yOffset: u * ledgeDrop - extraHalfHeight,
  }
}

function computeSurfaceLighting(angle: number, yaw: number, pitch: number) {
  const sign = Math.sign(angle) || 1
  const radians = yaw * DEGREES_TO_RADIANS
  const frontLight = sign * Math.sin(radians)
  const spineLight = Math.cos(radians)
  const frontShade = 0.22 * Math.pow(clamp(1 - Math.max(-0.2, frontLight), 0, 1.2) / 1.2, 1.4)
  const backShade = 0.22 * Math.pow(clamp(1 - Math.max(-0.2, -frontLight), 0, 1.2) / 1.2, 1.4)
  const spineShade = 0.16 * Math.pow(clamp(1 - Math.max(-0.25, spineLight), 0, 1.25) / 1.25, 1.2)
  const sheenX = 52 + 54 * Math.sin(radians - angle * DEGREES_TO_RADIANS * 0.8)
  const sheenY = 22 - pitch * 1.2
  return {
    frontLight,
    spineLight,
    frontShade,
    backShade,
    spineShade,
    sheenX,
    sheenY,
  }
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
): FlyingBookPose {
  const { targetDepth, targetHeight, angle } = geometry
  const p = clamp(progress, 0, 1)
  const sign = Math.sign(angle) || 1
  const perspective = getBookPerspective(geometry)

  // 1. Tip & slide out from between neighbouring books first, then glide to centre.
  const pull = easeOutCubic(0, 0.28, p)
  const travel = easeOutCubic(0.22, 0.98, p) * smoothStep(0.22, 0.34, p)
  const settleZ = smoothStep(0.24, 0.96, p)

  const revealLinear = clamp((p - 0.22) / 0.78, 0, 1)
  const revealBase = smoothStep(0, 0.84, revealLinear)
  const revealOvershoot = 1.9 * Math.pow(revealLinear, 3) * Math.pow(1 - revealLinear, 2)
  const reveal = revealBase + revealOvershoot

  const scaleCushion = 0.016 * Math.sin(Math.PI * smoothStep(0.35, 1, p))
  const scale = (geometry.scale + (1 - geometry.scale) * travel) * (1 + scaleCushion)

  // At rest on the shelf (p = 0), z = -0.5 * depth * scale places the spine at Z = 0.
  const z = targetDepth * scale * (-0.5 + 0.92 * pull - 0.42 * settleZ)

  const pullLift = smoothStep(0, 0.22, p) * (1 - travel) * Math.min(10, targetHeight * 0.02)
  const arcLift = Math.sin(Math.PI * travel) * Math.min(40, targetHeight * 0.072)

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
  const lighting = computeSurfaceLighting(angle, yaw, pitch)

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
    actionsOpacity: smoothStep(0.56, 0.96, p),
    protrude: pull * (1 - smoothStep(0.2, 0.44, p)),
    shelfBlend: 1 - pull,
    ...lighting,
    done: false,
  }
}

export function captureFlyingBookCloseOrigin(pose: FlyingBookPose): FlyingBookCloseOrigin {
  return {
    x: pose.x,
    y: pose.y,
    z: pose.z,
    scale: pose.scale,
    yaw: normalizeSignedDegrees(pose.yaw),
    pitch: pose.pitch,
    roll: pose.roll,
    maskOpacity: pose.maskOpacity,
    actionsOpacity: pose.actionsOpacity,
    shelfBlend: pose.shelfBlend,
  }
}

/**
 * Two-stage closing choreography with a deliberate rhythm beat:
 * 1. [0 .. RETURN_MS]: Close cover and fly back to the shelf slot position (protruding on the shelf ledge).
 * 2. [RETURN_MS .. RETURN_MS + PAUSE_MS]: Hold steady in front of the slot.
 * 3. [RETURN_MS + PAUSE_MS .. TOTAL_MS]: Push the book smoothly straight into the shelf slot.
 */
export function getFlyingBookClosingPose(
  geometry: FlyingBookGeometry,
  elapsedMs: number,
  origin: FlyingBookCloseOrigin,
): FlyingBookPose {
  const perspective = getBookPerspective(geometry)
  const shelfReady = getShelfPullState(geometry, perspective, 1)
  const shelfReadyX = geometry.startX
  const shelfReadyY = geometry.startY + shelfReady.yOffset
  const shelfReadyZ = shelfReady.z
  const t = Math.max(0, elapsedMs)

  // Phase 1: Return to the shelf slot position (still pulled out in front of the slot).
  if (t < FLYING_BOOK_RETURN_DURATION_MS) {
    const t1 = t / FLYING_BOOK_RETURN_DURATION_MS
    const eMove = easeInOutCubic(0, 1, t1)
    const eTurn = easeInOutCubic(0, 0.88, t1)
    const distanceFactor = clamp(
      Math.hypot(origin.x - shelfReadyX, origin.y - shelfReadyY) / 160,
      0,
      1,
    )
    const arcLift = Math.sin(Math.PI * eMove) * Math.min(22, geometry.targetHeight * 0.04) * distanceFactor
    const bankDirection = Math.sign(origin.yaw || geometry.angle) || 1
    const bankRoll = -bankDirection * 2.2 * Math.sin(Math.PI * eMove) * distanceFactor

    const x = lerp(origin.x, shelfReadyX, eMove)
    const y = lerp(origin.y, shelfReadyY, eMove) - arcLift
    const z = lerp(origin.z, shelfReadyZ, eMove)
    const scale = lerp(origin.scale, geometry.scale, eMove)
    const yaw = origin.yaw * (1 - eTurn)
    const pitch = origin.pitch * (1 - eMove)
    const roll = origin.roll * (1 - eMove) + bankRoll
    const lighting = computeSurfaceLighting(geometry.angle, yaw, pitch)

    return {
      x,
      y,
      z,
      scale,
      yaw,
      pitch,
      roll,
      perspective,
      maskOpacity: origin.maskOpacity * (1 - smoothStep(0, 0.86, t1)),
      actionsOpacity: origin.actionsOpacity * (1 - smoothStep(0, 0.28, t1)),
      protrude: smoothStep(0.76, 1, t1),
      shelfBlend: lerp(origin.shelfBlend, 0, eMove),
      ...lighting,
      done: false,
    }
  }

  // Phase 2: Hold still at the shelf slot before pushing in.
  const pauseEndMs = FLYING_BOOK_RETURN_DURATION_MS + FLYING_BOOK_SHELF_PAUSE_MS
  if (t < pauseEndMs) {
    const lighting = computeSurfaceLighting(geometry.angle, 0, 0)
    return {
      x: shelfReadyX,
      y: shelfReadyY,
      z: shelfReadyZ,
      scale: geometry.scale,
      yaw: 0,
      pitch: 0,
      roll: 0,
      perspective,
      maskOpacity: 0,
      actionsOpacity: 0,
      protrude: 1,
      shelfBlend: 0,
      ...lighting,
      done: false,
    }
  }

  // Phase 3: Push the book straight back into the shelf slot and blend into shelf spine shading.
  const t3 = clamp((t - pauseEndMs) / FLYING_BOOK_PUSH_IN_DURATION_MS, 0, 1)
  const push = easeInOutCubic(0, 1, t3)
  const remainingPull = 1 - push
  const pullState = getShelfPullState(geometry, perspective, remainingPull)
  const lighting = computeSurfaceLighting(geometry.angle, 0, 0)

  return {
    x: shelfReadyX,
    y: geometry.startY + pullState.yOffset,
    z: pullState.z,
    scale: geometry.scale,
    yaw: 0,
    pitch: 0,
    roll: 0,
    perspective,
    maskOpacity: 0,
    actionsOpacity: 0,
    protrude: remainingPull,
    shelfBlend: push,
    ...lighting,
    done: t >= FLYING_BOOK_CLOSE_TOTAL_MS,
  }
}
