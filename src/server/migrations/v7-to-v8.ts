import type { V3Database } from '../db'
import { BLOB_INTEGRITY_SCHEMA_SQL } from '../blob-integrity-schema'

/** Add the persistent log of silent Blob/record content corruption. */
export function migrate_v7_to_v8(db: V3Database): void {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (version !== 7) throw new Error(`无法迁移 SQLite schema 版本: ${version}`)

  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(BLOB_INTEGRITY_SCHEMA_SQL)
    db.exec('PRAGMA user_version = 8')
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
