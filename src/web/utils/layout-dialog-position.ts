import {
  computePopoverPosition,
  type RectLike,
  type ViewportLike,
} from './menu-position'

export type LayoutDialogShowRuleScene = 'center-bottom' | 'show-on-no'

export type LayoutDialogPoint = {
  x: number
  y: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, value), max)
}

export function computeLayoutDialogShowPosition({
  scene,
  point,
  panel,
  no_action = null,
  viewport,
  margin = 8,
  gap = 8,
}: {
  scene: LayoutDialogShowRuleScene
  point: LayoutDialogPoint
  panel: RectLike
  no_action?: RectLike | null
  viewport: ViewportLike
  margin?: number
  gap?: number
}): { left: number; top: number } {
  if (scene === 'show-on-no' && no_action !== null) {
    const no_center_x = no_action.left + no_action.width / 2
    const no_center_y = no_action.top + no_action.height / 2
    return {
      left: clamp(
        point.x - (no_center_x - panel.left),
        margin,
        Math.max(margin, viewport.width - margin - panel.width),
      ),
      top: clamp(
        point.y - (no_center_y - panel.top),
        margin,
        Math.max(margin, viewport.height - margin - panel.height),
      ),
    }
  }

  const position = computePopoverPosition({
    trigger: {
      top: point.y,
      left: point.x,
      right: point.x,
      bottom: point.y,
      width: 0,
      height: 0,
    },
    panel,
    viewport,
    preferred_side: 'top',
    margin,
    gap,
  })
  return { left: position.left, top: position.top }
}
