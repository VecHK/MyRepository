import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { getRequestListener } from '@hono/node-server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApi } from '../../../src/server/api'
import type { ItemID } from '../../../src/shared/item'
import { createBackup, isBackupRunning, onlineBackup, restoreBackup, waitForBackup } from '../../../src/server/backup'
import { runBackupCli } from '../../../src/server/commands/backup'
import { load_v3_config, type V3ServerConfig } from '../../../src/server/config'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

vi.mock('../../../src/shared/blob-pack', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/shared/blob-pack')>(),
  PACK_FILE_BYTES: 4 * 1024 * 1024,
}))

let temp: string
let repo: V3Repository
let config: V3ServerConfig

beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'myrepository-online-'))
  const storage_path = path.join(temp, 'store')
  config = { storage_path, ...test_blob_storage(storage_path), http_port: 44998, blob_pack: { purposes: ['source'] } }
  repo = await open_v3_repository(storage_path, config, create_test_image_service(), config.blob_pack)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await waitForBackup(repo)
  await repo.gc.stop()
  repo.close()
  await fs.rm(temp, { force: true, recursive: true })
})

test('online backup drains uploads, blocks writes and lazy generators, and restores Pack payloads', async () => {
  const app = createApi(repo, config)
  const entered = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  const upload = repo.upload_staged_blob.bind(repo)
  vi.spyOn(repo, 'upload_staged_blob').mockImplementation(async input => {
    entered.resolve()
    await held.promise
    return upload(input)
  })
  const bytes = Buffer.from('packed online')
  const uploading = hono_request(app).post('/blobs').attach('file', bytes, 'test.bin').then(res => res)
  await entered.promise
  const running = onlineBackup(repo, config)
  try {
    expect(isBackupRunning(repo)).toBe(true)
    expect(() => onlineBackup(repo, config)).toThrow(/运行/)
    expect(() => repo.gc.run('scan')).toThrow()
    await expect(repo.gc.withPackMaintenance(async () => {})).rejects.toThrow()
    for (const action of ['addItem', 'getDocumentTree', 'getBlobReferences', 'lock', 'scanBlobGc']) {
      expect((await app.request('/action', { method: 'POST', body: JSON.stringify({ action }) })).status).toBe(423)
    }
    expect((await app.request('/blobs', { method: 'POST' })).status).toBe(423)
    expect((await app.request('/action', { method: 'POST', body: '{"action":"getServerStatus"}' })).status).toBe(200)
    expect((await app.request('/action', { method: 'POST', body: '{"action":"getItems","payload":[]}' })).status).toBe(200)
    expect((await app.request('/action', {
      method: 'POST', body: '{"action":"getStatus","payload":{"skip_blocked":true}}',
    })).status).toBe(423)
  } finally { held.resolve() }
  const response = await uploading
  expect(response.status, response.text).toBe(200)
  const result = await running
  expect(isBackupRunning(repo)).toBe(false)
  expect(result.path).toBe(`${config.storage_path}.backup`)
  const restored = await restoreBackup(result.path, path.join(temp, 'restored'))
  const recovered = await load_v3_config(restored.config)
  const other = await open_v3_repository(recovered.storage_path, recovered, create_test_image_service(), recovered.blob_pack)
  try {
    const blob = await other.open_blob(response.body.id)
    expect(blob?.storage).toBe('pack')
    const chunks: Buffer[] = []
    for await (const chunk of blob!.create_stream(0, bytes.length - 1)) chunks.push(chunk)
    blob!.release()
    await other.blobs.pack.with_lock(blob!.pack_id!, async () => {})
    expect(Buffer.concat(chunks)).toEqual(bytes)
  } finally { other.close() }
})

test('a corrupt live Pack payload is not legitimized by a new manifest hash', async () => {
  const meta = await repo.upload_blob({ bytes: Buffer.from('payload'), filename: 'test.bin' })
  const entry = repo.blobs.pack.entries_for_blob(meta.id)[0]
  const handle = await fs.open(repo.blobs.pack.pack_path(entry.pack_id), 'r+')
  try { await handle.write(Buffer.from('X'), 0, 1, entry.payload_offset) }
  finally { await handle.close() }
  await expect(onlineBackup(repo, config)).rejects.toThrow(/Pack 内容 SHA-256/)
  expect(isBackupRunning(repo)).toBe(false)
  await expect(fs.stat(`${config.storage_path}.backup`)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('thumbnail jobs drain even without an HTTP waiter; reads during maintenance never generate covers', async () => {
  const app = createApi(repo, config)
  const meta = await repo.upload_generated_image({
    bytes: Buffer.from('image fixture'), mime: 'image/avif', purpose: 'derived', width: 8, height: 8,
  })
  const insert = repo.db.prepare(`INSERT INTO items(role,title,attributes,blob_id,create_date,update_date)
    VALUES('image','image','{}',?,1,1)`)
  const first = Number(insert.run(meta.id).lastInsertRowid) as ItemID
  const second = Number(insert.run(meta.id).lastInsertRowid)
  const entered = Promise.withResolvers<void>()
  const held = Promise.withResolvers<void>()
  const render = vi.spyOn(repo.image_service, 'render_thumbnail').mockImplementation(async () => {
    entered.resolve()
    await held.promise
    return { data: Buffer.from('cover fixture'), width: 4, height: 4 }
  })
  const generating = repo.ensure_thumbnail(first)
  await entered.promise
  const running = onlineBackup(repo, config)
  try {
    const response = await app.request('/action', {
      method: 'POST', body: JSON.stringify({ action: 'getItem', payload: { item_id: second } }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: second, cover: null })
    expect(render).toHaveBeenCalledTimes(1)
  } finally { held.resolve() }
  expect(await generating).toMatchObject({ image_id: first })
  const result = await running
  expect(result.files).toBeGreaterThanOrEqual(7)
  expect(repo.db.prepare('SELECT count(*) AS n FROM item_thumbnails').get()?.n).toBe(1)
})

test('local CLI endpoint refuses browser requests and concurrent maintenance, unlocks on failure', async () => {
  const app = createApi(repo, config)
  await expect(createBackup(config, path.join(temp, 'cold'))).rejects.toThrow(/占用/)
  const server = http.createServer(getRequestListener(app.fetch))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as { port: number }
    const args = ['online', '--port', String(port)]
    const url = `http://127.0.0.1:${port}/backup`
    expect((await fetch(url, { method: 'POST', headers: {
      origin: 'https://example.com', 'X-MyRepository-Backup': 'create',
    } })).status).toBe(403)
    expect((await fetch(url, { method: 'POST', body: '{}', headers: {
      'X-MyRepository-Backup': 'create',
    } })).status).toBe(403)
    repo.lock()
    await expect(runBackupCli(args)).rejects.toThrow(/维护任务/)
    repo.unlock()
    await repo.gc.withPackMaintenance(async () => {
      await expect(runBackupCli(args)).rejects.toThrow(/维护任务/)
    })
    await expect(runBackupCli(args)).resolves.toMatchObject({ path: `${config.storage_path}.backup` })
    await expect(onlineBackup(repo, config)).rejects.toThrow(/已存在/)
    expect(isBackupRunning(repo)).toBe(false)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
