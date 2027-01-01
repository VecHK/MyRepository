import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fsp from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { parseBlobId } from '../../shared/blob-id'
import { BlobGc } from '../gc/controller'
import { isDocumentRole, isItemKind, type DocumentTree, type ItemText } from '../../shared/item'
import {
  ROOT_TAG, VISIBLE_ITEM_SQL, document_slot, get_document_tree,
  move_document_node, get_item_text, update_item_text,
} from './documents'
import { MAX_DATE_MS, VIEWED_AT, type Attributes, type TagAttributes } from '../../shared/attributes'
import type { FilterGroup, ItemSortField } from '../../shared/filter'
import { listing_ids } from './listing-sql'
import type {
  BlobMeta,
  Item as ItemView,
  ItemAddInput,
  ItemAddWithDatesInput,
  ItemCover,
  ItemID,
  ItemPatch,
  ItemRole,
} from '../../shared/item'
import type { ContentItemView, TagID, TagItemView } from '../../shared/item'
import type { Tag } from '../../shared/tag'
import {
  sortQuickTags,
  type TagAttributesPatch,
  type TagUserAttributes,
} from '../../shared/quick-tags'
import {
  steps_are_tag_only,
  type BulkStep,
} from '../../shared/bulk-transform-steps'
import {
  apply_tag_attributes_patch,
  parse_tag_attributes_patch,
  parse_tag_user_attributes,
} from '../tag-attributes'
import type { V3Database } from '../db'
import { check_v3_database, with_v3_transaction } from '../db'
import { bindRepositoryOptionsAlias, bytesToUuid, uuidToBytes, validateAlias } from '../item-identity'
import { blob_metadata_for_file, blob_metadata_for_path, sha256_stream } from '../blobs'
import { BlobStore, type BlobStorageConfig, prepare_blob_storage, SOURCE_PURPOSE } from '../blob-store'
import { BlobService } from '../blob-service'
import { BlobHealth } from '../blob-health'
import { EMPTY_BLOB_PACK_CONFIG, type BlobPackConfig } from '../pack/config'
import { open_v3_storage } from '../storage'
import { acquireStorageLock, type StorageLock } from '../storage-lock'
import { ensure_image_thumbnail, V3_THUMBNAIL_SIZES, type V3ThumbnailSize } from '../thumbnails'
import type { ImageService } from '../image-processing/types'
import {
  compile_bulk_transform_would_change_sql,
  compile_filter_groups_sql,
} from './filter-sql'

const DEFAULT_TAG_SEARCH_LIMIT = 30
const TAG_SEARCH_PAGE_SIZE = 100

type ItemRow = {
  id: number
  global_id: Uint8Array
  alias: string | null
  role: ItemRole
  kind: string | null
  title: string
  attributes: string
  parent_id: number | null
  order_index: number | null
  blob_id: string | null
  release_date: number | null
  create_date: number
  update_date: number
  blob_size: number | null
  blob_mime: string | null
  blob_width: number | null
  blob_height: number | null
}

type InternalItemPatch = {
  alias?: string | null
  title?: string
  kind?: string
  attributes?: Attributes | TagAttributesPatch
  tags?: TagID[]
  release_date?: string | null
  children?: ItemID[]
}


export type ListingAdvancedPayload = {
  sort_by?: ItemSortField
  after_id?: ItemID
  desc?: boolean
  limit: number
  filter_groups: FilterGroup[]
}

export type ListingAdvancedIdsPayload = ListingAdvancedPayload & {
  steps?: BulkStep[]
}

export type UploadBlobInput = {
  bytes: Uint8Array
  filename: string
  /** Destination purpose; omitted means source. */
  purpose?: string
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ')
}

// SQLite limits the number of bound variables in one statement. Queries built
// for getItems expand one placeholder per ID, including the child and tag
// lookups in build_item_views, so each chunk must finish the whole read path.
const GET_ITEMS_QUERY_CHUNK_SIZE = 16_384

function parse_attributes(text: string): Attributes {
  const value = JSON.parse(text) as unknown
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('attributes 必须是 JSON object')
  }
  return value as Attributes
}

function normalize_tag_name_key(name: string): string {
  return name.toLowerCase()
}

type ItemInsertDates = {
  release_ms: number | null
  create_ms: number
  update_ms: number
}

function parse_item_date(value: string, field: string): number {
  if (typeof value !== 'string') throw new Error(`${field} 非法`)
  const ms = Date.parse(value)
  if (!Number.isSafeInteger(ms) || Math.abs(ms) > MAX_DATE_MS) throw new Error(`${field} 非法`)
  return ms
}

/**
 * The v3 repository/runtime. It owns one DatabaseSync connection. Methods are
 * async because callers will move to a worker later; the SQLite calls inside
 * are synchronously executed on the current thread in this phase.
 */
export class V3Repository {
  readonly db: V3Database
  readonly storage_path: string
  readonly blob_store: BlobStore
  readonly blob_health: BlobHealth
  readonly blobs: BlobService
  readonly pack_config: BlobPackConfig
  readonly image_service: ImageService
  readonly gc = new BlobGc(this)
  private lock_state = false

  constructor(
    db: V3Database,
    storage_path: string,
    blob_storage: BlobStorageConfig,
    image_service: ImageService,
    blob_pack: BlobPackConfig = EMPTY_BLOB_PACK_CONFIG,
    private readonly storageLock?: StorageLock,
  ) {
    this.db = db
    this.storage_path = storage_path
    this.blob_store = new BlobStore(blob_storage, storageLock)
    this.pack_config = blob_pack
    this.blob_health = new BlobHealth(db, storage_path)
    this.blobs = new BlobService(db, this.blob_store, blob_pack, this.blob_health)
    this.image_service = image_service
  }

  close(): void {
    this.db.close()
    this.storageLock?.release()
  }

  is_locked(): boolean {
    return this.lock_state
  }

  // ------------------------------------------------------------------ reads

