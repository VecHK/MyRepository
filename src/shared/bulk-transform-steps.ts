import {
  MAX_DATE_MS,
  type Attributes,
  type AttributeValueType,
} from './attributes'
import {
  isItemKind,
  item_tag_ids,
  type ContentItemView,
  type Item,
} from './item'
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

export type BulkStepSource = 'literal' | 'expression'

export type BulkSetKindStep = {
  id: number
  kind: 'set_kind'
  value: string
}

export type BulkSetAttributesStep = {
  id: number
  kind: 'set_attributes'
  source: BulkStepSource
  value: string
}

export type BulkSetReleaseDateStep =
  | { id: number; kind: 'set_release_date'; source: 'literal'; value: string | null }
  | { id: number; kind: 'set_release_date'; source: 'expression'; value: string }

export type BulkStep =
  | BulkTagStep
  | BulkSetKindStep
  | BulkSetAttributesStep
  | BulkSetReleaseDateStep
  | { id: number; kind: 'migrate_to_pack' }

export type BulkItemPatch = {
  tags?: TagID[]
  kind?: string
  attributes?: Attributes
  release_date?: string | null
}

export type BulkStepEvaluator = (source: string, item: Item) => unknown

export type PlannedBulkItem = {
  item: Item
  next_item: ContentItemView
  next_tags: TagID[]
  patch: BulkItemPatch
}

export type AppliedBulkSteps = {
  item: Item
  next_item: ContentItemView
  next_tags: TagID[]
  patch: BulkItemPatch
}

export function is_bulk_tag_step(step: BulkStep): step is BulkTagStep {
  return step.kind === 'remove' || step.kind === 'append' || step.kind === 'replace'
}

