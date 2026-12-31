import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { ItemID } from '../../../src/shared/item'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

const MAX_GET_ITEMS_IDS = 1_000_000
const GET_ITEMS_CHUNK_SIZE = 16_384

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-get-items-'))
  const storage_path = path.join(tmpdir, 'storage')
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
  app = createApi(repo)
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  repo.close()
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function post_get_items(ids: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action: 'getItems', payload: ids })
}

describe('getItems', () => {
  test('splits long ID lists into 16,384-ID chunks while preserving order and duplicates', async () => {
    const first = await repo.new_tag({ title: 'ChunkFirst' })
    const second = await repo.new_tag({ title: 'ChunkSecond' })
    const ids: ItemID[] = [
      ...Array.from({ length: GET_ITEMS_CHUNK_SIZE }, () => first.id),
      second.id,
      first.id,
    ]
    const query_spy = vi.spyOn(repo as unknown as {
      query_item_rows(ids: readonly number[]): unknown[]
    }, 'query_item_rows')

    const views = await repo.get_items(ids)

    expect(views).toHaveLength(GET_ITEMS_CHUNK_SIZE + 2)
    expect(views.slice(0, GET_ITEMS_CHUNK_SIZE).every(view => view.id === first.id)).toBe(true)
    expect(views.slice(GET_ITEMS_CHUNK_SIZE).map(view => view.id)).toEqual([second.id, first.id])
    expect(query_spy.mock.calls.map(([chunk]) => chunk.length))
      .toEqual([GET_ITEMS_CHUNK_SIZE, 2])
  })

  test('keeps empty-list and missing-item behavior', async () => {
    const item = await repo.new_tag({ title: 'ChunkMissing' })
    const missing_id = 9_999_999_999 as ItemID

    expect(await repo.get_items([])).toEqual([])
    await expect(repo.get_items([
      ...Array.from({ length: GET_ITEMS_CHUNK_SIZE }, () => item.id),
      missing_id,
    ])).rejects.toThrow(`getItem: Item(id=${missing_id}) not found`)
  })

  test('reads across multiple chunks through the API beyond SQLite\'s variable limit', async () => {
    const item = await repo.new_tag({ title: 'ChunkApi' })
    const ids = Array.from(
      { length: GET_ITEMS_CHUNK_SIZE * 2 + 2 },
      () => item.id,
    )

    const response = await post_get_items(ids)

    expect(response.status, response.text.slice(0, 300)).toBe(200)
    const items = JSON.parse(response.text) as Array<{ id: number }>
    expect(items).toHaveLength(ids.length)
    expect(items.every(view => view.id === item.id)).toBe(true)
  })

  test('accepts exactly 1,000,000 IDs at the API boundary', async () => {
    const item = await repo.new_tag({ title: 'ChunkLimitAccepted' })
    const get_items_spy = vi.spyOn(repo, 'get_items').mockResolvedValueOnce([])
    const ids = Array.from({ length: MAX_GET_ITEMS_IDS }, () => item.id)

    const response = await post_get_items(ids)

    expect(response.status).toBe(200)
    expect(JSON.parse(response.text)).toEqual([])
    expect(get_items_spy).toHaveBeenCalledTimes(1)
    expect(get_items_spy.mock.calls[0]![0]).toHaveLength(MAX_GET_ITEMS_IDS)
  })

  test('rejects 1,000,001 IDs without querying the repository', async () => {
    const get_items_spy = vi.spyOn(repo, 'get_items').mockResolvedValue([])
    const ids = Array.from({ length: MAX_GET_ITEMS_IDS + 1 }, () => 1)

    const response = await post_get_items(ids)

    expect(response.status).toBe(400)
    expect(JSON.parse(response.text)).toEqual({
      message: 'payload: getItems 最多接受 1,000,000 个 ItemID',
    })
    expect(get_items_spy).not.toHaveBeenCalled()
  })
})