  private query_item_rows(ids: readonly number[]): ItemRow[] {
    if (ids.length === 0) return []
    const rows = this.db.prepare(`
      SELECT
        i.id AS id, i.global_id, i.alias, i.role AS role, i.kind AS kind, i.title AS title,
        i.attributes AS attributes, i.parent_id AS parent_id,
        i.order_index AS order_index, i.blob_id AS blob_id,
        i.release_date AS release_date, i.create_date AS create_date,
        i.update_date AS update_date,
        b.size AS blob_size, b.mime AS blob_mime, b.width AS blob_width,
        b.height AS blob_height
      FROM items i
      LEFT JOIN blobs b ON b.id = i.blob_id
      WHERE i.id IN (${placeholders(ids.length)})
    `).all(...ids) as ItemRow[]
    const by_id = new Map(rows.map(row => [row.id, row]))
    return ids.map(id => {
      const row = by_id.get(id)
      if (row === undefined) {
        throw new Error(`getItem: Item(id=${id}) not found`)
      }
      return row
    })
  }

  private children_by_parent(ids: readonly number[]): Map<number, number[]> {
    const map = new Map<number, number[]>()
    if (ids.length === 0) return map
    const rows = this.db.prepare(`
      SELECT id, parent_id FROM items
      WHERE parent_id IN (${placeholders(ids.length)})
      ORDER BY parent_id, order_index, id
    `).all(...ids) as Array<{ id: number, parent_id: number }>
    for (const row of rows) {
      const list = map.get(row.parent_id)
      if (list === undefined) map.set(row.parent_id, [row.id])
      else list.push(row.id)
    }
    return map
  }

  private tags_by_item(ids: readonly number[]): Map<number, TagID[]> {
    const map = new Map<number, TagID[]>()
    if (ids.length === 0) return map
    const rows = this.db.prepare(`
      SELECT item_id, tag_id FROM item_tags
      WHERE item_id IN (${placeholders(ids.length)})
      ORDER BY item_id, position
    `).all(...ids) as Array<{ item_id: number, tag_id: number }>
    for (const row of rows) {
      const list = map.get(row.item_id)
      if (list === undefined) map.set(row.item_id, [row.tag_id as TagID])
      else list.push(row.tag_id as TagID)
    }
    return map
  }

