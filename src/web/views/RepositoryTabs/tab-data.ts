import type { Item, ItemID } from 'server/core/Item'
import {
  parseListingAttribute,
  serializeListingAttribute,
  type ListingData,
} from '../ListingBar/listing-data'

export const REPOSITORY_TAB_TAG_NAME = 'type/repository_tab'

export type RepositoryTab = {
  id: ItemID
  name: string
  index: number
  listing: ListingData
  attributes: Item['attributes']
}

export function parseRepositoryTab(item: Item): RepositoryTab {
  const raw_index = item.attributes.index
  const index = (
    typeof raw_index === 'number' &&
    Number.isSafeInteger(raw_index)
  ) ? raw_index : Number(item.id)

  return {
    id: item.id,
    name: item.title,
    index,
    listing: parseListingAttribute(item.attributes.listing),
    attributes: item.attributes,
  }
}

export function sortRepositoryTabs(tabs: RepositoryTab[]): RepositoryTab[] {
  return [...tabs].sort((a, b) => {
    if (a.index !== b.index) {
      return a.index - b.index
    }
    return Number(a.id) - Number(b.id)
  })
}

export function getNextRepositoryTabIndex(tabs: RepositoryTab[]): number {
  if (tabs.length === 0) {
    return 0
  }
  return Math.max(...tabs.map(tab => tab.index)) + 1
}

export function serializeTabListing(listing: ListingData): string {
  return serializeListingAttribute(listing)
}
