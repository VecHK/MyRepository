import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'

import { createApi } from '../../src/server/legacy/api'
import { initConfig } from '../../src/server/legacy/init/config'
import { initRepositoryInstance, type RepositoryInstance } from '../../src/server/legacy/init/repository'

let repo: RepositoryInstance
let tmpdir: string
let app: ReturnType<typeof createApi>

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-filter-list-'))
  repo = await initRepositoryInstance(initConfig({
    http_port: 0,
    storage_path: path.join(tmpdir, 'storage'),
    filepool_path: path.join(tmpdir, 'files'),
  }))
  app = createApi(repo)
})

afterAll(async () => {
  await fs.rm(tmpdir, { recursive: true, force: true })
})

async function action(action_name: string, payload: unknown) {
  const response = await request(app.callback())
    .post('/action')
    .send({ action: action_name, payload })
  expect(response.status).toBe(200)
  return JSON.parse(response.text)
}

function itemForm(title: string, tags: number[]) {
  return {
    title,
    tags,
    attributes: {},
    cover: null,
    original: null,
    cover_width: 0,
    cover_height: 0,
    parent: null,
    release_date: null,
  }
}

test('filterList compiles tag-name rules like listingItemAdvanced', async () => {
  const manga = await action('newTag', { name: 'type/manga', attributes: {} })
  const tbr10 = await action('newTag', { name: 'tbr/10', attributes: {} })
  const tbr50 = await action('newTag', { name: 'tbr/50', attributes: {} })

  const a = await action('addItem', itemForm('manga only', [manga.id]))
  const b = await action('addItem', itemForm('tbr only', [tbr50.id]))
  const c = await action('addItem', itemForm('mixed', [manga.id, tbr10.id, tbr50.id]))
  const d = await action('addItem', itemForm('plain', []))
  const ids = [a.id, b.id, c.id, d.id]

  const equal_groups = [{
    invert: false,
    logic: 'and',
    rules: [{
      name: '__tagname_equal',
      input: 'type/manga',
      logic: 'and',
      invert: false,
    }],
  }]
  const contains_groups = [{
    invert: false,
    logic: 'and',
    rules: [{
      name: '__tagname_contains',
      input: 'tbr/',
      logic: 'and',
      invert: false,
    }],
  }]

  const filtered_equal = await action('filterList', {
    ids,
    filter_groups: equal_groups,
  })
  const listed_equal = await action('listingItemAdvanced', {
    filter_groups: equal_groups,
    limit: 100,
  })
  expect(filtered_equal.map((item: { id: number }) => item.id)).toEqual([a.id, c.id])
  expect(listed_equal.map((item: { id: number }) => item.id)).toEqual(
    filtered_equal.map((item: { id: number }) => item.id),
  )

  const filtered_contains = await action('filterList', {
    ids,
    filter_groups: contains_groups,
  })
  const listed_contains = await action('listingItemAdvanced', {
    filter_groups: contains_groups,
    limit: 100,
  })
  expect(filtered_contains.map((item: { id: number }) => item.id)).toEqual([b.id, c.id])
  expect(listed_contains.map((item: { id: number }) => item.id)).toEqual(
    filtered_contains.map((item: { id: number }) => item.id),
  )
})

test('listingItemAdvancedIds returns the same IDs without full items', async () => {
  const marker = await action('newTag', {
    name: 'test/bulk-ids/marker',
    attributes: {},
  })
  const a = await action('addItem', itemForm('bulk ids a', [marker.id]))
  const b = await action('addItem', itemForm('bulk ids b', [marker.id]))
  const c = await action('addItem', itemForm('bulk ids c', [marker.id]))
  const filter_groups = [{
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: marker.id,
      logic: 'and',
      invert: false,
    }],
  }]
  const request = {
    filter_groups,
    sort_by: 'id',
    desc: false,
    limit: 2,
  }

  const items = await action('listingItemAdvanced', request)
  const ids = await action('listingItemAdvancedIds', request)

  expect(Array.isArray(ids)).toBe(true)
  expect(ids).toEqual(items.map((item: { id: number }) => item.id))
  expect(ids.every((id: unknown) => typeof id === 'number')).toBe(true)

  const next_ids = await action('listingItemAdvancedIds', {
    ...request,
    after_id: b.id,
  })
  expect(next_ids).toEqual([c.id])

  const all_ids = await action('listingItemAdvancedIds', {
    ...request,
    limit: 1000,
  })
  expect(all_ids).toEqual([a.id, b.id, c.id])
})

test('listingItemAdvancedIds can return only IDs changed by steps', async () => {
  const marker = await action('newTag', {
    name: 'test/bulk-ids/step-marker',
    attributes: {},
  })
  const source = await action('newTag', {
    name: 'test/bulk-ids/source',
    attributes: {},
  })
  const target = await action('newTag', {
    name: 'test/bulk-ids/target',
    attributes: {},
  })
  const a = await action('addItem', itemForm('bulk step a', [marker.id, source.id]))
  const b = await action('addItem', itemForm('bulk step b', [marker.id]))
  await action('addItem', itemForm('bulk step c', [marker.id, target.id]))
  const filter_groups = [{
    invert: false,
    logic: 'and',
    rules: [{
      name: 'has_tag',
      input: marker.id,
      logic: 'and',
      invert: false,
    }],
  }]
  const base = { filter_groups, sort_by: 'id', limit: 1000 }
  const replace = (when_source_missing: 'append_target' | 'do_nothing') => ({
    id: 1,
    kind: 'replace',
    from: source,
    to: target,
    when_source_missing,
  })

  expect(await action('listingItemAdvancedIds', {
    ...base,
    steps: [replace('do_nothing')],
  })).toEqual([a.id])
  expect(await action('listingItemAdvancedIds', {
    ...base,
    steps: [replace('append_target')],
  })).toEqual([a.id, b.id])
})
