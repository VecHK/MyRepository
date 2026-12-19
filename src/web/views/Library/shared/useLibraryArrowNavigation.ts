import { useEffect, type RefObject } from 'react'

import { itemID, type ItemID } from 'server/core/Item'

export type LibraryArrowDirection = 'left' | 'right' | 'up' | 'down'

export type LibraryArrowRect = {
  left: number
  top: number
  right: number
  bottom: number
}

const PRIMARY_TIE_TOLERANCE_PX = 0.5
const FALLBACK_OFFSET_WEIGHT = 2
const SECONDARY_TIE_TOLERANCE_PX = 0.5

const ARROW_KEY_DIRECTIONS: Readonly<Record<string, LibraryArrowDirection>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
}

function center_x(rect: LibraryArrowRect): number {
  return (rect.left + rect.right) / 2
}

function center_y(rect: LibraryArrowRect): number {
  return (rect.top + rect.bottom) / 2
}

function overlaps_y(a: LibraryArrowRect, b: LibraryArrowRect): boolean {
  return a.top < b.bottom && a.bottom > b.top
}

function overlaps_x(a: LibraryArrowRect, b: LibraryArrowRect): boolean {
  return a.left < b.right && a.right > b.left
}

/**
 * Finds the next item in the visual direction of an arrow key.
 * Horizontal movement stays within the current visual row. Vertical
 * movement prefers the current visual column, then falls back to the
 * nearest row item when the next row has no item in that column.
 * A null current index starts at the first (right/down) or last
 * (left/up) item.
 */
export function findNextLibraryArrowItemIndex(
  rects: ReadonlyArray<LibraryArrowRect>,
  current_index: number | null,
  direction: LibraryArrowDirection,
): number | null {
  if (rects.length === 0) {
    return null
  }
  if (current_index === null) {
    return direction === 'left' || direction === 'up'
      ? rects.length - 1
      : 0
  }
  const current = rects[current_index]
  if (current === undefined) {
    return null
  }

  const horizontal = direction === 'left' || direction === 'right'
  const current_x = center_x(current)
  const current_y = center_y(current)
  let best_index: number | null = null
  let best_primary = Number.POSITIVE_INFINITY
  let best_secondary = Number.POSITIVE_INFINITY
  let fallback_index: number | null = null
  let fallback_score = Number.POSITIVE_INFINITY

  for (const [index, candidate] of rects.entries()) {
    if (index === current_index) {
      continue
    }

    const candidate_x = center_x(candidate)
    const candidate_y = center_y(candidate)
    const primary = direction === 'left'
      ? current_x - candidate_x
      : direction === 'right'
        ? candidate_x - current_x
        : direction === 'up'
          ? current_y - candidate_y
          : candidate_y - current_y
    if (primary <= PRIMARY_TIE_TOLERANCE_PX) {
      continue
    }
    const aligned = horizontal
      ? overlaps_y(current, candidate)
      : overlaps_x(current, candidate)
    if (!aligned) {
      if (!horizontal) {
        const score = primary + Math.abs(candidate_x - current_x) * FALLBACK_OFFSET_WEIGHT
        if (score < fallback_score) {
          fallback_index = index
          fallback_score = score
        }
      }
      continue
    }
    const secondary = horizontal
      ? Math.abs(candidate_y - current_y)
      : Math.abs(candidate_x - current_x)
    if (
      primary < best_primary - PRIMARY_TIE_TOLERANCE_PX
      || (Math.abs(primary - best_primary) <= PRIMARY_TIE_TOLERANCE_PX && secondary < best_secondary - SECONDARY_TIE_TOLERANCE_PX)
    ) {
      best_index = index
      best_primary = primary
      best_secondary = secondary
    }
  }

  return best_index ?? fallback_index
}

function isEditingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(
    'input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="combobox"]',
  ) !== null
}

function hasOpenOverlay(): boolean {
  const overlays = document.querySelectorAll<HTMLElement>(
    '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"]',
  )
  for (const overlay of Array.from(overlays)) {
    if (overlay.closest('.coverflow-sidebar-menu') !== null) {
      continue
    }
    if (overlay.getClientRects().length === 0) {
      continue
    }
    return true
  }
  return false
}

function collectLibraryItems(): Array<{
  element: HTMLElement
  item_id: ItemID
  rect: LibraryArrowRect
}> {
  const result: Array<{
    element: HTMLElement
    item_id: ItemID
    rect: LibraryArrowRect
  }> = []
  const elements = document.querySelectorAll<HTMLElement>('[data-library-item-id]')
  for (const element of Array.from(elements)) {
    const raw_id = element.dataset.libraryItemId
    const numeric_id = Number(raw_id)
    const rect = element.getBoundingClientRect()
    if (raw_id === undefined || !Number.isFinite(numeric_id)) {
      continue
    }
    if (rect.width <= 0 || rect.height <= 0) {
      continue
    }
    result.push({
      element,
      item_id: itemID(numeric_id),
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      },
    })
  }
  return result
}

export function useLibraryArrowNavigation({
  root_ref,
  selected_id_list,
  on_select_only,
}: {
  root_ref: RefObject<HTMLElement | null>
  selected_id_list: ReadonlyArray<ItemID>
  on_select_only: (item_id: ItemID) => void
}): void {
  useEffect(() => {
    const on_key_down = (event: KeyboardEvent) => {
      const direction = ARROW_KEY_DIRECTIONS[event.key]
      if (
        direction === undefined
        || event.altKey
        || event.ctrlKey
        || event.metaKey
        || event.shiftKey
        || event.defaultPrevented
        || event.isComposing
        || isEditingTarget(event.target)
        || hasOpenOverlay()
      ) {
        return
      }

      const candidates = collectLibraryItems()
      if (candidates.length === 0) {
        return
      }

      let current_index: number | null = null
      for (let index = selected_id_list.length - 1; index >= 0; index -= 1) {
        const candidate_index = candidates.findIndex(
          candidate => candidate.item_id === selected_id_list[index],
        )
        if (candidate_index !== -1) {
          current_index = candidate_index
          break
        }
      }
      if (current_index === null) {
        // CoverFlow shows its first item as active before anything is selected.
        const active_index = candidates.findIndex(
          candidate => candidate.element.getAttribute('aria-current') === 'true',
        )
        if (active_index !== -1) {
          current_index = active_index
        }
      }

      const target_index = findNextLibraryArrowItemIndex(
        candidates.map(candidate => candidate.rect),
        current_index,
        direction,
      )
      if (target_index === null) {
        return
      }
      const target = candidates[target_index]
      if (!root_ref.current?.contains(target.element)) {
        return
      }

      event.preventDefault()
      on_select_only(target.item_id)
      target.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }

    window.addEventListener('keydown', on_key_down)
    return () => {
      window.removeEventListener('keydown', on_key_down)
    }
  }, [on_select_only, root_ref, selected_id_list])
}
