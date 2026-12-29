import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApi } from '../../../src/server/api'
import { initialize_v3_database } from '../../../src/server/db'
import { V3Repository, type ListingAdvancedPayload } from '../../../src/server/repo/repository'
import { MAX_DATE_MS, viewedAt, type Attributes } from '../../../src/shared/attributes'
import type { FilterRule, ItemSortField } from '../../../src/shared/filter'
import type { Item, ItemID } from '../../../src/shared/item'
import { buildWantReadFilters } from '../../../src/web/views/Home/home-filters'
import { buildViewedMagazineFilters, buildViewedSpineFilters } from '../../../src/web/views/Viewed/viewed-filters'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let repo: V3Repository
let api: ReturnType<typeof createApi>

beforeEach(() => {
  const db = new DatabaseSync(':memory:')
  initialize_v3_database(db)
  repo = new V3Repository(db, '.', test_blob_storage('.'), create_test_image_service())
  api = createApi(repo)
})

afterEach(() => {
  vi.restoreAllMocks()
  repo.close()
})

async function action<T>(action: string, payload: unknown, status = 200): Promise<T> {
  const response = await api.request('/action', { method: 'POST', body: JSON.stringify({ action, payload }) })
  const result = await response.json()
  expect(response.status, JSON.stringify(result)).toBe(status)
  return result as T
}

function add(attributes: Attributes, tags: ItemID[] = [], children: ItemID[] = []) {
  return repo.add_item({ role: 'entity', kind: 'book', title: '漫画 Alpha', attributes, children, tags })
}

function by(name: string): ItemSortField {
  return { kind: 'attribute', name }
}

function listing(options: Partial<ListingAdvancedPayload> = {}) {
  return { filter_groups: [], limit: 0, ...options }
}

async function ids(options: Partial<ListingAdvancedPayload>) {
  return (await repo.listing_item_advanced(listing(options))).map(item => item.id)
}

function matches(...rules: FilterRule[]) {
  return ids({ filter_groups: [{ logic: 'and', invert: false, rules }] })
}

test('attribute keyset pages reverse exactly across types, empty text, ties and zero', async () => {
  for (const score of [true, 2, 0, '10', false, '2', 2, 1.5, null, [], {}, '', -5]) await add({ score })
  await add({})
  const asc = [5, 1, 13, 3, 8, 2, 7, 12, 4, 6]
  for (const desc of [false, true]) {
    const query = listing({ sort_by: by('score'), desc })
    const expected = desc ? [...asc].reverse() : asc
    expect(await ids(query)).toEqual(expected)
    expect(await action('listingItemAdvancedIds', query)).toEqual(expected)
    const items = await action<Item[]>('listingItemAdvanced', query)
    for (const [index, item] of items.entries()) {
      expect(await ids({ ...query, after_id: item.id, limit: 2 })).toEqual(expected.slice(index + 1, index + 3))
      const previous = await ids({ ...query, after_id: item.id, desc: !desc, limit: 2 })
      expect(previous.reverse()).toEqual(expected.slice(Math.max(0, index - 2), index))
    }
  }
})

test('sort keys are literal top-level JSON labels; invalid sort descriptors are rejected', async () => {
  const name = '来源.名"称[0]\\路径'
  await add({ [name]: 20, rank: '💘' })
  await add({ [name]: 10, rank: '💘💘💘' })
  await add({ 来源: { 名称: 1 }, rank: '💘💘' })
  expect(await ids({ sort_by: by(name) })).toEqual([2, 1])
  expect(await ids({ sort_by: by('rank'), desc: true })).toEqual([2, 3, 1])
  for (const sort_by of ['score', by(' '), by('ab\0c'), { kind: 'other', name: 'score' }]) {
    await action('listingItemAdvanced', { ...listing(), sort_by }, 400)
  }
})

test('numeric operators reject strings and booleans and compose with tags, full text and nested filters', async () => {
  const tag = await repo.new_tag({ title: 'collection' })
  for (const score of [0, 8.5, 9, '9', true, null]) await add({ score, meta: { active: true } }, [tag.id])
  await add({ score: 10 })
  await add({ score: 11, meta: { active: false } }, [tag.id])
  const results = { '<': [2], '<=': [2, 3], '=': [3], '>=': [3, 4], '>': [4] }
  for (const operator of ['<', '<=', '=', '>=', '>'] as const) {
    const rules: FilterRule[] = [
      { name: 'has_tag', input: tag.id, logic: 'and' },
      { name: 'full_text', input: '漫画 alpha', logic: 'and' },
      { name: 'attribute_object_match', input: { attr_name: 'meta', match: { active: true } }, logic: 'and' },
      { name: 'attribute_number_compare', input: { name: 'score', operator, value: 8.5 }, logic: 'and' },
    ]
    expect(await ids({ sort_by: by('score'), filter_groups: [{ logic: 'and', invert: false, rules }] }))
      .toEqual(results[operator])
  }
  expect(await matches({ name: 'attribute_equal', input: { name: 'score', value: true }, logic: 'and' })).toEqual([6])
  expect(await matches({ name: 'attribute_equal', input: { name: 'score', value: null }, logic: 'and' })).toEqual([7])
})

