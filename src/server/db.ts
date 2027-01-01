import { DatabaseSync } from 'node:sqlite'
import { GC_SQL } from './gc/schema'
import { BLOB_STATS_TRIGGERS } from './gc/stats'
import { flushBlobReferences, rebuildBlobReferences } from './gc/references'
import { PACK_GC_TRIGGERS } from './pack/schema'
import { V3_SCHEMA_SQL, V3_SCHEMA_VERSION } from './schema'
import { migrate_v3_schema_v1_to_v2 } from './migrations/v1-to-v2'
import { migrate_v2_to_v3 } from './migrations/v2-to-v3'
import { migrate_v4_to_v5 } from './migrations/v4-to-v5'
import { migrate_v5_to_v6 } from './migrations/v5-to-v6'
import { migrate_v6_to_v7 } from './migrations/v6-to-v7'
import { migrate_v7_to_v8 } from './migrations/v7-to-v8'
import { migrate_v8_to_v9 } from './migrations/v8-to-v9'
import { registerItemIdentity } from './item-identity'
import { register_search_functions } from './search-fold'

export type V3Database = DatabaseSync

export function configure_database(db: V3Database): void {
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA journal_mode = WAL')
  // Once a position switch commits the previous bytes may be reused. The
  // commit must therefore survive a power loss, not just a process restart.
  db.exec('PRAGMA synchronous = FULL')
  db.exec('PRAGMA busy_timeout = 5000')
  register_search_functions(db)
  registerItemIdentity(db)
}

export function open_v3_database(db_path: string): V3Database {
  const db = new DatabaseSync(db_path, { timeout: 5000 })
  configure_database(db)
  return db
}

export function initialize_v3_database(db: V3Database): void {
  configure_database(db)
  const version = Number((db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined)?.user_version ?? 0)
  if (version >= 1 && version <= V3_SCHEMA_VERSION) {
    if (version === 1) migrate_v3_schema_v1_to_v2(db)
    else ensure_schema_objects(db)
    if (db.prepare('PRAGMA user_version').get()?.user_version === 2) migrate_v2_to_v3(db)
    with_v3_transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get()?.user_version === 3) {
        db.exec(GC_SQL)
        rebuildBlobReferences(db)
        db.exec('PRAGMA user_version = 4')
      }
    })
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) === 4) {
      migrate_v4_to_v5(db)
    }
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) === 5) {
      migrate_v5_to_v6(db)
    }
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) === 6) {
      migrate_v6_to_v7(db)
    }
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) === 7) {
      migrate_v7_to_v8(db)
    }
    if (db.prepare('PRAGMA user_version').get()?.user_version === 8) {
      migrate_v8_to_v9(db)
    }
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
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (version >= 3) tables.push('item_texts', 'item_fts')
  if (version >= 4) {
    tables.push('blob_references', 'blob_dirty', 'blob_changed', 'blob_unreferenced',
      'blob_gc_state', 'blob_gc_files', 'blob_gc_pending', 'blob_gc_history')
  }
  if (version >= 5) tables.push('blob_stats')
  if (version >= 7) {
    tables.push('preferences', 'blob_packs', 'blob_pack_entries',
      'blob_pack_available_segments', 'blob_pack_retired_segments', 'blob_pack_check_state',
      'blob_pack_gc_files', 'blob_pack_gc_entries')
  }
  if (version >= 8) tables.push('blob_integrity_incidents')
  if (version >= 9) {
    tables.push('blob_pack_pending_moves', 'blob_pack_move_scratch', 'blob_pack_move_cleanup',
      'blob_pack_move_staging', 'blob_pack_deletions')
  }
  for (const required of tables) {
    if (!names.has(required)) {
      throw new Error(`v3 数据库缺少表: ${required}`)
    }
  }
  if (version >= 5) {
    const triggers = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as Array<{ name: string }>)
        .map(row => row.name),
    )
    const missing = BLOB_STATS_TRIGGERS.filter(name => !triggers.has(name))
    if (version >= 9 && (!triggers.has('items_identity_immutable') || !triggers.has('items_system_delete'))) {
      throw new Error('v3 数据库缺少 Item 身份保护触发器')
    }
    if (missing.length > 0) {
      throw new Error(`v3 数据库缺少 Blob 统计触发器: ${missing.join(', ')}`)
    }
  }
  if (version >= 7) {
    const view = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'blob_gc_locations'",
    ).get()
    if (view === undefined) throw new Error('v3 数据库缺少视图: blob_gc_locations')
    const triggers = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as Array<{ name: string }>)
        .map(row => row.name),
    )
    const missing = PACK_GC_TRIGGERS.filter(name => !triggers.has(name))
    if (missing.length > 0) throw new Error(`v3 数据库缺少 Pack GC 触发器: ${missing.join(', ')}`)
  }
}

export function with_v3_transaction<T>(db: V3Database, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    if (db.prepare('PRAGMA user_version').get()?.user_version === V3_SCHEMA_VERSION) flushBlobReferences(db)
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
