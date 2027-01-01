import type { V3Database } from '../db'
import { bindRepositoryOptionsAlias } from '../item-identity'
import { PACK_SCHEMA_SQL } from '../pack/schema'
import { IDENTITY_TRIGGERS_SQL, ITEMS_TABLE_SQL } from '../schema'

const COLUMNS = `id, role, kind, title, name_key, attributes, parent_id, order_index,
  blob_id, release_date, create_date, update_date`

export function migrate_v8_to_v9(db: V3Database): void {
  // Keep the name "items" in all referencing tables, views and triggers. No
  // cascading deletes or FTS/GC side effects may run during the table copy.
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    db.exec('BEGIN IMMEDIATE')
    const version = db.prepare('PRAGMA user_version').get()?.user_version
    if (version === 8) {
      const originalCount = db.prepare('SELECT count(*) AS n FROM items').get()!.n
      const objects = db.prepare(`
        SELECT sql FROM sqlite_schema WHERE tbl_name = 'items'
          AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY rowid
      `).all()
      db.exec(`
        CREATE TEMP TABLE old_items AS SELECT ${COLUMNS} FROM items;
        DROP TABLE items;
        ${ITEMS_TABLE_SQL}
        INSERT INTO items (${COLUMNS}) SELECT ${COLUMNS} FROM old_items;
        DROP TABLE temp.old_items;
      `)
      for (const { sql } of objects) db.exec(String(sql))
      db.exec(IDENTITY_TRIGGERS_SQL)
      db.exec(PACK_SCHEMA_SQL)
      // The partial unique index items_document_root identifies the hidden
      // root even in a repository whose old tag relation was removed.
      db.exec("UPDATE items SET alias = 'sys/document/root' WHERE role = 'dir' AND parent_id IS NULL")
      bindRepositoryOptionsAlias(db)
      db.exec("INSERT INTO item_fts(item_fts) VALUES('integrity-check')")
      if (db.prepare('SELECT count(*) AS n FROM items').get()?.n !== originalCount ||
          db.prepare('PRAGMA foreign_key_check').get() ||
          db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
        throw new Error('Item 身份迁移完整性检查失败')
      }
      db.exec('PRAGMA user_version = 9')
    } else if (version !== 9) {
      throw new Error(`无法迁移 SQLite schema 版本: ${version}`)
    }
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }
}
