import type { Attributes } from 'server/core/Attributes'
import type { Item } from 'server/core/Item'

export const PAGE_DIRECTION_ATTRIBUTE = 'page_direction'

export type PageDirection = 'rtl' | 'ltr'

export function parsePageDirection(value: unknown): PageDirection | null {
  return value === 'rtl' || value === 'ltr' ? value : null
}

export function getPageDirection(item: Item): PageDirection | null {
  return parsePageDirection(item.attributes[PAGE_DIRECTION_ATTRIBUTE])
}

export function withPageDirection(
  attributes: Attributes,
  direction: PageDirection,
): Attributes {
  return {
    ...attributes,
    [PAGE_DIRECTION_ATTRIBUTE]: direction,
  }
}
