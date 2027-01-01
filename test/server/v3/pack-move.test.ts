import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { with_v3_transaction } from '../../../src/server/db'
import { migrateLooseToPack, processPendingPackMove, recoverPackMoves } from '../../../src/server/pack/move'
import { pack_layout_issue } from '../../../src/server/pack/layout'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

vi.mock('../../../src/shared/blob-pack', async original => ({
  ...await original<typeof import('../../../src/shared/blob-pack')>(),
  PACK_FILE_BYTES: 4096 + 16384,
}))

const metadata = { mime: 'application/octet-stream', width: null, height: null }
let repo: V3Repository
let tmp: string
const open = (purposes = ['source', 'thumbnail']) =>
  open_v3_repository(tmp, test_blob_storage(tmp), create_test_image_service(), { purposes })

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pack-move-'))
  repo = await open()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await repo.gc.stop()
  repo.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

async function restart(purposes?: string[]) {
  await repo.gc.stop()
  repo.close()
  repo = await open(purposes)
  await recoverPackMoves(repo)
}

function bytes(length: number, marker: number) {
  return Buffer.alloc(length - 64, marker)
}

async function write(length: number, marker: number, purpose = 'source') {
  return (await repo.blobs.write_bytes(bytes(length, marker), metadata, purpose)).id
}

function entry(id: string) {
  return repo.blobs.pack.entries_for_blob(id)[0]!
}

function pending() {
  return repo.db.prepare('SELECT * FROM blob_pack_pending_moves').get()
}

function clock(id: string) {
  return repo.db.prepare('SELECT since FROM blob_unreferenced WHERE blob_id=?').get(id)?.since
}

async function free(id: string) {
  const old = entry(id)
  await repo.blobs.pack.with_lock(old.pack_id, () => with_v3_transaction(repo.db, () => {
    repo.blobs.pack.remove_entry_in_transaction(old.id)
    repo.db.prepare('DELETE FROM blobs WHERE id=?').run(id)
    repo.db.prepare('DELETE FROM blob_unreferenced WHERE blob_id=?').run(id)
  }))
}

async function fragmented(cross = false) {
  const a = await write(4096, 1)
  const blocker = await write(1500, 2)
  await write(cross ? 10788 : 4096, 3)
  const b = await write(4096, 4)
  await write(cross ? 12288 : 2596, 5)
  const destination = entry(b).pack_id
  await free(a)
  await free(b)
  return { blocker, destination }
}

test('batch moves preserve clocks and recover cleanup after a pinned loose reader', async () => {
  await restart([])
  const id = await write(1000, 11)
  const name = (await repo.blob_store.resolve_path(id))!
  expect(await migrateLooseToPack(repo, id, 'source')).toBe(false)
  await restart()
  repo.db.prepare('UPDATE blob_unreferenced SET since=123 WHERE blob_id=?').run(id)
  const old = (await repo.blobs.open(id))!
  expect(await migrateLooseToPack(repo, id, 'source')).toBe(true)
  expect(clock(id)).toBe(123)
  expect(await fs.readFile(old.loose_path!)).toEqual(bytes(1000, 11))
  expect(repo.db.prepare('SELECT * FROM blob_pack_move_cleanup').all()).toHaveLength(1)
  old.release()
  await restart()
  await expect(fs.stat(name)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await repo.blobs.read_all(id)).toEqual(bytes(1000, 11))
  expect(clock(id)).toBe(123)
  expect(repo.db.prepare('SELECT * FROM blob_pack_move_cleanup').all()).toEqual([])
})

test.each([false, true])('B relocates just one record, respecting reader quarantine (cross=%s)', async cross => {
  const { blocker, destination } = await fragmented(cross)
  const old = entry(blocker)
  const lease = repo.blobs.pack.acquire_location(old.id)!
  const id = await write(5000, 6)
  expect(pending()).toMatchObject({ blob_id: id, used_bytes: 0 })
  expect(await repo.blobs.read_all(id)).toEqual(bytes(5000, 6))
  repo.db.exec('UPDATE blob_unreferenced SET since=100')
  await processPendingPackMove(repo)
  expect(entry(blocker)).toMatchObject({ pack_id: destination })
  expect(entry(blocker).id).not.toBe(old.id)
  expect(pending()).toMatchObject({ used_bytes: 1500, used_records: 1, waiting_for: old.id })
  expect(repo.db.prepare('SELECT * FROM blob_pack_retired_segments').get()?.location_id).toBe(old.id)
  const data = await fs.readFile(repo.blobs.pack.pack_path(old.pack_id))
  expect(data.subarray(lease.payload_offset, lease.payload_offset + lease.payload_length)).toEqual(bytes(1500, 2))
  await repo.blobs.pack.release_location(lease.id)
  await restart()
  expect(pending()).toMatchObject({ used_bytes: 1500, used_records: 1, waiting_for: null })
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(pending()).toBeUndefined()
  expect(entry(id).pack_id).toBe(old.pack_id)
  expect(await repo.blob_store.resolve_path(id)).toBeNull()
  expect(await repo.blobs.read_all(id)).toEqual(bytes(5000, 6))
  expect(await repo.blobs.read_all(blocker)).toEqual(bytes(1500, 2))
  expect([clock(id), clock(blocker)]).toEqual([100, 100])
  for (const pack of repo.blobs.pack.packs()) expect(pack_layout_issue(repo.db, pack.id)).toBeNull()
})

