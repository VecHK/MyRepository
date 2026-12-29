import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { ItemID } from '../../../src/shared/item'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmpdir: string
let repo: V3Repository
let ids: ItemID[]
let dated_late: ItemID
let dated_early: ItemID

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-listing-sort-'))
  const storage_path = path.join(tmpdir, 'storage')
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
  ids = []
  // id order: 1 (null), 2 (2024), 3 (null), 4 (2023), 5 (2024)
  const add = async (title: string, release_date: string | null) => {
    const item = await repo.add_item({
      role: 'entity',
      kind: 'manga',
      title,
      release_date,
    })
    ids.push(item.id)
    return item.id
  }
  await add('null-a', null)
  dated_late = await add('late-a', '2024-01-01T00:00:00.000Z')
  await add('null-b', null)
  dated_early = await add('early', '2023-01-01T00:00:00.000Z')
  await add('late-b', '2024-01-01T00:00:00.000Z')
})

afterAll(async () => {
  repo.close()
  await fs.rm(tmpdir, { recursive: true, force: true })
})

async function listing(desc: boolean, after_id?: ItemID): Promise<ItemID[]> {
  const rows = await repo.listing_item_advanced({
    sort_by: 'release_date',
    desc,
    ...(after_id === undefined ? {} : { after_id }),
    limit: 0,
    filter_groups: [],
  })
  return rows.map(row => row.id)
}

describe('date listing with null release_date', () => {
  test('ascending puts NULL first and descending is its exact reverse', async () => {
    // Old v2 behaviour: NULL dates are the lowest values; desc is the full reverse.
    const asc = [1, 3, 4, 2, 5]
    expect(await listing(false)).toEqual(asc)
    expect(await listing(true)).toEqual([...asc].reverse())
    expect(dated_late).toBe(2)
    expect(dated_early).toBe(4)
  })

  test('after_id follows the same NULL grouping in both directions', async () => {
    expect(await listing(false, ids[0])).toEqual([3, 4, 2, 5])
    expect(await listing(false, ids[2])).toEqual([4, 2, 5])
    expect(await listing(false, ids[3])).toEqual([2, 5])
    expect(await listing(false, ids[1])).toEqual([5])
    expect(await listing(false, ids[4])).toEqual([])

    expect(await listing(true, ids[4])).toEqual([2, 4, 3, 1])
    expect(await listing(true, ids[1])).toEqual([4, 3, 1])
    expect(await listing(true, ids[3])).toEqual([3, 1])
    expect(await listing(true, ids[2])).toEqual([1])
    expect(await listing(true, ids[0])).toEqual([])
  })
})
