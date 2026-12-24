import { useEffect, type RefObject } from 'react'

import { itemID, type ItemID } from '../../../../shared/item'

export type LibraryArrowDirection = 'left' | 'right' | 'up' | 'down'

export type LibraryArrowRect = {
  left: number
  top: number
  right: number
  bottom: number
}

type LibraryArrowCandidate = {
  element: HTMLElement
  item_id: ItemID
  rect: LibraryArrowRect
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

function collectLibraryItems(root: HTMLElement): LibraryArrowCandidate[] {
  const result: LibraryArrowCandidate[] = []
  const elements = root.querySelectorAll<HTMLElement>('[data-library-item-id]')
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

export function findNextLibraryArrowItemOutsideWindow(
  candidates: LibraryArrowCandidate[],
  all_item_ids: ReadonlyArray<ItemID>,
  selected_id_list: ReadonlyArray<ItemID>,
  direction: LibraryArrowDirection,
): ItemID | null {
  let current_index: number | null = null
  for (let index = selected_id_list.length - 1; index >= 0; index -= 1) {
    const candidate_index = all_item_ids.indexOf(selected_id_list[index])
    if (candidate_index !== -1) {
      current_index = candidate_index
      break
    }
  }
  if (current_index === null) {
    const active_id = candidates.find(candidate => (
      candidate.element.getAttribute('aria-current') === 'true'
    ))?.item_id
    if (active_id !== undefined) {
      current_index = all_item_ids.indexOf(active_id)
    }
  }

  const row_counts = new Map<number, number>()
  for (const candidate of candidates) {
    const row = Math.round(center_y(candidate.rect))
    row_counts.set(row, (row_counts.get(row) ?? 0) + 1)
  }
  const column_count = Math.max(1, ...row_counts.values())
  const has_multiple_rows = row_counts.size > 1
  if (
    (direction === 'up' || direction === 'down')
    && !has_multiple_rows
  ) {
    return null
  }

  let target_index: number | null
  if (current_index === null) {
    target_index = direction === 'left' || direction === 'up'
      ? all_item_ids.length - 1
      : 0
  } else {
    if (has_multiple_rows && (direction === 'left' || direction === 'right')) {
      const column_index = current_index % column_count
      if (direction === 'left' && column_index === 0) {
        return null
      }
      if (direction === 'right' && column_index === column_count - 1) {
        return null
      }
    }
    const step = direction === 'left' || direction === 'right'
      ? 1
      : column_count
    target_index = current_index
      + (direction === 'left' || direction === 'up' ? -step : step)
  }
  if (
    target_index === null
    || target_index < 0
    || target_index >= all_item_ids.length
  ) {
    return null
  }
  return all_item_ids[target_index]
}

export function useLibraryArrowNavigation({
  root_ref,
  selected_id_list,
  all_item_ids,
  on_select_only,
}: {
  root_ref: RefObject<HTMLElement | null>
  selected_id_list: ReadonlyArray<ItemID>
  all_item_ids?: ReadonlyArray<ItemID>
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

      const root = root_ref.current
      if (!root || root.closest('[data-active="false"], [inert]')) return
      const owner = root.closest('.workspace-pane')
      if (owner && owner.querySelectorAll('.library-view').length > 1 &&
          !root.contains(document.activeElement) && !selected_id_list.length) return
      const candidates = collectLibraryItems(root)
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

      if (
        all_item_ids !== undefined
        && candidates.length < all_item_ids.length
      ) {
        const target_item_id = findNextLibraryArrowItemOutsideWindow(
          candidates,
          all_item_ids,
          selected_id_list,
          direction,
        )
        if (target_item_id === null) {
          return
        }
        event.preventDefault()
        on_select_only(target_item_id)
        return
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
  }, [all_item_ids, on_select_only, root_ref, selected_id_list])
}
