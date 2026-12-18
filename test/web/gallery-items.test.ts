import { itemID, parseRawItem } from '../../src/server/core/Item'
import { orderGalleryChildItems } from '../../src/web/views/Library/shared/gallery-items'
import { initPlainRawItem } from '../server/common'

test('orders gallery children by the gallery original list and skips missing items', () => {
  const first = parseRawItem({
    ...initPlainRawItem(10),
    id: itemID(10),
    title: 'first',
  })
  const second = parseRawItem({
    ...initPlainRawItem(11),
    id: itemID(11),
    title: 'second',
  })

  expect(orderGalleryChildItems(
    [itemID(11), itemID(999), itemID(10)],
    [first, second],
  ).map(item => item.id)).toEqual([itemID(11), itemID(10)])
})
