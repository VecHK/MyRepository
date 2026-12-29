import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { BlobMeta, ItemID, ItemRole } from '../../../src/shared/item'
import type { Tag, TagID } from '../../../src/shared/tag'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let tmpdir: string
let repo: V3Repository
let repo_counter = 0

async function fresh_repo(): Promise<V3Repository> {
  repo_counter += 1
  const storage_path = path.join(tmpdir, `storage-${repo_counter}`)
  return open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
}

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-tag-items-'))
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

beforeEach(async () => {
  repo = await fresh_repo()
})

afterEach(() => {
  repo.close()
})

async function ref_count(tag_id: TagID): Promise<number> {
  return (await repo.get_tag(tag_id)).attributes.reference_count
}

describe('role=tag Items and reference_count', () => {
  test('newTag creates a Tag ItemView with zero count and no tags field', async () => {
    const tag = await repo.new_tag({ title: 'type/manga', attributes: { tag_color: 'red' } })

    expect(tag).toMatchObject({
      role: 'tag',
      kind: null,
      title: 'type/manga',
      parent_id: null,
      order_index: null,
      blob_id: null,
      children: [],
      blob: null,
      cover: null,
      attributes: { tag_color: 'red', reference_count: 0 },
    })
    expect('tags' in tag).toBe(false)

    const fetched = await repo.get_item(tag.id)
    expect(fetched.role).toBe('tag')
    expect('tags' in fetched).toBe(false)
  })

  test('tag title is unique case-insensitively only among role=tag Items', async () => {
    const alpha = await repo.new_tag({ title: 'Alpha' })
    await expect(repo.new_tag({ title: 'alpha' })).rejects.toThrow(/duplicate tag name/)
    expect(await repo.tagname_has_duplicate(['Alpha', 'alpha', 'Beta'])).toEqual([true, true, false])
    expect(await repo.get_tag_by_name('ALPHA')).toMatchObject({ id: alpha.id })

    // Other roles may share a title with a Tag.
    const content = await repo.add_item({ role: 'entity', kind: 'manga', title: 'Alpha' })
    expect(content.role).toBe('entity')

    const beta = await repo.new_tag({ title: 'Beta' })
    await expect(repo.update_tag(beta.id, { title: 'ALPHA' })).rejects.toThrow(/duplicate tag name/)
    await repo.update_tag(beta.id, { title: 'Beta2' })
    expect(await repo.get_tag_by_name('BETA2')).toMatchObject({ id: beta.id, title: 'Beta2' })
  })

  test('name lookup uses the partial name_key unique index', async () => {
    const plan = repo.db.prepare(`
      EXPLAIN QUERY PLAN
      SELECT id FROM items WHERE role = 'tag' AND name_key = ? LIMIT 1
    `).all('x') as Array<{ detail: string }>
    expect(plan.map(row => row.detail).join('\n')).toContain('items_tag_name_key')
  })

  test('item_tags triggers maintain reference_count for add, replace and remove', async () => {
    const alpha = await repo.new_tag({ title: 'alpha' })
    const beta = await repo.new_tag({ title: 'beta' })
    const item = await repo.add_item({ role: 'entity', kind: 'note', title: 'A', tags: [alpha.id, beta.id] })
    expect(await ref_count(alpha.id)).toBe(1)
    expect(await ref_count(beta.id)).toBe(1)

    await repo.update_item(item.id, { tags: [alpha.id] })
    expect(await ref_count(alpha.id)).toBe(1)
    expect(await ref_count(beta.id)).toBe(0)

    await repo.update_item(item.id, { tags: [alpha.id, beta.id] })
    expect(await ref_count(alpha.id)).toBe(1)
    expect(await ref_count(beta.id)).toBe(1)

    await repo.update_item(item.id, { tags: [] })
    expect(await ref_count(alpha.id)).toBe(0)
    expect(await ref_count(beta.id)).toBe(0)
  })

  test('updating a tag applies a per-key patch and keeps the server-managed count', async () => {
    const tag = await repo.new_tag({
      title: 'alpha',
      attributes: { tag_color: 'red', quick_tag_order: 0 },
    })
    const item = await repo.add_item({ role: 'entity', kind: 'note', title: 'A', tags: [tag.id] })

    await repo.update_tag(tag.id, { attributes: { tag_color: 'blue' } })
    const updated = await repo.get_tag(tag.id)
    expect(updated.attributes).toEqual({
      tag_color: 'blue',
      quick_tag_order: 0,
      reference_count: 1,
    })

    await repo.update_tag(tag.id, { attributes: { quick_tag_order: null } })
    expect((await repo.get_tag(tag.id)).attributes).toEqual({
      tag_color: 'blue',
      reference_count: 1,
    })

    await repo.update_item(item.id, { tags: [] })
    expect((await repo.get_tag(tag.id)).attributes.reference_count).toBe(0)
  })

  test('deleting or recursively deleting content Items decrements reference_count', async () => {
    const tag = await repo.new_tag({ title: 'alpha' })
    const parent = await repo.add_item({ role: 'entity', kind: 'note', title: 'P' })
    const child = await repo.add_item({ role: 'entity', kind: 'note', title: 'C' })
    await repo.update_item(parent.id, { children: [child.id] })
    await repo.update_item(parent.id, { tags: [tag.id] })
    await repo.update_item(child.id, { tags: [tag.id] })
    expect(await ref_count(tag.id)).toBe(2)

    const deleted = await repo.delete_item_recursive(parent.id)
    expect(deleted).toEqual([parent.id, child.id])
    expect(await ref_count(tag.id)).toBe(0)
  })

  test('updateTag rejects a non-Tag Item target and leaves it untouched', async () => {
    const content = await repo.add_item({
      role: 'entity', kind: 'note', title: 'Keep me', attributes: { keep: true },
    })
    await expect(repo.update_tag(content.id, { title: 'Hacked', attributes: { tag_color: 'blue' } }))
      .rejects.toThrow(/tag\(id=.*\) not found/)
    const after = await repo.get_item(content.id)
    expect(after.title).toBe('Keep me')
    expect(after.attributes).toEqual({ keep: true })
  })

  test('deleteTag removes all relations and the Tag Item', async () => {
    const tag = await repo.new_tag({ title: 'alpha' })
    const item = await repo.add_item({ role: 'entity', kind: 'note', title: 'A', tags: [tag.id] })
    await repo.delete_tag(tag.id)

    expect((await repo.get_item(item.id)).tags).toEqual([])
    await expect(repo.get_tag(tag.id)).rejects.toThrow(/tag\(id=.*\) not found/)
    expect((await repo.get_item(item.id)).update_date).toBeInstanceOf(Date)
  })

  test('a Tag Item cannot be given tags or children at the repository layer', async () => {
    const tag = await repo.new_tag({ title: 'alpha' })
    await expect(repo.update_item(tag.id, { tags: [] } as never))
      .rejects.toThrow(/tag item cannot carry tags/)
    await expect(repo.update_item(tag.id, { children: [] } as never))
      .rejects.toThrow(/tag item cannot have children/)
    await expect(repo.add_item({ role: 'tag', title: 'beta', tags: [] } as never))
      .rejects.toThrow(/tag item cannot carry tags/)
    expect(await repo.get_tag(tag.id)).toMatchObject({ title: 'alpha' })
    expect((await repo.get_tag(tag.id)).attributes.reference_count).toBe(0)
  })

  test('item_tags database triggers reject tag-on-tag and non-tag tag targets', async () => {
    const tag = await repo.new_tag({ title: 'alpha' })
    const other = await repo.new_tag({ title: 'beta' })
    const content = await repo.add_item({ role: 'entity', kind: 'note', title: 'A' })
    const insert = repo.db.prepare('INSERT INTO item_tags (item_id, tag_id, position) VALUES (?, ?, ?)')

    expect(() => insert.run(tag.id, other.id, 0)).toThrow(/a tag item cannot carry tags/)
    expect(() => insert.run(content.id, content.id, 0)).toThrow(/must reference a tag item/)
    expect(() => insert.run(content.id, tag.id, 0)).not.toThrow()
    expect(await ref_count(tag.id)).toBe(1)
  })

  test('generic listing excludes role=tag; getItems and getServerStatus distinguish them', async () => {
    const tag = await repo.new_tag({ title: 'alpha' })
    const item = await repo.add_item({ role: 'entity', kind: 'note', title: 'A', tags: [tag.id] })
    const listed = await repo.listing_item_advanced({ sort_by: 'id', limit: 100, filter_groups: [] })
    expect(listed.map(row => row.id)).toEqual([item.id])
    expect((await repo.get_items([tag.id])).map(row => row.id)).toEqual([tag.id])
    expect(await repo.get_server_status()).toEqual({ tag_count: 1, item_count: 1 })
  })
})
