import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { PACK_FILE_BYTES, PACK_RECORD_HEADER_BYTES } from '../../shared/blob-pack'
import type { BlobStore } from '../blob-store'
import { shardPath, unchangedShard, verifyHash, type DiskFile } from '../gc/files'
import type { V3Repository } from '../repo/repository'
import { signature_of } from './files'
import { encode_record_header, record_length } from './format'
import { write_all_at, type PackEntryLocation, type PackSegment } from './store'

type Payload = { blob_id: string; size: number; path: string; offset: number; pack_id?: string }
type Stage = { token: string; root: string; purpose: string; blob_id: string; location_id: number | null }

export function looseFile(store: BlobStore, purpose: string, blob_id: string): DiskFile | undefined {
  const root = path.resolve(store.write_root(purpose))
  try {
    const info = fs.lstatSync(shardPath(store, root, blob_id), { bigint: true })
    if (!info.isFile()) throw new Error('Blob 分片不是普通文件')
    return { root, blob_id, size: Number(info.size), signature: signature_of(info) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}

export async function verifiedLoose(repo: V3Repository, file: DiskFile): Promise<Payload | undefined> {
  const target = unchangedShard(repo.blob_store, file)
  if (!await verifyHash(target, file.blob_id, repo.blob_health.signal)) {
    repo.blob_health.record_incident({
      kind: 'loose-hash', source: 'write', blob_id: file.blob_id, path: target,
      message: '迁移源文件的 SHA-256 与 Blob ID 不一致',
    })
    return
  }
  unchangedShard(repo.blob_store, file)
  return { blob_id: file.blob_id, size: file.size, path: target, offset: 0 }
}

/** Sync the published name as well as the file before recording a loose location. */
export async function syncLoose(store: BlobStore, purpose: string, id: string, size: number): Promise<DiskFile> {
  const file = looseFile(store, purpose, id)
  if (!file || file.size !== size) throw new Error('迁移目标文件大小不一致')
  const target = unchangedShard(store, file)
  const handle = await fsp.open(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try { await handle.sync() } finally { await handle.close() }
  if (!await verifyHash(target, id, new AbortController().signal)) throw new Error('迁移目标文件哈希不一致')
  if (process.platform !== 'win32') {
    for (let dir = path.dirname(target); ; dir = path.dirname(dir)) {
      const directory = await fsp.open(dir, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      try { await directory.sync() } finally { await directory.close() }
      if (dir === file.root) break
    }
  }
  unchangedShard(store, file)
  return file
}

function ioError(repo: V3Repository, payload: Payload, error: unknown): unknown {
  if (!payload.pack_id) return error
  return repo.blob_health.block({
    kind: 'pack-io', operation: 'write', pack_id: payload.pack_id, blob_id: payload.blob_id,
    path: payload.path, message: '迁移时 Pack 文件读写失败', cause: String(error),
  })
}

/** Bounded, positional I/O; a source change must never overflow the destination. */
async function readPayload(repo: V3Repository, source: Payload, consume: (data: Buffer, pos: number) => Promise<void>) {
  const handle = await fsp.open(source.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    .catch(error => { throw ioError(repo, source, error) })
  try {
    const buffer = Buffer.allocUnsafe(Math.min(source.size, 1024 * 1024))
    for (let pos = 0; pos < source.size;) {
      repo.blob_health.assert_available()
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, source.size - pos), source.offset + pos)
        .catch(error => { throw ioError(repo, source, error) })
      if (!bytesRead) throw ioError(repo, source, new Error('迁移源文件提前结束'))
      await consume(buffer.subarray(0, bytesRead), pos)
      pos += bytesRead
    }
  } finally {
    await handle.close()
  }
}

type RecordRange = Omit<PackEntryLocation, 'id'>

export async function verifiedPack(repo: V3Repository, entry: RecordRange): Promise<Payload> {
  const { pack_id, blob_id, purpose, payload_length: size, payload_offset: offset } = entry
  const pack = repo.blobs.pack
  // An unpublished destination has already passed the allocator's segment
  // check under the same lock. Re-read its header and hash, not the full map.
  await pack.assert_registered_pack_healthy(pack_id, {
    operation: 'write', entry, blob_id, require_layout: 'id' in entry,
  })
  const source = { blob_id, size, offset, pack_id, path: pack.pack_path(pack_id) }
  if (!repo.db.prepare('SELECT 1 FROM blobs WHERE id=? AND size=?').get(blob_id, size)) {
    throw repo.blob_health.block({
      kind: 'pack-size', operation: 'write', pack_id, blob_id, purpose, message: '登记大小与 Pack 记录不一致',
    })
  }
  const hash = createHash('sha256')
  await readPayload(repo, source, async data => { hash.update(data) })
  if (hash.digest('hex') !== blob_id) {
    const fault = {
      kind: 'payload-hash' as const, pack_id, blob_id, purpose, path: source.path,
      message: '迁移时 Pack payload 的 SHA-256 与 Blob ID 不一致',
    }
    throw repo.blob_health.block({ ...fault, operation: 'write' }, { ...fault, source: 'write' })
  }
  return source
}

export async function writePack(
  repo: V3Repository, purpose: string, source: Payload, segment: PackSegment, charge: () => void,
) {
  const { pack_id, offset } = segment
  const { blob_id, size } = source
  const pack = repo.blobs.pack
  if (record_length(size) > segment.length) throw new Error('Pack 迁移目标空间不足')
  await pack.assert_registered_pack_healthy(pack_id, { operation: 'write', blob_id, segment })
  const target = { blob_id, size, pack_id, path: pack.pack_path(pack_id), offset: offset + PACK_RECORD_HEADER_BYTES }
  const handle = await fsp.open(target.path, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW)
    .catch(error => { throw ioError(repo, target, error) })
  try {
    if ((await handle.stat()).size !== PACK_FILE_BYTES) throw ioError(repo, target, new Error('Pack 大小变化'))
    charge()
    await write_all_at(handle, encode_record_header(blob_id, size), offset)
      .catch(error => { throw ioError(repo, target, error) })
    await readPayload(repo, source, async (data, pos) => {
      await write_all_at(handle, data, target.offset + pos).catch(error => { throw ioError(repo, target, error) })
    })
    await handle.sync().catch(error => { throw ioError(repo, target, error) })
  } finally {
    await handle.close()
  }
  await verifiedPack(repo, {
    pack_id, purpose, blob_id, record_offset: offset, record_length: record_length(size),
    payload_offset: target.offset, payload_length: size,
  })
}

function stagePath(repo: V3Repository, stage: Stage): string {
  if (path.resolve(repo.blob_store.write_root(stage.purpose)) !== stage.root || !/^[a-f0-9-]{36}$/.test(stage.token)) {
    throw new Error('Pack 迁移暂存位置已变化')
  }
  return path.join(stage.root, `.pack-move-${stage.token}.tmp`)
}

export async function removeStage(repo: V3Repository, stage: Stage) {
  await fsp.rm(stagePath(repo, stage), { force: true })
  repo.db.prepare('DELETE FROM blob_pack_move_staging WHERE token=?').run(stage.token)
}

export async function recoverStages(repo: V3Repository) {
  const stages = repo.db.prepare('SELECT * FROM blob_pack_move_staging').all() as Stage[]
  for (const stage of stages) {
    const { location_id, blob_id, purpose } = stage
    const temp = fs.lstatSync(stagePath(repo, stage), { bigint: true, throwIfNoEntry: false })
    // ON DELETE SET NULL is part of the source switch. Before that commit
    // roll back only our own hard link, never an unrelated replacement.
    if (location_id !== null && temp?.isFile()) {
      await repo.blobs.with_blob_lock(blob_id, async () => {
        const pack = repo.blobs.pack
        const source = pack.entries_for_blob(blob_id).find(e => e.id === location_id && e.purpose === purpose)
        const file = looseFile(repo.blob_store, purpose, blob_id)
        if (!source || !file) return
        const info = fs.lstatSync(unchangedShard(repo.blob_store, file), { bigint: true })
        if (info.dev !== temp.dev || info.ino !== temp.ino) return
        await pack.with_lock(source.pack_id, async () => {
          await verifiedPack(repo, source)
          if (!repo.blob_store.inUse(blob_id)) fs.unlinkSync(unchangedShard(repo.blob_store, file))
        })
      })
    }
    await removeStage(repo, stage)
  }
}

/** Publication precedes Pack retirement. A crash can leave two good copies,
 * never a partial file at the canonical name. Keep the temp through commit. */
export async function writeScratch(
  repo: V3Repository, entry: PackEntryLocation, source: Payload, charge: () => void,
) {
  const { purpose } = entry
  const { blob_id, size } = source
  const store = repo.blob_store
  const root = path.resolve(await store.ensure_write_root(purpose))
  let stage: Stage | undefined
  if (!looseFile(store, purpose, blob_id)) {
    const target = store.path_for_blob(root, blob_id)
    await fsp.mkdir(path.dirname(target), { recursive: true })
    shardPath(store, root, blob_id)
    stage = { token: randomUUID(), root, purpose, blob_id, location_id: entry.id }
    const temp = stagePath(repo, stage)
    repo.db.prepare(`INSERT INTO blob_pack_move_staging(token,root,purpose,blob_id,location_id) VALUES(?,?,?,?,?)`)
      .run(stage.token, root, purpose, blob_id, entry.id)
    const handle = await fsp.open(temp, 'wx', 0o600)
    try {
      charge()
      await readPayload(repo, source, (data, pos) => write_all_at(handle, data, pos))
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (!await verifyHash(temp, blob_id, repo.blob_health.signal)) throw new Error('Pack 迁移暂存文件哈希不一致')
    await fsp.link(temp, target)
  }
  const file = await syncLoose(store, purpose, blob_id, size)
  const target = unchangedShard(store, file)
  if (repo.blob_health.known_bad_loose_paths(blob_id)?.has(target)) {
    repo.blob_health.resolve_loose_incidents(blob_id, target)
    if (repo.blob_health.known_bad_loose_paths(blob_id)?.has(target)) throw new Error('迁移目标仍被隔离')
  }
  return { file, stage }
}
