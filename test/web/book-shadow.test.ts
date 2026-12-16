import type { Item } from '../../src/server/core/Item'
import {
  BOOK_SHADOW_COLOR,
  getBookCoverShadow,
  getBookShadowStyle,
  getBookShadowWeight,
} from '../../src/web/views/Bookshelf/book-shadow'

function makeItem(pages: number): Item {
  return {
    original: Array.from({ length: pages }, (_, index) => index + 1),
  } as unknown as Item
}

test('book shadow weight follows the page-count table', () => {
  expect(getBookShadowWeight(0)).toBe(0)
  expect(getBookShadowWeight(1)).toBe(2)
  expect(getBookShadowWeight(63)).toBe(2)
  expect(getBookShadowWeight(64)).toBe(4)
  expect(getBookShadowWeight(127)).toBe(4)
  expect(getBookShadowWeight(128)).toBe(6)
  expect(getBookShadowWeight(255)).toBe(6)
  expect(getBookShadowWeight(256)).toBe(8)
  expect(getBookShadowWeight(2000)).toBe(8)
})

test('zero-weight books only get the edge shadow', () => {
  expect(getBookCoverShadow(0)).toBe(`0 0 2px ${BOOK_SHADOW_COLOR}`)
})

test('page-count shadows use the bottom-only spread formula', () => {
  expect(getBookCoverShadow(1)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 2px 2px -2px ${BOOK_SHADOW_COLOR}`,
  )
  expect(getBookCoverShadow(64)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 4px 4px -4px ${BOOK_SHADOW_COLOR}`,
  )
  expect(getBookCoverShadow(128)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 6px 6px -6px ${BOOK_SHADOW_COLOR}`,
  )
  expect(getBookCoverShadow(256)).toBe(
    `0 0 2px ${BOOK_SHADOW_COLOR}, 0 8px 8px -8px ${BOOK_SHADOW_COLOR}`,
  )
})

test('book item shadow style reads pages from original', () => {
  expect(getBookShadowStyle(makeItem(0))).toEqual({
    boxShadow: `0 0 2px ${BOOK_SHADOW_COLOR}`,
  })
  expect(getBookShadowStyle(makeItem(64))).toEqual({
    boxShadow: `0 0 2px ${BOOK_SHADOW_COLOR}, 0 4px 4px -4px ${BOOK_SHADOW_COLOR}`,
  })
})
