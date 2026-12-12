export type RectLike = {
  top: number
  bottom: number
  left: number
  right: number
  width: number
  height: number
}

export type ViewportLike = {
  width: number
  height: number
}

export type MenuPosition = {
  top: number
  left: number
  placement: 'below' | 'above'
}

export function computeMenuPosition({
  trigger,
  menu,
  viewport,
  margin = 8,
  gap = 4,
}: {
  trigger: RectLike
  menu: RectLike
  viewport: ViewportLike
  margin?: number
  gap?: number
}): MenuPosition {
  const max_left = Math.max(margin, viewport.width - margin - menu.width)
  const left = Math.min(
    Math.max(margin, trigger.right - menu.width),
    max_left,
  )

  const below_top = trigger.bottom + gap
  const above_top = trigger.top - gap - menu.height
  const max_top = Math.max(margin, viewport.height - margin - menu.height)

  if (below_top + menu.height <= viewport.height - margin) {
    return { top: below_top, left, placement: 'below' }
  }
  if (above_top >= margin) {
    return { top: above_top, left, placement: 'above' }
  }
  return {
    top: Math.min(Math.max(margin, below_top), max_top),
    left,
    placement: 'below',
  }
}
