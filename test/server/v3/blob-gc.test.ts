import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { extractBlobReferences, formatBlobId, parseBlobId, publicTextureIds } from '../../../src/shared/blob-id'
import { GC_DAY, type GcFilter } from '../../../src/shared/blob-gc'
import { createApi } from '../../../src/server/api'
import { initialize_v3_database, with_v3_transaction } from '../../../src/server/db'
import { DatabaseSync } from 'node:sqlite'
import { V8_SCHEMA_SQL, V3_SCHEMA_VERSION } from '../../../src/server/schema'
import { GC_SQL } from '../../../src/server/gc/schema'
import { BLOB_STATS_SQL } from '../../../src/server/gc/stats'
import { PACK_SCHEMA_SQL } from '../../../src/server/pack/schema'
import { inventoryRoots, stagedPath } from '../../../src/server/gc/files'
import { recoverCleanup } from '../../../src/server/gc/cleanup'
import { listCandidates, references } from '../../../src/server/gc/inventory'
import { gcPolicy, setGcPolicy } from '../../../src/server/gc/policy'
import { BLOB_UNREFERENCED_FLUSH_SQL } from '../../../src/server/gc/references'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { create_test_image_service } from './image-service-fixture'

let tmp: string
let repo: V3Repository
let ssd: string
const epoch = 1700000000000
const filter: GcFilter = { tab: 'unused', order: 'largest' }
const list = () => listCandidates(repo.db, filter, 0, Date.now())
const selection = () => ({ scan: list().scan, filter, all: true, keys: [] as string[], as_of: Date.now() })
const upload = (text: string, purpose = 'source') => repo.upload_blob({ bytes: Buffer.from(text), filename: 'a.txt', purpose })

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-gc-'))
  ssd = path.join(tmp, 'ssd')
  await fs.mkdir(ssd)
  repo = await open_v3_repository(
    path.join(tmp, 'storage'),
    {
      blob_storage_path: path.join(tmp, 'blobs'), blob_storage_locations: { derived: ssd },
    },
    create_test_image_service(),
  )
  await fs.mkdir(repo.blob_store.write_root('source'), { recursive: true })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await repo.gc.stop()
  repo.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

async function options() {
  const tag = await repo.new_tag({ title: 'sys/repository_options' })
  return repo.add_item({ role: 'entity', kind: 'repository-options', tags: [tag.id], title: 'options', attributes: { version: 2, queries: [] } })
}

test('prefixed IDs, raw hashes, serialized textures and repeated references', () => {
  const id = 'a'.repeat(64)
  const publicId = `$blob_${id}`
  expect(formatBlobId(publicId)).toBe(publicId)
  expect(parseBlobId(publicId)).toBe(id)
  expect(parseBlobId(publicId + '0')).toBeNull()
  expect(extractBlobReferences(`${id} /blobs/${publicId} ${'b'.repeat(65)}`)).toEqual(new Set([id]))
  expect(publicTextureIds(JSON.stringify({ source_file_ids: [id], label: id })))
    .toBe(JSON.stringify({ source_file_ids: [publicId], label: id }))
})

test('GC reference flushing uses every blob_id index instead of scanning usage tables', () => {
  const plan = repo.db.prepare(`EXPLAIN QUERY PLAN ${BLOB_UNREFERENCED_FLUSH_SQL}`)
    .all(Date.now()) as Array<{ detail: string }>
  const details = plan.map(row => row.detail)
  expect(details.some(detail => /^SEARCH i USING/.test(detail))).toBe(true)
  expect(details.some(detail => /^SEARCH t USING/.test(detail))).toBe(true)
  expect(details.some(detail => /^SEARCH r USING/.test(detail))).toBe(true)
  expect(details).not.toContain('SCAN item_thumbnails')
  expect(details).not.toContain('SCAN blob_references')
})

