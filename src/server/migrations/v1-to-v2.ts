import type { Attributes } from '../../shared/attributes'
import type { V3Database } from '../db'
import { V3_SCHEMA_SQL, V3_SCHEMA_VERSION } from '../schema'
import {
  collect_tag_reference_ids_from_attributes,
  rewrite_tag_ids_in_attributes,
  type TagIdMap,
} from '../tag-id-rewrite'

type OldBlobRow = {
  id: string
  size: number
  mime: string
  width: number | null
  height: number | null
  create_date: number
}

type OldItemRow = {
  id: number
  role: string
  kind: string | null
  title: string
  attributes: string
  parent_id: number | null
  order_index: number | null
  blob_id: string | null
  release_date: number | null
  create_date: number
  update_date: number
}

type OldTagRow = { id: number, name: string, name_key: string, attributes: string }
type OldItemTagRow = { item_id: number, tag_id: number, position: number }
type OldThumbnailRow = {
  image_id: number
  size: number
  blob_id: string
  width: number
  height: number
  create_date: number
}

function parse_attributes(text: string): Attributes {
  const value = JSON.parse(text) as unknown
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('v1 迁移：attributes 必须是 JSON object')
  }
  return value as Attributes
}

/**
 * Schema v1 had a separate `tags` table whose numeric ids conflict with
 * `items.id`. Rebuild all schema-owned tables in one transaction, moving tags
 * into Items and rewriting every stored TagID reference.
 *
 * This is a schema migration inside storage version 3, not a v2→v3 storage
 * upgrade. Blob bytes are untouched.
 */
