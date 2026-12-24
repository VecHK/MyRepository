export const DEFAULT_MENU_MARGIN_PX = 8
const DEFAULT_MENU_GAP_PX = 4
const DEFAULT_POPOVER_GAP_PX = 8
const POPOVER_ARROW_CENTER_THRESHOLD_PX = 44
const POPOVER_ARROW_EDGE_OFFSET_PX = 22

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

export type PopoverSide = 'top' | 'bottom' | 'left' | 'right'

export type PopoverPosition = {
  top: number
  left: number
  side: PopoverSide
  arrow: number
}

export function computeMenuPosition({
  trigger,
  menu,
  viewport,
  margin = DEFAULT_MENU_MARGIN_PX,
  gap = DEFAULT_MENU_GAP_PX,
  align = 'end',
}: {
  trigger: RectLike
  menu: RectLike
  viewport: ViewportLike
  margin?: number
  gap?: number
  align?: 'start' | 'end'
}): MenuPosition {
  const max_left = Math.max(margin, viewport.width - margin - menu.width)
  const raw_left = align === 'start'
    ? trigger.left
    : trigger.right - menu.width
  const left = Math.min(Math.max(margin, raw_left), max_left)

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

const OPPOSITE_POPOVER_SIDE: Record<PopoverSide, PopoverSide> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
}

export function computePopoverPosition({
  trigger,
  panel,
  viewport,
  preferred_side = 'left',
  margin = DEFAULT_MENU_MARGIN_PX,
  gap = DEFAULT_POPOVER_GAP_PX,
}: {
  trigger: RectLike
  panel: RectLike
  viewport: ViewportLike
  preferred_side?: PopoverSide
  margin?: number
  gap?: number
}): PopoverPosition {
  const spaces: Record<PopoverSide, number> = {
    top: trigger.top - gap - margin,
    bottom: viewport.height - trigger.bottom - gap - margin,
    left: trigger.left - gap - margin,
    right: viewport.width - trigger.right - gap - margin,
  }
  const fits: Record<PopoverSide, boolean> = {
    top: spaces.top >= panel.height,
    bottom: spaces.bottom >= panel.height,
    left: spaces.left >= panel.width,
    right: spaces.right >= panel.width,
  }
  const candidates: PopoverSide[] = [
    preferred_side,
    OPPOSITE_POPOVER_SIDE[preferred_side],
    'bottom',
    'top',
    'right',
    'left',
  ]
  const side = (
    candidates.find(candidate => fits[candidate]) ??
    candidates.reduce((best, candidate) => (
      spaces[candidate] > spaces[best] ? candidate : best
    ))
  )
  const vertical = side === 'top' || side === 'bottom'
  const center_x = trigger.left + trigger.width / 2
  const center_y = trigger.top + trigger.height / 2
  const raw_left = vertical
    ? center_x - panel.width / 2
    : side === 'left'
      ? trigger.left - gap - panel.width
      : trigger.right + gap
  const raw_top = vertical
    ? side === 'top'
      ? trigger.top - gap - panel.height
      : trigger.bottom + gap
    : center_y - panel.height / 2
  const left = Math.min(
    Math.max(margin, raw_left),
    Math.max(margin, viewport.width - margin - panel.width),
  )
  const top = Math.min(
    Math.max(margin, raw_top),
    Math.max(margin, viewport.height - margin - panel.height),
  )
  const size = vertical ? panel.width : panel.height
  const center = vertical ? center_x - left : center_y - top
  const arrow = size <= 44
    ? size / 2
    : Math.min(
      Math.max(POPOVER_ARROW_EDGE_OFFSET_PX, center),
      size - POPOVER_ARROW_EDGE_OFFSET_PX,
    )

  return { top, left, side, arrow }
}
