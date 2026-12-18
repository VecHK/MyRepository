export const MENU_PRESS_DRAG_DELAY_MS = 300
export const MENU_PRESS_DRAG_MOVE_PX = 4

/**
 * A menu interaction becomes a drag after the pointer moves or after the
 * primary button has been held long enough. A quick click without movement
 * remains a normal click.
 */
export function isMenuDragGesture(
  started_at: number,
  moved: boolean,
  now = Date.now(),
): boolean {
  return moved || now - started_at >= MENU_PRESS_DRAG_DELAY_MS
}
