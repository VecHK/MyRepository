import type { Item } from 'server/core/Item'
import {
  LAST_READ_POSITION_ATTRIBUTE,
  normalizeLastReadPosition,
} from '../../components/MangaViewer/last-read'

export type ReadingState =
  | { kind: 'new' }
  | { kind: 'reading', percent: number }
  | { kind: 'finished' }

export type LibraryViewId = string

export const LIBRARY_VIEW_MODE_STORAGE_KEY = 'library-view-mode'

export function getChildrenCount(item: Item): number {
  return Array.isArray(item.original) ? item.original.length : 0
}

export function getBookDepth(item: Item, max_depth: number = 300): number {
  return Math.min(getChildrenCount(item), max_depth)
}

export function getReadingState(item: Item): ReadingState {
  const page_ids = Array.isArray(item.original) ? item.original : []
  if (page_ids.length === 0) {
    return { kind: 'new' }
  }

  const last_read_position = normalizeLastReadPosition(
    item.attributes[LAST_READ_POSITION_ATTRIBUTE],
    page_ids,
  )
  if (last_read_position === null) {
    return { kind: 'new' }
  }

  const index = page_ids.indexOf(last_read_position)
  if (index === -1) {
    return { kind: 'new' }
  }

  const percent = Math.max(
    1,
    Math.round(((index + 1) / page_ids.length) * 100),
  )
  if (percent >= 100) {
    return { kind: 'finished' }
  }
  return { kind: 'reading', percent }
}

export function parseLibraryViewId(
  value: unknown,
  valid_ids: readonly LibraryViewId[],
  fallback: LibraryViewId,
): LibraryViewId {
  return (
    typeof value === 'string' &&
    valid_ids.includes(value)
  ) ? value : fallback
}

export function loadLibraryViewId(
  valid_ids: readonly LibraryViewId[],
  fallback: LibraryViewId,
  storage: Pick<Storage, 'getItem'> = window.localStorage,
): LibraryViewId {
  try {
    return parseLibraryViewId(
      storage.getItem(LIBRARY_VIEW_MODE_STORAGE_KEY),
      valid_ids,
      fallback,
    )
  } catch {
    return fallback
  }
}

export function saveLibraryViewId(
  view_id: LibraryViewId,
  storage: Pick<Storage, 'setItem'> = window.localStorage,
): void {
  try {
    storage.setItem(LIBRARY_VIEW_MODE_STORAGE_KEY, view_id)
  } catch {
    // localStorage 不可用时只保留本次会话状态
  }
}
