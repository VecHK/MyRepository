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
export const BOOK_TYPE_TAG_NAMES = [
  'type/manga',
  'type/doujinshi',
] as const
export const BOOK_DIRECTION_TAG_NAMES = BOOK_TYPE_TAG_NAMES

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

export function hasBookType(
  item: Item,
  type_names: BookTagTypeNames,
): boolean {
  if (type_names === null) {
    return false
  }
  return item_tag_ids(item).some(tag_id => {
    const tag_name = type_names.get(tag_id)
    return BOOK_TYPE_TAG_NAMES.some(name => name === tag_name)
  })
}

export function isBookBindingEligible(
  item: Item,
  type_names?: BookTagTypeNames,
): boolean {
  if (item.children.length === 0) {
    return false
  }
  if (type_names === undefined) {
    return true
  }
  return hasBookType(item, type_names)
}

export function getBookBinding(item: Item): BookBinding {
  const page_count = getBookPageCount(item)
  if (page_count <= 0 || page_count >= SPINE_BINDING_MIN_PAGES) {
    return 'spine'
  }
  const config = getBookTexture(item)
  if (config === null || config.mode === 'no-spine') {
    return 'no-spine'
  }
  return 'spine'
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
  if (!hasBookType(item, type_names)) {
    return null
  }
  return getPageDirection(item) ?? 'rtl'
}

export function getBookStapleCount(
  binding: BookBinding,
  direction: PageDirection | null,
): number {
  return binding === 'no-spine' && direction !== null
    ? BOOK_STAPLE_COUNT
    : 0
}
