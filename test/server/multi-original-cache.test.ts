import {
  addItem,
  createItemPool,
  deleteItemRecursive,
  listingItemAdvanced,
  updateItem,
} from '../../src/server/legacy/core/ItemPool'
import type { FilterGroup } from '../../src/server/legacy/core/ItemPool'
import { ItemOperation, createForm } from './common'

const multi_original_groups: FilterGroup[] = [{
  invert: false,
  logic: 'and',
  rules: [{
    name: 'has_multi_original',
    input: null,
    logic: 'and',
    invert: false,
  }],
}]

test('multi-original cache follows add, update and recursive delete', () => {
  const [get_pool, op] = ItemOperation(createItemPool([]))

  const child_a = op(addItem, createForm({ title: 'child a', original: 'a.jpg' }))
  const child_b = op(addItem, createForm({ title: 'child b', original: 'b.jpg' }))
  const parent_a = op(addItem, createForm({
    title: 'parent a',
    original: [child_a.id, child_b.id],
  }))
  const child_c = op(addItem, createForm({ title: 'child c', original: 'c.jpg' }))
  const parent_b = op(addItem, createForm({
    title: 'parent b',
    original: [child_c.id],
  }))

  const all_parents = listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    multi_original_groups,
  )
  expect(all_parents).toStrictEqual([parent_a.id, parent_b.id])

  const first_page = listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    1,
    false,
    multi_original_groups,
  )
  expect(first_page).toStrictEqual([parent_a.id])
  expect(listingItemAdvanced(
    get_pool(),
    'id',
    parent_a.id,
    1,
    false,
    multi_original_groups,
  )).toStrictEqual([parent_b.id])

  op(updateItem, parent_a.id, { original: null })
  expect(listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([parent_b.id])

  op(deleteItemRecursive, parent_b.id)
  expect(listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([])
})

test('multi-original cache uses its candidate list as the query domain', () => {
  const [get_pool, op] = ItemOperation(createItemPool([]))
  const child = op(addItem, createForm({ title: 'child', original: 'a.jpg' }))
  const parent = op(addItem, createForm({
    title: 'parent',
    original: [child.id],
  }))

  expect(listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([parent.id])

  // after_id 存在于全量 item，但不属于 has_multi_original 候选列表，
  // 因此不做回退，直接沿用现有的 missing after_id 错误。
  expect(() => listingItemAdvanced(
    get_pool(),
    'id',
    child.id,
    1,
    false,
    multi_original_groups,
  )).toThrow(`missing after_id: ${child.id}`)
})

test('multi-original cache keeps old item pool snapshots immutable', () => {
  const [get_pool, op] = ItemOperation(createItemPool([]))
  const child = op(addItem, createForm({ title: 'child', original: 'a.jpg' }))
  const parent = op(addItem, createForm({
    title: 'parent',
    original: [child.id],
  }))
  const snapshot = get_pool()

  op(updateItem, parent.id, { original: null })

  expect(listingItemAdvanced(
    snapshot,
    'id',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([parent.id])
  expect(listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([])
})

test('multi-original cache preserves date ordering and inverted safety', () => {
  const [get_pool, op] = ItemOperation(createItemPool([]))
  const child_a = op(addItem, createForm({ title: 'child a', original: 'a.jpg' }))
  const parent = op(addItem, createForm({
    title: 'parent',
    original: [child_a.id],
    release_date: '2026-01-01T00:00:00.000Z',
  }))

  const result = listingItemAdvanced(
    get_pool(),
    'release_date',
    undefined,
    10,
    false,
    multi_original_groups,
  )
  expect(result).toStrictEqual([parent.id])

  // has_multi_original 在 OR 规则中不是必要条件，缓存不能把它当成候选限制
  const optional_groups: FilterGroup[] = [{
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_multi_original',
      input: null,
      logic: 'or',
      invert: false,
    }, {
      name: 'title',
      input: 'child a',
      logic: 'or',
      invert: false,
    }],
  }]
  const optional_result = listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    optional_groups,
  )
  expect(optional_result).toContain(child_a.id)

  // 前面的 OR 组可以直接命中，后面的 MULTI 组不一定会执行
  const prior_or_groups: FilterGroup[] = [{
    invert: false,
    logic: 'or',
    rules: [{
      name: 'title',
      input: 'child a',
      logic: 'and',
      invert: false,
    }],
  }, ...multi_original_groups]
  const prior_or_result = listingItemAdvanced(
    get_pool(),
    'id',
    undefined,
    0,
    false,
    prior_or_groups,
  )
  expect(prior_or_result).toContain(child_a.id)
})

test('multi-original cache invalidates sorting after release date changes', () => {
  const [get_pool, op] = ItemOperation(createItemPool([]))
  const child_a = op(addItem, createForm({ title: 'child a', original: 'a.jpg' }))
  const child_b = op(addItem, createForm({ title: 'child b', original: 'b.jpg' }))
  const parent_a = op(addItem, createForm({
    title: 'parent a',
    original: [child_a.id],
    release_date: '2026-01-01T00:00:00.000Z',
  }))
  const parent_b = op(addItem, createForm({
    title: 'parent b',
    original: [child_b.id],
    release_date: '2026-02-01T00:00:00.000Z',
  }))

  expect(listingItemAdvanced(
    get_pool(),
    'release_date',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([parent_a.id, parent_b.id])

  op(updateItem, parent_a.id, {
    release_date: '2026-03-01T00:00:00.000Z',
  })
  expect(listingItemAdvanced(
    get_pool(),
    'release_date',
    undefined,
    0,
    false,
    multi_original_groups,
  )).toStrictEqual([parent_b.id, parent_a.id])
})
