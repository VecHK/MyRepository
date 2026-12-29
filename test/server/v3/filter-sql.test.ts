import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, test } from 'vitest'

import { V3_SCHEMA_SQL } from '../../../src/server/schema'
import { register_search_functions } from '../../../src/server/search-fold'
import {
  compile_bulk_transform_would_change_sql,
  compile_filter_group_sql,
  compile_filter_groups_sql,
  compile_filter_rule_sql,
  type SqlFilter,
} from '../../../src/server/repo/filter-sql'
import type { FilterGroup, FilterRule } from '../../../src/shared/filter'
import {
  bulk_transform_would_change,
  type BulkTagStep,
} from '../../../src/shared/bulk-transform-steps'
import type { TagID } from '../../../src/shared/item'
import {
  ItemFilterCond,
  type FilterGroup as LegacyFilterGroup,
} from '../../../src/server/legacy/core/ItemPool'
import { compileFilterGroups } from '../../../src/server/legacy/core/filter-groups'
import { constructTag, type Tag } from '../../../src/server/legacy/core/Tag'
import { createTagPool, type TagPool } from '../../../src/server/legacy/core/TagPool'
import type { Item as LegacyItem } from '../../../src/server/legacy/core/Item'

// ---------------------------------------------------------------------------
// DB + fixture helpers
// ---------------------------------------------------------------------------

type SeedTag = { id: number; name: string }

type SeedItem = {
  id: number
  title: string
  kind?: string
  attributes?: Record<string, unknown>
  release_date?: number | null
  create_date?: number
  update_date?: number
  tags?: number[]
  children?: number[]
}

const TAG_ID_OFFSET = 1000

function stored_tag_id(id: number): number {
  return id + TAG_ID_OFFSET
}

let db: DatabaseSync | undefined

afterEach(() => {
  db?.close()
  db = undefined
})

function open_test_db(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  register_search_functions(database)
  database.exec('PRAGMA foreign_keys = ON')
  database.exec(V3_SCHEMA_SQL)
  return database
}

function seed_db(tags: SeedTag[], items: SeedItem[]): DatabaseSync {
  const database = open_test_db()

  const insert_item = database.prepare(`
    INSERT INTO items
      (id, role, kind, title, attributes, parent_id, order_index, blob_id,
       release_date, create_date, update_date)
    VALUES (?, 'entity', ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)
  `)
  for (const item of items) {
    insert_item.run(
      item.id,
      item.kind ?? 'test',
      item.title,
      JSON.stringify(item.attributes ?? {}),
      item.release_date ?? null,
      item.create_date ?? 1000,
      item.update_date ?? 1000,
    )
  }

  const insert_tag_item = database.prepare(`
    INSERT INTO items
      (id, role, kind, title, name_key, attributes, parent_id, order_index, blob_id,
       release_date, create_date, update_date)
    VALUES (?, 'tag', NULL, ?, ?, ?, NULL, NULL, NULL, NULL, 1000, 1000)
  `)
  for (const tag of tags) {
    insert_tag_item.run(stored_tag_id(tag.id), tag.name, tag.name.toLowerCase(), JSON.stringify({ reference_count: 0 }))
  }

  const insert_item_tag = database.prepare(
    'INSERT INTO item_tags (item_id, tag_id, position) VALUES (?, ?, ?)',
  )
  for (const item of items) {
    for (const [position, tag_id] of (item.tags ?? []).entries()) {
      insert_item_tag.run(item.id, stored_tag_id(tag_id), position)
    }
  }

  // Insert first as top-level (parent_id/order_index NULL), then place
  // children. This avoids depending on the order of the fixture array.
  const set_parent = database.prepare(
    'UPDATE items SET parent_id = ?, order_index = ? WHERE id = ?',
  )
  for (const item of items) {
    for (const [order_index, child_id] of (item.children ?? []).entries()) {
      set_parent.run(item.id, order_index, child_id)
    }
  }

  return database
}

function compiled_params_are_used(compiled: SqlFilter): void {
  const placeholders = compiled.sql.match(/\?/g) ?? []
  expect(placeholders.length, compiled.sql).toBe(compiled.params.length)
  for (const param of compiled.params) {
    expect(param, compiled.sql).not.toBeUndefined()
  }
}

function ids_where(database: DatabaseSync, compiled: SqlFilter): number[] {
  compiled_params_are_used(compiled)
  const rows = database.prepare(`
    SELECT items.id AS id
    FROM items
    WHERE items.role <> 'tag' AND (${compiled.sql})
    ORDER BY items.id ASC
  `).all(...compiled.params as never[]) as Array<{ id: number }>
  return rows.map(row => Number(row.id))
}

function map_test_tag_input(name: FilterRule['name'], input: unknown): unknown {
  if (name === 'has_tag' && typeof input === 'number') {
    return stored_tag_id(input)
  }
  if (
    name === 'tag_match_count'
    && typeof input === 'object'
    && input !== null
    && Array.isArray((input as { tags?: unknown }).tags)
  ) {
    return {
      ...input,
      tags: (input as { tags: unknown[] }).tags.map(value => (
        typeof value === 'number' ? stored_tag_id(value) : value
      )),
    }
  }
  return input
}

function R(
  name: FilterRule['name'],
  input: unknown,
  extra: { logic?: 'and' | 'or'; invert?: boolean; ignore_case?: boolean } = {},
): FilterRule {
  return {
    name,
    input: map_test_tag_input(name, input),
    logic: extra.logic ?? 'and',
    invert: extra.invert ?? false,
    ...(extra.ignore_case === undefined ? {} : { ignore_case: extra.ignore_case }),
  } as unknown as FilterRule
}

function G(
  rules: FilterRule[],
  extra: { logic?: 'and' | 'or'; invert?: boolean } = {},
): FilterGroup {
  return {
    logic: extra.logic ?? 'and',
    invert: extra.invert ?? false,
    rules,
  }
}

function run_rule(database: DatabaseSync, rule: FilterRule): number[] {
  return ids_where(database, compile_filter_rule_sql(rule))
}

function run_group(database: DatabaseSync, group: FilterGroup): number[] {
  return ids_where(database, compile_filter_group_sql(group))
}

function run_groups(database: DatabaseSync, groups: FilterGroup[]): number[] {
  return ids_where(database, compile_filter_groups_sql(groups))
}

// ---------------------------------------------------------------------------
// Legacy oracle (the old ItemFilterCond + compileFilterGroups implementation)
// ---------------------------------------------------------------------------

function load_legacy_items(database: DatabaseSync): LegacyItem[] {
  const rows = database.prepare(`
    SELECT id, title, attributes, parent_id, release_date, create_date, update_date
    FROM items
    WHERE role <> 'tag'
    ORDER BY id
  `).all() as Array<{
    id: number
    title: string
    attributes: string
    parent_id: number | null
    release_date: number | null
    create_date: number
    update_date: number
  }>

  const tags_by_item = new Map<number, number[]>()
  for (const row of database.prepare(
    'SELECT item_id, tag_id FROM item_tags ORDER BY item_id, position',
  ).all() as Array<{ item_id: number; tag_id: number }>) {
    const list = tags_by_item.get(row.item_id) ?? []
    list.push(row.tag_id)
    tags_by_item.set(row.item_id, list)
  }

  const children_by_item = new Map<number, number[]>()
  for (const row of database.prepare(
    'SELECT id, parent_id FROM items WHERE parent_id IS NOT NULL ORDER BY parent_id, order_index',
  ).all() as Array<{ id: number; parent_id: number }>) {
    const list = children_by_item.get(row.parent_id) ?? []
    list.push(row.id)
    children_by_item.set(row.parent_id, list)
  }

  return rows.map(row => ({
    id: row.id,
    title: row.title,
    attributes: JSON.parse(row.attributes),
    tags: tags_by_item.get(row.id) ?? [],
    parent: row.parent_id,
    // The legacy oracle needs an array for child_count. The v3 fixture has no
    // "original is null vs []" distinction, so every item gets an array here.
    original: children_by_item.get(row.id) ?? [],
    cover: null,
    cover_width: 0,
    cover_height: 0,
    release_date: row.release_date === null ? null : new Date(row.release_date),
    create_date: new Date(row.create_date),
    update_date: new Date(row.update_date),
  })) as unknown as LegacyItem[]
}

