import fs from 'node:fs/promises'
import path from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { stringify } from 'yaml'
import { parse_v3_config, type V3ServerConfig } from './config'
import { assert_no_blob_location_conflicts, is_path_inside } from './blob-store'
import { V3_SCHEMA_VERSION } from './schema'
import { acquireStorageLock } from './storage-lock'
import { read_v3_version, v3_paths } from './storage'
import {
  assertSeparate, checkFile, exists, MARKER, transfer, verifyManifest, walk, writeManifest, writeNew,
  type Manifest, BackupIndex, appendFileEntry,
} from './backup-files'
import { rebaseRestoredDatabase, relocatedConfig, validateSnapshot } from './backup-validation'

const RECOVERY = `MyRepository full backup (format 1)
Keep this entire directory together. Do not open storage/ with the server.
Verify: npm run v3:backup -- verify --backup <this-directory>
Restore offline: npm run v3:backup -- restore --backup <this-directory> --target <empty-directory>
Use the restored myrepository.local.yaml. Never reuse the original absolute paths in source-config.json.
See docs/backup.md before starting a newer version or migrating storage v3.
`

function report(root: string, manifest: Manifest, files: BackupIndex) {
  const { created_at, storage_version, schema_version } = manifest
  return { path: root, created_at, storage_version, schema_version, ...files.totals() }
}

async function inspect(root: string, files: BackupIndex) {
  const manifest = await verifyManifest(root, files)
  const source = parse_v3_config(JSON.parse(await fs.readFile(path.join(root, 'source-config.json'), 'utf8')), root)
  await validateSnapshot(root, source, manifest, files)
  return { manifest, source }
}

export async function verifyBackup(directory: string) {
  const root = path.resolve(directory)
  const files = new BackupIndex()
  try { return report(root, (await inspect(root, files)).manifest, files) }
  finally { files.close() }
}

async function copyDatabase(source: string, destination: string) {
  if (!(await fs.lstat(source)).isFile()) throw new Error(`数据库不是普通文件: ${source}`)
  // Do not call open_v3_storage / initialize_v3_database, even for old snapshots.
  const db = new DatabaseSync(source, { readOnly: true, timeout: 5000 })
  try {
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (version < 1 || version > V3_SCHEMA_VERSION) throw new Error(`SQLite schema 版本不支持: ${version}`)
    await backup(db, destination, { rate: 512 })
  } finally { db.close() }
  const snapshot = new DatabaseSync(destination)
  try {
    // Ensure subsequent read-only checks need no -wal/-shm sidecars.
    snapshot.exec('PRAGMA journal_mode=DELETE')
    return Number(snapshot.prepare('PRAGMA user_version').get()?.user_version)
  } finally { snapshot.close() }
}

async function fillSnapshot(root: string, config: V3ServerConfig) {
  const version = read_v3_version(config.storage_path)
  if (version !== 3 && version !== 4) throw new Error(`不支持的存储版本: ${version}`)
  const paths = v3_paths(config.storage_path)
  await fs.mkdir(path.join(root, 'storage'))
  const schema_version = await copyDatabase(paths.db_path, path.join(root, 'storage/myrepository.db'))
  const manifest: Manifest = {
    format: 'myrepository-backup-1', created_at: new Date().toISOString(),
    storage_version: version, schema_version, directories: ['storage'], files: [], parts: [],
  }
  const record = async (name: string, source?: string) => {
    const file = path.join(root, name)
    const digest = source ? await transfer(source, file) : await transfer(file)
    await appendFileEntry(root, manifest, { path: name, ...digest })
  }
  await record('storage/myrepository.db')
  await record('storage/version.json', paths.version_path)
  const marker = path.join(config.storage_path, MARKER)
  if (await exists(marker)) await record(`storage/${MARKER}`, marker)
  for (const [file, text] of Object.entries({
    'RESTORE.txt': RECOVERY,
    'source-config.json': JSON.stringify(config, null, 2),
    'myrepository.local.yaml': stringify(relocatedConfig('storage', config, version)),
  })) {
    await writeNew(path.join(root, file), text)
    await record(file)
  }
  const mkdir = async (name: string) => {
    await fs.mkdir(path.join(root, name))
    manifest.directories.push(name)
  }
  const copyTree = async (from: string, to: string) => {
    await mkdir(to)
    for await (const { name, directory } of walk(from)) {
      const destination = `${to}/${name}`
      if (directory) await mkdir(destination)
      else if (path.posix.basename(name) !== 'LOCK') await record(destination, path.join(from, name))
    }
  }
  if (version === 3) {
    await copyTree(path.join(config.storage_path, 'blobs'), 'storage/blobs')
  } else {
    assert_no_blob_location_conflicts(config)
    await copyTree(config.blob_storage_path, 'storage/blobs')
    const custom = Object.entries(config.blob_storage_locations)
    if (custom.length) await mkdir('storage/locations')
    for (const [purpose, location] of custom) await copyTree(location, `storage/locations/${purpose}`)
  }
  await writeManifest(root, manifest)
}

