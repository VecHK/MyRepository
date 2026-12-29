import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { BlobMeta, ItemView, RepoTag } from '../../../src/shared/item'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>
let repo_counter = 0

const CREATE_DATE = '2021-04-05T06:07:08.901Z'
const UPDATE_DATE = '2023-08-09T10:11:12.345+08:00'
const RELEASE_DATE = '2020-02-29T12:34:56.789Z'

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-add-item-with-dates-'))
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

function postAction(action_name: string, payload?: unknown) {
  return hono_request(app).post('/action').send({ action: action_name, payload })
}

async function action<T = any>(action_name: string, payload?: unknown): Promise<T> {
  const response = await postAction(action_name, payload)
  expect(response.status, `${action_name}: ${response.text}`).toBe(200)
  return JSON.parse(response.text) as T
}

async function action_error(action_name: string, payload?: unknown, status: number = 400) {
  const response = await postAction(action_name, payload)
  expect(response.status, `${action_name}: ${response.text}`).toBe(status)
  return JSON.parse(response.text) as { message: string }
}

async function upload_png(): Promise<BlobMeta> {
  const bytes = await sharp({
    create: { width: 2, height: 3, channels: 3, background: '#123456' },
  }).png().toBuffer()
  return repo.upload_blob({ bytes, filename: 'page.png' })
}

