import type { Item } from 'server/core/Item'
import type { TagID } from 'server/core/Tag'
import { getPageDirection, type PageDirection } from 'web/utils/page-direction'
import {
  getBookFrontThumb,
  getBookTexture,
  isBookTextureV2,
} from '../Bookshelf/book-texture'

export type RackBookBinding = 'spine' | 'no-spine'
export type RackBookCurlCorner = 'top-left' | 'top-right' | null
export type RackTagTypeNames = ReadonlyMap<TagID, string> | null
export type RackBookCoverSize = {
  width: number
  height: number
}

export const SPINE_BINDING_MIN_PAGES = 64
export const RACK_STAPLE_COUNT = 2
export const RACK_DIRECTION_TAG_NAMES = [
  'type/manga',
  'type/doujinshi',
] as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

const PLACEHOLDER_COVER_SIZE = {
  width: 157,
  height: 220,
} as const

export function getRackBookCoverSize(item: Item): RackBookCoverSize {
  const config = getBookTexture(item)
  if (isBookTextureV2(config)) {
    const direction = getPageDirection(item) ?? 'rtl'
    const front = getBookFrontThumb(config, direction)
    if (front.width > 0 && front.height > 0) {
      return { width: front.width, height: front.height }
    }
  }
  if (item.cover_width > 0 && item.cover_height > 0) {
    return {
      width: item.cover_width,
      height: item.cover_height,
    }
  }
  return { ...PLACEHOLDER_COVER_SIZE }
}

export function isRackBookLandscape(item: Item): boolean {
  const size = getRackBookCoverSize(item)
  return size.width > size.height
}

export function getRackBookPageCount(item: Item): number {
  return Array.isArray(item.original) ? item.original.length : 0
}

export function getRackBookBinding(item: Item): RackBookBinding {
  const config = getBookTexture(item)
  if (config !== null) {
    return config.mode === 'no-spine' ? 'no-spine' : 'spine'
  }
  return getRackBookPageCount(item) > SPINE_BINDING_MIN_PAGES
    ? 'spine'
    : 'no-spine'
}

export function getRackBookThickness(
  item: Item,
  binding: RackBookBinding = getRackBookBinding(item),
): number {
  const page_count = getRackBookPageCount(item)
  if (binding === 'no-spine') {
    return Math.round(clamp(4 + page_count * 0.04, 4, 8))
  }
  return Math.round(clamp(6 + page_count * 0.05, 6, 18))
}

export function getRackBookDirection(
  item: Item,
  type_names: RackTagTypeNames,
): PageDirection | null {
  const explicit = getPageDirection(item)
  if (explicit !== null) {
    return explicit
  }
  if (type_names === null) {
    return null
  }
  const has_direction_tag = item.tags.some(tag_id => {
    const tag_name = type_names.get(tag_id)
    return RACK_DIRECTION_TAG_NAMES.some(name => name === tag_name)
  })
  return has_direction_tag ? 'rtl' : null
}

export function getRackBookCurlCorner(
  direction: PageDirection | null,
): RackBookCurlCorner {
  if (direction === 'rtl') {
    return 'top-left'
  }
  if (direction === 'ltr') {
    return 'top-right'
  }
  return null
}

export function getRackBookStapleCount(
  binding: RackBookBinding,
  direction: PageDirection | null,
): number {
  return binding === 'no-spine' && direction !== null
    ? RACK_STAPLE_COUNT
    : 0
}
