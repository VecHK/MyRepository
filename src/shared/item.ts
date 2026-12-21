import type { Attributes } from '../server/core/Attributes'

export type ItemID = number & { __TYPE__: 'ItemID' }
export type TagID = number & { __TYPE__: 'TagID' }

export const itemID = (id: number) => id as ItemID
export const tagID = (id: number) => id as TagID

export type ItemRole = 'entity' | 'image' | 'file'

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
 */
export type Item = {
  id: ItemID
  role: ItemRole
  kind: string | null
  title: string
  attributes: Attributes
  tags: TagID[]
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

export type ItemView = Item

export type RepoTag = {
  id: TagID
  name: string
  attributes: Attributes
}

export type EntityAddInput = {
  role: 'entity'
  kind: string
  title: string
  attributes?: Attributes
  tags?: TagID[]
  release_date?: string | null
  children?: ItemID[]
}

export type FileAddInput = {
  role: 'image' | 'file'
  blob_id: string
  title: string
  attributes?: Attributes
  tags?: TagID[]
  release_date?: string | null
}

export type ItemAddInput = EntityAddInput | FileAddInput

export type ItemPatch = {
  title?: string
  attributes?: Attributes
  tags?: TagID[]
  release_date?: string | null
  children?: ItemID[]
}

export type DateString = string

export type Item_raw = Omit<Item, 'release_date' | 'create_date' | 'update_date'> & {
  release_date: DateString | null
  create_date: DateString
  update_date: DateString
}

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
  }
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