function load_legacy_tag_pool(database: DatabaseSync): TagPool {
  const rows = database.prepare(
    `SELECT id, title, attributes FROM items WHERE role = 'tag' ORDER BY id`,
  ).all() as Array<{ id: number; title: string; attributes: string }>
  return createTagPool(rows.map(row => (
    constructTag(row.id, { name: row.title, attributes: JSON.parse(row.attributes) })
  )))
}

function create_legacy_oracle(database: DatabaseSync): (groups: FilterGroup[]) => number[] {
  const tag_pool = load_legacy_tag_pool(database)
  const items = load_legacy_items(database)

  return (groups: FilterGroup[]) => {
    const compiled = compileFilterGroups(
      groups as unknown as LegacyFilterGroup[],
      tag_pool,
    )
    const predicate = ItemFilterCond(compiled)
    return items
      .filter(predicate)
      .map(item => Number(item.id))
      .sort((left, right) => left - right)
  }
}

// ---------------------------------------------------------------------------
// Main fixture
// ---------------------------------------------------------------------------

const T = (value: string): number => Date.parse(value)

const FIXTURE_TAGS: SeedTag[] = [
  { id: 1, name: 'type/manga' },
  { id: 2, name: 'tbr/10' },
  { id: 3, name: 'tbr/50' },
  { id: 4, name: '100%' },
  { id: 5, name: 'a_b' },
  { id: 6, name: 'İstanbul' },
]

const FIXTURE_ITEMS: SeedItem[] = [
  {
    id: 1,
    title: 'Alpha manga',
    attributes: {
      count: 9,
      flag: true,
      zero: 0,
      none: null,
      label: 'foo',
      tags: ['a', 1, true, null],
      numbers: [1, 2.5, -3],
      empty: [],
      obj: { a: 1, nested: { b: 'x' }, flag: true, empty: null },
      metrics: { int: 9, real: 2.5 },
      'a.b': { 'c"d': 5 },
      'sp ace': { 'x.y': 'z' },
      'quote"attr': { 'back\\key': true, '': null },
      '': 'empty-key',
      'dot.key': 'ok',
      int: 2,
      real: 2.5,
      rating: 4,
    },
    release_date: T('2026-01-01T00:00:00.000Z'),
    create_date: T('2026-01-02T00:00:00.000Z'),
    update_date: T('2026-05-01T00:00:00.000Z'),
    tags: [1, 2],
    children: [2, 3],
  },
  {
    id: 2,
    title: 'beta manga',
    attributes: {
      count: 10,
      flag: false,
      zero: false,
      label: 'bar',
      tags: ['a', 1, true],
      obj: { a: 2 },
      rating: 4.5,
    },
    release_date: null,
    create_date: T('2026-01-15T12:00:00.000Z'),
    update_date: T('2026-03-01T00:00:00.000Z'),
    tags: [1],
    children: [4],
  },
  {
    id: 3,
    title: '100% literal_underscore',
    attributes: {
      count: 9,
      none: null,
      tags: [],
      label: 'foo',
      rating: 4,
    },
    release_date: T('2026-02-01T00:00:00.000Z'),
    create_date: T('2026-01-10T00:00:00.000Z'),
    update_date: T('2026-02-02T00:00:00.000Z'),
    tags: [2, 3],
  },
  {
    id: 4,
    title: 'delta',
    attributes: {},
    release_date: null,
    create_date: T('2026-01-01T00:00:00.000Z'),
    update_date: T('2026-01-01T00:00:00.000Z'),
    tags: [],
  },
  {
    id: 5,
    title: 'epsilon',
    attributes: {
      count: '9',
      flag: 1,
      tags: ['a', '1', true],
    },
    release_date: T('2026-03-01T00:00:00.000Z'),
    create_date: T('2026-02-01T00:00:00.000Z'),
    update_date: T('2026-04-01T00:00:00.000Z'),
    tags: [1, 2, 3],
  },
  {
    id: 6,
    title: 'zeta',
    attributes: { flag: 1, zero: false },
    release_date: T('2026-01-15T12:00:00.000Z'),
    create_date: T('2026-01-15T00:00:00.000Z'),
    update_date: T('2026-01-15T00:00:00.000Z'),
    tags: [4, 6],
  },
  {
    id: 7,
    title: 'eta',
    attributes: { count: 9, tags: [1, 'a', true] },
    release_date: null,
    create_date: T('2026-01-20T00:00:00.000Z'),
    update_date: T('2026-01-20T00:00:00.000Z'),
    tags: [5],
  },
]

function seed_fixture(): DatabaseSync {
  return seed_db(FIXTURE_TAGS, FIXTURE_ITEMS)
}

const ALL_IDS = [1, 2, 3, 4, 5, 6, 7]

// ---------------------------------------------------------------------------
// Direct rule semantics
// ---------------------------------------------------------------------------

