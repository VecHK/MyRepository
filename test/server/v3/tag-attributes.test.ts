import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { RepoTag } from '../../../src/shared/item'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>
let repo_counter = 0

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-tag-attributes-'))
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

function post_action(action_name: string, payload?: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action: action_name, payload })
}

async function action<T = any>(action_name: string, payload?: unknown): Promise<T> {
  const response = await post_action(action_name, payload)
  expect(response.status, `${action_name}: ${response.text}`).toBe(200)
  return JSON.parse(response.text) as T
}

async function action_error(action_name: string, payload: unknown): Promise<{ message: string }> {
  const response = await post_action(action_name, payload)
  expect(response.status, `${action_name}: ${response.text}`).toBe(400)
  return JSON.parse(response.text) as { message: string }
}

describe('role=tag attribute validation', () => {
  test('Tag creation accepts only the user attribute allowlist', async () => {
    const created = await action<RepoTag>('newTag', {
      title: 'valid-tag',
      attributes: { tag_color: 'blue', quick_tag_order: 0 },
    })
    expect(created.attributes).toEqual({
      tag_color: 'blue',
      quick_tag_order: 0,
      reference_count: 0,
    })

    const invalid_attributes = [
      { reference_count: 0 },
      { reference_count: 999 },
      { other: 'x' },
      { tag_color: 'pink' },
      { tag_color: null },
      { quick_tag_order: -1 },
      { quick_tag_order: 1.5 },
      { quick_tag_order: '1' },
      { quick_tag_order: null },
      { quick_tag_order: Number.MAX_SAFE_INTEGER + 1 },
    ]
    for (const [index, attributes] of invalid_attributes.entries()) {
      await action_error('newTag', { title: `bad-new-tag-${index}`, attributes })
    }

    const added = await action<RepoTag>('addItem', {
      role: 'tag',
      title: 'valid-added-tag',
      attributes: { tag_color: 'green' },
    })
    expect(added.attributes).toEqual({ tag_color: 'green', reference_count: 0 })
    await action_error('addItem', {
      role: 'tag',
      title: 'bad-added-tag',
      attributes: { reference_count: 0 },
    })
    await action_error('addItem', {
      role: 'tag',
      title: 'bad-added-tag-color',
      attributes: { tag_color: 'pink' },
    })

    const dates = {
      create_date: '2024-01-02T03:04:05.000Z',
      update_date: '2024-02-03T04:05:06.000Z',
      release_date: null,
    }
    const dated = await action<RepoTag>('addItemWithDates', {
      role: 'tag',
      title: 'valid-dated-tag',
      attributes: { quick_tag_order: 2 },
      ...dates,
    })
    expect(dated.attributes).toEqual({ quick_tag_order: 2, reference_count: 0 })
    await action_error('addItemWithDates', {
      role: 'tag',
      title: 'bad-dated-tag',
      attributes: { reference_count: 0 },
      ...dates,
    })
  })

  test('updateTag applies a per-key patch and removes keys only for null', async () => {
    const tag = await action<RepoTag>('newTag', {
      title: 'patch-tag',
      attributes: { tag_color: 'red', quick_tag_order: 0 },
    })
    const item = await action('addItem', {
      role: 'entity',
      kind: 'note',
      title: 'tagged-item',
      tags: [tag.id],
    })

    await action('updateTag', {
      id: tag.id,
      data: { attributes: { tag_color: 'blue' } },
    })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      tag_color: 'blue',
      quick_tag_order: 0,
      reference_count: 1,
    })

    await action('updateTag', {
      id: tag.id,
      data: { attributes: { quick_tag_order: 3 } },
    })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      tag_color: 'blue',
      quick_tag_order: 3,
      reference_count: 1,
    })

    await action('updateTag', {
      id: tag.id,
      data: { attributes: { tag_color: null } },
    })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      quick_tag_order: 3,
      reference_count: 1,
    })

    await action('updateTag', {
      id: tag.id,
      data: { title: 'patched-tag', attributes: { quick_tag_order: null } },
    })
    expect(await action<RepoTag>('getTag', { tag_id: tag.id })).toMatchObject({
      title: 'patched-tag',
      attributes: { reference_count: 1 },
    })

    await action('updateTag', { id: tag.id, data: { attributes: {} } })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      reference_count: 1,
    })

    await action('updateItem', { id: item.id, data: { tags: [] } })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      reference_count: 0,
    })
  })

  test('updateTag rejects invalid attributes atomically', async () => {
    const tag = await action<RepoTag>('newTag', {
      title: 'atomic-tag',
      attributes: { tag_color: 'red', quick_tag_order: 4 },
    })
    const invalid_attributes = [
      { reference_count: 0 },
      { reference_count: 999 },
      { tag_color: 'blue', reference_count: 1 },
      { other: 'x' },
      { tag_color: 'pink' },
      { tag_color: 'blue', other: 'x' },
      { tag_color: null, other: 'x' },
      { quick_tag_order: -1 },
      { quick_tag_order: 1.5 },
      { quick_tag_order: '1' },
      { quick_tag_order: Number.MAX_SAFE_INTEGER + 1 },
    ]

    for (const [index, attributes] of invalid_attributes.entries()) {
      const error = await action_error('updateTag', {
        id: tag.id,
        data: { title: `changed-${index}`, attributes },
      })
      expect(error.message.length).toBeGreaterThan(0)
      const current = await action<RepoTag>('getTag', { tag_id: tag.id })
      expect(current.title).toBe('atomic-tag')
      expect(current.attributes).toEqual({
        tag_color: 'red',
        quick_tag_order: 4,
        reference_count: 0,
      })
    }
  })

  test('generic updateItem and updateInLock cannot write Tag attributes', async () => {
    const tag = await action<RepoTag>('newTag', {
      title: 'generic-tag',
      attributes: { tag_color: 'red', quick_tag_order: 0 },
    })

    await action_error('updateItem', {
      id: tag.id,
      data: { attributes: { tag_color: 'green' } },
    })
    await action_error('updateItem', {
      id: tag.id,
      data: { attributes: { reference_count: 5 } },
    })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      tag_color: 'red',
      quick_tag_order: 0,
      reference_count: 0,
    })

    await action('updateItem', { id: tag.id, data: { title: 'renamed-tag' } })
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).title).toBe('renamed-tag')

    await action('lock')
    try {
      await action_error('updateInLock', {
        id: tag.id,
        data: { attributes: { quick_tag_order: 1 } },
      })
    } finally {
      await action('unlock')
    }
    expect((await action<RepoTag>('getTag', { tag_id: tag.id })).attributes).toEqual({
      tag_color: 'red',
      quick_tag_order: 0,
      reference_count: 0,
    })
  })

  test('repository writes apply the same Tag attribute rules', async () => {
    await expect(repo.new_tag({
      title: 'repo-bad-tag',
      attributes: { reference_count: 0 } as never,
    })).rejects.toThrow()

    const tag = await repo.new_tag({
      title: 'repo-tag',
      attributes: { tag_color: 'red', quick_tag_order: 0 },
    })
    await expect(repo.update_tag(tag.id, {
      attributes: { reference_count: 1 } as never,
    })).rejects.toThrow()
    await expect(repo.update_item(tag.id, {
      attributes: { tag_color: 'blue' },
    } as never)).rejects.toThrow(/updateTag/)

    expect((await repo.get_tag(tag.id)).attributes).toEqual({
      tag_color: 'red',
      quick_tag_order: 0,
      reference_count: 0,
    })
  })
})
