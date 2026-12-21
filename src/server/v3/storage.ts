import fs from 'node:fs'
import path from 'node:path'
import { initialize_v3_database, open_v3_database, type V3Database } from './db'
import { V3_STORAGE_VERSION } from './schema'

export function v3_paths(storage_path: string) {
  return {
    storage_path,
    version_path: path.join(storage_path, 'version.json'),
    db_path: path.join(storage_path, 'myrepository.db'),
    blobs_path: path.join(storage_path, 'blobs'),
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
  fs.mkdirSync(v3_paths(storage_path).blobs_path, { recursive: true })
  const db = open_v3_database(v3_paths(storage_path).db_path)
  initialize_v3_database(db)
  write_v3_version(storage_path)
  return db
}

export function open_v3_storage(storage_path: string): V3Database {
  const version = read_v3_version(storage_path)
  if (version === null) {
    const entries = fs.existsSync(storage_path) ? fs.readdirSync(storage_path) : []
    if (entries.length > 0) {
      throw new Error('存储库没有 version.json，也不是空的 v3 存储')
    }
    return create_v3_storage(storage_path)
  }
  if (version !== V3_STORAGE_VERSION) {
    throw new Error(`不支持的存储版本 v${version}；v3 是独立格式，没有 updater`)
  }
  const db = open_v3_database(v3_paths(storage_path).db_path)
  initialize_v3_database(db)
  return db
}
