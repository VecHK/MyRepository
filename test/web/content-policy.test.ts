import { DatabaseSync } from 'node:sqlite'
import { tagID } from '../../src/shared/item'
import type { FilterGroup } from '../../src/shared/filter'
import { register_search_functions } from '../../src/server/search-fold'
import { compile_filter_groups_sql } from '../../src/server/repo/filter-sql'
import {
  CONTENT_POLICY_DESCRIPTIONS,
  CONTENT_POLICY_LABELS,
  CONTENT_POLICY_STORAGE_KEY,
  CONTENT_POLICY_VALUES,
  withContentPolicyFilter,
  buildContentPolicyFilter,
  loadContentPolicy,
  parseContentPolicy,
  saveContentPolicy,
} from '../../src/web/content-policy'


test('content policy options keep the original emoji labels and provide descriptions', () => {
  expect(CONTENT_POLICY_VALUES.map(value => CONTENT_POLICY_LABELS[value])).toEqual([
    '🚨 NSFW', '🚧 SFW', '⏸️ Off',
  ])
  for (const value of CONTENT_POLICY_VALUES) {
    expect(CONTENT_POLICY_DESCRIPTIONS[value].trim()).not.toBe('')
  }
})

let next_item_id = 1

/** Evaluate a filter group through the real v3 SQL compiler. */
function matches_filters(
  groups: FilterGroup[],
  item: { title?: string; tags?: ReturnType<typeof tagID>[] },
): boolean {
  const db = new DatabaseSync(':memory:')
  try {
    register_search_functions(db)
    db.exec(`
      CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT NOT NULL);
      CREATE TABLE item_tags (item_id INTEGER NOT NULL, tag_id INTEGER NOT NULL);
    `)
    const id = next_item_id++
    db.prepare('INSERT INTO items (id, title) VALUES (?, ?)').run(id, item.title ?? '')
    for (const tag of item.tags ?? []) {
      db.prepare('INSERT INTO item_tags (item_id, tag_id) VALUES (?, ?)').run(id, tag)
    }
    const compiled = compile_filter_groups_sql(groups)
    const row = db.prepare(`SELECT id FROM items WHERE ${compiled.sql}`)
      .get(...compiled.params as any[])
    return row !== undefined
  } finally {
    db.close()
  }
}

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
  const tagged = { title: '', tags: [tagID(42)] }
  const untagged = { title: '', tags: [] }

  expect(matches_filters([nsfw], tagged)).toBe(true)
  expect(matches_filters([nsfw], untagged)).toBe(false)
  expect(matches_filters([sfw], tagged)).toBe(false)
  expect(matches_filters([sfw], untagged)).toBe(true)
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
  const untagged = { title: 'allowed', tags: [] }
  const nsfw = buildContentPolicyFilter('nsfw', tagID(42))!
  const sfw = buildContentPolicyFilter('sfw', tagID(42))!

  expect(matches_filters([or_group], untagged)).toBe(true)
  expect(matches_filters(withContentPolicyFilter([or_group], nsfw), untagged)).toBe(false)
  expect(matches_filters(withContentPolicyFilter([or_group], sfw), untagged)).toBe(true)
})
