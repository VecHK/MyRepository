import { item_tag_ids } from '../../../shared/item'
import type { Item } from '../../../shared/item'
import type { TagID } from '../../../shared/tag'
import { getPageDirection, type PageDirection } from 'web/utils/page-direction'
import {
  getBookFrontThumb,
  getBookTexture,
  isBookTextureV2,
} from './book-texture'

export type BookBinding = 'spine' | 'no-spine'
export type BookTagTypeNames = ReadonlyMap<TagID, string> | null
export type BookCoverSize = {
  width: number
  height: number
}

export const SPINE_BINDING_MIN_PAGES = 64
export const BOOK_STAPLE_COUNT = 2
export const BOOK_DIRECTION_TAG_NAMES = [
  'type/manga',
  'type/doujinshi',
] as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

const NO_SPINE_THICKNESS_BASE = 4
const NO_SPINE_THICKNESS_PER_PAGE = 0.04
const NO_SPINE_THICKNESS_MAX = 8
const SPINE_THICKNESS_BASE = 6
const SPINE_THICKNESS_PER_PAGE = 0.05
const SPINE_THICKNESS_MAX = 18

const PLACEHOLDER_COVER_SIZE = {
  width: 157,
  height: 220,
} as const

export function getBookCoverSize(item: Item): BookCoverSize {
  const config = getBookTexture(item)
  if (isBookTextureV2(config)) {
    const direction = getPageDirection(item) ?? 'rtl'
    const front = getBookFrontThumb(config, direction)
    if (front.width > 0 && front.height > 0) {
      return { width: front.width, height: front.height }
    }
  }
  if (item.cover !== null && item.cover.width > 0 && item.cover.height > 0) {
    return {
      width: item.cover.width,
      height: item.cover.height,
    }
  }
  return { ...PLACEHOLDER_COVER_SIZE }
}

export function isBookLandscape(item: Item): boolean {
  const size = getBookCoverSize(item)
  return size.width > size.height
}

export function getBookPageCount(item: Item): number {
  return item.children.length
}

export function isBookBindingEligible(item: Item): boolean {
  return item.children.length > 0
}

export function getBookBinding(item: Item): BookBinding {
  const config = getBookTexture(item)
  if (config !== null) {
    return config.mode === 'no-spine' ? 'no-spine' : 'spine'
  }
  return getBookPageCount(item) > SPINE_BINDING_MIN_PAGES
    ? 'spine'
    : 'no-spine'
}

export function getBookThickness(
  item: Item,
  binding: BookBinding = getBookBinding(item),
): number {
  const page_count = getBookPageCount(item)
  if (binding === 'no-spine') {
    return Math.round(clamp(
      NO_SPINE_THICKNESS_BASE + page_count * NO_SPINE_THICKNESS_PER_PAGE,
      NO_SPINE_THICKNESS_BASE,
      NO_SPINE_THICKNESS_MAX,
    ))
  }
  return Math.round(clamp(
    SPINE_THICKNESS_BASE + page_count * SPINE_THICKNESS_PER_PAGE,
    SPINE_THICKNESS_BASE,
    SPINE_THICKNESS_MAX,
  ))
}

export function getBookDirection(
  item: Item,
  type_names: BookTagTypeNames,
): PageDirection | null {
  const explicit = getPageDirection(item)
  if (explicit !== null) {
    return explicit
  }
  if (type_names === null) {
    return null
  }
  const has_direction_tag = item_tag_ids(item).some(tag_id => {
    const tag_name = type_names.get(tag_id)
    return BOOK_DIRECTION_TAG_NAMES.some(name => name === tag_name)
  })
  return has_direction_tag ? 'rtl' : null
}

export function getBookStapleCount(
  binding: BookBinding,
  direction: PageDirection | null,
): number {
  return binding === 'no-spine' && direction !== null
    ? BOOK_STAPLE_COUNT
    : 0
}
