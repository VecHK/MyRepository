import { item_tag_ids } from '../../../shared/item'
import type { Item, ItemID } from '../../../shared/item'
import type { TagID } from '../../../shared/tag'
import type { LibraryTagInfo } from './shared/useLibraryTagInfo'
import {
  LAST_READ_POSITION_ATTRIBUTE,
  normalizeLastReadPosition,
} from '../../components/MangaViewer/last-read'

const ISO_DATE_LENGTH = 10
const ISO_DATE_TIME_LENGTH = 19
const PERCENT_MAX = 100

export type ReadingState =
  | { kind: 'new' }
  | { kind: 'reading', percent: number }
  | { kind: 'finished' }

export type LibraryViewId = string

export function getChildrenCount(item: Item): number {
  return item.children.length
}

export function formatItemDate(date: Date | null): string {
  return date === null ? '未设置' : date.toISOString().slice(0, ISO_DATE_LENGTH)
}

export function formatItemDateTime(date: Date | null): string {
  return date === null
    ? '未设置'
    : date.toISOString().slice(0, ISO_DATE_TIME_LENGTH).replace('T', ' ')
}

export function hasMediaTypeTag(
  item: Item,
  media_type_tag_ids: ReadonlySet<TagID>,
): boolean {
  return item_tag_ids(item).some(tag_id => media_type_tag_ids.has(tag_id))
}

export function getUnreadTagLabel(
  item: Item,
  tag_info: LibraryTagInfo,
): string | null {
  for (const tag_id of item_tag_ids(item)) {
    const media_name = tag_info.media_names.get(tag_id)
    if (media_name !== undefined) {
      return media_name
    }
  }

  for (const tag_id of item_tag_ids(item)) {
    const type_name = tag_info.type_names.get(tag_id)
    if (type_name !== undefined) {
      return type_name
    }
  }

  return null
}

export function getReadingState(item: Item): ReadingState {
  const page_ids: ItemID[] = item.children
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
  if (percent >= PERCENT_MAX) {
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
