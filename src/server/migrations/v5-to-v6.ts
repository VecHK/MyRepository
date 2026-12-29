import type { V3Database } from '../db'

/** Add the partial kind index used by author queries and kind filters. */
export function migrate_v5_to_v6(db: V3Database): void {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (version !== 5) throw new Error(`无法迁移 SQLite schema 版本: ${version}`)

  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec('CREATE INDEX IF NOT EXISTS items_kind ON items(kind) WHERE kind IS NOT NULL')
    db.exec('PRAGMA user_version = 6')
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