/** Caller owns either the cold storage lock or the live maintenance barrier. */
export async function publishBackup(config: V3ServerConfig, directory: string, beforePublish?: () => void) {
  const target = path.resolve(directory)
  const roots = read_v3_version(config.storage_path) === 3
    ? [path.join(config.storage_path, 'blobs')]
    : [config.blob_storage_path, ...Object.values(config.blob_storage_locations)]
  await assertSeparate(target, [config.storage_path, ...roots])
  const storage = await fs.realpath(config.storage_path)
  for (const root of roots) {
    if (is_path_inside(await fs.realpath(root), storage)) throw new Error(`Blob 根目录不能包含元数据目录: ${root}`)
  }
  if (await exists(target)) throw Object.assign(new Error(`备份目标已存在: ${target}`), { status: 409 })
  await fs.mkdir(path.dirname(target), { recursive: true })
  const stage = await fs.mkdtemp(`${target}.partial-`)
  try {
    await fillSnapshot(stage, config)
    const result = await verifyBackup(stage)
    if (await exists(target)) throw Object.assign(new Error(`备份目标已存在: ${target}`), { status: 409 })
    beforePublish?.()
    await fs.rename(stage, target)
    return { ...result, path: target }
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true })
    throw error
  }
}

export async function createBackup(config: V3ServerConfig, directory: string) {
  const storage = config.storage_path
  const version = read_v3_version(storage)
  if (version !== 3 && version !== 4) throw new Error(`不支持的存储版本: ${version}`)
  const roots = version === 3 ? relocatedConfig(storage, config, version) : config
  const lock = await acquireStorageLock(storage, roots, 'backup')
  try {
    if (read_v3_version(storage) !== version) throw new Error('存储版本已变化，请重试')
    return await publishBackup(config, directory)
  } finally { lock.release() }
}

async function assertEmpty(target: string) {
  const stat = await exists(target)
  if (stat && (!stat.isDirectory() || (await fs.readdir(target)).length)) {
    throw new Error(`恢复目标必须是空目录或不存在: ${target}`)
  }
}

export async function restoreBackup(directory: string, destination: string) {
  const files = new BackupIndex()
  try { return await restoreIndexed(directory, destination, files) }
  finally { files.close() }
}

async function restoreIndexed(directory: string, destination: string, files: BackupIndex) {
  const root = path.resolve(directory)
  const target = path.resolve(destination)
  await assertSeparate(target, [root])
  await assertEmpty(target)
  const { manifest, source } = await inspect(root, files)
  const final = relocatedConfig(target, source, manifest.storage_version)
  // The path guard covers both a missing and an empty target. External roots
  // are now private subdirectories in the staged storage, not source volumes.
  const lock = await acquireStorageLock(target, { ...final, blob_storage_locations: {} }, 'restore')
  try {
    await assertEmpty(target)
    const stage = await fs.mkdtemp(`${target}.restore-`)
    try {
      const config = relocatedConfig(path.join(stage, 'storage'), source, manifest.storage_version)
      for (const dir of manifest.directories) {
        if (dir === 'storage' || dir.startsWith('storage/')) await fs.mkdir(path.join(stage, dir), { recursive: true })
      }
      for (const file of files.values()) {
        if (!file.path.startsWith('storage/')) continue
        checkFile(file, await transfer(path.join(root, file.path), path.join(stage, file.path)))
      }
      await rebaseRestoredDatabase(source, config, final, manifest)
      await writeNew(path.join(config.storage_path, 'myrepository.local.yaml'), stringify(final))
      await assertEmpty(target)
      // A same-filesystem rename preserves the staged GC inode identities and
      // fails if another process has put any contents in an existing target.
      await fs.rename(config.storage_path, target)
      return { ...report(target, manifest, files), config: path.join(target, 'myrepository.local.yaml') }
    } finally { await fs.rm(stage, { recursive: true, force: true }) }
  } finally { lock.release() }
}