test('service start recovers state without scheduling a scan', async () => {
  const { id } = await upload('manual-only')
  repo.db.prepare('UPDATE blob_gc_state SET scanned_at=0, ready=1').run()
  const before = repo.gc.status()
  expect(before.files).toBe(0)

  await repo.gc.start()
  await new Promise(resolve => setTimeout(resolve, 50))

  const after = repo.gc.status()
  expect(after.scan).toBe(before.scan)
  expect(after.task).toBeNull()
  expect(after.files).toBe(0)
  expect(after.progress).toBe(0)
  expect(list().total).toBe(0)
  expect(await repo.blob_exists(id)).toBe(true)
})

test('referrers include shared files, attributes, and text; rollback and rebuild preserve protection', async () => {
  const { id } = await upload('shared')
  const publicId = formatBlobId(id)
  const a = await repo.add_item({ role: 'file', title: 'A', blob_id: id })
  const b = await repo.add_item({ role: 'file', title: 'B', blob_id: id, attributes: { custom: [id, publicId] } })
  const referrer = await repo.add_item({
    role: 'entity',
    kind: 'test',
    title: 'referrer',
    attributes: { background: publicId },
  })
  const doc = await repo.add_item({ role: 'doc', title: 'D', parent_id: repo.get_document_tree().root_id })
  repo.update_item_text(doc.id, { ...repo.get_item_text(doc.id), content: `![](/blobs/${publicId})` })
  const lookup = () => references(repo, publicId, 0)
  expect(lookup().total).toBe(5)
  await repo.delete_item(a.id)
  await repo.delete_item(b.id)
  expect(lookup().rows.map(row => row.source)).toEqual(['attributes', 'document'])
  expect(() => with_v3_transaction(repo.db, () => {
    repo.db.prepare(`UPDATE items SET attributes='{}' WHERE id=?`).run(referrer.id)
    throw new Error('abort')
  })).toThrow('abort')
  repo.db.exec('DELETE FROM blob_references')
  await repo.gc.run('rebuild')
  expect(lookup().total).toBe(2)
  expect(list().total).toBe(0)
  await repo.delete_item(referrer.id)
  await repo.delete_item_recursive(doc.id)
  await repo.gc.run('scan')
  expect(list().total).toBe(1)
  const old = selection()
  await repo.add_item({ role: 'entity', title: 'reuse', kind: 'test', attributes: { image: id } })
  await repo.gc.run('clean', old)
  expect(await repo.blob_exists(id)).toBe(true)
})

test('manual cleanup selects one physical copy and preserves metadata until the final copy', async () => {
  const { id } = await upload('duplicate')
  // Simulate a legacy duplicate created before global content deduplication.
  await repo.blob_store.write_bytes(
    Buffer.from('duplicate'),
    { mime: 'text/plain', width: null, height: null },
    'derived',
  )
  await repo.gc.run('scan')
  const first = list()
  expect(first.total).toBe(2)
  await repo.gc.run('clean', { ...selection(), all: false, keys: [first.rows[0].key!] })
  expect(list().total).toBe(1)
  expect(repo.get_blob_meta(id)).not.toBeNull()
  await repo.gc.run('clean', selection())
  expect(repo.get_blob_meta(id)).toBeNull()
  expect(await repo.blob_exists(id)).toBe(false)
  expect(repo.gc.status().latest).toMatchObject({ removed: 1, bytes: 9, failed: 0 })
})

test.each([7, 30, 365] as const)('policy %i days waits from the later of policy change and last upload', async days => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(epoch)
  const item = await options()
  const { id } = await upload('temporary')
  now.mockReturnValue(epoch + 400 * GC_DAY)
  await repo.gc.run('scan')
  expect(list().rows[0].since).toBe(epoch)
  const policy = setGcPolicy(repo.db, days)
  now.mockReturnValue(epoch + 401 * GC_DAY)
  await repo.update_item(item.id, { attributes: item.attributes })
  expect(setGcPolicy(repo.db, days)).toEqual(policy)
  await upload('temporary')
  expect(list().total).toBe(0)
  const expires = epoch + (401 + days) * GC_DAY
  now.mockReturnValue(expires - 1)
  await repo.gc.run('scan')
  expect(await repo.blob_exists(id)).toBe(true)
  now.mockReturnValue(expires)
  await repo.gc.run('scan')
  expect(await repo.blob_exists(id)).toBe(false)
})