describe('rule semantics', () => {
  test('title defaults to a Unicode case-insensitive literal substring match', () => {
    db = seed_db([], [
      { id: 1, title: 'MUj 漫画' },
      { id: 2, title: 'muj 漫画' },
      { id: 3, title: 'Muj 漫画' },
      { id: 4, title: 'Éclair 甜点' },
      { id: 5, title: 'Кино' },
      { id: 6, title: '100%_done' },
      { id: 7, title: 'Σίσυφος' },
    ])
    expect(run_rule(db, R('title', 'MUJ'))).toEqual([1, 2, 3])
    expect(run_rule(db, R('title', 'muj'))).toEqual([1, 2, 3])
    expect(run_rule(db, R('title', 'Muj'))).toEqual([1, 2, 3])
    expect(run_rule(db, R('title', 'MUJ 漫画'))).toEqual([1, 2, 3])
    expect(run_rule(db, R('title', 'éCLAIR'))).toEqual([4])
    expect(run_rule(db, R('title', 'КИНО'))).toEqual([5])
    expect(run_rule(db, R('title', 'ΣΊΣΥΦΟΣ'))).toEqual([7])
    expect(run_rule(db, R('title', 'eclair'))).toEqual([])
    expect(run_rule(db, R('title', '100%'))).toEqual([6])
    expect(run_rule(db, R('title', '%'))).toEqual([6])
    expect(run_rule(db, R('title', '_'))).toEqual([6])
    expect(run_rule(db, R('title', ''))).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(run_rule(db, R('title', 'zzz'))).toEqual([])
    expect(run_rule(db, R('title', 'Muj', { ignore_case: true }))).toEqual([1, 2, 3])
    expect(run_rule(db, R('title', 'muj', { ignore_case: false }))).toEqual([2])
    expect(run_rule(db, R('title', 'MUj', { ignore_case: false }))).toEqual([1])
    expect(run_rule(db, R('title', 'Muj', { ignore_case: false }))).toEqual([3])
    expect(run_rule(db, R('title', 'MUJ', { ignore_case: false }))).toEqual([])
    expect(run_rule(db, R('title', 'éCLAIR', { ignore_case: false }))).toEqual([])
  })

  test('title folding applies NFC normalization to both sides', () => {
    db = seed_db([], [
      { id: 1, title: 'E\u0301clair' },
      { id: 2, title: 'Éclair' },
    ])
    expect(run_rule(db, R('title', 'éCLAIR'))).toEqual([1, 2])
    expect(run_rule(db, R('title', 'E\u0301clair', { ignore_case: false }))).toEqual([1])
  })

  test('title treats quotes and SQL syntax as data', () => {
    db = seed_fixture()
    const needle = "' OR 1=1 --"
    const compiled = compile_filter_rule_sql(R('title', needle))

    expect(compiled.sql).not.toContain(needle)
    expect(compiled.params).toContain(needle)
    expect(ids_where(db, compiled)).toEqual([])
  })

  test('has_children and is_child_item describe the parent relation', () => {
    db = seed_fixture()
    expect(run_rule(db, R('has_children', null))).toEqual([1, 2])
    expect(run_rule(db, R('has_children', null, { invert: true }))).toEqual([3, 4, 5, 6, 7])
    expect(run_rule(db, R('is_child_item', null))).toEqual([2, 3, 4])
    expect(run_rule(db, R('is_child_item', null, { invert: true }))).toEqual([1, 5, 6, 7])
  })

  test('parent matches NULL and a single parent id', () => {
    db = seed_fixture()
    expect(run_rule(db, R('parent', null))).toEqual([1, 5, 6, 7])
    expect(run_rule(db, R('parent', 1))).toEqual([2, 3])
    expect(run_rule(db, R('parent', 2))).toEqual([4])
    expect(run_rule(db, R('parent', 3))).toEqual([])
    expect(run_rule(db, R('parent', 999))).toEqual([])
    // The legacy predicate uses strict ===, so a string id never matches.
    expect(run_rule(db, R('parent', '1'))).toEqual([])
  })

  test('has_tag and empty_tag', () => {
    db = seed_fixture()
    expect(run_rule(db, R('has_tag', 1))).toEqual([1, 2, 5])
    expect(run_rule(db, R('has_tag', 6))).toEqual([6])
    expect(run_rule(db, R('has_tag', 999))).toEqual([])
    expect(run_rule(db, R('has_tag', 1, { invert: true }))).toEqual([3, 4, 6, 7])
    expect(run_rule(db, R('empty_tag', null))).toEqual([4])
    expect(run_rule(db, R('empty_tag', null, { invert: true }))).toEqual([1, 2, 3, 5, 6, 7])
  })

  test('child_count compares the number of actual child rows', () => {
    db = seed_fixture()
    expect(run_rule(db, R('child_count', { operator: '=', value: 0 }))).toEqual([3, 4, 5, 6, 7])
    expect(run_rule(db, R('child_count', { operator: '=', value: 1 }))).toEqual([2])
    expect(run_rule(db, R('child_count', { operator: '=', value: 2 }))).toEqual([1])
    expect(run_rule(db, R('child_count', { operator: '=', value: 3 }))).toEqual([])
    expect(run_rule(db, R('child_count', { operator: '>=', value: 1 }))).toEqual([1, 2])
    expect(run_rule(db, R('child_count', { operator: '>', value: 1 }))).toEqual([1])
    expect(run_rule(db, R('child_count', { operator: '<', value: 1 }))).toEqual([3, 4, 5, 6, 7])
    expect(run_rule(db, R('child_count', { operator: '<=', value: 1 }))).toEqual([2, 3, 4, 5, 6, 7])

    // The legacy matchChildCount rejects non-finite values, non-numbers and
    // unknown operators. An inverted rejected rule matches everything.
    for (const input of [
      { operator: '!', value: 2 },
      { operator: '=', value: '2' },
      { operator: '=', value: Number.NaN },
      { operator: '=', value: Number.POSITIVE_INFINITY },
      null,
    ]) {
      expect(run_rule(db, R('child_count', input))).toEqual([])
      expect(run_rule(db, R('child_count', input, { invert: true }))).toEqual(ALL_IDS)
    }
  })

  test('tag_match_count modes, empty selection, duplicates and unknown mode', () => {
    db = seed_fixture()
    const selected = { tags: [1, 2] }
    expect(run_rule(db, R('tag_match_count', { ...selected, mode: 'all' }))).toEqual([1, 5])
    expect(run_rule(db, R('tag_match_count', { ...selected, mode: 'none' }))).toEqual([4, 6, 7])
    expect(run_rule(db, R('tag_match_count', { ...selected, mode: 'exactly_one' }))).toEqual([2, 3])
    expect(run_rule(db, R('tag_match_count', { ...selected, mode: 'any' }))).toEqual([1, 2, 3, 5])

    // selected ids are deduplicated to a Set, exactly like old matchesTagMatchCount
    expect(run_rule(db, R('tag_match_count', { tags: [1, 1], mode: 'all' }))).toEqual([1, 2, 5])
    // exactly_one counts distinct selected tags present, not the item's total
    // tag count: every item has tag 1 (and only tag 1) from the selected set.
    expect(run_rule(db, R('tag_match_count', { tags: [1, 1], mode: 'exactly_one' }))).toEqual([1, 2, 5])
    expect(run_rule(db, R('tag_match_count', { tags: [1, 1, 2], mode: 'all' }))).toEqual([1, 5])

    // An empty selection: all/none are vacuously true; any/exactly_one false.
    expect(run_rule(db, R('tag_match_count', { tags: [], mode: 'all' }))).toEqual(ALL_IDS)
    expect(run_rule(db, R('tag_match_count', { tags: [], mode: 'none' }))).toEqual(ALL_IDS)
    expect(run_rule(db, R('tag_match_count', { tags: [], mode: 'exactly_one' }))).toEqual([])
    expect(run_rule(db, R('tag_match_count', { tags: [], mode: 'any' }))).toEqual([])

    expect(run_rule(db, R('tag_match_count', { tags: [1, 2], mode: 'bogus' }))).toEqual([])
  })

  test('__tagname_equal and __tagname_contains use JS-lowercased tag name_key', () => {
    db = seed_fixture()

    expect(run_rule(db, R('__tagname_equal', 'type/manga'))).toEqual([1, 2, 5])
    expect(run_rule(db, R('__tagname_equal', 'TYPE/MANGA'))).toEqual([1, 2, 5])
    expect(run_rule(db, R('__tagname_equal', '100%'))).toEqual([6])
    expect(run_rule(db, R('__tagname_equal', 'a_b'))).toEqual([7])
    // JS toLowerCase: 'İSTANBUL'.toLowerCase() === 'i̇stanbul'
    expect(run_rule(db, R('__tagname_equal', 'İSTANBUL'))).toEqual([6])
    expect(run_rule(db, R('__tagname_equal', 'nope'))).toEqual([])
    expect(run_rule(db, R('__tagname_equal', 'nope', { invert: true }))).toEqual(ALL_IDS)
    // a missing tag never becomes a tag with id 0 / NULL
    expect(run_rule(db, R('__tagname_equal', ''))).toEqual([])

    expect(run_rule(db, R('__tagname_contains', 'tbr/'))).toEqual([1, 3, 5])
    expect(run_rule(db, R('__tagname_contains', 'TBR/'))).toEqual([1, 3, 5])
    expect(run_rule(db, R('__tagname_contains', 'manga'))).toEqual([1, 2, 5])
    expect(run_rule(db, R('__tagname_contains', '100%'))).toEqual([6])
    // % and _ are literal characters, not LIKE wildcards
    expect(run_rule(db, R('__tagname_contains', '%'))).toEqual([6])
    expect(run_rule(db, R('__tagname_contains', '_'))).toEqual([7])
    // The old compileFilterGroups special-cased an empty contains search.
    expect(run_rule(db, R('__tagname_contains', ''))).toEqual([])
    // 'İstanbul'.toLowerCase() === 'i̇stanbul', which contains an 'a' too.
    expect(run_rule(db, R('__tagname_contains', 'a'))).toEqual([1, 2, 5, 6, 7])
    expect(run_rule(db, R('__tagname_contains', 'a%'))).toEqual([])
    expect(run_rule(db, R('__tagname_contains', 'zzz'))).toEqual([])
  })

  test('attribute_exists uses JSON presence (explicit null exists)', () => {
    db = seed_fixture()
    expect(run_rule(db, R('attribute_exists', 'count'))).toEqual([1, 2, 3, 5, 7])
    expect(run_rule(db, R('attribute_exists', 'none'))).toEqual([1, 3])
    expect(run_rule(db, R('attribute_exists', 'missing'))).toEqual([])
    expect(run_rule(db, R('attribute_exists', 'missing', { invert: true }))).toEqual(ALL_IDS)
    expect(run_rule(db, R('attribute_exists', 'flag'))).toEqual([1, 2, 5, 6])
    expect(run_rule(db, R('attribute_exists', 'obj'))).toEqual([1, 2])
    expect(run_rule(db, R('attribute_exists', 'dot.key'))).toEqual([1])
    expect(run_rule(db, R('attribute_exists', 'a.b'))).toEqual([1])
    expect(run_rule(db, R('attribute_exists', 'a'))).toEqual([])
    expect(run_rule(db, R('attribute_exists', ''))).toEqual([1])
    expect(run_rule(db, R('attribute_exists', 'sp ace'))).toEqual([1])
    expect(run_rule(db, R('attribute_exists', 'quote"attr'))).toEqual([1])
  })

  test('kind_equal and empty_attributes filter on item fields', () => {
    db = seed_db([], [
      { id: 1, kind: 'author', title: 'author-empty', attributes: {} },
      { id: 2, kind: 'author', title: 'author-filled', attributes: { x: 1 } },
      { id: 3, kind: 'manga', title: 'manga-empty', attributes: {} },
    ])
    expect(run_rule(db, R('kind_equal', 'author'))).toEqual([1, 2])
    expect(run_rule(db, R('kind_equal', 'manga'))).toEqual([3])
    expect(run_rule(db, R('kind_equal', 'Author'))).toEqual([])
    expect(run_rule(db, R('kind_equal', 'author', { invert: true }))).toEqual([3])
    expect(run_rule(db, R('empty_attributes', null))).toEqual([1, 3])
    expect(run_rule(db, R('empty_attributes', null, { invert: true }))).toEqual([2])

    // The predicate compares canonical JSON, not the exact stored text.
    db.prepare("UPDATE items SET attributes = ' { } ' WHERE id = 2").run()
    expect(run_rule(db, R('empty_attributes', null))).toEqual([1, 2, 3])
  })

  test('kind_equal uses the partial kind index', () => {
    db = open_test_db()
    const compiled = compile_filter_rule_sql(R('kind_equal', 'author'))
    const plan = db.prepare(`
      EXPLAIN QUERY PLAN SELECT items.id FROM items
      WHERE items.role <> 'tag' AND (${compiled.sql})
    `).all(...compiled.params as never[]) as Array<{ detail: string }>
    expect(plan.some(row => row.detail.includes('items_kind'))).toBe(true)
  })

  test('attribute_equal distinguishes strings, numbers, booleans and null', () => {
    db = seed_fixture()
    expect(run_rule(db, R('attribute_equal', { name: 'count', value: 9 }))).toEqual([1, 3, 7])
    expect(run_rule(db, R('attribute_equal', { name: 'count', value: '9' }))).toEqual([5])
    expect(run_rule(db, R('attribute_equal', { name: 'flag', value: true }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'flag', value: false }))).toEqual([2])
    expect(run_rule(db, R('attribute_equal', { name: 'flag', value: 1 }))).toEqual([5, 6])
    expect(run_rule(db, R('attribute_equal', { name: 'flag', value: 0 }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'zero', value: 0 }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'zero', value: false }))).toEqual([2, 6])
    expect(run_rule(db, R('attribute_equal', { name: 'none', value: null }))).toEqual([1, 3])
    expect(run_rule(db, R('attribute_equal', { name: 'missing', value: null }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'label', value: 'foo' }))).toEqual([1, 3])
    expect(run_rule(db, R('attribute_equal', { name: 'dot.key', value: 'ok' }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'rating', value: 4 }))).toEqual([1, 3])
    expect(run_rule(db, R('attribute_equal', { name: 'rating', value: 4.5 }))).toEqual([2])
    expect(run_rule(db, R('attribute_equal', { name: 'real', value: 2.5 }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'int', value: 2 }))).toEqual([1])

    // Objects are compared with JS === in the old predicate, so an inline
    // object literal never matches a JSON-parsed object.
    expect(run_rule(db, R('attribute_equal', { name: 'obj', value: { a: 1 } }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'obj', value: {} }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'none', value: 0 }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'count', value: Number.NaN }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'count', value: Number.POSITIVE_INFINITY }))).toEqual([])
  })

  test('attribute_equal compares arrays element-by-element with strict types', () => {
    db = seed_fixture()
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: ['a', 1, true, null] }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: ['a', 1, true] }))).toEqual([2])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: ['a', '1', true] }))).toEqual([5])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: [1, 'a', true] }))).toEqual([7])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: [] }))).toEqual([3])
    expect(run_rule(db, R('attribute_equal', { name: 'empty', value: [] }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: ['a', 1, true, false] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: ['a', 1] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: [true, 1, 'a', null] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: ['a', 1, true, null, 'extra'] }))).toEqual([])

    // JSON numbers compare by value: 2.5 and -3 are real, 1 is integer.
    expect(run_rule(db, R('attribute_equal', { name: 'numbers', value: [1, 2.5, -3] }))).toEqual([1])
    expect(run_rule(db, R('attribute_equal', { name: 'numbers', value: [1, 2.5] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'numbers', value: [1, 2.5, '-3'] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'numbers', value: [1, 2.5, -3, 0] }))).toEqual([])

    // An array holding an object/array/non-finite number can never match the
    // old strict === element comparison.
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: [{ a: 1 }] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: [1, 2.5, Number.NaN] }))).toEqual([])
    expect(run_rule(db, R('attribute_equal', { name: 'tags', value: [[1]] }))).toEqual([])
  })

  test('attribute_object_match recursively matches partial objects with JSON types', () => {
    db = seed_fixture()
    const match = (name: string, value: unknown) => run_rule(
      db as DatabaseSync,
      R('attribute_object_match', { attr_name: name, match: value }),
    )

    expect(match('obj', { a: 1 })).toEqual([1])
    expect(match('obj', { a: 2 })).toEqual([2])
    expect(match('obj', { a: 1, nested: { b: 'x' } })).toEqual([1])
    expect(match('obj', { nested: { b: 'x' } })).toEqual([1])
    expect(match('obj', { nested: { b: 'y' } })).toEqual([])
    expect(match('obj', { a: 1, flag: true })).toEqual([1])
    expect(match('obj', { flag: true })).toEqual([1])
    expect(match('obj', { empty: null })).toEqual([1])
    expect(match('obj', { empty: null, missing: null })).toEqual([])
    expect(match('obj', { missing: null })).toEqual([])
    // Extra actual keys are allowed, but types must match exactly.
    expect(match('obj', { a: true })).toEqual([])
    expect(match('obj', { a: '1' })).toEqual([])
    expect(match('obj', { nested: {} })).toEqual([])
    expect(match('obj', {})).toEqual([])
    expect(match('obj', { a: [1] })).toEqual([])
    expect(match('obj', { a: Number.NaN })).toEqual([])
    expect(match('obj', { a: Number.POSITIVE_INFINITY })).toEqual([])

    expect(match('metrics', { int: 9 })).toEqual([1])
    expect(match('metrics', { real: 2.5 })).toEqual([1])
    expect(match('metrics', { int: 2.5 })).toEqual([])
    expect(match('metrics', { real: 2 })).toEqual([])

    // Quoted-label path edge cases: dots, quotes, spaces and an empty label.
    expect(match('a.b', { 'c"d': 5 })).toEqual([1])
    expect(match('sp ace', { 'x.y': 'z' })).toEqual([1])
    expect(match('quote"attr', { 'back\\key': true })).toEqual([1])
    expect(match('quote"attr', { 'back\\key': true, '': null })).toEqual([1])
    expect(match('quote"attr', { '': null })).toEqual([1])

    // The actual value must be an object for the top-level attribute.
    expect(match('label', { a: 1 })).toEqual([])
    expect(match('none', { a: 1 })).toEqual([])
    expect(match('tags', { 0: 'a' })).toEqual([])
    expect(match('count', { a: 1 })).toEqual([])
    expect(match('missing', { a: 1 })).toEqual([])
    expect(match('a', { b: 1 })).toEqual([])

    // Invalid match/attr_name inputs match nothing, just like the old guard.
    expect(match('obj', null)).toEqual([])
    expect(match('obj', [])).toEqual([])
    expect(match('obj', 'string')).toEqual([])
    expect(match('obj', undefined)).toEqual([])
    expect(match(1 as unknown as string, { a: 1 })).toEqual([])

    // Inverting any of the above gives the exact complement.
    const compiled = compile_filter_rule_sql(R(
      'attribute_object_match',
      { attr_name: 'obj', match: { a: 1 } },
      { invert: true },
    ))
    expect(ids_where(db, compiled)).toEqual([2, 3, 4, 5, 6, 7])
  })

  test('attribute_object_match treats a missing object as false, not truthy', () => {
    db = seed_fixture()
    const compiled = compile_filter_rule_sql(R(
      'attribute_object_match',
      { attr_name: 'missing', match: { a: 1 } },
      { invert: true },
    ))
    expect(ids_where(db, compiled)).toEqual(ALL_IDS)

    const empty_match = compile_filter_rule_sql(R(
      'attribute_object_match',
      { attr_name: 'obj', match: {} },
      { invert: true },
    ))
    expect(ids_where(db, empty_match)).toEqual(ALL_IDS)
  })

  test('date_range is inclusive and handles NULL and invalid bounds like the old predicate', () => {
    db = seed_fixture()
    const range = (
      field: 'release_date' | 'create_date' | 'update_date',
      start_date: string | null,
      end_date: string | null,
    ) => run_rule(
      db as DatabaseSync,
      R('date_range', { field, start_date, end_date }),
    )

    expect(range(
      'release_date',
      '2026-01-01T00:00:00.000Z',
      '2026-01-31T23:59:59.999Z',
    )).toEqual([1, 6])
    expect(range('release_date', null, '2026-01-15T12:00:00.000Z')).toEqual([1, 6])
    expect(range('release_date', '2026-01-15T12:00:00.000Z', null)).toEqual([3, 5, 6])
    expect(range('release_date', null, null)).toEqual(ALL_IDS)
    expect(range('release_date', 'not-a-date', null)).toEqual([])
    expect(range('release_date', null, 'not-a-date')).toEqual([])
    expect(range('release_date', '2026-01-15T12:00:00.000Z', '2026-01-15T12:00:00.000Z')).toEqual([6])
    expect(range('release_date', '2026-01-01', '2026-01-01')).toEqual([1])

    expect(range(
      'create_date',
      '2026-01-15T00:00:00.000Z',
      '2026-01-20T00:00:00.000Z',
    )).toEqual([2, 6, 7])
    expect(range(
      'update_date',
      '2026-01-01T00:00:00.000Z',
      '2026-01-15T00:00:00.000Z',
    )).toEqual([4, 6])

    expect(() => run_rule(
      db as DatabaseSync,
      R('date_range', {
        field: 'bogus',
        start_date: '2026-01-01T00:00:00.000Z',
        end_date: null,
      }),
    )).toThrow(/date_range field/)
  })

  test('empty_release_date matches only release_date IS NULL', () => {
    db = seed_fixture()
    expect(run_rule(db, R('empty_release_date', null))).toEqual([2, 4, 7])
  })
})

