import type { RectLike, ViewportLike } from '../../../utils/menu-position'

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, value), max)
}

export function computeDeleteConfirmPosition({
  point,
  panel,
  cancel,
  viewport,
  margin = 8,
}: {
  point: { x: number; y: number }
  panel: RectLike
  cancel: RectLike
  viewport: ViewportLike
  margin?: number
}): { left: number; top: number } {
  const cancel_center_x = cancel.left + cancel.width / 2
  const cancel_center_y = cancel.top + cancel.height / 2
  return {
    left: clamp(
      point.x - (cancel_center_x - panel.left),
      margin,
      Math.max(margin, viewport.width - margin - panel.width),
    ),
    top: clamp(
      point.y - (cancel_center_y - panel.top),
      margin,
      Math.max(margin, viewport.height - margin - panel.height),
    ),
  }
}
