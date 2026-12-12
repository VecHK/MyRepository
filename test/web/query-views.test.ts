import { parseRawItem } from '../../src/server/core/Item'
import { tagID } from '../../src/server/core/Tag'
import {
  getNextQueryViewIndex,
  parseQueryView,
  sortQueryViews,
  type QueryView,
} from '../../src/web/views/QueryViews/query-view-data'
import { serializeListingAttribute } from '../../src/web/views/ListingBar/listing-data'
import { initPlainRawItem } from '../server/common'

const listing = {
  desc: true,
  sort_by: 'id' as const,
  value_table: {},
  client_filter_rules: [],
}

test('parses a query view item', () => {
  const item = parseRawItem({
    ...initPlainRawItem(7),
    title: 'Reading',
    tags: [tagID(3)],
    attributes: {
      listing: serializeListingAttribute(listing),
      index: 2,
    },
  })

  expect(parseQueryView(item)).toMatchObject({
    id: 7,
    name: 'Reading',
    index: 2,
    listing,
  })
})

test('sorts query views by index and then item ID', () => {
  const views = [
    { id: 9, index: 2 },
    { id: 2, index: 1 },
    { id: 3, index: 1 },
  ] as QueryView[]

  expect(sortQueryViews(views).map(view => view.id)).toEqual([2, 3, 9])
})

test('calculates the next query view index', () => {
  expect(getNextQueryViewIndex([])).toBe(0)
  expect(getNextQueryViewIndex([
    { index: 0 },
    { index: 4 },
  ] as QueryView[])).toBe(5)
})