test('unregistered shards use discovery date; switching policy resets the deadline; disabled retains them', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(epoch)
  await options()
  const meta = await repo.blob_store.write_bytes(Buffer.from('orphan'), { mime: 'text/plain', width: null, height: null })
  setGcPolicy(repo.db, 365)
  await repo.gc.run('scan')
  expect(list().rows[0]).toMatchObject({ registered: false, issue: '未登记' })
  now.mockReturnValue(epoch + 40 * GC_DAY)
  setGcPolicy(repo.db, 7)
  await repo.gc.run('scan')
  expect(list().rows[0].since).toBe(epoch)
  setGcPolicy(repo.db, null)
  now.mockReturnValue(epoch + 500 * GC_DAY)
  await repo.gc.run('scan')
  expect(gcPolicy(repo.db).policy.auto_cleanup_days).toBeNull()
  expect(list().total).toBe(1)
  setGcPolicy(repo.db, 7)
  now.mockReturnValue(epoch + 507 * GC_DAY)
  await repo.gc.run('scan')
  expect(await repo.blob_exists(meta.id)).toBe(false)
})

test('offline disks, concurrent jobs, stale snapshots, replaced files and active readers block removal', async () => {
  const { id } = await upload('kept')
  const scan = repo.gc.run('scan')
  expect(() => repo.gc.run('scan')).toThrow()
  await scan
  const old = selection()
  await fs.rename(ssd, ssd + '-offline')
  await expect(repo.gc.run('clean', old)).rejects.toThrow()
  await fs.rename(ssd + '-offline', ssd)
  await repo.gc.run('scan')
  expect(() => repo.gc.run('clean', old)).toThrow()
  const release = repo.blob_store.pin(id)
  await repo.gc.run('clean', selection())
  release()
  expect(repo.gc.status().latest?.skipped).toBe(1)
  const target = (await repo.resolve_blob_path(id))!
  await fs.writeFile(target, 'new content')
  await repo.gc.run('clean', selection())
  expect(await fs.readFile(target, 'utf8')).toBe('new content')
})

test('scan rejects a replaced root directory and preserves the previous snapshot', async () => {
  await upload('root-identity', 'derived')
  await repo.gc.run('scan')
  const before = repo.gc.status()
  expect(before).toMatchObject({ files: 1, issues: 0, error: null })

  await fs.rename(ssd, ssd + '-replaced')
  await fs.mkdir(ssd)
  await expect(repo.gc.run('scan')).rejects.toThrow(/存储位置缺失或已被替换/)

  const after = repo.gc.status()
  expect(after.files).toBe(before.files)
  expect(after.bytes).toBe(before.bytes)
  expect(after.scanned_at).toBe(before.scanned_at)
  expect(after.error).toContain('存储位置缺失或已被替换')
})

test('recovery restores uncommitted renames and completes committed removals once', async () => {
  await upload('recover')
  await repo.gc.run('scan')
  const row = list().rows[0]
  const id = parseBlobId(row.blob_id)!
  const original = (await repo.resolve_blob_path(id))!
  const root = (await inventoryRoots(repo.blob_store)).find(r => r.purpose === 'source')!.root
  const staged = stagedPath(root, row.key!)
  repo.db.exec(`INSERT INTO blob_gc_history(id,mode,started_at) VALUES(1,'manual',1)`)
  for (const committed of [0, 1]) {
    await fs.rename(original, staged)
    if (committed === 1) await fs.writeFile(staged, 'changed-after-commit')
    repo.db.prepare('INSERT INTO blob_gc_pending VALUES(?,?,?,?,1,?)').run(row.key, root, id, row.size, committed)
    await recoverCleanup(repo)
    expect(await repo.blob_exists(id)).toBe(!committed)
  }
  await recoverCleanup(repo)
  expect(repo.gc.status().latest?.removed).toBe(1)
})

