import type { PageDirection } from 'web/utils/page-direction'

export type ScrollEdge = 'left' | 'right'

export type ScrollRect = {
  left: number
  right: number
  width: number
}

export function getScrollEdge(direction: PageDirection): ScrollEdge {
  return direction === 'rtl' ? 'right' : 'left'
}

export function getEdgeProbeX(
  direction: PageDirection,
  viewport_width: number,
): number {
  if (viewport_width <= 0) {
    return 0
  }
  return direction === 'rtl' ? viewport_width - 1 : 1
}

export function getScrollAlignmentDelta(
  direction: PageDirection,
  viewer: { left: number, width: number },
  target: { left: number, right: number },
): number {
  if (direction === 'rtl') {
    return target.right - (viewer.left + viewer.width)
  }
  return target.left - viewer.left
}

export function pickEdgePage<T extends ScrollRect>(
  pages: T[],
  direction: PageDirection,
  viewport_width: number,
): T | null {
  const edge = getScrollEdge(direction)
  let selected: T | null = null

  for (const page of pages) {
    if (
      page.width <= 0 ||
      page.right <= 0 ||
      page.left >= viewport_width
    ) {
      continue
    }

    if (selected === null) {
      selected = page
    } else if (
      edge === 'right'
        ? page.left > selected.left
        : page.left < selected.left
    ) {
      selected = page
    }
  }

  return selected
}
