import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { ZodError, z } from 'zod'

import { isAttributeName, MAX_DATE_MS } from '../shared/attributes'
import type { FileID } from '../shared/file-id'
import type { BookCropParams, BookDirection } from '../shared/book-texture'
import type { BulkStep } from '../shared/bulk-transform-steps'
import type { TagAttributesPatch, TagUserAttributes } from '../shared/quick-tags'
import { ITEM_SORT_FIELDS, type FilterGroup } from '../shared/filter'
import { ITEM_KIND_PATTERN } from '../shared/item'
import type { BlobStorageStatus, GetStatusPayload } from '../shared/blob-health'
import type {
  ItemAddInput,
  ItemAddWithDatesInput,
  ItemID,
  ItemPatch,
  ItemView,
  RepoTag,
  TagID,
} from '../shared/item'
import type { GenerateBookTextureResult } from './utils/generate-book-texture'
import {
  ImageQueueFullError,
  ImageWorkerUnavailableError,
} from './image-processing/errors'
import type { BookTextureRenderSource } from './image-processing/types'
import {
  ADD_ITEM_WITH_DATES_BATCH_MAX_SIZE,
  add_items_with_dates_batching,
  type AddItemWithDatesBatchingResult,
} from './item-batching'
import {
  FILE_ID2BLOB_BATCH_MAX_SIZE,
  file_id2blob,
  type FileID2BlobInput,
  type FileID2BlobResult,
} from './file-id2blob'
import { createBlobRouter, isBlobApiLikePath, type ApiBindings } from './api-blob-routes'
import { admitRequest, localBackupRequest, onlineBackup } from './backup'
import type { V3ServerConfig } from './config'
import { BlobStorageBlockedError, blob_blocked_response_body } from './blob-health'
import { formatBlobId, parseBlobId, publicTextureIds } from '../shared/blob-id'
import { gcActions } from './gc/actions'
import { packActions } from './pack/actions'
import { bulkPackActions, prepareBulkPack } from './pack/bulk'
import { checkRepositoryIntegrity } from './repository-integrity'
import {
  tag_attributes_patch_schema,
  tag_user_attributes_schema,
} from './tag-attributes'
import type {
  ListingAdvancedIdsPayload,
  ListingAdvancedPayload,
  V3Repository,
} from './repo/repository'

// --------------------------------------------------------------- API contract

export type GetItemActionPayload = { item_id: ItemID }
export type GetItemByAliasActionPayload = { alias: string }
export type GetItemByGlobalIdActionPayload = { global_id: string }
export type UpdateItemActionPayload = { id: ItemID; data: ItemPatch }
export type UpdateInLockActionPayload = UpdateItemActionPayload
export type RemoveItemTagsWithoutUpdateDatePayload = { id: ItemID; tag_ids: TagID[] }
export type FilterListActionPayload = { ids: ItemID[]; filter_groups: FilterGroup[] }
export type NewTagActionPayload = { title: string; alias?: string | null; attributes?: TagUserAttributes }
export type UpdateTagActionPayload = {
  id: TagID
  data: { title?: string; alias?: string | null; attributes?: TagAttributesPatch }
}
export type TagIdActionPayload = { tag_id: TagID }
export type SearchTagPageActionPayload = { query: string; offset: number; limit: number }

export type GenerateBookTextureSourcePayload = {
  /** The `file_id` field keeps its legacy name; the value is a v3 blob id. */
  file_id: string
  crop: { x: number; y: number; width: number; height: number }
}

export type GenerateBookTexturePayload = {
  mode: 'complete' | 'spine-no-back' | 'custom-spine' | 'no-spine'
  direction: BookDirection
  sources: GenerateBookTextureSourcePayload[]
  crop?: BookCropParams
}

// -------------------------------------------------------------------- schemas

