import type { Attributes } from '../server/core/Attributes'
import type { Tag } from '../server/core/Tag'

export const QUICK_TAG_SEARCH_PAGE_SIZE = 100
export const QUICK_TAG_MAX_COUNT = 6

export const QUICK_TAG_ORDER_ATTRIBUTE = 'quick_tag_order'
export const TAG_COLOR_ATTRIBUTE = 'tag_color'

export const QUICK_TAG_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'gray',
] as const
export type QuickTagColor = typeof QUICK_TAG_COLORS[number]

export const QUICK_TAG_COLOR_HEX: Record<QuickTagColor, string> = {
  red: '#ff453a',
  orange: '#ff9f0a',
  yellow: '#ffd60a',
  green: '#30d158',
  blue: '#0a84ff',
  purple: '#bf5af2',
  gray: '#8e8e93',
}

export const QUICK_TAG_COLOR_LABELS: Record<QuickTagColor, string> = {
  red: '红色',
  orange: '橙色',
  yellow: '黄色',
  green: '绿色',
  blue: '蓝色',
  purple: '紫色',
  gray: '灰色',
}

export function getQuickTagOrder(attributes: Attributes): number | null {
  const value = attributes[QUICK_TAG_ORDER_ATTRIBUTE]
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0
  ) ? value : null
}

export function hasReachedQuickTagLimit(count: number): boolean {
  return count >= QUICK_TAG_MAX_COUNT
}

export function getTagColor(attributes: Attributes): QuickTagColor | null {
  const value = attributes[TAG_COLOR_ATTRIBUTE]
  return (
    typeof value === 'string' &&
    (QUICK_TAG_COLORS as ReadonlyArray<string>).includes(value)
  ) ? value as QuickTagColor : null
}

export function withQuickTagOrder(
  attributes: Attributes,
  order: number | null,
): Attributes {
  const next = { ...attributes }
  if (order === null) {
    delete next[QUICK_TAG_ORDER_ATTRIBUTE]
  } else {
    next[QUICK_TAG_ORDER_ATTRIBUTE] = order
  }
  return next
}

export function withTagColor(
  attributes: Attributes,
  color: QuickTagColor | null,
): Attributes {
  const next = { ...attributes }
  if (color === null) {
    delete next[TAG_COLOR_ATTRIBUTE]
  } else {
    next[TAG_COLOR_ATTRIBUTE] = color
  }
  return next
}

export function renumberQuickTags<T extends Pick<Tag, 'attributes'>>(
  tags: ReadonlyArray<T>,
): T[] {
  return tags.map((tag, index) => ({
    ...tag,
    attributes: withQuickTagOrder(tag.attributes, index),
  }))
}

export function nextQuickTagOrder(
  quick_tags: ReadonlyArray<Pick<Tag, 'attributes'>>,
): number {
  let max = -1
  for (const tag of quick_tags) {
    const order = getQuickTagOrder(tag.attributes)
    if (order !== null && order > max) {
      max = order
    }
  }
  return max + 1
}

export function sortQuickTags<T extends Pick<Tag, 'id' | 'name' | 'attributes'>>(
  tags: ReadonlyArray<T>,
): T[] {
  return tags
    .filter(tag => getQuickTagOrder(tag.attributes) !== null)
    .sort((a, b) => {
      const order_a = getQuickTagOrder(a.attributes) ?? 0
      const order_b = getQuickTagOrder(b.attributes) ?? 0
      if (order_a !== order_b) {
        return order_a - order_b
      }
      return a.name.localeCompare(b.name, 'zh-u-kn-true') || a.id - b.id
    })
}
