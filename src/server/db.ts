import { DatabaseSync } from 'node:sqlite'
import { V3_SCHEMA_SQL, V3_SCHEMA_VERSION } from './schema'
import { migrate_v3_schema_v1_to_v2 } from './migrations/v1-to-v2'
import { migrate_v2_to_v3 } from './migrations/v2-to-v3'

export type V3Database = DatabaseSync

export function configure_database(db: V3Database): void {
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA busy_timeout = 5000')
}

export function open_v3_database(db_path: string): V3Database {
  const db = new DatabaseSync(db_path, { timeout: 5000 })
  configure_database(db)
  return db
}

export function initialize_v3_database(db: V3Database): void {
  configure_database(db)
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version ?? 0)
  if (version === V3_SCHEMA_VERSION) {
    ensure_schema_objects(db)
    return
  }
  if (version === 2) {
    ensure_schema_objects(db)
    migrate_v2_to_v3(db)
    ensure_schema_objects(db)
    return
  }
  if (version === 1) {
    // The legacy rebuild inserts directly into the current schema.
    migrate_v3_schema_v1_to_v2(db)
    ensure_schema_objects(db)
    return
  }
  if (version !== 0) {
    throw new Error(`不支持的 SQLite schema 版本: ${version}`)
  }
  const has_tables = Number((db.prepare(
    "SELECT count(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).get() as { count: number }).count)
  if (has_tables > 0) {
    throw new Error('SQLite 数据库已有未知表，拒绝初始化 v3 schema')
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(V3_SCHEMA_SQL)
    db.exec(`PRAGMA user_version = ${V3_SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export function ensure_schema_objects(db: V3Database): void {
  const rows = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all() as Array<{ name: string }>
  const names = new Set(rows.map(row => row.name))
  const tables = ['items', 'blobs', 'item_tags', 'item_thumbnails']
  if (db.prepare('PRAGMA user_version').get()?.user_version === V3_SCHEMA_VERSION) {
    tables.push('item_texts', 'item_fts')
  }
  for (const required of tables) {
    if (!names.has(required)) {
      throw new Error(`v3 数据库缺少表: ${required}`)
    }
  }
}

export function with_v3_transaction<T>(db: V3Database, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export function check_v3_database(db: V3Database): { foreign_key_violations: unknown[], integrity: string[] } {
  const foreign_key_violations = db.prepare('PRAGMA foreign_key_check').all() as unknown[]
  const integrity_rows = db.prepare('PRAGMA integrity_check').all() as Array<Record<string, unknown>>
  const integrity = integrity_rows.map(row => String(Object.values(row)[0]))
  return { foreign_key_violations, integrity }
}
