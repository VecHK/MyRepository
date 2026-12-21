import type { Item, ItemID } from '../../../shared/item'
import type { TagID } from '../../../shared/tag'
import { Executor } from 'vait'
import {
  apply_bulk_tag_steps,
  plan_bulk_transform,
  validate_bulk_steps,
  type BulkTagStep,
} from '../../../shared/bulk-transform-steps'

export {
  apply_bulk_tag_steps,
  describe_bulk_step,
  format_bulk_replace_missing_source_behavior,
  plan_bulk_transform,
  validate_bulk_steps,
  type BulkReplaceMissingSourceBehavior,
  type BulkTagStep,
} from '../../../shared/bulk-transform-steps'

export type BulkTransformProgress = {
  phase: 'updating' | 'waiting'
  total: number
  planned: number
  skipped: number
  processed: number
  updated: number
  failed: number
  failed_item_ids: ItemID[]
  relocks: number
}

export type BulkTransformResult = {
  total: number
  planned: number
  skipped: number
  processed: number
  updated: number
  failed: number
  failed_item_ids: ItemID[]
  relocks: number
  stopped: boolean
}

export type BulkTransformRequest = (
  action: 'lock' | 'unlock' | 'updateInLock',
  payload?: { id: ItemID; data: { tags: TagID[] } },
) => Promise<unknown>

export const BULK_TRANSFORM_UNLOCK_EVERY = 20000
export const BULK_TRANSFORM_RELOCK_DELAY_MS = 5000
export const BULK_TRANSFORM_CONCURRENCY_TICKS = [1, 2, 4, 8, 16, 32, 64, 128] as const
const BULK_TRANSFORM_WAIT_SLICE_MS = 200
const BULK_TRANSFORM_DEFAULT_CHUNK_SIZE = 1000

type BulkTransformUpdatePlan = {
  item: Item
  next_tags: TagID[]
}

async function run_bulk_update_window({
  plans,
  execute,
  request,
  should_stop,
  on_settled,
}: {
  plans: readonly BulkTransformUpdatePlan[]
  execute: Executor
  request: BulkTransformRequest
  should_stop: () => boolean
  on_settled: (item_id: ItemID, updated: boolean) => void
}): Promise<void> {
  await Promise.all(plans.map(({ item, next_tags }) => execute(async () => {
    if (should_stop()) {
      return
    }
    let was_updated = false
    try {
      await request('updateInLock', {
        id: item.id,
        data: { tags: next_tags },
      })
      was_updated = true
    } catch (error) {
      console.error(`批量转换 item ${item.id} 更新失败`, error)
    }
    on_settled(item.id, was_updated)
  })))
}

export function get_bulk_transform_status_label(
  running: boolean,
  phase: BulkTransformProgress['phase'] | null | undefined,
): '等待' | 'PROCESSING' | 'RELOCKING' {
  if (!running) {
    return '等待'
  }
  return phase === 'waiting' ? 'RELOCKING' : 'PROCESSING'
}

export async function run_bulk_transform({
  items,
  steps,
  request,
  wait,
  should_stop,
  on_progress,
  unlock_every = BULK_TRANSFORM_UNLOCK_EVERY,
  relock_delay_ms = BULK_TRANSFORM_RELOCK_DELAY_MS,
  concurrency = 1,
}: {
  items: readonly Item[]
  steps: readonly BulkTagStep[]
  request: BulkTransformRequest
  wait: (ms: number) => Promise<void>
  should_stop: () => boolean
  on_progress?: (progress: BulkTransformProgress) => void
  unlock_every?: number
  relock_delay_ms?: number
  concurrency?: number
}): Promise<BulkTransformResult> {
  const plans = plan_bulk_transform(items, steps)
  const parallelism = Number.isFinite(concurrency)
    ? Math.max(1, Math.floor(concurrency))
    : 1
  let updated = 0
  let failed = 0
  let processed = 0
  let relocks = 0
  let updates_in_lock = 0
  const failed_item_ids: ItemID[] = []

  const progress = (
    phase: BulkTransformProgress['phase'],
  ): BulkTransformProgress => ({
    phase,
    total: items.length,
    planned: plans.length,
    skipped: items.length - plans.length,
    processed,
    updated,
    failed,
    failed_item_ids: [...failed_item_ids],
    relocks,
  })
  const report = (phase: BulkTransformProgress['phase']) => {
    on_progress?.(progress(phase))
  }

  if (plans.length === 0) {
    return {
      total: items.length,
      planned: 0,
      skipped: items.length,
      processed: 0,
      updated: 0,
      failed: 0,
      failed_item_ids,
      relocks: 0,
      stopped: false,
    }
  }

  let locked = false
  let unlock_error: unknown = null
  const execute = Executor({ capacity: parallelism })

  await request('lock')
  locked = true

  try {
    report('updating')
    let index = 0
    while (index < plans.length) {
      if (should_stop()) {
        break
      }

      const remaining_updates_in_lock = Math.max(1, unlock_every - updates_in_lock)
      const update_window = plans.slice(
        index,
        index + remaining_updates_in_lock,
      )
      index += update_window.length
      updates_in_lock += update_window.length

      await run_bulk_update_window({
        plans: update_window,
        execute,
        request,
        should_stop,
        on_settled: (item_id, was_updated) => {
          if (was_updated) {
            updated += 1
          } else {
            failed += 1
            failed_item_ids.push(item_id)
          }
          processed += 1
          report('updating')
        },
      })

      if (updates_in_lock < unlock_every) {
        continue
      }

      await request('unlock')
      locked = false
      updates_in_lock = 0
      report('updating')

      if (should_stop() || index >= plans.length) {
        continue
      }

      report('waiting')
      let remaining_ms = relock_delay_ms
      while (remaining_ms > 0 && !should_stop()) {
        const chunk = Math.min(remaining_ms, BULK_TRANSFORM_WAIT_SLICE_MS)
        await wait(chunk)
        remaining_ms -= chunk
      }
      if (should_stop()) {
        break
      }

      await request('lock')
      locked = true
      relocks += 1
      report('updating')
    }
  } finally {
    if (locked) {
      try {
        await request('unlock')
        locked = false
      } catch (error) {
        unlock_error = error
        console.error('批量转换解锁失败；存储库可能仍处于锁定状态', error)
      }
    }
  }

  if (unlock_error !== null) {
    throw new Error(
      `解锁失败，存储库可能仍处于锁定状态：${
        unlock_error instanceof Error ? unlock_error.message : String(unlock_error)
      }`,
      { cause: unlock_error },
    )
  }

  return {
    total: items.length,
    planned: plans.length,
    skipped: items.length - plans.length,
    processed,
    updated,
    failed,
    failed_item_ids,
    relocks,
    stopped: should_stop(),
  }
}

