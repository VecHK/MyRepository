import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { tryLock } from 'fs-native-extensions'
import {
  assert_blob_storage_locations_available, assert_no_blob_location_conflicts,
  is_valid_purpose, type BlobStorageConfig,
} from './blob-store'

// Never unlink or rename a live lock file: a replacement has a different inode
// and two writers could then both hold an exclusive lock on the same path.
export class StorageLock {
  private readonly files = new Map<string, number>()
  private readonly instance = randomUUID()
  private readonly started_at = new Date().toISOString()
  private closed = false

  constructor(
    private readonly storage_path: string,
    private readonly operation: string,
    private readonly http_port: number | null,
  ) {}

  private acquire(file: string, purpose: string): void {
    if (this.closed) throw new Error('存储锁已释放')
    const previous = this.files.get(file)
    if (previous !== undefined) {
      const held = fs.fstatSync(previous, { bigint: true })
      const current = fs.lstatSync(file, { bigint: true })
      if (held.ino !== current.ino || held.dev !== current.dev) {
        throw new Error(`存储锁文件已被替换：${file}`)
      }
      return
    }
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600)
    try {
      const info = fs.fstatSync(fd)
      if (!info.isFile() || info.nlink !== 1) throw new Error(`存储锁文件异常：${file}`)
      if (!tryLock(fd)) {
        const bytes = Buffer.alloc(4096)
        let owner = ''
        try { owner = bytes.toString('utf8', 0, fs.readSync(fd, bytes, 0, bytes.length, 0)) } catch { /* locked */ }
        throw new Error(`资料库已被占用：${file} ${owner}`)
      }
      fs.ftruncateSync(fd)
      fs.writeFileSync(fd, JSON.stringify({
        application: 'MyRepository', instance: this.instance, pid: process.pid, host: os.hostname(),
        operation: this.operation, started_at: this.started_at, http_port: this.http_port,
        storage_path: this.storage_path, path: path.dirname(file), purpose,
      }, null, 2))
      this.files.set(file, fd)
    } catch (error) {
      fs.closeSync(fd)
      throw error
    }
  }

  // Survives both renames of an append import, and covers a not-yet-created
  // storage directory without making an empty storage appear initialized.
  guardPath(root: string): void {
    const parent = path.dirname(root)
    fs.mkdirSync(parent, { recursive: true })
    this.acquire(path.join(fs.realpathSync(parent), `.${path.basename(root)}.myrepository.lock`), 'storage-path')
  }

  lockRoot(root: string, purpose: string): void {
    this.acquire(path.join(fs.realpathSync(root), 'LOCK'), purpose)
  }

  lockBlobRoots(config: BlobStorageConfig, legacy = false): void {
    const roots = new Map<string, string>()
    const base = config.blob_storage_path
    if (fs.existsSync(base)) {
      roots.set(fs.realpathSync(base), 'blob-base')
      if (!legacy) {
        for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
          if (entry.isDirectory() && is_valid_purpose(entry.name)) {
            roots.set(fs.realpathSync(path.join(base, entry.name)), entry.name)
          }
        }
      }
    }
    for (const [purpose, root] of Object.entries(config.blob_storage_locations)) {
      roots.set(fs.realpathSync(root), purpose)
    }
    for (const root of [...roots.keys()].sort()) this.lockRoot(root, roots.get(root)!)
  }

  release(): void {
    this.closed = true
    for (const fd of [...this.files.values()].reverse()) {
      try { fs.closeSync(fd) } catch (error) { console.error('释放资料库锁失败', error) }
    }
    this.files.clear()
  }
}

export async function acquireStorageLock(
  storage_path: string,
  config: BlobStorageConfig & { http_port?: number },
  operation: string,
): Promise<StorageLock> {
  assert_no_blob_location_conflicts(config)
  await assert_blob_storage_locations_available(config)
  const storage = path.resolve(storage_path)
  if (storage === path.dirname(storage)) throw new Error('不能将文件系统根目录用作资料库')
  const lock = new StorageLock(storage, operation, config.http_port ?? null)
  try {
    lock.guardPath(storage)
    const version = path.join(storage, 'version.json')
    if (fs.existsSync(version)) lock.lockRoot(storage, 'storage')
    // v3 stored hashes directly under blobs/; its hex shard names are not
    // purposes, and a cold backup must not write LOCK into every shard.
    const legacy = fs.existsSync(version) && fs.readFileSync(version, 'utf8').trim() === '3'
    lock.lockBlobRoots(config, legacy)
    return lock
  } catch (error) {
    lock.release()
    throw error
  }
}
