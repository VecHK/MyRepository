import { itemID, type Item } from '../../src/shared/item'
import { makeItemView } from './item-view-fixtures'
import {
  BOOK_SHADOW_COLOR,
  BOOK_SHADOW_WEIGHT_TABLE,
  getBookCoverShadow,
  getBookShadowStyle,
  getBookShadowWeight,
} from '../../src/web/views/Bookshelf/book-shadow'

function makeItem(pages: number): Item {
  return makeItemView({
    children: Array.from({ length: pages }, (_, index) => itemID(index + 1)),
  })
}

function weight_at(min_pages: number): number {
  const row = BOOK_SHADOW_WEIGHT_TABLE.find(item => item.min_pages === min_pages)
  if (row === undefined) {
    throw new Error(`missing book shadow weight row: ${min_pages}`)
  }
  return row.weight
}

test('book shadow weight follows the page-count table', () => {
  expect(getBookShadowWeight(0)).toBe(weight_at(0))
  expect(getBookShadowWeight(1)).toBe(weight_at(1))
  expect(getBookShadowWeight(63)).toBe(weight_at(1))
  expect(getBookShadowWeight(64)).toBe(weight_at(64))
  expect(getBookShadowWeight(127)).toBe(weight_at(64))
  expect(getBookShadowWeight(128)).toBe(weight_at(128))
  expect(getBookShadowWeight(255)).toBe(weight_at(128))
  expect(getBookShadowWeight(256)).toBe(weight_at(256))
  expect(getBookShadowWeight(2000)).toBe(weight_at(256))
})

test('zero-weight books only get the edge shadow', () => {
  expect(getBookCoverShadow(0)).toBe(`0 0 2px ${BOOK_SHADOW_COLOR}`)
})

test('page-count shadows use the bottom-only spread formula', () => {
  expect(getBookCoverShadow(1)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 ${weight_at(1)}px ${weight_at(1)}px -${weight_at(1)}px ${BOOK_SHADOW_COLOR}`,
  )
  expect(getBookCoverShadow(64)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 ${weight_at(64)}px ${weight_at(64)}px -${weight_at(64)}px ${BOOK_SHADOW_COLOR}`,
  )
  expect(getBookCoverShadow(128)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 ${weight_at(128)}px ${weight_at(128)}px -${weight_at(128)}px ${BOOK_SHADOW_COLOR}`,
  )
  expect(getBookCoverShadow(256)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 ${weight_at(256)}px ${weight_at(256)}px -${weight_at(256)}px ${BOOK_SHADOW_COLOR}`,
  )
})

test('book item shadow style reads pages from children', () => {
  expect(getBookShadowStyle(makeItem(0))).toEqual({
    boxShadow: `0 0 2px ${BOOK_SHADOW_COLOR}`,
  })
  expect(getBookShadowStyle(makeItem(64))).toEqual({
    boxShadow: `0 0 2px ${BOOK_SHADOW_COLOR}, 0 ${weight_at(64)}px ${weight_at(64)}px -${weight_at(64)}px ${BOOK_SHADOW_COLOR}`,
  })
})
