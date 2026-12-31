import { Executor } from 'vait'

import type { Attributes } from '../../../server/core/Attributes'
import type { FileID } from '../../../server/core/File'
import type { Item, ItemID } from '../../../server/core/Item'
import type { Tag, TagID } from '../../../server/core/Tag'
import type {
  V3BlobMeta,
  V3AddItemBatchingResult,
  V3AddItemInput,
  V3FileID2BlobInput,
  V3FileID2BlobResult,
  V3MigrationTarget,
} from './v3-client'

export const MIGRATED_TAG_NAME = 'v3_migrated'
export const MIGRATING_TAG_NAME = 'sys/migrating'
const AUTHOR_ITEM_TAG_NAME = 'type/author'
const TYPE_TAG_PREFIX = 'type/'
const GALLERY_TAG_NAME = 'media/gallery'
const HITOMI_SOURCE_TAG_NAME = 'source/hitomi'
const VIEWED_TAG_NAME = 'status/viewed'
const VIEWED_AT_ATTRIBUTE = 'viewed_at'
const MAX_MIGRATION_DATE_MS = 8_640_000_000_000_000
const RUNTIME_CONFIG_ATTRIBUTES = ['queries', 'listing', 'steps', 'import_whiteboard'] as const
const V3_KIND_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/
const SYSTEM_TAG_PREFIX = 'sys/'
const GALLERY_CHILD_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})

export const V3_MIGRATION_FILE_CONCURRENCY_TICKS = [1, 2, 3, 4, 6, 8, 12, 16] as const
export const DEFAULT_V3_MIGRATION_FILE_CONCURRENCY = 3
export const V3_MIGRATION_ITEM_BATCH_SIZES = [8, 16, 24, 32, 64] as const
export type V3MigrationItemBatchSize = typeof V3_MIGRATION_ITEM_BATCH_SIZES[number]
export const DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE: V3MigrationItemBatchSize = 8
const V2_MIGRATION_TAG_LOAD_CONCURRENCY = 16

export type MigrationExecutionOptions = {
  /** Legacy mode: maximum number of file-leaf uploads in flight. Defaults to 1. */
  file_concurrency?: number
  /** Number of file leaves / Items sent in one migration batch. */
  item_batch_size?: number
  /** Additional tag names applied to every migrated source and target Item. */
  extra_tag_names?: readonly string[]
}

export type V2FileID2PathResult =
  | { result: 'done'; file_id: FileID; path: string }
  | { result: 'failure'; cause: string }

export type V2MigrationSource = {
  load_items(ids: ItemID[]): Promise<Item[]>
  load_file(file_id: FileID): Promise<Blob>
  load_tag(tag_id: TagID): Promise<Tag>
  fileid2path?(file_ids: FileID[]): Promise<V2FileID2PathResult[]>
}

/** Write-side v2 API used to mark the source Items after a successful copy. */
export type V2MigrationMarker = {
  get_or_create_tag(name: string): Promise<Tag>
  lock(): Promise<void>
  get_items(ids: ItemID[]): Promise<Item[]>
  update_in_lock(id: ItemID, tags: TagID[]): Promise<void>
  unlock(): Promise<void>
}

export type MigrationNode = {
  item: Item
  /** Fixed kind for a non-file item; null for file leaves and child-derived entity kinds. */
  entity_kind: string | null
  /** True when an entity without type tags gets gallery/default from its created children. */
  kind_from_children: boolean
}

export type MigrationPlan = {
  root_ids: ItemID[]
  nodes: MigrationNode[]
  tag_ids: number[]
}

export type MigrationProgress =
  | { phase: 'verify' }
  | { phase: 'tags'; stage: 'source' | 'target'; done: number; total: number }
  | { phase: 'items'; done: number; total: number; title: string }
  | { phase: 'source_marking'; done: number; total: number }
  | { phase: 'cleanup'; done: number; total: number }

export type MigrationReport = {
  root_count: number
  item_count: number
  uploaded_count: number
  tag_count: number
  tagged_count: number
  migrated_tag_id: number
  extra_tag_names: string[]
  created_items: { source_id: number; target_id: number; title: string }[]
  migrating_cleanup_warning?: string
}

export type CompleteMigrationReport = MigrationReport & {
  source_tagged_count: number
}

