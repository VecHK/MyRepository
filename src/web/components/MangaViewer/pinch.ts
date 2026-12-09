export const PINCH_CLOSE_SCALE = 0.7
export const MIN_PINCH_START_DISTANCE = 40

export type TouchPoint = {
  clientX: number
  clientY: number
}

export function getTouchDistance(a: TouchPoint, b: TouchPoint): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

export function shouldCloseFromPinch(
  start_distance: number,
  current_distance: number,
): boolean {
  return (
    start_distance >= MIN_PINCH_START_DISTANCE &&
    (current_distance / start_distance) <= PINCH_CLOSE_SCALE
  )
}
