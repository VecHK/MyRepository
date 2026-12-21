import { itemID } from '../../src/shared/item'
import { orderGalleryChildItems } from '../../src/web/views/Library/shared/gallery-items'
import { makeItemView } from './item-view-fixtures'

test('orders gallery children by the gallery original list and skips missing items', () => {
  const first = makeItemView({
    id: itemID(10),
    title: 'first',
  })
  const second = makeItemView({
    id: itemID(11),
    title: 'second',
  })

  expect(orderGalleryChildItems(
    [itemID(11), itemID(999), itemID(10)],
    [first, second],
  ).map(item => item.id)).toEqual([itemID(11), itemID(10)])
})