  private find_first_image_descendant(root_id: number): number | null {
    const statement = this.db.prepare(`
      SELECT id, role FROM items WHERE parent_id = ?
      ORDER BY order_index, id
    `)
    const stack = [root_id]
    const seen = new Set<number>()
    while (stack.length > 0) {
      const id = stack.pop() as number
      if (seen.has(id)) continue
      seen.add(id)
      const row = this.db.prepare('SELECT id, role FROM items WHERE id = ?').get(id) as { id: number, role: ItemRole } | undefined
      if (row === undefined) return null
      if (row.role === 'image') return row.id
      if (row.role !== 'entity') continue
      const children = statement.all(id) as Array<{ id: number, role: ItemRole }>
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push(children[i].id)
      }
    }
    return null
  }

  private async build_item_views(
    rows: readonly ItemRow[],
    options: { allow_missing_cover?: boolean; existing_covers_only?: boolean } = {},
  ): Promise<ItemView[]> {
    const ids = rows.map(row => row.id)
    const children_map = this.children_by_parent(ids)
    const tags_map = this.tags_by_item(ids)

    const cover_image_ids = new Map<number, number | null>()
    for (const row of rows) {
      cover_image_ids.set(
        row.id,
        row.role === 'image' ? row.id : row.role === 'entity' ? this.find_first_image_descendant(row.id) : null,
      )
    }

    const covers = new Map<number, ItemCover | null>()
    const existing = options.existing_covers_only && this.db.prepare(
      'SELECT image_id,blob_id,width,height FROM item_thumbnails WHERE image_id=? AND size=384',
    )
    await Promise.all([...new Set([...cover_image_ids.values()].filter((id): id is number => id !== null))].map(async image_id => {
      if (existing) {
        covers.set(image_id, existing.get(image_id) as ItemCover | undefined ?? null)
        return
      }
      try {
        const cover = await ensure_image_thumbnail(
          this.db,
          this.blobs,
          this.image_service,
          image_id,
          384,
        )
        covers.set(image_id, cover)
      } catch (error) {
        if (!options.allow_missing_cover) throw error
        // Return the committed Item (including its ID) even if opening the
        // source latched a Pack fault. The latch still gates later requests.
        console.warn(`Item(id=${ids[0]}) 已提交，封面不可用: image_id=${image_id}`, error)
        covers.set(image_id, null)
      }
    }))

    return rows.map((row): ItemView => {
      const blob: BlobMeta | null = row.blob_id === null
        ? null
        : {
          id: row.blob_id,
          size: row.blob_size as number,
          mime: row.blob_mime as string,
          width: row.blob_width,
          height: row.blob_height,
        }
      const image_id = cover_image_ids.get(row.id) ?? null
      const attributes = parse_attributes(row.attributes)
      const base = {
        id: row.id as ItemID,
        global_id: bytesToUuid(row.global_id),
        alias: row.alias,
        title: row.title,
        release_date: row.release_date === null ? null : new Date(row.release_date),
        create_date: new Date(row.create_date),
        update_date: new Date(row.update_date),
      }

      if (row.role === 'tag') {
        // Tag Items are a flat vocabulary: no tags, no tree, no blob/cover.
        // DB constraints guarantee these values; returning no `tags` key is
        // both a runtime and a TypeScript-level promise.
        return {
          ...base,
          role: 'tag',
          kind: null,
          attributes: attributes as TagAttributes,
          parent_id: null,
          order_index: null,
          blob_id: null,
          children: [],
          blob: null,
          cover: null,
        } satisfies TagItemView
      }

      return {
        ...base,
        role: row.role,
        kind: row.kind,
        attributes,
        tags: tags_map.get(row.id) ?? [],
        parent_id: row.parent_id as ItemID | null,
        order_index: row.order_index,
        blob_id: row.blob_id,
        children: (children_map.get(row.id) ?? []) as ItemID[],
        blob,
        cover: image_id === null ? null : covers.get(image_id) ?? null,
      } satisfies ContentItemView
    })
  }

  async get_item(item_id: ItemID): Promise<ItemView> {
    const [item] = await this.get_items([item_id])
    return item
  }

  async bulk_preview_items(ids: readonly ItemID[]): Promise<ItemView[]> {
    return this.build_item_views(this.query_item_rows(ids), { existing_covers_only: true })
  }

  async get_item_by_alias(alias: string): Promise<ItemView | null> {
    const row = this.db.prepare('SELECT id FROM items WHERE alias = ?').get(validateAlias(alias, true))
    return row ? this.get_item(row.id as ItemID) : null
  }

  async get_item_by_global_id(global_id: string): Promise<ItemView | null> {
    const row = this.db.prepare('SELECT id FROM items WHERE global_id = ?').get(uuidToBytes(global_id))
    return row ? this.get_item(row.id as ItemID) : null
  }

  async ensure_repository_options_alias(item_id: ItemID): Promise<ItemView> {
    with_v3_transaction(this.db, () => bindRepositoryOptionsAlias(this.db, item_id))
    return this.get_item_after_write(item_id)
  }

  /**
   * Mutations have already committed when their response view is assembled.
   * A thumbnail that cannot be generated right now must not turn that success
   * into a retryable 429/503, which could duplicate the mutation. The missing
   * cover stays null and a later read can lazily generate it.
   */
  private async get_item_after_write(item_id: ItemID): Promise<ItemView> {
    const rows = this.query_item_rows([item_id])
    const [item] = await this.build_item_views(rows, { allow_missing_cover: true })
    return item
  }

  async get_items(ids: readonly ItemID[]): Promise<ItemView[]> {
    const views: ItemView[] = []
    for (let offset = 0; offset < ids.length; offset += GET_ITEMS_QUERY_CHUNK_SIZE) {
      const chunk = ids.slice(offset, offset + GET_ITEMS_QUERY_CHUNK_SIZE)
      const chunk_views = await this.build_item_views(this.query_item_rows(chunk))
      views.push(...chunk_views)
    }
    return views
  }

  private async get_item_views_for_ids(ids: readonly number[]): Promise<ItemView[]> {
    const rows = this.query_item_rows(ids)
    return this.build_item_views(rows)
  }

  // --------------------------------------------------------------- SQL list

  private row_ids_for_listing(payload: ListingAdvancedPayload, extra?: { sql: string, params: unknown[] }): number[] {
    const filter = payload.filter_groups.length === 0
      ? { sql: '1', params: [] as unknown[] }
      : compile_filter_groups_sql(payload.filter_groups)
    let where = `items.role <> 'tag' AND ${VISIBLE_ITEM_SQL} AND (${filter.sql})`
    const params: unknown[] = [...filter.params]
    if (extra !== undefined) {
      where = `(${where}) AND (${extra.sql})`
      params.push(...extra.params)
    }

    return listing_ids(this.db, { sql: where, params }, payload)
  }

  async filter_list(payload: { ids: ItemID[], filter_groups: FilterGroup[] }): Promise<ItemView[]> {
    if (payload.ids.length === 0) return []
    const filter = payload.filter_groups.length === 0
      ? { sql: '1', params: [] as unknown[] }
      : compile_filter_groups_sql(payload.filter_groups)
    const rows = this.db.prepare(`
      SELECT id FROM items
      WHERE id IN (${placeholders(payload.ids.length)}) AND ${VISIBLE_ITEM_SQL} AND (${filter.sql})
    `).all(...payload.ids as any[], ...filter.params as any[]) as Array<{ id: number }>
    const allowed = new Set(rows.map(row => row.id))
    const matched = payload.ids.filter(id => allowed.has(id as number))
    const unique = [...new Set(matched)]
    const views = await this.get_item_views_for_ids(unique)
    const by_id = new Map(views.map(view => [view.id, view]))
    return matched.map(id => by_id.get(id) as ItemView)
  }

  async listing_item_advanced(payload: ListingAdvancedPayload): Promise<ItemView[]> {
    const ids = this.row_ids_for_listing(payload)
    return this.get_item_views_for_ids(ids)
  }

  async listing_item_advanced_ids(payload: ListingAdvancedIdsPayload): Promise<ItemID[]> {
    if (payload.steps === undefined) {
      return this.row_ids_for_listing(payload) as ItemID[]
    }
    if (!steps_are_tag_only(payload.steps)) {
      throw new Error('含字段修改或 JS 表达式的步骤只能在浏览器计算，不能由服务端筛选')
    }
    const step_cond = compile_bulk_transform_would_change_sql(payload.steps)
    const { steps: _steps, ...base_payload } = payload
    return this.row_ids_for_listing(base_payload, step_cond) as ItemID[]
  }

  get_document_tree(): DocumentTree {
    return get_document_tree(this.db)
  }

  async move_document_node(id: ItemID, parent_id: ItemID): Promise<ItemView> {
    move_document_node(this.db, id, parent_id)
    return this.get_item_after_write(id)
  }

  get_item_text(id: ItemID): ItemText {
    return get_item_text(this.db, id)
  }

  update_item_text(id: ItemID, text: ItemText): string {
    return update_item_text(this.db, id, text)
  }

  // ------------------------------------------------------------------ writes

  private replace_item_tags(item_id: number, tags: readonly TagID[]): void {
    const source = this.db.prepare('SELECT role FROM items WHERE id = ?').get(item_id) as { role: ItemRole } | undefined
    if (source === undefined) throw new Error(`Item(id=${item_id}) not found`)
    if (source.role === 'tag') throw new Error('a tag item cannot carry tags')

    this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(item_id)
    const insert = this.db.prepare('INSERT INTO item_tags(item_id, tag_id, position) VALUES (?, ?, ?)')
    const unique = [...new Set(tags)]
    for (let i = 0; i < unique.length; i += 1) {
      const target = this.db.prepare('SELECT role FROM items WHERE id = ?').get(unique[i] as number) as { role: ItemRole } | undefined
      if (target === undefined) throw new Error(`tag(id=${unique[i]}) not found`)
      if (target.role !== 'tag') throw new Error(`Item(id=${unique[i]}) is not a tag item`)
      insert.run(item_id, unique[i] as number, i)
    }
  }

  private assert_tag_title_available(title: string, exclude_id?: number): void {
    if (title.length === 0) throw new Error("can't set empty tagname")
    const row = this.db.prepare(`
      SELECT id FROM items
      WHERE role = 'tag' AND name_key = ? AND id <> ?
      LIMIT 1
    `).get(normalize_tag_name_key(title), exclude_id ?? -1) as { id: number } | undefined
    if (row !== undefined) throw new Error(`duplicate tag name: ${title}`)
  }

  private write_item_children(item_id: number, children: readonly ItemID[], touch_date: boolean): void {
    const parent = this.db.prepare('SELECT role FROM items WHERE id = ?').get(item_id) as { role: ItemRole } | undefined
    if (parent === undefined) throw new Error(`updateItem: Item(id=${item_id}) not found`)
    if (parent.role !== 'entity') throw new Error('只有 entity 可以有 children')
    const unique = [...new Set(children)]
    if (unique.length !== children.length) throw new Error('children 不能重复')
    if (unique.includes(item_id as ItemID)) throw new Error('updateItemOriginal: 子项目不能包括自己')
    for (const child_id of unique) {
      const child = this.db.prepare('SELECT role FROM items WHERE id = ?').get(child_id as number) as { role: ItemRole } | undefined
      if (child === undefined) {
        throw new Error(`子Item(id=${child_id})不存在`)
      }
      if (child.role === 'tag') {
        throw new Error(`tag Item(id=${child_id}) 不能作为 children`)
      }
      if (isDocumentRole(child.role)) throw new Error('目录和文档只能放在文档目录中')
    }

    const now = Date.now()
    // The unique (parent_id, order_index) index is checked per statement, so
    // reordering/re-adding siblings in place would collide with a slot that is
    // still held by another sibling. Release every slot of this parent first;
    // removed children stay detached and the loop below assigns the final
    // parent_id/order_index values.
    this.db.prepare(`
      UPDATE items SET parent_id = NULL, order_index = NULL${touch_date ? ', update_date = ?' : ''} WHERE parent_id = ?
    `).run(...(touch_date ? [now, item_id] : [item_id]))
    const update_child = this.db.prepare(`
      UPDATE items SET parent_id = ?, order_index = ?${touch_date ? ', update_date = ?' : ''} WHERE id = ?
    `)
    for (let i = 0; i < unique.length; i += 1) {
      const child_id = unique[i] as number
      // Reject moving an ancestor under its descendant (cycle).
      let cursor: number | null = item_id
      const seen = new Set<number>()
      while (cursor !== null) {
        if (cursor === child_id) throw new Error('Item 树存在循环，不能设置 children')
        if (seen.has(cursor)) break
        seen.add(cursor)
        const p = this.db.prepare('SELECT parent_id FROM items WHERE id = ?').get(cursor) as { parent_id: number | null } | undefined
        cursor = p?.parent_id ?? null
      }
      if (touch_date) update_child.run(item_id, i, now, child_id)
      else update_child.run(item_id, i, child_id)
    }
  }

  private async insert_item(
    payload: ItemAddInput,
    dates: ItemInsertDates,
    preserve_related_dates: boolean,
  ): Promise<ItemView> {
    if ('global_id' in payload || 'id' in payload) throw new Error('不能指定 Item 身份')
    const alias = payload.alias == null ? null : validateAlias(payload.alias)
    const { release_ms, create_ms, update_ms } = dates
    const touch_related_dates = !preserve_related_dates

    const item_id = with_v3_transaction(this.db, () => {
      let new_id: number
      if (payload.role === 'tag') {
        const raw_payload = payload as unknown as Record<string, unknown>
        if ('tags' in raw_payload && raw_payload.tags !== undefined) {
          throw new Error('a tag item cannot carry tags')
        }
        if ('children' in raw_payload && raw_payload.children !== undefined) {
          throw new Error('a tag item cannot have children')
        }
        if ('blob_id' in raw_payload && raw_payload.blob_id !== undefined) {
          throw new Error('a tag item cannot have a blob')
        }
        if ('kind' in raw_payload && raw_payload.kind !== undefined) {
          throw new Error('a tag item cannot have a kind')
        }
        if (normalize_tag_name_key(payload.title) === ROOT_TAG) throw new Error('文档根目录标签为系统保留名称')
        this.assert_tag_title_available(payload.title)
        const user_attributes = parse_tag_user_attributes(payload.attributes ?? {})
        const attributes = {
          ...user_attributes,
          reference_count: 0,
        }
        new_id = Number(this.db.prepare(`
          INSERT INTO items(alias, role, title, name_key, attributes, release_date, create_date, update_date)
          VALUES (?, 'tag', ?, ?, ?, ?, ?, ?)
        `).run(alias, payload.title, normalize_tag_name_key(payload.title), JSON.stringify(attributes),
          release_ms, create_ms, update_ms).lastInsertRowid)
      } else if (payload.role === 'entity') {
        if (typeof payload.kind !== 'string' || payload.kind.length === 0) {
          throw new Error('entity 必须带 kind')
        }
        new_id = Number(this.db.prepare(`
          INSERT INTO items(alias, role, kind, title, attributes, release_date, create_date, update_date)
          VALUES (?, 'entity', ?, ?, ?, ?, ?, ?)
        `).run(alias, payload.kind, payload.title, JSON.stringify(payload.attributes ?? {}),
          release_ms, create_ms, update_ms).lastInsertRowid)
        this.replace_item_tags(new_id, payload.tags ?? [])
        if (payload.kind === 'repository-options' && alias === null) bindRepositoryOptionsAlias(this.db)
        if ((payload.children ?? []).length > 0) {
          this.write_item_children(new_id, payload.children ?? [], touch_related_dates)
        }
      } else if ('parent_id' in payload && isDocumentRole(payload.role)) {
        if (!payload.title.trim()) throw new Error('文档或目录标题不能为空')
        const slot = document_slot(this.db, payload.parent_id)
        new_id = Number(this.db.prepare(`
          INSERT INTO items(alias, role, title, attributes, parent_id, order_index, release_date, create_date, update_date)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(alias, payload.role, payload.title.trim(), JSON.stringify(payload.attributes ?? {}),
          payload.parent_id, slot, release_ms, create_ms, update_ms).lastInsertRowid)
        if (payload.role === 'doc') {
          this.db.prepare('INSERT INTO item_texts(item_id, revision) VALUES (?, ?)').run(new_id, randomUUID())
        }
        this.replace_item_tags(new_id, payload.tags ?? [])
        if (touch_related_dates) {
          this.db.prepare('UPDATE items SET update_date = ? WHERE id = ?').run(create_ms, payload.parent_id)
        }
      } else {
        if (!('blob_id' in payload) || typeof payload.blob_id !== 'string' || payload.blob_id.length === 0) {
          throw new Error('file/image 必须带 blob_id')
        }
        const blob = this.db.prepare('SELECT id, mime, width, height FROM blobs WHERE id = ?').get(payload.blob_id) as
          { id: string, mime: string, width: number | null, height: number | null } | undefined
        if (blob === undefined) throw new Error(`blob 不存在: ${payload.blob_id}`)
        if (payload.role === 'image' && (!blob.mime.startsWith('image/') || blob.width === null || blob.height === null)) {
          throw new Error('image Item 需要带尺寸的 image blob')
        }
        new_id = Number(this.db.prepare(`
          INSERT INTO items(alias, role, title, attributes, blob_id, release_date, create_date, update_date)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(alias, payload.role, payload.title, JSON.stringify(payload.attributes ?? {}), payload.blob_id,
          release_ms, create_ms, update_ms).lastInsertRowid)
        this.replace_item_tags(new_id, payload.tags ?? [])
      }
      return new_id as ItemID
    })
    return this.get_item_after_write(item_id)
  }

  async add_item(payload: ItemAddInput): Promise<ItemView> {
    const now = Date.now()
    const release_ms = payload.release_date === undefined
      ? null
      : payload.release_date === null
        ? null
        : Date.parse(payload.release_date)
    if (release_ms !== null && Number.isNaN(release_ms)) throw new Error('release_date 非法')
    return this.insert_item(payload, { release_ms, create_ms: now, update_ms: now }, false)
  }

  async add_item_with_dates(payload: ItemAddWithDatesInput): Promise<ItemView> {
    const dates: ItemInsertDates = {
      release_ms: payload.release_date === null
        ? null
        : parse_item_date(payload.release_date, 'release_date'),
      create_ms: parse_item_date(payload.create_date, 'create_date'),
      update_ms: parse_item_date(payload.update_date, 'update_date'),
    }
    return this.insert_item(payload, dates, true)
  }

  private update_item_internal(
    id: ItemID,
    patch: InternalItemPatch,
    touch_date: boolean,
    tag_attributes_mode: 'forbid' | 'patch' = 'forbid',
  ): void {
    const before = this.db.prepare('SELECT * FROM items WHERE id = ?').get(id as number) as ItemRow | undefined
    if (before === undefined) throw new Error(`updateItem: Item(id=${id}) not found`)
    const allowed = new Set(['alias', 'title', 'kind', 'attributes', 'tags', 'release_date', 'children'])
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) throw new Error(`updateItem: 不支持修改字段 ${key}`)
    }
    const is_tag = before.role === 'tag'
    if (before.role === 'dir' && before.parent_id === null) throw new Error('无法修改文档根目录')
    if (patch.kind !== undefined) {
      if (before.role !== 'entity') throw new Error('只有 entity 可以设置 kind')
      if (!isItemKind(patch.kind)) {
        throw new Error('kind 必须是小写 slug（1–64 个字符，仅 a-z、0-9、.、_、-）')
      }
    }
    if (isDocumentRole(before.role) && patch.title?.trim() === '') throw new Error('文档或目录标题不能为空')
    if (is_tag && (normalize_tag_name_key(before.title) === ROOT_TAG ||
        (patch.title !== undefined && normalize_tag_name_key(patch.title) === ROOT_TAG))) {
      throw new Error('文档根目录标签为系统保留名称')
    }
    if (is_tag && 'tags' in patch && patch.tags !== undefined) {
      throw new Error('a tag item cannot carry tags')
    }
    if (is_tag && 'children' in patch && patch.children !== undefined) {
      throw new Error('a tag item cannot have children')
    }
    if (is_tag && patch.attributes !== undefined && tag_attributes_mode !== 'patch') {
      throw new Error('role=tag 的 attributes 只能通过 updateTag 修改')
    }
    if (is_tag && patch.title !== undefined) {
      if (patch.title.length === 0) throw new Error("can't set empty tagname")
      this.assert_tag_title_available(patch.title, id as number)
    }

    const now = Date.now()
    const sets: string[] = []
    const params: unknown[] = []
    if (patch.alias !== undefined) {
      if (before.alias?.startsWith('sys/')) throw new Error('无法修改系统 alias')
      sets.push('alias = ?'); params.push(patch.alias === null ? null : validateAlias(patch.alias))
    }
    if (patch.title !== undefined) {
      sets.push('title = ?'); params.push(patch.title)
      if (is_tag) { sets.push('name_key = ?'); params.push(normalize_tag_name_key(patch.title)) }
    }
    if (patch.attributes !== undefined) {
      let next_attributes: Attributes = patch.attributes as Attributes
      // A delayed query/sidebar save must never re-enable a previous GC policy.
      if (before.kind === 'repository-options') {
        const existing = parse_attributes(before.attributes)
        next_attributes = { ...patch.attributes }
        if (existing.blob_gc !== undefined) next_attributes.blob_gc = existing.blob_gc
        else delete next_attributes.blob_gc
      }
      if (is_tag) {
        const current_attributes = parse_attributes(before.attributes)
        const attributes_patch = parse_tag_attributes_patch(patch.attributes)
        next_attributes = {
          ...apply_tag_attributes_patch(current_attributes, attributes_patch),
          reference_count: current_attributes.reference_count as number,
        }
      }
      sets.push('attributes = ?'); params.push(JSON.stringify(next_attributes))
    }
    if (patch.kind !== undefined) {
      sets.push('kind = ?'); params.push(patch.kind)
    }
    if (patch.release_date !== undefined) {
      let release_ms: number | null = null
      if (patch.release_date !== null) {
        release_ms = Date.parse(patch.release_date)
        if (Number.isNaN(release_ms)) throw new Error('release_date 非法')
      }
      sets.push('release_date = ?'); params.push(release_ms)
    }
    if (touch_date) { sets.push('update_date = ?'); params.push(now) }
    if (sets.length > 0) {
      this.db.prepare(`UPDATE items SET ${sets.join(', ')} WHERE id = ?`).run(...params as any[], id as number)
    }
    if (!is_tag && 'tags' in patch && patch.tags !== undefined) {
      this.replace_item_tags(id as number, patch.tags)
    }
    if (!is_tag && 'children' in patch && patch.children !== undefined) {
      this.write_item_children(id as number, patch.children, touch_date)
    }
  }

  async update_item(id: ItemID, patch: ItemPatch): Promise<void> {
    with_v3_transaction(this.db, () => this.update_item_internal(id, patch, true))
  }

  async set_item_viewed(id: ItemID, viewed: boolean, viewed_at?: number): Promise<ItemView> {
    if (viewed_at !== undefined && (!Number.isInteger(viewed_at) || Math.abs(viewed_at) > MAX_DATE_MS)) {
      throw new Error('viewed_at 非法')
    }
    with_v3_transaction(this.db, () => {
      const now = Date.now()
      const next_viewed_at = viewed_at ?? now
      const path = `$.${VIEWED_AT}`
      const result = viewed
        ? this.db.prepare(`
            UPDATE items SET attributes = json_set(attributes, ?, CAST(? AS INTEGER)), update_date = ?
            WHERE id = ? AND role = 'entity'
          `).run(path, next_viewed_at, now, id)
        : this.db.prepare(`
            UPDATE items SET attributes = json_remove(attributes, ?), update_date = ?
            WHERE id = ? AND role = 'entity'
          `).run(path, now, id)
      if (!result.changes) throw new Error('只能为 entity 设定已读时间')
    })
    return this.get_item_after_write(id)
  }

  private delete_tag_internal(id: TagID): void {
    const row = this.db.prepare('SELECT role, parent_id, name_key FROM items WHERE id = ?').get(id as number)
    if (row === undefined || row.role !== 'tag') throw new Error(`tag(id=${id}) not found`)
    if (row.name_key === ROOT_TAG) throw new Error('无法删除文档根目录标签')
    if (row.parent_id !== null) throw new Error(`tag(id=${id}) is not a top-level item`)

    const now = Date.now()
    this.db.prepare(`
      UPDATE items SET update_date = ? WHERE id IN (SELECT item_id FROM item_tags WHERE tag_id = ?)
    `).run(now, id as number)
    // No ON DELETE CASCADE on item_tags: deleting the relation rows explicitly
    // is what runs the reference_count decrement triggers.
    this.db.prepare('DELETE FROM item_tags WHERE tag_id = ?').run(id as number)
    this.db.prepare('DELETE FROM items WHERE id = ?').run(id as number)
  }

  async delete_item(id: ItemID): Promise<void> {
    with_v3_transaction(this.db, () => {
      const item = this.db.prepare('SELECT id, role, parent_id FROM items WHERE id = ?').get(id as number) as
        { id: number, role: ItemRole, parent_id: number | null } | undefined
      if (item === undefined) throw new Error(`removeItem: Item(id=${id}) not found`)
      if (item.role === 'tag') {
        this.delete_tag_internal(id as TagID)
        return
      }
      if (item.role === 'dir' && item.parent_id === null) throw new Error('无法删除文档根目录')
      if (item.parent_id !== null) throw new Error(`removeItem: Item(id=${id}) can't delete because these is a child item`)
      const child = this.db.prepare('SELECT id FROM items WHERE parent_id = ? LIMIT 1').get(id as number)
      if (child !== undefined) throw new Error(`removeItem: Item(id=${id}) can't delete because these parent item has childs`)
      this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(id as number)
      this.db.prepare('DELETE FROM items WHERE id = ?').run(id as number)
    })
  }

  async delete_item_recursive(id: ItemID): Promise<ItemID[]> {
    return with_v3_transaction(this.db, () => {
      const item = this.db.prepare('SELECT id, role, parent_id FROM items WHERE id = ?').get(id as number) as
        { id: number, role: ItemRole, parent_id: number | null } | undefined
      if (item === undefined) throw new Error(`removeItem: Item(id=${id}) not found`)
      if (item.role === 'dir' && item.parent_id === null) throw new Error('无法删除文档根目录')
      if (item.parent_id !== null) {
        if (!isDocumentRole(item.role)) throw new Error(`removeItem: Item(id=${id}) can't delete because these is a child item`)
        this.db.prepare('UPDATE items SET update_date = ? WHERE id = ?').run(Date.now(), item.parent_id)
      }
      if (item.role === 'tag') {
        this.delete_tag_internal(id as TagID)
        return [id]
      }
      const result: number[] = []
      const visit = (current: number) => {
        result.push(current)
        const children = this.db.prepare('SELECT id FROM items WHERE parent_id = ? ORDER BY order_index, id').all(current) as Array<{ id: number }>
        for (const child of children) visit(child.id)
      }
      visit(id as number)
      for (let i = result.length - 1; i >= 0; i -= 1) {
        this.db.prepare('DELETE FROM item_tags WHERE item_id = ?').run(result[i])
        this.db.prepare('DELETE FROM items WHERE id = ?').run(result[i])
      }
      return result as ItemID[]
    })
  }

  // -------------------------------------------------------------------- tags

  async new_tag(form: { title: string, alias?: string | null, attributes?: TagUserAttributes }): Promise<Tag> {
    if (typeof form.title !== 'string' || form.title.length === 0) throw new Error('can\'t set empty tagname')
    const item = await this.add_item({
      role: 'tag',
      title: form.title,
      alias: form.alias,
      ...(form.attributes === undefined ? {} : { attributes: form.attributes }),
    })
    if (item.role !== 'tag') throw new Error(`new tag did not produce a tag item: ${String(item.id)}`)
    return item
  }

  async get_tag(id: TagID): Promise<Tag> {
    const row = this.db.prepare('SELECT role FROM items WHERE id = ?').get(id as number) as { role: ItemRole } | undefined
    if (row === undefined || row.role !== 'tag') throw new Error(`tag(id=${id}) not found`)
    return await this.get_item(id) as Tag
  }

  async tagname_has_duplicate(names: readonly string[]): Promise<boolean[]> {
    const stmt = this.db.prepare(`
      SELECT id FROM items WHERE role = 'tag' AND name_key = ? LIMIT 1
    `)
    return names.map(name => stmt.get(normalize_tag_name_key(name)) !== undefined)
  }

  async get_tag_by_name(name: string): Promise<Tag | null> {
    const row = this.db.prepare(`
      SELECT id FROM items WHERE role = 'tag' AND name_key = ? LIMIT 1
    `).get(normalize_tag_name_key(name)) as { id: number } | undefined
    return row === undefined ? null : await this.get_tag(row.id as TagID)
  }

  async get_tag_or_create(name: string): Promise<Tag> {
    const found = await this.get_tag_by_name(name)
    if (found !== null) return found
    return this.new_tag({ title: name, attributes: {} })
  }

  async update_tag(id: TagID, data: { title?: string, alias?: string | null, attributes?: TagAttributesPatch }): Promise<void> {
    await this.get_tag(id)
    const patch: InternalItemPatch = {}
    if (data.alias !== undefined) patch.alias = data.alias
    if (data.title !== undefined) patch.title = data.title
    if (data.attributes !== undefined) patch.attributes = data.attributes
    with_v3_transaction(this.db, () => this.update_item_internal(id, patch, true, 'patch'))
  }

  async delete_tag(id: TagID): Promise<void> {
    with_v3_transaction(this.db, () => this.delete_tag_internal(id))
  }

  async search_tag(name: string): Promise<Tag[]> {
    const needle = normalize_tag_name_key(name)
    const rows = this.db.prepare(`
      SELECT id FROM items
      WHERE role = 'tag' AND instr(name_key, ?) > 0
      LIMIT ?
    `).all(needle, DEFAULT_TAG_SEARCH_LIMIT) as Array<{ id: number }>
    if (rows.length === 0) return []
    const items = await this.get_items(rows.map(row => row.id as TagID))
    return items as Tag[]
  }

  async search_tag_page(payload: { query: string, offset: number, limit: number }): Promise<{ tags: Tag[], has_more: boolean }> {
    const query = typeof payload?.query === 'string' ? payload.query : ''
    const offset = Number.isInteger(payload?.offset) && payload.offset >= 0 ? payload.offset : 0
    const limit = Number.isInteger(payload?.limit) && payload.limit > 0 ? Math.min(payload.limit, TAG_SEARCH_PAGE_SIZE) : TAG_SEARCH_PAGE_SIZE
    const needle = query.toLocaleLowerCase()
    const all = (this.db.prepare(`
      SELECT id, title FROM items WHERE role = 'tag'
    `).all() as Array<{ id: number, title: string }>)
      .filter(tag => tag.title.toLocaleLowerCase().includes(needle))
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-u-kn-true') || a.id - b.id)
    const page = all.slice(offset, offset + limit)
    const tags = page.length === 0
      ? []
      : await this.get_items(page.map(row => row.id as TagID)) as Tag[]
    return { tags, has_more: offset + page.length < all.length }
  }

  async get_quick_tags(): Promise<Tag[]> {
    const rows = this.db.prepare(`
      SELECT id FROM items WHERE role = 'tag'
    `).all() as Array<{ id: number }>
    if (rows.length === 0) return []
    return sortQuickTags(await this.get_items(rows.map(row => row.id as TagID)) as Tag[])
  }

  async get_server_status(): Promise<{ tag_count: number, item_count: number }> {
    const item_count = Number((this.db.prepare(`
      SELECT count(*) AS count FROM items WHERE role <> 'tag'
    `).get() as { count: number }).count)
    const tag_count = Number((this.db.prepare(`
      SELECT count(*) AS count FROM items WHERE role = 'tag'
    `).get() as { count: number }).count)
    return { tag_count, item_count }
  }

  // ------------------------------------------------------------------- locks

  lock(): void {
    if (this.lock_state) throw new Error('repository is already locked')
    this.lock_state = true
  }

  unlock(): void {
    if (!this.lock_state) throw new Error('repository is not locked')
    this.lock_state = false
  }

  async update_in_lock(id: ItemID, patch: ItemPatch): Promise<void> {
    if (!this.lock_state) throw new Error('repository is not locked')
    with_v3_transaction(this.db, () => this.update_item_internal(id, patch, false))
  }

  async update_item_in_lock(id: ItemID, patch: ItemPatch): Promise<void> {
    return this.update_in_lock(id, patch)
  }

  /**
   * Remove specific tag relations without replacing the Item's complete tag
   * list and without touching `update_date`. Unknown or unassociated TagIDs are
   * a no-op, so migration cleanup can safely retry this operation.
   */
  async remove_item_tags_without_update_date(
    id: ItemID,
    tag_ids: readonly TagID[],
  ): Promise<void> {
    with_v3_transaction(this.db, () => {
      const source = this.db.prepare(
        'SELECT role, parent_id FROM items WHERE id = ?',
      ).get(id as number)
      if (source === undefined) {
        throw new Error(`removeItemTagsWithoutUpdateDate: Item(id=${id}) not found`)
      }
      if (source.role === 'tag') {
        throw new Error('a tag item cannot carry tags')
      }
      if (source.role === 'dir' && source.parent_id === null) throw new Error('无法修改文档根目录')
      const unique = [...new Set(tag_ids)]
      if (unique.length === 0) {
        return
      }
      const placeholders = unique.map(() => '?').join(', ')
      this.db.prepare(
        `DELETE FROM item_tags WHERE item_id = ? AND tag_id IN (${placeholders})`,
      ).run(id as number, ...unique as number[])
    })
  }

  // ------------------------------------------------------------------- blobs

  async upload_blob(input: UploadBlobInput): Promise<BlobMeta> {
    if (input.bytes.byteLength === 0) throw new Error('不能上传空文件')
    const meta = await blob_metadata_for_file(input.bytes, input.filename)
    return this.blobs.write_bytes(input.bytes, meta, input.purpose ?? SOURCE_PURPOSE)
  }

  /**
   * Persist an HTTP upload staged into a temporary file. The multipart parser
   * hashes the file chunks as they arrive; this path never loads the whole file
   * into memory and the blob store publishes the staged file directly.
   */
  async upload_staged_blob(input: {
    file_path: string
    hash: string
    size: number
    filename: string
    purpose?: string
  }): Promise<BlobMeta> {
    const meta = await blob_metadata_for_path(input.file_path, input.filename)
    return this.blobs.write_staged_file(
      input.file_path,
      input.hash,
      meta,
      input.purpose ?? SOURCE_PURPOSE,
      input.size,
    )
  }

  /**
   * Import a file already present on this machine. The source remains owned by
   * its original repository; this process only reads it and publishes a
   * content-addressed Blob (hard-linking when the volumes match).
   */
  async import_local_blob(input: {
    file_path: string
    filename: string
    purpose?: string
  }): Promise<BlobMeta> {
    if (!isAbsolute(input.file_path)) throw new Error('本地文件路径必须是绝对路径')
    const source_path = await fsp.realpath(input.file_path)
    const before = await fsp.stat(source_path, { bigint: true })
    if (!before.isFile()) throw new Error(`本地路径不是普通文件: ${input.file_path}`)
    if (before.size === 0n) throw new Error('不能上传空文件')

    const hash = await sha256_stream(createReadStream(source_path))
    const meta = await blob_metadata_for_path(source_path, input.filename)
    const after = await fsp.stat(source_path, { bigint: true })
    if (
      !after.isFile()
      || after.size !== before.size
      || after.mtimeNs !== before.mtimeNs
      || after.ino !== before.ino
      || after.dev !== before.dev
    ) {
      throw new Error(`源文件在读取期间发生变化: ${input.file_path}`)
    }

    return this.blobs.write_staged_file(
      source_path,
      hash,
      meta,
      input.purpose ?? SOURCE_PURPOSE,
      Number(before.size),
    )
  }

  /** Persist bytes whose validated image metadata is already known by the producer. */
  async upload_generated_image(input: {
    bytes: Uint8Array
    mime: string
    width: number
    height: number
    purpose: string
  }): Promise<BlobMeta> {
    if (input.bytes.byteLength === 0) throw new Error('不能上传空文件')
    if (input.mime.length === 0) throw new Error('图片 MIME 不能为空')
    if (!Number.isInteger(input.width) || input.width <= 0 || !Number.isInteger(input.height) || input.height <= 0) {
      throw new Error('图片尺寸非法')
    }
    return this.blobs.write_bytes(input.bytes, {
      mime: input.mime,
      width: input.width,
      height: input.height,
    }, input.purpose)
  }

  async blob_exists(blob_id: string): Promise<boolean> {
    return this.blobs.exists(parseBlobId(blob_id) ?? '')
  }

  async resolve_blob_path(blob_id: string): Promise<string | null> {
    return this.blob_store.resolve_path(parseBlobId(blob_id) ?? '')
  }

  async open_blob(blob_id: string) {
    return this.blobs.open(parseBlobId(blob_id) ?? '')
  }

  async blob_image_source(blob_id: string) {
    return this.blobs.image_source(parseBlobId(blob_id) ?? '')
  }

  get_blob_meta(blob_id: string): BlobMeta | null {
    const row = this.db.prepare('SELECT id, size, mime, width, height FROM blobs WHERE id = ?').get(parseBlobId(blob_id)) as BlobMeta | undefined
    return row ?? null
  }

  async ensure_thumbnail(image_id: ItemID, size: V3ThumbnailSize = 384): Promise<ItemCover | null> {
    if (!V3_THUMBNAIL_SIZES.includes(size)) throw new Error('不支持的缩略图尺寸')
    return ensure_image_thumbnail(this.db, this.blobs, this.image_service, image_id as number, size)
  }

  check_integrity() {
    return check_v3_database(this.db)
  }
}

export async function open_v3_repository(
  storage_path: string,
  blob_storage: BlobStorageConfig,
  image_service: ImageService,
  blob_pack: BlobPackConfig = EMPTY_BLOB_PACK_CONFIG,
): Promise<V3Repository> {
  const lock = await acquireStorageLock(storage_path, blob_storage, 'serve')
  let db: V3Database | undefined
  try {
    db = open_v3_storage(storage_path)
    lock.lockRoot(storage_path, 'storage')
    await fsp.mkdir(blob_storage.blob_storage_path, { recursive: true })
    lock.lockRoot(blob_storage.blob_storage_path, 'blob-base')
    await prepare_blob_storage(blob_storage)
    lock.lockBlobRoots(blob_storage)
    return new V3Repository(db, storage_path, blob_storage, image_service, blob_pack, lock)
  } catch (error) {
    try { db?.close() } finally { lock.release() }
    throw error
  }
}
