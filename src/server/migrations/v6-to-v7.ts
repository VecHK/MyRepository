import type { V3Database } from '../db'
import { PACK_SCHEMA_SQL } from '../pack/schema'

/** Add Pack metadata, reusable segments, reader quarantine and runtime preferences. */
export function migrate_v6_to_v7(db: V3Database): void {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (version !== 6) throw new Error(`无法迁移 SQLite schema 版本: ${version}`)

  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(PACK_SCHEMA_SQL)
    db.exec('PRAGMA user_version = 7')
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
