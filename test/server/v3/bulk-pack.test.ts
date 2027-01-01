import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApi } from '../../../src/server/api'
import { with_v3_transaction } from '../../../src/server/db'
import { setPackThresholdMiB } from '../../../src/server/pack/preferences'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let temp: string
let repo: V3Repository
let app: ReturnType<typeof createApi>

beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'bulk-pack-'))
  const storage = path.join(temp, 'storage')
  repo = await open_v3_repository(storage, test_blob_storage(storage), create_test_image_service(), {
    purposes: ['source', 'derived'],
  })
  app = createApi(repo)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await repo?.gc.stop()
  repo?.close()
  await fs.rm(temp, { recursive: true, force: true })
})

async function action(action: string, payload?: unknown, status = 200) {
  const response = await app.request('/action', { method: 'POST', body: JSON.stringify({ action, payload }) })
  const data = await response.json()
  expect(response.status, `${action}: ${JSON.stringify(data)}`).toBe(status)
  return data as any
}

const filter_groups = [{ logic: 'and', rules: [{ name: 'title', input: 'target', logic: 'and' }] }]

async function loose(text: string, purpose = 'source') {
  const blob = await repo.blob_store.write_bytes(Buffer.from(text), {
    mime: 'application/octet-stream', width: null, height: null,
  }, purpose)
  repo.db.prepare(`INSERT OR IGNORE INTO blobs VALUES (?, ?, ?, NULL, NULL, 1)`).run(blob.id, blob.size, blob.mime)
  return blob.id
}

test('Pack-only honors descendants, document and thumbnail references; deduplicates by location without generating covers or changing Items', async () => {
  const image = await loose('abc')
  await loose('abc', 'derived')
  const thumb = await loose('thumbnail', 'derived')
  const attr = await loose('attr')
  const doc = await loose('doc')
  const unrelated = await loose('outside')
  const { db } = repo
  with_v3_transaction(db, () => {
    db.exec(`
      UPDATE blobs SET mime='image/png',width=1,height=1 WHERE id IN ('${image}','${thumb}');
      INSERT INTO items(id,role,kind,title,attributes,create_date,update_date) VALUES
        (1,'entity','note','target','{}',1,2);
      INSERT INTO items(id,role,kind,title,attributes,parent_id,order_index,create_date,update_date) VALUES
        (2,'entity','note','target 2','{}',1,0,1,2);
      INSERT INTO items(id,role,title,attributes,parent_id,order_index,blob_id,create_date,update_date) VALUES
        (3,'image','nested','{"first":"$blob_${image}","second":"${attr}"}',2,0,'${image}',1,2);
      INSERT INTO item_thumbnails VALUES (3,96,'${thumb}',1,1,1);
      INSERT INTO item_thumbnails VALUES (3,800,'${thumb}',1,1,1);
      INSERT INTO items(id,role,title,attributes,blob_id,create_date,update_date) VALUES
        (4,'file','outside','{}','${unrelated}',1,2);
    `)
  })
  const { root_id } = await action('getDocumentTree')
  const dir = await action('addItem', { role: 'dir', title: 'target dir', parent_id: root_id })
  const { id: item_id } = await action('addItem', { role: 'doc', title: 'nested', parent_id: dir.id })
  const { revision } = await action('getItemText', { item_id })
  await action('updateItemText', { item_id, revision, content: `$blob_${doc} ${image}` })
  const render = vi.spyOn(repo.image_service, 'render_thumbnail')
  const before = db.prepare('SELECT * FROM items ORDER BY id').all()
  const expected = [1, 2, dir.id]
  expect(await action('listingItemAdvancedIds', { filter_groups, limit: 100 })).toEqual(expected)
  const { plan, matched_items, preview_ids } = await action('prepareBulkPack', { filter_groups })
  expect(matched_items).toBe(3)
  expect(preview_ids).toEqual(expected)
  expect(await action('bulkPackItemIds', { plan })).toEqual(expected)
  expect((await action('getBulkPreviewItems', preview_ids))[0].cover).toBeNull()
  const totals = { total: 4, checked: 4, locations: 5, bytes: 22, next: null }
  expect(await action('previewBulkPack', { plan })).toMatchObject(totals)
  expect(repo.blobs.pack.entries_for_blob(image)).toHaveLength(0)
  await action('migrateBulkPackInLock', { plan }, 400)
  const gate = vi.spyOn(repo.gc, 'withPackMaintenance')
  await action('lock')
  await action('previewBulkPack', { plan }, 423)
  await action('releaseBulkPack', { plan }, 423)
  expect(await action('migrateBulkPackInLock', { plan })).toMatchObject(totals)
  expect(gate).toHaveBeenCalledOnce()
  expect(await action('migrateBulkPackInLock', { plan })).toMatchObject({
    locations: 0, bytes: 0, skipped: { packed: 5 },
  })
  await action('unlock')
  expect(render).not.toHaveBeenCalled()
  expect(db.prepare('SELECT * FROM items ORDER BY id').all()).toEqual(before)
  expect(db.prepare('SELECT count(*) AS n FROM item_thumbnails').get()?.n).toBe(2)
  expect(repo.blobs.pack.entries_for_blob(image).map(entry => entry.purpose).sort()).toEqual(['derived', 'source'])
  expect(await repo.blob_store.resolve_path(image)).toBeNull()
  expect(await repo.blobs.read_all(image)).toEqual(Buffer.from('abc'))
  expect(await repo.blob_store.resolve_path(unrelated)).not.toBeNull()
  await action('releaseBulkPack', { plan })
  await action('previewBulkPack', { plan }, 400)
  expect(db.prepare('SELECT 1 FROM bulk_pack_blobs').get()).toBeUndefined()
})

