import fs from 'node:fs'
import path from 'node:path'
import { initialize_v3_database, open_v3_database, type V3Database } from './db'
import { V3_SCHEMA_VERSION, V3_STORAGE_VERSION } from './schema'

export function v3_paths(storage_path: string) {
  return {
    storage_path,
    version_path: path.join(storage_path, 'version.json'),
    db_path: path.join(storage_path, 'myrepository.db'),
  }
}

export function read_v3_version(storage_path: string): number | null {
  const version_path = v3_paths(storage_path).version_path
  if (!fs.existsSync(version_path)) {
    return null
  }
  const value = JSON.parse(fs.readFileSync(version_path, 'utf8')) as unknown
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error(`version.json 内容非法: ${String(value)}`)
  }
  return value
}

export function write_v3_version(storage_path: string): void {
  fs.writeFileSync(v3_paths(storage_path).version_path, JSON.stringify(V3_STORAGE_VERSION))
}

export function create_v3_storage(storage_path: string): V3Database {
  if (fs.existsSync(storage_path)) {
    const entries = fs.readdirSync(storage_path)
    if (entries.length > 0) {
      throw new Error(`目标 v3 storage 非空，拒绝初始化: ${storage_path}`)
    }
  }
  fs.mkdirSync(storage_path, { recursive: true })
  const db = open_v3_database(v3_paths(storage_path).db_path)
  initialize_v3_database(db)
  write_v3_version(storage_path)
  return db
}

export function open_v3_storage(storage_path: string, options: { migrate?: boolean } = {}): V3Database {
  const version = read_v3_version(storage_path)
  if (version === null) {
    const entries = fs.existsSync(storage_path) ? fs.readdirSync(storage_path) : []
    if (entries.length > 0) {
      throw new Error('存储库没有 version.json，也不是空的 v3 存储')
    }
    return create_v3_storage(storage_path)
  }
  if (version === 3) {
    throw new Error('storage 是旧 blob 布局 v3，需要先运行 npm run v3:migrate-blob-layout 迁移到 v4')
  }
  if (version !== V3_STORAGE_VERSION) {
    throw new Error(`不支持的存储版本 v${version}；当前支持 v4`)
  }
  const db_path = assert_existing_v3_database_file(storage_path)
  const db = open_v3_database(db_path)
  try {
    // A missing/empty database must never be silently replaced by a brand-new
    // empty schema: the Blob/Pack files would remain on disk while all Item,
    // Blob and Pack metadata disappears.
    const schema_version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
    if (schema_version === 0) {
      throw new Error(`存储库数据库为空或未初始化: ${db_path}。请从冷备份恢复，程序不会按新存储自动初始化。`)
    }
    // A development watch restart must not silently perform a one-way upgrade.
    if (schema_version < V3_SCHEMA_VERSION && !options.migrate) {
      throw new Error(
        `SQLite v${schema_version} 需要离线升级。请先停服并验证冷备份可恢复，再运行 ` +
        'npm run v3:migrate-schema -- --config <配置路径> --apply',
      )
    }
    initialize_v3_database(db)
    return db
  } catch (error) {
    try { db.close() } catch { /* best-effort */ }
    throw error
  }
}

export function assert_existing_v3_database_file(storage_path: string): string {
  const db_path = v3_paths(storage_path).db_path
  let info: fs.Stats
  try {
    info = fs.statSync(db_path)
  } catch (error) {
    throw new Error(
      `存储库缺少数据库文件: ${db_path}。请从冷备份恢复，程序不会把它当作新存储初始化。`,
      { cause: error },
    )
  }
  if (!info.isFile()) throw new Error(`存储库数据库路径不是普通文件: ${db_path}`)
  return db_path
}
