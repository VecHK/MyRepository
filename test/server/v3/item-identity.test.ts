import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createApi } from '../../../src/server/api'
import { initialize_v3_database } from '../../../src/server/db'
import { gcPolicy, setGcPolicy } from '../../../src/server/gc/policy'
import { V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let db: DatabaseSync
let app: ReturnType<typeof createApi>
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  initialize_v3_database(db)
  app = createApi(new V3Repository(db, '.', test_blob_storage('.'), create_test_image_service()))
})
afterEach(() => db.close())

async function action(action: string, payload?: unknown, status = 200) {
  const response = await app.request('/action', {
    method: 'POST', body: JSON.stringify({ action, payload }),
  })
  const result = await response.json()
  expect(response.status, `${action}: ${JSON.stringify(result)}`).toBe(status)
  return result as any
}

const entity = { role: 'entity', kind: 'test', title: 'sample' }
const optionsAlias = 'sys/repository/options'

test('lookup by alias, numeric ID or UUID returns the same view and never reuses a deleted numeric ID', async () => {
  const alias = 'books/book_1-a.2'
  const item = await action('addItem', { ...entity, alias: ` ${alias.toUpperCase()} ` })
  expect(item.global_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(item.alias).toBe(alias)
  expect(await action('getItemByAlias', { alias })).toEqual(item)
  expect(await action('getItem', { item_id: item.id })).toEqual(item)
  expect(await action('getItemByGlobalId', { global_id: item.global_id })).toEqual(item)
  await action('updateItem', { id: item.id, data: { alias: 'renamed' } })
  expect(await action('getItemByAlias', { alias })).toBeNull()
  expect(await action('getItemByAlias', { alias: 'renamed' })).toMatchObject({ global_id: item.global_id })
  await action('updateItem', { id: item.id, data: { alias: null } })
  expect(await action('getItems', [item.id])).toMatchObject([{ alias: null, global_id: item.global_id }])
  await action('deleteItem', item.id)
  expect(await action('getItemByGlobalId', { global_id: item.global_id })).toBeNull()
  const next = await action('newTag', { title: 'next', alias })
  expect(next.id).toBeGreaterThan(item.id)
  expect(next.global_id).not.toBe(item.global_id)
  expect(await action('getItemByAlias', { alias })).toEqual(next)
  await action('updateTag', { id: next.id, data: { alias: 'tag/renamed' } })
  expect(await action('getTag', { tag_id: next.id })).toMatchObject({ alias: 'tag/renamed' })
})

test('alias conflicts, malformed values, system aliases and client-supplied identities are rejected', async () => {
  const tag = await action('newTag', { title: 'notes', alias: 'notes' })
  const item = await action('addItem', entity)
  expect(item.alias).toBeNull()
  for (const alias of ['notes', '', 'Notes', 'a//b', '/a', 'a/', 'a b', 'SYS/custom', optionsAlias, 'sys/document/root']) {
    await action('addItem', { ...entity, alias }, 400)
    await action('updateItem', { id: item.id, data: { alias, title: 'wrong' } }, 400)
  }
  await action('addItem', { ...entity, global_id: randomUUID() }, 400)
  await action('updateItem', { id: item.id, data: { global_id: randomUUID() } }, 400)
  await action('getItemByGlobalId', { global_id: 'not a UUID' }, 400)
  expect(await action('getItems', [tag.id, item.id])).toEqual([tag, item])
})

test('dated document creation and lock edits preserve both dates and the hidden root', async () => {
  const { root_id } = await action('getDocumentTree')
  const date = '2022-05-04T03:02:01.000Z'
  const doc = await action('addItemWithDates', {
    role: 'doc', title: 'notes', parent_id: root_id, alias: 'notes',
    create_date: date, update_date: date, release_date: null,
  })
  await action('lock')
  await action('updateInLock', { id: root_id, data: { title: 'wrong' } }, 400)
  await action('updateInLock', { id: doc.id, data: { alias: 'new/notes' } })
  await action('unlock')
  expect(await action('getItemByAlias', { alias: 'new/notes' })).toEqual({ ...doc, alias: 'new/notes' })
  expect(doc.update_date).toBe(date)
  expect(await action('getItemByAlias', { alias: 'sys/document/root' })).toMatchObject({ id: root_id, title: '文档' })
})

test('legacy client creation binds options and GC follows the alias after tag removal', async () => {
  const tag = await action('newTag', { title: 'sys/repository_options' })
  const options = await action('addItem', { ...entity, kind: 'repository-options', tags: [tag.id] })
  expect(options.alias).toBe(optionsAlias)
  expect(await action('ensureRepositoryOptionsAlias', { item_id: options.id })).toEqual(options)
  const other = await action('addItem', { ...entity, kind: 'repository-options' })
  await action('ensureRepositoryOptionsAlias', { item_id: other.id }, 400)
  await action('updateItem', { id: options.id, data: { alias: null } }, 400)
  await action('updateItem', { id: options.id, data: { kind: 'test' } }, 400)
  await action('deleteItemRecursive', options.id, 400)
  await action('deleteTag', { tag_id: tag.id })
  setGcPolicy(db, 30)
  expect(gcPolicy(db)).toMatchObject({ id: options.id, policy: { auto_cleanup_days: 30 } })
  expect(await action('getItemByAlias', { alias: optionsAlias })).toMatchObject({ id: options.id, tags: [] })
})

test('options binding requires a single legacy candidate and cannot replace an existing user alias', async () => {
  const tag = await action('newTag', { title: 'sys/repository_options' })
  const a = await action('addItem', { ...entity, kind: 'repository-options', alias: 'mine' })
  const b = await action('addItem', { ...entity, kind: 'repository-options' })
  await action('ensureRepositoryOptionsAlias', { item_id: a.id }, 400)
  for (const { id } of [a, b]) await action('updateItem', { id, data: { tags: [tag.id] } })
  await action('ensureRepositoryOptionsAlias', { item_id: a.id }, 400)
  expect(gcPolicy(db).id).toBeNull()
  await action('deleteItem', b.id)
  await action('ensureRepositoryOptionsAlias', { item_id: a.id }, 400)
  await action('updateItem', { id: a.id, data: { alias: null } })
  expect(await action('ensureRepositoryOptionsAlias', { item_id: a.id })).toMatchObject({ id: a.id, alias: optionsAlias })
})
