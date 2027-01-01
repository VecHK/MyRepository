import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buffer } from 'node:stream/consumers'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmp: string
let repo: V3Repository
const bytes = Buffer.from('uncorrupted content')
const wrong = Buffer.alloc(bytes.length, 88)
const metadata = { mime: 'text/plain', width: null, height: null }

function open() {
  const storage = path.join(tmp, 'storage')
  return open_v3_repository(storage, test_blob_storage(storage), create_test_image_service())
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'loose-recovery-'))
  repo = await open()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await repo.gc.stop()
  repo.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

async function upload(purpose = 'source') {
  const meta = await repo.blobs.write_bytes(bytes, metadata, purpose)
  return { id: meta.id, file: repo.blob_store.path_for_blob(repo.blob_store.write_root(purpose), meta.id) }
}

test('reads reject damaged loose data, survive restart and repair the exact copy without touching hard links', async () => {
  const { id, file } = await upload('preview')
  expect(await repo.blobs.read_all(id)).toEqual(bytes)
  const old = path.join(tmp, 'old')
  await fs.link(file, old)
  await fs.writeFile(file, wrong)
  expect(await repo.blob_exists(id)).toBe(false)
  expect(repo.blob_health.status().recent_integrity_incidents).toMatchObject([
    { kind: 'loose-hash', blob_id: id, path: file, resolved_at: null },
  ])
  repo.close()
  repo = await open()
  const app = createApi(repo)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await app.request(`/blobs/${id}`, { headers: { Range: 'bytes=1-4' } })
  expect(response.status).toBe(500)
  expect(await response.text()).toContain('损坏')
  expect(error).toHaveBeenCalled()
  expect(repo.blob_store.inUse(id)).toBe(false)
  expect(repo.blob_health.is_blocked()).toBe(false)
  expect((await app.request(`/blobs/${'0'.repeat(64)}`)).status).toBe(404)
  await upload()
  expect(await fs.readFile(file)).toEqual(bytes)
  expect(await fs.readFile(old)).toEqual(wrong)
  expect(await repo.blobs.read_all(id)).toEqual(bytes)
  expect(repo.blob_health.status().recent_integrity_incidents).toMatchObject([
    { path: file, resolved_at: expect.any(Number) },
  ])
})

test('a truncated or unreadable first copy cannot mask a healthy fallback', async () => {
  const { id, file } = await upload('preview')
  await repo.blob_store.write_bytes(bytes, metadata, 'source')
  await fs.truncate(file, 2)
  expect(await repo.blobs.read_all(id)).toEqual(bytes)
  expect(await repo.blob_image_source(id)).toEqual({
    source_path: repo.blob_store.path_for_blob(repo.blob_store.write_root('source'), id),
  })
  expect(await repo.blob_exists(id)).toBe(true)
  await upload()
  expect(await fs.readFile(file)).toEqual(bytes)
  const open = fs.open.bind(fs)
  vi.spyOn(fs, 'open').mockImplementation((target, ...args) => {
    if (target === file) throw Object.assign(new Error('unreadable'), { code: 'EACCES' })
    return open(target, ...args)
  })
  expect(await repo.blobs.read_all(id)).toEqual(bytes)
  await fs.rm(repo.blob_store.path_for_blob(repo.blob_store.write_root('source'), id))
  await expect(repo.open_blob(id)).rejects.toThrow(/不可读/)
  expect(await repo.blob_exists(id)).toBe(false)
  expect(repo.blob_health.is_blocked()).toBe(false)
})

test('a healthy earlier copy does not hide a verified incident during re-upload', async () => {
  const { id, file } = await upload()
  await fs.writeFile(file, wrong)
  await repo.blob_store.write_bytes(bytes, metadata, 'preview')
  await repo.gc.run('verify')
  expect(repo.blob_health.status().recent_integrity_incidents).toMatchObject([
    { path: file, source: 'verify', resolved_at: null },
  ])
  expect(await repo.blobs.read_all(id)).toEqual(bytes)
  await upload()
  expect(await fs.readFile(file)).toEqual(bytes)
  expect(repo.blob_health.status().recent_integrity_incidents).toMatchObject([
    { path: file, source: 'verify', resolved_at: expect.any(Number) },
  ])
})

test('dedup verifies same-sized files and staged repairs check bytes before and after atomic replacement', async () => {
  const { id, file } = await upload()
  await fs.writeFile(file, wrong)
  const staged = path.join(tmp, 'upload')
  const retry = () => repo.blobs.write_staged_file(staged, id, metadata, 'source', bytes.length)
  await fs.writeFile(staged, wrong)
  await expect(retry()).rejects.toThrow(/SHA-256/)
  expect(await fs.readFile(file)).toEqual(wrong)
  expect(repo.blob_health.status().recent_integrity_incidents[0]?.resolved_at).toBeNull()

  await fs.writeFile(staged, bytes)
  const rename = fs.rename.bind(fs)
  vi.spyOn(fs, 'rename').mockImplementationOnce(async (from, to) => {
    expect(to).toBe(file)
    expect(await fs.readFile(from)).toEqual(bytes)
    await rename(from, to)
    await fs.writeFile(to, wrong)
  })
  await expect(retry()).rejects.toThrow(/SHA-256/)
  expect(repo.blob_health.status().recent_integrity_incidents[0]?.resolved_at).toBeNull()
  await retry()
  expect(await fs.readFile(file)).toEqual(bytes)
  expect(await fs.readdir(path.dirname(file))).toEqual([id])
  expect(repo.blob_health.status().recent_integrity_incidents[0]?.resolved_at).toEqual(expect.any(Number))
})

test('a replacement between open and streaming is rejected; failed sync never publishes or clears damage', async () => {
  const { id, file } = await upload()
  const reader = (await repo.open_blob(id))!
  const replacement = path.join(tmp, 'replacement')
  await fs.writeFile(replacement, wrong)
  await fs.rename(replacement, file)
  try {
    await expect(buffer(reader.create_stream(0, bytes.length - 1))).rejects.toThrow(/已变化/)
  } finally {
    reader.release()
  }
  const open = fs.open.bind(fs)
  const spy = vi.spyOn(fs, 'open').mockImplementation(async (target, ...args) => {
    const handle = await open(target, ...args)
    if (String(target).includes('.repair-')) {
      vi.spyOn(handle, 'sync').mockRejectedValueOnce(new Error('sync failed'))
    }
    return handle
  })
  await expect(upload()).rejects.toThrow('sync failed')
  spy.mockRestore()
  expect(await fs.readFile(file)).toEqual(wrong)
  expect(await fs.readdir(path.dirname(file))).toEqual([id])
  expect(repo.blob_health.status().recent_integrity_incidents[0]?.resolved_at).toBeNull()
  expect(repo.blob_health.is_blocked()).toBe(false)
})
