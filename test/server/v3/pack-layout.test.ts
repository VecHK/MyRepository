import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, test, vi } from 'vitest'

import type { V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmp: string | undefined
let repo: V3Repository | undefined

async function open() {
  const { open_v3_repository } = await import('../../../src/server/repo/repository')
  const storage = path.join(tmp!, 'storage')
  repo = await open_v3_repository(storage, test_blob_storage(storage), create_test_image_service(), {
    purposes: ['source'],
  })
  return repo
}

async function fixture(size = 64 * 1024) {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-pack-layout-'))
  // Import the entire schema, file format and store only after substituting
  // the constant. Neither the process environment nor production code varies.
  vi.resetModules()
  vi.doMock('../../../src/shared/blob-pack', async importOriginal => ({
    ...await importOriginal<typeof import('../../../src/shared/blob-pack')>(),
    PACK_FILE_BYTES: size,
  }))
  return open()
}

async function close() {
  await repo?.gc.stop()
  repo?.close()
  repo = undefined
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.doUnmock('../../../src/shared/blob-pack')
  await close()
  vi.resetModules()
  if (tmp) await fs.rm(tmp, { recursive: true, force: true })
  tmp = undefined
})

function upload(repo: V3Repository, content: string | Buffer) {
  const bytes = typeof content === 'string' ? Buffer.from(content) : content
  return repo.upload_blob({ bytes, filename: 'test.bin', purpose: 'source' })
}

test('production schema uses 512 MiB and indexed cursors for full and local checks', async () => {
  const { PACK_FILE_BYTES, PACK_HEADER_BYTES } = await import('../../../src/shared/blob-pack')
  const { PACK_SCHEMA_SQL } = await import('../../../src/server/pack/schema')
  const { pack_layout_issue, pack_segment_issue } = await import('../../../src/server/pack/layout')
  expect(PACK_FILE_BYTES).toBe(512 * 1024 * 1024)
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE blob_unreferenced(blob_id TEXT PRIMARY KEY)')
    db.exec(PACK_SCHEMA_SQL)
    const create = db.prepare(`INSERT INTO blob_packs VALUES('pack', 'source', 1, ?, 0)`)
    expect(() => create.run(64 * 1024)).toThrow(/CHECK/)
    create.run(PACK_FILE_BYTES)
    const segment = { id: 1, pack_id: 'pack', offset: PACK_HEADER_BYTES, length: PACK_FILE_BYTES - PACK_HEADER_BYTES }
    db.prepare(`INSERT INTO blob_pack_available_segments VALUES(1, 'pack', ?, ?)`).run(segment.offset, segment.length)
    const prepare = vi.spyOn(db, 'prepare')
    expect(pack_layout_issue(db, 'pack')).toBeNull()
    const full = prepare.mock.calls[0]![0]
    expect(pack_segment_issue(db, 'pack', segment)).toBeNull()
    const local = prepare.mock.calls.at(-1)![0]
    prepare.mockRestore()
    const fullPlan = db.prepare(`EXPLAIN QUERY PLAN ${full}`).all({ pack: 'pack' }).map(row => String(row.detail))
    expect(fullPlan.filter(line => line.startsWith('SEARCH blob_pack_'))).toHaveLength(3)
    expect(fullPlan.join(' ')).not.toContain('TEMP B-TREE')
    const localPlan = db.prepare(`EXPLAIN QUERY PLAN ${local}`).all({ pack: 'pack', start: segment.offset })
    expect(localPlan.filter(row => /SEARCH blob_pack_.*offset[<>]/.test(String(row.detail)))).toHaveLength(6)
  } finally {
    db.close()
  }
})

test.each([64 * 1024, 1024 * 1024])('uses one %i-byte layout for SQL, headers, writes and verification', async size => {
  const repo = await fixture(size)
  const { PACK_HEADER_BYTES, PACK_RECORD_HEADER_BYTES } = await import('../../../src/shared/blob-pack')
  const { decode_pack_header } = await import('../../../src/server/pack/format')
  const { pack_file_readable_sync } = await import('../../../src/server/pack/files')
  const { pack_layout_issue } = await import('../../../src/server/pack/layout')
  const bytes = Buffer.alloc(size - PACK_HEADER_BYTES - PACK_RECORD_HEADER_BYTES, 1)
  const blob = await upload(repo, bytes)
  const pack = repo.blobs.pack.packs()[0]!
  const file = repo.blobs.pack.pack_path(pack.id)
  expect(pack.size).toBe(size)
  expect(pack_file_readable_sync(file)).toBe(true)
  expect(decode_pack_header(await fs.readFile(file), pack.id)).toMatchObject({
    issues: [], header: { file_bytes: size },
  })
  expect(pack_layout_issue(repo.db, pack.id)).toBeNull()
  expect(repo.db.prepare('SELECT 1 FROM blob_pack_available_segments').get()).toBeUndefined()
  expect(() => repo.db.prepare('UPDATE blob_packs SET size=?').run(size + 1)).toThrow(/CHECK/)
  expect(() => repo.db.exec(`UPDATE blob_pack_entries SET record_length=record_length+1,
    payload_length=payload_length+1`)).toThrow(/CHECK/)
  expect(() => repo.db.prepare(`INSERT INTO blob_pack_available_segments(pack_id,offset,length)
    VALUES(?,?,1)`).run(pack.id, size)).toThrow(/CHECK/)
  expect(() => repo.db.prepare(`INSERT INTO blob_pack_retired_segments(location_id,pack_id,offset,length)
    VALUES(1,?,?,1)`).run(pack.id, size)).toThrow(/CHECK/)
  expect((await repo.blobs.read_all(blob.id)).equals(bytes)).toBe(true)
  await upload(repo, 'next pack')
  await repo.gc.run('verify')
  expect(repo.gc.status().pack_check).toMatchObject({ packs: 2, bytes: 2 * size, issues: 0 })
})