export async function run_bulk_transform_ids({
  ids,
  total,
  steps,
  load_items,
  request,
  wait,
  should_stop,
  on_progress,
  unlock_every = BULK_TRANSFORM_UNLOCK_EVERY,
  relock_delay_ms = BULK_TRANSFORM_RELOCK_DELAY_MS,
  concurrency = 1,
  chunk_size = BULK_TRANSFORM_DEFAULT_CHUNK_SIZE,
}: {
  ids: readonly ItemID[]
  total: number
  steps: readonly BulkTagStep[]
  load_items: (ids: readonly ItemID[]) => Promise<readonly Item[]>
  request: BulkTransformRequest
  wait: (ms: number) => Promise<void>
  should_stop: () => boolean
  on_progress?: (progress: BulkTransformProgress) => void
  unlock_every?: number
  relock_delay_ms?: number
  concurrency?: number
  chunk_size?: number
}): Promise<BulkTransformResult> {
  const planned = ids.length
  const parallelism = Number.isFinite(concurrency)
    ? Math.max(1, Math.floor(concurrency))
    : 1
  const load_chunk_size = Number.isFinite(chunk_size)
    ? Math.max(1, Math.floor(chunk_size))
    : BULK_TRANSFORM_DEFAULT_CHUNK_SIZE
  let updated = 0
  let failed = 0
  let processed = 0
  let relocks = 0
  let updates_in_lock = 0
  const failed_item_ids: ItemID[] = []

  const progress = (
    phase: BulkTransformProgress['phase'],
  ): BulkTransformProgress => ({
    phase,
    total,
    planned,
    skipped: Math.max(0, total - planned),
    processed,
    updated,
    failed,
    failed_item_ids: [...failed_item_ids],
    relocks,
  })
  const report = (phase: BulkTransformProgress['phase']) => {
    on_progress?.(progress(phase))
  }

  if (planned === 0) {
    return {
      total,
      planned: 0,
      skipped: Math.max(0, total),
      processed: 0,
      updated: 0,
      failed: 0,
      failed_item_ids,
      relocks: 0,
      stopped: false,
    }
  }

  let locked = false
  let unlock_error: unknown = null
  const execute = Executor({ capacity: parallelism })

  await request('lock')
  locked = true

  try {
    report('updating')
    let index = 0
    while (index < ids.length) {
      if (should_stop()) {
        break
      }

      const chunk_ids = ids.slice(index, index + load_chunk_size)
      index += chunk_ids.length
      const items = await load_items(chunk_ids)
      const plans = plan_bulk_transform(items, steps)
      let plan_index = 0

      while (plan_index < plans.length) {
        if (should_stop()) {
          break
        }

        const remaining_updates_in_lock = Math.max(1, unlock_every - updates_in_lock)
        const update_window = plans.slice(
          plan_index,
          plan_index + remaining_updates_in_lock,
        )
        plan_index += update_window.length
        updates_in_lock += update_window.length

        await run_bulk_update_window({
          plans: update_window,
          execute,
          request,
          should_stop,
          on_settled: (item_id, was_updated) => {
            if (was_updated) {
              updated += 1
            } else {
              failed += 1
              failed_item_ids.push(item_id)
            }
            processed += 1
            report('updating')
          },
        })

        if (updates_in_lock < unlock_every) {
          continue
        }

        await request('unlock')
        locked = false
        updates_in_lock = 0
        report('updating')

        if (
          should_stop()
          || (index >= ids.length && plan_index >= plans.length)
        ) {
          continue
        }

        report('waiting')
        let remaining_ms = relock_delay_ms
        while (remaining_ms > 0 && !should_stop()) {
          const wait_chunk = Math.min(remaining_ms, BULK_TRANSFORM_WAIT_SLICE_MS)
          await wait(wait_chunk)
          remaining_ms -= wait_chunk
        }
        if (should_stop()) {
          break
        }

        await request('lock')
        locked = true
        relocks += 1
        report('updating')
      }
    }
  } finally {
    if (locked) {
      try {
        await request('unlock')
        locked = false
      } catch (error) {
        unlock_error = error
        console.error('批量转换解锁失败；存储库可能仍处于锁定状态', error)
      }
    }
  }

  if (unlock_error !== null) {
    throw new Error(
      `解锁失败，存储库可能仍处于锁定状态：${
        unlock_error instanceof Error ? unlock_error.message : String(unlock_error)
      }`,
      { cause: unlock_error },
    )
  }

  return {
    total,
    planned,
    skipped: Math.max(0, total - planned),
    processed,
    updated,
    failed,
    failed_item_ids,
    relocks,
    stopped: should_stop(),
  }
}
