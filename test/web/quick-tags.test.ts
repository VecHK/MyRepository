import { constructTag, tagID } from '../../src/server/legacy/core/Tag'
import {
  hasReachedQuickTagLimit,
  QUICK_TAG_COLORS,
  QUICK_TAG_MAX_COUNT,
  TAG_COLOR_ATTRIBUTE,
  QUICK_TAG_ORDER_ATTRIBUTE,
  getQuickTagOrder,
  getTagColor,
  nextQuickTagOrder,
  renumberQuickTags,
  sortQuickTags,
  withQuickTagOrder,
  withTagColor,
} from '../../src/shared/quick-tags'

function tag(id: number, name: string, attributes: Record<string, string | number> = {}) {
  return constructTag(id, { name, attributes })
}

test('quick tag fields default to not quick and colorless', () => {
  const empty = tag(1, 'type/manga')
  expect(getQuickTagOrder(empty.attributes)).toBeNull()
  expect(getTagColor(empty.attributes)).toBeNull()

  expect(getQuickTagOrder({ quick_tag_order: -1 })).toBeNull()
  expect(getQuickTagOrder({ quick_tag_order: 1.5 })).toBeNull()
  expect(getQuickTagOrder({ quick_tag_order: '1' })).toBeNull()
  expect(getTagColor({ tag_color: 'pink' })).toBeNull()
})

test('quick tag attribute helpers preserve unrelated attributes', () => {
  const original = { other: 'keep', tag_color: 'blue' }
  const ordered = withQuickTagOrder(original, 3)
  expect(ordered).toEqual({ other: 'keep', tag_color: 'blue', quick_tag_order: 3 })
  expect(original).toEqual({ other: 'keep', tag_color: 'blue' })

  const clear = withQuickTagOrder(ordered, null)
  expect(clear).toEqual({ other: 'keep', tag_color: 'blue' })
  expect(clear[QUICK_TAG_ORDER_ATTRIBUTE]).toBeUndefined()

  const colored = withTagColor(clear, 'yellow')
  expect(colored[TAG_COLOR_ATTRIBUTE]).toBe('yellow')
  expect(withTagColor(colored, null)).toEqual({ other: 'keep' })
})

test('quick tags sort by order, then name, and exclude non-quick tags', () => {
  const sorted = sortQuickTags([
    tag(1, 'b', { quick_tag_order: 2 }),
    tag(2, 'a', { quick_tag_order: 2 }),
    tag(3, 'first', { quick_tag_order: 0 }),
    tag(4, 'not quick'),
    tag(5, 'invalid', { quick_tag_order: -1 }),
  ])
  expect(sorted.map(item => item.id)).toEqual([3, 2, 1])
})

test('next quick tag order is placed after existing quick tags', () => {
  expect(nextQuickTagOrder([])).toBe(0)
  expect(nextQuickTagOrder([
    tag(1, 'a', { quick_tag_order: 0 }),
    tag(2, 'b', { quick_tag_order: 4 }),
    tag(3, 'ignored'),
  ])).toBe(5)
})

test('renumberQuickTags rewrites order without mutating the input', () => {
  const original = [
    tag(1, 'b', { quick_tag_order: 4, tag_color: 'blue' }),
    tag(2, 'a', { quick_tag_order: 9 }),
  ]
  const renumbered = renumberQuickTags(original)
  expect(renumbered.map(item => item.attributes.quick_tag_order)).toEqual([0, 1])
  expect(renumbered[0].attributes.tag_color).toBe('blue')
  expect(original.map(item => item.attributes.quick_tag_order)).toEqual([4, 9])
})

test('quick tag color palette has distinct colors', () => {
  expect(new Set(QUICK_TAG_COLORS).size).toBe(QUICK_TAG_COLORS.length)
})

test('quick tag limit is reached at six tags', () => {
  expect(QUICK_TAG_MAX_COUNT).toBe(6)
  expect(hasReachedQuickTagLimit(5)).toBe(false)
  expect(hasReachedQuickTagLimit(6)).toBe(true)
  expect(hasReachedQuickTagLimit(7)).toBe(true)
})