test('validates once per open, then seeks neighbors; maintenance always checks the full layout', async () => {
  const first = await fixture()
  const layout = await import('../../../src/server/pack/layout')
  const full = vi.spyOn(layout, 'pack_layout_issue')
  const local = vi.spyOn(layout, 'pack_segment_issue')
  await upload(first, 'first')
  await upload(first, 'second')
  expect(full).toHaveBeenCalledTimes(1)
  expect(local).toHaveBeenCalledTimes(2)
  await close()
  const second = await open()
  await upload(second, 'third')
  expect(full).toHaveBeenCalledTimes(2)
  await second.gc.run('scan')
  await second.gc.run('verify')
  expect(full).toHaveBeenCalledTimes(4)
})

test.each(['write', 'scan', 'verify'] as const)('detects a distant gap before %s and preserves the file', async op => {
  const initial = await fixture()
  const first = await upload(initial, 'first')
  await upload(initial, 'second')
  if (op === 'scan') await initial.gc.run('scan')
  const scan = initial.gc.status().scan
  const file = initial.blobs.pack.pack_path(initial.blobs.pack.packs()[0]!.id)
  const before = await fs.readFile(file)
  initial.db.prepare('DELETE FROM blob_pack_entries WHERE blob_id=?').run(first.id)
  if (op === 'write') await close()
  const current = op === 'write' ? await open() : initial
  await expect(op === 'write' ? upload(current, 'third') : current.gc.run(op))
    .rejects.toMatchObject({ fault: { kind: 'pack-layout', operation: op } })
  expect((await fs.readFile(file)).equals(before)).toBe(true)
  expect(current.db.prepare(`SELECT 1 FROM sqlite_temp_master WHERE name='gc_pack_entries'`).get()).toBeUndefined()
  if (op === 'scan') {
    expect(current.gc.status().scan).toBe(scan)
    expect(current.db.prepare('SELECT count(*) AS n FROM blob_pack_gc_entries').get()?.n).toBe(2)
  }
})

test('rejects stale segment identities, gaps, and overlapping live or retired neighbors', async () => {
  const repo = await fixture()
  const { pack_segment_issue } = await import('../../../src/server/pack/layout')
  await upload(repo, 'left')
  const middle = await upload(repo, 'middle')
  await upload(repo, 'right')
  const [entry] = repo.blobs.pack.entries_for_blob(middle.id)
  const db = repo.db
  db.prepare('DELETE FROM blob_pack_entries WHERE id=?').run(entry.id)
  db.prepare('INSERT INTO blob_pack_available_segments(pack_id,offset,length) VALUES(?,?,?)')
    .run(entry.pack_id, entry.record_offset, entry.record_length)
  const segment = db.prepare('SELECT * FROM blob_pack_available_segments WHERE offset=?')
    .get(entry.record_offset) as { id: number; pack_id: string; offset: number; length: number }
  const check = () => pack_segment_issue(db, entry.pack_id, segment)
  expect(check()).toBeNull()
  expect(pack_segment_issue(db, entry.pack_id, { ...segment, id: -1 })).not.toBeNull()
  expect(pack_segment_issue(db, entry.pack_id, { ...segment, length: segment.length - 1 })).not.toBeNull()
  for (const offset of [segment.offset - 1, segment.offset, segment.offset + 1, segment.offset + segment.length]) {
    db.prepare('INSERT INTO blob_pack_retired_segments VALUES(?,?,?,1)').run(entry.id, entry.pack_id, offset)
    expect(check()).not.toBeNull()
    db.prepare('DELETE FROM blob_pack_retired_segments WHERE location_id=?').run(entry.id)
  }
  db.exec('UPDATE blob_pack_entries SET record_offset=record_offset+1, payload_offset=payload_offset+1')
  expect(check()).not.toBeNull()
})