export function steps_are_tag_only(steps: readonly BulkStep[]): steps is readonly BulkTagStep[] {
  return steps.every(is_bulk_tag_step)
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function same_tags(a: readonly TagID[], b: readonly TagID[]): boolean {
  return a.length === b.length && a.every((tag_id, index) => tag_id === b[index])
}

export function apply_bulk_tag_steps(
  tags: readonly TagID[],
  steps: readonly BulkStep[],
): TagID[] {
  let next = [...tags]

  for (const step of steps) {
    if (step.kind === 'remove') {
      next = next.filter(tag_id => tag_id !== step.tag.id)
    } else if (step.kind === 'append') {
      if (!next.includes(step.tag.id)) {
        next.push(step.tag.id)
      }
    } else if (step.kind === 'replace' && step.from.id !== step.to.id) {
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

function is_plain_object(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const prototype = Object.getPrototypeOf(value) as object | null
  return prototype === Object.prototype || prototype === null
}

function normalize_attribute_value(
  value: unknown,
  path: string,
  seen: Set<object>,
): AttributeValueType {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`${path} 必须是有限数字`)
    }
    return value
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error(`${path} 不能包含循环引用`)
    }
    seen.add(value)
    try {
      const normalized: AttributeValueType[] = []
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value) || value[index] === undefined) {
          throw new Error(`${path}[${index}] 不能是 undefined 或空槽；请使用 null`)
        }
        normalized.push(
          normalize_attribute_value(value[index], `${path}[${index}]`, seen),
        )
      }
      return normalized
    } finally {
      seen.delete(value)
    }
  }
  if (typeof value === 'object') {
    if (!is_plain_object(value)) {
      throw new Error(`${path} 必须是普通对象或数组（不支持 Date、函数、类实例等）`)
    }
    if (seen.has(value)) {
      throw new Error(`${path} 不能包含循环引用`)
    }
    seen.add(value)
    try {
      const normalized: Record<string, AttributeValueType> = {}
      for (const key of Object.keys(value)) {
        const entry = value[key]
        if (entry === undefined) {
          throw new Error(`${path}.${key} 不能是 undefined；请删除该字段或使用 null`)
        }
        Object.defineProperty(normalized, key, {
          value: normalize_attribute_value(entry, `${path}.${key}`, seen),
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
      return normalized
    } finally {
      seen.delete(value)
    }
  }
  throw new Error(`${path} 包含不支持的值类型 ${typeof value}`)
}

/** Validate and clone a JS value as an attributes object. */
export function normalize_bulk_attributes(value: unknown): Attributes {
  if (!is_plain_object(value)) {
    throw new Error('attributes 必须是 JSON 对象（例如 {}）')
  }
  return normalize_attribute_value(value, 'attributes', new Set()) as Attributes
}

export function parse_bulk_attributes_literal(text: string): Attributes {
  if (typeof text !== 'string') {
    throw new Error('attributes 必须是 JSON 文本')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch (error) {
    throw new Error(`attributes 不是有效 JSON：${error_message(error)}`)
  }
  return normalize_bulk_attributes(parsed)
}

/** Normalize Date / ISO string / millisecond timestamp / null for release_date. */
export function normalize_bulk_release_date(value: unknown): Date | null {
  if (value === null) {
    return null
  }
  let milliseconds: number
  if (value instanceof Date) {
    milliseconds = value.getTime()
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error('release_date 的毫秒时间戳必须是有限整数')
    }
    milliseconds = value
  } else if (typeof value === 'string') {
    if (value.trim() === '') {
      throw new Error('release_date 不能是空字符串；清空请使用 null')
    }
    milliseconds = Date.parse(value)
  } else {
    throw new Error('release_date 必须是 Date、ISO 时间字符串或毫秒时间戳（或 null 清空）')
  }
  if (!Number.isFinite(milliseconds) || Math.abs(milliseconds) > MAX_DATE_MS) {
    throw new Error('release_date 时间无效或超出可表示范围')
  }
  return new Date(milliseconds)
}

export function validate_bulk_kind(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('kind 必须是字符串')
  }
  const kind = value.trim()
  if (!isItemKind(kind)) {
    throw new Error('kind 必须是小写 slug（1–64 个字符，仅 a-z、0-9、.、_、-）')
  }
  return kind
}

function stable_attribute_key(value: AttributeValueType): string {
  if (Array.isArray(value)) {
    return `[${value.map(stable_attribute_key).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => (
      `${JSON.stringify(key)}:${stable_attribute_key(value[key] as AttributeValueType)}`
    )).join(',')}}`
  }
  return JSON.stringify(value)
}

function step_failure(step: BulkStep, action: string, error: unknown): Error {
  return new Error(`步骤 ${step.id}（${action}）失败：${error_message(error)}`, { cause: error })
}

/**
 * Replay ordered steps against one Item without mutating it. The optional
 * evaluator is client-side; the server never executes these expressions.
 */
export function apply_bulk_steps(
  item: Item,
  steps: readonly BulkStep[],
  evaluate?: BulkStepEvaluator,
): AppliedBulkSteps {
  if (item.role === 'tag') {
    throw new Error('tag Item 不支持批量字段步骤')
  }
  if (steps_are_tag_only(steps)) {
    const current_tags = item_tag_ids(item)
    const next_tags = apply_bulk_tag_steps(current_tags, steps)
    const patch: BulkItemPatch = {}
    if (!same_tags(current_tags, next_tags)) {
      patch.tags = next_tags
    }
    return {
      item,
      next_item: { ...item, tags: next_tags },
      next_tags,
      patch,
    }
  }
  const initial_tags = item_tag_ids(item)
  const initial_kind = item.kind
  const initial_attributes = normalize_bulk_attributes(item.attributes)
  const initial_attributes_key = stable_attribute_key(initial_attributes)
  const initial_release_ms = item.release_date === null ? null : item.release_date.getTime()

  let working: ContentItemView = {
    ...item,
    attributes: initial_attributes,
    tags: [...initial_tags],
    release_date: initial_release_ms === null ? null : new Date(initial_release_ms),
    create_date: new Date(item.create_date.getTime()),
    update_date: new Date(item.update_date.getTime()),
    children: [...item.children],
    blob: item.blob === null ? null : { ...item.blob },
    cover: item.cover === null ? null : { ...item.cover },
  }

  for (const step of steps) {
    if (step.kind === 'remove' || step.kind === 'append' || step.kind === 'replace') {
      working = { ...working, tags: apply_bulk_tag_steps(working.tags, [step]) }
      continue
    }
    if (step.kind === 'set_kind') {
      if (working.role !== 'entity') {
        continue
      }
      let kind: string
      try {
        kind = validate_bulk_kind(step.value)
      } catch (error) {
        throw step_failure(step, '设置 kind', error)
      }
      working = { ...working, kind }
      continue
    }
    if (step.kind === 'set_attributes') {
      try {
        let attributes: Attributes
        if (step.source === 'expression') {
          if (evaluate === undefined) {
            throw new Error('缺少 JS 表达式求值器')
          }
          attributes = normalize_bulk_attributes(evaluate(step.value, working))
        } else {
          attributes = parse_bulk_attributes_literal(step.value)
        }
        working = { ...working, attributes }
      } catch (error) {
        throw step_failure(step, '设置 attributes', error)
      }
      continue
    }
    if (step.kind === 'set_release_date') {
      try {
        let release_date: Date | null
        if (step.source === 'expression') {
          if (evaluate === undefined) {
            throw new Error('缺少 JS 表达式求值器')
          }
          release_date = normalize_bulk_release_date(evaluate(step.value, working))
        } else {
          release_date = normalize_bulk_release_date(step.value)
        }
        working = { ...working, release_date }
      } catch (error) {
        throw step_failure(step, '设置 release_date', error)
      }
    }
  }

  const patch: BulkItemPatch = {}
  if (!same_tags(initial_tags, working.tags)) {
    patch.tags = working.tags
  }
  if (initial_kind !== working.kind && working.kind !== null) {
    patch.kind = working.kind
  }
  if (stable_attribute_key(working.attributes) !== initial_attributes_key) {
    patch.attributes = working.attributes
  }
  const release_ms = working.release_date === null ? null : working.release_date.getTime()
  if (release_ms !== initial_release_ms) {
    patch.release_date = release_ms === null ? null : new Date(release_ms).toISOString()
  }

  return {
    item,
    next_item: working,
    next_tags: working.tags,
    patch,
  }
}

export function plan_bulk_transform(
  items: readonly Item[],
  steps: readonly BulkStep[],
  evaluate?: BulkStepEvaluator,
): PlannedBulkItem[] {
  const plans: PlannedBulkItem[] = []

  for (const item of items) {
    try {
      const result = apply_bulk_steps(item, steps, evaluate)
      if (Object.keys(result.patch).length > 0) {
        plans.push({
          item,
          next_item: result.next_item,
          next_tags: result.next_tags,
          patch: result.patch,
        })
      }
    } catch (error) {
      throw new Error(`Item(id=${item.id}) 应用批量步骤失败：${error_message(error)}`, { cause: error })
    }
  }

  return plans
}

export function validate_bulk_steps(steps: readonly BulkStep[]): string | null {
  if (steps.length === 0) {
    return '请至少添加一个步骤'
  }
  const pack = steps.findIndex(step => step.kind === 'migrate_to_pack')
  if (pack !== -1 && pack !== steps.length - 1) {
    return '「将 Blob 迁入 Pack」只能添加一次，且必须放在最后一步'
  }
  for (const step of steps) {
    if (step.kind === 'replace' && step.from.id === step.to.id) {
      return '替换步骤的前后标签不能相同'
    }
    if (step.kind === 'set_kind') {
      try {
        validate_bulk_kind(step.value)
      } catch (error) {
        return `步骤 ${step.id}：${error_message(error)}`
      }
    }
    if (step.kind === 'set_attributes') {
      if (step.source === 'literal') {
        try {
          parse_bulk_attributes_literal(step.value)
        } catch (error) {
          return `步骤 ${step.id}：${error_message(error)}`
        }
      } else if (step.value.trim() === '') {
        return `步骤 ${step.id}：请填写 attributes 的 JS 表达式`
      }
    }
    if (step.kind === 'set_release_date') {
      if (step.source === 'literal') {
        try {
          normalize_bulk_release_date(step.value)
        } catch (error) {
          return `步骤 ${step.id}：${error_message(error)}`
        }
      } else if (step.value.trim() === '') {
        return `步骤 ${step.id}：请填写 release_date 的 JS 表达式`
      }
    }
  }
  return null
}

export function describe_bulk_step(step: BulkStep): string {
  if (step.kind === 'migrate_to_pack') return '将 Blob 迁入 Pack'
  if (step.kind === 'set_kind') {
    return `设置 kind 为「${step.value}」`
  }
  if (step.kind === 'set_attributes') {
    return step.source === 'literal'
      ? `设置 attributes 为 ${step.value}`
      : `设置 attributes = ${step.value}`
  }
  if (step.kind === 'set_release_date') {
    if (step.source === 'literal') {
      return step.value === null ? '清空 release_date' : `设置 release_date 为 ${step.value}`
    }
    return `设置 release_date = ${step.value}`
  }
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