test('staged upload and verified scratch survive restart, then return to the same Pack', async () => {
  const a = await write(4096, 1)
  const blocker = await write(8192, 2)
  const b = await write(4096, 3)
  await free(a)
  await free(b)
  const data = bytes(7000, 9)
  const id = createHash('sha256').update(data).digest('hex')
  const stage = path.join(tmp, 'upload')
  await fs.writeFile(stage, data)
  await repo.blobs.write_staged_file(stage, id, metadata, 'source', data.length)
  await fs.unlink(stage)
  expect(await processPendingPackMove(repo)).toBe(true)
  expect(entry(blocker)).toBeUndefined()
  expect(await repo.blobs.read_all(blocker)).toEqual(bytes(8192, 2))
  expect(pending()).toMatchObject({ used_bytes: 8192 - 64, used_records: 1 })
  await restart()
  expect(await processPendingPackMove(repo)).toBe(true)
  expect(pending()).toMatchObject({ used_bytes: 8192 - 64 + 7000, used_records: 2, packed: 1 })
  await processPendingPackMove(repo)
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(await repo.blob_store.resolve_path(blocker)).toBeNull()
  expect(entry(id).pack_id).toBe(entry(blocker).pack_id)
  expect(await repo.blobs.read_all(blocker)).toEqual(bytes(8192, 2))
  expect(repo.blobs.pack.packs()).toHaveLength(1)
})

test('C creates a new Pack if displacement exceeds the goal budget', async () => {
  const a = await write(1024, 1)
  await write(14336, 2)
  const b = await write(1024, 3)
  await free(a)
  await free(b)
  const id = await write(1900, 4)
  expect(entry(id)).toBeDefined()
  expect(pending()).toBeUndefined()
  expect(repo.blobs.pack.packs()).toHaveLength(2)
})

test('a failed switch charges the write, keeps the source and never resets the 64-record cap', async () => {
  const { blocker } = await fragmented()
  const old = entry(blocker)
  const id = await write(5000, 6)
  repo.db.exec(`UPDATE blob_pack_pending_moves SET used_records=62;
    CREATE TEMP TRIGGER abort_move BEFORE DELETE ON blob_pack_entries BEGIN SELECT RAISE(ABORT, 'abort move'); END;`)
  await expect(processPendingPackMove(repo)).rejects.toThrow('abort move')
  expect(entry(blocker)).toEqual(old)
  expect(pack_layout_issue(repo.db, old.pack_id)).toBeNull()
  await restart()
  expect(pending()).toMatchObject({ used_records: 63, used_bytes: 1500 })
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(pending()).toBeUndefined()
  expect(entry(id).pack_id).not.toEqual(old.pack_id)
  expect(await repo.blob_store.resolve_path(id)).toBeNull()
  expect(await repo.blobs.read_all(id)).toEqual(bytes(5000, 6))
  expect(entry(blocker)).toEqual(old)
})

test('disabled purpose pauses a deferred goal; lost free space takes C without displacing more data', async () => {
  const { blocker } = await fragmented()
  const before = entry(blocker)
  const id = await write(5000, 6)
  await restart([])
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(pending()?.blob_id).toBe(id)
  await restart()
  await write(4096, 12)
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(pending()).toBeUndefined()
  expect(entry(blocker)).toEqual(before)
  expect(entry(id).pack_id).not.toEqual(before.pack_id)
  expect(await repo.blobs.read_all(id)).toEqual(bytes(5000, 6))
})

test.each(['records', 'bytes'])('a failed last publication cannot spend extra %s after restart', async limit => {
  const { blocker } = await fragmented()
  const id = await write(5000, 6)
  await processPendingPackMove(repo)
  const old = entry(blocker)
  if (limit === 'records') repo.db.exec('UPDATE blob_pack_pending_moves SET used_records=63')
  else repo.db.exec('UPDATE blob_pack_pending_moves SET used_bytes=4*payload_size-5000')
  repo.db.exec(`CREATE TEMP TRIGGER abort_publish BEFORE INSERT ON blob_pack_entries
    BEGIN SELECT RAISE(ABORT, 'abort publish'); END;`)
  await expect(processPendingPackMove(repo)).rejects.toThrow('abort publish')
  await restart()
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(entry(id)).toBeUndefined()
  expect(entry(blocker)).toEqual(old)
  expect(await repo.blobs.read_all(id)).toEqual(bytes(5000, 6))
  expect(repo.blobs.pack.packs()).toHaveLength(1)
})

test('loose registration and queue insertion roll back together', async () => {
  await fragmented()
  repo.db.exec(`CREATE TEMP TRIGGER reject_queue BEFORE INSERT ON blob_pack_pending_moves
    BEGIN SELECT RAISE(ABORT, 'queue failure'); END;`)
  await expect(write(5000, 6)).rejects.toThrow('queue failure')
  const id = createHash('sha256').update(bytes(5000, 6)).digest('hex')
  expect(repo.db.prepare('SELECT 1 FROM blobs WHERE id=?').get(id)).toBeUndefined()
  expect(pending()).toBeUndefined()
})

