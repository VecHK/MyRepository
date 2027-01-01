import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmp: string
let repo: V3Repository
const rendered = { data: Buffer.from('cover'), width: 24, height: 32 }

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thumbnail-recovery-'))
  const root = path.join(tmp, 'storage')
  repo = await open_v3_repository(root, test_blob_storage(root), create_test_image_service(), {
    purposes: ['source'],
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await repo.gc.stop()
  repo.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

function image(text: string, purpose = 'preview') {
  return repo.upload_generated_image({
    bytes: Buffer.from(text), mime: 'image/png', width: 48, height: 64, purpose,
  })
}

test('committed writes survive render and database failures; lazy retries are bounded and create no fake covers', async () => {
  const source = await image('source')
  const cause = new Error('decode failed')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const render = vi.spyOn(repo.image_service, 'render_thumbnail')
    .mockResolvedValue(rendered).mockRejectedValueOnce(cause)
  const item = await repo.add_item({ role: 'image', title: 'page', blob_id: source.id })
  const book = await repo.add_item({ role: 'entity', kind: 'manga', title: 'book', children: [item.id] })
  expect(item.cover).toBeNull()
  expect(book.cover).toBeNull()
  expect((await repo.get_item(item.id)).cover).toBeNull()
  expect(render).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledWith(expect.stringContaining(source.id), cause)
  expect(repo.blob_store.inUse(source.id)).toBe(false)
  expect(repo.db.prepare('SELECT * FROM item_thumbnails').all()).toEqual([])

  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60_000)
  repo.db.exec(`CREATE TRIGGER fail_cover BEFORE INSERT ON item_thumbnails
    BEGIN SELECT RAISE(ABORT, 'cover write failed'); END;`)
  const viewed = await repo.set_item_viewed(book.id, true)
  expect(viewed).toMatchObject({ id: book.id, attributes: { viewed_at: now + 60_000 }, cover: null })
  expect(repo.db.prepare('SELECT * FROM item_thumbnails').all()).toEqual([])
  expect(render).toHaveBeenCalledTimes(2)
  repo.db.exec('DROP TRIGGER fail_cover')
  clock.mockReturnValue(now + 120_000)
  const [a, b] = await Promise.all([repo.get_item(book.id), repo.get_item(item.id)])
  expect(render).toHaveBeenCalledTimes(3)
  expect(a.cover).toMatchObject({ image_id: item.id, width: 24, height: 32 })
  expect(b.cover).toEqual(a.cover)
  const probe = vi.spyOn(repo.blob_store, 'read_locations')
  await repo.get_items([book.id, item.id])
  expect(probe).not.toHaveBeenCalled()
})

test('a changed source during Blob publication cannot attach a stale render', async () => {
  const source = await image('first')
  const replacement = await image('second')
  vi.spyOn(repo.image_service, 'render_thumbnail').mockResolvedValue(rendered)
  const write = repo.blobs.write_bytes.bind(repo.blobs)
  vi.spyOn(repo.blobs, 'write_bytes').mockImplementationOnce(async (...args) => {
    const result = await write(...args)
    repo.db.prepare('UPDATE items SET blob_id=? WHERE blob_id=?').run(replacement.id, source.id)
    return result
  })
  const item = await repo.add_item({ role: 'image', title: 'changed', blob_id: source.id })
  expect(item.cover).toBeNull()
  expect(repo.db.prepare('SELECT * FROM item_thumbnails').all()).toEqual([])
  expect((await repo.get_item(item.id)).cover).toMatchObject({ image_id: item.id })
})

test('a Pack fault after commit returns the created ID once and still gates subsequent actions', async () => {
  const source = await image('packed', 'source')
  const location = repo.blobs.pack.entries_for_blob(source.id)[0]!
  await fs.rm(repo.blobs.pack.pack_path(location.pack_id))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const app = createApi(repo)
  const post = () => app.request('/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'addItem', payload: { role: 'image', title: 'once', blob_id: source.id } }),
  })
  const response = await post()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ id: expect.any(Number), cover: null })
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('已提交'), expect.any(Error))
  expect(repo.blob_health.current_fault()?.kind).toBe('pack-missing')
  expect((await post()).status).toBe(503)
  expect(repo.db.prepare(`SELECT id FROM items WHERE title='once'`).all()).toHaveLength(1)
})
