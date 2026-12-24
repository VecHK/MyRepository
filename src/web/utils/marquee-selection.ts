export const MARQUEE_DRAG_THRESHOLD_PX = 5
export const MARQUEE_AUTO_SCROLL_EDGE_PX = 48
export const MARQUEE_AUTO_SCROLL_MAX_STEP_PX = 18

export type RectBounds = {
  left: number
  top: number
  right: number
  bottom: number
}

export type MarqueeBox = RectBounds & {
  width: number
  height: number
}

export type PositionedItemBox<ID> = RectBounds & {
  id: ID
}

export type MarqueeSelectionMode = 'replace' | 'add' | 'toggle'

export type GridBoxRowInput<ID> = {
  items: ReadonlyArray<{ id: ID }>
  leading_empty: number
  height: number
  item_sizes?: ReadonlyArray<{ width: number; height: number }>
}

export function resolveMarqueeSelectionMode(modifiers: {
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
}): MarqueeSelectionMode {
  if (modifiers.metaKey || modifiers.ctrlKey) {
    return 'toggle'
  }
  if (modifiers.shiftKey) {
    return 'add'
  }
  return 'replace'
}

export function buildMarqueeBox(
  start: { x: number; y: number },
  current: { x: number; y: number },
): MarqueeBox {
  const left = Math.min(start.x, current.x)
  const right = Math.max(start.x, current.x)
  const top = Math.min(start.y, current.y)
  const bottom = Math.max(start.y, current.y)
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  }
}

export function boxesIntersect(a: RectBounds, b: RectBounds): boolean {
  return (
    a.left <= b.right
    && a.right >= b.left
    && a.top <= b.bottom
    && a.bottom >= b.top
  )
}

export function collectIntersectingIds<ID>(
  marquee: RectBounds,
  boxes: ReadonlyArray<PositionedItemBox<ID>>,
): ID[] {
  const hit_ids: ID[] = []
  for (const box of boxes) {
    if (boxesIntersect(marquee, box)) {
      hit_ids.push(box.id)
    }
  }
  return hit_ids
}

export function mergeMarqueeSelection<ID>({
  initial_ids,
  hit_ids,
  mode,
}: {
  initial_ids: readonly ID[]
  hit_ids: readonly ID[]
  mode: MarqueeSelectionMode
}): ID[] {
  if (mode === 'replace') {
    return [...hit_ids]
  }
  if (mode === 'add') {
    const seen = new Set<ID>(initial_ids)
    const result = [...initial_ids]
    for (const id of hit_ids) {
      if (!seen.has(id)) {
        seen.add(id)
        result.push(id)
      }
    }
    return result
  }
  const initial_set = new Set<ID>(initial_ids)
  const hit_set = new Set<ID>(hit_ids)
  const result: ID[] = []
  for (const id of initial_ids) {
    if (!hit_set.has(id)) {
      result.push(id)
    }
  }
  for (const id of hit_ids) {
    if (!initial_set.has(id)) {
      result.push(id)
    }
  }
  return result
}

export function computeAutoScrollStep(
  pointer_pos: number,
  edge_start: number,
  edge_end: number,
  edge_zone_px: number = MARQUEE_AUTO_SCROLL_EDGE_PX,
  max_step_px: number = MARQUEE_AUTO_SCROLL_MAX_STEP_PX,
): number {
  const span = edge_end - edge_start
  if (span <= 0) {
    return 0
  }
  const zone = Math.min(edge_zone_px, Math.max(12, span / 4))
  if (pointer_pos < edge_start + zone) {
    const ratio = Math.min(1, (edge_start + zone - pointer_pos) / zone)
    return -Math.max(1, Math.round(ratio * max_step_px))
  }
  if (pointer_pos > edge_end - zone) {
    const ratio = Math.min(1, (pointer_pos - (edge_end - zone)) / zone)
    return Math.max(1, Math.round(ratio * max_step_px))
  }
  return 0
}

export function sameIdList<ID>(a: readonly ID[], b: readonly ID[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return false
    }
  }
  return true
}

export function computeGridLayoutItemBoxes<ID>({
  rows,
  columns,
  grid_width,
  gap_x,
  gap_y,
  dom_overrides,
}: {
  rows: ReadonlyArray<GridBoxRowInput<ID>>
  columns: number
  grid_width: number
  gap_x: number
  gap_y: number
  dom_overrides?: ReadonlyMap<ID, RectBounds>
}): Array<PositionedItemBox<ID>> {
  const safe_columns = Math.max(1, columns)
  const cell_width = Math.max(
    0,
    (grid_width - gap_x * (safe_columns - 1)) / safe_columns,
  )
  const result: Array<PositionedItemBox<ID>> = []
  let row_top = 0

  for (const row of rows) {
    for (let index = 0; index < row.items.length; index += 1) {
      const item = row.items[index]
      if (item === undefined) {
        continue
      }
      const override = dom_overrides?.get(item.id)
      if (override !== undefined) {
        result.push({ id: item.id, ...override })
        continue
      }
      const col = row.leading_empty + index
      const left = col * (cell_width + gap_x)
      const measured = row.item_sizes?.[index]
      const width = measured !== undefined && measured.width > 0
        ? measured.width
        : cell_width
      const height = measured !== undefined && measured.height > 0
        ? measured.height
        : row.height
      result.push({
        id: item.id,
        left,
        top: row_top,
        right: left + width,
        bottom: row_top + height,
      })
    }
    row_top += row.height + gap_y
  }

  return result
}

export function suppressNextClickOnce(): void {
  if (typeof window === 'undefined') {
    return
  }
  let timer = 0
  const handler = (event: MouseEvent) => {
    window.clearTimeout(timer)
    window.removeEventListener('click', handler, true)
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
  }
  window.addEventListener('click', handler, true)
  timer = window.setTimeout(() => {
    window.removeEventListener('click', handler, true)
  }, 120)
}