test('date ranges validate timestamps even without bounds and include both endpoints', async () => {
  for (const value of [0, 1000, 2000, 3000, '1000', null, false, 1.2, MAX_DATE_MS + 1]) {
    await add({ viewed_at: value })
  }
  await add({})
  // A migration may use a JSON writer that retains a trailing decimal point.
  repo.db.prepare('UPDATE items SET attributes = ? WHERE id = 2').run('{"viewed_at":1000.0}')
  const range = (start: number | null, end: number | null, invert = false) => matches({
    name: 'attribute_date_range', logic: 'and', invert,
    input: {
      name: 'viewed_at',
      start_date: start === null ? null : new Date(start).toISOString(),
      end_date: end === null ? null : new Date(end).toISOString(),
    },
  })
  expect(await range(null, null)).toEqual([1, 2, 3, 4])
  expect(await range(null, null, true)).toEqual([5, 6, 7, 8, 9, 10])
  expect(await range(1000, 2000)).toEqual([2, 3])
  expect(await range(null, 1000)).toEqual([1, 2])
  expect(await range(2000, null)).toEqual([3, 4])
  expect(await ids({ sort_by: by('viewed_at'), desc: true })).toEqual([4, 3, 2, 1])
})

test('mark, refresh and clear use the latest stored attributes, preserving legacy tags and progress', async () => {
  const legacy = await repo.new_tag({ title: 'status/Viewed' })
  const tbr = await repo.new_tag({ title: 'tbr/30' })
  const page = await add({})
  const attributes = { last_read_position: page.id, rank: '💘', custom: { ok: true } }
  const book = await add(attributes, [tbr.id, legacy.id], [page.id])
  const all = { start_date: null, end_date: null }
  const magazine = () => ids({ filter_groups: buildViewedMagazineFilters(all), sort_by: by('viewed_at') })
  const want = () => ids({ filter_groups: buildWantReadFilters() })
  expect(await want()).toEqual([book.id])
  expect(await magazine()).toEqual([])
  // Setting read is now allowed for an entity even when it has no children.
  const pageMarked = await action<Item>('setItemViewed', {
    item_id: page.id, viewed: true, viewed_at: 321,
  })
  expect(viewedAt(pageMarked.attributes)).toBe(321)
  await action('setItemViewed', { item_id: legacy.id, viewed: true }, 400)
  const mark = (viewed: boolean) => action<Item>('setItemViewed', { item_id: book.id, viewed })
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
  expect((await mark(true)).attributes).toEqual({ ...attributes, viewed_at: 1000 })
  expect(await want()).toEqual([])
  expect(await magazine()).toEqual([book.id])
  now.mockReturnValue(2000)
  await repo.update_item(book.id, { title: '更名', tags: [legacy.id, tbr.id] })
  const updated = await repo.get_item(book.id)
  expect(viewedAt(updated.attributes)).toBe(1000)
  const texture = { mode: 'complete' }
  await repo.update_item(book.id, { attributes: { ...updated.attributes, book_texture: texture } })
  expect(await magazine()).toEqual([])
  expect(await ids({ filter_groups: buildViewedSpineFilters(all) })).toEqual([book.id])
  expect(viewedAt((await mark(true)).attributes)).toBe(2000)
  const cleared = await mark(false)
  expect(cleared.attributes).toEqual({ ...attributes, book_texture: texture })
  expect(cleared.tags).toEqual([legacy.id, tbr.id])
  expect(await want()).toEqual([book.id])
  await expect(ids({ sort_by: by('viewed_at'), after_id: book.id })).rejects.toThrow('missing after_id')
})

test('setItemViewed accepts an explicit timestamp, preserves attributes, and validates the timestamp', async () => {
  const book = await add({ rank: '💘', custom: { ok: true } })
  const now = vi.spyOn(Date, 'now').mockReturnValue(5000)
  const marked = await action<Item>('setItemViewed', {
    item_id: book.id, viewed: true, viewed_at: 1234,
  })
  expect(viewedAt(marked.attributes)).toBe(1234)
  expect(marked.attributes.rank).toBe('💘')
  expect(marked.attributes.custom).toEqual({ ok: true })
  expect((await repo.get_item(book.id)).update_date.getTime()).toBe(5000)

  await action('setItemViewed', { item_id: book.id, viewed: true, viewed_at: 1.5 }, 400)
  await action('setItemViewed', { item_id: book.id, viewed: true, viewed_at: MAX_DATE_MS + 1 }, 400)
  await action('setItemViewed', { item_id: book.id, viewed: true, viewed_at: -MAX_DATE_MS - 1 }, 400)
  await action('setItemViewed', { item_id: book.id, viewed: false, viewed_at: 1234 }, 400)

  now.mockReturnValue(6000)
  const cleared = await action<Item>('setItemViewed', { item_id: book.id, viewed: false })
  expect(viewedAt(cleared.attributes)).toBeNull()
  expect((await repo.get_item(book.id)).update_date.getTime()).toBe(6000)
})
