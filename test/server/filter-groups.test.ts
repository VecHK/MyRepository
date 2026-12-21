import type { Item } from '../../src/server/legacy/core/Item'
import {
  ItemFilterCond,
  type FilterGroup,
  type TagMatchCountMode,
} from '../../src/server/legacy/core/ItemPool'
import { constructTag, tagID, type TagID } from '../../src/server/legacy/core/Tag'
import { createTagPool } from '../../src/server/legacy/core/TagPool'
import { compileFilterGroups } from '../../src/server/legacy/core/filter-groups'

const tag_pool = createTagPool([
  constructTag(1, { name: 'type/manga', attributes: {} }),
  constructTag(2, { name: 'tbr/10', attributes: {} }),
  constructTag(3, { name: 'tbr/50', attributes: {} }),
])
const MANGA = tagID(1)
const TBR_10 = tagID(2)
const TBR_50 = tagID(3)

function item(...tags: TagID[]): Item {
  return { tags } as Item
}

function group(rule: FilterGroup['rules'][number]): FilterGroup {
  return { invert: false, logic: 'and', rules: [rule] }
}

test('compiles __tagname_equal to an exact tag predicate', () => {
  const compiled = compileFilterGroups([
    group({ name: '__tagname_equal', input: 'type/manga', logic: 'and', invert: false }),
  ], tag_pool)
  const match = ItemFilterCond(compiled)

  expect(match(item(MANGA))).toBe(true)
  expect(match(item(TBR_10))).toBe(false)
  expect(match(item(MANGA, TBR_10))).toBe(true)
})

test('compiles __tagname_contains to a searchTag predicate', () => {
  const compiled = compileFilterGroups([
    group({ name: '__tagname_contains', input: 'tbr/', logic: 'and', invert: false }),
  ], tag_pool)
  const match = ItemFilterCond(compiled)

  expect(match(item(TBR_10))).toBe(true)
  expect(match(item(TBR_50))).toBe(true)
  expect(match(item(MANGA))).toBe(false)
  expect(match(item(MANGA, TBR_50))).toBe(true)
})

test('preserves rule and group inversion', () => {
  const group_inverted = compileFilterGroups([{
    invert: true,
    logic: 'and',
    rules: [{ name: '__tagname_equal', input: 'type/manga', logic: 'and', invert: false }],
  }], tag_pool)
  expect(ItemFilterCond(group_inverted)(item(MANGA))).toBe(false)
  expect(ItemFilterCond(group_inverted)(item(TBR_10))).toBe(true)

  const rule_inverted = compileFilterGroups([
    group({ name: '__tagname_equal', input: 'type/manga', logic: 'and', invert: true }),
  ], tag_pool)
  expect(ItemFilterCond(rule_inverted)(item(MANGA))).toBe(false)
  expect(ItemFilterCond(rule_inverted)(item(TBR_10))).toBe(true)
})

test('missing tags and empty contains match nothing', () => {
  const missing = ItemFilterCond(compileFilterGroups([
    group({ name: '__tagname_equal', input: 'type/missing', logic: 'and', invert: false }),
  ], tag_pool))
  expect(missing(item(MANGA))).toBe(false)

  const missing_inverted = ItemFilterCond(compileFilterGroups([
    group({ name: '__tagname_equal', input: 'type/missing', logic: 'and', invert: true }),
  ], tag_pool))
  expect(missing_inverted(item(MANGA))).toBe(true)

  const empty_contains = ItemFilterCond(compileFilterGroups([
    group({ name: '__tagname_contains', input: '', logic: 'and', invert: false }),
  ], tag_pool))
  expect(empty_contains(item(MANGA))).toBe(false)
})

test('keeps other rules and does not mutate the original groups', () => {
  const title_rule = {
    name: 'title' as const,
    input: 'example',
    logic: 'and' as const,
    invert: false,
  }
  const original: FilterGroup[] = [{
    invert: true,
    logic: 'or',
    rules: [
      { name: '__tagname_equal', input: 'type/manga', logic: 'and', invert: false },
      title_rule,
    ],
  }]

  const compiled = compileFilterGroups(original, tag_pool)

  expect(compiled[0].logic).toBe('or')
  expect(compiled[0].invert).toBe(true)
  expect(compiled[0].rules[1]).toBe(title_rule)
  expect(original[0].rules[0]).toMatchObject({ name: '__tagname_equal', input: 'type/manga' })
  expect(compiled[0].rules[0]).toMatchObject({ name: '__custom_predicate' })
})

test('tag_match_count matches the number of selected tags present', () => {
  const selected = [MANGA, TBR_10]
  const cases = [
    { tags: [], all: false, none: true, exactly_one: false, any: false },
    { tags: [MANGA], all: false, none: false, exactly_one: true, any: true },
    { tags: [TBR_10], all: false, none: false, exactly_one: true, any: true },
    { tags: [MANGA, TBR_10], all: true, none: false, exactly_one: false, any: true },
    { tags: [MANGA, TBR_50], all: false, none: false, exactly_one: true, any: true },
  ] as const

  for (const { tags, ...expected } of cases) {
    for (const mode of ['all', 'none', 'exactly_one', 'any'] as const) {
      const group: FilterGroup = {
        invert: false,
        logic: 'and',
        rules: [{
          name: 'tag_match_count',
          input: { tags: [...selected], mode: mode as TagMatchCountMode },
          logic: 'and',
          invert: false,
        }],
      }
      expect(ItemFilterCond(compileFilterGroups([group], tag_pool))(item(...tags))).toBe(
        expected[mode],
      )
    }
  }
})

test('tag_match_count is compiled once with a reused tag set and counts duplicate ids once', () => {
  const group: FilterGroup = {
    invert: false,
    logic: 'and',
    rules: [{
      name: 'tag_match_count',
      input: { tags: [MANGA, TBR_10, MANGA], mode: 'all' },
      logic: 'and',
      invert: false,
    }],
  }
  const compiled = compileFilterGroups([group], tag_pool)
  const match = ItemFilterCond(compiled)
  const uncompiled_match = ItemFilterCond([group])

  expect(compiled[0].rules[0]).toMatchObject({ name: '__custom_predicate' })
  expect(match(item(MANGA, TBR_10))).toBe(true)
  expect(match(item(MANGA))).toBe(false)
  expect(match(item())).toBe(false)
  expect(uncompiled_match(item(MANGA, TBR_10))).toBe(true)
  expect(uncompiled_match(item(MANGA))).toBe(false)
})