function error_text(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Normalize optional extra migration tag names while they are still only
 * labels. Existing tags are resolved later, only when migration starts.
 */
export function normalize_extra_migration_tags(
  names: readonly string[],
): string[] {
  const normalized: string[] = []
  const seen = new Set<string>()
  for (const raw_name of names) {
    if (typeof raw_name !== 'string') {
      throw new Error('本次额外迁移标签名必须是字符串')
    }
    const name = raw_name.trim()
    if (name.length === 0) {
      throw new Error('本次额外迁移标签名不能为空')
    }
    const name_key = name.toLowerCase()
    if (name_key === MIGRATED_TAG_NAME.toLowerCase()) {
      throw new Error(
        `${MIGRATED_TAG_NAME} 已由系统自动添加，无需作为本次额外迁移标签填写`,
      )
    }
    if (name_key.startsWith(SYSTEM_TAG_PREFIX)) {
      throw new Error(
        `标签「${name}」使用了系统保留前缀 ${SYSTEM_TAG_PREFIX}，不能作为本次额外迁移标签`,
      )
    }
    if (seen.has(name_key)) continue
    seen.add(name_key)
    normalized.push(name)
  }
  return normalized
}

/**
 * Copy attributes for v3 without the legacy book-texture payload. A derived
 * viewed timestamp replaces any source value only on the target copy.
 */
export function attributes_for_v3(attributes: Attributes, viewed_at?: number): Attributes {
  const next: Attributes = { ...attributes }
  delete next.book_texture
  if (viewed_at !== undefined) next[VIEWED_AT_ATTRIBUTE] = viewed_at
  return next
}

function migration_date_timestamp(value: unknown): number | null {
  if (!(value instanceof Date)) return null
  const timestamp = value.getTime()
  return Number.isSafeInteger(timestamp) && Math.abs(timestamp) <= MAX_MIGRATION_DATE_MS
    ? timestamp
    : null
}

function assert_valid_migration_dates(items: readonly Item[]): void {
  const invalid = items.flatMap(item => {
    const fields: string[] = []
    if (migration_date_timestamp(item.create_date) === null) fields.push('create_date')
    if (migration_date_timestamp(item.update_date) === null) fields.push('update_date')
    if (item.release_date !== null && migration_date_timestamp(item.release_date) === null) {
      fields.push('release_date')
    }
    return fields.length === 0 ? [] : [{ item, fields }]
  }).sort((left, right) => Number(left.item.id) - Number(right.item.id))

  if (invalid.length === 0) return
  throw new Error(
    '迁移已停止：以下源 Item 的日期无效，未向目标仓库写入任何数据：' +
    invalid.map(({ item, fields }) => (
      `Item(id=${item.id}, title=${JSON.stringify(item.title)}) 的 ${fields.join('、')}`
    )).join('；') +
    '。请修正源日期后再迁移',
  )
}

function viewed_at_for_migration(
  item: Item,
  tag_name_by_id: ReadonlyMap<number, string>,
): number | undefined {
  if (!Array.isArray(item.original) || item.original.length === 0) return undefined
  let has_gallery_tag = false
  let has_viewed_tag = false
  for (const tag_id of item.tags ?? []) {
    const name = tag_name_by_id.get(Number(tag_id))?.toLowerCase()
    if (name === GALLERY_TAG_NAME) has_gallery_tag = true
    if (name === VIEWED_TAG_NAME) has_viewed_tag = true
  }
  if (!has_gallery_tag || !has_viewed_tag) return undefined

  const viewed_at = migration_date_timestamp(item.update_date)
  if (viewed_at === null) {
    throw new Error(`Item(id=${item.id}) 的 update_date 无效，无法生成 ${VIEWED_AT_ATTRIBUTE}`)
  }
  return viewed_at
}

function should_sort_gallery_children(
  item: Item,
  tag_name_by_id: ReadonlyMap<number, string>,
): boolean {
  if (!Array.isArray(item.original) || item.original.length === 0) return false
  let has_gallery_tag = false
  let has_hitomi_source_tag = false
  for (const tag_id of item.tags ?? []) {
    const name = tag_name_by_id.get(Number(tag_id))?.toLowerCase()
    if (name === GALLERY_TAG_NAME) has_gallery_tag = true
    if (name === HITOMI_SOURCE_TAG_NAME) has_hitomi_source_tag = true
  }
  return has_gallery_tag && !has_hitomi_source_tag
}

function order_migration_children(
  item: Item,
  title_by_source_id: ReadonlyMap<number, string>,
  tag_name_by_id: ReadonlyMap<number, string>,
): number[] {
  const children = item.original
  if (!Array.isArray(children)) throw new Error(`Item(id=${item.id}) 的 original 不是子项数组`)
  if (!should_sort_gallery_children(item, tag_name_by_id)) return children
  // sortFiles used by collect.ts sorted by basename with this collator and
  // filtered hidden files. Migration only reuses the comparator: existing
  // children must all stay attached, including names that start with a dot.
  return [...children].sort((left_id, right_id) => {
    const left_title = title_by_source_id.get(Number(left_id))
    const right_title = title_by_source_id.get(Number(right_id))
    if (left_title === undefined) throw new Error(`无法读取子项 Item(id=${left_id}) 的标题`)
    if (right_title === undefined) throw new Error(`无法读取子项 Item(id=${right_id}) 的标题`)
    return GALLERY_CHILD_COLLATOR.compare(left_title, right_title)
  })
}

function explicit_item_dates(item: Item) {
  return {
    create_date: item.create_date.toISOString(),
    update_date: item.update_date.toISOString(),
    release_date: item.release_date === null ? null : item.release_date.toISOString(),
  }
}

/**
 * Load the selected roots and every descendant, validate the v2 `original`
 * tree and all target-bound dates, and return a children-before-parent
 * creation order.
 */
export async function build_migration_plan(
  requested_root_ids: readonly ItemID[],
  source: V2MigrationSource,
): Promise<MigrationPlan> {
  const root_ids = [...new Set(requested_root_ids.map(id => Number(id)))]
    .filter(id => Number.isSafeInteger(id) && id > 0) as ItemID[]
  if (root_ids.length === 0) throw new Error('没有选中的 Item 可迁移')

  const loaded = new Map<number, Item>()
  let frontier: ItemID[] = root_ids
  while (frontier.length > 0) {
    const rows = await source.load_items(frontier)
    const by_id = new Map(rows.map(row => [Number(row.id), row]))
    const missing = frontier.filter(id => !by_id.has(Number(id)))
    if (missing.length > 0) throw new Error(`读取 v2 Item 失败，缺少: ${missing.join(', ')}`)
    for (const id of frontier) loaded.set(Number(id), by_id.get(Number(id))!)

    const next = new Set<number>()
    for (const id of frontier) {
      const original = loaded.get(Number(id))!.original
      if (original === null || typeof original === 'string') continue
      if (!Array.isArray(original)) {
        throw new Error(`Item(id=${String(id)}) 的 original 类型无法识别`)
      }
      for (const raw_child_id of original) {
        if (typeof raw_child_id !== 'number' || !Number.isSafeInteger(raw_child_id) || raw_child_id <= 0) {
          throw new Error(`Item(id=${String(id)}) 的 original 包含无效 ItemID: ${String(raw_child_id)}`)
        }
        if (!loaded.has(raw_child_id)) next.add(raw_child_id)
      }
    }
    frontier = [...next] as ItemID[]
  }

  const parent_by_child = new Map<number, number>()
  for (const item of loaded.values()) {
    if (!Array.isArray(item.original)) continue
    const seen = new Set<number>()
    for (const child_id of item.original) {
      if (seen.has(child_id)) {
        throw new Error(`Item(id=${item.id}) 的 original 重复包含 Item(id=${child_id})`)
      }
      seen.add(child_id)
      const previous_parent = parent_by_child.get(child_id)
      if (previous_parent !== undefined && previous_parent !== item.id) {
        throw new Error(`Item(id=${child_id}) 同时被 Item(${previous_parent}) 和 Item(${item.id}) 引用，无法保持树关系`)
      }
      parent_by_child.set(child_id, item.id)
    }
  }

  const top_roots = root_ids.filter(id => !parent_by_child.has(Number(id)))
  const visit_state = new Map<number, 1 | 2>()
  const order: Item[] = []
  function visit(id: number): void {
    const state = visit_state.get(id)
    if (state === 1) throw new Error(`v2 Item 树存在环（Item id=${id}）`)
    if (state === 2) return
    visit_state.set(id, 1)
    const item = loaded.get(id)!
    if (Array.isArray(item.original)) {
      for (const child_id of item.original) visit(child_id)
    }
    visit_state.set(id, 2)
    order.push(item)
  }
  for (const id of top_roots) visit(Number(id))
  if (order.length !== loaded.size) {
    throw new Error('v2 Item 树存在循环或孤立子项，无法确定迁移顺序')
  }

  assert_valid_migration_dates(order)

  for (const item of order) {
    const attributes = item.attributes ?? {}
    const runtime_config_attributes = RUNTIME_CONFIG_ATTRIBUTES.filter(name => (
      Object.prototype.hasOwnProperty.call(attributes, name)
    ))
    if (runtime_config_attributes.length > 0) {
      throw new Error(
        `Item(id=${item.id}, title=${JSON.stringify(item.title)}) 含有程序运行配置属性 ` +
        `${runtime_config_attributes.map(name => `attributes.${name}`).join('、')}；` +
        '此类 Item 不迁移到 v3，请先移除该属性或不要迁移此项',
      )
    }
  }

  // Entity kinds come from tags. Resolve names for every entity candidate
  // (type/author wins, then the first type/* suffix).
  const entity_tag_ids = [...new Set(order
    .filter(item => item.original === null || Array.isArray(item.original))
    .flatMap(item => (item.tags ?? []).map(Number)))]
  const entity_tag_names = new Map<number, string>()
  const load_tag = Executor({ capacity: V2_MIGRATION_TAG_LOAD_CONCURRENCY })
  await Promise.all(entity_tag_ids.map(async tag_id => {
    const tag = await load_tag(() => source.load_tag(tag_id as TagID))
    if (tag === null || tag === undefined || typeof tag.name !== 'string' || tag.name.length === 0) {
      throw new Error(`无法读取 v2 Tag(id=${tag_id}) 的名称`)
    }
    entity_tag_names.set(tag_id, tag.name)
  }))

  const nodes: MigrationNode[] = order.map(item => {
    if (typeof item.original === 'string') {
      return { item, entity_kind: null, kind_from_children: false }
    }
    if (item.original === null || Array.isArray(item.original)) {
      const names = (item.tags ?? []).map(tag_id => entity_tag_names.get(Number(tag_id))!)
      if (names.includes(AUTHOR_ITEM_TAG_NAME)) {
        return { item, entity_kind: 'author', kind_from_children: false }
      }
      const type_tag = names.find(name => name.startsWith(TYPE_TAG_PREFIX))
      if (type_tag !== undefined) {
        const kind = type_tag.slice(TYPE_TAG_PREFIX.length)
        if (!V3_KIND_PATTERN.test(kind)) {
          throw new Error(
            `Item(id=${item.id}, title=${JSON.stringify(item.title)}) 的标签 ${JSON.stringify(type_tag)} ` +
            '无法转换为合法的 v3 kind；kind 必须以小写字母开头，只能包含小写字母、数字、.、_、-，长度 1–64',
          )
        }
        return { item, entity_kind: kind, kind_from_children: false }
      }
      if (Array.isArray(item.original)) {
        return { item, entity_kind: null, kind_from_children: true }
      }
      return { item, entity_kind: 'default', kind_from_children: false }
    }
    throw new Error(`Item(id=${item.id}) 的 original 类型无法识别`)
  })

  const tag_ids = [...new Set(nodes.flatMap(node => (node.item.tags ?? []).map(Number)))]
  return {
    root_ids: top_roots,
    nodes,
    tag_ids,
  }
}

type PendingV3Migration = {
  report: MigrationReport
  migrating_tag_id: number
  target_item_ids: number[]
}

/**
 * Run the target-side migration steps. The target is verified before any tag
 * or item is written. Children are created before their parents and attached
 * with the new target IDs. Normal parents keep v2's `original` order; galleries
 * tagged media/gallery without source/hitomi sort their direct children by
 * title. Every created Item includes both v3_migrated and the migrating marker
 * in its creation payload, so no target repository lock or post-creation
 * marking pass is needed. The caller removes the marker only after the whole
 * migration has succeeded.
 */
async function execute_v3_migration_steps(
  plan: MigrationPlan,
  source: V2MigrationSource,
  target: V3MigrationTarget,
  on_progress?: (progress: MigrationProgress) => void,
  options: MigrationExecutionOptions = {},
): Promise<PendingV3Migration> {
  const file_concurrency = options.file_concurrency ?? 1
  if (!Number.isSafeInteger(file_concurrency) || file_concurrency < 1) {
    throw new Error('文件叶子并发数必须是正整数')
  }
  const item_batch_size = options.item_batch_size ?? DEFAULT_V3_MIGRATION_ITEM_BATCH_SIZE
  if (!V3_MIGRATION_ITEM_BATCH_SIZES.includes(item_batch_size as V3MigrationItemBatchSize)) {
    throw new Error('文件批次大小必须是 8、16、24、32、64 之一')
  }
  const extra_tag_names = normalize_extra_migration_tags(
    options.extra_tag_names ?? [],
  )

  // Direct callers can supply a plan without using build_migration_plan, so
  // repeat the date preflight before even the read-only target handshake.
  assert_valid_migration_dates(plan.nodes.map(node => node.item))

  await target.verify()
  on_progress?.({ phase: 'verify' })

  const tag_name_by_id = new Map<number, string>()
  for (let i = 0; i < plan.tag_ids.length; i += 1) {
    const tag_id = plan.tag_ids[i]!
    const tag = await source.load_tag(tag_id as TagID)
    if (tag === null || tag === undefined || typeof tag.name !== 'string' || tag.name.length === 0) {
      throw new Error(`无法读取 v2 Tag(id=${tag_id}) 的名称`)
    }
    tag_name_by_id.set(tag_id, tag.name)
    on_progress?.({
      phase: 'tags',
      stage: 'source',
      done: i + 1,
      total: plan.tag_ids.length,
    })
  }

  const migrating_name_key = MIGRATING_TAG_NAME.toLowerCase()
  const conflicting_tag_ids = [...tag_name_by_id.entries()]
    .filter(([, name]) => name.toLowerCase() === migrating_name_key)
    .map(([tag_id]) => tag_id)
  if (conflicting_tag_ids.length > 0) {
    const conflicting_tag_id_set = new Set(conflicting_tag_ids)
    const affected_items = plan.nodes.filter(node => (
      (node.item.tags ?? []).some(tag_id => conflicting_tag_id_set.has(Number(tag_id)))
    ))
    const shown_ids = affected_items.slice(0, 5).map(node => String(node.item.id))
    const affected_text = shown_ids.length === 0
      ? ''
      : `（涉及源 Item id: ${shown_ids.join(', ')}` +
        `${affected_items.length > shown_ids.length ? ` 等 ${affected_items.length} 个` : ''}）`
    throw new Error(
      `v2 源 Item 使用了迁移保留标签 ${JSON.stringify(MIGRATING_TAG_NAME)}` +
      `（v2 Tag id: ${conflicting_tag_ids.join(', ')}）${affected_text}；` +
      '该标签只用于 v3 目标迁移标记，请先从源 Item 移除同名标签后再迁移',
    )
  }

  const target_tag_by_name = new Map<string, number>()
  const unique_tag_names = [...new Set(tag_name_by_id.values())]
  for (let i = 0; i < unique_tag_names.length; i += 1) {
    const name = unique_tag_names[i]!
    const tag = await target.get_or_create_tag(name)
    target_tag_by_name.set(name, tag.id)
    on_progress?.({
      phase: 'tags',
      stage: 'target',
      done: i + 1,
      total: unique_tag_names.length,
    })
  }
  // Resolve extra batch labels before creating any Item, exactly like the
  // copied tags and the two fixed migration markers. A tag-ID duplicate with a
  // copied tag is harmless and removed when each Item payload is assembled.
  const extra_tag_ids: number[] = []
  for (const name of extra_tag_names) {
    try {
      extra_tag_ids.push((await target.get_or_create_tag(name)).id)
    } catch (error) {
      throw new Error(
        `无法在 v3 创建或获取本次额外迁移标签 ${JSON.stringify(name)}: ${error_text(error)}`,
      )
    }
  }
  const unique_extra_tag_ids = [...new Set(extra_tag_ids)]
  // Both the final v3_migrated tag and the temporary marker are obtained before
  // creating any Item, then included directly in every creation payload. A
  // failure therefore leaves created items carrying both tags, and the marker
  // can be removed later without locking the target repository.
  const existing_migrated_tag_id = [...target_tag_by_name.entries()]
    .find(([name]) => name.toLowerCase() === MIGRATED_TAG_NAME.toLowerCase())?.[1]
  const migrated_tag_id = existing_migrated_tag_id
    ?? (await target.get_or_create_tag(MIGRATED_TAG_NAME)).id
  // Obtain the temporary marker before creating any Item. It is written as
  // part of each new Item so even a lost addItemWithDates response leaves a
  // removable trace in the target repository.
  let migrating_tag_id: number
  try {
    migrating_tag_id = (await target.get_or_create_tag(MIGRATING_TAG_NAME)).id
  } catch (error) {
    throw new Error(
      `无法在 v3 创建或获取迁移标记标签 ${MIGRATING_TAG_NAME}: ${error_text(error)}`,
    )
  }

  const target_id_by_source = new Map<number, number>()
  const target_role_by_source = new Map<number, 'entity' | 'image' | 'file'>()
  const source_title_by_id = new Map<number, string>(
    plan.nodes.map(node => [Number(node.item.id), node.item.title] as const),
  )
  const created_slots: Array<MigrationReport['created_items'][number] | undefined> = Array(plan.nodes.length)
  let uploaded_count = 0
  let completed_count = 0

  type MigrationOutcome = {
    new_item: { id: number }
    uploaded: boolean
    role: 'entity' | 'image' | 'file'
  }
  type PreparedFileLeaf = {
    node_index: number
    node: MigrationNode
    payload: V3AddItemInput
    role: 'image' | 'file'
  }

  function item_failure(item: Item, error: unknown): Error {
    return new Error(
      `迁移 Item(id=${item.id}, title=${JSON.stringify(item.title)}) 失败: ${error_text(error)}；` +
      `如果本轮已写入目标 Item，它们会保留 ${MIGRATING_TAG_NAME} 标签，` +
      '请先在目标库按该标签筛选处理后再重试',
    )
  }

  function item_fields(item: Item) {
    const attributes = attributes_for_v3(
      item.attributes ?? {},
      viewed_at_for_migration(item, tag_name_by_id),
    )
    const tags = [...new Set([
      ...(item.tags ?? []).map(old_tag_id => {
        const name = tag_name_by_id.get(Number(old_tag_id))
        if (name === undefined) throw new Error(`Item(id=${item.id}) 引用了未知的 v2 TagID: ${String(old_tag_id)}`)
        const target_id = target_tag_by_name.get(name)
        if (target_id === undefined) throw new Error(`未能创建或取得 v3 tag: ${JSON.stringify(name)}`)
        return target_id
      }),
      migrated_tag_id,
      ...unique_extra_tag_ids,
      migrating_tag_id,
    ])]
    const dates = explicit_item_dates(item)
    return { attributes, tags, dates }
  }

  function record_created(node_index: number, item: Item, outcome: MigrationOutcome): void {
    target_id_by_source.set(Number(item.id), outcome.new_item.id)
    target_role_by_source.set(Number(item.id), outcome.role)
    created_slots[node_index] = {
      source_id: Number(item.id),
      target_id: outcome.new_item.id,
      title: item.title,
    }
    if (outcome.uploaded) uploaded_count += 1
    completed_count += 1
    on_progress?.({
      phase: 'items',
      done: completed_count,
      total: plan.nodes.length,
      title: item.title,
    })
  }

  function file_leaf_payload_from_meta(
    node: MigrationNode,
    meta: Pick<V3BlobMeta, 'id' | 'mime' | 'width' | 'height'>,
  ): {
    payload: V3AddItemInput
    role: 'image' | 'file'
  } {
    const item = node.item
    if (typeof item.original !== 'string') throw new Error('不是文件叶子')
    const { attributes, tags, dates } = item_fields(item)
    const is_image = meta.mime.startsWith('image/') &&
      typeof meta.width === 'number' && meta.width > 0 &&
      typeof meta.height === 'number' && meta.height > 0
    const role = is_image ? 'image' : 'file'
    return {
      role,
      payload: {
        role,
        blob_id: meta.id,
        title: item.title,
        attributes,
        tags,
        ...dates,
      },
    }
  }

  async function prepare_file_leaf(node: MigrationNode): Promise<{
    payload: V3AddItemInput
    role: 'image' | 'file'
  }> {
    const item = node.item
    if (typeof item.original !== 'string') throw new Error('不是文件叶子')
    const file = await source.load_file(item.original)
    const meta = await target.upload_blob(file, item.original)
    return file_leaf_payload_from_meta(node, meta)
  }

  async function create_file_leaf_batch(
    prepared: readonly PreparedFileLeaf[],
    add_batch: NonNullable<V3MigrationTarget['add_items_batching']>,
  ): Promise<void> {
    let results: V3AddItemBatchingResult[]
    try {
      results = await add_batch(prepared.map(entry => entry.payload))
    } catch (error) {
      throw new Error(
        `批量创建 ${prepared.length} 个 Item 失败: ${error_text(error)}；` +
        `如果本轮已写入目标 Item，它们会保留 ${MIGRATING_TAG_NAME} 标签，` +
        '请先在目标库按该标签筛选处理后再重试',
      )
    }
    if (!Array.isArray(results) || results.length !== prepared.length) {
      throw new Error(
        `addItemWithDatesBatching 响应数量与请求不一致: 请求 ${prepared.length}，` +
        `返回 ${Array.isArray(results) ? results.length : '非数组'}`,
      )
    }

    let first_failure: Error | undefined
    for (let index = 0; index < prepared.length; index += 1) {
      const entry = prepared[index]!
      const result = results[index]
      if (result === undefined || typeof result !== 'object') {
        first_failure ??= item_failure(entry.node.item, new Error('批量创建返回无效结果'))
        continue
      }
      if (result.ok) {
        record_created(entry.node_index, entry.node.item, {
          new_item: { id: result.id },
          uploaded: true,
          role: entry.role,
        })
      } else {
        first_failure ??= item_failure(entry.node.item, new Error(result.message))
      }
    }
    if (first_failure !== undefined) throw first_failure
  }

  async function migrate_node(node_index: number, node: MigrationNode): Promise<void> {
    const item = node.item
    let outcome: MigrationOutcome
    try {
      const { attributes, tags, dates } = item_fields(item)
      let new_item: { id: number }
      let uploaded = false
      let role: 'entity' | 'image' | 'file' = 'entity'
      if (typeof item.original === 'string') {
        const leaf = await prepare_file_leaf(node)
        uploaded = true
        role = leaf.role
        new_item = await target.add_item(leaf.payload)
      } else if (Array.isArray(item.original)) {
        const ordered_child_ids = order_migration_children(item, source_title_by_id, tag_name_by_id)
        const children = ordered_child_ids.map(child_id => {
          const target_id = target_id_by_source.get(Number(child_id))
          if (target_id === undefined) {
            throw new Error(`子项 Item(id=${child_id}) 尚未创建，无法挂到父项 Item(id=${item.id})`)
          }
          return target_id
        })
        let kind = node.entity_kind
        if (node.kind_from_children) {
          const child_roles = ordered_child_ids.map(child_id => target_role_by_source.get(Number(child_id)))
          if (child_roles.some(child_role => child_role === undefined)) {
            const missing_child_id = ordered_child_ids.find(child_id => (
              target_role_by_source.get(Number(child_id)) === undefined
            ))
            throw new Error(`子项 Item(id=${missing_child_id}) 的 v3 role 尚未记录，无法决定 gallery/default`)
          }
          kind = ordered_child_ids.length > 0 && child_roles.every(child_role => child_role === 'image')
            ? 'gallery'
            : 'default'
        }
        if (kind === null) throw new Error('无法确定 entity kind')
        new_item = await target.add_item({
          role: 'entity',
          kind,
          title: item.title,
          attributes,
          tags,
          children,
          ...dates,
        })
      } else if (item.original === null) {
        if (node.entity_kind === null) {
          throw new Error('无法确定 entity kind')
        }
        new_item = await target.add_item({
          role: 'entity',
          kind: node.entity_kind,
          title: item.title,
          attributes,
          tags,
          ...dates,
        })
      } else {
        throw new Error('无法识别的 original 类型')
      }
      outcome = { new_item, uploaded, role }
    } catch (error) {
      throw item_failure(item, error)
    }

    record_created(node_index, item, outcome)
  }

  const file_leaf_indexes: number[] = []
  const other_indexes: number[] = []
  plan.nodes.forEach((node, index) => {
    if (typeof node.item.original === 'string') file_leaf_indexes.push(index)
    else other_indexes.push(index)
  })

  const add_batch = target.add_items_batching === undefined
    ? undefined
    : target.add_items_batching.bind(target)
  const lookup_paths = source.fileid2path === undefined
    ? undefined
    : source.fileid2path.bind(source)
  const import_local_blobs = target.fileid2blob === undefined
    ? undefined
    : target.fileid2blob.bind(target)
  if (add_batch !== undefined) {
    if (file_leaf_indexes.length > 0) {
      if (lookup_paths !== undefined && import_local_blobs !== undefined) {
        const lookup_source_paths = lookup_paths
        const import_source_blobs = import_local_blobs
        const create_items_batch = add_batch
        const chunks: number[][] = []
        for (
          let offset = 0;
          offset < file_leaf_indexes.length;
          offset += item_batch_size
        ) {
          chunks.push(file_leaf_indexes.slice(offset, offset + item_batch_size))
        }

        const stop: { stopped: boolean; error: unknown } = { stopped: false, error: undefined }
        function throw_if_stopped(): void {
          if (stop.stopped) throw stop.error
        }

        async function migrate_direct_file_batch(chunk_indexes: number[]): Promise<void> {
          try {
            throw_if_stopped()
            const chunk_nodes = chunk_indexes.map(node_index => plan.nodes[node_index]!)
            const file_ids = chunk_nodes.map(node => node.item.original as FileID)

            let path_results: V2FileID2PathResult[]
            try {
              path_results = await lookup_source_paths(file_ids)
            } catch (error) {
              throw item_failure(
                chunk_nodes[0]!.item,
                new Error(`fileid2path 请求失败: ${error_text(error)}`),
              )
            }
            throw_if_stopped()
            if (!Array.isArray(path_results) || path_results.length !== chunk_nodes.length) {
              throw item_failure(
                chunk_nodes[0]!.item,
                new Error(
                  `fileid2path 返回数量不符（期望 ${chunk_nodes.length}，实际 ` +
                  `${Array.isArray(path_results) ? path_results.length : '非数组'}）`,
                ),
              )
            }
            // Any missing path stops this migration and other in-flight batches
            // before they can start their Blob-import stage.
            const source_paths: string[] = []
            for (let index = 0; index < chunk_nodes.length; index += 1) {
              const node = chunk_nodes[index]!
              const result = path_results[index]
              if (result === undefined || result.result !== 'done') {
                const cause = result?.result === 'failure' ? result.cause : '无效响应'
                throw item_failure(node.item, new Error(`fileid2path 失败: ${cause}`))
              }
              if (
                result.file_id !== file_ids[index]
                || typeof result.path !== 'string'
                || result.path.length === 0
              ) {
                throw item_failure(node.item, new Error('fileid2path 返回了不匹配的 FileID 或空路径'))
              }
              source_paths.push(result.path)
            }
            throw_if_stopped()

            const import_inputs: V3FileID2BlobInput[] = chunk_nodes.map((_, index) => ({
              file_id: file_ids[index]!,
              path: source_paths[index]!,
            }))
            let blob_results: V3FileID2BlobResult[]
            try {
              blob_results = await import_source_blobs(import_inputs)
            } catch (error) {
              throw new Error(
                `FileID2Blob 请求失败 (FileID=${file_ids.join(', ')}): ${error_text(error)}；` +
                `如果本轮已写入目标 Item，它们会保留 ${MIGRATING_TAG_NAME} 标签，` +
                '请先在目标库按该标签筛选处理后再重试',
              )
            }
            throw_if_stopped()
            if (!Array.isArray(blob_results) || blob_results.length !== chunk_nodes.length) {
              throw new Error(
                `FileID2Blob 返回数量不符（期望 ${chunk_nodes.length}，实际 ` +
                `${Array.isArray(blob_results) ? blob_results.length : '非数组'}）`,
              )
            }

            const prepared: PreparedFileLeaf[] = []
            let first_failure: Error | undefined
            for (let index = 0; index < chunk_nodes.length; index += 1) {
              const node = chunk_nodes[index]!
              const result = blob_results[index]
              if (result === undefined || result.result !== 'done') {
                const cause = result?.result === 'failure' ? result.cause : '无效响应'
                first_failure ??= item_failure(node.item, new Error(`FileID2Blob 失败: ${cause}`))
                continue
              }
              try {
                const leaf = file_leaf_payload_from_meta(node, result.blob)
                prepared.push({ node_index: chunk_indexes[index]!, node, ...leaf })
              } catch (error) {
                first_failure ??= item_failure(node.item, error)
              }
            }
            if (first_failure !== undefined) throw first_failure
            if (prepared.length !== chunk_nodes.length) {
              throw new Error('本地 Blob 导入结果不完整')
            }
            throw_if_stopped()
            await create_file_leaf_batch(prepared, create_items_batch)
            throw_if_stopped()
          } catch (error) {
            if (!stop.stopped) {
              stop.stopped = true
              stop.error = error
            }
            throw error
          }
        }

        let next_chunk = 0
        async function worker(): Promise<void> {
          while (!stop.stopped) {
            const cursor = next_chunk
            next_chunk += 1
            if (cursor >= chunks.length) return
            try {
              await migrate_direct_file_batch(chunks[cursor]!)
            } catch {
              return
            }
          }
        }
        await Promise.all(
          Array.from({ length: Math.min(file_concurrency, chunks.length) }, () => worker()),
        )
        if (stop.stopped) throw stop.error
      } else {
        const uploads = Executor({ capacity: file_concurrency })
        for (
          let offset = 0;
          offset < file_leaf_indexes.length;
          offset += item_batch_size
        ) {
          const chunk_indexes = file_leaf_indexes.slice(offset, offset + item_batch_size)
          const prepared: Array<PreparedFileLeaf | undefined> = new Array(chunk_indexes.length)
          const failure: { stopped: boolean; error: unknown } = { stopped: false, error: undefined }
          await Promise.all(chunk_indexes.map(async (node_index, position) => {
            if (failure.stopped) return
            const node = plan.nodes[node_index]!
            try {
              const leaf = await uploads(() => prepare_file_leaf(node))
              prepared[position] = { node_index, node, ...leaf }
            } catch (error) {
              if (!failure.stopped) {
                failure.stopped = true
                failure.error = item_failure(node.item, error)
              }
            }
          }))
          if (failure.stopped) throw failure.error
          const entries = prepared.filter((entry): entry is PreparedFileLeaf => entry !== undefined)
          if (entries.length !== chunk_indexes.length) {
            throw new Error('文件叶子上传结果不完整')
          }
          await create_file_leaf_batch(entries, add_batch)
        }
      }
    }

    for (const node_index of other_indexes) {
      await migrate_node(node_index, plan.nodes[node_index]!)
    }
  } else if (file_concurrency === 1) {
    for (let index = 0; index < plan.nodes.length; index += 1) {
      await migrate_node(index, plan.nodes[index]!)
    }
  } else {
    const execute = Executor({ capacity: file_concurrency })
    const failure: { stopped: boolean; error: unknown } = { stopped: false, error: undefined }
    let next_index = 0
    async function worker(): Promise<void> {
      while (!failure.stopped) {
        const cursor = next_index
        if (cursor >= file_leaf_indexes.length) return
        next_index += 1
        const node_index = file_leaf_indexes[cursor]!
        try {
          await execute(() => migrate_node(node_index, plan.nodes[node_index]!))
        } catch (error) {
          if (!failure.stopped) {
            failure.stopped = true
            failure.error = error
          }
          return
        }
      }
    }

    const worker_count = Math.min(file_concurrency, file_leaf_indexes.length)
    await Promise.all(Array.from({ length: worker_count }, () => worker()))
    if (failure.stopped) throw failure.error

    // Only file leaves are concurrent. Every other node waits until all leaves
    // exist, then keeps the plan's children-before-parents order.
    for (const node_index of other_indexes) {
      await migrate_node(node_index, plan.nodes[node_index]!)
    }
  }

  const created_items = created_slots.flatMap(item => item === undefined ? [] : [item])
  const created_ids = created_items.map(item => item.target_id)

  return {
    report: {
      root_count: plan.root_ids.length,
      item_count: created_items.length,
      uploaded_count,
      tag_count: unique_tag_names.length,
      tagged_count: created_items.length,
      migrated_tag_id,
      extra_tag_names,
      created_items,
    },
    migrating_tag_id,
    target_item_ids: created_ids,
  }
}

/**
 * Remove the temporary marker from exactly the target Items created in this
 * run. This runs only after all migration data and the v2 source marking have
 * succeeded. The target is not locked: each cleanup request atomically removes
 * only the named tag relation without changing update_date, and the final read
 * verifies the result. A failure here is reported as a warning on the
 * completed migration instead of being thrown, because retrying the migration
 * would create duplicate Items.
 */
async function remove_migrating_tag_from_target(
  target: V3MigrationTarget,
  target_item_ids: readonly number[],
  migrating_tag_id: number,
  on_progress?: (progress: MigrationProgress) => void,
): Promise<string | undefined> {
  const ids = [...new Set(target_item_ids)]
  if (ids.length === 0) return undefined

  let cleanup_error: unknown
  try {
    for (let i = 0; i < ids.length; i += 1) {
      const target_id = ids[i]!
      await target.remove_item_tags_without_update_date(target_id, [migrating_tag_id])
      on_progress?.({ phase: 'cleanup', done: i + 1, total: ids.length })
    }
    const verified = await target.get_items(ids)
    if (
      verified.length !== ids.length
      || verified.some(item => item.tags.includes(migrating_tag_id))
    ) {
      throw new Error(`移除 ${MIGRATING_TAG_NAME} 标签后校验失败`)
    }
  } catch (error) {
    cleanup_error = error
  }

  if (cleanup_error === undefined) return undefined
  return (
    `迁移已完成，但未能完成 ${MIGRATING_TAG_NAME} 标签的收尾清理（${error_text(cleanup_error)}）。` +
    `仍可能有本轮新建的 v3 Item 保留 ${MIGRATING_TAG_NAME}；请勿重复迁移，` +
    `可在目标库按 ${MIGRATING_TAG_NAME} 筛选并处理。`
  )
}

function report_with_cleanup_warning<T extends MigrationReport>(
  report: T,
  warning: string | undefined,
): T {
  return warning === undefined ? report : { ...report, migrating_cleanup_warning: warning }
}

/**
 * Run a prepared v3-only migration. The target is verified before any tag or
 * item is written. Children are created before their parents and attached
 * with the new target IDs. Normal parents keep v2's `original` order; galleries
 * tagged media/gallery without source/hitomi sort their direct children by
 * title. The temporary migrating marker is removed after the v3 side has been
 * fully created.
 */
export async function execute_v3_migration(
  plan: MigrationPlan,
  source: V2MigrationSource,
  target: V3MigrationTarget,
  on_progress?: (progress: MigrationProgress) => void,
  options: MigrationExecutionOptions = {},
): Promise<MigrationReport> {
  const pending = await execute_v3_migration_steps(plan, source, target, on_progress, options)
  const warning = await remove_migrating_tag_from_target(
    target,
    pending.target_item_ids,
    pending.migrating_tag_id,
    on_progress,
  )
  return report_with_cleanup_warning(pending.report, warning)
}

/**
 * Mark the original v2 Items with the same migration tag. v2 has the same
 * lock / updateInLock / unlock mechanism, so adding the tag does not change
 * the source Items' update_date. Extra batch labels are appended in the same
 * updateInLock write as v3_migrated.
 */
export async function mark_v2_items_migrated(
  source_ids: readonly ItemID[],
  marker: V2MigrationMarker,
  on_progress?: (progress: MigrationProgress) => void,
  extra_tag_names_input: readonly string[] = [],
): Promise<number> {
  const ids = [...new Set(source_ids.map(id => Number(id)))] as ItemID[]
  const extra_tag_names = normalize_extra_migration_tags(extra_tag_names_input)
  if (ids.length === 0) return 0
  const tag_names = [MIGRATED_TAG_NAME, ...extra_tag_names]
  const tag_names_label = tag_names.join('、')
  const retained_note = `；v3 中本轮已创建的 Item 会保留 ${tag_names_label} 与 ${MIGRATING_TAG_NAME} 标签，` +
    '如要重试，请先在目标库按该标签筛选并清理'

  const required_tags: Tag[] = []
  try {
    for (const name of tag_names) {
      required_tags.push(await marker.get_or_create_tag(name))
    }
  } catch (error) {
    throw new Error(
      `v3 迁移数据已创建，但无法在 v2 创建或获取迁移标签 ${tag_names_label}: ` +
      `${error_text(error)}${retained_note}`,
    )
  }
  const required_tag_ids = [...new Set(required_tags.map(tag => tag.id))]

  try {
    await marker.lock()
  } catch (error) {
    throw new Error(
      `v3 迁移数据已创建，但无法锁定 v2 repository 以添加 ${tag_names_label} 标签: ` +
      `${error_text(error)}${retained_note}`,
    )
  }
  try {
    const current_items = await marker.get_items(ids)
    if (current_items.length !== ids.length) {
      throw new Error(`getItems 返回数量不符（期望 ${ids.length}，实际 ${current_items.length}）`)
    }
    const by_id = new Map(current_items.map(item => [Number(item.id), item]))
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i]!
      const current = by_id.get(Number(id))
      if (current === undefined) throw new Error(`getItems 未返回 v2 Item(id=${String(id)})`)
      if (required_tag_ids.some(tag_id => !current.tags.includes(tag_id))) {
        const tags = [...new Set([...current.tags, ...required_tag_ids])]
        await marker.update_in_lock(id, tags)
      }
      on_progress?.({ phase: 'source_marking', done: i + 1, total: ids.length })
    }
    const verified = await marker.get_items(ids)
    if (
      verified.length !== ids.length
      || verified.some(item => (
        required_tag_ids.some(tag_id => !item.tags.includes(tag_id))
      ))
    ) {
      throw new Error(`添加 ${tag_names_label} 标签后校验失败`)
    }
  } catch (error) {
    throw new Error(
      `v3 迁移数据已创建，但 v2 原 Item 添加 ${tag_names_label} 标签失败: ` +
      `${error_text(error)}${retained_note}`,
    )
  } finally {
    await marker.unlock()
  }

  return ids.length
}

/**
 * Complete v2→v3 migration: create v3 Items (already carrying v3_migrated and
 * sys/migrating plus any selected extra tags), mark the original v2 Items with
 * v3_migrated and the extra tags, then remove the temporary target-side marker
 * without locking the target. Only resolving this function counts as data
 * migration success; a cleanup failure still resolves with a report and a
 * migrating_cleanup_warning.
 */
export async function execute_v2_to_v3_migration(
  plan: MigrationPlan,
  source: V2MigrationSource & V2MigrationMarker,
  target: V3MigrationTarget,
  on_progress?: (progress: MigrationProgress) => void,
  options: MigrationExecutionOptions = {},
): Promise<CompleteMigrationReport> {
  const pending = await execute_v3_migration_steps(plan, source, target, on_progress, options)
  const source_tagged_count = await mark_v2_items_migrated(
    plan.nodes.map(node => node.item.id),
    source,
    on_progress,
    pending.report.extra_tag_names,
  )
  const report: CompleteMigrationReport = { ...pending.report, source_tagged_count }
  const warning = await remove_migrating_tag_from_target(
    target,
    pending.target_item_ids,
    pending.migrating_tag_id,
    on_progress,
  )
  return report_with_cleanup_warning(report, warning)
}
