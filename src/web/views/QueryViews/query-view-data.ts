import type { Item, ItemID } from 'server/core/Item'
import {
  parseListingAttribute,
  serializeListingAttribute,
  type ListingData,
} from '../ListingBar/listing-data'

// 持久化 tag 名称保持兼容；UI 与前端模型统一称为 query view。
export const QUERY_VIEW_TAG_NAME = 'type/repository_tab'

export type QueryView = {
  id: ItemID
  name: string
  index: number
  listing: ListingData
  attributes: Item['attributes']
}

export function parseQueryView(item: Item): QueryView {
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

export function sortQueryViews(views: QueryView[]): QueryView[] {
  return [...views].sort((a, b) => {
    if (a.index !== b.index) {
      return a.index - b.index
    }
    return Number(a.id) - Number(b.id)
  })
}

export function getNextQueryViewIndex(views: QueryView[]): number {
  if (views.length === 0) {
    return 0
  }
  return Math.max(...views.map(view => view.index)) + 1
}

export function serializeQueryViewListing(listing: ListingData): string {
  return serializeListingAttribute(listing)
}
