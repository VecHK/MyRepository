import type { Item, ItemID } from '../../../shared/item'
import type { LibraryViewId } from '../Library/display'
import {
  parseListingAttribute,
  serializeListingAttribute,
  type ListingData,
} from '../ListingBar/listing-data'

// 持久化 tag 名称保持兼容；UI 与前端模型统一称为 query view。
export const QUERY_VIEW_TAG_NAME = 'sys/repository_query'
export const QUERY_VIEW_VIEW_MODE_ATTRIBUTE = 'view_mode'

export type QueryView = {
  id: ItemID
  name: string
  index: number
  listing: ListingData
  view_mode: LibraryViewId | null
  attributes: Item['attributes']
}

export function parseQueryViewViewMode(
  attributes: Item['attributes'],
): LibraryViewId | null {
  const raw_view_mode = attributes[QUERY_VIEW_VIEW_MODE_ATTRIBUTE]
  return typeof raw_view_mode === 'string'
    ? raw_view_mode as LibraryViewId
    : null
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
    view_mode: parseQueryViewViewMode(item.attributes),
    attributes: item.attributes,
  }
}

export function withQueryViewAttributes(
  view: QueryView,
  attributes: Item['attributes'],
): QueryView {
  return {
    ...view,
    attributes,
    listing: parseListingAttribute(attributes.listing),
    view_mode: parseQueryViewViewMode(attributes),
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
