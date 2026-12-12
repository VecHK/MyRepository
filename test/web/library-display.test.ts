import { itemID, parseRawItem } from '../../src/server/core/Item'
import { tagID } from '../../src/server/core/Tag'
import {
  getBookDepth,
  getChildrenCount,
  formatItemDate,
  getCoverRightInset,
  getReadingState,
  getUnreadTagLabel,
  hasMediaTypeTag,
  loadLibraryViewId,
  parseLibraryViewId,
  saveLibraryViewId,
} from '../../src/web/views/Library/display'
import type { LibraryTagInfo } from '../../src/web/views/Library/shared/useLibraryTagInfo'
import { initPlainRawItem } from '../server/common'

function item_with(original: null | number[], last_read_position?: number) {
  return parseRawItem({
    ...initPlainRawItem(1),
    original,
    attributes: last_read_position === undefined
      ? {}
      : { last_read_position },
  })
}

test('items without last_read_position are new', () => {
  expect(getReadingState(item_with(null))).toEqual({ kind: 'new' })
  expect(getReadingState(item_with([itemID(10), itemID(11)]))).toEqual({ kind: 'new' })
})

test('reading progress is based on the last read page position', () => {
  expect(getReadingState(item_with([
    itemID(10), itemID(11), itemID(12), itemID(13),
  ], 12))).toEqual({ kind: 'reading', percent: 75 })

  expect(getReadingState(item_with([
    itemID(10), itemID(11),
  ], 11))).toEqual({ kind: 'finished' })
})

test('invalid last read positions are treated as new', () => {
  expect(getReadingState(item_with([itemID(10), itemID(11)], 99))).toEqual({ kind: 'new' })
  expect(getReadingState(item_with(null, 10))).toEqual({ kind: 'new' })
})

test('item dates use a stable YYYY-MM-DD format', () => {
  expect(formatItemDate(new Date('2026-12-12T11:00:00+08:00'))).toBe('2026-12-12')
  expect(formatItemDate(null)).toBe('未设置')
})

test('cover right inset tracks the visible image width', () => {
  expect(getCoverRightInset(200, 160)).toBe(20)
  expect(getCoverRightInset(200, 200)).toBe(0)
  expect(getCoverRightInset(200, 220)).toBe(0)
  expect(getCoverRightInset(200, 0)).toBe(100)
})

test('children count and capped book depth', () => {
  expect(getChildrenCount(item_with(null))).toBe(0)
  expect(getChildrenCount(item_with([itemID(10), itemID(11)]))).toBe(2)
  expect(getBookDepth(item_with(Array.from({ length: 80 }, (_, index) => itemID(index + 1))))).toBe(80)
  expect(getBookDepth(item_with(Array.from({ length: 400 }, (_, index) => itemID(index + 1))))).toBe(300)
})

test('detects media type tags', () => {
  const media_type_tag_ids = new Set([
    tagID(1),
    tagID(2),
    tagID(3),
    tagID(4),
    tagID(5),
  ])
  const tagged = parseRawItem({
    ...initPlainRawItem(1),
    tags: [tagID(3)],
  })
  const untagged = parseRawItem({
    ...initPlainRawItem(2),
    tags: [tagID(9)],
  })
  const empty = parseRawItem({
    ...initPlainRawItem(3),
    tags: [],
  })

  expect(hasMediaTypeTag(tagged, media_type_tag_ids)).toBe(true)
  expect(hasMediaTypeTag(untagged, media_type_tag_ids)).toBe(false)
  expect(hasMediaTypeTag(empty, media_type_tag_ids)).toBe(false)
})

test('shows the media tag first, then falls back to the type tag', () => {
  const tag_info: LibraryTagInfo = {
    allowed_type_ids: new Set([tagID(101)]),
    media_names: new Map([[tagID(9), 'media/picture']]),
    type_names: new Map([
      [tagID(8), 'type/author'],
      [tagID(101), 'type/manga'],
    ]),
  }

  const media_and_type = parseRawItem({
    ...initPlainRawItem(1),
    tags: [tagID(8), tagID(9)],
  })
  const type_only = parseRawItem({
    ...initPlainRawItem(2),
    tags: [tagID(8)],
  })
  const unknown_only = parseRawItem({
    ...initPlainRawItem(3),
    tags: [tagID(77)],
  })
  const empty = parseRawItem({
    ...initPlainRawItem(4),
    tags: [],
  })

  expect(getUnreadTagLabel(media_and_type, tag_info)).toBe('media/picture')
  expect(getUnreadTagLabel(type_only, tag_info)).toBe('type/author')
  expect(getUnreadTagLabel(unknown_only, tag_info)).toBe(null)
  expect(getUnreadTagLabel(empty, tag_info)).toBe(null)
})

test('view id defaults to the fallback and ignores invalid values', () => {
  const valid_ids = ['grid', 'list']
  expect(parseLibraryViewId(null, valid_ids, 'grid')).toBe('grid')
  expect(parseLibraryViewId('list', valid_ids, 'grid')).toBe('list')
  expect(parseLibraryViewId('table', valid_ids, 'grid')).toBe('grid')
})

test('view id can be loaded and saved', () => {
  const valid_ids = ['grid', 'list']
  const storage = {
    value: null as string | null,
    getItem() { return this.value },
    setItem(_key: string, value: string) { this.value = value },
  }

  expect(loadLibraryViewId(valid_ids, 'grid', storage)).toBe('grid')
  saveLibraryViewId('list', storage)
  expect(loadLibraryViewId(valid_ids, 'grid', storage)).toBe('list')
})