export function migrate_v3_schema_v1_to_v2(db: V3Database): void {
  const old_blobs = db.prepare('SELECT id, size, mime, width, height, create_date FROM blobs').all() as unknown as OldBlobRow[]
  const old_items = db.prepare('SELECT id, role, kind, title, attributes, parent_id, order_index, blob_id, release_date, create_date, update_date FROM items').all() as unknown as OldItemRow[]
  const old_tags = db.prepare('SELECT id, name, name_key, attributes FROM tags ORDER BY id').all() as unknown as OldTagRow[]
  const old_item_tags = db.prepare('SELECT item_id, tag_id, position FROM item_tags').all() as unknown as OldItemTagRow[]
  const old_thumbnails = db.prepare('SELECT image_id, size, blob_id, width, height, create_date FROM item_thumbnails').all() as unknown as OldThumbnailRow[]

  const old_tag_ids = old_tags.map(tag => tag.id).sort((a, b) => a - b)
  if (new Set(old_tag_ids).size !== old_tag_ids.length) {
    throw new Error('v1 迁移：tags 存在重复 id')
  }
  if (new Set(old_item_tags.map(row => `${row.item_id}:${row.tag_id}`)).size !== old_item_tags.length) {
    throw new Error('v1 迁移：item_tags 存在重复键')
  }

  const max_item_id = old_items.reduce((max, item) => Math.max(max, item.id), 0)
  const referenced_tag_ids = new Set<number>()
  for (const item of old_items) {
    for (const id of collect_tag_reference_ids_from_attributes(parse_attributes(item.attributes))) {
      referenced_tag_ids.add(id)
    }
  }
  const old_tag_to_new_item_id: Map<number, number> = new Map()
  let next_tag_item_id = max_item_id + 1
  for (const old_tag_id of old_tag_ids) {
    // Old deleted TagIDs may survive in saved-query/step attributes. Avoid
    // allocating a fresh Tag Item at a number that still occurs there.
    while (referenced_tag_ids.has(next_tag_item_id)) next_tag_item_id += 1
    if (!Number.isSafeInteger(next_tag_item_id)) throw new Error('v1 迁移：TagID 超出安全整数范围')
    old_tag_to_new_item_id.set(old_tag_id, next_tag_item_id)
    next_tag_item_id += 1
  }
  const tag_id_map: TagIdMap = old_tag_to_new_item_id

  for (const item_tag of old_item_tags) {
    if (!old_tag_to_new_item_id.has(item_tag.tag_id)) {
      throw new Error(`v1 迁移：item_tags 引用了不存在的 tag(id=${item_tag.tag_id})`)
    }
    if (!old_items.some(item => item.id === item_tag.item_id)) {
      throw new Error(`v1 迁移：item_tags 引用了不存在的 item(id=${item_tag.item_id})`)
    }
  }

  // PRAGMA foreign_keys must change outside a transaction. Rebuild the whole
  // transient schema rather than trying to ALTER the role CHECK in place.
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`
        DROP TABLE item_thumbnails;
        DROP TABLE item_tags;
        DROP TABLE tags;
        DROP TABLE items;
        DROP TABLE blobs;
      `)
      db.exec(V3_SCHEMA_SQL)

      const insert_blob = db.prepare(
        'INSERT INTO blobs (id, size, mime, width, height, create_date) VALUES (?, ?, ?, ?, ?, ?)',
      )
      for (const blob of old_blobs) {
        insert_blob.run(blob.id, blob.size, blob.mime, blob.width, blob.height, blob.create_date)
      }

      const insert_item = db.prepare(`
        INSERT INTO items (
          id, role, kind, title, name_key, attributes, parent_id, order_index, blob_id,
          release_date, create_date, update_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const item of old_items) {
        const attributes = rewrite_tag_ids_in_attributes(parse_attributes(item.attributes), tag_id_map)
        insert_item.run(
          item.id, item.role, item.kind, item.title, null, JSON.stringify(attributes),
          item.parent_id, item.order_index, item.blob_id, item.release_date,
          item.create_date, item.update_date,
        )
      }

      const migrated_at = Date.now()
      for (const tag of old_tags) {
        const new_id = old_tag_to_new_item_id.get(tag.id) as number
        const attributes = { ...parse_attributes(tag.attributes), reference_count: 0 }
        insert_item.run(
          new_id, 'tag', null, tag.name, tag.name_key, JSON.stringify(attributes),
          null, null, null, null, migrated_at, migrated_at,
        )
      }

      const insert_item_tag = db.prepare(
        'INSERT INTO item_tags (item_id, tag_id, position) VALUES (?, ?, ?)',
      )
      for (const item_tag of old_item_tags) {
        insert_item_tag.run(
          item_tag.item_id,
          old_tag_to_new_item_id.get(item_tag.tag_id) as number,
          item_tag.position,
        )
      }

      const insert_thumbnail = db.prepare(
        'INSERT INTO item_thumbnails (image_id, size, blob_id, width, height, create_date) VALUES (?, ?, ?, ?, ?, ?)',
      )
      for (const thumbnail of old_thumbnails) {
        insert_thumbnail.run(
          thumbnail.image_id, thumbnail.size, thumbnail.blob_id,
          thumbnail.width, thumbnail.height, thumbnail.create_date,
        )
      }

      const bad_counts = db.prepare(`
        SELECT i.id
        FROM items i
        WHERE i.role = 'tag'
          AND json_extract(i.attributes, '$.reference_count')
              <> (SELECT count(*) FROM item_tags it WHERE it.tag_id = i.id)
      `).all() as Array<{ id: number }>
      if (bad_counts.length > 0) {
        throw new Error(`v1 迁移：reference_count 不一致: ${bad_counts.slice(0, 5).map(row => row.id).join(', ')}`)
      }

      const fk_errors = db.prepare('PRAGMA foreign_key_check').all()
      if (fk_errors.length > 0) {
        throw new Error(`v1 迁移：foreign_key_check 失败: ${JSON.stringify(fk_errors.slice(0, 5))}`)
      }
      const integrity = (db.prepare('PRAGMA integrity_check').all() as Array<Record<string, unknown>>)
        .map(row => String(Object.values(row)[0]))
      if (integrity.length === 0 || integrity.some(row => row !== 'ok')) {
        throw new Error(`v1 迁移：integrity_check 失败: ${integrity.join('; ')}`)
      }

      db.exec(`PRAGMA user_version = ${V3_SCHEMA_VERSION}`)
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch {}
      throw error
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }
}