// ---------------------------------------------------------------------------
// Group / rule short-circuit, logic and inversion semantics
// ---------------------------------------------------------------------------

describe('group and rule logic', () => {
  test('rule order matters: a true OR short-circuits later false AND rules', () => {
    db = seed_fixture()

    // OR true first, AND false later -> the group is true for item 1.
    expect(run_groups(db, [G([
      R('title', 'Alpha', { logic: 'or' }),
      R('title', 'zzz', { logic: 'and' }),
    ])])).toEqual([1])

    // AND false first -> false immediately, the later OR is not reached.
    expect(run_groups(db, [G([
      R('title', 'zzz', { logic: 'and' }),
      R('title', 'Alpha', { logic: 'or' }),
    ])])).toEqual([])

    // OR false sets the group's `any` to false; a later true AND does not
    // restore it.
    expect(run_groups(db, [G([
      R('title', 'zzz', { logic: 'or' }),
      R('title', 'Alpha', { logic: 'and' }),
    ])])).toEqual([])
    // ...but a later true OR does restore it.
    expect(run_groups(db, [G([
      R('title', 'zzz', { logic: 'or' }),
      R('title', 'Alpha', { logic: 'and' }),
      R('title', 'Alpha', { logic: 'or' }),
    ])])).toEqual([1])

    // AND true then OR false -> the OR leaves `any` false.
    expect(run_groups(db, [G([
      R('title', 'Alpha', { logic: 'and' }),
      R('title', 'zzz', { logic: 'or' }),
    ])])).toEqual([])
    // OR true (empty substring is in every title) wins over a later false AND.
    expect(run_groups(db, [G([
      R('title', '', { logic: 'or' }),
      R('title', 'zzz', { logic: 'and' }),
    ])])).toEqual(ALL_IDS)
    // AND true then OR true -> true.
    expect(run_groups(db, [G([
      R('title', '', { logic: 'and' }),
      R('title', 'Alpha', { logic: 'or' }),
    ])])).toEqual([1])
  })

  test('rule invert is applied before rule logic (including NULL-producing rules)', () => {
    db = seed_fixture()
    expect(run_rule(db, R('title', 'zzz', { invert: true }))).toEqual(ALL_IDS)
    expect(run_rule(db, R('attribute_exists', 'missing', { invert: true }))).toEqual(ALL_IDS)
    expect(run_rule(db, R('attribute_object_match', { attr_name: 'missing', match: { a: 1 } }, { invert: true }))).toEqual(ALL_IDS)
    expect(run_rule(db, R('has_children', null, { invert: true }))).toEqual([3, 4, 5, 6, 7])
    expect(run_rule(db, R('is_child_item', null, { invert: true }))).toEqual([1, 5, 6, 7])

    // invert true on an OR rule short-circuits the group to true.
    expect(run_groups(db, [G([
      R('title', 'zzz', { logic: 'or', invert: true }),
      R('title', 'zzz', { logic: 'and' }),
    ])])).toEqual(ALL_IDS)
    // invert true on a failing AND rule still fails the group.
    expect(run_groups(db, [G([
      R('title', '', { logic: 'and', invert: true }),
    ])])).toEqual([])
  })

  test('group invert is applied after the group predicate', () => {
    db = seed_fixture()
    expect(run_group(db, G([R('title', 'Alpha')], { invert: true }))).toEqual([2, 3, 4, 5, 6, 7])
    expect(run_group(db, G([R('title', 'zzz')], { invert: true }))).toEqual(ALL_IDS)
    expect(run_group(db, G([R('title', '')], { invert: true }))).toEqual([])
    expect(run_group(db, G([], { invert: true }))).toEqual([])
    expect(run_group(db, G([]))).toEqual(ALL_IDS)

    // Inverted empty group is false even when another group matches.
    expect(run_groups(db, [
      G([R('title', 'Alpha')], { logic: 'or' }),
      G([], { logic: 'and', invert: true }),
    ])).toEqual([1])
  })

  test('group-level short-circuit follows the same state machine', () => {
    db = seed_fixture()
    // Group 1 is OR and true for item 1; group 2 AND false is skipped.
    expect(run_groups(db, [
      G([R('title', 'Alpha')], { logic: 'or' }),
      G([R('title', 'zzz')], { logic: 'and' }),
    ])).toEqual([1])

    // First AND group fails for everyone.
    expect(run_groups(db, [
      G([R('title', 'zzz')], { logic: 'and' }),
      G([R('title', 'Alpha')], { logic: 'or' }),
    ])).toEqual([])

    // An OR group that is false sets `any=false`; a later AND true does not
    // make the whole result true.
    expect(run_groups(db, [
      G([R('title', 'zzz')], { logic: 'or' }),
      G([R('title', 'Alpha')], { logic: 'and' }),
    ])).toEqual([])
    // ...but a later true OR group does.
    expect(run_groups(db, [
      G([R('title', 'zzz')], { logic: 'or' }),
      G([R('title', 'Alpha')], { logic: 'and' }),
      G([R('title', 'Alpha')], { logic: 'or' }),
    ])).toEqual([1])

    // AND true then OR true: every item matches because the OR group is true
    // for every item (empty substring).
    expect(run_groups(db, [
      G([R('title', '')], { logic: 'and' }),
      G([R('title', '')], { logic: 'or' }),
    ])).toEqual(ALL_IDS)

    // AND true then OR false -> `any` ends false.
    expect(run_groups(db, [
      G([R('title', '')], { logic: 'and' }),
      G([R('title', 'zzz')], { logic: 'or' }),
    ])).toEqual([])
  })

  test('empty filter list, empty groups and unknown logic values mirror the old code', () => {
    db = seed_fixture()
    expect(run_groups(db, [])).toEqual(ALL_IDS)
    expect(run_groups(db, [G([])])).toEqual(ALL_IDS)
    expect(run_groups(db, [G([], { logic: 'or' })])).toEqual(ALL_IDS)

    // The old loops compare `logic === 'and'`; any other value behaves like OR.
    expect(run_groups(db, [G([
      R('title', 'Alpha', { logic: 'AND' as 'and' }),
      R('title', 'zzz', { logic: 'and' }),
    ])])).toEqual([1])
    expect(run_groups(db, [G(
      [R('title', 'Alpha')],
      { logic: 'AND' as 'and' },
    )])).toEqual([1])
    expect(run_groups(db, [G([R('title', 'Alpha')], { logic: 'anything' as 'and' })])).toEqual([1])
  })

  test('removed and unknown rules throw instead of falling back to a JS predicate', () => {
    for (const name of ['__custom_predicate', 'has_multi_original', 'search', 'tag_contains']) {
      const rule = R(name as FilterRule['name'], null)
      expect(() => compile_filter_rule_sql(rule)).toThrow(/unknown filter rule/)
      expect(() => compile_filter_groups_sql([G([rule])])).toThrow(/unknown filter rule/)
    }
  })

  test('top-level expression stays parenthesized when a keyset AND is appended', () => {
    db = seed_fixture()
    // g1 is a top-level OR group; g2 matches every item. Item 1 passes g1 but
    // is before the keyset cursor and must not leak into the next page.
    const groups = [
      G([R('title', 'Alpha')], { logic: 'or' }),
      G([R('title', '')], { logic: 'or' }),
    ]
    const compiled = compile_filter_groups_sql(groups)
    const rows = db.prepare(`
      SELECT items.id AS id
      FROM items
      WHERE items.role <> 'tag' AND ${compiled.sql} AND items.id > ?
      ORDER BY items.id ASC
    `).all(...compiled.params as never[], 2) as Array<{ id: number }>
    expect(rows.map(row => row.id)).toEqual([3, 4, 5, 6, 7])
  })
})

