import type { Item } from 'server/core/Item'
import type { TagID } from 'server/core/Tag'
import type { LibraryTagInfo } from './shared/useLibraryTagInfo'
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

export function getCoverRightInset(
  frame_width: number,
  image_width: number,
): number {
  return Math.max(0, (frame_width - image_width) / 2)
}

export function formatItemDate(date: Date | null): string {
  return date === null ? '未设置' : date.toISOString().slice(0, 10)
}

export function hasMediaTypeTag(
  item: Item,
  media_type_tag_ids: ReadonlySet<TagID>,
): boolean {
  return item.tags.some(tag_id => media_type_tag_ids.has(tag_id))
}

export function getUnreadTagLabel(
  item: Item,
  tag_info: LibraryTagInfo,
): string | null {
  for (const tag_id of item.tags) {
    const media_name = tag_info.media_names.get(tag_id)
    if (media_name !== undefined) {
      return media_name
    }
  }

  for (const tag_id of item.tags) {
    const type_name = tag_info.type_names.get(tag_id)
    if (type_name !== undefined) {
      return type_name
    }
  }

  return null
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
