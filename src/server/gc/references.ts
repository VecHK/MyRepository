import type { DatabaseSync } from 'node:sqlite'
import { extractBlobReferences } from '../../shared/blob-id'
import { collectBookTextureFileIds, parseBookTexture } from '../../shared/book-texture'

function fromAttributes(json: string): Set<string> {
  const ids = extractBlobReferences(json)
  if (!json.includes('\\u') && !json.includes('book_texture')) return ids
  const attributes = JSON.parse(json)
  // Include JSON-escaped labels/strings and all supported versions of book textures.
  if (json.includes('\\u')) {
    for (const id of extractBlobReferences(JSON.stringify(attributes))) ids.add(id)
  }
  if (attributes.book_texture) {
    const texture = parseBookTexture(attributes.book_texture)
    if (texture) {
      for (const file of collectBookTextureFileIds(texture)) {
        for (const id of extractBlobReferences(file)) ids.add(id)
      }
    }
  }
  return ids
}

/**
 * SQL predicate for "no structured or text reference points at this blob".
 * Keep each source as a direct indexed EXISTS; wrapping them in the blob_uses
 * UNION ALL view makes SQLite scan both item_thumbnails and blob_references on
 * every call instead of using their blob_id indexes.
 */
export function unreferenced_blob_predicate(blob_id_sql: string): string {
  return [
    `NOT EXISTS (SELECT 1 FROM items i WHERE i.blob_id=${blob_id_sql})`,
    `NOT EXISTS (SELECT 1 FROM item_thumbnails t WHERE t.blob_id=${blob_id_sql})`,
    `NOT EXISTS (SELECT 1 FROM blob_references r WHERE r.blob_id=${blob_id_sql})`,
  ].join(' AND ')
}

export const BLOB_UNREFERENCED_FLUSH_SQL = `
  INSERT OR IGNORE INTO blob_unreferenced(blob_id,since)
  SELECT c.blob_id, ? FROM blob_changed c
  WHERE ${unreferenced_blob_predicate('c.blob_id')}`

/** Call inside the same transaction as the originating changes. */
export function flushBlobReferences(db: DatabaseSync) {
  if (db.prepare('SELECT 1 FROM blob_dirty LIMIT 1').get()) {
    const pending = db.prepare(`SELECT d.item_id,
      CASE WHEN d.attributes THEN i.attributes END AS attributes,
      CASE WHEN d.document THEN t.content END AS content
      FROM blob_dirty d JOIN items i ON i.id=d.item_id
      LEFT JOIN item_texts t ON d.document AND t.item_id=d.item_id LIMIT 128`)
    const previous = db.prepare('SELECT blob_id FROM blob_references WHERE item_id=? AND source=?')
    const insert = db.prepare('INSERT INTO blob_references(blob_id,item_id,source) VALUES(?,?,?)')
    const remove = db.prepare('DELETE FROM blob_references WHERE blob_id=? AND item_id=? AND source=?')
    const done = db.prepare('DELETE FROM blob_dirty WHERE item_id=?')
    function replace(item: number, source: string, ids: Set<string>) {
      for (const row of previous.all(item, source)) {
        if (!ids.delete(String(row.blob_id))) remove.run(row.blob_id, item, source)
      }
      for (const id of ids) insert.run(id, item, source)
    }
    while (true) {
      const batch = pending.all()
      if (!batch.length) break
      for (const row of batch) {
        const item = Number(row.item_id)
        if (typeof row.attributes === 'string') replace(item, 'attributes', fromAttributes(row.attributes))
        if (typeof row.content === 'string') replace(item, 'document', extractBlobReferences(row.content))
        done.run(item)
      }
    }
  }
  if (db.prepare('SELECT 1 FROM blob_changed LIMIT 1').get()) {
    db.prepare(BLOB_UNREFERENCED_FLUSH_SQL).run(Date.now())
    db.exec('DELETE FROM blob_changed')
  }
}

export function rebuildBlobReferences(db: DatabaseSync) {
  db.exec(`INSERT OR REPLACE INTO blob_dirty(item_id,attributes,document) SELECT id,1,1 FROM items;
    DELETE FROM blob_references WHERE source='document' AND NOT EXISTS
      (SELECT 1 FROM item_texts t WHERE t.item_id=blob_references.item_id);`)
  flushBlobReferences(db)
  reconcileOrphans(db)
}

export function reconcileOrphans(db: DatabaseSync) {
  db.exec(`DELETE FROM blob_unreferenced WHERE
    EXISTS (SELECT 1 FROM items i WHERE i.blob_id=blob_unreferenced.blob_id)
    OR EXISTS (SELECT 1 FROM item_thumbnails t WHERE t.blob_id=blob_unreferenced.blob_id)
    OR EXISTS (SELECT 1 FROM blob_references r WHERE r.blob_id=blob_unreferenced.blob_id)`)
  db.prepare(`INSERT OR IGNORE INTO blob_unreferenced(blob_id,since)
    SELECT b.id, ? FROM blobs b WHERE ${unreferenced_blob_predicate('b.id')}`).run(Date.now())
}

export function renewBlob(db: DatabaseSync, hash: string) {
  db.prepare('DELETE FROM blob_unreferenced WHERE blob_id=?').run(hash)
  db.prepare('INSERT OR IGNORE INTO blob_changed VALUES(?)').run(hash)
}
