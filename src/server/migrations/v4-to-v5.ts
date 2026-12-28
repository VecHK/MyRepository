import type { V3Database } from '../db'
import {
  BLOB_STATS_TABLE_SQL,
  BLOB_STATS_TRIGGER_SQL,
  refresh_blob_gc_stats,
} from '../gc/stats'

/** Add the single-row Blob/GC summary tables and backfill existing databases. */
export function migrate_v4_to_v5(db: V3Database): void {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (version !== 4) throw new Error(`无法迁移 SQLite schema 版本: ${version}`)

  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(BLOB_STATS_TABLE_SQL)
    db.exec(`
      INSERT INTO blob_stats(
        id, registered_count, registered_bytes, file_count, file_bytes,
        unused_count, unused_bytes, issue_count
      )
      SELECT 1,
        (SELECT count(*) FROM blobs),
        (SELECT COALESCE(sum(size), 0) FROM blobs),
        0, 0, 0, 0, 0;
    `)
    db.exec(BLOB_STATS_TRIGGER_SQL)
    refresh_blob_gc_stats(db)
    db.exec('PRAGMA user_version = 5')
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
