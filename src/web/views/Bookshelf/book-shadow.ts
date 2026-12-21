import type { CSSProperties } from 'react'

import type { Item } from '../../../shared/item'
import { getBookPageCount } from './book-binding'

export const BOOK_SHADOW_COLOR = 'rgba(0, 0, 0, 0.618)'

/**
 * 按页数从高到低匹配；修改这里的 weight 即可调整每一档的底部阴影。
 * 最后一行是“其余”情况（0 页或无法取得页数的项目）。
 */
export const BOOK_SHADOW_WEIGHT_TABLE = [
  { min_pages: 256, weight: 32 },
  { min_pages: 128, weight: 24 },
  { min_pages: 64, weight: 12 },
  { min_pages: 1, weight: 8 },
  { min_pages: 0, weight: 0 },
] as const

export function getBookShadowWeight(page_count: number): number {
  const row = BOOK_SHADOW_WEIGHT_TABLE.find(
    item => page_count >= item.min_pages,
  )
  return row?.weight ?? 0
}

export function getBookCoverShadow(page_count: number): string {
  const weight = getBookShadowWeight(page_count)
  const color = BOOK_SHADOW_COLOR

  if (weight <= 0) {
    return `0 0 2px ${color}`
  }

  return `0 0 2px ${color}, 0 ${weight}px ${weight}px -${weight}px ${color}`
}

export function getBookShadowStyle(item: Item): CSSProperties {
  return {
    boxShadow: getBookCoverShadow(getBookPageCount(item)),
  }
}