// ---------------------------------------------------------------------------
// Parity with the legacy ItemFilterCond oracle
// ---------------------------------------------------------------------------

function parity_rules(): FilterRule[] {
  return [
    R('title', 'Alpha'),
    R('title', 'manga'),
    R('title', '100%'),
    R('title', ''),
    R('title', 'zzz'),
    R('is_child_item', null),
    R('parent', null),
    R('parent', 1),
    R('parent', 3),
    R('parent', 999),
    R('has_tag', 1),
    R('has_tag', 4),
    R('has_tag', 999),
    R('empty_tag', null),
    R('tag_match_count', { tags: [1, 2], mode: 'all' }),
    R('tag_match_count', { tags: [1, 2], mode: 'none' }),
    R('tag_match_count', { tags: [1, 2], mode: 'exactly_one' }),
    R('tag_match_count', { tags: [1, 2], mode: 'any' }),
    R('tag_match_count', { tags: [], mode: 'all' }),
    R('tag_match_count', { tags: [], mode: 'none' }),
    R('tag_match_count', { tags: [], mode: 'exactly_one' }),
    R('tag_match_count', { tags: [], mode: 'any' }),
    R('tag_match_count', { tags: [1, 1], mode: 'all' }),
    R('tag_match_count', { tags: [1, 1, 2], mode: 'all' }),
    R('tag_match_count', { tags: [1, '1'], mode: 'all' }),
    R('tag_match_count', { tags: [1, '1'], mode: 'exactly_one' }),
    R('tag_match_count', { tags: [1, '1'], mode: 'any' }),
    R('tag_match_count', { tags: ['a'], mode: 'none' }),
    R('tag_match_count', { tags: ['a'], mode: 'any' }),
    R('tag_match_count', { tags: [1, 2], mode: 'all' }),
    R('tag_match_count', { tags: [1, 2], mode: 'bogus' }),
    R('empty_release_date', null),
    R('attribute_equal', { name: 'count', value: 9 }),
    R('attribute_equal', { name: 'count', value: '9' }),
    R('attribute_equal', { name: 'flag', value: true }),
    R('attribute_equal', { name: 'flag', value: false }),
    R('attribute_equal', { name: 'flag', value: 1 }),
    R('attribute_equal', { name: 'flag', value: 0 }),
    R('attribute_equal', { name: 'zero', value: 0 }),
    R('attribute_equal', { name: 'zero', value: false }),
    R('attribute_equal', { name: 'none', value: null }),
    R('attribute_equal', { name: 'missing', value: null }),
    R('attribute_equal', { name: 'label', value: 'foo' }),
    R('attribute_equal', { name: 'tags', value: ['a', 1, true, null] }),
    R('attribute_equal', { name: 'tags', value: ['a', 1, true] }),
    R('attribute_equal', { name: 'tags', value: [] }),
    R('attribute_equal', { name: 'tags', value: ['a', '1', true] }),
    R('attribute_equal', { name: 'tags', value: [1, 'a', true] }),
    R('attribute_equal', { name: 'tags', value: ['a', 1, true, false] }),
    R('attribute_equal', { name: 'numbers', value: [1, 2.5, -3] }),
    R('attribute_equal', { name: 'numbers', value: [1, 2.5] }),
    R('attribute_equal', { name: 'obj', value: { a: 1 } }),
    R('attribute_equal', { name: 'obj', value: {} }),
    R('attribute_equal', { name: 'dot.key', value: 'ok' }),
    R('attribute_equal', { name: '', value: 'empty-key' }),
    R('attribute_equal', { name: 'rating', value: 4 }),
    R('attribute_equal', { name: 'real', value: 2.5 }),
    R('attribute_equal', { name: 'none', value: 0 }),
    R('attribute_equal', { name: 'count', value: Number.NaN }),
    R('attribute_exists', 'count'),
    R('attribute_exists', 'none'),
    R('attribute_exists', 'missing'),
    R('attribute_exists', 'label'),
    R('attribute_exists', 'dot.key'),
    R('attribute_exists', 'a.b'),
    R('attribute_exists', 'obj.a'),
    R('attribute_exists', 'a'),
    R('attribute_exists', ''),
    R('attribute_exists', 'flag'),
    R('attribute_exists', 'sp ace'),
    R('attribute_exists', 'quote"attr'),
    R('child_count', { operator: '=', value: 0 }),
    R('child_count', { operator: '=', value: 1 }),
    R('child_count', { operator: '=', value: 2 }),
    R('child_count', { operator: '>=', value: 1 }),
    R('child_count', { operator: '<', value: 1 }),
    R('child_count', { operator: '>', value: 1 }),
    R('child_count', { operator: '<=', value: 1 }),
    R('child_count', { operator: '!', value: 1 }),
    R('child_count', { operator: '=', value: '1' }),
    R('child_count', { operator: '=', value: Number.NaN }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: 1 } }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: 1, nested: { b: 'x' } } }),
    R('attribute_object_match', { attr_name: 'obj', match: { nested: { b: 'x' } } }),
    R('attribute_object_match', { attr_name: 'obj', match: { nested: { b: 'y' } } }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: true } }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: '1' } }),
    R('attribute_object_match', { attr_name: 'obj', match: { empty: null } }),
    R('attribute_object_match', { attr_name: 'obj', match: { missing: null } }),
    R('attribute_object_match', { attr_name: 'obj', match: {} }),
    R('attribute_object_match', { attr_name: 'obj', match: { nested: {} } }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: Number.NaN } }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: [1] } }),
    R('attribute_object_match', { attr_name: 'metrics', match: { real: 2.5, int: 9 } }),
    R('attribute_object_match', { attr_name: 'a.b', match: { 'c"d': 5 } }),
    R('attribute_object_match', { attr_name: 'quote"attr', match: { 'back\\key': true } }),
    R('attribute_object_match', { attr_name: 'quote"attr', match: { '': null } }),
    R('attribute_object_match', { attr_name: 'quote"attr', match: { 'back\\key': true, '': null } }),
    R('attribute_object_match', { attr_name: 'sp ace', match: { 'x.y': 'z' } }),
    R('attribute_object_match', { attr_name: 'missing', match: { a: 1 } }),
    R('attribute_object_match', { attr_name: 'label', match: { a: 1 } }),
    R('attribute_object_match', { attr_name: 'obj', match: null }),
    R('attribute_object_match', { attr_name: 'obj', match: [] }),
    R('attribute_object_match', { attr_name: 'obj', match: { a: 1 } }, { invert: true }),
    R('date_range', {
      field: 'release_date',
      start_date: '2026-01-01T00:00:00.000Z',
      end_date: '2026-01-31T23:59:59.999Z',
    }),
    R('date_range', {
      field: 'release_date',
      start_date: null,
      end_date: '2026-01-15T12:00:00.000Z',
    }),
    R('date_range', {
      field: 'release_date',
      start_date: '2026-01-15T12:00:00.000Z',
      end_date: null,
    }),
    R('date_range', {
      field: 'release_date',
      start_date: '2026-01-01T08:00:00+08:00',
      end_date: null,
    }),
    R('date_range', { field: 'release_date', start_date: null, end_date: null }),
    R('date_range', { field: 'release_date', start_date: 'not-a-date', end_date: null }),
    R('date_range', {
      field: 'create_date',
      start_date: '2026-01-15T00:00:00.000Z',
      end_date: '2026-01-20T00:00:00.000Z',
    }),
    R('date_range', {
      field: 'update_date',
      start_date: '2026-01-01T00:00:00.000Z',
      end_date: '2026-01-15T00:00:00.000Z',
    }),
    R('__tagname_equal', 'type/manga'),
    R('__tagname_equal', 'TYPE/MANGA'),
    R('__tagname_equal', '100%'),
    R('__tagname_equal', 'nope'),
    R('__tagname_equal', 'İSTANBUL'),
    R('__tagname_contains', 'tbr/'),
    R('__tagname_contains', 'TBR/'),
    R('__tagname_contains', '100%'),
    R('__tagname_contains', '%'),
    R('__tagname_contains', '_'),
    R('__tagname_contains', ''),
    R('__tagname_contains', 'a'),
    R('__tagname_contains', 'zzz'),
  ]
}

