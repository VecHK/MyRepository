import { expect, test } from 'vitest'

import {
  add_items_with_dates_batching,
  type AddItemWithDatesBatchingResult,
} from '../../src/server/item-batching'
import type { V3Repository } from '../../src/server/repo/repository'
import type { ItemAddWithDatesInput } from '../../src/shared/item'

const dates = {
  create_date: '2024-01-02T03:04:05.000Z',
  update_date: '2024-02-03T04:05:06.000Z',
  release_date: null,
}

function input(title: string): ItemAddWithDatesInput {
  return { role: 'tag', title, ...dates }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

test('batch creation is bounded, preserves input order and reports per-item failures', async () => {
  let active = 0
  let max_active = 0
  const completion_order: string[] = []
  const repo = {
    async add_item_with_dates(item: ItemAddWithDatesInput) {
      active += 1
      max_active = Math.max(max_active, active)
      try {
        if (item.title === 'conflict') {
          throw Object.assign(new Error('already exists'), { status: 409 })
        }
        if (item.title === 'invalid') throw new Error('domain failure')
        const wait = item.title === 'slow' ? 40 : item.title === 'fast' ? 5 : 15
        await delay(wait)
        completion_order.push(item.title)
        const id = item.title === 'slow' ? 1 : item.title === 'fast' ? 2 : 5
        return { id } as any
      } finally {
        active -= 1
      }
    },
  } as unknown as Pick<V3Repository, 'add_item_with_dates'>

  const inputs = ['slow', 'fast', 'conflict', 'invalid', 'last'].map(input)
  const results = await add_items_with_dates_batching(repo, inputs, { concurrency: 2 })

  expect(max_active).toBe(2)
  expect(completion_order[0]).toBe('fast')
  expect(results).toHaveLength(5)
  const first = results[0] as Extract<AddItemWithDatesBatchingResult, { ok: true }>
  expect(first).toEqual({ ok: true, id: 1 })
  expect(results[1]).toEqual({ ok: true, id: 2 })
  expect(results[2]).toEqual({ ok: false, status: 409, message: 'already exists' })
  expect(results[3]).toEqual({ ok: false, status: 400, message: 'domain failure' })
  expect(results[4]).toEqual({ ok: true, id: 5 })
})

test('empty input has no side effects and invalid concurrency is rejected', async () => {
  const repo = {
    async add_item_with_dates() {
      throw new Error('must not be called')
    },
  } as unknown as Pick<V3Repository, 'add_item_with_dates'>

  await expect(add_items_with_dates_batching(repo, [], { concurrency: 2 })).resolves.toEqual([])
  await expect(add_items_with_dates_batching(repo, [input('item')], { concurrency: 0 }))
    .rejects.toThrow('批量创建并发数必须是正整数')
})
