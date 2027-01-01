import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { assert_no_blob_location_conflicts, type BlobStore } from '../blob-store'
import { is_blob_id, sha256_stream } from '../blobs'

export type Root = { root: string; purpose: string; identity: string }
export type DiskFile = { root: string; blob_id: string; size: number; signature: string }

function directoryId(root: string) {
  const info = fs.lstatSync(root, { bigint: true })
  if (!info.isDirectory()) throw new Error('Blob 目录不是普通目录')
  return `${info.dev}:${info.ino}`
}

export function checkRoots(roots: Root[]) {
  for (const location of roots) {
    if (directoryId(location.root) !== location.identity) throw new Error(`存储位置已变化：${location.purpose}`)
  }
}

export async function inventoryRoots(store: BlobStore): Promise<Root[]> {
  assert_no_blob_location_conflicts(store.config)
  const seen = new Set<string>()
  const locations = Object.entries(store.config.blob_storage_locations)
  const roots: Root[] = []
  for (const root of await store.read_roots()) {
    const purpose = locations.find(([, dir]) => path.resolve(dir) === root)?.[0] ?? path.basename(root)
    let identity
    try { identity = directoryId(root) } catch { throw new Error(`存储位置不可用：${purpose}`) }
    if (seen.has(identity)) continue
    roots.push({ root, purpose, identity })
    seen.add(identity)
  }
  return roots
}

function signature(info: fs.BigIntStats) {
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

async function* shardDirs(root: string) {
  for await (const entry of await fsp.opendir(root)) {
    if (entry.isDirectory() && /^[a-f0-9]{2}$/.test(entry.name)) yield entry.name
  }
}

export async function* shards(store: BlobStore, { root }: Root, signal: AbortSignal) {
  for await (const first of shardDirs(root)) {
    for await (const second of shardDirs(path.join(root, first))) {
      signal.throwIfAborted()
      const directory = path.join(root, first, second)
      for await (const entry of await fsp.opendir(directory)) {
        const id = entry.name
        if (!entry.isFile() || !is_blob_id(id) || !id.startsWith(first + second)) continue
        const info = await fsp.lstat(store.path_for_blob(root, id), { bigint: true })
        if (!info.isFile()) continue
        yield { root, blob_id: id, size: Number(info.size), signature: signature(info) }
      }
    }
  }
}

// Check every directory component below the configured root, including on
// recovery. A replaced shard directory must never redirect a removal.
export function shardPath(store: BlobStore, root: string, id: string) {
  const target = store.path_for_blob(root, id)
  directoryId(path.dirname(path.dirname(target)))
  directoryId(path.dirname(target))
  return target
}

export function unchangedShard(store: BlobStore, file: DiskFile) {
  const target = shardPath(store, file.root, file.blob_id)
  const info = fs.lstatSync(target, { bigint: true })
  if (!info.isFile() || signature(info) !== file.signature) throw new Error('分片文件已变化')
  return target
}

export function stagedPath(root: string, candidate: string) {
  if (!/^[a-f0-9]{32}$/.test(candidate)) throw new Error('清理记录无效')
  const directory = path.join(root, '.myrepository-gc')
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { mode: 0o700 })
  directoryId(directory)
  return path.join(directory, candidate)
}

export async function hashMatches(store: BlobStore, file: DiskFile, signal: AbortSignal) {
  const target = unchangedShard(store, file)
  return verifyHash(target, file.blob_id, signal)
}

export async function verifyHash(target: string, hash: string, signal: AbortSignal) {
  const handle = await fsp.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    signal.throwIfAborted()
    const reader = handle.createReadStream({ autoClose: false })
    const abort = () => reader.destroy(new Error('清理已中止'))
    signal.addEventListener('abort', abort, { once: true })
    try { return await sha256_stream(reader) === hash }
    finally { signal.removeEventListener('abort', abort) }
  } finally {
    await handle.close()
  }
}

/** Any physical loose path, including unreadable or symlinked entries. */
export function hasAnyLoosePath(store: BlobStore, roots: Root[], id: string) {
  for (const { root } of roots) {
    try {
      const target = shardPath(store, root, id)
      if (fs.lstatSync(target, { throwIfNoEntry: false })) return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') continue
      // If existence cannot be ruled out, retaining metadata is the safe choice.
      return true
    }
  }
  return false
}

/** Only a readable regular loose file counts as a last-readable-copy guard. */
export function hasReadableLooseCopy(
  store: BlobStore, roots: Root[], id: string, size: number, damaged: ReadonlySet<string> | undefined,
) {
  for (const { root } of roots) {
    try {
      // Follow read-path semantics: only a readable regular file counts as a
      // copy. A dangling symlink, directory or special file at the shard name
      // must not trick last-copy protection into deleting the only good copy.
      const target = shardPath(store, root, id)
      const info = fs.lstatSync(target)
      if (!info.isFile() || info.size !== size || damaged?.has(target)) continue
      try {
        fs.accessSync(target, fs.constants.R_OK)
        return true
      } catch {
        // Existing but unreadable is not a readable copy either.
        continue
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return false
}
