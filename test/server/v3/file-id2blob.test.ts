import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { FILE_ID2BLOB_BATCH_MAX_SIZE } from '../../../src/server/file-id2blob'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>
let repo_counter = 0
let text_path: string
let text_bytes: Buffer
let image_path: string
let image_bytes: Buffer

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-file-id2blob-'))
  text_bytes = Buffer.alloc(1024 * 1024 + 17)
  for (let index = 0; index < text_bytes.length; index += 1) {
    text_bytes[index] = (index * 19 + 3) & 0xff
  }
  text_path = path.join(tmpdir, 'source.bin')
  await fs.writeFile(text_path, text_bytes)
  image_path = path.join(tmpdir, 'source.png')
  image_bytes = await sharp({
    create: { width: 120, height: 160, channels: 3, background: '#336699' },
  }).png().toBuffer()
  await fs.writeFile(image_path, image_bytes)
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

beforeEach(async () => {
  repo_counter += 1
  const storage_path = path.join(tmpdir, `storage-${repo_counter}`)
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
  app = createApi(repo)
})

afterEach(() => {
  repo.close()
})

function post_action(action: string, payload?: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action, payload })
}

test('imports local paths in order and hashes the exact source file bytes', async () => {
  expect(FILE_ID2BLOB_BATCH_MAX_SIZE).toBe(64)
  const expected_text_hash = createHash('sha256').update(text_bytes).digest('hex')
  const expected_image_hash = createHash('sha256').update(image_bytes).digest('hex')
  const response = await post_action('FileID2Blob', [
    { file_id: '1.bin', path: text_path },
    { file_id: '2.png', path: image_path },
  ])
  expect(response.status, response.text).toBe(200)
  expect(response.body).toEqual([
    {
      result: 'done',
      file_id: '1.bin',
      path: text_path,
      blob: {
        id: `$blob_${expected_text_hash}`,
        size: text_bytes.length,
        mime: 'application/octet-stream',
        width: null,
        height: null,
      },
    },
    {
      result: 'done',
      file_id: '2.png',
      path: image_path,
      blob: {
        id: `$blob_${expected_image_hash}`,
        size: image_bytes.length,
        mime: 'image/png',
        width: 120,
        height: 160,
      },
    },
  ])
  expect(repo.get_blob_meta(`$blob_${expected_text_hash}`)).toMatchObject({
    id: expected_text_hash,
    size: text_bytes.length,
    mime: 'application/octet-stream',
  })
  await expect(fs.stat(text_path)).resolves.toBeDefined()
  await expect(fs.stat(image_path)).resolves.toBeDefined()
})

test('FileID2Blob detects image metadata without relying on the FileID extension', async () => {
  const response = await post_action('FileID2Blob', [
    { file_id: 'opaque-local-file-id', path: image_path },
  ])
  expect(response.status, response.text).toBe(200)
  expect(response.body).toEqual([
    expect.objectContaining({
      result: 'done',
      blob: expect.objectContaining({ mime: 'image/png', width: 120, height: 160 }),
    }),
  ])
})

test('reports per-file failures without discarding other successful imports', async () => {
  const missing_path = path.join(tmpdir, 'missing.bin')
  const response = await post_action('FileID2Blob', [
    { file_id: 'missing.bin', path: missing_path },
    { file_id: 'source.bin', path: text_path },
    { file_id: 'relative.bin', path: 'relative.bin' },
  ])
  expect(response.status, response.text).toBe(200)
  expect(response.body).toHaveLength(3)
  expect(response.body[0]).toEqual({
    result: 'failure',
    cause: expect.stringContaining(`missing.bin (${missing_path})`),
  })
  expect(response.body[1]).toMatchObject({
    result: 'done',
    file_id: 'source.bin',
    path: text_path,
  })
  expect(response.body[2]).toEqual({
    result: 'failure',
    cause: expect.stringContaining('本地文件路径必须是绝对路径'),
  })
})

test('rejects empty and oversized FileID2Blob batches before reading files', async () => {
  expect((await post_action('FileID2Blob', [])).status).toBe(400)
  const oversized = Array.from(
    { length: FILE_ID2BLOB_BATCH_MAX_SIZE + 1 },
    (_, index) => ({ file_id: `${index}.bin`, path: text_path }),
  )
  expect((await post_action('FileID2Blob', oversized)).status).toBe(400)
  expect((repo.db.prepare('SELECT COUNT(*) AS n FROM blobs').get() as { n: number }).n).toBe(0)
})

test('accepts the maximum 64-entry FileID2Blob batch', async () => {
  const entries = Array.from(
    { length: FILE_ID2BLOB_BATCH_MAX_SIZE },
    (_, index) => ({ file_id: `max-${index}.bin`, path: text_path }),
  )
  const response = await post_action('FileID2Blob', entries)
  expect(response.status, response.text).toBe(200)
  expect(response.body).toHaveLength(FILE_ID2BLOB_BATCH_MAX_SIZE)
  expect(response.body.every((entry: { result: string }) => entry.result === 'done')).toBe(true)
  expect(new Set(response.body.map((entry: { blob: { id: string } }) => entry.blob.id)).size).toBe(1)
})
