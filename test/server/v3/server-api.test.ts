import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { createApi } from '../../../src/server/api'
import { open_v3_repository, type V3Repository } from '../../../src/server/repo/repository'
import type { BlobMeta, ItemID, RepoTag } from '../../../src/shared/item'
import type { FilterGroup } from '../../../src/shared/filter'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'
import { hono_request } from './hono-test-client'

let tmpdir: string
let repo: V3Repository
let app: ReturnType<typeof createApi>

let png_meta: BlobMeta
let txt_meta: BlobMeta

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-v3-api-'))
  const storage_path = path.join(tmpdir, 'storage')
  repo = await open_v3_repository(storage_path, test_blob_storage(storage_path), create_test_image_service())
  app = createApi(repo)
})

afterAll(async () => {
  repo.close()
  await fs.rm(tmpdir, { recursive: true, force: true })
})

function postAction(action_name: string, payload?: unknown) {
  return hono_request(app)
    .post('/action')
    .send({ action: action_name, payload })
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

async function upload(file: Buffer, filename: string) {
  const response = await hono_request(app)
    .post('/blobs')
    .attach('file', file, filename)
  expect(response.status, response.text).toBe(200)
  return response.body as BlobMeta
}

async function make_png(width: number, height: number, background: string): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background },
  }).png().toBuffer()
}

function binary_parser(res: NodeJS.ReadableStream, callback: (err: Error | null, body?: unknown) => void) {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => callback(null, Buffer.concat(chunks)))
  res.on('error', (error: Error) => callback(error))
}

function has_children_group(): FilterGroup {
  return {
    logic: 'and',
    invert: false,
    rules: [{
      name: 'has_children',
      input: null,
      logic: 'and',
      invert: false,
    }],
  }
}

function title_group(title: string, ignore_case?: boolean): FilterGroup {
  return {
    logic: 'and',
    invert: false,
    rules: [{
      name: 'title',
      input: title,
      logic: 'and',
      invert: false,
      ...(ignore_case === undefined ? {} : { ignore_case }),
    }],
  }
}

