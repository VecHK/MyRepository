import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { ImageConversionQueue } from '../../../src/server/image-processing/image-queue'
import type {
  BookTextureRenderInput,
  ThumbnailRenderInput,
} from '../../../src/server/image-processing/types'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'
import { test_blob_storage } from './blob-storage-fixture'

let tmpdir: string
let source_path: string
let queue: ImageConversionQueue
let repo: V3Repository
let app: ReturnType<typeof createApi>

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-image-worker-integration-'))
  source_path = path.join(tmpdir, 'source.png')
  await sharp({
    create: { width: 120, height: 160, channels: 3, background: '#336699' },
  }).png().toFile(source_path)

  queue = new ImageConversionQueue({ availableParallelism: 2 })
  await queue.start()
  const storage_path = path.join(tmpdir, 'storage')
  repo = await open_v3_repository(
    storage_path,
    test_blob_storage(storage_path),
    queue,
    { purposes: ['source', 'thumbnail', 'derived'] },
  )
  app = createApi(repo)
}, 30_000)

afterAll(async () => {
  repo.close()
  await queue.close()
  await fs.rm(tmpdir, { recursive: true, force: true })
}, 30_000)

function post_action(action: string, payload?: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action, payload })
}

test('real worker output matches the local Sharp implementation', async () => {
  expect(queue.concurrency).toBe(4)
  const local = create_test_image_service()
  const thumbnail_input: ThumbnailRenderInput = {
    source_path,
    source_width: 120,
    source_height: 160,
    size: 384,
  }

  const local_thumbnail = await local.render_thumbnail(thumbnail_input)
  const worker_thumbnail = await queue.render_thumbnail(thumbnail_input)
  expect(worker_thumbnail).toMatchObject({ width: 120, height: 160 })
  expect(worker_thumbnail.data.equals(local_thumbnail.data)).toBe(true)

  const texture_input: BookTextureRenderInput = {
    mode: 'no-spine',
    direction: 'ltr',
    sources: [{
      file_id: 'source',
      source_path,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
  }
  const local_texture = await local.render_book_texture(texture_input)
  const worker_texture = await queue.render_book_texture(texture_input)

  expect(worker_texture.result).toEqual(local_texture.result)
  expect(worker_texture.files.map(file => ({
    file_id: file.file_id,
    width: file.width,
    height: file.height,
  }))).toEqual(local_texture.files.map(file => ({
    file_id: file.file_id,
    width: file.width,
    height: file.height,
  })))
  for (const file of worker_texture.files) {
    const local_file = local_texture.files.find(candidate => candidate.file_id === file.file_id)
    expect(local_file).toBeDefined()
    expect(file.data.equals(local_file!.data)).toBe(true)
  }
}, 30_000)

test('API thumbnail and book-texture requests go through the real worker and persist blobs', async () => {
  const png = await fs.readFile(source_path)
  const source = await repo.upload_blob({
    bytes: png,
    filename: 'source.png',
    purpose: 'source',
  })
  expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?').get(source.id)).toBeDefined()

  const add_response = await post_action('addItem', {
    role: 'image',
    blob_id: source.id,
    title: 'Worker thumbnail source',
  })
  expect(add_response.status, add_response.text).toBe(200)
  const item = add_response.body
  expect(item.cover).toMatchObject({ width: 120, height: 160 })
  expect(item.cover.blob_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
  expect(repo.get_blob_meta(item.cover.blob_id)).toMatchObject({
    mime: 'image/avif',
    width: 120,
    height: 160,
  })
  const thumbnail_row = repo.db.prepare(`
    SELECT size, blob_id, width, height FROM item_thumbnails WHERE image_id = ?
  `).get(item.id) as { size: number; blob_id: string; width: number; height: number } | undefined
  expect(thumbnail_row).toMatchObject({
    size: 384,
    width: 120,
    height: 160,
    blob_id: item.cover.blob_id.slice('$blob_'.length),
  })
  expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?')
    .get(item.cover.blob_id.slice('$blob_'.length))).toBeDefined()

  const texture_response = await post_action('generateBookTexture', {
    mode: 'no-spine',
    direction: 'ltr',
    sources: [{
      file_id: source.id,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    }],
  })
  expect(texture_response.status, texture_response.text).toBe(200)
  const texture = texture_response.body
  expect(texture).toMatchObject({
    mode: 'no-spine',
    assets: { kind: 'single' },
  })
  const front = texture.assets.faces.front
  expect(front.file_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
  expect(repo.get_blob_meta(front.file_id)).toMatchObject({
    mime: 'image/avif',
    width: front.width,
    height: front.height,
  })
  expect(repo.db.prepare('SELECT 1 FROM blob_pack_entries WHERE blob_id=?')
    .get(front.file_id.slice('$blob_'.length))).toBeDefined()
  const thumb = texture.assets.thumbs.front
  expect(thumb.file_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
  expect(repo.get_blob_meta(thumb.file_id)).toMatchObject({
    mime: 'image/avif',
    width: thumb.width,
    height: thumb.height,
  })
}, 30_000)