const can_test_unreadable_loose_copy = process.platform !== 'win32'
  && (typeof process.getuid !== 'function' || process.getuid() !== 0)
test.skipIf(!can_test_unreadable_loose_copy)(
  'cleanup protects the last readable loose copy and keeps metadata when another loose copy is unreadable',
  async () => {
    const bytes = Buffer.from('unreadable-loose-sibling')
    const meta = await upload(bytes.toString(), 'source')
    await repo.blob_store.write_bytes(
      bytes,
      { mime: 'application/octet-stream', width: null, height: null },
      'derived',
    )
    const unreadable_path = repo.blob_store.path_for_blob(
      repo.blob_store.write_root('derived'),
      meta.id,
    )
    await fs.chmod(unreadable_path, 0o000)
    try {
      await repo.gc.run('scan')
      const candidates = list()
      const readable = candidates.rows.find(row => row.kind === 'loose' && row.purpose === 'source')!
      expect(readable).toBeDefined()
      await repo.gc.run('clean', {
        scan: candidates.scan,
        filter,
        as_of: Date.now(),
        all: false,
        keys: [readable.key!],
      })
      expect(repo.gc.status().latest).toMatchObject({ removed: 0, skipped: 1, failed: 0 })
      expect(repo.get_blob_meta(meta.id)).not.toBeNull()
      expect(repo.db.prepare('SELECT 1 FROM blob_unreferenced WHERE blob_id=?').get(meta.id))
        .toBeDefined()
      expect(await repo.blob_store.resolve_path(meta.id)).not.toBeNull()

      await repo.gc.run('scan')
      expect(repo.gc.status().error).toBeNull()
      expect(repo.get_blob_meta(meta.id)).not.toBeNull()
    } finally {
      await fs.chmod(unreadable_path, 0o600).catch(() => undefined)
    }
  },
)

test('opening schema 3 upgrades once and protects pre-existing attribute and text references', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(V8_SCHEMA_SQL.replace(GC_SQL, '').replace(BLOB_STATS_SQL, '').replace(PACK_SCHEMA_SQL, ''))
    db.exec(`PRAGMA user_version=3;
      INSERT INTO items(id,role,title,attributes,parent_id,order_index,create_date,update_date) VALUES
      (1,'dir','root','{}',NULL,NULL,0,0),(2,'doc','notes','{}',1,0,0,0);`)
    const id = 'c'.repeat(64)
    db.prepare('UPDATE items SET attributes=? WHERE id=2').run(JSON.stringify({ attachments: [id] }))
    db.prepare('INSERT INTO item_texts VALUES(2,?,?)').run(formatBlobId(id), 'revision')
    initialize_v3_database(db)
    initialize_v3_database(db)
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(V3_SCHEMA_VERSION)
    expect(db.prepare('SELECT count(*) AS n FROM blob_uses WHERE blob_id=?').get(id)?.n).toBe(2)
    db.exec(`UPDATE items SET attributes='{}' WHERE id=2`)
    with_v3_transaction(db, () => undefined)
    expect(db.prepare('SELECT source FROM blob_uses WHERE blob_id=?').all(id)).toEqual([{ source: 'document' }])
  } finally { db.close() }
})