const item_id_schema = z.number().int()
const alias_schema = z.string().nullable().optional()
const tag_id_schema = z.number().int()
const item_ids_schema = z.array(item_id_schema)
const GET_ITEMS_MAX_ID_COUNT = 1_000_000
const get_items_ids_schema = z.array(item_id_schema).max(
  GET_ITEMS_MAX_ID_COUNT,
  'getItems 最多接受 1,000,000 个 ItemID',
)
const tag_ids_schema = z.array(tag_id_schema)
const get_status_payload_schema = z.strictObject({ skip_blocked: z.boolean().optional() })
const attributes_schema = z.record(z.string(), z.unknown())
const release_date_schema = z.string().nullable().optional()
const required_item_date_schema = z.iso.datetime({ offset: true })
const required_release_date_schema = z.iso.datetime({ offset: true }).nullable()
const migration_dates_schema = {
  release_date: required_release_date_schema,
  create_date: required_item_date_schema,
  update_date: required_item_date_schema,
}
const viewed_at_schema = z.number().int().min(-MAX_DATE_MS).max(MAX_DATE_MS)
const item_kind_schema = z.string().regex(
  ITEM_KIND_PATTERN,
  'kind 必须是小写 slug（1–64 个字符）',
)

const entity_add_input_schema = z.strictObject({
  role: z.literal('entity'),
  alias: alias_schema,
  kind: z.string().min(1),
  title: z.string(),
  attributes: attributes_schema.optional(),
  tags: tag_ids_schema.optional(),
  release_date: release_date_schema,
  children: item_ids_schema.optional(),
})

const file_add_input_schema = z.strictObject({
  role: z.enum(['image', 'file']),
  alias: alias_schema,
  blob_id: z.string().min(1).transform(id => parseBlobId(id) ?? id),
  title: z.string(),
  attributes: attributes_schema.optional(),
  tags: tag_ids_schema.optional(),
  release_date: release_date_schema,
})

const tag_add_input_schema = z.strictObject({
  role: z.literal('tag'),
  alias: alias_schema,
  title: z.string().min(1),
  attributes: tag_user_attributes_schema.optional(),
  release_date: release_date_schema,
})

const document_input_schema = z.strictObject({
  role: z.enum(['dir', 'doc']),
  alias: alias_schema,
  parent_id: item_id_schema,
  title: z.string().trim().min(1),
  tags: tag_ids_schema.optional(),
  attributes: attributes_schema.optional(),
  release_date: release_date_schema,
})
const move_document_schema = z.strictObject({ item_id: item_id_schema, parent_id: item_id_schema })
const update_text_schema = z.strictObject({
  item_id: item_id_schema,
  revision: z.string().min(1),
  content: z.string().refine(value => !value.includes('\0'), '正文不能包含空字符'),
})

const item_add_input_schema = z.discriminatedUnion('role', [
  document_input_schema,
  entity_add_input_schema,
  file_add_input_schema,
  tag_add_input_schema,
])

const item_add_with_dates_input_schema = z.discriminatedUnion('role', [
  document_input_schema.extend(migration_dates_schema),
  entity_add_input_schema.extend(migration_dates_schema),
  file_add_input_schema.extend(migration_dates_schema),
  tag_add_input_schema.extend(migration_dates_schema),
])

const item_add_with_dates_batching_input_schema = z.array(item_add_with_dates_input_schema)
  .min(1)
  .max(ADD_ITEM_WITH_DATES_BATCH_MAX_SIZE)

const file_id2blob_input_schema = z.array(z.strictObject({
  file_id: z.string().min(1),
  path: z.string().min(1),
}))
  .min(1)
  .max(FILE_ID2BLOB_BATCH_MAX_SIZE)

const item_patch_schema = z.strictObject({
  alias: alias_schema,
  title: z.string().optional(),
  kind: item_kind_schema.optional(),
  attributes: attributes_schema.optional(),
  tags: tag_ids_schema.optional(),
  release_date: release_date_schema,
  children: item_ids_schema.optional(),
})

const get_item_payload_schema = z.strictObject({ item_id: item_id_schema })

const filter_rule_schema = z.looseObject({
  name: z.string().min(1),
  input: z.unknown(),
  logic: z.enum(['and', 'or']),
  invert: z.boolean().optional(),
  use_regexp: z.boolean().optional(),
  ignore_case: z.boolean().optional(),
})