test('mixed execution uses final references of the original matches, including items no longer matching', async () => {
  const old = await loose('old')
  const next = await loose('replacement')
  const { id } = await action('addItem', {
    role: 'entity', kind: 'note', title: 'target', attributes: { blob: old },
  })
  const { plan } = await action('prepareBulkPack', { filter_groups })
  expect(await action('previewBulkPack', { plan })).toMatchObject({ locations: 1, bytes: 3 })
  await action('lock')
  await action('updateInLock', { id, data: { title: 'other', attributes: { blob: next } } })
  await action('unlock')
  expect(await action('listingItemAdvancedIds', { filter_groups, limit: 10 })).toEqual([])
  await action('lock')
  expect(await action('migrateBulkPackInLock', { plan })).toMatchObject({ locations: 1, bytes: 11 })
  await action('unlock')
  expect(repo.blobs.pack.entries_for_blob(old)).toHaveLength(0)
  expect(repo.blobs.pack.entries_for_blob(next)).toHaveLength(1)
})

test('preview reports actual disabled purpose, missing, size mismatch, oversized and pending files, and skips packed siblings', async () => {
  const disabled = await loose('disabled', 'thumbnail')
  const bad = await loose('bad')
  const large = await loose('large')
  const pending = await loose('pending')
  const packed = await repo.upload_blob({ bytes: Buffer.from('packed'), filename: 'data.bin' })
  await loose('packed')
  setPackThresholdMiB(repo.db, 16)
  const oversize = 16 * 1024 * 1024 + 1
  await fs.truncate((await repo.blob_store.resolve_path(large))!, oversize)
  repo.db.prepare('UPDATE blobs SET size=? WHERE id=?').run(oversize, large)
  await fs.truncate((await repo.blob_store.resolve_path(bad))!, 1)
  repo.db.prepare(`INSERT INTO blob_pack_pending_moves(blob_id,purpose,payload_size) VALUES (?,'source',7)`).run(pending)
  await action('addItem', {
    role: 'entity', kind: 'note', title: 'target',
    attributes: { refs: [bad, large, pending, disabled, packed.id, 'f'.repeat(64)] },
  })
  const { plan } = await action('prepareBulkPack', { filter_groups })
  const summary = {
    total: 6, locations: 0, bytes: 0,
    skipped: { disabled: 1, missing: 1, invalid: 1, too_large: 1, pending: 1, packed: 1 },
  }
  expect(await action('previewBulkPack', { plan })).toMatchObject(summary)
  await action('lock')
  expect(await action('migrateBulkPackInLock', { plan })).toMatchObject(summary)
  await action('unlock')
})

test('large selections stay in SQLite and can resume by keyset across unlocks', async () => {
  const ids = Array.from({ length: 300 }, (_, index) => index.toString(16).padStart(64, '0'))
  await action('addItem', { role: 'entity', kind: 'note', title: 'target', attributes: { ids } })
  repo.db.exec(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<1000)
    INSERT INTO items(role,kind,title,attributes,create_date,update_date)
    SELECT 'entity','note','target','{}',1,2 FROM n`)
  const { plan, preview_ids, matched_items } = await action('prepareBulkPack', { filter_groups })
  expect(matched_items).toBe(1001)
  expect(preview_ids).toHaveLength(100)
  const page = await action('previewBulkPack', { plan })
  expect(page).toMatchObject({ total: 300, checked: 256, next: ids[255] })
  expect(await action('previewBulkPack', { plan, after: page.next })).toMatchObject({ checked: 44, next: null })
  await action('lock')
  const first = await action('migrateBulkPackInLock', { plan })
  await action('unlock')
  expect(first).toMatchObject({ checked: 32, next: ids[31] })
  await action('lock')
  expect(await action('migrateBulkPackInLock', { plan, after: first.next })).toMatchObject({ checked: 32, next: ids[63] })
  await action('unlock')
})
