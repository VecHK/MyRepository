import fsp from 'node:fs/promises'
import path from 'node:path'
import { createReadStream } from 'node:fs'

import type { BlobStorageConfig } from './blob-store'
import { assert_no_blob_location_conflicts } from './blob-store'
import { sha256_stream } from './blobs'
import { initialize_v3_database, open_v3_database } from './db'
import { V3_STORAGE_VERSION } from './schema'
import { acquireStorageLock, type StorageLock } from './storage-lock'
import {
  assert_existing_v3_database_file,
  read_v3_version,
  write_v3_version,
} from './storage'

export type BlobLayoutMigrationReport = {
  storage_path: string
  blob_storage_path: string
  source_root: string
  old_blob_root: string
  blob_count: number
  copied_count: number
  already_present_count: number
  old_file_removed_count: number
  warnings: string[]
}

type BlobRow = { id: string; size: number }

async function file_sha256(file_path: string): Promise<string> {
  return sha256_stream(createReadStream(file_path))
}

async function file_exists(file_path: string): Promise<boolean> {
  try {
    return (await fsp.stat(file_path)).isFile()
  } catch {
    return false
  }
}

async function remove_empty_dirs(old_blob_root: string, ids: readonly string[]): Promise<void> {
  const parents = new Set<string>()
  const shard_dirs = new Set<string>()
  for (const id of ids) {
    const shard = path.join(old_blob_root, id.slice(0, 2), id.slice(2, 4))
    shard_dirs.add(shard)
    parents.add(path.join(old_blob_root, id.slice(0, 2)))
  }
  // Only remove directories that belonged to the old hash layout. The old
  // blob root itself is never removed: blob_storage_path may point at it and
  // now contain source/ as well.
  for (const dir of [...shard_dirs].sort((a, b) => b.length - a.length)) {
    try { await fsp.rmdir(dir) } catch { /* non-empty or absent */ }
  }
  for (const dir of [...parents].sort((a, b) => b.length - a.length)) {
    try { await fsp.rmdir(dir) } catch { /* non-empty or absent */ }
  }
}

/**
 * One-time storage format 3 → 4 migration. Old blobs lived at
 * `<storage_path>/blobs/<aa>/<bb>/<id>`; new source blobs live at
 * `<blob_storage_path>/source/<aa>/<bb>/<id>`. Blob bytes are copied and
 * verified before the version file is changed; old files are removed only
 * after the version change succeeds.
 */
export async function migrate_v3_blob_layout(options: {
  storage_path: string
  blob_storage: BlobStorageConfig
}): Promise<BlobLayoutMigrationReport> {
  const lock = await acquireStorageLock(options.storage_path, options.blob_storage, 'migrate')
  try {
    return await migrate_locked(options, lock)
  } finally {
    lock.release()
  }
}

async function migrate_locked(
  options: { storage_path: string; blob_storage: BlobStorageConfig }, lock: StorageLock,
): Promise<BlobLayoutMigrationReport> {
  const storage_path = path.resolve(options.storage_path)
  const blob_storage = options.blob_storage
  assert_no_blob_location_conflicts(blob_storage)

  const version = read_v3_version(storage_path)
  if (version === null) throw new Error(`storage 没有 version.json: ${storage_path}`)
  if (version !== 3) {
    throw new Error(`只能迁移 storage v3 的 blob 布局，当前是 v${version}`)
  }

  const old_blob_root = path.join(storage_path, 'blobs')
  const source_root = path.join(blob_storage.blob_storage_path, 'source')
  const db_path = assert_existing_v3_database_file(storage_path)
  await fsp.mkdir(blob_storage.blob_storage_path, { recursive: true })
  lock.lockRoot(blob_storage.blob_storage_path, 'blob-base')
  if (await file_exists(old_blob_root)) lock.lockRoot(old_blob_root, 'legacy-blobs')
  await fsp.mkdir(source_root, { recursive: true })
  lock.lockRoot(source_root, 'source')

  let blobs: BlobRow[] = []
  const db = open_v3_database(db_path)
  try {
    const schema_version = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
    if (schema_version === 0) {
      throw new Error(`存储库数据库为空或未初始化: ${db_path}，已拒绝执行 Blob 布局迁移。`)
    }
    initialize_v3_database(db)
    blobs = db.prepare('SELECT id, size FROM blobs ORDER BY id').all() as unknown as BlobRow[]
  } finally {
    db.close()
  }

  let copied_count = 0
  let already_present_count = 0
  const old_paths: string[] = []
  const issues: string[] = []

  for (const blob of blobs) {
    const old_path = path.join(old_blob_root, blob.id.slice(0, 2), blob.id.slice(2, 4), blob.id)
    const new_path = path.join(source_root, blob.id.slice(0, 2), blob.id.slice(2, 4), blob.id)
    const old_exists = await file_exists(old_path)
    const new_exists = await file_exists(new_path)
    if (old_exists) old_paths.push(old_path)

    if (!old_exists && !new_exists) {
      issues.push(`blob 文件缺失: ${blob.id}（旧路径 ${old_path}，新路径 ${new_path}）`)
      continue
    }

    if (!new_exists) {
      await fsp.mkdir(path.dirname(new_path), { recursive: true })
      if (old_exists) {
        await fsp.copyFile(old_path, new_path)
        copied_count += 1
      }
    } else {
      already_present_count += 1
    }

    if (await file_sha256(new_path) !== blob.id) {
      issues.push(`blob 内容 hash 不匹配: ${new_path}`)
    }
  }

  if (issues.length > 0) {
    throw new Error(`blob 布局迁移未完成，storage 仍是 v3；处理以下问题后重试:\n${issues.join('\n')}`)
  }

  // The DB metadata is unchanged. Only after every blob copy is verified do we
  // switch the storage version to the layout that expects purpose directories.
  write_v3_version(storage_path)

  let old_file_removed_count = 0
  for (const old_path of old_paths) {
    try {
      await fsp.rm(old_path)
      old_file_removed_count += 1
    } catch {
      // The new verified copy is already active; a leftover old file is safe
      // and is reported for manual cleanup below.
    }
  }
  await remove_empty_dirs(old_blob_root, blobs.map(blob => blob.id))

  const warnings: string[] = []
  if (old_file_removed_count < old_paths.length) {
    warnings.push(`有 ${old_paths.length - old_file_removed_count} 个旧 blob 文件未能删除，请检查 ${old_blob_root}`)
  }

  return {
    storage_path,
    blob_storage_path: blob_storage.blob_storage_path,
    source_root,
    old_blob_root,
    blob_count: blobs.length,
    copied_count,
    already_present_count,
    old_file_removed_count,
    warnings,
  }
}
