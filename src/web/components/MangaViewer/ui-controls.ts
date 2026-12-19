import type { ReaderDirection } from './reader-layout'

const LEFT_PAGE_ZONE_MAX_RATIO = 0.25
const RIGHT_PAGE_ZONE_MIN_RATIO = 0.75
const SWIPE_MIN_DISTANCE_PX = 50

export type PointerZone = 'left' | 'center' | 'right'

export type Point = {
  x: number
  y: number
}

export type RectLike = {
  left: number
  right: number
  top: number
  bottom: number
}

export function getPointerZone(x: number, viewport_width: number): PointerZone {
  if (viewport_width <= 0) {
    return 'center'
  }
  const ratio = x / viewport_width
  if (ratio < LEFT_PAGE_ZONE_MAX_RATIO) {
    return 'left'
  }
  if (ratio > RIGHT_PAGE_ZONE_MIN_RATIO) {
    return 'right'
  }
  return 'center'
}

export function isPointInExpandedRect(
  point: Point,
  rect: RectLike,
  padding: number,
): boolean {
  return (
    point.x >= rect.left - padding &&
    point.x <= rect.right + padding &&
    point.y >= rect.top - padding &&
    point.y <= rect.bottom + padding
  )
}

export function getSwipePageDelta(
  direction: ReaderDirection,
  dx: number,
  dy: number,
): -1 | 0 | 1 {
  const threshold = SWIPE_MIN_DISTANCE_PX
  if (Math.abs(dx) < threshold || Math.abs(dx) <= Math.abs(dy)) {
    return 0
  }
  if (direction === 'rtl') {
    return dx > 0 ? 1 : -1
  }
  return dx < 0 ? 1 : -1
}

export function getKeyboardPageDelta(
  direction: ReaderDirection,
  key: string,
): -1 | 0 | 1 {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') {
    return 0
  }
  if (direction === 'rtl') {
    return key === 'ArrowLeft' ? 1 : -1
  }
  return key === 'ArrowRight' ? 1 : -1
}