const filter_group_schema = z.looseObject({
  logic: z.enum(['and', 'or']),
  invert: z.boolean().optional(),
  rules: z.array(filter_rule_schema),
})

const filter_list_payload_schema = z.strictObject({
  ids: item_ids_schema,
  filter_groups: z.array(filter_group_schema),
})

const listing_advanced_payload_schema = z.strictObject({
  sort_by: z.union([
    z.enum(ITEM_SORT_FIELDS),
    z.strictObject({ kind: z.literal('attribute'), name: z.string().refine(isAttributeName) }),
  ]).optional(),
  after_id: item_id_schema.optional(),
  desc: z.boolean().optional(),
  limit: z.number(),
  filter_groups: z.array(filter_group_schema),
})

const listing_advanced_ids_payload_schema = listing_advanced_payload_schema.extend({
  steps: z.array(z.unknown()).optional(),
})

const update_item_payload_schema = z.strictObject({
  id: item_id_schema,
  data: item_patch_schema,
})

const remove_item_tags_payload_schema = z.strictObject({
  id: item_id_schema,
  tag_ids: tag_ids_schema,
})

const new_tag_payload_schema = z.strictObject({
  title: z.string(),
  alias: alias_schema,
  attributes: tag_user_attributes_schema.optional(),
})

const update_tag_payload_schema = z.strictObject({
  id: tag_id_schema,
  data: z.strictObject({
    alias: alias_schema,
    title: z.string().optional(),
    attributes: tag_attributes_patch_schema.optional(),
  }),
})

const tag_id_payload_schema = z.strictObject({ tag_id: tag_id_schema })

const search_tag_page_payload_schema = z.strictObject({
  query: z.string().optional().default(''),
  offset: z.number().optional().default(0),
  limit: z.number().optional().default(100),
})

const book_texture_crop_schema = z.strictObject({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

const book_crop_params_schema = z.strictObject({
  center_x: z.number(),
  spine_width: z.number(),
  face_width: z.number(),
})

const generate_book_texture_payload_schema = z.strictObject({
  mode: z.enum(['complete', 'spine-no-back', 'custom-spine', 'no-spine']),
  direction: z.enum(['rtl', 'ltr']),
  sources: z.array(z.strictObject({
    file_id: z.string().min(1),
    crop: book_texture_crop_schema,
  })).min(1),
  crop: book_crop_params_schema.optional(),
})

// ------------------------------------------------------------------ responses

function json_response(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function error_message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function error_status(error: unknown): number {
  if (error instanceof ZodError) {
    return 400
  }
  const status = (error as { status?: unknown } | null | undefined)?.status
  if (typeof status === 'number' && status >= 400 && status <= 599) {
    return status
  }
  return 500
}

function format_zod_error(error: ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) {
    return 'invalid payload'
  }
  const path = issue.path.length === 0
    ? 'payload'
    : issue.path.map(part => String(part)).join('.')
  return `${path}: ${issue.message}`
}

// ------------------------------------------------------- book texture helpers

/**
 * `generateBookTexture` still speaks the v2 `file_id` field names; for v3 the
 * values are blob ids. The util writes generated assets through this FileStore
 * adapter, which content-addresses them into the v3 blob store. After the
 * generation the temporary file ids are mapped back to their blob ids.
 */
function rewrite_book_texture_file_ids(
  result: GenerateBookTextureResult,
  uploaded_file_ids: ReadonlyMap<string, string>,
): GenerateBookTextureResult {
  const rewrite = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(rewrite)
    }
    if (value !== null && typeof value === 'object') {
      const next: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value)) {
        if (key === 'file_id' && typeof child === 'string') {
          next[key] = uploaded_file_ids.get(child) ?? child
        } else {
          next[key] = rewrite(child)
        }
      }
      return next
    }
    return value
  }
  return rewrite(result) as GenerateBookTextureResult
}