test('a cached write blocks before touching an overlapping retired record', async () => {
  const repo = await fixture()
  await upload(repo, 'live')
  const file = repo.blobs.pack.pack_path(repo.blobs.pack.packs()[0]!.id)
  const before = await fs.readFile(file)
  repo.db.exec(`INSERT INTO blob_pack_retired_segments(location_id,pack_id,offset,length)
    SELECT 100, pack_id, offset+1, 64 FROM blob_pack_available_segments`)
  await expect(upload(repo, 'blocked')).rejects.toMatchObject({ fault: { kind: 'pack-layout' } })
  expect((await fs.readFile(file)).equals(before)).toBe(true)
})

test('the last reader cannot return a damaged quarantine to writable space', async () => {
  const repo = await fixture()
  const { with_v3_transaction } = await import('../../../src/server/db')
  const blob = await upload(repo, 'leased')
  const pack = repo.blobs.pack
  const [entry] = pack.entries_for_blob(blob.id)
  pack.acquire_location(entry.id)
  await pack.with_lock(entry.pack_id, () => with_v3_transaction(repo.db, () => {
    expect(pack.remove_entry_in_transaction(entry.id)).toBe('retired')
  }))
  repo.db.exec('UPDATE blob_pack_available_segments SET length=length-1')
  await expect(pack.release_location(entry.id)).rejects.toMatchObject({ fault: { kind: 'pack-layout' } })
  expect(repo.db.prepare('SELECT location_id FROM blob_pack_retired_segments').get()?.location_id).toBe(entry.id)
})

test.each([false, true])('recovery releases quarantine only after validation (gap=%s)', async gap => {
  const initial = await fixture()
  await upload(initial, 'quarantined first')
  await upload(initial, 'quarantined second')
  initial.db.exec(`INSERT INTO blob_pack_retired_segments(location_id,pack_id,offset,length)
    SELECT id, pack_id, record_offset, record_length FROM blob_pack_entries;
    DELETE FROM blob_pack_entries`)
  if (gap) initial.db.exec('UPDATE blob_pack_available_segments SET length=length-1')
  await close()
  const current = await open()
  expect(current.db.prepare('SELECT COUNT(*) AS n FROM blob_pack_retired_segments').get()?.n).toBe(gap ? 2 : 0)
  if (gap) {
    expect(current.blob_health.current_fault()).toMatchObject({ kind: 'pack-layout', operation: 'startup' })
  } else {
    expect(current.blob_health.current_fault()).toBeNull()
    const { PACK_FILE_BYTES, PACK_HEADER_BYTES } = await import('../../../src/shared/blob-pack')
    expect(current.db.prepare('SELECT offset, length FROM blob_pack_available_segments').all()).toEqual([
      { offset: PACK_HEADER_BYTES, length: PACK_FILE_BYTES - PACK_HEADER_BYTES },
    ])
  }
})

test('verification streams across free and retired space; scan excludes mid-scan writes', async () => {
  const repo = await fixture()
  const left = await upload(repo, 'left')
  const retired = await upload(repo, 'retired')
  const free = await upload(repo, 'free')
  const right = await upload(repo, 'right')
  const db = repo.db
  db.prepare(`INSERT INTO blob_pack_retired_segments(location_id,pack_id,offset,length)
    SELECT id, pack_id, record_offset, record_length FROM blob_pack_entries WHERE blob_id=?`).run(retired.id)
  db.prepare(`INSERT INTO blob_pack_available_segments(pack_id,offset,length)
    SELECT pack_id, record_offset, record_length FROM blob_pack_entries WHERE blob_id=?`).run(free.id)
  db.prepare('DELETE FROM blob_pack_entries WHERE blob_id IN (?,?)').run(retired.id, free.id)
  db.prepare('DELETE FROM blobs WHERE id IN (?,?)').run(retired.id, free.id)
  await repo.gc.run('verify')
  expect(repo.gc.status().pack_check).toMatchObject({ bytes: 64 * 1024, issues: 0 })
  const pack = repo.blobs.pack
  const healthy = pack.assert_registered_pack_healthy.bind(pack)
  vi.spyOn(pack, 'assert_registered_pack_healthy').mockImplementationOnce(async (id, options) => {
    await upload(repo, 'written during scan')
    await healthy(id, options)
  })
  await repo.gc.run('scan')
  const candidates = db.prepare('SELECT blob_id FROM blob_pack_gc_entries WHERE candidate IS NOT NULL')
  expect(candidates.all().map(row => row.blob_id).sort()).toEqual([left.id, right.id].sort())
  await repo.gc.run('scan')
  expect(candidates.all()).toHaveLength(3)
})
