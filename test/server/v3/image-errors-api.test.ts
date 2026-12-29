import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import {
  ImageQueueFullError,
  ImageWorkerUnavailableError,
} from '../../../src/server/image-processing/errors'
import type { ImageService } from '../../../src/server/image-processing/types'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { BlobMeta } from '../../../src/shared/item'
import { hono_request } from './hono-test-client'
import { test_blob_storage } from './blob-storage-fixture'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>
let source: BlobMeta
let failure_mode: 'queue-full' | 'worker-unavailable' = 'queue-full'
let render_calls = 0

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-image-errors-api-'))
  const service: ImageService = {
    async render_thumbnail() {
      if (failure_mode === 'queue-full') throw new ImageQueueFullError()
      throw new ImageWorkerUnavailableError()
    },
    async render_book_texture() {
      render_calls += 1
      if (failure_mode === 'queue-full') throw new ImageQueueFullError()
      throw new ImageWorkerUnavailableError()
    },
  }
  const storage_path = path.join(tmpdir, 'storage')
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), service)
  app = createApi(repo)
  const png = await sharp({
    create: { width: 120, height: 160, channels: 3, background: '#336699' },
  }).png().toBuffer()
  source = await repo.upload_blob({ bytes: png, filename: 'source.png', purpose: 'source' })
})

afterAll(async () => {
  repo.close()
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function request_texture() {
  return hono_request(app)
    .post('/action')
    .send({
      action: 'generateBookTexture',
      payload: {
        mode: 'no-spine',
        direction: 'ltr',
        sources: [{
          file_id: source.id,
          crop: { x: 0, y: 0, width: 1, height: 1 },
        }],
      },
    })
}

function post_action(action: string, payload?: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action, payload })
}

test('queue overflow maps to 429 with Retry-After through the injected image service', async () => {
  failure_mode = 'queue-full'
  const response = await request_texture()
  expect(response.status).toBe(429)
  expect(response.headers['retry-after']).toBe('1')
  expect(response.body.message).toContain('队列已满')
  expect(render_calls).toBe(1)
})

test('an unavailable worker maps to 503', async () => {
  failure_mode = 'worker-unavailable'
  const response = await request_texture()
  expect(response.status).toBe(503)
  expect(response.headers['retry-after']).toBeUndefined()
  expect(response.body.message).toContain('暂时不可用')
  expect(render_calls).toBe(2)
})

test('committed mutations keep succeeding without a cover, while reads still surface 429/503', async () => {
  failure_mode = 'queue-full'
  const image_title = `Committed image ${Date.now()}`
  const add_image = await post_action('addItem', {
    role: 'image',
    blob_id: source.id,
    title: image_title,
  })
  expect(add_image.status, add_image.text).toBe(200)
  const image = add_image.body
  expect(image.cover).toBeNull()
  expect((repo.db.prepare('SELECT count(*) AS count FROM items WHERE title = ?')
    .get(image_title) as { count: number }).count).toBe(1)

  const read_image = await post_action('getItem', { item_id: image.id })
  expect(read_image.status).toBe(429)
  expect(read_image.headers['retry-after']).toBe('1')

  failure_mode = 'worker-unavailable'
  const entity_title = `Committed entity ${Date.now()}`
  const add_entity = await post_action('addItem', {
    role: 'entity',
    kind: 'manga',
    title: entity_title,
    children: [image.id],
  })
  expect(add_entity.status, add_entity.text).toBe(200)
  const entity = add_entity.body
  expect(entity.cover).toBeNull()
  expect((repo.db.prepare('SELECT count(*) AS count FROM items WHERE title = ?')
    .get(entity_title) as { count: number }).count).toBe(1)

  const viewed = await post_action('setItemViewed', {
    item_id: entity.id,
    viewed: true,
  })
  expect(viewed.status, viewed.text).toBe(200)
  expect(viewed.body.cover).toBeNull()
  expect(viewed.body.attributes.viewed_at).toEqual(expect.any(Number))

  const read_entity = await post_action('getItem', { item_id: entity.id })
  expect(read_entity.status).toBe(503)
  expect(read_entity.headers['retry-after']).toBeUndefined()
})