describe('parity with the legacy ItemFilterCond oracle', () => {
  test('every rule and its invert/group-invert variants agree with old ItemFilterCond', () => {
    db = seed_fixture()
    const oracle = create_legacy_oracle(db)
    const rules = parity_rules()

    for (const base_rule of rules) {
      for (const invert of [false, true]) {
        for (const group_invert of [false, true]) {
          const rule = { ...base_rule, invert } as FilterRule
          const groups = [G([rule], { invert: group_invert })]
          const compiled = compile_filter_groups_sql(groups)
          const actual = ids_where(db, compiled)
          const expected = oracle(groups)
          expect(actual, JSON.stringify(rule)).toEqual(expected)
        }
      }
    }
  })

  test('compile_filter_rule_sql / compile_filter_group_sql agree with compile_filter_groups_sql', () => {
    db = seed_fixture()
    for (const base_rule of parity_rules()) {
      for (const invert of [false, true]) {
        const rule = { ...base_rule, invert } as FilterRule
        const via_rule = run_rule(db, rule)
        const via_groups = run_groups(db, [G([rule])])
        expect(via_groups, JSON.stringify(rule)).toEqual(via_rule)

        const group = G([rule], { invert: true })
        expect(run_group(db, group)).toEqual(run_groups(db, [group]))
      }
    }
  })

  test('all single-group rule sequences of length 1..3 agree with old short-circuit semantics', () => {
    db = seed_fixture()
    const oracle = create_legacy_oracle(db)
    const pool = [
      R('title', ''),
      R('title', 'Alpha'),
      R('title', 'zzz'),
      R('has_tag', 1),
    ]
    let cases = 0

    for (const length of [1, 2, 3]) {
      const sequence_count = pool.length ** length
      for (let sequence_code = 0; sequence_code < sequence_count; sequence_code += 1) {
        const chosen: FilterRule[] = []
        let code = sequence_code
        for (let i = 0; i < length; i += 1) {
          chosen.push(pool[code % pool.length])
          code = Math.floor(code / pool.length)
        }

        for (let logic_mask = 0; logic_mask < 2 ** length; logic_mask += 1) {
          for (let invert_mask = 0; invert_mask < 2 ** length; invert_mask += 1) {
            const rules = chosen.map((base, i) => ({
              ...base,
              logic: ((logic_mask >> i) & 1) === 1 ? 'or' : 'and',
              invert: ((invert_mask >> i) & 1) === 1,
            })) as FilterRule[]
            const groups = [G(rules)]
            const actual = ids_where(db, compile_filter_groups_sql(groups))
            const expected = oracle(groups)
            expect(actual, JSON.stringify(rules)).toEqual(expected)
            cases += 1
          }
        }
      }
    }

    expect(cases).toBe(4368)
  }, 60_000)

  test('all ordered pairs (and deterministic triples) of group variants agree with old semantics', () => {
    db = seed_fixture()
    const oracle = create_legacy_oracle(db)
    const base_rule_sets: FilterRule[][] = [
      [R('title', '')],
      [R('title', 'zzz')],
      [R('title', 'Alpha')],
      [R('has_tag', 1)],
      [],
    ]

    const variants: FilterGroup[] = []
    for (const rules of base_rule_sets) {
      for (const invert of [false, true]) {
        for (const logic of ['and', 'or'] as const) {
          variants.push(G(rules.map(rule => ({ ...rule, logic: 'and' as const })), {
            invert,
            logic,
          }))
        }
      }
    }
    expect(variants.length).toBe(20)

    let cases = 0
    for (const first of variants) {
      for (const second of variants) {
        const groups = [first, second]
        const actual = ids_where(db, compile_filter_groups_sql(groups))
        const expected = oracle(groups)
        expect(actual, JSON.stringify(groups)).toEqual(expected)
        cases += 1
      }
    }

    // A deterministic sample of triples covers the "first OR false, later AND
    // true, final OR false/true" paths the pairwise test cannot reach.
    let seed = 0x5eed1234
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 0x1_0000_0000
    }
    for (let i = 0; i < 200; i += 1) {
      const groups = [0, 1, 2].map(() => (
        variants[Math.floor(next() * variants.length)]
      ))
      const actual = ids_where(db, compile_filter_groups_sql(groups))
      const expected = oracle(groups)
      expect(actual, JSON.stringify(groups)).toEqual(expected)
      cases += 1
    }

    expect(cases).toBe(600)
  }, 60_000)
})

