import { itemID } from '../../src/server/core/Item'
import { normalizeLastReadPosition } from '../../src/web/components/MangaViewer/last-read'

const page_ids = [itemID(0), itemID(1), itemID(5), itemID(12)]

test('normalizeLastReadPosition 接受数字和数字字符串', () => {
  expect(normalizeLastReadPosition(5, page_ids)).toBe(5)
  expect(normalizeLastReadPosition('5', page_ids)).toBe(5)
  expect(normalizeLastReadPosition(' 12 ', page_ids)).toBe(12)
  expect(normalizeLastReadPosition(0, page_ids)).toBe(0)
})

test('normalizeLastReadPosition 拒绝非法值', () => {
  expect(normalizeLastReadPosition(undefined, page_ids)).toBeNull()
  expect(normalizeLastReadPosition(null, page_ids)).toBeNull()
  expect(normalizeLastReadPosition('', page_ids)).toBeNull()
  expect(normalizeLastReadPosition('abc', page_ids)).toBeNull()
  expect(normalizeLastReadPosition(1.5, page_ids)).toBeNull()
  expect(normalizeLastReadPosition(-1, page_ids)).toBeNull()
  expect(normalizeLastReadPosition(true, page_ids)).toBeNull()
  expect(normalizeLastReadPosition([5], page_ids)).toBeNull()
  expect(normalizeLastReadPosition(999, page_ids)).toBeNull()
})
