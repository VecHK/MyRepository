import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>
let blob_id: string
const content = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz')

function binary_parser(res: NodeJS.ReadableStream, callback: (err: Error | null, body?: unknown) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
  res.on('error', (error: Error) => callback(error))
}

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-blob-range-'))
  const storage_path = path.join(tmpdir, 'storage')
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
  app = createApi(repo)
  const response = await hono_request(app)
    .post('/blobs')
    .attach('file', content, 'range-test.txt')
  expect(response.status, response.text).toBe(200)
  blob_id = response.body.id
})

afterAll(async () => {
  repo.close()
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function get_blob() {
  return hono_request(app).get(`/blobs/${blob_id}`)
}

describe('blob Range requests', () => {
  test('bare hashes and escaped public IDs both serve existing data', async () => {
    expect(blob_id).toMatch(/^\$blob_[a-f0-9]{64}$/)
    for (const id of [blob_id.slice(6), encodeURIComponent(blob_id)]) {
      const response = await hono_request(app).get(`/blobs/${id}`).set('Range', 'bytes=0-1')
      expect(response.status).toBe(206)
    }
  })

  test('full response advertises byte ranges and a strong ETag', async () => {
    const response = await get_blob().buffer(true).parse(binary_parser)
    expect(response.status).toBe(200)
    expect(response.headers['accept-ranges']).toBe('bytes')
    expect(response.headers.etag).toBe(`"${blob_id}"`)
    expect(response.headers['content-length']).toBe(String(content.length))
    expect(Buffer.compare(response.body as Buffer, content)).toBe(0)
  })

  test('returns exact 206 byte slices with Content-Range', async () => {
    const cases = [
      { range: 'bytes=0-3', start: 0, end: 3 },
      { range: 'bytes=5-', start: 5, end: content.length - 1 },
      { range: 'bytes=-4', start: content.length - 4, end: content.length - 1 },
      { range: 'bytes=30-100', start: 30, end: content.length - 1 },
    ]
    for (const { range, start, end } of cases) {
      const response = await get_blob().set('Range', range).buffer(true).parse(binary_parser)
      expect(response.status, range).toBe(206)
      expect(response.headers['content-range'], range).toBe(`bytes ${start}-${end}/${content.length}`)
      expect(response.headers['content-length'], range).toBe(String(end - start + 1))
      expect(response.headers['accept-ranges']).toBe('bytes')
      expect(Buffer.compare(response.body as Buffer, content.subarray(start, end + 1))).toBe(0)
    }
  })

  test('returns 416 for unsatisfiable single ranges', async () => {
    const response = await get_blob().set('Range', 'bytes=100-')
    expect(response.status).toBe(416)
    expect(response.headers['content-range']).toBe(`bytes */${content.length}`)
    expect(response.headers['accept-ranges']).toBe('bytes')
  })

  test('ignores malformed/multi-range headers and returns 200 full content', async () => {
    for (const range of ['bytes=0-1, 4-5', 'bytes=abc-def', 'items=0-1']) {
      const response = await get_blob().set('Range', range).buffer(true).parse(binary_parser)
      expect(response.status, range).toBe(200)
      expect(Buffer.compare(response.body as Buffer, content)).toBe(0)
    }
  })

  test('If-Range must match the blob ETag to keep a partial response', async () => {
    const matching = await get_blob()
      .set('Range', 'bytes=0-1')
      .set('If-Range', `"${blob_id}"`)
      .buffer(true)
      .parse(binary_parser)
    expect(matching.status).toBe(206)
    expect(Buffer.compare(matching.body as Buffer, content.subarray(0, 2))).toBe(0)

    const mismatching = await get_blob()
      .set('Range', 'bytes=0-1')
      .set('If-Range', '"not-the-etag"')
      .buffer(true)
      .parse(binary_parser)
    expect(mismatching.status).toBe(200)
    expect(Buffer.compare(mismatching.body as Buffer, content)).toBe(0)
  })

  test('HEAD supports full and range headers without a body', async () => {
    const full = await hono_request(app).head(`/blobs/${blob_id}`)
    expect(full.status).toBe(200)
    expect(full.headers['content-length']).toBe(String(content.length))
    expect(full.headers['accept-ranges']).toBe('bytes')
    expect(full.text ?? '').toBe('')

    const partial = await hono_request(app).head(`/blobs/${blob_id}`).set('Range', 'bytes=2-5')
    expect(partial.status).toBe(206)
    expect(partial.headers['content-range']).toBe(`bytes 2-5/${content.length}`)
    expect(partial.headers['content-length']).toBe('4')
    expect(partial.text ?? '').toBe('')
  })
})