// ---------------------------------------------------------------------------
// bulk_transform_would_change SQL predicate
// ---------------------------------------------------------------------------

const BULK_TAGS: SeedTag[] = [
  { id: 1, name: 'a' },
  { id: 2, name: 'b' },
  { id: 3, name: 'c' },
  { id: 4, name: 'd' },
]

const BULK_ITEMS: SeedItem[] = [
  { id: 1, title: 'empty', tags: [] },
  { id: 2, title: 'a', tags: [1] },
  { id: 3, title: 'b', tags: [2] },
  { id: 4, title: 'a,b', tags: [1, 2] },
  { id: 5, title: 'b,a', tags: [2, 1] },
  { id: 6, title: 'a,b,c', tags: [1, 2, 3] },
  { id: 7, title: 'b,c,a', tags: [2, 3, 1] },
  { id: 8, title: 'c,b,a', tags: [3, 2, 1] },
  { id: 9, title: 'a,c', tags: [1, 3] },
  { id: 10, title: 'c,a', tags: [3, 1] },
]

function tag_object(id: number): Tag {
  return constructTag(stored_tag_id(id), { name: `tag-${id}`, attributes: {} })
}

function remove_step(id: number, tag_id: number): BulkTagStep {
  return { id, kind: 'remove', tag: tag_object(tag_id) }
}