async function render_book_texture(
  repo: V3Repository,
  input: GenerateBookTexturePayload,
): Promise<GenerateBookTextureResult> {
  const parsed = generate_book_texture_payload_schema.parse(input)

  for (const source of parsed.sources) {
    if (!parseBlobId(source.file_id)) {
      throw new Error(`blob id 非法: ${source.file_id}`)
    }
    if (repo.get_blob_meta(source.file_id) === null) {
      throw new Error(`blob 不存在: ${source.file_id}`)
    }
  }

  const releases = parsed.sources.map(source => repo.blobs.pin(parseBlobId(source.file_id)!))
  try {
    const sources: BookTextureRenderSource[] = []
    for (const source of parsed.sources) {
      const image_source = await repo.blob_image_source(source.file_id)
      if (image_source === null) throw new Error(`blob file not found: ${source.file_id}`)
      sources.push({
        file_id: source.file_id as FileID,
        ...image_source,
        crop: source.crop,
      })
    }
    const rendered = await repo.image_service.render_book_texture({
      mode: parsed.mode,
      direction: parsed.direction,
      sources,
      ...(parsed.crop === undefined ? {} : { crop: parsed.crop }),
    })
    const uploaded_file_ids = new Map<string, string>()
    for (const file of rendered.files) {
      const meta = await repo.upload_generated_image({
        bytes: file.data,
        mime: 'image/avif',
        width: file.width,
        height: file.height,
        purpose: 'derived',
      })
      uploaded_file_ids.set(file.file_id, meta.id)
    }
    return publicTextureIds(
      rewrite_book_texture_file_ids(rendered.result, uploaded_file_ids),
    ) as GenerateBookTextureResult
  } finally {
    releases.forEach(release => release())
  }
}

function publicActionResult(result: unknown): unknown {
  if (Array.isArray(result)) return result.map(publicActionResult)
  if (!result || typeof result !== 'object') return result
  if ('tags' in result && 'has_more' in result) return { ...result, tags: publicActionResult(result.tags) }
  if (!('role' in result && 'attributes' in result && 'blob_id' in result)) return result
  const item = result as ItemView
  const { blob_id, blob, cover, attributes } = item
  return {
    ...item,
    blob_id: blob_id && formatBlobId(blob_id),
    blob: blob && { ...blob, id: formatBlobId(blob.id) },
    cover: cover && { ...cover, blob_id: formatBlobId(cover.blob_id) },
    attributes: attributes.book_texture
      ? { ...attributes, book_texture: publicTextureIds(attributes.book_texture) } : attributes,
  }
}

// --------------------------------------------------------------- action table

