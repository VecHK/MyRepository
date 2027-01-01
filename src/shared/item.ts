import type { Attributes } from './attributes'
import type { TagUserAttributes } from './quick-tags'

export type ItemID = number & { __TYPE__: 'ItemID' }
export type TagID = ItemID

export const itemID = (id: number) => id as ItemID
export const tagID = (id: number) => id as TagID

export type DocumentRole = 'dir' | 'doc'
export type ItemRole = 'entity' | 'image' | 'file' | 'tag' | DocumentRole
export type ContentItemRole = Exclude<ItemRole, 'tag'>

/** Mirrors the v3 SQLite `kind` CHECK and archive kind validation. */
export const ITEM_KIND_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/
export const ITEM_ALIAS_PATTERN = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/
export const DOCUMENT_ROOT_ALIAS = 'sys/document/root'
export const REPOSITORY_OPTIONS_ALIAS = 'sys/repository/options'

export function isItemKind(value: unknown): value is string {
  return typeof value === 'string' && ITEM_KIND_PATTERN.test(value)
}

export function isDocumentRole(role: ItemRole): role is DocumentRole {
  return role === 'dir' || role === 'doc'
}

export type DocumentNode = {
  id: ItemID
  role: DocumentRole
  title: string
  parent_id: ItemID
}

export type DocumentTree = { root_id: ItemID; nodes: DocumentNode[] }
export type ItemText = { content: string; revision: string }

export type BlobMeta = {
  id: string
  size: number
  mime: string
  width: number | null
  height: number | null
}

export type ItemCover = {
  image_id: ItemID
  blob_id: string
  width: number
  height: number
}

/**
 * The v3 read model. `children`, `blob` and `cover` are derived read views;
 * the database truth is items + item_tags + blobs + item_thumbnails.
 *
 * A Tag is an Item with role='tag'. It deliberately has no `tags` field:
 * tag Items cannot themselves be tagged (also enforced by DB triggers).
 */
export type ItemBase = {
  id: ItemID
  readonly global_id: string
  alias: string | null
  title: string
  attributes: Attributes
  parent_id: ItemID | null
  order_index: number | null
  blob_id: string | null
  release_date: Date | null
  create_date: Date
  update_date: Date
  children: ItemID[]
  blob: BlobMeta | null
  cover: ItemCover | null
}

export type ContentItemView = ItemBase & {
  role: ContentItemRole
  kind: string | null
  tags: TagID[]
}

export type TagItemView = Omit<ItemBase, 'attributes' | 'parent_id' | 'order_index' | 'blob_id' | 'children' | 'blob' | 'cover'> & {
  role: 'tag'
  kind: null
  attributes: import('./attributes').TagAttributes
  parent_id: null
  order_index: null
  blob_id: null
  children: []
  blob: null
  cover: null
  // A tag cannot reference any other tag: no tags field.
}

export type Item = ContentItemView | TagItemView
export type ItemView = Item

export type RepoTag = TagItemView

export function is_tag_item(item: Item): item is TagItemView {
  return item.role === 'tag'
}

export function item_tag_ids(item: Item | { tags?: TagID[] }): TagID[] {
  return 'tags' in item ? (item.tags ?? []) : []
}

export function with_item_tags(item: Item, tags: TagID[]): ContentItemView {
  if (item.role === 'tag') throw new Error('a tag item cannot carry tags')
  return { ...item, tags }
}

export type EntityAddInput = {
  role: 'entity'
  alias?: string | null
  kind: string
  title: string
  attributes?: Attributes
  tags?: TagID[]
  release_date?: string | null
  children?: ItemID[]
}

export type FileAddInput = {
  role: 'image' | 'file'
  alias?: string | null
  blob_id: string
  title: string
  attributes?: Attributes
  tags?: TagID[]
  release_date?: string | null
}

export type TagAddInput = {
  role: 'tag'
  alias?: string | null
  title: string
  attributes?: TagUserAttributes
  release_date?: string | null
}

export type DocumentAddInput = {
  role: DocumentRole
  alias?: string | null
  parent_id: ItemID
  title: string
  tags?: TagID[]
  attributes?: Attributes
  release_date?: string | null
}

export type ItemAddInput = EntityAddInput | FileAddInput | TagAddInput | DocumentAddInput

type WithRequiredItemDates<T> = T extends unknown
  ? Omit<T, 'release_date'> & {
    release_date: string | null
    create_date: string
    update_date: string
  }
  : never

/** Migration input: same role payloads as addItem, with explicit Item dates. */
export type ItemAddWithDatesInput = WithRequiredItemDates<ItemAddInput>

export type ContentItemPatch = {
  alias?: string | null
  title?: string
  kind?: string
  attributes?: Attributes
  tags?: TagID[]
  release_date?: string | null
  children?: ItemID[]
}

export type TagItemPatch = {
  alias?: string | null
  title?: string
  release_date?: string | null
}

export type ItemPatch = ContentItemPatch | TagItemPatch

export type DateString = string

type WithRawDates<T> = Omit<T, 'release_date' | 'create_date' | 'update_date'> & {
  release_date: DateString | null
  create_date: DateString
  update_date: DateString
}

export type Item_raw = WithRawDates<ContentItemView> | WithRawDates<TagItemView>

function normalize_item(value: Omit<Item, 'release_date' | 'create_date' | 'update_date'> & {
  release_date: Date | string | null
  create_date: Date | string
  update_date: Date | string
}): Item {
  return {
    ...value,
    release_date: value.release_date === null
      ? null
      : value.release_date instanceof Date
        ? value.release_date
        : new Date(value.release_date),
    create_date: value.create_date instanceof Date
      ? value.create_date
      : new Date(value.create_date),
    update_date: value.update_date instanceof Date
      ? value.update_date
      : new Date(value.update_date),
  } as Item
}

export function parseRawItem(value: Item | Item_raw): Item {
  return normalize_item(value as any)
}

export function parseRawItems(values: ReadonlyArray<Item | Item_raw>): Item[] {
  return values.map(parseRawItem)
}

export function item_role_of_file_mime(mime: string): 'image' | 'file' {
  return mime.startsWith('image/') ? 'image' : 'file'
}

export function blobIdUrlPath(id: string): string {
  return `blobs/${encodeURIComponent(id)}`
}
