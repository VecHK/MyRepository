import { availableParallelism } from 'node:os'

import type { ItemAddWithDatesInput, ItemID } from '../shared/item'
import type { V3Repository } from './repo/repository'

/** Upper bound for one addItemWithDatesBatching request. */
export const ADD_ITEM_WITH_DATES_BATCH_MAX_SIZE = 64

export type AddItemWithDatesBatchingResult =
  | { ok: true; id: ItemID }
  | { ok: false; status: number; message: string }

export type AddItemWithDatesBatchingOptions = {
  /** Maximum number of items being created at the same time. */
  concurrency?: number
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function item_error(error: unknown): Extract<AddItemWithDatesBatchingResult, { ok: false }> {
  const raw_status = (error as { status?: unknown } | null | undefined)?.status
  const status = raw_status === 409 || raw_status === 429 || raw_status === 503
    ? raw_status
    : 400
  return { ok: false, status, message: error_message(error) }
}

/**
 * Create independent dated Items with bounded concurrency. Input order is
 * preserved in the result array. Each item stays in its own repository
 * transaction; a domain failure is reported without undoing earlier items.
 */
export async function add_items_with_dates_batching(
  repo: Pick<V3Repository, 'add_item_with_dates'>,
  inputs: readonly ItemAddWithDatesInput[],
  options: AddItemWithDatesBatchingOptions = {},
): Promise<AddItemWithDatesBatchingResult[]> {
  if (inputs.length === 0) return []
  const concurrency = options.concurrency
    ?? Math.min(inputs.length, availableParallelism())
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('批量创建并发数必须是正整数')
  }

  const results = new Array<AddItemWithDatesBatchingResult>(inputs.length)
  let next_index = 0
  async function worker(): Promise<void> {
    for (;;) {
      const index = next_index
      next_index += 1
      if (index >= inputs.length) return
      try {
        const created = await repo.add_item_with_dates(inputs[index]!)
        results[index] = { ok: true, id: created.id }
      } catch (error) {
        results[index] = item_error(error)
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, inputs.length) }, () => worker()),
  )
  return results
}
