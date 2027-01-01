import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createApi } from '../../../src/server/api'
import { initialize_v3_database, check_v3_database } from '../../../src/server/db'
import { V2_SCHEMA_SQL } from '../../../src/server/schema'
import { V3Repository } from '../../../src/server/repo/repository'
import { test_blob_storage } from './blob-storage-fixture'
import { create_test_image_service } from './image-service-fixture'

let db: DatabaseSync
let repo: V3Repository
let app: ReturnType<typeof createApi>

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  repo = new V3Repository(db, '.', test_blob_storage('.'), create_test_image_service())
  app = createApi(repo)
})
afterEach(() => db.close())

async function action(action: string, payload?: unknown, status = 200) {
  const response = await app.request('/action', {
    method: 'POST', body: JSON.stringify({ action, payload }),
  })
  const data = await response.json()
  expect(response.status, `${action}: ${JSON.stringify(data)}`).toBe(status)
  return data as any
}

function search(input: string, invert = false) {
  return [{ logic: 'and', invert, rules: [{ name: 'full_text', input, logic: 'and' }] }]
}

test('upgrade existing items and relationships; index titles and roll back failed migration', async () => {
  db.exec(V2_SCHEMA_SQL)
  db.exec(`PRAGMA user_version = 2;
    INSERT INTO items(id, role, kind, title, name_key, attributes, create_date, update_date) VALUES
      (1, 'tag', NULL, 'notes', 'notes', '{"reference_count":0}', 1, 1),
      (2, 'entity', 'test', '旧资料库', NULL, '{}', 1, 1);
    INSERT INTO item_tags VALUES (2, 1, 0);`)
  db.exec('CREATE TABLE item_texts (dummy TEXT)')
  expect(() => initialize_v3_database(db)).toThrow()
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(2)
  db.exec('DROP TABLE item_texts')
  initialize_v3_database(db)
  initialize_v3_database(db)
  expect(await action('listingItemAdvancedIds', { filter_groups: search('资料库'), limit: 10 })).toEqual([2])
  expect((await action('getTag', { tag_id: 1 })).attributes.reference_count).toBe(1)
  expect(check_v3_database(db)).toEqual({ integrity: ['ok'], foreign_key_violations: [] })
})

test('one hidden root, tree moves, protected roles and recursive deletion', async () => {
  initialize_v3_database(db)
  const { root_id } = await action('getDocumentTree')
  expect(await action('getDocumentTree')).toEqual({ root_id, nodes: [] })
  const tag = await action('getTagByName', 'sys/document/root')
  expect(tag.attributes.reference_count).toBe(1)
  expect(await action('getItemByAlias', { alias: 'sys/document/root' })).toMatchObject({ id: root_id, tags: [tag.id] })
  await action('removeItemTagsWithoutUpdateDate', { id: root_id, tag_ids: [tag.id] }, 400)
  await action('updateItem', { id: root_id, data: { alias: null } }, 400)
  await action('updateTag', { id: tag.id, data: { alias: 'tag/root' } }, 400)
  await action('deleteTag', { tag_id: tag.id }, 400)
  await action('updateTag', { id: tag.id, data: { title: 'changed' } }, 400)
  await action('updateItem', { id: root_id, data: { tags: [] } }, 400)
  await action('deleteItemRecursive', root_id, 400)
  const dir = await action('addItem', { role: 'dir', title: '工作', parent_id: root_id })
  const sub = await action('addItem', { role: 'dir', title: '工作', parent_id: dir.id })
  const doc = await action('addItem', { role: 'doc', title: 'notitle', parent_id: root_id })
  await action('addItem', { role: 'doc', title: 'bad', parent_id: doc.id }, 400)
  await action('addItem', { role: 'entity', title: 'bad', kind: 'test', children: [doc.id] }, 400)
  await action('updateItem', { id: doc.id, data: { tags: [tag.id] } }, 400)
  await action('moveDocumentNode', { item_id: dir.id, parent_id: sub.id }, 400)
  await action('moveDocumentNode', { item_id: root_id, parent_id: dir.id }, 400)
  await action('moveDocumentNode', { item_id: doc.id, parent_id: sub.id })
  expect((await action('getDocumentTree')).nodes).toContainEqual({ id: doc.id, title: 'notitle', role: 'doc', parent_id: sub.id })
  expect(await action('listingItemAdvancedIds', { limit: 0, filter_groups: [] })).toEqual([dir.id, sub.id, doc.id])
  expect((await action('deleteItemRecursive', dir.id)).deleted_ids).toEqual([dir.id, sub.id, doc.id])
  expect(db.prepare('SELECT * FROM item_texts').all()).toEqual([])
  expect(db.prepare('SELECT rowid FROM item_fts WHERE rowid = ?').get(doc.id)).toBeUndefined()
  expect((await action('getDocumentTree')).nodes).toEqual([])
})

test('text revisions, literal short and indexed terms, title changes, locks, and OCR rows', async () => {
  initialize_v3_database(db)
  const { root_id } = await action('getDocumentTree')
  const doc = await action('addItem', { role: 'doc', title: '项目记录', parent_id: root_id })
  const item_id = doc.id
  const ids = (query: string) => action('listingItemAdvancedIds', { limit: 10, filter_groups: search(query) })
  const { revision } = await action('getItemText', { item_id })
  const content = '  计划\nAlpha-Beta "abc"\n\n'
  const saved = await action('updateItemText', { item_id, revision, content })
  expect(await action('getItemText', { item_id })).toEqual({ content, ...saved })
  expect(await action('updateItemText', { item_id, revision, content })).toEqual(saved)
  await action('updateItemText', { item_id, revision, content: 'lost write' }, 409)
  for (const term of ['项目 计划', '目   计', '项目记 alpha', '计划 BETA', 'a-b', '"abc"']) {
    expect(await ids(term)).toEqual([item_id])
  }
  expect(await ids('Alpha 其他')).toEqual([])
  expect(await action('filterList', { ids: [item_id], filter_groups: search('alpha', true) })).toEqual([])
  await action('updateItem', { id: item_id, data: { title: '新标题' } })
  expect(await ids('项目记')).toEqual([])
  expect(await ids('新标题 Alpha')).toEqual([item_id])
  expect((await action('listingItemAdvanced', { limit: 10, filter_groups: search('Alpha') }))[0]).not.toHaveProperty('content')
  await action('updateItemText', { item_id, ...saved, content: '' })
  expect(await ids('Alpha')).toEqual([])
  const blob_id = 'a'.repeat(64)
  db.prepare("INSERT INTO blobs VALUES (?, 1, 'image/png', 1, 1, 0)").run(blob_id)
  db.prepare(`INSERT INTO items(role, title, attributes, blob_id, create_date, update_date)
    VALUES ('image', '扫描件', '{}', ?, 0, 0)`).run(blob_id)
  const image = db.prepare("SELECT id FROM items WHERE role = 'image'").get() as { id: number }
  db.prepare('INSERT INTO item_texts VALUES (?, ?, ?)').run(image.id, '图像识别结果', '1')
  // Avoid generating thumbnails for the synthetic image blob.
  db.prepare('INSERT INTO item_thumbnails VALUES (?, 384, ?, 1, 1, 0)').run(image.id, blob_id)
  expect(await ids('扫描 识别结果')).toEqual([image.id])
  await action('getItemText', { item_id: image.id }, 400)
  repo.lock()
  await action('updateItemText', { item_id, ...saved, content: 'blocked' }, 423)
})