function ActionRoute(repo: V3Repository) {
  return {
    ...gcActions(repo),
    ...packActions(repo),
    ...bulkPackActions(repo),
    prepareBulkPack(payload: { filter_groups: FilterGroup[] }) {
      const { filter_groups } = z.strictObject({ filter_groups: z.array(filter_group_schema).min(1) }).parse(payload)
      return prepareBulkPack(repo, filter_groups as unknown as FilterGroup[])
    },
    getBulkPreviewItems(ids: ItemID[]) {
      return repo.bulk_preview_items(item_ids_schema.max(100).parse(ids) as ItemID[])
    },
    checkRepositoryIntegrity(payload?: Record<string, never>) {
      z.strictObject({}).parse(payload ?? {})
      return checkRepositoryIntegrity(repo.db)
    },
    // ------------------------------------------------------------------ items
    async addItem(payload: ItemAddInput): Promise<ItemView> {
      const input = item_add_input_schema.parse(payload) as unknown as ItemAddInput
      return repo.add_item(input)
    },

    async addItemWithDates(payload: ItemAddWithDatesInput): Promise<ItemView> {
      const input = item_add_with_dates_input_schema.parse(payload) as unknown as ItemAddWithDatesInput
      return repo.add_item_with_dates(input)
    },

    async addItemWithDatesBatching(
      payload: ItemAddWithDatesInput[],
    ): Promise<AddItemWithDatesBatchingResult[]> {
      const inputs = item_add_with_dates_batching_input_schema.parse(payload) as unknown as ItemAddWithDatesInput[]
      return add_items_with_dates_batching(repo, inputs)
    },

    async FileID2Blob(payload: FileID2BlobInput[]): Promise<FileID2BlobResult[]> {
      const inputs = file_id2blob_input_schema.parse(payload)
      return file_id2blob(repo, inputs)
    },

    async getDocumentTree(payload?: Record<string, never>) {
      z.strictObject({}).parse(payload ?? {})
      return repo.get_document_tree()
    },

    async moveDocumentNode(payload: { item_id: ItemID, parent_id: ItemID }) {
      const { item_id, parent_id } = move_document_schema.parse(payload)
      return repo.move_document_node(item_id as ItemID, parent_id as ItemID)
    },

    async getItemText(payload: GetItemActionPayload) {
      const { item_id } = get_item_payload_schema.parse(payload)
      return repo.get_item_text(item_id as ItemID)
    },

    async updateItemText(payload: { item_id: ItemID, content: string, revision: string }) {
      const { item_id, ...text } = update_text_schema.parse(payload)
      return { revision: repo.update_item_text(item_id as ItemID, text) }
    },

    async getItem(payload: GetItemActionPayload): Promise<ItemView> {
      const { item_id } = get_item_payload_schema.parse(payload)
      return repo.get_item(item_id as ItemID)
    },

    async getItemByAlias(payload: GetItemByAliasActionPayload): Promise<ItemView | null> {
      const { alias } = z.strictObject({ alias: z.string() }).parse(payload)
      return repo.get_item_by_alias(alias)
    },

    async getItemByGlobalId(payload: GetItemByGlobalIdActionPayload): Promise<ItemView | null> {
      const { global_id } = z.strictObject({ global_id: z.string() }).parse(payload)
      return repo.get_item_by_global_id(global_id)
    },

    async ensureRepositoryOptionsAlias(payload: GetItemActionPayload): Promise<ItemView> {
      const { item_id } = get_item_payload_schema.parse(payload)
      return repo.ensure_repository_options_alias(item_id as ItemID)
    },

    async setItemViewed(payload: { item_id: ItemID; viewed: boolean; viewed_at?: number }): Promise<ItemView> {
      const { item_id, viewed, viewed_at } = z.strictObject({
        item_id: item_id_schema,
        viewed: z.boolean(),
        viewed_at: viewed_at_schema.optional(),
      }).parse(payload)
      if (!viewed && viewed_at !== undefined) {
        throw new Error('取消已读不能指定时间')
      }
      return repo.set_item_viewed(item_id as ItemID, viewed, viewed_at)
    },

    async getItems(ids: ItemID[]): Promise<ItemView[]> {
      return repo.get_items(get_items_ids_schema.parse(ids) as ItemID[])
    },

    async deleteItem(will_del_id: ItemID): Promise<{ message: 'done' }> {
      await repo.delete_item(item_id_schema.parse(will_del_id) as ItemID)
      return { message: 'done' }
    },

    async deleteItemRecursive(will_del_id: ItemID): Promise<{ message: 'done', deleted_ids: ItemID[] }> {
      const deleted_ids = await repo.delete_item_recursive(
        item_id_schema.parse(will_del_id) as ItemID,
      )
      return { message: 'done', deleted_ids }
    },

    async filterList(payload: FilterListActionPayload): Promise<ItemView[]> {
      const parsed = filter_list_payload_schema.parse(payload)
      return repo.filter_list({
        ids: parsed.ids as ItemID[],
        filter_groups: parsed.filter_groups as unknown as FilterGroup[],
      })
    },

    async listingItemAdvanced(payload: ListingAdvancedPayload): Promise<ItemView[]> {
      const parsed = listing_advanced_payload_schema.parse(payload)
      return repo.listing_item_advanced(parsed as unknown as ListingAdvancedPayload)
    },

    async listingItemAdvancedIds(payload: ListingAdvancedIdsPayload): Promise<ItemID[]> {
      const parsed = listing_advanced_ids_payload_schema.parse(payload)
      return repo.listing_item_advanced_ids({
        ...(parsed as unknown as ListingAdvancedIdsPayload),
        steps: parsed.steps as BulkStep[] | undefined,
      })
    },

    async updateItem(payload: UpdateItemActionPayload): Promise<{ message: 'done' }> {
      const parsed = update_item_payload_schema.parse(payload)
      await repo.update_item(parsed.id as ItemID, parsed.data as unknown as ItemPatch)
      return { message: 'done' }
    },

    async lock(): Promise<{ message: 'done' }> {
      repo.lock()
      return { message: 'done' }
    },

    async updateInLock(payload: UpdateInLockActionPayload): Promise<{ message: 'done' }> {
      const parsed = update_item_payload_schema.parse(payload)
      await repo.update_in_lock(parsed.id as ItemID, parsed.data as unknown as ItemPatch)
      return { message: 'done' }
    },

    async removeItemTagsWithoutUpdateDate(
      payload: RemoveItemTagsWithoutUpdateDatePayload,
    ): Promise<{ message: 'done' }> {
      const parsed = remove_item_tags_payload_schema.parse(payload)
      await repo.remove_item_tags_without_update_date(
        parsed.id as ItemID,
        parsed.tag_ids as TagID[],
      )
      return { message: 'done' }
    },

    async unlock(): Promise<{ message: 'done' }> {
      repo.unlock()
      return { message: 'done' }
    },

    // ------------------------------------------------------------------- tags
    async newTag(form: NewTagActionPayload): Promise<RepoTag> {
      const parsed = new_tag_payload_schema.parse(form)
      return repo.new_tag({
        title: parsed.title,
        alias: parsed.alias,
        attributes: parsed.attributes as TagUserAttributes | undefined,
      })
    },

    async deleteTag(payload: TagIdActionPayload): Promise<{ message: 'done' }> {
      const { tag_id } = tag_id_payload_schema.parse(payload)
      await repo.delete_tag(tag_id as TagID)
      return { message: 'done' }
    },

    async getTag(payload: TagIdActionPayload): Promise<RepoTag> {
      const { tag_id } = tag_id_payload_schema.parse(payload)
      return repo.get_tag(tag_id as TagID)
    },

    async tagnameHasDuplicate(tagname_list: string[]): Promise<boolean[]> {
      return repo.tagname_has_duplicate(z.array(z.string()).parse(tagname_list))
    },

    async getTagByName(tagname: string): Promise<RepoTag | null> {
      return repo.get_tag_by_name(z.string().parse(tagname))
    },

    async getTagIfNoexistsWillCreateIt(tagname: string): Promise<RepoTag> {
      return repo.get_tag_or_create(z.string().parse(tagname))
    },

    async updateTag(payload: UpdateTagActionPayload): Promise<{ message: 'done' }> {
      const parsed = update_tag_payload_schema.parse(payload)
      await repo.update_tag(parsed.id as TagID, {
        ...(parsed.data.alias === undefined ? {} : { alias: parsed.data.alias }),
        ...(parsed.data.title === undefined ? {} : { title: parsed.data.title }),
        ...(parsed.data.attributes === undefined
          ? {}
          : { attributes: parsed.data.attributes as TagAttributesPatch }),
      })
      return { message: 'done' }
    },

    async searchTag(find_tag_name: string): Promise<RepoTag[]> {
      return repo.search_tag(z.string().parse(find_tag_name))
    },

    async searchTagPage(payload: SearchTagPageActionPayload): Promise<{ tags: RepoTag[], has_more: boolean }> {
      const parsed = search_tag_page_payload_schema.parse(payload)
      return repo.search_tag_page(parsed)
    },

    async getQuickTags(): Promise<RepoTag[]> {
      return repo.get_quick_tags()
    },

    async getServerStatus(): Promise<{ tag_count: number, item_count: number }> {
      return repo.get_server_status()
    },

    async getStatus(payload?: GetStatusPayload): Promise<BlobStorageStatus> {
      const input = payload === undefined ? {} : get_status_payload_schema.parse(payload)
      if (input.skip_blocked === true) repo.blob_health.skip_blocked()
      return repo.blob_health.status()
    },

    // ------------------------------------------------------------------ tools
    async generateBookTexture(payload: GenerateBookTexturePayload): Promise<GenerateBookTextureResult> {
      return render_book_texture(repo, payload)
    },
  }
}

