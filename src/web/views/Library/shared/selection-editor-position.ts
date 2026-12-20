export const TAG_EDITOR_HORIZONTAL_MARGIN_PX = 24

export type SelectionEditorHorizontalRect = {
  left: number
  right: number
}

export type SelectionEditorHorizontalBounds = {
  sidebar_right: number
  viewport_width: number
  editor_width: number
  margin?: number
}

/**
 * Centers the tag editor on the horizontal bounding span of the selected
 * cards. The resulting center is clamped to the part of the viewport to the
 * right of the sidebar. Returning null means the current CSS fallback should
 * apply (the viewport content area centered layout).
 */
export function computeSelectionEditorCenter(
  rects: readonly SelectionEditorHorizontalRect[],
  bounds: SelectionEditorHorizontalBounds,
): number | null {
  const valid_rects = rects.filter(rect => (
    Number.isFinite(rect.left)
    && Number.isFinite(rect.right)
    && rect.right > rect.left
  ))
  if (valid_rects.length === 0 || bounds.editor_width <= 0 || bounds.viewport_width <= 0) {
    return null
  }

  const min_left = Math.min(...valid_rects.map(rect => rect.left))
  const max_right = Math.max(...valid_rects.map(rect => rect.right))
  const target_center = (min_left + max_right) / 2

  const margin = bounds.margin ?? TAG_EDITOR_HORIZONTAL_MARGIN_PX
  const sidebar_right = Math.max(0, bounds.sidebar_right)
  const half_width = bounds.editor_width / 2
  const min_center = sidebar_right + margin + half_width
  const max_center = bounds.viewport_width - margin - half_width
  if (min_center > max_center) {
    return (sidebar_right + bounds.viewport_width) / 2
  }
  return Math.min(max_center, Math.max(min_center, target_center))
}
