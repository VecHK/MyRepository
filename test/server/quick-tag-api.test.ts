import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import request from 'supertest'

import { createApi } from '../../src/server/legacy/api'
import { initConfig } from '../../src/server/legacy/init/config'
import { initRepositoryInstance } from '../../src/server/legacy/init/repository'

let tmpdir: string
let app: ReturnType<typeof createApi>

beforeAll(async () => {
  tmpdir = await fs.mkdtemp(path.join(os.tmpdir(), 'repository-quick-tags-'))
  const repo = await initRepositoryInstance(initConfig({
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
  expect(response.status, `${action_name}: ${response.text}`).toBe(200)
  return JSON.parse(response.text)
}

test('quick tag API paginates tags and round-trips color attributes', async () => {
  const alpha = await action('newTag', { name: 'Alpha', attributes: { other: 'keep' } })
  const beta = await action('newTag', { name: 'Beta', attributes: {} })
  const zebra = await action('newTag', { name: 'Zebra', attributes: {} })

  const first_page = await action('searchTagPage', { query: '', offset: 0, limit: 2 })
  expect(first_page.has_more).toBe(true)
  expect(first_page.tags.map((tag: { id: number }) => tag.id)).toEqual([alpha.id, beta.id])

  const second_page = await action('searchTagPage', { query: '', offset: 2, limit: 2 })
  expect(second_page.has_more).toBe(false)
  expect(second_page.tags.map((tag: { id: number }) => tag.id)).toEqual([zebra.id])

  const search = await action('searchTagPage', { query: 'ET', offset: 0, limit: 100 })
  expect(search.tags.map((tag: { name: string }) => tag.name)).toEqual(['Beta'])

  expect(await action('getQuickTags')).toEqual([])

  await action('updateTag', {
    id: beta.id,
    data: { attributes: { quick_tag_order: 1, tag_color: 'green' } },
  })
  await action('updateTag', {
    id: alpha.id,
    data: { attributes: { ...alpha.attributes, quick_tag_order: 0, tag_color: 'blue' } },
  })

  const quick_tags = await action('getQuickTags')
  expect(quick_tags.map((tag: { id: number }) => tag.id)).toEqual([alpha.id, beta.id])
  expect(quick_tags[0].attributes).toEqual({
    other: 'keep',
    quick_tag_order: 0,
    tag_color: 'blue',
  })

  const fetched = await action('getTag', { tag_id: beta.id })
  expect(fetched.attributes).toEqual({ quick_tag_order: 1, tag_color: 'green' })
})
