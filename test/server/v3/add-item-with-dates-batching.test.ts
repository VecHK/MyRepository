import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { ADD_ITEM_WITH_DATES_BATCH_MAX_SIZE } from '../../../src/server/item-batching'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { ItemView } from '../../../src/shared/item'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>
let repo_counter = 0
let image_blob_id: string

const CREATE_DATE = '2024-01-02T03:04:05.678Z'
const UPDATE_DATE = '2025-02-03T04:05:06.789Z'
const RELEASE_DATE = '2023-12-31T23:59:59.123Z'
const dates = {
  create_date: CREATE_DATE,
  update_date: UPDATE_DATE,
  release_date: null,
}

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-add-item-with-dates-batching-'))
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

beforeEach(async () => {
  repo_counter += 1
  const storage_path = path.join(tmpdir, `storage-${repo_counter}`)
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
  app = createApi(repo)
  const png = await sharp({
    create: { width: 120, height: 160, channels: 3, background: '#336699' },
  }).png().toBuffer()
  image_blob_id = (await repo.upload_blob({
    bytes: png,
    filename: 'source.png',
    purpose: 'source',
  })).id
})

afterEach(() => {
  repo.close()
})

function post_action(action: string, payload?: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action, payload })
}

async function action<T = any>(action_name: string, payload?: unknown): Promise<T> {
  const response = await post_action(action_name, payload)
  expect(response.status, `${action_name}: ${response.text}`).toBe(200)
  return response.body as T
}

function item_count(): number {
  return (repo.db.prepare('SELECT COUNT(*) AS n FROM items').get() as { n: number }).n
}

test('creates all items in input order and runs the normal dated-item pipeline', async () => {
  const before = item_count()
  const payloads = [
    {
      role: 'tag',
      title: 'batch-tag',
      attributes: { tag_color: 'red' },
      ...dates,
    },
    {
      role: 'entity',
      kind: 'manga',
      title: 'batch-entity',
      create_date: CREATE_DATE,
      update_date: UPDATE_DATE,
      release_date: RELEASE_DATE,
    },
    {
      role: 'image',
      blob_id: image_blob_id,
      title: 'batch-image',
      ...dates,
    },
  ]

  const results = await action<Array<{ ok: true; id: number }>>(
    'addItemWithDatesBatching',
    payloads,
  )
  expect(results).toHaveLength(3)
  expect(results.every(result => result.ok)).toBe(true)
  expect(new Set(results.map(result => result.id)).size).toBe(3)
  expect(item_count()).toBe(before + 3)

  const items = await action<ItemView[]>('getItems', results.map(result => result.id))
  expect(items.map(item => item.role)).toEqual(['tag', 'entity', 'image'])
  expect(items[0]).toMatchObject({
    role: 'tag',
    title: 'batch-tag',
    attributes: { tag_color: 'red', reference_count: 0 },
  })
  expect(new Date(items[0].create_date).toISOString()).toBe(CREATE_DATE)
  expect(new Date(items[1].release_date!).toISOString()).toBe(RELEASE_DATE)
  expect(new Date(items[1].update_date).toISOString()).toBe(UPDATE_DATE)
  expect(items[2].cover).toMatchObject({ width: 120, height: 160 })
  expect(items[2].cover?.blob_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
})

test('schema validation rejects the whole array before creating any item', async () => {
  const before = item_count()
  const response = await post_action('addItemWithDatesBatching', [
    { role: 'tag', title: 'batch-never-created', ...dates },
    {
      role: 'image',
      blob_id: image_blob_id,
      title: 'batch-invalid-date',
      ...dates,
      create_date: 'not-a-date',
    },
  ])
  expect(response.status).toBe(400)
  expect(item_count()).toBe(before)
  expect((repo.db.prepare(`
    SELECT COUNT(*) AS n FROM items WHERE title = 'batch-never-created'
  `).get() as { n: number }).n).toBe(0)
})

test('a runtime failure is isolated to its array slot and other items still commit', async () => {
  const before = item_count()
  const results = await action<Array<
    | { ok: true; id: number }
    | { ok: false; status: number; message: string }
  >>('addItemWithDatesBatching', [
    { role: 'tag', title: 'batch-ok-before-failure', ...dates },
    {
      role: 'image',
      blob_id: 'f'.repeat(64),
      title: 'batch-missing-blob',
      ...dates,
    },
    { role: 'entity', kind: 'manga', title: 'batch-ok-after-failure', ...dates },
  ])

  expect(results).toHaveLength(3)
  expect(results[0]).toMatchObject({ ok: true })
  expect(results[1]).toMatchObject({
    ok: false,
    status: 400,
    message: expect.stringContaining('blob 不存在'),
  })
  expect(results[2]).toMatchObject({ ok: true })
  expect(item_count()).toBe(before + 2)
})

test('empty, oversized and locked batches are rejected before side effects', async () => {
  expect(ADD_ITEM_WITH_DATES_BATCH_MAX_SIZE).toBe(64)
  const before = item_count()
  expect((await post_action('addItemWithDatesBatching', [])).status).toBe(400)

  const oversized = Array.from(
    { length: ADD_ITEM_WITH_DATES_BATCH_MAX_SIZE + 1 },
    (_, index) => ({ role: 'tag', title: `batch-too-many-${index}`, ...dates }),
  )
  expect((await post_action('addItemWithDatesBatching', oversized)).status).toBe(400)
  expect(item_count()).toBe(before)

  await action('lock')
  const locked = await post_action('addItemWithDatesBatching', [
    { role: 'tag', title: 'batch-while-locked', ...dates },
  ])
  expect(locked.status).toBe(423)
  expect(item_count()).toBe(before)
  await action('unlock')
})