function append_step(id: number, tag_id: number): BulkTagStep {
  return { id, kind: 'append', tag: tag_object(tag_id) }
}

function replace_step(
  id: number,
  from: number,
  to: number,
  when_source_missing: 'append_target' | 'do_nothing',
): BulkTagStep {
  return {
    id,
    kind: 'replace',
    from: tag_object(from),
    to: tag_object(to),
    when_source_missing,
  }
}

function seed_bulk(): DatabaseSync {
  return seed_db(BULK_TAGS, BULK_ITEMS)
}

function bulk_expected_ids(steps: BulkTagStep[]): number[] {
  return BULK_ITEMS
    .filter(item => bulk_transform_would_change(
      (item.tags ?? []).map(stored_tag_id) as unknown as TagID[],
      steps,
    ))
    .map(item => item.id)
}

function run_bulk_expression(database: DatabaseSync, steps: BulkTagStep[]): number[] {
  return ids_where(database, compile_bulk_transform_would_change_sql(steps))
}

describe('bulk_transform_would_change SQL predicate', () => {
  test('empty steps are a constant false expression', () => {
    const compiled = compile_bulk_transform_would_change_sql([])
    expect(compiled).toEqual({ sql: '0', params: [] })
    db = seed_bulk()
    expect(ids_where(db, compiled)).toEqual([])
  })

  test('remove / append / replace semantics including when_source_missing', () => {
    db = seed_bulk()
    const cases: Array<{ steps: BulkTagStep[] }> = [
      { steps: [remove_step(1, 1)] },
      { steps: [remove_step(1, 99)] },
      { steps: [append_step(1, 1)] },
      { steps: [append_step(1, 4)] },
      { steps: [replace_step(1, 1, 2, 'do_nothing')] },
      { steps: [replace_step(1, 1, 2, 'append_target')] },
      { steps: [replace_step(1, 1, 1, 'do_nothing')] }, // from === to: no-op
      { steps: [replace_step(1, 3, 4, 'append_target')] },
      { steps: [replace_step(1, 3, 4, 'do_nothing')] },
    ]

    for (const { steps } of cases) {
      const actual = run_bulk_expression(db, steps)
      expect(actual, JSON.stringify(steps)).toEqual(bulk_expected_ids(steps))
    }
  })

  test('order-sensitive sequences are replayed exactly', () => {
    db = seed_bulk()
    const cases: BulkTagStep[][] = [
      // remove a then append a moves a to the end; [a,b] => [b,a] changes but
      // [b,a] => [b,a] does not.
      [remove_step(1, 1), append_step(2, 1)],
      // replace a->b then b->a restores [a] but not [a,b].
      [replace_step(1, 1, 2, 'do_nothing'), replace_step(2, 2, 1, 'do_nothing')],
      // append then remove a tag that existed is a change; for others no.
      [append_step(1, 3), remove_step(2, 3)],
      // remove two tags / append to order change.
      [remove_step(1, 2), append_step(2, 2), remove_step(3, 1), append_step(4, 1)],
      // repeated replace where target already exists.
      [replace_step(1, 1, 2, 'do_nothing'), replace_step(2, 1, 2, 'append_target')],
      // append target is a no-op if it already exists; source missing.
      [replace_step(1, 3, 2, 'append_target')],
      // from === to is always a no-op, even within a sequence.
      [replace_step(1, 1, 1, 'append_target'), replace_step(2, 2, 2, 'do_nothing')],
    ]

    for (const steps of cases) {
      const actual = run_bulk_expression(db, steps)
      expect(actual, JSON.stringify(steps)).toEqual(bulk_expected_ids(steps))
    }
  })

  test('most complex sequences match the JS apply_bulk_tag_steps implementation', () => {
    db = seed_bulk()
    const tag_ids = [1, 2, 3, 4]
    let seed = 0x1234abcd
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 0x1_0000_0000
    }
    const pick = <T,>(values: T[]): T => values[Math.floor(next() * values.length)]

    for (let case_index = 0; case_index < 120; case_index += 1) {
      const length = Math.floor(next() * 6) // 0..5 steps
      const steps: BulkTagStep[] = []
      for (let step_index = 0; step_index < length; step_index += 1) {
        const kind = pick(['remove', 'append', 'replace', 'replace'] as const)
        const step_id = step_index + 1
        if (kind === 'remove') {
          steps.push(remove_step(step_id, pick(tag_ids)))
        } else if (kind === 'append') {
          steps.push(append_step(step_id, pick(tag_ids)))
        } else {
          steps.push(replace_step(
            step_id,
            pick(tag_ids),
            pick(tag_ids),
            pick(['append_target', 'do_nothing'] as const),
          ))
        }
      }

      const actual = run_bulk_expression(db, steps)
      const expected = bulk_expected_ids(steps)
      expect(actual, JSON.stringify(steps)).toEqual(expected)
    }
  })

  test('bulk SQL uses parameters and has no unused placeholders', () => {
    db = seed_bulk()
    for (const steps of [
      [remove_step(1, 1)],
      [append_step(1, 2), replace_step(2, 1, 3, 'append_target')],
      [replace_step(1, 1, 2, 'do_nothing'), remove_step(2, 4), append_step(3, 3)],
    ]) {
      const compiled = compile_bulk_transform_would_change_sql(steps)
      compiled_params_are_used(compiled)
      expect(compiled.params).toContain(stored_tag_id(1))
      expect(ids_where(db, compiled)).toEqual(bulk_expected_ids(steps))
    }
  })
})

// ---------------------------------------------------------------------------
// Parameterization / no injection
// ---------------------------------------------------------------------------

describe('parameterization', () => {
  test('user strings are bound, not interpolated into the SQL text', () => {
    db = seed_fixture()
    const suspicious = `x"') OR 1=1 --`
    const rules: FilterRule[] = [
      R('title', suspicious),
      R('attribute_exists', suspicious),
      R('attribute_equal', { name: suspicious, value: 'x' }),
      R('attribute_object_match', { attr_name: suspicious, match: { [suspicious]: 1 } }),
      R('__tagname_equal', suspicious),
      R('__tagname_contains', suspicious),
    ]

    for (const rule of rules) {
      const compiled = compile_filter_rule_sql(rule)
      expect(compiled.sql, JSON.stringify(rule)).not.toContain(suspicious)
      // Attribute rules bind the JSON-escaped path instead of the raw name.
      // The "1=1 --" part survives JSON string escaping.
      expect(
        compiled.params.some(param => (
          typeof param === 'string' && param.includes('1=1 --')
        )),
        JSON.stringify(rule),
      ).toBe(true)
      expect(ids_where(db, compiled)).toEqual([])
    }
  })

  test('path names with dots and quotes stay inside bound JSON path params', () => {
    db = seed_fixture()
    const compiled = compile_filter_rule_sql(R(
      'attribute_object_match',
      { attr_name: 'a.b', match: { 'c"d': 5 } },
    ))
    expect(compiled.sql).not.toContain('a.b')
    expect(compiled.sql).not.toContain('c"d')
    expect(compiled.params).toContain('$."a.b"')
    expect(compiled.params).toContain('$."a.b"."c\\"d"')
    expect(ids_where(db, compiled)).toEqual([1])
  })

  test('invalid child_count operators and invalid date strings do not leak SQL', () => {
    db = seed_fixture()
    const child_count = compile_filter_rule_sql(R('child_count', {
      operator: '= 0 OR 1=1 --' as '=',
      value: 1,
    }))
    expect(child_count).toEqual({ sql: '0', params: [] })
    expect(ids_where(db, child_count)).toEqual([])

    const date_range = compile_filter_rule_sql(R('date_range', {
      field: 'release_date',
      start_date: "2026-01-01' OR 1=1 --",
      end_date: null,
    }))
    expect(date_range).toEqual({ sql: '0', params: [] })
    expect(ids_where(db, date_range)).toEqual([])
  })

  test('every representative compiled rule has exactly one param per placeholder', () => {
    for (const rule of parity_rules()) {
      compiled_params_are_used(compile_filter_rule_sql(rule))
      compiled_params_are_used(compile_filter_groups_sql([G([rule])]))
    }
  })
})