export type ActionRouteTable = ReturnType<typeof ActionRoute>

type ParamType<T> = T extends (arg: infer P) => any ? P : T

export type ActionName = keyof ActionRouteTable
export type ActionPayload<N extends ActionName> = ParamType<ActionRouteTable[N]>

// ------------------------------------------------------------------ app setup

/**
 * Actions that stay available while the repository is locked. Everything else
 * answers 423 (`repository is locked`) like the v2 API did.
 */
const LOCK_ALLOWED_ACTIONS: ReadonlySet<string> = new Set([
  'updateInLock',
  'migrateBulkPackInLock',
  'unlock',
  'getItems',
  'getStatus',
])

export function isV3ApiLikePath(pathname: string): boolean {
  return pathname === '/action' || pathname === '/backup' || isBlobApiLikePath(pathname)
}

export type ApiApp = Hono<{ Bindings: ApiBindings }>

export function createApi(repo: V3Repository, config?: V3ServerConfig): ApiApp {
  const app = new Hono<{ Bindings: ApiBindings }>()

  app.onError((error) => {
    if (error instanceof BlobStorageBlockedError) {
      return json_response(blob_blocked_response_body(error.fault), 503)
    }
    const status = error_status(error)
    if (status >= 500) console.error(error)
    return json_response({ message: error_message(error) }, status)
  })

  app.post('/backup', async c => {
    if (!config || !localBackupRequest(c.env?.incoming)) return c.json({ message: '仅允许本机备份 CLI' }, 403)
    return c.json(await onlineBackup(repo, config))
  })

  app.use('*', cors())

  app.route('/', createBlobRouter(repo))

  app.post('/action', async (c) => {
    const blocked_response = () => {
      const fault = repo.blob_health.current_fault()
      return fault === null
        ? c.json({ message: 'Blob 存储已封锁' }, 503)
        : json_response(blob_blocked_response_body(fault), 503)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      if (repo.blob_health.is_blocked()) return blocked_response()
      return c.json({ message: 'invalid action request body' }, 400)
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      if (repo.blob_health.is_blocked()) return blocked_response()
      return c.json({ message: 'invalid action request body' }, 400)
    }
    const request = body as Record<string, unknown>
    const action_name = request.action
    if (typeof action_name !== 'string' || action_name.length === 0) {
      if (repo.blob_health.is_blocked()) return blocked_response()
      return c.json({ message: 'invalid action request: missing action name' }, 400)
    }
    if (repo.blob_health.is_blocked() && action_name !== 'getStatus' && action_name !== 'unlock') {
      return blocked_response()
    }
    if (repo.is_locked() && !LOCK_ALLOWED_ACTIONS.has(action_name)) {
      return c.json({ message: 'repository is locked' }, 423)
    }

    const routes = ActionRoute(repo) as unknown as Record<string, (payload: unknown) => unknown>
    if (!Object.prototype.hasOwnProperty.call(routes, action_name)) {
      return c.json({ message: `unknown ACTION: ${action_name}` }, 400)
    }

    const release = admitRequest(repo, action_name, request.payload)
    if (!release) return c.json({ message: '仓库正在备份' }, 423)
    try {
      const result = await routes[action_name](request.payload)
      return json_response(publicActionResult(result))
    } catch (error) {
      if (error instanceof BlobStorageBlockedError) {
        return json_response(blob_blocked_response_body(error.fault), 503)
      }
      if (error instanceof ZodError) {
        return c.json({ message: format_zod_error(error) }, 400)
      }
      if (error instanceof ImageQueueFullError) {
        return c.json(
          { message: error_message(error) },
          429,
          { 'Retry-After': String(error.retryAfterSeconds) },
        )
      }
      if (error instanceof ImageWorkerUnavailableError) {
        return c.json({ message: error_message(error) }, 503)
      }
      return c.json({ message: error_message(error) }, error_status(error) === 409 ? 409 : 400)
    } finally { release() }
  })

  return app
}
