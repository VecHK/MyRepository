export const MENU_PRESS_DRAG_DELAY_MS = 300
export const MENU_PRESS_DRAG_MOVE_PX = 4

/**
 * A menu interaction becomes a drag after the pointer moves or after the
 * button has been held long enough. A quick click without movement
 * remains a normal click.
 */
export function isMenuDragGesture(
  started_at: number,
  moved: boolean,
  now = Date.now(),
): boolean {
  return moved || now - started_at >= MENU_PRESS_DRAG_DELAY_MS
}

// A press and release on the same option already produces a browser click.
// Only a drag across elements needs a synthetic click at the release target.
export function menuReleaseAction<T>(
  pressed: T | null,
  released: T | null,
  wasOpen: boolean,
  dragged: boolean,
): 'click' | 'dismiss' | 'keep' {
  if (released !== null) return pressed === released ? 'keep' : 'click'
  return wasOpen || dragged ? 'dismiss' : 'keep'
}

export type MenuPress<T> = {
  button: number
  pointerId: number
  x: number
  y: number
  startedAt: number
  moved: boolean
  option: T | null
  wasOpen: boolean
}

type Pointer = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY' | 'button'>

export function startMenuPress<T>(event: Pointer, option: T | null, wasOpen: boolean): MenuPress<T> {
  return {
    pointerId: event.pointerId, button: event.button, x: event.clientX, y: event.clientY,
    startedAt: Date.now(), moved: false, option, wasOpen,
  }
}

export function trackMenuPress<T>(press: MenuPress<T>, event: Pointer) {
  if (press.pointerId !== event.pointerId) return false
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > MENU_PRESS_DRAG_MOVE_PX) {
    press.moved = true
  }
  return true
}

export function finishMenuPress<T>(press: MenuPress<T>, event: Pointer, option: T | null) {
  if (event.button !== press.button || !trackMenuPress(press, event)) return 'ignore'
  // A menu clamped to the viewport can open underneath the pointer.
  if (!press.wasOpen && !press.moved && option !== null) return 'keep'
  const dragged = isMenuDragGesture(press.startedAt, press.moved)
  return menuReleaseAction(press.option, option, press.wasOpen, dragged)
}