test('invalid contents, links and non-shard files are protected, including on repeated scans', async () => {
  const { id } = await upload('original')
  const original = (await repo.resolve_blob_path(id))!
  const link = repo.blob_store.path_for_blob(ssd, id)
  await fs.mkdir(path.dirname(link), { recursive: true })
  await fs.symlink(original, link)
  await fs.writeFile(path.join(ssd, 'notes.txt'), 'keep')
  const invalid = repo.blob_store.path_for_blob(ssd, 'f'.repeat(64))
  await fs.mkdir(path.dirname(invalid), { recursive: true })
  await fs.writeFile(invalid, 'mismatched')
  await repo.gc.run('scan')
  await repo.gc.run('scan')
  expect(repo.gc.status()).toMatchObject({ files: 2, unused: 1, issues: 1 })
  expect(listCandidates(repo.db, { ...filter, tab: 'issues' }, 0, Date.now()).rows[0].issue).toBe('哈希不符')
  expect((await fs.lstat(link)).isSymbolicLink()).toBe(true)
})

test('a failed metadata delete rolls the rename back and remains recoverable', async () => {
  const { id } = await upload('rollback')
  await repo.gc.run('scan')
  repo.db.exec(`CREATE TRIGGER fail_gc BEFORE DELETE ON blobs BEGIN SELECT RAISE(ABORT,'retry'); END;`)
  await repo.gc.run('clean', selection())
  expect(repo.gc.status().latest).toMatchObject({ failed: 1, removed: 0 })
  expect(await fs.readFile((await repo.resolve_blob_path(id))!, 'utf8')).toBe('rollback')
  expect(repo.get_blob_meta(id)).not.toBeNull()
  repo.db.exec('DROP TRIGGER fail_gc')
  await repo.gc.run('scan')
  await repo.gc.run('clean', selection())
  expect(await repo.blob_exists(id)).toBe(false)
})

test('paged all-matching selection respects filters, exceptions and re-uploaded content', async () => {
  for (let n = 0; n < 51; n++) await upload('x'.repeat(n + 1))
  const duplicate = await upload('x', 'derived')
  await repo.gc.run('scan')
  const source = { ...filter, purpose: 'source' }
  const next = listCandidates(repo.db, source, 1, Date.now())
  expect(next.total).toBe(51)
  expect(next.rows).toHaveLength(1)
  const chosen = { ...selection(), filter: source, keys: [next.rows[0].key!] }
  await upload('xx')
  await repo.gc.run('clean', chosen)
  expect(repo.gc.status().latest?.removed).toBe(49)
  expect(await repo.blob_exists(duplicate.id)).toBe(true)
})

test('a missing reference trigger blocks even a previously approved snapshot', async () => {
  const { id } = await upload('protected')
  await repo.gc.run('scan')
  repo.db.exec('DROP TRIGGER gc_content_update')
  await expect(repo.gc.run('clean', selection())).rejects.toThrow('引用触发器缺失')
  expect(repo.gc.status().ready).toBe(false)
  expect(await repo.blob_exists(id)).toBe(true)
})

test('a missing Pack candidate trigger blocks GC maintenance as well', async () => {
  const { id } = await upload('protected-pack-trigger')
  await repo.gc.run('scan')
  repo.db.exec('DROP TRIGGER gc_pack_reset')
  await expect(repo.gc.run('clean', selection())).rejects.toThrow('引用触发器缺失')
  expect(repo.gc.status().ready).toBe(false)
  expect(await repo.blob_exists(id)).toBe(true)
})

test('management actions accept only canonical candidate keys and configured periods', async () => {
  const api = createApi(repo)
  const send = (action: string, payload: unknown) => api.request('/action', { method: 'POST', body: JSON.stringify({ action, payload }) })
  await options()
  expect((await send('setBlobGcPolicy', { auto_cleanup_days: 14 })).status).toBe(400)
  expect((await send('setBlobGcPolicy', { auto_cleanup_days: 30 })).status).toBe(200)
  expect((await send('cleanBlobGcCandidates', { ...selection(), keys: ['../path'] })).status).toBe(400)
  expect(await (await send('getBlobGcStatus', {})).json()).toMatchObject({ policy: { auto_cleanup_days: 30 } })
})
