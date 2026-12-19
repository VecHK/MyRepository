import type { Item, ItemID } from 'server/core/Item'
import type { Tag, TagID } from 'server/core/Tag'

export type BulkReplaceMissingSourceBehavior = 'append_target' | 'do_nothing'

export function format_bulk_replace_missing_source_behavior(
  behavior: BulkReplaceMissingSourceBehavior,
  target_tag_name: string | null,
): string {
  if (behavior === 'do_nothing') {
    return '什么都不做'
  }
  return `追加「${target_tag_name ?? '目标标签'}」`
}

export type BulkTagStep =
  | { id: number; kind: 'remove'; tag: Tag }
  | { id: number; kind: 'append'; tag: Tag }
  | {
    id: number
    kind: 'replace'
    from: Tag
    to: Tag
    when_source_missing: BulkReplaceMissingSourceBehavior
  }

type PlannedBulkItem = {
  item: Item
  next_tags: TagID[]
}

function same_tags(a: readonly TagID[], b: readonly TagID[]): boolean {
  return a.length === b.length && a.every((tag_id, index) => tag_id === b[index])
}

export function apply_bulk_tag_steps(
  tags: readonly TagID[],
  steps: readonly BulkTagStep[],
): TagID[] {
  let next = [...tags]

  for (const step of steps) {
    if (step.kind === 'remove') {
      next = next.filter(tag_id => tag_id !== step.tag.id)
    } else if (step.kind === 'append') {
      if (!next.includes(step.tag.id)) {
        next.push(step.tag.id)
      }
    } else if (step.from.id !== step.to.id) {
      const index = next.indexOf(step.from.id)
      if (index === -1) {
        if (
          step.when_source_missing === 'append_target'
          && !next.includes(step.to.id)
        ) {
          next.push(step.to.id)
        }
        continue
      }
      if (next.includes(step.to.id)) {
        next = next.filter(tag_id => tag_id !== step.from.id)
      } else {
        next[index] = step.to.id
      }
    }
  }

  return next
}

export function plan_bulk_transform(
  items: readonly Item[],
  steps: readonly BulkTagStep[],
): PlannedBulkItem[] {
  const plans: PlannedBulkItem[] = []

  for (const item of items) {
    const next_tags = apply_bulk_tag_steps(item.tags, steps)
    if (!same_tags(item.tags, next_tags)) {
      plans.push({ item, next_tags })
    }
  }

  return plans
}

export function validate_bulk_steps(steps: readonly BulkTagStep[]): string | null {
  if (steps.length === 0) {
    return '请至少添加一个步骤'
  }
  if (steps.some(step => step.kind === 'replace' && step.from.id === step.to.id)) {
    return '替换步骤的前后标签不能相同'
  }
  return null
}

export function describe_bulk_step(step: BulkTagStep): string {
  if (step.kind === 'remove') {
    return `移除「${step.tag.name}」`
  }
  if (step.kind === 'append') {
    return `追加「${step.tag.name}」`
  }
  const behavior = format_bulk_replace_missing_source_behavior(
    step.when_source_missing,
    step.to.name,
  )
  return `「${step.from.name}」替换为「${step.to.name}」` +
    `（当无法找到「${step.from.name}」时，要${behavior}）`
}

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
export const BULK_TRANSFORM_CONCURRENCY_TICKS = [1, 2, 3, 4, 5, 6, 7, 8] as const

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
      const batch = plans.slice(
        index,
        index + Math.min(parallelism, remaining_updates_in_lock),
      )
      index += batch.length
      updates_in_lock += batch.length

      const outcomes = await Promise.all(batch.map(async ({ item, next_tags }) => {
        try {
          await request('updateInLock', {
            id: item.id,
            data: { tags: next_tags },
          })
          return { item_id: item.id, updated: true }
        } catch (error) {
          console.error(`批量转换 item ${item.id} 更新失败`, error)
          return { item_id: item.id, updated: false }
        }
      }))
      for (const outcome of outcomes) {
        if (outcome.updated) {
          updated += 1
        } else {
          failed += 1
          failed_item_ids.push(outcome.item_id)
        }
        processed += 1
        report('updating')
      }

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
        const chunk = Math.min(remaining_ms, 200)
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
