import type { Attributes } from '../../shared/attributes'

export const PAGE_DIRECTION_ATTRIBUTE = 'page_direction'

export type PageDirection = 'rtl' | 'ltr'

export function parsePageDirection(value: unknown): PageDirection | null {
  return value === 'rtl' || value === 'ltr' ? value : null
}

export function getPageDirection(item: { attributes: Attributes }): PageDirection | null {
  return parsePageDirection(item.attributes[PAGE_DIRECTION_ATTRIBUTE])
}

export function withPageDirection<T extends Attributes>(
  attributes: T,
  direction: PageDirection,
): T {
  return {
    ...attributes,
    [PAGE_DIRECTION_ATTRIBUTE]: direction,
  }
}