function iso(value: string | Date | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function item_count(): number {
  return (repo.db.prepare('SELECT COUNT(*) AS n FROM items').get() as { n: number }).n
}

describe('addItemWithDates', () => {
  test('stores all three explicit dates, including null release_date and offset timestamps', async () => {
    const image_meta = await upload_png()
    const tag = await action<RepoTag>('addItemWithDates', {
      role: 'tag',
      title: 'migrated-tag',
      attributes: { tag_color: 'red' },
      create_date: '2017-01-02T03:04:05.006Z',
      update_date: '2017-07-08T09:10:11.012Z',
      release_date: null,
    })
    expect(tag.role).toBe('tag')
    expect(tag.attributes).toMatchObject({ tag_color: 'red', reference_count: 0 })
    expect(iso(tag.create_date)).toBe('2017-01-02T03:04:05.006Z')
    expect(iso(tag.update_date)).toBe('2017-07-08T09:10:11.012Z')
    expect(tag.release_date).toBeNull()

    const image = await action<ItemView>('addItemWithDates', {
      role: 'image',
      blob_id: image_meta.id,
      title: 'migrated-page',
      tags: [tag.id],
      create_date: CREATE_DATE,
      update_date: UPDATE_DATE,
      release_date: RELEASE_DATE,
    })
    expect(iso(image.create_date)).toBe(CREATE_DATE)
    expect(iso(image.update_date)).toBe('2023-08-09T02:11:12.345Z')
    expect(iso(image.release_date)).toBe(RELEASE_DATE)

    // update_date may precede create_date; explicit migration dates are not normalized.
    const leaf = await action<ItemView>('addItemWithDates', {
      role: 'entity',
      kind: 'manga',
      title: 'migrated-leaf',
      create_date: '2022-01-01T00:00:00.000Z',
      update_date: '2019-01-01T00:00:00.000Z',
      release_date: null,
    })
    expect(iso(leaf.create_date)).toBe('2022-01-01T00:00:00.000Z')
    expect(iso(leaf.update_date)).toBe('2019-01-01T00:00:00.000Z')
    expect(leaf.release_date).toBeNull()

    const parent = await action<ItemView>('addItemWithDates', {
      role: 'entity',
      kind: 'manga',
      title: 'migrated-parent',
      tags: [tag.id],
      children: [image.id, leaf.id],
      create_date: '2024-01-02T03:04:05.678Z',
      update_date: '2025-02-03T04:05:06.789Z',
      release_date: '2023-12-31T23:59:59.123Z',
    })
    expect(parent.children).toEqual([image.id, leaf.id])
    expect(iso(parent.create_date)).toBe('2024-01-02T03:04:05.678Z')
    expect(iso(parent.update_date)).toBe('2025-02-03T04:05:06.789Z')
    expect(iso(parent.release_date)).toBe('2023-12-31T23:59:59.123Z')

    const fetched = await action<ItemView[]>('getItems', [image.id, leaf.id, parent.id])
    expect(fetched.map(item => [iso(item.create_date), iso(item.update_date), iso(item.release_date)])).toEqual([
      [CREATE_DATE, '2023-08-09T02:11:12.345Z', RELEASE_DATE],
      ['2022-01-01T00:00:00.000Z', '2019-01-01T00:00:00.000Z', null],
      ['2024-01-02T03:04:05.678Z', '2025-02-03T04:05:06.789Z', '2023-12-31T23:59:59.123Z'],
    ])
    expect((await action<RepoTag>('getItem', { item_id: tag.id })).attributes.reference_count).toBe(2)
  })

  test('does not touch child or parent-directory dates, while normal addItem keeps its existing behavior', async () => {
    const directory = await action<ItemView>('addItemWithDates', {
      role: 'dir',
      parent_id: repo.get_document_tree().root_id,
      title: 'migrated-dir',
      create_date: '2018-01-01T00:00:00.000Z',
      update_date: '2019-01-01T00:00:00.000Z',
      release_date: null,
    })
    const document = await action<ItemView>('addItemWithDates', {
      role: 'doc',
      parent_id: directory.id,
      title: 'migrated-doc',
      create_date: '2020-01-01T00:00:00.000Z',
      update_date: '2021-01-01T00:00:00.000Z',
      release_date: null,
    })
    expect(iso(document.create_date)).toBe('2020-01-01T00:00:00.000Z')
    expect(iso(document.update_date)).toBe('2021-01-01T00:00:00.000Z')
    expect(iso((await action<ItemView>('getItem', { item_id: directory.id })).update_date))
      .toBe('2019-01-01T00:00:00.000Z')

    const child = await action<ItemView>('addItemWithDates', {
      role: 'entity',
      kind: 'manga',
      title: 'untouched-child',
      create_date: '2011-01-01T00:00:00.000Z',
      update_date: '2012-02-02T00:00:00.000Z',
      release_date: null,
    })
    await action('addItemWithDates', {
      role: 'entity',
      kind: 'manga',
      title: 'migrated-parent',
      children: [child.id],
      create_date: '2020-01-01T00:00:00.000Z',
      update_date: '2021-01-01T00:00:00.000Z',
      release_date: null,
    })
    expect(iso((await action<ItemView>('getItem', { item_id: child.id })).update_date))
      .toBe('2012-02-02T00:00:00.000Z')

    const normal_child = await action<ItemView>('addItemWithDates', {
      role: 'entity',
      kind: 'manga',
      title: 'normal-child',
      create_date: '2013-01-01T00:00:00.000Z',
      update_date: '2014-01-01T00:00:00.000Z',
      release_date: null,
    })
    await action('addItem', {
      role: 'entity',
      kind: 'manga',
      title: 'normal-parent',
      children: [normal_child.id],
    })
    const normal_child_after = await action<ItemView>('getItem', { item_id: normal_child.id })
    expect(iso(normal_child_after.update_date)).not.toBe('2014-01-01T00:00:00.000Z')

    await action('addItem', {
      role: 'doc',
      parent_id: directory.id,
      title: 'normal-doc',
    })
    expect(iso((await action<ItemView>('getItem', { item_id: directory.id })).update_date))
      .not.toBe('2019-01-01T00:00:00.000Z')
  })

  test('requires all three date fields, accepts only valid ISO datetimes, and leaves no partial Item', async () => {
    const base = {
      role: 'entity',
      kind: 'manga',
      title: 'invalid-date-item',
      create_date: CREATE_DATE,
      update_date: UPDATE_DATE,
      release_date: RELEASE_DATE,
    }
    const before = item_count()
    const invalid_payloads: Array<Record<string, unknown>> = []
    for (const field of ['create_date', 'update_date', 'release_date'] as const) {
      const missing = { ...base }
      delete missing[field]
      invalid_payloads.push(missing)
    }
    invalid_payloads.push(
      { ...base, create_date: null },
      { ...base, update_date: null },
      { ...base, create_date: '2024-01-02' },
      { ...base, update_date: '2024-01-02T03:04:05' },
      { ...base, release_date: 'not-a-date' },
      { ...base, release_date: '2026-02-30T00:00:00.000Z' },
      { ...base, extra: true },
    )
    for (const payload of invalid_payloads) {
      const error = await action_error('addItemWithDates', payload)
      expect(error.message).toBeTruthy()
    }
    expect(item_count()).toBe(before)

    // Normal addItem must not silently accept the migration-only date fields.
    await action_error('addItem', {
      role: 'entity',
      kind: 'manga',
      title: 'normal-add-does-not-take-dates',
      create_date: CREATE_DATE,
      update_date: UPDATE_DATE,
    })
    expect(item_count()).toBe(before)
  })

  test('follows the existing repository lock gate', async () => {
    const payload = {
      role: 'entity',
      kind: 'manga',
      title: 'locked-migration-item',
      create_date: CREATE_DATE,
      update_date: UPDATE_DATE,
      release_date: null,
    }
    await action('lock')
    try {
      const blocked = await action_error('addItemWithDates', payload, 423)
      expect(blocked.message).toBe('repository is locked')
    } finally {
      await action('unlock')
    }
    const created = await action<ItemView>('addItemWithDates', payload)
    expect(iso(created.create_date)).toBe(CREATE_DATE)
  })
})