test('source corruption blocks Pack relocation before the first write', async () => {
  const { blocker } = await fragmented()
  const id = await write(5000, 6)
  const old = entry(blocker)
  const handle = await fs.open(repo.blobs.pack.pack_path(old.pack_id), 'r+')
  try { await handle.write(Buffer.from([99]), 0, 1, old.payload_offset) } finally { await handle.close() }
  await expect(processPendingPackMove(repo)).rejects.toMatchObject({ fault: { kind: 'payload-hash' } })
  expect(entry(blocker)).toEqual(old)
  expect(pending()).toMatchObject({ used_bytes: 0, blob_id: id })
})

test('a target fsync failure leaves both the segment and the source unchanged in SQLite', async () => {
  const { blocker } = await fragmented()
  const old = entry(blocker)
  const id = await write(5000, 6)
  const layout = repo.db.prepare('SELECT * FROM blob_pack_available_segments ORDER BY id')
  const before = layout.all()
  const handle = await fs.open(repo.blobs.pack.pack_path(old.pack_id), 'r')
  const sync = vi.spyOn(Object.getPrototypeOf(handle), 'sync').mockRejectedValueOnce(new Error('fsync failure'))
  await handle.close()
  await expect(processPendingPackMove(repo)).rejects.toMatchObject({ fault: { kind: 'pack-io' } })
  sync.mockRestore()
  expect(entry(blocker)).toEqual(old)
  expect(layout.all()).toEqual(before)
  expect(pending()).toMatchObject({ blob_id: id, used_bytes: 1500, used_records: 1 })
})

test('an interrupted Pack-to-loose switch rolls back only its published scratch link', async () => {
  const a = await write(4096, 1)
  const blocker = await write(8192, 2)
  const b = await write(4096, 3)
  await free(a)
  await free(b)
  const id = await write(7000, 4)
  repo.db.exec(`CREATE TEMP TRIGGER fail_switch BEFORE DELETE ON blob_pack_entries
    BEGIN SELECT RAISE(ABORT, 'interrupt'); END;`)
  await expect(processPendingPackMove(repo)).rejects.toThrow('interrupt')
  expect(await repo.blob_store.resolve_path(blocker)).not.toBeNull()
  expect(repo.db.prepare('SELECT location_id FROM blob_pack_move_staging').get()?.location_id).toBe(entry(blocker).id)
  await restart()
  expect(await repo.blob_store.resolve_path(blocker)).toBeNull()
  expect(await repo.blobs.read_all(blocker)).toEqual(bytes(8192, 2))
  expect(pending()).toMatchObject({ used_bytes: 8128, used_records: 1 })
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(entry(id).pack_id).not.toBe(entry(blocker).pack_id)
  expect(await repo.blobs.read_all(id)).toEqual(bytes(7000, 4))
})

test('A takes a contiguous hole first; a broken Pack never triggers B or C fallback', async () => {
  const { blocker } = await fragmented()
  const old = entry(blocker)
  const fit = await write(4096, 6)
  expect(entry(fit).record_offset).toBe(4096)
  expect(pending()).toBeUndefined()
  await free(fit)
  await fs.unlink(repo.blobs.pack.pack_path(old.pack_id))
  await expect(write(5000, 6)).rejects.toMatchObject({ fault: { kind: 'pack-missing' } })
  expect(pending()).toBeUndefined()
  expect(repo.blobs.pack.packs()).toHaveLength(1)
})

test('a changed loose source cancels the goal before any displacement', async () => {
  const { blocker } = await fragmented()
  const old = entry(blocker)
  const other = await write(5000, 7)
  await fs.writeFile((await repo.blob_store.resolve_path(other))!, bytes(5000, 8))
  expect(await processPendingPackMove(repo)).toBe(false)
  expect(entry(blocker)).toEqual(old)
  expect(repo.blob_health.status().recent_integrity_incidents[0]?.kind).toBe('loose-hash')
})

test('recovery removes unpublished scratch and never deletes a replaced loose file', async () => {
  await restart([])
  const id = await write(1000, 1)
  await restart()
  const release = repo.blobs.pin(id)
  await migrateLooseToPack(repo, id, 'source')
  release()
  const name = (await repo.blob_store.resolve_path(id))!
  await fs.writeFile(name, 'replacement')
  const token = randomUUID()
  const root = repo.blob_store.write_root('source')
  const stage = path.join(root, `.pack-move-${token}.tmp`)
  await fs.writeFile(stage, 'partial')
  repo.db.prepare('INSERT INTO blob_pack_move_staging(token,root,purpose,blob_id) VALUES(?,?,?,?)')
    .run(token, root, 'source', id)
  await restart()
  expect(await fs.readFile(name, 'utf8')).toBe('replacement')
  await expect(fs.stat(stage)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await repo.blobs.read_all(id)).toEqual(bytes(1000, 1))
})