describe('v3 server API', () => {
  test('blob upload spools to os.tmpdir and blob serving round-trips bytes', async () => {
    const png = await make_png(96, 128, '#336699')
    png_meta = await upload(png, 'cover.png')
    expect(png_meta.id).toMatch(/^\$blob_[0-9a-f]{64}$/)
    expect(png_meta).toMatchObject({ mime: 'image/png', width: 96, height: 128, size: png.length })

    const txt = Buffer.from('hello v3 blob', 'utf8')
    txt_meta = await upload(txt, 'notes.txt')
    expect(txt_meta).toMatchObject({
      id: expect.stringMatching(/^\$blob_[0-9a-f]{64}$/),
      mime: 'text/plain',
      width: null,
      height: null,
      size: txt.length,
    })

    // Storage only contains content-addressed blobs, never an upload temp dir.
    const storage_entries = await fs.readdir(path.join(tmpdir, 'storage'))
    expect(storage_entries).not.toContain('uploadtemp')

    const served = await hono_request(app)
      .get(`/blobs/${png_meta.id}`)
      .buffer(true)
      .parse(binary_parser)
    expect(served.status).toBe(200)
    expect(served.headers['content-type']).toBe('image/png')
    expect(served.headers['content-length']).toBe(String(png.length))
    expect(served.headers['cache-control']).toContain('immutable')
    expect(Buffer.compare(served.body as Buffer, png)).toBe(0)

    const missing = await hono_request(app).get(`/blobs/${'0'.repeat(64)}`)
    expect(missing.status).toBe(404)
    const invalid = await hono_request(app).get('/blobs/not-a-blob-id')
    expect(invalid.status).toBe(400)

    const no_file = await hono_request(app).post('/blobs').field('x', '1')
    expect(no_file.status).toBe(400)
  })

  test('tag actions keep their v2 semantics on the v3 repository', async () => {
    const alpha = await action<RepoTag>('newTag', { title: 'Alpha', attributes: { tag_color: 'blue' } })
    const beta = await action<RepoTag>('newTag', { title: 'Beta', attributes: {} })
    expect(alpha).toMatchObject({ title: 'Alpha', attributes: { tag_color: 'blue' } })
    expect(typeof alpha.id).toBe('number')

    expect(await action('tagnameHasDuplicate', ['Alpha', 'Gamma', 'alpha']))
      .toEqual([true, false, true])
    expect(await action('getTagByName', 'Alpha')).toMatchObject({ id: alpha.id })
    expect(await action('getTagByName', 'does-not-exist')).toBeNull()
    expect(await action('getTag', { tag_id: beta.id })).toMatchObject({ title: 'Beta' })

    const gamma = await action<RepoTag>('getTagIfNoexistsWillCreateIt', 'Gamma')
    expect(gamma).toMatchObject({ title: 'Gamma', attributes: {} })
    expect(await action('getTagIfNoexistsWillCreateIt', 'Gamma')).toMatchObject({ id: gamma.id })

    expect((await action<RepoTag[]>('searchTag', 'ph')).map(tag => tag.title)).toEqual(['Alpha'])
    const page = await action<{ tags: RepoTag[], has_more: boolean }>('searchTagPage', {
      query: 'a',
      offset: 0,
      limit: 2,
    })
    expect(page.has_more).toBe(true)
    expect(page.tags.map(tag => tag.title)).toEqual(['Alpha', 'Beta'])

    await action('updateTag', { id: alpha.id, data: { attributes: { quick_tag_order: 1 } } })
    await action('updateTag', { id: beta.id, data: { attributes: { quick_tag_order: 0 } } })
    const quick_tags = await action<RepoTag[]>('getQuickTags')
    expect(quick_tags.map(tag => tag.id)).toEqual([beta.id, alpha.id])
    expect(await action<RepoTag>('getTag', { tag_id: alpha.id })).toMatchObject({
      attributes: { tag_color: 'blue', quick_tag_order: 1, reference_count: 0 },
    })

    const status = await action<{ item_count: number, tag_count: number }>('getServerStatus')
    expect(status).toEqual({ item_count: 0, tag_count: 3 })
  })

  test('item actions expose derived children / blob / cover views', async () => {
    const tags = await action<RepoTag[]>('getQuickTags')
    const beta = tags.find(tag => tag.title === 'Beta') as RepoTag
    const alpha = tags.find(tag => tag.title === 'Alpha') as RepoTag

    const image = await action('addItem', {
      role: 'image',
      blob_id: png_meta.id,
      title: 'page-1',
      attributes: { note: 'page' },
      tags: [alpha.id],
      release_date: '2024-01-02T00:00:00.000Z',
    })
    expect(image).toMatchObject({
      role: 'image',
      kind: null,
      title: 'page-1',
      attributes: { note: 'page' },
      tags: [alpha.id],
      parent_id: null,
      order_index: null,
      blob_id: png_meta.id,
      children: [],
    })
    expect(image.blob).toEqual(png_meta)
    expect(image.cover).toMatchObject({
      image_id: image.id,
      width: 96,
      height: 128,
    })
    expect(image.cover.blob_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
    const usages = await action('getBlobReferences', { blob_id: image.cover.blob_id, page: 0 })
    expect(usages.rows).toContainEqual(expect.objectContaining({ id: image.id, source: 'thumbnail' }))
    expect(new Date(image.release_date).toISOString()).toBe('2024-01-02T00:00:00.000Z')
    expect(new Date(image.create_date).getTime()).not.toBeNaN()
    expect(new Date(image.update_date).getTime()).not.toBeNaN()

    const book = await action('addItem', {
      role: 'entity',
      kind: 'manga',
      title: 'Book',
      attributes: { rating: 5 },
      tags: [alpha.id, beta.id],
      children: [image.id],
      release_date: null,
    })
    expect(book).toMatchObject({
      role: 'entity',
      kind: 'manga',
      title: 'Book',
      tags: [alpha.id, beta.id],
      parent_id: null,
      order_index: null,
      blob_id: null,
      blob: null,
      children: [image.id],
      release_date: null,
    })
    expect(book.cover).toEqual(image.cover)

    const image_after = await action('getItem', { item_id: image.id })
    expect(image_after.parent_id).toBe(book.id)
    expect(image_after.order_index).toBe(0)

    const file_item = await action('addItem', {
      role: 'file',
      blob_id: txt_meta.id,
      title: 'notes.txt',
    })
    expect(file_item).toMatchObject({
      role: 'file',
      kind: null,
      blob_id: txt_meta.id,
      cover: null,
      tags: [],
    })
    expect(file_item.blob).toEqual(txt_meta)

    const items = await action('getItems', [book.id, image.id, file_item.id])
    expect(items.map((item: { id: number }) => item.id)).toEqual([book.id, image.id, file_item.id])

    await action('updateItem', {
      id: book.id,
      data: {
        title: 'Book v2',
        attributes: { rating: 4 },
        release_date: '2024-05-06T00:00:00.000Z',
        children: [image.id, file_item.id],
      },
    })
    const book_after = await action('getItem', { item_id: book.id })
    expect(book_after.title).toBe('Book v2')
    expect(book_after.attributes).toEqual({ rating: 4 })
    expect(new Date(book_after.release_date).toISOString()).toBe('2024-05-06T00:00:00.000Z')
    expect(book_after.children).toEqual([image.id, file_item.id])

    const children = await action('getItems', [image.id, file_item.id])
    expect(children.map((item: { parent_id: number, order_index: number }) => [item.parent_id, item.order_index]))
      .toEqual([[book.id, 0], [book.id, 1]])

    // Reordering siblings must not collide with the unique (parent_id, order_index) index.
    await action('updateItem', { id: book.id, data: { children: [file_item.id, image.id] } })
    const reordered_book = await action('getItem', { item_id: book.id })
    expect(reordered_book.children).toEqual([file_item.id, image.id])
    const reordered_children = await action('getItems', [file_item.id, image.id])
    expect(reordered_children.map((item: { order_index: number }) => item.order_index)).toEqual([0, 1])

    // Remove a child, then re-add it at the front (the old slot must be reusable).
    await action('updateItem', { id: book.id, data: { children: [image.id] } })
    expect((await action('getItem', { item_id: file_item.id })).parent_id).toBeNull()
    await action('updateItem', { id: book.id, data: { children: [file_item.id, image.id] } })
    const restored_book = await action('getItem', { item_id: book.id })
    expect(restored_book.children).toEqual([file_item.id, image.id])

    // Tag deletion detaches the tag from items and touches item dates.
    const temp_tag = await action<RepoTag>('newTag', { title: 'TempTag' })
    await action('updateItem', { id: image.id, data: { tags: [alpha.id, temp_tag.id] } })
    await action('deleteTag', { tag_id: temp_tag.id })
    expect((await action('getItem', { item_id: image.id })).tags).toEqual([alpha.id])

    // Deleting a parent that still has children is rejected.
    const bad_delete = await action_error('deleteItem', book.id)
    expect(bad_delete.message).toContain('removeItem')
  })

  test('filterList / listingItemAdvanced / listingItemAdvancedIds use SQL filters', async () => {
    const all = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [],
    })
    const ids = all.map((item: { id: number }) => item.id)
    expect(ids.length).toBe(3)

    const filtered = await action('filterList', {
      ids: [...ids].reverse(),
      filter_groups: [has_children_group()],
    })
    expect(filtered.length).toBe(1)
    expect(filtered[0].kind).toBe('manga')

    const by_title = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [title_group('Book')],
    })
    expect(by_title.map((item: { id: number }) => item.id)).toEqual(filtered.map((item: { id: number }) => item.id))
    const by_title_ignore_case = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [title_group('bOOK')],
    })
    expect(by_title_ignore_case.map((item: { id: number }) => item.id))
      .toEqual(by_title.map((item: { id: number }) => item.id))
    const by_title_case_sensitive = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [title_group('bOOK', false)],
    })
    expect(by_title_case_sensitive).toEqual([])
    await action_error('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [{
        logic: 'and',
        invert: false,
        rules: [{
          name: 'title',
          input: 'Book',
          logic: 'and',
          ignore_case: 'yes',
        }],
      }],
    })

    const page = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 2,
      filter_groups: [],
    })
    expect(page.map((item: { id: number }) => item.id)).toEqual(ids.slice(0, 2))

    const after_page = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 2,
      after_id: ids[0],
      filter_groups: [],
    })
    expect(after_page.map((item: { id: number }) => item.id)).toEqual(ids.slice(1, 3))

    const id_page = await action<ItemID[]>('listingItemAdvancedIds', {
      sort_by: 'id',
      desc: false,
      limit: 2,
      filter_groups: [],
    })
    expect(id_page.every(id => typeof id === 'number')).toBe(true)
    expect(id_page).toEqual(ids.slice(0, 2))

    const gamma = await action<RepoTag>('getTagByName', 'Gamma')
    const would_change = await action<ItemID[]>('listingItemAdvancedIds', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [],
      steps: [{ id: 1, kind: 'append', tag: gamma }],
    })
    expect(would_change).toEqual(ids)

    const image_id = ids[1]
    await action('updateItem', { id: image_id, data: { tags: [gamma.id] } })
    const would_change_after = await action<ItemID[]>('listingItemAdvancedIds', {
      sort_by: 'id',
      desc: false,
      limit: 10,
      filter_groups: [],
      steps: [{ id: 1, kind: 'append', tag: gamma }],
    })
    expect(would_change_after).toEqual(ids.filter((id: number) => id !== image_id))
  })

  test('lock gate allows only updateInLock / unlock / getItems and preserves update_date', async () => {
    const target = await action('addItem', {
      role: 'entity',
      kind: 'note',
      title: 'Lock target',
    })
    const before = await action('getItem', { item_id: target.id })
    const alpha = await action<RepoTag>('getTagByName', 'Alpha')

    expect(await action('lock')).toEqual({ message: 'done' })

    const blocked = await action_error('getItem', { item_id: target.id }, 423)
    expect(blocked.message).toBe('repository is locked')
    await action_error('addItem', { role: 'entity', kind: 'note', title: 'nope' }, 423)
    await action_error('getQuickTags', undefined, 423)
    await action_error('updateItem', { id: target.id, data: { title: 'nope' } }, 423)
    await action_error('removeItemTagsWithoutUpdateDate', {
      id: target.id,
      tag_ids: [alpha.id],
    }, 423)

    const readable = await action('getItems', [target.id])
    expect(readable).toHaveLength(1)
    expect(readable[0].title).toBe('Lock target')

    await action('updateInLock', {
      id: target.id,
      data: {
        title: 'Locked title',
        tags: [alpha.id],
        kind: 'author',
        attributes: { custom: 1 },
        release_date: '2026-05-06T07:08:09.000Z',
      },
    })
    const while_locked = await action('getItems', [target.id])
    expect(while_locked[0]).toMatchObject({
      title: 'Locked title',
      tags: [alpha.id],
      kind: 'author',
      attributes: { custom: 1 },
    })
    expect(new Date(while_locked[0].release_date).toISOString())
      .toBe('2026-05-06T07:08:09.000Z')
    expect(while_locked[0].update_date).toBe(before.update_date)

    expect(await action('unlock')).toEqual({ message: 'done' })
    const after = await action('getItem', { item_id: target.id })
    expect(after).toMatchObject({
      title: 'Locked title',
      tags: [alpha.id],
      kind: 'author',
      attributes: { custom: 1 },
    })
    expect(new Date(after.release_date).toISOString()).toBe('2026-05-06T07:08:09.000Z')
    expect(after.update_date).toBe(before.update_date)

    const unlock_again = await action_error('unlock')
    expect(unlock_again.message).toContain('not locked')
    const update_not_locked = await action_error('updateInLock', {
      id: target.id,
      data: { title: 'nope' },
    })
    expect(update_not_locked.message).toContain('not locked')

    // Clean up so later tests see a small, predictable listing.
    const deleted = await action('deleteItemRecursive', target.id)
    expect(deleted.deleted_ids).toEqual([target.id])
  })

  test('removeItemTagsWithoutUpdateDate removes only selected tag relations and preserves dates', async () => {
    const keep_tag = await action<RepoTag>('newTag', {
      title: 'RemoveTagKeep',
      attributes: {},
    })
    const remove_tag = await action<RepoTag>('newTag', {
      title: 'RemoveTagDrop',
      attributes: {},
    })
    const absent_tag = await action<RepoTag>('newTag', {
      title: 'RemoveTagAbsent',
      attributes: {},
    })
    const item = await action('addItemWithDates', {
      role: 'entity',
      kind: 'note',
      title: 'Tag removal target',
      attributes: { stable: true },
      tags: [keep_tag.id, remove_tag.id],
      release_date: '2020-04-05T06:07:08.009Z',
      create_date: '2019-02-03T04:05:06.007Z',
      update_date: '2021-03-04T05:06:07.008Z',
    })
    const before = await action('getItem', { item_id: item.id })
    expect(before.tags).toEqual([keep_tag.id, remove_tag.id])
    expect((await action<RepoTag>('getTag', { tag_id: keep_tag.id }))
      .attributes.reference_count).toBe(1)
    expect((await action<RepoTag>('getTag', { tag_id: remove_tag.id }))
      .attributes.reference_count).toBe(1)

    expect(await action('removeItemTagsWithoutUpdateDate', {
      id: item.id,
      tag_ids: [remove_tag.id, remove_tag.id, absent_tag.id],
    })).toEqual({ message: 'done' })

    const after = await action('getItem', { item_id: item.id })
    expect(after).toMatchObject({
      title: 'Tag removal target',
      attributes: { stable: true },
      tags: [keep_tag.id],
    })
    expect(after.update_date).toBe(before.update_date)
    expect(new Date(after.update_date).toISOString()).toBe('2021-03-04T05:06:07.008Z')
    expect((await action<RepoTag>('getTag', { tag_id: keep_tag.id }))
      .attributes.reference_count).toBe(1)
    expect((await action<RepoTag>('getTag', { tag_id: remove_tag.id }))
      .attributes.reference_count).toBe(0)

    // The operation is idempotent: already removed relations are a no-op.
    expect(await action('removeItemTagsWithoutUpdateDate', {
      id: item.id,
      tag_ids: [remove_tag.id],
    })).toEqual({ message: 'done' })
    const repeated = await action('getItem', { item_id: item.id })
    expect(repeated.tags).toEqual([keep_tag.id])
    expect(repeated.update_date).toBe(before.update_date)

    await action_error('removeItemTagsWithoutUpdateDate', {
      id: keep_tag.id,
      tag_ids: [remove_tag.id],
    })
    await action_error('removeItemTagsWithoutUpdateDate', {
      id: 2_000_000_000,
      tag_ids: [remove_tag.id],
    })

    await action('deleteItem', item.id)
    await action('deleteTag', { tag_id: keep_tag.id })
    await action('deleteTag', { tag_id: remove_tag.id })
    await action('deleteTag', { tag_id: absent_tag.id })
  })

  test('updateItem accepts kind only for entity Items and validates the slug', async () => {
    const entity = await action('addItem', {
      role: 'entity',
      kind: 'manga',
      title: 'Kind target',
    })
    const file = await action('addItem', {
      role: 'file',
      blob_id: txt_meta.id,
      title: 'Kind file',
    })

    await action('updateItem', { id: entity.id, data: { kind: 'author' } })
    expect((await action('getItem', { item_id: entity.id })).kind).toBe('author')
    await action_error('updateItem', { id: entity.id, data: { kind: 'Author' } }, 400)
    await action_error('updateItem', { id: file.id, data: { kind: 'author' } }, 400)

    await action('deleteItemRecursive', entity.id)
    await action('deleteItemRecursive', file.id)
  })

  test('deleteItemRecursive returns the deleted subtree and removes items', async () => {
    const all = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 0,
      filter_groups: [],
    })
    const ids = all.map((item: { id: number }) => item.id)
    expect(ids.length).toBe(3)

    const book = all.find((item: { role: string }) => item.role === 'entity')
    const children = all.filter((item: { parent_id: number | null }) => item.parent_id === book.id)
    const result = await action('deleteItemRecursive', book.id)
    expect(result.message).toBe('done')
    expect(result.deleted_ids[0]).toBe(book.id)
    expect([...result.deleted_ids].sort()).toEqual([book.id, ...children.map((item: { id: number }) => item.id)].sort())

    const remaining = await action('listingItemAdvanced', {
      sort_by: 'id',
      desc: false,
      limit: 0,
      filter_groups: [],
    })
    expect(remaining.length).toBe(0)
    const gone = await action_error('getItem', { item_id: book.id })
    expect(gone.message).toContain('not found')
  })

  test('generateBookTexture stores generated assets as content-addressed blobs (file_id field kept)', async () => {
    const source_png = await make_png(200, 300, '#aa5500')
    const source = await upload(source_png, 'source.png')

    const result = await action('generateBookTexture', {
      mode: 'no-spine',
      direction: 'ltr',
      sources: [{
        file_id: source.id,
        crop: { x: 0, y: 0, width: 1, height: 1 },
      }],
    })

    expect(result.mode).toBe('no-spine')
    expect(result.assets.kind).toBe('single')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({ file_id: source.id, width: 200, height: 300 })

    const front = result.assets.faces.front
    expect(front.file_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
    expect(front.file_id).not.toBe(source.id)
    expect(front.width).toBeGreaterThan(0)
    expect(front.height).toBeGreaterThan(0)

    const front_blob = repo.get_blob_meta(front.file_id)
    expect(front_blob).toMatchObject({
      id: front.file_id.slice('$blob_'.length),
      mime: 'image/avif',
      width: front.width,
      height: front.height,
    })

    const served = await hono_request(app).get(`/blobs/${front.file_id}`).buffer(true).parse(binary_parser)
    expect(served.status).toBe(200)
    expect(served.headers['content-type']).toBe('image/avif')
    expect((served.body as Buffer).length).toBe(front_blob?.size)

    const thumb = result.assets.thumbs.front
    expect(thumb.file_id).toMatch(/^\$blob_[0-9a-f]{64}$/)
    expect(repo.get_blob_meta(thumb.file_id)).not.toBeNull()

    const custom_result = await action('generateBookTexture', {
      mode: 'custom-spine',
      direction: 'rtl',
      sources: [{
        file_id: source.id,
        crop: { x: 0, y: 0, width: 1, height: 1 },
      }],
    })
    expect(custom_result.mode).toBe('custom-spine')
    expect(custom_result.assets.kind).toBe('single')

    // A generated custom-spine texture can be persisted through the normal updateItem patch.
    const host = await action('addItem', { role: 'entity', kind: 'manga', title: 'Textured' })
    const artwork = await upload(await make_png(160, 240, '#122334'), 'artwork.png')
    const page = await action('addItem', { role: 'image', blob_id: artwork.id, title: 'Original page' })
    const spine_design = {
      background: '#000000', thickness: 48, mark_color: '#ffffff',
      layers: [{
        kind: 'image', clip_shape: 'circle', x: 0.5, y: 0.72, width: 0.75,
        source: { file_id: artwork.id, width: 160, height: 240, crop: { x: 0.1, y: 0.2, width: 0.6, height: 0.4 } },
      }],
    }
    await action('updateItem', {
      id: host.id,
      data: { attributes: { book_texture: { ...custom_result, version: 2, spine_design } } },
    })
    await action('deleteItem', page.id)
    const host_after = await action('getItem', { item_id: host.id })
    expect(host_after.attributes.book_texture).toMatchObject({
      mode: 'custom-spine',
      sources: [{ file_id: source.id }],
      spine_design,
    })
    const imageId = host_after.attributes.book_texture.spine_design.layers[0].source.file_id
    const original = await hono_request(app).get(`/blobs/${imageId}`).buffer(true).parse(binary_parser)
    expect(original.status).toBe(200)
    expect((original.body as Buffer).length).toBe(artwork.size)
    await action('deleteItem', host.id)

    await action_error('generateBookTexture', {
      mode: 'custom-spine',
      direction: 'rtl',
      sources: [
        { file_id: source.id, crop: { x: 0, y: 0, width: 1, height: 1 } },
        { file_id: artwork.id, crop: { x: 0, y: 0, width: 1, height: 1 } },
        { file_id: source.id, crop: { x: 0, y: 0, width: 1, height: 1 } },
      ],
    })
    await action_error('generateBookTexture', {
      mode: 'no-spine',
      direction: 'ltr',
      sources: [],
    })
    await action_error('generateBookTexture', {
      mode: 'no-spine',
      direction: 'ltr',
      sources: [{
        file_id: '0'.repeat(64),
        crop: { x: 0, y: 0, width: 1, height: 1 },
      }],
    })
  })

  test('malformed or non-object JSON action bodies are rejected with a JSON 400', async () => {
    const malformed = await hono_request(app)
      .post('/action')
      .set('Content-Type', 'application/json')
      .send('{"action":')
    expect(malformed.status).toBe(400)
    expect(JSON.parse(malformed.text).message).toBe('invalid action request body')

    const array = await hono_request(app)
      .post('/action')
      .set('Content-Type', 'application/json')
      .send('[]')
    expect(array.status).toBe(400)
    expect(JSON.parse(array.text).message).toBe('invalid action request body')
  })

  test('invalid payloads are rejected with 400 and unknown actions with 400', async () => {
    const missing_payload = await action_error('getItem', {})
    expect(missing_payload.message).toContain('item_id')

    const bad_role = await action_error('addItem', { role: 'entity', kind: 'x' })
    expect(bad_role.message).toBeTruthy()

    const tag_with_tags = await action_error('addItem', { role: 'tag', title: 'bad-tag', tags: [] })
    expect(tag_with_tags.message).toBeTruthy()
    const tag_item = await action<RepoTag>('addItem', { role: 'tag', title: 'valid-tag' })
    expect(tag_item).toMatchObject({ role: 'tag', title: 'valid-tag', attributes: { reference_count: 0 } })
    expect('tags' in tag_item).toBe(false)
    const tag_with_update = await action_error('updateItem', {
      id: tag_item.id,
      data: { tags: [] },
    })
    expect(tag_with_update.message).toContain('tag item cannot carry tags')

    const unknown_patch = await action_error('updateItem', {
      id: 1,
      data: { title: 'x', unsupported: true },
    })
    expect(unknown_patch.message).toContain('Unrecognized key')

    const unknown_action = await action_error('definitelyNotAnAction', {})
    expect(unknown_action.message).toBe('unknown ACTION: definitelyNotAnAction')

    const missing_item = await action_error('getItem', { item_id: 999999 })
    expect(missing_item.message).toContain('not found')
  })
})
