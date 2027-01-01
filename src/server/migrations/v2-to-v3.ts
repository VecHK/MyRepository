import type { V3Database } from '../db'
import { V3_ITEMS_SQL, IMAGE_TRIGGERS_SQL, TEXT_SQL } from '../schema'

// Only items needs a new CHECK. Keep the relationship tables in place so
// copying metadata never fires the tag reference_count triggers a second time.
export function migrate_v2_to_v3(db: V3Database): void {
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    db.exec('BEGIN IMMEDIATE')
    const version = db.prepare('PRAGMA user_version').get()?.user_version
    if (version === 2) {
      db.exec(`
        CREATE TEMP TABLE old_items AS SELECT * FROM items;
        DROP TABLE items;
        ${V3_ITEMS_SQL}
        INSERT INTO items(id, role, kind, title, name_key, attributes, parent_id, order_index,
          blob_id, release_date, create_date, update_date)
        SELECT id, role, kind, title, name_key, attributes, parent_id, order_index,
          blob_id, release_date, create_date, update_date FROM old_items;
        DROP TABLE old_items;
        ${IMAGE_TRIGGERS_SQL}
        ${TEXT_SQL}
        INSERT INTO item_fts(rowid, title, content)
          SELECT id, title, '' FROM items WHERE role <> 'tag';
        INSERT INTO item_fts(item_fts) VALUES('integrity-check');
      `)
      if (db.prepare('PRAGMA foreign_key_check').get() ||
          db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
        throw new Error('文档数据库迁移完整性检查失败')
      }
      db.exec('PRAGMA user_version = 3')
    } else if (version !== 3) {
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
