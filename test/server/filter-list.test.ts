import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'

import { createApi } from '../../src/server/api'
import { initConfig } from '../../src/server/init/config'
import { initRepositoryInstance, type RepositoryInstance } from '../../src/server/init/repository'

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
