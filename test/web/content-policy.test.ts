import type { Item } from '../../src/server/core/Item'
import { ItemFilterCond, type FilterGroup } from '../../src/server/core/ItemPool'
import { tagID } from '../../src/server/core/Tag'
import {
  CONTENT_POLICY_STORAGE_KEY,
  withContentPolicyFilter,
  buildContentPolicyFilter,
  loadContentPolicy,
  parseContentPolicy,
  saveContentPolicy,
} from '../../src/web/content-policy'

test('content policy defaults to off for missing or invalid values', () => {
  expect(parseContentPolicy(null)).toBe('off')
  expect(parseContentPolicy('')).toBe('off')
  expect(parseContentPolicy('invalid')).toBe('off')
  expect(parseContentPolicy('nsfw')).toBe('nsfw')
  expect(parseContentPolicy('sfw')).toBe('sfw')
  expect(parseContentPolicy('off')).toBe('off')
})

test('content policy persists through storage', () => {
  let stored: string | null = null
  const storage = {
    getItem(key: string) {
      return key === CONTENT_POLICY_STORAGE_KEY ? stored : null
    },
    setItem(key: string, value: string) {
      if (key === CONTENT_POLICY_STORAGE_KEY) {
        stored = value
      }
    },
  }

  expect(loadContentPolicy(storage)).toBe('off')
  saveContentPolicy('sfw', storage)
  expect(stored).toBe('sfw')
  expect(loadContentPolicy(storage)).toBe('sfw')
})

test('NSFW and SFW build the expected has_tag AND filter groups', () => {
  const nsfw = buildContentPolicyFilter('nsfw', tagID(42))
  expect(nsfw).toEqual({
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: tagID(42),
      logic: 'and',
      invert: false,
    }],
  })

  const sfw = buildContentPolicyFilter('sfw', tagID(42))
  expect(sfw).toEqual({
    invert: true,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: tagID(42),
      logic: 'and',
      invert: false,
    }],
  })

  expect(buildContentPolicyFilter('off', tagID(42))).toBeNull()
  expect(buildContentPolicyFilter('nsfw', null)).toBeNull()
})

test('content policy filter is prepended without changing saved filters', () => {
  const base: FilterGroup[] = [{
    invert: false,
    logic: 'and',
    rules: [{
      name: 'title',
      input: 'example',
      logic: 'and',
      invert: false,
    }],
  }]
  const content = buildContentPolicyFilter('nsfw', tagID(42))

  const combined = withContentPolicyFilter(base, content)
  expect(combined).toHaveLength(2)
  expect(combined[0]).toBe(content)
  expect(combined[1]).toBe(base[0])
  expect(base).toHaveLength(1)

  const off = withContentPolicyFilter(base, null)
  expect(off).toHaveLength(1)
  expect(off).not.toBe(base)
})

test('NSFW keeps tagged items and SFW excludes them', () => {
  const nsfw = buildContentPolicyFilter('nsfw', tagID(42))!
  const sfw = buildContentPolicyFilter('sfw', tagID(42))!
  const tagged = { tags: [tagID(42)] } as Item
  const untagged = { tags: [] } as Item

  expect(ItemFilterCond([nsfw])(tagged)).toBe(true)
  expect(ItemFilterCond([nsfw])(untagged)).toBe(false)
  expect(ItemFilterCond([sfw])(tagged)).toBe(false)
  expect(ItemFilterCond([sfw])(untagged)).toBe(true)
})

test('content policy is applied before OR groups and cannot be bypassed', () => {
  const or_group: FilterGroup = {
    invert: false,
    logic: 'or',
    rules: [{
      name: 'title',
      input: 'allowed',
      logic: 'or',
      invert: false,
    }],
  }
  const untagged = { title: 'allowed', tags: [] } as Item
  const nsfw = buildContentPolicyFilter('nsfw', tagID(42))!
  const sfw = buildContentPolicyFilter('sfw', tagID(42))!

  expect(ItemFilterCond([or_group])(untagged)).toBe(true)
  expect(ItemFilterCond(withContentPolicyFilter([or_group], nsfw))(untagged)).toBe(false)
  expect(ItemFilterCond(withContentPolicyFilter([or_group], sfw))(untagged)).toBe(true)
})
