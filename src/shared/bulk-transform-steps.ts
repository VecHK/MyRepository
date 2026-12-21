import { item_tag_ids, type Item, type ItemID } from './item'
import type { TagID, TagSnapshot } from './tag'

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
  | { id: number; kind: 'remove'; tag: TagSnapshot }
  | { id: number; kind: 'append'; tag: TagSnapshot }
  | {
    id: number
    kind: 'replace'
    from: TagSnapshot
    to: TagSnapshot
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
    const current_tags = item_tag_ids(item)
    const next_tags = apply_bulk_tag_steps(current_tags, steps)
    if (!same_tags(current_tags, next_tags)) {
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
    return `移除「${step.tag.title}」`
  }
  if (step.kind === 'append') {
    return `追加「${step.tag.title}」`
  }
  const behavior = format_bulk_replace_missing_source_behavior(
    step.when_source_missing,
    step.to.title,
  )
  return `「${step.from.title}」替换为「${step.to.title}」` +
    `（当无法找到「${step.from.title}」时，要${behavior}）`
}

export function bulk_transform_would_change<T extends number>(
  tags: readonly T[],
  steps: readonly BulkTagStep[],
): boolean {
  const tag_ids = tags as unknown as readonly TagID[]
  return !same_tags(tag_ids, apply_bulk_tag_steps(tag_ids, steps))
}
