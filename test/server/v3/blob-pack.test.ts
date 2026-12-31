import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import sharp from 'sharp'

import { createApi } from '../../../src/server/api'
import { PACK_FILE_BYTES, PACK_HEADER_BYTES, PACK_RECORD_HEADER_BYTES } from '../../../src/shared/blob-pack'
import { setPackThresholdMiB } from '../../../src/server/pack/preferences'
import { encode_pack_header } from '../../../src/server/pack/format'
import { with_v3_transaction } from '../../../src/server/db'
import { listCandidates } from '../../../src/server/gc/inventory'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmp: string
let storage_path: string
let repo: V3Repository

async function open(pack = true): Promise<V3Repository> {
  return open_v3_repository(
    storage_path,
    test_blob_storage(storage_path),
    create_test_image_service(),
    { purposes: pack ? ['source', 'thumbnail'] : [] },
  )
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-pack-'))
  storage_path = path.join(tmp, 'storage')
  repo = await open()
  await fs.mkdir(repo.blob_store.write_root('source'), { recursive: true })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await repo.gc.stop()
  repo.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

async function upload(repo: V3Repository, data: string | Buffer, purpose = 'source') {
  return repo.upload_blob({
    bytes: typeof data === 'string' ? Buffer.from(data) : data,
    filename: 'a.bin',
    purpose,
  })
}

async function reopen(pack: boolean): Promise<void> {
  await repo.gc.stop()
  repo.close()
  repo = await open(pack)
}

function binary_parser(res: NodeJS.ReadableStream, callback: (err: Error | null, body?: unknown) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
  res.on('error', (error: Error) => callback(error))
}

describe('Pack first version', () => {
  test('small new blobs become fixed-size Packs with reusable space and support HTTP Range', async () => {
    const content = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz')
    const meta = await upload(repo, content)
    const packs = repo.db.prepare('SELECT * FROM blob_packs').all() as Array<{ id: string; purpose: string; size: number }>
    expect(packs).toHaveLength(1)
    expect(packs[0]).toMatchObject({ purpose: 'source', size: PACK_FILE_BYTES })
    const file_path = repo.blobs.pack.pack_path(packs[0]!.id)
    expect((await fs.stat(file_path)).size).toBe(PACK_FILE_BYTES)
    const entries = repo.db.prepare('SELECT * FROM blob_pack_entries').all() as Array<{
      blob_id: string
      record_offset: number
      payload_offset: number
      record_length: number
      payload_length: number
    }>
    expect(entries).toHaveLength(1)
    expect(entries[0]!.blob_id).toBe(meta.id)
    expect(entries[0]!.payload_offset).toBe(entries[0]!.record_offset + PACK_RECORD_HEADER_BYTES)
    expect(entries[0]!.record_length).toBe(entries[0]!.payload_length + PACK_RECORD_HEADER_BYTES)
    expect(entries[0]!.record_offset).toBe(PACK_HEADER_BYTES)
    const available = repo.db.prepare('SELECT offset, length FROM blob_pack_available_segments').all() as Array<{ offset: number; length: number }>
    expect(available).toEqual([{
      offset: PACK_HEADER_BYTES + entries[0]!.record_length,
      length: PACK_FILE_BYTES - PACK_HEADER_BYTES - entries[0]!.record_length,
    }])
    expect(await repo.blob_exists(meta.id)).toBe(true)

    const app = createApi(repo)
    const response = await hono_request(app)
      .get(`/blobs/${meta.id}`)
      .set('Range', 'bytes=3-9')
      .buffer(true)
      .parse(binary_parser)
    expect(response.status).toBe(206)
    expect((response.body as Buffer).toString()).toBe('3456789')
    expect((await hono_request(app).head(`/blobs/${meta.id}`)).status).toBe(200)
  })

  test('HTTP multipart uploads are copied into a Pack and remain downloadable', async () => {
    const app = createApi(repo)
    const upload_bytes = Buffer.alloc(1024 * 1024 + 37)
    for (let index = 0; index < upload_bytes.length; index += 1) upload_bytes[index] = (index * 17) & 0xff
    const uploaded = await hono_request(app)
      .post('/blobs')
      .field('purpose', 'source')
      .attach('file', upload_bytes, 'packed-upload.bin')
    expect(uploaded.status, uploaded.text).toBe(200)
    const id = String(uploaded.body.id)
    const hash = id.slice('$blob_'.length)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(hash)).toBeDefined()
    expect(await repo.blob_store.resolve_path(hash)).toBeNull()
    const downloaded = await hono_request(app).get(`/blobs/${id}`).buffer(true).parse(binary_parser)
    expect(downloaded.status).toBe(200)
    expect(Buffer.compare(downloaded.body as Buffer, upload_bytes)).toBe(0)
  })

  test('deduplicates against any existing copy regardless of current purpose or Pack setting', async () => {
    const first = await upload(repo, 'same-content', 'source')
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_pack_entries').get()?.n).toBe(1)
    const second = await upload(repo, 'same-content', 'thumbnail')
    expect(second.id).toBe(first.id)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_pack_entries').get()?.n).toBe(1)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_packs').get()?.n).toBe(1)
    expect(await repo.blob_store.resolve_path(first.id)).toBeNull()
  })

  test('concurrent uploads of the same new content commit only one physical record', async () => {
    const bytes = Buffer.from('concurrent-content')
    const [left, right] = await Promise.all([
      repo.upload_blob({ bytes, filename: 'a.bin', purpose: 'source' }),
      repo.upload_blob({ bytes, filename: 'a.bin', purpose: 'thumbnail' }),
    ])
    expect(left.id).toBe(right.id)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_pack_entries').get()?.n).toBe(1)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_packs').get()?.n).toBe(1)
  })

  test('duplicate-upload reuse and GC deletion of the same content are serialized', async () => {
    const bytes = Buffer.from('dedup-versus-clean')
    const existing = await upload(repo, bytes, 'preview')
    await repo.gc.run('scan')
    const candidates = listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now())
    expect(candidates.rows).toHaveLength(1)

    let entered!: () => void
    const at_check = new Promise<void>(resolve => { entered = resolve })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const methods = repo.blobs as unknown as {
      readable_location(id: string): Promise<'loose' | 'pack' | null>
    }
    const spy = vi.spyOn(methods, 'readable_location').mockImplementation(async () => {
      entered()
      await gate
      return 'loose'
    })
    let clean_finished = false
    const reupload = repo.upload_blob({ bytes, filename: 'a.bin', purpose: 'source' })
    await at_check
    const cleaning = repo.gc.run('clean', {
      scan: candidates.scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: true,
      keys: [],
    }).then(() => { clean_finished = true })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(clean_finished).toBe(false)
    expect(await repo.blob_store.resolve_path(existing.id)).not.toBeNull()
    release()
    await reupload
    await cleaning
    spy.mockRestore()
    expect(repo.get_blob_meta(existing.id)).not.toBeNull()
    expect(await repo.blob_store.resolve_path(existing.id)).not.toBeNull()
    expect(await repo.blobs.read_all(existing.id)).toEqual(bytes)
    expect(repo.gc.status().latest).toMatchObject({ removed: 0, failed: 0 })
  })

  test('disabling Pack affects only new physical writes; old Packs and duplicate reuse remain available', async () => {
    const packed = await upload(repo, 'packed-survives-disable')
    const pack = repo.db.prepare('SELECT id FROM blob_packs').get() as { id: string }
    await reopen(false)
    expect(await repo.blob_exists(packed.id)).toBe(true)
    expect(await repo.blobs.read_all(packed.id)).toEqual(Buffer.from('packed-survives-disable'))
    const reused = await upload(repo, 'packed-survives-disable', 'thumbnail')
    expect(reused.id).toBe(packed.id)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_packs').get()?.n).toBe(1)
    const loose = await upload(repo, 'stays-loose-when-disabled')
    expect(await repo.blob_store.resolve_path(loose.id)).not.toBeNull()
    await reopen(true)
    const duplicate_of_loose = await upload(repo, 'stays-loose-when-disabled', 'thumbnail')
    expect(duplicate_of_loose.id).toBe(loose.id)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_packs').get()?.n).toBe(1)
    expect(repo.blobs.pack.pack_path(pack.id)).toContain('.packs')
  })

  test('threshold is inclusive and an oversized blob stays loose', async () => {
    setPackThresholdMiB(repo.db, 16)
    await repo.gc.stop()
    repo.close()
    const exact = Buffer.alloc(16 * 1024 * 1024, 1)
    const above = Buffer.alloc(16 * 1024 * 1024 + 1, 2)
    repo = await open()
    const exact_meta = await upload(repo, exact)
    const above_meta = await upload(repo, above)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(exact_meta.id)).toBeDefined()
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(above_meta.id)).toBeUndefined()
    expect(await repo.blob_store.resolve_path(above_meta.id)).not.toBeNull()
  })

  test('changing the threshold never migrates existing Packs or loose files', async () => {
    const old_packed_bytes = Buffer.alloc(17 * 1024 * 1024, 3)
    const old_packed = await upload(repo, old_packed_bytes)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(old_packed.id)).toBeDefined()
    setPackThresholdMiB(repo.db, 16)
    const new_loose_bytes = Buffer.alloc(17 * 1024 * 1024, 4)
    const new_loose = await upload(repo, new_loose_bytes)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(new_loose.id)).toBeUndefined()
    expect(await repo.blob_store.resolve_path(new_loose.id)).not.toBeNull()
    setPackThresholdMiB(repo.db, 256)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(new_loose.id)).toBeUndefined()
    expect(await repo.blob_store.resolve_path(new_loose.id)).not.toBeNull()
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(old_packed.id)).toBeDefined()
    const reused = await upload(repo, old_packed_bytes)
    expect(reused.id).toBe(old_packed.id)
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_pack_entries WHERE blob_id=?')
      .get(old_packed.id)?.n).toBe(1)
  })

  test('cleanup removes a Pack location, returns its space, and retains the now-empty Pack', async () => {
    const meta = await upload(repo, 'read-protected')
    const entry = repo.db.prepare('SELECT id FROM blob_pack_entries WHERE blob_id=?').get(meta.id) as { id: number }
    await repo.gc.run('scan')
    const candidates = listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now())
    expect(candidates.rows).toHaveLength(1)
    expect(candidates.rows[0]).toMatchObject({ kind: 'pack', blob_id: `$blob_${meta.id}` })
    await repo.gc.run('clean', {
      scan: candidates.scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: true,
      keys: [],
    })
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE id=?').get(entry.id)).toBeUndefined()
    expect(repo.db.prepare('SELECT 1 FROM blobs WHERE id=?').get(meta.id)).toBeUndefined()
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_packs').get()?.n).toBe(1)
    const pack = repo.db.prepare('SELECT id FROM blob_packs').get() as { id: string }
    expect((await fs.stat(repo.blobs.pack.pack_path(pack.id))).size).toBe(PACK_FILE_BYTES)
    const available = repo.db.prepare('SELECT offset, length FROM blob_pack_available_segments').all()
    expect(available).toEqual([{ offset: PACK_HEADER_BYTES, length: PACK_FILE_BYTES - PACK_HEADER_BYTES }])
    expect(repo.gc.status().latest).toMatchObject({ removed: 1, failed: 0 })
    const replacement = await upload(repo, 'replacement')
    expect(repo.db.prepare('SELECT count(*) AS n FROM blob_packs').get()?.n).toBe(1)
    expect(await repo.blob_exists(replacement.id)).toBe(true)
    expect(repo.db.prepare('SELECT record_offset FROM blob_pack_entries WHERE blob_id=?').get(replacement.id))
      .toEqual({ record_offset: PACK_HEADER_BYTES })
  })

  test('re-referencing a blob clears its Pack candidate before another scan', async () => {
    const meta = await upload(repo, 'becomes-referenced')
    await repo.gc.run('scan')
    expect(listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now()).total).toBe(1)
    expect(repo.gc.status()).toMatchObject({ unused: 1, unused_bytes: 'becomes-referenced'.length })
    await repo.add_item({ role: 'file', title: 'keeps the pack record', blob_id: meta.id })
    expect(repo.db.prepare('SELECT candidate FROM blob_pack_gc_entries WHERE blob_id=?').get(meta.id))
      .toEqual({ candidate: null })
    expect(listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now()).total).toBe(0)
    expect(repo.gc.status()).toMatchObject({ unused: 0, unused_bytes: 0 })
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(meta.id)).toBeDefined()
  })

  test('a blob with both a loose copy and a Pack copy keeps metadata until the last location is cleaned', async () => {
    const bytes = Buffer.from('mixed-locations')
    const loose = await upload(repo, bytes, 'preview')
    const pack_meta = await repo.blobs.pack.try_write({
      id: loose.id,
      payload_size: bytes.byteLength,
      metadata: { mime: 'text/plain', width: null, height: null },
      purpose: 'source',
      source: { kind: 'bytes', bytes },
    })
    expect(pack_meta?.id).toBe(loose.id)
    await repo.gc.run('scan')
    const candidates = listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now())
    expect(candidates.rows.map(row => row.kind).sort()).toEqual(['loose', 'pack'])
    const first = candidates.rows[0]!
    await repo.gc.run('clean', {
      scan: candidates.scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: false,
      keys: [first.key!],
    })
    expect(repo.get_blob_meta(loose.id)).not.toBeNull()
    expect(repo.gc.status().latest).toMatchObject({ removed: 1, failed: 0 })
    await repo.gc.run('scan')
    await repo.gc.run('clean', {
      scan: repo.gc.status().scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: true,
      keys: [],
    })
    expect(repo.get_blob_meta(loose.id)).toBeNull()
    expect(await repo.blob_exists(loose.id)).toBe(false)
  })

  test('a logically deleted record stays readable until the existing reader releases its lease', async () => {
    const meta = await upload(repo, 'still-readable')
    const reader = await repo.open_blob(meta.id)
    expect(reader).not.toBeNull()
    const location = repo.blobs.pack.entries_for_blob(meta.id)[0]!
    const pack = location.pack_id
    await repo.gc.run('scan')
    const candidates = listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now())
    await repo.gc.run('clean', {
      scan: candidates.scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: true,
      keys: [],
    })
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE id=?').get(location.id)).toBeUndefined()
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_retired_segments WHERE location_id=?').get(location.id)).toBeDefined()
    expect(repo.db.prepare('SELECT 1 FROM blobs WHERE id=?').get(meta.id)).toBeUndefined()
    const chunks: Buffer[] = []
    for await (const chunk of reader!.create_stream(0, reader!.size - 1)) chunks.push(chunk as Buffer)
    expect(Buffer.concat(chunks).toString()).toBe('still-readable')
    reader!.release()
    for (let index = 0; index < 20; index += 1) {
      if (repo.db.prepare('SELECT 1 FROM blob_pack_retired_segments WHERE location_id=?').get(location.id) === undefined) break
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_retired_segments WHERE location_id=?').get(location.id)).toBeUndefined()
    expect(repo.db.prepare('SELECT offset, length FROM blob_pack_available_segments WHERE pack_id=?').get(pack))
      .toEqual({ offset: PACK_HEADER_BYTES, length: PACK_FILE_BYTES - PACK_HEADER_BYTES })
  })

  test('startup turns reader quarantine left by a previous process back into reusable space', async () => {
    const meta = await upload(repo, 'quarantined-at-restart')
    const location = repo.blobs.pack.entries_for_blob(meta.id)[0]!
    with_v3_transaction(repo.db, () => {
      repo.db.prepare('DELETE FROM blob_pack_entries WHERE id=?').run(location.id)
      repo.db.prepare(`INSERT INTO blob_pack_retired_segments(location_id, pack_id, offset, length)
        VALUES (?, ?, ?, ?)`).run(location.id, location.pack_id, location.record_offset, location.record_length)
      repo.db.prepare('DELETE FROM blobs WHERE id=?').run(meta.id)
    })
    await reopen(true)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_retired_segments').all()).toEqual([])
    expect(repo.db.prepare('SELECT offset, length FROM blob_pack_available_segments WHERE pack_id=?')
      .get(location.pack_id))
      .toEqual({ offset: PACK_HEADER_BYTES, length: PACK_FILE_BYTES - PACK_HEADER_BYTES })
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries').all()).toEqual([])
  })

  test('light scan counts Pack files once and deep verification reads Pack and loose copies sequentially', async () => {
    const packed = await upload(repo, 'packed-content')
    const loose = await upload(repo, 'loose-content', 'preview')
    await repo.gc.run('scan')
    const status = repo.gc.status()
    expect(status.pack_check.checked_at).toBeNull()
    expect(status).toMatchObject({ files: 2, bytes: PACK_FILE_BYTES + 'loose-content'.length, issues: 0 })
    await repo.gc.run('verify')
    const clean = repo.gc.status().pack_check
    expect(clean).toMatchObject({ packs: 1, files: 2, issues: 0, error: null })
    expect(clean.bytes).toBeGreaterThan(PACK_FILE_BYTES)

    const entry = repo.db.prepare('SELECT pack_id, payload_offset FROM blob_pack_entries WHERE blob_id=?')
      .get(packed.id) as { pack_id: string; payload_offset: number }
    const handle = await fs.open(repo.blobs.pack.pack_path(entry.pack_id), 'r+')
    try { await handle.write(Buffer.from('X'), 0, 1, entry.payload_offset) } finally { await handle.close() }
    const loose_path = await repo.blob_store.resolve_path(loose.id)
    const loose_handle = await fs.open(loose_path!, 'r+')
    try { await loose_handle.write(Buffer.from('X'), 0, 1, 0) } finally { await loose_handle.close() }
    await repo.gc.run('verify')
    const bad = repo.gc.status().pack_check
    expect(bad.issues).toBe(2)
    expect(bad.report.map(issue => issue.kind).sort()).toEqual(['content', 'loose'])
    expect(bad.report.find(issue => issue.kind === 'content')?.blob_id).toBe(packed.id)
    expect(bad.report.find(issue => issue.kind === 'loose')?.blob_id).toBe(loose.id)
  })

  test('light scan reports an unregistered sparse Pack file without deleting it', async () => {
    const directory = repo.blobs.pack.pack_directory_for_purpose('source')
    await fs.mkdir(directory, { recursive: true })
    const id = '12345678-1234-4234-8234-123456789abc'
    const file = path.join(directory, `${id}.pack`)
    const handle = await fs.open(file, 'wx')
    try {
      await handle.truncate(PACK_FILE_BYTES)
      await handle.write(encode_pack_header(id), 0, PACK_HEADER_BYTES, 0)
    } finally { await handle.close() }
    await repo.gc.run('scan')
    expect(repo.db.prepare('SELECT registered, issue FROM blob_pack_gc_files WHERE pack_id=?').get(id))
      .toEqual({ registered: 0, issue: '未登记 Pack' })
    expect(repo.gc.status().issues).toBe(1)
    expect((await fs.stat(file)).size).toBe(PACK_FILE_BYTES)
    await repo.gc.run('verify')
    expect(repo.gc.status().pack_check.report).toEqual([
      expect.objectContaining({ kind: 'pack-file', message: expect.stringContaining('未登记') }),
    ])
  })

  test('deep verification reports a damaged Pack header and a missing Pack without failing navigation', async () => {
    const meta = await upload(repo, 'pack-validation')
    const entry = repo.db.prepare('SELECT pack_id FROM blob_pack_entries WHERE blob_id=?')
      .get(meta.id) as { pack_id: string }
    const file = repo.blobs.pack.pack_path(entry.pack_id)
    const handle = await fs.open(file, 'r+')
    try { await handle.write(Buffer.from('XXXXXXXX'), 0, 8, 0) } finally { await handle.close() }
    await repo.gc.run('verify')
    expect(repo.gc.status().pack_check.issues).toBeGreaterThan(0)
    expect(repo.gc.status().pack_check.report.some(issue => issue.kind === 'pack' && issue.message.includes('魔数')))
      .toBe(true)
    await repo.gc.run('scan')
    expect(repo.gc.status().issues).toBeGreaterThan(0)
    await fs.rm(file)
    await repo.gc.run('verify')
    expect(repo.gc.status().pack_check.report.some(issue => issue.message.includes('Pack 文件缺失'))).toBe(true)
  })

  test('a missing empty Pack is counted as an issue', async () => {
    const meta = await upload(repo, 'pack-becomes-empty')
    await repo.gc.run('scan')
    await repo.gc.run('clean', {
      scan: repo.gc.status().scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: true,
      keys: [],
    })
    const pack = repo.db.prepare('SELECT id FROM blob_packs').get() as { id: string }
    await fs.rm(repo.blobs.pack.pack_path(pack.id))
    await repo.gc.run('scan')
    expect(repo.gc.status()).toMatchObject({ files: 0, bytes: 0, issues: 1 })
    expect(repo.db.prepare('SELECT present, issue FROM blob_pack_gc_files WHERE pack_id=?').get(pack.id))
      .toEqual({ present: 0, issue: 'Pack 文件缺失' })
    expect(repo.get_blob_meta(meta.id)).toBeNull()
  })

  test('verify failure keeps the last GC inventory valid and does not block cleanup', async () => {
    await upload(repo, 'verify-failure-isolated')
    await repo.gc.run('scan')
    const candidates = listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now())
    const spy = vi.spyOn(repo.blobs.pack, 'with_lock').mockRejectedValueOnce(new Error('simulated verify failure'))
    await expect(repo.gc.run('verify')).rejects.toThrow('simulated verify failure')
    spy.mockRestore()
    expect(repo.gc.status().error).toBeNull()
    expect(repo.gc.status().pack_check.error).toContain('simulated verify failure')
    await repo.gc.run('clean', {
      scan: candidates.scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: true,
      keys: [],
    })
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries').all()).toEqual([])
    expect(repo.gc.status().latest).toMatchObject({ removed: 1, failed: 0 })
  })

  test('cleanup keeps the last readable loose copy while a registered Pack file is missing', async () => {
    const bytes = Buffer.from('readable-loose-copy')
    const loose = await upload(repo, bytes, 'preview')
    await repo.blobs.pack.try_write({
      id: loose.id,
      payload_size: bytes.byteLength,
      metadata: { mime: 'text/plain', width: null, height: null },
      purpose: 'source',
      source: { kind: 'bytes', bytes },
    })
    const entry = repo.db.prepare('SELECT pack_id FROM blob_pack_entries WHERE blob_id=?')
      .get(loose.id) as { pack_id: string }
    await fs.rm(repo.blobs.pack.pack_path(entry.pack_id))
    await repo.gc.run('scan')
    const candidates = listCandidates(repo.db, { tab: 'unused', order: 'largest' }, 0, Date.now())
    const loose_row = candidates.rows.find(row => row.kind === 'loose')!
    await repo.gc.run('clean', {
      scan: candidates.scan,
      filter: { tab: 'unused', order: 'largest' },
      as_of: Date.now(),
      all: false,
      keys: [loose_row.key!],
    })
    expect(repo.get_blob_meta(loose.id)).not.toBeNull()
    expect(await repo.blob_store.resolve_path(loose.id)).not.toBeNull()
    expect(await repo.blobs.read_all(loose.id)).toEqual(bytes)
    expect(repo.gc.status().latest).toMatchObject({ removed: 0, skipped: 1, failed: 0 })
  })

  test('deep verification reports a Pack entry whose Blob metadata row is missing', async () => {
    const meta = await upload(repo, 'missing-metadata-row')
    repo.db.exec('PRAGMA foreign_keys=OFF')
    try {
      repo.db.prepare('DELETE FROM blobs WHERE id=?').run(meta.id)
    } finally {
      repo.db.exec('PRAGMA foreign_keys=ON')
    }
    await repo.gc.run('verify')
    expect(repo.gc.status().pack_check.report).toEqual(
      expect.arrayContaining([expect.objectContaining({ message: 'Blob 元数据缺失' })]),
    )
  })

  test('image rendering reads a packed source without exposing a filesystem path', async () => {
    const png = await sharp({
      create: { width: 48, height: 64, channels: 3, background: '#336699' },
    }).png().toBuffer()
    const source = await repo.upload_blob({ bytes: png, filename: 'cover.png', purpose: 'source' })
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(source.id)).toBeDefined()
    const app = createApi(repo)
    const added = await hono_request(app)
      .post('/action')
      .send({ action: 'addItem', payload: { role: 'image', blob_id: source.id, title: 'packed cover' } })
    expect(added.status, added.text).toBe(200)
    const cover = added.body.cover as { blob_id: string; width: number; height: number } | null
    expect(cover).toMatchObject({ width: 48, height: 64 })
    const thumbnail_id = cover!.blob_id.slice('$blob_'.length)
    expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(thumbnail_id)).toBeDefined()
    expect(await repo.blob_store.resolve_path(source.id)).toBeNull()
  })

  test('preferences expose the five thresholds, default to 256 MiB and reject arbitrary values', async () => {
    const app = createApi(repo)
    const initial = await hono_request(app)
      .post('/action')
      .send({ action: 'getPreferences', payload: {} })
    expect(initial.status, initial.text).toBe(200)
    expect(initial.body).toEqual({
      blob_pack_threshold_mib: 256,
      blob_pack_threshold_options_mib: [16, 32, 64, 128, 256],
      blob_pack_file_bytes: PACK_FILE_BYTES,
      blob_pack_purposes: ['source', 'thumbnail'],
    })
    const invalid = await hono_request(app)
      .post('/action')
      .send({ action: 'setBlobPackThreshold', payload: { threshold_mib: 512 } })
    expect(invalid.status).toBe(400)
    const changed = await hono_request(app)
      .post('/action')
      .send({ action: 'setBlobPackThreshold', payload: { threshold_mib: 64 } })
    expect(changed.status, changed.text).toBe(200)
    expect(changed.body).toEqual({ blob_pack_threshold_mib: 64 })
    const readback = await hono_request(app)
      .post('/action')
      .send({ action: 'getPreferences', payload: {} })
    expect(readback.body.blob_pack_threshold_mib).toBe(64)
  })
})
