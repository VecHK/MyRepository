import { parseRawItem } from '../../src/server/core/Item'
import { tagID } from '../../src/server/core/Tag'
import {
  getNextRepositoryTabIndex,
  parseRepositoryTab,
  sortRepositoryTabs,
  type RepositoryTab,
} from '../../src/web/views/RepositoryTabs/tab-data'
import { serializeListingAttribute } from '../../src/web/views/ListingBar/listing-data'
import { initPlainRawItem } from '../server/common'

const listing = {
  desc: true,
  sort_by: 'id' as const,
  value_table: {},
  client_filter_rules: [],
}

test('parses a repository tab item', () => {
  const item = parseRawItem({
    ...initPlainRawItem(7),
    title: 'Reading',
    tags: [tagID(3)],
    attributes: {
      listing: serializeListingAttribute(listing),
      index: 2,
    },
  })

  expect(parseRepositoryTab(item)).toMatchObject({
    id: 7,
    name: 'Reading',
    index: 2,
    listing,
  })
})

test('sorts tabs by index and then item ID', () => {
  const tabs = [
    { id: 9, index: 2 },
    { id: 2, index: 1 },
    { id: 3, index: 1 },
  ] as RepositoryTab[]

  expect(sortRepositoryTabs(tabs).map(tab => tab.id)).toEqual([2, 3, 9])
})

test('calculates the next tab index', () => {
  expect(getNextRepositoryTabIndex([])).toBe(0)
  expect(getNextRepositoryTabIndex([
    { index: 0 },
    { index: 4 },
  ] as RepositoryTab[])).toBe(5)
})
