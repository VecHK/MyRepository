import { itemID, parseRawItem } from '../../src/server/core/Item'
import {
  getBookDepth,
  getChildrenCount,
  getReadingState,
  loadLibraryViewId,
  parseLibraryViewId,
  saveLibraryViewId,
} from '../../src/web/views/Library/display'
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

test('children count and capped book depth', () => {
  expect(getChildrenCount(item_with(null))).toBe(0)
  expect(getChildrenCount(item_with([itemID(10), itemID(11)]))).toBe(2)
  expect(getBookDepth(item_with(Array.from({ length: 80 }, (_, index) => itemID(index + 1))))).toBe(80)
  expect(getBookDepth(item_with(Array.from({ length: 400 }, (_, index) => itemID(index + 1))))).toBe(300)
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
